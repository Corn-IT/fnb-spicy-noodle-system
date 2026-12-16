import type { PublicMenuActiveOrder, TableActionResponse } from '@fnb/shared';
import { expect, test, type Locator, type Page } from '@playwright/test';

import { auditPageLayout } from './utils/layout-assertions';
import { PRODUCT_NAMES, QR_PATH, installResponsiveFixture } from './utils/responsive-fixture';
import { responsiveBatches, responsiveScales, sweepLayout } from './utils/responsive-sweep';

const PILOT = [
  { width: 280, height: 240 },
  { width: 280, height: 480 },
  { width: 320, height: 568 },
  { width: 390, height: 844 },
  { width: 767, height: 640 },
  { width: 768, height: 640 },
  { width: 768, height: 641 },
  { width: 819, height: 800 },
  { width: 820, height: 800 },
  { width: 1024, height: 768 },
  { width: 1366, height: 768 },
  { width: 1536, height: 864 },
  { width: 5120, height: 2880 },
];

type OpenState = (page: Page, scale: number) => Promise<Locator[]>;
const ORDER_NOTE = 'Không hành, nước dùng để riêng và mang thêm một chén nhỏ cho khách.';

test('table and takeaway QR rotation controls meet text contrast at 320 × 568 and 150%', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await installResponsiveFixture(page, '/pos', 150);
  await page.getByTestId('open-table-manager-btn').click();
  const dialog = page.getByTestId('table-manage-dialog');
  await expect(dialog.getByTestId('rotate-takeaway-qr-btn')).toHaveAccessibleName('Đổi mã');
  await expect(dialog.getByTestId('rotate-pos-table-qr-btn-1')).toHaveAccessibleName('Đổi QR');
  await expect.poll(async () => {
    const violations = await auditPageLayout(page, { checkContrast: true });
    return violations.filter(({ rule, selector }) =>
      rule === 'LOW_COLOR_CONTRAST' && /rotate-(takeaway|pos-table)-qr-btn/.test(selector),
    );
  }).toEqual([]);
});

const PLACED_ORDER: PublicMenuActiveOrder = {
  orderId: 101,
  orderCode: 'HD-20261123-0001',
  status: 'PENDING',
  totalAmount: 59_000,
  tableLabel: 'Bàn 01',
  note: ORDER_NOTE,
  items: [{
    id: 1001,
    productId: 1,
    productName: PRODUCT_NAMES[0],
    quantity: 1,
    unitPrice: 59_000,
    lineTotal: 59_000,
    batchNo: 1,
    kitchenStatus: 'NEW',
    itemNote: null,
    modifiers: [],
    createdAt: '2026-11-23T06:30:00.000Z',
  }],
  createdAt: '2026-11-23T06:30:00.000Z',
};

async function openOrder(page: Page, scale: number) {
  await installResponsiveFixture(page, '/pos', scale);
  await page.getByTestId('table-card-1').click();
}

async function addDishAndOpenCart(page: Page) {
  await page.getByTestId('qr-product-card-1').click();
  await page.getByTestId('confirm-modifier-btn').click();
  await page.getByRole('button', { name: /Giỏ hàng/i }).click();
  return page.getByTestId('qr-cart-sheet');
}

async function openDineInCart(page: Page, scale: number) {
  await installResponsiveFixture(page, QR_PATH, scale);
  const cart = await addDishAndOpenCart(page);
  return [cart.getByText(PRODUCT_NAMES[0], { exact: true }), cart.getByTestId('qr-cart-submit-btn')];
}

async function openCheckout(page: Page, scale: number) {
  await openOrder(page, scale);
  await page.getByTestId('btn-checkout').click();
  await page.getByTestId('checkout-option-all').click();
  return page.getByTestId('checkout-confirm-dialog');
}

async function openSplitDialog(page: Page, scale: number, mode: 'checkout' | 'provisional') {
  await openOrder(page, scale);
  await page.getByTestId(mode === 'checkout' ? 'btn-checkout' : 'btn-provisional-bill').click();
  await page.getByTestId(`${mode}-option-split`).click();
  const dialog = page.getByTestId('split-order-items-dialog');
  await dialog.getByTestId('split-item-toggle-1001').click();
  return dialog;
}

async function openDiscountedSplitDialog(page: Page, scale: number, mode: 'checkout' | 'provisional') {
  await installResponsiveFixture(page, '/pos', scale, {
    posOrderDetailOverride: {
      subtotalAmount: 299000,
      discountAmount: 29000,
      discountId: 1,
      discountSnapshot: {
        kind: 'CODE',
        discountId: 1,
        code: 'GIAM10VIP',
        name: 'Ưu đãi 10% tối đa 50k cho đơn bàn lớn',
        valueType: 'PERCENT',
        value: 10,
        maxDiscountAmount: 50000,
        scope: 'ORDER',
        targetCategoryIds: [],
        targetProductIds: [],
        minOrderAmount: 100000,
        appliedAt: '2026-12-16T01:00:00.000Z',
        appliedBy: 1,
        reason: null,
      },
      totalAmount: 270000,
    },
  });
  await page.getByTestId('table-card-1').click();
  await page.getByTestId(mode === 'checkout' ? 'btn-checkout' : 'btn-provisional-bill').click();
  await page.getByTestId(`${mode}-option-split`).click();
  const dialog = page.getByTestId('split-order-items-dialog');
  await dialog.getByTestId('split-item-toggle-1001').click();
  return dialog;
}

const qrLockCases = [
  {
    name: 'invalid token',
    status: 404,
    response: { code: 'POS_QR_TABLE_NOT_FOUND', message: 'Mã bàn không hợp lệ' },
    screen: 'qr-order-error-screen',
    control: 'error-tech-details-toggle',
  },
  {
    name: 'Wi-Fi lock',
    status: 403,
    response: {
      code: 'QR_WIFI_REQUIRED',
      message: 'Vui lòng kết nối Wi-Fi của quán để gọi món tại bàn.',
      details: { wifiSsid: 'MiCay-Quan1-5G', wifiPassword: 'matkhau-wifi-rat-dai-2026' },
    },
    screen: 'qr-wifi-lock-screen',
    control: 'qr-copy-wifi-password-btn',
  },
  {
    name: 'GPS lock',
    status: 403,
    response: {
      code: 'QR_GEO_OUT_OF_RANGE',
      message: 'Vui lòng xác nhận vị trí tại quán để tiếp tục.',
      details: {
        distanceMeters: 380, geoRadiusMeters: 150, wifiProtectionEnabled: true,
        wifiSsid: 'MiCay-Quan1-5G', wifiPassword: 'matkhau-wifi-rat-dai-2026',
      },
    },
    screen: 'qr-geo-lock-screen',
    control: 'qr-verify-gps-btn',
  },
] as const;

const states: ReadonlyArray<readonly [string, OpenState]> = [
  ['QR dine-in cart', openDineInCart],
  ['QR sent order details', async (page, scale) => {
    await installResponsiveFixture(page, QR_PATH, scale, { qrOrderSubmission: PLACED_ORDER });
    const cart = await addDishAndOpenCart(page);
    await cart.getByTestId('qr-cart-submit-btn').click();
    await page.getByTestId('qr-placed-orders-bar').click();
    const sheet = page.getByTestId('qr-placed-orders-sheet');
    return [sheet.getByText(`1x ${PRODUCT_NAMES[0]}`, { exact: true }), sheet.getByTestId('qr-placed-order-note')];
  }],
  ['QR occupied table choice', async (page, scale) => {
    await installResponsiveFixture(page, QR_PATH, scale, {
      qrExistingOrder: { ...PLACED_ORDER, status: 'SERVING' },
    });
    const cart = await addDishAndOpenCart(page);
    await cart.getByTestId('qr-cart-submit-btn').click();
    const sheet = page.getByTestId('qr-occupied-choice-sheet');
    return [sheet.getByTestId('qr-choice-new-guest-btn'), sheet.getByTestId('qr-choice-join-current-btn')];
  }],
  ...(['horizontal', 'sidebar'] as const).map((layout): readonly [string, OpenState] => [
    `QR menu layout ${layout}`,
    async (page, scale) => {
      await installResponsiveFixture(page, QR_PATH, scale, {
        storeSettingsOverride: { qr: { menuLayout: layout } },
      });
      await expect(page.getByTestId(`qr-menu-layout-option-${layout}`)).toHaveAttribute('aria-pressed', 'true');
      return [
        page.getByTestId(layout === 'horizontal' ? 'qr-category-horizontal-bar' : 'qr-category-sidebar'),
        page.getByTestId('qr-product-card-1').getByText(PRODUCT_NAMES[0], { exact: true }),
      ];
    },
  ]),
  ...qrLockCases.map((lock): readonly [string, OpenState] => [
    `QR ${lock.name}`,
    async (page, scale) => {
      await installResponsiveFixture(page, QR_PATH, scale, {}, (mockPage) =>
        mockPage.route('**/api/v1/public/menu*', (route) => route.fulfill({
          status: lock.status, json: { statusCode: lock.status, ...lock.response },
        })),
      );
      const screen = page.getByTestId(lock.screen);
      return [screen.getByRole('heading', { level: 1 }), screen.getByTestId(lock.control)];
    },
  ]),
  ['QR network error', async (page, scale) => {
    await installResponsiveFixture(page, QR_PATH, scale, {}, (mockPage) =>
      mockPage.route('**/api/v1/public/menu*', (route) => route.abort('failed')),
    );
    const screen = page.getByTestId('qr-order-error-screen');
    await expect(screen).toHaveAttribute('data-error-key', 'NETWORK_ERROR');
    return [screen.getByRole('heading', { level: 1 }), screen.getByTestId('error-tech-details-toggle')];
  }],
  ['POS draft item actions', async (page, scale) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await installResponsiveFixture(page, '/pos', scale);
    await page.getByTestId('create-untargeted-draft-btn').click();
    await page.getByTestId('pos-quick-add-product-1').click();
    await page.getByTestId('pos-tab-invoice').click();
    return [
      page.getByTestId('edit-draft-item-0'),
      page.getByRole('button', { name: 'Gán bàn hoặc chọn Mang về' }),
      page.getByTestId('pos-save-draft-btn'),
    ];
  }],
  ['POS checkout cash confirmation', async (page, scale) => {
    const dialog = await openCheckout(page, scale);
    return [
      dialog.getByTestId('payment-method-CASH'),
      dialog.getByTestId('checkout-confirm-noprint-btn'),
      dialog.getByTestId('checkout-confirm-print-btn'),
    ];
  }],
  ['POS checkout transfer confirmation', async (page, scale) => {
    const dialog = await openCheckout(page, scale);
    await dialog.getByTestId('payment-method-TRANSFER').click();
    return [
      dialog.getByTestId('payment-method-TRANSFER'),
      dialog.getByTestId('checkout-confirm-noprint-btn'),
      dialog.getByTestId('checkout-confirm-print-btn'),
    ];
  }],
  ['POS cancel active order with a custom reason', async (page, scale) => {
    await openOrder(page, scale);
    await page.getByTestId('btn-quick-cancel-order').click();
    const dialog = page.getByTestId('cancel-order-confirm-dialog');
    await dialog.getByTestId('cancel-reason-chip-custom').click();
    const reason = dialog.getByTestId('cancel-order-custom-reason-input');
    await reason.fill('Khách đổi kế hoạch và yêu cầu huỷ toàn bộ đơn tại quầy.');
    const confirm = dialog.getByTestId('btn-cancel-order-confirm');
    await expect(confirm).toBeEnabled();
    return [reason, dialog.getByTestId('btn-cancel-order-dismiss'), confirm];
  }],
  ['POS checkout combined payment', async (page, scale) => {
    const dialog = await openCheckout(page, scale);
    await dialog.getByTestId('payment-method-SPLIT').click();
    return [
      dialog.getByTestId('split-cash-input'),
      dialog.getByTestId('split-transfer-input'),
      dialog.getByTestId('checkout-confirm-noprint-btn'),
    ];
  }],
  ['POS split provisional bill', async (page, scale) => {
    const dialog = await openSplitDialog(page, scale, 'provisional');
    return [
      dialog.getByTestId('split-item-qty-1001'),
      dialog.getByTestId('split-selected-total'),
      dialog.getByTestId('confirm-split-provisional-btn'),
    ];
  }],
  ['POS split checkout combined payment', async (page, scale) => {
    const dialog = await openSplitDialog(page, scale, 'checkout');
    await dialog.getByTestId('split-payment-method-SPLIT').click();
    return [
      dialog.getByTestId('split-selected-total'),
      dialog.getByTestId('split-order-cash-input'),
      dialog.getByTestId('split-order-transfer-input'),
      dialog.getByTestId('confirm-split-checkout-noprint-btn'),
    ];
  }],
  ['POS discounted split provisional bill', async (page, scale) => {
    const dialog = await openDiscountedSplitDialog(page, scale, 'provisional');
    return [
      dialog.getByTestId('split-item-qty-1001'),
      dialog.getByTestId('split-selected-subtotal'),
      dialog.getByTestId('split-selected-discount'),
      dialog.getByTestId('split-selected-total'),
      dialog.getByTestId('confirm-split-provisional-btn'),
    ];
  }],
  ['POS discounted split checkout combined payment', async (page, scale) => {
    const dialog = await openDiscountedSplitDialog(page, scale, 'checkout');
    await dialog.getByTestId('split-payment-method-SPLIT').click();
    return [
      dialog.getByTestId('split-selected-subtotal'),
      dialog.getByTestId('split-selected-discount'),
      dialog.getByTestId('split-selected-total'),
      dialog.getByTestId('split-order-cash-input'),
      dialog.getByTestId('split-order-transfer-input'),
      dialog.getByTestId('confirm-split-checkout-noprint-btn'),
    ];
  }],
  ['POS move table', async (page, scale) => {
    await openOrder(page, scale);
    await page.getByTestId('btn-table-action').click();
    const dialog = page.getByTestId('table-action-dialog');
    await dialog.getByTestId('table-action-type-MOVE').click();
    await dialog.getByTestId('target-table-3').click();
    return [
      dialog.getByTestId('table-action-reason-input'),
      dialog.getByTestId('confirm-table-action-btn'),
    ];
  }],
  ['POS discount entry', async (page, scale) => {
    await openOrder(page, scale);
    await page.getByTestId('btn-open-discount').click();
    const dialog = page.getByTestId('pos-discount-dialog');
    return [dialog.getByTestId('pos-discount-code-input'), dialog.getByRole('heading', { level: 2 })];
  }],
  ['POS manual discount preview', async (page, scale) => {
    await openOrder(page, scale);
    await page.getByTestId('btn-open-discount').click();
    const dialog = page.getByTestId('pos-discount-dialog');
    await dialog.getByTestId('discount-tab-manual').click();
    await dialog.getByTestId('manual-discount-type-PERCENT').click();
    await dialog.getByTestId('manual-discount-value-input').fill('10');
    await dialog.getByTestId('manual-discount-reason-input').fill('Bù món phục vụ chậm cho khách');
    return [
      dialog.getByText('Giảm dự kiến (làm tròn xuống 1.000đ):', { exact: true }),
      dialog.getByText('Khách cần thanh toán:', { exact: true }),
      dialog.getByTestId('submit-manual-discount-btn'),
    ];
  }],
  ['POS table action no eligible target', async (page, scale) => {
    await openOrder(page, scale);
    await page.getByTestId('btn-table-action').click();
    const dialog = page.getByTestId('table-action-dialog');
    await dialog.getByTestId('table-action-type-SWAP').click();
    await expect(dialog.getByTestId('confirm-table-action-btn')).toBeDisabled();
    return [
      dialog.getByTestId('table-action-no-target'),
      dialog.getByTestId('table-action-reason-input'),
    ];
  }],
  ['POS convert table order to takeaway', async (page, scale) => {
    await openOrder(page, scale);
    await page.getByTestId('btn-table-action').click();
    const dialog = page.getByTestId('table-action-dialog');
    await dialog.getByTestId('table-action-type-TO_TAKEAWAY').click();
    return [
      dialog.getByTestId('to-takeaway-info-box'),
      dialog.getByTestId('table-action-reason-input'),
      dialog.getByTestId('confirm-table-action-btn'),
    ];
  }],
];

for (const scale of responsiveScales()) {
  for (const { suffix, viewports } of responsiveBatches(PILOT)) {
    for (const [name, openState] of states) {
      test(`${name} at ${scale}%${suffix}`, async ({ page }, info) => {
        const controls = await openState(page, scale);
        for (const control of controls) await expect(control).toBeVisible();
        const dialog = page.getByRole('dialog');
        if (await dialog.count() === 1) {
          await dialog.evaluate((element) => Promise.all(element.getAnimations().map((animation) => animation.finished)));
        }
        await sweepLayout(page, info, viewports, scale, async () => {
          const missing = await Promise.all(controls.map(async (control) =>
            await control.isVisible() ? null : `Required content disappeared: ${control}`,
          ));
          return missing.filter((issue): issue is string => issue !== null);
        });
      });
    }
  }
}

test('POS can scroll to a custom cancellation reason and confirm at 280x240', async ({ page }) => {
  const explanation = 'Khách đổi kế hoạch và yêu cầu huỷ toàn bộ đơn tại quầy.';
  await page.setViewportSize({ width: 280, height: 240 });
  await installResponsiveFixture(page, '/pos', 150, {}, async (staff) => {
    await staff.route('**/api/v1/pos/orders/101/cancel', (route) =>
      route.fulfill({ json: { orderId: 101, status: 'VOIDED', tableId: 1 } }),
    );
  });
  await page.getByTestId('table-card-1').click();
  await page.getByTestId('btn-quick-cancel-order').click();
  const dialog = page.getByTestId('cancel-order-confirm-dialog');
  await dialog.getByTestId('cancel-reason-chip-custom').click();
  await dialog.getByTestId('cancel-order-custom-reason-input').fill(explanation);
  const saved = page.waitForResponse((entry) => entry.url().endsWith('/pos/orders/101/cancel'));
  await dialog.getByTestId('btn-cancel-order-confirm').click();
  const response = await saved;
  expect(response.ok()).toBe(true);
  expect(response.request().postDataJSON()).toMatchObject({ voidReason: explanation });
  await expect(dialog).toBeHidden();
});

test('QR can reopen and retry a failed order submission at 280x240', async ({ page }) => {
  let attempts = 0;
  await page.setViewportSize({ width: 280, height: 240 });
  await installResponsiveFixture(page, QR_PATH, 150, { qrOrderSubmission: PLACED_ORDER }, async (guest) => {
    await guest.route('**/api/v1/public/orders/qr', (route) => (
      ++attempts === 1 ? route.abort('failed') : route.fallback()
    ));
  });
  const cart = await addDishAndOpenCart(page);
  await cart.getByTestId('qr-cart-submit-btn').click();
  await expect(page.getByTestId('toast').filter({ hasText: /gửi đơn/i })).toBeVisible();
  await expect(page.getByTestId('qr-product-cart-qty-1')).toHaveText('1');

  await page.getByRole('button', { name: /Giỏ hàng/i }).click();
  await expect(cart.getByText(PRODUCT_NAMES[0], { exact: true })).toBeVisible();
  const submitted = page.waitForResponse((entry) => entry.url().endsWith('/public/orders/qr'));
  await cart.getByTestId('qr-cart-submit-btn').click();
  expect((await submitted).status()).toBe(201);
  await expect(page.getByTestId('qr-product-cart-qty-1')).toBeHidden();
  expect(attempts).toBe(2);
});

test('short QR cart can scroll to quantity controls and submit at 280x240', async ({ page }) => {
  await openDineInCart(page, 150);
  await page.setViewportSize({ width: 280, height: 240 });
  const cart = page.getByTestId('qr-cart-sheet');
  await cart.getByRole('button', { name: 'Tăng', exact: true }).click();
  const submit = cart.getByTestId('qr-cart-submit-btn');
  await expect(submit).toContainText('(2 món)');
  await submit.click({ trial: true });
});

test('short POS bill can adjust quantities and reach the print action at 280x240', async ({ page }) => {
  const dialog = await openSplitDialog(page, 150, 'provisional');
  await page.setViewportSize({ width: 280, height: 240 });
  await dialog.getByRole('button', { name: /^Giảm số lượng tách Mì Cay/ }).click();
  await expect(dialog.getByTestId('split-item-qty-1001')).toHaveText('1/2');
  await dialog.getByTestId('confirm-split-provisional-btn').click({ trial: true });
});

test('short POS table dialog can change the target, enter a reason and reach confirm at 280x240', async ({ page }) => {
  await openOrder(page, 150);
  await page.getByTestId('btn-table-action').click();
  await page.setViewportSize({ width: 280, height: 240 });
  const dialog = page.getByTestId('table-action-dialog');
  await dialog.getByTestId('table-action-type-MOVE').click();
  await dialog.getByTestId('target-table-3').click();
  const reason = dialog.getByTestId('table-action-reason-input');
  await reason.fill('Khách đổi sang bàn gần quầy');
  await expect(reason).toHaveValue('Khách đổi sang bàn gần quầy');
  await dialog.getByTestId('confirm-table-action-btn').click({ trial: true });
});

test('short POS can open checkout and enter combined payment at 280x240', async ({ page }) => {
  await page.setViewportSize({ width: 280, height: 240 });
  const dialog = await openCheckout(page, 150);
  await dialog.getByTestId('payment-method-SPLIT').click();
  await dialog.getByTestId('split-cash-input').fill('149000');
  await dialog.getByTestId('split-transfer-input').fill('150000');
  await dialog.getByTestId('checkout-confirm-noprint-btn').click({ trial: true });
  await dialog.getByTestId('checkout-cancel-btn').click();
  await expect(dialog).toBeHidden();
});

test('POS checkout can cancel at the 640px layout breakpoint and 150% scale', async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 568 });
  const dialog = await openCheckout(page, 150);
  await dialog.getByTestId('checkout-confirm-noprint-btn').click({ trial: true });
  await dialog.getByTestId('checkout-confirm-print-btn').click({ trial: true });
  await dialog.getByTestId('checkout-cancel-btn').click();
  await expect(dialog).toBeHidden();
});

test('short POS discount lets staff read and edit the reason and reach confirmation at 280x240', async ({ page }) => {
  await page.setViewportSize({ width: 280, height: 240 });
  await openOrder(page, 150);
  await page.getByTestId('btn-open-discount').click();
  const dialog = page.getByTestId('pos-discount-dialog');
  await expect(dialog.getByRole('textbox', { name: 'Mã giảm giá' })).toBeEditable();
  await dialog.getByTestId('discount-tab-manual').click();
  await dialog.getByTestId('manual-discount-type-PERCENT').click();
  await dialog.getByTestId('manual-discount-value-input').fill('10');
  const reason = dialog.getByRole('textbox', { name: /Lý do giảm giá/ });
  const note = 'Bù món phục vụ chậm cho khách đã đợi lâu và yêu cầu thanh toán riêng tại quầy.';
  await reason.fill(note);
  await expect(reason).toHaveValue(note);
  await expect(dialog.getByText('270.000 đ', { exact: true })).toBeVisible();
  await dialog.getByTestId('submit-manual-discount-btn').click({ trial: true });
  await dialog.getByRole('button', { name: 'Đóng', exact: true }).click();
  await expect(dialog).toBeHidden();
});

test('short POS table action can cancel or confirm takeaway after switching action at 280x521', async ({ page }) => {
  await page.setViewportSize({ width: 280, height: 521 });
  await openOrder(page, 150);
  await page.route('**/api/v1/pos/orders/101/table-action', async (route) => {
    await route.fulfill({
      json: {
        action: 'TO_TAKEAWAY',
        sourceTableId: 1,
        targetTableId: null,
        takeawayNumber: 1,
        requireKitchenNoticePrint: false,
      } satisfies TableActionResponse,
    });
  });

  const openTableAction = page.getByTestId('btn-table-action');
  const dialog = page.getByTestId('table-action-dialog');
  await openTableAction.click();
  await dialog.getByTestId('table-action-type-SWAP').click();
  await expect(dialog.getByTestId('table-action-no-target')).toContainText('Không có bàn đích phù hợp');
  await expect(dialog.getByTestId('confirm-table-action-btn')).toBeDisabled();
  await dialog.getByRole('button', { name: 'Huỷ bỏ', exact: true }).click();
  await expect(dialog).toBeHidden();

  await openTableAction.click();
  await dialog.getByTestId('table-action-type-TO_TAKEAWAY').click();
  await expect(dialog.getByTestId('to-takeaway-info-box')).toContainText('Trống');
  const reason = dialog.getByRole('textbox', { name: 'Lý do thực hiện' });
  await expect(reason).toHaveValue('Khách yêu cầu chuyển cả đơn sang Mang về');
  await expect.poll(() => reason.evaluate((element) =>
    element.scrollHeight <= element.clientHeight + 1,
  )).toBe(true);
  const response = page.waitForResponse((result) =>
    result.url().endsWith('/101/table-action') && result.request().method() === 'POST',
  );
  await dialog.getByTestId('confirm-table-action-btn').click();
  const confirmed = await response;
  expect(confirmed.ok()).toBeTruthy();
  expect(confirmed.request().postDataJSON()).toMatchObject({ action: 'TO_TAKEAWAY', targetTableId: null });
  await expect(dialog).toBeHidden();
});

test('short POS Touch can reach the table and checkout at 768x240', async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 240 });
  await installResponsiveFixture(page, '/pos/touch', 150);
  await page.getByTestId('touch-table-card-1').click();
  await page.getByTestId('touch-more-actions').click();
  const actions = page.getByTestId('touch-more-sheet');
  await expect(actions).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(actions).toBeHidden();
  await page.getByTestId('touch-checkout').click();
  await expect(page.getByTestId('checkout-confirm-dialog')).toBeVisible();
});

test('short QR occupied table sheet can reach the return action at 280x240', async ({ page }) => {
  await installResponsiveFixture(page, QR_PATH, 150, {
    qrExistingOrder: { ...PLACED_ORDER, status: 'SERVING' },
  });
  const cart = await addDishAndOpenCart(page);
  await cart.getByTestId('qr-cart-submit-btn').click();
  const sheet = page.getByTestId('qr-occupied-choice-sheet');
  await page.setViewportSize({ width: 280, height: 240 });
  await sheet.getByRole('button', { name: 'Quay lại', exact: true }).click();
  await expect(sheet).toBeHidden();
});
