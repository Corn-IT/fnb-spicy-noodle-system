import { expect, test, type Browser, type Page } from '@playwright/test';

import { auditPageLayout16 } from '../utils/layout-assertions';
import {
  apiLoginContext,
  captureAndAudit,
  setUiTheme,
  uiLogin,
} from '../utils/real-stack-helpers';

async function navigateSpa(page: Page, targetPath: string): Promise<void> {
  await page.evaluate((p) => {
    window.history.pushState({}, '', p);
    window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
  }, targetPath);
  await page.waitForFunction((p) => window.location.pathname === p, targetPath, { timeout: 10_000 });
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.waitForTimeout(200);
}

async function seedWave18State(browser: Browser): Promise<{
  guestQrToken: string;
  addonQrToken: string;
  takeawayQrToken: string;
  discountId: number;
  qrAccountId: number;
}> {
  const saCtx = await browser.newContext();
  const saAuth = await apiLoginContext(saCtx, 'superadmin');
  const headers = { Authorization: `Bearer ${saAuth.accessToken}` };

  // 1. Fetch tables + takeaway QR token + menu products
  const grid = (await (await saCtx.request.get('/api/v1/pos/tables', { headers })).json()) as {
    tables: Array<{ id: number; name: string; status: string; qrToken: string }>;
    takeawayQrToken: string;
  };
  const productsRaw = (await (await saCtx.request.get('/api/v1/menu/products', { headers })).json()) as
    | Array<{
        id: number;
        name: string;
        price: number;
        modifierGroups: Array<{ id: number; isRequired?: boolean; modifiers: Array<{ id: number }> }>;
      }>
    | {
        items?: Array<{
          id: number;
          name: string;
          price: number;
          modifierGroups: Array<{ id: number; isRequired?: boolean; modifiers: Array<{ id: number }> }>;
        }>;
      };
  const products = Array.isArray(productsRaw) ? productsRaw : (productsRaw.items ?? []);
  const simpleProd =
    products.find((p) => p.modifierGroups.length === 0) ??
    products.find((p) => !p.modifierGroups.some((g) => g.isRequired)) ??
    products[0]!;
  const requiredMods = (prod: (typeof products)[number]) =>
    prod.modifierGroups
      .filter((g) => g.isRequired && g.modifiers.length > 0)
      .map((g) => g.modifiers[0]!.id);

  const freeTables = grid.tables.filter((t) => t.status === 'AVAILABLE' && Boolean(t.qrToken));
  expect(freeTables.length).toBeGreaterThanOrEqual(3);
  const checkoutTable = freeTables[0]!;
  const guestTable = freeTables[1]!;
  const addonTable = freeTables[2]!;

  // 2. Ensure a Payment QR account exists & complete 1 TRANSFER order to populate /invoices and PaymentQrOrdersDrawer
  const pqrRes = await saCtx.request.get('/api/v1/payment-qr', { headers });
  const pqrData = (await pqrRes.json()) as
    | Array<{ id: number }>
    | { accounts?: Array<{ id: number }>; items?: Array<{ id: number }> };
  const accounts = Array.isArray(pqrData) ? pqrData : (pqrData.accounts ?? pqrData.items ?? []);
  let qrAccountId = accounts[0]?.id ?? 0;
  if (!qrAccountId) {
    const createQrRes = await saCtx.request.post('/api/v1/payment-qr', {
      headers,
      data: {
        label: 'VietQR Chính W18',
        bankCode: 'MB',
        accountNo: '99988877718',
        accountName: 'MI CAY WAVE 18',
        dailyLimit: 5000000,
        monthlyLimit: 50000000,
        yearlyLimit: 500000000,
      },
    });
    expect(createQrRes.ok(), await createQrRes.text()).toBeTruthy();
    qrAccountId = ((await createQrRes.json()) as { id: number }).id;
  }

  const orderRes = await saCtx.request.post('/api/v1/pos/orders', {
    headers,
    data: {
      orderType: 'DINE_IN',
      tableId: checkoutTable.id,
      note: 'Đơn chuyển khoản kiểm thử Wave 18',
      items: [{ productId: simpleProd.id, quantity: 2, modifiers: requiredMods(simpleProd) }],
    },
  });
  expect(orderRes.ok(), await orderRes.text()).toBeTruthy();
  const createdOrder = (await orderRes.json()) as { id?: number; orderId?: number; totalAmount: number };
  const orderId = createdOrder.orderId ?? createdOrder.id!;
  await saCtx.request.post(`/api/v1/pos/orders/${orderId}/split-kitchen`, { headers });
  const checkoutRes = await saCtx.request.post(`/api/v1/pos/orders/${orderId}/checkout`, {
    headers,
    data: {
      paymentMethod: 'TRANSFER',
      cashAmount: 0,
      transferAmount: createdOrder.totalAmount,
    },
  });
  expect(checkoutRes.ok(), await checkoutRes.text()).toBeTruthy();

  // 3. Ensure inventory import exists
  const invRes = await saCtx.request.get('/api/v1/inventory-imports?limit=5', { headers });
  const invData = (await invRes.json()) as { items?: Array<{ id: number }> };
  if (!invData.items?.length) {
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' });
    const createInvRes = await saCtx.request.post('/api/v1/inventory-imports', {
      headers,
      data: {
        importDate: today,
        paymentSource: 'CASH_DRAWER',
        supplierName: 'NCC Hải Sản Wave 18',
        note: 'Nhập đầu ca kiểm thử mobile card',
        items: [
          {
            ingredientName: 'Bạch tuộc tươi Wave 18',
            unitName: 'Kg',
            unitPrice: 145000,
            quantity: 4,
          },
        ],
      },
    });
    expect(createInvRes.ok(), await createInvRes.text()).toBeTruthy();
  }

  // 4. Ensure an active & inactive discount exist to check /discounts 1024x600 actions column + mobile cards
  const discRes = await saCtx.request.get('/api/v1/discounts?page=1&limit=10&status=all', { headers });
  const discData = (await discRes.json()) as { items?: Array<{ id: number }> };
  let discountId = discData.items?.[0]?.id ?? 0;
  if (!discountId) {
    const createDiscRes = await saCtx.request.post('/api/v1/discounts', {
      headers,
      data: {
        code: 'WAVE18UI',
        name: 'Ưu đãi kiểm thử responsive Wave 18',
        scope: 'ORDER',
        valueType: 'PERCENT',
        value: 10,
        maxDiscountAmount: 50000,
        minOrderAmount: 100000,
        isActive: false,
      },
    });
    expect(createDiscRes.ok(), await createDiscRes.text()).toBeTruthy();
    discountId = ((await createDiscRes.json()) as { id: number }).id;
  }

  await saCtx.close();
  return {
    guestQrToken: guestTable.qrToken,
    addonQrToken: addonTable.qrToken,
    takeawayQrToken: grid.takeawayQrToken,
    discountId,
    qrAccountId,
  };
}

test.describe('Wave 18 — Mobile/Tablet Cards, Sticky Opacity & Guest QR Full UX Audit', () => {
  test.skip(process.env.E2E_REAL_ISOLATED !== '1', 'Requires isolated real stack (E2E_REAL_ISOLATED=1)');
  test.setTimeout(240_000);
  let state!: Awaited<ReturnType<typeof seedWave18State>>;

  test.beforeAll(async ({ browser }) => {
    state = await seedWave18State(browser);
  });

  test('18A: Admin/Staff BaseTable Cards, Tablet Portrait Grid, Opaque Sticky Header & Mobile Lona Pet Hiding', async ({
    page,
  }) => {

    await page.setViewportSize({ width: 1366, height: 768 });
    await uiLogin(page, 'superadmin');

    // --- 1. Mobile 320x568 & 390x844 (Light & Dark): Custom Cards + No Lona Floating Pet + Single-Row Date Filter ---
    await page.setViewportSize({ width: 320, height: 568 });
    await navigateSpa(page, '/inventory');
    await expect(page.getByTestId('base-table-mobile-cards')).toBeVisible();
    // Lona floating pet must be hidden on < 768px phones; TopNavbar still has AI button
    await expect(page.getByTestId('lona-floating-pet-wrapper')).toHaveCount(0);
    await expect(page.getByTestId('navbar-ai-assistant-btn')).toBeVisible();
    // Verify Inventory [From] -> [To] date inputs share the same horizontal row on 320px
    const invFromBox = await page.getByTestId('inventory-history-from-date').boundingBox();
    const invToBox = await page.getByTestId('inventory-history-to-date').boundingBox();
    expect(invFromBox && invToBox).toBeTruthy();
    expect(Math.abs(invFromBox!.y - invToBox!.y)).toBeLessThanOrEqual(4);
    expect(await captureAndAudit(page, 'W18', 'inventory_320_light')).toEqual([]);

    await setUiTheme(page, 'dark');
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await captureAndAudit(page, 'W18', 'inventory_390_dark')).toEqual([]);
    await setUiTheme(page, 'light');

    // Payment QR + Orders Drawer on 320x568
    await page.setViewportSize({ width: 320, height: 568 });
    await navigateSpa(page, '/payment-qr');
    await expect(page.getByTestId('base-table-mobile-cards')).toBeVisible();
    await expect(page.getByTestId('lona-floating-pet-wrapper')).toHaveCount(0);
    expect(await captureAndAudit(page, 'W18', 'payment_qr_320_light')).toEqual([]);

    await page.getByTestId(`qr-view-orders-${state.qrAccountId}`).click();
    await expect(page.getByTestId('payment-qr-orders-drawer')).toBeVisible();
    await expect(page.getByTestId('payment-qr-orders-mobile-cards')).toBeVisible();
    expect(await captureAndAudit(page, 'W18', 'payment_qr_drawer_320_light')).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('payment-qr-orders-drawer')).toBeHidden();

    // Invoices on 390x844
    await page.setViewportSize({ width: 390, height: 844 });
    await navigateSpa(page, '/invoices');
    await expect(page.getByTestId('base-table-mobile-cards')).toBeVisible();
    await expect(page.getByTestId('lona-floating-pet-wrapper')).toHaveCount(0);
    expect(await captureAndAudit(page, 'W18', 'invoices_390_light')).toEqual([]);

    // Menu on 320x568 & Dark 390x844: all 25 subcategories visible + mobile cards
    await page.setViewportSize({ width: 320, height: 568 });
    await navigateSpa(page, '/menu');
    await expect(page.getByTestId('base-table-mobile-cards')).toBeVisible();
    const catChipsCount = await page.locator('[data-testid^="menu-filter-category-"]').count();
    expect(catChipsCount).toBeGreaterThanOrEqual(20);
    expect(await captureAndAudit(page, 'W18', 'menu_320_light')).toEqual([]);

    await setUiTheme(page, 'dark');
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await captureAndAudit(page, 'W18', 'menu_390_dark')).toEqual([]);
    await setUiTheme(page, 'light');

    // Employees on 320x568
    await page.setViewportSize({ width: 320, height: 568 });
    await navigateSpa(page, '/employees');
    await expect(page.getByTestId('base-table-mobile-cards')).toBeVisible();
    await expect(page.getByTestId('lona-floating-pet-wrapper')).toHaveCount(0);
    expect(await captureAndAudit(page, 'W18', 'employees_320_light')).toEqual([]);

    // --- 2. Portrait Tablet 768x1024: Defaults to 2-Col Cards for wide tables + Thẻ/Bảng Toggle works ---
    await page.setViewportSize({ width: 768, height: 1024 });
    await navigateSpa(page, '/invoices');
    const tabletCardGrid = page.getByTestId('base-table-mobile-cards');
    await expect(tabletCardGrid).toBeVisible();
    await expect(page.getByTestId('base-table-view-toggle')).toBeVisible();
    expect(await captureAndAudit(page, 'W18', 'invoices_768_portrait_light')).toEqual([]);
    // Switch to table and back to cards
    await page.getByTestId('base-table-view-toggle').click();
    await expect(page.locator('table')).toBeVisible();
    await page.getByTestId('base-table-view-toggle').click();
    await expect(tabletCardGrid).toBeVisible();

    await setUiTheme(page, 'dark');
    await navigateSpa(page, '/menu');
    await expect(page.getByTestId('base-table-mobile-cards')).toBeVisible();
    expect(await captureAndAudit(page, 'W18', 'menu_768_portrait_dark')).toEqual([]);
    await setUiTheme(page, 'light');

    await navigateSpa(page, '/payment-qr');
    await expect(page.getByTestId('base-table-mobile-cards')).toBeVisible();
    expect(await captureAndAudit(page, 'W18', 'payment_qr_768_portrait_light')).toEqual([]);

    // --- 3. POS / Landscape Tablet 1024x600: Opaque Sticky Action Header & No Button Clipping ---
    await page.setViewportSize({ width: 1024, height: 600 });
    await navigateSpa(page, '/discounts');
    await expect(page.locator('table')).toBeVisible();
    const actionTh = page.locator('thead th').last();
    const thBgAlpha = await actionTh.evaluate((el) => {
      const bg = window.getComputedStyle(el).backgroundColor;
      const m = bg.match(/rgba\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\)/);
      return m ? parseFloat(m[1]!) : 1;
    });
    expect(thBgAlpha).toBeGreaterThanOrEqual(0.99);
    const deleteDiscountBtn = page.getByTestId(`delete-discount-${state.discountId}`);
    const thBox = await actionTh.boundingBox();
    const delBox = await deleteDiscountBtn.boundingBox();
    expect(thBox && delBox).toBeTruthy();
    expect(delBox!.x + delBox!.width).toBeLessThanOrEqual(thBox!.x + thBox!.width + 1);
    expect(await captureAndAudit(page, 'W18', 'discounts_1024x600_light')).toEqual([]);

    await navigateSpa(page, '/payment-qr');
    await expect(page.locator('table')).toBeVisible();
    // Scroll table container horizontally to verify opaque sticky THAO TÁC header
    await page.locator('[data-scroll-intended="true"]').evaluate((el) => {
      el.scrollLeft = 220;
    });
    await page.waitForTimeout(150);
    expect(await captureAndAudit(page, 'W18', 'payment_qr_1024x600_light')).toEqual([]);

    // --- 4. Desktop 1366x768: PaymentQrOrdersDrawer Table View ---
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.getByTestId(`qr-view-orders-${state.qrAccountId}`).click();
    await expect(page.getByTestId('payment-qr-orders-drawer')).toBeVisible();
    await expect(page.getByTestId('payment-qr-orders-drawer').locator('table')).toBeVisible();
    expect(await captureAndAudit(page, 'W18', 'payment_qr_drawer_1366_light')).toEqual([]);
  });

  test('18B: Guest QR (/q/:token & Takeaway QR) — Sticky Compact Header, Uncovered Bottom Cards, Centered Sheets & Mobile Density', async ({
    browser,
  }) => {

    const guestCtx = await browser.newContext({
      viewport: { width: 320, height: 568 },
    });
    const guestPage = await guestCtx.newPage();

    await guestPage.goto(`/q/${state.guestQrToken}`);
    await expect(guestPage.getByTestId('qr-table-header')).toBeVisible();
    await expect(guestPage.getByTestId('qr-product-grid')).toBeVisible();

    // Compact sticky header check (only brand + table badge sticky; transfer banner is outside header)
    const headerBox = await guestPage.locator('header').boundingBox();
    expect(headerBox).toBeTruthy();
    expect(headerBox!.height).toBeLessThanOrEqual(568 * 0.2);
    await expect(guestPage.getByTestId('qr-table-transfer-warning')).toBeVisible();
    await expect(guestPage.locator('header').getByTestId('qr-table-transfer-warning')).toHaveCount(0);
    await expect(guestPage.getByTestId('qr-table-transfer-warning')).not.toHaveClass(/animate-pulse/);
    await expect(guestPage.getByTestId('qr-menu-search-input')).toHaveAttribute(
      'placeholder',
      'Tìm món ăn, đồ uống...',
    );
    expect(await guestPage.locator('[data-testid^="qr-category-tab-"]').count()).toBeGreaterThanOrEqual(25);
    expect(await captureAndAudit(guestPage, 'W18', 'qr_fresh_320_light')).toEqual([]);

    // Verify all bottom sheet & card flows across 320x568 -> 768x1024 -> 390x844
    const firstCard = guestPage.locator('[data-testid^="qr-product-card-"]').first();
    await firstCard.click();
    const modSheet = guestPage.getByTestId('modifier-selector-sheet');
    if (await modSheet.isVisible({ timeout: 1500 }).catch(() => false)) {
      const opt = guestPage.locator('[data-testid^="modifier-option-"]').first();
      if (await opt.isVisible().catch(() => false)) await opt.click();
      expect(await captureAndAudit(guestPage, 'W18', 'qr_modifier_sheet_320_light')).toEqual([]);
      await guestPage.getByTestId('confirm-modifier-btn').click();
      await expect(modSheet).toBeHidden();
    }

    // Submit batch #1
    const submitP1 = guestPage.waitForResponse(
      (res) => res.url().includes('/api/v1/public/orders/qr') && res.request().method() === 'POST',
    );
    await guestPage.getByTestId('qr-submit-order-btn').click();
    expect((await submitP1).status()).toBe(201);
    await expect(guestPage.getByTestId('qr-placed-orders-bar')).toBeVisible();

    // Add item for Batch #2 so BOTH PlacedOrders bar + AddonServingModeToggle + Cart bar appear simultaneously
    const cardsCount = await guestPage.locator('[data-testid^="qr-product-card-"]').count();
    await guestPage.locator('[data-testid^="qr-product-card-"]').nth(Math.min(1, cardsCount - 1)).click();
    if (await modSheet.isVisible({ timeout: 1000 }).catch(() => false)) {
      const opt = guestPage.locator('[data-testid^="modifier-option-"]').first();
      if (await opt.isVisible().catch(() => false)) await opt.click();
      await guestPage.getByTestId('confirm-modifier-btn').click();
      await expect(modSheet).toBeHidden();
    }
    await expect(guestPage.getByTestId('qr-addon-serving-mode-bar')).toBeVisible();
    await expect(guestPage.getByTestId('qr-submit-order-btn')).toBeVisible();

    // Scroll to very bottom of page and confirm the last product card button is NOT occluded by floating bars
    const lastCard = guestPage.locator('[data-testid^="qr-product-card-"]').last();
    await lastCard.scrollIntoViewIfNeeded();
    await guestPage.evaluate(() => {
      for (const el of [document.scrollingElement, document.documentElement, document.body, document.getElementById('root')]) {
        if (el && el.scrollHeight > el.clientHeight) {
          el.scrollTop = el.scrollHeight;
        }
      }
      window.scrollTo(0, document.documentElement.scrollHeight);
    });
    await guestPage.waitForTimeout(200);
    const lastBtn = lastCard.locator('button');
    const lastBtnRect = await lastBtn.boundingBox();
    const placedBarRect = await guestPage.getByTestId('qr-placed-orders-bar').boundingBox();
    expect(lastBtnRect && placedBarRect).toBeTruthy();
    expect(lastBtnRect!.y + lastBtnRect!.height).toBeLessThanOrEqual(placedBarRect!.y + 2);

    // Check AddonServingModeToggle buttons stay single-line on 320px
    const dineInBox = await guestPage.getByTestId('qr-addon-mode-dine-in').boundingBox();
    expect(dineInBox).toBeTruthy();
    expect(dineInBox!.height).toBeLessThanOrEqual(40);
    expect(await captureAndAudit(guestPage, 'W18', 'qr_addon_bottom_320_light')).toEqual([]);

    // Open QrCartSheet on 320x568 and check
    await guestPage.getByRole('button', { name: 'Xem chi tiết giỏ hàng' }).click();
    await expect(guestPage.getByRole('dialog')).toBeVisible();
    expect(await captureAndAudit(guestPage, 'W18', 'qr_cart_sheet_320_light')).toEqual([]);

    // Also inspect QrCartSheet centered on Tablet 768x1024 Dark
    await setUiTheme(guestPage, 'dark');
    await guestPage.setViewportSize({ width: 768, height: 1024 });
    const cartDialogBox768 = await guestPage.getByRole('dialog').boundingBox();
    expect(cartDialogBox768).toBeTruthy();
    expect(cartDialogBox768!.width).toBeLessThanOrEqual(680);
    expect(cartDialogBox768!.x).toBeGreaterThan(20);
    expect(await captureAndAudit(guestPage, 'W18', 'qr_cart_sheet_768_dark')).toEqual([]);
    await guestPage.keyboard.press('Escape');
    await expect(guestPage.getByRole('dialog')).toBeHidden();

    // Dark Mode 390x844 full add-on state
    await guestPage.setViewportSize({ width: 390, height: 844 });
    expect(await captureAndAudit(guestPage, 'W18', 'qr_addon_390_dark')).toEqual([]);

    // Open QrPlacedOrdersSheet on 320x568 Light and 768x1024 Light
    await setUiTheme(guestPage, 'light');
    await guestPage.setViewportSize({ width: 320, height: 568 });
    await guestPage.getByTestId('qr-placed-orders-bar').click();
    await expect(guestPage.getByTestId('qr-placed-orders-sheet')).toBeVisible();
    expect(await captureAndAudit(guestPage, 'W18', 'qr_placed_orders_320_light')).toEqual([]);

    await guestPage.setViewportSize({ width: 768, height: 1024 });
    const placedBox768 = await guestPage.getByTestId('qr-placed-orders-sheet').boundingBox();
    expect(placedBox768).toBeTruthy();
    expect(placedBox768!.width).toBeLessThanOrEqual(680);
    expect(await captureAndAudit(guestPage, 'W18', 'qr_placed_orders_768_light')).toEqual([]);
    await guestPage.keyboard.press('Escape');

    // Takeaway QR ticket card on 320x568
    const tkCtx = await browser.newContext({ viewport: { width: 320, height: 568 } });
    const tkPage = await tkCtx.newPage();
    await tkPage.goto(`/q/${state.takeawayQrToken}`);
    await expect(tkPage.getByTestId('qr-takeaway-mode-banner')).toBeVisible();
    await tkPage.locator('[data-testid^="qr-product-card-"]').first().click();
    const tkMod = tkPage.getByTestId('modifier-selector-sheet');
    if (await tkMod.isVisible({ timeout: 1000 }).catch(() => false)) {
      const opt = tkPage.locator('[data-testid^="modifier-option-"]').first();
      if (await opt.isVisible().catch(() => false)) await opt.click();
      await tkPage.getByTestId('confirm-modifier-btn').click();
    }
    const tkSubmit = tkPage.waitForResponse(
      (res) => res.url().includes('/api/v1/public/orders/qr') && res.request().method() === 'POST',
    );
    await tkPage.getByTestId('qr-submit-order-btn').click();
    expect((await tkSubmit).status()).toBe(201);
    await expect(tkPage.getByTestId('qr-takeaway-active-ticket-card')).toBeVisible();
    await expect(tkPage.getByTestId('qr-takeaway-view-items-btn')).toHaveText(/Xem món đã gọi/);
    await tkPage.locator('[data-testid="qr-takeaway-active-ticket-card"]').scrollIntoViewIfNeeded();
    await tkPage.evaluate(() => {
      for (const el of [document.scrollingElement, document.documentElement, document.body, document.getElementById('root')]) {
        if (el) el.scrollTop = 0;
      }
      window.scrollTo(0, 0);
    });
    const tkToastClose = tkPage.locator('[data-testid="toast"] button').first();
    if (await tkToastClose.isVisible().catch(() => false)) {
      await tkToastClose.click().catch(() => {});
    }
    await tkPage.waitForTimeout(200);
    expect(await captureAndAudit(tkPage, 'W18', 'qr_takeaway_ticket_320_light')).toEqual([]);

    // Full 16-rule check on 390x844
    await tkPage.setViewportSize({ width: 390, height: 844 });
    expect(await auditPageLayout16(tkPage, { checkTouchTargets: true })).toEqual([]);

    await guestCtx.close();
    await tkCtx.close();
  });
});
