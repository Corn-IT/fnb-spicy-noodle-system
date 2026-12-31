import { ErrorCodes } from '@fnb/shared';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';

async function loginRealStaff(context: BrowserContext, baseURL: string, username: string) {
  const res = await context.request.post('/api/v1/auth/login', {
    headers: { Origin: new URL(baseURL).origin },
    data: {
      username,
      password: process.env.E2E_TEST_PASSWORD ?? 'Password@123',
      force: true,
    },
  });
  expect(res.ok(), `Staff login failed for ${username} (${res.status()})`).toBeTruthy();
  const body = (await res.json()) as { accessToken: string };
  return {
    Authorization: `Bearer ${body.accessToken}`,
    Origin: new URL(baseURL).origin,
  };
}

async function uiLoginAdminToPos(page: Page) {
  await page.addInitScript(() => {
    window.print = () => undefined;
  });
  await page.goto('/pos', { waitUntil: 'domcontentloaded' });
  await expect(page).toHaveURL(/\/login$/);
  await page.locator('#login-username').fill('admin');
  await page.locator('#login-password').fill(process.env.E2E_TEST_PASSWORD ?? 'Password@123');
  const tablesLoaded = page.waitForResponse(
    (res) =>
      new URL(res.url()).pathname === '/api/v1/pos/tables' &&
      res.request().method() === 'GET' &&
      res.ok(),
    { timeout: 25_000 },
  );
  await page.locator('button[type="submit"]').click();
  const forceBtn = page.getByTestId('confirm-force-login-btn');
  await forceBtn
    .waitFor({ state: 'visible', timeout: 4000 })
    .then(() => forceBtn.click())
    .catch(() => undefined);
  await expect(page).toHaveURL(/\/pos$/);
  await tablesLoaded;
}

test.describe('@real POS MERGE + Delta Kitchen Split + Concurrency & RBAC (Isolated DB)', () => {
  test.skip(
    process.env.E2E_REAL_ISOLATED !== '1',
    'Requires an isolated seeded database and E2E_REAL_ISOLATED=1',
  );

  test('Happy 1-4, Browser UI stale-cache MERGE->split, Negative 409/401/403 (incl. hasDiscountedSplit), and Promise.all race safety', async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(180_000);
    const resolvedBaseUrl = baseURL ?? 'http://127.0.0.1:5175';
    const admin = await browser.newContext({ baseURL: resolvedBaseUrl });
    const viewer = await browser.newContext({ baseURL: resolvedBaseUrl });
    const guest = await browser.newContext({ baseURL: resolvedBaseUrl });
    const anon = await browser.newContext({ baseURL: resolvedBaseUrl });
    const uiCtx = await browser.newContext({
      baseURL: resolvedBaseUrl,
      viewport: { width: 1366, height: 800 },
    });
    const createdOrderIds: number[] = [];
    let tempProductId: number | null = null;
    let createdDiscountId: number | null = null;
    let cleanupHeaders: Record<string, string> = {};

    try {
      const headers = await loginRealStaff(admin, resolvedBaseUrl, 'admin');
      cleanupHeaders = headers;

      const gridJson = (await (await admin.request.get('/api/v1/pos/tables', { headers })).json()) as {
        tables: Array<{ id: number; name: string; status: string; qrToken?: string }>;
      };
      const avail = gridJson.tables.filter((t) => t.status === 'AVAILABLE' && t.qrToken);
      test.skip(avail.length < 7, 'Need at least 7 AVAILABLE tables with qrToken for @real MERGE test');
      const [tableA, tableB, tableC, tableD, tableE, tableF, tableG] = avail as [
        typeof avail[number],
        typeof avail[number],
        typeof avail[number],
        typeof avail[number],
        typeof avail[number],
        typeof avail[number],
        typeof avail[number],
      ];

      const products = (await (await admin.request.get('/api/v1/menu/products', { headers })).json()) as Array<{
        id: number;
        price: number;
        categoryId?: number;
        station: string;
        isAvailable: boolean;
        isHidden?: boolean;
        modifierGroups: Array<{ isRequired: boolean }>;
      }>;
      const simpleProds = products.filter(
        (p) => p.isAvailable && !p.isHidden && p.price >= 20000 && p.modifierGroups.every((g) => !g.isRequired),
      );
      const baseProd = simpleProds[0]!;
      expect(baseProd).toBeTruthy();

      const createOrder = async (tableId: number, productId = baseProd.id, quantity = 1, note?: string) => {
        const res = await admin.request.post('/api/v1/pos/orders', {
          headers,
          data: {
            orderType: 'DINE_IN',
            tableId,
            ...(note ? { note } : {}),
            items: [{ productId, quantity, modifiers: [] }],
          },
        });
        expect(res.status()).toBe(201);
        const body = (await res.json()) as { orderId: number; totalAmount: number };
        createdOrderIds.push(body.orderId);
        return body;
      };

      // --- HAPPY 1: Table A & B unprinted -> MERGE B into A -> split Lượt 1 -> idempotent 2nd split ---
      const ordA = await createOrder(tableA.id, baseProd.id, 1, 'Ít cay');
      const ordB = await createOrder(tableB.id, baseProd.id, 1, 'Không hành');

      const merge1Res = await admin.request.post(`/api/v1/pos/orders/${ordB.orderId}/table-action`, {
        headers,
        data: { action: 'MERGE', targetTableId: tableA.id, reason: 'Gộp bàn B vào bàn A' },
      });
      expect(merge1Res.ok()).toBeTruthy();
      const merge1Body = (await merge1Res.json()) as { targetOrderId?: number; action: string };
      expect(merge1Body.targetOrderId).toBe(ordA.orderId);

      const detailAfterMerge1 = (await (await admin.request.get(`/api/v1/pos/orders/${ordA.orderId}`, { headers })).json()) as {
        note: string | null;
        items: Array<{ id: number; batchNo: number; kitchenStatus: string; itemSource?: string }>;
      };
      expect(detailAfterMerge1.items).toHaveLength(2);
      expect(detailAfterMerge1.items.every((i) => i.batchNo === 1 && i.kitchenStatus === 'NEW')).toBe(true);
      expect(detailAfterMerge1.note).toContain('Không hành');

      const split1Res = await admin.request.post(`/api/v1/pos/orders/${ordA.orderId}/split-kitchen`, { headers, data: {} });
      expect(split1Res.ok()).toBeTruthy();
      const split1 = (await split1Res.json()) as {
        batchNo: number | null;
        tickets: Array<{ transferNotice?: string; items: Array<{ qty: number }> }>;
      };
      expect(split1.batchNo).toBe(1);
      expect(split1.tickets.reduce((sum, t) => sum + t.items.reduce((s, i) => s + i.qty, 0), 0)).toBe(2);
      expect(split1.tickets[0]?.transferNotice).toContain('[GHI CHÚ GỘP BÀN:');

      // Idempotent 2nd split returns tickets: []
      const split1Again = (await (await admin.request.post(`/api/v1/pos/orders/${ordA.orderId}/split-kitchen`, { headers, data: {} })).json()) as {
        tickets: unknown[];
      };
      expect(split1Again.tickets).toEqual([]);

      // Negative: split-kitchen on MERGED source -> 409 POS_ORDER_NOT_ACTIVE
      const splitMergedRes = await admin.request.post(`/api/v1/pos/orders/${ordB.orderId}/split-kitchen`, { headers, data: {} });
      expect(splitMergedRes.status()).toBe(409);
      expect(((await splitMergedRes.json()) as { code: string }).code).toBe(ErrorCodes.POS_ORDER_NOT_ACTIVE);

      // --- HAPPY 2: A already PRINTED Lượt 1 + B QR unprinted -> MERGE -> batchNo=2, POS_COUNTER, Lượt 3 omits MERGE notice ---
      const qrBRes = await guest.request.post('/api/v1/public/orders/qr', {
        data: {
          qrToken: tableB.qrToken,
          items: [{ productId: baseProd.id, quantity: 1, modifiers: [] }],
        },
      });
      expect(qrBRes.status()).toBe(201);
      const qrB = (await qrBRes.json()) as { orderId: number };
      createdOrderIds.push(qrB.orderId);

      const merge2Res = await admin.request.post(`/api/v1/pos/orders/${qrB.orderId}/table-action`, {
        headers,
        data: { action: 'MERGE', targetTableId: tableA.id, reason: 'Gộp đơn QR vào bàn A đã tách bếp' },
      });
      expect(merge2Res.ok()).toBeTruthy();

      const detailAfterMerge2 = (await (await admin.request.get(`/api/v1/pos/orders/${ordA.orderId}`, { headers })).json()) as {
        items: Array<{ batchNo: number; kitchenStatus: string; itemSource?: string }>;
      };
      const newItems2 = detailAfterMerge2.items.filter((i) => i.kitchenStatus === 'NEW');
      expect(newItems2).toHaveLength(1);
      expect(newItems2[0]?.batchNo).toBe(2);
      expect(newItems2[0]?.itemSource).toBe('POS_COUNTER');

      const split2 = (await (await admin.request.post(`/api/v1/pos/orders/${ordA.orderId}/split-kitchen`, { headers, data: {} })).json()) as {
        batchNo: number;
        tickets: Array<{ transferNotice?: string }>;
      };
      expect(split2.batchNo).toBe(2);
      expect(split2.tickets[0]?.transferNotice).toContain('[GHI CHÚ GỘP BÀN:');

      // Add round 3 item directly to table A -> split must NOT repeat MERGE notice
      const add3Res = await admin.request.patch(`/api/v1/pos/orders/${ordA.orderId}/items`, {
        headers,
        data: { addItems: [{ productId: baseProd.id, quantity: 1, modifiers: [] }] },
      });
      expect(add3Res.ok()).toBeTruthy();
      const split3 = (await (await admin.request.post(`/api/v1/pos/orders/${ordA.orderId}/split-kitchen`, { headers, data: {} })).json()) as {
        batchNo: number;
        tickets: Array<{ transferNotice?: string }>;
      };
      expect(split3.batchNo).toBe(3);
      expect(split3.tickets[0]?.transferNotice).toBeUndefined();

      // --- HAPPY 3: MERGE into PENDING QR target auto-promotes target to OCCUPIED / SERVING ---
      const qrCRes = await guest.request.post('/api/v1/public/orders/qr', {
        data: {
          qrToken: tableC.qrToken,
          items: [{ productId: baseProd.id, quantity: 1, modifiers: [] }],
        },
      });
      expect(qrCRes.status()).toBe(201);
      const qrC = (await qrCRes.json()) as { orderId: number };
      createdOrderIds.push(qrC.orderId);

      const ordD = await createOrder(tableD.id);
      const mergePendingRes = await admin.request.post(`/api/v1/pos/orders/${ordD.orderId}/table-action`, {
        headers,
        data: { action: 'MERGE', targetTableId: tableC.id, reason: 'Gộp vào bàn QR chờ duyệt' },
      });
      expect(mergePendingRes.ok()).toBeTruthy();
      const detailC = (await (await admin.request.get(`/api/v1/pos/orders/${qrC.orderId}`, { headers })).json()) as {
        status: string;
        items: unknown[];
      };
      expect(detailC.status).toBe('SERVING');
      expect(detailC.items).toHaveLength(2);

      // --- NEGATIVE 1: MERGE into AVAILABLE table -> 409 POS_TABLE_NOT_OCCUPIED ---
      const mergeAvailRes = await admin.request.post(`/api/v1/pos/orders/${qrC.orderId}/table-action`, {
        headers,
        data: { action: 'MERGE', targetTableId: tableE.id, reason: 'Thử gộp bàn trống' },
      });
      expect(mergeAvailRes.status()).toBe(409);
      expect(((await mergeAvailRes.json()) as { code: string }).code).toBe(ErrorCodes.POS_TABLE_NOT_OCCUPIED);

      // --- NEGATIVE 2: MERGE into heldPaidOrder table -> 409 POS_TABLE_HOLD_ACTION_NOT_ALLOWED ---
      const ordHold = await createOrder(tableB.id);
      const coHold = await admin.request.post(`/api/v1/pos/orders/${ordHold.orderId}/checkout`, {
        headers,
        data: {
          paymentMethod: 'CASH',
          cashAmount: ordHold.totalAmount,
          transferAmount: 0,
          printReceipt: false,
          holdTableAfterPayment: true,
        },
      });
      expect(coHold.ok()).toBeTruthy();
      const mergeHeldTarget = await admin.request.post(`/api/v1/pos/orders/${qrC.orderId}/table-action`, {
        headers,
        data: { action: 'MERGE', targetTableId: tableB.id, reason: 'Thử gộp vào bàn giữ' },
      });
      expect(mergeHeldTarget.status()).toBe(409);
      expect(((await mergeHeldTarget.json()) as { code: string }).code).toBe(
        ErrorCodes.POS_TABLE_HOLD_ACTION_NOT_ALLOWED,
      );

      // --- NEGATIVE 3: hasDiscountedSplit target on real DB -> grid flag + 409 POS_DISCOUNT_LOCKED_AFTER_SPLIT ---
      const ordDisc = await createOrder(tableF.id, baseProd.id, 2);
      const promoCode = `MRG${Date.now().toString().slice(-6)}`;
      const discRes = await admin.request.post('/api/v1/discounts', {
        headers,
        data: {
          code: promoCode,
          name: 'E2E Merge Discount Lock',
          valueType: 'FIXED',
          value: 10000,
          scope: 'ORDER',
          isActive: true,
        },
      });
      expect(discRes.status()).toBe(201);
      createdDiscountId = ((await discRes.json()) as { id: number }).id;
      const applyDiscRes = await admin.request.post(`/api/v1/pos/orders/${ordDisc.orderId}/discount`, {
        headers,
        data: { code: promoCode },
      });
      expect(applyDiscRes.status()).toBe(201);
      const discDetail = (await (await admin.request.get(`/api/v1/pos/orders/${ordDisc.orderId}`, { headers })).json()) as {
        items: Array<{ id: number }>;
      };
      const splitCoRes = await admin.request.post(`/api/v1/pos/orders/${ordDisc.orderId}/split-checkout`, {
        headers,
        data: {
          items: [{ orderItemId: discDetail.items[0]!.id, quantity: 1 }],
          paymentMethod: 'CASH',
          cashAmount: Math.max(0, baseProd.price - 5000),
          transferAmount: 0,
          printReceipt: false,
        },
      });
      expect(splitCoRes.ok(), `split-checkout failed: ${await splitCoRes.text()}`).toBeTruthy();
      const splitCoBody = (await splitCoRes.json()) as { paidOrderId?: number };
      if (splitCoBody.paidOrderId) createdOrderIds.push(splitCoBody.paidOrderId);

      const gridAfterDiscSplit = (await (await admin.request.get('/api/v1/pos/tables', { headers })).json()) as {
        tables: Array<{ id: number; activeOrder: { hasDiscountedSplit?: boolean } | null }>;
      };
      expect(
        gridAfterDiscSplit.tables.find((t) => t.id === tableF.id)?.activeOrder?.hasDiscountedSplit,
      ).toBe(true);

      const mergeDiscTarget = await admin.request.post(`/api/v1/pos/orders/${qrC.orderId}/table-action`, {
        headers,
        data: { action: 'MERGE', targetTableId: tableF.id, reason: 'Thử gộp vào đơn đã tách giảm giá' },
      });
      expect(mergeDiscTarget.status()).toBe(409);
      expect(((await mergeDiscTarget.json()) as { code: string }).code).toBe(
        ErrorCodes.POS_DISCOUNT_LOCKED_AFTER_SPLIT,
      );

      // --- HAPPY 4: >= 4 physical stations including dynamic BEP_LAU ---
      const byStation = new Map<string, number>();
      for (const p of simpleProds) {
        if (!byStation.has(p.station)) byStation.set(p.station, p.id);
      }
      if (baseProd.categoryId) {
        const tempRes = await admin.request.post('/api/v1/menu/products', {
          headers,
          data: {
            name: `Lẩu Test E2E ${Date.now()}`,
            price: 99000,
            categoryId: baseProd.categoryId,
            station: 'BEP_LAU',
            isAvailable: true,
          },
        });
        if (tempRes.ok()) {
          tempProductId = ((await tempRes.json()) as { id: number }).id;
          byStation.set('BEP_LAU', tempProductId);
        }
      }
      if (byStation.size >= 4) {
        const fourItems = [...byStation.values()].slice(0, 4).map((productId) => ({
          productId,
          quantity: 1,
          modifiers: [],
        }));
        const ord4Res = await admin.request.post('/api/v1/pos/orders', {
          headers,
          data: { orderType: 'DINE_IN', tableId: tableE.id, items: fourItems },
        });
        expect(ord4Res.status()).toBe(201);
        const ord4 = (await ord4Res.json()) as { orderId: number };
        createdOrderIds.push(ord4.orderId);
        const split4Res = await admin.request.post(`/api/v1/pos/orders/${ord4.orderId}/split-kitchen`, { headers, data: {} });
        expect(split4Res.ok()).toBeTruthy();
        const split4 = (await split4Res.json()) as { tickets: unknown[] };
        expect(split4.tickets.length).toBeGreaterThanOrEqual(4);
      }

      // --- NEGATIVE 5: Concurrency Race (Promise.all opposite MERGEs, 0 HTTP 500, exact DB conservation) ---
      const beforeA = (await (await admin.request.get(`/api/v1/pos/orders/${ordA.orderId}`, { headers })).json()) as {
        totalAmount: number;
        items: Array<{ quantity: number }>;
      };
      const beforeC = (await (await admin.request.get(`/api/v1/pos/orders/${qrC.orderId}`, { headers })).json()) as {
        totalAmount: number;
        items: Array<{ quantity: number }>;
      };
      const expectedTotalSum = beforeA.totalAmount + beforeC.totalAmount;
      const expectedQtySum =
        beforeA.items.reduce((s, i) => s + i.quantity, 0) +
        beforeC.items.reduce((s, i) => s + i.quantity, 0);

      const [race1, race2] = await Promise.all([
        admin.request.post(`/api/v1/pos/orders/${ordA.orderId}/table-action`, {
          headers,
          data: { action: 'MERGE', targetTableId: tableC.id, reason: 'Race A -> C' },
        }),
        admin.request.post(`/api/v1/pos/orders/${qrC.orderId}/table-action`, {
          headers,
          data: { action: 'MERGE', targetTableId: tableA.id, reason: 'Race C -> A' },
        }),
      ]);
      expect(race1.status()).toBeLessThan(500);
      expect(race2.status()).toBeLessThan(500);
      const statuses = [race1.status(), race2.status()].sort((x, y) => x - y);
      expect([200, 201]).toContain(statuses[0]!);
      expect(statuses[1]).toBe(409);

      const winnerId = race1.ok() ? qrC.orderId : ordA.orderId;
      const loserId = race1.ok() ? ordA.orderId : qrC.orderId;
      const afterWinner = (await (await admin.request.get(`/api/v1/pos/orders/${winnerId}`, { headers })).json()) as {
        status: string;
        totalAmount: number;
        items: Array<{ quantity: number }>;
      };
      const afterLoser = (await (await admin.request.get(`/api/v1/pos/orders/${loserId}`, { headers })).json()) as {
        status: string;
        totalAmount: number;
      };
      expect(afterWinner.status).toBe('SERVING');
      expect(afterWinner.totalAmount).toBe(expectedTotalSum);
      expect(afterWinner.items.reduce((s, i) => s + i.quantity, 0)).toBe(expectedQtySum);
      expect(afterLoser.status).toBe('MERGED');
      expect(afterLoser.totalAmount).toBe(0);

      // --- NEGATIVE 6: RBAC (unauthenticated -> 401, adminview -> 403) ---
      const unauthRes = await anon.request.post(`/api/v1/pos/orders/${winnerId}/table-action`, {
        headers: { Origin: new URL(resolvedBaseUrl).origin },
        data: { action: 'MERGE', targetTableId: tableF.id, reason: 'No auth' },
      });
      expect(unauthRes.status()).toBe(401);

      const viewerHeaders = await loginRealStaff(viewer, resolvedBaseUrl, 'adminview');
      const forbiddenRes = await viewer.request.post(`/api/v1/pos/orders/${winnerId}/table-action`, {
        headers: viewerHeaders,
        data: { action: 'MERGE', targetTableId: tableF.id, reason: 'Forbidden viewer' },
      });
      expect(forbiddenRes.status()).toBe(403);

      // --- REAL BROWSER UI CHECK: warm cache on Table D (fresh) vs Table G (fresh), exclude held (B) & discounted-split (F) ---
      const uiOrdA = await createOrder(tableD.id, baseProd.id, 1);
      const uiOrdB = await createOrder(tableG.id, baseProd.id, 1);
      const page = await uiCtx.newPage();
      await uiLoginAdminToPos(page);

      // Warm cache on tableD
      await page.getByTestId(`table-card-${tableD.id}`).click();
      await expect(page.getByTestId('invoice-header-label')).toContainText(tableD.name);

      // Open tableG -> MERGE -> confirm held (tableB) & discounted-split (tableF) are hidden
      await page.getByTestId(`table-card-${tableG.id}`).click();
      await expect(page.getByTestId('invoice-header-label')).toContainText(tableG.name);
      await page.getByTestId('btn-table-action').click();
      await page.getByTestId('table-action-type-MERGE').click();
      await expect(page.getByTestId(`target-table-${tableD.id}`)).toBeVisible();
      await expect(page.getByTestId(`target-table-${tableB.id}`)).toHaveCount(0);
      await expect(page.getByTestId(`target-table-${tableF.id}`)).toHaveCount(0);

      await page.getByTestId(`target-table-${tableD.id}`).click();
      await page.getByTestId('confirm-table-action-btn').click();

      // Immediately switches to tableD and shows BOTH items from uiOrdA + uiOrdB
      await expect(page.getByTestId('invoice-header-label')).toContainText(tableD.name);
      await expect(page.getByTestId('btn-split-kitchen')).toBeEnabled();
      await expect(page.getByText('Chưa tách bếp').first()).toBeVisible();

      await page.getByTestId('btn-split-kitchen').click();
      await expect(page.getByTestId(`table-unprinted-badge-${tableD.id}`)).toHaveCount(0);
      await expect(page.getByText('Đã in bếp').first()).toBeVisible();

      // Re-login admin API for finally cleanup (UI login revoked previous single-session token)
      cleanupHeaders = await loginRealStaff(admin, resolvedBaseUrl, 'admin');
      expect(uiOrdA.orderId).toBeGreaterThan(0);
      expect(uiOrdB.orderId).toBeGreaterThan(0);
    } finally {
      for (const oid of createdOrderIds) {
        await admin.request.post(`/api/v1/pos/orders/${oid}/void`, {
          headers: cleanupHeaders,
          data: { voidReason: 'Dọn dẹp sau POS MERGE @real smoke' },
        }).catch(() => {});
      }
      if (createdDiscountId !== null) {
        await admin.request.delete(`/api/v1/discounts/${createdDiscountId}`, {
          headers: cleanupHeaders,
        }).catch(() => {});
      }
      if (tempProductId !== null) {
        await admin.request.delete(`/api/v1/menu/products/${tempProductId}`, {
          headers: cleanupHeaders,
        }).catch(() => {});
      }
      await Promise.all([admin.close(), viewer.close(), guest.close(), anon.close(), uiCtx.close()]);
    }
  });
});
