import { z } from 'zod';
import { LoginPasswordSchema, NewPasswordSchema, TotpCodeSchema } from './password.schema';
import { IdSchema, IsoDateTimeSchema } from './common.schema';
import { stripStrictForResponse } from './response-compat.util';
import {
  ALLOWED_STORE_NAV_GROUP_KEYS,
  ALLOWED_STORE_NAV_PATHS,
  ColorOverrideSchema,
  DisplayScalePercentSchema,
} from './store-settings.schema';

const HexColorSchema = z.string().trim().regex(/^#[0-9a-fA-F]{6}$/, 'Mã màu phải có dạng #RRGGBB');

export const UserThemeCustomizationSchema = z
  .object({
    presetId: z.string().trim().min(1).max(40).nullable().optional(),
    brandColor: HexColorSchema.nullable().optional(),
    primaryTextColor: ColorOverrideSchema.nullable().optional(),
    accentTextColor: ColorOverrideSchema.nullable().optional(),
    priceColor: ColorOverrideSchema.nullable().optional(),
  })
  .strict();
export type UserThemeCustomization = z.infer<typeof UserThemeCustomizationSchema>;

const NAV_PATH_SET: ReadonlySet<string> = new Set(ALLOWED_STORE_NAV_PATHS);
const NAV_GROUP_KEY_SET: ReadonlySet<string> = new Set(ALLOWED_STORE_NAV_GROUP_KEYS);

/** Only screens and groups that exist in the app menu are accepted; anything else is rejected. */
const UserNavPathSchema = z
  .string()
  .refine((path) => NAV_PATH_SET.has(path), { message: 'Đường dẫn không nằm trong danh sách màn hình hỗ trợ' });
const UserNavGroupKeySchema = z
  .string()
  .refine((key) => NAV_GROUP_KEY_SET.has(key), { message: 'Mã nhóm menu không hợp lệ' });

const hasNoDuplicates = (values: readonly string[]): boolean => new Set(values).size === values.length;

/**
 * Per-account display scale override. Absent `globalPercent` / empty `perPath`
 * mean "no override" so the store-level display scale applies.
 */
export const UserDisplayScaleSchema = z.object({
  globalPercent: DisplayScalePercentSchema.optional(),
  perPath: z
    .record(z.string(), DisplayScalePercentSchema)
    .superRefine((map, ctx) => {
      for (const path of Object.keys(map)) {
        if (!NAV_PATH_SET.has(path)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [path],
            message: `Đường dẫn ${path} không nằm trong danh sách màn hình hỗ trợ`,
          });
        }
      }
    })
    .default({}),
}).strict();
export type UserDisplayScale = z.infer<typeof UserDisplayScaleSchema>;

const UiPreferenceFields = {
  theme: z.enum(['light', 'dark', 'system']),
  themeFollowStore: z.boolean(),
  themeCustomization: UserThemeCustomizationSchema.nullable(),
  backgroundPatternEnabled: z.boolean().nullable(),
  sidebarWidth: z.number().int().min(180).max(480),
  columnWidths: z.record(z.string().min(1), z.number().finite().positive().max(2000)),
  displayScale: UserDisplayScaleSchema,
  navOrder: z.array(UserNavPathSchema).max(64).refine(hasNoDuplicates, { message: 'Thứ tự menu bị trùng mục' }),
  navGroupOrder: z
    .array(UserNavGroupKeySchema)
    .max(16)
    .refine(hasNoDuplicates, { message: 'Thứ tự nhóm menu bị trùng mục' }),
  sidebarCollapsed: z.boolean(),
  voiceAlertEnabled: z.boolean(),
};

const StrictUiPreferencesSchema = z.object({
  theme: UiPreferenceFields.theme.default('system'),
  themeFollowStore: UiPreferenceFields.themeFollowStore.optional(),
  themeCustomization: UiPreferenceFields.themeCustomization.optional(),
  backgroundPatternEnabled: UiPreferenceFields.backgroundPatternEnabled.optional(),
  sidebarWidth: UiPreferenceFields.sidebarWidth.default(260),
  columnWidths: UiPreferenceFields.columnWidths.default({}),
  displayScale: UiPreferenceFields.displayScale.default({ perPath: {} }),
  navOrder: UiPreferenceFields.navOrder.default([]),
  navGroupOrder: UiPreferenceFields.navGroupOrder.default([]),
  sidebarCollapsed: UiPreferenceFields.sidebarCollapsed.default(false),
  // Undefined means the account never chose, so the default (enabled) applies.
  voiceAlertEnabled: UiPreferenceFields.voiceAlertEnabled.optional(),
}).strict();
/** Forward-compatible response schema for reading stored/returned UI preferences (strips unknown keys). */
export const UiPreferencesSchema = stripStrictForResponse(StrictUiPreferencesSchema);
export type UiPreferences = z.infer<typeof UiPreferencesSchema>;

export const UpdateUiPreferencesSchema = z.object({
  theme: UiPreferenceFields.theme.optional(),
  themeFollowStore: UiPreferenceFields.themeFollowStore.optional(),
  themeCustomization: UiPreferenceFields.themeCustomization.optional(),
  backgroundPatternEnabled: UiPreferenceFields.backgroundPatternEnabled.optional(),
  sidebarWidth: UiPreferenceFields.sidebarWidth.optional(),
  columnWidths: UiPreferenceFields.columnWidths.optional(),
  displayScale: UiPreferenceFields.displayScale.optional(),
  navOrder: UiPreferenceFields.navOrder.optional(),
  navGroupOrder: UiPreferenceFields.navGroupOrder.optional(),
  sidebarCollapsed: UiPreferenceFields.sidebarCollapsed.optional(),
  voiceAlertEnabled: UiPreferenceFields.voiceAlertEnabled.optional(),
}).strict().refine(
  (preferences) => Object.keys(preferences).length > 0,
  { message: 'Phải cung cấp ít nhất một thiết lập giao diện' },
);
export type UpdateUiPreferencesInput = z.infer<typeof UpdateUiPreferencesSchema>;

export const AvatarUrlSchema = z
  .string()
  .trim()
  .min(1)
  .max(1000)
  .refine(
    (value) => {
      if (value.startsWith('/api/v1/')) {
        return true;
      }
      try {
        const parsed = new URL(value);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
      } catch {
        return false;
      }
    },
    { message: 'URL ảnh đại diện không hợp lệ (chỉ hỗ trợ http/https hoặc đường dẫn nội bộ)' },
  );

export const UploadAvatarSchema = z.object({
  mime: z.enum(['image/png', 'image/jpeg', 'image/webp']),
  base64: z.string().trim().min(1),
}).strict();
export type UploadAvatarInput = z.infer<typeof UploadAvatarSchema>;

export const UpdateProfileSchema = z.object({
  fullName: z.string().trim().min(2).max(160).optional(),
  phone: z.string().trim().max(32).nullable().optional(),
  address: z.string().trim().max(500).nullable().optional(),
  bankName: z.string().trim().max(120).nullable().optional(),
  bankAccountNo: z.string().trim().max(64).nullable().optional(),
  bankAccountName: z.string().trim().max(160).nullable().optional(),
  avatarUrl: AvatarUrlSchema.nullable().optional(),
}).strict().refine((profile) => Object.keys(profile).length > 0, {
  message: 'Phải cung cấp ít nhất một trường cần cập nhật',
});
export type UpdateProfileInput = z.infer<typeof UpdateProfileSchema>;

export const ProfileSessionInfoSchema = z.object({
  ipAddress: z.string().nullable().default(null),
  deviceLabel: z.string().nullable().default(null),
  startedAt: IsoDateTimeSchema.nullable().default(null),
  requiresTotpToRevoke: z.boolean().optional(),
});
export type ProfileSessionInfo = z.infer<typeof ProfileSessionInfoSchema>;

export const ChangePasswordSchema = z.object({
  currentPassword: LoginPasswordSchema,
  newPassword: NewPasswordSchema,
  confirmPassword: NewPasswordSchema,
}).strict()
  .refine((input) => input.newPassword.normalize('NFC') === input.confirmPassword.normalize('NFC'), {
    message: 'Mật khẩu xác nhận không khớp',
    path: ['confirmPassword'],
  })
  .refine((input) => input.currentPassword.normalize('NFC') !== input.newPassword.normalize('NFC'), {
    message: 'Mật khẩu mới phải khác mật khẩu hiện tại',
    path: ['newPassword'],
  });
export type ChangePasswordInput = z.infer<typeof ChangePasswordSchema>;

export const RevokeOwnSessionSchema = z.object({
  currentPassword: LoginPasswordSchema,
  totpCode: TotpCodeSchema.optional(),
}).strict();
export type RevokeOwnSessionInput = z.infer<typeof RevokeOwnSessionSchema>;

export const RecoveryCodeSchema = z.string().trim().toUpperCase().regex(
  /^[0-9A-F]{8}(?:-[0-9A-F]{8}){3}$/,
  'Mã dự phòng phải gồm bốn nhóm, mỗi nhóm tám ký tự',
);

export const ProfileMfaStatusSchema = z.object({
  enabled: z.boolean(),
  recoveryCodesRemaining: z.number().int().nonnegative(),
  recoveryExpiresAt: IsoDateTimeSchema.nullable(),
});
export type ProfileMfaStatus = z.infer<typeof ProfileMfaStatusSchema>;

export const StartMfaSetupSchema = z.object({
  currentPassword: LoginPasswordSchema,
  replace: z.boolean(),
  totpCode: TotpCodeSchema.optional(),
}).strict();
export type StartMfaSetupInput = z.infer<typeof StartMfaSetupSchema>;

export const MfaSetupSchema = stripStrictForResponse(z.object({
  challenge: z.string().length(64),
  setupKey: z.string().regex(/^[A-Z2-7]{32}$/),
  otpAuthUri: z.string().startsWith('otpauth://totp/'),
  expiresAt: IsoDateTimeSchema,
}));
export type MfaSetup = z.infer<typeof MfaSetupSchema>;

export const ConfirmMfaSetupSchema = z.object({
  challenge: z.string().regex(/^[a-f0-9]{64}$/),
  newTotpCode: TotpCodeSchema,
}).strict();
export type ConfirmMfaSetupInput = z.infer<typeof ConfirmMfaSetupSchema>;

export const ManageMfaSchema = z.object({
  currentPassword: LoginPasswordSchema,
  totpCode: TotpCodeSchema,
}).strict();
export type ManageMfaInput = z.infer<typeof ManageMfaSchema>;

const MasterDataReferenceSchema = z.object({ id: IdSchema, name: z.string().min(1) }).nullable();

export const EmployeeProfileSchema = z.object({
  id: IdSchema,
  fullName: z.string().min(1),
  shortName: z.string().min(1),
  phone: z.string().nullable(),
  address: z.string().nullable(),
  bankName: z.string().nullable(),
  bankAccountNo: z.string().nullable(),
  bankAccountName: z.string().nullable(),
  avatarUrl: z.string().nullable(),
  position: MasterDataReferenceSchema,
  specialty: MasterDataReferenceSchema,
});
export type EmployeeProfile = z.infer<typeof EmployeeProfileSchema>;
