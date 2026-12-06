import type { Product } from '@fnb/shared';
import { Plus } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { cn } from '@/utils/cn';

export interface QrProductCardProps {
  product: Product;
  inCartQty: number;
  showCategoryBadge: boolean;
  variant?: 'standard' | 'compact';
  onProductClick: (product: Product) => void;
}

/** Minimalist QR menu product card supporting standard ('Chọn') and compact sidebar ('+') modes. */
export function QrProductCard({
  product,
  inCartQty,
  showCategoryBadge,
  variant = 'standard',
  onProductClick,
}: QrProductCardProps) {
  const isCompact = variant === 'compact';

  return (
    <div
      data-testid={`qr-product-card-${product.id}`}
      onClick={() => onProductClick(product)}
      className={cn(
        'relative flex min-w-0 cursor-pointer flex-col justify-between rounded-xl border bg-card/95 shadow-xs transition hover:border-primary/60 active:scale-[0.98] touch-manipulation',
        isCompact ? 'p-2.5 sm:p-3' : 'p-2.5 sm:p-3.5',
        inCartQty > 0
          ? 'border-primary/60 bg-card ring-1 ring-primary/30'
          : 'border-border/70',
      )}
    >
      {inCartQty > 0 ? (
        <span
          data-testid={`qr-product-cart-qty-${product.id}`}
          aria-label={`Đã chọn ${inCartQty}`}
          className="absolute -right-1.5 -top-1.5 z-10 flex h-6 min-w-6 items-center justify-center rounded-full bg-primary px-1.5 text-xs font-extrabold text-primary-foreground shadow-sm ring-2 ring-background tabular-nums"
        >
          {inCartQty}
        </span>
      ) : null}

      <div className="min-w-0 space-y-1">
        {showCategoryBadge && product.categoryName ? (
          <span
            data-testid={`qr-product-category-badge-${product.id}`}
            title={product.categoryName}
            className="inline-block max-w-full truncate rounded bg-muted px-2 py-0.5 text-[11px] sm:text-xs font-semibold text-muted-foreground"
          >
            {product.categoryName}
          </span>
        ) : null}
        <p
          className={cn(
            'font-bold text-foreground leading-snug line-clamp-2 break-words',
            isCompact ? 'text-[13px] sm:text-sm' : 'text-sm sm:text-[15px]',
          )}
        >
          {product.name}
        </p>
      </div>

      <div className="mt-2.5 flex min-w-0 flex-wrap items-center justify-between gap-x-1.5 gap-y-1.5 border-t border-border/40 pt-2">
        <p
          className={cn(
            'font-extrabold text-price tabular-nums whitespace-nowrap',
            isCompact ? 'text-[13px] sm:text-sm' : 'text-sm sm:text-[15px]',
          )}
        >
          {product.price.toLocaleString('vi-VN')} đ
        </p>
        {isCompact ? (
          <Button
            type="button"
            size="icon"
            aria-label={`Chọn ${product.name}`}
            data-testid={`qr-product-add-btn-${product.id}`}
            onClick={(event) => {
              event.stopPropagation();
              onProductClick(product);
            }}
            className="ml-auto h-9 w-9 min-h-9 rounded-full bg-primary p-0 text-primary-foreground hover:bg-primary/90 shrink-0 touch-manipulation active:scale-95 shadow-xs"
          >
            <Plus className="h-4 w-4 stroke-[2.75]" />
          </Button>
        ) : (
          <Button
            type="button"
            size="sm"
            onClick={(event) => {
              event.stopPropagation();
              onProductClick(product);
            }}
            className="ml-auto h-9 sm:h-10 min-h-9 rounded-full bg-primary px-3 sm:px-3.5 text-[13px] sm:text-sm font-bold text-primary-foreground hover:bg-primary/90 shrink-0 touch-manipulation active:scale-95 shadow-xs"
          >
            <span>Chọn</span>
          </Button>
        )}
      </div>
    </div>
  );
}
