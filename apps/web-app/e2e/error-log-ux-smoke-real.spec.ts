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

test.describe('@real Error Resilience, Bulk RBAC & /system-errors UX Smoke', () => {
  test.skip(
    process.env.E2E_REAL_ISOLATED !== '1',
    'Requires an isolated seeded database, API server, and built web-app with E2E_REAL_ISOLATED=1',
  );

  test('enforces 401/403/422 on bulk-status, loads real /q menu cleanly, and bulk-ignores real DB issues as Super Admin', async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(120_000);
    const resolvedBaseUrl = baseURL ?? 'http://127.0.0.1:5178';
    const anonCtx = await browser.newContext({ baseURL: resolvedBaseUrl });
    const staffCtx = await browser.newContext({ baseURL: resolvedBaseUrl });
    const superCtx = await browser.newContext({ baseURL: resolvedBaseUrl });
    const uiCtx = await browser.newContext({ baseURL: resolvedBaseUrl });

    try {
      // 1. Unauthenticated -> 401
      const unauthRes = await anonCtx.request.patch('/api/v1/system-errors/bulk-status', {
        headers: { Origin: new URL(resolvedBaseUrl).origin },
        data: { issueIds: ['11111111-1111-4111-8111-111111111111'], status: 'IGNORED' },
      });
      expect(unauthRes.status()).toBe(401);

      // 2. Non-superadmin -> 403
      const staffHeaders = await loginRealApi(staffCtx, resolvedBaseUrl, 'admin');
      const forbidRes = await staffCtx.request.patch('/api/v1/system-errors/bulk-status', {
        headers: staffHeaders,
        data: { issueIds: ['11111111-1111-4111-8111-111111111111'], status: 'IGNORED' },
      });
      expect(forbidRes.status()).toBe(403);

      // 3. Superadmin bad inputs -> 422 strict validation
      const superHeaders = await loginRealApi(superCtx, resolvedBaseUrl, 'superadmin');
      const emptyBulkRes = await superCtx.request.patch('/api/v1/system-errors/bulk-status', {
        headers: superHeaders,
        data: { issueIds: [], status: 'IGNORED' },
      });
      expect(emptyBulkRes.status()).toBe(422);

      const extraFieldBulkRes = await superCtx.request.patch('/api/v1/system-errors/bulk-status', {
        headers: superHeaders,
        data: { issueIds: ['11111111-1111-4111-8111-111111111111'], status: 'IGNORED', malicious: 1 },
      });
      expect(extraFieldBulkRes.status()).toBe(422);

      // 4. Write API strictness intact
      const badPrefRes = await superCtx.request.patch('/api/v1/profile/ui-prefs', {
        headers: superHeaders,
        data: { theme: 'dark', maliciousUnknownKey: 'reject-me' },
      });
      expect(badPrefRes.status()).toBe(422);

      // 5. Real client telemetry seeds 1 QR Zod mismatch issue into real PostgreSQL
      const clientErrRes = await anonCtx.request.post('/api/v1/telemetry/client-errors', {
        headers: { Origin: new URL(resolvedBaseUrl).origin },
        data: {
          kind: 'RUNTIME_CRASH',
          errorCode: 'DATA_VALIDATION_ERROR',
          errorMessage: '[{"code":"unrecognized_keys","keys":["groupJoinWindowEndsAt","activeOrderHint"],"path":["table"]}]',
          pageUrl: '/q/smoke-table-token',
          qrTableName: 'Bàn 05',
        },
      });
      expect(clientErrRes.ok()).toBeTruthy();

      // Grab a real table QR token and log out API session before UI login (prevents single-session conflict modal)
      const tablesRes = await superCtx.request.get('/api/v1/pos/tables', { headers: superHeaders });
      expect(tablesRes.ok()).toBeTruthy();
      const tablesBody = (await tablesRes.json()) as { tables: Array<{ qrToken?: string }> };
      const qrToken = tablesBody.tables.find((t) => t.qrToken)?.qrToken;
      expect(qrToken).toBeTruthy();

      await superCtx.request.post('/api/v1/auth/logout', { headers: superHeaders });

      // 6. Real Super Admin UI loads /system-errors, filters, sees plain-Vietnamese diagnosis, and bulk-ignores it
      const page = await uiCtx.newPage();
      const pageErrors: string[] = [];
      page.on('pageerror', (err) => pageErrors.push(err.message));

      await page.goto('/login', { waitUntil: 'domcontentloaded' });
      await page.getByLabel('Tên đăng nhập').fill('superadmin');
      await page.getByRole('textbox', { name: 'Mật khẩu' }).fill(process.env.E2E_TEST_PASSWORD ?? 'Password@123');
      await page.getByRole('button', { name: 'Đăng nhập Quầy POS' }).click();
      await page.waitForURL(/\/(pos|dashboard)/);

      await page.goto('/system-errors', { waitUntil: 'domcontentloaded' });
      await expect(page.getByText('Tab QR cũ trên máy khách lệch phiên bản sau deploy')).toBeVisible();
      await page.getByTestId('system-errors-category-pill-QR_GUEST').click();
      await expect(page.getByText('Tab QR cũ trên máy khách lệch phiên bản sau deploy')).toBeVisible();

      await page.getByTestId('system-errors-select-all').click();
      await page.getByTestId('system-errors-bulk-ignore').click();
      await expect(page.getByTestId('system-errors-bulk-bar')).toHaveCount(0);

      // Reload /system-errors and verify DB persistence (0 OPEN QR_GUEST issues remain)
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.getByTestId('system-errors-category-pill-QR_GUEST').click();
      await expect(page.getByText('Không có sự cố nào khớp bộ lọc hiện tại.')).toBeVisible();

      // 7. Verify real /q/ menu page loads cleanly without pageErrors
      await page.goto(`/q/${qrToken}`, { waitUntil: 'domcontentloaded' });
      await expect(page.locator('body')).toContainText(/Bàn/);
      expect(pageErrors).toEqual([]);
    } finally {
      await anonCtx.close();
      await staffCtx.close();
      await superCtx.close();
      await uiCtx.close();
    }
  });
});
