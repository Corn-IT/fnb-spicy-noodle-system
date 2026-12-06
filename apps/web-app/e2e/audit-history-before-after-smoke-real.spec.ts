import { createHmac } from 'node:crypto';
import {
  PublicStoreSettingsResponseSchema,
  UpdateStoreSettingsSchema,
} from '@fnb/shared';
import { expect, test, type BrowserContext } from '@playwright/test';

// Explicit opt-in: this suite mutates real isolated DB records across MENU, POS, DISCOUNTS, SETTINGS, EMPLOYEES and cleans up afterwards.
test.describe('@real Audit History Before/After Smoke (All Modules & RBAC)', () => {
  test.skip(
    process.env.E2E_REAL_ISOLATED !== '1',
    'Requires an isolated seeded database and E2E_REAL_ISOLATED=1',
  );

  test('records real v2 Before/After audit snapshots, syncs SETTINGS action filter, opens Dashboard detail modal, and masks EMPLOYEES for non-editors', async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(240_000);
    const origin = new URL(baseURL!).origin;
    const contexts: BrowserContext[] = [];
    const adminSeed = process.env.E2E_TEST_SUPERADMIN_TOTP_KEY_HEX;
    let previousTotpStep = -1;

    const freshTotpCode = async () => {
      if (!adminSeed) return undefined;
      const stepInterval = 30_000;
      const wait = (previousTotpStep + 1) * stepInterval - Date.now();
      if (wait > 0) await new Promise<void>((resolve) => setTimeout(resolve, wait + 100));
      previousTotpStep = Math.floor(Date.now() / stepInterval);
      const counter = Buffer.alloc(8);
      counter.writeBigUInt64BE(BigInt(previousTotpStep));
      const hash = createHmac('sha1', Buffer.from(adminSeed, 'hex')).update(counter).digest();
      const offset = hash.at(-1)! & 0xf;
      const value = (hash.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
      return String(value).padStart(6, '0');
    };

    const makeContext = async () => {
      const ctx = await browser.newContext({
        baseURL,
        ignoreHTTPSErrors: process.env.E2E_REAL_SELF_SIGNED === '1' && new URL(baseURL!).hostname === '127.0.0.1',
      });
      contexts.push(ctx);
      return ctx;
    };

    const login = async (ctx: BrowserContext, username: string) => {
      const totpCode = username === 'superadmin' ? await freshTotpCode() : undefined;
      const res = await ctx.request.post('/api/v1/auth/login', {
        headers: { Origin: origin },
        data: {
          username,
          password: process.env.E2E_TEST_PASSWORD ?? 'Password@123',
          force: true,
          totpCode,
        },
      });
      expect(res.ok(), `login failed for ${username}: ${res.status()}`).toBeTruthy();
      return (await res.json()) as { accessToken: string };
    };

    const superAdminCtx = await makeContext();
    const adminViewCtx = await makeContext();
    const superSession = await login(superAdminCtx, 'superadmin');
    await login(adminViewCtx, 'adminview');

    const superHeaders = { Authorization: `Bearer ${superSession.accessToken}` };

    // Read originals to restore in finally
    const settingsRes = await superAdminCtx.request.get('/api/v1/settings', { headers: superHeaders });
    expect(settingsRes.ok()).toBeTruthy();
    const originalSettings = PublicStoreSettingsResponseSchema.parse(await settingsRes.json());

    let createdProductId: number | null = null;
    let createdDiscountId: number | null = null;
    let editedEmployeeOriginal: {
      id: number;
      fullName: string;
      shortName: string;
      note: string | null;
    } | null = null;

    try {
      // 1. Verify Health
      const health = await superAdminCtx.request.get('/api/v1/health');
      expect(health.ok()).toBeTruthy();

      // 2. MENU: create & update product -> inspect Before/After popup on /menu
      const createProdRes = await superAdminCtx.request.post('/api/v1/menu/products', {
        headers: superHeaders,
        data: {
          name: 'Mì Cay Smoke Audit Ban Đầu',
          price: 49000,
          station: 'BEP_NAU',
          isAvailable: true,
          sortOrder: 99,
          comboItems: [],
        },
      });
      expect(createProdRes.ok(), await createProdRes.text()).toBeTruthy();
      const createdProd = (await createProdRes.json()) as { id: number };
      createdProductId = createdProd.id;

      const updateProdRes = await superAdminCtx.request.put(`/api/v1/menu/products/${createdProductId}`, {
        headers: superHeaders,
        data: {
          name: 'Mì Cay Smoke Audit Sau Sửa',
          price: 55000,
          station: 'BEP_NAU',
          isAvailable: false,
          sortOrder: 99,
          comboItems: [],
        },
      });
      expect(updateProdRes.ok(), await updateProdRes.text()).toBeTruthy();

      const adminPage = await superAdminCtx.newPage();
      await adminPage.goto('/menu');
      await adminPage.getByRole('button', { name: /^Lịch sử thao tác$/ }).click();
      await expect(adminPage.getByTestId('audit-record-list')).toBeVisible();
      await adminPage.getByRole('button', { name: 'Xem chi tiết' }).first().click();

      const menuDetail = adminPage.getByRole('dialog', { name: 'Chi tiết thao tác', exact: true });
      await expect(menuDetail).toContainText('Mì Cay Smoke Audit Ban Đầu');
      await expect(menuDetail).toContainText('Mì Cay Smoke Audit Sau Sửa');
      await expect(menuDetail).toContainText('49.000đ');
      await expect(menuDetail).toContainText('55.000đ');
      await adminPage.keyboard.press('Escape');
      await expect(menuDetail).toBeHidden();
      await adminPage.getByRole('button', { name: 'Đóng ngăn kéo' }).click();

      // 3. POS: create order on available table -> split-kitchen -> apply manual discount -> cancel with reason
      const gridRes = await superAdminCtx.request.get('/api/v1/pos/tables', { headers: superHeaders });
      expect(gridRes.ok()).toBeTruthy();
      const grid = (await gridRes.json()) as { tables: Array<{ id: number; status: string; label: string }> };
      const availTable = grid.tables.find((t) => t.status === 'AVAILABLE');
      expect(availTable).toBeTruthy();

      const menuListRes = await superAdminCtx.request.get('/api/v1/menu/products', { headers: superHeaders });
      const menuList = (await menuListRes.json()) as Array<{
        id: number;
        isAvailable: boolean;
        station: string;
        modifierGroups?: Array<{
          id: number;
          isRequired: boolean;
          modifiers: Array<{ id: number; isDefaultChecked?: boolean; isAvailable?: boolean }>;
        }>;
      }>;
      const sampleProd = menuList.find((p) => p.isAvailable && p.id !== createdProductId) ?? menuList[0]!;
      const requiredModifiers = (sampleProd.modifierGroups ?? [])
        .filter((g) => g.isRequired)
        .map((g) => {
          const mod = g.modifiers.find((m) => m.isDefaultChecked && m.isAvailable !== false)
            ?? g.modifiers.find((m) => m.isAvailable !== false)
            ?? g.modifiers[0]!;
          return { groupId: g.id, modifierId: mod.id };
        });

      const createOrderRes = await superAdminCtx.request.post('/api/v1/pos/orders', {
        headers: superHeaders,
        data: {
          orderType: 'DINE_IN',
          tableId: availTable!.id,
          items: [{ productId: sampleProd.id, quantity: 2, modifiers: requiredModifiers }],
          note: 'Đơn smoke audit Before/After',
        },
      });
      expect(createOrderRes.ok(), await createOrderRes.text()).toBeTruthy();
      const createdOrder = (await createOrderRes.json()) as { orderId?: number; id?: number };
      const orderId = createdOrder.orderId ?? createdOrder.id!;

      const splitRes = await superAdminCtx.request.post(`/api/v1/pos/orders/${orderId}/split-kitchen`, {
        headers: superHeaders,
      });
      expect(splitRes.ok(), await splitRes.text()).toBeTruthy();

      const discOrderRes = await superAdminCtx.request.post(`/api/v1/pos/orders/${orderId}/discount`, {
        headers: superHeaders,
        data: {
          manual: {
            valueType: 'FIXED',
            value: 10000,
            reason: 'Smoke test giảm giá 10k',
          },
        },
      });
      expect(discOrderRes.ok(), await discOrderRes.text()).toBeTruthy();

      const cancelRes = await superAdminCtx.request.post(`/api/v1/pos/orders/${orderId}/cancel`, {
        headers: superHeaders,
        data: {
          voidReason: 'Smoke test huỷ đơn kiểm tra Before/After audit log',
        },
      });
      expect(cancelRes.ok(), await cancelRes.text()).toBeTruthy();

      await adminPage.goto('/pos');
      await adminPage.getByRole('button', { name: /^Lịch sử(?: thao tác)?$/ }).click();
      await expect(adminPage.getByTestId('audit-record-list')).toBeVisible();
      await adminPage.getByRole('button', { name: 'Xem chi tiết' }).first().click();

      const posDetail = adminPage.getByRole('dialog', { name: 'Chi tiết thao tác', exact: true });
      await expect(posDetail).toContainText('Đang phục vụ');
      await expect(posDetail).toContainText('Đã huỷ');
      await expect(posDetail).toContainText('Smoke test huỷ đơn kiểm tra Before/After audit log');
      await adminPage.keyboard.press('Escape');
      await expect(posDetail).toBeHidden();
      await adminPage.getByRole('button', { name: 'Đóng ngăn kéo' }).click();

      // 4. DISCOUNTS: create & toggle -> inspect Before/After popup on /discounts
      const uniqueCode = `SMOKE${String(Date.now()).slice(-6)}`;
      const createDiscRes = await superAdminCtx.request.post('/api/v1/discounts', {
        headers: superHeaders,
        data: {
          code: uniqueCode,
          name: 'KM Smoke Audit Ban Đầu',
          valueType: 'PERCENT',
          value: 10,
          scope: 'ORDER',
          targetCategoryIds: [],
          targetProductIds: [],
          activeWeekdays: [],
          isActive: true,
        },
      });
      expect(createDiscRes.ok(), await createDiscRes.text()).toBeTruthy();
      const createdDisc = (await createDiscRes.json()) as { id: number };
      createdDiscountId = createdDisc.id;

      const toggleDiscRes = await superAdminCtx.request.patch(`/api/v1/discounts/${createdDiscountId}/status`, {
        headers: superHeaders,
        data: { isActive: false },
      });
      expect(toggleDiscRes.ok(), await toggleDiscRes.text()).toBeTruthy();

      await adminPage.goto('/discounts');
      await adminPage.getByRole('button', { name: /^Lịch sử giảm giá$/ }).click();
      await adminPage.getByRole('button', { name: 'Xem chi tiết' }).first().click();
      const discDetail = adminPage.getByRole('dialog', { name: 'Chi tiết thao tác', exact: true });
      await expect(discDetail).toContainText(uniqueCode);
      await expect(discDetail).toContainText('Đang bật');
      await expect(discDetail).toContainText('Tạm ngưng');
      await adminPage.keyboard.press('Escape');
      await adminPage.getByRole('button', { name: 'Đóng ngăn kéo' }).click();

      // 5. SETTINGS: update settings -> verify Before/After + synced action filter "Cập nhật cấu hình"
      const inputCopy = { ...originalSettings } as Record<string, unknown>;
      delete inputCopy.updatedAt;
      delete inputCopy.assets;
      delete inputCopy.qrMessages;
      const updateSettingsPayload = UpdateStoreSettingsSchema.parse({
        ...inputCopy,
        storeName: `${originalSettings.storeName} Smoke`,
        expectedUpdatedAt: originalSettings.updatedAt,
      });
      const putSettingsRes = await superAdminCtx.request.put('/api/v1/settings', {
        headers: superHeaders,
        data: updateSettingsPayload,
      });
      expect(putSettingsRes.ok(), await putSettingsRes.text()).toBeTruthy();

      await adminPage.goto('/settings');
      await adminPage.getByRole('button', { name: /^Lịch sử thao tác$/ }).click();
      await adminPage.getByRole('combobox').click();
      await expect(adminPage.getByRole('option', { name: 'Cập nhật cấu hình' })).toBeVisible();
      await adminPage.getByRole('option', { name: 'Cập nhật cấu hình' }).click();
      await expect(adminPage.getByRole('button', { name: 'Xem chi tiết' }).first()).toBeVisible();
      await adminPage.getByRole('button', { name: 'Xem chi tiết' }).first().click();

      const settingsDetail = adminPage.getByRole('dialog', { name: 'Chi tiết thao tác', exact: true });
      await expect(settingsDetail).toContainText(originalSettings.storeName);
      await expect(settingsDetail).toContainText(`${originalSettings.storeName} Smoke`);
      await adminPage.keyboard.press('Escape');
      await adminPage.getByRole('button', { name: 'Đóng ngăn kéo' }).click();

      // 6. DASHBOARD: open recent audit logs into Chi tiết thao tác modal (verify clean EVENT + Before/After entries)
      await adminPage.goto('/dashboard');
      const dashAuditList = adminPage.getByTestId('dashboard-audit-logs');
      await expect(dashAuditList).toBeVisible();
      const dashModal = adminPage.getByRole('dialog', { name: 'Chi tiết thao tác', exact: true });
      const topDashBtn = dashAuditList.getByRole('button').first();
      await topDashBtn.click();
      await expect(dashModal).toBeVisible();
      await expect(dashModal).not.toContainText('SESSION_RENEWED');
      await adminPage.keyboard.press('Escape');
      await expect(dashModal).toBeHidden();

      const settingsDashBtn = dashAuditList.getByRole('button', { name: /Cập nhật cấu hình|Huỷ đơn/ }).first();
      await settingsDashBtn.click();
      await expect(dashModal).toBeVisible();
      await expect(dashModal).toContainText('Trước');
      await expect(dashModal).toContainText('Sau');
      await adminPage.keyboard.press('Escape');
      await expect(dashModal).toBeHidden();

      // 7. EMPLOYEES RBAC privacy: superadmin updates note, adminview (employees:view only, !employees:update) sees restricted lock card & empty metadata
      const empListRes = await superAdminCtx.request.get('/api/v1/employees', { headers: superHeaders });
      expect(empListRes.ok()).toBeTruthy();
      const empList = (await empListRes.json()) as {
        items: Array<{ id: number; fullName: string; shortName: string; note: string | null }>;
      };
      const targetEmp = empList.items.find((e) => e.id > 1) ?? empList.items[0]!;
      editedEmployeeOriginal = targetEmp;

      const empPutRes = await superAdminCtx.request.put(`/api/v1/employees/${targetEmp.id}`, {
        headers: superHeaders,
        data: {
          note: 'Smoke test ghi chú nhân sự bí mật 0999888777',
        },
      });
      expect(empPutRes.ok(), await empPutRes.text()).toBeTruthy();

      const viewerPage = await adminViewCtx.newPage();
      await viewerPage.goto('/employees');
      await viewerPage.getByRole('button', { name: /^Lịch sử thao tác$/ }).click();
      await expect(viewerPage.getByTestId('audit-record-list')).toBeVisible();
      await viewerPage.getByRole('button', { name: 'Xem chi tiết' }).first().click();

      const viewerModal = viewerPage.getByRole('dialog', { name: 'Chi tiết thao tác', exact: true });
      await expect(viewerModal).toContainText('Bạn không có quyền xem chi tiết thay đổi nhân sự');
      await expect(viewerModal).not.toContainText('0999888777');
      await expect(viewerModal).not.toContainText('IP:');
    } finally {
      // Restore modified settings, employee note, and cleanup temp product/discount cleanly
      const currentSettingsRes = await superAdminCtx.request.get('/api/v1/settings', { headers: superHeaders });
      if (currentSettingsRes.ok()) {
        const currentSettings = PublicStoreSettingsResponseSchema.parse(await currentSettingsRes.json());
        if (currentSettings.storeName !== originalSettings.storeName) {
          const revertPayload = { ...originalSettings } as Record<string, unknown>;
          delete revertPayload.updatedAt;
          delete revertPayload.assets;
          delete revertPayload.qrMessages;
          await superAdminCtx.request.put('/api/v1/settings', {
            headers: superHeaders,
            data: UpdateStoreSettingsSchema.parse({
              ...revertPayload,
              expectedUpdatedAt: currentSettings.updatedAt,
            }),
          });
        }
      }
      if (editedEmployeeOriginal) {
        await superAdminCtx.request.put(`/api/v1/employees/${editedEmployeeOriginal.id}`, {
          headers: superHeaders,
          data: { note: editedEmployeeOriginal.note ?? '' },
        });
      }
      if (createdProductId) {
        await superAdminCtx.request.delete(`/api/v1/menu/products/${createdProductId}`, { headers: superHeaders });
      }
      if (createdDiscountId) {
        await superAdminCtx.request.delete(`/api/v1/discounts/${createdDiscountId}`, { headers: superHeaders });
      }
      await Promise.all(contexts.map((c) => c.close()));
    }
  });
});
