import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
  ApproveQrOrderSchema,
  CreateDiningTableSchema,
  ErrorCodes,
  HandoverAllTakeawaysResponseSchema,
  HandoverTakeawayResponseSchema,
  MergeQueuedOrderResponseSchema,
  PosTableGridResponseSchema,
  QrTokenSchema,
  ReleaseTableForCheckoutRequestSchema,
  ReleaseTableForCheckoutResponseSchema,
  ReleaseTableHoldResponseSchema,
  RestoreDetachedOrderRequestSchema,
  RestoreDetachedOrderResponseSchema,
  RotateTableQrResponseSchema,
  RotateTakeawayQrResponseSchema,
  ShortenLegacyQrTokensResponseSchema,
  UndoTableHoldResponseSchema,
  UpdateDiningTableSchema,
  requiresQrTokenUpgrade,
  maskQrTokenForAudit,
  formatAuditMoney,
  type ApproveQrOrderInput,
  type AuditChangeEntry,
  type CreateDiningTableInput,
  type ReleaseTableForCheckoutRequest,
  type RestoreDetachedOrderRequest,
  type UpdateDiningTableInput,
} from '@fnb/shared';
import { Prisma } from '@prisma/client';
import { isSystemAccountRequest } from '../../../common/context/request-context';
import {
  addChange,
  addCreateField,
  addDeleteField,
  buildAuditMetadata,
  formatOrderItemsForAudit,
  toMoneyNumber,
} from '../../../common/audit/audit-change.util';
import { mergeTableQrGrants, signTableGuestSessionToken } from '../../../common/security/table-qr-session.util';
import { getOrCreateTakeawayQrToken, getTakeawayQrToken, rotateTakeawayQrToken } from '../../../common/security/takeaway-qr.util';
import { generateUniqueTableQrToken } from '../../../common/utils/qr-token.util';
import { formatOrderTakeawayLabel } from '../../../common/utils/takeaway-format.util';
import { extractDiscountSnapshot, hasDiscountedSplit, recomputeOrderTotals } from '../order-totals.helper';
import { releaseDraftsForOccupiedTable } from './pos-drafts.helper';
import {
  RetryWithLockedOrders,
  ensureQueuedOrderLockedForLeave,
  findHeldPaidOrderForTable,
  findQueuedOrderForTable,
  hasDiscountedSplitOrderInTx,
  lockOrders,
  lockTables,
  mergeOrderNotes,
  orderSummary,
  parseRequest,
  posConflict,
  releaseHeldPaidOrderInTx,
  releaseOrPromoteTable,
  startOfCurrentVietnamBusinessDay,
  type OrderRow,
  type PosRuntimeDeps,
} from './pos-shared.helper';

async function lockTakeawayQr(tx: Prisma.TransactionClient): Promise<void> {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(20261202, 27)::text`;
}

export async function getTableGridHelper(deps: PosRuntimeDeps, includePushAlertState = false) {
  const businessDayStart = startOfCurrentVietnamBusinessDay();
  const [tables, supplementalOrders, takeawayQrToken] = await Promise.all([
    deps.prisma.diningTable.findMany({
      where: { status: { in: ['AVAILABLE', 'PENDING', 'OCCUPIED'] } },
      orderBy: { id: 'asc' },
      include: {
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
            discountSnapshot: true,
            status: true,
            subtotalAmount: true,
            discountAmount: true,
            totalAmount: true,
            createdAt: true,
            items: { select: { batchNo: true, kitchenStatus: true, itemSource: true, createdAt: true } },
          },
        },
      },
    }),
    deps.prisma.order.findMany({
      where: {
        OR: [
          {
            status: { in: ['PENDING', 'SERVING'] },
            orderType: 'TAKEAWAY',
          },
          {
            status: { in: ['PENDING', 'SERVING'] },
            orderType: 'DINE_IN',
            tableSeatState: { in: ['QUEUED', 'DETACHED'] },
          },
          {
            orderType: 'TAKEAWAY',
            status: 'PAID',
            takeawayPickupStatus: 'WAITING_PICKUP',
            paidAt: { gte: businessDayStart },
          },
          {
            orderType: 'DINE_IN',
            status: 'PAID',
            tableHoldStatus: 'HOLDING',
          },
        ],
      },
      orderBy: [{ createdAt: 'asc' }, { takeawayNumber: 'asc' }, { id: 'asc' }],
      include: {
        table: { select: { name: true } },
        items: { select: { batchNo: true, kitchenStatus: true, itemSource: true, createdAt: true } },
      },
    }),
    getOrCreateTakeawayQrToken(deps.prisma),
  ]);

  const rawOrders = Array.isArray(supplementalOrders) ? supplementalOrders : [];
  const takeaways = rawOrders.filter((order) => order.orderType === 'TAKEAWAY');
  const queuedByTableId = new Map<number, OrderRow>();
  const heldPaidByTableId = new Map<
    number,
    { orderId: number; orderCode: string; totalAmount: number; paidAt: string }
  >();
  for (const order of rawOrders) {
    if (
      order.orderType === 'DINE_IN' &&
      (order as { tableSeatState?: string }).tableSeatState === 'QUEUED' &&
      typeof order.tableId === 'number' &&
      !queuedByTableId.has(order.tableId)
    ) {
      queuedByTableId.set(order.tableId, order as unknown as OrderRow);
    }
    if (
      order.orderType === 'DINE_IN' &&
      order.status === 'PAID' &&
      (order as { tableHoldStatus?: string }).tableHoldStatus === 'HOLDING' &&
      typeof order.tableId === 'number' &&
      !heldPaidByTableId.has(order.tableId)
    ) {
      heldPaidByTableId.set(order.tableId, {
        orderId: order.id,
        orderCode: order.orderCode,
        totalAmount: toMoneyNumber(order.totalAmount),
        paidAt: ((order as { paidAt?: Date | null }).paidAt ?? order.createdAt ?? new Date(0)).toISOString(),
      });
    }
  }
  const detachedOrders = rawOrders
    .filter((order) => order.orderType === 'DINE_IN' && (order as { tableSeatState?: string }).tableSeatState === 'DETACHED')
    .sort((a, b) => {
      const aTime = ((a as { tableReleasedAt?: Date | null }).tableReleasedAt ?? a.createdAt ?? new Date(0)).getTime();
      const bTime = ((b as { tableReleasedAt?: Date | null }).tableReleasedAt ?? b.createdAt ?? new Date(0)).getTime();
      return aTime - bTime || a.id - b.id;
    });

  const candidateOrders = tables
    .map((table) => table.activeOrder)
    .filter(
      (order): order is NonNullable<typeof order> =>
        Boolean(order) &&
        !hasDiscountedSplit((order as { discountSnapshot?: unknown }).discountSnapshot),
    );
  const candidateOrderIds = candidateOrders
    .map((order) => order.id)
    .filter((id): id is number => typeof id === 'number');
  const activeOrderIdSet = new Set(candidateOrderIds);
  const discountedSplitRootIds = new Set<number>();
  if (candidateOrderIds.length > 0 && typeof (deps.prisma.order as { findMany?: unknown })?.findMany === 'function') {
    const validTimes = candidateOrders
      .map((order) => (order.createdAt instanceof Date ? order.createdAt.getTime() : NaN))
      .filter((ms) => Number.isFinite(ms));
    const earliestCreatedAt = validTimes.length > 0
      ? new Date(Math.min(...validTimes))
      : businessDayStart;
    const splitChildren = await deps.prisma.order.findMany({
      where: {
        status: 'PAID',
        paidAt: { gte: earliestCreatedAt },
        discountAmount: { gt: 0 },
        OR: candidateOrderIds.map((id) => ({
          discountSnapshot: { path: ['splitRootOrderId'], equals: id },
        })),
      },
      select: { discountSnapshot: true },
    });
    for (const child of Array.isArray(splitChildren) ? splitChildren : []) {
      const rootId = extractDiscountSnapshot((child as { discountSnapshot?: unknown }).discountSnapshot)?.splitRootOrderId;
      if (typeof rootId === 'number' && activeOrderIdSet.has(rootId)) {
        discountedSplitRootIds.add(rootId);
      }
    }
  }

  return PosTableGridResponseSchema.parse({
    tables: tables.map((table) => {
      const rawQrToken = (table as { qrToken?: unknown }).qrToken;
      const validQrToken = QrTokenSchema.safeParse(rawQrToken).success
        ? (rawQrToken as string)
        : undefined;
      const queuedRow = queuedByTableId.get(table.id);
      const heldPaidOrder = heldPaidByTableId.get(table.id) ?? null;
      return {
        id: table.id,
        name: table.name,
        ...(validQrToken ? { qrToken: validQrToken } : {}),
        status: table.status,
        activeOrderId: table.activeOrderId,
        activeOrder: table.activeOrder
          ? orderSummary(
              table.activeOrder as unknown as OrderRow,
              table.name,
              includePushAlertState,
              discountedSplitRootIds.has(table.activeOrder.id),
            )
          : null,
        ...(queuedRow ? { queuedOrder: orderSummary(queuedRow, table.name, includePushAlertState) } : {}),
        ...(heldPaidOrder ? { heldPaidOrder } : {}),
      };
    }),
    takeaways: takeaways.map((order) => orderSummary(order as unknown as OrderRow, null, includePushAlertState)),
    counterSettlingOrders: detachedOrders.map((order) => {
      const tableName = (order as { table?: { name?: string | null } | null }).table?.name ?? null;
      return orderSummary(order as unknown as OrderRow, tableName, includePushAlertState);
    }),
    ...(takeawayQrToken ? { takeawayQrToken } : {}),
  });
}

export async function rotateTakeawayQrHelper(deps: PosRuntimeDeps, userId?: number) {
  const result = await deps.prisma.$transaction(async (tx) => {
    await lockTakeawayQr(tx);
    return rotateTakeawayQrToken(tx, await getTakeawayQrToken(tx));
  });
  if (result.previousQrToken) deps.gateway.emitTakeawayQrRotated?.(result.previousQrToken);
  deps.gateway.emitTableGridSync({ takeawayQrRotated: true });
  if (userId) {
    const oldShort = maskQrTokenForAudit(result.previousQrToken);
    const newShort = maskQrTokenForAudit(result.qrToken);
    await deps.auditLogService?.record({
      module: 'POS',
      action: 'Đổi mã QR Mang về',
      detail: 'Mã QR Đặt món Mang về',
      message: 'đổi mã QR đặt món Mang về',
      actor: userId,
      metadata: buildAuditMetadata({
        operationType: 'UPDATE',
        subject: 'Mã QR Đặt món Mang về',
        changes: [{ field: 'Mã QR Mang về', from: oldShort, to: newShort, group: 'Mã QR' }],
      }),
    });
  }
  return RotateTakeawayQrResponseSchema.parse({ qrToken: result.qrToken });
}

export async function shortenLegacyQrTokensHelper(deps: PosRuntimeDeps, userId?: number) {
  const { rotatedTables, previousTakeawayToken } = await deps.prisma.$transaction(async (tx) => {
    const activeTables = await tx.diningTable.findMany({
      where: { status: { not: 'DELETED' } },
      orderBy: { id: 'asc' },
      select: { id: true, qrToken: true },
    });
    const legacyTables = activeTables.filter((t) => requiresQrTokenUpgrade(t.qrToken));
    if (legacyTables.length > 0) {
      await lockTables(
        tx,
        legacyTables.map((t) => t.id),
      );
    }

    const rotatedTables: Array<{ id: number; previousQrToken: string }> = [];
    for (const candidate of legacyTables) {
      const table = await tx.diningTable.findUnique({ where: { id: candidate.id } });
      if (!table || table.status === 'DELETED' || !requiresQrTokenUpgrade(table.qrToken)) continue;
      const nextToken = await generateUniqueTableQrToken(tx, table.qrToken);
      await tx.diningTable.update({
        where: { id: table.id },
        data: { qrToken: nextToken, qrRevision: { increment: 1 } },
      });
      rotatedTables.push({ id: table.id, previousQrToken: table.qrToken });
    }

    await lockTakeawayQr(tx);
    const currentTakeaway = await getTakeawayQrToken(tx);
    const takeawayRotation = requiresQrTokenUpgrade(currentTakeaway)
      ? await rotateTakeawayQrToken(tx, currentTakeaway)
      : null;

    return { rotatedTables, previousTakeawayToken: takeawayRotation?.previousQrToken ?? null };
  });

  for (const table of rotatedTables) deps.gateway.emitTableQrRotated?.(table.id, table.previousQrToken);
  if (previousTakeawayToken) deps.gateway.emitTakeawayQrRotated?.(previousTakeawayToken);
  const updatedTakeaway = previousTakeawayToken !== null;
  const updatedTables = rotatedTables.length;
  if (updatedTables > 0 || updatedTakeaway) {
    deps.gateway.emitTableGridSync({ shortenedLegacyQrTokens: true });
    if (userId) {
      const total = updatedTables + (updatedTakeaway ? 1 : 0);
      const changes: AuditChangeEntry[] = [];
      if (updatedTables > 0) {
        addChange(changes, 'Mã QR bàn vật lý', `${updatedTables} mã cũ`, `${updatedTables} mã bảo mật mới`, {
          group: 'Nâng cấp mã QR',
        });
      }
      if (updatedTakeaway) {
        addChange(changes, 'Mã QR Mang về', 'Mã cũ', 'Mã bảo mật mới', { group: 'Nâng cấp mã QR' });
      }
      await deps.auditLogService?.record({
        module: 'POS',
        action: 'Đổi mã QR cũ',
        detail: `${total} mã QR`,
        message: `thay ${total} mã QR cũ bằng mã mới`,
        actor: userId,
        metadata: buildAuditMetadata({
          operationType: 'UPDATE',
          subject: `${total} mã QR cũ`,
          changes,
          extra: { updatedTables, updatedTakeaway },
        }),
      });
    }
  }

  return ShortenLegacyQrTokensResponseSchema.parse({
    updatedTables,
    updatedTakeaway,
  });
}

export async function createTableHelper(deps: PosRuntimeDeps, input: CreateDiningTableInput, userId?: number) {
  const parsed = parseRequest(CreateDiningTableSchema, input);
  const trimmedName = parsed.name.trim();
  if (/mang\s*v[eề]|takeaway/i.test(trimmedName)) {
    throw new BadRequestException({
      code: 'INVALID_TABLE_NAME',
      message: 'Không được tạo bàn tên "Mang về" trong sơ đồ bàn vật lý (Invariant 2)',
    });
  }

  if (typeof deps.prisma.diningTable?.findFirst === 'function') {
    const duplicate = await deps.prisma.diningTable.findFirst({
      where: {
        status: { in: ['AVAILABLE', 'PENDING', 'OCCUPIED'] },
        name: { equals: trimmedName, mode: 'insensitive' },
      },
    });
    if (duplicate) {
      throw posConflict('POS_TABLE_DUPLICATE', `Tên bàn "${trimmedName}" đã tồn tại`);
    }
  }

  const qrToken = await generateUniqueTableQrToken(deps.prisma);
  const created = await deps.prisma.diningTable.create({
    data: {
      name: trimmedName,
      qrToken,
      status: 'AVAILABLE',
      activeOrderId: null,
    },
  });
  deps.gateway.emitTableGridSync({ tableId: created.id });
  if (userId) {
    const changes: AuditChangeEntry[] = [];
    addCreateField(changes, 'Tên bàn', created.name, { group: 'Thông tin bàn' });
    addCreateField(changes, 'Trạng thái ban đầu', 'Bàn trống', { group: 'Thông tin bàn', kind: 'status' });
    await deps.auditLogService?.record({
      module: 'POS',
      action: 'Thêm bàn',
      detail: created.name,
      message: `thêm bàn mới "${created.name}" vào sơ đồ bàn`,
      actor: userId,
      metadata: buildAuditMetadata({
        operationType: 'CREATE',
        subject: created.name,
        changes,
        extra: { tableId: created.id, tableLabel: created.name },
      }),
    });
  }
  return {
    id: created.id,
    name: created.name,
    status: created.status,
    activeOrderId: created.activeOrderId,
  };
}

export async function updateTableHelper(deps: PosRuntimeDeps, id: number, input: UpdateDiningTableInput, userId?: number) {
  const parsed = parseRequest(UpdateDiningTableSchema, input);
  const trimmedName = parsed.name.trim();
  if (/mang\s*v[eề]|takeaway/i.test(trimmedName)) {
    throw new BadRequestException({
      code: 'INVALID_TABLE_NAME',
      message: 'Không được đổi tên bàn thành "Mang về" (Invariant 2)',
    });
  }

  const existing = await deps.prisma.diningTable.findUnique({ where: { id } });
  if (!existing || existing.status === 'DELETED') {
    throw new NotFoundException({ message: 'Không tìm thấy bàn vật lý' });
  }

  if (existing.status !== 'AVAILABLE' || existing.activeOrderId !== null) {
    throw posConflict(
      'POS_TABLE_NOT_AVAILABLE',
      `Không thể đổi tên bàn "${existing.name}" khi bàn đang có khách hoặc đang có đơn phục vụ. Vui lòng hoàn tất thanh toán trước khi đổi tên bàn.`,
    );
  }
  if (typeof (deps.prisma.order as { findFirst?: unknown })?.findFirst === 'function') {
    const unpaidOrder = await deps.prisma.order.findFirst({
      where: {
        tableId: id,
        status: { in: ['PENDING', 'SERVING'] },
        tableSeatState: { in: ['QUEUED', 'DETACHED'] },
      },
      select: { id: true },
    });
    if (unpaidOrder) {
      throw posConflict(
        'POS_TABLE_NOT_AVAILABLE',
        `Không thể đổi tên bàn "${existing.name}" khi vẫn còn đơn chờ thanh toán hoặc chờ duyệt liên quan tới bàn này.`,
      );
    }
  }

  if (typeof deps.prisma.diningTable?.findFirst === 'function') {
    const duplicate = await deps.prisma.diningTable.findFirst({
      where: {
        id: { not: id },
        status: { in: ['AVAILABLE', 'PENDING', 'OCCUPIED'] },
        name: { equals: trimmedName, mode: 'insensitive' },
      },
    });
    if (duplicate) {
      throw posConflict('POS_TABLE_DUPLICATE', `Tên bàn "${trimmedName}" đã tồn tại`);
    }
  }

  const updated = await deps.prisma.diningTable.update({
    where: { id },
    data: { name: trimmedName },
  });
  deps.gateway.emitTableGridSync({ tableId: updated.id });
  if (userId) {
    await deps.auditLogService?.record({
      module: 'POS',
      action: 'Đổi tên bàn',
      detail: `${existing.name} -> ${updated.name}`,
      message: 'đổi tên bàn',
      actor: userId,
      metadata: buildAuditMetadata({
        operationType: 'UPDATE',
        subject: `${existing.name} → ${updated.name}`,
        changes: [{ field: 'Tên bàn', from: existing.name, to: updated.name, group: 'Thông tin bàn' }],
        extra: { tableId: updated.id, tableLabel: updated.name },
      }),
    });
  }
  return {
    id: updated.id,
    name: updated.name,
    status: updated.status,
    activeOrderId: updated.activeOrderId,
  };
}

export async function deleteTableHelper(deps: PosRuntimeDeps, id: number, userId?: number) {
  const result = await deps.prisma.$transaction(async (tx) => {
    await lockTables(tx, [id]);
    const existing = await tx.diningTable.findUnique({ where: { id } });
    if (!existing || existing.status === 'DELETED') {
      throw new NotFoundException({ message: 'Không tìm thấy bàn vật lý' });
    }

    if (existing.status !== 'AVAILABLE' || existing.activeOrderId !== null) {
      throw posConflict(
        'POS_TABLE_NOT_AVAILABLE',
        'Không thể xoá bàn đang có khách hoặc đang có đơn phục vụ',
      );
    }
    if (typeof (tx.order as { findFirst?: unknown })?.findFirst === 'function') {
      const openTurnoverOrder = await tx.order.findFirst({
        where: {
          tableId: id,
          status: { in: ['PENDING', 'SERVING'] },
          tableSeatState: { in: ['QUEUED', 'DETACHED'] },
        },
        select: { id: true },
      });
      if (openTurnoverOrder) {
        throw posConflict(
          'POS_TABLE_NOT_AVAILABLE',
          'Không thể xoá bàn khi vẫn còn đơn chờ thanh toán hoặc chờ duyệt liên quan tới bàn này',
        );
      }
    }

    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    if (typeof tx.order?.count === 'function') {
      const recentOrderCount = await tx.order.count({
        where: {
          tableId: id,
          createdAt: { gte: thirtyDaysAgo },
        },
      });
      if (recentOrderCount > 0) {
        throw new BadRequestException({
          code: 'TABLE_HAS_RECENT_ORDERS',
          message: `Bàn "${existing.name}" đã phát sinh ${recentOrderCount} hoá đơn trong vòng 30 ngày qua nên không thể xoá. Chỉ cho phép xoá bàn khi không có hoá đơn nào trong 30 ngày gần nhất.`,
        });
      }

      const totalOrderCount = await tx.order.count({ where: { tableId: id } });
      if (totalOrderCount > 0) {
        await tx.diningTable.update({
          where: { id },
          data: {
            status: 'DELETED',
            name: `${existing.name}_archived_${Date.now()}`,
          },
        });
        return { deleted: true, id, archived: true, tableName: existing.name };
      }
    }

    await tx.diningTable.delete({ where: { id } });
    return { deleted: true, id, archived: false, tableName: existing.name };
  });

  deps.gateway.emitTableGridSync({ tableId: id });
  if (userId) {
    const changes: AuditChangeEntry[] = [];
    addDeleteField(changes, 'Tên bàn', result.tableName, {
      group: 'Thông tin bàn',
      deletedTo: result.archived ? 'Đã lưu trữ (ẩn khỏi sơ đồ)' : 'Đã xoá khỏi sơ đồ',
    });
    addChange(
      changes,
      'Trạng thái bàn',
      'Bàn trống',
      result.archived ? 'Đã lưu trữ' : 'Đã xoá',
      { group: 'Thông tin bàn', kind: 'status' },
    );
    await deps.auditLogService?.record({
      module: 'POS',
      action: 'Xoá bàn',
      detail: result.tableName,
      message: `xoá bàn "${result.tableName}" khỏi sơ đồ bàn`,
      actor: userId,
      metadata: buildAuditMetadata({
        operationType: 'DELETE',
        subject: result.tableName,
        changes,
        extra: { tableId: id, tableLabel: result.tableName },
      }),
    });
  }
  return { deleted: result.deleted, id: result.id, archived: result.archived };
}

export async function rotateTableQrHelper(deps: PosRuntimeDeps, id: number, userId?: number) {
  const result = await deps.prisma.$transaction(async (tx) => {
    await lockTables(tx, [id]);
    const existing = await tx.diningTable.findUnique({ where: { id } });
    if (!existing || existing.status === 'DELETED') {
      throw new NotFoundException({ message: 'Không tìm thấy bàn vật lý' });
    }

    const nextQrToken = await generateUniqueTableQrToken(tx, existing.qrToken);
    const updated = await tx.diningTable.update({
      where: { id },
      data: { qrToken: nextQrToken, qrRevision: { increment: 1 } },
    });

    return {
      previousQrToken: existing.qrToken,
      table: RotateTableQrResponseSchema.parse({
        id: updated.id,
        name: updated.name,
        qrToken: updated.qrToken,
        status: updated.status,
        activeOrderId: updated.activeOrderId,
      }),
    };
  });

  deps.gateway.emitTableQrRotated?.(id, result.previousQrToken);
  deps.gateway.emitTableGridSync({ tableId: id });
  if (userId) {
    const oldShort = maskQrTokenForAudit(result.previousQrToken);
    const newShort = maskQrTokenForAudit(result.table.qrToken);
    await deps.auditLogService?.record({
      module: 'POS',
      action: 'Đổi mã QR bàn',
      detail: result.table.name,
      message: `đổi mã QR cho bàn "${result.table.name}"`,
      actor: userId,
      metadata: buildAuditMetadata({
        operationType: 'UPDATE',
        subject: result.table.name,
        changes: [{ field: 'Mã QR bàn', from: oldShort, to: newShort, group: 'Mã QR' }],
        extra: { tableId: result.table.id, tableLabel: result.table.name },
      }),
    });
  }
  return result.table;
}

export async function approveQrOrderHelper(
  deps: PosRuntimeDeps,
  id: number,
  input: ApproveQrOrderInput,
  cashierId: number,
  attempt = 0,
  extraLockOrderIds: number[] = [],
): Promise<{ orderId: number; status: string }> {
  const parsed = parseRequest(ApproveQrOrderSchema, input);
  let order: {
    order: OrderRow;
    tableLabel: string | null;
    tableId: number | null;
    activeItems: NonNullable<OrderRow['items']>;
    prevTotal: number;
    detachedOrder: { id: number; orderCode: string } | null;
    promotedOrder: { id: number; status: string } | null;
    tableBecameAvailable: boolean;
  };
  try {
    order = await deps.prisma.$transaction(async (tx) => {
      const lockIds = [...new Set([id, ...extraLockOrderIds])];
      await lockOrders(tx, lockIds);
      const lockedSet = new Set(lockIds);

      const snapshot = await tx.order.findUnique({ where: { id }, select: { id: true, tableId: true } });
      if (!snapshot) throw new NotFoundException({ message: 'Không tìm thấy đơn hàng QR' });
      if (snapshot.tableId !== null) await lockTables(tx, [snapshot.tableId]);
      const current = await tx.order.findUnique({
        where: { id },
        include: {
          table: { select: { name: true, activeOrderId: true } },
          items: {
            include: { product: { select: { name: true } } },
            orderBy: { id: 'asc' },
          },
        },
      }) as (OrderRow & { table?: { name: string; activeOrderId?: number | null } | null }) | null;
      if (!current) throw new NotFoundException({ message: 'Không tìm thấy đơn hàng QR' });
      if (current.status !== 'PENDING' || current.orderSource !== 'QR_CODE') {
        throw posConflict('POS_ORDER_NOT_ACTIVE', 'Chỉ có thể duyệt đơn QR đang chờ xác nhận');
      }

      const isQueuedOrder = current.tableSeatState === 'QUEUED';
      let detachedOrder: { id: number; orderCode: string } | null = null;
      let promotedOrder: { id: number; status: string } | null = null;
      let tableBecameAvailable = false;

      if (parsed.approved) {
        if (current.tableId !== null) {
          const conflictingActiveId = current.table?.activeOrderId ?? null;
          if (conflictingActiveId !== null && conflictingActiveId !== id) {
            if (!lockedSet.has(conflictingActiveId)) {
              throw new RetryWithLockedOrders([conflictingActiveId]);
            }
            if (parsed.releaseCurrentTableOrder !== true) {
              throw posConflict(
                ErrorCodes.POS_TABLE_ACTIVE_ORDER_CONFIRM_RELEASE,
                'Bàn vẫn đang giữ đơn trước đó. Hãy xác nhận chuyển đơn cũ sang Chờ thanh toán để duyệt đơn mới.',
              );
            }
            const prevActive = await tx.order.findUnique({
              where: { id: conflictingActiveId },
              select: { id: true, orderCode: true, status: true, tableSeatState: true },
            });
            if (!prevActive || prevActive.status !== 'SERVING') {
              throw posConflict(
                ErrorCodes.POS_CONCURRENT_MODIFICATION,
                'Đơn hiện tại của bàn chưa sẵn sàng chuyển sang Chờ thanh toán',
              );
            }
            const releasedAt = new Date();
            await tx.order.update({
              where: { id: prevActive.id },
              data: { tableSeatState: 'DETACHED', tableReleasedAt: releasedAt },
            });
            detachedOrder = { id: prevActive.id, orderCode: prevActive.orderCode };
          } else if (isQueuedOrder) {
            const heldOrder = await findHeldPaidOrderForTable(tx, current.tableId, id);
            if (heldOrder) {
              if (!lockedSet.has(heldOrder.id)) {
                throw new RetryWithLockedOrders([heldOrder.id]);
              }
              if (parsed.releaseHeldTable !== true) {
                throw posConflict(
                  ErrorCodes.POS_TABLE_HELD_CONFIRM_RELEASE,
                  'Bàn đang giữ cho khách đã thanh toán trước đó. Vui lòng xác nhận giải phóng bàn trước khi duyệt đơn mới.',
                );
              }
              await releaseHeldPaidOrderInTx(tx, heldOrder.id, cashierId, new Date());
            }
          }
        }

        const updated = await tx.order.update({
          where: { id },
          data: {
            status: 'SERVING',
            cashierId,
            ...(isQueuedOrder ? { tableSeatState: 'SEATED', tableReleasedAt: null } : {}),
          },
        });
        if (current.tableId !== null) {
          await tx.diningTable.update({
            where: { id: current.tableId },
            data: { status: 'OCCUPIED', activeOrderId: id },
          });
        }
        const tableLabel = current.table?.name ?? (current.orderType === 'TAKEAWAY' ? formatOrderTakeawayLabel(current.takeawayNumber, current.takeawayLabelFormat) : null);
        const activeItems = (current.items ?? []).filter((item) => item.kitchenStatus !== 'CANCELLED');
        const prevTotal = current.totalAmount !== undefined
          ? toMoneyNumber(current.totalAmount)
          : activeItems.reduce((sum, item) => sum + toMoneyNumber(item.unitPrice) * Number(item.quantity ?? 1), 0);
        return {
          order: updated as OrderRow,
          tableLabel,
          tableId: current.tableId,
          activeItems,
          prevTotal,
          detachedOrder,
          promotedOrder,
          tableBecameAvailable,
        };
      }

      // Reject branch (!parsed.approved)
      if (current.tableId !== null && !isQueuedOrder) {
        await ensureQueuedOrderLockedForLeave(tx, current.tableId, current, lockedSet);
      }
      const updated = await tx.order.update({
        where: { id },
        data: {
          status: 'VOIDED',
          cashierId,
          voidReason: parsed.reason,
          ...(isSystemAccountRequest() ? { voidedBySystem: true } : {}),
        },
      });
      if (current.tableId !== null && !isQueuedOrder) {
        const remainingHold = await findHeldPaidOrderForTable(tx, current.tableId, id);
        if (remainingHold) {
          await tx.diningTable.update({
            where: { id: current.tableId },
            data: { status: 'OCCUPIED', activeOrderId: null },
          });
        } else {
          const queuedNext = await findQueuedOrderForTable(tx, current.tableId, id);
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
            promotedOrder = { id: queuedNext.id, status: queuedNext.status };
          } else {
            await tx.diningTable.update({
              where: { id: current.tableId },
              data: { status: 'AVAILABLE', activeOrderId: null },
            });
            tableBecameAvailable = true;
          }
        }
      }
      const tableLabel = current.table?.name ?? (current.orderType === 'TAKEAWAY' ? formatOrderTakeawayLabel(current.takeawayNumber, current.takeawayLabelFormat) : null);
      const activeItems = (current.items ?? []).filter((item) => item.kitchenStatus !== 'CANCELLED');
      const prevTotal = current.totalAmount !== undefined
        ? toMoneyNumber(current.totalAmount)
        : activeItems.reduce((sum, item) => sum + toMoneyNumber(item.unitPrice) * Number(item.quantity ?? 1), 0);
      return {
        order: updated as OrderRow,
        tableLabel,
        tableId: current.tableId,
        activeItems,
        prevTotal,
        detachedOrder,
        promotedOrder,
        tableBecameAvailable,
      };
    });
  } catch (error) {
    if (error instanceof RetryWithLockedOrders && attempt < 15) {
      return approveQrOrderHelper(deps, id, input, cashierId, attempt + 1, [
        ...new Set([...extraLockOrderIds, ...error.extraLockOrderIds]),
      ]);
    }
    throw error;
  }

  deps.gateway.emitOrderStatusUpdated(id, {
    status: order.order.status,
    message: parsed.approved
      ? 'Quầy đã xác nhận đơn, đang chờ chuyển xuống bếp'
      : 'Đơn hàng đã bị từ chối',
    ...(!parsed.approved && parsed.reason ? { reason: parsed.reason } : {}),
  });
  if (order.detachedOrder) {
    deps.gateway.emitOrderStatusUpdated(order.detachedOrder.id, {
      status: 'SERVING',
      tableSeatState: 'DETACHED',
      message: 'Đơn đang chờ thanh toán tại quầy',
    });
  }
  if (order.tableId !== null && (order.tableBecameAvailable || order.promotedOrder || order.detachedOrder)) {
    deps.gateway.emitTableAvailabilityChanged?.({
      tableId: order.tableId,
      reason: order.promotedOrder || order.detachedOrder ? 'QUEUED_PROMOTED' : 'VOIDED',
      availableForNewGuest: order.tableBecameAvailable,
      timestamp: new Date().toISOString(),
    });
  }
  deps.gateway.emitTableGridSync({
    orderId: id,
    status: order.order.status,
    ...(order.detachedOrder ? { detachedOrderId: order.detachedOrder.id } : {}),
    ...(order.promotedOrder ? { promotedOrderId: order.promotedOrder.id } : {}),
  });
  const changes: AuditChangeEntry[] = [];
  addChange(
    changes,
    'Trạng thái đơn QR',
    'Chờ duyệt QR',
    parsed.approved ? 'Đang phục vụ' : 'Đã huỷ (Từ chối)',
    { group: 'Trạng thái', kind: 'status' },
  );
  if (order.tableId !== null && order.tableLabel) {
    const nextTableStateText = parsed.approved
      ? 'Có khách'
      : order.promotedOrder
        ? 'Có đơn chờ kế tiếp'
        : order.tableBecameAvailable
          ? 'Bàn trống'
          : 'Giữ đơn đang phục vụ';
    addChange(
      changes,
      'Trạng thái bàn',
      `${order.tableLabel} (Chờ duyệt QR)`,
      `${order.tableLabel} (${nextTableStateText})`,
      { group: 'Trạng thái', kind: 'status' },
    );
  }
  if (order.detachedOrder) {
    addChange(
      changes,
      'Đơn cũ trên bàn',
      `${order.detachedOrder.orderCode} (Ngồi tại bàn)`,
      `${order.detachedOrder.orderCode} (Chờ thanh toán tại quầy)`,
      { group: 'Trạng thái', kind: 'status' },
    );
  }
  if (order.activeItems.length > 0) {
    const itemsText = formatOrderItemsForAudit(order.activeItems);
    addChange(
      changes,
      `Danh sách món (${order.activeItems.length} dòng)`,
      itemsText,
      parsed.approved ? `${itemsText}\n(Đã xác nhận, chờ tách bếp)` : 'Đã huỷ toàn bộ đơn QR',
      { group: 'Danh sách món', kind: 'list', collapsible: order.activeItems.length > 5 },
    );
  }
  if (!parsed.approved && order.prevTotal > 0) {
    addChange(changes, 'Tổng tiền đơn', formatAuditMoney(order.prevTotal), '0đ', {
      group: 'Tiền & Thanh toán',
      kind: 'money',
    });
  } else if (parsed.approved && order.prevTotal > 0) {
    addChange(changes, 'Tổng tạm tính', formatAuditMoney(order.prevTotal), formatAuditMoney(order.prevTotal), {
      group: 'Tiền & Thanh toán',
      kind: 'money',
    });
  }
  await deps.auditLogService?.record({
    module: 'POS',
    action: parsed.approved ? 'Duyệt đơn QR' : 'Từ chối đơn QR',
    detail: order.order.orderCode,
    message: `${parsed.approved ? 'duyệt đơn gọi món QR' : 'từ chối đơn gọi món QR'}`,
    actor: cashierId,
    metadata: buildAuditMetadata({
      operationType: 'STATE_CHANGE',
      subject: [order.order.orderCode, order.tableLabel].filter(Boolean).join(' · '),
      reason: !parsed.approved ? (parsed.reason ?? null) : null,
      changes,
      extra: {
        orderId: id,
        orderCode: order.order.orderCode,
        ...(order.tableLabel ? { tableLabel: order.tableLabel } : {}),
        ...(order.detachedOrder ? { detachedOrderId: order.detachedOrder.id } : {}),
        ...(!parsed.approved && parsed.reason ? { reason: parsed.reason } : {}),
      },
    }),
  });
  return { orderId: id, status: order.order.status };
}

export async function releaseTableForCheckoutHelper(
  deps: PosRuntimeDeps,
  id: number,
  input: ReleaseTableForCheckoutRequest | undefined,
  userId?: number,
  attempt = 0,
  extraLockOrderIds: number[] = [],
) {
  const parsed = parseRequest(ReleaseTableForCheckoutRequestSchema, input ?? {});
  let result: {
    response: ReturnType<typeof ReleaseTableForCheckoutResponseSchema.parse>;
    orderCode: string;
    tableLabel: string;
    totalAmountNum: number;
  };
  try {
    result = await deps.prisma.$transaction(async (tx) => {
      const lockIds = [...new Set([id, ...extraLockOrderIds])];
      await lockOrders(tx, lockIds);
      const lockedSet = new Set(lockIds);

      const order = await tx.order.findUnique({
        where: { id },
        include: { table: { select: { id: true, name: true, activeOrderId: true } } },
      }) as (OrderRow & { table?: { id: number; name: string; activeOrderId?: number | null } | null }) | null;
      if (!order) throw new NotFoundException({ message: 'Không tìm thấy đơn hàng' });
      if (order.orderType !== 'DINE_IN' || order.tableId === null || !order.table) {
        throw posConflict(ErrorCodes.POS_ORDER_NOT_ACTIVE, 'Chỉ hỗ trợ giải phóng bàn cho đơn tại bàn');
      }
      if (order.status !== 'SERVING') {
        throw posConflict(ErrorCodes.POS_ORDER_NOT_ACTIVE, 'Chỉ có thể giải phóng bàn cho đơn đang phục vụ');
      }
      if (order.tableSeatState !== 'SEATED') {
        throw posConflict(
          ErrorCodes.POS_CONCURRENT_MODIFICATION,
          'Đơn này đã được giải phóng sang khu Chờ thanh toán tại quầy trước đó',
        );
      }

      await ensureQueuedOrderLockedForLeave(tx, order.tableId, order, lockedSet);
      await lockTables(tx, [order.tableId]);
      const releasedAt = new Date();
      await tx.order.update({
        where: { id },
        data: { tableSeatState: 'DETACHED', tableReleasedAt: releasedAt },
      });
      const tableOutcome = await releaseOrPromoteTable(
        tx,
        order.tableId,
        { id: order.id, tableSeatState: 'SEATED' },
        lockedSet,
      );

      const response = ReleaseTableForCheckoutResponseSchema.parse({
        orderId: order.id,
        orderCode: order.orderCode,
        tableId: order.tableId,
        tableLabel: order.table.name,
        tableSeatState: 'DETACHED',
        tableReleasedAt: releasedAt.toISOString(),
        tableBecameAvailable: tableOutcome.tableBecameAvailable,
        promotedOrderId: tableOutcome.promotedOrderId,
      });

      return {
        response,
        orderCode: order.orderCode,
        tableLabel: order.table.name,
        totalAmountNum: toMoneyNumber(order.totalAmount),
      };
    });
  } catch (error) {
    if (error instanceof RetryWithLockedOrders && attempt < 15) {
      return releaseTableForCheckoutHelper(deps, id, input, userId, attempt + 1, [
        ...new Set([...extraLockOrderIds, ...error.extraLockOrderIds]),
      ]);
    }
    throw error;
  }

  const { response } = result;
  deps.gateway.emitOrderStatusUpdated(response.orderId, {
    status: 'SERVING',
    tableSeatState: 'DETACHED',
    message: 'Đơn đang chờ thanh toán tại quầy',
  });
  deps.gateway.emitTableAvailabilityChanged?.({
    tableId: response.tableId,
    reason: response.promotedOrderId ? 'QUEUED_PROMOTED' : 'DETACHED',
    availableForNewGuest: response.tableBecameAvailable,
    timestamp: response.tableReleasedAt,
  });
  deps.gateway.emitTableGridSync({
    orderId: response.orderId,
    tableId: response.tableId,
    action: 'RELEASE_TABLE',
    promotedOrderId: response.promotedOrderId ?? null,
  });

  if (userId) {
    const changes: AuditChangeEntry[] = [
      {
        field: 'Trạng thái ghế / bàn',
        from: `${result.tableLabel} (Có khách)`,
        to: response.promotedOrderId
          ? 'Chờ thanh toán tại quầy (Đã đôn đơn khách mới vào bàn)'
          : 'Chờ thanh toán tại quầy (Bàn trống sẵn sàng)',
        group: 'Trạng thái',
        kind: 'status',
      },
    ];
    await deps.auditLogService?.record({
      module: 'POS',
      action: 'Giải phóng bàn chờ thanh toán',
      detail: `${result.orderCode} (${result.tableLabel})`,
      message: `giải phóng ${result.tableLabel} cho đơn ${result.orderCode} chờ thanh toán tại quầy`,
      actor: userId,
      metadata: buildAuditMetadata({
        operationType: 'STATE_CHANGE',
        subject: `${result.orderCode} · ${result.tableLabel}`,
        reason: parsed.reason?.trim() || null,
        changes,
        extra: {
          orderId: response.orderId,
          orderCode: result.orderCode,
          tableId: response.tableId,
          tableLabel: result.tableLabel,
          totalAmount: result.totalAmountNum,
          promotedOrderId: response.promotedOrderId ?? null,
        },
      }),
    });
  }
  return response;
}

export async function restoreDetachedOrderHelper(
  deps: PosRuntimeDeps,
  id: number,
  input: RestoreDetachedOrderRequest | undefined,
  userId?: number,
) {
  const parsed = parseRequest(RestoreDetachedOrderRequestSchema, input ?? {});
  const result = await deps.prisma.$transaction(async (tx) => {
    await lockOrders(tx, [id]);
    const order = await tx.order.findUnique({
      where: { id },
      include: { table: { select: { id: true, name: true, qrToken: true, qrRevision: true } } },
    }) as (OrderRow & {
      table?: { id: number; name: string; qrToken?: string; qrRevision?: number } | null;
    }) | null;
    if (!order) throw new NotFoundException({ message: 'Không tìm thấy đơn hàng' });
    if (order.orderType !== 'DINE_IN' || order.status !== 'SERVING' || order.tableSeatState !== 'DETACHED') {
      throw posConflict(ErrorCodes.POS_ORDER_NOT_ACTIVE, 'Chỉ có thể đưa lại vào bàn đối với đơn đang chờ thanh toán');
    }

    const targetTableId = parsed.targetTableId ?? order.tableId;
    if (targetTableId === null) {
      throw new NotFoundException({ message: 'Không xác định được bàn đích' });
    }
    await lockTables(tx, [targetTableId]);
    const targetTable = await tx.diningTable.findUnique({ where: { id: targetTableId } });
    if (!targetTable) throw new NotFoundException({ message: 'Không tìm thấy bàn vật lý' });
    if (targetTable.status !== 'AVAILABLE' || targetTable.activeOrderId !== null) {
      throw posConflict(
        ErrorCodes.POS_TABLE_NOT_AVAILABLE,
        `${targetTable.name} hiện không trống, hãy chọn bàn trống khác để gắn lại đơn`,
      );
    }

    const tableChanged = targetTable.id !== order.tableId;
    const prevTableLabel = order.table?.name ?? (order.tableId ? `Bàn #${order.tableId}` : 'Quầy');
    const now = new Date();
    const updatedLogs = tableChanged
      ? [
          ...(Array.isArray(order.tableTransferLogs) ? order.tableTransferLogs : []),
          {
            action: 'RESTORE',
            fromTable: prevTableLabel,
            toTable: targetTable.name,
            fromTableId: order.tableId,
            toTableId: targetTable.id,
            timestamp: now.toISOString(),
            reason: parsed.reason?.trim() || 'Đưa đơn chờ thu quay lại bàn vật lý',
          },
        ]
      : undefined;
    const mergedGrants = tableChanged && order.table
      ? mergeTableQrGrants(order.qrTransferGrants, [
          { tableId: order.table.id, qrRevision: order.table.qrRevision ?? 1 },
        ])
      : undefined;

    await tx.order.update({
      where: { id },
      data: {
        tableId: targetTable.id,
        tableSeatState: 'SEATED',
        tableReleasedAt: null,
        ...(updatedLogs ? { tableTransferLogs: updatedLogs as Prisma.InputJsonValue } : {}),
        ...(mergedGrants ? { qrTransferGrants: mergedGrants as Prisma.InputJsonValue } : {}),
      },
    });
    await tx.diningTable.update({
      where: { id: targetTable.id },
      data: { status: 'OCCUPIED', activeOrderId: id },
    });
    await releaseDraftsForOccupiedTable(tx, targetTable.id);

    const response = RestoreDetachedOrderResponseSchema.parse({
      orderId: order.id,
      orderCode: order.orderCode,
      tableId: targetTable.id,
      tableLabel: targetTable.name,
      tableSeatState: 'SEATED',
    });

    return {
      response,
      tableChanged,
      prevTableLabel,
      targetQrToken: QrTokenSchema.safeParse(targetTable.qrToken).success ? targetTable.qrToken : undefined,
      guestSessionToken: signTableGuestSessionToken(order.id, targetTable.id, targetTable.qrRevision ?? 1),
    };
  });

  const { response } = result;
  deps.gateway.emitTableAvailabilityChanged?.({
    tableId: response.tableId,
    reason: 'RESTORED',
    availableForNewGuest: false,
    timestamp: new Date().toISOString(),
  });
  deps.gateway.emitOrderStatusUpdated(response.orderId, {
    status: 'SERVING',
    tableSeatState: 'SEATED',
    message: `Đơn đã được đưa lại vào ${response.tableLabel}`,
  });
  if (result.tableChanged) {
    deps.gateway.emitOrderSessionRedirected(response.orderId, {
      previousOrderId: response.orderId,
      newActiveOrderId: response.orderId,
      previousTableLabel: result.prevTableLabel,
      newTableId: response.tableId,
      newTableLabel: response.tableLabel,
      ...(result.targetQrToken ? { targetQrToken: result.targetQrToken } : {}),
      targetOrderMode: 'DINE_IN',
      guestSessionToken: result.guestSessionToken,
      message: `Đơn ${response.orderCode} đã chuyển về ${response.tableLabel}`,
    });
  }
  deps.gateway.emitTableGridSync({
    orderId: response.orderId,
    tableId: response.tableId,
    action: 'RESTORE_TABLE',
  });

  if (userId) {
    await deps.auditLogService?.record({
      module: 'POS',
      action: 'Đưa đơn chờ thu lại vào bàn',
      detail: `${response.orderCode} -> ${response.tableLabel}`,
      message: `đưa đơn chờ thu ${response.orderCode} quay lại ${response.tableLabel}`,
      actor: userId,
      metadata: buildAuditMetadata({
        operationType: 'STATE_CHANGE',
        subject: `${response.orderCode} · ${response.tableLabel}`,
        reason: parsed.reason?.trim() || null,
        changes: [
          {
            field: 'Trạng thái phục vụ',
            from: 'Chờ thanh toán tại quầy',
            to: `${response.tableLabel} (Ngồi tại bàn)`,
            group: 'Trạng thái',
            kind: 'status',
          },
        ],
        extra: {
          orderId: response.orderId,
          orderCode: response.orderCode,
          tableId: response.tableId,
          tableLabel: response.tableLabel,
        },
      }),
    });
  }
  return response;
}

export async function mergeQueuedOrderIntoTableHelper(
  deps: PosRuntimeDeps,
  queuedOrderId: number,
  userId?: number,
  attempt = 0,
  extraLockOrderIds: number[] = [],
) {
  let result: {
    response: ReturnType<typeof MergeQueuedOrderResponseSchema.parse>;
    queuedOrderCode: string;
    targetQrToken?: string;
    guestSessionToken: string;
    targetTotalBefore: number;
  };
  try {
    result = await deps.prisma.$transaction(async (tx) => {
      const preSnapshot = await tx.order.findUnique({
        where: { id: queuedOrderId },
        select: {
          id: true,
          tableId: true,
          table: { select: { activeOrderId: true } },
        },
      });
      if (!preSnapshot) throw new NotFoundException({ message: 'Không tìm thấy đơn chờ QR' });
      const lockIds = [...new Set([
        queuedOrderId,
        preSnapshot.table?.activeOrderId,
        ...extraLockOrderIds,
      ].filter((oid): oid is number => typeof oid === 'number'))];
      await lockOrders(tx, lockIds);
      if (preSnapshot.tableId !== null) await lockTables(tx, [preSnapshot.tableId]);

      const queuedOrder = await tx.order.findUnique({
        where: { id: queuedOrderId },
        include: {
          table: { select: { id: true, name: true, qrToken: true, qrRevision: true, activeOrderId: true } },
          items: { orderBy: { id: 'asc' } },
        },
      }) as (OrderRow & {
        table?: {
          id: number;
          name: string;
          qrToken?: string;
          qrRevision?: number;
          activeOrderId: number | null;
        } | null;
      }) | null;

      if (!queuedOrder) throw new NotFoundException({ message: 'Không tìm thấy đơn chờ QR' });
      if (queuedOrder.tableSeatState !== 'QUEUED' || queuedOrder.tableId === null || !queuedOrder.table) {
        throw posConflict(ErrorCodes.POS_ORDER_NOT_ACTIVE, 'Chỉ có thể gộp đơn khách mới đang ở hàng chờ của bàn');
      }
      if (queuedOrder.status !== 'PENDING') {
        throw posConflict(ErrorCodes.POS_ORDER_NOT_ACTIVE, 'Đơn chờ này không còn ở trạng thái chờ duyệt');
      }

      const targetOrderId = queuedOrder.table.activeOrderId;
      if (targetOrderId === null || targetOrderId === queuedOrder.id) {
        throw posConflict(
          ErrorCodes.POS_TABLE_NOT_OCCUPIED,
          'Bàn không còn đơn chính đang phục vụ để gộp vào',
        );
      }
      if (!lockIds.includes(targetOrderId)) {
        throw new RetryWithLockedOrders([targetOrderId]);
      }

      const targetOrder = await tx.order.findUnique({
        where: { id: targetOrderId },
        include: { items: { select: { batchNo: true, kitchenStatus: true } } },
      });
      if (
        !targetOrder ||
        !['PENDING', 'SERVING'].includes(targetOrder.status) ||
        targetOrder.tableId !== queuedOrder.tableId ||
        targetOrder.tableSeatState !== 'SEATED'
      ) {
        throw posConflict(ErrorCodes.POS_ORDER_NOT_ACTIVE, 'Đơn chính trên bàn không còn mở để gộp');
      }
      if (
        await hasDiscountedSplitOrderInTx(
          tx,
          targetOrder.id,
          (targetOrder as { discountSnapshot?: unknown }).discountSnapshot ?? null,
          (targetOrder as { createdAt?: Date | null }).createdAt ?? null,
        )
      ) {
        throw posConflict(
          ErrorCodes.POS_DISCOUNT_LOCKED_AFTER_SPLIT,
          'Không thể gộp vào đơn đã tách thanh toán kèm giảm giá',
        );
      }

      const targetTotalBefore = toMoneyNumber(targetOrder.totalAmount);
      const targetItems = targetOrder.items ?? [];
      const targetHasPrintedOrCancelled = targetItems.some(
        (item) => item.kitchenStatus === 'PRINTED' || item.kitchenStatus === 'CANCELLED',
      );
      const maxTargetBatch = targetItems.reduce(
        (max, item) => Math.max(max, Number(item.batchNo ?? 1)),
        1,
      );
      const mergedBatchNo = targetHasPrintedOrCancelled ? Math.max(2, maxTargetBatch + 1) : 1;
      const queuedItems = (queuedOrder.items ?? []).filter((item) => item.kitchenStatus !== 'CANCELLED');

      if (typeof (tx.orderItem as { updateMany?: unknown })?.updateMany === 'function') {
        await tx.orderItem.updateMany({
          where: { orderId: queuedOrder.id, kitchenStatus: { not: 'CANCELLED' } },
          data: {
            orderId: targetOrder.id,
            batchNo: mergedBatchNo,
            kitchenStatus: 'NEW',
            itemSource: 'POS_COUNTER',
          },
        });
      }

      const mergedGrants = mergeTableQrGrants(targetOrder.qrTransferGrants, queuedOrder.qrTransferGrants, [
        { tableId: queuedOrder.table.id, qrRevision: queuedOrder.table.qrRevision ?? 1 },
      ]);
      const provisionalInvalidated =
        targetOrder.provisionalPrintedAt !== null && targetOrder.provisionalPrintedAt !== undefined;
      const mergedNote = mergeOrderNotes(
        (targetOrder as { note?: string | null }).note ?? null,
        (queuedOrder as { note?: string | null }).note ?? null,
        'Khách mới',
      );
      const recomputed = await recomputeOrderTotals(
        tx,
        targetOrder.id,
        (targetOrder as { discountSnapshot?: unknown }).discountSnapshot ?? null,
        {
          qrTransferGrants: mergedGrants,
          ...(provisionalInvalidated ? { provisionalPrintedAt: null } : {}),
          ...(mergedNote !== ((targetOrder as { note?: string | null }).note ?? null) ? { note: mergedNote } : {}),
        },
      );

      await tx.order.update({
        where: { id: queuedOrder.id },
        data: {
          status: 'MERGED',
          mergedIntoOrderId: targetOrder.id,
          subtotalAmount: new Prisma.Decimal(0),
          discountAmount: new Prisma.Decimal(0),
          discountId: null,
          discountSnapshot: Prisma.JsonNull,
          totalAmount: new Prisma.Decimal(0),
          qrTransferGrants: mergedGrants as Prisma.InputJsonValue,
        },
      });

      const response = MergeQueuedOrderResponseSchema.parse({
        mergedOrderId: queuedOrder.id,
        targetOrderId: targetOrder.id,
        targetOrderCode: targetOrder.orderCode,
        tableId: queuedOrder.table.id,
        tableLabel: queuedOrder.table.name,
        newTotalAmount: recomputed.totalAmount,
        addedItemCount: queuedItems.length,
      });

      return {
        response,
        queuedOrderCode: queuedOrder.orderCode,
        targetQrToken: QrTokenSchema.safeParse(queuedOrder.table.qrToken).success
          ? queuedOrder.table.qrToken
          : undefined,
        guestSessionToken: signTableGuestSessionToken(
          targetOrder.id,
          queuedOrder.table.id,
          queuedOrder.table.qrRevision ?? 1,
        ),
        targetTotalBefore,
      };
    });
  } catch (error) {
    if (error instanceof RetryWithLockedOrders && attempt < 15) {
      return mergeQueuedOrderIntoTableHelper(deps, queuedOrderId, userId, attempt + 1, [
        ...new Set([...extraLockOrderIds, ...error.extraLockOrderIds]),
      ]);
    }
    throw error;
  }

  const { response } = result;
  deps.gateway.emitOrderSessionRedirected(response.mergedOrderId, {
    previousOrderId: response.mergedOrderId,
    newActiveOrderId: response.targetOrderId,
    previousTableLabel: response.tableLabel,
    newTableId: response.tableId,
    newTableLabel: response.tableLabel,
    ...(result.targetQrToken ? { targetQrToken: result.targetQrToken } : {}),
    targetOrderMode: 'DINE_IN',
    guestSessionToken: result.guestSessionToken,
    message: `Đơn của bạn đã được gộp chung vào bàn ${response.tableLabel}`,
  });
  deps.gateway.emitTableAvailabilityChanged?.({
    tableId: response.tableId,
    reason: 'MERGED',
    availableForNewGuest: false,
    timestamp: new Date().toISOString(),
  });
  deps.gateway.emitQrOrderNotice?.(response.targetOrderId, {
    orderId: response.targetOrderId,
    tableId: response.tableId,
    kind: 'ITEMS_UPDATED',
    totalAmount: response.newTotalAmount,
    timestamp: new Date().toISOString(),
  });
  deps.gateway.emitTableGridSync({
    orderId: response.targetOrderId,
    mergedOrderId: response.mergedOrderId,
    tableId: response.tableId,
    action: 'MERGE_QUEUED',
  });

  if (userId) {
    await deps.auditLogService?.record({
      module: 'POS',
      action: 'Gộp đơn khách mới vào đơn hiện tại của bàn',
      detail: `${result.queuedOrderCode} -> ${response.targetOrderCode} (${response.tableLabel})`,
      message: `gộp đơn chờ ${result.queuedOrderCode} vào đơn ${response.targetOrderCode} của ${response.tableLabel}`,
      actor: userId,
      metadata: buildAuditMetadata({
        operationType: 'STATE_CHANGE',
        subject: `${response.tableLabel} · ${result.queuedOrderCode} → ${response.targetOrderCode}`,
        changes: [
          {
            field: 'Gộp đơn chờ tại bàn',
            from: `${result.queuedOrderCode} (${response.addedItemCount} dòng món)`,
            to: `${response.targetOrderCode} (${formatAuditMoney(result.targetTotalBefore)} → ${formatAuditMoney(response.newTotalAmount)})`,
            group: 'Tiền & Thanh toán',
            kind: 'money',
          },
        ],
        extra: {
          mergedOrderId: response.mergedOrderId,
          targetOrderId: response.targetOrderId,
          tableId: response.tableId,
          tableLabel: response.tableLabel,
        },
      }),
    });
  }
  return response;
}

export async function handoverTakeawayOrderHelper(
  deps: PosRuntimeDeps,
  orderId: number,
  userId?: number,
) {
  const result = await deps.prisma.$transaction(async (tx) => {
    await lockOrders(tx, [orderId]);
    const order = await tx.order.findUnique({
      where: { id: orderId },
      select: {
        id: true,
        orderCode: true,
        orderType: true,
        status: true,
        takeawayNumber: true,
        takeawayLabelFormat: true,
        takeawayPickupStatus: true,
      },
    });
    if (!order) {
      throw new NotFoundException({ message: 'Không tìm thấy đơn hàng' });
    }
    if (order.orderType !== 'TAKEAWAY') {
      throw posConflict(ErrorCodes.POS_ORDER_NOT_ACTIVE, 'Chỉ hỗ trợ xác nhận bàn giao cho đơn Mang về');
    }
    if (order.status !== 'PAID' || order.takeawayPickupStatus !== 'WAITING_PICKUP') {
      throw posConflict(
        ErrorCodes.POS_ORDER_NOT_ACTIVE,
        order.takeawayPickupStatus === 'HANDED_OVER'
          ? 'Đơn mang về này đã được bàn giao trước đó'
          : 'Đơn mang về chưa ở trạng thái đã thanh toán chờ giao',
      );
    }
    const handedOverAt = new Date();
    await tx.order.update({
      where: { id: orderId },
      data: {
        takeawayPickupStatus: 'HANDED_OVER',
        handedOverAt,
        handedOverBy: userId ?? null,
      },
    });
    const tableLabel = formatOrderTakeawayLabel(order.takeawayNumber, order.takeawayLabelFormat);
    return {
      orderId: order.id,
      orderCode: order.orderCode,
      tableLabel,
      handedOverAt,
    };
  });

  const handedOverIso = result.handedOverAt.toISOString();
  deps.gateway.emitOrderStatusUpdated(result.orderId, {
    orderId: result.orderId,
    status: 'PAID',
    takeawayPickupStatus: 'HANDED_OVER',
    handedOverAt: handedOverIso,
  });
  deps.gateway.emitTableGridSync({
    orderId: result.orderId,
    status: 'PAID',
    takeawayPickupStatus: 'HANDED_OVER',
  });

  if (userId) {
    await deps.auditLogService?.record({
      module: 'POS',
      action: 'Bàn giao đơn mang về',
      detail: `${result.orderCode} (${result.tableLabel})`,
      message: `xác nhận đã giao đơn ${result.tableLabel} (${result.orderCode}) cho khách`,
      actor: userId,
      metadata: buildAuditMetadata({
        operationType: 'STATE_CHANGE',
        subject: `${result.orderCode} · ${result.tableLabel}`,
        changes: [
          {
            field: 'Trạng thái giao hàng',
            from: 'Đã thanh toán · Chờ giao',
            to: 'Đã giao khách',
            group: 'Trạng thái',
            kind: 'status',
          },
        ],
        extra: {
          orderId: result.orderId,
          orderCode: result.orderCode,
          tableLabel: result.tableLabel,
        },
      }),
    });
  }

  return HandoverTakeawayResponseSchema.parse({
    orderId: result.orderId,
    orderCode: result.orderCode,
    takeawayPickupStatus: 'HANDED_OVER',
    handedOverAt: handedOverIso,
  });
}

export async function undoHandoverTakeawayOrderHelper(
  deps: PosRuntimeDeps,
  orderId: number,
  userId?: number,
) {
  const businessDayStart = startOfCurrentVietnamBusinessDay();
  const result = await deps.prisma.$transaction(async (tx) => {
    await lockOrders(tx, [orderId]);
    const order = await tx.order.findUnique({
      where: { id: orderId },
      select: {
        id: true,
        orderCode: true,
        orderType: true,
        status: true,
        paidAt: true,
        takeawayNumber: true,
        takeawayLabelFormat: true,
        takeawayPickupStatus: true,
      },
    });
    if (!order) {
      throw new NotFoundException({ message: 'Không tìm thấy đơn hàng' });
    }
    if (order.orderType !== 'TAKEAWAY' || order.status !== 'PAID' || order.takeawayPickupStatus !== 'HANDED_OVER') {
      throw posConflict(ErrorCodes.POS_ORDER_NOT_ACTIVE, 'Chỉ có thể hoàn tác cho đơn Mang về đã xác nhận giao');
    }
    if (!order.paidAt || order.paidAt < businessDayStart) {
      throw posConflict(ErrorCodes.POS_ORDER_NOT_ACTIVE, 'Chỉ hỗ trợ hoàn tác bàn giao trong ngày kinh doanh hiện tại');
    }
    await tx.order.update({
      where: { id: orderId },
      data: {
        takeawayPickupStatus: 'WAITING_PICKUP',
        handedOverAt: null,
        handedOverBy: null,
      },
    });
    const tableLabel = formatOrderTakeawayLabel(order.takeawayNumber, order.takeawayLabelFormat);
    return {
      orderId: order.id,
      orderCode: order.orderCode,
      tableLabel,
    };
  });

  deps.gateway.emitOrderStatusUpdated(result.orderId, {
    orderId: result.orderId,
    status: 'PAID',
    takeawayPickupStatus: 'WAITING_PICKUP',
  });
  deps.gateway.emitTableGridSync({
    orderId: result.orderId,
    status: 'PAID',
    takeawayPickupStatus: 'WAITING_PICKUP',
  });

  if (userId) {
    await deps.auditLogService?.record({
      module: 'POS',
      action: 'Hoàn tác bàn giao mang về',
      detail: `${result.orderCode} (${result.tableLabel})`,
      message: `hoàn tác trạng thái đã giao, đưa ${result.tableLabel} (${result.orderCode}) về chờ giao khách`,
      actor: userId,
      metadata: buildAuditMetadata({
        operationType: 'STATE_CHANGE',
        subject: `${result.orderCode} · ${result.tableLabel}`,
        changes: [
          {
            field: 'Trạng thái giao hàng',
            from: 'Đã giao khách',
            to: 'Đã thanh toán · Chờ giao',
            group: 'Trạng thái',
            kind: 'status',
          },
        ],
        extra: {
          orderId: result.orderId,
          orderCode: result.orderCode,
          tableLabel: result.tableLabel,
        },
      }),
    });
  }

  return HandoverTakeawayResponseSchema.parse({
    orderId: result.orderId,
    orderCode: result.orderCode,
    takeawayPickupStatus: 'WAITING_PICKUP',
    handedOverAt: null,
  });
}

export async function handoverAllTakeawaysHelper(
  deps: PosRuntimeDeps,
  userId?: number,
) {
  const businessDayStart = startOfCurrentVietnamBusinessDay();
  const result = await deps.prisma.$transaction(async (tx) => {
    const candidates = await tx.order.findMany({
      where: {
        orderType: 'TAKEAWAY',
        status: 'PAID',
        takeawayPickupStatus: 'WAITING_PICKUP',
        paidAt: { gte: businessDayStart },
      },
      orderBy: { id: 'asc' },
      select: { id: true },
    });
    if (candidates.length === 0) {
      return { orderIds: [] as number[], orderCodes: [] as string[], handedOverAt: new Date() };
    }
    const ids = candidates.map((row) => row.id);
    await lockOrders(tx, ids);
    const lockedOrders = await tx.order.findMany({
      where: {
        id: { in: ids },
        orderType: 'TAKEAWAY',
        status: 'PAID',
        takeawayPickupStatus: 'WAITING_PICKUP',
        paidAt: { gte: businessDayStart },
      },
      orderBy: { id: 'asc' },
      select: { id: true, orderCode: true },
    });
    if (lockedOrders.length === 0) {
      return { orderIds: [] as number[], orderCodes: [] as string[], handedOverAt: new Date() };
    }
    const targetIds = lockedOrders.map((o) => o.id);
    const handedOverAt = new Date();
    await tx.order.updateMany({
      where: { id: { in: targetIds } },
      data: {
        takeawayPickupStatus: 'HANDED_OVER',
        handedOverAt,
        handedOverBy: userId ?? null,
      },
    });
    return {
      orderIds: targetIds,
      orderCodes: lockedOrders.map((o) => o.orderCode),
      handedOverAt,
    };
  });

  if (result.orderIds.length > 0) {
    const handedOverIso = result.handedOverAt.toISOString();
    for (const orderId of result.orderIds) {
      deps.gateway.emitOrderStatusUpdated(orderId, {
        orderId,
        status: 'PAID',
        takeawayPickupStatus: 'HANDED_OVER',
        handedOverAt: handedOverIso,
      });
    }
    deps.gateway.emitTableGridSync({ action: 'HANDOVER_ALL_TAKEAWAYS', count: result.orderIds.length });
    if (userId) {
      await deps.auditLogService?.record({
        module: 'POS',
        action: 'Bàn giao tất cả đơn mang về',
        detail: `${result.orderIds.length} đơn (${result.orderCodes.join(', ')})`,
        message: `xác nhận đã giao tất cả ${result.orderIds.length} đơn mang về đang chờ`,
        actor: userId,
        metadata: buildAuditMetadata({
          operationType: 'STATE_CHANGE',
          subject: `${result.orderIds.length} đơn Mang về`,
          changes: [
            {
              field: 'Danh sách đơn bàn giao',
              from: 'Đang chờ giao khách',
              to: result.orderCodes.join(', '),
              group: 'Trạng thái',
              kind: 'list',
            },
          ],
          extra: {
            count: result.orderIds.length,
            orderIds: result.orderIds,
            orderCodes: result.orderCodes,
          },
        }),
      });
    }
  }

  return HandoverAllTakeawaysResponseSchema.parse({
    count: result.orderIds.length,
    orderIds: result.orderIds,
  });
}

const TABLE_HOLD_UNDO_WINDOW_MS = 8_000;

export async function releaseTableHoldHelper(
  deps: PosRuntimeDeps,
  orderId: number,
  actorId: number,
  attempt = 0,
  extraLockOrderIds: number[] = [],
) {
  let result: {
    orderId: number;
    orderCode: string;
    tableId: number;
    tableLabel: string;
    releasedAt: Date;
    promotedOrderId: number | null;
    promotedOrderStatus: string | null;
    tableBecameAvailable: boolean;
  };
  try {
    result = await deps.prisma.$transaction(async (tx) => {
      const lockIds = [...new Set([orderId, ...extraLockOrderIds])];
      await lockOrders(tx, lockIds);
      const lockedSet = new Set(lockIds);

      const order = await tx.order.findUnique({
        where: { id: orderId },
        include: { table: { select: { id: true, name: true, status: true, activeOrderId: true } } },
      });
      if (!order) throw new NotFoundException({ message: 'Không tìm thấy đơn hàng' });
      if (
        order.orderType !== 'DINE_IN' ||
        order.status !== 'PAID' ||
        order.tableHoldStatus !== 'HOLDING' ||
        order.tableId === null
      ) {
        throw posConflict(
          ErrorCodes.POS_ORDER_NOT_ACTIVE,
          'Đơn hàng không ở trạng thái đang giữ bàn sau thanh toán',
        );
      }

      const queuedOrder = await findQueuedOrderForTable(tx, order.tableId, order.id);
      if (queuedOrder && !lockedSet.has(queuedOrder.id)) {
        throw new RetryWithLockedOrders([queuedOrder.id]);
      }

      await lockTables(tx, [order.tableId]);
      const table = await tx.diningTable.findUnique({
        where: { id: order.tableId },
        select: { id: true, name: true, status: true, activeOrderId: true },
      });
      if (!table) throw new NotFoundException({ message: 'Không tìm thấy bàn' });

      const releasedAt = new Date();
      await releaseHeldPaidOrderInTx(tx, order.id, actorId, releasedAt);

      let promotedOrderId: number | null = null;
      let promotedOrderStatus: string | null = null;
      let tableBecameAvailable = false;

      if (table.activeOrderId === null) {
        if (queuedOrder) {
          await tx.order.update({
            where: { id: queuedOrder.id },
            data: { tableSeatState: 'SEATED', tableReleasedAt: null },
          });
          const nextStatus = queuedOrder.status === 'PENDING' ? 'PENDING' : 'OCCUPIED';
          await tx.diningTable.update({
            where: { id: table.id },
            data: { status: nextStatus, activeOrderId: queuedOrder.id },
          });
          promotedOrderId = queuedOrder.id;
          promotedOrderStatus = queuedOrder.status;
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
        releasedAt,
        promotedOrderId,
        promotedOrderStatus,
        tableBecameAvailable,
      };
    });
  } catch (error) {
    if (error instanceof RetryWithLockedOrders && attempt < 15) {
      return releaseTableHoldHelper(deps, orderId, actorId, attempt + 1, [
        ...new Set([...extraLockOrderIds, ...error.extraLockOrderIds]),
      ]);
    }
    throw error;
  }

  deps.gateway.emitOrderStatusUpdated(result.orderId, {
    orderId: result.orderId,
    status: 'PAID',
    tableHoldStatus: 'RELEASED',
  });
  deps.gateway.emitTableAvailabilityChanged?.({
    tableId: result.tableId,
    reason: result.promotedOrderId ? 'QUEUED_PROMOTED' : 'HOLD_RELEASED',
    availableForNewGuest: result.tableBecameAvailable,
    timestamp: result.releasedAt.toISOString(),
  });
  deps.gateway.emitTableGridSync({
    action: 'TABLE_HOLD_RELEASED',
    orderId: result.orderId,
    tableId: result.tableId,
    ...(result.promotedOrderId ? { promotedOrderId: result.promotedOrderId } : {}),
  });

  await deps.auditLogService?.record({
    module: 'POS',
    action: 'Giải phóng bàn giữ sau thanh toán',
    detail: `${result.tableLabel} (${result.orderCode})`,
    message: `xác nhận khách đã rời ${result.tableLabel} (${result.orderCode})`,
    actor: actorId,
    metadata: buildAuditMetadata({
      operationType: 'STATE_CHANGE',
      subject: `${result.tableLabel} · ${result.orderCode}`,
      changes: [
        {
          field: 'Trạng thái giữ bàn',
          from: 'Đã thanh toán · Khách còn ngồi',
          to: result.tableBecameAvailable ? 'Bàn trống' : 'Đã trả giữ bàn',
          group: 'Trạng thái',
          kind: 'status',
        },
      ],
      extra: {
        orderId: result.orderId,
        orderCode: result.orderCode,
        tableId: result.tableId,
      },
    }),
  });

  return ReleaseTableHoldResponseSchema.parse({
    orderId: result.orderId,
    orderCode: result.orderCode,
    tableId: result.tableId,
    tableLabel: result.tableLabel,
    tableHoldStatus: 'RELEASED',
    promotedOrderId: result.promotedOrderId,
    tableBecameAvailable: result.tableBecameAvailable,
  });
}

export async function undoTableHoldHelper(
  deps: PosRuntimeDeps,
  orderId: number,
  actorId: number,
) {
  const result = await deps.prisma.$transaction(async (tx) => {
    await lockOrders(tx, [orderId]);
    const order = await tx.order.findUnique({
      where: { id: orderId },
      include: { table: { select: { id: true, name: true } } },
    });
    if (!order) throw new NotFoundException({ message: 'Không tìm thấy đơn hàng' });
    if (
      order.orderType !== 'DINE_IN' ||
      order.status !== 'PAID' ||
      order.tableHoldStatus !== 'RELEASED' ||
      !order.tableHoldReleasedAt ||
      order.tableId === null
    ) {
      throw posConflict(
        ErrorCodes.POS_TABLE_HOLD_UNDO_EXPIRED,
        'Không thể hoàn tác giải phóng bàn cho đơn này.',
      );
    }

    const elapsedMs = Date.now() - order.tableHoldReleasedAt.getTime();
    if (elapsedMs > TABLE_HOLD_UNDO_WINDOW_MS) {
      throw posConflict(
        ErrorCodes.POS_TABLE_HOLD_UNDO_EXPIRED,
        'Đã quá 8 giây kể từ lúc giải phóng bàn.',
      );
    }

    await lockTables(tx, [order.tableId]);
    const table = await tx.diningTable.findUnique({
      where: { id: order.tableId },
      select: { id: true, name: true, status: true, activeOrderId: true },
    });
    const conflictingHold = await findHeldPaidOrderForTable(tx, order.tableId, order.id);
    const queuedOrder = await findQueuedOrderForTable(tx, order.tableId);
    if (!table || table.status !== 'AVAILABLE' || table.activeOrderId !== null || conflictingHold || queuedOrder) {
      throw posConflict(
        ErrorCodes.POS_TABLE_HOLD_UNDO_EXPIRED,
        'Bàn đã có khách mới nên không thể hoàn tác giữ bàn.',
      );
    }

    await tx.order.update({
      where: { id: order.id },
      data: {
        tableHoldStatus: 'HOLDING',
        tableHoldReleasedAt: null,
        tableHoldReleasedBy: null,
      },
    });
    await tx.diningTable.update({
      where: { id: table.id },
      data: { status: 'OCCUPIED', activeOrderId: null },
    });

    return {
      orderId: order.id,
      orderCode: order.orderCode,
      tableId: table.id,
      tableLabel: table.name,
      undoneAt: new Date(),
    };
  });

  deps.gateway.emitOrderStatusUpdated(result.orderId, {
    orderId: result.orderId,
    status: 'PAID',
    tableHoldStatus: 'HOLDING',
  });
  deps.gateway.emitTableAvailabilityChanged?.({
    tableId: result.tableId,
    reason: 'HELD_AFTER_PAID',
    availableForNewGuest: false,
    timestamp: result.undoneAt.toISOString(),
  });
  deps.gateway.emitTableGridSync({
    action: 'TABLE_HOLD_UNDONE',
    orderId: result.orderId,
    tableId: result.tableId,
  });

  await deps.auditLogService?.record({
    module: 'POS',
    action: 'Hoàn tác giải phóng bàn giữ',
    detail: `${result.tableLabel} (${result.orderCode})`,
    message: `hoàn tác giải phóng ${result.tableLabel} về trạng thái giữ bàn (${result.orderCode})`,
    actor: actorId,
    metadata: buildAuditMetadata({
      operationType: 'STATE_CHANGE',
      subject: `${result.tableLabel} · ${result.orderCode}`,
      changes: [
        {
          field: 'Trạng thái giữ bàn',
          from: 'Bàn trống',
          to: 'Đã thanh toán · Khách còn ngồi',
          group: 'Trạng thái',
          kind: 'status',
        },
      ],
      extra: {
        orderId: result.orderId,
        orderCode: result.orderCode,
        tableId: result.tableId,
      },
    }),
  });

  return UndoTableHoldResponseSchema.parse({
    orderId: result.orderId,
    orderCode: result.orderCode,
    tableId: result.tableId,
    tableLabel: result.tableLabel,
    tableHoldStatus: 'HOLDING',
  });
}
