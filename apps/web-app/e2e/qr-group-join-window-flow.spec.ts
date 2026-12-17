import { expect, test } from '@playwright/test';

import {
  MOCK_TABLE_10_QR_TOKEN,
  createStory24And25MockController,
} from './fixtures/qr-group-join-and-table-hold-mock';

test.describe('Story 24 — QR Group-Join Time Window & Idempotency Flow', () => {
  test('Guest A submits, Guest B scans 2 mins later -> auto-joins into 1 order with banner + toast, then cashier splits kitchen (S24-H01/H09)', async ({
    browser,
    baseURL,
    isMobile,
  }) => {
    test.skip(isMobile, 'Multi-context cashier + 2 guests runs on desktop project');
    test.setTimeout(90_000);
    const resolvedBaseUrl = baseURL ?? 'http://127.0.0.1:5173';
    const controller = createStory24And25MockController({
      initialNowMs: Date.UTC(2026, 11, 17, 12, 0, 0),
      groupJoinWindowMinutes: 15,
    });

    const guestACtx = await browser.newContext({
      baseURL: resolvedBaseUrl,
      viewport: { width: 390, height: 844 },
    });
    const guestBCtx = await browser.newContext({
      baseURL: resolvedBaseUrl,
      viewport: { width: 390, height: 844 },
    });
    const cashierCtx = await browser.newContext({
      baseURL: resolvedBaseUrl,
      viewport: { width: 1366, height: 800 },
    });

    try {
      const guestAPage = await guestACtx.newPage();
      const guestBPage = await guestBCtx.newPage();
      const cashierPage = await cashierCtx.newPage();

      // Seed Guest A's PENDING order at 19:00 (+07:00 = 12:00 UTC)
      const orderA = controller.seedTableOrder({
        tableId: 10,
        status: 'PENDING',
        kitchenStatus: 'NEW',
        productId: 1,
        quantity: 1,
      });
      orderA.createdAt = new Date(controller.getNowMs()).toISOString();
      orderA.openedAt = orderA.createdAt;

      // Advance 2 minutes -> still inside 15-min window
      controller.advanceMinutes(2);

      await Promise.all([
        guestAPage.clock.install({ time: controller.getNowMs() }),
        guestBPage.clock.install({ time: controller.getNowMs() }),
        cashierPage.clock.install({ time: controller.getNowMs() }),
        controller.attachToPage(guestAPage),
        controller.attachToPage(guestBPage),
        controller.attachToPage(cashierPage),
      ]);

      // Guest B scans Table 10 -> sees group-join banner
      await guestBPage.goto(`/q/${MOCK_TABLE_10_QR_TOKEN}`, { waitUntil: 'domcontentloaded' });
      await expect(guestBPage.getByTestId('qr-group-join-banner')).toBeVisible();
      await expect(guestBPage.getByTestId('qr-group-join-banner')).toContainText('19:00');

      // Guest B adds Trà Đào (product 3) and submits -> auto-joins WITHOUT occupied choice sheet
      await guestBPage.getByTestId('qr-product-card-3').click();
      await guestBPage.getByTestId('confirm-modifier-btn').click();
      await guestBPage.getByTestId('qr-submit-order-btn').click();

      await expect(guestBPage.getByTestId('qr-occupied-choice-sheet')).toHaveCount(0);
      await expect(guestBPage.getByTestId('qr-placed-orders-bar')).toBeVisible();
      await expect(guestBPage.getByText(/Đã gộp vào đơn Bàn 10/)).toBeVisible();

      // Verify single order in system with 2 batches, 0 QUEUED orders
      expect(controller.orders.size).toBe(1);
      expect(controller.getQueuedOrderForTable(10)).toBeNull();
      expect(orderA.items).toHaveLength(2);
      expect(orderA.items[1]?.batchNo).toBe(2);

      // Cashier checks Table 10 -> sees 1 single PENDING order with both items
      await cashierPage.goto('/pos', { waitUntil: 'domcontentloaded' });
      await cashierPage.getByTestId('table-card-10').click();
      await expect(cashierPage.getByTestId('table-dual-order-popover')).toHaveCount(0);
      await cashierPage.getByTestId('approve-qr-order-btn').click();
      await cashierPage.getByTestId('btn-split-kitchen').click();
    } finally {
      await Promise.all([guestACtx.close(), guestBCtx.close(), cashierCtx.close()]);
    }
  });

  test('Outside 15-min window on PENDING table: shows occupied choice sheet with hint and allows JOIN_CURRENT (S24-H04/B02)', async ({
    browser,
    baseURL,
    isMobile,
  }) => {
    test.skip(isMobile, 'Desktop project');
    test.setTimeout(60_000);
    const resolvedBaseUrl = baseURL ?? 'http://127.0.0.1:5173';
    const controller = createStory24And25MockController({
      initialNowMs: Date.UTC(2026, 11, 17, 12, 0, 0),
      groupJoinWindowMinutes: 15,
    });
    const orderA = controller.seedTableOrder({
      tableId: 10,
      status: 'PENDING',
      kitchenStatus: 'NEW',
      productId: 1,
      quantity: 2,
    });
    orderA.createdAt = new Date(controller.getNowMs()).toISOString();
    // Advance 16 minutes -> expired!
    controller.advanceMinutes(16);

    const guestBCtx = await browser.newContext({
      baseURL: resolvedBaseUrl,
      viewport: { width: 390, height: 844 },
    });
    try {
      const guestBPage = await guestBCtx.newPage();
      await controller.attachToPage(guestBPage);

      await guestBPage.goto(`/q/${MOCK_TABLE_10_QR_TOKEN}`, { waitUntil: 'domcontentloaded' });
      await expect(guestBPage.getByTestId('qr-group-join-banner')).toHaveCount(0);

      await guestBPage.getByTestId('qr-product-card-3').click();
      await guestBPage.getByTestId('confirm-modifier-btn').click();
      await guestBPage.getByTestId('qr-submit-order-btn').click();

      await expect(guestBPage.getByTestId('qr-occupied-choice-sheet')).toBeVisible();
      await expect(guestBPage.getByTestId('qr-occupied-active-order-hint')).toContainText('19:00');
      await expect(guestBPage.getByTestId('qr-occupied-active-order-hint')).toContainText('2 món');
      await expect(guestBPage.getByTestId('qr-choice-join-current-btn')).toBeVisible();
      await expect(guestBPage.getByTestId('qr-choice-new-guest-btn')).toBeVisible();
    } finally {
      await guestBCtx.close();
    }
  });

  test('After provisional bill printed inside window -> auto-routes to NEW_GUEST QUEUED instead of merging (S24-N01)', async ({
    browser,
    baseURL,
    isMobile,
  }) => {
    test.skip(isMobile, 'Desktop project');
    test.setTimeout(60_000);
    const resolvedBaseUrl = baseURL ?? 'http://127.0.0.1:5173';
    const controller = createStory24And25MockController({
      initialNowMs: Date.UTC(2026, 11, 17, 12, 0, 0),
      groupJoinWindowMinutes: 15,
    });
    const orderA = controller.seedTableOrder({
      tableId: 10,
      status: 'SERVING',
      kitchenStatus: 'PRINTED',
      productId: 1,
      quantity: 1,
    });
    orderA.createdAt = new Date(controller.getNowMs()).toISOString();
    orderA.provisionalPrintedAt = new Date(controller.getNowMs() + 60_000).toISOString();
    controller.advanceMinutes(2);

    const guestBCtx = await browser.newContext({
      baseURL: resolvedBaseUrl,
      viewport: { width: 390, height: 844 },
    });
    try {
      const guestBPage = await guestBCtx.newPage();
      await guestBPage.clock.install({ time: controller.getNowMs() });
      await controller.attachToPage(guestBPage);

      await guestBPage.goto(`/q/${MOCK_TABLE_10_QR_TOKEN}`, { waitUntil: 'domcontentloaded' });
      await expect(guestBPage.getByTestId('qr-group-join-banner')).toHaveCount(0);

      await guestBPage.getByTestId('qr-product-card-3').click();
      await guestBPage.getByTestId('confirm-modifier-btn').click();
      await guestBPage.getByTestId('qr-submit-order-btn').click();

      await expect(guestBPage.getByTestId('qr-placed-orders-bar')).toBeVisible();
      expect(controller.orders.size).toBe(2);
      expect(controller.getQueuedOrderForTable(10)).not.toBeNull();
    } finally {
      await guestBCtx.close();
    }
  });

  test('Network drop after server commit + retry with same clientSubmissionId replays idempotently without duplicating items (S24-R01/H10)', async ({
    browser,
    baseURL,
    isMobile,
  }) => {
    test.skip(isMobile, 'Desktop project');
    test.setTimeout(60_000);
    const resolvedBaseUrl = baseURL ?? 'http://127.0.0.1:5173';
    const controller = createStory24And25MockController({
      initialNowMs: Date.UTC(2026, 11, 17, 12, 0, 0),
      groupJoinWindowMinutes: 15,
    });
    const orderA = controller.seedTableOrder({
      tableId: 10,
      status: 'PENDING',
      kitchenStatus: 'NEW',
      productId: 1,
      quantity: 1,
    });
    orderA.createdAt = new Date(controller.getNowMs()).toISOString();
    controller.advanceMinutes(3);
    controller.dropNextQrResponseAfterWrite();

    const guestBCtx = await browser.newContext({
      baseURL: resolvedBaseUrl,
      viewport: { width: 390, height: 844 },
    });
    try {
      const guestBPage = await guestBCtx.newPage();
      await guestBPage.clock.install({ time: controller.getNowMs() });
      await controller.attachToPage(guestBPage);

      await guestBPage.goto(`/q/${MOCK_TABLE_10_QR_TOKEN}`, { waitUntil: 'domcontentloaded' });
      await guestBPage.getByTestId('qr-product-card-3').click();
      await guestBPage.getByTestId('confirm-modifier-btn').click();

      // First submit writes batch 2 on server, then connection drops before client receives response
      await guestBPage.getByTestId('qr-submit-order-btn').click();
      await expect(guestBPage.getByTestId('qr-submit-order-btn')).toBeEnabled();
      expect(orderA.items).toHaveLength(2);

      // Retry click sends the exact same clientSubmissionId -> idempotent replay, still only 2 items!
      await guestBPage.getByTestId('qr-submit-order-btn').click();
      await expect(guestBPage.getByTestId('qr-placed-orders-bar')).toBeVisible();
      expect(orderA.items).toHaveLength(2);
    } finally {
      await guestBCtx.close();
    }
  });
});
