import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Layers,
  Minus,
  Pencil,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import * as React from 'react';

import type { Product } from '@fnb/shared';
import { TOO_NARROW_QUERY, useMediaQuery } from '@/components/touch-shell/use-media-query';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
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
import {
  buildCopyModifierGroupsPreview,
  type CopyModifierDiffStatus,
  type CopyModifierGroupPreviewItem,
  type CopyModifierOptionDiffStatus,
  type CopyModifierStrategy,
  type EditableModifierGroup,
} from '../utils/product-modifier-presets';

export interface CopyModifierGroupsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  allProducts: Product[];
  editingProductId: number | null;
  existingGroups: EditableModifierGroup[];
  onConfirmCopy: (
    sourceProduct: Product,
    options: {
      strategy: CopyModifierStrategy;
      selectedKeys: ReadonlySet<string>;
    },
  ) => void;
}

const GROUP_CARD_STYLE: Record<CopyModifierDiffStatus, string> = {
  INSERT: 'border-emerald-500/60 bg-emerald-500/10',
  UPDATE: 'border-amber-500/60 bg-amber-500/10',
  UNCHANGED: 'border-border bg-card',
  REMOVE: 'border-rose-500/50 bg-rose-500/10',
};

const GROUP_BADGE_STYLE: Record<CopyModifierDiffStatus, { label: string; className: string }> = {
  INSERT: {
    label: 'Thêm mới',
    className:
      'border-emerald-500/50 bg-emerald-500/15 text-emerald-800 dark:text-emerald-200',
  },
  UPDATE: {
    label: 'Cập nhật',
    className:
      'border-amber-500/50 bg-amber-500/15 text-amber-800 dark:text-amber-200',
  },
  UNCHANGED: {
    label: 'Không đổi',
    className: 'border-border bg-muted/60 text-muted-foreground',
  },
  REMOVE: {
    label: 'Sẽ xoá',
    className: 'border-rose-500/50 bg-rose-500/15 text-rose-700 dark:text-rose-300',
  },
};

const OPTION_DIFF_STYLE: Record<
  CopyModifierOptionDiffStatus,
  { badgeClass: string; badgeText: string }
> = {
  ADDED: {
    badgeClass:
      'border-emerald-500/40 bg-emerald-500/15 text-emerald-800 dark:text-emerald-200',
    badgeText: '+ Mới',
  },
  UPDATED: {
    badgeClass:
      'border-amber-500/40 bg-amber-500/15 text-amber-800 dark:text-amber-200',
    badgeText: '~ Đổi',
  },
  REMOVED: {
    badgeClass: 'border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300',
    badgeText: '- Bỏ',
  },
  UNCHANGED: {
    badgeClass: 'border-border bg-muted/50 text-muted-foreground',
    badgeText: '= Giữ',
  },
};

function renderStatusIcon(status: CopyModifierDiffStatus) {
  switch (status) {
    case 'INSERT':
      return <Plus className="h-3 w-3 shrink-0" />;
    case 'UPDATE':
      return <Pencil className="h-3 w-3 shrink-0" />;
    case 'REMOVE':
      return <Trash2 className="h-3 w-3 shrink-0" />;
    case 'UNCHANGED':
      return <Minus className="h-3 w-3 shrink-0" />;
  }
}

/**
 * Dialog chép nhóm tuỳ chọn thông minh theo cơ chế Upsert (Thêm mới / Cập nhật) & Xem trước Diff.
 * Desktop (>= 768px): 2 cột song song; Mobile (< 768px): 2 bước có nút quay lại.
 */
export function CopyModifierGroupsDialog({
  open,
  onOpenChange,
  allProducts,
  editingProductId,
  existingGroups,
  onConfirmCopy,
}: CopyModifierGroupsDialogProps) {
  const isMobileViewport = useMediaQuery(TOO_NARROW_QUERY);
  const [searchQuery, setSearchQuery] = React.useState('');
  const [selectedProductId, setSelectedProductId] = React.useState<number | null>(null);
  const [strategy, setStrategy] = React.useState<CopyModifierStrategy>('upsert');
  const [mobileStep, setMobileStep] = React.useState<'select-source' | 'preview'>('select-source');
  const [selectedKeys, setSelectedKeys] = React.useState<Set<string>>(() => new Set());
  const [expandedDetailKeys, setExpandedDetailKeys] = React.useState<Record<string, boolean>>({});

  const hasExistingGroups = existingGroups.length > 0;

  React.useEffect(() => {
    if (!open) return;
    setSearchQuery('');
    setSelectedProductId(null);
    setStrategy('upsert');
    setMobileStep('select-source');
    setSelectedKeys(new Set());
    setExpandedDetailKeys({});
  }, [open]);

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

  const previewSummary = React.useMemo(
    () =>
      selectedProduct
        ? buildCopyModifierGroupsPreview(selectedProduct, existingGroups, strategy)
        : null,
    [selectedProduct, existingGroups, strategy],
  );

  const selectableItems = React.useMemo(
    () =>
      previewSummary
        ? previewSummary.items.filter(
            (item) => item.status === 'INSERT' || item.status === 'UPDATE',
          )
        : [],
    [previewSummary],
  );

  const selectedInsertCount = React.useMemo(
    () =>
      selectableItems.filter(
        (item) => item.status === 'INSERT' && selectedKeys.has(item.selectionKey),
      ).length,
    [selectableItems, selectedKeys],
  );

  const selectedUpdateCount = React.useMemo(
    () =>
      selectableItems.filter(
        (item) => item.status === 'UPDATE' && selectedKeys.has(item.selectionKey),
      ).length,
    [selectableItems, selectedKeys],
  );

  const selectedTotalCount = selectedInsertCount + selectedUpdateCount;
  const effectiveRemoveCount = strategy === 'replace' ? (previewSummary?.removeCount ?? 0) : 0;
  const canConfirmApply =
    Boolean(selectedProduct) && (selectedTotalCount > 0 || effectiveRemoveCount > 0);

  const allSelectableChecked =
    selectableItems.length > 0 &&
    selectableItems.every((item) => selectedKeys.has(item.selectionKey));

  const handleSelectSourceProduct = (product: Product) => {
    setSelectedProductId(product.id);
    const basePreview = buildCopyModifierGroupsPreview(product, existingGroups, 'upsert');
    const defaults = new Set<string>();
    const autoExpanded: Record<string, boolean> = {};
    for (const item of basePreview.items) {
      if (item.defaultSelected) {
        defaults.add(item.selectionKey);
      }
      if (item.status === 'UPDATE') {
        autoExpanded[item.selectionKey] = true;
      }
    }
    setSelectedKeys(defaults);
    setExpandedDetailKeys(autoExpanded);
    if (isMobileViewport) {
      setMobileStep('preview');
    }
  };

  const handleToggleItem = (selectionKey: string, checked: boolean) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (checked) next.add(selectionKey);
      else next.delete(selectionKey);
      return next;
    });
  };

  const handleToggleAllSelectable = (selectAll: boolean) => {
    if (!selectAll) {
      setSelectedKeys(new Set());
      return;
    }
    setSelectedKeys(new Set(selectableItems.map((item) => item.selectionKey)));
  };

  const handleToggleDetail = (selectionKey: string) => {
    setExpandedDetailKeys((prev) => ({
      ...prev,
      [selectionKey]: !prev[selectionKey],
    }));
  };

  const handleConfirm = () => {
    if (!selectedProduct || !canConfirmApply) return;
    onConfirmCopy(selectedProduct, { strategy, selectedKeys });
    onOpenChange(false);
  };

  const confirmButtonLabel = React.useMemo(() => {
    if (!selectedProduct) return 'Áp dụng từ món đã chọn';
    const parts: string[] = [];
    if (selectedInsertCount > 0) parts.push(`+${selectedInsertCount} mới`);
    if (selectedUpdateCount > 0) parts.push(`~${selectedUpdateCount} cập nhật`);
    if (effectiveRemoveCount > 0) parts.push(`-${effectiveRemoveCount} xoá`);
    if (parts.length === 0) return 'Không có thay đổi để áp dụng';
    return `Áp dụng (${parts.join(', ')})`;
  }, [selectedProduct, selectedInsertCount, selectedUpdateCount, effectiveRemoveCount]);

  const showSourcePane = !isMobileViewport || mobileStep === 'select-source' || !selectedProduct;
  const showPreviewPane = !isMobileViewport || (mobileStep === 'preview' && Boolean(selectedProduct));

  const renderPreviewCard = (item: CopyModifierGroupPreviewItem) => {
    const isSelectable = item.status === 'INSERT' || item.status === 'UPDATE';
    const isChecked = isSelectable && selectedKeys.has(item.selectionKey);
    const isExpanded = Boolean(expandedDetailKeys[item.selectionKey]);
    const badgeCfg = GROUP_BADGE_STYLE[item.status];

    return (
      <div
        key={item.selectionKey}
        data-testid={`copy-preview-group-${item.groupKey || item.selectionKey}`}
        data-diff-status={item.status}
        className={cn(
          'rounded-xl border p-3 transition-colors',
          GROUP_CARD_STYLE[item.status],
          isSelectable && !isChecked && 'opacity-65',
        )}
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            {isSelectable ? (
              <label className="flex min-h-10 md:min-h-0 cursor-pointer items-start gap-2.5">
                <Checkbox
                  checked={isChecked}
                  onCheckedChange={(val) => handleToggleItem(item.selectionKey, val === true)}
                  data-testid={`copy-preview-checkbox-${item.groupKey || item.selectionKey}`}
                  className="mt-0.5 shrink-0"
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-sm font-semibold text-foreground break-words">
                      {item.groupName}
                    </span>
                    <Badge
                      variant="outline"
                      className={cn('gap-1 px-2 py-0.5 text-[11px] font-semibold', badgeCfg.className)}
                    >
                      {renderStatusIcon(item.status)}
                      <span>{badgeCfg.label}</span>
                    </Badge>
                    <Badge variant="outline" className="text-[10px] font-medium text-muted-foreground">
                      {item.modeLabel} · {item.modifierCount} mục
                    </Badge>
                  </div>
                  <p className="text-xs text-muted-foreground break-words">
                    {item.changeSummary.join(' · ')}
                  </p>
                </div>
              </label>
            ) : (
              <div className="flex items-start gap-2.5">
                {item.status === 'UNCHANGED' ? (
                  <label className="flex min-h-10 md:min-h-0 cursor-not-allowed items-start gap-2.5">
                    <Checkbox
                      checked={false}
                      disabled
                      data-testid={`copy-preview-checkbox-${item.groupKey || item.selectionKey}`}
                      className="mt-0.5 shrink-0"
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-sm font-semibold text-foreground break-words">
                          {item.groupName}
                        </span>
                        <Badge
                          variant="outline"
                          className={cn('gap-1 px-2 py-0.5 text-[11px] font-semibold', badgeCfg.className)}
                        >
                          {renderStatusIcon(item.status)}
                          <span>{badgeCfg.label}</span>
                        </Badge>
                        <Badge variant="outline" className="text-[10px] font-medium text-muted-foreground">
                          {item.modeLabel} · {item.modifierCount} mục
                        </Badge>
                      </div>
                      <p className="text-xs text-muted-foreground break-words">
                        {item.changeSummary.join(' · ')}
                      </p>
                    </div>
                  </label>
                ) : (
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-semibold text-foreground line-through break-words">
                        {item.groupName}
                      </span>
                      <Badge
                        variant="outline"
                        className={cn('gap-1 px-2 py-0.5 text-[11px] font-semibold', badgeCfg.className)}
                      >
                        {renderStatusIcon(item.status)}
                        <span>{badgeCfg.label}</span>
                      </Badge>
                      <Badge variant="outline" className="text-[10px] font-medium text-muted-foreground">
                        {item.modeLabel} · {item.modifierCount} mục
                      </Badge>
                    </div>
                    <p className="text-xs text-rose-700 dark:text-rose-300 break-words">
                      {item.changeSummary.join(' · ')}
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>

          {item.optionDiffs.length > 0 ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => handleToggleDetail(item.selectionKey)}
              data-testid={`copy-preview-expand-${item.groupKey || item.selectionKey}`}
              className="h-auto min-h-10 md:min-h-8 shrink-0 gap-1 px-2 py-1 text-xs text-muted-foreground hover:text-foreground"
            >
              {isExpanded ? (
                <>
                  <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                  <span>Thu gọn</span>
                </>
              ) : (
                <>
                  <ChevronRight className="h-3.5 w-3.5 shrink-0" />
                  <span>Chi tiết</span>
                </>
              )}
            </Button>
          ) : null}
        </div>

        {isExpanded && item.optionDiffs.length > 0 ? (
          <ul
            className="mt-2.5 space-y-1.5 border-t border-border/60 pt-2 text-xs"
            data-testid={`copy-preview-details-${item.groupKey || item.selectionKey}`}
          >
            {item.optionDiffs.map((opt) => {
              const optStyle = OPTION_DIFF_STYLE[opt.status];
              return (
                <li
                  key={opt.key}
                  className="flex flex-wrap items-baseline justify-between gap-2 rounded-md bg-background/70 px-2 py-1"
                >
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <Badge
                      variant="outline"
                      className={cn('px-1.5 py-0 text-[10px] font-semibold', optStyle.badgeClass)}
                    >
                      {optStyle.badgeText}
                    </Badge>
                    <span
                      className={cn(
                        'font-medium break-words',
                        opt.status === 'REMOVED' && 'line-through text-muted-foreground',
                      )}
                    >
                      {opt.name || 'Tuỳ chọn chưa đặt tên'}
                    </span>
                  </div>
                  {opt.changes.length > 0 ? (
                    <span className="text-[11px] text-muted-foreground break-words">
                      {opt.changes.join(' · ')}
                    </span>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : null}
      </div>
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        flush
        className="w-[calc(100vw-1rem)] sm:w-[min(94vw,60rem)] sm:max-w-[min(94vw,60rem)] max-h-[calc(100dvh-1.5rem)] sm:max-h-[90dvh]"
        data-testid="copy-modifier-groups-dialog"
      >
        <DialogHeader flush>
          <DialogTitle className="flex flex-wrap items-center gap-2 text-sm sm:text-base">
            <Copy className="h-4 w-4 shrink-0 text-accent-text" />
            <span>Chép nhóm tuỳ chọn từ món khác</span>
          </DialogTitle>
          <DialogDescription className="text-xs">
            Tự động đối chiếu theo tên nhóm (không dấu / hoa-thường) để thêm mới hoặc cập nhật nhóm trùng, xem trước thay đổi trước khi áp dụng.
          </DialogDescription>
        </DialogHeader>

        <DialogBody className="space-y-3">
          {isMobileViewport && showPreviewPane && selectedProduct ? (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 pb-2.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setMobileStep('select-source')}
                data-testid="copy-mobile-back-btn"
                className="h-auto min-h-10 max-w-full whitespace-normal gap-1.5 px-3 py-1.5 text-left text-xs font-medium"
              >
                <ArrowLeft className="h-3.5 w-3.5 shrink-0" />
                <span>Chọn món khác</span>
              </Button>
              <span className="min-w-0 max-w-full break-words text-xs font-medium text-muted-foreground">
                Nguồn: <strong className="text-foreground">{selectedProduct.name}</strong>
              </span>
            </div>
          ) : null}

          <div
            className={cn(
              'grid grid-cols-1 gap-3.5',
              !isMobileViewport && 'md:grid-cols-12 md:items-start',
            )}
          >
            {/* Left pane (Desktop) / Step 1 (Mobile): Source product picker */}
            {showSourcePane ? (
              <div
                className={cn('space-y-2.5 min-w-0', !isMobileViewport && 'md:col-span-5')}
                data-testid="copy-source-list-pane"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    1. Chọn món nguồn ({candidates.length})
                  </span>
                  {isMobileViewport && selectedProduct && mobileStep === 'select-source' ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setMobileStep('preview')}
                      data-testid="copy-mobile-to-preview-btn"
                      className="h-auto min-h-10 max-w-full whitespace-normal break-words px-2.5 py-1.5 text-left text-xs"
                    >
                      <span className="min-w-0 break-words">Xem trước ({selectedProduct.name})</span>
                    </Button>
                  ) : null}
                </div>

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

                <div className="space-y-2 md:max-h-[min(52dvh,26rem)] md:overflow-y-auto md:pr-1">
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
                          onClick={() => handleSelectSourceProduct(product)}
                          data-testid={`copy-source-product-${product.id}`}
                          className={cn(
                            'flex min-h-11 w-full flex-col gap-1.5 rounded-xl border p-3 text-left transition-colors',
                            isSelected
                              ? 'border-primary bg-primary/10 ring-1 ring-primary'
                              : 'border-border bg-card hover:border-primary/40 hover:bg-muted/30',
                          )}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-sm font-semibold text-foreground break-words">
                                  {product.name}
                                </span>
                                {product.isHidden ? (
                                  <Badge
                                    variant="outline"
                                    className="border-slate-400/60 bg-slate-500/10 text-[10px] text-slate-700 dark:text-slate-300"
                                  >
                                    Tạm ẩn
                                  </Badge>
                                ) : !product.isAvailable ? (
                                  <Badge
                                    variant="outline"
                                    className="text-[10px] text-amber-700 dark:text-amber-300"
                                  >
                                    Tạm hết
                                  </Badge>
                                ) : null}
                              </div>
                              {product.categoryName ? (
                                <p className="text-xs text-muted-foreground break-words">
                                  {product.categoryName}
                                </p>
                              ) : null}
                            </div>
                            {isSelected ? (
                              <Check className="h-4 w-4 shrink-0 text-accent-text" />
                            ) : null}
                          </div>

                          <div className="flex flex-wrap gap-1">
                            {product.modifierGroups.map((g) => (
                              <Badge
                                key={g.id}
                                variant="secondary"
                                className="px-2 py-0.5 text-[11px] font-normal"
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
              </div>
            ) : null}

            {/* Right pane (Desktop) / Step 2 (Mobile): Preview Diff & selective group ticks */}
            {showPreviewPane ? (
              <div
                className={cn('space-y-3 min-w-0', !isMobileViewport && 'md:col-span-7')}
                data-testid="copy-preview-pane"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    2. Xem trước thay đổi &amp; chọn nhóm
                  </span>
                </div>

                {hasExistingGroups ? (
                  <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/30 p-2.5 text-xs">
                    <span className="font-medium text-muted-foreground">Chế độ:</span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setStrategy('upsert')}
                      data-testid="copy-strategy-upsert"
                      className={cn(
                        'h-auto min-h-10 md:min-h-8 max-w-full whitespace-normal px-2.5 py-1 text-left text-xs font-medium',
                        strategy === 'upsert'
                          ? 'border-primary bg-primary/10 text-accent-text'
                          : 'border-border bg-background text-foreground hover:bg-muted',
                      )}
                    >
                      Thêm mới &amp; Cập nhật (giữ nhóm riêng)
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setStrategy('replace')}
                      data-testid="copy-strategy-replace"
                      className={cn(
                        'h-auto min-h-10 md:min-h-8 max-w-full whitespace-normal px-2.5 py-1 text-left text-xs font-medium',
                        strategy === 'replace'
                          ? 'border-rose-500/60 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                          : 'border-border bg-background text-foreground hover:bg-muted',
                      )}
                    >
                      Thay thế toàn bộ
                    </Button>
                  </div>
                ) : null}

                {!selectedProduct || !previewSummary ? (
                  <div
                    className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border bg-muted/20 p-6 text-center text-xs sm:text-sm text-muted-foreground"
                    data-testid="copy-preview-empty"
                  >
                    <Layers className="h-6 w-6 opacity-60" />
                    <p>Chọn một món ở danh sách bên trái để xem trước các nhóm sẽ được thêm mới hoặc cập nhật.</p>
                  </div>
                ) : (
                  <>
                    {/* Summary strip & bulk toggle */}
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 py-2 text-xs">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {previewSummary.insertCount > 0 ? (
                          <Badge
                            variant="outline"
                            className="border-emerald-500/50 bg-emerald-500/15 text-[11px] font-semibold text-emerald-800 dark:text-emerald-200"
                          >
                            +{previewSummary.insertCount} thêm mới
                          </Badge>
                        ) : null}
                        {previewSummary.updateCount > 0 ? (
                          <Badge
                            variant="outline"
                            className="border-amber-500/50 bg-amber-500/15 text-[11px] font-semibold text-amber-800 dark:text-amber-200"
                          >
                            ~{previewSummary.updateCount} cập nhật
                          </Badge>
                        ) : null}
                        {previewSummary.unchangedCount > 0 ? (
                          <Badge
                            variant="outline"
                            className="border-border bg-muted/50 text-[11px] text-muted-foreground"
                          >
                            {previewSummary.unchangedCount} không đổi
                          </Badge>
                        ) : null}
                        {previewSummary.removeCount > 0 ? (
                          <Badge
                            variant="outline"
                            className="border-rose-500/50 bg-rose-500/15 text-[11px] font-semibold text-rose-700 dark:text-rose-300"
                          >
                            -{previewSummary.removeCount} sẽ xoá
                          </Badge>
                        ) : null}
                      </div>

                      {selectableItems.length > 0 ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => handleToggleAllSelectable(!allSelectableChecked)}
                          data-testid="copy-preview-toggle-all-btn"
                          className="h-auto min-h-10 md:min-h-8 max-w-full whitespace-normal px-2 py-1 text-xs font-semibold text-accent-text"
                        >
                          {allSelectableChecked ? 'Bỏ chọn tất cả' : 'Chọn tất cả thay đổi'}
                        </Button>
                      ) : null}
                    </div>

                    <div
                      className="space-y-2.5 md:max-h-[min(52dvh,26rem)] md:overflow-y-auto md:pr-1"
                      data-testid="copy-preview-items-list"
                    >
                      {previewSummary.items.map((item) => renderPreviewCard(item))}
                    </div>
                  </>
                )}
              </div>
            ) : null}
          </div>
        </DialogBody>

        <DialogFooter flush className="[&>button]:min-h-10 md:[&>button]:min-h-9">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Đóng
          </Button>
          <Button
            type="button"
            disabled={!canConfirmApply}
            onClick={handleConfirm}
            data-testid="copy-modifier-confirm-btn"
          >
            {confirmButtonLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
