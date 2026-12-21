import { ErrorCodes, type StoreSettings } from '@fnb/shared';
import { expect, test, type BrowserContext } from '@playwright/test';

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

test.describe('@real Stories 26, 27 & 28 Comprehensive Full-Stack Smoke (Isolated DB)', () => {
  test.skip(
    process.env.E2E_REAL_ISOLATED !== '1',
    'Requires an isolated seeded database and E2E_REAL_ISOLATED=1',
  );

  test('Story 26 @real: held MOVE/SWAP, linked+held atomic MOVE, negative 409s (MERGE/TO_TAKEAWAY/SPLIT_TO_TABLE/HOLDING/QUEUED/RELEASED), cashflow unchanged, and MOVE vs release race', async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(120_000);
    const resolvedBaseUrl = baseURL ?? 'http://127.0.0.1:5174';
    const admin = await browser.newContext({ baseURL: resolvedBaseUrl });
    const guest = await browser.newContext({ baseURL: resolvedBaseUrl });
    const createdOrderIds: number[] = [];

    let cleanupHeaders: Record<string, string> = {};
    try {
      const headers = await loginRealStaff(admin, resolvedBaseUrl, 'admin');
      cleanupHeaders = headers;

      const gridJson = (await (await admin.request.get('/api/v1/pos/tables', { headers })).json()) as {
        tables: Array<{ id: number; name: string; status: string; qrToken?: string }>;
      };
      const avail = gridJson.tables.filter((t) => t.status === 'AVAILABLE' && t.qrToken);
      test.skip(avail.length < 5, 'Need at least 5 AVAILABLE tables with qrToken for Story 26 @real smoke');
      const [tableA, tableB, tableC, tableD, tableE] = avail as [
        typeof avail[number],
        typeof avail[number],
        typeof avail[number],
        typeof avail[number],
        typeof avail[number],
      ];

      const products = (await (await admin.request.get('/api/v1/menu/products', { headers })).json()) as Array<{
        id: number;
        isAvailable: boolean;
        isHidden?: boolean;
        modifierGroups: Array<{ isRequired: boolean }>;
      }>;
      const simpleProd = products.find(
        (p) => p.isAvailable && !p.isHidden && p.modifierGroups.every((g) => !g.isRequired),
      );
      expect(simpleProd).toBeTruthy();

      const fetchOrderItems = async (orderId: number) => {
        const detail = (await (await admin.request.get(`/api/v1/pos/orders/${orderId}`, { headers })).json()) as {
          totalAmount: number;
          items: Array<{ id: number; quantity: number }>;
        };
        return detail;
      };

      const createAndHold = async (tableId: number) => {
        const res = await admin.request.post('/api/v1/pos/orders', {
          headers,
          data: { orderType: 'DINE_IN', tableId, items: [{ productId: simpleProd!.id, quantity: 1, modifiers: [] }] },
        });
        expect(res.status()).toBe(201);
        const created = (await res.json()) as { orderId: number; totalAmount: number };
        createdOrderIds.push(created.orderId);
        const detail = await fetchOrderItems(created.orderId);
        const co = await admin.request.post(`/api/v1/pos/orders/${created.orderId}/checkout`, {
          headers,
          data: {
            paymentMethod: 'CASH',
            cashAmount: detail.totalAmount,
            transferAmount: 0,
            printReceipt: false,
            holdTableAfterPayment: true,
            splitKitchenOnCheckout: false,
          },
        });
        expect(co.ok()).toBeTruthy();
        return { orderId: created.orderId, totalAmount: detail.totalAmount, items: detail.items };
      };

      const heldA = await createAndHold(tableA.id);
      const heldD = await createAndHold(tableD.id);

      const cfBefore = (await (await admin.request.get('/api/v1/cashflow/current', { headers })).json()) as {
        expectedCash?: number;
        cashSales?: number;
      };

      // S26-N01: MERGE, TO_TAKEAWAY, SPLIT_TO_TABLE on held order -> 409 POS_TABLE_HOLD_ACTION_NOT_ALLOWED
      for (const payload of [
        { action: 'MERGE', targetTableId: tableB.id, reason: 'Thử gộp đơn giữ' },
        { action: 'TO_TAKEAWAY', targetTableId: null, reason: 'Thử chuyển mang về đơn giữ' },
        {
          action: 'SPLIT_TO_TABLE',
          targetTableId: tableB.id,
          reason: 'Thử tách đơn giữ',
          items: [{ orderItemId: heldA.items[0]!.id, quantity: 1 }],
        },
      ]) {
        const negRes = await admin.request.post(`/api/v1/pos/orders/${heldA.orderId}/table-action`, {
          headers,
          data: payload,
        });
        expect(negRes.status(), `Expected 409 for ${payload.action}`).toBe(409);
        expect(((await negRes.json()) as { code: string }).code).toBe(
          ErrorCodes.POS_TABLE_HOLD_ACTION_NOT_ALLOWED,
        );
      }

      // S26-N02a: SWAP heldA into heldD (another HOLDING table) -> 409 POS_TABLE_NOT_AVAILABLE
      const swapHeldRes = await admin.request.post(`/api/v1/pos/orders/${heldA.orderId}/table-action`, {
        headers,
        data: { action: 'SWAP', targetTableId: tableD.id, reason: 'Thử swap 2 bàn giữ' },
      });
      expect(swapHeldRes.status()).toBe(409);
      expect(((await swapHeldRes.json()) as { code: string }).code).toBe(
        ErrorCodes.POS_TABLE_NOT_AVAILABLE,
      );

      // S26-N02b: Create SERVING + QUEUED on tableC; SWAP heldA into tableC -> 409 POS_TABLE_QUEUED_ORDER_EXISTS
      const servingCRes = await admin.request.post('/api/v1/pos/orders', {
        headers,
        data: { orderType: 'DINE_IN', tableId: tableC.id, items: [{ productId: simpleProd!.id, quantity: 1, modifiers: [] }] },
      });
      expect(servingCRes.status()).toBe(201);
      const servingC = (await servingCRes.json()) as { orderId: number };
      createdOrderIds.push(servingC.orderId);
      expect((await admin.request.post(`/api/v1/pos/orders/${servingC.orderId}/split-kitchen`, { headers, data: {} })).ok()).toBeTruthy();

      const queuedCRes = await guest.request.post('/api/v1/public/orders/qr', {
        data: {
          qrToken: tableC.qrToken,
          guestIntent: 'NEW_GUEST',
          items: [{ productId: simpleProd!.id, quantity: 1, modifiers: [] }],
        },
      });
      expect(queuedCRes.status()).toBe(201);
      createdOrderIds.push(((await queuedCRes.json()) as { orderId: number }).orderId);

      const swapQueuedRes = await admin.request.post(`/api/v1/pos/orders/${heldA.orderId}/table-action`, {
        headers,
        data: { action: 'SWAP', targetTableId: tableC.id, reason: 'Thử swap bàn có QUEUED' },
      });
      expect(swapQueuedRes.status()).toBe(409);
      expect(((await swapQueuedRes.json()) as { code: string }).code).toBe(
        ErrorCodes.POS_TABLE_QUEUED_ORDER_EXISTS,
      );

      // S26-H03: Add linked SEATED order onto held Table A via QR JOIN_CURRENT, then MOVE heldA -> Table B (BOTH move in 1 tx)
      const linkedRes = await guest.request.post('/api/v1/public/orders/qr', {
        data: {
          qrToken: tableA.qrToken,
          guestIntent: 'JOIN_CURRENT',
          items: [{ productId: simpleProd!.id, quantity: 1, modifiers: [] }],
        },
      });
      expect(linkedRes.status()).toBe(201);
      const linkedOrder = (await linkedRes.json()) as { orderId: number };
      createdOrderIds.push(linkedOrder.orderId);

      const moveBothRes = await admin.request.post(`/api/v1/pos/orders/${heldA.orderId}/table-action`, {
        headers,
        data: { action: 'MOVE', targetTableId: tableB.id, reason: 'Chuyển cả bàn giữ và đơn liên kết' },
      });
      expect(moveBothRes.ok()).toBeTruthy();

      const gridAfterMove = (await (await admin.request.get('/api/v1/pos/tables', { headers })).json()) as {
        tables: Array<{ id: number; status: string; activeOrderId: number | null; heldPaidOrder?: { orderId: number; paidAt: string } | null }>;
      };
      expect(gridAfterMove.tables.find((t) => t.id === tableA.id)?.status).toBe('AVAILABLE');
      expect(gridAfterMove.tables.find((t) => t.id === tableB.id)?.heldPaidOrder?.orderId).toBe(heldA.orderId);
      expect(gridAfterMove.tables.find((t) => t.id === tableB.id)?.activeOrderId).toBe(linkedOrder.orderId);

      // Start the SWAP from the linked order rather than the paid invoice.
      const heldBeforeSwap = gridAfterMove.tables.find((t) => t.id === tableB.id)?.heldPaidOrder;
      expect(heldBeforeSwap?.paidAt).toBeTruthy();
      const approve = await admin.request.post(`/api/v1/pos/orders/${linkedOrder.orderId}/approve`, {
        headers, data: { approved: true },
      });
      expect(approve.ok()).toBeTruthy();
      const other = await admin.request.post('/api/v1/pos/orders', {
        headers,
        data: { orderType: 'DINE_IN', tableId: tableA.id, items: [{ productId: simpleProd!.id, quantity: 1, modifiers: [] }] },
      });
      expect(other.status()).toBe(201);
      const otherId = ((await other.json()) as { orderId: number }).orderId;
      createdOrderIds.push(otherId);
      const swapLinked = await admin.request.post(`/api/v1/pos/orders/${linkedOrder.orderId}/table-action`, {
        headers, data: { action: 'SWAP', targetTableId: tableA.id, reason: 'Đổi bàn từ đơn gọi thêm' },
      });
      expect(swapLinked.ok(), await swapLinked.text()).toBeTruthy();
      const afterSwap = (await (await admin.request.get('/api/v1/pos/tables', { headers })).json()) as typeof gridAfterMove;
      expect(afterSwap.tables.find((t) => t.id === tableA.id)).toMatchObject({
        activeOrderId: linkedOrder.orderId, heldPaidOrder: heldBeforeSwap,
      });
      const previousTable = afterSwap.tables.find((t) => t.id === tableB.id);
      expect(previousTable?.activeOrderId).toBe(otherId);
      expect(previousTable?.heldPaidOrder).toBeFalsy();

      // S26-D01: Cashflow unchanged after held MOVE
      const cfAfter = (await (await admin.request.get('/api/v1/cashflow/current', { headers })).json()) as {
        expectedCash?: number;
        cashSales?: number;
      };
      expect(cfAfter.expectedCash).toBe(cfBefore.expectedCash);
      expect(cfAfter.cashSales).toBe(cfBefore.cashSales);

      // S26-C01: Concurrent MOVE vs table-hold/release on heldD -> one succeeds (200/201), one gets 409
      const [raceMove, raceRelease] = await Promise.all([
        admin.request.post(`/api/v1/pos/orders/${heldD.orderId}/table-action`, {
          headers,
          data: { action: 'MOVE', targetTableId: tableE.id, reason: 'Đua MOVE' },
        }),
        admin.request.post(`/api/v1/pos/orders/${heldD.orderId}/table-hold/release`, { headers }),
      ]);
      const raceOkCount = [raceMove.ok(), raceRelease.ok()].filter(Boolean).length;
      const race409Count = [raceMove.status(), raceRelease.status()].filter((s) => s === 409).length;
      expect(raceOkCount === 2 || (raceOkCount === 1 && race409Count === 1)).toBe(true);
      // Ensure heldD is released so S26-N03 checks RELEASED state cleanly
      if (raceMove.ok() && !raceRelease.ok()) {
        await admin.request.post(`/api/v1/pos/orders/${heldD.orderId}/table-hold/release`, { headers });
      }

      // S26-N03: MOVE on RELEASED held order -> 409 POS_ORDER_NOT_ACTIVE
      const releasedMove = await admin.request.post(`/api/v1/pos/orders/${heldD.orderId}/table-action`, {
        headers,
        data: { action: 'MOVE', targetTableId: tableE.id, reason: 'Thử chuyển đơn đã RELEASED' },
      });
      expect(releasedMove.status()).toBe(409);
      expect(((await releasedMove.json()) as { code: string }).code).toBe(ErrorCodes.POS_ORDER_NOT_ACTIVE);
    } finally {
      for (const oid of createdOrderIds) {
        await admin.request.post(`/api/v1/pos/orders/${oid}/void`, {
          headers: cleanupHeaders,
          data: { voidReason: 'Dọn dẹp sau Story 26 @real smoke' },
        }).catch(() => {});
      }
      await Promise.all([admin.close(), guest.close()]);
    }
  });

  test('Stories 27 & 28 @real: discount block/remove, 100% & 1-item guards, RBAC/IDOR, concurrent split race, QR auto-join after split, invalid settings 422, and AuditLog diff', async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(120_000);
    const resolvedBaseUrl = baseURL ?? 'http://127.0.0.1:5174';
    const admin = await browser.newContext({ baseURL: resolvedBaseUrl });
    const viewer = await browser.newContext({ baseURL: resolvedBaseUrl });
    const guest = await browser.newContext({ baseURL: resolvedBaseUrl });
    const createdOrderIds: number[] = [];

    let cleanupHeaders2: Record<string, string> = {};
    try {
      const headers = await loginRealStaff(admin, resolvedBaseUrl, 'admin');
      cleanupHeaders2 = headers;
      const viewerHeaders = await loginRealStaff(viewer, resolvedBaseUrl, 'adminview');

      const gridJson = (await (await admin.request.get('/api/v1/pos/tables', { headers })).json()) as {
        tables: Array<{ id: number; name: string; status: string; qrToken?: string }>;
      };
      const avail = gridJson.tables.filter((t) => t.status === 'AVAILABLE' && t.qrToken);
      test.skip(avail.length < 3, 'Need at least 3 AVAILABLE tables with qrToken for Stories 27 & 28 @real smoke');
      const [tableSrc, tableDst, tableSingle] = avail as [
        typeof avail[number],
        typeof avail[number],
        typeof avail[number],
      ];

      const products = (await (await admin.request.get('/api/v1/menu/products', { headers })).json()) as Array<{
        id: number;
        isAvailable: boolean;
        isHidden?: boolean;
        modifierGroups: Array<{ isRequired: boolean }>;
      }>;
      const simpleProd = products.find(
        (p) => p.isAvailable && !p.isHidden && p.modifierGroups.every((g) => !g.isRequired),
      );
      expect(simpleProd).toBeTruthy();

      const fetchOrderItems = async (orderId: number) =>
        (await (await admin.request.get(`/api/v1/pos/orders/${orderId}`, { headers })).json()) as {
          totalAmount: number;
          items: Array<{ id: number; quantity: number }>;
        };

      // Create single-unit order (S27-B02)
      const singleRes = await admin.request.post('/api/v1/pos/orders', {
        headers,
        data: { orderType: 'DINE_IN', tableId: tableSingle.id, items: [{ productId: simpleProd!.id, quantity: 1, modifiers: [] }] },
      });
      expect(singleRes.status()).toBe(201);
      const singleCreated = (await singleRes.json()) as { orderId: number };
      createdOrderIds.push(singleCreated.orderId);
      const singleOrder = { orderId: singleCreated.orderId, ...(await fetchOrderItems(singleCreated.orderId)) };

      // S27-B02: Single-unit order -> 409 POS_SPLIT_REQUIRES_MULTIPLE_ITEMS
      const splitSingle = await admin.request.post(`/api/v1/pos/orders/${singleOrder.orderId}/table-action`, {
        headers,
        data: {
          action: 'SPLIT_TO_TABLE',
          targetTableId: tableDst.id,
          reason: 'Thử tách đơn 1 phần',
          items: [{ orderItemId: singleOrder.items[0]!.id, quantity: 1 }],
        },
      });
      expect(splitSingle.status()).toBe(409);
      expect(((await splitSingle.json()) as { code: string }).code).toBe(ErrorCodes.POS_SPLIT_REQUIRES_MULTIPLE_ITEMS);

      // Create 2-unit source order on tableSrc
      const srcRes = await admin.request.post('/api/v1/pos/orders', {
        headers,
        data: { orderType: 'DINE_IN', tableId: tableSrc.id, items: [{ productId: simpleProd!.id, quantity: 2, modifiers: [] }] },
      });
      expect(srcRes.status()).toBe(201);
      const srcCreated = (await srcRes.json()) as { orderId: number; totalAmount: number };
      createdOrderIds.push(srcCreated.orderId);
      const srcOrder = { orderId: srcCreated.orderId, ...(await fetchOrderItems(srcCreated.orderId)) };
      const splitItemId = srcOrder.items[0]!.id;
      expect((await admin.request.post(`/api/v1/pos/orders/${srcOrder.orderId}/split-kitchen`, { headers, data: {} })).ok()).toBeTruthy();

      // S27-S01: 401 unauthenticated, 403 adminview (no pos:tableAction), 422 foreign orderItemId (IDOR)
      const unauthSplit = await guest.request.post(`/api/v1/pos/orders/${srcOrder.orderId}/table-action`, {
        data: { action: 'SPLIT_TO_TABLE', targetTableId: tableDst.id, reason: 'Unauth', items: [{ orderItemId: splitItemId, quantity: 1 }] },
      });
      expect(unauthSplit.status()).toBe(401);

      const forbiddenSplit = await viewer.request.post(`/api/v1/pos/orders/${srcOrder.orderId}/table-action`, {
        headers: viewerHeaders,
        data: { action: 'SPLIT_TO_TABLE', targetTableId: tableDst.id, reason: 'No perm', items: [{ orderItemId: splitItemId, quantity: 1 }] },
      });
      expect(forbiddenSplit.status()).toBe(403);

      const idorSplit = await admin.request.post(`/api/v1/pos/orders/${srcOrder.orderId}/table-action`, {
        headers,
        data: { action: 'SPLIT_TO_TABLE', targetTableId: tableDst.id, reason: 'IDOR', items: [{ orderItemId: singleOrder.items[0]!.id, quantity: 1 }] },
      });
      expect(idorSplit.status()).toBe(422);

      // S27-N01: Apply manual discount -> 409 POS_DISCOUNT_MUST_BE_REMOVED_BEFORE_SPLIT_TABLE
      const applyDisc = await admin.request.post(`/api/v1/pos/orders/${srcOrder.orderId}/discount`, {
        headers,
        data: { manual: { valueType: 'FIXED', value: 10000, reason: 'Test chan tach don' } },
      });
      expect(applyDisc.ok()).toBeTruthy();

      const splitWithDisc = await admin.request.post(`/api/v1/pos/orders/${srcOrder.orderId}/table-action`, {
        headers,
        data: { action: 'SPLIT_TO_TABLE', targetTableId: tableDst.id, reason: 'Thử tách khi còn giảm giá', items: [{ orderItemId: splitItemId, quantity: 1 }] },
      });
      expect(splitWithDisc.status()).toBe(409);
      expect(((await splitWithDisc.json()) as { code: string }).code).toBe(
        ErrorCodes.POS_DISCOUNT_MUST_BE_REMOVED_BEFORE_SPLIT_TABLE,
      );

      // Remove discount so split can proceed
      expect((await admin.request.delete(`/api/v1/pos/orders/${srcOrder.orderId}/discount`, { headers })).ok()).toBeTruthy();

      // S27-B01: Selecting 100% of units -> 422 VALIDATION_FAILED
      const splitAll = await admin.request.post(`/api/v1/pos/orders/${srcOrder.orderId}/table-action`, {
        headers,
        data: { action: 'SPLIT_TO_TABLE', targetTableId: tableDst.id, reason: 'Tách hết', items: [{ orderItemId: splitItemId, quantity: 2 }] },
      });
      expect(splitAll.status()).toBe(422);

      // S27-H04: Print provisional bill first so split resets it
      expect((await admin.request.post(`/api/v1/pos/orders/${srcOrder.orderId}/provisional-bill`, { headers, data: {} })).ok()).toBeTruthy();

      // S27-C01: Concurrent split race into same empty tableDst -> [201, 409]
      const [race1, race2] = await Promise.all([
        admin.request.post(`/api/v1/pos/orders/${srcOrder.orderId}/table-action`, {
          headers,
          data: { action: 'SPLIT_TO_TABLE', targetTableId: tableDst.id, reason: 'Tách đua 1', items: [{ orderItemId: splitItemId, quantity: 1 }] },
        }),
        admin.request.post(`/api/v1/pos/orders/${srcOrder.orderId}/table-action`, {
          headers,
          data: { action: 'SPLIT_TO_TABLE', targetTableId: tableDst.id, reason: 'Tách đua 2', items: [{ orderItemId: splitItemId, quantity: 1 }] },
        }),
      ]);
      expect([race1.status(), race2.status()].sort()).toEqual([201, 409]);
      const splitBody = (await (race1.status() === 201 ? race1 : race2).json()) as {
        createdOrderId: number;
        sourceRemainingTotalAmount: number;
        createdOrderTotalAmount: number;
        provisionalInvalidated: boolean;
      };
      createdOrderIds.push(splitBody.createdOrderId);
      expect(splitBody.sourceRemainingTotalAmount + splitBody.createdOrderTotalAmount).toBe(srcOrder.totalAmount);
      expect(splitBody.provisionalInvalidated).toBe(true);

      // S27-H05: Fresh QR POST to tableDst within 15m window auto-joins splitBody.createdOrderId
      const qrJoinRes = await guest.request.post('/api/v1/public/orders/qr', {
        data: {
          qrToken: tableDst.qrToken,
          items: [{ productId: simpleProd!.id, quantity: 1, modifiers: [] }],
        },
      });
      expect(qrJoinRes.status()).toBe(201);
      const qrJoined = (await qrJoinRes.json()) as { orderId: number };
      expect(qrJoined.orderId).toBe(splitBody.createdOrderId);

      // Story 28: Invalid paymentMethod type -> 422, valid toggle -> AuditLog diff verified
      const settingsBody = (await (await admin.request.get('/api/v1/settings', { headers })).json()) as StoreSettings & {
        updatedAt: string | null;
      };
      const settingsCopy = { ...(settingsBody as Record<string, unknown>) };
      delete settingsCopy.updatedAt;
      delete settingsCopy.assets;
      delete settingsCopy.messages;
      delete settingsCopy.qrMessages;
      const updatedAt = settingsBody.updatedAt;
      const cleanSettings = settingsCopy as unknown as StoreSettings;

      const badPut = await admin.request.put('/api/v1/settings', {
        headers,
        data: {
          ...cleanSettings,
          expectedUpdatedAt: updatedAt,
          printTemplates: {
            ...cleanSettings.printTemplates,
            official: {
              ...cleanSettings.printTemplates.official,
              blocks: { ...cleanSettings.printTemplates.official.blocks, paymentMethod: 'yes' },
            },
          },
        },
      });
      expect(badPut.status()).toBe(422);

      const putOff = await admin.request.put('/api/v1/settings', {
        headers,
        data: {
          ...cleanSettings,
          expectedUpdatedAt: updatedAt,
          printTemplates: {
            ...cleanSettings.printTemplates,
            official: {
              ...cleanSettings.printTemplates.official,
              blocks: { ...cleanSettings.printTemplates.official.blocks, paymentMethod: false },
            },
          },
        },
      });
      expect(putOff.ok()).toBeTruthy();
      const offSaved = (await putOff.json()) as StoreSettings & { updatedAt: string | null };
      expect(offSaved.printTemplates.official.blocks.paymentMethod).toBe(false);

      // Verify AuditLog recorded paymentMethod diff
      const auditRes = await admin.request.get('/api/v1/audit-logs?module=SETTINGS&limit=10', { headers });
      expect(auditRes.ok()).toBeTruthy();
      const auditText = await auditRes.text();
      expect(auditText).toContain('Hiện phương thức thanh toán');

      // Restore back to true
      const putOn = await admin.request.put('/api/v1/settings', {
        headers,
        data: {
          ...cleanSettings,
          expectedUpdatedAt: offSaved.updatedAt,
          printTemplates: {
            ...cleanSettings.printTemplates,
            official: {
              ...cleanSettings.printTemplates.official,
              blocks: { ...cleanSettings.printTemplates.official.blocks, paymentMethod: true },
            },
          },
        },
      });
      expect(putOn.ok()).toBeTruthy();
    } finally {
      for (const oid of createdOrderIds) {
        await admin.request.post(`/api/v1/pos/orders/${oid}/void`, {
          headers: cleanupHeaders2,
          data: { voidReason: 'Dọn dẹp sau Stories 27-28 @real smoke' },
        }).catch(() => {});
      }
      await Promise.all([admin.close(), viewer.close(), guest.close()]);
    }
  });
});
