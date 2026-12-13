import { devices, expect, test, type Locator, type Page } from '@playwright/test';
import jsQR from 'jsqr';

import { MOCK_TAKEAWAY_QR_TOKEN } from './fixtures/api-mock';
import { installResponsiveFixture, PRODUCT_NAMES, QR_PATH, TAKEAWAY_PATH } from './utils/responsive-fixture';

function mobileProfile(browserName: string) {
  return devices[browserName === 'webkit' ? 'iPhone 13' : 'Pixel 7'];
}

test('tablet touch reaches POS actions after rotation and in a short window', async ({
  browser, browserName, baseURL,
}) => {
  const ipad = browserName === 'webkit';
  const landscape = devices[ipad ? 'iPad Mini landscape' : 'Galaxy Tab S9 landscape'];
  const portrait = devices[ipad ? 'iPad Mini' : 'Galaxy Tab S9'];
  const tablet = await browser.newContext({ ...landscape, baseURL });
  try {
    const page = await tablet.newPage();
    await installResponsiveFixture(page, '/pos/touch', 150);
    await expect(page.getByTestId('touch-table-card-1')).toBeVisible();
    expect(await page.evaluate(() => ({
      width: window.innerWidth,
      height: window.innerHeight,
      dpr: window.devicePixelRatio,
    }))).toEqual({ ...landscape.viewport, dpr: landscape.deviceScaleFactor });
    await page.getByTestId('touch-table-card-1').evaluate((card) => {
      card.addEventListener('touchstart', () => {
        document.documentElement.dataset.testTabletTouch = 'true';
      }, { once: true });
    });
    await page.getByTestId('touch-table-card-1').tap();
    await expect(page.locator('html')).toHaveAttribute('data-test-tablet-touch', 'true');
    const order = page.getByTestId('touch-order-screen');
    await expect(order.getByTestId('touch-split-kitchen')).toBeVisible();
    await expect(order.getByTestId('touch-provisional-bill')).toBeEnabled();

    await page.setViewportSize({ width: 1024, height: 640 });
    await order.getByTestId('touch-more-actions').tap();
    await page.getByTestId('touch-sheet-action-discount').tap();
    const discount = page.getByTestId('pos-discount-dialog');
    await expect(discount.getByTestId('pos-discount-code-input')).toBeEditable();
    await discount.getByTestId('discount-tab-manual').tap();
    await discount.getByRole('button', { name: 'Đóng', exact: true }).tap();
    await expect(discount).toBeHidden();

    await page.setViewportSize(portrait.viewport);
    if (ipad) {
      await expect(order).toBeVisible();
      await order.getByTestId('touch-table-action').tap();
      await expect(page.getByTestId('table-action-dialog')).toBeVisible();
    } else {
      await expect(page.getByTestId('touch-too-narrow')).toBeVisible();
      await page.getByRole('button', { name: 'Mở POS thường' }).tap();
      await expect(page).toHaveURL(/\/pos$/);
      await page.getByTestId('table-card-1').tap();
      await page.getByTestId('btn-checkout').tap();
      await page.getByTestId('checkout-option-all').tap();
      await expect(page.getByTestId('checkout-confirm-dialog')).toBeVisible();
    }
  } finally {
    await tablet.close();
  }
});

async function setKeyboardHeight(page: Page, browserName: string, height: number | null) {
  if (browserName === 'webkit') {
    await page.evaluate((newHeight) => {
      const viewport = window.visualViewport!;
      if (newHeight === null) {
        Reflect.deleteProperty(viewport, 'height');
      } else {
        Object.defineProperty(viewport, 'height', { configurable: true, value: newHeight });
      }
      viewport.dispatchEvent(new Event('resize'));
    }, height);
    return;
  }

  const { viewport } = mobileProfile(browserName);
  await page.setViewportSize({ width: viewport.width, height: height ?? viewport.height });
}

async function decodePrintedQr(image: Locator) {
  await expect(image).toBeVisible();
  const raster = await image.evaluate(async (element: HTMLImageElement) => {
    await element.decode();
    const canvas = document.createElement('canvas');
    canvas.width = element.naturalWidth;
    canvas.height = element.naturalHeight;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Cannot read the printed QR canvas.');
    context.drawImage(element, 0, 0);
    return {
      width: canvas.width,
      height: canvas.height,
      pixels: Array.from(context.getImageData(0, 0, canvas.width, canvas.height).data),
    };
  });
  const decoded = jsQR(new Uint8ClampedArray(raster.pixels), raster.width, raster.height);
  expect(decoded?.data).toBeTruthy();
  return new URL(decoded!.data);
}

for (const sample of [
  { name: 'table', button: 'print-pos-table-qr-btn-1', token: '01' + 'a'.repeat(62), takeaway: false },
  { name: 'takeaway', button: 'print-takeaway-qr-btn', token: MOCK_TAKEAWAY_QR_TOKEN, takeaway: true },
]) {
  test(`printed ${sample.name} QR opens the guest menu after a scanner handoff`, async ({
    page, browser, browserName, baseURL,
  }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await installResponsiveFixture(page, '/pos', 100);
    await page.getByTestId('open-table-manager-btn').click();
    await page.getByTestId(sample.button).click();
    const slip = page.getByTestId('thermal-table-qr-slip');
    const destination = await decodePrintedQr(slip.getByRole('img', { name: /^QR / }));
    expect(destination.origin).toBe(new URL(baseURL!).origin);
    expect(destination.pathname).toBe(`/q/${sample.token}`);

    const guest = await browser.newContext({ ...mobileProfile(browserName), baseURL });
    try {
      const orderPage = await guest.newPage();
      await installResponsiveFixture(orderPage, destination.pathname, 100, { qrTakeaway: sample.takeaway });
      await expect(orderPage.getByTestId('qr-product-grid')).toBeVisible();
      await expect(orderPage.getByTestId('qr-takeaway-mode-banner')).toHaveCount(sample.takeaway ? 1 : 0);
      await orderPage.getByTestId('qr-product-card-1').tap();
      await orderPage.getByTestId('confirm-modifier-btn').tap();
      await expect(orderPage.getByTestId('qr-product-cart-qty-1')).toHaveText('1');
    } finally {
      await guest.close();
    }
  });
}

for (const sample of [
  { name: 'table', path: QR_PATH, otherPath: TAKEAWAY_PATH, takeaway: false },
  { name: 'takeaway', path: TAKEAWAY_PATH, otherPath: QR_PATH, takeaway: true },
]) {
  test(`QR ${sample.name} restores quantities across aliases and expires the private draft after four hours`, async ({
    browser, browserName, baseURL,
  }) => {
    const context = await browser.newContext({ ...mobileProfile(browserName), baseURL });
    try {
      const page = await context.newPage();
      const startedAt = Date.parse('2026-12-13T07:00:00+07:00');
      const expiresAt = startedAt + 4 * 60 * 60_000;
      const token = sample.path.split('/').at(-1);
      const storedKey = `fnb_qr_draft_cart_${token}`;
      const alias = sample.path.replace(/^\/qr?\//, sample.takeaway ? '/q/' : '/qr/');
      const itemNote = 'Mang ra sau khi cả nhóm tới';
      const orderNote = 'Xin đợi khách ở quầy';
      await page.clock.setFixedTime(startedAt);
      await installResponsiveFixture(page, sample.path, 150);
      await page.getByTestId('qr-product-card-1').tap();
      await page.getByTestId('modifier-note-input').fill(itemNote);
      await page.getByRole('button', { name: 'Tăng số lượng', exact: true }).tap();
      await page.getByTestId('confirm-modifier-btn').tap();
      await page.getByRole('button', { name: /Giỏ hàng/i }).tap();
      const cart = page.getByTestId('qr-cart-sheet');
      if (sample.takeaway) await cart.getByTestId('qr-takeaway-note').fill(orderNote);
      await expect(cart).toContainText(itemNote);
      await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), storedKey)).toBeTruthy();
      const stored = (await page.evaluate((key) => localStorage.getItem(key), storedKey))!;
      expect(stored).not.toContain(itemNote);
      expect(stored).not.toContain(orderNote);
      expect(JSON.parse(stored)).toMatchObject({ expiresAt, items: [{ productId: 1, quantity: 2 }] });

      await page.goto(sample.otherPath);
      await expect(page.getByTestId('qr-product-grid')).toBeVisible();
      await expect(page.getByTestId('qr-product-cart-qty-1')).toHaveCount(0);
      await page.clock.setFixedTime(expiresAt - 1);
      await page.goto(alias);
      await expect(page.getByTestId('qr-product-cart-qty-1')).toHaveText('2');
      await page.getByRole('button', { name: /Giỏ hàng/i }).tap();
      await expect(cart).toBeVisible();
      await expect(cart.getByText(itemNote, { exact: false })).toHaveCount(0);
      if (sample.takeaway) await expect(cart.getByTestId('qr-takeaway-note')).toHaveValue('');
      expect(JSON.parse((await page.evaluate((key) => localStorage.getItem(key), storedKey))!)).toMatchObject({ expiresAt });

      await page.clock.setFixedTime(expiresAt);
      await page.reload();
      await expect(page.getByTestId('qr-product-grid')).toBeVisible();
      await expect(page.getByTestId('qr-product-cart-qty-1')).toHaveCount(0);
      expect(await page.evaluate((key) => localStorage.getItem(key), storedKey)).toBeNull();
    } finally {
      await context.close();
    }
  });
}

test('guest grants simulated GPS after a denial and the menu receives the coordinates', async ({
  browser, browserName, baseURL,
}) => {
  const mobile = await browser.newContext({ ...mobileProfile(browserName), baseURL });
  try {
    const page = await mobile.newPage();
    const coordinates = { latitude: 10.77258, longitude: 106.69819 };
    await page.addInitScript((coords) => {
      let firstRequest = true;
      Object.defineProperty(navigator.geolocation, 'getCurrentPosition', {
        value: (success: PositionCallback, failure?: PositionErrorCallback) => {
          if (firstRequest) {
            firstRequest = false;
            failure?.({ code: 1 } as GeolocationPositionError);
            return;
          }
          success({ coords } as GeolocationPosition);
        },
      });
    }, coordinates);
    await installResponsiveFixture(page, QR_PATH, 150, {}, async (guest) => {
      await guest.route('**/api/v1/public/menu**', async (route) => {
        const params = new URL(route.request().url()).searchParams;
        if (params.get('lat') === String(coordinates.latitude) && params.get('lng') === String(coordinates.longitude)) {
          await route.fallback();
          return;
        }
        await route.fulfill({
          status: 403,
          json: {
            statusCode: 403, code: 'QR_GEO_REQUIRED', message: 'Cần xác nhận vị trí tại quán.',
            details: { geoRadiusMeters: 75, wifiSsid: 'FNB-guest-lab' },
          },
        });
      });
    });
    const locked = page.getByTestId('qr-geo-lock-screen');
    const locate = locked.getByTestId('qr-verify-gps-btn');
    await expect(locked).toBeVisible();
    await expect(locked).toContainText(/quyền.*vị trí/i);
    const request = page.waitForRequest((entry) =>
      new URL(entry.url()).searchParams.get('lat') === String(coordinates.latitude),
    );
    await locate.tap();
    expect(new URL((await request).url()).searchParams.get('lng')).toBe(String(coordinates.longitude));
    await expect(locked).toBeHidden();
    await expect(page.getByTestId('qr-product-grid')).toBeVisible();
  } finally {
    await mobile.close();
  }
});

test('QR guest can submit from a simulated in-app browser without optional browser APIs', async ({
  browser, browserName, baseURL,
}) => {
  const device = mobileProfile(browserName);
  const context = await browser.newContext({
    ...device,
    baseURL,
    userAgent: `${device.userAgent} InAppBrowser-QA`,
    serviceWorkers: 'block',
  });
  try {
    const page = await context.newPage();
    await page.addInitScript(() => {
      for (const api of ['clipboard', 'share', 'canShare']) {
        Object.defineProperty(navigator, api, { value: undefined, configurable: true });
      }
    });
    await installResponsiveFixture(page, QR_PATH, 150, {
      qrOrderSubmission: {
        orderId: 101,
        orderCode: 'HD-20261212-0001',
        status: 'PENDING',
        tableLabel: 'Bàn 01',
        createdAt: '2026-12-12T10:00:00.000Z',
        note: null,
        totalAmount: 59_000,
        items: [{
          id: 1001,
          productId: 1,
          productName: PRODUCT_NAMES[0],
          quantity: 1,
          unitPrice: 59_000,
          lineTotal: 59_000,
          batchNo: 1,
          kitchenStatus: 'NEW',
          itemNote: null,
          modifiers: [],
          createdAt: '2026-12-12T10:00:00.000Z',
        }],
      },
    });
    await page.getByTestId('qr-product-card-1').tap();
    await page.getByTestId('confirm-modifier-btn').tap();
    await page.getByRole('button', { name: /Giỏ hàng/i }).tap();
    const response = page.waitForResponse((entry) =>
      entry.request().method() === 'POST' && entry.url().endsWith('/public/orders/qr'),
    );
    await page.getByTestId('qr-cart-submit-btn').tap();
    const submitted = await response;
    expect(submitted.status()).toBe(201);
    expect(submitted.request().postDataJSON()).toMatchObject({
      items: [{ productId: 1, quantity: 1 }],
    });
    await page.getByTestId('qr-placed-orders-bar').tap();
    await expect(page.getByTestId('qr-placed-orders-sheet')).toContainText(PRODUCT_NAMES[0]);
  } finally {
    await context.close();
  }
});

for (const viewport of [{ width: 390, height: 844 }, { width: 844, height: 390 }]) {
  test(`QR cart submit clears the simulated system gesture area at ${viewport.width} × ${viewport.height}`, async ({
    browser, browserName, baseURL,
  }) => {
    const bottom = 34;
    const context = await browser.newContext({
      ...mobileProfile(browserName), baseURL, viewport, serviceWorkers: 'block',
    });
    try {
      const page = await context.newPage();
      if (browserName === 'chromium') {
        const session = await context.newCDPSession(page);
        await session.send('Emulation.setSafeAreaInsetsOverride', { insets: { bottom } });
      } else {
        // Supply the inset in the stylesheet for WebKit's desktop test runtime.
        await page.route(/\/(?:assets\/[^/]+|src\/index)\.css(?:\?|$)/, async (route) => {
          const response = await route.fetch();
          const css = await response.text();
          await route.fulfill({
            response,
            body: css.replaceAll('env(safe-area-inset-bottom)', `${bottom}px`),
          });
        });
      }

      await installResponsiveFixture(page, QR_PATH, 150);
      await page.getByTestId('qr-product-card-1').getByRole('button', { name: 'Chọn', exact: true }).tap();
      await page.getByTestId('confirm-modifier-btn').tap();
      await page.getByRole('button', { name: /Giỏ hàng/i }).tap();
      const cart = page.getByTestId('qr-cart-sheet');
      const submit = cart.getByTestId('qr-cart-submit-btn');
      await expect(submit).toBeVisible();
      await cart.evaluate((element) => Promise.allSettled(element.getAnimations()
        .filter((animation) => Number.isFinite(animation.effect?.getComputedTiming().endTime))
        .map((animation) => animation.finished)));
      await submit.scrollIntoViewIfNeeded();
      await expect.poll(() => cart.evaluate((element) => parseFloat(getComputedStyle(element).paddingBottom)))
        .toBeGreaterThanOrEqual(bottom);
      await expect.poll(() => submit.evaluate((element) => innerHeight - element.getBoundingClientRect().bottom))
        .toBeGreaterThanOrEqual(bottom);
      await expect.poll(() => submit.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        const target = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
        return element.contains(target);
      })).toBe(true);
    } finally {
      await context.close();
    }
  });
}

test('simulated mobile keyboard keeps the QR note and restores the confirm button', async ({
  browser, browserName, baseURL,
}) => {
  const device = mobileProfile(browserName);
  const mobile = await browser.newContext({ ...device, baseURL });
  try {
    const page = await mobile.newPage();
    await installResponsiveFixture(page, QR_PATH, 150);
    await page.getByTestId('qr-product-card-1').tap();
    const sheet = page.getByTestId('modifier-selector-sheet');
    const note = sheet.getByTestId('modifier-note-input');
    const text = 'Ít cay, để rau riêng và nhớ ghi chú vào phần của khách mang về.';
    await note.tap();
    await setKeyboardHeight(page, browserName, 240);
    await expect(sheet).toHaveAttribute('data-keyboard-open', 'true');
    await note.fill(text);
    await sheet.getByTestId('qr-note-keyboard-done-btn').tap();
    await setKeyboardHeight(page, browserName, null);
    await expect(note).toHaveValue(text);
    await sheet.getByTestId('confirm-modifier-btn').tap();
    await expect(sheet).toBeHidden();
    await expect(page.getByTestId('qr-product-cart-qty-1')).toHaveText('1');
  } finally {
    await mobile.close();
  }
});

test('simulated installed mobile POS registers push and schedules a five-second test', async ({
  browser, browserName, baseURL,
}) => {
  const mobile = await browser.newContext({ ...mobileProfile(browserName), baseURL });
  try {
    const page = await mobile.newPage();
    const endpoint = 'https://push.invalid/fnb-test-endpoint';
    const keys = { p256dh: 'B'.repeat(65), auth: 'A'.repeat(22) };
    await page.addInitScript((payload) => {
      Object.defineProperty(navigator, 'standalone', { configurable: true, value: true });
      Object.defineProperty(window, 'PushManager', { configurable: true, value: function PushManagerMock() {} });
      Object.defineProperty(window, 'Notification', {
        configurable: true,
        value: { permission: 'default', requestPermission: async () => 'granted' },
      });
      let subscribed = false;
      const subscription = { toJSON: () => payload };
      const registration = {
        pushManager: {
          getSubscription: async () => subscribed ? subscription : null,
          subscribe: async () => {
            subscribed = true;
            return subscription;
          },
        },
      };
      Object.defineProperty(navigator.serviceWorker, 'getRegistration', {
        configurable: true,
        value: async () => registration,
      });
    }, { endpoint, keys });
    await installResponsiveFixture(page, '/pos', 100, {}, async (staff) => {
      await staff.route('**/api/v1/pos/push/vapid-public-key', (route) =>
        route.fulfill({ json: { publicKey: 'B'.repeat(64) } }),
      );
      await staff.route('**/api/v1/pos/push/subscriptions', (route) =>
        route.fulfill({ json: { subscribed: true, activeCount: 1 } }),
      );
      await staff.route('**/api/v1/pos/push/test', (route) =>
        route.fulfill({ json: { scheduled: true, delaySeconds: 5, activeSubscriptions: 1 } }),
      );
    });
    await page.getByTestId('mobile-alerts-menu-trigger').tap();
    const registration = page.waitForRequest((entry) =>
      entry.url().endsWith('/pos/push/subscriptions') && entry.method() === 'POST',
    );
    await page.getByTestId('mobile-alerts-push-toggle').tap();
    expect((await registration).postDataJSON()).toMatchObject({ endpoint, keys });
    await expect(page.getByTestId('mobile-alerts-push-active')).toBeVisible();
    const send = page.waitForRequest((entry) => entry.url().endsWith('/pos/push/test'));
    await page.getByTestId('mobile-alerts-push-test-btn').tap();
    expect((await send).postDataJSON()).toMatchObject({ delaySeconds: 5 });
    await expect(page.getByTestId('mobile-alerts-push-message')).toContainText('sau 5 giây');
  } finally {
    await mobile.close();
  }
});

test('small phone can switch from Touch subpages to the corresponding regular screen', async ({
  browser, browserName, baseURL,
}) => {
  const mobile = await browser.newContext({
    ...mobileProfile(browserName), baseURL, viewport: { width: 280, height: 240 },
  });
  try {
    const page = await mobile.newPage();
    await installResponsiveFixture(page, '/pos/touch/invoices', 150);
    const handoff = page.getByTestId('touch-too-narrow').getByRole('button', { name: 'Mở giao diện thường' });
    await expect(handoff).toBeVisible();
    await handoff.tap();
    await expect(page).toHaveURL(/\/invoices$/);
    await expect(page.getByTestId('invoice-keyword-input')).toBeVisible();
  } finally {
    await mobile.close();
  }
});

test('simulated numeric keyboard preserves the amounts and unlocks checkout after closing', async ({
  browser, browserName, baseURL,
}) => {
  const mobile = await browser.newContext({ ...mobileProfile(browserName), baseURL });
  try {
    const page = await mobile.newPage();
    await installResponsiveFixture(page, '/pos', 150);
    await page.getByTestId('table-card-1').tap();
    await page.getByTestId('btn-checkout').tap();
    await page.getByTestId('checkout-option-all').tap();
    const dialog = page.getByTestId('checkout-confirm-dialog');
    await dialog.getByTestId('payment-method-SPLIT').tap();
    const cash = dialog.getByTestId('split-cash-input');
    const transfer = dialog.getByTestId('split-transfer-input');
    await cash.tap();
    await expect(cash).toBeFocused();
    await setKeyboardHeight(page, browserName, 240);
    await cash.fill('149000');
    await transfer.fill('150000');
    await transfer.blur();
    await setKeyboardHeight(page, browserName, null);
    await expect(cash).toHaveValue(/149\D?000/);
    await expect(transfer).toHaveValue(/150\D?000/);
    await dialog.getByTestId('checkout-confirm-noprint-btn').tap({ trial: true });
    await dialog.getByTestId('checkout-cancel-btn').tap();
    await expect(dialog).toBeHidden();
  } finally {
    await mobile.close();
  }
});
