import { getProductOrderability, type Product } from '@fnb/shared';
import { Search, Settings2, X } from 'lucide-react';
import * as React from 'react';
import { useNavigate } from 'react-router-dom';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  buildInitialSelectedByGroup,
  computeOrderModifiersPayload,
  isProductModifierSelectionValid,
} from '@/lib/modifier-selection';
import { useCommitSearch } from '@/lib/use-commit-search';
import { useAuthStore } from '@/stores/auth.store';
import { cn } from '@/utils/cn';
import {
  usePosMenuCatalog,
  type PosCategoryFilter,
  type PosStationFilter,
} from '../hooks/use-pos-menu-catalog';
import type { PosMenuSelectedItem } from './pos-menu-types';
import { ProductOptionsDialog } from './product-options-dialog';

export type { PosMenuSelectedItem } from './pos-menu-types';

export interface PosMenuPanelProps {
  products: Product[];
  onAddItem: (item: PosMenuSelectedItem) => void;
  showAddonServingModeSelector?: boolean;
  addonIsTakeaway?: boolean;
  onChangeAddonIsTakeaway?: (isTakeaway: boolean) => void;
}

export function PosMenuPanel({
  products,
  onAddItem,
  showAddonServingModeSelector = false,
  addonIsTakeaway = false,
  onChangeAddonIsTakeaway,
}: PosMenuPanelProps) {
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const canAddItems = user
    ? Boolean(user.isSuperAdmin || user.permissions?.pos?.create || user.permissions?.pos?.update)
    : true;
  const canManageMenu = user
    ? Boolean(user.isSuperAdmin || user.permissions?.menu?.create || user.permissions?.menu?.update)
    : true;
  const { stationFilters, getCategoriesForStation, filterProducts } = usePosMenuCatalog(products);

  const [stationFilter, setStationFilter] = React.useState<PosStationFilter>('ALL');
  const [categoryFilter, setCategoryFilter] = React.useState<PosCategoryFilter>('ALL');
  const [searchQuery, setSearchQuery] = React.useState('');
  const menuSearch = useCommitSearch(searchQuery, setSearchQuery);
  const [modalProduct, setModalProduct] = React.useState<Product | null>(null);

  // Tầng 2 động: Danh sách danh mục con có trong khu vực bếp đang chọn (sắp xếp theo MDM sortOrder)
  const dynamicSubcategories = React.useMemo(
    () => getCategoriesForStation(stationFilter),
    [getCategoriesForStation, stationFilter],
  );

  const filteredProducts = React.useMemo(
    () => filterProducts({ station: stationFilter, category: categoryFilter, query: searchQuery }),
    [filterProducts, stationFilter, categoryFilter, searchQuery],
  );

  const handleQuickAddItem = (product: Product, event?: React.MouseEvent) => {
    event?.stopPropagation();
    if (!canAddItems || !getProductOrderability(product).orderable) return;
    if (product.modifierGroups.length === 0) {
      onAddItem({
        productId: product.id,
        name: product.name,
        quantity: 1,
        unitPrice: product.price,
        modifiers: [],
        modifierLabels: [],
      });
      return;
    }

    const initialSelected = buildInitialSelectedByGroup(product);
    if (isProductModifierSelectionValid(product, initialSelected)) {
      const computed = computeOrderModifiersPayload(product, initialSelected);
      onAddItem({
        productId: product.id,
        name: product.name,
        quantity: 1,
        unitPrice: product.price + computed.extraPrice,
        modifiers: computed.modifiers,
        modifierLabels: computed.modifierLabels,
      });
      return;
    }

    setModalProduct(product);
  };

  const handleProductClick = (product: Product) => {
    if (!canAddItems || !getProductOrderability(product).orderable) return;
    if (product.modifierGroups.length > 0) {
      setModalProduct(product);
      return;
    }

    onAddItem({
      productId: product.id,
      name: product.name,
      quantity: 1,
      unitPrice: product.price,
      modifiers: [],
      modifierLabels: [],
    });
  };

  return (
    <div className="flex-1 min-w-0 min-h-0 w-full flex flex-col gap-2.5 overflow-x-hidden overflow-y-auto overscroll-contain touch-pan-y p-3 sm:p-4 pb-28 sm:pb-6">
      {/* Tầng 1: Khu vực Bếp + Nút tắt sang Quản trị Thực đơn */}
      {showAddonServingModeSelector && onChangeAddonIsTakeaway ? (
        <div
          data-testid="pos-addon-serving-mode-selector"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/30 bg-primary/5 px-3 py-2 shrink-0"
        >
          <span className="text-xs font-bold text-foreground">
            Hình thức món gọi thêm cho bàn này:
          </span>
          <div className="inline-flex rounded-lg border bg-background p-0.5 shadow-2xs">
            <button
              type="button"
              data-testid="pos-addon-mode-dine-in"
              aria-pressed={!addonIsTakeaway}
              onClick={() => onChangeAddonIsTakeaway(false)}
              className={cn(
                'rounded-md px-3 py-1 text-xs font-bold transition-colors',
                !addonIsTakeaway
                  ? 'bg-primary text-primary-foreground shadow-2xs'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              Dùng tại bàn
            </button>
            <button
              type="button"
              data-testid="pos-addon-mode-takeaway"
              aria-pressed={addonIsTakeaway}
              onClick={() => onChangeAddonIsTakeaway(true)}
              className={cn(
                'rounded-md px-3 py-1 text-xs font-bold transition-colors',
                addonIsTakeaway
                  ? 'bg-amber-700 text-white shadow-2xs'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              Mang về
            </button>
          </div>
        </div>
      ) : null}

      <div className="flex min-w-0 w-full flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 py-0.5">
          {stationFilters.map((tab) => {
            const isActive = stationFilter === tab.value;
            return (
              <button
                key={tab.value}
                type="button"
                onClick={() => {
                  setStationFilter(tab.value);
                  setCategoryFilter('ALL');
                }}
                className={cn(
                  'inline-flex min-h-8 h-auto max-w-full items-center justify-center rounded-full px-3 py-1 text-xs font-semibold leading-tight text-center transition-all active:scale-95 select-none whitespace-normal',
                  isActive
                    ? 'bg-primary text-primary-foreground shadow-xs'
                    : 'bg-muted/70 text-muted-foreground hover:bg-muted hover:text-foreground border border-border/50',
                )}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {canManageMenu ? (
          <button
            type="button"
            data-testid="pos-goto-menu-admin-btn"
            onClick={() => navigate('/menu')}
            className="inline-flex min-h-8 h-auto shrink-0 max-w-full items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1 text-xs font-semibold text-muted-foreground hover:border-primary/40 hover:text-foreground transition-colors whitespace-nowrap"
            title="Cấu hình sản phẩm, danh mục con & nhóm tuỳ chọn"
          >
            <Settings2 className="h-3.5 w-3.5 text-accent-text shrink-0" />
            <span className="hidden sm:inline">Cấu hình Thực đơn</span>
          </button>
        ) : null}
      </div>

      {/* Tầng 2: Danh mục con động từ MDM (Đồng bộ kích thước & kiểu nút với Quản trị thực đơn) */}
      {dynamicSubcategories.length > 0 ? (
        <div
          data-testid="pos-subcategory-bar"
          className="flex min-w-0 w-full flex-wrap items-center gap-1.5 py-0.5 shrink-0"
        >
          <Button
            type="button"
            size="sm"
            variant={categoryFilter === 'ALL' ? 'secondary' : 'outline'}
            data-testid="pos-subcategory-pill-ALL"
            onClick={() => setCategoryFilter('ALL')}
            className="h-auto min-h-9 lg:min-h-8 max-w-full whitespace-normal text-center leading-tight rounded-lg px-2.5 py-1 text-xs font-semibold"
          >
            Tất cả danh mục ({dynamicSubcategories.length})
          </Button>
          {dynamicSubcategories.map((cat) => {
            const isSelected = categoryFilter === cat.id;
            return (
              <Button
                key={cat.id}
                type="button"
                size="sm"
                variant={isSelected ? 'default' : 'outline'}
                data-testid={`pos-subcategory-pill-${cat.id}`}
                onClick={() => setCategoryFilter(isSelected ? 'ALL' : cat.id)}
                className={
                  isSelected
                    ? 'h-auto min-h-9 lg:min-h-8 max-w-full whitespace-normal text-center leading-tight rounded-lg px-2.5 py-1 text-xs font-semibold'
                    : 'h-auto min-h-9 lg:min-h-8 max-w-full whitespace-normal text-center leading-tight rounded-lg border-border/70 bg-muted/30 px-2.5 py-1 text-xs font-semibold hover:bg-muted/60'
                }
              >
                {cat.name}
              </Button>
            );
          })}
        </div>
      ) : null}

      {/* Tìm nhanh món ăn */}
      <div ref={menuSearch.containerRef} className="relative shrink-0">
        <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
        <Input
          {...menuSearch.inputProps}
          placeholder="Tìm nhanh món ăn..."
          data-testid="pos-menu-search-input"
          className="h-9 pl-8 pr-8 text-xs sm:text-sm"
        />
        {menuSearch.draft ? (
          <button
            type="button"
            aria-label="Xoá từ khoá tìm món"
            onMouseDown={(e) => e.preventDefault()}
            onClick={menuSearch.clear}
            className="absolute right-2.5 top-2.5 text-muted-foreground hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        ) : null}
      </div>

      {/* Tầng 3: Lưới Sản phẩm kèm Subtitle động */}
      {filteredProducts.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed py-10 text-center text-muted-foreground">
          <p className="text-sm font-semibold">Không tìm thấy món phù hợp</p>
          {searchQuery ? (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="mt-2 text-xs font-semibold text-accent-text hover:underline"
            >
              Xoá bộ lọc tìm kiếm
            </button>
          ) : null}
        </div>
      ) : (
      <div className="grid grid-cols-[repeat(auto-fill,minmax(145px,1fr))] sm:grid-cols-[repeat(auto-fill,minmax(165px,1fr))] gap-2 sm:gap-2.5">
        {filteredProducts.map((product) => {
          const orderability = getProductOrderability(product);
          const isOrderable = orderability.orderable;
          const isDisabled = !canAddItems || !isOrderable;
          return (
            <button
              key={product.id}
              type="button"
              disabled={isDisabled}
              aria-disabled={isDisabled}
              data-available={String(product.isAvailable)}
              data-orderable={String(isOrderable)}
              data-testid={`pos-menu-product-${product.id}`}
              onClick={() => handleProductClick(product)}
              className={cn(
                'group relative flex flex-col justify-between rounded-xl border p-2.5 sm:p-3 text-left shadow-xs transition-all',
                !isOrderable
                  ? 'cursor-not-allowed border-dashed border-border/75 bg-muted/45 opacity-80'
                  : canAddItems
                    ? 'border-border/60 bg-card hover:border-primary/60 hover:shadow-sm active:scale-[0.98]'
                    : 'cursor-default border-border/60 bg-card opacity-90',
              )}
            >
              <div className="space-y-1">
                {product.categoryName ? (
                  <span className="inline-block rounded bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">
                    {product.categoryName}
                  </span>
                ) : null}
                <span
                  className={cn(
                    'block font-bold text-foreground text-xs sm:text-sm leading-snug',
                    !isOrderable && 'line-through opacity-75',
                  )}
                >
                  {product.name}
                </span>
                {product.subtitle ? (
                  <p className="text-[11px] font-medium text-muted-foreground leading-tight line-clamp-2">
                    ({product.subtitle})
                  </p>
                ) : null}
                {product.modifierGroups.length > 0 ? (
                  <p className="text-[10px] text-muted-foreground/80 line-clamp-1 pt-0.5">
                    {product.modifierGroups.map((g) => g.name).join(' • ')}
                  </p>
                ) : null}
              </div>
              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-1.5 border-t border-border/40 pt-2">
                <span
                  className={cn(
                    'text-xs sm:text-sm font-bold text-price tabular-nums whitespace-nowrap',
                    !isOrderable && 'line-through opacity-65',
                  )}
                >
                  {product.price.toLocaleString('vi-VN')} đ
                </span>
                {!isOrderable ? (
                  <span
                    data-testid={`pos-product-out-of-stock-${product.id}`}
                    className="inline-flex min-h-7 shrink-0 items-center rounded-full border border-rose-500/40 bg-rose-500/10 px-2.5 py-0.5 text-[11px] font-bold text-rose-700 dark:text-rose-300 whitespace-nowrap"
                  >
                    Tạm hết
                  </span>
                ) : canAddItems ? (
                  <span
                    data-testid={`pos-quick-add-product-${product.id}`}
                    onClick={(e) => handleQuickAddItem(product, e)}
                    className="inline-flex h-7 shrink-0 items-center justify-center rounded-full bg-primary px-3 text-xs font-semibold leading-normal text-primary-foreground shadow-xs transition-transform active:scale-95 whitespace-nowrap select-none"
                  >
                    <span>Thêm</span>
                  </span>
                ) : null}
              </div>
            </button>
          );
        })}
      </div>
      )}

      <ProductOptionsDialog
        product={modalProduct}
        showTakeawayToggle={showAddonServingModeSelector}
        defaultIsTakeaway={addonIsTakeaway}
        onClose={() => setModalProduct(null)}
        onConfirm={onAddItem}
      />
    </div>
  );
}
