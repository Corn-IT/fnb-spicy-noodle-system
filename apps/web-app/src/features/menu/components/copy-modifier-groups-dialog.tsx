import { Check, Copy, Search } from 'lucide-react';
import * as React from 'react';

import type { Product } from '@fnb/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { cn } from '@/utils/cn';
import { matchesVietnameseQuery } from '@/utils/search';

export interface CopyModifierGroupsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  allProducts: Product[];
  editingProductId: number | null;
  hasExistingGroups: boolean;
  onConfirmCopy: (sourceProduct: Product, strategy: 'replace' | 'append') => void;
}

export function CopyModifierGroupsDialog({
  open,
  onOpenChange,
  allProducts,
  editingProductId,
  hasExistingGroups,
  onConfirmCopy,
}: CopyModifierGroupsDialogProps) {
  const [searchQuery, setSearchQuery] = React.useState('');
  const [selectedProductId, setSelectedProductId] = React.useState<number | null>(null);
  const [strategy, setStrategy] = React.useState<'replace' | 'append'>(
    hasExistingGroups ? 'append' : 'replace',
  );

  React.useEffect(() => {
    if (!open) return;
    setSearchQuery('');
    setSelectedProductId(null);
    setStrategy(hasExistingGroups ? 'append' : 'replace');
  }, [open, hasExistingGroups]);

  const candidates = React.useMemo(
    () =>
      allProducts.filter(
        (p) =>
          p.sortOrder >= 0 &&
          p.id !== editingProductId &&
          p.modifierGroups.length > 0 &&
          matchesVietnameseQuery(searchQuery, p.name, p.subtitle, p.categoryName),
      ),
    [allProducts, editingProductId, searchQuery],
  );

  const selectedProduct = React.useMemo(
    () => candidates.find((p) => p.id === selectedProductId) ?? null,
    [candidates, selectedProductId],
  );

  const handleConfirm = () => {
    if (!selectedProduct) return;
    onConfirmCopy(selectedProduct, strategy);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        flush
        className="w-[calc(100vw-1rem)] sm:w-[min(92vw,42rem)] sm:max-w-[92vw] max-h-[88dvh]"
        data-testid="copy-modifier-groups-dialog"
      >
        <DialogHeader flush>
          <DialogTitle className="flex items-center gap-2 text-base">
            <Copy className="h-4 w-4 text-accent-text" />
            <span>Chép nhóm tuỳ chọn từ món khác</span>
          </DialogTitle>
          <DialogDescription className="text-xs">
            Chọn một món đã cấu hình tuỳ chọn để sao chép nhanh (bỏ qua ID cũ, không ảnh hưởng món gốc).
          </DialogDescription>
        </DialogHeader>

        <DialogBody className="space-y-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Tìm món nguồn theo tên hoặc danh mục..."
              className="pl-9"
              data-testid="copy-modifier-search-input"
            />
          </div>

          {hasExistingGroups ? (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/30 p-2.5 text-xs">
              <span className="font-medium text-muted-foreground">Cách áp dụng:</span>
              <button
                type="button"
                onClick={() => setStrategy('append')}
                data-testid="copy-strategy-append"
                className={cn(
                  'rounded-md border px-2.5 py-1 font-medium transition-colors',
                  strategy === 'append'
                    ? 'border-primary bg-primary/10 text-accent-text'
                    : 'border-border bg-background text-foreground hover:bg-muted',
                )}
              >
                Thêm nối tiếp (tránh trùng tên)
              </button>
              <button
                type="button"
                onClick={() => setStrategy('replace')}
                data-testid="copy-strategy-replace"
                className={cn(
                  'rounded-md border px-2.5 py-1 font-medium transition-colors',
                  strategy === 'replace'
                    ? 'border-primary bg-primary/10 text-accent-text'
                    : 'border-border bg-background text-foreground hover:bg-muted',
                )}
              >
                Thay thế toàn bộ nhóm hiện tại
              </button>
            </div>
          ) : null}

          <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
            {candidates.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
                Không tìm thấy món nào có sẵn nhóm tuỳ chọn phù hợp.
              </div>
            ) : (
              candidates.map((product) => {
                const isSelected = product.id === selectedProductId;
                return (
                  <button
                    key={product.id}
                    type="button"
                    onClick={() => setSelectedProductId(product.id)}
                    data-testid={`copy-source-product-${product.id}`}
                    className={cn(
                      'flex w-full flex-col gap-1.5 rounded-xl border p-3 text-left transition-colors',
                      isSelected
                        ? 'border-primary bg-primary/10 ring-1 ring-primary'
                        : 'border-border bg-card hover:border-primary/40 hover:bg-muted/30',
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-sm font-semibold text-foreground">
                            {product.name}
                          </span>
                          {!product.isAvailable ? (
                            <Badge variant="outline" className="text-[10px] text-amber-700 dark:text-amber-300">
                              Tạm hết
                            </Badge>
                          ) : null}
                        </div>
                        {product.categoryName ? (
                          <p className="text-xs text-muted-foreground">{product.categoryName}</p>
                        ) : null}
                      </div>
                      {isSelected ? (
                        <Check className="h-4 w-4 shrink-0 text-accent-text" />
                      ) : null}
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {product.modifierGroups.map((g) => (
                        <Badge
                          key={g.id}
                          variant="secondary"
                          className="text-[11px] font-normal"
                        >
                          {g.name} ({g.modifiers.length})
                        </Badge>
                      ))}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </DialogBody>

        <DialogFooter flush>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Đóng
          </Button>
          <Button
            type="button"
            disabled={!selectedProduct}
            onClick={handleConfirm}
            data-testid="copy-modifier-confirm-btn"
          >
            Áp dụng từ món đã chọn
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
