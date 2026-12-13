import { ErrorCodes, type Product, type PublicMenuResponse } from '@fnb/shared';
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

test.describe('@real Menu Modifier ID Preservation, Out-of-Stock Visibility & Order Rejection Smoke', () => {
  test.skip(
    process.env.E2E_REAL_ISOLATED !== '1',
    'Requires an isolated seeded database and E2E_REAL_ISOLATED=1',
  );

  test('persists modifier IDs on PUT, shows out-of-stock products, and rejects orders for them', async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(120_000);
    const resolvedBaseUrl = baseURL ?? 'http://127.0.0.1:5174';
    const admin = await browser.newContext({ baseURL: resolvedBaseUrl });
    const guest = await browser.newContext({ baseURL: resolvedBaseUrl });
    let createdProductId: number | null = null;

    try {
      const headers = await loginRealAdmin(admin, resolvedBaseUrl);

      const gridRes = await admin.request.get('/api/v1/pos/tables', { headers });
      expect(gridRes.ok()).toBeTruthy();
      const gridJson = (await gridRes.json()) as {
        tables: Array<{ id: number; status: string; qrToken?: string }>;
      };
      const availTable = gridJson.tables.find((t) => t.status === 'AVAILABLE' && t.qrToken);
      expect(availTable?.qrToken).toBeTruthy();
      const qrToken = availTable!.qrToken!;

      // 1. Create product with SINGLE + SUBSTITUTION groups via real backend + PostgreSQL
      const createRes = await admin.request.post('/api/v1/menu/products', {
        headers,
        data: {
          name: `Mì Smoke E2E ${Date.now()}`,
          station: 'BEP_NAU',
          price: 69000,
          isAvailable: true,
          sortOrder: 99,
          comboItems: [],
          modifierGroups: [
            {
              name: 'Cấp cay Smoke',
              isRequired: true,
              maxSelect: 1,
              isAutoSelect: false,
              allowSubstitution: false,
              allowQuantity: false,
              modifiers: [
                { name: 'Cấp 1', extraPrice: 0, isDefaultChecked: true, isAvailable: true },
                { name: 'Cấp 3', extraPrice: 0, isDefaultChecked: false, isAvailable: true },
              ],
            },
            {
              name: 'Nhân chính Smoke',
              isRequired: false,
              maxSelect: 2,
              isAutoSelect: true,
              allowSubstitution: true,
              allowQuantity: false,
              modifiers: [
                {
                  name: 'Tôm',
                  extraPrice: 0,
                  isDefaultChecked: true,
                  isAvailable: true,
                  defaultSubstituteName: 'Mực',
                  allowedSubstituteNames: ['Mực'],
                },
                {
                  name: 'Mực',
                  extraPrice: 0,
                  isDefaultChecked: true,
                  isAvailable: true,
                  defaultSubstituteName: 'Tôm',
                  allowedSubstituteNames: ['Tôm'],
                },
              ],
            },
          ],
        },
      });
      expect(createRes.status()).toBe(201);
      const created = (await createRes.json()) as Product;
      createdProductId = created.id;
      const g0 = created.modifierGroups[0]!;
      const g1 = created.modifierGroups[1]!;

      // 2. PUT update preserving IDs while swapping group order & renaming Cấp 1 -> Cấp 1 Nhẹ
      const updateRes = await admin.request.put(`/api/v1/menu/products/${createdProductId}`, {
        headers,
        data: {
          modifierGroups: [
            {
              id: g1.id,
              name: g1.name,
              isRequired: false,
              maxSelect: 2,
              isAutoSelect: true,
              allowSubstitution: true,
              allowQuantity: false,
              modifiers: g1.modifiers.map((m) => ({
                id: m.id,
                name: m.name,
                extraPrice: 0,
                isDefaultChecked: true,
                isAvailable: true,
                defaultSubstituteName: m.defaultSubstituteName,
                allowedSubstituteNames: m.allowedSubstituteNames,
              })),
            },
            {
              id: g0.id,
              name: g0.name,
              isRequired: true,
              maxSelect: 1,
              isAutoSelect: false,
              allowSubstitution: false,
              allowQuantity: false,
              modifiers: [
                {
                  id: g0.modifiers[0]!.id,
                  name: 'Cấp 1 Nhẹ',
                  extraPrice: 0,
                  isDefaultChecked: true,
                  isAvailable: true,
                },
                {
                  id: g0.modifiers[1]!.id,
                  name: g0.modifiers[1]!.name,
                  extraPrice: 0,
                  isDefaultChecked: false,
                  isAvailable: true,
                },
              ],
            },
          ],
        },
      });
      expect(updateRes.status()).toBe(200);
      const updated = (await updateRes.json()) as Product;
      expect(updated.modifierGroups[0]!.id).toBe(g1.id);
      expect(updated.modifierGroups[1]!.id).toBe(g0.id);
      expect(updated.modifierGroups[1]!.modifiers[0]!.id).toBe(g0.modifiers[0]!.id);
      expect(updated.modifierGroups[1]!.modifiers[0]!.name).toBe('Cấp 1 Nhẹ');

      // 3. Verify the public badge and check the product-availability error on submit.
      const oosRes = await admin.request.put(`/api/v1/menu/products/${createdProductId}`, {
        headers,
        data: { isAvailable: false },
      });
      expect(oosRes.status()).toBe(200);

      const pubMenuRes = await guest.request.get(
        `/api/v1/public/menu?token=${encodeURIComponent(qrToken)}`,
      );
      expect(pubMenuRes.ok()).toBeTruthy();
      const pubMenu = (await pubMenuRes.json()) as PublicMenuResponse;
      const fetchedProd = pubMenu.products.find((p) => p.id === createdProductId);
      expect(fetchedProd).toBeTruthy();
      expect(fetchedProd!.isAvailable).toBe(false);

      const guestPage = await guest.newPage();
      await guestPage.setViewportSize({ width: 390, height: 844 });
      for (const prefix of ['/q', '/qr']) {
        await guestPage.goto(`${prefix}/${qrToken}`, { waitUntil: 'domcontentloaded' });
        await expect(guestPage.getByTestId(`qr-product-card-${createdProductId}`)).toHaveAttribute(
          'data-orderable',
          'false',
        );
        await expect(guestPage.getByTestId(`qr-product-out-of-stock-${createdProductId}`)).toHaveText(
          'Tạm hết',
        );
      }

      const items = [{ productId: createdProductId, quantity: 1, modifiers: [] }];
      const submitQr = () => guest.request.post('/api/v1/public/orders/qr', {
        data: { qrToken, items },
      });
      const submitPos = () => admin.request.post('/api/v1/pos/orders', {
        headers,
        data: { orderType: 'TAKEAWAY', items },
      });
      for (const submit of [submitQr, submitPos]) {
        const response = await submit();
        expect(response.status()).toBe(422);
        expect(await response.json()).toMatchObject({
          code: ErrorCodes.VALIDATION_FAILED,
          message: expect.stringContaining(`${created.name}" đang tạm hết`),
        });
      }

      const hidden = await admin.request.put(`/api/v1/menu/products/${createdProductId}`, {
        headers,
        data: { isHidden: true },
      });
      expect(hidden.status()).toBe(200);
      await guestPage.reload({ waitUntil: 'domcontentloaded' });
      await expect(guestPage.getByTestId('qr-product-grid')).toBeVisible();
      await expect(guestPage.getByTestId(`qr-product-card-${createdProductId}`)).toHaveCount(0);

      for (const submit of [submitQr, submitPos]) {
        const response = await submit();
        expect(response.status()).toBe(404);
        expect(await response.json()).toMatchObject({
          message: expect.stringContaining('không tồn tại hoặc đang tạm ẩn'),
        });
      }
    } finally {
      if (createdProductId !== null) {
        const headers = await loginRealAdmin(admin, resolvedBaseUrl).catch(() => null);
        if (headers) {
          await admin.request
            .delete(`/api/v1/menu/products/${createdProductId}`, { headers })
            .catch(() => {});
        }
      }
      await Promise.all([admin.close(), guest.close()]);
    }
  });
});
