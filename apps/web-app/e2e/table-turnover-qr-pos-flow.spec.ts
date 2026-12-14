import { expect, test } from '@playwright/test';

import {
  createTableTurnoverMockController,
  MOCK_TABLE_10_QR_TOKEN,
} from './fixtures/table-turnover-mock';

test.describe('Table Turnover — Layer 1 & Layer 2 Happy + Non-Happy Flows', () => {
  test('Layer 1: Cashier prints provisional + releases table -> Guest B scans fresh AVAILABLE table -> independent checkouts', async ({
    browser,
    baseURL,
    isMobile,
  }) => {
    test.skip(isMobile, 'Multi-context cashier + 2 mobile guests runs in desktop browser projects');
    test.setTimeout(90_000);
    const resolvedBaseUrl = baseURL ?? 'http://127.0.0.1:5174';
    const controller = createTableTurnoverMockController();

    const guestACtx = await browser.newContext({
      baseURL: resolvedBaseUrl,
      viewport: { width: 390, height: 844 },
    });
    const cashierCtx = await browser.newContext({
      baseURL: resolvedBaseUrl,
      viewport: { width: 1366, height: 800 },
    });
    const guestBCtx = await browser.newContext({
      baseURL: resolvedBaseUrl,
      viewport: { width: 390, height: 844 },
    });

    try {
      const guestAPage = await guestACtx.newPage();
      const cashierPage = await cashierCtx.newPage();
      const guestBPage = await guestBCtx.newPage();

      await Promise.all([
        controller.attachToPage(guestAPage),
        controller.attachToPage(cashierPage),
        controller.attachToPage(guestBPage),
      ]);

      // 1. Guest A places initial order on Table 10
      await guestAPage.goto(`/q/${MOCK_TABLE_10_QR_TOKEN}`, { waitUntil: 'domcontentloaded' });
      await guestAPage.getByTestId('qr-product-card-1').click();
      await guestAPage.getByTestId('confirm-modifier-btn').click();
      await guestAPage.getByTestId('qr-submit-order-btn').click();
      await expect(guestAPage.getByTestId('qr-placed-orders-bar')).toBeVisible();

      const orderAId = Array.from(controller.orders.values())[0]!.orderId;

      // 2. Cashier approves & splits kitchen so Guest A is SERVING
      await cashierPage.goto('/pos', { waitUntil: 'domcontentloaded' });
      await cashierPage.getByTestId('table-card-10').click();
      await cashierPage.getByTestId('approve-qr-order-btn').click();
      await cashierPage.getByTestId('btn-split-kitchen').click();

      // 3. Guest A walks to counter; cashier hits "Tạm tính & Chuyển bill ra quầy"
      await cashierPage.getByTestId('btn-provisional-bill').click();
      await expect(cashierPage.getByTestId('provisional-option-release')).toBeVisible();
      await cashierPage.getByTestId('provisional-option-release').click();

      await expect(cashierPage.getByTestId('counter-settling-strip')).toBeVisible();
      await expect(cashierPage.getByTestId(`counter-settling-card-${orderAId}`)).toBeVisible();
      await expect(cashierPage.getByTestId('table-card-10')).toContainText('Bàn trống');

      // 4. Guest B arrives and scans Table 10 QR -> sees AVAILABLE table, NO items leaked from A
      await guestBPage.goto(`/q/${MOCK_TABLE_10_QR_TOKEN}`, { waitUntil: 'domcontentloaded' });
      await guestBPage.getByTestId('qr-product-card-2').waitFor({ state: 'visible' });
      await expect(guestBPage.getByTestId('qr-placed-orders-bar')).toHaveCount(0);
      await expect(guestBPage.getByTestId('qr-join-current-optin-bar')).toHaveCount(0);

      await guestBPage.getByTestId('qr-product-card-2').click();
      await guestBPage.getByTestId('confirm-modifier-btn').click();
      await guestBPage.getByTestId('qr-submit-order-btn').click();
      await expect(guestBPage.getByTestId('qr-placed-orders-bar')).toBeVisible();
      await expect(guestBPage.getByTestId('qr-occupied-choice-sheet')).toHaveCount(0);

      const orderB = Array.from(controller.orders.values()).find((o) => o.orderId !== orderAId)!;
      expect(orderB.tableSeatState).toBe('SEATED');

      // 5. Cashier settles Order A from CounterSettlingStrip; Table 10 must stay active for Guest B!
      // Order A only has 1 unit and is already DETACHED, so Checkout opens directly without split popover.
      await cashierPage.getByTestId(`counter-settling-card-${orderAId}`).click();
      await expect(cashierPage.getByTestId('invoice-detached-badge')).toBeVisible();
      await cashierPage.getByTestId('btn-checkout').click();
      await expect(cashierPage.getByTestId('checkout-option-all')).toHaveCount(0);
      await cashierPage.getByTestId('checkout-confirm-noprint-btn').click();

      await expect(cashierPage.getByTestId(`counter-settling-card-${orderAId}`)).toHaveCount(0);
      await expect(cashierPage.getByTestId('table-card-10')).not.toContainText('Bàn trống');
    } finally {
      await Promise.all([guestACtx.close(), cashierCtx.close(), guestBCtx.close()]);
    }
  });

  test('Layer 2: Graceful Queue when Table 10 un-released -> Privacy -> Dual-Order Popover -> Promote & auto-detach A', async ({
    browser,
    baseURL,
    isMobile,
  }) => {
    test.skip(isMobile, 'Multi-context cashier + guest runs in desktop browser projects');
    test.setTimeout(90_000);
    const resolvedBaseUrl = baseURL ?? 'http://127.0.0.1:5174';
    const controller = createTableTurnoverMockController();
    const orderA = controller.seedTableOrder({ tableId: 10, status: 'SERVING', kitchenStatus: 'PRINTED' });

    const guestBCtx = await browser.newContext({
      baseURL: resolvedBaseUrl,
      viewport: { width: 390, height: 844 },
    });
    const cashierCtx = await browser.newContext({
      baseURL: resolvedBaseUrl,
      viewport: { width: 1366, height: 800 },
    });

    try {
      const guestBPage = await guestBCtx.newPage();
      const cashierPage = await cashierCtx.newPage();
      await Promise.all([controller.attachToPage(guestBPage), controller.attachToPage(cashierPage)]);

      // Guest B scans Table 10 while Order A is SERVING -> sees subtle opt-in bar, NO Order A items
      await guestBPage.goto(`/q/${MOCK_TABLE_10_QR_TOKEN}`, { waitUntil: 'domcontentloaded' });
      await expect(guestBPage.getByTestId('qr-join-current-optin-bar')).toBeVisible();
      await expect(guestBPage.getByTestId('qr-placed-orders-bar')).toHaveCount(0);

      // Submit prompts 1-tap choice sheet -> pick NEW_GUEST
      await guestBPage.getByTestId('qr-product-card-2').click();
      await guestBPage.getByTestId('confirm-modifier-btn').click();
      await guestBPage.getByTestId('qr-submit-order-btn').click();

      await expect(guestBPage.getByTestId('qr-occupied-choice-sheet')).toBeVisible();
      await guestBPage.getByTestId('qr-choice-new-guest-btn').click();
      await expect(guestBPage.getByTestId('qr-occupied-confirm-dialog')).toBeVisible();
      await guestBPage.getByTestId('qr-choice-confirm-submit-btn').click();

      await expect(guestBPage.getByTestId('qr-status-banner')).toContainText('Hàng chờ');

      // Cashier sees "+1 Khách mới" badge & dual-order popover on Table 10
      await cashierPage.goto('/pos', { waitUntil: 'domcontentloaded' });
      await expect(cashierPage.getByTestId('table-queued-badge-10')).toBeVisible();
      await cashierPage.getByTestId('table-card-10').click();
      await expect(cashierPage.getByTestId('table-dual-order-dialog')).toBeVisible();

      await cashierPage.getByTestId('dual-order-pick-queued').click();
      await expect(cashierPage.getByTestId('invoice-queued-conflict-box')).toBeVisible();

      // Approving queued order prompts confirmation to detach A and promote B
      await cashierPage.getByTestId('approve-qr-order-btn').click();
      await expect(cashierPage.getByTestId('queued-order-confirm-dialog')).toBeVisible();
      await cashierPage.getByTestId('confirm-release-and-promote-btn').click();

      await expect(cashierPage.getByTestId(`counter-settling-card-${orderA.orderId}`)).toBeVisible();
      await expect(cashierPage.getByTestId('table-queued-badge-10')).toHaveCount(0);
    } finally {
      await Promise.all([guestBCtx.close(), cashierCtx.close()]);
    }
  });

  test('Layer 2 Co-dining: Guest B explicit opt-in via Xem & gọi thêm AND POS 1-tap Gộp vào đơn bàn', async ({
    browser,
    baseURL,
    isMobile,
  }) => {
    test.skip(isMobile, 'Multi-context cashier + guest runs in desktop browser projects');
    test.setTimeout(90_000);
    const resolvedBaseUrl = baseURL ?? 'http://127.0.0.1:5174';
    const controller = createTableTurnoverMockController();
    const orderA = controller.seedTableOrder({ tableId: 10, status: 'SERVING', kitchenStatus: 'PRINTED' });

    const guestBCtx = await browser.newContext({
      baseURL: resolvedBaseUrl,
      viewport: { width: 390, height: 844 },
    });
    const cashierCtx = await browser.newContext({
      baseURL: resolvedBaseUrl,
      viewport: { width: 1366, height: 800 },
    });

    try {
      const guestBPage = await guestBCtx.newPage();
      const cashierPage = await cashierCtx.newPage();
      await Promise.all([controller.attachToPage(guestBPage), controller.attachToPage(cashierPage)]);

      // Part A: Guest B taps "Xem món đã gọi" -> preview sheet shows Order A items on 1st click WITHOUT binding -> decline keeps opt-in bar -> confirm binds & appends add-on
      await guestBPage.goto(`/q/${MOCK_TABLE_10_QR_TOKEN}`, { waitUntil: 'domcontentloaded' });
      await expect(guestBPage.getByTestId('qr-join-current-optin-bar')).toContainText(
        'Bạn đã đặt món tại bàn này trước đó phải không?',
      );
      await guestBPage.getByTestId('qr-join-current-btn').click();
      await expect(guestBPage.getByTestId('qr-placed-orders-sheet')).toBeVisible();
      await expect(guestBPage.getByTestId('qr-placed-orders-sheet')).toContainText('Mì Hải Sản');
      await guestBPage.getByTestId('qr-preview-decline-join-btn').click();
      await expect(guestBPage.getByTestId('qr-placed-orders-sheet')).toHaveCount(0);
      await expect(guestBPage.getByTestId('qr-join-current-optin-bar')).toBeVisible();

      await guestBPage.getByTestId('qr-join-current-btn').click();
      await expect(guestBPage.getByTestId('qr-placed-orders-sheet')).toBeVisible();
      await guestBPage.getByTestId('qr-preview-confirm-join-btn').click();
      await expect(guestBPage.getByTestId('qr-join-current-optin-bar')).toHaveCount(0);
      await expect(guestBPage.getByTestId('qr-placed-orders-bar')).toBeVisible();
      await guestBPage.getByTestId('qr-product-card-2').click();
      await guestBPage.getByTestId('confirm-modifier-btn').click();
      await guestBPage.getByTestId('qr-submit-order-btn').click();
      await expect.poll(() => controller.orders.get(orderA.orderId)!.items.length).toBe(2);

      // Part B: Mistaken QUEUED order is merged in 1 tap via "Gộp vào đơn bàn"
      controller.seedTableOrder({
        tableId: 10,
        status: 'PENDING',
        tableSeatState: 'QUEUED',
        kitchenStatus: 'NEW',
        productId: 3,
      });

      await cashierPage.goto('/pos', { waitUntil: 'domcontentloaded' });
      await cashierPage.getByTestId('table-card-10').click();
      await cashierPage.getByTestId('dual-order-pick-queued').click();
      await cashierPage.getByTestId('btn-merge-queued-order').click();

      await expect(cashierPage.getByTestId('table-queued-badge-10')).toHaveCount(0);
      expect(controller.orders.get(orderA.orderId)!.items.length).toBe(3);
    } finally {
      await Promise.all([guestBCtx.close(), cashierCtx.close()]);
    }
  });

  test('Provisional-printed hides opt-in & auto-routes Guest B to QUEUED; Non-happy DETACHED locks Guest A (including 409 race)', async ({
    page,
  }) => {
    const controller = createTableTurnoverMockController();
    controller.seedTableOrder({
      tableId: 10,
      status: 'SERVING',
      kitchenStatus: 'PRINTED',
      provisionalPrintedAt: new Date().toISOString(),
    });
    await controller.attachToPage(page);
    await page.setViewportSize({ width: 390, height: 844 });

    // Guest B on provisional-printed table -> NO opt-in bar, NO choice sheet -> straight QUEUED
    await page.goto(`/q/${MOCK_TABLE_10_QR_TOKEN}`, { waitUntil: 'domcontentloaded' });
    await page.getByTestId('qr-product-card-2').waitFor({ state: 'visible' });
    await expect(page.getByTestId('qr-join-current-optin-bar')).toHaveCount(0);

    await page.getByTestId('qr-product-card-2').click();
    await page.getByTestId('confirm-modifier-btn').click();
    await page.getByTestId('qr-submit-order-btn').click();
    await expect(page.getByTestId('qr-occupied-choice-sheet')).toHaveCount(0);
    await expect(page.getByTestId('qr-status-banner')).toContainText('Hàng chờ');

    // Non-happy: Race condition when Guest A taps submit add-on 1ms after Cashier detaches
    const guestA = controller.seedTableOrder({
      tableId: 11,
      status: 'SERVING',
      kitchenStatus: 'PRINTED',
    });
    const table11Token = controller.tables[10]!.qrToken;
    controller.rejectNextQrSubmitAsDetached = true;

    await page.evaluate(
      ({ token, orderId, gst }) => {
        sessionStorage.setItem(
          `fnb_qr_session_${token}`,
          JSON.stringify({ activeOrderId: orderId, guestSessionToken: gst }),
        );
      },
      { token: table11Token, orderId: guestA.orderId, gst: guestA.guestSessionToken },
    );

    await page.goto(`/q/${table11Token}`, { waitUntil: 'domcontentloaded' });
    await page.getByTestId('qr-product-card-2').click();
    await page.getByTestId('confirm-modifier-btn').click();
    await page.getByTestId('qr-submit-order-btn').click();

    // Server returns 409 POS_ORDER_DETACHED_FOR_CHECKOUT -> refetch shows read-only banner
    await expect(page.getByTestId('qr-detached-checkout-banner')).toBeVisible();
    await expect(page.getByTestId('qr-submit-order-btn')).toBeDisabled();
    await expect(page.getByTestId('qr-submit-order-btn')).toContainText('Đơn đang thu tại quầy');

    // Tapping "Bấm 'Gọi đơn mới'" starts clean fresh session
    await page.getByTestId('qr-detached-new-order-btn').click();
    await expect(page.getByTestId('qr-detached-checkout-banner')).toHaveCount(0);
  });

  test('Non-happy: Overdue aging >= 10m & Restore Detached Table collision -> move to Table 11 + Guest draft preserved across reload', async ({
    browser,
    baseURL,
    isMobile,
  }) => {
    test.skip(isMobile, 'Desktop POS restore dialog runs in desktop browser projects');
    test.setTimeout(90_000);
    const resolvedBaseUrl = baseURL ?? 'http://127.0.0.1:5174';
    const controller = createTableTurnoverMockController();

    const fifteenMinsAgo = new Date(Date.now() - 15 * 60_000).toISOString();
    const orderA = controller.seedTableOrder({
      tableId: 10,
      status: 'SERVING',
      tableSeatState: 'DETACHED',
      tableReleasedAt: fifteenMinsAgo,
    });
    // Table 10 is already taken by Guest B seated order
    controller.seedTableOrder({ tableId: 10, status: 'SERVING', kitchenStatus: 'PRINTED', productId: 2 });

    const cashierCtx = await browser.newContext({
      baseURL: resolvedBaseUrl,
      viewport: { width: 1366, height: 800 },
    });
    const guestCtx = await browser.newContext({
      baseURL: resolvedBaseUrl,
      viewport: { width: 390, height: 844 },
    });

    try {
      const cashierPage = await cashierCtx.newPage();
      const guestPage = await guestCtx.newPage();
      await Promise.all([controller.attachToPage(cashierPage), controller.attachToPage(guestPage)]);

      // 1. Cashier inspects overdue >=10m card & restores to empty Table 11 because Table 10 is taken
      await cashierPage.goto('/pos', { waitUntil: 'domcontentloaded' });
      const overdueCard = cashierPage.getByTestId(`counter-settling-card-${orderA.orderId}`);
      await expect(overdueCard).toHaveAttribute('data-aging', 'overdue');
      await overdueCard.click();

      await cashierPage.getByTestId('btn-restore-detached-table').click();
      await expect(cashierPage.getByTestId('restore-table-dialog')).toBeVisible();
      await expect(cashierPage.getByTestId('restore-target-table-10')).toHaveCount(0);
      await cashierPage.getByTestId('restore-target-table-11').click();
      await cashierPage.getByTestId('confirm-restore-table-btn').click();

      await expect(cashierPage.getByTestId(`counter-settling-card-${orderA.orderId}`)).toHaveCount(0);
      await expect(cashierPage.getByTestId('table-card-11')).not.toContainText('Còn trống');

      // 2. Guest B had draft items on Table 12 while occupied; Table 12 gets released -> reload keeps draft
      const orderOn12 = controller.seedTableOrder({ tableId: 12, status: 'SERVING', kitchenStatus: 'PRINTED' });
      const table12Token = controller.tables[11]!.qrToken;
      await guestPage.goto(`/q/${table12Token}`, { waitUntil: 'domcontentloaded' });
      await guestPage.getByTestId('qr-product-card-2').click();
      await guestPage.getByTestId('confirm-modifier-btn').click();

      controller.detachOrderOnServer(orderOn12.orderId);
      await guestPage.reload({ waitUntil: 'domcontentloaded' });
      await guestPage.getByTestId('qr-submit-order-btn').click();
      await expect(guestPage.getByTestId('qr-occupied-choice-sheet')).toHaveCount(0);
      await expect(guestPage.getByTestId('qr-placed-orders-bar')).toBeVisible();
    } finally {
      await Promise.all([cashierCtx.close(), guestCtx.close()]);
    }
  });

  test('Touch POS /pos/touch turnover actions & Cashflow Blind-Mode detached settlement guard', async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, 'Touch POS (>= 1024x768) & Cashflow tests run in desktop browser projects');
    const controller = createTableTurnoverMockController();
    const orderA = controller.seedTableOrder({ tableId: 10, status: 'SERVING', kitchenStatus: 'PRINTED' });
    controller.seedTableOrder({
      tableId: 10,
      status: 'PENDING',
      tableSeatState: 'QUEUED',
      kitchenStatus: 'NEW',
      productId: 2,
    });
    controller.blindMode = true;

    await controller.attachToPage(page);
    await page.setViewportSize({ width: 1280, height: 800 });

    // Touch POS: dual-order picker + release-table -> counter-settling-strip + queued auto-promotion
    await page.goto('/pos/touch', { waitUntil: 'domcontentloaded' });
    await page.getByTestId('touch-table-card-10').click();
    await expect(page.getByTestId('table-dual-order-dialog')).toBeVisible();
    await page.getByTestId('dual-order-pick-active').click();
    await page.getByTestId('touch-more-actions').click();
    await page.getByTestId('touch-sheet-action-release-table').click();
    await expect(page.getByTestId('touch-detached-banner')).toBeVisible();
    await page.getByRole('button', { name: 'Sơ đồ bàn' }).click();
    await expect(page.getByTestId(`counter-settling-card-${orderA.orderId}`)).toBeVisible();

    // Cashflow: Blind Mode must STILL show detached orders warning & block submit until checked
    await page.goto('/cashflow', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('cashflow-detached-warning')).toBeVisible();
    await expect(page.getByTestId('cashflow-detached-warning')).toContainText(orderA.orderCode);
    await expect(page.getByTestId('submit-settlement-btn')).toBeDisabled();

    await page.getByTestId('cashflow-ack-detached-checkbox').check();
    await expect(page.getByTestId('submit-settlement-btn')).toBeEnabled();

    await page.getByTestId('cashflow-open-pos-btn').click();
    await expect(page).toHaveURL(/\/pos$/);
  });
});
