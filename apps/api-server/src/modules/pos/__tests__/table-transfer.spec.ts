import { ConflictException, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runWithRequestContext } from '../../../common/context/request-context';
import { verifyTableGuestSessionToken } from '../../../common/security/table-qr-session.util';
import { verifyTakeawayGuestSessionToken } from '../../../common/security/takeaway-qr.util';
import { TableTransferService } from '../table-transfer.service';

const sourceTable = { id: 1, name: 'Bàn 01', status: 'OCCUPIED', activeOrderId: 42, qrToken: 'a'.repeat(64), qrRevision: 1 };
const targetTable = { id: 7, name: 'Bàn 07', status: 'AVAILABLE', activeOrderId: null, qrToken: 'b'.repeat(64), qrRevision: 1 };

function createHarness() {
  const lockSql: string[] = [];
  let takeawaySequence = 0;
  const tx = {
    $executeRaw: vi.fn(async () => 1),
    $queryRaw: vi.fn(async (strings: TemplateStringsArray) => {
      const sql = strings.raw.join('');
      lockSql.push(sql);
      if (sql.includes('INSERT INTO takeaway_sequences')) return [{ takeawayNumber: ++takeawaySequence }];
      return [];
    }),
    order: {
      findUnique: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    orderItem: { updateMany: vi.fn() },
    diningTable: { findUnique: vi.fn(), update: vi.fn() },
  };
  let transactionCommitted = false;
  const prisma = {
    $transaction: vi.fn(async (operation: (client: typeof tx) => Promise<unknown>) => {
      const result = await operation(tx);
      transactionCommitted = true;
      return result;
    }),
  };
  const gateway = {
    emitOrderSessionRedirected: vi.fn(() => expect(transactionCommitted).toBe(true)),
    emitTableOrderNotice: vi.fn(() => expect(transactionCommitted).toBe(true)),
    emitTableGridSync: vi.fn(() => expect(transactionCommitted).toBe(true)),
  };
  return {
    tx,
    prisma,
    gateway,
    lockSql,
    service: new TableTransferService(prisma as never, gateway as never),
    tables: { sourceTable, targetTable },
  };
}

describe('TableTransferService', () => {
  afterEach(() => vi.useRealTimers());

  it.each([
    ['standard labels', 'Bàn 01', 'Bàn 07'],
    ['labels with display separators', 'Bàn "01"\nKhu A\u0085Tầng 2', 'Bàn 07\r\nKhu B\u2028Trong nhà'],
  ])('moves an open order, prints its notice and logs one event for %s', async (_case, fromLabel, toLabel) => {
    const harness = createHarness();
    harness.tx.order.findUnique
      .mockResolvedValueOnce({ id: 42, orderType: 'DINE_IN', tableId: 1 })
      .mockResolvedValueOnce({
        id: 42,
        orderCode: 'HD-20261107-0007',
        orderType: 'DINE_IN',
        tableId: 1,
        status: 'SERVING',
        tableTransferLogs: [],
        table: { id: 1, name: fromLabel },
        items: [{
          kitchenStatus: 'PRINTED',
          product: { station: 'COMBO', comboParents: [
            { childProduct: { station: 'BEP_NAU' } },
            { childProduct: { station: 'PHA_CHE' } },
          ] },
        }],
      });
    harness.tx.diningTable.findUnique.mockImplementation(async ({ where }: { where: { id: number } }) => where.id === 7
      ? { ...targetTable, name: toLabel }
      : { ...sourceTable, name: fromLabel });

    const log = vi.spyOn(Logger.prototype, 'log').mockImplementationOnce(() => undefined);
    const requestId = 'ad8ed048-2865-450a-9cae-ecd798715942';
    const result = await runWithRequestContext({
      requestId, ipAddress: '127.0.0.1', deviceLabel: 'POS lab', userAgent: null,
    }, () => harness.service.executeTableAction(42, {
      action: 'MOVE', targetTableId: 7, reason: 'Khách đổi bàn',
    }, 3));
    const events = log.mock.calls.map(([message]) => message);
    log.mockRestore();

    expect(events).toHaveLength(1);
    expect(events[0]).not.toMatch(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u);
    expect(JSON.parse(events[0])).toEqual({
      event: 'pos.table_transfer',
      requestId,
      orderId: 42,
      action: 'MOVE',
      fromTableId: 1,
      toTableId: 7,
      fromTableLabel: fromLabel,
      toTableLabel: toLabel,
      userId: 3,
    });

    expect(harness.lockSql[0]).toContain('FROM orders');
    expect(harness.lockSql[1]).toContain('FROM dining_tables');
    expect(result).toMatchObject({
      action: 'MOVE',
      requireKitchenNoticePrint: true,
      kitchenTransferSlip: {
        orderCode: 'HD-20261107-0007',
        fromLabel,
        toLabel,
        affectedStations: ['BEP_NAU', 'PHA_CHE'],
      },
    });
    expect(harness.gateway.emitOrderSessionRedirected).toHaveBeenCalledWith(42, expect.objectContaining({
      newActiveOrderId: 42,
      newTableLabel: toLabel,
      targetQrToken: targetTable.qrToken,
      targetOrderMode: 'DINE_IN',
      guestSessionToken: expect.stringMatching(/^[a-f0-9]{64}$/),
    }));
    const redirectPayload = harness.gateway.emitOrderSessionRedirected.mock.calls[0]?.[1] as { guestSessionToken?: string };
    expect(verifyTableGuestSessionToken(redirectPayload.guestSessionToken, 42, 7, 1)).toBe(true);
    expect(harness.gateway.emitTableOrderNotice).toHaveBeenCalledWith(
      7,
      expect.objectContaining({
        orderId: 42,
        tableId: 7,
        kind: 'GUEST_ORDER_CREATED',
        orderStatus: 'SERVING',
      }),
    );
  });

  it('should reject moving an order to a table that is already occupied', async () => {
    const harness = createHarness();
    harness.tx.order.findUnique
      .mockResolvedValueOnce({ id: 42, orderType: 'DINE_IN', tableId: 1 })
      .mockResolvedValueOnce({
        id: 42, orderCode: 'HD-20261107-0007', orderType: 'DINE_IN', tableId: 1,
        status: 'SERVING', tableTransferLogs: [], table: { id: 1, name: 'Bàn 01' }, items: [],
      });
    harness.tx.diningTable.findUnique.mockImplementation(async ({ where }: { where: { id: number } }) => where.id === 7
      ? { ...targetTable, status: 'OCCUPIED', activeOrderId: 99 }
      : { ...sourceTable });

    const failure = await harness.service.executeTableAction(42, {
      action: 'MOVE', targetTableId: 7, reason: 'Khách đổi bàn',
    }).catch((error: unknown) => error as ConflictException);

    expect(failure).toBeInstanceOf(ConflictException);
    expect(failure.getResponse()).toMatchObject({ code: 'POS_TABLE_NOT_AVAILABLE' });
    expect(harness.tx.order.update).not.toHaveBeenCalled();
  });

  it.each([
    targetTable,
    { ...targetTable, status: 'OCCUPIED', activeOrderId: 99 },
  ])('rejects takeaway SWAP to $status without mutations or realtime events', async (target) => {
    const { service, tx, gateway } = createHarness();
    tx.order.findUnique.mockResolvedValue({
      id: 42, orderType: 'TAKEAWAY', tableId: null, takeawayNumber: 5, status: 'SERVING', items: [],
    });
    tx.diningTable.findUnique.mockResolvedValue(target);

    const failure = await service.executeTableAction(42, {
      action: 'SWAP', targetTableId: target.id, reason: 'Đổi bàn',
    }).catch((error: unknown) => error as ConflictException);

    expect(failure).toBeInstanceOf(ConflictException);
    expect(failure.getStatus()).toBe(409);
    expect(failure.getResponse()).toMatchObject({ code: 'POS_TAKEAWAY_CANNOT_SWAP' });
    expect(tx.order.update).not.toHaveBeenCalled();
    expect(tx.order.updateMany).not.toHaveBeenCalled();
    expect(tx.orderItem.updateMany).not.toHaveBeenCalled();
    expect(tx.diningTable.update).not.toHaveBeenCalled();
    for (const emit of Object.values(gateway)) expect(emit).not.toHaveBeenCalled();
  });

  it('should merge a takeaway order into an occupied table and clear generated takeaway item labels', async () => {
    const harness = createHarness();
    const source = {
      id: 42,
      orderCode: 'HD-20261107-0007',
      orderType: 'TAKEAWAY',
      tableId: null,
      takeawayNumber: 5,
      status: 'SERVING',
      totalAmount: new Prisma.Decimal('50.00'),
      tableTransferLogs: [],
      table: null,
      items: [{ kitchenStatus: 'PRINTED', product: { station: 'BEP_NAU', comboParents: [] } }],
    };
    const targetOrder = {
      id: 99,
      orderType: 'DINE_IN',
      tableId: 7,
      status: 'SERVING',
      totalAmount: new Prisma.Decimal('200.00'),
      tableTransferLogs: [],
    };
    harness.tx.order.findUnique
      .mockResolvedValueOnce({ id: 42, orderType: 'TAKEAWAY', tableId: null, takeawayNumber: 5 })
      .mockResolvedValueOnce(source)
      .mockResolvedValueOnce(targetOrder);
    harness.tx.diningTable.findUnique.mockResolvedValue({
      id: 7,
      name: 'Bàn 07',
      status: 'OCCUPIED',
      activeOrderId: 99,
    });

    const result = await harness.service.executeTableAction(42, {
      action: 'MERGE', targetTableId: 7, reason: 'Gộp đơn mang về vào bàn',
    });

    expect(harness.tx.orderItem.updateMany).toHaveBeenCalledWith({
      where: { orderId: 42 },
      data: { orderId: 99, isTakeaway: false },
    });
    expect(result).toMatchObject({
      action: 'MERGE',
      sourceTableId: null,
      targetTableId: 7,
      requireKitchenNoticePrint: true,
      kitchenTransferSlip: {
        orderCode: 'HD-20261107-0007',
        fromLabel: 'Mang về #05',
        toLabel: 'Bàn 07',
        affectedStations: ['BEP_NAU'],
      },
    });
  });

  it('should merge all source items without changing their kitchen status', async () => {
    const harness = createHarness();
    const source = {
      id: 42,
      orderCode: 'HD-20261107-0007',
      orderType: 'DINE_IN',
      tableId: 1,
      status: 'SERVING',
      totalAmount: new Prisma.Decimal('50.00'),
      tableTransferLogs: [],
      table: { id: 1, name: 'Bàn 01' },
      items: [{ kitchenStatus: 'PRINTED', product: { station: 'BEP_NAU', comboParents: [] } }],
    };
    const targetOrder = {
      id: 99,
      orderType: 'DINE_IN',
      tableId: 7,
      status: 'SERVING',
      totalAmount: new Prisma.Decimal('200.00'),
      tableTransferLogs: [],
    };
    harness.tx.order.findUnique
      .mockResolvedValueOnce({ id: 42, orderType: 'DINE_IN', tableId: 1 })
      .mockResolvedValueOnce(source)
      .mockResolvedValueOnce(targetOrder);
    harness.tx.diningTable.findUnique.mockImplementation(async ({ where }: { where: { id: number } }) => where.id === 7
      ? { ...targetTable, status: 'OCCUPIED', activeOrderId: 99 }
      : { ...sourceTable });

    const result = await harness.service.executeTableAction(42, {
      action: 'MERGE', targetTableId: 7, reason: 'Khách muốn ngồi chung',
    });

    expect(harness.tx.orderItem.updateMany).toHaveBeenCalledWith({
      where: { orderId: 42 }, data: { orderId: 99 },
    });
    expect(harness.tx.order.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 99 }, data: expect.objectContaining({ totalAmount: new Prisma.Decimal('250.00') }),
    }));
    expect(result).toMatchObject({ action: 'MERGE', sourceTableId: 1, targetTableId: 7, requireKitchenNoticePrint: true });
    expect(harness.gateway.emitOrderSessionRedirected).toHaveBeenCalledWith(42, expect.objectContaining({
      newActiveOrderId: 99,
      targetQrToken: targetTable.qrToken,
      targetOrderMode: 'DINE_IN',
      guestSessionToken: expect.stringMatching(/^[a-f0-9]{64}$/),
    }));
    expect(harness.gateway.emitTableOrderNotice).toHaveBeenCalledWith(
      7,
      expect.objectContaining({
        orderId: 99,
        tableId: 7,
        kind: 'TABLE_MERGED_INTO',
        sourceTableLabel: 'Bàn 01',
        targetTableLabel: 'Bàn 07',
      }),
      99,
    );
  });

  it('should swap active orders safely and redirect both customer sessions', async () => {
    const harness = createHarness();
    const orders = new Map<number, { tableId: number; status: string; tableTransferLogs: unknown[] }>([
      [42, { tableId: 1, status: 'SERVING', tableTransferLogs: [] }],
      [99, { tableId: 7, status: 'SERVING', tableTransferLogs: [] }],
    ]);
    const source = {
      id: 42, orderCode: 'HD-20261107-0007', orderType: 'DINE_IN', tableId: 1, status: 'SERVING',
      tableTransferLogs: [], table: { id: 1, name: 'Bàn 01' },
      items: [{ kitchenStatus: 'PRINTED', product: { station: 'BEP_NAU', comboParents: [] } }],
    };
    const targetOrder = {
      id: 99, orderCode: 'HD-20261107-0008', orderType: 'DINE_IN', tableId: 7, status: 'SERVING', tableTransferLogs: [],
      items: [{ kitchenStatus: 'PRINTED', product: { station: 'PHA_CHE', comboParents: [] } }],
    };
    harness.tx.order.findUnique
      .mockResolvedValueOnce({ id: 42, orderType: 'DINE_IN', tableId: 1 })
      .mockResolvedValueOnce(source)
      .mockResolvedValueOnce(targetOrder);
    harness.tx.diningTable.findUnique.mockImplementation(async ({ where }: { where: { id: number } }) => where.id === 7
      ? { ...targetTable, status: 'OCCUPIED', activeOrderId: 99 }
      : { ...sourceTable });
    harness.tx.order.updateMany.mockImplementation(async ({ where, data }: {
      where: { id: { in: number[] } };
      data: Record<string, unknown>;
    }) => {
      for (const id of where.id.in) orders.set(id, { ...orders.get(id)!, ...data } as { tableId: number; status: string; tableTransferLogs: unknown[] });
      return { count: where.id.in.length };
    });
    harness.tx.order.update.mockImplementation(async ({ where, data }: {
      where: { id: number };
      data: Record<string, unknown>;
    }) => {
      const next = { ...orders.get(where.id)!, ...data } as { tableId: number; status: string; tableTransferLogs: unknown[] };
      if (activeStatus(next.status) && [...orders.entries()].some(([id, other]) => id !== where.id && activeStatus(other.status) && other.tableId === next.tableId)) {
        throw new Error('idx_one_active_order_per_table violation');
      }
      orders.set(where.id, next);
      return { id: where.id, ...next };
    });

    const result = await harness.service.executeTableAction(42, {
      action: 'SWAP', targetTableId: 7, reason: 'Khách đổi bàn',
    });

    expect(orders.get(42)?.tableId).toBe(7);
    expect(orders.get(99)?.tableId).toBe(1);
    expect(result.kitchenTransferSlip?.affectedStations).toEqual(['BEP_NAU', 'PHA_CHE']);
    expect(harness.gateway.emitOrderSessionRedirected).toHaveBeenCalledTimes(2);
    expect(harness.gateway.emitOrderSessionRedirected).toHaveBeenNthCalledWith(1, 42, expect.objectContaining({
      newActiveOrderId: 42,
      targetQrToken: targetTable.qrToken,
      targetOrderMode: 'DINE_IN',
    }));
    expect(harness.gateway.emitOrderSessionRedirected).toHaveBeenNthCalledWith(2, 99, expect.objectContaining({
      newActiveOrderId: 99,
      targetQrToken: sourceTable.qrToken,
      targetOrderMode: 'DINE_IN',
    }));
    expect(harness.gateway.emitTableOrderNotice).toHaveBeenCalledWith(
      1,
      expect.objectContaining({ orderId: 99, kind: 'GUEST_ORDER_CREATED', orderStatus: 'SERVING' }),
    );
    expect(harness.gateway.emitTableOrderNotice).toHaveBeenCalledWith(
      7,
      expect.objectContaining({ orderId: 42, kind: 'GUEST_ORDER_CREATED', orderStatus: 'SERVING' }),
    );
  });

  it('should reject merging an order into its own table', async () => {
    const harness = createHarness();
    const order = {
      id: 42, orderCode: 'HD-20261107-0007', orderType: 'DINE_IN', tableId: 1,
      status: 'SERVING', totalAmount: new Prisma.Decimal('100.00'), tableTransferLogs: [],
      table: { id: 1, name: 'Bàn 01' }, items: [],
    };
    harness.tx.order.findUnique
      .mockResolvedValueOnce({ id: 42, orderType: 'DINE_IN', tableId: 1 })
      .mockResolvedValueOnce(order);
    harness.tx.diningTable.findUnique.mockResolvedValue({ ...sourceTable });

    const failure = await harness.service.executeTableAction(42, {
      action: 'MERGE', targetTableId: 1, reason: 'Gộp cùng bàn',
    }).catch((error: unknown) => error as ConflictException);

    expect(failure).toBeInstanceOf(ConflictException);
    expect(failure.getResponse()).toMatchObject({ code: 'POS_TABLE_NOT_OCCUPIED' });
    expect(harness.tx.order.update).not.toHaveBeenCalled();
  });

  it('should validate a table action request before opening a transaction', async () => {
    const harness = createHarness();

    const failure = await harness.service.executeTableAction(42, {
      action: 'INVALID', targetTableId: 7, reason: 'Invalid action',
    } as never).catch((error: unknown) => error as Error);

    expect(failure).toMatchObject({ status: 422 });
    expect(harness.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('should reject swapping when the source table is pending', async () => {
    const harness = createHarness();
    harness.tx.order.findUnique
      .mockResolvedValueOnce({ id: 42, orderType: 'DINE_IN', tableId: 1 })
      .mockResolvedValueOnce({
        id: 42, orderCode: 'HD-20261107-0007', orderType: 'DINE_IN', tableId: 1,
        status: 'PENDING', tableTransferLogs: [], table: { id: 1, name: 'Bàn 01' }, items: [],
      });
    harness.tx.diningTable.findUnique.mockImplementation(async ({ where }: { where: { id: number } }) => where.id === 7
      ? { id: 7, name: 'Bàn 07', status: 'OCCUPIED', activeOrderId: 99 }
      : { ...sourceTable, status: 'PENDING' });

    const failure = await harness.service.executeTableAction(42, {
      action: 'SWAP', targetTableId: 7, reason: 'Đổi bàn',
    }).catch((error: unknown) => error as ConflictException);

    expect(failure.getResponse()).toMatchObject({ code: 'POS_TABLE_NOT_OCCUPIED' });
  });

  it('should reject swapping when the destination order is no longer serving', async () => {
    const harness = createHarness();
    harness.tx.order.findUnique
      .mockResolvedValueOnce({ id: 42, orderType: 'DINE_IN', tableId: 1 })
      .mockResolvedValueOnce({
        id: 42, orderCode: 'HD-20261107-0007', orderType: 'DINE_IN', tableId: 1,
        status: 'SERVING', tableTransferLogs: [], table: { id: 1, name: 'Bàn 01' }, items: [],
      })
      .mockResolvedValueOnce({ id: 99, tableId: 7, status: 'PAID', items: [] });
    harness.tx.diningTable.findUnique.mockImplementation(async ({ where }: { where: { id: number } }) => where.id === 7
      ? { ...targetTable, status: 'OCCUPIED', activeOrderId: 99 }
      : { ...sourceTable });

    const failure = await harness.service.executeTableAction(42, {
      action: 'SWAP', targetTableId: 7, reason: 'Đổi bàn',
    }).catch((error: unknown) => error as ConflictException);

    expect(failure.getResponse()).toMatchObject({ code: 'POS_ORDER_NOT_ACTIVE' });
  });

  it('should assign a takeaway order to a dine-in table and clear generated takeaway item labels', async () => {
    const harness = createHarness();
    harness.tx.order.findUnique
      .mockResolvedValueOnce({ id: 42, orderType: 'TAKEAWAY', tableId: null, takeawayNumber: 3 })
      .mockResolvedValueOnce({
        id: 42,
        orderCode: 'HD-20261107-0007',
        orderType: 'TAKEAWAY',
        tableId: null,
        takeawayNumber: 3,
        status: 'SERVING',
        tableTransferLogs: [],
        table: null,
        items: [{ kitchenStatus: 'PRINTED', product: { station: 'PHA_CHE', comboParents: [] } }],
      });
    harness.tx.diningTable.findUnique.mockResolvedValue({ ...targetTable });

    const result = await harness.service.executeTableAction(42, {
      action: 'MOVE', targetTableId: 7, reason: 'Khách đổi ý ngồi tại bàn',
    });

    expect(harness.tx.orderItem.updateMany).toHaveBeenCalledWith({
      where: { orderId: 42 },
      data: { isTakeaway: false },
    });
    expect(harness.tx.order.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 42 },
      data: expect.objectContaining({
        orderType: 'DINE_IN',
        tableId: 7,
        takeawayNumber: null,
      }),
    }));
    expect(harness.tx.diningTable.update).toHaveBeenCalledWith({
      where: { id: 7 },
      data: { status: 'OCCUPIED', activeOrderId: 42 },
    });
    expect(result).toMatchObject({
      action: 'MOVE',
      sourceTableId: null,
      targetTableId: 7,
      requireKitchenNoticePrint: true,
      kitchenTransferSlip: {
        orderCode: 'HD-20261107-0007',
        fromLabel: 'Mang về #03',
        toLabel: 'Bàn 07',
        affectedStations: ['PHA_CHE'],
      },
    });
  });

  it('should convert a dine-in order to takeaway (TO_TAKEAWAY), free the table, and allocate a daily takeaway number', async () => {
    const harness = createHarness();
    harness.tx.order.findUnique
      .mockResolvedValueOnce({ id: 42, orderType: 'DINE_IN', tableId: 1, takeawayNumber: null })
      .mockResolvedValueOnce({
        id: 42,
        orderCode: 'HD-20261107-0007',
        orderType: 'DINE_IN',
        tableId: 1,
        takeawayNumber: null,
        status: 'SERVING',
        tableTransferLogs: [],
        table: { id: 1, name: 'Bàn 01' },
        items: [{ kitchenStatus: 'PRINTED', product: { station: 'BEP_NAU', comboParents: [] } }],
      });
    harness.tx.diningTable.findUnique.mockResolvedValue({ ...sourceTable });

    const result = await harness.service.executeTableAction(42, {
      action: 'TO_TAKEAWAY', targetTableId: null, reason: 'Khách ăn không hết xin gói mang về',
    });

    expect(harness.tx.orderItem.updateMany).toHaveBeenCalledWith({
      where: { orderId: 42 },
      data: { isTakeaway: false },
    });
    expect(harness.tx.order.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 42 },
      data: expect.objectContaining({
        orderType: 'TAKEAWAY',
        tableId: null,
        takeawayNumber: 1,
      }),
    }));
    expect(harness.tx.diningTable.update).toHaveBeenCalledWith({
      where: { id: 1 },
      data: { status: 'AVAILABLE', activeOrderId: null },
    });
    expect(result).toMatchObject({
      action: 'TO_TAKEAWAY',
      sourceTableId: 1,
      targetTableId: null,
      takeawayNumber: 1,
      requireKitchenNoticePrint: true,
      kitchenTransferSlip: {
        orderCode: 'HD-20261107-0007',
        fromLabel: 'Bàn 01',
        toLabel: 'Mang về #01',
        affectedStations: ['BEP_NAU'],
      },
    });
    expect(harness.gateway.emitOrderSessionRedirected).toHaveBeenCalledWith(42, expect.objectContaining({
      newActiveOrderId: 42,
      targetOrderMode: 'TAKEAWAY',
      guestSessionToken: expect.stringMatching(/^[a-f0-9]{64}$/),
    }));
    const toTakeawayPayload = harness.gateway.emitOrderSessionRedirected.mock.calls[0]?.[1] as { guestSessionToken?: string };
    expect(verifyTakeawayGuestSessionToken(toTakeawayPayload.guestSessionToken, 42, 'HD-20261107-0007')).toBe(true);
  });

  it('should reject table actions when the source table no longer points to the order', async () => {
    const harness = createHarness();
    harness.tx.order.findUnique
      .mockResolvedValueOnce({ id: 42, orderType: 'DINE_IN', tableId: 1 })
      .mockResolvedValueOnce({
        id: 42, orderCode: 'HD-20261107-0007', orderType: 'DINE_IN', tableId: 1,
        status: 'SERVING', tableTransferLogs: [], table: { id: 1, name: 'Bàn 01' }, items: [],
      });
    harness.tx.diningTable.findUnique.mockImplementation(async ({ where }: { where: { id: number } }) => where.id === 7
      ? { ...targetTable }
      : { ...sourceTable, activeOrderId: 99 });

    const failure = await harness.service.executeTableAction(42, {
      action: 'MOVE', targetTableId: 7, reason: 'Chuyển bàn',
    }).catch((error: unknown) => error as ConflictException);

    expect(failure.getResponse()).toMatchObject({ code: 'POS_CONCURRENT_MODIFICATION' });
  });

  it('should reject merging into a table that is not occupied', async () => {
    const harness = createHarness();
    harness.tx.order.findUnique
      .mockResolvedValueOnce({ id: 42, orderType: 'DINE_IN', tableId: 1 })
      .mockResolvedValueOnce({
        id: 42, orderCode: 'HD-20261107-0007', orderType: 'DINE_IN', tableId: 1,
        status: 'SERVING', tableTransferLogs: [], table: { id: 1, name: 'Bàn 01' }, items: [],
      });
    harness.tx.diningTable.findUnique.mockImplementation(async ({ where }: { where: { id: number } }) => where.id === 7
      ? { id: 7, name: 'Bàn 07', status: 'AVAILABLE', activeOrderId: null }
      : { ...sourceTable });

    const failure = await harness.service.executeTableAction(42, {
      action: 'MERGE', targetTableId: 7, reason: 'Gộp đơn',
    }).catch((error: unknown) => error as ConflictException);

    expect(failure.getResponse()).toMatchObject({ code: 'POS_TABLE_NOT_OCCUPIED' });
  });

  it('should reject merging into an order that is no longer active', async () => {
    const harness = createHarness();
    harness.tx.order.findUnique
      .mockResolvedValueOnce({ id: 42, orderType: 'DINE_IN', tableId: 1 })
      .mockResolvedValueOnce({
        id: 42, orderCode: 'HD-20261107-0007', orderType: 'DINE_IN', tableId: 1,
        status: 'SERVING', tableTransferLogs: [], table: { id: 1, name: 'Bàn 01' }, items: [],
      })
      .mockResolvedValueOnce({ id: 99, tableId: 7, status: 'PAID' });
    harness.tx.diningTable.findUnique.mockImplementation(async ({ where }: { where: { id: number } }) => where.id === 7
      ? { ...targetTable, status: 'OCCUPIED', activeOrderId: 99 }
      : { ...sourceTable });

    const failure = await harness.service.executeTableAction(42, {
      action: 'MERGE', targetTableId: 7, reason: 'Gộp đơn',
    }).catch((error: unknown) => error as ConflictException);

    expect(failure.getResponse()).toMatchObject({ code: 'POS_ORDER_NOT_ACTIVE' });
  });

  it('snapshots LETTER format on TO_TAKEAWAY (#E for 21) and clears takeawayLabelFormat when MOVEing TAKEAWAY to DINE_IN (Hard Invariant 2)', async () => {
    const harness = createHarness();
    (harness.tx as Record<string, unknown>).masterData = {
      findUnique: vi.fn().mockResolvedValue({
        metadata: { takeawayLabelFormat: 'LETTER' },
      }),
    };
    let seq = 20;
    harness.tx.$queryRaw = vi.fn(async (strings: TemplateStringsArray) => {
      const sql = strings.raw.join('');
      if (sql.includes('INSERT INTO takeaway_sequences')) return [{ takeawayNumber: ++seq }];
      return [];
    }) as never;

    // 1. TO_TAKEAWAY at #21 -> Mang về #E with LETTER snapshot
    harness.tx.order.findUnique
      .mockResolvedValueOnce({ id: 42, orderType: 'DINE_IN', tableId: 1 })
      .mockResolvedValueOnce({
        id: 42,
        orderCode: 'HD-20261127-0042',
        orderType: 'DINE_IN',
        tableId: 1,
        status: 'SERVING',
        tableTransferLogs: [],
        table: { id: 1, name: 'Bàn 01' },
        items: [{ kitchenStatus: 'PRINTED', product: { station: 'BEP_NAU' } }],
      });
    harness.tx.diningTable.findUnique.mockResolvedValue({ ...sourceTable });

    const toTakeawayResult = await harness.service.executeTableAction(42, {
      action: 'TO_TAKEAWAY',
      reason: 'Khách đổi mang về',
    }, 3);

    expect(toTakeawayResult).toMatchObject({
      action: 'TO_TAKEAWAY',
      takeawayNumber: 21,
      takeawayLabelFormat: 'LETTER',
      kitchenTransferSlip: { toLabel: 'Mang về #E' },
    });
    expect(harness.tx.order.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          orderType: 'TAKEAWAY',
          tableId: null,
          takeawayNumber: 21,
          takeawayLabelFormat: 'LETTER',
        }),
      }),
    );

    // 2. MOVE takeaway order -> physical table Bàn 07 clears takeawayNumber & takeawayLabelFormat (Hard Invariant 2)
    harness.tx.order.findUnique
      .mockResolvedValueOnce({ id: 55, orderType: 'TAKEAWAY', tableId: null })
      .mockResolvedValueOnce({
        id: 55,
        orderCode: 'HD-20261127-0055',
        orderType: 'TAKEAWAY',
        tableId: null,
        takeawayNumber: 5,
        takeawayLabelFormat: 'LETTER',
        status: 'SERVING',
        tableTransferLogs: [],
        table: null,
        items: [{ kitchenStatus: 'PRINTED', product: { station: 'PHA_CHE' } }],
      });
    harness.tx.diningTable.findUnique.mockResolvedValue({ ...targetTable });

    const moveToTableResult = await harness.service.executeTableAction(55, {
      action: 'MOVE',
      targetTableId: 7,
      reason: 'Khách ngồi lại bàn 07',
    }, 3);

    expect(moveToTableResult).toMatchObject({
      action: 'MOVE',
      targetTableId: 7,
      kitchenTransferSlip: { fromLabel: 'Mang về #AA', toLabel: 'Bàn 07' },
    });
    expect(harness.tx.order.update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { id: 55 },
        data: expect.objectContaining({
          orderType: 'DINE_IN',
          tableId: 7,
          takeawayNumber: null,
          takeawayLabelFormat: null,
        }),
      }),
    );
  });
});

function activeStatus(status: string): boolean {
  return status === 'PENDING' || status === 'SERVING';
}
