import { MESSAGE_CATALOG_BY_KEY } from '../constants/message-catalog';
import type { AuditChangeEntry, AuditChangeKind } from '../schemas/audit-log.schema';
import {
  mergeStoreSettingsWithDefaults,
  THERMAL_FONT_OPTIONS,
} from '../schemas/store-settings.schema';

export interface AuditOrderLineInput {
  name: string;
  quantity: number;
  unitPrice?: number | null;
  modifiers?: readonly string[];
  note?: string | null;
  isTakeaway?: boolean;
  kitchenStatus?: string | null;
}

const KITCHEN_STATUS_LABELS: Record<string, string> = {
  NEW: 'Mới',
  PRINTED: 'Đã báo bếp',
  CANCELLED: 'Đã huỷ',
};

const NAV_PATH_LABELS: Record<string, string> = {
  '/dashboard': 'Tổng quan',
  '/pos': 'Bán hàng POS',
  '/menu': 'Quản trị Thực đơn',
  '/discounts': 'Mã giảm giá',
  '/invoices': 'Quản lý Hoá đơn',
  '/cashflow': 'Ngân sách & Kết ca',
  '/payment-qr': 'Mã QR thanh toán',
  '/inventory': 'Nhập hàng Kho',
  '/employees': 'Hồ sơ Nhân sự',
  '/schedules': 'Bảng tính ngày công',
  '/payroll': 'Bảng tính lương',
  '/master-data': 'Quản trị Master Data',
  '/rbac': 'Phân quyền Hệ thống',
  '/settings': 'Cài đặt Cửa hàng',
  '/profile': 'Hồ sơ Tài khoản Cá nhân',
};

const NAV_GROUP_LABELS: Record<string, string> = {
  sales: 'Bán hàng & Khuyến mãi',
  finance: 'Tài chính & Kho',
  hr: 'Nhân sự & Tiền lương',
  system: 'Hệ thống',
};

const TOUCH_BOTTOM_NAV_PATH_LABELS: Record<string, string> = {
  '/pos/touch/hub': 'Quản lý',
  '/pos/touch/invoices': 'Hoá đơn',
  '/pos/touch/cashflow': 'Kết ca',
  '/pos/touch/stock-status': 'Báo hết món',
  '/pos/touch/printer': 'Máy in',
  '/pos/touch/inventory': 'Nhập hàng',
  '/pos/touch/menu': 'Thực đơn',
  '/pos/touch/dashboard': 'Báo cáo',
  '/pos/touch/discounts': 'Giảm giá',
  '/pos/touch/payment-qr': 'Mã QR',
  '/pos/touch/settings': 'Cài đặt',
  '/pos/touch/profile': 'Hồ sơ',
};

const THEME_LABELS: Record<string, string> = {
  system: 'Theo thiết bị',
  light: 'Sáng',
  dark: 'Tối',
};

const QR_LAYOUT_LABELS: Record<string, string> = {
  expanded: 'Mở rộng',
  horizontal: 'Cuộn ngang',
  sidebar: 'Danh mục cột trái',
};

const TAKEAWAY_FORMAT_LABELS: Record<string, string> = {
  NUMBER: 'Số (#01)',
  LETTER: 'Chữ cái (A, B...)',
};

const STATION_LABELS: Record<string, string> = {
  BEP_NAU: 'Bếp Nấu',
  BEP_CHIEN: 'Bếp Chiên',
  PHA_CHE: 'Quầy Pha Chế',
};

const TEMPLATE_LABELS: Record<string, string> = {
  provisional: 'Phiếu tạm tính',
  official: 'Hoá đơn thanh toán',
  kitchen: 'Phiếu tách bếp',
  kitchenCancel: 'Phiếu báo huỷ món',
  tableTransfer: 'Phiếu đổi / gộp bàn',
};

const BLOCK_LABELS: Record<string, string> = {
  logo: 'Hiện logo cửa hàng',
  address: 'Hiện địa chỉ',
  phone: 'Hiện số điện thoại',
  orderCode: 'Hiện mã đơn',
  cashier: 'Hiện thu ngân',
  itemModifiers: 'Hiện tuỳ chọn món',
  itemNotes: 'Hiện ghi chú món',
  discountLine: 'Hiện dòng giảm giá',
  bankInfo: 'Hiện thông tin ngân hàng',
  paymentMethod: 'Hiện phương thức thanh toán',
  paymentBreakdown: 'Hiện chi tiết Tiền mặt / CK',
  stationLogo: 'Hiện biểu tượng trạm bếp',
  time: 'Hiện thời gian',
  reason: 'Hiện lý do',
};

const FONT_LABELS: Record<string, string> = Object.fromEntries(
  THERMAL_FONT_OPTIONS.map((opt) => [opt.key, opt.label]),
);

export function formatAuditMoney(value: number | string | null | undefined): string {
  if (value === null || value === undefined || value === '') return '0đ';
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return String(value);
  return `${num.toLocaleString('vi-VN')}đ`;
}

export function formatAuditBool(
  value: boolean | null | undefined,
  trueLabel = 'Bật',
  falseLabel = 'Tắt',
): string {
  return value ? trueLabel : falseLabel;
}

export function formatAuditOrderLine(item: AuditOrderLineInput): string {
  const parts = [`${item.quantity}× ${item.name}`];
  if (item.modifiers && item.modifiers.length > 0) {
    parts.push(`(${item.modifiers.join(', ')})`);
  }
  if (item.isTakeaway) parts.push('[Mang về]');
  if (item.note && item.note.trim()) parts.push(`[Ghi chú: ${item.note.trim()}]`);
  if (item.kitchenStatus) {
    parts.push(`[${KITCHEN_STATUS_LABELS[item.kitchenStatus] ?? item.kitchenStatus}]`);
  }
  if (typeof item.unitPrice === 'number' && Number.isFinite(item.unitPrice)) {
    parts.push(`— ${formatAuditMoney(item.unitPrice * item.quantity)}`);
  }
  return parts.join(' ');
}

type JsonRec = Record<string, unknown>;

function asRec(val: unknown): JsonRec {
  return typeof val === 'object' && val !== null && !Array.isArray(val) ? (val as JsonRec) : {};
}

function asStr(val: unknown, fallback = 'Trống'): string {
  if (typeof val !== 'string') return fallback;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : fallback;
}

function asArr(val: unknown): unknown[] {
  return Array.isArray(val) ? val : [];
}

function pushEntry(
  entries: AuditChangeEntry[],
  group: string,
  field: string,
  from: string,
  to: string,
  kind?: AuditChangeKind,
  collapsible?: boolean,
): void {
  if (from === to) return;
  entries.push({
    field,
    from,
    to,
    group,
    ...(kind ? { kind } : {}),
    ...(collapsible ? { collapsible: true } : {}),
  });
}

function diffScalarFields(
  entries: AuditChangeEntry[],
  group: string,
  before: JsonRec,
  after: JsonRec,
  defs: ReadonlyArray<{
    key: string;
    label: string;
    format: (v: unknown) => string;
    kind?: AuditChangeKind;
  }>,
): void {
  for (const def of defs) {
    pushEntry(entries, group, def.label, def.format(before[def.key]), def.format(after[def.key]), def.kind);
  }
}

function diffColorOverrides(
  entries: AuditChangeEntry[],
  before: JsonRec,
  after: JsonRec,
): void {
  const colorFields: ReadonlyArray<[string, string]> = [
    ['primaryTextColor', 'Màu chữ chính'],
    ['accentTextColor', 'Màu chữ nhấn'],
    ['priceColor', 'Màu giá tiền'],
  ];
  for (const [key, label] of colorFields) {
    const b = asRec(before[key]);
    const a = asRec(after[key]);
    pushEntry(entries, 'Giao diện & Màu sắc', `${label} (Sáng)`, asStr(b.light, 'Mặc định'), asStr(a.light, 'Mặc định'));
    pushEntry(entries, 'Giao diện & Màu sắc', `${label} (Tối)`, asStr(b.dark, 'Mặc định'), asStr(a.dark, 'Mặc định'));
  }
}

function diffMapsByUnion(
  entries: AuditChangeEntry[],
  group: string,
  beforeMap: JsonRec,
  afterMap: JsonRec,
  labelForKey: (key: string) => string,
  formatVal: (val: unknown) => string,
  kind?: AuditChangeKind,
  collapsibleThreshold = 0,
): void {
  const keys = [...new Set([...Object.keys(beforeMap), ...Object.keys(afterMap)])].sort();
  for (const key of keys) {
    const fromText = formatVal(beforeMap[key]);
    const toText = formatVal(afterMap[key]);
    const isLong = collapsibleThreshold > 0 && (fromText.split('\n').length > collapsibleThreshold || toText.split('\n').length > collapsibleThreshold);
    pushEntry(entries, group, labelForKey(key), fromText, toText, kind, isLong);
  }
}

function formatSynonyms(raw: unknown): string {
  const list = asArr(raw)
    .map((entry) => {
      const rec = asRec(entry);
      const canonical = asStr(rec.canonical, '');
      if (!canonical) return '';
      const aliases = asArr(rec.aliases).map((a) => asStr(a, '')).filter(Boolean);
      return `${canonical}: ${aliases.join(', ')}`;
    })
    .filter(Boolean);
  return list.length > 0 ? list.join('\n') : 'Không có';
}

function formatPageHeader(raw: unknown): string {
  const rec = asRec(raw);
  const title = asStr(rec.title, '');
  const subtitle = asStr(rec.subtitle, '');
  if (!title && !subtitle) return 'Mặc định';
  return [title ? `Tiêu đề: ${title}` : '', subtitle ? `Mô tả: ${subtitle}` : ''].filter(Boolean).join('\n');
}

function formatMessageOverride(raw: unknown): string {
  const rec = asRec(raw);
  const title = asStr(rec.title, '');
  const desc = asStr(rec.description, '');
  if (!title && !desc) return 'Mặc định hệ thống';
  return [title ? `Tiêu đề: ${title}` : '', desc ? `Mô tả: ${desc}` : ''].filter(Boolean).join('\n');
}

function diffPrintTemplates(entries: AuditChangeEntry[], beforeRaw: JsonRec, afterRaw: JsonRec): void {
  const group = 'Mẫu phiếu in 80mm';
  for (const tplKey of ['provisional', 'official', 'kitchen', 'kitchenCancel', 'tableTransfer'] as const) {
    const prefix = TEMPLATE_LABELS[tplKey];
    const b = asRec(beforeRaw[tplKey]);
    const a = asRec(afterRaw[tplKey]);
    diffScalarFields(entries, group, b, a, [
      { key: 'title', label: `${prefix} · Tiêu đề`, format: (v) => asStr(v, 'Mặc định') },
      { key: 'footerNote', label: `${prefix} · Chân trang`, format: (v) => asStr(v, 'Mặc định') },
      { key: 'fontSizePt', label: `${prefix} · Cỡ chữ`, format: (v) => `${Number(v)}pt` },
      { key: 'fontFamily', label: `${prefix} · Kiểu chữ`, format: (v) => FONT_LABELS[String(v)] ?? String(v) },
    ]);
    if (tplKey === 'kitchen') {
      const formatIds = (v: unknown) => {
        const ids = asArr(v).map((n) => `#${String(n)}`);
        return ids.length > 0 ? ids.join(', ') : 'Không hiển thị giá';
      };
      pushEntry(entries, group, `${prefix} · Danh mục hiện giá`, formatIds(b.priceCategoryIds), formatIds(a.priceCategoryIds));
    }
    const bBlocks = asRec(b.blocks);
    const aBlocks = asRec(a.blocks);
    const blockKeys = [...new Set([...Object.keys(bBlocks), ...Object.keys(aBlocks)])].sort();
    for (const bk of blockKeys) {
      pushEntry(
        entries,
        group,
        `${prefix} · ${BLOCK_LABELS[bk] ?? bk}`,
        formatAuditBool(Boolean(bBlocks[bk])),
        formatAuditBool(Boolean(aBlocks[bk])),
        'boolean',
      );
    }
  }
}

export function diffStoreSettings(
  beforeRaw: unknown,
  afterRaw: unknown,
  beforeMessagesRaw?: unknown,
  afterMessagesRaw?: unknown,
): AuditChangeEntry[] {
  if (
    typeof beforeRaw !== 'object' || beforeRaw === null || Array.isArray(beforeRaw) ||
    typeof afterRaw !== 'object' || afterRaw === null || Array.isArray(afterRaw)
  ) {
    return [];
  }

  const before = asRec(mergeStoreSettingsWithDefaults(beforeRaw));
  const after = asRec(mergeStoreSettingsWithDefaults(afterRaw));
  const entries: AuditChangeEntry[] = [];

  diffScalarFields(entries, 'Thương hiệu & Thông tin chung', before, after, [
    { key: 'storeName', label: 'Tên cửa hàng', format: (v) => asStr(v) },
    { key: 'subtitle', label: 'Phụ đề cửa hàng', format: (v) => asStr(v) },
    { key: 'description', label: 'Mô tả màn hình đăng nhập', format: (v) => asStr(v) },
    {
      key: 'takeawayLabelFormat',
      label: 'Định dạng nhãn Mang về',
      format: (v) => TAKEAWAY_FORMAT_LABELS[String(v)] ?? String(v),
    },
  ]);

  diffScalarFields(entries, 'Giao diện & Màu sắc', before, after, [
    { key: 'brandColor', label: 'Màu thương hiệu', format: (v) => asStr(v) },
    {
      key: 'defaultTheme',
      label: 'Chế độ giao diện mặc định',
      format: (v) => THEME_LABELS[String(v)] ?? String(v),
    },
  ]);
  diffColorOverrides(entries, before, after);

  const bScale = asRec(before.displayScale);
  const aScale = asRec(after.displayScale);
  diffScalarFields(entries, 'Tỉ lệ hiển thị', bScale, aScale, [
    { key: 'globalPercent', label: 'Tỉ lệ chung toàn quán', format: (v) => `${Number(v)}%` },
    { key: 'qrOrderPercent', label: 'Tỉ lệ trang Đặt món QR', format: (v) => `${Number(v)}%` },
  ]);
  diffMapsByUnion(
    entries,
    'Tỉ lệ hiển thị',
    asRec(bScale.perPath),
    asRec(aScale.perPath),
    (p) => `Tỉ lệ màn hình (${NAV_PATH_LABELS[p] ?? p})`,
    (v) => (typeof v === 'number' ? `${v}%` : 'Theo tỉ lệ chung'),
  );

  diffMapsByUnion(
    entries,
    'Điều hướng & Tiêu đề trang',
    asRec(before.navLabels),
    asRec(after.navLabels),
    (p) => `Tên menu (${NAV_PATH_LABELS[p] ?? p})`,
    (v) => asStr(v, 'Mặc định'),
  );
  diffMapsByUnion(
    entries,
    'Điều hướng & Tiêu đề trang',
    asRec(before.navGroupLabels),
    asRec(after.navGroupLabels),
    (k) => `Tên nhóm menu (${NAV_GROUP_LABELS[k] ?? k})`,
    (v) => asStr(v, 'Mặc định'),
  );
  const formatOrder = (raw: unknown, labels: Record<string, string>) => {
    const items = asArr(raw).map((k) => labels[String(k)] ?? String(k));
    return items.length > 0 ? items.join(' → ') : 'Mặc định';
  };
  pushEntry(
    entries,
    'Điều hướng & Tiêu đề trang',
    'Thứ tự nhóm menu',
    formatOrder(before.navGroupOrder, NAV_GROUP_LABELS),
    formatOrder(after.navGroupOrder, NAV_GROUP_LABELS),
  );
  pushEntry(
    entries,
    'Điều hướng & Tiêu đề trang',
    'Thứ tự mục menu',
    formatOrder(before.navOrder, NAV_PATH_LABELS),
    formatOrder(after.navOrder, NAV_PATH_LABELS),
  );
  const bTouchNav = asRec(before.touchBottomNav);
  const aTouchNav = asRec(after.touchBottomNav);
  const formatTouchNavOrder = (raw: unknown) => {
    const items = asArr(raw).map((k) => TOUCH_BOTTOM_NAV_PATH_LABELS[String(k)] ?? String(k));
    return items.length > 0 ? items.join(' → ') : 'Chỉ hiện Bán hàng';
  };
  pushEntry(
    entries,
    'Điều hướng & Tiêu đề trang',
    'Thanh đáy POS cảm ứng (Tab phụ)',
    formatTouchNavOrder(bTouchNav.extraPaths),
    formatTouchNavOrder(aTouchNav.extraPaths),
  );
  diffMapsByUnion(
    entries,
    'Điều hướng & Tiêu đề trang',
    asRec(bTouchNav.labels),
    asRec(aTouchNav.labels),
    (p) => `Nhãn tab đáy POS (${TOUCH_BOTTOM_NAV_PATH_LABELS[p] ?? p})`,
    (v) => asStr(v, 'Mặc định'),
  );
  diffMapsByUnion(
    entries,
    'Điều hướng & Tiêu đề trang',
    asRec(before.pageHeaders),
    asRec(after.pageHeaders),
    (p) => `Tiêu đề trang (${NAV_PATH_LABELS[p] ?? p})`,
    formatPageHeader,
    'list',
  );

  const bQr = asRec(before.qr);
  const aQr = asRec(after.qr);
  diffScalarFields(entries, 'Đặt món QR', bQr, aQr, [
    { key: 'storeName', label: 'Tên cửa hàng trên QR', format: (v) => asStr(v, 'Dùng tên cửa hàng') },
    { key: 'subtitle', label: 'Phụ đề trên QR', format: (v) => asStr(v, 'Dùng phụ đề chung') },
    { key: 'welcomeMessage', label: 'Lời chào trên QR', format: (v) => asStr(v) },
    { key: 'theme', label: 'Giao diện QR mặc định', format: (v) => THEME_LABELS[String(v)] ?? String(v) },
    { key: 'backgroundPatternEnabled', label: 'Hoạ tiết nền ẩm thực', format: (v) => formatAuditBool(Boolean(v)), kind: 'boolean' },
    { key: 'menuLayout', label: 'Kiểu hiển thị thực đơn QR', format: (v) => QR_LAYOUT_LABELS[String(v)] ?? String(v) },
    {
      key: 'groupJoinWindowMinutes',
      label: 'Khung thời gian tự gộp nhóm QR (phút)',
      format: (v) => (Number(v) === 0 ? 'Tắt (0 phút)' : `${String(v ?? 15)} phút`),
    },
  ]);
  const bGuard = asRec(bQr.noteGuard);
  const aGuard = asRec(aQr.noteGuard);
  pushEntry(
    entries,
    'Đặt món QR',
    'Kiểm soát ghi chú QR',
    formatAuditBool(Boolean(bGuard.enabled)),
    formatAuditBool(Boolean(aGuard.enabled)),
    'boolean',
  );
  const formatChips = (v: unknown) => {
    const items = asArr(v).map((c) => asStr(c, '')).filter(Boolean);
    return items.length > 0 ? items.join('\n') : 'Không có';
  };
  pushEntry(entries, 'Đặt món QR', 'Gợi ý ghi chú nhanh mặc định', formatChips(bGuard.quickNoteChips), formatChips(aGuard.quickNoteChips), 'list');
  diffMapsByUnion(
    entries,
    'Đặt món QR',
    asRec(bGuard.quickNoteChipsByStation),
    asRec(aGuard.quickNoteChipsByStation),
    (st) => `Gợi ý ghi chú (${STATION_LABELS[st] ?? st})`,
    formatChips,
    'list',
    4,
  );
  const bSyn = formatSynonyms(bGuard.customSynonyms);
  const aSyn = formatSynonyms(aGuard.customSynonyms);
  pushEntry(
    entries,
    'Đặt món QR',
    'Từ đồng nghĩa kiểm soát ghi chú',
    bSyn,
    aSyn,
    'list',
    bSyn.split('\n').length > 3 || aSyn.split('\n').length > 3,
  );

  diffScalarFields(entries, 'Thẻ QR in sẵn', asRec(before.qrCard), asRec(after.qrCard), [
    { key: 'tableHeadline', label: 'Tiêu đề thẻ QR tại bàn', format: (v) => asStr(v) },
    { key: 'tableSubtitle', label: 'Phụ đề thẻ QR tại bàn', format: (v) => asStr(v) },
    { key: 'takeawayTitle', label: 'Nhãn thẻ QR Mang về', format: (v) => asStr(v) },
    { key: 'takeawayHeadline', label: 'Tiêu đề thẻ QR Mang về', format: (v) => asStr(v) },
    { key: 'takeawaySubtitle', label: 'Phụ đề thẻ QR Mang về', format: (v) => asStr(v) },
    { key: 'footerText', label: 'Chân trang thẻ QR', format: (v) => asStr(v) },
    { key: 'accentColor', label: 'Màu nhấn thẻ QR', format: (v) => asStr(v) },
    { key: 'showLogo', label: 'Hiện logo trên thẻ QR', format: (v) => formatAuditBool(Boolean(v)), kind: 'boolean' },
    { key: 'showLinkText', label: 'Hiện đường dẫn trên thẻ QR', format: (v) => formatAuditBool(Boolean(v)), kind: 'boolean' },
  ]);

  diffScalarFields(entries, 'Thông tin hoá đơn', asRec(before.receipt), asRec(after.receipt), [
    { key: 'printName', label: 'Tên quán trên phiếu in', format: (v) => asStr(v) },
    { key: 'address', label: 'Địa chỉ trên phiếu in', format: (v) => asStr(v) },
    { key: 'phone', label: 'Số điện thoại trên phiếu in', format: (v) => asStr(v) },
    { key: 'footerNote', label: 'Lời cảm ơn cuối hoá đơn', format: (v) => asStr(v) },
    { key: 'showLogo', label: 'Hiện logo trên hoá đơn', format: (v) => formatAuditBool(Boolean(v)), kind: 'boolean' },
  ]);

  diffPrintTemplates(entries, asRec(before.printTemplates), asRec(after.printTemplates));

  diffScalarFields(entries, 'Trợ lý AI Lona', asRec(before.aiAssistant), asRec(after.aiAssistant), [
    { key: 'enabled', label: 'Bật Trợ lý AI Lona', format: (v) => formatAuditBool(Boolean(v)), kind: 'boolean' },
    { key: 'localEnabled', label: 'Xử lý nội bộ (Local AI)', format: (v) => formatAuditBool(Boolean(v)), kind: 'boolean' },
    { key: 'geminiEnabled', label: 'Trợ lý Gemini', format: (v) => formatAuditBool(Boolean(v)), kind: 'boolean' },
    { key: 'syncToTelegramBot', label: 'Đồng bộ Telegram Bot', format: (v) => formatAuditBool(Boolean(v)), kind: 'boolean' },
    { key: 'petEnabled', label: 'Hiển thị linh vật Lona', format: (v) => formatAuditBool(Boolean(v)), kind: 'boolean' },
  ]);

  if (beforeMessagesRaw !== undefined || afterMessagesRaw !== undefined) {
    diffMapsByUnion(
      entries,
      'Danh mục thông báo',
      asRec(beforeMessagesRaw),
      asRec(afterMessagesRaw),
      (key) => MESSAGE_CATALOG_BY_KEY.get(key)?.label ?? key,
      formatMessageOverride,
      'list',
      2,
    );
  }

  return entries;
}
