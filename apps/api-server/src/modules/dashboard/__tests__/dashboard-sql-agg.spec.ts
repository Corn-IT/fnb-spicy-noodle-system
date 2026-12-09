import { Prisma } from '@prisma/client';
import {
  DashboardItemSalesQuerySchema,
  UserPermissionsSchema,
  type AuthPrincipal,
} from '@fnb/shared';
import { describe, expect, it, vi } from 'vitest';
import { DashboardService } from '../dashboard.service';

const dec = (n: number | string) => new Prisma.Decimal(n);

function makeSuperAdmin(): AuthPrincipal {
  return {
    id: 1,
    employeeId: 1,
    username: 'superadmin',
    isSuperAdmin: true,
    permissions: UserPermissionsSchema.parse({}),
  };
}

describe('Dashboard SQL fast-path aggregation ($queryRaw)', () => {
  it('computes overview KPIs, series, combo decomposition, modifiers, and recent invoices from SQL rollups', async () => {
    const queryRaw = vi
      .fn()
      // 1. Q1 orderRollups
      .mockResolvedValueOnce([
        {
          orderType: 'DINE_IN',
          orderSource: 'QR_CODE',
          paymentMethod: 'CASH',
          paymentAccountId: null,
          accountLabel: null,
          accountBankCode: null,
          orderCount: 1,
          netPaidSum: '100000.00',
          subtotalSum: '110000.00',
          discountSum: '10000.00',
          cashOnlySum: '100000.00',
          splitCashSum: '0',
          transferOnlySum: '0',
          splitTransferSum: '0',
        },
        {
          orderType: 'TAKEAWAY',
          orderSource: 'POS_COUNTER',
          paymentMethod: 'SPLIT',
          paymentAccountId: 2,
          accountLabel: 'BIDV chính',
          accountBankCode: 'BIDV',
          orderCount: 1,
          netPaidSum: '200000.00',
          subtotalSum: '200000.00',
          discountSum: '0.00',
          cashOnlySum: '0',
          splitCashSum: '80000.00',
          transferOnlySum: '0',
          splitTransferSum: '120000.00',
        },
      ])
      // 2. Q2 seriesRollups (single-day VN hour)
      .mockResolvedValueOnce([
        {
          bucketDate: null,
          vnHour: 15,
          cashSales: '180000.00',
          transferSales: '120000.00',
          dineInSales: '100000.00',
          takeawaySales: '200000.00',
          totalSales: '300000.00',
          orderCount: 2,
          happyHourAmount: '300000.00',
          happyHourOrderCount: 2,
        },
      ])
      // 3. Q5 productStats (includes COMBO + standard product)
      .mockResolvedValueOnce([
        {
          productId: 10,
          name: 'Combo Mì + Trà',
          categoryName: 'Combo',
          station: 'COMBO',
          qty: 2,
          grossRevenue: '200000.00',
          netRevenue: '200000.00',
        },
        {
          productId: 11,
          name: 'Mì Bò Mỹ',
          categoryName: 'Mì Cay',
          station: 'BEP_NAU',
          qty: 2,
          grossRevenue: '110000.00',
          netRevenue: '100000.00',
        },
      ])
      // 4. Q6 modifierStats
      .mockResolvedValueOnce([
        {
          modName: 'Cấp độ 3',
          extraPrice: '0',
          modQty: '1',
          itemQtySum: 2,
        },
        {
          modName: 'Bò Mỹ (10k)',
          extraPrice: '10000',
          modQty: '2',
          itemQtySum: 3,
        },
      ])
      // 5. Q4 riskOrders ids
      .mockResolvedValueOnce([{ id: 101 }]);

    const prisma = {
      $queryRaw: queryRaw,
      order: {
        findMany: vi.fn().mockImplementation(async (args: Record<string, unknown>) => {
          const where = args.where as { id?: { in?: number[] } };
          if (where?.id?.in) {
            return [
              {
                id: 101,
                orderCode: 'HD-20261117-0001',
                orderType: 'DINE_IN',
                orderSource: 'QR_CODE',
                tableId: 1,
                takeawayNumber: null,
                takeawayLabelFormat: null,
                paymentMethod: 'CASH',
                paymentAccountId: null,
                cashAmount: dec(100000),
                transferAmount: dec(0),
                subtotalAmount: dec(110000),
                discountAmount: dec(10000),
                discountId: 1,
                discountSnapshot: {
                  kind: 'CODE',
                  discountId: 1,
                  code: 'GIAM10',
                  name: 'Giảm 10%',
                  valueType: 'PERCENT',
                  value: 10,
                  maxDiscountAmount: 50000,
                  scope: 'ORDER',
                  targetCategoryIds: [],
                  targetProductIds: [],
                  minOrderAmount: 80000,
                  appliedAt: '2026-11-17T07:00:00.000Z',
                  appliedBy: 1,
                  reason: null,
                },
                totalAmount: dec(100000),
                tableTransferLogs: [{ action: 'MOVE', fromTable: 'Bàn 01', toTable: 'Bàn 02', timestamp: '2026-11-17T07:10:00.000Z' }],
                paidAt: new Date('2026-11-17T08:00:00.000Z'),
                table: { name: 'Bàn 02' },
                paymentAccount: null,
              },
            ];
          }
          // recentOrders (take 6)
          return [
            {
              id: 102,
              orderCode: 'HD-20261117-0002',
              orderType: 'TAKEAWAY',
              orderSource: 'POS_COUNTER',
              tableId: null,
              takeawayNumber: 1,
              takeawayLabelFormat: null,
              paymentMethod: 'SPLIT',
              paymentAccountId: 2,
              cashAmount: dec(80000),
              transferAmount: dec(120000),
              subtotalAmount: dec(200000),
              discountAmount: dec(0),
              discountId: null,
              discountSnapshot: null,
              totalAmount: dec(200000),
              tableTransferLogs: [],
              paidAt: new Date('2026-11-17T08:05:00.000Z'),
              table: null,
              paymentAccount: { id: 2, label: 'BIDV chính', bankCode: 'BIDV' },
            },
          ];
        }),
        aggregate: vi.fn().mockResolvedValue({ _count: { id: 0 }, _sum: { totalAmount: dec(0) } }),
      },
      orderItem: { findMany: vi.fn().mockResolvedValue([]) },
      comboItem: {
        findMany: vi.fn().mockResolvedValue([
          { parentProductId: 10, quantity: 1, childProduct: { id: 20, name: 'Mì cay', station: 'BEP_NAU', price: dec(60000) } },
          { parentProductId: 10, quantity: 1, childProduct: { id: 21, name: 'Trà đào', station: 'PHA_CHE', price: dec(40000) } },
        ]),
      },
      inventoryImport: {
        findMany: vi.fn().mockResolvedValue([]),
        aggregate: vi.fn().mockResolvedValue({ _sum: { totalCost: dec(0) } }),
      },
      cashDrawerSettlement: { findFirst: vi.fn().mockResolvedValue(null) },
      discount: { findMany: vi.fn().mockResolvedValue([{ id: 1, usageLimit: 100, usedCount: 5 }]) },
      auditLog: { findMany: vi.fn().mockResolvedValue([]) },
    };

    const service = new DashboardService(prisma as never);
    const overview = await service.getOverview({ preset: 'today' }, makeSuperAdmin(), new Date('2026-11-17T14:30:00.000Z'));

    expect(queryRaw).toHaveBeenCalledTimes(5);
    expect(overview.kpis.revenue?.netPaidAmount).toBe(300000);
    expect(overview.kpis.revenue?.paidOrderCount).toBe(2);
    expect(overview.kpis.cashDrawer?.totalCashSales).toBe(180000);
    expect(overview.kpis.transfer?.totalTransferSales).toBe(120000);
    expect(overview.kpis.transfer?.byAccount[0]).toMatchObject({ accountId: 2, amount: 120000 });
    expect(overview.revenueSeries?.happyHourAmount).toBe(300000);
    expect(overview.kitchenStations?.comboDecomposedCount).toBe(2);
    expect(overview.kitchenStations?.spiceLevels.find((s) => s.level === 3)?.count).toBe(2);
    expect(overview.topProducts?.topModifiers[0]).toMatchObject({ name: 'Bò Mỹ (10k)', qty: 6, revenue: 60000 });
    expect(overview.discountsAndRisk?.tableTransferCounts.move).toBe(1);
    expect(overview.recentInvoices[0]?.orderCode).toBe('HD-20261117-0002');
  });

  it('computes daily item sales and filtered DISTINCT orderCount cleanly via $queryRaw', async () => {
    const queryRaw = vi
      .fn()
      .mockResolvedValueOnce([
        {
          productId: 1,
          name: 'Mì Bò Mỹ',
          categoryId: 10,
          categoryName: 'Mì Cay',
          station: 'BEP_NAU',
          qty: 5,
          orderCount: 4,
          grossRevenue: '250000.00',
        },
        {
          productId: 2,
          name: 'Trà Đào',
          categoryId: 20,
          categoryName: 'Đồ Uống',
          station: 'PHA_CHE',
          qty: 3,
          orderCount: 3,
          grossRevenue: '90000.00',
        },
      ])
      .mockResolvedValueOnce([{ totalOrders: 4 }]);

    const prisma = { $queryRaw: queryRaw };
    const service = new DashboardService(prisma as never);
    const res = await service.getDailyItemSales(
      DashboardItemSalesQuerySchema.parse({ preset: 'today', station: 'BEP_NAU' }),
      makeSuperAdmin(),
      new Date('2026-11-17T14:30:00.000Z'),
    );

    expect(queryRaw).toHaveBeenCalledTimes(2);
    expect(res.summary).toEqual({
      totalProductsSold: 1,
      totalQuantity: 5,
      totalRevenue: 250000,
      totalOrders: 4,
    });
    expect(res.categories).toHaveLength(2);
    expect(res.stations).toEqual(['BEP_NAU', 'PHA_CHE']);
    expect(res.items).toHaveLength(1);
    expect(res.items[0]?.sharePercent).toBe(100);
  });
});
