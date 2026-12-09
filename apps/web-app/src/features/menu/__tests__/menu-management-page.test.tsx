import { defaultUserPermissions, type Product } from '@fnb/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useAuthStore } from '@/stores/auth.store';
import { useUiPreferencesStore } from '@/stores/ui-preferences.store';

import { MenuManagementPage } from '../components/menu-management-page';

const sampleProducts: Product[] = [
  {
    id: 1,
    categoryId: 10,
    categoryName: 'Mỳ Cay Kim Chi Hàn Quốc',
    station: 'BEP_NAU',
    name: 'Mì Xúc Xích',
    subtitle: 'Cay nhẹ',
    price: 40000,
    isAvailable: true,
    isHidden: false,
    sortOrder: 1,
    imageUrl: null,
    modifierGroups: [
      {
        id: 101,
        name: 'Cấp độ cay',
        isRequired: true,
        maxSelect: 1,
        allowSubstitution: false,
        allowQuantity: false,
        modifiers: [
          { id: 1001, name: 'Cấp 0', extraPrice: 0, isDefaultChecked: true, isAvailable: true },
          { id: 1002, name: 'Cấp 7', extraPrice: 5000, isDefaultChecked: false, isAvailable: false },
        ],
      },
    ],
    comboItems: [],
  },
  {
    id: 2,
    categoryId: 20,
    categoryName: 'Trà Trái Cây',
    station: 'PHA_CHE',
    name: 'Trà Đào Cam Sả',
    subtitle: null,
    price: 30000,
    isAvailable: true,
    isHidden: false,
    sortOrder: 2,
    imageUrl: null,
    modifierGroups: [],
    comboItems: [],
  },
  {
    id: 3,
    categoryId: 10,
    categoryName: 'Mỳ Cay Kim Chi Hàn Quốc',
    station: 'BEP_NAU',
    name: 'Mì Bí Mật Tạm Ẩn',
    subtitle: null,
    price: 99000,
    isAvailable: false,
    isHidden: true,
    sortOrder: 3,
    imageUrl: null,
    modifierGroups: [],
    comboItems: [],
  },
];

const updateProductMutateAsync = vi.fn(async (arg: { id: number; body?: Record<string, unknown> }) => ({
  id: arg.id,
  ...(arg.body ?? {}),
}));
const deleteProductMutateAsync = vi.fn(async (id: number) => ({
  deleted: true,
  softDisabled: false,
  id,
}));

import * as excelExport from '@/lib/excel-export';

vi.mock('../api/menu-admin.api', () => ({
  useMenuProductsQuery: () => ({
    data: sampleProducts,
    isLoading: false,
    isFetching: false,
    isPlaceholderData: false,
    isError: false,
    refetch: vi.fn(),
  }),
  useMenuCategoriesQuery: () => ({
    data: [
      { id: 10, category: 'MENU_CATEGORY', name: 'Mỳ Cay Kim Chi Hàn Quốc', normalizedName: 'my cay kim chi han quoc', isActive: true, metadata: { defaultStation: 'BEP_NAU' } },
      { id: 20, category: 'MENU_CATEGORY', name: 'Trà Trái Cây', normalizedName: 'tra trai cay', isActive: true, metadata: { defaultStation: 'PHA_CHE' } },
    ],
  }),
  useMenuStationsQuery: () => ({
    data: [
      { id: 1, category: 'KITCHEN_STATION', name: 'Bếp Nấu', normalizedName: 'bep nau', isActive: true, metadata: { code: 'BEP_NAU' } },
      { id: 2, category: 'KITCHEN_STATION', name: 'Pha Chế', normalizedName: 'pha che', isActive: true, metadata: { code: 'PHA_CHE' } },
    ],
  }),
  useUpdateProductMutation: () => ({ mutateAsync: updateProductMutateAsync, isPending: false }),
  useDeleteProductMutation: () => ({ mutateAsync: deleteProductMutateAsync, isPending: false }),
  useImportMenuExcelMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useCreateProductMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useCreateMenuCategoryMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdateMenuCategoryMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDeleteMenuCategoryMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useCreateMenuStationMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdateMenuStationMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDeleteMenuStationMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

function renderMenuPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <MenuManagementPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('MenuManagementPage regressions', () => {
  afterEach(() => {
    cleanup();
  });

  beforeEach(() => {
    useAuthStore.setState({
      accessToken: 'test-token',
      user: {
        id: 2,
        employeeId: 2,
        username: 'thungan',
        fullName: 'Thu ngân',
        isSuperAdmin: false,
        permissions: {
          ...defaultUserPermissions,
          menu: {
            view: true,
            create: false,
            update: true,
            delete: false,
            manageStations: false,
            manageCategories: false,
            import: false,
            export: false,
          },
        },
      },
    });
  });

  it('hides Excel import button for users who only have menu.update without menu.import', () => {
    renderMenuPage();
    expect(screen.queryByTestId('import-menu-excel-btn')).not.toBeInTheDocument();

    act(() => {
      useAuthStore.setState((state) => ({
        ...state,
        user: state.user
          ? {
              ...state.user,
              permissions: {
                ...state.user.permissions,
                menu: { ...state.user.permissions.menu, import: true },
              },
            }
          : null,
      }));
    });

    expect(screen.getByTestId('import-menu-excel-btn')).toBeInTheDocument();
  });

  it('matches Vietnamese product names without diacritics in menu keyword filter', () => {
    renderMenuPage();
    const searchInput = screen.getByPlaceholderText('Tìm món ăn, mô tả, danh mục...');
    fireEvent.change(searchInput, { target: { value: 'mi xuc xich' } });
    fireEvent.keyDown(searchInput, { key: 'Enter' });

    expect(screen.getByText('Mì Xúc Xích')).toBeInTheDocument();
    expect(screen.queryByText('Trà Đào Cam Sả')).not.toBeInTheDocument();
  });

  it('filters by station/category, toggles availability, opens station/category/product dialogs, deletes product, and exports Excel', async () => {
    updateProductMutateAsync.mockClear();
    deleteProductMutateAsync.mockClear();

    useAuthStore.setState({
      accessToken: 'tok',
      user: {
        id: 1,
        employeeId: 1,
        username: 'admin',
        fullName: 'Chủ quán',
        isSuperAdmin: true,
        permissions: defaultUserPermissions,
      },
    });

    renderMenuPage();

    // Filter by station BEP_NAU -> hides Pha chế
    fireEvent.click(screen.getByTestId('menu-filter-station-BEP_NAU'));
    expect(screen.getByText('Mì Xúc Xích')).toBeInTheDocument();
    expect(screen.queryByText('Trà Đào Cam Sả')).not.toBeInTheDocument();

    // Reset ALL, then filter by category 20 -> shows Trà Đào Cam Sả
    fireEvent.click(screen.getByTestId('menu-filter-station-ALL'));
    fireEvent.click(screen.getByTestId('menu-filter-category-20'));
    expect(screen.getByText('Trà Đào Cam Sả')).toBeInTheDocument();
    expect(screen.queryByText('Mì Xúc Xích')).not.toBeInTheDocument();

    // Reset ALL and toggle product availability (Đang bán -> Tạm hết; clicking Tạm ẩn opens drawer instead of toggling)
    fireEvent.click(screen.getByTestId('menu-filter-station-ALL'));
    await act(async () => {
      fireEvent.click(screen.getByTestId('product-status-toggle-1'));
    });
    expect(updateProductMutateAsync).toHaveBeenCalledWith({
      id: 1,
      body: { isAvailable: false, isHidden: false },
    });

    // Clicking Tạm ẩn badge on product #3 opens ProductFormDrawer without mutating status directly
    const callsBeforeHiddenClick = updateProductMutateAsync.mock.calls.length;
    fireEvent.click(screen.getByTestId('product-status-toggle-3'));
    expect(updateProductMutateAsync.mock.calls.length).toBe(callsBeforeHiddenClick);
    expect(screen.getByTestId('product-form-drawer')).toBeInTheDocument();
    // Close drawer before continuing
    fireEvent.click(screen.getByText('Huỷ bỏ'));

    // Open station manager, category manager, create & edit product drawers
    fireEvent.click(screen.getByTestId('open-station-manager-btn'));
    fireEvent.click(screen.getByTestId('open-category-manager-btn'));
    fireEvent.click(screen.getByTestId('create-product-btn'));
    fireEvent.click(screen.getByTestId('edit-product-btn-1'));

    // Export Excel
    vi.spyOn(excelExport, 'exportToExcel').mockImplementation(() => {});
    fireEvent.click(screen.getByTestId('export-menu-excel-btn'));

    // Import Excel preview & confirm dialog flow
    const validXlsx = excelExport.buildXlsxBytes(
      [
        {
          name: 'Mì Bò Tươi',
          station: 'BEP_NAU',
          categoryName: 'Mỳ Cay Kim Chi Hàn Quốc',
          price: 65000,
          isAvailable: 'Đang bán',
          sortOrder: 5,
          subtitle: 'Cay cấp 0-7',
          modifierGroupsText: '',
        },
      ],
      [
        { header: 'Tên món', key: 'name' },
        { header: 'Trạm bếp', key: 'station' },
        { header: 'Danh mục', key: 'categoryName' },
        { header: 'Đơn giá (VNĐ)', key: 'price' },
        { header: 'Trạng thái', key: 'isAvailable' },
        { header: 'Thứ tự', key: 'sortOrder' },
        { header: 'Mô tả phụ', key: 'subtitle' },
        { header: 'Nhóm tuỳ chọn', key: 'modifierGroupsText' },
      ],
      'Menu',
    );
    const ab = new ArrayBuffer(validXlsx.byteLength);
    new Uint8Array(ab).set(validXlsx);
    const xlsxFile = new File([ab], 'menu.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    if (typeof xlsxFile.arrayBuffer !== 'function') {
      Object.defineProperty(xlsxFile, 'arrayBuffer', { value: async () => ab });
    }
    const fileInput = screen.getByTestId('import-menu-excel-input') as HTMLInputElement;
    await act(async () => {
      fireEvent.change(fileInput, { target: { files: [xlsxFile] } });
    });
    expect(await screen.findByTestId('import-menu-excel-dialog')).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByTestId('confirm-import-menu-excel-btn'));
    });

    // Delete product confirm flow
    fireEvent.click(screen.getByTestId('delete-product-btn-1'));
    expect(screen.getByTestId('delete-product-dialog')).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByTestId('confirm-delete-product-btn'));
    });
    expect(deleteProductMutateAsync).toHaveBeenCalledWith(1);
  });

  it('shows modifier group options and rules in a tooltip when hovering a modifier pill', () => {
    renderMenuPage();

    const pill = screen.getByTestId('product-modifier-badge-1-101');
    fireEvent.mouseEnter(pill.parentElement!);

    const tooltip = screen.getByRole('tooltip');
    expect(tooltip).toHaveTextContent('Cấp độ cay');
    expect(tooltip).toHaveTextContent('Bắt buộc · Chọn 1');
    expect(tooltip).toHaveTextContent('Cấp 0');
    expect(tooltip).toHaveTextContent('(Mặc định)');
    expect(tooltip).toHaveTextContent('Cấp 7');
    expect(tooltip).toHaveTextContent('(Hết)');
    expect(tooltip).toHaveTextContent('+5.000 đ');

    fireEvent.mouseLeave(pill.parentElement!);
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });

  it('ignores stale menu-products-table columnWidths and disables status column resizing', () => {
    const prevWidths = useUiPreferencesStore.getState().columnWidths;
    useUiPreferencesStore.setState({
      columnWidths: {
        ...prevWidths,
        'menu-products-table': {
          name: 227,
          status: 190,
          modifiers: 293,
        },
      },
    });

    try {
      renderMenuPage();

      const tableEl = screen.getByRole('table');
      expect(tableEl.style.getPropertyValue('--col-status-size')).toBe('100');
      expect(tableEl.style.getPropertyValue('--col-modifiers-size')).toBe('166');
      expect(tableEl.style.getPropertyValue('--col-name-size')).toBe('168');
      expect(screen.queryByTestId('column-resizer-status')).not.toBeInTheDocument();
    } finally {
      useUiPreferencesStore.setState({ columnWidths: prevWidths });
    }
  });
});
