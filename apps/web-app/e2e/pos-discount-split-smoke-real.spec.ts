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
  expect(res.ok(), `Staff (${username}) login failed (${res.status()})`).toBeTruthy();
  const body = (await res.json()) as { accessToken: string };
  return {
    Authorization: `Bearer ${body.accessToken}`,
    Origin: new URL(baseURL).origin,
  };
}

async function uiLoginAdminToPath(
  page: import('@playwright/test').Page,
  targetPath: '/pos' | '/pos/touch',
) {
  await page.addInitScript(() => {
    window.print = () => undefined;
  });
  await page.goto(targetPath, { waitUntil: 'domcontentloaded' });
  await expect(page).toHaveURL(/\/login$/);
  await page.locator('#login-username').fill('admin');
  await page.locator('#login-password').fill(process.env.E2E_TEST_PASSWORD ?? 'Password@123');
  const tablesLoaded = page.waitForResponse(
    (res) =>
      new URL(res.url()).pathname === '/api/v1/pos/tables' &&
      res.request().method() === 'GET' &&
      res.ok(),
  );
  await page.locator('button[type="submit"]').click();
  const forceBtn = page.getByTestId('confirm-force-login-btn');
  if (await forceBtn.isVisible({ timeout: 1500 }).catch(() => false)) {
    await forceBtn.click();
  }
  await expect(page).toHaveURL(new RegExp(`${targetPath.replace('/', '\\/')}$`));
  await tablesLoaded;
}

test.describe('@real POS Discounted Order Split Full-Stack Smoke', () => {
  test.skip(
    process.env.E2E_REAL_ISOLATED !== '1',
    'Requires an isolated seeded database and E2E_REAL_ISOLATED=1',
  );

  test('inherits discount on split-provisional-bill & split-checkout, preserves minOrderAmount, locks discount change after split, counts 1 used_count slot, and refunds on cluster void', async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(180_000);
    const resolvedBaseUrl = baseURL ?? 'http://127.0.0.1:5174';
    const apiCtx = await browser.newContext({ baseURL: resolvedBaseUrl });
    const uiCtx = await browser.newContext({
      baseURL: resolvedBaseUrl,
      viewport: { width: 1366, height: 800 },
    });

    const createdOrderIds: number[] = [];
    let createdDiscountId: number | null = null;

    try {
      const headers = await loginRealStaff(apiCtx, resolvedBaseUrl, 'superadmin');

      const cashflowBeforeRes = await apiCtx.request.get('/api/v1/cashflow/preview', { headers });
      expect(cashflowBeforeRes.ok()).toBeTruthy();
      const cashflowBefore = (await cashflowBeforeRes.json()) as { totalCashSales: number | null };
      const initialCashSales = cashflowBefore.totalCashSales ?? 0;

      const gridRes = await apiCtx.request.get('/api/v1/pos/tables', { headers });
      expect(gridRes.ok()).toBeTruthy();
      const gridJson = (await gridRes.json()) as {
        tables: Array<{ id: number; name: string; status: string }>;
      };
      const availTable = gridJson.tables.find((t) => t.status === 'AVAILABLE');
      test.skip(!availTable, 'Need at least 1 AVAILABLE table for @real smoke');

      const prodRes = await apiCtx.request.get('/api/v1/menu/products', { headers });
      expect(prodRes.ok()).toBeTruthy();
      const products = (await prodRes.json()) as Array<{
        id: number;
        price: number;
        isAvailable: boolean;
        modifierGroups: Array<{ isRequired: boolean }>;
      }>;
      const simpleProd = products.find(
        (p) => p.isAvailable && p.price >= 20000 && p.modifierGroups.every((g) => !g.isRequired),
      );
      expect(simpleProd).toBeTruthy();

      // 1. Create a 2-unit order and split-kitchen -> SERVING
      const createRes = await apiCtx.request.post('/api/v1/pos/orders', {
        headers,
        data: {
          orderType: 'DINE_IN',
          tableId: availTable!.id,
          items: [{ productId: simpleProd!.id, quantity: 2, modifiers: [] }],
        },
      });
      expect(createRes.status()).toBe(201);
      const created = (await createRes.json()) as { orderId: number };
      createdOrderIds.push(created.orderId);

      const kitchenRes = await apiCtx.request.post(
        `/api/v1/pos/orders/${created.orderId}/split-kitchen`,
        { headers, data: {} },
      );
      expect(kitchenRes.status()).toBe(200);

      // 2. Create a FIXED/ORDER discount with minOrderAmount between 1 and 2 units & usageLimit = 5
      const unitPrice = simpleProd!.price;
      const promoCode = `SPL${Date.now().toString().slice(-7)}`;
      const createDiscountRes = await apiCtx.request.post('/api/v1/discounts', {
        headers,
        data: {
          code: promoCode,
          name: 'Tách đơn giảm 10k',
          valueType: 'FIXED',
          value: 10000,
          scope: 'ORDER',
          minOrderAmount: Math.max(1000, unitPrice * 2 - 5000),
          usageLimit: 5,
          isActive: true,
        },
      });
      expect(createDiscountRes.status()).toBe(201);
      const createdDiscount = (await createDiscountRes.json()) as { id: number; code: string };
      createdDiscountId = createdDiscount.id;

      // Apply discount onto the serving order
      const applyRes = await apiCtx.request.post(
        `/api/v1/pos/orders/${created.orderId}/discount`,
        { headers, data: { code: promoCode } },
      );
      expect(applyRes.status()).toBe(201);

      const detailRes = await apiCtx.request.get(`/api/v1/pos/orders/${created.orderId}`, {
        headers,
      });
      const detail = (await detailRes.json()) as { items: Array<{ id: number }> };
      const itemId = detail.items[0]!.id;

      // 3. Open /pos UI, verify discounted split provisional bill works & matches backend allocation
      const page = await uiCtx.newPage();
      await uiLoginAdminToPath(page, '/pos');

      await page.getByTestId(`table-card-${availTable!.id}`).click();
      await expect(page.getByTestId('invoice-discount-amount')).toContainText('10.000');

      await page.getByTestId('btn-provisional-bill').click();
      await expect(page.getByTestId('provisional-option-split')).toBeEnabled();
      await page.getByTestId('provisional-option-split').click();

      const splitDialog = page.getByTestId('split-order-items-dialog');
      await expect(splitDialog).toBeVisible();
      await splitDialog.getByTestId(`split-item-toggle-${itemId}`).click();
      await splitDialog
        .getByTestId(`split-item-row-${itemId}`)
        .locator('button')
        .nth(1)
        .click();

      const expectedSplitDiscount = 5000;
      const expectedSplitTotal = unitPrice - expectedSplitDiscount;
      await expect(splitDialog.getByTestId('split-selected-subtotal')).toContainText(
        unitPrice.toLocaleString('vi-VN'),
      );
      await expect(splitDialog.getByTestId('split-selected-discount')).toContainText('5.000');
      await expect(splitDialog.getByTestId('split-selected-total')).toContainText(
        expectedSplitTotal.toLocaleString('vi-VN'),
      );

      const [splitProvRes] = await Promise.all([
        page.waitForResponse(
          (res) =>
            res.url().endsWith(`/orders/${created.orderId}/split-provisional-bill`) &&
            res.request().method() === 'POST',
        ),
        splitDialog.getByTestId('confirm-split-provisional-btn').click(),
      ]);
      expect(splitProvRes.status()).toBe(200);
      const splitProvBody = (await splitProvRes.json()) as {
        subtotalAmount?: number;
        discountAmount?: number;
        totalAmount: number;
      };
      expect(splitProvBody.subtotalAmount).toBe(unitPrice);
      expect(splitProvBody.discountAmount).toBe(expectedSplitDiscount);
      expect(splitProvBody.totalAmount).toBe(expectedSplitTotal);
      await expect(splitDialog).toBeHidden();

      // 4. Verify CASH stale amount guard (409 POS_CONCURRENT_MODIFICATION) before executing partial split-checkout in UI
      const staleCashSplitRes = await apiCtx.request.post(
        `/api/v1/pos/orders/${created.orderId}/split-checkout`,
        {
          headers,
          data: {
            items: [{ orderItemId: itemId, quantity: 1 }],
            paymentMethod: 'CASH',
            cashAmount: unitPrice,
            transferAmount: 0,
            printReceipt: false,
          },
        },
      );
      expect(staleCashSplitRes.status()).toBe(409);
      expect(((await staleCashSplitRes.json()) as { code?: string }).code).toBe(
        'POS_CONCURRENT_MODIFICATION',
      );

      // Execute partial split-checkout in UI -> creates PAID child invoice with discount & locks changing discount
      await page.getByTestId('btn-checkout').click();
      await expect(page.getByTestId('checkout-option-split')).toBeEnabled();
      await page.getByTestId('checkout-option-split').click();
      await expect(splitDialog).toBeVisible();
      await splitDialog.getByTestId(`split-item-toggle-${itemId}`).click();
      await splitDialog
        .getByTestId(`split-item-row-${itemId}`)
        .locator('button')
        .nth(1)
        .click();

      const [splitCheckoutRes] = await Promise.all([
        page.waitForResponse(
          (res) =>
            res.url().endsWith(`/orders/${created.orderId}/split-checkout`) &&
            res.request().method() === 'POST',
        ),
        splitDialog.getByTestId('confirm-split-checkout-noprint-btn').click(),
      ]);
      expect(splitCheckoutRes.status()).toBe(201);
      const splitCheckoutBody = (await splitCheckoutRes.json()) as {
        paidOrderId: number;
        paidDiscountAmount?: number;
        paidTotalAmount: number;
        remainingTotalAmount: number;
      };
      createdOrderIds.push(splitCheckoutBody.paidOrderId);
      expect(splitCheckoutBody.paidDiscountAmount).toBe(expectedSplitDiscount);
      expect(splitCheckoutBody.paidTotalAmount).toBe(expectedSplitTotal);
      expect(splitCheckoutBody.remainingTotalAmount).toBe(expectedSplitTotal);
      await expect(splitDialog).toBeHidden();

      // Verify child invoice persisted discountId & discountAmount, and discount usedCount === 1
      const childInvoiceRes = await apiCtx.request.get(
        `/api/v1/invoices/${splitCheckoutBody.paidOrderId}`,
        { headers },
      );
      expect(childInvoiceRes.ok()).toBeTruthy();
      const childInvoice = (await childInvoiceRes.json()) as {
        status: string;
        discountId: number | null;
        discountAmount: number;
        totalAmount: number;
      };
      expect(childInvoice.status).toBe('PAID');
      expect(childInvoice.discountId).toBe(createdDiscountId);
      expect(childInvoice.discountAmount).toBe(expectedSplitDiscount);
      expect(childInvoice.totalAmount).toBe(expectedSplitTotal);

      const getDiscountUsage = async () => {
        const res = await apiCtx.request.get(`/api/v1/discounts?keyword=${promoCode}`, {
          headers,
        });
        expect(res.ok()).toBeTruthy();
        const list = (await res.json()) as { items: Array<{ id: number; usedCount: number }> };
        return list.items.find((d) => d.id === createdDiscountId)?.usedCount ?? -1;
      };
      expect(await getDiscountUsage()).toBe(1);

      // Verify UI locks changing discount while keeping remove enabled, and API rejects 409 POS_DISCOUNT_LOCKED_AFTER_SPLIT
      await expect(page.getByTestId('btn-open-discount')).toBeDisabled();
      await expect(page.getByTestId('btn-remove-discount')).toBeEnabled();

      const lockedApplyRes = await apiCtx.request.post(
        `/api/v1/pos/orders/${created.orderId}/discount`,
        {
          headers,
          data: { manual: { valueType: 'FIXED', value: 5000, reason: 'Blocked change after split' } },
        },
      );
      expect(lockedApplyRes.status()).toBe(409);
      expect(((await lockedApplyRes.json()) as { code?: string }).code).toBe(
        'POS_DISCOUNT_LOCKED_AFTER_SPLIT',
      );

      // 5. Checkout remaining parent order -> usedCount stays 1 (single slot per table cluster)
      const parentCheckoutRes = await apiCtx.request.post(
        `/api/v1/pos/orders/${created.orderId}/checkout`,
        {
          headers,
          data: {
            paymentMethod: 'CASH',
            totalAmount: expectedSplitTotal,
            cashAmount: expectedSplitTotal,
            transferAmount: 0,
            printReceipt: false,
          },
        },
      );
      expect(parentCheckoutRes.status()).toBe(201);
      expect(await getDiscountUsage()).toBe(1);

      // 5b. Cross-flow checks: Cashflow net cash, Invoice reprint 3-line totals, Dashboard deduplicated usage
      const cashflowAfterRes = await apiCtx.request.get('/api/v1/cashflow/preview', { headers });
      expect(cashflowAfterRes.ok()).toBeTruthy();
      const cashflowAfter = (await cashflowAfterRes.json()) as { totalCashSales: number | null };
      expect(cashflowAfter.totalCashSales).toBe(initialCashSales + expectedSplitTotal * 2);

      const reprintRes = await apiCtx.request.post(
        `/api/v1/invoices/${splitCheckoutBody.paidOrderId}/reprint`,
        { headers },
      );
      expect(reprintRes.ok()).toBeTruthy();
      const reprintBody = (await reprintRes.json()) as {
        subtotalAmount: number;
        discountAmount: number;
        totalAmount: number;
      };
      expect(reprintBody.subtotalAmount).toBe(unitPrice);
      expect(reprintBody.discountAmount).toBe(expectedSplitDiscount);
      expect(reprintBody.totalAmount).toBe(expectedSplitTotal);

      const dashRes = await apiCtx.request.get('/api/v1/dashboard/overview?preset=today', {
        headers,
      });
      expect(dashRes.ok()).toBeTruthy();
      const dashBody = (await dashRes.json()) as {
        discountsAndRisk?: {
          codeDiscountStats?: Array<{
            code: string;
            usedCountInPeriod: number;
            totalDiscountedInPeriod: number;
            totalUsedCount: number;
          }>;
        } | null;
      };
      const promoStat = dashBody.discountsAndRisk?.codeDiscountStats?.find(
        (s) => s.code === promoCode,
      );
      expect(promoStat).toMatchObject({
        code: promoCode,
        usedCountInPeriod: 1,
        totalDiscountedInPeriod: 10000,
        totalUsedCount: 1,
      });

      // 6. Void child invoice -> usedCount stays 1; void parent invoice -> usedCount returns to 0
      const voidChildRes = await apiCtx.request.post(
        `/api/v1/invoices/${splitCheckoutBody.paidOrderId}/void`,
        { headers, data: { voidReason: 'Cleanup split child invoice smoke test' } },
      );
      expect(voidChildRes.status()).toBe(201);
      expect(await getDiscountUsage()).toBe(1);

      const voidParentRes = await apiCtx.request.post(
        `/api/v1/invoices/${created.orderId}/void`,
        { headers, data: { voidReason: 'Cleanup split parent invoice smoke test' } },
      );
      expect(voidParentRes.status()).toBe(201);
      expect(await getDiscountUsage()).toBe(0);
    } finally {
      const headers = await loginRealStaff(apiCtx, resolvedBaseUrl, 'superadmin').catch(
        () => null,
      );
      if (headers) {
        for (const oid of createdOrderIds) {
          await apiCtx.request
            .post(`/api/v1/pos/orders/${oid}/cancel`, {
              headers,
              data: { voidReason: 'Cleanup discount split @real smoke test' },
            })
            .catch(() => {});
          await apiCtx.request
            .post(`/api/v1/invoices/${oid}/void`, {
              headers,
              data: { voidReason: 'Cleanup discount split @real smoke test' },
            })
            .catch(() => {});
        }
        if (createdDiscountId !== null) {
          await apiCtx.request
            .delete(`/api/v1/discounts/${createdDiscountId}`, { headers })
            .catch(() => {});
        }
      }
      await Promise.all([apiCtx.close(), uiCtx.close()]);
    }
  });

  test('covers non-happy guards & races against real PostgreSQL: quote changed, anti-bypass lock, VOID child while SERVING, usage exhausted, and concurrent split race', async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(180_000);
    const resolvedBaseUrl = baseURL ?? 'http://127.0.0.1:5174';
    const apiCtx = await browser.newContext({ baseURL: resolvedBaseUrl });
    const createdOrderIds: number[] = [];
    const createdDiscountIds: number[] = [];

    try {
      const headers = await loginRealStaff(apiCtx, resolvedBaseUrl, 'superadmin');

      const gridRes = await apiCtx.request.get('/api/v1/pos/tables', { headers });
      expect(gridRes.ok()).toBeTruthy();
      const gridJson = (await gridRes.json()) as {
        tables: Array<{ id: number; status: string }>;
      };
      const availTables = gridJson.tables.filter((t) => t.status === 'AVAILABLE');
      test.skip(availTables.length < 3, 'Need at least 3 AVAILABLE tables for non-happy @real test');

      const prodRes = await apiCtx.request.get('/api/v1/menu/products', { headers });
      expect(prodRes.ok()).toBeTruthy();
      const products = (await prodRes.json()) as Array<{
        id: number;
        price: number;
        isAvailable: boolean;
        modifierGroups: Array<{ isRequired: boolean }>;
      }>;
      const simpleProd = products.find(
        (p) => p.isAvailable && p.price >= 20000 && p.modifierGroups.every((g) => !g.isRequired),
      );
      expect(simpleProd).toBeTruthy();
      const unitPrice = simpleProd!.price;

      const createServingOrder = async (tableId: number, qty: number) => {
        const res = await apiCtx.request.post('/api/v1/pos/orders', {
          headers,
          data: {
            orderType: 'DINE_IN',
            tableId,
            items: [{ productId: simpleProd!.id, quantity: qty, modifiers: [] }],
          },
        });
        expect(res.status()).toBe(201);
        const body = (await res.json()) as { orderId: number };
        createdOrderIds.push(body.orderId);
        const kRes = await apiCtx.request.post(`/api/v1/pos/orders/${body.orderId}/split-kitchen`, {
          headers,
          data: {},
        });
        expect(kRes.status()).toBe(200);
        const dRes = await apiCtx.request.get(`/api/v1/pos/orders/${body.orderId}`, { headers });
        const detail = (await dRes.json()) as { items: Array<{ id: number }> };
        return { orderId: body.orderId, itemId: detail.items[0]!.id };
      };

      // 1. 409 POS_SPLIT_QUOTE_CHANGED when discount is removed after split-provisional-bill
      const orderQuote = await createServingOrder(availTables[0]!.id, 2);
      const applyManualRes = await apiCtx.request.post(
        `/api/v1/pos/orders/${orderQuote.orderId}/discount`,
        {
          headers,
          data: { manual: { valueType: 'PERCENT', value: 10, reason: 'Quote change E2E' } },
        },
      );
      expect(applyManualRes.status()).toBe(201);

      const expectedProvTotal = unitPrice - Math.floor(((unitPrice * 10) / 100) / 1000) * 1000;
      const provRes = await apiCtx.request.post(
        `/api/v1/pos/orders/${orderQuote.orderId}/split-provisional-bill`,
        {
          headers,
          data: {
            items: [{ orderItemId: orderQuote.itemId, quantity: 1 }],
            transferAmount: expectedProvTotal,
          },
        },
      );
      expect(provRes.status()).toBe(200);
      const provBody = (await provRes.json()) as { splitQuoteId: string; totalAmount: number };
      expect(provBody.splitQuoteId).toBeTruthy();

      const delDiscRes = await apiCtx.request.delete(
        `/api/v1/pos/orders/${orderQuote.orderId}/discount`,
        { headers },
      );
      expect(delDiscRes.status()).toBe(200);

      const staleQuotePayRes = await apiCtx.request.post(
        `/api/v1/pos/orders/${orderQuote.orderId}/split-checkout`,
        {
          headers,
          data: {
            items: [{ orderItemId: orderQuote.itemId, quantity: 1 }],
            paymentMethod: 'TRANSFER',
            cashAmount: 0,
            transferAmount: unitPrice,
            splitQuoteId: provBody.splitQuoteId,
            printReceipt: false,
          },
        },
      );
      expect(staleQuotePayRes.status()).toBe(409);
      expect(((await staleQuotePayRes.json()) as { code?: string }).code).toBe(
        'POS_SPLIT_QUOTE_CHANGED',
      );

      // 2. Concurrent Promise.all race on split-checkout (full selection qty=2): 1 succeeds, 1 rejects, no double payment
      const [raceA, raceB] = await Promise.all([
        apiCtx.request.post(`/api/v1/pos/orders/${orderQuote.orderId}/split-checkout`, {
          headers,
          data: {
            items: [{ orderItemId: orderQuote.itemId, quantity: 2 }],
            paymentMethod: 'CASH',
            cashAmount: unitPrice * 2,
            transferAmount: 0,
            printReceipt: false,
          },
        }),
        apiCtx.request.post(`/api/v1/pos/orders/${orderQuote.orderId}/split-checkout`, {
          headers,
          data: {
            items: [{ orderItemId: orderQuote.itemId, quantity: 2 }],
            paymentMethod: 'CASH',
            cashAmount: unitPrice * 2,
            transferAmount: 0,
            printReceipt: false,
          },
        }),
      ]);
      const raceStatuses = [raceA.status(), raceB.status()].sort((a, b) => a - b);
      expect(raceStatuses).toEqual([201, 409]);

      // 3. Real Postgres JSONB anti-bypass lock + VOID split child while parent SERVING
      const promoCode = `NHP${Date.now().toString().slice(-7)}`;
      const discRes = await apiCtx.request.post('/api/v1/discounts', {
        headers,
        data: {
          code: promoCode,
          name: 'Non-happy cluster test',
          valueType: 'FIXED',
          value: 10000,
          scope: 'ORDER',
          usageLimit: 5,
          isActive: true,
        },
      });
      expect(discRes.status()).toBe(201);
      const disc = (await discRes.json()) as { id: number };
      createdDiscountIds.push(disc.id);

      const getUsage = async (code: string, id: number) => {
        const res = await apiCtx.request.get(`/api/v1/discounts?keyword=${code}`, { headers });
        const body = (await res.json()) as { items: Array<{ id: number; usedCount: number }> };
        return body.items.find((d) => d.id === id)?.usedCount ?? -1;
      };

      const orderCluster = await createServingOrder(availTables[1]!.id, 2);
      expect(
        (
          await apiCtx.request.post(`/api/v1/pos/orders/${orderCluster.orderId}/discount`, {
            headers,
            data: { code: promoCode },
          })
        ).status(),
      ).toBe(201);

      const partialRes = await apiCtx.request.post(
        `/api/v1/pos/orders/${orderCluster.orderId}/split-checkout`,
        {
          headers,
          data: {
            items: [{ orderItemId: orderCluster.itemId, quantity: 1 }],
            paymentMethod: 'CASH',
            cashAmount: unitPrice - 5000,
            transferAmount: 0,
            printReceipt: false,
          },
        },
      );
      expect(partialRes.status()).toBe(201);
      const partialBody = (await partialRes.json()) as { paidOrderId: number };
      createdOrderIds.push(partialBody.paidOrderId);
      expect(await getUsage(promoCode, disc.id)).toBe(1);

      // Remove discount on remaining parent -> attempt apply another -> 409 POS_DISCOUNT_LOCKED_AFTER_SPLIT
      expect(
        (
          await apiCtx.request.delete(`/api/v1/pos/orders/${orderCluster.orderId}/discount`, {
            headers,
          })
        ).status(),
      ).toBe(200);
      const bypassAttempt = await apiCtx.request.post(
        `/api/v1/pos/orders/${orderCluster.orderId}/discount`,
        {
          headers,
          data: { manual: { valueType: 'FIXED', value: 5000, reason: 'Bypass attempt' } },
        },
      );
      expect(bypassAttempt.status()).toBe(409);
      expect(((await bypassAttempt.json()) as { code?: string }).code).toBe(
        'POS_DISCOUNT_LOCKED_AFTER_SPLIT',
      );

      // Fresh order: VOID split child while parent is SERVING -> immediately refunds usedCount & resets parent splitConsumedUsage
      const orderServingVoid = await createServingOrder(availTables[2]!.id, 2);
      expect(
        (
          await apiCtx.request.post(`/api/v1/pos/orders/${orderServingVoid.orderId}/discount`, {
            headers,
            data: { code: promoCode },
          })
        ).status(),
      ).toBe(201);
      const childSplitRes = await apiCtx.request.post(
        `/api/v1/pos/orders/${orderServingVoid.orderId}/split-checkout`,
        {
          headers,
          data: {
            items: [{ orderItemId: orderServingVoid.itemId, quantity: 1 }],
            paymentMethod: 'CASH',
            cashAmount: unitPrice - 5000,
            transferAmount: 0,
            printReceipt: false,
          },
        },
      );
      expect(childSplitRes.status()).toBe(201);
      const childSplitBody = (await childSplitRes.json()) as { paidOrderId: number };
      createdOrderIds.push(childSplitBody.paidOrderId);
      expect(await getUsage(promoCode, disc.id)).toBe(2);

      // Void child while parent is still SERVING -> refunds 1 slot (2 -> 1)
      expect(
        (
          await apiCtx.request.post(`/api/v1/invoices/${childSplitBody.paidOrderId}/void`, {
            headers,
            data: { voidReason: 'Void child while parent SERVING' },
          })
        ).status(),
      ).toBe(201);
      expect(await getUsage(promoCode, disc.id)).toBe(1);

      // Checking out remaining parent order consumes 1 slot again (1 -> 2)
      expect(
        (
          await apiCtx.request.post(`/api/v1/pos/orders/${orderServingVoid.orderId}/checkout`, {
            headers,
            data: {
              paymentMethod: 'CASH',
              totalAmount: unitPrice - 5000,
              cashAmount: unitPrice - 5000,
              transferAmount: 0,
              printReceipt: false,
            },
          })
        ).status(),
      ).toBe(201);
      expect(await getUsage(promoCode, disc.id)).toBe(2);

      // 4. 409 DISCOUNT_USAGE_EXHAUSTED during split-checkout when last slot is taken concurrently
      const oneSlotCode = `ONE${Date.now().toString().slice(-7)}`;
      const oneSlotRes = await apiCtx.request.post('/api/v1/discounts', {
        headers,
        data: {
          code: oneSlotCode,
          name: '1 slot limit test',
          valueType: 'FIXED',
          value: 5000,
          scope: 'ORDER',
          usageLimit: 1,
          isActive: true,
        },
      });
      expect(oneSlotRes.status()).toBe(201);
      const oneSlot = (await oneSlotRes.json()) as { id: number };
      createdDiscountIds.push(oneSlot.id);

      // Free Table 0 for reuse
      const tA = await createServingOrder(availTables[0]!.id, 1);
      expect(
        (
          await apiCtx.request.post(`/api/v1/pos/orders/${tA.orderId}/discount`, {
            headers,
            data: { code: oneSlotCode },
          })
        ).status(),
      ).toBe(201);

      // Table 2 is now paid/available too!
      const tB = await createServingOrder(availTables[2]!.id, 2);
      expect(
        (
          await apiCtx.request.post(`/api/v1/pos/orders/${tB.orderId}/discount`, {
            headers,
            data: { code: oneSlotCode },
          })
        ).status(),
      ).toBe(201);

      // tA consumes the only usage slot
      expect(
        (
          await apiCtx.request.post(`/api/v1/pos/orders/${tA.orderId}/checkout`, {
            headers,
            data: {
              paymentMethod: 'CASH',
              totalAmount: unitPrice - 5000,
              cashAmount: unitPrice - 5000,
              transferAmount: 0,
              printReceipt: false,
            },
          })
        ).status(),
      ).toBe(201);

      // tB split-checkout must fail with 409 DISCOUNT_USAGE_EXHAUSTED and remain SERVING
      const exhaustedSplit = await apiCtx.request.post(
        `/api/v1/pos/orders/${tB.orderId}/split-checkout`,
        {
          headers,
          data: {
            items: [{ orderItemId: tB.itemId, quantity: 1 }],
            paymentMethod: 'CASH',
            cashAmount: unitPrice - 2000,
            transferAmount: 0,
            printReceipt: false,
          },
        },
      );
      expect(exhaustedSplit.status()).toBe(409);
      expect(((await exhaustedSplit.json()) as { code?: string }).code).toBe(
        'DISCOUNT_USAGE_EXHAUSTED',
      );
      const tBAfter = (await (
        await apiCtx.request.get(`/api/v1/pos/orders/${tB.orderId}`, { headers })
      ).json()) as { status: string };
      expect(tBAfter.status).toBe('SERVING');
    } finally {
      const headers = await loginRealStaff(apiCtx, resolvedBaseUrl, 'superadmin').catch(
        () => null,
      );
      if (headers) {
        for (const oid of createdOrderIds) {
          await apiCtx.request
            .post(`/api/v1/pos/orders/${oid}/cancel`, {
              headers,
              data: { voidReason: 'Cleanup non-happy @real test' },
            })
            .catch(() => {});
          await apiCtx.request
            .post(`/api/v1/invoices/${oid}/void`, {
              headers,
              data: { voidReason: 'Cleanup non-happy @real test' },
            })
            .catch(() => {});
        }
        for (const did of createdDiscountIds) {
          await apiCtx.request.delete(`/api/v1/discounts/${did}`, { headers }).catch(() => {});
        }
      }
      await apiCtx.close();
    }
  });

  test('verifies non-eligible PRODUCT scope (0đ hint + unlocked discount), SPLIT 422 validation, 100% discount (0đ), and Touch POS (/pos/touch) UI flow', async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(180_000);
    const resolvedBaseUrl = baseURL ?? 'http://127.0.0.1:5174';
    const apiCtx = await browser.newContext({ baseURL: resolvedBaseUrl });
    const uiCtx = await browser.newContext({
      baseURL: resolvedBaseUrl,
      viewport: { width: 1280, height: 800 },
    });
    const createdOrderIds: number[] = [];
    let createdDiscountId: number | null = null;

    try {
      const headers = await loginRealStaff(apiCtx, resolvedBaseUrl, 'superadmin');

      const gridRes = await apiCtx.request.get('/api/v1/pos/tables', { headers });
      const gridJson = (await gridRes.json()) as {
        tables: Array<{ id: number; status: string }>;
      };
      const availTables = gridJson.tables.filter((t) => t.status === 'AVAILABLE');
      test.skip(availTables.length < 2, 'Need at least 2 AVAILABLE tables for Touch + Scope E2E');

      const prodRes = await apiCtx.request.get('/api/v1/menu/products', { headers });
      const products = (await prodRes.json()) as Array<{
        id: number;
        price: number;
        isAvailable: boolean;
        modifierGroups: Array<{ isRequired: boolean }>;
      }>;
      const simpleProds = products.filter(
        (p) => p.isAvailable && p.price >= 15000 && p.modifierGroups.every((g) => !g.isRequired),
      );
      test.skip(simpleProds.length < 2, 'Need at least 2 simple available products');
      const prodA = simpleProds[0]!;
      const prodB = simpleProds[1]!;

      // Create PRODUCT-scoped FIXED discount targeting ONLY prodA
      const prodCode = `PRDA${Date.now().toString().slice(-6)}`;
      const discRes = await apiCtx.request.post('/api/v1/discounts', {
        headers,
        data: {
          code: prodCode,
          name: 'Giảm riêng món A',
          valueType: 'FIXED',
          value: 5000,
          scope: 'PRODUCT',
          targetProductIds: [prodA.id],
          usageLimit: 5,
          isActive: true,
        },
      });
      expect(discRes.status()).toBe(201);
      createdDiscountId = ((await discRes.json()) as { id: number }).id;

      // Order 1 on /pos: 1 x prodA + 1 x prodB with prodCode applied
      const ordRes = await apiCtx.request.post('/api/v1/pos/orders', {
        headers,
        data: {
          orderType: 'DINE_IN',
          tableId: availTables[0]!.id,
          items: [
            { productId: prodA.id, quantity: 1, modifiers: [] },
            { productId: prodB.id, quantity: 1, modifiers: [] },
          ],
        },
      });
      expect(ordRes.status()).toBe(201);
      const ordId = ((await ordRes.json()) as { orderId: number }).orderId;
      createdOrderIds.push(ordId);
      await apiCtx.request.post(`/api/v1/pos/orders/${ordId}/split-kitchen`, { headers, data: {} });
      await apiCtx.request.post(`/api/v1/pos/orders/${ordId}/discount`, {
        headers,
        data: { code: prodCode },
      });
      const detail = (await (
        await apiCtx.request.get(`/api/v1/pos/orders/${ordId}`, { headers })
      ).json()) as { items: Array<{ id: number; productId: number }> };
      const itemB = detail.items.find((i) => i.productId === prodB.id)!;

      // Verify SPLIT mismatch returns 422 VALIDATION_FAILED
      const mismatchSplitRes = await apiCtx.request.post(
        `/api/v1/pos/orders/${ordId}/split-checkout`,
        {
          headers,
          data: {
            items: [{ orderItemId: itemB.id, quantity: 1 }],
            paymentMethod: 'SPLIT',
            cashAmount: 1000,
            transferAmount: 1000,
            printReceipt: false,
          },
        },
      );
      expect(mismatchSplitRes.status()).toBe(422);

      // UI /pos: selecting non-eligible prodB shows 0 đ + zero hint, SPLIT mismatch disables submit, paying leaves discount unlocked
      const page = await uiCtx.newPage();
      await uiLoginAdminToPath(page, '/pos');
      await page.getByTestId(`table-card-${availTables[0]!.id}`).click();
      await page.getByTestId('btn-checkout').click();
      await page.getByTestId('checkout-option-split').click();

      const splitDialog = page.getByTestId('split-order-items-dialog');
      await splitDialog.getByTestId(`split-item-toggle-${itemB.id}`).click();
      await expect(splitDialog.getByTestId('split-selected-discount')).toHaveText('0 đ');
      await expect(splitDialog.getByTestId('split-discount-zero-hint')).toContainText(
        'Món đã chọn không thuộc phạm vi ưu đãi.',
      );

      await splitDialog.getByTestId('split-payment-method-SPLIT').click();
      await splitDialog.getByTestId('split-order-cash-input').fill('1000');
      await splitDialog.getByTestId('split-order-transfer-input').fill('1000');
      await expect(splitDialog.getByTestId('confirm-split-checkout-noprint-btn')).toBeDisabled();

      await splitDialog.getByTestId('split-payment-method-CASH').click();
      const [nonEligRes] = await Promise.all([
        page.waitForResponse(
          (res) =>
            res.url().endsWith(`/orders/${ordId}/split-checkout`) &&
            res.request().method() === 'POST',
        ),
        splitDialog.getByTestId('confirm-split-checkout-noprint-btn').click(),
      ]);
      expect(nonEligRes.status()).toBe(201);
      const nonEligBody = (await nonEligRes.json()) as {
        paidOrderId: number;
        paidDiscountAmount?: number;
      };
      createdOrderIds.push(nonEligBody.paidOrderId);
      expect(nonEligBody.paidDiscountAmount).toBe(0);
      await expect(splitDialog).toBeHidden();

      // Since non-eligible split used 0đ discount, changing discount on remaining order is NOT locked
      await expect(page.getByTestId('btn-open-discount')).toBeEnabled();

      // Order 2 on /pos/touch: 2 x prodA with 100% manual discount (0đ payable)
      const touchOrdRes = await apiCtx.request.post('/api/v1/pos/orders', {
        headers,
        data: {
          orderType: 'DINE_IN',
          tableId: availTables[1]!.id,
          items: [{ productId: prodA.id, quantity: 2, modifiers: [] }],
        },
      });
      expect(touchOrdRes.status()).toBe(201);
      const touchOrdId = ((await touchOrdRes.json()) as { orderId: number }).orderId;
      createdOrderIds.push(touchOrdId);
      await apiCtx.request.post(`/api/v1/pos/orders/${touchOrdId}/split-kitchen`, {
        headers,
        data: {},
      });
      await apiCtx.request.post(`/api/v1/pos/orders/${touchOrdId}/discount`, {
        headers,
        data: { manual: { valueType: 'PERCENT', value: 100, reason: 'Miễn phí 100% Touch E2E' } },
      });
      const touchDetail = (await (
        await apiCtx.request.get(`/api/v1/pos/orders/${touchOrdId}`, { headers })
      ).json()) as { items: Array<{ id: number }> };
      const touchItemId = touchDetail.items[0]!.id;

      await page.goto('/pos/touch', { waitUntil: 'domcontentloaded' });
      await page.getByTestId(`touch-table-card-${availTables[1]!.id}`).click();
      await expect(page.getByTestId('touch-open-discount')).toBeEnabled();
      await page.getByTestId('touch-more-actions').click();
      await expect(page.getByTestId('touch-sheet-action-split-provisional')).toBeEnabled();
      await expect(page.getByTestId('touch-sheet-action-split-checkout')).toBeEnabled();
      await page.getByTestId('touch-sheet-action-split-checkout').click();

      await expect(splitDialog).toBeVisible();
      await splitDialog.getByTestId(`split-item-toggle-${touchItemId}`).click();
      await splitDialog.getByTestId(`split-item-row-${touchItemId}`).locator('button').nth(1).click();
      await expect(splitDialog.getByTestId('split-selected-total')).toHaveText('0 đ');
      await expect(splitDialog.getByTestId('confirm-split-checkout-noprint-btn')).toBeEnabled();

      const [touchSplitRes] = await Promise.all([
        page.waitForResponse(
          (res) =>
            res.url().endsWith(`/orders/${touchOrdId}/split-checkout`) &&
            res.request().method() === 'POST',
        ),
        splitDialog.getByTestId('confirm-split-checkout-noprint-btn').click(),
      ]);
      expect(touchSplitRes.status()).toBe(201);
      const touchSplitBody = (await touchSplitRes.json()) as {
        paidOrderId: number;
        paidTotalAmount: number;
      };
      createdOrderIds.push(touchSplitBody.paidOrderId);
      expect(touchSplitBody.paidTotalAmount).toBe(0);
      await expect(splitDialog).toBeHidden();

      // Touch POS now disables changing discount while keeping remove-discount enabled
      await expect(page.getByTestId('touch-open-discount')).toBeDisabled();
      await page.getByTestId('touch-more-actions').click();
      await expect(page.getByTestId('touch-sheet-action-remove-discount')).toBeEnabled();
    } finally {
      const headers = await loginRealStaff(apiCtx, resolvedBaseUrl, 'superadmin').catch(
        () => null,
      );
      if (headers) {
        for (const oid of createdOrderIds) {
          await apiCtx.request
            .post(`/api/v1/pos/orders/${oid}/cancel`, {
              headers,
              data: { voidReason: 'Cleanup Touch/Scope @real test' },
            })
            .catch(() => {});
          await apiCtx.request
            .post(`/api/v1/invoices/${oid}/void`, {
              headers,
              data: { voidReason: 'Cleanup Touch/Scope @real test' },
            })
            .catch(() => {});
        }
        if (createdDiscountId !== null) {
          await apiCtx.request
            .delete(`/api/v1/discounts/${createdDiscountId}`, { headers })
            .catch(() => {});
        }
      }
      await Promise.all([apiCtx.close(), uiCtx.close()]);
    }
  });
});
