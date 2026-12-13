import { devices, expect, test, type Locator, type Page } from '@playwright/test';

import { installResponsiveFixture, QR_PATH, TAKEAWAY_PATH } from './utils/responsive-fixture';

const TOOLBAR_HEIGHT = 64;

async function simulateBraveToolbar(page: Page) {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'userAgent', { value: 'Mozilla/5.0 (Linux; Android 15) Mobile' });
    Object.defineProperty(navigator, 'brave', { value: { isBrave: () => Promise.resolve(true) } });
  });
}

async function expectAboveToolbar(control: Locator, height = TOOLBAR_HEIGHT) {
  await expect(control).toBeVisible();
  await expect.poll(() => control.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return Math.round(window.innerHeight - rect.bottom);
  })).toBeGreaterThanOrEqual(height);
  await control.tap({ trial: true });
}

async function expectBottomEdge(panel: Locator, inset: number) {
  await expect.poll(() => panel.evaluate((element, expected) =>
    Math.abs(innerHeight - element.getBoundingClientRect().bottom - expected), inset,
  )).toBeLessThanOrEqual(2);
}

for (const [path, scale] of [[QR_PATH, 100], [TAKEAWAY_PATH, 125]] as const) {
  test(`Brave toolbar leaves QR ${path === QR_PATH ? 'table' : 'takeaway'} actions visible at ${scale}%`, async ({
    browser, browserName, baseURL,
  }) => {
    const device = devices[browserName === 'webkit' ? 'iPhone 13' : 'Pixel 7'];
    const context = await browser.newContext({ ...device, baseURL });
    try {
      const page = await context.newPage();
      await simulateBraveToolbar(page);
      await installResponsiveFixture(page, path, scale);
      await page.getByTestId('qr-product-card-1').getByRole('button', { name: 'Chọn', exact: true }).tap();
      const add = page.getByTestId('confirm-modifier-btn');
      await expectBottomEdge(page.getByTestId('modifier-selector-sheet'), 0);
      await expectAboveToolbar(add);
      await add.tap();
      await expectBottomEdge(page.locator('[data-qr-floating-bars]'), 0);
      await expectAboveToolbar(page.getByTestId('qr-submit-order-btn'));
      await page.getByRole('button', { name: 'Xem chi tiết giỏ hàng' }).tap();
      await expectBottomEdge(page.getByTestId('qr-cart-sheet'), 0);
      const submit = page.getByTestId('qr-cart-submit-btn');
      await submit.scrollIntoViewIfNeeded();
      await expectAboveToolbar(submit);
      const submitted = page.waitForResponse((response) =>
        response.request().method() === 'POST' && response.url().endsWith('/public/orders/qr'),
      );
      await submit.tap();
      const response = await submitted;
      expect(response.ok()).toBe(true);
      expect(response.request().postDataJSON()).toMatchObject({ items: [{ productId: 1, quantity: 1 }] });
    } finally {
      await context.close();
    }
  });
}

test('Brave toolbar leaves ordinary mobile POS order and checkout actions visible', async ({
  browser, browserName, baseURL,
}) => {
  const device = devices[browserName === 'webkit' ? 'iPhone 13' : 'Pixel 7'];
  const context = await browser.newContext({ ...device, baseURL });
  try {
    const page = await context.newPage();
    await simulateBraveToolbar(page);
    await installResponsiveFixture(page, '/pos', 100);
    await page.getByTestId('table-card-1').tap();
    const checkout = page.getByTestId('btn-checkout');
    await expectAboveToolbar(checkout);
    await checkout.tap();
    const payAll = page.getByTestId('checkout-option-all');
    await expectAboveToolbar(payAll);
    await payAll.tap();
    await expect(page.getByTestId('checkout-confirm-dialog')).toBeVisible();
  } finally {
    await context.close();
  }
});

test('the tablet POS rail fits above browser chrome after rotation', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 460 });
  await simulateBraveToolbar(page);
  await installResponsiveFixture(page, '/pos', 100);
  const rail = page.getByTestId('tablet-icon-rail');
  await expect(rail).toBeVisible();
  await expect.poll(() => rail.evaluate((element) => innerHeight - element.getBoundingClientRect().bottom))
    .toBeGreaterThanOrEqual(TOOLBAR_HEIGHT);
  await rail.getByTestId('tablet-rail-expand-btn').click();
  await expect(page.getByRole('dialog')).toBeVisible();
});

test('a reported visual viewport inset moves the QR sheet without activating keyboard mode', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 });
  await installResponsiveFixture(page, QR_PATH, 100);
  await page.getByTestId('qr-product-card-1').click();
  const sheet = page.getByTestId('modifier-selector-sheet');
  const add = page.getByTestId('confirm-modifier-btn');
  await expect(add).toBeVisible();
  await page.evaluate((height) => {
    const viewport = window.visualViewport!;
    Object.defineProperty(viewport, 'height', { configurable: true, value: viewport.height - height });
    viewport.dispatchEvent(new Event('resize'));
  }, TOOLBAR_HEIGHT);
  await expect(sheet).not.toHaveAttribute('data-keyboard-open', 'true');
  await expectBottomEdge(sheet, TOOLBAR_HEIGHT);
  await expect.poll(() => add.evaluate((element) => innerHeight - element.getBoundingClientRect().bottom))
    .toBeGreaterThanOrEqual(TOOLBAR_HEIGHT);
  await page.evaluate(() => {
    const viewport = window.visualViewport!;
    Reflect.deleteProperty(viewport, 'height');
    viewport.dispatchEvent(new Event('resize'));
  });
  await expect.poll(() => add.evaluate((element) => innerHeight - element.getBoundingClientRect().bottom))
    .toBeLessThan(TOOLBAR_HEIGHT);
  await add.click();
  await expect(sheet).toBeHidden();
});

test('reported browser geometry replaces the Brave estimate even when the inset is smaller', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 });
  await simulateBraveToolbar(page);
  await installResponsiveFixture(page, QR_PATH, 100);
  await page.getByTestId('qr-product-card-1').getByRole('button', { name: 'Chọn', exact: true }).click();
  const sheet = page.getByTestId('modifier-selector-sheet');
  const add = sheet.getByTestId('confirm-modifier-btn');
  await expectBottomEdge(sheet, 0);

  for (const inset of [28, 64, 36]) {
    await page.evaluate((height) => {
      const viewport = window.visualViewport!;
      Object.defineProperty(viewport, 'height', { configurable: true, value: innerHeight - height });
      viewport.dispatchEvent(new Event('resize'));
    }, inset);
    await expectBottomEdge(sheet, inset);
    await expect.poll(() => add.evaluate((element, expected) => {
      const gap = innerHeight - element.getBoundingClientRect().bottom - expected;
      return Math.abs(gap - 12);
    }, inset)).toBeLessThanOrEqual(2);
  }
  await add.click();
  await expect(sheet).toBeHidden();
});

test('an installed Android app does not reserve space for the Brave toolbar', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 });
  await simulateBraveToolbar(page);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'standalone', { value: true });
  });
  await installResponsiveFixture(page, QR_PATH, 100);
  await page.getByTestId('qr-product-card-1').getByRole('button', { name: 'Chọn', exact: true }).click();
  const add = page.getByTestId('confirm-modifier-btn');
  await expect(add).toBeVisible();
  await expect.poll(() => add.evaluate((element) => innerHeight - element.getBoundingClientRect().bottom))
    .toBeLessThan(TOOLBAR_HEIGHT);
});

test('QR keeps the primary actions reachable at 280px wide with 240px available above browser chrome', async ({
  browser, browserName, baseURL,
}) => {
  const device = devices[browserName === 'webkit' ? 'iPhone 13' : 'Pixel 7'];
  const context = await browser.newContext({ ...device, baseURL, viewport: { width: 280, height: 304 } });
  try {
    const page = await context.newPage();
    await simulateBraveToolbar(page);
    await installResponsiveFixture(page, QR_PATH, 100);
    await page.getByTestId('qr-product-card-1').getByRole('button', { name: 'Chọn', exact: true }).tap();
    await expectAboveToolbar(page.getByTestId('confirm-modifier-btn'));
    await page.getByTestId('confirm-modifier-btn').tap();
    await expectAboveToolbar(page.getByTestId('qr-submit-order-btn'));
    await page.getByRole('button', { name: 'Xem chi tiết giỏ hàng' }).tap();
    const submit = page.getByTestId('qr-cart-submit-btn');
    await submit.scrollIntoViewIfNeeded();
    await expectAboveToolbar(submit);
  } finally {
    await context.close();
  }
});
