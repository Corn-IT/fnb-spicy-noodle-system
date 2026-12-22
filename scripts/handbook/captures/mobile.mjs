import {
  BASE_URL,
  captureLoginConflict,
  dismissToasts,
  freezeClock,
  loginUi,
  scrollDialogBody,
} from '../lib/capture-helpers.mjs';

const MOBILE_MAIN_MODULES = [
  'auth',
  'profile',
  'lona',
  'dashboard',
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
  'store-settings',
  'pos-printer',
  'pos',
];

async function goTables(page) {
  await page.getByRole('button', { name: 'Bàn', exact: true })
    .or(page.getByTestId('pos-tab-tables'))
    .filter({ visible: true })
    .first()
    .click();
  await page.waitForTimeout(200);
}

async function goMenu(page) {
  const b = page.getByRole('button', { name: 'Menu', exact: true });
  if (await b.isVisible({ timeout: 500 }).catch(() => false)) await b.click();
  else await page.getByTestId('pos-tab-menu').click();
  await page.waitForTimeout(200);
}

async function goInvoice(page) {
  const b = page.getByRole('button', { name: 'Xem đơn' });
  if (await b.isVisible({ timeout: 500 }).catch(() => false)) await b.click();
  else {
    const inv = page.getByTestId('pos-tab-invoice');
    if (await inv.isVisible({ timeout: 500 }).catch(() => false)) await inv.click();
  }
  await page.waitForTimeout(250);
}

export async function runMobileCaptures({ browser, selectedModules, fixtures: fx, rec }) {
  const wants = (m) => selectedModules.has(m);

  // =========================================================================
  // 1. MOBILE 390x844 — READ-ONLY POS VIEW (adminview)
  // =========================================================================
  if (wants('pos')) {
    const ctxRo = await browser.newContext({
      baseURL: BASE_URL,
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 1,
      isMobile: true,
      hasTouch: true,
    });
    try {
      const roPage = await ctxRo.newPage();
      await freezeClock(roPage);
      await loginUi(roPage, 'adminview');
      await roPage.goto(`${BASE_URL}/pos`, { waitUntil: 'networkidle' });
      await roPage.waitForTimeout(450);
      await rec.shotFullPair(roPage, 'guide-pos-m-view-without-create');
    } finally {
      await ctxRo.close();
    }
  }

  if (!MOBILE_MAIN_MODULES.some(wants)) {
    return;
  }

  // =========================================================================
  // 2. MOBILE 390x844 — MAIN SUPERADMIN CAPTURE
  // =========================================================================
  const ctx = await browser.newContext({
    baseURL: BASE_URL,
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    isMobile: true,
    hasTouch: true,
  });
  try {
    const page = await ctx.newPage();
    await freezeClock(page);
    await loginUi(page, 'superadmin');

    if (wants('auth')) {
      await captureLoginConflict(browser, rec, 'guide-m-staff-login', {
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 1,
        isMobile: true,
        hasTouch: true,
      });
    }

    if (wants('profile')) {
      await page.goto(`${BASE_URL}/profile`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(400);
      await rec.shotFullPair(page, 'guide-m-profile-view');
      const ownSess = page.getByTestId('profile-session-permissions-card');
      if (await ownSess.isVisible().catch(() => false)) {
        await ownSess.scrollIntoViewIfNeeded();
        await page.waitForTimeout(200);
      }
      await rec.shotFullPair(page, 'guide-m-profile-own-session');

      const pwdCard = page.getByTestId('profile-password-form');
      if (await pwdCard.isVisible().catch(() => false)) {
        await pwdCard.scrollIntoViewIfNeeded();
        await page.waitForTimeout(200);
      }
      await rec.shotFullPair(page, 'guide-m-profile-security');

      const mfaEl = page.locator('section, div', { hasText: 'Xác thực hai bước' }).filter({ hasText: /2FA|Authenticator/ }).first();
      if (await mfaEl.isVisible().catch(() => false)) {
        await mfaEl.scrollIntoViewIfNeeded();
        await page.waitForTimeout(200);
      }
      await rec.shotFullPair(page, 'guide-m-profile-mfa');

      const prefCard = page.getByTestId('profile-personal-preferences-card');
      if (await prefCard.isVisible().catch(() => false)) {
        await prefCard.scrollIntoViewIfNeeded();
        await page.waitForTimeout(200);
      }
      await rec.shotFullPair(page, 'guide-m-profile-personal');

      const avatarTrigger = page.getByTestId('navbar-right-controls').locator('button').last();
      await avatarTrigger.click();
      await page.waitForTimeout(250);
      await rec.shotFullPair(page, 'guide-m-profile-signout');
      await page.keyboard.press('Escape');
    }

    if (wants('lona')) {
      await page.goto(`${BASE_URL}/dashboard`, { waitUntil: 'networkidle' });
      await page.getByTestId('navbar-ai-assistant-btn').click();
      await page.getByTestId('ai-assistant-drawer').waitFor({ state: 'visible', timeout: 5000 });
      await rec.shotFullPair(page, 'guide-m-lona-open');
      const chip = page.locator('[data-testid^="ai-chip-"]').first();
      if (await chip.isVisible({ timeout: 1500 }).catch(() => false)) {
        await chip.click();
        await page.waitForTimeout(1500);
      } else {
        await page.getByTestId('ai-drawer-input').fill('Hướng dẫn kết ca');
        await page.getByTestId('ai-drawer-send-btn').click();
        await page.waitForTimeout(1500);
      }
      await rec.shotFullPair(page, 'guide-m-lona-question');
      await page.getByTestId('ai-drawer-expand-btn').click().catch(() => {});
      await page.waitForTimeout(200);
      await rec.shotFullPair(page, 'guide-m-lona-expanded');
      await page.keyboard.press('Escape');
    }

    if (wants('dashboard')) {
      await page.goto(`${BASE_URL}/dashboard`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(450);
      await rec.shotFullPair(page, 'guide-m-dashboard-controls');
      await rec.shotFullPair(page, 'guide-m-dashboard-export');
      await rec.shotFullPair(page, 'guide-m-dashboard-overview');
      await rec.shotFullPair(page, 'guide-m-dashboard-invoices');
      const tablesRow = page.getByTestId('dashboard-live-tables-grid');
      await tablesRow.scrollIntoViewIfNeeded();
      await page.waitForTimeout(200);
      await rec.shotFullPair(page, 'guide-m-dashboard-tables');
      const dailySales = page.getByTestId('daily-item-sales-section');
      await dailySales.scrollIntoViewIfNeeded();
      await page.waitForTimeout(200);
      await rec.shotFullPair(page, 'guide-m-dashboard-sales-counts');
      await rec.shotFullPair(page, 'guide-m-dashboard-sales-money');
    }

    if (wants('menu')) {
      await page.goto(`${BASE_URL}/menu`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(450);
      await rec.shotFullPair(page, 'guide-a-menu-mobile-stock');
      await rec.shotFullPair(page, 'guide-m-menu-import');
      await rec.shotFullPair(page, 'guide-m-menu-export');
      await rec.shotFullPair(page, 'guide-m-stock-available');

      const stockBtn = page.locator('button[title*="Đang bán / Tạm hết"]:visible').filter({ hasText: 'Đang bán' }).last();
      if (await stockBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
        await stockBtn.scrollIntoViewIfNeeded();
        await stockBtn.click();
        await page.waitForTimeout(350);
      }
      await rec.shotFullPair(page, 'guide-m-stock-unavailable');

      await page.goto(`${BASE_URL}/pos`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(350);
      await goMenu(page);
      await page.getByTestId('pos-menu-search-input').fill(fx.products.spareStockName.slice(0, 6));
      await page.getByTestId('pos-menu-search-input').blur();
      await page.waitForTimeout(250);
      await rec.shotFullPair(page, 'guide-m-stock-pos-card');

      await page.goto(`${BASE_URL}/menu`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(400);
      const restoreBtn = page.locator('button[title*="Đang bán / Tạm hết"]:visible').filter({ hasText: 'Tạm hết' }).first();
      if (await restoreBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
        await restoreBtn.scrollIntoViewIfNeeded();
        await restoreBtn.click();
        await page.waitForTimeout(350);
      }
      await page.getByTestId('open-station-manager-btn').click();
      await page.getByTestId('station-manage-dialog').waitFor({ state: 'visible', timeout: 5000 });
      await rec.shotFullPair(page, 'guide-m-menu-stations');
      await page.keyboard.press('Escape');

      await page.getByTestId('create-product-btn').click();
      await page.getByTestId('product-form-drawer').waitFor({ state: 'visible', timeout: 5000 });
      await rec.shotFullPair(page, 'guide-m-menu-create');
      await scrollDialogBody(page, 0.35);
      await rec.shotFullPair(page, 'guide-m-menu-combo');
      await page.keyboard.press('Escape');
      const discBtn = page.getByTestId('unsaved-discard-close-btn');
      if (await discBtn.isVisible({ timeout: 500 }).catch(() => false)) await discBtn.click();

      await page.locator(`[data-testid="edit-product-btn-${fx.products.withModId}"]:visible`).first().click();
      await page.getByTestId('product-form-drawer').waitFor({ state: 'visible', timeout: 5000 });
      await scrollDialogBody(page, 0.72);
      await rec.shotFullPair(page, 'guide-m-menu-modifiers');
      const prevBtn = page.getByTestId('product-form-drawer').locator('button', { hasText: /Xem thử|Preview/i }).first();
      if (await prevBtn.isVisible({ timeout: 1500 }).catch(() => false)) {
        await prevBtn.click();
        await page.getByTestId('product-modifier-preview-dialog').waitFor({ state: 'visible', timeout: 5000 });
        await rec.shotFullPair(page, 'guide-m-menu-preview');
        await page.keyboard.press('Escape');
      } else {
        await rec.shotFullPair(page, 'guide-m-menu-preview');
      }
      await page.keyboard.press('Escape');

      const delProdBtn = page.locator('[data-testid^="delete-product-btn-"]:visible').first();
      if (await delProdBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
        await delProdBtn.click();
        await page.getByTestId('delete-product-dialog').waitFor({ state: 'visible', timeout: 5000 });
        await rec.shotFullPair(page, 'guide-m-menu-delete');
        await page.keyboard.press('Escape');
      }
    }

    if (wants('discounts')) {
      await page.goto(`${BASE_URL}/discounts`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(400);
      await rec.shotFullPair(page, 'guide-m-discounts-list');
      await rec.shotFullPair(page, 'guide-m-discount-saved');
      const dTog = page.locator('[data-testid^="toggle-discount-"]:visible').first();
      if (await dTog.isVisible().catch(() => false)) {
        await dTog.click();
        await page.waitForTimeout(300);
        await rec.shotFullPair(page, 'guide-m-discount-disabled');
        await dTog.click();
        await page.waitForTimeout(250);
      } else {
        await rec.shotFullPair(page, 'guide-m-discount-disabled');
      }
      await page.getByTestId('create-discount-btn').click();
      await page.getByTestId('discount-form-drawer').waitFor({ state: 'visible', timeout: 5000 });
      await rec.shotFullPair(page, 'guide-m-discount-create');
      await scrollDialogBody(page, 0.72);
      await rec.shotFullPair(page, 'guide-m-discount-create-fields');
      await page.keyboard.press('Escape');

      const delDiscBtn = page.locator('[data-testid^="delete-discount-"]:visible').first();
      if (await delDiscBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
        await delDiscBtn.click();
        await page.getByTestId('confirm-delete-discount-btn').waitFor({ state: 'visible', timeout: 5000 });
        await rec.shotFullPair(page, 'guide-m-discount-delete');
        await page.keyboard.press('Escape');
      }
    }

    if (wants('invoices')) {
      await page.goto(`${BASE_URL}/invoices`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(450);
      await rec.shotFullPair(page, 'guide-m-invoices-list');
      await rec.shotFullPair(page, 'guide-m-invoice-export');

      const pendBadge = page.getByTestId(`pending-payment-badge-${fx.orders.invPendingId}`).locator(':visible').first();
      if (await pendBadge.isVisible().catch(() => false)) {
        await pendBadge.scrollIntoViewIfNeeded();
        await page.waitForTimeout(200);
      }
      await rec.shotFullPair(page, 'guide-m-invoice-pending');

      const voidBtn = page.locator(`[data-testid="view-invoice-btn-${fx.orders.invVoidedId}"]:visible`).first();
      if (await voidBtn.isVisible().catch(() => false)) {
        await voidBtn.scrollIntoViewIfNeeded();
        await page.waitForTimeout(200);
      }
      await rec.shotFullPair(page, 'guide-m-invoice-voided');

      const appBtn = page.locator(`[data-testid="view-invoice-btn-${fx.orders.invApprovedId}"]:visible`).first();
      if (await appBtn.isVisible().catch(() => false)) {
        await appBtn.scrollIntoViewIfNeeded();
        await page.waitForTimeout(200);
      }
      await rec.shotFullPair(page, 'guide-m-invoice-approved');

      await page.evaluate(() => window.scrollTo(0, 0));
      await page.locator(`[data-testid="view-invoice-btn-${fx.orders.invCashId}"]:visible`).first().click();
      await page.getByTestId('invoice-detail-modal').waitFor({ state: 'visible', timeout: 5000 });
      await rec.shotFullPair(page, 'guide-m-invoice-detail');
      await scrollDialogBody(page, 0.95);
      await rec.shotFullPair(page, 'guide-m-invoice-reprint');
      await page.keyboard.press('Escape');

      await page.locator(`[data-testid="edit-payment-btn-${fx.orders.invCashId}"]:visible`).first().click();
      await page.getByTestId('edit-payment-method-dialog').waitFor({ state: 'visible', timeout: 5000 });
      await rec.shotFullPair(page, 'guide-m-invoice-edit');
      await page.getByTestId('edit-pm-option-SPLIT').click();
      await page.waitForTimeout(200);
      await rec.shotFullPair(page, 'guide-m-invoice-edit-split');
      await page.keyboard.press('Escape');

      await page.locator(`[data-testid="review-payment-btn-${fx.orders.invPendingId}"]:visible`).first().click();
      await page.getByTestId('review-payment-edit-dialog').waitFor({ state: 'visible', timeout: 5000 });
      await rec.shotFullPair(page, 'guide-m-invoice-review');
      await page.keyboard.press('Escape');

      await page.locator(`[data-testid="void-invoice-btn-${fx.orders.invCashId}"]:visible`).first().click();
      await page.getByTestId('void-invoice-dialog').waitFor({ state: 'visible', timeout: 5000 });
      await rec.shotFullPair(page, 'guide-m-invoice-void');
      await page.keyboard.press('Escape');
    }

    if (wants('inventory')) {
      await page.goto(`${BASE_URL}/inventory`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(450);
      await rec.shotFullPair(page, 'guide-m-inventory-list');
      await rec.shotFullPair(page, 'guide-m-inventory-saved');
      await rec.shotFullPair(page, 'guide-m-inventory-export');

      await page.getByTestId('open-import-drawer-btn').click();
      await page.getByTestId('inventory-import-drawer').waitFor({ state: 'visible', timeout: 5000 });
      await page.getByTestId('supplier-combobox-input').fill('NCC Thực Phẩm Minh Phát');
      await rec.shotFullPair(page, 'guide-m-inventory-create');
      await scrollDialogBody(page, 0.65);
      await rec.shotFullPair(page, 'guide-m-inventory-amount');
      await scrollDialogBody(page, 0.1);
      await page.getByTestId('payment-source-EXTERNAL').click();
      await page.waitForTimeout(150);
      await rec.shotFullPair(page, 'guide-m-inventory-external');
      await page.keyboard.press('Escape');

      if (fx.inventoryIds.cashDrawerFirstId) {
        await page.locator(`[data-testid="edit-import-btn-${fx.inventoryIds.cashDrawerFirstId}"]:visible`).first().click();
        await page.getByTestId('edit-import-dialog').waitFor({ state: 'visible', timeout: 5000 });
        await rec.shotFullPair(page, 'guide-m-inventory-edit');
        await page.keyboard.press('Escape');

        await page.locator(`[data-testid="delete-import-btn-${fx.inventoryIds.cashDrawerFirstId}"]:visible`).first().click();
        await page.getByTestId('delete-import-confirm-dialog').waitFor({ state: 'visible', timeout: 5000 });
        await rec.shotFullPair(page, 'guide-m-inventory-delete');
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
      await rec.shotFullPair(page, 'guide-m-cashflow-overview');
      await rec.shotFullPair(page, 'guide-m-cashflow-export');

      const detachedWarn = page.getByTestId('cashflow-detached-warning');
      if (await detachedWarn.isVisible({ timeout: 3000 }).catch(() => false)) {
        await detachedWarn.scrollIntoViewIfNeeded();
        await page.waitForTimeout(220);
        await rec.shotFullPair(page, 'guide-m-cashflow-detached-warning');
      }

      await page.getByTestId('open-default-budget-btn').scrollIntoViewIfNeeded().catch(() => {});
      await page.getByTestId('open-default-budget-btn').click();
      await page.locator('[role="dialog"]').waitFor({ state: 'visible', timeout: 5000 });
      await rec.shotFullPair(page, 'guide-m-cashflow-budget');
      await page.keyboard.press('Escape');

      await page.getByText('Lưới Đếm Tiền Theo 9 Mệnh Giá').scrollIntoViewIfNeeded().catch(() => {});
      await page.waitForTimeout(200);
      await rec.shotFullPair(page, 'guide-m-cashflow-count-entry');
      await page.getByTestId('submit-settlement-btn').scrollIntoViewIfNeeded().catch(() => {});
      await page.waitForTimeout(200);
      await rec.shotFullPair(page, 'guide-m-cashflow-count-confirmed');

      const compBtn = page.locator('[data-testid^="compensate-settlement-btn-"]:visible').first();
      if (await compBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
        await compBtn.scrollIntoViewIfNeeded().catch(() => {});
      } else {
        await page.getByTestId('cashflow-closer-search').scrollIntoViewIfNeeded().catch(() => {});
      }
      await page.waitForTimeout(220);
      await rec.shotFullPair(page, 'guide-m-cashflow-history');

      if (await compBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
        await compBtn.click();
        await page.getByTestId('compensate-settlement-dialog').waitFor({ state: 'visible', timeout: 5000 });
        await rec.shotFullPair(page, 'guide-m-cashflow-compensate');
        await page.keyboard.press('Escape');
      }
    }

    if (wants('payment-qr')) {
      await page.goto(`${BASE_URL}/payment-qr`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(450);
      await rec.shotFullPair(page, 'guide-m-payment-accounts');
      await rec.shotFullPair(page, 'guide-m-payment-saved');

      await page.getByTestId('btn-create-payment-qr').click();
      await page.getByTestId('payment-qr-form-drawer').waitFor({ state: 'visible', timeout: 5000 });
      await rec.shotFullPair(page, 'guide-m-payment-create');
      await scrollDialogBody(page, 0.72);
      await rec.shotFullPair(page, 'guide-m-payment-limits');
      await page.keyboard.press('Escape');

      if (fx.primaryQrId) {
        const editQrBtn = page.locator('[data-testid^="qr-edit-"]:not([disabled]):visible').first();
        if (await editQrBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
          await editQrBtn.click();
          await page.getByTestId('payment-qr-form-drawer').waitFor({ state: 'visible', timeout: 5000 });
          await rec.shotFullPair(page, 'guide-m-payment-edit');
          await page.keyboard.press('Escape');
        }

        await page.locator(`[data-testid="qr-view-orders-${fx.primaryQrId}"]:visible`).first().click();
        await page.getByTestId('payment-qr-orders-drawer').waitFor({ state: 'visible', timeout: 5000 });
        await page.waitForTimeout(250);
        await rec.shotFullPair(page, 'guide-m-payment-orders');
        await rec.shotFullPair(page, 'guide-m-payment-orders-result');
        await page.keyboard.press('Escape');
      }
    }

    if (wants('employees') || wants('audit')) {
      await page.goto(`${BASE_URL}/employees`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(450);

      if (wants('employees')) {
        await rec.shotFullPair(page, 'guide-m-employees-list');

        await page.getByTestId('create-employee-btn').click();
        await page.getByTestId('employee-form-drawer').waitFor({ state: 'visible', timeout: 5000 });
        await rec.shotFullPair(page, 'guide-m-employees-create');
        await scrollDialogBody(page, 0.85);
        const accCb = page.getByTestId('create-account-checkbox');
        if (await accCb.isVisible().catch(() => false)) {
          await accCb.click().catch(() => {});
          await scrollDialogBody(page, 0.96);
        }
        await rec.shotFullPair(page, 'guide-m-employees-account');
        await page.keyboard.press('Escape');

        const suspBtn = page.locator('[data-testid^="toggle-employee-active-btn-"]:not([disabled]):visible').first();
        if (await suspBtn.isVisible({ timeout: 1500 }).catch(() => false)) {
          await suspBtn.click();
          await page.getByTestId('employee-status-confirm-dialog').waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});
          await rec.shotFullPair(page, 'guide-m-employees-suspend');
          await page.keyboard.press('Escape');
        }
      }

      if (wants('audit')) {
        await rec.shotFullPair(page, 'guide-m-audit-export');
        const empHistBtn = page.locator('button:visible', { hasText: 'Lịch sử thao tác' }).first();
        if (await empHistBtn.isVisible({ timeout: 2500 }).catch(() => false)) {
          await empHistBtn.click();
          await page.getByTestId('audit-record-list').waitFor({ state: 'visible', timeout: 5000 });
          await rec.shotFullPair(page, 'guide-m-audit-list');
          const fRow = page.getByTestId('audit-record-list').locator('button, [role="button"]').first();
          if (await fRow.isVisible().catch(() => false)) {
            await fRow.click().catch(() => {});
            await page.waitForTimeout(200);
          }
          await rec.shotFullPair(page, 'guide-m-audit-detail');
          await page.getByTestId('audit-action-filter-trigger').click().catch(() => {});
          await page.waitForTimeout(200);
          await rec.shotFullPair(page, 'guide-m-audit-filter');
          await page.keyboard.press('Escape');
          await page.keyboard.press('Escape');
        }
      }
    }

    if (wants('schedules')) {
      await page.goto(`${BASE_URL}/schedules`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(450);
      await rec.shotFullPair(page, 'guide-a-schedules-mobile-day');
      await rec.shotFullPair(page, 'guide-m-schedules-controls');
      await rec.shotFullPair(page, 'guide-m-schedules-export');
      await rec.shotFullPair(page, 'guide-m-schedules-saved');

      const schedTrig = page.locator('[data-testid="schedule-cell-trigger"]:visible').first();
      if (await schedTrig.isVisible({ timeout: 2000 }).catch(() => false)) {
        await schedTrig.click();
        await page.waitForTimeout(250);
        await rec.shotFullPair(page, 'guide-m-schedules-select');
        const sOpt = page.locator('[data-testid^="schedule-option-"]:visible').first();
        if (await sOpt.isVisible().catch(() => false)) {
          await sOpt.click();
          await page.waitForTimeout(200);
        }
        await rec.shotFullPair(page, 'guide-m-schedules-attendance');
        await page.keyboard.press('Escape');
        await page.getByTestId('next-week-btn').click();
        if (await page.getByTestId('unsaved-week-switch-dialog').isVisible({ timeout: 2000 }).catch(() => false)) {
          await rec.shotFullPair(page, 'guide-m-schedules-unsaved');
          await page.getByTestId('unsaved-week-stay-btn').click();
        }
      }
    }

    if (wants('payroll')) {
      await page.goto(`${BASE_URL}/payroll`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(450);
      await rec.shotFullPair(page, 'guide-m-payroll-list');
      await rec.shotFullPair(page, 'guide-m-payroll-export');
      await page.getByTestId('open-payroll-config-btn').click();
      await page.getByTestId('payroll-config-dialog').waitFor({ state: 'visible', timeout: 5000 });
      await rec.shotFullPair(page, 'guide-m-payroll-rates');
      await page.keyboard.press('Escape');

      const editPayBtn = page.locator('[data-testid^="edit-payroll-btn-"]:visible').first();
      if (await editPayBtn.isVisible({ timeout: 1500 }).catch(() => false)) {
        await editPayBtn.click();
        await page.getByTestId('edit-employee-payroll-dialog').waitFor({ state: 'visible', timeout: 5000 });
        await rec.shotFullPair(page, 'guide-m-payroll-edit');
        await page.keyboard.press('Escape');
      }

      const advBtn = fx.payrollAdvanceEmployeeId
        ? page.locator(`[data-testid="open-advances-btn-${fx.payrollAdvanceEmployeeId}"]:visible`).first()
        : page.locator('[data-testid^="open-advances-btn-"]:visible').first();
      if (await advBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
        await advBtn.click();
        await page.getByTestId('salary-advance-dialog').waitFor({ state: 'visible', timeout: 5000 });
        await page.waitForTimeout(300);
        await rec.shotFullPair(page, 'guide-m-payroll-advances');
        await page.keyboard.press('Escape');
      }
    }

    if (wants('master-data')) {
      await page.goto(`${BASE_URL}/master-data`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(450);
      await rec.shotFullPair(page, 'guide-m-mdm-list');
      await page.getByTestId('create-mdm-btn').click();
      await page.getByTestId('mdm-upsert-dialog').waitFor({ state: 'visible', timeout: 5000 });
      await rec.shotFullPair(page, 'guide-m-mdm-create');
      await page.keyboard.press('Escape');

      const delMdmBtn = page.locator('[data-testid^="delete-mdm-btn-"]:not([disabled]):visible').first();
      if (await delMdmBtn.isVisible({ timeout: 1500 }).catch(() => false)) {
        await delMdmBtn.click();
        await page.getByTestId('delete-mdm-dialog').waitFor({ state: 'visible', timeout: 5000 });
        await rec.shotFullPair(page, 'guide-m-mdm-delete');
        await page.keyboard.press('Escape');
      }
    }

    if (wants('rbac')) {
      await page.goto(`${BASE_URL}/rbac`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(450);
      await rec.shotFullPair(page, 'guide-m-rbac-list');
      await rec.shotFullPair(page, 'guide-m-rbac-admin');

      await page.getByTestId('create-user-btn').click();
      await page.getByTestId('create-user-drawer').waitFor({ state: 'visible', timeout: 5000 });
      await rec.shotFullPair(page, 'guide-m-rbac-create');
      await page.keyboard.press('Escape');

      const accDetailsBtn = page.locator('[data-testid^="open-account-details-btn-"]:not([disabled]):visible').last();
      if (await accDetailsBtn.isVisible({ timeout: 1500 }).catch(() => false)) {
        await accDetailsBtn.click();
        await page.getByTestId('account-details-drawer').waitFor({ state: 'visible', timeout: 5000 });
        await rec.shotFullPair(page, 'guide-m-rbac-details');
        await page.keyboard.press('Escape');
      }
      const permsBtn = page.locator('[data-testid^="open-permissions-btn-"]:not([disabled]):visible').last();
      if (await permsBtn.isVisible({ timeout: 1500 }).catch(() => false)) {
        await permsBtn.click();
        await page.getByTestId('permissions-drawer').waitFor({ state: 'visible', timeout: 5000 });
        await rec.shotFullPair(page, 'guide-m-rbac-permissions');
        await page.keyboard.press('Escape');
      }
      const sessBtn = page.locator('[data-testid^="session-history-btn-"]:not([disabled]):visible').last();
      if (await sessBtn.isVisible({ timeout: 1500 }).catch(() => false)) {
        await sessBtn.click();
        await page.getByTestId('user-session-history-dialog').waitFor({ state: 'visible', timeout: 5000 });
        await rec.shotFullPair(page, 'guide-m-rbac-sessions');
        await page.keyboard.press('Escape');
      }
    }

    if (wants('system-errors')) {
      await page.goto(`${BASE_URL}/system-errors`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(450);
      await rec.shotFullPair(page, 'guide-m-system-errors-list');

      const selectAllBtn = page.getByTestId('system-errors-select-all-btn');
      if (await selectAllBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
        await selectAllBtn.click();
        await page.getByTestId('system-errors-bulk-bar').waitFor({ state: 'visible', timeout: 5000 });
        await rec.shotFullPair(page, 'guide-m-system-errors-bulk');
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
        await rec.shotFullPair(page, 'guide-m-system-errors-detail');
        await page.keyboard.press('Escape');
      }
    }

    if (wants('store-settings')) {
      await page.goto(`${BASE_URL}/settings`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(400);
      await rec.shotFullPair(page, 'guide-m-settings-tabs');
      for (const [tabLabel, imgName] of [
        ['Thông tin quán', 'guide-m-settings-brand'],
        ['Giao diện', 'guide-m-settings-theme'],
        ['Trang khách QR', 'guide-m-settings-qr'],
        ['Phiếu in', 'guide-m-settings-receipt'],
        ['Menu & Tiêu đề trang', 'guide-m-settings-nav'],
        ['Thông báo', 'guide-m-settings-msg'],
      ]) {
        await page.locator('main button', { hasText: tabLabel }).first().click();
        await page.waitForTimeout(250);
        await rec.shotFullPair(page, imgName);
        if (imgName === 'guide-m-settings-qr') {
          const qrGuard = page.getByTestId('qr-note-guard-settings-card');
          if (await qrGuard.isVisible().catch(() => false)) {
            await qrGuard.scrollIntoViewIfNeeded();
            await page.waitForTimeout(200);
            await rec.shotFullPair(page, 'guide-m-settings-qr-note');
            await page.evaluate(() => window.scrollTo(0, 0));
          }
        }
        if (imgName === 'guide-m-settings-nav') {
          const touchNavPanel = page.getByTestId('touch-bottom-nav-customization-panel');
          await touchNavPanel.waitFor({ state: 'visible', timeout: 5000 });
          await touchNavPanel.scrollIntoViewIfNeeded();
          await page.waitForTimeout(220);
          await rec.shotFullPair(page, 'guide-m-settings-touch-nav');
          await page.evaluate(() => window.scrollTo(0, 0));
        }
      }
    }

    if (wants('pos-printer')) {
      await page.goto(`${BASE_URL}/pos/printer`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(400);
      await rec.shotFullPair(page, 'guide-pos-m-printer-heading');
      await rec.shotFullPair(page, 'guide-pos-m-printer-drivers');
      await page.getByTestId('printer-driver-option-RAWBT_USB').click();
      await page.waitForTimeout(200);
      await rec.shotFullPair(page, 'guide-pos-m-printer-rawbt');
      await page.getByTestId('printer-driver-option-LAN_ESCPOS').click();
      await page.waitForTimeout(200);
      await rec.shotFullPair(page, 'guide-pos-m-printer-lan');
      await page.getByTestId('printer-driver-option-BROWSER').click();
      await page.waitForTimeout(200);
      await page.getByTestId('btn-test-thermal-print').click();
      await page.waitForTimeout(280);
      await rec.shotFullPair(page, 'guide-pos-m-printer-actions');
      await rec.shotFullPair(page, 'guide-pos-m-printer-verify');
      const kickBtn = page.getByTestId('btn-test-cash-drawer-kick');
      await kickBtn.scrollIntoViewIfNeeded();
      await page.waitForTimeout(200);
      await rec.shotFullPair(page, 'guide-pos-m-printer-cash-drawer');
    }

    if (wants('pos')) {
      await page.goto(`${BASE_URL}/pos`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(450);
      await dismissToasts(page);

      await rec.shotFullPair(page, 'guide-pos-narrow-tabs');
      await rec.shotFullPair(page, 'guide-pos-m-table-management-button');
      await rec.shotFullPair(page, 'guide-pos-m-draft-creation-controls');
      await rec.shotFullPair(page, 'guide-pos-m-qr-pending-tiles');

      const draftsSec = page.getByTestId('pos-parked-drafts');
      if (await draftsSec.isVisible().catch(() => false)) {
        await draftsSec.scrollIntoViewIfNeeded();
        await page.waitForTimeout(200);
      }
      await rec.shotFullPair(page, 'guide-pos-m-draft-saved');
      await page.evaluate(() => window.scrollTo(0, 0));

      await page.getByTestId('mobile-alerts-menu-trigger').click();
      await page.getByTestId('mobile-alerts-popover').waitFor({ state: 'visible', timeout: 5000 });
      await rec.shotFullPair(page, 'guide-pos-m-order-alerts');
      await page.keyboard.press('Escape');

      await page.getByTestId('open-table-manager-btn').click();
      await page.getByTestId('table-manage-dialog').waitFor({ state: 'visible', timeout: 5000 });
      await rec.shotFullPair(page, 'guide-pos-m-qr-table-management');
      await page.keyboard.press('Escape');

      await page.getByTestId('open-qr-security-btn').click();
      await page.getByTestId('qr-security-config-dialog').waitFor({ state: 'visible', timeout: 5000 });
      await rec.shotFullPair(page, 'guide-pos-m-qr-security');
      await page.keyboard.press('Escape');

      await page.getByTestId(`pos-resume-draft-${fx.drafts.draft1Id}`).click();
      await goInvoice(page);
      await rec.shotFullPair(page, 'guide-pos-m-draft-item-overview');

      await goTables(page);
      await page.getByTestId('create-untargeted-draft-btn').click();
      await goMenu(page);
      const cocaBtn = page.getByTestId(`pos-quick-add-product-${fx.products.cocaId}`);
      if (await cocaBtn.isVisible({ timeout: 1500 }).catch(() => false)) {
        await cocaBtn.click();
        await page.waitForTimeout(200);
      }
      await rec.shotFullPair(page, 'guide-pos-narrow-floating-bar');

      const nBtn = page.getByTestId(`pos-menu-product-${fx.products.withModId}`);
      if (await nBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
        await nBtn.click();
        await page.getByTestId('pos-modifier-modal').waitFor({ state: 'visible', timeout: 3000 });
        await rec.shotFullPair(page, 'guide-pos-m-item-options');
        await page.keyboard.press('Escape');
      }

      await goInvoice(page);
      await rec.shotFullPair(page, 'guide-pos-m-draft-new-order-details');
      await rec.shotFullPair(page, 'guide-pos-m-draft-save-button');

      await goTables(page);
      await page.getByTestId(`pos-resume-draft-${fx.drafts.draft2Id}`).click();
      await goInvoice(page);
      const delDraftBtn = page.getByTestId('pos-discard-draft-btn');
      if (await delDraftBtn.isVisible({ timeout: 1500 }).catch(() => false)) {
        await delDraftBtn.click();
        const confDel = page.getByTestId('confirm-discard-draft');
        if (await confDel.isVisible({ timeout: 1500 }).catch(() => false)) {
          await rec.shotFullPair(page, 'guide-pos-m-draft-delete-confirm');
          await confDel.click();
          await page.waitForTimeout(350);
          await rec.shotFullPair(page, 'guide-pos-m-draft-delete-result');
        }
      }

      await goTables(page);
      await page.getByTestId(`table-card-${fx.tables.qrPending1.id}`).click();
      await goInvoice(page);
      await rec.shotFullPair(page, 'guide-pos-m-approve-qr-order');

      await goTables(page);
      await page.getByTestId(`table-card-${fx.tables.qrApproveTarget.id}`).click();
      await goInvoice(page);
      await page.getByTestId('approve-qr-order-btn').click();
      await page.waitForTimeout(450);
      await rec.shotFullPair(page, 'guide-pos-m-approved-order-status');

      await goTables(page);
      await page.getByTestId(`table-card-${fx.tables.multiBatch.id}`).click();
      await goInvoice(page);
      await rec.shotFullPair(page, 'guide-pos-narrow-order-actions');
      await rec.shotFullPair(page, 'guide-pos-m-send-to-kitchen-button');
      await rec.shotFullPair(page, 'guide-pos-m-kitchen-batch-reprint');
      await rec.shotFullPair(page, 'guide-pos-m-additional-batches');

      await page.getByTestId('btn-provisional-bill').click();
      await page.waitForTimeout(200);
      await rec.shotFullPair(page, 'guide-pos-narrow-split-provisional-entry');
      await page.getByTestId('provisional-option-split').click();
      await page.getByTestId('split-order-items-dialog').waitFor({ state: 'visible', timeout: 5000 });
      await page.locator('[data-testid^="split-item-toggle-"]').first().click();
      await page.waitForTimeout(180);
      await rec.shotFullPair(page, 'guide-pos-m-split-provisional-dialog');
      await page.keyboard.press('Escape');

      await page.getByTestId('btn-quick-cancel-order').click();
      await page.getByTestId('cancel-order-confirm-dialog').waitFor({ state: 'visible', timeout: 5000 });
      await rec.shotFullPair(page, 'guide-pos-m-cancel-warning');
      await page.keyboard.press('Escape');

      await page.getByTestId('btn-checkout').click();
      await page.waitForTimeout(200);
      await rec.shotFullPair(page, 'guide-pos-narrow-split-checkout-entry');
      await page.getByTestId('checkout-option-split').click();
      await page.getByTestId('split-order-items-dialog').waitFor({ state: 'visible', timeout: 5000 });
      await page.locator('[data-testid^="split-item-toggle-"]').first().click();
      await page.waitForTimeout(200);
      await rec.shotFullPair(page, 'guide-pos-m-split-checkout-dialog');
      await page.getByTestId('confirm-split-checkout-noprint-btn').click();
      await page.waitForTimeout(450);
      await rec.shotFullPair(page, 'guide-pos-narrow-split-remaining');

      await page.getByTestId('btn-checkout').click();
      await page.getByTestId('checkout-option-split').click();
      await page.getByTestId('split-order-items-dialog').waitFor({ state: 'visible', timeout: 5000 });
      const remToggles = page.locator('[data-testid^="split-item-toggle-"]');
      const remCnt = await remToggles.count();
      for (let i = 0; i < remCnt; i++) {
        await remToggles.nth(i).click();
      }
      await page.waitForTimeout(180);
      await rec.shotFullPair(page, 'guide-pos-m-split-checkout-all');
      await page.getByTestId('confirm-split-checkout-noprint-btn').click();
      await page.waitForTimeout(450);
      await rec.shotFullPair(page, 'guide-pos-narrow-split-released');

      await goTables(page);
      const tkCard = page.locator('[data-testid^="takeaway-card-"]').first();
      if (await tkCard.isVisible({ timeout: 2000 }).catch(() => false)) {
        await tkCard.click();
        await goInvoice(page);
        await page.getByTestId('btn-open-discount').click();
        await page.getByTestId('pos-discount-dialog').waitFor({ state: 'visible', timeout: 5000 });
        if (fx.minOrderDiscountCode) {
          await page.getByTestId('pos-discount-code-input').fill(fx.minOrderDiscountCode);
          await page.getByTestId('submit-pos-discount-code-btn').click();
          await page.waitForTimeout(250);
        }
        await rec.shotFullPair(page, 'guide-pos-m-discount-min-warning');
        await page.keyboard.press('Escape');
      }

      await goTables(page);
      await page.getByTestId(`table-card-${fx.tables.serveA.id}`).click();
      await goInvoice(page);
      await page.getByTestId('btn-open-discount').click();
      await page.getByTestId('pos-discount-dialog').waitFor({ state: 'visible', timeout: 5000 });
      await rec.shotFullPair(page, 'guide-pos-m-discount-entry');
      await page.getByTestId('discount-tab-manual').click();
      await page.getByTestId('manual-discount-value-input').fill('10000');
      await page.getByTestId('manual-discount-reason-input').fill('Khách quen');
      await rec.shotFullPair(page, 'guide-pos-m-manual-discount');
      await page.getByTestId('submit-manual-discount-btn').click();
      await page.waitForTimeout(300);
      await rec.shotFullPair(page, 'guide-pos-m-discount-result');

      await page.getByTestId('btn-table-action').click();
      await page.getByTestId('table-action-dialog').waitFor({ state: 'visible', timeout: 5000 });
      await page.getByTestId('table-action-type-MOVE').click();
      await page.getByTestId(`target-table-${fx.tables.free1.id}`).click().catch(() => {});
      await rec.shotFullPair(page, 'guide-pos-m-table-move-choose');
      await page.getByTestId('table-action-reason-input').fill('Đổi bàn').catch(() => {});
      await page.getByTestId('confirm-table-action-btn').click();
      await page.waitForTimeout(450);
      await goTables(page);
      await rec.shotFullPair(page, 'guide-pos-m-table-move-result');

      await page.getByTestId(`table-card-${fx.tables.free1.id}`).click();
      await goInvoice(page);
      await page.getByTestId('btn-table-action').click();
      await page.getByTestId('table-action-dialog').waitFor({ state: 'visible', timeout: 5000 });
      await page.getByTestId('table-action-type-SWAP').click();
      await page.getByTestId(`target-table-${fx.tables.serveB.id}`).click().catch(() => {});
      await rec.shotFullPair(page, 'guide-pos-m-table-swap-choose');
      await page.getByTestId('table-action-reason-input').fill('Hoán đổi').catch(() => {});
      await page.getByTestId('confirm-table-action-btn').click();
      await page.waitForTimeout(450);
      await goTables(page);
      await rec.shotFullPair(page, 'guide-pos-m-table-swap-result');

      await page.getByTestId(`table-card-${fx.tables.free1.id}`).click();
      await goInvoice(page);
      await page.getByTestId('btn-table-action').click();
      await page.getByTestId('table-action-dialog').waitFor({ state: 'visible', timeout: 5000 });
      await page.getByTestId('table-action-type-MERGE').click();
      await page.getByTestId(`target-table-${fx.tables.serveB.id}`).click().catch(() => {});
      await rec.shotFullPair(page, 'guide-pos-m-table-merge-choose');
      await page.getByTestId('table-action-reason-input').fill('Gộp bàn').catch(() => {});
      await page.getByTestId('confirm-table-action-btn').click();
      await page.waitForTimeout(450);
      await goTables(page);
      await rec.shotFullPair(page, 'guide-pos-m-table-merge-result');

      await page.getByTestId(`table-card-${fx.tables.serveB.id}`).click();
      await goInvoice(page);
      await page.getByTestId('btn-checkout').click();
      const optAll = page.getByTestId('checkout-option-all');
      if (await optAll.isVisible({ timeout: 500 }).catch(() => false)) await optAll.click();
      await page.getByTestId('checkout-confirm-dialog').waitFor({ state: 'visible', timeout: 5000 });
      await rec.shotFullPair(page, 'guide-pos-m-checkout-full-dialog');
      await page.getByTestId('payment-method-SPLIT').click();
      await page.waitForTimeout(250);
      await page.getByTestId('split-cash-input').fill('50000').catch(() => {});
      await page.waitForTimeout(200);
      await rec.shotFullPair(page, 'guide-pos-m-checkout-split');
      await page.keyboard.press('Escape');

      await page.getByTestId('btn-table-action').click();
      await page.getByTestId('table-action-dialog').waitFor({ state: 'visible', timeout: 5000 });
      await page.getByTestId('table-action-type-TO_TAKEAWAY').click();
      await rec.shotFullPair(page, 'guide-pos-m-table-takeaway-choose');
      await page.getByTestId('table-action-reason-input').fill('Mang về').catch(() => {});
      await page.getByTestId('confirm-table-action-btn').click();
      await page.waitForTimeout(450);
      await goTables(page);
      await rec.shotFullPair(page, 'guide-pos-m-table-takeaway-result');

      await goTables(page);
      await page.getByTestId(`table-card-${fx.tables.qrApproveTarget.id}`).click();
      await goInvoice(page);
      await page.getByTestId('btn-checkout').click();
      const optAll2 = page.getByTestId('checkout-option-all');
      if (await optAll2.isVisible({ timeout: 500 }).catch(() => false)) await optAll2.click();
      await page.getByTestId('checkout-confirm-dialog').waitFor({ state: 'visible', timeout: 5000 });
      await page.getByTestId('checkout-confirm-noprint-btn').click();
      await page.waitForTimeout(450);
      await rec.shotFullPair(page, 'guide-pos-m-table-released');

      // 2-Layer Table Turnover captures on narrow mobile viewport
      await goTables(page);
      await page.getByTestId('counter-settling-strip').waitFor({ state: 'visible', timeout: 5000 });
      await page.getByTestId('counter-settling-strip').scrollIntoViewIfNeeded();
      await page.waitForTimeout(250);
      await rec.shotFullPair(page, 'guide-pos-m-turnover-settling');

      await page.request.post('/api/v1/public/orders/qr', {
        data: { qrToken: fx.tables.detached.qrToken, items: [{ productId: fx.products.cocaId, quantity: 1 }] },
      });
      await page.reload({ waitUntil: 'networkidle' });
      await dismissToasts(page);
      await goTables(page);
      await page.getByTestId(`counter-settling-card-${fx.orders.detached.orderId}`).click();
      await page.waitForTimeout(250);
      const restoreBtn = page.getByTestId('btn-restore-detached-table');
      if (!(await restoreBtn.isVisible({ timeout: 800 }).catch(() => false))) {
        await goInvoice(page);
      }
      await restoreBtn.click();
      await page.getByTestId('restore-table-dialog').waitFor({ state: 'visible', timeout: 5000 });
      await rec.shotFullPair(page, 'guide-pos-m-turnover-restore');
      await page.keyboard.press('Escape');

      await goTables(page);
      await page.getByTestId(`table-card-${fx.tables.dualQueued.id}`).click();
      await page.getByTestId('table-dual-order-dialog').waitFor({ state: 'visible', timeout: 5000 });
      await rec.shotFullPair(page, 'guide-pos-m-turnover-dual-dialog');
      await page.getByTestId('dual-order-pick-queued').click();
      await page.waitForTimeout(250);
      const appBtn = page.getByTestId('approve-qr-order-btn');
      if (!(await appBtn.isVisible({ timeout: 800 }).catch(() => false))) {
        await goInvoice(page);
      }
      await appBtn.click();
      await page.getByTestId('queued-order-confirm-dialog').waitFor({ state: 'visible', timeout: 5000 });
      await rec.shotFullPair(page, 'guide-pos-m-turnover-queued-confirm');
      await page.keyboard.press('Escape');
    }
  } finally {
    await ctx.close();
  }
}
