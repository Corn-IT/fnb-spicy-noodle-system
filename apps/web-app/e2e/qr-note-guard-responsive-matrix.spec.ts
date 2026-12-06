import { DEFAULT_STORE_SETTINGS, type Product } from '@fnb/shared';
import { expect, test, type Page } from '@playwright/test';

import { MOCK_QR_TOKEN, setupMockApi } from './fixtures/api-mock';
import {
  auditPageLayout16,
  DISPLAY_SCALE_LEVELS,
  DISPLAY_SCALE_REPRESENTATIVE_VIEWPORTS,
  FULL_RESPONSIVE_VIEWPORTS,
} from './utils/layout-assertions';

const TAKEAWAY_QR_TOKEN = 'b'.repeat(64);

const BLOCKING_LAYOUT_RULES = new Set([
  'HORIZONTAL_OVERFLOW',
  'ELEMENT_OUT_OF_BOUNDS',
  'TEXT_CLIPPED',
  'UNREADABLE_MOBILE_TRUNCATION',
  'DIALOG_OUT_OF_VIEWPORT',
  'INTERACTIVE_OCCLUDED',
  'AWKWARD_TEXT_OR_PRICE_WRAP',
  'BROKEN_IMAGE_OR_SVG',
  'SCROLL_CONTAINER_TRAPPED',
  'ICON_BUTTON_MISSING_A11Y_LABEL',
  'RAW_KEY_OR_UNLOCALIZED_LEAK',
  'FLOATING_WIDGET_OCCLUSION',
  'CONTRAST_OR_INVISIBLE_TEXT',
  'CHILD_OVERFLOWS_CONTAINER',
  'SIBLING_ELEMENT_OVERLAP',
]);

function filterLayoutFailures(
  violations: Awaited<ReturnType<typeof auditPageLayout16>>,
) {
  return violations.filter((v) => BLOCKING_LAYOUT_RULES.has(v.rule));
}

function buildResponsiveCatalog(): Product[] {
  return [
    {
      id: 1,
      categoryId: 1,
      categoryName: 'Mỳ Cay Kim Chi Hàn Quốc',
      name: 'Mì Hải Sản',
      subtitle: 'Tôm mực tươi',
      price: 45000,
      station: 'BEP_NAU',
      isAvailable: true,
      sortOrder: 1,
      imageUrl: null,
      comboItems: [],
      modifierGroups: [
        {
          id: 10,
          name: 'Cấp độ cay',
          sortOrder: 0,
          isRequired: true,
          maxSelect: 1,
          isAutoSelect: false,
          allowSubstitution: false,
          allowQuantity: false,
          modifiers: [
            { id: 101, name: 'Cấp 1', sortOrder: 0, extraPrice: 0, isDefaultChecked: true, isAvailable: true },
            { id: 102, name: 'Cấp 3', sortOrder: 1, extraPrice: 0, isDefaultChecked: false, isAvailable: true },
          ],
        },
        {
          id: 40,
          name: 'Đồ ăn thêm',
          sortOrder: 1,
          isRequired: false,
          maxSelect: 10,
          isAutoSelect: false,
          allowSubstitution: false,
          allowQuantity: true,
          modifiers: [
            { id: 401, name: 'Tôm (10k)', sortOrder: 0, extraPrice: 10000, isDefaultChecked: false, isAvailable: true },
            { id: 402, name: 'Trứng', sortOrder: 1, extraPrice: 5000, isDefaultChecked: false, isAvailable: true },
            { id: 403, name: 'Nấm kim châm (5k)', sortOrder: 2, extraPrice: 5000, isDefaultChecked: false, isAvailable: true },
          ],
        },
      ],
    },
    {
      id: 4,
      categoryId: 2,
      categoryName: 'Trà Sữa',
      name: 'Hồng Trà Sữa Trân Châu',
      subtitle: 'Size M tiêu chuẩn',
      price: 30000,
      station: 'PHA_CHE',
      isAvailable: true,
      sortOrder: 2,
      imageUrl: null,
      comboItems: [],
      modifierGroups: [
        {
          id: 400,
          name: 'Cỡ ly',
          sortOrder: 0,
          isRequired: true,
          maxSelect: 1,
          isAutoSelect: false,
          allowSubstitution: false,
          allowQuantity: false,
          modifiers: [
            { id: 4001, name: 'Ly M', sortOrder: 0, extraPrice: 0, isDefaultChecked: true, isAvailable: true },
            { id: 4002, name: 'Ly XL', sortOrder: 1, extraPrice: 8000, isDefaultChecked: false, isAvailable: true },
          ],
        },
        {
          id: 4010,
          name: 'Topping pha chế',
          sortOrder: 1,
          isRequired: false,
          maxSelect: 5,
          isAutoSelect: false,
          allowSubstitution: false,
          allowQuantity: true,
          modifiers: [
            { id: 4101, name: 'Trân châu trắng (5k)', sortOrder: 0, extraPrice: 5000, isDefaultChecked: false, isAvailable: true },
            { id: 4102, name: 'Trân châu đường đen (8k)', sortOrder: 1, extraPrice: 8000, isDefaultChecked: false, isAvailable: true },
          ],
        },
      ],
    },
    {
      id: 99,
      categoryId: 3,
      categoryName: 'Topping Mì Cay',
      name: 'Topping Nấm Kim Châm',
      subtitle: 'Gọi thêm ngoài tô',
      price: 5000,
      station: 'BEP_NAU',
      isAvailable: true,
      sortOrder: 3,
      imageUrl: null,
      comboItems: [],
      modifierGroups: [],
    },
  ];
}

async function setupMatrixRoutes(page: Page, scale = 100) {
  const catalog = buildResponsiveCatalog();
  await setupMockApi(page, {
    storeSettingsOverride: {
      ...DEFAULT_STORE_SETTINGS,
      displayScale: { globalPercent: scale, perPath: {}, qrOrderPercent: scale },
    },
  });

  const activePosOrder = {
    orderId: 707,
    orderCode: 'HD-20261206-0707',
    orderType: 'DINE_IN',
    orderSource: 'QR_CODE',
    tableId: 1,
    tableLabel: 'Bàn 01',
    takeawayNumber: null,
    takeawayLabelFormat: null,
    status: 'PENDING',
    paymentMethod: null,
    cashAmount: 0,
    transferAmount: 0,
    subtotalAmount: 45000,
    discountAmount: 0,
    totalAmount: 45000,
    note: null,
    createdAt: '2026-12-06T00:00:00.000Z',
    openedAt: '2026-12-06T00:00:00.000Z',
    paidAt: null,
    tableTransferLogs: [],
    items: [
      {
        id: 1002,
        productId: 1,
        categoryId: 1,
        name: 'Mì Hải Sản',
        quantity: 1,
        unitPrice: 45000,
        lineTotal: 45000,
        modifiers: ['Cấp 1'],
        pricedModifiers: [],
        modifierSelections: [{ groupId: 10, modifierId: 101 }],
        itemNote: 'cho nhiều thịt bò thêm',
        batchNo: 1,
        kitchenStatus: 'NEW',
        isTakeaway: false,
      },
    ],
  };

  await page.route('**/api/v1/**', async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname.endsWith('/public/menu')) {
      const isTakeaway = route.request().url().includes(TAKEAWAY_QR_TOKEN);
      return route.fulfill({
        status: 200,
        json: {
          orderMode: isTakeaway ? 'TAKEAWAY' : 'DINE_IN',
          table: isTakeaway
            ? { tableId: null, tableName: 'Mang về', status: 'AVAILABLE', activeOrderId: null }
            : { tableId: 1, tableName: 'Bàn 01', status: 'AVAILABLE', activeOrderId: null },
          categories: [
            { id: 1, code: 'MI_CAY', name: 'Mỳ Cay Kim Chi Hàn Quốc', sortOrder: 1 },
            { id: 2, code: 'TRA_SUA', name: 'Trà Sữa', sortOrder: 2 },
            { id: 3, code: 'TOPPING', name: 'Topping Mì Cay', sortOrder: 3 },
          ],
          activeOrder: null,
          products: catalog,
          updatedAt: '2026-12-06T06:00:00.000Z',
        },
      });
    }
    if (pathname.includes('/menu/products') || pathname.includes('/pos/menu')) {
      return route.fulfill({ status: 200, json: catalog });
    }
    if (pathname.endsWith('/pos/tables')) {
      return route.fulfill({
        status: 200,
        json: {
          tables: [
            {
              id: 1,
              name: 'Bàn 01',
              qrToken: MOCK_QR_TOKEN,
              status: 'PENDING',
              activeOrderId: 707,
              activeOrder: {
                orderId: 707,
                orderCode: activePosOrder.orderCode,
                orderType: 'DINE_IN',
                tableId: 1,
                tableLabel: 'Bàn 01',
                takeawayNumber: null,
                status: activePosOrder.status,
                subtotalAmount: activePosOrder.subtotalAmount,
                discountAmount: 0,
                totalAmount: activePosOrder.totalAmount,
                createdAt: activePosOrder.createdAt,
              },
            },
          ],
          takeaways: [],
          takeawayQrToken: TAKEAWAY_QR_TOKEN,
        },
      });
    }
    if (pathname.endsWith('/pos/orders/707')) {
      return route.fulfill({ status: 200, json: activePosOrder });
    }
    return route.fallback();
  });
}

test.describe('Full-Size 38-Viewport Responsive Matrix — QrNoteGuard v3 (Rules 1..18)', () => {
  test('audits FULL_RESPONSIVE_VIEWPORTS across Auto-Select, Manual-Uncheck Blocking, Disambiguation, Takeaway Cart, /settings, and POS', async ({
    page,
    isMobile,
  }) => {
    test.setTimeout(300_000);
    await setupMatrixRoutes(page, 100);
    const failures: string[] = [];
    const viewportsToAudit = isMobile
      ? FULL_RESPONSIVE_VIEWPORTS.filter((vp) => vp.segment === 'phone')
      : FULL_RESPONSIVE_VIEWPORTS;

    const waitSheetAnimations = async (testId: string) => {
      await page
        .getByTestId(testId)
        .evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)))
        .catch(() => undefined);
    };

    const auditAllViewports = async (surfaceName: string) => {
      for (const vp of viewportsToAudit) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        const violations = filterLayoutFailures(
          await auditPageLayout16(page, { checkTouchTargets: false }),
        );
        for (const v of violations) {
          failures.push(`${surfaceName} [${vp.name} ${vp.width}x${vp.height}]: ${v.rule} ${v.selector} ${v.detail}`);
        }
      }
    };

    // 1. Mì Hải Sản -> Auto-Selected ("Lấy thêm tôm, trứng, nấm") -> 38 desktop / 14 phone viewports
    await page.goto(`/q/${MOCK_QR_TOKEN}`, { waitUntil: 'load', timeout: 30_000 });
    await page.getByTestId('qr-product-card-1').waitFor({ state: 'visible', timeout: 25_000 });
    await page.getByTestId('qr-product-card-1').click();
    await expect(page.getByTestId('modifier-selector-sheet')).toBeVisible();
    await waitSheetAnimations('modifier-selector-sheet');
    await page.getByTestId('modifier-note-input').fill('Lấy thêm tôm, trứng, nấm');
    await page.getByTestId('modifier-note-input').blur();
    await expect(page.getByTestId('qr-note-guard-auto-selected-card')).toBeVisible();
    await auditAllViewports('ModifierSheet Auto-Selected');

    // 2. Manual Uncheck Blocking (reproduces Screenshots 1 & 2!)
    await page.getByTestId('qr-note-guard-auto-undo-btn').first().click();
    await page.getByTestId('qr-note-guard-auto-undo-btn').last().click();
    await expect(page.getByTestId('qr-note-guard-blocking-card')).toBeVisible();
    await expect(page.getByTestId('qr-note-guard-convert-all-btn')).toBeVisible();
    await auditAllViewports('ModifierSheet Blocking Warning');
    await page.keyboard.press('Escape');

    // 3. Drink Ambiguous Disambiguation ("Thêm trân châu")
    await page.getByTestId('qr-product-card-4').click();
    await waitSheetAnimations('modifier-selector-sheet');
    await page.getByTestId('modifier-note-input').fill('Thêm trân châu');
    await page.getByTestId('modifier-note-input').blur();
    await expect(page.getByTestId('qr-note-guard-disambiguate-btn')).toHaveCount(2);
    await auditAllViewports('ModifierSheet Disambiguation');
    await page.getByTestId('qr-note-guard-disambiguate-btn').first().click();
    await page.getByTestId('confirm-modifier-btn').click();

    // 4. Takeaway Cart Sheet note guard card
    await page.goto(`/q/${TAKEAWAY_QR_TOKEN}`, { waitUntil: 'load', timeout: 30_000 });
    await page.getByTestId('qr-product-card-1').waitFor({ state: 'visible', timeout: 25_000 });
    await page.getByTestId('qr-product-card-1').click();
    await page.getByTestId('confirm-modifier-btn').click();
    await page.getByRole('button', { name: /Giỏ hàng/i }).click();
    await expect(page.getByTestId('qr-cart-sheet')).toBeVisible();
    await waitSheetAnimations('qr-cart-sheet');
    await page.getByTestId('qr-takeaway-note').fill('Không hành, thêm 2 nấm kim châm');
    await expect(page.getByTestId('qr-takeaway-note-guard-card')).toBeVisible();
    await auditAllViewports('QrCartSheet Takeaway Guard');

    // 5. /settings Trang khách QR tab (expanded synonyms + simulator)
    await page.goto('/settings', { waitUntil: 'load', timeout: 30_000 });
    await page.getByRole('tab', { name: 'Trang khách QR' }).waitFor({ state: 'visible', timeout: 25_000 });
    await page.getByRole('tab', { name: 'Trang khách QR' }).click();
    await page.getByTestId('qr-note-guard-advanced-toggle').click();
    await expect(page.getByTestId('qr-note-guard-advanced-panel')).toBeVisible();
    await auditAllViewports('/settings QrNoteGuard');

    // 6. POS Desktop & Touch POS review banner (desktop harness) + verify zero false POS flag on satisfied auto-selected order
    if (!isMobile) {
      for (const vp of [
        { name: 'tablet-768', width: 768, height: 1024 },
        { name: 'pos-1024x600', width: 1024, height: 600 },
        { name: 'desktop-1366', width: 1366, height: 768 },
      ]) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await page.goto('/pos', { waitUntil: 'load', timeout: 30_000 });
        await page.getByTestId('table-card-1').waitFor({ state: 'visible', timeout: 25_000 });
        await page.getByTestId('table-card-1').click();
        await expect(page.getByTestId('pos-note-review-banner')).toBeVisible();
        const posViolations = filterLayoutFailures(
          await auditPageLayout16(page, { checkTouchTargets: false }),
        );
        for (const v of posViolations) {
          failures.push(`POS Desktop [${vp.name} ${vp.width}x${vp.height}]: ${v.rule} ${v.selector} ${v.detail}`);
        }
      }

      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto('/pos/touch', { waitUntil: 'load', timeout: 30_000 });
      await page.getByText('Bàn 01').first().waitFor({ state: 'visible', timeout: 25_000 });
      await page.getByText('Bàn 01').first().click();
      await expect(page.getByTestId('touch-note-review-banner')).toBeVisible();
      const touchViolations = filterLayoutFailures(
        await auditPageLayout16(page, { checkTouchTargets: false }),
      );
      for (const v of touchViolations) {
        failures.push(`POS Touch [1280x800]: ${v.rule} ${v.selector} ${v.detail}`);
      }
    }

    expect(failures).toEqual([]);
  });

  test('audits Display Scale (80%, 100%, 125%, 150%) across representative viewports on QR Note Guard', async ({
    page,
    isMobile,
  }) => {
    test.setTimeout(240_000);
    test.skip(isMobile, 'Full 12-viewport Display Scale sweep runs from desktop harness');
    const failures: string[] = [];

    for (const scale of DISPLAY_SCALE_LEVELS) {
      await setupMatrixRoutes(page, scale);
      await page.goto(`/q/${MOCK_QR_TOKEN}`, { waitUntil: 'load', timeout: 30_000 });
      await page.getByTestId('qr-product-card-1').waitFor({ state: 'visible', timeout: 25_000 });
      await page.getByTestId('qr-product-card-1').click();
      await page.getByTestId('modifier-note-input').fill('Lấy thêm tôm, trứng, nấm');
      await page.getByTestId('modifier-note-input').blur();
      await page.getByTestId('qr-note-guard-auto-undo-btn').first().click();
      await expect(page.getByTestId('qr-note-guard-blocking-card')).toBeVisible();

      for (const vp of DISPLAY_SCALE_REPRESENTATIVE_VIEWPORTS) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        const violations = filterLayoutFailures(
          await auditPageLayout16(page, { checkTouchTargets: false }),
        );
        for (const v of violations) {
          failures.push(
            `Scale ${scale}% [${vp.name} ${vp.width}x${vp.height}]: ${v.rule} ${v.selector} ${v.detail}`,
          );
        }
      }
    }

    expect(failures).toEqual([]);
  });
});
