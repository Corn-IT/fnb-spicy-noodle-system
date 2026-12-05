import * as path from 'node:path';
import { DEFAULT_STORE_SETTINGS } from '@fnb/shared';
import { expect, test, type Page, type TestInfo } from '@playwright/test';

import { setupMockApi } from './fixtures/api-mock';
import { auditPageLayout16 } from './utils/layout-assertions';
import { setUiTheme } from './utils/real-stack-helpers';

const CAPTURE_DIR = process.env.E2E_CAPTURE_DIR?.trim() ?? '';

async function maybeShot(page: Page, testInfo: TestInfo, filename: string): Promise<void> {
  if (!CAPTURE_DIR) return;
  await page.screenshot({
    path: path.join(CAPTURE_DIR, `${testInfo.project.name}_${filename}`),
    fullPage: true,
  });
}

async function applyTheme(page: Page, theme: 'light' | 'dark'): Promise<void> {
  await setUiTheme(page, theme);
  await page.waitForTimeout(250);
}

test.describe('Error Screens — Responsive, WCAG AA Contrast & Functional Verification (Wave 18D)', () => {
  test('renders Guest QR short /q/* 404, Network Error, Wi-Fi Lock & GPS Lock cleanly on 320x568 Light/Dark and 768x1024', async ({
    page,
  }, testInfo) => {
    // 1. Short /q/* 404 Not Found with long unbroken URL + expanded Technical Details (320x568 Dark)
    await page.setViewportSize({ width: 320, height: 568 });
    await setupMockApi(page, {
      authenticated: false,
      storeSettingsOverride: {
        defaultTheme: 'dark',
        qr: { ...DEFAULT_STORE_SETTINGS.qr, theme: 'dark' },
      },
    });
    await page.goto('/q/duong-dan-sai-rat-dai-khong-co-dau-cach-1234567890/extra');

    const notFound = page.getByTestId('not-found-page');
    await expect(notFound).toBeVisible();
    await expect(notFound).toHaveAttribute('data-error-key', '404');
    await expect(notFound).toContainText('Đường dẫn QR bàn bạn mở không hợp lệ hoặc thiếu mã bàn.');
    await expect(notFound).not.toContainText('hệ thống POS');
    await expect(page.getByTestId('error-home-btn')).toHaveCount(0);
    await expect(page.getByTestId('error-back-btn')).toHaveCount(0);

    await page.getByTestId('error-tech-details-toggle').click();
    await expect(page.getByTestId('error-tech-details-panel')).toBeVisible();
    await applyTheme(page, 'dark');
    expect(await auditPageLayout16(page)).toEqual([]);
    await maybeShot(page, testInfo, 'guest-q-404-320-dark.png');

    // 2. Guest QR Network Error on /q/:token (320x568 Light) — must show NETWORK_ERROR, not 404
    await page.route('**/api/v1/public/menu*', (route) => route.abort('failed'));
    await page.goto(`/q/${'a'.repeat(64)}`);

    const guestNetErr = page.getByTestId('qr-order-error-screen');
    await expect(guestNetErr).toBeVisible();
    await expect(guestNetErr).toHaveAttribute('data-error-key', 'NETWORK_ERROR');
    await expect(guestNetErr).not.toContainText('Mã QR bàn không hợp lệ');
    await page.getByTestId('error-tech-details-toggle').click();
    await applyTheme(page, 'light');
    expect(await auditPageLayout16(page)).toEqual([]);
    await maybeShot(page, testInfo, 'guest-q-network-320-light.png');

    // 3. Guest QR Wi-Fi Lock Screen (320x568 Light)
    await page.route('**/api/v1/public/menu*', (route) =>
      route.fulfill({
        status: 403,
        contentType: 'application/json',
        body: JSON.stringify({
          statusCode: 403,
          code: 'QR_WIFI_REQUIRED',
          message: 'Vui lòng kết nối Wi-Fi "MiCay-Quan1-5G" của quán để quét mã và gọi món tại bàn.',
          details: {
            wifiSsid: 'MiCay-Quan1-5G',
            wifiPassword: 'matkhau-wifi-rat-dai-2026',
          },
        }),
      }),
    );
    await page.goto(`/q/${'a'.repeat(64)}`);

    await expect(page.getByTestId('qr-wifi-lock-screen')).toBeVisible();
    await expect(page.getByTestId('qr-lock-wifi-ssid')).toContainText('MiCay-Quan1-5G');
    await page.getByTestId('qr-copy-wifi-password-btn').click();
    await applyTheme(page, 'light');
    expect(await auditPageLayout16(page)).toEqual([]);
    await maybeShot(page, testInfo, 'guest-wifi-lock-320-light.png');

    // 4. Guest QR GPS Lock Screen with sky-700 WCAG AA contrast + fallback Wi-Fi card (320x568 & 768x1024 Dark)
    await page.route('**/api/v1/public/menu*', (route) =>
      route.fulfill({
        status: 403,
        contentType: 'application/json',
        body: JSON.stringify({
          statusCode: 403,
          code: 'QR_GEO_OUT_OF_RANGE',
          message:
            'Bạn đang ở cách quán khoảng 380m (vượt quá bán kính 150m). Vui lòng xác nhận vị trí GPS tại quán.',
          details: {
            distanceMeters: 380,
            geoRadiusMeters: 150,
            wifiProtectionEnabled: true,
            wifiSsid: 'MiCay-Quan1-5G',
            wifiPassword: 'matkhau-wifi-rat-dai-2026',
          },
        }),
      }),
    );
    await page.goto(`/q/${'a'.repeat(64)}`);

    await expect(page.getByTestId('qr-geo-lock-screen')).toBeVisible();
    await expect(page.getByTestId('qr-verify-gps-btn')).toBeVisible();
    await applyTheme(page, 'light');
    expect(await auditPageLayout16(page)).toEqual([]);
    await maybeShot(page, testInfo, 'guest-gps-lock-320-light.png');

    await page.setViewportSize({ width: 768, height: 1024 });
    await applyTheme(page, 'dark');
    expect(await auditPageLayout16(page)).toEqual([]);
    await maybeShot(page, testInfo, 'guest-gps-lock-768-dark.png');
  });

  test('renders Staff 404, 403 Forbidden, 500 API Error & 19-Code ErrorGalleryDialog cleanly across 320px/768px/1366px', async ({
    page,
  }, testInfo) => {
    await setupMockApi(page);

    // Override /auth/refresh & /auth/me to a cashier user without rbac permission for 403 test
    await page.route('**/api/v1/auth/*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          accessToken: 'mock-cashier-token',
          user: {
            id: 2,
            employeeId: 2,
            username: 'thungan01',
            fullName: 'Thu Ngân Ca Sáng',
            avatarUrl: null,
            isSuperAdmin: false,
            permissions: {
              pos: { view: true, create: true, update: true, delete: true },
              invoices: { view: true, create: false, update: false, delete: false },
              settings: { view: true, update: true },
            },
          },
        }),
      }),
    );

    // 1. Staff 404 Long Unbroken URL with expanded Technical Details (320x568 Light)
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/duong-dan-khong-ton-tai-rat-dai-khong-co-dau-cach-1234567890');
    await expect(page.getByTestId('not-found-page')).toBeVisible();
    await page.getByTestId('error-tech-details-toggle').click();
    await expect(page.getByTestId('error-tech-details-panel')).toBeVisible();
    await applyTheme(page, 'light');
    expect(await auditPageLayout16(page)).toEqual([]);
    await maybeShot(page, testInfo, 'staff-404-320-light.png');

    // 2. Staff 403 RBAC Forbidden (320x568 Dark)
    await page.goto('/rbac');
    const forbidden = page.getByTestId('rbac-forbidden-screen');
    await expect(forbidden).toBeVisible();
    await expect(forbidden).toContainText('@thungan01');
    await expect(page.getByTestId('error-home-btn')).toContainText('Bán hàng POS');
    await page.getByTestId('error-tech-details-toggle').click();
    await applyTheme(page, 'dark');
    expect(await auditPageLayout16(page)).toEqual([]);
    await maybeShot(page, testInfo, 'staff-403-320-dark.png');

    // 3. Staff 500 API Error on /invoices (1366x768 Dark + 320x568 Light)
    await page.route('**/api/v1/invoices*', (route) =>
      route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({
          statusCode: 500,
          code: 'INTERNAL_SERVER_ERROR',
          message: 'Lỗi kết nối cơ sở dữ liệu tạm thời khi tải danh sách hoá đơn.',
          requestId: '550e8400-e29b-41d4-a716-446655440000',
        }),
      }),
    );
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.goto('/invoices');
    const sysErr = page.getByTestId('system-error-view');
    await expect(sysErr).toBeVisible();
    await expect(sysErr).toHaveAttribute('data-error-key', '500');
    await page.getByTestId('error-tech-details-toggle').click();
    await applyTheme(page, 'dark');
    expect(await auditPageLayout16(page)).toEqual([]);
    await maybeShot(page, testInfo, 'staff-500-1366-dark.png');

    // 4. ErrorGalleryDialog (19 mã) from /settings -> Tab Thông báo (320x568 Light & 1366x768 Dark)
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.goto('/settings');
    await page.getByRole('tab', { name: /Thông báo/i }).click();
    const galleryBtn = page.getByTestId('open-error-gallery-btn');
    await expect(galleryBtn).toContainText('19 mã');
    await galleryBtn.click();

    const galleryDialog = page.getByTestId('error-gallery-dialog');
    await expect(galleryDialog).toBeVisible();
    await expect(galleryDialog).toContainText('(19 mã)');
    await page.getByTestId('error-gallery-chip-429').click();
    await page.getByTestId('error-gallery-audience-guest').click();
    await applyTheme(page, 'dark');
    expect(await auditPageLayout16(page)).toEqual([]);
    await maybeShot(page, testInfo, 'error-gallery-1366-dark.png');

    await page.setViewportSize({ width: 320, height: 568 });
    await applyTheme(page, 'light');
    expect(await auditPageLayout16(page)).toEqual([]);
    await maybeShot(page, testInfo, 'error-gallery-320-light.png');
  });
});
