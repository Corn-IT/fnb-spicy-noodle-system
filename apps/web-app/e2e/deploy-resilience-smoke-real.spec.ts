import { createHmac } from 'node:crypto';
import { expect, test, type BrowserContext } from '@playwright/test';

function generateTotp(hexSeed: string): string {
  const step = Math.floor(Date.now() / 30_000);
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const hash = createHmac('sha1', Buffer.from(hexSeed, 'hex')).update(counter).digest();
  const offset = hash.at(-1)! & 0xf;
  const value = (hash.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return String(value).padStart(6, '0');
}

async function loginRealApi(context: BrowserContext, baseURL: string, username: string) {
  const seed = username === 'superadmin' ? process.env.E2E_TEST_SUPERADMIN_TOTP_KEY_HEX : undefined;
  const res = await context.request.post('/api/v1/auth/login', {
    headers: { Origin: new URL(baseURL).origin },
    data: {
      username,
      password: process.env.E2E_TEST_PASSWORD ?? 'Password@123',
      force: true,
      ...(seed ? { totpCode: generateTotp(seed) } : {}),
    },
  });
  expect(res.ok(), `API login failed for ${username} (${res.status()})`).toBeTruthy();
  const body = (await res.json()) as { accessToken: string };
  return {
    Authorization: `Bearer ${body.accessToken}`,
    Origin: new URL(baseURL).origin,
  };
}

test.describe('@real Deploy Resilience & Strict Request Guard Smoke', () => {
  test.skip(
    process.env.E2E_REAL_ISOLATED !== '1',
    'Requires an isolated seeded database, API server, and built web-app with E2E_REAL_ISOLATED=1',
  );

  test('enforces strict 422 on unknown write fields, detects real compiled entry hash, and survives full reload via HttpOnly cookie on real stack', async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(120_000);
    const resolvedBaseUrl = baseURL ?? 'http://127.0.0.1:5174';
    const apiContext = await browser.newContext({ baseURL: resolvedBaseUrl });
    const uiContext = await browser.newContext({ baseURL: resolvedBaseUrl });
    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];

    try {
      const superHeaders = await loginRealApi(apiContext, resolvedBaseUrl, 'superadmin');

      // 1. Real backend STILL rejects unknown keys with 422 VALIDATION_FAILED on Write APIs
      const badPrefRes = await apiContext.request.patch('/api/v1/profile/ui-prefs', {
        headers: superHeaders,
        data: { theme: 'dark', maliciousUnknownKey: 'reject-me' },
      });
      expect(badPrefRes.status()).toBe(422);

      const badPermRes = await apiContext.request.put('/api/v1/users/2/permissions', {
        headers: superHeaders,
        data: { permissions: { pos: { view: true, bogusPermKey: true } } },
      });
      expect(badPermRes.status()).toBe(422);

      // 2. Real built index.html serves a hashed /assets/index-*.js bundle and restores session across full reloads
      const page = await uiContext.newPage();
      page.on('pageerror', (err) => pageErrors.push(err.message));
      page.on('console', (msg) => {
        if (msg.type() === 'error') consoleErrors.push(msg.text());
      });

      const htmlRes = await page.request.get('/index.html');
      expect(htmlRes.ok()).toBeTruthy();
      const htmlText = await htmlRes.text();
      expect(htmlText).toMatch(/\/assets\/(?:index|main)-[\w-]+\.js/);

      await page.goto('/login', { waitUntil: 'domcontentloaded' });
      await page.getByLabel('Tên đăng nhập').fill('admin');
      await page.getByRole('textbox', { name: 'Mật khẩu' }).fill(process.env.E2E_TEST_PASSWORD ?? 'Password@123');
      await page.getByRole('button', { name: 'Đăng nhập Quầy POS' }).click();
      await page.waitForURL(/\/(pos|dashboard)/);

      // Initial unauthenticated /login mount probes /api/v1/auth/refresh (expected 401 before cookie exists).
      // From here on (authenticated reload + navigation), ZERO pageErrors or consoleErrors may occur.
      expect(pageErrors).toEqual([]);
      consoleErrors.length = 0;

      // Full page reload simulating location.replace(...) after post-login version upgrade -> HttpOnly cookie restores session
      await page.reload({ waitUntil: 'domcontentloaded' });
      await expect(page).toHaveURL(/\/(pos|dashboard)/);
      await expect(page.locator('[data-app-content="true"]')).toBeVisible();

      // Navigate to /dashboard, /pos, and /pos/touch cleanly with zero runtime/schema errors
      await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
      await expect(page.locator('[data-app-content="true"]')).toBeVisible();

      await page.goto('/pos', { waitUntil: 'domcontentloaded' });
      await expect(page.locator('[data-app-content="true"]')).toBeVisible();

      await page.goto('/pos/touch', { waitUntil: 'domcontentloaded' });
      await expect(page.locator('[data-app-content="true"]')).toBeVisible();

      expect(pageErrors).toEqual([]);
      expect(consoleErrors.filter((e) => !e.includes('favicon'))).toEqual([]);
    } finally {
      await apiContext.close();
      await uiContext.close();
    }
  });
});
