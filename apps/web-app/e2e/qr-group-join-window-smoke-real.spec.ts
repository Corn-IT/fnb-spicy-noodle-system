import crypto from 'node:crypto';
import { ErrorCodes, type PublicMenuResponse, type QrOrderResponse } from '@fnb/shared';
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

test.describe('@real Story 24 — QR Group-Join Time Window, Idempotency & Race Smoke', () => {
  test.skip(
    process.env.E2E_REAL_ISOLATED !== '1',
    'Requires an isolated seeded database and E2E_REAL_ISOLATED=1',
  );

  test('verifies idempotent replay, 409 submission conflict, 3-device concurrent auto-join, and SQL-backdated window expiry', async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(120_000);
    const resolvedBaseUrl = baseURL ?? 'http://127.0.0.1:5174';
    const admin = await browser.newContext({ baseURL: resolvedBaseUrl });
    const guestA = await browser.newContext({ baseURL: resolvedBaseUrl });
    const guestB = await browser.newContext({ baseURL: resolvedBaseUrl });
    const guestC = await browser.newContext({ baseURL: resolvedBaseUrl });
    const createdOrderIds: number[] = [];
    let origSettings: Record<string, unknown> | null = null;
    let headers: Record<string, string> = {};

    try {
      headers = await loginRealAdmin(admin, resolvedBaseUrl);

      const settingsRes = await admin.request.get('/api/v1/settings', { headers });
      expect(settingsRes.ok()).toBeTruthy();
      origSettings = (await settingsRes.json()) as Record<string, unknown>;
      await admin.request.put('/api/v1/settings', {
        headers,
        data: {
          ...origSettings,
          qr: { ...(origSettings.qr as Record<string, unknown>), groupJoinWindowMinutes: 15 },
        },
      });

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
        isAvailable: boolean;
        isHidden?: boolean;
        modifierGroups: Array<{ isRequired: boolean }>;
      }>;
      const simpleProds = products.filter(
        (p) => p.isAvailable && !p.isHidden && p.modifierGroups.every((g) => !g.isRequired),
      );
      expect(simpleProds.length).toBeGreaterThanOrEqual(2);
      const prod1 = simpleProds[0]!;
      const prod2 = simpleProds[1]!;

      // 1. Guest A creates PENDING order on Table A with clientSubmissionId
      const subIdA = crypto.randomUUID();
      const createRes = await guestA.request.post('/api/v1/public/orders/qr', {
        data: {
          qrToken: tableA.qrToken,
          clientSubmissionId: subIdA,
          items: [{ productId: prod1.id, quantity: 1, modifiers: [] }],
        },
      });
      expect(createRes.status()).toBe(201);
      const orderA = (await createRes.json()) as QrOrderResponse;
      createdOrderIds.push(orderA.orderId);

      // 2. Idempotent replay with same clientSubmissionId + payload -> identical order, idempotentReplay=true
      const replayRes = await guestA.request.post('/api/v1/public/orders/qr', {
        data: {
          qrToken: tableA.qrToken,
          clientSubmissionId: subIdA,
          items: [{ productId: prod1.id, quantity: 1, modifiers: [] }],
        },
      });
      expect(replayRes.ok()).toBeTruthy();
      const replayJson = (await replayRes.json()) as QrOrderResponse;
      expect(replayJson.orderId).toBe(orderA.orderId);
      expect(replayJson.idempotentReplay).toBe(true);

      // 3. Mismatched cart with same clientSubmissionId -> 409 QR_SUBMISSION_CONFLICT
      const conflictRes = await guestA.request.post('/api/v1/public/orders/qr', {
        data: {
          qrToken: tableA.qrToken,
          clientSubmissionId: subIdA,
          items: [{ productId: prod2.id, quantity: 2, modifiers: [] }],
        },
      });
      expect(conflictRes.status()).toBe(409);
      expect(((await conflictRes.json()) as { code?: string }).code).toBe(
        ErrorCodes.QR_SUBMISSION_CONFLICT,
      );

      // 4. Guest B menu check sees groupJoinWindowEndsAt & privacy-safe activeOrderHint
      const menuBRes = await guestB.request.get(
        `/api/v1/public/menu?token=${encodeURIComponent(tableA.qrToken!)}`,
      );
      expect(menuBRes.ok()).toBeTruthy();
      const menuB = (await menuBRes.json()) as PublicMenuResponse;
      expect(menuB.table.groupJoinWindowEndsAt).toBeTruthy();
      expect(menuB.table.activeOrderHint?.itemCount).toBe(1);
      expect(menuB.activeOrder).toBeNull();

      // 5. Guest B submits without guestIntent -> auto-joins orderA (batchNo=2, autoJoined=true)
      const joinBRes = await guestB.request.post('/api/v1/public/orders/qr', {
        data: {
          qrToken: tableA.qrToken,
          clientSubmissionId: crypto.randomUUID(),
          items: [{ productId: prod2.id, quantity: 1, modifiers: [] }],
        },
      });
      expect(joinBRes.status()).toBe(201);
      const joinB = (await joinBRes.json()) as QrOrderResponse;
      expect(joinB.orderId).toBe(orderA.orderId);
      expect(joinB.autoJoined).toBe(true);
      expect(joinB.batchNo).toBe(2);

      // 6. Backdate created_at by 20 mins -> outside window -> 409 unless guestIntent='NEW_GUEST'
      runIsolatedLabSql(
        `UPDATE orders SET created_at = NOW() - INTERVAL '20 minutes' WHERE id = ${orderA.orderId};`,
      );
      const menuCRes = await guestC.request.get(
        `/api/v1/public/menu?token=${encodeURIComponent(tableA.qrToken!)}`,
      );
      const menuC = (await menuCRes.json()) as PublicMenuResponse;
      expect(menuC.table.groupJoinWindowEndsAt).toBeNull();
      expect(menuC.table.isJoinCurrentAvailable).toBe(true);

      const expiredAutoRes = await guestC.request.post('/api/v1/public/orders/qr', {
        data: {
          qrToken: tableA.qrToken,
          clientSubmissionId: crypto.randomUUID(),
          items: [{ productId: prod1.id, quantity: 1, modifiers: [] }],
        },
      });
      expect(expiredAutoRes.status()).toBe(409);
      expect(((await expiredAutoRes.json()) as { code?: string }).code).toBe(
        ErrorCodes.QR_TABLE_OCCUPIED_MODE_REQUIRED,
      );

      // 7. 3-device concurrent race on Table B (Guest A creates first, then 3 guests race simultaneously)
      const raceSeedRes = await guestA.request.post('/api/v1/public/orders/qr', {
        data: {
          qrToken: tableB.qrToken,
          clientSubmissionId: crypto.randomUUID(),
          items: [{ productId: prod1.id, quantity: 1, modifiers: [] }],
        },
      });
      expect(raceSeedRes.status()).toBe(201);
      const raceOrder = (await raceSeedRes.json()) as QrOrderResponse;
      createdOrderIds.push(raceOrder.orderId);

      const raceResponses = await Promise.all([
        guestB.request.post('/api/v1/public/orders/qr', {
          data: {
            qrToken: tableB.qrToken,
            clientSubmissionId: crypto.randomUUID(),
            items: [{ productId: prod1.id, quantity: 1, modifiers: [] }],
          },
        }),
        guestC.request.post('/api/v1/public/orders/qr', {
          data: {
            qrToken: tableB.qrToken,
            clientSubmissionId: crypto.randomUUID(),
            items: [{ productId: prod2.id, quantity: 1, modifiers: [] }],
          },
        }),
        guestA.request.post('/api/v1/public/orders/qr', {
          data: {
            qrToken: tableB.qrToken,
            clientSubmissionId: crypto.randomUUID(),
            items: [{ productId: prod1.id, quantity: 1, modifiers: [] }],
          },
        }),
      ]);
      for (const r of raceResponses) {
        expect(r.status()).toBe(201);
        const body = (await r.json()) as QrOrderResponse;
        expect(body.orderId).toBe(raceOrder.orderId);
        expect(body.autoJoined).toBe(true);
      }

      const queuedCountRaw = runIsolatedLabSql(
        `SELECT COUNT(*) FROM orders WHERE table_id IN (${tableA.id}, ${tableB.id}) AND table_seat_state = 'QUEUED';`,
      ).trim();
      expect(Number(queuedCountRaw)).toBe(0);
    } finally {
      for (const orderId of createdOrderIds) {
        await admin.request
          .post(`/api/v1/pos/orders/${orderId}/cancel`, {
            headers,
            data: { voidReason: 'Cleanup QR group-join @real smoke test' },
          })
          .catch(() => undefined);
      }
      if (origSettings) {
        await admin.request
          .put('/api/v1/settings', { headers, data: origSettings })
          .catch(() => undefined);
      }
      await Promise.all([admin.close(), guestA.close(), guestB.close(), guestC.close()]);
    }
  });
});
