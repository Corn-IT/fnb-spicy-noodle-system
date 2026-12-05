import { UserPermissionsSchema, type UserPermissions } from '@fnb/shared';
import { expect, test, type Page } from '@playwright/test';

import { setupMockApi } from './fixtures/api-mock';

async function mockAuthUser(page: Page, user: Record<string, unknown>, token: string) {
  await page.addInitScript((u) => {
    window.localStorage.setItem('fnb-auth', JSON.stringify({ state: { user: u }, version: 0 }));
  }, user);
  await page.route('**/api/v1/auth/refresh', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ accessToken: token, user }),
    });
  });
  await page.route('**/api/v1/auth/me', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ accessToken: token, user }),
    });
  });
}

test.describe('Cấu hình máy in theo thiết bị & phân quyền POS (/pos/printer & /pos/touch/printer)', () => {
  test('trusted cashier configures device printer from POS Desktop, inspects Wi-Fi guide, exports/imports JSON, and second account shares device config', async ({
    page,
  }) => {
    await setupMockApi(page);

    const trustedCashier = {
      id: 21,
      employeeId: 21,
      username: 'thungan1',
      fullName: 'Thu ngân 1',
      avatarUrl: null,
      isSuperAdmin: false,
      permissions: UserPermissionsSchema.parse({
        pos: {
          view: true,
          create: true,
          update: true,
          checkout: true,
          configureDevicePrinter: true,
          openCashDrawer: false,
        },
        settings: { view: false, update: false },
      }),
    };
    await mockAuthUser(page, trustedCashier, 'trusted-cashier-tok');

    // 1. Vào POS Desktop → thấy nút "Máy in thiết bị này" và mở /pos/printer
    await page.goto('/pos', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('pos-unified-screen')).toBeVisible();
    const desktopPrinterBtn = page.getByTestId('pos-desktop-device-printer-btn');
    await expect(desktopPrinterBtn).toBeVisible();
    await desktopPrinterBtn.click();

    await expect(page).toHaveURL(/\/pos\/printer$/);
    await expect(page.getByTestId('desktop-printer-page')).toBeVisible();

    // 2. Đặt tên thiết bị cục bộ và chọn RawBT + xem tab hướng dẫn Wi-Fi
    await page.getByTestId('input-printer-device-label').fill('Quầy lễ tân - iMin D3');
    await expect(page.getByTestId('printer-device-label-badge')).toContainText(
      'Thiết bị: Quầy lễ tân - iMin D3',
    );

    await page.getByTestId('printer-driver-option-RAWBT_USB').click();
    await expect(page.getByTestId('printer-rawbt-usb-config-box')).toBeVisible();
    await page.getByTestId('rawbt-guide-tab-wifi').click();
    const wifiGuide = page.getByTestId('rawbt-guide-panel-wifi');
    await expect(wifiGuide).toBeVisible();
    await expect(wifiGuide).toContainText(/Self-test/i);
    await expect(wifiGuide).toContainText(/2\.4GHz/i);
    await expect(wifiGuide).toContainText(/9100/);

    // 3. Kiểm tra cảnh báo VPS trên LAN_ESCPOS rồi quay lại RAWBT_USB
    await page.getByTestId('printer-driver-option-LAN_ESCPOS').click();
    await expect(page.getByTestId('printer-lan-server-vps-warning')).toContainText(/VPS/i);
    await page.getByTestId('printer-driver-option-RAWBT_USB').click();

    // 4. Xuất JSON (không chứa deviceLabel) & Nhập JSON xem trước
    const downloadPromise = page.waitForEvent('download');
    await page.getByTestId('btn-export-printer-config').click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe('fnb-printer-config.json');
    const downloadStream = await download.createReadStream();
    const chunks: Buffer[] = [];
    for await (const chunk of downloadStream) {
      chunks.push(Buffer.from(chunk));
    }
    const exportedJson = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
      schemaVersion: number;
      config: Record<string, unknown>;
    };
    expect(exportedJson.schemaVersion).toBe(1);
    expect(exportedJson.config.driver).toBe('RAWBT_USB');
    expect('deviceLabel' in exportedJson).toBe(false);
    expect('deviceLabel' in exportedJson.config).toBe(false);

    // Nhập lại với paperWidthDots = 384 → phải mở dialog xem trước rồi mới áp dụng
    const importPayload = {
      schemaVersion: 1,
      config: {
        ...exportedJson.config,
        paperWidthDots: 384,
      },
    };
    await page.getByTestId('input-import-printer-config-file').setInputFiles({
      name: 'backup.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(importPayload), 'utf8'),
    });
    await expect(page.getByTestId('printer-import-preview-dialog')).toBeVisible();
    await expect(page.getByTestId('printer-import-preview-dialog')).toContainText('58mm (384 dots)');
    await page.getByTestId('btn-confirm-import-printer-config').click();
    await expect(page.getByTestId('printer-import-preview-dialog')).toHaveCount(0);
    await expect(page.getByTestId('printer-hardware-status-message')).toContainText(/tên thiết bị trên máy này được giữ nguyên/i);

    // 5. Tài khoản thứ 2 (không có pos.configureDevicePrinter) đăng nhập trên CÙNG trình duyệt/thiết bị:
    //    ẩn nút trên POS Desktop, nhưng /pos/touch/printer vẫn giữ nguyên tên thiết bị & driver RAWBT_USB ở chế độ chỉ xem + in thử.
    const regularCashier = {
      id: 22,
      employeeId: 22,
      username: 'thungan2',
      fullName: 'Thu ngân 2',
      avatarUrl: null,
      isSuperAdmin: false,
      permissions: UserPermissionsSchema.parse({
        pos: {
          view: true,
          create: true,
          update: true,
          checkout: true,
          configureDevicePrinter: false,
          openCashDrawer: false,
        },
        settings: { view: false, update: false },
      }),
    };
    await mockAuthUser(page, regularCashier, 'regular-cashier-tok');

    await page.goto('/pos', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('pos-unified-screen')).toBeVisible();
    await expect(page.getByTestId('pos-desktop-device-printer-btn')).toHaveCount(0);

    await page.goto('/pos/touch/printer', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('touch-printer-page')).toBeVisible();
    await expect(page.getByTestId('printer-device-label-badge')).toContainText(
      'Thiết bị: Quầy lễ tân - iMin D3',
    );
    await expect(page.getByTestId('printer-driver-option-RAWBT_USB')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(page.getByTestId('printer-driver-option-RAWBT_USB')).toBeDisabled();
    await expect(page.getByTestId('btn-export-printer-config')).toBeDisabled();
    await expect(page.getByTestId('btn-test-thermal-print')).toBeEnabled();
  });
});

test.describe('@real RBAC pos.configureDevicePrinter & device printer persistence', () => {
  test.skip(
    process.env.E2E_REAL_ISOLATED !== '1',
    'Requires an isolated seeded database and E2E_REAL_ISOLATED=1',
  );

  test('grants and revokes pos.configureDevicePrinter via real API + PostgreSQL and preserves local device printer config across real login/logout', async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(120_000);
    const password = process.env.E2E_TEST_PASSWORD ?? 'Password@123';
    const adminCtx = await browser.newContext({ baseURL });
    const cashierCtx = await browser.newContext({ baseURL });

    const loginViaApi = async (ctx: typeof adminCtx, username: string) => {
      const res = await ctx.request.post('/api/v1/auth/login', {
        headers: baseURL ? { Origin: new URL(baseURL).origin } : undefined,
        data: { username, password, force: true },
      });
      expect(res.ok(), `login ${username}`).toBeTruthy();
      return (await res.json()) as {
        accessToken: string;
        user: { id: number; permissions: UserPermissions; [key: string]: unknown };
      };
    };

    const adminLogin = await loginViaApi(adminCtx, 'superadmin');
    const adminHeaders = { Authorization: `Bearer ${adminLogin.accessToken}` };

    const usersRes = await adminCtx.request.get('/api/v1/users?limit=50', {
      headers: adminHeaders,
    });
    expect(usersRes.ok()).toBeTruthy();
    const usersJson = (await usersRes.json()) as {
      items: Array<{ id: number; username: string; permissions: UserPermissions }>;
    };
    const cashierRecord = usersJson.items.find((u) => u.username === 'thungan');
    expect(cashierRecord).toBeTruthy();
    const originalPermissions = UserPermissionsSchema.parse(cashierRecord!.permissions);

    try {
      // 1. Grant pos.configureDevicePrinter = true to thungan in real PostgreSQL
      const grantedPermissions: UserPermissions = {
        ...originalPermissions,
        pos: {
          ...originalPermissions.pos,
          configureDevicePrinter: true,
        },
      };
      const grantRes = await adminCtx.request.put(`/api/v1/users/${cashierRecord!.id}/permissions`, {
        headers: adminHeaders,
        data: { permissions: grantedPermissions },
      });
      expect(grantRes.ok(), await grantRes.text()).toBeTruthy();

      // 2. thungan logs in via real API/UI on cashierCtx, configures device printer on /pos/printer
      const cashierPage = await cashierCtx.newPage();
      await cashierPage.goto('/login');
      await cashierPage.locator('#login-username').fill('thungan');
      await cashierPage.locator('#login-password').fill(password);
      await cashierPage.getByRole('button', { name: 'Đăng nhập Quầy POS' }).click();
      await expect(cashierPage).toHaveURL(/\/pos/);
      await expect(cashierPage.getByTestId('pos-unified-screen')).toBeVisible();

      const printerBtn = cashierPage.getByTestId('pos-desktop-device-printer-btn');
      await expect(printerBtn).toBeVisible();
      await printerBtn.click();
      await expect(cashierPage).toHaveURL(/\/pos\/printer$/);
      await expect(cashierPage.getByTestId('desktop-printer-page')).toBeVisible();

      await cashierPage.getByTestId('input-printer-device-label').fill('Quầy Real E2E');
      await cashierPage.getByTestId('printer-driver-option-RAWBT_USB').click();
      await cashierPage.getByTestId('rawbt-guide-tab-wifi').click();
      await expect(cashierPage.getByTestId('rawbt-guide-panel-wifi')).toContainText(/9100/);

      // 3. Superadmin logs into the SAME browser context (cashierCtx) after thungan logs out -> local device config persists
      await cashierPage.locator('[data-navbar-item="user-avatar-dropdown"]').click();
      await cashierPage.getByRole('menuitem', { name: 'Đăng xuất' }).click();
      await expect(cashierPage).toHaveURL(/\/login$/);

      await cashierPage.locator('#login-username').fill('superadmin');
      await cashierPage.locator('#login-password').fill(password);
      await cashierPage.getByRole('button', { name: 'Đăng nhập Quầy POS' }).click();
      await expect(cashierPage).toHaveURL(/\/pos/);

      await cashierPage.getByTestId('pos-desktop-device-printer-btn').click();
      await expect(cashierPage).toHaveURL(/\/pos\/printer$/);
      await expect(cashierPage.getByTestId('printer-device-label-badge')).toContainText(
        'Thiết bị: Quầy Real E2E',
      );
      await expect(cashierPage.getByTestId('printer-driver-option-RAWBT_USB')).toHaveAttribute(
        'aria-pressed',
        'true',
      );

      // 4. Logout superadmin on cashierPage first (single-session), revoke pos.configureDevicePrinter = false in PostgreSQL, then thungan logs back in
      await cashierPage.locator('[data-navbar-item="user-avatar-dropdown"]').click();
      await cashierPage.getByRole('menuitem', { name: 'Đăng xuất' }).click();
      await expect(cashierPage).toHaveURL(/\/login$/);

      const revokeAdmin = await loginViaApi(adminCtx, 'superadmin');
      const revokeRes = await adminCtx.request.put(`/api/v1/users/${cashierRecord!.id}/permissions`, {
        headers: { Authorization: `Bearer ${revokeAdmin.accessToken}` },
        data: { permissions: originalPermissions },
      });
      expect(revokeRes.ok(), await revokeRes.text()).toBeTruthy();

      await cashierPage.locator('#login-username').fill('thungan');
      await cashierPage.locator('#login-password').fill(password);
      await cashierPage.getByRole('button', { name: 'Đăng nhập Quầy POS' }).click();
      await expect(cashierPage).toHaveURL(/\/pos/);
      await expect(cashierPage.getByTestId('pos-unified-screen')).toBeVisible();
      await expect(cashierPage.getByTestId('pos-desktop-device-printer-btn')).toHaveCount(0);

      await cashierPage.goto('/pos/touch/printer');
      await expect(cashierPage.getByTestId('printer-device-label-badge')).toContainText(
        'Thiết bị: Quầy Real E2E',
      );
      await expect(cashierPage.getByTestId('printer-driver-option-RAWBT_USB')).toBeDisabled();
    } finally {
      // Restore original thungan permissions in PostgreSQL
      const restoreAdmin = await loginViaApi(adminCtx, 'superadmin');
      await adminCtx.request.put(`/api/v1/users/${cashierRecord!.id}/permissions`, {
        headers: { Authorization: `Bearer ${restoreAdmin.accessToken}` },
        data: { permissions: originalPermissions },
      });
      await Promise.all([adminCtx.close(), cashierCtx.close()]);
    }
  });
});
