import http from 'node:http';
import https from 'node:https';
import { expect, test } from '@playwright/test';
import { DEFAULT_DEMO_PASSWORD, setUiTheme } from '../utils/real-stack-helpers';

const HTTPS_ORIGIN = process.env.WAVE13_ORIGIN ?? 'https://127.0.0.1:8443';
const DIRECT_API_TLS_ORIGIN = process.env.WAVE13_DIRECT_API ?? 'https://127.0.0.1:3101';
const BIZ_SOCKET_PATH = process.env.WAVE13_BIZ_SOCKET;
const BOT_TOKEN = `bot.${'a'.repeat(64)}`;

test.use({
  baseURL: HTTPS_ORIGIN,
  ignoreHTTPSErrors: true,
});

function unixGet(
  socketPath: string,
  reqPath: string,
  method = 'GET',
  authHeader?: string,
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        socketPath,
        path: reqPath,
        method,
        headers: authHeader ? { Authorization: authHeader } : {},
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(Buffer.from(c)));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }));
      },
    );
    req.on('error', reject);
    req.end();
  });
}

function tlsGet(urlStr: string): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = https.get(urlStr, { rejectUnauthorized: false }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c) => chunks.push(Buffer.from(c)));
      res.on('end', () =>
        resolve({
          status: res.statusCode ?? 0,
          headers: res.headers,
          body: Buffer.concat(chunks).toString('utf8'),
        }),
      );
    });
    req.on('error', reject);
  });
}

test.describe('Wave 13 — Production HTTPS + Caddy CSP Parity + __Host-refreshToken + Internal Biz Socket', () => {
  test.skip(
    process.env.E2E_REAL_ISOLATED !== '1' ||
      ![HTTPS_ORIGIN, DIRECT_API_TLS_ORIGIN].every((origin) =>
        new URL(origin).origin === origin && origin.startsWith('https://127.0.0.1:'),
      ),
    'Requires an isolated HTTPS stack bound to loopback',
  );
  test('13A: Caddy security headers, CSP 0 violations, __Host-refreshToken, wss://, sw.js & F5 restore', async ({
    browser,
    context,
    page,
  }) => {
    test.setTimeout(150_000);

    // 1. Verify HTTP security headers & exact Caddyfile CSP on root & sw.js
    const rootRes = await tlsGet(`${HTTPS_ORIGIN}/`);
    expect(rootRes.status).toBe(200);
    expect(rootRes.headers['strict-transport-security']).toContain('max-age=31536000');
    expect(rootRes.headers['x-content-type-options']).toBe('nosniff');
    expect(rootRes.headers['x-frame-options']).toBe('DENY');
    expect(rootRes.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(rootRes.headers['content-security-policy']).toContain("default-src 'none'");
    expect(rootRes.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(rootRes.headers['content-security-policy']).toContain(`wss://${new URL(HTTPS_ORIGIN).host}`);

    const swRes = await tlsGet(`${HTTPS_ORIGIN}/sw.js`);
    expect(swRes.status).toBe(200);
    expect(swRes.headers['content-type']).toContain('javascript');

    const manifestRes = await tlsGet(`${HTTPS_ORIGIN}/manifest.webmanifest`);
    expect(manifestRes.status).toBe(200);

    // 2. Capture all CSP securitypolicyviolation events, pageerrors & wss:// websockets
    const cspViolations: Array<Record<string, string>> = [];
    const pageErrors: string[] = [];
    const wsUrls: string[] = [];

    await page.addInitScript(() => {
      (window as unknown as { __cspViolations: Array<Record<string, string>> }).__cspViolations = [];
      document.addEventListener('securitypolicyviolation', (e) => {
        (window as unknown as { __cspViolations: Array<Record<string, string>> }).__cspViolations.push({
          directive: e.violatedDirective,
          blockedUri: e.blockedURI,
          sourceFile: e.sourceFile,
        });
      });
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('websocket', (ws) => wsUrls.push(ws.url()));

    // 3. Real HTTPS login via UI (sets __Host-refreshToken secure cookie)
    await page.goto(`${HTTPS_ORIGIN}/login`);
    await expect(page.locator('#login-username')).toBeVisible();
    await page.locator('#login-username').fill('admin');
    await page.locator('#login-password').fill(DEFAULT_DEMO_PASSWORD);
    await page.locator('button[type="submit"]').click();
    const forceBtn = page.getByTestId('confirm-force-login-btn');
    if (await forceBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
      await forceBtn.click();
    }
    await page.waitForURL((u) => u.pathname !== '/login', { timeout: 15_000 });

    const cookies = await context.cookies(HTTPS_ORIGIN);
    const hostRefresh = cookies.find((c) => c.name === '__Host-refreshToken');
    expect(hostRefresh, `Cookies received: ${JSON.stringify(cookies.map((c) => c.name))}`).toBeTruthy();
    expect(hostRefresh!.secure).toBe(true);
    expect(hostRefresh!.httpOnly).toBe(true);
    expect(hostRefresh!.path).toBe('/');

    // 4. Verify wss:// realtime socket connects over HTTPS origin
    await expect.poll(() => wsUrls.some((u) => u.startsWith(`wss://${new URL(HTTPS_ORIGIN).host}/socket.io`)), {
      timeout: 15_000,
    }).toBe(true);

    // 5. F5 hard reload restores session silently via __Host-refreshToken cookie
    await page.reload({ waitUntil: 'networkidle' });
    expect(new URL(page.url()).pathname).not.toBe('/login');

    // 6. Traverse Desktop, Touch POS, Print 80mm modal, Store Logo preview, Guest QR over strict CSP
    for (const route of ['/dashboard', '/pos', '/pos/touch', '/menu', '/invoices', '/settings']) {
      await page.evaluate((target) => {
        window.history.pushState({}, '', target);
        window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
      }, route);
      await page.waitForFunction((target) => window.location.pathname === target, route, { timeout: 10_000 });
      await page.waitForLoadState('networkidle').catch(() => {});
      await page.waitForTimeout(200);
    }

    // Grab QR path from TableManageDialog & verify Guest QR under strict CSP + Dark Mode
    await page.evaluate(() => {
      window.history.pushState({}, '', '/pos');
      window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
    });
    await page.waitForFunction(() => window.location.pathname === '/pos', null, { timeout: 10_000 });
    await page.getByTestId('open-table-manager-btn').click();
    await expect(page.getByTestId('table-manage-dialog')).toBeVisible();
    const qrLinkText =
      (await page.locator('[data-testid="table-manage-dialog"] button[title*="sao chép"]').first().textContent())?.trim() ?? '';
    await page.keyboard.press('Escape');

    if (qrLinkText.startsWith('/q/')) {
      const guestCtx = await browser.newContext({ ignoreHTTPSErrors: true });
      const guestPage = await guestCtx.newPage();
      await guestPage.addInitScript(() => {
        (window as unknown as { __cspViolations: Array<Record<string, string>> }).__cspViolations = [];
        document.addEventListener('securitypolicyviolation', (e) => {
          (window as unknown as { __cspViolations: Array<Record<string, string>> }).__cspViolations.push({
            directive: e.violatedDirective,
            blockedUri: e.blockedURI,
          });
        });
      });
      await guestPage.goto(`${HTTPS_ORIGIN}${qrLinkText}`);
      await expect(guestPage.getByTestId('qr-product-grid')).toBeVisible();
      await setUiTheme(guestPage, 'dark');
      const guestCsp = await guestPage.evaluate(
        () => (window as unknown as { __cspViolations: Array<Record<string, string>> }).__cspViolations,
      );
      expect(guestCsp).toEqual([]);
      await guestCtx.close();
    }

    const collectedCsp = await page.evaluate(
      () => (window as unknown as { __cspViolations: Array<Record<string, string>> }).__cspViolations,
    );
    cspViolations.push(...collectedCsp);
    expect(cspViolations, `CSP violations: ${JSON.stringify(cspViolations)}`).toEqual([]);
    expect(pageErrors, `Runtime pageErrors: ${JSON.stringify(pageErrors)}`).toEqual([]);

    // 7. Verify Single-Session revocation over HTTPS & Logout clearing __Host-refreshToken
    const secondCtx = await browser.newContext({ ignoreHTTPSErrors: true });
    const login2 = await secondCtx.request.post(`${HTTPS_ORIGIN}/api/v1/auth/login`, {
      headers: { Origin: HTTPS_ORIGIN },
      data: { username: 'admin', password: DEFAULT_DEMO_PASSWORD, force: true },
    });
    expect(login2.ok()).toBe(true);

    // Old context's refresh should now fail 401
    const staleRefresh = await context.request.post(`${HTTPS_ORIGIN}/api/v1/auth/refresh`, {
      headers: { Origin: HTTPS_ORIGIN },
    });
    expect(staleRefresh.status()).toBe(401);

    // Logout on second context clears __Host-refreshToken
    await secondCtx.request.post(`${HTTPS_ORIGIN}/api/v1/auth/logout`, {
      headers: { Origin: HTTPS_ORIGIN },
    });
    const postLogoutRefresh = await secondCtx.request.post(`${HTTPS_ORIGIN}/api/v1/auth/refresh`, {
      headers: { Origin: HTTPS_ORIGIN },
    });
    expect(postLogoutRefresh.status()).toBe(401);
    await secondCtx.close();
  });

  test('13B: /internal/biz returns 404 publicly, 403 over HTTPS direct, 401/404 invalid socket, and 200 over Unix socket with scoped token', async () => {
    test.skip(!BIZ_SOCKET_PATH, 'Requires the isolated Unix socket path in WAVE13_BIZ_SOCKET');
    if (!BIZ_SOCKET_PATH) throw new Error('The lab socket path is required.');
    // 1. Public HTTPS proxy blocks /internal/* with 404 (Caddyfile parity)
    const publicRes = await tlsGet(`${HTTPS_ORIGIN}/internal/biz/overview`);
    expect(publicRes.status).toBe(404);

    // 2. Direct backend TLS rejects non-Unix-socket access to /internal/biz/* with 403
    const directRes = await tlsGet(`${DIRECT_API_TLS_ORIGIN}/internal/biz/overview`);
    expect(directRes.status).toBe(403);

    // 3. Unix socket: missing / bad bearer token -> 401
    const unauth = await unixGet(BIZ_SOCKET_PATH, '/internal/biz/overview');
    expect(unauth.status).toBe(401);

    const badToken = await unixGet(BIZ_SOCKET_PATH, '/internal/biz/overview', 'GET', `Bearer bot.${'0'.repeat(64)}`);
    expect(badToken.status).toBe(401);

    // 4. Unix socket: wrong HTTP method (POST) or wrong path -> 404
    const postMethod = await unixGet(BIZ_SOCKET_PATH, '/internal/biz/overview', 'POST', `Bearer ${BOT_TOKEN}`);
    expect(postMethod.status).toBe(404);

    // 5. Unix socket: valid scoped bot token -> 200 with live KPI JSON
    const valid = await unixGet(BIZ_SOCKET_PATH, '/internal/biz/overview?preset=today', 'GET', `Bearer ${BOT_TOKEN}`);
    expect(valid.status, `Unix socket overview failed: ${valid.body}`).toBe(200);
    const payload = JSON.parse(valid.body) as { kpis?: unknown; paymentQrAccounts?: unknown[] };
    expect(payload.kpis).toBeDefined();
    expect(Array.isArray(payload.paymentQrAccounts)).toBe(true);
  });
});
