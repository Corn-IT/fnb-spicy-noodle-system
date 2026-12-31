import { ConflictException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  ErrorCodes,
  KitchenStationSchema,
  SplitKitchenResponseSchema,
  extractKitchenModifierDetails,
  extractModifierDisplayLabels,
  parseModifierSnapshotEntries,
} from '@fnb/shared';
import type { KitchenStation, ReprintKitchenRequest, SplitKitchenRequest, SplitKitchenResponse } from '@fnb/shared';
import { PrismaService } from '../../common/prisma/prisma.service';
import { PosSocketGateway } from '../../gateways/pos-socket.gateway';
import {
  RetryWithLockedOrders,
  findHeldPaidOrderForTable,
  lockOrders,
  lockTables,
  releaseHeldPaidOrderInTx,
} from './helpers/pos-shared.helper';

const stationPrintInfo: Record<string, { stationTitle: string; logoType: string }> = {
  BEP_NAU: { stationTitle: 'BẾP NẤU (MÌ CAY)', logoType: 'CHEF_HAT_NOODLE' },
  BEP_CHIEN: { stationTitle: 'BẾP CHIÊN', logoType: 'FRENCH_FRIES' },
  PHA_CHE: { stationTitle: 'QUẦY NƯỚC UỐNG', logoType: 'DRINK_CUP' },
};

function getStationPrintInfo(station: KitchenStation): { stationTitle: string; logoType: string } {
  return (
    stationPrintInfo[station] ?? {
      stationTitle: `TRẠM BẾP (${station})`,
      logoType: 'CHEF_HAT_NOODLE',
    }
  );
}

type TicketItem = SplitKitchenResponse['tickets'][number]['items'][number];

export interface KitchenSplitAuditSnapshot {
  previousStatus: string;
  batchNo: number;
  tickets: SplitKitchenResponse['tickets'];
  detachedOrderId?: number;
  detachedOrderCode?: string;
}

export interface SplitOrderItemInput {
  id: number;
  productId: number;
  quantity: number;
  unitPrice: Prisma.Decimal;
  modifiersSnapshot: Prisma.JsonValue;
  itemNote: string | null;
  isTakeaway?: boolean;
  product: {
    name: string;
    station: string;
    categoryId?: number | null;
  };
}

export interface SplitOrderInTxInput {
  id: number;
  orderType: string;
  tableTransferLogs?: Prisma.JsonValue;
  items: SplitOrderItemInput[];
}

function physicalStation(value: string): KitchenStation {
  const parsed = KitchenStationSchema.safeParse(value);
  if (!parsed.success) {
    throw new ConflictException({
      code: ErrorCodes.POS_ORDER_NOT_ACTIVE,
      message: 'Món bếp chưa được gán trạm hợp lệ',
    });
  }
  return parsed.data;
}

function addTicketItem(tickets: Map<KitchenStation, TicketItem[]>, station: KitchenStation, item: TicketItem): void {
  const items = tickets.get(station) ?? [];
  items.push(item);
  tickets.set(station, items);
}

/**
 * Computes the base item unit price at the time of ordering (snapshot unitPrice minus Σ(extraPrice * quantity))
 * using Prisma.Decimal (Hard Invariant 10) so later menu price changes do not affect kitchen tickets.
 */
function snapshotBaseUnitPrice(unitPrice: Prisma.Decimal | number | undefined, modifiersSnapshot: Prisma.JsonValue): number | undefined {
  if (unitPrice === undefined || unitPrice === null) return undefined;
  let base = unitPrice instanceof Prisma.Decimal ? unitPrice : new Prisma.Decimal(unitPrice);
  for (const entry of parseModifierSnapshotEntries(modifiersSnapshot)) {
    if (entry.extraPrice > 0) {
      base = base.sub(new Prisma.Decimal(entry.extraPriceRaw).mul(entry.quantity));
    }
  }
  if (base.lt(0)) base = new Prisma.Decimal(0);
  return Number(base.toFixed(2));
}

function latestTransferNotice(
  value: Prisma.JsonValue | undefined,
  currentItemIds?: ReadonlyArray<number>,
): string | undefined {
  if (!Array.isArray(value)) return undefined;
  const currentIdSet = currentItemIds ? new Set(currentItemIds) : null;
  for (let index = value.length - 1; index >= 0; index -= 1) {
    const entry = value[index];
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue;
    if (typeof entry.fromTable !== 'string' || typeof entry.toTable !== 'string') continue;
    if (entry.action === 'MERGE') {
      if (Array.isArray(entry.mergedNewItemIds)) {
        const mergedIds = entry.mergedNewItemIds.filter((id): id is number => typeof id === 'number');
        if (!currentIdSet || !mergedIds.some((id) => currentIdSet.has(id))) {
          continue;
        }
      }
      return `[GHI CHÚ GỘP BÀN: Gộp từ ${entry.fromTable} vào ${entry.toTable}]`;
    }
    return `[GHI CHÚ ĐỔI BÀN: Chuyển từ ${entry.fromTable} sang ${entry.toTable}]`;
  }
  return undefined;
}

export function resolveKitchenTicketBatchLabel(
  orderType: string,
  batchNo: number,
  items: ReadonlyArray<{ isTakeaway?: boolean }>,
): string | undefined {
  const allTakeawayInDineIn =
    orderType === 'DINE_IN' &&
    items.length > 0 &&
    items.every((item) => Boolean(item.isTakeaway));
  if (allTakeawayInDineIn) {
    return batchNo > 1 ? `[GỌI THÊM - LƯỢT ${batchNo} • MANG VỀ]` : '[MANG VỀ]';
  }
  return batchNo > 1 ? `[GỌI THÊM - LƯỢT ${batchNo}]` : undefined;
}

/**
 * Shared transaction helper that decomposes COMBO items, marks all `NEW` items in `order.items`
 * as `PRINTED` with the next `batchNo`, and returns the structured `SplitKitchenResponse`.
 * Caller must already hold row lock on the order (`SELECT ... FOR UPDATE`).
 */
export async function splitNewOrderItemsInTx(
  tx: Prisma.TransactionClient,
  order: SplitOrderInTxInput,
): Promise<{ batchNo: number; response: SplitKitchenResponse }> {
  const printedBatch = await tx.orderItem.aggregate({
    where: { orderId: order.id, kitchenStatus: { in: ['PRINTED', 'CANCELLED'] } },
    _max: { batchNo: true },
  });
  const batchNo = (printedBatch._max.batchNo ?? 0) + 1;
  const comboProductIds = order.items
    .filter((item) => item.product.station === 'COMBO')
    .map((item) => item.productId);
  const comboParts = comboProductIds.length > 0
    ? await tx.comboItem.findMany({
      where: { parentProductId: { in: comboProductIds } },
      include: { childProduct: { select: { id: true, name: true, station: true } } },
      orderBy: [{ parentProductId: 'asc' }, { childProductId: 'asc' }],
    })
    : [];

  const tickets = new Map<KitchenStation, TicketItem[]>();
  for (const item of order.items) {
    const modifiers = extractModifierDisplayLabels(item.modifiersSnapshot);
    const modifierDetails = extractKitchenModifierDetails(item.modifiersSnapshot);
    const itemIsTakeaway = Boolean(item.isTakeaway);
    if (item.product.station === 'COMBO') {
      const parts = comboParts.filter((part) => part.parentProductId === item.productId);
      if (parts.length === 0) {
        throw new ConflictException({
          code: ErrorCodes.POS_ORDER_NOT_ACTIVE,
          message: `Combo ${item.product.name} chưa được cấu hình món thành phần`,
        });
      }
      for (const part of parts) {
        const station = physicalStation(part.childProduct.station);
        addTicketItem(tickets, station, {
          name: part.childProduct.name,
          qty: item.quantity * part.quantity,
          modifiers,
          ...(modifierDetails.length > 0 ? { modifierDetails } : {}),
          note: item.itemNote ?? '',
          ...(itemIsTakeaway ? { isTakeaway: true } : {}),
        });
      }
    } else {
      const station = physicalStation(item.product.station);
      const baseUnitPrice = snapshotBaseUnitPrice(item.unitPrice, item.modifiersSnapshot);
      addTicketItem(tickets, station, {
        name: item.product.name,
        qty: item.quantity,
        modifiers,
        ...(modifierDetails.length > 0 ? { modifierDetails } : {}),
        note: item.itemNote ?? '',
        ...(baseUnitPrice !== undefined ? { unitPrice: baseUnitPrice } : {}),
        ...(item.product.categoryId !== undefined ? { categoryId: item.product.categoryId } : {}),
        ...(itemIsTakeaway ? { isTakeaway: true } : {}),
      });
    }
  }

  await tx.orderItem.updateMany({
    where: { id: { in: order.items.map((item) => item.id) }, kitchenStatus: 'NEW' },
    data: { kitchenStatus: 'PRINTED', batchNo },
  });

  const transferNotice = latestTransferNotice(
    order.tableTransferLogs,
    order.items.map((item) => item.id),
  );
  const response = SplitKitchenResponseSchema.parse({
    batchNo,
    tickets: [...tickets.entries()].map(([station, items]) => {
      const batchLabel = resolveKitchenTicketBatchLabel(order.orderType, batchNo, items);
      return {
        station,
        ...getStationPrintInfo(station),
        batchNo,
        ...(batchLabel ? { batchLabel } : {}),
        ...(transferNotice ? { transferNotice } : {}),
        items,
      };
    }),
  });

  return { batchNo, response };
}

@Injectable()
export class KitchenSplitService {
  private readonly logger = new Logger(KitchenSplitService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(PosSocketGateway) private readonly gateway: PosSocketGateway,
  ) {}

  async splitKitchen(
    orderId: number,
    _userId?: number,
    auditCollector?: (snapshot: KitchenSplitAuditSnapshot) => void,
    options?: SplitKitchenRequest,
    attempt = 0,
    extraLockOrderIds: number[] = [],
  ): Promise<SplitKitchenResponse> {
    let result: {
      response: SplitKitchenResponse;
      statusUpdated: boolean;
      finalOrderStatus: string;
      tableId: number | null;
      detachedOrder?: { id: number; orderCode: string };
      auditSnapshot?: KitchenSplitAuditSnapshot;
    };
    try {
      result = await this.prisma.$transaction(async (tx) => {
        const lockIds = [...new Set([orderId, ...extraLockOrderIds])];
        if (lockIds.length > 1) {
          await lockOrders(tx, lockIds);
        } else {
          await tx.$queryRaw`SELECT id FROM orders WHERE id = ${orderId} FOR UPDATE`;
        }
        const lockedSet = new Set(lockIds);

        const order = await tx.order.findUnique({
          where: { id: orderId },
          include: {
            items: {
              where: { kitchenStatus: 'NEW' },
              include: { product: true },
              orderBy: { id: 'asc' },
            },
          },
        });
        if (!order) throw new NotFoundException({ message: 'Không tìm thấy đơn hàng' });
        const isPaidWaitingTakeaway =
          order.status === 'PAID' &&
          order.orderType === 'TAKEAWAY' &&
          (order as { takeawayPickupStatus?: string }).takeawayPickupStatus === 'WAITING_PICKUP';
        if (!['PENDING', 'SERVING'].includes(order.status) && !isPaidWaitingTakeaway) {
          throw new ConflictException({
            code: ErrorCodes.POS_ORDER_NOT_ACTIVE,
            message: 'Đơn hàng không còn mở để tách bếp',
          });
        }
        if (order.items.length === 0) {
          return {
            response: SplitKitchenResponseSchema.parse({
              batchNo: null,
              tickets: [],
              message: 'Không có món mới cần tách',
            }),
            statusUpdated: false,
            finalOrderStatus: order.status,
            tableId: order.tableId,
          };
        }

        const isQueuedPending =
          order.status === 'PENDING' &&
          order.tableId !== null &&
          (order as { tableSeatState?: string }).tableSeatState === 'QUEUED';
        if (order.status === 'PENDING' && order.tableId !== null) {
          await lockTables(tx, [order.tableId]);
        }

        let detachedOrder: { id: number; orderCode: string } | undefined;
        if (isQueuedPending && order.tableId !== null && typeof tx.diningTable?.findUnique === 'function') {
          const table = await tx.diningTable.findUnique({
            where: { id: order.tableId },
            select: { id: true, activeOrderId: true },
          });
          if (table && table.activeOrderId !== null && table.activeOrderId !== orderId) {
            if (!lockedSet.has(table.activeOrderId)) {
              throw new RetryWithLockedOrders([table.activeOrderId]);
            }
            if (options?.releaseCurrentTableOrder !== true) {
              throw new ConflictException({
                code: ErrorCodes.POS_TABLE_ACTIVE_ORDER_CONFIRM_RELEASE,
                message:
                  'Bàn vẫn đang giữ đơn trước đó. Hãy xác nhận chuyển đơn cũ sang Chờ thanh toán để tách bếp đơn mới.',
              });
            }
            const prevActive = await tx.order.findUnique({
              where: { id: table.activeOrderId },
              select: { id: true, orderCode: true, status: true },
            });
            if (!prevActive || prevActive.status !== 'SERVING') {
              throw new ConflictException({
                code: ErrorCodes.POS_CONCURRENT_MODIFICATION,
                message: 'Đơn cũ của bàn chưa sẵn sàng chuyển sang Chờ thanh toán',
              });
            }
            await tx.order.update({
              where: { id: prevActive.id },
              data: { tableSeatState: 'DETACHED', tableReleasedAt: new Date() },
            });
            detachedOrder = { id: prevActive.id, orderCode: prevActive.orderCode };
          } else if (table) {
            const heldOrder = await findHeldPaidOrderForTable(tx, order.tableId, orderId);
            if (heldOrder) {
              if (!lockedSet.has(heldOrder.id)) {
                throw new RetryWithLockedOrders([heldOrder.id]);
              }
              if (options?.releaseHeldTable !== true) {
                throw new ConflictException({
                  code: ErrorCodes.POS_TABLE_HELD_CONFIRM_RELEASE,
                  message:
                    'Bàn đang giữ cho khách đã thanh toán trước đó. Hãy xác nhận giải phóng bàn để tách bếp đơn mới.',
                });
              }
              await releaseHeldPaidOrderInTx(tx, heldOrder.id, _userId ?? null, new Date());
            }
          }
        }

        const { batchNo, response } = await splitNewOrderItemsInTx(tx, order as SplitOrderInTxInput);

        const statusUpdated = order.status === 'PENDING';
        if (statusUpdated) {
          await tx.order.update({
            where: { id: orderId },
            data: {
              status: 'SERVING',
              ...(isQueuedPending ? { tableSeatState: 'SEATED', tableReleasedAt: null } : {}),
            },
          });
          if (order.tableId !== null) {
            await tx.diningTable.update({
              where: { id: order.tableId },
              data: { status: 'OCCUPIED', activeOrderId: orderId },
            });
          }
        }

        const finalOrderStatus = statusUpdated ? 'SERVING' : order.status;
        return {
          response,
          statusUpdated,
          finalOrderStatus,
          tableId: order.tableId,
          detachedOrder,
          auditSnapshot: {
            previousStatus: order.status,
            batchNo,
            tickets: response.tickets,
            ...(detachedOrder ? { detachedOrderId: detachedOrder.id, detachedOrderCode: detachedOrder.orderCode } : {}),
          } satisfies KitchenSplitAuditSnapshot,
        };
      });
    } catch (error) {
      if (error instanceof RetryWithLockedOrders && attempt < 15) {
        return this.splitKitchen(
          orderId,
          _userId,
          auditCollector,
          options,
          attempt + 1,
          [...new Set([...extraLockOrderIds, ...error.extraLockOrderIds])],
        );
      }
      throw error;
    }

    if (result.response.tickets.length > 0) {
      if ('auditSnapshot' in result && result.auditSnapshot) {
        auditCollector?.(result.auditSnapshot);
      }
      const stationCounts = result.response.tickets
        .map((ticket) => `${ticket.station}=${ticket.items.length}items`)
        .join(', ');
      this.logger.log(`Split kitchen: orderId=${orderId}, batchNo=${result.response.batchNo}, ${stationCounts}, userId=${_userId ?? 'unknown'}`);
      if (result.finalOrderStatus !== 'PAID') {
        this.gateway.emitOrderStatusUpdated(orderId, { status: 'SERVING', message: 'Bếp đang chế biến' });
      }
      if (result.detachedOrder) {
        this.gateway.emitOrderStatusUpdated(result.detachedOrder.id, {
          status: 'SERVING',
          tableSeatState: 'DETACHED',
          message: 'Đơn đang chờ thanh toán tại quầy',
        });
        if (result.tableId !== null) {
          this.gateway.emitTableAvailabilityChanged?.({
            tableId: result.tableId,
            reason: 'QUEUED_PROMOTED',
            availableForNewGuest: false,
            timestamp: new Date().toISOString(),
          });
        }
      }
      this.gateway.emitTableGridSync({ orderId, tableId: result.tableId, status: result.finalOrderStatus });
    }
    return result.response;
  }

  async reprintKitchen(
    orderId: number,
    options?: ReprintKitchenRequest,
    _userId?: number,
  ): Promise<SplitKitchenResponse> {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: {
        table: { select: { id: true, name: true } },
        items: {
          where: {
            kitchenStatus: 'PRINTED',
            ...(options?.batchNo ? { batchNo: options.batchNo } : {}),
          },
          include: { product: true },
          orderBy: { id: 'asc' },
        },
      },
    });

    if (!order) throw new NotFoundException({ message: 'Không tìm thấy đơn hàng' });
    if (order.items.length === 0) {
      return SplitKitchenResponseSchema.parse({
        batchNo: options?.batchNo ?? null,
        tickets: [],
        message: 'Không có món đã in bếp để in lại',
      });
    }

    const comboProductIds = order.items
      .filter((item) => item.product.station === 'COMBO')
      .map((item) => item.productId);
    const comboParts = comboProductIds.length > 0
      ? await this.prisma.comboItem.findMany({
        where: { parentProductId: { in: comboProductIds } },
        include: { childProduct: { select: { id: true, name: true, station: true } } },
        orderBy: [{ parentProductId: 'asc' }, { childProductId: 'asc' }],
      })
      : [];

    const tickets = new Map<KitchenStation, TicketItem[]>();
    for (const item of order.items) {
      const modifiers = extractModifierDisplayLabels(item.modifiersSnapshot);
      const modifierDetails = extractKitchenModifierDetails(item.modifiersSnapshot);
      const itemIsTakeaway = Boolean((item as { isTakeaway?: boolean }).isTakeaway);
        if (item.product.station === 'COMBO') {
        const parts = comboParts.filter((part) => part.parentProductId === item.productId);
        for (const part of parts) {
          const station = physicalStation(part.childProduct.station);
          if (options?.station && station !== options.station) continue;
          addTicketItem(tickets, station, {
            name: part.childProduct.name,
            qty: item.quantity * part.quantity,
            modifiers,
            ...(modifierDetails.length > 0 ? { modifierDetails } : {}),
            note: item.itemNote ?? '',
            ...(itemIsTakeaway ? { isTakeaway: true } : {}),
          });
        }
      } else {
        const station = physicalStation(item.product.station);
        if (options?.station && station !== options.station) continue;
        const baseUnitPrice = snapshotBaseUnitPrice(item.unitPrice, item.modifiersSnapshot);
        addTicketItem(tickets, station, {
          name: item.product.name,
          qty: item.quantity,
          modifiers,
          ...(modifierDetails.length > 0 ? { modifierDetails } : {}),
          note: item.itemNote ?? '',
          ...(baseUnitPrice !== undefined ? { unitPrice: baseUnitPrice } : {}),
          ...(item.product.categoryId !== undefined ? { categoryId: item.product.categoryId } : {}),
          ...(itemIsTakeaway ? { isTakeaway: true } : {}),
        });
      }
    }

    const targetBatchNo = options?.batchNo ?? order.items[0]?.batchNo ?? 1;
    const reprintLabel = '*** BẢN SAO - IN LẠI ***';
    const transferNotice = latestTransferNotice(
    order.tableTransferLogs,
    order.items.map((item) => item.id),
  );

    const response = SplitKitchenResponseSchema.parse({
      batchNo: targetBatchNo,
      tickets: [...tickets.entries()].map(([station, items]) => {
        const batchLabel = resolveKitchenTicketBatchLabel(order.orderType, targetBatchNo, items);
        return {
          station,
          ...getStationPrintInfo(station),
          batchNo: targetBatchNo,
          reprintLabel,
          ...(batchLabel ? { batchLabel } : {}),
          ...(transferNotice ? { transferNotice } : {}),
          items,
        };
      }),
    });

    this.logger.log(`Reprint kitchen: orderId=${orderId}, batchNo=${targetBatchNo}, stations=${[...tickets.keys()].join(',')}, userId=${_userId ?? 'unknown'}`);
    return response;
  }
}
