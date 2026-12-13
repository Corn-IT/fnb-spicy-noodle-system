import {
  PublicStoreSettingsResponseSchema,
  UpdateStoreSettingsSchema,
  type PublicStoreSettingsResponse,
} from '@fnb/shared';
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

function asUpdateSettingsPayload(settings: PublicStoreSettingsResponse) {
  const clone = { ...settings } as Record<string, unknown>;
  delete clone.updatedAt;
  delete clone.assets;
  delete clone.qrMessages;
  return UpdateStoreSettingsSchema.parse({
    ...clone,
    expectedUpdatedAt: settings.updatedAt,
  });
}

test.describe('@real POS UX Enhancements Full-Stack Smoke (Split Guard, Touch Bottom Nav, Menu Pills & Mode Transition)', () => {
  test.skip(
    process.env.E2E_REAL_ISOLATED !== '1',
    'Requires an isolated seeded database and E2E_REAL_ISOLATED=1',
  );

  test('verifies 1-unit split block (409), 2-unit split pass, StoreSettings.touchBottomNav DB/UI/Audit sync, and smooth /pos <-> /pos/touch transition', async ({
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
    let originalSettings: PublicStoreSettingsResponse | null = null;

    try {
      // Single-Session rule: superadmin drives backend API setup/assertions while admin runs UI session cleanly.
      const headers = await loginRealStaff(apiCtx, resolvedBaseUrl, 'superadmin');

      // Snapshot original store settings for clean restore in finally
      const settingsRes = await apiCtx.request.get('/api/v1/settings', { headers });
      expect(settingsRes.ok()).toBeTruthy();
      originalSettings = PublicStoreSettingsResponseSchema.parse(await settingsRes.json());

      // Pick 1 available table & 1 simple available product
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
        (p) => p.isAvailable && p.modifierGroups.every((g) => !g.isRequired),
      );
      expect(simpleProd).toBeTruthy();

      // 1. Create a 1-unit order -> split-kitchen -> verify 409 POS_SPLIT_REQUIRES_MULTIPLE_ITEMS on API
      const createRes = await apiCtx.request.post('/api/v1/pos/orders', {
        headers,
        data: {
          orderType: 'DINE_IN',
          tableId: availTable!.id,
          items: [{ productId: simpleProd!.id, quantity: 1, modifiers: [] }],
        },
      });
      expect(createRes.status()).toBe(201);
      const created = (await createRes.json()) as { orderId: number };
      createdOrderIds.push(created.orderId);

      const splitKitchenRes = await apiCtx.request.post(
        `/api/v1/pos/orders/${created.orderId}/split-kitchen`,
        { headers, data: {} },
      );
      expect(splitKitchenRes.status()).toBe(200);

      const blockedSplitProv = await apiCtx.request.post(
        `/api/v1/pos/orders/${created.orderId}/split-provisional-bill`,
        { headers, data: { items: [] } },
      );
      // Even with a real orderItemId, 1-unit order must be rejected 409 POS_SPLIT_REQUIRES_MULTIPLE_ITEMS
      const detailRes = await apiCtx.request.get(`/api/v1/pos/orders/${created.orderId}`, {
        headers,
      });
      const detail = (await detailRes.json()) as {
        items: Array<{ id: number; quantity: number }>;
      };
      const itemId = detail.items[0]!.id;

      const blockedProvValidBody = await apiCtx.request.post(
        `/api/v1/pos/orders/${created.orderId}/split-provisional-bill`,
        { headers, data: { items: [{ orderItemId: itemId, quantity: 1 }] } },
      );
      expect(blockedProvValidBody.status()).toBe(409);
      expect(((await blockedProvValidBody.json()) as { code?: string }).code).toBe(
        'POS_SPLIT_REQUIRES_MULTIPLE_ITEMS',
      );
      expect([409, 422]).toContain(blockedSplitProv.status());

      const blockedSplitCheckout = await apiCtx.request.post(
        `/api/v1/pos/orders/${created.orderId}/split-checkout`,
        {
          headers,
          data: {
            items: [{ orderItemId: itemId, quantity: 1 }],
            paymentMethod: 'CASH',
            cashAmount: simpleProd!.price,
            transferAmount: 0,
            printReceipt: false,
          },
        },
      );
      expect(blockedSplitCheckout.status()).toBe(409);
      expect(((await blockedSplitCheckout.json()) as { code?: string }).code).toBe(
        'POS_SPLIT_REQUIRES_MULTIPLE_ITEMS',
      );

      // 2. Open real browser UI: login -> verify /pos 1-unit UI + tier-2 menu pill size -> smooth transition to /pos/touch -> customize touchBottomNav -> verify audit log
      const page = await uiCtx.newPage();
      const pageErrors: string[] = [];
      page.on('pageerror', (err) => pageErrors.push(err.message));

      // Enter through the protected URL so sign-in returns to POS within the same document.
      await page.goto('/pos', { waitUntil: 'domcontentloaded' });
      await expect(page).toHaveURL(/\/login$/);
      await page.locator('#login-username').fill('admin');
      await page.locator('#login-password').fill(process.env.E2E_TEST_PASSWORD ?? 'Password@123');
      const tableGridResponse = page.waitForResponse((response) =>
        new URL(response.url()).pathname === '/api/v1/pos/tables' &&
        response.request().method() === 'GET' && response.ok(),
      );
      await page.locator('button[type="submit"]').click();
      const forceBtn = page.getByTestId('confirm-force-login-btn');
      if (await forceBtn.isVisible({ timeout: 1500 }).catch(() => false)) {
        await forceBtn.click();
      }
      await expect(page).toHaveURL(/\/pos$/);
      await tableGridResponse;
      const documentTimeOrigin = await page.evaluate(() => performance.timeOrigin);

      await page.getByTestId(`table-card-${availTable!.id}`).click();
      await page.getByTestId('btn-provisional-bill').click();
      await expect(page.getByTestId('provisional-option-split')).toHaveCount(0);
      await page.keyboard.press('Escape');

      // Check Tier-2 menu pill height >= 31px on /pos
      await page.getByTestId('pos-tab-menu').click();
      const allPillBox = await page.getByTestId('pos-subcategory-pill-ALL').boundingBox();
      expect(allPillBox?.height ?? 0).toBeGreaterThanOrEqual(31);

      // Smoothly enter Touch mode -> open Touch Hub -> shortcut to TouchBottomNav settings -> save
      await page.getByTestId('pos-enter-touch-mode-btn').click();
      await expect(page).toHaveURL(/\/pos\/touch$/);
      await expect(page.locator('html')).toHaveAttribute('data-pos-touch', 'true');
      await expect(page.getByTestId('pos-mode-transition-overlay')).toHaveAttribute(
        'data-phase',
        'idle',
      );
      expect(await page.evaluate(() => performance.timeOrigin)).toBe(documentTimeOrigin);

      await page.getByTestId('touch-kiosk-menu-btn').click();
      await page.getByTestId('touch-sheet-action-exit').click();
      await expect(page).toHaveURL(/\/pos$/);
      await expect(page.getByTestId('pos-unified-screen')).toBeVisible();
      await expect(page.locator('html')).not.toHaveAttribute('data-pos-touch');
      await expect(page.getByTestId('pos-mode-transition-overlay')).toHaveAttribute('data-phase', 'idle');
      expect(await page.evaluate(() => performance.timeOrigin)).toBe(documentTimeOrigin);

      await page.getByTestId('pos-enter-touch-mode-btn').click();
      await expect(page).toHaveURL(/\/pos\/touch$/);
      await page.getByTestId('touch-bottom-nav-hub').click();
      await page.getByTestId('touch-hub-bottom-nav-btn').click();
      await expect(page).toHaveURL(/\/pos\/touch\/settings\?tab=nav&section=touch-bottom-nav/);
      await page.getByTestId('touch-nav-add-stock-status').click();
      await page.getByTestId('touch-nav-label-stock-status').fill('Hết món Smoke');
      await page.getByTestId('store-settings-save-btn').click();
      await expect(page.getByTestId('touch-bottom-nav-stock-status')).toContainText(
        'Hết món Smoke',
      );

      // Verify persisted via public store-settings and recorded in Audit Log
      const pubRes = await apiCtx.request.get('/api/v1/public/store-settings');
      expect(pubRes.ok()).toBeTruthy();
      const pub = PublicStoreSettingsResponseSchema.parse(await pubRes.json());
      expect(pub.touchBottomNav.extraPaths).toContain('/pos/touch/stock-status');
      expect(pub.touchBottomNav.labels['/pos/touch/stock-status']).toBe('Hết món Smoke');

      const auditRes = await apiCtx.request.get('/api/v1/audit-logs/SETTINGS?limit=5', {
        headers,
      });
      expect(auditRes.ok()).toBeTruthy();
      const auditBody = JSON.stringify(await auditRes.json());
      expect(auditBody).toContain('Thanh đáy POS cảm ứng');

      // Add 2nd unit -> verify split-checkout works -> remaining 1 unit blocked 409 -> checkout remaining
      const addItemRes = await apiCtx.request.patch(`/api/v1/pos/orders/${created.orderId}/items`, {
        headers,
        data: { addItems: [{ productId: simpleProd!.id, quantity: 1, modifiers: [] }] },
      });
      expect(addItemRes.ok()).toBeTruthy();

      const updatedDetail = (await (
        await apiCtx.request.get(`/api/v1/pos/orders/${created.orderId}`, { headers })
      ).json()) as { items: Array<{ id: number; quantity: number; kitchenStatus: string }> };
      const splitTarget = updatedDetail.items.find((i) => i.kitchenStatus !== 'CANCELLED')!;
      const validSplitRes = await apiCtx.request.post(
        `/api/v1/pos/orders/${created.orderId}/split-checkout`,
        {
          headers,
          data: {
            items: [{ orderItemId: splitTarget.id, quantity: 1 }],
            paymentMethod: 'CASH',
            cashAmount: simpleProd!.price,
            transferAmount: 0,
            printReceipt: false,
          },
        },
      );
      expect(validSplitRes.ok()).toBeTruthy();

      // Remaining 1 unit must now be blocked from split-checkout
      const afterSplitDetail = (await (
        await apiCtx.request.get(`/api/v1/pos/orders/${created.orderId}`, { headers })
      ).json()) as { items: Array<{ id: number; quantity: number; kitchenStatus: string }> };
      const remainingItem = afterSplitDetail.items.find((i) => i.kitchenStatus !== 'CANCELLED')!;
      const secondSplitBlocked = await apiCtx.request.post(
        `/api/v1/pos/orders/${created.orderId}/split-checkout`,
        {
          headers,
          data: {
            items: [{ orderItemId: remainingItem.id, quantity: 1 }],
            paymentMethod: 'CASH',
            cashAmount: simpleProd!.price,
            transferAmount: 0,
            printReceipt: false,
          },
        },
      );
      expect(secondSplitBlocked.status()).toBe(409);
      expect(((await secondSplitBlocked.json()) as { code?: string }).code).toBe(
        'POS_SPLIT_REQUIRES_MULTIPLE_ITEMS',
      );

      // Exit Touch mode smoothly back to Desktop
      await page.getByTestId('touch-subpage-exit-desktop').click();
      await expect(page).toHaveURL(/\/settings/);
      await expect(page.locator('html')).not.toHaveAttribute('data-pos-touch');
      await expect(page.getByTestId('pos-mode-transition-overlay')).toHaveAttribute('data-phase', 'idle');
      expect(await page.evaluate(() => performance.timeOrigin)).toBe(documentTimeOrigin);
      expect(pageErrors).toEqual([]);
    } finally {
      const headers = await loginRealStaff(apiCtx, resolvedBaseUrl, 'superadmin').catch(() => null);
      if (headers) {
        if (originalSettings) {
          const latestRes = await apiCtx.request.get('/api/v1/settings', { headers });
          if (latestRes.ok()) {
            const latest = PublicStoreSettingsResponseSchema.parse(await latestRes.json());
            await apiCtx.request
              .put('/api/v1/settings', {
                headers,
                data: asUpdateSettingsPayload({
                  ...originalSettings,
                  updatedAt: latest.updatedAt,
                }),
              })
              .catch(() => {});
          }
        }
        for (const oid of createdOrderIds) {
          await apiCtx.request
            .post(`/api/v1/pos/orders/${oid}/cancel`, {
              headers,
              data: { voidReason: 'Cleanup POS UX @real smoke test' },
            })
            .catch(() => {});
        }
      }
      await Promise.all([apiCtx.close(), uiCtx.close()]);
    }
  });
});
