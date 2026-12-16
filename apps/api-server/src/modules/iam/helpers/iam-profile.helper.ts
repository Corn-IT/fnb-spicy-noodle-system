import {
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  ChangePasswordSchema,
  ErrorCodes,
  UploadAvatarSchema,
  type AuditChangeEntry,
  type AuthUser,
  type ChangePasswordInput,
  type ProfileResponse,
  type RevokedSessionNotice,
  type UiPreferences,
  type UpdateProfileInput,
  type UpdateUiPreferencesInput,
  type UploadAvatarInput,
} from '@fnb/shared';
import { type ClientMeta } from '../../../common/security/client-info.util';
import { verifyPassword } from '../../../common/security/password-hash';
import { assertActiveSessionMatches, buildRevokedSessionException, newStaffSessionId } from '../../../common/security/session-validation.util';
import { hashNewPassword } from '../../../common/security/staff-password-policy';
import {
  decodeValidatedImageBase64,
  IMAGE_ENCODING_VERSION,
  readStoredImageBase64,
  type SupportedImageMime,
} from '../../../common/utils/image-binary.util';
import { generateShortName } from '../../../common/utils/short-name.util';
import { addChange, buildAuditMetadata } from '../../../common/audit/audit-change.util';
import { maskSensitiveIdentifier } from '../../../common/security/redact.util';
import { CLEAR_PENDING_MFA } from './iam-mfa-session.helper';
import {
  MAX_AVATAR_BYTES,
  SYSTEM_CONFIG_CATEGORY,
  asObject,
  buildAvatarKey,
  findUserWithEmployee,
  issueTokens,
  resolveClientMeta,
  toAuthUser,
  toProfile,
  toUiPreferences,
  type IamRuntimeDeps,
} from './iam-shared.helper';

export async function getProfileHelper(deps: IamRuntimeDeps, userId: number): Promise<ProfileResponse> {
  const user = await findUserWithEmployee(deps.prisma, userId);
  if (!user) throw new NotFoundException('Không tìm thấy tài khoản');
  return toProfile(user);
}

export async function updateProfileHelper(
  deps: IamRuntimeDeps,
  userId: number,
  input: UpdateProfileInput,
): Promise<ProfileResponse> {
  const user = await deps.prisma.user.findUnique({
    where: { id: userId },
    select: {
      employeeId: true,
      username: true,
      isSystemAccount: true,
      employee: {
        select: {
          fullName: true,
          shortName: true,
          phone: true,
          address: true,
          bankName: true,
          bankAccountNo: true,
          bankAccountName: true,
        },
      },
    },
  });
  if (!user) throw new NotFoundException('Không tìm thấy tài khoản');

  const data: Prisma.EmployeeUncheckedUpdateInput = { ...input };
  const fullNameChanged =
    input.fullName !== undefined &&
    input.fullName.trim() !== (user.employee?.fullName ?? '').trim();
  if (
    input.fullName !== undefined &&
    (fullNameChanged || !user.employee?.shortName) &&
    typeof deps.prisma.employee?.findMany === 'function'
  ) {
    const existingEmployees = await deps.prisma.employee.findMany({
      where: { id: { not: user.employeeId }, isDeleted: false },
      select: { id: true, shortName: true },
    });
    data.shortName = generateShortName(input.fullName, existingEmployees, user.employeeId);
  }

  await deps.prisma.employee.update({ where: { id: user.employeeId }, data });
  const prevEmp = (user.employee ?? {}) as Record<string, unknown>;
  const profileChanges: AuditChangeEntry[] = [];
  const trackText = (field: string, prevVal: unknown, nextVal: unknown, mask = false) => {
    if (nextVal === undefined) return;
    const prevStr = typeof prevVal === 'string' && prevVal.trim() ? prevVal.trim() : 'Trống';
    const nextStr = typeof nextVal === 'string' && nextVal.trim() ? nextVal.trim() : 'Trống';
    if (prevStr !== nextStr) {
      addChange(
        profileChanges,
        field,
        mask ? (prevStr === 'Trống' ? 'Trống' : maskSensitiveIdentifier(prevStr)) : prevStr,
        mask ? (nextStr === 'Trống' ? 'Trống' : maskSensitiveIdentifier(nextStr)) : nextStr,
        { group: 'Hồ sơ cá nhân' },
      );
    }
  };
  trackText('Họ và tên', prevEmp.fullName, input.fullName);
  if (typeof data.shortName === 'string' && data.shortName !== prevEmp.shortName) {
    addChange(
      profileChanges,
      'Tên viết tắt',
      typeof prevEmp.shortName === 'string' && prevEmp.shortName ? prevEmp.shortName : 'Trống',
      data.shortName,
      { group: 'Hồ sơ cá nhân' },
    );
  }
  trackText('Số điện thoại', prevEmp.phone, (input as Record<string, unknown>).phone);
  trackText('Địa chỉ', prevEmp.address, (input as Record<string, unknown>).address);
  trackText('Ngân hàng', prevEmp.bankName, (input as Record<string, unknown>).bankName);
  trackText('Số tài khoản', prevEmp.bankAccountNo, (input as Record<string, unknown>).bankAccountNo, true);
  trackText('Chủ tài khoản', prevEmp.bankAccountName, (input as Record<string, unknown>).bankAccountName);

  await deps.auditLogService?.record({
    module: 'RBAC',
    action: 'Cập nhật hồ sơ',
    detail: input.fullName?.trim() || user.employee?.fullName || `Tài khoản #${userId}`,
    message: 'cập nhật thông tin hồ sơ cá nhân',
    actor: userId,
    metadata: buildAuditMetadata({
      operationType: 'UPDATE',
      subject: input.fullName?.trim() || user.employee?.fullName || `Tài khoản #${userId}`,
      changes: profileChanges,
      extra: { targetUserId: userId, employeeId: user.employeeId },
    }),
  });
  if (fullNameChanged && !user.isSystemAccount) {
    deps.posSocketGateway?.emitScheduleUpdated();
    deps.posSocketGateway?.emitEmployeesUpdated?.();
  }
  return getProfileHelper(deps, userId);
}

export async function uploadMyAvatarHelper(
  deps: IamRuntimeDeps,
  userId: number,
  rawInput: UploadAvatarInput,
): Promise<ProfileResponse> {
  const user = await findUserWithEmployee(deps.prisma, userId);
  if (!user) throw new NotFoundException('Không tìm thấy tài khoản');

  const parsedInput = UploadAvatarSchema.parse(rawInput);
  const {
    buffer,
    mime: detectedMime,
    canonicalBase64,
  } = await decodeValidatedImageBase64(parsedInput.base64, MAX_AVATAR_BYTES, 'Ảnh đại diện');

  const updatedAt = new Date().toISOString();
  const key = buildAvatarKey(user.employeeId);
  let prevAvatarDesc = user.employee.avatarUrl ? 'Ảnh đại diện hiện tại' : 'Chưa có ảnh đại diện';
  if (typeof deps.prisma.masterData?.findUnique === 'function') {
    const existingAvatar = await deps.prisma.masterData.findUnique({
      where: {
        category_normalizedName: {
          category: SYSTEM_CONFIG_CATEGORY,
          normalizedName: key.normalizedName,
        },
      },
      select: { isActive: true, metadata: true },
    });
    if (existingAvatar?.isActive && existingAvatar.metadata && typeof existingAvatar.metadata === 'object' && !Array.isArray(existingAvatar.metadata)) {
      const m = existingAvatar.metadata as { mime?: unknown; byteSize?: unknown };
      const kb = typeof m.byteSize === 'number' ? `${Math.max(1, Math.round(m.byteSize / 1024))} KB` : null;
      prevAvatarDesc = [typeof m.mime === 'string' ? m.mime : null, kb].filter(Boolean).join(' · ') || prevAvatarDesc;
    }
  }

  await deps.prisma.masterData.upsert({
    where: {
      category_normalizedName: {
        category: SYSTEM_CONFIG_CATEGORY,
        normalizedName: key.normalizedName,
      },
    },
    update: {
      name: key.displayName,
      metadata: {
        mime: detectedMime,
        base64: canonicalBase64,
        byteSize: buffer.byteLength,
        encodingVersion: IMAGE_ENCODING_VERSION,
        updatedAt,
      } as Prisma.InputJsonObject,
      isActive: true,
    },
    create: {
      category: SYSTEM_CONFIG_CATEGORY,
      name: key.displayName,
      normalizedName: key.normalizedName,
      metadata: {
        mime: detectedMime,
        base64: canonicalBase64,
        byteSize: buffer.byteLength,
        encodingVersion: IMAGE_ENCODING_VERSION,
        updatedAt,
      } as Prisma.InputJsonObject,
      isActive: true,
    },
  });

  const avatarUrl = `/api/v1/public/avatars/${user.employeeId}?v=${encodeURIComponent(updatedAt)}`;
  await deps.prisma.employee.update({
    where: { id: user.employeeId },
    data: { avatarUrl },
  });

  const nextKb = `${Math.max(1, Math.round(buffer.byteLength / 1024))} KB`;
  await deps.auditLogService?.record({
    module: 'RBAC',
    action: 'Cập nhật hồ sơ',
    detail: user.employee.fullName,
    message: `cập nhật ảnh đại diện cá nhân (${detectedMime}, ${buffer.byteLength} bytes)`,
    actor: { id: user.id, fullName: user.employee.fullName, username: user.username },
    metadata: buildAuditMetadata({
      operationType: 'UPDATE',
      subject: user.employee.fullName,
      changes: [
        {
          field: 'Ảnh đại diện',
          from: prevAvatarDesc,
          to: `${detectedMime} · ${nextKb}`,
          group: 'Hồ sơ cá nhân',
        },
      ],
      extra: {
        targetUserId: user.id,
        employeeId: user.employeeId,
        mime: detectedMime,
        byteSize: buffer.byteLength,
      },
    }),
  });

  return getProfileHelper(deps, userId);
}

export async function deleteMyAvatarHelper(deps: IamRuntimeDeps, userId: number): Promise<ProfileResponse> {
  const user = await findUserWithEmployee(deps.prisma, userId);
  if (!user) throw new NotFoundException('Không tìm thấy tài khoản');

  const key = buildAvatarKey(user.employeeId);
  if (typeof deps.prisma.masterData?.updateMany === 'function') {
    await deps.prisma.masterData.updateMany({
      where: {
        category: SYSTEM_CONFIG_CATEGORY,
        normalizedName: key.normalizedName,
      },
      data: { isActive: false },
    });
  }

  await deps.prisma.employee.update({
    where: { id: user.employeeId },
    data: { avatarUrl: null },
  });

  await deps.auditLogService?.record({
    module: 'RBAC',
    action: 'Cập nhật hồ sơ',
    detail: user.employee.fullName,
    message: 'xoá ảnh đại diện cá nhân',
    actor: { id: user.id, fullName: user.employee.fullName, username: user.username },
    metadata: buildAuditMetadata({
      operationType: 'DELETE',
      subject: user.employee.fullName,
      changes: [
        {
          field: 'Ảnh đại diện',
          from: user.employee.avatarUrl ? 'Ảnh tuỳ chỉnh' : 'Ảnh hiện tại',
          to: 'Đã xoá (dùng mặc định)',
          group: 'Hồ sơ cá nhân',
        },
      ],
      extra: { targetUserId: user.id, employeeId: user.employeeId },
    }),
  });

  return getProfileHelper(deps, userId);
}

export async function getPublicAvatarBinaryHelper(
  deps: IamRuntimeDeps,
  employeeId: number,
): Promise<{ buffer: Buffer; mime: SupportedImageMime }> {
  const key = buildAvatarKey(employeeId);
  const row = await deps.prisma.masterData.findUnique({
    where: {
      category_normalizedName: {
        category: SYSTEM_CONFIG_CATEGORY,
        normalizedName: key.normalizedName,
      },
    },
  });

  const meta = row?.isActive ? asObject(row.metadata) : {};
  const rawBase64 = typeof meta.base64 === 'string' ? meta.base64 : '';
  if (!rawBase64) {
    throw new NotFoundException('Không tìm thấy ảnh đại diện');
  }

  return readStoredImageBase64(rawBase64, MAX_AVATAR_BYTES, 'Ảnh đại diện', meta.encodingVersion);
}

export async function changePasswordHelper(
  deps: IamRuntimeDeps,
  userId: number,
  input: ChangePasswordInput,
  actorSessionId?: string | null,
  clientMeta?: ClientMeta,
): Promise<{ accessToken?: string; refreshToken?: string; user?: AuthUser; message: string }> {
  const parsed = ChangePasswordSchema.safeParse(input);
  if (!parsed.success) {
    throw new UnprocessableEntityException({
      code: ErrorCodes.VALIDATION_FAILED,
      message: 'Thông tin đổi mật khẩu không hợp lệ',
      details: { fieldErrors: parsed.error.flatten().fieldErrors },
    });
  }

  const user = await deps.prisma.user.findUnique({
    where: { id: userId },
    include: { employee: { include: { position: true, specialty: true } } },
  });
  if (!user) throw new NotFoundException('Không tìm thấy tài khoản');
  if (actorSessionId || user.mfaSecretEncrypted) assertActiveSessionMatches(user, actorSessionId ?? null);
  if (!(await verifyPassword(parsed.data.currentPassword, user.passwordHash))) {
    throw new UnprocessableEntityException({
      code: ErrorCodes.VALIDATION_FAILED,
      message: 'Mật khẩu hiện tại không chính xác',
      details: {
        fieldErrors: {
          currentPassword: ['Mật khẩu hiện tại không chính xác'],
        },
      },
    });
  }

  const passwordHash = await hashNewPassword(deps.prisma, parsed.data.newPassword, 'newPassword', [user.username, user.employee?.fullName ?? '']);
  const meta = resolveClientMeta(clientMeta);
  const now = new Date();
  if (actorSessionId) assertActiveSessionMatches(user, actorSessionId, now.getTime());
  const startedAt = user.activeSessionAt ?? now;
  const previousSessionId =
    typeof user.activeSessionId === 'string' && user.activeSessionId.trim().length > 0
      ? user.activeSessionId.trim()
      : null;
  const newSessionId = newStaffSessionId();
  const isRevokingOtherSession = Boolean(
    previousSessionId && actorSessionId && previousSessionId !== actorSessionId,
  );
  const notice: RevokedSessionNotice | null = isRevokingOtherSession
    ? {
        reason: 'PASSWORD_CHANGED',
        at: now.toISOString(),
      }
    : null;

  const data = {
    passwordHash,
    activeSessionId: newSessionId,
    activeSessionIp: meta.ipAddress,
    activeSessionDevice: meta.deviceLabel,
    activeSessionAgent: meta.userAgent,
    ...(user.activeSessionAt ? {} : { activeSessionAt: startedAt }),
    activeSessionActivityAt: now,
    activeSessionMfaVerified: Boolean(user.mfaSecretEncrypted) && user.activeSessionMfaVerified,
    activeSessionRecoveryExpiresAt: null,
    ...CLEAR_PENDING_MFA,
    lastRevokedNotice: (notice ?? Prisma.DbNull) as Prisma.InputJsonValue,
  };
  if (actorSessionId) {
    const result = await deps.prisma.user.updateMany({
      where: { id: userId, isActive: true, passwordHash: user.passwordHash,
        activeSessionId: actorSessionId },
      data,
    });
    if (result.count !== 1) throw buildRevokedSessionException();
  } else {
    await deps.prisma.user.update({ where: { id: userId }, data });
  }
  if (previousSessionId) {
    if (notice) {
      deps.posSocketGateway?.emitSessionRevoked(previousSessionId, notice, userId);
    } else {
      // The initiating browser receives replacement credentials in this response.
      deps.posSocketGateway?.disconnectRotatedSession(previousSessionId);
    }
  }
  const subjectLabel = user.employee?.fullName ? `${user.employee.fullName} (${user.username})` : `Tài khoản #${userId}`;
  await deps.auditLogService?.record({
    module: 'RBAC',
    action: 'Đổi mật khẩu',
    detail: subjectLabel,
    message: 'đổi mật khẩu tài khoản cá nhân',
    actor: userId,
    ipAddress: meta.ipAddress,
    deviceLabel: meta.deviceLabel,
    metadata: buildAuditMetadata({
      operationType: 'STATE_CHANGE',
      subject: subjectLabel,
      changes: [
        {
          field: 'Mật khẩu cá nhân',
          from: 'Mật khẩu cũ (đã mã hoá)',
          to: 'Đã cập nhật mật khẩu mới',
          group: 'Bảo mật tài khoản',
          kind: 'status',
        },
        ...(previousSessionId
          ? [
              {
                field: 'Phiên đăng nhập',
                from: 'Phiên cũ',
                to: notice ? 'Đã thu hồi & cấp phiên mới' : 'Đã xoay vòng sang phiên mới',
                group: 'Phiên & Thiết bị',
                kind: 'status' as const,
              },
            ]
          : []),
      ],
      extra: { targetUserId: userId, newSessionId },
    }),
  });

  if (user.employee) {
    const updatedUser = {
      ...user,
      passwordHash,
      activeSessionId: newSessionId,
      activeSessionIp: meta.ipAddress,
      activeSessionDevice: meta.deviceLabel,
      activeSessionAgent: meta.userAgent,
      activeSessionAt: startedAt,
      activeSessionActivityAt: now,
    };
    const tokens = await issueTokens(deps, updatedUser, newSessionId);
    return {
      ...tokens,
      user: toAuthUser(updatedUser),
      message: 'Đổi mật khẩu thành công',
    };
  }

  return { message: 'Đổi mật khẩu thành công' };
}

export async function updateUiPreferencesHelper(
  deps: IamRuntimeDeps,
  userId: number,
  input: UpdateUiPreferencesInput,
): Promise<UiPreferences> {
  // The read-merge-write below must be atomic per account: two quick saves (two devices, or a theme
  // toggle racing a menu change) would otherwise each merge into the same stale snapshot and the
  // later write would silently erase the earlier one.
  const updated = await deps.prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
    const user = await tx.user.findUnique({ where: { id: userId }, select: { uiPreferences: true } });
    if (!user) throw new NotFoundException('Không tìm thấy tài khoản');
    const current = toUiPreferences(user.uiPreferences);
    const merged = {
      ...current,
      ...input,
      ...(input.columnWidths
        ? { columnWidths: { ...current.columnWidths, ...input.columnWidths } }
        : {}),
    };
    const persisted = {
      theme: merged.theme,
      ...(merged.themeFollowStore === undefined || merged.themeFollowStore === true
        ? {}
        : { theme_follow_store: merged.themeFollowStore }),
      ...(merged.themeCustomization === undefined || merged.themeCustomization === null
        ? {}
        : { theme_customization: merged.themeCustomization }),
      ...(merged.backgroundPatternEnabled === undefined || merged.backgroundPatternEnabled === null
        ? {}
        : { background_pattern_enabled: merged.backgroundPatternEnabled }),
      sidebar_width: merged.sidebarWidth,
      column_widths: merged.columnWidths,
      display_scale: merged.displayScale,
      nav_order: merged.navOrder,
      nav_group_order: merged.navGroupOrder,
      sidebar_collapsed: merged.sidebarCollapsed,
      ...(merged.voiceAlertEnabled === undefined
        ? {}
        : { voice_alert_enabled: merged.voiceAlertEnabled }),
    };
    return tx.user.update({
      where: { id: userId },
      data: { uiPreferences: persisted as Prisma.InputJsonObject },
      select: { uiPreferences: true },
    });
  });
  const saved = toUiPreferences(updated.uiPreferences);
  // Announced only after the transaction has committed and released its lock, so other devices of
  // this account refresh straight away without anything external running under the row lock.
  deps.posSocketGateway?.emitAccountPreferencesUpdated(userId, saved);
  return saved;
}
