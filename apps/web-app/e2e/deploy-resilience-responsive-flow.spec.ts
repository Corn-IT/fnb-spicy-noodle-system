import { expect, test, type Page } from '@playwright/test';

import { MOCK_QR_TOKEN, MOCK_SUPER_ADMIN, setupMockApi } from './fixtures/api-mock';

async function injectEntryScriptHash(page: Page, hash: string): Promise<void> {
  await page.addInitScript((entryHash) => {
    const attach = () => {
      if (document.querySelector('script[data-fnb-e2e-entry="true"]')) return;
      const s = document.createElement('script');
      s.type = 'application/x-fnb-entry';
      s.setAttribute('data-fnb-e2e-entry', 'true');
      s.src = `/assets/${entryHash}`;
      (document.head || document.documentElement).appendChild(s);
    };
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', attach, { once: true });
    } else {
      attach();
    }
  }, hash);
}

test.describe('Deploy Resilience, Version Sync & VPN Offline Recovery (E2E Flow)', () => {
  test('logs in seamlessly with unknown future response fields and upgrades via full reload when new build hash is served; shows friendly message on structural mismatch', async ({
    page,
  }) => {
    await injectEntryScriptHash(page, 'index-v1.js');
    let remoteHash = 'index-v2.js';
    let indexHtmlFetchCount = 0;

    await page.route('**/index.html', async (route) => {
      indexHtmlFetchCount += 1;
      await route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: `<!doctype html><html><head><script type="module" crossorigin src="/assets/${remoteHash}"></script></head><body><div id="root"></div></body></html>`,
      });
    });

    await setupMockApi(page, { authenticated: false });
    let loginMode: 'forward_compat' | 'broken' = 'forward_compat';
    let loggedInOnce = false;

    await page.route('**/api/v1/auth/refresh', async (route) => {
      if (!loggedInOnce) {
        return route.fulfill({
          status: 401,
          contentType: 'application/json',
          body: JSON.stringify({ code: 'AUTH_TOKEN_MISSING', message: 'Chưa đăng nhập' }),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ accessToken: 'fresh-tok', user: MOCK_SUPER_ADMIN }),
      });
    });

    await page.route('**/api/v1/auth/login', async (route) => {
      if (loginMode === 'broken') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ accessToken: '', user: { broken: true } }),
        });
      }
      loggedInOnce = true;
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          accessToken: 'login-tok',
          futureAuthField: 'v2-feature',
          user: {
            ...MOCK_SUPER_ADMIN,
            roleLabel: 'Super Admin',
            futureUserProp: true,
            permissions: {
              ...MOCK_SUPER_ADMIN.permissions,
              pos: {
                ...MOCK_SUPER_ADMIN.permissions.pos,
                configureDevicePrinter: true,
                futurePosFlag: true,
              },
              futureModulePerm: { view: true },
            },
            employee: {
              fullName: MOCK_SUPER_ADMIN.fullName,
              shortName: 'Admin',
              avatarUrl: null,
              position: null,
              specialty: null,
            },
            uiPreferences: {
              theme: 'light',
              themeFollowStore: true,
              futurePrefFlag: 'ok',
              sidebarWidth: 260,
              columnWidths: {},
              displayScale: { perPath: {}, futureScaleKey: 1 },
              navOrder: [],
              navGroupOrder: [],
              sidebarCollapsed: false,
            },
          },
        }),
      });
    });

    // 1. Non-happy: structurally broken login payload -> friendly Vietnamese error, NO raw JSON
    loginMode = 'broken';
    remoteHash = 'index-v1.js';
    await page.goto('/login', { waitUntil: 'domcontentloaded' });
    await page.getByLabel('Tên đăng nhập').fill('admin');
    await page.getByRole('textbox', { name: 'Mật khẩu' }).fill('Password@123');
    await page.getByRole('button', { name: 'Đăng nhập Quầy POS' }).click();

    const alertBox = page.getByRole('alert');
    await expect(alertBox).toContainText('Phiên bản trình duyệt đã cũ so với máy chủ');
    await expect(alertBox).not.toContainText('unrecognized_keys');

    // 2. Happy + forward-compat: extra fields + newer index.html hash triggers full reload into /pos
    loginMode = 'forward_compat';
    remoteHash = 'index-v2.js';
    const fullReloadToPos = page.waitForEvent('load');
    await page.getByRole('button', { name: 'Đăng nhập Quầy POS' }).click();
    await fullReloadToPos;
    await page.waitForURL('**/pos');
    expect(indexHtmlFetchCount).toBeGreaterThanOrEqual(2);
    await expect(page.locator('[data-app-content="true"]')).toBeVisible();
  });

  test('auto-reloads once without telemetry spam on vite:preloadError, prevents infinite loop within 30s, and covers QR guest route', async ({
    page,
  }) => {
    const telemetryPosts: unknown[] = [];
    await setupMockApi(page, { authenticated: true });
    await page.route('**/api/v1/telemetry/client-errors', async (route) => {
      try {
        telemetryPosts.push(route.request().postDataJSON());
      } catch {
        telemetryPosts.push({});
      }
      return route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ accepted: true, eventId: '00000000-0000-4000-8000-000000000001' }),
      });
    });

    // Staff POS route
    await page.goto('/pos', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('[data-app-content="true"]')).toBeVisible();

    const reloadPromise = page.waitForEvent('load');
    const firstPrevented = await page.evaluate(() => {
      const ev = new CustomEvent('vite:preloadError', {
        cancelable: true,
        detail: new Error('Failed to fetch dynamically imported module: https://pos.anvattran.com/assets/menu-old.js'),
      });
      window.dispatchEvent(ev);
      return ev.defaultPrevented;
    });
    expect(firstPrevented).toBe(true);
    await reloadPromise;
    await expect(page.locator('[data-app-content="true"]')).toBeVisible();
    expect(telemetryPosts).toHaveLength(0);

    // 2nd preload failure within 30s must NOT reload again (anti-loop)
    const secondPrevented = await page.evaluate(() => {
      const ev = new CustomEvent('vite:preloadError', {
        cancelable: true,
        detail: new Error('Failed to fetch dynamically imported module: https://pos.anvattran.com/assets/menu-old.js'),
      });
      window.dispatchEvent(ev);
      return ev.defaultPrevented;
    });
    expect(secondPrevented).toBe(false);

    // Guest QR route: wait until QR menu hydrates so main.tsx listeners are mounted
    await page.goto(`/q/${MOCK_QR_TOKEN}`, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('[data-qr-table-name], main, h1').first()).toBeVisible();
    await page.evaluate(() => sessionStorage.clear());

    const qrReloadPromise = page.waitForEvent('load');
    const qrFirstPrevented = await page.evaluate(() => {
      const ev = new CustomEvent('vite:preloadError', {
        cancelable: true,
        detail: new Error('Failed to fetch dynamically imported module: https://pos.anvattran.com/assets/qr-order-old.js'),
      });
      window.dispatchEvent(ev);
      return ev.defaultPrevented;
    });
    expect(qrFirstPrevented).toBe(true);
    await qrReloadPromise;
    await expect(page.locator('[data-qr-table-name], main, h1').first()).toBeVisible();
    expect(telemetryPosts).toHaveLength(0);

    // 2nd preload failure on QR route within 30s must NOT reload again
    const qrSecondPrevented = await page.evaluate(() => {
      const ev = new CustomEvent('vite:preloadError', {
        cancelable: true,
        detail: new Error('Failed to fetch dynamically imported module: https://pos.anvattran.com/assets/qr-order-old.js'),
      });
      window.dispatchEvent(ev);
      return ev.defaultPrevented;
    });
    expect(qrSecondPrevented).toBe(false);
  });

  test('shows persistent non-auto-dismissing update banner across Desktop & Touch POS and auto-clears VPN false-offline banner on HTTP 200', async ({
    page,
  }) => {
    await injectEntryScriptHash(page, 'index-v1.js');
    let remoteHash = 'index-v2.js';
    let tablesShouldFail = false;

    await page.route('**/index.html', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: `<!doctype html><html><head><script type="module" crossorigin src="/assets/${remoteHash}"></script></head><body><div id="root"></div></body></html>`,
      });
    });

    await setupMockApi(page, { authenticated: true });
    await page.route('**/api/v1/{pos/tables,dashboard/**}', async (route) => {
      if (tablesShouldFail) {
        return route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({ message: 'Service Unavailable' }),
        });
      }
      return route.fallback();
    });

    await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('[data-app-content="true"]')).toBeVisible();

    // Update banner should automatically surface on route mount when /index.html serves index-v2.js
    const banner = page.getByTestId('app-update-available-banner');
    await expect(banner).toBeVisible();
    await expect(banner).toContainText('Hệ thống đã có phiên bản mới');
    await expect(banner).toContainText('Chỉ bấm cập nhật khi đang không thao tác dở');
    await expect(page.getByTestId('app-update-reload-btn')).toBeVisible();
    await expect(page.getByTestId('app-update-dismiss-btn')).toBeVisible();

    // Must NOT auto-dismiss after > 4s
    await page.waitForTimeout(4200);
    await expect(banner).toBeVisible();

    // Clicking "Để sau" dismisses for v2
    await page.getByTestId('app-update-dismiss-btn').click();
    await expect(banner).not.toBeVisible();

    // VPN false-offline test: dispatch browser 'offline' while API fails 503 -> network-offline text stays;
    // when API succeeds 200 -> network-offline text clears automatically without 'online' event!
    tablesShouldFail = true;
    await page.evaluate(() => {
      window.dispatchEvent(new Event('offline'));
    });
    const offlineBanner = page.getByTestId('network-offline-banner');
    await expect(offlineBanner).toContainText('Đang mất kết nối mạng');

    const refreshBtn = page.getByRole('button', { name: 'Làm mới' });
    if ((await refreshBtn.count()) > 0) {
      await refreshBtn.click();
      await expect(offlineBanner).toContainText('Đang mất kết nối mạng');
    }

    tablesShouldFail = false;
    if ((await refreshBtn.count()) > 0) {
      await refreshBtn.click();
      await expect(offlineBanner).not.toContainText('Đang mất kết nối mạng');
    } else {
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      await expect(offlineBanner).not.toContainText('Đang mất kết nối mạng');
    }

    // Open Touch POS and wait until AppShell is mounted before checking /index.html again
    remoteHash = 'index-v2.js';
    await page.goto('/pos/touch', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('[data-app-content="true"]')).toBeVisible();
    await page.evaluate(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect(page.getByTestId('app-update-available-banner')).toBeVisible();

    const navReloadPromise = page.waitForEvent('load');
    await page.getByTestId('app-update-reload-btn').click();
    await navReloadPromise;
  });

  test('re-surfaces dismissed update banner, offers reload action toast, and reports DATA_VALIDATION_ERROR telemetry on background query schema mismatch', async ({
    page,
  }) => {
    await injectEntryScriptHash(page, 'index-v1.js');
    const telemetryPayloads: Array<Record<string, unknown>> = [];
    let corruptTablesResponse = false;

    await page.route('**/index.html', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: '<!doctype html><html><head><script type="module" crossorigin src="/assets/index-v2.js"></script></head><body><div id="root"></div></body></html>',
      });
    });

    await setupMockApi(page, { authenticated: true });
    await page.route('**/api/v1/telemetry/client-errors', async (route) => {
      try {
        telemetryPayloads.push(JSON.parse(route.request().postData() || '{}') as Record<string, unknown>);
      } catch {
        telemetryPayloads.push({});
      }
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ accepted: true, eventId: 'evt-schema-1', issueId: 'iss-schema-1' }),
      });
    });
    await page.route('**/api/v1/pos/tables', async (route) => {
      if (corruptTablesResponse) {
        return route.fulfill({
          status: 200,
          contentType: 'text/html; charset=utf-8',
          body: '<!doctype html><html><body>Stale gateway HTML</body></html>',
        });
      }
      return route.fallback();
    });

    await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('[data-app-content="true"]')).toBeVisible();

    // Detect update via visibilitychange, then dismiss it with "Để sau"
    await page.evaluate(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    const banner = page.getByTestId('app-update-available-banner');
    await expect(banner).toBeVisible();
    await page.getByTestId('app-update-dismiss-btn').click();
    await expect(banner).not.toBeVisible();

    // Trigger a background refetch returning malformed HTML (DATA_VALIDATION_ERROR)
    corruptTablesResponse = true;
    await page.evaluate(() => {
      window.dispatchEvent(new Event('online'));
    });

    // 1. Blue update banner MUST re-surface immediately despite prior dismissal
    await expect(banner).toBeVisible({ timeout: 10_000 });

    // 2. Destructive toast displays "Tải lại trang" action button without horizontal overflow
    const actionBtn = page.getByTestId('toast-action-btn');
    await expect(actionBtn).toBeVisible({ timeout: 10_000 });
    await expect(actionBtn).toHaveText('Tải lại trang');
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    );
    expect(overflow).toBe(false);

    // 3. Telemetry reported DATA_VALIDATION_ERROR
    await expect
      .poll(
        () => telemetryPayloads.some((p) => p.errorCode === 'DATA_VALIDATION_ERROR'),
        { timeout: 10_000 },
      )
      .toBe(true);
  });
});
