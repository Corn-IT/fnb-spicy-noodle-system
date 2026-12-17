import { devices, expect, test } from '@playwright/test';

import {
  MOCK_TABLE_10_QR_TOKEN,
  createStory24And25MockController,
} from './fixtures/qr-group-join-and-table-hold-mock';

const EMULATED_DEVICES = [
  {
    name: 'iPhone 13 Safari (emulated)',
    device: devices['iPhone 13'],
    uaSuffix: '',
  },
  {
    name: 'Pixel 7 Chrome (emulated)',
    device: devices['Pixel 7'],
    uaSuffix: '',
  },
  {
    name: 'Zalo In-App Browser (emulated)',
    device: devices['iPhone 13'],
    uaSuffix: ' Zalo-QA',
  },
] as const;

test.describe('Stories 24 & 25 — Emulated Device Profiles (iPhone 13, Pixel 7, Zalo-QA)', () => {
  for (const profile of EMULATED_DEVICES) {
    test(`${profile.name}: group-join banner, network-drop idempotent retry, offline/online recovery, and held-table add-on`, async ({
      browser,
      baseURL,
      isMobile,
    }) => {
      test.skip(isMobile, 'Emulated device profiles manage their own contexts');
      test.setTimeout(90_000);
      const resolvedBaseUrl = baseURL ?? 'http://127.0.0.1:5173';
      const controller = createStory24And25MockController({
        initialNowMs: Date.UTC(2026, 11, 17, 12, 0, 0),
        groupJoinWindowMinutes: 15,
      });

      const context = await browser.newContext({
        ...profile.device,
        baseURL: resolvedBaseUrl,
        serviceWorkers: 'block',
        userAgent: `${profile.device.userAgent}${profile.uaSuffix}`,
      });

      try {
        const page = await context.newPage();
        const orderA = controller.seedTableOrder({
          tableId: 10,
          status: 'PENDING',
          kitchenStatus: 'NEW',
          productId: 1,
          quantity: 1,
        });
        orderA.createdAt = new Date(controller.getNowMs()).toISOString();
        controller.advanceMinutes(2);

        await page.clock.install({ time: controller.getNowMs() });
        await controller.attachToPage(page);

        // 1. Load QR page -> group-join banner visible & zero horizontal overflow
        await page.goto(`/q/${MOCK_TABLE_10_QR_TOKEN}`, { waitUntil: 'domcontentloaded' });
        await expect(page.getByTestId('qr-group-join-banner')).toBeVisible();
        const overflowX = await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        );
        expect(overflowX).toBeLessThanOrEqual(1);

        // 2. Network drop right after write + retry preserves single idempotent submission
        controller.dropNextQrResponseAfterWrite();
        await page.getByTestId('qr-product-card-3').click();
        await page.getByTestId('confirm-modifier-btn').click();
        await page.getByTestId('qr-submit-order-btn').click();
        await expect(page.getByTestId('qr-submit-order-btn')).toBeVisible();

        // Toggle offline -> back online cleanly without wiping cart/pendingSubmissionId
        await context.setOffline(true);
        await context.setOffline(false);

        await page.getByTestId('qr-submit-order-btn').click();
        await expect(page.getByTestId('qr-placed-orders-bar')).toBeVisible();
        expect(controller.orders.size).toBe(1);
        expect(orderA.items).toHaveLength(2);
      } finally {
        await context.close();
      }
    });
  }
});
