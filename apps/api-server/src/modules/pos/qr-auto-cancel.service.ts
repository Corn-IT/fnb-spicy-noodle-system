import { Inject, Injectable, Logger, Optional, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import {
  formatAuditMoney,
  parseQrReminderConfig,
  QrAutoCancelledPayloadSchema,
  STORE_MESSAGES_NORMALIZED_NAME,
  type AuditChangeEntry,
  type QrAutoCancelledPayload,
  type QrReminderConfig,
} from '@fnb/shared';
import {
  addChange,
  buildAuditMetadata,
  formatOrderItemsForAudit,
  toMoneyNumber,
} from '../../common/audit/audit-change.util';
import { AuditLogService } from '../../common/audit/audit-log.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { formatOrderTakeawayLabel } from '../../common/utils/takeaway-format.util';
import { PosSocketGateway } from '../../gateways/pos-socket.gateway';
import { recomputeOrderTotals } from './order-totals.helper';
import {
  RetryWithLockedOrders,
  findQueuedOrderForTable,
  lockOrders,
  lockTables,
  releaseHeldPaidOrderInTx,
  startOfCurrentVietnamBusinessDay,
} from './helpers/pos-shared.helper';
import { WebPushService, type OverdueReminderPushItem } from './web-push.service';

const AUTO_CANCEL_POLL_INTERVAL_MS = 10_000;
const SYSTEM_CONFIG_CATEGORY = 'SYSTEM_CONFIG';
const BATCH_SWEEP_LIMIT = 50;

function computeDueBackendReminderStage(
  sinceMs: number,
  nowMs: number,
  config: QrReminderConfig,
): number {
  if (!config.reminderEnabled) return 0;
  const elapsedMs = nowMs - sinceMs;
  const delayMs = config.reminderDelayMinutes * 60_000;
  const intervalMs = config.reminderIntervalSeconds * 1000;
  const autoCancelMs = config.autoCancelEnabled
    ? config.autoCancelMinutes * 60_000
    : Number.POSITIVE_INFINITY;

  if (elapsedMs < delayMs || elapsedMs >= autoCancelMs || intervalMs <= 0) {
    return 0;
  }

  const rawStage = 1 + Math.floor((elapsedMs - delayMs) / intervalMs);
  return Math.min(config.maxReminders, rawStage);
}

function extractReminderConfigTitle(metadata: unknown, isActive: boolean): string | null {
  if (!isActive || typeof metadata !== 'object' || metadata === null || Array.isArray(metadata)) {
    return null;
  }
  const record = metadata as Record<string, unknown>;
  const nested =
    typeof record.messages === 'object' && record.messages !== null && !Array.isArray(record.messages)
      ? (record.messages as Record<string, unknown>)
      : record;
  const entry = nested['pos.voice.reminderConfig'];
  if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
    return null;
  }
  const title = (entry as Record<string, unknown>).title;
  return typeof title === 'string' ? title : null;
}

@Injectable()
export class QrAutoCancelService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(QrAutoCancelService.name);
  private timer: ReturnType<typeof setInterval> | null = null;
  private isSweeping = false;
  private isSweepingReminders = false;
  private readonly sentReminderStages = new Map<string, number>();

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(PosSocketGateway) private readonly gateway: PosSocketGateway,
    @Optional() @Inject(AuditLogService) private readonly auditLogService?: AuditLogService,
    @Optional() @Inject(WebPushService) private readonly webPushService?: WebPushService,
  ) {}

  onModuleInit(): void {
    if (process.env.NODE_ENV === 'test' || process.env.VITEST) {
      return;
    }
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.sweepExpiredQrRequests().catch((err) => {
        this.logger.warn(
          `QR auto-cancel sweep failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      });
      void this.sweepOverdueQrPushReminders().catch((err) => {
        this.logger.warn(
          `QR overdue push reminder sweep failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      });
      void this.releaseExpiredTableHolds().catch((err) => {
        this.logger.warn(
          `Dine-in table hold rollover sweep failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      });
    }, AUTO_CANCEL_POLL_INTERVAL_MS);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async getReminderConfig(): Promise<QrReminderConfig> {
    if (typeof this.prisma.masterData?.findUnique !== 'function') {
      return parseQrReminderConfig(null);
    }
    const row = await this.prisma.masterData.findUnique({
      where: {
        category_normalizedName: {
          category: SYSTEM_CONFIG_CATEGORY,
          normalizedName: STORE_MESSAGES_NORMALIZED_NAME,
        },
      },
      select: { metadata: true, isActive: true },
    });
    const rawTitle = extractReminderConfigTitle(row?.metadata, row?.isActive ?? true);
    return parseQrReminderConfig(rawTitle);
  }

  async sweepExpiredQrRequests(now: Date = new Date()): Promise<QrAutoCancelledPayload[]> {
    if (this.isSweeping) return [];
    this.isSweeping = true;
    try {
      const config = await this.getReminderConfig();
      if (!config.autoCancelEnabled) {
        return [];
      }

      const cutoff = new Date(now.getTime() - config.autoCancelMinutes * 60_000);
      const pendingOrderEvents = await this.sweepExpiredPendingOrders(cutoff, config.autoCancelMinutes, now);
      const addonEvents = await this.sweepExpiredQrAddons(cutoff, config.autoCancelMinutes, now);
      return [...pendingOrderEvents, ...addonEvents];
    } finally {
      this.isSweeping = false;
    }
  }

  private async cancelExpiredPendingCandidate(
    candidateId: number,
    cutoff: Date,
    autoCancelMinutes: number,
    now: Date,
    attempt = 0,
    extraLockOrderIds: number[] = [],
  ): Promise<{ payload: QrAutoCancelledPayload; tableId: number | null; promotedOrderId: number | null; tableBecameAvailable: boolean } | null> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const lockIds = [...new Set([candidateId, ...extraLockOrderIds])];
        if (lockIds.length > 1) {
          await lockOrders(tx, lockIds);
        } else {
          await tx.$queryRaw`SELECT id FROM orders WHERE id = ${candidateId} FOR UPDATE`;
        }
        const lockedSet = new Set(lockIds);

        const current = await tx.order.findUnique({
          where: { id: candidateId },
          include: {
            table: { select: { id: true, name: true, activeOrderId: true } },
            items: { include: { product: { select: { name: true } } }, orderBy: { id: 'asc' } },
            _count: { select: { items: true } },
          },
        });
        if (
          !current ||
          current.status !== 'PENDING' ||
          current.orderSource !== 'QR_CODE' ||
          current.createdAt > cutoff
        ) {
          return null;
        }

        const isQueuedOrder = (current as { tableSeatState?: string }).tableSeatState === 'QUEUED';
        const queuedNext =
          !isQueuedOrder && current.tableId !== null && current.table?.activeOrderId === current.id
            ? await findQueuedOrderForTable(tx, current.tableId, current.id)
            : null;
        if (queuedNext && !lockedSet.has(queuedNext.id)) {
          throw new RetryWithLockedOrders([queuedNext.id]);
        }

        if (current.tableId !== null) {
          await tx.$queryRaw`SELECT id FROM dining_tables WHERE id = ${current.tableId} FOR UPDATE`;
        }

        const reason = `Tự động huỷ do quá ${autoCancelMinutes} phút chưa xác nhận`;
        await tx.order.update({
          where: { id: current.id },
          data: { status: 'VOIDED', voidReason: reason },
        });

        let promotedOrderId: number | null = null;
        let tableBecameAvailable = false;
        if (!isQueuedOrder && current.tableId !== null && current.table?.activeOrderId === current.id) {
          if (queuedNext) {
            await tx.order.update({
              where: { id: queuedNext.id },
              data: { tableSeatState: 'SEATED', tableReleasedAt: null },
            });
            await tx.diningTable.update({
              where: { id: current.tableId },
              data: {
                status: queuedNext.status === 'PENDING' ? 'PENDING' : 'OCCUPIED',
                activeOrderId: queuedNext.id,
              },
            });
            promotedOrderId = queuedNext.id;
          } else {
            await tx.diningTable.update({
              where: { id: current.tableId },
              data: { status: 'AVAILABLE', activeOrderId: null },
            });
            tableBecameAvailable = true;
          }
        }

        const tableLabel =
          current.table?.name ??
          (current.orderType === 'TAKEAWAY'
            ? formatOrderTakeawayLabel(current.takeawayNumber, (current as { takeawayLabelFormat?: unknown }).takeawayLabelFormat)
            : null);

        const activeItems = (current.items ?? []).filter((item) => item.kitchenStatus !== 'CANCELLED');
        const prevTotal = current.totalAmount !== undefined ? toMoneyNumber(current.totalAmount) : 0;
        const changes: AuditChangeEntry[] = [];
        addChange(changes, 'Trạng thái đơn QR', 'Chờ duyệt QR', 'Đã tự động huỷ', {
          group: 'Trạng thái',
          kind: 'status',
        });
        if (current.tableId !== null && tableLabel && !isQueuedOrder) {
          addChange(
            changes,
            'Trạng thái bàn',
            `${tableLabel} (Chờ duyệt QR)`,
            promotedOrderId ? `${tableLabel} (Có đơn chờ kế tiếp)` : `${tableLabel} (Bàn trống)`,
            { group: 'Trạng thái', kind: 'status' },
          );
        }
        if (activeItems.length > 0) {
          addChange(changes, `Danh sách món QR (${activeItems.length} dòng)`, formatOrderItemsForAudit(activeItems), 'Đã huỷ quá hạn', {
            group: 'Danh sách món',
            kind: 'list',
            collapsible: activeItems.length > 5,
          });
        }
        if (prevTotal > 0) {
          addChange(changes, 'Tổng tiền đơn', formatAuditMoney(prevTotal), '0đ', {
            group: 'Tiền & Thanh toán',
            kind: 'money',
          });
        }

        await this.auditLogService?.record({
          module: 'POS',
          action: 'Tự động huỷ đơn QR',
          detail: current.orderCode,
          message: `tự động huỷ đơn QR ${current.orderCode} quá ${autoCancelMinutes} phút chưa xác nhận tại ${tableLabel ?? 'bàn'}`,
          actor: null,
          tx,
          metadata: buildAuditMetadata({
            operationType: 'STATE_CHANGE',
            subject: [current.orderCode, tableLabel].filter(Boolean).join(' · '),
            reason,
            changes,
            extra: {
              orderId: current.id,
              orderCode: current.orderCode,
              ...(tableLabel ? { tableLabel } : {}),
              autoCancelMinutes,
              cancelledItemCount: current._count.items,
              reason,
            },
          }),
        });

        const payload = QrAutoCancelledPayloadSchema.parse({
          orderId: current.id,
          orderCode: current.orderCode,
          tableId: current.tableId,
          tableLabel,
          kind: 'NEW',
          cancelledItemCount: current._count.items,
          autoCancelMinutes,
          cancelledAt: now.toISOString(),
          reason,
        });

        return { payload, tableId: current.tableId, promotedOrderId, tableBecameAvailable };
      });
    } catch (error) {
      if (error instanceof RetryWithLockedOrders && attempt < 15) {
        return this.cancelExpiredPendingCandidate(
          candidateId,
          cutoff,
          autoCancelMinutes,
          now,
          attempt + 1,
          [...new Set([...extraLockOrderIds, ...error.extraLockOrderIds])],
        );
      }
      throw error;
    }
  }

  private async sweepExpiredPendingOrders(
    cutoff: Date,
    autoCancelMinutes: number,
    now: Date,
  ): Promise<QrAutoCancelledPayload[]> {
    if (typeof this.prisma.order?.findMany !== 'function') return [];

    const candidates = await this.prisma.order.findMany({
      where: {
        status: 'PENDING',
        orderSource: 'QR_CODE',
        createdAt: { lte: cutoff },
      },
      select: { id: true },
      orderBy: { id: 'asc' },
      take: BATCH_SWEEP_LIMIT,
    });

    const events: QrAutoCancelledPayload[] = [];
    for (const candidate of candidates) {
      const committed = await this.cancelExpiredPendingCandidate(candidate.id, cutoff, autoCancelMinutes, now);

      if (!committed) continue;

      this.gateway.emitOrderStatusUpdated(committed.payload.orderId, {
        orderId: committed.payload.orderId,
        status: 'VOIDED',
        message: `Đơn gọi món của bạn đã tự động huỷ do quá ${autoCancelMinutes} phút chưa được xác nhận tại quầy.`,
      });
      if (committed.tableId !== null && (committed.tableBecameAvailable || committed.promotedOrderId)) {
        this.gateway.emitTableAvailabilityChanged?.({
          tableId: committed.tableId,
          reason: committed.promotedOrderId ? 'QUEUED_PROMOTED' : 'VOIDED',
          availableForNewGuest: committed.tableBecameAvailable,
          timestamp: now.toISOString(),
        });
      }
      this.gateway.emitTableGridSync({
        orderId: committed.payload.orderId,
        tableId: committed.tableId,
        status: 'AVAILABLE',
      });
      this.gateway.emitQrAutoCancelled(committed.payload.orderId, committed.payload);
      events.push(committed.payload);
    }

    return events;
  }

  private async sweepExpiredQrAddons(
    cutoff: Date,
    autoCancelMinutes: number,
    now: Date,
  ): Promise<QrAutoCancelledPayload[]> {
    if (typeof this.prisma.orderItem?.findMany !== 'function') return [];

    const candidateItems = await this.prisma.orderItem.findMany({
      where: {
        kitchenStatus: 'NEW',
        itemSource: 'QR_CODE',
        batchNo: { gte: 2 },
        createdAt: { lte: cutoff },
        order: { status: 'SERVING' },
      },
      select: { orderId: true },
      orderBy: [{ orderId: 'asc' }, { id: 'asc' }],
      take: BATCH_SWEEP_LIMIT * 2,
    });

    const uniqueOrderIds = [...new Set(candidateItems.map((row) => row.orderId))];
    const events: QrAutoCancelledPayload[] = [];

    for (const orderId of uniqueOrderIds) {
      const committed = await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM orders WHERE id = ${orderId} FOR UPDATE`;
        const order = await tx.order.findUnique({
          where: { id: orderId },
          include: { table: { select: { id: true, name: true } } },
        });
        if (!order || order.status !== 'SERVING') {
          return null;
        }

        const expiredItems = await tx.orderItem.findMany({
          where: {
            orderId,
            kitchenStatus: 'NEW',
            itemSource: 'QR_CODE',
            batchNo: { gte: 2 },
            createdAt: { lte: cutoff },
          },
          include: { product: { select: { name: true } } },
          orderBy: { id: 'asc' },
        });
        if (expiredItems.length === 0) {
          return null;
        }

        await tx.orderItem.deleteMany({
          where: { id: { in: expiredItems.map((item) => item.id) }, kitchenStatus: 'NEW' },
        });

        const prevTotal = toMoneyNumber(order.totalAmount);
        const totals = await recomputeOrderTotals(tx, orderId, order.discountSnapshot ?? null);
        const cancelledItemCount = expiredItems.reduce((sum, item) => sum + item.quantity, 0);
        const tableLabel =
          order.table?.name ??
          (order.orderType === 'TAKEAWAY'
            ? formatOrderTakeawayLabel(order.takeawayNumber, (order as { takeawayLabelFormat?: unknown }).takeawayLabelFormat)
            : null);
        const reason = `Tự động huỷ ${cancelledItemCount} món gọi thêm QR do quá ${autoCancelMinutes} phút chưa xác nhận`;
        const addonChanges: AuditChangeEntry[] = [];
        addChange(
          addonChanges,
          `Món gọi thêm QR (${cancelledItemCount} suất)`,
          formatOrderItemsForAudit(expiredItems),
          'Đã tự động huỷ quá hạn',
          { group: 'Danh sách món', kind: 'list', collapsible: expiredItems.length > 5 },
        );
        if (prevTotal !== totals.totalAmount) {
          addChange(addonChanges, 'Tổng tiền đơn', formatAuditMoney(prevTotal), formatAuditMoney(totals.totalAmount), {
            group: 'Tiền & Thanh toán',
            kind: 'money',
          });
        }

        await this.auditLogService?.record({
          module: 'POS',
          action: 'Tự động huỷ món QR',
          detail: order.orderCode,
          message: `tự động huỷ ${cancelledItemCount} món gọi thêm QR quá ${autoCancelMinutes} phút chưa xác nhận tại ${tableLabel ?? 'bàn'}`,
          actor: null,
          tx,
          metadata: buildAuditMetadata({
            operationType: 'STATE_CHANGE',
            subject: [order.orderCode, tableLabel].filter(Boolean).join(' · '),
            reason,
            changes: addonChanges,
            extra: {
              orderId,
              orderCode: order.orderCode,
              ...(tableLabel ? { tableLabel } : {}),
              autoCancelMinutes,
              cancelledItemCount,
              cancelledItems: expiredItems.map(
                (item) => `${item.quantity}x ${item.product?.name ?? `#${item.productId}`}`,
              ),
              reason,
            },
          }),
        });

        const payload = QrAutoCancelledPayloadSchema.parse({
          orderId,
          orderCode: order.orderCode,
          tableId: order.tableId,
          tableLabel,
          kind: 'ADDON',
          cancelledItemCount,
          autoCancelMinutes,
          cancelledAt: now.toISOString(),
          reason,
        });

        return { payload, totalAmount: totals.totalAmount };
      });

      if (!committed) continue;

      this.gateway.emitTableGridSync({
        orderId: committed.payload.orderId,
        tableId: committed.payload.tableId,
        totalAmount: committed.totalAmount,
      });
      this.gateway.emitQrAutoCancelled(committed.payload.orderId, committed.payload);
      events.push(committed.payload);
    }

    return events;
  }

  /**
   * Finds unconfirmed QR orders & QR add-on batches that passed `reminderDelayMinutes`
   * and dispatches Web Push reminders for newly reached stages (so phones with locked
   * screens or suspended browser tabs still receive overdue alerts).
   */
  async sweepOverdueQrPushReminders(now: Date = new Date()): Promise<OverdueReminderPushItem[]> {
    if (!this.webPushService || this.isSweepingReminders) return [];
    this.isSweepingReminders = true;
    try {
      const config = await this.getReminderConfig();
      if (!config.reminderEnabled) {
        this.sentReminderStages.clear();
        return [];
      }

      const nowMs = now.getTime();
      const activeKeys = new Set<string>();
      const dueEntries: OverdueReminderPushItem[] = [];

      if (typeof this.prisma.order?.findMany === 'function') {
        const pendingOrders = await this.prisma.order.findMany({
          where: {
            status: 'PENDING',
            orderSource: 'QR_CODE',
          },
          select: {
            id: true,
            orderCode: true,
            orderType: true,
            takeawayNumber: true,
            takeawayLabelFormat: true,
            createdAt: true,
            table: { select: { name: true } },
          },
          orderBy: { createdAt: 'asc' },
          take: BATCH_SWEEP_LIMIT,
        });

        for (const order of pendingOrders) {
          const sinceIso = order.createdAt.toISOString();
          const key = `${order.id}:NEW:${sinceIso}`;
          activeKeys.add(key);

          const dueStage = computeDueBackendReminderStage(order.createdAt.getTime(), nowMs, config);
          if (dueStage <= 0) continue;

          const sentStage = this.sentReminderStages.get(key) ?? 0;
          if (dueStage > sentStage) {
            this.sentReminderStages.set(key, dueStage);
            const tableLabel =
              order.table?.name ??
              (order.orderType === 'TAKEAWAY'
                ? formatOrderTakeawayLabel(order.takeawayNumber, (order as { takeawayLabelFormat?: unknown }).takeawayLabelFormat)
                : 'Bàn QR');
            dueEntries.push({
              orderId: order.id,
              orderCode: order.orderCode,
              tableLabel,
              kind: 'NEW',
              elapsedMinutes: Math.max(1, Math.floor((nowMs - order.createdAt.getTime()) / 60_000)),
            });
          }
        }
      }

      if (typeof this.prisma.orderItem?.findMany === 'function') {
        const pendingAddonItems = await this.prisma.orderItem.findMany({
          where: {
            kitchenStatus: 'NEW',
            itemSource: 'QR_CODE',
            batchNo: { gte: 2 },
            order: { status: 'SERVING' },
          },
          select: {
            orderId: true,
            createdAt: true,
            order: {
              select: {
                id: true,
                orderCode: true,
                orderType: true,
                takeawayNumber: true,
                takeawayLabelFormat: true,
                table: { select: { name: true } },
              },
            },
          },
          orderBy: { createdAt: 'asc' },
          take: BATCH_SWEEP_LIMIT * 2,
        });

        const earliestByOrder = new Map<
          number,
          {
            orderId: number;
            orderCode: string;
            tableLabel: string;
            since: Date;
          }
        >();

        for (const item of pendingAddonItems) {
          if (!earliestByOrder.has(item.orderId)) {
            const tableLabel =
              item.order.table?.name ??
              (item.order.orderType === 'TAKEAWAY'
                ? formatOrderTakeawayLabel(item.order.takeawayNumber, (item.order as { takeawayLabelFormat?: unknown }).takeawayLabelFormat)
                : 'Bàn QR');
            earliestByOrder.set(item.orderId, {
              orderId: item.orderId,
              orderCode: item.order.orderCode,
              tableLabel,
              since: item.createdAt,
            });
          }
        }

        for (const entry of earliestByOrder.values()) {
          const sinceIso = entry.since.toISOString();
          const key = `${entry.orderId}:ADDON:${sinceIso}`;
          activeKeys.add(key);

          const dueStage = computeDueBackendReminderStage(entry.since.getTime(), nowMs, config);
          if (dueStage <= 0) continue;

          const sentStage = this.sentReminderStages.get(key) ?? 0;
          if (dueStage > sentStage) {
            this.sentReminderStages.set(key, dueStage);
            dueEntries.push({
              orderId: entry.orderId,
              orderCode: entry.orderCode,
              tableLabel: entry.tableLabel,
              kind: 'ADDON',
              elapsedMinutes: Math.max(1, Math.floor((nowMs - entry.since.getTime()) / 60_000)),
            });
          }
        }
      }

      for (const existingKey of this.sentReminderStages.keys()) {
        if (!activeKeys.has(existingKey)) {
          this.sentReminderStages.delete(existingKey);
        }
      }

      if (dueEntries.length > 0) {
        await this.webPushService.notifyQrOverdueReminder(dueEntries);
      }

      return dueEntries;
    } finally {
      this.isSweepingReminders = false;
    }
  }

  /**
   * Releases dine-in table holds from prior Vietnam (+07:00) business days at 00:00 rollover.
   */
  async releaseExpiredTableHolds(now: Date = new Date()): Promise<number[]> {
    if (typeof this.prisma.order?.findMany !== 'function') {
      return [];
    }
    const businessDayStart = startOfCurrentVietnamBusinessDay(now);
    const candidates = await this.prisma.order.findMany({
      where: {
        orderType: 'DINE_IN',
        status: 'PAID',
        tableHoldStatus: 'HOLDING',
        paidAt: { lt: businessDayStart },
      },
      orderBy: [{ paidAt: 'asc' }, { id: 'asc' }],
      take: BATCH_SWEEP_LIMIT,
      select: { id: true },
    });
    if (!Array.isArray(candidates) || candidates.length === 0) {
      return [];
    }

    const releasedOrderIds: number[] = [];
    for (const candidate of candidates) {
      const outcome = await this.releaseOneExpiredTableHold(candidate.id, businessDayStart, now);
      if (!outcome) continue;
      releasedOrderIds.push(outcome.orderId);
      this.gateway.emitOrderStatusUpdated(outcome.orderId, {
        orderId: outcome.orderId,
        status: 'PAID',
        tableHoldStatus: 'RELEASED',
      });
      this.gateway.emitTableAvailabilityChanged?.({
        tableId: outcome.tableId,
        reason: outcome.promotedOrderId ? 'QUEUED_PROMOTED' : 'HOLD_RELEASED',
        availableForNewGuest: outcome.tableBecameAvailable,
        timestamp: now.toISOString(),
      });
      this.gateway.emitTableGridSync({
        action: 'TABLE_HOLD_ROLLOVER_RELEASED',
        orderId: outcome.orderId,
        tableId: outcome.tableId,
      });
      await this.auditLogService?.record({
        module: 'POS',
        action: 'Tự giải phóng bàn giữ qua ngày',
        detail: `${outcome.tableLabel} (${outcome.orderCode})`,
        message: `hệ thống tự giải phóng ${outcome.tableLabel} khi sang ngày kinh doanh mới`,
        actor: null,
        metadata: buildAuditMetadata({
          operationType: 'STATE_CHANGE',
          subject: `${outcome.tableLabel} · ${outcome.orderCode}`,
          changes: [
            {
              field: 'Trạng thái giữ bàn',
              from: 'Đã thanh toán · Khách còn ngồi',
              to: outcome.tableBecameAvailable ? 'Bàn trống (Qua ngày kinh doanh)' : 'Đã trả giữ bàn (Qua ngày kinh doanh)',
              group: 'Trạng thái',
              kind: 'status',
            },
          ],
          extra: { orderId: outcome.orderId, orderCode: outcome.orderCode, tableId: outcome.tableId },
        }),
      });
    }
    return releasedOrderIds;
  }

  private async releaseOneExpiredTableHold(
    orderId: number,
    businessDayStart: Date,
    now: Date,
    attempt = 0,
    extraLockOrderIds: number[] = [],
  ): Promise<{
    orderId: number;
    orderCode: string;
    tableId: number;
    tableLabel: string;
    promotedOrderId: number | null;
    tableBecameAvailable: boolean;
  } | null> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const lockIds = [...new Set([orderId, ...extraLockOrderIds])];
        await lockOrders(tx, lockIds);
        const lockedSet = new Set(lockIds);

        const order = await tx.order.findUnique({
          where: { id: orderId },
          include: { table: { select: { id: true, name: true } } },
        });
        if (
          !order ||
          order.orderType !== 'DINE_IN' ||
          order.status !== 'PAID' ||
          order.tableHoldStatus !== 'HOLDING' ||
          !order.paidAt ||
          order.paidAt >= businessDayStart ||
          order.tableId === null
        ) {
          return null;
        }

        const queuedOrder = await findQueuedOrderForTable(tx, order.tableId, order.id);
        if (queuedOrder && !lockedSet.has(queuedOrder.id)) {
          throw new RetryWithLockedOrders([queuedOrder.id]);
        }

        await lockTables(tx, [order.tableId]);
        const table = await tx.diningTable.findUnique({
          where: { id: order.tableId },
          select: { id: true, name: true, activeOrderId: true },
        });
        if (!table) return null;

        await releaseHeldPaidOrderInTx(tx, order.id, null, now);

        let promotedOrderId: number | null = null;
        let tableBecameAvailable = false;
        if (table.activeOrderId === null) {
          if (queuedOrder) {
            await tx.order.update({
              where: { id: queuedOrder.id },
              data: { tableSeatState: 'SEATED', tableReleasedAt: null },
            });
            await tx.diningTable.update({
              where: { id: table.id },
              data: {
                status: queuedOrder.status === 'PENDING' ? 'PENDING' : 'OCCUPIED',
                activeOrderId: queuedOrder.id,
              },
            });
            promotedOrderId = queuedOrder.id;
          } else {
            await tx.diningTable.update({
              where: { id: table.id },
              data: { status: 'AVAILABLE', activeOrderId: null },
            });
            tableBecameAvailable = true;
          }
        }

        return {
          orderId: order.id,
          orderCode: order.orderCode,
          tableId: table.id,
          tableLabel: table.name,
          promotedOrderId,
          tableBecameAvailable,
        };
      });
    } catch (error) {
      if (error instanceof RetryWithLockedOrders && attempt < 15) {
        return this.releaseOneExpiredTableHold(orderId, businessDayStart, now, attempt + 1, [
          ...new Set([...extraLockOrderIds, ...error.extraLockOrderIds]),
        ]);
      }
      throw error;
    }
  }
}
