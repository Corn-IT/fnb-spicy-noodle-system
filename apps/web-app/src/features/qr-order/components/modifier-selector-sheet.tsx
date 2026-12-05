import {
  normalizeModifierQuantity,
  type ModifierGroup,
  type OrderItemModifierSelection,
  type Product,
} from '@fnb/shared';
import { Check, Flame, Minus, Plus, RefreshCw } from 'lucide-react';
import * as React from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { useAppMessages } from '@/hooks/use-app-messages';
import {
  buildInitialSelectedByGroup,
  computeOrderModifiersPayload,
  getGroupSelectedQuantityTotal,
  getSubstitutionHintText,
  isProductModifierSelectionValid,
  resolveSubstituteForUncheckedModifier,
  stepModifierOptionQuantity,
  toggleModifierOptionSelection,
} from '@/lib/modifier-selection';
import { cn } from '@/utils/cn';

export interface ModifierSelectorConfirmPayload {
  product: Product;
  quantity: number;
  modifiers: OrderItemModifierSelection[];
  modifierLabels: string[];
  unitPriceWithModifiers: number;
  itemNote?: string;
}

export interface ModifierSelectorSheetProps {
  product: Product | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: (payload: ModifierSelectorConfirmPayload) => void;
}

export function ModifierSelectorSheet({
  product,
  open,
  onOpenChange,
  onConfirm,
}: ModifierSelectorSheetProps) {
  const { notify } = useAppMessages();
  const [quantity, setQuantity] = React.useState(1);
  const [selectedByGroup, setSelectedByGroup] = React.useState<Record<number, number[]>>({});
  const [modifierQuantityById, setModifierQuantityById] = React.useState<Record<number, number>>({});
  const [manualSubstituteByModifierId, setManualSubstituteByModifierId] = React.useState<
    Record<number, number>
  >({});
  const [itemNote, setItemNote] = React.useState('');

  React.useEffect(() => {
    if (open && product) {
      setQuantity(1);
      setSelectedByGroup(buildInitialSelectedByGroup(product));
      setModifierQuantityById({});
      setManualSubstituteByModifierId({});
      setItemNote('');
    }
  }, [open, product]);

  if (!product) return null;

  const isAllRequiredSelected = isProductModifierSelectionValid(
    product,
    selectedByGroup,
    modifierQuantityById,
  );

  const handleToggleModifier = (group: ModifierGroup, modifierId: number) => {
    const result = toggleModifierOptionSelection({
      group,
      modifierId,
      selectedByGroup,
      modifierQuantityById,
    });
    if (result.blockedByMinSubstitute) {
      notify('qr.modifier.minSubstituteRequired', {
        variant: 'warning',
        vars: { groupName: group.name },
      });
      return;
    }
    setSelectedByGroup(result.selectedByGroup);
    setModifierQuantityById(result.modifierQuantityById);
  };

  const handleStepModifierQuantity = (group: ModifierGroup, modifierId: number, delta: number) => {
    const result = stepModifierOptionQuantity({
      group,
      modifierId,
      delta,
      selectedByGroup,
      modifierQuantityById,
    });
    setSelectedByGroup(result.selectedByGroup);
    setModifierQuantityById(result.modifierQuantityById);
  };

  const { extraPrice: extraTotal, modifiers: selections, modifierLabels } =
    computeOrderModifiersPayload(
      product,
      selectedByGroup,
      manualSubstituteByModifierId,
      modifierQuantityById,
    );

  const unitPriceWithModifiers = product.price + extraTotal;
  const lineTotal = unitPriceWithModifiers * quantity;

  const handleSubmit = () => {
    if (!isAllRequiredSelected) return;
    onConfirm({
      product,
      quantity,
      modifiers: selections,
      modifierLabels,
      unitPriceWithModifiers,
      itemNote: itemNote.trim() ? itemNote.trim() : undefined,
    });
    onOpenChange(false);
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        data-testid="modifier-selector-sheet"
        className="mx-auto flex w-full max-w-md md:max-w-2xl lg:max-w-3xl h-auto max-h-[90vh] supports-[height:90dvh]:max-h-[90dvh] flex-col gap-0 overflow-hidden rounded-t-2xl border-t p-0"
      >
        <SheetHeader className="shrink-0 border-b px-4 pt-1.5 pb-3 pr-12 text-left sm:px-5 sm:pt-2">
          <SheetTitle className="flex flex-wrap items-baseline gap-2 text-xl font-bold">
            <Flame className="h-5 w-5 text-accent-text self-center shrink-0" />
            <span>{product.name}</span>
            {product.subtitle ? (
              <span className="text-[15px] font-semibold text-muted-foreground">
                ({product.subtitle})
              </span>
            ) : null}
          </SheetTitle>
          <SheetDescription className="text-sm">
            Giá gốc: <strong>{product.price.toLocaleString('vi-VN')} đ</strong> — Tuỳ chỉnh các phần ăn theo sở thích của bạn.
          </SheetDescription>
        </SheetHeader>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3 space-y-4 sm:px-5">
          {product.modifierGroups.map((group) => {
            const chosenIds = selectedByGroup[group.id] ?? [];
            const isRadio =
              group.maxSelect === 1 && !group.isAutoSelect && !group.allowSubstitution;
            const isAutoGroup = Boolean(
              group.isAutoSelect || group.allowSubstitution,
            );
            const groupTotalQty = getGroupSelectedQuantityTotal(
              group,
              chosenIds,
              modifierQuantityById,
            );
            const isGroupAtLimit = Boolean(
              group.allowQuantity && groupTotalQty >= group.maxSelect,
            );

            return (
              <div
                key={group.id}
                className="space-y-2 rounded-xl border border-border/70 bg-muted/15 p-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <span className="text-[15px] font-bold text-foreground">{group.name}</span>
                  {group.allowSubstitution ? (
                    <Badge
                      variant="outline"
                      className="text-[11px] font-semibold border-blue-500/40 text-blue-700 dark:text-blue-300"
                    >
                      Bỏ tích tự động đổi sang món còn lại
                    </Badge>
                  ) : isAutoGroup ? (
                    <Badge
                      variant="outline"
                      className="text-[11px] font-semibold border-emerald-500/40 text-emerald-700 dark:text-emerald-300"
                    >
                      Mặc định tích sẵn (0đ)
                    </Badge>
                  ) : group.allowQuantity ? (
                    <span
                      data-testid={`modifier-group-count-${group.id}`}
                      className={cn(
                        'rounded px-2 py-0.5 text-[13px] font-semibold tabular-nums',
                        groupTotalQty > 0
                          ? 'bg-primary/15 text-accent-text'
                          : group.isRequired
                            ? 'bg-primary/15 text-accent-text'
                            : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
                      )}
                    >
                      {groupTotalQty > 0
                        ? `Đã chọn ${groupTotalQty}/${group.maxSelect}`
                        : group.isRequired
                          ? `Bắt buộc · Tối đa ${group.maxSelect} phần`
                          : `Tối đa ${group.maxSelect} phần`}
                    </span>
                  ) : (
                    <span
                      className={cn(
                        'rounded px-2 py-0.5 text-[13px] font-medium',
                        group.isRequired
                          ? 'bg-primary/15 text-accent-text'
                          : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
                      )}
                    >
                      {group.isRequired ? 'Bắt buộc chọn 1' : `Tối đa ${group.maxSelect}`}
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {group.modifiers.map((mod) => {
                    const isOutOfStock = mod.isAvailable === false;
                    const isSelected = !isOutOfStock && chosenIds.includes(mod.id);
                    const modQty =
                      isSelected && group.allowQuantity
                        ? normalizeModifierQuantity(modifierQuantityById[mod.id])
                        : 1;
                    const isLockedByLimit = isGroupAtLimit && !isSelected;
                    const subInfo =
                      group.allowSubstitution && !isSelected
                        ? resolveSubstituteForUncheckedModifier(
                            group,
                            mod,
                            chosenIds,
                            manualSubstituteByModifierId,
                          )
                        : null;
                    const canSubstitute = Boolean(
                      subInfo && subInfo.availableSubstitutes.length > 0 && subInfo.substituteName,
                    );
                    const substitutionHint =
                      group.allowSubstitution && isSelected
                        ? getSubstitutionHintText(group, mod)
                        : null;

                    return (
                      <div
                        key={mod.id}
                        className={cn(
                          'flex flex-col justify-between overflow-hidden rounded-xl border text-left transition-all',
                          isOutOfStock
                            ? canSubstitute
                              ? 'border-amber-500/60 bg-amber-500/10 text-foreground'
                              : 'border-dashed border-border/80 bg-muted/50 text-muted-foreground opacity-85'
                            : isSelected
                              ? 'border-primary bg-primary/10 font-semibold text-accent-text'
                              : canSubstitute
                                ? 'border-amber-500/60 bg-amber-500/10 text-foreground'
                                : isAutoGroup
                                  ? 'border-dashed border-border bg-muted/40 text-muted-foreground'
                                  : 'border-border bg-card hover:bg-muted/50',
                        )}
                      >
                        <button
                          type="button"
                          data-testid={`modifier-option-${mod.id}`}
                          role={isRadio ? 'radio' : 'checkbox'}
                          aria-checked={isSelected}
                          aria-disabled={isOutOfStock || isLockedByLimit}
                          disabled={isOutOfStock || isLockedByLimit}
                          onClick={() => handleToggleModifier(group, mod.id)}
                          className={cn(
                            'flex w-full min-h-11 flex-1 items-center justify-between gap-2 px-2.5 py-2 text-left text-[13px] sm:text-sm',
                            (isOutOfStock || isLockedByLimit) && 'cursor-not-allowed opacity-60',
                          )}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className={cn(
                                'flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors',
                                isOutOfStock
                                  ? 'border-muted-foreground/30 bg-muted'
                                  : isSelected
                                    ? 'border-primary bg-primary text-primary-foreground'
                                    : 'border-muted-foreground/50 bg-background',
                              )}
                            >
                              {isSelected ? <Check className="h-3 w-3 stroke-[3]" /> : null}
                            </span>
                            <div className="min-w-0">
                              <span
                                className={cn(
                                  'block font-bold leading-snug',
                                  isOutOfStock ||
                                    (!isSelected && isAutoGroup && (!group.allowSubstitution || !canSubstitute))
                                    ? 'line-through opacity-70'
                                    : '',
                                )}
                              >
                                {mod.name}
                              </span>
                              {isOutOfStock ? (
                                <span
                                  data-testid={`modifier-out-of-stock-${mod.id}`}
                                  className="mt-0.5 block text-[11px] font-semibold text-rose-600 dark:text-rose-400"
                                >
                                  Tạm hết
                                </span>
                              ) : null}
                            </div>
                          </div>
                          {mod.extraPrice > 0 ? (
                            <span
                              className={cn(
                                'shrink-0 text-[13px] font-extrabold text-price',
                                isOutOfStock && 'line-through opacity-60',
                              )}
                            >
                              +{mod.extraPrice >= 1000 ? `${mod.extraPrice / 1000}k` : `${mod.extraPrice}đ`}
                            </span>
                          ) : null}
                        </button>

                        {group.allowQuantity && isSelected && !isOutOfStock ? (
                          <div
                            data-testid={`modifier-qty-stepper-${mod.id}`}
                            className="flex items-center justify-between gap-1 border-t border-primary/25 bg-background/80 px-2 py-1.5"
                          >
                            <button
                              type="button"
                              data-testid={`modifier-qty-dec-${mod.id}`}
                              aria-label={`Giảm số lượng ${mod.name}`}
                              onClick={() => handleStepModifierQuantity(group, mod.id, -1)}
                              className="flex h-9 w-9 items-center justify-center rounded-lg border border-border bg-background text-foreground hover:bg-muted active:scale-95"
                            >
                              <Minus className="h-3.5 w-3.5" />
                            </button>
                            <span
                              data-testid={`modifier-qty-value-${mod.id}`}
                              className="min-w-6 text-center text-sm font-extrabold tabular-nums text-foreground"
                            >
                              {modQty}
                            </span>
                            <button
                              type="button"
                              data-testid={`modifier-qty-inc-${mod.id}`}
                              aria-label={`Tăng số lượng ${mod.name}`}
                              disabled={isGroupAtLimit}
                              onClick={() => handleStepModifierQuantity(group, mod.id, 1)}
                              className="flex h-9 w-9 items-center justify-center rounded-lg border border-primary/40 bg-primary/10 text-accent-text hover:bg-primary/20 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              <Plus className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ) : null}

                        {group.allowSubstitution && !isSelected && subInfo && canSubstitute ? (
                          <div className="mx-2.5 mb-2 border-t border-amber-500/30 pt-1.5 space-y-1">
                            <div className="flex items-center gap-1 text-[11px] font-bold text-amber-800 dark:text-amber-300">
                              <RefreshCw className="h-3 w-3 shrink-0" />
                              <span>Thay thế bằng {subInfo.substituteName}</span>
                            </div>
                            {subInfo.availableSubstitutes.length > 1 ? (
                              <div className="flex flex-wrap gap-1">
                                {subInfo.availableSubstitutes.map((candidate) => (
                                  <button
                                    key={candidate.id}
                                    type="button"
                                    onClick={() =>
                                      setManualSubstituteByModifierId((prev) => ({
                                        ...prev,
                                        [mod.id]: candidate.id,
                                      }))
                                    }
                                    className={cn(
                                      'min-h-10 2xl:min-h-0 rounded px-2.5 2xl:px-1.5 py-1.5 2xl:py-0.5 text-[11px] 2xl:text-[10px] font-semibold border transition-colors',
                                      subInfo.substituteModifier?.id === candidate.id
                                        ? 'border-amber-700 bg-amber-700 text-white'
                                        : 'border-border bg-background text-muted-foreground hover:text-foreground',
                                    )}
                                  >
                                    Đổi sang {candidate.name}
                                  </button>
                                ))}
                              </div>
                            ) : null}
                          </div>
                        ) : null}

                        {substitutionHint ? (
                          <span className="px-2.5 pb-2 pl-8 text-[10px] font-medium text-muted-foreground">
                            {substitutionHint}
                          </span>
                        ) : null}

                        {!isOutOfStock &&
                        !isSelected &&
                        isAutoGroup &&
                        (!group.allowSubstitution || !canSubstitute) ? (
                          <span className="px-2.5 pb-2 pl-8 text-[10px] font-semibold text-rose-600 dark:text-rose-400">
                            Không {mod.name}
                          </span>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}

          <div className="space-y-1.5">
            <label htmlFor="modifier-item-note" className="text-[15px] font-bold">
              Ghi chú
            </label>
            <textarea
              id="modifier-item-note"
              data-testid="modifier-note-input"
              rows={2}
              placeholder="VD: Không hành lá, để riêng nước..."
              value={itemNote}
              onChange={(e) => setItemNote(e.target.value)}
              className="flex w-full rounded-xl border border-input bg-background px-3 py-2 text-base sm:text-[15px] focus:outline-none focus:ring-2 focus:ring-ring"
            />
          </div>

          <div className="flex items-center justify-between rounded-lg border bg-muted/30 p-3">
            <span className="text-[15px] font-medium">Số lượng</span>
            <div className="flex items-center gap-3">
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="h-10 w-10"
                onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                aria-label="Giảm số lượng"
              >
                <Minus className="h-4 w-4" />
              </Button>
              <span className="w-7 text-center text-lg font-bold tabular-nums" data-testid="modifier-qty">
                {quantity}
              </span>
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="h-10 w-10"
                onClick={() => setQuantity((q) => q + 1)}
                aria-label="Tăng số lượng"
              >
                <Plus className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </div>

        <SheetFooter className="shrink-0 border-t bg-background/95 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-5">
          <Button
            type="button"
            data-testid="confirm-modifier-btn"
            disabled={!isAllRequiredSelected}
            onClick={handleSubmit}
            className="h-12 w-full bg-primary text-[15px] font-bold text-primary-foreground hover:bg-primary/90"
          >
            Thêm vào giỏ — {lineTotal.toLocaleString('vi-VN')} đ
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
