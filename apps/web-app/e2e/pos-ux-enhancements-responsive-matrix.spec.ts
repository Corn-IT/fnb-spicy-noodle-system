import { DEFAULT_STORE_SETTINGS, type OrderDetailResponse, type PosTableGridResponse, type Product } from '@fnb/shared';
import { expect, test, type Page } from '@playwright/test';

import { setupMockApi } from './fixtures/api-mock';
import {
  auditPageLayout16,
  DISPLAY_SCALE_LEVELS,
  DISPLAY_SCALE_REPRESENTATIVE_VIEWPORTS,
  FULL_RESPONSIVE_VIEWPORTS,
} from './utils/layout-assertions';
import { setUiTheme } from './utils/real-stack-helpers';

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

function filterBlockingViolations(
  violations: Awaited<ReturnType<typeof auditPageLayout16>>,
) {
  return violations.filter((v) => BLOCKING_LAYOUT_RULES.has(v.rule));
}

const STRESS_PRODUCTS: Product[] = [
  {
    id: 1,
    categoryId: 1,
    categoryName: 'Mì Cay 7 Cấp Độ Đặc Biệt',
    name: 'Mì Cay Hải Sản Thập Cẩm',
    subtitle: 'Tôm, mực, ngao',
    price: 55000,
    station: 'BEP_NAU',
    isAvailable: true,
    sortOrder: 1,
    imageUrl: null,
    modifierGroups: [],
    comboItems: [],
  },
  {
    id: 2,
    categoryId: 2,
    categoryName: 'Lẩu Kim Chi Hàn Quốc',
    name: 'Lẩu Bò Mỹ Kim Chi',
    subtitle: null,
    price: 199000,
    station: 'BEP_NAU',
    isAvailable: true,
    sortOrder: 2,
    imageUrl: null,
    modifierGroups: [],
    comboItems: [],
  },
  {
    id: 3,
    categoryId: 3,
    categoryName: 'Trà Sữa & Trà Trái Cây',
    name: 'Trà Đào Cam Sả',
    subtitle: null,
    price: 30000,
    station: 'PHA_CHE',
    isAvailable: true,
    sortOrder: 3,
    imageUrl: null,
    modifierGroups: [],
    comboItems: [],
  },
  {
    id: 4,
    categoryId: 4,
    categoryName: 'Đồ Chiên Ăn Vặt Giòn Rụm',
    name: 'Khoai Tây Lắc Phô Mai',
    subtitle: null,
    price: 25000,
    station: 'BEP_CHIEN',
    isAvailable: true,
    sortOrder: 4,
    imageUrl: null,
    modifierGroups: [],
    comboItems: [],
  },
  {
    id: 5,
    categoryId: 5,
    categoryName: 'Món Chay Thanh Đạm',
    name: 'Mì Cay Nấm Rau Củ Chay',
    subtitle: null,
    price: 49000,
    station: 'BEP_NAU',
    isAvailable: true,
    sortOrder: 5,
    imageUrl: null,
    modifierGroups: [],
    comboItems: [],
  },
];

const MAX_SIX_TAB_TOUCH_NAV = {
  extraPaths: [
    '/pos/touch/stock-status',
    '/pos/touch/invoices',
    '/pos/touch/cashflow',
    '/pos/touch/printer',
    '/pos/touch/hub',
  ],
  labels: {
    '/pos/touch/stock-status': 'Báo hết món nhanh',
    '/pos/touch/invoices': 'Hoá đơn đã trả',
    '/pos/touch/cashflow': 'Kết ca cuối ngày',
    '/pos/touch/printer': 'Máy in & Két tiền',
    '/pos/touch/hub': 'Trung tâm quản lý',
  },
};

async function attachMatrixRoutes(
  page: Page,
  options: { scale?: number; touchBottomNav?: typeof MAX_SIX_TAB_TOUCH_NAV } = {},
) {
  const scale = options.scale ?? 100;
  await setupMockApi(page, {
    storeSettingsOverride: {
      ...DEFAULT_STORE_SETTINGS,
      displayScale: { globalPercent: scale, perPath: {}, qrOrderPercent: scale },
      touchBottomNav: options.touchBottomNav ?? MAX_SIX_TAB_TOUCH_NAV,
    },
  });

  const singleUnitOrder: OrderDetailResponse = {
    orderId: 101,
    orderCode: 'HD-20261209-0101',
    orderType: 'DINE_IN',
    orderSource: 'POS_COUNTER',
    tableId: 1,
    tableLabel: 'Bàn 01',
    tableSeatState: 'SEATED',
    takeawayNumber: null,
    status: 'SERVING',
    paymentMethod: null,
    cashAmount: 0,
    transferAmount: 0,
    subtotalAmount: 55000,
    discountAmount: 0,
    totalAmount: 55000,
    note: null,
    createdAt: '2026-12-09T02:00:00.000Z',
    paidAt: null,
    tableTransferLogs: [],
    items: [
      {
        id: 1001,
        productId: 1,
        categoryId: 1,
        name: 'Mì Cay Hải Sản Thập Cẩm',
        quantity: 1,
        unitPrice: 55000,
        lineTotal: 55000,
        modifiers: ['Cấp 1'],
        pricedModifiers: [],
        itemNote: null,
        batchNo: 1,
        kitchenStatus: 'PRINTED',
      },
      {
        id: 1002,
        productId: 3,
        categoryId: 3,
        name: 'Trà Đào Cam Sả',
        quantity: 1,
        unitPrice: 30000,
        lineTotal: 30000,
        modifiers: [],
        pricedModifiers: [],
        itemNote: null,
        batchNo: 1,
        kitchenStatus: 'CANCELLED',
      },
    ],
  };

  await page.route('**/api/v1/**', async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname.endsWith('/pos/tables')) {
      const grid: PosTableGridResponse = {
        tables: Array.from({ length: 12 }, (_, idx) => ({
          id: idx + 1,
          name: `Bàn ${String(idx + 1).padStart(2, '0')}`,
          qrToken: `${String(idx + 1).padStart(2, '0')}${'a'.repeat(62)}`,
          status: idx === 0 ? 'OCCUPIED' : 'AVAILABLE',
          activeOrderId: idx === 0 ? 101 : null,
          activeOrder:
            idx === 0
              ? {
                  orderId: 101,
                  orderCode: 'HD-20261209-0101',
                  orderType: 'DINE_IN',
                  tableId: 1,
                  tableLabel: 'Bàn 01',
                  takeawayNumber: null,
                  status: 'SERVING',
                  subtotalAmount: 55000,
                  discountAmount: 0,
                  totalAmount: 55000,
                  createdAt: '2026-12-09T02:00:00.000Z',
                }
              : null,
        })),
        takeaways: [],
        takeawayQrToken: 'b'.repeat(64),
      };
      return route.fulfill({ status: 200, json: grid });
    }
    if (/\/pos\/orders\/101$/.test(pathname)) {
      return route.fulfill({ status: 200, json: singleUnitOrder });
    }
    if (pathname.includes('/menu/products') || pathname.includes('/pos/menu')) {
      return route.fulfill({ status: 200, json: STRESS_PRODUCTS });
    }
    return route.fallback();
  });
}

test.describe('POS UX Enhancements — Full-Size 38-Viewport Responsive Matrix & Display Scale (Light + Dark)', () => {
  test('audits /pos (Tier-2 Menu Pills + 1-Unit Invoice), /pos/touch (6-Tab Bottom Nav + TouchActionSheet), and /settings?tab=nav across FULL_RESPONSIVE_VIEWPORTS in Light + Dark', async ({
    page,
    isMobile,
  }) => {
    test.setTimeout(300_000);
    await attachMatrixRoutes(page);
    const failures: string[] = [];
    const viewportsToCheck = isMobile
      ? FULL_RESPONSIVE_VIEWPORTS.filter((v) => v.segment === 'phone')
      : FULL_RESPONSIVE_VIEWPORTS;

    const auditAcross = async (
      surface: string,
      viewports: readonly (typeof FULL_RESPONSIVE_VIEWPORTS)[number][],
    ) => {
      for (const theme of ['light', 'dark'] as const) {
        await setUiTheme(page, theme);
        for (const vp of viewports) {
          await page.setViewportSize({ width: vp.width, height: vp.height });
          const violations = filterBlockingViolations(
            await auditPageLayout16(page, { checkTouchTargets: false }),
          );
          for (const v of violations) {
            failures.push(
              `${surface} [${theme} ${vp.name} ${vp.width}x${vp.height}]: ${v.rule} ${v.selector} ${v.detail}`,
            );
          }
        }
      }
    };

    // 1. /pos — Thực đơn Gọi món nhanh (Tầng 2 danh mục dài) & LiveInvoicePanel 1 phần
    await page.setViewportSize(isMobile ? { width: 390, height: 844 } : { width: 1366, height: 800 });
    await page.goto('/pos', { waitUntil: 'domcontentloaded' });
    await page.getByTestId('table-card-1').click();
    await expect(page.getByTestId('invoice-header-label')).toContainText('Bàn 01');
    if (isMobile) {
      await auditAcross(
        'POS Mobile 1-Unit Invoice (<820px)',
        viewportsToCheck.filter((v) => v.width < 820),
      );
      await page.setViewportSize({ width: 390, height: 844 });
      await page.getByRole('button', { name: 'Menu', exact: true }).click();
      await expect(page.getByTestId('pos-subcategory-bar')).toBeVisible();
      await auditAcross('POS Quick Menu (phone)', viewportsToCheck);
    } else {
      await page.getByTestId('pos-tab-menu').click();
      await expect(page.getByTestId('pos-subcategory-bar')).toBeVisible();
      await auditAcross(
        'POS Quick Menu + 1-Unit Invoice (>=820px)',
        viewportsToCheck.filter((v) => v.width >= 820),
      );
      await auditAcross(
        'POS Quick Menu (<820px)',
        viewportsToCheck.filter((v) => v.width < 820),
      );
    }

    // 2. /settings?tab=nav&section=touch-bottom-nav (TouchBottomNavCustomizationPanel với 6 tab stress test)
    await page.setViewportSize(isMobile ? { width: 390, height: 844 } : { width: 1366, height: 800 });
    await page.goto('/settings?tab=nav&section=touch-bottom-nav', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('touch-bottom-nav-customization-panel')).toBeVisible();
    await auditAcross('Settings TouchBottomNavCustomizationPanel', viewportsToCheck);

    // 3. /pos/touch & /pos/touch/hub với thanh đáy tối đa 6 tab (desktop/tablet viewports >= 768px)
    if (!isMobile) {
      const touchViewports = FULL_RESPONSIVE_VIEWPORTS.filter((v) => v.width >= 768);
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto('/pos/touch', { waitUntil: 'domcontentloaded' });
      await expect(page.getByTestId('touch-bottom-nav')).toBeVisible();
      await auditAcross('Touch Board + 6-Tab Bottom Nav', touchViewports);

      await page.goto('/pos/touch/hub', { waitUntil: 'domcontentloaded' });
      await expect(page.getByTestId('touch-hub-page')).toBeVisible();
      await auditAcross('Touch Hub + 6-Tab Bottom Nav', touchViewports);

      // TouchOrderScreen -> TouchActionSheet ("Thao tác khác") trên đơn 1 phần
      await page.goto('/pos/touch', { waitUntil: 'domcontentloaded' });
      await page.getByTestId('touch-table-card-1').click();
      await page.getByTestId('touch-more-actions').click();
      await expect(page.getByTestId('touch-more-sheet')).toBeVisible();
      await auditAcross('Touch ActionSheet (1-Unit Split Hint)', touchViewports);
    } else {
      // Trên phone (<768px), xác nhận Touch narrow guard sạch sẽ
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto('/pos/touch', { waitUntil: 'domcontentloaded' });
      await expect(page.getByTestId('touch-too-narrow')).toBeVisible();
      await auditAcross('Touch Narrow Guard', viewportsToCheck.filter((v) => v.width < 768));
    }

    expect(failures, failures.join('\n')).toEqual([]);
  });

  test('audits Display Scale (80%, 100%, 125%, 150%) across 12 representative viewports on Quick Menu, Touch 6-Tab Nav, and Settings', async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, 'Display Scale sweep runs from desktop projects covering all 12 widths');
    test.setTimeout(300_000);
    const failures: string[] = [];

    for (const scale of DISPLAY_SCALE_LEVELS) {
      await attachMatrixRoutes(page, { scale });

      // /pos Quick Menu + Invoice across >= 1024px viewports
      await page.setViewportSize({ width: 1366, height: 800 });
      await page.goto('/pos', { waitUntil: 'domcontentloaded' });
      await page.getByTestId('table-card-1').click();
      await page.getByTestId('pos-tab-menu').click();
      await expect(page.getByTestId('pos-subcategory-bar')).toBeVisible();
      for (const vp of DISPLAY_SCALE_REPRESENTATIVE_VIEWPORTS.filter((v) => v.width >= 1024)) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        const violations = filterBlockingViolations(
          await auditPageLayout16(page, { checkTouchTargets: false }),
        );
        failures.push(
          ...violations.map((v) => `Scale ${scale}% /pos [${vp.name}]: ${v.rule} ${v.selector} ${v.detail}`),
        );
      }

      // /settings?tab=nav across all 12 representative viewports (320px..3840px)
      await page.goto('/settings?tab=nav&section=touch-bottom-nav', { waitUntil: 'domcontentloaded' });
      await expect(page.getByTestId('touch-bottom-nav-customization-panel')).toBeVisible();
      for (const vp of DISPLAY_SCALE_REPRESENTATIVE_VIEWPORTS) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        const violations = filterBlockingViolations(
          await auditPageLayout16(page, { checkTouchTargets: false }),
        );
        failures.push(
          ...violations.map(
            (v) => `Scale ${scale}% /settings?tab=nav [${vp.name}]: ${v.rule} ${v.selector} ${v.detail}`,
          ),
        );
      }

      // /pos/touch 6-Tab Bottom Nav across >= 768px representative viewports
      await page.setViewportSize({ width: 1024, height: 600 });
      await page.goto('/pos/touch', { waitUntil: 'domcontentloaded' });
      await expect(page.getByTestId('touch-bottom-nav')).toBeVisible();
      for (const vp of DISPLAY_SCALE_REPRESENTATIVE_VIEWPORTS.filter((v) => v.width >= 768)) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        const violations = filterBlockingViolations(
          await auditPageLayout16(page, { checkTouchTargets: false }),
        );
        failures.push(
          ...violations.map(
            (v) => `Scale ${scale}% /pos/touch [${vp.name}]: ${v.rule} ${v.selector} ${v.detail}`,
          ),
        );
      }
    }

    expect(failures, failures.join('\n')).toEqual([]);
  });
});
