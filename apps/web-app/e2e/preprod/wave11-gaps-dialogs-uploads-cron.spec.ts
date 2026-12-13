import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { expect, test, type Page } from '@playwright/test';
import {
  DEFAULT_QR_REMINDER_CONFIG,
  DEFAULT_STORE_SETTINGS,
  serializeQrReminderConfig,
} from '@fnb/shared';
import {
  apiLoginContext,
  captureAndAudit,
  uiLogin,
} from '../utils/real-stack-helpers';

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i]!;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

/** Synthesizes a valid RGBA PNG buffer in pure Node without external binaries. */
function makeSolidPngBuffer(width = 128, height = 128): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const rowSize = 1 + width * 4;
  const raw = Buffer.alloc(rowSize * height);
  for (let y = 0; y < height; y += 1) {
    const offset = y * rowSize;
    raw[offset] = 0;
    for (let x = 0; x < width; x += 1) {
      const px = offset + 1 + x * 4;
      raw[px] = 220;
      raw[px + 1] = 38;
      raw[px + 2] = 38;
      raw[px + 3] = 255;
    }
  }
  const compressed = zlib.deflateSync(raw);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', compressed),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function runIsolatedLabSql(sql: string): string {
  const databaseUrl = process.env.FNB_E2E_ISOLATED_DATABASE_URL;
  if (process.env.E2E_REAL_ISOLATED !== '1' || !databaseUrl) {
    throw new Error('Wave 11C needs the connection URL of its isolated loopback database.');
  }
  const url = new URL(databaseUrl);
  if (url.protocol !== 'postgresql:' || url.hostname !== '127.0.0.1' || url.pathname !== '/fnb_pos_e2e_audit') {
    throw new Error('Wave 11C refuses to modify any database outside its isolated loopback lab.');
  }
  url.search = '';
  return execFileSync('psql', [url.toString(), '-t', '-A', '-c', sql], { encoding: 'utf8' });
}

async function navigateSpa(page: Page, targetRoute: string): Promise<void> {
  await page.evaluate((p) => {
    window.history.pushState({}, '', p);
    window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
  }, targetRoute);
  await page.waitForFunction((p) => window.location.pathname === p, targetRoute, { timeout: 10_000 });
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.waitForTimeout(200);
}

test.describe('Wave 11 — Binary Uploads, Untouched UI Dialogs/Sheets, Cron Auto-Cancel, Web Push & Lona Edge', () => {
  test('11A: Binary uploads (/profile AvatarCropDialog, /settings Logo & Favicon, /menu Export -> Real .xlsx Import)', async ({
    page,
  }, testInfo) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1366, height: 768 });
    await uiLogin(page, 'superadmin');

    const pngPath = testInfo.outputPath('wave11-sample.png');
    fs.writeFileSync(pngPath, makeSolidPngBuffer(128, 128));

    // 1. /profile -> AvatarCropDialog -> upload -> verify public/avatars & persistence -> delete
    await navigateSpa(page, '/profile');
    await expect(page.getByTestId('profile-avatar-upload-btn')).toBeVisible();
    await page.getByTestId('profile-avatar-file-input').setInputFiles(pngPath);
    const cropDialog = page.getByTestId('avatar-crop-dialog');
    await expect(cropDialog).toBeVisible();
    await page.getByTestId('avatar-crop-zoom-slider').fill('1.3');
    const cropViolations = await captureAndAudit(page, 'W11', 'avatar_crop_dialog_1366');
    expect(cropViolations, JSON.stringify(cropViolations)).toEqual([]);

    const avatarUploadRes = page.waitForResponse(
      (res) => res.url().includes('/api/v1/profile/avatar') && res.request().method() === 'PUT',
    );
    await page.getByTestId('avatar-crop-save-btn').click();
    const avatarRes = await avatarUploadRes;
    expect(avatarRes.status()).toBe(200);
    await expect(page.getByTestId('profile-avatar-img')).toBeVisible();
    const avatarSrc = await page.getByTestId('profile-avatar-img').getAttribute('src');
    expect(avatarSrc).toContain('/api/v1/public/avatars/');
    const avatarImgRes = await page.request.get(avatarSrc!);
    expect(avatarImgRes.status()).toBe(200);

    await page.getByTestId('profile-avatar-delete-btn').click();
    await expect(page.getByTestId('profile-avatar-initials')).toBeVisible();

    // 2. /settings -> Logo & Favicon file upload -> verify public/store-assets -> delete
    await navigateSpa(page, '/settings');
    await page.getByRole('tab', { name: /Logo & Favicon/i }).click();
    await expect(page.getByTestId('asset-upload-btn-logo')).toBeVisible();

    const logoPutPromise = page.waitForResponse(
      (res) => res.url().includes('/api/v1/settings/assets/logo') && res.request().method() === 'PUT',
    );
    await page.getByTestId('asset-file-input-logo').setInputFiles(pngPath);
    expect((await logoPutPromise).status()).toBe(200);
    await expect(page.getByTestId('asset-delete-btn-logo')).toBeVisible();

    const faviconPutPromise = page.waitForResponse(
      (res) => res.url().includes('/api/v1/settings/assets/favicon') && res.request().method() === 'PUT',
    );
    await page.getByTestId('asset-file-input-favicon').setInputFiles(pngPath);
    expect((await faviconPutPromise).status()).toBe(200);
    await expect(page.getByTestId('asset-delete-btn-favicon')).toBeVisible();

    const logoAssetRes = await page.request.get('/api/v1/public/store-assets/logo');
    expect(logoAssetRes.status()).toBe(200);
    const faviconAssetRes = await page.request.get('/api/v1/public/store-assets/favicon');
    expect(faviconAssetRes.status()).toBe(200);

    const storeAssetsAudit = await captureAndAudit(page, 'W11', 'store_assets_uploaded_1366');
    expect(storeAssetsAudit, JSON.stringify(storeAssetsAudit)).toEqual([]);

    await page.getByTestId('asset-delete-btn-logo').click();
    await page.getByTestId('asset-delete-btn-favicon').click();

    // 3. /menu -> export real .xlsx -> feed into import-menu-excel-input -> confirm sync
    await navigateSpa(page, '/menu');
    await expect(page.getByTestId('export-menu-excel-btn')).toBeEnabled();
    const downloadPromise = page.waitForEvent('download');
    await page.getByTestId('export-menu-excel-btn').click();
    const download = await downloadPromise;
    const exportedXlsx = testInfo.outputPath(download.suggestedFilename() || 'menu-export.xlsx');
    await download.saveAs(exportedXlsx);

    await page.getByTestId('import-menu-excel-input').setInputFiles(exportedXlsx);
    await expect(page.getByTestId('import-menu-excel-dialog')).toBeVisible();
    const importDialogAudit = await captureAndAudit(page, 'W11', 'import_menu_excel_dialog');
    expect(importDialogAudit, JSON.stringify(importDialogAudit)).toEqual([]);

    const importApiPromise = page.waitForResponse(
      (res) => res.url().includes('/api/v1/menu/products/import-excel') && res.request().method() === 'POST',
    );
    await page.getByTestId('confirm-import-menu-excel-btn').click();
    expect([200, 201]).toContain((await importApiPromise).status());
    await expect(page.getByTestId('import-menu-excel-dialog')).toHaveCount(0);
  });

  test('11B: Untouched UI dialogs, sheets, popovers & table controls across Desktop, Touch & Guest QR', async ({
    browser,
    page,
  }, testInfo) => {
    test.setTimeout(120_000);
    const adminCtx = await browser.newContext();
    const adminAuth = await apiLoginContext(adminCtx, 'admin');
    const adminHeaders = { Authorization: `Bearer ${adminAuth.accessToken}` };

    const posLookupRes = await adminCtx.request.get('/api/v1/mdm/lookup?category=POSITION', {
      headers: adminHeaders,
    });
    const specLookupRes = await adminCtx.request.get('/api/v1/mdm/lookup?category=SPECIALTY', {
      headers: adminHeaders,
    });
    expect(posLookupRes.ok()).toBeTruthy();
    expect(specLookupRes.ok()).toBeTruthy();
    const posItems = (await posLookupRes.json()) as Array<{ id: number }>;
    const specItems = (await specLookupRes.json()) as Array<{ id: number }>;
    const posId = posItems[0]?.id;
    const specId = specItems[0]?.id;
    expect(posId).toBeTruthy();
    expect(specId).toBeTruthy();

    // Create temporary employee & inventory batch to test Edit/Delete modals safely without breaking fixtures
    const empCreateRes = await adminCtx.request.post('/api/v1/employees', {
      headers: adminHeaders,
      data: {
        fullName: 'Nhân Viên Xoá Vĩnh Viễn',
        phone: '0909888777',
        positionId: posId,
        specialtyId: specId,
      },
    });
    expect(empCreateRes.ok(), await empCreateRes.text()).toBeTruthy();
    const createdEmp = (await empCreateRes.json()) as { id: number };

    const invCreateRes = await adminCtx.request.post('/api/v1/inventory-imports', {
      headers: adminHeaders,
      data: {
        importDate: new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }),
        paymentSource: 'EXTERNAL',
        supplierName: 'NCC E2E Wave 11',
        items: [{ ingredientName: 'Sa tế Wave 11', unitName: 'Hũ', unitPrice: 45000, quantity: 2 }],
      },
    });
    expect(invCreateRes.ok(), await invCreateRes.text()).toBeTruthy();
    const createdInv = (await invCreateRes.json()) as { items?: Array<{ id: number }>; created?: Array<{ id: number }> } | Array<{ id: number }>;
    const invListRes = await adminCtx.request.get('/api/v1/inventory-imports?limit=20', { headers: adminHeaders });
    const invListJson = (await invListRes.json()) as { items: Array<{ id: number; itemNameSnapshot: string }> };
    const importItemId =
      (Array.isArray(createdInv) ? createdInv[0]?.id : (createdInv.items?.[0]?.id ?? createdInv.created?.[0]?.id)) ??
      invListJson.items.find((r) => r.itemNameSnapshot.includes('Sa tế'))?.id ??
      invListJson.items[0]!.id;

    // Fetch tables for QR token & modifier product
    const gridData = (await (await adminCtx.request.get('/api/v1/pos/tables', { headers: adminHeaders })).json()) as {
      tables: Array<{ id: number; qrToken: string }>;
    };
    const qrToken = gridData.tables[1]!.qrToken;

    await page.setViewportSize({ width: 1366, height: 768 });
    await uiLogin(page, 'superadmin');

    // 1. MobileAlerts popover (Loa & Push)
    await page.getByTestId('mobile-alerts-menu-trigger').click();
    await expect(page.getByTestId('mobile-alerts-popover')).toBeVisible();
    await expect(page.getByTestId('mobile-alerts-socket-status')).toBeVisible();
    const alertPopAudit = await captureAndAudit(page, 'W11', 'mobile_alerts_popover_1366');
    expect(alertPopAudit, JSON.stringify(alertPopAudit)).toEqual([]);
    await page.keyboard.press('Escape');

    // 2. Desktop /pos: ProductOptionsDialog + TableManageDialog ZIP/QuickQR + QrCardQuickDialog
    await navigateSpa(page, '/pos');
    await expect(page.getByTestId('table-card-1')).toBeVisible();
    await page.getByTestId('table-card-1').click();
    await page.getByTestId('pos-tab-menu').click();

    // Pick a product with modifierGroups (prefer one with required group + substitution if available)
    const menuRes = await adminCtx.request.get('/api/v1/menu/products', { headers: adminHeaders });
    expect(menuRes.ok()).toBeTruthy();
    const menuRaw = (await menuRes.json()) as
      | Array<{
          id: number;
          name: string;
          modifierGroups: Array<{
            id: number;
            isRequired?: boolean;
            modifiers: Array<{ id: number; isAvailable: boolean }>;
          }>;
        }>
      | {
          items?: Array<{
            id: number;
            name: string;
            modifierGroups: Array<{
              id: number;
              isRequired?: boolean;
              modifiers: Array<{ id: number; isAvailable: boolean }>;
            }>;
          }>;
          products?: Array<{
            id: number;
            name: string;
            modifierGroups: Array<{
              id: number;
              isRequired?: boolean;
              modifiers: Array<{ id: number; isAvailable: boolean }>;
            }>;
          }>;
        };
    const productList = Array.isArray(menuRaw) ? menuRaw : (menuRaw.items ?? menuRaw.products ?? []);
    const modProd = productList.find((p) => p.modifierGroups.length > 0)!;
    expect(modProd).toBeTruthy();
    await page.getByTestId(`pos-menu-product-${modProd.id}`).click();
    await expect(page.getByTestId('pos-modifier-modal')).toBeVisible();
    for (const grp of modProd.modifierGroups) {
      const firstAvail = grp.modifiers.find((m) => m.isAvailable !== false);
      if (grp.isRequired && firstAvail) {
        const optBtn = page.getByTestId(`pos-mod-option-${firstAvail.id}`);
        if ((await optBtn.getAttribute('aria-pressed')) !== 'true') {
          await optBtn.click();
        }
      }
    }
    await page.getByTestId('pos-item-note-input').fill('Không hành lá Wave 11');
    const modModalAudit = await captureAndAudit(page, 'W11', 'desktop_product_options_dialog');
    expect(modModalAudit, JSON.stringify(modModalAudit)).toEqual([]);
    await page.getByTestId('pos-confirm-modifier-btn').click();
    await expect(page.getByTestId('pos-modifier-modal')).toHaveCount(0);

    // TableManageDialog -> Download all QR ZIP + Open QrCardQuickDialog
    await page.getByTestId('pos-tab-tables').click();
    await page.getByTestId('open-table-manager-btn').click();
    await expect(page.getByTestId('download-all-qr-zip-btn')).toBeEnabled();
    const zipDlPromise = page.waitForEvent('download');
    await page.getByTestId('download-all-qr-zip-btn').click();
    const zipDl = await zipDlPromise;
    expect(zipDl.suggestedFilename()).toContain('.zip');

    await page.getByTestId('open-qr-template-customizer-btn').click();
    await expect(page.getByTestId('qr-card-quick-dialog')).toBeVisible();
    const qrQuickAudit = await captureAndAudit(page, 'W11', 'qr_card_quick_dialog_1366');
    expect(qrQuickAudit, JSON.stringify(qrQuickAudit)).toEqual([]);
    await page.getByTestId('qr-card-quick-save-btn').click();
    await expect(page.getByTestId('qr-card-quick-dialog')).toHaveCount(0);
    await page.keyboard.press('Escape');

    // 3. Touch /pos/touch -> open Table -> quick add non-modifier item & submit live order -> TouchActionSheet (`touch-more-sheet`)
    await page.setViewportSize({ width: 1024, height: 600 });
    await navigateSpa(page, '/pos/touch');
    await page.getByTestId('touch-table-card-1').click();
    const simpleTouchProd = productList.find((p) => p.modifierGroups.length === 0) ?? modProd;
    await page.getByTestId(`touch-product-${simpleTouchProd.id}`).click();
    await page.getByTestId('touch-submit-draft').click();
    await expect(page.getByTestId('touch-more-actions')).toBeVisible({ timeout: 10_000 });
    await page.getByTestId('touch-more-actions').click();
    await expect(page.getByTestId('touch-more-sheet')).toBeVisible();
    const touchSheetAudit = await captureAndAudit(page, 'W11', 'touch_action_sheet_1024x600');
    expect(touchSheetAudit, JSON.stringify(touchSheetAudit)).toEqual([]);
    await page.keyboard.press('Escape');
    await page.evaluate(async () => {
      if (document.fullscreenElement && document.exitFullscreen) {
        await document.exitFullscreen().catch(() => {});
      }
    });

    // 4. Cashflow -> DefaultBudgetDialog
    await page.setViewportSize({ width: 1366, height: 768 });
    await navigateSpa(page, '/cashflow');
    await expect(page.getByTestId('open-default-budget-btn')).toBeVisible();
    await page.getByTestId('open-default-budget-btn').click();
    await expect(page.getByTestId('default-budget-dialog')).toBeVisible();
    await page.getByTestId('default-budget-input').fill('2500000');
    const budgetAudit = await captureAndAudit(page, 'W11', 'default_budget_dialog_1366');
    expect(budgetAudit, JSON.stringify(budgetAudit)).toEqual([]);
    await page.getByTestId('save-default-budget-btn').click();
    await expect(page.getByTestId('default-budget-dialog')).toHaveCount(0);

    // 5. Payroll -> edit-payroll modal UI
    await navigateSpa(page, '/payroll');
    const editPayrollBtn = page.locator('[data-testid^="edit-payroll-btn-"]').first();
    await expect(editPayrollBtn).toBeVisible();
    await editPayrollBtn.click();
    await expect(page.getByTestId('edit-payroll-adjustment')).toBeVisible();
    await page.getByTestId('edit-payroll-adjustment').fill('50000');
    await page.getByTestId('edit-payroll-note').fill('Thưởng Wave 11 UI');
    const payrollDialogAudit = await captureAndAudit(page, 'W11', 'payroll_edit_dialog_1366');
    expect(payrollDialogAudit, JSON.stringify(payrollDialogAudit)).toEqual([]);
    await page.getByRole('button', { name: 'Lưu bảng lương' }).click();
    await expect(page.getByTestId('edit-payroll-adjustment')).toHaveCount(0);

    // 6. Inventory -> EditInventoryImportDialog + Delete Confirmation Dialog + BaseTable Mobile Toggle
    await navigateSpa(page, '/inventory');
    await page.getByTestId(`edit-import-btn-${importItemId}`).click();
    await expect(page.getByTestId('edit-import-dialog')).toBeVisible();
    await page.getByTestId('edit-import-price-input').fill('50000');
    await page.getByTestId('edit-import-note-input').fill('Đã sửa Wave 11 UI');
    const editInvAudit = await captureAndAudit(page, 'W11', 'edit_inventory_import_dialog_1366');
    expect(editInvAudit, JSON.stringify(editInvAudit)).toEqual([]);
    await page.getByRole('button', { name: 'Lưu thay đổi' }).click();
    await expect(page.getByTestId('edit-import-dialog')).toHaveCount(0);

    await page.getByTestId(`delete-import-btn-${importItemId}`).click();
    await expect(page.getByTestId('confirm-delete-import-btn')).toBeVisible();
    await page.getByTestId('confirm-delete-import-btn').click();
    await expect(page.getByTestId('confirm-delete-import-btn')).toHaveCount(0);

    // Check BaseTable mobile card/table view toggle at 390px
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByTestId('base-table-view-toggle')).toBeVisible();
    await page.getByTestId('base-table-view-toggle').click();
    await page.getByTestId('base-table-view-toggle').click();
    const mobileToggleAudit = await captureAndAudit(page, 'W11', 'inventory_mobile_toggle_390');
    expect(mobileToggleAudit, JSON.stringify(mobileToggleAudit)).toEqual([]);

    // 7. Employees -> soft delete + >=30d backdate in isolated DB -> DeleteEmployeeDialog UI
    await page.setViewportSize({ width: 1366, height: 768 });
    await adminCtx.request.delete(`/api/v1/employees/${createdEmp.id}`, { headers: adminHeaders });
    runIsolatedLabSql(`UPDATE employees SET deleted_at = NOW() - INTERVAL '31 days' WHERE id = ${createdEmp.id};`);
    await navigateSpa(page, '/employees');
    await page.getByTestId('employee-status-filter').selectOption('inactive');
    await expect(page.getByTestId(`delete-employee-btn-${createdEmp.id}`)).toBeEnabled();
    await page.getByTestId(`delete-employee-btn-${createdEmp.id}`).click();
    await expect(page.getByTestId('delete-employee-dialog')).toBeVisible();
    const delEmpAudit = await captureAndAudit(page, 'W11', 'delete_employee_30d_dialog_1366');
    expect(delEmpAudit, JSON.stringify(delEmpAudit)).toEqual([]);
    await page.getByTestId('confirm-delete-employee-btn').click();
    await expect(page.getByTestId('delete-employee-dialog')).toHaveCount(0);

    // 8. Guest QR -> Place order -> Open QrPlacedOrdersSheet (`qr-placed-orders-sheet`)
    const guestCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const guestPage = await guestCtx.newPage();
    await guestPage.goto(`/q/${qrToken}`);
    await expect(guestPage.getByTestId('qr-product-grid')).toBeVisible();
    await guestPage.locator('[data-testid^="qr-product-card-"]').first().click();
    const modSheet = guestPage.getByTestId('modifier-selector-sheet');
    if (await modSheet.isVisible({ timeout: 1500 }).catch(() => false)) {
      const firstReqOpt = guestPage.locator('[data-testid^="modifier-option-"]').first();
      if (await firstReqOpt.isVisible().catch(() => false)) {
        await firstReqOpt.click();
      }
      await guestPage.getByTestId('confirm-modifier-btn').click();
    }
    await expect(guestPage.getByTestId('qr-submit-order-btn')).toBeEnabled();
    await guestPage.getByTestId('qr-submit-order-btn').click();
    await expect(guestPage.getByTestId('qr-placed-orders-bar')).toBeVisible({ timeout: 10_000 });
    await guestPage.getByTestId('qr-placed-orders-bar').click();
    await expect(guestPage.getByTestId('qr-placed-orders-sheet')).toBeVisible();
    const placedAudit = await captureAndAudit(guestPage, 'W11', 'qr_placed_orders_sheet_390');
    expect(placedAudit, JSON.stringify(placedAudit)).toEqual([]);

    await guestCtx.close();
    await adminCtx.close();
    expect(testInfo.errors).toEqual([]);
  });

  test('11C: QrAutoCancelService Cron (expired PENDING QR), Web Push /pos/push/* + SW/Manifest & AI Lona Edge Toggles', async ({
    browser,
    page,
  }) => {
    test.setTimeout(90_000);
    const adminCtx = await browser.newContext();
    const adminAuth = await apiLoginContext(adminCtx, 'admin');
    const adminHeaders = { Authorization: `Bearer ${adminAuth.accessToken}` };

    // 1. Web Push endpoints (/api/v1/pos/push/*) & PWA static files (/sw.js, /manifest.webmanifest)
    const vapidRes = await adminCtx.request.get('/api/v1/pos/push/vapid-public-key', { headers: adminHeaders });
    expect(vapidRes.status()).toBe(200);
    const vapidBody = (await vapidRes.json()) as { publicKey: string };
    expect(vapidBody.publicKey.length).toBeGreaterThan(20);

    const badPushRes = await adminCtx.request.post('/api/v1/pos/push/subscriptions', {
      headers: adminHeaders,
      data: {
        endpoint: 'https://evil.untrusted.example.com/push/123',
        keys: { p256dh: 'B'.repeat(40), auth: 'A'.repeat(16) },
      },
    });
    expect([400, 422]).toContain(badPushRes.status());

    const trustedEndpoint = `https://fcm.googleapis.com/fcm/send/w11-e2e-${Date.now()}`;
    const regRes = await adminCtx.request.post('/api/v1/pos/push/subscriptions', {
      headers: adminHeaders,
      data: {
        endpoint: trustedEndpoint,
        keys: { p256dh: 'B'.repeat(65), auth: 'A'.repeat(22) },
        deviceLabel: 'Playwright Wave 11 Device',
      },
    });
    expect(regRes.status()).toBe(200);

    const statusRes = await adminCtx.request.get(
      `/api/v1/pos/push/subscriptions/status?endpoint=${encodeURIComponent(trustedEndpoint)}`,
      { headers: adminHeaders },
    );
    expect(statusRes.status()).toBe(200);
    const statusJson = (await statusRes.json()) as { subscribed: boolean; activeCount: number };
    expect(statusJson.subscribed).toBe(true);
    expect(statusJson.activeCount).toBeGreaterThanOrEqual(1);

    const unregRes = await adminCtx.request.delete('/api/v1/pos/push/subscriptions', {
      headers: adminHeaders,
      data: { endpoint: trustedEndpoint },
    });
    expect(unregRes.status()).toBe(200);

    // PWA SW & Manifest HTTP checks
    const swRes = await adminCtx.request.get('/sw.js');
    expect(swRes.status()).toBe(200);
    expect(await swRes.text()).toContain('push');
    const manifestRes = await adminCtx.request.get('/manifest.webmanifest');
    expect(manifestRes.status()).toBe(200);
    const manifestJson = (await manifestRes.json()) as { name?: string; display?: string };
    expect(manifestJson.display).toBe('standalone');

    // 2. QrAutoCancelService real cron (10s sweep): submit Guest QR order -> backdate created_at -> verify auto-void & table released
    const curSettings = (await (await adminCtx.request.get('/api/v1/settings', { headers: adminHeaders })).json()) as {
      updatedAt: string | null;
    };
    const reminderConfigStr = serializeQrReminderConfig({
      ...DEFAULT_QR_REMINDER_CONFIG,
      autoCancelEnabled: true,
      autoCancelMinutes: 5,
    });
    await adminCtx.request.put('/api/v1/settings', {
      headers: adminHeaders,
      data: {
        ...DEFAULT_STORE_SETTINGS,
        expectedUpdatedAt: curSettings.updatedAt,
        messages: {
          'pos.voice.reminderConfig': { title: reminderConfigStr },
        },
      },
    });

    const tablesRes = (await (await adminCtx.request.get('/api/v1/pos/tables', { headers: adminHeaders })).json()) as {
      tables: Array<{ id: number; qrToken: string; status: string }>;
    };
    const freeTable = tablesRes.tables.find((t) => t.status === 'AVAILABLE') ?? tablesRes.tables[4]!;
    const menuRes = (await (await adminCtx.request.get(`/api/v1/public/menu?token=${freeTable.qrToken}`)).json()) as {
      products: Array<{ id: number; modifierGroups: unknown[] }>;
    };
    const simpleProd = menuRes.products.find((p) => p.modifierGroups.length === 0) ?? menuRes.products[0]!;

    const qrOrderRes = await adminCtx.request.post('/api/v1/public/orders/qr', {
      data: {
        qrToken: freeTable.qrToken,
        items: [{ productId: simpleProd.id, quantity: 1 }],
      },
    });
    expect(qrOrderRes.ok(), await qrOrderRes.text()).toBeTruthy();
    const createdQr = (await qrOrderRes.json()) as { orderId: number };

    // Confirm table became PENDING, then backdate created_at beyond autoCancelMinutes (5m -> 30m ago)
    runIsolatedLabSql(
      `UPDATE orders SET created_at = NOW() - INTERVAL '30 minutes' WHERE id = ${createdQr.orderId};`,
    );

    // Poll POS tables until QrAutoCancelService 10s interval sweeps it back to AVAILABLE (<= 16s)
    await expect
      .poll(
        async () => {
          const tRes = (await (
            await adminCtx.request.get('/api/v1/pos/tables', { headers: adminHeaders })
          ).json()) as { tables: Array<{ id: number; status: string }> };
          return tRes.tables.find((t) => t.id === freeTable.id)?.status;
        },
        { timeout: 18_000, intervals: [1000, 1500, 2000] },
      )
      .toBe('AVAILABLE');

    const dbStatus = runIsolatedLabSql(`SELECT status FROM orders WHERE id = ${createdQr.orderId};`).trim();
    expect(dbStatus).toBe('VOIDED');

    // 3. AI Lona Edge Toggles (/settings default tab 'Thông tin quán' -> ai-toggle-pet + ai-toggle-both-off-warning)
    await page.setViewportSize({ width: 1366, height: 768 });
    await uiLogin(page, 'superadmin');
    await navigateSpa(page, '/settings');
    await expect(page.getByTestId('ai-toggle-pet')).toBeVisible();
    await page.getByTestId('ai-toggle-pet').click();

    // Disable both Local & Gemini engines -> warning banner appears inline immediately
    await page.getByTestId('ai-toggle-local').click();
    const geminiToggle = page.getByTestId('ai-toggle-gemini');
    if ((await geminiToggle.getAttribute('aria-checked')) === 'true') {
      await geminiToggle.click();
    }
    await expect(page.getByTestId('ai-toggle-both-off-warning')).toBeVisible();
    const lonaEdgeAudit = await captureAndAudit(page, 'W11', 'lona_ai_both_off_warning_1366');
    expect(lonaEdgeAudit, JSON.stringify(lonaEdgeAudit)).toEqual([]);

    // Restore Lona Local & Pet (unsaved draft stays clean on leave or re-toggled)
    await page.getByTestId('ai-toggle-local').click();
    await page.getByTestId('ai-toggle-pet').click();

    await adminCtx.close();
  });
});
