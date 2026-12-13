import { devices, expect, test, type Browser, type Page } from '@playwright/test';

import { installResponsiveFixture, PRODUCT_NAMES, QR_PATH, TAKEAWAY_PATH } from './utils/responsive-fixture';

const iphone = devices['iPhone 13'];
const shortScreen = { width: 280, height: 240 };
const endpoint = 'https://web.push.apple.com/qa-subscription';
const keys = { p256dh: 'B'.repeat(65), auth: 'A'.repeat(22) };
const note = 'Để riêng nước, cảm ơn';

async function withZaloGuest(
  browser: Browser,
  baseURL: string | undefined,
  browserName: string,
  run: (page: Page) => Promise<void>,
) {
  const device = devices[browserName === 'webkit' ? 'iPhone 13' : 'Pixel 7'];
  const context = await browser.newContext({
    ...device, baseURL, serviceWorkers: 'block', userAgent: device.userAgent + ' Zalo-QA',
  });
  try {
    const page = await context.newPage();
    await page.addInitScript(() => {
      for (const key of ['clipboard', 'share', 'canShare']) {
        Object.defineProperty(navigator, key, { configurable: true, value: undefined });
      }
      Object.defineProperty(window, 'open', { configurable: true, value: () => null });
      for (const method of ['getItem', 'setItem', 'removeItem']) {
        Object.defineProperty(Storage.prototype, method, {
          configurable: true,
          value: () => { throw new DOMException('Storage blocked in embedded browser', 'SecurityError'); },
        });
      }
    });
    await run(page);
  } finally {
    await context.close();
  }
}

const dineIn = {
  orderId: 321, orderCode: 'HD-QA-0321', status: 'PENDING' as const, tableLabel: 'Bàn 01',
  createdAt: '2026-12-13T05:00:00.000Z', note: null, totalAmount: 59000,
  items: [{
    id: 3211, productId: 1, productName: PRODUCT_NAMES[0], quantity: 1, unitPrice: 59000,
    lineTotal: 59000, batchNo: 1, kitchenStatus: 'NEW' as const, itemNote: note,
    modifiers: [], createdAt: '2026-12-13T05:00:00.000Z',
  }],
};
const takeawayNumber = 27;

for (const takeaway of [false, true]) {
  test(`Zalo handoff ${takeaway ? 'takeaway' : 'table'} preserves checkout with limited embedded APIs`, async ({
    browser, baseURL, browserName,
  }) => {
    await withZaloGuest(browser, baseURL, browserName, async (page) => {
      const path = takeaway ? TAKEAWAY_PATH.replace('/qr/', '/q/') : QR_PATH.replace('/q/', '/qr/');
      await installResponsiveFixture(page, path + '?from=qr#menu', 150, {
        qrTakeaway: takeaway,
        qrOrderSubmission: takeaway ? {
          ...dineIn, orderId: 322, orderCode: 'HD-QA-0322', tableLabel: `Mang về #${takeawayNumber}`,
        } : dineIn,
      });
      await page.setViewportSize(shortScreen);
      await expect(page.getByTestId('qr-product-grid')).toBeVisible();
      await page.getByTestId('qr-product-card-1').getByRole('button', { name: /^Chọn/ }).tap();
      await page.getByTestId('modifier-note-input').fill(note);
      await page.getByTestId('confirm-modifier-btn').tap();
      await page.getByRole('button', { name: /Xem chi tiết giỏ hàng/i }).tap();
      await expect(page.getByTestId('qr-cart-sheet')).toContainText(note);
      const response = page.waitForResponse((entry) =>
        entry.url().endsWith('/public/orders/qr') && entry.request().method() === 'POST',
      );
      await page.getByTestId('qr-cart-submit-btn').tap();
      const submitted = await response;
      expect(submitted.status()).toBe(201);
      expect(submitted.request().postDataJSON()).toMatchObject({
        qrToken: path.split('/').at(-1),
        items: [{ productId: 1, quantity: 1, itemNote: note }],
      });
      if (takeaway) {
        await expect(page.getByTestId('qr-takeaway-ticket-number')).toContainText(String(takeawayNumber));
      } else {
        await expect(page.getByTestId('qr-status-banner')).toBeVisible();
        await page.getByTestId('qr-placed-orders-bar').tap();
        await expect(page.getByTestId('qr-placed-orders-sheet')).toContainText(PRODUCT_NAMES[0]);
      }
    });
  });
}

test('Zalo handoff shows the invalid QR notice and can retry the embedded menu', async ({
  browser, baseURL, browserName,
}) => {
  await withZaloGuest(browser, baseURL, browserName, async (page) => {
    let invalid = true;
    await installResponsiveFixture(page, QR_PATH, 150, {}, (guest) =>
      guest.route('**/api/v1/public/menu?*', (route) => invalid
        ? route.fulfill({ status: 404, json: { statusCode: 404, message: 'Mã QR đã hết hiệu lực' } })
        : route.fallback()),
    );
    await page.setViewportSize(shortScreen);
    const error = page.getByTestId('qr-order-error-screen');
    await expect(error).toBeVisible();
    await expect(error).toHaveAttribute('data-error-key', '404');
    await expect(error.getByRole('heading')).toContainText(/mã QR/i);
    invalid = false;
    await error.getByTestId('error-retry-btn').tap();
    await expect(page.getByTestId('qr-product-grid')).toBeVisible();
  });
});

type PushOptions = {
  available?: boolean;
  installed?: boolean;
  tablet?: boolean;
  subscription?: boolean;
  permission?: NotificationPermission;
  prompt?: 'grant' | 'deny' | 'reject-once';
  failure?: 'subscribe' | 'subscribe-stalls' | 'unsubscribe';
  scheduled?: boolean;
};

async function openPush(page: Page, settings: PushOptions = {}) {
  await page.addInitScript(({ settings, endpoint, keys }) => {
    const available = settings.available ?? true;
    Object.defineProperty(navigator, 'standalone', { configurable: true, value: settings.installed ?? true });
    if (settings.tablet) {
      Object.defineProperty(navigator, 'userAgent', { configurable: true, value: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/27.2 Safari/605.1.15' });
      Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, value: 5 });
    }
    if (!available) {
      Reflect.deleteProperty(window, 'PushManager');
      Reflect.deleteProperty(window, 'Notification');
      return;
    }
    const record = { prompts: 0, subscriptions: 0, unsubscribe: 0, gesture: false };
    Object.assign(window, { qaPush: record });
    let subscribed = settings.subscription || sessionStorage.getItem('qa-push-active') === 'true';
    let permission = settings.permission ?? (subscribed ? 'granted' : 'default');
    const subscription = {
      endpoint, toJSON: () => ({ endpoint, keys }),
      unsubscribe: async () => {
        if (++record.unsubscribe === 1 && settings.failure === 'unsubscribe') {
          throw new DOMException('Push service not available', 'AbortError');
        }
        subscribed = false;
        sessionStorage.removeItem('qa-push-active');
        return true;
      },
    };
    Object.defineProperty(window, 'PushManager', { configurable: true, value: function PushManager() {} });
    Object.defineProperty(window, 'Notification', {
      configurable: true, value: {
        get permission() { return permission; },
        requestPermission: async () => {
          record.prompts++;
          record.gesture = navigator.userActivation?.isActive ?? false;
          if (settings.prompt === 'reject-once' && record.prompts === 1) {
            throw new DOMException('Permission prompt unavailable', 'NotAllowedError');
          }
          permission = settings.prompt === 'deny' ? 'denied' : 'granted';
          return permission;
        },
      },
    });
    const registration = { pushManager: {
      getSubscription: async () => subscribed ? subscription : null,
      subscribe: async () => {
        if (++record.subscriptions === 1) {
          if (settings.failure === 'subscribe') {
            throw new DOMException('Push service not available', 'AbortError');
          }
          if (settings.failure === 'subscribe-stalls') return new Promise<never>(() => {});
        }
        subscribed = true;
        sessionStorage.setItem('qa-push-active', 'true');
        return subscription;
      },
    } };
    Object.defineProperty(navigator.serviceWorker, 'getRegistration', { configurable: true, value: async () => registration });
  }, { settings, endpoint, keys });
  await installResponsiveFixture(page, '/pos', 100, {}, async (staff) => {
    await staff.route('**/api/v1/pos/push/vapid-public-key', (route) =>
      route.fulfill({ json: { publicKey: 'B'.repeat(64) } }),
    );
    await staff.route('**/api/v1/pos/push/subscriptions', (route) =>
      route.fulfill({ json: { subscribed: route.request().method() !== 'DELETE', activeCount: route.request().method() === 'DELETE' ? 0 : 1 } }),
    );
    await staff.route('**/api/v1/pos/push/test', (route) =>
      route.fulfill({ json: { scheduled: settings.scheduled ?? true, delaySeconds: 5, activeSubscriptions: settings.scheduled === false ? 0 : 1 } }),
    );
  });
}

const pushToggle = (page: Page) => page.getByTestId('mobile-alerts-push-toggle');
const pushMessage = (page: Page) => page.getByTestId('mobile-alerts-push-message');
const active = (page: Page) => page.getByTestId('mobile-alerts-push-active');
const request = (page: Page, resource: string, method = 'POST') =>
  page.waitForRequest((entry) => entry.url().endsWith('/pos/push/' + resource) && entry.method() === method);
async function alertMenu(page: Page) {
  await page.getByTestId('mobile-alerts-menu-trigger').tap();
  return page.getByTestId('mobile-alerts-popover');
}

test.describe('iOS POS PWA', () => {
  const { viewport, isMobile, hasTouch, deviceScaleFactor, userAgent } = iphone;
  test.use({ viewport, isMobile, hasTouch, deviceScaleFactor, userAgent });

  test('Safari tab exposes the complete home screen installation guide in a short viewport', async ({ page }) => {
    await openPush(page, { installed: false, available: false });
    await page.setViewportSize(shortScreen);
    await alertMenu(page);
    const guide = page.getByTestId('ios-pwa-install-guide');
    await guide.scrollIntoViewIfNeeded();
    await expect(guide).toBeVisible();
    await expect(guide).toContainText('Thêm vào Màn hình chính');
    await expect(pushToggle(page)).toBeDisabled();
    expect(await guide.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  });

  test('PWA permission denial stops registration and explains how to re-enable notifications', async ({ page }) => {
    const requests: string[] = [];
    page.on('request', (r) => { if (r.url().includes('/pos/push/')) requests.push(r.url()); });
    await openPush(page, { prompt: 'deny' });
    await page.setViewportSize(shortScreen);
    await alertMenu(page);
    await pushToggle(page).tap();
    await expect(pushMessage(page)).toContainText('đã từ chối quyền thông báo');
    await expect(active(page)).toHaveCount(0);
    expect(requests).toEqual([]);
  });

  test('PWA permission prompt failure gives actionable feedback and allows retry', async ({ page }) => {
    await openPush(page, { prompt: 'reject-once' });
    await alertMenu(page);
    await pushToggle(page).tap();
    await expect(pushMessage(page)).toContainText('Không thể yêu cầu quyền thông báo');
    await expect(pushToggle(page)).toBeEnabled();
    const posted = request(page, 'subscriptions');
    await pushToggle(page).tap();
    expect((await posted).postDataJSON()).toMatchObject({ endpoint, keys });
    await expect(active(page)).toBeVisible();
  });

  test('PWA subscription transport failure can retry and five-second send reports no active session', async ({ page }) => {
    await openPush(page, { failure: 'subscribe', scheduled: false });
    await alertMenu(page);
    await pushToggle(page).tap();
    await expect(pushMessage(page)).toContainText('chưa hỗ trợ dịch vụ đẩy nền');
    const posted = request(page, 'subscriptions');
    await pushToggle(page).tap();
    expect((await posted).postDataJSON()).toMatchObject({ endpoint, keys });
    await expect(active(page)).toBeVisible();
    const sent = request(page, 'test');
    await page.getByTestId('mobile-alerts-push-test-btn').tap();
    expect((await sent).postDataJSON()).toEqual({ delaySeconds: 5 });
    await expect(pushMessage(page)).toContainText('chưa có đăng ký Push hợp lệ');
  });

  test('PWA recovers the enable button when the OS push service does not respond', async ({ page }) => {
    await page.clock.install();
    await openPush(page, { failure: 'subscribe-stalls' });
    await alertMenu(page);
    await pushToggle(page).tap();
    await expect.poll(() => page.evaluate(() =>
      (window as Window & { qaPush: { subscriptions: number } }).qaPush.subscriptions,
    )).toBe(1);
    await page.clock.fastForward(16_000);
    await expect(pushMessage(page)).toContainText('Dịch vụ thông báo phản hồi quá lâu');
    await expect(pushToggle(page)).toBeEnabled();
    const posted = request(page, 'subscriptions');
    await pushToggle(page).tap();
    expect((await posted).postDataJSON()).toMatchObject({ endpoint, keys });
    await expect(active(page)).toBeVisible();
  });

  test('installed iPad with desktop Safari UA registers as iPadOS and rebinds on reload', async ({ page }) => {
    await page.setViewportSize({ width: 820, height: 1094 });
    await openPush(page, { tablet: true });
    await alertMenu(page);
    await expect(page.getByTestId('ios-pwa-install-guide')).toHaveCount(0);
    const posted = request(page, 'subscriptions');
    await pushToggle(page).tap();
    expect((await posted).postDataJSON()).toMatchObject({ endpoint, keys, deviceLabel: 'iPad (iPadOS)' });
    await expect(active(page)).toBeVisible();
    const rebound = request(page, 'subscriptions');
    await page.reload();
    expect((await rebound).postDataJSON()).toMatchObject({ endpoint, keys, deviceLabel: 'iPad (iPadOS)' });
    await alertMenu(page);
    await expect(active(page)).toBeVisible();
    expect(await page.evaluate(() => (window as Window & { qaPush: { prompts: number } }).qaPush.prompts)).toBe(0);
  });

  test('PWA does not report disabled when browser unsubscribe fails, and can retry', async ({ page }) => {
    await openPush(page, { permission: 'granted', subscription: true, failure: 'unsubscribe' });
    await alertMenu(page);
    await expect(active(page)).toBeVisible();
    await pushToggle(page).tap();
    await expect(pushMessage(page)).toContainText('Chưa tắt được thông báo đẩy');
    await expect(active(page)).toBeVisible();
    const deleted = request(page, 'subscriptions', 'DELETE');
    await pushToggle(page).tap();
    expect((await deleted).postDataJSON()).toEqual({ endpoint });
    await expect(active(page)).toHaveCount(0);
    await expect(pushMessage(page)).toContainText('Đã tắt thông báo đẩy');
  });
});

test('PWA worker presents test and pending alerts without a foreground window, suppresses stale alerts, and routes notification taps', async ({
  page, request,
}) => {
  const worker = await request.get('/sw.js');
  expect(worker.ok()).toBe(true);
  await page.goto('/login');
  const events = await page.evaluate(async (source) => {
    type EventHandler = (event: {
      data?: { json: () => object };
      notification?: { data: { url: string }; close: () => void };
      waitUntil: (job: Promise<unknown>) => void;
    }) => void;
    const handlers = new Map<string, EventHandler>();
    const shown: { title: string; tag: string; path: string }[] = [];
    const routes: string[] = [];
    const closed: string[] = [];
    const checked: string[] = [];
    let pending = true;
    const notifications = [{
      tag: 'qr-new-42', close: () => closed.push('qr-new-42'),
    }, {
      tag: 'qr-new-421', close: () => closed.push('qr-new-421'),
    }];
    const worker = {
      location: { origin: location.origin },
      addEventListener: (event: string, handler: EventHandler) => handlers.set(event, handler),
      registration: {
        getNotifications: async () => notifications,
        showNotification: async (title: string, options: { tag: string; data: { url: string } }) => {
          shown.push({ title, tag: options.tag, path: options.data.url });
        },
      },
      clients: {
        matchAll: async () => [],
        openWindow: async (path: string) => { routes.push(path); },
      },
    };
    const fetchPending = async (input: string) => {
      checked.push(new URL(input).searchParams.get('orderId') ?? '');
      return Response.json({ stillPending: pending });
    };
    new Function('self', 'fetch', source)(worker, fetchPending);
    async function push(payload: object) {
      let handled: Promise<unknown> | undefined;
      handlers.get('push')?.({ data: { json: () => payload }, waitUntil: (job) => { handled = job; } });
      if (!handled) throw new Error('The worker did not handle a push event.');
      await handled;
    }
    await push({ kind: 'TEST_PING', title: 'Kiểm tra báo đơn POS thành công', tag: 'pos-push-test-4', url: '/pos' });
    await push({ kind: 'QR_NEW', title: 'Có đơn QR mới', orderId: 42, tag: 'qr-new-42', url: '/pos?orderId=42' });
    pending = false;
    await push({ kind: 'QR_ADDON', title: 'Có món gọi thêm', orderId: 42, tag: 'qr-addon-42-2', url: '/pos?orderId=42' });
    let clicked: Promise<unknown> | undefined;
    handlers.get('notificationclick')?.({
      notification: { data: { url: shown[1].path }, close: () => closed.push('tapped') },
      waitUntil: (job) => { clicked = job; },
    });
    if (!clicked) throw new Error('The worker did not handle a tap.');
    await clicked;
    return { shown, checked, routes, closed };
  }, await worker.text());
  expect(events).toEqual({
    shown: [
      { title: 'Kiểm tra báo đơn POS thành công', tag: 'pos-push-test-4', path: '/pos' },
      { title: 'Có đơn QR mới', tag: 'qr-new-42', path: '/pos?orderId=42' },
    ],
    checked: ['42', '42'],
    routes: ['/pos?orderId=42'],
    closed: ['qr-new-42', 'tapped'],
  });
});
