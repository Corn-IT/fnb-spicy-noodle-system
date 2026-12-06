import type { Product } from '@fnb/shared';
import { expect, test, type Page } from '@playwright/test';

import { MOCK_QR_TOKEN, setupMockApi } from './fixtures/api-mock';

function buildStatefulMenuCatalog(): Product[] {
  return [
    {
      id: 1,
      categoryId: 1,
      categoryName: 'Mì Cay 7 Cấp Độ',
      name: 'Mì Cay Hải Sản Matrix',
      subtitle: 'Tôm, mực, ngao',
      price: 69000,
      station: 'BEP_NAU',
      isAvailable: true,
      sortOrder: 1,
      imageUrl: null,
      comboItems: [],
      modifierGroups: [
        {
          id: 101,
          name: 'Cấp độ cay',
          sortOrder: 0,
          isRequired: true,
          maxSelect: 1,
          isAutoSelect: false,
          allowSubstitution: false,
          allowQuantity: false,
          modifiers: [
            {
              id: 1001,
              name: 'Cấp 1',
              sortOrder: 0,
              extraPrice: 0,
              isDefaultChecked: true,
              isAvailable: true,
              defaultSubstituteName: null,
              allowedSubstituteNames: null,
            },
            {
              id: 1002,
              name: 'Cấp 3',
              sortOrder: 1,
              extraPrice: 0,
              isDefaultChecked: false,
              isAvailable: true,
              defaultSubstituteName: null,
              allowedSubstituteNames: null,
            },
          ],
        },
        {
          id: 102,
          name: 'Đồ ăn thêm',
          sortOrder: 1,
          isRequired: false,
          maxSelect: 4,
          isAutoSelect: false,
          allowSubstitution: false,
          allowQuantity: true,
          modifiers: [
            {
              id: 1003,
              name: 'Bò Mỹ',
              sortOrder: 0,
              extraPrice: 20000,
              isDefaultChecked: false,
              isAvailable: true,
              defaultSubstituteName: null,
              allowedSubstituteNames: null,
            },
            {
              id: 1004,
              name: 'Xúc xích',
              sortOrder: 1,
              extraPrice: 10000,
              isDefaultChecked: false,
              isAvailable: true,
              defaultSubstituteName: null,
              allowedSubstituteNames: null,
            },
          ],
        },
        {
          id: 103,
          name: 'Mức ớt phụ',
          sortOrder: 2,
          isRequired: false,
          maxSelect: 1,
          isAutoSelect: false,
          allowSubstitution: false,
          allowQuantity: false,
          modifiers: [
            {
              id: 1005,
              name: 'Ít ớt',
              sortOrder: 0,
              extraPrice: 0,
              isDefaultChecked: true,
              isAvailable: true,
              defaultSubstituteName: null,
              allowedSubstituteNames: null,
            },
          ],
        },
      ],
    },
    {
      id: 2,
      categoryId: 3,
      categoryName: 'Trà Sữa',
      name: 'Trà Sữa Ô Long (Tạm hết)',
      subtitle: 'Size M/L',
      price: 35000,
      station: 'PHA_CHE',
      isAvailable: false,
      sortOrder: 2,
      imageUrl: null,
      comboItems: [],
      modifierGroups: [],
    },
    {
      id: 3,
      categoryId: 1,
      categoryName: 'Mì Cay 7 Cấp Độ',
      name: 'Mì Hết Cấp Cay Bắt Buộc',
      subtitle: null,
      price: 59000,
      station: 'BEP_NAU',
      isAvailable: true,
      sortOrder: 3,
      imageUrl: null,
      comboItems: [],
      modifierGroups: [
        {
          id: 301,
          name: 'Cấp độ bắt buộc',
          sortOrder: 0,
          isRequired: true,
          maxSelect: 1,
          isAutoSelect: false,
          allowSubstitution: false,
          allowQuantity: false,
          modifiers: [
            {
              id: 3001,
              name: 'Cấp 1',
              sortOrder: 0,
              extraPrice: 0,
              isDefaultChecked: true,
              isAvailable: false,
              defaultSubstituteName: null,
              allowedSubstituteNames: null,
            },
          ],
        },
      ],
    },
  ];
}

async function installStatefulMenuRoutes(page: Page) {
  const catalog = buildStatefulMenuCatalog();
  const savedPayloads: Array<{ method: string; body: Record<string, unknown> }> = [];

  await setupMockApi(page);

  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const pathname = url.pathname;
    const method = route.request().method();

    if (pathname.includes('/menu/categories') || pathname.includes('/mdm/lookup')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          {
            id: 1,
            category: 'MENU_CATEGORY',
            name: 'Mì Cay 7 Cấp Độ',
            normalizedName: 'mi cay 7 cap do',
            isActive: true,
            metadata: { defaultStation: 'BEP_NAU', displayOrder: 1 },
          },
          {
            id: 3,
            category: 'MENU_CATEGORY',
            name: 'Trà Sữa',
            normalizedName: 'tra sua',
            isActive: true,
            metadata: { defaultStation: 'PHA_CHE', displayOrder: 2 },
          },
        ]),
      });
    }

    if (pathname.endsWith('/public/menu')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          orderMode: 'DINE_IN',
          table: { tableId: 1, tableName: 'Bàn 01', status: 'AVAILABLE', activeOrderId: null },
          categories: [
            { id: 1, code: 'MI_CAY', name: 'Mì Cay 7 Cấp Độ', sortOrder: 1 },
            { id: 3, code: 'TRA_SUA', name: 'Trà Sữa', sortOrder: 2 },
          ],
          activeOrder: null,
          products: catalog,
          updatedAt: '2026-12-06T06:00:00.000Z',
        }),
      });
    }

    if (pathname.endsWith('/menu/products') && method === 'POST') {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      savedPayloads.push({ method: 'POST', body });
      const created: Product = {
        ...(body as unknown as Product),
        id: 100 + catalog.length,
        categoryName: body.categoryId === 3 ? 'Trà Sữa' : 'Mì Cay 7 Cấp Độ',
        sortOrder: Number(body.sortOrder ?? 10),
        comboItems: [],
        modifierGroups: ((body.modifierGroups as Product['modifierGroups']) ?? []).map((g, gIdx) => ({
          ...g,
          id: 500 + gIdx,
          sortOrder: gIdx,
          modifiers: g.modifiers.map((m, mIdx) => ({
            ...m,
            id: 5000 + gIdx * 100 + mIdx,
            sortOrder: mIdx,
          })),
        })),
      };
      catalog.push(created);
      return route.fulfill({ status: 201, json: created });
    }

    const putMatch = pathname.match(/\/menu\/products\/(\d+)$/);
    if (putMatch && method === 'PUT') {
      const id = Number(putMatch[1]);
      const body = route.request().postDataJSON() as Record<string, unknown>;
      savedPayloads.push({ method: 'PUT', body });
      const idx = catalog.findIndex((p) => p.id === id);
      if (idx >= 0) {
        const nextGroups = Array.isArray(body.modifierGroups)
          ? (body.modifierGroups as Product['modifierGroups']).map((g, gIdx) => ({
              ...g,
              id: g.id ?? 500 + gIdx,
              sortOrder: gIdx,
              modifiers: g.modifiers.map((m, mIdx) => ({
                ...m,
                id: m.id ?? 5000 + gIdx * 100 + mIdx,
                sortOrder: mIdx,
              })),
            }))
          : catalog[idx]!.modifierGroups;
        catalog[idx] = {
          ...catalog[idx]!,
          ...(body as Partial<Product>),
          modifierGroups: nextGroups,
        };
      }
      return route.fulfill({ status: 200, json: catalog[idx] ?? {} });
    }

    if (pathname.includes('/menu/products') || pathname.includes('/pos/menu')) {
      return route.fulfill({ status: 200, json: catalog });
    }

    return route.fallback();
  });

  return { catalog, savedPayloads };
}

test.describe('Menu Mục 2 UX Overhaul & Out-of-Stock Disabled Display (E2E)', () => {
  test('validates 4-mode config, auto-collapse, reorder with ID preservation, copy, preview, and unsaved guard in /menu', async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, '/menu Admin runs on desktop viewport');
    await page.setViewportSize({ width: 1366, height: 768 });

    const { savedPayloads } = await installStatefulMenuRoutes(page);
    await page.goto('/menu', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('menu-management-page')).toBeVisible();

    // Product 2 is out of stock -> badge says "Tạm hết" instead of "Đang ẩn"
    await expect(page.getByText('Tạm hết').first()).toBeVisible();

    // 1. Edit product 1 with 3 groups -> auto-collapsed initially (>= 3)
    await page.getByTestId('edit-product-btn-1').click();
    const drawer = page.getByTestId('product-form-drawer');
    await expect(drawer).toBeVisible();
    await expect(page.getByTestId('modifier-group-collapse-btn-0')).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByTestId('modifier-group-collapse-btn-2')).toHaveAttribute('aria-expanded', 'false');

    // Open group 2, set duplicate diacritic-insensitive name ("Cap do cay"), collapse all, click Save -> auto-expands group 2 with error
    await page.getByTestId('modifier-group-collapse-btn-2').click();
    await page.getByTestId('modifier-group-card-2').locator('input').first().fill('Cap do cay');
    await page.getByTestId('toggle-all-groups-collapse-btn').click();
    await expect(page.getByTestId('modifier-group-collapse-btn-2')).toHaveAttribute('aria-expanded', 'false');

    await page.getByTestId('save-product-submit-btn').click();
    expect(savedPayloads.length).toBe(0);
    await expect(page.getByTestId('modifier-group-name-error-0')).toBeVisible();

    // Expand group 2, fix name, open group 1 and switch MULTI -> INCLUDED_DEFAULT -> MULTI (non-destructive!)
    await page.getByTestId('modifier-group-collapse-btn-2').click();
    await page.getByTestId('modifier-group-card-2').locator('input').first().fill('Mức ớt phụ');
    await page.getByTestId('modifier-group-collapse-btn-1').click();
    await page.getByTestId('modifier-group-mode-1-INCLUDED_DEFAULT').click();
    await expect(page.getByTestId('modifier-group-allow-quantity-1')).toHaveCount(0);
    await page.getByTestId('modifier-group-mode-1-MULTI').click();
    await expect(page.getByTestId('modifier-group-allow-quantity-1')).toBeChecked();
    await expect(page.getByTestId('modifier-group-max-select-1')).toHaveValue('4');

    // Move group 0 down so group 1 becomes index 0 -> IDs stay preserved!
    await page.getByTestId('modifier-group-move-down-0').click();

    // Open interactive POS/QR preview dialog before saving
    await page.getByTestId('preview-modifier-groups-btn').click();
    await expect(page.getByTestId('product-modifier-preview-dialog')).toBeVisible();
    await expect(page.getByTestId('preview-total-price')).toBeVisible();
    await page.getByRole('button', { name: 'Đóng xem thử' }).click();

    await page.getByTestId('save-product-submit-btn').click();
    await expect.poll(() => savedPayloads.length).toBe(1);
    const putBody = savedPayloads[0]!;
    expect(putBody.method).toBe('PUT');
    const savedGroups = putBody.body.modifierGroups as Array<Record<string, unknown>>;
    expect(savedGroups[0]).toMatchObject({ id: 102, name: 'Đồ ăn thêm', allowQuantity: true, maxSelect: 4 });
    expect(savedGroups[1]).toMatchObject({ id: 101, name: 'Cấp độ cay' });

    // 2. Open Create Drawer: verify drink category preset order, no-dup preset click, Copy from Product, and Unsaved Guard
    await page.getByTestId('create-product-btn').click();
    await expect(drawer).toBeVisible();

    // Select Trà Sữa category -> switches station to PHA_CHE, orders SIZE first, auto-attaches Size
    await drawer.locator('select').first().selectOption('3');
    await expect(page.getByTestId('preset-btn-SIZE')).toHaveAttribute('data-added', 'true');
    await expect(page.locator('[data-testid^="preset-btn-"]').first()).toHaveAttribute(
      'data-testid',
      'preset-btn-SIZE',
    );

    // Clicking SIZE again does not add duplicate card 1
    await page.getByTestId('preset-btn-SIZE').click();
    await expect(page.getByTestId('modifier-group-card-1')).toHaveCount(0);

    // Copy groups from product 1 (append)
    await page.getByTestId('copy-modifier-groups-btn').click();
    await expect(page.getByTestId('copy-modifier-groups-dialog')).toBeVisible();
    await page.getByTestId('copy-source-product-1').click();
    await page.getByTestId('copy-modifier-confirm-btn').click();
    await expect(page.getByTestId('modifier-group-card-1')).toBeVisible();

    // Trying to close dirty drawer pops Unsaved Confirmation Dialog
    await drawer.getByRole('button', { name: 'Huỷ bỏ' }).click();
    await expect(page.getByTestId('product-drawer-unsaved-dialog')).toBeVisible();
    await page.getByTestId('unsaved-continue-editing-btn').click();
    await expect(drawer).toBeVisible();
    await drawer.getByRole('button', { name: 'Huỷ bỏ' }).click();
    await page.getByTestId('unsaved-discard-close-btn').click();
    await expect(drawer).toBeHidden();
  });

  test('renders out-of-stock & exhausted mandatory products as visible disabled cards across QR (3 modes), POS Desktop, and Touch POS', async ({
    page,
    isMobile,
  }) => {
    await installStatefulMenuRoutes(page);

    // 1. Check QR across all 3 category layout modes
    if (!isMobile) {
      await page.setViewportSize({ width: 390, height: 844 });
    }
    await page.goto(`/q/${MOCK_QR_TOKEN}`, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('[data-qr-order-root="true"]')).toBeVisible();

    for (const layoutMode of ['expanded', 'horizontal', 'sidebar'] as const) {
      const modeBtn = page.getByTestId(`qr-menu-layout-option-${layoutMode}`);
      await modeBtn.click();
      await expect(modeBtn).toHaveAttribute('aria-pressed', 'true');

      const outCard = page.getByTestId('qr-product-card-2');
      const exhaustedCard = page.getByTestId('qr-product-card-3');
      await expect(outCard).toBeVisible();
      await expect(outCard).toHaveAttribute('data-orderable', 'false');
      await expect(page.getByTestId('qr-product-out-of-stock-2')).toHaveText('Tạm hết');
      await expect(exhaustedCard).toBeVisible();
      await expect(exhaustedCard).toHaveAttribute('data-orderable', 'false');
      await expect(page.getByTestId('qr-product-out-of-stock-3')).toHaveText('Tạm hết');

      // Clicking disabled cards does not open sheet
      await outCard.click({ force: true });
      await expect(page.getByTestId('modifier-selector-sheet')).toHaveCount(0);
    }

    // Optional SINGLE deselection on product 1's "Mức ớt phụ"
    await page.getByTestId('qr-product-card-1').click();
    await expect(page.getByTestId('modifier-selector-sheet')).toBeVisible();
    const optionalSpice = page.getByTestId('modifier-option-1005');
    await expect(optionalSpice).toHaveAttribute('aria-checked', 'true');
    await optionalSpice.click();
    await expect(optionalSpice).toHaveAttribute('aria-checked', 'false');
    await page.keyboard.press('Escape');

    if (isMobile) return;

    // 2. POS Desktop check (select AVAILABLE table-card-3 and open Thực đơn tab)
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.goto('/pos', { waitUntil: 'domcontentloaded' });
    await page.getByTestId('table-card-3').click();
    await page.getByRole('tab', { name: 'Thực đơn' }).click();
    await expect(page.getByTestId('pos-menu-product-2')).toHaveAttribute('data-orderable', 'false');
    await expect(page.getByTestId('pos-product-out-of-stock-2')).toHaveText('Tạm hết');
    await expect(page.getByTestId('pos-quick-add-product-2')).toHaveCount(0);
    await expect(page.getByTestId('pos-menu-product-3')).toHaveAttribute('data-orderable', 'false');

    // 3. Touch POS check (select AVAILABLE touch-table-card-3 -> TouchMenuBoard visible)
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/pos/touch', { waitUntil: 'domcontentloaded' });
    await page.getByTestId('touch-table-card-3').click();
    await expect(page.getByTestId('touch-product-2')).toBeDisabled();
    await expect(page.getByTestId('touch-product-out-of-stock-2')).toHaveText('Tạm hết');
    await expect(page.getByTestId('touch-product-3')).toBeDisabled();
    await expect(page.getByTestId('touch-product-out-of-stock-3')).toHaveText('Tạm hết');
  });

  test('edits Ưu tiên đổi tự động thành between target <-> "" (-- Không đổi tự động --), survives reopen/reload, and drives Preview/POS/QR substitution vs REMOVED_DEFAULT', async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, '/menu Admin substitution test runs on desktop');

    const { catalog, savedPayloads } = await installStatefulMenuRoutes(page);
    catalog.push({
      id: 4,
      categoryId: 1,
      categoryName: 'Mì Cay 7 Cấp Độ',
      name: 'Mì Hải Sản Tuỳ Chọn Đổi',
      subtitle: 'Ngao, tôm, mực',
      price: 69000,
      station: 'BEP_NAU',
      isAvailable: true,
      sortOrder: 4,
      imageUrl: null,
      comboItems: [],
      modifierGroups: [
        {
          id: 40,
          name: 'Đồ ăn món chính',
          sortOrder: 0,
          isRequired: false,
          maxSelect: 3,
          isAutoSelect: true,
          allowSubstitution: true,
          allowQuantity: false,
          modifiers: [
            {
              id: 4001,
              name: 'Ngao',
              sortOrder: 0,
              extraPrice: 0,
              isDefaultChecked: true,
              isAvailable: true,
              defaultSubstituteName: null,
              allowedSubstituteNames: [],
            },
            {
              id: 4002,
              name: 'Tôm',
              sortOrder: 1,
              extraPrice: 0,
              isDefaultChecked: true,
              isAvailable: true,
              defaultSubstituteName: 'Mực',
              allowedSubstituteNames: ['Ngao', 'Mực'],
            },
            {
              id: 4003,
              name: 'Mực',
              sortOrder: 2,
              extraPrice: 0,
              isDefaultChecked: true,
              isAvailable: true,
              defaultSubstituteName: 'Tôm',
              allowedSubstituteNames: ['Ngao', 'Tôm'],
            },
          ],
        },
      ],
    });

    await page.setViewportSize({ width: 1366, height: 768 });
    await page.goto('/menu', { waitUntil: 'domcontentloaded' });
    await page.getByTestId('edit-product-btn-4').click();
    const drawer = page.getByTestId('product-form-drawer');
    await expect(drawer).toBeVisible();

    // 1. Change Tôm default from "Mực" -> "" (-- Không đổi tự động (Chỉ trừ bỏ) --)
    const tomDefaultSelect = page.getByTestId('modifier-default-sub-select-0-1');
    await expect(tomDefaultSelect).toHaveValue('Mực');
    await tomDefaultSelect.selectOption('');
    await expect(tomDefaultSelect).toHaveValue('');

    // Unchecking & rechecking a sibling checkbox MUST NOT reset "" back to "Ngao"
    await page.getByTestId('modifier-sub-checkbox-0-1-0').click();
    await expect(tomDefaultSelect).toHaveValue('');
    await page.getByTestId('modifier-sub-checkbox-0-1-0').click();
    await expect(tomDefaultSelect).toHaveValue('');

    // 2. Non-happy: transiently clearing Mực to "" before retyping preserves Tôm at "" & sibling links
    const mukNameInput = page.getByTestId('modifier-row-0-2').locator('input').first();
    await mukNameInput.fill('');
    await mukNameInput.fill('Mực Tươi');
    await expect(tomDefaultSelect).toHaveValue('');
    await mukNameInput.fill('Mực');

    // 3. Preview dialog shows "Không Tôm (Chỉ trừ bỏ, không đổi món)", allows manual swap & revert
    await page.getByTestId('preview-modifier-groups-btn').click();
    const preview = page.getByTestId('product-modifier-preview-dialog');
    await preview.getByRole('button', { name: /Tôm/ }).click();
    await expect(preview).toContainText('Không Tôm (Chỉ trừ bỏ, không đổi món)');
    await preview.getByRole('button', { name: 'Đổi sang Mực' }).click();
    await expect(preview).toContainText('Bỏ Tôm → Đổi sang Mực');
    await preview.getByRole('button', { name: 'Chỉ bỏ, không đổi' }).click();
    await expect(preview).toContainText('Không Tôm (Chỉ trừ bỏ, không đổi món)');
    await preview.getByRole('button', { name: 'Đóng xem thử' }).click();

    // 4. Save -> PUT must contain defaultSubstituteName: null -> reopen drawer & reload STILL preserves ""
    await page.getByTestId('save-product-submit-btn').click();
    await expect(drawer).toBeHidden();
    const put1 = savedPayloads.find((p) => p.method === 'PUT');
    expect(put1).toBeTruthy();
    const put1Groups = put1!.body.modifierGroups as Array<{ modifiers: Array<{ name: string; defaultSubstituteName: string | null }> }>;
    expect(put1Groups[0]?.modifiers.find((m) => m.name === 'Tôm')?.defaultSubstituteName).toBeNull();

    await page.getByTestId('edit-product-btn-4').click();
    await expect(page.getByTestId('modifier-default-sub-select-0-1')).toHaveValue('');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByTestId('edit-product-btn-4').click();
    await expect(page.getByTestId('modifier-default-sub-select-0-1')).toHaveValue('');
    await drawer.getByRole('button', { name: 'Huỷ bỏ' }).click();

    // 5. POS Desktop runtime check: unchecking Tôm defaults to "Không Tôm" with manual swap & revert
    await page.goto('/pos', { waitUntil: 'domcontentloaded' });
    await page.getByTestId('table-card-3').click();
    await page.getByRole('tab', { name: 'Thực đơn' }).click();
    await page.getByTestId('pos-menu-product-4').click();
    await page.getByTestId('pos-mod-option-4002').click();
    await expect(page.getByTestId('pos-mod-removed-4002')).toHaveText('Không Tôm');
    await expect(page.getByTestId('pos-mod-substitute-4002')).toHaveCount(0);
    await page.getByTestId('pos-mod-manual-swap-4002').getByRole('button', { name: 'Đổi sang Mực' }).click();
    await expect(page.getByTestId('pos-mod-substitute-4002')).toContainText('Thay thế bằng Mực');
    await page.getByRole('button', { name: 'Chỉ bỏ, không đổi' }).click();
    await expect(page.getByTestId('pos-mod-removed-4002')).toHaveText('Không Tôm');
    await page.getByTestId('pos-confirm-modifier-btn').click();
    await expect(page.getByTestId('draft-item-0')).toContainText('Không Tôm');

    // 6. QR Mobile runtime check: unchecking Tôm defaults to "Không Tôm", allows swap to Ngao & revert
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/q/${MOCK_QR_TOKEN}`, { waitUntil: 'domcontentloaded' });
    await page.getByTestId('qr-product-card-4').click();
    await expect(page.getByTestId('modifier-selector-sheet')).toBeVisible();
    await page.getByTestId('modifier-option-4002').click();
    await expect(page.getByText('Không Tôm')).toBeVisible();
    await page.getByRole('button', { name: 'Đổi sang Ngao' }).click();
    await expect(page.getByText('Thay thế bằng Ngao')).toBeVisible();
    await page.getByRole('button', { name: 'Chỉ bỏ, không đổi' }).click();
    await expect(page.getByText('Không Tôm')).toBeVisible();

    // 7. Return to /menu and edit "" -> "Ngao", save, verify reopen & POS auto-sub to "Thay thế bằng Ngao"
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.goto('/menu', { waitUntil: 'domcontentloaded' });
    await page.getByTestId('edit-product-btn-4').click();
    await page.getByTestId('modifier-default-sub-select-0-1').selectOption('Ngao');
    await page.getByTestId('save-product-submit-btn').click();
    await expect(drawer).toBeHidden();
    await page.getByTestId('edit-product-btn-4').click();
    await expect(page.getByTestId('modifier-default-sub-select-0-1')).toHaveValue('Ngao');

    await page.goto('/pos', { waitUntil: 'domcontentloaded' });
    await page.getByTestId('table-card-3').click();
    await page.getByRole('tab', { name: 'Thực đơn' }).click();
    await page.getByTestId('pos-menu-product-4').click();
    await page.getByTestId('pos-mod-option-4002').click();
    await expect(page.getByTestId('pos-mod-substitute-4002')).toContainText('Thay thế bằng Ngao');
  });
});
