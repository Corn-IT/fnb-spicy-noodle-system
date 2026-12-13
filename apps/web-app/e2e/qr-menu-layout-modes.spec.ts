import { expect, test } from '@playwright/test';

import { MOCK_QR_TOKEN, setupMockApi } from './fixtures/api-mock';
import { auditPageLayout16 } from './utils/layout-assertions';

const RICH_CATEGORIES = [
  { id: 1, code: 'MI_CAY', name: 'Mỳ Cay Kim Chi Hàn Quốc', stationCode: 'BEP_NAU', sortOrder: 1 },
  { id: 2, code: 'LAU_HQ', name: 'Lẩu Hàn Quốc', stationCode: 'BEP_NAU', sortOrder: 2 },
  { id: 3, code: 'TOPOKI', name: 'Topoki Phô Mai', stationCode: 'BEP_NAU', sortOrder: 3 },
  { id: 4, code: 'BANH_MI', name: 'Bánh Mì Chảo', stationCode: 'BEP_NAU', sortOrder: 4 },
  { id: 5, code: 'GA_RAN', name: 'Gà Rán - Gà Tươi', stationCode: 'BEP_CHIEN', sortOrder: 5 },
  { id: 6, code: 'COMBO_GA', name: 'Combo Gà Rán', stationCode: 'BEP_CHIEN', sortOrder: 6 },
  { id: 7, code: 'AN_VAT', name: 'Đồ Ăn Vặt', stationCode: 'BEP_CHIEN', sortOrder: 7 },
  { id: 8, code: 'PIZZA', name: 'Pizza', stationCode: 'BEP_CHIEN', sortOrder: 8 },
  { id: 9, code: 'TRA_TRAI_CAY', name: 'Trà Trái Cây', stationCode: 'PHA_CHE', sortOrder: 9 },
  { id: 10, code: 'TRA_SUA', name: 'Trà Sữa', stationCode: 'PHA_CHE', sortOrder: 10 },
  { id: 11, code: 'NUOC_EP', name: 'Nước Ép Hoa Quả', stationCode: 'PHA_CHE', sortOrder: 11 },
  { id: 12, code: 'SODA', name: 'Soda Ý', stationCode: 'PHA_CHE', sortOrder: 12 },
];

const RICH_PRODUCTS = RICH_CATEGORIES.flatMap((cat, idx) => [
  {
    id: idx * 2 + 1,
    categoryId: cat.id,
    categoryName: cat.name,
    name: `${cat.name.split(' ')[0]} Đặc Biệt ${idx + 1}`,
    subtitle: idx === 0 ? 'Thịt bò, tôm, mực, xúc xích' : null,
    price: 35000 + idx * 5000,
    station: cat.stationCode,
    isAvailable: true,
    sortOrder: idx * 2 + 1,
    imageUrl: null,
    modifierGroups:
      idx === 0
        ? [
            {
              id: 1,
              name: 'Cấp độ cay',
              isRequired: true,
              maxSelect: 1,
              modifiers: [
                { id: 101, name: 'Cấp 1', extraPrice: 0, isAvailable: true },
                { id: 102, name: 'Cấp 3', extraPrice: 0, isAvailable: true },
              ],
            },
          ]
        : [],
    comboItems: [],
  },
  {
    id: idx * 2 + 2,
    categoryId: cat.id,
    categoryName: cat.name,
    name: `${cat.name.split(' ')[0]} Truyền Thống ${idx + 1}`,
    subtitle: null,
    price: 30000 + idx * 5000,
    station: cat.stationCode,
    isAvailable: true,
    sortOrder: idx * 2 + 2,
    imageUrl: null,
    modifierGroups: [],
    comboItems: [],
  },
]);

async function setupRichQrMenuMock(
  page: Parameters<typeof setupMockApi>[0],
  storeSettingsOverride?: Record<string, unknown>,
  options?: { withActiveOrder?: boolean },
) {
  const withActiveOrder = Boolean(options?.withActiveOrder);
  await setupMockApi(page, { storeSettingsOverride });
  await page.route('**/api/v1/public/menu**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        orderMode: 'DINE_IN',
        table: {
          tableId: 2,
          tableName: 'Bàn 02',
          status: withActiveOrder ? 'OCCUPIED' : 'AVAILABLE',
          activeOrderId: withActiveOrder ? 55 : null,
        },
        stations: [
          { id: 1, code: 'BEP_NAU', name: 'Bếp Nấu', sortOrder: 1 },
          { id: 2, code: 'BEP_CHIEN', name: 'Bếp Chiên', sortOrder: 2 },
          { id: 3, code: 'PHA_CHE', name: 'Pha Chế', sortOrder: 3 },
        ],
        categories: RICH_CATEGORIES,
        activeOrder: withActiveOrder
          ? {
              orderId: 55,
              orderCode: 'HD-20261205-0055',
              status: 'SERVING',
              subtotalAmount: 45000,
              discountAmount: 0,
              totalAmount: 45000,
              tableLabel: 'Bàn 02',
              note: null,
              items: [
                {
                  id: 501,
                  productId: 2,
                  productName: 'Mỳ Truyền Thống 1',
                  quantity: 1,
                  unitPrice: 30000,
                  lineTotal: 30000,
                  batchNo: 1,
                  kitchenStatus: 'PRINTED',
                  itemNote: null,
                  modifiers: [],
                  createdAt: '2026-12-05T10:00:00.000Z',
                },
              ],
              createdAt: '2026-12-05T10:00:00.000Z',
            }
          : null,
        products: RICH_PRODUCTS,
        updatedAt: '2026-12-05T10:00:00.000Z',
      }),
    }),
  );
}

test.describe('QR Guest Menu 3 Layout Modes, Compact Cards & 16-Rule Responsive Audit', () => {
  test('renders 90dvh flexible modifier & cart sheets with swipe-to-close, balanced footer, centered options, and 1-row serving toggle', async ({
    page,
    isMobile,
  }) => {
    await setupRichQrMenuMock(page, undefined, { withActiveOrder: true });
    await page.emulateMedia({ colorScheme: 'dark' });

    await page.goto(`/q/${MOCK_QR_TOKEN}`, { waitUntil: 'networkidle' });
    await expect(page.locator('[data-qr-order-root="true"]')).toBeVisible();

    // Open ModifierSelectorSheet for product 1 (has Cấp độ cay)
    await page.getByTestId('qr-product-card-1').click();
    const sheet = page.getByTestId('modifier-selector-sheet');
    await expect(sheet).toBeVisible();
    await page.waitForTimeout(280);
    await expect(sheet.getByTestId('sheet-drag-handle')).toBeVisible();

    if (isMobile) {
      const vpHeight = page.viewportSize()!.height;
      const sheetBox = await sheet.boundingBox();
      expect(sheetBox).toBeTruthy();
      expect(sheetBox!.height).toBeLessThanOrEqual(Math.ceil(vpHeight * 0.9) + 2);
      expect(sheetBox!.y).toBeGreaterThanOrEqual(Math.floor(vpHeight * 0.1) - 2);
    }

    // Check footer button top vs bottom symmetry inside SheetFooter
    const footerSymmetry = await page.evaluate(() => {
      const btn = document.querySelector('[data-testid="confirm-modifier-btn"]') as HTMLElement | null;
      const footer = btn?.parentElement;
      if (!btn || !footer) return null;
      const btnRect = btn.getBoundingClientRect();
      const footerRect = footer.getBoundingClientRect();
      const borderTopWidth = Number.parseFloat(getComputedStyle(footer).borderTopWidth || '0');
      return {
        topGap: btnRect.top - (footerRect.top + borderTopWidth),
        bottomGap: footerRect.bottom - btnRect.bottom,
      };
    });
    expect(footerSymmetry).toBeTruthy();
    expect(Math.abs(footerSymmetry!.topGap - footerSymmetry!.bottomGap)).toBeLessThanOrEqual(4);

    // Check vertical centering of single-line modifier label inside modifier-option-101
    const optionCentering = await page.evaluate(() => {
      const opt = document.querySelector('[data-testid="modifier-option-101"]') as HTMLElement | null;
      const label = opt?.querySelector('span.block') as HTMLElement | null;
      if (!opt || !label) return null;
      const optRect = opt.getBoundingClientRect();
      const labelRect = label.getBoundingClientRect();
      return {
        topGap: labelRect.top - optRect.top,
        bottomGap: optRect.bottom - labelRect.bottom,
      };
    });
    expect(optionCentering).toBeTruthy();
    expect(Math.abs(optionCentering!.topGap - optionCentering!.bottomGap)).toBeLessThanOrEqual(3);

    const sheetViolations = await auditPageLayout16(page, { checkTouchTargets: true });
    expect(sheetViolations, JSON.stringify(sheetViolations)).toEqual([]);

    // Light drag (+45px) springs back and keeps ModifierSelectorSheet open
    const handleBox = await sheet.getByTestId('sheet-drag-handle').boundingBox();
    expect(handleBox).toBeTruthy();
    const cx = handleBox!.x + handleBox!.width / 2;
    const cy = handleBox!.y + handleBox!.height / 2;
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx, cy + 45, { steps: 6 });
    await page.waitForTimeout(160);
    await page.mouse.up();
    await page.waitForTimeout(320);
    await expect(sheet).toBeVisible();

    // Deliberate drag (+220px) smoothly slides out and closes ModifierSelectorSheet
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx, cy + 220, { steps: 8 });
    await page.mouse.up();
    await expect(sheet).toBeHidden();

    // Re-open, select option, and add to cart
    await page.getByTestId('qr-product-card-1').click();
    await page.waitForTimeout(280);
    await page.getByTestId('modifier-option-101').click();
    await page.getByTestId('confirm-modifier-btn').click();
    await expect(sheet).toBeHidden();

    // Open QrCartSheet -> verify flexible height (< 90dvh for 1 item), CTA omits price, & single-row "Lượt gọi này:" toggle
    await page.getByRole('button', { name: 'Xem chi tiết giỏ hàng' }).click();
    await page.waitForTimeout(280);
    const cartSubmitBtn = page.getByTestId('qr-cart-submit-btn');
    await expect(cartSubmitBtn).toContainText('Xác nhận gọi thêm món (1 món)');
    await expect(cartSubmitBtn).not.toContainText('đ');
    const cartToggle = page.getByTestId('qr-sheet-addon-serving-mode');
    await expect(cartToggle).toBeVisible();
    await expect(cartToggle).toContainText('Lượt gọi này:');

    const toggleMetrics = await page.evaluate(() => {
      const container = document.querySelector('[data-testid="qr-sheet-addon-serving-mode"]') as HTMLElement | null;
      const label = container?.querySelector('span') as HTMLElement | null;
      const btn = document.querySelector('[data-testid="qr-sheet-addon-mode-dine-in"]') as HTMLElement | null;
      const dialog = container?.closest('[role="dialog"]') as HTMLElement | null;
      if (!container || !label || !btn || !dialog) return null;
      const lRect = label.getBoundingClientRect();
      const bRect = btn.getBoundingClientRect();
      return {
        labelCenterY: (lRect.top + lRect.bottom) / 2,
        btnCenterY: (bRect.top + bRect.bottom) / 2,
        containerHeight: container.getBoundingClientRect().height,
        dialogHeight: dialog.getBoundingClientRect().height,
      };
    });
    expect(toggleMetrics).toBeTruthy();
    expect(Math.abs(toggleMetrics!.labelCenterY - toggleMetrics!.btnCenterY)).toBeLessThanOrEqual(8);
    expect(toggleMetrics!.containerHeight).toBeLessThanOrEqual(64);
    if (isMobile) {
      expect(toggleMetrics!.dialogHeight).toBeLessThan(page.viewportSize()!.height * 0.85);
    }

    const cartViolations = await auditPageLayout16(page, { checkTouchTargets: true });
    expect(cartViolations, JSON.stringify(cartViolations)).toEqual([]);

    // Deliberate drag (+220px) on cart sheet handle closes smoothly
    const cartHandleBox = await page.getByRole('dialog').getByTestId('sheet-drag-handle').boundingBox();
    expect(cartHandleBox).toBeTruthy();
    await page.mouse.move(cartHandleBox!.x + cartHandleBox!.width / 2, cartHandleBox!.y + cartHandleBox!.height / 2);
    await page.mouse.down();
    await page.mouse.move(cartHandleBox!.x + cartHandleBox!.width / 2, cartHandleBox!.y + 220, { steps: 8 });
    await page.mouse.up();
    await expect(page.getByRole('dialog')).toBeHidden();
  });

  test('supports expanded, horizontal, and adaptive sidebar layouts across Light and Dark', async ({
    page,
  }) => {
    await setupRichQrMenuMock(page);
    await page.emulateMedia({ colorScheme: 'light' });

    await page.goto(`/q/${MOCK_QR_TOKEN}`, { waitUntil: 'networkidle' });
    await expect(page.locator('[data-qr-order-root="true"]')).toBeVisible();

    // 1. Default mode is expanded, compact toolbar without redundant title, cards omit subtitle & modifier hint
    await expect(page.getByTestId('qr-menu-layout-option-expanded')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('qr-category-bar')).toBeVisible();
    await expect(page.getByText(/Thực đơn món ăn \(\d+\)/)).toHaveCount(0);

    const firstCard = page.getByTestId('qr-product-card-1');
    await expect(firstCard).toBeVisible();
    await expect(firstCard.getByTestId('qr-product-modifier-hint-1')).toHaveCount(0);
    await expect(firstCard.getByText('(Thịt bò, tôm, mực, xúc xích)')).toHaveCount(0);

    // Enlarged base typography check (>= 13px for category chips & >= 14px for product card title)
    const typography = await page.evaluate(() => {
      const catTab = document.querySelector('[data-testid="qr-category-tab-1"]') as HTMLElement | null;
      const prodTitle = document.querySelector('[data-testid="qr-product-card-1"] p') as HTMLElement | null;
      return {
        catFontSize: catTab ? Number.parseFloat(getComputedStyle(catTab).fontSize) : 0,
        prodFontSize: prodTitle ? Number.parseFloat(getComputedStyle(prodTitle).fontSize) : 0,
      };
    });
    expect(typography.catFontSize).toBeGreaterThanOrEqual(13);
    expect(typography.prodFontSize).toBeGreaterThanOrEqual(14);

    // 2. Switch to 2-row horizontal scroll mode + jump to category + audit Light & Dark
    await page.getByTestId('qr-menu-layout-option-horizontal').click();
    await expect(page.getByTestId('qr-category-horizontal-bar')).toBeVisible();
    await expect(page.getByTestId('qr-category-section-1')).toBeVisible();
    await expect(page.getByTestId('qr-category-section-9')).toBeVisible();

    const horizontalLightViolations = await auditPageLayout16(page, { checkTouchTargets: true });
    expect(horizontalLightViolations, JSON.stringify(horizontalLightViolations)).toEqual([]);

    await page.getByTestId('qr-horizontal-cat-tab-9').click();
    await expect(page.getByTestId('qr-category-section-9')).toBeInViewport();

    // 3. The sidebar grid changes column count as the space for product cards changes.
    await page.getByTestId('qr-menu-layout-option-sidebar').click();
    await expect(page.getByTestId('qr-category-sidebar')).toBeVisible();
    const sidebarGrid1 = page.getByTestId('qr-sidebar-product-grid-1');
    const viewport = page.viewportSize()!;
    const columnCount = () => sidebarGrid1.evaluate((grid) =>
      getComputedStyle(grid).gridTemplateColumns.split(' ').length,
    );
    await expect.poll(columnCount).toBeGreaterThan(1);
    await page.setViewportSize({ ...viewport, width: 280 });
    await expect.poll(columnCount).toBe(1);
    await page.setViewportSize(viewport);
    await expect.poll(columnCount).toBeGreaterThan(1);

    // Audit sidebar in Light & Dark
    const sidebarLightViolations = await auditPageLayout16(page, { checkTouchTargets: true });
    expect(sidebarLightViolations, JSON.stringify(sidebarLightViolations)).toEqual([]);

    await page.getByTestId('qr-theme-switcher-btn').click();
    await page.getByTestId('qr-guest-theme-dark').click();
    await expect(page.locator('html')).toHaveClass(/dark/);
    await page.waitForTimeout(200);

    const sidebarDarkViolations = await auditPageLayout16(page, { checkTouchTargets: true });
    expect(sidebarDarkViolations, JSON.stringify(sidebarDarkViolations)).toEqual([]);

    // Add item without modifiers via circular + button (opens default Note & Quantity sheet)
    await page.getByTestId('qr-product-add-btn-2').click();
    await expect(page.getByTestId('modifier-selector-sheet')).toBeVisible();
    await page.getByTestId('confirm-modifier-btn').click();
    await expect(page.getByTestId('modifier-selector-sheet')).toBeHidden();
    await expect(page.getByTestId('qr-product-cart-qty-2')).toHaveText('1');
    await expect(page.getByTestId('qr-submit-order-btn')).toBeVisible();

    // Sidebar stretches near the floating cart bar without overlapping, and bottom scroll has tight spacing
    const sidebarBottomMetrics = await page.evaluate(() => {
      const sidebar = document.querySelector('[data-testid="qr-category-sidebar"]') as HTMLElement | null;
      const floatingBar = document.querySelector('[data-qr-floating-bars="true"]') as HTMLElement | null;
      if (!sidebar || !floatingBar) return null;
      const sRect = sidebar.getBoundingClientRect();
      const bRect = floatingBar.getBoundingClientRect();
      return {
        gap: bRect.top - sRect.bottom,
        sidebarHeight: sRect.height,
      };
    });
    expect(sidebarBottomMetrics).toBeTruthy();
    expect(sidebarBottomMetrics!.gap).toBeGreaterThanOrEqual(0);
    expect(sidebarBottomMetrics!.gap).toBeLessThanOrEqual(28);

    const scrollMetrics = await page.evaluate(() => {
      const rootEl = document.querySelector('[data-qr-order-root="true"]') as HTMLElement | null;
      const scrollParent = (() => {
        let p = rootEl?.parentElement ?? null;
        while (p && p !== document.documentElement) {
          const st = getComputedStyle(p);
          if (/(auto|scroll)/.test(st.overflowY) && p.scrollHeight > p.clientHeight + 1) return p;
          p = p.parentElement;
        }
        return document.scrollingElement ?? document.documentElement;
      })();
      scrollParent.scrollTop = scrollParent.scrollHeight;
      const lastSection = document.querySelector('[data-testid="qr-category-section-12"]') as HTMLElement | null;
      const floatingBar = document.querySelector('[data-qr-floating-bars="true"]') as HTMLElement | null;
      if (!lastSection || !floatingBar) return null;
      return {
        gapAboveBar: floatingBar.getBoundingClientRect().top - lastSection.getBoundingClientRect().bottom,
      };
    });
    expect(scrollMetrics).toBeTruthy();
    expect(scrollMetrics!.gapAboveBar).toBeGreaterThanOrEqual(0);
    expect(scrollMetrics!.gapAboveBar).toBeLessThanOrEqual(36);

    // Jump to Trà Trái Cây in sidebar mode
    await page.getByTestId('qr-sidebar-cat-tab-9').click();
    await expect(page.getByTestId('qr-category-section-9')).toBeInViewport();

    // 4. Reload preserves guest choice in localStorage
    expect(await page.evaluate(() => localStorage.getItem('fnb-qr-guest-menu-layout'))).toBe('sidebar');
    await page.reload({ waitUntil: 'networkidle' });
    await expect(page.getByTestId('qr-category-sidebar')).toBeVisible();
    await expect(page.getByTestId('qr-menu-layout-option-sidebar')).toHaveAttribute('aria-pressed', 'true');

    // Audit expanded mode on Dark theme too
    await page.getByTestId('qr-menu-layout-option-expanded').click();
    await expect(page.getByTestId('qr-category-bar')).toBeVisible();
    const expandedDarkViolations = await auditPageLayout16(page, { checkTouchTargets: true });
    expect(expandedDarkViolations, JSON.stringify(expandedDarkViolations)).toEqual([]);
  });

  test('inherits store default qr.menuLayout when guest has no saved preference and exposes selector in /settings', async ({
    page,
    isMobile,
  }) => {
    await setupRichQrMenuMock(page, {
      qr: {
        storeName: '',
        subtitle: '',
        welcomeMessage: '',
        theme: 'system',
        backgroundPatternEnabled: true,
        menuLayout: 'horizontal',
      },
    });

    await page.goto(`/q/${MOCK_QR_TOKEN}`, { waitUntil: 'networkidle' });
    await expect(page.getByTestId('qr-category-horizontal-bar')).toBeVisible();
    await expect(page.getByTestId('qr-menu-layout-option-horizontal')).toHaveAttribute('aria-pressed', 'true');

    if (!isMobile) {
      await page.goto('/settings', { waitUntil: 'domcontentloaded' });
      await expect(page.getByTestId('input-store-name')).toBeVisible();
      await page.getByRole('tab', { name: /Trang khách QR/i }).click();
      await expect(page.getByTestId('qr-menu-layout-btn-expanded')).toBeVisible();
      await expect(page.getByTestId('qr-menu-layout-btn-horizontal')).toBeVisible();
      await expect(page.getByTestId('qr-menu-layout-btn-sidebar')).toBeVisible();
    }
  });
});
