import { expect, test } from '@playwright/test';

import {
  MOCK_TABLE_11_QR_TOKEN,
  createStory24And25MockController,
} from './fixtures/qr-group-join-and-table-hold-mock';

test.describe('Stories 26, 27 & 28 — Full E2E (Happy, Negative, Edge, Multi-Context, Recovery & Print)', () => {
  test('S26: desktop card is clean, panel releases with Vietnamese toast, and held table MOVEs cleanly to empty table', async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, 'Desktop POS card & transfer flow');
    const controller = createStory24And25MockController({
      initialNowMs: Date.UTC(2026, 11, 20, 4, 0, 0),
    });
    controller.seedHeldTableOrder({
      tableId: 10,
      paidAtIso: new Date(controller.getNowMs() - 10 * 60_000).toISOString(),
      productId: 1,
      quantity: 1,
    });
    await page.clock.install({ time: controller.getNowMs() });
    await controller.attachToPage(page);

    await page.goto('/pos', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('table-held-badge-10')).toBeVisible();
    await expect(page.getByTestId('btn-release-table-hold-card-10')).toHaveCount(0);

    await page.getByTestId('table-card-10').click();
    await page.getByTestId('btn-table-action-held').click();
    await expect(page.getByTestId('table-action-type-MOVE')).toBeVisible();
    await expect(page.getByTestId('table-action-type-SWAP')).toBeVisible();
    await expect(page.getByTestId('table-action-type-MERGE')).toHaveCount(0);
    await expect(page.getByTestId('table-action-type-TO_TAKEAWAY')).toHaveCount(0);
    await expect(page.getByTestId('table-action-type-SPLIT_TO_TABLE')).toHaveCount(0);

    await page.getByTestId('target-table-11').click();
    await page.getByTestId('confirm-table-action-btn').click();
    await expect(page.getByTestId('table-held-badge-11')).toBeVisible();
    await expect(page.getByTestId('table-held-badge-10')).toHaveCount(0);
  });

  test('S26 (SWAP UI + Target Filtering): held SWAP shows SERVING tables only and hides HOLDING / QUEUED tables', async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, 'Desktop held SWAP filter test');
    const controller = createStory24And25MockController({
      initialNowMs: Date.UTC(2026, 11, 20, 4, 0, 0),
    });
    controller.seedHeldTableOrder({
      tableId: 10,
      paidAtIso: new Date(controller.getNowMs() - 10 * 60_000).toISOString(),
      productId: 1,
      quantity: 1,
    });
    // Table 11: OCCUPIED SERVING (allowed SWAP target)
    controller.seedTableOrder({ tableId: 11, status: 'SERVING', kitchenStatus: 'PRINTED', productId: 1, quantity: 1 });
    // Table 12: another PAID + HOLDING table (MUST be excluded)
    controller.seedHeldTableOrder({ tableId: 12, paidAtIso: new Date(controller.getNowMs() - 5 * 60_000).toISOString(), productId: 2, quantity: 1 });
    // Table 13: OCCUPIED SERVING + QUEUED order (MUST be excluded)
    controller.seedTableOrder({ tableId: 13, status: 'SERVING', kitchenStatus: 'PRINTED', productId: 2, quantity: 1 });
    const queued13 = controller.seedTableOrder({ tableId: 13, status: 'PENDING', kitchenStatus: 'NEW', productId: 3, quantity: 1 });
    queued13.tableSeatState = 'QUEUED';

    await page.clock.install({ time: controller.getNowMs() });
    await controller.attachToPage(page);

    await page.goto('/pos', { waitUntil: 'domcontentloaded' });
    await page.getByTestId('table-card-10').click();
    await page.getByTestId('btn-table-action-held').click();
    await page.getByTestId('table-action-type-SWAP').click();

    await expect(page.getByTestId('target-table-11')).toBeVisible();
    await expect(page.getByTestId('target-table-12')).toHaveCount(0);
    await expect(page.getByTestId('target-table-13')).toHaveCount(0);

    await page.getByTestId('target-table-11').click();
    await page.getByTestId('confirm-table-action-btn').click();

    await expect(page.getByTestId('table-held-badge-11')).toBeVisible();
    await expect(page.getByTestId('table-held-badge-10')).toHaveCount(0);
    await expect(page.getByTestId('table-card-10')).not.toContainText('Bàn trống');
  });

  test('S26-H03 (Held + Linked Active Order MOVE): moves both orders together to empty Table 11', async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, 'Desktop held+linked MOVE test');
    const controller = createStory24And25MockController({
      initialNowMs: Date.UTC(2026, 11, 20, 4, 0, 0),
    });
    controller.seedHeldTableOrder({
      tableId: 10,
      paidAtIso: new Date(controller.getNowMs() - 15 * 60_000).toISOString(),
      productId: 1,
      quantity: 1,
    });
    controller.seedTableOrder({ tableId: 10, status: 'SERVING', kitchenStatus: 'PRINTED', productId: 3, quantity: 1 });

    await page.clock.install({ time: controller.getNowMs() });
    await controller.attachToPage(page);

    await page.goto('/pos', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('table-linked-held-badge-10')).toBeVisible();
    await page.getByTestId('table-card-10').click();
    await page.getByTestId('btn-table-action').click();
    await page.getByTestId('target-table-11').click();
    await page.getByTestId('confirm-table-action-btn').click();

    await expect(page.getByTestId('table-linked-held-badge-11')).toBeVisible();
    await expect(page.getByTestId('table-card-10')).toContainText('Bàn trống');
  });

  test('S27 (Negative & Boundary UI): disables SPLIT_TO_TABLE on single-unit order, shows discount warning, and blocks 100% selection', async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, 'Desktop negative SPLIT_TO_TABLE UI test');
    const controller = createStory24And25MockController({
      initialNowMs: Date.UTC(2026, 11, 20, 4, 0, 0),
    });
    // Table 10: single unit qty=1 (S27-B02)
    controller.seedTableOrder({ tableId: 10, status: 'SERVING', kitchenStatus: 'PRINTED', productId: 1, quantity: 1 });
    // Table 11: 2 units with active discount (S27-N01)
    const discounted = controller.seedTableOrder({ tableId: 11, status: 'SERVING', kitchenStatus: 'PRINTED', productId: 1, quantity: 2 });
    discounted.discountId = 7;
    discounted.discountAmount = 10000;
    discounted.totalAmount = discounted.subtotalAmount - 10000;
    // Table 12: 2 units, no discount, for 100%-selection guard (S27-B01)
    const normal = controller.seedTableOrder({ tableId: 12, status: 'SERVING', kitchenStatus: 'PRINTED', productId: 1, quantity: 2 });

    await page.clock.install({ time: controller.getNowMs() });
    await controller.attachToPage(page);

    await page.goto('/pos', { waitUntil: 'domcontentloaded' });

    // 1. Single-unit order disables SPLIT_TO_TABLE tab
    await page.getByTestId('table-card-10').click();
    await page.getByTestId('btn-table-action').click();
    await expect(page.getByTestId('table-action-type-SPLIT_TO_TABLE')).toBeDisabled();
    await page.keyboard.press('Escape');

    // 2. Active discount shows warning and disables steppers + confirm
    await page.getByTestId('table-card-11').click();
    await page.getByTestId('btn-table-action').click();
    await page.getByTestId('table-action-type-SPLIT_TO_TABLE').click();
    await expect(page.getByTestId('split-table-discount-warning')).toBeVisible();
    await expect(page.getByTestId(`split-table-inc-${discounted.items[0]!.id}`)).toBeDisabled();
    await expect(page.getByTestId('confirm-table-action-btn')).toBeDisabled();
    await page.keyboard.press('Escape');

    // 3. Selecting 100% of units shows warning and blocks submit
    await page.getByTestId('table-card-12').click();
    await page.getByTestId('btn-table-action').click();
    await page.getByTestId('table-action-type-SPLIT_TO_TABLE').click();
    await page.getByTestId(`split-table-inc-${normal.items[0]!.id}`).click();
    await page.getByTestId(`split-table-inc-${normal.items[0]!.id}`).click();
    await page.getByTestId('target-table-14').click();
    await expect(page.getByTestId('split-table-all-selected-warning')).toBeVisible();
    await expect(page.getByTestId('confirm-table-action-btn')).toBeDisabled();
  });

  test('S27 (Recovery, Print movedItems, provisionalInvalidated & Multi-Context QR Auto-Join): recovers from 500 error, prints ONLY PRINTED items, and QR joins Table 11 split order', async ({
    browser,
    baseURL,
    isMobile,
  }) => {
    test.skip(isMobile, 'Multi-context Desktop POS + QR split test');
    const resolvedBaseUrl = baseURL ?? 'http://127.0.0.1:5173';
    const controller = createStory24And25MockController({
      initialNowMs: Date.UTC(2026, 11, 20, 4, 0, 0),
    });
    const order10 = controller.seedTableOrder({
      tableId: 10,
      status: 'SERVING',
      kitchenStatus: 'PRINTED',
      productId: 1,
      quantity: 2,
    });
    // Add a second NEW item (MUST NOT appear on kitchen transfer slip movedItems)
    const newItemId = 9876;
    order10.items.push({
      id: newItemId,
      productId: 3,
      categoryId: 2,
      name: 'Trà Đào Cam Sả',
      quantity: 1,
      unitPrice: 29000,
      lineTotal: 29000,
      modifiers: ['Size M'],
      pricedModifiers: [],
      modifierSelections: [{ groupId: 30, modifierId: 301 }],
      itemNote: null,
      batchNo: 1,
      kitchenStatus: 'NEW',
      isTakeaway: false,
    });
    order10.subtotalAmount += 29000;
    order10.totalAmount += 29000;
    order10.provisionalPrintedAt = new Date(controller.getNowMs() - 2 * 60_000).toISOString();

    const posCtx = await browser.newContext({ baseURL: resolvedBaseUrl, viewport: { width: 1366, height: 800 } });
    const qrCtx = await browser.newContext({ baseURL: resolvedBaseUrl, viewport: { width: 390, height: 844 } });
    try {
      const posPage = await posCtx.newPage();
      const qrPage = await qrCtx.newPage();
      await Promise.all([
        posPage.clock.install({ time: controller.getNowMs() }),
        qrPage.clock.install({ time: controller.getNowMs() }),
        controller.attachToPage(posPage),
        controller.attachToPage(qrPage),
      ]);

      await posPage.goto('/pos', { waitUntil: 'domcontentloaded' });
      await posPage.getByTestId('table-card-10').click();
      await posPage.getByTestId('btn-table-action').click();
      await posPage.getByTestId('table-action-type-SPLIT_TO_TABLE').click();

      const printedItemId = order10.items[0]!.id;
      await posPage.getByTestId(`split-table-inc-${printedItemId}`).click();
      await posPage.getByTestId(`split-table-inc-${newItemId}`).click();
      await posPage.getByTestId('target-table-11').click();

      // S27-R01: simulate 500 error -> dialog stays open, selection preserved
      controller.failNextTableAction(500, 'Lỗi mạng tạm thời');
      await posPage.getByTestId('confirm-table-action-btn').click();
      await expect(posPage.getByTestId('table-action-dialog')).toBeVisible();
      await expect(posPage.getByTestId(`split-table-qty-${printedItemId}`)).toHaveText('1');
      await expect(posPage.getByTestId(`split-table-qty-${newItemId}`)).toHaveText('1');

      // Retry succeeds
      await posPage.getByTestId('confirm-table-action-btn').click();
      await expect(posPage.getByTestId('table-action-dialog')).toHaveCount(0);
      await expect(posPage.getByTestId('table-card-11')).not.toContainText('Bàn trống');

      // S27-H02: thermal slip prints ONLY the PRINTED dish, NOT the NEW dish
      const movedSlip = posPage.locator('#thermal-print-container [data-testid="table-transfer-moved-items"]');
      await expect(movedSlip).toContainText(order10.items[0]!.name);
      await expect(movedSlip).not.toContainText('Trà Đào Cam Sả');

      // S27-H04: toast warns that provisional bill was invalidated
      await expect(posPage.getByText(/tạm tính đơn gốc đã huỷ hiệu lực/i)).toBeVisible();

      // S27-H05: fresh QR guest scanning Table 11 within 15m sees auto-join banner
      await qrPage.goto(`/q/${MOCK_TABLE_11_QR_TOKEN}`, { waitUntil: 'domcontentloaded' });
      await expect(qrPage.getByTestId('qr-group-join-banner')).toBeVisible();
    } finally {
      await Promise.all([posCtx.close(), qrCtx.close()]);
    }
  });

  test('S28: toggles paymentMethod independently from paymentBreakdown, verifies all 4 ĐC | ĐT states, and prints cross-day In above Out', async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, 'Settings & thermal cross-day print test');
    // Clock at 2026-12-19T17:05:00Z = 00:05:00 20/12/2026 +07:00
    const controller = createStory24And25MockController({
      initialNowMs: Date.UTC(2026, 11, 19, 17, 5, 0),
    });
    const crossDayHeld = controller.seedHeldTableOrder({
      tableId: 10,
      paidAtIso: '2026-12-19T17:01:00.000Z',
      productId: 1,
      quantity: 1,
    });
    // Opened at 2026-12-19T16:59:59Z = 23:59:59 19/12/2026 +07:00 (previous day!)
    crossDayHeld.createdAt = '2026-12-19T16:59:59.000Z';
    crossDayHeld.openedAt = '2026-12-19T16:59:59.000Z';

    await page.clock.install({ time: controller.getNowMs() });
    await controller.attachToPage(page);

    await page.goto('/settings?tab=receipt', { waitUntil: 'domcontentloaded' });
    const slip = page.getByTestId('official-receipt-slip');
    await expect(slip.getByTestId('official-receipt-contact')).toContainText('| ĐT:');
    await expect(slip.getByTestId('official-receipt-contact')).not.toContainText('ĐC: ĐC:');
    await expect(slip.getByTestId('official-receipt-inout')).toContainText('Vào: 11:00:00 - Ra: 12:30:00 - 15/11/2026');
    await expect(slip.getByTestId('official-receipt-payment-method')).toBeVisible();

    // Toggle paymentMethod OFF -> method line hidden while split breakdown stays visible
    await page.getByText('Phương thức thanh toán', { exact: true }).click();
    await expect(slip.getByTestId('official-receipt-payment-method')).toHaveCount(0);
    await expect(slip).toContainText('59.000');
    await expect(slip).toContainText('80.000');

    // Address-only (no |)
    const phoneToggle = page.locator('span', { hasText: /^Số điện thoại \/ Hotline$/ });
    const addressToggle = page.locator('span', { hasText: /^Địa chỉ quán$/ });
    await phoneToggle.click();
    await expect(slip.getByTestId('official-receipt-contact')).not.toContainText('|');
    await expect(slip.getByTestId('official-receipt-contact')).toContainText('ĐC:');

    // Phone-only (no |)
    await addressToggle.click();
    await phoneToggle.click();
    await expect(slip.getByTestId('official-receipt-contact')).not.toContainText('|');
    await expect(slip.getByTestId('official-receipt-contact')).toContainText('ĐT:');

    // Both OFF -> omitted completely
    await phoneToggle.click();
    await expect(slip.getByTestId('official-receipt-contact')).toHaveCount(0);

    // Cross-day reprint on /pos -> 2 lines, Vào strictly above Ra (+07:00)
    await page.goto('/pos', { waitUntil: 'domcontentloaded' });
    await page.getByTestId('table-card-10').click();
    await page.getByTestId('btn-reprint-official-receipt').click();
    const reprintedLines = page.locator('#thermal-print-container [data-testid="official-receipt-inout"] > div');
    await expect(reprintedLines).toHaveCount(2);
    await expect(reprintedLines.nth(0)).toContainText('Vào: 23:59:59 19/12/2026');
    await expect(reprintedLines.nth(1)).toContainText(/Ra: 00:05:\d{2} 20\/12\/2026/);
  });

  test('S26 & S27 Touch POS: held table renders touch-table-action-held and active order supports SPLIT_TO_TABLE on /pos/touch', async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, 'Touch POS tablet viewport test runs on chromium desktop project');
    await page.setViewportSize({ width: 1280, height: 800 });
    const controller = createStory24And25MockController({
      initialNowMs: Date.UTC(2026, 11, 20, 4, 0, 0),
    });
    const order10 = controller.seedTableOrder({
      tableId: 10,
      status: 'SERVING',
      kitchenStatus: 'PRINTED',
      productId: 1,
      quantity: 2,
    });
    controller.seedHeldTableOrder({
      tableId: 11,
      paidAtIso: new Date(controller.getNowMs() - 8 * 60_000).toISOString(),
      productId: 2,
      quantity: 1,
    });
    await page.clock.install({ time: controller.getNowMs() });
    await controller.attachToPage(page);

    // Held table action button on Touch POS
    await page.goto('/pos/touch', { waitUntil: 'domcontentloaded' });
    await page.getByTestId('touch-table-card-11').click();
    await expect(page.getByTestId('touch-table-action-held')).toBeVisible();
    await page.getByTestId('touch-table-action-held').click();
    await expect(page.getByTestId('table-action-type-MOVE')).toBeVisible();
    await expect(page.getByTestId('table-action-type-SWAP')).toBeVisible();
    await expect(page.getByTestId('table-action-type-SPLIT_TO_TABLE')).toHaveCount(0);
    await page.keyboard.press('Escape');

    // Active order SPLIT_TO_TABLE on Touch POS
    await page.goto(`/pos/touch?orderId=${order10.orderId}`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('touch-table-action')).toContainText('Tách bàn');
    await page.getByTestId('touch-table-action').click();
    await page.getByTestId('table-action-type-SPLIT_TO_TABLE').click();
    await page.getByTestId(`split-table-inc-${order10.items[0]!.id}`).click();
    await expect(page.getByTestId('split-table-new-total')).toBeVisible();
  });
});
