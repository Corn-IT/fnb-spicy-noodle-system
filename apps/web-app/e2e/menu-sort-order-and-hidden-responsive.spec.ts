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
  'CHILD_OVERFLOWS_CONTAINER',
  'SIBLING_ELEMENT_OVERLAP',
]);

function filterBlockingViolations(
  violations: Awaited<ReturnType<typeof auditPageLayout16>>,
) {
  return violations.filter((v) => STRICT_LAYOUT_RULES.has(v.rule));
}

function buildThreeStateMenuCatalog(): Product[] {
  return [
    {
      id: 1,
      categoryId: 1,
      categoryName: 'Mì Cay 7 Cấp Độ',
      name: 'Mì Cay Bò Mỹ (Đang Bán)',
      subtitle: 'Bò Mỹ, kim chi, nấm',
      price: 69000,
      station: 'BEP_NAU',
      isAvailable: true,
      isHidden: false,
      sortOrder: 1,
      imageUrl: null,
      comboItems: [],
      modifierGroups: [
        {
          id: 501,
          name: 'Cấp độ cay',
          isRequired: true,
          maxSelect: 1,
          allowSubstitution: false,
          allowQuantity: false,
          modifiers: [
            { id: 5001, name: 'Cấp 0', extraPrice: 0, isDefaultChecked: true, isAvailable: true },
            { id: 5002, name: 'Cấp 1', extraPrice: 0, isDefaultChecked: false, isAvailable: true },
            { id: 5003, name: 'Cấp 7', extraPrice: 5000, isDefaultChecked: false, isAvailable: true },
          ],
        },
        {
          id: 502,
          name: 'Đồ ăn thêm',
          isRequired: false,
          maxSelect: 3,
          allowSubstitution: false,
          allowQuantity: true,
          modifiers: [
            { id: 5004, name: 'Xúc xích', extraPrice: 10000, isDefaultChecked: false, isAvailable: true },
          ],
        },
      ],
    },
    {
      id: 2,
      categoryId: 3,
      categoryName: 'Trà Trái Cây',
      name: 'Trà Đào Cam Sả (Tạm Hết)',
      subtitle: 'Size M/L',
      price: 35000,
      station: 'PHA_CHE',
      isAvailable: false,
      isHidden: false,
      sortOrder: 2,
      imageUrl: null,
      comboItems: [],
      modifierGroups: [],
    },
    {
      id: 3,
      categoryId: 1,
      categoryName: 'Mì Cay 7 Cấp Độ',
      name: 'Mì Hải Sản Đặc Biệt (Tạm Ẩn)',
      subtitle: 'Ẩn khỏi POS và QR',
      price: 89000,
      station: 'BEP_NAU',
      isAvailable: false,
      isHidden: true,
      sortOrder: 3,
      imageUrl: null,
      comboItems: [],
      modifierGroups: [],
    },
    {
      id: 4,
      categoryId: 1,
      categoryName: 'Mì Cay 7 Cấp Độ',
      name: 'Mì Cay Gà Xé (Đích Chép Diff)',
      subtitle: 'Kiểm thử Upsert nhóm tuỳ chọn',
      price: 65000,
      station: 'BEP_NAU',
      isAvailable: true,
      isHidden: false,
      sortOrder: 4,
      imageUrl: null,
      comboItems: [],
      modifierGroups: [
        {
          id: 601,
          name: 'Cấp độ cay',
          isRequired: true,
          maxSelect: 1,
          allowSubstitution: false,
          allowQuantity: false,
          modifiers: [
            { id: 6001, name: 'Cấp 0', extraPrice: 0, isDefaultChecked: true, isAvailable: true },
            { id: 6002, name: 'Cấp 1', extraPrice: 0, isDefaultChecked: false, isAvailable: true },
          ],
        },
        {
          id: 602,
          name: 'Đồ ăn thêm',
          isRequired: false,
          maxSelect: 5,
          allowSubstitution: false,
          allowQuantity: true,
          modifiers: [
            { id: 6003, name: 'Xúc xích', extraPrice: 5000, isDefaultChecked: false, isAvailable: true },
          ],
        },
        {
          id: 603,
          name: 'Nhóm riêng món đích',
          isRequired: false,
          maxSelect: 1,
          allowSubstitution: false,
          allowQuantity: false,
          modifiers: [
            { id: 6004, name: 'Không hành', extraPrice: 0, isDefaultChecked: false, isAvailable: true },
          ],
        },
      ],
    },
    {
      id: 5,
      categoryId: 1,
      categoryName: 'Mì Cay 7 Cấp Độ',
      name: 'Mì Cay Hải Sản Nguồn Chuẩn',
      subtitle: 'Nguồn chép đầy đủ nhóm',
      price: 75000,
      station: 'BEP_NAU',
      isAvailable: true,
      isHidden: false,
      sortOrder: 5,
      imageUrl: null,
      comboItems: [],
      modifierGroups: [
        {
          id: 701,
          name: 'Cấp độ cay',
          isRequired: true,
          maxSelect: 1,
          allowSubstitution: false,
          allowQuantity: false,
          modifiers: [
            { id: 7001, name: 'Cấp 0', extraPrice: 0, isDefaultChecked: true, isAvailable: true },
            { id: 7002, name: 'Cấp 1', extraPrice: 0, isDefaultChecked: false, isAvailable: true },
          ],
        },
        {
          id: 702,
          name: 'Đồ ăn thêm',
          isRequired: false,
          maxSelect: 5,
          allowSubstitution: false,
          allowQuantity: true,
          modifiers: [
            { id: 7003, name: 'Xúc xích', extraPrice: 8000, isDefaultChecked: false, isAvailable: false },
            { id: 7004, name: 'Bò Mỹ', extraPrice: 15000, isDefaultChecked: false, isAvailable: true },
          ],
        },
        {
          id: 703,
          name: 'Size Nồi',
          isRequired: true,
          maxSelect: 1,
          allowSubstitution: false,
          allowQuantity: false,
          modifiers: [
            { id: 7005, name: 'Thố Nhỏ', extraPrice: 0, isDefaultChecked: true, isAvailable: true },
            { id: 7006, name: 'Nồi Lớn', extraPrice: 20000, isDefaultChecked: false, isAvailable: true },
          ],
        },
      ],
    },
  ];
}

async function installMockMenuRoutes(
  page: Page,
  options: { theme?: 'light' | 'dark'; scale?: number } = {},
) {
  const catalog = buildThreeStateMenuCatalog();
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
            { id: 1, code: 'MI_CAY', name: 'Mì Cay 7 Cấp Độ', stationCode: 'BEP_NAU', sortOrder: 1 },
            { id: 3, code: 'TRA_TRAI_CAY', name: 'Trà Trái Cây', stationCode: 'PHA_CHE', sortOrder: 2 },
          ],
          activeOrder: null,
          products: catalog.filter((p) => !p.isHidden),
          updatedAt: '2026-12-09T15:00:00.000Z',
        },
      });
    }
    if (pathname.includes('/menu/products') || pathname.includes('/pos/menu')) {
      return route.fulfill({ status: 200, json: catalog });
    }
    return route.fallback();
  });
}

test.describe('Full-Size Responsive Matrix — Contiguous Sort Order & Temporary Hidden State', () => {
  test('audits all 38 FULL_RESPONSIVE_VIEWPORTS on /menu (table + mobile cards + 3-state Drawer), /pos, /pos/touch, /pos/touch/stock-status & QR', async ({
    page,
    isMobile,
  }, testInfo) => {
    test.setTimeout(300_000);
    await installMockMenuRoutes(page);

    const failures: string[] = [];
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    if (!isMobile) {
      // 1. /menu across all 38 viewports (both BaseTable on desktop/tablet and mobile cards on phone)
      await page.setViewportSize({ width: 1366, height: 768 });
      await page.goto('/menu', { waitUntil: 'domcontentloaded' });
      await expect(page.getByTestId('product-status-toggle-1')).toContainText('Đang bán');
      await expect(page.getByTestId('product-status-toggle-2')).toContainText('Tạm hết');
      await expect(page.getByTestId('product-status-toggle-3')).toContainText('Tạm ẩn');
      await expect(page.getByTestId('menu-dropdown-status')).toBeVisible();
      for (const checkVp of [
        { width: 1280, height: 720 },
        { width: 1366, height: 768 },
        { width: 1440, height: 900 },
        { width: 1920, height: 1080 },
      ]) {
        await page.setViewportSize(checkVp);
        const layoutCheck = await page.evaluate(() => {
          const table = document.querySelector('[data-testid="menu-management-page"] table');
          const scroller = table?.closest('[data-scroll-intended]') ?? table?.parentElement;
          const ths = Array.from(table?.querySelectorAll('thead th') ?? []);
          const byHeader = Object.fromEntries(
            ths.map((th) => [th.textContent?.trim() ?? '', th.getBoundingClientRect().width]),
          );
          if (!scroller) return null;
          return {
            scrollWidth: scroller.scrollWidth,
            clientWidth: scroller.clientWidth,
            byHeader,
          };
        });
        if (layoutCheck) {
          expect(layoutCheck.scrollWidth).toBeLessThanOrEqual(layoutCheck.clientWidth + 2);
          // Compact fixed columns never bloat on wider viewports; Nhóm tuỳ chọn absorbs remaining width
          expect(layoutCheck.byHeader['Trạng thái']).toBeLessThanOrEqual(110);
          expect(layoutCheck.byHeader['Danh mục']).toBeGreaterThanOrEqual(155);
          expect(layoutCheck.byHeader['Danh mục']).toBeLessThanOrEqual(175);
          if (checkVp.width >= 1366) {
            expect(layoutCheck.byHeader['Nhóm tuỳ chọn']).toBeGreaterThanOrEqual(250);
            const pill1Box = await page.getByTestId('product-modifier-badge-1-501').boundingBox();
            const pill2Box = await page.getByTestId('product-modifier-badge-1-502').boundingBox();
            expect(pill1Box).not.toBeNull();
            expect(pill2Box).not.toBeNull();
            expect(Math.abs(pill1Box!.y - pill2Box!.y)).toBeLessThanOrEqual(2);
          }
        }
      }

      // Hovering a modifier pill opens a readable tooltip listing the group's options
      await page.setViewportSize({ width: 1440, height: 900 });
      const modPill = page.getByTestId('product-modifier-badge-1-501');
      await modPill.hover();
      const tooltip = page.getByRole('tooltip');
      await expect(tooltip).toBeVisible();
      await expect(tooltip).toContainText('Cấp độ cay');
      await expect(tooltip).toContainText('Cấp 0');
      await expect(tooltip).toContainText('Cấp 7');
      await expect(tooltip).toContainText('+5.000 đ');
      await page.mouse.move(0, 0);
      await expect(tooltip).toHaveCount(0);

      for (const vp of FULL_RESPONSIVE_VIEWPORTS) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        const violations = filterBlockingViolations(
          await auditPageLayout16(page, { checkTouchTargets: false }),
        );
        failures.push(
          ...violations.map(
            (v) => `/menu [${vp.name} ${vp.width}x${vp.height}]: ${v.rule} ${v.selector} ${v.detail}`,
          ),
        );
      }

      // 2. ProductFormDrawer on hidden item #3 across all 38 viewports + Preview dialog notice
      await page.setViewportSize({ width: 1366, height: 768 });
      await page.getByTestId('edit-product-btn-3').click();
      await expect(page.getByTestId('product-form-drawer')).toBeVisible();
      await expect(page.getByTestId('product-status-option-HIDDEN')).toHaveAttribute(
        'aria-checked',
        'true',
      );
      await expect(page.getByTestId('product-sort-input')).toHaveValue('3');

      for (const vp of FULL_RESPONSIVE_VIEWPORTS) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        const violations = filterBlockingViolations(
          await auditPageLayout16(page, { checkTouchTargets: false }),
        );
        failures.push(
          ...violations.map(
            (v) => `/menu drawer (HIDDEN) [${vp.name} ${vp.width}x${vp.height}]: ${v.rule} ${v.selector} ${v.detail}`,
          ),
        );
      }

      // Preview dialog on hidden item shows Tạm ẩn notice cleanly across key viewports
      await page.setViewportSize({ width: 1366, height: 768 });
      await page.getByTestId('preview-modifier-groups-btn').click();
      await expect(page.getByTestId('product-modifier-preview-dialog')).toBeVisible();
      await expect(page.getByText(/trạng thái Tạm ẩn/i)).toBeVisible();
      for (const vp of [
        { name: 'mobile-320', width: 320, height: 568 },
        { name: 'tablet-768', width: 768, height: 1024 },
        { name: 'desktop-1366', width: 1366, height: 768 },
      ]) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        const violations = filterBlockingViolations(
          await auditPageLayout16(page, { checkTouchTargets: false }),
        );
        failures.push(
          ...violations.map((v) => `PreviewHidden [${vp.name}]: ${v.rule} ${v.selector} ${v.detail}`),
        );
      }
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');

      // 2b. CopyModifierGroupsDialog (Upsert + Diff Preview) full 38-viewport responsive & functional audit
      await page.setViewportSize({ width: 1366, height: 768 });
      await page.getByTestId('edit-product-btn-4').click();
      await expect(page.getByTestId('product-form-drawer')).toBeVisible();
      await page.getByTestId('copy-modifier-groups-btn').click();
      await expect(page.getByTestId('copy-modifier-groups-dialog')).toBeVisible();
      await expect(page.getByTestId('copy-preview-empty')).toBeVisible();

      // Select source #5 on Desktop -> shows UNCHANGED (no color) / UPDATE (amber) / INSERT (green)
      await page.getByTestId('copy-source-product-5').click();
      await expect(page.getByTestId('copy-preview-group-cap do cay')).toHaveAttribute('data-diff-status', 'UNCHANGED');
      await expect(page.getByTestId('copy-preview-group-do an them')).toHaveAttribute('data-diff-status', 'UPDATE');
      await expect(page.getByTestId('copy-preview-group-size noi')).toHaveAttribute('data-diff-status', 'INSERT');

      // Check replace mode REMOVE preview then switch back to Upsert
      await page.getByTestId('copy-strategy-replace').click();
      await expect(page.getByTestId('copy-preview-group-nhom rieng mon dich')).toHaveAttribute('data-diff-status', 'REMOVE');
      await page.getByTestId('copy-strategy-upsert').click();

      // Audit all 38 viewports on open CopyModifierGroupsDialog (2-step mobile on < 768px with touch targets, 2-col desktop on >= 768px)
      let switchedToMobileStep2 = false;
      for (const vp of FULL_RESPONSIVE_VIEWPORTS) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        if (vp.width < 768 && !switchedToMobileStep2) {
          // Audit Mobile Step 1 (Source List) before switching to Step 2 (Diff Preview)
          await expect(page.getByTestId('copy-source-list-pane')).toBeVisible();
          const step1Violations = (await auditPageLayout16(page, { checkTouchTargets: true })).filter(
            (v) =>
              STRICT_LAYOUT_RULES.has(v.rule) ||
              (v.rule === 'TOUCH_TARGET_TOO_SMALL' && v.selector.includes('copy-')),
          );
          failures.push(
            ...step1Violations.map(
              (v) => `CopyModifierDialog Step1 [${vp.name} ${vp.width}x${vp.height}]: ${v.rule} ${v.selector} ${v.detail}`,
            ),
          );

          await page.getByTestId('copy-mobile-to-preview-btn').click();
          await expect(page.getByTestId('copy-preview-pane')).toBeVisible();
          await expect(page.getByTestId('copy-mobile-back-btn')).toBeVisible();
          switchedToMobileStep2 = true;
        }
        const rawViolations = await auditPageLayout16(page, { checkTouchTargets: vp.width < 768 });
        const violations = rawViolations.filter(
          (v) =>
            STRICT_LAYOUT_RULES.has(v.rule) ||
            (vp.width < 768 && v.rule === 'TOUCH_TARGET_TOO_SMALL' && v.selector.includes('copy-')),
        );
        failures.push(
          ...violations.map(
            (v) => `CopyModifierDialog [${vp.name} ${vp.width}x${vp.height}]: ${v.rule} ${v.selector} ${v.detail}`,
          ),
        );
      }

      // Apply Upsert at desktop & confirm NO duplicate "(2)" and total groups = 4
      await page.setViewportSize({ width: 1366, height: 768 });
      await page.getByTestId('copy-modifier-confirm-btn').click();
      await expect(page.getByTestId('copy-modifier-groups-dialog')).toHaveCount(0);
      await expect(
        page.getByText(/2\. Các nhóm tuỳ chọn trong sản phẩm \(4\)/i),
      ).toBeVisible();
      await expect(page.locator('input[value*="(2)"]')).toHaveCount(0);
      // Close dirty drawer via Unsaved Guard before navigating away
      await page.getByRole('button', { name: 'Huỷ bỏ' }).click();
      await expect(page.getByTestId('product-drawer-unsaved-dialog')).toBeVisible();
      await page.getByTestId('unsaved-discard-close-btn').click();
      await expect(page.getByTestId('product-form-drawer')).toHaveCount(0);

      // 3. /pos, /pos/touch, and /pos/touch/stock-status hide #3 across desktop/tablet viewports
      await page.setViewportSize({ width: 1024, height: 768 });
      await page.goto('/pos', { waitUntil: 'domcontentloaded' });
      await page.getByTestId('table-card-3').click();
      await page.getByRole('tab', { name: 'Thực đơn' }).click();
      await expect(page.getByTestId('pos-menu-product-1')).toBeVisible();
      await expect(page.getByTestId('pos-menu-product-2')).toBeVisible();
      await expect(page.getByTestId('pos-menu-product-3')).toHaveCount(0);

      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto('/pos/touch', { waitUntil: 'domcontentloaded' });
      await page.getByTestId('touch-table-card-3').click();
      await expect(page.getByTestId('touch-product-1')).toBeVisible();
      await expect(page.getByTestId('touch-product-2')).toBeVisible();
      await expect(page.getByTestId('touch-product-3')).toHaveCount(0);

      await page.goto('/pos/touch/stock-status', { waitUntil: 'domcontentloaded' });
      await expect(page.getByTestId('touch-stock-card-1')).toBeVisible();
      await expect(page.getByTestId('touch-stock-card-2')).toBeVisible();
      await expect(page.getByTestId('touch-stock-card-3')).toHaveCount(0);
      for (const vp of [
        { name: 'tablet-768', width: 768, height: 1024 },
        { name: 'tablet-1280', width: 1280, height: 800 },
      ]) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        const violations = filterBlockingViolations(
          await auditPageLayout16(page, { checkTouchTargets: false }),
        );
        failures.push(
          ...violations.map((v) => `/pos/touch/stock-status [${vp.name}]: ${v.rule} ${v.selector} ${v.detail}`),
        );
      }
    }

    // 4. Guest QR hides #3 and stays responsive
    const qrViewports = isMobile
      ? FULL_RESPONSIVE_VIEWPORTS.filter((v) => v.width <= 480)
      : FULL_RESPONSIVE_VIEWPORTS.filter((_, idx) => idx % 4 === 0 || idx === 0);
    await page.goto(`/q/${MOCK_QR_TOKEN}`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('qr-product-card-1')).toBeVisible();
    await expect(page.getByTestId('qr-product-card-2')).toBeVisible();
    await expect(page.getByTestId('qr-product-card-3')).toHaveCount(0);
    for (const vp of qrViewports) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      const violations = filterBlockingViolations(
        await auditPageLayout16(page, { checkTouchTargets: false }),
      );
      failures.push(
        ...violations.map((v) => `/qr [${vp.name}]: ${v.rule} ${v.selector} ${v.detail}`),
      );
    }

    await testInfo.attach('menu-sort-hidden-responsive-findings', {
      body: JSON.stringify(failures, null, 2),
      contentType: 'application/json',
    });
    expect(pageErrors, pageErrors.join('\n')).toEqual([]);
    expect(failures, failures.join('\n')).toEqual([]);
  });

  for (const theme of ['light', 'dark'] as const) {
    for (const scale of DISPLAY_SCALE_LEVELS) {
      test(`${theme} ${scale}% displayScale across DISPLAY_SCALE_REPRESENTATIVE_VIEWPORTS on /menu & Drawer`, async ({
        page,
        isMobile,
      }, testInfo) => {
        test.setTimeout(240_000);
        test.skip(isMobile, 'Full scale sweep runs from desktop harness');
        await installMockMenuRoutes(page, { theme, scale });

        const failures: string[] = [];
        const errors: string[] = [];
        page.on('pageerror', (e) => errors.push(e.message));

        await page.setViewportSize({ width: 1366, height: 768 });
        await page.goto('/menu', { waitUntil: 'domcontentloaded' });
        await expect.poll(() =>
          page.evaluate(() => document.documentElement.classList.contains('dark')),
        ).toBe(theme === 'dark');

        for (const vp of DISPLAY_SCALE_REPRESENTATIVE_VIEWPORTS) {
          await page.setViewportSize({ width: vp.width, height: vp.height });
          const violations = filterBlockingViolations(
            await auditPageLayout16(page, { checkTouchTargets: false }),
          );
          failures.push(
            ...violations.map(
              (v) => `/menu (${theme} ${scale}%) [${vp.name}]: ${v.rule} ${v.selector} ${v.detail}`,
            ),
          );
        }

        await page.setViewportSize({ width: 1366, height: 768 });
        await page.getByTestId('edit-product-btn-3').click();
        await expect(page.getByTestId('product-form-drawer')).toBeVisible();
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

        await page.setViewportSize({ width: 1366, height: 768 });
        await page.keyboard.press('Escape');
        await expect(page.getByTestId('product-form-drawer')).toHaveCount(0);
        await page.getByTestId('edit-product-btn-4').click();
        await expect(page.getByTestId('product-form-drawer')).toBeVisible();
        await page.getByTestId('copy-modifier-groups-btn').click();
        await expect(page.getByTestId('copy-modifier-groups-dialog')).toBeVisible();
        await page.getByTestId('copy-source-product-5').click();

        for (const vp of DISPLAY_SCALE_REPRESENTATIVE_VIEWPORTS) {
          await page.setViewportSize({ width: vp.width, height: vp.height });
          if (vp.width < 768) {
            const toPreviewBtn = page.getByTestId('copy-mobile-to-preview-btn');
            if ((await toPreviewBtn.count()) > 0) {
              await toPreviewBtn.click();
            }
          }
          const rawViolations = await auditPageLayout16(page, { checkTouchTargets: vp.width < 768 });
          const violations = rawViolations.filter(
            (v) =>
              STRICT_LAYOUT_RULES.has(v.rule) ||
              (vp.width < 768 && v.rule === 'TOUCH_TARGET_TOO_SMALL' && v.selector.includes('copy-')),
          );
          failures.push(
            ...violations.map(
              (v) => `CopyModifierDialog (${theme} ${scale}%) [${vp.name}]: ${v.rule} ${v.selector} ${v.detail}`,
            ),
          );
        }
        await page.keyboard.press('Escape');
        await page.keyboard.press('Escape');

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
