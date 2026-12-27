import { expect, test, type Browser, type Page } from '@playwright/test';

import { setupMockApi } from './fixtures/api-mock';
import {
  installResponsiveFixture,
  PRODUCT_NAMES,
  QR_PATH,
  TAKEAWAY_PATH,
} from './utils/responsive-fixture';

interface DiagnosticCollector {
  pageErrors: string[];
  consoleErrors: string[];
  cspViolations: Array<{ directive: string; blockedUri: string; sourceFile: string }>;
  requestedUrls: string[];
  telemetryPayloads: Array<Record<string, unknown>>;
}

async function attachDiagnostics(page: Page): Promise<DiagnosticCollector> {
  const collector: DiagnosticCollector = {
    pageErrors: [],
    consoleErrors: [],
    cspViolations: [],
    requestedUrls: [],
    telemetryPayloads: [],
  };

  await page.addInitScript(() => {
    const win = window as unknown as {
      __compatCsp: Array<{ directive: string; blockedUri: string; sourceFile: string }>;
    };
    win.__compatCsp = [];
    document.addEventListener('securitypolicyviolation', (e) => {
      win.__compatCsp.push({
        directive: e.violatedDirective,
        blockedUri: e.blockedURI,
        sourceFile: e.sourceFile,
      });
    });
  });

  page.on('pageerror', (err) => collector.pageErrors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const locUrl = msg.location().url || '';
      if (locUrl.includes('/socket.io/')) {
        return;
      }
      collector.consoleErrors.push(msg.text());
    }
  });
  page.on('request', (req) => collector.requestedUrls.push(req.url()));

  await page.route('**/api/v1/telemetry/client-errors', async (route) => {
    try {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      collector.telemetryPayloads.push(body);
    } catch {
      collector.telemetryPayloads.push({});
    }
    await route.fulfill({ status: 201, json: { accepted: true, eventId: 'evt-compat-test' } });
  });

  return collector;
}

async function readCspViolations(page: Page) {
  return page.evaluate(() => {
    const win = window as unknown as {
      __compatCsp?: Array<{ directive: string; blockedUri: string; sourceFile: string }>;
    };
    return win.__compatCsp ?? [];
  });
}

function trackDocumentLoads(page: Page, pathPrefix: string): { count: () => number } {
  let docLoads = 0;
  page.on('request', (req) => {
    if (req.resourceType() !== 'document') return;
    try {
      if (new URL(req.url()).pathname.startsWith(pathPrefix)) {
        docLoads += 1;
      }
    } catch {
      // Ignore malformed URLs
    }
  });
  return {
    count: () => docLoads,
  };
}

const dineInSubmission = {
  orderId: 901,
  orderCode: 'HD-COMPAT-0901',
  status: 'PENDING' as const,
  tableLabel: 'Bàn 01',
  createdAt: '2026-12-27T05:00:00.000Z',
  note: null,
  totalAmount: 59000,
  items: [
    {
      id: 9011,
      productId: 1,
      productName: PRODUCT_NAMES[0],
      quantity: 1,
      unitPrice: 59000,
      lineTotal: 59000,
      batchNo: 1,
      kitchenStatus: 'NEW' as const,
      itemNote: 'Ít cay',
      modifiers: [],
      createdAt: '2026-12-27T05:00:00.000Z',
    },
  ],
};

test.describe('QR browser compatibility, CSP parity & boot resilience (3-engine production dist)', () => {
  test('1. Happy: dine-in /q/:token and takeaway /qr/:token load, select, and submit with 0 CSP/page errors', async ({
    page,
  }) => {
    const diag = await attachDiagnostics(page);
    await installResponsiveFixture(page, QR_PATH, 100, { qrOrderSubmission: dineInSubmission });

    await expect(page.getByTestId('qr-product-grid')).toBeVisible();
    await page.getByTestId('qr-product-card-1').getByRole('button', { name: /^Chọn/ }).click();
    await page.getByTestId('modifier-note-input').fill('Ít cay');
    await page.getByTestId('confirm-modifier-btn').click();
    await page.getByRole('button', { name: /Xem chi tiết giỏ hàng/i }).click();
    await expect(page.getByTestId('qr-cart-sheet')).toBeVisible();
    await page.getByTestId('qr-cart-submit-btn').click();
    await expect(page.getByTestId('qr-status-banner')).toBeVisible();

    expect(diag.pageErrors).toEqual([]);
    expect(diag.consoleErrors).toEqual([]);
    expect(await readCspViolations(page)).toEqual([]);

    // Also verify takeaway /qr/:token
    await installResponsiveFixture(page, TAKEAWAY_PATH, 100, {
      qrTakeaway: true,
      qrOrderSubmission: { ...dineInSubmission, orderId: 902, tableLabel: 'Mang về #12' },
    });
    await expect(page.getByTestId('qr-product-grid')).toBeVisible();
    expect(diag.pageErrors).toEqual([]);
    expect(await readCspViolations(page)).toEqual([]);
  });

  test('2. Happy: guest QR boot path never loads cashier print-slips, touch-shell, or app-shell chunks', async ({
    page,
  }) => {
    const diag = await attachDiagnostics(page);
    await installResponsiveFixture(page, QR_PATH, 100);
    await expect(page.getByTestId('qr-product-grid')).toBeVisible();

    const leaked = diag.requestedUrls.filter((u) =>
      /\/assets\/(?:print-slips|touch-shell|staff-shell-layout|app-shell)-/.test(u),
    );
    expect(leaked).toEqual([]);
    expect(diag.pageErrors).toEqual([]);
    expect(await readCspViolations(page)).toEqual([]);
  });

  test('3. Happy: staff POS and Touch POS lazy-load StaffShellLayout + ThermalPrintProvider cleanly', async ({
    page,
  }) => {
    const diag = await attachDiagnostics(page);
    await installResponsiveFixture(page, '/pos', 100);
    await expect(page.locator('[data-app-content="true"]')).toBeVisible();
    expect(diag.pageErrors).toEqual([]);
    expect(await readCspViolations(page)).toEqual([]);

    await installResponsiveFixture(page, '/pos/touch', 100);
    await expect(page.locator('html')).toHaveAttribute('data-pos-touch', 'true');
    expect(diag.pageErrors).toEqual([]);
    expect(await readCspViolations(page)).toEqual([]);
  });

  test('4. Negative: single stale-deploy 404 on main-*.js auto-reloads once and recovers cleanly', async ({
    page,
  }) => {
    const diag = await attachDiagnostics(page);
    const docs = trackDocumentLoads(page, '/q/');
    await page.route('**/assets/main-*.js', (route) => {
      if (docs.count() <= 1) {
        return route.fulfill({ status: 404, contentType: 'text/plain', body: 'Stale chunk' });
      }
      return route.continue();
    });

    await setupMockApi(page, { authenticated: false, qrProductNames: PRODUCT_NAMES });
    await page.goto(QR_PATH);
    await expect(page.getByTestId('qr-product-grid')).toBeVisible();
    expect(docs.count()).toBe(2);
    expect(diag.pageErrors).toEqual([]);
    expect(await readCspViolations(page)).toEqual([]);
  });

  test('5. Negative: persistent 404 on main-*.js reloads once, stops looping, shows guest fallback, redacts token', async ({
    page,
  }) => {
    const diag = await attachDiagnostics(page);
    const docs = trackDocumentLoads(page, '/q/');
    await page.route('**/assets/main-*.js', (route) =>
      route.fulfill({ status: 404, contentType: 'text/plain', body: 'Gone' }),
    );

    await page.goto(QR_PATH);
    const fallback = page.getByTestId('boot-guard-fallback');
    await expect(fallback).toBeVisible();
    await expect(fallback).toHaveAttribute('data-audience', 'guest');
    await expect(fallback.getByTestId('boot-guard-reload-btn')).toBeVisible();
    const html = await fallback.innerHTML();
    expect(html).not.toMatch(/\/pos|\/dashboard|\/login/);
    expect(docs.count()).toBe(2);

    await page.waitForTimeout(300);
    expect(docs.count()).toBe(2);

    await expect.poll(() => diag.telemetryPayloads.length).toBe(1);
    expect(diag.telemetryPayloads[0]?.pageUrl).toBe('/q/[REDACTED]');
  });

  test('5b. Negative + Recovery: clicking "Tải lại trang" on fallback after deploy recovers to QR menu via _fnb_t cache-buster', async ({
    page,
  }) => {
    const diag = await attachDiagnostics(page);
    let failMain = true;
    await page.route('**/assets/main-*.js', (route) => {
      if (failMain) {
        return route.fulfill({ status: 404, contentType: 'text/plain', body: 'Gone' });
      }
      return route.continue();
    });

    await setupMockApi(page, { authenticated: false, qrProductNames: PRODUCT_NAMES });
    await page.goto(QR_PATH);
    const fallback = page.getByTestId('boot-guard-fallback');
    await expect(fallback).toBeVisible();
    await expect(fallback).toHaveAttribute('data-audience', 'guest');

    // Recover server/deploy and click manual reload button
    failMain = false;
    await fallback.getByTestId('boot-guard-reload-btn').click();
    await expect(page.getByTestId('qr-product-grid')).toBeVisible();
    expect(page.url()).toContain('_fnb_t=');
    expect(diag.pageErrors).toEqual([]);
    expect(await readCspViolations(page)).toEqual([]);
  });

  test('6. Negative: persistent 404 on entry index-*.js triggers boot-guard reload + guest fallback', async ({
    page,
  }) => {
    const diag = await attachDiagnostics(page);
    const docs = trackDocumentLoads(page, '/q/');
    await page.route('**/assets/index-*.js', (route) =>
      route.fulfill({ status: 404, contentType: 'text/plain', body: 'Gone' }),
    );

    await page.goto(QR_PATH);
    const fallback = page.getByTestId('boot-guard-fallback');
    await expect(fallback).toBeVisible();
    await expect(fallback).toHaveAttribute('data-audience', 'guest');
    expect(docs.count()).toBe(2);

    await page.waitForTimeout(300);
    expect(docs.count()).toBe(2);

    await expect.poll(() => diag.telemetryPayloads.length).toBe(1);
    expect(diag.telemetryPayloads[0]?.pageUrl).toBe('/q/[REDACTED]');
  });

  test('7. Negative: persistent 404 on lazy qr-order-*.js renders guest error view (never blank)', async ({
    page,
  }) => {
    await attachDiagnostics(page);
    const docs = trackDocumentLoads(page, '/q/');
    await page.route('**/assets/qr-order-*.js', (route) =>
      route.fulfill({ status: 404, contentType: 'text/plain', body: 'Missing QR chunk' }),
    );

    await page.goto(QR_PATH);
    const errRoot = page.getByTestId('route-error-root');
    await expect(errRoot).toBeVisible();
    const text = await errRoot.innerText();
    expect(text).not.toContain("reading 'QrOrderPage'");
    expect(text).not.toContain('Về trang chính POS');
    expect(docs.count()).toBeLessThanOrEqual(2);
  });

  test('8. Negative: preload CSS main-*.css 404 triggers recovery/fallback instead of silent white screen', async ({
    page,
  }) => {
    await attachDiagnostics(page);
    const docs = trackDocumentLoads(page, '/q/');
    await page.route('**/assets/main-*.css', (route) =>
      route.fulfill({ status: 404, contentType: 'text/plain', body: 'Missing CSS' }),
    );

    await page.goto(QR_PATH);
    const fallback = page.getByTestId('boot-guard-fallback');
    await expect(fallback).toBeVisible();
    await expect(fallback).toHaveAttribute('data-audience', 'guest');
    expect(docs.count()).toBe(2);

    // Ensure React never mounts unstyled HTML over the boot-guard fallback
    await page.waitForTimeout(300);
    await expect(fallback).toBeVisible();
  });

  test('9. Negative: stalled main-*.js network request triggers boot-guard watchdog timeout fallback', async ({
    page,
  }) => {
    await attachDiagnostics(page);
    await page.route('**/q/*', async (route) => {
      const url = route.request().url();
      if (url.includes('/api/')) return route.fallback();
      const resp = await route.fetch();
      const html = (await resp.text()).replace(
        '<script src="/boot-guard.js"></script>',
        '<script src="/boot-guard.js" data-timeout-ms="1500"></script>',
      );
      await route.fulfill({ response: resp, body: html });
    });
    await page.route('**/assets/main-*.js', () => {
      // Intentionally stall to simulate frozen mobile connection
    });

    await page.goto(QR_PATH, { waitUntil: 'commit' });
    const fallback = page.getByTestId('boot-guard-fallback');
    await expect(fallback).toBeVisible({ timeout: 8_000 });
    await expect(fallback).toHaveAttribute('data-reason', 'TIMEOUT');
  });

  test('10. Negative: blocked Storage API and corrupt localStorage JSON do not break QR ordering', async ({
    page,
  }) => {
    const diag = await attachDiagnostics(page);
    await page.addInitScript(() => {
      for (const method of ['getItem', 'setItem', 'removeItem']) {
        Object.defineProperty(Storage.prototype, method, {
          configurable: true,
          value: () => {
            throw new DOMException('Blocked by privacy shield', 'SecurityError');
          },
        });
      }
    });

    await installResponsiveFixture(page, QR_PATH, 100, { qrOrderSubmission: dineInSubmission });
    await expect(page.getByTestId('qr-product-grid')).toBeVisible();
    await page.getByTestId('qr-product-card-1').getByRole('button', { name: /^Chọn/ }).click();
    await page.getByTestId('confirm-modifier-btn').click();
    await page.getByRole('button', { name: /Xem chi tiết giỏ hàng/i }).click();
    await page.getByTestId('qr-cart-submit-btn').click();
    await expect(page.getByTestId('qr-status-banner')).toBeVisible();
    expect(diag.pageErrors).toEqual([]);
  });

  test('10b. Negative: corrupt JSON in localStorage recovers cleanly to defaults', async ({ page }) => {
    const diag = await attachDiagnostics(page);
    await page.addInitScript(() => {
      localStorage.setItem('fnb-ui-preferences', '{broken-json');
      localStorage.setItem('fnb-thermal-printer-device-config', '{broken-json');
      localStorage.setItem('store_settings_cache', '{broken-json');
      localStorage.setItem('fnb_qr_draft_cart_demo', '{broken-json');
    });

    await installResponsiveFixture(page, QR_PATH, 100);
    await expect(page.getByTestId('qr-product-grid')).toBeVisible();
    expect(diag.pageErrors).toEqual([]);
  });

  test('11. Negative: simulated legacy iOS 12.2 / Chrome 66-71 missing Web APIs (incl. BigInt) still boots and submits QR order', async ({
    page,
  }) => {
    const diag = await attachDiagnostics(page);
    await page.addInitScript(() => {
      const g = globalThis as Record<string, unknown>;
      g.ResizeObserver = undefined;
      g.structuredClone = undefined;
      g.BroadcastChannel = undefined;
      try {
        Object.defineProperty(g, 'BigInt', { configurable: true, writable: true, value: undefined });
      } catch {
        // Ignore if engine marks BigInt non-configurable
      }
      Object.defineProperty(Object, 'fromEntries', { configurable: true, writable: true, value: undefined });
      Object.defineProperty(Object, 'hasOwn', { configurable: true, writable: true, value: undefined });
      Object.defineProperty(Promise, 'allSettled', { configurable: true, writable: true, value: undefined });
      Object.defineProperty(window, 'visualViewport', { configurable: true, value: undefined });
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
      if (g.crypto && typeof g.crypto === 'object') {
        Object.defineProperty(g.crypto, 'randomUUID', { configurable: true, value: undefined });
      }
    });

    await installResponsiveFixture(page, QR_PATH, 100, { qrOrderSubmission: dineInSubmission });
    await expect(page.getByTestId('qr-product-grid')).toBeVisible();
    await page.getByTestId('qr-product-card-1').getByRole('button', { name: /^Chọn/ }).click();
    await expect(page.getByTestId('confirm-modifier-btn')).toBeVisible();
    await page.getByTestId('confirm-modifier-btn').click();
    await page.getByRole('button', { name: /Xem chi tiết giỏ hàng/i }).click();
    await page.getByTestId('qr-cart-submit-btn').click();
    await expect(page.getByTestId('qr-status-banner')).toBeVisible();
    expect(diag.pageErrors).toEqual([]);
  });

  test('12. Negative: JavaScript disabled renders Vietnamese noscript message instead of blank page', async ({
    browser,
    baseURL,
  }: {
    browser: Browser;
    baseURL?: string;
  }) => {
    const ctx = await browser.newContext({ baseURL, javaScriptEnabled: false });
    try {
      const p = await ctx.newPage();
      await p.goto(QR_PATH);
      await expect(p.locator('noscript')).toBeAttached();
      const text = await p.locator('body').innerText();
      expect(text).toContain('JavaScript');
    } finally {
      await ctx.close();
    }
  });

  test('13. Negative: post-mount Zalo injected error (isReCreate) does not trigger fallback or telemetry', async ({
    page,
  }) => {
    const diag = await attachDiagnostics(page);
    await installResponsiveFixture(page, QR_PATH, 100);
    await expect(page.getByTestId('qr-product-grid')).toBeVisible();

    await page.evaluate(() => {
      const err = new ReferenceError('isReCreate is not defined');
      window.dispatchEvent(new ErrorEvent('error', { message: 'Uncaught ReferenceError: isReCreate is not defined', error: err }));
    });
    await page.waitForTimeout(300);

    await expect(page.getByTestId('qr-product-grid')).toBeVisible();
    await expect(page.getByTestId('boot-guard-fallback')).toHaveCount(0);
    expect(diag.telemetryPayloads).toEqual([]);
  });

  test('14. Edge: multi-UA & narrow viewports (280x240, 320x568, 390x844) have 0 horizontal overflow on QR menu & fallback', async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(90_000);
    const uas = [
      'Mozilla/5.0 (Linux; Android 14; ) AppleWebKit/537.36 Chrome/124.0.0.0 Mobile Safari/537.36 Zalo android/261201901',
      'Mozilla/5.0 (Linux; Android 13; SM-A536E) AppleWebKit/537.36 Chrome/114.0.0.0 Mobile Safari/537.36 coc_coc_browser/114.0.120',
      'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 Brave/1.64.0 Chrome/123.0.0.0 Mobile Safari/537.36',
      'Mozilla/5.0 (Linux; Android 12; Pixel 6) AppleWebKit/537.36 Chrome/120.0.0.0 Mobile Safari/537.36 OPR/79.2.4195.76400',
      'Mozilla/5.0 (Linux; Android 13; SM-S918B) AppleWebKit/537.36 SamsungBrowser/23.0 Chrome/115.0.0.0 Mobile Safari/537.36',
      'Mozilla/5.0 (iPhone; CPU iPhone OS 12_5_7 like Mac OS X) AppleWebKit/605.1.15 Version/12.1.2 Mobile/15E148 Safari/604.1',
    ];
    const viewports = [
      { width: 280, height: 240 },
      { width: 320, height: 568 },
      { width: 390, height: 844 },
    ];

    for (const ua of uas) {
      const ctx = await browser.newContext({ baseURL, userAgent: ua, viewport: viewports[0] });
      try {
        const p = await ctx.newPage();
        await installResponsiveFixture(p, QR_PATH, 100);
        await expect(p.getByTestId('qr-product-grid')).toBeVisible();
        for (const vp of viewports) {
          await p.setViewportSize(vp);
          const overflow = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
          expect(overflow, `QR overflow at ${vp.width}x${vp.height} for UA ${ua}`).toBeLessThanOrEqual(1);
        }

      } finally {
        await ctx.close();
      }

      // Fresh context ensures immutable cache from ctx never masks the 404 route on WebKit
      const fbCtx = await browser.newContext({ baseURL, userAgent: ua, viewport: { width: 280, height: 240 } });
      try {
        const fbPage = await fbCtx.newPage();
        await fbPage.route('**/assets/main-*.js', (route) =>
          route.fulfill({ status: 404, contentType: 'text/plain', body: 'Gone' }),
        );
        await fbPage.goto(QR_PATH);
        const fb = fbPage.getByTestId('boot-guard-fallback');
        await expect(fb).toBeVisible();
        const fbOverflow = await fbPage.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(fbOverflow, `Fallback overflow for UA ${ua}`).toBeLessThanOrEqual(1);
        await expect(fb.getByTestId('boot-guard-reload-btn')).toBeVisible();
      } finally {
        await fbCtx.close();
      }
    }
  });

  test('15. Negative: production dist + strict CSP handles QR 404, Wi-Fi 403, menu 500, and order submit 500 without blank screen', async ({
    page,
  }) => {
    const diag = await attachDiagnostics(page);
    await setupMockApi(page, { authenticated: false, qrProductNames: PRODUCT_NAMES });

    let menuResponse: { status: number; body: Record<string, unknown> } = {
      status: 404,
      body: {
        statusCode: 404,
        code: 'QR_TOKEN_INVALID',
        message: 'Mã QR không hợp lệ hoặc đã thay đổi',
      },
    };
    await page.route('**/api/v1/public/menu**', (route) =>
      route.fulfill({
        status: menuResponse.status,
        contentType: 'application/json',
        body: JSON.stringify(menuResponse.body),
      }),
    );

    // 1) Invalid QR token (404)
    await page.goto(QR_PATH);
    await expect(page.getByRole('heading', { name: /Mã QR không hợp lệ hoặc đã hết hạn/i })).toBeVisible();
    expect(await page.locator('body').innerText()).not.toMatch(/\/pos|\/dashboard|\/login/);
    expect(await readCspViolations(page)).toEqual([]);

    // 2) Wi-Fi lock (403)
    menuResponse = {
      status: 403,
      body: {
        statusCode: 403,
        code: 'QR_WIFI_REQUIRED',
        message: 'Vui lòng kết nối Wi-Fi của quán để đặt món',
      },
    };
    await page.goto(QR_PATH);
    await expect(page.locator('body')).toContainText(/Wi-?Fi/i);
    expect(await readCspViolations(page)).toEqual([]);

    // 3) Server 500 on menu fetch
    menuResponse = {
      status: 500,
      body: {
        statusCode: 500,
        code: 'INTERNAL_SERVER_ERROR',
        message: 'Hệ thống đang bận, vui lòng thử lại',
      },
    };
    await page.goto(QR_PATH);
    await expect(page.locator('button', { hasText: /Thử lại|Tải lại/i }).first()).toBeVisible();
    expect(await readCspViolations(page)).toEqual([]);

    // 4) Order submit POST 500 retains selected item and never blanks page
    await page.unroute('**/api/v1/public/menu**');
    await page.route('**/api/v1/public/orders/qr**', (route) =>
      route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({
          statusCode: 500,
          code: 'INTERNAL_SERVER_ERROR',
          message: 'Không thể gửi đơn lúc này',
        }),
      }),
    );
    await page.goto(QR_PATH);
    await expect(page.getByTestId('qr-product-grid')).toBeVisible();
    await page.getByTestId('qr-product-card-1').getByRole('button', { name: /^Chọn/ }).click();
    await page.getByTestId('confirm-modifier-btn').click();
    await page.getByRole('button', { name: /Xem chi tiết giỏ hàng/i }).click();
    await expect(page.getByTestId('qr-cart-sheet')).toBeVisible();
    await page.getByTestId('qr-cart-submit-btn').click();
    // Sheet closes gracefully on 500 while retaining the selected item in the cart bar (never blank)
    await expect(page.getByRole('button', { name: /Gửi đặt món \(1\)/i })).toBeVisible();
    await expect(page.getByTestId('qr-product-grid')).toBeVisible();
    expect(diag.pageErrors).toEqual([]);
    expect(await readCspViolations(page)).toEqual([]);
  });
});
