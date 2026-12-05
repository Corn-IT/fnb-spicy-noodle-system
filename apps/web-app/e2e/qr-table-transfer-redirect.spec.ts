import { ErrorCodes } from '@fnb/shared';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';

import { setupMockApi } from './fixtures/api-mock';
import { apiLoginContext, uiLogin } from './utils/real-stack-helpers';

const BAN01_TOKEN = '1'.repeat(64);
const BAN02_TOKEN = '2'.repeat(64);
const BAN04_TOKEN = '4'.repeat(64);
const SESS_BAN02 = 'a'.repeat(64);
const SESS_BAN04 = 'b'.repeat(64);
const SESS_BAN01 = 'c'.repeat(64);

test.describe('QR table transfer URL redirect & session isolation (mocked)', () => {
  test('redirects sleeping tab multi-hop via public/menu.redirect, handles 409 QR_SESSION_REDIRECTED submit race with cart preserved, and keeps old table URL clean for new guests', async ({
    browser,
    page,
  }) => {
    await setupMockApi(page, { authenticated: false });

    const menuProduct = {
      id: 1,
      name: 'Mì Cay Bò Mỹ',
      subtitle: null,
      categoryId: 1,
      categoryName: 'Mì Cay',
      price: 49000,
      station: 'BEP_NAU',
      isAvailable: true,
      imageUrl: null,
      sortOrder: 1,
      modifierGroups: [],
      comboItems: [],
    };

    let ban04MergedIntoBan01 = false;
    let submitCount = 0;

    await page.route('**/api/v1/public/menu**', async (route) => {
      const url = new URL(route.request().url());
      const token = url.searchParams.get('token');
      const activeOrderId = url.searchParams.get('activeOrderId');
      const guestHeader = route.request().headers()['x-qr-guest-session'];

      if (token === BAN02_TOKEN && activeOrderId === '200' && guestHeader === SESS_BAN02) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            orderMode: 'DINE_IN',
            table: { tableId: 2, tableName: 'Bàn 02', status: 'AVAILABLE', activeOrderId: null },
            stations: [{ id: 1, code: 'BEP_NAU', name: 'Bếp Nấu', sortOrder: 1 }],
            categories: [{ id: 1, code: 'MI', name: 'Mì Cay', stationCode: 'BEP_NAU', sortOrder: 1 }],
            activeOrder: null,
            redirect: {
              targetQrToken: BAN04_TOKEN,
              targetOrderMode: 'DINE_IN',
              targetOrderId: 200,
              targetTableLabel: 'Bàn 04',
              guestSessionToken: SESS_BAN04,
            },
            products: [menuProduct],
            updatedAt: new Date().toISOString(),
          }),
        });
      }

      if (token === BAN04_TOKEN) {
        if (ban04MergedIntoBan01) {
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              orderMode: 'DINE_IN',
              table: { tableId: 4, tableName: 'Bàn 04', status: 'AVAILABLE', activeOrderId: null },
              stations: [{ id: 1, code: 'BEP_NAU', name: 'Bếp Nấu', sortOrder: 1 }],
              categories: [{ id: 1, code: 'MI', name: 'Mì Cay', stationCode: 'BEP_NAU', sortOrder: 1 }],
              activeOrder: null,
              products: [menuProduct],
              updatedAt: new Date().toISOString(),
            }),
          });
        }
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            orderMode: 'DINE_IN',
            table: { tableId: 4, tableName: 'Bàn 04', status: 'OCCUPIED', activeOrderId: 200 },
            stations: [{ id: 1, code: 'BEP_NAU', name: 'Bếp Nấu', sortOrder: 1 }],
            categories: [{ id: 1, code: 'MI', name: 'Mì Cay', stationCode: 'BEP_NAU', sortOrder: 1 }],
            guestSessionToken: SESS_BAN04,
            activeOrder: {
              orderId: 200,
              orderCode: 'HD-200',
              status: 'SERVING',
              totalAmount: 49000,
              tableLabel: 'Bàn 04',
              items: [{
                id: 1, productId: 1, productName: 'Mì Cay Bò Mỹ', quantity: 1, unitPrice: 49000, lineTotal: 49000,
                batchNo: 1, kitchenStatus: 'PRINTED', itemNote: null, modifiers: [], createdAt: new Date().toISOString(),
              }],
              createdAt: new Date().toISOString(),
            },
            products: [menuProduct],
            updatedAt: new Date().toISOString(),
          }),
        });
      }

      if (token === BAN01_TOKEN) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            orderMode: 'DINE_IN',
            table: { tableId: 1, tableName: 'Bàn 01', status: 'OCCUPIED', activeOrderId: 100 },
            stations: [{ id: 1, code: 'BEP_NAU', name: 'Bếp Nấu', sortOrder: 1 }],
            categories: [{ id: 1, code: 'MI', name: 'Mì Cay', stationCode: 'BEP_NAU', sortOrder: 1 }],
            guestSessionToken: SESS_BAN01,
            activeOrder: {
              orderId: 100,
              orderCode: 'HD-100',
              status: 'SERVING',
              totalAmount: 98000,
              tableLabel: 'Bàn 01',
              items: [{
                id: 2, productId: 1, productName: 'Mì Cay Bò Mỹ', quantity: 2, unitPrice: 49000, lineTotal: 98000,
                batchNo: 1, kitchenStatus: 'PRINTED', itemNote: null, modifiers: [], createdAt: new Date().toISOString(),
              }],
              createdAt: new Date().toISOString(),
            },
            products: [menuProduct],
            updatedAt: new Date().toISOString(),
          }),
        });
      }

      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          orderMode: 'DINE_IN',
          table: { tableId: 2, tableName: 'Bàn 02', status: 'AVAILABLE', activeOrderId: null },
          stations: [{ id: 1, code: 'BEP_NAU', name: 'Bếp Nấu', sortOrder: 1 }],
          categories: [{ id: 1, code: 'MI', name: 'Mì Cay', stationCode: 'BEP_NAU', sortOrder: 1 }],
          activeOrder: null,
          products: [menuProduct],
          updatedAt: new Date().toISOString(),
        }),
      });
    });

    await page.route('**/api/v1/public/orders/qr', async (route) => {
      submitCount += 1;
      const body = route.request().postDataJSON() as { qrToken: string; activeOrderId?: number };
      if (body.qrToken === BAN04_TOKEN) {
        return route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({
            statusCode: 409,
            error: 'Conflict',
            code: ErrorCodes.QR_SESSION_REDIRECTED,
            message: 'Đơn hàng của bạn vừa được chuyển sang Bàn 01. Vui lòng bấm Gửi lại để xác nhận.',
            details: {
              redirect: {
                targetQrToken: BAN01_TOKEN,
                targetOrderMode: 'DINE_IN',
                targetOrderId: 100,
                targetTableLabel: 'Bàn 01',
                guestSessionToken: SESS_BAN01,
              },
            },
          }),
        });
      }
      return route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({
          orderId: 100,
          activeOrderId: 100,
          orderCode: 'HD-100',
          guestSessionToken: SESS_BAN01,
          currentTableLabel: 'Bàn 01',
          status: 'SERVING',
          batchNo: 2,
          totalAmount: 147000,
        }),
      });
    });

    // Seed sleeping tab session on Bàn 02 before visiting /q/ban02
    await page.addInitScript(
      ({ ban02, sessBan02 }) => {
        if (!sessionStorage.getItem('seeded_once')) {
          sessionStorage.setItem('seeded_once', '1');
          sessionStorage.setItem(
            `fnb_qr_session_${ban02}`,
            JSON.stringify({
              activeOrderId: 200,
              guestSessionToken: sessBan02,
              currentTableLabel: 'Bàn 02',
              orderMode: 'DINE_IN',
            }),
          );
          // Also seed legacy localStorage that must be purged
          localStorage.setItem(
            `fnb_qr_session_${ban02}`,
            JSON.stringify({ activeOrderId: 200, currentTableLabel: 'Bàn 02' }),
          );
        }
      },
      { ban02: BAN02_TOKEN, sessBan02: SESS_BAN02 },
    );

    await page.goto(`/q/${BAN02_TOKEN}`);

    // Automatically redirects URL to Bàn 04
    await expect(page).toHaveURL(new RegExp(`/q/${BAN04_TOKEN}$`));
    await expect(page.getByTestId('qr-table-header')).toHaveText('Bàn 04');

    // Old Bàn 02 storage cleared
    const storageCheck = await page.evaluate((ban02) => ({
      sessionOld: sessionStorage.getItem(`fnb_qr_session_${ban02}`),
      localOld: localStorage.getItem(`fnb_qr_session_${ban02}`),
    }), BAN02_TOKEN);
    expect(storageCheck.sessionOld).toBeNull();
    expect(storageCheck.localOld).toBeNull();

    // Add 1 item on Bàn 04, then simulate Bàn 04 merged into Bàn 01 right as guest clicks Submit
    await page.locator('[data-testid^="qr-product-card-"] button').first().click();
    await expect(page.getByTestId('modifier-selector-sheet')).toBeVisible();
    await page.getByTestId('confirm-modifier-btn').click();
    await expect(page.getByTestId('modifier-selector-sheet')).toBeHidden();
    ban04MergedIntoBan01 = true;
    await page.getByTestId('qr-submit-order-btn').click();

    // 409 QR_SESSION_REDIRECTED redirects to Bàn 01, keeps cart, and lets user re-submit cleanly
    await expect(page).toHaveURL(new RegExp(`/q/${BAN01_TOKEN}$`));
    await expect(page.getByTestId('qr-table-header')).toHaveText('Bàn 01');
    await expect(page.getByTestId('qr-realtime-notice-stack')).toContainText('Bàn 01');

    // Cart sheet opened with preserved item; submit again to Bàn 01
    await expect(page.getByTestId('qr-cart-submit-btn')).toBeVisible();
    await page.getByTestId('qr-cart-submit-btn').click();
    await expect.poll(() => submitCount).toBe(2);

    // A completely fresh guest scanning /q/ban02 in a new browser context gets clean Bàn 02 AVAILABLE
    const freshContext = await browser.newContext();
    const freshPage = await freshContext.newPage();
    await setupMockApi(freshPage, { authenticated: false });
    await freshPage.route('**/api/v1/public/menu**', async (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          orderMode: 'DINE_IN',
          table: { tableId: 2, tableName: 'Bàn 02', status: 'AVAILABLE', activeOrderId: null },
          stations: [],
          categories: [],
          activeOrder: null,
          products: [menuProduct],
          updatedAt: new Date().toISOString(),
        }),
      }),
    );
    await freshPage.goto(`/q/${BAN02_TOKEN}`);
    await expect(freshPage.getByTestId('qr-table-header')).toHaveText('Bàn 02');
    await expect(freshPage.getByTestId('qr-placed-orders-bar')).toHaveCount(0);
    await freshContext.close();
  });
});

test.describe('@real QR table transfer full-stack E2E (Postgres + Socket.io + POS + Guest)', () => {
  test.skip(
    process.env.E2E_REAL_ISOLATED !== '1',
    'Requires an isolated seeded database, running API/Web servers, and E2E_REAL_ISOLATED=1',
  );
  test.setTimeout(180_000);

  async function addFirstSimpleProductAndSubmit(page: Page) {
    const firstCardBtn = page.locator('[data-testid^="qr-product-card-"] button').first();
    await expect(firstCardBtn).toBeVisible();
    await firstCardBtn.click();
    const sheet = page.getByTestId('modifier-selector-sheet');
    if (await sheet.isVisible({ timeout: 500 }).catch(() => false)) {
      const opt = sheet.locator('[data-testid^="modifier-option-"]').first();
      if (await opt.isVisible().catch(() => false)) {
        await opt.click();
      }
      await page.getByTestId('confirm-modifier-btn').click();
      await expect(sheet).toBeHidden();
    }
    const submitPromise = page.waitForResponse(
      (res) => res.url().includes('/api/v1/public/orders/qr') && res.request().method() === 'POST',
    );
    await page.getByTestId('qr-submit-order-btn').click();
    const res = await submitPromise;
    return res;
  }

  async function cleanupCreatedOrders(
    adminCtx: BrowserContext,
    token: string,
    orderIds: number[],
  ) {
    const headers = { Authorization: `Bearer ${token}` };
    for (const orderId of [...new Set(orderIds)]) {
      try {
        const detailRes = await adminCtx.request.get(`/api/v1/pos/orders/${orderId}`, { headers });
        if (!detailRes.ok()) continue;
        const detail = (await detailRes.json()) as { status: string };
        if (detail.status === 'PENDING' || detail.status === 'SERVING') {
          await adminCtx.request.post(`/api/v1/pos/orders/${orderId}/cancel`, {
            headers,
            data: { voidReason: 'Dọn dữ liệu kiểm thử E2E' },
          });
        }
      } catch {
        // Best-effort cleanup
      }
    }
  }

  test('covers full Bàn 2 -> MOVE -> Bàn 4 -> MERGE -> Bàn 1, sleeping tab wakeup, submit race, SWAP, TO_TAKEAWAY, and TAKEAWAY -> MOVE', async ({
    browser,
    baseURL,
  }) => {
    const origin = baseURL ?? 'http://127.0.0.1:5173';
    const adminCtx = await browser.newContext({ baseURL: origin });
    const createdOrderIds: number[] = [];
    let adminAccessToken: string | null = null;

    try {
      const adminAuth = await apiLoginContext(adminCtx, 'superadmin');
      adminAccessToken = adminAuth.accessToken;
      const authHeaders = { Authorization: `Bearer ${adminAccessToken}` };

      // Ensure QR Wi-Fi/GPS security is off for test devices
      await adminCtx.request.put('/api/v1/pos/qr-security-config', {
        headers: authHeaders,
        data: {
          wifiProtectionEnabled: false,
          autoSyncPosIp: true,
          allowedWifiIps: [],
          wifiSsid: '',
          wifiPassword: '',
          geoProtectionEnabled: false,
          shopLatitude: null,
          shopLongitude: null,
          geoRadiusMeters: 200,
          applySecurityToTakeaway: false,
        },
      });

      const gridRes = await adminCtx.request.get('/api/v1/pos/tables', { headers: authHeaders });
      expect(gridRes.ok()).toBeTruthy();
      const grid = (await gridRes.json()) as {
        tables: Array<{ id: number; name: string; status: string; qrToken: string }>;
        takeawayQrToken: string;
      };
      const freeTables = grid.tables.filter((t) => t.status === 'AVAILABLE' && t.qrToken);
      expect(freeTables.length).toBeGreaterThanOrEqual(6);
      const [t1, t2, t4, t5, t6, t7] = freeTables;
      const takeawayToken = grid.takeawayQrToken;

      const menuRes = await adminCtx.request.get(`/api/v1/public/menu?token=${t1.qrToken}`);
      const menu = (await menuRes.json()) as {
        products: Array<{
          id: number;
          modifierGroups?: Array<{ id: number; isRequired: boolean; modifiers: Array<{ id: number }> }>;
        }>;
      };
      const simpleProd = menu.products.find((p) => !p.modifierGroups?.some((g) => g.isRequired)) ?? menu.products[0]!;
      const reqMods = (simpleProd.modifierGroups ?? [])
        .filter((g) => g.isRequired && g.modifiers.length > 0)
        .map((g) => ({ groupId: g.id, modifierId: g.modifiers[0]!.id }));

      // =====================================================================
      // SCENARIO 1: Bàn 2 -> MOVE -> Bàn 4 -> MERGE -> Bàn 1 (Exact user bug)
      // =====================================================================
      const guestACtx = await browser.newContext({ baseURL: origin, viewport: { width: 390, height: 844 } });
      const guestAPage = await guestACtx.newPage();

      // Open a second sleeping tab on Bàn 2 (will go offline before transfers)
      const sleepingCtx = await browser.newContext({ baseURL: origin, viewport: { width: 390, height: 844 } });
      const sleepingPage = await sleepingCtx.newPage();

      // Customer A scans Bàn 2 & submits order
      await guestAPage.goto(`/q/${t2.qrToken}`);
      await expect(guestAPage.getByTestId('qr-table-header')).toHaveText(t2.name);
      const submit2Res = await addFirstSimpleProductAndSubmit(guestAPage);
      expect(submit2Res.status()).toBe(201);
      const order2 = (await submit2Res.json()) as { orderId: number };
      createdOrderIds.push(order2.orderId);

      // Verify DINE_IN session lives in sessionStorage AND a 4h HMAC pointer is persisted in localStorage
      const storageOnBan2 = await guestAPage.evaluate((tok) => ({
        session: sessionStorage.getItem(`fnb_qr_session_${tok}`),
        local: localStorage.getItem(`fnb_qr_session_${tok}`),
      }), t2.qrToken);
      expect(storageOnBan2.session).toContain(String(order2.orderId));
      expect(storageOnBan2.local).toContain(String(order2.orderId));
      expect(storageOnBan2.local).toContain('"savedAt":');

      // Sleeping tab joins Bàn 2 while order2 is active, then goes offline
      await sleepingPage.goto(`/q/${t2.qrToken}`);
      await expect(sleepingPage.getByTestId('qr-placed-orders-bar')).toBeVisible();
      await sleepingCtx.setOffline(true);

      // Force-closed phone tab simulation: captures localStorage pointer then closes context completely
      const forceCloseSeedCtx = await browser.newContext({ baseURL: origin, viewport: { width: 390, height: 844 } });
      const forceCloseSeedPage = await forceCloseSeedCtx.newPage();
      await forceCloseSeedPage.goto(`/q/${t2.qrToken}`);
      await expect(forceCloseSeedPage.getByTestId('qr-placed-orders-bar')).toBeVisible();
      const capturedLocalPointer = await forceCloseSeedPage.evaluate(
        (tok) => localStorage.getItem(`fnb_qr_session_${tok}`),
        t2.qrToken,
      );
      expect(capturedLocalPointer).toContain(String(order2.orderId));
      await forceCloseSeedCtx.close();

      // Cashier approves order2 and logs into /pos UI to verify POS grid state
      await adminCtx.request.post(`/api/v1/pos/orders/${order2.orderId}/approve`, {
        headers: authHeaders,
        data: { approved: true },
      });

      const posCtx = await browser.newContext({ baseURL: origin, viewport: { width: 1366, height: 768 } });
      const posPage = await posCtx.newPage();
      await uiLogin(posPage, 'thungan');
      if (!posPage.url().endsWith('/pos')) {
        await posPage.goto('/pos');
      }
      await expect(posPage.getByTestId(`table-card-${t2.id}`)).toBeVisible();

      // Cashier MOVEs Bàn 2 -> Bàn 4
      const move2to4 = await adminCtx.request.post(`/api/v1/pos/orders/${order2.orderId}/table-action`, {
        headers: authHeaders,
        data: { action: 'MOVE', targetTableId: t4.id, reason: 'E2E Move 2->4' },
      });
      expect(move2to4.ok()).toBeTruthy();
      await expect(posPage.getByTestId(`table-card-${t2.id}`)).toContainText(/Trống/i, { timeout: 10_000 });
      await expect(posPage.getByTestId(`table-card-${t4.id}`)).toHaveClass(/bg-rose-600/, { timeout: 10_000 });
      await expect(posPage.getByTestId(`table-card-${t4.id}`)).toContainText(/đ/i, { timeout: 10_000 });

      // Guest A automatically redirects URL to Bàn 4!
      await expect(guestAPage).toHaveURL(new RegExp(`/q/${t4.qrToken}$`), { timeout: 10_000 });
      await expect(guestAPage.getByTestId('qr-table-header')).toHaveText(t4.name);

      // Refresh on Bàn 4 stays cleanly on Bàn 4
      await guestAPage.reload();
      await expect(guestAPage.getByTestId('qr-table-header')).toHaveText(t4.name);

      // New guest scanning /q/ban02 sees Bàn 02 AVAILABLE and can place a brand new order!
      const freshBan2Ctx = await browser.newContext({ baseURL: origin, viewport: { width: 390, height: 844 } });
      const freshBan2Page = await freshBan2Ctx.newPage();
      await freshBan2Page.goto(`/q/${t2.qrToken}`);
      await expect(freshBan2Page.getByTestId('qr-table-header')).toHaveText(t2.name);
      await expect(freshBan2Page.getByTestId('qr-placed-orders-bar')).toHaveCount(0);
      const freshSubmit2 = await addFirstSimpleProductAndSubmit(freshBan2Page);
      expect(freshSubmit2.status()).toBe(201);
      const newOrderAtBan2 = (await freshSubmit2.json()) as { orderId: number };
      expect(newOrderAtBan2.orderId).not.toBe(order2.orderId);
      createdOrderIds.push(newOrderAtBan2.orderId);
      await freshBan2Ctx.close();

      // Cancel that temporary order at Bàn 2 so Bàn 2 returns to AVAILABLE
      await adminCtx.request.post(`/api/v1/pos/orders/${newOrderAtBan2.orderId}/cancel`, {
        headers: authHeaders,
        data: { voidReason: 'E2E test cleanup ban 2' },
      });

      // Now create an order on Bàn 1 (via POS API) and MERGE Bàn 4 -> Bàn 1
      const createBan1Res = await adminCtx.request.post('/api/v1/pos/orders', {
        headers: authHeaders,
        data: {
          orderType: 'DINE_IN',
          tableId: t1.id,
          items: [{ productId: simpleProd.id, quantity: 1, modifiers: reqMods }],
        },
      });
      expect(createBan1Res.ok()).toBeTruthy();
      const order1 = (await createBan1Res.json()) as { orderId: number };
      createdOrderIds.push(order1.orderId);

      // Add an item to Guest A's cart on Bàn 4 before MERGE to verify cart migration
      await guestAPage.locator('[data-testid^="qr-product-card-"] button').first().click();
      const modSheet = guestAPage.getByTestId('modifier-selector-sheet');
      if (await modSheet.isVisible({ timeout: 400 }).catch(() => false)) {
        const opt = modSheet.locator('[data-testid^="modifier-option-"]').first();
        if (await opt.isVisible().catch(() => false)) await opt.click();
        await guestAPage.getByTestId('confirm-modifier-btn').click();
      }

      const merge4to1 = await adminCtx.request.post(`/api/v1/pos/orders/${order2.orderId}/table-action`, {
        headers: authHeaders,
        data: { action: 'MERGE', targetTableId: t1.id, reason: 'E2E Merge 4->1' },
      });
      expect(merge4to1.ok()).toBeTruthy();

      // Guest A automatically redirects URL to Bàn 1 AND keeps their draft cart item!
      await expect(guestAPage).toHaveURL(new RegExp(`/q/${t1.qrToken}$`), { timeout: 10_000 });
      await expect(guestAPage.getByTestId('qr-table-header')).toHaveText(t1.name);
      await expect(guestAPage.getByTestId('qr-submit-order-btn')).toBeVisible();

      // Fresh customer scanning /q/ban04 AND /q/ban02 both see empty AVAILABLE tables!
      const freshCheckCtx = await browser.newContext({ baseURL: origin, viewport: { width: 390, height: 844 } });
      const freshCheckPage = await freshCheckCtx.newPage();
      await freshCheckPage.goto(`/q/${t4.qrToken}`);
      await expect(freshCheckPage.getByTestId('qr-table-header')).toHaveText(t4.name);
      await expect(freshCheckPage.getByTestId('qr-placed-orders-bar')).toHaveCount(0);
      await freshCheckPage.goto(`/q/${t2.qrToken}`);
      await expect(freshCheckPage.getByTestId('qr-table-header')).toHaveText(t2.name);
      await expect(freshCheckPage.getByTestId('qr-placed-orders-bar')).toHaveCount(0);
      await freshCheckCtx.close();

      // =====================================================================
      // SCENARIO 2: Sleeping tab on Bàn 2 wakes up after 2 hops (2 -> 4 -> 1)
      // =====================================================================
      await sleepingCtx.setOffline(false);
      await sleepingPage.reload();
      await expect(sleepingPage).toHaveURL(new RegExp(`/q/${t1.qrToken}$`), { timeout: 12_000 });
      await expect(sleepingPage.getByTestId('qr-table-header')).toHaveText(t1.name);

      // =====================================================================
      // SCENARIO 2B: Force-closed phone browser (sessionStorage empty, localStorage kept)
      // reopens /q/ban02 after 2 -> 4 -> 1 -> redirects straight to Bàn 1 and purges old key
      // =====================================================================
      const reopenedCtx = await browser.newContext({ baseURL: origin, viewport: { width: 390, height: 844 } });
      const reopenedPage = await reopenedCtx.newPage();
      await reopenedPage.addInitScript(
        ({ tok, payload }) => {
          if (payload && !sessionStorage.getItem('__e2e_reopen_seeded')) {
            sessionStorage.setItem('__e2e_reopen_seeded', '1');
            localStorage.setItem(`fnb_qr_session_${tok}`, payload);
          }
        },
        { tok: t2.qrToken, payload: capturedLocalPointer },
      );
      await reopenedPage.goto(`/q/${t2.qrToken}`);
      await expect(reopenedPage).toHaveURL(new RegExp(`/q/${t1.qrToken}$`), { timeout: 12_000 });
      await expect(reopenedPage.getByTestId('qr-table-header')).toHaveText(t1.name);
      const oldPointerCleared = await reopenedPage.evaluate(
        (tok) => localStorage.getItem(`fnb_qr_session_${tok}`),
        t2.qrToken,
      );
      expect(oldPointerCleared).toBeNull();
      // Even the same device revisiting /q/ban02 afterwards sees Bàn 2 clean & AVAILABLE
      await reopenedPage.goto(`/q/${t2.qrToken}`);
      await expect(reopenedPage.getByTestId('qr-table-header')).toHaveText(t2.name);
      await expect(reopenedPage.getByTestId('qr-placed-orders-bar')).toHaveCount(0);
      await reopenedCtx.close();

      await guestACtx.close();
      await sleepingCtx.close();

      // =====================================================================
      // SCENARIO 3: Submit race (409 QR_SESSION_REDIRECTED)
      // =====================================================================
      const raceCtx = await browser.newContext({ baseURL: origin, viewport: { width: 390, height: 844 } });
      const racePage = await raceCtx.newPage();
      await racePage.goto(`/q/${t5.qrToken}`);
      const submit5 = await addFirstSimpleProductAndSubmit(racePage);
      expect(submit5.status()).toBe(201);
      const order5 = (await submit5.json()) as { orderId: number };
      createdOrderIds.push(order5.orderId);

      // Select an item into cart, block socket event delivery by disconnecting WebSocket momentarily via offline/online or route
      await racePage.locator('[data-testid^="qr-product-card-"] button').first().click();
      if (await racePage.getByTestId('modifier-selector-sheet').isVisible({ timeout: 400 }).catch(() => false)) {
        const opt = racePage.getByTestId('modifier-selector-sheet').locator('[data-testid^="modifier-option-"]').first();
        if (await opt.isVisible().catch(() => false)) await opt.click();
        await racePage.getByTestId('confirm-modifier-btn').click();
      }
      // Pause socket messages on client by going offline, wait 200ms, move on backend, go online and immediately click submit before menu refetches
      await raceCtx.setOffline(true);
      await adminCtx.request.post(`/api/v1/pos/orders/${order5.orderId}/table-action`, {
        headers: authHeaders,
        data: { action: 'MOVE', targetTableId: t6.id, reason: 'E2E Race Move 5->6' },
      });
      await raceCtx.setOffline(false);
      // Either socket/refetch redirects immediately OR clicking submit returns 409 QR_SESSION_REDIRECTED and redirects:
      const submitBtnVisible = await racePage.getByTestId('qr-submit-order-btn').isVisible().catch(() => false);
      if (submitBtnVisible) {
        await racePage.getByTestId('qr-submit-order-btn').click().catch(() => {});
      }
      await expect(racePage).toHaveURL(new RegExp(`/q/${t6.qrToken}$`), { timeout: 12_000 });
      await expect(racePage.getByTestId('qr-table-header')).toHaveText(t6.name);
      await raceCtx.close();

      // =====================================================================
      // SCENARIO 4: SWAP, TO_TAKEAWAY, and TAKEAWAY -> MOVE -> DINE_IN
      // =====================================================================
      const create7 = await adminCtx.request.post('/api/v1/pos/orders', {
        headers: authHeaders,
        data: {
          orderType: 'DINE_IN',
          tableId: t7.id,
          items: [{ productId: simpleProd.id, quantity: 1, modifiers: reqMods }],
        },
      });
      const order7 = (await create7.json()) as { orderId: number };
      createdOrderIds.push(order7.orderId);
      await adminCtx.request.post(`/api/v1/pos/orders/${order5.orderId}/approve`, {
        headers: authHeaders,
        data: { approved: true },
      });

      const swapCtx = await browser.newContext({ baseURL: origin, viewport: { width: 390, height: 844 } });
      const swapPage = await swapCtx.newPage();
      await swapPage.goto(`/q/${t6.qrToken}`);
      await expect(swapPage.getByTestId('qr-table-header')).toHaveText(t6.name);

      const swapRes = await adminCtx.request.post(`/api/v1/pos/orders/${order5.orderId}/table-action`, {
        headers: authHeaders,
        data: { action: 'SWAP', targetTableId: t7.id, reason: 'E2E Swap 6<->7' },
      });
      expect(swapRes.ok()).toBeTruthy();
      await expect(swapPage).toHaveURL(new RegExp(`/q/${t7.qrToken}$`), { timeout: 10_000 });
      await expect(swapPage.getByTestId('qr-table-header')).toHaveText(t7.name);

      // TO_TAKEAWAY from t7 -> redirects to Takeaway QR URL and frees t7!
      const toTakeawayRes = await adminCtx.request.post(`/api/v1/pos/orders/${order5.orderId}/table-action`, {
        headers: authHeaders,
        data: { action: 'TO_TAKEAWAY', reason: 'E2E To Takeaway' },
      });
      expect(toTakeawayRes.ok()).toBeTruthy();
      await expect(swapPage).toHaveURL(new RegExp(`/q/${takeawayToken}$`), { timeout: 10_000 });
      await expect(swapPage.getByTestId('qr-table-header')).toContainText('Mang về');

      // Now MOVE that Takeaway order back onto t5 -> redirects back to /q/t5 and clears takeaway localStorage!
      const moveBackRes = await adminCtx.request.post(`/api/v1/pos/orders/${order5.orderId}/table-action`, {
        headers: authHeaders,
        data: { action: 'MOVE', targetTableId: t5.id, reason: 'E2E Takeaway -> Bàn 5' },
      });
      expect(moveBackRes.ok()).toBeTruthy();
      await expect(swapPage).toHaveURL(new RegExp(`/q/${t5.qrToken}$`), { timeout: 10_000 });
      await expect(swapPage.getByTestId('qr-table-header')).toHaveText(t5.name);

      const localAfterMoveFromTakeaway = await swapPage.evaluate(
        (tok) => localStorage.getItem(`fnb_qr_session_${tok}`),
        takeawayToken,
      );
      expect(localAfterMoveFromTakeaway).toBeNull();

      await swapCtx.close();
      await posCtx.close();
    } finally {
      if (adminAccessToken) {
        await cleanupCreatedOrders(adminCtx, adminAccessToken, createdOrderIds);
      }
      await adminCtx.close();
    }
  });
});
