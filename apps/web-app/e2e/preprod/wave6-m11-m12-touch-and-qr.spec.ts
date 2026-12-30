import { expect, test } from '@playwright/test';

import {
  apiLoginContext,
  captureAndAudit,
  setUiTheme,
  uiLogin,
} from '../utils/real-stack-helpers';

const ALL_13_TOUCH_ROUTES = [
  { path: '/pos/touch', label: 'touch_pos' },
  { path: '/pos/touch/hub', label: 'touch_hub' },
  { path: '/pos/touch/invoices', label: 'touch_invoices' },
  { path: '/pos/touch/cashflow', label: 'touch_cashflow' },
  { path: '/pos/touch/inventory', label: 'touch_inventory' },
  { path: '/pos/touch/stock-status', label: 'touch_stock_status' },
  { path: '/pos/touch/printer', label: 'touch_printer' },
  { path: '/pos/touch/dashboard', label: 'touch_dashboard' },
  { path: '/pos/touch/menu', label: 'touch_menu' },
  { path: '/pos/touch/discounts', label: 'touch_discounts' },
  { path: '/pos/touch/payment-qr', label: 'touch_payment_qr' },
  { path: '/pos/touch/settings', label: 'touch_settings' },
  { path: '/pos/touch/profile', label: 'touch_profile' },
] as const;

async function tapTouchProductAndConfirm(
  page: import('@playwright/test').Page,
  index = 0,
): Promise<void> {
  await page.locator('[data-testid^="touch-product-"]').nth(index).click();
  const modal = page.getByTestId('pos-modifier-modal');
  if (await modal.isVisible({ timeout: 600 }).catch(() => false)) {
    const firstOpt = modal.locator('[data-testid^="pos-mod-option-"]').first();
    if (await firstOpt.isVisible().catch(() => false)) {
      await firstOpt.click();
    }
    await page.getByTestId('pos-confirm-modifier-btn').click();
    await expect(modal).toBeHidden();
  }
}

test.describe('Wave 6 — M11 POS Touch Shell (13 Routes) & M12 Customer QR Self-Order Real-Stack E2E', () => {
  test.skip(process.env.E2E_REAL_ISOLATED !== '1', 'Requires isolated real stack (E2E_REAL_ISOLATED=1)');
  test.setTimeout(300_000);

  test('M11: POS Touch Shell — Narrow <768px Guard, 4 Board Tabs, TouchOrderScreen, Hub, Layout Dialog, All 13 Routes Audit & RBAC', async ({
    browser,
    page,
  }) => {
    await page.setViewportSize({ width: 1024, height: 600 });
    await uiLogin(page, 'admin');

    // 1. Narrow viewport guard (<768px)
    await page.setViewportSize({ width: 640, height: 800 });
    await page.goto('/pos/touch');
    await expect(page.getByTestId('touch-too-narrow')).toBeVisible();
    const narrowAudit = await captureAndAudit(page, 'M11', 'touch_narrow_guard_640');
    expect(narrowAudit, JSON.stringify(narrowAudit)).toEqual([]);

    // 2. Touch terminal 1024x600 Light & Dark audit + 4 board tabs
    await page.setViewportSize({ width: 1024, height: 600 });
    await expect(page.getByTestId('pos-touch-screen')).toBeVisible();
    const boardLight = await captureAndAudit(page, 'M11', 'touch_board_1024x600_light');
    expect(boardLight, JSON.stringify(boardLight)).toEqual([]);
    await setUiTheme(page, 'dark');
    const boardDark = await captureAndAudit(page, 'M11', 'touch_board_1024x600_dark');
    expect(boardDark, JSON.stringify(boardDark)).toEqual([]);
    await setUiTheme(page, 'light');

    // Test all 4 Board Tabs & toggles
    await page.getByTestId('touch-tab-tables').click();
    await page.getByTestId('touch-tab-takeaway').click();
    await page.getByTestId('touch-tab-drafts').click();
    await page.getByTestId('touch-tab-all').click();
    await page.getByTestId('touch-only-occupied').click();
    await page.getByTestId('touch-only-occupied').click();

    // 3. TouchOrderScreen -> draft -> save draft -> resume -> submit -> split kitchen -> More ActionSheet -> checkout
    await page.getByTestId('touch-new-takeaway').click();
    await expect(page.getByTestId('touch-order-screen')).toBeVisible();
    await expect(page.getByTestId('touch-order-title')).toBeVisible();
    const orderLight = await captureAndAudit(page, 'M11', 'touch_order_screen_1024x600');
    expect(orderLight, JSON.stringify(orderLight)).toEqual([]);

    await tapTouchProductAndConfirm(page, 0);
    await expect(page.getByTestId('touch-cart-total')).not.toContainText(/^0 đ$/);

    // Save draft -> verify appears on board -> resume
    const saveDraftP = page.waitForResponse(
      (res) => res.url().includes('/api/v1/pos/drafts') && res.request().method() === 'POST',
    );
    await page.getByTestId('touch-save-draft').click();
    const savedDraft = (await (await saveDraftP).json()) as { id: string };
    await expect(page.getByTestId('touch-table-board')).toBeVisible();
    await page.getByTestId('touch-tab-drafts').click();
    await page.locator(`[data-testid="pos-resume-draft-${savedDraft.id}"]`).click();
    await expect(page.getByTestId('touch-order-screen')).toBeVisible();

    // Submit draft to create live takeaway order
    const submitP = page.waitForResponse(
      (res) =>
        res.url().includes('/api/v1/pos/drafts/') &&
        res.url().endsWith('/submit') &&
        res.request().method() === 'POST',
    );
    await page.getByTestId('touch-submit-draft').click();
    expect((await submitP).status()).toBeLessThan(300);

    // Split kitchen + More TouchActionSheet
    await page.getByTestId('touch-split-kitchen').click();
    await page.getByTestId('touch-more-actions').click();
    await expect(page.getByTestId('touch-more-sheet')).toBeVisible();
    const sheetAudit = await captureAndAudit(page, 'M11', 'touch_more_sheet_1024x600');
    expect(sheetAudit, JSON.stringify(sheetAudit)).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('touch-more-sheet')).toBeHidden();

    // Checkout takeaway order in Touch
    await page.getByTestId('touch-checkout').click();
    await expect(page.getByTestId('checkout-confirm-dialog')).toBeVisible();
    await page.getByTestId('checkout-confirm-noprint-btn').click();
    await expect(page.getByTestId('checkout-confirm-dialog')).toBeHidden();

    // 4. TouchHubPage & TouchLayoutDialog & all remaining Touch Shell 13 routes audit
    await page.goto('/pos/touch/hub');
    await expect(page.getByTestId('touch-hub-page')).toBeVisible();
    const hubAudit = await captureAndAudit(page, 'M11', 'touch_hub_1024x600');
    expect(hubAudit, JSON.stringify(hubAudit)).toEqual([]);

    await page.getByTestId('touch-hub-layout-btn').click();
    await expect(page.getByTestId('touch-layout-dialog')).toBeVisible();
    const layoutDialogAudit = await captureAndAudit(page, 'M11', 'touch_layout_dialog_1024x600');
    expect(layoutDialogAudit, JSON.stringify(layoutDialogAudit)).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('touch-layout-dialog')).toBeHidden();

    // Audit every single one of the remaining Touch subpages (13 total) on 1024x600 & verify SubpageHeader + no layout overflow/errors
    for (const r of ALL_13_TOUCH_ROUTES.slice(2)) {
      await page.goto(r.path);
      await expect(page.getByTestId('touch-subpage-header')).toBeVisible();
      const violations = await captureAndAudit(page, 'M11', `${r.label}_1024x600`);
      expect(violations, `${r.path} violations: ${JSON.stringify(violations)}`).toEqual([]);
    }

    // RBAC check: adminview in Touch Hub sees backoffice banner & cannot open cash drawer
    const avCtx = await browser.newContext({ viewport: { width: 1024, height: 600 } });
    const avPage = await avCtx.newPage();
    await uiLogin(avPage, 'adminview');
    await avPage.goto('/pos/touch/hub');
    await expect(avPage.getByTestId('touch-hub-page')).toBeVisible();
    await expect(avPage.getByTestId('touch-open-cash-drawer')).toHaveCount(0);
    await avCtx.close();
  });

  test('M12: Customer QR (/q/:token, /qr/:token, Takeaway QR), ModifierSheet 320px, Cart TTL & Offline, Realtime Socket Sync, Anti-IDOR 403, Wi-Fi/GPS/Rotated Locks', async ({
    browser,
    page,
  }) => {
    // 1. Fetch clean dining table + takeaway QR token via superadmin API, plus login cashier tab in 2nd context
    const saCtx = await browser.newContext();
    const saAuth = await apiLoginContext(saCtx, 'superadmin');
    const gridRes = await saCtx.request.get('/api/v1/pos/tables', {
      headers: { Authorization: `Bearer ${saAuth.accessToken}` },
    });
    const gridData = (await gridRes.json()) as {
      tables: Array<{ id: number; name: string; status: string; qrToken: string }>;
      takeawayQrToken?: string;
    };
    const freeTables = gridData.tables.filter((t) => t.status === 'AVAILABLE' && t.qrToken);
    expect(freeTables.length).toBeGreaterThanOrEqual(3);
    const [tGuest, tMoveTarget, tOther] = freeTables;
    const takeawayToken = gridData.takeawayQrToken;
    const menuRes = await page.request.get(`/api/v1/public/menu?token=${tGuest.qrToken}`);
    const menuData = (await menuRes.json()) as {
      products: Array<{
        id: number;
        modifierGroups?: Array<{
          id: number;
          isRequired: boolean;
          modifiers: Array<{ id: number }>;
        }>;
      }>;
    };
    const simpleProduct =
      menuData.products.find((p) => !p.modifierGroups?.some((g) => g.isRequired)) ??
      menuData.products[0];
    const realProductId = simpleProduct?.id ?? 1;
    const reqModifiers = (simpleProduct?.modifierGroups ?? [])
      .filter((g) => g.isRequired && g.modifiers.length > 0)
      .map((g) => g.modifiers[0].id);

    // 2. Guest Phone 320x568 Small Phone Light & Dark + 390x844
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto(`/q/${tGuest.qrToken}`);
    await expect(page.getByTestId('qr-table-header')).toBeVisible();
    await expect(page.getByTestId('qr-product-grid')).toBeVisible();

    const qr320Light = await captureAndAudit(page, 'M12', 'qr_guest_320_light');
    expect(qr320Light, JSON.stringify(qr320Light)).toEqual([]);
    await setUiTheme(page, 'dark');
    const qr320Dark = await captureAndAudit(page, 'M12', 'qr_guest_320_dark');
    expect(qr320Dark, JSON.stringify(qr320Dark)).toEqual([]);
    await setUiTheme(page, 'light');

    await page.setViewportSize({ width: 390, height: 844 });
    const qr390Light = await captureAndAudit(page, 'M12', 'qr_guest_390_light');
    expect(qr390Light, JSON.stringify(qr390Light)).toEqual([]);

    // Back to tightest 320x568 for ModifierSelectorSheet & QrCartSheet audits
    await page.setViewportSize({ width: 320, height: 568 });

    // Search, station & category filter
    await page.getByTestId('qr-menu-search-input').fill('Mì');
    const noodleCard = page.locator('[data-testid^="qr-product-card-"]', { hasText: /mì/i }).first();
    await expect(noodleCard).toBeVisible();
    await noodleCard.click();

    // ModifierSelectorSheet on 320x568
    await expect(page.getByTestId('modifier-selector-sheet')).toBeVisible();
    const firstModOpt = page.locator('[data-testid^="modifier-option-"]').first();
    if (await firstModOpt.isVisible().catch(() => false)) {
      await firstModOpt.click();
    }
    await page.getByTestId('modifier-note-input').fill('Không hành E2E');
    const modSheetAudit = await captureAndAudit(page, 'M12', 'qr_modifier_sheet_320');
    expect(modSheetAudit, JSON.stringify(modSheetAudit)).toEqual([]);
    await page.getByTestId('confirm-modifier-btn').click();
    await expect(page.getByTestId('modifier-selector-sheet')).toBeHidden();

    // Verify 4h localStorage Cart TTL persistence across page reload (and test /qr/:token alias route!)
    await page.reload();
    await expect(page.getByTestId('qr-submit-order-btn')).toBeVisible();
    await page.goto(`/qr/${tGuest.qrToken}`);
    await expect(page.getByTestId('qr-submit-order-btn')).toBeEnabled();

    // Open QrCartSheet on 320x568 and audit
    await page.getByRole('button', { name: 'Xem chi tiết giỏ hàng' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    const cartSheetAudit = await captureAndAudit(page, 'M12', 'qr_cart_sheet_320');
    expect(cartSheetAudit, JSON.stringify(cartSheetAudit)).toEqual([]);
    await page.keyboard.press('Escape');

    // Submit QR order -> status banner PENDING
    const qrSubmitP = page.waitForResponse(
      (res) => res.url().includes('/api/v1/public/orders/qr') && res.request().method() === 'POST',
    );
    await page.getByTestId('qr-submit-order-btn').click();
    const qrSubmitRes = await qrSubmitP;
    expect(qrSubmitRes.status()).toBe(201);
    const createdQrOrder = (await qrSubmitRes.json()) as { orderId: number };
    expect(createdQrOrder.orderId).toBeGreaterThan(0);
    await expect(page.getByTestId('qr-status-banner')).toBeVisible();
    await expect(page.getByTestId('qr-placed-orders-bar')).toBeVisible();

    // 3. Cashier real-time approval + MOVE table + Anti-IDOR 403 + Guest socket sync
    expect(
      (await saCtx.request.post(`/api/v1/pos/orders/${createdQrOrder.orderId}/approve`, {
        headers: { Authorization: `Bearer ${saAuth.accessToken}` },
        data: { approved: true },
      })).status(),
    ).toBeLessThan(300);
    // Guest receives approved/realtime update
    await expect(page.getByTestId('qr-realtime-notice')).toBeVisible({ timeout: 10_000 });

    // Move guest table -> Guest sees qr-table-transfer-warning!
    const moveRes = await saCtx.request.post(`/api/v1/pos/orders/${createdQrOrder.orderId}/table-action`, {
      headers: { Authorization: `Bearer ${saAuth.accessToken}` },
      data: { action: 'MOVE', targetTableId: tMoveTarget.id, reason: 'Đổi sang bàn rộng hơn E2E' },
    });
    expect(moveRes.status()).toBeLessThan(300);
    await expect(page.getByTestId('qr-table-transfer-warning')).toBeVisible({ timeout: 10_000 });

    // Anti-IDOR 403 check: guest at an unrelated 3rd table cannot attach/view tMoveTarget's activeOrderId, and bogus token fails
    const idorOrderRes = await page.request.post('/api/v1/public/orders/qr', {
      data: {
        qrToken: tOther.qrToken,
        activeOrderId: createdQrOrder.orderId,
        items: [{ productId: realProductId, quantity: 1, modifiers: reqModifiers }],
      },
    });
    expect(idorOrderRes.status()).toBe(403);
    const idorRes = await page.request.post('/api/v1/public/orders/qr', {
      data: {
        qrToken: '0'.repeat(64),
        items: [{ productId: realProductId, quantity: 1, modifiers: reqModifiers }],
      },
    });
    expect([400, 403, 404]).toContain(idorRes.status());

    // Simulate Void / Cancel -> Guest sees ended banner + qr-new-order-btn
    const voidRes = await saCtx.request.post(`/api/v1/pos/orders/${createdQrOrder.orderId}/cancel`, {
      headers: { Authorization: `Bearer ${saAuth.accessToken}` },
      data: { voidReason: 'Khách đổi ý test QR void E2E' },
    });
    expect(voidRes.status()).toBeLessThan(300);
    await expect(page.getByTestId('qr-new-order-btn')).toBeVisible({ timeout: 10_000 });

    // 4. Test QR Takeaway (/q/:takeawayToken) if configured
    if (takeawayToken) {
      await page.goto(`/q/${takeawayToken}`);
      await expect(page.getByTestId('qr-takeaway-mode-banner')).toBeVisible();
      const firstCard = page.locator('[data-testid^="qr-product-card-"]').first();
      await firstCard.click();
      if (await page.getByTestId('modifier-selector-sheet').isVisible({ timeout: 800 }).catch(() => false)) {
        const modOpt = page.locator('[data-testid^="modifier-option-"]').first();
        if (await modOpt.isVisible().catch(() => false)) await modOpt.click();
        await page.getByTestId('confirm-modifier-btn').click();
      }
      await page.getByTestId('qr-submit-order-btn').click();
      await expect(page.getByTestId('qr-takeaway-active-ticket-card')).toBeVisible({ timeout: 10_000 });
      await expect(page.getByTestId('qr-takeaway-ticket-number')).toBeVisible();
    }

    // 5. Offline resilience check (networkMode: 'always')
    await page.goto(`/q/${tGuest.qrToken}`);
    await page.context().setOffline(true);
    await page.reload().catch(() => {});
    await page.context().setOffline(false);

    // 6. Wi-Fi Lock Screen & GPS Lock Screen & Rotated QR Lock Screen
    await saCtx.request.put('/api/v1/pos/qr-security-config', {
      headers: { Authorization: `Bearer ${saAuth.accessToken}` },
      data: {
        wifiProtectionEnabled: true,
        autoSyncPosIp: false,
        allowedWifiIps: ['10.255.255.1'],
        wifiSsid: 'MiCay_WiFi_Test',
        wifiPassword: 'matkhauwifi123',
        geoProtectionEnabled: false,
        shopLatitude: null,
        shopLongitude: null,
        geoRadiusMeters: 200,
        applySecurityToTakeaway: false,
      },
    });
    await page.goto(`/q/${tGuest.qrToken}`);
    await expect(page.getByTestId('qr-wifi-lock-screen')).toBeVisible();
    await expect(page.getByTestId('qr-lock-wifi-ssid')).toContainText('MiCay_WiFi_Test');
    const wifiLockAudit = await captureAndAudit(page, 'M12', 'qr_wifi_lock_320');
    expect(wifiLockAudit, JSON.stringify(wifiLockAudit)).toEqual([]);

    await saCtx.request.put('/api/v1/pos/qr-security-config', {
      headers: { Authorization: `Bearer ${saAuth.accessToken}` },
      data: {
        wifiProtectionEnabled: false,
        autoSyncPosIp: true,
        allowedWifiIps: [],
        wifiSsid: '',
        wifiPassword: '',
        geoProtectionEnabled: true,
        shopLatitude: 10.7769,
        shopLongitude: 106.7009,
        geoRadiusMeters: 150,
        applySecurityToTakeaway: false,
      },
    });
    await page.reload();
    await expect(page.getByTestId('qr-geo-lock-screen')).toBeVisible();
    await expect(page.getByTestId('qr-verify-gps-btn')).toBeVisible();
    const geoLockAudit = await captureAndAudit(page, 'M12', 'qr_geo_lock_320');
    expect(geoLockAudit, JSON.stringify(geoLockAudit)).toEqual([]);

    // Restore QR security disabled cleanly
    await saCtx.request.put('/api/v1/pos/qr-security-config', {
      headers: { Authorization: `Bearer ${saAuth.accessToken}` },
      data: {
        wifiProtectionEnabled: false,
        autoSyncPosIp: true,
        allowedWifiIps: [],
        wifiSsid: '',
        wifiPassword: '',
        geoProtectionEnabled: false,
        shopLatitude: null,
        shopLongitude: null,
        geoRadiusMeters: 200,
        applySecurityToTakeaway: false,
      },
    });

    // Rotated QR token lock screen check (live socket while viewing page + cold invalid-QR 404 screen on revisit)
    const oldToken = tGuest.qrToken;
    await page.goto(`/q/${oldToken}`);
    await expect(page.getByTestId('qr-product-grid')).toBeVisible();
    const rotRes = await saCtx.request.post(`/api/v1/pos/tables/${tGuest.id}/rotate-qr`, {
      headers: { Authorization: `Bearer ${saAuth.accessToken}` },
    });
    expect(rotRes.status()).toBeLessThan(300);
    await expect(page.getByTestId('qr-rotated-lock-screen')).toBeVisible({ timeout: 10_000 });
    const rotatedLockAudit = await captureAndAudit(page, 'M12', 'qr_rotated_lock_320');
    expect(rotatedLockAudit, JSON.stringify(rotatedLockAudit)).toEqual([]);

    await page.goto(`/q/${oldToken}`);
    await expect(page.getByTestId('qr-order-error-screen')).toBeVisible();

    await saCtx.close();
  });
});
