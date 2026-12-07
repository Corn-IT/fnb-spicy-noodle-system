import path from 'node:path';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { apiLoginContext, LAB_BASE_URL, uiLogin } from './utils/real-stack-helpers';

const outputDir = process.env.HANDBOOK_SCREENSHOT_DIR;
const password = process.env.E2E_TEST_PASSWORD;

async function loadAvailableTable(manager: BrowserContext, headers: Record<string, string>, name: string) {
  const grid = await manager.request.get('/api/v1/pos/tables', { headers });
  expect(grid.ok()).toBeTruthy();
  const { tables } = (await grid.json()) as {
    tables: Array<{ id: number; name: string; qrToken: string; status: string }>;
  };
  const table = tables.find((item) => item.name === name);
  if (!table) throw new Error(`Bàn kiểm thử ${name} không có trong dữ liệu demo.`);
  expect(table.status, 'Use a clean isolated seed database or finish the previous demo order.').toBe('AVAILABLE');
  return table;
}

async function addCoca(page: Page, quantity: number) {
  const search = page.getByTestId('qr-menu-search-input');
  await search.fill('Coca');
  await search.blur();
  const product = page.locator('[data-testid^="qr-product-card-"][data-orderable="true"]', { hasText: 'Coca' }).first();
  await expect(product).toBeVisible();
  await product.getByRole('button').tap();
  const options = page.getByTestId('modifier-selector-sheet');
  await expect(options).toBeVisible();
  for (let count = 1; count < quantity; count++) {
    await options.getByRole('button', { name: 'Tăng số lượng', exact: true }).click();
  }
  await options.getByTestId('confirm-modifier-btn').click();
}

async function submitQr(page: Page) {
  const response = page.waitForResponse((result) =>
    result.url().endsWith('/api/v1/public/orders/qr') && result.request().method() === 'POST',
  );
  await page.getByTestId('qr-submit-order-btn').click();
  const sent = await response;
  expect(sent.status()).toBe(201);
  return ((await sent.json()) as { orderId: number }).orderId;
}

async function dismissToasts(page: Page) {
  const buttons = page.getByRole('button', { name: 'Đóng thông báo', exact: true });
  while (await buttons.first().isVisible()) {
    await buttons.first().click();
  }
}

test('captures the handbook pilot on a seeded local system @real', async ({ page, browser }) => {
  test.skip(!outputDir || !password, 'Set HANDBOOK_SCREENSHOT_DIR and E2E_TEST_PASSWORD for the isolated demo stack.');
  expect(new URL(LAB_BASE_URL).hostname).toBe('127.0.0.1');

  const guest = await browser.newContext({
    baseURL: LAB_BASE_URL,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  const manager = await browser.newContext({ baseURL: LAB_BASE_URL });

  try {
    const { accessToken } = await apiLoginContext(manager, 'superadmin', password);
    const headers = { Authorization: `Bearer ${accessToken}` };
    const table = await loadAvailableTable(manager, headers, 'Bàn 03');
    if (!outputDir) throw new Error('Pilot screenshot directory is missing.');

    const phone = await guest.newPage();
    await phone.goto(`/q/${table.qrToken}`);
    await expect(phone.getByTestId('qr-table-header')).toContainText(table.name);
    await addCoca(phone, 2);
    const orderId = await submitQr(phone);
    await phone.getByTestId('qr-placed-orders-bar').click();
    const placed = phone.getByTestId('qr-placed-orders-sheet');
    await expect(placed).toContainText('Đang chờ thu ngân xác nhận');
    await placed.screenshot({ path: path.join(outputDir, 'pilot-qr-sent.png'), animations: 'disabled' });
    await phone.keyboard.press('Escape');

    await page.setViewportSize({ width: 1440, height: 920 });
    await uiLogin(page, 'thungan', password);
    await page.goto('/pos');
    const card = page.getByTestId(`table-card-${table.id}`);
    await card.click();
    const approval = page.getByTestId('approve-qr-order-btn');
    await expect(approval).toBeVisible();
    const posScreen = page.getByTestId('pos-unified-screen');
    await posScreen.screenshot({ path: path.join(outputDir, 'pilot-qr-pending.png'), animations: 'disabled' });

    await approval.click();
    await expect(page.getByTestId('invoice-status-badge')).toContainText('Đang phục vụ');
    const sendKitchen = page.getByTestId('btn-split-kitchen');
    await expect(sendKitchen).toBeEnabled();
    await sendKitchen.click();
    await expect(page.getByTestId('btn-reprint-batch-1')).toBeVisible();
    await expect(sendKitchen).toBeDisabled();
    await dismissToasts(page);
    await posScreen.screenshot({ path: path.join(outputDir, 'pilot-kitchen.png'), animations: 'disabled' });

    await addCoca(phone, 1);
    await submitQr(phone);
    await expect(sendKitchen).toBeEnabled();
    await sendKitchen.click();
    await expect(page.getByTestId('btn-reprint-batch-2')).toBeVisible();
    await expect(sendKitchen).toBeDisabled();
    await expect(page.getByTestId('invoice-total-amount')).toContainText('45.000');
    await dismissToasts(page);
    await posScreen.screenshot({ path: path.join(outputDir, 'pilot-kitchen-addon.png'), animations: 'disabled' });

    await page.getByTestId('btn-provisional-bill').click();
    await page.getByTestId('provisional-option-all').click();
    const slip = page.getByTestId('provisional-vietqr-slip');
    await expect(slip).toBeAttached();
    await expect(page.getByTestId('invoice-status-badge')).toContainText('Đang phục vụ');
    await page.emulateMedia({ media: 'print' });
    await slip.screenshot({
      path: path.join(outputDir, 'pilot-provisional.png'),
      mask: [
        slip.locator('[data-testid^="provisional-vietqr-"]'),
        slip.locator('svg, canvas, img, [data-print-align="center"][data-print-scale="0.85"]'),
        slip.getByText(/^Thu ngân:/),
        slip.getByText(/^Nội dung CK:/),
      ],
      maskColor: '#e2e8f0',
      animations: 'disabled',
    });
    await page.emulateMedia({ media: 'screen' });
    await dismissToasts(page);

    await page.getByTestId('btn-checkout').click();
    await page.getByTestId('checkout-option-all').click();
    const checkout = page.getByTestId('checkout-confirm-dialog');
    await expect(checkout).toBeVisible();
    await checkout.getByTestId('payment-method-SPLIT').click();
    await checkout.getByTestId('split-cash-input').fill('20000');
    await checkout.getByTestId('split-transfer-input').fill('20000');
    const confirm = checkout.getByTestId('checkout-confirm-noprint-btn');
    await expect(confirm).toBeDisabled();
    await checkout.getByTestId('split-transfer-input').fill('25000');
    await expect(confirm).toBeEnabled();
    await checkout.screenshot({ path: path.join(outputDir, 'pilot-checkout.png'), animations: 'disabled' });
    await confirm.click();
    await expect(checkout).toBeHidden();
    await expect(card).toContainText('Bàn trống');
    const paid = await manager.request.get(`/api/v1/pos/orders/${orderId}`, { headers });
    expect(paid.ok()).toBeTruthy();
    expect(await paid.json()).toMatchObject({
      status: 'PAID',
      paymentMethod: 'SPLIT',
      cashAmount: 20_000,
      transferAmount: 25_000,
    });
    await posScreen.screenshot({ path: path.join(outputDir, 'pilot-table-released.png'), animations: 'disabled' });
  } finally {
    await guest.close();
    await manager.close();
  }
});

test('sends a waiting QR order straight to the kitchen and settles separate quantities @real', async ({ page, browser }) => {
  test.skip(!outputDir || !password, 'Set HANDBOOK_SCREENSHOT_DIR and E2E_TEST_PASSWORD for the isolated demo stack.');
  expect(new URL(LAB_BASE_URL).hostname).toBe('127.0.0.1');

  const guest = await browser.newContext({
    baseURL: LAB_BASE_URL,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  const manager = await browser.newContext({ baseURL: LAB_BASE_URL });
  try {
    const { accessToken } = await apiLoginContext(manager, 'superadmin', password);
    const headers = { Authorization: `Bearer ${accessToken}` };
    const table = await loadAvailableTable(manager, headers, 'Bàn 04');
    async function getOrder(id: number) {
      const response = await manager.request.get(`/api/v1/pos/orders/${id}`, { headers });
      expect(response.ok()).toBeTruthy();
      return response.json();
    }
    const phone = await guest.newPage();
    await phone.goto(`/q/${table.qrToken}`);
    await expect(phone.getByTestId('qr-table-header')).toContainText(table.name);
    await addCoca(phone, 2);
    const orderId = await submitQr(phone);
    expect(await getOrder(orderId)).toMatchObject({ status: 'PENDING', totalAmount: 30_000 });

    await uiLogin(page, 'thungan', password);
    await page.goto('/pos');
    const card = page.getByTestId(`table-card-${table.id}`);
    await card.click();
    await expect(page.getByTestId('approve-qr-order-btn')).toBeVisible();
    await page.getByTestId('btn-split-kitchen').click();
    await expect(page.getByTestId('invoice-status-badge')).toContainText('Đang phục vụ');
    await expect(page.getByTestId('btn-reprint-batch-1')).toBeVisible();
    await expect(page.getByTestId('approve-qr-order-btn')).toBeHidden();
    expect(await getOrder(orderId)).toMatchObject({
      status: 'SERVING',
      items: [{ quantity: 2, kitchenStatus: 'PRINTED' }],
    });

    await page.getByTestId('btn-checkout').click();
    await page.getByTestId('checkout-option-all').click();
    await expect(page.getByTestId('checkout-confirm-dialog')).toBeVisible();
    await page.getByTestId('checkout-cancel-btn').click();
    await expect(page.getByTestId('checkout-confirm-dialog')).toBeHidden();
    expect(await getOrder(orderId)).toMatchObject({ status: 'SERVING', totalAmount: 30_000 });

    async function splitCheckout(selectedQuantity: 'one' | 'all') {
      await page.getByTestId('btn-checkout').click();
      await page.getByTestId('checkout-option-split').click();
      const dialog = page.getByTestId('split-order-items-dialog');
      await dialog.locator('[data-testid^="split-item-toggle-"]').click();
      if (selectedQuantity === 'one') {
        await dialog.getByRole('button', { name: /Giảm số lượng tách/ }).click();
      }
      await expect(dialog.getByTestId('split-selected-total')).toContainText('15.000');
      const response = page.waitForResponse((result) =>
        result.url().endsWith('/split-checkout') && result.request().method() === 'POST',
      );
      await dialog.getByTestId('confirm-split-checkout-noprint-btn').click();
      const settled = await response;
      expect(settled.ok()).toBeTruthy();
      await expect(dialog).toBeHidden();
      return (await settled.json()) as { paidOrderId: number; remainingOrderId: number | null; remainingTotalAmount: number };
    }

    const partial = await splitCheckout('one');
    expect(partial).toMatchObject({ remainingOrderId: orderId, remainingTotalAmount: 15_000 });
    expect(partial.paidOrderId).not.toBe(orderId);
    expect(await getOrder(partial.paidOrderId)).toMatchObject({
      status: 'PAID',
      totalAmount: 15_000,
      items: [{ quantity: 1 }],
    });
    expect(await getOrder(orderId)).toMatchObject({
      status: 'SERVING',
      totalAmount: 15_000,
      items: [{ quantity: 1 }],
    });
    await expect(page.getByTestId('invoice-status-badge')).toContainText('Đang phục vụ');
    await expect(card).not.toContainText('Bàn trống');

    const final = await splitCheckout('all');
    expect(final).toMatchObject({ paidOrderId: orderId, remainingOrderId: null, remainingTotalAmount: 0 });
    expect(await getOrder(orderId)).toMatchObject({ status: 'PAID', totalAmount: 15_000 });
    await expect(card).toContainText('Bàn trống');
  } finally {
    await guest.close();
    await manager.close();
  }
});
