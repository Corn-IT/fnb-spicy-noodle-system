import type { PublicMenuResponse } from '@fnb/shared';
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

test.describe('@real Table Turnover Layer 1 & Layer 2 Full-Stack Smoke', () => {
  test.skip(
    process.env.E2E_REAL_ISOLATED !== '1',
    'Requires an isolated seeded database and E2E_REAL_ISOLATED=1',
  );

  test('verifies release-table, Guest B fresh scan + queue isolation, DETACHED 409 lock, approve promote, and cashflow detached warning against real DB', async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(120_000);
    const resolvedBaseUrl = baseURL ?? 'http://127.0.0.1:5174';
    const admin = await browser.newContext({ baseURL: resolvedBaseUrl });
    const guestA = await browser.newContext({ baseURL: resolvedBaseUrl });
    const guestB = await browser.newContext({ baseURL: resolvedBaseUrl });
    const createdOrderIds: number[] = [];

    try {
      const headers = await loginRealAdmin(admin, resolvedBaseUrl);

      const gridRes = await admin.request.get('/api/v1/pos/tables', { headers });
      expect(gridRes.ok()).toBeTruthy();
      const gridJson = (await gridRes.json()) as {
        tables: Array<{ id: number; status: string; qrToken?: string }>;
      };
      const availTables = gridJson.tables.filter((t) => t.status === 'AVAILABLE' && t.qrToken);
      test.skip(availTables.length < 2, 'Need at least 2 AVAILABLE tables for @real smoke');
      const tableA = availTables[0]!;
      const tableB = availTables[1]!;

      const prodRes = await admin.request.get('/api/v1/menu/products', { headers });
      expect(prodRes.ok()).toBeTruthy();
      const products = (await prodRes.json()) as Array<{
        id: number;
        isAvailable: boolean;
        modifierGroups: Array<{
          isRequired: boolean;
          id: number;
          modifiers: Array<{ id: number; isAvailable: boolean }>;
        }>;
      }>;
      const simpleProd = products.find(
        (p) => p.isAvailable && p.modifierGroups.every((g) => !g.isRequired),
      );
      expect(simpleProd).toBeTruthy();

      // 1. Layer 1: Guest A creates order on Table A -> Staff splits kitchen -> Staff releases table
      const guestACreateRes = await guestA.request.post('/api/v1/public/orders/qr', {
        data: {
          qrToken: tableA.qrToken,
          items: [{ productId: simpleProd!.id, quantity: 1, modifiers: [] }],
        },
      });
      expect(guestACreateRes.status()).toBe(201);
      const guestAOrder = (await guestACreateRes.json()) as {
        orderId: number;
        totalAmount: number;
        guestSessionToken: string;
      };
      createdOrderIds.push(guestAOrder.orderId);

      const approveARes = await admin.request.post(
        `/api/v1/pos/orders/${guestAOrder.orderId}/approve`,
        { headers, data: { approved: true } },
      );
      expect(approveARes.ok()).toBeTruthy();

      const splitARes = await admin.request.post(
        `/api/v1/pos/orders/${guestAOrder.orderId}/split-kitchen`,
        { headers, data: {} },
      );
      expect(splitARes.status()).toBe(200);

      const releaseARes = await admin.request.post(
        `/api/v1/pos/orders/${guestAOrder.orderId}/release-table`,
        { headers, data: { reason: 'Smoke E2E release table' } },
      );
      expect(releaseARes.status()).toBe(200);
      const releasePayload = (await releaseARes.json()) as {
        tableSeatState: string;
        tableBecameAvailable: boolean;
      };
      expect(releasePayload.tableSeatState).toBe('DETACHED');
      expect(releasePayload.tableBecameAvailable).toBe(true);

      // Verify cashflow preview surfaces counterSettlingSummary
      const previewRes = await admin.request.get('/api/v1/cashflow/preview', { headers });
      expect(previewRes.ok()).toBeTruthy();
      const previewJson = (await previewRes.json()) as {
        counterSettlingSummary?: { count: number; orders: Array<{ orderId: number }> };
      };
      expect(previewJson.counterSettlingSummary?.count).toBeGreaterThanOrEqual(1);
      expect(
        previewJson.counterSettlingSummary?.orders.some((o) => o.orderId === guestAOrder.orderId),
      ).toBe(true);

      // Guest A add-on write on DETACHED order is rejected 409 POS_ORDER_DETACHED_FOR_CHECKOUT
      const blockedAddOnRes = await guestA.request.post('/api/v1/public/orders/qr', {
        data: {
          qrToken: tableA.qrToken,
          activeOrderId: guestAOrder.orderId,
          guestSessionToken: guestAOrder.guestSessionToken,
          items: [{ productId: simpleProd!.id, quantity: 1, modifiers: [] }],
        },
      });
      expect(blockedAddOnRes.status()).toBe(409);
      const blockedErr = (await blockedAddOnRes.json()) as { code?: string };
      expect(blockedErr.code).toBe('POS_ORDER_DETACHED_FOR_CHECKOUT');

      // Guest B scans Table A freshly in real browser -> Table A is AVAILABLE, NO Guest A leak
      const guestBPage = await guestB.newPage();
      await guestBPage.setViewportSize({ width: 390, height: 844 });
      await guestBPage.goto(`/q/${tableA.qrToken}`, { waitUntil: 'domcontentloaded' });
      await guestBPage.getByTestId(`qr-product-card-${simpleProd!.id}`).waitFor({ state: 'visible' });
      await expect(guestBPage.getByTestId('qr-placed-orders-bar')).toHaveCount(0);

      // 2. Layer 2: Create POS order on Table B -> fresh guest scan hides activeOrder -> submits NEW_GUEST queued -> approve promotes & detaches first order
      const posBRes = await admin.request.post('/api/v1/pos/orders', {
        headers,
        data: {
          orderType: 'DINE_IN',
          tableId: tableB.id,
          items: [{ productId: simpleProd!.id, quantity: 1, modifiers: [] }],
        },
      });
      expect(posBRes.status()).toBe(201);
      const posBOrder = (await posBRes.json()) as { orderId: number };
      createdOrderIds.push(posBOrder.orderId);

      const pubMenuBRes = await guestB.request.get(
        `/api/v1/public/menu?token=${encodeURIComponent(tableB.qrToken!)}`,
      );
      expect(pubMenuBRes.ok()).toBeTruthy();
      const pubMenuB = (await pubMenuBRes.json()) as PublicMenuResponse;
      expect(pubMenuB.table.status).toBe('OCCUPIED');
      expect(pubMenuB.table.activeOrderId).toBeNull();
      expect(pubMenuB.activeOrder).toBeNull();
      expect(pubMenuB.table.isJoinCurrentAvailable).toBe(true);

      const queuedCreateRes = await guestB.request.post('/api/v1/public/orders/qr', {
        data: {
          qrToken: tableB.qrToken,
          guestIntent: 'NEW_GUEST',
          items: [{ productId: simpleProd!.id, quantity: 1, modifiers: [] }],
        },
      });
      expect(queuedCreateRes.status()).toBe(201);
      const queuedOrder = (await queuedCreateRes.json()) as { orderId: number };
      createdOrderIds.push(queuedOrder.orderId);

      // Approve WITHOUT releaseCurrentTableOrder rejects 409 POS_TABLE_OCCUPIED_REQUIRES_RELEASE
      const unconfirmedApprove = await admin.request.post(
        `/api/v1/pos/orders/${queuedOrder.orderId}/approve`,
        { headers, data: { approved: true } },
      );
      expect(unconfirmedApprove.status()).toBe(409);

      // Approve WITH releaseCurrentTableOrder=true atomically detaches first order & seats queued order
      const confirmedApprove = await admin.request.post(
        `/api/v1/pos/orders/${queuedOrder.orderId}/approve`,
        { headers, data: { approved: true, releaseCurrentTableOrder: true } },
      );
      expect(confirmedApprove.ok()).toBeTruthy();
    } finally {
      const headers = await loginRealAdmin(admin, resolvedBaseUrl).catch(() => null);
      if (headers) {
        for (const oid of createdOrderIds) {
          await admin.request
            .post(`/api/v1/pos/orders/${oid}/cancel`, {
              headers,
              data: { voidReason: 'Cleanup table turnover @real smoke test' },
            })
            .catch(() => {});
        }
      }
      await Promise.all([admin.close(), guestA.close(), guestB.close()]);
    }
  });
});
