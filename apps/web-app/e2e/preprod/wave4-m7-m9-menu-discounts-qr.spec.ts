import { expect, test } from '@playwright/test';

import {
  apiLoginContext,
  captureAndAudit,
  setUiTheme,
  uiLogin,
} from '../utils/real-stack-helpers';

test.describe('Wave 4 — M7 Menu, M8 Discounts & M9 Payment QR Real-Stack E2E', () => {
  test.setTimeout(240_000);

  test('M7: Menu — Stations, Categories, 3-Level Product + Substitution + COMBO, Stock Sync Realtime, Export/Import RBAC', async ({
    browser,
    page,
  }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await uiLogin(page, 'admin');

    await page.goto('/menu');
    await expect(page.getByTestId('menu-management-page')).toBeVisible();

    // Light & Dark desktop audit
    const m7Light = await captureAndAudit(page, 'M7', 'menu_desktop_light');
    expect(m7Light, JSON.stringify(m7Light)).toEqual([]);
    await setUiTheme(page, 'dark');
    const m7Dark = await captureAndAudit(page, 'M7', 'menu_desktop_dark');
    expect(m7Dark, JSON.stringify(m7Dark)).toEqual([]);
    await setUiTheme(page, 'light');

    // Station filter tabs
    await page.getByTestId('menu-filter-station-BEP_NAU').click();
    await page.getByTestId('menu-filter-station-ALL').click();

    // StationManageDialog: create custom BEP_ station -> audit -> toggle hide -> delete
    await page.getByTestId('open-station-manager-btn').click();
    await expect(page.getByTestId('station-manage-dialog')).toBeVisible();
    const stDialogViolations = await captureAndAudit(page, 'M7', 'menu_station_dialog');
    expect(stDialogViolations, JSON.stringify(stDialogViolations)).toEqual([]);

    await page.getByTestId('menu-station-name-input').fill('Bếp Nướng E2E');
    await page.getByTestId('menu-station-desc-input').fill('Trạm nướng thử nghiệm');
    const createStationResP = page.waitForResponse(
      (res) => res.url().includes('/api/v1/menu/stations') && res.request().method() === 'POST',
    );
    await page.getByTestId('save-menu-station-btn').click();
    const createStationRes = await createStationResP;
    expect(createStationRes.status()).toBeLessThan(300);
    const createdStation = (await createStationRes.json()) as {
      code?: string;
      metadata?: { code?: string; stationCode?: string };
    };
    const stationCode =
      createdStation.metadata?.code ?? createdStation.metadata?.stationCode ?? createdStation.code ?? 'BEP_BEP_NUONG_E2E';

    await page.getByTestId(`toggle-hide-station-btn-${stationCode}`).click();
    await page.getByTestId(`delete-station-btn-${stationCode}`).click();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('station-manage-dialog')).toBeHidden();

    // CategoryManageDialog: create -> audit -> toggle hide -> delete
    await page.getByTestId('open-category-manager-btn').click();
    await expect(page.getByTestId('category-manage-dialog')).toBeVisible();
    const catDialogViolations = await captureAndAudit(page, 'M7', 'menu_category_dialog');
    expect(catDialogViolations, JSON.stringify(catDialogViolations)).toEqual([]);

    await page.getByTestId('menu-category-name-input').fill('Danh Mục E2E');
    const createCatResP = page.waitForResponse(
      (res) => res.url().includes('/api/v1/menu/categories') && res.request().method() === 'POST',
    );
    await page.getByTestId('save-menu-category-btn').click();
    const createCatRes = await createCatResP;
    expect(createCatRes.status()).toBeLessThan(300);
    const createdCat = (await createCatRes.json()) as { id: number };
    await page.getByTestId(`toggle-hide-category-btn-${createdCat.id}`).click();
    await page.getByTestId(`delete-category-btn-${createdCat.id}`).click();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('category-manage-dialog')).toBeHidden();

    // Create 3-level product with autoSelect & allowSubstitution matrix
    await page.getByTestId('create-product-btn').click();
    await expect(page.getByTestId('product-form-drawer')).toBeVisible();
    await page.getByTestId('product-station-BEP_NAU').click();
    await page.getByTestId('product-name-input').fill('Mì Cay Hải Sản E2E');
    await page.getByTestId('product-subtitle-input').fill('Size L E2E');
    await page.getByTestId('product-price-input').fill('69000');

    await page.getByTestId('add-blank-modifier-group-btn').click();
    const g0 = page.getByTestId('modifier-group-card-0');
    await g0.locator('input').first().fill('Topping Mặc Định E2E');
    // Enable isRequired, isAutoSelect, allowSubstitution (all 3 checkboxes in the top strip)
    const stripCheckboxes = g0.locator('input[type="checkbox"]');
    await stripCheckboxes.nth(0).check();
    await stripCheckboxes.nth(1).check();
    await stripCheckboxes.nth(2).check();

    // Fill initial modifier option 0 ("Bò Mỹ") and add 2 more via button
    await g0.locator('button:has-text("Thêm dòng tuỳ chọn")').click();
    await g0.locator('button:has-text("Thêm dòng tuỳ chọn")').click();

    const nameInputs = g0.locator('input[placeholder*="Tên món"]');
    await nameInputs.nth(0).fill('Bò Mỹ');
    await nameInputs.nth(1).fill('Tôm Tươi');
    await nameInputs.nth(2).fill('Xúc Xích');

    const drawerViolations = await captureAndAudit(page, 'M7', 'menu_product_drawer');
    expect(drawerViolations, JSON.stringify(drawerViolations)).toEqual([]);

    const createProdP = page.waitForResponse(
      (res) => res.url().includes('/api/v1/menu/products') && res.request().method() === 'POST',
    );
    await page.getByTestId('save-product-submit-btn').click();
    const createProdRes = await createProdP;
    expect(createProdRes.status()).toBe(201);
    const createdProd = (await createProdRes.json()) as { id: number; modifierGroups?: Array<{ modifiers: Array<{ id: number }> }> };
    await expect(page.getByTestId('product-form-drawer')).toBeHidden();

    // Also create a COMBO product
    await page.getByTestId('create-product-btn').click();
    await expect(page.getByTestId('product-form-drawer')).toBeVisible();
    await page.getByTestId('product-station-COMBO').click();
    await page.getByTestId('product-name-input').fill('Combo E2E Mì & Trà');
    await page.getByTestId('product-price-input').fill('99000');
    const addComboBtn = page.getByTestId('product-form-drawer').getByRole('button', { name: 'Thêm thành phần' });
    await addComboBtn.click();
    await addComboBtn.click();
    const comboResP = page.waitForResponse(
      (res) => res.url().includes('/api/v1/menu/products') && res.request().method() === 'POST',
    );
    await page.getByTestId('save-product-submit-btn').click();
    const comboRes = await comboResP;
    expect(comboRes.status()).toBe(201);
    const createdCombo = (await comboRes.json()) as { id: number };
    await expect(page.getByTestId('product-form-drawer')).toBeHidden();

    // Verify API cleanly rejects duplicate comboItems with 422 (PRE-14), never 500
    const saCtx = await browser.newContext();
    const saAuth = await apiLoginContext(saCtx, 'superadmin');
    const dupComboRes = await saCtx.request.post('/api/v1/menu/products', {
      headers: { Authorization: `Bearer ${saAuth.accessToken}` },
      data: {
        name: 'Combo Duplicate Invalid',
        price: 89000,
        station: 'COMBO',
        comboItems: [
          { productId: createdProd.id, quantity: 1 },
          { productId: createdProd.id, quantity: 2 },
        ],
      },
    });
    expect(dupComboRes.status()).toBe(422);
    await saCtx.close();

    // Realtime stock sync to /pos/touch/stock-status on 1024x600 Touch viewport
    const tnContext = await browser.newContext({ viewport: { width: 1024, height: 600 } });
    const tnPage = await tnContext.newPage();
    await uiLogin(tnPage, 'thungan');
    await tnPage.goto('/pos/touch/stock-status');
    await expect(tnPage.getByTestId('touch-stock-status-page')).toBeVisible();
    await expect(tnPage.getByTestId(`touch-stock-card-${createdProd.id}`)).toBeVisible();

    const stockAudit = await captureAndAudit(tnPage, 'M7', 'touch_stock_1024x600');
    expect(stockAudit, JSON.stringify(stockAudit)).toEqual([]);

    // Filter table to find created E2E product, mark product + modifier unavailable -> verifies thungan touch view syncs via socket
    const menuSearch = page.getByPlaceholder('Tìm món ăn, mô tả, danh mục...');
    await menuSearch.fill('E2E');
    await menuSearch.press('Enter');
    await page.getByTestId(`edit-product-btn-${createdProd.id}`).click();
    await expect(page.getByTestId('product-form-drawer')).toBeVisible();
    await page.getByTestId('product-form-drawer').getByText('Đang mở bán').click();
    await page.getByTestId('modifier-unavailable-toggle-0-0').click();
    const updProdP = page.waitForResponse(
      (res) => res.url().includes(`/api/v1/menu/products/${createdProd.id}`) && res.request().method() === 'PUT',
    );
    await page.getByTestId('save-product-submit-btn').click();
    expect((await updProdP).status()).toBe(200);
    await expect(page.getByTestId('product-form-drawer')).toBeHidden();

    // Verify socket event propagation to thungan's Touch Stock Status page
    await tnPage.getByTestId('touch-stock-station-BEP_NAU').click();
    await tnPage.getByTestId('touch-stock-search-input').fill('Mì Cay Hải Sản E2E');
    await expect(tnPage.getByTestId(`touch-stock-card-${createdProd.id}`)).toHaveAttribute('data-available', 'false');
    await expect(tnPage.getByTestId(`touch-stock-card-${createdProd.id}`)).toContainText('HẾT MÓN');
    await tnPage.getByTestId('touch-stock-only-unavailable').click();
    await expect(tnPage.getByTestId(`touch-stock-card-${createdProd.id}`)).toBeVisible();
    await tnContext.close();

    // Excel export
    const dlPromise = page.waitForEvent('download');
    await page.getByTestId('export-menu-excel-btn').click();
    const dl = await dlPromise;
    expect(dl.suggestedFilename()).toContain('.xlsx');

    // RBAC check: thungan blocked on POST /api/v1/menu/products/import-excel & adminview hides mutate buttons
    const tnCtx = await browser.newContext();
    const tnAuth = await apiLoginContext(tnCtx, 'thungan');
    const impForbid = await tnCtx.request.post('/api/v1/menu/products/import-excel', {
      headers: { Authorization: `Bearer ${tnAuth.accessToken}` },
      data: { rows: [] },
    });
    expect(impForbid.status()).toBe(403);
    await tnCtx.close();

    const avContext = await browser.newContext({ viewport: { width: 1366, height: 768 } });
    const avPage = await avContext.newPage();
    await uiLogin(avPage, 'adminview');
    await avPage.goto('/menu');
    await expect(avPage.getByTestId('menu-management-page')).toBeVisible();
    await expect(avPage.getByTestId('create-product-btn')).toHaveCount(0);
    await expect(avPage.getByTestId('import-menu-excel-btn')).toHaveCount(0);
    await avContext.close();

    // Mobile responsive 390px & 320px Light/Dark audit
    await page.setViewportSize({ width: 390, height: 844 });
    const m7Mob390 = await captureAndAudit(page, 'M7', 'menu_mobile390_light');
    expect(m7Mob390, JSON.stringify(m7Mob390)).toEqual([]);

    await page.setViewportSize({ width: 320, height: 568 });
    const m7Mob320Light = await captureAndAudit(page, 'M7', 'menu_mobile320_light');
    expect(m7Mob320Light, JSON.stringify(m7Mob320Light)).toEqual([]);
    await setUiTheme(page, 'dark');
    const m7Mob320Dark = await captureAndAudit(page, 'M7', 'menu_mobile320_dark');
    expect(m7Mob320Dark, JSON.stringify(m7Mob320Dark)).toEqual([]);
    await setUiTheme(page, 'light');

    // Cleanup created E2E products via UI delete dialog (delete COMBO first if it references physical items)
    await page.setViewportSize({ width: 1366, height: 768 });
    await menuSearch.fill('E2E');
    await menuSearch.press('Enter');
    for (const pid of [createdCombo.id, createdProd.id]) {
      await page.getByTestId(`delete-product-btn-${pid}`).click();
      await expect(page.getByTestId('delete-product-dialog')).toBeVisible();
      await page.getByTestId('confirm-delete-product-btn').click();
      await expect(page.getByTestId('delete-product-dialog')).toBeHidden();
    }
  });

  test('M8: Discounts — 2x3 Matrix (PERCENT/FIXED × ORDER/CATEGORY/PRODUCT), Duplicate 409, Toggle, Delete, RBAC', async ({
    browser,
    page,
  }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await uiLogin(page, 'admin');

    await page.goto('/discounts');
    await expect(page.getByTestId('discounts-page')).toBeVisible();

    const m8Light = await captureAndAudit(page, 'M8', 'discounts_desktop_light');
    expect(m8Light, JSON.stringify(m8Light)).toEqual([]);
    await setUiTheme(page, 'dark');
    const m8Dark = await captureAndAudit(page, 'M8', 'discounts_desktop_dark');
    expect(m8Dark, JSON.stringify(m8Dark)).toEqual([]);
    await setUiTheme(page, 'light');

    // 1. Create PERCENT × ORDER discount
    await page.getByTestId('create-discount-btn').click();
    await expect(page.getByTestId('discount-form-drawer')).toBeVisible();
    await page.getByTestId('discount-code-input').fill('GIAM10E2E');
    await page.getByTestId('discount-name-input').fill('Giảm 10% Đơn E2E');
    await page.getByTestId('discount-value-type-PERCENT').click();
    await page.getByTestId('discount-value-input').fill('10');
    await page.getByTestId('discount-max-amount-input').fill('50000');
    await page.getByTestId('discount-scope-ORDER').click();
    await page.getByTestId('discount-min-order-input').fill('100000');
    await page.getByTestId('discount-usage-limit-input').fill('50');

    const drawerAudit = await captureAndAudit(page, 'M8', 'discounts_create_drawer');
    expect(drawerAudit, JSON.stringify(drawerAudit)).toEqual([]);

    const createD1P = page.waitForResponse(
      (res) => res.url().includes('/api/v1/discounts') && res.request().method() === 'POST',
    );
    await page.getByTestId('submit-discount-btn').click();
    const createD1 = await createD1P;
    expect(createD1.status()).toBe(201);
    const d1 = (await createD1.json()) as { id: number };
    await expect(page.getByTestId('discount-form-drawer')).toBeHidden();

    // Error path: duplicate code -> inline error
    await page.getByTestId('create-discount-btn').click();
    await page.getByTestId('discount-code-input').fill('GIAM10E2E');
    await page.getByTestId('discount-name-input').fill('Trùng Mã E2E');
    await page.getByTestId('discount-value-input').fill('15');
    await page.getByTestId('submit-discount-btn').click();
    await expect(page.getByTestId('discount-form-error')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('discount-form-drawer')).toBeHidden();

    // 2. Create FIXED × CATEGORY discount
    await page.getByTestId('create-discount-btn').click();
    await page.getByTestId('discount-code-input').fill('GDCATE2E');
    await page.getByTestId('discount-name-input').fill('Giảm 15k Nhóm Món');
    await page.getByTestId('discount-value-type-FIXED').click();
    await page.getByTestId('discount-value-input').fill('15000');
    await page.getByTestId('discount-scope-CATEGORY').click();
    await page.getByTestId('discount-form-drawer').locator('[role="checkbox"]').first().click();
    const createD2P = page.waitForResponse(
      (res) => res.url().includes('/api/v1/discounts') && res.request().method() === 'POST',
    );
    await page.getByTestId('submit-discount-btn').click();
    const d2 = (await (await createD2P).json()) as { id: number };
    await expect(page.getByTestId('discount-form-drawer')).toBeHidden();

    // 3. Create PERCENT × PRODUCT discount
    await page.getByTestId('create-discount-btn').click();
    await page.getByTestId('discount-code-input').fill('GDPRODE2E');
    await page.getByTestId('discount-name-input').fill('Giảm 20% Theo Món');
    await page.getByTestId('discount-value-type-PERCENT').click();
    await page.getByTestId('discount-value-input').fill('20');
    await page.getByTestId('discount-scope-PRODUCT').click();
    await page.getByTestId('discount-form-drawer').locator('[role="checkbox"]').first().click();
    const createD3P = page.waitForResponse(
      (res) => res.url().includes('/api/v1/discounts') && res.request().method() === 'POST',
    );
    await page.getByTestId('submit-discount-btn').click();
    const d3 = (await (await createD3P).json()) as { id: number };
    await expect(page.getByTestId('discount-form-drawer')).toBeHidden();

    // Scope filter check & active toggle
    await page.getByTestId('discounts-scope-filter').click();
    await page.getByRole('option', { name: 'Món cụ thể' }).click();
    await expect(page.getByTestId(`toggle-discount-${d3.id}`)).toBeVisible();
    await page.getByTestId('discounts-scope-filter').click();
    await page.getByRole('option', { name: 'Mọi phạm vi' }).click();

    await page.getByTestId(`toggle-discount-${d1.id}`).click();
    await page.getByTestId(`toggle-discount-${d1.id}`).click();

    // Mobile 390px & 320px Light/Dark audit
    await page.setViewportSize({ width: 390, height: 844 });
    const m8Mob390 = await captureAndAudit(page, 'M8', 'discounts_mobile390_light');
    expect(m8Mob390, JSON.stringify(m8Mob390)).toEqual([]);

    await page.setViewportSize({ width: 320, height: 568 });
    const m8Mob320Light = await captureAndAudit(page, 'M8', 'discounts_mobile320_light');
    expect(m8Mob320Light, JSON.stringify(m8Mob320Light)).toEqual([]);
    await setUiTheme(page, 'dark');
    const m8Mob320Dark = await captureAndAudit(page, 'M8', 'discounts_mobile320_dark');
    expect(m8Mob320Dark, JSON.stringify(m8Mob320Dark)).toEqual([]);
    await setUiTheme(page, 'light');

    // Pause active discounts before deleting (cannot delete live active discount directly)
    await page.setViewportSize({ width: 1366, height: 768 });
    for (const id of [d1.id, d2.id, d3.id]) {
      await page.getByTestId(`toggle-discount-${id}`).click();
      await expect(page.getByTestId(`delete-discount-${id}`)).toBeEnabled();
      await page.getByTestId(`delete-discount-${id}`).click();
      await expect(page.getByTestId('discount-delete-dialog')).toBeVisible();
      await page.getByTestId('confirm-delete-discount-btn').click();
      await expect(page.getByTestId('discount-delete-dialog')).toBeHidden();
    }

    // RBAC check: thungan 403 on create, adminview hides create
    const tnCtx = await browser.newContext();
    const tnAuth = await apiLoginContext(tnCtx, 'thungan');
    const forbidRes = await tnCtx.request.post('/api/v1/discounts', {
      headers: { Authorization: `Bearer ${tnAuth.accessToken}` },
      data: { code: 'HACK10', name: 'Hack', valueType: 'PERCENT', value: 10, scope: 'ORDER' },
    });
    expect(forbidRes.status()).toBe(403);
    await tnCtx.close();

    const avContext = await browser.newContext({ viewport: { width: 1366, height: 768 } });
    const avPage = await avContext.newPage();
    await uiLogin(avPage, 'adminview');
    await avPage.goto('/discounts');
    await expect(avPage.getByTestId('discounts-page')).toBeVisible();
    await expect(avPage.getByTestId('create-discount-btn')).toHaveCount(0);
    await avContext.close();
  });

  test('M9: Payment QR — 20 Banks + Tooltip, Live Preview, Priority Swap, Deactivate/Delete Guards, Orders Drawer, RBAC', async ({
    browser,
    page,
  }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await uiLogin(page, 'admin');

    await page.goto('/payment-qr');
    await expect(page.getByTestId('payment-qr-page')).toBeVisible();
    await expect(page.getByTestId('payment-qr-active-banner')).toBeVisible();
    await expect(page.getByTestId('payment-qr-summary-today')).toBeVisible();
    await expect(page.getByTestId('payment-qr-summary-month')).toBeVisible();
    await expect(page.getByTestId('payment-qr-summary-year')).toBeVisible();

    const m9Light = await captureAndAudit(page, 'M9', 'payment_qr_desktop_light');
    expect(m9Light, JSON.stringify(m9Light)).toEqual([]);
    await setUiTheme(page, 'dark');
    const m9Dark = await captureAndAudit(page, 'M9', 'payment_qr_desktop_dark');
    expect(m9Dark, JSON.stringify(m9Dark)).toEqual([]);
    await setUiTheme(page, 'light');

    // Create secondary QR account
    await page.getByTestId('btn-create-payment-qr').click();
    await expect(page.getByTestId('payment-qr-form-drawer')).toBeVisible();

    await page.getByTestId('payment-qr-label-input').fill('TK Dự Phòng E2E');
    await page.getByTestId('payment-qr-bank-select').click();
    await expect(page.getByTestId('payment-qr-bank-listbox')).toBeVisible();
    const bankOptsCount = await page.locator('[data-testid^="payment-qr-bank-option-"]').count();
    expect(bankOptsCount).toBe(20);
    await page.getByTestId('payment-qr-bank-option-MB').click();
    await expect(page.getByTestId('payment-qr-bank-hover-tooltip')).toBeAttached();

    await page.getByTestId('payment-qr-account-no-input').fill('99988877766');
    await page.getByTestId('payment-qr-account-name-input').fill('NGUYEN VAN E2E');
    await page.getByTestId('payment-qr-daily-limit-input').fill('5000000');
    await page.getByTestId('payment-qr-monthly-limit-input').fill('50000000');
    await page.getByTestId('payment-qr-yearly-limit-input').fill('500000000');

    // Live VietQR preview image
    await expect(page.getByTestId('payment-qr-live-preview-img')).toBeVisible();
    const previewSrc = await page.getByTestId('payment-qr-live-preview-img').getAttribute('src');
    expect(previewSrc).toContain('vietqr.io');

    const drawerViolations = await captureAndAudit(page, 'M9', 'payment_qr_form_drawer');
    expect(drawerViolations, JSON.stringify(drawerViolations)).toEqual([]);

    const createQrP = page.waitForResponse(
      (res) => res.url().includes('/api/v1/payment-qr') && res.request().method() === 'POST',
    );
    await page.getByTestId('payment-qr-submit-btn').click();
    const createQrRes = await createQrP;
    expect(createQrRes.status()).toBe(201);
    const createdQr = (await createQrRes.json()) as { id: number };
    await expect(page.getByTestId('payment-qr-form-drawer')).toBeHidden();

    // Priority move up/down & persist
    const moveUpBtn = page.getByTestId(`qr-move-up-${createdQr.id}`);
    if (await moveUpBtn.isEnabled()) {
      const swapP = page.waitForResponse(
        (res) => res.url().includes('/api/v1/payment-qr/reorder') && res.request().method() === 'PUT',
      );
      await moveUpBtn.click();
      expect((await swapP).status()).toBeLessThan(300);
    }

    // Open Orders Drawer on first existing QR account
    const viewOrdersBtn = page.locator('[data-testid^="qr-view-orders-"]').first();
    await viewOrdersBtn.click();
    await expect(page.getByTestId('payment-qr-orders-drawer')).toBeVisible();
    await expect(page.getByTestId('payment-qr-orders-total-transfer')).toBeVisible();
    const ordersDrawerAudit = await captureAndAudit(page, 'M9', 'payment_qr_orders_drawer');
    expect(ordersDrawerAudit, JSON.stringify(ordersDrawerAudit)).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('payment-qr-orders-drawer')).toBeHidden();

    // Mobile 390px & 320px Light/Dark audit
    await page.setViewportSize({ width: 390, height: 844 });
    const m9Mob390 = await captureAndAudit(page, 'M9', 'payment_qr_mobile390_light');
    expect(m9Mob390, JSON.stringify(m9Mob390)).toEqual([]);

    await page.setViewportSize({ width: 320, height: 568 });
    const m9Mob320Light = await captureAndAudit(page, 'M9', 'payment_qr_mobile320_light');
    expect(m9Mob320Light, JSON.stringify(m9Mob320Light)).toEqual([]);
    await setUiTheme(page, 'dark');
    const m9Mob320Dark = await captureAndAudit(page, 'M9', 'payment_qr_mobile320_dark');
    expect(m9Mob320Dark, JSON.stringify(m9Mob320Dark)).toEqual([]);
    await setUiTheme(page, 'light');

    // Cleanup created unused QR account (turn inactive first)
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.getByTestId(`qr-status-btn-${createdQr.id}`).click();
    await expect(page.getByTestId(`qr-delete-${createdQr.id}`)).toBeEnabled();
    await page.getByTestId(`qr-delete-${createdQr.id}`).click();
    await expect(page.getByTestId('payment-qr-delete-dialog')).toBeVisible();
    await page.getByTestId('confirm-delete-payment-qr-btn').click();
    await expect(page.getByTestId('payment-qr-delete-dialog')).toBeHidden();

    // Test LAST_ACTIVE_PAYMENT_QR guard when trying to deactivate the only remaining active account via API or UI
    const remainingStatusBtn = page.locator('[data-testid^="qr-status-btn-"]').first();
    if (await remainingStatusBtn.isVisible()) {
      await remainingStatusBtn.click();
      // Should keep at least 1 active QR account (banner still visible)
      await expect(page.getByTestId('payment-qr-active-banner')).toBeVisible();
    }

    // RBAC check: thungan 403 on create, adminview hides create
    const tnCtx = await browser.newContext();
    const tnAuth = await apiLoginContext(tnCtx, 'thungan');
    const forbidQr = await tnCtx.request.post('/api/v1/payment-qr', {
      headers: { Authorization: `Bearer ${tnAuth.accessToken}` },
      data: { label: 'Hack QR', bankCode: 'MB', accountNo: '123456', accountName: 'HACK' },
    });
    expect(forbidQr.status()).toBe(403);
    await tnCtx.close();

    const avContext = await browser.newContext({ viewport: { width: 1366, height: 768 } });
    const avPage = await avContext.newPage();
    await uiLogin(avPage, 'adminview');
    await avPage.goto('/payment-qr');
    await expect(avPage.getByTestId('payment-qr-page')).toBeVisible();
    await expect(avPage.getByTestId('btn-create-payment-qr')).toHaveCount(0);
    await avContext.close();
  });
});
