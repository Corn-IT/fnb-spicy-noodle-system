import { PublicStoreSettingsResponseSchema, StoreSettingsSchema, type UpdateStoreSettingsInput } from '@fnb/shared';
import { expect, test } from '@playwright/test';

import {
  apiLoginContext,
  captureAndAudit,
  clearMockTcpFrames,
  getMockTcpFrames,
  LAB_BASE_URL,
  setUiTheme,
  uiLogin,
} from '../utils/real-stack-helpers';

async function quickAddMenuProduct(
  page: import('@playwright/test').Page,
  index = 0,
): Promise<void> {
  await page.locator('[data-testid^="pos-quick-add-product-"]').nth(index).click();
  const modal = page.getByTestId('pos-modifier-modal');
  if (await modal.isVisible({ timeout: 600 }).catch(() => false)) {
    const firstOpt = modal.locator('[data-testid^="pos-mod-option-"]').first();
    if (await firstOpt.isVisible().catch(() => false)) {
      await firstOpt.click();
    }
    await page.getByTestId('pos-confirm-modifier-btn').click();
    await expect(modal).toBeHidden();
  }
}

test.describe('Wave 5 — M10A/B POS Desktop & M10C Device Printer Real-Stack E2E', () => {
  test.setTimeout(300_000);

  test('M10D: cashier completes service at 280 × 240 after switching from Touch POS and rotating', async ({ browser }) => {
    test.skip(
      process.env.E2E_REAL_ISOLATED !== '1' || new URL(LAB_BASE_URL).hostname !== '127.0.0.1',
      'Requires a fresh isolated POS stack on loopback',
    );
    const phone = await browser.newContext({ baseURL: LAB_BASE_URL, viewport: { width: 280, height: 240 }, hasTouch: true });
    const office = await browser.newContext({ baseURL: LAB_BASE_URL });
    let restoreSettings: (() => Promise<void>) | undefined;
    try {
      const { accessToken } = await apiLoginContext(office, 'admin');
      const headers = { Authorization: `Bearer ${accessToken}` };
      const store = await office.request.get('/api/v1/settings', { headers });
      expect(store.ok()).toBe(true);
      const settings = PublicStoreSettingsResponseSchema.parse(await store.json());
      const original = StoreSettingsSchema.strip().parse(settings);
      const updateSettings = async (data: UpdateStoreSettingsInput) => {
        const response = await office.request.put('/api/v1/settings', { headers, data });
        expect(response.ok(), await response.text()).toBe(true);
        return PublicStoreSettingsResponseSchema.parse(await response.json());
      };
      const updated = await updateSettings({
        ...original,
        expectedUpdatedAt: settings.updatedAt,
        displayScale: { ...original.displayScale, perPath: { ...original.displayScale.perPath, '/pos': 150 } },
      });
      restoreSettings = async () => {
        await updateSettings({ ...original, expectedUpdatedAt: updated.updatedAt });
      };

      const gridResponse = await office.request.get('/api/v1/pos/tables', { headers });
      expect(gridResponse.ok()).toBe(true);
      const grid = await gridResponse.json() as { tables: Array<{ id: number; status: string }> };
      const table = grid.tables.find(({ status }) => status === 'AVAILABLE');
      expect(table).toBeDefined();

      const page = await phone.newPage();
      await page.addInitScript(() => { window.print = () => undefined; });
      await uiLogin(page, 'thungan');
      await page.waitForLoadState('networkidle');
      await page.goto('/pos/touch');
      await page.getByRole('button', { name: 'Mở POS thường' }).tap();
      await expect(page).toHaveURL(/\/pos$/);
      await expect.poll(() => page.evaluate(() =>
        document.documentElement.style.getPropertyValue('--page-zoom'),
      )).toBe('1.5');
      const tableCard = page.getByTestId(`table-card-${table!.id}`);
      await tableCard.tap();
      await page.getByTestId('pos-tab-menu').tap();
      await quickAddMenuProduct(page);

      await page.setViewportSize({ width: 844, height: 390 });
      await expect(page.getByTestId('pos-submit-new-order-btn')).toBeEnabled();
      await page.setViewportSize({ width: 280, height: 240 });
      await page.getByTestId('pos-tab-invoice').tap();
      const [submitted] = await Promise.all([
        page.waitForResponse((response) => /\/pos\/drafts\/[^/]+\/submit$/.test(new URL(response.url()).pathname) &&
          response.request().method() === 'POST'),
        page.getByTestId('pos-submit-new-order-btn').tap(),
      ]);
      expect(submitted.ok()).toBe(true);
      const { order } = await submitted.json() as { order: { orderId: number } };

      await tableCard.tap();
      const [kitchen] = await Promise.all([
        page.waitForResponse((response) => response.url().endsWith(`/orders/${order.orderId}/split-kitchen`)),
        page.getByTestId('btn-split-kitchen').tap(),
      ]);
      expect(kitchen.ok()).toBe(true);
      const tickets = await kitchen.json() as { tickets: Array<{ station: string }> };
      expect(tickets.tickets.length).toBeGreaterThan(0);

      const provisional = page.waitForResponse((response) => response.url().endsWith(`/orders/${order.orderId}/provisional-bill`));
      await page.getByTestId('btn-provisional-bill').tap();
      const wholeBill = page.getByTestId('provisional-option-all');
      if (await wholeBill.isVisible()) await wholeBill.tap();
      expect((await provisional).ok()).toBe(true);
      await expect(page.getByTestId('invoice-status-badge')).toContainText('Đang phục vụ');

      await page.getByTestId('btn-checkout').tap();
      const fullCheckout = page.getByTestId('checkout-option-all');
      if (await fullCheckout.isVisible()) await fullCheckout.tap();
      const confirm = page.getByTestId('checkout-confirm-dialog');
      await expect(confirm).toBeVisible();
      await confirm.getByTestId('payment-method-CASH').tap();
      const [paid] = await Promise.all([
        page.waitForResponse((response) => response.url().endsWith(`/orders/${order.orderId}/checkout`)),
        confirm.getByTestId('checkout-confirm-noprint-btn').tap(),
      ]);
      expect(paid.ok()).toBe(true);
      await expect(confirm).toBeHidden();
      await page.getByRole('button', { name: 'Bàn', exact: true })
        .or(page.getByTestId('pos-tab-tables'))
        .filter({ visible: true })
        .first()
        .tap();
      await expect(tableCard).toContainText('Bàn trống');
      const paidOrder = await office.request.get(`/api/v1/pos/orders/${order.orderId}`, { headers });
      expect(paidOrder.ok()).toBe(true);
      expect(await paidOrder.json()).toMatchObject({ status: 'PAID' });
    } finally {
      try {
        await restoreSettings?.();
      } finally {
        await Promise.all([phone.close(), office.close()]);
      }
    }
  });

  test('M10A: POS Split-View (>=820) vs 3-Tab (<820), 30 Physical Tables, Menu/Options, Drafts Panel (409 & QR Steal), Takeaway Counter', async ({
    browser,
    page,
  }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await uiLogin(page, 'thungan');
    await page.goto('/pos');
    await expect(page.getByTestId('pos-unified-screen')).toBeVisible();

    // Verify physical tables exist (>= 20) and NO table named "Mang về" exists (Invariant 2)
    const tableCards = page.locator('[data-testid^="table-card-"]');
    const tableCount = await tableCards.count();
    expect(tableCount).toBeGreaterThanOrEqual(20);
    for (let i = 0; i < Math.min(tableCount, 30); i++) {
      const txt = await tableCards.nth(i).innerText();
      expect(txt.toLowerCase()).not.toContain('mang về');
    }

    // In Split-View (>= 820px), invoice tab is hidden because right panel is always mounted
    await expect(page.getByTestId('pos-tab-invoice')).toBeHidden();

    // Desktop Light & Dark audit
    const m10aLight = await captureAndAudit(page, 'M10A', 'pos_desktop_light');
    expect(m10aLight, JSON.stringify(m10aLight)).toEqual([]);
    await setUiTheme(page, 'dark');
    const m10aDark = await captureAndAudit(page, 'M10A', 'pos_desktop_dark');
    expect(m10aDark, JSON.stringify(m10aDark)).toEqual([]);
    await setUiTheme(page, 'light');

    // Breakpoint 819px (< 820px) => 3-Tab mode activates
    await page.setViewportSize({ width: 819, height: 900 });
    await expect(page.getByTestId('pos-tab-invoice')).toBeVisible();
    const m10a819 = await captureAndAudit(page, 'M10A', 'pos_tab_mode_819');
    expect(m10a819, JSON.stringify(m10a819)).toEqual([]);

    // Mobile 390px & 320px Light/Dark audit
    await page.setViewportSize({ width: 390, height: 844 });
    const m10aMob390 = await captureAndAudit(page, 'M10A', 'pos_mobile390_light');
    expect(m10aMob390, JSON.stringify(m10aMob390)).toEqual([]);

    await page.setViewportSize({ width: 320, height: 568 });
    const m10aMob320Light = await captureAndAudit(page, 'M10A', 'pos_mobile320_light');
    expect(m10aMob320Light, JSON.stringify(m10aMob320Light)).toEqual([]);
    await setUiTheme(page, 'dark');
    const m10aMob320Dark = await captureAndAudit(page, 'M10A', 'pos_mobile320_dark');
    expect(m10aMob320Dark, JSON.stringify(m10aMob320Dark)).toEqual([]);
    await setUiTheme(page, 'light');

    // Back to Desktop 1366x768 for functional Drafts + Options + Takeaway flows
    await page.setViewportSize({ width: 1366, height: 768 });

    // Create untargeted draft ("Đơn chưa chọn bàn") & test Menu + ProductOptionsDialog
    await page.getByTestId('create-untargeted-draft-btn').click();
    await page.getByTestId('pos-tab-menu').click();

    // Open ProductOptionsDialog on a noodle item (Mì Xúc Xích or first product with modifiers)
    await page.getByTestId('pos-menu-search-input').fill('Mì Xúc Xích');
    await page.getByTestId('pos-menu-search-input').press('Enter');
    const firstProdCard = page.locator('[data-testid^="pos-menu-product-"]').first();
    await expect(firstProdCard).toBeVisible();
    const firstProdTestId = await firstProdCard.getAttribute('data-testid');
    const realProductId = Number(firstProdTestId?.replace('pos-menu-product-', ''));
    await firstProdCard.click();

    await expect(page.getByTestId('pos-modifier-modal')).toBeVisible();
    const firstRequiredOpt = page.getByTestId('pos-modifier-modal').locator('[data-testid^="pos-mod-option-"]').first();
    if (await firstRequiredOpt.isVisible().catch(() => false)) {
      await firstRequiredOpt.click();
    }
    await page.getByTestId('pos-item-note-input').fill('Ít cay E2E');
    const modModalAudit = await captureAndAudit(page, 'M10A', 'pos_modifier_modal');
    expect(modModalAudit, JSON.stringify(modModalAudit)).toEqual([]);
    await page.getByTestId('pos-confirm-modifier-btn').click();
    await expect(page.getByTestId('pos-modifier-modal')).toBeHidden();

    // Save draft to DB ("Lưu tạm"), verify appears in PosDraftsPanel, verify optimistic 409 revision guard
    const saveDraftP = page.waitForResponse(
      (res) => res.url().includes('/api/v1/pos/drafts') && (res.request().method() === 'POST' || res.request().method() === 'PUT'),
    );
    await page.getByTestId('pos-save-draft-btn').click();
    const saveDraftRes = await saveDraftP;
    expect(saveDraftRes.status()).toBeLessThan(300);
    const savedDraft = (await saveDraftRes.json()) as { id: number; revision: number };

    await page.getByTestId('pos-tab-tables').click();
    await expect(page.getByTestId(`pos-draft-card-${savedDraft.id}`)).toBeVisible();

    // Verify optimistic concurrency 409 when sending stale expectedRevision via admin API
    const draftsSyncedP = page.waitForResponse(async (res) => {
      if (
        !res.url().endsWith('/api/v1/pos/drafts') ||
        res.request().method() !== 'GET' ||
        res.status() !== 200
      ) {
        return false;
      }
      try {
        const payload = (await res.json()) as {
          drafts?: Array<{ id: string | number; revision: number }>;
        };
        return Boolean(
          payload.drafts?.some(
            (d) => String(d.id) === String(savedDraft.id) && d.revision > savedDraft.revision,
          ),
        );
      } catch {
        return false;
      }
    });
    const saCtx = await browser.newContext();
    const saAuth = await apiLoginContext(saCtx, 'superadmin');
    const bumpDraftRes = await saCtx.request.put(`/api/v1/pos/drafts/${savedDraft.id}`, {
      headers: { Authorization: `Bearer ${saAuth.accessToken}` },
      data: {
        expectedRevision: savedDraft.revision,
        orderType: null,
        tableId: null,
        note: 'bumped revision',
        items: [{ productId: realProductId, quantity: 1, modifiers: [] }],
      },
    });
    expect(bumpDraftRes.status()).toBe(200);
    const staleDraftRes = await saCtx.request.put(`/api/v1/pos/drafts/${savedDraft.id}`, {
      headers: { Authorization: `Bearer ${saAuth.accessToken}` },
      data: {
        expectedRevision: savedDraft.revision,
        orderType: null,
        tableId: null,
        note: 'stale conflict',
        items: [{ productId: realProductId, quantity: 1, modifiers: [] }],
      },
    });
    expect(staleDraftRes.status()).toBe(409);

    // Wait for coalesced Socket.io refetch so cached draft carries the bumped revision before resume/discard
    await draftsSyncedP;
    await page.getByTestId(`pos-resume-draft-${savedDraft.id}`).click();
    await expect(page.getByTestId('draft-item-0')).toBeVisible();
    await page.getByTestId('pos-discard-draft-btn').click();
    await expect(page.getByTestId('confirm-discard-draft')).toBeVisible();
    await page.getByTestId('confirm-discard-draft').click();
    await expect(page.getByTestId('confirm-discard-draft')).toBeHidden();
    await page.getByTestId('pos-tab-tables').click();

    // Submit 1st new Takeaway order -> verify tableId === null & takeawayNumber >= 1
    await page.getByTestId('create-takeaway-btn').click();
    await page.getByTestId('pos-tab-menu').click();
    await page.getByTestId('pos-menu-search-input').fill('');
    await page.getByTestId('pos-menu-search-input').press('Enter');
    await quickAddMenuProduct(page, 0);
    await expect(page.getByTestId('pos-submit-new-order-btn')).toBeEnabled();
    const order1P = page.waitForResponse(
      (res) =>
        res.url().includes('/api/v1/pos/drafts/') &&
        res.url().endsWith('/submit') &&
        res.request().method() === 'POST',
    );
    await page.getByTestId('pos-submit-new-order-btn').click();
    const order1Res = await order1P;
    expect(order1Res.status()).toBeLessThan(300);
    const submit1Payload = (await order1Res.json()) as {
      order: {
        orderId: number;
        orderType: string;
        tableId: number | null;
        takeawayNumber: number | null;
      };
    };
    const order1Json = submit1Payload.order;
    expect(order1Json.orderType).toBe('TAKEAWAY');
    expect(order1Json.tableId).toBeNull();
    expect(order1Json.takeawayNumber).toBeGreaterThanOrEqual(1);

    // Second takeaway order -> takeawayNumber auto-increments strictly
    await page.getByTestId('pos-tab-tables').click();
    await page.getByTestId('create-takeaway-btn').click();
    await page.getByTestId('pos-tab-menu').click();
    await quickAddMenuProduct(page, 0);
    await expect(page.getByTestId('pos-submit-new-order-btn')).toBeEnabled();
    const order2P = page.waitForResponse(
      (res) =>
        res.url().includes('/api/v1/pos/drafts/') &&
        res.url().endsWith('/submit') &&
        res.request().method() === 'POST',
    );
    await page.getByTestId('pos-submit-new-order-btn').click();
    const submit2Payload = (await (await order2P).json()) as {
      order: {
        orderId: number;
        takeawayNumber: number | null;
        tableId: number | null;
      };
    };
    const order2Json = submit2Payload.order;
    expect(order2Json.tableId).toBeNull();
    expect(order2Json.takeawayNumber).toBe((order1Json.takeawayNumber ?? 0) + 1);

    // Verify QR Steal -> Unassigned (EC-POS-04) on last available table
    const tablesRes = await saCtx.request.get('/api/v1/pos/tables', {
      headers: { Authorization: `Bearer ${saAuth.accessToken}` },
    });
    const tablesJson = (await tablesRes.json()) as {
      tables: Array<{ id: number; name: string; status: string; qrToken?: string }>;
    };
    const qrStealTable = tablesJson.tables.filter((t) => t.status === 'AVAILABLE').pop();
    if (qrStealTable?.qrToken) {
      const tdRes = await saCtx.request.post('/api/v1/pos/drafts', {
        headers: { Authorization: `Bearer ${saAuth.accessToken}` },
        data: {
          orderType: 'DINE_IN',
          tableId: qrStealTable.id,
          items: [{ productId: realProductId, quantity: 1, modifiers: [] }],
        },
      });
      if (tdRes.status() === 201) {
        const td = (await tdRes.json()) as { id: string };
        const qrSubRes = await saCtx.request.post('/api/v1/public/orders/qr', {
          data: {
            qrToken: qrStealTable.qrToken,
            items: [{ productId: realProductId, quantity: 1, modifiers: [] }],
          },
        });
        expect(qrSubRes.status()).toBe(201);
        const draftsAfterRes = await saCtx.request.get('/api/v1/pos/drafts', {
          headers: { Authorization: `Bearer ${saAuth.accessToken}` },
        });
        const draftsAfter = (await draftsAfterRes.json()) as Array<{
          id: string;
          orderType: string | null;
          tableId: number | null;
        }>;
        const stolen = draftsAfter.find((d) => d.id === td.id);
        expect(stolen?.orderType).toBeNull();
        expect(stolen?.tableId).toBeNull();
      }
    }
    await saCtx.close();
  });

  test('M10B: Delta Split Kitchen (COMBO + Idempotent), EC-POS-06, Table Actions (MOVE/SWAP/MERGE/TO_TAKEAWAY + Deadlock), Discounts, Provisional vs Split vs Checkout, Table/QR Security & RBAC', async ({
    browser,
    page,
  }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await uiLogin(page, 'admin');

    await page.goto('/pos');
    await expect(page.getByTestId('pos-unified-screen')).toBeVisible();

    // Pick 3 AVAILABLE tables dynamically from API for clean test isolation
    const saCtx = await browser.newContext();
    const saAuth = await apiLoginContext(saCtx, 'superadmin');
    const gridRes = await saCtx.request.get('/api/v1/pos/tables', {
      headers: { Authorization: `Bearer ${saAuth.accessToken}` },
    });
    const gridData = (await gridRes.json()) as {
      tables: Array<{ id: number; name: string; status: string }>;
    };
    const freeTables = gridData.tables.filter((t) => t.status === 'AVAILABLE');
    expect(freeTables.length).toBeGreaterThanOrEqual(4);
    const [tA, tB, tC, tD] = freeTables;

    // 1. Click tA, add COMBO + 2 physical items into draft cart, then submit order via pos-submit-new-order-btn
    await page.getByTestId(`table-card-${tA.id}`).click();
    await page.getByTestId('pos-tab-menu').click();
    const posSearch = page.getByTestId('pos-menu-search-input');
    await posSearch.fill('Combo');
    await posSearch.press('Enter');
    const comboCard = page.locator('[data-testid^="pos-menu-product-"]', { hasText: /combo/i }).first();
    if (await comboCard.isVisible({ timeout: 2000 }).catch(() => false)) {
      await quickAddMenuProduct(page, 0);
    }
    await posSearch.fill('');
    await posSearch.press('Enter');
    await quickAddMenuProduct(page, 0);
    await quickAddMenuProduct(page, 1);

    await expect(page.getByTestId('pos-submit-new-order-btn')).toBeEnabled();
    const createOrderP = page.waitForResponse(
      (res) =>
        res.url().includes('/api/v1/pos/drafts/') &&
        res.url().endsWith('/submit') &&
        res.request().method() === 'POST',
    );
    await page.getByTestId('pos-submit-new-order-btn').click();
    const submitAPayload = (await (await createOrderP).json()) as {
      order: { orderId: number };
    };
    const orderAId = submitAPayload.order.orderId;
    const orderARes = await saCtx.request.get(`/api/v1/pos/orders/${orderAId}`, {
      headers: { Authorization: `Bearer ${saAuth.accessToken}` },
    });
    const orderAData = (await orderARes.json()) as {
      orderId?: number;
      id?: number;
      items: Array<{ id: number; kitchenStatus: string }>;
    };
    const orderA = { id: orderAData.orderId ?? orderAData.id ?? orderAId, items: orderAData.items };

    // 2. Delta Split Kitchen -> COMBO explodes to physical stations, NEVER 'COMBO'
    const split1P = page.waitForResponse(
      (res) => res.url().includes(`/api/v1/pos/orders/${orderA.id}/split-kitchen`) && res.request().method() === 'POST',
    );
    await page.getByTestId('btn-split-kitchen').click();
    const split1Res = await split1P;
    expect(split1Res.status()).toBe(200);
    const split1Json = (await split1Res.json()) as { tickets: Array<{ station: string }> };
    expect(split1Json.tickets.length).toBeGreaterThan(0);
    for (const tk of split1Json.tickets) {
      expect(tk.station).not.toBe('COMBO');
    }

    // Second direct API call to split-kitchen with no NEW items => HTTP 200 idempotent tickets: []
    const split2Res = await saCtx.request.post(`/api/v1/pos/orders/${orderA.id}/split-kitchen`, {
      headers: { Authorization: `Bearer ${saAuth.accessToken}` },
    });
    expect(split2Res.status()).toBe(200);
    const split2Json = (await split2Res.json()) as { tickets: unknown[] };
    expect(split2Json.tickets).toEqual([]);

    // 3. EC-POS-06: Cancel a PRINTED item (PATCH cancel -> CANCELLED + slip) AND test CancelOrderConfirmDialog warning
    const cancelPrintedP = page.waitForResponse(
      (res) => res.url().includes(`/api/v1/pos/orders/${orderA.id}/items`) && res.request().method() === 'PATCH',
    );
    await page.locator('[data-testid^="cancel-printed-item-"]').first().click();
    expect((await cancelPrintedP).status()).toBeLessThan(300);

    // Open CancelOrderConfirmDialog via btn-quick-cancel-order to verify printed warning & layout, then dismiss
    await page.getByTestId('btn-quick-cancel-order').click();
    await expect(page.getByTestId('cancel-order-confirm-dialog')).toBeVisible();
    await expect(page.getByTestId('cancel-order-printed-warning')).toBeVisible();
    const cancelAudit = await captureAndAudit(page, 'M10B', 'pos_cancel_printed_dialog');
    expect(cancelAudit, JSON.stringify(cancelAudit)).toEqual([]);
    await page.getByTestId('btn-cancel-order-dismiss').click();
    await expect(page.getByTestId('cancel-order-confirm-dialog')).toBeHidden();

    // Add 1 NEW item -> delete via delete-new-item-* popover -> hard delete
    await page.getByTestId('pos-tab-menu').click();
    await quickAddMenuProduct(page, 0);
    const newDelBtn = page.locator('[data-testid^="delete-new-item-"]').first();
    await newDelBtn.click();
    await page.locator('[data-testid^="confirm-delete-new-item-"]').first().click();

    // 4. Table Action: MOVE tA -> tB
    await page.getByTestId('btn-table-action').click();
    await expect(page.getByTestId('table-action-dialog')).toBeVisible();
    const actionAudit = await captureAndAudit(page, 'M10B', 'pos_table_action_dialog');
    expect(actionAudit, JSON.stringify(actionAudit)).toEqual([]);
    await page.getByTestId('table-action-type-MOVE').click();
    await page.getByTestId(`target-table-${tB.id}`).click();
    await page.getByTestId('confirm-table-action-btn').click();
    await expect(page.getByTestId('table-action-dialog')).toBeHidden();

    // Create a second order on tC so we can test SWAP (tB <-> tC) & MERGE & concurrency deadlock stress
    await page.getByTestId('pos-tab-tables').click();
    await page.getByTestId(`table-card-${tC.id}`).click();
    await page.getByTestId('pos-tab-menu').click();
    await quickAddMenuProduct(page, 0);
    await expect(page.getByTestId('pos-submit-new-order-btn')).toBeEnabled();
    const createOrderCP = page.waitForResponse(
      (res) =>
        res.url().includes('/api/v1/pos/drafts/') &&
        res.url().endsWith('/submit') &&
        res.request().method() === 'POST',
    );
    await page.getByTestId('pos-submit-new-order-btn').click();
    await createOrderCP;

    // Parallel concurrency test (split-kitchen vs table SWAP): zero 500 deadlocks allowed (Invariant 5)
    const [rSwap, rSplitC] = await Promise.all([
      saCtx.request.post('/api/v1/pos/tables/action', {
        headers: { Authorization: `Bearer ${saAuth.accessToken}` },
        data: { action: 'SWAP', sourceTableId: tB.id, targetTableId: tC.id },
      }),
      saCtx.request.post(`/api/v1/pos/orders/${orderA.id}/split-kitchen`, {
        headers: { Authorization: `Bearer ${saAuth.accessToken}` },
      }),
    ]);
    expect(rSwap.status()).toBeLessThan(500);
    expect(rSplitC.status()).toBeLessThan(500);

    // UI MERGE tC into tB
    await page.getByTestId('pos-tab-tables').click();
    await page.getByTestId(`table-card-${tC.id}`).click();
    await page.getByTestId('btn-table-action').click();
    await page.getByTestId('table-action-type-MERGE').click();
    await page.getByTestId(`target-table-${tB.id}`).click();
    await page.getByTestId('confirm-table-action-btn').click();
    await expect(page.getByTestId('table-action-dialog')).toBeHidden();

    // 5. Discounts (manual discount as admin) + Strict thungan manualDiscount 403 check
    await page.getByTestId('pos-tab-tables').click();
    await page.getByTestId(`table-card-${tB.id}`).click();
    await page.getByTestId('btn-open-discount').click();
    await expect(page.getByTestId('pos-discount-dialog')).toBeVisible();
    const discAudit = await captureAndAudit(page, 'M10B', 'pos_discount_dialog');
    expect(discAudit, JSON.stringify(discAudit)).toEqual([]);
    await page.getByTestId('discount-tab-manual').click();
    await page.getByTestId('manual-discount-type-FIXED').click();
    await page.getByTestId('manual-discount-value-input').fill('5000');
    await page.getByTestId('manual-discount-reason-input').fill('Khách quen E2E');
    await page.getByTestId('submit-manual-discount-btn').click();
    await expect(page.getByTestId('pos-discount-dialog')).toBeHidden();
    await expect(page.getByTestId('invoice-discount-amount')).toContainText('5.000');

    // Verify thungan lacks manualDiscount RBAC on POST /api/v1/pos/orders/:id/discount -> 403
    const tnCtx = await browser.newContext();
    const tnAuth = await apiLoginContext(tnCtx, 'thungan');
    const tnManualForbid = await tnCtx.request.post(`/api/v1/pos/orders/${orderA.id}/discount`, {
      headers: { Authorization: `Bearer ${tnAuth.accessToken}` },
      data: { manual: { valueType: 'FIXED', value: 5000, reason: 'Unauthorized E2E' } },
    });
    expect(tnManualForbid.status()).toBe(403);
    await tnCtx.close();

    // Ensure at least 2 items exist, then verify split-provisional succeeds WITH discount active and remove discount still works
    await page.getByTestId('pos-tab-menu').click();
    await quickAddMenuProduct(page, 0);

    const freshOrderA = (await (
      await saCtx.request.get(`/api/v1/pos/orders/${orderA.id}`, {
        headers: { Authorization: `Bearer ${saAuth.accessToken}` },
      })
    ).json()) as { items: Array<{ id: number; kitchenStatus: string; unitPrice: number }> };
    const activeItem = freshOrderA.items.find((i) => i.kitchenStatus !== 'CANCELLED') ?? freshOrderA.items[0];
    const discountedSplitBill = await saCtx.request.post(`/api/v1/pos/orders/${orderA.id}/split-provisional-bill`, {
      headers: { Authorization: `Bearer ${saAuth.accessToken}` },
      data: {
        items: [{ orderItemId: activeItem.id, quantity: 1 }],
      },
    });
    expect(discountedSplitBill.status()).toBe(200);

    // Remove discount -> open SplitOrderItemsDialog -> Provisional vs Split Checkout
    await page.getByTestId('pos-tab-invoice').click().catch(() => {});
    await page.getByTestId('btn-remove-discount').click();
    await expect(page.getByTestId('invoice-discount-amount')).toHaveCount(0);

    // Click Provisional All -> verify order STAYS SERVING and table STAYS OCCUPIED (Invariant 4)
    await page.getByTestId('btn-provisional-bill').click();
    await page.getByTestId('provisional-option-all').click();
    await expect(page.getByTestId('invoice-status-badge')).toContainText('Đang phục vụ');

    // Split Provisional -> Split Checkout (1 item)
    await page.getByTestId('btn-checkout').click();
    await page.getByTestId('checkout-option-split').click();
    await expect(page.getByTestId('split-order-items-dialog')).toBeVisible();
    await page.locator('[data-testid^="split-item-toggle-"]').first().click();
    const splitModalAudit = await captureAndAudit(page, 'M10B', 'pos_split_dialog');
    expect(splitModalAudit, JSON.stringify(splitModalAudit)).toEqual([]);
    await page.getByTestId('confirm-split-checkout-noprint-btn').click();
    await expect(page.getByTestId('split-order-items-dialog')).toBeHidden();

    // Full Checkout remaining items using SPLIT (CASH + TRANSFER) 2-Step
    await page.getByTestId('btn-checkout').click();
    await page.getByTestId('checkout-option-all').click();
    await expect(page.getByTestId('checkout-confirm-dialog')).toBeVisible();
    await page.getByTestId('payment-method-SPLIT').click();
    // Read total from dialog text / order API
    const totalText = await page.getByTestId('invoice-total-amount').innerText();
    const numericTotal = Number(totalText.replace(/[^\d]/g, ''));
    const cashPart = Math.floor(numericTotal / 2);
    const transferPart = numericTotal - cashPart;

    // Invalid sum validation check first
    await page.getByTestId('split-cash-input').fill('1000');
    await page.getByTestId('split-transfer-input').fill('1000');
    await expect(page.getByTestId('split-validation-msg')).toBeVisible();

    await page.getByTestId('split-cash-input').fill(String(cashPart));
    await page.getByTestId('split-transfer-input').fill(String(transferPart));
    const checkoutAudit = await captureAndAudit(page, 'M10B', 'pos_checkout_dialog');
    expect(checkoutAudit, JSON.stringify(checkoutAudit)).toEqual([]);

    await page.getByTestId('checkout-confirm-noprint-btn').click();
    await expect(page.getByTestId('checkout-confirm-dialog')).toBeHidden();

    // Verify Table tB is now back to AVAILABLE after full checkout!
    await page.getByTestId('pos-tab-tables').click();
    await expect(page.getByTestId(`table-card-${tB.id}`)).toContainText('Bàn trống');

    // Verify Table Action: TO_TAKEAWAY on tD -> converts table order to takeaway & frees tD
    await page.getByTestId(`table-card-${tD.id}`).click();
    await page.getByTestId('pos-tab-menu').click();
    await quickAddMenuProduct(page, 0);
    await expect(page.getByTestId('pos-submit-new-order-btn')).toBeEnabled();
    const createOrderDP = page.waitForResponse(
      (res) =>
        res.url().includes('/api/v1/pos/drafts/') &&
        res.url().endsWith('/submit') &&
        res.request().method() === 'POST',
    );
    await page.getByTestId('pos-submit-new-order-btn').click();
    await createOrderDP;
    await page.getByTestId('btn-table-action').click();
    await page.getByTestId('table-action-type-TO_TAKEAWAY').click();
    await expect(page.getByTestId('to-takeaway-info-box')).toBeVisible();
    await page.getByTestId('table-action-reason-input').fill('Khách xin đóng gói mang về E2E');
    await page.getByTestId('confirm-table-action-btn').click();
    await expect(page.getByTestId('table-action-dialog')).toBeHidden();
    await page.getByTestId('pos-tab-tables').click();
    await expect(page.getByTestId(`table-card-${tD.id}`)).toContainText('Bàn trống');

    // TableManageDialog & QrSecurityConfigDialog
    await page.getByTestId('open-table-manager-btn').click();
    await expect(page.getByTestId('table-manage-dialog')).toBeVisible();
    const tmAudit = await captureAndAudit(page, 'M10B', 'pos_table_manager_dialog');
    expect(tmAudit, JSON.stringify(tmAudit)).toEqual([]);
    await page.getByTestId('pos-table-name-input').fill('Bàn 99 E2E');
    const addTblP = page.waitForResponse(
      (res) => res.url().includes('/api/v1/pos/tables') && res.request().method() === 'POST',
    );
    await page.getByTestId('save-pos-table-btn').click();
    const newTbl = (await (await addTblP).json()) as { id: number };
    await page.getByTestId(`rotate-pos-table-qr-btn-${newTbl.id}`).click();
    await expect(page.getByTestId('table-rotate-qr-confirm-dialog')).toBeVisible();
    await page.getByTestId('confirm-rotate-table-qr-btn').click();
    await expect(page.getByTestId('table-rotate-qr-confirm-dialog')).toBeHidden();
    await expect(page.getByTestId('table-print-qr-dialog')).toBeVisible();
    const printQrAudit = await captureAndAudit(page, 'M10B', 'pos_table_print_qr_dialog');
    expect(printQrAudit, JSON.stringify(printQrAudit)).toEqual([]);
    await page.getByTestId('table-print-qr-dialog').getByRole('button', { name: /Đóng/i }).first().click();
    await expect(page.getByTestId('table-print-qr-dialog')).toBeHidden();
    await page.getByTestId(`delete-pos-table-btn-${newTbl.id}`).click();
    await expect(page.getByTestId('table-delete-confirm-dialog')).toBeVisible();
    await page.getByTestId('confirm-delete-table-btn').click();
    await expect(page.getByTestId('table-delete-confirm-dialog')).toBeHidden();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('table-manage-dialog')).toBeHidden();

    await page.getByTestId('open-qr-security-btn').click();
    await expect(page.getByTestId('qr-security-config-dialog')).toBeVisible();
    const secAudit = await captureAndAudit(page, 'M10B', 'pos_qr_security_dialog');
    expect(secAudit, JSON.stringify(secAudit)).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('qr-security-config-dialog')).toBeHidden();

    // RBAC check: adminview read-only on /pos
    const avContext = await browser.newContext({ viewport: { width: 1366, height: 768 } });
    const avPage = await avContext.newPage();
    await uiLogin(avPage, 'adminview');
    await avPage.goto('/pos');
    await expect(avPage.getByTestId('pos-unified-screen')).toBeVisible();
    await expect(avPage.getByTestId('create-takeaway-btn')).toHaveCount(0);
    await expect(avPage.getByTestId('open-table-manager-btn')).toHaveCount(0);
    await avContext.close();
    await saCtx.close();
  });

  test('M10C: Device Printer (/pos/printer & /pos/touch/printer) — 3 Drivers, Mock TCP (:9191) ESC/POS & Cash Drawer Kick, JSON Backup, Tab Sync, RBAC', async ({
    browser,
    page,
  }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await uiLogin(page, 'admin');
    await clearMockTcpFrames();

    await page.goto('/pos/printer');
    await expect(page.getByTestId('desktop-printer-page')).toBeVisible();
    await expect(page.getByTestId('printer-hardware-settings-panel')).toBeVisible();

    const m10cLight = await captureAndAudit(page, 'M10C', 'printer_desktop_light');
    expect(m10cLight, JSON.stringify(m10cLight)).toEqual([]);
    await setUiTheme(page, 'dark');
    const m10cDark = await captureAndAudit(page, 'M10C', 'printer_desktop_dark');
    expect(m10cDark, JSON.stringify(m10cDark)).toEqual([]);
    await setUiTheme(page, 'light');

    // Driver 1: RAWBT_USB tabs
    await page.getByTestId('printer-driver-option-RAWBT_USB').click();
    await expect(page.getByTestId('printer-rawbt-usb-config-box')).toBeVisible();
    await page.getByTestId('rawbt-guide-tab-wifi').click();
    await expect(page.getByTestId('rawbt-guide-panel-wifi')).toBeVisible();

    // Driver 2: LAN_ESCPOS -> validation check + Mock TCP :9191 live print & ESC p cash drawer kick
    await page.getByTestId('printer-driver-option-LAN_ESCPOS').click();
    await expect(page.getByTestId('printer-lan-escpos-config-box')).toBeVisible();
    await page.getByTestId('input-lan-printer-host').fill('invalid-host');
    await page.getByTestId('btn-test-thermal-print').click();
    await expect(page.getByTestId('lan-printer-host-error')).toBeVisible();

    await page.getByTestId('input-lan-printer-host').fill('127.0.0.1');
    await page.getByTestId('input-lan-printer-port').fill('9191');
    const kickCheckbox = page.getByTestId('printer-cash-drawer-kick-checkbox');
    if ((await kickCheckbox.getAttribute('data-state')) !== 'checked') {
      await kickCheckbox.click();
    }

    await clearMockTcpFrames();
    const printP = page.waitForResponse(
      (res) => res.url().includes('/api/v1/pos/print/lan-escpos') && res.request().method() === 'POST',
    );
    await page.getByTestId('btn-test-thermal-print').click();
    expect((await printP).status()).toBeLessThan(300);

    const drawerKickP = page.waitForResponse(
      (res) => res.url().includes('/api/v1/pos/print/cash-drawer') && res.request().method() === 'POST',
    );
    await page.getByTestId('btn-test-cash-drawer-kick').click();
    expect((await drawerKickP).status()).toBeLessThan(300);

    const frames = await getMockTcpFrames();
    expect(frames.length).toBeGreaterThanOrEqual(2);
    // Verify ESC p (0x1b 0x70 => hasDrawerKick) present in cash drawer kick frame
    expect(frames.some((f) => f.hasDrawerKick || f.hex.includes('1b70'))).toBe(true);

    // JSON Export & Re-import preview
    const dlPromise = page.waitForEvent('download');
    await page.getByTestId('btn-export-printer-config').click();
    const dl = await dlPromise;
    expect(dl.suggestedFilename()).toContain('.json');

    // Multi-tab storage sync test within same BrowserContext
    const tab2 = await page.context().newPage();
    await tab2.setViewportSize({ width: 1366, height: 768 });
    await tab2.goto('/pos/touch/printer');
    await expect(tab2.getByTestId('touch-printer-page')).toBeVisible();
    await page.getByTestId('input-printer-device-label').fill('Quầy Thu Ngân E2E');
    await expect(tab2.getByTestId('printer-device-label-badge')).toContainText('Quầy Thu Ngân E2E');
    await tab2.close();

    // Reset to defaults cleanly
    await page.getByTestId('btn-reset-printer-hardware-config').click();
    await expect(page.getByTestId('printer-driver-option-BROWSER')).toBeVisible();

    // Mobile 320px audit
    await page.setViewportSize({ width: 320, height: 568 });
    const m10cMob320 = await captureAndAudit(page, 'M10C', 'printer_mobile320_light');
    expect(m10cMob320, JSON.stringify(m10cMob320)).toEqual([]);

    // Strict RBAC check: thungan blocked on /pos/printer & API /cash-drawer 403
    const tnContext = await browser.newContext();
    const tnAuth = await apiLoginContext(tnContext, 'thungan');
    const drawerForbid = await tnContext.request.post('/api/v1/pos/print/cash-drawer', {
      headers: { Authorization: `Bearer ${tnAuth.accessToken}` },
      data: { driver: 'LAN_ESCPOS' },
    });
    expect(drawerForbid.status()).toBe(403);
    await tnContext.close();

    const tnUiContext = await browser.newContext({ viewport: { width: 1366, height: 768 } });
    const tnPage = await tnUiContext.newPage();
    await uiLogin(tnPage, 'thungan');
    await tnPage.goto('/pos/printer');
    await expect(tnPage.getByTestId('printer-hardware-settings-panel')).toHaveCount(0);
    await tnUiContext.close();
  });
});
