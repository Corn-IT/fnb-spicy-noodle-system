import {
  ConflictException,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  ErrorCodes,
  KitchenStationSchema,
  MAX_MODIFIER_QUANTITY,
  OrderDetailResponseSchema,
  PosOrderCreationResponseSchema,
  analyzeQrItemNote,
  analyzeQrTakeawayNote,
  extractKitchenModifierDetails,
  extractModifierDisplayLabels,
  extractModifierSelections,
  extractPricedModifierLabels,
  filterAllowedSubstituteModifiers,
  formatTakeawayShortCode,
  isStandaloneAddonMenuProduct,
  isSubstituteTargetAllowed,
  normalizeModifierQuantity,
  parseAllowedSubstituteNamesFromJson,
  type CreateOrderItemInput,
  type KitchenStation,
  type QrNoteGuardProductLike,
  type QrNoteGuardSettings,
} from '@fnb/shared';
import type { ZodType } from 'zod';
import { AuditLogService } from '../../../common/audit/audit-log.service';
import { getRequestContext } from '../../../common/context/request-context';
import { PrismaService } from '../../../common/prisma/prisma.service';
import {
  formatOrderTakeawayLabel,
  normalizeTakeawayLabelFormat,
} from '../../../common/utils/takeaway-format.util';
import { PosSocketGateway } from '../../../gateways/pos-socket.gateway';
import { DiscountsService } from '../../discounts/discounts.service';
import { PaymentQrService } from '../../payment-qr/payment-qr.service';
import {
  computeTotalsFromRows,
  extractDiscountSnapshot,
  hasDiscountedSplit,
} from '../order-totals.helper';
import { WebPushService } from '../web-push.service';

export type PricingModifier = {
  id: number;
  name: string;
  extraPrice: Prisma.Decimal;
  isDefaultChecked?: boolean;
  isAvailable?: boolean;
  defaultSubstituteName?: string | null;
  allowedSubstituteNames?: Prisma.JsonValue | null;
};

export type PricingGroup = {
  id: number;
  name: string;
  isRequired: boolean;
  maxSelect: number;
  isAutoSelect?: boolean;
  allowSubstitution?: boolean;
  allowQuantity?: boolean;
  modifiers: PricingModifier[];
};

export type PricingProduct = {
  id: number;
  name: string;
  price: Prisma.Decimal;
  station: string;
  isAvailable: boolean;
  category?: { name: string } | null;
  modifierGroups: PricingGroup[];
};

export type ResolvedOrderItem = {
  productId: number;
  quantity: number;
  unitPrice: Prisma.Decimal;
  modifiersSnapshot: Prisma.InputJsonValue;
  itemNote: string | null;
  isTakeaway: boolean;
};

export type OrderRow = {
  id: number;
  orderCode: string;
  orderType: string;
  orderSource?: string;
  openedAt?: Date;
  tableId: number | null;
  takeawayNumber: number | null;
  takeawayLabelFormat?: string | null;
  tableSeatState?: string | null;
  tableReleasedAt?: Date | null;
  provisionalPrintedAt?: Date | null;
  status: string;
  paymentMethod?: string | null;
  paymentAccountId?: number | null;
  cashAmount?: Prisma.Decimal;
  transferAmount?: Prisma.Decimal;
  subtotalAmount?: Prisma.Decimal;
  discountAmount?: Prisma.Decimal;
  discountId?: number | null;
  discountSnapshot?: unknown;
  totalAmount: Prisma.Decimal;
  mergedIntoOrderId?: number | null;
  cashierId?: number | null;
  note?: string | null;
  voidReason?: string | null;
  createdAt?: Date;
  paidAt?: Date | null;
  takeawayPickupStatus?: string | null;
  handedOverAt?: Date | null;
  handedOverBy?: number | null;
  tableHoldStatus?: string | null;
  tableHoldReleasedAt?: Date | null;
  tableHoldReleasedBy?: number | null;
  table?: { id: number; name: string; status?: string } | null;
  items?: Array<{
    id: number;
    productId: number;
    quantity: number;
    unitPrice: Prisma.Decimal;
    modifiersSnapshot: unknown;
    itemNote: string | null;
    batchNo: number;
    itemSource?: string;
    kitchenStatus: string;
    isTakeaway?: boolean;
    createdAt?: Date;
    product: {
      id: number;
      name: string;
      categoryId?: number | null;
      station: string;
      comboParents?: Array<{ childProductId: number; quantity: number; childProduct?: { name?: string; station: string } }>;
    };
  }>;
  tableTransferLogs?: unknown;
  qrTransferGrants?: unknown;
};

export interface PosRuntimeDeps {
  prisma: PrismaService;
  gateway: PosSocketGateway;
  auditLogService?: AuditLogService;
  webPushService?: WebPushService;
  getQrService: () => PaymentQrService;
  getDiscountSvc: () => DiscountsService;
}

export async function hasDiscountedSplitOrderInTx(
  tx: Prisma.TransactionClient,
  orderId: number,
  discountSnapshot: unknown,
  orderCreatedAt?: Date | null,
): Promise<boolean> {
  if (hasDiscountedSplit(discountSnapshot)) return true;
  if (typeof (tx.order as { count?: unknown })?.count !== 'function') return false;
  const count = await tx.order.count({
    where: {
      status: 'PAID',
      ...(orderCreatedAt instanceof Date && Number.isFinite(orderCreatedAt.getTime())
        ? { paidAt: { gte: orderCreatedAt } }
        : {}),
      discountAmount: { gt: 0 },
      discountSnapshot: { path: ['splitRootOrderId'], equals: orderId },
    },
  });
  return count > 0;
}

export function mergeOrderNotes(
  targetNote: string | null | undefined,
  sourceNote: string | null | undefined,
  sourceLabel: string,
): string | null {
  const trimmedSource = sourceNote?.trim() ?? '';
  if (!trimmedSource) return targetNote ?? null;
  const line = `[Từ ${sourceLabel}]: ${trimmedSource}`;
  const trimmedTarget = targetNote?.trim() ?? '';
  if (trimmedTarget.includes(line)) return targetNote ?? null;
  return trimmedTarget ? `${trimmedTarget}\n${line}` : line;
}

export class RetryQrOrderWithActiveSession extends Error {
  constructor(
    readonly activeOrderId: number,
    readonly extraLockOrderIds: number[] = [],
  ) {
    super('Retry QR order after discovering an active table session');
  }
}

export class RetryWithLockedOrders extends Error {
  constructor(readonly extraLockOrderIds: number[]) {
    super('Retry transaction after acquiring additional order locks in canonical order');
  }
}

export interface TableLeavingResult {
  tableBecameAvailable: boolean;
  promotedOrderId: number | null;
  promotedOrderStatus: string | null;
}

export type QueuedOrderSnapshot = {
  id: number;
  orderCode: string;
  status: string;
  tableId: number | null;
  tableSeatState: string;
};

export async function findQueuedOrderForTable(
  tx: Prisma.TransactionClient,
  tableId: number,
  excludeOrderId?: number,
): Promise<QueuedOrderSnapshot | null> {
  if (typeof (tx.order as { findFirst?: unknown })?.findFirst !== 'function') {
    return null;
  }
  const found = await tx.order.findFirst({
    where: {
      tableId,
      orderType: 'DINE_IN',
      status: { in: ['PENDING', 'SERVING'] },
      tableSeatState: 'QUEUED',
      ...(excludeOrderId !== undefined ? { id: { not: excludeOrderId } } : {}),
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      orderCode: true,
      status: true,
      tableId: true,
      tableSeatState: true,
    },
  });
  return found ?? null;
}

export type HeldPaidOrderSnapshot = {
  id: number;
  orderCode: string;
  orderType: string;
  status: string;
  tableId: number | null;
  tableHoldStatus: string;
  totalAmount: Prisma.Decimal;
  paidAt: Date | null;
};

export async function findHeldPaidOrderForTable(
  tx: unknown,
  tableId: number,
  excludeOrderId?: number,
): Promise<HeldPaidOrderSnapshot | null> {
  const client = tx as { order?: { findFirst?: (args: unknown) => Promise<unknown> } } | null | undefined;
  if (typeof client?.order?.findFirst !== 'function') {
    return null;
  }
  const found = (await client.order.findFirst({
    where: {
      tableId,
      orderType: 'DINE_IN',
      status: 'PAID',
      tableHoldStatus: 'HOLDING',
      ...(excludeOrderId !== undefined ? { id: { not: excludeOrderId } } : {}),
    },
    orderBy: [{ paidAt: 'desc' }, { id: 'desc' }],
    select: {
      id: true,
      orderCode: true,
      orderType: true,
      status: true,
      tableId: true,
      tableHoldStatus: true,
      totalAmount: true,
      paidAt: true,
    },
  })) as Partial<HeldPaidOrderSnapshot> | null;
  if (
    !found ||
    typeof found.id !== 'number' ||
    found.tableHoldStatus !== 'HOLDING' ||
    found.status !== 'PAID' ||
    found.orderType === 'TAKEAWAY'
  ) {
    return null;
  }
  return found as HeldPaidOrderSnapshot;
}

export async function releaseHeldPaidOrderInTx(
  tx: Prisma.TransactionClient,
  heldOrderId: number,
  releasedBy: number | null,
  releasedAt: Date = new Date(),
): Promise<void> {
  await tx.order.update({
    where: { id: heldOrderId },
    data: {
      tableHoldStatus: 'RELEASED',
      tableHoldReleasedAt: releasedAt,
      tableHoldReleasedBy: releasedBy,
    },
  });
}

export async function ensureQueuedOrderLockedForLeave(
  tx: Prisma.TransactionClient,
  tableId: number | null,
  leavingOrder: { id: number; tableSeatState?: string | null },
  lockedOrderIds?: ReadonlySet<number>,
): Promise<void> {
  if (
    tableId === null ||
    leavingOrder.tableSeatState === 'DETACHED' ||
    leavingOrder.tableSeatState === 'QUEUED'
  ) {
    return;
  }
  const queuedOrder = await findQueuedOrderForTable(tx, tableId, leavingOrder.id);
  if (queuedOrder && lockedOrderIds && !lockedOrderIds.has(queuedOrder.id)) {
    throw new RetryWithLockedOrders([queuedOrder.id]);
  }
}

export async function releaseOrPromoteTable(
  tx: Prisma.TransactionClient,
  tableId: number,
  leavingOrder: { id: number; tableSeatState?: string | null },
  lockedOrderIds?: ReadonlySet<number>,
): Promise<TableLeavingResult> {
  if (leavingOrder.tableSeatState === 'DETACHED' || leavingOrder.tableSeatState === 'QUEUED') {
    return {
      tableBecameAvailable: false,
      promotedOrderId: null,
      promotedOrderStatus: null,
    };
  }

  const remainingHold = await findHeldPaidOrderForTable(tx, tableId, leavingOrder.id);
  if (remainingHold) {
    const { count } = await tx.diningTable.updateMany({
      where: { id: tableId, activeOrderId: leavingOrder.id },
      data: { status: 'OCCUPIED', activeOrderId: null },
    });
    if (count !== 1) {
      throw posConflict(
        ErrorCodes.POS_CONCURRENT_MODIFICATION,
        'Bàn không còn trỏ tới đơn này, vui lòng tải lại sơ đồ bàn',
      );
    }
    return {
      tableBecameAvailable: false,
      promotedOrderId: null,
      promotedOrderStatus: null,
    };
  }

  const queuedOrder = await findQueuedOrderForTable(tx, tableId, leavingOrder.id);
  if (queuedOrder) {
    if (lockedOrderIds && !lockedOrderIds.has(queuedOrder.id)) {
      throw new RetryWithLockedOrders([queuedOrder.id]);
    }
    await tx.order.update({
      where: { id: queuedOrder.id },
      data: { tableSeatState: 'SEATED', tableReleasedAt: null },
    });
    const nextTableStatus = queuedOrder.status === 'PENDING' ? 'PENDING' : 'OCCUPIED';
    const { count } = await tx.diningTable.updateMany({
      where: { id: tableId, activeOrderId: leavingOrder.id },
      data: { status: nextTableStatus, activeOrderId: queuedOrder.id },
    });
    if (count !== 1) {
      throw posConflict(
        ErrorCodes.POS_CONCURRENT_MODIFICATION,
        'Bàn không còn trỏ tới đơn này, vui lòng tải lại sơ đồ bàn',
      );
    }
    return {
      tableBecameAvailable: false,
      promotedOrderId: queuedOrder.id,
      promotedOrderStatus: queuedOrder.status,
    };
  }

  await releaseActiveOrderTable(tx, tableId, leavingOrder.id);
  return {
    tableBecameAvailable: true,
    promotedOrderId: null,
    promotedOrderStatus: null,
  };
}

export function posConflict(code: string, message: string): ConflictException {
  return new ConflictException({ code, message });
}

export function parseRequest<T>(schema: ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    throw new UnprocessableEntityException({
      code: 'VALIDATION_FAILED',
      message: 'Dữ liệu không hợp lệ',
      details: { fieldErrors: parsed.error.flatten() },
    });
  }
  return parsed.data;
}

export function toCents(amount: Prisma.Decimal | number): number {
  return new Prisma.Decimal(amount).mul(100).toDecimalPlaces(0).toNumber();
}

export function fromCents(cents: number): Prisma.Decimal {
  return new Prisma.Decimal(cents).div(100).toDecimalPlaces(2);
}

export function businessDay(now: Date): { key: string; start: Date; end: Date } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const part = (type: string) => parts.find((value) => value.type === type)?.value ?? '';
  const key = `${part('year')}${part('month')}${part('day')}`;
  const start = new Date(`${part('year')}-${part('month')}-${part('day')}T00:00:00.000+07:00`);
  return { key, start, end: new Date(start.getTime() + 24 * 60 * 60 * 1000) };
}

export function startOfCurrentVietnamBusinessDay(now: Date = new Date()): Date {
  return businessDay(now).start;
}

export async function lockOrderSequence(tx: Prisma.TransactionClient, businessDate: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`fnb-pos-order-sequence:${businessDate}`}))`;
}

export async function nextOrderCode(tx: Prisma.TransactionClient, day: { key: string; start: Date; end: Date }): Promise<string> {
  const lastOrder = await tx.order.findFirst({
    where: { orderCode: { startsWith: `HD-${day.key}-` } },
    orderBy: { orderCode: 'desc' },
    select: { orderCode: true },
  });
  const sequence = lastOrder ? Number(lastOrder.orderCode.slice(-4)) + 1 : 1;
  if (!Number.isSafeInteger(sequence) || sequence > 9999) throw new ConflictException({ message: 'Đã vượt giới hạn mã hoá đơn trong ngày' });
  return `HD-${day.key}-${String(sequence).padStart(4, '0')}`;
}

export async function lockOrders(tx: Prisma.TransactionClient, orderIds: number[]): Promise<void> {
  const ids = [...new Set(orderIds)].sort((left, right) => left - right);
  if (ids.length === 0) return;
  await tx.$queryRaw`SELECT id FROM orders WHERE id IN (${Prisma.join(ids)}) ORDER BY id ASC FOR UPDATE`;
}

export async function lockTables(tx: Prisma.TransactionClient, tableIds: number[]): Promise<void> {
  const ids = [...new Set(tableIds)].sort((left, right) => left - right);
  if (ids.length === 0) return;
  await tx.$queryRaw`SELECT id FROM dining_tables WHERE id IN (${Prisma.join(ids)}) ORDER BY id ASC FOR UPDATE`;
}

export async function lockPaymentAccountForBill(tx: Prisma.TransactionClient, id: number) {
  await tx.$queryRaw`SELECT id FROM payment_accounts WHERE id = ${id} FOR SHARE`;
  return tx.paymentAccount.findUnique({ where: { id } });
}

export async function releaseActiveOrderTable(tx: Prisma.TransactionClient, tableId: number, orderId: number): Promise<void> {
  const { count } = await tx.diningTable.updateMany({
    where: { id: tableId, activeOrderId: orderId },
    data: { status: 'AVAILABLE', activeOrderId: null },
  });
  if (count !== 1) {
    throw posConflict(ErrorCodes.POS_CONCURRENT_MODIFICATION, 'Bàn không còn trỏ tới đơn này, vui lòng tải lại sơ đồ bàn');
  }
}

export function totalForItems(items: Array<{ unitPrice: Prisma.Decimal; quantity: number }>): Prisma.Decimal {
  return items.reduce((total, item) => total.add(item.unitPrice.mul(item.quantity)), new Prisma.Decimal(0)).toDecimalPlaces(2);
}

export function modifierSelections(value: unknown): CreateOrderItemInput['modifiers'] {
  return extractModifierSelections(value);
}

export function modifierNames(value: unknown): string[] {
  return extractModifierDisplayLabels(value);
}

export function pricedModifierNames(value: unknown): string[] {
  return extractPricedModifierLabels(value);
}

export function kitchenModifierDetails(value: unknown) {
  return extractKitchenModifierDetails(value);
}

export function orderTableCode(order: { table?: { name?: string | null } | null; tableId?: number | null; orderType?: string | null; takeawayNumber?: number | null; takeawayLabelFormat?: string | null }): string {
  if (order.orderType === 'TAKEAWAY' || order.takeawayNumber) {
    return formatTakeawayShortCode(order.takeawayNumber, normalizeTakeawayLabelFormat(order.takeawayLabelFormat));
  }
  if (order.table?.name) {
    const digits = order.table.name.match(/\d+/);
    if (digits) return `B${digits[0].padStart(2, '0')}`;
    return order.table.name.replace(/\s+/g, '').toUpperCase();
  }
  if (order.tableId) {
    return `B${String(order.tableId).padStart(2, '0')}`;
  }
  return '';
}

export function createdOrderResponse(order: OrderRow, tableLabel: string | null) {
  const takeawayLabelFormat = order.orderType === 'TAKEAWAY'
    ? (normalizeTakeawayLabelFormat(order.takeawayLabelFormat) ?? 'NUMBER')
    : null;
  const label = order.orderType === 'TAKEAWAY' && order.takeawayNumber !== null
    ? formatOrderTakeawayLabel(order.takeawayNumber, takeawayLabelFormat)
    : tableLabel;
  return PosOrderCreationResponseSchema.parse({
    orderId: order.id,
    orderCode: order.orderCode,
    orderType: order.orderType,
    tableId: order.tableId,
    takeawayNumber: order.takeawayNumber,
    takeawayLabelFormat,
    tableLabel: label,
    status: order.status,
    subtotalAmount: order.subtotalAmount !== undefined ? order.subtotalAmount.toNumber() : order.totalAmount.toNumber(),
    discountAmount: order.discountAmount !== undefined ? order.discountAmount.toNumber() : 0,
    totalAmount: order.totalAmount.toNumber(),
  });
}

export function orderSummary(
  order: OrderRow,
  tableLabel: string | null,
  includePushAlertState = false,
  hasDiscountedSplitChild = false,
) {
  const takeawayLabelFormat = order.orderType === 'TAKEAWAY'
    ? (normalizeTakeawayLabelFormat(order.takeawayLabelFormat) ?? 'NUMBER')
    : null;
  const resolvedTableLabel = order.orderType === 'TAKEAWAY' && order.takeawayNumber !== null
    ? formatOrderTakeawayLabel(order.takeawayNumber, takeawayLabelFormat)
    : tableLabel;

  let hasUnprintedAddon: boolean | undefined;
  let hasUnprintedItems: boolean | undefined;
  let unprintedAddonBatchNo: number | null | undefined;
  let pendingQrSince: string | null | undefined;
  let pendingQrKind: 'NEW' | 'ADDON' | null | undefined;
  let latestQrAddon: { batchNo: number; since: string } | undefined;

  if (order.status === 'PENDING' && order.orderSource === 'QR_CODE') {
    pendingQrKind = 'NEW';
    pendingQrSince = (order.createdAt ?? new Date(0)).toISOString();
  }

  if (Array.isArray(order.items)) {
    const newItems = order.items.filter((i) => i.kitchenStatus === 'NEW');
    if (newItems.length > 0) {
      hasUnprintedItems = true;
    }
    if (order.status === 'SERVING') {
      // Chỉ kích hoạt gọi thêm khi có món NEW từ Lượt 2 trở đi (batchNo >= 2)
      const isAddon = newItems.length > 0 && newItems.some((i) => i.batchNo >= 2);
      if (isAddon) {
        hasUnprintedAddon = true;
        unprintedAddonBatchNo = Math.max(...newItems.map((i) => i.batchNo));
      }
      const qrAddonItems = newItems.filter((i) => i.batchNo >= 2 && i.itemSource === 'QR_CODE');
      if (qrAddonItems.length > 0) {
        pendingQrKind = 'ADDON';
        const earliestMs = Math.min(
          ...qrAddonItems.map((i) =>
            i.createdAt instanceof Date
              ? i.createdAt.getTime()
              : (order.createdAt?.getTime() ?? Date.now()),
          ),
        );
        pendingQrSince = new Date(earliestMs).toISOString();
        if (includePushAlertState) {
          const batchNo = Math.max(...qrAddonItems.map((item) => item.batchNo));
          const sinceMs = Math.min(...qrAddonItems.filter((item) => item.batchNo === batchNo)
            .map((item) => item.createdAt?.getTime() ?? earliestMs));
          latestQrAddon = { batchNo, since: new Date(sinceMs).toISOString() };
        }
      }
    }
  }

  return {
    orderId: order.id,
    orderCode: order.orderCode,
    orderType: order.orderType,
    tableId: order.tableId,
    tableLabel: resolvedTableLabel,
    takeawayNumber: order.takeawayNumber ?? null,
    takeawayLabelFormat,
    ...(order.tableSeatState ? { tableSeatState: order.tableSeatState } : {}),
    ...(order.tableReleasedAt !== undefined
      ? { tableReleasedAt: order.tableReleasedAt ? order.tableReleasedAt.toISOString() : null }
      : {}),
    ...(order.provisionalPrintedAt !== undefined
      ? { provisionalPrintedAt: order.provisionalPrintedAt ? order.provisionalPrintedAt.toISOString() : null }
      : {}),
    ...(order.takeawayPickupStatus === 'WAITING_PICKUP' || order.takeawayPickupStatus === 'HANDED_OVER'
      ? { takeawayPickupStatus: order.takeawayPickupStatus }
      : {}),
    ...(order.status === 'PAID' && order.paidAt ? { paidAt: order.paidAt.toISOString() } : {}),
    ...(order.handedOverAt ? { handedOverAt: order.handedOverAt.toISOString() } : {}),
    ...(hasUnprintedItems ? { hasUnprintedItems: true } : {}),
    ...(hasDiscountedSplit(order.discountSnapshot) || hasDiscountedSplitChild
      ? { hasDiscountedSplit: true }
      : {}),
    status: order.status,
    subtotalAmount: order.subtotalAmount !== undefined ? order.subtotalAmount.toNumber() : order.totalAmount.toNumber(),
    discountAmount: order.discountAmount !== undefined ? order.discountAmount.toNumber() : 0,
    totalAmount: order.totalAmount.toNumber(),
    createdAt: (order.createdAt ?? new Date(0)).toISOString(),
    ...(hasUnprintedAddon !== undefined ? { hasUnprintedAddon } : {}),
    ...(unprintedAddonBatchNo !== undefined ? { unprintedAddonBatchNo } : {}),
    ...(pendingQrSince !== undefined ? { pendingQrSince } : {}),
    ...(pendingQrKind !== undefined ? { pendingQrKind } : {}),
    ...(latestQrAddon ? { latestQrAddon } : {}),
  };
}

export function orderDetail(
  order: OrderRow,
  tableCurrentActiveOrder?: Record<string, unknown> | null,
  tableHeldPaidOrder?: { orderId: number; orderCode: string; totalAmount: number; paidAt: string } | null,
) {
  const takeawayLabelFormat = order.orderType === 'TAKEAWAY'
    ? (normalizeTakeawayLabelFormat(order.takeawayLabelFormat) ?? 'NUMBER')
    : null;
  const tableLabel = order.orderType === 'TAKEAWAY' && order.takeawayNumber !== null
    ? formatOrderTakeawayLabel(order.takeawayNumber, takeawayLabelFormat)
    : order.table?.name ?? null;
  const totals = computeTotalsFromRows(order.items ?? [], order.discountSnapshot);
  return OrderDetailResponseSchema.parse({
    orderId: order.id,
    orderCode: order.orderCode,
    orderType: order.orderType,
    orderSource: order.orderSource ?? 'POS_COUNTER',
    tableId: order.tableId,
    tableLabel,
    takeawayNumber: order.takeawayNumber ?? null,
    takeawayLabelFormat,
    ...(order.tableSeatState ? { tableSeatState: order.tableSeatState } : {}),
    ...(order.tableReleasedAt !== undefined
      ? { tableReleasedAt: order.tableReleasedAt ? order.tableReleasedAt.toISOString() : null }
      : {}),
    ...(order.provisionalPrintedAt !== undefined
      ? { provisionalPrintedAt: order.provisionalPrintedAt ? order.provisionalPrintedAt.toISOString() : null }
      : {}),
    ...(order.takeawayPickupStatus ? { takeawayPickupStatus: order.takeawayPickupStatus } : {}),
    ...(order.handedOverAt !== undefined
      ? { handedOverAt: order.handedOverAt ? order.handedOverAt.toISOString() : null }
      : {}),
    ...(order.tableHoldStatus ? { tableHoldStatus: order.tableHoldStatus } : {}),
    ...(tableCurrentActiveOrder !== undefined ? { tableCurrentActiveOrder } : {}),
    ...(tableHeldPaidOrder !== undefined ? { tableHeldPaidOrder } : {}),
    status: order.status,
    paymentMethod: order.paymentMethod ?? null,
    cashAmount: (order.cashAmount ?? new Prisma.Decimal(0)).toNumber(),
    transferAmount: (order.transferAmount ?? new Prisma.Decimal(0)).toNumber(),
    subtotalAmount: order.subtotalAmount !== undefined ? order.subtotalAmount.toNumber() : totals.subtotalAmount,
    discountAmount: order.discountAmount !== undefined ? order.discountAmount.toNumber() : totals.discountAmount,
    discountId: order.discountId ?? null,
    discountSnapshot: totals.snapshot,
    discountWarning: totals.warningCode,
    totalAmount: order.totalAmount.toNumber(),
    note: order.note ?? null,
    createdAt: (order.createdAt ?? new Date(0)).toISOString(),
    openedAt: (order.openedAt ?? order.createdAt ?? new Date(0)).toISOString(),
    paidAt: order.paidAt?.toISOString() ?? null,
    tableTransferLogs: Array.isArray(order.tableTransferLogs) ? order.tableTransferLogs : [],
    items: (order.items ?? []).map((item) => ({
      id: item.id,
      productId: item.productId,
      categoryId: item.product.categoryId ?? null,
      name: item.product.name,
      quantity: item.quantity,
      unitPrice: item.unitPrice.toNumber(),
      lineTotal: item.unitPrice.mul(item.quantity).toNumber(),
      modifiers: modifierNames(item.modifiersSnapshot),
      pricedModifiers: pricedModifierNames(item.modifiersSnapshot),
      modifierSelections: modifierSelections(item.modifiersSnapshot),
      itemNote: item.itemNote,
      batchNo: item.batchNo,
      ...(item.itemSource ? { itemSource: item.itemSource } : {}),
      kitchenStatus: item.kitchenStatus,
      ...(item.isTakeaway ? { isTakeaway: true } : {}),
    })),
  });
}

export async function cancellationSlips(
  tx: Prisma.TransactionClient,
  item: NonNullable<OrderRow['items']>[number],
  tableLabel: string,
): Promise<Array<{ station: KitchenStation; tableLabel: string; itemName: string; quantity: number }>> {
  const components = item.product.station === 'COMBO'
    ? item.product.comboParents ?? await tx.comboItem.findMany({
      where: { parentProductId: item.productId },
      include: { childProduct: { select: { name: true, station: true } } },
    })
    : [];
  if (item.product.station !== 'COMBO') {
    const parsedStation = KitchenStationSchema.safeParse(item.product.station);
    if (!parsedStation.success) throw posConflict('POS_ORDER_NOT_ACTIVE', 'Món bếp chưa được gán trạm hợp lệ');
    return [{ station: parsedStation.data, tableLabel, itemName: item.product.name, quantity: item.quantity }];
  }
  return components.flatMap((part) => {
    const parsedStation = KitchenStationSchema.safeParse(part.childProduct?.station);
    if (!parsedStation.success) return [];
    return [{
      station: parsedStation.data,
      tableLabel,
      itemName: part.childProduct?.name ?? item.product.name,
      quantity: item.quantity * part.quantity,
    }];
  });
}

const qrNoteGuardLogger = new Logger('QrNoteGuard');

export interface ResolveOrderItemsOptions {
  enforceQrNoteGuard?: QrNoteGuardSettings;
  orderLevelNote?: string;
  productNameMap?: Map<number, string>;
  clientSubmissionId?: string;
}

function toQrNoteGuardProduct(product: PricingProduct): QrNoteGuardProductLike {
  return {
    id: product.id,
    name: product.name,
    categoryName: product.category?.name ?? null,
    price: product.price.toNumber(),
    isAvailable: product.isAvailable,
    modifierGroups: product.modifierGroups.map((group) => ({
      id: group.id,
      name: group.name,
      isRequired: group.isRequired,
      maxSelect: group.maxSelect,
      isAutoSelect: group.isAutoSelect,
      allowSubstitution: group.allowSubstitution,
      allowQuantity: group.allowQuantity,
      modifiers: group.modifiers.map((mod) => ({
        id: mod.id,
        name: mod.name,
        extraPrice: mod.extraPrice.toNumber(),
        isDefaultChecked: mod.isDefaultChecked,
        isAvailable: mod.isAvailable,
      })),
    })),
  };
}

function buildGuardSelectionsFromInput(
  modifiers: CreateOrderItemInput['modifiers'],
): { selectedByGroup: Record<number, number[]>; modifierQuantityById: Record<number, number> } {
  const selectedByGroup: Record<number, number[]> = {};
  const modifierQuantityById: Record<number, number> = {};
  for (const sel of modifiers) {
    if (sel.action && sel.action !== 'SELECTED') continue;
    const list = selectedByGroup[sel.groupId] ?? [];
    list.push(sel.modifierId);
    selectedByGroup[sel.groupId] = list;
    if (sel.quantity !== undefined) {
      modifierQuantityById[sel.modifierId] = normalizeModifierQuantity(sel.quantity);
    }
  }
  return { selectedByGroup, modifierQuantityById };
}

export async function resolveOrderItems(
  tx: Prisma.TransactionClient,
  itemInputs: CreateOrderItemInput[],
  options?: ResolveOrderItemsOptions,
): Promise<ResolvedOrderItem[]> {
  const productIds = [...new Set(itemInputs.map(({ productId }) => productId))];
  const products = await tx.product.findMany({
    where: { id: { in: productIds }, isHidden: false, sortOrder: { gte: 0 } },
    include: {
      modifierGroups: {
        orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
        include: { modifiers: { orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] } },
      },
    },
  }) as PricingProduct[];
  const productsById = new Map(products.map((product) => [product.id, product]));
  if (options?.productNameMap) {
    for (const product of products) {
      options.productNameMap.set(product.id, product.name);
    }
  }
  if (products.length !== productIds.length) {
    throw new NotFoundException({ message: 'Một hoặc nhiều món không tồn tại hoặc đang tạm ẩn' });
  }

  const resolvedItems = itemInputs.map((input) => {
    const product = productsById.get(input.productId);
    if (!product) throw new NotFoundException({ message: 'Không tìm thấy sản phẩm' });
    if (product.isAvailable === false) {
      throw new UnprocessableEntityException({
        code: ErrorCodes.VALIDATION_FAILED,
        message: `Món "${product.name}" đang tạm hết`,
      });
    }
    const selectedIds = new Set<number>();
    let modifierTotal = new Prisma.Decimal(0);
    const snapshots: Array<{
      groupId: number;
      modifierId: number;
      name: string;
      extraPrice: Prisma.Decimal;
      quantity?: number;
      action?: 'SELECTED' | 'REMOVED_DEFAULT' | 'SUBSTITUTED';
      substituteModifierId?: number;
      substituteName?: string;
    }> = [];
    for (const group of product.modifierGroups) {
      const selections = input.modifiers.filter((selection) => selection.groupId === group.id);
      for (const selection of selections) {
        if (
          selection.quantity !== undefined &&
          (!Number.isInteger(selection.quantity) ||
            selection.quantity < 1 ||
            selection.quantity > MAX_MODIFIER_QUANTITY)
        ) {
          throw new UnprocessableEntityException({
            code: 'VALIDATION_FAILED',
            message: `Số lượng tuỳ chọn trong nhóm "${group.name}" không hợp lệ`,
          });
        }
      }
      const positiveSelections = selections.filter((selection) => !selection.action || selection.action === 'SELECTED');
      const positiveTotalQty = positiveSelections.reduce(
        (sum, selection) => sum + normalizeModifierQuantity(selection.quantity),
        0,
      );
      const exceptionSelections = selections.filter((selection) => selection.action === 'REMOVED_DEFAULT' || selection.action === 'SUBSTITUTED');
      const isCheckboxAutoGroup = Boolean(group.isAutoSelect || group.allowSubstitution);
      const hasAvailableModifiers = group.modifiers.some((m) => m.isAvailable !== false);
      const hasImplicitRadioDefault =
        !isCheckboxAutoGroup &&
        group.modifiers.some((m) => m.isDefaultChecked && m.isAvailable !== false);

      if (
        ((!isCheckboxAutoGroup && group.isRequired) || group.allowSubstitution) &&
        !hasAvailableModifiers
      ) {
        throw new UnprocessableEntityException({
          code: 'VALIDATION_FAILED',
          message: `Nhóm "${group.name}" hiện không còn tuỳ chọn nào khả dụng`,
        });
      }

      if (
        positiveTotalQty > group.maxSelect ||
        (!isCheckboxAutoGroup && !hasImplicitRadioDefault && group.isRequired && positiveTotalQty === 0)
      ) {
        throw new UnprocessableEntityException({ code: 'VALIDATION_FAILED', message: `Lựa chọn món bổ sung không hợp lệ: ${group.name}` });
      }

      const remainingGroupModifiers = group.modifiers.filter(
        (candidate) =>
          candidate.isAvailable !== false &&
          !exceptionSelections.some((ex) => ex.modifierId === candidate.id),
      );

      if (
        group.allowSubstitution &&
        group.modifiers.length > 0 &&
        (exceptionSelections.length >= group.modifiers.length || remainingGroupModifiers.length === 0)
      ) {
        throw new UnprocessableEntityException({
          code: 'VALIDATION_FAILED',
          message: `Phải giữ lại ít nhất 1 thành phần chính trong nhóm ${group.name}`,
        });
      }

      const isSizeGroup = /^size$/i.test(group.name.trim());

      for (const selection of selections) {
        if (selectedIds.has(selection.modifierId)) throw new UnprocessableEntityException({ code: 'VALIDATION_FAILED', message: 'Không thể chọn trùng tuỳ chọn món' });
        selectedIds.add(selection.modifierId);
        const modifier = group.modifiers.find((candidate) => candidate.id === selection.modifierId);
        if (!modifier) throw new UnprocessableEntityException({ code: 'VALIDATION_FAILED', message: `Tuỳ chọn không thuộc nhóm ${group.name}` });
        const qty = normalizeModifierQuantity(selection.quantity);

        if (selection.action !== 'REMOVED_DEFAULT' && selection.action !== 'SUBSTITUTED' && modifier.isAvailable === false) {
          throw new UnprocessableEntityException({
            code: 'VALIDATION_FAILED',
            message: `Tuỳ chọn "${modifier.name}" hiện đang tạm hết`,
          });
        }

        if (selection.action === 'REMOVED_DEFAULT') {
          if (qty > 1) {
            throw new UnprocessableEntityException({
              code: 'VALIDATION_FAILED',
              message: `Thao tác bỏ món trong nhóm "${group.name}" không hỗ trợ chọn nhiều số lượng`,
            });
          }
          snapshots.push({
            groupId: group.id,
            modifierId: modifier.id,
            name: `Không ${modifier.name}`,
            extraPrice: new Prisma.Decimal(0),
            action: 'REMOVED_DEFAULT',
          });
          continue;
        }

        if (selection.action === 'SUBSTITUTED') {
          if (qty > 1) {
            throw new UnprocessableEntityException({
              code: 'VALIDATION_FAILED',
              message: `Thao tác đổi món trong nhóm "${group.name}" không hỗ trợ chọn nhiều số lượng`,
            });
          }
          const allowedList = parseAllowedSubstituteNamesFromJson(modifier.allowedSubstituteNames);
          const allowedRemaining = filterAllowedSubstituteModifiers(
            {
              id: modifier.id,
              name: modifier.name,
              allowedSubstituteNames: allowedList,
            },
            remainingGroupModifiers,
          );

          if (allowedList !== null && allowedRemaining.length === 0) {
            throw new UnprocessableEntityException({
              code: 'VALIDATION_FAILED',
              message: `Món "${modifier.name}" không được phép đổi sang các món còn lại`,
            });
          }

          if (selection.substituteModifierId) {
            const targetMod = group.modifiers.find((m) => m.id === selection.substituteModifierId);
            if (!targetMod || targetMod.isAvailable === false) {
              throw new UnprocessableEntityException({
                code: 'VALIDATION_FAILED',
                message: 'Món thay thế hiện không khả dụng hoặc tạm hết',
              });
            }
            if (
              !isSubstituteTargetAllowed(
                { name: modifier.name, allowedSubstituteNames: allowedList },
                targetMod.name,
              )
            ) {
              throw new UnprocessableEntityException({
                code: 'VALIDATION_FAILED',
                message: `Món "${modifier.name}" không được phép đổi sang "${targetMod.name}"`,
              });
            }
          }

          const explicitSubModifier = selection.substituteModifierId
            ? allowedRemaining.find((m) => m.id === selection.substituteModifierId)
            : undefined;
          if (allowedList !== null && selection.substituteModifierId && !explicitSubModifier) {
            throw new UnprocessableEntityException({
              code: 'VALIDATION_FAILED',
              message: 'Món thay thế được chọn không hợp lệ hoặc không còn trong đơn',
            });
          }

          const requestedSubstituteName = selection.substituteName?.trim();
          if (
            allowedList !== null &&
            requestedSubstituteName &&
            !isSubstituteTargetAllowed(
              { name: modifier.name, allowedSubstituteNames: allowedList },
              requestedSubstituteName,
            )
          ) {
            throw new UnprocessableEntityException({
              code: 'VALIDATION_FAILED',
              message: `Món "${modifier.name}" không được phép đổi sang "${requestedSubstituteName}"`,
            });
          }

          const explicitNamedModifier = requestedSubstituteName
            ? allowedRemaining.find((m) => m.name.trim() === requestedSubstituteName)
            : undefined;
          if (allowedList !== null && requestedSubstituteName && !explicitNamedModifier) {
            throw new UnprocessableEntityException({
              code: 'VALIDATION_FAILED',
              message: 'Món thay thế được chọn không hợp lệ hoặc tạm hết',
            });
          }

          const trimmedDefaultSub = modifier.defaultSubstituteName?.trim();
          const defaultSubIsAvailable = Boolean(
            trimmedDefaultSub &&
              (allowedList !== null
                ? allowedRemaining.some((m) => m.name.trim() === trimmedDefaultSub)
                : !group.modifiers.some(
                    (m) => m.name === trimmedDefaultSub && m.isAvailable === false,
                  )),
          );

          const replacementName =
            allowedRemaining.length === 1
              ? allowedRemaining[0]!.name
              : (explicitSubModifier?.name ??
                  explicitNamedModifier?.name ??
                  (allowedList === null ? requestedSubstituteName : undefined) ??
                  (defaultSubIsAvailable ? trimmedDefaultSub : undefined) ??
                  allowedRemaining[0]?.name ??
                  '');

          const formattedName = replacementName
            ? `Không ${modifier.name} (Thay bằng ${replacementName})`
            : `Không ${modifier.name}`;
          snapshots.push({
            groupId: group.id,
            modifierId: modifier.id,
            name: formattedName,
            extraPrice: new Prisma.Decimal(0),
            action: 'SUBSTITUTED',
            ...(explicitSubModifier ? { substituteModifierId: explicitSubModifier.id } : {}),
            ...(replacementName ? { substituteName: replacementName } : {}),
          });
          continue;
        }

        if (!group.allowQuantity && qty > 1) {
          throw new UnprocessableEntityException({
            code: 'VALIDATION_FAILED',
            message: `Nhóm "${group.name}" không hỗ trợ chọn nhiều số lượng cho cùng một tuỳ chọn`,
          });
        }

        const effectiveExtraPrice = isCheckboxAutoGroup ? new Prisma.Decimal(0) : modifier.extraPrice;
        modifierTotal = modifierTotal.add(effectiveExtraPrice.mul(qty));
        if (!group.allowQuantity && modifier.isDefaultChecked && effectiveExtraPrice.equals(0) && !isSizeGroup && qty === 1) {
          continue;
        }
        snapshots.push({
          groupId: group.id,
          modifierId: modifier.id,
          name: modifier.name,
          extraPrice: effectiveExtraPrice,
          ...(qty > 1 ? { quantity: qty } : {}),
        });
      }

      if (isSizeGroup && positiveSelections.length === 0) {
        const defaultSizeMod = group.modifiers.find((m) => m.isDefaultChecked && m.isAvailable !== false);
        if (defaultSizeMod) {
          modifierTotal = modifierTotal.add(defaultSizeMod.extraPrice);
          snapshots.push({
            groupId: group.id,
            modifierId: defaultSizeMod.id,
            name: defaultSizeMod.name,
            extraPrice: defaultSizeMod.extraPrice,
          });
        }
      }
    }
    if (input.modifiers.some((selection) => !product.modifierGroups.some((group) => group.id === selection.groupId))) {
      throw new UnprocessableEntityException({ code: 'VALIDATION_FAILED', message: 'Nhóm tuỳ chọn không thuộc sản phẩm' });
    }
    return {
      productId: product.id,
      quantity: input.quantity,
      unitPrice: product.price.add(modifierTotal),
      modifiersSnapshot: snapshots.map((snapshot) => ({ ...snapshot, extraPrice: snapshot.extraPrice.toFixed(2) })) as unknown as Prisma.InputJsonValue,
      itemNote: input.itemNote ?? null,
      isTakeaway: Boolean(input.isTakeaway),
    };
  });

  if (options?.enforceQrNoteGuard?.enabled) {
    const guardConfig = options.enforceQrNoteGuard;
    const guardProductsById = new Map<number, QrNoteGuardProductLike>();
    const violations: Array<{
      itemIndex: number;
      modifierId: number | null;
      productName: string;
      modifierName: string;
      extraPrice: number;
    }> = [];
    const cartProducts: Array<{
      product: QrNoteGuardProductLike;
      selectedByGroup: Record<number, number[]>;
    }> = [];

    for (let itemIndex = 0; itemIndex < itemInputs.length; itemIndex++) {
      const input = itemInputs[itemIndex]!;
      const product = productsById.get(input.productId)!;
      let guardProduct = guardProductsById.get(product.id);
      if (!guardProduct) {
        guardProduct = toQrNoteGuardProduct(product);
        guardProductsById.set(product.id, guardProduct);
      }
      const { selectedByGroup, modifierQuantityById } = buildGuardSelectionsFromInput(input.modifiers);
      cartProducts.push({ product: guardProduct, selectedByGroup });

      if (input.itemNote && input.itemNote.trim()) {
        const analysis = analyzeQrItemNote({
          product: guardProduct,
          itemNote: input.itemNote,
          selectedByGroup,
          modifierQuantityById,
          config: guardConfig,
        });
        for (const issue of analysis.blockingIssues) {
          violations.push({
            itemIndex,
            modifierId: issue.modifierId > 0 ? issue.modifierId : null,
            productName: product.name,
            modifierName:
              issue.kind === 'BLOCK_AMBIGUOUS'
                ? `${issue.modifierName} (cần chọn 1 loại cụ thể)`
                : issue.modifierName,
            extraPrice: issue.extraPrice,
          });
        }
      }
    }

    if (options.orderLevelNote && options.orderLevelNote.trim() && cartProducts.length > 0) {
      let standaloneAddonProducts: QrNoteGuardProductLike[] = [];
      if (typeof tx.product?.findMany === 'function') {
        const rawCandidates = await tx.product.findMany({
          where: { isAvailable: true, price: { gt: 0 }, modifierGroups: { none: { isRequired: true } } },
          include: { category: { select: { name: true } }, modifierGroups: { include: { modifiers: true } } },
        });
        if (Array.isArray(rawCandidates)) {
          standaloneAddonProducts = (rawCandidates as PricingProduct[])
            .map(toQrNoteGuardProduct)
            .filter(isStandaloneAddonMenuProduct);
        }
      }
      const orderNoteAnalysis = analyzeQrTakeawayNote({
        note: options.orderLevelNote,
        cartProducts,
        standaloneAddonProducts,
        config: guardConfig,
      });
      for (const issue of orderNoteAnalysis.blockingIssues) {
        violations.push({
          itemIndex: -1,
          modifierId: issue.standaloneProductId ?? null,
          productName: issue.sourceProductName,
          modifierName: issue.modifierName,
          extraPrice: issue.extraPrice,
        });
      }
    }

    if (violations.length > 0) {
      const requestId = getRequestContext()?.requestId;
      qrNoteGuardLogger.warn(
        JSON.stringify({
          event: 'QR_NOTE_GUARD_REJECTED',
          code: ErrorCodes.QR_NOTE_CONTAINS_PAID_MODIFIER,
          requestId,
          violationCount: violations.length,
          products: [...new Set(violations.map((v) => v.productName))],
        }),
      );
      const summaryNames = [...new Set(violations.map((v) => v.modifierName))].slice(0, 3).join(', ');
      throw new UnprocessableEntityException({
        code: ErrorCodes.QR_NOTE_CONTAINS_PAID_MODIFIER,
        message: `Ghi chú có chứa món tính phí chưa được chọn (${summaryNames}). Vui lòng chọn trực tiếp ở mục tuỳ chọn trước khi gửi đơn.`,
        details: { items: violations },
      });
    }
  }

  return resolvedItems;
}

export async function appendOrderItems(
  tx: Prisma.TransactionClient,
  order: OrderRow,
  itemInputs: CreateOrderItemInput[],
  options?: ResolveOrderItemsOptions,
) {
  const items = await resolveOrderItems(tx, itemInputs, options);
  const aggregate = await tx.orderItem.aggregate({ where: { orderId: order.id }, _max: { batchNo: true } });
  const batchNo = (aggregate._max.batchNo ?? 0) + 1;
  const addedTotal = totalForItems(items);
  await tx.orderItem.createMany({
    data: items.map((item) => ({
      orderId: order.id,
      productId: item.productId,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      modifiersSnapshot: item.modifiersSnapshot,
      itemNote: item.itemNote,
      ...(item.isTakeaway ? { isTakeaway: true } : {}),
      ...(options?.clientSubmissionId ? { clientSubmissionId: options.clientSubmissionId } : {}),
      batchNo,
      itemSource: 'QR_CODE',
      kitchenStatus: 'NEW',
    })),
  });
  const existingSnapshot = extractDiscountSnapshot(order.discountSnapshot);
  const foundRows =
    typeof tx.orderItem?.findMany === 'function'
      ? await tx.orderItem.findMany({
          where: { orderId: order.id, kitchenStatus: { in: ['NEW', 'PRINTED'] } },
          include: { product: { select: { categoryId: true } } },
        })
      : undefined;
  if (Array.isArray(foundRows)) {
    const totals = computeTotalsFromRows(foundRows, existingSnapshot);
    await tx.order.update({
      where: { id: order.id },
      data: {
        subtotalAmount: totals.subtotalDecimal,
        discountAmount: totals.discountDecimal,
        totalAmount: totals.totalDecimal,
      },
    });
    return { batchNo, totalAmount: totals.totalAmount };
  }
  const nextSubtotal = (order.subtotalAmount ?? order.totalAmount).add(addedTotal);
  const nextTotal = order.totalAmount.add(addedTotal);
  await tx.order.update({
    where: { id: order.id },
    data: { subtotalAmount: nextSubtotal, discountAmount: new Prisma.Decimal(0), totalAmount: nextTotal },
  });
  return { batchNo, totalAmount: nextTotal.toNumber() };
}
