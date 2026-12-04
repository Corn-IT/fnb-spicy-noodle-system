import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { HttpException, HttpStatus, UnauthorizedException } from '@nestjs/common';
import { ErrorCodes } from '@fnb/shared';
import type { Prisma } from '@prisma/client';
import { decryptTotpSeed, matchingTotpStep } from './iam-totp';
import type { UserWithEmployee } from './iam-shared.helper';

const MAX_FAILED_CODES = 5;
const ATTEMPT_WINDOW_MS = 5 * 60_000;
export const RECOVERY_WINDOW_MS = 10 * 60_000;
export const RESET_MFA_ATTEMPTS = { mfaFailedAttempts: 0, mfaAttemptWindowAt: null } as const;
export const CLEAR_PENDING_MFA = {
  mfaPendingSecretEncrypted: null,
  mfaPendingSessionId: null,
  mfaPendingExpiresAt: null,
} as const;

type MfaFailure = { exception: HttpException; failedCode?: true };

export function hashRecoveryCode(userId: number, recoveryCode: string): string {
  return createHash('sha256').update(`fnb:staff-recovery:${userId}:${recoveryCode}`).digest('hex');
}

export function issueRecoveryCodes(): string[] {
  return Array.from({ length: 8 }, () => randomBytes(16).toString('hex').toUpperCase().match(/.{8}/g)!.join('-'));
}

export async function verifyMfaCode<T>(
  tx: Prisma.TransactionClient,
  user: UserWithEmployee,
  now: Date,
  verify: () => T | null,
): Promise<{ value: T } | MfaFailure> {
  const windowAt = user.mfaAttemptWindowAt;
  const expiresAt = (windowAt?.getTime() ?? 0) + ATTEMPT_WINDOW_MS;
  const activeWindow = Boolean(windowAt && now.getTime() < expiresAt);
  const attempts = activeWindow ? user.mfaFailedAttempts : 0;
  if (attempts >= MAX_FAILED_CODES) {
    return { exception: new HttpException({
      code: 'RATE_LIMIT_EXCEEDED',
      message: 'Bạn đã thử quá nhiều mã xác thực. Vui lòng thử lại sau.',
      details: { retryAfterSeconds: Math.ceil((expiresAt - now.getTime()) / 1000) },
    }, HttpStatus.TOO_MANY_REQUESTS) };
  }

  const value = verify();
  if (value !== null) return { value };

  await tx.user.update({ where: { id: user.id }, data: {
    mfaAttemptWindowAt: activeWindow ? windowAt : now,
    mfaFailedAttempts: attempts + 1,
  } });
  return { failedCode: true, exception: new UnauthorizedException({
    code: ErrorCodes.AUTH_MFA_INVALID,
    message: 'Mã xác thực không hợp lệ, đã hết hạn hoặc đã được dùng.',
  }) };
}

export function verifyCurrentTotp(
  tx: Prisma.TransactionClient,
  user: UserWithEmployee,
  totpCode: string | undefined,
  key: string | undefined,
  now: Date,
): Promise<{ value: number } | MfaFailure> {
  const ciphertext = user.mfaSecretEncrypted;
  if (!ciphertext) {
    return Promise.resolve({ exception: new UnauthorizedException({
      code: ErrorCodes.AUTH_MFA_SETUP_REQUIRED,
      message: 'Vui lòng bật xác thực hai bước trong Hồ sơ → Bảo mật trước khi tiếp tục.',
    }) });
  }
  if (!totpCode) {
    return Promise.resolve({ exception: new UnauthorizedException({
      code: ErrorCodes.AUTH_MFA_REQUIRED,
      message: 'Vui lòng nhập mã 6 chữ số từ ứng dụng xác thực.',
    }) });
  }
  return verifyMfaCode(tx, user, now, () => {
    if (!key) return null;
    const step = matchingTotpStep(decryptTotpSeed(ciphertext, key, user.id), totpCode, now.getTime());
    return step !== null && (user.mfaLastUsedStep === null || step > user.mfaLastUsedStep) ? step : null;
  });
}

export function verifyRecoveryCode(
  tx: Prisma.TransactionClient,
  user: UserWithEmployee,
  recoveryCode: string,
  now: Date,
): Promise<{ value: string[] } | MfaFailure> {
  return verifyMfaCode(tx, user, now, () => {
    const candidate = Buffer.from(hashRecoveryCode(user.id, recoveryCode), 'hex');
    const hashes = user.mfaRecoveryCodeHashes;
    const remaining = hashes.filter((hash) => {
      const stored = Buffer.from(hash, 'hex');
      return stored.length !== candidate.length || !timingSafeEqual(candidate, stored);
    });
    return remaining.length < hashes.length ? remaining : null;
  });
}
