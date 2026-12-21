import {
  DEFAULT_STORE_SETTINGS,
  InventoryImportListResponseSchema,
  PayrollSummaryResponseSchema,
  buildModuleAwareAiSuggestions,
  parseAiModuleContext,
  type PublicMenuActiveOrder,
} from '@fnb/shared';
import type { Page } from '@playwright/test';

export const MOCK_QR_TOKEN = 'a'.repeat(64);
export const MOCK_TAKEAWAY_QR_TOKEN = 'b'.repeat(64);

export const MOCK_SUPER_ADMIN = {
  id: 1,
  employeeId: 1,
  username: 'admin',
  fullName: 'Quản trị viên Hệ thống Mì Cay Hàn Quốc Siêu Dài Để Test Tràn Viền',
  avatarUrl: null,
  isSuperAdmin: true,
  permissions: {
    pos: { view: true, create: true, update: true, delete: true },
    menu: { view: true, create: true, update: true, delete: true },
    discounts: { view: true, create: true, update: true, delete: true },
    invoices: { view: true, create: true, update: true, delete: true },
    cashflow: { view: true, create: true, update: true, delete: true },
    inventory: { view: true, create: true, update: true, delete: true },
    employees: { view: true, create: true, update: true, delete: true },
    schedules: { view: true, create: true, update: true, delete: true },
    payroll: { view: true, create: true, update: true, delete: true },
    mdm: { view: true, create: true, update: true, delete: true },
    rbac: { view: true, create: true, update: true, delete: true },
    settings: { view: true, update: true },
  },
};

export interface MockApiOptions {
  authenticated?: boolean;
  qrProductNames?: readonly [string, string];
  firstQrProductPrice?: number;
  firstQrCategoryName?: string;
  qrTakeaway?: boolean;
  qrExistingOrder?: PublicMenuActiveOrder;
  qrOrderSubmission?: PublicMenuActiveOrder;
  firstPosTableName?: string;
  posOrderDetailOverride?: Record<string, unknown>;
  storeSettingsOverride?: Record<string, unknown>;
}

/**
 * Serves a synthetic Super Admin from the refresh endpoint and intercepts /api/v1/**
 * with realistic + stress-test data matching @fnb/shared Zod contracts.
 */
export async function setupMockApi(page: Page, options: MockApiOptions = {}): Promise<void> {
  let existingQrOrder = options.qrExistingOrder;
  const firstTableName = options.firstPosTableName ?? 'Bàn 01';
  await page.routeWebSocket('**/socket.io/**', (socket) => socket.close({ code: 1000, reason: 'Mock API: realtime disabled' }));
  await page.route('**/socket.io/**', (route) => route.abort());

  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const pathname = url.pathname;
    const method = route.request().method();

    const json = (data: unknown, status = 200) =>
      route.fulfill({
        status,
        contentType: 'application/json',
        headers: {
          'access-control-allow-origin': route.request().headers().origin ?? '*',
          'access-control-allow-credentials': 'true',
          'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
          'access-control-allow-headers': route.request().headers()['access-control-request-headers'] ?? 'content-type, authorization',
        },
        body: JSON.stringify(data),
      });

    if (pathname.endsWith('/auth/refresh') || pathname.endsWith('/auth/me')) {
      if (options.authenticated === false) return json({ code: 'AUTH_TOKEN_MISSING' }, 401);
      return json({ accessToken: 'mock-e2e-token', user: MOCK_SUPER_ADMIN });
    }

    if (pathname.includes('/settings/messages') || pathname.endsWith('/store-messages')) {
      return json({ messages: {}, updatedAt: '2026-11-23T06:00:00.000Z' });
    }

    if (
      pathname.endsWith('/settings') ||
      pathname.endsWith('/settings/public') ||
      pathname.endsWith('/public/store-settings')
    ) {
      const baseSettings = {
        ...DEFAULT_STORE_SETTINGS,
        updatedAt: '2026-11-23T06:00:00.000Z',
        assets: { logo: null, favicon: null, qrLogo: null },
        qrMessages: {},
        ...(options.storeSettingsOverride ?? {}),
      };
      return json(baseSettings);
    }

    if (pathname.endsWith('/pos/tables')) {
      const tables = Array.from({ length: 24 }, (_, idx) => ({
        id: idx + 1,
        name: idx === 0 ? firstTableName : `Bàn ${String(idx + 1).padStart(2, '0')}`,
        qrToken: `${String(idx + 1).padStart(2, '0')}${'a'.repeat(62)}`,
        status: idx === 0 ? 'OCCUPIED' : idx === 1 ? 'PENDING' : 'AVAILABLE',
        activeOrderId: idx === 0 ? 101 : idx === 1 ? 102 : null,
        activeOrder:
          idx === 0
            ? {
                orderId: 101,
                orderCode: 'HD-20261123-0001',
                orderType: 'DINE_IN',
                tableId: 1,
                tableLabel: firstTableName,
                takeawayNumber: null,
                status: 'SERVING',
                subtotalAmount: 299000,
                discountAmount: 0,
                totalAmount: 299000,
                createdAt: '2026-11-23T06:30:00.000Z',
              }
            : null,
      }));
      return json({ tables, takeaways: [], takeawayQrToken: MOCK_TAKEAWAY_QR_TOKEN });
    }

    if (pathname.endsWith('/pos/drafts') && method === 'GET') {
      return json({ drafts: [] });
    }

    if (pathname.endsWith('/payment-qr') && method === 'GET') {
      return json([]);
    }

    if (/\/pos\/orders\/\d+$/.test(pathname)) {
      return json({
        orderId: 101,
        orderCode: 'HD-20261123-0001',
        orderType: 'DINE_IN',
        orderSource: 'POS_COUNTER',
        tableId: 1,
        tableLabel: firstTableName,
        takeawayNumber: null,
        status: 'SERVING',
        paymentMethod: null,
        cashAmount: 0,
        transferAmount: 0,
        subtotalAmount: 299000,
        discountAmount: 0,
        totalAmount: 299000,
        note: null,
        createdAt: '2026-11-23T06:30:00.000Z',
        paidAt: null,
        tableTransferLogs: [],
        items: [
          {
            id: 1001,
            productId: 1,
            categoryId: 1,
            name: 'Mì Cay Hải Sản Thập Cẩm Đặc Biệt Phô Mai Kéo Sợi Tôm Hùm Mini',
            quantity: 2,
            unitPrice: 50000,
            lineTotal: 100000,
            modifiers: ['Cấp độ 2', 'Nấm kim châm (5k)'],
            pricedModifiers: ['Nấm kim châm (5k)'],
            itemNote: 'Không hành',
            batchNo: 1,
            kitchenStatus: 'PRINTED',
          },
          {
            id: 1002,
            productId: 2,
            categoryId: 2,
            name: 'Lẩu Kim Chi Bò Mỹ Nấm Tươi Hàn Quốc Nồi Lớn',
            quantity: 1,
            unitPrice: 199000,
            lineTotal: 199000,
            modifiers: ['Cấp độ 0'],
            pricedModifiers: [],
            itemNote: null,
            batchNo: 1,
            kitchenStatus: 'NEW',
          },
        ],
        ...options.posOrderDetailOverride,
      });
    }

    if (pathname.includes('/menu/categories') || pathname.includes('/mdm/lookup')) {
      return json([
        { id: 1, name: 'Mì Cay 7 Cấp Độ', displayOrder: 1, isActive: true },
        { id: 2, name: 'Lẩu Hàn Quốc', displayOrder: 2, isActive: true },
        { id: 3, name: 'Đồ Uống & Trà Trái Cây', displayOrder: 3, isActive: true },
      ]);
    }

    const mockProducts = [
      {
        id: 1,
        categoryId: 1,
        categoryName: 'Mì Cay 7 Cấp Độ',
        name: 'Mì Cay Hải Sản Thập Cẩm Đặc Biệt Phô Mai Kéo Sợi',
        subtitle: null,
        price: 45000,
        station: 'BEP_NAU',
        isAvailable: true,
        sortOrder: 1,
        imageUrl: null,
        modifierGroups: [],
        comboItems: [],
      },
      {
        id: 2,
        categoryId: 2,
        categoryName: 'Lẩu Hàn Quốc',
        name: 'Lẩu Kim Chi Bò Mỹ Nấm Tươi Hàn Quốc',
        subtitle: null,
        price: 199000,
        station: 'BEP_NAU',
        isAvailable: true,
        sortOrder: 2,
        imageUrl: null,
        modifierGroups: [],
        comboItems: [],
      },
      {
        id: 3,
        categoryId: 3,
        categoryName: 'Đồ Uống',
        name: 'Trà Xoài Sữa Chua Trân Châu Trắng',
        subtitle: null,
        price: 30000,
        station: 'PHA_CHE',
        isAvailable: true,
        sortOrder: 3,
        imageUrl: null,
        modifierGroups: [],
        comboItems: [],
      },
    ];

    if (pathname.endsWith('/public/orders/qr') && method === 'POST' && options.qrOrderSubmission) {
      existingQrOrder = options.qrOrderSubmission;
      return json({
        orderId: existingQrOrder.orderId,
        activeOrderId: existingQrOrder.orderId,
        orderCode: existingQrOrder.orderCode,
        orderType: options.qrTakeaway ? 'TAKEAWAY' : 'DINE_IN',
        guestSessionToken: 'mock-qr-sweep-guest-session',
        currentTableLabel: existingQrOrder.tableLabel,
        status: existingQrOrder.status,
        batchNo: 1,
        totalAmount: existingQrOrder.totalAmount,
      }, 201);
    }

    if (pathname.endsWith('/public/menu')) {
      const firstCategoryName = options.firstQrCategoryName ?? mockProducts[0].categoryName;
      const activeOrder = existingQrOrder && url.searchParams.get('activeOrderId') === String(existingQrOrder.orderId)
        ? existingQrOrder
        : null;
      return json({
        orderMode: options.qrTakeaway ? 'TAKEAWAY' : 'DINE_IN',
        table: {
          tableId: options.qrTakeaway ? null : 1,
          tableName: options.qrTakeaway ? activeOrder?.tableLabel ?? 'Mang về' : 'Bàn 01',
          status: existingQrOrder ? (existingQrOrder.status === 'PENDING' ? 'PENDING' : 'OCCUPIED') : 'AVAILABLE',
          activeOrderId: activeOrder?.orderId ?? null,
          isJoinCurrentAvailable: !activeOrder && existingQrOrder?.status === 'SERVING',
        },
        categories: [
          { id: 1, code: 'MI_CAY', name: firstCategoryName, sortOrder: 1 },
          { id: 2, code: 'LAU_HQ', name: 'Lẩu Hàn Quốc', sortOrder: 2 },
          { id: 3, code: 'DO_UONG', name: 'Đồ Uống', sortOrder: 3 },
        ],
        activeOrder,
        products: mockProducts.map((product, index) => {
          const name = options.qrProductNames?.[index];
          const price = index === 0 ? options.firstQrProductPrice ?? product.price : product.price;
          if (name) return { ...product, price, name, categoryId: 1, categoryName: firstCategoryName };
          return { ...product, price, categoryName: index === 0 ? firstCategoryName : product.categoryName };
        }),
        updatedAt: '2026-11-23T06:00:00.000Z',
      });
    }

    if (pathname.includes('/menu/products') || pathname.includes('/pos/menu')) {
      return json(mockProducts);
    }

    if (pathname.endsWith('/dashboard/daily-item-sales')) {
      return json({
        meta: {
          preset: url.searchParams.get('preset') ?? 'today',
          fromDate: url.searchParams.get('fromDate') ?? '2026-11-23',
          toDate: url.searchParams.get('toDate') ?? '2026-11-23',
          generatedAt: '2026-11-23T12:00:00.000Z',
          blindMode: false,
          canViewProfit: true,
          canViewSales: true,
        },
        summary: {
          totalProductsSold: 2,
          totalQuantity: 3,
          totalRevenue: 110000,
          totalOrders: 2,
        },
        categories: [
          { id: 1, name: 'Mì Cay 7 Cấp Độ' },
          { id: 3, name: 'Đồ Uống' },
        ],
        stations: ['BEP_NAU', 'PHA_CHE'],
        items: [
          {
            productId: 1,
            name: 'Mì Cay Hải Sản Thập Cẩm',
            categoryId: 1,
            categoryName: 'Mì Cay 7 Cấp Độ',
            station: 'BEP_NAU',
            qty: 2,
            orderCount: 2,
            revenue: 80000,
            avgUnitPrice: 40000,
            sharePercent: 72.7,
          },
          {
            productId: 2,
            name: 'Trà Đào Cam Sả',
            categoryId: 3,
            categoryName: 'Đồ Uống',
            station: 'PHA_CHE',
            qty: 1,
            orderCount: 1,
            revenue: 30000,
            avgUnitPrice: 30000,
            sharePercent: 27.3,
          },
        ],
      });
    }

    if (pathname.includes('/dashboard')) {
      return json({
        kpis: {
          todayRevenue: 12500000,
          todayOrders: 148,
          activeTables: 8,
          totalTables: 24,
          avgOrderValue: 84459,
        },
        hourlyRevenue: [],
        topProducts: [],
        paymentBreakdown: { cash: 7000000, transfer: 5500000 },
        alerts: [],
      });
    }

    if (method === 'GET' && pathname.endsWith('/inventory-imports')) {
      return json(InventoryImportListResponseSchema.parse({
        items: [], total: 0, page: 1, limit: 20,
        summary: { totalImportCost: 0, totalCashDrawerCost: 0, totalExternalCost: 0 },
      }));
    }

    if (method === 'GET' && pathname.endsWith('/payroll')) {
      return json(PayrollSummaryResponseSchema.parse({
        fromDate: url.searchParams.get('fromDate') ?? '2026-11-01',
        toDate: url.searchParams.get('toDate') ?? '2026-11-30',
        config: {}, items: [],
        summary: {
          totalEmployees: 0,
          totalFullShiftDays: 0,
          totalCustomHours: 0,
          totalSalary: 0,
          totalAdvances: 0,
          totalNetSalary: 0,
        },
      }));
    }

    if (pathname.endsWith('/ai-assistant/status')) {
      const overrideAi = (options.storeSettingsOverride?.aiAssistant as Record<string, unknown> | undefined) ?? {};
      const activeEngines = {
        ...DEFAULT_STORE_SETTINGS.aiAssistant,
        ...overrideAi,
      };
      const activeModule = parseAiModuleContext(url.searchParams.get('module'));
      return json({
        activeEngines,
        modeSummary: activeEngines.enabled ? '⚡ Local 0-token + 🤖 Gemini AI' : 'Đang tạm tắt bởi Quản trị viên',
        canChat: Boolean(activeEngines.enabled && (activeEngines.localEnabled || activeEngines.geminiEnabled)),
        quotaStatus: {
          dateKey: '2026-11-28',
          webDailyLimit: null,
          webUsedToday: 0,
          webRemainingToday: null,
          poolRemainingEstimate: 1000,
          geminiAvailableForUser: Boolean(activeEngines.geminiEnabled),
          reserveProtected: false,
        },
        suggestions: activeEngines.enabled
          ? buildModuleAwareAiSuggestions({
              module: activeModule,
              principal: { isSuperAdmin: true },
              geminiEnabled: Boolean(activeEngines.geminiEnabled),
              localEnabled: Boolean(activeEngines.localEnabled),
              limit: 6,
            })
          : [],
        greeting: 'Dạ em là Lona AI — hỗ trợ anh/chị tra cứu số liệu POS ạ!',
        sessionTurnCount: 0,
        isSuperAdmin: true,
        activeModule,
      });
    }

    if (pathname.endsWith('/ai-assistant/chat')) {
      const bodyRaw = route.request().postData() ?? '{}';
      let msg = '';
      try {
        msg = String((JSON.parse(bodyRaw) as { message?: string }).message ?? '');
      } catch {
        msg = '';
      }
      const isPopular = msg.toLowerCase().includes('nhiều nhất') || msg.toLowerCase().includes('bán chạy');
      return json({
        reply: isPopular
          ? 'Dạ món được gọi nhiều / bán chạy nhất hôm nay là **Mì Cay Hải Sản Thập Cẩm**: 28 phần · 1.540.000đ ạ.'
          : 'Dạ em đã ghi nhận yêu cầu vận hành của anh/chị ạ.',
        route: 'local_semantic',
        intentId: isPopular ? 'product_top_popularity' : 'fast_path_overview',
        period: 'homnay',
        persona: { mode: 'em_anh_chi', botSelf: 'em', userCall: 'anh/chị' },
        tokensUsed: 0,
        latencyMs: 14,
        nluMissCandidate: false,
        activeEngines: DEFAULT_STORE_SETTINGS.aiAssistant,
        quotaStatus: {
          dateKey: '2026-11-28',
          webDailyLimit: null,
          webUsedToday: 0,
          webRemainingToday: null,
          poolRemainingEstimate: 1000,
          geminiAvailableForUser: true,
          reserveProtected: false,
        },
        suggestions: [],
        modelUsed: null,
      });
    }

    if (pathname.endsWith('/ai-assistant/reset')) {
      return json({ cleared: true });
    }

    if (method === 'GET') {
      return json({ items: [], data: [], total: 0, page: 1, pageSize: 20 });
    }

    return json({ ok: true });
  });
}
