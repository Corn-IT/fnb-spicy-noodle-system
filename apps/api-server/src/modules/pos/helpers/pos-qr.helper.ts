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
  normalizeQrToken,
  type CreateQrOrderInput,
  type PublicMenuRedirect,
  type QrNoteGuardSettings,
  type QrOrderResponse,
} from '@fnb/shared';
import { resolveStoreQrNoteGuardConfig } from '../../../common/utils/qr-note-guard-config.util';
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

function throwQrRedirectConflict(redirect: PublicMenuRedirect): never {
  throw new ConflictException({
    code: ErrorCodes.QR_SESSION_REDIRECTED,
    message: `Đơn hàng của bạn vừa được chuyển sang ${redirect.targetTableLabel}. Vui lòng bấm Gửi lại để xác nhận.`,
    details: { redirect },
  });
}

export async function createTakeawayQrOrderTx(
  tx: Prisma.TransactionClient,
  parsed: CreateQrOrderInput,
  extraLockOrderIds: number[] = [],
  noteGuardConfig?: QrNoteGuardSettings,
): Promise<{ kind: 'new' | 'addon'; response: ReturnType<typeof QrOrderResponseSchema.parse>; payload: unknown }> {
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
      items: { create: items.map((item) => ({ ...item, batchNo: 1, itemSource: 'QR_CODE' })) },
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

export async function createQrOrderHelper(
  deps: PosRuntimeDeps,
  input: CreateQrOrderInput,
  attempt = 0,
  extraLockOrderIds: number[] = [],
  preloadedNoteGuardConfig?: QrNoteGuardSettings,
): Promise<QrOrderResponse> {
  const parsed = parseRequest(CreateQrOrderSchema, input);
  const normalizedQrToken = normalizeQrToken(parsed.qrToken);
  const noteGuardConfig =
    preloadedNoteGuardConfig ?? (await resolveStoreQrNoteGuardConfig(deps.prisma));
  let result: {
    kind: 'new' | 'addon';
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
      const preLockOrderIds = [...new Set([
        qrTable.activeOrderId,
        preQueuedSnapshot?.id,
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

        if (parsed.guestIntent === 'JOIN_CURRENT') {
          if (table.status !== 'OCCUPIED' || currentActive.provisionalPrintedAt) {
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

        const autoNewGuestAllowed = Boolean(currentActive.provisionalPrintedAt);
        if (parsed.guestIntent !== 'NEW_GUEST' && !autoNewGuestAllowed) {
          throw posConflict(
            ErrorCodes.QR_TABLE_OCCUPIED_MODE_REQUIRED,
            'Bàn hiện đang có đơn tại bàn. Vui lòng chọn bạn là khách mới hay gọi thêm cùng nhóm.',
          );
        }

        const existingQueued = await findQueuedOrderForTable(tx, table.id);
        if (existingQueued) {
          throw posConflict(
            ErrorCodes.POS_TABLE_QUEUED_ORDER_EXISTS,
            'Bàn này đang có một đơn khách mới chờ quầy xác nhận. Vui lòng báo nhân viên hỗ trợ.',
          );
        }

        const now = new Date();
        const day = businessDay(now);
        await lockOrderSequence(tx, day.key);
        const orderCode = await nextOrderCode(tx, day);
        const items = await resolveOrderItems(tx, parsed.items, {
          enforceQrNoteGuard: noteGuardConfig,
          orderLevelNote: parsed.note,
        });
        const totalAmount = totalForItems(items);
        const queuedOrder = await tx.order.create({
          data: {
            orderCode,
            orderType: 'DINE_IN',
            orderSource: 'QR_CODE',
            tableId: table.id,
            takeawayNumber: null,
            tableSeatState: 'QUEUED',
            tableReleasedAt: null,
            status: 'PENDING',
            note: parsed.note,
            subtotalAmount: totalAmount,
            discountAmount: new Prisma.Decimal(0),
            totalAmount,
            createdAt: now,
            items: { create: items.map((item) => ({ ...item, batchNo: 1, itemSource: 'QR_CODE' })) },
          },
        });
        const guestSessionToken = signTableGuestSessionToken(queuedOrder.id, table.id, tableRevision);
        const response = QrOrderResponseSchema.parse({
          orderId: queuedOrder.id,
          activeOrderId: queuedOrder.id,
          orderCode,
          guestSessionToken,
          currentTableLabel: table.name,
          status: 'PENDING',
          batchNo: 1,
          totalAmount: totalAmount.toNumber(),
        });
        return {
          kind: 'new' as const,
          seatState: 'QUEUED' as const,
          response,
          payload: {
            ...response,
            tableId: table.id,
            tableLabel: table.name,
            pendingQrSince: now.toISOString(),
            tableSeatState: 'QUEUED',
          },
        };
      }

      if (table.status !== 'AVAILABLE') throw posConflict('POS_TABLE_NOT_AVAILABLE', 'Bàn hiện không nhận đơn QR mới');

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
          tableSeatState: 'SEATED',
          tableReleasedAt: null,
          status: 'PENDING',
          note: parsed.note,
          subtotalAmount: totalAmount,
          discountAmount: new Prisma.Decimal(0),
          totalAmount,
          createdAt: now,
          items: { create: items.map((item) => ({ ...item, batchNo: 1, itemSource: 'QR_CODE' })) },
        },
      });
      await tx.diningTable.update({ where: { id: table.id }, data: { status: 'PENDING', activeOrderId: order.id } });
      await releaseDraftsForOccupiedTable(tx, table.id);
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
        seatState: 'SEATED' as const,
        response,
        payload: {
          ...response,
          tableId: table.id,
          tableLabel: table.name,
          pendingQrSince: now.toISOString(),
          tableSeatState: 'SEATED',
        },
      };
    });
  } catch (error) {
    if (error instanceof RetryQrOrderWithActiveSession) {
      if (attempt >= 31) throw posConflict('POS_CONCURRENT_MODIFICATION', 'Phiên đơn hàng vừa thay đổi. Vui lòng tải lại thực đơn.');
      const nextInput = parsed.activeOrderId !== undefined ? parsed : { ...parsed, activeOrderId: error.activeOrderId };
      return createQrOrderHelper(deps, nextInput, attempt + 1, error.extraLockOrderIds, noteGuardConfig);
    }
    if (error instanceof RetryWithLockedOrders) {
      if (attempt >= 31) throw posConflict('POS_CONCURRENT_MODIFICATION', 'Trạng thái bàn vừa thay đổi. Vui lòng thử lại.');
      const mergedLocks = [...new Set([...extraLockOrderIds, ...error.extraLockOrderIds])];
      return createQrOrderHelper(deps, parsed, attempt + 1, mergedLocks, noteGuardConfig);
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw posConflict(
        ErrorCodes.POS_TABLE_QUEUED_ORDER_EXISTS,
        'Bàn này đang có một đơn khách mới chờ quầy xác nhận. Vui lòng báo nhân viên hỗ trợ.',
      );
    }
    throw error;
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
