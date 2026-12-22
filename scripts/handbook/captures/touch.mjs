import {
  BASE_URL,
  captureLoginConflict,
  dismissToasts,
  freezeClock,
  loginUi,
  scrollDialogBody,
} from '../lib/capture-helpers.mjs';

const TOUCH_MAIN_MODULES = [
  'auth',
  'pos-touch',
  'profile',
  'lona',
  'store-settings',
  'pos-printer',
  'dashboard',
  'menu',
  'discounts',
  'invoices',
  'inventory',
  'cashflow',
  'payment-qr',
];

export async function runTouchCaptures({ browser, selectedModules, fixtures: fx, rec }) {
  const wants = (m) => selectedModules.has(m);

  // =========================================================================
  // 1. TOUCH 1024x768 — READ-ONLY (adminview)
  // =========================================================================
  if (wants('pos-touch')) {
    const ctxRo = await browser.newContext({
      baseURL: BASE_URL,
      viewport: { width: 1024, height: 768 },
      deviceScaleFactor: 1,
      hasTouch: true,
    });
    try {
      const roPage = await ctxRo.newPage();
      await freezeClock(roPage);
      await loginUi(roPage, 'adminview');
      await roPage.goto(`${BASE_URL}/pos/touch`, { waitUntil: 'networkidle' });
      await roPage.waitForTimeout(450);
      await rec.shotFullPair(roPage, 'guide-pos-touch-view-without-create');
    } finally {
      await ctxRo.close();
    }
  }

  if (!TOUCH_MAIN_MODULES.some(wants)) {
    return;
  }

  // =========================================================================
  // 2. TOUCH 1024x768 — MAIN SUPERADMIN CAPTURE
  // =========================================================================
  const ctx = await browser.newContext({
    baseURL: BASE_URL,
    viewport: { width: 1024, height: 768 },
    deviceScaleFactor: 1,
    hasTouch: true,
  });
  try {
    const page = await ctx.newPage();
    await freezeClock(page);
    await loginUi(page, 'superadmin');

    if (wants('auth')) {
      await captureLoginConflict(browser, rec, 'guide-t-staff-login', {
        viewport: { width: 1024, height: 768 },
        deviceScaleFactor: 1,
        hasTouch: true,
      });
    }

    if (wants('pos-touch') || wants('profile') || wants('lona')) {
      await page.goto(`${BASE_URL}/pos/touch/hub`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(450);
      if (wants('pos-touch')) {
        await rec.shotFullPair(page, 'guide-pos-touch-hub-nav');
      }
      if (wants('profile')) {
        await rec.shotFullPair(page, 'guide-t-profile-signout');
      }
      if (wants('lona')) {
        await page.getByTestId('touch-hub-ai-btn').click();
        await page.getByTestId('ai-assistant-drawer').waitFor({ state: 'visible', timeout: 5000 });
        await rec.shotFullPair(page, 'guide-t-lona-open');
        const chip = page.locator('[data-testid^="ai-chip-"]').first();
        if (await chip.isVisible({ timeout: 1500 }).catch(() => false)) {
          await chip.click();
          await page.waitForTimeout(1500);
        } else {
          await page.getByTestId('ai-drawer-input').fill('Hướng dẫn tách đơn');
          await page.getByTestId('ai-drawer-send-btn').click();
          await page.waitForTimeout(1500);
        }
        await rec.shotFullPair(page, 'guide-t-lona-question');
        await page.getByTestId('ai-drawer-expand-btn').click();
        await page.waitForTimeout(250);
        await rec.shotFullPair(page, 'guide-t-lona-expanded');
        await page.keyboard.press('Escape');
      }
    }

    if (wants('profile')) {
      await page.goto(`${BASE_URL}/pos/touch/profile`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(400);
      await rec.shotFullPair(page, 'guide-t-profile-view');
      const sessCard = page.getByTestId('profile-session-permissions-card');
      if (await sessCard.isVisible().catch(() => false)) {
        await sessCard.scrollIntoViewIfNeeded();
        await page.waitForTimeout(200);
      }
      await rec.shotFullPair(page, 'guide-t-profile-session');
      const pwdCard = page.getByTestId('profile-password-form');
      if (await pwdCard.isVisible().catch(() => false)) {
        await pwdCard.scrollIntoViewIfNeeded();
        await page.waitForTimeout(200);
      }
      await rec.shotFullPair(page, 'guide-t-profile-security');
      const mfaEl = page.locator('section, div', { hasText: 'Xác thực hai bước' }).filter({ hasText: /2FA|Authenticator/ }).first();
      if (await mfaEl.isVisible().catch(() => false)) {
        await mfaEl.scrollIntoViewIfNeeded();
        await page.waitForTimeout(200);
      }
      await rec.shotFullPair(page, 'guide-t-profile-mfa');
      const prefCard = page.getByTestId('profile-personal-preferences-card');
      if (await prefCard.isVisible().catch(() => false)) {
        await prefCard.scrollIntoViewIfNeeded();
        await page.waitForTimeout(200);
      }
      await rec.shotFullPair(page, 'guide-t-profile-personal');
    }

    if (wants('store-settings')) {
      await page.goto(`${BASE_URL}/pos/touch/settings`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(400);
      await rec.shotFullPair(page, 'guide-t-settings-tabs');
      for (const [tabLabel, imgName] of [
        ['Thông tin quán', 'guide-t-settings-brand'],
        ['Giao diện', 'guide-t-settings-theme'],
        ['Trang khách QR', 'guide-t-settings-qr'],
        ['Phiếu in', 'guide-t-settings-receipt'],
        ['Menu & Tiêu đề trang', 'guide-t-settings-nav'],
        ['Thông báo', 'guide-t-settings-msg'],
      ]) {
        await page.locator('main button', { hasText: tabLabel }).first().click();
        await page.waitForTimeout(250);
        await rec.shotFullPair(page, imgName);
        if (imgName === 'guide-t-settings-qr') {
          const qrGuard = page.getByTestId('qr-note-guard-settings-card');
          if (await qrGuard.isVisible().catch(() => false)) {
            await qrGuard.scrollIntoViewIfNeeded();
            await page.waitForTimeout(200);
            await rec.shotFullPair(page, 'guide-t-settings-qr-note');
            await page.evaluate(() => window.scrollTo(0, 0));
          }
        }
        if (imgName === 'guide-t-settings-nav') {
          const touchNavPanel = page.getByTestId('touch-bottom-nav-customization-panel');
          await touchNavPanel.waitFor({ state: 'visible', timeout: 5000 });
          await touchNavPanel.scrollIntoViewIfNeeded();
          await page.waitForTimeout(220);
          await rec.shotFullPair(page, 'guide-t-settings-touch-nav');
          await page.evaluate(() => window.scrollTo(0, 0));
        }
      }
    }

    if (wants('pos-printer')) {
      await page.goto(`${BASE_URL}/pos/touch/printer`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(400);
      await rec.shotFullPair(page, 'guide-t-printer-heading');
      await rec.shotFullPair(page, 'guide-t-printer-drivers');
      await page.getByTestId('printer-driver-option-RAWBT_USB').click();
      await page.waitForTimeout(200);
      await rec.shotFullPair(page, 'guide-t-printer-rawbt-usb');
      await page.getByTestId('rawbt-guide-tab-wifi').click().catch(() => {});
      await page.waitForTimeout(200);
      await rec.shotFullPair(page, 'guide-t-printer-rawbt-network');
      await page.getByTestId('printer-driver-option-LAN_ESCPOS').click();
      await page.waitForTimeout(200);
      await rec.shotFullPair(page, 'guide-t-printer-lan');
      await page.getByTestId('printer-driver-option-BROWSER').click();
      await page.waitForTimeout(200);
      await page.getByTestId('btn-test-thermal-print').click();
      await page.waitForTimeout(300);
      await rec.shotFullPair(page, 'guide-t-printer-actions');
      await rec.shotFullPair(page, 'guide-t-printer-verify');
      const kickBtn = page.getByTestId('btn-test-cash-drawer-kick');
      await kickBtn.scrollIntoViewIfNeeded();
      await page.waitForTimeout(200);
      await rec.shotFullPair(page, 'guide-t-printer-cash-drawer');
    }

    if (wants('dashboard')) {
      await page.goto(`${BASE_URL}/pos/touch/dashboard`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(450);
      await rec.shotFullPair(page, 'guide-t-dashboard-controls');
      await rec.shotFullPair(page, 'guide-t-dashboard-overview');
      await rec.shotFullPair(page, 'guide-t-dashboard-invoices');
      await rec.shotFullPair(page, 'guide-t-dashboard-export');
      const dashTables = page.getByTestId('dashboard-live-tables-grid');
      await dashTables.scrollIntoViewIfNeeded();
      await page.waitForTimeout(250);
      await rec.shotFullPair(page, 'guide-t-dashboard-tables');
      const dashSales = page.getByTestId('daily-item-sales-section');
      await dashSales.scrollIntoViewIfNeeded();
      await page.waitForTimeout(250);
      await rec.shotFullPair(page, 'guide-t-dashboard-sales-counts');
      await rec.shotFullPair(page, 'guide-t-dashboard-sales-money');
    }

    if (wants('menu')) {
      await page.goto(`${BASE_URL}/pos/touch/menu`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(450);
      await rec.shotFullPair(page, 'guide-t-menu-list');
      await rec.shotFullPair(page, 'guide-t-menu-export');
      await rec.shotFullPair(page, 'guide-t-menu-import');

      await page.getByTestId('open-station-manager-btn').click();
      await page.getByTestId('station-manage-dialog').waitFor({ state: 'visible', timeout: 5000 });
      await rec.shotFullPair(page, 'guide-t-menu-stations');
      await page.keyboard.press('Escape');

      await page.getByTestId('create-product-btn').click();
      await page.getByTestId('product-form-drawer').waitFor({ state: 'visible', timeout: 5000 });
      await rec.shotFullPair(page, 'guide-t-menu-create');
      await scrollDialogBody(page, 0.35);
      await rec.shotFullPair(page, 'guide-t-menu-combo');
      await page.keyboard.press('Escape');
      const discBtn = page.getByTestId('unsaved-discard-close-btn');
      if (await discBtn.isVisible({ timeout: 500 }).catch(() => false)) await discBtn.click();

      await page.locator(`[data-testid="edit-product-btn-${fx.products.withModId}"]:visible`).first().click();
      await page.getByTestId('product-form-drawer').waitFor({ state: 'visible', timeout: 5000 });
      await scrollDialogBody(page, 0.72);
      await rec.shotFullPair(page, 'guide-t-menu-modifiers');
      const prevBtn = page.getByTestId('product-form-drawer').locator('button', { hasText: /Xem thử|Preview/i }).first();
      if (await prevBtn.isVisible({ timeout: 1500 }).catch(() => false)) {
        await prevBtn.click();
        await page.getByTestId('product-modifier-preview-dialog').waitFor({ state: 'visible', timeout: 5000 });
        await rec.shotFullPair(page, 'guide-t-menu-preview');
        await page.keyboard.press('Escape');
      } else {
        await rec.shotFullPair(page, 'guide-t-menu-preview');
      }
      await page.keyboard.press('Escape');

      const delProdBtn = page.locator('[data-testid^="delete-product-btn-"]:visible').first();
      if (await delProdBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
        await delProdBtn.click();
        await page.getByTestId('delete-product-dialog').waitFor({ state: 'visible', timeout: 5000 });
        await rec.shotFullPair(page, 'guide-t-menu-delete');
        await page.keyboard.press('Escape');
      }

      // Touch Stock Status (/pos/touch/stock-status + POS card)
      await page.goto(`${BASE_URL}/pos/touch/stock-status`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(400);
      await page.getByTestId('touch-stock-search-input').fill(fx.products.spareStockName.slice(0, 6));
      await page.getByTestId('touch-stock-search-input').blur();
      await page.waitForTimeout(250);
      await rec.shotFullPair(page, 'guide-t-stock-search');
      await page.getByTestId(`touch-stock-card-${fx.products.spareStockId}`).click();
      await page.waitForTimeout(350);
      await rec.shotFullPair(page, 'guide-t-stock-unavailable');

      await page.goto(`${BASE_URL}/pos/touch`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(400);
      await page.getByTestId(`touch-table-card-${fx.tables.free2.id}`).click();
      await page.waitForTimeout(300);
      await page.getByTestId('touch-menu-search').fill(fx.products.spareStockName.slice(0, 6));
      await page.getByTestId('touch-menu-search').blur();
      await page.waitForTimeout(250);
      await rec.shotFullPair(page, 'guide-t-stock-pos-unavailable');

      await page.goto(`${BASE_URL}/pos/touch/stock-status`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(350);
      await page.getByTestId(`touch-stock-card-${fx.products.spareStockId}`).click();
      await page.waitForTimeout(350);
      await rec.shotFullPair(page, 'guide-t-stock-available');
    }

    if (wants('discounts')) {
      await page.goto(`${BASE_URL}/pos/touch/discounts`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(400);
      await rec.shotFullPair(page, 'guide-t-discounts-list');
      await rec.shotFullPair(page, 'guide-t-discount-saved');
      const tog = page.locator('[data-testid^="toggle-discount-"]:visible').first();
      if (await tog.isVisible().catch(() => false)) {
        await tog.click();
        await page.waitForTimeout(300);
        await rec.shotFullPair(page, 'guide-t-discount-disabled');
        await tog.click();
        await page.waitForTimeout(250);
      } else {
        await rec.shotFullPair(page, 'guide-t-discount-disabled');
      }
      await page.getByTestId('create-discount-btn').click();
      await page.getByTestId('discount-form-drawer').waitFor({ state: 'visible', timeout: 5000 });
      await rec.shotFullPair(page, 'guide-t-discount-create');
      await scrollDialogBody(page, 0.72);
      await rec.shotFullPair(page, 'guide-t-discount-create-fields');
      await page.keyboard.press('Escape');

      const delDiscBtn = page.locator('[data-testid^="delete-discount-"]:visible').first();
      if (await delDiscBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
        await delDiscBtn.click();
        await page.getByTestId('confirm-delete-discount-btn').waitFor({ state: 'visible', timeout: 5000 });
        await rec.shotFullPair(page, 'guide-t-discount-delete');
        await page.keyboard.press('Escape');
      }
    }

    if (wants('invoices')) {
      await page.goto(`${BASE_URL}/pos/touch/invoices`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(450);
      await rec.shotFullPair(page, 'guide-t-invoices-list');
      await rec.shotFullPair(page, 'guide-t-invoice-pending');
      await rec.shotFullPair(page, 'guide-t-invoice-approved');
      await rec.shotFullPair(page, 'guide-t-invoice-voided');

      await page.locator(`[data-testid="view-invoice-btn-${fx.orders.invCashId}"]:visible`).first().click();
      await page.getByTestId('invoice-detail-modal').waitFor({ state: 'visible', timeout: 5000 });
      await rec.shotFullPair(page, 'guide-t-invoice-detail');
      await rec.shotFullPair(page, 'guide-t-invoice-reprint');
      await page.keyboard.press('Escape');

      await page.locator(`[data-testid="edit-payment-btn-${fx.orders.invCashId}"]:visible`).first().click();
      await page.getByTestId('edit-payment-method-dialog').waitFor({ state: 'visible', timeout: 5000 });
      await rec.shotFullPair(page, 'guide-t-invoice-edit');
      await page.getByTestId('edit-pm-option-SPLIT').click();
      await page.waitForTimeout(180);
      await rec.shotFullPair(page, 'guide-t-invoice-edit-split');
      await page.keyboard.press('Escape');

      await page.locator(`[data-testid="review-payment-btn-${fx.orders.invPendingId}"]:visible`).first().click();
      await page.getByTestId('review-payment-edit-dialog').waitFor({ state: 'visible', timeout: 5000 });
      await rec.shotFullPair(page, 'guide-t-invoice-review');
      await page.keyboard.press('Escape');

      await page.locator(`[data-testid="void-invoice-btn-${fx.orders.invCashId}"]:visible`).first().click();
      await page.getByTestId('void-invoice-dialog').waitFor({ state: 'visible', timeout: 5000 });
      await rec.shotFullPair(page, 'guide-t-invoice-void');
      await page.keyboard.press('Escape');
    }

    if (wants('inventory')) {
      await page.goto(`${BASE_URL}/pos/touch/inventory`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(450);
      await rec.shotFullPair(page, 'guide-t-inventory-list');
      await rec.shotFullPair(page, 'guide-t-inventory-saved');
      await rec.shotFullPair(page, 'guide-t-inventory-export');

      await page.getByTestId('open-import-drawer-btn').click();
      await page.getByTestId('inventory-import-drawer').waitFor({ state: 'visible', timeout: 5000 });
      await page.getByTestId('supplier-combobox-input').fill('NCC Thực Phẩm Minh Phát');
      await rec.shotFullPair(page, 'guide-t-inventory-create');
      await page.getByTestId('ingredient-combobox-input-0').fill('Mì Koreno Hàn Quốc');
      await page.getByTestId('import-unit-input-0').fill('Thùng');
      await page.getByTestId('import-price-input-0').fill('185000');
      await page.getByTestId('import-qty-input-0').fill('2');
      await rec.shotFullPair(page, 'guide-t-inventory-create-amount');
      await page.getByTestId('payment-source-EXTERNAL').click();
      await page.waitForTimeout(150);
      await rec.shotFullPair(page, 'guide-t-inventory-create-external');
      await page.keyboard.press('Escape');

      if (fx.inventoryIds.cashDrawerFirstId) {
        await page.locator(`[data-testid="edit-import-btn-${fx.inventoryIds.cashDrawerFirstId}"]:visible`).first().click();
        await page.getByTestId('edit-import-dialog').waitFor({ state: 'visible', timeout: 5000 });
        await rec.shotFullPair(page, 'guide-t-inventory-edit');
        await page.keyboard.press('Escape');

        await page.locator(`[data-testid="delete-import-btn-${fx.inventoryIds.cashDrawerFirstId}"]:visible`).first().click();
        await page.getByTestId('delete-import-confirm-dialog').waitFor({ state: 'visible', timeout: 5000 });
        await rec.shotFullPair(page, 'guide-t-inventory-delete');
        await page.keyboard.press('Escape');
      }
    }

    if (wants('cashflow')) {
      await page.goto(`${BASE_URL}/pos/touch/cashflow`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(450);
      const lonaClose = page.getByTestId('lona-pet-bubble-close');
      if (await lonaClose.isVisible({ timeout: 500 }).catch(() => false)) {
        await lonaClose.click().catch(() => {});
        await page.waitForTimeout(150);
      }
      await rec.shotFullPair(page, 'guide-t-cashflow-overview');
      await rec.shotFullPair(page, 'guide-t-cashflow-export');
      await rec.shotFullPair(page, 'guide-t-cashflow-count-entry');

      const detachedWarn = page.getByTestId('cashflow-detached-warning');
      if (await detachedWarn.isVisible({ timeout: 3000 }).catch(() => false)) {
        await detachedWarn.scrollIntoViewIfNeeded();
        await page.waitForTimeout(220);
        await rec.shotFullPair(page, 'guide-t-cashflow-detached-warning');
      }

      await page.getByTestId('open-default-budget-btn').scrollIntoViewIfNeeded().catch(() => {});
      await page.getByTestId('open-default-budget-btn').click();
      await page.locator('[role="dialog"]').waitFor({ state: 'visible', timeout: 5000 });
      await rec.shotFullPair(page, 'guide-t-cashflow-budget');
      await page.keyboard.press('Escape');

      await page.getByTestId('discrepancy-note-input').scrollIntoViewIfNeeded().catch(() => {});
      await page.waitForTimeout(200);
      await rec.shotFullPair(page, 'guide-t-cashflow-note');

      const compBtn = page.locator('[data-testid^="compensate-settlement-btn-"]').first();
      if (await compBtn.isVisible({ timeout: 1500 }).catch(() => false)) {
        await compBtn.scrollIntoViewIfNeeded().catch(() => {});
      } else {
        await page.getByTestId('cashflow-closer-search').scrollIntoViewIfNeeded().catch(() => {});
      }
      await page.waitForTimeout(200);
      await rec.shotFullPair(page, 'guide-t-cashflow-history');

      if (await compBtn.isVisible({ timeout: 1500 }).catch(() => false)) {
        await compBtn.click();
        await page.getByTestId('compensate-settlement-dialog').waitFor({ state: 'visible', timeout: 5000 });
        await rec.shotFullPair(page, 'guide-t-cashflow-compensate');
        await page.keyboard.press('Escape');
      }
    }

    if (wants('payment-qr')) {
      await page.goto(`${BASE_URL}/pos/touch/payment-qr`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(450);
      await rec.shotFullPair(page, 'guide-t-payment-accounts');
      await rec.shotFullPair(page, 'guide-t-payment-saved');

      await page.getByTestId('btn-create-payment-qr').click();
      await page.getByTestId('payment-qr-form-drawer').waitFor({ state: 'visible', timeout: 5000 });
      await rec.shotFullPair(page, 'guide-t-payment-create');
      await scrollDialogBody(page, 0.78);
      await rec.shotFullPair(page, 'guide-t-payment-limits');
      await page.keyboard.press('Escape');

      if (fx.primaryQrId) {
        const editQrBtn = page.locator('[data-testid^="qr-edit-"]:not([disabled]):visible').first();
        if (await editQrBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
          await editQrBtn.click();
          await page.getByTestId('payment-qr-form-drawer').waitFor({ state: 'visible', timeout: 5000 });
          await rec.shotFullPair(page, 'guide-t-payment-edit');
          await page.keyboard.press('Escape');
        }

        await page.locator(`[data-testid="qr-view-orders-${fx.primaryQrId}"]:visible`).first().click();
        await page.getByTestId('payment-qr-orders-drawer').waitFor({ state: 'visible', timeout: 5000 });
        await page.waitForTimeout(250);
        await rec.shotFullPair(page, 'guide-t-payment-orders');
        await rec.shotFullPair(page, 'guide-t-payment-orders-result');
        await page.keyboard.press('Escape');
      }
    }

    // =========================================================================
    // 4. POS CẢM ỨNG LIVE ORDER WORKFLOWS (/pos/touch, 1024x768 & 1024x640)
    // =========================================================================
    if (wants('pos-touch')) {
      await page.goto(`${BASE_URL}/pos/touch`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(450);
      await dismissToasts(page);

      await rec.shotFullPair(page, 'guide-pos-touch-board-tabs');
      await rec.shotFullPair(page, 'guide-pos-touch-pending-tiles');
      await rec.shotFullPair(page, 'guide-pos-touch-cash-drawer');

      await page.getByTestId('touch-kiosk-menu-btn').click();
      await page.getByTestId('touch-kiosk-menu').waitFor({ state: 'visible', timeout: 4000 });
      await rec.shotFullPair(page, 'guide-pos-touch-kiosk-menu');
      await page.keyboard.press('Escape');

      const alertsTrig = page.getByTestId('mobile-alerts-menu-trigger');
      if (await alertsTrig.isVisible({ timeout: 1000 }).catch(() => false)) {
        await alertsTrig.click();
        await page.getByTestId('mobile-alerts-popover').waitFor({ state: 'visible', timeout: 4000 }).catch(() => {});
        await rec.shotFullPair(page, 'guide-pos-touch-order-alerts');
        await page.keyboard.press('Escape');
      } else {
        await rec.shotFullPair(page, 'guide-pos-touch-order-alerts');
      }

      await page.getByTestId('touch-tab-drafts').click();
      await page.waitForTimeout(300);
      await rec.shotFullPair(page, 'guide-pos-touch-draft-tab');
      await rec.shotFullPair(page, 'guide-pos-touch-draft-saved');

      await page.getByTestId(`pos-resume-draft-${fx.drafts.draft1Id}`).click();
      await page.waitForTimeout(300);
      await rec.shotFullPair(page, 'guide-pos-touch-draft-item-overview');
      await rec.shotFullPair(page, 'guide-pos-touch-menu-product');
      await rec.shotFullPair(page, 'guide-pos-touch-draft-save-button');

      const touchNoodle = page.getByTestId(`touch-product-${fx.products.withModId}`);
      if (await touchNoodle.isVisible({ timeout: 2000 }).catch(() => false)) {
        await touchNoodle.click();
        if (await page.getByTestId('pos-modifier-modal').isVisible({ timeout: 2500 }).catch(() => false)) {
          await rec.shotFullPair(page, 'guide-pos-touch-item-options');
          await page.keyboard.press('Escape');
        }
      }

      await page.getByTestId('touch-back-to-tables').click();
      await page.getByTestId('touch-tab-drafts').click();
      await page.waitForTimeout(250);
      await page.getByTestId(`pos-resume-draft-${fx.drafts.draft2Id}`).click();
      await page.waitForTimeout(250);
      const tDelBtn = page.getByTestId('touch-discard-draft');
      if (await tDelBtn.isVisible({ timeout: 1500 }).catch(() => false)) {
        await tDelBtn.click();
        const confBtn = page.getByTestId('confirm-discard-draft');
        if (await confBtn.isVisible({ timeout: 1500 }).catch(() => false)) {
          await rec.shotFullPair(page, 'guide-pos-touch-draft-delete-confirm');
          await confBtn.click();
          await page.waitForTimeout(350);
          await rec.shotFullPair(page, 'guide-pos-touch-draft-deleted');
        }
      }

      await page.getByTestId('touch-tab-all').click();
      await page.waitForTimeout(250);
      await page.getByTestId(`touch-table-card-${fx.tables.qrPending1.id}`).click();
      await page.waitForTimeout(300);
      await rec.shotFullPair(page, 'guide-pos-touch-approve-qr');
      await page.getByTestId('touch-back-to-tables').click();

      // Short screen 1024x640 in a fresh non-fullscreen context (captures Touch <=640px Thêm… menu cleanly)
      const ctxShort = await browser.newContext({
        baseURL: BASE_URL,
        viewport: { width: 1024, height: 640 },
        deviceScaleFactor: 1,
        hasTouch: true,
      });
      try {
        const sp = await ctxShort.newPage();
        await freezeClock(sp);
        await loginUi(sp, 'superadmin');
        await sp.goto(`${BASE_URL}/pos/touch`, { waitUntil: 'networkidle' });
        await sp.waitForTimeout(350);
        await sp.getByTestId(`touch-table-card-${fx.tables.multiBatch.id}`).click();
        await sp.waitForTimeout(300);
        await sp.getByTestId('touch-more-actions').click();
        await sp.getByTestId('touch-more-sheet').waitFor({ state: 'visible', timeout: 4000 });
        await rec.shotFullPair(sp, 'guide-pos-touch-cart-short-more');
      } finally {
        await ctxShort.close();
      }

      // Clear stale token on main page after ctxShort single-session login, then re-login
      await page.evaluate(() => {
        const prefs = localStorage.getItem('fnb-ui-preferences');
        localStorage.clear();
        if (prefs) localStorage.setItem('fnb-ui-preferences', prefs);
      });
      await loginUi(page, 'superadmin');
      await page.goto(`${BASE_URL}/pos/touch`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(350);

      // Open Bàn 06 (multiBatch SERVING) -> Tall cart (1024x768) + Kitchen Reprint + Cancel warning
      await page.getByTestId(`touch-table-card-${fx.tables.multiBatch.id}`).click();
      await page.waitForTimeout(300);
      await rec.shotFullPair(page, 'guide-pos-touch-cart-tall');
      await rec.shotFullPair(page, 'guide-pos-touch-kitchen-reprint');

      await page.getByTestId('touch-more-actions').click();
      await page.getByTestId('touch-more-sheet').waitFor({ state: 'visible', timeout: 4000 });
      await page.getByTestId('touch-sheet-action-cancel-order').click();
      await page.getByTestId('cancel-order-confirm-dialog').waitFor({ state: 'visible', timeout: 4000 });
      await rec.shotFullPair(page, 'guide-pos-touch-cancel-warning');
      await page.keyboard.press('Escape');

      await page.getByTestId('touch-more-actions').click();
      await page.getByTestId('touch-more-sheet').waitFor({ state: 'visible', timeout: 4000 });
      await rec.shotFullPair(page, 'guide-pos-provisional-touch-option');
      await rec.shotFullPair(page, 'guide-pos-checkout-touch-option');
      await page.getByTestId('touch-sheet-action-split-provisional').click();
      await page.getByTestId('split-order-items-dialog').waitFor({ state: 'visible', timeout: 5000 });
      await page.locator('[data-testid^="split-item-toggle-"]').first().click();
      await page.waitForTimeout(180);
      await rec.shotFullPair(page, 'guide-pos-touch-split-provisional-dialog');
      await page.keyboard.press('Escape');

      await page.getByTestId('touch-more-actions').click();
      await page.getByTestId('touch-more-sheet').waitFor({ state: 'visible', timeout: 4000 });
      await page.getByTestId('touch-sheet-action-split-checkout').click();
      await page.getByTestId('split-order-items-dialog').waitFor({ state: 'visible', timeout: 5000 });
      await page.locator('[data-testid^="split-item-toggle-"]').first().click();
      await page.waitForTimeout(200);
      await rec.shotFullPair(page, 'guide-pos-touch-split-checkout-one');
      await page.getByTestId('confirm-split-checkout-noprint-btn').click();
      await page.waitForTimeout(450);
      await rec.shotFullPair(page, 'guide-pos-touch-split-remaining');

      await page.getByTestId('touch-more-actions').click();
      await page.getByTestId('touch-more-sheet').waitFor({ state: 'visible', timeout: 4000 });
      await page.getByTestId('touch-sheet-action-split-checkout').click();
      await page.getByTestId('split-order-items-dialog').waitFor({ state: 'visible', timeout: 5000 });
      const remToggles = page.locator('[data-testid^="split-item-toggle-"]');
      const remCnt = await remToggles.count();
      for (let i = 0; i < remCnt; i++) {
        await remToggles.nth(i).click();
      }
      await page.waitForTimeout(200);
      await rec.shotFullPair(page, 'guide-pos-touch-split-checkout-all');
      await page.getByTestId('confirm-split-checkout-noprint-btn').click();
      await page.waitForTimeout(450);
      await rec.shotFullPair(page, 'guide-pos-touch-split-released');

      await page.getByTestId('touch-tab-takeaway').click().catch(() => {});
      await page.waitForTimeout(250);
      const tkCard = page.locator('[data-testid^="touch-takeaway-card-"]').first();
      if (await tkCard.isVisible({ timeout: 2000 }).catch(() => false)) {
        await tkCard.click();
        await page.waitForTimeout(250);
        await page.getByTestId('touch-open-discount').click();
        await page.getByTestId('pos-discount-dialog').waitFor({ state: 'visible', timeout: 5000 });
        if (fx.minOrderDiscountCode) {
          await page.getByTestId('pos-discount-code-input').fill(fx.minOrderDiscountCode);
          await page.getByTestId('submit-pos-discount-code-btn').click();
          await page.waitForTimeout(300);
        }
        await rec.shotFullPair(page, 'guide-pos-touch-discount-min-warning');
        await page.keyboard.press('Escape');
        await page.getByTestId('touch-back-to-tables').click();
      }

      await page.getByTestId('touch-tab-all').click().catch(() => {});
      await page.waitForTimeout(200);
      await page.getByTestId(`touch-table-card-${fx.tables.serveA.id}`).click();
      await page.waitForTimeout(300);
      await page.getByTestId('touch-open-discount').click();
      await page.getByTestId('pos-discount-dialog').waitFor({ state: 'visible', timeout: 5000 });
      await rec.shotFullPair(page, 'guide-pos-touch-discount-dialog');
      await page.getByTestId('discount-tab-manual').click();
      await page.getByTestId('manual-discount-value-input').fill('10000');
      await page.getByTestId('manual-discount-reason-input').fill('Khách quen');
      await page.getByTestId('submit-manual-discount-btn').click();
      await page.waitForTimeout(350);
      await rec.shotFullPair(page, 'guide-pos-touch-discount-applied');

      await page.getByTestId('touch-checkout').click();
      await page.getByTestId('checkout-confirm-dialog').waitFor({ state: 'visible', timeout: 5000 });
      await rec.shotFullPair(page, 'guide-pos-touch-checkout-dialog');
      await page.getByTestId('payment-method-SPLIT').click();
      await page.waitForTimeout(250);
      await page.getByTestId('split-cash-input').fill('50000').catch(() => {});
      await page.waitForTimeout(200);
      await rec.shotFullPair(page, 'guide-pos-touch-checkout-split');
      await page.keyboard.press('Escape');

      await page.getByTestId('touch-table-action').click();
      await page.getByTestId('table-action-dialog').waitFor({ state: 'visible', timeout: 5000 });
      await page.getByTestId('table-action-type-MOVE').click();
      await rec.shotFullPair(page, 'guide-pos-touch-table-move');
      await page.getByTestId('table-action-type-SWAP').click();
      await rec.shotFullPair(page, 'guide-pos-touch-table-swap');
      await page.getByTestId('table-action-type-MERGE').click();
      await rec.shotFullPair(page, 'guide-pos-touch-table-merge');
      await page.getByTestId('table-action-type-TO_TAKEAWAY').click();
      await rec.shotFullPair(page, 'guide-pos-touch-table-takeaway');
      await page.keyboard.press('Escape');

      await page.getByTestId('touch-checkout').click();
      await page.getByTestId('checkout-confirm-dialog').waitFor({ state: 'visible', timeout: 5000 });
      await page.getByTestId('checkout-confirm-noprint-btn').click();
      await page.waitForTimeout(450);
      await rec.shotFullPair(page, 'guide-pos-touch-table-released');

      // 2-Layer Table Turnover captures on Touch POS (1024x768)
      await page.getByTestId('touch-tab-all').click().catch(() => {});
      await page.getByTestId('counter-settling-strip').waitFor({ state: 'visible', timeout: 5000 });
      await page.waitForTimeout(250);
      await rec.shotFullPair(page, 'guide-pos-touch-turnover-settling');

      await page.request.post('/api/v1/public/orders/qr', {
        data: { qrToken: fx.tables.detached.qrToken, items: [{ productId: fx.products.cocaId, quantity: 1 }] },
      });
      await page.reload({ waitUntil: 'networkidle' });
      await dismissToasts(page);
      await page.getByTestId('touch-tab-all').click().catch(() => {});
      await page.getByTestId(`counter-settling-card-${fx.orders.detached.orderId}`).click();
      await page.getByTestId('touch-restore-detached-btn').waitFor({ state: 'visible', timeout: 5000 });
      await page.getByTestId('touch-restore-detached-btn').click();
      await page.getByTestId('restore-table-dialog').waitFor({ state: 'visible', timeout: 5000 });
      await rec.shotFullPair(page, 'guide-pos-touch-turnover-restore');
      await page.keyboard.press('Escape');
      await page.getByTestId('touch-back-to-tables').click();

      await page.getByTestId('touch-tab-all').click().catch(() => {});
      await page.getByTestId(`touch-table-card-${fx.tables.dualQueued.id}`).click();
      await page.getByTestId('table-dual-order-dialog').waitFor({ state: 'visible', timeout: 5000 });
      await rec.shotFullPair(page, 'guide-pos-touch-turnover-dual-dialog');
      await page.getByTestId('dual-order-pick-queued').click();
      await page.getByTestId('touch-approve-qr').waitFor({ state: 'visible', timeout: 5000 });
      await page.getByTestId('touch-approve-qr').click();
      await page.getByTestId('queued-order-confirm-dialog').waitFor({ state: 'visible', timeout: 5000 });
      await rec.shotFullPair(page, 'guide-pos-touch-turnover-queued-confirm');
      await page.keyboard.press('Escape');
    }
  } finally {
    await ctx.close();
  }
}
