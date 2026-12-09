import { Prisma } from '@prisma/client';
import {
  DashboardDailyItemSalesResponseSchema,
  KitchenStation,
  normalizeModifierQuantity,
  type DashboardDailyItemSalesResponse,
  type DashboardItemSalesQuery,
  type DashboardScope,
  type KitchenStation as KitchenStationType,
  type PaymentMethod,
  type ProductStation,
  type SettlementStatus,
} from '@fnb/shared';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { businessDateString } from '../../../common/utils/business-date.util';
import { normalizeSearchTerm } from '../../../common/utils/search-normalize.util';
import type { LatestSettlementRow, RiskOrderRow } from './dashboard-builders.helper';
import {
  HOUR_SLOTS,
  STATION_META,
  addDaysIso,
  roundMoney,
  toPhysicalStation,
  type ComboPartRow,
  type PaidOrderRow,
  type ResolvedPeriod,
} from './dashboard-daily-sales.helper';

export function hasRawSqlSupport(prisma: PrismaService): boolean {
  return typeof (prisma as { $queryRaw?: unknown }).$queryRaw === 'function';
}

interface SqlDailyItemRow {
  productId: number;
  name: string;
  categoryId: number | null;
  categoryName: string | null;
  station: string;
  qty: number;
  orderCount: number;
  grossRevenue: string;
}

interface SqlOrderRollupRow {
  orderType: string;
  orderSource: string;
  paymentMethod: string | null;
  paymentAccountId: number | null;
  accountLabel: string | null;
  accountBankCode: string | null;
  orderCount: number;
  transferAccountOrderCount?: number;
  netPaidSum: string;
  subtotalSum: string;
  discountSum: string;
  cashOnlySum: string;
  splitCashSum: string;
  transferOnlySum: string;
  splitTransferSum: string;
}

interface SqlRiskOrderRow {
  discountAmount: string;
  discountSnapshot: Prisma.JsonValue | null;
  tableTransferLogs: Prisma.JsonValue | null;
}

interface SqlSeriesBucketRow {
  bucketDate: string | null;
  vnHour: number | null;
  cashSales: string;
  transferSales: string;
  dineInSales: string;
  takeawaySales: string;
  totalSales: string;
  orderCount: number;
  happyHourAmount: string;
  happyHourOrderCount: number;
}

interface SqlProductStatRow {
  productId: number;
  name: string;
  categoryName: string | null;
  station: string;
  qty: number;
  grossRevenue: string;
  netRevenue: string;
}

interface SqlModifierStatRow {
  modName: string;
  extraPrice: string;
  modQty: string | null;
  itemQtySum: number;
}

/**
 * Executes PostgreSQL server-side aggregation for daily/range item sales so 20k+ historical
 * orders do not hydrate tens of thousands of order/item rows into Node memory.
 */
export async function getDailyItemSalesViaSql(
  prisma: PrismaService,
  period: ResolvedPeriod,
  query: DashboardItemSalesQuery,
  scope: DashboardScope,
  blindMode: boolean,
  now: Date,
): Promise<DashboardDailyItemSalesResponse> {
  const rows = await prisma.$queryRaw<SqlDailyItemRow[]>`
    SELECT
      oi.product_id AS "productId",
      p.name AS "name",
      p.category_id AS "categoryId",
      c.name AS "categoryName",
      p.station AS "station",
      COALESCE(SUM(oi.quantity), 0)::int AS "qty",
      COUNT(DISTINCT oi.order_id)::int AS "orderCount",
      COALESCE(SUM(oi.unit_price * oi.quantity), 0)::text AS "grossRevenue"
    FROM order_items oi
    JOIN orders o ON o.id = oi.order_id
    JOIN products p ON p.id = oi.product_id
    LEFT JOIN master_data c ON c.id = p.category_id
    WHERE o.status = 'PAID'
      AND o.paid_at >= ${period.startUtc}
      AND o.paid_at < ${period.endUtc}
      AND oi.kitchen_status <> 'CANCELLED'
    GROUP BY oi.product_id, p.name, p.category_id, c.name, p.station
  `;

  const categoryMap = new Map<number, string>();
  const stationSet = new Set<string>();
  for (const row of rows) {
    if (row.categoryId !== null && row.categoryName) {
      categoryMap.set(row.categoryId, row.categoryName);
    }
    stationSet.add(row.station);
  }

  const stationFilter = query.station?.trim();
  const searchNorm = query.search ? normalizeSearchTerm(query.search) : '';
  const filteredRows = rows.filter((row) => {
    if (stationFilter && stationFilter !== 'ALL' && row.station !== stationFilter) return false;
    if (query.categoryId !== undefined && row.categoryId !== query.categoryId) return false;
    if (searchNorm && !normalizeSearchTerm(row.name).includes(searchNorm)) return false;
    return true;
  });

  let totalQuantity = 0;
  let totalGrossDec = new Prisma.Decimal(0);
  const matchingProductIds: number[] = [];
  for (const row of filteredRows) {
    totalQuantity += Number(row.qty);
    totalGrossDec = totalGrossDec.add(new Prisma.Decimal(row.grossRevenue || '0'));
    matchingProductIds.push(row.productId);
  }
  const totalGrossRevenue = roundMoney(totalGrossDec.toNumber());

  let totalOrders = 0;
  if (matchingProductIds.length > 0) {
    const distinctRows = await prisma.$queryRaw<Array<{ totalOrders: number }>>`
      SELECT COUNT(DISTINCT oi.order_id)::int AS "totalOrders"
      FROM order_items oi
      JOIN orders o ON o.id = oi.order_id
      WHERE o.status = 'PAID'
        AND o.paid_at >= ${period.startUtc}
        AND o.paid_at < ${period.endUtc}
        AND oi.kitchen_status <> 'CANCELLED'
        AND oi.product_id IN (${Prisma.join(matchingProductIds)})
    `;
    totalOrders = Number(distinctRows[0]?.totalOrders ?? 0);
  }

  const sortedItems = filteredRows
    .map((row) => {
      const qty = Number(row.qty);
      const grossRevenue = roundMoney(new Prisma.Decimal(row.grossRevenue || '0').toNumber());
      const avgPrice = qty > 0 ? roundMoney(grossRevenue / qty) : 0;
      const sharePercent =
        !blindMode && totalGrossRevenue > 0
          ? Number(((grossRevenue / totalGrossRevenue) * 100).toFixed(1))
          : 0;
      return {
        row: {
          productId: row.productId,
          name: row.name,
          categoryId: row.categoryId,
          categoryName: row.categoryName,
          station: row.station as ProductStation,
          qty,
          orderCount: Number(row.orderCount),
          revenue: blindMode ? 0 : grossRevenue,
          avgUnitPrice: blindMode ? 0 : avgPrice,
          sharePercent,
        },
        sortRevenue: grossRevenue,
      };
    })
    .sort(
      (a, b) =>
        b.sortRevenue - a.sortRevenue ||
        b.row.qty - a.row.qty ||
        a.row.name.localeCompare(b.row.name, 'vi'),
    )
    .map((entry) => entry.row);

  return DashboardDailyItemSalesResponseSchema.parse({
    meta: {
      preset: period.preset,
      fromDate: period.fromDate,
      toDate: period.toDate,
      generatedAt: now.toISOString(),
      blindMode,
      canViewProfit: scope.canViewProfit,
      canViewSales: true,
    },
    summary: {
      totalProductsSold: sortedItems.length,
      totalQuantity,
      totalRevenue: blindMode ? 0 : totalGrossRevenue,
      totalOrders,
    },
    categories: [...categoryMap.entries()]
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name, 'vi')),
    stations: [...stationSet].sort(),
    items: sortedItems,
  });
}

export interface OverviewSqlBundle {
  orderRollups: SqlOrderRollupRow[];
  seriesRows: SqlSeriesBucketRow[];
  productStats: SqlProductStatRow[];
  modifierStats: SqlModifierStatRow[];
  riskOrders: RiskOrderRow[];
  recentOrders: PaidOrderRow[];
}

export async function loadOverviewSqlBundle(
  prisma: PrismaService,
  period: ResolvedPeriod,
  canSeeSales: boolean,
  canSeePayments: boolean,
  needRevenueSeries: boolean,
  needRiskOrders: boolean,
  needRecentInvoices: boolean,
): Promise<OverviewSqlBundle> {
  if (!canSeeSales) {
    return {
      orderRollups: [],
      seriesRows: [],
      productStats: [],
      modifierStats: [],
      riskOrders: [],
      recentOrders: [],
    };
  }

  const isSingleDay = period.fromDate === period.toDate;
  const orderSelect = {
    id: true,
    orderCode: true,
    orderType: true,
    orderSource: true,
    tableId: true,
    takeawayNumber: true,
    takeawayLabelFormat: true,
    paymentMethod: true,
    paymentAccountId: true,
    cashAmount: true,
    transferAmount: true,
    subtotalAmount: true,
    discountAmount: true,
    discountId: true,
    discountSnapshot: true,
    totalAmount: true,
    tableTransferLogs: true,
    paidAt: true,
    table: { select: { name: true } },
    paymentAccount: { select: { id: true, label: true, bankCode: true } },
  } as const;

  const [orderRollups, seriesRows, productStats, modifierStats, riskOrders, recentOrders] =
    await Promise.all([
      canSeePayments
        ? prisma.$queryRaw<SqlOrderRollupRow[]>`
            SELECT
              o.order_type AS "orderType",
              o.order_source AS "orderSource",
              o.payment_method AS "paymentMethod",
              o.payment_account_id AS "paymentAccountId",
              pa.label AS "accountLabel",
              pa.bank_code AS "accountBankCode",
              COUNT(*)::int AS "orderCount",
              COUNT(*) FILTER (
                WHERE (o.payment_method = 'TRANSFER' AND o.total_amount > 0)
                   OR (o.payment_method = 'SPLIT' AND o.transfer_amount > 0)
              )::int AS "transferAccountOrderCount",
              COALESCE(SUM(o.total_amount), 0)::text AS "netPaidSum",
              COALESCE(SUM(o.subtotal_amount), 0)::text AS "subtotalSum",
              COALESCE(SUM(o.discount_amount), 0)::text AS "discountSum",
              COALESCE(SUM(CASE WHEN o.payment_method = 'CASH' THEN o.total_amount ELSE 0 END), 0)::text AS "cashOnlySum",
              COALESCE(SUM(CASE WHEN o.payment_method = 'SPLIT' THEN o.cash_amount ELSE 0 END), 0)::text AS "splitCashSum",
              COALESCE(SUM(CASE WHEN o.payment_method = 'TRANSFER' THEN o.total_amount ELSE 0 END), 0)::text AS "transferOnlySum",
              COALESCE(SUM(CASE WHEN o.payment_method = 'SPLIT' THEN o.transfer_amount ELSE 0 END), 0)::text AS "splitTransferSum"
            FROM orders o
            LEFT JOIN payment_accounts pa ON pa.id = o.payment_account_id
            WHERE o.status = 'PAID'
              AND o.paid_at >= ${period.startUtc}
              AND o.paid_at < ${period.endUtc}
            GROUP BY o.order_type, o.order_source, o.payment_method, o.payment_account_id, pa.label, pa.bank_code
          `
        : Promise.resolve([]),
      needRevenueSeries
        ? isSingleDay
          ? prisma.$queryRaw<SqlSeriesBucketRow[]>`
              SELECT
                NULL::text AS "bucketDate",
                EXTRACT(HOUR FROM (o.paid_at AT TIME ZONE 'Asia/Ho_Chi_Minh'))::int AS "vnHour",
                COALESCE(SUM(CASE WHEN o.payment_method = 'CASH' THEN o.total_amount WHEN o.payment_method = 'SPLIT' THEN o.cash_amount ELSE 0 END), 0)::text AS "cashSales",
                COALESCE(SUM(CASE WHEN o.payment_method = 'TRANSFER' THEN o.total_amount WHEN o.payment_method = 'SPLIT' THEN o.transfer_amount ELSE 0 END), 0)::text AS "transferSales",
                COALESCE(SUM(CASE WHEN o.order_type <> 'TAKEAWAY' THEN o.total_amount ELSE 0 END), 0)::text AS "dineInSales",
                COALESCE(SUM(CASE WHEN o.order_type = 'TAKEAWAY' THEN o.total_amount ELSE 0 END), 0)::text AS "takeawaySales",
                COALESCE(SUM(o.total_amount), 0)::text AS "totalSales",
                COUNT(*)::int AS "orderCount",
                COALESCE(SUM(CASE WHEN EXTRACT(HOUR FROM (o.paid_at AT TIME ZONE 'Asia/Ho_Chi_Minh')) >= 14 AND EXTRACT(HOUR FROM (o.paid_at AT TIME ZONE 'Asia/Ho_Chi_Minh')) < 17 THEN o.total_amount ELSE 0 END), 0)::text AS "happyHourAmount",
                COUNT(*) FILTER (WHERE EXTRACT(HOUR FROM (o.paid_at AT TIME ZONE 'Asia/Ho_Chi_Minh')) >= 14 AND EXTRACT(HOUR FROM (o.paid_at AT TIME ZONE 'Asia/Ho_Chi_Minh')) < 17)::int AS "happyHourOrderCount"
              FROM orders o
              WHERE o.status = 'PAID'
                AND o.paid_at >= ${period.startUtc}
                AND o.paid_at < ${period.endUtc}
                AND o.paid_at IS NOT NULL
              GROUP BY 2
            `
          : prisma.$queryRaw<SqlSeriesBucketRow[]>`
              SELECT
                TO_CHAR((o.paid_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date, 'YYYY-MM-DD') AS "bucketDate",
                NULL::int AS "vnHour",
                COALESCE(SUM(CASE WHEN o.payment_method = 'CASH' THEN o.total_amount WHEN o.payment_method = 'SPLIT' THEN o.cash_amount ELSE 0 END), 0)::text AS "cashSales",
                COALESCE(SUM(CASE WHEN o.payment_method = 'TRANSFER' THEN o.total_amount WHEN o.payment_method = 'SPLIT' THEN o.transfer_amount ELSE 0 END), 0)::text AS "transferSales",
                COALESCE(SUM(CASE WHEN o.order_type <> 'TAKEAWAY' THEN o.total_amount ELSE 0 END), 0)::text AS "dineInSales",
                COALESCE(SUM(CASE WHEN o.order_type = 'TAKEAWAY' THEN o.total_amount ELSE 0 END), 0)::text AS "takeawaySales",
                COALESCE(SUM(o.total_amount), 0)::text AS "totalSales",
                COUNT(*)::int AS "orderCount",
                COALESCE(SUM(CASE WHEN EXTRACT(HOUR FROM (o.paid_at AT TIME ZONE 'Asia/Ho_Chi_Minh')) >= 14 AND EXTRACT(HOUR FROM (o.paid_at AT TIME ZONE 'Asia/Ho_Chi_Minh')) < 17 THEN o.total_amount ELSE 0 END), 0)::text AS "happyHourAmount",
                COUNT(*) FILTER (WHERE EXTRACT(HOUR FROM (o.paid_at AT TIME ZONE 'Asia/Ho_Chi_Minh')) >= 14 AND EXTRACT(HOUR FROM (o.paid_at AT TIME ZONE 'Asia/Ho_Chi_Minh')) < 17)::int AS "happyHourOrderCount"
              FROM orders o
              WHERE o.status = 'PAID'
                AND o.paid_at >= ${period.startUtc}
                AND o.paid_at < ${period.endUtc}
                AND o.paid_at IS NOT NULL
              GROUP BY 1
            `
        : Promise.resolve([]),
      prisma.$queryRaw<SqlProductStatRow[]>`
        SELECT
          oi.product_id AS "productId",
          p.name AS "name",
          c.name AS "categoryName",
          p.station AS "station",
          COALESCE(SUM(oi.quantity), 0)::int AS "qty",
          COALESCE(SUM(oi.unit_price * oi.quantity), 0)::text AS "grossRevenue",
          COALESCE(SUM(
            (oi.unit_price * oi.quantity) *
            (CASE WHEN o.subtotal_amount > 0 THEN o.total_amount / o.subtotal_amount ELSE 1 END)
          ), 0)::text AS "netRevenue"
        FROM order_items oi
        JOIN orders o ON o.id = oi.order_id
        JOIN products p ON p.id = oi.product_id
        LEFT JOIN master_data c ON c.id = p.category_id
        WHERE o.status = 'PAID'
          AND o.paid_at >= ${period.startUtc}
          AND o.paid_at < ${period.endUtc}
          AND oi.kitchen_status <> 'CANCELLED'
        GROUP BY oi.product_id, p.name, c.name, p.station
      `,
      prisma.$queryRaw<SqlModifierStatRow[]>`
        SELECT
          btrim(m->>'name') AS "modName",
          COALESCE(m->>'extraPrice', '0') AS "extraPrice",
          CASE WHEN jsonb_typeof(m->'quantity') = 'number' THEN (m->'quantity')::text ELSE NULL END AS "modQty",
          COALESCE(SUM(oi.quantity), 0)::int AS "itemQtySum"
        FROM order_items oi
        JOIN orders o ON o.id = oi.order_id
        CROSS JOIN LATERAL jsonb_array_elements(
          CASE WHEN jsonb_typeof(oi.modifiers_snapshot) = 'array' THEN oi.modifiers_snapshot ELSE '[]'::jsonb END
        ) AS m
        WHERE o.status = 'PAID'
          AND o.paid_at >= ${period.startUtc}
          AND o.paid_at < ${period.endUtc}
          AND oi.kitchen_status <> 'CANCELLED'
          AND jsonb_typeof(m) = 'object'
          AND btrim(COALESCE(m->>'name', '')) <> ''
        GROUP BY 1, 2, 3
      `,
      needRiskOrders
        ? prisma.$queryRaw<SqlRiskOrderRow[]>`
            SELECT
              o.discount_amount::text AS "discountAmount",
              o.discount_snapshot AS "discountSnapshot",
              o.table_transfer_logs AS "tableTransferLogs"
            FROM orders o
            WHERE o.status = 'PAID'
              AND o.paid_at >= ${period.startUtc}
              AND o.paid_at < ${period.endUtc}
              AND (
                o.discount_amount > 0
                OR (
                  jsonb_typeof(o.table_transfer_logs) = 'array'
                  AND jsonb_array_length(o.table_transfer_logs) > 0
                )
              )
          `.then((rows): RiskOrderRow[] =>
            rows.map((row) => ({
              discountAmount: new Prisma.Decimal(row.discountAmount || '0'),
              discountSnapshot: row.discountSnapshot,
              tableTransferLogs: row.tableTransferLogs ?? [],
            })),
          )
        : Promise.resolve([]),
      needRecentInvoices && typeof prisma.order?.findMany === 'function'
        ? prisma.order.findMany({
            where: { status: 'PAID', paidAt: { gte: period.startUtc, lt: period.endUtc } },
            orderBy: [{ paidAt: 'desc' }, { id: 'desc' }],
            take: 6,
            select: orderSelect,
          })
        : Promise.resolve([]),
    ]);

  return {
    orderRollups,
    seriesRows,
    productStats,
    modifierStats,
    riskOrders,
    recentOrders: recentOrders as unknown as PaidOrderRow[],
  };
}

export function buildPaymentAggregatesFromRollups(
  rollups: SqlOrderRollupRow[],
  previousNetPaidAmount: number,
) {
  let netPaidAmount = 0;
  let subtotalAmount = 0;
  let discountAmount = 0;
  let paidOrderCount = 0;
  let dineInCount = 0;
  let takeawayCount = 0;
  let qrSourceCount = 0;
  let posSourceCount = 0;
  let cashOnlySales = 0;
  let splitCashSales = 0;
  let transferOnlySales = 0;
  let splitTransferSales = 0;
  let transferOrderCount = 0;
  let splitOrderCount = 0;

  const accountMap = new Map<
    string,
    { accountId: number | null; label: string; bankCode: string | null; amount: number; orderCount: number }
  >();
  const methods: PaymentMethod[] = ['CASH', 'TRANSFER', 'SPLIT'];
  const breakdownMap = new Map<
    PaymentMethod,
    { orderCount: number; totalAmount: number; cashPortion: number; transferPortion: number }
  >(methods.map((m) => [m, { orderCount: 0, totalAmount: 0, cashPortion: 0, transferPortion: 0 }]));

  for (const row of rollups) {
    const cnt = Number(row.orderCount);
    const rowNet = Number(row.netPaidSum || 0);
    const rowSub = Number(row.subtotalSum || 0);
    const rowDisc = Number(row.discountSum || 0);
    const rowCashOnly = Number(row.cashOnlySum || 0);
    const rowSplitCash = Number(row.splitCashSum || 0);
    const rowTransferOnly = Number(row.transferOnlySum || 0);
    const rowSplitTransfer = Number(row.splitTransferSum || 0);

    paidOrderCount += cnt;
    netPaidAmount += rowNet;
    subtotalAmount += rowSub;
    discountAmount += rowDisc;
    if (row.orderType === 'TAKEAWAY') takeawayCount += cnt;
    else dineInCount += cnt;
    if (row.orderSource === 'QR_CODE') qrSourceCount += cnt;
    else posSourceCount += cnt;

    cashOnlySales += rowCashOnly;
    splitCashSales += rowSplitCash;
    transferOnlySales += rowTransferOnly;
    splitTransferSales += rowSplitTransfer;

    const method = row.paymentMethod as PaymentMethod | null;
    if (method === 'TRANSFER') transferOrderCount += cnt;
    else if (method === 'SPLIT') splitOrderCount += cnt;

    const transferPortion = method === 'TRANSFER' ? rowNet : method === 'SPLIT' ? rowSplitTransfer : 0;
    if (transferPortion > 0) {
      const positiveAccountOrders = Number(row.transferAccountOrderCount ?? cnt);
      if (positiveAccountOrders > 0) {
        const key = row.paymentAccountId ? `acc_${row.paymentAccountId}` : 'unassigned';
        const prev = accountMap.get(key) ?? {
          accountId: row.paymentAccountId,
          label: row.accountLabel ?? 'Chuyển khoản khác',
          bankCode: row.accountBankCode ?? null,
          amount: 0,
          orderCount: 0,
        };
        prev.amount = roundMoney(prev.amount + transferPortion);
        prev.orderCount += positiveAccountOrders;
        accountMap.set(key, prev);
      }
    }

    if (method && breakdownMap.has(method)) {
      const entry = breakdownMap.get(method)!;
      entry.orderCount += cnt;
      entry.totalAmount = roundMoney(entry.totalAmount + rowNet);
      if (method === 'CASH') entry.cashPortion = roundMoney(entry.cashPortion + rowNet);
      else if (method === 'TRANSFER') entry.transferPortion = roundMoney(entry.transferPortion + rowNet);
      else {
        entry.cashPortion = roundMoney(entry.cashPortion + rowSplitCash);
        entry.transferPortion = roundMoney(entry.transferPortion + rowSplitTransfer);
      }
    }
  }

  netPaidAmount = roundMoney(netPaidAmount);
  subtotalAmount = roundMoney(subtotalAmount);
  discountAmount = roundMoney(discountAmount);
  cashOnlySales = roundMoney(cashOnlySales);
  splitCashSales = roundMoney(splitCashSales);
  transferOnlySales = roundMoney(transferOnlySales);
  splitTransferSales = roundMoney(splitTransferSales);

  const averageOrderValue = paidOrderCount > 0 ? Math.round(netPaidAmount / paidOrderCount) : 0;
  const growthPercent =
    previousNetPaidAmount > 0
      ? Number((((netPaidAmount - previousNetPaidAmount) / previousNetPaidAmount) * 100).toFixed(1))
      : null;

  const totalCashSales = roundMoney(cashOnlySales + splitCashSales);
  const totalTransferSales = roundMoney(transferOnlySales + splitTransferSales);

  return {
    revenueKpi: {
      netPaidAmount,
      subtotalAmount,
      discountAmount,
      paidOrderCount,
      dineInCount,
      takeawayCount,
      qrSourceCount,
      posSourceCount,
      averageOrderValue,
      previousNetPaidAmount: roundMoney(previousNetPaidAmount),
      growthPercent,
    },
    cashSalesSummary: { totalCashSales, cashOnlySales, splitCashSales },
    transferKpi: {
      totalTransferSales,
      transferOnlySales,
      splitTransferSales,
      transferOrderCount,
      splitOrderCount,
      sharePercent: netPaidAmount > 0 ? Number(((totalTransferSales / netPaidAmount) * 100).toFixed(1)) : 0,
      byAccount: [...accountMap.values()].sort((a, b) => b.amount - a.amount),
    },
    paymentBreakdown: methods.map((method) => {
      const entry = breakdownMap.get(method)!;
      return {
        method,
        orderCount: entry.orderCount,
        totalAmount: entry.totalAmount,
        cashPortion: entry.cashPortion,
        transferPortion: entry.transferPortion,
        sharePercent: netPaidAmount > 0 ? Number(((entry.totalAmount / netPaidAmount) * 100).toFixed(1)) : 0,
      };
    }),
  };
}

export async function buildCashDrawerKpiFromSummary(
  prisma: PrismaService,
  period: ResolvedPeriod,
  openingBudget: number,
  cashSalesSummary: { totalCashSales: number; cashOnlySales: number; splitCashSales: number },
  latestSettlement: LatestSettlementRow | null,
  blindMode: boolean,
) {
  const settlementSummary = latestSettlement
    ? {
        id: latestSettlement.id,
        settlementDate: businessDateString(latestSettlement.settlementDate),
        shiftName: latestSettlement.shiftName,
        status: latestSettlement.status as SettlementStatus,
        discrepancyAmount: latestSettlement.discrepancyAmount.toNumber(),
        actualCountedCash: latestSettlement.actualCountedCash.toNumber(),
      }
    : null;

  if (blindMode) {
    return {
      blindMode: true,
      openingBudget,
      totalCashSales: null,
      cashOnlySales: null,
      splitCashSales: null,
      totalCashImports: null,
      expectedCashInDrawer: null,
      estimatedHandOver: null,
      latestSettlement: settlementSummary,
    };
  }

  let totalCashImports = 0;
  if (typeof prisma.inventoryImport?.aggregate === 'function') {
    const cashImportAgg = await prisma.inventoryImport.aggregate({
      where: {
        paymentSource: 'CASH_DRAWER',
        isDeleted: false,
        createdAt: { gte: period.startUtc, lt: period.endUtc },
      },
      _sum: { totalCost: true },
    });
    totalCashImports = roundMoney(cashImportAgg._sum.totalCost?.toNumber() ?? 0);
  }

  const expectedCashInDrawer = roundMoney(openingBudget + cashSalesSummary.totalCashSales - totalCashImports);
  const estimatedHandOver = expectedCashInDrawer > openingBudget
    ? roundMoney(expectedCashInDrawer - openingBudget)
    : 0;

  return {
    blindMode: false,
    openingBudget,
    totalCashSales: cashSalesSummary.totalCashSales,
    cashOnlySales: cashSalesSummary.cashOnlySales,
    splitCashSales: cashSalesSummary.splitCashSales,
    totalCashImports,
    expectedCashInDrawer,
    estimatedHandOver,
    latestSettlement: settlementSummary,
  };
}

export function buildRevenueSeriesFromSql(period: ResolvedPeriod, rows: SqlSeriesBucketRow[]) {
  const isSingleDay = period.fromDate === period.toDate;
  const bucketMap = new Map<string, {
    key: string;
    label: string;
    cashSales: number;
    transferSales: number;
    dineInSales: number;
    takeawaySales: number;
    totalSales: number;
    orderCount: number;
  }>();

  if (isSingleDay) {
    for (const slot of HOUR_SLOTS) {
      bucketMap.set(slot.key, {
        key: slot.key,
        label: slot.label,
        cashSales: 0,
        transferSales: 0,
        dineInSales: 0,
        takeawaySales: 0,
        totalSales: 0,
        orderCount: 0,
      });
    }
  } else {
    let cursor = period.fromDate;
    while (cursor <= period.toDate) {
      const [, mm, dd] = cursor.split('-');
      bucketMap.set(cursor, {
        key: cursor,
        label: `${dd}/${mm}`,
        cashSales: 0,
        transferSales: 0,
        dineInSales: 0,
        takeawaySales: 0,
        totalSales: 0,
        orderCount: 0,
      });
      cursor = addDaysIso(cursor, 1);
    }
  }

  let happyHourAmount = 0;
  let happyHourOrderCount = 0;

  for (const row of rows) {
    let key: string | null = row.bucketDate;
    if (isSingleDay && row.vnHour !== null) {
      const slot =
        HOUR_SLOTS.find((s) => row.vnHour! >= s.startHour && row.vnHour! < s.endHour) ??
        HOUR_SLOTS[HOUR_SLOTS.length - 1]!;
      key = slot.key;
    }
    const bucket = key ? bucketMap.get(key) : undefined;
    if (bucket) {
      bucket.cashSales = roundMoney(bucket.cashSales + Number(row.cashSales || 0));
      bucket.transferSales = roundMoney(bucket.transferSales + Number(row.transferSales || 0));
      bucket.dineInSales = roundMoney(bucket.dineInSales + Number(row.dineInSales || 0));
      bucket.takeawaySales = roundMoney(bucket.takeawaySales + Number(row.takeawaySales || 0));
      bucket.totalSales = roundMoney(bucket.totalSales + Number(row.totalSales || 0));
      bucket.orderCount += Number(row.orderCount);
    }
    happyHourAmount = roundMoney(happyHourAmount + Number(row.happyHourAmount || 0));
    happyHourOrderCount += Number(row.happyHourOrderCount);
  }

  const buckets = isSingleDay
    ? [...bucketMap.values()].filter((b) => b.key !== '00-08' || b.orderCount > 0)
    : [...bucketMap.values()];

  let peakBucket = buckets[0] ?? null;
  for (const b of buckets) {
    if (!peakBucket || b.totalSales > peakBucket.totalSales) peakBucket = b;
  }

  return {
    granularity: isSingleDay ? ('hour' as const) : ('day' as const),
    buckets,
    peakBucketLabel: peakBucket && peakBucket.totalSales > 0 ? peakBucket.label : null,
    peakBucketAmount: peakBucket?.totalSales ?? 0,
    peakBucketOrders: peakBucket?.orderCount ?? 0,
    happyHourAmount,
    happyHourOrderCount,
  };
}

export function buildKitchenAndTopFromSql(
  productStats: SqlProductStatRow[],
  modifierStats: SqlModifierStatRow[],
  openNewItems: Array<{ quantity: number; productId: number; product: { station: string } }>,
  comboParts: ComboPartRow[],
  cancelledItems: Array<{ quantity: number; productId: number; product: { station: string } }>,
  blindMode: boolean,
) {
  const stationStats = new Map<
    KitchenStationType,
    { printedQty: number; pendingQty: number; cancelledQty: number; revenue: number }
  >(
    [KitchenStation.BEP_NAU, KitchenStation.BEP_CHIEN, KitchenStation.PHA_CHE].map((st) => [
      st,
      { printedQty: 0, pendingQty: 0, cancelledQty: 0, revenue: 0 },
    ]),
  );

  const spiceMap = new Map<number, number>(Array.from({ length: 8 }, (_, idx) => [idx, 0]));
  const modifierMap = new Map<string, { name: string; qty: number; revenue: number }>();

  for (const row of modifierStats) {
    const itemQtySum = Number(row.itemQtySum);
    const match = /Cấp độ\s*([0-7])/i.exec(row.modName);
    if (match) {
      const lv = Number(match[1]);
      spiceMap.set(lv, (spiceMap.get(lv) ?? 0) + itemQtySum);
    }
    const parsedExtra = Number(row.extraPrice);
    if (Number.isFinite(parsedExtra) && parsedExtra > 0) {
      const rawQty = row.modQty !== null ? Number(row.modQty) : undefined;
      const normalizedModQty = normalizeModifierQuantity(rawQty);
      const prev = modifierMap.get(row.modName) ?? { name: row.modName, qty: 0, revenue: 0 };
      prev.qty += itemQtySum * normalizedModQty;
      prev.revenue = roundMoney(prev.revenue + parsedExtra * normalizedModQty * itemQtySum);
      modifierMap.set(row.modName, prev);
    }
  }

  let comboDecomposedCount = 0;
  let totalGross = 0;

  for (const prod of productStats) {
    const qty = Number(prod.qty);
    const grossRev = Number(prod.grossRevenue || 0);
    const netRev = Number(prod.netRevenue || 0);
    totalGross += grossRev;

    if (prod.station === 'COMBO') {
      const parts = comboParts.filter((p) => p.parentProductId === prod.productId);
      if (parts.length > 0) {
        comboDecomposedCount += qty;
        const totalWeight = parts.reduce(
          (sum, p) => sum + Math.max(1, p.childProduct.price.toNumber()) * p.quantity,
          0,
        );
        for (const part of parts) {
          const st = toPhysicalStation(part.childProduct.station);
          const bucket = stationStats.get(st)!;
          bucket.printedQty += qty * part.quantity;
          const partWeight = Math.max(1, part.childProduct.price.toNumber()) * part.quantity;
          bucket.revenue += netRev * (partWeight / totalWeight);
        }
        continue;
      }
    }

    const st = toPhysicalStation(prod.station);
    const bucket = stationStats.get(st)!;
    bucket.printedQty += qty;
    bucket.revenue += netRev;
  }

  const addDecomposedQty = (
    items: Array<{ quantity: number; productId: number; product: { station: string } }>,
    field: 'pendingQty' | 'cancelledQty',
  ) => {
    for (const entry of items) {
      if (entry.product.station === 'COMBO') {
        const parts = comboParts.filter((p) => p.parentProductId === entry.productId);
        if (parts.length > 0) {
          for (const part of parts) {
            const st = toPhysicalStation(part.childProduct.station);
            stationStats.get(st)![field] += entry.quantity * part.quantity;
          }
          continue;
        }
      }
      const st = toPhysicalStation(entry.product.station);
      stationStats.get(st)![field] += entry.quantity;
    }
  };

  addDecomposedQty(openNewItems, 'pendingQty');
  addDecomposedQty(cancelledItems, 'cancelledQty');

  const totalStationRev = [...stationStats.values()].reduce((sum, s) => sum + s.revenue, 0);
  const stations = ([KitchenStation.BEP_NAU, KitchenStation.BEP_CHIEN, KitchenStation.PHA_CHE] as KitchenStationType[]).map((st) => {
    const entry = stationStats.get(st)!;
    const rev = roundMoney(entry.revenue);
    return {
      station: st,
      label: STATION_META[st].label,
      printedQty: entry.printedQty,
      pendingQty: entry.pendingQty,
      cancelledQty: entry.cancelledQty,
      revenue: blindMode ? 0 : rev,
      sharePercent: totalStationRev > 0 ? Number(((entry.revenue / totalStationRev) * 100).toFixed(1)) : 0,
    };
  });

  const spiceLevels = Array.from({ length: 8 }, (_, level) => ({
    level,
    label: `Cấp ${level}`,
    count: spiceMap.get(level) ?? 0,
  }));

  const topItems = productStats
    .map((p) => ({
      productId: p.productId,
      name: p.name,
      categoryName: p.categoryName,
      station: p.station as ProductStation,
      qty: Number(p.qty),
      revenue: roundMoney(Number(p.grossRevenue || 0)),
    }))
    .sort((a, b) => b.revenue - a.revenue || b.qty - a.qty)
    .slice(0, 15)
    .map((item) => ({
      ...item,
      revenue: blindMode ? 0 : item.revenue,
      sharePercent: totalGross > 0 ? Number(((item.revenue / totalGross) * 100).toFixed(1)) : 0,
    }));

  const topModifiers = [...modifierMap.values()]
    .sort((a, b) => b.qty - a.qty || b.revenue - a.revenue)
    .slice(0, 6)
    .map((mod) => ({
      ...mod,
      revenue: blindMode ? 0 : mod.revenue,
    }));

  return {
    kitchenStations: { comboDecomposedCount, stations, spiceLevels },
    topProducts: { items: topItems, topModifiers },
  };
}
