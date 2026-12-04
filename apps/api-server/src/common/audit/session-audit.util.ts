import { createHash } from 'node:crypto';
import { HttpException } from '@nestjs/common';
import { ErrorCodes } from '@fnb/shared';
import type { ClientMeta } from '../security/client-info.util';
import type { AuditActor, AuditLogService } from './audit-log.service';

export type SessionAuditEvent = 'LOGIN' | 'REFRESH' | 'LOGOUT' | 'ADMIN_REVOKE' | 'MFA_PROFILE';
type SessionAuditOutcome = 'SUCCEEDED' | 'DENIED' | 'NOOP' | 'ERROR';

const trustedDenialReasons = new Set<string>([
  ErrorCodes.AUTH_CREDENTIALS_INVALID,
  ErrorCodes.AUTH_MFA_INVALID,
  ErrorCodes.AUTH_MFA_REQUIRED,
  ErrorCodes.AUTH_MFA_SETUP_REQUIRED,
  ErrorCodes.AUTH_ORIGIN_NOT_ALLOWED,
  ErrorCodes.AUTH_SESSION_CONFLICT_ONLINE,
  ErrorCodes.AUTH_SESSION_REPLACED,
  ErrorCodes.AUTH_SESSION_REVOKED,
  ErrorCodes.AUTH_TOKEN_EXPIRED,
  ErrorCodes.AUTH_TOKEN_INVALID,
  ErrorCodes.AUTH_TOKEN_MISSING,
  ErrorCodes.RBAC_SUPER_ADMIN_REQUIRED,
  ErrorCodes.VALIDATION_FAILED,
  'RATE_LIMIT_EXCEEDED',
]);

const sessionActions: Record<SessionAuditEvent, string> = {
  LOGIN: 'Đăng nhập thất bại',
  REFRESH: 'Làm mới phiên',
  LOGOUT: 'Yêu cầu đăng xuất',
  ADMIN_REVOKE: 'Yêu cầu thu hồi phiên',
  MFA_PROFILE: 'Quản lý xác thực hai bước',
};

export function getHttpSessionAuditEvent(method: string, path: string): SessionAuditEvent | undefined {
  if (method !== 'POST') return undefined;
  switch (path.split('?')[0]?.replace(/\/+$/, '').toLowerCase()) {
    case '/api/v1/auth/login': return 'LOGIN';
    case '/api/v1/auth/refresh': return 'REFRESH';
    case '/api/v1/auth/logout': return 'LOGOUT';
    case '/api/v1/profile/mfa/setup':
    case '/api/v1/profile/mfa/confirm':
    case '/api/v1/profile/mfa/disable':
    case '/api/v1/profile/mfa/recovery-codes': return 'MFA_PROFILE';
    default: return /^\/api\/v1\/users\/\d+\/revoke-session\/?(?:\?|$)/i.test(path) ? 'ADMIN_REVOKE' : undefined;
  }
}

function sessionReference(sessionId: string): string {
  return createHash('sha256').update('fnb:iam:audit:v1:').update(sessionId).digest('hex').slice(0, 24);
}

export function sessionAuditMetadata(
  sessionEvent: SessionAuditEvent,
  outcome: SessionAuditOutcome,
  reason: string,
  sessionId?: string | null,
  previousSessionId?: string | null,
) {
  return {
    sessionEvent,
    outcome,
    reason,
    ...(sessionId ? { sessionRef: sessionReference(sessionId) } : {}),
    ...(previousSessionId ? { previousSessionRef: sessionReference(previousSessionId) } : {}),
  };
}

export function sessionAuditFailure(error: unknown): { outcome: 'DENIED' | 'ERROR'; reason: string } {
  if (!(error instanceof HttpException) || error.getStatus() >= 500) {
    return { outcome: 'ERROR', reason: 'INTERNAL_ERROR' };
  }
  const response = error.getResponse();
  const code = typeof response === 'object' && response !== null && 'code' in response ? response.code : undefined;
  return { outcome: 'DENIED', reason: typeof code === 'string' && trustedDenialReasons.has(code) ? code : 'REQUEST_DENIED' };
}

export async function recordSessionAudit(
  audit: AuditLogService | undefined,
  event: SessionAuditEvent,
  outcome: SessionAuditOutcome,
  reason: string,
  context?: { actor?: AuditActor; sessionId?: string | null; client?: ClientMeta; targetUserId?: number },
): Promise<void> {
  const action = sessionActions[event];
  const targetUserId = context?.targetUserId ?? context?.actor?.id;
  await audit?.record({
    module: 'RBAC',
    action,
    detail: action,
    actor: context?.actor,
    ipAddress: context?.client?.ipAddress,
    deviceLabel: context?.client?.deviceLabel,
    metadata: {
      ...sessionAuditMetadata(event, outcome, reason, context?.sessionId),
      ...(targetUserId === undefined || targetUserId === null ? {} : { targetUserId }),
    },
  });
}
