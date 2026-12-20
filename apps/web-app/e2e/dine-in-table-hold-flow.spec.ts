import { ErrorCodes } from '@fnb/shared';
import { expect, test } from '@playwright/test';

import {
  MOCK_TABLE_10_QR_TOKEN,
  createStory24And25MockController,
} from './fixtures/qr-group-join-and-table-hold-mock';

test.describe('Story 25 — Dine-in Pay-and-Hold Table Flow (Desktop & Touch POS + QR)', () => {
  test('Cashier checks out with hold + auto kitchen split, QR child creates linked order, and cashier releases + undoes within 8s', async ({
    browser,
    baseURL,
    isMobile,
  }) => {
    test.skip(isMobile, 'Multi-context POS + QR hold flow runs on desktop project');
    test.setTimeout(90_000);
    const resolvedBaseUrl = baseURL ?? 'http://127.0.0.1:5173';
    const controller = createStory24And25MockController({
      initialNowMs: Date.UTC(2026, 11, 19, 10, 0, 0),
    });

    const cashierCtx = await browser.newContext({
      baseURL: resolvedBaseUrl,
      viewport: { width: 1366, height: 800 },
    });
    const qrGuestCtx = await browser.newContext({
      baseURL: resolvedBaseUrl,
      viewport: { width: 390, height: 844 },
    });

    try {
      const cashierPage = await cashierCtx.newPage();
      const qrPage = await qrGuestCtx.newPage();

      // Table 10 has SEATED SERVING order with 1 NEW item; Table 11 is held empty for release/undo test
      const order10 = controller.seedTableOrder({
        tableId: 10,
        status: 'SERVING',
        kitchenStatus: 'NEW',
        productId: 1,
        quantity: 1,
      });
      const order11Held = controller.seedHeldTableOrder({
        tableId: 11,
        paidAtIso: new Date(controller.getNowMs() - 5 * 60_000).toISOString(),
        productId: 2,
        quantity: 1,
      });

      await Promise.all([
        cashierPage.clock.install({ time: controller.getNowMs() }),
        qrPage.clock.install({ time: controller.getNowMs() }),
        controller.attachToPage(cashierPage),
        controller.attachToPage(qrPage),
      ]);

      // 1. Cashier pays & holds Table 10 with auto-split enabled
      await cashierPage.goto('/pos', { waitUntil: 'domcontentloaded' });
      await cashierPage.getByTestId('table-card-10').click();
      await cashierPage.getByTestId('btn-checkout').click();
      await expect(cashierPage.getByTestId('checkout-dinein-hold-mode')).toBeVisible();
      await expect(cashierPage.getByTestId('checkout-dinein-leave-btn')).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await cashierPage.getByTestId('checkout-dinein-hold-btn').click();
      await expect(cashierPage.getByTestId('checkout-dinein-auto-split-kitchen')).toBeChecked();
      await cashierPage.getByTestId('checkout-confirm-noprint-btn').click();

      await expect(cashierPage.getByTestId('table-card-10')).toHaveAttribute(
        'data-hold-state',
        'HOLDING',
      );
      await expect(cashierPage.getByTestId('table-held-badge-10')).toContainText(
        'Đã TT · Khách còn ngồi',
      );

      // 2. Child holding the paid held session loads QR -> sees held banner & orders Trà Đào -> creates linked order
      await qrPage.addInitScript(
        ({ qrToken, orderId, token, savedAt }) => {
          const payload = JSON.stringify({
            activeOrderId: orderId,
            guestSessionToken: token,
            currentTableLabel: 'Bàn 10',
            orderMode: 'DINE_IN',
            savedAt,
          });
          sessionStorage.setItem(`fnb_qr_session_${qrToken}`, payload);
          localStorage.setItem(`fnb_qr_session_${qrToken}`, payload);
        },
        {
          qrToken: MOCK_TABLE_10_QR_TOKEN,
          orderId: order10.orderId,
          token: order10.guestSessionToken,
          savedAt: controller.getNowMs(),
        },
      );
      await qrPage.goto(`/q/${MOCK_TABLE_10_QR_TOKEN}`, { waitUntil: 'domcontentloaded' });
      await expect(qrPage.getByTestId('qr-dinein-held-paid-banner')).toBeVisible();
      await qrPage.getByTestId('qr-product-card-3').click();
      await qrPage.getByTestId('confirm-modifier-btn').click();
      await qrPage.getByTestId('qr-submit-order-btn').click();
      await expect(qrPage.getByTestId('qr-placed-orders-bar')).toBeVisible();

      // Reload cashier POS -> Table 10 shows linked order AND "Đã TT trước" badge + banner
      await cashierPage.reload({ waitUntil: 'domcontentloaded' });
      await cashierPage.getByTestId('table-card-10').click();
      await expect(cashierPage.getByTestId('table-linked-held-badge-10')).toBeVisible();
      await expect(cashierPage.getByTestId('invoice-linked-held-paid-banner')).toContainText(
        'Đã TT trước',
      );

      // 3. Story 26 P1: Card no longer has inline release button; click card -> panel -> "Khách đã rời bàn" + Undo within 8s
      await expect(cashierPage.getByTestId('table-held-badge-11')).toBeVisible();
      await expect(cashierPage.getByTestId('btn-release-table-hold-card-11')).toHaveCount(0);
      await cashierPage.getByTestId('table-card-11').click();
      await cashierPage.getByTestId('btn-release-table-hold').click();
      await expect(cashierPage.getByTestId('table-held-badge-11')).toHaveCount(0);
      await expect(cashierPage.getByText('Đã giải phóng Bàn 11')).toBeVisible();

      await cashierPage.getByRole('button', { name: 'Hoàn tác' }).click();
      await expect(cashierPage.getByTestId('table-held-badge-11')).toBeVisible();

      // 4. Negative undo after >8s via direct API returns 409 POS_TABLE_HOLD_UNDO_EXPIRED
      await cashierPage.getByTestId('table-card-11').click();
      await cashierPage.getByTestId('btn-release-table-hold').click();
      await expect(cashierPage.getByTestId('table-held-badge-11')).toHaveCount(0);
      controller.advanceMinutes(0.2); // +12s (>8s)
      const expiredUndo = await cashierPage.evaluate(async (oid) => {
        const res = await fetch(`/api/v1/pos/orders/${oid}/table-hold/undo`, { method: 'POST' });
        return { status: res.status, body: await res.json() };
      }, order11Held.orderId);
      expect(expiredUndo.status).toBe(409);
      expect(expiredUndo.body.code).toBe(ErrorCodes.POS_TABLE_HOLD_UNDO_EXPIRED);
    } finally {
      await Promise.all([cashierCtx.close(), qrGuestCtx.close()]);
    }
  });

  test('Strange QR guest on held table sees "Tôi đi cùng bàn đã thanh toán", 409 negative on auto submit, and Touch POS promotes QUEUED via held release confirm', async ({
    browser,
    baseURL,
    isMobile,
  }) => {
    test.skip(isMobile, 'Multi-context Touch POS + QR flow runs on desktop project');
    test.setTimeout(90_000);
    const resolvedBaseUrl = baseURL ?? 'http://127.0.0.1:5173';
    const controller = createStory24And25MockController({
      initialNowMs: Date.UTC(2026, 11, 19, 10, 0, 0),
    });

    const strangeCtx = await browser.newContext({
      baseURL: resolvedBaseUrl,
      viewport: { width: 390, height: 844 },
    });
    const touchCtx = await browser.newContext({
      baseURL: resolvedBaseUrl,
      viewport: { width: 1280, height: 800 },
    });

    try {
      const strangePage = await strangeCtx.newPage();
      const touchPage = await touchCtx.newPage();

      // Seed Table 10 as empty held table paid 50 mins ago (triggers >=45m amber warning)
      controller.seedHeldTableOrder({
        tableId: 10,
        paidAtIso: new Date(controller.getNowMs() - 50 * 60_000).toISOString(),
        productId: 1,
        quantity: 1,
      });

      await Promise.all([
        strangePage.clock.install({ time: controller.getNowMs() }),
        touchPage.clock.install({ time: controller.getNowMs() }),
        controller.attachToPage(strangePage),
        controller.attachToPage(touchPage),
      ]);

      // Strange guest scans Table 10 -> NO auto-join banner; submit opens choice sheet with "Tôi đi cùng bàn đã thanh toán"
      await strangePage.goto(`/q/${MOCK_TABLE_10_QR_TOKEN}`, { waitUntil: 'domcontentloaded' });
      await expect(strangePage.getByTestId('qr-group-join-banner')).toHaveCount(0);

      // Direct POST without guestIntent must return 409 QR_TABLE_OCCUPIED_MODE_REQUIRED
      const missingIntentRes = await strangePage.evaluate(async (qrToken) => {
        const res = await fetch('/api/v1/public/orders/qr', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            qrToken,
            items: [{ productId: 3, quantity: 1, modifiers: [] }],
          }),
        });
        return { status: res.status, body: await res.json() };
      }, MOCK_TABLE_10_QR_TOKEN);
      expect(missingIntentRes.status).toBe(409);
      expect(missingIntentRes.body.code).toBe(ErrorCodes.QR_TABLE_OCCUPIED_MODE_REQUIRED);

      await strangePage.getByTestId('qr-product-card-3').click();
      await strangePage.getByTestId('confirm-modifier-btn').click();
      await strangePage.getByTestId('qr-submit-order-btn').click();
      await expect(strangePage.getByTestId('qr-choice-join-current-btn')).toContainText(
        'Tôi đi cùng bàn đã thanh toán',
      );
      await strangePage.getByTestId('qr-choice-new-guest-btn').click();
      await strangePage.getByRole('button', { name: /Đúng, tạo đơn mới/i }).click();

      // Touch POS shows heldWarning card (50m >= 45m) + allows approving QUEUED order with held-release dialog
      await touchPage.goto('/pos/touch', { waitUntil: 'domcontentloaded' });
      await expect(touchPage.getByTestId('touch-table-card-10')).toHaveAttribute(
        'data-tone',
        'heldWarning',
      );
      await expect(touchPage.getByTestId('touch-table-card-10')).toContainText('Giữ bàn 50p');

      // Seed direct navigation or open queued order through table grid update
      const queued = controller.getQueuedOrderForTable(10)!;
      await touchPage.goto(`/pos/touch?orderId=${queued.orderId}`, {
        waitUntil: 'domcontentloaded',
      });
      await touchPage.getByRole('button', { name: /Duyệt đơn QR/i }).click();
      await expect(touchPage.getByTestId('queued-confirm-held-banner')).toBeVisible();
      await touchPage.getByTestId('confirm-release-and-promote-btn').click();
      await expect(touchPage.getByTestId('queued-order-confirm-dialog')).toHaveCount(0);
      await touchPage.getByTestId('touch-back-to-tables').click();

      await expect(touchPage.getByTestId('touch-table-card-10')).toHaveAttribute(
        'data-tone',
        'pending',
      );
    } finally {
      await Promise.all([strangeCtx.close(), touchCtx.close()]);
    }
  });
});
