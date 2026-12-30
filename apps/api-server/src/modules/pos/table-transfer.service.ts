import { ConflictException, Inject, Injectable, Logger, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  ErrorCodes,
  KitchenStationSchema,
  QrTokenSchema,
  TableActionRequestSchema,
  TableActionResponseSchema,
} from '@fnb/shared';
import type { ErrorCode, KitchenStation, OrderType, TableActionRequest, TableActionResponse } from '@fnb/shared';
import { getRequestContext } from '../../common/context/request-context';
import { PrismaService } from '../../common/prisma/prisma.service';
import {
  getOrCreateTakeawayQrToken,
  signTakeawayGuestSessionToken,
} from '../../common/security/takeaway-qr.util';
import {
  formatOrderTakeawayLabel,
  resolveStoreTakeawayLabelFormat,
} from '../../common/utils/takeaway-format.util';
import {
  toMoneyNumber,
} from '../../common/audit/audit-change.util';
import { PosSocketGateway } from '../../gateways/pos-socket.gateway';
import { extractDiscountSnapshot, hasOrderDiscount, recomputeOrderTotals } from './order-totals.helper';
import { allocateTakeawayNumber } from './takeaway-sequence.helper';
import { releaseDraftsForOccupiedTable } from './helpers/pos-drafts.helper';
import {
  RetryWithLockedOrders,
  businessDay,
  findHeldPaidOrderForTable,
  findQueuedOrderForTable,
  hasDiscountedSplitOrderInTx,
  lockOrderSequence,
  mergeOrderNotes,
  nextOrderCode,
  releaseHeldPaidOrderInTx,
} from './helpers/pos-shared.helper';
import { mergeTableQrGrants, signTableGuestSessionToken } from '../../common/security/table-qr-session.util';

const activeStatuses = ['PENDING', 'SERVING'];

export interface TableTransferAuditSnapshot {
  action: TableActionRequest['action'];
  orderCode: string;
  fromLabel: string;
  toLabel: string;
  sourceOrderStatus: string;
  sourceTotalAmount: number;
  sourceItemCount: number;
  sourceDiscountCode: string | null;
  targetOrderCode: string | null;
  targetTotalBefore: number | null;
  targetTotalAfter: number | null;
  affectedStations: KitchenStation[];
  isHeldTransfer?: boolean;
  linkedOrderCode?: string | null;
  createdOrderCode?: string | null;
  createdOrderTotalAmount?: number | null;
  sourceRemainingTotalAmount?: number | null;
  movedItemsSummary?: string[];
  provisionalInvalidated?: boolean;
  targetPromotedFromPending?: boolean;
}

function extractModifierLabels(snapshot: unknown): string[] {
  if (!Array.isArray(snapshot)) return [];
  const labels: string[] = [];
  for (const entry of snapshot) {
    if (typeof entry === 'string') {
      const trimmed = entry.trim();
      if (trimmed) labels.push(trimmed);
    } else if (entry && typeof entry === 'object') {
      const rec = entry as { name?: unknown; label?: unknown; quantity?: unknown };
      const rawName = typeof rec.name === 'string' ? rec.name.trim() : typeof rec.label === 'string' ? rec.label.trim() : '';
      if (!rawName) continue;
      const qty = typeof rec.quantity === 'number' && Number.isFinite(rec.quantity) && rec.quantity > 1 ? ` x${rec.quantity}` : '';
      labels.push(`${rawName}${qty}`);
    }
  }
  return labels;
}

@Injectable()
export class TableTransferService {
  private readonly logger = new Logger(TableTransferService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(PosSocketGateway) private readonly gateway: PosSocketGateway,
  ) {}

  async executeTableAction(
    orderId: number,
    input: TableActionRequest,
    _userId?: number,
    auditCollector?: (snapshot: TableTransferAuditSnapshot) => void,
    attempt = 0,
    extraLockOrderIds: number[] = [],
  ): Promise<TableActionResponse> {
    const parsedInput = TableActionRequestSchema.safeParse(input);
    if (!parsedInput.success) {
      throw new UnprocessableEntityException({
        code: ErrorCodes.VALIDATION_FAILED,
        message: 'Dữ liệu không hợp lệ',
        details: { fieldErrors: parsedInput.error.flatten().fieldErrors },
      });
    }
    const parsed = parsedInput.data;

    let result: {
      response: TableActionResponse;
      action: TableActionRequest['action'];
      previousOrderId: number;
      redirectedOrderId: number;
      shouldEmitPrimaryRedirect: boolean;
      sourceNoticeStatus: 'PENDING' | 'SERVING';
      newTableId: number | null;
      newTableLabel: string;
      previousTableLabel: string;
      targetQrToken: string | undefined;
      targetOrderMode: OrderType;
      guestSessionToken: string;
      tableIds: number[];
      sourceAvailabilityEvent?: {
        tableId: number;
        reason: 'MOVED' | 'MERGED' | 'QUEUED_PROMOTED';
        availableForNewGuest: boolean;
      };
      releasedHeldOrderId?: number;
      targetPromotedFromPending?: boolean;
      secondRedirect: {
        orderId: number;
        fromTable: string;
        toTable: string;
        orderStatus: 'PENDING' | 'SERVING';
        targetQrToken?: string;
        targetOrderMode: OrderType;
        guestSessionToken: string;
      } | undefined;
      auditSnapshot: TableTransferAuditSnapshot;
    };
    try {
      result = await this.prisma.$transaction(async (tx) => {
      const sourceSnapshot = await tx.order.findUnique({
        where: { id: orderId },
        select: { id: true, orderType: true, tableId: true, takeawayNumber: true, status: true, tableHoldStatus: true },
      });
      if (!sourceSnapshot) throw new NotFoundException({ message: 'Không tìm thấy đơn hàng' });

      const targetSnapshot = parsed.action === 'TO_TAKEAWAY'
        ? null
        : await tx.diningTable.findUnique({
            where: { id: parsed.targetTableId! },
            select: { id: true, activeOrderId: true },
          });
      if (parsed.action !== 'TO_TAKEAWAY' && !targetSnapshot) {
        throw new NotFoundException({ message: 'Không tìm thấy bàn đích' });
      }
      const sourceTablePre = sourceSnapshot.tableId !== null
        ? await tx.diningTable.findUnique({
            where: { id: sourceSnapshot.tableId },
            select: { id: true, activeOrderId: true },
          })
        : null;
      const sourceQueuedSnapshot =
        parsed.action !== 'SWAP' && sourceSnapshot.tableId !== null
          ? await findQueuedOrderForTable(tx, sourceSnapshot.tableId, orderId)
          : null;
      const sourceHeldSnapshot =
        sourceSnapshot.tableId !== null
          ? await findHeldPaidOrderForTable(tx, sourceSnapshot.tableId, orderId)
          : null;
      const linkedSourceActiveOrderId =
        sourceSnapshot.status === 'PAID' &&
        sourceSnapshot.tableHoldStatus === 'HOLDING' &&
        sourceTablePre?.activeOrderId &&
        sourceTablePre.activeOrderId !== orderId
          ? sourceTablePre.activeOrderId
          : null;

      const relatedOrderIds = [...new Set([
        orderId,
        ...(parsed.action === 'MOVE' || parsed.action === 'TO_TAKEAWAY' || parsed.action === 'SPLIT_TO_TABLE' || !targetSnapshot || targetSnapshot.activeOrderId === null
          ? []
          : [targetSnapshot.activeOrderId]),
        ...(linkedSourceActiveOrderId ? [linkedSourceActiveOrderId] : []),
        ...(sourceQueuedSnapshot ? [sourceQueuedSnapshot.id] : []),
        ...(sourceHeldSnapshot ? [sourceHeldSnapshot.id] : []),
        ...extraLockOrderIds,
      ])];
      await this.lockOrders(tx, relatedOrderIds);
      const lockedSet = new Set(relatedOrderIds);
      await this.lockTables(tx, [sourceSnapshot.tableId, targetSnapshot?.id ?? null]);

      const source = await tx.order.findUnique({
        where: { id: orderId },
        include: {
          table: { select: { id: true, name: true } },
          items: {
            include: { product: { include: { comboParents: { include: { childProduct: { select: { station: true } } } } } } },
          },
        },
      });
      if (!source) throw new NotFoundException({ message: 'Không tìm thấy đơn hàng' });
      if (source.tableId !== sourceSnapshot.tableId || source.orderType !== sourceSnapshot.orderType) {
        throw this.conflict(ErrorCodes.POS_CONCURRENT_MODIFICATION, 'Đơn nguồn vừa thay đổi, vui lòng tải lại sơ đồ bàn');
      }

      const isSourceHeldPaid = source.status === 'PAID' && (source as { tableHoldStatus?: string }).tableHoldStatus === 'HOLDING';
      if (isSourceHeldPaid) {
        if (source.orderType !== 'DINE_IN' || source.tableId === null) {
          throw this.conflict(ErrorCodes.POS_ORDER_NOT_ACTIVE, 'Đơn giữ bàn không hợp lệ để thao tác');
        }
        if (parsed.action !== 'MOVE' && parsed.action !== 'SWAP') {
          throw this.conflict(
            ErrorCodes.POS_TABLE_HOLD_ACTION_NOT_ALLOWED,
            'Bàn đang giữ sau thanh toán chỉ hỗ trợ Chuyển sang bàn trống (MOVE) hoặc Hoán đổi với bàn đang phục vụ (SWAP)',
          );
        }
        const heldSourceTable = await tx.diningTable.findUnique({ where: { id: source.tableId } });
        if (!heldSourceTable) throw new NotFoundException({ message: 'Không tìm thấy bàn nguồn' });
        const heldTargetTable = await tx.diningTable.findUnique({ where: { id: parsed.targetTableId! } });
        if (!heldTargetTable) throw new NotFoundException({ message: 'Không tìm thấy bàn đích' });
        if (heldTargetTable.id === heldSourceTable.id) {
          throw this.conflict(ErrorCodes.POS_TABLE_NOT_AVAILABLE, 'Bàn đích không được trùng với bàn nguồn');
        }
        if (heldTargetTable.activeOrderId !== targetSnapshot!.activeOrderId) {
          throw this.conflict(ErrorCodes.POS_CONCURRENT_MODIFICATION, 'Bàn đích vừa thay đổi, vui lòng tải lại sơ đồ bàn');
        }

        const linkedActiveOrderId =
          heldSourceTable.activeOrderId !== null && heldSourceTable.activeOrderId !== source.id
            ? heldSourceTable.activeOrderId
            : null;
        if (linkedActiveOrderId !== null && !lockedSet.has(linkedActiveOrderId)) {
          throw new RetryWithLockedOrders([linkedActiveOrderId]);
        }
        const linkedOrder = linkedActiveOrderId !== null
          ? await tx.order.findUnique({
              where: { id: linkedActiveOrderId },
              include: {
                items: {
                  include: { product: { include: { comboParents: { include: { childProduct: { select: { station: true } } } } } } },
                },
              },
            })
          : null;
        if (linkedActiveOrderId !== null && (!linkedOrder || !activeStatuses.includes(linkedOrder.status) || linkedOrder.tableId !== heldSourceTable.id)) {
          throw this.conflict(ErrorCodes.POS_CONCURRENT_MODIFICATION, 'Đơn liên kết trên bàn nguồn vừa thay đổi, vui lòng tải lại sơ đồ bàn');
        }

        const heldNowIso = new Date().toISOString();
        const heldLogEntry = {
          action: parsed.action,
          fromTable: heldSourceTable.name,
          toTable: heldTargetTable.name,
          fromTableId: heldSourceTable.id,
          toTableId: heldTargetTable.id,
          timestamp: heldNowIso,
          reason: parsed.reason,
        };
        const heldSourceGrants = mergeTableQrGrants(source.qrTransferGrants, [{
          tableId: heldSourceTable.id,
          qrRevision: heldSourceTable.qrRevision,
        }]);
        const linkedSourceGrants = linkedOrder
          ? mergeTableQrGrants(linkedOrder.qrTransferGrants, [{
              tableId: heldSourceTable.id,
              qrRevision: heldSourceTable.qrRevision,
            }])
          : [];
        const rawTargetQrToken = (heldTargetTable as { qrToken?: unknown }).qrToken;
        const validTargetQrToken = QrTokenSchema.safeParse(rawTargetQrToken).success
          ? (rawTargetQrToken as string)
          : undefined;
        const rawSourceQrToken = (heldSourceTable as { qrToken?: unknown }).qrToken;
        const validSourceQrToken = QrTokenSchema.safeParse(rawSourceQrToken).success
          ? (rawSourceQrToken as string)
          : undefined;

        const targetHeld = await findHeldPaidOrderForTable(tx, heldTargetTable.id);
        const targetQueued = await findQueuedOrderForTable(tx, heldTargetTable.id, heldTargetTable.activeOrderId ?? undefined);
        const sourceQueued = await findQueuedOrderForTable(tx, heldSourceTable.id, linkedOrder?.id ?? source.id);

        if (parsed.action === 'MOVE') {
          if (heldTargetTable.status !== 'AVAILABLE' || heldTargetTable.activeOrderId !== null || targetHeld || targetQueued) {
            throw this.conflict(ErrorCodes.POS_TABLE_NOT_AVAILABLE, 'Bàn đích hiện không trống');
          }
          // Preserve paidAt so 45-min alert & +07:00 rollover remain anchored to original payment time.
          await tx.order.update({
            where: { id: source.id },
            data: {
              tableId: heldTargetTable.id,
              tableTransferLogs: this.appendLog(source.tableTransferLogs, heldLogEntry),
              qrTransferGrants: heldSourceGrants,
            },
          });
          if (linkedOrder) {
            await tx.order.update({
              where: { id: linkedOrder.id },
              data: {
                tableId: heldTargetTable.id,
                tableSeatState: 'SEATED',
                tableReleasedAt: null,
                tableTransferLogs: this.appendLog(linkedOrder.tableTransferLogs, heldLogEntry),
                qrTransferGrants: linkedSourceGrants,
              },
            });
            await tx.diningTable.update({
              where: { id: heldTargetTable.id },
              data: {
                status: linkedOrder.status === 'PENDING' ? 'PENDING' : 'OCCUPIED',
                activeOrderId: linkedOrder.id,
              },
            });
          } else {
            await tx.diningTable.update({
              where: { id: heldTargetTable.id },
              data: { status: 'OCCUPIED', activeOrderId: null },
            });
          }
          await releaseDraftsForOccupiedTable(tx, heldTargetTable.id);

          let heldSourceAvailability: { tableId: number; reason: 'MOVED' | 'MERGED' | 'QUEUED_PROMOTED'; availableForNewGuest: boolean };
          if (sourceQueued) {
            if (!lockedSet.has(sourceQueued.id)) {
              throw new RetryWithLockedOrders([sourceQueued.id]);
            }
            await tx.order.update({
              where: { id: sourceQueued.id },
              data: { tableSeatState: 'SEATED', tableReleasedAt: null },
            });
            await tx.diningTable.update({
              where: { id: heldSourceTable.id },
              data: {
                status: sourceQueued.status === 'PENDING' ? 'PENDING' : 'OCCUPIED',
                activeOrderId: sourceQueued.id,
              },
            });
            heldSourceAvailability = {
              tableId: heldSourceTable.id,
              reason: 'QUEUED_PROMOTED',
              availableForNewGuest: false,
            };
          } else {
            await tx.diningTable.update({
              where: { id: heldSourceTable.id },
              data: { status: 'AVAILABLE', activeOrderId: null },
            });
            heldSourceAvailability = {
              tableId: heldSourceTable.id,
              reason: 'MOVED',
              availableForNewGuest: true,
            };
          }

          const linkedStations = linkedOrder ? this.printedStations(linkedOrder.items) : [];
          const kitchenTransferSlip = linkedStations.length > 0 && linkedOrder ? {
            orderCode: linkedOrder.orderCode,
            fromLabel: heldSourceTable.name,
            toLabel: heldTargetTable.name,
            affectedStations: linkedStations,
          } : undefined;
          const redirectOrderId = linkedOrder?.id ?? source.id;
          const noticeStatus: 'PENDING' | 'SERVING' = linkedOrder?.status === 'PENDING' ? 'PENDING' : 'SERVING';

          return {
            response: TableActionResponseSchema.parse({
              action: parsed.action,
              sourceTableId: heldSourceTable.id,
              targetTableId: heldTargetTable.id,
              requireKitchenNoticePrint: kitchenTransferSlip !== undefined,
              kitchenTransferSlip,
            }),
            action: parsed.action,
            previousOrderId: redirectOrderId,
            redirectedOrderId: redirectOrderId,
            shouldEmitPrimaryRedirect: linkedOrder !== null,
            sourceNoticeStatus: noticeStatus,
            newTableId: heldTargetTable.id,
            newTableLabel: heldTargetTable.name,
            previousTableLabel: heldSourceTable.name,
            targetQrToken: validTargetQrToken,
            targetOrderMode: 'DINE_IN' as OrderType,
            guestSessionToken: signTableGuestSessionToken(
              redirectOrderId,
              heldTargetTable.id,
              (heldTargetTable as { qrRevision?: number }).qrRevision ?? 1,
            ),
            tableIds: [heldSourceTable.id, heldTargetTable.id],
            sourceAvailabilityEvent: heldSourceAvailability,
            secondRedirect: undefined,
            auditSnapshot: {
              action: parsed.action,
              orderCode: source.orderCode,
              fromLabel: heldSourceTable.name,
              toLabel: heldTargetTable.name,
              sourceOrderStatus: source.status,
              sourceTotalAmount: toMoneyNumber((source as { totalAmount?: unknown }).totalAmount),
              sourceItemCount: (source.items ?? []).reduce((sum, item) => sum + Number((item as { quantity?: number }).quantity ?? 1), 0),
              sourceDiscountCode: null,
              targetOrderCode: null,
              targetTotalBefore: null,
              targetTotalAfter: null,
              affectedStations: linkedStations,
              isHeldTransfer: true,
              linkedOrderCode: linkedOrder?.orderCode ?? null,
            } satisfies TableTransferAuditSnapshot,
          };
        }

        // Held SWAP with an OCCUPIED SERVING target table (no HOLDING, no QUEUED)
        if (targetHeld) {
          throw this.conflict(ErrorCodes.POS_TABLE_NOT_AVAILABLE, 'Bàn đích đang giữ cho khách đã thanh toán, không thể hoán đổi');
        }
        if (targetQueued || sourceQueued) {
          throw this.conflict(ErrorCodes.POS_TABLE_QUEUED_ORDER_EXISTS, 'Bàn đang có đơn khách mới chờ xử lý, không thể hoán đổi');
        }
        if (heldTargetTable.status !== 'OCCUPIED' || heldTargetTable.activeOrderId === null) {
          throw this.conflict(ErrorCodes.POS_TABLE_NOT_OCCUPIED, 'Bàn đích phải đang có đơn phục vụ để hoán đổi');
        }
        const targetOrder = await tx.order.findUnique({
          where: { id: heldTargetTable.activeOrderId },
          include: {
            items: {
              include: { product: { include: { comboParents: { include: { childProduct: { select: { station: true } } } } } } },
            },
          },
        });
        if (!targetOrder || targetOrder.status !== 'SERVING' || targetOrder.tableId !== heldTargetTable.id) {
          throw this.conflict(ErrorCodes.POS_ORDER_NOT_ACTIVE, 'Đơn ở bàn đích không ở trạng thái đang phục vụ');
        }
        const targetLogEntry = {
          ...heldLogEntry,
          fromTable: heldTargetTable.name,
          toTable: heldSourceTable.name,
          fromTableId: heldTargetTable.id,
          toTableId: heldSourceTable.id,
        };
        const targetQrGrants = mergeTableQrGrants(targetOrder.qrTransferGrants, [{
          tableId: heldTargetTable.id,
          qrRevision: heldTargetTable.qrRevision,
        }]);

        if (linkedOrder) {
          await tx.order.updateMany({
            where: { id: { in: [linkedOrder.id, targetOrder.id] } },
            data: { status: 'MERGED' },
          });
          await tx.order.update({ where: { id: linkedOrder.id }, data: { tableId: heldTargetTable.id } });
          await tx.order.update({ where: { id: targetOrder.id }, data: { tableId: heldSourceTable.id } });
          await tx.order.update({
            where: { id: linkedOrder.id },
            data: {
              status: linkedOrder.status,
              tableTransferLogs: this.appendLog(linkedOrder.tableTransferLogs, heldLogEntry),
              qrTransferGrants: linkedSourceGrants,
            },
          });
          await tx.order.update({
            where: { id: targetOrder.id },
            data: {
              status: targetOrder.status,
              tableTransferLogs: this.appendLog(targetOrder.tableTransferLogs, targetLogEntry),
              qrTransferGrants: targetQrGrants,
            },
          });
          await tx.order.update({
            where: { id: source.id },
            data: {
              tableId: heldTargetTable.id,
              tableTransferLogs: this.appendLog(source.tableTransferLogs, heldLogEntry),
              qrTransferGrants: heldSourceGrants,
            },
          });
          await tx.diningTable.update({
            where: { id: heldSourceTable.id },
            data: { status: 'OCCUPIED', activeOrderId: targetOrder.id },
          });
          await tx.diningTable.update({
            where: { id: heldTargetTable.id },
            data: {
              status: linkedOrder.status === 'PENDING' ? 'PENDING' : 'OCCUPIED',
              activeOrderId: linkedOrder.id,
            },
          });
        } else {
          await tx.order.update({
            where: { id: targetOrder.id },
            data: {
              tableId: heldSourceTable.id,
              tableTransferLogs: this.appendLog(targetOrder.tableTransferLogs, targetLogEntry),
              qrTransferGrants: targetQrGrants,
            },
          });
          await tx.order.update({
            where: { id: source.id },
            data: {
              tableId: heldTargetTable.id,
              tableTransferLogs: this.appendLog(source.tableTransferLogs, heldLogEntry),
              qrTransferGrants: heldSourceGrants,
            },
          });
          await tx.diningTable.update({
            where: { id: heldSourceTable.id },
            data: { status: 'OCCUPIED', activeOrderId: targetOrder.id },
          });
          await tx.diningTable.update({
            where: { id: heldTargetTable.id },
            data: { status: 'OCCUPIED', activeOrderId: null },
          });
        }
        await releaseDraftsForOccupiedTable(tx, heldSourceTable.id);
        await releaseDraftsForOccupiedTable(tx, heldTargetTable.id);

        const swapStations = [...new Set([
          ...(linkedOrder ? this.printedStations(linkedOrder.items) : []),
          ...this.printedStations(targetOrder.items),
        ])];
        const kitchenTransferSlip = swapStations.length > 0 ? {
          orderCode: linkedOrder?.orderCode ?? targetOrder.orderCode,
          fromLabel: heldSourceTable.name,
          toLabel: heldTargetTable.name,
          affectedStations: swapStations,
        } : undefined;
        const primaryOrderId = linkedOrder?.id ?? source.id;
        const noticeStatus: 'PENDING' | 'SERVING' = linkedOrder?.status === 'PENDING' ? 'PENDING' : 'SERVING';

        return {
          response: TableActionResponseSchema.parse({
            action: parsed.action,
            sourceTableId: heldSourceTable.id,
            targetTableId: heldTargetTable.id,
            requireKitchenNoticePrint: kitchenTransferSlip !== undefined,
            kitchenTransferSlip,
          }),
          action: parsed.action,
          previousOrderId: primaryOrderId,
          redirectedOrderId: primaryOrderId,
          shouldEmitPrimaryRedirect: linkedOrder !== null,
          sourceNoticeStatus: noticeStatus,
          newTableId: heldTargetTable.id,
          newTableLabel: heldTargetTable.name,
          previousTableLabel: heldSourceTable.name,
          targetQrToken: validTargetQrToken,
          targetOrderMode: 'DINE_IN' as OrderType,
          guestSessionToken: signTableGuestSessionToken(
            primaryOrderId,
            heldTargetTable.id,
            (heldTargetTable as { qrRevision?: number }).qrRevision ?? 1,
          ),
          tableIds: [heldSourceTable.id, heldTargetTable.id],
          sourceAvailabilityEvent: undefined,
          secondRedirect: {
            orderId: targetOrder.id,
            fromTable: heldTargetTable.name,
            toTable: heldSourceTable.name,
            orderStatus: 'SERVING' as const,
            targetQrToken: validSourceQrToken,
            targetOrderMode: 'DINE_IN' as OrderType,
            guestSessionToken: signTableGuestSessionToken(
              targetOrder.id,
              heldSourceTable.id,
              (heldSourceTable as { qrRevision?: number }).qrRevision ?? 1,
            ),
          },
          auditSnapshot: {
            action: parsed.action,
            orderCode: source.orderCode,
            fromLabel: heldSourceTable.name,
            toLabel: heldTargetTable.name,
            sourceOrderStatus: source.status,
            sourceTotalAmount: toMoneyNumber((source as { totalAmount?: unknown }).totalAmount),
            sourceItemCount: (source.items ?? []).reduce((sum, item) => sum + Number((item as { quantity?: number }).quantity ?? 1), 0),
            sourceDiscountCode: null,
            targetOrderCode: targetOrder.orderCode,
            targetTotalBefore: toMoneyNumber((targetOrder as { totalAmount?: unknown }).totalAmount),
            targetTotalAfter: toMoneyNumber((targetOrder as { totalAmount?: unknown }).totalAmount),
            affectedStations: swapStations,
            isHeldTransfer: true,
            linkedOrderCode: linkedOrder?.orderCode ?? null,
          } satisfies TableTransferAuditSnapshot,
        };
      }

      if (!activeStatuses.includes(source.status)) {
        throw this.conflict(ErrorCodes.POS_ORDER_NOT_ACTIVE, 'Đơn hàng không còn mở để chuyển bàn');
      }
      if (parsed.action === 'SWAP' && source.orderType === 'TAKEAWAY') {
        throw this.conflict(
          ErrorCodes.POS_TAKEAWAY_CANNOT_SWAP,
          'Đơn mang về không thể hoán đổi bàn. Vui lòng chọn Gán vào bàn trống hoặc Gộp vào bàn đang ăn.',
        );
      }
      const sourceSeatState = (source as { tableSeatState?: string }).tableSeatState;
      if (sourceSeatState === 'QUEUED') {
        throw this.conflict(
          ErrorCodes.POS_ORDER_NOT_ACTIVE,
          'Đơn khách mới đang ở hàng chờ cần duyệt hoặc gộp trước khi thao tác bàn',
        );
      }
      const isSourceDetached = sourceSeatState === 'DETACHED';
      if (isSourceDetached && (parsed.action === 'MERGE' || parsed.action === 'SWAP' || parsed.action === 'SPLIT_TO_TABLE')) {
        throw this.conflict(
          ErrorCodes.POS_ORDER_NOT_ACTIVE,
          'Đơn đang chờ thanh toán tại quầy không thể gộp bàn, đổi bàn hoặc tách sang bàn khác',
        );
      }

      const sourceTable = source.tableId === null
        ? null
        : await tx.diningTable.findUnique({ where: { id: source.tableId } });
      if (source.tableId !== null && !sourceTable) {
        throw new NotFoundException({ message: 'Không tìm thấy bàn nguồn' });
      }
      if (!isSourceDetached && sourceTable && sourceTable.activeOrderId !== source.id) {
        throw this.conflict(ErrorCodes.POS_CONCURRENT_MODIFICATION, 'Bàn nguồn không còn trỏ tới đơn này, vui lòng tải lại sơ đồ bàn');
      }

      let releasedHeldOrderId: number | undefined;
      const promoteSourceTableQueuedOrRelease = async (reason: 'MOVED' | 'MERGED', preserveHeld = false) => {
        if (!sourceTable || isSourceDetached) return undefined;
        if (!preserveHeld) {
          const heldToRelease = await findHeldPaidOrderForTable(tx, sourceTable.id, source.id);
          if (heldToRelease) {
            if (!lockedSet.has(heldToRelease.id)) {
              throw new RetryWithLockedOrders([heldToRelease.id]);
            }
            await releaseHeldPaidOrderInTx(tx, heldToRelease.id, _userId ?? null, new Date());
            releasedHeldOrderId = heldToRelease.id;
          }
        }
        const queuedNext = await findQueuedOrderForTable(tx, sourceTable.id, source.id);
        if (queuedNext) {
          if (!lockedSet.has(queuedNext.id)) {
            throw new RetryWithLockedOrders([queuedNext.id]);
          }
          await tx.order.update({
            where: { id: queuedNext.id },
            data: { tableSeatState: 'SEATED', tableReleasedAt: null },
          });
          await tx.diningTable.update({
            where: { id: sourceTable.id },
            data: {
              status: queuedNext.status === 'PENDING' ? 'PENDING' : 'OCCUPIED',
              activeOrderId: queuedNext.id,
            },
          });
          return {
            tableId: sourceTable.id,
            reason: 'QUEUED_PROMOTED' as const,
            availableForNewGuest: false,
          };
        }
        await tx.diningTable.update({
          where: { id: sourceTable.id },
          data: { status: 'AVAILABLE', activeOrderId: null },
        });
        return {
          tableId: sourceTable.id,
          reason,
          availableForNewGuest: true,
        };
      };

      const sourceStations = this.printedStations(source.items);
      const sourceDiscountSnapshot = extractDiscountSnapshot((source as { discountSnapshot?: unknown }).discountSnapshot);
      const sourceDiscountCode = sourceDiscountSnapshot?.code ?? (sourceDiscountSnapshot ? sourceDiscountSnapshot.name : null);
      const sourceTotalAmount = toMoneyNumber((source as { totalAmount?: unknown }).totalAmount);
      const sourceItemCount = (source.items ?? []).reduce((sum, item) => sum + Number((item as { quantity?: number }).quantity ?? 1), 0);
      const sourceLabel = source.orderType === 'TAKEAWAY'
        ? formatOrderTakeawayLabel(source.takeawayNumber, (source as { takeawayLabelFormat?: unknown }).takeawayLabelFormat)
        : (sourceTable?.name ?? `Bàn #${source.tableId}`);
      const sourceNoticeStatus: 'PENDING' | 'SERVING' = source.status === 'PENDING' ? 'PENDING' : 'SERVING';
      const sourceQrGrants = mergeTableQrGrants(source.qrTransferGrants, sourceTable ? [{
        tableId: sourceTable.id,
        qrRevision: sourceTable.qrRevision,
      }] : []);

      // Case 1: DINE_IN -> TAKEAWAY (TO_TAKEAWAY)
      if (parsed.action === 'TO_TAKEAWAY') {
        if (source.orderType !== 'DINE_IN' || source.tableId === null || !sourceTable) {
          throw this.conflict(ErrorCodes.POS_ORDER_NOT_ACTIVE, 'Chỉ có thể chuyển đơn tại bàn sang Mang về');
        }
        const now = new Date();
        const takeawayNumber = await allocateTakeawayNumber(tx, now);
        const takeawayLabelFormat = await resolveStoreTakeawayLabelFormat(tx);
        const toLabel = formatOrderTakeawayLabel(takeawayNumber, takeawayLabelFormat);
        const takeawayQrToken = await getOrCreateTakeawayQrToken(tx);
        const validTakeawayQrToken = QrTokenSchema.safeParse(takeawayQrToken).success ? takeawayQrToken : undefined;
        const guestSessionToken = signTakeawayGuestSessionToken(source.id, source.orderCode);
        const logEntry = {
          action: parsed.action,
          fromTable: sourceLabel,
          toTable: toLabel,
          fromTableId: sourceTable.id,
          toTableId: null,
          timestamp: now.toISOString(),
          reason: parsed.reason,
        };

        if (typeof (tx.orderItem as { updateMany?: unknown })?.updateMany === 'function') {
          await tx.orderItem.updateMany({
            where: { orderId: source.id },
            data: { isTakeaway: false },
          });
        }
        await tx.order.update({
          where: { id: source.id },
          data: {
            orderType: 'TAKEAWAY',
            tableId: null,
            takeawayNumber,
            takeawayLabelFormat,
            tableSeatState: 'NONE',
            tableReleasedAt: null,
            tableTransferLogs: this.appendLog(source.tableTransferLogs, logEntry),
            qrTransferGrants: sourceQrGrants,
          },
        });
        const sourceAvailabilityEvent = await promoteSourceTableQueuedOrRelease('MOVED');

        const kitchenTransferSlip = sourceStations.length > 0 ? {
          orderCode: source.orderCode,
          fromLabel: sourceLabel,
          toLabel,
          affectedStations: sourceStations,
        } : undefined;

        return {
          response: TableActionResponseSchema.parse({
            action: parsed.action,
            sourceTableId: sourceTable.id,
            targetTableId: null,
            takeawayNumber,
            takeawayLabelFormat,
            requireKitchenNoticePrint: kitchenTransferSlip !== undefined,
            kitchenTransferSlip,
          }),
          action: parsed.action,
          previousOrderId: source.id,
          redirectedOrderId: source.id,
          shouldEmitPrimaryRedirect: true,
          sourceNoticeStatus,
          newTableId: null as number | null,
          newTableLabel: toLabel,
          previousTableLabel: sourceLabel,
          targetQrToken: validTakeawayQrToken,
          targetOrderMode: 'TAKEAWAY' as OrderType,
          guestSessionToken,
          tableIds: isSourceDetached ? [] : [sourceTable.id],
          sourceAvailabilityEvent,
          secondRedirect: undefined,
          auditSnapshot: {
            action: parsed.action,
            orderCode: source.orderCode,
            fromLabel: sourceLabel,
            toLabel,
            sourceOrderStatus: source.status,
            sourceTotalAmount,
            sourceItemCount,
            sourceDiscountCode,
            targetOrderCode: null,
            targetTotalBefore: null,
            targetTotalAfter: null,
            affectedStations: sourceStations,
          } satisfies TableTransferAuditSnapshot,
        };
      }

      const targetTable = await tx.diningTable.findUnique({ where: { id: parsed.targetTableId! } });
      if (!targetTable) {
        throw new NotFoundException({ message: 'Không tìm thấy bàn đích' });
      }
      if (targetTable.activeOrderId !== targetSnapshot!.activeOrderId) {
        throw this.conflict(ErrorCodes.POS_CONCURRENT_MODIFICATION, 'Bàn đích vừa thay đổi, vui lòng tải lại sơ đồ bàn');
      }

      const targetOrderId = targetTable.activeOrderId;
      if (parsed.action !== 'MOVE' && parsed.action !== 'SPLIT_TO_TABLE' && targetOrderId === source.id) {
        throw this.conflict(ErrorCodes.POS_TABLE_NOT_OCCUPIED, 'Bàn đích phải có một đơn đang mở khác');
      }
      if (sourceTable && targetTable.id === sourceTable.id) {
        throw this.conflict(ErrorCodes.POS_TABLE_NOT_AVAILABLE, 'Bàn đích không được trùng với bàn nguồn');
      }

      // Case 2: SPLIT_TO_TABLE (Story 27)
      if (parsed.action === 'SPLIT_TO_TABLE') {
        if (source.orderType !== 'DINE_IN' || source.tableId === null || !sourceTable) {
          throw this.conflict(ErrorCodes.POS_ORDER_NOT_ACTIVE, 'Chỉ có thể tách đơn tại bàn sang bàn khác');
        }
        if (hasOrderDiscount(source)) {
          throw this.conflict(
            ErrorCodes.POS_DISCOUNT_MUST_BE_REMOVED_BEFORE_SPLIT_TABLE,
            'Vui lòng gỡ giảm giá trước khi tách đơn sang bàn khác',
          );
        }
        const targetHeld = await findHeldPaidOrderForTable(tx, targetTable.id);
        const targetQueued = await findQueuedOrderForTable(tx, targetTable.id);
        if (targetTable.status !== 'AVAILABLE' || targetOrderId !== null || targetHeld || targetQueued) {
          throw this.conflict(ErrorCodes.POS_TABLE_NOT_AVAILABLE, 'Bàn đích hiện không trống');
        }
        const activeSourceItems = (source.items ?? []).filter(
          (item) => item.kitchenStatus === 'NEW' || item.kitchenStatus === 'PRINTED',
        );
        const totalActiveUnits = activeSourceItems.reduce((sum, item) => sum + Number(item.quantity ?? 0), 0);
        if (totalActiveUnits <= 1) {
          throw this.conflict(
            ErrorCodes.POS_SPLIT_REQUIRES_MULTIPLE_ITEMS,
            'Đơn cần có từ 2 phần món trở lên mới có thể tách sang bàn khác',
          );
        }
        const requestedItems = parsed.items ?? [];
        const activeItemMap = new Map(activeSourceItems.map((item) => [item.id, item]));
        const selectedRows: Array<{ item: (typeof activeSourceItems)[number]; quantity: number }> = [];
        let selectedUnits = 0;
        for (const req of requestedItems) {
          const matched = activeItemMap.get(req.orderItemId);
          if (!matched) {
            throw new UnprocessableEntityException({
              code: ErrorCodes.VALIDATION_FAILED,
              message: 'Món cần tách không tồn tại trên đơn gốc hoặc đã bị huỷ',
            });
          }
          if (req.quantity > matched.quantity) {
            throw new UnprocessableEntityException({
              code: ErrorCodes.VALIDATION_FAILED,
              message: `Số lượng tách của "${matched.product?.name ?? 'món'}" vượt quá số lượng hiện có`,
            });
          }
          selectedRows.push({ item: matched, quantity: req.quantity });
          selectedUnits += req.quantity;
        }
        if (selectedUnits <= 0) {
          throw new UnprocessableEntityException({
            code: ErrorCodes.VALIDATION_FAILED,
            message: 'Vui lòng chọn ít nhất một món để tách sang bàn khác',
          });
        }
        if (selectedUnits >= totalActiveUnits) {
          throw new UnprocessableEntityException({
            code: ErrorCodes.VALIDATION_FAILED,
            message: 'Không thể tách toàn bộ món sang bàn khác. Vui lòng dùng chức năng Chuyển bàn (MOVE).',
          });
        }

        const now = new Date();
        const day = businessDay(now);
        await lockOrderSequence(tx, day.key);
        const createdOrderCode = await nextOrderCode(tx, day);
        const splitLogEntry = {
          action: parsed.action,
          fromTable: sourceLabel,
          toTable: targetTable.name,
          fromTableId: sourceTable.id,
          toTableId: targetTable.id,
          createdOrderCode,
          timestamp: now.toISOString(),
          reason: parsed.reason,
        };

        const createdOrder = await tx.order.create({
          data: {
            orderCode: createdOrderCode,
            orderType: 'DINE_IN',
            tableId: targetTable.id,
            orderSource: source.orderSource,
            status: source.status,
            tableSeatState: 'SEATED',
            tableReleasedAt: null,
            openedAt: source.openedAt ?? source.createdAt,
            subtotalAmount: new Prisma.Decimal(0),
            discountAmount: new Prisma.Decimal(0),
            totalAmount: new Prisma.Decimal(0),
            tableTransferLogs: [splitLogEntry] as Prisma.InputJsonValue,
            qrTransferGrants: [] as Prisma.InputJsonValue,
          },
        });

        const movedPrintedItems: Array<{ name: string; quantity: number; modifiers?: string[] }> = [];
        const movedPrintedStations = new Set<KitchenStation>();
        const movedItemsSummary: string[] = [];

        for (const { item, quantity: selectedQty } of selectedRows) {
          if (selectedQty === item.quantity) {
            await tx.orderItem.update({
              where: { id: item.id },
              data: { orderId: createdOrder.id },
            });
          } else {
            await tx.orderItem.update({
              where: { id: item.id },
              data: { quantity: item.quantity - selectedQty },
            });
            // Do NOT copy clientSubmissionId onto the split child row.
            await tx.orderItem.create({
              data: {
                orderId: createdOrder.id,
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

          const itemName = item.product?.name ?? `Món #${item.productId}`;
          const modifiers = extractModifierLabels(item.modifiersSnapshot);
          movedItemsSummary.push(
            `${selectedQty}× ${itemName}${modifiers.length > 0 ? ` (${modifiers.join(', ')})` : ''}`,
          );
          if (item.kitchenStatus === 'PRINTED') {
            movedPrintedItems.push({
              name: itemName,
              quantity: selectedQty,
              ...(modifiers.length > 0 ? { modifiers } : {}),
            });
            for (const station of this.printedStations([item])) {
              movedPrintedStations.add(station);
            }
          }
        }

        const provisionalInvalidated = source.provisionalPrintedAt !== null && source.provisionalPrintedAt !== undefined;
        const sourceTotals = await recomputeOrderTotals(tx, source.id, null, {
          tableTransferLogs: this.appendLog(source.tableTransferLogs, splitLogEntry),
          ...(provisionalInvalidated ? { provisionalPrintedAt: null } : {}),
        });
        const createdTotals = await recomputeOrderTotals(tx, createdOrder.id, null);

        await tx.diningTable.update({
          where: { id: targetTable.id },
          data: { status: source.status === 'PENDING' ? 'PENDING' : 'OCCUPIED', activeOrderId: createdOrder.id },
        });
        await releaseDraftsForOccupiedTable(tx, targetTable.id);

        const affectedSplitStations = [...movedPrintedStations];
        const kitchenTransferSlip = affectedSplitStations.length > 0 ? {
          orderCode: createdOrderCode,
          fromLabel: sourceLabel,
          toLabel: targetTable.name,
          affectedStations: affectedSplitStations,
          movedItems: movedPrintedItems,
        } : undefined;

        return {
          response: TableActionResponseSchema.parse({
            action: parsed.action,
            sourceTableId: sourceTable.id,
            targetTableId: targetTable.id,
            requireKitchenNoticePrint: kitchenTransferSlip !== undefined,
            kitchenTransferSlip,
            createdOrderId: createdOrder.id,
            createdOrderCode,
            sourceRemainingTotalAmount: sourceTotals.totalAmount,
            createdOrderTotalAmount: createdTotals.totalAmount,
            provisionalInvalidated,
          }),
          action: parsed.action,
          previousOrderId: source.id,
          redirectedOrderId: createdOrder.id,
          shouldEmitPrimaryRedirect: false,
          sourceNoticeStatus,
          newTableId: targetTable.id,
          newTableLabel: targetTable.name,
          previousTableLabel: sourceLabel,
          targetQrToken: undefined,
          targetOrderMode: 'DINE_IN' as OrderType,
          guestSessionToken: '',
          tableIds: [sourceTable.id, targetTable.id],
          sourceAvailabilityEvent: undefined,
          secondRedirect: undefined,
          auditSnapshot: {
            action: parsed.action,
            orderCode: source.orderCode,
            fromLabel: sourceLabel,
            toLabel: targetTable.name,
            sourceOrderStatus: source.status,
            sourceTotalAmount,
            sourceItemCount,
            sourceDiscountCode,
            targetOrderCode: createdOrderCode,
            targetTotalBefore: 0,
            targetTotalAfter: createdTotals.totalAmount,
            affectedStations: affectedSplitStations,
            createdOrderCode,
            createdOrderTotalAmount: createdTotals.totalAmount,
            sourceRemainingTotalAmount: sourceTotals.totalAmount,
            movedItemsSummary,
            provisionalInvalidated,
          } satisfies TableTransferAuditSnapshot,
        };
      }

      const logEntry = {
        action: parsed.action,
        fromTable: sourceLabel,
        toTable: targetTable.name,
        fromTableId: sourceTable?.id ?? null,
        toTableId: targetTable.id,
        timestamp: new Date().toISOString(),
        reason: parsed.reason,
      };
      let redirectedOrderId = source.id;
      let targetOrderCodeForAudit: string | null = null;
      let targetTotalBeforeAudit: number | null = null;
      let targetTotalAfterAudit: number | null = null;
      let mergedTargetOrderIdForResponse: number | undefined;
      let mergedProvisionalInvalidated = false;
      let targetPromotedFromPending = false;
      let sourceAvailabilityEvent:
        | { tableId: number; reason: 'MOVED' | 'MERGED' | 'QUEUED_PROMOTED'; availableForNewGuest: boolean }
        | undefined;
      let secondRedirect: {
        orderId: number;
        fromTable: string;
        toTable: string;
        orderStatus: 'PENDING' | 'SERVING';
        targetQrToken?: string;
        targetOrderMode: OrderType;
        guestSessionToken: string;
      } | undefined;
      let affectedStations = sourceStations;

      if (parsed.action === 'MOVE') {
        const targetHeld = await findHeldPaidOrderForTable(tx, targetTable.id);
        const targetQueued = await findQueuedOrderForTable(tx, targetTable.id);
        if (targetTable.status !== 'AVAILABLE' || targetOrderId !== null || targetHeld || targetQueued) {
          throw this.conflict(ErrorCodes.POS_TABLE_NOT_AVAILABLE, 'Bàn đích hiện không trống');
        }
        const moveHeldSource = sourceTable ? await findHeldPaidOrderForTable(tx, sourceTable.id, source.id) : null;
        if (moveHeldSource && !lockedSet.has(moveHeldSource.id)) {
          throw new RetryWithLockedOrders([moveHeldSource.id]);
        }
        if (source.orderType === 'TAKEAWAY') {
          if (typeof (tx.orderItem as { updateMany?: unknown })?.updateMany === 'function') {
            await tx.orderItem.updateMany({
              where: { orderId: source.id },
              data: { isTakeaway: false },
            });
          }
          await tx.order.update({
            where: { id: source.id },
            data: {
              orderType: 'DINE_IN',
              tableId: targetTable.id,
              takeawayNumber: null,
              takeawayLabelFormat: null,
              tableSeatState: 'SEATED',
              tableReleasedAt: null,
              tableTransferLogs: this.appendLog(source.tableTransferLogs, logEntry),
              qrTransferGrants: sourceQrGrants,
            },
          });
        } else {
          await tx.order.update({
            where: { id: source.id },
            data: {
              tableId: targetTable.id,
              tableSeatState: 'SEATED',
              tableReleasedAt: null,
              tableTransferLogs: this.appendLog(source.tableTransferLogs, logEntry),
              qrTransferGrants: sourceQrGrants,
            },
          });
          if (moveHeldSource) {
            const moveHeldMeta = await tx.order.findUnique({
              where: { id: moveHeldSource.id },
              select: { tableTransferLogs: true, qrTransferGrants: true },
            });
            await tx.order.update({
              where: { id: moveHeldSource.id },
              data: {
                tableId: targetTable.id,
                tableTransferLogs: this.appendLog(
                  moveHeldMeta?.tableTransferLogs ?? [],
                  logEntry,
                ),
                qrTransferGrants: mergeTableQrGrants(
                  moveHeldMeta?.qrTransferGrants ?? [],
                  sourceTable ? [{ tableId: sourceTable.id, qrRevision: sourceTable.qrRevision }] : [],
                ),
              },
            });
          }
          sourceAvailabilityEvent = await promoteSourceTableQueuedOrRelease('MOVED', Boolean(moveHeldSource));
        }
        await tx.diningTable.update({
          where: { id: targetTable.id },
          data: { status: source.status === 'PENDING' ? 'PENDING' : 'OCCUPIED', activeOrderId: source.id },
        });
        await releaseDraftsForOccupiedTable(tx, targetTable.id);
      } else if (parsed.action === 'MERGE') {
        const targetHeld = await findHeldPaidOrderForTable(tx, targetTable.id);
        if (targetHeld) {
          throw this.conflict(
            ErrorCodes.POS_TABLE_HOLD_ACTION_NOT_ALLOWED,
            'Không thể gộp vào bàn đang giữ cho khách đã thanh toán',
          );
        }
        if (!['OCCUPIED', 'PENDING'].includes(targetTable.status) || targetOrderId === null) {
          throw this.conflict(ErrorCodes.POS_TABLE_NOT_OCCUPIED, 'Bàn đích chưa có khách');
        }
        const targetOrder = await tx.order.findUnique({ where: { id: targetOrderId } });
        if (!targetOrder || !activeStatuses.includes(targetOrder.status) || targetOrder.tableId !== targetTable.id) {
          throw this.conflict(ErrorCodes.POS_ORDER_NOT_ACTIVE, 'Đơn đích không còn mở');
        }
        if (
          await hasDiscountedSplitOrderInTx(
            tx,
            targetOrder.id,
            (targetOrder as { discountSnapshot?: unknown }).discountSnapshot ?? null,
            (targetOrder as { createdAt?: Date | null }).createdAt ?? null,
          )
        ) {
          throw this.conflict(
            ErrorCodes.POS_DISCOUNT_LOCKED_AFTER_SPLIT,
            'Không thể gộp vào đơn đã tách thanh toán kèm giảm giá',
          );
        }
        targetOrderCodeForAudit = targetOrder.orderCode;
        targetTotalBeforeAudit = toMoneyNumber((targetOrder as { totalAmount?: unknown }).totalAmount);
        mergedTargetOrderIdForResponse = targetOrder.id;
        targetPromotedFromPending = targetOrder.status === 'PENDING' || targetTable.status === 'PENDING';
        const targetQrGrants = mergeTableQrGrants(targetOrder.qrTransferGrants, sourceQrGrants);
        const canQueryItems = typeof (tx.orderItem as { findMany?: unknown })?.findMany === 'function';
        const targetItems = canQueryItems
          ? await tx.orderItem.findMany({
              where: { orderId: targetOrder.id },
              select: { kitchenStatus: true, batchNo: true },
            })
          : [];
        const sourceItems = source.items ?? [];
        const sourceNewItemIds = sourceItems
          .filter((item) => item.kitchenStatus === 'NEW')
          .map((item) => item.id);
        const sourceNonNewItems = sourceItems.filter((item) => item.kitchenStatus !== 'NEW');
        const hasAnyPrintedOrCancelled =
          targetItems.some((item) => item.kitchenStatus === 'PRINTED' || item.kitchenStatus === 'CANCELLED') ||
          sourceNonNewItems.some((item) => item.kitchenStatus === 'PRINTED' || item.kitchenStatus === 'CANCELLED');
        const maxExistingBatch = Math.max(
          1,
          ...targetItems.map((item) => Number(item.batchNo ?? 1)),
          ...sourceNonNewItems.map((item) => Number(item.batchNo ?? 1)),
        );
        const mergedNewBatchNo = hasAnyPrintedOrCancelled ? Math.max(2, maxExistingBatch + 1) : 1;
        const takeawayReset = source.orderType === 'TAKEAWAY' ? { isTakeaway: false } : {};

        if (sourceNonNewItems.length > 0) {
          await tx.orderItem.updateMany({
            where: { orderId: source.id, kitchenStatus: { not: 'NEW' } },
            data: {
              orderId: targetOrder.id,
              ...takeawayReset,
            },
          });
        }
        if (sourceNewItemIds.length > 0) {
          await tx.orderItem.updateMany({
            where: { orderId: source.id, kitchenStatus: 'NEW' },
            data: {
              orderId: targetOrder.id,
              batchNo: mergedNewBatchNo,
              itemSource: 'POS_COUNTER',
              ...takeawayReset,
            },
          });
        }

        mergedProvisionalInvalidated =
          targetOrder.provisionalPrintedAt !== null && targetOrder.provisionalPrintedAt !== undefined;
        const mergedNote = mergeOrderNotes(
          (targetOrder as { note?: string | null }).note ?? null,
          (source as { note?: string | null }).note ?? null,
          sourceLabel,
        );
        const mergeLogEntry = {
          ...logEntry,
          ...(sourceNewItemIds.length > 0 ? { mergedNewItemIds: sourceNewItemIds } : {}),
        };
        const targetPatch: Record<string, unknown> = {
          tableTransferLogs: this.appendLog(targetOrder.tableTransferLogs, mergeLogEntry),
          qrTransferGrants: targetQrGrants,
          ...(targetPromotedFromPending ? { status: 'SERVING' } : {}),
          ...(mergedProvisionalInvalidated ? { provisionalPrintedAt: null } : {}),
          ...(mergedNote !== ((targetOrder as { note?: string | null }).note ?? null) ? { note: mergedNote } : {}),
        };

        if (canQueryItems) {
          const recomputedTarget = await recomputeOrderTotals(
            tx,
            targetOrder.id,
            (targetOrder as { discountSnapshot?: unknown }).discountSnapshot ?? null,
            targetPatch as Prisma.OrderUpdateInput,
          );
          targetTotalAfterAudit = recomputedTarget.totalAmount;
          await tx.order.update({
            where: { id: source.id },
            data: {
              status: 'MERGED',
              mergedIntoOrderId: targetOrder.id,
              subtotalAmount: new Prisma.Decimal(0),
              discountAmount: new Prisma.Decimal(0),
              discountId: null,
              discountSnapshot: Prisma.JsonNull,
              totalAmount: new Prisma.Decimal(0),
              tableTransferLogs: this.appendLog(source.tableTransferLogs, logEntry),
              qrTransferGrants: sourceQrGrants,
            },
          });
        } else {
          const addedTotal = targetOrder.totalAmount && typeof targetOrder.totalAmount.add === 'function'
            ? targetOrder.totalAmount.add(source.totalAmount ?? new Prisma.Decimal(0))
            : new Prisma.Decimal(targetTotalBeforeAudit + sourceTotalAmount);
          targetTotalAfterAudit = toMoneyNumber(addedTotal);
          await tx.order.update({
            where: { id: targetOrder.id },
            data: {
              totalAmount: addedTotal,
              ...(targetPatch as Prisma.OrderUpdateInput),
            },
          });
          await tx.order.update({
            where: { id: source.id },
            data: {
              status: 'MERGED',
              mergedIntoOrderId: targetOrder.id,
              totalAmount: new Prisma.Decimal(0),
              tableTransferLogs: this.appendLog(source.tableTransferLogs, logEntry),
              qrTransferGrants: sourceQrGrants,
            },
          });
        }
        if (targetPromotedFromPending) {
          await tx.diningTable.update({
            where: { id: targetTable.id },
            data: { status: 'OCCUPIED', activeOrderId: targetOrder.id },
          });
        }
        sourceAvailabilityEvent = await promoteSourceTableQueuedOrRelease('MERGED');
        redirectedOrderId = targetOrder.id;
      } else {
        // SWAP requires both orders to be DINE_IN at OCCUPIED tables
        if (
          source.orderType !== 'DINE_IN' ||
          source.tableId === null ||
          !sourceTable ||
          sourceTable.status !== 'OCCUPIED' ||
          targetTable.status !== 'OCCUPIED' ||
          targetOrderId === null ||
          source.status !== 'SERVING'
        ) {
          throw this.conflict(ErrorCodes.POS_TABLE_NOT_OCCUPIED, 'Cần hai bàn đang có đơn để đổi bàn');
        }
        const targetOrder = await tx.order.findUnique({
          where: { id: targetOrderId },
          include: {
            items: {
              include: { product: { include: { comboParents: { include: { childProduct: { select: { station: true } } } } } } },
            },
          },
        });
        if (!targetOrder || targetOrder.status !== 'SERVING' || targetOrder.tableId !== targetTable.id) {
          throw this.conflict(ErrorCodes.POS_ORDER_NOT_ACTIVE, 'Đơn ở bàn đích không còn mở');
        }
        const swapHeldSource = await findHeldPaidOrderForTable(tx, sourceTable.id, source.id);
        const swapHeldTarget = await findHeldPaidOrderForTable(tx, targetTable.id, targetOrder.id);
        const swapQueuedSource = await findQueuedOrderForTable(tx, sourceTable.id, source.id);
        const swapQueuedTarget = await findQueuedOrderForTable(tx, targetTable.id, targetOrder.id);
        if (swapHeldTarget) {
          throw this.conflict(ErrorCodes.POS_TABLE_NOT_AVAILABLE, 'Bàn đích đang giữ cho khách đã thanh toán, không thể hoán đổi');
        }
        if (swapQueuedSource || swapQueuedTarget) {
          throw this.conflict(ErrorCodes.POS_TABLE_QUEUED_ORDER_EXISTS, 'Bàn đang có đơn khách mới chờ xử lý, không thể hoán đổi');
        }
        const missingSwapHeld = swapHeldSource && !lockedSet.has(swapHeldSource.id) ? [swapHeldSource.id] : [];
        if (missingSwapHeld.length > 0) {
          throw new RetryWithLockedOrders(missingSwapHeld);
        }
        if (swapHeldSource) {
          const swapHeldMeta = await tx.order.findUnique({
            where: { id: swapHeldSource.id },
            select: { tableTransferLogs: true, qrTransferGrants: true },
          });
          await tx.order.update({
            where: { id: swapHeldSource.id },
            data: {
              tableId: targetTable.id,
              tableTransferLogs: this.appendLog(
                swapHeldMeta?.tableTransferLogs ?? [],
                logEntry,
              ),
              qrTransferGrants: mergeTableQrGrants(
                swapHeldMeta?.qrTransferGrants ?? [],
                [{ tableId: sourceTable.id, qrRevision: sourceTable.qrRevision }],
              ),
            },
          });
        }
        targetOrderCodeForAudit = targetOrder.orderCode;
        targetTotalBeforeAudit = toMoneyNumber((targetOrder as { totalAmount?: unknown }).totalAmount);
        targetTotalAfterAudit = targetTotalBeforeAudit;
        const targetLogEntry = {
          ...logEntry, fromTable: targetTable.name, toTable: sourceTable.name,
          fromTableId: targetTable.id, toTableId: sourceTable.id,
        };
        const targetQrGrants = mergeTableQrGrants(targetOrder.qrTransferGrants, [{ tableId: targetTable.id, qrRevision: targetTable.qrRevision }]);

        // Free the partial unique index before assigning each active order to the other table.
        await tx.order.updateMany({ where: { id: { in: [source.id, targetOrder.id] } }, data: { status: 'MERGED' } });
        await tx.order.update({ where: { id: source.id }, data: { tableId: targetTable.id } });
        await tx.order.update({ where: { id: targetOrder.id }, data: { tableId: sourceTable.id } });
        await tx.order.update({
          where: { id: source.id },
          data: { status: source.status, tableTransferLogs: this.appendLog(source.tableTransferLogs, logEntry), qrTransferGrants: sourceQrGrants },
        });
        await tx.order.update({
          where: { id: targetOrder.id },
          data: { status: targetOrder.status, tableTransferLogs: this.appendLog(targetOrder.tableTransferLogs, targetLogEntry), qrTransferGrants: targetQrGrants },
        });
        await tx.diningTable.update({
          where: { id: sourceTable.id },
          data: { status: 'OCCUPIED', activeOrderId: targetOrder.id },
        });
        await tx.diningTable.update({
          where: { id: targetTable.id },
          data: { status: 'OCCUPIED', activeOrderId: source.id },
        });
        await releaseDraftsForOccupiedTable(tx, sourceTable.id);
        await releaseDraftsForOccupiedTable(tx, targetTable.id);
        affectedStations = [...new Set([...sourceStations, ...this.printedStations(targetOrder.items)])];
        const rawSourceQrToken = (sourceTable as { qrToken?: unknown }).qrToken;
        const validSourceQrToken = QrTokenSchema.safeParse(rawSourceQrToken).success
          ? (rawSourceQrToken as string)
          : undefined;
        secondRedirect = {
          orderId: targetOrder.id,
          fromTable: targetTable.name,
          toTable: sourceTable.name,
          orderStatus: targetOrder.status,
          targetQrToken: validSourceQrToken,
          targetOrderMode: 'DINE_IN',
          guestSessionToken: signTableGuestSessionToken(
            targetOrder.id,
            sourceTable.id,
            (sourceTable as { qrRevision?: number }).qrRevision ?? 1,
          ),
        };
      }

      const rawTargetQrToken = (targetTable as { qrToken?: unknown }).qrToken;
      const validTargetQrToken = QrTokenSchema.safeParse(rawTargetQrToken).success
        ? (rawTargetQrToken as string)
        : undefined;
      const guestSessionToken = signTableGuestSessionToken(
        redirectedOrderId,
        targetTable.id,
        (targetTable as { qrRevision?: number }).qrRevision ?? 1,
      );

      const kitchenTransferSlip = affectedStations.length > 0 ? {
        orderCode: source.orderCode,
        fromLabel: sourceLabel,
        toLabel: targetTable.name,
        affectedStations,
      } : undefined;
      return {
        response: TableActionResponseSchema.parse({
          action: parsed.action,
          sourceTableId: sourceTable?.id ?? null,
          targetTableId: targetTable.id,
          ...(mergedTargetOrderIdForResponse !== undefined ? { targetOrderId: mergedTargetOrderIdForResponse } : {}),
          ...(mergedProvisionalInvalidated ? { provisionalInvalidated: true } : {}),
          requireKitchenNoticePrint: kitchenTransferSlip !== undefined,
          kitchenTransferSlip,
        }),
        action: parsed.action,
        previousOrderId: source.id,
        redirectedOrderId,
        shouldEmitPrimaryRedirect: true,
        sourceNoticeStatus,
        newTableId: targetTable.id as number | null,
        newTableLabel: targetTable.name,
        previousTableLabel: sourceLabel,
        targetQrToken: validTargetQrToken,
        targetOrderMode: 'DINE_IN' as OrderType,
        guestSessionToken,
        tableIds: [isSourceDetached ? null : (sourceTable?.id ?? null), targetTable.id].filter((id): id is number => id !== null),
        sourceAvailabilityEvent,
        releasedHeldOrderId,
        targetPromotedFromPending,
        secondRedirect,
        auditSnapshot: {
          action: parsed.action,
          orderCode: source.orderCode,
          fromLabel: sourceLabel,
          toLabel: targetTable.name,
          sourceOrderStatus: source.status,
          sourceTotalAmount,
          sourceItemCount,
          sourceDiscountCode,
          targetOrderCode: targetOrderCodeForAudit,
          targetTotalBefore: targetTotalBeforeAudit,
          targetTotalAfter: targetTotalAfterAudit,
          affectedStations,
          ...(mergedProvisionalInvalidated ? { provisionalInvalidated: true } : {}),
          ...(targetPromotedFromPending ? { targetPromotedFromPending: true } : {}),
        } satisfies TableTransferAuditSnapshot,
      };
      });
    } catch (error) {
      if (error instanceof RetryWithLockedOrders && attempt < 15) {
        return this.executeTableAction(
          orderId,
          input,
          _userId,
          auditCollector,
          attempt + 1,
          [...new Set([...extraLockOrderIds, ...error.extraLockOrderIds])],
        );
      }
      throw error;
    }

    auditCollector?.(result.auditSnapshot);

    if (result.releasedHeldOrderId !== undefined) {
      this.gateway.emitOrderStatusUpdated?.(result.releasedHeldOrderId, {
        status: 'PAID',
        tableHoldStatus: 'RELEASED',
        message: 'Bàn giữ đã được giải phóng',
      });
    }
    if (result.targetPromotedFromPending) {
      this.gateway.emitOrderStatusUpdated?.(result.redirectedOrderId, {
        status: 'SERVING',
        message: 'Đơn đã được xác nhận qua thao tác gộp bàn',
      });
    }
    if (result.sourceAvailabilityEvent) {
      this.gateway.emitTableAvailabilityChanged?.({
        ...result.sourceAvailabilityEvent,
        timestamp: new Date().toISOString(),
      });
    }

    if (result.shouldEmitPrimaryRedirect) {
      this.emitRedirect(
        result.previousOrderId,
        result.redirectedOrderId,
        result.previousTableLabel,
        result.newTableId ?? 0,
        result.newTableLabel,
        result.targetQrToken,
        result.targetOrderMode,
        result.guestSessionToken,
      );
    }
    if (result.secondRedirect) {
      this.emitRedirect(
        result.secondRedirect.orderId,
        result.secondRedirect.orderId,
        result.secondRedirect.fromTable,
        result.tableIds[0]!,
        result.secondRedirect.toTable,
        result.secondRedirect.targetQrToken,
        result.secondRedirect.targetOrderMode,
        result.secondRedirect.guestSessionToken,
      );
    }
    const nowIso = new Date().toISOString();
    if (result.action === 'MERGE' && result.newTableId !== null) {
      this.gateway.emitTableOrderNotice?.(
        result.newTableId,
        {
          orderId: result.redirectedOrderId,
          tableId: result.newTableId,
          kind: 'TABLE_MERGED_INTO',
          sourceTableLabel: result.previousTableLabel,
          targetTableLabel: result.newTableLabel,
          timestamp: nowIso,
        },
        result.redirectedOrderId,
      );
    } else if (
      (result.action === 'MOVE' && result.shouldEmitPrimaryRedirect && result.newTableId !== null) ||
      (result.action === 'SPLIT_TO_TABLE' && result.newTableId !== null)
    ) {
      this.gateway.emitTableOrderNotice?.(result.newTableId, {
        orderId: result.redirectedOrderId,
        tableId: result.newTableId,
        kind: 'GUEST_ORDER_CREATED',
        orderStatus: result.sourceNoticeStatus,
        timestamp: nowIso,
      });
    } else if (result.action === 'SWAP' && result.secondRedirect && result.newTableId !== null) {
      this.gateway.emitTableOrderNotice?.(result.tableIds[0]!, {
        orderId: result.secondRedirect.orderId,
        tableId: result.tableIds[0]!,
        kind: 'GUEST_ORDER_CREATED',
        orderStatus: result.secondRedirect.orderStatus,
        timestamp: nowIso,
      });
      this.gateway.emitTableOrderNotice?.(result.newTableId, {
        orderId: result.redirectedOrderId,
        tableId: result.newTableId,
        kind: 'GUEST_ORDER_CREATED',
        orderStatus: result.sourceNoticeStatus,
        timestamp: nowIso,
      });
    }
    this.gateway.emitTableGridSync({ tableIds: result.tableIds });
    const logEvent = JSON.stringify({
      event: 'pos.table_transfer',
      requestId: getRequestContext()?.requestId ?? null,
      orderId,
      action: result.action,
      fromTableId: result.response.sourceTableId,
      toTableId: result.response.targetTableId,
      fromTableLabel: result.previousTableLabel,
      toTableLabel: result.newTableLabel,
      userId: _userId ?? null,
    });
    // Keep Unicode control characters and separators on the same physical line in text sinks.
    this.logger.log(logEvent.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, (character) =>
      character.split('').map((unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`).join(''),
    ));
    return result.response;
  }

  private async lockOrders(tx: Prisma.TransactionClient, orderIds: number[]): Promise<void> {
    const ids = [...new Set(orderIds)].sort((left, right) => left - right);
    if (ids.length === 0) return;
    await tx.$queryRaw`SELECT id FROM orders WHERE id IN (${Prisma.join(ids)}) ORDER BY id ASC FOR UPDATE`;
  }

  private async lockTables(tx: Prisma.TransactionClient, tableIds: Array<number | null>): Promise<void> {
    const ids = [...new Set(tableIds.filter((id): id is number => id !== null))].sort((left, right) => left - right);
    if (ids.length === 0) return;
    await tx.$queryRaw`SELECT id FROM dining_tables WHERE id IN (${Prisma.join(ids)}) ORDER BY id ASC FOR UPDATE`;
  }

  private printedStations(items: Array<{
    kitchenStatus: string;
    product: { station: string; comboParents: Array<{ childProduct: { station: string } }> };
  }>): KitchenStation[] {
    const stations = items
      .filter((item) => item.kitchenStatus === 'PRINTED')
      .flatMap((item) => item.product.station === 'COMBO'
        ? item.product.comboParents.map((part) => part.childProduct.station)
        : [item.product.station]);
    return [...new Set(stations.flatMap((station) => {
      const parsed = KitchenStationSchema.safeParse(station);
      return parsed.success ? [parsed.data] : [];
    }))];
  }

  private appendLog(existing: Prisma.JsonValue, entry: Record<string, unknown>): Prisma.InputJsonValue {
    const logs = Array.isArray(existing) ? existing : [];
    return [...logs, entry] as Prisma.InputJsonValue;
  }

  private emitRedirect(
    previousOrderId: number,
    newActiveOrderId: number,
    previousTableLabel: string,
    newTableId: number,
    newTableLabel: string,
    targetQrToken?: string,
    targetOrderMode?: OrderType,
    guestSessionToken?: string,
  ): void {
    this.gateway.emitOrderSessionRedirected(previousOrderId, {
      previousOrderId,
      newActiveOrderId,
      previousTableLabel,
      newTableId,
      newTableLabel,
      ...(targetQrToken ? { targetQrToken } : {}),
      ...(targetOrderMode ? { targetOrderMode } : {}),
      ...(guestSessionToken ? { guestSessionToken } : {}),
      message: `Đơn hàng của bạn đã được chuyển sang ${newTableLabel}.`,
    });
  }

  private conflict(code: ErrorCode, message: string): ConflictException {
    return new ConflictException({ code, message });
  }
}
