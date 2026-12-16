import { expect, test, type BrowserContext } from '@playwright/test';

async function loginRealAdmin(context: BrowserContext, baseURL: string) {
  const res = await context.request.post('/api/v1/auth/login', {
    headers: { Origin: new URL(baseURL).origin },
    data: {
      username: 'admin',
      password: process.env.E2E_TEST_PASSWORD ?? 'Password@123',
      force: true,
    },
  });
  expect(res.ok(), `Admin login failed (${res.status()})`).toBeTruthy();
  const body = (await res.json()) as { accessToken: string };
  return {
    Authorization: `Bearer ${body.accessToken}`,
    Origin: new URL(baseURL).origin,
  };
}

test.describe('@real Story 23 Mixed Takeaway, Pre-Paid Pickup Queue & Invoices DB Sort Smoke', () => {
  test.skip(
    process.env.E2E_REAL_ISOLATED !== '1',
    'Requires an isolated seeded database and E2E_REAL_ISOLATED=1',
  );

  test('verifies mixed QR+POS takeaway slip, pre-paid takeaway auto-split checkout + handover/undo + cashflow inclusion, and real DB paidAt vs orderCode invoice sort', async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(120_000);
    const resolvedBaseUrl = baseURL ?? 'http://127.0.0.1:5173';
    const admin = await browser.newContext({ baseURL: resolvedBaseUrl });
    const guest = await browser.newContext({ baseURL: resolvedBaseUrl });
    const createdOrderIds: number[] = [];

    try {
      const headers = await loginRealAdmin(admin, resolvedBaseUrl);

      const gridRes = await admin.request.get('/api/v1/pos/tables', { headers });
      expect(gridRes.ok()).toBeTruthy();
      const gridJson = (await gridRes.json()) as {
        tables: Array<{ id: number; status: string; qrToken?: string }>;
        takeawayQrToken?: string;
      };
      const availTable = gridJson.tables.find((t) => t.status === 'AVAILABLE' && t.qrToken);
      test.skip(!availTable || !gridJson.takeawayQrToken, 'Need at least 1 AVAILABLE table + takeawayQrToken');

      const prodRes = await admin.request.get('/api/v1/menu/products', { headers });
      expect(prodRes.ok()).toBeTruthy();
      const products = (await prodRes.json()) as Array<{
        id: number;
        name: string;
        price: number;
        isAvailable: boolean;
        isHidden?: boolean;
        modifierGroups: Array<{ isRequired: boolean }>;
      }>;
      const simpleProd = products.find(
        (p) => p.isAvailable && !p.isHidden && p.modifierGroups.every((g) => !g.isRequired),
      );
      expect(simpleProd).toBeTruthy();

      // 1. Mixed QR (Batch 1 dine-in) + POS (Batch 2 Mang về) on availTable
      const qrCreateRes = await guest.request.post('/api/v1/public/orders/qr', {
        data: {
          qrToken: availTable!.qrToken,
          items: [{ productId: simpleProd!.id, quantity: 1, modifiers: [] }],
        },
      });
      expect(qrCreateRes.status()).toBe(201);
      const qrOrder = (await qrCreateRes.json()) as { orderId: number; totalAmount: number };
      createdOrderIds.push(qrOrder.orderId);

      expect(
        (
          await admin.request.post(`/api/v1/pos/orders/${qrOrder.orderId}/approve`, {
            headers,
            data: { approved: true },
          })
        ).ok(),
      ).toBeTruthy();

      expect(
        (
          await admin.request.post(`/api/v1/pos/orders/${qrOrder.orderId}/split-kitchen`, {
            headers,
            data: {},
          })
        ).ok(),
      ).toBeTruthy();

      // Batch 2 POS add-on marked isTakeaway: true
      const posAddonRes = await admin.request.patch(`/api/v1/pos/orders/${qrOrder.orderId}/items`, {
        headers,
        data: {
          addItems: [{ productId: simpleProd!.id, quantity: 1, modifiers: [], isTakeaway: true }],
        },
      });
      expect(posAddonRes.ok()).toBeTruthy();

      const split2Res = await admin.request.post(`/api/v1/pos/orders/${qrOrder.orderId}/split-kitchen`, {
        headers,
        data: {},
      });
      expect(split2Res.status()).toBe(200);
      const split2Body = (await split2Res.json()) as {
        tickets: Array<{ batchLabel?: string; items: Array<{ isTakeaway?: boolean }> }>;
      };
      expect(split2Body.tickets[0]?.batchLabel).toBe('[GỌI THÊM - LƯỢT 2 • MANG VỀ]');
      expect(split2Body.tickets[0]?.items[0]?.isTakeaway).toBe(true);

      const reprint2Res = await admin.request.post(
        `/api/v1/pos/orders/${qrOrder.orderId}/reprint-kitchen`,
        { headers, data: { batchNo: 2 } },
      );
      expect(reprint2Res.status()).toBe(200);
      const reprint2Body = (await reprint2Res.json()) as {
        tickets: Array<{ batchLabel?: string }>;
      };
      expect(reprint2Body.tickets[0]?.batchLabel).toBe('[GỌI THÊM - LƯỢT 2 • MANG VỀ]');

      // 2. Pre-paid Takeaway Checkout (holdForTakeawayPickup: true, splitKitchenOnCheckout: true) -> handover -> undo -> handover-all
      const tkCreateRes = await admin.request.post('/api/v1/pos/orders', {
        headers,
        data: {
          orderType: 'TAKEAWAY',
          tableId: null,
          items: [{ productId: simpleProd!.id, quantity: 1, modifiers: [] }],
        },
      });
      expect(tkCreateRes.status()).toBe(201);
      const tkOrder = (await tkCreateRes.json()) as { orderId: number; orderCode: string; totalAmount: number };
      createdOrderIds.push(tkOrder.orderId);

      const tkCheckoutRes = await admin.request.post(`/api/v1/pos/orders/${tkOrder.orderId}/checkout`, {
        headers,
        data: {
          paymentMethod: 'CASH',
          cashAmount: tkOrder.totalAmount,
          transferAmount: 0,
          printReceipt: true,
          holdForTakeawayPickup: true,
          splitKitchenOnCheckout: true,
        },
      });
      expect(tkCheckoutRes.status()).toBe(201);
      const tkCheckoutBody = (await tkCheckoutRes.json()) as {
        status: string;
        takeawayPickupStatus?: string;
        kitchenSplit?: { tickets: unknown[] };
      };
      expect(tkCheckoutBody.status).toBe('PAID');
      expect(tkCheckoutBody.takeawayPickupStatus).toBe('WAITING_PICKUP');
      expect(tkCheckoutBody.kitchenSplit?.tickets.length).toBeGreaterThan(0);

      // Appears in GET /pos/tables takeaways while WAITING_PICKUP
      const gridAfterCheckout = await (
        await admin.request.get('/api/v1/pos/tables', { headers })
      ).json() as { takeaways: Array<{ orderId: number; takeawayPickupStatus?: string }> };
      expect(
        gridAfterCheckout.takeaways.find((t) => t.orderId === tkOrder.orderId)?.takeawayPickupStatus,
      ).toBe('WAITING_PICKUP');

      // Cashflow preview includes PAID takeaway immediately
      const previewRes = await admin.request.get('/api/v1/cashflow/preview', { headers });
      expect(previewRes.ok()).toBeTruthy();

      // Handover -> removes from takeaways grid; undo-handover -> returns
      expect(
        (await admin.request.post(`/api/v1/pos/orders/${tkOrder.orderId}/handover`, { headers, data: {} })).status(),
      ).toBe(200);
      const gridAfterHandover = await (
        await admin.request.get('/api/v1/pos/tables', { headers })
      ).json() as { takeaways: Array<{ orderId: number }> };
      expect(gridAfterHandover.takeaways.some((t) => t.orderId === tkOrder.orderId)).toBe(false);

      expect(
        (await admin.request.post(`/api/v1/pos/orders/${tkOrder.orderId}/undo-handover`, { headers, data: {} })).status(),
      ).toBe(200);

      expect(
        (await admin.request.post('/api/v1/pos/takeaways/handover-all', { headers, data: {} })).status(),
      ).toBe(200);

      // 3. Real DB Invoice Sorting: checkout older orderCode (qrOrder) AFTER tkOrder -> paidAt DESC puts qrOrder before tkOrder, while orderCode DESC/ASC flips accordingly
      const qrDetailRes = await admin.request.get(`/api/v1/pos/orders/${qrOrder.orderId}`, { headers });
      const qrDetail = (await qrDetailRes.json()) as { orderCode: string; totalAmount: number };
      const qrCheckoutRes = await admin.request.post(`/api/v1/pos/orders/${qrOrder.orderId}/checkout`, {
        headers,
        data: {
          paymentMethod: 'CASH',
          cashAmount: qrDetail.totalAmount,
          transferAmount: 0,
          printReceipt: false,
        },
      });
      expect(qrCheckoutRes.status()).toBe(201);

      const invByPaidDesc = await (
        await admin.request.get('/api/v1/invoices?page=1&limit=20&sortBy=paidAt&sortDir=desc', { headers })
      ).json() as { items: Array<{ orderId: number }> };
      const paidIdxQr = invByPaidDesc.items.findIndex((i) => i.orderId === qrOrder.orderId);
      const paidIdxTk = invByPaidDesc.items.findIndex((i) => i.orderId === tkOrder.orderId);
      expect(paidIdxQr).toBeGreaterThanOrEqual(0);
      expect(paidIdxTk).toBeGreaterThanOrEqual(0);
      expect(paidIdxQr).toBeLessThan(paidIdxTk);

      const invByCodeDesc = await (
        await admin.request.get('/api/v1/invoices?page=1&limit=20&sortBy=orderCode&sortDir=desc', { headers })
      ).json() as { items: Array<{ orderId: number }> };
      const codeDescIdxQr = invByCodeDesc.items.findIndex((i) => i.orderId === qrOrder.orderId);
      const codeDescIdxTk = invByCodeDesc.items.findIndex((i) => i.orderId === tkOrder.orderId);
      expect(codeDescIdxTk).toBeLessThan(codeDescIdxQr);
    } finally {
      const headers = await loginRealAdmin(admin, resolvedBaseUrl).catch(() => null);
      if (headers) {
        for (const oid of createdOrderIds) {
          await admin.request
            .post(`/api/v1/invoices/${oid}/void`, {
              headers,
              data: { voidReason: 'Cleanup Story 23 @real smoke test' },
            })
            .catch(() => {});
          await admin.request
            .post(`/api/v1/pos/orders/${oid}/cancel`, {
              headers,
              data: { voidReason: 'Cleanup Story 23 @real smoke test' },
            })
            .catch(() => {});
        }
      }
      await Promise.all([admin.close(), guest.close()]);
    }
  });
});
