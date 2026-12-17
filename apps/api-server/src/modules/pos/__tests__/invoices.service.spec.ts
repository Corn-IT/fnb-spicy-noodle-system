import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InvoicesService } from '../invoices.service';

const reviewVersion = '11111111-1111-4111-8111-111111111111';

function createHarness() {
  const queries: string[] = [];
  const tx = {
    $queryRaw: vi.fn(async (strings: TemplateStringsArray) => {
      queries.push(strings.raw.join(''));
      return [];
    }),
    order: {
      findUnique: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      aggregate: vi.fn().mockResolvedValue({
        _sum: {
          totalAmount: new Prisma.Decimal('0.00'),
          cashAmount: new Prisma.Decimal('0.00'),
          transferAmount: new Prisma.Decimal('0.00'),
        },
      }),
      update: vi.fn(),
    },
  };
  const prisma = {
    ...tx,
    $transaction: vi.fn(async (operation: (client: typeof tx) => Promise<unknown>) => operation(tx)),
  };
  return { prisma, tx, queries };
}

describe('InvoicesService', () => {
  afterEach(() => vi.useRealTimers());

  it.each([
    { status: 'VOIDED', submittedVersion: reviewVersion, code: 'POS_ORDER_NOT_ACTIVE' },
    { status: 'PAID', submittedVersion: '22222222-2222-4222-8222-222222222222', code: 'INVOICE_PAYMENT_EDIT_STALE' },
  ])('keeps $status payment history intact when review conflicts with $code', async ({ status, submittedVersion, code }) => {
    const { prisma, tx } = createHarness();
    const auditLog = { record: vi.fn() };
    const service = new InvoicesService(prisma as never, auditLog as never);
    tx.order.findUnique.mockResolvedValue({
      id: 71, status, paymentMethod: 'CASH',
      pendingPaymentEdit: {
        reviewVersion, paymentMethod: 'TRANSFER', cashAmount: 0, transferAmount: 100000,
        reason: 'Đổi phương thức', requestedBy: 2, requestedByName: 'Thu ngân',
        requestedByUsername: 'cashier', requestedAt: '2026-11-27T05:05:00.000Z',
      },
    });

    await expect(service.reviewPaymentMethodEdit(71, { decision: 'APPROVE', reviewVersion: submittedVersion }, { id: 1 } as never))
      .rejects.toMatchObject({ status: 409, response: { code } });
    expect(tx.$queryRaw).toHaveBeenCalledBefore(tx.order.findUnique);
    expect(tx.order.update).not.toHaveBeenCalled();
    expect(auditLog.record).not.toHaveBeenCalled();
  });

  it('should default invoice filtering to the current business day and paginate on the server', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-08T03:00:00.000Z'));
    const harness = createHarness();
    harness.prisma.order.findMany.mockResolvedValue([]);
    const service = new InvoicesService(harness.prisma as never);

    const result = await service.list({ page: 2, limit: 10 });

    expect(harness.prisma.order.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        AND: expect.arrayContaining([
          expect.objectContaining({
            OR: [
              { createdAt: {
                gte: new Date('2026-11-08T00:00:00.000+07:00'),
                lt: new Date('2026-11-09T00:00:00.000+07:00'),
              } },
              { paidAt: {
                gte: new Date('2026-11-08T00:00:00.000+07:00'),
                lt: new Date('2026-11-09T00:00:00.000+07:00'),
              } },
            ],
          }),
        ]),
      }),
      skip: 10,
      take: 10,
    }));
    expect(result).toMatchObject({ page: 2, limit: 10, total: 0, items: [] });
  });

  it('should combine the selected search field with date, status, payment, and orderType filters', async () => {
    const harness = createHarness();
    const service = new InvoicesService(harness.prisma as never);

    await service.list({
      page: 1, limit: 20, fromDate: '2026-11-01', toDate: '2026-11-08',
      searchField: 'table', keyword: '07', status: 'PAID', paymentMethod: 'CASH', orderType: 'DINE_IN',
    });

    expect(harness.prisma.order.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        AND: expect.arrayContaining([
          { status: 'PAID' },
          { paymentMethod: 'CASH' },
          { orderType: 'DINE_IN' },
          expect.objectContaining({
            OR: expect.arrayContaining([
              { table: { is: { name: { contains: '07', mode: 'insensitive' } } } },
            ]),
          }),
        ]),
      }),
    }));
  });

  it('should match takeaway orders when searching by table with takeaway keyword or number', async () => {
    const harness = createHarness();
    const service = new InvoicesService(harness.prisma as never);

    await service.list({
      page: 1, limit: 20, searchField: 'table', keyword: 'Mang về 02',
    });

    expect(harness.prisma.order.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        AND: expect.arrayContaining([
          expect.objectContaining({
            OR: expect.arrayContaining([
              { orderType: 'TAKEAWAY' },
              { orderType: 'TAKEAWAY', takeawayNumber: 2 },
            ]),
          }),
        ]),
      }),
    }));
  });

  it('should default a keyword without an explicit field to order code search', async () => {
    const harness = createHarness();
    const service = new InvoicesService(harness.prisma as never);

    await service.list({ page: 1, limit: 20, keyword: 'HD-0001' });

    expect(harness.prisma.order.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        AND: expect.arrayContaining([
          { orderCode: { contains: 'HD-0001', mode: 'insensitive' } },
        ]),
      }),
    }));
  });

  it('should void a paid invoice under a row lock without overwriting payment fields', async () => {
    const harness = createHarness();
    harness.tx.order.findUnique.mockResolvedValue({ id: 42, status: 'PAID', totalAmount: new Prisma.Decimal('100.00') });
    harness.tx.order.update.mockResolvedValue({ id: 42, status: 'VOIDED', voidReason: 'Khách phản ánh tính sai' });
    const service = new InvoicesService(harness.prisma as never);

    await expect(service.voidInvoice(42, { voidReason: 'Khách phản ánh tính sai' }, 3))
      .resolves.toMatchObject({ orderId: 42, status: 'VOIDED', voidReason: 'Khách phản ánh tính sai' });

    expect(harness.queries[0]).toContain('FROM orders');
    expect(harness.tx.order.update).toHaveBeenCalledWith({
      where: { id: 42 },
      data: { status: 'VOIDED', voidReason: 'Khách phản ánh tính sai', pendingPaymentEdit: Prisma.DbNull },
      select: { id: true, orderCode: true, status: true, voidReason: true },
    });
  });

  it('should reject voiding an invoice unless it is currently paid', async () => {
    const harness = createHarness();
    harness.tx.order.findUnique.mockResolvedValue({ id: 42, status: 'SERVING' });
    const service = new InvoicesService(harness.prisma as never);

    await expect(service.voidInvoice(42, { voidReason: 'Khách phản ánh tính sai' }, 3))
      .rejects.toBeInstanceOf(ConflictException);
    expect(harness.tx.order.update).not.toHaveBeenCalled();
  });

  it('should always restrict invoice list queries strictly to PAID invoices', async () => {
    const harness = createHarness();
    const service = new InvoicesService(harness.prisma as never);

    await service.list({ page: 1, limit: 20 });

    expect(harness.prisma.order.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        AND: expect.arrayContaining([
          { status: 'PAID' },
        ]),
      }),
    }));
  });

  it('should save a pending PTTT edit for an employee without invoices:approve and approve/sync on approver review', async () => {
    const harness = createHarness();
    const txWithSettlements = {
      ...harness.tx,
      user: {
        findUnique: vi.fn().mockResolvedValue({
          username: 'cashier01',
          employee: { fullName: 'Nguyễn Thu Ngân' },
        }),
      },
      cashDrawerSettlement: {
        findMany: vi.fn().mockResolvedValue([]),
      },
    };
    harness.prisma.$transaction.mockImplementation(async (operation: (client: typeof txWithSettlements) => Promise<unknown>) =>
      operation(txWithSettlements),
    );
    txWithSettlements.order.findUnique.mockResolvedValue({
      id: 501,
      orderCode: 'HD-20261114-0001',
      status: 'PAID',
      paymentMethod: 'CASH',
      totalAmount: new Prisma.Decimal('185000.00'),
      paidAt: new Date('2026-11-14T05:00:00.000Z'),
    });
    txWithSettlements.order.update.mockResolvedValue({});
    const auditLogService = { record: vi.fn() };
    const service = new InvoicesService(harness.prisma as never, auditLogService as never);

    const employeeResult = await service.requestPaymentMethodEdit(
      501,
      { paymentMethod: 'TRANSFER', reason: 'Thu ngân bấm nhầm tiền mặt sang chuyển khoản' },
      { id: 2, permissions: { invoices: { approve: false } }, isSuperAdmin: false, username: 'cashier01' } as never,
    );

    expect(employeeResult).toMatchObject({
      orderId: 501,
      status: 'PENDING_APPROVAL',
      pendingPaymentEdit: expect.objectContaining({
        paymentMethod: 'TRANSFER',
        cashAmount: 0,
        transferAmount: 185000,
        requestedByName: 'Nguyễn Thu Ngân',
        requestedByUsername: 'cashier01',
      }),
    });

    txWithSettlements.order.findUnique.mockResolvedValue({
      id: 501,
      orderCode: 'HD-20261114-0001',
      status: 'PAID',
      paymentMethod: 'CASH',
      paidAt: new Date('2026-11-14T05:00:00.000Z'),
      pendingPaymentEdit: employeeResult.pendingPaymentEdit,
    });

    const approveResult = await service.reviewPaymentMethodEdit(
      501,
      { decision: 'APPROVE', reviewVersion: employeeResult.pendingPaymentEdit!.reviewVersion, reviewNote: 'Đã kiểm tra sao kê QR' },
      { id: 1, permissions: { invoices: { approve: true } }, isSuperAdmin: true, username: 'superadmin' } as never,
    );

    expect(approveResult).toMatchObject({
      orderId: 501,
      status: 'APPROVED',
      paymentMethod: 'TRANSFER',
      cashAmount: 0,
      transferAmount: 185000,
    });
    expect(txWithSettlements.order.update).toHaveBeenLastCalledWith({
      where: { id: 501 },
      data: expect.objectContaining({
        paymentMethod: 'TRANSFER',
        pendingPaymentEdit: Prisma.DbNull,
      }),
    });
    expect(auditLogService.record).toHaveBeenCalledTimes(2);
  });

  it('should immediately apply PTTT edit when the actor already holds invoices:approve permission', async () => {
    const harness = createHarness();
    const txWithSettlements = {
      ...harness.tx,
      cashDrawerSettlement: { findMany: vi.fn().mockResolvedValue([]) },
    };
    harness.prisma.$transaction.mockImplementation(async (operation: (client: typeof txWithSettlements) => Promise<unknown>) =>
      operation(txWithSettlements),
    );
    txWithSettlements.order.findUnique.mockResolvedValue({
      id: 502,
      orderCode: 'HD-20261114-0002',
      status: 'PAID',
      paymentMethod: 'TRANSFER',
      totalAmount: new Prisma.Decimal('200000.00'),
      paidAt: new Date('2026-11-14T05:00:00.000Z'),
    });
    txWithSettlements.order.update.mockResolvedValue({});
    const service = new InvoicesService(harness.prisma as never);

    const result = await service.requestPaymentMethodEdit(
      502,
      { paymentMethod: 'CASH', reason: 'Khách đổi trả bằng tiền mặt tại quầy' },
      { id: 1, permissions: { invoices: { approve: true } }, isSuperAdmin: false, username: 'manager01' } as never,
    );

    expect(result).toMatchObject({
      orderId: 502,
      status: 'APPLIED',
      paymentMethod: 'CASH',
      cashAmount: 200000,
      transferAmount: 0,
    });
  });

  it('should aggregate totalPaidAmount, cashAmount, and transferAmount across all matching paid invoices', async () => {
    const harness = createHarness();
    harness.prisma.order.count.mockResolvedValue(3);
    harness.prisma.order.findMany.mockResolvedValue([]);
    harness.prisma.order.aggregate.mockResolvedValue({
      _sum: {
        totalAmount: new Prisma.Decimal('650000.00'),
        cashAmount: new Prisma.Decimal('400000.00'),
        transferAmount: new Prisma.Decimal('250000.00'),
      },
    });
    const service = new InvoicesService(harness.prisma as never);

    const res = await service.list({ page: 1, limit: 20, fromDate: '2026-11-14', toDate: '2026-11-14' });

    expect(res.summary).toEqual({
      totalPaidAmount: 650000,
      totalCashAmount: 400000,
      totalTransferAmount: 250000,
      totalDiscountAmount: 0,
      paidCount: 3,
    });
  });

  it('should filter by discountCode and searchField=discount_code and aggregate totalDiscountAmount', async () => {
    const harness = createHarness();
    harness.prisma.order.count.mockResolvedValue(1);
    harness.prisma.order.findMany.mockResolvedValue([
      {
        id: 77,
        orderCode: 'HD-20261115-0005',
        orderType: 'DINE_IN',
        tableId: 2,
        takeawayNumber: null,
        table: { id: 2, name: 'Bàn 02' },
        status: 'PAID',
        paymentMethod: 'TRANSFER',
        cashAmount: new Prisma.Decimal(0),
        transferAmount: new Prisma.Decimal('180000.00'),
        subtotalAmount: new Prisma.Decimal('200000.00'),
        discountAmount: new Prisma.Decimal('20000.00'),
        discountId: 1,
        discountSnapshot: {
          kind: 'CODE',
          discountId: 1,
          code: 'GIAM10',
          name: 'Giảm 10%',
          valueType: 'PERCENT',
          value: 10,
          maxDiscountAmount: 20000,
          scope: 'ORDER',
          targetCategoryIds: [],
          targetProductIds: [],
          minOrderAmount: null,
          appliedAt: '2026-11-15T10:00:00.000Z',
          appliedBy: 1,
          reason: null,
        },
        totalAmount: new Prisma.Decimal('180000.00'),
        createdAt: new Date('2026-11-15T10:00:00.000Z'),
        paidAt: new Date('2026-11-15T10:05:00.000Z'),
        note: null,
      },
    ]);
    harness.prisma.order.aggregate.mockResolvedValue({
      _sum: {
        totalAmount: new Prisma.Decimal('180000.00'),
        cashAmount: new Prisma.Decimal(0),
        transferAmount: new Prisma.Decimal('180000.00'),
        discountAmount: new Prisma.Decimal('20000.00'),
      },
    });
    const service = new InvoicesService(harness.prisma as never);

    const res = await service.list({
      page: 1,
      limit: 20,
      fromDate: '2026-11-15',
      toDate: '2026-11-15',
      keyword: 'giam10',
      searchField: 'discount_code',
    });

    expect(harness.prisma.order.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        AND: expect.arrayContaining([
          { discount: { is: { code: { contains: 'giam10', mode: 'insensitive' } } } },
        ]),
      },
    }));
    expect(res.summary.totalDiscountAmount).toBe(20000);
    expect(res.items[0].subtotalAmount).toBe(200000);
    expect(res.items[0].discountAmount).toBe(20000);
    expect(res.items[0].discountSnapshot?.code).toBe('GIAM10');
  });

  it('should reject reprinting a VOIDED invoice without writing an audit log', async () => {
    const harness = createHarness();
    const auditLogService = { record: vi.fn() };
    harness.prisma.order.findUnique.mockResolvedValue({
      id: 94,
      orderCode: 'HD-20261118-0004',
      orderType: 'DINE_IN',
      orderSource: 'POS_COUNTER',
      tableId: 5,
      table: { id: 5, name: 'Bàn 05' },
      takeawayNumber: null,
      status: 'VOIDED',
      paymentMethod: 'CASH',
      cashAmount: new Prisma.Decimal('15000.00'),
      transferAmount: new Prisma.Decimal('0.00'),
      subtotalAmount: new Prisma.Decimal('15000.00'),
      discountAmount: new Prisma.Decimal('0.00'),
      discountId: null,
      discountSnapshot: null,
      totalAmount: new Prisma.Decimal('15000.00'),
      note: null,
      createdAt: new Date('2026-11-18T01:12:02.000Z'),
      paidAt: new Date('2026-11-18T01:12:02.000Z'),
      pendingPaymentEdit: null,
      tableTransferLogs: [],
      items: [],
    });
    const service = new InvoicesService(harness.prisma as never, auditLogService as never);

    await expect(service.reprint(94, { id: 1, isSuperAdmin: true } as never))
      .rejects.toBeInstanceOf(ConflictException);
    expect(auditLogService.record).not.toHaveBeenCalled();
  });

  it('formats takeaway invoices using each order takeawayLabelFormat snapshot and resolves #AA search queries', async () => {
    const harness = createHarness();
    harness.prisma.order.count.mockResolvedValue(2);
    harness.prisma.order.findMany.mockResolvedValue([
      {
        id: 201,
        orderCode: 'HD-20261127-0005',
        orderType: 'TAKEAWAY',
        orderSource: 'POS_COUNTER',
        tableId: null,
        table: null,
        takeawayNumber: 5,
        takeawayLabelFormat: 'LETTER',
        status: 'PAID',
        paymentMethod: 'CASH',
        cashAmount: new Prisma.Decimal('60000.00'),
        transferAmount: new Prisma.Decimal('0.00'),
        subtotalAmount: new Prisma.Decimal('60000.00'),
        discountAmount: new Prisma.Decimal('0.00'),
        discountSnapshot: null,
        totalAmount: new Prisma.Decimal('60000.00'),
        createdAt: new Date('2026-11-27T04:00:00.000Z'),
        paidAt: new Date('2026-11-27T04:10:00.000Z'),
        note: null,
      },
      {
        id: 202,
        orderCode: 'HD-20261127-0006',
        orderType: 'TAKEAWAY',
        orderSource: 'POS_COUNTER',
        tableId: null,
        table: null,
        takeawayNumber: 6,
        takeawayLabelFormat: 'NUMBER',
        status: 'PAID',
        paymentMethod: 'TRANSFER',
        cashAmount: new Prisma.Decimal('0.00'),
        transferAmount: new Prisma.Decimal('30000.00'),
        subtotalAmount: new Prisma.Decimal('30000.00'),
        discountAmount: new Prisma.Decimal('0.00'),
        discountSnapshot: null,
        totalAmount: new Prisma.Decimal('30000.00'),
        createdAt: new Date('2026-11-27T05:00:00.000Z'),
        paidAt: new Date('2026-11-27T05:10:00.000Z'),
        note: null,
      },
    ]);
    harness.prisma.order.aggregate.mockResolvedValue({
      _sum: {
        totalAmount: new Prisma.Decimal('90000.00'),
        cashAmount: new Prisma.Decimal('60000.00'),
        transferAmount: new Prisma.Decimal('30000.00'),
        discountAmount: new Prisma.Decimal('0.00'),
      },
    });
    const service = new InvoicesService(harness.prisma as never);

    const res = await service.list({
      page: 1,
      limit: 20,
      fromDate: '2026-11-27',
      toDate: '2026-11-27',
      searchField: 'table',
      keyword: 'Mang về #AA',
    });

    expect(harness.prisma.order.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: expect.arrayContaining([
            {
              OR: expect.arrayContaining([
                { orderType: 'TAKEAWAY', takeawayNumber: 5 },
              ]),
            },
          ]),
        },
      }),
    );
    expect(res.items.map((i) => i.tableLabel)).toEqual(['Mang về #AA', 'Mang về #06']);
    expect(res.items[0]?.takeawayLabelFormat).toBe('LETTER');
    expect(res.items[1]?.takeawayLabelFormat).toBe('NUMBER');
  });

  it('recalculates settled cashflow snapshots when voidInvoice voids a PAID order inside a settled shift', async () => {
    const harness = createHarness();
    const settledShift = {
      id: 88,
      settlementDate: new Date('2026-11-27T00:00:00.000Z'),
      shiftName: 'Ca Sáng (08:00 - 15:00)',
      openingBudget: new Prisma.Decimal('1000000.00'),
      totalCashImports: new Prisma.Decimal('120000.00'),
      actualCountedCash: new Prisma.Decimal('990000.00'),
      note: null,
    };
    const txWithCashflow = {
      ...harness.tx,
      $queryRaw: vi.fn(async (strings: TemplateStringsArray) => {
        const sql = strings.raw.join('');
        harness.queries.push(sql);
        if (sql.includes('FROM cash_drawer_settlements') && sql.includes('FOR UPDATE')) return [settledShift];
        if (sql.includes('FROM orders') && sql.includes("status = 'PAID'")) {
          return [{ totalCashSales: new Prisma.Decimal('100000.00'), totalTransferSales: new Prisma.Decimal('50000.00') }];
        }
        return [];
      }),
      cashDrawerSettlement: {
        update: vi.fn().mockResolvedValue({ ...settledShift, id: 88 }),
      },
    };
    harness.prisma.$transaction.mockImplementation(async (operation: (client: typeof txWithCashflow) => Promise<unknown>) =>
      operation(txWithCashflow),
    );
    txWithCashflow.order.findUnique.mockResolvedValue({
      id: 701,
      status: 'PAID',
      paidAt: new Date('2026-11-27T04:00:00.000Z'), // 11:00 AM GMT+7 inside Ca Sáng (08:00-15:00)
      discountId: null,
      discountAmount: new Prisma.Decimal('0.00'),
    });
    txWithCashflow.order.update.mockResolvedValue({
      id: 701,
      orderCode: 'HD-20261127-0701',
      status: 'VOIDED',
      voidReason: 'Khách phản ánh tính nhầm tiền',
    });

    const auditLogService = { record: vi.fn() };
    const service = new InvoicesService(harness.prisma as never, auditLogService as never);

    const res = await service.voidInvoice(701, { voidReason: 'Khách phản ánh tính nhầm tiền' }, 1);
    expect(res.syncedSettlementIds).toEqual([88]);
    const lockIndex = harness.queries.findIndex((sql) => sql.includes('FROM cash_drawer_settlements'));
    const totalIndex = harness.queries.findIndex((sql) => sql.includes('SUM(CASE'));
    expect(lockIndex).toBeGreaterThanOrEqual(0);
    expect(lockIndex).toBeLessThan(totalIndex);
    expect(txWithCashflow.cashDrawerSettlement.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 88 },
        data: expect.objectContaining({
          totalCashSales: new Prisma.Decimal('100000.00'),
          expectedCashInDrawer: new Prisma.Decimal('980000.00'),
          discrepancyAmount: new Prisma.Decimal('10000.00'),
          status: 'SURPLUS',
          note: expect.stringContaining('hóa đơn'),
        }),
      }),
    );
    expect(auditLogService.record).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({ syncedSettlementIds: [88] }),
      }),
    );
  });

  it('rejects REJECT review flows, missing pending edits, invalid SPLIT edits, and missing invoice lookup', async () => {
    const harness = createHarness();
    const auditLogService = { record: vi.fn() };
    const service = new InvoicesService(harness.prisma as never, auditLogService as never);

    harness.prisma.order.findUnique.mockResolvedValueOnce(null);
    await expect(service.get(9999)).rejects.toThrow('Không tìm thấy hoá đơn');

    harness.tx.order.findUnique.mockResolvedValueOnce({
      id: 800,
      orderCode: 'HD-800',
      status: 'SERVING',
      totalAmount: new Prisma.Decimal('100000.00'),
    });
    await expect(
      service.requestPaymentMethodEdit(
        800,
        { paymentMethod: 'CASH', reason: 'Chưa thanh toán không thể sửa' },
        { id: 1, isSuperAdmin: true, permissions: {} } as never,
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    harness.tx.order.findUnique.mockResolvedValueOnce({
      id: 801,
      orderCode: 'HD-801',
      status: 'PAID',
      paymentMethod: 'CASH',
      paidAt: new Date('2026-11-27T05:00:00.000Z'),
      pendingPaymentEdit: null,
    });
    await expect(
      service.reviewPaymentMethodEdit(
        801,
        { decision: 'REJECT', reviewVersion },
        { id: 1, isSuperAdmin: true, permissions: {} } as never,
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    harness.tx.order.findUnique.mockResolvedValueOnce({
      id: 802,
      orderCode: 'HD-802',
      status: 'PAID',
      paymentMethod: 'CASH',
      paidAt: new Date('2026-11-27T05:00:00.000Z'),
      pendingPaymentEdit: {
        reviewVersion,
        paymentMethod: 'TRANSFER',
        cashAmount: 0,
        transferAmount: 100000,
        reason: 'Khách đổi sang QR',
        requestedBy: 2,
        requestedByName: 'Cashier',
        requestedByUsername: 'cashier01',
        requestedAt: '2026-11-27T05:05:00.000Z',
      },
    });
    harness.tx.order.update.mockResolvedValueOnce({});
    const rejected = await service.reviewPaymentMethodEdit(
      802,
      { decision: 'REJECT', reviewVersion, reviewNote: 'Chưa nhận tiền CK' },
      { id: 1, isSuperAdmin: true, permissions: {} } as never,
    );
    expect(rejected).toEqual({ orderId: 802, orderCode: 'HD-802', status: 'REJECTED' });
  });

  it('filters invoices across search fields, resolves QR account when editing CASH -> TRANSFER, and reads pricedModifiers', async () => {
    const harness = createHarness();
    const qrService = {
      selectForAmount: vi.fn().mockResolvedValue({ account: { id: 9, label: 'QR #9' } }),
    };
    const auditLogService = { record: vi.fn() };
    harness.prisma.$queryRaw = vi.fn().mockResolvedValue([{ id: 7 }]) as never;
    (harness.prisma.order as { count?: unknown }).count = vi.fn().mockResolvedValue(1);
    (harness.prisma.order as { findMany?: unknown }).findMany = vi.fn().mockResolvedValue([]);

    const svc = new InvoicesService(harness.prisma as never, auditLogService as never, qrService as never);
    await expect(svc.list({ page: 1, limit: 20, fromDate: '2026-11-27', toDate: '2026-11-27', searchField: 'note', keyword: 'ít cay' })).resolves.toMatchObject({ total: 1 });
    await expect(svc.list({ page: 1, limit: 20, fromDate: '2026-11-27', toDate: '2026-11-27', searchField: 'discount_code', keyword: 'VIP', discountCode: 'VIP', paymentMethod: 'CASH', orderType: 'DINE_IN' })).resolves.toMatchObject({ total: 1 });
    await expect(svc.list({ page: 1, limit: 20, fromDate: '2026-11-27', toDate: '2026-11-27', searchField: 'table', keyword: 'mang về 02' })).resolves.toMatchObject({ total: 1 });
    await expect(svc.list({ page: 1, limit: 20, searchField: 'bad_field' as never })).rejects.toMatchObject({ status: 422 });

    // Trigger resolvePaymentAccountIdForEdit on CASH -> TRANSFER approval
    harness.tx.order.findUnique.mockResolvedValueOnce({
      id: 805,
      orderCode: 'HD-805',
      status: 'PAID',
      paymentMethod: 'CASH',
      paymentAccountId: null,
      paidAt: new Date('2026-11-27T05:00:00.000Z'),
      pendingPaymentEdit: {
        reviewVersion,
        paymentMethod: 'TRANSFER',
        cashAmount: 0,
        transferAmount: 100000,
        reason: 'Đổi sang QR',
        requestedBy: 2,
        requestedByName: 'Cashier',
        requestedByUsername: 'cashier01',
        requestedAt: '2026-11-27T05:05:00.000Z',
      },
    });
    harness.tx.paymentAccount = { findMany: vi.fn() };
    harness.tx.order.update.mockResolvedValueOnce({});
    const approved = await svc.reviewPaymentMethodEdit(
      805,
      { decision: 'APPROVE', reviewVersion },
      { id: 1, isSuperAdmin: true, permissions: {} } as never,
    );
    expect(approved.status).toBe('APPROVED');
    expect(qrService.selectForAmount).toHaveBeenCalled();

    harness.prisma.order.findUnique.mockResolvedValueOnce({
      id: 806,
      orderCode: 'HD-806',
      orderType: 'DINE_IN',
      orderSource: 'POS_COUNTER',
      tableId: 7,
      takeawayNumber: null,
      status: 'PAID',
      subtotalAmount: new Prisma.Decimal('100000'),
      discountAmount: new Prisma.Decimal('0'),
      totalAmount: new Prisma.Decimal('100000'),
      discountSnapshot: null,
      paymentMethod: 'CASH',
      cashAmount: new Prisma.Decimal('100000'),
      transferAmount: new Prisma.Decimal('0'),
      paymentAccount: null,
      note: null,
      voidReason: null,
      pendingPaymentEdit: null,
      createdAt: new Date('2026-11-27T05:00:00.000Z'),
      paidAt: new Date('2026-11-27T05:10:00.000Z'),
      table: { id: 7, name: 'Bàn 07' },
      items: [
        {
          id: 1,
          productId: 11,
          quantity: 1,
          unitPrice: new Prisma.Decimal('100000'),
          modifiersSnapshot: [{ name: 'Thêm bò', extraPrice: 20000 }, { name: 'Ít hành', extraPrice: 0 }],
          itemNote: null,
          batchNo: 1,
          kitchenStatus: 'PRINTED',
          createdAt: new Date('2026-11-27T05:00:00.000Z'),
          product: { id: 11, name: 'Mì bò', station: 'BEP_NAU' },
        },
      ],
    });
    const detail = await svc.get(806);
    expect(detail.items[0]?.modifiers).toEqual(['Thêm bò', 'Ít hành']);
    expect(detail.items[0]?.pricedModifiers).toEqual(['Thêm bò']);
  });

  it('guards voidInvoice validation/status, reprint non-PAID blocks, and requestPaymentMethodEdit auto-approve & invalid split errors', async () => {
    const harness = createHarness();
    const auditLogService = { record: vi.fn().mockResolvedValue(undefined) };
    const qrService = { selectForAmount: vi.fn().mockResolvedValue({ account: { id: 2 } }) };
    const svc = new InvoicesService(harness.prisma as never, auditLogService as never, qrService as never);

    await expect(
      svc.voidInvoice(901, { voidReason: '' }, 1),
    ).rejects.toMatchObject({ status: 422 });

    harness.tx.order.findUnique.mockResolvedValueOnce({ id: 901, status: 'VOIDED' });
    await expect(
      svc.voidInvoice(901, { voidReason: 'Khách huỷ nhầm' }, 1),
    ).rejects.toMatchObject({ status: 409 });

    harness.tx.order.findUnique.mockResolvedValueOnce({
      id: 902,
      orderCode: 'HD-902',
      status: 'PAID',
      paymentMethod: 'CASH',
      paymentAccountId: null,
      totalAmount: new Prisma.Decimal('100000.00'),
      paidAt: new Date('2026-11-27T05:00:00.000Z'),
    });
    await expect(
      svc.requestPaymentMethodEdit(
        902,
        { paymentMethod: 'SPLIT', cashAmount: 60000, transferAmount: 10000, reason: 'Sai lệch' },
        { id: 1, isSuperAdmin: true, permissions: {} } as never,
      ),
    ).rejects.toMatchObject({ status: 422 });

    await expect(
      svc.requestPaymentMethodEdit(
        902,
        { paymentMethod: 'CASH', reason: '' },
        { id: 1, isSuperAdmin: true, permissions: {} } as never,
      ),
    ).rejects.toMatchObject({ status: 422 });

    harness.prisma.order.findUnique.mockResolvedValueOnce({
      id: 903,
      orderCode: 'HD-903',
      orderType: 'TAKEAWAY',
      orderSource: 'POS_COUNTER',
      tableId: null,
      takeawayNumber: 5,
      status: 'VOIDED',
      subtotalAmount: new Prisma.Decimal('50000'),
      discountAmount: new Prisma.Decimal('0'),
      totalAmount: new Prisma.Decimal('50000'),
      discountSnapshot: null,
      paymentMethod: 'CASH',
      cashAmount: new Prisma.Decimal('50000'),
      transferAmount: new Prisma.Decimal('0'),
      paymentAccount: null,
      note: null,
      voidReason: 'Test',
      pendingPaymentEdit: null,
      createdAt: new Date('2026-11-27T05:00:00.000Z'),
      paidAt: new Date('2026-11-27T05:10:00.000Z'),
      table: null,
      items: [],
    });
    await expect(
      svc.reprint(903, { id: 1, isSuperAdmin: true, permissions: {} } as never),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('covers list filter variants and requestPaymentMethodEdit / reviewPaymentMethodEdit approval & rejection workflows', async () => {
    const harness = createHarness();
    const auditLogService = { record: vi.fn().mockResolvedValue(undefined) };
    const qrService = { selectForAmount: vi.fn().mockResolvedValue({ account: { id: 2 } }) };
    (harness.tx as Record<string, unknown>).paymentAccount = { findMany: vi.fn().mockResolvedValue([]) };
    (harness.tx as Record<string, unknown>).user = {
      findUnique: vi.fn().mockResolvedValue({ username: 'cashier01', employee: { fullName: 'Thu Ngân' } }),
    };
    const svc = new InvoicesService(harness.prisma as never, auditLogService as never, qrService as never);

    await expect(svc.list({ page: -1, limit: 20 } as never)).rejects.toMatchObject({ status: 422 });
    await svc.list({ page: 1, limit: 20, searchField: 'note', keyword: 'ít cay', discountCode: 'VIP10' });
    await svc.list({ page: 1, limit: 20, searchField: 'discount_code', keyword: 'VIP10' });
    harness.prisma.$queryRaw.mockResolvedValueOnce([{ id: 7 }]);
    await svc.list({ page: 1, limit: 20, searchField: 'table', keyword: 'ban 07' });

    harness.tx.order.findUnique.mockResolvedValueOnce(null);
    await expect(
      svc.requestPaymentMethodEdit(999, { paymentMethod: 'CASH', reason: 'Sửa nhầm' }, { id: 1, isSuperAdmin: true, permissions: {} } as never),
    ).rejects.toMatchObject({ status: 404 });

    harness.tx.order.findUnique.mockResolvedValueOnce({ id: 910, status: 'SERVING', totalAmount: new Prisma.Decimal('100000') });
    await expect(
      svc.requestPaymentMethodEdit(910, { paymentMethod: 'CASH', reason: 'Sửa nhầm' }, { id: 1, isSuperAdmin: true, permissions: {} } as never),
    ).rejects.toMatchObject({ status: 409 });

    // Non-approver submits PENDING_APPROVAL
    harness.tx.order.findUnique.mockResolvedValueOnce({
      id: 911,
      orderCode: 'HD-911',
      status: 'PAID',
      paymentMethod: 'CASH',
      paymentAccountId: null,
      totalAmount: new Prisma.Decimal('100000.00'),
      paidAt: new Date('2026-11-27T05:00:00.000Z'),
    });
    const pendingOutcome = await svc.requestPaymentMethodEdit(
      911,
      { paymentMethod: 'TRANSFER', reason: 'Khách chuyển khoản bổ sung' },
      { id: 2, username: 'cashier01', isSuperAdmin: false, permissions: { invoices: { approve: false } } } as never,
    );
    expect(pendingOutcome.status).toBe('PENDING_APPROVAL');

    // Super admin auto-approves CASH -> TRANSFER using selectForAmount
    harness.tx.order.findUnique.mockResolvedValueOnce({
      id: 912,
      orderCode: 'HD-912',
      status: 'PAID',
      paymentMethod: 'CASH',
      paymentAccountId: null,
      totalAmount: new Prisma.Decimal('100000.00'),
      paidAt: new Date('2026-11-27T05:00:00.000Z'),
    });
    const autoOutcome = await svc.requestPaymentMethodEdit(
      912,
      { paymentMethod: 'TRANSFER', reason: 'Đổi trực tiếp sang CK' },
      { id: 1, username: 'superadmin', isSuperAdmin: true, permissions: {} } as never,
    );
    expect(autoOutcome).toMatchObject({ status: 'APPLIED', paymentMethod: 'TRANSFER', transferAmount: 100000 });
    expect(qrService.selectForAmount).toHaveBeenCalled();

    // reviewPaymentMethodEdit: 422, 404, 409 no pending, REJECT, APPROVE
    await expect(
      svc.reviewPaymentMethodEdit(911, { decision: 'BAD' } as never, { id: 1 } as never),
    ).rejects.toMatchObject({ status: 422 });
    harness.tx.order.findUnique.mockResolvedValueOnce(null);
    await expect(
      svc.reviewPaymentMethodEdit(999, { decision: 'REJECT', reviewVersion, reviewNote: 'Sai' }, { id: 1 } as never),
    ).rejects.toMatchObject({ status: 404 });
    harness.tx.order.findUnique.mockResolvedValueOnce({ id: 911, status: 'PAID', pendingPaymentEdit: null });
    await expect(
      svc.reviewPaymentMethodEdit(911, { decision: 'APPROVE', reviewVersion }, { id: 1 } as never),
    ).rejects.toMatchObject({ status: 409 });

    const validPending = {
      reviewVersion,
      paymentMethod: 'TRANSFER',
      cashAmount: 0,
      transferAmount: 100000,
      reason: 'Khách chuyển khoản',
      requestedBy: 2,
      requestedByName: 'Thu Ngân',
      requestedByUsername: 'cashier01',
      requestedAt: '2026-11-27T05:05:00.000Z',
    };
    harness.tx.order.findUnique.mockResolvedValueOnce({
      id: 911,
      orderCode: 'HD-911',
      status: 'PAID',
      paymentMethod: 'CASH',
      paymentAccountId: null,
      paidAt: new Date('2026-11-27T05:00:00.000Z'),
      pendingPaymentEdit: validPending,
    });
    await expect(
      svc.reviewPaymentMethodEdit(911, { decision: 'REJECT', reviewVersion, reviewNote: 'Chưa nhận được tiền' }, { id: 1 } as never),
    ).resolves.toMatchObject({ orderId: 911, status: 'REJECTED' });

    harness.tx.order.findUnique.mockResolvedValueOnce({
      id: 911,
      orderCode: 'HD-911',
      status: 'PAID',
      paymentMethod: 'CASH',
      paymentAccountId: null,
      paidAt: new Date('2026-11-27T05:00:00.000Z'),
      pendingPaymentEdit: validPending,
    });
    await expect(
      svc.reviewPaymentMethodEdit(911, { decision: 'APPROVE', reviewVersion }, { id: 1 } as never),
    ).resolves.toMatchObject({ orderId: 911, status: 'APPROVED', paymentMethod: 'TRANSFER' });
  });

  it('emits realtime events after commit for voidInvoice, requestPaymentMethodEdit, and reviewPaymentMethodEdit', async () => {
    const harness = createHarness();
    const auditLogService = { record: vi.fn().mockResolvedValue(undefined) };
    const qrService = { selectForAmount: vi.fn().mockResolvedValue({ account: { id: 2 } }) };
    const gateway = {
      emitInvoicesUpdated: vi.fn(),
      emitCashflowUpdated: vi.fn(),
      emitPaymentQrUpdated: vi.fn(),
      emitDashboardUpdated: vi.fn(),
      emitDiscountsUpdated: vi.fn(),
    };
    const svc = new InvoicesService(
      harness.prisma as never,
      auditLogService as never,
      qrService as never,
      gateway as never,
    );

    // 1. Failing validation does NOT emit
    await expect(svc.voidInvoice(901, { voidReason: '' }, 1)).rejects.toMatchObject({ status: 422 });
    expect(gateway.emitInvoicesUpdated).not.toHaveBeenCalled();

    // 2. voidInvoice emits invoices, cashflow, paymentQr, dashboard, discounts
    harness.tx.order.findUnique.mockResolvedValueOnce({
      id: 950,
      status: 'PAID',
      paidAt: new Date('2026-11-27T05:00:00.000Z'),
      discountId: null,
      discountAmount: new Prisma.Decimal('0.00'),
    });
    harness.tx.order.update.mockResolvedValueOnce({
      id: 950,
      orderCode: 'HD-950',
      status: 'VOIDED',
      voidReason: 'Khách đổi ý',
    });
    await svc.voidInvoice(950, { voidReason: 'Khách đổi ý' }, 1);
    expect(gateway.emitInvoicesUpdated).toHaveBeenCalledWith({ reason: 'void', orderId: 950 });
    expect(gateway.emitCashflowUpdated).toHaveBeenCalledWith({ reason: 'invoice_voided', orderId: 950 });
    expect(gateway.emitPaymentQrUpdated).toHaveBeenCalledWith({ reason: 'invoice_voided', orderId: 950 });
    expect(gateway.emitDashboardUpdated).toHaveBeenCalledWith({ reason: 'invoice_voided' });
    expect(gateway.emitDiscountsUpdated).toHaveBeenCalledWith({ reason: 'invoice_voided' });

    // 3. PENDING_APPROVAL emits only invoices + dashboard (does not touch cashflow/paymentQr yet)
    vi.clearAllMocks();
    (harness.tx as Record<string, unknown>).user = {
      findUnique: vi.fn().mockResolvedValue({ username: 'cashier01', employee: { fullName: 'Thu Ngân' } }),
    };
    harness.tx.order.findUnique.mockResolvedValueOnce({
      id: 951,
      orderCode: 'HD-951',
      status: 'PAID',
      paymentMethod: 'CASH',
      paymentAccountId: null,
      totalAmount: new Prisma.Decimal('100000.00'),
      paidAt: new Date('2026-11-27T05:00:00.000Z'),
    });
    await svc.requestPaymentMethodEdit(
      951,
      { paymentMethod: 'TRANSFER', reason: 'Đổi sang chuyển khoản' },
      { id: 2, username: 'cashier01', isSuperAdmin: false, permissions: { invoices: { approve: false } } } as never,
    );
    expect(gateway.emitInvoicesUpdated).toHaveBeenCalledWith({ reason: 'payment_edit_requested', orderId: 951 });
    expect(gateway.emitDashboardUpdated).toHaveBeenCalledWith({ reason: 'invoice_payment_edit' });
    expect(gateway.emitCashflowUpdated).not.toHaveBeenCalled();
    expect(gateway.emitPaymentQrUpdated).not.toHaveBeenCalled();

    // 4. APPROVE emits invoices, dashboard, cashflow, and paymentQr
    vi.clearAllMocks();
    harness.tx.order.findUnique.mockResolvedValueOnce({
      id: 951,
      orderCode: 'HD-951',
      status: 'PAID',
      paymentMethod: 'CASH',
      paymentAccountId: null,
      paidAt: new Date('2026-11-27T05:00:00.000Z'),
      pendingPaymentEdit: {
        reviewVersion,
        paymentMethod: 'TRANSFER',
        cashAmount: 0,
        transferAmount: 100000,
        reason: 'Đổi sang chuyển khoản',
        requestedBy: 2,
        requestedByName: 'Thu Ngân',
        requestedByUsername: 'cashier01',
        requestedAt: '2026-11-27T05:05:00.000Z',
      },
    });
    (harness.tx as Record<string, unknown>).paymentAccount = { findMany: vi.fn().mockResolvedValue([]) };
    harness.tx.order.update.mockResolvedValueOnce({});
    await svc.reviewPaymentMethodEdit(951, { decision: 'APPROVE', reviewVersion }, { id: 1, isSuperAdmin: true } as never);
    expect(gateway.emitInvoicesUpdated).toHaveBeenCalledWith({ reason: 'payment_edit_approved', orderId: 951 });
    expect(gateway.emitDashboardUpdated).toHaveBeenCalledWith({ reason: 'invoice_payment_edit_reviewed' });
    expect(gateway.emitCashflowUpdated).toHaveBeenCalledWith({ reason: 'invoice_payment_edit_approved', orderId: 951 });
    expect(gateway.emitPaymentQrUpdated).toHaveBeenCalledWith({ reason: 'invoice_payment_edit_approved', orderId: 951 });
  });

  it('formats x2+ modifier labels for modifiers and pricedModifiers in get() while omitting x1', async () => {
    const harness = createHarness();
    const svc = new InvoicesService(harness.prisma as never);
    harness.prisma.order.findUnique.mockResolvedValueOnce({
      id: 960,
      orderCode: 'HD-960',
      orderType: 'DINE_IN',
      orderSource: 'POS_COUNTER',
      tableId: 5,
      takeawayNumber: null,
      status: 'PAID',
      subtotalAmount: new Prisma.Decimal('65000'),
      discountAmount: new Prisma.Decimal('0'),
      totalAmount: new Prisma.Decimal('65000'),
      discountSnapshot: null,
      paymentMethod: 'CASH',
      cashAmount: new Prisma.Decimal('65000'),
      transferAmount: new Prisma.Decimal('0'),
      paymentAccount: null,
      note: null,
      voidReason: null,
      pendingPaymentEdit: null,
      createdAt: new Date('2026-12-05T05:00:00.000Z'),
      paidAt: new Date('2026-12-05T05:10:00.000Z'),
      table: { id: 5, name: 'Bàn 05' },
      items: [
        {
          id: 1,
          productId: 88,
          quantity: 1,
          unitPrice: new Prisma.Decimal('65000'),
          modifiersSnapshot: [
            { name: 'Bò Mỹ (10k)', extraPrice: 10000 },
            { name: 'Xúc xích (5k)', extraPrice: 5000, quantity: 2 },
            { name: 'Rau thêm', extraPrice: 0, quantity: 2 },
          ],
          itemNote: null,
          batchNo: 1,
          kitchenStatus: 'PRINTED',
          createdAt: new Date('2026-12-05T05:00:00.000Z'),
          product: { id: 88, name: 'Mì Sườn Sụn', station: 'BEP_NAU' },
        },
      ],
    });

    const detail = await svc.get(960);
    expect(detail.items[0]?.modifiers).toEqual(['Bò Mỹ (10k)', 'Xúc xích (5k) x2', 'Rau thêm x2']);
    expect(detail.items[0]?.pricedModifiers).toEqual(['Bò Mỹ (10k)', 'Xúc xích (5k) x2']);
  });

  it('records schemaVersion 2 Before/After and EVENT metadata for reprint, voidInvoice, requestPaymentMethodEdit, and reviewPaymentMethodEdit', async () => {
    const harness = createHarness();
    const auditLogService = { record: vi.fn().mockResolvedValue(undefined) };
    const svc = new InvoicesService(harness.prisma as never, auditLogService as never);

    harness.prisma.order.findUnique.mockResolvedValueOnce({
      id: 970,
      orderCode: 'HD-970',
      orderType: 'DINE_IN',
      orderSource: 'POS_COUNTER',
      tableId: 3,
      takeawayNumber: null,
      status: 'PAID',
      subtotalAmount: new Prisma.Decimal('100000'),
      discountAmount: new Prisma.Decimal('0'),
      totalAmount: new Prisma.Decimal('100000'),
      discountSnapshot: null,
      paymentMethod: 'CASH',
      cashAmount: new Prisma.Decimal('100000'),
      transferAmount: new Prisma.Decimal('0'),
      paymentAccount: null,
      note: null,
      voidReason: null,
      pendingPaymentEdit: null,
      createdAt: new Date('2026-12-05T05:00:00.000Z'),
      paidAt: new Date('2026-12-05T05:10:00.000Z'),
      table: { id: 3, name: 'Bàn 03' },
      items: [],
    });

    await svc.reprint(970, 1);
    expect(auditLogService.record).toHaveBeenLastCalledWith(
      expect.objectContaining({
        module: 'INVOICES',
        action: 'In lại hoá đơn',
        metadata: expect.objectContaining({
          schemaVersion: 2,
          operationType: 'EVENT',
          subject: 'HD-970 · Bàn 03',
          context: expect.arrayContaining([
            expect.objectContaining({ label: 'Vị trí / Hình thức', value: 'Bàn 03' }),
          ]),
        }),
      }),
    );

    // voidInvoice Before/After
    harness.tx.order.findUnique.mockResolvedValueOnce({
      id: 971,
      orderCode: 'HD-971',
      orderType: 'DINE_IN',
      tableId: 4,
      takeawayNumber: null,
      status: 'PAID',
      subtotalAmount: new Prisma.Decimal('120000'),
      discountAmount: new Prisma.Decimal('0'),
      totalAmount: new Prisma.Decimal('120000'),
      paymentMethod: 'CASH',
      cashAmount: new Prisma.Decimal('120000'),
      transferAmount: new Prisma.Decimal('0'),
      paidAt: new Date('2026-12-05T05:10:00.000Z'),
      table: { name: 'Bàn 04' },
    });
    harness.tx.order.update.mockResolvedValueOnce({
      id: 971,
      orderCode: 'HD-971',
      status: 'VOIDED',
      voidReason: 'Thu ngân nhập sai món',
    });
    await svc.voidInvoice(971, { voidReason: 'Thu ngân nhập sai món' }, 1);
    expect(auditLogService.record).toHaveBeenLastCalledWith(
      expect.objectContaining({
        module: 'INVOICES',
        action: 'Huỷ hoá đơn',
        metadata: expect.objectContaining({
          schemaVersion: 2,
          operationType: 'STATE_CHANGE',
          subject: 'HD-971 · Bàn 04',
          reason: 'Thu ngân nhập sai món',
          changes: expect.arrayContaining([
            expect.objectContaining({ field: 'Trạng thái hoá đơn', from: 'Đã thanh toán', to: 'Đã huỷ (VOIDED)' }),
          ]),
        }),
      }),
    );

    // requestPaymentMethodEdit & reviewPaymentMethodEdit (REJECT)
    harness.tx.order.findUnique.mockResolvedValueOnce({
      id: 972,
      orderCode: 'HD-972',
      status: 'PAID',
      paymentMethod: 'CASH',
      paymentAccountId: null,
      cashAmount: new Prisma.Decimal('100000.00'),
      transferAmount: new Prisma.Decimal('0.00'),
      totalAmount: new Prisma.Decimal('100000.00'),
      paidAt: new Date('2026-11-27T05:00:00.000Z'),
    });
    await svc.requestPaymentMethodEdit(
      972,
      { paymentMethod: 'TRANSFER', reason: 'Khách quét QR' },
      { id: 2, username: 'cashier01', isSuperAdmin: false, permissions: { invoices: { approve: false } } } as never,
    );
    expect(auditLogService.record).toHaveBeenLastCalledWith(
      expect.objectContaining({
        module: 'INVOICES',
        action: 'Gửi duyệt sửa PTTT',
        metadata: expect.objectContaining({
          schemaVersion: 2,
          operationType: 'STATE_CHANGE',
          subject: 'HD-972',
          reason: 'Khách quét QR',
        }),
      }),
    );

    harness.tx.order.findUnique.mockResolvedValueOnce({
      id: 972,
      orderCode: 'HD-972',
      status: 'PAID',
      paymentMethod: 'CASH',
      paymentAccountId: null,
      paidAt: new Date('2026-11-27T05:00:00.000Z'),
      pendingPaymentEdit: {
        reviewVersion,
        paymentMethod: 'TRANSFER',
        cashAmount: 0,
        transferAmount: 100000,
        reason: 'Khách quét QR',
        requestedBy: 2,
        requestedByName: 'Cashier',
        requestedByUsername: 'cashier01',
        requestedAt: '2026-11-27T05:05:00.000Z',
      },
    });
    harness.tx.order.update.mockResolvedValueOnce({});
    await svc.reviewPaymentMethodEdit(
      972,
      { decision: 'REJECT', reviewVersion, reviewNote: 'Chưa thấy giao dịch' },
      { id: 1, isSuperAdmin: true } as never,
    );
    expect(auditLogService.record).toHaveBeenLastCalledWith(
      expect.objectContaining({
        module: 'INVOICES',
        action: 'Từ chối sửa PTTT',
        metadata: expect.objectContaining({
          schemaVersion: 2,
          operationType: 'STATE_CHANGE',
          reason: 'Chưa thấy giao dịch',
          changes: expect.arrayContaining([
            expect.objectContaining({
              field: 'Trạng thái yêu cầu sửa PTTT',
              from: expect.stringContaining('Chờ duyệt'),
              to: expect.stringContaining('Đã từ chối'),
            }),
          ]),
        }),
      }),
    );
  });

  it('supports server-side sorting by paidAt (default DESC, nulls last) and orderCode, and resets TAKEAWAY pickup state on voidInvoice', async () => {
    const { prisma, tx } = createHarness();
    const gateway = { emitTableGridSync: vi.fn(), emitInvoicesUpdated: vi.fn(), emitOrderStatusUpdated: vi.fn() };
    const svc = new InvoicesService(prisma as never, undefined, undefined, gateway as never);

    await svc.list({ page: 1, limit: 20, sortBy: 'paidAt', sortDir: 'desc' });
    expect(prisma.order.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        orderBy: [{ paidAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }, { id: 'desc' }],
        skip: 0,
        take: 20,
      }),
    );

    await svc.list({ page: 2, limit: 15, sortBy: 'paidAt', sortDir: 'asc' });
    expect(prisma.order.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        orderBy: [{ paidAt: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }, { id: 'asc' }],
        skip: 15,
        take: 15,
      }),
    );

    await svc.list({ page: 1, limit: 20, sortBy: 'orderCode', sortDir: 'asc' });
    expect(prisma.order.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        orderBy: [{ orderCode: 'asc' }, { id: 'asc' }],
      }),
    );

    // Default when omitted still sorts paidAt DESC
    await svc.list({ page: 1, limit: 20 });
    expect(prisma.order.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        orderBy: [{ paidAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }, { id: 'desc' }],
      }),
    );

    // voidInvoice on TAKEAWAY reset takeawayPickupStatus -> NONE & emits table grid sync
    tx.order.findUnique.mockResolvedValueOnce({
      id: 990,
      orderCode: 'HD-990',
      orderType: 'TAKEAWAY',
      tableId: null,
      takeawayNumber: 4,
      takeawayLabelFormat: 'NUMBER',
      status: 'PAID',
      takeawayPickupStatus: 'WAITING_PICKUP',
      paymentMethod: 'CASH',
      cashAmount: new Prisma.Decimal('65000.00'),
      transferAmount: new Prisma.Decimal('0.00'),
      totalAmount: new Prisma.Decimal('65000.00'),
      paidAt: new Date('2026-12-17T03:00:00.000Z'),
    });
    tx.order.update.mockResolvedValueOnce({
      id: 990,
      orderCode: 'HD-990',
      orderType: 'TAKEAWAY',
      tableId: null,
      status: 'VOIDED',
      takeawayPickupStatus: 'NONE',
      paymentMethod: 'CASH',
      cashAmount: new Prisma.Decimal('65000.00'),
      transferAmount: new Prisma.Decimal('0.00'),
      totalAmount: new Prisma.Decimal('65000.00'),
      voidReason: 'Khách huỷ đơn mang về',
      voidedBy: 1,
      voidedAt: new Date('2026-12-17T03:05:00.000Z'),
    });
    await svc.voidInvoice(990, { voidReason: 'Khách huỷ đơn mang về' }, 1);
    expect(tx.order.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 990 },
        data: expect.objectContaining({
          status: 'VOIDED',
          takeawayPickupStatus: 'NONE',
          handedOverAt: null,
          handedOverBy: null,
        }),
      }),
    );
    expect(gateway.emitTableGridSync).toHaveBeenCalledWith({ orderId: 990, status: 'VOIDED' });

    // voidInvoice on DINE_IN HOLDING order resets tableHoldStatus -> NONE and frees OCCUPIED empty table
    tx.order.findUnique.mockResolvedValueOnce({
      id: 991,
      orderCode: 'HD-991',
      orderType: 'DINE_IN',
      tableId: 5,
      takeawayNumber: null,
      status: 'PAID',
      tableHoldStatus: 'HOLDING',
      paymentMethod: 'CASH',
      cashAmount: new Prisma.Decimal('65000.00'),
      transferAmount: new Prisma.Decimal('0.00'),
      totalAmount: new Prisma.Decimal('65000.00'),
      paidAt: new Date('2026-12-19T03:00:00.000Z'),
    });
    (tx.order as unknown as { findFirst: ReturnType<typeof vi.fn> }).findFirst = vi.fn().mockResolvedValueOnce(null);
    const tableMock = {
      findUnique: vi.fn().mockResolvedValueOnce({
        id: 5,
        name: 'Bàn 05',
        status: 'OCCUPIED',
        activeOrderId: null,
      }),
      update: vi.fn(),
    };
    (tx as unknown as { diningTable: typeof tableMock }).diningTable = tableMock;
    tx.order.update.mockResolvedValueOnce({
      id: 991,
      orderCode: 'HD-991',
      orderType: 'DINE_IN',
      tableId: 5,
      status: 'VOIDED',
      tableHoldStatus: 'NONE',
      paymentMethod: 'CASH',
      cashAmount: new Prisma.Decimal('65000.00'),
      transferAmount: new Prisma.Decimal('0.00'),
      totalAmount: new Prisma.Decimal('65000.00'),
      voidReason: 'Khách đổi ý huỷ hoá đơn giữ bàn',
      voidedBy: 1,
      voidedAt: new Date('2026-12-19T03:05:00.000Z'),
    });
    await svc.voidInvoice(991, { voidReason: 'Khách đổi ý huỷ hoá đơn giữ bàn' }, 1);
    expect(tx.order.update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { id: 991 },
        data: expect.objectContaining({
          status: 'VOIDED',
          tableHoldStatus: 'NONE',
        }),
      }),
    );
    expect(tableMock.update).toHaveBeenCalledWith({
      where: { id: 5 },
      data: { status: 'AVAILABLE', activeOrderId: null },
    });
  });
});
