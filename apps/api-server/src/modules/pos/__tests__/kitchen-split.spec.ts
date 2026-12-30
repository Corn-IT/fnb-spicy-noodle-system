import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cancellationSlips } from '../helpers/pos-shared.helper';
import { KitchenSplitService } from '../kitchen-split.service';

function createHarness(order: Record<string, unknown>) {
  const lockSql: string[] = [];
  const tx = {
    $queryRaw: vi.fn(async (strings: TemplateStringsArray) => {
      lockSql.push(strings.raw.join(''));
      return [];
    }),
    order: {
      findUnique: vi.fn().mockResolvedValue(order),
      update: vi.fn(),
    },
    orderItem: {
      aggregate: vi.fn().mockResolvedValue({ _max: { batchNo: null } }),
      updateMany: vi.fn(),
    },
    comboItem: { findMany: vi.fn().mockResolvedValue([]) },
    diningTable: { update: vi.fn() },
  };
  let transactionCommitted = false;
  const prisma = {
    order: { findUnique: tx.order.findUnique },
    comboItem: { findMany: tx.comboItem.findMany },
    $transaction: vi.fn(async (operation: (client: typeof tx) => Promise<unknown>) => {
      const result = await operation(tx);
      transactionCommitted = true;
      return result;
    }),
  };
  const gateway = {
    emitOrderStatusUpdated: vi.fn(() => expect(transactionCommitted).toBe(true)),
    emitTableGridSync: vi.fn(() => expect(transactionCommitted).toBe(true)),
  };
  return {
    tx,
    prisma,
    gateway,
    lockSql,
    service: new KitchenSplitService(prisma as never, gateway as never),
  };
}

describe('KitchenSplitService', () => {
  afterEach(() => vi.useRealTimers());

  it('should return an idempotent response with no batch when there are no NEW items', async () => {
    const harness = createHarness({ id: 42, status: 'SERVING', tableId: 7, items: [] });

    await expect(harness.service.splitKitchen(42)).resolves.toMatchObject({
      batchNo: null,
      tickets: [],
      message: 'Không có món mới cần tách',
    });
    expect(harness.lockSql[0]).toContain('FROM orders');
    expect(harness.tx.orderItem.updateMany).not.toHaveBeenCalled();
  });

  it('should split only NEW order items and number the next add-on batch', async () => {
    const harness = createHarness({
      id: 42,
      orderCode: 'HD-20261107-0007',
      status: 'SERVING',
      tableId: 7,
      tableTransferLogs: [{ fromTable: 'Bàn 01', toTable: 'Bàn 07' }],
      items: [{
        id: 3,
        productId: 11,
        quantity: 2,
        kitchenStatus: 'NEW',
        modifiersSnapshot: [{ name: 'Cấp độ 3' }],
        itemNote: 'Ít cay',
        product: { id: 11, name: 'Mì bò', station: 'BEP_NAU' },
      }],
    });
    harness.tx.orderItem.aggregate.mockResolvedValue({ _max: { batchNo: 1 } });

    const result = await harness.service.splitKitchen(42);

    expect(harness.tx.order.findUnique).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 42 },
      include: { items: expect.objectContaining({ where: { kitchenStatus: 'NEW' } }) },
    }));
    expect(result.tickets).toEqual([expect.objectContaining({
      station: 'BEP_NAU',
      batchNo: 2,
      batchLabel: '[GỌI THÊM - LƯỢT 2]',
      transferNotice: '[GHI CHÚ ĐỔI BÀN: Chuyển từ Bàn 01 sang Bàn 07]',
      items: [{
        name: 'Mì bò',
        qty: 2,
        modifiers: ['Cấp độ 3'],
        modifierDetails: [{ name: 'Cấp độ 3', quantity: 1 }],
        note: 'Ít cay',
      }],
    })]);
    expect(harness.tx.orderItem.updateMany).toHaveBeenCalledWith({
      where: { id: { in: [3] }, kitchenStatus: 'NEW' },
      data: { kitchenStatus: 'PRINTED', batchNo: 2 },
    });
    expect(harness.gateway.emitOrderStatusUpdated).toHaveBeenCalledWith(42, {
      status: 'SERVING',
      message: 'Bếp đang chế biến',
    });
  });

  it('should retain the transfer route note without the generated takeaway label after MOVE', async () => {
    const harness = createHarness({
      id: 42,
      orderCode: 'HD-20261107-0008',
      orderType: 'DINE_IN',
      status: 'SERVING',
      tableId: 7,
      tableTransferLogs: [{ action: 'MOVE', fromTable: 'Mang về #03', toTable: 'Bàn 07', timestamp: '2026-11-07T10:00:00.000Z' }],
      items: [{
        id: 4,
        productId: 11,
        quantity: 1,
        kitchenStatus: 'NEW',
        isTakeaway: false,
        modifiersSnapshot: [],
        itemNote: null,
        product: { id: 11, name: 'Mì bò', station: 'BEP_NAU' },
      }],
    });

    const result = await harness.service.splitKitchen(42);

    expect(result.tickets[0]).toMatchObject({
      transferNotice: '[GHI CHÚ ĐỔI BÀN: Chuyển từ Mang về #03 sang Bàn 07]',
      items: [{ name: 'Mì bò', qty: 1, note: '' }],
    });
    expect(result.tickets[0]?.items[0]).not.toHaveProperty('isTakeaway');
  });

  it('should keep batch numbers increasing after a previously printed batch was cancelled', async () => {
    const harness = createHarness({
      id: 42,
      orderCode: 'HD-20261107-0007',
      status: 'SERVING',
      tableId: 7,
      tableTransferLogs: [],
      items: [{
        id: 9,
        productId: 11,
        quantity: 1,
        kitchenStatus: 'NEW',
        modifiersSnapshot: [],
        itemNote: null,
        product: { id: 11, name: 'Mì bò', station: 'BEP_NAU' },
      }],
    });
    harness.tx.orderItem.aggregate.mockResolvedValue({ _max: { batchNo: 1 } });

    const result = await harness.service.splitKitchen(42);

    expect(harness.tx.orderItem.aggregate).toHaveBeenCalledWith({
      where: { orderId: 42, kitchenStatus: { in: ['PRINTED', 'CANCELLED'] } },
      _max: { batchNo: true },
    });
    expect(result.batchNo).toBe(2);
    expect(result.tickets[0]?.batchLabel).toBe('[GỌI THÊM - LƯỢT 2]');
    expect(harness.tx.orderItem.updateMany).toHaveBeenCalledWith({
      where: { id: { in: [9] }, kitchenStatus: 'NEW' },
      data: { kitchenStatus: 'PRINTED', batchNo: 2 },
    });
  });

  it('should explode combo quantities to real stations and promote a pending QR order', async () => {
    const harness = createHarness({
      id: 42,
      status: 'PENDING',
      tableId: 7,
      tableTransferLogs: [],
      items: [{
        id: 3,
        productId: 90,
        quantity: 2,
        kitchenStatus: 'NEW',
        modifiersSnapshot: [],
        itemNote: null,
        product: { id: 90, name: 'Combo đôi', station: 'COMBO' },
      }],
    });
    harness.tx.comboItem.findMany.mockResolvedValue([
      { parentProductId: 90, childProductId: 11, quantity: 1, childProduct: { id: 11, name: 'Mì bò', station: 'BEP_NAU' } },
      { parentProductId: 90, childProductId: 12, quantity: 2, childProduct: { id: 12, name: 'Khoai chiên', station: 'BEP_CHIEN' } },
      { parentProductId: 90, childProductId: 13, quantity: 1, childProduct: { id: 13, name: 'Trà đào', station: 'PHA_CHE' } },
    ]);

    const result = await harness.service.splitKitchen(42);

    expect(harness.lockSql[0]).toContain('FROM orders');
    expect(harness.lockSql[1]).toContain('FROM dining_tables');
    expect(result.tickets.map(({ station }) => station)).toEqual(['BEP_NAU', 'BEP_CHIEN', 'PHA_CHE']);
    expect(result.tickets.map(({ items }) => items[0]?.qty)).toEqual([2, 4, 2]);
    expect(result.tickets.every(({ station }) => station !== 'COMBO')).toBe(true);
    expect(harness.tx.order.update).toHaveBeenCalledWith({ where: { id: 42 }, data: { status: 'SERVING' } });
    expect(harness.tx.diningTable.update).toHaveBeenCalledWith({
      where: { id: 7 }, data: { status: 'OCCUPIED', activeOrderId: 42 },
    });
    expect(harness.gateway.emitOrderStatusUpdated).toHaveBeenCalledWith(42, { status: 'SERVING', message: 'Bếp đang chế biến' });
  });

  it('should reject a kitchen split when the order is no longer active', async () => {
    const harness = createHarness({ id: 42, status: 'PAID', tableId: 7, items: [] });

    await expect(harness.service.splitKitchen(42)).rejects.toBeInstanceOf(ConflictException);
    expect(harness.tx.orderItem.updateMany).not.toHaveBeenCalled();
  });

  it('should print a NEW item only once when two split requests race on the order lock', async () => {
    let itemStatus = 'NEW';
    let lockTail = Promise.resolve();
    const item = {
      id: 3,
      productId: 11,
      quantity: 1,
      kitchenStatus: 'NEW',
      modifiersSnapshot: [],
      itemNote: null,
      product: { id: 11, name: 'Mì bò', station: 'BEP_NAU' },
    };
    const gateway = { emitOrderStatusUpdated: vi.fn(), emitTableGridSync: vi.fn() };
    const prisma = {
      $transaction: vi.fn(async (operation: (client: {
        $queryRaw: (strings: TemplateStringsArray) => Promise<unknown[]>;
        order: { findUnique: () => Promise<unknown> };
        orderItem: {
          aggregate: () => Promise<{ _max: { batchNo: number | null } }>;
          updateMany: () => Promise<void>;
        };
        comboItem: { findMany: () => Promise<never[]> };
        diningTable: { update: () => Promise<void> };
      }) => Promise<unknown>) => {
        let releaseLock: (() => void) | undefined;
        const tx = {
          $queryRaw: async (strings: TemplateStringsArray) => {
            if (strings.raw.join('').includes('FROM orders')) {
              const previous = lockTail;
              let unlock!: () => void;
              const current = new Promise<void>((resolve) => { unlock = resolve; });
              lockTail = previous.then(() => current);
              await previous;
              releaseLock = unlock;
            }
            return [];
          },
          order: {
            findUnique: async () => ({
              id: 42,
              orderCode: 'HD-20261107-0007',
              status: 'SERVING',
              tableId: null,
              tableTransferLogs: [],
              items: itemStatus === 'NEW' ? [{ ...item }] : [],
            }),
          },
          orderItem: {
            aggregate: async () => ({ _max: { batchNo: itemStatus === 'PRINTED' ? 1 : null } }),
            updateMany: async () => { itemStatus = 'PRINTED'; },
          },
          comboItem: { findMany: async () => [] as never[] },
          diningTable: { update: async () => undefined },
        };
        try {
          return await operation(tx);
        } finally {
          releaseLock?.();
        }
      }),
    };
    const service = new KitchenSplitService(prisma as never, gateway as never);

    const results = await Promise.all([service.splitKitchen(42), service.splitKitchen(42)]);

    expect(results.map(({ tickets }) => tickets.length).sort()).toEqual([0, 1]);
    expect(itemStatus).toBe('PRINTED');
  });

  it('should compute snapshot base unitPrice (excluding modifiers) and preserve it on reprint even if product.price changes', async () => {
    const orderItem = {
      id: 99,
      productId: 20,
      quantity: 1,
      unitPrice: 219000, // 199,000 base + 20,000 topping at order time
      batchNo: 1,
      kitchenStatus: 'PRINTED',
      modifiersSnapshot: [
        { groupId: 1, modifierId: 1, name: 'Cấp độ 1', extraPrice: '0.00' },
        { groupId: 2, modifierId: 5, name: 'Thêm Thịt bò (20k)', extraPrice: '20000.00' },
      ],
      itemNote: null,
      product: { id: 20, name: 'Lẩu Kim Chi', station: 'BEP_NAU', categoryId: 2, price: 250000 },
    };
    const gateway = { emitOrderStatusUpdated: vi.fn(), emitTableGridSync: vi.fn() };
    const prisma = {
      order: {
        findUnique: vi.fn().mockResolvedValue({
          id: 50,
          orderCode: 'HD-20261123-0050',
          status: 'SERVING',
          tableId: 2,
          table: { id: 2, name: 'Bàn 02' },
          tableTransferLogs: [],
          items: [orderItem],
        }),
      },
      comboItem: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const service = new KitchenSplitService(prisma as never, gateway as never);

    const reprinted = await service.reprintKitchen(50);
    expect(reprinted.tickets).toHaveLength(1);
    expect(reprinted.tickets[0]!.items[0]).toMatchObject({
      name: 'Lẩu Kim Chi',
      qty: 1,
      unitPrice: 199000,
      categoryId: 2,
    });

    // reprintKitchen 404, empty items, COMBO breakdown with station filter, batchNo > 1, isTakeaway & transferNotice
    prisma.order.findUnique.mockResolvedValueOnce(null);
    await expect(service.reprintKitchen(999)).rejects.toMatchObject({ status: 404 });

    prisma.order.findUnique.mockResolvedValueOnce({
      id: 51,
      orderCode: 'HD-51',
      status: 'SERVING',
      tableId: 2,
      table: { id: 2, name: 'Bàn 02' },
      tableTransferLogs: [],
      items: [],
    });
    const emptyReprint = await service.reprintKitchen(51, { batchNo: 2 });
    expect(emptyReprint.tickets).toEqual([]);

    prisma.order.findUnique.mockResolvedValueOnce({
      id: 52,
      orderCode: 'HD-52',
      status: 'SERVING',
      tableId: 2,
      table: { id: 2, name: 'Bàn 02' },
      tableTransferLogs: [
        'ignore-non-object',
        { fromTable: 'Bàn 01', toTable: 'Bàn 02' },
      ],
      items: [
        {
          id: 101,
          productId: 30,
          quantity: 1,
          unitPrice: 99000,
          batchNo: 2,
          kitchenStatus: 'PRINTED',
          modifiersSnapshot: [{ name: 'Cay vừa' }],
          itemNote: 'Ít hành',
          isTakeaway: true,
          product: { id: 30, name: 'Combo Vui Vẻ', station: 'COMBO', categoryId: 1, price: 99000 },
        },
        orderItem,
      ],
    });
    prisma.comboItem.findMany.mockResolvedValueOnce([
      { parentProductId: 30, quantity: 2, childProduct: { id: 31, name: 'Gà Rán', station: 'BEP_CHIEN' } },
      { parentProductId: 30, quantity: 1, childProduct: { id: 32, name: 'Trà Đào', station: 'PHA_CHE' } },
    ]);
    const filteredReprint = await service.reprintKitchen(52, { batchNo: 2, station: 'BEP_CHIEN' }, 1);
    expect(filteredReprint.tickets).toHaveLength(1);
    expect(filteredReprint.tickets[0]!.station).toBe('BEP_CHIEN');
    expect(filteredReprint.tickets[0]!.items[0]).toMatchObject({ name: 'Gà Rán', qty: 2, isTakeaway: true });
    expect(filteredReprint.tickets[0]!.batchLabel).toContain('LƯỢT 2');
    expect(filteredReprint.tickets[0]!.transferNotice).toContain('Chuyển từ Bàn 01 sang Bàn 02');

    // Reject unknown station on physicalStation + handle non-array modifiersSnapshot
    prisma.order.findUnique.mockResolvedValueOnce({
      id: 53,
      orderCode: 'HD-53',
      status: 'SERVING',
      tableId: 2,
      table: { id: 2, name: 'Bàn 02' },
      tableTransferLogs: null,
      items: [
        {
          id: 102,
          productId: 33,
          quantity: 1,
          unitPrice: 50000,
          batchNo: 1,
          kitchenStatus: 'PRINTED',
          modifiersSnapshot: null,
          itemNote: null,
          isTakeaway: false,
          product: { id: 33, name: 'Món Lỗi', station: 'INVALID_STATION', categoryId: 1, price: 50000 },
        },
      ],
    });
    await expect(service.reprintKitchen(53)).rejects.toMatchObject({ status: 409 });
  });

  it('emits modifierDetails and subtracts multi-qty extraPrice cleanly in snapshotBaseUnitPrice on split and reprint', async () => {
    const harness = createHarness({
      id: 60,
      orderCode: 'HD-60',
      orderType: 'DINE_IN',
      status: 'SERVING',
      tableId: 4,
      tableTransferLogs: [],
      items: [
        {
          id: 201,
          productId: 88,
          quantity: 2,
          unitPrice: 65000,
          batchNo: 1,
          kitchenStatus: 'NEW',
          modifiersSnapshot: [
            { groupId: 1, modifierId: 101, name: 'Bò Mỹ (10k)', extraPrice: 10000 },
            { groupId: 1, modifierId: 102, name: 'Xúc xích (5k)', extraPrice: 5000, quantity: 2 },
          ],
          itemNote: null,
          isTakeaway: false,
          product: { id: 88, name: 'Mì Sườn Sụn', station: 'BEP_NAU', categoryId: 10, price: 45000 },
        },
      ],
    });
    harness.tx.orderItem.aggregate.mockResolvedValue({ _max: { batchNo: 0 } });

    const splitRes = await harness.service.splitKitchen(60);
    expect(splitRes.tickets[0]?.items[0]).toMatchObject({
      name: 'Mì Sườn Sụn',
      qty: 2,
      unitPrice: 45000,
      categoryId: 10,
      modifiers: ['Bò Mỹ (10k)', 'Xúc xích (5k) x2'],
      modifierDetails: [
        { name: 'Bò Mỹ (10k)', quantity: 1 },
        { name: 'Xúc xích (5k)', quantity: 2 },
      ],
    });

    // Also test reprintKitchen on COMBO item with qty=3 modifier
    const reprintPrisma = {
      order: {
        findUnique: vi.fn().mockResolvedValueOnce({
          id: 61,
          orderCode: 'HD-61',
          status: 'SERVING',
          tableId: 4,
          table: { id: 4, name: 'Bàn 04' },
          tableTransferLogs: [],
          items: [
            {
              id: 202,
              productId: 30,
              quantity: 1,
              unitPrice: 114000,
              batchNo: 1,
              kitchenStatus: 'PRINTED',
              modifiersSnapshot: [{ name: 'Xúc xích (5k)', extraPrice: 5000, quantity: 3 }],
              itemNote: null,
              isTakeaway: false,
              product: { id: 30, name: 'Combo Đôi', station: 'COMBO', categoryId: 10, price: 99000 },
            },
          ],
        }),
      },
      comboItem: {
        findMany: vi.fn().mockResolvedValueOnce([
          { parentProductId: 30, quantity: 2, childProduct: { id: 31, name: 'Mì Cay', station: 'BEP_NAU', categoryId: 10, price: 45000 } },
        ]),
      },
    };
    const reprintSvc = new KitchenSplitService(reprintPrisma as never, harness.gateway as never);

    const reprintRes = await reprintSvc.reprintKitchen(61);
    expect(reprintRes.tickets[0]?.items[0]).toMatchObject({
      name: 'Mì Cay',
      qty: 2,
      modifiers: ['Xúc xích (5k) x3'],
      modifierDetails: [{ name: 'Xúc xích (5k)', quantity: 3 }],
    });
  });

  it('highlights all-takeaway DINE_IN batches in batchLabel on splitKitchen and reprintKitchen (including COMBO & batch 1)', async () => {
    // 1. Mixed QR (batch 1 dine-in) + POS add-on (batch 2 all-takeaway) -> [GỌI THÊM - LƯỢT 2 • MANG VỀ]
    const mixedHarness = createHarness({
      id: 70,
      orderCode: 'HD-70',
      orderType: 'DINE_IN',
      status: 'SERVING',
      tableId: 4,
      tableTransferLogs: [],
      items: [
        {
          id: 301,
          productId: 11,
          quantity: 1,
          batchNo: null,
          kitchenStatus: 'NEW',
          modifiersSnapshot: [],
          itemNote: null,
          isTakeaway: true,
          itemSource: 'POS_COUNTER',
          product: { id: 11, name: 'Mì Bò Mang Về', station: 'BEP_NAU', categoryId: 1, price: 65000 },
        },
      ],
    });
    mixedHarness.tx.orderItem.aggregate.mockResolvedValue({ _max: { batchNo: 1 } });

    const mixedRes = await mixedHarness.service.splitKitchen(70);
    expect(mixedRes.batchNo).toBe(2);
    expect(mixedRes.tickets[0]).toMatchObject({
      batchNo: 2,
      batchLabel: '[GỌI THÊM - LƯỢT 2 • MANG VỀ]',
      items: [expect.objectContaining({ name: 'Mì Bò Mang Về', isTakeaway: true })],
    });

    // 2. Same station has 1 dine-in + 1 takeaway in batch 2 -> keeps [GỌI THÊM - LƯỢT 2] (no batch-level • MANG VỀ)
    const partialHarness = createHarness({
      id: 71,
      orderCode: 'HD-71',
      orderType: 'DINE_IN',
      status: 'SERVING',
      tableId: 4,
      tableTransferLogs: [],
      items: [
        {
          id: 302,
          productId: 11,
          quantity: 1,
          batchNo: null,
          kitchenStatus: 'NEW',
          modifiersSnapshot: [],
          itemNote: null,
          isTakeaway: false,
          itemSource: 'QR_CODE',
          product: { id: 11, name: 'Mì Tại Bàn', station: 'BEP_NAU', categoryId: 1, price: 65000 },
        },
        {
          id: 303,
          productId: 12,
          quantity: 1,
          batchNo: null,
          kitchenStatus: 'NEW',
          modifiersSnapshot: [],
          itemNote: null,
          isTakeaway: true,
          itemSource: 'POS_COUNTER',
          product: { id: 12, name: 'Mì Gói Về', station: 'BEP_NAU', categoryId: 1, price: 65000 },
        },
      ],
    });
    partialHarness.tx.orderItem.aggregate.mockResolvedValue({ _max: { batchNo: 1 } });
    const partialRes = await partialHarness.service.splitKitchen(71);
    expect(partialRes.tickets[0]?.batchLabel).toBe('[GỌI THÊM - LƯỢT 2]');

    // 3. Batch 1 all-takeaway COMBO on DINE_IN -> [MANG VỀ]
    const comboHarness = createHarness({
      id: 72,
      orderCode: 'HD-72',
      orderType: 'DINE_IN',
      status: 'PENDING',
      tableId: 4,
      tableTransferLogs: [],
      items: [
        {
          id: 304,
          productId: 30,
          quantity: 1,
          batchNo: null,
          kitchenStatus: 'NEW',
          modifiersSnapshot: [],
          itemNote: null,
          isTakeaway: true,
          itemSource: 'POS_COUNTER',
          product: { id: 30, name: 'Combo Mang Về', station: 'COMBO', categoryId: 1, price: 99000 },
        },
      ],
    });
    comboHarness.tx.comboItem.findMany.mockResolvedValueOnce([
      { parentProductId: 30, quantity: 1, childProduct: { id: 31, name: 'Mì Cay', station: 'BEP_NAU', categoryId: 1, price: 55000 } },
    ]);
    const comboRes = await comboHarness.service.splitKitchen(72);
    expect(comboRes.tickets[0]).toMatchObject({
      batchNo: 1,
      batchLabel: '[MANG VỀ]',
      items: [expect.objectContaining({ name: 'Mì Cay', isTakeaway: true })],
    });

    // 4. reprintKitchen preserves [GỌI THÊM - LƯỢT 2 • MANG VỀ]
    const reprintPrisma = {
      order: {
        findUnique: vi.fn().mockResolvedValueOnce({
          id: 73,
          orderCode: 'HD-73',
          orderType: 'DINE_IN',
          status: 'SERVING',
          tableId: 4,
          table: { id: 4, name: 'Bàn 04' },
          tableTransferLogs: [],
          items: [
            {
              id: 305,
              productId: 11,
              quantity: 1,
              batchNo: 2,
              kitchenStatus: 'PRINTED',
              modifiersSnapshot: [],
              itemNote: null,
              isTakeaway: true,
              product: { id: 11, name: 'Mì Bò Mang Về', station: 'BEP_NAU', categoryId: 1, price: 65000 },
            },
          ],
        }),
      },
      comboItem: { findMany: vi.fn().mockResolvedValueOnce([]) },
    };
    const reprintSvc = new KitchenSplitService(reprintPrisma as never, mixedHarness.gateway as never);
    const reprintRes = await reprintSvc.reprintKitchen(73);
    expect(reprintRes.tickets[0]?.batchLabel).toBe('[GỌI THÊM - LƯỢT 2 • MANG VỀ]');
  });

  it('allows splitKitchen on PAID + WAITING_PICKUP takeaway keeping status=PAID, and rejects PAID dine-in / HANDED_OVER takeaway with 409', async () => {
    const waitingHarness = createHarness({
      id: 74,
      orderCode: 'HD-74',
      orderType: 'TAKEAWAY',
      takeawayNumber: 5,
      status: 'PAID',
      takeawayPickupStatus: 'WAITING_PICKUP',
      tableId: null,
      tableTransferLogs: [],
      items: [
        {
          id: 306,
          productId: 11,
          quantity: 1,
          batchNo: null,
          kitchenStatus: 'NEW',
          modifiersSnapshot: [],
          itemNote: null,
          isTakeaway: false,
          product: { id: 11, name: 'Mì Mang Về', station: 'BEP_NAU', categoryId: 1, price: 65000 },
        },
      ],
    });
    const res = await waitingHarness.service.splitKitchen(74);
    expect(res.tickets).toHaveLength(1);
    expect(waitingHarness.tx.order.update).not.toHaveBeenCalled();

    const handedOverHarness = createHarness({
      id: 75,
      orderCode: 'HD-75',
      orderType: 'TAKEAWAY',
      status: 'PAID',
      takeawayPickupStatus: 'HANDED_OVER',
      tableId: null,
      items: [],
    });
    await expect(handedOverHarness.service.splitKitchen(75)).rejects.toBeInstanceOf(ConflictException);

    const paidDineInHarness = createHarness({
      id: 76,
      orderCode: 'HD-76',
      orderType: 'DINE_IN',
      status: 'PAID',
      takeawayPickupStatus: 'NONE',
      tableId: 2,
      items: [],
    });
    await expect(paidDineInHarness.service.splitKitchen(76)).rejects.toBeInstanceOf(ConflictException);
  });

  it('splits >= 4 dynamic physical BEP_* stations including COMBO decomposition without Zod rollback', async () => {
    const harness = createHarness({
      id: 80,
      orderCode: 'HD-80',
      orderType: 'DINE_IN',
      status: 'SERVING',
      tableId: 1,
      tableTransferLogs: [],
      items: [
        { id: 1, productId: 11, quantity: 1, kitchenStatus: 'NEW', modifiersSnapshot: [], itemNote: null, product: { id: 11, name: 'Mì bò', station: 'BEP_NAU' } },
        { id: 2, productId: 12, quantity: 1, kitchenStatus: 'NEW', modifiersSnapshot: [], itemNote: null, product: { id: 12, name: 'Khoai chiên', station: 'BEP_CHIEN' } },
        { id: 3, productId: 13, quantity: 1, kitchenStatus: 'NEW', modifiersSnapshot: [], itemNote: null, product: { id: 13, name: 'Trà đào', station: 'PHA_CHE' } },
        { id: 4, productId: 14, quantity: 1, kitchenStatus: 'NEW', modifiersSnapshot: [], itemNote: null, product: { id: 14, name: 'Combo Lẩu', station: 'COMBO' } },
      ],
    });
    harness.tx.comboItem.findMany.mockResolvedValue([
      { parentProductId: 14, childProductId: 24, quantity: 1, childProduct: { id: 24, name: 'Lẩu Kim Chi', station: 'BEP_LAU' } },
    ]);

    const res = await harness.service.splitKitchen(80);
    expect(res.tickets.map((t) => t.station)).toEqual(['BEP_NAU', 'BEP_CHIEN', 'PHA_CHE', 'BEP_LAU']);
  });

  it('scopes MERGE transferNotice strictly to mergedNewItemIds on splitKitchen & reprintKitchen and handles legacy/corrupt logs', async () => {
    const logs = [
      'corrupt-entry',
      { action: 'MERGE', fromTable: 'Bàn 02', toTable: 'Bàn 01', mergedNewItemIds: [201] },
    ];
    // Split containing merged item 201 -> shows MERGE notice
    const hMatch = createHarness({
      id: 81,
      orderCode: 'HD-81',
      orderType: 'DINE_IN',
      status: 'SERVING',
      tableId: 1,
      tableTransferLogs: logs,
      items: [{ id: 201, productId: 11, quantity: 1, kitchenStatus: 'NEW', modifiersSnapshot: [], itemNote: null, product: { id: 11, name: 'Mì', station: 'BEP_NAU' } }],
    });
    const resMatch = await hMatch.service.splitKitchen(81);
    expect(resMatch.tickets[0]?.transferNotice).toBe('[GHI CHÚ GỘP BÀN: Gộp từ Bàn 02 vào Bàn 01]');

    // Subsequent add-on round (item 301) -> must NOT repeat MERGE notice
    const hLater = createHarness({
      id: 81,
      orderCode: 'HD-81',
      orderType: 'DINE_IN',
      status: 'SERVING',
      tableId: 1,
      tableTransferLogs: logs,
      items: [{ id: 301, productId: 11, quantity: 1, kitchenStatus: 'NEW', modifiersSnapshot: [], itemNote: null, product: { id: 11, name: 'Mì', station: 'BEP_NAU' } }],
    });
    const resLater = await hLater.service.splitKitchen(81);
    expect(resLater.tickets[0]?.transferNotice).toBeUndefined();

    // Reprint containing only item 101 -> omits MERGE notice
    const hReprint = createHarness({
      id: 81,
      orderCode: 'HD-81',
      orderType: 'DINE_IN',
      status: 'SERVING',
      tableId: 1,
      tableTransferLogs: logs,
      items: [{ id: 101, productId: 11, quantity: 1, batchNo: 1, kitchenStatus: 'PRINTED', modifiersSnapshot: [], itemNote: null, product: { id: 11, name: 'Mì', station: 'BEP_NAU' } }],
    });
    const resReprint = await hReprint.service.reprintKitchen(81, { batchNo: 1 });
    expect(resReprint.tickets[0]?.transferNotice).toBeUndefined();

    // Legacy MERGE log without mergedNewItemIds -> fallback shows MERGE notice
    const hLegacy = createHarness({
      id: 82,
      orderCode: 'HD-82',
      orderType: 'DINE_IN',
      status: 'SERVING',
      tableId: 1,
      tableTransferLogs: [{ action: 'MERGE', fromTable: 'Bàn 03', toTable: 'Bàn 01' }],
      items: [{ id: 401, productId: 11, quantity: 1, kitchenStatus: 'NEW', modifiersSnapshot: [], itemNote: null, product: { id: 11, name: 'Mì', station: 'BEP_NAU' } }],
    });
    const resLegacy = await hLegacy.service.splitKitchen(82);
    expect(resLegacy.tickets[0]?.transferNotice).toBe('[GHI CHÚ GỘP BÀN: Gộp từ Bàn 03 vào Bàn 01]');
  });

  it('rejects splitKitchen on a MERGED order and supports dynamic BEP_* in cancellationSlips', async () => {
    const mergedHarness = createHarness({ id: 83, orderCode: 'HD-83', status: 'MERGED', tableId: 1, items: [] });
    await expect(mergedHarness.service.splitKitchen(83)).rejects.toMatchObject({
      response: { code: 'POS_ORDER_NOT_ACTIVE' },
    });

    const tx = { comboItem: { findMany: vi.fn().mockResolvedValue([]) } };
    const dynamicSlips = await cancellationSlips(
      tx as never,
      {
        id: 1,
        productId: 10,
        quantity: 2,
        unitPrice: new Prisma.Decimal('50000.00'),
        modifiersSnapshot: [],
        itemNote: null,
        batchNo: 1,
        kitchenStatus: 'PRINTED',
        product: { id: 10, name: 'Lẩu', station: 'BEP_LAU' },
      },
      'Bàn 01',
    );
    expect(dynamicSlips).toEqual([{ station: 'BEP_LAU', tableLabel: 'Bàn 01', itemName: 'Lẩu', quantity: 2 }]);

    await expect(
      cancellationSlips(
        tx as never,
        {
          id: 2,
          productId: 11,
          quantity: 1,
          unitPrice: new Prisma.Decimal('50000.00'),
          modifiersSnapshot: [],
          itemNote: null,
          batchNo: 1,
          kitchenStatus: 'PRINTED',
          product: { id: 11, name: 'Lỗi', station: 'INVALID_STATION' },
        },
        'Bàn 01',
      ),
    ).rejects.toMatchObject({ response: { code: 'POS_ORDER_NOT_ACTIVE' } });
  });
});
