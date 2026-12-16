import {
  ConflictException,
  ForbiddenException,
  type HttpException,
  HttpStatus,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  ErrorCodes,
  UserListQuerySchema,
  UserPermissionsSchema,
  resolveUserRoleDisplay,
  type AuditChangeEntry,
  type AuditContextEntry,
  type AuthPrincipal,
  type CreateUserInput,
  type ResetUserPasswordInput,
  type RevokedSessionNotice,
  type UpdatePermissionsInput,
  type UpdateUserAccountInput,
  type UserAdminRecord,
  type UserListQuery,
  type UserListResponse,
} from '@fnb/shared';
import {
  formatSessionReasonVi,
  sessionAuditFailure,
} from '../../../common/audit/session-audit.util';
import {
  addChange,
  addContext,
  addCreateField,
  buildAuditMetadata,
} from '../../../common/audit/audit-change.util';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { assertActiveSessionMatches, buildRevokedSessionException } from '../../../common/security/session-validation.util';
import { hashNewPassword } from '../../../common/security/staff-password-policy';
import { compareUsersForDisplay } from '../../../common/utils/display-order.util';
import { buildIyFallbackKeywords, queryMatchingIdsBySearchNorm } from '../../../common/utils/search-normalize.util';
import { requiresAdminMfa } from '../../../config/env.config';
import { CLEAR_PENDING_MFA, RESET_MFA_ATTEMPTS, verifyCurrentTotp } from './iam-mfa-session.helper';
import {
  findUserWithEmployee,
  isUniqueConstraintError,
  toUserAdmin,
  usernameTaken,
  type IamRuntimeDeps,
} from './iam-shared.helper';

async function confirmAdminMfa(
  deps: IamRuntimeDeps,
  tx: Prisma.TransactionClient,
  actor: AuthPrincipal | undefined,
  totpCode: string | undefined,
) {
  if (!actor?.sessionId) throw buildRevokedSessionException();
  const user = await findUserWithEmployee(tx, actor.id);
  if (!user?.isActive || user.employee.isDeleted) throw buildRevokedSessionException(user?.lastRevokedNotice);
  assertActiveSessionMatches(user, actor.sessionId);
  if (!user.isSuperAdmin) {
    throw new ForbiddenException({
      code: ErrorCodes.RBAC_SUPER_ADMIN_REQUIRED,
      message: 'Chỉ Super Admin mới được thực hiện thao tác này',
    });
  }

  const result = await verifyCurrentTotp(tx, user, totpCode, deps.config.get('mfaEncryptionKey'), new Date());
  if ('exception' in result) {
    return result.exception.getStatus() === HttpStatus.UNAUTHORIZED
      ? new ForbiddenException(result.exception.getResponse())
      : result.exception;
  }
  await tx.user.update({ where: { id: user.id }, data: {
    mfaLastUsedStep: result.value,
    ...RESET_MFA_ATTEMPTS,
  } });
  return null;
}

async function rejectAdminMfa(
  deps: IamRuntimeDeps,
  actor: AuthPrincipal | undefined,
  targetUserId: number,
  action: 'CHANGE_IDENTITY' | 'RESET_PASSWORD',
  exception: HttpException,
): Promise<never> {
  const reasonCode = sessionAuditFailure(exception).reason;
  const ctx: AuditContextEntry[] = [];
  addContext(ctx, 'Thao tác yêu cầu', action === 'RESET_PASSWORD' ? 'Đặt lại mật khẩu' : 'Đổi thông tin tài khoản', {
    group: 'Chi tiết bảo mật',
  });
  addContext(ctx, 'Kết quả', 'Từ chối xác thực lại 2FA', { group: 'Chi tiết bảo mật', kind: 'status' });
  addContext(ctx, 'Lý do', formatSessionReasonVi(reasonCode), { group: 'Chi tiết bảo mật' });
  await deps.auditLogService?.record({
    module: 'RBAC',
    action: 'Xác thực lại thất bại',
    detail: 'Từ chối thay đổi tài khoản',
    actor: actor?.id,
    metadata: buildAuditMetadata({
      operationType: 'EVENT',
      subject: `Tài khoản #${targetUserId}`,
      context: ctx,
      extra: { targetUserId, action, reason: reasonCode },
    }),
  });
  throw exception;
}

export async function listUsersHelper(deps: IamRuntimeDeps, input: UserListQuery): Promise<UserListResponse> {
  const parsed = UserListQuerySchema.safeParse(input);
  if (!parsed.success) {
    throw new UnprocessableEntityException({
      code: ErrorCodes.VALIDATION_FAILED,
      message: 'Bộ lọc tài khoản không hợp lệ',
      details: { fieldErrors: parsed.error.flatten().fieldErrors },
    });
  }
  const { page, limit, keyword } = parsed.data;
  let where: Prisma.UserWhereInput = { isSystemAccount: false };
  if (keyword) {
    const [matchedUserIds, matchedEmpIds, matchedPositionIds] = await Promise.all([
      queryMatchingIdsBySearchNorm(deps.prisma, 'users', ['username', 'role_label'], keyword),
      queryMatchingIdsBySearchNorm(deps.prisma, 'employees', ['full_name', 'short_name'], keyword),
      queryMatchingIdsBySearchNorm(deps.prisma, 'master_data', ['name'], keyword),
    ]);
    if (matchedUserIds !== null || matchedEmpIds !== null || matchedPositionIds !== null) {
      where = {
        isSystemAccount: false,
        OR: [
          ...(matchedUserIds ? [{ id: { in: matchedUserIds } }] : []),
          ...(matchedEmpIds ? [{ employeeId: { in: matchedEmpIds } }] : []),
          ...(matchedPositionIds
            ? [{ employee: { is: { positionId: { in: matchedPositionIds } } } }]
            : []),
        ],
      };
    } else {
      const variants = buildIyFallbackKeywords(keyword);
      where = {
        isSystemAccount: false,
        OR: variants.flatMap((v) => [
          { username: { contains: v, mode: 'insensitive' as const } },
          { roleLabel: { contains: v, mode: 'insensitive' as const } },
          { employee: { is: { fullName: { contains: v, mode: 'insensitive' as const } } } },
          { employee: { is: { shortName: { contains: v, mode: 'insensitive' as const } } } },
          { employee: { is: { position: { is: { name: { contains: v, mode: 'insensitive' as const } } } } } },
        ]),
      };
    }
  }
  const users = await deps.prisma.user.findMany({
    where,
    include: { employee: { include: { position: true, specialty: true } } },
    orderBy: { id: 'asc' },
  });
  const sorted = [...users].sort(compareUsersForDisplay);
  const paged = sorted.slice((page - 1) * limit, page * limit);
  return { page, limit, total: sorted.length, items: paged.map((user) => toUserAdmin(deps, user)) };
}

export async function createUserHelper(
  deps: IamRuntimeDeps,
  input: CreateUserInput,
  actor?: AuthPrincipal,
): Promise<UserAdminRecord> {
  const employee = await deps.prisma.employee.findUnique({
    where: { id: input.employeeId },
    select: { id: true, isDeleted: true, fullName: true, user: { select: { id: true, isSystemAccount: true } } },
  });
  if (!employee || employee.isDeleted || employee.user?.isSystemAccount) {
    throw new NotFoundException({ code: ErrorCodes.HR_EMPLOYEE_DELETED, message: 'Không tìm thấy nhân viên đang hoạt động' });
  }
  if (employee.user) {
    throw new ConflictException({ code: ErrorCodes.HR_EMPLOYEE_ACCOUNT_EXISTS, message: 'Nhân viên đã có tài khoản đăng nhập' });
  }
  if (await deps.prisma.user.findUnique({ where: { username: input.username }, select: { id: true } })) {
    throw usernameTaken();
  }

  const passwordHash = await hashNewPassword(deps.prisma, input.password, 'password', [input.username, employee.fullName]);
  const normalizedRoleLabel = input.roleLabel?.trim() || null;
  try {
    const user = await deps.prisma.user.create({
      data: {
        employeeId: input.employeeId,
        username: input.username,
        passwordHash,
        roleLabel: normalizedRoleLabel,
        permissions: UserPermissionsSchema.parse(input.permissions) as Prisma.InputJsonObject,
      },
      include: { employee: { include: { position: true, specialty: true } } },
    });
    if (actor) {
      const createChanges: AuditChangeEntry[] = [];
      const roleDisplay = resolveUserRoleDisplay({
        isSuperAdmin: user.isSuperAdmin,
        roleLabel: user.roleLabel,
        positionName: user.employee.position?.name,
      });
      addCreateField(createChanges, 'Nhân sự liên kết', user.employee.fullName, { group: 'Thông tin tài khoản' });
      addCreateField(createChanges, 'Tên đăng nhập', user.username, { group: 'Thông tin tài khoản' });
      addCreateField(createChanges, 'Vai trò', roleDisplay, { group: 'Thông tin tài khoản' });
      addCreateField(createChanges, 'Trạng thái', 'Đang hoạt động', {
        group: 'Thông tin tài khoản',
        kind: 'status',
      });
      const parsedPerms = UserPermissionsSchema.parse(input.permissions);
      const grantedModules = Object.entries(parsedPerms)
        .map(([modKey, flags]) => {
          const enabledFlags = Object.entries(flags ?? {})
            .filter(([, v]) => v === true)
            .map(([k]) => k);
          return enabledFlags.length > 0 ? `${modKey}: ${enabledFlags.join(', ')}` : null;
        })
        .filter((v): v is string => v !== null);
      if (grantedModules.length > 0) {
        addCreateField(createChanges, `Phân quyền (${grantedModules.length} phân hệ)`, grantedModules.join('\n'), {
          group: 'Ma trận phân quyền khởi tạo',
          kind: 'list',
          collapsible: grantedModules.length > 3,
        });
      }
      await deps.auditLogService?.record({
        module: 'RBAC',
        action: 'Tạo tài khoản',
        detail: `${user.employee.fullName} (${user.username})`,
        message: `tạo tài khoản đăng nhập cho ${user.employee.fullName} (${user.username})`,
        actor: actor.id,
        metadata: buildAuditMetadata({
          operationType: 'CREATE',
          subject: `${user.employee.fullName} (${user.username})`,
          changes: createChanges,
          extra: { targetUserId: user.id, targetUsername: user.username },
        }),
      });
    }
    deps.posSocketGateway?.emitRbacUpdated?.({ reason: 'created', userId: user.id });
    return toUserAdmin(deps, user);
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      const target = error.meta?.target;
      if (Array.isArray(target) && target.includes('username')) throw usernameTaken();
      throw new ConflictException({ code: ErrorCodes.HR_EMPLOYEE_ACCOUNT_EXISTS, message: 'Nhân viên đã có tài khoản đăng nhập' });
    }
    throw error;
  }
}

export async function updateUserAccountHelper(
  deps: IamRuntimeDeps,
  id: number,
  input: UpdateUserAccountInput,
  actor?: AuthPrincipal,
): Promise<UserAdminRecord> {
  const confirmIdentityChange = requiresAdminMfa() && (input.username !== undefined || input.employeeId !== undefined);
  const runTx = async (tx: Prisma.TransactionClient | PrismaService) => {
    if (confirmIdentityChange) {
      if (!actor?.sessionId) throw buildRevokedSessionException();
      await tx.$queryRaw`SELECT id FROM users WHERE id IN (${actor.id}, ${id}) ORDER BY id FOR UPDATE`;
    }
    const existing = await tx.user.findUnique({
      where: { id },
      include: { employee: { include: { position: true, specialty: true } } },
    });
    if (!existing || existing.isSystemAccount) throw new NotFoundException('Không tìm thấy tài khoản');
    if (existing.isSuperAdmin) {
      throw new ForbiddenException({
        code: ErrorCodes.RBAC_SUPER_ADMIN_REQUIRED,
        message: 'Không thể thay đổi thông tin hoặc khoá tài khoản Super Admin',
      });
    }

    const data: Prisma.UserUncheckedUpdateInput = {};

    if (input.employeeId !== undefined && input.employeeId !== existing.employeeId) {
      const targetEmployee = await tx.employee.findUnique({
        where: { id: input.employeeId },
        select: { id: true, fullName: true, isDeleted: true, user: { select: { id: true, isSystemAccount: true } } },
      });
      if (!targetEmployee || targetEmployee.isDeleted || targetEmployee.user?.isSystemAccount) {
        throw new NotFoundException({
          code: ErrorCodes.HR_EMPLOYEE_DELETED,
          message: 'Không tìm thấy nhân viên đang hoạt động',
        });
      }
      if (targetEmployee.user && targetEmployee.user.id !== id) {
        throw new ConflictException({
          code: ErrorCodes.HR_EMPLOYEE_ACCOUNT_EXISTS,
          message: 'Nhân viên đã có tài khoản đăng nhập',
        });
      }
      data.employeeId = input.employeeId;
    }

    if (input.username !== undefined && input.username !== existing.username) {
      const taken = await tx.user.findUnique({
        where: { username: input.username },
        select: { id: true },
      });
      if (taken && taken.id !== id) {
        throw usernameTaken();
      }
      data.username = input.username;
    }

    if (input.roleLabel !== undefined) {
      data.roleLabel = input.roleLabel?.trim() || null;
    }

    const identityChanged =
      (data.employeeId !== undefined && data.employeeId !== existing.employeeId) ||
      (data.username !== undefined && data.username !== existing.username);

    if (confirmIdentityChange && identityChanged) {
      const exception = await confirmAdminMfa(deps, tx, actor, input.totpCode);
      if (exception) return { exception };
    }

    let revokedNotice: RevokedSessionNotice | null = null;
    if (input.isActive !== undefined) {
      data.isActive = input.isActive;
      if (input.isActive === false) {
        revokedNotice = {
          reason: 'ACCOUNT_DISABLED',
          at: new Date().toISOString(),
        };
        data.activeSessionId = null;
        data.lastRevokedNotice = revokedNotice as Prisma.InputJsonValue;
      }
    }

    if (!revokedNotice && identityChanged && existing.activeSessionId) {
      revokedNotice = {
        reason: 'ADMIN_REVOKED',
        at: new Date().toISOString(),
      };
      data.activeSessionId = null;
      data.lastRevokedNotice = revokedNotice as Prisma.InputJsonValue;
    }

    const updated = await tx.user.update({
      where: { id },
      data,
      include: { employee: { include: { position: true, specialty: true } } },
    });

    return { existing, updated, revokedNotice, reauthenticated: confirmIdentityChange && identityChanged };
  };

  let result: Awaited<ReturnType<typeof runTx>>;
  try {
    result =
      typeof deps.prisma.$transaction === 'function'
        ? await deps.prisma.$transaction((tx) => runTx(tx))
        : await runTx(deps.prisma);
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      const target = error.meta?.target;
      if (Array.isArray(target) && target.includes('username')) throw usernameTaken();
      throw new ConflictException({
        code: ErrorCodes.HR_EMPLOYEE_ACCOUNT_EXISTS,
        message: 'Nhân viên đã có tài khoản đăng nhập',
      });
    }
    throw error;
  }

  if (result.exception) return rejectAdminMfa(deps, actor, id, 'CHANGE_IDENTITY', result.exception);
  const { existing, updated, revokedNotice, reauthenticated } = result;
  if (revokedNotice && existing.activeSessionId) {
    deps.posSocketGateway?.emitSessionRevoked(existing.activeSessionId, revokedNotice);
    await deps.prisma.pushSubscription
      ?.deleteMany?.({ where: { userId: updated.id } })
      .catch(() => undefined);
  }

  if (actor) {
    const changes: AuditChangeEntry[] = [];
    if (existing.employeeId !== updated.employeeId) {
      addChange(changes, 'Nhân sự liên kết', existing.employee.fullName, updated.employee.fullName, {
        group: 'Thông tin tài khoản',
      });
    }
    if (existing.username !== updated.username) {
      addChange(changes, 'Tên đăng nhập', existing.username, updated.username, {
        group: 'Thông tin tài khoản',
      });
    }
    const prevRoleDisplay = resolveUserRoleDisplay({
      isSuperAdmin: existing.isSuperAdmin,
      roleLabel: existing.roleLabel,
      positionName: existing.employee.position?.name,
    });
    const nextRoleDisplay = resolveUserRoleDisplay({
      isSuperAdmin: updated.isSuperAdmin,
      roleLabel: updated.roleLabel,
      positionName: updated.employee.position?.name,
    });
    if ((existing.roleLabel ?? null) !== (updated.roleLabel ?? null) || prevRoleDisplay !== nextRoleDisplay) {
      addChange(changes, 'Vai trò', prevRoleDisplay, nextRoleDisplay, {
        group: 'Thông tin tài khoản',
      });
    }
    if (existing.isActive !== updated.isActive) {
      addChange(
        changes,
        'Trạng thái tài khoản',
        existing.isActive ? 'Đang hoạt động' : 'Đã khoá',
        updated.isActive ? 'Đang hoạt động' : 'Đã khoá',
        { group: 'Trạng thái & Phiên', kind: 'status' },
      );
    }
    if (revokedNotice && existing.activeSessionId) {
      addChange(
        changes,
        'Phiên đang hoạt động',
        `${existing.activeSessionDevice ?? 'Thiết bị'} (${existing.activeSessionIp ?? 'N/A'})`,
        'Đã thu hồi bắt buộc',
        { group: 'Trạng thái & Phiên', kind: 'status' },
      );
    }

    const isStatusOnly =
      input.isActive !== undefined &&
      input.employeeId === undefined &&
      input.username === undefined &&
      input.roleLabel === undefined;

    await deps.auditLogService?.record({
      module: 'RBAC',
      action: isStatusOnly ? 'Khoá / Mở tài khoản' : 'Cập nhật tài khoản',
      detail: `${updated.employee.fullName} (${updated.username})`,
      message: isStatusOnly
        ? updated.isActive
          ? 'mở khoá tài khoản đăng nhập'
          : 'khoá tài khoản đăng nhập'
        : 'cập nhật thông tin tài khoản đăng nhập',
      actor: actor.id,
      metadata: buildAuditMetadata({
        operationType: isStatusOnly ? 'STATE_CHANGE' : 'UPDATE',
        subject: `${updated.employee.fullName} (${updated.username})`,
        changes,
        extra: {
          targetUserId: id,
          targetUsername: updated.username,
          ...(reauthenticated ? { reauthenticated: true } : {}),
          isActive: updated.isActive,
          ...(revokedNotice && existing.activeSessionId
            ? {
                revokedIp: existing.activeSessionIp ?? null,
                revokedDevice: existing.activeSessionDevice ?? null,
              }
            : {}),
        },
      }),
    });
  }

  deps.posSocketGateway?.emitRbacUpdated?.({ reason: 'updated', userId: updated.id });
  return toUserAdmin(deps, updated);
}

export async function updateUserPermissionsHelper(
  deps: IamRuntimeDeps,
  id: number,
  input: UpdatePermissionsInput,
  actor?: AuthPrincipal,
): Promise<UserAdminRecord> {
  const existing = await deps.prisma.user.findUnique({
    where: { id },
    select: {
      id: true,
      isSuperAdmin: true,
      isSystemAccount: true,
      permissions: true,
      isActive: true,
      activeSessionId: true,
      activeSessionIp: true,
      activeSessionDevice: true,
    },
  });
  if (!existing || existing.isSystemAccount) throw new NotFoundException('Không tìm thấy tài khoản');
  if (existing.isSuperAdmin) {
    throw new ForbiddenException({
      code: ErrorCodes.RBAC_SUPER_ADMIN_REQUIRED,
      message: 'Không thể thay đổi quyền hoặc khoá tài khoản Super Admin',
    });
  }

  const data: Prisma.UserUpdateInput = {};
  let parsedPermissions: Record<string, Record<string, boolean>> | null = null;
  if (input.permissions !== undefined) {
    parsedPermissions = UserPermissionsSchema.parse(input.permissions) as unknown as Record<string, Record<string, boolean>>;
    data.permissions = parsedPermissions as unknown as Prisma.InputJsonObject;
  }
  let disabledNotice: RevokedSessionNotice | null = null;
  if (input.isActive !== undefined) {
    data.isActive = input.isActive;
    if (input.isActive === false) {
      disabledNotice = {
        reason: 'ACCOUNT_DISABLED',
        at: new Date().toISOString(),
      };
      data.activeSessionId = null;
      data.lastRevokedNotice = disabledNotice as Prisma.InputJsonValue;
    }
  }

  const user = await deps.prisma.user.update({
    where: { id },
    data,
    include: { employee: { include: { position: true, specialty: true } } },
  });
  if (disabledNotice && existing.activeSessionId) {
    deps.posSocketGateway?.emitSessionRevoked(existing.activeSessionId, disabledNotice);
    await deps.prisma.pushSubscription
      ?.deleteMany?.({ where: { userId: user.id } })
      .catch(() => undefined);
  } else if (parsedPermissions && user.isActive && existing.activeSessionId) {
    const nextPerms = UserPermissionsSchema.parse(user.permissions);
    deps.posSocketGateway?.emitPermissionsUpdated(user.id, nextPerms);
    if (!user.isSuperAdmin && !nextPerms.pos?.view) {
      await deps.prisma.pushSubscription
        ?.deleteMany?.({ where: { userId: user.id } })
        .catch(() => undefined);
    }
  }
  if (actor) {
    const moduleLabels: Record<string, string> = {
      dashboard: 'Tổng quan (Dashboard)',
      pos: 'Bán hàng POS',
      menu: 'Quản trị Thực đơn',
      invoices: 'Quản lý Hoá đơn',
      inventory: 'Nhập hàng Kho',
      cashflow: 'Ngân sách & Kết ca',
      paymentQr: 'Mã QR thanh toán',
      discounts: 'Mã giảm giá',
      employees: 'Hồ sơ Nhân sự',
      schedules: 'Bảng tính ngày công',
      payroll: 'Bảng tính lương',
      mdm: 'Quản trị Master Data',
      rbac: 'Phân quyền Hệ thống',
      settings: 'Cài đặt Cửa hàng',
    };
    const actionLabels: Record<string, string> = {
      view: 'Xem',
      viewProfit: 'Xem doanh thu chi tiết, két & lãi',
      export: 'Xuất file Excel',
      create: 'Thêm mới',
      update: 'Cập nhật / Sửa',
      delete: 'Xoá',
      deleteDrafts: 'Xóa giỏ lưu tạm',
      splitKitchen: 'Tách bếp',
      tableAction: 'Đổi / Gộp bàn',
      checkout: 'Thanh toán',
      openCashDrawer: 'Mở két tiền tự do',
      configureDevicePrinter: 'Cấu hình máy in thiết bị',
      manualDiscount: 'Giảm giá tay trực tiếp',
      qrSecurity: 'Bảo mật QR',
      manageStations: 'Quản lý khu vực bếp',
      manageCategories: 'Quản lý danh mục con',
      import: 'Nhập file Excel',
      reprint: 'In lại',
      approve: 'Duyệt sửa PTTT',
      void: 'Huỷ đơn',
      compensate: 'Bù chênh lệch',
      config: 'Cấu hình',
      resetPassword: 'Đặt lại mật khẩu',
    };
    const changes: AuditChangeEntry[] = [];
    if (typeof existing.isActive === 'boolean' && input.isActive !== undefined && existing.isActive !== user.isActive) {
      addChange(
        changes,
        'Trạng thái tài khoản',
        existing.isActive ? 'Đang hoạt động' : 'Đã khoá',
        user.isActive ? 'Đang hoạt động' : 'Đã khoá',
        { group: 'Trạng thái & Phiên', kind: 'status' },
      );
    }
    if (disabledNotice && existing.activeSessionId) {
      addChange(
        changes,
        'Phiên đang hoạt động',
        `${existing.activeSessionDevice ?? 'Thiết bị'} (${existing.activeSessionIp ?? 'N/A'})`,
        'Đã thu hồi do khoá tài khoản',
        { group: 'Trạng thái & Phiên', kind: 'status' },
      );
    }
    if (parsedPermissions && existing.permissions && typeof existing.permissions === 'object') {
      const prevPerms = existing.permissions as Record<string, Record<string, unknown>>;
      for (const [modKey, modFlags] of Object.entries(parsedPermissions)) {
        if (!modFlags || typeof modFlags !== 'object') continue;
        const prevMod = prevPerms[modKey] && typeof prevPerms[modKey] === 'object' ? prevPerms[modKey] : {};
        for (const [flagKey, newVal] of Object.entries(modFlags)) {
          if (typeof newVal !== 'boolean') continue;
          const oldVal = Boolean(prevMod[flagKey]);
          if (oldVal !== newVal) {
            const modLabel = moduleLabels[modKey] ?? modKey;
            const actLabel = actionLabels[flagKey] ?? flagKey;
            addChange(changes, `${modLabel} · ${actLabel}`, oldVal ? 'Bật' : 'Tắt', newVal ? 'Bật' : 'Tắt', {
              group: modLabel,
              kind: 'status',
            });
          }
        }
      }
    }

    const isStatusOnly = input.isActive !== undefined && input.permissions === undefined;
    await deps.auditLogService?.record({
      module: 'RBAC',
      action: isStatusOnly ? 'Khoá / Mở tài khoản' : 'Cập nhật phân quyền',
      detail: `${user.employee.fullName} (${user.username})`,
      message: isStatusOnly
        ? user.isActive
          ? 'mở khoá tài khoản đăng nhập'
          : 'khoá tài khoản đăng nhập'
        : 'cập nhật ma trận phân quyền',
      actor: actor.id,
      metadata: buildAuditMetadata({
        operationType: isStatusOnly ? 'STATE_CHANGE' : 'UPDATE',
        subject: `${user.employee.fullName} (${user.username})`,
        changes,
        extra: {
          targetUserId: id,
          targetUsername: user.username,
          isActive: user.isActive,
          ...(disabledNotice && existing.activeSessionId
            ? {
                revokedIp: existing.activeSessionIp ?? null,
                revokedDevice: existing.activeSessionDevice ?? null,
              }
            : {}),
        },
      }),
    });
  }
  deps.posSocketGateway?.emitRbacUpdated?.({ reason: 'permissions_updated', userId: user.id });
  return toUserAdmin(deps, user);
}

export async function resetUserPasswordHelper(
  deps: IamRuntimeDeps,
  id: number,
  input: ResetUserPasswordInput,
  actor?: AuthPrincipal,
): Promise<{ message: string }> {
  const reauthenticate = requiresAdminMfa();
  const runTx = async (tx: Prisma.TransactionClient) => {
    if (reauthenticate) {
      if (!actor?.sessionId) throw buildRevokedSessionException();
      await tx.$queryRaw`SELECT id FROM users WHERE id IN (${actor.id}, ${id}) ORDER BY id FOR UPDATE`;
    }
    const existing = await tx.user.findUnique({
      where: { id },
      select: {
        id: true,
        isSuperAdmin: true,
        isSystemAccount: true,
        username: true,
        activeSessionId: true,
        activeSessionIp: true,
        activeSessionDevice: true,
        employee: { select: { fullName: true } },
      },
    });
    if (!existing || existing.isSystemAccount) throw new NotFoundException('Không tìm thấy tài khoản');
    if (existing.isSuperAdmin && actor && existing.id !== actor.id) {
      throw new ForbiddenException({
        code: ErrorCodes.RBAC_SUPER_ADMIN_REQUIRED,
        message: 'Không thể đặt lại mật khẩu cho tài khoản Super Admin khác',
      });
    }
    if (reauthenticate) {
      const exception = await confirmAdminMfa(deps, tx, actor, input.totpCode);
      if (exception) return { exception };
    }
    const passwordHash = await hashNewPassword(tx, input.newPassword, 'newPassword', [existing.username, existing.employee.fullName]);
    const notice: RevokedSessionNotice = { reason: 'PASSWORD_CHANGED', at: new Date().toISOString() };
    await tx.user.update({ where: { id }, data: {
      passwordHash,
      activeSessionId: null,
      activeSessionRecoveryExpiresAt: null,
      ...CLEAR_PENDING_MFA,
      lastRevokedNotice: notice as Prisma.InputJsonValue,
    } });
    return { existing, notice };
  };
  const result = typeof deps.prisma.$transaction === 'function'
    ? await deps.prisma.$transaction(runTx)
    : await runTx(deps.prisma);
  if (result.exception) return rejectAdminMfa(deps, actor, id, 'RESET_PASSWORD', result.exception);
  const { existing, notice } = result;
  await deps.prisma.pushSubscription
    ?.deleteMany?.({ where: { userId: id } })
    .catch(() => undefined);
  if (existing.activeSessionId) {
    deps.posSocketGateway?.emitSessionRevoked(existing.activeSessionId, notice);
  }
  if (actor) {
    const resetChanges: AuditChangeEntry[] = [];
    addChange(resetChanges, 'Mật khẩu đăng nhập', 'Mật khẩu cũ (đã mã hoá)', 'Đã đặt lại mật khẩu mới', {
      group: 'Bảo mật tài khoản',
      kind: 'status',
    });
    if (existing.activeSessionId) {
      addChange(
        resetChanges,
        'Phiên đăng nhập đang mở',
        `${existing.activeSessionDevice ?? 'Thiết bị'} (${existing.activeSessionIp ?? 'N/A'})`,
        'Đã thu hồi bắt buộc (đăng nhập lại)',
        { group: 'Trạng thái & Phiên', kind: 'status' },
      );
    }
    await deps.auditLogService?.record({
      module: 'RBAC',
      action: 'Đặt lại mật khẩu',
      detail: `${existing.employee.fullName} (${existing.username})`,
      message: `đặt lại mật khẩu đăng nhập cho ${existing.employee.fullName} (${existing.username})`,
      actor: actor.id,
      metadata: buildAuditMetadata({
        operationType: 'STATE_CHANGE',
        subject: `${existing.employee.fullName} (${existing.username})`,
        changes: resetChanges,
        extra: {
          targetUserId: id,
          targetUsername: existing.username,
          ...(reauthenticate ? { reauthenticated: true } : {}),
          ...(existing.activeSessionId
            ? {
                revokedIp: existing.activeSessionIp ?? null,
                revokedDevice: existing.activeSessionDevice ?? null,
              }
            : {}),
        },
      }),
    });
  }
  deps.posSocketGateway?.emitRbacUpdated?.({ reason: 'password_reset', userId: id });
  return { message: 'Đặt lại mật khẩu thành công' };
}
