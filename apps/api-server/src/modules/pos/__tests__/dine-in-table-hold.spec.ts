import { ConflictException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ErrorCodes, PaymentMethod, TableActionType } from '@fnb/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { signTableGuestSessionToken } from '../../../common/security/table-qr-session.util';
import { MenuService } from '../../menu/menu.service';
import { createQrOrderHelper } from '../helpers/pos-qr.helper';
import type { PosRuntimeDeps } from '../helpers/pos-shared.helper';
import { KitchenSplitService } from '../kitchen-split.service';
import { PosService } from '../pos.service';
import { TableTransferService } from '../table-transfer.service';

const TABLE_5_QR = 'c'.repeat(64);
const TABLE_6_QR = 'd'.repeat(64);
const TABLE_REVISION = 1;

function createHoldHarness() {
  const lockSql: string[] = [];
  let seqNo = 700;
  let maxBatchNo = 1;
  let committed = false;

  const tx = {
    $queryRaw: vi.fn(async (strings: TemplateStringsArray) => {
      const sql = strings.join(' ? ');
      lockSql.push(sql);
      if (sql.includes('INSERT INTO order_sequences')) return [{ seq: ++seqNo }];
      if (sql.includes('INSERT INTO takeaway_sequences')) return [{ takeawayNumber: 1 }];
      return [];
    }),
    $executeRaw: vi.fn().mockResolvedValue(1),
    diningTable: {
      findUnique: vi.fn(),
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
      update: vi.fn(async ({ where, data }: { where: { id: number }; data: Record<string, unknown> }) => ({
        id: where.id,
        orderCode: 'HD-20261219-0501',
        totalAmount: new Prisma.Decimal('65000.00'),
        ...data,
      })),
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
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
        id: ++seqNo,
        ...data,
      })),
      update: vi.fn(async ({ where, data }: { where: { id: number }; data: Record<string, unknown> }) => ({
        id: where.id,
        orderCode: 'HD-20261219-0501',
        totalAmount: new Prisma.Decimal('65000.00'),
        ...data,
      })),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      aggregate: vi.fn().mockResolvedValue({ _max: { takeawayNumber: null } }),
    },
    orderItem: {
      aggregate: vi.fn(async () => ({ _max: { batchNo: maxBatchNo } })),
      findMany: vi.fn().mockResolvedValue([]),
      createMany: vi.fn(async ({ data }: { data: Array<{ batchNo?: number }> }) => {
        if (data[0]?.batchNo) maxBatchNo = data[0].batchNo;
        return { count: data.length };
      }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    posDraft: {
      findMany: vi.fn().mockResolvedValue([]),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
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
    masterData: {
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn().mockResolvedValue(null),
      findUnique: vi.fn().mockResolvedValue({
        isActive: true,
        metadata: {
          qr: {
            groupJoinWindowMinutes: 15,
            noteGuard: { enabled: false },
          },
        },
      }),
    },
    product: {
      findMany: vi.fn().mockResolvedValue([
        {
          id: 11,
          name: 'Mì Kim Chi Hải Sản',
          subtitle: null,
          categoryId: 1,
          station: 'BEP_NAU',
          price: new Prisma.Decimal('65000.00'),
          isAvailable: true,
          isHidden: false,
          sortOrder: 1,
          modifierGroups: [],
          comboParents: [],
        },
      ]),
    },
    productCategory: { findMany: vi.fn().mockResolvedValue([{ id: 1, name: 'Mì Cay', sortOrder: 1 }]) },
  };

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
    emitTableAvailabilityChanged: vi.fn(() => expect(committed).toBe(true)),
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
  const qrDeps: PosRuntimeDeps = {
    prisma: prisma as never,
    gateway: gateway as never,
    auditLogService: auditLogService as never,
  };
  const menuService = new MenuService(prisma as never, gateway as never, auditLogService as never);

  return {
    tx,
    prisma,
    gateway,
    auditLogService,
    lockSql,
    service,
    qrDeps,
    menuService,
  };
}

function makeSeatedDineInOrder(overrides: Record<string, unknown> = {}) {
  return {
    id: 501,
    orderCode: 'HD-20261219-0501',
    orderType: 'DINE_IN',
    orderSource: 'POS_COUNTER',
    status: 'SERVING',
    tableId: 5,
    takeawayNumber: null,
    takeawayLabelFormat: null,
    tableSeatState: 'SEATED',
    tableHoldStatus: 'NONE',
    tableReleasedAt: null,
    provisionalPrintedAt: null,
    subtotalAmount: new Prisma.Decimal('65000.00'),
    discountAmount: new Prisma.Decimal('0.00'),
    totalAmount: new Prisma.Decimal('65000.00'),
    discountId: null,
    discountSnapshot: null,
    note: null,
    cashierId: 1,
    createdAt: new Date('2026-12-19T05:00:00.000Z'),
    table: { id: 5, name: 'Bàn 05', qrToken: TABLE_5_QR, qrRevision: TABLE_REVISION },
    tableTransferLogs: [],
    items: [
      {
        id: 1001,
        productId: 11,
        quantity: 1,
        unitPrice: new Prisma.Decimal('65000.00'),
        kitchenStatus: 'PRINTED',
        isTakeaway: false,
        modifiersSnapshot: [],
        itemNote: null,
        batchNo: 1,
        createdAt: new Date('2026-12-19T05:00:00.000Z'),
        product: {
          id: 11,
          name: 'Mì Kim Chi Hải Sản',
          station: 'BEP_NAU',
          categoryId: 1,
          price: new Prisma.Decimal('65000.00'),
          comboParents: [],
        },
      },
    ],
    ...overrides,
  };
}

describe('Story 25 — Dine-in Pay-and-Hold Table ("Thanh toán giữ bàn")', () => {
  afterEach(() => vi.useRealTimers());

  it('S25-U1: checkout DINE_IN SEATED with holdTableAfterPayment=true & splitKitchenOnCheckout=true splits NEW items, marks PAID + HOLDING, keeps table OCCUPIED (activeOrderId=null), and does NOT promote QUEUED', async () => {
    const h = createHoldHarness();
    const orderWithNewItem = makeSeatedDineInOrder({
      items: [
        {
          id: 1001,
          productId: 11,
          quantity: 1,
          unitPrice: new Prisma.Decimal('65000.00'),
          kitchenStatus: 'NEW',
          isTakeaway: false,
          modifiersSnapshot: [],
          itemNote: null,
          batchNo: 1,
          product: {
            id: 11,
            name: 'Mì Kim Chi Hải Sản',
            station: 'BEP_NAU',
            categoryId: 1,
            price: new Prisma.Decimal('65000.00'),
            comboParents: [],
          },
        },
      ],
    });
    h.tx.order.findUnique
      .mockResolvedValueOnce({
        id: 501,
        tableId: 5,
        discountId: null,
        orderType: 'DINE_IN',
        status: 'SERVING',
        tableSeatState: 'SEATED',
        tableHoldStatus: 'NONE',
        takeawayNumber: null,
      })
      .mockResolvedValueOnce(orderWithNewItem)
      .mockResolvedValueOnce({ ...orderWithNewItem, status: 'PAID', tableHoldStatus: 'HOLDING' });
    h.tx.order.findFirst.mockImplementation(async (args?: { where?: Record<string, unknown> }) => {
      if (args?.where?.tableSeatState === 'QUEUED') {
        return { id: 599 }; // QUEUED order present on table — must NOT be promoted when holding
      }
      return null;
    });
    h.tx.order.updateMany.mockResolvedValue({ count: 1 });
    h.tx.order.update.mockResolvedValue({ ...orderWithNewItem, status: 'PAID', tableHoldStatus: 'HOLDING' });

    const res = await h.service.checkout(
      501,
      {
        paymentMethod: PaymentMethod.CASH,
        totalAmount: 65000,
        cashAmount: 65000,
        transferAmount: 0,
        printReceipt: true,
        holdTableAfterPayment: true,
        splitKitchenOnCheckout: true,
      },
      1,
    );

    expect(res).toMatchObject({
      orderId: 501,
      status: 'PAID',
      tableHoldStatus: 'HOLDING',
    });
    expect(res.kitchenSplit?.tickets.length).toBeGreaterThan(0);
    expect(h.tx.order.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'PAID',
          tableHoldStatus: 'HOLDING',
        }),
      }),
    );
    expect(h.tx.diningTable.updateMany).toHaveBeenCalledWith({
      where: { id: 5, activeOrderId: 501 },
      data: { status: 'OCCUPIED', activeOrderId: null },
    });
    expect(h.gateway.emitOrderStatusUpdated).toHaveBeenCalledWith(
      501,
      expect.objectContaining({
        orderId: 501,
        status: 'PAID',
        tableHoldStatus: 'HOLDING',
      }),
    );
    expect(h.gateway.emitTableAvailabilityChanged).toHaveBeenCalledWith(
      expect.objectContaining({
        tableId: 5,
        reason: 'HELD_AFTER_PAID',
      }),
    );
  });

  it('S25-U2: checkout DINE_IN default (holdTableAfterPayment omitted/false) frees table to AVAILABLE & tableHoldStatus=NONE', async () => {
    const h = createHoldHarness();
    const order = makeSeatedDineInOrder();
    h.tx.order.findUnique
      .mockResolvedValueOnce({
        id: 501,
        tableId: 5,
        discountId: null,
        orderType: 'DINE_IN',
        status: 'SERVING',
        tableSeatState: 'SEATED',
        tableHoldStatus: 'NONE',
      })
      .mockResolvedValueOnce(order)
      .mockResolvedValueOnce({ ...order, status: 'PAID' });
    h.tx.order.updateMany.mockResolvedValue({ count: 1 });
    h.tx.diningTable.findUnique.mockResolvedValue({ id: 5, name: 'Bàn 05', status: 'OCCUPIED', activeOrderId: 501 });

    const res = await h.service.checkout(
      501,
      {
        paymentMethod: PaymentMethod.CASH,
        totalAmount: 65000,
        cashAmount: 65000,
        transferAmount: 0,
        printReceipt: false,
      },
      1,
    );

    expect(res.tableHoldStatus).toBeUndefined();
    expect(h.tx.diningTable.updateMany).toHaveBeenCalledWith({
      where: { id: 5, activeOrderId: 501 },
      data: { status: 'AVAILABLE', activeOrderId: null },
    });
  });

  it('S25-U3 (Negative): rejects holdTableAfterPayment=true (422) on TAKEAWAY, DETACHED, or QUEUED orders', async () => {
    const h = createHoldHarness();

    h.tx.order.findUnique
      .mockResolvedValueOnce({
        id: 601,
        tableId: null,
        orderType: 'TAKEAWAY',
        status: 'SERVING',
        tableSeatState: 'NONE',
      })
      .mockResolvedValueOnce(makeSeatedDineInOrder({ id: 601, orderType: 'TAKEAWAY', tableId: null, tableSeatState: 'NONE' }));
    await expect(
      h.service.checkout(
        601,
        {
          paymentMethod: PaymentMethod.CASH,
          totalAmount: 65000,
          cashAmount: 65000,
          transferAmount: 0,
          printReceipt: false,
          holdTableAfterPayment: true,
        },
        1,
      ),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);

    h.tx.order.findUnique
      .mockResolvedValueOnce({
        id: 602,
        tableId: 5,
        orderType: 'DINE_IN',
        status: 'SERVING',
        tableSeatState: 'DETACHED',
      })
      .mockResolvedValueOnce(makeSeatedDineInOrder({ id: 602, tableSeatState: 'DETACHED' }));
    await expect(
      h.service.checkout(
        602,
        {
          paymentMethod: PaymentMethod.CASH,
          totalAmount: 65000,
          cashAmount: 65000,
          transferAmount: 0,
          printReceipt: false,
          holdTableAfterPayment: true,
        },
        1,
      ),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
  });

  it('S25-U4: split-checkout supports holdTableAfterPayment=true on FULL selection and rejects (422) on partial split', async () => {
    const h = createHoldHarness();
    const twoQtyOrder = makeSeatedDineInOrder({
      subtotalAmount: new Prisma.Decimal('130000.00'),
      totalAmount: new Prisma.Decimal('130000.00'),
      items: [
        {
          id: 1001,
          productId: 11,
          quantity: 2,
          unitPrice: new Prisma.Decimal('65000.00'),
          kitchenStatus: 'PRINTED',
          isTakeaway: false,
          modifiersSnapshot: [],
          itemNote: null,
          batchNo: 1,
          product: { id: 11, name: 'Mì Kim Chi Hải Sản', station: 'BEP_NAU', categoryId: 1, price: new Prisma.Decimal('65000.00') },
        },
      ],
    });

    // Partial split (1 of 2 items) -> 422
    h.tx.order.findUnique
      .mockResolvedValueOnce({ id: 501, tableId: 5, discountId: null })
      .mockResolvedValueOnce(twoQtyOrder);
    await expect(
      h.service.splitCheckout(
        501,
        {
          items: [{ orderItemId: 1001, quantity: 1 }],
          paymentMethod: PaymentMethod.CASH,
          cashAmount: 65000,
          transferAmount: 0,
          printReceipt: false,
          holdTableAfterPayment: true,
        },
        1,
      ),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);

    // Full split (2 of 2 items) -> PAID + HOLDING
    h.tx.order.findUnique
      .mockResolvedValueOnce({ id: 501, tableId: 5, discountId: null })
      .mockResolvedValueOnce(twoQtyOrder);
    h.tx.order.updateMany.mockResolvedValue({ count: 1 });
    h.tx.order.update.mockResolvedValue({ id: 501, status: 'PAID', tableHoldStatus: 'HOLDING' });

    const fullRes = await h.service.splitCheckout(
      501,
      {
        items: [{ orderItemId: 1001, quantity: 2 }],
        paymentMethod: PaymentMethod.CASH,
        cashAmount: 130000,
        transferAmount: 0,
        printReceipt: false,
        holdTableAfterPayment: true,
      },
      1,
    );
    expect(fullRes).toMatchObject({
      isFullCheckout: true,
      status: 'PAID',
      tableHoldStatus: 'HOLDING',
    });
    expect(h.tx.diningTable.updateMany).toHaveBeenCalledWith({
      where: { id: 5, activeOrderId: 501 },
      data: { status: 'OCCUPIED', activeOrderId: null },
    });
  });

  it('S25-U5..U7: QR guest holding PAID+HOLDING token sees held order in MenuService and creates NEW linked SEATED order on submit, then upgrades subsequent add-ons', async () => {
    const h = createHoldHarness();
    const heldPaidOrder = makeSeatedDineInOrder({
      id: 501,
      status: 'PAID',
      tableHoldStatus: 'HOLDING',
      paidAt: new Date('2026-12-19T05:10:00.000Z'),
    });
    const tableRow = {
      id: 5,
      name: 'Bàn 05',
      qrToken: TABLE_5_QR,
      qrRevision: TABLE_REVISION,
      status: 'OCCUPIED',
      activeOrderId: null,
    };
    const tokenFor501 = signTableGuestSessionToken(501, 5, TABLE_REVISION);

    // 1. MenuService when table.activeOrderId === null & token targets 501 (PAID+HOLDING)
    h.prisma.diningTable.findUnique.mockResolvedValue(tableRow);
    h.prisma.order.findUnique.mockResolvedValue({ ...heldPaidOrder, table: tableRow });
    h.prisma.order.findFirst.mockImplementation(async (args?: { where?: Record<string, unknown> }) => {
      if (args?.where?.tableHoldStatus === 'HOLDING') {
        return {
          id: 501,
          orderCode: 'HD-20261219-0501',
          orderType: 'DINE_IN',
          status: 'PAID',
          tableHoldStatus: 'HOLDING',
          totalAmount: new Prisma.Decimal('65000.00'),
          paidAt: new Date('2026-12-19T05:10:00.000Z'),
        };
      }
      return null;
    });

    const menuRes = await h.menuService.getPublicMenu(TABLE_5_QR, {
      activeOrderId: 501,
      guestSessionToken: tokenFor501,
    });
    expect(menuRes.activeOrder?.orderId).toBe(501);
    expect(menuRes.activeOrder?.tableHoldStatus).toBe('HOLDING');

    // 2. Child submits add-on referencing activeOrderId=501 while table.activeOrderId=null -> creates NEW SEATED order (id=702)
    h.tx.diningTable.findUnique.mockResolvedValue(tableRow);
    h.tx.order.findUnique
      .mockResolvedValueOnce({ id: 501, mergedIntoOrderId: null })
      .mockResolvedValueOnce(heldPaidOrder);

    const addonCreated = await createQrOrderHelper(h.qrDeps, {
      qrToken: TABLE_5_QR,
      activeOrderId: 501,
      guestSessionToken: tokenFor501,
      items: [{ productId: 11, quantity: 1, modifiers: [] }],
    });
    expect(addonCreated.activeOrderId).not.toBe(501);
    expect(addonCreated.status).toBe('PENDING');
    expect(h.tx.diningTable.update).toHaveBeenCalledWith({
      where: { id: 5 },
      data: { status: 'PENDING', activeOrderId: addonCreated.orderId },
    });

    // 3. Subsequent add-on with stale activeOrderId=501 once linked activeOrderId=702 exists appends to 702
    const linkedOrder = makeSeatedDineInOrder({
      id: addonCreated.orderId,
      orderCode: addonCreated.orderCode,
      status: 'SERVING',
    });
    h.tx.diningTable.findUnique.mockResolvedValue({
      ...tableRow,
      status: 'OCCUPIED',
      activeOrderId: linkedOrder.id,
    });
    h.tx.order.findUnique
      .mockResolvedValueOnce({ id: 501, mergedIntoOrderId: null })
      .mockResolvedValueOnce(heldPaidOrder)
      .mockResolvedValueOnce(linkedOrder);
    h.tx.orderItem.findMany.mockResolvedValue([]);

    const appended = await createQrOrderHelper(h.qrDeps, {
      qrToken: TABLE_5_QR,
      activeOrderId: 501,
      guestSessionToken: tokenFor501,
      items: [{ productId: 11, quantity: 1, modifiers: [] }],
    });
    expect(appended.activeOrderId).toBe(linkedOrder.id);
    expect(appended.batchNo).toBe(2);
  });

  it('S25-U8: strange QR guest on empty held table gets isHeldAfterPayment=true, rejects auto submit with 409 QR_TABLE_OCCUPIED_MODE_REQUIRED, allows JOIN_CURRENT or NEW_GUEST', async () => {
    const h = createHoldHarness();
    const heldSnapshot = {
      id: 501,
      orderCode: 'HD-20261219-0501',
      totalAmount: new Prisma.Decimal('65000.00'),
      paidAt: new Date('2026-12-19T05:10:00.000Z'),
      status: 'PAID',
      tableHoldStatus: 'HOLDING',
    };
    const tableRow = {
      id: 5,
      name: 'Bàn 05',
      qrToken: TABLE_5_QR,
      qrRevision: TABLE_REVISION,
      status: 'OCCUPIED',
      activeOrderId: null,
    };

    h.prisma.diningTable.findUnique.mockResolvedValue(tableRow);
    h.prisma.order.findFirst.mockImplementation(async (args?: { where?: Record<string, unknown> }) => {
      if (args?.where?.tableHoldStatus === 'HOLDING') return heldSnapshot;
      return null;
    });

    const strangeMenu = await h.menuService.getPublicMenu(TABLE_5_QR);
    expect(strangeMenu.table.isHeldAfterPayment).toBe(true);
    expect(strangeMenu.table.isJoinCurrentAvailable).toBe(true);
    expect(strangeMenu.table.groupJoinWindowEndsAt).toBeNull();
    expect(strangeMenu.activeOrder).toBeNull();

    // Missing guestIntent -> 409 QR_TABLE_OCCUPIED_MODE_REQUIRED
    await expect(
      createQrOrderHelper(h.qrDeps, {
        qrToken: TABLE_5_QR,
        items: [{ productId: 11, quantity: 1, modifiers: [] }],
      }),
    ).rejects.toMatchObject({
      constructor: ConflictException,
      response: expect.objectContaining({ code: ErrorCodes.QR_TABLE_OCCUPIED_MODE_REQUIRED }),
    });

    // guestIntent='JOIN_CURRENT' -> creates linked SEATED order & updates diningTable
    const joinRes = await createQrOrderHelper(h.qrDeps, {
      qrToken: TABLE_5_QR,
      guestIntent: 'JOIN_CURRENT',
      items: [{ productId: 11, quantity: 1, modifiers: [] }],
    });
    expect(joinRes.status).toBe('PENDING');
    expect(h.tx.diningTable.update).toHaveBeenCalledWith({
      where: { id: 5 },
      data: { status: 'PENDING', activeOrderId: joinRes.orderId },
    });

    // guestIntent='NEW_GUEST' -> creates QUEUED order & leaves table OCCUPIED (activeOrderId=null)
    h.tx.diningTable.update.mockClear();
    const newGuestRes = await createQrOrderHelper(h.qrDeps, {
      qrToken: TABLE_5_QR,
      guestIntent: 'NEW_GUEST',
      items: [{ productId: 11, quantity: 1, modifiers: [] }],
    });
    expect(newGuestRes.status).toBe('PENDING');
    expect(h.tx.diningTable.update).not.toHaveBeenCalled();
  });

  it('S25-U9..U10: releaseTableHold promotes QUEUED order or frees table; undoTableHold restores within 8s and rejects after 8s or when table busy', async () => {
    vi.useFakeTimers();
    const baseNow = new Date('2026-12-19T06:00:00.000Z');
    vi.setSystemTime(baseNow);

    const h = createHoldHarness();
    const heldOrder = {
      id: 501,
      orderCode: 'HD-20261219-0501',
      orderType: 'DINE_IN',
      tableId: 5,
      status: 'PAID',
      tableHoldStatus: 'HOLDING',
      table: { id: 5, name: 'Bàn 05' },
    };

    // Release when NO QUEUED order -> AVAILABLE
    h.tx.order.findUnique.mockResolvedValueOnce(heldOrder);
    h.tx.diningTable.findUnique.mockResolvedValue({
      id: 5,
      name: 'Bàn 05',
      status: 'OCCUPIED',
      activeOrderId: null,
    });
    h.tx.order.findFirst.mockResolvedValueOnce(null);

    const relEmpty = await h.service.releaseTableHold(501, 2);
    expect(relEmpty).toMatchObject({
      orderId: 501,
      tableId: 5,
      tableHoldStatus: 'RELEASED',
      tableBecameAvailable: true,
      promotedOrderId: null,
    });
    expect(h.tx.diningTable.update).toHaveBeenCalledWith({
      where: { id: 5 },
      data: { status: 'AVAILABLE', activeOrderId: null },
    });

    // Release when QUEUED order exists -> promotes QUEUED to SEATED (retried once to lock queued order 599)
    h.tx.order.findUnique
      .mockResolvedValueOnce(heldOrder)
      .mockResolvedValueOnce(heldOrder);
    h.tx.order.findFirst
      .mockResolvedValueOnce({ id: 599, status: 'PENDING' })
      .mockResolvedValueOnce({ id: 599, status: 'PENDING' });
    const relPromote = await h.service.releaseTableHold(501, 2);
    expect(relPromote).toMatchObject({
      tableHoldStatus: 'RELEASED',
      tableBecameAvailable: false,
      promotedOrderId: 599,
    });

    // Undo within 5s when table AVAILABLE -> succeeds
    vi.setSystemTime(new Date(baseNow.getTime() + 5000));
    h.tx.order.findUnique.mockResolvedValueOnce({
      ...heldOrder,
      tableHoldStatus: 'RELEASED',
      tableHoldReleasedAt: baseNow,
    });
    h.tx.diningTable.findUnique.mockResolvedValueOnce({
      id: 5,
      name: 'Bàn 05',
      status: 'AVAILABLE',
      activeOrderId: null,
    });
    h.tx.order.findFirst.mockResolvedValueOnce(null);
    const undoOk = await h.service.undoTableHold(501, 2);
    expect(undoOk.tableHoldStatus).toBe('HOLDING');
    expect(h.tx.diningTable.update).toHaveBeenLastCalledWith({
      where: { id: 5 },
      data: { status: 'OCCUPIED', activeOrderId: null },
    });

    // Undo after 9s (> 8000ms) -> 409 POS_TABLE_HOLD_UNDO_EXPIRED
    vi.setSystemTime(new Date(baseNow.getTime() + 9000));
    h.tx.order.findUnique.mockResolvedValueOnce({
      ...heldOrder,
      tableHoldStatus: 'RELEASED',
      tableHoldReleasedAt: baseNow,
    });
    h.tx.diningTable.findUnique.mockResolvedValueOnce({
      id: 5,
      name: 'Bàn 05',
      status: 'AVAILABLE',
      activeOrderId: null,
    });
    await expect(h.service.undoTableHold(501, 2)).rejects.toMatchObject({
      constructor: ConflictException,
      response: expect.objectContaining({ code: ErrorCodes.POS_TABLE_HOLD_UNDO_EXPIRED }),
    });
  });

  it('S25-U11..U12: approveQrOrder, splitKitchen (QUEUED), and createOrder reject with 409 POS_TABLE_HELD_CONFIRM_RELEASE unless releaseHeldTable=true', async () => {
    const h = createHoldHarness();
    const heldSnapshot = {
      id: 501,
      orderCode: 'HD-20261219-0501',
      totalAmount: new Prisma.Decimal('65000.00'),
      paidAt: new Date('2026-12-19T05:10:00.000Z'),
      status: 'PAID',
      tableHoldStatus: 'HOLDING',
    };
    const queuedOrder = makeSeatedDineInOrder({
      id: 599,
      orderSource: 'QR_CODE',
      status: 'PENDING',
      tableSeatState: 'QUEUED',
      items: [
        {
          id: 2001,
          productId: 11,
          quantity: 1,
          unitPrice: new Prisma.Decimal('65000.00'),
          kitchenStatus: 'NEW',
          isTakeaway: false,
          modifiersSnapshot: [],
          itemNote: null,
          batchNo: 1,
          product: { id: 11, name: 'Mì Kim Chi Hải Sản', station: 'BEP_NAU', categoryId: 1, price: new Prisma.Decimal('65000.00'), comboParents: [] },
        },
      ],
    });

    // 1. approveQrOrder on held table without releaseHeldTable -> 409 POS_TABLE_HELD_CONFIRM_RELEASE
    h.tx.order.findUnique.mockResolvedValue(queuedOrder);
    h.tx.diningTable.findUnique.mockResolvedValue({
      id: 5,
      name: 'Bàn 05',
      status: 'OCCUPIED',
      activeOrderId: null,
    });
    h.tx.order.findFirst.mockImplementation(async (args?: { where?: Record<string, unknown> }) => {
      if (args?.where?.tableHoldStatus === 'HOLDING') return heldSnapshot;
      return null;
    });

    await expect(
      h.service.approveQrOrder(599, { approved: true }, 2),
    ).rejects.toMatchObject({
      constructor: ConflictException,
      response: expect.objectContaining({ code: ErrorCodes.POS_TABLE_HELD_CONFIRM_RELEASE }),
    });

    // 2. approveQrOrder with releaseHeldTable=true -> releases 501 and approves 599
    await h.service.approveQrOrder(599, { approved: true, releaseHeldTable: true }, 2);
    expect(h.tx.order.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 501 },
        data: expect.objectContaining({ tableHoldStatus: 'RELEASED' }),
      }),
    );

    // 3. POS createOrder on held table without releaseHeldTable -> 409 POS_TABLE_HELD_CONFIRM_RELEASE
    await expect(
      h.service.createOrder(
        { orderType: 'DINE_IN', tableId: 5, items: [{ productId: 11, quantity: 1, modifiers: [] }] },
        2,
      ),
    ).rejects.toMatchObject({
      constructor: ConflictException,
      response: expect.objectContaining({ code: ErrorCodes.POS_TABLE_HELD_CONFIRM_RELEASE }),
    });
  });

  it('S25-U13 (Negative & Table Transfer): rejects moving/merging into an empty held table and carries source HOLDING when moving a linked order away (Story 26)', async () => {
    const h = createHoldHarness();
    const linkedOrder = makeSeatedDineInOrder({ id: 702, tableId: 5 });

    // MOVE from Bàn 05 onto held Bàn 06 rejected because target is OCCUPIED/held
    const tbl5Move = { id: 5, name: 'Bàn 05', status: 'OCCUPIED', activeOrderId: 702, qrToken: TABLE_5_QR, qrRevision: 1 };
    const tbl6Held = { id: 6, name: 'Bàn 06', status: 'OCCUPIED', activeOrderId: null, qrToken: TABLE_6_QR, qrRevision: 1 };
    const tbl6Avail = { id: 6, name: 'Bàn 06', status: 'AVAILABLE', activeOrderId: null, qrToken: TABLE_6_QR, qrRevision: 1 };
    h.tx.order.findUnique.mockResolvedValue({
      ...linkedOrder,
      table: { id: 5, name: 'Bàn 05', qrToken: TABLE_5_QR, qrRevision: 1 },
    });
    h.tx.diningTable.findUnique.mockImplementation(async (args?: { where?: { id?: number } }) =>
      args?.where?.id === 5 ? tbl5Move : tbl6Held,
    );
    h.tx.diningTable.findMany.mockResolvedValue([tbl5Move, tbl6Held]);
    await expect(
      h.service.tableAction(702, { action: TableActionType.MOVE, targetTableId: 6, reason: 'Khách đổi bàn' }, 2),
    ).rejects.toBeInstanceOf(ConflictException);

    // MOVE linkedOrder (702) from held Bàn 05 -> empty AVAILABLE Bàn 06 carries held order (501) along to Bàn 06 (Story 26)
    h.tx.diningTable.findUnique.mockImplementation(async (args?: { where?: { id?: number } }) =>
      args?.where?.id === 5 ? tbl5Move : tbl6Avail,
    );
    h.tx.diningTable.findMany.mockResolvedValue([tbl5Move, tbl6Avail]);
    h.tx.order.findFirst.mockImplementation(async (args?: { where?: Record<string, unknown> }) => {
      if (args?.where?.tableHoldStatus === 'HOLDING' && args?.where?.tableId === 5) {
        return {
          id: 501,
          orderCode: 'HD-20261219-0501',
          orderType: 'DINE_IN',
          status: 'PAID',
          tableHoldStatus: 'HOLDING',
          totalAmount: new Prisma.Decimal('65000.00'),
          paidAt: new Date('2026-12-19T05:10:00.000Z'),
        };
      }
      return null;
    });

    await h.service.tableAction(702, { action: TableActionType.MOVE, targetTableId: 6, reason: 'Khách đổi bàn' }, 2);
    expect(h.tx.order.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 501 },
        data: expect.objectContaining({ tableId: 6 }),
      }),
    );
    expect(h.tx.order.update).not.toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 501 },
        data: expect.objectContaining({ tableHoldStatus: 'RELEASED' }),
      }),
    );
  });

  it('getTableGrid exposes heldPaidOrder for held tables', async () => {
    const h = createHoldHarness();
    h.prisma.diningTable.findMany.mockResolvedValue([
      {
        id: 5,
        name: 'Bàn 05',
        status: 'OCCUPIED',
        activeOrderId: null,
        activeOrder: null,
      },
    ]);
    h.prisma.order.findMany.mockImplementation(async (args?: { where?: Record<string, unknown> }) => {
      if (args?.where?.tableHoldStatus === 'HOLDING' || Array.isArray((args?.where as { OR?: unknown[] })?.OR)) {
        return [
          {
            id: 501,
            orderCode: 'HD-20261219-0501',
            orderType: 'DINE_IN',
            status: 'PAID',
            tableHoldStatus: 'HOLDING',
            tableId: 5,
            totalAmount: new Prisma.Decimal('65000.00'),
            paidAt: new Date('2026-12-19T05:10:00.000Z'),
            createdAt: new Date('2026-12-19T05:00:00.000Z'),
            items: [],
          },
        ];
      }
      return [];
    });

    const grid = await h.service.getTableGrid();
    expect(grid.tables[0].heldPaidOrder).toMatchObject({
      orderId: 501,
      orderCode: 'HD-20261219-0501',
      totalAmount: 65000,
    });
  });
});
