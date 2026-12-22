import {
  BASE_URL,
  captureLoginConflict,
  apiRequest,
  dismissToasts,
  freezeClock,
  loginUi,
  scrollDialogBody,
} from '../lib/capture-helpers.mjs';

const DESKTOP_MAIN_MODULES = [
  'auth',
  'profile',
  'dashboard',
  'store-settings',
  'menu',
  'discounts',
  'invoices',
  'inventory',
  'cashflow',
  'payment-qr',
  'employees',
  'audit',
  'schedules',
  'payroll',
  'master-data',
  'rbac',
  'system-errors',
  'lona',
  'pos-printer',
  'pos',
];

async function ensureTablesTab(page) {
  const tblTab = page.getByTestId('pos-tab-tables');
  if (await tblTab.isVisible({ timeout: 400 }).catch(() => false)) {
    await tblTab.click();
    await page.waitForTimeout(150);
  }
}

export async function runDesktopCaptures({ browser, selectedModules, fixtures: fx, rec }) {
  const wants = (m) => selectedModules.has(m);

  // =========================================================================
  // 1. CUSTOMER PHONE QR SCREENS (390x844 customer mobile)
  // =========================================================================
  if (wants('qr-order') || wants('menu')) {
    const ctxQr = await browser.newContext({
      baseURL: BASE_URL,
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 1,
    });
    try {
      const qp = await ctxQr.newPage();
      await freezeClock(qp);

      if (wants('qr-order')) {
        // Before submit (Bàn 05 clean QR menu with item added to cart bar)
        await qp.goto(`${BASE_URL}/q/${fx.tables.qrMenuOnlyTable.qrToken}`, { waitUntil: 'networkidle' });
        await qp.waitForTimeout(450);
        const addBtns = qp.locator('[data-testid^="qr-add-product-"], button:has-text("+ Thêm"), button:has-text("Chọn")');
        if (await addBtns.first().isVisible({ timeout: 2000 }).catch(() => false)) {
          await addBtns.first().click().catch(() => {});
          await qp.waitForTimeout(250);
        }
        await rec.shotFullPair(qp, 'guide-pos-qr-before-submit');

        // After submit (Bàn 03 already has pending QR order with its guestSessionToken!)
        await qp.evaluate(
          ({ qrToken, orderId, guestSessionToken, tableName }) => {
            const key = `fnb_qr_session_${qrToken}`;
            const payload = JSON.stringify({
              activeOrderId: orderId,
              guestSessionToken,
              currentTableLabel: tableName,
              orderMode: 'DINE_IN',
              savedAt: Date.now(),
            });
            localStorage.setItem(key, payload);
            sessionStorage.setItem(key, payload);
          },
          {
            qrToken: fx.tables.qrPending1.qrToken,
            orderId: fx.orders.qr1Id,
            guestSessionToken: fx.orders.qr1GuestToken,
            tableName: fx.tables.qrPending1.name,
          },
        );
        await qp.goto(`${BASE_URL}/q/${fx.tables.qrPending1.qrToken}`, { waitUntil: 'networkidle' });
        await qp.waitForTimeout(450);
        const placedBtn = qp.getByRole('button', { name: /Đã gọi|Đơn đang chờ/i }).first();
        if (await placedBtn.isVisible({ timeout: 2500 }).catch(() => false)) {
          await placedBtn.click().catch(() => {});
          await qp.waitForTimeout(250);
        }
        await rec.shotFullPair(qp, 'pilot-qr-sent');
        await qp.evaluate((qrToken) => {
          const key = `fnb_qr_session_${qrToken}`;
          localStorage.removeItem(key);
          sessionStorage.removeItem(key);
        }, fx.tables.qrPending1.qrToken);

        // Guest B scanning occupied Bàn 12 opens QrOccupiedTableChoiceSheet
        await qp.goto(`${BASE_URL}/q/${fx.tables.dualQueued.qrToken}`, { waitUntil: 'networkidle' });
        await qp.waitForTimeout(450);
        const occSearch = qp.getByTestId('qr-menu-search-input');
        await occSearch.fill(fx.products.cocaName);
        await occSearch.press('Enter');
        await qp.waitForTimeout(250);
        await qp.getByTestId(`qr-product-card-${fx.products.cocaId}`).click();
        await qp.getByTestId('confirm-modifier-btn').waitFor({ state: 'visible', timeout: 5000 });
        await qp.getByTestId('confirm-modifier-btn').click();
        await occSearch.fill('');
        await occSearch.press('Enter');
        await qp.waitForTimeout(250);
        await qp.getByTestId('qr-submit-order-btn').click();
        await qp.getByTestId('qr-occupied-choice-sheet').waitFor({ state: 'visible', timeout: 5000 });
        await qp.waitForTimeout(250);
        await rec.shotFullPair(qp, 'guide-qr-occupied-choice');
        await qp.keyboard.press('Escape').catch(() => {});

        // Guest A returning to Bàn 11 after bill was DETACHED to counter checkout
        await qp.evaluate(
          ({ qrToken, orderId, guestSessionToken, tableName }) => {
            const key = `fnb_qr_session_${qrToken}`;
            const payload = JSON.stringify({
              activeOrderId: orderId,
              guestSessionToken,
              currentTableLabel: tableName,
              orderMode: 'DINE_IN',
              savedAt: Date.now(),
            });
            localStorage.setItem(key, payload);
            sessionStorage.setItem(key, payload);
          },
          {
            qrToken: fx.tables.detached.qrToken,
            orderId: fx.orders.detached.orderId,
            guestSessionToken: fx.orders.detached.guestSessionToken,
            tableName: fx.tables.detached.name,
          },
        );
        await qp.goto(`${BASE_URL}/q/${fx.tables.detached.qrToken}`, { waitUntil: 'networkidle' });
        await qp.getByTestId('qr-detached-checkout-banner').waitFor({ state: 'visible', timeout: 5000 });
        await qp.waitForTimeout(250);
        await rec.shotFullPair(qp, 'guide-qr-detached-banner');
        await qp.evaluate((qrToken) => {
          const key = `fnb_qr_session_${qrToken}`;
          localStorage.removeItem(key);
          sessionStorage.removeItem(key);
        }, fx.tables.detached.qrToken);
      }

      // Out-of-stock item on customer QR page
      const apiSup = await apiRequest(browser, 'superadmin');
      try {
        await apiSup.ctx.request
          .patch(`/api/v1/menu/products/${fx.products.spareStockId}/availability`, {
            headers: apiSup.headers,
            data: { isAvailable: false },
          })
          .catch(async () => {
            await apiSup.ctx.request.put(`/api/v1/menu/products/${fx.products.spareStockId}`, {
              headers: apiSup.headers,
              data: { isAvailable: false },
            });
          });
        await qp.goto(`${BASE_URL}/q/${fx.tables.qrMenuOnlyTable.qrToken}`, { waitUntil: 'networkidle' });
        await qp.waitForTimeout(350);
        const searchInp = qp.locator('input[type="search"], input[placeholder*="Tìm"]').first();
        if (await searchInp.isVisible({ timeout: 1500 }).catch(() => false)) {
          await searchInp.fill(fx.products.spareStockName.slice(0, 6));
          await qp.waitForTimeout(300);
        }
        await rec.shotFullPair(qp, 'guide-a-stock-qr');
      } finally {
        await apiSup.ctx.request
          .patch(`/api/v1/menu/products/${fx.products.spareStockId}/availability`, {
            headers: apiSup.headers,
            data: { isAvailable: true },
          })
          .catch(() => {});
        await apiSup.ctx.close();
      }
    } finally {
      await ctxQr.close();
    }
  }

  // =========================================================================
  // 2. DESKTOP 1440x900 — READ-ONLY POS VIEW (adminview: pos.view=true, create=false)
  // =========================================================================
  if (wants('pos')) {
    const ctxRo = await browser.newContext({
      baseURL: BASE_URL,
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 1,
    });
    try {
      const roPage = await ctxRo.newPage();
      await freezeClock(roPage);
      await loginUi(roPage, 'adminview');
      await roPage.goto(`${BASE_URL}/pos`, { waitUntil: 'networkidle' });
      await roPage.waitForTimeout(450);
      await rec.shotFullPair(roPage, 'guide-pos-view-without-create');
    } finally {
      await ctxRo.close();
    }
  }

  if (!DESKTOP_MAIN_MODULES.some(wants)) {
    return;
  }

  // =========================================================================
  // 3. DESKTOP 1440x900 — MAIN SUPERADMIN CAPTURE
  // =========================================================================
  const ctx = await browser.newContext({
    baseURL: BASE_URL,
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
  });
  try {
    const page = await ctx.newPage();
    await freezeClock(page);
    await loginUi(page, 'superadmin');

    if (wants('auth')) {
      await captureLoginConflict(browser, rec, 'guide-b-staff-login', {
        viewport: { width: 1440, height: 900 },
        deviceScaleFactor: 1,
      });
    }

    if (wants('profile')) {
      await page.goto(`${BASE_URL}/profile`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(400);
      await rec.shotFullPair(page, 'guide-a-profile-self-view');

      const ownSess = page.getByTestId('profile-session-permissions-card');
      await ownSess.scrollIntoViewIfNeeded();
      await page.waitForTimeout(200);
      await rec.shotFullPair(page, 'guide-a-profile-own-session');

      const pwdCard = page.getByTestId('profile-password-form');
      await pwdCard.scrollIntoViewIfNeeded();
      await page.waitForTimeout(200);
      await rec.shotFullPair(page, 'guide-b-profile-password');

      const mfaEl = page.locator('section, div', { hasText: 'Xác thực hai bước' }).filter({ hasText: /2FA|Authenticator/ }).first();
      if (await mfaEl.isVisible().catch(() => false)) {
        await mfaEl.scrollIntoViewIfNeeded();
        await page.waitForTimeout(200);
      }
      await rec.shotFullPair(page, 'guide-b-profile-mfa');

      const prefCard = page.getByTestId('profile-personal-preferences-card');
      await prefCard.scrollIntoViewIfNeeded();
      await page.waitForTimeout(200);
      await rec.shotFullPair(page, 'guide-b-profile-personal');

      const avatarTrigger = page.getByTestId('navbar-right-controls').locator('button').last();
      await avatarTrigger.click();
      await page.waitForTimeout(250);
      await rec.shotFullPair(page, 'guide-b-profile-signout');
      await page.keyboard.press('Escape');
    }

    if (wants('dashboard')) {
      await page.goto(`${BASE_URL}/dashboard`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(500);
      await rec.shotFullPair(page, 'guide-a-dashboard-period-controls');
      await rec.shotFullPair(page, 'guide-a-dashboard-export-control');
      await rec.shotFullPair(page, 'guide-a-dashboard-money-overview');
      await rec.shotFullPair(page, 'guide-a-dashboard-invoices-view');

      const tablesRow = page.getByTestId('dashboard-live-tables-grid');
      await tablesRow.scrollIntoViewIfNeeded();
      await page.waitForTimeout(250);
      await rec.shotFullPair(page, 'guide-a-dashboard-table-board');

      const dailySales = page.getByTestId('daily-item-sales-section');
      await dailySales.scrollIntoViewIfNeeded();
      await page.waitForTimeout(250);
      await rec.shotFullPair(page, 'guide-a-dashboard-daily-sales-counts');
      await rec.shotFullPair(page, 'guide-a-dashboard-daily-sales-money');
    }

    if (wants('store-settings')) {
      await page.goto(`${BASE_URL}/settings`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(400);
      await rec.shotFullPair(page, 'guide-a-settings-tabs-view');
      for (const [tabLabel, imgName] of [
        ['Thông tin quán', 'guide-b-settings-brand'],
        ['Giao diện', 'guide-b-settings-theme'],
        ['Trang khách QR', 'guide-b-settings-customer-qr'],
        ['Phiếu in', 'guide-b-settings-receipt'],
        ['Menu & Tiêu đề trang', 'guide-b-settings-navigation'],
        ['Thông báo', 'guide-b-settings-messages'],
      ]) {
        await page.locator('main button', { hasText: tabLabel }).first().click();
        await page.waitForTimeout(280);
        await rec.shotFullPair(page, imgName);
        if (imgName === 'guide-b-settings-customer-qr') {
          const qrGuard = page.getByTestId('qr-note-guard-settings-card');
          if (await qrGuard.isVisible().catch(() => false)) {
            await qrGuard.scrollIntoViewIfNeeded();
            await page.waitForTimeout(220);
            await rec.shotFullPair(page, 'guide-b-settings-qr-note');
            await page.evaluate(() => window.scrollTo(0, 0));
          }
        }
        if (imgName === 'guide-b-settings-navigation') {
          const touchNavPanel = page.getByTestId('touch-bottom-nav-customization-panel');
          await touchNavPanel.waitFor({ state: 'visible', timeout: 5000 });
          await touchNavPanel.scrollIntoViewIfNeeded();
          await page.waitForTimeout(220);
          await rec.shotFullPair(page, 'guide-b-settings-touch-nav');
          await page.evaluate(() => window.scrollTo(0, 0));
        }
      }
    }

    if (wants('menu')) {
      await page.goto(`${BASE_URL}/menu`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(450);
      await rec.shotFullPair(page, 'guide-a-menu-list-view');
      await rec.shotFullPair(page, 'guide-a-menu-export-control');
      await rec.shotFullPair(page, 'guide-a-menu-import-control');

      await page.getByTestId('open-station-manager-btn').click();
      await page.getByTestId('station-manage-dialog').waitFor({ state: 'visible', timeout: 5000 });
      await rec.shotFullPair(page, 'guide-a-menu-stations');
      await page.keyboard.press('Escape');

      await page.getByTestId('create-product-btn').click();
      await page.getByTestId('product-form-drawer').waitFor({ state: 'visible', timeout: 5000 });
      await rec.shotFullPair(page, 'guide-a-menu-create');
      const comboBtn = page.getByTestId('product-form-drawer').locator('button, [role="option"]', { hasText: 'COMBO' }).first();
      if (await comboBtn.isVisible({ timeout: 500 }).catch(() => false)) {
        await comboBtn.click().catch(() => {});
      } else {
        await page.evaluate(() => {
          const sel = document.querySelector('[data-testid="product-form-drawer"] select');
          if (sel) {
            sel.value = 'COMBO';
            sel.dispatchEvent(new Event('change', { bubbles: true }));
          }
        });
      }
      await scrollDialogBody(page, 0.35);
      await rec.shotFullPair(page, 'guide-a-menu-combo');
      await page.keyboard.press('Escape');
      const discardBtn = page.getByTestId('unsaved-discard-close-btn');
      if (await discardBtn.isVisible({ timeout: 500 }).catch(() => false)) await discardBtn.click();

      await page.locator(`[data-testid="edit-product-btn-${fx.products.withModId}"]:visible`).first().click();
      await page.getByTestId('product-form-drawer').waitFor({ state: 'visible', timeout: 5000 });
      await scrollDialogBody(page, 0.72);
      await rec.shotFullPair(page, 'guide-a-menu-modifiers');
      const prevBtn = page.getByTestId('product-form-drawer').locator('button', { hasText: /Xem thử|Preview/i }).first();
      if (await prevBtn.isVisible({ timeout: 1500 }).catch(() => false)) {
        await prevBtn.click();
        await page.getByTestId('product-modifier-preview-dialog').waitFor({ state: 'visible', timeout: 5000 });
        await rec.shotFullPair(page, 'guide-a-menu-preview');
        await page.keyboard.press('Escape');
      } else {
        await rec.shotFullPair(page, 'guide-a-menu-preview');
      }
      await page.keyboard.press('Escape');

      // Stock status card on /pos/touch/stock-status & /pos & /menu stock toggle
      await page.goto(`${BASE_URL}/pos/touch/stock-status`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(400);
      await page.getByTestId('touch-stock-search-input').fill(fx.products.spareStockName.slice(0, 6));
      await page.getByTestId('touch-stock-search-input').blur();
      await page.waitForTimeout(250);
      await rec.shotFullPair(page, 'guide-a-stock-search');
      await page.getByTestId(`touch-stock-card-${fx.products.spareStockId}`).click();
      await page.waitForTimeout(350);
      await rec.shotFullPair(page, 'guide-a-stock-unavailable');

      await page.goto(`${BASE_URL}/pos`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(400);
      await page.getByTestId('pos-tab-menu').click();
      await page.getByTestId('pos-menu-search-input').fill(fx.products.spareStockName.slice(0, 6));
      await page.getByTestId('pos-menu-search-input').blur();
      await page.waitForTimeout(250);
      await rec.shotFullPair(page, 'guide-a-stock-pos-card');

      await page.goto(`${BASE_URL}/pos/touch/stock-status`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(350);
      await page.getByTestId(`touch-stock-card-${fx.products.spareStockId}`).click();
      await page.waitForTimeout(350);
      await rec.shotFullPair(page, 'guide-a-stock-available');

      await page.goto(`${BASE_URL}/menu`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(350);
      await rec.shotFullPair(page, 'guide-a-menu-stock-toggle');

      const delProdBtn = page.locator('[data-testid^="delete-product-btn-"]:visible').first();
      if (await delProdBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
        await delProdBtn.click();
        await page.getByTestId('delete-product-dialog').waitFor({ state: 'visible', timeout: 5000 });
        await rec.shotFullPair(page, 'guide-b-menu-delete');
        await page.keyboard.press('Escape');
      }
    }

    if (wants('discounts')) {
      await page.goto(`${BASE_URL}/discounts`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(400);
      await rec.shotFullPair(page, 'guide-a-discounts-list-view');
      await rec.shotFullPair(page, 'guide-a-discount-saved');

      const firstToggle = page.locator('[data-testid^="toggle-discount-"]:visible').first();
      if (await firstToggle.isVisible().catch(() => false)) {
        await firstToggle.click();
        await page.waitForTimeout(350);
        await rec.shotFullPair(page, 'guide-a-discount-disabled');
        await firstToggle.click();
        await page.waitForTimeout(300);
      } else {
        await rec.shotFullPair(page, 'guide-a-discount-disabled');
      }

      await page.getByTestId('create-discount-btn').click();
      await page.getByTestId('discount-form-drawer').waitFor({ state: 'visible', timeout: 5000 });
      await rec.shotFullPair(page, 'guide-a-discount-create');
      await scrollDialogBody(page, 0.75);
      await rec.shotFullPair(page, 'guide-a-discount-create-fields');
      await page.keyboard.press('Escape');

      const delDiscBtn = page.locator('[data-testid^="delete-discount-"]:visible').first();
      if (await delDiscBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
        await delDiscBtn.click();
        await page.getByTestId('confirm-delete-discount-btn').waitFor({ state: 'visible', timeout: 5000 });
        await rec.shotFullPair(page, 'guide-b-discount-delete');
        await page.keyboard.press('Escape');
      }
    }

    if (wants('invoices')) {
      await page.goto(`${BASE_URL}/invoices`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(450);
      await rec.shotFullPair(page, 'guide-a-invoice-list-view');
      await rec.shotFullPair(page, 'guide-pos-invoice-payment-confirmed');
      await rec.shotFullPair(page, 'guide-a-invoice-pending');
      await rec.shotFullPair(page, 'guide-a-invoice-approved');
      await rec.shotFullPair(page, 'guide-a-invoice-voided');

      await page.locator(`[data-testid="view-invoice-btn-${fx.orders.invCashId}"]:visible`).first().click();
      await page.getByTestId('invoice-detail-modal').waitFor({ state: 'visible', timeout: 5000 });
      await rec.shotFullPair(page, 'guide-a-invoice-detail-view');
      await rec.shotFullPair(page, 'guide-a-invoice-detail');
      await rec.shotFullPair(page, 'guide-pos-invoice-reprint-button');
      await page.keyboard.press('Escape');

      await page.locator(`[data-testid="edit-payment-btn-${fx.orders.invCashId}"]:visible`).first().click();
      await page.getByTestId('edit-payment-method-dialog').waitFor({ state: 'visible', timeout: 5000 });
      await rec.shotFullPair(page, 'guide-a-invoice-edit');
      await page.getByTestId('edit-pm-option-SPLIT').click();
      await page.waitForTimeout(200);
      await rec.shotFullPair(page, 'guide-a-invoice-edit-split');
      await page.keyboard.press('Escape');

      await page.locator(`[data-testid="review-payment-btn-${fx.orders.invPendingId}"]:visible`).first().click();
      await page.getByTestId('review-payment-edit-dialog').waitFor({ state: 'visible', timeout: 5000 });
      await rec.shotFullPair(page, 'guide-a-invoice-review');
      await page.keyboard.press('Escape');

      await page.locator(`[data-testid="void-invoice-btn-${fx.orders.invCashId}"]:visible`).first().click();
      await page.getByTestId('void-invoice-dialog').waitFor({ state: 'visible', timeout: 5000 });
      await rec.shotFullPair(page, 'guide-a-invoice-void');
      await page.keyboard.press('Escape');
    }

    if (wants('inventory')) {
      await page.goto(`${BASE_URL}/inventory`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(450);
      await rec.shotFullPair(page, 'guide-a-inventory-list-view');
      await rec.shotFullPair(page, 'guide-a-inventory-saved');
      await rec.shotFullPair(page, 'guide-a-inventory-export-control');

      await page.getByTestId('open-import-drawer-btn').click();
      await page.getByTestId('inventory-import-drawer').waitFor({ state: 'visible', timeout: 5000 });
      await page.getByTestId('supplier-combobox-input').fill('NCC Thực Phẩm Minh Phát');
      await rec.shotFullPair(page, 'guide-a-inventory-supplier');
      await page.getByTestId('ingredient-combobox-input-0').fill('Mì Koreno Hàn Quốc');
      await page.getByTestId('import-unit-input-0').fill('Thùng');
      await page.getByTestId('import-price-input-0').fill('185000');
      await page.getByTestId('import-qty-input-0').fill('2');
      await rec.shotFullPair(page, 'guide-a-inventory-amount');
      await page.getByTestId('payment-source-EXTERNAL').click();
      await page.waitForTimeout(150);
      await rec.shotFullPair(page, 'guide-a-inventory-external');
      await page.keyboard.press('Escape');

      if (fx.inventoryIds.cashDrawerFirstId) {
        await page.locator(`[data-testid="edit-import-btn-${fx.inventoryIds.cashDrawerFirstId}"]:visible`).first().click();
        await page.getByTestId('edit-import-dialog').waitFor({ state: 'visible', timeout: 5000 });
        await rec.shotFullPair(page, 'guide-a-inventory-edit');
        await page.keyboard.press('Escape');

        await page.locator(`[data-testid="delete-import-btn-${fx.inventoryIds.cashDrawerFirstId}"]:visible`).first().click();
        await page.getByTestId('delete-import-confirm-dialog').waitFor({ state: 'visible', timeout: 5000 });
        await rec.shotFullPair(page, 'guide-a-inventory-delete');
        await page.keyboard.press('Escape');
      }
    }

    if (wants('cashflow')) {
      await page.goto(`${BASE_URL}/cashflow`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(450);
      const lonaClose = page.getByTestId('lona-pet-bubble-close');
      if (await lonaClose.isVisible({ timeout: 500 }).catch(() => false)) {
        await lonaClose.click().catch(() => {});
        await page.waitForTimeout(150);
      }
      await rec.shotFullPair(page, 'guide-a-cashflow-overview');
      await rec.shotFullPair(page, 'guide-a-cashflow-export-control');
      await rec.shotFullPair(page, 'guide-a-cashflow-count-entry');

      const detachedWarn = page.getByTestId('cashflow-detached-warning');
      if (await detachedWarn.isVisible({ timeout: 3000 }).catch(() => false)) {
        await detachedWarn.scrollIntoViewIfNeeded();
        await page.waitForTimeout(350);
        const lonaBubbleClose = page.getByTestId('lona-pet-bubble-close');
        if (await lonaBubbleClose.isVisible({ timeout: 800 }).catch(() => false)) {
          await lonaBubbleClose.click().catch(() => {});
          await page.waitForTimeout(150);
        }
        await rec.shotFullPair(page, 'guide-a-cashflow-detached-warning');
      }

      await page.getByTestId('open-default-budget-btn').scrollIntoViewIfNeeded().catch(() => {});
      await page.getByTestId('open-default-budget-btn').click();
      await page.locator('[role="dialog"]').waitFor({ state: 'visible', timeout: 5000 });
      await rec.shotFullPair(page, 'guide-a-cashflow-budget');
      await page.keyboard.press('Escape');

      await page.getByTestId('discrepancy-note-input').scrollIntoViewIfNeeded().catch(() => {});
      await page.waitForTimeout(220);
      await rec.shotFullPair(page, 'guide-a-cashflow-note');

      const compBtn = page.locator('[data-testid^="compensate-settlement-btn-"]').first();
      if (await compBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
        await compBtn.scrollIntoViewIfNeeded().catch(() => {});
      } else {
        await page.getByTestId('cashflow-closer-search').scrollIntoViewIfNeeded().catch(() => {});
      }
      await page.waitForTimeout(220);
      await rec.shotFullPair(page, 'guide-a-cashflow-history-result');

      if (await compBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
        await compBtn.click();
        await page.getByTestId('compensate-settlement-dialog').waitFor({ state: 'visible', timeout: 5000 });
        await rec.shotFullPair(page, 'guide-a-cashflow-compensate');
        await page.keyboard.press('Escape');
      }
    }

    if (wants('payment-qr')) {
      await page.goto(`${BASE_URL}/payment-qr`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(450);
      await rec.shotFullPair(page, 'guide-a-payment-accounts-view');
      await rec.shotFullPair(page, 'guide-a-payment-saved-result');

      await page.getByTestId('btn-create-payment-qr').click();
      await page.getByTestId('payment-qr-form-drawer').waitFor({ state: 'visible', timeout: 5000 });
      await rec.shotFullPair(page, 'guide-a-payment-create');
      await scrollDialogBody(page, 0.78);
      await rec.shotFullPair(page, 'guide-a-payment-limits');
      await page.keyboard.press('Escape');

      if (fx.primaryQrId) {
        const editQrBtn = page.locator('[data-testid^="qr-edit-"]:not([disabled]):visible').first();
        if (await editQrBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
          await editQrBtn.click();
          await page.getByTestId('payment-qr-form-drawer').waitFor({ state: 'visible', timeout: 5000 });
          await rec.shotFullPair(page, 'guide-a-payment-edit');
          await page.keyboard.press('Escape');
        }

        await page.locator(`[data-testid="qr-view-orders-${fx.primaryQrId}"]:visible`).first().click();
        await page.getByTestId('payment-qr-orders-drawer').waitFor({ state: 'visible', timeout: 5000 });
        await page.waitForTimeout(300);
        await rec.shotFullPair(page, 'guide-a-payment-orders');
        await rec.shotFullPair(page, 'guide-a-payment-orders-result');
        await page.keyboard.press('Escape');
      }
    }

    if (wants('employees') || wants('audit')) {
      await page.goto(`${BASE_URL}/employees`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(450);

      if (wants('employees')) {
        await rec.shotFullPair(page, 'guide-a-employee-list-view');
        await rec.shotFullPair(page, 'guide-b-employees-created');

        await page.getByTestId('create-employee-btn').click();
        await page.getByTestId('employee-form-drawer').waitFor({ state: 'visible', timeout: 5000 });
        await rec.shotFullPair(page, 'guide-b-employees-create');
        await scrollDialogBody(page, 0.85);
        const createAccCb = page.getByTestId('create-account-checkbox');
        if (await createAccCb.isVisible().catch(() => false)) {
          await createAccCb.click().catch(() => {});
          await scrollDialogBody(page, 0.95);
        }
        await rec.shotFullPair(page, 'guide-b-employees-account-options');
        await page.keyboard.press('Escape');

        const suspendBtn = page.locator('[data-testid^="toggle-employee-active-btn-"]:not([disabled]):visible').first();
        if (await suspendBtn.isVisible({ timeout: 1500 }).catch(() => false)) {
          await suspendBtn.click();
          await page.getByTestId('employee-status-confirm-dialog').waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});
          await rec.shotFullPair(page, 'guide-b-employees-suspend');
          await page.keyboard.press('Escape');
        }
      }

      if (wants('audit')) {
        await rec.shotFullPair(page, 'guide-b-audit-export-control');
        const empHistBtn = page.locator('button', { hasText: 'Lịch sử thao tác' }).first();
        if (await empHistBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
          await empHistBtn.click();
          await page.getByTestId('audit-record-list').waitFor({ state: 'visible', timeout: 5000 });
          await rec.shotFullPair(page, 'guide-b-audit-list');
          const firstRow = page.getByTestId('audit-record-list').locator('button, [role="button"]').first();
          if (await firstRow.isVisible().catch(() => false)) {
            await firstRow.click().catch(() => {});
            await page.waitForTimeout(250);
          }
          await rec.shotFullPair(page, 'guide-b-audit-detail');
          await page.getByTestId('audit-action-filter-trigger').click().catch(() => {});
          await page.waitForTimeout(200);
          await rec.shotFullPair(page, 'guide-a-audit-date-filter');
          await page.keyboard.press('Escape');
          await page.keyboard.press('Escape');
        }
      }
    }

    if (wants('schedules')) {
      await page.goto(`${BASE_URL}/schedules`, { waitUntil: 'networkidle' });
      await page.getByTestId('schedule-matrix-table').waitFor({ state: 'visible', timeout: 5000 });
      await page.waitForTimeout(350);
      await rec.shotFullPair(page, 'guide-a-schedule-table-view');
      await rec.shotFullPair(page, 'guide-b-schedules-saved');
      await rec.shotFullPair(page, 'guide-a-schedule-copy-control');
      await rec.shotFullPair(page, 'guide-a-schedule-export-control');

      const cellTrig = page.locator('[data-testid="schedule-cell-trigger"]:visible').first();
      if (await cellTrig.isVisible({ timeout: 2000 }).catch(() => false)) {
        await cellTrig.click();
        await page.waitForTimeout(250);
        await rec.shotFullPair(page, 'guide-b-schedules-select');
        const firstOpt = page.locator('[data-testid^="schedule-option-"]').first();
        if (await firstOpt.isVisible().catch(() => false)) {
          await firstOpt.click();
          await page.waitForTimeout(200);
        }
        await rec.shotFullPair(page, 'guide-b-schedules-attendance');
        await page.keyboard.press('Escape');
        await page.getByTestId('next-week-btn').click();
        if (await page.getByTestId('unsaved-week-switch-dialog').isVisible({ timeout: 2000 }).catch(() => false)) {
          await rec.shotFullPair(page, 'guide-b-schedules-unsaved');
          await page.getByTestId('unsaved-week-stay-btn').click();
        }
      }
    }

    if (wants('payroll')) {
      await page.goto(`${BASE_URL}/payroll`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(450);
      await rec.shotFullPair(page, 'guide-a-payroll-table-view');
      await rec.shotFullPair(page, 'guide-a-payroll-export-control');

      await page.getByTestId('open-payroll-config-btn').click();
      await page.getByTestId('payroll-config-dialog').waitFor({ state: 'visible', timeout: 5000 });
      await rec.shotFullPair(page, 'guide-b-payroll-rates');
      await page.keyboard.press('Escape');

      const editPayBtn = page.locator('[data-testid^="edit-payroll-btn-"]:visible').first();
      if (await editPayBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
        await editPayBtn.click();
        await page.getByTestId('edit-employee-payroll-dialog').waitFor({ state: 'visible', timeout: 5000 });
        await rec.shotFullPair(page, 'guide-b-payroll-edit');
        await page.keyboard.press('Escape');
      }

      const advBtn = fx.payrollAdvanceEmployeeId
        ? page.locator(`[data-testid="open-advances-btn-${fx.payrollAdvanceEmployeeId}"]:visible`).first()
        : page.locator('[data-testid^="open-advances-btn-"]:visible').first();
      if (await advBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
        await advBtn.click();
        await page.getByTestId('salary-advance-dialog').waitFor({ state: 'visible', timeout: 5000 });
        await page.waitForTimeout(300);
        await rec.shotFullPair(page, 'guide-b-payroll-advances');
        await page.keyboard.press('Escape');
      }
    }

    if (wants('master-data')) {
      await page.goto(`${BASE_URL}/master-data`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(450);
      await rec.shotFullPair(page, 'guide-a-mdm-list-view');
      await page.getByTestId('create-mdm-btn').click();
      await page.getByTestId('mdm-upsert-dialog').waitFor({ state: 'visible', timeout: 5000 });
      await rec.shotFullPair(page, 'guide-b-mdm-create');
      await page.keyboard.press('Escape');

      const delMdmBtn = page.locator('[data-testid^="delete-mdm-btn-"]:not([disabled]):visible').first();
      if (await delMdmBtn.isVisible({ timeout: 1500 }).catch(() => false)) {
        await delMdmBtn.click();
        await page.getByTestId('delete-mdm-dialog').waitFor({ state: 'visible', timeout: 5000 });
        await rec.shotFullPair(page, 'guide-b-mdm-delete');
        await page.keyboard.press('Escape');
      }
    }

    if (wants('rbac')) {
      await page.goto(`${BASE_URL}/rbac`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(450);
      await rec.shotFullPair(page, 'guide-a-rbac-list-view');
      await rec.shotFullPair(page, 'guide-b-rbac-index');

      await page.getByTestId('create-user-btn').click();
      await page.getByTestId('create-user-drawer').waitFor({ state: 'visible', timeout: 5000 });
      await rec.shotFullPair(page, 'guide-b-rbac-create');
      await page.getByTestId('create-user-employee-select').click().catch(() => {});
      await page.waitForTimeout(200);
      await rec.shotFullPair(page, 'guide-b-rbac-select-employee');
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');

      const accDetailsBtn = page.locator('[data-testid^="open-account-details-btn-"]:not([disabled]):visible').last();
      if (await accDetailsBtn.isVisible({ timeout: 1500 }).catch(() => false)) {
        await accDetailsBtn.click();
        await page.getByTestId('account-details-drawer').waitFor({ state: 'visible', timeout: 5000 });
        await rec.shotFullPair(page, 'guide-b-rbac-details');
        await page.keyboard.press('Escape');
      }

      const permsBtn = page.locator('[data-testid^="open-permissions-btn-"]:not([disabled]):visible').last();
      if (await permsBtn.isVisible({ timeout: 1500 }).catch(() => false)) {
        await permsBtn.click();
        await page.getByTestId('permissions-drawer').waitFor({ state: 'visible', timeout: 5000 });
        await rec.shotFullPair(page, 'guide-b-rbac-permissions');
        await page.keyboard.press('Escape');
      }

      const sessHistBtn = page.locator('[data-testid^="session-history-btn-"]:not([disabled]):visible').last();
      if (await sessHistBtn.isVisible({ timeout: 1500 }).catch(() => false)) {
        await sessHistBtn.click();
        await page.getByTestId('user-session-history-dialog').waitFor({ state: 'visible', timeout: 5000 });
        await rec.shotFullPair(page, 'guide-b-rbac-sessions');
        await page.keyboard.press('Escape');
      }
    }

    if (wants('system-errors')) {
      await page.goto(`${BASE_URL}/system-errors`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(450);
      await rec.shotFullPair(page, 'guide-a-system-errors-list');

      const selectAll = page.getByTestId('system-errors-select-all');
      if (await selectAll.isVisible({ timeout: 2000 }).catch(() => false)) {
        await selectAll.click();
        await page.getByTestId('system-errors-bulk-bar').waitFor({ state: 'visible', timeout: 5000 });
        await rec.shotFullPair(page, 'guide-b-system-errors-bulk');
        await page.getByTestId('system-errors-bulk-clear').click();
        await page.waitForTimeout(150);
      }

      const viewErrBtn = fx.systemErrorPosIssueId
        ? page.locator(`[data-testid="system-error-view-${fx.systemErrorPosIssueId}"]:visible`).first()
        : page.locator('[data-testid^="system-error-view-"]:visible').first();
      if (await viewErrBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
        await viewErrBtn.click();
        await page.getByTestId('system-error-detail-drawer').waitFor({ state: 'visible', timeout: 5000 });
        await page.waitForTimeout(350);
        await rec.shotFullPair(page, 'guide-b-system-errors-detail');
        await page.keyboard.press('Escape');
      }
    }

    if (wants('lona')) {
      await page.goto(`${BASE_URL}/dashboard`, { waitUntil: 'networkidle' });
      await page.getByTestId('navbar-ai-assistant-btn').click();
      await page.getByTestId('ai-assistant-drawer').waitFor({ state: 'visible', timeout: 5000 });
      await rec.shotFullPair(page, 'guide-b-lona-open');

      const chip = page.locator('[data-testid^="ai-chip-"]').first();
      if (await chip.isVisible({ timeout: 1500 }).catch(() => false)) {
        await chip.click();
        await page.waitForTimeout(1500);
      } else {
        await page.getByTestId('ai-drawer-input').fill('Hướng dẫn mở ca');
        await page.getByTestId('ai-drawer-send-btn').click();
        await page.waitForTimeout(1500);
      }
      await rec.shotFullPair(page, 'guide-b-lona-question');
      await page.getByTestId('ai-drawer-expand-btn').click();
      await page.waitForTimeout(250);
      await rec.shotFullPair(page, 'guide-b-lona-expanded');
      await page.keyboard.press('Escape');
    }

    if (wants('pos-printer')) {
      await page.goto(`${BASE_URL}/pos/printer`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(450);
      await rec.shotFullPair(page, 'guide-pos-printer-page-heading');
      await rec.shotFullPair(page, 'guide-pos-printer-driver-options');
      await rec.shotFullPair(page, 'pilot-printer');

      await page.getByTestId('printer-driver-option-RAWBT_USB').click();
      await page.waitForTimeout(200);
      await rec.shotFullPair(page, 'guide-pos-printer-rawbt-usb');
      await page.getByTestId('rawbt-guide-tab-wifi').click().catch(() => {});
      await page.waitForTimeout(200);
      await rec.shotFullPair(page, 'guide-pos-printer-rawbt-network');

      await page.getByTestId('printer-driver-option-LAN_ESCPOS').click();
      await page.waitForTimeout(200);
      await rec.shotFullPair(page, 'guide-pos-printer-lan-settings');

      await page.getByTestId('printer-driver-option-BROWSER').click();
      await page.waitForTimeout(200);
      await page.getByTestId('btn-test-thermal-print').click();
      await page.waitForTimeout(300);
      await rec.shotFullPair(page, 'guide-pos-printer-test-button');
      await rec.shotFullPair(page, 'guide-pos-printer-verify');

      const kickBtn = page.getByTestId('btn-test-cash-drawer-kick');
      await kickBtn.scrollIntoViewIfNeeded();
      await page.waitForTimeout(200);
      await rec.shotFullPair(page, 'guide-pos-printer-cash-drawer');
    }

    if (wants('pos')) {
      await page.goto(`${BASE_URL}/pos`, { waitUntil: 'networkidle' });
      await page.evaluate(() => {
        window.print = () => {};
      });
      await page.waitForTimeout(500);
      await dismissToasts(page);

      await rec.shotFullPair(page, 'guide-pos-qr-pending-tiles');
      await rec.shotFullPair(page, 'guide-pos-table-management-button');
      await rec.shotFullPair(page, 'guide-pos-draft-creation-controls');

      const draftsSec = page.getByTestId('pos-parked-drafts');
      if (await draftsSec.isVisible().catch(() => false)) {
        await draftsSec.scrollIntoViewIfNeeded();
        await page.waitForTimeout(200);
      }
      await rec.shotFullPair(page, 'guide-pos-draft-saved');
      await page.evaluate(() => window.scrollTo(0, 0));

      await page.getByTestId('mobile-alerts-menu-trigger').click();
      await page.getByTestId('mobile-alerts-popover').waitFor({ state: 'visible', timeout: 5000 });
      await rec.shotFullPair(page, 'guide-pos-order-alerts');
      await page.keyboard.press('Escape');

      await page.getByTestId('open-table-manager-btn').click();
      await page.getByTestId('table-manage-dialog').waitFor({ state: 'visible', timeout: 5000 });
      await rec.shotFullPair(page, 'guide-pos-qr-table-management');
      await page.keyboard.press('Escape');

      await page.getByTestId('open-qr-security-btn').click();
      await page.getByTestId('qr-security-config-dialog').waitFor({ state: 'visible', timeout: 5000 });
      await rec.shotFullPair(page, 'guide-pos-qr-security');
      await page.keyboard.press('Escape');

      // Resume Draft 1 & create untargeted draft -> menu products + save draft + item options
      await ensureTablesTab(page);
      await page.getByTestId(`pos-resume-draft-${fx.drafts.draft1Id}`).click();
      await page.waitForTimeout(250);
      await rec.shotFullPair(page, 'guide-pos-draft-item-overview');

      await ensureTablesTab(page);
      await page.getByTestId('create-untargeted-draft-btn').click();
      await page.getByTestId('pos-tab-menu').click().catch(() => {});
      await page.waitForTimeout(250);
      await rec.shotFullPair(page, 'guide-pos-draft-menu-product');
      const cocaBtn = page.getByTestId(`pos-quick-add-product-${fx.products.cocaId}`);
      if (await cocaBtn.isVisible({ timeout: 1500 }).catch(() => false)) {
        await cocaBtn.click();
        await page.waitForTimeout(200);
      }
      await rec.shotFullPair(page, 'guide-pos-new-order-details');
      await rec.shotFullPair(page, 'guide-pos-draft-save-button');

      await page.getByTestId('pos-menu-search-input').fill('');
      await page.getByTestId('pos-menu-search-input').blur();
      const noodleCard = page.getByTestId(`pos-menu-product-${fx.products.withModId}`);
      if (await noodleCard.isVisible({ timeout: 2000 }).catch(() => false)) {
        await noodleCard.click();
        await page.getByTestId('pos-modifier-modal').waitFor({ state: 'visible', timeout: 3000 });
        await rec.shotFullPair(page, 'guide-pos-item-options');
        await page.keyboard.press('Escape');
      }

      // Delete Draft 2
      await ensureTablesTab(page);
      await page.getByTestId(`pos-resume-draft-${fx.drafts.draft2Id}`).click();
      await page.waitForTimeout(200);
      const delDraftBtn = page.getByTestId('pos-discard-draft-btn');
      if (await delDraftBtn.isVisible({ timeout: 1500 }).catch(() => false)) {
        await delDraftBtn.click();
        const confDel = page.getByTestId('confirm-discard-draft');
        if (await confDel.isVisible({ timeout: 2000 }).catch(() => false)) {
          await rec.shotFullPair(page, 'guide-pos-draft-delete-confirm');
          await confDel.click();
          await page.waitForTimeout(350);
          await ensureTablesTab(page);
          await rec.shotFullPair(page, 'guide-pos-draft-delete-result');
        }
      }

      // Bàn 03 Pending QR -> approve Bàn 09 -> approved status
      await ensureTablesTab(page);
      await page.getByTestId(`table-card-${fx.tables.qrPending1.id}`).click();
      await page.waitForTimeout(300);
      await rec.shotFullPair(page, 'guide-pos-approve-qr-order');

      await ensureTablesTab(page);
      await page.getByTestId(`table-card-${fx.tables.qrApproveTarget.id}`).click();
      await page.waitForTimeout(300);
      await page.getByTestId('approve-qr-order-btn').click();
      await page.waitForTimeout(450);
      await rec.shotFullPair(page, 'guide-pos-approved-order-status');

      // Bàn 06 multi-batch -> Send to kitchen button, Batch reprint, Additional batches, Split Provisional, Split Checkout
      await ensureTablesTab(page);
      await page.getByTestId(`table-card-${fx.tables.multiBatch.id}`).click();
      await page.waitForTimeout(350);
      await rec.shotFullPair(page, 'guide-pos-send-to-kitchen-button');
      await rec.shotFullPair(page, 'guide-pos-kitchen-batch-reprint');
      await rec.shotFullPair(page, 'guide-pos-additional-item-batches');

      await page.getByTestId('btn-provisional-bill').click();
      await page.waitForTimeout(200);
      await rec.shotFullPair(page, 'guide-pos-split-provisional-entry');
      await page.getByTestId('provisional-option-split').click();
      await page.getByTestId('split-order-items-dialog').waitFor({ state: 'visible', timeout: 5000 });
      await page.locator('[data-testid^="split-item-toggle-"]').first().click();
      await page.waitForTimeout(180);
      await rec.shotFullPair(page, 'guide-pos-split-provisional-dialog');
      await page.getByTestId('confirm-split-provisional-btn').click();
      await page.getByTestId('split-order-items-dialog').waitFor({ state: 'hidden', timeout: 5000 });
      await page.waitForTimeout(300);
      await rec.shotPrintSlipPair(page, 'guide-pos-split-provisional-preview');
      await dismissToasts(page);

      await page.getByTestId('btn-provisional-bill').click();
      await page.waitForTimeout(200);
      await page.getByTestId('provisional-option-all').click();
      await page.waitForTimeout(300);
      await rec.shotPrintSlipPair(page, 'pilot-provisional');
      await dismissToasts(page);

      await page.getByTestId('btn-quick-cancel-order').click();
      await page.getByTestId('cancel-order-confirm-dialog').waitFor({ state: 'visible', timeout: 5000 });
      await rec.shotFullPair(page, 'guide-pos-cancel-with-kitchen-warning');
      await page.keyboard.press('Escape');

      await page.getByTestId('btn-checkout').click();
      await page.waitForTimeout(200);
      await rec.shotFullPair(page, 'guide-pos-split-checkout-entry');
      await page.getByTestId('checkout-option-split').click();
      await page.getByTestId('split-order-items-dialog').waitFor({ state: 'visible', timeout: 5000 });
      await page.locator('[data-testid^="split-item-toggle-"]').first().click();
      await page.waitForTimeout(200);
      await rec.shotFullPair(page, 'guide-pos-split-checkout-one');
      await page.getByTestId('confirm-split-checkout-noprint-btn').click();
      await page.waitForTimeout(450);
      await rec.shotFullPair(page, 'guide-pos-split-checkout-remaining');

      await page.getByTestId('btn-checkout').click();
      await page.waitForTimeout(200);
      await page.getByTestId('checkout-option-split').click();
      await page.getByTestId('split-order-items-dialog').waitFor({ state: 'visible', timeout: 5000 });
      const remToggles = page.locator('[data-testid^="split-item-toggle-"]');
      const remCnt = await remToggles.count();
      for (let i = 0; i < remCnt; i++) {
        await remToggles.nth(i).click();
      }
      await page.waitForTimeout(200);
      await rec.shotFullPair(page, 'guide-pos-split-checkout-all');
      await page.getByTestId('confirm-split-checkout-noprint-btn').click();
      await page.waitForTimeout(450);
      await ensureTablesTab(page);
      await rec.shotFullPair(page, 'guide-pos-split-checkout-released');

      // Discounts & Full Checkout on Bàn 07
      await ensureTablesTab(page);
      const tkCard = page.locator('[data-testid^="takeaway-card-"]').first();
      if (await tkCard.isVisible().catch(() => false)) {
        await tkCard.click();
        await page.waitForTimeout(250);
        await page.getByTestId('btn-open-discount').click();
        await page.getByTestId('pos-discount-dialog').waitFor({ state: 'visible', timeout: 5000 });
        if (fx.minOrderDiscountCode) {
          await page.getByTestId('pos-discount-code-input').fill(fx.minOrderDiscountCode);
          await page.getByTestId('submit-pos-discount-code-btn').click();
          await page.waitForTimeout(300);
        }
        await rec.shotFullPair(page, 'guide-a-discount-minimum-notice');
        await page.keyboard.press('Escape');
      }

      await ensureTablesTab(page);
      await page.getByTestId(`table-card-${fx.tables.serveA.id}`).click();
      await page.waitForTimeout(300);
      await page.getByTestId('btn-open-discount').click();
      await page.getByTestId('pos-discount-dialog').waitFor({ state: 'visible', timeout: 5000 });
      await rec.shotFullPair(page, 'guide-pos-discount-entry');
      await page.getByTestId('discount-tab-manual').click();
      await page.getByTestId('manual-discount-value-input').fill('10000');
      await page.getByTestId('manual-discount-reason-input').fill('Khách quen giảm 10k');
      await rec.shotFullPair(page, 'guide-pos-manual-discount');
      await page.getByTestId('submit-manual-discount-btn').click();
      await page.waitForTimeout(350);
      await rec.shotFullPair(page, 'guide-a-discount-amount-result');

      // Table Actions on Bàn 07 & Bàn 08 (Move, Swap, Merge, Takeaway)
      await page.getByTestId('btn-table-action').click();
      await page.getByTestId('table-action-dialog').waitFor({ state: 'visible', timeout: 5000 });
      await page.getByTestId('table-action-type-MOVE').click();
      await page.getByTestId(`target-table-${fx.tables.free1.id}`).click().catch(() => {});
      await rec.shotFullPair(page, 'guide-pos-table-move-choose');
      await page.getByTestId('table-action-reason-input').fill('Khách chuyển sang bàn thoáng hơn').catch(() => {});
      await page.getByTestId('confirm-table-action-btn').click();
      await page.waitForTimeout(450);
      await ensureTablesTab(page);
      await rec.shotFullPair(page, 'guide-pos-table-move-result');

      await page.getByTestId(`table-card-${fx.tables.free1.id}`).click();
      await page.waitForTimeout(250);
      await page.getByTestId('btn-table-action').click();
      await page.getByTestId('table-action-dialog').waitFor({ state: 'visible', timeout: 5000 });
      await page.getByTestId('table-action-type-SWAP').click();
      await page.getByTestId(`target-table-${fx.tables.serveB.id}`).click().catch(() => {});
      await rec.shotFullPair(page, 'guide-pos-table-swap-choose');
      await page.getByTestId('table-action-reason-input').fill('Đổi vị trí 2 nhóm khách').catch(() => {});
      await page.getByTestId('confirm-table-action-btn').click();
      await page.waitForTimeout(450);
      await ensureTablesTab(page);
      await rec.shotFullPair(page, 'guide-pos-table-swap-result');

      await page.getByTestId(`table-card-${fx.tables.free1.id}`).click();
      await page.waitForTimeout(250);
      await page.getByTestId('btn-table-action').click();
      await page.getByTestId('table-action-dialog').waitFor({ state: 'visible', timeout: 5000 });
      await page.getByTestId('table-action-type-MERGE').click();
      await page.getByTestId(`target-table-${fx.tables.serveB.id}`).click().catch(() => {});
      await rec.shotFullPair(page, 'guide-pos-table-merge-choose');
      await page.getByTestId('table-action-reason-input').fill('Hai bàn nhập chung hóa đơn').catch(() => {});
      await page.getByTestId('confirm-table-action-btn').click();
      await page.waitForTimeout(450);
      await ensureTablesTab(page);
      await rec.shotFullPair(page, 'guide-pos-table-merge-result');

      await page.getByTestId(`table-card-${fx.tables.serveB.id}`).click();
      await page.waitForTimeout(250);
      await page.getByTestId('btn-checkout').click();
      await page.waitForTimeout(200);
      const optAll = page.getByTestId('checkout-option-all');
      if (await optAll.isVisible({ timeout: 500 }).catch(() => false)) await optAll.click();
      await page.getByTestId('checkout-confirm-dialog').waitFor({ state: 'visible', timeout: 5000 });
      await rec.shotFullPair(page, 'guide-pos-checkout-full-dialog');
      await page.getByTestId('payment-method-SPLIT').click();
      await page.waitForTimeout(300);
      await page.getByTestId('split-cash-input').fill('50000').catch(() => {});
      await page.waitForTimeout(250);
      await rec.shotFullPair(page, 'pilot-checkout');
      await page.keyboard.press('Escape');

      await page.getByTestId('btn-table-action').click();
      await page.getByTestId('table-action-dialog').waitFor({ state: 'visible', timeout: 5000 });
      await page.getByTestId('table-action-type-TO_TAKEAWAY').click();
      await rec.shotFullPair(page, 'guide-pos-table-takeaway-choose');
      await page.getByTestId('table-action-reason-input').fill('Khách gói mang về').catch(() => {});
      await page.getByTestId('confirm-table-action-btn').click();
      await page.waitForTimeout(450);
      await ensureTablesTab(page);
      await rec.shotFullPair(page, 'guide-pos-table-takeaway-result');

      await ensureTablesTab(page);
      await page.getByTestId(`table-card-${fx.tables.qrApproveTarget.id}`).click();
      await page.waitForTimeout(250);
      await page.getByTestId('btn-checkout').click();
      const optAll2 = page.getByTestId('checkout-option-all');
      if (await optAll2.isVisible({ timeout: 500 }).catch(() => false)) await optAll2.click();
      await page.getByTestId('checkout-confirm-dialog').waitFor({ state: 'visible', timeout: 5000 });
      await page.getByTestId('checkout-confirm-noprint-btn').click();
      await page.waitForTimeout(450);
      await ensureTablesTab(page);
      await rec.shotFullPair(page, 'pilot-table-released');

      // 2-Layer Table Turnover: Counter Settling Strip, Restore-to-Table Dialog, Dual Order Disambiguation & Queued Confirm
      await ensureTablesTab(page);
      await page.getByTestId('counter-settling-strip').waitFor({ state: 'visible', timeout: 5000 });
      await page.getByTestId(`counter-settling-card-${fx.orders.detached.orderId}`).click();
      await page.waitForTimeout(300);
      await rec.shotFullPair(page, 'guide-pos-turnover-settling');

      // Occupy original table (Bàn 11) with a new guest QR order so RestoreTableDialog prompts for an available target table
      await page.request.post('/api/v1/public/orders/qr', {
        data: { qrToken: fx.tables.detached.qrToken, items: [{ productId: fx.products.cocaId, quantity: 1 }] },
      });
      await page.reload({ waitUntil: 'networkidle' });
      await page.evaluate(() => {
        window.print = () => {};
      });
      await dismissToasts(page);
      await ensureTablesTab(page);
      await page.getByTestId(`counter-settling-card-${fx.orders.detached.orderId}`).click();
      await page.waitForTimeout(250);
      await page.getByTestId('btn-restore-detached-table').click();
      await page.getByTestId('restore-table-dialog').waitFor({ state: 'visible', timeout: 5000 });
      await rec.shotFullPair(page, 'guide-pos-turnover-restore');
      await page.keyboard.press('Escape');

      await ensureTablesTab(page);
      await page.getByTestId(`table-card-${fx.tables.dualQueued.id}`).click();
      await page.getByTestId('table-dual-order-dialog').waitFor({ state: 'visible', timeout: 5000 });
      await rec.shotFullPair(page, 'guide-pos-turnover-dual-dialog');
      await page.getByTestId('dual-order-pick-queued').click();
      await page.waitForTimeout(300);
      await page.getByTestId('approve-qr-order-btn').click();
      await page.getByTestId('queued-order-confirm-dialog').waitFor({ state: 'visible', timeout: 5000 });
      await rec.shotFullPair(page, 'guide-pos-turnover-queued-confirm');
      await page.keyboard.press('Escape');
    }
  } finally {
    await ctx.close();
  }
}
