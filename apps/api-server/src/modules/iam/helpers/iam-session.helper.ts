import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  HttpStatus,
  NotFoundException,
  UnauthorizedException,
  type HttpException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  ErrorCodes,
  UserSessionHistoryResponseSchema,
  type AuditChangeEntry,
  type AuditContextEntry,
  type AuthPrincipal,
  type LoginRequest,
  type RevokedSessionNotice,
  type RevokeOwnSessionInput,
  type UserSessionHistoryResponse,
} from '@fnb/shared';
import { markRequestAsSystemAccount } from '../../../common/context/request-context';
import { type ClientMeta } from '../../../common/security/client-info.util';
import { DUMMY_PASSWORD_HASH, verifyPassword } from '../../../common/security/password-hash';
import { STAFF_REFRESH_AUDIENCE } from '../../../common/security/token-keys';
import {
  assertActiveSessionMatches,
  buildRevokedSessionException,
  extractTokenSessionId,
  newStaffSessionId,
  staffSessionDeadline,
  satisfiesStaffSessionMfa,
} from '../../../common/security/session-validation.util';
import { CLEAR_PENDING_MFA, RECOVERY_WINDOW_MS, RESET_MFA_ATTEMPTS, verifyCurrentTotp, verifyRecoveryCode } from './iam-mfa-session.helper';
import { recordSessionAudit, sessionAuditFailure, sessionAuditMetadata } from '../../../common/audit/session-audit.util';
import { addChange, addContext, buildAuditMetadata } from '../../../common/audit/audit-change.util';
import {
  ALL_SESSION_HISTORY_ACTIONS,
  SELF_SESSION_HISTORY_ACTIONS,
  asObject,
  buildSessionStatus,
  findUserWithEmployee,
  invalidCredentials,
  issueTokens,
  mapSessionAuditRow,
  recordFailedLoginAttempt,
  resolveClientMeta,
  toAuthUser,
  type IamRuntimeDeps,
  type LoginResult,
  type RefreshClaims,
  type UserWithEmployee,
} from './iam-shared.helper';

type StartSessionResult =
  | { result: LoginResult; user: UserWithEmployee; previousSessionId: string | null; sessionId: string; now: Date }
  | { exception: HttpException; failedCode?: true };

async function startSession(
  deps: IamRuntimeDeps,
  tx: Prisma.TransactionClient,
  user: UserWithEmployee,
  input: LoginRequest,
  meta: ClientMeta,
): Promise<StartSessionResult> {
  const now = new Date();
  const sessionId = newStaffSessionId();
  let totpStep: number | undefined;
  let remainingHashes: string[] | undefined;
  if (user.mfaSecretEncrypted) {
    const verification = input.recoveryCode
      ? await verifyRecoveryCode(tx, user, input.recoveryCode, now)
      : await verifyCurrentTotp(tx, user, input.totpCode, deps.config.get('mfaEncryptionKey'), now);
    if ('exception' in verification) return verification;
    if (typeof verification.value === 'number') totpStep = verification.value;
    else remainingHashes = verification.value;
  }

  const previousSessionId = extractTokenSessionId({ sid: user.activeSessionId });
  if (previousSessionId && satisfiesStaffSessionMfa(user)
      && (staffSessionDeadline(user) ?? 0) > now.getTime()
      && deps.posSocketGateway?.isSessionOnline(previousSessionId) && !input.force) {
    return { exception: new ConflictException({
      code: ErrorCodes.AUTH_SESSION_CONFLICT_ONLINE,
      message: `Tài khoản @${user.username} hiện đang hoạt động trên một trình duyệt hoặc thiết bị khác. Vui lòng xác nhận nếu bạn muốn đăng xuất phiên kia để tiếp tục.`,
      details: {
        username: user.username,
        startedAt: user.activeSessionAt ? user.activeSessionAt.toISOString() : null,
      },
    }) };
  }

  const recoveryExpiry = remainingHashes ? new Date(now.getTime() + RECOVERY_WINDOW_MS) : null;
  const revokedNotice: RevokedSessionNotice | null = previousSessionId
    ? { reason: 'NEW_LOGIN', at: now.toISOString() }
    : null;
  const result = {
    ...(await issueTokens(deps, user, sessionId)),
    user: toAuthUser(user),
    ...(recoveryExpiry ? { recoveryExpiresAt: recoveryExpiry.toISOString() } : {}),
  };
  await tx.user.update({
    where: { id: user.id },
    data: {
      activeSessionId: sessionId,
      activeSessionIp: meta.ipAddress,
      activeSessionDevice: meta.deviceLabel,
      activeSessionAgent: meta.userAgent,
      activeSessionAt: now,
      activeSessionActivityAt: now,
      activeSessionMfaVerified: Boolean(user.mfaSecretEncrypted),
      activeSessionRecoveryExpiresAt: recoveryExpiry,
      ...CLEAR_PENDING_MFA,
      ...(user.mfaSecretEncrypted ? RESET_MFA_ATTEMPTS : {}),
      ...(totpStep === undefined ? {} : { mfaLastUsedStep: totpStep }),
      ...(remainingHashes === undefined ? {} : { mfaRecoveryCodeHashes: remainingHashes }),
      lastRevokedNotice: (revokedNotice ?? Prisma.DbNull) as Prisma.InputJsonValue,
    },
  });

  return { result, user, previousSessionId, sessionId, now };
}

export async function loginHelper(
  deps: IamRuntimeDeps,
  input: LoginRequest,
  clientMeta?: ClientMeta,
): Promise<LoginResult> {
  const meta = resolveClientMeta(clientMeta);
  const candidate = await deps.prisma.user.findUnique({
    where: { username: input.username },
    include: { employee: { include: { position: true, specialty: true } } },
  });
  if (candidate?.isSystemAccount) {
    markRequestAsSystemAccount();
  }
  if (!candidate || candidate.employee.isDeleted) {
    await verifyPassword(input.password, DUMMY_PASSWORD_HASH);
    await recordSessionAudit(deps.auditLogService, 'LOGIN', 'DENIED', 'ACCOUNT_UNAVAILABLE', { client: meta });
    throw invalidCredentials();
  }

  if (!candidate.isActive) {
    await verifyPassword(input.password, DUMMY_PASSWORD_HASH);
    await recordFailedLoginAttempt(deps, candidate, meta, 'ACCOUNT_DISABLED');
    throw invalidCredentials();
  }

  const passwordMatches = await verifyPassword(input.password, candidate.passwordHash);
  if (!passwordMatches) {
    await recordFailedLoginAttempt(deps, candidate, meta, 'INVALID_PASSWORD');
    throw invalidCredentials();
  }
  const attempt = await deps.prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${candidate.id} FOR UPDATE`;
    const latest = await findUserWithEmployee(tx, candidate.id);
    if (!latest?.isActive || latest.employee.isDeleted || latest.passwordHash !== candidate.passwordHash
      || latest.username !== candidate.username) {
      return { exception: invalidCredentials() };
    }
    return startSession(deps, tx, latest, input, meta);
  });
  if ('exception' in attempt) {
    const reason = attempt.failedCode ? 'INVALID_MFA_CODE' : sessionAuditFailure(attempt.exception).reason;
    await recordFailedLoginAttempt(deps, candidate, meta, reason);
    throw attempt.exception;
  }
  const { user, previousSessionId, sessionId, now, result } = attempt;
  const loginFactor = result.recoveryExpiresAt ? 'RECOVERY_CODE' : user.mfaSecretEncrypted ? 'TOTP' : 'PASSWORD';

  if (previousSessionId) {
    const noticePayload: RevokedSessionNotice = {
      reason: 'NEW_LOGIN',
      at: now.toISOString(),
    };
    deps.posSocketGateway?.emitSessionRevoked(previousSessionId, noticePayload);
    await deps.prisma.pushSubscription
      ?.deleteMany?.({ where: { userId: user.id, sessionId: previousSessionId } })
      .catch(() => undefined);

    const loginFactorLabel =
      loginFactor === 'RECOVERY_CODE' ? 'Mã khôi phục 2FA' : loginFactor === 'TOTP' ? 'Mật khẩu + Mã 2FA' : 'Mật khẩu';

    await deps.auditLogService?.record({
      module: 'RBAC',
      action: 'Chiếm phiên đăng nhập',
      detail: `${user.employee.fullName} (${user.username})`,
      message: `đăng nhập từ ${meta.deviceLabel} (IP: ${meta.ipAddress}) và tự động kết thúc phiên cũ từ ${user.activeSessionDevice ?? 'thiết bị trước'} (IP: ${user.activeSessionIp ?? 'N/A'})`,
      actor: {
        id: user.id,
        fullName: user.employee.fullName,
        username: user.username,
        isSystemAccount: user.isSystemAccount,
      },
      ipAddress: meta.ipAddress,
      deviceLabel: meta.deviceLabel,
      metadata: buildAuditMetadata({
        operationType: 'STATE_CHANGE',
        subject: `${user.employee.fullName} (${user.username})`,
        changes: [
          {
            field: 'Thiết bị giữ phiên',
            from: `${user.activeSessionDevice ?? 'Máy cũ'} (${user.activeSessionIp ?? 'N/A'})`,
            to: `${meta.deviceLabel} (${meta.ipAddress})`,
            group: 'Phiên đăng nhập',
            kind: 'status',
          },
          {
            field: 'Trạng thái phiên cũ',
            from: 'Đang hoạt động',
            to: 'Đã đăng xuất tự động (bị chiếm phiên)',
            group: 'Phiên đăng nhập',
            kind: 'status',
          },
          {
            field: 'Phương thức xác thực',
            from: 'Chưa xác thực',
            to: loginFactorLabel,
            group: 'Bảo mật',
          },
        ],
        extra: {
          targetUserId: user.id,
          targetUsername: user.username,
          loginFactor,
          ...sessionAuditMetadata('LOGIN', 'SUCCEEDED', 'SESSION_REPLACED', sessionId, previousSessionId),
          previousIp: user.activeSessionIp ?? null,
          previousDevice: user.activeSessionDevice ?? null,
        },
      }),
    });
  } else {
    const loginFactorLabel =
      loginFactor === 'RECOVERY_CODE' ? 'Mã khôi phục 2FA' : loginFactor === 'TOTP' ? 'Mật khẩu + Mã 2FA' : 'Mật khẩu';
    const ctx: AuditContextEntry[] = [];
    addContext(ctx, 'Thiết bị đăng nhập', meta.deviceLabel, { group: 'Phiên & Thiết bị' });
    addContext(ctx, 'Địa chỉ IP', meta.ipAddress, { group: 'Phiên & Thiết bị' });
    addContext(ctx, 'Phương thức xác thực', loginFactorLabel, { group: 'Bảo mật' });
    addContext(ctx, 'Trạng thái', 'Đăng nhập thành công', { group: 'Bảo mật', kind: 'status' });

    await deps.auditLogService?.record({
      module: 'RBAC',
      action: 'Đăng nhập',
      detail: `${user.employee.fullName} (${user.username})`,
      message: `đăng nhập hệ thống từ ${meta.deviceLabel} (IP: ${meta.ipAddress})`,
      actor: {
        id: user.id,
        fullName: user.employee.fullName,
        username: user.username,
        isSystemAccount: user.isSystemAccount,
      },
      ipAddress: meta.ipAddress,
      deviceLabel: meta.deviceLabel,
      metadata: buildAuditMetadata({
        operationType: 'EVENT',
        subject: `${user.employee.fullName} (${user.username})`,
        context: ctx,
        extra: {
          targetUserId: user.id,
          targetUsername: user.username,
          loginFactor,
          ...sessionAuditMetadata('LOGIN', 'SUCCEEDED', 'AUTHENTICATED', sessionId),
        },
      }),
    });
  }

  if (!user.isSystemAccount) {
    deps.posSocketGateway?.emitRbacUpdated?.({ reason: 'session_changed' });
  }
  return result;
}

async function verifyRefreshClaims(
  deps: IamRuntimeDeps,
  refreshToken: string,
): Promise<RefreshClaims> {
  try {
    return await deps.jwtService.verifyAsync<RefreshClaims>(refreshToken, { audience: STAFF_REFRESH_AUDIENCE });
  } catch (error) {
    const expired = error instanceof Error && error.name === 'TokenExpiredError';
    throw new UnauthorizedException({
      code: expired ? ErrorCodes.AUTH_TOKEN_EXPIRED : ErrorCodes.AUTH_TOKEN_INVALID,
      message: expired ? 'Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại' : 'Refresh token không hợp lệ',
    });
  }
}

export async function refreshAccessTokenHelper(
  deps: IamRuntimeDeps,
  refreshToken: string,
): Promise<LoginResult> {
  let actor: { id: number; username: string; fullName: string; isSystemAccount?: boolean } | undefined;
  let tokenSid: string | null = null;
  try {
    const claims = await verifyRefreshClaims(deps, refreshToken);
    const userId = typeof claims.sub === 'number' ? claims.sub : Number(claims.sub);
    if (claims.tokenType !== 'refresh' || !Number.isSafeInteger(userId) || userId < 1) {
      throw new UnauthorizedException({ code: ErrorCodes.AUTH_TOKEN_INVALID, message: 'Refresh token không hợp lệ' });
    }
    const user = await findUserWithEmployee(deps.prisma, userId);
    if (user?.isSystemAccount) {
      markRequestAsSystemAccount();
    }
    if (!user?.isActive || user.employee.isDeleted) {
      throw new UnauthorizedException({ code: ErrorCodes.AUTH_TOKEN_INVALID, message: 'Tài khoản không hoạt động' });
    }
    actor = { id: user.id, username: user.username, fullName: user.employee.fullName, isSystemAccount: user.isSystemAccount };
    tokenSid = extractTokenSessionId(claims);
    assertActiveSessionMatches(user, tokenSid);
    const activeSid = tokenSid ?? (user.activeSessionId?.trim() || randomUUID());

    const result = {
      ...(await issueTokens(deps, user, activeSid)),
      user: toAuthUser(user),
      ...(user.activeSessionRecoveryExpiresAt
        ? { recoveryExpiresAt: user.activeSessionRecoveryExpiresAt.toISOString() } : {}),
    };
    await recordSessionAudit(deps.auditLogService, 'REFRESH', 'SUCCEEDED', 'SESSION_RENEWED', { actor, sessionId: activeSid });
    return result;
  } catch (error) {
    const failure = sessionAuditFailure(error);
    await recordSessionAudit(deps.auditLogService, 'REFRESH', failure.outcome, failure.reason, { actor, sessionId: tokenSid });
    throw error;
  }
}

export async function recordStaffSessionActivity(
  deps: IamRuntimeDeps,
  actor: AuthPrincipal,
): Promise<void> {
  const sessionId = actor.sessionId;
  if (!sessionId) throw buildRevokedSessionException();
  const deadline = await deps.prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${actor.id} FOR UPDATE`;
    const user = await tx.user.findUnique({
      where: { id: actor.id },
      select: {
        id: true,
        isActive: true,
        isSuperAdmin: true,
        mfaSecretEncrypted: true,
        activeSessionId: true,
        activeSessionAt: true,
        activeSessionActivityAt: true,
        activeSessionMfaVerified: true,
        lastRevokedNotice: true,
      },
    });
    if (!user?.isActive) throw buildRevokedSessionException(user?.lastRevokedNotice);
    const now = new Date();
    const current = assertActiveSessionMatches(user, sessionId, now.getTime());
    const previousActivity = user.activeSessionActivityAt ?? user.activeSessionAt;
    if (previousActivity && now.getTime() - previousActivity.getTime() < 30_000) return current;
    await tx.user.update({ where: { id: actor.id }, data: { activeSessionActivityAt: now } });
    return staffSessionDeadline({ ...user, activeSessionActivityAt: now });
  });
  if (deadline !== null) deps.posSocketGateway?.updateStaffSessionDeadline?.(sessionId, actor.id, deadline);
}

export async function logoutHelper(
  deps: IamRuntimeDeps,
  session: { userId?: number; sessionId?: string | null } | null,
  clientMeta?: ClientMeta,
): Promise<void> {
  if (!session?.userId || typeof deps.prisma.user?.updateMany !== 'function') {
    return;
  }

  const meta = resolveClientMeta(clientMeta);
  const existingUser =
    typeof deps.prisma.user?.findUnique === 'function'
      ? await deps.prisma.user.findUnique({
          where: { id: session.userId },
          select: { isSystemAccount: true },
        })
      : null;
  const isSystemAccount = Boolean(existingUser?.isSystemAccount);
  if (isSystemAccount) {
    markRequestAsSystemAccount();
  }
  const now = new Date().toISOString();
  const result = await deps.prisma.user.updateMany({
    where: {
      id: session.userId,
      ...(session.sessionId ? { activeSessionId: session.sessionId } : {}),
    },
    data: {
      activeSessionId: null,
      lastRevokedNotice: {
        reason: 'LOGGED_OUT',
        at: now,
      } as Prisma.InputJsonValue,
    },
  });

  if (result.count > 0) {
    await completeLogout(deps, session.userId, session.sessionId, now, meta, 'LOGGED_OUT', isSystemAccount);
  } else {
    await recordSessionAudit(deps.auditLogService, 'LOGOUT', 'NOOP', 'SESSION_NOT_CURRENT', {
      actor: { id: session.userId, ...(isSystemAccount ? { isSystemAccount: true } : {}) },
      client: meta,
      sessionId: session.sessionId,
    });
  }
}

async function completeLogout(
  deps: IamRuntimeDeps,
  userId: number,
  sessionId: string | null | undefined,
  at: string,
  meta: ClientMeta,
  auditReason: 'LOGGED_OUT' | 'SELF_REAUTH_REVOKE',
  isSystemAccount = false,
): Promise<void> {
  await deps.prisma.pushSubscription
    ?.deleteMany?.({ where: { userId, ...(sessionId ? { sessionId } : {}) } })
    .catch(() => undefined);
  if (sessionId) deps.posSocketGateway?.emitSessionRevoked(sessionId, { reason: 'LOGGED_OUT', at }, userId);
  if (!isSystemAccount) {
    deps.posSocketGateway?.emitRbacUpdated?.({ reason: 'session_changed' });
  }
  if (isSystemAccount) {
    return;
  }
  const logoutCtx: AuditContextEntry[] = [];
  addContext(
    logoutCtx,
    'Hình thức đăng xuất',
    auditReason === 'SELF_REAUTH_REVOKE' ? 'Đăng xuất có xác thực lại mật khẩu/2FA' : 'Đăng xuất chủ động',
    { group: 'Phiên & Thiết bị' },
  );
  addContext(logoutCtx, 'Thiết bị', meta.deviceLabel, { group: 'Phiên & Thiết bị' });
  addContext(logoutCtx, 'Địa chỉ IP', meta.ipAddress, { group: 'Phiên & Thiết bị' });

  await deps.auditLogService?.record({
    module: 'RBAC',
    action: 'Đăng xuất',
    detail: `Tài khoản #${userId}`,
    message: `đăng xuất khỏi hệ thống trên ${meta.deviceLabel} (IP: ${meta.ipAddress})`,
    actor: userId,
    ipAddress: meta.ipAddress,
    deviceLabel: meta.deviceLabel,
    metadata: buildAuditMetadata({
      operationType: 'EVENT',
      subject: `Tài khoản #${userId}`,
      context: logoutCtx,
      extra: { targetUserId: userId, ...sessionAuditMetadata('LOGOUT', 'SUCCEEDED', auditReason, sessionId) },
    }),
  });
}

export async function revokeOwnSessionHelper(
  deps: IamRuntimeDeps,
  actor: AuthPrincipal,
  input: RevokeOwnSessionInput,
): Promise<void> {
  const sessionId = actor.sessionId;
  if (!sessionId) throw buildRevokedSessionException();
  const meta = resolveClientMeta();
  const candidate = await deps.prisma.user.findUnique({ where: { id: actor.id }, select: { passwordHash: true } });
  if (!candidate) throw buildRevokedSessionException();
  if (!await verifyPassword(input.currentPassword, candidate.passwordHash)) {
    await recordSessionAudit(deps.auditLogService, 'LOGOUT', 'DENIED', 'AUTH_CREDENTIALS_INVALID', { actor, sessionId, client: meta });
    throw new ForbiddenException({ code: ErrorCodes.AUTH_CREDENTIALS_INVALID, message: 'Mật khẩu hiện tại không chính xác.' });
  }
  const result = await deps.prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${actor.id} FOR UPDATE`;
    const user = await findUserWithEmployee(tx, actor.id);
    if (!user?.isActive || user.employee.isDeleted || user.passwordHash !== candidate.passwordHash) {
      throw buildRevokedSessionException(user?.lastRevokedNotice);
    }
    const now = new Date();
    assertActiveSessionMatches(user, sessionId, now.getTime());

    let mfaStep: number | undefined;
    if (user.mfaSecretEncrypted) {
      const verification = await verifyCurrentTotp(tx, user, input.totpCode, deps.config.get('mfaEncryptionKey'), now);
      if ('exception' in verification) {
        const exception = verification.exception;
        return { exception: exception.getStatus() === HttpStatus.UNAUTHORIZED
          ? new ForbiddenException(exception.getResponse()) : exception };
      }
      mfaStep = verification.value;
    }
    const at = now.toISOString();
    await tx.user.update({ where: { id: user.id }, data: {
      activeSessionId: null,
      activeSessionRecoveryExpiresAt: null,
      ...CLEAR_PENDING_MFA,
      lastRevokedNotice: { reason: 'LOGGED_OUT', at },
      ...(mfaStep === undefined ? {} : { mfaLastUsedStep: mfaStep, mfaFailedAttempts: 0, mfaAttemptWindowAt: null }),
    } });
    return { at, isSystemAccount: user.isSystemAccount };
  });
  if (result.exception) {
    const failure = sessionAuditFailure(result.exception);
    await recordSessionAudit(deps.auditLogService, 'LOGOUT', failure.outcome, failure.reason, { actor, sessionId, client: meta });
    throw result.exception;
  }
  await completeLogout(deps, actor.id, sessionId, result.at, meta, 'SELF_REAUTH_REVOKE', result.isSystemAccount);
}

export async function revokeUserSessionHelper(
  deps: IamRuntimeDeps,
  targetUserId: number,
  actor: AuthPrincipal,
  clientMeta?: ClientMeta,
): Promise<{ revoked: boolean; userId: number }> {
  const existing = await deps.prisma.user.findUnique({
    where: { id: targetUserId },
    select: {
      id: true,
      username: true,
      isSuperAdmin: true,
      isSystemAccount: true,
      activeSessionId: true,
      activeSessionIp: true,
      activeSessionDevice: true,
      employee: { select: { fullName: true } },
    },
  });
  if (!existing || existing.isSystemAccount) {
    await recordSessionAudit(deps.auditLogService, 'ADMIN_REVOKE', 'DENIED', 'ACCOUNT_UNAVAILABLE', {
      actor, client: clientMeta, targetUserId,
    });
    throw new NotFoundException('Không tìm thấy tài khoản');
  }
  if (existing.isSuperAdmin && existing.id !== actor.id) {
    await recordSessionAudit(deps.auditLogService, 'ADMIN_REVOKE', 'DENIED', 'RBAC_SUPER_ADMIN_REQUIRED', {
      actor, client: clientMeta, targetUserId,
    });
    throw new ForbiddenException({
      code: ErrorCodes.RBAC_SUPER_ADMIN_REQUIRED,
      message: 'Không thể thu hồi phiên của tài khoản Super Admin khác',
    });
  }

  const meta = resolveClientMeta(clientMeta);
  const now = new Date().toISOString();
  const notice: RevokedSessionNotice = {
    reason: 'ADMIN_REVOKED',
    at: now,
  };

  const sessionId = existing.activeSessionId;
  const revoked = sessionId !== null && (await deps.prisma.user.updateMany({
    where: { id: targetUserId, activeSessionId: sessionId },
    data: { activeSessionId: null, lastRevokedNotice: notice as Prisma.InputJsonValue },
  })).count === 1;

  if (revoked && sessionId) {
    await deps.prisma.pushSubscription
      ?.deleteMany?.({ where: { userId: targetUserId, sessionId } })
      .catch(() => undefined);
    deps.posSocketGateway?.emitSessionRevoked(sessionId, notice);
    deps.posSocketGateway?.emitRbacUpdated?.({ reason: 'session_changed' });
  }

  const revokeChanges: AuditChangeEntry[] = [];
  const revokeContext: AuditContextEntry[] = [];
  if (revoked) {
    addChange(
      revokeChanges,
      'Phiên đăng nhập',
      `Đang hoạt động (${existing.activeSessionDevice ?? 'Thiết bị'} · ${existing.activeSessionIp ?? 'N/A'})`,
      'Đã thu hồi từ xa (ADMIN_REVOKED)',
      { group: 'Phiên đăng nhập', kind: 'status' },
    );
  } else {
    addContext(revokeContext, 'Kết quả', sessionId ? 'Phiên không còn hiệu lực hiện tại' : 'Không có phiên đang mở', {
      group: 'Chi tiết thu hồi',
      kind: 'status',
    });
    addContext(revokeContext, 'Thiết bị thao tác', meta.deviceLabel, { group: 'Chi tiết thu hồi' });
  }

  await deps.auditLogService?.record({
    module: 'RBAC',
    action: revoked ? 'Thu hồi phiên' : 'Yêu cầu thu hồi phiên',
    detail: `${existing.employee.fullName} (${existing.username})`,
    message: `${revoked ? 'thu hồi' : 'yêu cầu thu hồi'} phiên đăng nhập từ xa đối với ${existing.employee.fullName} (${existing.username})`,
    actor: actor.id,
    ipAddress: meta.ipAddress,
    deviceLabel: meta.deviceLabel,
    metadata: buildAuditMetadata({
      operationType: revoked ? 'STATE_CHANGE' : 'EVENT',
      subject: `${existing.employee.fullName} (${existing.username})`,
      changes: revokeChanges,
      context: revokeContext,
      extra: {
        targetUserId,
        targetUsername: existing.username,
        ...sessionAuditMetadata('ADMIN_REVOKE', revoked ? 'SUCCEEDED' : 'NOOP',
          revoked ? 'ADMIN_REVOKED' : sessionId ? 'SESSION_NOT_CURRENT' : 'NO_ACTIVE_SESSION', sessionId),
        revokedIp: existing.activeSessionIp ?? null,
        revokedDevice: existing.activeSessionDevice ?? null,
      },
    }),
  });

  return {
    revoked,
    userId: targetUserId,
  };
}

export async function getUserSessionHistoryHelper(
  deps: IamRuntimeDeps,
  targetUserId: number,
  limit = 5,
): Promise<UserSessionHistoryResponse> {
  const user = await findUserWithEmployee(deps.prisma, targetUserId);
  if (!user || user.isSystemAccount) {
    throw new NotFoundException('Không tìm thấy tài khoản');
  }

  const safeLimit = Math.min(Math.max(Math.trunc(limit) || 5, 1), 20);
  const selfActions: string[] = [...SELF_SESSION_HISTORY_ACTIONS];

  const rows =
    typeof (deps.prisma as unknown as { auditLog?: { findMany?: unknown } }).auditLog?.findMany === 'function'
      ? await deps.prisma.auditLog.findMany({
          where: {
            module: 'RBAC',
            action: { in: ALL_SESSION_HISTORY_ACTIONS },
            OR: [
              { metadata: { path: ['targetUserId'], equals: targetUserId } },
              {
                AND: [
                  { actorId: targetUserId },
                  { action: { in: selfActions } },
                ],
              },
            ],
          },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: safeLimit,
        })
      : [];

  const filteredRows = rows
    .filter((row) => {
      if (row.module !== 'RBAC' || !ALL_SESSION_HISTORY_ACTIONS.includes(row.action)) {
        return false;
      }
      const meta = asObject(row.metadata);
      if (meta.targetUserId !== undefined && meta.targetUserId !== null) {
        return Number(meta.targetUserId) === targetUserId;
      }
      return row.actorId === targetUserId && selfActions.includes(row.action);
    })
    .slice(0, safeLimit);

  return UserSessionHistoryResponseSchema.parse({
    user: {
      id: user.id,
      username: user.username,
      fullName: user.employee.fullName,
      isSuperAdmin: user.isSuperAdmin,
      isActive: user.isActive,
    },
    currentSession: buildSessionStatus(deps, user),
    items: filteredRows.map((row) => mapSessionAuditRow(row)),
  });
}
