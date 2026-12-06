import { DEFAULT_STORE_SETTINGS, type Product } from '@fnb/shared';
import { expect, test, type Page } from '@playwright/test';

import { MOCK_QR_TOKEN, setupMockApi } from './fixtures/api-mock';
import {
  auditPageLayout16,
  DISPLAY_SCALE_LEVELS,
  DISPLAY_SCALE_REPRESENTATIVE_VIEWPORTS,
  FULL_RESPONSIVE_VIEWPORTS,
} from './utils/layout-assertions';

const STRICT_LAYOUT_RULES = new Set([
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
]);

function filterBlockingViolations(
  violations: Awaited<ReturnType<typeof auditPageLayout16>>,
): Awaited<ReturnType<typeof auditPageLayout16>> {
  return violations.filter((v) => STRICT_LAYOUT_RULES.has(v.rule));
}

function buildRichResponsiveCatalog(): Product[] {
  return [
    {
      id: 1,
      categoryId: 1,
      categoryName: 'Mì Cay 7 Cấp Độ',
      name: 'Mì Cay Hải Sản Đầy Đủ 4 Kiểu Tuỳ Chọn',
      subtitle: 'Ngao, Tôm, Mực, Xúc xích',
      price: 69000,
      station: 'BEP_NAU',
      isAvailable: true,
      sortOrder: 1,
      imageUrl: null,
      comboItems: [],
      modifierGroups: [
        {
          id: 11,
          name: 'Cấp độ cay',
          sortOrder: 0,
          isRequired: true,
          maxSelect: 1,
          isAutoSelect: false,
          allowSubstitution: false,
          allowQuantity: false,
          modifiers: [
            { id: 111, name: 'Cấp 0', sortOrder: 0, extraPrice: 0, isDefaultChecked: true, isAvailable: true },
            { id: 112, name: 'Cấp 3', sortOrder: 1, extraPrice: 0, isDefaultChecked: false, isAvailable: true },
          ],
        },
        {
          id: 12,
          name: 'Đồ ăn thêm (SL)',
          sortOrder: 1,
          isRequired: false,
          maxSelect: 10,
          isAutoSelect: false,
          allowSubstitution: false,
          allowQuantity: true,
          modifiers: [
            { id: 121, name: 'Bò Mỹ', sortOrder: 0, extraPrice: 20000, isDefaultChecked: false, isAvailable: true },
            { id: 122, name: 'Xúc xích', sortOrder: 1, extraPrice: 10000, isDefaultChecked: false, isAvailable: false },
          ],
        },
        {
          id: 13,
          name: 'Đồ ăn mặc định (0đ)',
          sortOrder: 2,
          isRequired: false,
          maxSelect: 2,
          isAutoSelect: true,
          allowSubstitution: false,
          allowQuantity: false,
          modifiers: [
            { id: 131, name: 'Kim chi', sortOrder: 0, extraPrice: 0, isDefaultChecked: true, isAvailable: true },
            { id: 132, name: 'Súp lơ', sortOrder: 1, extraPrice: 0, isDefaultChecked: true, isAvailable: true },
          ],
        },
        {
          id: 14,
          name: 'Đồ ăn chính (Đổi món)',
          sortOrder: 3,
          isRequired: false,
          maxSelect: 3,
          isAutoSelect: true,
          allowSubstitution: true,
          allowQuantity: false,
          modifiers: [
            {
              id: 141,
              name: 'Ngao',
              sortOrder: 0,
              extraPrice: 0,
              isDefaultChecked: true,
              isAvailable: true,
              defaultSubstituteName: 'Tôm',
              allowedSubstituteNames: ['Tôm', 'Mực'],
            },
            {
              id: 142,
              name: 'Tôm',
              sortOrder: 1,
              extraPrice: 0,
              isDefaultChecked: true,
              isAvailable: false,
              defaultSubstituteName: 'Mực',
              allowedSubstituteNames: ['Mực'],
            },
            {
              id: 143,
              name: 'Mực',
              sortOrder: 2,
              extraPrice: 0,
              isDefaultChecked: true,
              isAvailable: true,
              defaultSubstituteName: 'Ngao',
              allowedSubstituteNames: ['Ngao', 'Tôm'],
            },
          ],
        },
      ],
    },
    {
      id: 2,
      categoryId: 3,
      categoryName: 'Trà Sữa',
      name: 'Trà Đào Cam Sả (Đang Tạm Hết)',
      subtitle: 'Size L',
      price: 35000,
      station: 'PHA_CHE',
      isAvailable: false,
      sortOrder: 2,
      imageUrl: null,
      comboItems: [],
      modifierGroups: [],
    },
  ];
}

async function installResponsiveRoutes(
  page: Page,
  options: { theme?: 'light' | 'dark'; scale?: number } = {},
) {
  const catalog = buildRichResponsiveCatalog();
  const theme = options.theme ?? 'light';
  const scale = options.scale ?? 100;

  await setupMockApi(page, {
    storeSettingsOverride: {
      ...DEFAULT_STORE_SETTINGS,
      defaultTheme: theme,
      qr: { storeName: 'Mì Cay Test', subtitle: '', welcomeMessage: '', theme },
      displayScale: { globalPercent: scale, perPath: {}, qrOrderPercent: scale },
    },
  });

  await page.route('**/api/v1/**', async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname.endsWith('/public/menu')) {
      return route.fulfill({
        status: 200,
        json: {
          orderMode: 'DINE_IN',
          table: { tableId: 1, tableName: 'Bàn 01', status: 'AVAILABLE', activeOrderId: null },
          categories: [
            { id: 1, code: 'MI_CAY', name: 'Mì Cay 7 Cấp Độ', sortOrder: 1 },
            { id: 3, code: 'TRA_SUA', name: 'Trà Sữa', sortOrder: 2 },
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
    return route.fallback();
  });
}

test.describe('Full-Size Responsive Matrix — Adaptive ProductFormDrawer & Out-of-Stock Surfaces', () => {
  test('audits all 38 FULL_RESPONSIVE_VIEWPORTS on populated ProductFormDrawer, Copy/Preview Dialogs, QR, POS, and Touch', async ({
    page,
    isMobile,
  }, testInfo) => {
    test.setTimeout(300_000);
    await installResponsiveRoutes(page);

    const failures: string[] = [];
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    // 1. Populated /menu ProductFormDrawer across all 38 viewports
    if (!isMobile) {
      await page.setViewportSize({ width: 1366, height: 768 });
      await page.goto('/menu', { waitUntil: 'domcontentloaded' });
      await expect(page.getByTestId('edit-product-btn-1')).toBeVisible();
      await page.getByTestId('edit-product-btn-1').click();
      await expect(page.getByTestId('product-form-drawer')).toBeVisible();

      // Expand all 4 mode groups (including SUBSTITUTION with warning banner!)
      await page.getByTestId('toggle-all-groups-collapse-btn').click();
      await expect(page.getByTestId('modifier-group-warning-3')).toBeVisible();

      for (const vp of FULL_RESPONSIVE_VIEWPORTS) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        const violations = filterBlockingViolations(
          await auditPageLayout16(page, { checkTouchTargets: false }),
        );
        failures.push(
          ...violations.map(
            (v) => `/menu drawer [${vp.name} ${vp.width}x${vp.height}]: ${v.rule} ${v.selector} ${v.detail}`,
          ),
        );
      }

      // Check Copy & Preview Dialogs across key mobile/tablet/desktop sizes
      const keyDialogViewports = [
        { name: 'mobile-320', width: 320, height: 568 },
        { name: 'mobile-390', width: 390, height: 844 },
        { name: 'tablet-768', width: 768, height: 1024 },
        { name: 'desktop-1366', width: 1366, height: 768 },
        { name: 'desktop-1920', width: 1920, height: 1080 },
      ];

      await page.getByTestId('copy-modifier-groups-btn').click();
      await expect(page.getByTestId('copy-modifier-groups-dialog')).toBeVisible();
      for (const vp of keyDialogViewports) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        const violations = filterBlockingViolations(
          await auditPageLayout16(page, { checkTouchTargets: false }),
        );
        failures.push(
          ...violations.map(
            (v) => `CopyDialog [${vp.name}]: ${v.rule} ${v.selector} ${v.detail}`,
          ),
        );
      }
      await page.keyboard.press('Escape');

      await page.getByTestId('preview-modifier-groups-btn').click();
      await expect(page.getByTestId('product-modifier-preview-dialog')).toBeVisible();
      for (const vp of keyDialogViewports) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        const violations = filterBlockingViolations(
          await auditPageLayout16(page, { checkTouchTargets: false }),
        );
        failures.push(
          ...violations.map(
            (v) => `PreviewDialog [${vp.name}]: ${v.rule} ${v.selector} ${v.detail}`,
          ),
        );
      }
      await page.keyboard.press('Escape');
    }

    // 2. Guest QR across representative FULL_RESPONSIVE_VIEWPORTS (mobile -> ultra-wide) with out-of-stock cards + sheet open
    const qrViewports = isMobile
      ? FULL_RESPONSIVE_VIEWPORTS.filter((v) => v.width <= 480)
      : FULL_RESPONSIVE_VIEWPORTS.filter((_, idx) => idx % 3 === 0 || idx === 0);
    await page.goto(`/q/${MOCK_QR_TOKEN}`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('qr-product-out-of-stock-2')).toBeVisible();
    for (const vp of qrViewports) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      const violations = filterBlockingViolations(
        await auditPageLayout16(page, { checkTouchTargets: false }),
      );
      failures.push(
        ...violations.map((v) => `/qr [${vp.name}]: ${v.rule} ${v.selector} ${v.detail}`),
      );
    }

    // Open ModifierSelectorSheet on mobile 320 & wait for slide-up animation to settle before auditing
    await page.setViewportSize({ width: 320, height: 568 });
    await page.getByTestId('qr-product-card-1').click();
    const sheet = page.getByTestId('modifier-selector-sheet');
    await expect(sheet).toBeVisible();
    await expect
      .poll(async () => Math.round((await sheet.boundingBox())?.height ? (await sheet.evaluate((el) => el.getBoundingClientRect().bottom)) : 9999))
      .toBeLessThanOrEqual(570);
    const sheetViolations = filterBlockingViolations(
      await auditPageLayout16(page, { checkTouchTargets: false }),
    );
    failures.push(
      ...sheetViolations.map((v) => `QR Sheet [320]: ${v.rule} ${v.selector} ${v.detail}`),
    );

    if (!isMobile) {
      // 3. /pos and /pos/touch across desktop/tablet viewports
      await page.setViewportSize({ width: 1024, height: 768 });
      await page.goto('/pos', { waitUntil: 'domcontentloaded' });
      await page.getByTestId('table-card-3').click();
      await page.getByRole('tab', { name: 'Thực đơn' }).click();
      await expect(page.getByTestId('pos-product-out-of-stock-2')).toBeVisible();
      for (const vp of [
        { name: 'pos-1024x768', width: 1024, height: 768 },
        { name: 'desktop-1440', width: 1440, height: 900 },
      ]) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        const violations = filterBlockingViolations(
          await auditPageLayout16(page, { checkTouchTargets: false }),
        );
        failures.push(
          ...violations.map((v) => `/pos [${vp.name}]: ${v.rule} ${v.selector} ${v.detail}`),
        );
      }

      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto('/pos/touch', { waitUntil: 'domcontentloaded' });
      await page.getByTestId('touch-table-card-3').click();
      await expect(page.getByTestId('touch-product-out-of-stock-2')).toBeVisible();
      const touchViolations = filterBlockingViolations(
        await auditPageLayout16(page, { checkTouchTargets: false }),
      );
      failures.push(
        ...touchViolations.map((v) => `/pos/touch [1280x800]: ${v.rule} ${v.selector} ${v.detail}`),
      );
    }

    await testInfo.attach('full-responsive-findings', {
      body: JSON.stringify(failures, null, 2),
      contentType: 'application/json',
    });
    expect(pageErrors, pageErrors.join('\n')).toEqual([]);
    expect(failures, failures.join('\n')).toEqual([]);
  });

  for (const theme of ['light', 'dark'] as const) {
    for (const scale of DISPLAY_SCALE_LEVELS) {
      test(`${theme} ${scale}% displayScale across DISPLAY_SCALE_REPRESENTATIVE_VIEWPORTS`, async ({
        page,
        isMobile,
      }, testInfo) => {
        test.setTimeout(240_000);
        test.skip(isMobile, 'Drawer + full scale sweep runs from desktop harness');
        await installResponsiveRoutes(page, { theme, scale });

        const failures: string[] = [];
        const errors: string[] = [];
        page.on('pageerror', (e) => errors.push(e.message));

        await page.setViewportSize({ width: 1366, height: 768 });
        await page.goto('/menu', { waitUntil: 'domcontentloaded' });
        await expect.poll(() =>
          page.evaluate(() => document.documentElement.classList.contains('dark')),
        ).toBe(theme === 'dark');

        await page.getByTestId('edit-product-btn-1').click();
        await expect(page.getByTestId('product-form-drawer')).toBeVisible();
        await page.getByTestId('toggle-all-groups-collapse-btn').click();

        for (const vp of DISPLAY_SCALE_REPRESENTATIVE_VIEWPORTS) {
          await page.setViewportSize({ width: vp.width, height: vp.height });
          const violations = filterBlockingViolations(
            await auditPageLayout16(page, { checkTouchTargets: false }),
          );
          failures.push(
            ...violations.map(
              (v) => `/menu drawer (${theme} ${scale}%) [${vp.name}]: ${v.rule} ${v.selector} ${v.detail}`,
            ),
          );
        }

        await testInfo.attach(`scale-${theme}-${scale}-findings`, {
          body: JSON.stringify(failures, null, 2),
          contentType: 'application/json',
        });
        expect(errors, errors.join('\n')).toEqual([]);
        expect(failures, failures.join('\n')).toEqual([]);
      });
    }
  }
});
