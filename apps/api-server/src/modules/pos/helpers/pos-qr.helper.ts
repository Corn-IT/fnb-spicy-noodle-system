import {
  mayAccessOrderFromTableQr,
  signTableGuestSessionToken,
  verifyTableGuestSessionToken,
} from '../../../common/security/table-qr-session.util';
import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  CreateQrOrderSchema,
  ErrorCodes,
  QrOrderResponseSchema,
  QrTokenSchema,
  buildCanonicalModifierKey,
  normalizeQrToken,
  type CreateQrOrderInput,
  type PublicMenuRedirect,
  type QrNoteGuardSettings,
  type QrOrderResponse,
} from '@fnb/shared';
import { toMoneyNumber } from '../../../common/audit/audit-change.util';
import {
  resolveStoreQrRuntimeConfig,
  type StoreQrRuntimeConfig,
} from '../../../common/utils/qr-note-guard-config.util';
import {
  formatTakeawayCustomerNote,
  getOrCreateTakeawayQrToken,
  isTakeawayQrToken,
  signTakeawayGuestSessionToken,
  verifyTakeawayGuestSessionToken,
} from '../../../common/security/takeaway-qr.util';
import {
  formatOrderTakeawayLabel,
  normalizeTakeawayLabelFormat,
  resolveStoreTakeawayLabelFormat,
} from '../../../common/utils/takeaway-format.util';
import { allocateTakeawayNumber } from '../takeaway-sequence.helper';
import { releaseDraftsForOccupiedTable } from './pos-drafts.helper';
import {
  RetryQrOrderWithActiveSession,
  RetryWithLockedOrders,
  appendOrderItems,
  businessDay,
  findHeldPaidOrderForTable,
  findQueuedOrderForTable,
  lockOrderSequence,
  lockOrders,
  lockTables,
  nextOrderCode,
  parseRequest,
  posConflict,
  resolveOrderItems,
  totalForItems,
  type OrderRow,
  type PosRuntimeDeps,
} from './pos-shared.helper';

function buildSubmissionItemsSignature(
  items: ReadonlyArray<{
    productId: number;
    quantity: number;
    modifiersSnapshot: unknown;
    itemNote?: string | null;
    isTakeaway?: boolean;
  }>,
): string {
  return items
    .map((item) =>
      JSON.stringify([
        item.productId,
        item.quantity,
        buildCanonicalModifierKey(item.modifiersSnapshot),
        (item.itemNote ?? '').trim(),
        Boolean(item.isTakeaway),
      ]),
    )
    .sort()
    .join('|');
}

type SubmissionMatchRow = {
  id: number;
  orderId: number;
  productId: number;
  quantity: number;
  modifiersSnapshot: unknown;
  itemNote: string | null;
  batchNo: number;
  isTakeaway?: boolean;
  order?: {
    id: number;
    orderCode: string;
    orderType: string;
    tableId: number | null;
    takeawayNumber: number | null;
    takeawayLabelFormat?: string | null;
    status: string;
    note?: string | null;
    totalAmount: Prisma.Decimal | number | string;
  } | null;
};

async function findOrderItemsByClientSubmissionId(
  tx: Prisma.TransactionClient,
  clientSubmissionId?: string,
): Promise<SubmissionMatchRow[]> {
  if (!clientSubmissionId || typeof tx.orderItem?.findMany !== 'function') {
    return [];
  }
  const rows = await tx.orderItem.findMany({
    where: { clientSubmissionId },
    include: {
      order: {
        select: {
          id: true,
          orderCode: true,
          orderType: true,
          tableId: true,
          takeawayNumber: true,
          takeawayLabelFormat: true,
          status: true,
          note: true,
          totalAmount: true,
        },
      },
    },
    orderBy: { id: 'asc' },
  });
  return Array.isArray(rows) ? (rows as unknown as SubmissionMatchRow[]) : [];
}

function throwQrRedirectConflict(redirect: PublicMenuRedirect): never {
  throw new ConflictException({
    code: ErrorCodes.QR_SESSION_REDIRECTED,
    message: `Đơn hàng của bạn vừa được chuyển sang ${redirect.targetTableLabel}. Vui lòng bấm Gửi lại để xác nhận.`,
    details: { redirect },
  });
}

async function createDineInQrOrderTx(
  tx: Prisma.TransactionClient,
  parsed: CreateQrOrderInput,
  table: { id: number; name: string },
  tableRevision: number,
  seatState: 'SEATED' | 'QUEUED',
  noteGuardConfig: QrNoteGuardSettings,
) {
  const now = new Date();
  const day = businessDay(now);
  await lockOrderSequence(tx, day.key);
  const orderCode = await nextOrderCode(tx, day);
  const items = await resolveOrderItems(tx, parsed.items, {
    enforceQrNoteGuard: noteGuardConfig,
    orderLevelNote: parsed.note,
  });
  const totalAmount = totalForItems(items);
  const order = await tx.order.create({
    data: {
      orderCode,
      orderType: 'DINE_IN',
      orderSource: 'QR_CODE',
      tableId: table.id,
      takeawayNumber: null,
      tableSeatState: seatState,
      tableReleasedAt: null,
      status: 'PENDING',
      note: parsed.note,
      subtotalAmount: totalAmount,
      discountAmount: new Prisma.Decimal(0),
      totalAmount,
      createdAt: now,
      items: {
        create: items.map((item) => ({
          ...item,
          batchNo: 1,
          itemSource: 'QR_CODE',
          ...(parsed.clientSubmissionId ? { clientSubmissionId: parsed.clientSubmissionId } : {}),
        })),
      },
    },
  });
  if (seatState === 'SEATED') {
    await tx.diningTable.update({ where: { id: table.id }, data: { status: 'PENDING', activeOrderId: order.id } });
    await releaseDraftsForOccupiedTable(tx, table.id);
  }
  const guestSessionToken = signTableGuestSessionToken(order.id, table.id, tableRevision);
  const response = QrOrderResponseSchema.parse({
    orderId: order.id,
    activeOrderId: order.id,
    orderCode,
    guestSessionToken,
    currentTableLabel: table.name,
    status: 'PENDING',
    batchNo: 1,
    totalAmount: totalAmount.toNumber(),
  });
  return {
    kind: 'new' as const,
    seatState,
    response,
    payload: {
      ...response,
      tableId: table.id,
      tableLabel: table.name,
      pendingQrSince: now.toISOString(),
      tableSeatState: seatState,
    },
  };
}

async function checkTakeawaySubmissionReplay(
  tx: Prisma.TransactionClient,
  parsed: CreateQrOrderInput,
  noteGuardConfig?: QrNoteGuardSettings,
): Promise<{ kind: 'replay'; response: ReturnType<typeof QrOrderResponseSchema.parse>; payload: null } | null> {
  const existingTakeawaySubmission = await findOrderItemsByClientSubmissionId(tx, parsed.clientSubmissionId);
  if (existingTakeawaySubmission.length === 0) {
    return null;
  }
  const existingOrder = existingTakeawaySubmission[0]?.order;
  if (!existingOrder || existingOrder.orderType !== 'TAKEAWAY') {
    throw posConflict(
      ErrorCodes.QR_SUBMISSION_CONFLICT,
      'Yêu cầu gửi món bị trùng mã nhưng khác loại đơn hoặc khác bàn.',
    );
  }
  if (parsed.activeOrderId !== undefined && parsed.activeOrderId !== existingOrder.id) {
    throw posConflict(
      ErrorCodes.QR_SUBMISSION_CONFLICT,
      'Yêu cầu gửi món bị trùng mã nhưng không khớp đơn hàng hiện tại.',
    );
  }
  const incomingResolved = await resolveOrderItems(tx, parsed.items, {
    enforceQrNoteGuard: noteGuardConfig,
    orderLevelNote: parsed.note,
  });
  const incomingSig = buildSubmissionItemsSignature(incomingResolved);
  const existingSig = buildSubmissionItemsSignature(existingTakeawaySubmission);
  const batchNo = existingTakeawaySubmission[0]!.batchNo;
  const expectedNote =
    batchNo === 1
      ? formatTakeawayCustomerNote({
          customerName: parsed.customerName,
          customerPhone: parsed.customerPhone,
          note: parsed.note,
        }) ?? null
      : null;
  const noteMatches = batchNo !== 1 || (existingOrder.note ?? null) === expectedNote;
  if (incomingSig !== existingSig || !noteMatches) {
    throw posConflict(
      ErrorCodes.QR_SUBMISSION_CONFLICT,
      'Yêu cầu gửi món bị trùng mã nhưng khác nội dung giỏ hàng. Vui lòng kiểm tra lại giỏ và thử lại.',
    );
  }
  const takeawayFormat = normalizeTakeawayLabelFormat(existingOrder.takeawayLabelFormat) ?? 'NUMBER';
  const takeawayLabel = formatOrderTakeawayLabel(existingOrder.takeawayNumber, takeawayFormat);
  const isOrderStillOpen = ['PENDING', 'SERVING'].includes(existingOrder.status);
  return {
    kind: 'replay',
    response: QrOrderResponseSchema.parse({
      orderId: existingOrder.id,
      activeOrderId: existingOrder.id,
      orderCode: existingOrder.orderCode,
      orderType: 'TAKEAWAY',
      takeawayNumber: existingOrder.takeawayNumber,
      takeawayLabelFormat: takeawayFormat,
      ...(isOrderStillOpen
        ? { guestSessionToken: signTakeawayGuestSessionToken(existingOrder.id, existingOrder.orderCode) }
        : {}),
      currentTableLabel: takeawayLabel,
      status: existingOrder.status,
      batchNo,
      totalAmount: toMoneyNumber(existingOrder.totalAmount),
      idempotentReplay: true,
    }),
    payload: null,
  };
}

export async function createTakeawayQrOrderTx(
  tx: Prisma.TransactionClient,
  parsed: CreateQrOrderInput,
  extraLockOrderIds: number[] = [],
  noteGuardConfig?: QrNoteGuardSettings,
): Promise<{ kind: 'new' | 'addon' | 'replay'; response: ReturnType<typeof QrOrderResponseSchema.parse>; payload: unknown }> {
  if (parsed.activeOrderId !== undefined) {
    const sourceBeforeLock = await tx.order.findUnique({
      where: { id: parsed.activeOrderId },
      select: { id: true, mergedIntoOrderId: true },
    });
    if (!sourceBeforeLock) {
      throw new NotFoundException({ message: 'Không tìm thấy phiên đơn hàng Mang về' });
    }
    const lockIds = [...new Set([
      parsed.activeOrderId,
      sourceBeforeLock.mergedIntoOrderId,
      ...extraLockOrderIds,
    ].filter((id): id is number => typeof id === 'number'))];
    await lockOrders(tx, lockIds);

    const replay = await checkTakeawaySubmissionReplay(tx, parsed, noteGuardConfig);
    if (replay) return replay;

    const source = await tx.order.findUnique({
      where: { id: parsed.activeOrderId },
      include: { table: { select: { id: true, name: true, qrToken: true, qrRevision: true } } },
    }) as (OrderRow & { table?: { id: number; name: string; qrToken?: string; qrRevision?: number } | null }) | null;
    if (!source) {
      throw new NotFoundException({ message: 'Không tìm thấy phiên đơn hàng Mang về' });
    }
    if (!verifyTakeawayGuestSessionToken(parsed.guestSessionToken, source.id, source.orderCode)) {
      throw new ForbiddenException({ message: 'Phiên đơn mang về không hợp lệ' });
    }

    let target = source;
    const visited = new Set<number>([source.id]);
    while (target.status === 'MERGED' && typeof target.mergedIntoOrderId === 'number' && visited.size < 32) {
      if (!lockIds.includes(target.mergedIntoOrderId)) {
        throw new RetryQrOrderWithActiveSession(source.id, [...extraLockOrderIds, target.mergedIntoOrderId]);
      }
      if (visited.has(target.mergedIntoOrderId)) {
        throw posConflict('POS_ORDER_NOT_ACTIVE', 'Đơn hàng không còn mở để gọi thêm món');
      }
      visited.add(target.mergedIntoOrderId);
      const nextTarget = await tx.order.findUnique({
        where: { id: target.mergedIntoOrderId },
        include: { table: { select: { id: true, name: true, qrToken: true, qrRevision: true } } },
      }) as (OrderRow & { table?: { id: number; name: string; qrToken?: string; qrRevision?: number } | null }) | null;
      if (!nextTarget) {
        throw posConflict('POS_ORDER_NOT_ACTIVE', 'Đơn hàng không còn mở để gọi thêm món');
      }
      target = nextTarget;
    }

    if (!['PENDING', 'SERVING'].includes(target.status)) {
      if (target.status === 'PAID') {
        throw posConflict('POS_ORDER_NOT_ACTIVE', 'Đơn hàng đã thanh toán, vui lòng bấm Gọi đơn mới nếu muốn đặt thêm');
      }
      throw posConflict('POS_ORDER_NOT_ACTIVE', 'Đơn hàng không còn mở để gọi thêm món');
    }
    if (target.orderType === 'DINE_IN' && target.table?.qrToken && QrTokenSchema.safeParse(target.table.qrToken).success) {
      throwQrRedirectConflict({
        targetQrToken: target.table.qrToken,
        targetOrderMode: 'DINE_IN',
        targetOrderId: target.id,
        targetTableLabel: target.table.name,
        guestSessionToken: signTableGuestSessionToken(
          target.id,
          target.table.id,
          target.table.qrRevision ?? 1,
        ),
      });
    }
    if (target.orderType !== 'TAKEAWAY') {
      throw posConflict('POS_ORDER_NOT_ACTIVE', 'Đơn hàng không còn mở để gọi thêm món');
    }

    const takeawayFormat = normalizeTakeawayLabelFormat(target.takeawayLabelFormat) ?? 'NUMBER';
    const takeawayLabel = formatOrderTakeawayLabel(target.takeawayNumber, takeawayFormat);
    const addon = await appendOrderItems(tx, target, parsed.items, {
      enforceQrNoteGuard: noteGuardConfig,
      clientSubmissionId: parsed.clientSubmissionId,
    });
    const guestSessionToken = signTakeawayGuestSessionToken(target.id, target.orderCode);
    const response = QrOrderResponseSchema.parse({
      orderId: target.id,
      activeOrderId: target.id,
      orderCode: target.orderCode,
      orderType: 'TAKEAWAY',
      takeawayNumber: target.takeawayNumber,
      takeawayLabelFormat: takeawayFormat,
      guestSessionToken,
      currentTableLabel: takeawayLabel,
      status: target.status,
      batchNo: addon.batchNo,
      totalAmount: addon.totalAmount,
    });
    return {
      kind: 'addon',
      response,
      payload: {
        orderId: target.id,
        tableId: null,
        tableLabel: takeawayLabel,
        batchNo: addon.batchNo,
        totalAmount: addon.totalAmount,
      },
    };
  }

  const now = new Date();
  const day = businessDay(now);
  await lockOrderSequence(tx, day.key);
  const newTakeawayReplay = await checkTakeawaySubmissionReplay(tx, parsed, noteGuardConfig);
  if (newTakeawayReplay) return newTakeawayReplay;
  const orderCode = await nextOrderCode(tx, day);
  const takeawayNumber = await allocateTakeawayNumber(tx, now);
  const takeawayLabelFormat = await resolveStoreTakeawayLabelFormat(tx);
  const items = await resolveOrderItems(tx, parsed.items, {
    enforceQrNoteGuard: noteGuardConfig,
    orderLevelNote: parsed.note,
  });
  const totalAmount = totalForItems(items);
  const formattedNote = formatTakeawayCustomerNote({
    customerName: parsed.customerName,
    customerPhone: parsed.customerPhone,
    note: parsed.note,
  });
  const order = await tx.order.create({
    data: {
      orderCode,
      orderType: 'TAKEAWAY',
      orderSource: 'QR_CODE',
      tableId: null,
      takeawayNumber,
      takeawayLabelFormat,
      tableSeatState: 'NONE',
      tableReleasedAt: null,
      status: 'PENDING',
      note: formattedNote,
      subtotalAmount: totalAmount,
      discountAmount: new Prisma.Decimal(0),
      totalAmount,
      createdAt: now,
      items: {
        create: items.map((item) => ({
          ...item,
          batchNo: 1,
          itemSource: 'QR_CODE',
          ...(parsed.clientSubmissionId ? { clientSubmissionId: parsed.clientSubmissionId } : {}),
        })),
      },
    },
  });
  const takeawayLabel = formatOrderTakeawayLabel(takeawayNumber, takeawayLabelFormat);
  const guestSessionToken = signTakeawayGuestSessionToken(order.id, orderCode);
  const response = QrOrderResponseSchema.parse({
    orderId: order.id,
    activeOrderId: order.id,
    orderCode,
    orderType: 'TAKEAWAY',
    takeawayNumber,
    takeawayLabelFormat,
    guestSessionToken,
    currentTableLabel: takeawayLabel,
    status: 'PENDING',
    batchNo: 1,
    totalAmount: totalAmount.toNumber(),
  });
  return {
    kind: 'new',
    response,
    payload: {
      orderId: order.id,
      activeOrderId: order.id,
      orderCode,
      orderType: 'TAKEAWAY',
      takeawayNumber,
      currentTableLabel: takeawayLabel,
      status: 'PENDING',
      batchNo: 1,
      totalAmount: totalAmount.toNumber(),
      tableId: null,
      tableLabel: takeawayLabel,
      pendingQrSince: now.toISOString(),
    },
  };
}

async function checkDineInSubmissionReplay(
  tx: Prisma.TransactionClient,
  parsed: CreateQrOrderInput,
  currentTable: { id: number; name: string },
  tableRevision: number,
  lockedOrderIds: ReadonlyArray<number>,
  noteGuardConfig: QrNoteGuardSettings,
): Promise<{ kind: 'replay'; response: ReturnType<typeof QrOrderResponseSchema.parse>; payload: null } | null> {
  const existingRows = await findOrderItemsByClientSubmissionId(tx, parsed.clientSubmissionId);
  if (existingRows.length === 0) {
    return null;
  }
  const existingOrder = existingRows[0]?.order;
  if (!existingOrder || existingOrder.orderType !== 'DINE_IN' || existingOrder.tableId !== currentTable.id) {
    throw posConflict(
      ErrorCodes.QR_SUBMISSION_CONFLICT,
      'Yêu cầu gửi món bị trùng mã nhưng khác bàn hoặc khác loại đơn.',
    );
  }
  if (!lockedOrderIds.includes(existingOrder.id)) {
    throw new RetryWithLockedOrders([existingOrder.id]);
  }
  const effectiveItems = parsed.isTakeawayBatch
    ? parsed.items.map((item) => ({ ...item, isTakeaway: true }))
    : parsed.items;
  const incomingResolved = await resolveOrderItems(tx, effectiveItems, {
    enforceQrNoteGuard: noteGuardConfig,
    orderLevelNote: parsed.note,
  });
  const incomingSig = buildSubmissionItemsSignature(incomingResolved);
  const existingSig = buildSubmissionItemsSignature(existingRows);
  const batchNo = existingRows[0]!.batchNo;
  const noteMatches = batchNo !== 1 || (existingOrder.note ?? null) === (parsed.note ?? null);
  if (incomingSig !== existingSig || !noteMatches) {
    throw posConflict(
      ErrorCodes.QR_SUBMISSION_CONFLICT,
      'Yêu cầu gửi món bị trùng mã nhưng khác nội dung giỏ hàng. Vui lòng kiểm tra lại giỏ và thử lại.',
    );
  }
  const isOrderStillOpen = ['PENDING', 'SERVING'].includes(existingOrder.status);
  return {
    kind: 'replay',
    response: QrOrderResponseSchema.parse({
      orderId: existingOrder.id,
      activeOrderId: existingOrder.id,
      orderCode: existingOrder.orderCode,
      ...(isOrderStillOpen
        ? { guestSessionToken: signTableGuestSessionToken(existingOrder.id, currentTable.id, tableRevision) }
        : {}),
      currentTableLabel: currentTable.name,
      status: existingOrder.status,
      batchNo,
      totalAmount: toMoneyNumber(existingOrder.totalAmount),
      idempotentReplay: true,
    }),
    payload: null,
  };
}

export async function createQrOrderHelper(
  deps: PosRuntimeDeps,
  input: CreateQrOrderInput,
  attempt = 0,
  extraLockOrderIds: number[] = [],
  preloadedRuntimeConfig?: StoreQrRuntimeConfig,
): Promise<QrOrderResponse> {
  const parsed = parseRequest(CreateQrOrderSchema, input);
  const normalizedQrToken = normalizeQrToken(parsed.qrToken);
  const runtimeConfig =
    preloadedRuntimeConfig ?? (await resolveStoreQrRuntimeConfig(deps.prisma));
  const noteGuardConfig = runtimeConfig.noteGuard;
  let result: {
    kind: 'new' | 'addon' | 'replay';
    seatState?: 'SEATED' | 'QUEUED' | 'NONE';
    response: ReturnType<typeof QrOrderResponseSchema.parse>;
    payload: unknown;
  };
  try {
    result = await deps.prisma.$transaction(async (tx) => {
      const qrTable = await tx.diningTable.findUnique({ where: { qrToken: normalizedQrToken } });
      if (!qrTable) {
        const isTakeaway = await isTakeawayQrToken(tx, normalizedQrToken);
        if (!isTakeaway) {
          throw new NotFoundException({ message: 'Mã QR bàn không hợp lệ' });
        }
        return createTakeawayQrOrderTx(
          tx,
          { ...parsed, qrToken: normalizedQrToken },
          extraLockOrderIds,
          noteGuardConfig,
        );
      }

      if (parsed.activeOrderId !== undefined) {
        const existingOrderId = parsed.activeOrderId;
        const sourceBeforeLock = await tx.order.findUnique({
          where: { id: existingOrderId },
          select: { id: true, mergedIntoOrderId: true },
        });
        if (!sourceBeforeLock) throw new NotFoundException({ message: 'Không tìm thấy phiên đơn hàng QR' });
        const lockIds = [...new Set([
          existingOrderId,
          sourceBeforeLock.mergedIntoOrderId,
          qrTable.activeOrderId,
          ...extraLockOrderIds,
        ].filter((id): id is number => typeof id === 'number'))];
        await lockOrders(tx, lockIds);
        await lockTables(tx, [qrTable.id]);
        const currentTable = await tx.diningTable.findUnique({ where: { id: qrTable.id } });
        if (!currentTable || currentTable.qrToken !== normalizedQrToken) {
          throw new NotFoundException({ message: 'Mã QR bàn không còn hợp lệ' });
        }

        const source = await tx.order.findUnique({
          where: { id: existingOrderId },
          include: { table: { select: { id: true, name: true, qrToken: true, qrRevision: true } } },
        }) as (OrderRow & { table?: { id: number; name: string; qrToken?: string; qrRevision?: number } | null }) | null;
        if (!source) throw new NotFoundException({ message: 'Không tìm thấy phiên đơn hàng QR' });
        const currentTableIdentity = { ...currentTable, qrRevision: currentTable.qrRevision ?? 1 };
        if (!mayAccessOrderFromTableQr(source, currentTableIdentity)) {
          throw new ForbiddenException({ message: 'Phiên đơn hàng không thuộc bàn của mã QR này' });
        }

        const activeSubmissionReplay = await checkDineInSubmissionReplay(
          tx,
          parsed,
          currentTable,
          currentTableIdentity.qrRevision,
          lockIds,
          noteGuardConfig,
        );
        if (activeSubmissionReplay) {
          return activeSubmissionReplay;
        }

        let target = source;
        const visited = new Set<number>([source.id]);
        while (target.status === 'MERGED' && typeof target.mergedIntoOrderId === 'number' && visited.size < 32) {
          if (!lockIds.includes(target.mergedIntoOrderId)) {
            throw new RetryQrOrderWithActiveSession(existingOrderId, [...extraLockOrderIds, target.mergedIntoOrderId]);
          }
          if (visited.has(target.mergedIntoOrderId)) {
            throw posConflict('POS_ORDER_NOT_ACTIVE', 'Đơn hàng không còn mở để gọi thêm món');
          }
          visited.add(target.mergedIntoOrderId);
          const nextTarget = await tx.order.findUnique({
            where: { id: target.mergedIntoOrderId },
            include: { table: { select: { id: true, name: true, qrToken: true, qrRevision: true } } },
          }) as (OrderRow & { table?: { id: number; name: string; qrToken?: string; qrRevision?: number } | null }) | null;
          if (!nextTarget) break;
          if (!mayAccessOrderFromTableQr(nextTarget, currentTableIdentity)) {
            throw new ForbiddenException({ message: 'Phiên đơn hàng không thuộc bàn của mã QR này' });
          }
          target = nextTarget;
        }

        const isPaidHeldTarget =
          target.status === 'PAID' &&
          target.tableHoldStatus === 'HOLDING' &&
          target.orderType === 'DINE_IN' &&
          target.tableId === currentTable.id;

        if (isPaidHeldTarget) {
          const hasValidHeldToken = verifyTableGuestSessionToken(
            parsed.guestSessionToken,
            source.id,
            currentTable.id,
            currentTableIdentity.qrRevision,
          );
          if (!hasValidHeldToken) {
            throw posConflict(ErrorCodes.POS_CONCURRENT_MODIFICATION, 'Phiên gọi món đã thay đổi. Vui lòng tải lại thực đơn.');
          }

          if (currentTable.activeOrderId !== null) {
            if (!lockIds.includes(currentTable.activeOrderId)) {
              throw new RetryWithLockedOrders([currentTable.activeOrderId]);
            }
            const linkedActive = await tx.order.findUnique({
              where: { id: currentTable.activeOrderId },
              include: { table: { select: { id: true, name: true, qrToken: true, qrRevision: true } } },
            }) as (OrderRow & { table?: { id: number; name: string; qrToken?: string; qrRevision?: number } | null }) | null;
            if (!linkedActive || !['PENDING', 'SERVING'].includes(linkedActive.status)) {
              throw posConflict(ErrorCodes.POS_CONCURRENT_MODIFICATION, 'Trạng thái bàn vừa thay đổi, vui lòng tải lại thực đơn.');
            }
            if (linkedActive.tableSeatState === 'DETACHED') {
              throw posConflict(
                ErrorCodes.POS_ORDER_DETACHED_FOR_CHECKOUT,
                'Đơn hàng này đang chờ thanh toán tại quầy nên không thể gọi thêm món qua QR',
              );
            }
            if (parsed.guestIntent === 'JOIN_CURRENT' && linkedActive.provisionalPrintedAt) {
              throw posConflict(
                ErrorCodes.POS_CONCURRENT_MODIFICATION,
                'Đơn tại bàn đã in tạm tính, vui lòng gọi món thành lượt khách mới hoặc báo nhân viên',
              );
            }
            const addonItems = parsed.isTakeawayBatch
              ? parsed.items.map((item) => ({ ...item, isTakeaway: true }))
              : parsed.items;
            const addonResp = await appendOrderItems(tx, linkedActive, addonItems, {
              enforceQrNoteGuard: noteGuardConfig,
              clientSubmissionId: parsed.clientSubmissionId,
            });
            const guestSessionToken = signTableGuestSessionToken(
              linkedActive.id,
              currentTable.id,
              currentTableIdentity.qrRevision,
            );
            return {
              kind: 'addon' as const,
              response: QrOrderResponseSchema.parse({
                orderId: linkedActive.id,
                activeOrderId: linkedActive.id,
                orderCode: linkedActive.orderCode,
                guestSessionToken,
                currentTableLabel: currentTable.name,
                status: linkedActive.status,
                batchNo: addonResp.batchNo,
                totalAmount: addonResp.totalAmount,
              }),
              payload: {
                ...addonResp,
                orderId: linkedActive.id,
                tableId: currentTable.id,
                tableLabel: currentTable.name,
              },
            };
          }

          if (currentTable.status !== 'OCCUPIED') {
            throw posConflict(ErrorCodes.POS_CONCURRENT_MODIFICATION, 'Bàn hiện không còn mở để gọi thêm món.');
          }
          return createDineInQrOrderTx(
            tx,
            parsed,
            currentTable,
            currentTableIdentity.qrRevision,
            'SEATED',
            noteGuardConfig,
          );
        }

        if (!['PENDING', 'SERVING'].includes(target.status)) {
          throw posConflict('POS_ORDER_NOT_ACTIVE', 'Đơn hàng không còn mở để gọi thêm món');
        }
        if (target.orderType === 'DINE_IN' && !target.table) {
          throw posConflict('POS_ORDER_NOT_ACTIVE', 'Đơn hàng không còn mở để gọi thêm món');
        }
        if (target.tableSeatState === 'DETACHED') {
          throw posConflict(
            ErrorCodes.POS_ORDER_DETACHED_FOR_CHECKOUT,
            'Đơn hàng này đang chờ thanh toán tại quầy nên không thể gọi thêm món qua QR',
          );
        }

        const isSeatedOnCurrentTable =
          target.orderType === 'DINE_IN' &&
          target.tableId === currentTable.id &&
          target.id === currentTable.activeOrderId;
        const isQueuedOnCurrentTable =
          target.orderType === 'DINE_IN' &&
          target.tableId === currentTable.id &&
          target.tableSeatState === 'QUEUED';

        if (!isSeatedOnCurrentTable && !isQueuedOnCurrentTable) {
          const hasValidTableGuestToken = verifyTableGuestSessionToken(
            parsed.guestSessionToken,
            existingOrderId,
            currentTable.id,
            currentTableIdentity.qrRevision,
          );
          if (hasValidTableGuestToken) {
            if (target.orderType === 'TAKEAWAY') {
              const takeawayQrToken = await getOrCreateTakeawayQrToken(tx);
              if (takeawayQrToken && QrTokenSchema.safeParse(takeawayQrToken).success) {
                throwQrRedirectConflict({
                  targetQrToken: takeawayQrToken,
                  targetOrderMode: 'TAKEAWAY',
                  targetOrderId: target.id,
                  targetTableLabel: formatOrderTakeawayLabel(target.takeawayNumber, target.takeawayLabelFormat),
                  guestSessionToken: signTakeawayGuestSessionToken(target.id, target.orderCode),
                });
              }
            } else if (target.orderType === 'DINE_IN' && target.table?.qrToken && QrTokenSchema.safeParse(target.table.qrToken).success) {
              throwQrRedirectConflict({
                targetQrToken: target.table.qrToken,
                targetOrderMode: 'DINE_IN',
                targetOrderId: target.id,
                targetTableLabel: target.table.name,
                guestSessionToken: signTableGuestSessionToken(
                  target.id,
                  target.table.id,
                  target.table.qrRevision ?? 1,
                ),
              });
            }
          }
          throw posConflict(ErrorCodes.POS_CONCURRENT_MODIFICATION, 'Đơn trên bàn vừa thay đổi. Vui lòng tải lại thực đơn.');
        }

        if (isQueuedOnCurrentTable) {
          const hasValidQueuedToken = verifyTableGuestSessionToken(
            parsed.guestSessionToken,
            source.id,
            currentTable.id,
            currentTableIdentity.qrRevision,
          );
          if (!hasValidQueuedToken) {
            throw posConflict(ErrorCodes.POS_CONCURRENT_MODIFICATION, 'Phiên gọi món đã thay đổi. Vui lòng tải lại thực đơn.');
          }
        }

        if (parsed.guestIntent === 'JOIN_CURRENT' && target.provisionalPrintedAt) {
          throw posConflict(
            ErrorCodes.POS_CONCURRENT_MODIFICATION,
            'Đơn tại bàn đã in tạm tính, vui lòng gọi món thành lượt khách mới hoặc báo nhân viên',
          );
        }

        const addonItems = parsed.isTakeawayBatch
          ? parsed.items.map((item) => ({ ...item, isTakeaway: true }))
          : parsed.items;
        const response = await appendOrderItems(tx, target, addonItems, {
          enforceQrNoteGuard: noteGuardConfig,
          clientSubmissionId: parsed.clientSubmissionId,
        });
        const resolvedTableLabel = target.table!.name;
        const guestSessionToken = signTableGuestSessionToken(
          target.id,
          currentTable.id,
          currentTableIdentity.qrRevision,
        );
        return {
          kind: 'addon' as const,
          response: QrOrderResponseSchema.parse({
            orderId: target.id,
            activeOrderId: target.id,
            orderCode: target.orderCode,
            guestSessionToken,
            currentTableLabel: resolvedTableLabel,
            status: target.status,
            batchNo: response.batchNo,
            totalAmount: response.totalAmount,
          }),
          payload: {
            ...response,
            orderId: target.id,
            tableId: target.table?.id ?? null,
            tableLabel: resolvedTableLabel,
          },
        };
      }

      // Guest scanning without activeOrderId: acquire canonical locks (orders -> dining_tables)
      const preQueuedSnapshot = await findQueuedOrderForTable(tx, qrTable.id);
      const preHeldSnapshot =
        qrTable.status === 'OCCUPIED' && qrTable.activeOrderId === null
          ? await findHeldPaidOrderForTable(tx, qrTable.id)
          : null;
      const preLockOrderIds = [...new Set([
        qrTable.activeOrderId,
        preQueuedSnapshot?.id,
        preHeldSnapshot?.id,
        ...extraLockOrderIds,
      ].filter((id): id is number => typeof id === 'number'))];
      if (preLockOrderIds.length > 0) {
        await lockOrders(tx, preLockOrderIds);
      }
      await lockTables(tx, [qrTable.id]);

      const table = await tx.diningTable.findUnique({ where: { id: qrTable.id } });
      if (!table || table.qrToken !== normalizedQrToken) {
        throw new NotFoundException({ message: 'Mã QR bàn không còn hợp lệ' });
      }
      const tableRevision = table.qrRevision ?? 1;

      const freshSubmissionReplay = await checkDineInSubmissionReplay(
        tx,
        parsed,
        table,
        tableRevision,
        preLockOrderIds,
        noteGuardConfig,
      );
      if (freshSubmissionReplay) {
        return freshSubmissionReplay;
      }

      if (table.activeOrderId !== null) {
        if (!preLockOrderIds.includes(table.activeOrderId)) {
          throw new RetryWithLockedOrders([table.activeOrderId]);
        }
        const currentActive = await tx.order.findUnique({
          where: { id: table.activeOrderId },
          include: { table: { select: { id: true, name: true, qrToken: true, qrRevision: true } } },
        }) as (OrderRow & { table?: { id: number; name: string; qrToken?: string; qrRevision?: number } | null }) | null;
        if (!currentActive || !['PENDING', 'SERVING'].includes(currentActive.status)) {
          throw posConflict(ErrorCodes.POS_CONCURRENT_MODIFICATION, 'Trạng thái bàn vừa thay đổi, vui lòng tải lại thực đơn.');
        }

        const existingQueued = await findQueuedOrderForTable(tx, table.id);

        if (parsed.guestIntent === 'JOIN_CURRENT') {
          if (!['OCCUPIED', 'PENDING'].includes(table.status) || currentActive.provisionalPrintedAt || existingQueued) {
            throw posConflict(
              ErrorCodes.POS_CONCURRENT_MODIFICATION,
              'Bàn hiện không thể gọi thêm cùng đơn cũ. Vui lòng đặt món như khách mới hoặc báo nhân viên.',
            );
          }
          const addonItems = parsed.isTakeawayBatch
            ? parsed.items.map((item) => ({ ...item, isTakeaway: true }))
            : parsed.items;
          const addonResp = await appendOrderItems(tx, currentActive, addonItems, {
            enforceQrNoteGuard: noteGuardConfig,
            clientSubmissionId: parsed.clientSubmissionId,
          });
          const guestSessionToken = signTableGuestSessionToken(currentActive.id, table.id, tableRevision);
          return {
            kind: 'addon' as const,
            response: QrOrderResponseSchema.parse({
              orderId: currentActive.id,
              activeOrderId: currentActive.id,
              orderCode: currentActive.orderCode,
              guestSessionToken,
              currentTableLabel: table.name,
              status: currentActive.status,
              batchNo: addonResp.batchNo,
              totalAmount: addonResp.totalAmount,
            }),
            payload: {
              ...addonResp,
              orderId: currentActive.id,
              tableId: table.id,
              tableLabel: table.name,
            },
          };
        }

        const createdAtDate = currentActive.createdAt instanceof Date ? currentActive.createdAt : null;
        const windowMinutes = runtimeConfig.groupJoinWindowMinutes;
        const withinGroupJoinWindow =
          windowMinutes > 0 &&
          createdAtDate !== null &&
          !Number.isNaN(createdAtDate.getTime()) &&
          Date.now() - createdAtDate.getTime() <= windowMinutes * 60_000;
        const isExplicitAutoIntent =
          parsed.guestIntent === undefined || parsed.guestIntent === 'AUTO';
        const shouldAutoJoin =
          isExplicitAutoIntent &&
          withinGroupJoinWindow &&
          ['OCCUPIED', 'PENDING'].includes(table.status) &&
          currentActive.tableSeatState === 'SEATED' &&
          ['PENDING', 'SERVING'].includes(currentActive.status) &&
          !currentActive.provisionalPrintedAt &&
          !existingQueued;

        if (shouldAutoJoin) {
          const addonItems = parsed.isTakeawayBatch
            ? parsed.items.map((item) => ({ ...item, isTakeaway: true }))
            : parsed.items;
          const addonResp = await appendOrderItems(tx, currentActive, addonItems, {
            enforceQrNoteGuard: noteGuardConfig,
            clientSubmissionId: parsed.clientSubmissionId,
          });
          const guestSessionToken = signTableGuestSessionToken(currentActive.id, table.id, tableRevision);
          return {
            kind: 'addon' as const,
            response: QrOrderResponseSchema.parse({
              orderId: currentActive.id,
              activeOrderId: currentActive.id,
              orderCode: currentActive.orderCode,
              guestSessionToken,
              currentTableLabel: table.name,
              status: currentActive.status,
              batchNo: addonResp.batchNo,
              totalAmount: addonResp.totalAmount,
              autoJoined: true,
              joinedOrderCreatedAt: createdAtDate.toISOString(),
            }),
            payload: {
              ...addonResp,
              orderId: currentActive.id,
              tableId: table.id,
              tableLabel: table.name,
            },
          };
        }

        const autoNewGuestAllowed = Boolean(currentActive.provisionalPrintedAt);
        if (parsed.guestIntent !== 'NEW_GUEST' && !autoNewGuestAllowed) {
          throw posConflict(
            ErrorCodes.QR_TABLE_OCCUPIED_MODE_REQUIRED,
            'Bàn hiện đang có đơn tại bàn. Vui lòng chọn bạn là khách mới hay gọi thêm cùng nhóm.',
          );
        }

        if (existingQueued) {
          throw posConflict(
            ErrorCodes.POS_TABLE_QUEUED_ORDER_EXISTS,
            'Bàn này đang có một đơn khách mới chờ quầy xác nhận. Vui lòng báo nhân viên hỗ trợ.',
          );
        }

        return createDineInQrOrderTx(tx, parsed, table, tableRevision, 'QUEUED', noteGuardConfig);
      }

      const heldOrder =
        table.status === 'OCCUPIED'
          ? await findHeldPaidOrderForTable(tx, table.id)
          : null;
      if (heldOrder && !preLockOrderIds.includes(heldOrder.id)) {
        throw new RetryWithLockedOrders([heldOrder.id]);
      }
      if (heldOrder) {
        const existingQueued = await findQueuedOrderForTable(tx, table.id);
        if (parsed.guestIntent === 'NEW_GUEST') {
          if (existingQueued) {
            throw posConflict(
              ErrorCodes.POS_TABLE_QUEUED_ORDER_EXISTS,
              'Bàn này đang có một đơn khách mới chờ quầy xác nhận. Vui lòng báo nhân viên hỗ trợ.',
            );
          }
          return createDineInQrOrderTx(tx, parsed, table, tableRevision, 'QUEUED', noteGuardConfig);
        }
        if (parsed.guestIntent !== 'JOIN_CURRENT') {
          throw posConflict(
            ErrorCodes.QR_TABLE_OCCUPIED_MODE_REQUIRED,
            'Bàn đang phục vụ khách đã thanh toán trước. Vui lòng chọn gọi thêm cùng bàn hay tạo đơn khách mới.',
          );
        }
        if (existingQueued) {
          throw posConflict(
            ErrorCodes.POS_CONCURRENT_MODIFICATION,
            'Bàn đang có đơn khách mới chờ quầy xác nhận. Vui lòng thử lại sau hoặc báo nhân viên.',
          );
        }
      } else if (table.status !== 'AVAILABLE') {
        throw posConflict('POS_TABLE_NOT_AVAILABLE', 'Bàn hiện không nhận đơn QR mới');
      }

      return createDineInQrOrderTx(tx, parsed, table, tableRevision, 'SEATED', noteGuardConfig);
    });
  } catch (error) {
    if (error instanceof RetryQrOrderWithActiveSession) {
      if (attempt >= 31) throw posConflict('POS_CONCURRENT_MODIFICATION', 'Phiên đơn hàng vừa thay đổi. Vui lòng tải lại thực đơn.');
      const nextInput = parsed.activeOrderId !== undefined ? parsed : { ...parsed, activeOrderId: error.activeOrderId };
      return createQrOrderHelper(deps, nextInput, attempt + 1, error.extraLockOrderIds, runtimeConfig);
    }
    if (error instanceof RetryWithLockedOrders) {
      if (attempt >= 31) throw posConflict('POS_CONCURRENT_MODIFICATION', 'Trạng thái bàn vừa thay đổi. Vui lòng thử lại.');
      const mergedLocks = [...new Set([...extraLockOrderIds, ...error.extraLockOrderIds])];
      return createQrOrderHelper(deps, parsed, attempt + 1, mergedLocks, runtimeConfig);
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw posConflict(
        ErrorCodes.POS_TABLE_QUEUED_ORDER_EXISTS,
        'Bàn này đang có một đơn khách mới chờ quầy xác nhận. Vui lòng báo nhân viên hỗ trợ.',
      );
    }
    throw error;
  }

  if (result.kind === 'replay') {
    return result.response;
  }

  if (result.kind === 'new') {
    deps.gateway.emitQrNewOrder(result.payload);
    const tableLabel =
      (result.payload as { tableLabel?: string })?.tableLabel ??
      result.response.currentTableLabel ??
      'Bàn mới';
    void deps.webPushService
      ?.notifyQrNewOrder({
        orderId: result.response.orderId,
        orderCode: result.response.orderCode,
        tableLabel,
      })
      .catch(() => undefined);
    const tableId = (result.payload as { tableId?: number | null })?.tableId ?? null;
    if (typeof tableId === 'number') {
      if (result.seatState === 'QUEUED') {
        deps.gateway.emitTableAvailabilityChanged?.({
          tableId,
          reason: 'QUEUED_CREATED',
          availableForNewGuest: false,
          timestamp: new Date().toISOString(),
        });
      } else {
        deps.gateway.emitTableOrderNotice?.(tableId, {
          orderId: result.response.orderId,
          tableId,
          kind: 'GUEST_ORDER_CREATED',
          batchNo: result.response.batchNo,
          totalAmount: result.response.totalAmount,
          timestamp: new Date().toISOString(),
        });
      }
    }
  } else {
    deps.gateway.emitQrAddonOrder(result.payload);
    const tableLabel =
      (result.payload as { tableLabel?: string })?.tableLabel ??
      result.response.currentTableLabel ??
      'Bàn';
    void deps.webPushService
      ?.notifyQrAddonOrder({
        orderId: result.response.orderId,
        orderCode: result.response.orderCode,
        tableLabel,
        batchNo: result.response.batchNo,
      })
      .catch(() => undefined);
    const tableId = (result.payload as { tableId?: number | null })?.tableId ?? null;
    deps.gateway.emitQrOrderNotice?.(result.response.orderId, {
      orderId: result.response.orderId,
      tableId,
      kind: 'GUEST_ADDON_ADDED',
      batchNo: result.response.batchNo,
      totalAmount: result.response.totalAmount,
      timestamp: new Date().toISOString(),
    });
  }
  return result.response;
}

export async function checkQrOrderStillPendingHelper(
  deps: PosRuntimeDeps,
  input: {
    orderId: number;
    kind?: string;
    batchNo?: number;
  },
): Promise<{ stillPending: boolean }> {
  if (!Number.isSafeInteger(input.orderId) || input.orderId <= 0) {
    return { stillPending: true };
  }
  if (typeof deps.prisma.order?.findUnique !== 'function') {
    return { stillPending: true };
  }

  const order = await deps.prisma.order.findUnique({
    where: { id: input.orderId },
    select: { id: true, status: true, orderSource: true },
  });
  if (!order) {
    return { stillPending: false };
  }

  const normalizedKind = (input.kind ?? 'QR_NEW').trim().toUpperCase();
  const isNewPending = order.status === 'PENDING' && order.orderSource === 'QR_CODE';

  if (normalizedKind === 'QR_NEW' || normalizedKind === 'NEW') {
    return { stillPending: isNewPending };
  }

  const checkAddonPending = async (): Promise<boolean> => {
    if (
      !['PENDING', 'SERVING'].includes(order.status) ||
      typeof deps.prisma.orderItem?.findFirst !== 'function'
    ) {
      return false;
    }
    const unprintedAddon = await deps.prisma.orderItem.findFirst({
      where: {
        orderId: order.id,
        kitchenStatus: 'NEW',
        itemSource: 'QR_CODE',
        batchNo: { gte: input.batchNo ?? 2 },
      },
      select: { id: true },
    });
    return Boolean(unprintedAddon);
  };

  if (normalizedKind === 'QR_ADDON' || normalizedKind === 'ADDON') {
    return { stillPending: await checkAddonPending() };
  }

  if (isNewPending) {
    return { stillPending: true };
  }
  return { stillPending: await checkAddonPending() };
}
