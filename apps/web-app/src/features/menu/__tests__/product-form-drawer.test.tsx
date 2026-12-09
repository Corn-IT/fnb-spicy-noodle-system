import type { Product } from '@fnb/shared';
import { ModifierGroupMode } from '@fnb/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ProductFormDrawer } from '../components/product-form-drawer';
import {
  applyModifierPatch,
  applySetAllAllowedSubstitutes,
  applyToggleAllowedSubstitute,
  hydrateEditableModifierGroups,
  applyRemoveModifier,
  switchGroupMode,
} from '../utils/product-modifier-presets';

const mockCreateMutateAsync = vi.fn();
const mockUpdateMutateAsync = vi.fn();

vi.mock('../api/menu-admin.api', () => ({
  useCreateProductMutation: () => ({
    mutateAsync: mockCreateMutateAsync,
    isPending: false,
  }),
  useUpdateProductMutation: () => ({
    mutateAsync: mockUpdateMutateAsync,
    isPending: false,
  }),
}));

const legacySeafoodProduct: Product = {
  id: 77,
  categoryId: 10,
  categoryName: 'Mì Cay',
  station: 'BEP_NAU',
  name: 'Mì Cay Hải Sản Legacy',
  subtitle: null,
  price: 69000,
  isAvailable: true,
  sortOrder: 1,
  imageUrl: null,
  comboItems: [],
  modifierGroups: [
    {
      id: 30,
      name: 'Đồ ăn món chính',
      isRequired: false,
      maxSelect: 3,
      isAutoSelect: true,
      allowSubstitution: true,
      modifiers: [
        {
          id: 301,
          name: 'Ngao',
          extraPrice: 0,
          isDefaultChecked: true,
          isAvailable: true,
          defaultSubstituteName: 'Mực',
          allowedSubstituteNames: null,
        },
        {
          id: 302,
          name: 'Tôm',
          extraPrice: 0,
          isDefaultChecked: true,
          isAvailable: true,
          defaultSubstituteName: 'Mực',
          allowedSubstituteNames: null,
        },
        {
          id: 303,
          name: 'Mực',
          extraPrice: 0,
          isDefaultChecked: true,
          isAvailable: true,
          defaultSubstituteName: 'Tôm',
          allowedSubstituteNames: null,
        },
      ],
    },
  ],
};

function renderDrawer(editingProduct: Product | null = legacySeafoodProduct) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <ProductFormDrawer
        open
        onOpenChange={vi.fn()}
        editingProduct={editingProduct}
        allProducts={editingProduct ? [editingProduct] : []}
        categories={[
          {
            id: 10,
            category: 'MENU_CATEGORY',
            name: 'Mì Cay',
            normalizedName: 'mi cay',
            isActive: true,
            metadata: { defaultStation: 'BEP_NAU' },
            createdAt: '2026-11-27T00:00:00.000Z',
          },
        ]}
        onOpenCategoryManager={vi.fn()}
      />
    </QueryClientProvider>,
  );
}

describe('ProductFormDrawer — Đổi món substitution matrix', () => {
  beforeEach(() => {
    mockCreateMutateAsync.mockReset().mockResolvedValue({});
    mockUpdateMutateAsync.mockReset().mockResolvedValue({});
  });

  afterEach(() => {
    cleanup();
  });

  it('pre-populates legacy null rows with sibling checkboxes, unchecks Ngao swaps -> Chỉ bỏ không đổi, and saves matrix', async () => {
    renderDrawer(legacySeafoodProduct);

    // Legacy null for Ngao (index 0) pre-checks sibling Tôm (idx 1) and Mực (idx 2)
    const ngaoToTom = screen.getByTestId('modifier-sub-checkbox-0-0-1') as HTMLInputElement;
    const ngaoToMuc = screen.getByTestId('modifier-sub-checkbox-0-0-2') as HTMLInputElement;
    const ngaoDefaultSelect = screen.getByTestId('modifier-default-sub-select-0-0') as HTMLSelectElement;

    expect(ngaoToTom.checked).toBe(true);
    expect(ngaoToMuc.checked).toBe(true);
    expect(ngaoDefaultSelect.value).toBe('Mực');
    expect(ngaoDefaultSelect.disabled).toBe(false);

    // Owner unchecks both Tôm & Mực for Ngao -> default select becomes disabled "Chỉ bỏ, không đổi"
    fireEvent.click(ngaoToTom);
    fireEvent.click(ngaoToMuc);

    expect(ngaoDefaultSelect.disabled).toBe(true);
    expect(ngaoDefaultSelect.value).toBe('');
    expect(screen.getByText('Chỉ bỏ, không đổi')).toBeInTheDocument();

    // Uncheck Ngao for Tôm (idx 1 -> sibling idx 0), keeping only Mực
    const tomToNgao = screen.getByTestId('modifier-sub-checkbox-0-1-0') as HTMLInputElement;
    fireEvent.click(tomToNgao);

    fireEvent.click(screen.getByTestId('save-product-submit-btn'));

    await waitFor(() => expect(mockUpdateMutateAsync).toHaveBeenCalledTimes(1));
    expect(mockUpdateMutateAsync).toHaveBeenCalledWith({
      id: 77,
      body: expect.objectContaining({
        modifierGroups: [
          expect.objectContaining({
            allowSubstitution: true,
            modifiers: [
              expect.objectContaining({
                name: 'Ngao',
                allowedSubstituteNames: [],
                defaultSubstituteName: null,
              }),
              expect.objectContaining({
                name: 'Tôm',
                allowedSubstituteNames: ['Mực'],
                defaultSubstituteName: 'Mực',
              }),
              expect.objectContaining({
                name: 'Mực',
                allowedSubstituteNames: ['Ngao', 'Tôm'],
                defaultSubstituteName: 'Tôm',
              }),
            ],
          }),
        ],
      }),
    });
  });

  it('auto-synchronizes sibling allowedSubstituteNames and defaultSubstituteName when renaming or deleting a modifier', async () => {
    renderDrawer(legacySeafoodProduct);

    const mucNameInput = screen
      .getAllByDisplayValue('Mực')
      .find((el) => el.tagName === 'INPUT')!;
    fireEvent.change(mucNameInput, { target: { value: 'Mực Ống' } });

    const tomDefaultSelect = screen.getByTestId('modifier-default-sub-select-0-1') as HTMLSelectElement;
    expect(tomDefaultSelect.value).toBe('Mực Ống');

    // Delete Mực Ống row (index 2) and confirm Tôm (index 1) stays valid
    fireEvent.click(screen.getByTestId('modifier-remove-btn-0-2'));

    // Tôm (index 1) should now only allow Ngao and auto-pick Ngao as default
    expect(screen.queryByText('Mực Ống')).not.toBeInTheDocument();
    expect((screen.getByTestId('modifier-default-sub-select-0-1') as HTMLSelectElement).value).toBe(
      'Ngao',
    );
  });

  it('creates a new product, switches stations, manages modifier groups/availability, and validates empty names', async () => {
    renderDrawer(null);

    // Submitting without name stays blocked
    fireEvent.click(screen.getByTestId('save-product-submit-btn'));
    expect(mockCreateMutateAsync).not.toHaveBeenCalled();

    // Fill basic fields + switch station to COMBO and back to BEP_NAU
    fireEvent.click(screen.getByTestId('product-station-COMBO'));
    fireEvent.click(screen.getByTestId('product-station-BEP_NAU'));
    fireEvent.change(screen.getByTestId('product-name-input'), {
      target: { value: 'Mì Cay Bạch Tuộc' },
    });
    fireEvent.change(screen.getByTestId('product-subtitle-input'), {
      target: { value: 'Đặc biệt cay 7 cấp' },
    });
    fireEvent.change(screen.getByTestId('product-price-input'), {
      target: { value: '68000' },
    });
    fireEvent.change(screen.getByTestId('product-sort-input'), {
      target: { value: '4' },
    });

    // Add blank modifier group, fill its group + modifier names, toggle availability, and save
    fireEvent.click(screen.getByTestId('add-blank-modifier-group-btn'));
    expect(screen.getByTestId('modifier-group-card-0')).toBeInTheDocument();
    // Blank group blocks submit cleanly before filling names
    fireEvent.click(screen.getByTestId('save-product-submit-btn'));
    expect(mockCreateMutateAsync).not.toHaveBeenCalled();

    fireEvent.change(
      screen.getByPlaceholderText('VD: Cấp độ cay, Đồ ăn mặc định (0đ), Đồ ăn thêm...'),
      { target: { value: 'Độ cay' } },
    );
    fireEvent.change(
      screen.getByPlaceholderText('Tên món (VD: Tôm, Xúc xích, Cấp 1)...'),
      { target: { value: 'Cấp 3' } },
    );
    const toggleAvail = screen.queryByTestId('modifier-unavailable-toggle-0-0');
    if (toggleAvail) {
      fireEvent.click(toggleAvail);
    }

    fireEvent.click(screen.getByTestId('save-product-submit-btn'));
    await waitFor(() => expect(mockCreateMutateAsync).toHaveBeenCalledTimes(1));
    expect(mockCreateMutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Mì Cay Bạch Tuộc',
        price: 68000,
        station: 'BEP_NAU',
      }),
    );
  });

  it('builds a COMBO product with components and inserts quick modifier presets', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const physicalA: Product = { ...legacySeafoodProduct, id: 101, name: 'Mì Cay Bò', station: 'BEP_NAU', modifierGroups: [] };
    const physicalB: Product = { ...legacySeafoodProduct, id: 102, name: 'Trà Đào', station: 'PHA_CHE', modifierGroups: [] };

    render(
      <QueryClientProvider client={client}>
        <ProductFormDrawer
          open
          onOpenChange={vi.fn()}
          editingProduct={null}
          allProducts={[physicalA, physicalB]}
          categories={[
            {
              id: 10,
              category: 'MENU_CATEGORY',
              name: 'Mì Cay',
              normalizedName: 'mi cay',
              isActive: true,
              metadata: { defaultStation: 'BEP_NAU' },
              createdAt: '2026-11-27T00:00:00.000Z',
            },
          ]}
          onOpenCategoryManager={vi.fn()}
        />
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByTestId('product-station-COMBO'));
    fireEvent.change(screen.getByTestId('product-name-input'), { target: { value: 'Combo Đôi Cay' } });
    fireEvent.change(screen.getByTestId('product-price-input'), { target: { value: '129000' } });

    // Add combo item row and configure quantity
    fireEvent.click(screen.getByRole('button', { name: /Thêm thành phần/i }));
    const comboSelect = document.querySelectorAll('select')[1] as HTMLSelectElement;
    fireEvent.change(comboSelect, { target: { value: '102' } });

    // Exercise all 5 quick-insert presets & add/remove modifier row
    fireEvent.click(screen.getByTestId('preset-btn-SIZE'));
    fireEvent.click(screen.getByTestId('preset-btn-SPICE'));
    fireEvent.click(screen.getByTestId('preset-btn-INCLUDED_DEFAULT'));
    fireEvent.click(screen.getByTestId('preset-btn-SUBSTITUTION'));
    fireEvent.click(screen.getByTestId('preset-btn-EXTRA_TOPPING'));

    expect(screen.getByTestId('modifier-group-card-4')).toBeInTheDocument();
    // Add one extra modifier line inside group 0, fill its name, then remove group 4
    fireEvent.click(screen.getAllByRole('button', { name: /Thêm dòng tuỳ chọn/i })[0]!);
    const blankNameInput = screen
      .getAllByPlaceholderText('Tên món (VD: Tôm, Xúc xích, Cấp 1)...')
      .find((input) => (input as HTMLInputElement).value === '');
    expect(blankNameInput).toBeTruthy();
    fireEvent.change(blankNameInput!, { target: { value: 'XL' } });
    const removeGroupBtns = screen.getAllByTitle('Xoá nhóm tuỳ chọn này');
    fireEvent.click(removeGroupBtns[4]!);

    fireEvent.click(screen.getByTestId('save-product-submit-btn'));
    await waitFor(() => expect(mockCreateMutateAsync).toHaveBeenCalledTimes(1));
    expect(mockCreateMutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Combo Đôi Cay',
        station: 'COMBO',
        comboItems: [{ productId: 102, quantity: 1 }],
      }),
    );
  });

  it('enables allowQuantity via Đồ ăn thêm preset, enforces 4-mode switching & non-destructive restore, and submits allowQuantity', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <ProductFormDrawer
          open
          onOpenChange={vi.fn()}
          editingProduct={null}
          allProducts={[]}
          categories={[
            {
              id: 10,
              category: 'MENU_CATEGORY',
              name: 'Mì Cay',
              normalizedName: 'mi cay',
              isActive: true,
              metadata: { defaultStation: 'BEP_NAU' },
              createdAt: '2026-12-05T00:00:00.000Z',
            },
          ]}
          onOpenCategoryManager={vi.fn()}
        />
      </QueryClientProvider>,
    );

    fireEvent.change(screen.getByTestId('product-name-input'), { target: { value: 'Mì Topping Qty' } });
    fireEvent.change(screen.getByTestId('product-price-input'), { target: { value: '45000' } });

    // Preset "Đồ ăn thêm" sets MULTI mode with allowQuantity=true and maxSelect=10
    fireEvent.click(screen.getByTestId('preset-btn-EXTRA_TOPPING'));
    const allowQtyCheckbox = screen.getByTestId('modifier-group-allow-quantity-0') as HTMLInputElement;
    expect(allowQtyCheckbox.checked).toBe(true);
    expect(screen.getByTestId('modifier-group-max-select-0')).toHaveValue('10');

    // Switching to SUBSTITUTION hides allowQuantity/maxSelect and enforces 0đ; switching back to MULTI restores cached config
    fireEvent.click(screen.getByTestId('modifier-group-mode-0-SUBSTITUTION'));
    expect(screen.queryByTestId('modifier-group-allow-quantity-0')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('modifier-group-mode-0-MULTI'));
    const restoredQtyCheckbox = screen.getByTestId('modifier-group-allow-quantity-0') as HTMLInputElement;
    expect(restoredQtyCheckbox.checked).toBe(true);
    expect(screen.getByTestId('modifier-group-max-select-0')).toHaveValue('10');

    fireEvent.click(screen.getByTestId('save-product-submit-btn'));
    await waitFor(() => expect(mockCreateMutateAsync).toHaveBeenCalledTimes(1));
    expect(mockCreateMutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Mì Topping Qty',
        modifierGroups: expect.arrayContaining([
          expect.objectContaining({
            name: 'Đồ ăn thêm',
            allowQuantity: true,
            maxSelect: 10,
          }),
        ]),
      }),
    );
  });

  it('validates duplicate group/option names, auto-expands collapsed groups (>= 3) on error, and preserves IDs + order on update', async () => {
    const productWithThreeGroups: Product = {
      ...legacySeafoodProduct,
      id: 88,
      name: 'Mì Ba Nhóm',
      modifierGroups: [
        {
          id: 30,
          name: 'Cấp độ cay',
          sortOrder: 0,
          isRequired: true,
          maxSelect: 1,
          isAutoSelect: false,
          allowSubstitution: false,
          modifiers: [
            { id: 301, name: 'Cấp 1', sortOrder: 0, extraPrice: 0, isDefaultChecked: true, isAvailable: true },
          ],
        },
        {
          id: 31,
          name: 'Đồ ăn thêm',
          sortOrder: 1,
          isRequired: false,
          maxSelect: 5,
          isAutoSelect: false,
          allowSubstitution: false,
          allowQuantity: true,
          modifiers: [
            { id: 311, name: 'Bò Mỹ', sortOrder: 0, extraPrice: 20000, isDefaultChecked: false, isAvailable: true },
          ],
        },
        {
          id: 32,
          name: 'Gia vị',
          sortOrder: 2,
          isRequired: false,
          maxSelect: 1,
          isAutoSelect: true,
          allowSubstitution: false,
          modifiers: [
            { id: 321, name: 'Kim chi', sortOrder: 0, extraPrice: 0, isDefaultChecked: true, isAvailable: true },
          ],
        },
      ],
    };

    renderDrawer(productWithThreeGroups);

    // >= 3 groups on edit -> auto-collapsed initially
    expect(screen.getByTestId('modifier-group-collapse-btn-0')).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByTestId('modifier-group-collapse-btn-2')).toHaveAttribute('aria-expanded', 'false');

    // Expand group 2 and give it the same accent-insensitive name as group 0
    fireEvent.click(screen.getByTestId('modifier-group-collapse-btn-2'));
    fireEvent.change(screen.getByDisplayValue('Gia vị'), { target: { value: 'Cap Do Cay' } });

    // Collapse all, then click Save -> should reject and keep inline error visible
    fireEvent.click(screen.getByTestId('toggle-all-groups-collapse-btn'));
    fireEvent.click(screen.getByTestId('save-product-submit-btn'));
    expect(mockUpdateMutateAsync).not.toHaveBeenCalled();
    expect(screen.getByTestId('modifier-group-name-error-0')).toBeInTheDocument();

    // Fix group 2 name, duplicate group 0 and move group 0 down, verify IDs preserved on original groups
    fireEvent.click(screen.getByTestId('modifier-group-collapse-btn-2'));
    fireEvent.change(screen.getByDisplayValue('Cap Do Cay'), { target: { value: 'Gia vị kèm' } });
    fireEvent.click(screen.getByTestId('modifier-group-move-down-0'));

    fireEvent.click(screen.getByTestId('save-product-submit-btn'));
    await waitFor(() => expect(mockUpdateMutateAsync).toHaveBeenCalledTimes(1));
    expect(mockUpdateMutateAsync).toHaveBeenCalledWith({
      id: 88,
      body: expect.objectContaining({
        modifierGroups: [
          expect.objectContaining({
            id: 31,
            name: 'Đồ ăn thêm',
            modifiers: [expect.objectContaining({ id: 311, name: 'Bò Mỹ', extraPrice: 20000 })],
          }),
          expect.objectContaining({
            id: 30,
            name: 'Cấp độ cay',
            modifiers: [expect.objectContaining({ id: 301, name: 'Cấp 1' })],
          }),
          expect.objectContaining({
            id: 32,
            name: 'Gia vị kèm',
            modifiers: [expect.objectContaining({ id: 321, name: 'Kim chi', extraPrice: 0 })],
          }),
        ],
      }),
    });
  });

  it('supports contextual drink preset ordering, prevents duplicate preset insertion, copies groups, previews, and guards unsaved close', async () => {
    const onOpenChange = vi.fn();
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    const sourceProduct: Product = {
      ...legacySeafoodProduct,
      id: 200,
      name: 'Trà Sữa Truyền Thống',
      station: 'PHA_CHE',
      categoryName: 'Trà Sữa',
    };

    render(
      <QueryClientProvider client={client}>
        <ProductFormDrawer
          open
          onOpenChange={onOpenChange}
          editingProduct={null}
          allProducts={[sourceProduct]}
          categories={[
            {
              id: 10,
              category: 'MENU_CATEGORY',
              name: 'Mì Cay',
              normalizedName: 'mi cay',
              isActive: true,
              metadata: { defaultStation: 'BEP_NAU' },
              createdAt: '2026-12-06T00:00:00.000Z',
            },
            {
              id: 20,
              category: 'MENU_CATEGORY',
              name: 'Trà Sữa',
              normalizedName: 'tra sua',
              isActive: true,
              metadata: { defaultStation: 'PHA_CHE' },
              createdAt: '2026-12-06T00:00:00.000Z',
            },
          ]}
          onOpenCategoryManager={vi.fn()}
        />
      </QueryClientProvider>,
    );

    // Clean drawer closes immediately without confirmation dialog
    fireEvent.click(screen.getByRole('button', { name: 'Huỷ bỏ' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    onOpenChange.mockClear();

    // Selecting Trà Sữa switches station to PHA_CHE, orders SIZE first, and auto-inserts Size
    const categorySelect = document.querySelector('select') as HTMLSelectElement;
    fireEvent.change(categorySelect, { target: { value: '20' } });
    expect(screen.getByTestId('modifier-group-card-0')).toBeInTheDocument();
    expect(screen.getByTestId('preset-btn-SIZE')).toHaveAttribute('data-added', 'true');

    // Clicking Size preset again does NOT create a duplicate group
    fireEvent.click(screen.getByTestId('preset-btn-SIZE'));
    expect(screen.queryByTestId('modifier-group-card-1')).not.toBeInTheDocument();

    // Delete Size -> copy from source product -> open POS/QR preview
    fireEvent.click(screen.getByTestId('modifier-group-remove-btn-0'));
    expect(screen.queryByTestId('modifier-group-card-0')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('copy-modifier-groups-btn'));
    expect(screen.getByTestId('copy-modifier-groups-dialog')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('copy-source-product-200'));
    fireEvent.click(screen.getByTestId('copy-modifier-confirm-btn'));
    expect(screen.getByTestId('modifier-group-card-0')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('preview-modifier-groups-btn'));
    expect(screen.getByTestId('product-modifier-preview-dialog')).toBeInTheDocument();
    expect(screen.getByTestId('preview-total-price')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Đóng xem thử' }));

    // Attempting to close dirty drawer opens unsaved confirmation dialog
    fireEvent.click(screen.getByRole('button', { name: 'Huỷ bỏ' }));
    expect(screen.getByTestId('product-drawer-unsaved-dialog')).toBeInTheDocument();
    expect(onOpenChange).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('unsaved-discard-close-btn'));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('preserves defaultSubstituteName: "" (-- Không đổi tự động --) across hydration, checkboxes, mode switch, and transient clear-to-empty rename', () => {
    const seafoodNoAutoProductGroups: Product['modifierGroups'] = [
      {
        id: 417,
        name: 'Đồ ăn món chính',
        sortOrder: 0,
        isRequired: false,
        maxSelect: 3,
        isAutoSelect: true,
        allowSubstitution: true,
        modifiers: [
          { id: 1384, name: 'Ngao', extraPrice: 0, isDefaultChecked: true, isAvailable: true, defaultSubstituteName: null, allowedSubstituteNames: [] },
          { id: 1385, name: 'Tôm', extraPrice: 0, isDefaultChecked: true, isAvailable: true, defaultSubstituteName: null, allowedSubstituteNames: ['Ngao', 'Mực'] },
          { id: 1386, name: 'Mực', extraPrice: 0, isDefaultChecked: true, isAvailable: true, defaultSubstituteName: 'Tôm', allowedSubstituteNames: ['Ngao', 'Tôm'] },
        ],
      },
    ];

    // 1. Hydrate keeps Tôm defaultSubstituteName === "" instead of overwriting with "Ngao"
    const hydrated = hydrateEditableModifierGroups(seafoodNoAutoProductGroups);
    const group0 = hydrated[0]!;
    expect(group0.modifiers[1]?.defaultSubstituteName).toBe('');
    expect(group0.modifiers[1]?.allowedSubstituteNames).toEqual(['Ngao', 'Mực']);
    expect(group0.modifiers[2]?.defaultSubstituteName).toBe('Tôm');

    // 2. Legacy product (allowedSubstituteNames === null && defaultSubstituteName === null) falls back to first allowed sibling
    const legacyHydrated = hydrateEditableModifierGroups([
      {
        id: 50,
        name: 'Legacy Sub',
        isRequired: false,
        maxSelect: 2,
        isAutoSelect: true,
        allowSubstitution: true,
        modifiers: [
          { id: 501, name: 'Tôm', extraPrice: 0, isDefaultChecked: true, isAvailable: true, defaultSubstituteName: null, allowedSubstituteNames: null },
          { id: 502, name: 'Mực', extraPrice: 0, isDefaultChecked: true, isAvailable: true, defaultSubstituteName: null, allowedSubstituteNames: null },
        ],
      },
    ]);
    expect(legacyHydrated[0]!.modifiers[0]?.defaultSubstituteName).toBe('Mực');

    // 3. Toggling checkbox & Chọn hết / Bỏ hết keeps Tôm at "" when "" is active
    const uncheckedNgao = applyToggleAllowedSubstitute(group0, 1, 'Ngao', false);
    expect(uncheckedNgao.modifiers[1]?.defaultSubstituteName).toBe('');
    expect(uncheckedNgao.modifiers[1]?.allowedSubstituteNames).toEqual(['Mực']);

    const selectedAll = applySetAllAllowedSubstitutes(uncheckedNgao, 1, true);
    expect(selectedAll.modifiers[1]?.defaultSubstituteName).toBe('');
    expect(selectedAll.modifiers[1]?.allowedSubstituteNames).toEqual(['Ngao', 'Mực']);

    // 4. Mode switch SUBSTITUTION -> INCLUDED_DEFAULT -> SUBSTITUTION preserves both "" and 'Tôm'
    const includedMode = switchGroupMode(selectedAll, ModifierGroupMode.INCLUDED_DEFAULT);
    const backToSubMode = switchGroupMode(includedMode, ModifierGroupMode.SUBSTITUTION);
    expect(backToSubMode.modifiers[1]?.defaultSubstituteName).toBe('');
    expect(backToSubMode.modifiers[2]?.defaultSubstituteName).toBe('Tôm');

    // 5. Transient empty-string edit ("Mực" -> "" -> "Bạch Tuộc") preserves and updates sibling links!
    const clearedName = applyModifierPatch(backToSubMode, 2, { name: '' });
    expect(clearedName.modifiers[1]?.allowedSubstituteNames).toEqual(['Ngao', 'Mực']);
    expect(clearedName.modifiers[2]?.pendingRenameFrom).toBe('Mực');

    const typedNewName = applyModifierPatch(clearedName, 2, { name: 'Bạch Tuộc' });
    expect(typedNewName.modifiers[1]?.allowedSubstituteNames).toEqual(['Ngao', 'Bạch Tuộc']);
    expect(typedNewName.modifiers[1]?.defaultSubstituteName).toBe('');
    expect(typedNewName.modifiers[2]?.pendingRenameFrom).toBeUndefined();

    // Clearing a modifier name to "" then deleting it still cleans sibling allowedSubstituteNames & defaultSubstituteName
    const clearedTom = applyModifierPatch(typedNewName, 1, { name: '' });
    const removedTom = applyRemoveModifier(clearedTom, 1);
    expect(removedTom.modifiers[1]?.allowedSubstituteNames).toEqual(['Ngao']);
    expect(removedTom.modifiers[1]?.defaultSubstituteName).toBe('Ngao');
  });

  it('edits Ưu tiên đổi tự động thành between target <-> "" (-- Không đổi tự động --), previews manual swaps, saves exact payload, and reopens with saved value', async () => {
    const productV1: Product = {
      id: 4,
      categoryId: 10,
      categoryName: 'Mì Cay',
      station: 'BEP_NAU',
      name: 'Mì Hải Sản',
      subtitle: 'Ngao, tôm, mực',
      price: 69000,
      isAvailable: true,
      sortOrder: 4,
      imageUrl: null,
      comboItems: [],
      modifierGroups: [
        {
          id: 417,
          name: 'Đồ ăn món chính',
          sortOrder: 0,
          isRequired: false,
          maxSelect: 3,
          isAutoSelect: true,
          allowSubstitution: true,
          modifiers: [
            { id: 1384, name: 'Ngao', extraPrice: 0, isDefaultChecked: true, isAvailable: true, defaultSubstituteName: null, allowedSubstituteNames: [] },
            { id: 1385, name: 'Tôm', extraPrice: 0, isDefaultChecked: true, isAvailable: true, defaultSubstituteName: null, allowedSubstituteNames: ['Ngao', 'Mực'] },
            { id: 1386, name: 'Mực', extraPrice: 0, isDefaultChecked: true, isAvailable: true, defaultSubstituteName: 'Tôm', allowedSubstituteNames: ['Ngao', 'Tôm'] },
          ],
        },
      ],
    };

    mockUpdateMutateAsync.mockResolvedValue({ ...productV1 });
    const { rerender } = renderDrawer(productV1);

    // Initially Tôm renders "-- Không đổi tự động (Chỉ trừ bỏ) --" ("") even though allowedSubstituteNames is ['Ngao', 'Mực']!
    const tomDefaultSelect = screen.getByTestId('modifier-default-sub-select-0-1') as HTMLSelectElement;
    expect(tomDefaultSelect.value).toBe('');

    // Verify Preview Dialog honors "" ("Không Tôm") + manual swap buttons + revert
    fireEvent.click(screen.getByTestId('preview-modifier-groups-btn'));
    const previewDialog = screen.getByTestId('product-modifier-preview-dialog');
    fireEvent.click(within(previewDialog).getByRole('button', { name: /Tôm/ }));
    expect(within(previewDialog).getByText('Không Tôm (Chỉ trừ bỏ, không đổi món)')).toBeInTheDocument();
    fireEvent.click(within(previewDialog).getByRole('button', { name: 'Đổi sang Mực' }));
    expect(within(previewDialog).getByText('Bỏ Tôm → Đổi sang Mực')).toBeInTheDocument();
    fireEvent.click(within(previewDialog).getByRole('button', { name: 'Chỉ bỏ, không đổi' }));
    expect(within(previewDialog).getByText('Không Tôm (Chỉ trừ bỏ, không đổi món)')).toBeInTheDocument();
    fireEvent.click(within(previewDialog).getByRole('button', { name: 'Đóng xem thử' }));

    // Edit Tôm: "" -> "Mực", then edit Mực: "Tôm" -> "" (-- Không đổi tự động --), save
    fireEvent.change(tomDefaultSelect, { target: { value: 'Mực' } });
    expect(tomDefaultSelect.value).toBe('Mực');

    const mukDefaultSelect = screen.getByTestId('modifier-default-sub-select-0-2') as HTMLSelectElement;
    expect(mukDefaultSelect.value).toBe('Tôm');
    fireEvent.change(mukDefaultSelect, { target: { value: '' } });
    expect(mukDefaultSelect.value).toBe('');

    fireEvent.click(screen.getByTestId('save-product-submit-btn'));

    await waitFor(() => expect(mockUpdateMutateAsync).toHaveBeenCalledTimes(1));
    expect(mockUpdateMutateAsync).toHaveBeenLastCalledWith({
      id: 4,
      body: expect.objectContaining({
        modifierGroups: [
          expect.objectContaining({
            id: 417,
            modifiers: [
              expect.objectContaining({ id: 1384, name: 'Ngao', defaultSubstituteName: null, allowedSubstituteNames: [] }),
              expect.objectContaining({ id: 1385, name: 'Tôm', defaultSubstituteName: 'Mực', allowedSubstituteNames: ['Ngao', 'Mực'] }),
              expect.objectContaining({ id: 1386, name: 'Mực', defaultSubstituteName: null, allowedSubstituteNames: ['Ngao', 'Tôm'] }),
            ],
          }),
        ],
      }),
    });

    // Reopen drawer with saved product -> selects accurately display saved 'Mực' and ''
    const savedProduct: Product = {
      ...productV1,
      modifierGroups: [
        {
          ...productV1.modifierGroups[0]!,
          modifiers: [
            productV1.modifierGroups[0]!.modifiers[0]!,
            { ...productV1.modifierGroups[0]!.modifiers[1]!, defaultSubstituteName: 'Mực' },
            { ...productV1.modifierGroups[0]!.modifiers[2]!, defaultSubstituteName: null },
          ],
        },
      ],
    };

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    rerender(
      <QueryClientProvider client={client}>
        <ProductFormDrawer
          open={false}
          onOpenChange={vi.fn()}
          editingProduct={savedProduct}
          allProducts={[savedProduct]}
          categories={[
            {
              id: 10,
              category: 'MENU_CATEGORY',
              name: 'Mì Cay',
              normalizedName: 'mi cay',
              isActive: true,
              metadata: { defaultStation: 'BEP_NAU' },
              createdAt: '2026-12-06T00:00:00.000Z',
            },
          ]}
          onOpenCategoryManager={vi.fn()}
        />
      </QueryClientProvider>,
    );
    rerender(
      <QueryClientProvider client={client}>
        <ProductFormDrawer
          open
          onOpenChange={vi.fn()}
          editingProduct={savedProduct}
          allProducts={[savedProduct]}
          categories={[
            {
              id: 10,
              category: 'MENU_CATEGORY',
              name: 'Mì Cay',
              normalizedName: 'mi cay',
              isActive: true,
              metadata: { defaultStation: 'BEP_NAU' },
              createdAt: '2026-12-06T00:00:00.000Z',
            },
          ]}
          onOpenCategoryManager={vi.fn()}
        />
      </QueryClientProvider>,
    );

    expect((screen.getByTestId('modifier-default-sub-select-0-1') as HTMLSelectElement).value).toBe('Mực');
    expect((screen.getByTestId('modifier-default-sub-select-0-2') as HTMLSelectElement).value).toBe('');
  });

  it('supports 3 product visibility states (Đang bán / Tạm hết / Tạm ẩn), clamps sortOrder 1..N, and triggers Unsaved Guard when switching to Tạm ẩn', async () => {
    const onOpenChange = vi.fn();
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <ProductFormDrawer
          open
          onOpenChange={onOpenChange}
          editingProduct={legacySeafoodProduct}
          allProducts={[
            legacySeafoodProduct,
            { ...legacySeafoodProduct, id: 78, name: 'Món 2', sortOrder: 2 },
            { ...legacySeafoodProduct, id: 79, name: 'Món 3', sortOrder: 3 },
          ]}
          categories={[
            {
              id: 10,
              category: 'MENU_CATEGORY',
              name: 'Mì Cay',
              normalizedName: 'mi cay',
              isActive: true,
              metadata: { defaultStation: 'BEP_NAU' },
              createdAt: '2026-11-27T00:00:00.000Z',
            },
          ]}
          onOpenCategoryManager={vi.fn()}
        />
      </QueryClientProvider>,
    );

    expect(screen.getByText('Thứ tự (1–3)')).toBeInTheDocument();
    expect((screen.getByTestId('product-sort-input') as HTMLInputElement).value).toBe('1');

    // Switch to Tạm ẩn and change sortOrder above max (99 -> clamped to 3)
    fireEvent.click(screen.getByTestId('product-status-option-HIDDEN'));
    fireEvent.change(screen.getByTestId('product-sort-input'), { target: { value: '99' } });

    // Closing drawer now triggers Unsaved Changes Guard
    fireEvent.click(screen.getByText('Huỷ bỏ'));
    expect(screen.getByTestId('product-drawer-unsaved-dialog')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('unsaved-continue-editing-btn'));

    // Save -> sends isAvailable: false, isHidden: true, sortOrder: 3
    fireEvent.click(screen.getByTestId('save-product-submit-btn'));
    await waitFor(() => expect(mockUpdateMutateAsync).toHaveBeenCalledTimes(1));
    expect(mockUpdateMutateAsync).toHaveBeenCalledWith({
      id: 77,
      body: expect.objectContaining({
        isAvailable: false,
        isHidden: true,
        sortOrder: 3,
      }),
    });
  });
});
