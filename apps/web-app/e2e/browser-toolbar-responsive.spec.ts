import { devices, expect, test, type Locator, type Page } from '@playwright/test';

import { installResponsiveFixture, QR_PATH, TAKEAWAY_PATH } from './utils/responsive-fixture';

const TOOLBAR_HEIGHT = 64;

async function simulateBraveBrowser(page: Page) {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'userAgent', { value: 'Mozilla/5.0 (Linux; Android 15) Mobile' });
    Object.defineProperty(navigator, 'brave', { value: { isBrave: () => Promise.resolve(true) } });
  });
}

async function expectBottomEdge(panel: Locator, inset: number) {
  await expect.poll(() => panel.evaluate((element, expected) =>
    Math.abs(innerHeight - element.getBoundingClientRect().bottom - expected), inset,
  )).toBeLessThanOrEqual(2);
}

async function expectStandardBottomPadding(control: Locator, maxBottomGap = 32) {
  await expect(control).toBeVisible();
  await expect.poll(() => control.evaluate((element) =>
    Math.round(window.innerHeight - element.getBoundingClientRect().bottom),
  )).toBeLessThanOrEqual(maxBottomGap);
  await expect.poll(() => control.evaluate((element) =>
    Math.round(window.innerHeight - element.getBoundingClientRect().bottom),
  )).toBeGreaterThanOrEqual(0);
  await control.tap({ trial: true });
}

for (const [path, scale] of [[QR_PATH, 100], [TAKEAWAY_PATH, 125]] as const) {
  test(`Brave Android without visual occlusion keeps QR ${path === QR_PATH ? 'table' : 'takeaway'} sheets flush at ${scale}%`, async ({
    browser, browserName, baseURL,
  }) => {
    const device = devices[browserName === 'webkit' ? 'iPhone 13' : 'Pixel 7'];
    const context = await browser.newContext({ ...device, baseURL });
    try {
      const page = await context.newPage();
      await simulateBraveBrowser(page);
      await installResponsiveFixture(page, path, scale);
      await expect(page.locator('html')).not.toHaveAttribute('data-browser-bottom-inset', '');
      await page.getByTestId('qr-product-card-1').getByRole('button', { name: 'Chọn', exact: true }).tap();
      const add = page.getByTestId('confirm-modifier-btn');
      await expectBottomEdge(page.getByTestId('modifier-selector-sheet'), 0);
      await expectStandardBottomPadding(add, scale === 100 ? 32 : 40);
      await add.tap();
      await expectBottomEdge(page.locator('[data-qr-floating-bars]'), 0);
      await expectStandardBottomPadding(page.getByTestId('qr-submit-order-btn'), scale === 100 ? 32 : 40);
      await page.getByRole('button', { name: 'Xem chi tiết giỏ hàng' }).tap();
      await expectBottomEdge(page.getByTestId('qr-cart-sheet'), 0);
      const submit = page.getByTestId('qr-cart-submit-btn');
      await submit.scrollIntoViewIfNeeded();
      await expectStandardBottomPadding(submit, scale === 100 ? 36 : 44);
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

test('reported browser geometry aligns the sheet bottom edge dynamically as the toolbar height changes', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 });
  await simulateBraveBrowser(page);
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

test('an installed Android app does not reserve extra bottom inset', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 });
  await simulateBraveBrowser(page);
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

test('QR keeps the primary actions reachable at 280px wide with 240px available height', async ({
  browser, browserName, baseURL,
}) => {
  const device = devices[browserName === 'webkit' ? 'iPhone 13' : 'Pixel 7'];
  const context = await browser.newContext({ ...device, baseURL, viewport: { width: 280, height: 240 } });
  try {
    const page = await context.newPage();
    await simulateBraveBrowser(page);
    await installResponsiveFixture(page, QR_PATH, 100);
    await page.getByTestId('qr-product-card-1').getByRole('button', { name: 'Chọn', exact: true }).tap();
    await expectStandardBottomPadding(page.getByTestId('confirm-modifier-btn'), 28);
    await page.getByTestId('confirm-modifier-btn').tap();
    await expectStandardBottomPadding(page.getByTestId('qr-submit-order-btn'), 28);
    await page.getByRole('button', { name: 'Xem chi tiết giỏ hàng' }).tap();
    const submit = page.getByTestId('qr-cart-submit-btn');
    await submit.scrollIntoViewIfNeeded();
    await expectStandardBottomPadding(submit, 28);
  } finally {
    await context.close();
  }
});

for (const itemCount of [2, 5]) {
  for (const viewport of [
    { name: 'mobile-390x700', width: 390, height: 700, scale: 100 },
    { name: 'mobile-360x640', width: 360, height: 640, scale: 100 },
    { name: 'desktop-1280x720-100', width: 1280, height: 720, scale: 100 },
    { name: 'desktop-1280x720-150', width: 1280, height: 720, scale: 150 },
  ]) {
    test(`POS LiveInvoicePanel keeps "In lại toàn bộ phiếu bếp" visible with ${itemCount} printed items (${viewport.name})`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await installResponsiveFixture(page, '/pos', viewport.scale, {}, async (p) => {
        await p.route('**/api/v1/pos/orders/101', async (route) => {
          const items = Array.from({ length: itemCount }, (_, idx) => ({
            id: 1001 + idx,
            productId: (idx % 3) + 1,
            categoryId: (idx % 3) + 1,
            name: `Mì Cay Hải Sản Số ${idx + 1}`,
            quantity: 1,
            unitPrice: 45000,
            lineTotal: 45000,
            modifiers: ['Cấp độ 1'],
            pricedModifiers: [],
            itemNote: null,
            batchNo: 1,
            kitchenStatus: 'PRINTED',
            isTakeaway: false,
          }));
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              orderId: 101,
              orderCode: 'HD-20261123-0001',
              orderType: 'DINE_IN',
              orderSource: 'POS_COUNTER',
              tableId: 1,
              tableLabel: 'Bàn 01',
              takeawayNumber: null,
              status: 'SERVING',
              tableSeatState: 'SEATED',
              paymentMethod: null,
              cashAmount: 0,
              transferAmount: 0,
              subtotalAmount: itemCount * 45000,
              discountAmount: 0,
              totalAmount: itemCount * 45000,
              note: null,
              createdAt: '2026-11-23T06:30:00.000Z',
              paidAt: null,
              tableTransferLogs: [],
              items,
            }),
          });
        });
      });

      await page.getByTestId('table-card-1').click();
      const reprintBtn = page.getByTestId('btn-reprint-kitchen');
      await expect(reprintBtn).toBeVisible();
      await expect(reprintBtn).toContainText('In lại toàn bộ phiếu bếp');

      if (viewport.height < 680 || viewport.scale > 100) {
        await reprintBtn.scrollIntoViewIfNeeded();
      }

      const clipped = await reprintBtn.evaluate((element) => {
        const btnRect = element.getBoundingClientRect();
        const card = element.closest('.rounded-xl.border.bg-card.shadow-sm');
        const cardRect = card?.getBoundingClientRect();
        return {
          inViewport: btnRect.bottom <= window.innerHeight + 1 && btnRect.top >= 0,
          inCard: cardRect ? btnRect.bottom <= cardRect.bottom + 1 : true,
          height: Math.round(btnRect.height),
        };
      });
      expect(clipped.height).toBeGreaterThanOrEqual(28);
      expect(clipped.inViewport).toBe(true);
      expect(clipped.inCard).toBe(true);
      await reprintBtn.click({ trial: true });
    });
  }
}
