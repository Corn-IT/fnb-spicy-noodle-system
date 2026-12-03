import { HttpException, HttpStatus, UnauthorizedException } from '@nestjs/common';
import { ErrorCodes, type LoginRequest } from '@fnb/shared';
import type { Prisma } from '@prisma/client';
import { decryptTotpSeed, matchingTotpStep } from './iam-totp';
import type { UserWithEmployee } from './iam-shared.helper';

const MAX_FAILED_CODES = 5;
const ATTEMPT_WINDOW_MS = 5 * 60_000;

type MfaVerification = { step: number } | { exception: HttpException; failedCode?: true };

export async function verifyMfaForSession(
  tx: Prisma.TransactionClient,
  user: UserWithEmployee,
  input: Pick<LoginRequest, 'totpCode'>,
  key: string | undefined,
  now: Date,
): Promise<MfaVerification> {
  if (!key || !user.mfaSecretEncrypted) {
    return { exception: new UnauthorizedException({
      code: ErrorCodes.AUTH_MFA_SETUP_REQUIRED,
      message: 'Tài khoản chưa được thiết lập xác thực hai bước. Vui lòng liên hệ người quản trị.',
    }) };
  }
  if (!input.totpCode) {
    return { exception: new UnauthorizedException({
      code: ErrorCodes.AUTH_MFA_REQUIRED,
      message: 'Vui lòng nhập mã 6 chữ số từ ứng dụng xác thực.',
    }) };
  }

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

  const seed = decryptTotpSeed(user.mfaSecretEncrypted, key, user.id);
  const step = matchingTotpStep(seed, input.totpCode, now.getTime());
  if (step !== null && (user.mfaLastUsedStep === null || step > user.mfaLastUsedStep)) {
    return { step };
  }

  await tx.user.update({ where: { id: user.id }, data: {
    mfaAttemptWindowAt: activeWindow ? windowAt : now,
    mfaFailedAttempts: attempts + 1,
  } });
  return { failedCode: true, exception: new UnauthorizedException({
    code: ErrorCodes.AUTH_MFA_INVALID,
    message: 'Mã xác thực không hợp lệ hoặc đã được dùng. Vui lòng nhập mã mới.',
  }) };
}
