import {
  ForbiddenException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma, type PaymentAccount } from '@prisma/client';
import {
  ApplicableDiscountsResponseSchema,
  ApplyPosDiscountRequestSchema,
  CheckoutOrderRequestSchema,
  DiscountSnapshotSchema,
  ErrorCodes,
  ProvisionalBillRequestSchema,
  ProvisionalBillResponseSchema,
  SplitCheckoutOrderRequestSchema,
  SplitProvisionalBillRequestSchema,
  calculateOrderDiscount,
  canSplitOrderItems,
  formatAuditMoney,
  getVietQrBankShortName,
  type ApplyPosDiscountRequest,
  type AuditChangeEntry,
  type AuditContextEntry,
  type AuthPrincipal,
  type CheckoutOrderRequest,
  type DiscountSnapshot,
  type ProvisionalBillRequest,
  type SplitCheckoutOrderRequest,
  type SplitKitchenResponse,
  type SplitProvisionalBillRequest,
  type TableHoldStatus,
  type TakeawayPickupStatus,
} from '@fnb/shared';
import { splitNewOrderItemsInTx, type SplitOrderInTxInput } from '../kitchen-split.service';
import { formatPaymentMethodVi } from '../../../common/audit/audit-log.service';
import {
  addChange,
  addContext,
  addCreateField,
  buildAuditMetadata,
  formatOrderItemsForAudit,
  toMoneyNumber,
} from '../../../common/audit/audit-change.util';
import {
  formatOrderTakeawayLabel,
  normalizeTakeawayLabelFormat,
  resolveStoreTakeawayLabelFormat,
} from '../../../common/utils/takeaway-format.util';
import type { PaymentQrService, QrSelectionResult } from '../../payment-qr/payment-qr.service';
import { grantCheckoutDrawer } from '../cash-drawer.service';
import {
  computeTotalsFromRows,
  extractDiscountSnapshot,
  hasDiscountedSplit,
  recomputeOrderTotals,
  snapshotToCalcRule,
  toCalcItems,
} from '../order-totals.helper';
import { allocateTakeawayNumber } from '../takeaway-sequence.helper';
import {
  RetryWithLockedOrders,
  businessDay,
  ensureQueuedOrderLockedForLeave,
  findHeldPaidOrderForTable,
  fromCents,
  lockOrderSequence,
  lockOrders,
  lockPaymentAccountForBill,
  lockTables,
  modifierNames,
  nextOrderCode,
  orderDetail,
  orderTableCode,
  parseRequest,
  posConflict,
  pricedModifierNames,
  releaseHeldPaidOrderInTx,
  releaseOrPromoteTable,
  toCents,
  type OrderRow,
  type PosRuntimeDeps,
} from './pos-shared.helper';
import {
  consumeSplitPaymentQuote,
  issueSplitPaymentQuote,
  resolveSplitSelection,
} from './split-payment-quote.helper';

async function recordQrSelectionAudit(
  deps: PosRuntimeDeps,
  selection: QrSelectionResult,
  orderCode: string,
  amount: number,
  actorId?: number,
): Promise<void> {
  if (!selection.rotated && !selection.overLimit) return;
  const bankLabel = `${getVietQrBankShortName(selection.account.bankCode)} - ${selection.account.accountNo}`;
  const action = selection.overLimit ? 'Vượt hạn mức tất cả QR' : 'Tự động xoay vòng QR';
  const context: AuditContextEntry[] = [];
  addContext(context, 'Đơn áp dụng', orderCode, { group: 'Thông tin sự kiện' });
  addContext(context, 'Số tiền chuyển khoản', formatAuditMoney(amount), { group: 'Thông tin sự kiện', kind: 'money' });
  addContext(context, 'Tài khoản nhận được chọn', `${selection.account.label} (${bankLabel})`, { group: 'Thông tin sự kiện' });
  addContext(
    context,
    'Trạng thái hạn mức',
    selection.overLimit ? 'Tất cả mã QR đều vượt hạn mức (Fallback mã ưu tiên #1)' : 'Tự động chuyển sang mã QR kế tiếp còn hạn mức',
    { group: 'Thông tin sự kiện', kind: 'status' },
  );
  await deps.auditLogService?.record({
    module: 'PAYMENT_QR',
    action,
    detail: `${selection.account.label} (${bankLabel}) cho đơn ${orderCode}`,
    actor: actorId,
    metadata: buildAuditMetadata({
      operationType: 'EVENT',
      subject: `${selection.account.label} · ${orderCode}`,
      context,
      extra: {
        paymentAccountId: selection.account.id,
        label: selection.account.label,
        orderCode,
        amount,
        rotated: selection.rotated,
        overLimit: selection.overLimit,
      },
    }),
  });
}

export async function getApplicableDiscountsHelper(deps: PosRuntimeDeps, id: number) {
  const order = (await deps.prisma.order.findUnique({
    where: { id },
    include: {
      items: {
        where: { kitchenStatus: { in: ['NEW', 'PRINTED'] } },
        include: { product: { select: { id: true, categoryId: true } } },
      },
    },
  })) as OrderRow | null;
  if (!order) throw new NotFoundException({ message: 'Không tìm thấy đơn hàng' });

  const activeItems = (order.items ?? []).filter((item) => item.kitchenStatus !== 'CANCELLED');
  const calcItems = toCalcItems(activeItems);
  const subtotalAmount = calculateOrderDiscount(calcItems, null).subtotalAmount;
  const currentDiscountSnapshot = extractDiscountSnapshot(order.discountSnapshot);
  const items = await deps.getDiscountSvc().findApplicableForOrderItems(calcItems);

  return ApplicableDiscountsResponseSchema.parse({
    subtotalAmount,
    currentDiscountSnapshot,
    items,
  });
}

export async function applyDiscountHelper(deps: PosRuntimeDeps, id: number, input: ApplyPosDiscountRequest, user: AuthPrincipal) {
  const parsed = parseRequest(ApplyPosDiscountRequestSchema, input);
  const isManual = 'manual' in parsed;
  if (isManual) {
    const hasManualPermission = user.isSuperAdmin || Boolean(user.permissions?.pos?.manualDiscount);
    if (!hasManualPermission) {
      throw new ForbiddenException({
        code: ErrorCodes.RBAC_PERMISSION_DENIED,
        message: 'Bạn không có quyền áp dụng giảm giá thủ công trực tiếp trên đơn',
      });
    }
  }

  const discountSvc = deps.getDiscountSvc();
  const result = await deps.prisma.$transaction(async (tx) => {
    await lockOrders(tx, [id]);
    const head = await tx.order.findUnique({ where: { id }, select: { id: true, tableId: true } });
    if (!head) throw new NotFoundException({ message: 'Không tìm thấy đơn hàng' });
    if (head.tableId !== null) await lockTables(tx, [head.tableId]);

    const order = (await tx.order.findUnique({
      where: { id },
      include: {
        table: { select: { id: true, name: true } },
        items: {
          orderBy: [{ batchNo: 'asc' }, { id: 'asc' }],
          include: { product: { include: { comboParents: { include: { childProduct: true } } } } },
        },
      },
    })) as OrderRow | null;
    if (!order) throw new NotFoundException({ message: 'Không tìm thấy đơn hàng' });
    if (order.status !== 'SERVING') {
      throw posConflict(ErrorCodes.POS_ORDER_NOT_ACTIVE, 'Chỉ có thể áp dụng giảm giá cho đơn đang phục vụ');
    }
    if (hasDiscountedSplit(order.discountSnapshot)) {
      throw posConflict(
        ErrorCodes.POS_DISCOUNT_LOCKED_AFTER_SPLIT,
        'Đơn hàng đã tách thanh toán có áp dụng giảm giá nên không thể đổi sang ưu đãi khác. Bạn chỉ có thể gỡ giảm giá trên phần món còn lại.',
      );
    }
    if (typeof tx.order?.count === 'function') {
      const existingSplitChildCount = await tx.order.count({
        where: {
          id: { not: order.id },
          status: 'PAID',
          discountAmount: { gt: 0 },
          discountSnapshot: { path: ['splitRootOrderId'], equals: order.id },
        },
      });
      if (existingSplitChildCount > 0) {
        throw posConflict(
          ErrorCodes.POS_DISCOUNT_LOCKED_AFTER_SPLIT,
          'Đơn hàng đã tách thanh toán có áp dụng giảm giá nên không thể áp lại ưu đãi khác cho phần món còn lại.',
        );
      }
    }

    const activeItems = (order.items ?? []).filter((item) => item.kitchenStatus !== 'CANCELLED');
    const calcItems = toCalcItems(activeItems);
    const subtotalOnly = calculateOrderDiscount(calcItems, null).subtotalAmount;
    if (activeItems.length === 0 || subtotalOnly <= 0) {
      throw posConflict(ErrorCodes.DISCOUNT_NOT_APPLICABLE, 'Đơn hàng chưa có món hợp lệ để giảm giá');
    }

    let nextDiscountId: number | null = null;
    let nextSnapshot: DiscountSnapshot;

    if (isManual) {
      if (parsed.manual.valueType === 'FIXED' && parsed.manual.value > subtotalOnly) {
        throw new UnprocessableEntityException({
          code: ErrorCodes.VALIDATION_FAILED,
          message: 'Số tiền giảm giá thủ công không được vượt quá tổng tiền món',
        });
      }
      nextSnapshot = DiscountSnapshotSchema.parse({
        kind: 'MANUAL',
        discountId: null,
        code: null,
        name:
          parsed.manual.valueType === 'PERCENT'
            ? `Giảm tay ${parsed.manual.value}%`
            : `Giảm tay ${parsed.manual.value.toLocaleString('vi-VN')}đ`,
        valueType: parsed.manual.valueType,
        value: parsed.manual.value,
        maxDiscountAmount: null,
        scope: 'ORDER',
        targetCategoryIds: [],
        targetProductIds: [],
        minOrderAmount: null,
        appliedAt: new Date().toISOString(),
        appliedBy: user.id,
        reason: parsed.manual.reason,
      });
    } else {
      const resolved = await discountSvc.findValidDiscountByCodeOrId(
        tx,
        'code' in parsed ? { code: parsed.code } : { discountId: parsed.discountId },
      );
      nextDiscountId = resolved.discount.id;
      nextSnapshot = DiscountSnapshotSchema.parse({
        kind: 'CODE',
        discountId: resolved.discount.id,
        code: resolved.discount.code,
        name: resolved.discount.name,
        valueType: resolved.discount.valueType as 'PERCENT' | 'FIXED',
        value: Number(resolved.discount.value),
        maxDiscountAmount:
          resolved.discount.maxDiscountAmount !== null ? Number(resolved.discount.maxDiscountAmount) : null,
        scope: resolved.discount.scope as 'ORDER' | 'CATEGORY' | 'PRODUCT',
        targetCategoryIds: resolved.targetCategoryIds,
        targetProductIds: resolved.targetProductIds,
        minOrderAmount:
          resolved.discount.minOrderAmount !== null ? Number(resolved.discount.minOrderAmount) : null,
        appliedAt: new Date().toISOString(),
        appliedBy: user.id,
        reason: null,
      });

      const previewCalc = calculateOrderDiscount(calcItems, snapshotToCalcRule(nextSnapshot));
      if (previewCalc.warningCode === 'MIN_ORDER_NOT_MET') {
        throw posConflict(
          ErrorCodes.DISCOUNT_NOT_APPLICABLE,
          previewCalc.warningMessage ?? 'Đơn hàng chưa đạt giá trị tối thiểu để áp dụng mã giảm giá',
        );
      }
      if (previewCalc.warningCode === 'NOT_APPLICABLE' || previewCalc.discountAmount <= 0) {
        throw posConflict(
          ErrorCodes.DISCOUNT_NOT_APPLICABLE,
          previewCalc.warningMessage ?? 'Đơn hàng hiện không có món phù hợp để áp dụng mã giảm giá',
        );
      }
    }

    const previousSnapshot = extractDiscountSnapshot(order.discountSnapshot);
    const previousDiscountAmount = toMoneyNumber(order.discountAmount);
    const previousTotalAmount = order.totalAmount !== undefined ? toMoneyNumber(order.totalAmount) : subtotalOnly;
    const totals = computeTotalsFromRows(activeItems, nextSnapshot);
    const updated = (await tx.order.update({
      where: { id },
      data: {
        discountId: nextDiscountId,
        discountSnapshot: nextSnapshot as unknown as Prisma.InputJsonValue,
        subtotalAmount: totals.subtotalDecimal,
        discountAmount: totals.discountDecimal,
        totalAmount: totals.totalDecimal,
      },
      include: {
        table: { select: { id: true, name: true } },
        items: {
          orderBy: [{ batchNo: 'asc' }, { id: 'asc' }],
          include: { product: { include: { comboParents: { include: { childProduct: true } } } } },
        },
      },
    })) as OrderRow;

    const hydrated: OrderRow = {
      ...order,
      ...updated,
      items: updated.items ?? order.items,
      table: updated.table ?? order.table,
      discountId: nextDiscountId,
      discountSnapshot: nextSnapshot,
      subtotalAmount: totals.subtotalDecimal,
      discountAmount: totals.discountDecimal,
      totalAmount: totals.totalDecimal,
    };
    const detail = orderDetail(hydrated);
    return {
      detail,
      orderCode: order.orderCode,
      tableId: order.tableId,
      tableLabel: detail.tableLabel,
      snapshot: nextSnapshot,
      previousSnapshot,
      previousDiscountAmount,
      previousTotalAmount,
      discountAmount: totals.discountAmount,
    };
  });

  deps.gateway.emitOrderStatusUpdated?.(id, {
    orderId: id,
    status: 'SERVING',
  });
  deps.gateway.emitQrOrderNotice?.(id, {
    orderId: id,
    tableId: result.tableId,
    kind: 'DISCOUNT_APPLIED',
    discountAmount: result.discountAmount,
    totalAmount: result.detail.totalAmount,
    timestamp: new Date().toISOString(),
  });
  deps.gateway.emitTableGridSync({
    orderId: id,
    tableId: result.tableId,
    totalAmount: result.detail.totalAmount,
  });
  deps.gateway.emitDiscountsUpdated?.({ reason: 'order_discount', orderId: id });
  const prevDiscountLabel = result.previousSnapshot
    ? (result.previousSnapshot.code ? `${result.previousSnapshot.code} (${result.previousSnapshot.name})` : result.previousSnapshot.name)
    : 'Không có';
  const nextDiscountLabel = result.snapshot.code
    ? `${result.snapshot.code} (${result.snapshot.name})`
    : result.snapshot.name;
  const discountChanges: AuditChangeEntry[] = [];
  addChange(discountChanges, 'Chương trình / Mã giảm giá', prevDiscountLabel, nextDiscountLabel, {
    group: 'Giảm giá trên đơn',
  });
  addChange(
    discountChanges,
    'Số tiền giảm',
    formatAuditMoney(result.previousDiscountAmount),
    formatAuditMoney(result.discountAmount),
    { group: 'Giảm giá trên đơn', kind: 'money' },
  );
  addChange(
    discountChanges,
    'Tổng thanh toán đơn',
    formatAuditMoney(result.previousTotalAmount),
    formatAuditMoney(result.detail.totalAmount),
    { group: 'Tiền & Thanh toán', kind: 'money' },
  );
  await deps.auditLogService?.record({
    module: 'POS',
    action: isManual ? 'Áp giảm giá tay' : 'Áp mã giảm giá',
    detail: `${result.orderCode} (-${result.discountAmount.toLocaleString('vi-VN')}đ)${result.snapshot.code ? ` • ${result.snapshot.code}` : ''}`,
    message: isManual
      ? `áp giảm giá thủ công ${result.discountAmount.toLocaleString('vi-VN')}đ cho đơn ${result.orderCode}`
      : `áp mã giảm giá ${result.snapshot.code} (-${result.discountAmount.toLocaleString('vi-VN')}đ) cho đơn ${result.orderCode}`,
    actor: user.id,
    metadata: buildAuditMetadata({
      operationType: 'UPDATE',
      subject: [result.orderCode, result.tableLabel].filter(Boolean).join(' · '),
      reason: result.snapshot.reason ?? null,
      changes: discountChanges,
      extra: {
        orderId: id,
        orderCode: result.orderCode,
        ...(result.tableLabel ? { tableLabel: result.tableLabel } : {}),
        discountId: result.snapshot.discountId,
        discountCode: result.snapshot.code,
        discountAmount: result.discountAmount,
        totalAmount: result.detail.totalAmount,
        ...(result.snapshot.reason ? { reason: result.snapshot.reason } : {}),
      },
    }),
  });
  return result.detail;
}

export async function removeDiscountHelper(deps: PosRuntimeDeps, id: number, userId?: number) {
  const result = await deps.prisma.$transaction(async (tx) => {
    await lockOrders(tx, [id]);
    const head = await tx.order.findUnique({ where: { id }, select: { id: true, tableId: true } });
    if (!head) throw new NotFoundException({ message: 'Không tìm thấy đơn hàng' });
    if (head.tableId !== null) await lockTables(tx, [head.tableId]);

    const order = (await tx.order.findUnique({
      where: { id },
      include: {
        table: { select: { id: true, name: true } },
        items: {
          orderBy: [{ batchNo: 'asc' }, { id: 'asc' }],
          include: { product: { include: { comboParents: { include: { childProduct: true } } } } },
        },
      },
    })) as OrderRow | null;
    if (!order) throw new NotFoundException({ message: 'Không tìm thấy đơn hàng' });
    if (order.status !== 'SERVING') {
      throw posConflict(ErrorCodes.POS_ORDER_NOT_ACTIVE, 'Chỉ có thể gỡ giảm giá cho đơn đang phục vụ');
    }

    const previousSnapshot = extractDiscountSnapshot(order.discountSnapshot);
    const previousDiscountAmount = toMoneyNumber(order.discountAmount);
    const previousTotalAmount = toMoneyNumber(order.totalAmount);
    const totals = computeTotalsFromRows(order.items ?? [], null);
    const zeroDecimal = new Prisma.Decimal(0);
    const updated = (await tx.order.update({
      where: { id },
      data: {
        discountId: null,
        discountSnapshot: Prisma.JsonNull,
        subtotalAmount: totals.subtotalDecimal,
        discountAmount: zeroDecimal,
        totalAmount: totals.totalDecimal,
      },
      include: {
        table: { select: { id: true, name: true } },
        items: {
          orderBy: [{ batchNo: 'asc' }, { id: 'asc' }],
          include: { product: { include: { comboParents: { include: { childProduct: true } } } } },
        },
      },
    })) as OrderRow;

    const hydrated: OrderRow = {
      ...order,
      ...updated,
      items: updated.items ?? order.items,
      table: updated.table ?? order.table,
      discountId: null,
      discountSnapshot: null,
      subtotalAmount: totals.subtotalDecimal,
      discountAmount: zeroDecimal,
      totalAmount: totals.totalDecimal,
    };
    const detail = orderDetail(hydrated);
    return {
      detail,
      orderCode: order.orderCode,
      tableId: order.tableId,
      tableLabel: detail.tableLabel,
      hadDiscount: previousSnapshot !== null,
      previousCode: previousSnapshot?.code ?? null,
      previousName: previousSnapshot?.name ?? null,
      previousDiscountAmount,
      previousTotalAmount,
    };
  });

  deps.gateway.emitOrderStatusUpdated?.(id, {
    orderId: id,
    status: 'SERVING',
  });
  if (result.hadDiscount) {
    deps.gateway.emitQrOrderNotice?.(id, {
      orderId: id,
      tableId: result.tableId,
      kind: 'DISCOUNT_REMOVED',
      totalAmount: result.detail.totalAmount,
      timestamp: new Date().toISOString(),
    });
  }
  deps.gateway.emitTableGridSync({
    orderId: id,
    tableId: result.tableId,
    totalAmount: result.detail.totalAmount,
  });
  if (result.hadDiscount) {
    deps.gateway.emitDiscountsUpdated?.({ reason: 'order_discount_removed', orderId: id });
  }
  if (userId && result.hadDiscount) {
    const prevLabel = result.previousCode
      ? `${result.previousCode}${result.previousName ? ` (${result.previousName})` : ''}`
      : (result.previousName ?? 'Giảm giá');
    const removeChanges: AuditChangeEntry[] = [];
    addChange(removeChanges, 'Chương trình / Mã giảm giá', prevLabel, 'Không áp dụng', {
      group: 'Giảm giá trên đơn',
    });
    addChange(removeChanges, 'Số tiền giảm', formatAuditMoney(result.previousDiscountAmount), '0đ', {
      group: 'Giảm giá trên đơn',
      kind: 'money',
    });
    addChange(
      removeChanges,
      'Tổng thanh toán đơn',
      formatAuditMoney(result.previousTotalAmount),
      formatAuditMoney(result.detail.totalAmount),
      { group: 'Tiền & Thanh toán', kind: 'money' },
    );
    await deps.auditLogService?.record({
      module: 'POS',
      action: 'Gỡ giảm giá',
      detail: `${result.orderCode}${result.previousCode ? ` (${result.previousCode})` : ''}`,
      message: `gỡ giảm giá khỏi đơn ${result.orderCode}`,
      actor: userId,
      metadata: buildAuditMetadata({
        operationType: 'UPDATE',
        subject: [result.orderCode, result.tableLabel].filter(Boolean).join(' · '),
        changes: removeChanges,
        extra: {
          orderId: id,
          orderCode: result.orderCode,
          ...(result.tableLabel ? { tableLabel: result.tableLabel } : {}),
          previousCode: result.previousCode,
          totalAmount: result.detail.totalAmount,
        },
      }),
    });
  }
  return result.detail;
}

async function loadProvisionalOrder(db: Prisma.TransactionClient, id: number) {
  const order = (await db.order.findUnique({
    where: { id },
    include: {
      paymentAccount: true,
      table: { select: { id: true, name: true, status: true } },
      items: {
        include: { product: { select: { name: true, categoryId: true } } },
        orderBy: [{ batchNo: 'asc' }, { id: 'asc' }],
      },
    },
  })) as (OrderRow & { paymentAccount: PaymentAccount | null }) | null;
  if (!order) throw new NotFoundException({ message: 'Không tìm thấy đơn hàng' });
  if (order.status !== 'SERVING') {
    throw posConflict(ErrorCodes.POS_ORDER_NOT_ACTIVE, 'Chỉ có thể xem tạm tính cho đơn đang phục vụ');
  }
  return order;
}

export async function getProvisionalBillHelper(deps: PosRuntimeDeps, id: number) {
  const order = await deps.prisma.$transaction((tx) => loadProvisionalOrder(tx, id), {
    isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
  });
  return formatProvisionalBill(order, deps.getQrService(), order.paymentAccount);
}

export async function createProvisionalBillHelper(
  deps: PosRuntimeDeps,
  id: number,
  userId?: number,
  options?: ProvisionalBillRequest,
  attempt = 0,
  extraLockOrderIds: number[] = [],
) {
  const parsedOptions = parseRequest(ProvisionalBillRequestSchema, options ?? {});
  const releaseTable = parsedOptions.releaseTable === true;
  const qrService = deps.getQrService();

  let txResult: {
    order: OrderRow & { paymentAccount: PaymentAccount | null };
    bill: ReturnType<typeof ProvisionalBillResponseSchema.parse>;
    selection: QrSelectionResult | null;
    releasedOutcome: { tableBecameAvailable: boolean; promotedOrderId: number | null; releasedAt: Date } | null;
    tableLabel: string | null;
  };
  try {
    txResult = await deps.prisma.$transaction(async (tx) => {
      const lockIds = [...new Set([id, ...extraLockOrderIds])];
      await lockOrders(tx, lockIds);
      const lockedSet = new Set(lockIds);

      const order = await loadProvisionalOrder(tx, id);
      const now = new Date();
      let selection: QrSelectionResult | null = null;
      let account: PaymentAccount | null = order.paymentAccount;

      if (!account) {
        selection = await qrService.selectForAmount(tx, order.totalAmount);
        const lockedAccount = await lockPaymentAccountForBill(tx, selection.account.id);
        if (
          !lockedAccount?.isActive ||
          lockedAccount.bankCode !== selection.account.bankCode ||
          lockedAccount.accountNo !== selection.account.accountNo
        ) {
          throw posConflict(
            ErrorCodes.POS_CONCURRENT_MODIFICATION,
            'Tài khoản VietQR vừa thay đổi, vui lòng thử in lại phiếu tạm tính',
          );
        }
        account = lockedAccount;
      }

      const willRelease = releaseTable && order.orderType === 'DINE_IN' && order.tableId !== null;
      if (releaseTable && order.orderType !== 'DINE_IN') {
        throw posConflict(ErrorCodes.POS_ORDER_NOT_ACTIVE, 'Chỉ hỗ trợ giải phóng bàn cho đơn tại bàn');
      }
      if (willRelease && order.tableSeatState !== undefined && order.tableSeatState !== 'SEATED') {
        throw posConflict(
          ErrorCodes.POS_CONCURRENT_MODIFICATION,
          'Đơn này đã được giải phóng sang khu Chờ thanh toán trước đó',
        );
      }
      if (willRelease && order.tableId !== null) {
        await ensureQueuedOrderLockedForLeave(
          tx,
          order.tableId,
          { id: order.id, tableSeatState: 'SEATED' },
          lockedSet,
        );
        await lockTables(tx, [order.tableId]);
      }

      const nextProvisionalPrintedAt = order.provisionalPrintedAt ?? now;
      const updateData: Record<string, unknown> = {};
      if (!order.paymentAccount && account) {
        updateData.paymentAccountId = account.id;
      }
      if (!order.provisionalPrintedAt) {
        updateData.provisionalPrintedAt = nextProvisionalPrintedAt;
      }
      if (willRelease) {
        updateData.tableSeatState = 'DETACHED';
        updateData.tableReleasedAt = now;
      }

      if (Object.keys(updateData).length > 0 && typeof tx.order?.update === 'function') {
        await tx.order.update({ where: { id }, data: updateData });
      }

      let releasedOutcome: { tableBecameAvailable: boolean; promotedOrderId: number | null; releasedAt: Date } | null = null;
      if (willRelease && order.tableId !== null) {
        const outcome = await releaseOrPromoteTable(
          tx,
          order.tableId,
          { id: order.id, tableSeatState: 'SEATED' },
          lockedSet,
        );
        releasedOutcome = {
          tableBecameAvailable: outcome.tableBecameAvailable,
          promotedOrderId: outcome.promotedOrderId,
          releasedAt: now,
        };
      }

      const decoratedOrder: OrderRow = {
        ...order,
        tableSeatState: willRelease ? 'DETACHED' : (order.tableSeatState ?? (order.orderType === 'TAKEAWAY' ? 'NONE' : 'SEATED')),
        tableReleasedAt: willRelease ? now : (order.tableReleasedAt ?? null),
        provisionalPrintedAt: nextProvisionalPrintedAt,
      };
      const bill = formatProvisionalBill(decoratedOrder, qrService, account, selection, {
        releasedTable: willRelease,
      });

      return {
        order,
        bill,
        selection,
        releasedOutcome,
        tableLabel: order.table?.name ?? null,
      };
    });
  } catch (error) {
    if (error instanceof RetryWithLockedOrders && attempt < 15) {
      return createProvisionalBillHelper(deps, id, userId, options, attempt + 1, [
        ...new Set([...extraLockOrderIds, ...error.extraLockOrderIds]),
      ]);
    }
    throw error;
  }

  const { order, bill, selection, releasedOutcome, tableLabel } = txResult;
  if (selection) {
    await recordQrSelectionAudit(deps, selection, order.orderCode, order.totalAmount.toNumber(), userId);
    deps.gateway.emitPaymentQrUpdated?.({ reason: 'provisional_bill', orderId: order.id });
  }
  deps.gateway.emitQrOrderNotice?.(order.id, {
    orderId: order.id,
    tableId: order.tableId,
    kind: 'PROVISIONAL_BILL_PRINTED',
    totalAmount: order.totalAmount.toNumber(),
    timestamp: new Date().toISOString(),
  });
  if (releasedOutcome && order.tableId !== null) {
    deps.gateway.emitOrderStatusUpdated?.(order.id, {
      status: 'SERVING',
      tableSeatState: 'DETACHED',
      message: 'Đơn đang chờ thanh toán tại quầy',
    });
    deps.gateway.emitTableAvailabilityChanged?.({
      tableId: order.tableId,
      reason: releasedOutcome.promotedOrderId ? 'QUEUED_PROMOTED' : 'DETACHED',
      availableForNewGuest: releasedOutcome.tableBecameAvailable,
      timestamp: releasedOutcome.releasedAt.toISOString(),
    });
    deps.gateway.emitTableGridSync({
      orderId: order.id,
      tableId: order.tableId,
      action: 'PROVISIONAL_RELEASE_TABLE',
      promotedOrderId: releasedOutcome.promotedOrderId,
    });
    if (userId) {
      await deps.auditLogService?.record({
        module: 'POS',
        action: 'In tạm tính & Giải phóng bàn',
        detail: `${order.orderCode}${tableLabel ? ` (${tableLabel})` : ''}`,
        message: `in tạm tính và giải phóng ${tableLabel ?? 'bàn'} cho đơn ${order.orderCode} chờ thanh toán tại quầy`,
        actor: userId,
        metadata: buildAuditMetadata({
          operationType: 'STATE_CHANGE',
          subject: [order.orderCode, tableLabel].filter(Boolean).join(' · '),
          changes: [
            {
              field: 'Trạng thái ghế / bàn',
              from: `${tableLabel ?? 'Bàn'} (Có khách)`,
              to: releasedOutcome.promotedOrderId
                ? 'Chờ thanh toán tại quầy (Đã đôn đơn khách mới)'
                : 'Chờ thanh toán tại quầy (Bàn trống)',
              group: 'Trạng thái',
              kind: 'status',
            },
          ],
          extra: {
            orderId: order.id,
            orderCode: order.orderCode,
            tableId: order.tableId,
            promotedOrderId: releasedOutcome.promotedOrderId,
          },
        }),
      });
    }
  }
  return bill;
}

function formatProvisionalBill(
  order: OrderRow,
  qrService: PaymentQrService,
  account: PaymentAccount | null,
  selection?: QrSelectionResult | null,
  options?: { releasedTable?: boolean },
) {
  const totals = computeTotalsFromRows(order.items ?? [], order.discountSnapshot);
  return ProvisionalBillResponseSchema.parse({
    orderId: order.id,
    openedAt: (order.openedAt ?? order.createdAt ?? new Date(0)).toISOString(),
    orderCode: order.orderCode,
    orderType: order.orderType,
    tableId: order.tableId,
    takeawayNumber: order.takeawayNumber,
    takeawayLabelFormat: normalizeTakeawayLabelFormat(order.takeawayLabelFormat),
    ...(options?.releasedTable ? { releasedTable: true } : {}),
    ...(order.tableSeatState ? { tableSeatState: order.tableSeatState } : {}),
    ...(order.tableReleasedAt !== undefined
      ? { tableReleasedAt: order.tableReleasedAt ? order.tableReleasedAt.toISOString() : null }
      : {}),
    ...(order.provisionalPrintedAt !== undefined
      ? { provisionalPrintedAt: order.provisionalPrintedAt ? order.provisionalPrintedAt.toISOString() : null }
      : {}),
    items: (order.items ?? [])
      .filter((item) => item.kitchenStatus !== 'CANCELLED')
      .map((item) => ({
        name: item.product.name,
        quantity: item.quantity,
        unitPrice: item.unitPrice.toNumber(),
        lineTotal: item.unitPrice.mul(item.quantity).toNumber(),
        modifiers: modifierNames(item.modifiersSnapshot),
        pricedModifiers: pricedModifierNames(item.modifiersSnapshot),
        note: item.itemNote,
        ...(item.isTakeaway ? { isTakeaway: true } : {}),
      })),
    subtotalAmount: order.subtotalAmount !== undefined ? order.subtotalAmount.toNumber() : totals.subtotalAmount,
    discountAmount: order.discountAmount !== undefined ? order.discountAmount.toNumber() : totals.discountAmount,
    discountSnapshot: totals.snapshot,
    discountWarning: totals.warningCode,
    totalAmount: order.totalAmount.toNumber(),
    status: 'SERVING',
    ...(account ? {
      vietQrPayload: qrService.buildVietQrUrl(account, order.totalAmount, order.orderCode, orderTableCode(order)),
      paymentAccount: qrService.toBriefDto(account),
      qrRotated: selection?.rotated ?? false,
      qrOverLimit: selection?.overLimit ?? false,
    } : {}),
  });
}

export async function getSplitProvisionalBillHelper(
  deps: PosRuntimeDeps,
  id: number,
  input: SplitProvisionalBillRequest,
  userId?: number,
) {
  const parsed = parseRequest(SplitProvisionalBillRequestSchema, input);
  const qrService = deps.getQrService();
  const { order, split, transferAmount, quote, selection: qrSelection, isNew } = await deps.prisma.$transaction(async (tx) => {
    await lockOrders(tx, [id]);
    const order = (await tx.order.findUnique({
      where: { id },
      include: {
        table: { select: { id: true, name: true, status: true } },
        items: {
          include: { product: { select: { id: true, name: true, categoryId: true } } },
          orderBy: [{ batchNo: 'asc' }, { id: 'asc' }],
        },
      },
    })) as OrderRow | null;
    if (!order) throw new NotFoundException({ message: 'Không tìm thấy đơn hàng' });
    if (order.status !== 'SERVING') {
      throw posConflict('POS_ORDER_NOT_ACTIVE', 'Chỉ có thể in tạm tính tách đơn cho đơn đang phục vụ');
    }
    if (!canSplitOrderItems(order.items)) {
      throw posConflict(
        ErrorCodes.POS_SPLIT_REQUIRES_MULTIPLE_ITEMS,
        'Đơn hàng cần có từ 2 phần món trở lên mới có thể tách đơn',
      );
    }

    const split = resolveSplitSelection(order, parsed.items);
    const transferAmount = parsed.transferAmount === undefined ? split.total : new Prisma.Decimal(parsed.transferAmount);
    if (!transferAmount.isInteger() || transferAmount.gt(split.total) || (transferAmount.isZero() && !split.total.isZero())) {
      throw new UnprocessableEntityException({
        code: ErrorCodes.VALIDATION_FAILED,
        message: 'Số tiền trên mã VietQR phải là số nguyên đồng và không vượt tổng tiền tách đơn. Chỉ phiếu 0đ mới có thể để số tiền VietQR bằng 0.',
      });
    }
    const issued = await issueSplitPaymentQuote(tx, qrService, order.id, split, transferAmount);
    return { order, split, transferAmount, ...issued };
  });

  const splitTotal = split.total;
  if (isNew) {
    await recordQrSelectionAudit(deps, qrSelection, `${order.orderCode} (Tách đơn)`, transferAmount.toNumber(), userId);
    deps.gateway.emitPaymentQrUpdated?.({ reason: 'split_provisional_bill', orderId: order.id });
  }
  deps.gateway.emitQrOrderNotice?.(order.id, {
    orderId: order.id,
    tableId: order.tableId,
    kind: 'PROVISIONAL_BILL_PRINTED',
    totalAmount: splitTotal.toNumber(),
    timestamp: new Date().toISOString(),
  });

  const tableCode = orderTableCode(order);
  const vietQrPayload = qrService.buildVietQrUrl(
    qrSelection.account,
    transferAmount,
    order.orderCode,
    tableCode,
  );

  return ProvisionalBillResponseSchema.parse({
    orderId: order.id,
    openedAt: (order.openedAt ?? order.createdAt ?? new Date(0)).toISOString(),
    orderCode: order.orderCode,
    orderType: order.orderType,
    tableId: order.tableId,
    takeawayNumber: order.takeawayNumber,
    takeawayLabelFormat: normalizeTakeawayLabelFormat(order.takeawayLabelFormat),
    items: split.selections.map(({ item, quantity, lineTotal }) => ({
      name: item.product.name,
      quantity,
      unitPrice: item.unitPrice.toNumber(),
      lineTotal: lineTotal.toNumber(),
      modifiers: modifierNames(item.modifiersSnapshot),
      pricedModifiers: pricedModifierNames(item.modifiersSnapshot),
      note: item.itemNote,
      ...(item.isTakeaway ? { isTakeaway: true } : {}),
    })),
    subtotalAmount: split.subtotal.toNumber(),
    discountAmount: split.discountAmount.toNumber(),
    discountSnapshot: split.discountAmount.gt(0) ? split.discountSnapshot : null,
    discountWarning: split.discountCalc.fullOrderCalc.warningCode,
    totalAmount: splitTotal.toNumber(),
    status: 'SERVING',
    vietQrPayload,
    ...(parsed.transferAmount !== undefined ? { splitQuoteId: quote.id, vietQrAmount: transferAmount.toNumber() } : {}),
    paymentAccount: qrSelection.brief,
    qrRotated: qrSelection.rotated,
    qrOverLimit: qrSelection.overLimit,
  });
}

export async function checkoutHelper(
  deps: PosRuntimeDeps,
  id: number,
  input: CheckoutOrderRequest,
  cashierId: number,
  sessionId?: string,
  attempt = 0,
  extraLockOrderIds: number[] = [],
) {
  const parsed = parseRequest(CheckoutOrderRequestSchema, input);
  const qrService = deps.getQrService();
  let result: {
    order: OrderRow;
    paidAt: Date;
    tableId: number | null;
    tableLabel: string | null;
    wasDetached: boolean;
    takeawayPickupStatus?: TakeawayPickupStatus;
    tableHoldStatus?: TableHoldStatus;
    kitchenSplit: SplitKitchenResponse | null;
    tableOutcome: { tableBecameAvailable: boolean; promotedOrderId: number | null } | null;
    cashDrawerGranted: boolean;
    paymentAccountLabel: string | null;
    cashAmountNum: number;
    transferAmountNum: number;
    subtotalNum: number;
    discountNum: number;
    discountLabel: string | null;
    items: NonNullable<OrderRow['items']>;
  };
  try {
    result = await deps.prisma.$transaction(async (tx) => {
      const snapshot = await tx.order.findUnique({ where: { id }, select: { id: true, tableId: true } });
      if (!snapshot) throw new NotFoundException({ message: 'Không tìm thấy đơn hàng' });
      const lockIds = [...new Set([id, ...extraLockOrderIds])];
      await lockOrders(tx, lockIds);
      const lockedSet = new Set(lockIds);

      const order = await tx.order.findUnique({
        where: { id },
        include: {
          table: { select: { name: true } },
          paymentAccount: { select: { label: true, bankCode: true, accountNo: true } },
          items: {
            where: { kitchenStatus: { in: ['NEW', 'PRINTED'] } },
            include: { product: { select: { id: true, name: true, station: true, categoryId: true } } },
            orderBy: { id: 'asc' },
          },
        },
      }) as (OrderRow & { paymentAccount?: { label: string; bankCode: string; accountNo: string } | null }) | null;
      if (!order) throw new NotFoundException({ message: 'Không tìm thấy đơn hàng' });
      if (order.status !== 'SERVING') throw posConflict('POS_ORDER_NOT_ACTIVE', 'Đơn hàng không còn mở để thanh toán');
      if (parsed.holdTableAfterPayment === true) {
        if (
          order.orderType !== 'DINE_IN' ||
          order.tableSeatState !== 'SEATED' ||
          order.tableId === null
        ) {
          throw new UnprocessableEntityException({
            code: 'VALIDATION_FAILED',
            message: 'Chỉ đơn tại bàn đang ngồi bàn mới hỗ trợ thanh toán giữ bàn',
          });
        }
      }
      const existingHeldOrder =
        order.tableId !== null
          ? await findHeldPaidOrderForTable(tx, order.tableId, order.id)
          : null;
      if (existingHeldOrder && !lockedSet.has(existingHeldOrder.id)) {
        throw new RetryWithLockedOrders([existingHeldOrder.id]);
      }
      if (parsed.holdTableAfterPayment !== true) {
        await ensureQueuedOrderLockedForLeave(tx, order.tableId, order, lockedSet);
      }
      if (order.tableId !== null) await lockTables(tx, [order.tableId]);

      const appliedDiscountAmount = Number(order.discountAmount ?? 0);
      const existingSnap = extractDiscountSnapshot(order.discountSnapshot);
      const shouldConsumeDiscountUsage =
        order.discountId !== null &&
        order.discountId !== undefined &&
        appliedDiscountAmount > 0 &&
        !existingSnap?.splitConsumedUsage;
      if (shouldConsumeDiscountUsage) {
        await tx.$queryRaw`SELECT id FROM discounts WHERE id = ${order.discountId} ORDER BY id ASC FOR UPDATE`;
        const affectedRows = await tx.$executeRaw`
          UPDATE discounts
          SET used_count = used_count + 1, updated_at = NOW()
          WHERE id = ${order.discountId}
            AND (usage_limit IS NULL OR used_count < usage_limit)
        `;
        if (Number(affectedRows) === 0) {
          throw posConflict(
            ErrorCodes.DISCOUNT_USAGE_EXHAUSTED,
            'Mã giảm giá đã hết lượt sử dụng trong lúc chờ thanh toán',
          );
        }
      }

      const totalCents = toCents(order.totalAmount);
      if (parsed.totalAmount !== undefined && toCents(parsed.totalAmount) !== totalCents) {
        throw posConflict('POS_CONCURRENT_MODIFICATION', 'Tổng tiền đơn hàng đã thay đổi, vui lòng tải lại hoá đơn');
      }
      let cashCents = 0;
      let transferCents = 0;
      if (parsed.paymentMethod === 'CASH') cashCents = totalCents;
      else if (parsed.paymentMethod === 'TRANSFER') transferCents = totalCents;
      else {
        cashCents = toCents(parsed.cashAmount);
        transferCents = toCents(parsed.transferAmount);
        if (cashCents <= 0 || transferCents <= 0 || cashCents + transferCents !== totalCents) {
          throw new UnprocessableEntityException({
            code: 'VALIDATION_FAILED',
            message: 'Tiền mặt và chuyển khoản phải lớn hơn 0 và cộng lại bằng tổng hoá đơn',
          });
        }
      }

      const paidAt = new Date();
      let resolvedPaymentAccountId: number | null = order.paymentAccountId ?? null;
      let paymentAccountLabel: string | null = order.paymentAccount
        ? `${order.paymentAccount.label} (${getVietQrBankShortName(order.paymentAccount.bankCode)} - ${order.paymentAccount.accountNo})`
        : null;
      if (parsed.paymentMethod === 'CASH') {
        resolvedPaymentAccountId = null;
        paymentAccountLabel = null;
      } else if (resolvedPaymentAccountId === null) {
        const qrSelection = await qrService.selectForAmount(tx, fromCents(transferCents), paidAt);
        resolvedPaymentAccountId = qrSelection.account.id;
        paymentAccountLabel = `${qrSelection.account.label} (${getVietQrBankShortName(qrSelection.account.bankCode)} - ${qrSelection.account.accountNo})`;
      }

      const nextCheckoutSnapshot =
        existingSnap && shouldConsumeDiscountUsage && existingSnap.splitRootOrderId !== undefined
          ? ({ ...existingSnap, splitConsumedUsage: true } as unknown as Prisma.InputJsonValue)
          : undefined;
      const takeawayPickupStatus: TakeawayPickupStatus | undefined =
        order.orderType === 'TAKEAWAY'
          ? parsed.holdForTakeawayPickup === true
            ? 'WAITING_PICKUP'
            : 'HANDED_OVER'
          : undefined;
      const tableHoldStatus: TableHoldStatus | undefined =
        order.orderType === 'DINE_IN' &&
        order.tableSeatState === 'SEATED' &&
        order.tableId !== null
          ? parsed.holdTableAfterPayment === true
            ? 'HOLDING'
            : undefined
          : undefined;
      if (existingHeldOrder) {
        await releaseHeldPaidOrderInTx(tx, existingHeldOrder.id, cashierId, paidAt);
      }
      const updated = await tx.order.update({
        where: { id },
        data: {
          status: 'PAID',
          paymentMethod: parsed.paymentMethod,
          paymentAccountId: resolvedPaymentAccountId,
          cashAmount: fromCents(cashCents),
          transferAmount: fromCents(transferCents),
          ...(nextCheckoutSnapshot !== undefined ? { discountSnapshot: nextCheckoutSnapshot } : {}),
          ...(takeawayPickupStatus !== undefined
            ? {
                takeawayPickupStatus,
                handedOverAt: takeawayPickupStatus === 'HANDED_OVER' ? paidAt : null,
                handedOverBy: takeawayPickupStatus === 'HANDED_OVER' ? cashierId : null,
              }
            : {}),
          ...(tableHoldStatus !== undefined ? { tableHoldStatus } : {}),
          paidAt,
          cashierId,
        },
      });
      let kitchenSplit: SplitKitchenResponse | null = null;
      if (parsed.splitKitchenOnCheckout === true) {
        const newItems = (order.items ?? []).filter((item) => item.kitchenStatus === 'NEW');
        if (newItems.length > 0) {
          const splitResult = await splitNewOrderItemsInTx(tx, {
            id: order.id,
            orderType: order.orderType,
            tableTransferLogs: (order.tableTransferLogs ?? []) as Prisma.JsonValue,
            items: newItems as unknown as SplitOrderInTxInput['items'],
          });
          kitchenSplit = splitResult.response;
        }
      }
      const cashDrawerGranted = await grantCheckoutDrawer(tx, id, parsed.cashDrawer, sessionId, cashCents, paidAt);
      let tableOutcome: { tableBecameAvailable: boolean; promotedOrderId: number | null } | null = null;
      if (order.tableId !== null) {
        if (tableHoldStatus === 'HOLDING') {
          await tx.diningTable.updateMany({
            where: { id: order.tableId, activeOrderId: order.id },
            data: { status: 'OCCUPIED', activeOrderId: null },
          });
        } else {
          const outcome = await releaseOrPromoteTable(tx, order.tableId, order, lockedSet);
          tableOutcome = {
            tableBecameAvailable: outcome.tableBecameAvailable,
            promotedOrderId: outcome.promotedOrderId,
          };
        }
      }
      const tableLabel = order.table?.name ?? (order.orderType === 'TAKEAWAY' ? formatOrderTakeawayLabel(order.takeawayNumber, order.takeawayLabelFormat) : null);
      const discountSnap = extractDiscountSnapshot(order.discountSnapshot);
      return {
        order: updated as OrderRow,
        paidAt,
        tableId: order.tableId,
        tableLabel,
        wasDetached: order.tableSeatState === 'DETACHED',
        takeawayPickupStatus,
        tableHoldStatus,
        kitchenSplit,
        tableOutcome,
        cashDrawerGranted,
        paymentAccountLabel,
        cashAmountNum: fromCents(cashCents).toNumber(),
        transferAmountNum: fromCents(transferCents).toNumber(),
        subtotalNum: order.subtotalAmount !== undefined ? toMoneyNumber(order.subtotalAmount) : order.totalAmount.toNumber(),
        discountNum: appliedDiscountAmount,
        discountLabel: discountSnap ? (discountSnap.code ?? discountSnap.name) : null,
        items: (order.items ?? []).filter((item) => item.kitchenStatus !== 'CANCELLED'),
      };
    });
  } catch (error) {
    if (error instanceof RetryWithLockedOrders && attempt < 15) {
      return checkoutHelper(deps, id, input, cashierId, sessionId, attempt + 1, [
        ...new Set([...extraLockOrderIds, ...error.extraLockOrderIds]),
      ]);
    }
    throw error;
  }

  const payload = {
    orderId: id,
    status: 'PAID' as const,
    paidAt: result.paidAt.toISOString(),
    ...(result.takeawayPickupStatus !== undefined ? { takeawayPickupStatus: result.takeawayPickupStatus } : {}),
    ...(result.tableHoldStatus !== undefined ? { tableHoldStatus: result.tableHoldStatus } : {}),
  };
  deps.gateway.emitOrderStatusUpdated(id, payload);
  if (result.tableId !== null && result.tableHoldStatus === 'HOLDING') {
    deps.gateway.emitTableAvailabilityChanged?.({
      tableId: result.tableId,
      reason: 'HELD_AFTER_PAID',
      availableForNewGuest: false,
      timestamp: result.paidAt.toISOString(),
    });
  } else if (result.tableId !== null && result.tableOutcome && (result.tableOutcome.tableBecameAvailable || result.tableOutcome.promotedOrderId)) {
    deps.gateway.emitTableAvailabilityChanged?.({
      tableId: result.tableId,
      reason: result.tableOutcome.promotedOrderId ? 'QUEUED_PROMOTED' : 'PAID',
      availableForNewGuest: result.tableOutcome.tableBecameAvailable,
      timestamp: result.paidAt.toISOString(),
    });
  }
  deps.gateway.emitTableGridSync({ orderId: id, tableId: result.tableId, status: 'PAID' });
  deps.gateway.emitInvoicesUpdated?.({ reason: 'checkout', orderId: id });
  deps.gateway.emitCashflowUpdated?.({ reason: 'checkout', orderId: id });
  deps.gateway.emitPaymentQrUpdated?.({ reason: 'checkout', orderId: id });
  if ((result.order as { discountId?: number | null }).discountId) {
    deps.gateway.emitDiscountsUpdated?.({ reason: 'checkout', orderId: id });
  }
  const methodLabel = formatPaymentMethodVi(parsed.paymentMethod);
  const totalNum = result.order.totalAmount.toNumber();
  const totalFormatted = `${totalNum.toLocaleString('vi-VN')}đ`;
  const checkoutChanges: AuditChangeEntry[] = [];
  addChange(checkoutChanges, 'Trạng thái đơn', 'Đang phục vụ', 'Đã thanh toán', {
    group: 'Trạng thái',
    kind: 'status',
  });
  if (result.tableId !== null && result.tableLabel && !result.wasDetached) {
    addChange(
      checkoutChanges,
      'Trạng thái bàn',
      `${result.tableLabel} (Có khách)`,
      result.tableHoldStatus === 'HOLDING'
        ? `${result.tableLabel} (Đã thanh toán · Giữ bàn cho khách ngồi lại)`
        : `${result.tableLabel} (Bàn trống)`,
      {
        group: 'Trạng thái',
        kind: 'status',
      },
    );
  } else if (result.tableId !== null && result.tableLabel && result.wasDetached) {
    addChange(checkoutChanges, 'Khu vực thanh toán', 'Chờ thanh toán tại quầy', 'Hoàn tất tại quầy', {
      group: 'Trạng thái',
      kind: 'status',
    });
  }
  addChange(checkoutChanges, 'Phương thức thanh toán', 'Chưa thanh toán', methodLabel, {
    group: 'Thanh toán',
  });
  if (result.cashAmountNum > 0) {
    addChange(checkoutChanges, 'Tiền mặt thu', '0đ', formatAuditMoney(result.cashAmountNum), {
      group: 'Thanh toán',
      kind: 'money',
    });
  }
  if (result.transferAmountNum > 0) {
    addChange(checkoutChanges, 'Chuyển khoản QR', '0đ', formatAuditMoney(result.transferAmountNum), {
      group: 'Thanh toán',
      kind: 'money',
    });
  }
  if (result.paymentAccountLabel) {
    addCreateField(checkoutChanges, 'Tài khoản nhận QR', result.paymentAccountLabel, {
      group: 'Thanh toán',
      emptyFrom: 'Chưa gắn',
    });
  }
  if (result.discountNum > 0) {
    addChange(
      checkoutChanges,
      'Tổng tiền hàng & Giảm giá',
      `Tạm tính ${formatAuditMoney(result.subtotalNum)} · Giảm ${result.discountLabel ? `${result.discountLabel} ` : ''}-${formatAuditMoney(result.discountNum)}`,
      `Thực thu ${totalFormatted}`,
      { group: 'Thanh toán', kind: 'money' },
    );
  } else {
    addChange(checkoutChanges, 'Tổng thanh toán', totalFormatted, `Đã thu đủ ${totalFormatted}`, {
      group: 'Thanh toán',
      kind: 'money',
    });
  }
  if (result.items.length > 0) {
    const itemsText = formatOrderItemsForAudit(result.items);
    addChange(checkoutChanges, `Danh sách món (${result.items.length} dòng)`, itemsText, itemsText, {
      group: 'Danh sách món',
      kind: 'list',
      collapsible: true,
    });
  }
  if (result.takeawayPickupStatus === 'WAITING_PICKUP') {
    addChange(checkoutChanges, 'Bàn giao mang về', 'Chưa thanh toán', 'Đã thanh toán · Chờ giao khách', {
      group: 'Trạng thái',
      kind: 'status',
    });
  }
  if (result.kitchenSplit && result.kitchenSplit.tickets.length > 0) {
    addChange(
      checkoutChanges,
      'Tách bếp khi thanh toán',
      'Có món chưa báo bếp',
      `Đã tách ${result.kitchenSplit.tickets.length} phiếu bếp (Lượt ${result.kitchenSplit.batchNo ?? 1})`,
      { group: 'Trạng thái', kind: 'status' },
    );
  }
  await deps.auditLogService?.record({
    module: 'POS',
    action: 'Thanh toán đơn',
    detail: `${result.order.orderCode} (${methodLabel} - ${totalFormatted})`,
    message: `thanh toán đơn hàng (tổng tiền ${totalFormatted})`,
    actor: cashierId,
    metadata: buildAuditMetadata({
      operationType: 'STATE_CHANGE',
      subject: [result.order.orderCode, result.tableLabel].filter(Boolean).join(' · '),
      changes: checkoutChanges,
      extra: {
        orderId: id,
        orderCode: result.order.orderCode,
        ...(result.tableLabel ? { tableLabel: result.tableLabel } : {}),
        ...(result.takeawayPickupStatus ? { takeawayPickupStatus: result.takeawayPickupStatus } : {}),
        paymentMethodLabel: methodLabel,
        totalAmount: totalNum,
      },
    }),
  });
  return {
    ...payload,
    ...(result.cashDrawerGranted ? { cashDrawerGranted: true } : {}),
    ...(result.kitchenSplit ? { kitchenSplit: result.kitchenSplit } : {}),
  };
}

export async function splitCheckoutHelper(
  deps: PosRuntimeDeps,
  id: number,
  input: SplitCheckoutOrderRequest,
  cashierId: number,
  sessionId?: string,
  attempt = 0,
  extraLockOrderIds: number[] = [],
) {
  const parsed = parseRequest(SplitCheckoutOrderRequestSchema, input);
  const qrService = deps.getQrService();

  let result: {
    isFullCheckout: boolean;
    paidOrderId: number;
    paidOrderCode: string;
    sourceOrderCode: string;
    tableLabel: string | null;
    wasDetached?: boolean;
    tableHoldStatus?: TableHoldStatus;
    tableOutcome?: { tableBecameAvailable: boolean; promotedOrderId: number | null } | null;
    sourceTotalBefore: number;
    cashAmountNum: number;
    transferAmountNum: number;
    splitItemsForAudit: Array<{
      productId: number;
      name: string;
      quantity: number;
      unitPrice: Prisma.Decimal;
      modifiersSnapshot: unknown;
      itemNote: string | null;
      isTakeaway?: boolean;
    }>;
    remainingOrderId: number | null;
    remainingTotalAmount: number;
    paidSubtotalAmount: number;
    paidDiscountAmount: number;
    discountLabel: string | null;
    paidTotalAmount: number;
    paidAt: Date;
    splitQuoteId: string | undefined;
    paymentAccountId: number | null;
    tableId: number | null;
    status: 'PAID' | 'SERVING';
    cashDrawerGranted: boolean;
  };
  try {
    result = await deps.prisma.$transaction(async (tx) => {
      const lockIds = [...new Set([id, ...extraLockOrderIds])];
      // Read the current table only after any concurrent transfer has released the order lock.
      await lockOrders(tx, lockIds);
      const lockedSet = new Set(lockIds);
      const snapshot = await tx.order.findUnique({
        where: { id },
        select: { id: true, tableId: true },
      });
      if (!snapshot) throw new NotFoundException({ message: 'Không tìm thấy đơn hàng' });

      if (snapshot.tableId !== null) await lockTables(tx, [snapshot.tableId]);

      const order = await tx.order.findUnique({
        where: { id },
        include: {
          table: { select: { id: true, name: true } },
          items: {
            orderBy: [{ batchNo: 'asc' }, { id: 'asc' }],
            include: { product: { select: { id: true, name: true, categoryId: true, station: true } } },
          },
        },
      }) as OrderRow | null;
      if (!order) throw new NotFoundException({ message: 'Không tìm thấy đơn hàng' });
      if (order.status !== 'SERVING' || order.tableSeatState === 'QUEUED') {
        throw posConflict('POS_ORDER_NOT_ACTIVE', 'Chỉ có thể tách thanh toán cho đơn đang phục vụ');
      }
    if (!canSplitOrderItems(order.items)) {
      throw posConflict(
        ErrorCodes.POS_SPLIT_REQUIRES_MULTIPLE_ITEMS,
        'Đơn hàng cần có từ 2 phần món trở lên mới có thể tách đơn',
      );
    }

    const split = resolveSplitSelection(order, parsed.items);
    const { total: splitTotal, isFullSelection } = split;

    if (parsed.holdTableAfterPayment === true) {
      if (
        !isFullSelection ||
        order.orderType !== 'DINE_IN' ||
        order.tableSeatState !== 'SEATED' ||
        order.tableId === null
      ) {
        throw new UnprocessableEntityException({
          code: 'VALIDATION_FAILED',
          message: 'Chỉ áp dụng giữ bàn khi thanh toán toàn bộ phần còn lại của đơn tại bàn',
        });
      }
    }

    const existingHeldOrder =
      isFullSelection && order.tableId !== null
        ? await findHeldPaidOrderForTable(tx, order.tableId, order.id)
        : null;
    if (existingHeldOrder && !lockedSet.has(existingHeldOrder.id)) {
      throw new RetryWithLockedOrders([existingHeldOrder.id]);
    }
    if (isFullSelection && parsed.holdTableAfterPayment !== true) {
      await ensureQueuedOrderLockedForLeave(tx, order.tableId, order, lockedSet);
    }

    const splitTotalCents = toCents(splitTotal);
    let cashCents = 0;
    let transferCents = 0;
    if (parsed.paymentMethod === 'CASH') {
      if (parsed.cashAmount > 0 && toCents(parsed.cashAmount) !== splitTotalCents) {
        throw posConflict(
          ErrorCodes.POS_CONCURRENT_MODIFICATION,
          'Tổng tiền tách đơn đã thay đổi, vui lòng tải lại hoá đơn trước khi thanh toán',
        );
      }
      cashCents = splitTotalCents;
    } else if (parsed.paymentMethod === 'TRANSFER') {
      if (parsed.transferAmount > 0 && toCents(parsed.transferAmount) !== splitTotalCents) {
        throw posConflict(ErrorCodes.POS_SPLIT_QUOTE_CHANGED, 'Số tiền chuyển khoản đã thay đổi. Hãy đối chiếu khoản thu trước khi thanh toán.');
      }
      transferCents = splitTotalCents;
    } else {
      cashCents = toCents(parsed.cashAmount);
      transferCents = toCents(parsed.transferAmount);
      if (cashCents <= 0 || transferCents <= 0 || cashCents + transferCents !== splitTotalCents) {
        throw new UnprocessableEntityException({
          code: 'VALIDATION_FAILED',
          message: 'Tiền mặt và chuyển khoản phải lớn hơn 0 và cộng lại bằng tổng tiền tách đơn',
        });
      }
    }

    const paidAt = new Date();
    const transferAmount = fromCents(transferCents);
    if (isFullSelection) {
      await ensureQueuedOrderLockedForLeave(tx, order.tableId, order, lockedSet);
    }

    const existingSnap = split.discountSnapshot;
    const shouldConsumeUsage =
      order.discountId !== null &&
      order.discountId !== undefined &&
      split.discountAmount.gt(0) &&
      !existingSnap?.splitConsumedUsage;
    if (shouldConsumeUsage) {
      await tx.$queryRaw`SELECT id FROM discounts WHERE id = ${order.discountId} ORDER BY id ASC FOR UPDATE`;
      const affectedRows = await tx.$executeRaw`
        UPDATE discounts
        SET used_count = used_count + 1, updated_at = NOW()
        WHERE id = ${order.discountId}
          AND (usage_limit IS NULL OR used_count < usage_limit)
      `;
      if (Number(affectedRows) === 0) {
        throw posConflict(
          ErrorCodes.DISCOUNT_USAGE_EXHAUSTED,
          'Mã giảm giá đã hết lượt sử dụng trong lúc chờ thanh toán',
        );
      }
    }

    const quote = await consumeSplitPaymentQuote(tx, id, split, parsed, transferAmount, paidAt);
    let resolvedPaymentAccountId = quote?.paymentAccountId ?? null;
    if (resolvedPaymentAccountId === null && parsed.paymentMethod !== 'CASH') {
      resolvedPaymentAccountId = isFullSelection && order.paymentAccountId
        ? order.paymentAccountId
        : (await qrService.selectForAmount(tx, transferAmount, paidAt)).account.id;
    }

    const splitItemsForAudit = split.selections.map(({ item, quantity }) => ({
      productId: item.productId,
      name: item.product?.name ?? `Món #${item.productId}`,
      quantity,
      unitPrice: item.unitPrice,
      modifiersSnapshot: item.modifiersSnapshot,
      itemNote: item.itemNote,
      isTakeaway: (item as { isTakeaway?: boolean }).isTakeaway,
    }));
    const sourceTableLabel = order.table?.name ?? (order.orderType === 'TAKEAWAY' ? formatOrderTakeawayLabel(order.takeawayNumber, order.takeawayLabelFormat) : null);
    const sourceTotalBefore = toMoneyNumber(order.totalAmount);
    const cashAmountNum = fromCents(cashCents).toNumber();
    const transferAmountNum = transferAmount.toNumber();
    const paidSubtotalAmount = split.subtotal.toNumber();
    const paidDiscountAmount = split.discountAmount.toNumber();
    const discountLabel = existingSnap ? (existingSnap.code ?? existingSnap.name) : null;

    if (isFullSelection) {
      const nextFullSnapshot =
        existingSnap && shouldConsumeUsage
          ? ({ ...existingSnap, splitConsumedUsage: true } as unknown as Prisma.InputJsonValue)
          : undefined;
      const tableHoldStatus: TableHoldStatus | undefined =
        order.orderType === 'DINE_IN' &&
        order.tableSeatState === 'SEATED' &&
        order.tableId !== null &&
        parsed.holdTableAfterPayment === true
          ? 'HOLDING'
          : undefined;
      if (existingHeldOrder) {
        await releaseHeldPaidOrderInTx(tx, existingHeldOrder.id, cashierId, paidAt);
      }
      await tx.order.update({
        where: { id: order.id },
        data: {
          status: 'PAID',
          paymentMethod: parsed.paymentMethod,
          paymentAccountId: resolvedPaymentAccountId,
          cashAmount: fromCents(cashCents),
          transferAmount: fromCents(transferCents),
          subtotalAmount: split.subtotal,
          discountAmount: split.discountAmount,
          totalAmount: split.total,
          ...(nextFullSnapshot !== undefined ? { discountSnapshot: nextFullSnapshot } : {}),
          ...(tableHoldStatus !== undefined ? { tableHoldStatus } : {}),
          paidAt,
          cashierId,
        },
      });
      const cashDrawerGranted = await grantCheckoutDrawer(tx, order.id, parsed.cashDrawer, sessionId, cashCents, paidAt);
      let tableOutcome: { tableBecameAvailable: boolean; promotedOrderId: number | null } | null = null;
      if (order.tableId !== null) {
        if (tableHoldStatus === 'HOLDING') {
          await tx.diningTable.updateMany({
            where: { id: order.tableId, activeOrderId: order.id },
            data: { status: 'OCCUPIED', activeOrderId: null },
          });
        } else {
          const outcome = await releaseOrPromoteTable(tx, order.tableId, order, lockedSet);
          tableOutcome = {
            tableBecameAvailable: outcome.tableBecameAvailable,
            promotedOrderId: outcome.promotedOrderId,
          };
        }
      }
      return {
        isFullCheckout: true,
        paidOrderId: order.id,
        paidOrderCode: order.orderCode,
        sourceOrderCode: order.orderCode,
        tableLabel: sourceTableLabel,
        wasDetached: order.tableSeatState === 'DETACHED',
        tableHoldStatus,
        tableOutcome,
        sourceTotalBefore,
        cashAmountNum,
        transferAmountNum,
        splitItemsForAudit,
        remainingOrderId: null,
        remainingTotalAmount: 0,
        paidSubtotalAmount,
        paidDiscountAmount,
        discountLabel,
        paidTotalAmount: splitTotal.toNumber(),
        paidAt,
        splitQuoteId: quote?.id,
        paymentAccountId: resolvedPaymentAccountId,
        tableId: order.tableId,
        status: 'PAID' as const,
        cashDrawerGranted,
      };
    }

    const day = businessDay(paidAt);
    await lockOrderSequence(tx, day.key);
    const splitOrderCode = await nextOrderCode(tx, day);
    const splitTakeawayNumber =
      order.orderType === 'TAKEAWAY' ? await allocateTakeawayNumber(tx, paidAt) : null;
    const splitTakeawayLabelFormat =
      order.orderType === 'TAKEAWAY'
        ? (normalizeTakeawayLabelFormat(order.takeawayLabelFormat) ?? await resolveStoreTakeawayLabelFormat(tx))
        : null;

    const rootOrderId = existingSnap?.splitRootOrderId ?? order.id;
    const hasChildDiscount = existingSnap !== null && split.discountAmount.gt(0);
    const nextConsumedUsage = Boolean(existingSnap?.splitConsumedUsage || shouldConsumeUsage);
    const childDiscountSnapshot: DiscountSnapshot | null = hasChildDiscount
      ? {
          ...existingSnap,
          splitRootOrderId: rootOrderId,
          splitConsumedUsage: nextConsumedUsage,
        }
      : null;

    const paidOrder = await tx.order.create({
      data: {
        orderCode: splitOrderCode,
        orderType: order.orderType as 'DINE_IN' | 'TAKEAWAY',
        orderSource: 'POS_COUNTER',
        tableId: order.orderType === 'DINE_IN' ? order.tableId : null,
        takeawayNumber: splitTakeawayNumber,
        takeawayLabelFormat: splitTakeawayLabelFormat,
        tableSeatState: order.orderType === 'TAKEAWAY' ? 'NONE' : (order.tableSeatState ?? 'SEATED'),
        tableReleasedAt: order.orderType === 'TAKEAWAY' ? null : (order.tableReleasedAt ?? null),
        status: 'PAID',
        paymentMethod: parsed.paymentMethod,
        paymentAccountId: resolvedPaymentAccountId,
        cashAmount: fromCents(cashCents),
        transferAmount: fromCents(transferCents),
        subtotalAmount: split.subtotal,
        discountAmount: split.discountAmount,
        discountId: hasChildDiscount ? (order.discountId ?? null) : null,
        discountSnapshot: childDiscountSnapshot
          ? (childDiscountSnapshot as unknown as Prisma.InputJsonValue)
          : Prisma.JsonNull,
        totalAmount: split.total,
        cashierId,
        note: `Tách thanh toán từ đơn ${order.orderCode}`,
        createdAt: paidAt,
        openedAt: order.openedAt ?? order.createdAt,
        paidAt,
      },
    });

    for (const { item, quantity: selectedQty } of split.selections) {
      if (selectedQty === item.quantity) {
        await tx.orderItem.update({
          where: { id: item.id },
          data: { orderId: paidOrder.id },
        });
      } else {
        await tx.orderItem.update({
          where: { id: item.id },
          data: { quantity: item.quantity - selectedQty },
        });
        await tx.orderItem.create({
          data: {
            orderId: paidOrder.id,
            productId: item.productId,
            quantity: selectedQty,
            unitPrice: item.unitPrice,
            modifiersSnapshot: (item.modifiersSnapshot ?? []) as Prisma.InputJsonValue,
            itemNote: item.itemNote,
            batchNo: item.batchNo,
            ...(item.itemSource ? { itemSource: item.itemSource } : {}),
            ...(item.isTakeaway ? { isTakeaway: true } : {}),
            kitchenStatus: item.kitchenStatus as 'NEW' | 'PRINTED',
          },
        });
      }
    }

    let nextParentSnapshot: DiscountSnapshot | null = null;
    if (existingSnap) {
      nextParentSnapshot = {
        ...existingSnap,
        splitRootOrderId: rootOrderId,
        ...(nextConsumedUsage ? { splitConsumedUsage: true } : {}),
        ...(existingSnap.hasDiscountedSplit || hasChildDiscount ? { hasDiscountedSplit: true } : {}),
      };
      if (split.discountCalc.nextRemainingFixedAmount !== null) {
        nextParentSnapshot.remainingFixedAmount = split.discountCalc.nextRemainingFixedAmount;
      } else {
        delete nextParentSnapshot.remainingFixedAmount;
      }
      if (split.discountCalc.nextRemainingMaxDiscountAmount !== null) {
        nextParentSnapshot.remainingMaxDiscountAmount = split.discountCalc.nextRemainingMaxDiscountAmount;
      } else {
        delete nextParentSnapshot.remainingMaxDiscountAmount;
      }
      if (split.discountCalc.nextSplitCommittedEligibleSubtotal > 0) {
        nextParentSnapshot.splitCommittedEligibleSubtotal =
          split.discountCalc.nextSplitCommittedEligibleSubtotal;
      } else {
        delete nextParentSnapshot.splitCommittedEligibleSubtotal;
      }
    }
    const remainingTotals = await recomputeOrderTotals(
      tx,
      order.id,
      nextParentSnapshot,
      nextParentSnapshot
        ? { discountSnapshot: nextParentSnapshot as unknown as Prisma.InputJsonValue }
        : {},
    );
    const cashDrawerGranted = await grantCheckoutDrawer(tx, paidOrder.id, parsed.cashDrawer, sessionId, cashCents, paidAt);

    return {
      isFullCheckout: false,
      paidOrderId: paidOrder.id,
      paidOrderCode: paidOrder.orderCode,
      sourceOrderCode: order.orderCode,
      tableLabel: sourceTableLabel,
      sourceTotalBefore,
      cashAmountNum,
      transferAmountNum,
      splitItemsForAudit,
      remainingOrderId: order.id,
      remainingTotalAmount: remainingTotals.totalDecimal.toNumber(),
      paidSubtotalAmount,
      paidDiscountAmount,
      discountLabel,
      paidTotalAmount: splitTotal.toNumber(),
      paidAt,
      splitQuoteId: quote?.id,
      paymentAccountId: resolvedPaymentAccountId,
      tableId: order.tableId,
      status: 'SERVING' as const,
      cashDrawerGranted,
    };
  });
  } catch (error) {
    if (error instanceof RetryWithLockedOrders && attempt < 15) {
      return splitCheckoutHelper(deps, id, input, cashierId, sessionId, attempt + 1, [
        ...new Set([...extraLockOrderIds, ...error.extraLockOrderIds]),
      ]);
    }
    throw error;
  }

  if (result.isFullCheckout) {
    deps.gateway.emitOrderStatusUpdated(id, {
      orderId: id,
      status: 'PAID',
      paidAt: result.paidAt.toISOString(),
      ...(result.tableHoldStatus !== undefined ? { tableHoldStatus: result.tableHoldStatus } : {}),
    });
    if (result.tableId !== null && result.tableHoldStatus === 'HOLDING') {
      deps.gateway.emitTableAvailabilityChanged?.({
        tableId: result.tableId,
        reason: 'HELD_AFTER_PAID',
        availableForNewGuest: false,
        timestamp: result.paidAt.toISOString(),
      });
    } else if (result.tableId !== null && result.tableOutcome && (result.tableOutcome.tableBecameAvailable || result.tableOutcome.promotedOrderId)) {
      deps.gateway.emitTableAvailabilityChanged?.({
        tableId: result.tableId,
        reason: result.tableOutcome.promotedOrderId ? 'QUEUED_PROMOTED' : 'PAID',
        availableForNewGuest: result.tableOutcome.tableBecameAvailable,
        timestamp: result.paidAt.toISOString(),
      });
    }
  } else {
    deps.gateway.emitOrderStatusUpdated?.(id, {
      orderId: id,
      status: 'SERVING',
    });
  }
  deps.gateway.emitTableGridSync({
    orderId: id,
    tableId: result.tableId,
    status: result.status,
  });
  deps.gateway.emitInvoicesUpdated?.({ reason: 'split_checkout', orderId: result.paidOrderId });
  deps.gateway.emitCashflowUpdated?.({ reason: 'split_checkout', orderId: result.paidOrderId });
  deps.gateway.emitPaymentQrUpdated?.({ reason: 'split_checkout', orderId: result.paidOrderId });
  if (result.paidDiscountAmount > 0) {
    deps.gateway.emitDiscountsUpdated?.({ reason: 'split_checkout', orderId: result.paidOrderId });
  }
  const splitMethodLabel = formatPaymentMethodVi(parsed.paymentMethod);
  const paidFormatted = `${result.paidTotalAmount.toLocaleString('vi-VN')}đ`;
  const splitChanges: AuditChangeEntry[] = [];
  if (result.isFullCheckout) {
    addChange(splitChanges, `Trạng thái đơn (${result.sourceOrderCode})`, 'Đang phục vụ', 'Đã thanh toán toàn bộ', {
      group: 'Trạng thái',
      kind: 'status',
    });
    if (result.tableLabel && result.tableId !== null) {
      addChange(splitChanges, 'Trạng thái bàn', `${result.tableLabel} (Có khách)`, `${result.tableLabel} (Bàn trống)`, {
        group: 'Trạng thái',
        kind: 'status',
      });
    }
  } else {
    addCreateField(
      splitChanges,
      'Hoá đơn tách mới',
      `${result.paidOrderCode} (Đã thanh toán · ${paidFormatted})`,
      { group: 'Trạng thái', kind: 'status' },
    );
    addChange(
      splitChanges,
      `Tổng tiền đơn gốc (${result.sourceOrderCode})`,
      formatAuditMoney(result.sourceTotalBefore),
      formatAuditMoney(result.remainingTotalAmount),
      { group: 'Trạng thái', kind: 'money' },
    );
  }
  addChange(splitChanges, 'Phương thức thanh toán', 'Chưa thanh toán', splitMethodLabel, { group: 'Thanh toán' });
  if (result.paidDiscountAmount > 0) {
    addChange(
      splitChanges,
      'Ưu đãi giảm giá',
      '0đ',
      `Tạm tính ${formatAuditMoney(result.paidSubtotalAmount)} · Giảm ${result.discountLabel ? `${result.discountLabel} ` : ''}-${formatAuditMoney(result.paidDiscountAmount)}`,
      { group: 'Thanh toán', kind: 'money' },
    );
  }
  if (result.cashAmountNum > 0) {
    addChange(splitChanges, 'Tiền mặt thu', '0đ', formatAuditMoney(result.cashAmountNum), {
      group: 'Thanh toán',
      kind: 'money',
    });
  }
  if (result.transferAmountNum > 0) {
    addChange(splitChanges, 'Chuyển khoản QR', '0đ', formatAuditMoney(result.transferAmountNum), {
      group: 'Thanh toán',
      kind: 'money',
    });
  }
  if (result.splitItemsForAudit.length > 0) {
    const itemsText = formatOrderItemsForAudit(result.splitItemsForAudit);
    addChange(splitChanges, `Món tách thanh toán (${result.splitItemsForAudit.length} dòng)`, itemsText, `Đã thanh toán (${result.paidOrderCode})`, {
      group: 'Danh sách món',
      kind: 'list',
      collapsible: result.splitItemsForAudit.length > 5,
    });
  }
  await deps.auditLogService?.record({
    module: 'POS',
    action: 'Tách thanh toán',
    detail: `${result.paidOrderCode} (${splitMethodLabel} - ${paidFormatted})`,
    message: `tách thanh toán hoá đơn ${result.paidOrderCode} qua ${splitMethodLabel} (số tiền ${paidFormatted})`,
    actor: cashierId,
    metadata: buildAuditMetadata({
      operationType: 'STATE_CHANGE',
      subject: [result.paidOrderCode, result.tableLabel].filter(Boolean).join(' · '),
      changes: splitChanges,
      extra: {
        orderId: id,
        paidOrderId: result.paidOrderId,
        orderCode: result.paidOrderCode,
        ...(result.tableLabel ? { tableLabel: result.tableLabel } : {}),
        paymentMethodLabel: splitMethodLabel,
        totalAmount: result.paidTotalAmount,
        ...(result.splitQuoteId ? { splitQuoteId: result.splitQuoteId } : {}),
        ...(result.paymentAccountId !== null ? { paymentAccountId: result.paymentAccountId } : {}),
      },
    }),
  });

  return {
    isFullCheckout: result.isFullCheckout,
    paidOrderId: result.paidOrderId,
    paidOrderCode: result.paidOrderCode,
    remainingOrderId: result.remainingOrderId,
    remainingTotalAmount: result.remainingTotalAmount,
    paidSubtotalAmount: result.paidSubtotalAmount,
    paidDiscountAmount: result.paidDiscountAmount,
    paidTotalAmount: result.paidTotalAmount,
    paidAt: result.paidAt.toISOString(),
    status: result.status,
    ...(result.tableHoldStatus !== undefined ? { tableHoldStatus: result.tableHoldStatus } : {}),
    ...(result.cashDrawerGranted ? { cashDrawerGranted: true } : {}),
  };
}
