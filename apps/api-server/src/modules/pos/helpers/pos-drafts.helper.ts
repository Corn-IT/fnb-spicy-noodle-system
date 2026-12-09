import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  CreatePosDraftRequestSchema,
  ErrorCodes,
  PosDraftListResponseSchema,
  PosDraftResponseSchema,
  PosDraftStateSchema,
  SubmitPosDraftRequestSchema,
  SubmitPosDraftResponseSchema,
  UpdatePosDraftRequestSchema,
  formatAuditMoney,
  formatAuditOrderLine,
  type AuditChangeEntry,
  type CreatePosDraftRequest,
  type PosDraftState,
  type SubmitPosDraftRequest,
  type UpdatePosDraftRequest,
} from '@fnb/shared';
import {
  addChange,
  addCreateField,
  addDeleteField,
  buildAuditMetadata,
  diffField,
} from '../../../common/audit/audit-change.util';
import { resolveStoreTakeawayLabelFormat } from '../../../common/utils/takeaway-format.util';
import { allocateTakeawayNumber } from '../takeaway-sequence.helper';
import {
  businessDay,
  createdOrderResponse,
  lockOrderSequence,
  lockTables,
  nextOrderCode,
  parseRequest,
  posConflict,
  resolveOrderItems,
  totalForItems,
  type OrderRow,
  type PosRuntimeDeps,
} from './pos-shared.helper';

function posDraftData(state: PosDraftState): Pick<Prisma.PosDraftUncheckedCreateInput, 'orderType' | 'tableId' | 'items' | 'note'> {
  return {
    orderType: state.orderType,
    tableId: state.tableId,
    items: state.items as Prisma.InputJsonValue,
    note: state.note,
  };
}

export async function releaseDraftsForOccupiedTable(tx: Prisma.TransactionClient, tableId: number) {
  await tx.$executeRaw`
    UPDATE pos_drafts SET order_type = NULL, table_id = NULL,
      revision = revision + 1, updated_at = NOW()
    WHERE table_id = ${tableId} AND submitted_order_id IS NULL
  `;
}

async function availableDraftState(tx: Prisma.TransactionClient, state: PosDraftState): Promise<PosDraftState> {
  if (state.orderType !== 'DINE_IN' || state.tableId === null) return state;
  const table = await tx.diningTable.findUnique({ where: { id: state.tableId }, select: { status: true, activeOrderId: true } });
  return table?.status === 'AVAILABLE' && table.activeOrderId === null
    ? state : { ...state, orderType: null, tableId: null };
}

function posDraftResponse(row: {
  id: string;
  orderType: string | null;
  tableId: number | null;
  items: Prisma.JsonValue;
  note: string | null;
  revision: number;
  createdAt: Date;
  updatedAt: Date;
  table?: { name: string } | null;
}) {
  const state = PosDraftStateSchema.parse({ orderType: row.orderType, tableId: row.tableId, items: row.items, note: row.note });
  return PosDraftResponseSchema.parse({
    ...state,
    id: row.id,
    revision: row.revision,
    tableName: row.table?.name ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });
}

export async function listPosDraftsHelper(deps: PosRuntimeDeps) {
  const rows = await deps.prisma.posDraft.findMany({
    where: { submittedOrderId: null },
    include: { table: { select: { name: true } } },
    orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
  });
  return PosDraftListResponseSchema.parse({ drafts: rows.map((row) => posDraftResponse(row)) });
}

function formatDraftTarget(orderType: string | null, tableName: string | null, tableId: number | null): string {
  if (orderType === 'TAKEAWAY') return 'Mang về';
  if (orderType === 'DINE_IN') return tableName ?? (tableId ? `Bàn #${tableId}` : 'Chưa chọn bàn');
  return 'Chưa gán đích';
}

async function loadDraftProductNames(
  prisma: PosRuntimeDeps['prisma'],
  items: ReadonlyArray<{ productId: number }>,
): Promise<Map<number, string>> {
  const map = new Map<number, string>();
  const ids = [...new Set(items.map((item) => item.productId))];
  if (ids.length === 0 || typeof prisma.product?.findMany !== 'function') return map;
  const products = await prisma.product.findMany({
    where: { id: { in: ids } },
    select: { id: true, name: true },
  });
  if (Array.isArray(products)) {
    for (const p of products) map.set(p.id, p.name);
  }
  return map;
}

function formatDraftItemLines(
  items: PosDraftState['items'],
  nameMap: Map<number, string>,
): string {
  if (!items || items.length === 0) return 'Chưa có món';
  return items
    .map((item) =>
      formatAuditOrderLine({
        name: nameMap.get(item.productId) ?? `Món #${item.productId}`,
        quantity: item.quantity,
        note: item.itemNote ?? null,
        isTakeaway: Boolean(item.isTakeaway),
      }),
    )
    .join('\n');
}

export async function createPosDraftHelper(deps: PosRuntimeDeps, input: CreatePosDraftRequest, userId: number) {
  const state = parseRequest(CreatePosDraftRequestSchema, input);
  const row = await deps.prisma.$transaction(async (tx) => {
    if (state.tableId !== null) await lockTables(tx, [state.tableId]);
    const safeState = await availableDraftState(tx, state);
    return tx.posDraft.create({
      data: { ...posDraftData(safeState), createdBy: userId, updatedBy: userId },
      include: { table: { select: { name: true } } },
    });
  });
  const draft = posDraftResponse(row);
  const nameMap = await loadDraftProductNames(deps.prisma, draft.items);
  const targetLabel = formatDraftTarget(draft.orderType, draft.tableName, draft.tableId);
  const changes: AuditChangeEntry[] = [];
  addCreateField(changes, 'Đối tượng giỏ nháp', targetLabel, { group: 'Thông tin giỏ nháp' });
  addCreateField(changes, `Danh sách món (${draft.items.length} dòng)`, formatDraftItemLines(draft.items, nameMap), {
    group: 'Danh sách món',
    kind: 'list',
    collapsible: draft.items.length > 5,
  });
  if (draft.note) {
    addCreateField(changes, 'Ghi chú', draft.note, { group: 'Thông tin giỏ nháp' });
  }
  await deps.auditLogService?.record({
    module: 'POS',
    action: 'Lưu giỏ nháp',
    detail: draft.id,
    message: 'lưu giỏ bán hàng nháp',
    actor: userId,
    metadata: buildAuditMetadata({
      operationType: 'CREATE',
      subject: `Giỏ nháp (${targetLabel})`,
      changes,
      extra: { draftId: draft.id, revision: draft.revision, itemCount: draft.items.length },
    }),
  });
  deps.gateway.emitPosDraftsUpdated({ draftId: draft.id, action: 'SAVED', revision: draft.revision, updatedAt: draft.updatedAt });
  return draft;
}

export async function updatePosDraftHelper(deps: PosRuntimeDeps, id: string, input: UpdatePosDraftRequest, userId: number) {
  const parsed = parseRequest(UpdatePosDraftRequestSchema, input);
  const state = PosDraftStateSchema.parse({
    orderType: parsed.orderType,
    tableId: parsed.tableId,
    items: parsed.items,
    note: parsed.note,
  });
  const result = await deps.prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM pos_drafts WHERE id = ${id} FOR UPDATE`;
    const current = await tx.posDraft.findUnique({ where: { id } });
    if (!current) throw new NotFoundException({ message: 'Không tìm thấy giỏ nháp' });
    if (current.submittedOrderId !== null) {
      throw posConflict(ErrorCodes.POS_DRAFT_ALREADY_SUBMITTED, 'Giỏ nháp này đã được tạo thành đơn');
    }
    if (current.revision !== parsed.expectedRevision) {
      throw posConflict(ErrorCodes.POS_DRAFT_CONCURRENT_MODIFICATION, 'Giỏ nháp đã được cập nhật ở thiết bị khác; hãy tải lại trước khi lưu');
    }
    const safeState = await availableDraftState(tx, state);
    const updated = await tx.posDraft.update({
      where: { id },
      data: { ...posDraftData(safeState), revision: { increment: 1 }, updatedBy: userId },
      include: { table: { select: { name: true } } },
    });
    return {
      previousState: PosDraftStateSchema.parse({
        orderType: current.orderType,
        tableId: current.tableId,
        items: current.items,
        note: current.note,
      }),
      updated,
    };
  });
  const draft = posDraftResponse(result.updated);
  const nameMap = await loadDraftProductNames(deps.prisma, [...result.previousState.items, ...draft.items]);
  const prevTarget = formatDraftTarget(result.previousState.orderType, null, result.previousState.tableId);
  const nextTarget = formatDraftTarget(draft.orderType, draft.tableName, draft.tableId);
  const changes: AuditChangeEntry[] = [];
  diffField(changes, 'Đối tượng giỏ nháp', prevTarget, nextTarget, { group: 'Thông tin giỏ nháp' });
  diffField(
    changes,
    'Danh sách món',
    formatDraftItemLines(result.previousState.items, nameMap),
    formatDraftItemLines(draft.items, nameMap),
    { group: 'Danh sách món', kind: 'list', collapsible: draft.items.length > 5 || result.previousState.items.length > 5 },
  );
  diffField(changes, 'Ghi chú', result.previousState.note ?? 'Trống', draft.note ?? 'Trống', { group: 'Thông tin giỏ nháp' });
  await deps.auditLogService?.record({
    module: 'POS',
    action: 'Cập nhật giỏ nháp',
    detail: draft.id,
    message: 'cập nhật giỏ bán hàng nháp',
    actor: userId,
    metadata: buildAuditMetadata({
      operationType: 'UPDATE',
      subject: `Giỏ nháp (${nextTarget})`,
      changes,
      extra: { draftId: draft.id, revision: draft.revision, itemCount: draft.items.length },
    }),
  });
  deps.gateway.emitPosDraftsUpdated({ draftId: draft.id, action: 'SAVED', revision: draft.revision, updatedAt: draft.updatedAt });
  return draft;
}

export async function deletePosDraftHelper(deps: PosRuntimeDeps, id: string, expectedRevision: number, userId: number) {
  const deletedAt = new Date().toISOString();
  const prevDraft = await deps.prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM pos_drafts WHERE id = ${id} FOR UPDATE`;
    const current = await tx.posDraft.findUnique({ where: { id } });
    if (!current) throw new NotFoundException({ message: 'Không tìm thấy giỏ nháp' });
    if (current.submittedOrderId !== null) {
      throw posConflict(ErrorCodes.POS_DRAFT_ALREADY_SUBMITTED, 'Không thể xoá giỏ nháp đã tạo thành đơn');
    }
    if (current.revision !== expectedRevision) {
      throw posConflict(ErrorCodes.POS_DRAFT_CONCURRENT_MODIFICATION, 'Giỏ nháp đã được cập nhật ở thiết bị khác; hãy tải lại trước khi xoá');
    }
    await tx.posDraft.delete({ where: { id } });
    return PosDraftStateSchema.parse({
      orderType: current.orderType,
      tableId: current.tableId,
      items: current.items,
      note: current.note,
    });
  });
  const nameMap = await loadDraftProductNames(deps.prisma, prevDraft.items);
  const prevTarget = formatDraftTarget(prevDraft.orderType, null, prevDraft.tableId);
  const changes: AuditChangeEntry[] = [];
  addDeleteField(changes, 'Đối tượng giỏ nháp', prevTarget, { group: 'Thông tin giỏ nháp' });
  addDeleteField(changes, `Danh sách món (${prevDraft.items.length} dòng)`, formatDraftItemLines(prevDraft.items, nameMap), {
    group: 'Danh sách món',
    kind: 'list',
    collapsible: prevDraft.items.length > 5,
  });
  if (prevDraft.note) {
    addDeleteField(changes, 'Ghi chú', prevDraft.note, { group: 'Thông tin giỏ nháp' });
  }
  await deps.auditLogService?.record({
    module: 'POS',
    action: 'Xoá giỏ nháp',
    detail: id,
    message: 'xoá giỏ bán hàng nháp',
    actor: userId,
    metadata: buildAuditMetadata({
      operationType: 'DELETE',
      subject: `Giỏ nháp (${prevTarget})`,
      changes,
      extra: { draftId: id },
    }),
  });
  deps.gateway.emitPosDraftsUpdated({ draftId: id, action: 'DELETED', updatedAt: deletedAt });
  return { id, deleted: true as const };
}

export async function submitPosDraftHelper(deps: PosRuntimeDeps, id: string, input: SubmitPosDraftRequest, cashierId: number) {
  const parsed = parseRequest(SubmitPosDraftRequestSchema, input);
  const result = await deps.prisma.$transaction(async (tx) => {
    const target = await tx.posDraft.findUnique({ where: { id }, select: { tableId: true } });
    if (target?.tableId !== null && target?.tableId !== undefined) await lockTables(tx, [target.tableId]);
    await tx.$queryRaw`SELECT id FROM pos_drafts WHERE id = ${id} FOR UPDATE`;
    const draft = await tx.posDraft.findUnique({ where: { id } });
    if (!draft) throw new NotFoundException({ message: 'Không tìm thấy giỏ nháp' });
    if (draft.submittedOrderId !== null) {
      if (draft.submitIdempotencyKey !== parsed.idempotencyKey) {
        throw posConflict(ErrorCodes.POS_DRAFT_ALREADY_SUBMITTED, 'Giỏ nháp đã được gửi bằng một yêu cầu khác');
      }
      const existing = await tx.order.findUnique({
        where: { id: draft.submittedOrderId },
        include: { table: { select: { name: true } } },
      }) as OrderRow | null;
      if (!existing) throw new NotFoundException({ message: 'Không tìm thấy đơn đã tạo từ giỏ nháp' });
      return { order: createdOrderResponse(existing, existing.table?.name ?? null), replay: true, draftUpdatedAt: draft.updatedAt };
    }
    if (draft.revision !== parsed.expectedRevision) {
      throw posConflict(ErrorCodes.POS_DRAFT_CONCURRENT_MODIFICATION, 'Giỏ nháp đã được cập nhật ở thiết bị khác; hãy tải lại trước khi gửi');
    }
    if (draft.tableId !== target?.tableId) {
      throw posConflict(ErrorCodes.POS_DRAFT_CONCURRENT_MODIFICATION, 'Bàn của giỏ nháp đã thay đổi; hãy tải lại');
    }

    const state = PosDraftStateSchema.parse({
      orderType: draft.orderType,
      tableId: draft.tableId,
      items: draft.items,
      note: draft.note,
    });
    if (state.items.length === 0) throw new BadRequestException({ message: 'Giỏ nháp chưa có món' });
    if (state.orderType === null) throw new BadRequestException({ message: 'Hãy chọn bàn hoặc Mang về trước khi gửi giỏ nháp' });
    if (state.orderType === 'DINE_IN' && state.tableId === null) {
      throw new BadRequestException({ message: 'Hãy gán bàn trước khi gửi giỏ nháp' });
    }

    let table: { id: number; name: string; status: string; activeOrderId: number | null } | null = null;
    if (state.orderType === 'DINE_IN') {
      table = await tx.diningTable.findUnique({ where: { id: state.tableId! } });
      if (!table || table.status !== 'AVAILABLE' || table.activeOrderId !== null) {
        throw posConflict(ErrorCodes.POS_TABLE_NOT_AVAILABLE, 'Bàn đã có khách hoặc không còn trống; giỏ nháp vẫn được giữ lại');
      }
    }

    const now = new Date();
    const day = businessDay(now);
    await lockOrderSequence(tx, day.key);
    const orderCode = await nextOrderCode(tx, day);
    const takeawayNumber = state.orderType === 'TAKEAWAY' ? await allocateTakeawayNumber(tx, now) : null;
    const takeawayLabelFormat = state.orderType === 'TAKEAWAY'
      ? await resolveStoreTakeawayLabelFormat(tx)
      : null;
    const productNameMap = new Map<number, string>();
    const items = await resolveOrderItems(tx, state.items, { productNameMap });
    const totalAmount = totalForItems(items);
    const order = await tx.order.create({
      data: {
        orderCode,
        orderType: state.orderType,
        orderSource: 'POS_COUNTER',
        tableId: state.orderType === 'DINE_IN' ? state.tableId : null,
        takeawayNumber,
        takeawayLabelFormat,
        tableSeatState: state.orderType === 'DINE_IN' ? 'SEATED' : 'NONE',
        tableReleasedAt: null,
        status: 'SERVING',
        cashierId,
        note: state.note ?? undefined,
        subtotalAmount: totalAmount,
        discountAmount: new Prisma.Decimal(0),
        totalAmount,
        createdAt: now,
        items: { create: items.map((item) => ({ ...item, batchNo: 1 })) },
      },
    });
    if (table) {
      await tx.diningTable.update({ where: { id: table.id }, data: { status: 'OCCUPIED', activeOrderId: order.id } });
    }
    await tx.posDraft.update({
      where: { id },
      data: { submittedOrderId: order.id, submitIdempotencyKey: parsed.idempotencyKey, submittedAt: now },
    });
    if (table) await releaseDraftsForOccupiedTable(tx, table.id);
    const response = createdOrderResponse(order as OrderRow, table?.name ?? null);
    const targetDesc = response.tableLabel ?? 'Mang về';
    const submitChanges: AuditChangeEntry[] = [];
    addChange(submitChanges, 'Trạng thái giỏ nháp', 'Giỏ nháp tạm', `Đã tạo đơn ${response.orderCode}`, {
      group: 'Thông tin đơn',
      kind: 'status',
    });
    addChange(submitChanges, 'Vị trí phục vụ', targetDesc, `${targetDesc} (Đang phục vụ)`, {
      group: 'Thông tin đơn',
      kind: 'status',
    });
    addCreateField(
      submitChanges,
      `Danh sách món (${items.length} dòng)`,
      items
        .map((item) =>
          formatAuditOrderLine({
            name: productNameMap.get(item.productId) ?? `Món #${item.productId}`,
            quantity: item.quantity,
            unitPrice: item.unitPrice.toNumber(),
            note: item.itemNote,
            isTakeaway: item.isTakeaway,
          }),
        )
        .join('\n'),
      { group: 'Danh sách món', kind: 'list', collapsible: items.length > 5 },
    );
    addChange(submitChanges, 'Tổng tạm tính', '0đ', formatAuditMoney(response.totalAmount), {
      group: 'Tiền & Thanh toán',
      kind: 'money',
    });
    await deps.auditLogService?.record({
      module: 'POS',
      action: 'Tạo đơn từ giỏ nháp',
      detail: `${response.orderCode} (${targetDesc})`,
      message: 'tạo đơn từ giỏ bán hàng nháp',
      actor: cashierId,
      metadata: buildAuditMetadata({
        operationType: 'STATE_CHANGE',
        subject: `${response.orderCode} · ${targetDesc}`,
        changes: submitChanges,
        extra: { draftId: id, orderId: response.orderId, orderCode: response.orderCode, tableLabel: response.tableLabel },
      }),
      tx,
    });
    return { order: response, replay: false, draftUpdatedAt: now };
  });

  if (!result.replay) {
    const order = result.order;
    deps.gateway.emitTableGridSync({ orderId: order.orderId, tableId: order.tableId, status: order.status });
    deps.gateway.emitPosDraftsUpdated({ draftId: id, action: 'SUBMITTED', updatedAt: result.draftUpdatedAt.toISOString() });
  }
  return SubmitPosDraftResponseSchema.parse({ draftId: id, order: result.order, idempotentReplay: result.replay });
}
