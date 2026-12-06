import {
  analyzeQrItemNote,
  buildProductNoteGuardIndex,
  cleanQrNoteAfterConversion,
  cleanQrNoteForIssues,
  formatModifierLabel,
  normalizeModifierQuantity,
  resolveQrNoteProductContext,
  resolveQrQuickNoteChipsForProduct,
  type ModifierGroup,
  type OrderItemModifierSelection,
  type Product,
  type QrItemNoteIssue,
} from '@fnb/shared';
import {
  AlertTriangle,
  Check,
  Flame,
  Info,
  ListChecks,
  Minus,
  Plus,
  PlusCircle,
  RefreshCw,
  X,
} from 'lucide-react';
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
import { useStoreSettings } from '@/hooks/use-store-settings';
import {
  applyQrNoteIssuesToSelections,
  buildInitialSelectedByGroup,
  computeOrderModifiersPayload,
  getGroupSelectedQuantityTotal,
  getSubstitutionHintText,
  hydrateModifierSelectionFromExisting,
  isProductModifierSelectionValid,
  resolveSubstituteForUncheckedModifier,
  stepModifierOptionQuantity,
  toggleModifierOptionSelection,
  toggleQuickNoteChipText,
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
  initialQuantity?: number;
  initialModifiers?: readonly OrderItemModifierSelection[];
  initialItemNote?: string;
  confirmLabel?: string;
}

export function ModifierSelectorSheet({
  product,
  open,
  onOpenChange,
  onConfirm,
  initialQuantity,
  initialModifiers,
  initialItemNote,
  confirmLabel,
}: ModifierSelectorSheetProps) {
  const { notify, resolveMessage } = useAppMessages();
  const { settings } = useStoreSettings();
  const noteGuardConfig = settings.qr.noteGuard;
  const [quantity, setQuantity] = React.useState(1);
  const [selectedByGroup, setSelectedByGroup] = React.useState<Record<number, number[]>>({});
  const [modifierQuantityById, setModifierQuantityById] = React.useState<Record<number, number>>({});
  const [manualSubstituteByModifierId, setManualSubstituteByModifierId] = React.useState<
    Record<number, number>
  >({});
  const [itemNote, setItemNote] = React.useState('');
  const [debouncedNote, setDebouncedNote] = React.useState('');
  const [dismissedSoftKeys, setDismissedSoftKeys] = React.useState<Set<string>>(() => new Set());

  React.useEffect(() => {
    if (open && product) {
      setQuantity(initialQuantity && initialQuantity > 0 ? initialQuantity : 1);
      if (initialModifiers && initialModifiers.length > 0) {
        const hydrated = hydrateModifierSelectionFromExisting(product, initialModifiers);
        setSelectedByGroup(hydrated.selectedByGroup);
        setManualSubstituteByModifierId(hydrated.manualSubstituteByModifierId);
        setModifierQuantityById(hydrated.modifierQuantityById);
      } else {
        setSelectedByGroup(buildInitialSelectedByGroup(product));
        setModifierQuantityById({});
        setManualSubstituteByModifierId({});
      }
      const nextNote = initialItemNote ?? '';
      setItemNote(nextNote);
      setDebouncedNote(nextNote);
      setDismissedSoftKeys(new Set());
    }
  }, [open, product, initialQuantity, initialModifiers, initialItemNote]);

  React.useEffect(() => {
    if (!itemNote.trim()) {
      setDebouncedNote('');
      setDismissedSoftKeys(new Set());
      return;
    }
    const timer = window.setTimeout(() => {
      setDebouncedNote(itemNote);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [itemNote]);

  const noteGuardIndex = React.useMemo(
    () => (product ? buildProductNoteGuardIndex(product, noteGuardConfig.customSynonyms) : null),
    [product, noteGuardConfig.customSynonyms],
  );

  const noteContext = React.useMemo(
    () => resolveQrNoteProductContext(product),
    [product],
  );

  const activeQuickNoteChips = React.useMemo(
    () => resolveQrQuickNoteChipsForProduct(product, noteGuardConfig),
    [product, noteGuardConfig],
  );

  const liveAnalysis = React.useMemo(() => {
    if (!product || !noteGuardIndex) {
      return {
        blockingIssues: [] as QrItemNoteIssue[],
        softSuggestions: [] as QrItemNoteIssue[],
        posReviewFlags: [],
        hasBlockingIssue: false,
      };
    }
    return analyzeQrItemNote({
      product,
      index: noteGuardIndex,
      itemNote,
      selectedByGroup,
      modifierQuantityById,
      config: noteGuardConfig,
    });
  }, [product, noteGuardIndex, itemNote, selectedByGroup, modifierQuantityById, noteGuardConfig]);

  const uiAnalysis = React.useMemo(() => {
    if (!product || !noteGuardIndex) {
      return {
        blockingIssues: [] as QrItemNoteIssue[],
        softSuggestions: [] as QrItemNoteIssue[],
        posReviewFlags: [],
        hasBlockingIssue: false,
      };
    }
    return analyzeQrItemNote({
      product,
      index: noteGuardIndex,
      itemNote: debouncedNote,
      selectedByGroup,
      modifierQuantityById,
      config: noteGuardConfig,
    });
  }, [product, noteGuardIndex, debouncedNote, selectedByGroup, modifierQuantityById, noteGuardConfig]);

  if (!product) return null;

  const hasModifierGroups = product.modifierGroups.length > 0;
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

  const convertibleIssues = liveAnalysis.blockingIssues.filter(
    (issue) => issue.kind === 'BLOCK_CONVERT',
  );
  const canConvertAllIssues =
    convertibleIssues.length >= 2 && !liveAnalysis.hasConflictingSingleSelect;
  const activeSoftSuggestions = uiAnalysis.softSuggestions.filter((issue) => {
    const key = `${issue.modifierId}:${issue.clauseIndex}:${issue.detectedQuantity}`;
    return !dismissedSoftKeys.has(key);
  });

  const handleConvertIssue = (issue: QrItemNoteIssue) => {
    const applied = applyQrNoteIssuesToSelections({
      product,
      issues: [issue],
      selectedByGroup,
      modifierQuantityById,
    });
    if (applied.appliedModifierIds.length > 0) {
      setSelectedByGroup(applied.selectedByGroup);
      setModifierQuantityById(applied.modifierQuantityById);
      const cleaned = cleanQrNoteAfterConversion(itemNote, issue);
      setItemNote(cleaned);
      setDebouncedNote(cleaned);
      notify('qr.noteGuard.convertedToast', {
        variant: 'success',
        vars: {
          itemName: issue.modifierName,
          price: (issue.extraPrice * issue.detectedQuantity).toLocaleString('vi-VN'),
        },
      });
    }
  };

  const handleConvertAllIssues = () => {
    if (!canConvertAllIssues) return;
    const applied = applyQrNoteIssuesToSelections({
      product,
      issues: convertibleIssues,
      selectedByGroup,
      modifierQuantityById,
    });
    if (applied.appliedModifierIds.length > 0) {
      setSelectedByGroup(applied.selectedByGroup);
      setModifierQuantityById(applied.modifierQuantityById);
      const appliedSet = new Set(applied.appliedModifierIds);
      const issuesToClean = convertibleIssues.filter((issue) => appliedSet.has(issue.modifierId));
      const cleaned = cleanQrNoteForIssues(itemNote, issuesToClean);
      setItemNote(cleaned);
      setDebouncedNote(cleaned);
      const totalPrice = issuesToClean.reduce(
        (sum, issue) => sum + issue.extraPrice * issue.detectedQuantity,
        0,
      );
      notify('qr.noteGuard.convertedToast', {
        variant: 'success',
        vars: {
          itemName: issuesToClean.map((i) => i.modifierName).join(', '),
          price: totalPrice.toLocaleString('vi-VN'),
        },
      });
    }
  };

  const handleRemoveIssueFromNote = (issue: QrItemNoteIssue) => {
    const cleaned = cleanQrNoteAfterConversion(itemNote, issue);
    setItemNote(cleaned);
    setDebouncedNote(cleaned);
  };

  const handleDismissSoftIssue = (issue: QrItemNoteIssue) => {
    const key = `${issue.modifierId}:${issue.clauseIndex}:${issue.detectedQuantity}`;
    setDismissedSoftKeys((prev) => new Set(prev).add(key));
  };

  const handleQuickChipClick = (chip: string) => {
    const next = toggleQuickNoteChipText(itemNote, chip);
    setItemNote(next);
    setDebouncedNote(next);
  };

  const handleSubmit = () => {
    if (!isAllRequiredSelected) return;
    if (liveAnalysis.hasBlockingIssue) {
      setDebouncedNote(itemNote);
      return;
    }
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
        flush
        data-testid="modifier-selector-sheet"
        className="mx-auto w-full max-w-md md:max-w-2xl lg:max-w-3xl h-auto max-h-[90vh] supports-[height:90dvh]:max-h-[90dvh] rounded-t-2xl border-t"
      >
        <SheetHeader className="shrink-0 border-b pl-4 pr-14 pt-1.5 pb-3 text-left sm:pl-5 sm:pr-12 sm:pt-2">
          <SheetTitle className="flex flex-wrap items-baseline gap-2 text-xl font-bold">
            <Flame className="h-5 w-5 text-accent-text self-center shrink-0" />
            <span>{product.name}</span>
            {product.subtitle ? (
              <span className="text-[15px] font-semibold text-muted-foreground">
                ({product.subtitle})
              </span>
            ) : null}
          </SheetTitle>
          <SheetDescription className="text-sm" data-testid="modifier-sheet-description">
            {hasModifierGroups ? (
              <>
                Giá gốc: <strong>{product.price.toLocaleString('vi-VN')} đ</strong> — Tuỳ chỉnh các phần ăn theo sở thích của bạn.
              </>
            ) : (
              <>
                Giá: <strong>{product.price.toLocaleString('vi-VN')} đ</strong> — Chọn số lượng hoặc thêm ghi chú theo ý bạn.
              </>
            )}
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
            const hasAvailableModifiers = group.modifiers.some((m) => m.isAvailable !== false);
            const isMandatoryGroupExhausted =
              !hasAvailableModifiers && (group.allowSubstitution || (!isAutoGroup && group.isRequired));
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
                        'rounded px-2 py-0.5 text-[13px] font-medium tabular-nums',
                        group.isRequired || chosenIds.length > 0
                          ? 'bg-primary/15 text-accent-text'
                          : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
                      )}
                    >
                      {group.maxSelect === 1
                        ? group.isRequired
                          ? 'Bắt buộc chọn 1'
                          : 'Chọn tối đa 1'
                        : chosenIds.length > 0
                          ? `Đã chọn ${chosenIds.length}/${group.maxSelect}`
                          : group.isRequired
                            ? `Bắt buộc · Tối đa ${group.maxSelect}`
                            : `Tối đa ${group.maxSelect}`}
                    </span>
                  )}
                </div>

                {isMandatoryGroupExhausted ? (
                  <div
                    role="alert"
                    data-testid={`modifier-group-exhausted-${group.id}`}
                    className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 py-2 text-xs font-semibold text-rose-700 dark:text-rose-300"
                  >
                    Nhóm "{group.name}" hiện không còn tuỳ chọn nào khả dụng — không thể đặt món.
                  </div>
                ) : null}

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
                            {subInfo.availableSubstitutes.length > 1 ||
                            (!mod.defaultSubstituteName?.trim() &&
                              Array.isArray(mod.allowedSubstituteNames)) ? (
                              <div className="flex flex-wrap gap-1">
                                {!mod.defaultSubstituteName?.trim() &&
                                Array.isArray(mod.allowedSubstituteNames) ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setManualSubstituteByModifierId((prev) => {
                                        const next = { ...prev };
                                        delete next[mod.id];
                                        return next;
                                      })
                                    }
                                    className="min-h-10 2xl:min-h-0 rounded px-2.5 2xl:px-1.5 py-1.5 2xl:py-0.5 text-[11px] 2xl:text-[10px] font-semibold border border-rose-500/40 bg-background text-rose-700 hover:bg-rose-50 dark:text-rose-300 transition-colors"
                                  >
                                    Chỉ bỏ, không đổi
                                  </button>
                                ) : null}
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

                        {group.allowSubstitution &&
                        !isSelected &&
                        subInfo &&
                        !canSubstitute &&
                        subInfo.availableSubstitutes.length > 0 ? (
                          <div className="mx-2.5 mb-2 flex flex-wrap gap-1 border-t border-border/60 pt-1.5">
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
                                className="min-h-10 2xl:min-h-0 rounded px-2.5 2xl:px-1.5 py-1.5 2xl:py-0.5 text-[11px] 2xl:text-[10px] font-semibold border border-border bg-background text-muted-foreground hover:text-foreground transition-colors"
                              >
                                Đổi sang {candidate.name}
                              </button>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}

          <div className="space-y-2">
            <label
              htmlFor="modifier-item-note"
              data-testid="modifier-note-label"
              className="text-[15px] font-bold"
            >
              {noteContext.label}
            </label>

            {activeQuickNoteChips.length > 0 ? (
              <div className="flex flex-wrap gap-1.5" data-testid="qr-quick-note-chips">
                {activeQuickNoteChips.map((chip) => {
                  const isActive = itemNote
                    .split(',')
                    .map((s) => s.trim().toLowerCase())
                    .includes(chip.trim().toLowerCase());
                  return (
                    <button
                      key={chip}
                      type="button"
                      data-testid="qr-quick-note-chip"
                      aria-pressed={isActive}
                      onClick={() => handleQuickChipClick(chip)}
                      className={cn(
                        'min-h-9 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors',
                        isActive
                          ? 'border-primary bg-primary/10 text-accent-text'
                          : 'border-border bg-muted/40 text-muted-foreground hover:bg-muted',
                      )}
                    >
                      {chip}
                    </button>
                  );
                })}
              </div>
            ) : null}

            <textarea
              id="modifier-item-note"
              data-testid="modifier-note-input"
              rows={2}
              maxLength={500}
              placeholder={noteContext.placeholder}
              value={itemNote}
              onChange={(e) => setItemNote(e.target.value)}
              onBlur={() => setDebouncedNote(itemNote)}
              className={cn(
                'flex w-full rounded-xl border bg-background px-3 py-2 text-base sm:text-[15px] focus:outline-none focus:ring-2',
                liveAnalysis.blockingIssues.length > 0
                  ? 'border-amber-500 focus:ring-amber-500/40'
                  : 'border-input focus:ring-ring',
              )}
            />

            {noteGuardConfig.enabled ? (
              <p className="text-xs text-muted-foreground" data-testid="qr-note-helper-hint">
                {resolveMessage(
                  hasModifierGroups
                    ? noteContext.helperMessageKey
                    : noteContext.noModifiersHelperMessageKey,
                ).title}
              </p>
            ) : null}

            {liveAnalysis.blockingIssues.length > 0 ? (
              <div
                role="alert"
                data-testid="qr-note-guard-blocking-card"
                className="space-y-2 rounded-xl border border-amber-400/80 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-700/80 dark:bg-amber-950/35 dark:text-amber-100"
              >
                <div className="flex items-start gap-2 font-semibold">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  <span>{resolveMessage('qr.noteGuard.blockingBannerTitle').title}</span>
                </div>

                {liveAnalysis.hasConflictingSingleSelect ? (
                  <p
                    data-testid="qr-note-guard-conflict-hint"
                    className="text-xs font-medium text-amber-900 dark:text-amber-200"
                  >
                    Bạn đang nhắc nhiều tuỳ chọn trong cùng một nhóm chọn 1 — vui lòng chọn 1 tuỳ chọn phù hợp hoặc xoá bớt khỏi ghi chú.
                  </p>
                ) : null}

                <div className="space-y-2">
                  {liveAnalysis.blockingIssues.map((issue) => {
                    const formattedName = formatModifierLabel(
                      issue.modifierName,
                      issue.detectedQuantity,
                    );
                    const totalExtra = issue.extraPrice * issue.detectedQuantity;
                    return (
                      <div
                        key={`${issue.modifierId}-${issue.clauseIndex}-${issue.removeStart}`}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300/60 bg-background/80 px-2.5 py-2 dark:border-amber-800/60"
                      >
                        <div className="min-w-0 flex-1 text-xs">
                          <span className="font-semibold">{formattedName}</span>{' '}
                          <span className="text-amber-700 dark:text-amber-300">
                            (+{totalExtra.toLocaleString('vi-VN')} đ)
                          </span>
                          {issue.kind === 'BLOCK_OUT_OF_STOCK' ? (
                            <p className="mt-0.5 text-[11px] text-destructive">
                              Mục này hiện đang tạm hết, không thể gọi thêm.
                            </p>
                          ) : issue.kind === 'BLOCK_LIMIT_REACHED' ? (
                            <p className="mt-0.5 text-[11px] text-destructive">
                              Nhóm "{issue.groupName}" đã đạt tối đa {issue.groupMaxSelect} lựa chọn.
                            </p>
                          ) : issue.groupIsSingleSelect ? (
                            <p className="mt-0.5 text-[11px] text-muted-foreground">
                              Nhấn để đổi lựa chọn trong nhóm "{issue.groupName}".
                            </p>
                          ) : null}
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          {issue.kind === 'BLOCK_CONVERT' ? (
                            <Button
                              type="button"
                              size="sm"
                              data-testid="qr-note-guard-convert-btn"
                              onClick={() => handleConvertIssue(issue)}
                              className="h-8 gap-1 bg-amber-600 px-2.5 text-xs font-semibold text-white hover:bg-amber-700"
                            >
                              <PlusCircle className="h-3.5 w-3.5" />
                              {issue.groupIsSingleSelect ? 'Đổi sang' : 'Chọn'} {formattedName}
                            </Button>
                          ) : null}
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            data-testid="qr-note-guard-remove-btn"
                            onClick={() => handleRemoveIssueFromNote(issue)}
                            className="h-8 px-2 text-xs"
                          >
                            <X className="mr-1 h-3 w-3" />
                            Xoá khỏi ghi chú
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {canConvertAllIssues ? (
                  <Button
                    type="button"
                    size="sm"
                    data-testid="qr-note-guard-convert-all-btn"
                    onClick={handleConvertAllIssues}
                    className="h-8 w-full bg-amber-700 text-xs font-semibold text-white hover:bg-amber-800"
                  >
                    <ListChecks className="mr-1.5 h-3.5 w-3.5" />
                    Chuyển tất cả ({convertibleIssues.length} món) vào tuỳ chọn
                  </Button>
                ) : null}
              </div>
            ) : null}

            {activeSoftSuggestions.length > 0 ? (
              <div
                data-testid="qr-note-guard-soft-card"
                className="space-y-2 rounded-xl border border-sky-300/80 bg-sky-50/80 p-3 text-xs text-sky-950 dark:border-sky-800 dark:bg-sky-950/35 dark:text-sky-100"
              >
                {activeSoftSuggestions.map((issue) => {
                  const targetQty = issue.detectedQuantity;
                  const deltaQty = Math.max(1, targetQty - issue.currentSelectedQty);
                  const deltaExtra = issue.extraPrice * deltaQty;
                  const canStepMore = issue.groupAllowQuantity && !issue.limitReached && targetQty > issue.currentSelectedQty;
                  return (
                    <div
                      key={`soft-${issue.modifierId}-${issue.clauseIndex}`}
                      className="flex flex-col gap-2"
                    >
                      <div className="flex items-start gap-2">
                        <Info className="mt-0.5 h-4 w-4 shrink-0 text-sky-600 dark:text-sky-400" />
                        <span>
                          Bạn đã chọn <strong>{issue.modifierName}</strong> (x
                          {issue.currentSelectedQty}).{' '}
                          {canStepMore
                            ? `Nếu muốn gọi lên x${targetQty}, bấm nút bên dưới:`
                            : issue.groupAllowQuantity && issue.limitReached
                              ? `Nhóm "${issue.groupName}" đã chọn đủ tối đa ${issue.groupMaxSelect} phần.`
                              : 'Mỗi tô tối đa 1 lựa chọn này; nếu muốn thêm phần, bạn có thể tăng Số lượng món.'}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 pl-6">
                        {canStepMore ? (
                          <Button
                            type="button"
                            size="sm"
                            data-testid="qr-note-guard-soft-increase-btn"
                            onClick={() => handleConvertIssue({ ...issue, detectedQuantity: targetQty })}
                            className="h-7 bg-sky-600 px-2.5 text-xs font-semibold text-white hover:bg-sky-700"
                          >
                            Tăng lên x{targetQty} (+
                            {deltaExtra.toLocaleString('vi-VN')} đ)
                          </Button>
                        ) : null}
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          data-testid="qr-note-guard-soft-dismiss-btn"
                          onClick={() => handleDismissSoftIssue(issue)}
                          className="h-7 px-2 text-xs text-sky-800 hover:bg-sky-200/60 dark:text-sky-200"
                        >
                          Giữ làm ghi chú chế biến
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : null}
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
            disabled={!isAllRequiredSelected || liveAnalysis.hasBlockingIssue}
            onClick={handleSubmit}
            className="h-12 w-full bg-primary text-[15px] font-bold text-primary-foreground hover:bg-primary/90"
          >
            {confirmLabel ?? 'Thêm vào giỏ'} — {lineTotal.toLocaleString('vi-VN')} đ
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
