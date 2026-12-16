import { getProductOrderability, type Product } from '@fnb/shared';
import { Search, X } from 'lucide-react';
import * as React from 'react';

import { Input } from '@/components/ui/input';
import { cn } from '@/utils/cn';
import { ProductOptionsDialog } from '../components/product-options-dialog';
import type { PosMenuSelectedItem } from '../components/pos-menu-types';
import { usePosMenuCatalog, type PosCategoryFilter } from '../hooks/use-pos-menu-catalog';
import { formatCompactPrice } from './elapsed-time';
import { type ColumnChoice, useGridColumns } from './touch-layout';

const SEARCH_DEBOUNCE_MS = 200;

export interface TouchMenuBoardProps {
  /** Số món mỗi hàng ('auto' = theo bề ngang cột thực đơn). */
  columns?: ColumnChoice;
  products: Product[];
  canAddItems: boolean;
  /** Số lượng món đã có trong giỏ / hoá đơn theo productId, hiện trên ô món. */
  quantityByProductId: Map<number, number>;
  showAddonServingModeSelector?: boolean;
  addonIsTakeaway?: boolean;
  onChangeAddonIsTakeaway?: (isTakeaway: boolean) => void;
  onAddItem: (item: PosMenuSelectedItem) => void;
}

function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = React.useState(value);
  React.useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}

/** Thực đơn cảm ứng: danh mục dọc bên trái, lưới ô món lớn, tìm kiếm lọc ngay khi gõ. */
export function TouchMenuBoard({
  columns = 'auto',
  products,
  canAddItems,
  quantityByProductId,
  showAddonServingModeSelector = false,
  addonIsTakeaway = false,
  onChangeAddonIsTakeaway,
  onAddItem,
}: TouchMenuBoardProps) {
  const { getCategoriesForStation, filterProducts } = usePosMenuCatalog(products);
  const [category, setCategory] = React.useState<PosCategoryFilter>('ALL');
  const [searchDraft, setSearchDraft] = React.useState('');
  const query = useDebouncedValue(searchDraft, SEARCH_DEBOUNCE_MS);
  const [modalProduct, setModalProduct] = React.useState<Product | null>(null);
  const grid = useGridColumns('menu', columns);

  const categories = React.useMemo(() => getCategoriesForStation('ALL'), [getCategoriesForStation]);
  // Đang tìm kiếm thì tìm trên toàn thực đơn, không bó trong danh mục đang chọn.
  const visibleProducts = React.useMemo(
    () =>
      filterProducts({
        station: 'ALL',
        category: query.trim() ? 'ALL' : category,
        query,
      }),
    [filterProducts, category, query],
  );

  const handleProductTap = (product: Product) => {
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
    <div className="flex min-h-0 flex-1 overflow-hidden">
      <nav
        aria-label="Danh mục món"
        className="flex w-[clamp(4.5rem,36%,11rem)] shrink-0 flex-col gap-2 overflow-y-auto overscroll-contain border-r bg-muted/30 p-2.5 xl:w-52"
      >
        <CategoryButton
          label="Tất cả"
          testId="touch-category-ALL"
          isActive={category === 'ALL' && !query.trim()}
          onSelect={() => {
            setCategory('ALL');
            setSearchDraft('');
          }}
        />
        {categories.map((cat) => (
          <CategoryButton
            key={cat.id}
            label={cat.name}
            testId={`touch-category-${cat.id}`}
            isActive={category === cat.id && !query.trim()}
            onSelect={() => {
              setCategory(cat.id);
              setSearchDraft('');
            }}
          />
        ))}
      </nav>

      <div className="flex min-w-0 flex-1 flex-col">
        {showAddonServingModeSelector && onChangeAddonIsTakeaway ? (
          <div
            data-testid="touch-menu-addon-serving-mode-selector"
            className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b bg-primary/5 px-3 py-2"
          >
            <span className="text-xs font-bold text-foreground">
              Hình thức món gọi thêm cho bàn này:
            </span>
            <div className="inline-flex rounded-lg border bg-background p-0.5 shadow-2xs">
              <button
                type="button"
                data-testid="touch-menu-addon-mode-dine-in"
                aria-pressed={!addonIsTakeaway}
                onClick={() => onChangeAddonIsTakeaway(false)}
                className={cn(
                  'min-h-9 rounded-md px-3 py-1 text-xs font-bold transition-colors',
                  !addonIsTakeaway
                    ? 'bg-primary text-primary-foreground shadow-2xs'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                Dùng tại bàn
              </button>
              <button
                type="button"
                data-testid="touch-menu-addon-mode-takeaway"
                aria-pressed={addonIsTakeaway}
                onClick={() => onChangeAddonIsTakeaway(true)}
                className={cn(
                  'min-h-9 rounded-md px-3 py-1 text-xs font-bold transition-colors',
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
        <div className="relative shrink-0 border-b p-2.5">
          <Search className="pointer-events-none absolute left-5 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            inputMode="search"
            enterKeyHint="search"
            value={searchDraft}
            onChange={(event) => setSearchDraft(event.target.value)}
            placeholder="Tìm món (gõ không dấu cũng được)..."
            data-testid="touch-menu-search"
            className="h-12 pl-11 pr-14 text-base"
          />
          {searchDraft ? (
            <button
              type="button"
              aria-label="Xoá từ khoá tìm món"
              onClick={() => setSearchDraft('')}
              className="absolute right-3.5 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-lg text-muted-foreground active:bg-muted"
            >
              <X className="h-5 w-5" />
            </button>
          ) : null}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3">
          {grid.clamped ? (
            <p data-testid="touch-menu-columns-clamped" className="mb-2 text-xs font-medium text-muted-foreground">
              Cột thực đơn hẹp: tự giảm còn {grid.columns} món mỗi hàng để dễ chạm.
            </p>
          ) : null}
          <div ref={grid.ref}>
          {visibleProducts.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed py-16 text-center text-muted-foreground">
              <p className="text-base font-semibold">Không tìm thấy món phù hợp</p>
            </div>
          ) : (
            <div
              data-testid="touch-menu-grid"
              data-columns={grid.columns}
              className="grid gap-2.5"
              style={grid.style}
            >
              {visibleProducts.map((product) => {
                const inCart = quantityByProductId.get(product.id) ?? 0;
                const orderability = getProductOrderability(product);
                const isOrderable = orderability.orderable;
                const isDisabled = !canAddItems || !isOrderable;
                const hint =
                  product.subtitle ?? (product.modifierGroups.length > 0 ? 'Có tuỳ chọn' : null);
                return (
                  <button
                    key={product.id}
                    type="button"
                    disabled={isDisabled}
                    aria-disabled={isDisabled}
                    data-available={String(product.isAvailable)}
                    data-orderable={String(isOrderable)}
                    data-testid={`touch-product-${product.id}`}
                    onClick={() => handleProductTap(product)}
                    className={cn(
                      'relative flex min-h-28 flex-col justify-between gap-2 rounded-2xl border-2 p-3 text-left shadow-xs transition-transform',
                      !isOrderable
                        ? 'cursor-not-allowed border-dashed border-border/75 bg-muted/45 opacity-80'
                        : inCart > 0
                          ? 'border-primary bg-primary/5 active:scale-[0.96]'
                          : 'border-border/70 bg-card active:scale-[0.96]',
                      !canAddItems && isOrderable && 'opacity-70',
                    )}
                  >
                    <span className="block min-w-0">
                      <span
                        className={cn(
                          'block text-base font-bold leading-snug [overflow-wrap:anywhere]',
                          !isOrderable && 'line-through opacity-75',
                        )}
                      >
                        {product.name}
                      </span>
                      {hint ? (
                        <span className="mt-0.5 block truncate text-xs font-medium text-muted-foreground">
                          {hint}
                        </span>
                      ) : null}
                    </span>
                    <span className="flex flex-wrap items-center justify-between gap-1.5">
                      <span
                        className={cn(
                          'rounded-lg px-2 py-0.5 text-sm font-extrabold tabular-nums',
                          !isOrderable
                            ? 'bg-muted text-muted-foreground line-through'
                            : 'bg-primary text-primary-foreground',
                        )}
                      >
                        {formatCompactPrice(product.price)}
                      </span>
                      {!isOrderable ? (
                        <span
                          data-testid={`touch-product-out-of-stock-${product.id}`}
                          className="inline-flex min-h-7 items-center rounded-full border border-rose-500/40 bg-rose-500/10 px-2.5 py-0.5 text-xs font-bold text-rose-700 dark:text-rose-300"
                        >
                          Tạm hết
                        </span>
                      ) : inCart > 0 ? (
                        <span
                          data-testid={`touch-product-qty-${product.id}`}
                          className="flex h-8 min-w-8 shrink-0 items-center justify-center rounded-full bg-emerald-700 px-2 text-sm font-extrabold text-white tabular-nums"
                        >
                          {inCart}
                        </span>
                      ) : null}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
          </div>
        </div>
      </div>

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

interface CategoryButtonProps {
  label: string;
  testId: string;
  isActive: boolean;
  onSelect: () => void;
}

function CategoryButton({ label, testId, isActive, onSelect }: CategoryButtonProps) {
  return (
    <button
      type="button"
      data-testid={testId}
      aria-pressed={isActive}
      onClick={onSelect}
      className={cn(
        'min-h-14 w-full shrink-0 rounded-xl px-3 py-2 text-left text-sm font-bold uppercase leading-snug [overflow-wrap:anywhere] transition-transform active:scale-[0.97]',
        isActive
          ? 'bg-primary text-primary-foreground shadow-sm'
          : 'bg-card text-foreground border border-border/70',
      )}
    >
      {label}
    </button>
  );
}
