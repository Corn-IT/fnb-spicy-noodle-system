import { randomUUID } from 'node:crypto';
import { UnauthorizedException } from '@nestjs/common';
import {
  ErrorCodes,
  RevokedSessionNoticeSchema,
  type RevokedSessionNotice,
} from '@fnb/shared';
import { durationToMilliseconds } from '../utils/duration.util';

export const DEFAULT_STAFF_SESSION_IDLE_TTL = '6h';
export const DEFAULT_STAFF_SESSION_ABSOLUTE_TTL = '16h';
export const DEFAULT_SUPERADMIN_SESSION_IDLE_TTL = '1h';
export const DEFAULT_SUPERADMIN_SESSION_ABSOLUTE_TTL = '12h';
export const MIN_SESSION_TTL_MS = 60_000;
export const MAX_SESSION_TTL_MS = 7 * 24 * 60 * 60_000;

export interface SessionLifetimePair {
  idleMs: number;
  absoluteMs: number;
}

export interface StaffSessionLifetimes {
  staff: SessionLifetimePair;
  superAdmin: SessionLifetimePair;
}

function parseSessionDurationMs(raw: string | undefined, fallback: string): number {
  const candidate = raw?.trim();
  if (candidate) {
    try {
      const ms = durationToMilliseconds(candidate);
      if (ms >= MIN_SESSION_TTL_MS && ms <= MAX_SESSION_TTL_MS) {
        return ms;
      }
    } catch {
      // Fallback to safe default outside startup validation
    }
  }
  return durationToMilliseconds(fallback);
}

export function resolveStaffSessionLifetimes(
  env: NodeJS.ProcessEnv = process.env,
): StaffSessionLifetimes {
  const staffAbsoluteMs = parseSessionDurationMs(
    env.FNB_STAFF_SESSION_ABSOLUTE_TTL,
    DEFAULT_STAFF_SESSION_ABSOLUTE_TTL,
  );
  const staffIdleMs = Math.min(
    parseSessionDurationMs(env.FNB_STAFF_SESSION_IDLE_TTL, DEFAULT_STAFF_SESSION_IDLE_TTL),
    staffAbsoluteMs,
  );
  const superAdminAbsoluteMs = parseSessionDurationMs(
    env.FNB_SUPERADMIN_SESSION_ABSOLUTE_TTL,
    DEFAULT_SUPERADMIN_SESSION_ABSOLUTE_TTL,
  );
  const superAdminIdleMs = Math.min(
    parseSessionDurationMs(
      env.FNB_SUPERADMIN_SESSION_IDLE_TTL,
      DEFAULT_SUPERADMIN_SESSION_IDLE_TTL,
    ),
    superAdminAbsoluteMs,
  );

  return {
    staff: { idleMs: staffIdleMs, absoluteMs: staffAbsoluteMs },
    superAdmin: { idleMs: superAdminIdleMs, absoluteMs: superAdminAbsoluteMs },
  };
}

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
  const lifetimes = resolveStaffSessionLifetimes();
  const { idleMs, absoluteMs } = user.isSuperAdmin ? lifetimes.superAdmin : lifetimes.staff;
  return Math.min(startedAt + absoluteMs, activityAt + idleMs);
}

export function newStaffSessionId(): string {
  return randomUUID();
}

export function satisfiesStaffSessionMfa(user: SessionRecordLike): boolean {
  return !user.mfaSecretEncrypted ||
    (!user.activeSessionId?.startsWith(PASSWORD_ONLY_PREFIX) && user.activeSessionMfaVerified === true);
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
      : notice?.reason === 'MFA_CHANGED'
        ? 'Cài đặt xác thực hai bước vừa thay đổi. Vui lòng đăng nhập lại.'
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
