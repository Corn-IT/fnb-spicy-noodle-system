import fs from 'node:fs';
import zlib from 'node:zlib';
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import {
  apiLoginContext,
  captureAndAudit,
  emulateSystemUiTheme,
  followSystemUiTheme,
  uiLogin,
} from '../utils/real-stack-helpers';
import { auditPageLayout16 } from '../utils/layout-assertions';

async function navigateSpa(page: Page, targetPath: string): Promise<void> {
  await page.evaluate((p) => {
    window.history.pushState({}, '', p);
    window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
  }, targetPath);
  await page.waitForFunction((p) => window.location.pathname === p, targetPath, { timeout: 10_000 });
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.waitForTimeout(200);
}

function makeSolidPngBuffer(width = 128, height = 128): Buffer {
  // Minimal valid RGBA PNG via raw zlib/CRC in pure Node
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const crcTable = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[i] = c >>> 0;
  }
  const crc32 = (buf: Buffer) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const typeBuf = Buffer.from(type, 'ascii');
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(data.length, 0);
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
  };

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc((1 + width * 4) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (1 + width * 4);
    raw[rowStart] = 0;
    for (let x = 0; x < width; x++) {
      const px = rowStart + 1 + x * 4;
      raw[px] = 225;
      raw[px + 1] = 29;
      raw[px + 2] = 72;
      raw[px + 3] = 255;
    }
  }
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([signature, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

async function seedWave15DialogsState(browser: Browser): Promise<{
  servingTableId: number;
  servingTableName: string;
  guestToken: string;
  importItemId: number;
  qrAccountId: number;
}> {
  const adminCtx: BrowserContext = await browser.newContext();
  const auth = await apiLoginContext(adminCtx, 'admin');
  const headers = { Authorization: `Bearer ${auth.accessToken}` };

  const grid = (await (await adminCtx.request.get('/api/v1/pos/tables', { headers })).json()) as {
    tables: Array<{ id: number; name: string; qrToken: string; status: string; activeOrderId?: number | null }>;
  };
  const productsRaw = (await (await adminCtx.request.get('/api/v1/menu/products', { headers })).json()) as
    | Array<{ id: number; modifierGroups: Array<{ isRequired?: boolean; modifiers: Array<{ id: number }> }> }>
    | { items?: Array<{ id: number; modifierGroups: Array<{ isRequired?: boolean; modifiers: Array<{ id: number }> }> }> };
  const products = Array.isArray(productsRaw) ? productsRaw : (productsRaw.items ?? []);
  const simpleProd = products.find((p) => p.modifierGroups.length === 0) ?? products.find((p) => !p.modifierGroups.some((g) => g.isRequired)) ?? products[0]!;
  const toOrderItem = (prod: (typeof products)[number], quantity: number) => ({
    productId: prod.id,
    quantity,
    modifiers: prod.modifierGroups
      .filter((g) => g.isRequired && g.modifiers.length > 0)
      .map((g) => g.modifiers[0]!.id),
  });

  const servingTable = grid.tables.find((table) => table.status === 'AVAILABLE');
  if (!servingTable) throw new Error('The fixture needs a free table for a serving order.');
  const ordRes = await adminCtx.request.post('/api/v1/pos/orders', {
    headers,
    data: {
      orderType: 'DINE_IN',
      tableId: servingTable.id,
      items: [toOrderItem(simpleProd, 2)],
    },
  });
  expect(ordRes.status(), await ordRes.text()).toBe(201);
  const { orderId } = (await ordRes.json()) as { orderId: number };
  const split = await adminCtx.request.post(`/api/v1/pos/orders/${orderId}/split-kitchen`, { headers });
  expect(split.status(), await split.text()).toBe(200);
  const { tickets } = (await split.json()) as { tickets: unknown[] };
  expect(tickets.length).toBeGreaterThan(0);

  // Ensure an editable today's inventory import exists
  const invListRes = await adminCtx.request.get('/api/v1/inventory-imports?limit=10', { headers });
  const invJson = (await invListRes.json()) as { items?: Array<{ id: number }> };
  let importItemId = invJson.items?.[0]?.id ?? 0;
  if (!importItemId) {
    const invCreate = await adminCtx.request.post('/api/v1/inventory-imports', {
      headers,
      data: {
        importDate: new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }),
        paymentSource: 'EXTERNAL',
        supplierName: 'NCC Wave 15',
        items: [{ ingredientName: 'Mì sợi Wave 15', unitName: 'Kg', unitPrice: 55000, quantity: 3 }],
      },
    });
    expect(invCreate.ok(), await invCreate.text()).toBeTruthy();
    const afterList = (await (await adminCtx.request.get('/api/v1/inventory-imports?limit=10', { headers })).json()) as {
      items: Array<{ id: number }>;
    };
    importItemId = afterList.items[0]!.id;
  }

  // Ensure a payment QR account exists
  const pqrListRes = await adminCtx.request.get('/api/v1/payment-qr', { headers });
  const pqrList = (await pqrListRes.json()) as { accounts?: Array<{ id: number }>; items?: Array<{ id: number }> } | Array<{ id: number }>;
  const existingAccounts = Array.isArray(pqrList) ? pqrList : (pqrList.accounts ?? pqrList.items ?? []);
  let qrAccountId = existingAccounts[0]?.id ?? 0;
  if (!qrAccountId) {
    const createQrRes = await adminCtx.request.post('/api/v1/payment-qr', {
      headers,
      data: {
        label: 'TK Chính Wave 15',
        bankCode: 'MB',
        accountNo: '99988877701',
        accountName: 'MI CAY WAVE 15',
        dailyLimit: 5000000,
        monthlyLimit: 50000000,
        yearlyLimit: 500000000,
      },
    });
    expect(createQrRes.ok(), await createQrRes.text()).toBeTruthy();
    const createdQr = (await createQrRes.json()) as { id: number };
    qrAccountId = createdQr.id;
  }

  const guestTable = grid.tables.find((t) => t.id !== servingTable.id && t.status === 'AVAILABLE');
  if (!guestTable) throw new Error('The fixture needs a separate free table for the QR order.');
  await adminCtx.close();

  return {
    servingTableId: servingTable.id,
    servingTableName: servingTable.name,
    guestToken: guestTable.qrToken,
    importItemId,
    qrAccountId,
  };
}

test.describe('Wave 15A — Audit 17 Remaining Overlays (WCAG AA + Responsive)', () => {
  test.skip(process.env.E2E_REAL_ISOLATED !== '1', 'Requires isolated real stack (E2E_REAL_ISOLATED=1)');
  test('15A: Audit all 17 dialogs, drawers and sheets in light and dark modes, including short viewports', async ({
    browser,
    page,
  }, testInfo) => {
    test.setTimeout(240_000);
    const seed = await seedWave15DialogsState(browser);

    const wide = { width: 5120, height: 2880, isTouch: false };
    const desktopAndMobileVps = [
      { width: 280, height: 240, isTouch: true },
      { width: 320, height: 568, isTouch: true },
      { width: 768, height: 1024, isTouch: true },
      wide,
      { width: 1366, height: 768, isTouch: false },
    ];
    const touchVps = [
      { width: 768, height: 240, isTouch: true },
      { width: 768, height: 1024, isTouch: true },
      { width: 1024, height: 600, isTouch: true },
      wide,
      { width: 1366, height: 768, isTouch: false },
    ];

    const allFindings: Array<{ label: string; theme: string; viewport: string; violations: unknown[] }> = [];
    const audited: string[] = [];
    const checkOverlay = async (
      targetPage: Page,
      label: string,
      vps = desktopAndMobileVps,
    ) => {
      audited.push(label);
      const overlay = targetPage.locator('[role="dialog"], [role="alertdialog"]').last();
      await expect(overlay).toBeVisible();
      await overlay.evaluate((element) => Promise.allSettled(
        element.getAnimations().filter((animation) =>
          Number.isFinite(animation.effect?.getComputedTiming().endTime),
        ).map((animation) => animation.finished),
      ));
      for (const theme of ['light', 'dark'] as const) {
        await emulateSystemUiTheme(targetPage, theme);
        for (const vp of vps) {
          await targetPage.evaluate(async () => {
            if (document.fullscreenElement && typeof document.exitFullscreen === 'function') {
              await document.exitFullscreen().catch(() => {});
            }
          });
          await targetPage.setViewportSize({ width: vp.width, height: vp.height });
          await expect(overlay, label).toBeVisible();
          const violations = await auditPageLayout16(targetPage, { checkTouchTargets: vp.isTouch });
          if (violations.length > 0) {
            allFindings.push({ label, theme, viewport: `${vp.width}x${vp.height}`, violations });
          }
        }
      }
      await targetPage.evaluate(async () => {
        if (document.fullscreenElement && typeof document.exitFullscreen === 'function') {
          await document.exitFullscreen().catch(() => {});
        }
      });
      await targetPage.setViewportSize({ width: vps[vps.length - 1]!.width, height: vps[vps.length - 1]!.height });
      await captureAndAudit(targetPage, 'W15', `overlay_${label}_dark`);
    };

    await page.setViewportSize({ width: 1366, height: 768 });
    await uiLogin(page, 'superadmin');
    await followSystemUiTheme(page, 'theme-switcher-trigger');

    // 1. /pos overlays: PosDiscountDialog, TableActionDialog, SplitOrderItemsDialog, CheckoutConfirmDialog, CancelOrderConfirmDialog
    await navigateSpa(page, '/pos');
    await page.getByTestId(`table-card-${seed.servingTableId}`).click();
    await expect(page.getByTestId('btn-checkout')).toBeVisible();

    // 1a. PosDiscountDialog
    await page.getByTestId('btn-open-discount').click();
    await expect(page.getByTestId('pos-discount-dialog')).toBeVisible();
    await checkOverlay(page, 'pos_discount_dialog');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('pos-discount-dialog')).toBeHidden();

    // 1b. TableActionDialog
    await page.getByTestId('btn-table-action').click();
    await expect(page.getByTestId('table-action-dialog')).toBeVisible();
    await checkOverlay(page, 'table_action_dialog');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('table-action-dialog')).toBeHidden();

    // 1c. SplitOrderItemsDialog (the seeded order contains two portions)
    await page.getByTestId('btn-checkout').click();
    await page.getByTestId('checkout-option-split').click();
    await expect(page.getByTestId('split-order-items-dialog')).toBeVisible();
    await checkOverlay(page, 'split_order_items_dialog');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('split-order-items-dialog')).toBeHidden();

    // 1d. CheckoutConfirmDialog
    await page.getByTestId('btn-checkout').click();
    await page.getByTestId('checkout-option-all').click();
    await expect(page.getByTestId('checkout-confirm-dialog')).toBeVisible();
    await checkOverlay(page, 'checkout_confirm_dialog');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('checkout-confirm-dialog')).toBeHidden();

    // 1e. CancelOrderConfirmDialog
    await page.getByTestId('btn-quick-cancel-order').click();
    await expect(page.getByTestId('cancel-order-confirm-dialog')).toBeVisible();
    await checkOverlay(page, 'cancel_order_confirm_dialog');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('cancel-order-confirm-dialog')).toBeHidden();

    // 2. Backoffice overlays: EmployeeFormDrawer, EditInventoryImportDialog, PaymentQrOrdersDrawer, UserSessionHistoryDialog, AuditHistoryDrawer, AiAssistantDrawer, AvatarCropDialog
    // 2a. EmployeeFormDrawer
    await navigateSpa(page, '/employees');
    await page.getByTestId('create-employee-btn').click();
    await expect(page.getByTestId('employee-form-drawer')).toBeVisible();
    await checkOverlay(page, 'employee_form_drawer');
    await page.keyboard.press('Escape');

    // 2b. EditInventoryImportDialog
    await navigateSpa(page, '/inventory');
    const editInvBtn = page.locator('[data-testid^="edit-import-btn-"]').first();
    await expect(editInvBtn).toBeVisible();
    await editInvBtn.click();
    await expect(page.getByTestId('edit-import-dialog')).toBeVisible();
    await checkOverlay(page, 'edit_inventory_import_dialog');
    await page.keyboard.press('Escape');

    // 2c. PaymentQrOrdersDrawer
    await navigateSpa(page, '/payment-qr');
    await page.getByTestId(`qr-view-orders-${seed.qrAccountId}`).click();
    await expect(page.getByTestId('payment-qr-orders-drawer')).toBeVisible();
    await checkOverlay(page, 'payment_qr_orders_drawer');
    await page.keyboard.press('Escape');

    // 2d. UserSessionHistoryDialog
    await navigateSpa(page, '/rbac');
    const sessHistBtn = page.locator('[data-testid^="session-history-btn-"]').first();
    await expect(sessHistBtn).toBeVisible();
    await sessHistBtn.click();
    await expect(page.getByTestId('user-session-history-dialog')).toBeVisible();
    await checkOverlay(page, 'user_session_history_dialog');
    await page.keyboard.press('Escape');

    // 2e. AuditHistoryDrawer + AiAssistantDrawer (/settings)
    await navigateSpa(page, '/settings');
    await page.getByRole('button', { name: /Lịch sử thao tác/i }).first().click();
    await expect(page.getByTestId('audit-action-filter-trigger')).toBeVisible();
    await checkOverlay(page, 'audit_history_drawer');
    await page.keyboard.press('Escape');

    await page.getByTestId('navbar-ai-assistant-btn').click();
    await expect(page.getByTestId('ai-assistant-drawer')).toBeVisible();
    await checkOverlay(page, 'ai_assistant_drawer');
    await page.keyboard.press('Escape');

    // 2f. AvatarCropDialog (/profile)
    await navigateSpa(page, '/profile');
    const pngPath = testInfo.outputPath('wave15-avatar.png');
    fs.writeFileSync(pngPath, makeSolidPngBuffer(128, 128));
    await page.getByTestId('profile-avatar-file-input').setInputFiles(pngPath);
    await expect(page.getByTestId('avatar-crop-dialog')).toBeVisible();
    await checkOverlay(page, 'avatar_crop_dialog');
    await page.keyboard.press('Escape');

    // 3. Touch POS overlays (/pos/touch & /pos/touch/hub): TouchActionSheet, TouchConfirmDialog, TouchLayoutDialog
    await page.setViewportSize({ width: 1024, height: 600 });
    await navigateSpa(page, '/pos/touch');
    await expect(page.getByTestId('pos-touch-screen')).toBeVisible();
    await page.getByTestId(`touch-table-card-${seed.servingTableId}`).click();
    await expect(page.getByTestId('touch-more-actions')).toBeVisible();
    await page.getByTestId('touch-more-actions').click();
    await expect(page.getByTestId('touch-more-sheet')).toBeVisible();
    await checkOverlay(page, 'touch_action_sheet', touchVps);
    await page.keyboard.press('Escape');

    // Open TouchConfirmDialog by clicking an item's remove/cancel action inside touch-cart-panel
    await page.getByTestId('touch-cart-panel').getByTestId(/^touch-cancel-printed-/).first().click();
    await expect(page.getByTestId('touch-confirm-dialog')).toBeVisible();
    await checkOverlay(page, 'touch_confirm_dialog', touchVps);
    await page.keyboard.press('Escape');

    await navigateSpa(page, '/pos/touch/hub');
    await expect(page.getByTestId('touch-hub-layout-btn')).toBeVisible();
    await page.getByTestId('touch-hub-layout-btn').click();
    await expect(page.getByTestId('touch-layout-dialog')).toBeVisible();
    await checkOverlay(page, 'touch_layout_dialog', touchVps);
    await page.keyboard.press('Escape');

    // 4. Guest QR cart and placed orders on narrow and wide viewports.
    const guestCtx = await browser.newContext({ viewport: { width: 320, height: 568 } });
    const guestPage = await guestCtx.newPage();
    await guestPage.goto(`/q/${seed.guestToken}`);
    await expect(guestPage.getByTestId('qr-product-grid')).toBeVisible();
    await guestPage.getByTestId('qr-theme-switcher-btn').click();
    await guestPage.getByTestId('qr-guest-theme-system').click();

    const card = guestPage.locator('[data-testid^="qr-product-card-"]').first();
    await card.click();
    if (await guestPage.getByTestId('modifier-selector-sheet').isVisible({ timeout: 1500 }).catch(() => false)) {
      const opt = guestPage.locator('[data-testid^="modifier-option-"]').first();
      if (await opt.isVisible().catch(() => false)) await opt.click();
      await guestPage.getByTestId('confirm-modifier-btn').click();
    }

    // QrCartSheet
    await guestPage.getByRole('button', { name: 'Xem chi tiết giỏ hàng' }).click();
    await expect(guestPage.getByRole('dialog')).toBeVisible();
    await checkOverlay(guestPage, 'qr_cart_sheet', [
      { width: 280, height: 240, isTouch: true },
      { width: 320, height: 568, isTouch: true },
      { width: 390, height: 844, isTouch: true },
      wide,
      { width: 768, height: 1024, isTouch: true },
    ]);
    await guestPage.keyboard.press('Escape');

    // Submit QR order -> Open QrPlacedOrdersSheet
    await guestPage.getByTestId('qr-submit-order-btn').click();
    await expect(guestPage.getByTestId('qr-placed-orders-bar')).toBeVisible({ timeout: 10_000 });
    await guestPage.getByTestId('qr-placed-orders-bar').click();
    await expect(guestPage.getByTestId('qr-placed-orders-sheet')).toBeVisible();
    await checkOverlay(guestPage, 'qr_placed_orders_sheet', [
      { width: 280, height: 240, isTouch: true },
      { width: 320, height: 568, isTouch: true },
      { width: 390, height: 844, isTouch: true },
      wide,
      { width: 768, height: 1024, isTouch: true },
    ]);
    await guestCtx.close();

    testInfo.annotations.push({ type: 'checked-overlay-ids', description: audited.join(', ') });
    expect(new Set(audited).size).toBe(17);
    expect(allFindings, JSON.stringify(allFindings, null, 2)).toEqual([]);
  });
});
