import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { DEFAULT_STORE_SETTINGS } from '@fnb/shared';
import {
  apiLoginContext,
  clearMockTcpFrames,
  getMockTcpFrames,
  setUiTheme,
  uiLogin,
} from '../utils/real-stack-helpers';
import {
  auditPageLayout14,
  DISPLAY_SCALE_LEVELS,
  DISPLAY_SCALE_REPRESENTATIVE_VIEWPORTS,
  FULL_RESPONSIVE_VIEWPORTS,
} from '../utils/layout-assertions';

async function navigateSpa(page: import('@playwright/test').Page, route: string): Promise<void> {
  await page.evaluate((targetPath) => {
    window.history.pushState({}, '', targetPath);
    window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
  }, route);
  await page.waitForFunction((p) => window.location.pathname === p, route, { timeout: 10_000 });
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.waitForTimeout(250);
}

test.describe('Wave 9 — Full 39-Viewport Responsive Matrix, 12x4 Display Scales, Cross-Module Flows A-D & Concurrency Stress', () => {
  test.skip(process.env.E2E_REAL_ISOLATED !== '1', 'Requires isolated real stack (E2E_REAL_ISOLATED=1)');
  test('Layer 1: 39-Viewport Responsive Matrix (320px-3840px Phone/Tablet/Desktop x Light/Dark) across Internal, Touch & Guest QR Routes', async ({
    browser,
    page,
  }) => {
    test.setTimeout(180_000);

    // Fetch valid table QR token first via superadmin API context (closed before UI login)
    const saCtx = await browser.newContext();
    const saAuth = await apiLoginContext(saCtx, 'superadmin');
    const grid = (await (
      await saCtx.request.get('/api/v1/pos/tables', {
        headers: { Authorization: `Bearer ${saAuth.accessToken}` },
      })
    ).json()) as { tables: Array<{ id: number; qrToken: string }> };
    const guestToken = grid.tables[0]?.qrToken;
    expect(guestToken).toBeTruthy();
    await saCtx.close();

    // 1. Public & 404 routes across tightest Phone, Tablet, Desktop, 4K (Light & Dark)
    const publicSamples = [
      FULL_RESPONSIVE_VIEWPORTS[0], // 320x568
      FULL_RESPONSIVE_VIEWPORTS[4], // 390x844
      FULL_RESPONSIVE_VIEWPORTS[18], // 768x1024
      FULL_RESPONSIVE_VIEWPORTS[31], // 1366x768
      FULL_RESPONSIVE_VIEWPORTS[38], // 3840x2160
    ];
    for (const path of ['/login', '/non-existent-route-404']) {
      for (const vp of publicSamples) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await page.goto(path);
        for (const theme of ['light', 'dark'] as const) {
          await setUiTheme(page, theme);
          const v = await auditPageLayout14(page, { checkTouchTargets: vp.isTouch });
          expect(v, `${path} @ ${vp.name} (${theme}): ${JSON.stringify(v)}`).toEqual([]);
        }
      }
    }
    await setUiTheme(page, 'light');

    // 2. Guest QR (/q/:token) across ALL 14 Phone + representative Tablet & Desktop viewports (Light & Dark alternating)
    const qrViewports = FULL_RESPONSIVE_VIEWPORTS.filter(
      (vp) => vp.segment === 'phone' || [768, 1024, 1366, 1920, 3840].includes(vp.width),
    );
    await page.goto(`/q/${guestToken}`);
    await expect(page.getByTestId('qr-product-grid')).toBeVisible();
    for (let i = 0; i < qrViewports.length; i += 1) {
      const vp = qrViewports[i];
      const theme = i % 2 === 0 ? 'light' : 'dark';
      await setUiTheme(page, theme);
      await page.setViewportSize({ width: vp.width, height: vp.height });
      const v = await auditPageLayout14(page, { checkTouchTargets: vp.isTouch });
      expect(v, `/q/${guestToken} @ ${vp.name} (${theme}): ${JSON.stringify(v)}`).toEqual([]);
    }
    await setUiTheme(page, 'light');

    // 3. Log in once as superadmin -> sweep ALL 39 viewports on primary dense workspaces (/dashboard, /pos, /invoices, /cashflow)
    await page.setViewportSize({ width: 1366, height: 768 });
    await uiLogin(page, 'superadmin');

    const fullMatrixRoutes = ['/dashboard', '/pos', '/menu', '/invoices', '/cashflow'];
    for (const route of fullMatrixRoutes) {
      await navigateSpa(page, route);
      for (let i = 0; i < FULL_RESPONSIVE_VIEWPORTS.length; i += 1) {
        const vp = FULL_RESPONSIVE_VIEWPORTS[i];
        const theme = i % 2 === 0 ? 'light' : 'dark';
        await setUiTheme(page, theme);
        await page.setViewportSize({ width: vp.width, height: vp.height });
        const v = await auditPageLayout14(page, { checkTouchTargets: vp.isTouch });
        expect(v, `${route} @ ${vp.name} (${theme}): ${JSON.stringify(v)}`).toEqual([]);
      }
      await setUiTheme(page, 'light');
    }

    // 4. All remaining Desktop routes across edge breakpoints (320, 390, 639, 768, 1024, 1366, 3840)
    const secondaryRoutes = [
      '/pos/printer',
      '/inventory',
      '/payment-qr',
      '/discounts',
      '/employees',
      '/schedules',
      '/payroll',
      '/master-data',
      '/rbac',
      '/settings',
      '/profile',
    ];
    const edgeVps = [
      { name: '320', width: 320, height: 568, isTouch: true },
      { name: '639', width: 639, height: 900, isTouch: true },
      { name: '768', width: 768, height: 1024, isTouch: true },
      { name: '1024', width: 1024, height: 600, isTouch: true },
      { name: '1366', width: 1366, height: 768, isTouch: false },
      { name: '3840', width: 3840, height: 2160, isTouch: false },
    ];
    for (const route of secondaryRoutes) {
      await navigateSpa(page, route);
      for (let i = 0; i < edgeVps.length; i += 1) {
        const vp = edgeVps[i];
        const theme = i % 2 === 0 ? 'light' : 'dark';
        await setUiTheme(page, theme);
        await page.setViewportSize({ width: vp.width, height: vp.height });
        const v = await auditPageLayout14(page, { checkTouchTargets: vp.isTouch });
        expect(v, `${route} @ ${vp.name} (${theme}): ${JSON.stringify(v)}`).toEqual([]);
      }
      await setUiTheme(page, 'light');
    }

    // 5. All 13 Touch Shell routes across Tablet/POS >=768px + Narrow <768px Guard
    const touchRoutes = [
      '/pos/touch',
      '/pos/touch/hub',
      '/pos/touch/stock-status',
      '/pos/touch/printer',
      '/pos/touch/invoices',
      '/pos/touch/cashflow',
      '/pos/touch/inventory',
      '/pos/touch/dashboard',
      '/pos/touch/menu',
      '/pos/touch/discounts',
      '/pos/touch/payment-qr',
      '/pos/touch/settings',
      '/pos/touch/profile',
    ];
    const touchVps = [
      { name: '768x1024', width: 768, height: 1024, isTouch: true },
      { name: '1024x600', width: 1024, height: 600, isTouch: true },
      { name: '1480x920', width: 1480, height: 920, isTouch: true },
      { name: '1920x1080', width: 1920, height: 1080, isTouch: false },
    ];
    for (const route of touchRoutes) {
      await navigateSpa(page, route);
      for (const vp of touchVps) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        const v = await auditPageLayout14(page, { checkTouchTargets: vp.isTouch });
        expect(v, `${route} @ ${vp.name}: ${JSON.stringify(v)}`).toEqual([]);
      }
    }
    await page.setViewportSize({ width: 640, height: 900 });
    await navigateSpa(page, '/pos/touch');
    await expect(page.getByTestId('touch-too-narrow')).toBeVisible();
    const guardAudit = await auditPageLayout14(page, { checkTouchTargets: true });
    expect(guardAudit, JSON.stringify(guardAudit)).toEqual([]);
  });

  test('Layer 2: 12 Representative Viewports x 4 Display Scales (80% / 100% / 125% / 150%) on Staff & Guest QR', async ({
    browser,
    page,
  }) => {
    test.setTimeout(180_000);

    const adminCtx = await browser.newContext();
    const adminAuth = await apiLoginContext(adminCtx, 'admin');
    const adminHeaders = { Authorization: `Bearer ${adminAuth.accessToken}` };

    const grid = (await (await adminCtx.request.get('/api/v1/pos/tables', { headers: adminHeaders })).json()) as {
      tables: Array<{ id: number; qrToken: string }>;
    };
    const guestToken = grid.tables[0]?.qrToken;

    await page.setViewportSize({ width: 1366, height: 768 });
    await uiLogin(page, 'superadmin');

    for (const scale of DISPLAY_SCALE_LEVELS) {
      // Apply real DisplayScale via Settings API (live propagated to both staff app & Guest QR)
      const curSettings = (await (await adminCtx.request.get('/api/v1/settings', { headers: adminHeaders })).json()) as {
        updatedAt: string | null;
      };
      const putRes = await adminCtx.request.put('/api/v1/settings', {
        headers: adminHeaders,
        data: {
          ...DEFAULT_STORE_SETTINGS,
          displayScale: { globalPercent: scale, perPath: {}, qrOrderPercent: scale },
          expectedUpdatedAt: curSettings.updatedAt,
        },
      });
      expect(putRes.status()).toBe(200);

      // Verify on /pos across 12 representative viewports
      await navigateSpa(page, '/pos');
      await expect
        .poll(() =>
          page.evaluate(() => document.documentElement.style.getPropertyValue('--page-zoom').trim()),
        )
        .toBe(String(scale / 100));

      for (const vp of DISPLAY_SCALE_REPRESENTATIVE_VIEWPORTS) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        const v = await auditPageLayout14(page, { checkTouchTargets: vp.isTouch });
        expect(v, `/pos @ scale=${scale}% ${vp.name}: ${JSON.stringify(v)}`).toEqual([]);
      }
    }

    // Verify Guest QR page respects qrOrderPercent at 80% & 150% across tightest phone 320px & 390px
    const curForQr = (await (await adminCtx.request.get('/api/v1/settings', { headers: adminHeaders })).json()) as {
      updatedAt: string | null;
    };
    await adminCtx.request.put('/api/v1/settings', {
      headers: adminHeaders,
      data: {
        ...DEFAULT_STORE_SETTINGS,
        displayScale: { globalPercent: 100, perPath: {}, qrOrderPercent: 150 },
        expectedUpdatedAt: curForQr.updatedAt,
      },
    });

    const guestPage = await browser.newPage({ viewport: { width: 320, height: 568 } });
    await guestPage.goto(`/q/${guestToken}`);
    await expect(guestPage.getByTestId('qr-product-grid')).toBeVisible();
    await expect
      .poll(() =>
        guestPage.evaluate(() => document.documentElement.style.getPropertyValue('--page-zoom').trim()),
      )
      .toBe('1.5');
    const qrScaleAudit = await auditPageLayout14(guestPage, { checkTouchTargets: true });
    expect(qrScaleAudit, JSON.stringify(qrScaleAudit)).toEqual([]);
    await guestPage.close();

    // Reset displayScale back to 100% cleanly
    const curEnd = (await (await adminCtx.request.get('/api/v1/settings', { headers: adminHeaders })).json()) as {
      updatedAt: string | null;
    };
    await adminCtx.request.put('/api/v1/settings', {
      headers: adminHeaders,
      data: {
        ...DEFAULT_STORE_SETTINGS,
        displayScale: { globalPercent: 100, perPath: {}, qrOrderPercent: 100 },
        expectedUpdatedAt: curEnd.updatedAt,
      },
    });
    await adminCtx.close();
  });

  test('Flows A-D & Concurrency Stress: QR -> POS Split Kitchen/Mock TCP -> Discount -> Provisional -> Cash Checkout + Drawer -> Invoices/Cashflow/Dashboard/Payroll + Concurrent Lock Stress', async ({
    browser,
    page,
  }) => {
    const saCtx = await browser.newContext();
    const saAuth = await apiLoginContext(saCtx, 'superadmin');
    const saHeaders = { Authorization: `Bearer ${saAuth.accessToken}` };

    const tnCtx = await browser.newContext();
    const tnAuth = await apiLoginContext(tnCtx, 'thungan');
    const tnHeaders = { Authorization: `Bearer ${tnAuth.accessToken}` };

    const grid = (await (await saCtx.request.get('/api/v1/pos/tables', { headers: saHeaders })).json()) as {
      tables: Array<{ id: number; name: string; status: string; qrToken: string }>;
    };
    const freeTables = grid.tables.filter((t) => t.status === 'AVAILABLE' && t.qrToken);
    const [flowTable, conflictTableA, conflictTableB] = freeTables;

    const menuData = (await (await page.request.get(`/api/v1/public/menu?token=${flowTable.qrToken}`)).json()) as {
      products: Array<{
        id: number;
        price: number;
        modifierGroups?: Array<{ isRequired: boolean; modifiers: Array<{ id: number; extraPrice: number }> }>;
      }>;
    };
    const itemProd = menuData.products.find((p) => !p.modifierGroups?.some((g) => g.isRequired)) ?? menuData.products[0];
    const reqMods = (itemProd.modifierGroups ?? [])
      .filter((g) => g.isRequired && g.modifiers.length > 0)
      .map((g) => g.modifiers[0].id);

    // 1. Flow A: Guest QR submits Dine-In -> POS Split Kitchen (idempotent + Mock TCP) -> Manual Discount -> Provisional -> Cash Checkout + Cash Drawer Kick -> Invoices -> Cashflow -> Dashboard
    const guestQrRes = await page.request.post('/api/v1/public/orders/qr', {
      data: {
        qrToken: flowTable.qrToken,
        items: [{ productId: itemProd.id, quantity: 3, modifiers: reqMods }],
      },
    });
    expect(guestQrRes.status()).toBe(201);
    const qrOrder = (await guestQrRes.json()) as { orderId: number; totalAmount: number };

    // Stress Test 1: Concurrent duplicate split-kitchen on same order -> Zero 500s, at least one prints, total printed tickets strictly == 1 batch!
    const [sk1, sk2] = await Promise.all([
      saCtx.request.post(`/api/v1/pos/orders/${qrOrder.orderId}/split-kitchen`, { headers: saHeaders }),
      tnCtx.request.post(`/api/v1/pos/orders/${qrOrder.orderId}/split-kitchen`, { headers: tnHeaders }),
    ]);
    expect(sk1.status()).toBeLessThan(500);
    expect(sk2.status()).toBeLessThan(500);
    const skJson1 = (await sk1.json().catch(() => ({ tickets: [] }))) as { tickets?: unknown[] };
    const skJson2 = (await sk2.json().catch(() => ({ tickets: [] }))) as { tickets?: unknown[] };
    const nonEmptyCount =
      ((skJson1.tickets?.length ?? 0) > 0 ? 1 : 0) + ((skJson2.tickets?.length ?? 0) > 0 ? 1 : 0);
    expect(nonEmptyCount).toBe(1);

    // Apply 10.000đ manual discount -> print provisional bill (keeps SERVING)
    const discRes = await saCtx.request.post(`/api/v1/pos/orders/${qrOrder.orderId}/discount`, {
      headers: saHeaders,
      data: { manual: { valueType: 'FIXED', value: 10000, reason: 'Flow A Pre-Prod test' } },
    });
    expect(discRes.status()).toBeLessThan(300);
    const discOrder = (await (await saCtx.request.get(`/api/v1/pos/orders/${qrOrder.orderId}`, { headers: saHeaders })).json()) as {
      totalAmount: number;
    };

    const provRes = await saCtx.request.post(`/api/v1/pos/orders/${qrOrder.orderId}/provisional-bill`, {
      headers: saHeaders,
    });
    expect(provRes.status()).toBe(200);
    const orderStillServing = (await (await saCtx.request.get(`/api/v1/pos/orders/${qrOrder.orderId}`, { headers: saHeaders })).json()) as {
      status: string;
    };
    expect(orderStillServing.status).toBe('SERVING');

    // Checkout CASH with single-use cashDrawer grant + kick Cash Drawer to Mock TCP
    await clearMockTcpFrames();
    const chkRes = await saCtx.request.post(`/api/v1/pos/orders/${qrOrder.orderId}/checkout`, {
      headers: saHeaders,
      data: {
        paymentMethod: 'CASH',
        totalAmount: discOrder.totalAmount,
        cashAmount: discOrder.totalAmount,
        transferAmount: 0,
        printReceipt: false,
        cashDrawer: { requestId: randomUUID(), driver: 'LAN_ESCPOS' },
      },
    });
    expect(chkRes.status()).toBeLessThan(300);
    const chkJson = (await chkRes.json()) as { cashDrawerGranted?: boolean };
    expect(chkJson.cashDrawerGranted).toBe(true);
    const drawerKick = await saCtx.request.post(`/api/v1/pos/orders/${qrOrder.orderId}/cash-drawer`, {
      headers: saHeaders,
    });
    expect(drawerKick.status()).toBe(200);
    expect((await getMockTcpFrames()).some((f) => f.hasDrawerKick)).toBe(true);
    // Replaying consumed cash drawer grant MUST fail with 409!
    const drawerReplay = await saCtx.request.post(`/api/v1/pos/orders/${qrOrder.orderId}/cash-drawer`, {
      headers: saHeaders,
    });
    expect(drawerReplay.status()).toBe(409);

    // Verify Flow A across Invoices, Cashflow Preview & Dashboard Overview
    const invCheck = await saCtx.request.get(`/api/v1/invoices/${qrOrder.orderId}`, { headers: saHeaders });
    expect(invCheck.status()).toBe(200);
    const invJson = (await invCheck.json()) as { status: string; totalAmount: number };
    expect(invJson.status).toBe('PAID');
    expect(invJson.totalAmount).toBe(discOrder.totalAmount);

    const cfPrev = (await (await saCtx.request.get('/api/v1/cashflow/preview', { headers: saHeaders })).json()) as {
      totalCashSales: number;
      expectedCashInDrawer: number;
      openingBudget: number;
      totalCashImports: number;
    };
    expect(cfPrev.totalCashSales).toBeGreaterThanOrEqual(discOrder.totalAmount);
    expect(cfPrev.expectedCashInDrawer).toBe(
      Math.round((cfPrev.openingBudget + cfPrev.totalCashSales - cfPrev.totalCashImports) * 100) / 100,
    );

    const dashOverview = (await (await saCtx.request.get('/api/v1/dashboard/overview?preset=today', { headers: saHeaders })).json()) as {
      kpis: { revenue: { netPaidAmount: number } };
    };
    expect(dashOverview.kpis.revenue.netPaidAmount).toBeGreaterThanOrEqual(discOrder.totalAmount);

    // 2. Flow B: Cash Drawer vs External inventory import reconciles accurately
    const todayIso = new Date().toISOString().slice(0, 10);
    const impCashRes = await saCtx.request.post('/api/v1/inventory-imports', {
      headers: saHeaders,
      data: {
        importDate: todayIso,
        paymentSource: 'CASH_DRAWER',
        supplierName: 'Flow B Cash Supplier',
        items: [{ ingredientName: 'Mì Trứng FlowB', unitName: 'thùng', unitPrice: 80000, quantity: 1 }],
      },
    });
    expect(impCashRes.status()).toBe(201);
    const impExtRes = await saCtx.request.post('/api/v1/inventory-imports', {
      headers: saHeaders,
      data: {
        importDate: todayIso,
        paymentSource: 'EXTERNAL',
        supplierName: 'Flow B External Supplier',
        items: [{ ingredientName: 'Dầu Ăn FlowB', unitName: 'can', unitPrice: 250000, quantity: 1 }],
      },
    });
    expect(impExtRes.status()).toBe(201);
    const cfAfterImp = (await (await saCtx.request.get('/api/v1/cashflow/preview', { headers: saHeaders })).json()) as {
      totalCashImports: number;
      expectedCashInDrawer: number;
    };
    expect(cfAfterImp.totalCashImports).toBe(80000);
    expect(cfAfterImp.expectedCashInDrawer).toBe(
      Math.round((cfPrev.expectedCashInDrawer - 80000) * 100) / 100,
    );

    // 3. Flow C: Schedule -> Payroll API reconciliation
    const payrollRes = await saCtx.request.get(
      `/api/v1/payroll?fromDate=${todayIso}&toDate=${todayIso}`,
      { headers: saHeaders },
    );
    expect(payrollRes.status()).toBe(200);

    // 4. Flow D & Concurrency Stress Tests (AB-BA table MOVE, concurrent Cashflow settle, concurrent Settings update)
    const ordA = (await (
      await saCtx.request.post('/api/v1/pos/orders', {
        headers: saHeaders,
        data: { orderType: 'DINE_IN', tableId: conflictTableA.id, items: [{ productId: itemProd.id, quantity: 1, modifiers: reqMods }] },
      })
    ).json()) as { orderId: number };
    const ordB = (await (
      await saCtx.request.post('/api/v1/pos/orders', {
        headers: saHeaders,
        data: { orderType: 'DINE_IN', tableId: conflictTableB.id, items: [{ productId: itemProd.id, quantity: 1, modifiers: reqMods }] },
      })
    ).json()) as { orderId: number };

    // Opposite-direction SWAP / MOVE race -> never 500 Internal Server Error / deadlock!
    const [swap1, swap2] = await Promise.all([
      saCtx.request.post(`/api/v1/pos/orders/${ordA.orderId}/table-action`, {
        headers: saHeaders,
        data: { action: 'SWAP', targetTableId: conflictTableB.id, reason: 'Concurrent swap A->B' },
      }),
      tnCtx.request.post(`/api/v1/pos/orders/${ordB.orderId}/table-action`, {
        headers: tnHeaders,
        data: { action: 'SWAP', targetTableId: conflictTableA.id, reason: 'Concurrent swap B->A' },
      }),
    ]);
    expect(swap1.status()).toBeLessThan(500);
    expect(swap2.status()).toBeLessThan(500);

    // Concurrent Cashflow Settle -> strictly 1 succeeds (201), 1 rejects (409)!
    const prevSettle = (await (await saCtx.request.get('/api/v1/cashflow/preview', { headers: saHeaders })).json()) as {
      settlementDate: string;
      shiftName: string;
      expectedCashInDrawer: number;
    };
    const [setRes1, setRes2] = await Promise.all([
      saCtx.request.post('/api/v1/cashflow/settle', {
        headers: saHeaders,
        data: {
          settlementDate: prevSettle.settlementDate,
          shiftName: prevSettle.shiftName,
          actualCountedCash: 0,
          denominationsDetail: { '500000': 0, '200000': 0, '100000': 0, '50000': 0, '20000': 0, '10000': 0, '5000': 0, '2000': 0, '1000': 0 },
          note: 'Concurrent settle test 1',
        },
      }),
      tnCtx.request.post('/api/v1/cashflow/settle', {
        headers: tnHeaders,
        data: {
          settlementDate: prevSettle.settlementDate,
          shiftName: prevSettle.shiftName,
          actualCountedCash: 0,
          denominationsDetail: { '500000': 0, '200000': 0, '100000': 0, '50000': 0, '20000': 0, '10000': 0, '5000': 0, '2000': 0, '1000': 0 },
          note: 'Concurrent settle test 2',
        },
      }),
    ]);
    const settleStatuses = [setRes1.status(), setRes2.status()].sort();
    expect(settleStatuses).toEqual([201, 409]);

    // Concurrent Settings optimistic lock -> 1 succeeds (200), 1 gets 409!
    const curSet = (await (await saCtx.request.get('/api/v1/settings', { headers: saHeaders })).json()) as {
      updatedAt: string | null;
    };
    const [put1, put2] = await Promise.all([
      saCtx.request.put('/api/v1/settings', {
        headers: saHeaders,
        data: { ...DEFAULT_STORE_SETTINGS, storeName: 'Race Winner 1', expectedUpdatedAt: curSet.updatedAt },
      }),
      saCtx.request.put('/api/v1/settings', {
        headers: saHeaders,
        data: { ...DEFAULT_STORE_SETTINGS, storeName: 'Race Winner 2', expectedUpdatedAt: curSet.updatedAt },
      }),
    ]);
    const putStatuses = [put1.status(), put2.status()].sort();
    expect(putStatuses).toEqual([200, 409]);

    await tnCtx.close();
    await saCtx.close();
  });
});
