import { Controller, Get, Header, Inject, Query, Req } from '@nestjs/common';
import {
  CashflowSettlementFilterQuerySchema,
  DashboardItemSalesQuerySchema,
  DashboardQuerySchema,
  PayrollQuerySchema,
  ScheduleWeekQuerySchema,
  defaultUserPermissions,
  type AuthPrincipal,
  type CashflowSettlementFilterQuery,
  type DashboardItemSalesQuery,
  type DashboardOverviewResponse,
  type DashboardQuery,
  type PayrollQuery,
  type ScheduleWeekQuery,
} from '@fnb/shared';
import type { Request } from 'express';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ZodValidationPipe } from '../pipes/zod-validation.pipe';
import { businessDateString, businessDayRange } from '../utils/business-date.util';
import { CashflowService } from '../../modules/cashflow/cashflow.service';
import { DashboardService } from '../../modules/dashboard/dashboard.service';
import { PayrollService } from '../../modules/hr-schedule/payroll.service';
import { SchedulesService } from '../../modules/hr-schedule/schedules.service';
import { requireBusinessReport } from './internal-biz-access';

const reportViewer: Pick<AuthPrincipal, 'isSuperAdmin' | 'permissions'> = {
  isSuperAdmin: false,
  permissions: {
    ...defaultUserPermissions,
    dashboard: { ...defaultUserPermissions.dashboard, view: true, viewProfit: true },
    pos: { ...defaultUserPermissions.pos, view: true },
    invoices: { ...defaultUserPermissions.invoices, view: true },
  },
};

const alertViewer: typeof reportViewer = {
  isSuperAdmin: false,
  permissions: {
    ...defaultUserPermissions,
    invoices: { ...defaultUserPermissions.invoices, view: true },
    paymentQr: { ...defaultUserPermissions.paymentQr, view: true },
  },
};

function paymentAccountSummaries(accounts: DashboardOverviewResponse['paymentQrAccounts']) {
  return accounts.map(({ id, label, bankCode, accountNo, isActive, status, dailyLimit, monthlyLimit, usedDay, usedMonth }) => ({
    id, label, bankCode, accountNo: `••••${accountNo.slice(-4)}`, isActive, status, dailyLimit, monthlyLimit, usedDay, usedMonth,
  }));
}

@Controller('internal/biz')
export class InternalBizController {
  constructor(
    @Inject(DashboardService) private readonly dashboardService: DashboardService,
    @Inject(CashflowService) private readonly cashflowService: CashflowService,
    @Inject(PayrollService) private readonly payrollService: PayrollService,
    @Inject(SchedulesService) private readonly schedulesService: SchedulesService,
    @Inject(PrismaService) private readonly prisma: PrismaService,
  ) {}

  @Get('overview')
  @Header('Cache-Control', 'no-store')
  async getOverview(
    @Req() request: Request,
    @Query(new ZodValidationPipe(DashboardQuerySchema)) query: DashboardQuery,
  ) {
    const client = requireBusinessReport(request, 'overview');
    const { alerts, kpis, revenueSeries, topProducts, discountsAndRisk, paymentQrAccounts, liveTables,
      paymentBreakdown, kitchenStations, recentInventoryImports } =
      await this.dashboardService.getOverview(query, client === 'alert' ? alertViewer : reportViewer);

    if (client === 'alert') {
      const pendingPaymentEdits = await this.filterSystemAccountPendingEdits(alerts.pendingPaymentEdits);
      return {
        alerts: { pendingPaymentEdits },
        paymentQrAccounts: paymentAccountSummaries(paymentQrAccounts),
      };
    }
    if (client === 'daily') {
      const { revenue, cashDrawer, transfer, inventory, openOrders } = kpis;
      return { kpis: { revenue, cashDrawer, transfer, inventory, openOrders }, topProducts, discountsAndRisk };
    }
    if (client === 'weekly') {
      const { revenue, inventory } = kpis;
      return { kpis: { revenue, inventory }, revenueSeries, topProducts, discountsAndRisk };
    }
    return {
      kpis, revenueSeries, topProducts, discountsAndRisk, paymentBreakdown, kitchenStations, recentInventoryImports,
      paymentQrAccounts: paymentAccountSummaries(paymentQrAccounts),
      alerts: {
        pendingQrTables: alerts.pendingQrTables.map(({ orderId }) => ({ orderId })),
        pendingPaymentEdits: alerts.pendingPaymentEdits.map(({ orderId }) => ({ orderId })),
        nearLimitQrAccounts: alerts.nearLimitQrAccounts.map(({ id }) => ({ id })),
      },
      liveTables: liveTables && {
        tables: liveTables.tables.map(({ id, name, status, activeOrder }) => ({
          id, name, status, activeOrder: activeOrder && { orderCode: activeOrder.orderCode, totalAmount: activeOrder.totalAmount },
        })),
        takeaways: liveTables.takeaways.map(({ orderCode, tableLabel, totalAmount }) => ({ orderCode, tableLabel, totalAmount })),
      },
    };
  }

  @Get('daily-items')
  @Header('Cache-Control', 'no-store')
  getDailyItems(
    @Req() request: Request,
    @Query(new ZodValidationPipe(DashboardItemSalesQuerySchema)) query: DashboardItemSalesQuery,
  ) {
    requireBusinessReport(request, 'daily-items');
    return this.dashboardService.getDailyItemSales(query, reportViewer);
  }

  @Get('payroll')
  @Header('Cache-Control', 'no-store')
  async getPayroll(
    @Req() request: Request,
    @Query(new ZodValidationPipe(PayrollQuerySchema)) query: PayrollQuery,
  ) {
    requireBusinessReport(request, 'payroll');
    const { fromDate, toDate, summary, items } = await this.payrollService.getPayrollSummary(query);
    return {
      fromDate, toDate, summary,
      items: items.map(({ employeeId, shortName, fullShiftDays, customHours, totalSalary, totalAdvances, netSalary }) => ({
        employeeId, shortName, fullShiftDays, customHours, totalSalary, totalAdvances, netSalary,
      })),
    };
  }

  @Get('schedule')
  @Header('Cache-Control', 'no-store')
  async getSchedule(
    @Req() request: Request,
    @Query(new ZodValidationPipe(ScheduleWeekQuerySchema)) query: ScheduleWeekQuery,
  ) {
    requireBusinessReport(request, 'schedule');
    const { weekStartDate, cells } = await this.schedulesService.getScheduleWeek(query.weekStartDate);
    return {
      weekStartDate,
      cells: cells.map(({ dayOfWeek, timeSlot, employees }) => ({
        dayOfWeek, timeSlot, employees: employees.map(({ id, shortName, fullName }) => ({ id, shortName, fullName })),
      })),
    };
  }

  @Get('cashflow/preview')
  @Header('Cache-Control', 'no-store')
  getCashflowPreview(@Req() request: Request) {
    requireBusinessReport(request, 'cashflow/preview');
    return this.cashflowService.previewForBusinessReport(new Date());
  }

  @Get('cashflow/settlements')
  @Header('Cache-Control', 'no-store')
  async getCashflowSettlements(
    @Req() request: Request,
    @Query(new ZodValidationPipe(CashflowSettlementFilterQuerySchema)) query: CashflowSettlementFilterQuery,
  ) {
    const client = requireBusinessReport(request, 'cashflow/settlements');
    const { page, limit, total, items } = await this.cashflowService.listSettlements(query);
    return {
      page, limit, total,
      items: items.map(({ settlementDate, shiftName, status, actualCountedCash, discrepancyAmount, closedByName }) => ({
        settlementDate, shiftName, status, actualCountedCash, discrepancyAmount,
        ...(client === 'bot' ? { closedByName } : {}),
      })),
    };
  }

  @Get('void-alerts')
  @Header('Cache-Control', 'no-store')
  async getVoidAlerts(@Req() request: Request) {
    requireBusinessReport(request, 'void-alerts');
    const { start, end } = businessDayRange(businessDateString(new Date()));
    const items = await this.prisma.$queryRaw<{
      id: number;
      order_code: string;
      est_amount: Prisma.Decimal;
      void_reason: string;
      actor_name: string;
    }[]>`
      SELECT o.id, o.order_code,
        GREATEST(o.total_amount, COALESCE((
          SELECT SUM(oi.unit_price * oi.quantity) FROM order_items oi WHERE oi.order_id = o.id
        ), 0)) AS est_amount,
        COALESCE(o.void_reason, 'Không rõ lý do') AS void_reason,
        COALESCE(e.short_name, u.username, 'Hệ thống') AS actor_name
      FROM orders o
      LEFT JOIN users u ON u.id = o.cashier_id
      LEFT JOIN employees e ON e.id = u.employee_id
      WHERE o.status = 'VOIDED'
        AND o.voided_by_system = FALSE
        AND COALESCE(u.is_system_account, FALSE) = FALSE
        AND o.created_at >= ${start} AND o.created_at < ${end}
      ORDER BY o.id DESC
      LIMIT 20
    `;
    return { items };
  }

  private async filterSystemAccountPendingEdits(
    edits: DashboardOverviewResponse['alerts']['pendingPaymentEdits'],
  ): Promise<DashboardOverviewResponse['alerts']['pendingPaymentEdits']> {
    if (edits.length === 0 || typeof this.prisma.user?.findFirst !== 'function' || typeof this.prisma.order?.findMany !== 'function') {
      return edits;
    }
    const systemUser = await this.prisma.user.findFirst({
      where: { isSystemAccount: true },
      select: { id: true },
    });
    if (!systemUser) {
      return edits;
    }
    const orderRows = await this.prisma.order.findMany({
      where: { id: { in: edits.map((item) => item.orderId) } },
      select: { id: true, pendingPaymentEdit: true },
    });
    const hiddenOrderIds = new Set<number>();
    for (const row of orderRows) {
      const pending = row.pendingPaymentEdit;
      if (pending && typeof pending === 'object' && !Array.isArray(pending) && (pending as { requestedBy?: unknown }).requestedBy === systemUser.id) {
        hiddenOrderIds.add(row.id);
      }
    }
    return hiddenOrderIds.size > 0 ? edits.filter((item) => !hiddenOrderIds.has(item.orderId)) : edits;
  }
}
