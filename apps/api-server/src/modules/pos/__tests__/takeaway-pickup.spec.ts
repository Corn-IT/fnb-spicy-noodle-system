import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { signTakeawayGuestSessionToken } from '../../../common/security/takeaway-qr.util';
import { KitchenSplitService } from '../kitchen-split.service';
import { PosService } from '../pos.service';
import { TableTransferService } from '../table-transfer.service';

function createPickupHarness() {
  const lockSql: string[] = [];
  const tx = {
    $queryRaw: vi.fn(async (strings: TemplateStringsArray) => {
      lockSql.push(strings.raw.join(''));
      return [];
    }),
    $executeRaw: vi.fn().mockResolvedValue(1),
    diningTable: {
      findUnique: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
      update: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    splitPaymentQuote: {
      findUnique: vi.fn().mockResolvedValue(null),
      upsert: vi.fn(),
    },
    order: {
      findUnique: vi.fn(),
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
      update: vi.fn(),
      updateMany: vi.fn(),
      aggregate: vi.fn().mockResolvedValue({ _max: { takeawayNumber: null } }),
      create: vi.fn(),
    },
    orderItem: {
      aggregate: vi.fn().mockResolvedValue({ _max: { batchNo: 0 } }),
      findMany: vi.fn().mockResolvedValue([]),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    paymentAccount: {
      findMany: vi.fn().mockResolvedValue([
        {
          id: 1,
          label: 'TK Chính',
          bankCode: 'VPB',
          accountNo: '186877721',
          accountName: 'QUAN MI CAY',
          priority: 1,
          isActive: true,
          dailyLimit: null,
          monthlyLimit: null,
          yearlyLimit: null,
          createdAt: new Date('2026-12-01T00:00:00.000Z'),
        },
      ]),
      findUnique: vi.fn(),
    },
    comboItem: { findMany: vi.fn().mockResolvedValue([]) },
    discount: { findUnique: vi.fn(), updateMany: vi.fn() },
    masterData: { findMany: vi.fn().mockResolvedValue([]), findFirst: vi.fn().mockResolvedValue(null), findUnique: vi.fn().mockResolvedValue(null) },
    product: { findMany: vi.fn().mockResolvedValue([]) },
  };
  let committed = false;
  const prisma = {
    ...tx,
    $transaction: vi.fn(async (op: (client: typeof tx) => Promise<unknown>) => {
      const res = await op(tx);
      committed = true;
      return res;
    }),
  };
  const gateway = {
    emitQrNewOrder: vi.fn(),
    emitQrAddonOrder: vi.fn(),
    emitOrderStatusUpdated: vi.fn(() => expect(committed).toBe(true)),
    emitOrderSessionRedirected: vi.fn(),
    emitQrOrderNotice: vi.fn(),
    emitTableOrderNotice: vi.fn(),
    emitTableQrRotated: vi.fn(),
    emitTableGridSync: vi.fn(() => expect(committed).toBe(true)),
  };
  const configuration = { get: vi.fn(() => undefined) };
  const auditLogService = { record: vi.fn().mockResolvedValue(undefined) };
  const service = new PosService(
    prisma as never,
    gateway as never,
    configuration as never,
    new KitchenSplitService(prisma as never, gateway as never),
    new TableTransferService(prisma as never, gateway as never),
    auditLogService as never,
  );
  return { tx, prisma, gateway, auditLogService, lockSql, service };
}

describe('Story 23 — Takeaway Waiting-Pickup Queue, Checkout Auto-Split & Day Boundary', () => {
  afterEach(() => vi.useRealTimers());

  it('checkout TAKEAWAY with holdForTakeawayPickup=true & splitKitchenOnCheckout=true sets WAITING_PICKUP and splits NEW items inside the same tx', async () => {
    const h = createPickupHarness();
    h.tx.order.findUnique
      .mockResolvedValueOnce({
        id: 101,
        tableId: null,
        discountId: null,
        orderType: 'TAKEAWAY',
        status: 'SERVING',
        takeawayNumber: 3,
      })
      .mockResolvedValueOnce({
        id: 101,
        orderCode: 'HD-20261217-0101',
        orderType: 'TAKEAWAY',
        orderSource: 'POS_COUNTER',
        status: 'SERVING',
        tableId: null,
        takeawayNumber: 3,
        takeawayLabelFormat: 'NUMBER',
        subtotalAmount: new Prisma.Decimal('65000.00'),
        discountAmount: new Prisma.Decimal('0.00'),
        totalAmount: new Prisma.Decimal('65000.00'),
        discountId: null,
        discountSnapshot: null,
        note: null,
        table: null,
        items: [
          {
            id: 501,
            productId: 11,
            quantity: 1,
            unitPrice: new Prisma.Decimal('65000.00'),
            kitchenStatus: 'NEW',
            isTakeaway: true,
            modifiersSnapshot: [],
            itemNote: null,
            product: { id: 11, name: 'Mì Kim Chi Bò', station: 'BEP_NAU', categoryId: 1, price: new Prisma.Decimal('65000.00'), comboParents: [] },
          },
        ],
      })
      .mockResolvedValueOnce({
        id: 101,
        orderCode: 'HD-20261217-0101',
        orderType: 'TAKEAWAY',
        takeawayNumber: 3,
        takeawayLabelFormat: 'NUMBER',
        status: 'PAID',
        tableId: null,
        tableTransferLogs: [],
        items: [
          {
            id: 501,
            productId: 11,
            quantity: 1,
            unitPrice: new Prisma.Decimal('65000.00'),
            kitchenStatus: 'NEW',
            isTakeaway: true,
            modifiersSnapshot: [],
            itemNote: null,
            product: { id: 11, name: 'Mì Kim Chi Bò', station: 'BEP_NAU', categoryId: 1, price: new Prisma.Decimal('65000.00') },
          },
        ],
      });
    h.tx.order.update.mockResolvedValueOnce({
      id: 101,
      orderCode: 'HD-20261217-0101',
      status: 'PAID',
      takeawayPickupStatus: 'WAITING_PICKUP',
      totalAmount: new Prisma.Decimal('65000.00'),
      paymentMethod: 'CASH',
      paidAt: new Date('2026-12-17T03:00:00.000Z'),
    });

    const res = await h.service.checkout(
      101,
      {
        paymentMethod: 'CASH',
        cashAmount: 65000,
        transferAmount: 0,
        printReceipt: true,
        holdForTakeawayPickup: true,
        splitKitchenOnCheckout: true,
      },
      7,
    );

    expect(res).toMatchObject({
      orderId: 101,
      status: 'PAID',
      takeawayPickupStatus: 'WAITING_PICKUP',
    });
    expect(res.kitchenSplit?.tickets).toHaveLength(1);
    expect(h.tx.order.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'PAID',
          takeawayPickupStatus: 'WAITING_PICKUP',
          handedOverAt: null,
          handedOverBy: null,
        }),
      }),
    );
    expect(h.gateway.emitOrderStatusUpdated).toHaveBeenCalledWith(
      101,
      expect.objectContaining({ status: 'PAID', takeawayPickupStatus: 'WAITING_PICKUP' }),
    );
  });

  it('checkout TAKEAWAY with holdForTakeawayPickup=false sets HANDED_OVER; DINE_IN ignores holdForTakeawayPickup and keeps NONE', async () => {
    const h = createPickupHarness();
    // 1. TAKEAWAY immediate handover
    h.tx.order.findUnique
      .mockResolvedValueOnce({ id: 102, tableId: null, discountId: null, orderType: 'TAKEAWAY', status: 'SERVING' })
      .mockResolvedValueOnce({
        id: 102,
        orderCode: 'HD-102',
        orderType: 'TAKEAWAY',
        orderSource: 'POS_COUNTER',
        status: 'SERVING',
        tableId: null,
        takeawayNumber: 4,
        takeawayLabelFormat: 'NUMBER',
        subtotalAmount: new Prisma.Decimal('45000.00'),
        discountAmount: new Prisma.Decimal('0.00'),
        totalAmount: new Prisma.Decimal('45000.00'),
        discountId: null,
        discountSnapshot: null,
        note: null,
        table: null,
        items: [],
      });
    h.tx.order.update.mockResolvedValueOnce({
      id: 102,
      orderCode: 'HD-102',
      status: 'PAID',
      takeawayPickupStatus: 'HANDED_OVER',
      totalAmount: new Prisma.Decimal('45000.00'),
      paymentMethod: 'CASH',
      paidAt: new Date('2026-12-17T03:00:00.000Z'),
    });

    const tkDone = await h.service.checkout(
      102,
      { paymentMethod: 'CASH', cashAmount: 45000, transferAmount: 0, printReceipt: true, holdForTakeawayPickup: false },
      7,
    );
    expect(tkDone.takeawayPickupStatus).toBe('HANDED_OVER');
    expect(h.tx.order.update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          takeawayPickupStatus: 'HANDED_OVER',
          handedOverBy: 7,
        }),
      }),
    );

    // 2. DINE_IN ignores holdForTakeawayPickup=true -> keeps NONE
    h.tx.order.findUnique
      .mockResolvedValueOnce({ id: 103, tableId: 5, discountId: null, orderType: 'DINE_IN', status: 'SERVING' })
      .mockResolvedValueOnce({
        id: 103,
        orderCode: 'HD-103',
        orderType: 'DINE_IN',
        orderSource: 'POS_COUNTER',
        status: 'SERVING',
        tableId: 5,
        takeawayNumber: null,
        subtotalAmount: new Prisma.Decimal('50000.00'),
        discountAmount: new Prisma.Decimal('0.00'),
        totalAmount: new Prisma.Decimal('50000.00'),
        discountId: null,
        discountSnapshot: null,
        note: null,
        table: { name: 'Bàn 05' },
        items: [],
      });
    h.tx.order.update.mockResolvedValueOnce({
      id: 103,
      orderCode: 'HD-103',
      status: 'PAID',
      takeawayPickupStatus: 'NONE',
      totalAmount: new Prisma.Decimal('50000.00'),
      paymentMethod: 'CASH',
      paidAt: new Date('2026-12-17T03:00:00.000Z'),
    });
    await h.service.checkout(
      103,
      { paymentMethod: 'CASH', cashAmount: 50000, transferAmount: 0, printReceipt: true, holdForTakeawayPickup: true },
      7,
    );
    expect(h.tx.order.update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'PAID',
        }),
      }),
    );
    const lastOrderUpdateData = h.tx.order.update.mock.calls.at(-1)?.[0]?.data;
    expect(lastOrderUpdateData?.takeawayPickupStatus).toBeUndefined();
  });

  it('handoverTakeawayOrder & undoHandoverTakeawayOrder validate state transitions, missing orders, and VN day boundaries', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-17T10:00:00+07:00'));

    const h = createPickupHarness();
    // 404 NotFound
    h.tx.order.findUnique.mockResolvedValueOnce(null);
    await expect(h.service.handoverTakeawayOrder(999, 7)).rejects.toBeInstanceOf(NotFoundException);

    // 409 DINE_IN rejected
    h.tx.order.findUnique.mockResolvedValueOnce({
      id: 201,
      orderCode: 'HD-201',
      orderType: 'DINE_IN',
      status: 'PAID',
      takeawayNumber: null,
      takeawayLabelFormat: 'NUMBER',
      takeawayPickupStatus: 'NONE',
    });
    await expect(h.service.handoverTakeawayOrder(201, 7)).rejects.toBeInstanceOf(ConflictException);

    // 409 SERVING takeaway rejected
    h.tx.order.findUnique.mockResolvedValueOnce({
      id: 202,
      orderCode: 'HD-202',
      orderType: 'TAKEAWAY',
      status: 'SERVING',
      takeawayNumber: 2,
      takeawayLabelFormat: 'NUMBER',
      takeawayPickupStatus: 'NONE',
    });
    await expect(h.service.handoverTakeawayOrder(202, 7)).rejects.toBeInstanceOf(ConflictException);

    // Happy handover
    h.tx.order.findUnique.mockResolvedValueOnce({
      id: 203,
      orderCode: 'HD-203',
      orderType: 'TAKEAWAY',
      status: 'PAID',
      takeawayNumber: 3,
      takeawayLabelFormat: 'NUMBER',
      takeawayPickupStatus: 'WAITING_PICKUP',
    });
    const handed = await h.service.handoverTakeawayOrder(203, 7);
    expect(handed.takeawayPickupStatus).toBe('HANDED_OVER');
    expect(h.tx.order.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 203 },
        data: expect.objectContaining({ takeawayPickupStatus: 'HANDED_OVER', handedOverBy: 7 }),
      }),
    );

    // Undo happy (same VN business day)
    h.tx.order.findUnique.mockResolvedValueOnce({
      id: 203,
      orderCode: 'HD-203',
      orderType: 'TAKEAWAY',
      status: 'PAID',
      paidAt: new Date('2026-12-17T08:00:00+07:00'),
      takeawayNumber: 3,
      takeawayLabelFormat: 'NUMBER',
      takeawayPickupStatus: 'HANDED_OVER',
    });
    const undone = await h.service.undoHandoverTakeawayOrder(203, 7);
    expect(undone).toMatchObject({ orderId: 203, takeawayPickupStatus: 'WAITING_PICKUP', handedOverAt: null });

    // Undo rejected across VN business-day boundary (yesterday 23:55+07:00)
    h.tx.order.findUnique.mockResolvedValueOnce({
      id: 204,
      orderCode: 'HD-204',
      orderType: 'TAKEAWAY',
      status: 'PAID',
      paidAt: new Date('2026-12-16T23:55:00+07:00'),
      takeawayNumber: 9,
      takeawayLabelFormat: 'NUMBER',
      takeawayPickupStatus: 'HANDED_OVER',
    });
    await expect(h.service.undoHandoverTakeawayOrder(204, 7)).rejects.toBeInstanceOf(ConflictException);
  });

  it('handoverAllTakeaways only settles today (+07:00) PAID + WAITING_PICKUP orders & getTableGrid scopes waiting takeaways to current VN day', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-17T01:00:00+07:00')); // 2026-12-16T18:00:00Z in VN Dec 17

    const h = createPickupHarness();
    h.tx.order.findMany
      .mockResolvedValueOnce([{ id: 301 }, { id: 302 }])
      .mockResolvedValueOnce([
        { id: 301, orderCode: 'HD-301' },
        { id: 302, orderCode: 'HD-302' },
      ]);
    const bulk = await h.service.handoverAllTakeaways(7);
    expect(bulk).toMatchObject({ count: 2, orderIds: [301, 302] });
    const bulkWhere = h.tx.order.findMany.mock.calls[0]?.[0]?.where;
    expect(bulkWhere).toMatchObject({
      orderType: 'TAKEAWAY',
      status: 'PAID',
      takeawayPickupStatus: 'WAITING_PICKUP',
      paidAt: { gte: new Date('2026-12-16T17:00:00.000Z') },
    });

    // Empty handoverAll returns 0 cleanly
    h.tx.order.findMany.mockResolvedValueOnce([]);
    const emptyBulk = await h.service.handoverAllTakeaways(7);
    expect(emptyBulk).toMatchObject({ count: 0, orderIds: [] });

    // getTableGrid queries today's PAID + WAITING_PICKUP alongside active SERVING/PENDING takeaways
    h.tx.diningTable.findMany.mockResolvedValueOnce([]);
    h.tx.order.findMany.mockResolvedValueOnce([
      {
        id: 401,
        orderCode: 'HD-401',
        orderType: 'TAKEAWAY',
        orderSource: 'POS_COUNTER',
        status: 'PAID',
        takeawayPickupStatus: 'WAITING_PICKUP',
        takeawayNumber: 5,
        takeawayLabelFormat: 'NUMBER',
        tableId: null,
        table: null,
        totalAmount: new Prisma.Decimal('65000.00'),
        note: null,
        createdAt: new Date('2026-12-17T00:30:00+07:00'),
        paidAt: new Date('2026-12-17T00:31:00+07:00'),
        handedOverAt: null,
        items: [{ kitchenStatus: 'NEW' }],
        _count: { items: 1 },
      },
    ]);
    const grid = await h.service.getTableGrid();
    expect(grid.takeaways[0]).toMatchObject({
      orderId: 401,
      status: 'PAID',
      takeawayPickupStatus: 'WAITING_PICKUP',
      hasUnprintedItems: true,
    });
  });

  it('blocks QR add-ons onto PAID takeaway orders (409)', async () => {
    const takeawayToken = 'e'.repeat(64);
    const h = createPickupHarness();
    h.tx.diningTable.findUnique.mockResolvedValue(null);
    h.tx.masterData.findUnique.mockResolvedValue({
      isActive: true,
      metadata: { qrToken: takeawayToken },
    });
    h.tx.product.findMany.mockResolvedValue([
      { id: 11, name: 'Mì bò', price: new Prisma.Decimal('45000.00'), station: 'BEP_NAU', isAvailable: true, modifierGroups: [] },
    ]);
    h.tx.order.findUnique
      .mockResolvedValueOnce({ id: 801, mergedIntoOrderId: null })
      .mockResolvedValueOnce({
        id: 801,
        orderCode: 'HD-801',
        tableId: null,
        orderType: 'TAKEAWAY',
        status: 'PAID',
        takeawayPickupStatus: 'WAITING_PICKUP',
        table: null,
      });

    await expect(
      h.service.createQrOrder({
        qrToken: takeawayToken,
        activeOrderId: 801,
        guestSessionToken: signTakeawayGuestSessionToken(801, 'HD-801'),
        items: [{ productId: 11, quantity: 1, modifiers: [] }],
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});
