import { createHash } from 'node:crypto';
import { ConflictException, ForbiddenException, HttpStatus, ServiceUnavailableException, type HttpException } from '@nestjs/common';
import { ErrorCodes, type AuditChangeEntry, type AuditContextEntry, type AuthPrincipal, type ConfirmMfaSetupInput, type ManageMfaInput, type MfaChangeResponse, type MfaSetup, type RevokedSessionNotice, type StartMfaSetupInput } from '@fnb/shared';
import type { Prisma } from '@prisma/client';
import { formatSessionReasonVi, sessionAuditFailure, sessionAuditMetadata } from '../../../common/audit/session-audit.util';
import { addChange, addContext, buildAuditMetadata } from '../../../common/audit/audit-change.util';
import { verifyPassword } from '../../../common/security/password-hash';
import { assertActiveSessionMatches, buildRevokedSessionException, newStaffSessionId } from '../../../common/security/session-validation.util';
import { CLEAR_PENDING_MFA, RESET_MFA_ATTEMPTS, hashRecoveryCode, issueRecoveryCodes, verifyCurrentTotp, verifyMfaCode } from './iam-mfa-session.helper';
import { findUserWithEmployee, issueTokens, toAuthUser, toMfaStatus, type IamRuntimeDeps, type UserWithEmployee } from './iam-shared.helper';
import { decryptTotpSeed, encodeTotpSeed, encryptTotpSeed, generateTotpSeed, matchingTotpStep } from './iam-totp';

const SETUP_WINDOW_MS = 5 * 60_000;

type MfaOperation = 'SETUP' | 'REPLACE' | 'CONFIRM' | 'DISABLE' | 'REGENERATE_CODES';
type MfaOutcome<T> = { value: T } | { exception: HttpException };
export type MfaChangeResult = MfaChangeResponse & { refreshToken: string };

function factorForbidden(exception: HttpException): HttpException {
  return exception.getStatus() === HttpStatus.UNAUTHORIZED
    ? new ForbiddenException(exception.getResponse()) : exception;
}

function challengeId(ciphertext: string): string {
  return createHash('sha256').update(ciphertext).digest('hex');
}

async function runOwnMfa<T>(
  deps: IamRuntimeDeps,
  actor: AuthPrincipal,
  operation: MfaOperation,
  currentPassword: string | undefined,
  run: (tx: Prisma.TransactionClient, user: UserWithEmployee, now: Date, sid: string) => Promise<MfaOutcome<T>>,
): Promise<T> {
  const sid = actor.sessionId;
  let result: MfaOutcome<T>;
  try {
    if (!sid) throw buildRevokedSessionException();
    result = await deps.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${actor.id} FOR UPDATE`;
      const user = await findUserWithEmployee(tx, actor.id);
      if (!user?.isActive || user.employee.isDeleted) throw buildRevokedSessionException(user?.lastRevokedNotice);
      assertActiveSessionMatches(user, sid);
      if (currentPassword !== undefined && !await verifyPassword(currentPassword, user.passwordHash)) {
        throw new ForbiddenException({
          code: ErrorCodes.AUTH_CREDENTIALS_INVALID,
          message: 'Mật khẩu hiện tại không chính xác.',
        });
      }
      const now = new Date();
      assertActiveSessionMatches(user, sid, now.getTime());
      return run(tx, user, now, sid);
    });
    if ('exception' in result) throw result.exception;
  } catch (exception) {
    const { outcome, reason } = sessionAuditFailure(exception);
    await auditMfa(deps, actor, operation, outcome, reason);
    throw exception;
  }
  const setupStarted = operation === 'SETUP' || operation === 'REPLACE';
  if (sid && !setupStarted) deps.posSocketGateway?.disconnectRotatedSession(sid);
  await auditMfa(deps, actor, operation, 'SUCCEEDED', setupStarted ? 'MFA_SETUP_STARTED' : 'MFA_PROFILE_UPDATED');
  return result.value;
}

async function auditMfa(
  deps: IamRuntimeDeps,
  actor: AuthPrincipal,
  operation: MfaOperation,
  outcome: Parameters<typeof sessionAuditMetadata>[1],
  reason: string,
): Promise<void> {
  const mfaChanges: AuditChangeEntry[] = [];
  const mfaContext: AuditContextEntry[] = [];
  if (outcome === 'SUCCEEDED') {
    if (operation === 'CONFIRM') {
      addChange(mfaChanges, 'Trạng thái 2FA', 'Chưa bật', 'Đã kích hoạt 2FA + cấp mã khôi phục', {
        group: 'Xác thực hai bước',
        kind: 'status',
      });
    } else if (operation === 'DISABLE') {
      addChange(mfaChanges, 'Trạng thái 2FA', 'Đang bật', 'Đã tắt xác thực 2FA', {
        group: 'Xác thực hai bước',
        kind: 'status',
      });
    } else if (operation === 'REGENERATE_CODES') {
      addChange(mfaChanges, 'Bộ mã khôi phục 2FA', 'Bộ mã cũ', 'Đã tạo lại bộ mã khôi phục mới', {
        group: 'Xác thực hai bước',
        kind: 'status',
      });
    } else {
      addContext(
        mfaContext,
        'Thao tác',
        operation === 'REPLACE' ? 'Khởi tạo thay thế khoá 2FA' : 'Khởi tạo thiết lập 2FA',
        { group: 'Xác thực hai bước' },
      );
      addContext(mfaContext, 'Trạng thái', 'Chờ quét mã và xác nhận', { group: 'Xác thực hai bước', kind: 'status' });
    }
  } else {
    addContext(mfaContext, 'Thao tác 2FA', operation, { group: 'Xác thực hai bước' });
    addContext(mfaContext, 'Kết quả', 'Thất bại / Bị từ chối', { group: 'Xác thực hai bước', kind: 'status' });
    addContext(mfaContext, 'Lý do', formatSessionReasonVi(reason), { group: 'Xác thực hai bước' });
  }

  await deps.auditLogService?.record({
    module: 'RBAC',
    action: 'Quản lý xác thực hai bước',
    detail: 'Bảo mật hồ sơ cá nhân',
    actor: actor.id,
    metadata: buildAuditMetadata({
      operationType: mfaChanges.length > 0 ? 'STATE_CHANGE' : 'EVENT',
      subject: `${actor.username} (2FA)`,
      changes: mfaChanges,
      context: mfaContext,
      extra: { targetUserId: actor.id, operation, ...sessionAuditMetadata('MFA_PROFILE', outcome, reason, actor.sessionId) },
    }),
  });
}

export async function startMfaSetupHelper(deps: IamRuntimeDeps, actor: AuthPrincipal, input: StartMfaSetupInput): Promise<MfaSetup> {
  return runOwnMfa<MfaSetup>(deps, actor, input.replace ? 'REPLACE' : 'SETUP', input.currentPassword, async (tx, user, now, sid) => {
    const key = deps.config.get('mfaEncryptionKey');
    if (!key) throw new ServiceUnavailableException('Tạm thời không thể thiết lập xác thực hai bước.');
    if (input.replace !== Boolean(user.mfaSecretEncrypted)) throw new ConflictException('Trạng thái xác thực hai bước đã thay đổi.');

    let expiresAt = now.getTime() + SETUP_WINDOW_MS;
    let currentFactor: Prisma.UserUpdateInput = {};
    if (input.replace) {
      const recoveryExpiry = user.activeSessionRecoveryExpiresAt?.getTime() ?? 0;
      if (!input.totpCode && recoveryExpiry > now.getTime()) {
        expiresAt = Math.min(expiresAt, recoveryExpiry);
      } else {
        const verification = await verifyCurrentTotp(tx, user, input.totpCode, key, now);
        if ('exception' in verification) return { exception: factorForbidden(verification.exception) };
        currentFactor = { mfaLastUsedStep: verification.value, ...RESET_MFA_ATTEMPTS };
      }
    }
    const seed = generateTotpSeed();
    const setupKey = encodeTotpSeed(seed);
    const encrypted = encryptTotpSeed(seed, key, user.id);
    const otpAuthUri = `otpauth://totp/FnB%20POS:${encodeURIComponent(user.username)}?secret=${setupKey}&issuer=FnB%20POS`;
    await tx.user.update({ where: { id: user.id }, data: {
      ...currentFactor,
      mfaPendingSecretEncrypted: encrypted,
      mfaPendingSessionId: sid,
      mfaPendingExpiresAt: new Date(expiresAt),
    } });
    return { value: { challenge: challengeId(encrypted), setupKey, otpAuthUri, expiresAt: new Date(expiresAt).toISOString() } };
  });
}

export async function confirmMfaSetupHelper(deps: IamRuntimeDeps, actor: AuthPrincipal, input: ConfirmMfaSetupInput): Promise<MfaChangeResult> {
  return runOwnMfa<MfaChangeResult>(deps, actor, 'CONFIRM', undefined, async (tx, user, now, sid) => {
    const pending = user.mfaPendingSecretEncrypted;
    if (!pending || user.mfaPendingSessionId !== sid || challengeId(pending) !== input.challenge
      || (user.mfaPendingExpiresAt?.getTime() ?? 0) <= now.getTime()) {
      throw new ConflictException('Phiên thiết lập đã hết hạn hoặc không còn hiệu lực. Vui lòng bắt đầu lại.');
    }
    const key = deps.config.get('mfaEncryptionKey');
    if (!key) throw new ServiceUnavailableException('Tạm thời không thể thiết lập xác thực hai bước.');
    const factor = await verifyMfaCode(tx, user, now, () => {
      const seed = decryptTotpSeed(pending, key, user.id);
      return matchingTotpStep(seed, input.newTotpCode, now.getTime());
    });
    if ('exception' in factor) return { exception: factorForbidden(factor.exception) };
    return { value: await commitMfaChange(deps, tx, user, now, sid, pending, factor.value) };
  });
}

export async function manageMfaHelper(
  deps: IamRuntimeDeps, actor: AuthPrincipal, input: ManageMfaInput, operation: 'DISABLE' | 'REGENERATE_CODES',
): Promise<MfaChangeResult> {
  return runOwnMfa<MfaChangeResult>(deps, actor, operation, input.currentPassword, async (tx, user, now, sid) => {
    const factor = await verifyCurrentTotp(tx, user, input.totpCode, deps.config.get('mfaEncryptionKey'), now);
    if ('exception' in factor) return { exception: factorForbidden(factor.exception) };
    const enabled = operation === 'REGENERATE_CODES';
    return { value: await commitMfaChange(deps, tx, user, now, sid,
      enabled ? user.mfaSecretEncrypted : null, enabled ? factor.value : null) };
  });
}

async function commitMfaChange(
  deps: IamRuntimeDeps,
  tx: Prisma.TransactionClient,
  user: UserWithEmployee,
  now: Date,
  oldSid: string,
  ciphertext: string | null,
  step: number | null,
): Promise<MfaChangeResult> {
  const newSid = newStaffSessionId();
  const recoveryCodes = ciphertext ? issueRecoveryCodes() : [];
  const notice: RevokedSessionNotice = { reason: 'MFA_CHANGED', at: now.toISOString() };
  const update = {
    mfaSecretEncrypted: ciphertext,
    mfaLastUsedStep: step,
    mfaRecoveryCodeHashes: recoveryCodes.map((code) => hashRecoveryCode(user.id, code)),
    ...RESET_MFA_ATTEMPTS,
    ...CLEAR_PENDING_MFA,
    activeSessionId: newSid,
    activeSessionMfaVerified: Boolean(ciphertext),
    activeSessionRecoveryExpiresAt: null,
    lastRevokedNotice: notice,
  };
  const updated = { ...user, ...update };
  const result = {
    ...(await issueTokens(deps, updated, newSid)),
    user: toAuthUser(updated),
    mfa: toMfaStatus(updated),
    ...(recoveryCodes.length ? { recoveryCodes } : {}),
  };
  await tx.user.update({ where: { id: user.id }, data: update });
  await tx.pushSubscription.deleteMany({ where: { userId: user.id, sessionId: oldSid } });
  return result;
}
