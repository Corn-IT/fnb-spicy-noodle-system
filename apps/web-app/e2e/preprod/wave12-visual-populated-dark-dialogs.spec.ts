import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { DEFAULT_STORE_SETTINGS } from '@fnb/shared';
import {
  captureAndAudit,
  setUiTheme,
  uiLogin,
  apiLoginContext,
} from '../utils/real-stack-helpers';
import {
  auditPageLayout16,
  FULL_RESPONSIVE_VIEWPORTS,
} from '../utils/layout-assertions';

async function navigateSpa(page: Page, targetPath: string): Promise<void> {
  await page.evaluate((p) => {
    window.history.pushState({}, '', p);
    window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
  }, targetPath);
  await page.waitForFunction((p) => window.location.pathname === p, targetPath, { timeout: 10_000 });
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.waitForTimeout(200);
}

async function seedPopulatedOperationalState(browser: Browser): Promise<{
  guestToken: string;
  paidOrderId: number;
  productIdWithMods: number;
  adminAccessToken: string;
}> {
  const adminCtx: BrowserContext = await browser.newContext();
  const auth = await apiLoginContext(adminCtx, 'admin');
  const headers = { Authorization: `Bearer ${auth.accessToken}` };

  // Ensure clean 100% displayScale baseline even after any prior aborted run
  const initSettingsRes = await adminCtx.request.get('/api/v1/settings', { headers });
  if (initSettingsRes.ok()) {
    const initSettings = (await initSettingsRes.json()) as {
      displayScale?: { globalPercent?: number; qrOrderPercent?: number };
      updatedAt: string | null;
    };
    if (
      (initSettings.displayScale?.globalPercent ?? 100) !== 100 ||
      (initSettings.displayScale?.qrOrderPercent ?? 100) !== 100
    ) {
      await adminCtx.request.put('/api/v1/settings', {
        headers,
        data: {
          ...DEFAULT_STORE_SETTINGS,
          displayScale: { globalPercent: 100, perPath: {}, qrOrderPercent: 100 },
          expectedUpdatedAt: initSettings.updatedAt,
        },
      });
    }
  }

  const grid = (await (await adminCtx.request.get('/api/v1/pos/tables', { headers })).json()) as {
    tables: Array<{ id: number; qrToken: string; status: string; activeOrderId?: number | null }>;
  };
  const freeTables = grid.tables.filter((t) => t.status === 'AVAILABLE');
  const productsRaw = (await (await adminCtx.request.get('/api/v1/menu/products', { headers })).json()) as
    | Array<{ id: number; modifierGroups: Array<{ id: number; isRequired?: boolean; modifiers: Array<{ id: number; isAvailable: boolean }> }> }>
    | { items?: Array<{ id: number; modifierGroups: Array<{ id: number; isRequired?: boolean; modifiers: Array<{ id: number; isAvailable: boolean }> }> }> };
  const products = Array.isArray(productsRaw) ? productsRaw : (productsRaw.items ?? []);
  const simpleProd = products.find((p) => p.modifierGroups.length === 0) ?? products[0]!;
  const modProd = products.find((p) => p.modifierGroups.length > 0) ?? simpleProd;

  if (freeTables.length < 5) {
    const invRes = await adminCtx.request.get('/api/v1/invoices?limit=5', { headers });
    const invBody = invRes.ok() ? ((await invRes.json()) as { items?: Array<{ id: number }> }) : { items: [] };
    const existingPaidId = invBody.items?.[0]?.id ?? 1;
    await adminCtx.close();
    return {
      guestToken: (freeTables[0] ?? grid.tables[0])!.qrToken,
      paidOrderId: existingPaidId,
      productIdWithMods: modProd.id,
      adminAccessToken: auth.accessToken,
    };
  }

  // 1. Create PAID order #1 (CASH)
  const o1Res = await adminCtx.request.post('/api/v1/pos/orders', {
    headers,
    data: { orderType: 'DINE_IN', tableId: freeTables[0]!.id, items: [{ productId: simpleProd.id, quantity: 2 }] },
  });
  expect(o1Res.ok(), await o1Res.text()).toBeTruthy();
  const o1 = (await o1Res.json()) as { id?: number; orderId?: number; totalAmount: number };
  const o1Id = o1.orderId ?? o1.id!;
  await adminCtx.request.post(`/api/v1/pos/orders/${o1Id}/split-kitchen`, { headers });
  const co1 = await adminCtx.request.post(`/api/v1/pos/orders/${o1Id}/checkout`, {
    headers,
    data: { paymentMethod: 'CASH', totalAmount: o1.totalAmount, cashAmount: o1.totalAmount, transferAmount: 0, printReceipt: false },
  });
  expect(co1.ok(), await co1.text()).toBeTruthy();

  // 2. Create PAID order #2 + Payment Edit Request (pendingPaymentEdit row badge!)
  const o2Res = await adminCtx.request.post('/api/v1/pos/orders', {
    headers,
    data: { orderType: 'TAKEAWAY', items: [{ productId: simpleProd.id, quantity: 1 }] },
  });
  expect(o2Res.ok(), await o2Res.text()).toBeTruthy();
  const o2 = (await o2Res.json()) as { id?: number; orderId?: number; totalAmount: number };
  const o2Id = o2.orderId ?? o2.id!;
  await adminCtx.request.post(`/api/v1/pos/orders/${o2Id}/split-kitchen`, { headers });
  const co2 = await adminCtx.request.post(`/api/v1/pos/orders/${o2Id}/checkout`, {
    headers,
    data: { paymentMethod: 'CASH', totalAmount: o2.totalAmount, cashAmount: o2.totalAmount, transferAmount: 0, printReceipt: false },
  });
  expect(co2.ok(), await co2.text()).toBeTruthy();
  await adminCtx.request.post(`/api/v1/invoices/${o2Id}/payment-edit-requests`, {
    headers,
    data: {
      requestedPaymentMethod: 'TRANSFER',
      reason: 'Khách quét VietQR lúc thanh toán',
    },
  });

  // 3. Create VOIDED order #3
  const o3Res = await adminCtx.request.post('/api/v1/pos/orders', {
    headers,
    data: { orderType: 'DINE_IN', tableId: freeTables[4]!.id, items: [{ productId: simpleProd.id, quantity: 1 }] },
  });
  expect(o3Res.ok(), await o3Res.text()).toBeTruthy();
  const o3 = (await o3Res.json()) as { id?: number; orderId?: number; totalAmount: number };
  const o3Id = o3.orderId ?? o3.id!;
  await adminCtx.request.post(`/api/v1/pos/orders/${o3Id}/split-kitchen`, { headers });
  const co3 = await adminCtx.request.post(`/api/v1/pos/orders/${o3Id}/checkout`, {
    headers,
    data: { paymentMethod: 'CASH', totalAmount: o3.totalAmount, cashAmount: o3.totalAmount, transferAmount: 0, printReceipt: false },
  });
  expect(co3.ok(), await co3.text()).toBeTruthy();
  await adminCtx.request.post(`/api/v1/invoices/${o3Id}/void`, {
    headers,
    data: { reason: 'Huỷ nghiệm thu trạng thái VOIDED Wave 12' },
  });

  // 4. Active PENDING QR order (freeTables[1]) + OCCUPIED order (freeTables[2])
  await adminCtx.request.post('/api/v1/public/orders/qr', {
    data: { qrToken: freeTables[1]!.qrToken, items: [{ productId: simpleProd.id, quantity: 1 }] },
  });
  const o4Res = await adminCtx.request.post('/api/v1/pos/orders', {
    headers,
    data: { orderType: 'DINE_IN', tableId: freeTables[2]!.id, items: [{ productId: simpleProd.id, quantity: 1 }] },
  });
  if (o4Res.ok()) {
    const o4 = (await o4Res.json()) as { id?: number; orderId?: number };
    const o4Id = o4.orderId ?? o4.id!;
    await adminCtx.request.post(`/api/v1/pos/orders/${o4Id}/split-kitchen`, { headers });
  }

  // 5. Inventory imports (CASH_DRAWER & EXTERNAL)
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' });
  await adminCtx.request.post('/api/v1/inventory-imports', {
    headers,
    data: {
      importDate: today,
      paymentSource: 'CASH_DRAWER',
      supplierName: 'NCC Mì Cay Wave 12',
      items: [{ ingredientName: 'Mì tươi Hàn Quốc', unitName: 'Thùng', unitPrice: 180000, quantity: 2 }],
    },
  });

  await adminCtx.close();
  return {
    guestToken: freeTables[3]!.qrToken,
    paidOrderId: o1Id,
    productIdWithMods: modProd.id,
    adminAccessToken: auth.accessToken,
  };
}

test.describe('Wave 12 — Populated Tables 39 Viewports, Dark Touch POS, Open Dialogs Matrix & Rules 15–16', () => {
  test.skip(process.env.E2E_REAL_ISOLATED !== '1', 'Requires isolated real stack (E2E_REAL_ISOLATED=1)');
  let seeded: Awaited<ReturnType<typeof seedPopulatedOperationalState>> | null = null;

  test.beforeAll(async ({ browser }) => {
    seeded = await seedPopulatedOperationalState(browser);
  });

  test('12A: Populated Tables & Dashboard Charts (Rules 1–16 WCAG AA + Chart Labels) across 39 Viewports × Light/Dark', async ({
    page,
  }) => {
    test.setTimeout(240_000);

    await page.setViewportSize({ width: 1366, height: 768 });
    await uiLogin(page, 'superadmin');

    // First verify /dashboard explicitly in BOTH Light & Dark across key breakpoints with full 16 rules
    await navigateSpa(page, '/dashboard');
    const dashKeyVps = [
      FULL_RESPONSIVE_VIEWPORTS[0], // 320x568
      FULL_RESPONSIVE_VIEWPORTS[4], // 390x844
      FULL_RESPONSIVE_VIEWPORTS[18], // 768x1024
      FULL_RESPONSIVE_VIEWPORTS[24], // 1024x768
      FULL_RESPONSIVE_VIEWPORTS[31], // 1366x768
      FULL_RESPONSIVE_VIEWPORTS[38], // 3840x2160
    ];
    for (const theme of ['light', 'dark'] as const) {
      await setUiTheme(page, theme);
      for (const vp of dashKeyVps) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        const v = await auditPageLayout16(page, { checkTouchTargets: vp.isTouch });
        expect(v, `/dashboard (populated) @ ${vp.name} (${theme}): ${JSON.stringify(v)}`).toEqual([]);
      }
      await captureAndAudit(page, 'W12', `dashboard_populated_1366_${theme}`);
    }
    await setUiTheme(page, 'light');

    // Sweep ALL 39 viewports on populated heavy data tables
    const populatedRoutes = ['/invoices', '/cashflow', '/inventory', '/employees', '/master-data'];
    for (const route of populatedRoutes) {
      await navigateSpa(page, route);
      for (let i = 0; i < FULL_RESPONSIVE_VIEWPORTS.length; i += 1) {
        const vp = FULL_RESPONSIVE_VIEWPORTS[i]!;
        const theme = i % 2 === 0 ? 'light' : 'dark';
        await setUiTheme(page, theme);
        await page.setViewportSize({ width: vp.width, height: vp.height });
        const v = await auditPageLayout16(page, { checkTouchTargets: vp.isTouch });
        expect(v, `${route} (populated) @ ${vp.name} (${theme}): ${JSON.stringify(v)}`).toEqual([]);
      }
      await setUiTheme(page, 'dark');
      await page.setViewportSize({ width: 1024, height: 600 });
      await captureAndAudit(page, 'W12', `populated_${route.replace(/\W+/g, '_')}_1024_dark`);
      await setUiTheme(page, 'light');
    }
  });

  test('12B: All 13 Touch POS Routes × 8 Tablet/POS Viewports × Dark Mode & Light Sample (Populated Board + Rules 15–16)', async ({
    page,
  }) => {
    test.setTimeout(180_000);

    await page.setViewportSize({ width: 1366, height: 768 });
    await uiLogin(page, 'superadmin');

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
    const touchMatrix = [
      { name: '768x1024', width: 768, height: 1024, isTouch: true },
      { name: '820x1180', width: 820, height: 1180, isTouch: true },
      { name: '1024x600', width: 1024, height: 600, isTouch: true },
      { name: '1024x768', width: 1024, height: 768, isTouch: true },
      { name: '1280x800', width: 1280, height: 800, isTouch: true },
      { name: '1366x1024', width: 1366, height: 1024, isTouch: true },
      { name: '1480x920', width: 1480, height: 920, isTouch: true },
      { name: '1920x1080', width: 1920, height: 1080, isTouch: false },
    ];

    for (const route of touchRoutes) {
      await navigateSpa(page, route);
      // Full Dark Mode pass across all 8 tablet/POS viewports
      await setUiTheme(page, 'dark');
      for (const vp of touchMatrix) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        const v = await auditPageLayout16(page, { checkTouchTargets: vp.isTouch });
        expect(v, `${route} @ ${vp.name} (dark): ${JSON.stringify(v)}`).toEqual([]);
      }
      if (route === '/pos/touch' || route === '/pos/touch/invoices') {
        await page.setViewportSize({ width: 1024, height: 600 });
        await captureAndAudit(page, 'W12', `touch_${route.replace(/\W+/g, '_')}_dark`);
      }
      // Verify Light Mode contrast on key tablet sizes too
      await setUiTheme(page, 'light');
      for (const vp of [touchMatrix[0]!, touchMatrix[2]!, touchMatrix[5]!]) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        const v = await auditPageLayout16(page, { checkTouchTargets: vp.isTouch });
        expect(v, `${route} @ ${vp.name} (light): ${JSON.stringify(v)}`).toEqual([]);
      }
    }
  });

  test('12C: Open Dialogs/Drawers/Sheets Matrix in Dark Mode & 150% Scale across 320px / 768px / 1366px', async ({
    browser,
    page,
  }) => {
    test.setTimeout(180_000);
    const { guestToken, productIdWithMods, adminAccessToken } = seeded!;

    const adminCtx = await browser.newContext();
    const adminHeaders = { Authorization: `Bearer ${adminAccessToken}` };

    const checkDialogAcrossViewports = async (
      label: string,
      testVps: Array<{ width: number; height: number; isTouch: boolean }> = [
        { width: 320, height: 568, isTouch: true },
        { width: 768, height: 1024, isTouch: true },
        { width: 1366, height: 768, isTouch: false },
      ],
    ) => {
      for (const vp of testVps) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        const v = await auditPageLayout16(page, { checkTouchTargets: vp.isTouch });
        expect(v, `Dialog ${label} @ ${vp.width}x${vp.height}: ${JSON.stringify(v)}`).toEqual([]);
      }
      await page.setViewportSize({ width: 1366, height: 768 });
      await captureAndAudit(page, 'W12', `dialog_${label}_dark`);
    };

    await page.setViewportSize({ width: 1366, height: 768 });
    await uiLogin(page, 'superadmin');
    await setUiTheme(page, 'dark');

    // 1. MobileAlertsPopover across 320 / 768 / 1366 Dark Mode (re-anchor at each viewport)
    for (const vp of [
      { width: 320, height: 568, isTouch: true },
      { width: 768, height: 1024, isTouch: true },
      { width: 1366, height: 768, isTouch: false },
    ]) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.getByTestId('mobile-alerts-menu-trigger').click();
      const popover = page.getByTestId('mobile-alerts-popover');
      await expect(popover).toBeVisible();
      await popover.evaluate((element) => Promise.allSettled(element.getAnimations({ subtree: true })
        .filter((animation) => Number.isFinite(animation.effect?.getComputedTiming().endTime))
        .map((animation) => animation.finished)));
      const v = await auditPageLayout16(page, { checkTouchTargets: vp.isTouch });
      expect(v, `Dialog mobile_alerts_popover @ ${vp.width}x${vp.height}: ${JSON.stringify(v)}`).toEqual([]);
      if (vp.width === 1366) {
        await captureAndAudit(page, 'W12', 'dialog_mobile_alerts_popover_dark');
      }
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('mobile-alerts-popover')).toBeHidden();
    }

    // 2. /rbac -> CreateUserDialog, PermissionsDrawer, AccountDetailsDrawer
    await navigateSpa(page, '/rbac');
    await page.getByTestId('create-user-btn').click();
    await expect(page.getByTestId('create-user-drawer')).toBeVisible();
    await checkDialogAcrossViewports('create_user');
    await page.keyboard.press('Escape');

    const firstPermBtn = page.locator('[data-testid^="open-permissions-btn-"]').first();
    if (await firstPermBtn.isVisible().catch(() => false)) {
      await firstPermBtn.click();
      await expect(page.getByTestId('permissions-drawer')).toBeVisible();
      await checkDialogAcrossViewports('permissions_drawer');
      await page.keyboard.press('Escape');
    }

    const firstAccBtn = page.locator('[data-testid^="open-account-details-btn-"]').first();
    if (await firstAccBtn.isVisible().catch(() => false)) {
      await firstAccBtn.click();
      await expect(page.getByTestId('account-details-drawer')).toBeVisible();
      await checkDialogAcrossViewports('account_details_drawer');
      await page.keyboard.press('Escape');
    }

    // 3. /menu -> ProductFormDrawer, CategoryManageDialog, StationManageDialog
    await navigateSpa(page, '/menu');
    await page.getByTestId('create-product-btn').click();
    await expect(page.getByTestId('product-form-drawer')).toBeVisible();
    await checkDialogAcrossViewports('product_form_drawer');
    await page.keyboard.press('Escape');

    await page.getByTestId('open-category-manager-btn').click();
    await expect(page.getByTestId('category-manage-dialog')).toBeVisible();
    await checkDialogAcrossViewports('category_manage');
    await page.keyboard.press('Escape');

    await page.getByTestId('open-station-manager-btn').click();
    await expect(page.getByTestId('station-manage-dialog')).toBeVisible();
    await checkDialogAcrossViewports('station_manage');
    await page.keyboard.press('Escape');

    // 4. /discounts -> DiscountFormDrawer; /payment-qr -> PaymentQrFormDrawer
    await navigateSpa(page, '/discounts');
    await page.getByTestId('create-discount-btn').click();
    await expect(page.getByTestId('discount-form-drawer')).toBeVisible();
    await checkDialogAcrossViewports('discount_form_drawer');
    await page.keyboard.press('Escape');

    await navigateSpa(page, '/payment-qr');
    await page.getByTestId('btn-create-payment-qr').click();
    await expect(page.getByTestId('payment-qr-form-drawer')).toBeVisible();
    await checkDialogAcrossViewports('payment_qr_form_drawer');
    await page.keyboard.press('Escape');

    // 5. /pos -> ProductOptionsDialog, TableManageDialog, QrCardQuickDialog, QrSecurityConfigDialog
    await navigateSpa(page, '/pos');
    await page.getByTestId('table-card-1').click();
    if (await page.getByTestId('pos-tab-menu').isVisible().catch(() => false)) {
      await page.getByTestId('pos-tab-menu').click();
    }
    await page.getByTestId(`pos-menu-product-${productIdWithMods}`).click();
    await expect(page.getByTestId('pos-modifier-modal')).toBeVisible();
    await checkDialogAcrossViewports('product_options_dialog');
    await page.keyboard.press('Escape');

    if (await page.getByTestId('pos-tab-tables').isVisible().catch(() => false)) {
      await page.getByTestId('pos-tab-tables').click();
    }
    await page.getByTestId('open-table-manager-btn').click();
    await expect(page.getByTestId('table-manage-dialog')).toBeVisible();
    await checkDialogAcrossViewports('table_manage_dialog');

    await page.getByTestId('open-qr-template-customizer-btn').click();
    await expect(page.getByTestId('qr-card-quick-dialog')).toBeVisible();
    await checkDialogAcrossViewports('qr_card_quick_dialog');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');

    await page.getByTestId('open-qr-security-btn').click();
    await expect(page.getByTestId('qr-security-config-dialog')).toBeVisible();
    await checkDialogAcrossViewports('qr_security_config_dialog');
    await page.keyboard.press('Escape');

    // 6. /invoices -> InvoiceDetailModal; /inventory -> InventoryImportDrawer; /cashflow -> DefaultBudgetDialog; /settings -> ErrorGalleryDialog
    await navigateSpa(page, '/invoices');
    await page.locator('[data-testid^="view-invoice-btn-"]').first().click();
    await expect(page.getByTestId('invoice-detail-modal')).toBeVisible();
    await checkDialogAcrossViewports('invoice_detail_modal');
    await page.keyboard.press('Escape');

    await navigateSpa(page, '/inventory');
    await page.getByTestId('open-import-drawer-btn').click();
    await expect(page.getByTestId('inventory-import-drawer')).toBeVisible();
    await checkDialogAcrossViewports('inventory_import_drawer');
    await page.keyboard.press('Escape');

    await navigateSpa(page, '/cashflow');
    await page.getByTestId('open-default-budget-btn').click();
    await expect(page.getByTestId('default-budget-dialog')).toBeVisible();
    await checkDialogAcrossViewports('default_budget_dialog');
    await page.keyboard.press('Escape');

    await navigateSpa(page, '/settings');
    await page.getByRole('tab', { name: 'Thông báo' }).click();
    await page.getByTestId('open-error-gallery-btn').click();
    await expect(page.getByTestId('error-gallery-dialog')).toBeVisible();
    await checkDialogAcrossViewports('error_gallery_dialog');
    await page.keyboard.press('Escape');

    // 7. Apply Display Scale 150% and verify critical POS dialogs & Guest QR ModifierSelectorSheet at 320px/390px Dark
    const curSettings = (await (await adminCtx.request.get('/api/v1/settings', { headers: adminHeaders })).json()) as {
      updatedAt: string | null;
    };
    await adminCtx.request.put('/api/v1/settings', {
      headers: adminHeaders,
      data: {
        ...DEFAULT_STORE_SETTINGS,
        displayScale: { globalPercent: 150, perPath: {}, qrOrderPercent: 150 },
        expectedUpdatedAt: curSettings.updatedAt,
      },
    });

    try {
      await navigateSpa(page, '/pos');
      await expect
        .poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--page-zoom').trim()))
        .toBe('1.5');
      await page.setViewportSize({ width: 1366, height: 768 });
      await page.getByTestId('open-qr-security-btn').click();
      await expect(page.getByTestId('qr-security-config-dialog')).toBeVisible();
      const scale150Audit = await auditPageLayout16(page, { checkTouchTargets: false });
      expect(scale150Audit, `QrSecurity @ 150% Dark: ${JSON.stringify(scale150Audit)}`).toEqual([]);
      await page.keyboard.press('Escape');

      // Guest QR at 320x568 Light (default) & Dark + 150% Zoom
      const guestCtx = await browser.newContext({ viewport: { width: 320, height: 568 } });
      const guestPage = await guestCtx.newPage();
      await guestPage.goto(`/q/${guestToken}`);
      await expect(guestPage.getByTestId('qr-product-grid')).toBeVisible();
      await guestPage.getByTestId(`qr-product-card-${productIdWithMods}`).click();
      const modifierSheet = guestPage.getByTestId('modifier-selector-sheet');
      await expect(modifierSheet).toBeVisible();
      await expect.poll(() => guestPage.evaluate(() =>
        Number(document.documentElement.style.getPropertyValue('--page-zoom')),
      )).toBe(1.5);
      await modifierSheet.evaluate((element) => Promise.allSettled(element.getAnimations({ subtree: true })
        .filter((animation) => Number.isFinite(animation.effect?.getComputedTiming().endTime))
        .map((animation) => animation.finished)));
      const sheetLightAudit = await auditPageLayout16(guestPage, { checkTouchTargets: true });
      expect(sheetLightAudit, `ModifierSelectorSheet @ 320px 150% Light: ${JSON.stringify(sheetLightAudit)}`).toEqual([]);
      await setUiTheme(guestPage, 'dark');
      const sheetDarkAudit = await auditPageLayout16(guestPage, { checkTouchTargets: true });
      expect(sheetDarkAudit, `ModifierSelectorSheet @ 320px 150% Dark: ${JSON.stringify(sheetDarkAudit)}`).toEqual([]);
      await guestCtx.close();
    } finally {
      // Always restore 100% Display Scale & Light theme
      const endSettings = (await (await adminCtx.request.get('/api/v1/settings', { headers: adminHeaders })).json()) as {
        updatedAt: string | null;
      };
      await adminCtx.request.put('/api/v1/settings', {
        headers: adminHeaders,
        data: {
          ...DEFAULT_STORE_SETTINGS,
          displayScale: { globalPercent: 100, perPath: {}, qrOrderPercent: 100 },
          expectedUpdatedAt: endSettings.updatedAt,
        },
      });
      await setUiTheme(page, 'light');
      await adminCtx.close();
    }
  });
});
