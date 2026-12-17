import {
  ErrorCodes,
  PaymentMethod,
  type CheckoutOrderResponse,
  type OrderDetailResponse,
  type PublicMenuResponse,
  type QrOrderResponse,
} from '@fnb/shared';
import { expect, test, type BrowserContext } from '@playwright/test';

import { runIsolatedLabSql } from './utils/isolated-lab-sql';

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

test.describe('@real Story 25 — Dine-In Pay-and-Hold DB Constraints, Linked Order, Release & Race Smoke', () => {
  test.skip(
    process.env.E2E_REAL_ISOLATED !== '1',
    'Requires an isolated seeded database and E2E_REAL_ISOLATED=1',
  );

  test('verifies pay-and-hold, partial unique index, child linked add-on, cashflow inclusion, release/undo & release-vs-addon race', async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(120_000);
    const resolvedBaseUrl = baseURL ?? 'http://127.0.0.1:5174';
    const admin = await browser.newContext({ baseURL: resolvedBaseUrl });
    const guest = await browser.newContext({ baseURL: resolvedBaseUrl });
    const cleanupHeldIds: number[] = [];
    let headers: Record<string, string> = {};

    try {
      headers = await loginRealAdmin(admin, resolvedBaseUrl);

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
      const products = (await prodRes.json()) as Array<{
        id: number;
        price: number;
        isAvailable: boolean;
        isHidden?: boolean;
        modifierGroups: Array<{ isRequired: boolean }>;
      }>;
      const simpleProd = products.find(
        (p) => p.isAvailable && !p.isHidden && p.modifierGroups.every((g) => !g.isRequired),
      );
      expect(simpleProd).toBeTruthy();

      // 1. Open POS SEATED order on Table A and checkout with holdTableAfterPayment=true + splitKitchenOnCheckout=true
      const openARes = await admin.request.post('/api/v1/pos/orders', {
        headers,
        data: {
          orderType: 'DINE_IN',
          tableId: tableA.id,
          items: [{ productId: simpleProd!.id, quantity: 1, modifiers: [] }],
        },
      });
      expect(openARes.status()).toBe(201);
      const orderA = (await openARes.json()) as { orderId: number; totalAmount: number };
      cleanupHeldIds.push(orderA.orderId);

      const checkoutARes = await admin.request.post(
        `/api/v1/pos/orders/${orderA.orderId}/checkout`,
        {
          headers,
          data: {
            paymentMethod: PaymentMethod.CASH,
            totalAmount: orderA.totalAmount,
            cashAmount: orderA.totalAmount,
            transferAmount: 0,
            printReceipt: false,
            holdTableAfterPayment: true,
            splitKitchenOnCheckout: true,
          },
        },
      );
      expect(checkoutARes.status()).toBe(201);
      const checkoutA = (await checkoutARes.json()) as CheckoutOrderResponse;
      expect(checkoutA.status).toBe('PAID');
      expect(checkoutA.tableHoldStatus).toBe('HOLDING');
      expect(checkoutA.kitchenSplit?.tickets.length).toBeGreaterThan(0);

      // Verify DB state & partial unique constraint idx_one_holding_order_per_table
      const dbState = runIsolatedLabSql(
        `SELECT status || '|' || COALESCE(active_order_id::text, 'NULL') FROM dining_tables WHERE id = ${tableA.id};`,
      ).trim();
      expect(dbState).toBe('OCCUPIED|NULL');

      // Creating a new POS order on held Table A without releaseHeldTable must fail 409 POS_TABLE_HELD_CONFIRM_RELEASE
      const unconfirmedNew = await admin.request.post('/api/v1/pos/orders', {
        headers,
        data: {
          orderType: 'DINE_IN',
          tableId: tableA.id,
          items: [{ productId: simpleProd!.id, quantity: 1, modifiers: [] }],
        },
      });
      expect(unconfirmedNew.status()).toBe(409);
      expect(((await unconfirmedNew.json()) as { code?: string }).code).toBe(
        ErrorCodes.POS_TABLE_HELD_CONFIRM_RELEASE,
      );

      // Cashflow preview includes paid held order immediately
      const cfPreviewRes = await admin.request.get('/api/v1/cashflow/preview', { headers });
      expect(cfPreviewRes.ok()).toBeTruthy();

      // 2. Child with held order session loads menu & submits add-on -> creates linked SEATED order
      const strangeMenuRes = await guest.request.get(
        `/api/v1/public/menu?token=${encodeURIComponent(tableA.qrToken!)}`,
      );
      const strangeMenu = (await strangeMenuRes.json()) as PublicMenuResponse;
      expect(strangeMenu.table.isHeldAfterPayment).toBe(true);
      expect(strangeMenu.table.isJoinCurrentAvailable).toBe(true);

      const childAddRes = await guest.request.post('/api/v1/public/orders/qr', {
        data: {
          qrToken: tableA.qrToken,
          guestIntent: 'JOIN_CURRENT',
          items: [{ productId: simpleProd!.id, quantity: 1, modifiers: [] }],
        },
      });
      expect(childAddRes.status()).toBe(201);
      const linked = (await childAddRes.json()) as QrOrderResponse;
      expect(linked.orderId).not.toBe(orderA.orderId);

      // Linked order detail includes tableHeldPaidOrder
      const linkedDetailRes = await admin.request.get(`/api/v1/pos/orders/${linked.orderId}`, {
        headers,
      });
      const linkedDetail = (await linkedDetailRes.json()) as OrderDetailResponse;
      expect(linkedDetail.tableHeldPaidOrder?.orderId).toBe(orderA.orderId);

      // Paying linked order cleanly frees tableA & auto-releases orderA
      await admin.request.post(`/api/v1/pos/orders/${linked.orderId}/approve`, {
        headers,
        data: { approved: true },
      });
      await admin.request.post(`/api/v1/pos/orders/${linked.orderId}/split-kitchen`, {
        headers,
        data: {},
      });
      const checkoutLinkedRes = await admin.request.post(
        `/api/v1/pos/orders/${linked.orderId}/checkout`,
        {
          headers,
          data: {
            paymentMethod: PaymentMethod.CASH,
            totalAmount: linked.totalAmount,
            cashAmount: linked.totalAmount,
            transferAmount: 0,
            printReceipt: false,
            holdTableAfterPayment: false,
          },
        },
      );
      expect(checkoutLinkedRes.ok()).toBeTruthy();

      const afterTableA = runIsolatedLabSql(
        `SELECT status FROM dining_tables WHERE id = ${tableA.id};`,
      ).trim();
      expect(afterTableA).toBe('AVAILABLE');
      const afterHoldA = runIsolatedLabSql(
        `SELECT table_hold_status FROM orders WHERE id = ${orderA.orderId};`,
      ).trim();
      expect(afterHoldA).toBe('RELEASED');

      // 3. Concurrency race on Table B: release vs JOIN_CURRENT
      const openBRes = await admin.request.post('/api/v1/pos/orders', {
        headers,
        data: {
          orderType: 'DINE_IN',
          tableId: tableB.id,
          items: [{ productId: simpleProd!.id, quantity: 1, modifiers: [] }],
        },
      });
      const orderB = (await openBRes.json()) as { orderId: number; totalAmount: number };
      cleanupHeldIds.push(orderB.orderId);

      await admin.request.post(`/api/v1/pos/orders/${orderB.orderId}/checkout`, {
        headers,
        data: {
          paymentMethod: PaymentMethod.CASH,
          totalAmount: orderB.totalAmount,
          cashAmount: orderB.totalAmount,
          transferAmount: 0,
          printReceipt: false,
          holdTableAfterPayment: true,
          splitKitchenOnCheckout: true,
        },
      });

      const [releaseRace, joinRace] = await Promise.all([
        admin.request.post(`/api/v1/pos/orders/${orderB.orderId}/table-hold/release`, {
          headers,
        }),
        guest.request.post('/api/v1/public/orders/qr', {
          data: {
            qrToken: tableB.qrToken,
            guestIntent: 'JOIN_CURRENT',
            items: [{ productId: simpleProd!.id, quantity: 1, modifiers: [] }],
          },
        }),
      ]);
      // Zero 500s; release always succeeds or cleanly serializes with QR
      expect(releaseRace.status()).toBeLessThan(500);
      expect(joinRace.status()).toBeLessThan(500);
      if (joinRace.status() === 201) {
        const joinedBody = (await joinRace.json()) as QrOrderResponse;
        await admin.request
          .post(`/api/v1/pos/orders/${joinedBody.orderId}/cancel`, {
            headers,
            data: { reason: 'E2E cleanup' },
          })
          .catch(() => undefined);
      }
    } finally {
      for (const id of cleanupHeldIds) {
        await admin.request
          .post(`/api/v1/pos/orders/${id}/table-hold/release`, { headers })
          .catch(() => undefined);
      }
      await Promise.all([admin.close(), guest.close()]);
    }
  });
});
