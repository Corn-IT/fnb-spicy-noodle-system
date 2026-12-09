import type { Product, PublicMenuResponse } from '@fnb/shared';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';

async function loginRealStaffApi(context: BrowserContext, baseURL: string, username: string) {
  const res = await context.request.post('/api/v1/auth/login', {
    headers: { Origin: new URL(baseURL).origin },
    data: {
      username,
      password: process.env.E2E_TEST_PASSWORD ?? 'Password@123',
      force: true,
    },
  });
  expect(res.ok(), `API login (${username}) failed (${res.status()})`).toBeTruthy();
  const body = (await res.json()) as { accessToken: string };
  return {
    Authorization: `Bearer ${body.accessToken}`,
    Origin: new URL(baseURL).origin,
  };
}

async function loginViaUi(page: Page, baseURL: string, username: string) {
  await page.goto(`${baseURL}/login`, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#login-username')).toBeVisible();
  await page.locator('#login-username').fill(username);
  await page.locator('#login-password').fill(process.env.E2E_TEST_PASSWORD ?? 'Password@123');
  await page.locator('button[type="submit"]').click();
  const forceBtn = page.getByTestId('confirm-force-login-btn');
  if (await forceBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
    await forceBtn.click();
  }
  await page.waitForURL((url) => url.pathname !== '/login', { timeout: 15_000 });
}

test.describe('@real Menu Contiguous Sort Order (1..N) & Temporary Hidden State E2E', () => {
  test.skip(
    process.env.E2E_REAL_ISOLATED !== '1',
    'Requires an isolated seeded database and E2E_REAL_ISOLATED=1',
  );

  test('verifies contiguous 1..N sortOrder push/pull via Drawer & ↑/↓ and full hiding of Tạm ẩn across /menu, /pos, /pos/touch, /pos/touch/stock-status & QR', async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(180_000);
    const resolvedBaseUrl = baseURL ?? 'http://127.0.0.1:5174';
    const apiCtx = await browser.newContext({ baseURL: resolvedBaseUrl });
    const staffCtx = await browser.newContext({
      baseURL: resolvedBaseUrl,
      viewport: { width: 1366, height: 800 },
    });
    const guestCtx = await browser.newContext({
      baseURL: resolvedBaseUrl,
      viewport: { width: 390, height: 844 },
    });

    const createdIds: number[] = [];
    let initialCount = 0;

    try {
      // Single-Session: superadmin drives backend API assertions/cleanup; admin drives UI
      const headers = await loginRealStaffApi(apiCtx, resolvedBaseUrl, 'superadmin');

      const beforeRes = await apiCtx.request.get('/api/v1/menu/products', { headers });
      expect(beforeRes.ok()).toBeTruthy();
      const beforeProducts = (await beforeRes.json()) as Product[];
      initialCount = beforeProducts.length;
      expect(initialCount).toBeGreaterThanOrEqual(2);
      const originalFirstId = beforeProducts[0]!.id;

      const gridRes = await apiCtx.request.get('/api/v1/pos/tables', { headers });
      expect(gridRes.ok()).toBeTruthy();
      const gridJson = (await gridRes.json()) as {
        tables: Array<{ id: number; status: string; qrToken?: string }>;
      };
      const availTable = gridJson.tables.find((t) => t.status === 'AVAILABLE' && t.qrToken);
      expect(availTable?.qrToken).toBeTruthy();
      const qrToken = availTable!.qrToken!;

      // 1. Create 2 test products at positions 1 and 3 via real API -> shifts existing items cleanly
      const ts = Date.now();
      const createARes = await apiCtx.request.post('/api/v1/menu/products', {
        headers,
        data: {
          name: `E2E Thứ Tự A ${ts}`,
          station: 'BEP_NAU',
          price: 59000,
          isAvailable: true,
          isHidden: false,
          sortOrder: 1,
          comboItems: [],
          modifierGroups: [],
        },
      });
      expect(createARes.status()).toBe(201);
      const prodA = (await createARes.json()) as Product;
      createdIds.push(prodA.id);
      expect(prodA.sortOrder).toBe(1);

      const createBRes = await apiCtx.request.post('/api/v1/menu/products', {
        headers,
        data: {
          name: `E2E Thứ Tự B ${ts}`,
          station: 'BEP_NAU',
          price: 69000,
          isAvailable: true,
          isHidden: false,
          sortOrder: 3,
          comboItems: [],
          modifierGroups: [],
        },
      });
      expect(createBRes.status()).toBe(201);
      const prodB = (await createBRes.json()) as Product;
      createdIds.push(prodB.id);
      expect(prodB.sortOrder).toBe(3);

      // Verify contiguous 1..N in PostgreSQL after inserts
      const afterCreateRes = await apiCtx.request.get('/api/v1/menu/products', { headers });
      const afterCreate = (await afterCreateRes.json()) as Product[];
      expect(afterCreate.map((p) => p.sortOrder)).toEqual(
        Array.from({ length: initialCount + 2 }, (_, idx) => idx + 1),
      );
      expect(afterCreate.find((p) => p.id === originalFirstId)?.sortOrder).toBe(2);

      // 2. Open /menu in real browser -> edit B, verify Drawer shows "Thứ tự (1–N)" & exact value 3, move B -> 1
      const staffPage = await staffCtx.newPage();
      await loginViaUi(staffPage, resolvedBaseUrl, 'admin');
      await staffPage.goto(`${resolvedBaseUrl}/menu`, { waitUntil: 'domcontentloaded' });

      await expect(staffPage.getByTestId(`edit-product-btn-${prodB.id}`)).toBeVisible();
      await staffPage.getByTestId(`edit-product-btn-${prodB.id}`).click();
      await expect(staffPage.getByTestId('product-form-drawer')).toBeVisible();

      const sortInput = staffPage.getByTestId('product-sort-input');
      await expect(sortInput).toHaveValue('3');
      await expect(
        staffPage.getByText(`Thứ tự (1–${initialCount + 2})`),
      ).toBeVisible();

      await sortInput.fill('1');
      const saveWait = staffPage.waitForResponse(
        (res) =>
          res.url().includes(`/api/v1/menu/products/${prodB.id}`) &&
          res.request().method() === 'PUT',
      );
      await staffPage.getByTestId('save-product-submit-btn').click();
      const saveRes = await saveWait;
      expect(saveRes.status()).toBe(200);
      await expect(staffPage.getByTestId('product-form-drawer')).toBeHidden();

      // Confirm DB pushed B->1, A->2, originalFirst->3
      const afterMoveRes = await apiCtx.request.get('/api/v1/menu/products', { headers });
      const afterMove = (await afterMoveRes.json()) as Product[];
      expect(afterMove.find((p) => p.id === prodB.id)?.sortOrder).toBe(1);
      expect(afterMove.find((p) => p.id === prodA.id)?.sortOrder).toBe(2);
      expect(afterMove.find((p) => p.id === originalFirstId)?.sortOrder).toBe(3);

      // Re-open Drawer on B -> must show 1 (not 0 or stale)
      await staffPage.getByTestId(`edit-product-btn-${prodB.id}`).click();
      await expect(staffPage.getByTestId('product-sort-input')).toHaveValue('1');
      await staffPage.getByRole('button', { name: 'Huỷ bỏ' }).click();
      await expect(staffPage.getByTestId('product-form-drawer')).toBeHidden();

      // 3. Use quick ↓ and ↑ buttons on /menu table
      const downWait = staffPage.waitForResponse(
        (res) =>
          res.url().includes(`/api/v1/menu/products/${prodB.id}`) &&
          res.request().method() === 'PUT',
      );
      await staffPage.getByTestId(`move-product-down-${prodB.id}`).click();
      expect((await downWait).status()).toBe(200);

      const afterDownRes = await apiCtx.request.get('/api/v1/menu/products', { headers });
      const afterDown = (await afterDownRes.json()) as Product[];
      expect(afterDown.find((p) => p.id === prodB.id)?.sortOrder).toBe(2);
      expect(afterDown.find((p) => p.id === prodA.id)?.sortOrder).toBe(1);

      const upWait = staffPage.waitForResponse(
        (res) =>
          res.url().includes(`/api/v1/menu/products/${prodB.id}`) &&
          res.request().method() === 'PUT',
      );
      await staffPage.getByTestId(`move-product-up-${prodB.id}`).click();
      expect((await upWait).status()).toBe(200);

      // 4. Switch B to "Tạm ẩn" via Drawer
      await staffPage.getByTestId(`edit-product-btn-${prodB.id}`).click();
      await expect(staffPage.getByTestId('product-form-drawer')).toBeVisible();
      await staffPage.getByTestId('product-status-option-HIDDEN').click();
      const hideWait = staffPage.waitForResponse(
        (res) =>
          res.url().includes(`/api/v1/menu/products/${prodB.id}`) &&
          res.request().method() === 'PUT',
      );
      await staffPage.getByTestId('save-product-submit-btn').click();
      expect((await hideWait).status()).toBe(200);
      await expect(staffPage.getByTestId('product-form-drawer')).toBeHidden();

      const statusBadge = staffPage.getByTestId(`product-status-toggle-${prodB.id}`);
      await expect(statusBadge).toContainText('Tạm ẩn');

      // Clicking "Tạm ẩn" badge opens Drawer (does NOT toggle status on click)
      await statusBadge.click();
      await expect(staffPage.getByTestId('product-form-drawer')).toBeVisible();
      await staffPage.getByRole('button', { name: 'Huỷ bỏ' }).click();
      await expect(staffPage.getByTestId('product-form-drawer')).toBeHidden();

      // 5. Verify B is completely hidden on /pos, /pos/touch, /pos/touch/stock-status, and QR guest
      await staffPage.goto(`${resolvedBaseUrl}/pos`, { waitUntil: 'domcontentloaded' });
      await staffPage.getByTestId(`table-card-${availTable!.id}`).click();
      await expect(staffPage.getByTestId(`pos-menu-product-${prodA.id}`)).toBeVisible();
      await expect(staffPage.getByTestId(`pos-menu-product-${prodB.id}`)).toHaveCount(0);

      await staffPage.goto(`${resolvedBaseUrl}/pos/touch`, { waitUntil: 'domcontentloaded' });
      await staffPage.getByTestId(`touch-table-card-${availTable!.id}`).click();
      await expect(staffPage.getByTestId(`touch-product-${prodA.id}`)).toBeVisible();
      await expect(staffPage.getByTestId(`touch-product-${prodB.id}`)).toHaveCount(0);

      await staffPage.goto(`${resolvedBaseUrl}/pos/touch/stock-status`, {
        waitUntil: 'domcontentloaded',
      });
      await expect(staffPage.getByTestId(`touch-stock-card-${prodA.id}`)).toBeVisible();
      await expect(staffPage.getByTestId(`touch-stock-card-${prodB.id}`)).toHaveCount(0);

      // Guest QR public menu API + UI + blocked order creation
      const pubRes = await guestCtx.request.get(
        `/api/v1/public/menu?token=${encodeURIComponent(qrToken)}`,
      );
      expect(pubRes.ok()).toBeTruthy();
      const pubMenu = (await pubRes.json()) as PublicMenuResponse;
      expect(pubMenu.products.some((p) => p.id === prodA.id)).toBe(true);
      expect(pubMenu.products.some((p) => p.id === prodB.id)).toBe(false);

      const guestPage = await guestCtx.newPage();
      await guestPage.goto(`${resolvedBaseUrl}/q/${qrToken}`, { waitUntil: 'domcontentloaded' });
      await expect(guestPage.getByTestId(`qr-product-card-${prodA.id}`)).toBeVisible();
      await expect(guestPage.getByTestId(`qr-product-card-${prodB.id}`)).toHaveCount(0);

      const blockedOrderRes = await guestCtx.request.post('/api/v1/public/orders/qr', {
        data: {
          qrToken,
          items: [{ productId: prodB.id, quantity: 1, modifiers: [] }],
        },
      });
      expect(blockedOrderRes.status()).toBe(404);
    } finally {
      const headers = await loginRealStaffApi(apiCtx, resolvedBaseUrl, 'superadmin').catch(
        () => null,
      );
      if (headers) {
        for (const id of createdIds) {
          await apiCtx.request
            .delete(`/api/v1/menu/products/${id}`, { headers })
            .catch(() => {});
        }
        if (initialCount > 0) {
          const finalRes = await apiCtx.request
            .get('/api/v1/menu/products', { headers })
            .catch(() => null);
          if (finalRes && finalRes.ok()) {
            const finalProducts = (await finalRes.json()) as Product[];
            expect(finalProducts.map((p) => p.sortOrder)).toEqual(
              Array.from({ length: initialCount }, (_, idx) => idx + 1),
            );
          }
        }
      }
      await Promise.all([apiCtx.close(), staffCtx.close(), guestCtx.close()]);
    }
  });
});
