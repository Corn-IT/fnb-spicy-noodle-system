import { expect, test } from '@playwright/test';
import { DEFAULT_STORE_SETTINGS } from '@fnb/shared';
import jsQR from 'jsqr';
import {
  apiLoginContext,
  captureAndAudit,
  clearMockTcpFrames,
  getMockTcpFrames,
  setUiTheme,
  uiLogin,
} from '../utils/real-stack-helpers';

test.describe('Wave 8 — M17 Settings (7 Tabs), M18 AI Lona & M19 Thermal/Drawer + 13-Module Audit History Real-Stack E2E', () => {
  test.skip(process.env.E2E_REAL_ISOLATED !== '1', 'Requires isolated real stack (E2E_REAL_ISOLATED=1)');
  test('M17: Store Settings (/settings 7 Tabs) — General, Assets, Theme/Scale, QR Customizer, Receipt Slips + jsQR, Nav, Messages, ErrorGallery, 409 Conflict & Realtime Socket', async ({
    browser,
    page,
  }) => {
    // 1. Open guest QR tab beforehand to verify realtime store-settings:updated propagation; verify RBAC 403 for thungan
    const tnCtx = await browser.newContext();
    const tnAuth = await apiLoginContext(tnCtx, 'thungan');
    const tnHeaders = { Authorization: `Bearer ${tnAuth.accessToken}` };
    const grid = (await (await tnCtx.request.get('/api/v1/pos/tables', { headers: tnHeaders })).json()) as {
      tables: Array<{ id: number; qrToken: string }>;
    };
    const qrToken = grid.tables[0]?.qrToken;
    expect(qrToken).toBeTruthy();

    const denyPut = await tnCtx.request.put('/api/v1/settings', {
      headers: tnHeaders,
      data: { version: 1, storeName: 'Unauthorized Edit' },
    });
    expect(denyPut.status()).toBe(403);
    await tnCtx.close();

    const guestCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const guestPage = await guestCtx.newPage();
    await guestPage.goto(`/q/${qrToken}`);
    await expect(guestPage.getByTestId('qr-table-header')).toBeVisible();

    // 2. Superadmin opens /settings at 1366x768 & audits all 7 tabs
    await page.setViewportSize({ width: 1366, height: 768 });
    await uiLogin(page, 'superadmin');
    await page.goto('/settings');
    await expect(page.getByTestId('store-settings-save-btn')).toBeVisible();

    // Tab 1: Thông tin quán
    await expect(page.getByTestId('input-store-name')).toBeVisible();
    await page.getByTestId('input-store-name').fill('Ăn Vặt Tran PreProd');
    const tab1Audit = await captureAndAudit(page, 'M17', 'settings_tab1_general');
    expect(tab1Audit, JSON.stringify(tab1Audit)).toEqual([]);

    // Tab 2: Logo & Favicon
    await page.getByRole('tab', { name: /Logo & Favicon/i }).click();
    const tab2Audit = await captureAndAudit(page, 'M17', 'settings_tab2_assets');
    expect(tab2Audit, JSON.stringify(tab2Audit)).toEqual([]);

    // Tab 3: Giao diện (Theme + Dual Preview)
    await page.getByRole('tab', { name: /Giao diện/i }).click();
    await expect(page.getByTestId('theme-dual-preview')).toBeVisible();
    const tab3Audit = await captureAndAudit(page, 'M17', 'settings_tab3_theme');
    expect(tab3Audit, JSON.stringify(tab3Audit)).toEqual([]);

    // Tab 4: Trang khách QR & QrCardCustomizer
    await page.getByRole('tab', { name: /Trang khách QR/i }).click();
    await expect(page.getByTestId('qr-card-customizer')).toBeVisible();
    await page.getByTestId('input-qr-store-name').fill('Mì Cay Tran E2E');
    await page.getByTestId('qr-preview-format-thermal').click();
    await expect(page.getByTestId('qr-card-live-preview-thermal')).toBeVisible();
    await page.getByTestId('qr-preview-format-png').click();
    await expect(page.getByTestId('qr-card-live-preview-png')).toBeVisible();
    const tab4Audit = await captureAndAudit(page, 'M17', 'settings_tab4_qr_customizer');
    expect(tab4Audit, JSON.stringify(tab4Audit)).toEqual([]);

    // Save settings -> Guest QR tab updates realtime via Socket store-settings:updated
    const saveP = page.waitForResponse(
      (res) => res.url().includes('/api/v1/settings') && res.request().method() === 'PUT',
    );
    await page.getByTestId('store-settings-save-btn').click();
    const saveRes = await saveP;
    expect(saveRes.status()).toBe(200);
    await expect(guestPage.locator('header h1')).toContainText('Mì Cay Tran E2E', {
      timeout: 10_000,
    });
    await guestCtx.close();

    // Test optimistic locking 409 STORE_SETTINGS_CONFLICT via stale expectedUpdatedAt API call
    const adminCtx = await browser.newContext();
    const adminAuth = await apiLoginContext(adminCtx, 'admin');
    const adminHeaders = { Authorization: `Bearer ${adminAuth.accessToken}` };
    const stalePut = await adminCtx.request.put('/api/v1/settings', {
      headers: adminHeaders,
      data: {
        ...DEFAULT_STORE_SETTINGS,
        expectedUpdatedAt: '2020-01-01T00:00:00.000Z',
        storeName: 'Stale Write Attempt',
      },
    });
    expect(stalePut.status()).toBe(409);
    await adminCtx.close();

    // Tab 5: Phiếu in (All 5 print tabs + offline EMVCo jsQR decode)
    await page.getByRole('tab', { name: /Phiếu in/i }).click();
    await expect(page.getByTestId('print-template-tab-official')).toBeVisible();
    await page.getByTestId('print-template-tab-provisional').click();
    const qrImg = page.getByTestId('provisional-vietqr-image');
    if (await qrImg.isVisible({ timeout: 3000 }).catch(() => false)) {
      const pixels = await page.evaluate(async () => {
        const img = document.querySelector('[data-testid="provisional-vietqr-image"]') as HTMLImageElement | null;
        if (!img) return null;
        if (!img.complete) await new Promise((r) => { img.onload = r; });
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const ctx = canvas.getContext('2d')!;
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0);
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        return { width: imageData.width, height: imageData.height, data: Array.from(imageData.data) };
      });
      if (pixels) {
        const decoded = jsQR(new Uint8ClampedArray(pixels.data), pixels.width, pixels.height);
        expect(decoded).not.toBeNull();
        expect(decoded!.data).toContain('000201');
        expect(decoded!.data).toContain('A000000727');
      }
    }
    await page.getByTestId('print-template-tab-kitchen').click();
    await expect(page.getByTestId('kitchen-ticket-page-BEP_NAU')).toBeVisible();
    await page.getByTestId('print-template-tab-kitchenCancel').click();
    await page.getByTestId('print-template-tab-tableTransfer').click();
    const tab5Audit = await captureAndAudit(page, 'M17', 'settings_tab5_receipt_voice');
    expect(tab5Audit, JSON.stringify(tab5Audit)).toEqual([]);

    // Tab 6: Menu & Tiêu đề trang (Display Scale + Nav Labels)
    await page.getByRole('tab', { name: /Menu & Tiêu đề trang/i }).click();
    await expect(page.getByTestId('display-scale-panel')).toBeVisible();
    await page.getByTestId('display-scale-global-preset-125').click();
    await expect(page.getByTestId('display-scale-global-value')).toContainText('125%');
    await page.getByTestId('btn-reset-display-scale').click();
    await expect(page.getByTestId('display-scale-global-value')).toContainText('100%');
    const tab6Audit = await captureAndAudit(page, 'M17', 'settings_tab6_nav');
    expect(tab6Audit, JSON.stringify(tab6Audit)).toEqual([]);

    // Tab 7: Thông báo + VoiceAnnouncer + MessageCatalog + ErrorGalleryDialog
    await page.getByRole('tab', { name: /Thông báo/i }).click();
    await expect(page.getByTestId('voice-announcer-settings-card')).toBeVisible();
    await expect(page.getByTestId('message-catalog-editor')).toBeVisible();
    await page.getByTestId('open-error-gallery-btn').click();
    await expect(page.getByTestId('error-gallery-dialog')).toBeVisible();
    await page.getByTestId('error-gallery-audience-guest').click();
    await page.getByTestId('error-gallery-audience-staff').click();
    const errGalleryAudit = await captureAndAudit(page, 'M17', 'settings_error_gallery_dialog');
    expect(errGalleryAudit, JSON.stringify(errGalleryAudit)).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('error-gallery-dialog')).toBeHidden();

    // Mobile 320px Dark audit on /settings
    await page.setViewportSize({ width: 320, height: 568 });
    await setUiTheme(page, 'dark');
    const settings320Dark = await captureAndAudit(page, 'M17', 'settings_mobile320_dark');
    expect(settings320Dark, JSON.stringify(settings320Dark)).toEqual([]);
    await setUiTheme(page, 'light');
  });

  test('M18: AI Assistant Lona — Floating Pet, Contextual Chips, Local NLU Vietnamese Queries, Focus Retention & Mobile 320px + M19: Thermal 80mm LAN/Cash Drawer + Audit History 13 Modules', async ({
    browser,
    page,
  }) => {
    // 1. M19 Security & Hardware checks against Mock TCP Printer (:9191/:9192)
    await clearMockTcpFrames();
    const saCtx = await browser.newContext();
    const saAuth = await apiLoginContext(saCtx, 'superadmin');
    const saHeaders = { Authorization: `Bearer ${saAuth.accessToken}` };

    // Valid ESC/POS text receipt -> 200 & mock TCP captures frame (hasDrawerKick=false)
    const sampleEscPos = Buffer.from('\x1b@HOA DON TEST E2E\n----------------\n\n\n', 'ascii').toString('base64');
    const lanRes = await saCtx.request.post('/api/v1/pos/print/lan-escpos', {
      headers: saHeaders,
      data: { host: '127.0.0.1', port: 9191, payloadBase64: sampleEscPos },
    });
    expect(lanRes.status()).toBe(200);
    const framesAfterPrint = await getMockTcpFrames();
    expect(framesAfterPrint.length).toBeGreaterThanOrEqual(1);
    expect(framesAfterPrint[framesAfterPrint.length - 1]?.hasDrawerKick).toBe(false);

    // Raw ESC p (cash drawer pulse) sent via /pos/print/lan-escpos MUST be rejected 403 even for superadmin!
    const forgedKick = Buffer.from('\x1bp\x00\x19\xfa', 'binary').toString('base64');
    const forgedRes = await saCtx.request.post('/api/v1/pos/print/lan-escpos', {
      headers: saHeaders,
      data: { host: '127.0.0.1', port: 9191, payloadBase64: forgedKick },
    });
    expect(forgedRes.status()).toBe(403);

    // Dedicated Cash Drawer endpoint succeeds for superadmin -> Mock TCP captures ESC p (hasDrawerKick=true)!
    await clearMockTcpFrames();
    const drawerRes = await saCtx.request.post('/api/v1/pos/print/cash-drawer', {
      headers: saHeaders,
      data: { driver: 'LAN_ESCPOS' },
    });
    expect(drawerRes.status()).toBe(200);
    const drawerFrames = await getMockTcpFrames();
    expect(drawerFrames.some((f) => f.hasDrawerKick)).toBe(true);

    // RBAC: adminview has no openCashDrawer grant -> 403
    const avCtx = await browser.newContext();
    const avAuth = await apiLoginContext(avCtx, 'adminview');
    const avHeaders = { Authorization: `Bearer ${avAuth.accessToken}` };
    const avDrawerDeny = await avCtx.request.post('/api/v1/pos/print/cash-drawer', {
      headers: avHeaders,
      data: { driver: 'LAN_ESCPOS' },
    });
    expect(avDrawerDeny.status()).toBe(403);
    await avCtx.close();

    // Unauthenticated AI chat & Audit Logs -> 401
    expect((await page.request.post('/api/v1/ai-assistant/chat', { data: { message: 'Doanh thu' } })).status()).toBe(401);
    expect((await page.request.get('/api/v1/audit-logs?module=POS')).status()).toBe(401);

    // Verify all 13 AuditHistory modules return 200 from API for superadmin
    const auditModules = [
      'RBAC', 'MDM', 'EMPLOYEES', 'SCHEDULES', 'PAYROLL',
      'MENU', 'DISCOUNTS', 'PAYMENT_QR', 'POS', 'INVOICES',
      'INVENTORY', 'CASHFLOW', 'SETTINGS',
    ];
    for (const mod of auditModules) {
      const aRes = await saCtx.request.get(`/api/v1/audit-logs?module=${mod}&page=1&limit=5`, {
        headers: saHeaders,
      });
      expect(aRes.status(), `Audit log query for ${mod}`).toBe(200);
    }
    await saCtx.close();

    // 2. UI Walkthrough for M18 (AI Lona) + M19 (AuditHistoryDrawer across UI pages)
    await page.setViewportSize({ width: 1366, height: 768 });
    await uiLogin(page, 'superadmin');
    await page.goto('/dashboard');
    await expect(page.getByTestId('lona-floating-pet')).toBeVisible();

    // Open Lona Drawer via navbar button -> verify accessible focus inside drawer + input focus retention after reply
    await page.getByTestId('navbar-ai-assistant-btn').click();
    await expect(page.getByTestId('ai-assistant-drawer')).toBeVisible();
    await expect.poll(
      () =>
        page.evaluate(() => {
          const drawer = document.querySelector('[data-testid="ai-assistant-drawer"]');
          return Boolean(drawer && drawer.contains(document.activeElement));
        }),
    ).toBe(true);

    // Open mode dropdown, select Local NLU mode, send Vietnamese operational query
    await page.getByTestId('ai-mode-selector').click();
    await page.getByTestId('ai-mode-option-local').click();
    await page.getByTestId('ai-drawer-input').click();
    await page.getByTestId('ai-drawer-input').fill('Doanh thu hôm nay bao nhiêu?');
    await page.getByTestId('ai-drawer-send-btn').click();
    await expect(page.getByTestId('ai-turn-assistant').first()).toBeVisible({ timeout: 10_000 });

    const firstChip = page.locator('[data-testid^="ai-chip-"]').first();
    if (await firstChip.isVisible({ timeout: 2000 }).catch(() => false)) {
      await firstChip.click();
    }

    // Expand + audit drawer on 1366x768 & 320x568 Dark
    await page.getByTestId('ai-drawer-expand-btn').click();
    const lonaDesktop = await captureAndAudit(page, 'M18', 'lona_drawer_expanded_1366');
    expect(lonaDesktop, JSON.stringify(lonaDesktop)).toEqual([]);
    await page.getByTestId('ai-drawer-reset-btn').click();

    await page.setViewportSize({ width: 320, height: 568 });
    await setUiTheme(page, 'dark');
    const lonaMobile320 = await captureAndAudit(page, 'M18', 'lona_drawer_320_dark');
    expect(lonaMobile320, JSON.stringify(lonaMobile320)).toEqual([]);
    await setUiTheme(page, 'light');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('ai-assistant-drawer')).toBeHidden();

    // 3. M19 AuditHistoryDrawer UI verification on representative module pages & 320px/1366px layout audits
    const auditRoutes = [
      { path: '/rbac', btnText: /Lịch sử thao tác/i },
      { path: '/master-data', btnText: /Lịch sử thao tác/i },
      { path: '/employees', btnText: /Lịch sử thao tác/i },
      { path: '/schedules', btnText: /Lịch sử thao tác/i },
      { path: '/payroll', btnText: /Lịch sử thao tác/i },
      { path: '/menu', btnText: /Lịch sử thao tác/i },
      { path: '/discounts', btnText: /Lịch sử giảm giá/i },
      { path: '/payment-qr', btnText: /Lịch sử xoay vòng QR/i },
      { path: '/pos', btnText: /^Lịch sử$/i },
      { path: '/invoices', btnText: /Lịch sử thao tác/i },
      { path: '/inventory', btnText: /Lịch sử thao tác/i },
      { path: '/cashflow', btnText: /Lịch sử thao tác/i },
      { path: '/settings', btnText: /Lịch sử thao tác/i },
    ];
    await page.setViewportSize({ width: 1366, height: 768 });
    for (const r of auditRoutes) {
      await page.goto(r.path);
      await page.getByRole('button', { name: r.btnText }).first().click();
      await expect(page.getByTestId('audit-action-filter-trigger')).toBeVisible();
      await expect(
        page.getByTestId('audit-record-list').or(page.getByText('Chưa có lịch sử thao tác nào')),
      ).toBeVisible();
      if (r.path === '/settings') {
        const auditDrawerDesk = await captureAndAudit(page, 'M19', 'audit_history_drawer_1366');
        expect(auditDrawerDesk, JSON.stringify(auditDrawerDesk)).toEqual([]);
      }
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('audit-action-filter-trigger')).toBeHidden();
    }

    await page.setViewportSize({ width: 320, height: 568 });
    await page.getByRole('button', { name: /Lịch sử thao tác/i }).first().click();
    await expect(page.getByTestId('audit-action-filter-trigger')).toBeVisible();
    const auditDrawer320 = await captureAndAudit(page, 'M19', 'audit_history_drawer_320');
    expect(auditDrawer320, JSON.stringify(auditDrawer320)).toEqual([]);
  });
});
