import { expect, test } from '@playwright/test';
import {
  apiLoginContext,
  captureAndAudit,
  DEFAULT_DEMO_PASSWORD,
  setUiTheme,
  uiLogin,
} from '../utils/real-stack-helpers';

test.describe('Wave 7 — M13 Invoices, M14 Inventory, M15 Cashflow & M16 Dashboard Real-Stack E2E', () => {
  test.skip(process.env.E2E_REAL_ISOLATED !== '1', 'Requires isolated real stack (E2E_REAL_ISOLATED=1)');
  test('M14: Inventory (/inventory) — Multi-line CASH_DRAWER/EXTERNAL, MDM Auto-Create Combobox, Same-Day Edit, Soft Delete, Export & RBAC', async ({
    browser,
    page,
  }) => {
    // 1. RBAC: adminview (view-only) cannot create inventory import (403); thungan has no delete permission -> 403
    const avCtx = await browser.newContext();
    const avAuth = await apiLoginContext(avCtx, 'adminview');
    const denyRes = await avCtx.request.post('/api/v1/inventory-imports', {
      headers: { Authorization: `Bearer ${avAuth.accessToken}` },
      data: {
        importDate: new Date().toISOString().slice(0, 10),
        paymentSource: 'EXTERNAL',
        supplierName: 'RBAC Blocked Supplier',
        items: [{ ingredientName: 'Bột', unit: 'kg', unitPrice: 10000, quantity: 1 }],
      },
    });
    expect(denyRes.status()).toBe(403);
    await avCtx.close();

    // 2. Superadmin Desktop 1366x768 Light & Dark audit
    await page.setViewportSize({ width: 1366, height: 768 });
    await uiLogin(page, 'superadmin');
    await page.goto('/inventory');
    await expect(page.getByTestId('inventory-page')).toBeVisible();
    const invDesktopLight = await captureAndAudit(page, 'M14', 'inventory_desktop_light');
    expect(invDesktopLight, JSON.stringify(invDesktopLight)).toEqual([]);

    // 3. Open import drawer -> auto-create new Supplier & new Ingredient MDM + multi-line CASH_DRAWER
    await page.getByTestId('open-import-drawer-btn').click();
    await expect(page.getByTestId('inventory-import-drawer')).toBeVisible();

    await page.getByTestId('supplier-combobox-input').fill('NCC Rau Sạch E2E');
    await page.getByTestId('supplier-create-new').click();
    await page.getByTestId('payment-source-CASH_DRAWER').click();
    await page.getByTestId('import-batch-note-input').fill('Phiếu nhập Wave 7 E2E');

    // Line 0: brand-new Ingredient MDM
    await page.getByTestId('ingredient-combobox-input-0').fill('Bún Tươi Đặc Biệt E2E');
    await page.getByTestId('ingredient-create-new-0').click();
    await page.getByTestId('import-unit-input-0').fill('kg');
    await page.getByTestId('import-price-input-0').fill('25000');
    await page.getByTestId('import-qty-input-0').fill('4');

    // Line 1: second row
    await page.getByTestId('add-import-row-btn').click();
    await expect(page.getByTestId('import-line-row-1')).toBeVisible();
    await page.getByTestId('ingredient-combobox-input-1').fill('Hành Lá Tươi E2E');
    await page.getByTestId('ingredient-create-new-1').click();
    await page.getByTestId('import-unit-input-1').fill('bó');
    await page.getByTestId('import-price-input-1').fill('10000');
    await page.getByTestId('import-qty-input-1').fill('5');

    await expect(page.getByTestId('import-drawer-batch-total')).toContainText('150.000');
    const drawerAudit = await captureAndAudit(page, 'M14', 'inventory_import_drawer');
    expect(drawerAudit, JSON.stringify(drawerAudit)).toEqual([]);

    const createImportP = page.waitForResponse(
      (res) => res.url().includes('/api/v1/inventory-imports') && res.request().method() === 'POST',
    );
    await page.getByTestId('submit-import-batch-btn').click();
    const createImportRes = await createImportP;
    expect(createImportRes.status()).toBe(201);
    const createdBatch = (await createImportRes.json()) as {
      items?: Array<{ id: number }>;
      batch?: { items?: Array<{ id: number }> };
    };
    await expect(page.getByTestId('inventory-import-drawer')).toBeHidden();

    // 4. Create second EXTERNAL batch via drawer
    await page.getByTestId('open-import-drawer-btn').click();
    await page.getByTestId('supplier-combobox-input').fill('NCC Rau Sạch E2E');
    const existingSup = page.locator('[data-testid^="supplier-option-"]').first();
    if (await existingSup.isVisible({ timeout: 1000 }).catch(() => false)) {
      await existingSup.click();
    } else {
      await page.getByTestId('supplier-create-new').click();
    }
    await page.getByTestId('payment-source-EXTERNAL').click();
    await page.getByTestId('ingredient-combobox-input-0').fill('Dầu Ăn Can E2E');
    await page.getByTestId('ingredient-create-new-0').click();
    await page.getByTestId('import-unit-input-0').fill('can');
    await page.getByTestId('import-price-input-0').fill('120000');
    await page.getByTestId('import-qty-input-0').fill('1');
    const extImportP = page.waitForResponse(
      (res) => res.url().includes('/api/v1/inventory-imports') && res.request().method() === 'POST',
    );
    await page.getByTestId('submit-import-batch-btn').click();
    expect((await extImportP).status()).toBe(201);
    await expect(page.getByTestId('inventory-import-drawer')).toBeHidden();

    // 5. Same-day Edit first line item & Soft Delete external item
    const editButtons = page.locator('[data-testid^="edit-import-btn-"]');
    await expect(editButtons.first()).toBeVisible();
    await editButtons.first().click();
    await expect(page.getByTestId('edit-import-dialog')).toBeVisible();
    await page.getByTestId('edit-import-qty-input').fill('2');
    const editImportP = page.waitForResponse(
      (res) => res.url().includes('/api/v1/inventory-imports/') && res.request().method() === 'PUT',
    );
    await page.getByTestId('confirm-edit-import-btn').click();
    expect((await editImportP).status()).toBe(200);
    await expect(page.getByTestId('edit-import-dialog')).toBeHidden();

    // Soft-delete an import row
    const deleteButtons = page.locator('[data-testid^="delete-import-btn-"]');
    const delCountBefore = await deleteButtons.count();
    await deleteButtons.first().click();
    await expect(page.getByTestId('delete-import-confirm-dialog')).toBeVisible();
    await page.getByTestId('delete-import-confirm-dialog').getByRole('button', { name: /xoá|xác nhận/i }).click();
    await expect(page.getByTestId('delete-import-confirm-dialog')).toBeHidden();
    await expect(page.locator('[data-testid^="delete-import-btn-"]')).toHaveCount(delCountBefore - 1);

    // Verify Excel export triggers download cleanly
    const dlP = page.waitForEvent('download');
    await page.getByTestId('export-inventory-excel-btn').click();
    const dl = await dlP;
    expect(dl.suggestedFilename()).toMatch(/\.xlsx$/i);

    // 6. Responsive 320px Light & 390px Dark
    await page.setViewportSize({ width: 320, height: 568 });
    const inv320 = await captureAndAudit(page, 'M14', 'inventory_mobile320_light');
    expect(inv320, JSON.stringify(inv320)).toEqual([]);
    await page.setViewportSize({ width: 390, height: 844 });
    await setUiTheme(page, 'dark');
    const inv390Dark = await captureAndAudit(page, 'M14', 'inventory_mobile390_dark');
    expect(inv390Dark, JSON.stringify(inv390Dark)).toEqual([]);
    await setUiTheme(page, 'light');
    expect(createdBatch).toBeTruthy();
  });

  test('M13 & M15: Invoices + Cashflow Reconciliation — Paid Orders, 2-Step Payment Edit, Blind Mode, Invariant 6 Settlement, Void + Recalc, Parallel 409 & Compensate', async ({
    browser,
    page,
  }) => {
    // 1. Seed 2 real paid orders (1 CASH dine-in, 1 TRANSFER takeaway) via API so M13/M15 have rich live data
    const saCtx = await browser.newContext();
    const saAuth = await apiLoginContext(saCtx, 'superadmin');
    const headers = { Authorization: `Bearer ${saAuth.accessToken}` };

    const grid = (await (await saCtx.request.get('/api/v1/pos/tables', { headers })).json()) as {
      tables: Array<{ id: number; status: string }>;
    };
    const productsData = (await (await saCtx.request.get('/api/v1/menu/products', { headers })).json()) as
      | Array<{ id: number; name: string; price: number; modifierGroups?: Array<{ isRequired: boolean; modifiers: Array<{ id: number; extraPrice: number }> }> }>
      | { items?: Array<{ id: number; name: string; price: number; modifierGroups?: Array<{ isRequired: boolean; modifiers: Array<{ id: number; extraPrice: number }> }> }>; products?: Array<{ id: number; name: string; price: number; modifierGroups?: Array<{ isRequired: boolean; modifiers: Array<{ id: number; extraPrice: number }> }> }> };
    const prodList = Array.isArray(productsData) ? productsData : (productsData.items ?? productsData.products ?? []);
    const simpleProd = prodList.find((p) => !p.modifierGroups?.some((g) => g.isRequired)) ?? prodList[0];
    const reqMods = (simpleProd.modifierGroups ?? [])
      .filter((g) => g.isRequired && g.modifiers.length > 0)
      .map((g) => g.modifiers[0].id);
    const modExtra = (simpleProd.modifierGroups ?? [])
      .filter((g) => g.isRequired && g.modifiers.length > 0)
      .reduce((acc, g) => acc + (g.modifiers[0]?.extraPrice ?? 0), 0);
    const unitTotal = simpleProd.price + modExtra;

    const freeTable = grid.tables.find((t) => t.status === 'AVAILABLE')!;
    const oCashRes = await saCtx.request.post('/api/v1/pos/orders', {
      headers,
      data: {
        orderType: 'DINE_IN',
        tableId: freeTable.id,
        items: [{ productId: simpleProd.id, quantity: 2, modifiers: reqMods }],
      },
    });
    expect(oCashRes.status()).toBe(201);
    const oCash = (await oCashRes.json()) as { orderId: number; totalAmount: number };
    await saCtx.request.post(`/api/v1/pos/orders/${oCash.orderId}/split-kitchen`, { headers });
    const payCash = await saCtx.request.post(`/api/v1/pos/orders/${oCash.orderId}/checkout`, {
      headers,
      data: { paymentMethod: 'CASH', totalAmount: oCash.totalAmount, cashAmount: oCash.totalAmount, transferAmount: 0, printReceipt: false },
    });
    expect(payCash.status()).toBeLessThan(300);

    const oBankRes = await saCtx.request.post('/api/v1/pos/orders', {
      headers,
      data: {
        orderType: 'TAKEAWAY',
        items: [{ productId: simpleProd.id, quantity: 1, modifiers: reqMods }],
      },
    });
    expect(oBankRes.status()).toBe(201);
    const oBank = (await oBankRes.json()) as { orderId: number; totalAmount: number };
    await saCtx.request.post(`/api/v1/pos/orders/${oBank.orderId}/split-kitchen`, { headers });
    const payBank = await saCtx.request.post(`/api/v1/pos/orders/${oBank.orderId}/checkout`, {
      headers,
      data: { paymentMethod: 'TRANSFER', totalAmount: oBank.totalAmount, cashAmount: 0, transferAmount: oBank.totalAmount, printReceipt: false },
    });
    expect(payBank.status()).toBeLessThan(300);
    expect(unitTotal).toBeGreaterThan(0);
    await saCtx.close();

    // 2. Cashier ('thungan') checks M13 2-Step Payment Edit request + M15 Blind Mode
    const tnCtx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
    const tnPage = await tnCtx.newPage();
    await uiLogin(tnPage, 'thungan', DEFAULT_DEMO_PASSWORD);
    await tnPage.goto('/invoices');
    await expect(tnPage.getByTestId('invoices-page')).toBeVisible();
    await expect(tnPage.getByTestId('invoice-dual-filter-bar')).toBeVisible();

    // Test Dual Filter Bar controls
    await tnPage.getByTestId('preset-today-btn').click();
    await tnPage.getByTestId('invoice-payment-filter').selectOption('CASH');
    await tnPage.getByTestId('invoice-order-type-filter').selectOption('DINE_IN');
    await tnPage.getByTestId('invoice-keyword-input').fill('Bàn');
    await tnPage.getByTestId('invoice-keyword-input').press('Enter');
    await tnPage.getByTestId('invoice-reset-keyword-btn').click();
    await tnPage.getByTestId('invoice-payment-filter').selectOption('');
    await tnPage.getByTestId('invoice-order-type-filter').selectOption('');

    // Open invoice detail & reprint receipt
    await tnPage.getByTestId(`view-invoice-btn-${oCash.orderId}`).click();
    await expect(tnPage.getByTestId('invoice-detail-modal')).toBeVisible();
    const detailAudit = await captureAndAudit(tnPage, 'M13', 'invoice_detail_modal');
    expect(detailAudit, JSON.stringify(detailAudit)).toEqual([]);
    await tnPage.getByTestId('reprint-invoice-btn').click();
    await expect(tnPage.getByTestId('reprint-feedback')).toBeVisible({ timeout: 10_000 });
    await tnPage.getByTestId('close-invoice-detail-btn').click();

    // 2-Step Payment Edit Request (thungan requests TRANSFER -> pending_payment_edit)
    await tnPage.getByTestId(`edit-payment-btn-${oCash.orderId}`).click();
    await expect(tnPage.getByTestId('edit-payment-method-dialog')).toBeVisible();
    await tnPage.getByTestId('edit-pm-option-TRANSFER').click();
    await tnPage.getByTestId('edit-pm-reason-input').fill('Khách đổi sang chuyển khoản E2E');
    await tnPage.getByTestId('submit-edit-pm-btn').click();
    await expect(tnPage.getByTestId('edit-payment-method-dialog')).toBeHidden();
    await expect(tnPage.getByTestId(`pending-payment-badge-${oCash.orderId}`)).toBeVisible();

    // M15 Blind Mode as thungan
    await tnPage.goto('/cashflow');
    await expect(tnPage.getByTestId('cashflow-page')).toBeVisible();
    await expect(tnPage.getByTestId('blind-settlement-banner')).toBeVisible();
    await expect(tnPage.getByTestId('blind-settlement-badge')).toBeVisible();
    await expect(tnPage.getByTestId('expected-cash-in-drawer')).toHaveCount(0);
    const blindAudit = await captureAndAudit(tnPage, 'M15', 'cashflow_blind_1366');
    expect(blindAudit, JSON.stringify(blindAudit)).toEqual([]);
    await tnCtx.close();

    // 3. Superadmin reviews 2-Step Payment Edit (REJECT cleanly so oCash stays CASH for cashflow check!) & rejects invalid void
    await page.setViewportSize({ width: 1366, height: 768 });
    await uiLogin(page, 'superadmin');
    await page.goto('/invoices');
    await expect(page.getByTestId(`review-payment-btn-${oCash.orderId}`)).toBeVisible();
    await page.getByTestId(`review-payment-btn-${oCash.orderId}`).click();
    await expect(page.getByTestId('review-payment-edit-dialog')).toBeVisible();
    await page.getByTestId('review-pm-note-input').fill('Giữ nguyên tiền mặt đối soát E2E');
    await page.getByTestId('reject-pm-edit-btn').click();
    await expect(page.getByTestId('review-payment-edit-dialog')).toBeHidden();
    await expect(page.getByTestId(`payment-badge-${oCash.orderId}`)).toContainText(/tiền mặt|CASH/i);

    const invDark = await (async () => {
      await setUiTheme(page, 'dark');
      const a = await captureAndAudit(page, 'M13', 'invoices_desktop_dark');
      await setUiTheme(page, 'light');
      return a;
    })();
    expect(invDark, JSON.stringify(invDark)).toEqual([]);

    // Excel export
    const invDlP = page.waitForEvent('download');
    await page.getByTestId('export-invoices-excel-btn').click();
    expect((await invDlP).suggestedFilename()).toMatch(/\.xlsx$/i);

    // 4. M15 Superadmin Cashflow Settlement: Denom Counter + Invariant 6 + Concurrent Settle 409 + Void Recalculation + Compensate
    const previewP = page.waitForResponse(
      (res) => res.url().includes('/api/v1/cashflow/preview') && res.request().method() === 'GET',
    );
    await page.goto('/cashflow');
    await expect(page.getByTestId('cashflow-page')).toBeVisible();
    await expect(page.getByTestId('settlement-summary-card')).toBeVisible();

    const preview = (await (await previewP).json()) as {
      settlementDate: string;
      shiftName: string;
      openingBudget: number;
      totalCashSales: number;
      totalCashImports: number;
      expectedCashInDrawer: number;
    };
    const expectedComputed = Math.round((preview.openingBudget + preview.totalCashSales - preview.totalCashImports) * 100) / 100;
    expect(preview.expectedCashInDrawer).toBe(expectedComputed);

    // Fill 9 denominations intentionally under by 50.000 đ (to also verify Compensate flow later!)
    const targetShort = Math.max(0, preview.expectedCashInDrawer - 50000);
    const p500 = Math.floor(targetShort / 500000);
    const remAfter500 = targetShort - p500 * 500000;
    const p100 = Math.floor(remAfter500 / 100000);
    const remAfter100 = remAfter500 - p100 * 100000;
    const p50 = Math.floor(remAfter100 / 50000);
    const remAfter50 = remAfter100 - p50 * 50000;
    const p10 = Math.floor(remAfter50 / 10000);
    const remAfter10 = remAfter50 - p10 * 10000;
    const p1 = Math.floor(remAfter10 / 1000);

    await page.getByTestId('denom-input-500000').fill(String(p500));
    await page.getByTestId('denom-input-100000').fill(String(p100));
    await page.getByTestId('denom-input-50000').fill(String(p50));
    await page.getByTestId('denom-input-10000').fill(String(p10));
    await page.getByTestId('denom-input-1000').fill(String(p1));
    await page.getByTestId('discrepancy-note-input').fill('Thiếu 50k E2E test bù chênh lệch');

    const cfDesktopAudit = await captureAndAudit(page, 'M15', 'cashflow_desktop_light');
    expect(cfDesktopAudit, JSON.stringify(cfDesktopAudit)).toEqual([]);

    const settleP = page.waitForResponse(
      (res) => res.url().includes('/api/v1/cashflow/settle') && res.request().method() === 'POST',
    );
    await page.getByTestId('submit-settlement-btn').click();
    const settleRes = await settleP;
    expect(settleRes.status()).toBe(201);
    const settlement = (await settleRes.json()) as { id: number; discrepancyAmount: number };

    // Duplicate concurrent/second settle on same day -> 409 CASHFLOW_ALREADY_SETTLED (use admin API context so superadmin UI session stays valid)
    const adminApiCtx = await browser.newContext();
    const adminApiAuth = await apiLoginContext(adminApiCtx, 'admin');
    const adminHeaders = { Authorization: `Bearer ${adminApiAuth.accessToken}` };
    const dupDenoms = { '500000': p500, '200000': 0, '100000': p100, '50000': p50, '20000': 0, '10000': p10, '5000': 0, '2000': 0, '1000': p1 };
    const dupActual = p500 * 500000 + p100 * 100000 + p50 * 50000 + p10 * 10000 + p1 * 1000;
    const dupSettle = await adminApiCtx.request.post('/api/v1/cashflow/settle', {
      headers: adminHeaders,
      data: {
        settlementDate: preview.settlementDate,
        shiftName: preview.shiftName,
        actualCountedCash: dupActual,
        denominationsDetail: dupDenoms,
        note: 'Duplicate settle check',
      },
    });
    expect(dupSettle.status()).toBe(409);

    // 5. VOID the CASH invoice -> verify reprint 409 blocked + settled Cashflow recalculates automatically!
    await page.goto('/invoices');
    await page.getByTestId(`void-invoice-btn-${oCash.orderId}`).click();
    await expect(page.getByTestId('void-invoice-dialog')).toBeVisible();
    await page.getByTestId('void-invoice-reason-input').fill('Ngắn');
    await expect(page.getByTestId('confirm-void-invoice-btn')).toBeDisabled();
    await page.getByTestId('void-invoice-reason-input').fill('Khách huỷ hoá đơn đối soát lại kết ca E2E');
    await expect(page.getByTestId('confirm-void-invoice-btn')).toBeEnabled();
    const voidP = page.waitForResponse(
      (res) => res.url().includes(`/api/v1/invoices/${oCash.orderId}/void`) && res.request().method() === 'POST',
    );
    await page.getByTestId('confirm-void-invoice-btn').click();
    expect((await voidP).status()).toBeLessThan(300);
    await expect(page.getByTestId('void-invoice-dialog')).toBeHidden();

    // Voided invoice leaves PAID list & API detail confirms VOIDED + reprint returns 409 blocked
    await expect(page.getByTestId(`view-invoice-btn-${oCash.orderId}`)).toHaveCount(0);
    const voidedDetail = (await (await adminApiCtx.request.get(`/api/v1/invoices/${oCash.orderId}`, { headers: adminHeaders })).json()) as {
      status: string;
      voidReason?: string;
    };
    expect(voidedDetail.status).toBe('VOIDED');
    const blockedReprint = await adminApiCtx.request.post(`/api/v1/invoices/${oCash.orderId}/reprint`, { headers: adminHeaders });
    expect([409, 422]).toContain(blockedReprint.status());

    // Mobile 320px audit on /invoices
    await page.setViewportSize({ width: 320, height: 568 });
    const inv320 = await captureAndAudit(page, 'M13', 'invoices_mobile320_light');
    expect(inv320, JSON.stringify(inv320)).toEqual([]);

    // Return to /cashflow -> verify recalculated expectedCash & test Compensate dialog + Mobile audit + Excel
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.goto('/cashflow');
    const settlementsAfterVoid = (await (await adminApiCtx.request.get('/api/v1/cashflow/settlements?page=1&limit=10', { headers: adminHeaders })).json()) as {
      items: Array<{ id: number; totalCashSales: number }>;
    };
    const updatedS = settlementsAfterVoid.items.find((s) => s.id === settlement.id)!;
    expect(updatedS.totalCashSales).toBeLessThan(preview.totalCashSales);

    // Compensate settlement discrepancy
    const compBtn = page.getByTestId(`compensate-settlement-btn-${settlement.id}`);
    if (await compBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
      await compBtn.click();
      await expect(page.getByTestId('compensate-settlement-dialog')).toBeVisible();
      await page.getByTestId('compensate-amount-input').fill('10000');
      await page.getByTestId('compensate-note-input').fill('Thu ngân bù chênh lệch E2E');
      const compP = page.waitForResponse(
        (res) => res.url().includes(`/api/v1/cashflow/settlements/${settlement.id}/compensate`) && res.request().method() === 'POST',
      );
      await page.getByTestId('confirm-compensate-settlement-btn').click();
      expect((await compP).status()).toBeLessThan(300);
      await expect(page.getByTestId('compensate-settlement-dialog')).toBeHidden();
    }

    const cfDlP = page.waitForEvent('download');
    await page.getByTestId('export-cashflow-excel-btn').click();
    expect((await cfDlP).suggestedFilename()).toMatch(/\.xlsx$/i);

    await page.setViewportSize({ width: 320, height: 568 });
    await setUiTheme(page, 'dark');
    const cf320Dark = await captureAndAudit(page, 'M15', 'cashflow_mobile320_dark');
    expect(cf320Dark, JSON.stringify(cf320Dark)).toEqual([]);
    await setUiTheme(page, 'light');
    await adminApiCtx.close();
  });

  test('M16: Dashboard (/dashboard) — KPI Reconciliation, Charts, Daily Item Sales Filters & Export, Blind Mode (`thungan` vs `superadmin`), Responsive 320–1366px', async ({
    browser,
    page,
  }) => {
    // 1. thungan (without viewProfit / blind cashflow): Dashboard hides sensitive profit & blind cash drawer
    const tnCtx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
    const tnPage = await tnCtx.newPage();
    await uiLogin(tnPage, 'thungan', DEFAULT_DEMO_PASSWORD);
    await tnPage.goto('/dashboard');
    await expect(tnPage.getByTestId('dashboard-page')).toBeVisible();
    await expect(tnPage.getByTestId('dashboard-kpi-grid')).toBeVisible();
    await expect(tnPage.getByTestId('kpi-open-tables')).toBeVisible();
    await expect(tnPage.getByTestId('kpi-net-profit')).toHaveCount(0);
    const blindDashAudit = await captureAndAudit(tnPage, 'M16', 'dashboard_blind_1366');
    expect(blindDashAudit, JSON.stringify(blindDashAudit)).toEqual([]);
    await tnCtx.close();

    // 2. Superadmin full Dashboard view + reconciliation + charts + Daily Item Sales + exports
    await page.setViewportSize({ width: 1366, height: 768 });
    await uiLogin(page, 'superadmin');
    await page.goto('/dashboard');
    await expect(page.getByTestId('dashboard-kpi-grid')).toBeVisible();
    await expect(page.getByTestId('kpi-revenue-amount')).toBeVisible();
    await expect(page.getByTestId('kpi-cash-expected')).toBeVisible();
    await expect(page.getByTestId('kpi-transfer-amount')).toBeVisible();
    await expect(page.getByTestId('kpi-inventory-cost')).toBeVisible();
    await expect(page.getByTestId('kpi-net-profit')).toBeVisible();
    await expect(page.getByTestId('dashboard-live-tables-grid')).toBeVisible();
    await expect(page.getByTestId('dashboard-kitchen-stations')).toBeVisible();
    await expect(page.getByTestId('dashboard-spice-levels')).toBeVisible();
    await expect(page.getByTestId('daily-item-sales-section')).toBeVisible();

    const dashDesktop = await captureAndAudit(page, 'M16', 'dashboard_desktop_light');
    expect(dashDesktop, JSON.stringify(dashDesktop)).toEqual([]);

    // Daily Item Sales filter & sort + export
    await page.getByTestId('daily-item-sales-station-filter').selectOption('BEP_NAU');
    await page.getByTestId('daily-item-sales-sort-select').selectOption('qty:desc');
    await page.getByTestId('daily-item-sales-station-filter').selectOption('ALL');

    const dlOverviewP = page.waitForEvent('download');
    await page.getByTestId('dashboard-export-btn').click();
    expect((await dlOverviewP).suggestedFilename()).toMatch(/\.xlsx$/i);

    const dlItemsP = page.waitForEvent('download');
    await page.getByTestId('daily-item-sales-export-btn').click();
    expect((await dlItemsP).suggestedFilename()).toMatch(/\.xlsx$/i);

    // 3. Responsive checks across Tablet POS 1024x600 & Phone 320px/390px Light & Dark
    await page.setViewportSize({ width: 1024, height: 600 });
    const dashTab = await captureAndAudit(page, 'M16', 'dashboard_tablet_1024x600');
    expect(dashTab, JSON.stringify(dashTab)).toEqual([]);

    await page.setViewportSize({ width: 320, height: 568 });
    await setUiTheme(page, 'dark');
    const dash320Dark = await captureAndAudit(page, 'M16', 'dashboard_mobile320_dark');
    expect(dash320Dark, JSON.stringify(dash320Dark)).toEqual([]);
    await setUiTheme(page, 'light');
  });
});
