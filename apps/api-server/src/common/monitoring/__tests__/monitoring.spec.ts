import type { ArgumentsHost, CallHandler, ExecutionContext } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ForbiddenException, HttpException, Logger, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { firstValueFrom, of, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GlobalExceptionFilter } from '../../filters/global-exception.filter';
import { LoggingInterceptor } from '../../interceptors/logging.interceptor';
import { InternalBizController } from '../internal-biz.controller';
import { startBusinessReportSocket } from '../internal-biz-socket';
import { InternalMetricsController } from '../internal-metrics.controller';
import { PrismaService } from '../../prisma/prisma.service';
import { CashflowService } from '../../../modules/cashflow/cashflow.service';
import { DashboardService } from '../../../modules/dashboard/dashboard.service';
import { PayrollService } from '../../../modules/hr-schedule/payroll.service';
import { SchedulesService } from '../../../modules/hr-schedule/schedules.service';

class BusinessReportTestModule {}
Module({})(BusinessReportTestModule);
import {
  computeCpuPercentFromSamples,
  escapeTelegramHtml,
  formatVnTimestamp,
  isLoopbackSocketAddress,
  parseProcMeminfoText,
  parseProcStatCpuSample,
  readContainerResourceStats,
  readMonitoringConfig,
  readVpsHostStats,
  registerProcessFatalHandlers,
  sanitizeSingleLine,
  TelegramAlertService,
} from '../telegram-alert.service';

describe('MonitoringModule & TelegramAlertService', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      NODE_ENV: 'production',
      FNB_TELEGRAM_BOT_TOKEN: '123456:TEST-TOKEN',
      FNB_TELEGRAM_CHAT_ID: '-100999888777',
      FNB_ALERT_PROJECT_NAME: 'Ăn Vặt Tran',
      FNB_ALERT_SOURCE_NAME: 'FNB_POS_API',
      FNB_ALERT_SLOW_MS: '3000',
      FNB_ALERT_RAM_DIFF_MB: '64',
      FNB_ALERT_CPU_DIFF_MS: '2000',
      FNB_ALERT_COOLDOWN_MS: '300000',
    };
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('reads env defaults cleanly, sanitizes single-line strings, formats VN timestamp, and detects loopback sockets', () => {
    const defaults = readMonitoringConfig({});
    expect(defaults).toMatchObject({
      botToken: '',
      chatId: '',
      projectName: 'Ăn Vặt Tran',
      sourceName: 'FNB_POS_API',
      envLabel: 'DEVELOPMENT',
      slowMs: 3000,
      ramDiffMb: 64,
      cpuDiffMs: 2000,
      cooldownMs: 300_000,
    });

    const formatted = formatVnTimestamp(new Date('2026-11-28T04:15:09.000Z'));
    expect(formatted).toBe('11:15:09 28/11/2026');

    expect(sanitizeSingleLine('a\r\nb\tc\u0007', 10)).toBe('a b c');
    expect(sanitizeSingleLine('x'.repeat(20), 5)).toBe('xxxx…');
    expect(escapeTelegramHtml('<script>&a>')).toBe('&lt;script&gt;&amp;a&gt;');

    expect(isLoopbackSocketAddress('127.0.0.1')).toBe(true);
    expect(isLoopbackSocketAddress('::1')).toBe(true);
    expect(isLoopbackSocketAddress('::ffff:127.0.0.1')).toBe(true);
    expect(isLoopbackSocketAddress('103.252.136.192')).toBe(false);
    expect(isLoopbackSocketAddress(undefined)).toBe(false);

    const cgStats = readContainerResourceStats((p) => {
      if (p === '/sys/fs/cgroup/memory.current') return 120 * 1024 * 1024;
      if (p === '/sys/fs/cgroup/memory.max') return 1200 * 1024 * 1024;
      return null;
    });
    expect(cgStats).toMatchObject({
      ramLabel: 'Container RAM',
      ramUsedMb: 120,
      ramLimitMb: 1200,
      ramPercent: 10,
    });
    expect(cgStats.cpuCores).toBeGreaterThanOrEqual(1);

    const hostFallbackStats = readContainerResourceStats(() => null);
    expect(hostFallbackStats.ramLabel).toBe('Host RAM');
    expect(hostFallbackStats.ramLimitMb).toBeGreaterThan(0);

    const parsedMem = parseProcMeminfoText('MemTotal:        4010040 kB\nMemFree: 200000 kB\nMemAvailable: 3007530 kB\n');
    expect(parsedMem).toEqual({ ramUsedMb: 979, ramTotalMb: 3916, ramPercent: 25 });
    expect(parseProcMeminfoText('MemFree: 100 kB')).toBeNull();

    const s1 = parseProcStatCpuSample('cpu  1000 0 200 8800 0 0 0 0 0 0');
    const s2 = parseProcStatCpuSample('cpu  1200 0 250 9550 0 0 0 0 0 0');
    expect(computeCpuPercentFromSamples(s1, s2)).toBe(25);
    expect(computeCpuPercentFromSamples(s2, s2)).toBeNull();
    expect(parseProcStatCpuSample('invalid')).toBeNull();

    const vpsSample = readVpsHostStats({
      prevCpuSample: s1,
      readText: (p) =>
        p === '/proc/meminfo'
          ? 'MemTotal: 4010040 kB\nMemAvailable: 3007530 kB\n'
          : 'cpu  1200 0 250 9550 0 0 0 0 0 0',
      statDisk: () => ({ blocks: 3000, bfree: 1800, bavail: 1650, bsize: 10 * 1024 * 1024 }),
    });
    expect(vpsSample.stats).toMatchObject({
      ramUsedMb: 979,
      ramTotalMb: 3916,
      ramPercent: 25,
      cpuPercent: 25,
      diskPercent: 42.1,
    });
  });

  it('no-ops telegram dispatch when missing credentials or NODE_ENV=test unless forced', () => {
    const service = new TelegramAlertService();
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }));
    service.configureForTests({ fetchFn: fetchMock });

    delete process.env.FNB_TELEGRAM_BOT_TOKEN;
    service.recordRequestMetric({
      method: 'POST',
      url: '/api/v1/pos/orders',
      handler: 'PosController.createOrder',
      durationMs: 4500,
      ramDiffMb: 10,
      cpuDiffMs: 10,
      clientIp: '10.0.0.1',
    });
    expect(fetchMock).not.toHaveBeenCalled();

    process.env.FNB_TELEGRAM_BOT_TOKEN = '123456:TEST-TOKEN';
    process.env.NODE_ENV = 'test';
    service.recordRequestMetric({
      method: 'POST',
      url: '/api/v1/pos/orders',
      handler: 'PosController.createOrder',
      durationMs: 4500,
      ramDiffMb: 10,
      cpuDiffMs: 10,
      clientIp: '10.0.0.1',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends formatted performance alerts on Slow/HighRAM/HighCPU, redacts sensitive query tokens, enforces cooldown & LRU cap', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-28T04:20:00.000Z'));

    const sentPayloads: Array<{ chat_id: string; text: string }> = [];
    const service = new TelegramAlertService();
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      sentPayloads.push(JSON.parse(String(init?.body)) as { chat_id: string; text: string });
      return new Response('{"ok":true}', { status: 200 });
    });
    service.configureForTests({ fetchFn: fetchMock, forceEnabled: true });

    // Skips /internal/metrics self-polling completely
    service.recordRequestMetric({
      method: 'GET',
      url: '/internal/metrics?reset=1',
      handler: 'InternalMetricsController.getMetrics',
      durationMs: 5000,
      ramDiffMb: 100,
      cpuDiffMs: 5000,
      clientIp: '127.0.0.1',
    });
    expect(service.getMetricsSnapshot().windowRequests).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();

    // Skips health from request counter when fast, counts normal API requests
    service.recordRequestMetric({
      method: 'GET',
      url: '/api/v1/health',
      handler: 'HealthController.check',
      durationMs: 5,
      ramDiffMb: 0.1,
      cpuDiffMs: 1,
      clientIp: '127.0.0.1',
    });
    service.recordRequestMetric({
      method: 'GET',
      url: '/api/v1/pos/tables',
      handler: 'PosController.listTables',
      durationMs: 12,
      ramDiffMb: 0.2,
      cpuDiffMs: 2,
      clientIp: '14.224.1.1',
    });
    expect(service.getMetricsSnapshot()).toMatchObject({
      windowRequests: 1,
      windowSlowCount: 0,
      window5xxCount: 0,
    });
    expect(fetchMock).not.toHaveBeenCalled();

    // Triggers Slow + High RAM + High CPU and redacts token query param
    service.recordRequestMetric({
      method: 'POST',
      url: '/api/v1/public/menu?token=super-secret-token',
      handler: 'MenuController.getPublicMenu',
      durationMs: 3456.78,
      ramDiffMb: 72.5,
      cpuDiffMs: 2150.25,
      clientIp: '14.224.144.211',
      requestId: 'req-1234',
    });
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sentPayloads[0]?.chat_id).toBe('-100999888777');
    expect(sentPayloads[0]?.text).toContain('🚀 <b>[Ăn Vặt Tran] CẢNH BÁO HIỆU NĂNG</b>');
    expect(sentPayloads[0]?.text).toContain('🐢 Chậm · 💾 RAM tăng · ⚙️ CPU cao');
    expect(sentPayloads[0]?.text).toContain('/api/v1/public/menu?token=[REDACTED]');
    expect(sentPayloads[0]?.text).not.toContain('super-secret-token');
    expect(sentPayloads[0]?.text).toContain('• Thời gian: <b>3456.78ms</b> / 3000ms');
    expect(sentPayloads[0]?.text).toContain('• RAM tăng: <b>72.50MB</b> / 64MB');
    expect(sentPayloads[0]?.text).toContain('• CPU dùng: <b>2150.25ms</b> / 2000ms');
    expect(sentPayloads[0]?.text).toContain('<b>3. Tài nguyên API &amp; Toàn VPS</b>');
    expect(sentPayloads[0]?.text).toContain('• VPS RAM:');
    expect(sentPayloads[0]?.text).toContain('• Request ID: <code>req-1234</code>');

    // Within 5m cooldown -> suppressed instead of spamming Telegram
    service.recordRequestMetric({
      method: 'POST',
      url: '/api/v1/public/menu?token=other',
      handler: 'MenuController.getPublicMenu',
      durationMs: 4000,
      ramDiffMb: 1,
      cpuDiffMs: 10,
      clientIp: '14.224.144.211',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // After cooldown expires -> fires again noting 1 suppressed occurrence
    vi.advanceTimersByTime(300_001);
    service.recordRequestMetric({
      method: 'POST',
      url: '/api/v1/public/menu',
      handler: 'MenuController.getPublicMenu',
      durationMs: 3100,
      ramDiffMb: 1,
      cpuDiffMs: 10,
      clientIp: '14.224.144.211',
    });
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sentPayloads[1]?.text).toContain('+1 lần trong 5 phút qua');

    // Evicts oldest cooldown key cleanly above 500 distinct routes
    for (let i = 0; i < 505; i += 1) {
      service.recordRequestMetric({
        method: 'GET',
        url: `/api/v1/route-${i}`,
        handler: 'TestController.run',
        durationMs: 3500,
        ramDiffMb: 0,
        cpuDiffMs: 0,
        clientIp: '127.0.0.1',
      });
    }
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchMock.mock.calls.length).toBeGreaterThan(500);
  });

  it('reports HTTP 5xx errors immediately, skips 4xx errors, handles Telegram errors gracefully, and resets hourly snapshot', async () => {
    const warnSpy = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const service = new TelegramAlertService();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('bad gateway', { status: 502 }))
      .mockRejectedValueOnce(new Error('ETIMEDOUT'));
    service.configureForTests({ fetchFn: fetchMock, forceEnabled: true });

    // Non-5xx ignored
    service.reportServerError({
      statusCode: 404,
      method: 'GET',
      url: '/api/v1/missing',
      handler: 'AppController.missing',
      errorSummary: 'Not Found',
      clientIp: '1.2.3.4',
    });
    expect(fetchMock).not.toHaveBeenCalled();

    service.reportServerError({
      statusCode: 500,
      method: 'POST',
      url: '/api/v1/pos/checkout',
      handler: 'PosController.checkoutOrder',
      errorSummary: 'PrismaClientKnownRequestError: deadlock detected',
      clientIp: '14.224.144.211',
      requestId: 'req-500',
    });
    service.reportServerError({
      statusCode: 503,
      method: 'GET',
      url: '/api/v1/dashboard/overview',
      handler: 'DashboardController.overview',
      errorSummary: 'Service Unavailable',
      clientIp: '14.224.144.211',
    });

    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(warnSpy).toHaveBeenCalledTimes(2);
    });

    const firstBody = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as { text: string; parse_mode?: string };
    expect(firstBody.parse_mode).toBe('HTML');
    expect(firstBody.text).toContain('🔥 <b>[Ăn Vặt Tran] LỖI SERVER HTTP 500</b>');
    expect(firstBody.text).toContain('PrismaClientKnownRequestError: deadlock detected');
    expect(firstBody.text).toContain('• Handler: <code>PosController.checkoutOrder</code>');

    const snapshot = service.getMetricsSnapshot(true);
    expect(snapshot.window5xxCount).toBe(2);
    expect(service.getMetricsSnapshot().window5xxCount).toBe(0);
  });

  it('enforces strict socket-level loopback access in InternalMetricsController', () => {
    const service = new TelegramAlertService();
    const controller = new InternalMetricsController(service);

    const loopbackReq = {
      socket: { remoteAddress: '::ffff:127.0.0.1' },
      headers: { 'x-forwarded-for': '8.8.8.8' },
    } as never;
    expect(controller.getMetrics(loopbackReq, '1')).toMatchObject({ status: 'ok', windowRequests: 0 });

    const remoteReq = {
      socket: { remoteAddress: '103.252.136.192' },
      headers: { 'cf-connecting-ip': '127.0.0.1' },
    } as never;
    expect(() => controller.getMetrics(remoteReq)).toThrow(ForbiddenException);
  });

  it('wires LoggingInterceptor handler tags into GlobalExceptionFilter 500 alerts end-to-end', async () => {
    const loggerErrorSpy = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const loggerLogSpy = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);

    const service = new TelegramAlertService();
    const reportServerSpy = vi.spyOn(service, 'reportServerError').mockImplementation(() => undefined);
    const recordMetricSpy = vi.spyOn(service, 'recordRequestMetric').mockImplementation(() => undefined);

    const request: Record<string, unknown> = {
      requestId: 'req-e2e-500',
      method: 'POST',
      url: '/api/v1/pos/orders/10/split-kitchen',
      originalUrl: '/api/v1/pos/orders/10/split-kitchen?note=private-fixture',
      route: { path: '/api/v1/pos/orders/:id/split-kitchen' },
      headers: { 'cf-connecting-ip': '203.0.113.10' },
      ip: '203.0.113.10',
    };

    class SamplePosController {
      splitKitchen() {}
    }

    const context = {
      getClass: () => SamplePosController,
      getHandler: () => SamplePosController.prototype.splitKitchen,
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext;

    const interceptor = new LoggingInterceptor(service);
    const failingHandler: CallHandler = {
      handle: () => throwError(() => new HttpException('DB failure', 500)),
    };

    await expect(firstValueFrom(interceptor.intercept(context, failingHandler))).rejects.toThrow('DB failure');
    expect(recordMetricSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        handler: 'SamplePosController.splitKitchen',
        clientIp: '203.0.113.10',
        url: '/api/v1/pos/orders/:id/split-kitchen',
      }),
    );

    const json = vi.fn();
    const status = vi.fn(() => ({ json }));
    const filter = new GlobalExceptionFilter(service);
    const host = {
      switchToHttp: () => ({
        getRequest: () => request,
        getResponse: () => ({ status, setHeader: vi.fn() }),
      }),
    } as unknown as ArgumentsHost;

    filter.catch(new Error('Unexpected database timeout'), host);
    expect(reportServerSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 500,
        handler: 'SamplePosController.splitKitchen',
        errorSummary: 'Internal Server Error',
        url: '/api/v1/pos/orders/:id/split-kitchen',
        clientIp: '203.0.113.10',
        requestId: 'req-e2e-500',
      }),
    );

    // Ensure regular 200 observable completes cleanly with custom minimal context
    const minimalCtx = { switchToHttp: () => ({ getRequest: () => ({ method: 'GET', url: '/x' }) }) } as unknown as ExecutionContext;
    await expect(firstValueFrom(interceptor.intercept(minimalCtx, { handle: () => of('ok') }))).resolves.toBe('ok');
    expect(loggerErrorSpy).toHaveBeenCalled();
    expect(loggerLogSpy).toHaveBeenCalled();
    expect(JSON.stringify(loggerLogSpy.mock.calls)).not.toContain('private-fixture');
    expect(JSON.stringify(loggerErrorSpy.mock.calls)).not.toContain('Unexpected database timeout');
  });

  it('excludes /internal/biz/* from windowRequests and limits business reports by socket, identity and fields', async () => {
    const alertService = new TelegramAlertService();
    alertService.recordRequestMetric({
      method: 'GET',
      url: '/internal/biz/overview?preset=today',
      handler: 'InternalBizController.getOverview',
      durationMs: 25,
      ramDiffMb: 0.1,
      cpuDiffMs: 2,
      clientIp: '127.0.0.1',
    });
    expect(alertService.getMetricsSnapshot().windowRequests).toBe(0);

    const mockOverview = {
      meta: {
        preset: 'today',
        fromDate: '2026-11-28',
        toDate: '2026-11-28',
        previousFromDate: '2026-11-27',
        previousToDate: '2026-11-27',
        generatedAt: '2026-11-28T06:00:00.000Z',
        isTodayIncluded: true,
        scope: {
          canPos: true,
          canInvoices: true,
          canInventory: true,
          canCashflow: true,
          canPaymentQr: true,
          canDiscounts: true,
          canSchedules: true,
          canPayroll: true,
          canViewProfit: true,
        },
      },
      alerts: {
        pendingQrTables: [],
        pendingPaymentEdits: [],
        nearLimitQrAccounts: [
          {
            id: 1,
            label: 'MBBank Chinh',
            bankCode: 'MB',
            accountNo: '0987654321012',
            usedDay: 8500000,
            dailyLimit: 10000000,
            dayPercent: 85,
            status: 'ACTIVE',
          },
        ],
      },
      kpis: {
        revenue: null,
        cashDrawer: null,
        transfer: null,
        inventory: null,
        openOrders: null,
        profit: null,
      },
      revenueSeries: null,
      paymentBreakdown: [],
      paymentQrAccounts: [
        {
          id: 1,
          label: 'MBBank Chinh',
          bankCode: 'MB',
          accountNo: '0987654321012',
          accountName: 'TRAN VAN A',
          priority: 1,
          isActive: true,
          dailyLimit: 10000000,
          monthlyLimit: null,
          yearlyLimit: null,
          usedDay: 8500000,
          usedMonth: 10000000,
          usedYear: 10000000,
          status: 'ACTIVE',
          createdAt: '2026-11-01T00:00:00.000Z',
          updatedAt: '2026-11-28T00:00:00.000Z',
        },
      ],
      liveTables: {
        tables: [
          {
            id: 1,
            name: 'Bàn 01',
            qrToken: 'secret-table-qr-token-1234',
            status: 'AVAILABLE',
            activeOrderId: null,
            activeOrder: null,
          },
        ],
        takeaways: [],
      },
      kitchenStations: null,
      topProducts: null,
      discountsAndRisk: null,
      recentInventoryImports: [],
      staffing: null,
      recentInvoices: [],
      recentAuditLogs: [
        {
          id: 1,
          module: 'POS',
          action: 'Huỷ đơn',
          actorId: 1,
          actorFullName: 'Admin',
          actorUsername: 'admin',
          summary: 'Hủy đơn',
          ipAddress: '14.224.1.1',
          deviceLabel: 'Chrome',
          metadata: {},
          createdAt: '2026-11-28T05:00:00.000Z',
        },
      ],
    } as const;

    const getOverview = vi.fn().mockResolvedValue(mockOverview);
    const getDailyItemSales = vi.fn().mockResolvedValue({ summary: { totalOrders: 3 } });
    const getPayrollSummary = vi.fn().mockResolvedValue({
      summary: { totalSalary: 15000000 }, items: [{ employeeId: 7, shortName: 'QA', totalSalary: 15000000, note: 'private-fixture' }],
      config: { baseSalary: 12000000 },
    });
    const getScheduleWeek = vi.fn().mockResolvedValue({ weekStartDate: '2026-11-23', cells: [], availableEmployees: [{ id: 7 }] });
    const previewForBusinessReport = vi.fn().mockResolvedValue({ expectedCashInDrawer: 500000 });
    const listSettlements = vi.fn().mockResolvedValue({ total: 1, items: [{ status: 'BALANCED', closedByName: 'QA', note: 'private-fixture' }] });
    const queryVoidAlerts = vi.fn().mockResolvedValue([{ id: 7, order_code: 'QA-VOID', est_amount: '200000' }]);
    const app = await NestFactory.create({
      module: BusinessReportTestModule,
      controllers: [InternalBizController],
      providers: [
        { provide: DashboardService, useValue: { getOverview, getDailyItemSales } },
        { provide: CashflowService, useValue: { previewForBusinessReport, listSettlements } },
        { provide: PayrollService, useValue: { getPayrollSummary } },
        { provide: SchedulesService, useValue: { getScheduleWeek } },
        { provide: PrismaService, useValue: { $queryRaw: queryVoidAlerts } },
      ],
    }, { logger: ['log'] });
    const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
    const directory = await mkdtemp(join(tmpdir(), 'fnb-report-'));
    const socketPath = join(directory, 'api.sock');
    const secrets = { bot: '1'.repeat(64), daily: '2'.repeat(64), weekly: '3'.repeat(64), alert: '4'.repeat(64) };
    for (const [client, secret] of Object.entries(secrets)) {
      process.env[`FNB_BIZ_API_${client.toUpperCase()}_SHA256`] = createHash('sha256').update(secret).digest('hex');
    }
    const get = (path: string, client?: keyof typeof secrets, secret?: string) =>
      new Promise<{ status: number | undefined; headers: Record<string, unknown>; body: unknown }>((resolve, reject) => {
        const req = request({
          socketPath, path,
          headers: client ? { Authorization: `Bearer ${client}.${secret ?? secrets[client]}` } : {},
        }, (response) => {
          let body = '';
          response.setEncoding('utf8').on('data', (chunk: string) => { body += chunk; });
          response.on('end', () => resolve({
            status: response.statusCode, headers: response.headers, body: body ? JSON.parse(body) : {},
          }));
        });
        req.on('error', reject).end();
      });
    const overview = '/internal/biz/overview';
    const payroll = '/internal/biz/payroll?fromDate=2026-11-01&toDate=2026-11-28';
    const schedule = '/internal/biz/schedule?weekStartDate=2026-11-23';
    const settlements = '/internal/biz/cashflow/settlements?page=1&limit=10';
    let reportServer: Awaited<ReturnType<typeof startBusinessReportSocket>> | undefined;
    try {
      await app.listen(0, '127.0.0.1');
      reportServer = await startBusinessReportSocket(socketPath, app.getHttpAdapter().getInstance());

      const tcp = await fetch(`${await app.getUrl()}${overview}`, { headers: { Authorization: `Bearer bot.${secrets.bot}` } });
      expect(tcp.status).toBe(403);
      expect((await get('/api/v1/health', 'bot')).status).toBe(404);
      expect((await get(overview)).status).toBe(401);
      expect((await get(overview, 'weekly', secrets.bot)).status).toBe(401);
      expect((await get(payroll, 'weekly')).status).toBe(403);
      expect((await get(schedule, 'daily')).status).toBe(403);
      expect((await get(settlements, 'alert')).status).toBe(403);
      expect((await get('/internal/biz/void-alerts', 'bot')).status).toBe(403);
      expect(getOverview).not.toHaveBeenCalled();
      expect(getPayrollSummary).not.toHaveBeenCalled();
      expect(queryVoidAlerts).not.toHaveBeenCalled();

      const bot = await get(overview, 'bot');
      expect(bot.status).toBe(200);
      expect(bot.headers['cache-control']).toBe('no-store');
      expect(getOverview).toHaveBeenCalledWith({}, expect.objectContaining({ isSuperAdmin: false }));
      expect(bot.body).toHaveProperty('paymentQrAccounts.0.accountNo', '••••1012');
      expect(bot.body).not.toHaveProperty('liveTables.tables.0.qrToken');
      expect(bot.body).not.toHaveProperty('recentAuditLogs');
      expect((await get(overview, 'daily')).body).not.toHaveProperty('kpis.profit');
      expect((await get(overview, 'weekly')).body).toHaveProperty('kpis', { revenue: null, inventory: null });
      expect((await get(overview, 'alert')).body).not.toHaveProperty('kpis');
      expect((await get('/internal/biz/void-alerts', 'alert')).body).toHaveProperty('items', [{ id: 7, order_code: 'QA-VOID', est_amount: '200000' }]);
      expect(queryVoidAlerts).toHaveBeenCalledTimes(1);

      expect((await get('/internal/biz/daily-items', 'bot')).body).toHaveProperty('summary', { totalOrders: 3 });
      expect((await get(payroll, 'bot')).body).toHaveProperty('items', [{ employeeId: 7, shortName: 'QA', totalSalary: 15000000 }]);
      expect((await get(schedule, 'bot')).body).toEqual({ weekStartDate: '2026-11-23', cells: [] });
      expect((await get('/internal/biz/cashflow/preview', 'bot')).body).toEqual({ expectedCashInDrawer: 500000 });
      expect((await get(settlements, 'daily')).body).toHaveProperty('items', [{ status: 'BALANCED' }]);
      expect((await get(settlements, 'bot')).body).toHaveProperty('items', [{ status: 'BALANCED', closedByName: 'QA' }]);

      const messages = JSON.stringify(log.mock.calls);
      expect(messages).toContain('scope-denied');
      expect(messages).toContain('authentication-denied');
      expect(messages).toContain('weekly');
      expect(messages).not.toContain(secrets.bot);
    } finally {
      reportServer?.close();
      reportServer?.closeAllConnections();
      await app.close();
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('never sends Telegram slow-request or 5xx alerts for /api/v1/ai-assistant endpoints', () => {
    const service = new TelegramAlertService();
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }));
    service.configureForTests({ fetchFn: fetchMock, forceEnabled: true });

    service.recordRequestMetric({
      method: 'POST',
      url: '/api/v1/ai-assistant/chat',
      handler: 'AiAssistantController.chat',
      durationMs: 42_000,
      ramDiffMb: 120,
      cpuDiffMs: 6_000,
      clientIp: '14.224.144.211',
    });
    service.reportServerError({
      statusCode: 500,
      method: 'POST',
      url: '/api/v1/ai-assistant/chat?clientSessionId=pos_1',
      handler: 'AiAssistantController.chat',
      errorSummary: 'Gemini upstream timeout',
      clientIp: '14.224.144.211',
    });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(service.getMetricsSnapshot()).toMatchObject({
      windowRequests: 0,
      windowSlowCount: 0,
      window5xxCount: 0,
    });
  });

  it('dispatches startup and scrubbed fatal crash Telegram alerts via event hooks', async () => {
    process.env.FNB_TELEGRAM_BOT_TOKEN = '123456:fake-tg-token';
    process.env.FNB_TELEGRAM_CHAT_ID = '-100999';
    const service = new TelegramAlertService();
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }));
    service.configureForTests({ fetchFn: fetchMock, forceEnabled: true });

    await service.reportApiStarted(3001);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const startPayload = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as { text: string };
    expect(startPayload.text).toContain('API SERVER ĐÃ SẴN SÀNG');
    expect(startPayload.text).toContain('3001');

    const listeners: Record<string, Array<(arg: unknown) => void>> = {};
    const exitSpy = vi.fn();
    const { handleUncaughtException, handleUnhandledRejection } = registerProcessFatalHandlers(service, {
      onExit: exitSpy,
      targetProcess: {
        on: ((event: string, listener: (arg: unknown) => void) => {
          listeners[event] ??= [];
          listeners[event]!.push(listener);
        }) as never,
      },
    });

    await handleUnhandledRejection(
      new Error('DB crash postgresql://fnb:secretpw@db:5432/pos bot123456:ABCDEF_SECRET_TOKEN'),
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const fatalPayload = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body)) as { text: string };
    expect(fatalPayload.text).toContain('LỖI NGHIÊM TRỌNG');
    expect(fatalPayload.text).toContain('unhandledRejection');
    expect(fatalPayload.text).not.toContain('secretpw');
    expect(fatalPayload.text).not.toContain('ABCDEF_SECRET_TOKEN');

    await handleUncaughtException('boom string');
    expect(exitSpy).toHaveBeenCalledWith(1);
    expect(listeners.uncaughtException?.length).toBe(1);
    expect(listeners.unhandledRejection?.length).toBe(1);
  });

  it('routes tracked error alerts to independent error bot/chat/thread with deep-link and fallback', async () => {
    process.env.FNB_TELEGRAM_BOT_TOKEN = '111111:INFRA-TOKEN';
    process.env.FNB_TELEGRAM_CHAT_ID = '-100111111';
    process.env.FNB_TELEGRAM_ERROR_BOT_TOKEN = '222222:ERROR-TOKEN';
    process.env.FNB_TELEGRAM_ERROR_CHAT_ID = '-100222222';
    process.env.FNB_TELEGRAM_ERROR_THREAD_ID = '42';
    process.env.FNB_PUBLIC_APP_URL = 'https://pos.anvattran.vn/';

    const service = new TelegramAlertService();
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }));
    service.configureForTests({ fetchFn: fetchMock, forceEnabled: true });

    await service.sendTrackedErrorAlert({
      alertType: 'NEW',
      fingerprint: 'fp-1',
      issueId: '11111111-1111-4111-8111-111111111111',
      eventId: '22222222-2222-4222-8222-222222222222',
      source: 'API',
      severity: 'ERROR',
      statusCode: 500,
      prismaCode: 'P2025',
      method: 'POST',
      route: '/api/v1/pos/orders/:id/split-kitchen',
      handler: 'PosController.splitKitchen',
      errorMessage: 'Record not found <script>alert(1)</script>',
      actorSummary: 'thungan01 (Thu ngân)',
      requestId: '33333333-3333-4333-8333-333333333333',
      occurrenceCount: 1,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe('https://api.telegram.org/bot222222:ERROR-TOKEN/sendMessage');
    const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as {
      chat_id: string;
      message_thread_id?: number;
      text: string;
    };
    expect(body.chat_id).toBe('-100222222');
    expect(body.message_thread_id).toBe(42);
    expect(body.text).toContain('LỖI MỚI');
    expect(body.text).toContain('[Prisma P2025]');
    expect(body.text).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(body.text).toContain('https://pos.anvattran.vn/system-errors?id=22222222-2222-4222-8222-222222222222');

    // Reopened alert bypasses cooldown even within 60s
    await service.sendTrackedErrorAlert({
      alertType: 'REOPENED',
      fingerprint: 'fp-1',
      eventId: '44444444-4444-4444-8444-444444444444',
      source: 'API',
      severity: 'ERROR',
      statusCode: 500,
      route: '/api/v1/pos/orders/:id/split-kitchen',
      errorMessage: 'Record not found again',
      actorSummary: 'thungan01',
      occurrenceCount: 2,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const reopenBody = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body)) as { text: string };
    expect(reopenBody.text).toContain('TÁI PHÁT SAU KHI ĐÃ SỬA');

    // Fallback when FNB_TELEGRAM_ERROR_* unset
    delete process.env.FNB_TELEGRAM_ERROR_BOT_TOKEN;
    delete process.env.FNB_TELEGRAM_ERROR_CHAT_ID;
    delete process.env.FNB_TELEGRAM_ERROR_THREAD_ID;
    const cfg = readMonitoringConfig(process.env);
    expect(cfg.errorBotToken).toBe('111111:INFRA-TOKEN');
    expect(cfg.errorChatId).toBe('-100111111');
    expect(cfg.errorThreadId).toBeUndefined();

    // STAFF_NOTE, WARNING (429), WEB_QR, dbDegraded, and REPEAT after cooldown
    process.env.FNB_PUBLIC_APP_URL = 'ftp://invalid-scheme';
    await service.sendTrackedErrorAlert({
      alertType: 'STAFF_NOTE',
      fingerprint: 'fp-note',
      source: 'WEB_QR',
      severity: 'WARNING',
      statusCode: 429,
      errorCode: 'RATE_LIMIT_EXCEEDED',
      route: '/api/v1/public/orders/qr',
      errorMessage: 'Quá nhiều yêu cầu',
      actorSummary: 'Khách QR (Bàn 05)',
      occurrenceCount: 5,
      affectedActorCount: 3,
      staffNote: 'Bấm đặt món 2 lần',
      staffNoteBy: 'thungan01',
      dbDegraded: true,
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const noteBody = JSON.parse(String(fetchMock.mock.calls[2]?.[1]?.body)) as { text: string };
    expect(noteBody.text).toContain('GHI CHÚ MỚI TỪ NHÂN VIÊN');
    expect(noteBody.text).toContain('FNB_WEB_QR');
    expect(noteBody.text).toContain('[DB tạm gián đoạn]');
    expect(noteBody.text).not.toContain('ftp://');

    // Non-reopened WARNING within cooldown is suppressed
    await service.sendTrackedErrorAlert({
      alertType: 'NEW',
      fingerprint: 'fp-warn',
      source: 'WEB_STAFF',
      severity: 'WARNING',
      statusCode: 422,
      errorCode: 'VALIDATION_FAILED',
      route: '/pos',
      errorMessage: 'Thiếu dữ liệu',
      actorSummary: 'thungan01',
      occurrenceCount: 1,
    });
    await service.sendTrackedErrorAlert({
      alertType: 'NEW',
      fingerprint: 'fp-warn',
      source: 'WEB_STAFF',
      severity: 'WARNING',
      statusCode: 422,
      errorCode: 'VALIDATION_FAILED',
      route: '/pos',
      errorMessage: 'Thiếu dữ liệu',
      actorSummary: 'thungan01',
      occurrenceCount: 2,
    });
    expect(fetchMock).toHaveBeenCalledTimes(4);

    // SECURITY_AUTH bypasses cooldown so every wrong password / MFA attempt alerts immediately
    await service.sendTrackedErrorAlert({
      alertType: 'NEW',
      fingerprint: 'fp-auth-mfa',
      source: 'API',
      severity: 'WARNING',
      statusCode: 401,
      errorCode: 'AUTH_MFA_INVALID',
      method: 'POST',
      route: '/api/v1/auth/login',
      errorMessage: 'Mã MFA sai',
      actorSummary: 'Tài khoản "superadmin" · IP 113.161.10.1',
      occurrenceCount: 1,
    });
    await service.sendTrackedErrorAlert({
      alertType: 'REPEAT',
      fingerprint: 'fp-auth-mfa',
      source: 'API',
      severity: 'WARNING',
      statusCode: 401,
      errorCode: 'AUTH_MFA_INVALID',
      method: 'POST',
      route: '/api/v1/auth/login',
      errorMessage: 'Mã MFA sai',
      actorSummary: 'Tài khoản "superadmin" · IP 113.161.10.1',
      occurrenceCount: 2,
    });
    expect(fetchMock).toHaveBeenCalledTimes(6);
    const mfaMsg = JSON.parse(String(fetchMock.mock.calls[5]?.[1]?.body)) as { text: string };
    expect(mfaMsg.text).toContain('BẢO MẬT &amp; ĐĂNG NHẬP');
    expect(mfaMsg.text).toContain('Tác động &amp; Gợi ý');

    // QR guest alert embeds qrTableName in headline and HARDWARE_PRINT formats printer domain
    await service.sendTrackedErrorAlert({
      alertType: 'NEW',
      fingerprint: 'fp-qr-table',
      source: 'API',
      severity: 'WARNING',
      statusCode: 403,
      errorCode: 'QR_WIFI_REQUIRED',
      method: 'POST',
      route: '/api/v1/public/orders/qr',
      errorMessage: 'Vui lòng vào Wi-Fi quán',
      actorSummary: 'Khách QR · Bàn 05',
      qrTableName: 'Bàn 05',
      occurrenceCount: 1,
    });
    const qrMsg = JSON.parse(String(fetchMock.mock.calls[6]?.[1]?.body)) as { text: string };
    expect(qrMsg.text).toContain('KHÁCH QR (Bàn 05)');
    expect(qrMsg.text).toContain('Bàn 05');

    await service.sendTrackedErrorAlert({
      alertType: 'NEW',
      fingerprint: 'fp-print',
      source: 'WEB_STAFF',
      severity: 'WARNING',
      errorCode: 'PRINT_HARDWARE_ERROR',
      route: '/pos/touch',
      errorMessage: 'Local Bridge offline',
      actorSummary: 'thungan01',
      occurrenceCount: 1,
    });
    const printMsg = JSON.parse(String(fetchMock.mock.calls[7]?.[1]?.body)) as { text: string };
    expect(printMsg.text).toContain('IN ẤN &amp; KÉT TIỀN');

    // Partial WEB_PUSH_DELIVERY_FAILED WARNING uses a 30-minute cooldown (second alert within 10m is suppressed, while ERROR uses 2m)
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-15T12:00:00.000Z'));
    try {
      await service.sendTrackedErrorAlert({
        alertType: 'NEW',
        fingerprint: 'fp-push-partial',
        source: 'API',
        severity: 'WARNING',
        errorCode: 'WEB_PUSH_DELIVERY_FAILED',
        route: 'internal://web-push',
        errorMessage: 'Thất bại 1/3 thiết bị',
        actorSummary: 'Hệ thống Backend',
        occurrenceCount: 1,
      });
      vi.advanceTimersByTime(10 * 60_000); // 10 minutes (< 30 minutes) -> still suppressed
      await service.sendTrackedErrorAlert({
        alertType: 'REPEAT',
        fingerprint: 'fp-push-partial',
        source: 'API',
        severity: 'WARNING',
        errorCode: 'WEB_PUSH_DELIVERY_FAILED',
        route: 'internal://web-push',
        errorMessage: 'Thất bại 1/3 thiết bị',
        actorSummary: 'Hệ thống Backend',
        occurrenceCount: 2,
      });
      expect(fetchMock).toHaveBeenCalledTimes(9);

      vi.advanceTimersByTime(21 * 60_000); // 31 minutes total (>= 30 minutes) -> allowed again
      await service.sendTrackedErrorAlert({
        alertType: 'REPEAT',
        fingerprint: 'fp-push-partial',
        source: 'API',
        severity: 'WARNING',
        errorCode: 'WEB_PUSH_DELIVERY_FAILED',
        route: 'internal://web-push',
        errorMessage: 'Thất bại 1/3 thiết bị',
        actorSummary: 'Hệ thống Backend',
        occurrenceCount: 3,
      });
      expect(fetchMock).toHaveBeenCalledTimes(10);

      // Total failure ERROR still uses 2-minute REALTIME_PUSH cooldown
      await service.sendTrackedErrorAlert({
        alertType: 'NEW',
        fingerprint: 'fp-push-total',
        source: 'API',
        severity: 'ERROR',
        errorCode: 'WEB_PUSH_DELIVERY_FAILED',
        route: 'internal://web-push',
        errorMessage: 'Thất bại toàn bộ 3/3 thiết bị',
        actorSummary: 'Hệ thống Backend',
        occurrenceCount: 1,
      });
      vi.advanceTimersByTime(3 * 60_000);
      await service.sendTrackedErrorAlert({
        alertType: 'REPEAT',
        fingerprint: 'fp-push-total',
        source: 'API',
        severity: 'ERROR',
        errorCode: 'WEB_PUSH_DELIVERY_FAILED',
        route: 'internal://web-push',
        errorMessage: 'Thất bại toàn bộ 3/3 thiết bị',
        actorSummary: 'Hệ thống Backend',
        occurrenceCount: 2,
      });
      expect(fetchMock).toHaveBeenCalledTimes(12);

      // TTS_UPSTREAM_UNAVAILABLE (HTTP 503) only alerts Telegram starting on the 3rd occurrence within 10 minutes
      const callsBeforeTts = fetchMock.mock.calls.length;
      for (let i = 1; i <= 2; i += 1) {
        await service.sendTrackedErrorAlert({
          alertType: 'NEW',
          fingerprint: 'fp-tts-upstream',
          source: 'API',
          severity: 'WARNING',
          statusCode: 503,
          errorCode: 'TTS_UPSTREAM_UNAVAILABLE',
          route: '/api/v1/public/tts',
          handler: 'PosController.synthesizeVietnameseTts',
          errorMessage: 'Không thể kết nối dịch vụ tổng hợp giọng nói trực tuyến',
          actorKey: 'ip:1.54.210.252',
          actorSummary: 'Khách / IP 1.54.210.252',
          occurrenceCount: i,
        });
      }
      expect(fetchMock).toHaveBeenCalledTimes(callsBeforeTts);

      await service.sendTrackedErrorAlert({
        alertType: 'REPEAT',
        fingerprint: 'fp-tts-upstream',
        source: 'API',
        severity: 'WARNING',
        statusCode: 503,
        errorCode: 'TTS_UPSTREAM_UNAVAILABLE',
        route: '/api/v1/public/tts',
        handler: 'PosController.synthesizeVietnameseTts',
        errorMessage: 'Không thể kết nối dịch vụ tổng hợp giọng nói trực tuyến',
        actorKey: 'ip:1.54.210.252',
        actorSummary: 'Khách / IP 1.54.210.252',
        occurrenceCount: 3,
      });
      expect(fetchMock).toHaveBeenCalledTimes(callsBeforeTts + 1);
      const ttsBody = JSON.parse(String(fetchMock.mock.calls[callsBeforeTts]?.[1]?.body)) as { text: string };
      expect(ttsBody.text).toContain('TTS_UPSTREAM_UNAVAILABLE');
      expect(ttsBody.text).toContain('MP3 offline');
    } finally {
      vi.useRealTimers();
    }
  });
});
