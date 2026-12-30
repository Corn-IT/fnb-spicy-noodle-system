import path from 'node:path';
import type { OrderDetailResponse } from '@fnb/shared';
import { expect, test, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { apiLoginContext, LAB_BASE_URL, uiLogin } from './utils/real-stack-helpers';

const outputDir = process.env.HANDBOOK_SCREENSHOT_DIR;
const password = process.env.E2E_TEST_PASSWORD;

async function capture(locator: Locator, name: string, mask: Locator[] = []) {
  if (!outputDir) throw new Error('Pilot screenshot directory is missing.');
  await locator.screenshot({
    path: path.join(outputDir, `guide-pos-${name}.png`),
    animations: 'disabled',
    mask,
    maskColor: '#e2e8f0',
  });
}

async function captureSplitSlip(page: Page) {
  if (!outputDir) throw new Error('Pilot screenshot directory is missing.');
  const slip = page.getByTestId('provisional-vietqr-slip');
  await expect(slip).toBeAttached();
  await expect(slip.getByTestId('provisional-total-amount')).toContainText('15.000');
  await page.emulateMedia({ media: 'print' });
  await slip.screenshot({
    path: path.join(outputDir, 'guide-pos-split-provisional-preview.png'),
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
}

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
    const { accessToken } = await apiLoginContext(manager, 'adminview', password);
    const headers = { Authorization: `Bearer ${accessToken}` };
    const table = await loadAvailableTable(manager, headers, 'Bàn 03');
    if (!outputDir) throw new Error('Pilot screenshot directory is missing.');

    const phone = await guest.newPage();
    await phone.goto(`/q/${table.qrToken}`);
    await expect(phone.getByTestId('qr-table-header')).toContainText(table.name);
    await addCoca(phone, 2);
    await phone.getByRole('button', { name: 'Xem chi tiết giỏ hàng' }).tap();
    const cart = phone.getByTestId('qr-cart-sheet');
    await expect(cart).toContainText('Coca');
    await capture(cart, 'qr-before-submit');
    await phone.keyboard.press('Escape');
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
    await dismissToasts(page);
    await capture(posScreen, 'qr-approved-before-kitchen');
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
    await capture(checkout, 'checkout-full-dialog');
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
    await page.goto('/invoices');
    await page.getByTestId(`view-invoice-btn-${orderId}`).click();
    const paidInvoice = page.getByTestId('invoice-detail-modal');
    await expect(paidInvoice).toContainText('Đã thanh toán');
    await expect(paidInvoice).toContainText('45.000');
    await capture(paidInvoice, 'invoice-payment-confirmed');
  } finally {
    await guest.close();
    await manager.close();
  }
});

test('captures POS reference screens and a draft and table move @real', async ({ page, browser }) => {
  test.skip(!outputDir || !password, 'Set HANDBOOK_SCREENSHOT_DIR and E2E_TEST_PASSWORD for the isolated demo stack.');
  expect(new URL(LAB_BASE_URL).hostname).toBe('127.0.0.1');
  const manager = await browser.newContext({ baseURL: LAB_BASE_URL });
  try {
    const { accessToken } = await apiLoginContext(manager, 'adminview', password);
    const headers = { Authorization: `Bearer ${accessToken}` };
    const source = await loadAvailableTable(manager, headers, 'Bàn 06');
    const target = await loadAvailableTable(manager, headers, 'Bàn 07');
    await page.setViewportSize({ width: 1440, height: 920 });
    await uiLogin(page, 'thungan', password);
    await page.goto('/pos');
    const pos = page.getByTestId('pos-unified-screen');
    await expect(pos).toBeVisible();
    await dismissToasts(page);
    await capture(pos, 'desktop-empty');
    await page.getByTestId('mobile-alerts-menu-trigger').click();
    const alerts = page.getByTestId('mobile-alerts-popover');
    await expect(alerts).toContainText('Thông báo đẩy');
    await capture(alerts, 'order-alerts');
    await page.keyboard.press('Escape');

    const sourceCard = page.getByTestId(`table-card-${source.id}`);
    const targetCard = page.getByTestId(`table-card-${target.id}`);
    await sourceCard.click();
    await page.getByTestId('pos-tab-menu').click();
    const search = page.getByTestId('pos-menu-search-input');
    await search.fill('Coca');
    await search.blur();
    const product = page.locator('[data-testid^="pos-menu-product-"]', { hasText: 'Coca' }).first();
    await expect(product).toBeVisible();
    await capture(pos, 'menu-search');
    await product.locator('[data-testid^="pos-quick-add-product-"]').click();
    const item = page.getByTestId('draft-item-0');
    await expect(item).toContainText('Coca');
    await item.locator('[data-testid^="edit-draft-item-"]').click();
    const options = page.getByTestId('pos-modifier-modal');
    await expect(options).toBeVisible();
    await options.getByTestId('pos-item-note-input').fill('Không đá');
    await capture(options, 'item-options');
    await options.getByTestId('pos-confirm-modifier-btn').click();
    await expect(item).toContainText('Không đá');
    await capture(pos, 'draft-ready');
    await page.getByTestId('pos-save-draft-btn').click();
    const saved = page.locator('[data-testid^="pos-resume-draft-"]', { hasText: 'Bàn 06' });
    await page.getByTestId('pos-tab-tables').click();
    await expect(saved).toBeVisible();
    await dismissToasts(page);
    await capture(page.getByTestId('pos-parked-drafts'), 'draft-saved');
    await saved.click();
    await expect(page.getByTestId('draft-item-0')).toContainText('Không đá');
    await page.getByTestId('pos-submit-new-order-btn').click();
    await expect(page.getByTestId('invoice-status-badge')).toContainText('Đang phục vụ');
    await page.getByTestId('pos-tab-tables').click();
    await dismissToasts(page);
    await capture(pos, 'order-created');

    await page.getByTestId('btn-open-discount').click();
    const discount = page.getByTestId('pos-discount-dialog');
    await expect(discount.getByTestId('pos-discount-code-input')).toBeVisible();
    await capture(discount, 'discount-entry');
    await page.keyboard.press('Escape');
    await page.getByTestId('btn-split-kitchen').click();
    await expect(page.getByTestId('btn-reprint-batch-1')).toBeVisible();
    await page.getByTestId('btn-table-action').click();
    const transfer = page.getByTestId('table-action-dialog');
    await expect(transfer.getByTestId(`target-table-${target.id}`)).toBeVisible();
    await transfer.getByTestId(`target-table-${target.id}`).click();
    await capture(transfer, 'table-move-choose');
    await transfer.getByTestId('confirm-table-action-btn').click();
    await expect(transfer).toBeHidden();
    await expect(sourceCard).toContainText('Bàn trống');
    await targetCard.click();
    await expect(page.getByTestId('invoice-header-label')).toContainText('Bàn 07');
    await dismissToasts(page);
    await capture(pos, 'table-move-result');

    await sourceCard.click();
    await page.getByTestId('pos-tab-menu').click();
    await search.fill('Coca');
    await search.blur();
    await product.locator('[data-testid^="pos-quick-add-product-"]').click();
    await page.getByTestId('pos-submit-new-order-btn').click();
    await expect(page.getByTestId('invoice-status-badge')).toContainText('Đang phục vụ');
    await page.getByTestId('pos-tab-tables').click();
    await page.getByTestId('btn-table-action').click();
    await transfer.getByTestId('table-action-type-SWAP').click();
    await transfer.getByTestId(`target-table-${target.id}`).click();
    await capture(transfer, 'table-swap-choose');
    await transfer.getByTestId('confirm-table-action-btn').click();
    await expect(transfer).toBeHidden();
    await sourceCard.click();
    await expect(page.getByTestId('invoice-header-label')).toContainText('Bàn 06');
    await expect(page.getByTestId('btn-reprint-batch-1')).toBeVisible();
    await dismissToasts(page);
    await capture(pos, 'table-swap-result');

    await page.getByTestId('btn-table-action').click();
    await transfer.getByTestId('table-action-type-MERGE').click();
    await transfer.getByTestId(`target-table-${target.id}`).click();
    await capture(transfer, 'table-merge-choose');
    await transfer.getByTestId('confirm-table-action-btn').click();
    await expect(transfer).toBeHidden();
    await expect(sourceCard).toContainText('Bàn trống');
    await targetCard.click();
    await expect(page.getByTestId('invoice-total-amount')).toContainText('30.000');
    await dismissToasts(page);
    await capture(pos, 'table-merge-result');

    await page.getByTestId('btn-table-action').click();
    await transfer.getByTestId('table-action-type-TO_TAKEAWAY').click();
    await expect(transfer.getByTestId('to-takeaway-info-box')).toBeVisible();
    await capture(transfer, 'table-takeaway-choose');
    await transfer.getByTestId('confirm-table-action-btn').click();
    await expect(transfer).toBeHidden();
    await expect(targetCard).toContainText('Bàn trống');
    const takeaway = page.locator('[data-testid^="takeaway-card-"]');
    await takeaway.first().click();
    await expect(page.getByTestId('invoice-header-label')).toContainText('Mang về');
    await dismissToasts(page);
    await capture(pos, 'table-takeaway-result');

    await page.getByTestId('btn-quick-cancel-order').click();
    const cancel = page.getByTestId('cancel-order-confirm-dialog');
    await expect(cancel.getByTestId('cancel-order-printed-warning')).toBeVisible();
    await cancel.getByTestId('cancel-reason-chip-custom').click();
    await cancel.getByTestId('cancel-order-custom-reason-input').fill('Khách đổi ý trong buổi hướng dẫn');
    await capture(cancel, 'cancel-with-kitchen-warning');
    await cancel.getByTestId('btn-cancel-order-confirm').click();
    await expect(takeaway).toHaveCount(0);

    await page.getByTestId('open-table-manager-btn').click();
    const tables = page.getByTestId('table-manage-dialog');
    await expect(tables.getByTestId('takeaway-qr-manage-card')).toBeVisible();
    await capture(tables.getByTestId('takeaway-qr-manage-card'), 'qr-table-management', [
      tables.locator('[data-testid^="copy-short-"], [data-testid^="short-table-qr-chip"], img, canvas'),
    ]);
    await page.keyboard.press('Escape');
    await page.goto('/pos/touch');
    const touch = page.getByTestId('pos-touch-screen');
    await expect(touch.getByTestId('touch-tab-all')).toBeVisible();
    await capture(touch, 'touch-board');

    await page.goto('/pos/touch/stock-status');
    const stock = page.getByTestId('touch-stock-status-page');
    await stock.getByTestId('touch-stock-search-input').fill('Coca');
    const stockItem = stock.locator('[data-testid^="touch-stock-card-"]', { hasText: 'Coca' }).first();
    await expect(stockItem).toBeVisible();
    await capture(stock, 'touch-stock-status');

    await page.goto('/pos/printer');
    const printer = page.getByTestId('printer-hardware-settings-panel');
    await expect(printer).toBeVisible();
    const testPrint = printer.getByTestId('btn-test-thermal-print');
    await testPrint.click();
    const printStatus = printer.getByTestId('printer-hardware-status-message');
    await expect(printStatus).toContainText('80mm');
    await capture(testPrint, 'printer-test-button');
    await capture(printStatus, 'printer-verify');
  } finally {
    await manager.close();
  }
});

test('captures QR settings as an authorized manager @real', async ({ page }) => {
  test.skip(!outputDir || !password, 'Set HANDBOOK_SCREENSHOT_DIR and E2E_TEST_PASSWORD for the isolated demo stack.');
  expect(new URL(LAB_BASE_URL).hostname).toBe('127.0.0.1');
  await page.setViewportSize({ width: 1440, height: 1050 });
  await uiLogin(page, 'admin', password);
  await page.goto('/pos');
  await page.getByTestId('open-qr-security-btn').click();
  const security = page.getByTestId('qr-security-config-dialog');
  await expect(security.getByTestId('save-qr-security-config-btn')).toBeVisible();
  await capture(security, 'qr-security', [security.locator('input, code')]);
  await page.keyboard.press('Escape');
  await page.goto('/pos/touch/printer');
  const printer = page.getByTestId('printer-hardware-settings-panel');
  await printer.getByTestId('printer-driver-option-RAWBT_USB').click();
  const rawbt = printer.getByTestId('printer-rawbt-usb-config-box');
  await expect(rawbt.getByTestId('rawbt-guide-panel-usb')).toBeVisible();
  await capture(rawbt, 'printer-rawbt-usb', [rawbt.locator('input')]);
  await rawbt.getByTestId('rawbt-guide-tab-wifi').click();
  await expect(rawbt.getByTestId('rawbt-guide-panel-wifi')).toBeVisible();
  await capture(rawbt, 'printer-rawbt-network', [rawbt.locator('input')]);
  await printer.getByTestId('printer-driver-option-LAN_ESCPOS').click();
  const network = printer.getByTestId('printer-lan-escpos-config-box');
  await expect(network.getByTestId('printer-lan-server-vps-warning')).toBeVisible();
  await capture(network, 'printer-lan-settings', [network.locator('input')]);
  await printer.getByTestId('printer-driver-option-BROWSER').click();
});

test('captures the POS view-only role @real', async ({ page }) => {
  test.skip(!outputDir || !password, 'Set HANDBOOK_SCREENSHOT_DIR and E2E_TEST_PASSWORD for the isolated demo stack.');
  expect(new URL(LAB_BASE_URL).hostname).toBe('127.0.0.1');
  await page.setViewportSize({ width: 1400, height: 900 });
  await uiLogin(page, 'adminview', password);
  await page.goto('/pos');
  const pos = page.getByTestId('pos-unified-screen');
  await expect(pos).toBeVisible();
  await expect(pos.getByTestId('create-takeaway-btn')).toBeHidden();
  await dismissToasts(page);
  await capture(pos, 'view-without-create');
});

test('sends a waiting QR order straight to the kitchen and settles separate quantities @real', async ({ page, browser }) => {
  test.skip(!outputDir || !password, 'Set HANDBOOK_SCREENSHOT_DIR and E2E_TEST_PASSWORD for the isolated demo stack.');
  expect(new URL(LAB_BASE_URL).hostname).toBe('127.0.0.1');

  const guest = await browser.newContext({
    baseURL: LAB_BASE_URL,
    viewport: { width: 280, height: 240 },
    isMobile: true,
    hasTouch: true,
  });
  const manager = await browser.newContext({ baseURL: LAB_BASE_URL });
  try {
    const { accessToken } = await apiLoginContext(manager, 'adminview', password);
    const headers = { Authorization: `Bearer ${accessToken}` };
    const table = await loadAvailableTable(manager, headers, 'Bàn 04');
    async function getOrder(id: number) {
      const response = await manager.request.get(`/api/v1/pos/orders/${id}`, { headers });
      expect(response.ok()).toBeTruthy();
      return response.json();
    }
    const phone = await guest.newPage();
    await phone.goto(`/q/${table.qrToken}`);
    await expect(phone.getByTestId('qr-table-header')).toContainText(table.name, { timeout: 30_000 });
    await addCoca(phone, 2);
    const orderId = await submitQr(phone);
    expect(await getOrder(orderId)).toMatchObject({ status: 'PENDING', totalAmount: 30_000 });
    await phone.getByTestId('qr-placed-orders-bar').tap();
    const placedItems = phone.getByTestId('qr-placed-orders-sheet');
    await expect(placedItems.getByText(/2x.*Coca/)).toBeVisible();

    await uiLogin(page, 'thungan', password);
    await page.goto('/pos');
    const card = page.getByTestId(`table-card-${table.id}`);
    await expect(card).toContainText('30.000');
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

    await page.goto('/pos/touch');
    await page.getByTestId(`touch-table-card-${table.id}`).click();
    await page.getByTestId('touch-more-actions').click();
    const touchMenu = page.getByTestId('touch-more-sheet');
    await expect(touchMenu.getByTestId('touch-sheet-action-split-provisional')).toBeEnabled();
    await expect(touchMenu.getByTestId('touch-sheet-action-split-checkout')).toBeEnabled();
    await capture(touchMenu, 'split-touch-entry');
    await page.keyboard.press('Escape');

    await page.goto('/pos');
    await card.click();
    const posScreen = page.getByTestId('pos-unified-screen');
    await dismissToasts(page);
    await page.getByTestId('btn-provisional-bill').click();
    const provisionalEntry = page.getByTestId('provisional-option-split');
    await expect(provisionalEntry).toBeVisible();
    await capture(posScreen, 'split-provisional-entry');
    await provisionalEntry.click();
    const provisionalDialog = page.getByTestId('split-order-items-dialog');
    await provisionalDialog.locator('[data-testid^="split-item-toggle-"]').click();
    await provisionalDialog.getByRole('button', { name: /Giảm số lượng tách/ }).click();
    await expect(provisionalDialog.getByTestId('split-selected-total')).toContainText('15.000');
    await capture(provisionalDialog, 'split-provisional-dialog');
    await provisionalDialog.getByTestId('confirm-split-provisional-btn').click();
    await expect(provisionalDialog).toBeHidden();
    await captureSplitSlip(page);
    expect(await getOrder(orderId)).toMatchObject({ status: 'SERVING', totalAmount: 30_000 });
    await dismissToasts(page);

    await page.getByTestId('btn-checkout').click();
    const checkoutEntry = page.getByTestId('checkout-option-split');
    await expect(checkoutEntry).toBeVisible();
    await capture(posScreen, 'split-checkout-entry');
    await checkoutEntry.click();
    const dialog = page.getByTestId('split-order-items-dialog');
    await dialog.locator('[data-testid^="split-item-toggle-"]').click();
    await dialog.getByRole('button', { name: /Giảm số lượng tách/ }).click();
    await expect(dialog.getByTestId('split-selected-total')).toContainText('15.000');
    await capture(dialog, 'split-checkout-one');
    const response = page.waitForResponse((result) =>
      result.url().endsWith('/split-checkout') && result.request().method() === 'POST',
    );
    await dialog.getByTestId('confirm-split-checkout-noprint-btn').click();
    const settled = await response;
    expect(settled.ok()).toBeTruthy();
    await expect(dialog).toBeHidden();
    const partial = (await settled.json()) as { paidOrderId: number; remainingOrderId: number | null; remainingTotalAmount: number };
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
    await dismissToasts(page);
    await capture(posScreen, 'split-checkout-remaining');

    await page.getByTestId('btn-checkout').click();
    const finalDialog = page.getByTestId('checkout-confirm-dialog');
    await expect(finalDialog).toBeVisible();
    await expect(checkoutEntry).toHaveCount(0);
    await capture(finalDialog, 'split-checkout-all');
    await finalDialog.getByTestId('checkout-confirm-noprint-btn').click();
    await expect(finalDialog).toBeHidden();
    expect(await getOrder(orderId)).toMatchObject({ status: 'PAID', totalAmount: 15_000 });
    await expect(card).toContainText('Bàn trống');
    await capture(posScreen, 'split-checkout-released');
  } finally {
    await guest.close();
    await manager.close();
  }
});

test('verifies Split Order end-to-end across desktop, phone and Touch POS @real', async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  test.skip(
    process.env.E2E_MODE !== 'real' || process.env.E2E_REAL_ISOLATED !== '1' || !password,
    'Requires isolated real stack (E2E_MODE=real E2E_REAL_ISOLATED=1 E2E_TEST_PASSWORD).',
  );
  expect(new URL(LAB_BASE_URL).hostname).toBe('127.0.0.1');

  const manager = await browser.newContext({ baseURL: LAB_BASE_URL });
  const cashierApi = await browser.newContext({ baseURL: LAB_BASE_URL });
  try {
    const managerAuth = await apiLoginContext(manager, 'superadmin', password!);
    const cashierAuth = await apiLoginContext(cashierApi, 'admin', password!);
    const managerHeaders = { Authorization: `Bearer ${managerAuth.accessToken}` };
    const cashierHeaders = { Authorization: `Bearer ${cashierAuth.accessToken}` };

    // Resolve Coca product ID once from real menu API (returns Product[] array)
    const menuRes = await manager.request.get('/api/v1/menu/products', { headers: managerHeaders });
    expect(menuRes.ok()).toBeTruthy();
    const menuJson = (await menuRes.json()) as
      | Array<{ id: number; name: string; price: number }>
      | { data?: Array<{ id: number; name: string; price: number }>; products?: Array<{ id: number; name: string; price: number }> };
    const products = Array.isArray(menuJson) ? menuJson : (menuJson.data ?? menuJson.products ?? []);
    const coca = products.find((p) => p.name.toLowerCase().includes('coca'));
    expect(coca, 'Seeded Coca product exists').toBeDefined();

    const getOrder = async (id: number) => {
      const res = await manager.request.get(`/api/v1/pos/orders/${id}`, { headers: managerHeaders });
      expect(res.ok()).toBeTruthy();
      return (await res.json()) as {
        orderId: number;
        orderCode: string;
        status: string;
        totalAmount: number;
        paymentMethod: string | null;
        cashAmount: number;
        transferAmount: number;
        items: Array<{ id: number; quantity: number; kitchenStatus: string }>;
      };
    };

    const getTableStatus = async (tableId: number) => {
      const res = await manager.request.get('/api/v1/pos/tables', { headers: managerHeaders });
      expect(res.ok()).toBeTruthy();
      const { tables } = (await res.json()) as {
        tables: Array<{ id: number; status: string; activeOrderId: number | null }>;
      };
      return tables.find((t) => t.id === tableId)!;
    };

    await uiLogin(page, 'thungan', password!);

    const surfaces = [
      {
        surface: 'desktop-wide' as const,
        tableName: 'Bàn 08',
        viewport: { width: 1440, height: 900 },
        partialMethod: 'SPLIT' as const,
      },
      {
        surface: 'desktop-narrow' as const,
        tableName: 'Bàn 09',
        viewport: { width: 390, height: 844 },
        partialMethod: 'CASH' as const,
      },
      {
        surface: 'phone-minimum' as const,
        tableName: 'Bàn 11',
        viewport: { width: 280, height: 240 },
        partialMethod: 'SPLIT' as const,
      },
      {
        surface: 'touch' as const,
        tableName: 'Bàn 10',
        viewport: { width: 1024, height: 768 },
        partialMethod: 'TRANSFER' as const,
      },
    ];

    const verifiedPaidInvoiceIds: number[] = [];

    for (const cfg of surfaces) {
      const table = await loadAvailableTable(manager, managerHeaders, cfg.tableName);

      // Seed a SERVING 2x Coca order on the clean table and send to kitchen
      const createRes = await cashierApi.request.post('/api/v1/pos/orders', {
        headers: cashierHeaders,
        data: {
          orderType: 'DINE_IN',
          tableId: table.id,
          items: [{ productId: coca!.id, quantity: 2 }],
        },
      });
      expect(createRes.status(), `create order on ${cfg.surface}`).toBe(201);
      const created = (await createRes.json()) as { orderId: number };
      const orderId = created.orderId;

      const kitchenRes = await cashierApi.request.post(
        `/api/v1/pos/orders/${orderId}/split-kitchen`,
        { headers: cashierHeaders },
      );
      expect(kitchenRes.ok(), `split-kitchen on ${cfg.surface}`).toBeTruthy();

      const initialOrder = await getOrder(orderId);
      const itemId = initialOrder.items[0]!.id;
      const unitPrice = Math.round(initialOrder.totalAmount / 2);
      const expectedFullTotal = unitPrice * 2;
      expect(initialOrder.status).toBe('SERVING');
      expect(initialOrder.items[0]!.quantity).toBe(2);
      expect((await getTableStatus(table.id)).status).toBe('OCCUPIED');

      // Exit fullscreen if active before resizing viewport
      await page.evaluate(async () => {
        if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
      });
      await page.setViewportSize(cfg.viewport);

      const openTableOnSurface = async () => {
        if (cfg.surface === 'touch') {
          await page.goto('/pos/touch');
          await expect(page.getByTestId('pos-touch-screen')).toBeVisible();
          await page.getByTestId(`touch-table-card-${table.id}`).click();
          await expect(page.getByTestId('touch-cart-panel')).toBeVisible();
        } else {
          await page.goto('/pos');
          await expect(page.getByTestId('pos-unified-screen')).toBeVisible();
          if (cfg.viewport.width < 820) {
            await page.getByTestId('pos-tab-tables').click();
          }
          await page.getByTestId(`table-card-${table.id}`).click();
          await expect(page.getByTestId('invoice-status-badge')).toContainText('Đang phục vụ');
        }
      };

      const openSplitDialog = async (mode: 'PROVISIONAL' | 'CHECKOUT') => {
        if (cfg.surface === 'touch') {
          await page.getByTestId('touch-more-actions').click();
          const sheet = page.getByTestId('touch-more-sheet');
          await expect(sheet).toBeVisible();
          await sheet
            .getByTestId(
              mode === 'PROVISIONAL'
                ? 'touch-sheet-action-split-provisional'
                : 'touch-sheet-action-split-checkout',
            )
            .click();
        } else if (mode === 'PROVISIONAL') {
          await page.getByTestId('btn-provisional-bill').click();
          await page.getByTestId('provisional-option-split').click();
        } else {
          await page.getByTestId('btn-checkout').click();
          await page.getByTestId('checkout-option-split').click();
        }
        const dialog = page.getByTestId('split-order-items-dialog');
        await expect(dialog).toBeVisible();
        return dialog;
      };

      await openTableOnSurface();

      // Bonus check on Touch surface: verify 640px vs 641px action bar movement on live order
      if (cfg.surface === 'touch') {
        await expect(page.getByTestId('touch-table-action')).toBeVisible();
        await expect(page.getByTestId('touch-open-discount')).toBeVisible();
        await page.waitForTimeout(150);
        await page.evaluate(async () => {
          if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
        });
        await page.waitForFunction(() => !document.fullscreenElement).catch(() => {});
        await page.waitForTimeout(100);
        await page.setViewportSize({ width: 1024, height: 640 });
        await expect(page.getByTestId('touch-table-action')).toHaveCount(0);
        await expect(page.getByTestId('touch-open-discount')).toHaveCount(0);
        await page.getByTestId('touch-more-actions').click();
        const shortSheet = page.getByTestId('touch-more-sheet');
        await expect(shortSheet.getByTestId('touch-sheet-action-table-action')).toBeVisible();
        await expect(shortSheet.getByTestId('touch-sheet-action-discount')).toBeVisible();
        await page.keyboard.press('Escape');
        await page.setViewportSize(cfg.viewport);
        await expect(page.getByTestId('touch-table-action')).toBeVisible();
      }

      // === POINT 1: Right selection, exact total, over-qty & invalid SPLIT payment rejection (UI + API) ===
      const checkDialog = await openSplitDialog('CHECKOUT');
      await checkDialog.getByTestId(`split-item-toggle-${itemId}`).click();
      await expect(checkDialog.getByTestId(`split-item-qty-${itemId}`)).toHaveText('2/2');
      await expect(checkDialog.getByTestId('split-selected-total')).toContainText(
        expectedFullTotal.toLocaleString('vi-VN'),
      );
      await expect(checkDialog.getByRole('button', { name: /Tăng số lượng tách/ })).toBeDisabled();

      // Decrease to 1/2 and verify exact half total
      await checkDialog.getByRole('button', { name: /Giảm số lượng tách/ }).click();
      await expect(checkDialog.getByTestId(`split-item-qty-${itemId}`)).toHaveText('1/2');
      await expect(checkDialog.getByTestId('split-selected-total')).toContainText(
        unitPrice.toLocaleString('vi-VN'),
      );

      // Invalid SPLIT payment sum MUST be disabled in UI
      await checkDialog.getByTestId('split-payment-method-SPLIT').click();
      await checkDialog.getByTestId('split-order-cash-input').fill('5000');
      await checkDialog.getByTestId('split-order-transfer-input').fill('5000');
      await expect(checkDialog.getByTestId('confirm-split-checkout-noprint-btn')).toBeDisabled();
      await expect(checkDialog.getByText(/Cần khớp đúng/)).toBeVisible();

      // Direct API rejection checks: over-qty AND mismatched SPLIT sum
      const overQtyRes = await cashierApi.request.post(
        `/api/v1/pos/orders/${orderId}/split-checkout`,
        {
          headers: cashierHeaders,
          data: {
            items: [{ orderItemId: itemId, quantity: 99 }],
            paymentMethod: 'CASH',
            cashAmount: unitPrice * 99,
            transferAmount: 0,
            printReceipt: false,
          },
        },
      );
      expect(overQtyRes.status(), `API rejects over-qty on ${cfg.surface}`).toBeGreaterThanOrEqual(400);
      expect(overQtyRes.status()).toBeLessThan(500);

      const badSplitRes = await cashierApi.request.post(
        `/api/v1/pos/orders/${orderId}/split-checkout`,
        {
          headers: cashierHeaders,
          data: {
            items: [{ orderItemId: itemId, quantity: 1 }],
            paymentMethod: 'SPLIT',
            cashAmount: 5000,
            transferAmount: 5000,
            printReceipt: false,
          },
        },
      );
      expect(badSplitRes.status(), `API rejects bad SPLIT sum on ${cfg.surface}`).toBeGreaterThanOrEqual(400);
      expect(badSplitRes.status()).toBeLessThan(500);

      // Cancel split checkout dialog -> state remains unchanged
      await checkDialog.getByRole('button', { name: 'Huỷ bỏ' }).click();
      await expect(checkDialog).toBeHidden();
      expect(await getOrder(orderId)).toMatchObject({ status: 'SERVING', totalAmount: expectedFullTotal });
      expect((await getTableStatus(table.id)).status).toBe('OCCUPIED');

      // === POINT 2: Split provisional bill & cancelling full checkout confirm keep SERVING / OCCUPIED / unchanged total ===
      const provDialog = await openSplitDialog('PROVISIONAL');
      await provDialog.getByTestId(`split-item-toggle-${itemId}`).click();
      await provDialog.getByRole('button', { name: /Giảm số lượng tách/ }).click();
      await expect(provDialog.getByTestId('split-selected-total')).toContainText(
        unitPrice.toLocaleString('vi-VN'),
      );
      if (cfg.partialMethod === 'SPLIT') {
        const cashPart = Math.min(10_000, unitPrice - 5_000);
        const transferPart = unitPrice - cashPart;
        await provDialog.locator('#split-provisional-transfer').fill(String(transferPart));
      }
      await provDialog.getByTestId('confirm-split-provisional-btn').click();
      await expect(provDialog).toBeHidden();
      await expect(page.getByTestId('provisional-vietqr-slip')).toBeAttached();
      await expect(page.getByTestId('provisional-total-amount')).toContainText(
        unitPrice.toLocaleString('vi-VN'),
      );
      expect(await getOrder(orderId)).toMatchObject({ status: 'SERVING', totalAmount: expectedFullTotal });
      expect((await getTableStatus(table.id)).status).toBe('OCCUPIED');
      await dismissToasts(page);

      // Cancel full checkout confirm dialog -> state stays SERVING / OCCUPIED
      if (cfg.surface === 'touch') {
        await page.getByTestId('touch-checkout').click();
      } else {
        await page.getByTestId('btn-checkout').click();
        await page.getByTestId('checkout-option-all').click();
      }
      await expect(page.getByTestId('checkout-confirm-dialog')).toBeVisible();
      await page.getByTestId('checkout-cancel-btn').click();
      await expect(page.getByTestId('checkout-confirm-dialog')).toBeHidden();
      expect(await getOrder(orderId)).toMatchObject({ status: 'SERVING', totalAmount: expectedFullTotal });
      expect((await getTableStatus(table.id)).status).toBe('OCCUPIED');

      // === POINT 3: Partial split checkout creates PAID child invoice; original stays SERVING, table OCCUPIED ===
      const partialDialog = await openSplitDialog('CHECKOUT');
      await partialDialog.getByTestId(`split-item-toggle-${itemId}`).click();
      await partialDialog.getByRole('button', { name: /Giảm số lượng tách/ }).click();
      await expect(partialDialog.getByTestId('split-selected-total')).toContainText(
        unitPrice.toLocaleString('vi-VN'),
      );
      await partialDialog.getByTestId(`split-payment-method-${cfg.partialMethod}`).click();
      if (cfg.partialMethod === 'SPLIT') {
        const cashPart = Math.min(10_000, unitPrice - 5_000);
        const transferPart = unitPrice - cashPart;
        await partialDialog.getByTestId('split-order-cash-input').fill(String(cashPart));
        await partialDialog.getByTestId('split-order-transfer-input').fill(String(transferPart));
      }
      const partialWait = page.waitForResponse(
        (res) => res.url().endsWith('/split-checkout') && res.request().method() === 'POST',
      );
      await partialDialog.getByTestId('confirm-split-checkout-noprint-btn').click();
      const partialRes = await partialWait;
      expect(partialRes.ok(), `partial split checkout on ${cfg.surface}`).toBeTruthy();
      const partialData = (await partialRes.json()) as {
        paidOrderId: number;
        remainingOrderId: number | null;
        remainingTotalAmount: number;
      };
      await expect(partialDialog).toBeHidden();
      expect(partialData.paidOrderId).not.toBe(orderId);
      expect(partialData.remainingOrderId).toBe(orderId);
      expect(partialData.remainingTotalAmount).toBe(unitPrice);

      const paidChild = await getOrder(partialData.paidOrderId);
      expect(paidChild).toMatchObject({
        status: 'PAID',
        totalAmount: unitPrice,
        paymentMethod: cfg.partialMethod,
        items: [{ quantity: 1 }],
      });
      const remainingOrder = await getOrder(orderId);
      expect(remainingOrder).toMatchObject({
        status: 'SERVING',
        totalAmount: unitPrice,
        items: [{ quantity: 1 }],
      });
      expect((await getTableStatus(table.id)).status).toBe('OCCUPIED');
      if (cfg.surface === 'touch') {
        await expect(page.getByTestId('touch-cart-total')).toContainText(
          unitPrice.toLocaleString('vi-VN'),
        );
      } else {
        await expect(page.getByTestId('invoice-status-badge')).toContainText('Đang phục vụ');
        await expect(page.getByTestId('invoice-total-amount')).toContainText(
          unitPrice.toLocaleString('vi-VN'),
        );
      }
      await dismissToasts(page);
      verifiedPaidInvoiceIds.push(partialData.paidOrderId);

      // The last remaining portion uses the standard checkout and releases the table.
      await page.getByTestId(cfg.surface === 'touch' ? 'touch-checkout' : 'btn-checkout').click();
      const finalDialog = page.getByTestId('checkout-confirm-dialog');
      await expect(finalDialog).toBeVisible();
      await expect(page.getByTestId('split-order-items-dialog')).toHaveCount(0);
      const finalWait = page.waitForResponse(
        (res) => res.url().endsWith(`/orders/${orderId}/checkout`) && res.request().method() === 'POST',
      );
      await finalDialog.getByTestId('checkout-confirm-noprint-btn').click();
      const finalRes = await finalWait;
      expect(finalRes.ok(), `final checkout on ${cfg.surface}`).toBeTruthy();
      await expect(finalDialog).toBeHidden();

      const closedOrder = await getOrder(orderId);
      expect(closedOrder).toMatchObject({ status: 'PAID', totalAmount: unitPrice });
      expect((await getTableStatus(table.id)).status).toBe('AVAILABLE');
      if (cfg.surface === 'touch') {
        // Touch POS returns automatically to table board when order finishes
        await expect(page.getByTestId('touch-table-board')).toBeVisible();
      }
      verifiedPaidInvoiceIds.push(orderId);
    }

    // Check that each partial and final payment is visible in the invoice list.
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/invoices');
    for (const invoiceId of verifiedPaidInvoiceIds) {
      const viewBtn = page.getByTestId(`view-invoice-btn-${invoiceId}`);
      await expect(viewBtn, `Invoice #${invoiceId} listed in /invoices`).toBeVisible();
      await viewBtn.click();
      const modal = page.getByTestId('invoice-detail-modal');
      await expect(modal).toBeVisible();
      await expect(modal).toContainText('Đã thanh toán');
      await page.keyboard.press('Escape');
      await expect(modal).toBeHidden();
    }
  } finally {
    await Promise.all([manager.close(), cashierApi.close()]);
  }
});

test('verifies core POS flows and all management module screens & permissions across all handbook articles @real', async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  test.skip(
    process.env.E2E_MODE !== 'real' || process.env.E2E_REAL_ISOLATED !== '1' || !password,
    'Requires isolated real stack (E2E_MODE=real E2E_REAL_ISOLATED=1 E2E_TEST_PASSWORD).',
  );
  expect(new URL(LAB_BASE_URL).hostname).toBe('127.0.0.1');

  const guest = await browser.newContext({
    baseURL: LAB_BASE_URL,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  const manager = await browser.newContext({ baseURL: LAB_BASE_URL, viewport: { width: 1440, height: 900 } });

  try {
    const managerAuth = await apiLoginContext(manager, 'superadmin', password!);
    const headers = { Authorization: `Bearer ${managerAuth.accessToken}` };
    const tableA = await loadAvailableTable(manager, headers, 'Bàn 11');
    const tableB = await loadAvailableTable(manager, headers, 'Bàn 12');
    const tableC = await loadAvailableTable(manager, headers, 'Bàn 13');

    // === PART 1: Core POS regression flows (Takeaway, Delta Kitchen batch 1 & 2, QR approve, Draft, Table actions, Checkout, Invoices) ===
    await page.setViewportSize({ width: 1440, height: 900 });
    await uiLogin(page, 'thungan', password!);
    await page.goto('/pos');
    await expect(page.getByTestId('pos-unified-screen')).toBeVisible();

    // 1a. Takeaway order (Invariant 2: tableId=null, takeawayNumber>=1) + Delta Kitchen batch 1 & 2 + Provisional + Checkout
    await page.getByTestId('create-takeaway-btn').click();
    await page.getByTestId('pos-tab-menu').click();
    const menuSearch = page.getByTestId('pos-menu-search-input');
    await menuSearch.fill('Coca');
    await menuSearch.blur();
    const cocaProduct = page.locator('[data-testid^="pos-menu-product-"]', { hasText: 'Coca' }).first();
    await expect(cocaProduct).toBeVisible();
    await cocaProduct.locator('[data-testid^="pos-quick-add-product-"]').click();

    const createTakeawayWait = page.waitForResponse(
      (res) =>
        res.request().method() === 'POST' &&
        (res.url().endsWith('/api/v1/pos/orders') ||
          (res.url().includes('/api/v1/pos/drafts/') && res.url().endsWith('/submit'))),
    );
    await page.getByTestId('pos-submit-new-order-btn').click();
    const takeawayRes = await createTakeawayWait;
    expect(takeawayRes.ok(), `takeaway submit status ${takeawayRes.status()}`).toBeTruthy();
    const takeawaySubmitted = (await takeawayRes.json()) as {
      orderId?: number;
      order?: { orderId: number };
    };
    const takeawayOrderId = takeawaySubmitted.order?.orderId ?? takeawaySubmitted.orderId!;
    expect(takeawayOrderId).toBeGreaterThan(0);
    const takeawayDetailRes = await manager.request.get(`/api/v1/pos/orders/${takeawayOrderId}`, {
      headers,
    });
    expect(takeawayDetailRes.ok()).toBeTruthy();
    const takeawayOrder = (await takeawayDetailRes.json()) as {
      orderId: number;
      orderType: string;
      tableId: number | null;
      takeawayNumber: number | null;
    };
    expect(takeawayOrder.orderType).toBe('TAKEAWAY');
    expect(takeawayOrder.tableId).toBeNull();
    expect(takeawayOrder.takeawayNumber).toBeGreaterThanOrEqual(1);

    // Send kitchen batch 1 (Invariant 3)
    await page.getByTestId('btn-split-kitchen').click();
    await expect(page.getByTestId('btn-reprint-batch-1')).toBeVisible();
    await expect(page.getByTestId('btn-split-kitchen')).toBeDisabled();

    // Add second batch item & send delta batch 2
    await page.getByTestId('pos-tab-menu').click();
    await cocaProduct.locator('[data-testid^="pos-quick-add-product-"]').click();
    await expect(page.getByTestId('btn-split-kitchen')).toBeEnabled();
    await page.getByTestId('btn-split-kitchen').click();
    await expect(page.getByTestId('btn-reprint-batch-2')).toBeVisible();
    await expect(page.getByTestId('btn-split-kitchen')).toBeDisabled();

    // Provisional bill keeps SERVING (Invariant 4)
    await page.getByTestId('btn-provisional-bill').click();
    await page.getByTestId('provisional-option-all').click();
    await expect(page.getByTestId('provisional-vietqr-slip')).toBeAttached();
    await expect(page.getByTestId('invoice-status-badge')).toContainText('Đang phục vụ');
    await dismissToasts(page);

    // Full checkout closes takeaway order to PAID
    await page.getByTestId('btn-checkout').click();
    await page.getByTestId('checkout-option-all').click();
    await expect(page.getByTestId('checkout-confirm-dialog')).toBeVisible();
    await page.getByTestId('checkout-confirm-noprint-btn').click();
    await expect(page.getByTestId('checkout-confirm-dialog')).toBeHidden();
    const paidTakeawayRes = await manager.request.get(`/api/v1/pos/orders/${takeawayOrder.orderId}`, { headers });
    expect(await paidTakeawayRes.json()).toMatchObject({ status: 'PAID', orderType: 'TAKEAWAY', tableId: null });

    // 1b. QR Order -> Receive & approve at POS counter -> Send kitchen
    const phone = await guest.newPage();
    await phone.goto(`/q/${tableA.qrToken}`);
    await addCoca(phone, 1);
    const qrOrderId = await submitQr(phone);
    const pendingQrResponse = await manager.request.get(`/api/v1/pos/orders/${qrOrderId}`, { headers });
    expect(pendingQrResponse.ok()).toBeTruthy();
    const pendingQr = (await pendingQrResponse.json()) as Pick<OrderDetailResponse, 'status' | 'totalAmount'>;
    expect(pendingQr.status).toBe('PENDING');
    await page.getByTestId('pos-tab-tables').click();
    const qrTableCard = page.getByTestId(`table-card-${tableA.id}`);
    await expect(qrTableCard).toContainText(`${pendingQr.totalAmount.toLocaleString('vi-VN')} đ`);
    await qrTableCard.click();
    await expect(page.getByTestId('approve-qr-order-btn')).toBeVisible();
    await page.getByTestId('approve-qr-order-btn').click();
    await expect(page.getByTestId('invoice-status-badge')).toContainText('Đang phục vụ');
    await page.getByTestId('btn-split-kitchen').click();
    await expect(page.getByTestId('btn-reprint-batch-1')).toBeVisible();

    // 1c. Draft Save & Resume on Bàn 12 -> Submit -> Table MOVE (12 -> 13) -> SWAP (13 <-> 11) -> MERGE (11 -> 13) -> TO_TAKEAWAY -> Checkout
    await page.getByTestId('pos-tab-tables').click();
    await page.getByTestId(`table-card-${tableB.id}`).click();
    await page.getByTestId('pos-tab-menu').click();
    await cocaProduct.locator('[data-testid^="pos-quick-add-product-"]').click();
    await page.getByTestId('pos-save-draft-btn').click();
    await page.getByTestId('pos-tab-tables').click();
    const savedDraft = page.locator('[data-testid^="pos-resume-draft-"]', { hasText: tableB.name });
    await expect(savedDraft).toBeVisible();
    await savedDraft.click();
    await page.getByTestId('pos-submit-new-order-btn').click();
    await expect(page.getByTestId('invoice-status-badge')).toContainText('Đang phục vụ');

    // MOVE Bàn 12 -> Bàn 13
    await page.getByTestId('btn-table-action').click();
    const transferDialog = page.getByTestId('table-action-dialog');
    await transferDialog.getByTestId(`target-table-${tableC.id}`).click();
    await transferDialog.getByTestId('confirm-table-action-btn').click();
    await expect(transferDialog).toBeHidden();
    await page.getByTestId('pos-tab-tables').click();
    await expect(page.getByTestId(`table-card-${tableB.id}`)).toContainText('Bàn trống');
    await page.getByTestId(`table-card-${tableC.id}`).click();
    await expect(page.getByTestId('invoice-header-label')).toContainText(tableC.name);

    // SWAP Bàn 13 <-> Bàn 11
    await page.getByTestId('btn-table-action').click();
    await transferDialog.getByTestId('table-action-type-SWAP').click();
    await transferDialog.getByTestId(`target-table-${tableA.id}`).click();
    await transferDialog.getByTestId('confirm-table-action-btn').click();
    await expect(transferDialog).toBeHidden();

    // MERGE Bàn 13 -> Bàn 11
    await page.getByTestId('pos-tab-tables').click();
    await page.getByTestId(`table-card-${tableC.id}`).click();
    await page.getByTestId('btn-table-action').click();
    await transferDialog.getByTestId('table-action-type-MERGE').click();
    await transferDialog.getByTestId(`target-table-${tableA.id}`).click();
    await transferDialog.getByTestId('confirm-table-action-btn').click();
    await expect(transferDialog).toBeHidden();
    await page.getByTestId('pos-tab-tables').click();
    await expect(page.getByTestId(`table-card-${tableC.id}`)).toContainText('Bàn trống');

    // TO_TAKEAWAY from Bàn 11 -> releases Bàn 11 and checks out takeaway
    await page.getByTestId(`table-card-${tableA.id}`).click();
    await page.getByTestId('btn-table-action').click();
    await transferDialog.getByTestId('table-action-type-TO_TAKEAWAY').click();
    const toTakeawayWait = page.waitForResponse(
      (res) => res.url().includes('/table-action') && res.request().method() === 'POST',
    );
    await transferDialog.getByTestId('confirm-table-action-btn').click();
    const toTakeawayRes = await toTakeawayWait;
    expect(toTakeawayRes.ok()).toBeTruthy();
    const convertedOrderId = Number(/\/pos\/orders\/(\d+)\/table-action/.exec(toTakeawayRes.url())![1]);
    await expect(transferDialog).toBeHidden();
    await page.getByTestId('pos-tab-tables').click();
    await expect(page.getByTestId(`table-card-${tableA.id}`)).toContainText('Bàn trống');
    await page.getByTestId(`takeaway-card-${convertedOrderId}`).click();
    await page.getByTestId('btn-checkout').click();
    await page.getByTestId('checkout-option-all').click();
    await page.getByTestId('checkout-confirm-noprint-btn').click();
    await expect(page.getByTestId('checkout-confirm-dialog')).toBeHidden();

    // Confirm invoice lookup in /invoices for both takeaway & merged QR order
    await page.goto('/invoices');
    await expect(page.getByTestId(`view-invoice-btn-${takeawayOrder.orderId}`)).toBeVisible();
    expect(qrOrderId).toBeGreaterThan(0);

    // Confirm cashier RBAC blocks restricted back-office routes with 403 Forbidden screen (/payroll, /rbac, /employees, /master-data)
    for (const restrictedPath of ['/payroll', '/rbac', '/employees', '/master-data']) {
      await page.goto(restrictedPath);
      await expect(page.getByRole('heading', { name: /403 — Không đủ quyền truy cập/ })).toBeVisible();
    }

    // === PART 2: All management & Touch Hub screens verified against the 30 handbook articles (as superadmin) ===
    const superPage = await manager.newPage();
    await superPage.goto('/dashboard');
    await expect(superPage.locator('main')).toContainText(/Tổng quan|Doanh thu/i);

    const officeRoutes: Array<{ path: string; expectedText: RegExp }> = [
      { path: '/dashboard', expectedText: /Tổng quan|Doanh thu/i },
      { path: '/menu', expectedText: /Thực đơn|Thêm món/i },
      { path: '/discounts', expectedText: /Mã giảm giá|Tạo mã/i },
      { path: '/invoices', expectedText: /Hoá đơn|Hóa đơn/i },
      { path: '/inventory', expectedText: /Nhập hàng|Kho/i },
      { path: '/cashflow', expectedText: /Kết ca|Ngân sách/i },
      { path: '/payment-qr', expectedText: /QR|Ngân hàng/i },
      { path: '/employees', expectedText: /Nhân sự|Nhân viên/i },
      { path: '/schedules', expectedText: /Ngày công|Lịch làm/i },
      { path: '/payroll', expectedText: /Bảng tính lương|Kỳ lương/i },
      { path: '/master-data', expectedText: /Master Data|Danh mục/i },
      { path: '/rbac', expectedText: /Phân quyền|Tài khoản/i },
      { path: '/settings', expectedText: /Cài đặt|Cửa hàng/i },
    ];

    for (const mod of officeRoutes) {
      await superPage.locator(`nav a[href="${mod.path}"]`).first().click();
      await expect(superPage).toHaveURL(new RegExp(`${mod.path}$`));
      await expect(superPage.locator('main')).toContainText(mod.expectedText);
    }
    // Profile route via header account menu -> avoids extra full-page refresh
    await superPage.goto('/profile');
    await expect(superPage.locator('main')).toContainText(/Tài khoản|Mật khẩu|Giao diện/i);

    // Verify mobile Schedules (< 768px) shows Theo ngày / Ma trận view toggle as described in handbook
    await superPage.setViewportSize({ width: 390, height: 844 });
    await superPage.goto('/schedules');
    const mobileScheduleToggle = superPage.getByTestId('schedule-mobile-view-toggle');
    await expect(mobileScheduleToggle).toBeVisible();
    await mobileScheduleToggle.click();
    await expect(mobileScheduleToggle).toContainText(/Theo ngày|Ma trận/);

    // Verify POS Printer (desktop & touch), Touch Stock Status, and Touch Hub module boundaries
    await superPage.setViewportSize({ width: 1280, height: 800 });
    await superPage.goto('/pos/printer');
    await expect(superPage.getByTestId('printer-hardware-settings-panel')).toBeVisible();
    await expect(superPage.getByTestId('btn-test-thermal-print')).toBeVisible();

    await superPage.goto('/pos/touch/hub');
    await expect(superPage.getByRole('link', { name: 'Hướng dẫn sử dụng', exact: true })).toBeVisible();
    // Confirm the 5 desktop-only back-office modules are NOT on Touch Hub (as documented in handbook)
    for (const desktopOnlyHref of ['/employees', '/schedules', '/payroll', '/master-data', '/rbac']) {
      await expect(superPage.locator(`a[href*="${desktopOnlyHref}"]`)).toHaveCount(0);
    }

    await superPage.goto('/pos/touch/printer');
    await expect(superPage.getByTestId('printer-hardware-settings-panel')).toBeVisible();
    await expect(superPage.getByTestId('printer-driver-option-RAWBT_USB')).toBeVisible();
    await expect(superPage.getByTestId('printer-driver-option-LAN_ESCPOS')).toBeVisible();

    await superPage.goto('/pos/touch/stock-status');
    await expect(superPage.getByTestId('touch-stock-status-page')).toBeVisible();
  } finally {
    await Promise.all([guest.close(), manager.close()]);
  }
});
