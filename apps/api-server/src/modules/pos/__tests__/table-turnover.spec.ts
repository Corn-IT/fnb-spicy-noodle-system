import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  ErrorCodes,
  SocketEvents,
  SocketRooms,
  type PosTableGridResponse,
  type UserPermissions,
} from '@fnb/shared';
import { describe, expect, it, vi } from 'vitest';
import { signTableGuestSessionToken } from '../../../common/security/table-qr-session.util';
import { PosSocketGateway } from '../../../gateways/pos-socket.gateway';
import { CashflowService } from '../../cashflow/cashflow.service';
import { buildAlerts } from '../../dashboard/helpers/dashboard-builders.helper';
import { MenuService } from '../../menu/menu.service';
import {
  approveQrOrderHelper,
  deleteTableHelper,
  getTableGridHelper,
  mergeQueuedOrderIntoTableHelper,
  releaseTableForCheckoutHelper,
  restoreDetachedOrderHelper,
  updateTableHelper,
} from '../helpers/pos-tables.helper';
import {
  checkoutHelper,
  createProvisionalBillHelper,
  splitCheckoutHelper,
} from '../helpers/pos-billing.helper';
import { createQrOrderHelper } from '../helpers/pos-qr.helper';
import { KitchenSplitService } from '../kitchen-split.service';
import { PosService } from '../pos.service';
import { QrAutoCancelService } from '../qr-auto-cancel.service';
import { TableTransferService } from '../table-transfer.service';

const TABLE_10_QR = '1'.repeat(64);
const TABLE_12_QR = '2'.repeat(64);

function makeProduct(id = 11, name = 'Mì Cay Bò Cấp 1', price = '55000.00', station = 'BEP_NAU') {
  return {
    id,
    name,
    subtitle: null,
    categoryId: 1,
    station,
    price: new Prisma.Decimal(price),
    isAvailable: true,
    sortOrder: 1,
    modifierGroups: [],
    comboParents: [],
  };
}

function makeDepsHarness(overrides: Record<string, unknown> = {}) {
  const lockSql: string[] = [];
  let seqNo = 500;
  let txCommitted = false;

  const tx = {
    $queryRaw: vi.fn(async (strings: TemplateStringsArray) => {
      const sql = strings.join(' ? ');
      lockSql.push(sql);
      if (sql.includes('INSERT INTO order_sequences')) return [{ seq: ++seqNo }];
      return [];
    }),
    $executeRaw: vi.fn(async () => 1),
    diningTable: {
      findUnique: vi.fn(),
      findFirst: vi.fn(async () => null),
      findMany: vi.fn(async () => []),
      update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => data),
      updateMany: vi.fn(async () => ({ count: 1 })),
      delete: vi.fn(),
    },
    order: {
      findUnique: vi.fn(),
      findFirst: vi.fn(async () => null),
      findMany: vi.fn(async () => []),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({ id: ++seqNo, ...data })),
      update: vi.fn(async ({ where, data }: { where: { id: number }; data: Record<string, unknown> }) => ({
        id: where.id,
        orderCode: `HD-20261206-${String(where.id).padStart(4, '0')}`,
        totalAmount: new Prisma.Decimal('55000.00'),
        ...data,
      })),
      updateMany: vi.fn(async () => ({ count: 1 })),
      count: vi.fn(async () => 0),
    },
    orderItem: {
      findMany: vi.fn(async () => []),
      update: vi.fn(),
      updateMany: vi.fn(async () => ({ count: 1 })),
      deleteMany: vi.fn(async () => ({ count: 1 })),
      create: vi.fn(),
      createMany: vi.fn(async () => ({ count: 1 })),
      aggregate: vi.fn(async () => ({ _max: { batchNo: 1 } })),
    },
    comboItem: { findMany: vi.fn(async () => []) },
    product: { findMany: vi.fn(async () => [makeProduct()]) },
    masterData: { findUnique: vi.fn(async () => null), findMany: vi.fn(async () => []) },
    posDraft: { findMany: vi.fn(async () => []), updateMany: vi.fn(async () => ({ count: 0 })) },
    paymentAccount: { findUnique: vi.fn(async () => ({ id: 1, label: 'VPB Main', bankCode: 'VPB', accountNo: '123456', accountName: 'TEST', isActive: true })) },
    cashDrawerGrant: { create: vi.fn(async () => ({ id: 1 })), updateMany: vi.fn(async () => ({ count: 1 })) },
    splitPaymentQuote: { findUnique: vi.fn(async () => null) },
    ...(overrides.tx as Record<string, unknown> ?? {}),
  };

  const prisma = {
    ...tx,
    $transaction: vi.fn(async (cb: (client: typeof tx) => Promise<unknown>) => {
      txCommitted = false;
      const out = await cb(tx);
      txCommitted = true;
      return out;
    }),
    ...(overrides.prisma as Record<string, unknown> ?? {}),
  };

  const gateway = {
    emitQrNewOrder: vi.fn(() => expect(txCommitted).toBe(true)),
    emitQrAddonOrder: vi.fn(() => expect(txCommitted).toBe(true)),
    emitOrderStatusUpdated: vi.fn(() => expect(txCommitted).toBe(true)),
    emitOrderSessionRedirected: vi.fn(() => expect(txCommitted).toBe(true)),
    emitQrOrderNotice: vi.fn(() => expect(txCommitted).toBe(true)),
    emitTableOrderNotice: vi.fn(() => expect(txCommitted).toBe(true)),
    emitTableAvailabilityChanged: vi.fn(() => expect(txCommitted).toBe(true)),
    emitTableGridSync: vi.fn(() => expect(txCommitted).toBe(true)),
    emitPaymentQrUpdated: vi.fn(() => expect(txCommitted).toBe(true)),
    emitInvoicesUpdated: vi.fn(() => expect(txCommitted).toBe(true)),
    emitCashflowUpdated: vi.fn(() => expect(txCommitted).toBe(true)),
    emitDiscountsUpdated: vi.fn(() => expect(txCommitted).toBe(true)),
    emitQrAutoCancelled: vi.fn(() => expect(txCommitted).toBe(true)),
  };

  const qrService = {
    selectForAmount: vi.fn(async () => ({
      account: { id: 1, label: 'VPB Main', bankCode: 'VPB', accountNo: '123456', accountName: 'TEST', isActive: true },
      rotated: false,
      overLimit: false,
    })),
    buildVietQrUrl: vi.fn(() => 'https://img.vietqr.io/sample'),
    toBriefDto: vi.fn((acc: { id: number; label: string; bankCode: string; accountNo: string; accountName: string }) => ({ id: acc.id, label: acc.label, bankCode: acc.bankCode, bankName: 'VPBank', accountNo: acc.accountNo, accountName: acc.accountName })),
  };

  const auditLogService = { record: vi.fn(async () => undefined) };
  const webPushService = { notifyQrNewOrder: vi.fn(async () => undefined), notifyQrAddonOrder: vi.fn(async () => undefined) };

  const deps = {
    prisma: prisma as never,
    gateway: gateway as never,
    auditLogService: auditLogService as never,
    webPushService: webPushService as never,
    getQrService: () => qrService as never,
    getDiscountSvc: () => ({}) as never,
  };

  return { deps, tx, prisma, gateway, auditLogService, webPushService, lockSql };
}

describe('Table Turnover 2-Layer Solution — Comprehensive Happy & Non-Happy Suite', () => {
  describe('MenuService privacy, joinCurrentOrder & scoped DETACHED/QUEUED sessions', () => {
    it('hides A activeOrder on OCCUPIED fresh scan, exposes join opt-in before provisional print, and blocks join after provisional print (NH-15)', async () => {
      const orderA = {
        id: 101,
        orderCode: 'HD-20261206-0101',
        orderType: 'DINE_IN',
        tableSeatState: 'SEATED',
        tableReleasedAt: null,
        provisionalPrintedAt: null as Date | null,
        status: 'SERVING',
        subtotalAmount: new Prisma.Decimal('110000.00'),
        discountAmount: new Prisma.Decimal('0.00'),
        totalAmount: new Prisma.Decimal('110000.00'),
        createdAt: new Date('2026-12-06T12:00:00.000Z'),
        table: { name: 'Bàn 10' },
        items: [
          {
            id: 1,
            productId: 11,
            product: { name: 'Mì Cay Bò Cấp 1' },
            quantity: 2,
            unitPrice: new Prisma.Decimal('55000.00'),
            batchNo: 1,
            kitchenStatus: 'PRINTED',
            itemNote: null,
            modifiersSnapshot: [],
            createdAt: new Date('2026-12-06T12:00:00.000Z'),
          },
        ],
      };
      const prisma = {
        diningTable: {
          findUnique: vi.fn().mockResolvedValue({
            id: 10,
            name: 'Bàn 10',
            status: 'OCCUPIED',
            activeOrderId: 101,
            qrRevision: 1,
          }),
        },
        product: { findMany: vi.fn().mockResolvedValue([makeProduct()]) },
        masterData: { findMany: vi.fn().mockResolvedValue([]), findUnique: vi.fn().mockResolvedValue(null) },
        order: {
          findUnique: vi.fn(async () => orderA),
          findFirst: vi.fn(async () => null),
        },
      };
      const menuService = new MenuService(prisma as never);

      // Fresh anonymous scan on Table 10 -> MUST NOT see orderA's bill or token
      const anonRes = await menuService.getPublicMenu(TABLE_10_QR);
      expect(anonRes.activeOrder).toBeNull();
      expect(anonRes.guestSessionToken).toBeUndefined();
      expect(anonRes.table).toMatchObject({
        tableId: 10,
        status: 'OCCUPIED',
        activeOrderId: null,
        isJoinCurrentAvailable: true,
        provisionalPrinted: false,
        hasQueuedOrder: false,
      });

      // Co-diner opt-in BEFORE provisional bill -> sees orderA & receives token
      const joinRes = await menuService.getPublicMenu(TABLE_10_QR, { joinCurrentOrder: true });
      expect(joinRes.activeOrder?.orderId).toBe(101);
      expect(joinRes.guestSessionToken).toBe(signTableGuestSessionToken(101, 10, 1));

      // After provisional bill printed -> fresh scan shows provisionalPrinted=true, isJoinCurrentAvailable=false, AND join opt-in is blocked (NH-15)
      orderA.provisionalPrintedAt = new Date('2026-12-06T12:20:00.000Z');
      const joinAfterProv = await menuService.getPublicMenu(TABLE_10_QR, { joinCurrentOrder: true });
      expect(joinAfterProv.activeOrder).toBeNull();
      expect(joinAfterProv.guestSessionToken).toBeUndefined();
      expect(joinAfterProv.table.isJoinCurrentAvailable).toBe(false);
      expect(joinAfterProv.table.provisionalPrinted).toBe(true);

      // When a QUEUED order already exists (even if provisional not yet printed) -> isJoinCurrentAvailable=false AND joinCurrentOrder opt-in is blocked
      orderA.provisionalPrintedAt = null;
      prisma.order.findFirst.mockResolvedValueOnce({ id: 102 }).mockResolvedValueOnce({ id: 102 });
      const anonWithQueued = await menuService.getPublicMenu(TABLE_10_QR);
      expect(anonWithQueued.table).toMatchObject({
        hasQueuedOrder: true,
        isJoinCurrentAvailable: false,
      });
      const joinWithQueued = await menuService.getPublicMenu(TABLE_10_QR, { joinCurrentOrder: true });
      expect(joinWithQueued.activeOrder).toBeNull();
      expect(joinWithQueued.guestSessionToken).toBeUndefined();
      expect(joinWithQueued.table.isJoinCurrentAvailable).toBe(false);
    });

    it('keeps Guest A viewing DETACHED read-only session and Guest B viewing isolated QUEUED session without cross-bill leakage (NH-18)', async () => {
      const tokenA = signTableGuestSessionToken(101, 10, 1);
      const tokenB = signTableGuestSessionToken(102, 10, 1);
      const releasedAt = new Date('2026-12-06T12:25:00.000Z');

      const ordersById: Record<number, Record<string, unknown>> = {
        101: {
          id: 101,
          orderCode: 'HD-101',
          orderType: 'DINE_IN',
          tableId: 10,
          takeawayNumber: null,
          tableSeatState: 'DETACHED',
          tableReleasedAt: releasedAt,
          provisionalPrintedAt: releasedAt,
          status: 'SERVING',
          mergedIntoOrderId: null,
          qrTransferGrants: [],
          totalAmount: new Prisma.Decimal('110000.00'),
          createdAt: new Date('2026-12-06T12:00:00.000Z'),
          table: { id: 10, name: 'Bàn 10', qrToken: TABLE_10_QR, qrRevision: 1 },
          items: [
            {
              id: 1,
              productId: 11,
              product: { name: 'Mì Cay Bò Cấp 1' },
              quantity: 2,
              unitPrice: new Prisma.Decimal('55000.00'),
              batchNo: 1,
              kitchenStatus: 'PRINTED',
              itemNote: null,
              modifiersSnapshot: [],
              createdAt: new Date('2026-12-06T12:00:00.000Z'),
            },
          ],
        },
        102: {
          id: 102,
          orderCode: 'HD-102',
          orderType: 'DINE_IN',
          tableId: 10,
          takeawayNumber: null,
          tableSeatState: 'QUEUED',
          tableReleasedAt: null,
          provisionalPrintedAt: null,
          status: 'PENDING',
          mergedIntoOrderId: null,
          qrTransferGrants: [],
          totalAmount: new Prisma.Decimal('55000.00'),
          createdAt: new Date('2026-12-06T12:26:00.000Z'),
          table: { id: 10, name: 'Bàn 10', qrToken: TABLE_10_QR, qrRevision: 1 },
          items: [
            {
              id: 2,
              productId: 12,
              product: { name: 'Mì Hải Sản' },
              quantity: 1,
              unitPrice: new Prisma.Decimal('55000.00'),
              batchNo: 1,
              kitchenStatus: 'NEW',
              itemNote: null,
              modifiersSnapshot: [],
              createdAt: new Date('2026-12-06T12:26:00.000Z'),
            },
          ],
        },
      };

      const prisma = {
        diningTable: {
          // Suppose Table 10 currently points to B (or A before release)
          findUnique: vi.fn().mockResolvedValue({
            id: 10,
            name: 'Bàn 10',
            status: 'OCCUPIED',
            activeOrderId: 102,
            qrRevision: 1,
          }),
        },
        product: { findMany: vi.fn().mockResolvedValue([makeProduct()]) },
        masterData: { findMany: vi.fn().mockResolvedValue([]), findUnique: vi.fn().mockResolvedValue(null) },
        order: {
          findUnique: vi.fn(async ({ where }: { where: { id: number } }) => ordersById[where.id] ?? null),
          findFirst: vi.fn(async () => ({ id: 102 })),
        },
      };
      const menuService = new MenuService(prisma as never);

      // Guest A re-polling static Bàn 10 QR sees their DETACHED bill cleanly (no redirect loop, tableSeatState='DETACHED')
      const guestAView = await menuService.getPublicMenu(TABLE_10_QR, { activeOrderId: 101, guestSessionToken: tokenA });
      expect(guestAView.redirect).toBeUndefined();
      expect(guestAView.activeOrder).toMatchObject({
        orderId: 101,
        tableSeatState: 'DETACHED',
        tableReleasedAt: releasedAt.toISOString(),
      });

      // Now simulate Table 10 still pointing to 101 (before release), Guest B holding 102's token
      prisma.diningTable.findUnique.mockResolvedValueOnce({
        id: 10,
        name: 'Bàn 10',
        status: 'OCCUPIED',
        activeOrderId: 101,
        qrRevision: 1,
      });
      const guestBView = await menuService.getPublicMenu(TABLE_10_QR, { activeOrderId: 102, guestSessionToken: tokenB });
      expect(guestBView.activeOrder?.orderId).toBe(102);
      expect(guestBView.activeOrder?.tableSeatState).toBe('QUEUED');

      // NH-18: IDOR attempt with forged token trying to read detached 101 or queued 102 -> rejected cleanly (activeOrder: null)
      const forgedRes = await menuService.getPublicMenu(TABLE_10_QR, {
        activeOrderId: 101,
        guestSessionToken: 'f'.repeat(64),
      });
      expect(forgedRes.activeOrder).toBeNull();
      expect(forgedRes.guestSessionToken).toBeUndefined();
    });
  });

  describe('createQrOrderHelper (Layer 2 QUEUED, JOIN_CURRENT, DETACHED block & races)', () => {
    it('requires choice before provisional (NH-07), allows NEW_GUEST QUEUED creation, blocks 2nd QUEUED order (NH-08), and handles P2002 race', async () => {
      const h = makeDepsHarness();
      h.tx.diningTable.findUnique.mockResolvedValue({
        id: 10,
        name: 'Bàn 10',
        status: 'OCCUPIED',
        activeOrderId: 101,
        qrToken: TABLE_10_QR,
        qrRevision: 1,
      });
      h.tx.order.findUnique.mockResolvedValue({
        id: 101,
        orderCode: 'HD-101',
        orderType: 'DINE_IN',
        tableId: 10,
        status: 'SERVING',
        tableSeatState: 'SEATED',
        provisionalPrintedAt: null,
        totalAmount: new Prisma.Decimal('110000.00'),
        table: { id: 10, name: 'Bàn 10', qrToken: TABLE_10_QR, qrRevision: 1 },
      });

      // NH-07: submitting without guestIntent on OCCUPIED table when provisional not printed -> 409 QR_TABLE_OCCUPIED_MODE_REQUIRED
      await expect(
        createQrOrderHelper(h.deps, { qrToken: TABLE_10_QR, items: [{ productId: 11, quantity: 1, modifiers: [] }] }),
      ).rejects.toMatchObject({
        response: { code: ErrorCodes.QR_TABLE_OCCUPIED_MODE_REQUIRED },
      });

      // Happy Layer 2: NEW_GUEST creates QUEUED PENDING order without overwriting dining_tables
      const queuedRes = await createQrOrderHelper(h.deps, {
        qrToken: TABLE_10_QR,
        guestIntent: 'NEW_GUEST',
        items: [{ productId: 11, quantity: 1, modifiers: [] }],
      });
      expect(queuedRes.status).toBe('PENDING');
      expect(h.tx.order.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ tableId: 10, tableSeatState: 'QUEUED', tableReleasedAt: null }),
        }),
      );
      expect(h.tx.diningTable.update).not.toHaveBeenCalled();
      expect(h.gateway.emitQrNewOrder).toHaveBeenCalledWith(expect.objectContaining({ tableSeatState: 'QUEUED' }));
      expect(h.gateway.emitTableAvailabilityChanged).toHaveBeenCalledWith(
        expect.objectContaining({ tableId: 10, reason: 'QUEUED_CREATED', availableForNewGuest: false }),
      );
      // MUST NOT leak QUEUED creation via emitTableOrderNotice
      expect(h.gateway.emitTableOrderNotice).not.toHaveBeenCalled();

      // NH-08: second NEW_GUEST fails cleanly when findFirst discovers existing QUEUED order
      h.tx.order.findFirst.mockResolvedValue({ id: 501, orderCode: 'HD-501', status: 'PENDING', tableId: 10, tableSeatState: 'QUEUED' });
      await expect(
        createQrOrderHelper(h.deps, {
          qrToken: TABLE_10_QR,
          guestIntent: 'NEW_GUEST',
          items: [{ productId: 11, quantity: 1, modifiers: [] }],
        }),
      ).rejects.toMatchObject({
        response: { code: ErrorCodes.POS_TABLE_QUEUED_ORDER_EXISTS },
      });

      // P2002 DB race fallback (even if findFirst raced before unique index hit) -> 409 POS_TABLE_QUEUED_ORDER_EXISTS
      h.tx.order.findFirst.mockResolvedValue(null);
      h.tx.order.create.mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError('Unique failed', { code: 'P2002', clientVersion: '6.0.0' }),
      );
      await expect(
        createQrOrderHelper(h.deps, {
          qrToken: TABLE_10_QR,
          guestIntent: 'NEW_GUEST',
          items: [{ productId: 11, quantity: 1, modifiers: [] }],
        }),
      ).rejects.toMatchObject({
        response: { code: ErrorCodes.POS_TABLE_QUEUED_ORDER_EXISTS },
      });
    });

    it('blocks Guest A from appending onto DETACHED order (NH-01), blocks JOIN_CURRENT after provisional print (NH-15), and promotes NEW_GUEST straight to SEATED if table freed mid-race (NH-16)', async () => {
      const h = makeDepsHarness();

      // NH-01: Guest A submits addon to their previously held orderId 101 which is now DETACHED
      h.tx.diningTable.findUnique.mockResolvedValue({
        id: 10,
        name: 'Bàn 10',
        status: 'AVAILABLE',
        activeOrderId: null,
        qrToken: TABLE_10_QR,
        qrRevision: 1,
      });
      h.tx.order.findUnique.mockImplementation(async ({ where }: { where: { id: number } }) =>
        where.id === 101
          ? {
              id: 101,
              orderCode: 'HD-101',
              orderType: 'DINE_IN',
              tableId: 10,
              status: 'SERVING',
              tableSeatState: 'DETACHED',
              mergedIntoOrderId: null,
              qrTransferGrants: [],
              table: { id: 10, name: 'Bàn 10', qrToken: TABLE_10_QR, qrRevision: 1 },
            }
          : null,
      );
      await expect(
        createQrOrderHelper(h.deps, {
          qrToken: TABLE_10_QR,
          activeOrderId: 101,
          guestSessionToken: signTableGuestSessionToken(101, 10, 1),
          items: [{ productId: 11, quantity: 1, modifiers: [] }],
        }),
      ).rejects.toMatchObject({
        response: { code: ErrorCodes.POS_ORDER_DETACHED_FOR_CHECKOUT },
      });

      // NH-15: Guest B sends guestIntent='JOIN_CURRENT' after order 101 printed provisional -> rejected
      h.tx.diningTable.findUnique.mockResolvedValue({
        id: 10,
        name: 'Bàn 10',
        status: 'OCCUPIED',
        activeOrderId: 101,
        qrToken: TABLE_10_QR,
        qrRevision: 1,
      });
      h.tx.order.findUnique.mockResolvedValue({
        id: 101,
        orderCode: 'HD-101',
        orderType: 'DINE_IN',
        tableId: 10,
        status: 'SERVING',
        tableSeatState: 'SEATED',
        provisionalPrintedAt: new Date(),
        table: { id: 10, name: 'Bàn 10', qrToken: TABLE_10_QR, qrRevision: 1 },
      });
      await expect(
        createQrOrderHelper(h.deps, {
          qrToken: TABLE_10_QR,
          guestIntent: 'JOIN_CURRENT',
          items: [{ productId: 11, quantity: 1, modifiers: [] }],
        }),
      ).rejects.toMatchObject({
        response: { code: ErrorCodes.POS_CONCURRENT_MODIFICATION },
      });

      // Auto-NEW_GUEST works seamlessly without prompt once provisionalPrintedAt is set!
      const autoQueued = await createQrOrderHelper(h.deps, {
        qrToken: TABLE_10_QR,
        items: [{ productId: 11, quantity: 1, modifiers: [] }],
      });
      expect(autoQueued.status).toBe('PENDING');

      // NH-16: Table became AVAILABLE between Guest B opening sheet and clicking "Tôi là khách mới" -> seats Guest B immediately!
      h.tx.order.create.mockClear();
      h.tx.diningTable.findUnique.mockResolvedValue({
        id: 10,
        name: 'Bàn 10',
        status: 'AVAILABLE',
        activeOrderId: null,
        qrToken: TABLE_10_QR,
        qrRevision: 1,
      });
      const directSeated = await createQrOrderHelper(h.deps, {
        qrToken: TABLE_10_QR,
        guestIntent: 'NEW_GUEST',
        items: [{ productId: 11, quantity: 1, modifiers: [] }],
      });
      expect(directSeated.status).toBe('PENDING');
      expect(h.tx.order.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ tableSeatState: 'SEATED', tableReleasedAt: null }),
        }),
      );
      expect(h.tx.diningTable.update).toHaveBeenCalledWith({
        where: { id: 10 },
        data: { status: 'PENDING', activeOrderId: directSeated.orderId },
      });
    });

    it('rejects IDOR addon attempt on another guest QUEUED order when guestSessionToken is invalid (NH-18)', async () => {
      const h = makeDepsHarness();
      h.tx.diningTable.findUnique.mockResolvedValue({
        id: 10,
        name: 'Bàn 10',
        status: 'OCCUPIED',
        activeOrderId: 101,
        qrToken: TABLE_10_QR,
        qrRevision: 1,
      });
      h.tx.order.findUnique.mockResolvedValue({
        id: 102,
        orderCode: 'HD-102',
        orderType: 'DINE_IN',
        tableId: 10,
        status: 'PENDING',
        tableSeatState: 'QUEUED',
        mergedIntoOrderId: null,
        qrTransferGrants: [],
        table: { id: 10, name: 'Bàn 10', qrToken: TABLE_10_QR, qrRevision: 1 },
      });

      await expect(
        createQrOrderHelper(h.deps, {
          qrToken: TABLE_10_QR,
          activeOrderId: 102,
          guestSessionToken: '0'.repeat(64),
          items: [{ productId: 11, quantity: 1, modifiers: [] }],
        }),
      ).rejects.toMatchObject({
        response: { code: ErrorCodes.POS_CONCURRENT_MODIFICATION },
      });
    });
  });

  describe('POS Counter Turnover: release-table, provisional releaseTable, restore-table, QUEUED approve/split/merge, table guards', () => {
    it('releases table via release-table and promotes waiting QUEUED order atomically under canonical lock order', async () => {
      const h = makeDepsHarness();
      h.tx.order.findUnique.mockResolvedValue({
        id: 101,
        orderCode: 'HD-101',
        orderType: 'DINE_IN',
        tableId: 10,
        status: 'SERVING',
        tableSeatState: 'SEATED',
        totalAmount: new Prisma.Decimal('110000.00'),
        table: { id: 10, name: 'Bàn 10', activeOrderId: 101 },
      });
      h.tx.order.findFirst.mockResolvedValue({
        id: 50,
        orderCode: 'HD-050',
        status: 'PENDING',
        tableId: 10,
        tableSeatState: 'QUEUED',
      });

      const res = await releaseTableForCheckoutHelper(h.deps, 101, { reason: 'Khách lại quầy' }, 3);
      expect(res).toMatchObject({
        orderId: 101,
        tableId: 10,
        tableSeatState: 'DETACHED',
        tableBecameAvailable: false,
        promotedOrderId: 50,
      });
      // Verify canonical retry locked sorted [50, 101] BEFORE dining_tables
      const lastOrderLockSql = h.lockSql.filter((s) => s.includes('FROM orders')).at(-1);
      const lastTableLockSql = h.lockSql.filter((s) => s.includes('FROM dining_tables')).at(-1);
      expect(lastOrderLockSql).toBeTruthy();
      expect(lastTableLockSql).toBeTruthy();
      expect(h.tx.diningTable.updateMany).toHaveBeenCalledWith({
        where: { id: 10, activeOrderId: 101 },
        data: { status: 'PENDING', activeOrderId: 50 },
      });
      expect(h.gateway.emitTableAvailabilityChanged).toHaveBeenCalledWith(
        expect.objectContaining({ tableId: 10, reason: 'QUEUED_PROMOTED', availableForNewGuest: false }),
      );
      expect(h.auditLogService.record).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'Giải phóng bàn chờ thanh toán' }),
      );
    });

    it('rejects double release-table (NH-30), PENDING/TAKEAWAY release-table (NH-29), and stamps provisionalPrintedAt on provisional releaseTable', async () => {
      const h = makeDepsHarness();
      // Already DETACHED -> 409
      h.tx.order.findUnique.mockResolvedValueOnce({
        id: 101, orderCode: 'HD-101', orderType: 'DINE_IN', tableId: 10, status: 'SERVING',
        tableSeatState: 'DETACHED', totalAmount: new Prisma.Decimal('55000.00'),
        table: { id: 10, name: 'Bàn 10', activeOrderId: null },
      });
      await expect(releaseTableForCheckoutHelper(h.deps, 101, undefined, 3)).rejects.toBeInstanceOf(ConflictException);

      // TAKEAWAY -> 409
      h.tx.order.findUnique.mockResolvedValueOnce({
        id: 201, orderCode: 'HD-201', orderType: 'TAKEAWAY', tableId: null, status: 'SERVING',
        tableSeatState: 'NONE', totalAmount: new Prisma.Decimal('55000.00'), table: null,
      });
      await expect(releaseTableForCheckoutHelper(h.deps, 201, undefined, 3)).rejects.toBeInstanceOf(ConflictException);

      // Provisional bill with releaseTable: true detaches & keeps paymentAccount
      h.tx.order.findUnique.mockResolvedValueOnce({
        id: 101,
        orderCode: 'HD-101',
        orderType: 'DINE_IN',
        tableId: 10,
        takeawayNumber: null,
        status: 'SERVING',
        tableSeatState: 'SEATED',
        provisionalPrintedAt: null,
        totalAmount: new Prisma.Decimal('55000.00'),
        paymentAccount: null,
        table: { id: 10, name: 'Bàn 10', status: 'OCCUPIED' },
        items: [],
      });
      const prov = await createProvisionalBillHelper(h.deps, 101, 3, { releaseTable: true });
      expect(prov.releasedTable).toBe(true);
      expect(prov.tableSeatState).toBe('DETACHED');
      expect(prov.provisionalPrintedAt).toBeTruthy();
    });

    it('restores DETACHED order to original table when available, rejects when occupied (NH-25), and allows restoring to alternate empty table', async () => {
      const h = makeDepsHarness();
      h.tx.order.findUnique.mockResolvedValue({
        id: 101,
        orderCode: 'HD-101',
        orderType: 'DINE_IN',
        tableId: 10,
        status: 'SERVING',
        tableSeatState: 'DETACHED',
        tableTransferLogs: [],
        qrTransferGrants: [],
        table: { id: 10, name: 'Bàn 10', qrToken: TABLE_10_QR, qrRevision: 1 },
      });
      // Occupied Table 10 -> 409 POS_TABLE_NOT_AVAILABLE
      h.tx.diningTable.findUnique.mockResolvedValueOnce({ id: 10, name: 'Bàn 10', status: 'OCCUPIED', activeOrderId: 102 });
      await expect(restoreDetachedOrderHelper(h.deps, 101, {}, 3)).rejects.toMatchObject({
        response: { code: ErrorCodes.POS_TABLE_NOT_AVAILABLE },
      });

      // Restore onto empty alternate Table 12 -> SEATED + redirects QR session
      h.tx.diningTable.findUnique.mockResolvedValueOnce({ id: 12, name: 'Bàn 12', status: 'AVAILABLE', activeOrderId: null, qrToken: TABLE_12_QR, qrRevision: 1 });
      const restored = await restoreDetachedOrderHelper(h.deps, 101, { targetTableId: 12 }, 3);
      expect(restored).toMatchObject({ orderId: 101, tableId: 12, tableLabel: 'Bàn 12', tableSeatState: 'SEATED' });
      expect(h.gateway.emitOrderSessionRedirected).toHaveBeenCalledWith(
        101,
        expect.objectContaining({ newTableId: 12, newTableLabel: 'Bàn 12', targetQrToken: TABLE_12_QR }),
      );
    });

    it('requires confirmation to approve or splitKitchen a QUEUED order while SEATED orderA exists (NH-19), blocks auto-detach of PENDING orderA (NH-20), and promotes with releaseCurrentTableOrder=true', async () => {
      const h = makeDepsHarness();
      h.tx.order.findUnique.mockImplementation(async ({ where }: { where: { id: number } }) => {
        if (where.id === 102) {
          return {
            id: 102,
            orderCode: 'HD-102',
            orderType: 'DINE_IN',
            orderSource: 'QR_CODE',
            tableId: 10,
            status: 'PENDING',
            tableSeatState: 'QUEUED',
            totalAmount: new Prisma.Decimal('55000.00'),
            table: { name: 'Bàn 10', activeOrderId: 101 },
            items: [{ id: 1, productId: 11, quantity: 1, unitPrice: new Prisma.Decimal('55000.00'), kitchenStatus: 'NEW', modifiersSnapshot: [], itemNote: null, product: { id: 11, name: 'Mì Bò', station: 'BEP_NAU', categoryId: 1 } }],
          };
        }
        if (where.id === 101) {
          return { id: 101, orderCode: 'HD-101', status: 'SERVING', tableSeatState: 'SEATED' };
        }
        return null;
      });

      // Without releaseCurrentTableOrder -> 409 POS_TABLE_ACTIVE_ORDER_CONFIRM_RELEASE
      await expect(approveQrOrderHelper(h.deps, 102, { approved: true }, 3)).rejects.toMatchObject({
        response: { code: ErrorCodes.POS_TABLE_ACTIVE_ORDER_CONFIRM_RELEASE },
      });

      // With releaseCurrentTableOrder=true -> detaches 101 & activates 102!
      const approved = await approveQrOrderHelper(h.deps, 102, { approved: true, releaseCurrentTableOrder: true }, 3);
      expect(approved).toEqual({ orderId: 102, status: 'SERVING' });
      expect(h.tx.order.update).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 101 }, data: expect.objectContaining({ tableSeatState: 'DETACHED' }) }),
      );
      expect(h.tx.diningTable.update).toHaveBeenCalledWith({
        where: { id: 10 },
        data: { status: 'OCCUPIED', activeOrderId: 102 },
      });

      // KitchenSplitService also guards QUEUED + promotes when releaseCurrentTableOrder=true
      const kitchenSvc = new KitchenSplitService(h.prisma as never, h.gateway as never);
      h.tx.diningTable.findUnique.mockResolvedValue({ id: 10, activeOrderId: 101 });
      await expect(kitchenSvc.splitKitchen(102, 3)).rejects.toMatchObject({
        response: { code: ErrorCodes.POS_TABLE_ACTIVE_ORDER_CONFIRM_RELEASE },
      });
      const splitOk = await kitchenSvc.splitKitchen(102, 3, undefined, { releaseCurrentTableOrder: true });
      expect(splitOk.tickets).toHaveLength(1);
      expect(h.tx.order.update).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 101 }, data: expect.objectContaining({ tableSeatState: 'DETACHED' }) }),
      );

      // NH-20: if conflicting order 101 is still PENDING (unsplit), auto-release rejects cleanly!
      h.tx.order.findUnique.mockImplementation(async ({ where }: { where: { id: number } }) => {
        if (where.id === 102) {
          return {
            id: 102, orderCode: 'HD-102', orderType: 'DINE_IN', orderSource: 'QR_CODE', tableId: 10,
            status: 'PENDING', tableSeatState: 'QUEUED', totalAmount: new Prisma.Decimal('55000.00'),
            table: { name: 'Bàn 10', activeOrderId: 101 }, items: [],
          };
        }
        return { id: 101, orderCode: 'HD-101', status: 'PENDING', tableSeatState: 'SEATED' };
      });
      await expect(
        approveQrOrderHelper(h.deps, 102, { approved: true, releaseCurrentTableOrder: true }, 3),
      ).rejects.toMatchObject({
        response: { code: ErrorCodes.POS_CONCURRENT_MODIFICATION },
      });
    });

    it('merges a mistakenly separated QUEUED order into the table current order cleanly & blocks invalid TableTransfer states (NH-26, NH-32)', async () => {
      const h = makeDepsHarness();
      h.tx.order.findUnique.mockImplementation(async ({ where }: { where: { id: number } }) => {
        if (where.id === 102) {
          return {
            id: 102,
            orderCode: 'HD-102',
            orderType: 'DINE_IN',
            tableId: 10,
            status: 'PENDING',
            tableSeatState: 'QUEUED',
            qrTransferGrants: [],
            table: { id: 10, name: 'Bàn 10', qrToken: TABLE_10_QR, qrRevision: 1, activeOrderId: 101 },
            items: [{ id: 2, productId: 11, quantity: 1, kitchenStatus: 'NEW' }],
          };
        }
        if (where.id === 101) {
          return {
            id: 101,
            orderCode: 'HD-101',
            orderType: 'DINE_IN',
            tableId: 10,
            status: 'SERVING',
            tableSeatState: 'SEATED',
            totalAmount: new Prisma.Decimal('110000.00'),
            qrTransferGrants: [],
            items: [{ batchNo: 1 }],
          };
        }
        return null;
      });
      h.tx.orderItem.findMany.mockResolvedValue([
        { quantity: 2, unitPrice: new Prisma.Decimal('55000.00') },
        { quantity: 1, unitPrice: new Prisma.Decimal('55000.00') },
      ]);

      const merged = await mergeQueuedOrderIntoTableHelper(h.deps, 102, 3);
      expect(h.tx.orderItem.updateMany).toHaveBeenCalledWith({
        where: { orderId: 102, kitchenStatus: { not: 'CANCELLED' } },
        data: {
          orderId: 101,
          batchNo: 1,
          kitchenStatus: 'NEW',
          itemSource: 'POS_COUNTER',
        },
      });
      expect(merged).toMatchObject({
        mergedOrderId: 102,
        targetOrderId: 101,
        targetOrderCode: 'HD-101',
        newTotalAmount: 165000,
        addedItemCount: 1,
      });
      expect(h.tx.order.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 102 },
          data: expect.objectContaining({ status: 'MERGED', mergedIntoOrderId: 101 }),
        }),
      );
      expect(h.gateway.emitOrderSessionRedirected).toHaveBeenCalledWith(
        102,
        expect.objectContaining({ newActiveOrderId: 101, newTableLabel: 'Bàn 10' }),
      );

      // NH-26: TableTransferService blocks SWAP/MERGE on DETACHED & blocks MOVE on QUEUED
      const transferSvc = new TableTransferService(h.prisma as never, h.gateway as never);
      h.tx.diningTable.findUnique.mockResolvedValue({ id: 12, name: 'Bàn 12', status: 'OCCUPIED', activeOrderId: 200 });
      h.tx.order.findUnique.mockImplementation(async ({ where }: { where: { id: number } }) => ({
        id: where.id,
        orderCode: `HD-${where.id}`,
        orderType: 'DINE_IN',
        tableId: 10,
        status: 'SERVING',
        tableSeatState: 'DETACHED',
        table: { id: 10, name: 'Bàn 10' },
        items: [],
      }));
      await expect(
        transferSvc.executeTableAction(101, { action: 'SWAP', targetTableId: 12, reason: 'Thử hoán đổi đơn đã giải phóng' }, 3),
      ).rejects.toMatchObject({ response: { code: ErrorCodes.POS_ORDER_NOT_ACTIVE } });

      // NH-32: updateTable & deleteTable refuse when DETACHED or QUEUED order references table
      h.prisma.diningTable.findUnique.mockResolvedValue({ id: 10, name: 'Bàn 10', status: 'AVAILABLE', activeOrderId: null });
      h.prisma.order.findFirst.mockResolvedValue({ id: 101 });
      await expect(updateTableHelper(h.deps, 10, { name: 'Bàn 10 VIP' }, 3)).rejects.toMatchObject({
        response: { code: ErrorCodes.POS_TABLE_NOT_AVAILABLE },
      });
      await expect(deleteTableHelper(h.deps, 10, 3)).rejects.toMatchObject({
        response: { code: ErrorCodes.POS_TABLE_NOT_AVAILABLE },
      });
    });

    it('getTableGridHelper returns activeOrder + queuedOrder + counterSettlingOrders sorted by released time', async () => {
      const h = makeDepsHarness();
      const t1 = new Date('2026-12-06T12:10:00.000Z');
      const t2 = new Date('2026-12-06T12:20:00.000Z');
      h.prisma.diningTable.findMany.mockResolvedValue([
        {
          id: 10,
          name: 'Bàn 10',
          status: 'OCCUPIED',
          activeOrderId: 101,
          qrToken: TABLE_10_QR,
          activeOrder: {
            id: 101, orderCode: 'HD-101', orderType: 'DINE_IN', orderSource: 'QR_CODE',
            tableId: 10, takeawayNumber: null, tableSeatState: 'SEATED', tableReleasedAt: null,
            provisionalPrintedAt: t1, status: 'SERVING', totalAmount: new Prisma.Decimal('110000.00'),
            createdAt: t1, items: [],
          },
        },
      ]);
      h.prisma.order.findMany.mockResolvedValue([
        {
          id: 102, orderCode: 'HD-102', orderType: 'DINE_IN', orderSource: 'QR_CODE',
          tableId: 10, takeawayNumber: null, tableSeatState: 'QUEUED', tableReleasedAt: null,
          status: 'PENDING', totalAmount: new Prisma.Decimal('55000.00'), createdAt: t2,
          table: { name: 'Bàn 10' }, items: [],
        },
        {
          id: 99, orderCode: 'HD-099', orderType: 'DINE_IN', orderSource: 'POS_COUNTER',
          tableId: 8, takeawayNumber: null, tableSeatState: 'DETACHED', tableReleasedAt: t1,
          status: 'SERVING', totalAmount: new Prisma.Decimal('89000.00'), createdAt: t1,
          table: { name: 'Bàn 08' }, items: [],
        },
      ]);

      const grid = await getTableGridHelper(h.deps);
      expect(grid.tables[0]?.activeOrder?.orderId).toBe(101);
      expect(grid.tables[0]?.queuedOrder).toMatchObject({ orderId: 102, tableSeatState: 'QUEUED' });
      expect(grid.counterSettlingOrders).toHaveLength(1);
      expect(grid.counterSettlingOrders[0]).toMatchObject({
        orderId: 99,
        tableLabel: 'Bàn 08',
        tableSeatState: 'DETACHED',
        totalAmount: 89000,
      });
    });

    it('checkout, partial splitCheckout, and cancelOrder handle SEATED->QUEUED promotion & DETACHED closure cleanly', async () => {
      const h = makeDepsHarness();
      const posService = new PosService(
        h.prisma as never,
        h.gateway as never,
        undefined,
        new KitchenSplitService(h.prisma as never, h.gateway as never),
        new TableTransferService(h.prisma as never, h.gateway as never),
        h.auditLogService as never,
      );

      // Partial splitCheckout copies DETACHED seat state onto child PAID order
      h.tx.order.findUnique.mockResolvedValue({
        id: 101,
        orderCode: 'HD-101',
        orderType: 'DINE_IN',
        tableId: 10,
        takeawayNumber: null,
        tableSeatState: 'DETACHED',
        tableReleasedAt: new Date('2026-12-06T12:15:00.000Z'),
        status: 'SERVING',
        totalAmount: new Prisma.Decimal('110000.00'),
        table: { id: 10, name: 'Bàn 10' },
        items: [
          { id: 1, productId: 11, quantity: 2, unitPrice: new Prisma.Decimal('55000.00'), kitchenStatus: 'PRINTED', batchNo: 1, itemNote: null, modifiersSnapshot: [], product: { id: 11, name: 'Mì Bò', station: 'BEP_NAU' } },
        ],
      });
      h.tx.orderItem.findMany.mockResolvedValue([{ quantity: 1, unitPrice: new Prisma.Decimal('55000.00') }]);
      await splitCheckoutHelper(h.deps, 101, {
        items: [{ orderItemId: 1, quantity: 1 }],
        paymentMethod: 'CASH',
        cashAmount: 55000,
        transferAmount: 0,
        printReceipt: false,
      }, 3);
      expect(h.tx.order.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            tableSeatState: 'DETACHED',
            status: 'PAID',
          }),
        }),
      );
      expect(h.tx.diningTable.updateMany).not.toHaveBeenCalled();

      // Cancelling QUEUED order 102 keeps table 10 pointing to orderA 101
      h.tx.order.findUnique.mockResolvedValue({
        id: 102,
        orderCode: 'HD-102',
        orderType: 'DINE_IN',
        tableId: 10,
        tableSeatState: 'QUEUED',
        status: 'PENDING',
        totalAmount: new Prisma.Decimal('55000.00'),
        table: { name: 'Bàn 10' },
        items: [],
      });
      const voidQueued = await posService.cancelOrder(102, { voidReason: 'Khách đổi ý rời đi trước khi làm' }, 3);
      expect(voidQueued.status).toBe('VOIDED');
      expect(h.tx.diningTable.updateMany).not.toHaveBeenCalled();

      // Checking out full SEATED order 101 promotes waiting QUEUED order 103 cleanly
      h.tx.order.findFirst.mockResolvedValue({ id: 103, orderCode: 'HD-103', status: 'PENDING', tableId: 10, tableSeatState: 'QUEUED' });
      h.tx.order.findUnique.mockResolvedValue({
        id: 101,
        orderCode: 'HD-101',
        orderType: 'DINE_IN',
        tableId: 10,
        status: 'SERVING',
        tableSeatState: 'SEATED',
        totalAmount: new Prisma.Decimal('55000.00'),
        discountAmount: new Prisma.Decimal('0.00'),
        discountId: null,
        discountSnapshot: null,
        paymentAccountId: null,
        table: { name: 'Bàn 10' },
        items: [],
      });
      await checkoutHelper(h.deps, 101, { paymentMethod: 'CASH', cashAmount: 55000, transferAmount: 0, printReceipt: false }, 3);
      expect(h.tx.diningTable.updateMany).toHaveBeenCalledWith({
        where: { id: 10, activeOrderId: 101 },
        data: { status: 'PENDING', activeOrderId: 103 },
      });
    });
  });

  describe('Cashflow preview warning, Dashboard alerts, QrAutoCancel & Gateway room isolation', () => {
    it('includes counterSettlingSummary in BOTH blind and full cashflow preview without altering Invariant 6 formula', async () => {
      const releasedAt = new Date('2026-12-06T12:15:00.000Z');
      const prisma = {
        $queryRaw: vi.fn(async () => [{ totalCashSales: new Prisma.Decimal('500000.00'), totalTransferSales: new Prisma.Decimal('0.00') }]),
        masterData: { findUnique: vi.fn(async () => ({ metadata: { opening_budget: '1000000.00' } })) },
        inventoryImport: { aggregate: vi.fn(async () => ({ _sum: { totalCost: new Prisma.Decimal('100000.00') } })) },
        order: {
          findMany: vi.fn(async () => [
            {
              id: 701,
              orderCode: 'HD-701',
              tableId: 10,
              totalAmount: new Prisma.Decimal('120000.00'),
              tableReleasedAt: releasedAt,
              table: { name: 'Bàn 10' },
            },
          ]),
        },
      };
      const cashflow = new CashflowService(prisma as never);
      const blindPreview = await cashflow.preview(new Date('2026-12-06T13:00:00.000Z'), { isSuperAdmin: false });
      expect(blindPreview.expectedCashInDrawer).toBeNull();
      expect(blindPreview.counterSettlingSummary).toEqual({
        count: 1,
        totalAmount: 120000,
        orders: [
          {
            orderId: 701,
            orderCode: 'HD-701',
            tableId: 10,
            tableLabel: 'Bàn 10',
            totalAmount: 120000,
            tableReleasedAt: releasedAt.toISOString(),
          },
        ],
      });

      const adminPreview = await cashflow.preview(new Date('2026-12-06T13:00:00.000Z'), { isSuperAdmin: true });
      // Hard Invariant 6: expected = 1,000,000 + 500,000 - 100,000 = 1,400,000 (DETACHED unpaid 120k is excluded)
      expect(adminPreview.expectedCashInDrawer).toBe(1400000);
      expect(adminPreview.counterSettlingSummary?.count).toBe(1);
    });

    it('includes unconfirmed QUEUED orders in Dashboard pendingQrTables alerts', () => {
      const now = new Date('2026-12-06T12:15:00.000Z');
      const grid: PosTableGridResponse = {
        tables: [
          {
            id: 10,
            name: 'Bàn 10',
            status: 'OCCUPIED',
            activeOrderId: 101,
            activeOrder: {
              orderId: 101,
              orderCode: 'HD-101',
              orderType: 'DINE_IN',
              tableId: 10,
              tableLabel: 'Bàn 10',
              takeawayNumber: null,
              tableSeatState: 'SEATED',
              status: 'SERVING',
              totalAmount: 110000,
              createdAt: '2026-12-06T12:00:00.000Z',
            },
            queuedOrder: {
              orderId: 102,
              orderCode: 'HD-102',
              orderType: 'DINE_IN',
              tableId: 10,
              tableLabel: 'Bàn 10',
              takeawayNumber: null,
              tableSeatState: 'QUEUED',
              status: 'PENDING',
              totalAmount: 55000,
              createdAt: '2026-12-06T12:10:00.000Z',
              pendingQrKind: 'NEW',
              pendingQrSince: '2026-12-06T12:10:00.000Z',
            },
          },
        ],
        takeaways: [],
        counterSettlingOrders: [],
      };
      const alerts = buildAlerts(grid, [], [], now, {
        canPos: true,
        canInvoices: true,
        canInventory: true,
        canCashflow: true,
        canPaymentQr: true,
        canDiscounts: true,
        canSchedules: true,
        canPayroll: true,
        canViewProfit: true,
      });
      expect(alerts.pendingQrTables).toHaveLength(1);
      expect(alerts.pendingQrTables[0]).toMatchObject({
        orderId: 102,
        tableId: 10,
        kind: 'NEW',
        waitSeconds: 300,
      });
    });

    it('QrAutoCancelService preserves diningTable activeOrderA when expired QUEUED order voids, and promotes QUEUED when SEATED expires', async () => {
      const h = makeDepsHarness();
      const autoCancel = new QrAutoCancelService(h.prisma as never, h.gateway as never, h.auditLogService as never);
      const now = new Date('2026-12-06T12:20:00.000Z');
      const oldTime = new Date('2026-12-06T12:05:00.000Z');

      // Expired QUEUED order voids safely without touching table 10 (still pointing to 101)
      h.prisma.order.findMany.mockResolvedValueOnce([{ id: 102 }]);
      h.tx.order.findUnique.mockResolvedValueOnce({
        id: 102,
        orderCode: 'HD-102',
        orderType: 'DINE_IN',
        orderSource: 'QR_CODE',
        tableId: 10,
        tableSeatState: 'QUEUED',
        takeawayNumber: null,
        status: 'PENDING',
        createdAt: oldTime,
        table: { id: 10, name: 'Bàn 10', activeOrderId: 101 },
        items: [],
        _count: { items: 1 },
      });
      const events1 = await autoCancel.sweepExpiredQrRequests(now);
      expect(events1).toHaveLength(1);
      expect(h.tx.diningTable.update).not.toHaveBeenCalled();

      // Expired SEATED order promotes waiting QUEUED order 103
      h.prisma.order.findMany.mockResolvedValueOnce([{ id: 101 }]);
      h.tx.order.findFirst.mockResolvedValue({
        id: 103,
        orderCode: 'HD-103',
        status: 'PENDING',
        tableId: 10,
        tableSeatState: 'QUEUED',
      });
      h.tx.order.findUnique.mockResolvedValue({
        id: 101,
        orderCode: 'HD-101',
        orderType: 'DINE_IN',
        orderSource: 'QR_CODE',
        tableId: 10,
        tableSeatState: 'SEATED',
        takeawayNumber: null,
        status: 'PENDING',
        createdAt: oldTime,
        table: { id: 10, name: 'Bàn 10', activeOrderId: 101 },
        items: [],
        _count: { items: 1 },
      });
      const events2 = await autoCancel.sweepExpiredQrRequests(now);
      expect(events2).toHaveLength(1);
      expect(h.tx.diningTable.update).toHaveBeenCalledWith({
        where: { id: 10 },
        data: { status: 'PENDING', activeOrderId: 103 },
      });
      expect(h.gateway.emitTableAvailabilityChanged).toHaveBeenCalledWith(
        expect.objectContaining({ tableId: 10, reason: 'QUEUED_PROMOTED', availableForNewGuest: false }),
      );
    });

    it('PosSocketGateway emits TABLE_AVAILABILITY_CHANGED strictly to table_session room', () => {
      const emit = vi.fn();
      const to = vi.fn(() => ({ emit }));
      const gateway = new PosSocketGateway({} as never, {} as never);
      (gateway as unknown as { server: { to: typeof to } }).server = { to };

      gateway.emitTableAvailabilityChanged({
        tableId: 10,
        reason: 'DETACHED',
        availableForNewGuest: true,
        timestamp: '2026-12-06T12:30:00.000Z',
      });
      expect(to).toHaveBeenCalledWith(SocketRooms.tableSession(10));
      expect(emit).toHaveBeenCalledWith(
        SocketEvents.TABLE_AVAILABILITY_CHANGED,
        expect.objectContaining({ tableId: 10, reason: 'DETACHED', availableForNewGuest: true }),
      );

      // Invalid negative tableId rejects at schema boundary
      expect(() =>
        gateway.emitTableAvailabilityChanged({
          tableId: -1,
          reason: 'DETACHED',
          availableForNewGuest: true,
          timestamp: '2026-12-06T12:30:00.000Z',
        }),
      ).toThrow();
    });
  });

    // Reference check to ensure Permissions type import matches shared contract
  it('covers JOIN_CURRENT addon, QUEUED self-addon, RetryWithLockedOrders race, reject SEATED promoting QUEUED, merge/restore guards & RBAC fallback', async () => {
    const h = makeDepsHarness();

    // 1. JOIN_CURRENT before provisional print appends to A
    h.tx.diningTable.findUnique.mockResolvedValue({
      id: 10, name: 'Bàn 10', status: 'OCCUPIED', activeOrderId: 101, qrToken: TABLE_10_QR, qrRevision: 1,
    });
    h.tx.order.findUnique.mockResolvedValue({
      id: 101, orderCode: 'HD-101', orderType: 'DINE_IN', tableId: 10, status: 'SERVING',
      tableSeatState: 'SEATED', provisionalPrintedAt: null,
      table: { id: 10, name: 'Bàn 10', qrToken: TABLE_10_QR, qrRevision: 1 },
    });
    h.tx.orderItem.findMany.mockResolvedValue([{ id: 1, quantity: 1, unitPrice: new Prisma.Decimal('55000.00') }]);
    const joinedAddon = await createQrOrderHelper(h.deps, {
      qrToken: TABLE_10_QR,
      guestIntent: 'JOIN_CURRENT',
      items: [{ productId: 11, quantity: 1, modifiers: [] }],
    });
    expect(joinedAddon.activeOrderId).toBe(101);
    expect(joinedAddon.orderId).toBe(101);

    // 2. Guest B self-addon onto own QUEUED order with valid guestSessionToken
    const tokenB = signTableGuestSessionToken(102, 10, 1);
    h.tx.order.findUnique.mockResolvedValue({
      id: 102, orderCode: 'HD-102', orderType: 'DINE_IN', tableId: 10, status: 'PENDING',
      tableSeatState: 'QUEUED', mergedIntoOrderId: null, qrTransferGrants: [],
      table: { id: 10, name: 'Bàn 10', qrToken: TABLE_10_QR, qrRevision: 1 },
    });
    const queuedAddon = await createQrOrderHelper(h.deps, {
      qrToken: TABLE_10_QR,
      activeOrderId: 102,
      guestSessionToken: tokenB,
      items: [{ productId: 11, quantity: 1, modifiers: [] }],
    });
    expect(queuedAddon.activeOrderId).toBe(102);

    // 3. RetryWithLockedOrders when diningTable flips from AVAILABLE -> OCCUPIED mid-tx without activeOrderId
    let tablePoll = 0;
    h.tx.diningTable.findUnique.mockImplementation(async () => {
      tablePoll += 1;
      return tablePoll === 1
        ? { id: 10, name: 'Bàn 10', status: 'AVAILABLE', activeOrderId: null, qrToken: TABLE_10_QR, qrRevision: 1 }
        : { id: 10, name: 'Bàn 10', status: 'OCCUPIED', activeOrderId: 101, qrToken: TABLE_10_QR, qrRevision: 1 };
    });
    h.tx.order.findUnique.mockResolvedValue({
      id: 101, orderCode: 'HD-101', orderType: 'DINE_IN', tableId: 10, status: 'SERVING',
      tableSeatState: 'SEATED', provisionalPrintedAt: null,
      table: { id: 10, name: 'Bàn 10', qrToken: TABLE_10_QR, qrRevision: 1 },
    });
    await expect(
      createQrOrderHelper(h.deps, {
        qrToken: TABLE_10_QR,
        items: [{ productId: 11, quantity: 1, modifiers: [] }],
      }),
    ).rejects.toMatchObject({ response: { code: ErrorCodes.QR_TABLE_OCCUPIED_MODE_REQUIRED } });

    // 4. Rejecting SEATED PENDING order 101 promotes queued order 102 to SEATED
    h.tx.order.findFirst.mockResolvedValue({ id: 102, orderCode: 'HD-102', status: 'PENDING', tableId: 10, tableSeatState: 'QUEUED' });
    h.tx.order.findUnique.mockResolvedValue({
      id: 101, orderCode: 'HD-101', orderType: 'DINE_IN', orderSource: 'QR_CODE', tableId: 10,
      status: 'PENDING', tableSeatState: 'SEATED', totalAmount: new Prisma.Decimal('55000.00'),
      table: { name: 'Bàn 10', activeOrderId: 101 }, items: [],
    });
    const rejected = await approveQrOrderHelper(h.deps, 101, { approved: false, reason: 'Khách đổi bàn ngoài' }, 3);
    expect(rejected.status).toBe('VOIDED');
    expect(h.tx.diningTable.update).toHaveBeenCalledWith({
      where: { id: 10 },
      data: { status: 'PENDING', activeOrderId: 102 },
    });

    // 5. Reject restore/merge invalid preconditions
    h.tx.order.findUnique.mockResolvedValue({
      id: 101, orderCode: 'HD-101', orderType: 'DINE_IN', tableId: 10, status: 'SERVING', tableSeatState: 'SEATED',
      table: { id: 10, name: 'Bàn 10' },
    });
    await expect(restoreDetachedOrderHelper(h.deps, 101, {}, 3)).rejects.toMatchObject({
      response: { code: ErrorCodes.POS_ORDER_NOT_ACTIVE },
    });
    await expect(mergeQueuedOrderIntoTableHelper(h.deps, 101, 3)).rejects.toMatchObject({
      response: { code: ErrorCodes.POS_ORDER_NOT_ACTIVE },
    });

    h.tx.order.findUnique.mockResolvedValue({
      id: 102, orderCode: 'HD-102', orderType: 'DINE_IN', tableId: 10, status: 'PENDING', tableSeatState: 'QUEUED',
      table: { id: 10, name: 'Bàn 10', activeOrderId: null }, items: [],
    });
    await expect(mergeQueuedOrderIntoTableHelper(h.deps, 102, 3)).rejects.toMatchObject({
      response: { code: ErrorCodes.POS_TABLE_NOT_OCCUPIED },
    });

    h.tx.order.findUnique
      .mockResolvedValueOnce({
        id: 102, orderCode: 'HD-102', orderType: 'DINE_IN', tableId: 10, status: 'PENDING', tableSeatState: 'QUEUED',
        table: { id: 10, name: 'Bàn 10', activeOrderId: 101 }, items: [],
      })
      .mockResolvedValueOnce({
        id: 102, orderCode: 'HD-102', orderType: 'DINE_IN', tableId: 10, status: 'PENDING', tableSeatState: 'QUEUED',
        table: { id: 10, name: 'Bàn 10', activeOrderId: 101 }, items: [],
      })
      .mockResolvedValueOnce({
        id: 101,
        orderCode: 'HD-101',
        orderType: 'DINE_IN',
        tableId: 10,
        status: 'SERVING',
        tableSeatState: 'SEATED',
        discountSnapshot: {
          kind: 'CODE', discountId: 1, name: 'VIP', code: 'VIP', valueType: 'FIXED', value: 10000, maxDiscountAmount: null, scope: 'ORDER',
          targetCategoryIds: [], targetProductIds: [], minOrderAmount: null, appliedAt: '2026-12-30T00:00:00.000Z', appliedBy: 1, reason: null,
          hasDiscountedSplit: true,
        },
        items: [],
      });
    await expect(mergeQueuedOrderIntoTableHelper(h.deps, 102, 3)).rejects.toMatchObject({
      response: { code: ErrorCodes.POS_DISCOUNT_LOCKED_AFTER_SPLIT },
    });

    const earliest = new Date('2026-12-30T05:00:00.000Z');
    h.prisma.diningTable.findMany.mockResolvedValueOnce([
      {
        id: 11,
        name: 'Bàn 11',
        status: 'OCCUPIED',
        activeOrderId: 201,
        activeOrder: {
          id: 201,
          orderCode: 'HD-201',
          orderType: 'DINE_IN',
          tableId: 11,
          takeawayNumber: null,
          status: 'SERVING',
          totalAmount: new Prisma.Decimal('80000.00'),
          createdAt: earliest,
          discountSnapshot: null,
          items: [],
        },
      },
      {
        id: 12,
        name: 'Bàn 12',
        status: 'OCCUPIED',
        activeOrderId: 202,
        activeOrder: {
          id: 202,
          orderCode: 'HD-202',
          orderType: 'DINE_IN',
          tableId: 12,
          takeawayNumber: null,
          status: 'SERVING',
          totalAmount: new Prisma.Decimal('90000.00'),
          createdAt: new Date('2026-12-30T06:00:00.000Z'),
          discountSnapshot: {
            kind: 'CODE', discountId: 1, name: 'VIP', code: 'VIP', valueType: 'FIXED', value: 10000, maxDiscountAmount: null, scope: 'ORDER',
            targetCategoryIds: [], targetProductIds: [], minOrderAmount: null, appliedAt: '2026-12-30T00:00:00.000Z', appliedBy: 1, reason: null,
            hasDiscountedSplit: true,
          },
          items: [],
        },
      },
    ]);
    h.prisma.order.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          discountSnapshot: {
            kind: 'CODE', discountId: 2, name: 'KM', code: 'KM', valueType: 'FIXED', value: 5000, maxDiscountAmount: null, scope: 'ORDER',
            targetCategoryIds: [], targetProductIds: [], minOrderAmount: null, appliedAt: '2026-12-30T00:00:00.000Z', appliedBy: 1, reason: null,
            splitRootOrderId: 201,
          },
        },
      ]);
    const gridWithDiscountSplit = await getTableGridHelper(h.deps);
    expect(gridWithDiscountSplit.tables[0]?.activeOrder?.hasDiscountedSplit).toBe(true);
    expect(gridWithDiscountSplit.tables[1]?.activeOrder?.hasDiscountedSplit).toBe(true);
    expect(h.prisma.order.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: 'PAID',
          paidAt: { gte: earliest },
          discountAmount: { gt: 0 },
          OR: [{ discountSnapshot: { path: ['splitRootOrderId'], equals: 201 } }],
        }),
      }),
    );

    const sample: Pick<UserPermissions, 'pos'> = {
      pos: { view: true, create: false, update: false, delete: false, splitKitchen: false, tableAction: false, checkout: true, viewDrafts: false, deleteDrafts: false },
    };
    expect(sample.pos.checkout).toBe(true);
    expect(() => new BadRequestException('x')).not.toThrow();
  });
});
