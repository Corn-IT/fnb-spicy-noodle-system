import { type AuditLogItem, type AuditModule } from '@fnb/shared';

interface AuditChangeEntry {
  field: string;
  from: string;
  to: string;
}

export function resolveActionBadgeClass(action: string): string {
  const normalized = action.toLowerCase();
  if (
    normalized.includes('xoá') ||
    normalized.includes('huỷ') ||
    normalized.includes('từ chối') ||
    normalized.includes('ngưng') ||
    normalized.includes('khoá / mở') ||
    normalized.includes('thu hồi phiên') ||
    normalized.includes('chiếm phiên') ||
    normalized.includes('thất bại')
  ) {
    return 'border-red-500/40 bg-red-500/10 text-red-500 dark:text-red-400';
  }
  if (
    normalized.includes('duyệt') ||
    normalized.includes('thanh toán') ||
    normalized.includes('tạo') ||
    normalized.includes('thêm') ||
    normalized.includes('khôi phục') ||
    normalized === 'đăng nhập'
  ) {
    return 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400';
  }
  if (normalized.includes('bù') || normalized.includes('tách') || normalized.includes('chuyển') || normalized.includes('gộp') || normalized.includes('đổi') || normalized.includes('gửi duyệt')) {
    return 'border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400';
  }
  if (normalized.includes('chốt') || normalized.includes('in lại')) {
    return 'border-indigo-500/40 bg-indigo-500/10 text-indigo-600 dark:text-indigo-400';
  }
  return 'border-sky-500/40 bg-sky-500/10 text-sky-600 dark:text-sky-400';
}

const tagFields: Record<AuditModule, readonly [string, string][]> = {
  POS: [['orderCode', 'Mã đơn'], ['tableLabel', 'Vị trí'], ['paymentMethodLabel', 'PTTT'], ['discountCode', 'Mã KM'], ['reason', 'Lý do']],
  DISCOUNTS: [['code', 'Mã'], ['name', 'Tên']],
  MENU: [['productName', 'Món'], ['stationLabel', 'Bếp'], ['categoryLabel', 'Loại']],
  INVOICES: [['orderCode', 'Hoá đơn'], ['decisionLabel', 'Kết quả'], ['reason', 'Lý do']],
  INVENTORY: [['itemName', 'Mặt hàng'], ['paymentSourceLabel', 'Nguồn tiền']],
  CASHFLOW: [['settlementDate', 'Ngày'], ['note', 'Ghi chú']],
  EMPLOYEES: [['employeeName', 'Nhân sự']],
  SCHEDULES: [['weekStartDate', 'Tuần'], ['targetWeekStartDate', 'Tuần đích']],
  PAYROLL: [], MDM: [['categoryLabel', 'Danh mục'], ['recordName', 'Tên']],
  RBAC: [['targetUsername', 'Tài khoản']], PAYMENT_QR: [], SETTINGS: [],
};

export function getModuleMetaTags(module: AuditModule, metadata: Record<string, unknown>): string[] {
  const str = (key: string): string => typeof metadata[key] === 'string' ? metadata[key].trim() : '';
  const tags = tagFields[module].flatMap(([key, label]) => str(key) ? [`${label}: ${str(key)}`] : []);
  if (module === 'POS' && str('fromLabel') && str('toLabel')) tags.push(`${str('fromLabel')} → ${str('toLabel')}`);
  if (module === 'INVOICES' && str('fromPaymentMethodLabel') && str('toPaymentMethodLabel')) tags.push(`PTTT: ${str('fromPaymentMethodLabel')} → ${str('toPaymentMethodLabel')}`);
  if (module === 'MENU') {
    if (!str('productName') && str('recordName')) tags.push(`Tên: ${str('recordName')}`);
    if (Array.isArray(metadata.unavailableToppings)) {
      const toppings = metadata.unavailableToppings.filter((value): value is string => typeof value === 'string' && Boolean(value.trim()));
      if (toppings.length) tags.push(`Tạm hết: ${toppings.join(', ')}`);
    }
  }
  if (module === 'RBAC') {
    if (str('failureReason') === 'INVALID_PASSWORD') tags.push('Lý do: Sai mật khẩu');
    if (str('failureReason') === 'ACCOUNT_DISABLED') tags.push('Lý do: Tài khoản bị khoá');
  }
  return tags;
}

export function getAuditChanges(metadata: Record<string, unknown>): AuditChangeEntry[] {
  const raw = metadata.changes;
  if (!Array.isArray(raw)) return [];
  const entries: AuditChangeEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const field = typeof obj.field === 'string' ? obj.field.trim() : '';
    if (!field) continue;
    const from = typeof obj.from === 'string' ? obj.from.trim() : obj.from != null ? String(obj.from) : '';
    const to = typeof obj.to === 'string' ? obj.to.trim() : obj.to != null ? String(obj.to) : '';
    entries.push({ field, from, to });
  }
  return entries;
}

export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(date);
}


const identityKeys: Record<AuditModule, readonly [string, string][]> = {
  POS: [['orderCode', 'Mã đơn'], ['tableLabel', 'Vị trí'], ['label', 'Nhãn'], ['subject', 'Đối tượng']],
  DISCOUNTS: [['code', 'Mã'], ['name', 'Tên'], ['subject', 'Đối tượng']],
  MENU: [['productName', 'Món'], ['recordName', 'Tên'], ['subject', 'Đối tượng']],
  INVOICES: [['orderCode', 'Hoá đơn'], ['tableLabel', 'Vị trí'], ['subject', 'Đối tượng']],
  INVENTORY: [['itemName', 'Mặt hàng'], ['subject', 'Đối tượng']],
  CASHFLOW: [['settlementDate', 'Ngày'], ['subject', 'Đối tượng']],
  EMPLOYEES: [['employeeName', 'Nhân sự'], ['subject', 'Đối tượng']],
  SCHEDULES: [['targetWeekStartDate', 'Tuần đích'], ['weekStartDate', 'Tuần'], ['subject', 'Đối tượng']],
  PAYROLL: [['employeeName', 'Nhân sự'], ['subject', 'Đối tượng']],
  MDM: [['recordName', 'Tên'], ['subject', 'Đối tượng']],
  RBAC: [['targetUsername', 'Tài khoản'], ['subject', 'Đối tượng']],
  PAYMENT_QR: [['label', 'Mã QR'], ['subject', 'Đối tượng']],
  SETTINGS: [['assetLabel', 'Tài nguyên'], ['subject', 'Đối tượng']],
};

export function getAuditIdentity(module: AuditModule, metadata: Record<string, unknown>): string | null {
  for (const [key, label] of identityKeys[module]) {
    const value = metadata[key];
    if (typeof value === 'string' && value.trim()) return `${label}: ${value.trim()}`;
  }
  return null;
}

export function getAuditChangeCount(metadata: Record<string, unknown>): number {
  return getAuditChanges(metadata).length;
}

export function formatCompactAuditSummary(item: AuditLogItem): string {
  const changes = getAuditChanges(item.metadata);
  const fields = [...new Set(changes.map((change) => change.field))];
  if (!/^(cập nhật|chỉnh sửa|sửa|lưu|cấu hình)(?:\s|$)/i.test(item.action) || fields.length === 0) return item.action;
  if (item.module === 'MENU' && item.action === 'Cập nhật món ăn' && fields.length === 1 && fields[0] === 'Tên món') return 'Cập nhật tên món ăn';
  return `${item.action} · ${fields.length === 1 ? fields[0] : `${fields.length} trường`}`;
}
