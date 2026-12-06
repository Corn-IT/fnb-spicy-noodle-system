import {
  extractModifierDisplayLabels,
  formatAuditMoney,
  formatAuditOrderLine,
  type AuditChangeEntry,
  type AuditChangeKind,
  type AuditContextEntry,
  type AuditModule,
  type AuditOperationType,
  type AuthPrincipal,
} from '@fnb/shared';

const MODULE_PERMISSION_KEY: Record<AuditModule, keyof AuthPrincipal['permissions']> = {
  POS: 'pos',
  DISCOUNTS: 'discounts',
  MENU: 'menu',
  INVOICES: 'invoices',
  INVENTORY: 'inventory',
  CASHFLOW: 'cashflow',
  PAYMENT_QR: 'paymentQr',
  EMPLOYEES: 'employees',
  SCHEDULES: 'schedules',
  PAYROLL: 'payroll',
  MDM: 'mdm',
  RBAC: 'rbac',
  SETTINGS: 'settings',
};

export function canViewAuditModule(
  module: AuditModule,
  user: Pick<AuthPrincipal, 'isSuperAdmin' | 'permissions'>,
): boolean {
  if (user.isSuperAdmin) return true;
  if (module === 'RBAC') return false;
  if (module === 'MENU') {
    return Boolean(user.permissions.menu?.view || user.permissions.pos?.view);
  }
  const permKey = MODULE_PERMISSION_KEY[module];
  return Boolean(user.permissions[permKey]?.view);
}

export function shouldHideAuditMetadata(
  module: AuditModule,
  user: Pick<AuthPrincipal, 'isSuperAdmin' | 'permissions'>,
): boolean {
  return module === 'EMPLOYEES' && !user.isSuperAdmin && !user.permissions.employees?.update;
}

export const ORDER_STATUS_LABELS_VI: Record<string, string> = {
  PENDING: 'Chờ duyệt QR',
  SERVING: 'Đang phục vụ',
  PAID: 'Đã thanh toán',
  MERGED: 'Đã gộp bàn',
  VOIDED: 'Đã huỷ',
};

export const TABLE_STATUS_LABELS_VI: Record<string, string> = {
  AVAILABLE: 'Bàn trống',
  PENDING: 'Chờ duyệt QR',
  OCCUPIED: 'Có khách',
  DELETED: 'Đã lưu trữ',
};

export const STATION_LABELS_VI: Record<string, string> = {
  BEP_NAU: 'Bếp Nấu',
  BEP_CHIEN: 'Bếp Chiên',
  PHA_CHE: 'Quầy Pha Chế',
  COMBO: 'Combo nhiều trạm',
};

export function formatOrderStatusVi(status?: string | null): string {
  if (!status) return 'Không rõ';
  return ORDER_STATUS_LABELS_VI[status] ?? status;
}

export function formatTableStatusVi(status?: string | null): string {
  if (!status) return 'Không rõ';
  return TABLE_STATUS_LABELS_VI[status] ?? status;
}

export function formatStationVi(station?: string | null): string {
  if (!station) return 'Chưa phân trạm';
  return STATION_LABELS_VI[station] ?? station;
}

export function toMoneyNumber(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value === 'string') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (value && typeof value === 'object' && 'toNumber' in value && typeof (value as { toNumber: unknown }).toNumber === 'function') {
    return (value as { toNumber: () => number }).toNumber();
  }
  return 0;
}

export interface AuditEntryOptions {
  group?: string;
  kind?: AuditChangeKind;
  collapsible?: boolean;
}

export function addChange(
  changes: AuditChangeEntry[],
  field: string,
  from: string,
  to: string,
  opts?: AuditEntryOptions,
): void {
  changes.push({
    field,
    from,
    to,
    ...(opts?.group ? { group: opts.group } : {}),
    ...(opts?.kind ? { kind: opts.kind } : {}),
    ...(opts?.collapsible ? { collapsible: true } : {}),
  });
}

export function diffField(
  changes: AuditChangeEntry[],
  field: string,
  from: string,
  to: string,
  opts?: AuditEntryOptions,
): void {
  if (from === to) return;
  addChange(changes, field, from, to, opts);
}

export function addCreateField(
  changes: AuditChangeEntry[],
  field: string,
  to: string,
  opts?: AuditEntryOptions & { emptyFrom?: string },
): void {
  addChange(changes, field, opts?.emptyFrom ?? 'Chưa có', to, opts);
}

export function addDeleteField(
  changes: AuditChangeEntry[],
  field: string,
  from: string,
  opts?: AuditEntryOptions & { deletedTo?: string },
): void {
  addChange(changes, field, from, opts?.deletedTo ?? 'Đã xoá', opts);
}

export function addContext(
  context: AuditContextEntry[],
  label: string,
  value: string,
  opts?: { group?: string; kind?: 'text' | 'list' | 'money' | 'status' },
): void {
  context.push({
    label,
    value,
    ...(opts?.group ? { group: opts.group } : {}),
    ...(opts?.kind ? { kind: opts.kind } : {}),
  });
}

export interface BuildAuditMetadataOptions {
  operationType: AuditOperationType;
  subject?: string | null;
  reason?: string | null;
  changes?: AuditChangeEntry[];
  context?: AuditContextEntry[];
  extra?: Record<string, unknown>;
}

export function buildAuditMetadata(options: BuildAuditMetadataOptions): Record<string, unknown> {
  return {
    ...(options.extra ?? {}),
    schemaVersion: 2,
    operationType: options.operationType,
    ...(options.subject && options.subject.trim() ? { subject: options.subject.trim() } : {}),
    ...(options.reason && options.reason.trim() ? { reason: options.reason.trim() } : {}),
    ...(options.changes && options.changes.length > 0 ? { changes: options.changes } : {}),
    ...(options.context && options.context.length > 0 ? { context: options.context } : {}),
  };
}

export interface AuditOrderItemLike {
  productId?: number;
  quantity: number;
  unitPrice?: unknown;
  modifiersSnapshot?: unknown;
  itemNote?: string | null;
  isTakeaway?: boolean | null;
  kitchenStatus?: string | null;
  name?: string;
  product?: { name?: string | null } | null;
}

export function formatOrderItemsForAudit(
  items: readonly AuditOrderItemLike[] | null | undefined,
  options?: { includeStatus?: boolean },
): string {
  if (!items || items.length === 0) return 'Không có món';
  return items
    .map((item) => {
      const name = item.product?.name ?? item.name ?? (item.productId ? `Món #${item.productId}` : 'Món');
      const modifiers = extractModifierDisplayLabels(item.modifiersSnapshot);
      const unitPrice = item.unitPrice !== undefined && item.unitPrice !== null ? toMoneyNumber(item.unitPrice) : undefined;
      return formatAuditOrderLine({
        name,
        quantity: item.quantity,
        ...(unitPrice !== undefined ? { unitPrice } : {}),
        ...(modifiers.length > 0 ? { modifiers } : {}),
        ...(item.itemNote ? { note: item.itemNote } : {}),
        ...(item.isTakeaway ? { isTakeaway: true } : {}),
        ...(options?.includeStatus && item.kitchenStatus ? { kitchenStatus: item.kitchenStatus } : {}),
      });
    })
    .join('\n');
}

export function formatMoneyForAudit(value: unknown): string {
  return formatAuditMoney(toMoneyNumber(value));
}
