import { z } from 'zod';
import {
  type StoreMessagesMap,
  validateStoreMessagesMap,
} from '../constants/message-catalog';
import { TakeawayLabelFormat, TakeawayLabelFormatSchema } from '../enums/order.enum';
import { DEFAULT_BRAND_COLOR } from '../constants/theme-presets';
import {
  DEFAULT_QR_QUICK_NOTE_CHIPS,
  DEFAULT_QR_QUICK_NOTE_CHIPS_BY_STATION,
  type QrNoteGuardSettings,
} from '../utils/qr-note-guard.util';
import { IsoDateTimeSchema } from './common.schema';
import { stripStrictForResponse } from './response-compat.util';

const PlainText = (max: number) => z.string().trim().max(max);
const HexColorSchema = z.string().trim().regex(/^#[0-9a-fA-F]{6}$/, 'Mã màu phải có dạng #RRGGBB');
const ThemeModeSchema = z.enum(['light', 'dark', 'system']);
const QrThemeModeSchema = z.enum(['light', 'dark', 'system']);
export const QrMenuLayoutMode = {
  EXPANDED: 'expanded',
  HORIZONTAL: 'horizontal',
  SIDEBAR: 'sidebar',
} as const;
export type QrMenuLayoutMode = (typeof QrMenuLayoutMode)[keyof typeof QrMenuLayoutMode];
export const QrMenuLayoutModeSchema = z.enum([
  QrMenuLayoutMode.EXPANDED,
  QrMenuLayoutMode.HORIZONTAL,
  QrMenuLayoutMode.SIDEBAR,
]);
const NavPathSchema = z.string().trim().startsWith('/', 'Đường dẫn menu phải bắt đầu bằng /').max(64);
const NavGroupKeySchema = z.string().trim().min(1, 'Mã nhóm menu không được để trống').max(32);

export const ColorOverrideSchema = z
  .object({
    light: HexColorSchema.nullable(),
    dark: HexColorSchema.nullable(),
  })
  .strict();

export type ColorOverride = z.infer<typeof ColorOverrideSchema>;

export const PageHeaderOverrideSchema = z
  .object({
    title: PlainText(80),
    subtitle: PlainText(200),
  })
  .strict();

export type PageHeaderOverride = z.infer<typeof PageHeaderOverrideSchema>;

export const THERMAL_FONT_SIZE_PT_MIN = 6;
export const THERMAL_FONT_SIZE_PT_MAX = 16;
export const THERMAL_FONT_SIZE_PT_STEP = 0.5;
export const DEFAULT_THERMAL_FONT_SIZE_PT = 8;

export const LEGACY_THERMAL_FONT_SIZE_PT_MAP = {
  sm: 7,
  md: 8,
  lg: 9.5,
} as const;

export const ThermalFontFamilySchema = z.enum([
  'noto-sans', 'roboto', 'roboto-mono', 'be-vietnam-pro', 'monospace', 'sans-serif', 'serif',
]);
export type ThermalFontFamily = z.infer<typeof ThermalFontFamilySchema>;

export const THERMAL_FONT_OPTIONS: readonly { key: ThermalFontFamily; label: string; cssFamily: string; bundled: boolean }[] = [
  { key: 'noto-sans', label: 'Noto Sans', cssFamily: '"Noto Sans", sans-serif', bundled: true },
  { key: 'roboto', label: 'Roboto', cssFamily: '"Roboto", sans-serif', bundled: true },
  { key: 'roboto-mono', label: 'Roboto Mono', cssFamily: '"Roboto Mono", monospace', bundled: true },
  { key: 'be-vietnam-pro', label: 'Be Vietnam Pro', cssFamily: '"Be Vietnam Pro", sans-serif', bundled: true },
  { key: 'monospace', label: 'Monospace', cssFamily: 'monospace', bundled: false },
  { key: 'sans-serif', label: 'Sans-serif', cssFamily: 'sans-serif', bundled: false },
  { key: 'serif', label: 'Serif', cssFamily: 'serif', bundled: false },
];

export function resolveThermalFontFamily(key: ThermalFontFamily): string {
  return THERMAL_FONT_OPTIONS.find((option) => option.key === key)!.cssFamily;
}

export const ThermalFontSizeSchema = z.enum(['sm', 'md', 'lg']);
export type ThermalFontSize = z.infer<typeof ThermalFontSizeSchema>;

export const ThermalFontSizePtSchema = z
  .number()
  .min(THERMAL_FONT_SIZE_PT_MIN, `Cỡ chữ tối thiểu ${THERMAL_FONT_SIZE_PT_MIN}pt`)
  .max(THERMAL_FONT_SIZE_PT_MAX, `Cỡ chữ tối đa ${THERMAL_FONT_SIZE_PT_MAX}pt`)
  .refine((val) => Math.abs(Math.round(val * 2) - val * 2) < 1e-9, {
    message: 'Cỡ chữ phải theo bước 0.5pt',
  });
export type ThermalFontSizePt = z.infer<typeof ThermalFontSizePtSchema>;

export const DISPLAY_SCALE_MIN_PERCENT = 80;
export const DISPLAY_SCALE_MAX_PERCENT = 150;
export const DISPLAY_SCALE_STEP_PERCENT = 5;
export const DEFAULT_DISPLAY_SCALE_PERCENT = 100;

export const DisplayScalePercentSchema = z
  .number()
  .int('Tỉ lệ hiển thị phải là số nguyên')
  .min(DISPLAY_SCALE_MIN_PERCENT, `Tỉ lệ tối thiểu ${DISPLAY_SCALE_MIN_PERCENT}%`)
  .max(DISPLAY_SCALE_MAX_PERCENT, `Tỉ lệ tối đa ${DISPLAY_SCALE_MAX_PERCENT}%`)
  .refine((val) => val % DISPLAY_SCALE_STEP_PERCENT === 0, {
    message: `Tỉ lệ hiển thị phải theo bước ${DISPLAY_SCALE_STEP_PERCENT}%`,
  });

export const PrintTemplateKeySchema = z.enum([
  'provisional',
  'official',
  'kitchen',
  'kitchenCancel',
  'tableTransfer',
]);
export type PrintTemplateKey = z.infer<typeof PrintTemplateKeySchema>;

export const PrintTemplatesSchema = z
  .object({
    provisional: z
      .object({
        title: PlainText(60),
        footerNote: PlainText(200),
        fontSizePt: ThermalFontSizePtSchema,
        fontFamily: ThermalFontFamilySchema,
        blocks: z
          .object({
            logo: z.boolean(),
            address: z.boolean(),
            phone: z.boolean(),
            orderCode: z.boolean(),
            cashier: z.boolean(),
            itemModifiers: z.boolean(),
            itemNotes: z.boolean(),
            discountLine: z.boolean(),
            bankInfo: z.boolean(),
          })
          .strict(),
      })
      .strict(),
    official: z
      .object({
        title: PlainText(60),
        footerNote: PlainText(200),
        fontSizePt: ThermalFontSizePtSchema,
        fontFamily: ThermalFontFamilySchema,
        blocks: z
          .object({
            logo: z.boolean(),
            address: z.boolean(),
            phone: z.boolean(),
            orderCode: z.boolean(),
            cashier: z.boolean(),
            paymentMethod: z.boolean(),
            paymentBreakdown: z.boolean(),
            itemModifiers: z.boolean(),
            itemNotes: z.boolean(),
          })
          .strict(),
      })
      .strict(),
    kitchen: z
      .object({
        title: PlainText(60),
        footerNote: PlainText(200),
        fontSizePt: ThermalFontSizePtSchema,
        fontFamily: ThermalFontFamilySchema,
        priceCategoryIds: z.array(z.number().int().positive()).max(50),
        blocks: z
          .object({
            stationLogo: z.boolean(),
            orderCode: z.boolean(),
            time: z.boolean(),
            itemNotes: z.boolean(),
          })
          .strict(),
      })
      .strict(),
    kitchenCancel: z
      .object({
        title: PlainText(60),
        footerNote: PlainText(200),
        fontSizePt: ThermalFontSizePtSchema,
        fontFamily: ThermalFontFamilySchema,
        blocks: z
          .object({
            time: z.boolean(),
            reason: z.boolean(),
          })
          .strict(),
      })
      .strict(),
    tableTransfer: z
      .object({
        title: PlainText(60),
        footerNote: PlainText(200),
        fontSizePt: ThermalFontSizePtSchema,
        fontFamily: ThermalFontFamilySchema,
        blocks: z
          .object({
            time: z.boolean(),
            cashier: z.boolean(),
          })
          .strict(),
      })
      .strict(),
  })
  .strict();

export type PrintTemplates = z.infer<typeof PrintTemplatesSchema>;

export const PRINT_TEMPLATE_DEFAULTS = {
  provisional: {
    title: 'PHIẾU TẠM TÍNH',
  },
  official: {
    title: 'HOÁ ĐƠN THANH TOÁN (PAID)',
    footerNoteFallback: 'CẢM ƠN QUÝ KHÁCH VÀ HẸN GẶP LẠI!',
  },
  kitchenCancel: {
    title: 'PHIẾU BÁO HUỶ MÓN',
    footerNote: 'Vui lòng ngưng chế biến món vừa báo huỷ trên!',
  },
  tableTransfer: {
    title: '⚠️ THÔNG BÁO ĐỔI BÀN ⚠️',
    footerNote: 'LƯU Ý: Các món đang chế biến của {fromTable} vui lòng bưng qua {toTable}!',
  },
} as const;

export const DEFAULT_PRINT_TEMPLATES: PrintTemplates = {
  provisional: {
    title: '',
    footerNote: '',
    fontSizePt: DEFAULT_THERMAL_FONT_SIZE_PT,
    fontFamily: 'roboto',
    blocks: {
      logo: true,
      address: true,
      phone: true,
      orderCode: true,
      cashier: true,
      itemModifiers: true,
      itemNotes: true,
      discountLine: false,
      bankInfo: true,
    },
  },
  official: {
    title: '',
    footerNote: '',
    fontSizePt: DEFAULT_THERMAL_FONT_SIZE_PT,
    fontFamily: 'noto-sans',
    blocks: {
      logo: true,
      address: true,
      phone: true,
      orderCode: true,
      cashier: true,
      paymentMethod: true,
      paymentBreakdown: true,
      itemModifiers: true,
      itemNotes: true,
    },
  },
  kitchen: {
    title: '',
    footerNote: '',
    fontSizePt: DEFAULT_THERMAL_FONT_SIZE_PT,
    fontFamily: 'roboto-mono',
    priceCategoryIds: [],
    blocks: {
      stationLogo: true,
      orderCode: true,
      time: true,
      itemNotes: true,
    },
  },
  kitchenCancel: {
    title: '',
    footerNote: '',
    fontSizePt: DEFAULT_THERMAL_FONT_SIZE_PT,
    fontFamily: 'noto-sans',
    blocks: {
      time: true,
      reason: true,
    },
  },
  tableTransfer: {
    title: '',
    footerNote: '',
    fontSizePt: DEFAULT_THERMAL_FONT_SIZE_PT,
    fontFamily: 'roboto',
    blocks: {
      time: true,
      cashier: true,
    },
  },
};

export function cloneDefaultPrintTemplates(): PrintTemplates {
  return {
    provisional: {
      ...DEFAULT_PRINT_TEMPLATES.provisional,
      blocks: { ...DEFAULT_PRINT_TEMPLATES.provisional.blocks },
    },
    official: {
      ...DEFAULT_PRINT_TEMPLATES.official,
      blocks: { ...DEFAULT_PRINT_TEMPLATES.official.blocks },
    },
    kitchen: {
      ...DEFAULT_PRINT_TEMPLATES.kitchen,
      priceCategoryIds: [...DEFAULT_PRINT_TEMPLATES.kitchen.priceCategoryIds],
      blocks: { ...DEFAULT_PRINT_TEMPLATES.kitchen.blocks },
    },
    kitchenCancel: {
      ...DEFAULT_PRINT_TEMPLATES.kitchenCancel,
      blocks: { ...DEFAULT_PRINT_TEMPLATES.kitchenCancel.blocks },
    },
    tableTransfer: {
      ...DEFAULT_PRINT_TEMPLATES.tableTransfer,
      blocks: { ...DEFAULT_PRINT_TEMPLATES.tableTransfer.blocks },
    },
  };
}

export const StoreAssetKind = {
  LOGO: 'logo',
  FAVICON: 'favicon',
  QR_LOGO: 'qr-logo',
} as const;

export type StoreAssetKind = (typeof StoreAssetKind)[keyof typeof StoreAssetKind];
export const StoreAssetKindSchema = z.enum([StoreAssetKind.LOGO, StoreAssetKind.FAVICON, StoreAssetKind.QR_LOGO]);

export const ALLOWED_STORE_NAV_PATHS = [
  '/dashboard',
  '/pos',
  '/menu',
  '/discounts',
  '/invoices',
  '/cashflow',
  '/payment-qr',
  '/inventory',
  '/employees',
  '/schedules',
  '/payroll',
  '/master-data',
  '/rbac',
  '/settings',
  '/system-errors',
  '/handbook',
  '/profile',
] as const;

export type AllowedStoreNavPath = (typeof ALLOWED_STORE_NAV_PATHS)[number];
const ALLOWED_STORE_NAV_PATH_SET = new Set<string>(ALLOWED_STORE_NAV_PATHS);

export const ALLOWED_STORE_NAV_GROUP_KEYS = [
  'sales',
  'finance',
  'hr',
  'system',
] as const;

export type AllowedStoreNavGroupKey = (typeof ALLOWED_STORE_NAV_GROUP_KEYS)[number];
const ALLOWED_STORE_NAV_GROUP_KEY_SET = new Set<string>(ALLOWED_STORE_NAV_GROUP_KEYS);

export const ALLOWED_TOUCH_BOTTOM_NAV_PATHS = [
  '/pos/touch/hub',
  '/pos/touch/invoices',
  '/pos/touch/cashflow',
  '/pos/touch/stock-status',
  '/pos/touch/printer',
  '/pos/touch/inventory',
  '/pos/touch/menu',
  '/pos/touch/dashboard',
  '/pos/touch/discounts',
  '/pos/touch/payment-qr',
  '/pos/touch/settings',
  '/pos/touch/profile',
] as const;

export type AllowedTouchBottomNavPath = (typeof ALLOWED_TOUCH_BOTTOM_NAV_PATHS)[number];
export const ALLOWED_TOUCH_BOTTOM_NAV_PATH_SET = new Set<string>(ALLOWED_TOUCH_BOTTOM_NAV_PATHS);

export const DEFAULT_TOUCH_BOTTOM_NAV_EXTRA_PATHS: readonly AllowedTouchBottomNavPath[] = [
  '/pos/touch/invoices',
  '/pos/touch/cashflow',
  '/pos/touch/hub',
];

export const MAX_TOUCH_BOTTOM_NAV_EXTRA_TABS = 5;
export const TOUCH_BOTTOM_NAV_LABEL_MAX_LENGTH = 20;

const TouchBottomNavPathSchema = z
  .string()
  .trim()
  .refine((path): path is AllowedTouchBottomNavPath => ALLOWED_TOUCH_BOTTOM_NAV_PATH_SET.has(path), {
    message: 'Đường dẫn tab đáy POS cảm ứng không hợp lệ',
  });

export const TouchBottomNavSettingsSchema = z
  .object({
    extraPaths: z
      .array(TouchBottomNavPathSchema)
      .max(
        MAX_TOUCH_BOTTOM_NAV_EXTRA_TABS,
        `Tối đa ${MAX_TOUCH_BOTTOM_NAV_EXTRA_TABS} tab phụ trên thanh đáy`,
      )
      .refine((paths) => new Set(paths).size === paths.length, {
        message: 'Danh sách tab đáy không được trùng lặp',
      }),
    labels: z
      .record(
        z.string(),
        PlainText(TOUCH_BOTTOM_NAV_LABEL_MAX_LENGTH).min(1, 'Nhãn tab không được để trống'),
      )
      .superRefine((map, ctx) => {
        for (const key of Object.keys(map)) {
          if (!ALLOWED_TOUCH_BOTTOM_NAV_PATH_SET.has(key)) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: [key],
              message: `Đường dẫn tab đáy ${key} không hợp lệ`,
            });
          }
        }
      }),
  })
  .strict();

export type TouchBottomNavSettings = z.infer<typeof TouchBottomNavSettingsSchema>;

export function cloneDefaultTouchBottomNav(): TouchBottomNavSettings {
  return {
    extraPaths: [...DEFAULT_TOUCH_BOTTOM_NAV_EXTRA_PATHS],
    labels: {},
  };
}

export const QrCardSettingsSchema = z
  .object({
    tableHeadline: PlainText(60),
    tableSubtitle: PlainText(120),
    takeawayTitle: PlainText(60),
    takeawayHeadline: PlainText(60),
    takeawaySubtitle: PlainText(120),
    footerText: PlainText(120),
    accentColor: HexColorSchema,
    showLogo: z.boolean(),
    showLinkText: z.boolean(),
  })
  .strict();

export type QrCardSettings = z.infer<typeof QrCardSettingsSchema>;

export const QR_CARD_DEFAULTS: QrCardSettings = {
  tableHeadline: 'QUÉT MÃ QR ĐẶT MÓN TẠI BÀN',
  tableSubtitle: 'Quét mã QR để gọi món tại bàn',
  takeawayTitle: 'Đơn Mang Về',
  takeawayHeadline: 'QUÉT MÃ QR ĐẶT MÓN MANG VỀ',
  takeawaySubtitle: 'Quét mã QR để tự đặt món Mang về',
  footerText: 'Mở Camera hoặc truy cập nhanh:',
  accentColor: DEFAULT_BRAND_COLOR,
  showLogo: false,
  showLinkText: true,
};

export function cloneDefaultQrCardSettings(): QrCardSettings {
  return { ...QR_CARD_DEFAULTS };
}

export function normalizeQrCardSettings(source: QrCardSettings): QrCardSettings {
  return {
    tableHeadline: source.tableHeadline.trim(),
    tableSubtitle: source.tableSubtitle.trim(),
    takeawayTitle: source.takeawayTitle.trim(),
    takeawayHeadline: source.takeawayHeadline.trim(),
    takeawaySubtitle: source.takeawaySubtitle.trim(),
    footerText: source.footerText.trim(),
    accentColor: source.accentColor.trim().toUpperCase(),
    showLogo: source.showLogo,
    showLinkText: source.showLinkText,
  };
}

export interface ResolvedQrCardDisplay {
  storeName: string;
  tableHeadline: string;
  tableSubtitle: string;
  takeawayTitle: string;
  takeawayHeadline: string;
  takeawaySubtitle: string;
  footerText: string;
  accentColor: string;
  showLogo: boolean;
  showLinkText: boolean;
}

export const AiAssistantSettingsSchema = z
  .object({
    enabled: z.boolean().default(true),
    localEnabled: z.boolean().default(true),
    geminiEnabled: z.boolean().default(true),
    syncToTelegramBot: z.boolean().default(false),
    petEnabled: z.boolean().default(true),
  })
  .strict();

export type AiAssistantSettings = z.infer<typeof AiAssistantSettingsSchema>;

export const DEFAULT_AI_ASSISTANT_SETTINGS: AiAssistantSettings = {
  enabled: true,
  localEnabled: true,
  geminiEnabled: true,
  syncToTelegramBot: false,
  petEnabled: true,
};

export function cloneDefaultAiAssistantSettings(): AiAssistantSettings {
  return { ...DEFAULT_AI_ASSISTANT_SETTINGS };
}

export const QrNoteGuardSynonymSchema = z
  .object({
    canonical: z.string().trim().min(1, 'Tên chuẩn không được để trống').max(80),
    aliases: z
      .array(z.string().trim().min(1, 'Từ viết tắt không được để trống').max(80))
      .min(1, 'Cần ít nhất một từ đồng nghĩa hoặc viết tắt')
      .max(20),
  })
  .strict();

const StationChipKeySchema = z
  .string()
  .trim()
  .min(1)
  .max(32)
  .regex(/^[A-Z0-9_]+$/);

export const QuickNoteChipsByStationSchema = z.record(
  StationChipKeySchema,
  z.array(z.string().trim().min(1).max(60)).max(20),
);

export const QrNoteGuardSettingsSchema = z
  .object({
    enabled: z.boolean().default(true),
    quickNoteChips: z
      .array(z.string().trim().min(1).max(60))
      .max(20)
      .default([...DEFAULT_QR_QUICK_NOTE_CHIPS]),
    quickNoteChipsByStation: QuickNoteChipsByStationSchema.optional(),
    customSynonyms: z.array(QrNoteGuardSynonymSchema).max(50).default([]),
  })
  .strict();

export function cloneDefaultQrQuickNoteChipsByStation(): Record<string, string[]> {
  return Object.fromEntries(
    Object.entries(DEFAULT_QR_QUICK_NOTE_CHIPS_BY_STATION).map(([station, chips]) => [
      station,
      [...chips],
    ]),
  );
}

export function cloneDefaultQrNoteGuardSettings(): QrNoteGuardSettings {
  return {
    enabled: true,
    quickNoteChips: [...DEFAULT_QR_QUICK_NOTE_CHIPS],
    quickNoteChipsByStation: cloneDefaultQrQuickNoteChipsByStation(),
    customSynonyms: [],
  };
}

export const StoreSettingsSchema = z.object({
  storeName: PlainText(60).min(1, 'Tên cửa hàng không được để trống'),
  subtitle: PlainText(80),
  description: PlainText(300),
  brandColor: HexColorSchema,
  primaryTextColor: ColorOverrideSchema,
  accentTextColor: ColorOverrideSchema,
  priceColor: ColorOverrideSchema,
  defaultTheme: ThemeModeSchema,
  qr: z.object({
    storeName: PlainText(60),
    subtitle: PlainText(80),
    welcomeMessage: PlainText(160),
    theme: QrThemeModeSchema,
    backgroundPatternEnabled: z.boolean().default(true),
    menuLayout: QrMenuLayoutModeSchema.default(QrMenuLayoutMode.EXPANDED),
    groupJoinWindowMinutes: z.number().int().min(0).max(60).default(15),
    noteGuard: QrNoteGuardSettingsSchema.default(cloneDefaultQrNoteGuardSettings()),
  }).strict(),
  qrCard: QrCardSettingsSchema,
  receipt: z.object({
    printName: PlainText(60),
    address: PlainText(160),
    phone: PlainText(20),
    footerNote: PlainText(200),
    showLogo: z.boolean(),
  }).strict(),
  navLabels: z.record(
    NavPathSchema,
    PlainText(40).min(1, 'Tên menu không được để trống'),
  ),
  navGroupLabels: z.record(
    NavGroupKeySchema,
    PlainText(40).min(1, 'Tên nhóm menu không được để trống'),
  ),
  navGroupOrder: z.array(NavGroupKeySchema).max(16),
  navOrder: z.array(NavPathSchema).max(64),
  touchBottomNav: TouchBottomNavSettingsSchema.default(cloneDefaultTouchBottomNav()),
  pageHeaders: z.record(NavPathSchema, PageHeaderOverrideSchema),
  printTemplates: PrintTemplatesSchema,
  takeawayLabelFormat: TakeawayLabelFormatSchema,
  displayScale: z.object({
    globalPercent: DisplayScalePercentSchema,
    perPath: z
      .record(NavPathSchema, DisplayScalePercentSchema)
      .superRefine((map, ctx) => {
        for (const key of Object.keys(map)) {
          if (!ALLOWED_STORE_NAV_PATH_SET.has(key)) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: [key],
              message: `Đường dẫn ${key} không nằm trong danh sách màn hình hỗ trợ`,
            });
          }
        }
      }),
    qrOrderPercent: DisplayScalePercentSchema,
  }).strict(),
  aiAssistant: AiAssistantSettingsSchema.default(cloneDefaultAiAssistantSettings()),
}).strict();

export type DisplayScale = z.infer<typeof StoreSettingsSchema>['displayScale'];

export const DEFAULT_DISPLAY_SCALE: DisplayScale = {
  globalPercent: DEFAULT_DISPLAY_SCALE_PERCENT,
  perPath: {},
  qrOrderPercent: DEFAULT_DISPLAY_SCALE_PERCENT,
};

export function cloneDefaultDisplayScale(): DisplayScale {
  return {
    globalPercent: DEFAULT_DISPLAY_SCALE.globalPercent,
    perPath: {},
    qrOrderPercent: DEFAULT_DISPLAY_SCALE.qrOrderPercent,
  };
}

export type StoreSettings = z.infer<typeof StoreSettingsSchema>;

export const StoreSettingsAssetsSchema = z.object({
  logo: z.string().nullable(),
  favicon: z.string().nullable(),
  qrLogo: z.string().nullable(),
}).strict();

export type StoreSettingsAssets = z.infer<typeof StoreSettingsAssetsSchema>;

export const StoreMessageOverrideSchema = z.object({
  title: PlainText(200).optional(),
  description: PlainText(500).optional(),
}).strict();

export const StoreMessagesMapSchema = z
  .record(z.string(), StoreMessageOverrideSchema)
  .superRefine((map, ctx) => {
    for (const issue of validateStoreMessagesMap(map as StoreMessagesMap)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: issue.field ? [issue.key, issue.field] : [issue.key],
        message: issue.message,
      });
    }
  });

const StrictStoreMessagesResponseSchema = z.object({
  messages: StoreMessagesMapSchema,
  updatedAt: IsoDateTimeSchema.nullable(),
}).strict();
export const StoreMessagesResponseSchema = stripStrictForResponse(StrictStoreMessagesResponseSchema);

export type StoreMessagesResponse = z.infer<typeof StoreMessagesResponseSchema>;

const StrictPublicStoreSettingsResponseSchema = StoreSettingsSchema.extend({
  updatedAt: IsoDateTimeSchema.nullable(),
  assets: StoreSettingsAssetsSchema,
  qrMessages: StoreMessagesMapSchema.optional(),
}).strict();
export const PublicStoreSettingsResponseSchema = stripStrictForResponse(StrictPublicStoreSettingsResponseSchema);

export type PublicStoreSettingsResponse = z.infer<typeof PublicStoreSettingsResponseSchema>;

export const UpdateStoreSettingsSchema = StoreSettingsSchema.extend({
  expectedUpdatedAt: IsoDateTimeSchema.nullable(),
  messages: StoreMessagesMapSchema.optional(),
}).strict();

export type UpdateStoreSettingsInput = z.infer<typeof UpdateStoreSettingsSchema>;

export const UploadStoreAssetSchema = z.object({
  mime: z.enum(['image/png', 'image/jpeg', 'image/webp']),
  base64: z.string().trim().min(1),
}).strict();

export type UploadStoreAssetInput = z.infer<typeof UploadStoreAssetSchema>;

export const DEFAULT_STORE_SETTINGS: StoreSettings = {
  storeName: 'Ăn Vặt Tran',
  subtitle: 'Hệ thống vận hành',
  description: 'Đăng nhập vào hệ thống Bán hàng & Quản trị Vận hành',
  brandColor: DEFAULT_BRAND_COLOR,
  primaryTextColor: { light: null, dark: null },
  accentTextColor: { light: null, dark: null },
  priceColor: { light: null, dark: null },
  defaultTheme: 'system',
  qr: {
    storeName: '',
    subtitle: '',
    welcomeMessage: '',
    theme: 'system',
    backgroundPatternEnabled: true,
    menuLayout: QrMenuLayoutMode.EXPANDED,
    groupJoinWindowMinutes: 15,
    noteGuard: cloneDefaultQrNoteGuardSettings(),
  },
  qrCard: cloneDefaultQrCardSettings(),
  receipt: {
    printName: 'QUÁN ĂN VẶT TRAN',
    address: 'ĐC: Lạng Giang - Bắc Ninh',
    phone: '0967622716',
    footerNote: 'CẢM ƠN QUÝ KHÁCH VÀ HẸN GẶP LẠI!',
    showLogo: false,
  },
  navLabels: {},
  navGroupLabels: {},
  navGroupOrder: [],
  navOrder: [],
  touchBottomNav: cloneDefaultTouchBottomNav(),
  pageHeaders: {},
  printTemplates: cloneDefaultPrintTemplates(),
  takeawayLabelFormat: TakeawayLabelFormat.NUMBER,
  displayScale: cloneDefaultDisplayScale(),
  aiAssistant: cloneDefaultAiAssistantSettings(),
};

export const NEUTRAL_STORE_SETTINGS: PublicStoreSettingsResponse = {
  storeName: 'POS',
  subtitle: '',
  description: '',
  brandColor: DEFAULT_BRAND_COLOR,
  primaryTextColor: { light: null, dark: null },
  accentTextColor: { light: null, dark: null },
  priceColor: { light: null, dark: null },
  defaultTheme: 'system',
  qr: {
    storeName: '',
    subtitle: '',
    welcomeMessage: '',
    theme: 'system',
    backgroundPatternEnabled: true,
    menuLayout: QrMenuLayoutMode.EXPANDED,
    groupJoinWindowMinutes: 15,
    noteGuard: cloneDefaultQrNoteGuardSettings(),
  },
  qrCard: cloneDefaultQrCardSettings(),
  receipt: {
    printName: '',
    address: '',
    phone: '',
    footerNote: '',
    showLogo: false,
  },
  navLabels: {},
  navGroupLabels: {},
  navGroupOrder: [],
  navOrder: [],
  touchBottomNav: cloneDefaultTouchBottomNav(),
  pageHeaders: {},
  printTemplates: cloneDefaultPrintTemplates(),
  takeawayLabelFormat: TakeawayLabelFormat.NUMBER,
  displayScale: cloneDefaultDisplayScale(),
  aiAssistant: cloneDefaultAiAssistantSettings(),
  updatedAt: null,
  assets: {
    logo: null,
    favicon: null,
    qrLogo: null,
  },
  qrMessages: {},
};

function isPlainObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function pickDefinedEntries(record: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (value !== undefined) {
      result[key] = value;
    }
  }
  return result;
}

function mergeNestedDefaults<T extends Record<string, unknown>>(
  defaults: T,
  hasKey: boolean,
  candidateValue: unknown,
): unknown {
  if (!hasKey) {
    return { ...defaults };
  }
  if (!isPlainObjectRecord(candidateValue)) {
    return candidateValue;
  }
  return {
    ...defaults,
    ...pickDefinedEntries(candidateValue),
  };
}

function sanitizeWhitelistLabels(
  labels: Record<string, string | undefined> | undefined | null,
  allowedSet: ReadonlySet<string>,
): Record<string, string> {
  if (!labels) return {};
  const cleaned: Record<string, string> = {};
  for (const [key, value] of Object.entries(labels)) {
    const trimmedKey = key.trim();
    const trimmedVal = typeof value === 'string' ? value.trim() : '';
    if (allowedSet.has(trimmedKey) && trimmedVal.length > 0) {
      cleaned[trimmedKey] = trimmedVal;
    }
  }
  return cleaned;
}

function sanitizeUniqueWhitelistOrder<T extends string>(
  order: readonly string[] | undefined | null,
  allowedSet: ReadonlySet<string>,
): T[] {
  if (!order) return [];
  const seen = new Set<string>();
  const cleaned: T[] = [];
  for (const item of order) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!allowedSet.has(trimmed) || seen.has(trimmed)) continue;
    seen.add(trimmed);
    cleaned.push(trimmed as T);
  }
  return cleaned;
}

/**
 * Filters `navLabels` to whitelisted navigation paths with non-empty trimmed labels.
 */
export function sanitizeNavLabels(
  navLabels: Record<string, string | undefined> | undefined | null,
): Record<string, string> {
  return sanitizeWhitelistLabels(navLabels, ALLOWED_STORE_NAV_PATH_SET);
}

/**
 * Filters `navGroupLabels` to whitelisted navigation group keys with non-empty trimmed labels.
 */
export function sanitizeNavGroupLabels(
  navGroupLabels: Record<string, string | undefined> | undefined | null,
): Record<string, string> {
  return sanitizeWhitelistLabels(navGroupLabels, ALLOWED_STORE_NAV_GROUP_KEY_SET);
}

/**
 * Deduplicates and filters `navGroupOrder` to whitelisted navigation group keys.
 */
export function sanitizeNavGroupOrder(
  navGroupOrder: readonly string[] | undefined | null,
): AllowedStoreNavGroupKey[] {
  return sanitizeUniqueWhitelistOrder<AllowedStoreNavGroupKey>(
    navGroupOrder,
    ALLOWED_STORE_NAV_GROUP_KEY_SET,
  );
}

/**
 * Deduplicates and filters `navOrder` to whitelisted navigation paths.
 */
export function sanitizeNavOrder(
  navOrder: readonly string[] | undefined | null,
): AllowedStoreNavPath[] {
  return sanitizeUniqueWhitelistOrder<AllowedStoreNavPath>(
    navOrder,
    ALLOWED_STORE_NAV_PATH_SET,
  );
}

/**
 * Sanitizes `touchBottomNav`: deduplicates & whitelists up to 5 extra tab paths (preserving `[]`),
 * and keeps trimmed non-empty labels within max length for whitelisted paths.
 */
export function sanitizeTouchBottomNav(
  raw:
    | {
        extraPaths?: readonly string[] | null;
        labels?: Record<string, string | undefined> | null;
      }
    | undefined
    | null,
): TouchBottomNavSettings {
  if (!raw) {
    return cloneDefaultTouchBottomNav();
  }
  const extraPaths =
    raw.extraPaths === undefined || raw.extraPaths === null
      ? [...DEFAULT_TOUCH_BOTTOM_NAV_EXTRA_PATHS]
      : sanitizeUniqueWhitelistOrder<AllowedTouchBottomNavPath>(
          raw.extraPaths,
          ALLOWED_TOUCH_BOTTOM_NAV_PATH_SET,
        ).slice(0, MAX_TOUCH_BOTTOM_NAV_EXTRA_TABS);

  const rawLabels = sanitizeWhitelistLabels(raw.labels, ALLOWED_TOUCH_BOTTOM_NAV_PATH_SET);
  const labels: Record<string, string> = {};
  for (const [key, val] of Object.entries(rawLabels)) {
    const clipped = val.slice(0, TOUCH_BOTTOM_NAV_LABEL_MAX_LENGTH).trim();
    if (clipped.length > 0) {
      labels[key] = clipped;
    }
  }
  return { extraPaths, labels };
}

function mergeTouchBottomNavDefaults(hasKey: boolean, candidateValue: unknown): unknown {
  if (!hasKey) {
    return cloneDefaultTouchBottomNav();
  }
  if (!isPlainObjectRecord(candidateValue)) {
    return candidateValue;
  }
  const definedEntries = pickDefinedEntries(candidateValue);
  return {
    extraPaths:
      'extraPaths' in definedEntries
        ? definedEntries.extraPaths
        : [...DEFAULT_TOUCH_BOTTOM_NAV_EXTRA_PATHS],
    labels: 'labels' in definedEntries ? definedEntries.labels : {},
  };
}

/**
 * Filters `pageHeaders` to whitelisted paths, trimming title/subtitle and omitting empty pairs.
 */
export function sanitizePageHeaders(
  pageHeaders: Record<string, Partial<PageHeaderOverride> | undefined> | undefined | null,
): Record<string, PageHeaderOverride> {
  if (!pageHeaders) return {};
  const cleaned: Record<string, PageHeaderOverride> = {};
  for (const [key, value] of Object.entries(pageHeaders)) {
    const trimmedKey = key.trim();
    if (!ALLOWED_STORE_NAV_PATH_SET.has(trimmedKey) || !value) continue;
    const title = typeof value.title === 'string' ? value.title.trim() : '';
    const subtitle = typeof value.subtitle === 'string' ? value.subtitle.trim() : '';
    if (title.length === 0 && subtitle.length === 0) continue;
    cleaned[trimmedKey] = { title, subtitle };
  }
  return cleaned;
}

function mergePrintTemplateBranch<T extends { blocks: Record<string, unknown> }>(
  defaults: T,
  hasBranch: boolean,
  candidateBranch: unknown,
): unknown {
  if (!hasBranch) {
    return { ...defaults, blocks: { ...defaults.blocks } };
  }
  if (!isPlainObjectRecord(candidateBranch)) {
    return candidateBranch;
  }
  const definedBranch = pickDefinedEntries(candidateBranch);
  const { fontSize: legacyFontSize, ...restBranch } = definedBranch;
  let resolvedFontSizePt = restBranch.fontSizePt;
  let preserveInvalidLegacyFontSize = false;
  if (legacyFontSize !== undefined) {
    if (
      typeof legacyFontSize === 'string' &&
      legacyFontSize in LEGACY_THERMAL_FONT_SIZE_PT_MAP
    ) {
      if (resolvedFontSizePt === undefined) {
        resolvedFontSizePt =
          LEGACY_THERMAL_FONT_SIZE_PT_MAP[
            legacyFontSize as keyof typeof LEGACY_THERMAL_FONT_SIZE_PT_MAP
          ];
      }
    } else {
      preserveInvalidLegacyFontSize = true;
    }
  }
  return {
    ...defaults,
    ...restBranch,
    ...(resolvedFontSizePt !== undefined ? { fontSizePt: resolvedFontSizePt } : {}),
    ...(preserveInvalidLegacyFontSize ? { fontSize: legacyFontSize } : {}),
    blocks: mergeNestedDefaults(defaults.blocks, 'blocks' in restBranch, restBranch.blocks),
  };
}

function mergePrintTemplatesDefaults(hasKey: boolean, candidateValue: unknown): unknown {
  if (!hasKey) {
    return cloneDefaultPrintTemplates();
  }
  if (!isPlainObjectRecord(candidateValue)) {
    return candidateValue;
  }
  const definedTemplates = pickDefinedEntries(candidateValue);
  return {
    provisional: mergePrintTemplateBranch(
      DEFAULT_PRINT_TEMPLATES.provisional,
      'provisional' in definedTemplates,
      definedTemplates.provisional,
    ),
    official: mergePrintTemplateBranch(
      DEFAULT_PRINT_TEMPLATES.official,
      'official' in definedTemplates,
      definedTemplates.official,
    ),
    kitchen: mergePrintTemplateBranch(
      DEFAULT_PRINT_TEMPLATES.kitchen,
      'kitchen' in definedTemplates,
      definedTemplates.kitchen,
    ),
    kitchenCancel: mergePrintTemplateBranch(
      DEFAULT_PRINT_TEMPLATES.kitchenCancel,
      'kitchenCancel' in definedTemplates,
      definedTemplates.kitchenCancel,
    ),
    tableTransfer: mergePrintTemplateBranch(
      DEFAULT_PRINT_TEMPLATES.tableTransfer,
      'tableTransfer' in definedTemplates,
      definedTemplates.tableTransfer,
    ),
  };
}

function mergeQrNoteGuardDefaults(hasKey: boolean, candidateValue: unknown): unknown {
  const defaults = cloneDefaultQrNoteGuardSettings();
  if (!hasKey) {
    return defaults;
  }
  if (!isPlainObjectRecord(candidateValue)) {
    return candidateValue;
  }
  const definedEntries = pickDefinedEntries(candidateValue);
  const mergedByStation = isPlainObjectRecord(definedEntries.quickNoteChipsByStation)
    ? {
        ...cloneDefaultQrQuickNoteChipsByStation(),
        ...pickDefinedEntries(definedEntries.quickNoteChipsByStation),
      }
    : cloneDefaultQrQuickNoteChipsByStation();
  return {
    ...defaults,
    ...definedEntries,
    quickNoteChipsByStation: mergedByStation,
  };
}

function mergeQrSettingsDefaults(hasKey: boolean, candidateValue: unknown): unknown {
  if (!hasKey) {
    return {
      ...DEFAULT_STORE_SETTINGS.qr,
      noteGuard: cloneDefaultQrNoteGuardSettings(),
    };
  }
  if (!isPlainObjectRecord(candidateValue)) {
    return candidateValue;
  }
  const definedEntries = pickDefinedEntries(candidateValue);
  return {
    ...DEFAULT_STORE_SETTINGS.qr,
    ...definedEntries,
    noteGuard: mergeQrNoteGuardDefaults('noteGuard' in definedEntries, definedEntries.noteGuard),
  };
}

/**
 * Merges legacy v1/v1.5 store-settings JSON objects with v2 defaults without masking corrupted field types.
 */
export function mergeStoreSettingsWithDefaults(rawCandidate: unknown): unknown {
  if (!isPlainObjectRecord(rawCandidate)) {
    return rawCandidate;
  }

  const definedEntries = pickDefinedEntries(rawCandidate);
  return {
    ...DEFAULT_STORE_SETTINGS,
    ...definedEntries,
    primaryTextColor: mergeNestedDefaults(
      DEFAULT_STORE_SETTINGS.primaryTextColor,
      'primaryTextColor' in definedEntries,
      definedEntries.primaryTextColor,
    ),
    accentTextColor: mergeNestedDefaults(
      DEFAULT_STORE_SETTINGS.accentTextColor,
      'accentTextColor' in definedEntries,
      definedEntries.accentTextColor,
    ),
    priceColor: mergeNestedDefaults(
      DEFAULT_STORE_SETTINGS.priceColor,
      'priceColor' in definedEntries,
      definedEntries.priceColor,
    ),
    qr: mergeQrSettingsDefaults('qr' in definedEntries, definedEntries.qr),
    qrCard: mergeNestedDefaults(
      DEFAULT_STORE_SETTINGS.qrCard,
      'qrCard' in definedEntries,
      definedEntries.qrCard,
    ),
    receipt: mergeNestedDefaults(
      DEFAULT_STORE_SETTINGS.receipt,
      'receipt' in definedEntries,
      definedEntries.receipt,
    ),
    navLabels: 'navLabels' in definedEntries ? definedEntries.navLabels : {},
    navGroupLabels: 'navGroupLabels' in definedEntries ? definedEntries.navGroupLabels : {},
    navGroupOrder: 'navGroupOrder' in definedEntries ? definedEntries.navGroupOrder : [],
    navOrder: 'navOrder' in definedEntries ? definedEntries.navOrder : [],
    touchBottomNav: mergeTouchBottomNavDefaults(
      'touchBottomNav' in definedEntries,
      definedEntries.touchBottomNav,
    ),
    pageHeaders: 'pageHeaders' in definedEntries ? definedEntries.pageHeaders : {},
    printTemplates: mergePrintTemplatesDefaults(
      'printTemplates' in definedEntries,
      definedEntries.printTemplates,
    ),
    displayScale: mergeNestedDefaults(
      cloneDefaultDisplayScale(),
      'displayScale' in definedEntries,
      definedEntries.displayScale,
    ),
    aiAssistant: mergeNestedDefaults(
      cloneDefaultAiAssistantSettings(),
      'aiAssistant' in definedEntries,
      definedEntries.aiAssistant,
    ),
  };
}

export function resolveQrCardDisplay(
  settings: Pick<StoreSettings, 'storeName' | 'qr' | 'qrCard'>,
): ResolvedQrCardDisplay {
  const storeName = settings.qr.storeName.trim() || settings.storeName.trim() || 'Quán Mì Cay';
  const card = settings.qrCard;
  const rawHex = card.accentColor.trim();
  const accentColor = /^#[0-9a-fA-F]{6}$/.test(rawHex)
    ? rawHex.toUpperCase()
    : QR_CARD_DEFAULTS.accentColor;

  return {
    storeName,
    tableHeadline: card.tableHeadline.trim() || QR_CARD_DEFAULTS.tableHeadline,
    tableSubtitle: card.tableSubtitle.trim() || QR_CARD_DEFAULTS.tableSubtitle,
    takeawayTitle: card.takeawayTitle.trim() || QR_CARD_DEFAULTS.takeawayTitle,
    takeawayHeadline: card.takeawayHeadline.trim() || QR_CARD_DEFAULTS.takeawayHeadline,
    takeawaySubtitle: card.takeawaySubtitle.trim() || QR_CARD_DEFAULTS.takeawaySubtitle,
    footerText: card.footerText.trim() || QR_CARD_DEFAULTS.footerText,
    accentColor,
    showLogo: card.showLogo,
    showLinkText: card.showLinkText,
  };
}
