import { ConflictException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ErrorCodes, TableActionType } from '@fnb/shared';
import { describe, expect, it, vi } from 'vitest';
import { TableTransferService } from '../table-transfer.service';

const QR_A = 'a'.repeat(64);
const QR_B = 'b'.repeat(64);
const QR_C = 'c'.repeat(64);

function makeItem(overrides: Record<string, unknown> = {}) {
  return {
    id: 101,
    orderId: 10,
    productId: 11,
    quantity: 2,
    unitPrice: new Prisma.Decimal('55000.00'),
    kitchenStatus: 'PRINTED',
    batchNo: 1,
    itemSource: 'STAFF',
    isTakeaway: false,
    itemNote: null,
    modifiersSnapshot: [{ name: 'Cấp 2', extraPrice: '0.00' }],
    product: {
      id: 11,
      name: 'Mì Cay Hải Sản',
      station: 'BEP_NAU',
      categoryId: 1,
      price: new Prisma.Decimal('55000.00'),
      comboParents: [],
    },
    ...overrides,
  };
}

function makeOrder(overrides: Record<string, unknown> = {}) {
  return {
    id: 10,
    orderCode: 'HD-20261220-0010',
    orderType: 'DINE_IN',
    orderSource: 'POS_COUNTER',
    tableId: 1,
    takeawayNumber: null,
    takeawayLabelFormat: null,
    status: 'SERVING',
    tableSeatState: 'SEATED',
    tableHoldStatus: 'NONE',
    tableReleasedAt: null,
    provisionalPrintedAt: null,
    openedAt: new Date('2026-12-20T02:00:00.000Z'),
    createdAt: new Date('2026-12-20T02:00:00.000Z'),
    paidAt: null,
    discountId: null,
    discountSnapshot: null,
    discountAmount: new Prisma.Decimal('0.00'),
    subtotalAmount: new Prisma.Decimal('139000.00'),
    totalAmount: new Prisma.Decimal('139000.00'),
    tableTransferLogs: [],
    qrTransferGrants: [],
    items: [],
    table: { id: 1, name: 'Bàn 01' },
    ...overrides,
  };
}

function createHarness() {
  const lockSql: string[] = [];
  const gateway = {
    emitTableGridSync: vi.fn(),
    emitTableAvailabilityChanged: vi.fn(),
    emitOrderSessionRedirected: vi.fn(),
    emitTableOrderNotice: vi.fn(),
  };

  let createdSeq = 900;
  const tx = {
    $queryRaw: vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const sql = strings.join(' ? ');
      lockSql.push(`${sql} [${JSON.stringify(values)}]`);
      return [];
    }),
    $executeRaw: vi.fn().mockResolvedValue(1),
    diningTable: {
      findUnique: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
      update: vi.fn(async ({ where, data }: { where: { id: number }; data: Record<string, unknown> }) => ({
        id: where.id,
        ...data,
      })),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    order: {
      findUnique: vi.fn(),
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
        id: ++createdSeq,
        ...data,
      })),
      update: vi.fn(async ({ where, data }: { where: { id: number }; data: Record<string, unknown> }) => ({
        id: where.id,
        ...data,
      })),
      updateMany: vi.fn().mockResolvedValue({ count: 2 }),
    },
    orderItem: {
      findMany: vi.fn().mockResolvedValue([]),
      update: vi.fn(async ({ where, data }: { where: { id: number }; data: Record<string, unknown> }) => ({
        id: where.id,
        ...data,
      })),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
        id: 5000 + Math.floor(Math.random() * 100),
        ...data,
      })),
    },
    posDraft: {
      findMany: vi.fn().mockResolvedValue([]),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
  };

  const prisma = {
    $transaction: vi.fn(async (cb: (client: typeof tx) => Promise<unknown>) => cb(tx)),
  };

  const service = new TableTransferService(prisma as never, gateway as never);
  return { service, tx, prisma, gateway, lockSql };
}

describe('TableTransferService — Story 26 (Held-table MOVE/SWAP) & Story 27 (SPLIT_TO_TABLE)', () => {
  it('S26-H01 / B01: MOVEs standalone PAID+HOLDING order to empty table preserving paidAt and promoting source QUEUED if present', async () => {
    const h = createHarness();
    const paidAt = new Date('2026-12-20T01:00:00.000Z');
    const heldOrder = makeOrder({
      id: 50,
      orderCode: 'HD-20261220-0050',
      tableId: 1,
      status: 'PAID',
      tableHoldStatus: 'HOLDING',
      paidAt,
      tableTransferLogs: [{ action: 'INITIAL' }],
    });
    const table1 = { id: 1, name: 'Bàn 01', status: 'OCCUPIED', activeOrderId: null, qrToken: QR_A, qrRevision: 1 };
    const table2 = { id: 2, name: 'Bàn 02', status: 'AVAILABLE', activeOrderId: null, qrToken: QR_B, qrRevision: 1 };
    const queuedAt1 = { id: 88, status: 'PENDING' };

    h.tx.diningTable.findUnique.mockImplementation(async ({ where }: { where: { id: number } }) =>
      where.id === 1 ? table1 : table2,
    );
    h.tx.order.findUnique.mockResolvedValue(heldOrder);
    h.tx.order.findFirst.mockImplementation(async ({ where }: { where: Record<string, unknown> }) => {
      if (where.tableId === 1 && where.tableSeatState === 'QUEUED') return queuedAt1;
      return null;
    });

    const audit = vi.fn();
    const res = await h.service.executeTableAction(
      50,
      { action: TableActionType.MOVE, targetTableId: 2, reason: 'Khách đổi sang bàn cạnh cửa sổ' },
      7,
      audit,
    );

    expect(res).toMatchObject({ action: 'MOVE', sourceTableId: 1, targetTableId: 2, requireKitchenNoticePrint: false });
    // Moved held order preserves paidAt (never overwritten)
    const heldUpdate = h.tx.order.update.mock.calls.find(([arg]) => arg.where.id === 50)?.[0];
    expect(heldUpdate.data.tableId).toBe(2);
    expect(heldUpdate.data.paidAt).toBeUndefined();
    expect(heldUpdate.data.tableTransferLogs).toHaveLength(2);
    // Target table occupied with activeOrderId = null
    expect(h.tx.diningTable.update).toHaveBeenCalledWith({
      where: { id: 2 },
      data: { status: 'OCCUPIED', activeOrderId: null },
    });
    // Source table promoted queued order #88
    expect(h.tx.diningTable.update).toHaveBeenCalledWith({
      where: { id: 1 },
      data: { status: 'PENDING', activeOrderId: 88 },
    });
    // No primary redirect emitted because there is no active linked order
    expect(h.gateway.emitOrderSessionRedirected).not.toHaveBeenCalled();
    expect(h.gateway.emitTableOrderNotice).not.toHaveBeenCalled();
    expect(h.gateway.emitTableGridSync).toHaveBeenCalledWith({ tableIds: [1, 2] });
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ isHeldTransfer: true, orderCode: 'HD-20261220-0050' }));
  });

  it('S26-H02: SWAPs standalone held table with an OCCUPIED SERVING table', async () => {
    const h = createHarness();
    const heldOrder = makeOrder({
      id: 50,
      orderCode: 'HD-20261220-0050',
      tableId: 1,
      status: 'PAID',
      tableHoldStatus: 'HOLDING',
    });
    const servingTarget = makeOrder({
      id: 60,
      orderCode: 'HD-20261220-0060',
      tableId: 2,
      status: 'SERVING',
      items: [makeItem({ id: 201, orderId: 60, kitchenStatus: 'PRINTED' })],
    });
    const table1 = { id: 1, name: 'Bàn 01', status: 'OCCUPIED', activeOrderId: null, qrToken: QR_A, qrRevision: 1 };
    const table2 = { id: 2, name: 'Bàn 02', status: 'OCCUPIED', activeOrderId: 60, qrToken: QR_B, qrRevision: 2 };

    h.tx.diningTable.findUnique.mockImplementation(async ({ where }: { where: { id: number } }) =>
      where.id === 1 ? table1 : table2,
    );
    h.tx.order.findUnique.mockImplementation(async ({ where }: { where: { id: number } }) =>
      where.id === 50 ? heldOrder : servingTarget,
    );

    const res = await h.service.executeTableAction(
      50,
      { action: TableActionType.SWAP, targetTableId: 2, reason: 'Đổi chỗ 2 nhóm khách' },
      7,
    );

    expect(res.action).toBe('SWAP');
    expect(res.requireKitchenNoticePrint).toBe(true);
    expect(res.kitchenTransferSlip?.affectedStations).toEqual(['BEP_NAU']);
    expect(h.tx.diningTable.update).toHaveBeenCalledWith({
      where: { id: 1 },
      data: { status: 'OCCUPIED', activeOrderId: 60 },
    });
    expect(h.tx.diningTable.update).toHaveBeenCalledWith({
      where: { id: 2 },
      data: { status: 'OCCUPIED', activeOrderId: null },
    });
    // Target active order gets redirected to table 1
    expect(h.gateway.emitOrderSessionRedirected).toHaveBeenCalledTimes(1);
    expect(h.gateway.emitOrderSessionRedirected).toHaveBeenCalledWith(
      60,
      expect.objectContaining({ newTableId: 1, newTableLabel: 'Bàn 01' }),
    );
  });

  it('S26-H03: SWAPs held + linked active order together in one transaction with lock order orders ASC → tables ASC', async () => {
    const h = createHarness();
    const heldOrder = makeOrder({ id: 50, orderCode: 'HD-HOLD', tableId: 1, status: 'PAID', tableHoldStatus: 'HOLDING' });
    const linkedOrder = makeOrder({
      id: 55,
      orderCode: 'HD-LINKED',
      tableId: 1,
      status: 'SERVING',
      items: [makeItem({ id: 301, orderId: 55, kitchenStatus: 'PRINTED' })],
    });
    const targetOrder = makeOrder({
      id: 40,
      orderCode: 'HD-TARGET',
      tableId: 2,
      status: 'SERVING',
      items: [makeItem({ id: 401, orderId: 40, kitchenStatus: 'PRINTED' })],
    });
    const table1 = { id: 1, name: 'Bàn 01', status: 'OCCUPIED', activeOrderId: 55, qrToken: QR_A, qrRevision: 1 };
    const table2 = { id: 2, name: 'Bàn 02', status: 'OCCUPIED', activeOrderId: 40, qrToken: QR_B, qrRevision: 1 };

    h.tx.diningTable.findUnique.mockImplementation(async ({ where }: { where: { id: number } }) =>
      where.id === 1 ? table1 : table2,
    );
    h.tx.order.findUnique.mockImplementation(async ({ where }: { where: { id: number } }) => {
      if (where.id === 50) return heldOrder;
      if (where.id === 55) return linkedOrder;
      return targetOrder;
    });

    await h.service.executeTableAction(
      50,
      { action: TableActionType.SWAP, targetTableId: 2, reason: 'Đổi cả nhóm có đơn liên kết' },
      7,
    );

    // Invariant 5: orders locked before dining_tables
    expect(h.lockSql[0]).toContain('FROM orders');
    expect(h.lockSql[1]).toContain('FROM dining_tables');
    // Both linkedOrder (55) and heldOrder (50) moved to table 2; targetOrder (40) moved to table 1
    expect(h.tx.order.updateMany).toHaveBeenCalledWith({
      where: { id: { in: [55, 40] } },
      data: { status: 'MERGED' },
    });
    expect(h.tx.diningTable.update).toHaveBeenCalledWith({
      where: { id: 2 },
      data: { status: 'OCCUPIED', activeOrderId: 55 },
    });
    expect(h.tx.diningTable.update).toHaveBeenCalledWith({
      where: { id: 1 },
      data: { status: 'OCCUPIED', activeOrderId: 40 },
    });
    // Both active orders redirected
    expect(h.gateway.emitOrderSessionRedirected).toHaveBeenCalledTimes(2);
  });

  it('S26-N01 / N02: blocks MERGE, TO_TAKEAWAY, SPLIT_TO_TABLE on held order and blocks SWAP into HOLDING/QUEUED table', async () => {
    const h = createHarness();
    const heldOrder = makeOrder({ id: 50, tableId: 1, status: 'PAID', tableHoldStatus: 'HOLDING' });
    const table1 = { id: 1, name: 'Bàn 01', status: 'OCCUPIED', activeOrderId: null, qrToken: QR_A, qrRevision: 1 };
    const table2 = { id: 2, name: 'Bàn 02', status: 'OCCUPIED', activeOrderId: 60, qrToken: QR_B, qrRevision: 1 };

    h.tx.diningTable.findUnique.mockImplementation(async ({ where }: { where: { id: number } }) =>
      where.id === 1 ? table1 : table2,
    );
    h.tx.order.findUnique.mockResolvedValue(heldOrder);

    for (const payload of [
      { action: TableActionType.MERGE, targetTableId: 2, reason: 'Thử gộp' },
      { action: TableActionType.TO_TAKEAWAY, targetTableId: null, reason: 'Thử mang về' },
      { action: TableActionType.SPLIT_TO_TABLE, targetTableId: 2, reason: 'Thử tách', items: [{ orderItemId: 1, quantity: 1 }] },
    ]) {
      await expect(h.service.executeTableAction(50, payload, 7)).rejects.toMatchObject({
        constructor: ConflictException,
        response: expect.objectContaining({ code: ErrorCodes.POS_TABLE_HOLD_ACTION_NOT_ALLOWED }),
      });
    }

    // SWAP into another HOLDING table -> 409 POS_TABLE_NOT_AVAILABLE
    h.tx.order.findFirst.mockImplementation(async ({ where }: { where: Record<string, unknown> }) => {
      if (where.tableId === 2 && where.tableHoldStatus === 'HOLDING') {
        return {
          id: 77,
          orderCode: 'HD-77',
          orderType: 'DINE_IN',
          status: 'PAID',
          tableId: 2,
          tableHoldStatus: 'HOLDING',
          totalAmount: new Prisma.Decimal('50000.00'),
          paidAt: new Date('2026-12-20T01:00:00.000Z'),
        };
      }
      return null;
    });
    await expect(
      h.service.executeTableAction(50, { action: TableActionType.SWAP, targetTableId: 2, reason: 'Thử đổi bàn giữ' }, 7),
    ).rejects.toMatchObject({
      constructor: ConflictException,
      response: expect.objectContaining({ code: ErrorCodes.POS_TABLE_NOT_AVAILABLE }),
    });

    // SWAP into table with QUEUED order -> 409 POS_TABLE_QUEUED_ORDER_EXISTS
    h.tx.order.findFirst.mockImplementation(async ({ where }: { where: Record<string, unknown> }) => {
      if (where.tableId === 2 && where.tableSeatState === 'QUEUED') return { id: 88, status: 'PENDING' };
      return null;
    });
    await expect(
      h.service.executeTableAction(50, { action: TableActionType.SWAP, targetTableId: 2, reason: 'Thử đổi bàn có chờ' }, 7),
    ).rejects.toMatchObject({
      constructor: ConflictException,
      response: expect.objectContaining({ code: ErrorCodes.POS_TABLE_QUEUED_ORDER_EXISTS }),
    });
  });

  it('S27-H01 / H02 / H04: splits partial item qty into new order, resets provisionalPrintedAt, builds movedItems for PRINTED only, does NOT redirect source QR', async () => {
    const h = createHarness();
    const itemA = makeItem({ id: 101, orderId: 10, quantity: 2, unitPrice: new Prisma.Decimal('55000.00'), kitchenStatus: 'PRINTED' });
    const itemB = makeItem({
      id: 102,
      orderId: 10,
      productId: 12,
      quantity: 1,
      unitPrice: new Prisma.Decimal('29000.00'),
      kitchenStatus: 'NEW',
      modifiersSnapshot: [],
      product: { id: 12, name: 'Trà Đào', station: 'PHA_CHE', categoryId: 2, price: new Prisma.Decimal('29000.00'), comboParents: [] },
    });
    const sourceOrder = makeOrder({
      id: 10,
      orderCode: 'HD-20261220-0010',
      tableId: 1,
      status: 'SERVING',
      provisionalPrintedAt: new Date('2026-12-20T02:10:00.000Z'),
      items: [itemA, itemB],
    });
    const table1 = { id: 1, name: 'Bàn 01', status: 'OCCUPIED', activeOrderId: 10, qrToken: QR_A, qrRevision: 1 };
    const table3 = { id: 3, name: 'Bàn 03', status: 'AVAILABLE', activeOrderId: null, qrToken: QR_C, qrRevision: 1 };

    h.tx.diningTable.findUnique.mockImplementation(async ({ where }: { where: { id: number } }) =>
      where.id === 1 ? table1 : table3,
    );
    h.tx.order.findUnique.mockResolvedValue(sourceOrder);
    h.tx.order.findFirst.mockResolvedValue(null);
    h.tx.orderItem.findMany.mockImplementation(async ({ where }: { where: { orderId: number } }) => {
      if (where.orderId === 10) {
        return [{ ...itemA, quantity: 1 }];
      }
      return [{ ...itemA, quantity: 1 }, itemB];
    });

    const audit = vi.fn();
    const res = await h.service.executeTableAction(
      10,
      {
        action: TableActionType.SPLIT_TO_TABLE,
        targetTableId: 3,
        reason: 'Khách A chuyển sang bàn 03',
        items: [
          { orderItemId: 101, quantity: 1 },
          { orderItemId: 102, quantity: 1 },
        ],
      },
      7,
      audit,
    );

    expect(res).toMatchObject({
      action: 'SPLIT_TO_TABLE',
      sourceTableId: 1,
      targetTableId: 3,
      createdOrderId: 901,
      sourceRemainingTotalAmount: 55000,
      createdOrderTotalAmount: 84000,
      provisionalInvalidated: true,
      requireKitchenNoticePrint: true,
    });
    // movedItems only includes PRINTED item (itemA), NOT NEW item (itemB)
    expect(res.kitchenTransferSlip?.movedItems).toEqual([
      { name: 'Mì Cay Hải Sản', quantity: 1, modifiers: ['Cấp 2'] },
    ]);
    expect(res.kitchenTransferSlip?.affectedStations).toEqual(['BEP_NAU']);
    // Source item decremented; split child created WITHOUT clientSubmissionId
    expect(h.tx.orderItem.update).toHaveBeenCalledWith({ where: { id: 101 }, data: { quantity: 1 } });
    const createCall = h.tx.orderItem.create.mock.calls[0]?.[0];
    expect(createCall.data).not.toHaveProperty('clientSubmissionId');
    expect(createCall.data.kitchenStatus).toBe('PRINTED');
    // Full NEW item moved directly to created order keeping kitchenStatus = 'NEW'
    expect(h.tx.orderItem.update).toHaveBeenCalledWith({ where: { id: 102 }, data: { orderId: 901 } });
    // Source provisionalPrintedAt reset to null
    expect(h.tx.order.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 10 },
        data: expect.objectContaining({ provisionalPrintedAt: null }),
      }),
    );
    // Source QR session is NOT redirected
    expect(h.gateway.emitOrderSessionRedirected).not.toHaveBeenCalled();
    expect(h.gateway.emitTableGridSync).toHaveBeenCalledWith({ tableIds: [1, 3] });
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        createdOrderTotalAmount: 84000,
        sourceRemainingTotalAmount: 55000,
        provisionalInvalidated: true,
      }),
    );
  });

  it('S27-H03 / B01 / B02 / B03 / N01 / N02: handles NEW-only split, 100% split rejection, single-item rejection, discount block, and busy target block', async () => {
    const h = createHarness();
    const table1 = { id: 1, name: 'Bàn 01', status: 'OCCUPIED', activeOrderId: 10, qrToken: QR_A, qrRevision: 1 };
    const table3 = { id: 3, name: 'Bàn 03', status: 'AVAILABLE', activeOrderId: null, qrToken: QR_C, qrRevision: 1 };
    h.tx.diningTable.findUnique.mockImplementation(async ({ where }: { where: { id: number } }) =>
      where.id === 1 ? table1 : table3,
    );

    // Discount active -> 409 POS_DISCOUNT_MUST_BE_REMOVED_BEFORE_SPLIT_TABLE
    h.tx.order.findUnique.mockResolvedValue(
      makeOrder({ id: 10, discountId: 5, items: [makeItem({ id: 101, quantity: 2 })] }),
    );
    await expect(
      h.service.executeTableAction(10, {
        action: TableActionType.SPLIT_TO_TABLE,
        targetTableId: 3,
        reason: 'Tách đơn có giảm giá',
        items: [{ orderItemId: 101, quantity: 1 }],
      }),
    ).rejects.toMatchObject({
      constructor: ConflictException,
      response: expect.objectContaining({ code: ErrorCodes.POS_DISCOUNT_MUST_BE_REMOVED_BEFORE_SPLIT_TABLE }),
    });

    // Only 1 active unit -> 409 POS_SPLIT_REQUIRES_MULTIPLE_ITEMS
    h.tx.order.findUnique.mockResolvedValue(
      makeOrder({ id: 10, items: [makeItem({ id: 101, quantity: 1 })] }),
    );
    await expect(
      h.service.executeTableAction(10, {
        action: TableActionType.SPLIT_TO_TABLE,
        targetTableId: 3,
        reason: 'Tách đơn 1 món',
        items: [{ orderItemId: 101, quantity: 1 }],
      }),
    ).rejects.toMatchObject({
      constructor: ConflictException,
      response: expect.objectContaining({ code: ErrorCodes.POS_SPLIT_REQUIRES_MULTIPLE_ITEMS }),
    });

    // 100% selected -> 422 VALIDATION_FAILED
    h.tx.order.findUnique.mockResolvedValue(
      makeOrder({ id: 10, items: [makeItem({ id: 101, quantity: 2 })] }),
    );
    await expect(
      h.service.executeTableAction(10, {
        action: TableActionType.SPLIT_TO_TABLE,
        targetTableId: 3,
        reason: 'Tách hết',
        items: [{ orderItemId: 101, quantity: 2 }],
      }),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);

    // Qty exceeds available -> 422
    await expect(
      h.service.executeTableAction(10, {
        action: TableActionType.SPLIT_TO_TABLE,
        targetTableId: 3,
        reason: 'Tách quá SL',
        items: [{ orderItemId: 101, quantity: 3 }],
      }),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);

    // Unknown/IDOR orderItemId -> 422
    await expect(
      h.service.executeTableAction(10, {
        action: TableActionType.SPLIT_TO_TABLE,
        targetTableId: 3,
        reason: 'IDOR',
        items: [{ orderItemId: 9999, quantity: 1 }],
      }),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);

    // Target has HOLDING order -> 409 POS_TABLE_NOT_AVAILABLE
    h.tx.order.findFirst.mockImplementation(async ({ where }: { where: Record<string, unknown> }) => {
      if (where.tableId === 3 && where.tableHoldStatus === 'HOLDING') {
        return {
          id: 77,
          orderCode: 'HD-77',
          orderType: 'DINE_IN',
          status: 'PAID',
          tableId: 3,
          tableHoldStatus: 'HOLDING',
          totalAmount: new Prisma.Decimal('50000.00'),
          paidAt: new Date('2026-12-20T01:00:00.000Z'),
        };
      }
      return null;
    });
    await expect(
      h.service.executeTableAction(10, {
        action: TableActionType.SPLIT_TO_TABLE,
        targetTableId: 3,
        reason: 'Tách sang bàn giữ',
        items: [{ orderItemId: 101, quantity: 1 }],
      }),
    ).rejects.toMatchObject({
      constructor: ConflictException,
      response: expect.objectContaining({ code: ErrorCodes.POS_TABLE_NOT_AVAILABLE }),
    });

    // NEW-only split -> requireKitchenNoticePrint = false
    h.tx.order.findFirst.mockResolvedValue(null);
    const newOnlyItem = makeItem({ id: 101, quantity: 2, kitchenStatus: 'NEW' });
    h.tx.order.findUnique.mockResolvedValue(makeOrder({ id: 10, items: [newOnlyItem] }));
    h.tx.orderItem.findMany.mockResolvedValue([{ ...newOnlyItem, quantity: 1 }]);
    const newOnlyRes = await h.service.executeTableAction(10, {
      action: TableActionType.SPLIT_TO_TABLE,
      targetTableId: 3,
      reason: 'Tách món chưa gửi bếp',
      items: [{ orderItemId: 101, quantity: 1 }],
    });
    expect(newOnlyRes.requireKitchenNoticePrint).toBe(false);
    expect(newOnlyRes.kitchenTransferSlip).toBeUndefined();
  });

  it('S26-N03 / S27-N03: rejects table actions on RELEASED/NONE PAID, VOIDED, TAKEAWAY, DETACHED, and QUEUED orders', async () => {
    const h = createHarness();
    const table1 = { id: 1, name: 'Bàn 01', status: 'OCCUPIED', activeOrderId: 10, qrToken: QR_A, qrRevision: 1 };
    const table3 = { id: 3, name: 'Bàn 03', status: 'AVAILABLE', activeOrderId: null, qrToken: QR_C, qrRevision: 1 };
    h.tx.diningTable.findUnique.mockImplementation(async ({ where }: { where: { id: number } }) =>
      where.id === 1 ? table1 : table3,
    );

    // S26-N03: MOVE on PAID+RELEASED, PAID+NONE, VOIDED -> 409 POS_ORDER_NOT_ACTIVE
    for (const orderData of [
      makeOrder({ id: 10, status: 'PAID', tableHoldStatus: 'RELEASED' }),
      makeOrder({ id: 10, status: 'PAID', tableHoldStatus: 'NONE' }),
      makeOrder({ id: 10, status: 'VOIDED', tableHoldStatus: 'NONE' }),
    ]) {
      h.tx.order.findUnique.mockResolvedValue(orderData);
      await expect(
        h.service.executeTableAction(10, { action: TableActionType.MOVE, targetTableId: 3, reason: 'Thử chuyển đơn đóng' }),
      ).rejects.toMatchObject({
        constructor: ConflictException,
        response: expect.objectContaining({ code: ErrorCodes.POS_ORDER_NOT_ACTIVE }),
      });
    }

    // S27-N03: SPLIT_TO_TABLE on TAKEAWAY, DETACHED, QUEUED, PAID, VOIDED -> 409 POS_ORDER_NOT_ACTIVE
    for (const orderData of [
      makeOrder({ id: 10, orderType: 'TAKEAWAY', tableId: null, takeawayNumber: 1, items: [makeItem({ quantity: 2 })] }),
      makeOrder({ id: 10, tableSeatState: 'DETACHED', items: [makeItem({ quantity: 2 })] }),
      makeOrder({ id: 10, tableSeatState: 'QUEUED', items: [makeItem({ quantity: 2 })] }),
      makeOrder({ id: 10, status: 'PAID', tableHoldStatus: 'NONE', items: [makeItem({ quantity: 2 })] }),
      makeOrder({ id: 10, status: 'VOIDED', items: [makeItem({ quantity: 2 })] }),
    ]) {
      h.tx.order.findUnique.mockResolvedValue(orderData);
      await expect(
        h.service.executeTableAction(10, {
          action: TableActionType.SPLIT_TO_TABLE,
          targetTableId: 3,
          reason: 'Thử tách đơn không hợp lệ',
          items: [{ orderItemId: 101, quantity: 1 }],
        }),
      ).rejects.toMatchObject({
        constructor: ConflictException,
        response: expect.objectContaining({ code: ErrorCodes.POS_ORDER_NOT_ACTIVE }),
      });
    }
  });
});
