import { expect, test } from '@playwright/test';

import {
  createStory23MockController,
  STORY23_TAKEAWAY_QR_TOKEN,
} from './fixtures/takeaway-pickup-and-invoice-sort-mock';

test.describe('Story 23 E2E Flows — Mixed Takeaway Add-on, Pre-Paid Waiting Pickup & Invoices Sort', () => {
  test('1. Desktop POS mixed QR (Batch 1) + POS (Batch 2) Mang về toggle syncs POS items only, prints [GỌI THÊM - LƯỢT 2 • MANG VỀ], and auto-resets toggle', async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, 'Desktop POS layout flow runs on desktop browser project');
    const ctrl = createStory23MockController();
    await ctrl.attachToPage(page);

    await page.goto('/pos', { waitUntil: 'networkidle' });
    await page.getByTestId('table-card-7').click({ noWaitAfter: true });
    await expect(page.getByTestId('invoice-item-9002')).toBeVisible();

    const patchPromise = page.waitForRequest(
      (req) => req.url().includes('/api/v1/pos/orders/501/items') && req.method() === 'PATCH',
    );
    await page.getByTestId('invoice-addon-mode-takeaway').click();
    const patchReq = await patchPromise;
    const patchPayload = JSON.parse(patchReq.postData() ?? '{}') as {
      updates?: Array<{ orderItemId: number; isTakeaway?: boolean }>;
    };
    expect(patchPayload.updates).toEqual([{ orderItemId: 9002, isTakeaway: true }]);

    // Split Kitchen -> renders combined batchLabel & auto-resets toggle back to Dùng tại bàn
    await page.getByTestId('btn-split-kitchen').click();
    await expect(page.locator('#thermal-print-container')).toContainText('[GỌI THÊM - LƯỢT 2 • MANG VỀ]');
    await expect(page.getByTestId('invoice-addon-mode-dine-in')).toHaveAttribute('aria-pressed', 'true');
  });

  test('2. Pre-paid Takeaway Waiting Pickup (overdue badge, auto-split checkout, 1-tap handover + 8s undo toast, bulk handover-all & Touch POS parity)', async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, 'Multi-screen Desktop + Touch POS flow runs on desktop browser project');
    const ctrl = createStory23MockController();
    await ctrl.attachToPage(page);

    await page.goto('/pos', { waitUntil: 'domcontentloaded' });

    // Emerald Waiting-Pickup card 701 (>= 25m overdue + unprinted badge)
    const card701 = page.getByTestId('takeaway-card-701');
    await expect(card701).toBeVisible();
    await expect(card701).toHaveAttribute('data-pickup-state', 'WAITING_PICKUP');
    await expect(card701).toHaveAttribute('data-pickup-overdue', 'true');
    await expect(page.getByTestId('takeaway-unprinted-badge-701')).toBeVisible();

    // Checkout SERVING takeaway 601 with default WAITING_PICKUP + pre-checked splitKitchenOnCheckout
    await page.getByTestId('takeaway-card-601').click();
    await page.getByTestId('btn-checkout').click();
    await expect(page.getByTestId('checkout-pickup-waiting-btn')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('checkout-auto-split-warning')).toBeVisible();
    await expect(page.getByTestId('checkout-auto-split-kitchen')).toBeChecked();
    await page.getByTestId('checkout-confirm-print-btn').click();

    // 601 stays on board as emerald WAITING_PICKUP card (no longer SERVING)
    await expect(page.getByTestId('takeaway-card-601')).toHaveAttribute('data-pickup-state', 'WAITING_PICKUP');

    // Handover 701 -> toast shows Hoàn tác -> click Hoàn tác brings 701 back
    await page.getByTestId('takeaway-card-701').click();
    await expect(page.getByTestId('invoice-waiting-pickup-banner')).toBeVisible();
    await page.getByTestId('btn-handover-takeaway').click();
    await expect(page.getByTestId('takeaway-card-701')).toHaveCount(0);

    await page.getByTestId('toast-action-btn').click();
    await expect(page.getByTestId('takeaway-card-701')).toBeVisible();

    // Touch POS parity + bulk Đã giao tất cả
    await page.goto('/pos/touch', { waitUntil: 'domcontentloaded' });
    await page.getByTestId('touch-tab-takeaway').click();
    await expect(page.getByTestId('touch-takeaway-card-701')).toHaveAttribute('data-pickup-overdue', 'true');
    await page.getByTestId('touch-handover-all-takeaways').click();
    await page.getByTestId('touch-confirm-handover-all-btn').click();
    await expect(page.getByTestId('touch-takeaway-card-701')).toHaveCount(0);
    await expect(page.getByTestId('touch-takeaway-card-702')).toHaveCount(0);
  });

  test('3. QR Takeaway stays visible when PAID + WAITING_PICKUP with Gọi đơn mới CTA', async ({
    page,
  }) => {
    const ctrl = createStory23MockController();
    await ctrl.attachToPage(page, { qrActiveOrderId: 702 });

    await page.addInitScript((tok: string) => {
      sessionStorage.setItem(
        `fnb_qr_session_${tok}`,
        JSON.stringify({
          activeOrderId: 702,
          guestSessionToken: 'signed-tk-702-valid-token',
          currentTableLabel: 'Mang về #2',
          orderStatus: 'PAID',
          savedAt: Date.now(),
        }),
      );
    }, STORY23_TAKEAWAY_QR_TOKEN);

    await page.goto(`/q/${STORY23_TAKEAWAY_QR_TOKEN}`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('qr-takeaway-waiting-pickup-banner')).toBeVisible();
    await expect(page.getByTestId('qr-takeaway-waiting-pickup-banner')).toContainText(
      'Đã thanh toán — Đang chuẩn bị món',
    );
    await expect(page.getByTestId('qr-takeaway-new-order-btn')).toBeVisible();
  });

  test('4. /invoices & /pos/touch/invoices support clickable Thời điểm / Mã HĐ sort headers and mobile sort select', async ({
    page,
    isMobile,
  }) => {
    const ctrl = createStory23MockController();
    await ctrl.attachToPage(page);

    if (!isMobile) {
      await page.setViewportSize({ width: 1366, height: 800 });
      await page.goto('/invoices', { waitUntil: 'domcontentloaded' });
      const firstRowCode = () => page.locator('tbody tr').first().locator('td').nth(1);

      // Default is paidAt DESC -> HD-20261217-0001 (paid 5m ago) appears FIRST
      await expect(firstRowCode()).toContainText('HD-20261217-0001');
      await expect(page.getByTestId('invoices-sort-paidAt')).toHaveAttribute('aria-sort', 'descending');

      // Click Thời điểm -> paidAt ASC -> HD-20261217-0002 (paid 30m ago) appears FIRST
      await page.getByTestId('invoices-sort-paidAt').click();
      await expect(firstRowCode()).toContainText('HD-20261217-0002');
      await expect(page.getByTestId('invoices-sort-paidAt')).toHaveAttribute('aria-sort', 'ascending');

      // Click Mã HĐ -> orderCode DESC -> HD-20261217-0003 appears FIRST
      await page.getByTestId('invoices-sort-orderCode').click();
      await expect(firstRowCode()).toContainText('HD-20261217-0003');
      await expect(page.getByTestId('invoices-sort-orderCode')).toHaveAttribute('aria-sort', 'descending');
    }

    // Mobile / Touch card view sort select
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/invoices', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('invoices-mobile-sort-select')).toBeVisible();
    await page.getByTestId('invoices-mobile-sort-select').selectOption('orderCode:asc');
    await expect.poll(() => ctrl.recordedInvoiceRequests.at(-1)).toMatchObject({
      sortBy: 'orderCode',
      sortDir: 'asc',
      page: 1,
    });
  });
});
