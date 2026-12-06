import { createHash } from 'node:crypto';
import { HttpException } from '@nestjs/common';
import { ErrorCodes, type AuditContextEntry } from '@fnb/shared';
import type { ClientMeta } from '../security/client-info.util';
import type { AuditActor, AuditLogService } from './audit-log.service';
import { addContext, buildAuditMetadata } from './audit-change.util';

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

const reasonLabelVi: Record<string, string> = {
  AUTH_CREDENTIALS_INVALID: 'Sai tên đăng nhập hoặc mật khẩu',
  AUTH_MFA_INVALID: 'Mã xác thực 2FA không hợp lệ',
  AUTH_MFA_REQUIRED: 'Yêu cầu xác thực 2FA',
  AUTH_MFA_SETUP_REQUIRED: 'Yêu cầu thiết lập xác thực 2FA',
  AUTH_ORIGIN_NOT_ALLOWED: 'Nguồn truy cập không được phép',
  AUTH_SESSION_CONFLICT_ONLINE: 'Tài khoản đang hoạt động ở thiết bị khác',
  AUTH_SESSION_REPLACED: 'Phiên bị thay thế bởi đăng nhập mới',
  AUTH_SESSION_REVOKED: 'Phiên đăng nhập đã bị thu hồi',
  AUTH_TOKEN_EXPIRED: 'Phiên / Token đã hết hạn',
  AUTH_TOKEN_INVALID: 'Token không hợp lệ',
  AUTH_TOKEN_MISSING: 'Thiếu thông tin xác thực',
  RBAC_SUPER_ADMIN_REQUIRED: 'Yêu cầu quyền Super Admin',
  VALIDATION_FAILED: 'Dữ liệu đầu vào không hợp lệ',
  RATE_LIMIT_EXCEEDED: 'Vượt quá giới hạn tần suất yêu cầu',
  ACCOUNT_UNAVAILABLE: 'Tài khoản không tồn tại hoặc bị khoá',
  SESSION_RENEWED: 'Làm mới phiên thành công',
  SESSION_NOT_CURRENT: 'Phiên yêu cầu không phải phiên hiện hành',
  AUTHENTICATED: 'Đăng nhập thành công',
  LOGGED_OUT: 'Đã đăng xuất',
  SELF_REAUTH_REVOKE: 'Tự đăng xuất xác thực lại',
  ADMIN_REVOKED: 'Quản trị viên thu hồi phiên',
  NO_ACTIVE_SESSION: 'Không có phiên đang hoạt động',
  NO_SESSION_CREDENTIAL: 'Không có thông tin phiên',
  MFA_SETUP_STARTED: 'Bắt đầu thiết lập / thay thế 2FA',
  MFA_PROFILE_UPDATED: 'Cập nhật cấu hình xác thực 2FA',
  REQUEST_DENIED: 'Yêu cầu bị từ chối',
  INTERNAL_ERROR: 'Lỗi hệ thống nội bộ',
};

export function formatSessionReasonVi(reason: string): string {
  return reasonLabelVi[reason] ?? reason;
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
  const ctx: AuditContextEntry[] = [];
  addContext(ctx, 'Sự kiện bảo mật', action, { group: 'Chi tiết sự kiện' });
  addContext(
    ctx,
    'Kết quả',
    outcome === 'SUCCEEDED' ? 'Thành công' : outcome === 'DENIED' ? 'Bị từ chối' : outcome === 'NOOP' ? 'Không thay đổi' : 'Lỗi',
    { group: 'Chi tiết sự kiện', kind: 'status' },
  );
  addContext(ctx, 'Lý do / Chi tiết', formatSessionReasonVi(reason), { group: 'Chi tiết sự kiện' });
  if (context?.client?.deviceLabel) {
    addContext(ctx, 'Thiết bị', context.client.deviceLabel, { group: 'Thiết bị & Mạng' });
  }
  if (context?.client?.ipAddress) {
    addContext(ctx, 'Địa chỉ IP', context.client.ipAddress, { group: 'Thiết bị & Mạng' });
  }
  await audit?.record({
    module: 'RBAC',
    action,
    detail: action,
    actor: context?.actor,
    ipAddress: context?.client?.ipAddress,
    deviceLabel: context?.client?.deviceLabel,
    metadata: buildAuditMetadata({
      operationType: 'EVENT',
      subject: action,
      context: ctx,
      extra: {
        ...sessionAuditMetadata(event, outcome, reason, context?.sessionId),
        ...(targetUserId === undefined || targetUserId === null ? {} : { targetUserId }),
      },
    }),
  });
}
