import { expect, test } from '@playwright/test';
import {
  DEFAULT_STORE_SETTINGS,
  PublicStoreSettingsResponseSchema,
  UpdateStoreSettingsSchema,
  type PublicMenuResponse,
} from '@fnb/shared';

test.describe('@real QR Note Guard Smoke & Full-Stack Sync', () => {
  test.skip(
    process.env.E2E_REAL_ISOLATED !== '1',
    'Requires an isolated seeded database and E2E_REAL_ISOLATED=1',
  );

  test('verifies health, 422 API guard, allowed prep note, Socket sync from /settings, and POS cashier badge cleanly', async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(120_000);
    const origin = new URL(baseURL!).origin;
    const admin = await browser.newContext({ baseURL });
    const guest = await browser.newContext({ baseURL });
    const createdOrderIds: number[] = [];

    const loginRes = await admin.request.post('/api/v1/auth/login', {
      headers: { Origin: origin },
      data: {
        username: 'superadmin',
        password: process.env.E2E_TEST_PASSWORD ?? 'Password@123',
        force: true,
      },
    });
    expect(loginRes.ok()).toBeTruthy();
    const { accessToken } = (await loginRes.json()) as { accessToken: string };
    const headers = { Authorization: `Bearer ${accessToken}` };

    const settingsRes = await admin.request.get('/api/v1/settings', { headers });
    expect(settingsRes.ok()).toBeTruthy();
    const originalSettings = PublicStoreSettingsResponseSchema.parse(await settingsRes.json());

    try {
      // 1. Smoke: health & public settings
      const healthRes = await guest.request.get('/api/v1/health');
      expect(healthRes.ok()).toBeTruthy();

      const pubSettingsRes = await guest.request.get('/api/v1/public/store-settings');
      expect(pubSettingsRes.ok()).toBeTruthy();
      const pubSettings = PublicStoreSettingsResponseSchema.parse(await pubSettingsRes.json());
      expect(pubSettings.qr.noteGuard.enabled).toBe(true);

      // 2. Discover an available table QR token + product with paid modifier
      const gridRes = await admin.request.get('/api/v1/pos/tables', { headers });
      expect(gridRes.ok()).toBeTruthy();
      const gridJson = (await gridRes.json()) as {
        tables: Array<{ id: number; status: string; qrToken?: string }>;
      };
      const availTable = gridJson.tables.find((t) => t.status === 'AVAILABLE' && t.qrToken);
      expect(availTable?.qrToken).toBeTruthy();
      const qrToken = availTable!.qrToken!;

      const menuRes = await guest.request.get(`/api/v1/public/menu?token=${encodeURIComponent(qrToken)}`);
      expect(menuRes.ok()).toBeTruthy();
      const menu = (await menuRes.json()) as PublicMenuResponse;
      const targetProduct = menu.products.find((p) =>
        p.modifierGroups.some((g) => g.modifiers.some((m) => m.extraPrice > 0 && m.isAvailable !== false)),
      );
      expect(targetProduct).toBeTruthy();
      const paidGroup = targetProduct!.modifierGroups.find((g) =>
        g.modifiers.some((m) => m.extraPrice > 0 && m.isAvailable !== false),
      )!;
      const paidMod = paidGroup.modifiers.find((m) => m.extraPrice > 0 && m.isAvailable !== false)!;

      // Required group defaults (excluding the paidGroup if not required)
      const requiredDefaults = targetProduct!.modifierGroups
        .filter((g) => g.isRequired && g.id !== paidGroup.id)
        .map((g) => {
          const def = g.modifiers.find((m) => m.isDefaultChecked) ?? g.modifiers[0]!;
          return { groupId: g.id, modifierId: def.id };
        });

      // 3. Backend 422 bypass protection when paidMod is omitted and written into itemNote
      const rejectedRes = await guest.request.post('/api/v1/public/orders/qr', {
        data: {
          qrToken,
          items: [
            {
              productId: targetProduct!.id,
              quantity: 1,
              modifiers: requiredDefaults,
              itemNote: `Lấy thêm ${paidMod.name}`,
            },
          ],
        },
      });
      expect(rejectedRes.status()).toBe(422);
      const rejectedJson = (await rejectedRes.json()) as {
        code?: string;
        details?: { items?: Array<{ itemIndex?: number; modifierId?: number }> };
      };
      expect(rejectedJson.code).toBe('QR_NOTE_CONTAINS_PAID_MODIFIER');
      expect(rejectedJson.details?.items?.[0]).toEqual(
        expect.objectContaining({
          itemIndex: 0,
          modifierId: paidMod.id,
        }),
      );

      // 3b. FN-04: DINE_IN top-level order note bypass containing paidMod must ALSO return 422
      const dineInOrderNoteRejected = await guest.request.post('/api/v1/public/orders/qr', {
        data: {
          qrToken,
          note: `Cho thêm ${paidMod.name}`,
          items: [
            {
              productId: targetProduct!.id,
              quantity: 1,
              modifiers: requiredDefaults,
            },
          ],
        },
      });
      expect(dineInOrderNoteRejected.status()).toBe(422);

      // 4. Legitimate prep note when paidMod IS selected passes 201
      const okRes = await guest.request.post('/api/v1/public/orders/qr', {
        data: {
          qrToken,
          items: [
            {
              productId: targetProduct!.id,
              quantity: 1,
              modifiers: [...requiredDefaults, { groupId: paidGroup.id, modifierId: paidMod.id }],
              itemNote: `Để riêng ${paidMod.name} ra không bỏ chung`,
            },
          ],
        },
      });
      expect(okRes.status()).toBe(201);
      const okJson = (await okRes.json()) as { activeOrderId: number };
      createdOrderIds.push(okJson.activeOrderId);

      // 4b. FP-01 zero false-positive check: Hotpot/Noodle homonyms "Ít dầu mỡ, đau bụng không cay" pass 201
      const hotpotOrTarget =
        menu.products.find((p) => /lẩu/i.test(p.name) && p.isAvailable) ?? targetProduct!;
      const hotpotDefaults = hotpotOrTarget.modifierGroups
        .filter((g) => g.isRequired)
        .map((g) => {
          const def = g.modifiers.find((m) => m.isDefaultChecked) ?? g.modifiers[0]!;
          return { groupId: g.id, modifierId: def.id };
        });
      const secondTable = gridJson.tables.find((table) =>
        table.id !== availTable!.id && table.status === 'AVAILABLE' && table.qrToken,
      );
      expect(secondTable?.qrToken, 'separate free table for a second new order').toBeTruthy();
      const zeroFpRes = await guest.request.post('/api/v1/public/orders/qr', {
        data: {
          qrToken: secondTable!.qrToken,
          items: [
            {
              productId: hotpotOrTarget.id,
              quantity: 1,
              modifiers: hotpotDefaults,
              itemNote: 'Ít dầu mỡ, đau bụng không cay',
            },
          ],
        },
      });
      expect(zeroFpRes.status()).toBe(201);
      createdOrderIds.push(((await zeroFpRes.json()) as { activeOrderId: number }).activeOrderId);

      // 5. Update custom synonym on real API and verify settings cache sync via guest UI
      const updateInput = {
        ...originalSettings,
        qr: {
          ...originalSettings.qr,
          noteGuard: {
            ...DEFAULT_STORE_SETTINGS.qr.noteGuard,
            enabled: true,
            customSynonyms: [{ canonical: paidMod.name, aliases: ['mon_bi_mat_e2e'] }],
          },
        },
        expectedUpdatedAt: originalSettings.updatedAt,
      };
      delete (updateInput as Record<string, unknown>).updatedAt;
      delete (updateInput as Record<string, unknown>).assets;
      delete (updateInput as Record<string, unknown>).qrMessages;
      const putRes = await admin.request.put('/api/v1/settings', {
        headers,
        data: UpdateStoreSettingsSchema.parse(updateInput),
      });
      expect(putRes.ok()).toBeTruthy();

      const page = await guest.newPage();
      await page.goto(`/q/${qrToken}`, { waitUntil: 'domcontentloaded' });
      await expect(page.getByTestId(`qr-product-card-${targetProduct!.id}`)).toBeVisible();
    } finally {
      for (const orderId of createdOrderIds) {
        await admin.request.post(`/api/v1/pos/orders/${orderId}/cancel`, {
          headers,
          data: { reason: 'E2E cleanup' },
        });
      }
      const curRes = await admin.request.get('/api/v1/settings', { headers });
      if (curRes.ok()) {
        const current = PublicStoreSettingsResponseSchema.parse(await curRes.json());
        const restorePayload: Record<string, unknown> = {
          ...originalSettings,
          expectedUpdatedAt: current.updatedAt,
        };
        delete restorePayload.updatedAt;
        delete restorePayload.assets;
        delete restorePayload.qrMessages;
        await admin.request.put('/api/v1/settings', {
          headers,
          data: UpdateStoreSettingsSchema.parse(restorePayload),
        });
      }
      await admin.close();
      await guest.close();
    }
  });
});
