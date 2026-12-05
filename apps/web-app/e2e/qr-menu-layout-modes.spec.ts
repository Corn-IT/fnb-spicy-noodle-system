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
) {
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
          status: 'AVAILABLE',
          activeOrderId: null,
        },
        stations: [
          { id: 1, code: 'BEP_NAU', name: 'Bếp Nấu', sortOrder: 1 },
          { id: 2, code: 'BEP_CHIEN', name: 'Bếp Chiên', sortOrder: 2 },
          { id: 3, code: 'PHA_CHE', name: 'Pha Chế', sortOrder: 3 },
        ],
        categories: RICH_CATEGORIES,
        activeOrder: null,
        products: RICH_PRODUCTS,
        updatedAt: '2026-12-05T10:00:00.000Z',
      }),
    }),
  );
}

test.describe('QR Guest Menu 3 Layout Modes, Compact Cards & 16-Rule Responsive Audit', () => {
  test('supports expanded (default), 2-row horizontal scroll, and 2-column sidebar layouts with 0 layout/a11y violations across Light & Dark', async ({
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

    // 3. Switch to sidebar mode -> verify 2-column grid with circular + buttons + cart add
    await page.getByTestId('qr-menu-layout-option-sidebar').click();
    await expect(page.getByTestId('qr-category-sidebar')).toBeVisible();
    const sidebarGrid1 = page.getByTestId('qr-sidebar-product-grid-1');
    await expect(sidebarGrid1).toHaveClass(/grid-cols-2/);

    // Audit sidebar in Light & Dark
    const sidebarLightViolations = await auditPageLayout16(page, { checkTouchTargets: true });
    expect(sidebarLightViolations, JSON.stringify(sidebarLightViolations)).toEqual([]);

    await page.getByTestId('qr-theme-switcher-btn').click();
    await page.getByTestId('qr-guest-theme-dark').click();
    await expect(page.locator('html')).toHaveClass(/dark/);
    await page.waitForTimeout(200);

    const sidebarDarkViolations = await auditPageLayout16(page, { checkTouchTargets: true });
    expect(sidebarDarkViolations, JSON.stringify(sidebarDarkViolations)).toEqual([]);

    // Add item without modifiers via circular + button
    await page.getByTestId('qr-product-add-btn-2').click();
    await expect(page.getByTestId('qr-product-cart-qty-2')).toHaveText('1');
    await expect(page.getByTestId('qr-submit-order-btn')).toBeVisible();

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
