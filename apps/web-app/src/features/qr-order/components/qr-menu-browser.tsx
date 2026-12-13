import type { Product, QrMenuLayoutMode } from '@fnb/shared';
import { LayoutGrid, PanelLeft, Rows2, Search, X } from 'lucide-react';
import * as React from 'react';

import { Input } from '@/components/ui/input';
import { cn } from '@/utils/cn';
import { QrProductCard } from './qr-product-card';

export interface QrMenuCategorySection {
  id: number | 'uncategorized';
  name: string;
  products: Product[];
}

interface QrMenuBrowserProps {
  menuLayout: QrMenuLayoutMode;
  onChangeMenuLayout: (mode: QrMenuLayoutMode) => void;
  filteredProducts: Product[];
  groupedCategorySections: QrMenuCategorySection[];
  searchQuery: string;
  menuSearch: {
    containerRef: React.RefObject<HTMLDivElement | null>;
    inputProps: React.InputHTMLAttributes<HTMLInputElement>;
    draft: string;
    clear: () => void;
  };
  stationTabs: Array<{ value: 'ALL' | Product['station']; label: string }>;
  effectiveStationFilter: 'ALL' | Product['station'];
  visibleCategories: Array<{ id: number; name: string }>;
  effectiveCategoryFilter: 'ALL' | number;
  cartQtyByProductId: Map<number, number>;
  hasBottomFloatingBar?: boolean;
  onSelectStation: (station: 'ALL' | Product['station']) => void;
  onSelectCategory: (categoryId: 'ALL' | number) => void;
  onProductClick: (product: Product) => void;
}

const MENU_LAYOUT_OPTIONS: ReadonlyArray<{
  mode: QrMenuLayoutMode;
  label: string;
  icon: typeof LayoutGrid;
}> = [
  { mode: 'expanded', label: 'Xem danh mục mở rộng', icon: LayoutGrid },
  { mode: 'horizontal', label: 'Xem danh mục cuộn ngang 2 hàng', icon: Rows2 },
  { mode: 'sidebar', label: 'Xem danh mục cột trái', icon: PanelLeft },
];

type SectionKey = number | 'uncategorized';

function getVerticalScrollContainer(el: HTMLElement | null): HTMLElement | Window {
  if (typeof window === 'undefined' || !el) return window;
  let parent = el.parentElement;
  while (parent && parent !== document.documentElement) {
    const style = window.getComputedStyle(parent);
    if (/(auto|scroll)/.test(style.overflowY) && parent.scrollHeight > parent.clientHeight + 1) {
      return parent;
    }
    parent = parent.parentElement;
  }
  return window;
}

/** Renders compact menu search, 3-mode layout switcher, station/category filters, and product views for QR ordering. */
export function QrMenuBrowser({
  menuLayout,
  onChangeMenuLayout,
  filteredProducts,
  groupedCategorySections,
  searchQuery,
  menuSearch,
  stationTabs,
  effectiveStationFilter,
  visibleCategories,
  effectiveCategoryFilter,
  cartQtyByProductId,
  hasBottomFloatingBar = false,
  onSelectStation,
  onSelectCategory,
  onProductClick,
}: QrMenuBrowserProps) {
  const isSectionMode = menuLayout === 'horizontal' || menuLayout === 'sidebar';

  const sectionRefs = React.useRef<Map<SectionKey, HTMLElement>>(new Map());
  const horizontalWrapperRef = React.useRef<HTMLDivElement | null>(null);
  const horizontalScrollRef = React.useRef<HTMLDivElement | null>(null);
  const sidebarScrollRef = React.useRef<HTMLElement | null>(null);
  const tabButtonRefs = React.useRef<Map<SectionKey, HTMLButtonElement>>(new Map());
  const manualScrollLockUntilRef = React.useRef(0);

  const [activeSectionId, setActiveSectionId] = React.useState<SectionKey | null>(
    () => groupedCategorySections[0]?.id ?? null,
  );

  React.useEffect(() => {
    if (groupedCategorySections.length === 0) {
      setActiveSectionId(null);
      return;
    }
    if (
      activeSectionId === null ||
      !groupedCategorySections.some((section) => section.id === activeSectionId)
    ) {
      setActiveSectionId(groupedCategorySections[0]!.id);
    }
  }, [groupedCategorySections, activeSectionId]);

  const resolveStickyOffsetPx = React.useCallback(() => {
    const rootEl =
      typeof document !== 'undefined'
        ? document.querySelector<HTMLElement>('[data-qr-order-root="true"]')
        : null;
    const rawStickyTop = rootEl
      ? Number.parseFloat(getComputedStyle(rootEl).getPropertyValue('--qr-sticky-top') || '58')
      : 58;
    const headerHeight = Number.isFinite(rawStickyTop) ? rawStickyTop : 58;
    const horizontalBarHeight =
      menuLayout === 'horizontal' && horizontalWrapperRef.current
        ? horizontalWrapperRef.current.getBoundingClientRect().height
        : 0;
    return headerHeight + horizontalBarHeight + 10;
  }, [menuLayout]);

  React.useEffect(() => {
    if (!isSectionMode || groupedCategorySections.length === 0) return;

    let rafId = 0;
    const updateActiveOnScroll = () => {
      rafId = 0;
      if (Date.now() < manualScrollLockUntilRef.current) return;

      const threshold = resolveStickyOffsetPx() + 20;
      let candidateId: SectionKey = groupedCategorySections[0]!.id;

      for (const section of groupedCategorySections) {
        const el = sectionRefs.current.get(section.id);
        if (!el) continue;
        const top = el.getBoundingClientRect().top;
        if (top <= threshold) {
          candidateId = section.id;
        } else {
          break;
        }
      }

      setActiveSectionId((prev) => (prev === candidateId ? prev : candidateId));
    };

    const handleScroll = () => {
      if (rafId !== 0) return;
      rafId = window.requestAnimationFrame(updateActiveOnScroll);
    };

    document.addEventListener('scroll', handleScroll, { capture: true, passive: true });
    return () => {
      document.removeEventListener('scroll', handleScroll, { capture: true });
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
    };
  }, [isSectionMode, groupedCategorySections, resolveStickyOffsetPx]);

  React.useLayoutEffect(() => {
    if (menuLayout !== 'sidebar' || typeof window === 'undefined') return;

    const syncSidebarMaxHeight = () => {
      const sidebarEl = sidebarScrollRef.current;
      if (!sidebarEl) return;
      const sRect = sidebarEl.getBoundingClientRect();
      if (window.innerHeight <= 0 || sRect.bottom <= 0) return;

      const rootEl = document.querySelector<HTMLElement>('[data-qr-order-root="true"]');
      const stickyTopRaw = rootEl
        ? Number.parseFloat(getComputedStyle(rootEl).getPropertyValue('--qr-sticky-top') || '58')
        : 58;
      const stickyTop = Number.isFinite(stickyTopRaw) ? stickyTopRaw : 58;
      const floatingBarEl = document.querySelector<HTMLElement>('[data-qr-floating-bars="true"]');
      const bottomBarHeight = floatingBarEl
        ? Math.round(floatingBarEl.getBoundingClientRect().height)
        : 0;
      const effectiveTop = Math.max(sRect.top, stickyTop + 6);
      const bottomReserve = bottomBarHeight > 0 ? bottomBarHeight + 8 : 16;
      const available = Math.max(180, Math.floor(window.innerHeight - effectiveTop - bottomReserve));
      sidebarEl.style.maxHeight = `${available}px`;
    };

    let rafId = 0;
    const scheduleSync = () => {
      if (rafId !== 0) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        syncSidebarMaxHeight();
      });
    };

    syncSidebarMaxHeight();
    document.addEventListener('scroll', scheduleSync, { capture: true, passive: true });
    window.addEventListener('resize', scheduleSync, { passive: true });

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver === 'function') {
      observer = new ResizeObserver(scheduleSync);
      const floatingBarEl = document.querySelector<HTMLElement>('[data-qr-floating-bars="true"]');
      const headerEl = document.querySelector<HTMLElement>('[data-qr-order-root="true"] > header');
      if (floatingBarEl) observer.observe(floatingBarEl);
      if (headerEl) observer.observe(headerEl);
    }

    return () => {
      document.removeEventListener('scroll', scheduleSync, { capture: true });
      window.removeEventListener('resize', scheduleSync);
      observer?.disconnect();
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
    };
  }, [menuLayout, hasBottomFloatingBar, groupedCategorySections.length]);

  React.useEffect(() => {
    if (!isSectionMode || activeSectionId === null) return;
    const activeTab = tabButtonRefs.current.get(activeSectionId);
    if (!activeTab) return;

    if (menuLayout === 'horizontal' && horizontalScrollRef.current) {
      const container = horizontalScrollRef.current;
      const cRect = container.getBoundingClientRect();
      const tRect = activeTab.getBoundingClientRect();
      if (tRect.left < cRect.left + 8) {
        container.scrollLeft += tRect.left - cRect.left - 8;
      } else if (tRect.right > cRect.right - 8) {
        container.scrollLeft += tRect.right - cRect.right + 8;
      }
    } else if (menuLayout === 'sidebar' && sidebarScrollRef.current) {
      const container = sidebarScrollRef.current;
      const cRect = container.getBoundingClientRect();
      const tRect = activeTab.getBoundingClientRect();
      if (tRect.top < cRect.top + 8) {
        container.scrollTop += tRect.top - cRect.top - 8;
      } else if (tRect.bottom > cRect.bottom - 8) {
        container.scrollTop += tRect.bottom - cRect.bottom + 8;
      }
    }
  }, [isSectionMode, menuLayout, activeSectionId]);

  const handleJumpToSection = (sectionId: SectionKey) => {
    setActiveSectionId(sectionId);
    const el = sectionRefs.current.get(sectionId);
    if (!el) return;

    manualScrollLockUntilRef.current = Date.now() + 650;
    const scrollContainer = getVerticalScrollContainer(el);
    const containerTop =
      scrollContainer === window ? 0 : (scrollContainer as HTMLElement).getBoundingClientRect().top;
    const currentScrollTop =
      scrollContainer === window ? window.scrollY : (scrollContainer as HTMLElement).scrollTop;
    const targetTop = Math.max(
      0,
      currentScrollTop + el.getBoundingClientRect().top - containerTop - resolveStickyOffsetPx(),
    );
    scrollContainer.scrollTo({ top: targetTop, behavior: 'smooth' });
  };

  const setSectionRef = (sectionId: SectionKey) => (el: HTMLElement | null) => {
    if (el) sectionRefs.current.set(sectionId, el);
    else sectionRefs.current.delete(sectionId);
  };

  const setTabRef = (sectionId: SectionKey) => (el: HTMLButtonElement | null) => {
    if (el) tabButtonRefs.current.set(sectionId, el);
    else tabButtonRefs.current.delete(sectionId);
  };

  const hasVisibleItems = isSectionMode
    ? groupedCategorySections.length > 0
    : filteredProducts.length > 0;

  const emptyStateNode = (
    <div
      data-testid="qr-empty-menu-state"
      className="col-span-2 md:col-span-3 flex flex-col items-center justify-center rounded-xl border border-dashed py-10 px-4 text-center text-muted-foreground"
    >
      <p className="text-base font-semibold">Không tìm thấy món phù hợp</p>
      <div className="mt-2.5 flex flex-wrap items-center justify-center gap-3">
        {searchQuery ? (
          <button
            type="button"
            onClick={menuSearch.clear}
            className="min-h-10 px-2 text-sm font-semibold text-accent-text hover:underline"
          >
            Xoá từ khoá tìm kiếm
          </button>
        ) : null}
        {menuLayout === 'expanded' && effectiveCategoryFilter !== 'ALL' ? (
          <button
            type="button"
            onClick={() => onSelectCategory('ALL')}
            className="min-h-10 px-2 text-sm font-semibold text-accent-text hover:underline"
          >
            Xem tất cả danh mục
          </button>
        ) : null}
      </div>
    </div>
  );

  return (
    <>
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <div ref={menuSearch.containerRef} className="relative min-w-[min(100%,8rem)] flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              {...menuSearch.inputProps}
              id="qr-menu-search-input"
              name="qrMenuSearch"
              aria-label="Tìm tên món ăn"
              placeholder="Tìm món ăn, đồ uống..."
              data-testid="qr-menu-search-input"
              className={cn(
                'h-10 sm:h-11 pl-8 text-base sm:text-[15px] rounded-xl',
                menuSearch.draft ? 'pr-9' : 'pr-2.5',
              )}
            />
            {menuSearch.draft ? (
              <button
                type="button"
                aria-label="Xoá tìm kiếm món"
                onMouseDown={(e) => e.preventDefault()}
                onClick={menuSearch.clear}
                className="absolute right-0.5 top-1/2 -translate-y-1/2 inline-flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground hover:text-foreground touch-manipulation"
              >
                <X className="h-4 w-4" />
              </button>
            ) : null}
          </div>

          <div
            role="group"
            aria-label="Kiểu hiển thị thực đơn"
            data-testid="qr-menu-layout-switcher"
            className="inline-flex h-10 sm:h-11 shrink-0 items-center gap-0.5 rounded-xl border border-border bg-card/95 p-0.5 shadow-2xs"
          >
            {MENU_LAYOUT_OPTIONS.map((option) => {
              const Icon = option.icon;
              const isSelected = menuLayout === option.mode;
              return (
                <button
                  key={option.mode}
                  type="button"
                  data-testid={`qr-menu-layout-option-${option.mode}`}
                  aria-label={option.label}
                  title={option.label}
                  aria-pressed={isSelected}
                  onClick={() => onChangeMenuLayout(option.mode)}
                  className={cn(
                    'inline-flex h-9 w-9 sm:h-10 sm:w-10 items-center justify-center rounded-lg transition-colors touch-manipulation focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    isSelected
                      ? 'bg-primary text-primary-foreground shadow-xs'
                      : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                  )}
                >
                  <Icon className="h-4 w-4 sm:h-[18px] sm:w-[18px]" />
                </button>
              );
            })}
          </div>
        </div>

        <div
          data-testid="qr-station-bar"
          className="flex flex-wrap items-center gap-1.5 sm:gap-2"
        >
          {stationTabs.map((tab) => {
            const isStationSelected = effectiveStationFilter === tab.value;
            return (
              <button
                key={tab.value}
                type="button"
                data-testid={`qr-station-tab-${tab.value}`}
                aria-pressed={isStationSelected}
                onClick={() => onSelectStation(tab.value)}
                className={cn(
                  'inline-flex min-h-10 max-w-full shrink-0 items-center justify-center rounded-full px-3.5 py-1.5 text-center text-[13px] sm:text-sm font-semibold leading-snug break-words transition-all select-none touch-manipulation focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1',
                  isStationSelected
                    ? 'bg-primary text-primary-foreground shadow-xs'
                    : 'bg-card/90 text-muted-foreground border border-border/80 hover:bg-card',
                )}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {menuLayout === 'expanded' && visibleCategories.length > 0 ? (
          <div
            data-testid="qr-category-bar"
            className="flex flex-wrap items-center gap-1.5 sm:gap-2"
          >
            <button
              type="button"
              data-testid="qr-category-tab-ALL"
              aria-pressed={effectiveCategoryFilter === 'ALL'}
              onClick={() => onSelectCategory('ALL')}
              className={cn(
                'inline-flex min-h-9 max-w-full shrink-0 items-center rounded-lg px-3 py-1.5 text-left text-[13px] sm:text-sm font-semibold leading-snug break-words transition-colors touch-manipulation focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1',
                effectiveCategoryFilter === 'ALL'
                  ? 'bg-primary/15 text-accent-text border border-primary/40'
                  : 'bg-background text-muted-foreground border border-border hover:text-foreground',
              )}
            >
              Tất cả danh mục ({visibleCategories.length})
            </button>
            {visibleCategories.map((cat) => {
              const isSelected = effectiveCategoryFilter === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  data-testid={`qr-category-tab-${cat.id}`}
                  aria-pressed={isSelected}
                  onClick={() => onSelectCategory(isSelected ? 'ALL' : cat.id)}
                  className={cn(
                    'inline-flex min-h-9 max-w-full shrink-0 items-center rounded-lg px-3 py-1.5 text-left text-[13px] sm:text-sm font-semibold leading-snug break-words transition-colors touch-manipulation focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1',
                    isSelected
                      ? 'bg-primary/15 text-accent-text border border-primary/40'
                      : 'bg-background text-muted-foreground border border-border hover:text-foreground',
                  )}
                >
                  {cat.name}
                </button>
              );
            })}
          </div>
        ) : null}
      </div>

      {menuLayout === 'expanded' ? (
        <div
          data-testid="qr-product-grid"
          className="grid grid-cols-2 md:grid-cols-3 gap-2.5 sm:gap-3"
        >
          {!hasVisibleItems
            ? emptyStateNode
            : filteredProducts.map((product) => (
                <QrProductCard
                  key={product.id}
                  product={product}
                  inCartQty={cartQtyByProductId.get(product.id) ?? 0}
                  showCategoryBadge={effectiveCategoryFilter === 'ALL'}
                  variant="standard"
                  onProductClick={onProductClick}
                />
              ))}
        </div>
      ) : null}

      {menuLayout === 'horizontal' ? (
        <div className="space-y-3" data-testid="qr-horizontal-layout">
          {groupedCategorySections.length > 0 ? (
            <div
              ref={horizontalWrapperRef}
              style={{ top: 'var(--qr-sticky-top, 58px)' }}
              className="sticky z-20 -mx-3 sm:-mx-4 border-b border-border/60 bg-background/95 px-3 sm:px-4 py-2 backdrop-blur-md"
            >
              <div
                ref={horizontalScrollRef}
                data-testid="qr-category-horizontal-bar"
                data-scroll-intended="true"
                className="grid grid-rows-2 grid-flow-col auto-cols-max gap-1.5 overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
              >
                {groupedCategorySections.map((section) => {
                  const isActive = activeSectionId === section.id;
                  return (
                    <button
                      key={section.id}
                      ref={setTabRef(section.id)}
                      type="button"
                      data-testid={`qr-horizontal-cat-tab-${section.id}`}
                      aria-pressed={isActive}
                      onClick={() => handleJumpToSection(section.id)}
                      className={cn(
                        'inline-flex min-h-9 shrink-0 items-center justify-center rounded-lg px-3 py-1.5 text-[13px] sm:text-sm font-semibold whitespace-nowrap transition-colors touch-manipulation focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        isActive
                          ? 'bg-primary text-primary-foreground shadow-xs'
                          : 'bg-card text-foreground/85 border border-border/80 hover:bg-muted',
                      )}
                    >
                      {section.name}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          {!hasVisibleItems ? (
            <div className="grid grid-cols-2 md:grid-cols-3">{emptyStateNode}</div>
          ) : (
            <div className="space-y-5">
              {groupedCategorySections.map((section) => (
                <section
                  key={section.id}
                  ref={setSectionRef(section.id)}
                  data-testid={`qr-category-section-${section.id}`}
                  className="space-y-2.5"
                >
                  <h3 className="text-sm sm:text-base font-extrabold uppercase tracking-wide text-foreground pt-0.5">
                    {section.name}
                  </h3>
                  <div className="grid grid-cols-2 md:grid-cols-3 gap-2.5 sm:gap-3">
                    {section.products.map((product) => (
                      <QrProductCard
                        key={product.id}
                        product={product}
                        inCartQty={cartQtyByProductId.get(product.id) ?? 0}
                        showCategoryBadge={false}
                        variant="standard"
                        onProductClick={onProductClick}
                      />
                    ))}
                  </div>
                </section>
              ))}
            </div>
          )}
        </div>
      ) : null}

      {menuLayout === 'sidebar' ? (
        !hasVisibleItems ? (
          <div className="grid grid-cols-2 md:grid-cols-3">{emptyStateNode}</div>
        ) : (
          <div
            data-testid="qr-sidebar-layout"
            className="flex items-start gap-2 sm:gap-3"
          >
            <aside
              ref={sidebarScrollRef}
              aria-label="Danh mục món ăn"
              data-testid="qr-category-sidebar"
              style={{
                top: 'calc(var(--qr-sticky-top, 58px) + 6px)',
                maxHeight: hasBottomFloatingBar
                  ? 'calc(var(--app-viewport-height) + var(--browser-toolbar-fallback) - var(--qr-sticky-top, 58px) - var(--qr-bottom-bar-height, 88px) - 8px)'
                  : 'calc(var(--app-viewport-height) - var(--qr-sticky-top, 58px) - 16px)',
              }}
              className="sticky z-10 w-[100px] sm:w-32 md:w-36 shrink-0 overflow-y-auto overscroll-y-contain rounded-xl border border-border/70 bg-card/90 p-1 shadow-xs space-y-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            >
              {groupedCategorySections.map((section) => {
                const isActive = activeSectionId === section.id;
                return (
                  <button
                    key={section.id}
                    ref={setTabRef(section.id)}
                    type="button"
                    data-testid={`qr-sidebar-cat-tab-${section.id}`}
                    aria-pressed={isActive}
                    onClick={() => handleJumpToSection(section.id)}
                    className={cn(
                      'w-full min-h-10 rounded-lg px-2 py-2 text-left text-xs sm:text-[13px] font-semibold leading-snug break-words transition-colors touch-manipulation focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      isActive
                        ? 'bg-primary text-primary-foreground shadow-xs'
                        : 'text-foreground/85 hover:bg-muted',
                    )}
                  >
                    {section.name}
                  </button>
                );
              })}
            </aside>

            <div
              data-testid="qr-sidebar-content"
              className="min-w-0 flex-1 space-y-4 [container-type:inline-size]"
            >
              {groupedCategorySections.map((section) => (
                <section
                  key={section.id}
                  ref={setSectionRef(section.id)}
                  data-testid={`qr-category-section-${section.id}`}
                  className="space-y-2"
                >
                  <h3 className="text-[13px] sm:text-sm font-extrabold uppercase tracking-wide text-foreground">
                    {section.name}
                  </h3>
                  <div
                    data-testid={`qr-sidebar-product-grid-${section.id}`}
                    className="qr-sidebar-product-grid grid grid-cols-1 gap-2 sm:gap-2.5"
                  >
                    {section.products.map((product) => (
                      <QrProductCard
                        key={product.id}
                        product={product}
                        inCartQty={cartQtyByProductId.get(product.id) ?? 0}
                        showCategoryBadge={false}
                        variant="compact"
                        onProductClick={onProductClick}
                      />
                    ))}
                  </div>
                </section>
              ))}
            </div>
          </div>
        )
      ) : null}
    </>
  );
}
