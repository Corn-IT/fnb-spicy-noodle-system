import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ErrorCodes } from '@fnb/shared';
import { describe, expect, it, vi } from 'vitest';
import { PaymentQrService } from '../payment-qr.service';

interface MockAccount {
  id: number;
  label: string;
  bankCode: string;
  accountNo: string;
  accountName: string;
  priority: number;
  isActive: boolean;
  dailyLimit: Prisma.Decimal | null;
  monthlyLimit: Prisma.Decimal | null;
  yearlyLimit: Prisma.Decimal | null;
  createdAt: Date;
  updatedAt: Date;
}

interface MockPaidOrder {
  id: number;
  orderCode: string;
  orderType: string;
  paymentMethod: string | null;
  paymentAccountId: number | null;
  status: string;
  totalAmount: Prisma.Decimal;
  transferAmount: Prisma.Decimal;
  paidAt: Date | null;
  table?: { name: string } | null;
  takeawayNumber?: number | null;
  cashier?: { username: string; employee?: { fullName: string } | null } | null;
}

function makeAccount(overrides: Partial<MockAccount> & { id: number }): MockAccount {
  return {
    label: `QR #${overrides.id}`,
    bankCode: 'VPB',
    accountNo: `10000${overrides.id}`,
    accountName: 'THAN THI LOAN',
    priority: overrides.id,
    isActive: true,
    dailyLimit: null,
    monthlyLimit: null,
    yearlyLimit: null,
    createdAt: new Date('2026-11-01T00:00:00.000Z'),
    updatedAt: new Date('2026-11-01T00:00:00.000Z'),
    ...overrides,
  };
}

function createQrHarness(initialAccounts: MockAccount[] = [], initialOrders: MockPaidOrder[] = []) {
  const accounts = [...initialAccounts];
  const orders = [...initialOrders];
  let nextAccountId = accounts.reduce((max, a) => Math.max(max, a.id), 0) + 1;

  const client = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    splitPaymentQuote: { findFirst: vi.fn().mockResolvedValue(null) },
    paymentAccount: {
      findMany: vi.fn(async (args?: { where?: { isActive?: boolean } }) => {
        const filtered = args?.where?.isActive !== undefined
          ? accounts.filter((a) => a.isActive === args.where!.isActive)
          : [...accounts];
        return filtered.sort((a, b) => a.priority - b.priority || a.id - b.id);
      }),
      findUnique: vi.fn(async (args: { where: { id?: number; bankCode_accountNo?: { bankCode: string; accountNo: string } } }) => {
        if (args.where.id !== undefined) {
          return accounts.find((a) => a.id === args.where.id) ?? null;
        }
        if (args.where.bankCode_accountNo) {
          const { bankCode, accountNo } = args.where.bankCode_accountNo;
          return accounts.find((a) => a.bankCode === bankCode && a.accountNo === accountNo) ?? null;
        }
        return null;
      }),
      aggregate: vi.fn(async () => ({
        _max: { priority: accounts.length ? Math.max(...accounts.map((a) => a.priority)) : null },
      })),
      create: vi.fn(async (args: { data: Omit<MockAccount, 'id' | 'createdAt' | 'updatedAt'> }) => {
        const created: MockAccount = {
          ...args.data,
          id: nextAccountId++,
          createdAt: new Date('2026-11-15T00:00:00.000Z'),
          updatedAt: new Date('2026-11-15T00:00:00.000Z'),
        };
        accounts.push(created);
        return created;
      }),
      update: vi.fn(async (args: { where: { id: number }; data: Partial<MockAccount> }) => {
        const idx = accounts.findIndex((a) => a.id === args.where.id);
        if (idx < 0) throw new Error('Account not found');
        accounts[idx] = { ...accounts[idx], ...args.data, updatedAt: new Date('2026-11-15T01:00:00.000Z') };
        return accounts[idx];
      }),
      delete: vi.fn(async (args: { where: { id: number } }) => {
        const idx = accounts.findIndex((a) => a.id === args.where.id);
        if (idx < 0) throw new Error('Account not found');
        const [removed] = accounts.splice(idx, 1);
        return removed;
      }),
    },
    order: {
      findFirst: vi.fn(async ({ where }: { where: { paymentAccountId: number; status: string } }) =>
        orders.find((order) => order.paymentAccountId === where.paymentAccountId && order.status === where.status) ?? null),
      findMany: vi.fn(async (args?: {
        where?: {
          paymentAccountId?: number | { not: null };
          status?: string;
          paymentMethod?: { in: string[] };
          paidAt?: { gte?: Date; lte?: Date };
        };
        skip?: number;
        take?: number;
      }) => {
        return orders.filter((o) => {
          if (args?.where?.paymentAccountId !== undefined) {
            if (typeof args.where.paymentAccountId === 'number') {
              if (o.paymentAccountId !== args.where.paymentAccountId) return false;
            } else if (o.paymentAccountId === null) {
              return false;
            }
          }
          if (args?.where?.status && o.status !== args.where.status) return false;
          if (args?.where?.paymentMethod?.in && (!o.paymentMethod || !args.where.paymentMethod.in.includes(o.paymentMethod))) {
            return false;
          }
          if (args?.where?.paidAt?.gte && (!o.paidAt || o.paidAt < args.where.paidAt.gte)) return false;
          if (args?.where?.paidAt?.lte && (!o.paidAt || o.paidAt > args.where.paidAt.lte)) return false;
          return true;
        });
      }),
      count: vi.fn(
        async (args?: {
          where?: {
            paymentAccountId?: number;
            status?: string;
            paymentMethod?: { in?: string[] };
          };
        }) => {
          return orders.filter((o) => {
            if (args?.where?.paymentAccountId !== undefined && o.paymentAccountId !== args.where.paymentAccountId) {
              return false;
            }
            if (args?.where?.status && o.status !== args.where.status) return false;
            if (args?.where?.paymentMethod?.in && !args.where.paymentMethod.in.includes(o.paymentMethod ?? '')) {
              return false;
            }
            return true;
          }).length;
        },
      ),
      updateMany: vi.fn(
        async (args: {
          where: { paymentAccountId?: number; status?: { notIn?: string[] } };
          data: { paymentAccountId: number | null };
        }) => {
          let count = 0;
          for (const o of orders) {
            if (args.where.paymentAccountId !== undefined && o.paymentAccountId !== args.where.paymentAccountId) {
              continue;
            }
            if (args.where.status?.notIn?.includes(o.status)) {
              continue;
            }
            o.paymentAccountId = args.data.paymentAccountId;
            count++;
          }
          return { count };
        },
      ),
      groupBy: vi.fn(
        async (args?: {
          where?: {
            status?: string;
            paymentMethod?: { in?: string[] };
          };
        }) => {
          const counts = new Map<number, number>();
          for (const o of orders) {
            if (o.paymentAccountId === null) continue;
            if (args?.where?.status && o.status !== args.where.status) continue;
            if (args?.where?.paymentMethod?.in && !args.where.paymentMethod.in.includes(o.paymentMethod ?? '')) {
              continue;
            }
            counts.set(o.paymentAccountId, (counts.get(o.paymentAccountId) ?? 0) + 1);
          }
          return [...counts.entries()].map(([paymentAccountId, count]) => ({
            paymentAccountId,
            _count: { _all: count },
          }));
        },
      ),
    },
  };

  const prisma = {
    ...client,
    $transaction: vi.fn(async (cb: (tx: typeof client) => Promise<unknown>) => cb(client)),
  };

  const auditLog = { record: vi.fn() };
  const service = new PaymentQrService(prisma as never, auditLog as never);
  return { service, prisma, client, auditLog, accounts, orders };
}

describe('PaymentQrService', () => {
  describe('selectForAmount', () => {
    it('rotates when the incoming bill would exceed the daily limit and keeps priority at the exact limit', async () => {
      const now = new Date('2026-11-15T10:00:00.000+07:00');
      const { service, client } = createQrHarness([
        makeAccount({ id: 1, priority: 1, dailyLimit: new Prisma.Decimal('5000.00') }),
        makeAccount({ id: 2, priority: 2, bankCode: 'VCB', accountNo: '999999' }),
      ]);

      const selection = await service.selectForAmount(client as never, new Prisma.Decimal('10000.00'), now);

      expect(selection.account.id).toBe(2);
      expect(selection.rotated).toBe(true);
      expect(selection.overLimit).toBe(false);
      const exact = await service.selectForAmount(client as never, new Prisma.Decimal('5000.00'), now);
      expect(exact).toMatchObject({ account: { id: 1 }, rotated: false, overLimit: false });
    });

    it('should rotate to priority 2 when priority 1 has reached or exceeded dailyLimit', async () => {
      const now = new Date('2026-11-15T10:00:00.000+07:00');
      const { service, client } = createQrHarness(
        [
          makeAccount({ id: 1, label: 'QR 1', priority: 1, dailyLimit: new Prisma.Decimal('100000.00') }),
          makeAccount({ id: 2, label: 'QR 2', priority: 2, bankCode: 'VCB', accountNo: '999999', dailyLimit: new Prisma.Decimal('500000.00') }),
        ],
        [
          {
            id: 101,
            orderCode: 'HD-20261115-0001',
            orderType: 'DINE_IN',
            paymentMethod: 'TRANSFER',
            paymentAccountId: 1,
            status: 'PAID',
            totalAmount: new Prisma.Decimal('100000.00'),
            transferAmount: new Prisma.Decimal('100000.00'),
            paidAt: new Date('2026-11-15T09:00:00.000+07:00'),
          },
        ],
      );

      const selection = await service.selectForAmount(client as never, new Prisma.Decimal('30000.00'), now);

      expect(selection.account.id).toBe(2);
      expect(selection.rotated).toBe(true);
      expect(selection.overLimit).toBe(false);
    });

    it('checks projected monthly and annual limits and counts only transferAmount for SPLIT orders', async () => {
      const now = new Date('2026-11-15T10:00:00.000+07:00');
      const { service, client } = createQrHarness(
        [
          makeAccount({ id: 1, priority: 1, monthlyLimit: new Prisma.Decimal('200000.00') }),
          makeAccount({ id: 2, priority: 2, bankCode: 'TCB', accountNo: '888888', yearlyLimit: new Prisma.Decimal('300000.00') }),
          makeAccount({ id: 3, priority: 3, bankCode: 'MB', accountNo: '777777' }),
        ],
        [
          // SPLIT order earlier this month on QR 1: total=300k, transfer=180k, cash=120k
          {
            id: 201,
            orderCode: 'HD-20261102-0001',
            orderType: 'DINE_IN',
            paymentMethod: 'SPLIT',
            paymentAccountId: 1,
            status: 'PAID',
            totalAmount: new Prisma.Decimal('300000.00'),
            transferAmount: new Prisma.Decimal('180000.00'),
            paidAt: new Date('2026-11-02T12:00:00.000+07:00'),
          },
          // VOIDED order on QR 1 (must be ignored)
          {
            id: 202,
            orderCode: 'HD-20261103-0001',
            orderType: 'DINE_IN',
            paymentMethod: 'TRANSFER',
            paymentAccountId: 1,
            status: 'VOIDED',
            totalAmount: new Prisma.Decimal('500000.00'),
            transferAmount: new Prisma.Decimal('500000.00'),
            paidAt: new Date('2026-11-03T12:00:00.000+07:00'),
          },
          // Earlier this year (May) on QR 2: 280k, with 20k remaining
          {
            id: 203,
            orderCode: 'HD-20260510-0001',
            orderType: 'DINE_IN',
            paymentMethod: 'TRANSFER',
            paymentAccountId: 2,
            status: 'PAID',
            totalAmount: new Prisma.Decimal('280000.00'),
            transferAmount: new Prisma.Decimal('280000.00'),
            paidAt: new Date('2026-05-10T12:00:00.000+07:00'),
          },
        ],
      );

      const withinQr1 = await service.selectForAmount(client as never, new Prisma.Decimal('20000.00'), now);
      expect(withinQr1.account.id).toBe(1);

      const rotatedToQr3 = await service.selectForAmount(client as never, new Prisma.Decimal('20000.01'), now);
      expect(rotatedToQr3.account.id).toBe(3);
      expect(rotatedToQr3.rotated).toBe(true);
      expect(rotatedToQr3.overLimit).toBe(false);
    });

    it('should automatically reuse priority 1 on a new Vietnam calendar day', async () => {
      const { service, client } = createQrHarness(
        [
          makeAccount({ id: 1, priority: 1, dailyLimit: new Prisma.Decimal('100000.00') }),
          makeAccount({ id: 2, priority: 2, bankCode: 'VCB', accountNo: '999999' }),
        ],
        [
          {
            id: 301,
            orderCode: 'HD-20261115-0009',
            orderType: 'DINE_IN',
            paymentMethod: 'TRANSFER',
            paymentAccountId: 1,
            status: 'PAID',
            totalAmount: new Prisma.Decimal('100000.00'),
            transferAmount: new Prisma.Decimal('100000.00'),
            paidAt: new Date('2026-11-15T23:30:00.000+07:00'),
          },
        ],
      );

      // Next day at 00:05 Vietnam time: daily usage resets to 0
      const nextDayVn = new Date('2026-11-16T00:05:00.000+07:00');
      const selection = await service.selectForAmount(client as never, new Prisma.Decimal('50000.00'), nextDayVn);
      expect(selection.account.id).toBe(1);
      expect(selection.rotated).toBe(false);
    });

    it('falls back to the highest-priority active account with a warning when every projected balance exceeds its limit', async () => {
      const now = new Date('2026-11-15T10:00:00.000+07:00');
      const { service, client } = createQrHarness(
        [
          makeAccount({ id: 1, priority: 1, dailyLimit: new Prisma.Decimal('50000.00') }),
          makeAccount({ id: 2, priority: 2, bankCode: 'VCB', accountNo: '999999', dailyLimit: new Prisma.Decimal('50000.00') }),
        ],
        [
          {
            id: 351,
            orderCode: 'HD-20261115-0010',
            orderType: 'DINE_IN',
            paymentMethod: 'TRANSFER',
            paymentAccountId: 1,
            status: 'PAID',
            totalAmount: new Prisma.Decimal('45000.00'),
            transferAmount: new Prisma.Decimal('45000.00'),
            paidAt: new Date('2026-11-15T08:00:00.000+07:00'),
          },
          {
            id: 352,
            orderCode: 'HD-20261115-0011',
            orderType: 'DINE_IN',
            paymentMethod: 'TRANSFER',
            paymentAccountId: 2,
            status: 'PAID',
            totalAmount: new Prisma.Decimal('48000.00'),
            transferAmount: new Prisma.Decimal('48000.00'),
            paidAt: new Date('2026-11-15T09:00:00.000+07:00'),
          },
        ],
      );

      const selection = await service.selectForAmount(client as never, new Prisma.Decimal('10000.00'), now);
      expect(selection.account.id).toBe(1);
      expect(selection.overLimit).toBe(true);
    });

    it('should throw 409 PAYMENT_QR_NOT_CONFIGURED when no active QR accounts exist', async () => {
      const { service, client } = createQrHarness([
        makeAccount({ id: 1, priority: 1, isActive: false }),
      ]);

      await expect(
        service.selectForAmount(client as never, new Prisma.Decimal('50000.00')),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('CRUD & protection invariants', () => {
    it('should lock bankCode and accountNo updates, prevent deleting last/active/in-use accounts, and prevent disabling the last active account', async () => {
      const { service } = createQrHarness(
        [
          makeAccount({ id: 1, bankCode: 'VPB', accountNo: '186877721', isActive: true }),
          makeAccount({ id: 2, bankCode: 'VCB', accountNo: '999999999', isActive: false }),
        ],
        [
          {
            id: 401,
            orderCode: 'HD-20261115-0001',
            orderType: 'DINE_IN',
            paymentMethod: 'TRANSFER',
            paymentAccountId: 1,
            status: 'PAID',
            totalAmount: new Prisma.Decimal('100000.00'),
            transferAmount: new Prisma.Decimal('100000.00'),
            paidAt: new Date('2026-11-15T09:00:00.000+07:00'),
          },
        ],
      );

      await expect(
        service.update(1, { accountNo: '999999999' }, 1),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: ErrorCodes.PAYMENT_QR_LOCKED_FIELD }),
      });

      // Cannot disable account #1 when it is the only active account
      await expect(service.update(1, { isActive: false }, 1)).rejects.toMatchObject({
        response: expect.objectContaining({ code: ErrorCodes.PAYMENT_QR_LAST_ACTIVE }),
      });

      // Cannot delete active account #1 before deactivating
      await expect(service.remove(1, 1)).rejects.toMatchObject({
        response: expect.objectContaining({ code: ErrorCodes.PAYMENT_QR_CANNOT_DELETE_ACTIVE }),
      });

      // Turn on account #2, then turn off #1 -> now #1 is inactive, but still blocked from delete due to hasOrders
      await service.update(2, { isActive: true }, 1);
      await service.update(1, { isActive: false }, 1);
      await expect(service.remove(1, 1)).rejects.toMatchObject({
        response: expect.objectContaining({ code: ErrorCodes.PAYMENT_QR_IN_USE }),
      });

      // Limit hierarchy check on update
      await expect(
        service.update(2, { dailyLimit: 500000, monthlyLimit: 200000 }, 1),
      ).rejects.toThrow();

      const updated = await service.update(1, { label: 'TK Chính Đổi Tên', dailyLimit: 5000000 }, 1);
      expect(updated.label).toBe('TK Chính Đổi Tên');
      expect(updated.dailyLimit).toBe(5000000);
    });

    it('should list accounts with computed status, create normalized holder names, reorder priorities, and list linked orders', async () => {
      const now = new Date('2026-11-15T10:00:00.000+07:00');
      const { service } = createQrHarness(
        [
          makeAccount({ id: 1, label: 'QR 1', priority: 1, dailyLimit: new Prisma.Decimal('100000.00') }),
          makeAccount({ id: 2, label: 'QR 2', priority: 2, bankCode: 'VCB', accountNo: '222222', isActive: false }),
        ],
        [
          {
            id: 501,
            orderCode: 'HD-20261115-0001',
            orderType: 'DINE_IN',
            paymentMethod: 'TRANSFER',
            paymentAccountId: 1,
            status: 'PAID',
            totalAmount: new Prisma.Decimal('100000.00'),
            transferAmount: new Prisma.Decimal('100000.00'),
            paidAt: new Date('2026-11-15T08:00:00.000+07:00'),
            table: { name: 'Bàn 05' },
          },
        ],
      );

      const created = await service.create(
        {
          label: 'TK Dự Phòng',
          bankCode: 'TCB',
          accountNo: '333333',
          accountName: 'Nguyễn Văn An',
          isActive: true,
          dailyLimit: null,
          monthlyLimit: 50000000,
          yearlyLimit: null,
        },
        1,
        now,
      );
      expect(created.accountName).toBe('NGUYEN VAN AN');
      expect(created.priority).toBe(2);

      const listed = await service.list(now);
      expect(listed[0]).toMatchObject({ id: 1, priority: 1, status: 'DAY_FULL', usedDay: 100000, hasOrders: true, orderCount: 1 });
      expect(listed[1]).toMatchObject({ id: 3, priority: 2, status: 'AVAILABLE', hasOrders: false });
      expect(listed[2]).toMatchObject({ id: 2, priority: 3, status: 'INACTIVE', hasOrders: false });

      const reordered = await service.reorder({ orderedIds: [3, 1, 2] }, 1, now);
      expect(reordered.map((a) => a.id)).toEqual([3, 1, 2]);
      expect(reordered.map((a) => a.priority)).toEqual([1, 2, 3]);

      const ordersRes = await service.listOrders(1, { page: 1, limit: 20 });
      expect(ordersRes.total).toBe(1);
      expect(ordersRes.totalTransferAmount).toBe(100000);
      expect(ordersRes.items[0]).toMatchObject({
        orderCode: 'HD-20261115-0001',
        tableLabel: 'Bàn 05',
        transferAmount: 100000,
      });

      // Must deactivate #3 before deletion succeeds
      await expect(service.remove(3, 1)).rejects.toMatchObject({
        response: expect.objectContaining({ code: ErrorCodes.PAYMENT_QR_CANNOT_DELETE_ACTIVE }),
      });
      await service.update(3, { isActive: false }, 1);
      const deleted = await service.remove(3, 1);
      expect(deleted).toEqual({ deletedId: 3 });

      // Single remaining account cannot be deleted even when inactive
      const { service: singleService } = createQrHarness([
        makeAccount({ id: 9, label: 'Duy nhất', isActive: false }),
      ]);
      await expect(singleService.remove(9, 1)).rejects.toMatchObject({
        response: expect.objectContaining({ code: ErrorCodes.PAYMENT_QR_LAST_ACTIVE }),
      });
    });

    it('should ignore non-PAID provisional/voided orders in orderCount and allow editing/deleting once inactive', async () => {
      const now = new Date('2026-11-15T10:00:00.000+07:00');
      const { service, orders } = createQrHarness(
        [
          makeAccount({ id: 1, priority: 1, isActive: true }),
          makeAccount({ id: 2, priority: 2, bankCode: 'VCB', accountNo: '444444', isActive: false }),
        ],
        [
          {
            id: 601,
            orderCode: 'HD-20261115-0010',
            orderType: 'DINE_IN',
            paymentMethod: null,
            paymentAccountId: 2,
            status: 'SERVING',
            totalAmount: new Prisma.Decimal('30000.00'),
            transferAmount: new Prisma.Decimal('0.00'),
            paidAt: null,
          },
          {
            id: 602,
            orderCode: 'HD-20261115-0011',
            orderType: 'DINE_IN',
            paymentMethod: 'TRANSFER',
            paymentAccountId: 2,
            status: 'VOIDED',
            totalAmount: new Prisma.Decimal('50000.00'),
            transferAmount: new Prisma.Decimal('50000.00'),
            paidAt: null,
          },
        ],
      );

      const listed = await service.list(now);
      expect(listed.find((a) => a.id === 2)).toMatchObject({
        orderCount: 0,
        hasOrders: false,
        usedDay: 0,
      });

      await expect(service.update(2, { accountNo: '555555' }, 1)).rejects.toMatchObject({
        response: { code: ErrorCodes.PAYMENT_QR_LOCKED_FIELD },
      });
      await expect(service.remove(2, 1)).rejects.toMatchObject({ response: { code: ErrorCodes.PAYMENT_QR_IN_USE } });
      orders[0]!.status = 'VOIDED';
      const edited = await service.update(2, { accountNo: '555555' }, 1);
      expect(edited.accountNo).toBe('555555');

      const deleted = await service.remove(2, 1);
      expect(deleted).toEqual({ deletedId: 2 });
      expect(orders.every((o) => o.paymentAccountId === null)).toBe(true);
    });

    it('reorders active priorities, rejects invalid reorder/limits/last-active deactivation, and covers non-groupBy usage/listOrders fallbacks', async () => {
      const now = new Date('2026-11-15T10:00:00.000+07:00');
      const { service, client } = createQrHarness(
        [
          makeAccount({ id: 1, priority: 1, isActive: true, dailyLimit: new Prisma.Decimal('1000000') }),
          makeAccount({ id: 2, priority: 2, bankCode: 'VCB', accountNo: '999999', isActive: true }),
        ],
        [
          {
            id: 701,
            orderCode: 'HD-20261115-0701',
            orderType: 'TAKEAWAY',
            takeawayNumber: 7,
            paymentMethod: 'SPLIT',
            paymentAccountId: 1,
            status: 'PAID',
            totalAmount: new Prisma.Decimal('200000.00'),
            transferAmount: new Prisma.Decimal('120000.00'),
            paidAt: new Date('2026-11-15T09:30:00.000+07:00'),
            cashier: { username: 'cashier01', employee: { fullName: 'Nguyễn An' } },
          },
        ],
      );

      // Missing ID in reorder rejects with 404
      await expect(service.reorder({ orderedIds: [999, 1] }, 1)).rejects.toThrow();

      const reordered = await service.reorder({ orderedIds: [2, 1] }, 1, now);
      expect(reordered[0]).toMatchObject({ id: 2, priority: 1 });
      expect(reordered[1]).toMatchObject({ id: 1, priority: 2 });

      // Invalid limit hierarchy (daily > monthly) rejects with 422
      await expect(
        service.create(
          {
            label: 'Bad Limit',
            bankCode: 'MB',
            accountNo: '123456',
            accountName: 'NGUYEN AN',
            isActive: true,
            dailyLimit: 5000000,
            monthlyLimit: 1000000,
            yearlyLimit: null,
          },
          1,
        ),
      ).rejects.toThrow();

      // Drop groupBy to exercise fallback scan loops in computeUsageMap, computeOrderCountMap & listOrders
      delete (client.order as { groupBy?: unknown }).groupBy;
      const listedFallback = await service.list(now);
      expect(listedFallback.find((a) => a.id === 1)).toMatchObject({
        usedDay: 120000,
        orderCount: 1,
      });

      const ordersFallback = await service.listOrders(1, {
        page: 1,
        limit: 10,
        fromDate: '2026-11-15',
        toDate: '2026-11-15',
      });
      expect(ordersFallback.total).toBe(1);
      expect(ordersFallback.totalTransferAmount).toBe(120000);
      expect(ordersFallback.items[0]?.tableLabel).toContain('07');

      // Cannot disable the last remaining active QR
      await service.update(2, { isActive: false }, 1);
      await expect(service.update(1, { isActive: false }, 1)).rejects.toMatchObject({
        response: expect.objectContaining({ code: ErrorCodes.PAYMENT_QR_LAST_ACTIVE }),
      });

      // buildVietQrUrl without tableCode
      expect(
        service.buildVietQrUrl(
          { bankCode: 'VCB', accountNo: '999999', accountName: 'NGUYEN AN' },
          150000,
          'HD-99',
        ),
      ).toContain('amount=150000&addInfo=TT+HD-99');
    });

    it('rejects duplicate bank+account on create/update and locks bank/accountNo edits once linked to PAID orders', async () => {
      const existing = makeAccount({ id: 1, bankCode: 'VCB', accountNo: '111222', priority: 1 });
      const other = makeAccount({ id: 2, bankCode: 'MB', accountNo: '333444', priority: 2 });
      const client = {
        $queryRaw: vi.fn().mockResolvedValue([]),
        splitPaymentQuote: { findFirst: vi.fn().mockResolvedValue(null) },
        paymentAccount: {
          findUnique: vi
            .fn()
            .mockResolvedValueOnce(existing) // duplicate on create
            .mockResolvedValueOnce(existing) // update(1) load
            .mockResolvedValueOnce(existing) // update(1) locked load #2
            .mockResolvedValueOnce(other), // update(1) dup check -> collides with 2
          findMany: vi.fn().mockResolvedValue([existing, other]),
        },
        order: {
          findFirst: vi.fn().mockResolvedValue(null),
          count: vi
            .fn()
            .mockResolvedValueOnce(3) // linked orders > 0
            .mockResolvedValueOnce(0),
        },
        $transaction: vi.fn(async (op: (tx: unknown) => Promise<unknown>) => op(client)),
      };
      const service = new PaymentQrService(client as never);

      await expect(
        service.create(
          {
            label: 'Trùng VCB',
            bankCode: 'VCB',
            accountNo: '111222',
            accountName: 'NGUYEN AN',
            isActive: true,
            dailyLimit: null,
            monthlyLimit: null,
            yearlyLimit: null,
          },
          1,
        ),
      ).rejects.toThrow(ConflictException);

      await expect(
        service.update(1, { bankCode: 'ACB' }, 1),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: ErrorCodes.PAYMENT_QR_LOCKED_FIELD }),
      });

      await expect(
        service.update(1, { bankCode: 'MB', accountNo: '333444' }, 1),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: ErrorCodes.PAYMENT_QR_DUPLICATE_ACCOUNT }),
      });

      await expect(
        service.listOrders(999, { page: 1, limit: 10 }),
      ).rejects.toThrow();
    });

    it('emits PAYMENT_QR_UPDATED after commit on create, update, reorder, and remove', async () => {
      const { prisma } = createQrHarness([
        makeAccount({ id: 1, priority: 1, bankCode: 'MB', accountNo: '111111', isActive: true }),
      ]);
      const gateway = { emitPaymentQrUpdated: vi.fn() };
      const svc = new PaymentQrService(prisma as never, undefined, gateway as never);

      const created = await svc.create(
        {
          label: 'QR phụ',
          bankCode: 'VCB',
          accountNo: '222222',
          accountName: 'TRAN VAN A',
          isActive: true,
          dailyLimit: null,
          monthlyLimit: null,
          yearlyLimit: null,
        },
        1,
      );
      expect(gateway.emitPaymentQrUpdated).toHaveBeenCalledWith({ reason: 'created', paymentAccountId: created.id });

      await svc.reorder({ orderedIds: [created.id, 1] }, 1);
      expect(gateway.emitPaymentQrUpdated).toHaveBeenCalledWith({ reason: 'reordered' });

      await svc.update(created.id, { isActive: false }, 1);
      expect(gateway.emitPaymentQrUpdated).toHaveBeenCalledWith({ reason: 'updated', paymentAccountId: created.id });

      await svc.remove(created.id, 1);
      expect(gateway.emitPaymentQrUpdated).toHaveBeenCalledWith({ reason: 'removed', paymentAccountId: created.id });
    });

    it('records schemaVersion 2 Before/After audit metadata on create, reorder, update, and remove', async () => {
      const { prisma } = createQrHarness([
        makeAccount({ id: 1, label: 'MB Chính', priority: 1, bankCode: 'MB', accountNo: '111111', isActive: true }),
      ]);
      const auditLog = { record: vi.fn().mockResolvedValue(undefined) };
      const svc = new PaymentQrService(prisma as never, auditLog as never);

      const created = await svc.create(
        {
          label: 'VCB Dự phòng',
          bankCode: 'VCB',
          accountNo: '99887766',
          accountName: 'NGUYEN VAN B',
          isActive: true,
          dailyLimit: 5000000,
          monthlyLimit: null,
          yearlyLimit: null,
        },
        7,
      );
      expect(auditLog.record).toHaveBeenLastCalledWith(
        expect.objectContaining({
          module: 'PAYMENT_QR',
          action: 'Thêm mã QR',
          metadata: expect.objectContaining({
            schemaVersion: 2,
            operationType: 'CREATE',
            subject: 'VCB Dự phòng (Vietcombank · 99887766)',
            changes: expect.arrayContaining([
              expect.objectContaining({ field: 'Nhãn hiển thị', from: 'Chưa có', to: 'VCB Dự phòng' }),
              expect.objectContaining({ field: 'Hạn mức ngày', from: 'Chưa có', to: '5.000.000đ' }),
            ]),
          }),
        }),
      );

      await svc.reorder({ orderedIds: [created.id, 1] }, 7);
      expect(auditLog.record).toHaveBeenLastCalledWith(
        expect.objectContaining({
          module: 'PAYMENT_QR',
          action: 'Đổi thứ tự ưu tiên',
          metadata: expect.objectContaining({
            schemaVersion: 2,
            operationType: 'UPDATE',
            subject: 'Thứ tự ưu tiên xoay vòng QR',
            changes: [
              expect.objectContaining({
                from: expect.stringContaining('MB Chính'),
                to: expect.stringContaining('VCB Dự phòng'),
              }),
            ],
          }),
        }),
      );

      await svc.update(created.id, { isActive: false, dailyLimit: 6000000 }, 7);
      expect(auditLog.record).toHaveBeenLastCalledWith(
        expect.objectContaining({
          module: 'PAYMENT_QR',
          action: 'Cập nhật mã QR',
          metadata: expect.objectContaining({
            schemaVersion: 2,
            operationType: 'UPDATE',
            changes: expect.arrayContaining([
              expect.objectContaining({ field: 'Trạng thái', from: 'Đang bật', to: 'Đang tắt' }),
              expect.objectContaining({ field: 'Hạn mức ngày', from: '5.000.000đ', to: '6.000.000đ' }),
            ]),
          }),
        }),
      );

      await svc.remove(created.id, 7);
      expect(auditLog.record).toHaveBeenLastCalledWith(
        expect.objectContaining({
          module: 'PAYMENT_QR',
          action: 'Xoá mã QR',
          metadata: expect.objectContaining({
            schemaVersion: 2,
            operationType: 'DELETE',
            changes: expect.arrayContaining([
              expect.objectContaining({ field: 'Nhãn hiển thị', from: 'VCB Dự phòng', to: 'Đã xoá' }),
            ]),
          }),
        }),
      );
    });
  });
});
