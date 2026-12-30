import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { apiLoginContext, DEFAULT_DEMO_PASSWORD, ensureModuleScreenshotDir, uiLogin } from '../utils/real-stack-helpers';

async function navigateSpa(page: Page, targetPath: string): Promise<void> {
  await page.evaluate((p) => {
    window.history.pushState({}, '', p);
    window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
  }, targetPath);
  await page.waitForFunction((p) => window.location.pathname === p, targetPath, { timeout: 10_000 });
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.waitForTimeout(200);
}

interface ParsedXlsxSummary {
  sheetName: string;
  headers: string[];
  dataRowCount: number;
  rows: string[][];
}

function inspectXlsxFile(filePath: string): ParsedXlsxSummary {
  const pyScript = `
import json, sys, zipfile, xml.etree.ElementTree as ET
path = sys.argv[1]
with zipfile.ZipFile(path, 'r') as zf:
    bad = zf.testzip()
    if bad is not None:
        raise RuntimeError(f"Corrupt zip entry: {bad}")
    names = set(zf.namelist())
    for req in ('[Content_Types].xml', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml'):
        if req not in names:
            raise RuntimeError(f"Missing {req} in {sorted(names)}")
    wb = ET.fromstring(zf.read('xl/workbook.xml'))
    ns = {'s': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
    sheet_el = wb.find('.//s:sheet', ns)
    sheet_name = sheet_el.attrib.get('name', '') if sheet_el is not None else ''
    shared = []
    if 'xl/sharedStrings.xml' in names:
        sst = ET.fromstring(zf.read('xl/sharedStrings.xml'))
        for si in sst.findall('.//s:si', ns):
            shared.append(''.join(t.text or '' for t in si.findall('.//s:t', ns)))
    ws = ET.fromstring(zf.read('xl/worksheets/sheet1.xml'))
    rows = []
    for r in ws.findall('.//s:sheetData/s:row', ns):
        vals = []
        for c in r.findall('s:c', ns):
            ctype = c.attrib.get('t', '')
            if ctype == 'inlineStr':
                t_el = c.find('.//s:is/s:t', ns)
                vals.append(t_el.text if t_el is not None and t_el.text else '')
            elif ctype == 's':
                v_el = c.find('s:v', ns)
                idx = int(v_el.text) if v_el is not None and v_el.text else 0
                vals.append(shared[idx] if 0 <= idx < len(shared) else '')
            else:
                v_el = c.find('s:v', ns)
                vals.append(v_el.text if v_el is not None and v_el.text else '')
        rows.append(vals)
print(json.dumps({
    'sheetName': sheet_name,
    'headers': rows[0] if rows else [],
    'dataRowCount': max(0, len(rows) - 1),
    'rows': rows[1:6],
}, ensure_ascii=False))
`;
  const stdout = execFileSync('python3', ['-c', pyScript, filePath], { encoding: 'utf8' });
  return JSON.parse(stdout) as ParsedXlsxSummary;
}

async function waitForPrintSlipReady(page: Page, slipLabel: string): Promise<void> {
  await page.emulateMedia({ media: 'print' });
  await page.setViewportSize({ width: 302, height: 800 });
  await expect(page.locator('#thermal-print-container')).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('#thermal-print-container .ticket-page').first()).toBeVisible({ timeout: 10_000 });
  // Wait for any embedded QR/Logo img inside print container to finish decoding
  await page.evaluate(async () => {
    const imgs = Array.from(document.querySelectorAll<HTMLImageElement>('#thermal-print-container img'));
    await Promise.all(
      imgs.map(
        (img) =>
          img.complete ||
          new Promise<void>((res) => {
            img.addEventListener('load', () => res(), { once: true });
            img.addEventListener('error', () => res(), { once: true });
          }),
      ),
    );
  });

    const bodyVis = await page.evaluate(() => {
      const container = document.getElementById('thermal-print-container')!;
      const appMain = document.querySelector('main');
      const appStyle = appMain ? window.getComputedStyle(appMain) : null;
      const appHidden = appStyle ? appStyle.display === 'none' || appStyle.visibility === 'hidden' : true;
      const containerStyle = window.getComputedStyle(container);
      const imgs = Array.from(container.querySelectorAll<HTMLImageElement>('img')).map((i) => ({
        src: i.src.slice(0, 48),
        complete: i.complete,
        naturalWidth: i.naturalWidth,
        rectWidth: i.getBoundingClientRect().width,
      }));
      const textLen = (container.innerText ?? '').trim().length;
      return {
        containerVisible: containerStyle.visibility === 'visible' && containerStyle.display !== 'none',
        appHiddenOutside: appHidden,
        containerWidth: container.getBoundingClientRect().width,
        containerScrollWidth: container.scrollWidth,
        ticketPages: container.querySelectorAll('.ticket-page').length,
        imgs,
        textLen,
      };
    });
    const metrics = bodyVis;

  expect(metrics.containerVisible, `${slipLabel}: #thermal-print-container visible`).toBe(true);
  expect(metrics.appHiddenOutside, `${slipLabel}: non-print app chrome hidden under @media print`).toBe(true);
  expect(metrics.ticketPages, `${slipLabel}: has .ticket-page`).toBeGreaterThanOrEqual(1);
  expect(metrics.textLen, `${slipLabel}: has printable text`).toBeGreaterThan(20);
  expect(
    metrics.containerScrollWidth,
    `${slipLabel}: thermal width overflow (${metrics.containerScrollWidth} vs ${metrics.containerWidth})`,
  ).toBeLessThanOrEqual(metrics.containerWidth + 6);
  for (const img of metrics.imgs) {
    expect(img.complete && img.naturalWidth > 0, `${slipLabel}: broken print image ${img.src}`).toBe(true);
  }

  const outDir = ensureModuleScreenshotDir('W15_PRINT');
  await page.screenshot({ path: `${outDir}/print_${slipLabel}.png`, fullPage: false });

  await page.emulateMedia({ media: 'screen' });
  await page.setViewportSize({ width: 1366, height: 768 });
}

test.describe('Wave 15B — Resilience, @media print 6 Slips, Real .xlsx Parse, Keyboard A11y & Rate Limit 429', () => {
  test.skip(process.env.E2E_REAL_ISOLATED !== '1', 'Requires isolated real stack (E2E_REAL_ISOLATED=1)');
  test('15B-1: Network Offline Banner, Socket Reconnect Catch-Up & Double-Submit Guard', async ({
    browser,
    context,
    page,
  }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1366, height: 768 });

    const adminCtx: BrowserContext = await browser.newContext();
    const auth = await apiLoginContext(adminCtx, 'admin');
    const headers = { Authorization: `Bearer ${auth.accessToken}` };
    const grid = (await (await adminCtx.request.get('/api/v1/pos/tables', { headers })).json()) as {
      tables: Array<{ id: number; name: string; qrToken: string; status: string }>;
    };
    const freeTables = grid.tables.filter((t) => t.status === 'AVAILABLE');
    const productsRaw = (await (await adminCtx.request.get('/api/v1/menu/products', { headers })).json()) as
      | Array<{ id: number; name: string; modifierGroups: Array<{ isRequired?: boolean; modifiers: Array<{ id: number }> }> }>
      | { items?: Array<{ id: number; name: string; modifierGroups: Array<{ isRequired?: boolean; modifiers: Array<{ id: number }> }> }> };
    const products = Array.isArray(productsRaw) ? productsRaw : (productsRaw.items ?? []);
    const simpleProd = products.find((p) => !p.modifierGroups.some((g) => g.isRequired)) ?? products[0]!;
    const reqMods = simpleProd.modifierGroups.filter((g) => g.isRequired && g.modifiers.length > 0).map((g) => g.modifiers[0]!.id);

    await uiLogin(page, 'superadmin');
    await navigateSpa(page, '/pos');
    await expect(page.getByTestId('table-card-1')).toBeVisible();
    await expect(page.getByTestId('network-offline-banner')).toHaveCount(0);

    // 1. Go offline -> verify banner visible
    await context.setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));
    await expect(page.getByTestId('network-offline-banner')).toBeVisible({ timeout: 5_000 });

    // Guest submits QR order while staff terminal is offline
    const qrTable = freeTables[1]!;
    const qrOrderRes = await adminCtx.request.post('/api/v1/public/orders/qr', {
      data: { qrToken: qrTable.qrToken, items: [{ productId: simpleProd.id, quantity: 1, modifiers: reqMods }] },
    });
    expect(qrOrderRes.status()).toBe(201);
    const createdQr = (await qrOrderRes.json()) as { orderId: number };

    // 2. Restore online -> banner clears + POS table grid auto-syncs the missed QR order
    await context.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect(page.getByTestId('network-offline-banner')).toHaveCount(0, { timeout: 10_000 });
    await page.getByTestId(`table-card-${qrTable.id}`).click();
    await expect(page.getByTestId('approve-qr-order-btn')).toBeVisible({ timeout: 10_000 });

    // Clean up QR order via void
    await adminCtx.request.post(`/api/v1/pos/orders/${createdQr.orderId}/cancel`, {
      headers,
      data: { voidReason: 'Cleanup offline catch-up test' },
    });

    // 3. Double-submit / rapid double-click guard on Split Kitchen & Checkout
    const posTable = freeTables[2]!;
    await page.getByTestId(`table-card-${posTable.id}`).click();
    await page.getByTestId('pos-tab-menu').click();
    await page.getByTestId(`pos-menu-product-${simpleProd.id}`).click();
    if (await page.getByTestId('pos-modifier-modal').isVisible({ timeout: 600 }).catch(() => false)) {
      await page.getByTestId('pos-confirm-modifier-btn').click();
    }
    await page.getByTestId('pos-submit-new-order-btn').click();
    await expect(page.getByTestId('btn-split-kitchen')).toBeVisible({ timeout: 10_000 });

    let splitServerErrors = 0;
    const onRes = (r: { url: () => string; status: () => number }) => {
      if (r.url().includes('/split-kitchen') || r.url().includes('/checkout')) {
        if (r.status() >= 500) splitServerErrors += 1;
      }
    };
    page.on('response', onRes);

    await page.getByTestId('btn-split-kitchen').dblclick();
    await expect(page.getByTestId('btn-checkout')).toBeVisible({ timeout: 10_000 });
    await page.getByTestId('btn-checkout').click();
    if (await page.getByTestId('checkout-option-all').isVisible({ timeout: 800 }).catch(() => false)) {
      await page.getByTestId('checkout-option-all').click();
    }
    await expect(page.getByTestId('checkout-confirm-dialog')).toBeVisible();
    await page.getByTestId('checkout-confirm-noprint-btn').dblclick();
    await expect(page.getByTestId('checkout-confirm-dialog')).toBeHidden({ timeout: 10_000 });
    expect(splitServerErrors).toBe(0);
    page.off('response', onRes);
    await adminCtx.close();
  });

  test('15B-2: @media print Visual & Structural Verification for all 6 Thermal 80mm Slips', async ({
    browser,
    page,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1366, height: 768 });

    const adminCtx = await browser.newContext();
    const auth = await apiLoginContext(adminCtx, 'admin');
    const headers = { Authorization: `Bearer ${auth.accessToken}` };
    const grid = (await (await adminCtx.request.get('/api/v1/pos/tables', { headers })).json()) as {
      tables: Array<{ id: number; name: string; status: string }>;
    };
    const free = grid.tables.filter((t) => t.status === 'AVAILABLE');
    const tA = free[0]!;
    const tB = free[1]!;

    const productsRaw = (await (await adminCtx.request.get('/api/v1/menu/products', { headers })).json()) as
      | Array<{ id: number; modifierGroups: Array<{ isRequired?: boolean }> }>
      | { items?: Array<{ id: number; modifierGroups: Array<{ isRequired?: boolean }> }> };
    const products = Array.isArray(productsRaw) ? productsRaw : (productsRaw.items ?? []);
    const simpleProds = products.filter((p) => !p.modifierGroups.some((g) => g.isRequired));
    const p1 = simpleProds[0] ?? products[0]!;
    const p2 = simpleProds[1] ?? p1;

    await uiLogin(page, 'superadmin');
    await navigateSpa(page, '/pos');
    await page.evaluate(() => {
      localStorage.removeItem('fnb-thermal-printer-device-config');
    });

    // Create order on tA with 2 items -> split kitchen -> inspect Slip 1 (KITCHEN_SPLIT)
    await page.getByTestId(`table-card-${tA.id}`).click();
    await page.getByTestId('pos-tab-menu').click();
    await page.getByTestId(`pos-menu-product-${p1.id}`).click();
    if (await page.getByTestId('pos-modifier-modal').isVisible({ timeout: 500 }).catch(() => false)) {
      await page.getByTestId('pos-confirm-modifier-btn').click();
    }
    await page.getByTestId(`pos-menu-product-${p2.id}`).click();
    if (await page.getByTestId('pos-modifier-modal').isVisible({ timeout: 500 }).catch(() => false)) {
      await page.getByTestId('pos-confirm-modifier-btn').click();
    }
    await page.getByTestId('pos-submit-new-order-btn').click();
    await expect(page.getByTestId('btn-split-kitchen')).toBeEnabled();

    await page.getByTestId('btn-split-kitchen').click();
    await page.waitForTimeout(300);
    await waitForPrintSlipReady(page, '1_kitchen_split');

    // Slip 2: TABLE_TRANSFER_NOTICE (MOVE tA -> tB)
    await page.getByTestId('btn-table-action').click();
    await expect(page.getByTestId('table-action-dialog')).toBeVisible();
    await page.getByTestId('table-action-type-MOVE').click();
    await page.getByTestId(`target-table-${tB.id}`).click();
    await page.getByTestId('table-action-reason-input').fill('Chuyển bàn test in nhiệt');
    await page.getByTestId('confirm-table-action-btn').click();
    await expect(page.getByTestId('table-action-dialog')).toBeHidden();
    await page.waitForTimeout(300);
    await waitForPrintSlipReady(page, '2_table_transfer_notice');

    // Slip 3: KITCHEN_CANCEL_ITEM
    const cancelItemBtn = page.locator('[data-testid^="cancel-printed-item-"]').first();
    await expect(cancelItemBtn).toBeVisible();
    const cancelItemP = page.waitForResponse(
      (r) => r.url().includes('/api/v1/pos/orders/') && r.url().endsWith('/items') && r.request().method() === 'PATCH',
    );
    await cancelItemBtn.click();
    expect((await cancelItemP).status()).toBeLessThan(300);
    await page.waitForTimeout(300);
    await waitForPrintSlipReady(page, '3_kitchen_cancel_item');

    // Slip 4: PROVISIONAL_VIETQR
    await page.getByTestId('btn-provisional-bill').click();
    await page.getByTestId('provisional-option-all').click();
    await page.waitForTimeout(500);
    await waitForPrintSlipReady(page, '4_provisional_vietqr');

    // Slip 5: OFFICIAL_RECEIPT (after cancelling 1 of 2 items, only 1 active unit remains so Checkout opens directly)
    await page.getByTestId('btn-checkout').click();
    if (await page.getByTestId('checkout-option-all').isVisible({ timeout: 800 }).catch(() => false)) {
      await page.getByTestId('checkout-option-all').click();
    }
    await expect(page.getByTestId('checkout-confirm-dialog')).toBeVisible();
    await page.getByTestId('checkout-confirm-print-btn').click();
    await expect(page.getByTestId('checkout-confirm-dialog')).toBeHidden();
    await page.waitForTimeout(300);
    await waitForPrintSlipReady(page, '5_official_receipt');

    // Slip 6: TABLE_QR
    await page.getByTestId('pos-tab-tables').click();
    await page.getByTestId('open-table-manager-btn').click();
    await expect(page.getByTestId('table-manage-dialog')).toBeVisible();
    await page.getByTestId(`print-pos-table-qr-btn-${tB.id}`).click();
    await expect(page.getByTestId('table-print-qr-dialog')).toBeVisible();
    await page.getByTestId('trigger-print-table-qr-btn').click();
    await page.waitForTimeout(400);
    await waitForPrintSlipReady(page, '6_table_qr');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await adminCtx.close();
  });

  test('15B-3: Parse & Validate Binary OOXML (.xlsx) Integrity across 7 Export Modules', async ({
    browser,
    page,
  }, testInfo) => {
    test.setTimeout(120_000);
    const seedContext = await browser.newContext();
    try {
      const { accessToken } = await apiLoginContext(seedContext, 'admin');
      const headers = { Authorization: `Bearer ${accessToken}` };
      const products = await seedContext.request.get('/api/v1/menu/products', { headers });
      expect(products.ok()).toBe(true);
      type ExportProduct = {
        id: number;
        modifierGroups?: Array<{ isRequired: boolean }>;
        isAvailable?: boolean;
      };
      const menuResult = (await products.json()) as ExportProduct[] | { items: ExportProduct[] };
      const menu = Array.isArray(menuResult) ? menuResult : menuResult.items;
      const product = menu.find((item) => item.isAvailable !== false && !item.modifierGroups?.some((group) => group.isRequired));
      expect(product).toBeDefined();
      const created = await seedContext.request.post('/api/v1/pos/orders', {
        headers,
        data: { orderType: 'TAKEAWAY', items: [{ productId: product!.id, quantity: 1 }] },
      });
      expect(created.ok()).toBe(true);
      const order = await created.json() as { orderId: number; totalAmount: number };
      const kitchen = await seedContext.request.post(`/api/v1/pos/orders/${order.orderId}/split-kitchen`, { headers });
      expect(kitchen.ok()).toBe(true);
      const checkout = await seedContext.request.post(`/api/v1/pos/orders/${order.orderId}/checkout`, {
        headers,
        data: {
          paymentMethod: 'CASH',
          totalAmount: order.totalAmount,
          cashAmount: order.totalAmount,
          transferAmount: 0,
          printReceipt: false,
        },
      });
      expect(checkout.ok()).toBe(true);
      const receipt = await seedContext.request.post('/api/v1/inventory-imports', {
        headers,
        data: {
          importDate: new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }),
          paymentSource: 'EXTERNAL',
          supplierName: 'Nhà cung cấp thử Excel',
          items: [{ ingredientName: 'Nguyên liệu thử Excel', unitName: 'Gói', unitPrice: 20000, quantity: 2 }],
        },
      });
      expect(receipt.ok()).toBe(true);
    } finally {
      await seedContext.close();
    }

    await page.setViewportSize({ width: 1366, height: 768 });
    await uiLogin(page, 'superadmin');

    const saveAndInspect = async (label: string, triggerDownload: () => Promise<void>, minRows = 0) => {
      const [dl] = await Promise.all([page.waitForEvent('download'), triggerDownload()]);
      expect(dl.suggestedFilename()).toMatch(/\.xlsx$/i);
      const outPath = testInfo.outputPath(`${label}-${dl.suggestedFilename()}`);
      await dl.saveAs(outPath);
      expect(fs.statSync(outPath).size).toBeGreaterThan(500);
      const summary = inspectXlsxFile(outPath);
      expect(summary.headers.length, `${label} headers`).toBeGreaterThanOrEqual(2);
      expect(summary.dataRowCount, `${label} rows`).toBeGreaterThanOrEqual(minRows);
    };

    await navigateSpa(page, '/invoices');
    await saveAndInspect('invoices', () => page.getByTestId('export-invoices-excel-btn').click(), 1);

    await navigateSpa(page, '/inventory');
    await saveAndInspect('inventory', () => page.getByTestId('export-inventory-excel-btn').click(), 1);

    await navigateSpa(page, '/cashflow');
    await saveAndInspect('cashflow', () => page.getByTestId('export-cashflow-excel-btn').click(), 0);

    await navigateSpa(page, '/employees');
    await saveAndInspect('employees', () => page.getByTestId('export-employees-excel-btn').click(), 1);

    await navigateSpa(page, '/schedules');
    await saveAndInspect('schedules', () => page.getByTestId('export-schedules-excel-btn').click(), 1);

    await navigateSpa(page, '/payroll');
    await saveAndInspect('payroll', () => page.getByTestId('export-payroll-excel-btn').click(), 0);

    await navigateSpa(page, '/dashboard');
    await expect(page.getByTestId('dashboard-export-btn')).toBeEnabled();
    await saveAndInspect('dashboard_overview', () => page.getByTestId('dashboard-export-btn').click(), 1);

    const itemsExportBtn = page.getByTestId('daily-item-sales-export-btn');
    if (await itemsExportBtn.isEnabled().catch(() => false)) {
      await saveAndInspect('dashboard_daily_items', () => itemsExportBtn.click(), 1);
    }
  });

  test('15B-4: Keyboard-Only Accessibility (Login via Tab/Enter + Focus Trap inside Dialogs)', async ({ page }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: 1366, height: 768 });

    // 1. Login purely via keyboard focus & Enter (superadmin for full RBAC focus-trap test)
    await page.goto('/login');
    await expect(page.locator('#login-username')).toBeVisible();
    await page.locator('#login-username').focus();
    await page.keyboard.type('superadmin');
    await page.keyboard.press('Tab');
    await expect(page.locator('#login-password')).toBeFocused();
    await page.keyboard.type(DEFAULT_DEMO_PASSWORD);
    await page.keyboard.press('Enter');
    const forceBtn = page.getByTestId('confirm-force-login-btn');
    if (await forceBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
      await forceBtn.focus();
      await page.keyboard.press('Enter');
    }
    await page.waitForURL((u) => u.pathname !== '/login', { timeout: 15_000 });

    // 2. Focus trap verification inside CreateUserDialog (/rbac)
    await navigateSpa(page, '/rbac');
    await page.getByTestId('create-user-btn').click();
    await expect(page.getByTestId('create-user-drawer')).toBeVisible();

    for (let step = 0; step < 12; step++) {
      await page.keyboard.press('Tab');
      const inside = await page.evaluate(() => {
        const dlg = document.querySelector('[data-testid="create-user-drawer"]');
        return Boolean(dlg && dlg.contains(document.activeElement));
      });
      expect(inside, `Tab step ${step} escaped dialog focus trap`).toBe(true);
    }

    await page.keyboard.press('Escape');
    await expect(page.getByTestId('create-user-drawer')).toBeHidden();
  });

  test('15B-5: Real Rate-Limit 429 Enforcement (Auth Brute-Force & Public QR Order Spam)', async ({ browser }) => {
    test.setTimeout(60_000);

    // 1. Auth Login brute force on isolated username (limit 8 per 5m per (IP+user))
    const bruteCtx = await browser.newContext();
    let hitLogin429 = false;
    for (let i = 0; i < 10; i++) {
      const r = await bruteCtx.request.post('/api/v1/auth/login', {
        data: { username: 'rate_limit_probe_user', password: 'WrongPassword@123!' },
      });
      if (r.status() === 429) {
        hitLogin429 = true;
        expect(r.headers()['x-ratelimit-remaining']).toBe('0');
        break;
      }
      expect([401, 429]).toContain(r.status());
    }
    expect(hitLogin429).toBe(true);

    // Admin login on separate account bucket remains unaffected
    const adminAuth = await apiLoginContext(bruteCtx, 'admin');
    expect(adminAuth.accessToken.length).toBeGreaterThan(20);
    const headers = { Authorization: `Bearer ${adminAuth.accessToken}` };

    // 2. Public QR spam on one table (limit 6 per 60s) returns 429 on 7th, while another table succeeds
    const grid = (await (await bruteCtx.request.get('/api/v1/pos/tables', { headers })).json()) as {
      tables: Array<{ id: number; qrToken: string; status: string }>;
    };
    const free = grid.tables.filter((t) => t.status === 'AVAILABLE');
    const spamTable = free[0]!;
    const cleanTable = free[1]!;

    const prodsRaw = (await (await bruteCtx.request.get('/api/v1/menu/products', { headers })).json()) as
      | Array<{ id: number; modifierGroups: Array<{ isRequired?: boolean; modifiers: Array<{ id: number }> }> }>
      | { items?: Array<{ id: number; modifierGroups: Array<{ isRequired?: boolean; modifiers: Array<{ id: number }> }> }> };
    const prods = Array.isArray(prodsRaw) ? prodsRaw : (prodsRaw.items ?? []);
    const simpleProd = prods.find((p) => !p.modifierGroups.some((g) => g.isRequired)) ?? prods[0]!;
    const mods = simpleProd.modifierGroups.filter((g) => g.isRequired && g.modifiers.length > 0).map((g) => g.modifiers[0]!.id);

    const createdIds: number[] = [];
    let hitQr429 = false;
    for (let i = 0; i < 8; i++) {
      const qrRes = await bruteCtx.request.post('/api/v1/public/orders/qr', {
        data: { qrToken: spamTable.qrToken, items: [{ productId: simpleProd.id, quantity: 1, modifiers: mods }] },
      });
      if (qrRes.status() === 429) {
        hitQr429 = true;
        break;
      }
      if (qrRes.status() === 201) {
        const body = (await qrRes.json()) as { orderId: number };
        createdIds.push(body.orderId);
      }
    }
    expect(hitQr429).toBe(true);

    // Other table stays unblocked
    const otherRes = await bruteCtx.request.post('/api/v1/public/orders/qr', {
      data: { qrToken: cleanTable.qrToken, items: [{ productId: simpleProd.id, quantity: 1, modifiers: mods }] },
    });
    expect(otherRes.status()).toBe(201);
    const otherBody = (await otherRes.json()) as { orderId: number };
    createdIds.push(otherBody.orderId);

    for (const id of createdIds) {
      await bruteCtx.request.post(`/api/v1/pos/orders/${id}/cancel`, {
        headers,
        data: { voidReason: 'Cleanup rate limit test' },
      });
    }
    await bruteCtx.close();
  });
});
