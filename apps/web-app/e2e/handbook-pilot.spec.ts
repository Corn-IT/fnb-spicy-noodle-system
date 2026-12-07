import path from 'node:path';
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
    viewport: { width: 390, height: 844 },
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

    async function splitCheckout(selectedQuantity: 'one' | 'all') {
      await page.getByTestId('btn-checkout').click();
      const checkoutEntry = page.getByTestId('checkout-option-split');
      if (selectedQuantity === 'one') await capture(posScreen, 'split-checkout-entry');
      await checkoutEntry.click();
      const dialog = page.getByTestId('split-order-items-dialog');
      await dialog.locator('[data-testid^="split-item-toggle-"]').click();
      if (selectedQuantity === 'one') {
        await dialog.getByRole('button', { name: /Giảm số lượng tách/ }).click();
      }
      await expect(dialog.getByTestId('split-selected-total')).toContainText('15.000');
      await capture(dialog, selectedQuantity === 'one' ? 'split-checkout-one' : 'split-checkout-all');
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
    await dismissToasts(page);
    await capture(posScreen, 'split-checkout-remaining');

    const final = await splitCheckout('all');
    expect(final).toMatchObject({ paidOrderId: orderId, remainingOrderId: null, remainingTotalAmount: 0 });
    expect(await getOrder(orderId)).toMatchObject({ status: 'PAID', totalAmount: 15_000 });
    await expect(card).toContainText('Bàn trống');
    await capture(posScreen, 'split-checkout-released');
  } finally {
    await guest.close();
    await manager.close();
  }
});
