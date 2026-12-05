import { expect, test, type Route } from '@playwright/test';

import { MOCK_QR_TOKEN, MOCK_SUPER_ADMIN, setupMockApi } from './fixtures/api-mock';
import { auditPageLayout16 } from './utils/layout-assertions';

const CASHIER_NO_SETTINGS_USER = {
  ...MOCK_SUPER_ADMIN,
  id: 9,
  employeeId: 9,
  username: 'thungan',
  fullName: 'Thu Ngân Quầy',
  isSuperAdmin: false,
  permissions: {
    pos: { view: true, create: true, update: true, delete: false },
  },
};

test.describe('Theme Standardization, Personal Customization & Customer QR Wallpaper', () => {
  test('applies terracotta #C86428 default, Warm Paper/Charcoal palettes, and auto-switches with OS color scheme', async ({
    page,
  }) => {
    await setupMockApi(page);
    await page.emulateMedia({ colorScheme: 'light' });

    await page.goto('/pos', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('main[data-app-content="true"]');

    await expect(page.locator('html')).toHaveClass(/light/);
    const lightState = await page.evaluate(() => ({
      primary: document.documentElement.style.getPropertyValue('--primary').trim(),
      bg: getComputedStyle(document.body).backgroundColor,
    }));
    expect(lightState.primary).toBe('22.5 66.7% 47.1%');
    // Warm Paper light background (~#F3F0EA / rgb(243,241,236)), never stark #FFFFFF
    expect(lightState.bg).not.toBe('rgb(255, 255, 255)');
    expect(lightState.bg).toBe('rgb(243, 241, 236)');

    // Device switches to dark mode -> app switches automatically without reload
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(page.locator('html')).toHaveClass(/dark/);
    const darkBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(darkBg).toBe('rgb(24, 21, 19)');

    // Device switches back to light mode
    await page.emulateMedia({ colorScheme: 'light' });
    await expect(page.locator('html')).toHaveClass(/light/);
  });

  test('allows non-admin staff without settings permission to customize mode, preset, custom color, preserve on logout, and reset', async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, 'Desktop navbar flow runs on desktop viewport');
    await setupMockApi(page);

    await page.route('**/api/v1/auth/refresh', (route: Route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          accessToken: 'cashier-e2e-token',
          user: CASHIER_NO_SETTINGS_USER,
        }),
      }),
    );

    const savedPayloads: Array<Record<string, unknown>> = [];
    await page.route('**/api/v1/profile/ui-prefs', (route: Route) => {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      savedPayloads.push(body);
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          theme: 'system',
          sidebarWidth: 260,
          columnWidths: {},
          displayScale: { perPath: {} },
          navOrder: [],
          navGroupOrder: [],
          sidebarCollapsed: false,
          ...body,
        }),
      });
    });

    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto('/pos', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('main[data-app-content="true"]');

    // Open theme popover from TopNavbar
    await page.getByTestId('theme-switcher-trigger').click();
    await expect(page.getByTestId('theme-customizer-panel')).toBeVisible();

    // Switch to Dark + Matcha preset + custom hex
    await page.getByTestId('personal-theme-mode-dark').click();
    await expect(page.locator('html')).toHaveClass(/dark/);

    await page.getByTestId('personal-theme-preset-matcha').click();
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.style.getPropertyValue('--primary').trim()),
      )
      .toContain('163.');

    await page.getByTestId('toggle-custom-colors-btn').click();
    await page.getByTestId('input-personal-brand-hex').fill('#1D5FD6');
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.style.getPropertyValue('--primary').trim()),
      )
      .toContain('218.');

    await expect.poll(() => savedPayloads.length).toBeGreaterThan(0);

    // Logout must clear auth but preserve personal theme & custom colors (Invariant 9)
    await page.keyboard.press('Escape');
    await page.locator('[data-navbar-item="user-avatar-dropdown"]').click();
    await page.getByRole('menuitem', { name: 'Đăng xuất' }).click();
    await page.waitForURL('**/login');

    await expect(page.locator('html')).toHaveClass(/dark/);
    const storedUiPrefs = await page.evaluate(() => localStorage.getItem('fnb-ui-preferences'));
    expect(storedUiPrefs).toContain('#1D5FD6');
    expect(await page.evaluate(() => localStorage.getItem('fnb-auth'))).toBeNull();

    // Reset back to store defaults from Login page popover
    await page.getByTestId('login-theme-toggle').click();
    await page.getByTestId('theme-reset-to-store-btn').click();
    await expect(page.locator('html')).toHaveClass(/light/);
  });

  test('exposes theme controls in Touch POS, Settings presets & QR wallpaper toggle, and passes 16-rule WCAG AA audit', async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, 'Covers desktop + touch shell viewports explicitly');
    await setupMockApi(page);
    await page.emulateMedia({ colorScheme: 'light' });

    // 1. Settings tab checks (7 presets + 3 default theme modes + QR background toggle)
    await page.goto('/settings', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('input-store-name')).toBeVisible();
    await page.getByRole('tab', { name: /Giao diện/i }).click();
    await expect(page.getByTestId('store-theme-preset-grid')).toBeVisible();
    await expect(page.getByTestId('default-theme-btn-system')).toBeVisible();
    await page.getByTestId('store-theme-preset-cobalt').click();
    await expect(page.getByTestId('input-brand-color-hex')).toHaveValue('#1D5FD6');

    await page.getByRole('tab', { name: /Trang khách QR/i }).click();
    await expect(page.getByTestId('qr-bg-pattern-toggle')).toBeChecked();

    // Audit Warm Paper Light & Warm Charcoal Dark across core staff routes
    for (const mode of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: mode });
      for (const routePath of ['/pos', '/settings', '/profile', '/pos/touch', '/pos/touch/hub']) {
        await page.goto(routePath, { waitUntil: 'domcontentloaded' });
        await expect(page.locator('[data-testid^="page-skeleton-"]')).toHaveCount(0);
        await expect(page.locator('html')).toHaveClass(new RegExp(mode));
        const violations = await auditPageLayout16(page, {
          checkTouchTargets: routePath.startsWith('/pos/touch'),
        });
        expect(violations, `${routePath} (${mode}): ${JSON.stringify(violations)}`).toEqual([]);
      }
    }

    // Verify Touch POS & Touch Hub theme triggers open cleanly
    await page.goto('/pos/touch', { waitUntil: 'domcontentloaded' });
    await page.getByTestId('touch-pos-theme-toggle').click();
    await expect(page.getByTestId('theme-customizer-panel')).toBeVisible();
    await page.keyboard.press('Escape');

    await page.goto('/pos/touch/hub', { waitUntil: 'domcontentloaded' });
    await page.getByTestId('touch-hub-theme-toggle').click();
    await expect(page.getByTestId('theme-customizer-panel')).toBeVisible();
  });

  test('renders customer QR quick theme switcher, auto-switches with OS, loads Light/Dark food doodle SVGs, and passes 16-rule audit', async ({
    page,
  }) => {
    const svgResponses: Record<string, number> = {};
    page.on('response', (res) => {
      const url = res.url();
      if (url.includes('qr-food-pattern-')) {
        svgResponses[new URL(url).pathname] = res.status();
      }
    });

    await setupMockApi(page);
    await page.emulateMedia({ colorScheme: 'light' });

    await page.goto(`/q/${MOCK_QR_TOKEN}`, { waitUntil: 'networkidle' });
    await expect(page.getByTestId('qr-order-root').or(page.locator('[data-qr-order-root="true"]'))).toBeVisible();
    await expect(page.locator('[data-qr-wallpaper="enabled"]')).toHaveClass(/qr-food-wallpaper/);
    await expect(page.locator('html')).toHaveClass(/light/);

    // OS changes to dark in system mode -> QR page updates + loads dark food SVG
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(page.locator('html')).toHaveClass(/dark/);
    await expect
      .poll(() =>
        page.evaluate(() => getComputedStyle(document.querySelector('.qr-food-wallpaper')!).backgroundImage),
      )
      .toContain('qr-food-pattern-dark.svg');

    // Guest explicitly chooses Light mode via header switcher -> persists across reload
    await page.getByTestId('qr-theme-switcher-btn').click();
    await expect(page.getByTestId('qr-theme-switcher-menu')).toBeVisible();
    await page.getByTestId('qr-guest-theme-light').click();
    await expect(page.locator('html')).toHaveClass(/light/);
    expect(await page.evaluate(() => localStorage.getItem('fnb-qr-guest-theme'))).toBe('light');

    await page.reload({ waitUntil: 'networkidle' });
    await expect(page.locator('html')).toHaveClass(/light/);
    await expect
      .poll(() =>
        page.evaluate(() => getComputedStyle(document.querySelector('.qr-food-wallpaper')!).backgroundImage),
      )
      .toContain('qr-food-pattern-light.svg');

    // Audit Light QR page with all 16 rules
    const lightViolations = await auditPageLayout16(page, { checkTouchTargets: true });
    expect(lightViolations, JSON.stringify(lightViolations)).toEqual([]);

    // Guest switches to Dark mode and runs 16-rule audit
    await page.getByTestId('qr-theme-switcher-btn').click();
    await page.getByTestId('qr-guest-theme-dark').click();
    await expect(page.locator('html')).toHaveClass(/dark/);
    await page.waitForTimeout(250);

    const darkViolations = await auditPageLayout16(page, { checkTouchTargets: true });
    expect(darkViolations, JSON.stringify(darkViolations)).toEqual([]);

    // Confirm both Light & Dark food doodle SVGs loaded cleanly with HTTP 200
    expect(svgResponses['/images/qr-food-pattern-light.svg']).toBe(200);
    expect(svgResponses['/images/qr-food-pattern-dark.svg']).toBe(200);
  });
});
