import { describe, expect, it, vi } from 'vitest';
import { ForbiddenException } from '@nestjs/common';
import { UserPermissionsSchema, type AuthPrincipal } from '@fnb/shared';
import { AuditLogController } from '../audit-log.controller';

describe('AuditLogController permissions & privacy guards', () => {
  it('allows MENU audit view with menu:view or pos:view and passes includeMetadata:false for EMPLOYEES without employees:update', async () => {
    const auditLogService = {
      list: vi.fn().mockImplementation(async (_q, opts?: { includeClientInfo?: boolean; includeMetadata?: boolean }) => ({
        items: [
          {
            id: 50,
            module: 'EMPLOYEES',
            action: 'Cập nhật nhân viên',
            actorId: 1,
            actorFullName: 'Admin',
            actorUsername: 'admin',
            summary: 'Cập nhật lương',
            ipAddress: opts?.includeClientInfo ? '10.0.0.1' : null,
            deviceLabel: opts?.includeClientInfo ? 'Chrome' : null,
            metadata: opts?.includeMetadata === false ? {} : { schemaVersion: 2, changes: [{ field: 'Lương', from: '10', to: '20' }] },
            createdAt: new Date().toISOString(),
          },
        ],
        total: 1,
        page: 1,
        limit: 20,
        totalPages: 1,
      })),
    };
    const controller = new AuditLogController(auditLogService as never);

    const menuViewer: AuthPrincipal = {
      id: 10,
      employeeId: 10,
      username: 'menuviewer',
      isSuperAdmin: false,
      permissions: UserPermissionsSchema.parse({ menu: { view: true } }),
    };
    await controller.list({ module: 'MENU', page: 1, limit: 20 } as never, menuViewer);
    expect(auditLogService.list).toHaveBeenCalledWith(expect.objectContaining({ module: 'MENU' }), {
      includeClientInfo: false,
    });

    const empViewer: AuthPrincipal = {
      id: 11,
      employeeId: 11,
      username: 'empviewer',
      isSuperAdmin: false,
      permissions: UserPermissionsSchema.parse({ employees: { view: true, update: false } }),
    };
    const restricted = await controller.list({ module: 'EMPLOYEES', page: 1, limit: 20 } as never, empViewer);
    expect(auditLogService.list).toHaveBeenLastCalledWith(expect.objectContaining({ module: 'EMPLOYEES' }), {
      includeClientInfo: false,
      includeMetadata: false,
    });
    expect(restricted.items[0]?.metadata).toEqual({});
    expect(restricted.items[0]?.ipAddress).toBeNull();

    const empEditor: AuthPrincipal = {
      id: 12,
      employeeId: 12,
      username: 'empeditor',
      isSuperAdmin: false,
      permissions: UserPermissionsSchema.parse({ employees: { view: true, update: true } }),
    };
    const full = await controller.list({ module: 'EMPLOYEES', page: 1, limit: 20 } as never, empEditor);
    expect(auditLogService.list).toHaveBeenLastCalledWith(expect.objectContaining({ module: 'EMPLOYEES' }), {
      includeClientInfo: false,
    });
    expect(full.items[0]?.metadata).toMatchObject({ schemaVersion: 2 });

    const unauthorized: AuthPrincipal = {
      id: 13,
      employeeId: 13,
      username: 'guest',
      isSuperAdmin: false,
      permissions: UserPermissionsSchema.parse({}),
    };
    await expect(
      Promise.resolve().then(() => controller.list({ module: 'MENU', page: 1, limit: 20 } as never, unauthorized)),
    ).rejects.toThrow(ForbiddenException);
  });
});
