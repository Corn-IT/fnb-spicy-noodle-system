import fs from 'node:fs';
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import {
  apiLoginContext,
  DEFAULT_DEMO_PASSWORD,
  emulateSystemUiTheme,
  ensureModuleScreenshotDir,
  followSystemUiTheme,
  generateTotpFromBase32,
  setUiTheme,
  uiLogin,
  waitForNextTotpStep,
} from '../utils/real-stack-helpers';
import { auditPageLayout16 } from '../utils/layout-assertions';

async function navigateSpa(page: Page, targetPath: string): Promise<void> {
  await page.evaluate((p) => {
    window.history.pushState({}, '', p);
    window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
  }, targetPath);
  await page.waitForFunction((p) => window.location.pathname === p, targetPath, { timeout: 10_000 });
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.waitForTimeout(250);
}

test.describe('Wave 17B — First-Boot Clean Empty States (SuperAdmin Bootstrap + TOTP)', () => {
  test('17B: Empty baseline DB renders all routes in Light & Dark without 500/NaN/undefined/layout bugs', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const mfaInfoPath = process.env.FNB_E2E_EMPTY_FOUNDER_FILE;
    test.skip(
      process.env.E2E_REAL_ISOLATED !== '1' || !mfaInfoPath,
      'Requires an isolated baseline database and FNB_E2E_EMPTY_FOUNDER_FILE',
    );
    if (!mfaInfoPath) throw new Error('The empty-database founder fixture is required.');
    const founder = JSON.parse(fs.readFileSync(mfaInfoPath, 'utf8')) as {
      username: string;
      password: string;
      totpSecret: string;
      provisionStep?: number;
      bootstrapStep?: number;
    };

    const server500s: string[] = [];
    const pageErrors: string[] = [];
    page.on('pageerror', (e) => pageErrors.push(e.message));
    page.on('response', (res) => {
      if (res.status() >= 500) {
        server500s.push(`${res.status()} ${res.request().method()} ${res.url()}`);
      }
    });

    await page.goto('/login', { waitUntil: 'domcontentloaded' });
    await page.locator('#login-username').fill(founder.username);
    await page.locator('#login-password').fill(founder.password);
    await page.locator('button[type="submit"]').click();
    await expect(page.locator('#login-factor')).toBeVisible({ timeout: 10_000 });

    const usedStep = founder.provisionStep ?? founder.bootstrapStep ?? Math.floor(Date.now() / 30_000) - 1;
    const { timestampMs } = await waitForNextTotpStep(usedStep);
    const totpCode = generateTotpFromBase32(founder.totpSecret, timestampMs);
    await page.locator('#login-factor').fill(totpCode);
    await page.locator('button[type="submit"]').click();
    await page.waitForURL((url) => url.pathname !== '/login', { timeout: 15_000 });

    const desktopRoutes = [
      '/dashboard',
      '/pos',
      '/pos/printer',
      '/menu',
      '/invoices',
      '/inventory',
      '/cashflow',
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
    const touchRoutes = [
      '/pos/touch',
      '/pos/touch/hub',
    ];

    const findings: Array<{ route: string; theme: string; vp: string; issues: unknown[] }> = [];
    const nanLeaks: Array<{ route: string; theme: string; matches: string[] }> = [];

    for (const theme of ['light', 'dark'] as const) {
      await setUiTheme(page, theme);
      for (const route of desktopRoutes) {
        await navigateSpa(page, route);
        for (const vp of [
          { width: 320, height: 568, isTouch: true },
          { width: 1366, height: 768, isTouch: false },
        ]) {
          await page.setViewportSize({ width: vp.width, height: vp.height });
          await page.waitForTimeout(150);
          const violations = await auditPageLayout16(page, { checkTouchTargets: vp.isTouch });
          if (violations.length > 0) {
            findings.push({ route, theme, vp: `${vp.width}x${vp.height}`, issues: violations });
          }
        }
        const textCheck = await page.evaluate(() => {
          const text = document.body.innerText || '';
          const bad: string[] = [];
          if (/\bNaN\b/.test(text)) bad.push('NaN');
          if (/\bundefined\b/i.test(text)) bad.push('undefined');
          return bad;
        });
        if (textCheck.length > 0) {
          nanLeaks.push({ route, theme, matches: textCheck });
        }
      }

      for (const route of touchRoutes) {
        await page.setViewportSize({ width: 768, height: 1024 });
        await navigateSpa(page, route);
        const violations = await auditPageLayout16(page, { checkTouchTargets: true });
        if (violations.length > 0) {
          findings.push({ route, theme, vp: '768x1024', issues: violations });
        }
      }
    }

    const dir = ensureModuleScreenshotDir('wave17b-empty');
    await page.setViewportSize({ width: 1366, height: 768 });
    await setUiTheme(page, 'dark');
    await navigateSpa(page, '/dashboard');
    await page.screenshot({ path: `${dir}/empty_dashboard_dark_1366.png` });

    expect(server500s, `HTTP >= 500 on empty DB: ${JSON.stringify(server500s)}`).toEqual([]);
    expect(pageErrors, `Page errors on empty DB: ${JSON.stringify(pageErrors)}`).toEqual([]);
    expect(nanLeaks, `NaN/undefined visible text on empty DB: ${JSON.stringify(nanLeaks)}`).toEqual([]);
    expect(findings, `Empty state layout/contrast violations:\n${JSON.stringify(findings, null, 2)}`).toEqual([]);
  });
});

async function seedWave17InlineDialogsState(browser: Browser): Promise<{
  qrAccountId: number;
  qrAccountSecondaryId: number;
  employeeId: number;
  discountId: number;
  importId: number;
  productId: number;
  invoiceId: number;
  pendingEditInvoiceId: number;
  settlementId: number;
}> {
  const ctx: BrowserContext = await browser.newContext();
  const auth = await apiLoginContext(ctx, 'admin');
  const headers = { Authorization: `Bearer ${auth.accessToken}` };

  // 1. Products & table draft on Table 1 + paid invoice + pending edit invoice
  const productsRaw = (await (await ctx.request.get('/api/v1/menu/products', { headers })).json()) as
    | Array<{ id: number; name: string; modifierGroups: Array<{ isRequired?: boolean; modifiers: Array<{ id: number }> }> }>
    | { items?: Array<{ id: number; name: string; modifierGroups: Array<{ isRequired?: boolean; modifiers: Array<{ id: number }> }> }> };
  const products = Array.isArray(productsRaw) ? productsRaw : (productsRaw.items ?? []);
  const simpleProd =
    products.find((p) => !p.modifierGroups.some((g) => g.isRequired)) ?? products[0]!;
  const toOrderItem = (prod: (typeof products)[number], quantity: number) => ({
    productId: prod.id,
    quantity,
    modifiers: prod.modifierGroups
      .filter((g) => g.isRequired && g.modifiers.length > 0)
      .map((g) => g.modifiers[0]!.id),
  });

  // Create a deletable temporary product so DeleteProductDialog tests cleanly without hurting catalog
  const createProdRes = await ctx.request.post('/api/v1/menu/products', {
    headers,
    data: {
      name: 'Món Test Xoá W17',
      price: 35000,
      station: 'BEP_NAU',
      categoryName: 'Mì Cay',
      isAvailable: true,
    },
  });
  expect(createProdRes.status(), await createProdRes.text()).toBe(201);
  const { id: deletableProdId } = (await createProdRes.json()) as { id: number };

  const grid = (await (await ctx.request.get('/api/v1/pos/tables', { headers })).json()) as {
    tables: Array<{ id: number; status: string }>;
  };
  const freeTables = grid.tables.filter((t) => t.status === 'AVAILABLE');
  const tablePay1 = freeTables[1] ?? grid.tables[1]!;
  const tablePay2 = freeTables[2] ?? grid.tables[2]!;

  // Create PAID invoice #1 for void/edit
  const o1Res = await ctx.request.post('/api/v1/pos/orders', {
    headers,
    data: { orderType: 'DINE_IN', tableId: tablePay1.id, items: [toOrderItem(simpleProd, 1)] },
  });
  const o1 = (await o1Res.json()) as { orderId?: number; id?: number };
  const orderId1 = o1.orderId ?? o1.id!;
  await ctx.request.post(`/api/v1/pos/orders/${orderId1}/checkout`, {
    headers,
    data: { paymentMethod: 'CASH', cashAmount: 100000 },
  });

  // Create PAID invoice #2 + cashier pending payment-method edit request
  const o2Res = await ctx.request.post('/api/v1/pos/orders', {
    headers,
    data: { orderType: 'DINE_IN', tableId: tablePay2.id, items: [toOrderItem(simpleProd, 1)] },
  });
  const o2 = (await o2Res.json()) as { orderId?: number; id?: number };
  const orderId2 = o2.orderId ?? o2.id!;
  const co2Res = await ctx.request.post(`/api/v1/pos/orders/${orderId2}/checkout`, {
    headers,
    data: { paymentMethod: 'CASH', cashAmount: 100000 },
  });
  expect(co2Res.ok(), await co2Res.text()).toBeTruthy();
  const co2Json = (await co2Res.json()) as { totalAmount?: string | number; order?: { totalAmount?: string | number } };
  const total2 = Number(co2Json.totalAmount ?? co2Json.order?.totalAmount ?? 45000);

  const cashierCtx = await browser.newContext();
  const cashierAuth = await apiLoginContext(cashierCtx, 'thungan');
  const pmEditRes = await cashierCtx.request.patch(`/api/v1/invoices/${orderId2}/payment-method`, {
    headers: { Authorization: `Bearer ${cashierAuth.accessToken}` },
    data: {
      paymentMethod: 'TRANSFER',
      cashAmount: 0,
      transferAmount: total2,
      reason: 'Khách đổi sang chuyển khoản W17',
    },
  });
  expect(pmEditRes.ok(), `pmEditRes failed: ${pmEditRes.status()} ${await pmEditRes.text()}`).toBeTruthy();
  await cashierCtx.close();

  // Re-login admin after single-session & create a closed cashflow settlement with discrepancy
  const adminReAuth = await apiLoginContext(ctx, 'admin');
  const h2 = { Authorization: `Bearer ${adminReAuth.accessToken}` };

  const todayVn = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' });
  const settleRes = await ctx.request.post('/api/v1/cashflow/settle', {
    headers: h2,
    data: {
      settlementDate: todayVn,
      shiftName: 'Ca Sáng W17',
      actualCountedCash: 1500000,
      denominationsDetail: { '500000': 3 },
      note: 'Lệch test W17',
    },
  });
  let settlementId = 0;
  if (settleRes.ok()) {
    const sJson = (await settleRes.json()) as { id: number };
    settlementId = sJson.id;
  } else {
    const listRes = await ctx.request.get('/api/v1/cashflow/settlements?page=1&limit=10', { headers: h2 });
    const listJson = (await listRes.json()) as { items?: Array<{ id: number }> };
    settlementId = listJson.items?.[0]?.id ?? 0;
  }

  // Create an inventory import today
  const invRes = await ctx.request.post('/api/v1/inventory-imports', {
    headers: h2,
    data: {
      importDate: new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }),
      paymentSource: 'EXTERNAL',
      supplierName: 'NCC Inline W17',
      items: [{ ingredientName: 'Nấm kim châm W17', unitName: 'Gói', unitPrice: 12000, quantity: 5 }],
    },
  });
  let importId = 0;
  if (invRes.ok()) {
    const ij = (await invRes.json()) as { id: number };
    importId = ij.id;
  } else {
    const invList = (await (await ctx.request.get('/api/v1/inventory-imports?limit=5', { headers: h2 })).json()) as { items?: Array<{ id: number }> };
    importId = invList.items?.[0]?.id ?? 0;
  }

  // Ensure 2 Payment QR accounts (1 primary active, 1 inactive)
  const pqrListRaw = (await (await ctx.request.get('/api/v1/payment-qr', { headers: h2 })).json()) as
    | { accounts?: Array<{ id: number; isActive: boolean }> }
    | Array<{ id: number; isActive: boolean }>;
  const existingQrs = Array.isArray(pqrListRaw) ? pqrListRaw : (pqrListRaw.accounts ?? []);
  let qrAccountId = existingQrs.find((a) => a.isActive)?.id ?? existingQrs[0]?.id ?? 0;
  if (!qrAccountId) {
    const r = await ctx.request.post('/api/v1/payment-qr', {
      headers: h2,
      data: {
        label: 'TK Chính W17',
        bankCode: 'VCB',
        accountNo: '1012023034',
        accountName: 'MI CAY W17',
        dailyLimit: 5000000,
        monthlyLimit: 50000000,
        yearlyLimit: 500000000,
      },
    });
    expect(r.status(), await r.text()).toBe(201);
    qrAccountId = ((await r.json()) as { id: number }).id;
  }
  const r2 = await ctx.request.post('/api/v1/payment-qr', {
    headers: h2,
    data: {
      label: 'TK Phụ Test W17',
      bankCode: 'TCB',
      accountNo: '19033445566',
      accountName: 'MI CAY PHU W17',
      isActive: false,
      dailyLimit: 2000000,
      monthlyLimit: 20000000,
      yearlyLimit: 200000000,
    },
  });
  expect(r2.status(), await r2.text()).toBe(201);
  const { id: qrAccountSecondaryId } = (await r2.json()) as { id: number };

  // Create a discount so delete-discount-dialog has a safe target
  const discRes = await ctx.request.post('/api/v1/discounts', {
    headers: h2,
    data: {
      code: `W17DEL${String(Date.now()).slice(-4)}`,
      name: 'Mã test xoá W17',
      discountType: 'FIXED',
      scope: 'ORDER',
      value: 5000,
      minOrderAmount: 0,
      isActive: true,
    },
  });
  let discountId = 0;
  if (discRes.ok()) {
    discountId = ((await discRes.json()) as { id: number }).id;
  }

  // Find employee row
  const empJson = (await (await ctx.request.get('/api/v1/employees?limit=50', { headers: h2 })).json()) as {
    items?: Array<{ id: number }>;
  };
  const employeeId = empJson.items?.[0]?.id ?? 1;

  await ctx.close();
  return {
    qrAccountId,
    qrAccountSecondaryId,
    employeeId,
    discountId,
    importId,
    productId: deletableProdId,
    invoiceId: orderId1,
    pendingEditInvoiceId: orderId2,
    settlementId,
  };
}

test.describe('Wave 17A — Inline Dialogs, CommandPalette & Popover Audit', () => {
  test.skip(process.env.E2E_REAL_ISOLATED !== '1', 'Requires isolated real stack (E2E_REAL_ISOLATED=1)');
  test('17A: Audit 20 inline overlays in light and dark modes, including the 280 × 240 viewport', async ({
    browser,
    page,
  }, testInfo) => {
    test.setTimeout(240_000);
    const seed = await seedWave17InlineDialogsState(browser);

    const vps = [
      { width: 280, height: 240, isTouch: true },
      { width: 320, height: 568, isTouch: true },
      { width: 768, height: 1024, isTouch: true },
      { width: 1366, height: 768, isTouch: false },
      { width: 5120, height: 2880, isTouch: false },
    ];
    const findings: Array<{ label: string; theme: string; vp: string; violations: unknown[] }> = [];
    const checkedOverlays: string[] = [];

    const checkOpenOverlay = async (
      targetPage: Page,
      label: string,
      overlay = targetPage.getByRole('dialog').last(),
      reopen?: () => Promise<void>,
    ) => {
      checkedOverlays.push(label);
      for (const theme of ['light', 'dark'] as const) {
        await emulateSystemUiTheme(targetPage, theme);
        for (const vp of vps) {
          await targetPage.setViewportSize({ width: vp.width, height: vp.height });
          await targetPage.waitForTimeout(120);
          if (reopen && !(await overlay.isVisible())) await reopen();
          await expect(overlay, label).toBeVisible();
          const violations = await auditPageLayout16(targetPage, { checkTouchTargets: vp.isTouch });
          if (violations.length > 0) {
            findings.push({ label, theme, vp: `${vp.width}x${vp.height}`, violations });
          }
        }
      }
      await targetPage.setViewportSize({ width: 1366, height: 768 });
    };

    // 1. login-session-conflict-dialog: trigger real active-session conflict via live UI socket session
    const activeCtx = await browser.newContext();
    const activePage = await activeCtx.newPage();
    await uiLogin(activePage, 'adminview');
    const loginPage = await (await browser.newContext()).newPage();
    await loginPage.setViewportSize({ width: 1366, height: 768 });
    await loginPage.goto('/login', { waitUntil: 'domcontentloaded' });
    await followSystemUiTheme(loginPage, 'login-theme-toggle');
    await loginPage.locator('#login-username').fill('adminview');
    await loginPage.locator('#login-password').fill(DEFAULT_DEMO_PASSWORD);
    await loginPage.locator('button[type="submit"]').click();
    await expect(loginPage.getByTestId('login-session-conflict-dialog')).toBeVisible({ timeout: 10_000 });
    await checkOpenOverlay(loginPage, 'login_session_conflict_dialog');
    await loginPage.context().close();
    await activeCtx.close();

    // Main superadmin UI session
    await page.setViewportSize({ width: 1366, height: 768 });
    await uiLogin(page, 'superadmin');
    await followSystemUiTheme(page, 'theme-switcher-trigger');

    // 2. CommandPalette (Ctrl+K)
    await navigateSpa(page, '/dashboard');
    await page.keyboard.press('Control+k');
    const cmdInput = page.locator('[cmdk-input]');
    await expect(cmdInput).toBeVisible({ timeout: 5_000 });
    await checkOpenOverlay(page, 'command_palette_ctrl_k');
    await page.keyboard.press('Escape');

    // 3. POS discard confirmation with a populated takeaway draft
    await navigateSpa(page, '/pos');
    await page.getByTestId('create-takeaway-btn').click();
    await page.getByTestId('pos-menu-search-input').fill('Món Test Xoá W17');
    await page.getByTestId(`pos-menu-product-${seed.productId}`).click();
    await page.getByTestId('pos-discard-draft-btn').click();
    await expect(page.getByTestId('confirm-discard-draft')).toBeVisible();
    await checkOpenOverlay(page, 'pos_discard_draft_confirm_dialog');
    await page.keyboard.press('Escape');

    // 4. Invoices inline dialogs: edit-payment-method, review-payment-edit, void-invoice
    await navigateSpa(page, '/invoices');
    const voidTrigger = page.locator('[data-testid^="void-invoice-btn-"]').first();
    await expect(voidTrigger).toBeVisible();
    await voidTrigger.click();
    await expect(page.getByTestId('void-invoice-dialog')).toBeVisible();
    await checkOpenOverlay(page, 'void_invoice_dialog');
    await page.keyboard.press('Escape');

    const reviewTrigger = page.locator('[data-testid^="review-payment-btn-"]').first();
    await expect(reviewTrigger).toBeVisible({ timeout: 5000 });
    await reviewTrigger.click();
    await expect(page.getByTestId('review-payment-edit-dialog')).toBeVisible();
    await checkOpenOverlay(page, 'review_payment_edit_dialog');
    await page.keyboard.press('Escape');

    const editPmTrigger = page.locator('[data-testid^="edit-payment-btn-"]').first();
    await expect(editPmTrigger).toBeVisible({ timeout: 5000 });
    await editPmTrigger.click();
    await expect(page.getByTestId('edit-payment-method-dialog')).toBeVisible();
    await checkOpenOverlay(page, 'edit_payment_method_dialog');
    await page.keyboard.press('Escape');

    // 5. Cashflow compensate-settlement-dialog
    await navigateSpa(page, '/cashflow');
    let compensateTrigger = page.locator('[data-testid^="compensate-settlement-btn-"]').first();
    if (!(await compensateTrigger.isVisible({ timeout: 1500 }).catch(() => false))) {
      await page.getByPlaceholder(/lý do lệch tiền/i).fill('Lệch kết ca test W17');
      await page.getByRole('button', { name: /Xác nhận Kết ca/i }).click();
      compensateTrigger = page.locator('[data-testid^="compensate-settlement-btn-"]').first();
    }
    await expect(compensateTrigger).toBeVisible({ timeout: 8000 });
    await compensateTrigger.click();
    await expect(page.getByTestId('compensate-settlement-dialog')).toBeVisible();
    await checkOpenOverlay(page, 'compensate_settlement_dialog');
    await page.keyboard.press('Escape');

    // 6. Payroll inline dialogs: payroll-config-dialog & edit-employee-payroll-dialog
    await navigateSpa(page, '/payroll');
    await page.getByTestId('open-payroll-config-btn').click();
    await expect(page.getByTestId('payroll-config-dialog')).toBeVisible();
    await checkOpenOverlay(page, 'payroll_config_dialog');
    await page.keyboard.press('Escape');

    const editPayrollTrigger = page.locator('[data-testid^="edit-payroll-btn-"]').first();
    await expect(editPayrollTrigger).toBeVisible({ timeout: 5000 });
    await editPayrollTrigger.click();
    await expect(page.getByTestId('edit-employee-payroll-dialog')).toBeVisible();
    await checkOpenOverlay(page, 'edit_employee_payroll_dialog');
    await page.keyboard.press('Escape');

    // 7. Schedules: schedule-cell-multiselect Popover & unsaved-week-switch-dialog
    await navigateSpa(page, '/schedules');
    const cellTrigger = page.locator('[data-testid="schedule-cell-trigger"]:visible').first();
    await expect(cellTrigger).toBeVisible();
    await cellTrigger.click();
    const popover = page.getByTestId('schedule-employee-picker');
    await expect(popover).toBeVisible({ timeout: 5000 });
    await checkOpenOverlay(page, 'schedule_cell_multiselect_popover', popover, () => cellTrigger.click());
    if (!(await popover.isVisible().catch(() => false))) {
      await page.locator('[data-testid="schedule-cell-trigger"]:visible').first().click();
      await expect(popover).toBeVisible({ timeout: 5000 });
    }
    const firstOptionLabel = popover.locator('[data-testid^="schedule-option-"]').first();
    await firstOptionLabel.click();
    await page.keyboard.press('Escape');

    await page.getByTestId('next-week-btn').click();
    await expect(page.getByTestId('unsaved-week-switch-dialog')).toBeVisible({ timeout: 5000 });
    await checkOpenOverlay(page, 'unsaved_week_switch_dialog');
    await page.getByTestId('unsaved-week-stay-btn').click();

    // 8. Inventory delete-import-confirm-dialog
    await navigateSpa(page, '/inventory');
    const delImportBtn = page.locator('[data-testid^="delete-import-btn-"]').first();
    await expect(delImportBtn).toBeVisible({ timeout: 5000 });
    await delImportBtn.click();
    await expect(page.getByTestId('delete-import-confirm-dialog')).toBeVisible();
    await checkOpenOverlay(page, 'delete_import_confirm_dialog');
    await page.keyboard.press('Escape');

    // 9. Master Data: mdm-upsert-dialog & delete-mdm-dialog
    await navigateSpa(page, '/master-data');
    await page.getByTestId('create-mdm-btn').click();
    await expect(page.getByTestId('mdm-upsert-dialog')).toBeVisible();
    await checkOpenOverlay(page, 'mdm_upsert_dialog');
    await page.keyboard.press('Escape');

    const delMdmBtn = page.locator('button[title*="Xoá"], button[aria-label*="Xoá"]').first();
    await expect(delMdmBtn).toBeVisible({ timeout: 5000 });
    await delMdmBtn.click();
    await expect(page.getByTestId('delete-mdm-dialog')).toBeVisible();
    await checkOpenOverlay(page, 'delete_mdm_dialog');
    await page.keyboard.press('Escape');

    // 10. Menu delete-product-dialog
    await navigateSpa(page, '/menu');
    const delProdBtn = page.locator(`[data-testid="delete-product-btn-${seed.productId}"], [data-testid^="delete-product-btn-"]`).first();
    await expect(delProdBtn).toBeVisible({ timeout: 5000 });
    await delProdBtn.click();
    await expect(page.getByTestId('delete-product-dialog')).toBeVisible();
    await checkOpenOverlay(page, 'delete_product_dialog');
    await page.keyboard.press('Escape');

    // 11. Discounts discount-delete-dialog (deactivate a discount first so delete is enabled)
    await navigateSpa(page, '/discounts');
    let delDiscBtn = page.locator('[data-testid^="delete-discount-"]:not([disabled])').first();
    if (!(await delDiscBtn.isVisible({ timeout: 1500 }).catch(() => false))) {
      await page.locator('[data-testid^="toggle-discount-"]').first().click();
      delDiscBtn = page.locator('[data-testid^="delete-discount-"]:not([disabled])').first();
    }
    await expect(delDiscBtn).toBeVisible({ timeout: 5000 });
    await delDiscBtn.click();
    await expect(page.getByTestId('discount-delete-dialog')).toBeVisible();
    await checkOpenOverlay(page, 'discount_delete_dialog');
    await page.keyboard.press('Escape');

    // 12. Employees: employee-status-confirm-dialog (pick non-SuperAdmin enabled toggle)
    await navigateSpa(page, '/employees');
    const statusEmpBtn = page.locator('[data-testid^="toggle-employee-active-btn-"]:not([disabled])').first();
    await expect(statusEmpBtn).toBeVisible({ timeout: 5000 });
    await statusEmpBtn.click();
    await expect(page.getByTestId('employee-status-confirm-dialog')).toBeVisible();
    await checkOpenOverlay(page, 'employee_status_confirm_dialog');
    await page.keyboard.press('Escape');

    // 13. Payment QR: payment-qr-deactivate-dialog & payment-qr-delete-dialog
    await navigateSpa(page, '/payment-qr');
    const deactivateBtn = page.locator(`[data-testid="qr-status-btn-${seed.qrAccountId}"]`).first();
    await expect(deactivateBtn).toBeVisible({ timeout: 5000 });
    await deactivateBtn.click();
    await expect(page.getByTestId('payment-qr-deactivate-dialog')).toBeVisible();
    await checkOpenOverlay(page, 'payment_qr_deactivate_dialog');
    await page.keyboard.press('Escape');

    const delQrBtn = page.getByTestId(`qr-delete-${seed.qrAccountSecondaryId}`);
    await expect(delQrBtn).toBeEnabled();
    await delQrBtn.click();
    await expect(page.getByTestId('payment-qr-delete-dialog')).toBeVisible();
    await checkOpenOverlay(page, 'payment_qr_delete_dialog');
    await page.keyboard.press('Escape');

    // 14. RBAC revoke-session-dialog
    await navigateSpa(page, '/rbac');
    const revokeBtn = page.locator('[data-testid^="revoke-user-session-btn-"], button[title*="Thu hồi phiên"]').first();
    await expect(revokeBtn).toBeVisible({ timeout: 5000 });
    await revokeBtn.click();
    await expect(page.getByTestId('revoke-session-dialog')).toBeVisible();
    await checkOpenOverlay(page, 'revoke_session_dialog');
    await page.keyboard.press('Escape');

    testInfo.annotations.push({ type: 'checked-inline-overlays', description: checkedOverlays.join(', ') });
    expect(checkedOverlays).toEqual([
      'login_session_conflict_dialog', 'command_palette_ctrl_k', 'pos_discard_draft_confirm_dialog',
      'void_invoice_dialog', 'review_payment_edit_dialog', 'edit_payment_method_dialog',
      'compensate_settlement_dialog', 'payroll_config_dialog', 'edit_employee_payroll_dialog',
      'schedule_cell_multiselect_popover', 'unsaved_week_switch_dialog', 'delete_import_confirm_dialog',
      'mdm_upsert_dialog', 'delete_mdm_dialog', 'delete_product_dialog', 'discount_delete_dialog',
      'employee_status_confirm_dialog', 'payment_qr_deactivate_dialog', 'payment_qr_delete_dialog',
      'revoke_session_dialog',
    ]);
    expect(findings, `Inline overlay violations:\n${JSON.stringify(findings, null, 2)}`).toEqual([]);
  });
});
