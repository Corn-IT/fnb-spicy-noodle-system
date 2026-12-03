import { randomUUID } from 'node:crypto';
import { UnauthorizedException } from '@nestjs/common';
import {
  ErrorCodes,
  RevokedSessionNoticeSchema,
  type RevokedSessionNotice,
} from '@fnb/shared';
import { requiresMfa } from '../../config/env.config';

export interface SessionRecordLike {
  id?: number;
  isSuperAdmin?: boolean;
  mfaSecretEncrypted?: string | null;
  activeSessionId?: string | null;
  activeSessionAt?: Date | null;
  activeSessionActivityAt?: Date | null;
  activeSessionMfaVerified?: boolean;
  lastRevokedNotice?: unknown;
}

const PASSWORD_ONLY_PREFIX = 'pwd-only-';

export function staffSessionDeadline(user: SessionRecordLike): number | null {
  const startedAt = user.activeSessionAt?.getTime();
  if (startedAt === undefined || !Number.isFinite(startedAt)) return null;
  const activityAt = user.activeSessionActivityAt?.getTime() ?? startedAt;
  if (!Number.isFinite(activityAt) || activityAt < startedAt) return null;
  const absoluteMs = (user.isSuperAdmin ? 8 : 12) * 60 * 60_000;
  const idleMs = (user.isSuperAdmin ? 15 : 30) * 60_000;
  return Math.min(startedAt + absoluteMs, activityAt + idleMs);
}

export function allowsTemporaryPasswordOnly(user: SessionRecordLike): boolean {
  return user.id !== undefined && user.isSuperAdmin === false && user.mfaSecretEncrypted === null
    && (process.env.FNB_TEMP_PASSWORD_ONLY_USER_IDS ?? '').split(',').includes(String(user.id));
}

export function newStaffSessionId(passwordOnly = false): string {
  return passwordOnly ? `${PASSWORD_ONLY_PREFIX}${randomUUID()}` : randomUUID();
}

export function satisfiesStaffSessionMfa(user: SessionRecordLike): boolean {
  if (user.activeSessionId?.startsWith(PASSWORD_ONLY_PREFIX)) return allowsTemporaryPasswordOnly(user);
  return !requiresMfa() || user.activeSessionMfaVerified === true;
}

export function extractTokenSessionId(payload: { sid?: unknown }): string | null {
  return typeof payload.sid === 'string' && payload.sid.trim().length > 0
    ? payload.sid.trim()
    : null;
}

export function buildRevokedSessionException(rawNotice?: unknown): UnauthorizedException {
  const parsed = RevokedSessionNoticeSchema.safeParse(rawNotice);
  const notice: RevokedSessionNotice | undefined = parsed.success
    ? { reason: parsed.data.reason, at: parsed.data.at }
    : undefined;

  if (notice?.reason === 'NEW_LOGIN') {
    return new UnauthorizedException({
      code: ErrorCodes.AUTH_SESSION_REPLACED,
      message: 'Tài khoản đã đăng nhập trên thiết bị hoặc trình duyệt khác. Phiên trên máy này đã tự động kết thúc.',
      details: notice,
    });
  }

  const reasonMessage =
    notice?.reason === 'PASSWORD_CHANGED'
      ? 'Mật khẩu tài khoản vừa được thay đổi. Vui lòng đăng nhập lại.'
      : notice?.reason === 'ACCOUNT_DISABLED'
        ? 'Tài khoản vừa bị tạm khoá bởi Quản trị viên.'
        : notice?.reason === 'ADMIN_REVOKED'
          ? 'Phiên đăng nhập vừa bị Quản trị viên thu hồi từ xa.'
          : notice?.reason === 'SESSION_TIMEOUT'
            ? 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.'
          : 'Phiên đăng nhập không còn hiệu lực. Vui lòng đăng nhập lại.';

  return new UnauthorizedException({
    code: ErrorCodes.AUTH_SESSION_REVOKED,
    message: reasonMessage,
    ...(notice ? { details: notice } : {}),
  });
}

export function assertActiveSessionMatches(
  user: SessionRecordLike,
  tokenSid: string | null,
  now = Date.now(),
): number | null {
  if (!satisfiesStaffSessionMfa(user)) {
    throw buildRevokedSessionException();
  }
  const hasSessionColumn = 'activeSessionId' in user;
  if (!hasSessionColumn && tokenSid === null) {
    return null;
  }

  const dbSid =
    typeof user.activeSessionId === 'string' && user.activeSessionId.trim().length > 0
      ? user.activeSessionId.trim()
      : null;

  if (!dbSid || !tokenSid || dbSid !== tokenSid) {
    throw buildRevokedSessionException(user.lastRevokedNotice);
  }
  const deadline = staffSessionDeadline(user);
  if (deadline === null || now >= deadline) {
    throw buildRevokedSessionException({ reason: 'SESSION_TIMEOUT', at: new Date(deadline ?? now).toISOString() });
  }
  return deadline;
}
