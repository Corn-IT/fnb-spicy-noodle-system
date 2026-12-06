import { BadRequestException, InternalServerErrorException } from '@nestjs/common';
import { ErrorCodes } from '@fnb/shared';
import { describe, expect, it, vi } from 'vitest';
import {
  formatSessionReasonVi,
  getHttpSessionAuditEvent,
  recordSessionAudit,
  sessionAuditFailure,
} from '../session-audit.util';

describe('session-audit.util', () => {
  it('maps HTTP session endpoints and failure responses accurately', () => {
    expect(getHttpSessionAuditEvent('GET', '/api/v1/auth/login')).toBeUndefined();
    expect(getHttpSessionAuditEvent('POST', '/api/v1/auth/login')).toBe('LOGIN');
    expect(getHttpSessionAuditEvent('POST', '/api/v1/auth/refresh')).toBe('REFRESH');
    expect(getHttpSessionAuditEvent('POST', '/api/v1/auth/logout')).toBe('LOGOUT');
    expect(getHttpSessionAuditEvent('POST', '/api/v1/profile/mfa/setup')).toBe('MFA_PROFILE');
    expect(getHttpSessionAuditEvent('POST', '/api/v1/profile/mfa/confirm')).toBe('MFA_PROFILE');
    expect(getHttpSessionAuditEvent('POST', '/api/v1/profile/mfa/disable')).toBe('MFA_PROFILE');
    expect(getHttpSessionAuditEvent('POST', '/api/v1/profile/mfa/recovery-codes')).toBe('MFA_PROFILE');
    expect(getHttpSessionAuditEvent('POST', '/api/v1/users/12/revoke-session')).toBe('ADMIN_REVOKE');
    expect(getHttpSessionAuditEvent('POST', '/api/v1/other')).toBeUndefined();

    expect(sessionAuditFailure(new InternalServerErrorException('boom'))).toEqual({
      outcome: 'ERROR',
      reason: 'INTERNAL_ERROR',
    });
    expect(sessionAuditFailure(new BadRequestException('untrusted-code'))).toEqual({
      outcome: 'DENIED',
      reason: 'REQUEST_DENIED',
    });
  });

  it('translates security reason codes into Vietnamese and builds schemaVersion 2 EVENT metadata across all outcomes', async () => {
    expect(formatSessionReasonVi(ErrorCodes.AUTH_CREDENTIALS_INVALID)).toBe('Sai tên đăng nhập hoặc mật khẩu');
    expect(formatSessionReasonVi('ADMIN_REVOKED')).toBe('Quản trị viên thu hồi phiên');
    expect(formatSessionReasonVi('CUSTOM_CODE')).toBe('CUSTOM_CODE');

    const failure = sessionAuditFailure(
      new BadRequestException({ code: ErrorCodes.VALIDATION_FAILED, message: 'invalid' }),
    );
    expect(failure).toEqual({ outcome: 'DENIED', reason: ErrorCodes.VALIDATION_FAILED });

    const auditLog = { record: vi.fn().mockResolvedValue(undefined) };
    await recordSessionAudit(auditLog as never, 'ADMIN_REVOKE', 'DENIED', ErrorCodes.RBAC_SUPER_ADMIN_REQUIRED, {
      actor: { id: 2, fullName: 'Quản lý', username: 'manager' },
      targetUserId: 1,
      client: { ipAddress: '10.0.0.9', deviceLabel: 'Chrome · macOS', userAgent: 'Mozilla/5.0' },
    });

    expect(auditLog.record).toHaveBeenCalledWith(
      expect.objectContaining({
        module: 'RBAC',
        action: 'Yêu cầu thu hồi phiên',
        metadata: expect.objectContaining({
          schemaVersion: 2,
          operationType: 'EVENT',
          outcome: 'DENIED',
          reason: ErrorCodes.RBAC_SUPER_ADMIN_REQUIRED,
          targetUserId: 1,
          context: expect.arrayContaining([
            expect.objectContaining({ label: 'Kết quả', value: 'Bị từ chối', kind: 'status' }),
            expect.objectContaining({ label: 'Lý do / Chi tiết', value: 'Yêu cầu quyền Super Admin' }),
            expect.objectContaining({ label: 'Thiết bị', value: 'Chrome · macOS' }),
          ]),
        }),
      }),
    );

    await recordSessionAudit(auditLog as never, 'REFRESH', 'SUCCEEDED', 'SESSION_RENEWED', { sessionId: 'sid-1' });
    await recordSessionAudit(auditLog as never, 'LOGOUT', 'NOOP', 'NO_SESSION_CREDENTIAL');
    await recordSessionAudit(auditLog as never, 'LOGIN', 'ERROR', 'INTERNAL_ERROR');
    expect(auditLog.record).toHaveBeenCalledTimes(4);
  });
});
