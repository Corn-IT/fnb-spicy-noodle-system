import { Prisma } from '@prisma/client';
import { ErrorCodes, SocketEvents } from '@fnb/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createQrOrderHelper } from '../helpers/pos-qr.helper';
import type { PosRuntimeDeps } from '../helpers/pos-shared.helper';

const TABLE_10_QR = 'a'.repeat(64);
const TABLE_11_QR = 'b'.repeat(64);
const TAKEAWAY_QR = 't'.repeat(64);
const SUBMISSION_UUID_1 = '11111111-1111-4111-8111-111111111111';
const SUBMISSION_UUID_2 = '22222222-2222-4222-8222-222222222222';

function makeProduct(id = 11, name = 'Mì Cay Bò', price = '55000.00', station = 'BEP_NAU') {
  return {
    id,
    name,
    subtitle: null,
    categoryId: 1,
    station,
    price: new Prisma.Decimal(price),
    isAvailable: true,
    isHidden: false,
    sortOrder: 1,
    modifierGroups: [],
    comboParents: [],
  };
}

function makeHarness(groupJoinWindowMinutes: number | unknown = 15) {
  const lockCalls: string[] = [];
  let seqNo = 600;
  let maxBatchNo = 1;

  const tx = {
    $queryRaw: vi.fn(async (strings: TemplateStringsArray) => {
      const sql = strings.join(' ? ');
      lockCalls.push(sql);
      if (sql.includes('INSERT INTO order_sequences')) return [{ seq: ++seqNo }];
      if (sql.includes('INSERT INTO takeaway_sequences')) return [{ takeawayNumber: 1 }];
      return [];
    }),
    $executeRaw: vi.fn(async () => 1),
    diningTable: {
      findUnique: vi.fn(),
      findFirst: vi.fn(async () => null),
      findMany: vi.fn(async () => []),
      update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => data),
      updateMany: vi.fn(async () => ({ count: 1 })),
    },
    order: {
      findUnique: vi.fn(),
      findFirst: vi.fn(async () => null),
      findMany: vi.fn(async () => []),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({ id: ++seqNo, ...data })),
      update: vi.fn(async ({ where, data }: { where: { id: number }; data: Record<string, unknown> }) => ({
        id: where.id,
        ...data,
      })),
    },
    orderItem: {
      aggregate: vi.fn(async () => ({ _max: { batchNo: maxBatchNo } })),
      createMany: vi.fn(async ({ data }: { data: Array<{ batchNo?: number }> }) => {
        if (data[0]?.batchNo) maxBatchNo = data[0].batchNo;
        return { count: data.length };
      }),
      findMany: vi.fn(async () => []),
    },
    product: {
      findMany: vi.fn(async (args?: { where?: { id?: { in?: number[] } } }) => {
        const all = [makeProduct(11), makeProduct(12, 'Trà Đào', '25000.00', 'PHA_CHE')];
        const ids = args?.where?.id?.in;
        return Array.isArray(ids) ? all.filter((p) => ids.includes(p.id)) : all;
      }),
    },
    masterData: {
      findFirst: vi.fn(async () => null),
      findUnique: vi.fn(async (args?: { where?: { category_normalizedName?: { normalizedName?: string } } }) => {
        const norm = args?.where?.category_normalizedName?.normalizedName;
        if (norm === 'takeaway_qr_config') {
          return {
            isActive: true,
            metadata: { qrToken: TAKEAWAY_QR },
          };
        }
        return {
          isActive: true,
          metadata: {
            qr: {
              groupJoinWindowMinutes,
              noteGuard: { enabled: false },
            },
          },
        };
      }),
    },
    takeawaySequence: {
      upsert: vi.fn(async () => ({ lastNumber: 1 })),
    },
  };

  const prisma = {
    $transaction: vi.fn(async (cb: (client: typeof tx) => Promise<unknown>) => cb(tx)),
    masterData: tx.masterData,
  };

  const gateway = {
    emitQrNewOrder: vi.fn(),
    emitQrAddonOrder: vi.fn(),
    emitOrderStatusUpdated: vi.fn(),
    emitTableGridSync: vi.fn(),
    emitTableOrderNotice: vi.fn(),
    emitQrOrderNotice: vi.fn(),
    emitTableAvailabilityChanged: vi.fn(),
  };

  const webPushService = {
    notifyQrNewOrder: vi.fn(async () => undefined),
    notifyQrAddonOrder: vi.fn(async () => undefined),
  };

  const deps = {
    prisma,
    gateway,
    webPushService,
  } as unknown as PosRuntimeDeps;

  return {
    tx,
    prisma,
    gateway,
    webPushService,
    deps,
    lockCalls,
    setMaxBatchNo: (n: number) => {
      maxBatchNo = n;
    },
  };
}

describe('Story 24 — QR Group-Join Time Window & Idempotency (createQrOrderHelper)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-17T12:15:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('should auto-join within window when table is PENDING (S24-H01/U1) and emit addon events', async () => {
    const h = makeHarness(15);
    const createdAt = new Date('2026-12-17T12:13:00.000Z'); // 2 mins ago
    h.tx.diningTable.findUnique.mockResolvedValue({
      id: 10,
      name: 'Bàn 10',
      status: 'PENDING',
      activeOrderId: 101,
      qrToken: TABLE_10_QR,
      qrRevision: 1,
    });
    h.tx.order.findUnique.mockResolvedValue({
      id: 101,
      orderCode: 'HD-20261217-0101',
      orderType: 'DINE_IN',
      orderSource: 'QR_CODE',
      tableId: 10,
      status: 'PENDING',
      tableSeatState: 'SEATED',
      provisionalPrintedAt: null,
      subtotalAmount: new Prisma.Decimal('55000.00'),
      totalAmount: new Prisma.Decimal('55000.00'),
      createdAt,
      table: { id: 10, name: 'Bàn 10', qrToken: TABLE_10_QR, qrRevision: 1 },
    });
    h.tx.orderItem.findMany
      .mockResolvedValueOnce([]) // clientSubmissionId lookup (none)
      .mockResolvedValueOnce([
        {
          id: 1,
          productId: 11,
          quantity: 1,
          unitPrice: new Prisma.Decimal('55000.00'),
          modifiersSnapshot: [],
          kitchenStatus: 'NEW',
          product: { categoryId: 1 },
        },
        {
          id: 2,
          productId: 12,
          quantity: 1,
          unitPrice: new Prisma.Decimal('25000.00'),
          modifiersSnapshot: [],
          kitchenStatus: 'NEW',
          product: { categoryId: 1 },
        },
      ]);

    const res = await createQrOrderHelper(h.deps, {
      qrToken: TABLE_10_QR,
      clientSubmissionId: SUBMISSION_UUID_1,
      items: [{ productId: 12, quantity: 1, modifiers: [] }],
    });

    expect(res.orderId).toBe(101);
    expect(res.batchNo).toBe(2);
    expect(res.autoJoined).toBe(true);
    expect(res.joinedOrderCreatedAt).toBe(createdAt.toISOString());
    expect(res.guestSessionToken).toBeTruthy();
    expect(res.totalAmount).toBe(80000);
    expect(h.tx.orderItem.createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: [
          expect.objectContaining({
            orderId: 101,
            productId: 12,
            batchNo: 2,
            itemSource: 'QR_CODE',
            clientSubmissionId: SUBMISSION_UUID_1,
          }),
        ],
      }),
    );
    expect(h.gateway.emitQrNewOrder).not.toHaveBeenCalled();
    expect(h.gateway.emitQrAddonOrder).toHaveBeenCalledWith(
      expect.objectContaining({ orderId: 101, batchNo: 2 }),
    );
    expect(h.gateway.emitQrOrderNotice).toHaveBeenCalledWith(
      101,
      expect.objectContaining({ kind: 'GUEST_ADDON_ADDED', batchNo: 2 }),
    );
  });

  it('should auto-join within window when table is OCCUPIED/SERVING or POS-created (S24-H02/H03)', async () => {
    const h = makeHarness(15);
    const createdAt = new Date('2026-12-17T12:10:00.000Z');
    h.tx.diningTable.findUnique.mockResolvedValue({
      id: 10,
      name: 'Bàn 10',
      status: 'OCCUPIED',
      activeOrderId: 102,
      qrToken: TABLE_10_QR,
      qrRevision: 1,
    });
    h.tx.order.findUnique.mockResolvedValue({
      id: 102,
      orderCode: 'HD-20261217-0102',
      orderType: 'DINE_IN',
      orderSource: 'POS_COUNTER',
      tableId: 10,
      status: 'SERVING',
      tableSeatState: 'SEATED',
      provisionalPrintedAt: null,
      subtotalAmount: new Prisma.Decimal('55000.00'),
      totalAmount: new Prisma.Decimal('55000.00'),
      createdAt,
      table: { id: 10, name: 'Bàn 10', qrToken: TABLE_10_QR, qrRevision: 1 },
    });

    const res = await createQrOrderHelper(h.deps, {
      qrToken: TABLE_10_QR,
      items: [{ productId: 11, quantity: 1, modifiers: [] }],
    });

    expect(res.autoJoined).toBe(true);
    expect(res.orderId).toBe(102);
    expect(res.status).toBe('SERVING');
  });

  it('should enforce exact boundary 15:00.000 (auto-join) vs 15:00.001 (409 MODE_REQUIRED) (S24-B01/B02/U2)', async () => {
    const h = makeHarness(15);
    const createdAt = new Date('2026-12-17T12:00:00.000Z');
    h.tx.diningTable.findUnique.mockResolvedValue({
      id: 10,
      name: 'Bàn 10',
      status: 'PENDING',
      activeOrderId: 103,
      qrToken: TABLE_10_QR,
      qrRevision: 1,
    });
    h.tx.order.findUnique.mockResolvedValue({
      id: 103,
      orderCode: 'HD-20261217-0103',
      orderType: 'DINE_IN',
      tableId: 10,
      status: 'PENDING',
      tableSeatState: 'SEATED',
      provisionalPrintedAt: null,
      totalAmount: new Prisma.Decimal('55000.00'),
      createdAt,
      table: { id: 10, name: 'Bàn 10', qrToken: TABLE_10_QR, qrRevision: 1 },
    });

    // Exactly 15:00.000 elapsed -> auto-join
    vi.setSystemTime(new Date('2026-12-17T12:15:00.000Z'));
    const atBoundary = await createQrOrderHelper(h.deps, {
      qrToken: TABLE_10_QR,
      items: [{ productId: 11, quantity: 1, modifiers: [] }],
    });
    expect(atBoundary.autoJoined).toBe(true);

    // 15:00.001 elapsed -> 409 QR_TABLE_OCCUPIED_MODE_REQUIRED and no mutation
    h.tx.orderItem.createMany.mockClear();
    vi.setSystemTime(new Date('2026-12-17T12:15:00.001Z'));
    await expect(
      createQrOrderHelper(h.deps, {
        qrToken: TABLE_10_QR,
        items: [{ productId: 11, quantity: 1, modifiers: [] }],
      }),
    ).rejects.toMatchObject({
      response: { code: ErrorCodes.QR_TABLE_OCCUPIED_MODE_REQUIRED },
    });
    expect(h.tx.orderItem.createMany).not.toHaveBeenCalled();
  });

  it('should disable auto-join when groupJoinWindowMinutes = 0 and fallback safely on corrupted settings (S24-B03/B07/U3)', async () => {
    const hZero = makeHarness(0);
    hZero.tx.diningTable.findUnique.mockResolvedValue({
      id: 10,
      name: 'Bàn 10',
      status: 'OCCUPIED',
      activeOrderId: 104,
      qrToken: TABLE_10_QR,
      qrRevision: 1,
    });
    hZero.tx.order.findUnique.mockResolvedValue({
      id: 104,
      orderCode: 'HD-104',
      orderType: 'DINE_IN',
      tableId: 10,
      status: 'SERVING',
      tableSeatState: 'SEATED',
      provisionalPrintedAt: null,
      totalAmount: new Prisma.Decimal('55000.00'),
      createdAt: new Date('2026-12-17T12:14:30.000Z'),
      table: { id: 10, name: 'Bàn 10', qrToken: TABLE_10_QR, qrRevision: 1 },
    });

    await expect(
      createQrOrderHelper(hZero.deps, {
        qrToken: TABLE_10_QR,
        items: [{ productId: 11, quantity: 1, modifiers: [] }],
      }),
    ).rejects.toMatchObject({ response: { code: ErrorCodes.QR_TABLE_OCCUPIED_MODE_REQUIRED } });

    // Corrupted metadata falls back to default 15 minutes without crashing
    const hCorrupt = makeHarness(15);
    hCorrupt.tx.masterData.findUnique.mockResolvedValue({
      isActive: true,
      metadata: 'not-an-object' as unknown as Record<string, unknown>,
    });
    hCorrupt.tx.diningTable.findUnique.mockResolvedValue({
      id: 10,
      name: 'Bàn 10',
      status: 'PENDING',
      activeOrderId: 105,
      qrToken: TABLE_10_QR,
      qrRevision: 1,
    });
    hCorrupt.tx.order.findUnique.mockResolvedValue({
      id: 105,
      orderCode: 'HD-105',
      orderType: 'DINE_IN',
      tableId: 10,
      status: 'PENDING',
      tableSeatState: 'SEATED',
      provisionalPrintedAt: null,
      totalAmount: new Prisma.Decimal('55000.00'),
      createdAt: new Date('2026-12-17T12:10:00.000Z'),
      table: { id: 10, name: 'Bàn 10', qrToken: TABLE_10_QR, qrRevision: 1 },
    });

    const res = await createQrOrderHelper(hCorrupt.deps, {
      qrToken: TABLE_10_QR,
      items: [{ productId: 11, quantity: 1, modifiers: [] }],
    });
    expect(res.autoJoined).toBe(true);
  });

  it('should respect explicit NEW_GUEST within window (S24-U4), allow JOIN_CURRENT on PENDING table (S24-U6/H04), and block auto-join after provisional print or existing QUEUED (S24-N01/N02/U5)', async () => {
    const h = makeHarness(15);
    const createdAt = new Date('2026-12-17T12:12:00.000Z');
    h.tx.diningTable.findUnique.mockResolvedValue({
      id: 10,
      name: 'Bàn 10',
      status: 'PENDING',
      activeOrderId: 106,
      qrToken: TABLE_10_QR,
      qrRevision: 1,
    });
    h.tx.order.findUnique.mockResolvedValue({
      id: 106,
      orderCode: 'HD-106',
      orderType: 'DINE_IN',
      tableId: 10,
      status: 'PENDING',
      tableSeatState: 'SEATED',
      provisionalPrintedAt: null,
      totalAmount: new Prisma.Decimal('55000.00'),
      createdAt,
      table: { id: 10, name: 'Bàn 10', qrToken: TABLE_10_QR, qrRevision: 1 },
    });

    // Explicit NEW_GUEST creates QUEUED order even inside window
    const newGuestRes = await createQrOrderHelper(h.deps, {
      qrToken: TABLE_10_QR,
      guestIntent: 'NEW_GUEST',
      items: [{ productId: 11, quantity: 1, modifiers: [] }],
    });
    expect(newGuestRes.autoJoined).toBeUndefined();
    expect(h.tx.order.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ tableSeatState: 'QUEUED' }) }),
    );

    // Explicit JOIN_CURRENT succeeds on PENDING table
    const joinRes = await createQrOrderHelper(h.deps, {
      qrToken: TABLE_10_QR,
      guestIntent: 'JOIN_CURRENT',
      items: [{ productId: 12, quantity: 1, modifiers: [] }],
    });
    expect(joinRes.orderId).toBe(106);

    // Existing QUEUED order blocks auto-join -> 409 POS_TABLE_QUEUED_ORDER_EXISTS (or MODE_REQUIRED if no intent)
    h.tx.order.findFirst.mockResolvedValue({ id: 999, tableSeatState: 'QUEUED', status: 'PENDING' });
    await expect(
      createQrOrderHelper(h.deps, {
        qrToken: TABLE_10_QR,
        items: [{ productId: 11, quantity: 1, modifiers: [] }],
      }),
    ).rejects.toMatchObject({ response: { code: ErrorCodes.QR_TABLE_OCCUPIED_MODE_REQUIRED } });

    // Provisional printed inside window -> auto-routes to NEW_GUEST QUEUED (Invariant 4)
    h.tx.order.findFirst.mockResolvedValue(null);
    h.tx.order.create.mockClear();
    h.tx.order.findUnique.mockResolvedValue({
      id: 106,
      orderCode: 'HD-106',
      orderType: 'DINE_IN',
      tableId: 10,
      status: 'SERVING',
      tableSeatState: 'SEATED',
      provisionalPrintedAt: new Date('2026-12-17T12:14:00.000Z'),
      totalAmount: new Prisma.Decimal('55000.00'),
      createdAt,
      table: { id: 10, name: 'Bàn 10', qrToken: TABLE_10_QR, qrRevision: 1 },
    });
    const provRes = await createQrOrderHelper(h.deps, {
      qrToken: TABLE_10_QR,
      items: [{ productId: 11, quantity: 1, modifiers: [] }],
    });
    expect(provRes.autoJoined).toBeUndefined();
    expect(h.tx.order.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ tableSeatState: 'QUEUED' }) }),
    );
  });

  it('should handle concurrent race on AVAILABLE table via RetryWithLockedOrders into auto-join (S24-U7/U8/C01/C07)', async () => {
    const h = makeHarness(15);
    const createdAt = new Date('2026-12-17T12:14:59.000Z');
    let tableReadCount = 0;
    h.tx.diningTable.findUnique.mockImplementation(async () => {
      tableReadCount += 1;
      // Call 1 (initial qrTable lookup): AVAILABLE
      // Call 2 (after lockTables in attempt 0): Guest A just committed activeOrderId=701!
      // Call 3+ (attempt 1 retry after RetryWithLockedOrders([701])): PENDING with activeOrderId=701
      if (tableReadCount === 1) {
        return {
          id: 10,
          name: 'Bàn 10',
          status: 'AVAILABLE',
          activeOrderId: null,
          qrToken: TABLE_10_QR,
          qrRevision: 1,
        };
      }
      return {
        id: 10,
        name: 'Bàn 10',
        status: 'PENDING',
        activeOrderId: 701,
        qrToken: TABLE_10_QR,
        qrRevision: 1,
      };
    });
    h.tx.order.findUnique.mockResolvedValue({
      id: 701,
      orderCode: 'HD-701',
      orderType: 'DINE_IN',
      tableId: 10,
      status: 'PENDING',
      tableSeatState: 'SEATED',
      provisionalPrintedAt: null,
      subtotalAmount: new Prisma.Decimal('55000.00'),
      totalAmount: new Prisma.Decimal('55000.00'),
      createdAt,
      table: { id: 10, name: 'Bàn 10', qrToken: TABLE_10_QR, qrRevision: 1 },
    });

    const res = await createQrOrderHelper(h.deps, {
      qrToken: TABLE_10_QR,
      items: [{ productId: 12, quantity: 1, modifiers: [] }],
    });

    expect(res.orderId).toBe(701);
    expect(res.autoJoined).toBe(true);
    // Verify canonical lock ordering on retry: orders BEFORE dining_tables (Invariant 5)
    const retryLocks = h.lockCalls.slice(-2);
    expect(retryLocks[0]).toContain('FROM orders');
    expect(retryLocks[1]).toContain('FROM dining_tables');
  });

  it('should replay idempotently on duplicate clientSubmissionId without emitting sockets (S24-H10/C02/R01) and reject conflicts (S24-N13/N14/S09)', async () => {
    const h = makeHarness(15);
    h.tx.diningTable.findUnique.mockResolvedValue({
      id: 10,
      name: 'Bàn 10',
      status: 'PENDING',
      activeOrderId: 801,
      qrToken: TABLE_10_QR,
      qrRevision: 1,
    });
    h.tx.orderItem.findMany.mockResolvedValue([
      {
        id: 500,
        orderId: 801,
        productId: 11,
        quantity: 2,
        modifiersSnapshot: [],
        itemNote: null,
        batchNo: 2,
        isTakeaway: false,
        order: {
          id: 801,
          orderCode: 'HD-801',
          orderType: 'DINE_IN',
          tableId: 10,
          takeawayNumber: null,
          takeawayLabelFormat: null,
          status: 'PENDING',
          note: null,
          totalAmount: new Prisma.Decimal('110000.00'),
        },
      },
    ]);

    // 1. Exact matching replay -> returns idempotentReplay: true, zero mutations, zero sockets
    const replayRes = await createQrOrderHelper(h.deps, {
      qrToken: TABLE_10_QR,
      clientSubmissionId: SUBMISSION_UUID_1,
      items: [{ productId: 11, quantity: 2, modifiers: [] }],
    });
    expect(replayRes.idempotentReplay).toBe(true);
    expect(replayRes.orderId).toBe(801);
    expect(replayRes.batchNo).toBe(2);
    expect(replayRes.totalAmount).toBe(110000);
    expect(replayRes.guestSessionToken).toBeTruthy();
    expect(h.tx.orderItem.createMany).not.toHaveBeenCalled();
    expect(h.gateway.emitQrNewOrder).not.toHaveBeenCalled();
    expect(h.gateway.emitQrAddonOrder).not.toHaveBeenCalled();
    expect(h.webPushService.notifyQrAddonOrder).not.toHaveBeenCalled();

    // 2. Same clientSubmissionId with DIFFERENT cart items -> 409 QR_SUBMISSION_CONFLICT
    await expect(
      createQrOrderHelper(h.deps, {
        qrToken: TABLE_10_QR,
        clientSubmissionId: SUBMISSION_UUID_1,
        items: [{ productId: 12, quantity: 1, modifiers: [] }],
      }),
    ).rejects.toMatchObject({ response: { code: ErrorCodes.QR_SUBMISSION_CONFLICT } });

    // 3. Same clientSubmissionId sent to a DIFFERENT table -> 409 QR_SUBMISSION_CONFLICT, no cross-table leak
    h.tx.diningTable.findUnique.mockResolvedValue({
      id: 11,
      name: 'Bàn 11',
      status: 'AVAILABLE',
      activeOrderId: null,
      qrToken: TABLE_11_QR,
      qrRevision: 1,
    });
    await expect(
      createQrOrderHelper(h.deps, {
        qrToken: TABLE_11_QR,
        clientSubmissionId: SUBMISSION_UUID_1,
        items: [{ productId: 11, quantity: 2, modifiers: [] }],
      }),
    ).rejects.toMatchObject({ response: { code: ErrorCodes.QR_SUBMISSION_CONFLICT } });

    // 4. Replay on already PAID order -> omits guestSessionToken (S24-S09)
    h.tx.diningTable.findUnique.mockResolvedValue({
      id: 10,
      name: 'Bàn 10',
      status: 'AVAILABLE',
      activeOrderId: null,
      qrToken: TABLE_10_QR,
      qrRevision: 1,
    });
    h.tx.orderItem.findMany.mockResolvedValue([
      {
        id: 500,
        orderId: 801,
        productId: 11,
        quantity: 2,
        modifiersSnapshot: [],
        itemNote: null,
        batchNo: 2,
        isTakeaway: false,
        order: {
          id: 801,
          orderCode: 'HD-801',
          orderType: 'DINE_IN',
          tableId: 10,
          takeawayNumber: null,
          takeawayLabelFormat: null,
          status: 'PAID',
          note: null,
          totalAmount: new Prisma.Decimal('110000.00'),
        },
      },
    ]);
    const paidReplay = await createQrOrderHelper(h.deps, {
      qrToken: TABLE_10_QR,
      clientSubmissionId: SUBMISSION_UUID_2,
      items: [{ productId: 11, quantity: 2, modifiers: [] }],
    });
    expect(paidReplay.idempotentReplay).toBe(true);
    expect(paidReplay.guestSessionToken).toBeUndefined();
  });

  it('should not apply group-join window to TAKEAWAY QR and still preserve takeaway idempotency (S24-N10)', async () => {
    const h = makeHarness(15);
    h.tx.diningTable.findUnique.mockResolvedValue(null);

    const created = await createQrOrderHelper(h.deps, {
      qrToken: TAKEAWAY_QR,
      clientSubmissionId: SUBMISSION_UUID_1,
      items: [{ productId: 11, quantity: 1, modifiers: [] }],
    });
    expect(created.orderType).toBe('TAKEAWAY');
    expect(created.autoJoined).toBeUndefined();
    expect(h.gateway.emitQrNewOrder).toHaveBeenCalledTimes(1);
    expect(SocketEvents.ORDER_QR_NEW).toBe('order:qr_new');

    // Replay takeaway submission idempotently
    h.tx.orderItem.findMany.mockResolvedValueOnce([
      {
        id: 700,
        orderId: created.orderId,
        productId: 11,
        quantity: 1,
        modifiersSnapshot: [],
        itemNote: null,
        batchNo: 1,
        isTakeaway: false,
        order: {
          id: created.orderId,
          orderCode: created.orderCode,
          orderType: 'TAKEAWAY',
          tableId: null,
          takeawayNumber: 1,
          takeawayLabelFormat: 'NUMBER',
          status: 'PENDING',
          note: null,
          totalAmount: new Prisma.Decimal('55000.00'),
        },
      },
    ]);
    const replayed = await createQrOrderHelper(h.deps, {
      qrToken: TAKEAWAY_QR,
      clientSubmissionId: SUBMISSION_UUID_1,
      items: [{ productId: 11, quantity: 1, modifiers: [] }],
    });
    expect(replayed.idempotentReplay).toBe(true);
    expect(replayed.orderId).toBe(created.orderId);
    expect(h.gateway.emitQrNewOrder).toHaveBeenCalledTimes(1);
  });
});
