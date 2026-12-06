import {
  diffStoreSettings,
  formatAuditMoney,
  type AuditChangeEntry,
  type AuditChangeKind,
  type AuditContextEntry,
  type AuditLogItem,
  type AuditOperationType,
} from '@fnb/shared';

export interface AuditChangeGroup {
  group: string;
  entries: AuditChangeEntry[];
}

export interface AuditContextGroup {
  group: string;
  entries: AuditContextEntry[];
}

export interface ParsedAuditDetail {
  schemaVersion: 1 | 2;
  operationType: AuditOperationType;
  operationLabel: string;
  subject: string | null;
  reason: string | null;
  groupedChanges: AuditChangeGroup[];
  contextGroups: AuditContextGroup[];
  hasChanges: boolean;
  hasContext: boolean;
  isLegacyPartial: boolean;
  privacyRestricted: boolean;
}

export interface ParseAuditDetailOptions {
  canViewEmployeeDetail?: boolean;
}

const OPERATION_LABELS_VI: Record<AuditOperationType, string> = {
  CREATE: 'Tạo mới',
  UPDATE: 'Cập nhật',
  STATE_CHANGE: 'Chuyển trạng thái',
  DELETE: 'Xoá / Huỷ',
  EVENT: 'Sự kiện',
};

const VALID_CHANGE_KINDS = new Set<AuditChangeKind>(['text', 'money', 'boolean', 'status', 'list']);
const VALID_CONTEXT_KINDS = new Set<'text' | 'list' | 'money' | 'status'>(['text', 'list', 'money', 'status']);

const PAYMENT_METHOD_LABELS: Record<string, string> = {
  CASH: 'Tiền mặt',
  TRANSFER: 'Chuyển khoản QR',
  SPLIT: 'Tiền mặt + Chuyển khoản',
};

const ORDER_STATUS_LABELS: Record<string, string> = {
  PENDING: 'Chờ duyệt QR',
  SERVING: 'Đang phục vụ',
  PAID: 'Đã thanh toán',
  MERGED: 'Đã gộp bàn',
  VOIDED: 'Đã huỷ',
};

const SHIFT_LABELS: Record<string, string> = {
  FULL_TIME: 'Full-time',
  PART_TIME: 'Part-time',
  CA_SANG: 'Ca sáng',
  CA_CHIEU: 'Ca chiều',
  CA_TOI: 'Ca tối',
  CA_NGAY: 'Ca ngày',
};

const ASSET_KIND_LABELS: Record<string, string> = {
  LOGO: 'Logo chính',
  QR_LOGO: 'Logo thẻ QR',
  FAVICON: 'Favicon trình duyệt',
  QR_WALLPAPER: 'Hình nền thẻ QR',
};

type LegacyScalarFormat =
  | 'takeaway'
  | 'paymentMethod'
  | 'money'
  | 'shiftType'
  | 'assetKind'
  | 'assetSize'
  | 'count'
  | 'orderStatus'
  | 'loginFactor';

const LOGIN_FACTOR_LABELS: Record<string, string> = {
  RECOVERY_CODE: 'Mã khôi phục 2FA',
  TOTP: 'Mật khẩu + Mã 2FA',
  PASSWORD: 'Mật khẩu',
};

const LEGACY_SCALAR_LABELS: ReadonlyArray<{
  key: string;
  label: string;
  group: string;
  kind?: 'text' | 'money' | 'status';
  formatType?: LegacyScalarFormat;
  unit?: string;
}> = [
  { key: 'orderCode', label: 'Mã đơn / Hoá đơn', group: 'Thông tin đối tượng' },
  { key: 'tableLabel', label: 'Vị trí bàn', group: 'Thông tin đối tượng' },
  { key: 'takeawayNumber', label: 'Số Mang về', group: 'Thông tin đối tượng', formatType: 'takeaway' },
  { key: 'fromTableLabel', label: 'Bàn nguồn', group: 'Vị trí bàn' },
  { key: 'toTableLabel', label: 'Bàn đích', group: 'Vị trí bàn' },
  { key: 'productName', label: 'Món ăn', group: 'Thông tin đối tượng' },
  { key: 'categoryLabel', label: 'Danh mục', group: 'Thông tin đối tượng' },
  { key: 'recordName', label: 'Tên bản ghi', group: 'Thông tin đối tượng' },
  { key: 'itemName', label: 'Mặt hàng', group: 'Thông tin đối tượng' },
  { key: 'code', label: 'Mã giảm giá', group: 'Thông tin đối tượng' },
  { key: 'name', label: 'Tên chương trình', group: 'Thông tin đối tượng' },
  { key: 'label', label: 'Tên hiển thị', group: 'Thông tin đối tượng' },
  { key: 'employeeName', label: 'Nhân sự', group: 'Thông tin nhân sự' },
  { key: 'targetUsername', label: 'Tài khoản mục tiêu', group: 'Thông tin tài khoản' },
  { key: 'previousPaymentMethod', label: 'PTTT trước đó', group: 'Thanh toán', formatType: 'paymentMethod' },
  { key: 'requestedPaymentMethod', label: 'PTTT yêu cầu đổi', group: 'Thanh toán', formatType: 'paymentMethod' },
  { key: 'paymentMethod', label: 'Phương thức thanh toán', group: 'Thanh toán', formatType: 'paymentMethod' },
  { key: 'paymentSourceLabel', label: 'Nguồn tiền', group: 'Thanh toán' },
  { key: 'subtotalAmount', label: 'Tạm tính món', group: 'Số tiền & Chi phí', kind: 'money', formatType: 'money' },
  { key: 'discountAmount', label: 'Số tiền giảm giá', group: 'Số tiền & Chi phí', kind: 'money', formatType: 'money' },
  { key: 'totalAmount', label: 'Tổng tiền thanh toán', group: 'Số tiền & Chi phí', kind: 'money', formatType: 'money' },
  { key: 'cashAmount', label: 'Tiền mặt', group: 'Số tiền & Chi phí', kind: 'money', formatType: 'money' },
  { key: 'transferAmount', label: 'Chuyển khoản', group: 'Số tiền & Chi phí', kind: 'money', formatType: 'money' },
  { key: 'totalCost', label: 'Tổng chi phí nhập', group: 'Số tiền & Chi phí', kind: 'money', formatType: 'money' },
  { key: 'actualCountedCash', label: 'Tiền thực đếm', group: 'Đối soát kết ca', kind: 'money', formatType: 'money' },
  { key: 'discrepancyAmount', label: 'Chênh lệch két', group: 'Đối soát kết ca', kind: 'money', formatType: 'money' },
  { key: 'compensationAmount', label: 'Số tiền bù', group: 'Đối soát kết ca', kind: 'money', formatType: 'money' },
  { key: 'openingBudget', label: 'Ngân sách đầu ngày', group: 'Đối soát kết ca', kind: 'money', formatType: 'money' },
  { key: 'settlementDate', label: 'Ngày kết ca', group: 'Đối soát kết ca' },
  { key: 'weekStartDate', label: 'Tuần áp dụng', group: 'Lịch làm việc' },
  { key: 'sourceWeekStartDate', label: 'Tuần nguồn', group: 'Lịch làm việc' },
  { key: 'targetWeekStartDate', label: 'Tuần đích', group: 'Lịch làm việc' },
  { key: 'savedCells', label: 'Số ô ca đã lưu', group: 'Lịch làm việc', formatType: 'count', unit: 'ô ca' },
  { key: 'copiedCells', label: 'Số ô ca đã sao chép', group: 'Lịch làm việc', formatType: 'count', unit: 'ô ca' },
  { key: 'fromDate', label: 'Từ ngày', group: 'Kỳ tính lương' },
  { key: 'toDate', label: 'Đến ngày', group: 'Kỳ tính lương' },
  { key: 'shiftType', label: 'Hình thức ca', group: 'Cấu hình lương', formatType: 'shiftType' },
  { key: 'bonusOrAdjustment', label: 'Thưởng / Điều chỉnh', group: 'Cấu hình lương', kind: 'money', formatType: 'money' },
  { key: 'bankCode', label: 'Mã ngân hàng', group: 'Tài khoản nhận chuyển khoản' },
  { key: 'accountNo', label: 'Số tài khoản', group: 'Tài khoản nhận chuyển khoản' },
  { key: 'decisionLabel', label: 'Kết quả phê duyệt', group: 'Phê duyệt', kind: 'status' },
  { key: 'kind', label: 'Loại tài nguyên', group: 'Tài nguyên cửa hàng', formatType: 'assetKind' },
  { key: 'mime', label: 'Định dạng ảnh', group: 'Tài nguyên cửa hàng' },
  { key: 'byteSize', label: 'Kích thước tệp', group: 'Tài nguyên cửa hàng', formatType: 'assetSize' },
  { key: 'createdCount', label: 'Món thêm mới', group: 'Kết quả nhập Excel', formatType: 'count', unit: 'món' },
  { key: 'updatedCount', label: 'Món cập nhật', group: 'Kết quả nhập Excel', formatType: 'count', unit: 'món' },
  { key: 'deletedCount', label: 'Món xoá / ẩn', group: 'Kết quả nhập Excel', formatType: 'count', unit: 'món' },
  { key: 'itemCount', label: 'Số lượng mặt hàng', group: 'Chi tiết thao tác', formatType: 'count', unit: 'dòng' },
  { key: 'printedItemsCount', label: 'Số món báo bếp', group: 'Chi tiết thao tác', formatType: 'count', unit: 'món' },
  { key: 'previousStatus', label: 'Trạng thái trước', group: 'Trạng thái', kind: 'status', formatType: 'orderStatus' },
  { key: 'loginFactor', label: 'Phương thức xác thực', group: 'Bảo mật phiên', formatType: 'loginFactor' },
  { key: 'previousDevice', label: 'Thiết bị phiên trước', group: 'Bảo mật phiên' },
  { key: 'previousIp', label: 'IP phiên trước', group: 'Bảo mật phiên' },
  { key: 'revokedDevice', label: 'Thiết bị bị thu hồi', group: 'Bảo mật phiên' },
  { key: 'revokedIp', label: 'IP bị thu hồi', group: 'Bảo mật phiên' },
  { key: 'failureReason', label: 'Lý do thất bại', group: 'Bảo mật phiên' },
];

function formatLegacyScalarValue(
  formatType: LegacyScalarFormat | undefined,
  unit: string | undefined,
  val: unknown,
): string | null {
  switch (formatType) {
    case 'takeaway':
      return typeof val === 'number' || typeof val === 'string' ? `Mang về #${val}` : null;
    case 'paymentMethod':
      return typeof val === 'string' ? (PAYMENT_METHOD_LABELS[val] ?? val) : null;
    case 'money':
      return formatMoneyValue(val);
    case 'shiftType':
      return typeof val === 'string' ? (SHIFT_LABELS[val] ?? val) : null;
    case 'assetKind':
      return typeof val === 'string' ? (ASSET_KIND_LABELS[val] ?? val) : null;
    case 'assetSize':
      return typeof val === 'number' && Number.isFinite(val) ? `${Math.max(1, Math.round(val / 1024))} KB` : null;
    case 'count':
      return typeof val === 'number' && Number.isFinite(val) ? `${val} ${unit ?? ''}`.trim() : null;
    case 'orderStatus':
      return typeof val === 'string' ? (ORDER_STATUS_LABELS[val] ?? val) : null;
    case 'loginFactor':
      return typeof val === 'string' ? (LOGIN_FACTOR_LABELS[val] ?? null) : null;
    default:
      return typeof val === 'string' ? val.trim() : String(val);
  }
}

function formatMoneyValue(v: unknown): string | null {
  if (typeof v === 'number' && Number.isFinite(v)) return formatAuditMoney(v);
  if (typeof v === 'string' && v.trim() && Number.isFinite(Number(v))) return formatAuditMoney(Number(v));
  return null;
}

function asObject(val: unknown): Record<string, unknown> {
  return val && typeof val === 'object' && !Array.isArray(val) ? (val as Record<string, unknown>) : {};
}

function inferOperationType(item: AuditLogItem, meta: Record<string, unknown>): AuditOperationType {
  const raw = meta.operationType;
  if (raw === 'CREATE' || raw === 'UPDATE' || raw === 'STATE_CHANGE' || raw === 'DELETE' || raw === 'EVENT') {
    return raw;
  }
  const action = item.action.toLowerCase();
  if (/(thêm|tạo mới|tạo |chốt ca)/.test(action)) return 'CREATE';
  if (/(xoá|xóa|huỷ|hủy)/.test(action)) return 'DELETE';
  if (/(thanh toán|chuyển bàn|gộp bàn|tách|mở khoá|khôi phục|ngưng|khoá|tạm|duyệt|từ chối|chiếm phiên|đặt lại mật khẩu|thu hồi phiên)/.test(action)) {
    return 'STATE_CHANGE';
  }
  if (/(in lại|mở két|đăng nhập|đăng xuất|làm mới phiên|tự động xoay|vượt hạn mức|xác thực lại)/.test(action)) {
    return 'EVENT';
  }
  return 'UPDATE';
}

function normalizeChangeEntries(raw: unknown): AuditChangeEntry[] {
  if (!Array.isArray(raw)) return [];
  const list: AuditChangeEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const field = typeof obj.field === 'string' ? obj.field.trim() : '';
    if (!field) continue;
    const from = typeof obj.from === 'string' ? obj.from.trim() : obj.from != null ? String(obj.from) : '';
    const to = typeof obj.to === 'string' ? obj.to.trim() : obj.to != null ? String(obj.to) : '';
    const group = typeof obj.group === 'string' && obj.group.trim() ? obj.group.trim() : undefined;
    const kind =
      typeof obj.kind === 'string' && VALID_CHANGE_KINDS.has(obj.kind as AuditChangeKind)
        ? (obj.kind as AuditChangeKind)
        : undefined;
    const collapsible = obj.collapsible === true;
    list.push({
      field,
      from,
      to,
      ...(group ? { group } : {}),
      ...(kind ? { kind } : {}),
      ...(collapsible ? { collapsible: true } : {}),
    });
  }
  return list;
}

function normalizeContextEntries(raw: unknown): AuditContextEntry[] {
  if (!Array.isArray(raw)) return [];
  const list: AuditContextEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const label = typeof obj.label === 'string' ? obj.label.trim() : '';
    const value = typeof obj.value === 'string' ? obj.value.trim() : obj.value != null ? String(obj.value) : '';
    if (!label || !value) continue;
    const group = typeof obj.group === 'string' && obj.group.trim() ? obj.group.trim() : undefined;
    const kind =
      typeof obj.kind === 'string' && VALID_CONTEXT_KINDS.has(obj.kind as 'text' | 'list' | 'money' | 'status')
        ? (obj.kind as 'text' | 'list' | 'money' | 'status')
        : undefined;
    list.push({
      label,
      value,
      ...(group ? { group } : {}),
      ...(kind ? { kind } : {}),
    });
  }
  return list;
}

function groupBySection<T extends { group?: string }>(items: T[], defaultGroup: string): Array<{ group: string; entries: T[] }> {
  const map = new Map<string, T[]>();
  for (const entry of items) {
    const key = entry.group?.trim() || defaultGroup;
    const bucket = map.get(key);
    if (bucket) {
      bucket.push(entry);
    } else {
      map.set(key, [entry]);
    }
  }
  return Array.from(map.entries()).map(([group, entries]) => ({ group, entries }));
}

function resolveLegacySubject(item: AuditLogItem, meta: Record<string, unknown>): string | null {
  if (typeof meta.subject === 'string' && meta.subject.trim()) return meta.subject.trim();
  const orderCode = typeof meta.orderCode === 'string' ? meta.orderCode.trim() : '';
  const tableLabel = typeof meta.tableLabel === 'string' ? meta.tableLabel.trim() : '';
  if (orderCode && tableLabel) return `${orderCode} · ${tableLabel}`;
  if (orderCode) return orderCode;
  for (const key of ['productName', 'employeeName', 'targetUsername', 'itemName', 'recordName', 'label']) {
    const v = meta[key];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  if (typeof meta.code === 'string' && meta.code.trim()) {
    const n = typeof meta.name === 'string' && meta.name.trim() ? ` · ${meta.name.trim()}` : '';
    return `${meta.code.trim()}${n}`;
  }
  if (typeof meta.settlementDate === 'string' && meta.settlementDate.trim()) {
    return `Kết ca ${meta.settlementDate.trim()}`;
  }
  if (typeof meta.weekStartDate === 'string' && meta.weekStartDate.trim()) {
    return `Tuần ${meta.weekStartDate.trim()}`;
  }
  if (item.module === 'SETTINGS' && typeof asObject(meta.after).storeName === 'string') {
    return String(asObject(meta.after).storeName);
  }
  return null;
}

function extractLegacyContextRows(meta: Record<string, unknown>): AuditContextEntry[] {
  const rows: AuditContextEntry[] = [];
  for (const spec of LEGACY_SCALAR_LABELS) {
    const val = meta[spec.key];
    if (val === undefined || val === null || val === '') continue;
    const formatted = formatLegacyScalarValue(spec.formatType, spec.unit, val);
    if (!formatted) continue;
    rows.push({
      label: spec.label,
      value: formatted,
      group: spec.group,
      ...(spec.kind ? { kind: spec.kind } : {}),
    });
  }
  if (Array.isArray(meta.unavailableToppings) && meta.unavailableToppings.length > 0) {
    rows.push({
      label: 'Topping tạm hết',
      value: meta.unavailableToppings.map((v) => String(v)).join(', '),
      group: 'Thực đơn',
      kind: 'list',
    });
  }
  if (Array.isArray(meta.changedMessageKeys) && meta.changedMessageKeys.length > 0) {
    rows.push({
      label: 'Thông báo tuỳ chỉnh đã đổi',
      value: `${meta.changedMessageKeys.length} khoá nội dung`,
      group: 'Nội dung hệ thống',
    });
  }
  return rows;
}

export function parseAuditDetail(
  item: AuditLogItem,
  options: ParseAuditDetailOptions = {},
): ParsedAuditDetail {
  const meta = asObject(item.metadata);
  const schemaVersion: 1 | 2 = meta.schemaVersion === 2 ? 2 : 1;
  const operationType = inferOperationType(item, meta);
  const operationLabel = OPERATION_LABELS_VI[operationType];
  const rawReason =
    (typeof meta.reason === 'string' && meta.reason.trim()) ||
    (typeof meta.voidReason === 'string' && meta.voidReason.trim()) ||
    (typeof meta.note === 'string' && meta.note.trim()) ||
    null;

  let changes = normalizeChangeEntries(meta.changes);
  const contextRows = normalizeContextEntries(meta.context);

  // Legacy SETTINGS records before v2 stored `{ before, after }` without `changes`
  if (schemaVersion !== 2 && item.module === 'SETTINGS' && changes.length === 0 && meta.before && meta.after) {
    changes = diffStoreSettings(
      asObject(meta.before),
      asObject(meta.after),
      asObject(meta.beforeMessages) as Record<string, never>,
      asObject(meta.afterMessages) as Record<string, never>,
    );
  }

  // Legacy SETTINGS upload/delete asset fallback
  if (schemaVersion !== 2 && item.module === 'SETTINGS' && changes.length === 0 && typeof meta.kind === 'string') {
    const label = ASSET_KIND_LABELS[meta.kind] ?? meta.kind;
    if (item.action.toLowerCase().includes('xoá') || item.action.toLowerCase().includes('xóa')) {
      changes = [{ field: label, from: 'Ảnh tuỳ chỉnh', to: 'Đã xoá (dùng mặc định)', group: 'Hình ảnh & Tài nguyên' }];
    } else if (typeof meta.mime === 'string') {
      const kb = typeof meta.byteSize === 'number' ? `${Math.max(1, Math.round(meta.byteSize / 1024))} KB` : '';
      changes = [
        {
          field: label,
          from: 'Ảnh trước đó',
          to: [meta.mime, kb].filter(Boolean).join(' · '),
          group: 'Hình ảnh & Tài nguyên',
        },
      ];
    }
  }

  // Legacy INVOICES PTTT edit records stored flat fromPaymentMethodLabel / toPaymentMethodLabel
  if (
    schemaVersion !== 2 &&
    changes.length === 0 &&
    typeof meta.fromPaymentMethodLabel === 'string' &&
    typeof meta.toPaymentMethodLabel === 'string'
  ) {
    changes = [
      {
        field: 'Phương thức thanh toán',
        from: meta.fromPaymentMethodLabel,
        to: meta.toPaymentMethodLabel,
        group: 'Thanh toán',
      },
    ];
  }

  const effectiveContext =
    contextRows.length > 0
      ? contextRows
      : schemaVersion === 2
        ? []
        : extractLegacyContextRows(meta);

  const hasMetadataKeys = Object.keys(meta).length > 0;
  const privacyRestricted =
    item.module === 'EMPLOYEES' &&
    options.canViewEmployeeDetail === false &&
    !hasMetadataKeys;

  const subject = privacyRestricted ? null : resolveLegacySubject(item, meta);
  const groupedChanges = groupBySection(changes, 'Chi tiết thay đổi');
  const contextGroups = groupBySection(effectiveContext, 'Thông tin chi tiết');
  const hasChanges = changes.length > 0;
  const hasContext = effectiveContext.length > 0;
  const isLegacyPartial =
    !privacyRestricted &&
    schemaVersion !== 2 &&
    !hasChanges &&
    operationType !== 'EVENT';

  const isMachineReasonCode = typeof rawReason === 'string' && /^[A-Z0-9]+(?:_[A-Z0-9]+)+$/.test(rawReason);
  const hasTranslatedReasonInContext = effectiveContext.some(
    (entry) => entry.label === 'Lý do / Chi tiết' || entry.label === 'Lý do thất bại',
  );
  const reason = privacyRestricted || (isMachineReasonCode && hasTranslatedReasonInContext) ? null : rawReason;

  return {
    schemaVersion,
    operationType,
    operationLabel,
    subject,
    reason,
    groupedChanges,
    contextGroups,
    hasChanges,
    hasContext,
    isLegacyPartial,
    privacyRestricted,
  };
}
