import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { isSystemAccountRequest } from '../../common/context/request-context';
import {
  CancelOrderResponseSchema,
  CreatePosOrderSchema,
  ErrorCodes,
  PatchOrderItemsResponseSchema,
  PatchOrderItemsSchema,
  VoidInvoiceRequestSchema,
  buildCanonicalModifierKey,
  extractModifierDisplayLabels,
  formatAuditMoney,
  formatAuditOrderLine,
  type AuditChangeEntry,
  type ApplyPosDiscountRequest,
  type ApproveQrOrderInput,
  type AuthPrincipal,
  type CheckoutOrderRequest,
  type CreateDiningTableInput,
  type CreateOrderItemInput,
  type CreatePosDraftRequest,
  type CreatePosOrderInput,
  type CreateQrOrderInput,
  type KitchenStation,
  type PatchOrderItemsInput,
  type ProvisionalBillRequest,
  type QrOrderResponse,
  type ReleaseTableForCheckoutRequest,
  type ReprintKitchenRequest,
  type RestoreDetachedOrderRequest,
  type SplitCheckoutOrderRequest,
  type SplitKitchenRequest,
  type SplitProvisionalBillRequest,
  type SubmitPosDraftRequest,
  type TableActionRequest,
  type UpdateDiningTableInput,
  type UpdatePosDraftRequest,
  type VoidInvoiceRequest,
} from '@fnb/shared';
import type { EnvConfig } from '../../config/env.config';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditLogService } from '../../common/audit/audit-log.service';
import {
  addChange,
  addCreateField,
  buildAuditMetadata,
  formatOrderItemsForAudit,
  formatOrderStatusVi,
  formatStationVi,
  toMoneyNumber,
} from '../../common/audit/audit-change.util';
import {
  formatOrderTakeawayLabel,
  resolveStoreTakeawayLabelFormat,
} from '../../common/utils/takeaway-format.util';
import { PosSocketGateway } from '../../gateways/pos-socket.gateway';
import { DiscountsService } from '../discounts/discounts.service';
import { PaymentQrService } from '../payment-qr/payment-qr.service';
import { KitchenSplitService, type KitchenSplitAuditSnapshot } from './kitchen-split.service';
import { extractDiscountSnapshot, recomputeOrderTotals } from './order-totals.helper';
import { TableTransferService, type TableTransferAuditSnapshot } from './table-transfer.service';
import { allocateTakeawayNumber } from './takeaway-sequence.helper';
import { WebPushService } from './web-push.service';
import {
  applyDiscountHelper,
  checkoutHelper,
  createProvisionalBillHelper,
  getApplicableDiscountsHelper,
  getProvisionalBillHelper,
  getSplitProvisionalBillHelper,
  removeDiscountHelper,
  splitCheckoutHelper,
} from './helpers/pos-billing.helper';
import {
  createPosDraftHelper,
  deletePosDraftHelper,
  listPosDraftsHelper,
  releaseDraftsForOccupiedTable,
  submitPosDraftHelper,
  updatePosDraftHelper,
} from './helpers/pos-drafts.helper';
import {
  checkQrOrderStillPendingHelper,
  createQrOrderHelper,
} from './helpers/pos-qr.helper';
import {
  RetryWithLockedOrders,
  businessDay,
  cancellationSlips,
  createdOrderResponse,
  ensureQueuedOrderLockedForLeave,
  findHeldPaidOrderForTable,
  lockOrderSequence,
  lockOrders,
  lockTables,
  modifierNames,
  modifierSelections,
  nextOrderCode,
  orderDetail,
  orderSummary,
  parseRequest,
  posConflict,
  releaseHeldPaidOrderInTx,
  releaseOrPromoteTable,
  resolveOrderItems,
  totalForItems,
  type OrderRow,
  type PosRuntimeDeps,
} from './helpers/pos-shared.helper';
import {
  approveQrOrderHelper,
  createTableHelper,
  deleteTableHelper,
  getTableGridHelper,
  handoverAllTakeawaysHelper,
  handoverTakeawayOrderHelper,
  mergeQueuedOrderIntoTableHelper,
  releaseTableForCheckoutHelper,
  releaseTableHoldHelper,
  restoreDetachedOrderHelper,
  rotateTableQrHelper,
  rotateTakeawayQrHelper,
  shortenLegacyQrTokensHelper,
  undoHandoverTakeawayOrderHelper,
  undoTableHoldHelper,
  updateTableHelper,
} from './helpers/pos-tables.helper';

@Injectable()
export class PosService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(PosSocketGateway) private readonly gateway: PosSocketGateway,
    @Optional() @Inject(ConfigService) _config: ConfigService<EnvConfig, true>,
    @Inject(KitchenSplitService) private readonly kitchenSplitService: KitchenSplitService,
    @Inject(TableTransferService) private readonly tableTransferService: TableTransferService,
    @Optional() @Inject(AuditLogService) private readonly auditLogService?: AuditLogService,
    @Optional() @Inject(PaymentQrService) private readonly paymentQrService?: PaymentQrService,
    @Optional() @Inject(DiscountsService) private readonly discountsService?: DiscountsService,
    @Optional() @Inject(WebPushService) private readonly webPushService?: WebPushService,
  ) {}

  private get qrService(): PaymentQrService {
    return this.paymentQrService ?? new PaymentQrService(this.prisma, this.auditLogService);
  }

  private get discountSvc(): DiscountsService {
    return this.discountsService ?? new DiscountsService(this.prisma, this.auditLogService);
  }

  private get deps(): PosRuntimeDeps {
    return {
      prisma: this.prisma,
      gateway: this.gateway,
      auditLogService: this.auditLogService,
      webPushService: this.webPushService,
      getQrService: () => this.qrService,
      getDiscountSvc: () => this.discountSvc,
    };
  }

  async createOrder(
    input: CreatePosOrderInput,
    cashierId: number,
    attempt = 0,
    extraLockOrderIds: number[] = [],
  ): Promise<ReturnType<typeof createdOrderResponse>> {
    const parsed = this.parseRequest(CreatePosOrderSchema, input);
    let createdResult: {
      created: ReturnType<typeof createdOrderResponse>;
      itemLines: string[];
      orderNote: string | null;
      releasedHoldOrderId: number | null;
    };
    try {
      createdResult = await this.prisma.$transaction(async (tx) => {
        let table: { id: number; name: string; status: string; activeOrderId: number | null } | null = null;
        let releasedHoldOrderId: number | null = null;
        if (parsed.orderType === 'DINE_IN') {
          const tableId = parsed.tableId;
          if (tableId === undefined || tableId === null) throw new BadRequestException('Đơn tại bàn cần chọn bàn');
          if (extraLockOrderIds.length > 0) {
            await this.lockOrders(tx, extraLockOrderIds);
          }
          const lockedSet = new Set(extraLockOrderIds);
          await this.lockTables(tx, [tableId]);
          table = await tx.diningTable.findUnique({ where: { id: tableId } });
          const heldOrder = await findHeldPaidOrderForTable(tx, tableId);
          if (heldOrder && (!table || table.activeOrderId === null)) {
            if (!lockedSet.has(heldOrder.id)) {
              throw new RetryWithLockedOrders([heldOrder.id]);
            }
            if (parsed.releaseHeldTable !== true) {
              throw this.conflict(
                ErrorCodes.POS_TABLE_HELD_CONFIRM_RELEASE,
                'Bàn đang giữ cho khách đã thanh toán trước đó. Vui lòng xác nhận giải phóng bàn trước khi mở đơn mới.',
              );
            }
            await releaseHeldPaidOrderInTx(tx, heldOrder.id, cashierId, new Date());
            releasedHoldOrderId = heldOrder.id;
          } else if (!table || table.status !== 'AVAILABLE' || table.activeOrderId !== null) {
            throw this.conflict('POS_TABLE_NOT_AVAILABLE', 'Bàn đã có khách hoặc không còn trống');
          }
        }

        const now = new Date();
        const businessDay = this.businessDay(now);
        await this.lockOrderSequence(tx, businessDay.key);
        const orderCode = await this.nextOrderCode(tx, businessDay);
        const takeawayNumber = parsed.orderType === 'TAKEAWAY'
          ? await allocateTakeawayNumber(tx, now)
          : null;
        const takeawayLabelFormat = parsed.orderType === 'TAKEAWAY'
          ? await resolveStoreTakeawayLabelFormat(tx)
          : null;
        const productNameMap = new Map<number, string>();
        const items = await this.resolveItems(tx, parsed.items, { productNameMap });
        const totalAmount = this.totalForItems(items);
        const order = await tx.order.create({
          data: {
            orderCode,
            orderType: parsed.orderType,
            orderSource: 'POS_COUNTER',
            tableId: parsed.orderType === 'DINE_IN' ? parsed.tableId : null,
            takeawayNumber,
            takeawayLabelFormat,
            tableSeatState: parsed.orderType === 'DINE_IN' ? 'SEATED' : 'NONE',
            tableReleasedAt: null,
            status: 'SERVING',
            cashierId,
            note: parsed.note,
            subtotalAmount: totalAmount,
            discountAmount: new Prisma.Decimal(0),
            totalAmount,
            createdAt: now,
            items: { create: items.map((item) => ({ ...item, batchNo: 1 })) },
          },
        });
        if (table) {
          await tx.diningTable.update({ where: { id: table.id }, data: { status: 'OCCUPIED', activeOrderId: order.id } });
          await releaseDraftsForOccupiedTable(tx, table.id);
        }
        return {
          created: this.createdOrderResponse(order as OrderRow, table?.name ?? null),
          itemLines: items.map((item) =>
            formatAuditOrderLine({
              name: productNameMap.get(item.productId) ?? `Món #${item.productId}`,
              quantity: item.quantity,
              unitPrice: item.unitPrice.toNumber(),
              modifiers: extractModifierDisplayLabels(item.modifiersSnapshot),
              note: item.itemNote,
              isTakeaway: item.isTakeaway,
            }),
          ),
          orderNote: parsed.note?.trim() || null,
          releasedHoldOrderId,
        };
      });
    } catch (error) {
      if (error instanceof RetryWithLockedOrders && attempt < 15) {
        return this.createOrder(input, cashierId, attempt + 1, [
          ...new Set([...extraLockOrderIds, ...error.extraLockOrderIds]),
        ]);
      }
      throw error;
    }

    const { created, itemLines, orderNote, releasedHoldOrderId } = createdResult;
    if (releasedHoldOrderId !== null) {
      this.gateway.emitOrderStatusUpdated(releasedHoldOrderId, {
        orderId: releasedHoldOrderId,
        status: 'PAID',
        tableHoldStatus: 'RELEASED',
      });
      if (created.tableId !== null) {
        this.gateway.emitTableAvailabilityChanged?.({
          tableId: created.tableId,
          reason: 'HOLD_RELEASED',
          availableForNewGuest: false,
          timestamp: new Date().toISOString(),
        });
      }
    }
    this.gateway.emitTableGridSync({ orderId: created.orderId, tableId: created.tableId, status: created.status });
    const isTakeaway = created.orderType === 'TAKEAWAY';
    const targetDesc = created.tableLabel ?? 'Mang về';
    const changes: AuditChangeEntry[] = [];
    addCreateField(changes, 'Trạng thái đơn', formatOrderStatusVi(created.status), {
      group: 'Thông tin đơn',
      kind: 'status',
    });
    if (isTakeaway) {
      addCreateField(changes, 'Hình thức / Nhãn', targetDesc, { group: 'Thông tin đơn' });
    } else {
      addChange(changes, 'Trạng thái bàn', `${targetDesc} (Bàn trống)`, `${targetDesc} (Có khách)`, {
        group: 'Thông tin đơn',
        kind: 'status',
      });
    }
    if (orderNote) {
      addCreateField(changes, 'Ghi chú đơn', orderNote, { group: 'Thông tin đơn' });
    }
    addCreateField(changes, `Danh sách món (${itemLines.length} dòng)`, itemLines.join('\n') || 'Không có món', {
      group: 'Danh sách món',
      kind: 'list',
      collapsible: itemLines.length > 5,
    });
    addChange(changes, 'Tổng tạm tính', '0đ', formatAuditMoney(created.totalAmount), {
      group: 'Tiền & Thanh toán',
      kind: 'money',
    });
    await this.auditLogService?.record({
      module: 'POS',
      action: isTakeaway ? 'Tạo đơn mang về' : 'Tạo đơn tại bàn',
      detail: `${created.orderCode} (${targetDesc})`,
      message: `${isTakeaway ? 'tạo đơn mang về' : 'tạo đơn ăn tại bàn'} ${created.orderCode} (${targetDesc})`,
      actor: cashierId,
      metadata: buildAuditMetadata({
        operationType: 'CREATE',
        subject: `${created.orderCode} · ${targetDesc}`,
        changes,
        extra: { orderId: created.orderId, orderCode: created.orderCode, tableLabel: targetDesc },
      }),
    });
    return created;
  }

  async listPosDrafts() {
    return listPosDraftsHelper(this.deps);
  }

  async createPosDraft(input: CreatePosDraftRequest, userId: number) {
    return createPosDraftHelper(this.deps, input, userId);
  }

  async updatePosDraft(id: string, input: UpdatePosDraftRequest, userId: number) {
    return updatePosDraftHelper(this.deps, id, input, userId);
  }

  async deletePosDraft(id: string, expectedRevision: number, userId: number) {
    return deletePosDraftHelper(this.deps, id, expectedRevision, userId);
  }

  async submitPosDraft(id: string, input: SubmitPosDraftRequest, cashierId: number) {
    return submitPosDraftHelper(this.deps, id, input, cashierId);
  }

  async createQrOrder(input: CreateQrOrderInput): Promise<QrOrderResponse> {
    return createQrOrderHelper(this.deps, input);
  }

  async checkQrOrderStillPending(input: {
    orderId: number;
    kind?: string;
    batchNo?: number;
  }): Promise<{ stillPending: boolean }> {
    return checkQrOrderStillPendingHelper(this.deps, input);
  }

  async getTableGrid(includePushAlertState = false) {
    return getTableGridHelper(this.deps, includePushAlertState);
  }

  async rotateTakeawayQr(userId?: number) {
    return rotateTakeawayQrHelper(this.deps, userId);
  }

  async shortenLegacyQrTokens(userId?: number) {
    return shortenLegacyQrTokensHelper(this.deps, userId);
  }

  async createTable(input: CreateDiningTableInput, userId?: number) {
    return createTableHelper(this.deps, input, userId);
  }

  async updateTable(id: number, input: UpdateDiningTableInput, userId?: number) {
    return updateTableHelper(this.deps, id, input, userId);
  }

  async deleteTable(id: number, userId?: number) {
    return deleteTableHelper(this.deps, id, userId);
  }

  async rotateTableQr(id: number, userId?: number) {
    return rotateTableQrHelper(this.deps, id, userId);
  }

  async getOrder(id: number) {
    const order = await this.prisma.order.findUnique({
      where: { id },
      include: {
        table: { select: { id: true, name: true } },
        items: {
          orderBy: [{ batchNo: 'asc' }, { id: 'asc' }],
          include: { product: { include: { comboParents: { include: { childProduct: true } } } } },
        },
      },
    }) as OrderRow | null;
    if (!order) throw new NotFoundException({ message: 'Không tìm thấy đơn hàng' });
    let tableCurrentActiveOrder: Record<string, unknown> | null | undefined;
    if (
      order.tableSeatState === 'QUEUED' &&
      order.tableId !== null &&
      typeof (this.prisma.diningTable as { findUnique?: unknown })?.findUnique === 'function'
    ) {
      const tableSnap = await this.prisma.diningTable.findUnique({
        where: { id: order.tableId },
        select: {
          name: true,
          activeOrder: {
            select: {
              id: true,
              orderCode: true,
              orderType: true,
              orderSource: true,
              tableId: true,
              takeawayNumber: true,
              takeawayLabelFormat: true,
              tableSeatState: true,
              tableReleasedAt: true,
              provisionalPrintedAt: true,
              status: true,
              subtotalAmount: true,
              discountAmount: true,
              totalAmount: true,
              createdAt: true,
              items: { select: { batchNo: true, kitchenStatus: true, itemSource: true, createdAt: true } },
            },
          },
        },
      });
      if (tableSnap?.activeOrder && tableSnap.activeOrder.id !== order.id) {
        tableCurrentActiveOrder = orderSummary(
          tableSnap.activeOrder as unknown as OrderRow,
          tableSnap.name,
        );
      } else {
        tableCurrentActiveOrder = null;
      }
    }
    let tableHeldPaidOrder: { orderId: number; orderCode: string; totalAmount: number; paidAt: string } | null | undefined;
    if (order.orderType === 'DINE_IN' && order.tableId !== null && ['PENDING', 'SERVING'].includes(order.status)) {
      const held = await findHeldPaidOrderForTable(this.prisma, order.tableId, order.id);
      tableHeldPaidOrder = held
        ? {
            orderId: held.id,
            orderCode: held.orderCode,
            totalAmount: toMoneyNumber(held.totalAmount),
            paidAt: (held.paidAt ?? new Date(0)).toISOString(),
          }
        : null;
    }
    return this.orderDetail(order, tableCurrentActiveOrder, tableHeldPaidOrder);
  }

  async approveQrOrder(id: number, input: ApproveQrOrderInput, cashierId: number) {
    return approveQrOrderHelper(this.deps, id, input, cashierId);
  }

  async cancelOrder(
    id: number,
    input: VoidInvoiceRequest,
    cashierId?: number,
    attempt = 0,
    extraLockOrderIds: number[] = [],
  ): Promise<ReturnType<typeof CancelOrderResponseSchema.parse>> {
    const parsed = this.parseRequest(VoidInvoiceRequestSchema, input);
    let result: {
      order: OrderRow;
      previousStatus: string;
      wasDetached: boolean;
      wasQueued: boolean;
      tableOutcome: { tableBecameAvailable: boolean; promotedOrderId: number | null } | null;
      tableId: number | null;
      tableLabel: string | null;
      allActiveItems: NonNullable<OrderRow['items']>;
      prevSubtotal: number;
      prevDiscount: number;
      prevTotal: number;
      discountLabel: string | null;
      kitchenCancellationSlips: Array<{ station: KitchenStation; tableLabel: string; itemName: string; quantity: number }>;
    };
    try {
      result = await this.prisma.$transaction(async (tx) => {
        const lockIds = [...new Set([id, ...extraLockOrderIds])];
        await this.lockOrders(tx, lockIds);
        const lockedSet = new Set(lockIds);

        const snapshot = await tx.order.findUnique({ where: { id }, select: { id: true, tableId: true } });
        if (!snapshot) throw new NotFoundException({ message: 'Không tìm thấy đơn hàng' });
        if (snapshot.tableId !== null) await this.lockTables(tx, [snapshot.tableId]);
        const current = await tx.order.findUnique({
          where: { id },
          include: {
            table: { select: { name: true } },
            items: {
              where: { kitchenStatus: { in: ['NEW', 'PRINTED'] } },
              include: {
                product: {
                  include: {
                    comboParents: {
                      include: { childProduct: { select: { name: true, station: true } } },
                    },
                  },
                },
              },
              orderBy: { id: 'asc' },
            },
          },
        }) as OrderRow | null;
        if (!current) throw new NotFoundException({ message: 'Không tìm thấy đơn hàng' });
        if (!['PENDING', 'SERVING'].includes(current.status)) {
          throw this.conflict('POS_ORDER_NOT_ACTIVE', 'Chỉ có thể huỷ đơn hàng đang mở hoặc đang phục vụ');
        }
        await ensureQueuedOrderLockedForLeave(tx, current.tableId, current, lockedSet);

        const tableLabel = current.table?.name ?? (current.orderType === 'TAKEAWAY' ? formatOrderTakeawayLabel(current.takeawayNumber, current.takeawayLabelFormat) : null);
        const slipLabel = tableLabel ?? `Đơn #${current.orderCode}`;
        const allActiveItems = (current.items ?? []).filter((item) => item.kitchenStatus !== 'CANCELLED');
        const printedItems = allActiveItems.filter((item) => item.kitchenStatus === 'PRINTED' || item.kitchenStatus === undefined);
        const kitchenCancellationSlips: Array<{ station: KitchenStation; tableLabel: string; itemName: string; quantity: number }> = [];
        for (const printedItem of printedItems) {
          const itemSlips = await this.cancellationSlips(tx, printedItem, slipLabel);
          kitchenCancellationSlips.push(...itemSlips);
        }

        await tx.orderItem.deleteMany({ where: { orderId: id, kitchenStatus: 'NEW' } });
        await tx.orderItem.updateMany({ where: { orderId: id, kitchenStatus: 'PRINTED' }, data: { kitchenStatus: 'CANCELLED' } });

        const updated = await tx.order.update({
          where: { id },
          data: {
            status: 'VOIDED',
            voidReason: parsed.voidReason,
            subtotalAmount: new Prisma.Decimal(0),
            discountAmount: new Prisma.Decimal(0),
            discountId: null,
            discountSnapshot: Prisma.JsonNull,
            paymentAccountId: null,
            totalAmount: new Prisma.Decimal(0),
            cashierId: cashierId ?? current.cashierId,
            ...(isSystemAccountRequest() ? { voidedBySystem: true } : {}),
          },
        });

        const tableOutcome = current.tableId !== null
          ? await releaseOrPromoteTable(tx, current.tableId, current, lockedSet)
          : null;
        const prevItemsTotal = allActiveItems.reduce(
          (sum, item) => sum + toMoneyNumber(item.unitPrice) * Number(item.quantity ?? 1),
          0,
        );
        const prevSubtotal = current.subtotalAmount !== undefined ? toMoneyNumber(current.subtotalAmount) : prevItemsTotal;
        const prevDiscount = toMoneyNumber(current.discountAmount);
        const prevTotal = current.totalAmount !== undefined
          ? toMoneyNumber(current.totalAmount)
          : Math.max(0, prevSubtotal - prevDiscount);
        const discountSnap = extractDiscountSnapshot(current.discountSnapshot);

        return {
          order: updated as OrderRow,
          previousStatus: current.status,
          wasDetached: current.tableSeatState === 'DETACHED',
          wasQueued: current.tableSeatState === 'QUEUED',
          tableOutcome: tableOutcome
            ? { tableBecameAvailable: tableOutcome.tableBecameAvailable, promotedOrderId: tableOutcome.promotedOrderId }
            : null,
          tableId: current.tableId,
          tableLabel,
          allActiveItems,
          prevSubtotal,
          prevDiscount,
          prevTotal,
          discountLabel: discountSnap ? (discountSnap.code ?? discountSnap.name) : null,
          kitchenCancellationSlips,
        };
      });
    } catch (error) {
      if (error instanceof RetryWithLockedOrders && attempt < 15) {
        return this.cancelOrder(id, input, cashierId, attempt + 1, [
          ...new Set([...extraLockOrderIds, ...error.extraLockOrderIds]),
        ]);
      }
      throw error;
    }

    this.gateway.emitOrderStatusUpdated(id, {
      status: 'VOIDED',
      message: result.wasQueued || result.wasDetached ? 'Đơn hàng đã được huỷ' : 'Đơn hàng đã được huỷ và giải phóng bàn',
      ...(parsed.voidReason ? { reason: parsed.voidReason } : {}),
    });
    if (result.tableId !== null && result.tableOutcome && (result.tableOutcome.tableBecameAvailable || result.tableOutcome.promotedOrderId)) {
      this.gateway.emitTableAvailabilityChanged?.({
        tableId: result.tableId,
        reason: result.tableOutcome.promotedOrderId ? 'QUEUED_PROMOTED' : 'VOIDED',
        availableForNewGuest: result.tableOutcome.tableBecameAvailable,
        timestamp: new Date().toISOString(),
      });
    }
    this.gateway.emitTableGridSync({ orderId: id, tableId: result.tableId, status: 'AVAILABLE' });
    if (cashierId) {
      const changes: AuditChangeEntry[] = [];
      addChange(changes, 'Trạng thái đơn', formatOrderStatusVi(result.previousStatus), 'Đã huỷ', {
        group: 'Trạng thái',
        kind: 'status',
      });
      if (result.tableId !== null && result.tableLabel) {
        const prevTableState = result.previousStatus === 'PENDING' ? 'Chờ duyệt QR' : 'Có khách';
        addChange(changes, 'Vị trí bàn', `${result.tableLabel} (${prevTableState})`, `${result.tableLabel} (Bàn trống)`, {
          group: 'Trạng thái',
          kind: 'status',
        });
      } else if (result.tableLabel) {
        addChange(changes, 'Đơn Mang về', result.tableLabel, 'Đã huỷ', {
          group: 'Trạng thái',
          kind: 'status',
        });
      }
      if (result.allActiveItems.length > 0) {
        const cancelSlipNote = result.kitchenCancellationSlips.length > 0
          ? `Đã huỷ toàn bộ (${result.allActiveItems.length} dòng; phát ${result.kitchenCancellationSlips.length} phiếu báo huỷ bếp)`
          : `Đã huỷ toàn bộ (${result.allActiveItems.length} dòng món chưa báo bếp)`;
        addChange(
          changes,
          `Danh sách món (${result.allActiveItems.length} dòng)`,
          formatOrderItemsForAudit(result.allActiveItems, { includeStatus: true }),
          cancelSlipNote,
          { group: 'Danh sách món', kind: 'list', collapsible: result.allActiveItems.length > 5 },
        );
      }
      addChange(changes, 'Tạm tính món', formatAuditMoney(result.prevSubtotal), '0đ', {
        group: 'Tiền & Giảm giá',
        kind: 'money',
      });
      if (result.prevDiscount > 0 || result.discountLabel) {
        addChange(
          changes,
          'Giảm giá đang áp',
          `${result.discountLabel ? `${result.discountLabel} ` : ''}(-${formatAuditMoney(result.prevDiscount)})`,
          'Đã gỡ (0đ)',
          { group: 'Tiền & Giảm giá', kind: 'money' },
        );
      }
      addChange(changes, 'Tổng tiền đơn', formatAuditMoney(result.prevTotal), '0đ', {
        group: 'Tiền & Giảm giá',
        kind: 'money',
      });

      await this.auditLogService?.record({
        module: 'POS',
        action: 'Huỷ đơn',
        detail: `${result.order.orderCode} (${parsed.voidReason})`,
        message: 'huỷ đơn đang phục vụ',
        actor: cashierId,
        metadata: buildAuditMetadata({
          operationType: 'STATE_CHANGE',
          subject: result.tableLabel ? `${result.order.orderCode} · ${result.tableLabel}` : result.order.orderCode,
          reason: parsed.voidReason,
          changes,
          extra: {
            orderId: id,
            orderCode: result.order.orderCode,
            ...(result.tableLabel ? { tableLabel: result.tableLabel } : {}),
          },
        }),
      });
    }
    return CancelOrderResponseSchema.parse({
      orderId: id,
      status: 'VOIDED',
      tableId: result.tableId,
      requireCancellationSlip: result.kitchenCancellationSlips.length > 0,
      kitchenCancellationSlips: result.kitchenCancellationSlips,
    });
  }

  /** Khoá so sánh 2 dòng món có thể gộp: cùng món, giá (đã gồm tuỳ chọn), ghi chú, cờ mang về và tuỳ chọn. */
  private orderItemMergeKey(item: {
    productId: number;
    unitPrice: Prisma.Decimal | number | string;
    itemNote?: string | null;
    isTakeaway?: boolean;
    modifiersSnapshot: unknown;
  }): string {
    return JSON.stringify([
      item.productId,
      new Prisma.Decimal(item.unitPrice).toFixed(2),
      (item.itemNote ?? '').trim(),
      Boolean(item.isTakeaway),
      buildCanonicalModifierKey(item.modifiersSnapshot),
    ]);
  }

  async patchOrderItems(id: number, input: PatchOrderItemsInput, userId?: number) {
    const parsed = this.parseRequest(PatchOrderItemsSchema, input);
    const result = await this.prisma.$transaction(async (tx) => {
      await this.lockOrders(tx, [id]);
      const snapshot = await tx.order.findUnique({ where: { id }, select: { id: true, tableId: true } });
      if (!snapshot) throw new NotFoundException({ message: 'Không tìm thấy đơn hàng' });
      if (snapshot.tableId !== null) await this.lockTables(tx, [snapshot.tableId]);
      const order = await tx.order.findUnique({
        where: { id },
        include: {
          table: { select: { id: true, name: true } },
          items: {
            include: { product: { include: { comboParents: { include: { childProduct: { select: { name: true, station: true } } } } } } },
          },
        },
      }) as OrderRow | null;
      if (!order) throw new NotFoundException({ message: 'Không tìm thấy đơn hàng' });
      if (!['PENDING', 'SERVING'].includes(order.status)) throw this.conflict('POS_ORDER_NOT_ACTIVE', 'Đơn hàng không còn mở để sửa món');

      const slips: Array<{ station: KitchenStation; tableLabel: string; itemName: string; quantity: number }> = [];
      const itemsById = new Map((order.items ?? []).map((item) => [item.id, item]));
      const changedIds = new Set<number>();
      const tableLabel = order.table?.name ?? formatOrderTakeawayLabel(order.takeawayNumber, order.takeawayLabelFormat);

      for (const itemId of parsed.removeItemIds ?? []) {
        const item = itemsById.get(itemId);
        if (!item || changedIds.has(itemId)) throw new NotFoundException({ message: 'Không tìm thấy món trong đơn hàng' });
        changedIds.add(itemId);
        if (item.kitchenStatus === 'NEW') await tx.orderItem.delete({ where: { id: itemId } });
        else if (item.kitchenStatus === 'PRINTED') {
          await tx.orderItem.update({ where: { id: itemId }, data: { kitchenStatus: 'CANCELLED' } });
          slips.push(...await this.cancellationSlips(tx, item, tableLabel));
        } else throw this.conflict('POS_ORDER_NOT_ACTIVE', 'Món đã huỷ không thể sửa tiếp');
      }

      const replacementsByOrderItemId = new Map<number, Awaited<ReturnType<typeof this.resolveItems>>[number]>();
      for (const update of parsed.updates ?? []) {
        const item = itemsById.get(update.orderItemId);
        if (!item || changedIds.has(update.orderItemId)) throw new NotFoundException({ message: 'Không tìm thấy món trong đơn hàng' });
        changedIds.add(update.orderItemId);
        if (item.kitchenStatus === 'CANCELLED') throw this.conflict('POS_ORDER_NOT_ACTIVE', 'Món đã huỷ không thể sửa tiếp');
        if (update.expectedKitchenStatus === 'NEW' && item.kitchenStatus !== 'NEW') {
          throw this.conflict(
            ErrorCodes.POS_ITEM_ALREADY_PRINTED,
            'Món này vừa được tách xuống bếp, không thể sửa trực tiếp tuỳ chọn nữa',
          );
        }

        const isOnlyTakeawayToggle =
          update.isTakeaway !== undefined &&
          update.quantity === undefined &&
          update.modifiers === undefined &&
          update.itemNote === undefined;

        if (isOnlyTakeawayToggle) {
          await tx.orderItem.update({
            where: { id: item.id },
            data: { isTakeaway: Boolean(update.isTakeaway) },
          });
          continue;
        }

        const replacementInput: CreateOrderItemInput = {
          productId: item.productId,
          quantity: update.quantity ?? item.quantity,
          modifiers: update.modifiers ?? this.modifierSelections(item.modifiersSnapshot),
          itemNote: update.itemNote === undefined ? (item.itemNote ?? undefined) : (update.itemNote ?? undefined),
          isTakeaway: update.isTakeaway ?? item.isTakeaway ?? false,
        };
        const [replacement] = await this.resolveItems(tx, [replacementInput]);
        replacementsByOrderItemId.set(update.orderItemId, replacement);
        if (item.kitchenStatus === 'NEW') {
          await tx.orderItem.update({ where: { id: item.id }, data: {
            quantity: replacement.quantity,
            unitPrice: replacement.unitPrice,
            modifiersSnapshot: replacement.modifiersSnapshot,
            itemNote: replacement.itemNote,
            ...(update.isTakeaway !== undefined ? { isTakeaway: replacement.isTakeaway } : {}),
          } });
        } else {
          await tx.orderItem.update({ where: { id: item.id }, data: { kitchenStatus: 'CANCELLED' } });
          slips.push(...await this.cancellationSlips(tx, item, tableLabel));
          const aggregate = await tx.orderItem.aggregate({ where: { orderId: id }, _max: { batchNo: true } });
          await tx.orderItem.create({ data: {
            orderId: id,
            ...replacement,
            batchNo: (aggregate._max.batchNo ?? 0) + 1,
            kitchenStatus: 'NEW',
          } });
        }
      }

      let resolvedAddedItems: Awaited<ReturnType<typeof this.resolveItems>> = [];
      if (parsed.addItems?.length) {
        resolvedAddedItems = await this.resolveItems(tx, parsed.addItems);
        // Gọi trùng món (cùng món, tuỳ chọn, ghi chú và giá hiện hành) thì cộng dồn vào dòng CHƯA gửi
        // bếp do quầy thêm, thay vì tạo dòng mới. Làm trong giao dịch đã khoá đơn nên luôn cộng trên số
        // lượng mới nhất: nhiều máy cùng chạm cũng không mất món. Món đã in bếp / khách gọi qua QR
        // đang chờ duyệt vẫn tách dòng để phiếu bếp và cảnh báo QR đúng.
        const mergeableByKey = new Map<string, { id: number }>();
        for (const item of order.items ?? []) {
          const source = (item as { itemSource?: string | null }).itemSource ?? 'POS_COUNTER';
          if (item.kitchenStatus !== 'NEW' || source !== 'POS_COUNTER' || changedIds.has(item.id)) continue;
          const key = this.orderItemMergeKey(item);
          if (!mergeableByKey.has(key)) mergeableByKey.set(key, item);
        }
        const itemsToCreate: typeof resolvedAddedItems = [];
        const pendingByKey = new Map<string, (typeof resolvedAddedItems)[number]>();
        for (const added of resolvedAddedItems) {
          const key = this.orderItemMergeKey(added);
          const existing = mergeableByKey.get(key);
          if (existing) {
            await tx.orderItem.update({ where: { id: existing.id }, data: { quantity: { increment: added.quantity } } });
            continue;
          }
          const pending = pendingByKey.get(key);
          if (pending) {
            pending.quantity += added.quantity;
            continue;
          }
          const copy = { ...added };
          pendingByKey.set(key, copy);
          itemsToCreate.push(copy);
        }
        if (itemsToCreate.length > 0) {
          const aggregate = await tx.orderItem.aggregate({ where: { orderId: id }, _max: { batchNo: true } });
          await tx.orderItem.createMany({ data: itemsToCreate.map((item) => ({
            orderId: id, ...item, batchNo: (aggregate._max.batchNo ?? 0) + 1, kitchenStatus: 'NEW',
          })) });
        }
      }

      const totals = await recomputeOrderTotals(tx, id, order.discountSnapshot ?? null);
      const totalAmount = totals.totalDecimal;

      const auditChanges: AuditChangeEntry[] = [];
      const cancelledItems: Array<{ name: string; quantity: number }> = [];
      for (const itemId of parsed.removeItemIds ?? []) {
        const item = itemsById.get(itemId);
        if (item) {
          const itemName = (item as { product?: { name?: string } }).product?.name ?? `Món #${item.productId}`;
          const mods = this.modifierNames(item.modifiersSnapshot);
          const desc = `${item.quantity}× ${itemName}${mods.length ? ` (${mods.join(', ')})` : ''}`;
          addChange(auditChanges, 'Xoá / huỷ món', desc, item.kitchenStatus === 'PRINTED' ? 'Đã huỷ (Báo bếp)' : 'Đã bỏ khỏi đơn', {
            group: 'Danh sách món',
          });
          cancelledItems.push({ name: itemName, quantity: item.quantity });
        }
      }
      for (const update of parsed.updates ?? []) {
        const item = itemsById.get(update.orderItemId);
        if (item) {
          const itemName = (item as { product?: { name?: string } }).product?.name ?? `Món #${item.productId}`;
          const oldMods = this.modifierNames(item.modifiersSnapshot);
          const replacement = replacementsByOrderItemId.get(update.orderItemId);
          const nextQty = update.quantity ?? item.quantity;
          if (nextQty < item.quantity) {
            cancelledItems.push({ name: itemName, quantity: item.quantity - nextQty });
          }
          const nextMods = replacement ? this.modifierNames(replacement.modifiersSnapshot) : oldMods;
          const oldNote = item.itemNote ?? '';
          const nextNote = update.itemNote === undefined ? oldNote : (update.itemNote ?? '');
          const oldDesc = `SL ${item.quantity}${oldMods.length ? ` • ${oldMods.join(', ')}` : ''}${oldNote ? ` • "${oldNote}"` : ''}`;
          const newDesc = `SL ${nextQty}${nextMods.length ? ` • ${nextMods.join(', ')}` : ''}${nextNote ? ` • "${nextNote}"` : ''}`;
          if (oldDesc !== newDesc) {
            addChange(auditChanges, `Sửa ${itemName}`, oldDesc, newDesc, { group: 'Danh sách món' });
          }
        }
      }
      if (resolvedAddedItems.length > 0) {
        const addedIds = [...new Set(resolvedAddedItems.map((i) => i.productId))];
        const addedProducts = addedIds.length && typeof tx.product?.findMany === 'function'
          ? await tx.product.findMany({ where: { id: { in: addedIds } }, select: { id: true, name: true } })
          : [];
        const nameById = new Map((addedProducts ?? []).map((p) => [p.id, p.name]));
        for (const added of resolvedAddedItems) {
          const name = nameById.get(added.productId) ?? `Món #${added.productId}`;
          const mods = this.modifierNames(added.modifiersSnapshot);
          const desc = `${added.quantity}× ${name}${mods.length ? ` (${mods.join(', ')})` : ''}`;
          addCreateField(auditChanges, 'Thêm món', desc, { group: 'Danh sách món' });
        }
      }
      const prevSubtotalNum = order.subtotalAmount !== undefined ? toMoneyNumber(order.subtotalAmount) : toMoneyNumber(order.totalAmount);
      const nextSubtotalNum = totals.subtotalAmount;
      if (prevSubtotalNum !== nextSubtotalNum) {
        addChange(auditChanges, 'Tạm tính món', formatAuditMoney(prevSubtotalNum), formatAuditMoney(nextSubtotalNum), {
          group: 'Tiền & Giảm giá',
          kind: 'money',
        });
      }
      const prevDiscountNum = toMoneyNumber(order.discountAmount);
      const nextDiscountNum = totals.discountAmount;
      if (prevDiscountNum !== nextDiscountNum) {
        addChange(auditChanges, 'Giảm giá', formatAuditMoney(prevDiscountNum), formatAuditMoney(nextDiscountNum), {
          group: 'Tiền & Giảm giá',
          kind: 'money',
        });
      }
      const prevTotalNum = Number(order.totalAmount ?? 0);
      const nextTotalNum = totalAmount.toNumber();
      if (prevTotalNum !== nextTotalNum) {
        addChange(auditChanges, 'Tổng tạm tính', formatAuditMoney(prevTotalNum), formatAuditMoney(nextTotalNum), {
          group: 'Tiền & Giảm giá',
          kind: 'money',
        });
      }
      if (slips.length > 0) {
        addCreateField(
          auditChanges,
          'Phiếu báo huỷ bếp',
          slips.map((s) => `${s.quantity}× ${s.itemName} (${formatStationVi(s.station)})`).join('\n'),
          { group: 'Bếp chế biến', kind: 'list', emptyFrom: 'Không có' },
        );
      }

      return {
        response: PatchOrderItemsResponseSchema.parse({
          orderId: id,
          subtotalAmount: totals.subtotalAmount,
          discountAmount: totals.discountAmount,
          totalAmount: totals.totalAmount,
          discountWarning: totals.warningCode,
          requireCancellationSlip: slips.length > 0,
          kitchenCancellationSlips: slips,
        }),
        orderCode: order.orderCode,
        orderStatus: order.status,
        tableId: order.tableId,
        tableLabel,
        changes: auditChanges,
        cancelledItems,
      };
    });

    this.gateway.emitOrderStatusUpdated?.(id, {
      orderId: id,
      status: result.orderStatus,
    });
    this.gateway.emitQrOrderNotice?.(id, {
      orderId: id,
      tableId: result.tableId,
      kind: 'ITEMS_UPDATED',
      totalAmount: result.response.totalAmount,
      ...(result.cancelledItems.length > 0 ? { cancelledItems: result.cancelledItems } : {}),
      timestamp: new Date().toISOString(),
    });
    this.gateway.emitTableGridSync({ orderId: id, totalAmount: result.response.totalAmount });
    if (userId) {
      await this.auditLogService?.record({
        module: 'POS',
        action: 'Điều chỉnh món',
        detail: `${result.orderCode ?? `#${id}`}`,
        message: 'điều chỉnh món trong đơn',
        actor: userId,
        metadata: buildAuditMetadata({
          operationType: 'UPDATE',
          subject: [result.orderCode ?? `Đơn #${id}`, result.tableLabel].filter(Boolean).join(' · '),
          changes: result.changes,
          extra: {
            orderId: id,
            ...(result.orderCode ? { orderCode: result.orderCode } : {}),
            ...(result.tableLabel ? { tableLabel: result.tableLabel } : {}),
            totalAmount: result.response.totalAmount,
          },
        }),
      });
    }
    return result.response;
  }

  async tableAction(id: number, input: TableActionRequest, userId?: number) {
    let transferSnap: TableTransferAuditSnapshot | undefined;
    const res = await this.tableTransferService.executeTableAction(id, input, userId, (snap) => {
      transferSnap = snap;
    });
    if (userId) {
      const tableActionLabels: Record<TableActionRequest['action'], { title: string; verb: string }> = {
        MOVE: { title: 'Chuyển bàn', verb: 'chuyển bàn' },
        MERGE: { title: 'Gộp bàn', verb: 'gộp bàn' },
        SWAP: { title: 'Đổi bàn', verb: 'đổi chỗ 2 bàn' },
        TO_TAKEAWAY: { title: 'Chuyển sang Mang về', verb: 'chuyển đơn sang Mang về' },
        SPLIT_TO_TABLE: { title: 'Tách đơn sang bàn', verb: 'tách món sang bàn mới' },
      };
      const label = tableActionLabels[input.action];
      const slip = res.kitchenTransferSlip;
      const toLabelFallback = input.action === 'TO_TAKEAWAY'
        ? formatOrderTakeawayLabel(res.takeawayNumber, res.takeawayLabelFormat)
        : `Bàn #${input.targetTableId}`;
      const fromLabel = transferSnap?.fromLabel ?? slip?.fromLabel ?? (res.sourceTableId ? `Bàn #${res.sourceTableId}` : 'Mang về');
      const toLabel = transferSnap?.toLabel ?? slip?.toLabel ?? toLabelFallback;
      const orderCode = transferSnap?.orderCode ?? slip?.orderCode;
      const detailText = slip
        ? `từ ${slip.fromLabel} sang ${slip.toLabel} (đơn ${slip.orderCode})`
        : input.action === 'TO_TAKEAWAY'
          ? `cho đơn #${id} sang ${formatOrderTakeawayLabel(res.takeawayNumber, res.takeawayLabelFormat)}`
          : `cho đơn #${id} sang bàn #${input.targetTableId}`;

      const changes: AuditChangeEntry[] = [];
      if (input.action === 'SWAP') {
        const otherCode = transferSnap?.targetOrderCode ?? 'Đơn bàn đích';
        addChange(changes, `Vị trí đơn ${orderCode ?? `#${id}`}`, fromLabel, toLabel, {
          group: 'Chuyển đổi bàn',
          kind: 'status',
        });
        addChange(changes, `Vị trí đơn ${otherCode}`, toLabel, fromLabel, {
          group: 'Chuyển đổi bàn',
          kind: 'status',
        });
      } else if (input.action === 'MERGE') {
        addChange(changes, 'Vị trí phục vụ', fromLabel, toLabel, {
          group: 'Gộp bàn & Đơn',
          kind: 'status',
        });
        if (fromLabel && res.sourceTableId !== null) {
          addChange(changes, `Trạng thái ${fromLabel}`, 'Có khách', 'Bàn trống', {
            group: 'Gộp bàn & Đơn',
            kind: 'status',
          });
        }
        const sourceSummary = transferSnap
          ? `${orderCode ?? `#${id}`} (${formatAuditMoney(transferSnap.sourceTotalAmount)}, ${transferSnap.sourceItemCount} món)`
          : (orderCode ?? `Đơn #${id}`);
        const targetLabel = transferSnap?.targetOrderCode ?? `Đơn tại ${toLabel}`;
        addChange(changes, 'Đơn nguồn', sourceSummary, `Đã gộp vào ${targetLabel}`, {
          group: 'Gộp bàn & Đơn',
          kind: 'status',
        });
        if (transferSnap?.targetTotalBefore !== null && transferSnap?.targetTotalBefore !== undefined && transferSnap?.targetTotalAfter !== null && transferSnap?.targetTotalAfter !== undefined) {
          addChange(
            changes,
            `Tổng đơn đích (${targetLabel})`,
            formatAuditMoney(transferSnap.targetTotalBefore),
            formatAuditMoney(transferSnap.targetTotalAfter),
            { group: 'Gộp bàn & Đơn', kind: 'money' },
          );
        }
        if (transferSnap?.sourceDiscountCode) {
          addChange(changes, 'Giảm giá đơn nguồn', transferSnap.sourceDiscountCode, 'Đã gỡ khi gộp bàn', {
            group: 'Gộp bàn & Đơn',
          });
        }
        if (transferSnap?.targetPromotedFromPending) {
          addChange(changes, `Trạng thái ${toLabel}`, 'Chờ duyệt (QR)', 'Đang phục vụ (tự xác nhận khi gộp)', {
            group: 'Gộp bàn & Đơn',
            kind: 'status',
          });
        }
        if (res.provisionalInvalidated) {
          addChange(changes, 'Phiếu tạm tính bàn đích', 'Đã in', 'Đã huỷ hiệu lực — cần in lại', {
            group: 'Gộp bàn & Đơn',
            kind: 'status',
          });
        }
      } else if (input.action === 'SPLIT_TO_TABLE') {
        addChange(changes, 'Bàn nguồn', fromLabel, `${fromLabel} (còn ${formatAuditMoney(res.sourceRemainingTotalAmount ?? 0)})`, {
          group: 'Tách đơn sang bàn mới',
          kind: 'status',
        });
        addChange(changes, 'Bàn đích', 'Bàn trống', `${toLabel} (${res.createdOrderCode ?? 'Đơn mới'})`, {
          group: 'Tách đơn sang bàn mới',
          kind: 'status',
        });
        if (transferSnap?.movedItemsSummary && transferSnap.movedItemsSummary.length > 0) {
          addCreateField(
            changes,
            'Danh sách món đã tách',
            transferSnap.movedItemsSummary.join('\n'),
            { group: 'Tách đơn sang bàn mới', kind: 'list', collapsible: transferSnap.movedItemsSummary.length > 3 },
          );
        }
        if (res.createdOrderTotalAmount !== undefined) {
          addChange(
            changes,
            `Tổng tiền đơn mới (${res.createdOrderCode ?? ''})`.trim(),
            formatAuditMoney(0),
            formatAuditMoney(res.createdOrderTotalAmount),
            { group: 'Tách đơn sang bàn mới', kind: 'money' },
          );
        }
        if (res.provisionalInvalidated) {
          addChange(changes, 'Phiếu tạm tính đơn gốc', 'Đã in', 'Đã huỷ hiệu lực — cần in lại', {
            group: 'Tách đơn sang bàn mới',
            kind: 'status',
          });
        }
      } else {
        addChange(changes, 'Vị trí phục vụ', fromLabel, toLabel, {
          group: 'Chuyển đổi vị trí',
          kind: 'status',
        });
        if (res.sourceTableId !== null) {
          addChange(changes, `Trạng thái ${fromLabel}`, 'Có khách', 'Bàn trống', {
            group: 'Chuyển đổi vị trí',
            kind: 'status',
          });
        }
        if (input.action === 'MOVE') {
          addChange(changes, `Trạng thái ${toLabel}`, 'Bàn trống', 'Có khách', {
            group: 'Chuyển đổi vị trí',
            kind: 'status',
          });
        }
      }
      const stations = transferSnap?.affectedStations ?? slip?.affectedStations ?? [];
      if (stations.length > 0) {
        addCreateField(
          changes,
          'Phiếu báo bếp đổi bàn',
          stations.map((s) => formatStationVi(s)).join(', '),
          { group: 'Bếp chế biến', emptyFrom: 'Không cần in' },
        );
      }

      await this.auditLogService?.record({
        module: 'POS',
        action: label.title,
        detail: detailText,
        message: `${label.verb} ${detailText}`,
        actor: userId,
        metadata: buildAuditMetadata({
          operationType: 'STATE_CHANGE',
          subject: [orderCode ?? `Đơn #${id}`, `${fromLabel} → ${toLabel}`].join(' · '),
          reason: input.reason,
          changes,
          extra: {
            orderId: id,
            reason: input.reason,
            fromLabel,
            toLabel,
            ...(orderCode ? { orderCode } : {}),
            ...(res.createdOrderCode ? { createdOrderCode: res.createdOrderCode } : {}),
            ...(transferSnap?.isHeldTransfer ? { isHeldTransfer: true } : {}),
            ...(transferSnap?.linkedOrderCode ? { linkedOrderCode: transferSnap.linkedOrderCode } : {}),
            ...(slip ? { affectedStations: slip.affectedStations } : { targetTableId: input.targetTableId ?? null }),
          },
        }),
      });
    }
    return res;
  }

  async getApplicableDiscounts(id: number) {
    return getApplicableDiscountsHelper(this.deps, id);
  }

  async applyDiscount(id: number, input: ApplyPosDiscountRequest, user: AuthPrincipal) {
    return applyDiscountHelper(this.deps, id, input, user);
  }

  async removeDiscount(id: number, userId?: number) {
    return removeDiscountHelper(this.deps, id, userId);
  }

  async getProvisionalBill(id: number) {
    return getProvisionalBillHelper(this.deps, id);
  }

  async createProvisionalBill(id: number, userId?: number, options?: ProvisionalBillRequest) {
    return createProvisionalBillHelper(this.deps, id, userId, options);
  }

  async releaseTableForCheckout(id: number, input?: ReleaseTableForCheckoutRequest, userId?: number) {
    return releaseTableForCheckoutHelper(this.deps, id, input, userId);
  }

  async restoreDetachedOrder(id: number, input?: RestoreDetachedOrderRequest, userId?: number) {
    return restoreDetachedOrderHelper(this.deps, id, input, userId);
  }

  async mergeQueuedOrderIntoTable(id: number, userId?: number) {
    return mergeQueuedOrderIntoTableHelper(this.deps, id, userId);
  }

  async handoverTakeawayOrder(id: number, userId?: number) {
    return handoverTakeawayOrderHelper(this.deps, id, userId);
  }

  async undoHandoverTakeawayOrder(id: number, userId?: number) {
    return undoHandoverTakeawayOrderHelper(this.deps, id, userId);
  }

  async handoverAllTakeaways(userId?: number) {
    return handoverAllTakeawaysHelper(this.deps, userId);
  }

  async releaseTableHold(id: number, userId: number) {
    return releaseTableHoldHelper(this.deps, id, userId);
  }

  async undoTableHold(id: number, userId: number) {
    return undoTableHoldHelper(this.deps, id, userId);
  }

  async getSplitProvisionalBill(id: number, input: SplitProvisionalBillRequest, userId?: number) {
    return getSplitProvisionalBillHelper(this.deps, id, input, userId);
  }

  async checkout(id: number, input: CheckoutOrderRequest, cashierId: number, sessionId?: string) {
    return checkoutHelper(this.deps, id, input, cashierId, sessionId);
  }

  async splitCheckout(id: number, input: SplitCheckoutOrderRequest, cashierId: number, sessionId?: string) {
    return splitCheckoutHelper(this.deps, id, input, cashierId, sessionId);
  }

  async splitKitchen(id: number, userId?: number, options?: SplitKitchenRequest) {
    let splitSnap: KitchenSplitAuditSnapshot | undefined;
    const res = await this.kitchenSplitService.splitKitchen(id, userId, (snap) => {
      splitSnap = snap;
    }, options);
    if (userId && Array.isArray(res.tickets) && res.tickets.length > 0) {
      const orderMeta = typeof this.prisma.order?.findUnique === 'function'
        ? await this.prisma.order.findUnique({
            where: { id },
            select: { orderCode: true, orderType: true, takeawayNumber: true, takeawayLabelFormat: true, table: { select: { name: true } } },
          })
        : null;
      const tableLabel =
        orderMeta?.table?.name ??
        (orderMeta?.orderType === 'TAKEAWAY'
          ? formatOrderTakeawayLabel(orderMeta.takeawayNumber, orderMeta.takeawayLabelFormat)
          : undefined);
      const batchNo = splitSnap?.batchNo ?? res.batchNo ?? 1;
      const changes: AuditChangeEntry[] = [];
      if (splitSnap?.previousStatus === 'PENDING') {
        addChange(changes, 'Trạng thái đơn', 'Chờ duyệt QR', 'Đang phục vụ', {
          group: 'Trạng thái & Lượt tách',
          kind: 'status',
        });
      }
      if (splitSnap?.detachedOrderCode) {
        addChange(
          changes,
          'Đơn cũ trên bàn',
          `${splitSnap.detachedOrderCode} (Ngồi tại bàn)`,
          `${splitSnap.detachedOrderCode} (Chờ thanh toán tại quầy)`,
          { group: 'Trạng thái & Lượt tách', kind: 'status' },
        );
      }
      addChange(
        changes,
        'Lượt tách bếp',
        batchNo > 1 ? `Lượt ${batchNo - 1}` : 'Chưa tách bếp',
        `Lượt ${batchNo}`,
        { group: 'Trạng thái & Lượt tách', kind: 'status' },
      );
      const tickets = splitSnap?.tickets ?? res.tickets;
      const totalLines = tickets.reduce((sum, t) => sum + t.items.length, 0);
      addChange(
        changes,
        'Trạng thái món tách đợt này',
        `Mới (${totalLines} dòng món)`,
        `Đã báo bếp (${tickets.length} phiếu trạm)`,
        { group: 'Trạng thái & Lượt tách', kind: 'status' },
      );
      for (const ticket of tickets) {
        const lines = (ticket.items ?? []).map((item) =>
          formatAuditOrderLine({
            name: item.name,
            quantity: item.qty,
            modifiers: item.modifiers,
            note: item.note,
            isTakeaway: item.isTakeaway,
          }),
        );
        if (lines.length > 0) {
          addCreateField(changes, `Phiếu ${formatStationVi(ticket.station)}`, lines.join('\n'), {
            group: 'Chi tiết trạm bếp',
            kind: 'list',
            emptyFrom: 'Chưa báo bếp',
            collapsible: lines.length > 5,
          });
        }
      }
      const orderCode = orderMeta?.orderCode;
      await this.auditLogService?.record({
        module: 'POS',
        action: 'Tách phiếu bếp',
        detail: `${orderCode ?? `Đơn #${id}`} (${res.tickets.length} phiếu bếp)`,
        message: `gửi tách ${res.tickets.length} phiếu chế biến xuống bếp`,
        actor: userId,
        metadata: buildAuditMetadata({
          operationType: 'STATE_CHANGE',
          subject: [orderCode ?? `Đơn #${id}`, tableLabel].filter(Boolean).join(' · '),
          changes,
          extra: {
            orderId: id,
            ...(orderCode ? { orderCode } : {}),
            ...(tableLabel ? { tableLabel } : {}),
            ticketCount: res.tickets.length,
            batchNo,
          },
        }),
      });
    }
    return res;
  }

  async reprintKitchen(id: number, options?: ReprintKitchenRequest, userId?: number) {
    return this.kitchenSplitService.reprintKitchen(id, options, userId);
  }

  private readonly resolveItems = resolveOrderItems;
  private readonly totalForItems = totalForItems;
  private readonly createdOrderResponse = createdOrderResponse;
  private readonly orderDetail = orderDetail;
  private readonly cancellationSlips = cancellationSlips;
  private readonly modifierSelections = modifierSelections;
  private readonly modifierNames = modifierNames;
  private readonly businessDay = businessDay;
  private readonly lockOrderSequence = lockOrderSequence;
  private readonly nextOrderCode = nextOrderCode;
  private readonly lockOrders = lockOrders;
  private readonly lockTables = lockTables;
  private readonly parseRequest = parseRequest;
  private readonly conflict = posConflict;
}
