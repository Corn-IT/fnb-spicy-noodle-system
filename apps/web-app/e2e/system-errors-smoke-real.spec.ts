import { createHmac } from 'node:crypto';
import { expect, test, type BrowserContext } from '@playwright/test';

async function loginRealUser(context: BrowserContext, baseURL: string, username: string) {
  const adminSeed = username === 'superadmin' ? process.env.E2E_TEST_SUPERADMIN_TOTP_KEY_HEX : undefined;
  let totpCode: string | undefined;
  if (adminSeed) {
    const step = Math.floor(Date.now() / 30_000);
    const counter = Buffer.alloc(8);
    counter.writeBigUInt64BE(BigInt(step));
    const hash = createHmac('sha1', Buffer.from(adminSeed, 'hex')).update(counter).digest();
    const offset = hash.at(-1)! & 0xf;
    const value = (hash.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
    totpCode = String(value).padStart(6, '0');
  }

  const res = await context.request.post('/api/v1/auth/login', {
    headers: { Origin: new URL(baseURL).origin },
    data: {
      username,
      password: process.env.E2E_TEST_PASSWORD ?? 'Password@123',
      force: true,
      ...(totpCode ? { totpCode } : {}),
    },
  });
  expect(res.ok(), `Login failed for ${username} (${res.status()})`).toBeTruthy();
  const body = (await res.json()) as { accessToken: string };
  return {
    Authorization: `Bearer ${body.accessToken}`,
    Origin: new URL(baseURL).origin,
  };
}

test.describe('@real System Errors Full-Stack Smoke', () => {
  test.skip(
    process.env.E2E_REAL_ISOLATED !== '1',
    'Requires an isolated seeded database and E2E_REAL_ISOLATED=1',
  );

  test('persists real API 404 + FE telemetry + staff note into PostgreSQL, enforces 403 for non-superadmin, resolves, and auto-reopens on recurrence', async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(120_000);
    const resolvedBaseUrl = baseURL ?? 'http://127.0.0.1:5174';
    const superAdminCtx = await browser.newContext({ baseURL: resolvedBaseUrl });
    const staffCtx = await browser.newContext({ baseURL: resolvedBaseUrl });
    const smokeTag = `smoke-${Date.now()}`;

    try {
      const superHeaders = await loginRealUser(superAdminCtx, resolvedBaseUrl, 'superadmin');
      const staffHeaders = await loginRealUser(staffCtx, resolvedBaseUrl, 'admin');

      // 0. Non-superadmin MUST get 403 RBAC_SUPER_ADMIN_REQUIRED
      const forbiddenRes = await staffCtx.request.get('/api/v1/system-errors', { headers: staffHeaders });
      expect(forbiddenRes.status()).toBe(403);

      // 1. Trigger a real API 404 and extract X-Request-Id
      const missingRes = await staffCtx.request.get(`/api/v1/nonexistent-${smokeTag}`, { headers: staffHeaders });
      expect(missingRes.status()).toBe(404);
      const reqId = missingRes.headers()['x-request-id'];
      expect(reqId).toMatch(/^[0-9a-f-]{36}$/i);

      // 2. Submit a real client telemetry event
      const clientRes = await staffCtx.request.post('/api/v1/telemetry/client-errors', {
        headers: staffHeaders,
        data: {
          kind: 'RUNTIME_CRASH',
          errorName: 'TypeError',
          errorMessage: `Real smoke crash ${smokeTag}`,
          pageUrl: '/pos/touch',
          breadcrumbs: [{ at: new Date().toISOString(), type: 'CLICK', label: 'btn-smoke' }],
        },
      });
      expect(clientRes.ok()).toBeTruthy();
      const clientBody = (await clientRes.json()) as { accepted: boolean; eventId: string };
      expect(clientBody.accepted).toBe(true);
      expect(clientBody.eventId).toMatch(/^[0-9a-f-]{36}$/i);

      // 3. Attach staff note via requestId of the real 404
      const noteRes = await staffCtx.request.post('/api/v1/telemetry/error-notes', {
        headers: staffHeaders,
        data: {
          requestId: reqId,
          note: `Ghi chú smoke test ${smokeTag}`,
        },
      });
      expect(noteRes.ok()).toBeTruthy();
      const noteBody = (await noteRes.json()) as { eventId: string; issueId: string };

      // 4. Verify in /api/v1/system-errors list as Super Admin
      const listRes = await superAdminCtx.request.get(
        `/api/v1/system-errors?keyword=${encodeURIComponent(smokeTag)}`,
        { headers: superHeaders },
      );
      expect(listRes.ok(), `listRes failed (${listRes.status()}): ${await listRes.text()}`).toBeTruthy();
      const listData = (await listRes.json()) as {
        items: Array<{ id: string; status: string; hasStaffNote: boolean }>;
      };
      const apiIssue = listData.items.find((i) => i.id === noteBody.issueId);
      expect(apiIssue).toBeDefined();
      expect(apiIssue?.status).toBe('OPEN');
      expect(apiIssue?.hasStaffNote).toBe(true);

      // 5. Open /system-errors?id=<eventId> in browser as Super Admin & mark RESOLVED
      const page = await superAdminCtx.newPage();
      await page.goto(`/system-errors?id=${noteBody.eventId}`, { waitUntil: 'domcontentloaded' });
      await expect(page.getByTestId('system-error-detail-drawer')).toBeVisible();
      await expect(page.getByTestId('detail-staff-note-card')).toContainText(smokeTag);

      await page.getByTestId('system-error-resolve-btn').click();
      let countWhenResolved = 1;
      await expect
        .poll(async () => {
          const check = await superAdminCtx.request.get(`/api/v1/system-errors/${noteBody.issueId}`, {
            headers: superHeaders,
          });
          const detail = (await check.json()) as { issue: { status: string; occurrenceCount: number } };
          countWhenResolved = detail.issue.occurrenceCount;
          return detail.issue.status;
        })
        .toBe('RESOLVED');

      // 6. Re-trigger the exact same 404 -> verify auto-reopen to OPEN and incremented count
      await staffCtx.request.get(`/api/v1/nonexistent-${smokeTag}`, { headers: staffHeaders });
      await expect
        .poll(async () => {
          const check = await superAdminCtx.request.get(`/api/v1/system-errors/${noteBody.issueId}`, {
            headers: superHeaders,
          });
          const detail = (await check.json()) as { issue: { status: string; occurrenceCount: number } };
          return `${detail.issue.status}:${detail.issue.occurrenceCount}`;
        })
        .toBe(`OPEN:${countWhenResolved + 1}`);
    } finally {
      await Promise.all([superAdminCtx.close(), staffCtx.close()]);
    }
  });
});
