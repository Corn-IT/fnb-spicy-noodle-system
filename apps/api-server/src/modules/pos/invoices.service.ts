import { createHash, randomUUID } from 'node:crypto';
import { ConflictException, Inject, Injectable, NotFoundException, Optional, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  ErrorCodes,
  InvoiceFilterQuerySchema,
  OrderDetailResponseSchema,
  ReviewInvoicePaymentEditSchema,
  StoredPendingPaymentEditSchema,
  UpdateInvoicePaymentMethodSchema,
  VoidInvoiceRequestSchema,
  extractModifierDisplayLabels,
  extractPricedModifierLabels,
  formatAuditMoney,
  parseTakeawayLabelNumber,
  type AuditChangeEntry,
  type AuditContextEntry,
  type AuthPrincipal,
  type InvoiceFilterQuery,
  type PendingPaymentEdit,
  type ReviewInvoicePaymentEditInput,
  type UpdateInvoicePaymentMethodInput,
  type VoidInvoiceRequest,
} from '@fnb/shared';
import { AuditLogService, formatPaymentMethodVi } from '../../common/audit/audit-log.service';
import { isSystemAccountRequest } from '../../common/context/request-context';
import {
  addChange,
  addContext,
  buildAuditMetadata,
  formatOrderItemsForAudit,
  toMoneyNumber,
} from '../../common/audit/audit-change.util';
import { PrismaService } from '../../common/prisma/prisma.service';
import { buildIyFallbackKeywords, queryMatchingIdsBySearchNorm } from '../../common/utils/search-normalize.util';
import { recalculateSettledCashflowsForTimestamp } from '../../common/utils/cashflow-settlement.util';
import {
  formatOrderTakeawayLabel,
  normalizeTakeawayLabelFormat,
} from '../../common/utils/takeaway-format.util';
import { PaymentQrService } from '../payment-qr/payment-qr.service';
import { PosSocketGateway } from '../../gateways/pos-socket.gateway';
import {
  RetryWithLockedOrders,
  findQueuedOrderForTable,
  lockOrders,
  lockTables,
} from './helpers/pos-shared.helper';
import { extractDiscountSnapshot } from './order-totals.helper';

function readPendingPaymentEdit(orderId: number, raw: unknown): PendingPaymentEdit | null {
  const parsed = StoredPendingPaymentEditSchema.safeParse(raw);
  if (!parsed.success) return null;
  const pending = parsed.data;
  // Existing proposals predate stored versions. Hash the validated fields in schema order.
  const reviewVersion = pending.reviewVersion
    ?? `legacy-${createHash('sha256').update(JSON.stringify([orderId, pending])).digest('hex')}`;
  return { ...pending, reviewVersion };
}

@Injectable()
export class InvoicesService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Optional() @Inject(AuditLogService) private readonly auditLogService?: AuditLogService,
    @Optional() @Inject(PaymentQrService) private readonly paymentQrService?: PaymentQrService,
    @Optional() @Inject(PosSocketGateway) private readonly posSocketGateway?: PosSocketGateway,
  ) {}

  private async resolvePaymentAccountIdForEdit(
    tx: Prisma.TransactionClient,
    currentPaymentAccountId: number | null | undefined,
    targetPaymentMethod: string,
    transferAmount: Prisma.Decimal,
    paidAt: Date | null | undefined,
  ): Promise<number | null | undefined> {
    if (targetPaymentMethod === 'CASH') return null;
    if (currentPaymentAccountId) return currentPaymentAccountId;
    const txWithQr = tx as unknown as { paymentAccount?: { findMany?: unknown } };
    if (typeof txWithQr.paymentAccount?.findMany !== 'function') return undefined;
    const qrService = this.paymentQrService ?? new PaymentQrService(this.prisma, this.auditLogService);
    const selection = await qrService.selectForAmount(tx, transferAmount, paidAt ?? new Date());
    return selection.account.id;
  }

  async list(input: InvoiceFilterQuery) {
    const parsed = InvoiceFilterQuerySchema.safeParse(input);
    if (!parsed.success) {
      throw new UnprocessableEntityException({
        code: 'VALIDATION_FAILED',
        message: 'Bộ lọc hoá đơn không hợp lệ',
        details: { fieldErrors: parsed.error.flatten().fieldErrors },
      });
    }
    const { page, limit, fromDate, toDate, keyword, searchField, discountCode, paymentMethod, orderType, sortBy, sortDir } = parsed.data;
    const resolvedSortBy = sortBy ?? 'paidAt';
    const resolvedSortDir = sortDir ?? 'desc';
    const orderBy: Prisma.OrderOrderByWithRelationInput[] =
      resolvedSortBy === 'orderCode'
        ? [{ orderCode: resolvedSortDir }, { id: resolvedSortDir }]
        : [
            { paidAt: { sort: resolvedSortDir, nulls: 'last' } },
            { createdAt: resolvedSortDir },
            { id: resolvedSortDir },
          ];
    const today = this.businessDate(new Date());
    const rangeStart = this.dateAtVietnamMidnight(fromDate ?? today);
    const rangeEnd = new Date(this.dateAtVietnamMidnight(toDate ?? today).getTime() + 24 * 60 * 60 * 1000);

    const andConditions: Prisma.OrderWhereInput[] = [
      {
        OR: [
          { createdAt: { gte: rangeStart, lt: rangeEnd } },
          { paidAt: { gte: rangeStart, lt: rangeEnd } },
        ],
      },
    ];

    andConditions.push({ status: 'PAID' });
    if (paymentMethod) andConditions.push({ paymentMethod });
    if (orderType) andConditions.push({ orderType });
    if (discountCode) {
      andConditions.push({
        discount: { is: { code: { contains: discountCode.trim(), mode: 'insensitive' as const } } },
      });
    }

    const resolvedSearchField = searchField ?? (keyword ? 'order_code' : undefined);
    if (keyword && resolvedSearchField) {
      const contains = { contains: keyword, mode: 'insensitive' as const };
      if (resolvedSearchField === 'order_code') {
        andConditions.push({ orderCode: contains });
      } else if (resolvedSearchField === 'note') {
        andConditions.push({ note: contains });
      } else if (resolvedSearchField === 'discount_code') {
        andConditions.push({ discount: { is: { code: { contains: keyword.trim(), mode: 'insensitive' as const } } } });
      } else {
        const digitsOnly = keyword.replace(/\D/g, '');
        const parsedDigits = digitsOnly ? parseInt(digitsOnly, 10) : NaN;
        const parsedLabelNum = parseTakeawayLabelNumber(keyword);
        const resolvedTakeawayNum = parsedLabelNum ?? (!isNaN(parsedDigits) ? parsedDigits : null);
        const isTakeawayKeyword = /mang\s*v[eề]|takeaway/i.test(keyword);
        const matchedTableIds = await queryMatchingIdsBySearchNorm(
          this.prisma,
          'dining_tables',
          ['name'],
          keyword,
        );
        const tableConditions: Prisma.OrderWhereInput[] =
          matchedTableIds !== null
            ? [{ tableId: { in: matchedTableIds } }]
            : buildIyFallbackKeywords(keyword).map((v) => ({
                table: { is: { name: { contains: v, mode: 'insensitive' as const } } },
              }));
        andConditions.push({
          OR: [
            ...tableConditions,
            ...(isTakeawayKeyword ? [{ orderType: 'TAKEAWAY' as const }] : []),
            ...(resolvedTakeawayNum !== null ? [{ orderType: 'TAKEAWAY' as const, takeawayNumber: resolvedTakeawayNum }] : []),
          ],
        });
      }
    }

    const where: Prisma.OrderWhereInput = { AND: andConditions };

    const [total, orders, aggregateResult] = await Promise.all([
      this.prisma.order.count({ where }),
      this.prisma.order.findMany({
        where,
        orderBy,
        skip: (page - 1) * limit,
        take: limit,
        include: { table: { select: { id: true, name: true } } },
      }),
      typeof this.prisma.order?.aggregate === 'function'
        ? this.prisma.order.aggregate({
            where,
            _sum: {
              totalAmount: true,
              cashAmount: true,
              transferAmount: true,
              discountAmount: true,
            },
          })
        : Promise.resolve(null),
    ]);

    const totalPaidAmount = aggregateResult?._sum?.totalAmount?.toNumber()
      ?? orders.reduce((sum, order) => sum + order.totalAmount.toNumber(), 0);
    const totalCashAmount = aggregateResult?._sum?.cashAmount?.toNumber() ?? 0;
    const totalTransferAmount = aggregateResult?._sum?.transferAmount?.toNumber() ?? 0;
    const totalDiscountAmount = (aggregateResult?._sum as { discountAmount?: Prisma.Decimal | null } | undefined)?.discountAmount?.toNumber() ?? 0;

    return {
      page,
      limit,
      total,
      summary: {
        totalPaidAmount,
        totalCashAmount,
        totalTransferAmount,
        totalDiscountAmount,
        paidCount: total,
      },
      items: orders.map((order) => {
        const rec = order as typeof order & {
          cashAmount?: Prisma.Decimal;
          transferAmount?: Prisma.Decimal;
          subtotalAmount?: Prisma.Decimal;
          discountAmount?: Prisma.Decimal;
          discountId?: number | null;
          discountSnapshot?: Prisma.JsonValue | null;
          pendingPaymentEdit?: Prisma.JsonValue | null;
          takeawayLabelFormat?: string | null;
        };
        const takeawayLabelFormat = order.orderType === 'TAKEAWAY'
          ? (normalizeTakeawayLabelFormat(rec.takeawayLabelFormat) ?? 'NUMBER')
          : null;
        return {
          orderId: order.id,
          orderCode: order.orderCode,
          orderType: order.orderType,
          tableId: order.tableId,
          tableLabel: order.orderType === 'TAKEAWAY' && order.takeawayNumber !== null
            ? formatOrderTakeawayLabel(order.takeawayNumber, takeawayLabelFormat)
            : order.table?.name ?? null,
          takeawayNumber: order.takeawayNumber,
          takeawayLabelFormat,
          status: order.status,
          paymentMethod: order.paymentMethod,
          cashAmount: rec.cashAmount ? rec.cashAmount.toNumber() : 0,
          transferAmount: rec.transferAmount ? rec.transferAmount.toNumber() : 0,
          subtotalAmount: rec.subtotalAmount ? rec.subtotalAmount.toNumber() : order.totalAmount.toNumber(),
          discountAmount: rec.discountAmount ? rec.discountAmount.toNumber() : 0,
          discountId: rec.discountId ?? null,
          discountSnapshot: extractDiscountSnapshot(rec.discountSnapshot),
          totalAmount: order.totalAmount.toNumber(),
          createdAt: order.createdAt.toISOString(),
          paidAt: order.paidAt?.toISOString() ?? null,
          note: order.note,
          pendingPaymentEdit: order.status === 'PAID' ? readPendingPaymentEdit(order.id, rec.pendingPaymentEdit) : null,
        };
      }),
    };
  }

  async get(id: number) {
    const order = await this.prisma.order.findUnique({
      where: { id },
      include: {
        table: { select: { id: true, name: true } },
        items: {
          orderBy: [{ batchNo: 'asc' }, { id: 'asc' }],
          include: { product: { select: { id: true, name: true } } },
        },
      },
    });
    if (!order) throw new NotFoundException({ message: 'Không tìm thấy hoá đơn' });

    const takeawayLabelFormat = order.orderType === 'TAKEAWAY'
      ? (normalizeTakeawayLabelFormat((order as { takeawayLabelFormat?: unknown }).takeawayLabelFormat) ?? 'NUMBER')
      : null;

    return OrderDetailResponseSchema.parse({
      orderId: order.id,
      orderCode: order.orderCode,
      orderType: order.orderType,
      orderSource: order.orderSource,
      tableId: order.tableId,
      tableLabel: order.orderType === 'TAKEAWAY' && order.takeawayNumber !== null
        ? formatOrderTakeawayLabel(order.takeawayNumber, takeawayLabelFormat)
        : order.table?.name ?? null,
      takeawayNumber: order.takeawayNumber,
      takeawayLabelFormat,
      status: order.status,
      paymentMethod: order.paymentMethod,
      cashAmount: order.cashAmount.toNumber(),
      transferAmount: order.transferAmount.toNumber(),
      subtotalAmount: (() => {
        const raw = (order as { subtotalAmount?: Prisma.Decimal }).subtotalAmount;
        return raw ? raw.toNumber() : order.totalAmount.toNumber();
      })(),
      discountAmount: (() => {
        const raw = (order as { discountAmount?: Prisma.Decimal }).discountAmount;
        return raw ? raw.toNumber() : 0;
      })(),
      discountId: (order as { discountId?: number | null }).discountId ?? null,
      discountSnapshot: extractDiscountSnapshot((order as { discountSnapshot?: unknown }).discountSnapshot),
      totalAmount: order.totalAmount.toNumber(),
      note: order.note,
      createdAt: order.createdAt.toISOString(),
      openedAt: (order.openedAt ?? order.createdAt).toISOString(),
      paidAt: order.paidAt?.toISOString() ?? null,
      pendingPaymentEdit: order.status === 'PAID' ? readPendingPaymentEdit(order.id, order.pendingPaymentEdit) : null,
      tableTransferLogs: Array.isArray(order.tableTransferLogs) ? order.tableTransferLogs : [],
      items: order.items.map((item) => ({
        id: item.id,
        productId: item.productId,
        name: item.product.name,
        quantity: item.quantity,
        unitPrice: item.unitPrice.toNumber(),
        lineTotal: item.unitPrice.mul(item.quantity).toNumber(),
        modifiers: extractModifierDisplayLabels(item.modifiersSnapshot),
        pricedModifiers: extractPricedModifierLabels(item.modifiersSnapshot),
        itemNote: item.itemNote,
        batchNo: item.batchNo,
        kitchenStatus: item.kitchenStatus,
        ...((item as { isTakeaway?: boolean }).isTakeaway ? { isTakeaway: true } : {}),
      })),
    });
  }

  async reprint(id: number, actor: AuthPrincipal) {
    const detail = await this.get(id);
    if (detail.status !== 'PAID') {
      throw new ConflictException({
        code: detail.status === 'VOIDED' ? 'POS_INVOICE_VOIDED' : 'POS_ORDER_NOT_ACTIVE',
        message:
          detail.status === 'VOIDED'
            ? 'Không thể in lại hoá đơn đã huỷ (VOIDED)'
            : 'Chỉ được phép in lại hoá đơn đã thanh toán',
      });
    }
    const context: AuditContextEntry[] = [];
    addContext(context, 'Mã hoá đơn', detail.orderCode, { group: 'Thông tin hoá đơn' });
    if (detail.tableLabel) {
      addContext(context, 'Vị trí / Hình thức', detail.tableLabel, { group: 'Thông tin hoá đơn' });
    }
    addContext(context, 'Phương thức thanh toán', formatPaymentMethodVi(detail.paymentMethod), {
      group: 'Thông tin hoá đơn',
    });
    addContext(context, 'Tổng thanh toán', formatAuditMoney(detail.totalAmount), {
      group: 'Thông tin hoá đơn',
      kind: 'money',
    });
    addContext(context, 'Số lượng dòng món', `${detail.items.length} dòng món`, {
      group: 'Thông tin hoá đơn',
    });
    await this.auditLogService?.record({
      module: 'INVOICES',
      action: 'In lại hoá đơn',
      detail: detail.orderCode,
      message: `in lại hoá đơn ${detail.orderCode}${detail.tableLabel ? ` (${detail.tableLabel})` : ''}`,
      actor: actor.id,
      metadata: buildAuditMetadata({
        operationType: 'EVENT',
        subject: [detail.orderCode, detail.tableLabel].filter(Boolean).join(' · '),
        context,
        extra: { orderId: id, orderCode: detail.orderCode, tableLabel: detail.tableLabel },
      }),
    });
    return detail;
  }

  async voidInvoice(
    id: number,
    input: VoidInvoiceRequest,
    actorId: number,
    attempt = 0,
    extraLockOrderIds: number[] = [],
  ): Promise<{
    orderId: number;
    orderCode: string;
    status: string;
    voidReason: string | null;
    syncedSettlementIds: number[];
  }> {
    const parsed = VoidInvoiceRequestSchema.safeParse(input);
    if (!parsed.success) {
      throw new UnprocessableEntityException({
        code: 'VALIDATION_FAILED',
        message: 'Lý do huỷ hoá đơn không hợp lệ',
        details: { fieldErrors: parsed.error.flatten().fieldErrors },
      });
    }

    let result: {
      order: { id: number; orderCode: string; status: string; voidReason: string | null };
      syncedSettlementIds: number[];
      tableLabel: string | null;
      tableId: number | null;
      releasedHoldTableEvent: {
        tableId: number;
        promotedOrderId: number | null;
        tableBecameAvailable: boolean;
      } | null;
      paymentMethod: string | null;
      totalAmount: number | null;
      cashAmount: number | null;
      transferAmount: number | null;
      refundedDiscount: boolean;
      items: Array<{
        productId: number;
        quantity: number;
        unitPrice: Prisma.Decimal;
        modifiersSnapshot: unknown;
        itemNote: string | null;
        isTakeaway?: boolean;
        product: { name: string };
      }>;
    };

    try {
      result = await this.prisma.$transaction(async (tx) => {
        const lockIds = [...new Set([id, ...extraLockOrderIds])].sort((a, b) => a - b);
        if (lockIds.length === 1 && lockIds[0] === id) {
          await tx.$queryRaw`SELECT id FROM orders WHERE id = ${id} ORDER BY id ASC FOR UPDATE`;
        } else {
          await lockOrders(tx, lockIds);
        }
        const lockedSet = new Set(lockIds);

        const existing = await tx.order.findUnique({
          where: { id },
          select: {
            id: true,
            orderCode: true,
            orderType: true,
            tableId: true,
            tableHoldStatus: true,
            takeawayNumber: true,
            takeawayLabelFormat: true,
            status: true,
            paidAt: true,
            paymentMethod: true,
            cashAmount: true,
            transferAmount: true,
            totalAmount: true,
            discountId: true,
            discountAmount: true,
            discountSnapshot: true,
            table: { select: { name: true } },
            items: {
              where: { kitchenStatus: { in: ['NEW', 'PRINTED'] } },
              include: { product: { select: { name: true } } },
              orderBy: { id: 'asc' },
            },
          },
        }) as {
          id: number;
          orderCode?: string;
          orderType?: string;
          tableId?: number | null;
          tableHoldStatus?: string | null;
          takeawayNumber?: number | null;
          takeawayLabelFormat?: string | null;
          status: string;
          paidAt?: Date | null;
          paymentMethod?: string | null;
          cashAmount?: Prisma.Decimal | null;
          transferAmount?: Prisma.Decimal | null;
          totalAmount?: Prisma.Decimal | null;
          discountId?: number | null;
          discountAmount?: Prisma.Decimal | null;
          discountSnapshot?: unknown;
          table?: { name: string } | null;
          items?: Array<{
            productId: number;
            quantity: number;
            unitPrice: Prisma.Decimal;
            modifiersSnapshot: unknown;
            itemNote: string | null;
            isTakeaway?: boolean;
            product: { name: string };
          }>;
        } | null;
        if (!existing) throw new NotFoundException({ message: 'Không tìm thấy hoá đơn' });
        if (existing.status !== 'PAID') {
          throw new ConflictException({ code: 'POS_ORDER_NOT_ACTIVE', message: 'Chỉ có thể huỷ hoá đơn đã thanh toán' });
        }

        const isVoidingHeldOrder =
          existing.tableHoldStatus === 'HOLDING' &&
          typeof existing.tableId === 'number';
        const heldTableId = isVoidingHeldOrder
          ? existing.tableId!
          : null;
        let queuedForReleasedHold: { id: number; status: string } | null = null;
        if (heldTableId !== null) {
          const queued = await findQueuedOrderForTable(tx, heldTableId, existing.id);
          if (queued && !lockedSet.has(queued.id)) {
            throw new RetryWithLockedOrders([queued.id]);
          }
          queuedForReleasedHold = queued;
        }

        const hasDiscountedAmount =
          existing.discountId !== null &&
          existing.discountId !== undefined &&
          Number(existing.discountAmount ?? 0) > 0;
        const existingSnap = extractDiscountSnapshot(existing.discountSnapshot);
        const rootId = existingSnap?.splitRootOrderId;

        if (hasDiscountedAmount && rootId !== undefined && rootId !== existing.id && !lockedSet.has(rootId)) {
          if (rootId > existing.id) {
            await tx.$queryRaw`SELECT id FROM orders WHERE id = ${rootId} ORDER BY id ASC FOR UPDATE`;
            lockedSet.add(rootId);
          } else {
            throw new RetryWithLockedOrders([rootId]);
          }
        }

        let refundedDiscount = false;
        if (hasDiscountedAmount) {
          await tx.$queryRaw`SELECT id FROM discounts WHERE id = ${existing.discountId} ORDER BY id ASC FOR UPDATE`;
          let otherPaidCount = 0;
          if (rootId !== undefined && typeof tx.order?.count === 'function') {
            otherPaidCount = await tx.order.count({
              where: {
                id: { not: existing.id },
                status: 'PAID',
                discountId: existing.discountId,
                discountAmount: { gt: 0 },
                discountSnapshot: { path: ['splitRootOrderId'], equals: rootId },
              },
            });
          }
          if (otherPaidCount === 0) {
            await tx.$executeRaw`
              UPDATE discounts
              SET used_count = GREATEST(used_count - 1, 0), updated_at = NOW()
              WHERE id = ${existing.discountId}
            `;
            refundedDiscount = true;

            if (rootId !== undefined && rootId !== existing.id) {
              const rootOrder = await tx.order.findUnique({
                where: { id: rootId },
                select: { id: true, status: true, discountId: true, discountSnapshot: true },
              });
              const rootSnap = extractDiscountSnapshot(rootOrder?.discountSnapshot);
              if (
                rootOrder &&
                rootOrder.status === 'SERVING' &&
                rootOrder.discountId === existing.discountId &&
                rootSnap?.splitConsumedUsage === true
              ) {
                await tx.order.update({
                  where: { id: rootId },
                  data: {
                    discountSnapshot: {
                      ...rootSnap,
                      splitConsumedUsage: false,
                    } as unknown as Prisma.InputJsonValue,
                  },
                });
              }
            }
          }
        }

        const voided = await tx.order.update({
          where: { id },
          data: {
            status: 'VOIDED',
            voidReason: parsed.data.voidReason,
            pendingPaymentEdit: Prisma.DbNull,
            ...(existing.orderType === 'TAKEAWAY'
              ? {
                  takeawayPickupStatus: 'NONE',
                  handedOverAt: null,
                  handedOverBy: null,
                }
              : {}),
            ...(isVoidingHeldOrder
              ? {
                  tableHoldStatus: 'NONE',
                  tableHoldReleasedAt: null,
                  tableHoldReleasedBy: null,
                }
              : {}),
            ...(isSystemAccountRequest() ? { voidedBySystem: true } : {}),
          },
          select: { id: true, orderCode: true, status: true, voidReason: true },
        });
        let releasedHoldTableEvent: {
          tableId: number;
          promotedOrderId: number | null;
          tableBecameAvailable: boolean;
        } | null = null;
        if (heldTableId !== null) {
          await lockTables(tx, [heldTableId]);
          const tableSnap = await tx.diningTable.findUnique({
            where: { id: heldTableId },
            select: { id: true, activeOrderId: true },
          });
          if (tableSnap && tableSnap.activeOrderId === null) {
            if (queuedForReleasedHold) {
              await tx.order.update({
                where: { id: queuedForReleasedHold.id },
                data: { tableSeatState: 'SEATED', tableReleasedAt: null },
              });
              await tx.diningTable.update({
                where: { id: heldTableId },
                data: {
                  status: queuedForReleasedHold.status === 'PENDING' ? 'PENDING' : 'OCCUPIED',
                  activeOrderId: queuedForReleasedHold.id,
                },
              });
              releasedHoldTableEvent = {
                tableId: heldTableId,
                promotedOrderId: queuedForReleasedHold.id,
                tableBecameAvailable: false,
              };
            } else {
              await tx.diningTable.update({
                where: { id: heldTableId },
                data: { status: 'AVAILABLE', activeOrderId: null },
              });
              releasedHoldTableEvent = {
                tableId: heldTableId,
                promotedOrderId: null,
                tableBecameAvailable: true,
              };
            }
          }
        }
        const syncedSettlementIds = await recalculateSettledCashflowsForTimestamp(tx, existing.paidAt);
        const tableLabel = existing.table?.name ?? (existing.orderType === 'TAKEAWAY' ? formatOrderTakeawayLabel(existing.takeawayNumber, existing.takeawayLabelFormat) : null);
        return {
          order: voided,
          syncedSettlementIds,
          tableLabel,
          tableId: (existing as { tableId?: number | null }).tableId ?? null,
          releasedHoldTableEvent,
          paymentMethod: existing.paymentMethod ?? null,
          totalAmount: existing.totalAmount !== undefined && existing.totalAmount !== null ? toMoneyNumber(existing.totalAmount) : null,
          cashAmount: existing.cashAmount !== undefined && existing.cashAmount !== null ? toMoneyNumber(existing.cashAmount) : null,
          transferAmount: existing.transferAmount !== undefined && existing.transferAmount !== null ? toMoneyNumber(existing.transferAmount) : null,
          refundedDiscount,
          items: existing.items ?? [],
        };
      });
    } catch (error) {
      if (error instanceof RetryWithLockedOrders && attempt < 15) {
        return this.voidInvoice(id, input, actorId, attempt + 1, [
          ...new Set([...extraLockOrderIds, ...error.extraLockOrderIds]),
        ]);
      }
      throw error;
    }

    const voidChanges: AuditChangeEntry[] = [];
    addChange(voidChanges, 'Trạng thái hoá đơn', 'Đã thanh toán', 'Đã huỷ (VOIDED)', {
      group: 'Trạng thái',
      kind: 'status',
    });
    if (result.totalAmount !== null) {
      addChange(
        voidChanges,
        'Doanh thu ghi nhận',
        `${formatAuditMoney(result.totalAmount)} (${formatPaymentMethodVi(result.paymentMethod)})`,
        '0đ (Đã loại khỏi doanh thu)',
        { group: 'Tiền & Thanh toán', kind: 'money' },
      );
    }
    if (result.cashAmount !== null && result.cashAmount > 0) {
      addChange(voidChanges, 'Tiền mặt đã thu', formatAuditMoney(result.cashAmount), '0đ', {
        group: 'Tiền & Thanh toán',
        kind: 'money',
      });
    }
    if (result.transferAmount !== null && result.transferAmount > 0) {
      addChange(voidChanges, 'Chuyển khoản đã thu', formatAuditMoney(result.transferAmount), '0đ', {
        group: 'Tiền & Thanh toán',
        kind: 'money',
      });
    }
    if (result.refundedDiscount) {
      addChange(voidChanges, 'Lượt dùng mã giảm giá', 'Đã tính 1 lượt', 'Đã hoàn trả 1 lượt', {
        group: 'Giảm giá',
      });
    }
    if (result.syncedSettlementIds.length > 0) {
      addChange(
        voidChanges,
        'Đối soát kết ca liên quan',
        `${result.syncedSettlementIds.length} kỳ kết ca theo số liệu cũ`,
        `Đã tự động tính lại ${result.syncedSettlementIds.length} kỳ kết ca`,
        { group: 'Kết ca & Dòng tiền' },
      );
    }
    if (result.items.length > 0) {
      addChange(
        voidChanges,
        `Danh sách món (${result.items.length} dòng)`,
        formatOrderItemsForAudit(result.items),
        'Hoá đơn đã huỷ',
        { group: 'Danh sách món', kind: 'list', collapsible: true },
      );
    }

    await this.auditLogService?.record({
      module: 'INVOICES',
      action: 'Huỷ hoá đơn',
      detail: `${result.order.orderCode} (Lý do: ${parsed.data.voidReason})`,
      message: `huỷ hoá đơn đã thanh toán ${result.order.orderCode} (Lý do: ${parsed.data.voidReason})`,
      actor: actorId,
      metadata: buildAuditMetadata({
        operationType: 'STATE_CHANGE',
        subject: [result.order.orderCode, result.tableLabel].filter(Boolean).join(' · '),
        reason: parsed.data.voidReason,
        changes: voidChanges,
        extra: {
          orderId: result.order.id,
          orderCode: result.order.orderCode,
          ...(result.tableLabel ? { tableLabel: result.tableLabel } : {}),
          voidReason: parsed.data.voidReason,
          syncedSettlementIds: result.syncedSettlementIds,
        },
      }),
    });

    this.posSocketGateway?.emitInvoicesUpdated?.({ reason: 'void', orderId: result.order.id });
    if (result.releasedHoldTableEvent) {
      this.posSocketGateway?.emitTableAvailabilityChanged?.({
        tableId: result.releasedHoldTableEvent.tableId,
        reason: result.releasedHoldTableEvent.promotedOrderId ? 'QUEUED_PROMOTED' : 'HOLD_RELEASED',
        availableForNewGuest: result.releasedHoldTableEvent.tableBecameAvailable,
        timestamp: new Date().toISOString(),
      });
    }
    this.posSocketGateway?.emitTableGridSync?.({
      orderId: result.order.id,
      ...(result.tableId !== null ? { tableId: result.tableId } : {}),
      status: 'VOIDED',
    });
    this.posSocketGateway?.emitCashflowUpdated?.({ reason: 'invoice_voided', orderId: result.order.id });
    this.posSocketGateway?.emitPaymentQrUpdated?.({ reason: 'invoice_voided', orderId: result.order.id });
    this.posSocketGateway?.emitDashboardUpdated?.({ reason: 'invoice_voided' });
    this.posSocketGateway?.emitDiscountsUpdated?.({ reason: 'invoice_voided' });

    return {
      orderId: result.order.id,
      orderCode: result.order.orderCode,
      status: result.order.status,
      voidReason: result.order.voidReason,
      syncedSettlementIds: result.syncedSettlementIds,
    };
  }

  async requestPaymentMethodEdit(id: number, input: UpdateInvoicePaymentMethodInput, actor: AuthPrincipal) {
    const parsed = UpdateInvoicePaymentMethodSchema.safeParse(input);
    if (!parsed.success) {
      throw new UnprocessableEntityException({
        code: 'VALIDATION_FAILED',
        message: 'Dữ liệu chỉnh sửa phương thức thanh toán không hợp lệ',
        details: { fieldErrors: parsed.error.flatten().fieldErrors },
      });
    }

    const canAutoApprove = actor.isSuperAdmin || Boolean(actor.permissions?.invoices?.approve);

    const outcome = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM orders WHERE id = ${id} ORDER BY id ASC FOR UPDATE`;
      const existing = await tx.order.findUnique({
        where: { id },
        select: {
          id: true,
          orderCode: true,
          status: true,
          paymentMethod: true,
          paymentAccountId: true,
          cashAmount: true,
          transferAmount: true,
          totalAmount: true,
          paidAt: true,
        },
      });
      if (!existing) throw new NotFoundException({ message: 'Không tìm thấy hoá đơn' });
      if (existing.status !== 'PAID') {
        throw new ConflictException({
          code: 'POS_ORDER_NOT_ACTIVE',
          message: 'Chỉ được phép chỉnh sửa phương thức thanh toán cho hoá đơn đã thanh toán',
        });
      }

      const totalCents = existing.totalAmount.mul(100).toDecimalPlaces(0).toNumber();
      let cashCents = 0;
      let transferCents = 0;
      if (parsed.data.paymentMethod === 'CASH') {
        cashCents = totalCents;
      } else if (parsed.data.paymentMethod === 'TRANSFER') {
        transferCents = totalCents;
      } else {
        cashCents = new Prisma.Decimal(parsed.data.cashAmount).mul(100).toDecimalPlaces(0).toNumber();
        transferCents = new Prisma.Decimal(parsed.data.transferAmount).mul(100).toDecimalPlaces(0).toNumber();
        if (cashCents <= 0 || transferCents <= 0 || cashCents + transferCents !== totalCents) {
          throw new UnprocessableEntityException({
            code: 'VALIDATION_FAILED',
            message: 'Tiền mặt và chuyển khoản phải lớn hơn 0 và cộng lại bằng tổng hoá đơn',
          });
        }
      }

      const cashAmountDec = new Prisma.Decimal(cashCents).div(100).toDecimalPlaces(2);
      const transferAmountDec = new Prisma.Decimal(transferCents).div(100).toDecimalPlaces(2);
      const oldCashNum = (existing as { cashAmount?: Prisma.Decimal | null }).cashAmount !== undefined && (existing as { cashAmount?: Prisma.Decimal | null }).cashAmount !== null
        ? toMoneyNumber((existing as { cashAmount?: Prisma.Decimal | null }).cashAmount)
        : (existing.paymentMethod === 'CASH' ? existing.totalAmount.toNumber() : 0);
      const oldTransferNum = (existing as { transferAmount?: Prisma.Decimal | null }).transferAmount !== undefined && (existing as { transferAmount?: Prisma.Decimal | null }).transferAmount !== null
        ? toMoneyNumber((existing as { transferAmount?: Prisma.Decimal | null }).transferAmount)
        : (existing.paymentMethod === 'TRANSFER' ? existing.totalAmount.toNumber() : 0);

      if (canAutoApprove) {
        const nextPaymentAccountId = await this.resolvePaymentAccountIdForEdit(
          tx,
          (existing as { paymentAccountId?: number | null }).paymentAccountId,
          parsed.data.paymentMethod,
          transferAmountDec,
          existing.paidAt,
        );
        await tx.order.update({
          where: { id },
          data: {
            paymentMethod: parsed.data.paymentMethod,
            ...(nextPaymentAccountId !== undefined ? { paymentAccountId: nextPaymentAccountId } : {}),
            cashAmount: cashAmountDec,
            transferAmount: transferAmountDec,
            pendingPaymentEdit: Prisma.DbNull,
          },
        });
        const syncedSettlementIds = await recalculateSettledCashflowsForTimestamp(tx, existing.paidAt);
        const fromLabel = formatPaymentMethodVi(existing.paymentMethod);
        const toLabel = formatPaymentMethodVi(parsed.data.paymentMethod);
        const changes: AuditChangeEntry[] = [];
        addChange(changes, 'Phương thức thanh toán', fromLabel, toLabel, { group: 'Thanh toán' });
        if (oldCashNum !== cashAmountDec.toNumber()) {
          addChange(changes, 'Tiền mặt', formatAuditMoney(oldCashNum), formatAuditMoney(cashAmountDec.toNumber()), {
            group: 'Thanh toán',
            kind: 'money',
          });
        }
        if (oldTransferNum !== transferAmountDec.toNumber()) {
          addChange(changes, 'Chuyển khoản', formatAuditMoney(oldTransferNum), formatAuditMoney(transferAmountDec.toNumber()), {
            group: 'Thanh toán',
            kind: 'money',
          });
        }
        addChange(changes, 'Trạng thái duyệt', 'Chưa đề xuất', 'Sửa & tự động duyệt', {
          group: 'Phê duyệt',
          kind: 'status',
        });
        if (syncedSettlementIds.length > 0) {
          addChange(changes, 'Đồng bộ kết ca', 'Số liệu PTTT cũ', `Đã tính lại ${syncedSettlementIds.length} kỳ kết ca`, {
            group: 'Kết ca & Dòng tiền',
          });
        }
        await this.auditLogService?.record({
          module: 'INVOICES',
          action: 'Sửa & duyệt PTTT',
          detail: `${existing.orderCode} (${fromLabel} -> ${toLabel})`,
          message: 'chỉnh sửa và duyệt đổi phương thức thanh toán',
          actor: actor.id,
          metadata: buildAuditMetadata({
            operationType: 'UPDATE',
            subject: existing.orderCode,
            reason: parsed.data.reason,
            changes,
            extra: {
              orderId: id,
              orderCode: existing.orderCode,
              fromPaymentMethodLabel: fromLabel,
              toPaymentMethodLabel: toLabel,
              reason: parsed.data.reason,
              syncedSettlementIds,
            },
          }),
          tx,
        });
        return {
          orderId: id,
          orderCode: existing.orderCode,
          status: 'APPLIED' as const,
          paymentMethod: parsed.data.paymentMethod,
          cashAmount: cashAmountDec.toNumber(),
          transferAmount: transferAmountDec.toNumber(),
          pendingPaymentEdit: null,
          syncedSettlementIds,
        };
      }

      const userInfo = typeof tx.user?.findUnique === 'function'
        ? await tx.user.findUnique({
            where: { id: actor.id },
            select: { username: true, employee: { select: { fullName: true } } },
          })
        : null;

      const pendingEdit = StoredPendingPaymentEditSchema.parse({
        paymentMethod: parsed.data.paymentMethod,
        cashAmount: cashAmountDec.toNumber(),
        transferAmount: transferAmountDec.toNumber(),
        reason: parsed.data.reason,
        requestedBy: actor.id,
        requestedByName: userInfo?.employee?.fullName ?? actor.username,
        requestedByUsername: userInfo?.username ?? actor.username,
        requestedAt: new Date().toISOString(),
        reviewVersion: randomUUID(),
      });

      await tx.order.update({
        where: { id },
        data: { pendingPaymentEdit: pendingEdit as unknown as Prisma.InputJsonObject },
      });

      const fromLabel = formatPaymentMethodVi(existing.paymentMethod);
      const toLabel = formatPaymentMethodVi(parsed.data.paymentMethod);
      const reqChanges: AuditChangeEntry[] = [];
      addChange(reqChanges, 'Phương thức thanh toán (đề xuất)', fromLabel, toLabel, { group: 'Đề xuất điều chỉnh' });
      if (oldCashNum !== cashAmountDec.toNumber()) {
        addChange(reqChanges, 'Tiền mặt (đề xuất)', formatAuditMoney(oldCashNum), formatAuditMoney(cashAmountDec.toNumber()), {
          group: 'Đề xuất điều chỉnh',
          kind: 'money',
        });
      }
      if (oldTransferNum !== transferAmountDec.toNumber()) {
        addChange(reqChanges, 'Chuyển khoản (đề xuất)', formatAuditMoney(oldTransferNum), formatAuditMoney(transferAmountDec.toNumber()), {
          group: 'Đề xuất điều chỉnh',
          kind: 'money',
        });
      }
      addChange(reqChanges, 'Trạng thái duyệt', 'Hoá đơn hiện tại', 'Chờ Quản lý duyệt', {
        group: 'Phê duyệt',
        kind: 'status',
      });
      await this.auditLogService?.record({
        module: 'INVOICES',
        action: 'Gửi duyệt sửa PTTT',
        detail: `${existing.orderCode} (${fromLabel} -> ${toLabel})`,
        message: 'gửi yêu cầu sửa phương thức thanh toán',
        actor: actor.id,
        metadata: buildAuditMetadata({
          operationType: 'STATE_CHANGE',
          subject: existing.orderCode,
          reason: parsed.data.reason,
          changes: reqChanges,
          extra: {
            orderId: id,
            orderCode: existing.orderCode,
            reviewVersion: pendingEdit.reviewVersion,
            fromPaymentMethodLabel: fromLabel,
            toPaymentMethodLabel: toLabel,
            reason: parsed.data.reason,
          },
        }),
        tx,
      });

      return {
        orderId: id,
        orderCode: existing.orderCode,
        status: 'PENDING_APPROVAL' as const,
        pendingPaymentEdit: pendingEdit,
      };
    });

    this.posSocketGateway?.emitInvoicesUpdated?.({
      reason: outcome.status === 'PENDING_APPROVAL' ? 'payment_edit_requested' : 'payment_edit_applied',
      orderId: id,
    });
    this.posSocketGateway?.emitDashboardUpdated?.({ reason: 'invoice_payment_edit' });
    if (outcome.status !== 'PENDING_APPROVAL') {
      this.posSocketGateway?.emitCashflowUpdated?.({ reason: 'invoice_payment_edit', orderId: id });
      this.posSocketGateway?.emitPaymentQrUpdated?.({ reason: 'invoice_payment_edit', orderId: id });
    }

    return outcome;
  }

  async reviewPaymentMethodEdit(id: number, input: ReviewInvoicePaymentEditInput, actor: AuthPrincipal) {
    const parsed = ReviewInvoicePaymentEditSchema.safeParse(input);
    if (!parsed.success) {
      throw new UnprocessableEntityException({
        code: 'VALIDATION_FAILED',
        message: 'Dữ liệu duyệt chỉnh sửa hoá đơn không hợp lệ',
        details: { fieldErrors: parsed.error.flatten().fieldErrors },
      });
    }

    const outcome = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM orders WHERE id = ${id} ORDER BY id ASC FOR UPDATE`;
      const existing = await tx.order.findUnique({
        where: { id },
        select: {
          id: true,
          orderCode: true,
          status: true,
          paymentMethod: true,
          paymentAccountId: true,
          cashAmount: true,
          transferAmount: true,
          paidAt: true,
          pendingPaymentEdit: true,
        },
      });
      if (!existing) throw new NotFoundException({ message: 'Không tìm thấy hoá đơn' });
      if (existing.status !== 'PAID') {
        throw new ConflictException({ code: ErrorCodes.POS_ORDER_NOT_ACTIVE, message: 'Chỉ có thể duyệt chỉnh sửa trên hoá đơn đã thanh toán' });
      }
      const pending = readPendingPaymentEdit(id, existing.pendingPaymentEdit);
      if (!pending) {
        throw new ConflictException({
          code: 'INVOICE_NO_PENDING_EDIT',
          message: 'Hoá đơn này không có yêu cầu chỉnh sửa PTTT nào đang chờ duyệt',
        });
      }
      if (pending.reviewVersion !== parsed.data.reviewVersion) {
        throw new ConflictException({
          code: ErrorCodes.INVOICE_PAYMENT_EDIT_STALE,
          message: 'Đề xuất điều chỉnh đã thay đổi. Vui lòng mở lại để xem đề xuất mới.',
        });
      }

      const fromLabel = formatPaymentMethodVi(existing.paymentMethod);
      const toLabel = formatPaymentMethodVi(pending.paymentMethod);
      const oldCashNum = toMoneyNumber((existing as { cashAmount?: unknown }).cashAmount);
      const oldTransferNum = toMoneyNumber((existing as { transferAmount?: unknown }).transferAmount);

      if (parsed.data.decision === 'REJECT') {
        await tx.order.update({
          where: { id },
          data: { pendingPaymentEdit: Prisma.DbNull },
        });
        const rejectChanges: AuditChangeEntry[] = [];
        addChange(
          rejectChanges,
          'Trạng thái yêu cầu sửa PTTT',
          `Chờ duyệt (${toLabel}: TM ${formatAuditMoney(pending.cashAmount)}, CK ${formatAuditMoney(pending.transferAmount)})`,
          `Đã từ chối (Giữ nguyên ${fromLabel})`,
          { group: 'Phê duyệt', kind: 'status' },
        );
        await this.auditLogService?.record({
          module: 'INVOICES',
          action: 'Từ chối sửa PTTT',
          detail: `${existing.orderCode}${parsed.data.reviewNote ? ` (${parsed.data.reviewNote})` : ''}`,
          message: `từ chối yêu cầu sửa phương thức thanh toán hoá đơn ${existing.orderCode}${parsed.data.reviewNote ? ` (Ghi chú: ${parsed.data.reviewNote})` : ''}`,
          actor: actor.id,
          metadata: buildAuditMetadata({
            operationType: 'STATE_CHANGE',
            subject: existing.orderCode,
            reason: parsed.data.reviewNote ?? pending.reason,
            changes: rejectChanges,
            extra: {
              orderId: id,
              orderCode: existing.orderCode,
              reviewVersion: pending.reviewVersion,
              decisionLabel: 'Từ chối',
              ...(parsed.data.reviewNote ? { reason: parsed.data.reviewNote } : {}),
            },
          }),
          tx,
        });
        return { orderId: id, orderCode: existing.orderCode, status: 'REJECTED' as const };
      }

      const transferDec = new Prisma.Decimal(pending.transferAmount);
      const nextPaymentAccountId = await this.resolvePaymentAccountIdForEdit(
        tx,
        (existing as { paymentAccountId?: number | null }).paymentAccountId,
        pending.paymentMethod,
        transferDec,
        existing.paidAt,
      );
      await tx.order.update({
        where: { id },
        data: {
          paymentMethod: pending.paymentMethod,
          ...(nextPaymentAccountId !== undefined ? { paymentAccountId: nextPaymentAccountId } : {}),
          cashAmount: new Prisma.Decimal(pending.cashAmount),
          transferAmount: transferDec,
          pendingPaymentEdit: Prisma.DbNull,
        },
      });
      const syncedSettlementIds = await recalculateSettledCashflowsForTimestamp(tx, existing.paidAt);

      const approveChanges: AuditChangeEntry[] = [];
      addChange(approveChanges, 'Phương thức thanh toán', fromLabel, toLabel, { group: 'Thanh toán' });
      if ((existing as { cashAmount?: unknown }).cashAmount !== undefined && oldCashNum !== pending.cashAmount) {
        addChange(approveChanges, 'Tiền mặt', formatAuditMoney(oldCashNum), formatAuditMoney(pending.cashAmount), {
          group: 'Thanh toán',
          kind: 'money',
        });
      }
      if ((existing as { transferAmount?: unknown }).transferAmount !== undefined && oldTransferNum !== pending.transferAmount) {
        addChange(approveChanges, 'Chuyển khoản', formatAuditMoney(oldTransferNum), formatAuditMoney(pending.transferAmount), {
          group: 'Thanh toán',
          kind: 'money',
        });
      }
      addChange(approveChanges, 'Trạng thái duyệt', 'Chờ duyệt', 'Đã duyệt áp dụng', {
        group: 'Phê duyệt',
        kind: 'status',
      });
      if (syncedSettlementIds.length > 0) {
        addChange(approveChanges, 'Đồng bộ kết ca', 'Số liệu PTTT cũ', `Đã tính lại ${syncedSettlementIds.length} kỳ kết ca`, {
          group: 'Kết ca & Dòng tiền',
        });
      }
      await this.auditLogService?.record({
        module: 'INVOICES',
        action: 'Duyệt sửa PTTT',
        detail: `${existing.orderCode} (${fromLabel} -> ${toLabel})`,
        message: 'duyệt sửa phương thức thanh toán',
        actor: actor.id,
        metadata: buildAuditMetadata({
          operationType: 'STATE_CHANGE',
          subject: existing.orderCode,
          reason: parsed.data.reviewNote ?? pending.reason,
          changes: approveChanges,
          extra: {
            orderId: id,
            orderCode: existing.orderCode,
            reviewVersion: pending.reviewVersion,
            decisionLabel: 'Đã duyệt',
            fromPaymentMethodLabel: fromLabel,
            toPaymentMethodLabel: toLabel,
            syncedSettlementIds,
          },
        }),
        tx,
      });

      return {
        orderId: id,
        orderCode: existing.orderCode,
        status: 'APPROVED' as const,
        paymentMethod: pending.paymentMethod,
        cashAmount: pending.cashAmount,
        transferAmount: pending.transferAmount,
        syncedSettlementIds,
      };
    });

    this.posSocketGateway?.emitInvoicesUpdated?.({
      reason: outcome.status === 'APPROVED' ? 'payment_edit_approved' : 'payment_edit_rejected',
      orderId: id,
    });
    this.posSocketGateway?.emitDashboardUpdated?.({ reason: 'invoice_payment_edit_reviewed' });
    if (outcome.status === 'APPROVED') {
      this.posSocketGateway?.emitCashflowUpdated?.({ reason: 'invoice_payment_edit_approved', orderId: id });
      this.posSocketGateway?.emitPaymentQrUpdated?.({ reason: 'invoice_payment_edit_approved', orderId: id });
    }

    return outcome;
  }

  private businessDate(now: Date): string {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(now);
    const part = (type: string) => parts.find((value) => value.type === type)?.value ?? '';
    return `${part('year')}-${part('month')}-${part('day')}`;
  }

  private dateAtVietnamMidnight(day: string): Date {
    return new Date(`${day}T00:00:00.000+07:00`);
  }
}
