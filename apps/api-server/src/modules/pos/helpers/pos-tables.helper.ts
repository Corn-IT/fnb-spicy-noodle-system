import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
  ApproveQrOrderSchema,
  CreateDiningTableSchema,
  PosTableGridResponseSchema,
  QrTokenSchema,
  RotateTableQrResponseSchema,
  RotateTakeawayQrResponseSchema,
  ShortenLegacyQrTokensResponseSchema,
  UpdateDiningTableSchema,
  requiresQrTokenUpgrade,
  maskQrTokenForAudit,
  formatAuditMoney,
  type ApproveQrOrderInput,
  type AuditChangeEntry,
  type CreateDiningTableInput,
  type UpdateDiningTableInput,
} from '@fnb/shared';
import {
  addChange,
  addCreateField,
  addDeleteField,
  buildAuditMetadata,
  formatOrderItemsForAudit,
  toMoneyNumber,
} from '../../../common/audit/audit-change.util';
import { getOrCreateTakeawayQrToken, getTakeawayQrToken, rotateTakeawayQrToken } from '../../../common/security/takeaway-qr.util';
import { generateUniqueTableQrToken } from '../../../common/utils/qr-token.util';
import { formatOrderTakeawayLabel } from '../../../common/utils/takeaway-format.util';
import {
  lockOrders,
  lockTables,
  orderSummary,
  parseRequest,
  posConflict,
  type OrderRow,
  type PosRuntimeDeps,
} from './pos-shared.helper';
import type { Prisma } from '@prisma/client';

async function lockTakeawayQr(tx: Prisma.TransactionClient): Promise<void> {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(20261202, 27)::text`;
}

export async function getTableGridHelper(deps: PosRuntimeDeps, includePushAlertState = false) {
  const [tables, takeaways, takeawayQrToken] = await Promise.all([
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
      where: { orderType: 'TAKEAWAY', status: { in: ['PENDING', 'SERVING'] } },
      orderBy: [{ createdAt: 'asc' }, { takeawayNumber: 'asc' }],
      include: {
        items: { select: { batchNo: true, kitchenStatus: true, itemSource: true, createdAt: true } },
      },
    }),
    getOrCreateTakeawayQrToken(deps.prisma),
  ]);
  return PosTableGridResponseSchema.parse({
    tables: tables.map((table) => {
      const rawQrToken = (table as { qrToken?: unknown }).qrToken;
      const validQrToken = QrTokenSchema.safeParse(rawQrToken).success
        ? (rawQrToken as string)
        : undefined;
      return {
        id: table.id,
        name: table.name,
        ...(validQrToken ? { qrToken: validQrToken } : {}),
        status: table.status,
        activeOrderId: table.activeOrderId,
        activeOrder: table.activeOrder ? orderSummary(table.activeOrder as unknown as OrderRow, table.name, includePushAlertState) : null,
      };
    }),
    takeaways: takeaways.map((order) => orderSummary(order as unknown as OrderRow, null, includePushAlertState)),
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

export async function approveQrOrderHelper(deps: PosRuntimeDeps, id: number, input: ApproveQrOrderInput, cashierId: number) {
  const parsed = parseRequest(ApproveQrOrderSchema, input);
  const order = await deps.prisma.$transaction(async (tx) => {
    await lockOrders(tx, [id]);
    const snapshot = await tx.order.findUnique({ where: { id }, select: { id: true, tableId: true } });
    if (!snapshot) throw new NotFoundException({ message: 'Không tìm thấy đơn hàng QR' });
    if (snapshot.tableId !== null) await lockTables(tx, [snapshot.tableId]);
    const current = await tx.order.findUnique({
      where: { id },
      include: {
        table: { select: { name: true } },
        items: {
          include: { product: { select: { name: true } } },
          orderBy: { id: 'asc' },
        },
      },
    }) as OrderRow | null;
    if (!current) throw new NotFoundException({ message: 'Không tìm thấy đơn hàng QR' });
    if (current.status !== 'PENDING' || current.orderSource !== 'QR_CODE') {
      throw posConflict('POS_ORDER_NOT_ACTIVE', 'Chỉ có thể duyệt đơn QR đang chờ xác nhận');
    }
    const updated = await tx.order.update({
      where: { id },
      data: parsed.approved
        ? { status: 'SERVING', cashierId }
        : { status: 'VOIDED', cashierId, voidReason: parsed.reason },
    });
    if (current.tableId !== null) {
      await tx.diningTable.update({
        where: { id: current.tableId },
        data: parsed.approved
          ? { status: 'OCCUPIED', activeOrderId: id }
          : { status: 'AVAILABLE', activeOrderId: null },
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
    };
  });
  deps.gateway.emitOrderStatusUpdated(id, {
    status: order.order.status,
    message: parsed.approved
      ? 'Quầy đã xác nhận đơn, đang chờ chuyển xuống bếp'
      : 'Đơn hàng đã bị từ chối',
    ...(!parsed.approved && parsed.reason ? { reason: parsed.reason } : {}),
  });
  deps.gateway.emitTableGridSync({ orderId: id, status: order.order.status });
  const changes: AuditChangeEntry[] = [];
  addChange(
    changes,
    'Trạng thái đơn QR',
    'Chờ duyệt QR',
    parsed.approved ? 'Đang phục vụ' : 'Đã huỷ (Từ chối)',
    { group: 'Trạng thái', kind: 'status' },
  );
  if (order.tableId !== null && order.tableLabel) {
    addChange(
      changes,
      'Trạng thái bàn',
      `${order.tableLabel} (Chờ duyệt QR)`,
      `${order.tableLabel} (${parsed.approved ? 'Có khách' : 'Bàn trống'})`,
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
        ...(!parsed.approved && parsed.reason ? { reason: parsed.reason } : {}),
      },
    }),
  });
  return { orderId: id, status: order.order.status };
}
