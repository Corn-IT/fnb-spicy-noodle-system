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
import { extractDiscountSnapshot, recomputeOrderTotals } from './order-totals.helper';
import { allocateTakeawayNumber } from './takeaway-sequence.helper';
import { releaseDraftsForOccupiedTable } from './helpers/pos-drafts.helper';
import {
  RetryWithLockedOrders,
  findHeldPaidOrderForTable,
  findQueuedOrderForTable,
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
        select: { id: true, orderType: true, tableId: true, takeawayNumber: true },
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
      const sourceQueuedSnapshot =
        parsed.action !== 'SWAP' && sourceSnapshot.tableId !== null
          ? await findQueuedOrderForTable(tx, sourceSnapshot.tableId, orderId)
          : null;
      const sourceHeldSnapshot =
        sourceSnapshot.tableId !== null
          ? await findHeldPaidOrderForTable(tx, sourceSnapshot.tableId, orderId)
          : null;

      const relatedOrderIds = [...new Set([
        orderId,
        ...(parsed.action === 'MOVE' || parsed.action === 'TO_TAKEAWAY' || !targetSnapshot || targetSnapshot.activeOrderId === null
          ? []
          : [targetSnapshot.activeOrderId]),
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
      if (!activeStatuses.includes(source.status)) {
        throw this.conflict(ErrorCodes.POS_ORDER_NOT_ACTIVE, 'Đơn hàng không còn mở để chuyển bàn');
      }
      const sourceSeatState = (source as { tableSeatState?: string }).tableSeatState;
      if (sourceSeatState === 'QUEUED') {
        throw this.conflict(
          ErrorCodes.POS_ORDER_NOT_ACTIVE,
          'Đơn khách mới đang ở hàng chờ cần duyệt hoặc gộp trước khi thao tác bàn',
        );
      }
      const isSourceDetached = sourceSeatState === 'DETACHED';
      if (isSourceDetached && (parsed.action === 'MERGE' || parsed.action === 'SWAP')) {
        throw this.conflict(
          ErrorCodes.POS_ORDER_NOT_ACTIVE,
          'Đơn đang chờ thanh toán tại quầy không thể gộp bàn hoặc đổi bàn',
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

      const promoteSourceTableQueuedOrRelease = async (reason: 'MOVED' | 'MERGED') => {
        if (!sourceTable || isSourceDetached) return undefined;
        const heldToRelease = await findHeldPaidOrderForTable(tx, sourceTable.id, source.id);
        if (heldToRelease) {
          if (!lockedSet.has(heldToRelease.id)) {
            throw new RetryWithLockedOrders([heldToRelease.id]);
          }
          await releaseHeldPaidOrderInTx(tx, heldToRelease.id, _userId ?? null, new Date());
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
      if (parsed.action !== 'MOVE' && targetOrderId === source.id) {
        throw this.conflict(ErrorCodes.POS_TABLE_NOT_OCCUPIED, 'Bàn đích phải có một đơn đang mở khác');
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
        if (targetTable.status !== 'AVAILABLE' || targetOrderId !== null) {
          throw this.conflict(ErrorCodes.POS_TABLE_NOT_AVAILABLE, 'Bàn đích hiện không trống');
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
          sourceAvailabilityEvent = await promoteSourceTableQueuedOrRelease('MOVED');
        }
        await tx.diningTable.update({
          where: { id: targetTable.id },
          data: { status: source.status === 'PENDING' ? 'PENDING' : 'OCCUPIED', activeOrderId: source.id },
        });
        await releaseDraftsForOccupiedTable(tx, targetTable.id);
      } else if (parsed.action === 'MERGE') {
        if (targetTable.status !== 'OCCUPIED' || targetOrderId === null) {
          throw this.conflict(ErrorCodes.POS_TABLE_NOT_OCCUPIED, 'Bàn đích chưa có khách');
        }
        const targetOrder = await tx.order.findUnique({ where: { id: targetOrderId } });
        if (!targetOrder || !activeStatuses.includes(targetOrder.status) || targetOrder.tableId !== targetTable.id) {
          throw this.conflict(ErrorCodes.POS_ORDER_NOT_ACTIVE, 'Đơn đích không còn mở');
        }
        targetOrderCodeForAudit = targetOrder.orderCode;
        targetTotalBeforeAudit = toMoneyNumber((targetOrder as { totalAmount?: unknown }).totalAmount);
        const targetQrGrants = mergeTableQrGrants(targetOrder.qrTransferGrants, sourceQrGrants);
        await tx.orderItem.updateMany({
          where: { orderId: source.id },
          data: {
            orderId: targetOrder.id,
            ...(source.orderType === 'TAKEAWAY' ? { isTakeaway: false } : {}),
          },
        });
        const canRecomputeItems = typeof (tx.orderItem as { findMany?: unknown })?.findMany === 'function';
        if (canRecomputeItems) {
          const recomputedTarget = await recomputeOrderTotals(
            tx,
            targetOrder.id,
            (targetOrder as { discountSnapshot?: unknown }).discountSnapshot ?? null,
            { tableTransferLogs: this.appendLog(targetOrder.tableTransferLogs, logEntry), qrTransferGrants: targetQrGrants },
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
              tableTransferLogs: this.appendLog(targetOrder.tableTransferLogs, logEntry),
              qrTransferGrants: targetQrGrants,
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
        const missingSwapHeld = [swapHeldSource?.id, swapHeldTarget?.id].filter(
          (id): id is number => typeof id === 'number' && !lockedSet.has(id),
        );
        if (missingSwapHeld.length > 0) {
          throw new RetryWithLockedOrders(missingSwapHeld);
        }
        if (swapHeldSource) {
          await releaseHeldPaidOrderInTx(tx, swapHeldSource.id, _userId ?? null, new Date());
        }
        if (swapHeldTarget) {
          await releaseHeldPaidOrderInTx(tx, swapHeldTarget.id, _userId ?? null, new Date());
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
          requireKitchenNoticePrint: kitchenTransferSlip !== undefined,
          kitchenTransferSlip,
        }),
        action: parsed.action,
        previousOrderId: source.id,
        redirectedOrderId,
        sourceNoticeStatus,
        newTableId: targetTable.id as number | null,
        newTableLabel: targetTable.name,
        previousTableLabel: sourceLabel,
        targetQrToken: validTargetQrToken,
        targetOrderMode: 'DINE_IN' as OrderType,
        guestSessionToken,
        tableIds: [isSourceDetached ? null : (sourceTable?.id ?? null), targetTable.id].filter((id): id is number => id !== null),
        sourceAvailabilityEvent,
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

    if (result.sourceAvailabilityEvent) {
      this.gateway.emitTableAvailabilityChanged?.({
        ...result.sourceAvailabilityEvent,
        timestamp: new Date().toISOString(),
      });
    }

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
    } else if (result.action === 'MOVE' && result.newTableId !== null) {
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
