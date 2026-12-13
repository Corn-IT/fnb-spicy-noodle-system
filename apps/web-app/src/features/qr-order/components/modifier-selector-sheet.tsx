import {
  analyzeQrItemNote,
  buildProductNoteGuardIndex,
  cleanQrNoteAfterConversion,
  formatModifierLabel,
  normalizeModifierQuantity,
  reconcileQrAutoSelectedModifiers,
  resolveQrNoteProductContext,
  resolveQrQuickNoteChipsForProduct,
  type ModifierGroup,
  type OrderItemModifierSelection,
  type Product,
  type QrAmbiguousCandidate,
  type QrAutoAppliedModifierRecord,
  type QrItemNoteIssue,
} from '@fnb/shared';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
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
  SheetKeyboardDoneButton,
  SheetKeyboardHidden,
  SheetKeyboardScrollSync,
  SheetKeyboardVisible,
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
  const [autoAppliedByModifierId, setAutoAppliedByModifierId] = React.useState<
    Record<number, QrAutoAppliedModifierRecord>
  >({});
  const [manuallyRejectedModifierIds, setManuallyRejectedModifierIds] = React.useState<number[]>([]);
  const noteSectionRef = React.useRef<HTMLDivElement | null>(null);

  const selectionRef = React.useRef({
    selectedByGroup,
    modifierQuantityById,
    autoAppliedByModifierId,
    manuallyRejectedModifierIds,
  });
  selectionRef.current = {
    selectedByGroup,
    modifierQuantityById,
    autoAppliedByModifierId,
    manuallyRejectedModifierIds,
  };

  React.useEffect(() => {
    if (open && product) {
      setQuantity(initialQuantity && initialQuantity > 0 ? initialQuantity : 1);
      let nextSelected: Record<number, number[]>;
      let nextQtyMap: Record<number, number>;
      let nextManualSub: Record<number, number>;
      if (initialModifiers && initialModifiers.length > 0) {
        const hydrated = hydrateModifierSelectionFromExisting(product, initialModifiers);
        nextSelected = hydrated.selectedByGroup;
        nextManualSub = hydrated.manualSubstituteByModifierId;
        nextQtyMap = hydrated.modifierQuantityById;
      } else {
        nextSelected = buildInitialSelectedByGroup(product);
        nextQtyMap = {};
        nextManualSub = {};
      }
      const nextNote = initialItemNote ?? '';
      selectionRef.current = {
        selectedByGroup: nextSelected,
        modifierQuantityById: nextQtyMap,
        autoAppliedByModifierId: {},
        manuallyRejectedModifierIds: [],
      };
      setSelectedByGroup(nextSelected);
      setModifierQuantityById(nextQtyMap);
      setManualSubstituteByModifierId(nextManualSub);
      setAutoAppliedByModifierId({});
      setManuallyRejectedModifierIds([]);
      setItemNote(nextNote);
      setDebouncedNote(nextNote);
      setDismissedSoftKeys(new Set());
    }
  }, [open, product, initialQuantity, initialModifiers, initialItemNote]);

  React.useEffect(() => {
    if (!open || !product) return;
    if (!itemNote.trim()) {
      setDebouncedNote('');
      setDismissedSoftKeys(new Set());
      return;
    }
    const timer = window.setTimeout(() => {
      setDebouncedNote(itemNote);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [open, product, itemNote]);

  const noteGuardIndex = React.useMemo(
    () => (product ? buildProductNoteGuardIndex(product, noteGuardConfig.customSynonyms) : null),
    [product, noteGuardConfig.customSynonyms],
  );

  const syncAutoSelectionForNote = React.useCallback(
    (targetNote: string, overrideRejectedIds?: readonly number[]) => {
      if (!product || !noteGuardIndex) return null;
      const snap = selectionRef.current;
      const result = reconcileQrAutoSelectedModifiers({
        product,
        index: noteGuardIndex,
        itemNote: targetNote,
        selectedByGroup: snap.selectedByGroup,
        modifierQuantityById: snap.modifierQuantityById,
        prevAutoAppliedByModifierId: snap.autoAppliedByModifierId,
        manuallyRejectedModifierIds: overrideRejectedIds ?? snap.manuallyRejectedModifierIds,
        config: noteGuardConfig,
      });
      selectionRef.current = {
        selectedByGroup: result.selectedByGroup,
        modifierQuantityById: result.modifierQuantityById,
        autoAppliedByModifierId: result.autoAppliedByModifierId,
        manuallyRejectedModifierIds: result.manuallyRejectedModifierIds,
      };
      setSelectedByGroup(result.selectedByGroup);
      setModifierQuantityById(result.modifierQuantityById);
      setAutoAppliedByModifierId(result.autoAppliedByModifierId);
      setManuallyRejectedModifierIds(result.manuallyRejectedModifierIds);
      return result;
    },
    [product, noteGuardIndex, noteGuardConfig],
  );

  React.useEffect(() => {
    if (!open || !product || !noteGuardIndex) return;
    syncAutoSelectionForNote(debouncedNote);
  }, [open, product, noteGuardIndex, debouncedNote, syncAutoSelectionForNote]);

  const noteContext = React.useMemo(
    () => resolveQrNoteProductContext(product),
    [product],
  );

  const activeQuickNoteChips = React.useMemo(
    () => resolveQrQuickNoteChipsForProduct(product, noteGuardConfig),
    [product, noteGuardConfig],
  );

  const uiAnalysis = React.useMemo(() => {
    if (!product || !noteGuardIndex) {
      return {
        blockingIssues: [] as QrItemNoteIssue[],
        softSuggestions: [] as QrItemNoteIssue[],
        posReviewFlags: [],
        hasBlockingIssue: false,
        hasConflictingSingleSelect: false,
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
  const autoSelectedItems = Object.values(autoAppliedByModifierId);
  const manuallyRejectedSet = new Set(manuallyRejectedModifierIds);

  const commitManualSelectionState = (
    nextSelected: Record<number, number[]>,
    nextQtyMap: Record<number, number>,
    nextAutoMap: Record<number, QrAutoAppliedModifierRecord>,
    nextRejectedIds: number[],
  ) => {
    selectionRef.current = {
      selectedByGroup: nextSelected,
      modifierQuantityById: nextQtyMap,
      autoAppliedByModifierId: nextAutoMap,
      manuallyRejectedModifierIds: nextRejectedIds,
    };
    setSelectedByGroup(nextSelected);
    setModifierQuantityById(nextQtyMap);
    setAutoAppliedByModifierId(nextAutoMap);
    setManuallyRejectedModifierIds(nextRejectedIds);
  };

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
    const nextChosen = result.selectedByGroup[group.id] ?? [];
    const nextAutoMap = { ...autoAppliedByModifierId };
    const nextRejectedSet = new Set(manuallyRejectedModifierIds);

    for (const [idStr, record] of Object.entries(nextAutoMap)) {
      const id = Number(idStr);
      if (record.groupId === group.id && !nextChosen.includes(id)) {
        delete nextAutoMap[id];
        nextRejectedSet.add(id);
      }
    }
    if (nextChosen.includes(modifierId)) {
      nextRejectedSet.delete(modifierId);
    }

    commitManualSelectionState(
      result.selectedByGroup,
      result.modifierQuantityById,
      nextAutoMap,
      [...nextRejectedSet],
    );
  };

  const handleStepModifierQuantity = (group: ModifierGroup, modifierId: number, delta: number) => {
    const result = stepModifierOptionQuantity({
      group,
      modifierId,
      delta,
      selectedByGroup,
      modifierQuantityById,
    });
    const nextChosen = result.selectedByGroup[group.id] ?? [];
    const nextQty = nextChosen.includes(modifierId)
      ? (result.modifierQuantityById[modifierId] ?? 1)
      : 0;
    const nextAutoMap = { ...autoAppliedByModifierId };
    const nextRejectedSet = new Set(manuallyRejectedModifierIds);

    const record = nextAutoMap[modifierId];
    if (delta < 0 && record && (nextQty === 0 || nextQty < record.addedQty)) {
      delete nextAutoMap[modifierId];
      nextRejectedSet.add(modifierId);
    } else if (delta > 0 && nextChosen.includes(modifierId)) {
      nextRejectedSet.delete(modifierId);
    }

    commitManualSelectionState(
      result.selectedByGroup,
      result.modifierQuantityById,
      nextAutoMap,
      [...nextRejectedSet],
    );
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

  const convertibleIssues = uiAnalysis.blockingIssues.filter(
    (issue) => issue.kind === 'BLOCK_CONVERT',
  );
  const canConvertAllIssues =
    convertibleIssues.length >= 2 && !uiAnalysis.hasConflictingSingleSelect;
  const activeSoftSuggestions = uiAnalysis.softSuggestions.filter((issue) => {
    const key = `${issue.modifierId}:${issue.clauseIndex}:${issue.detectedQuantity}`;
    return !dismissedSoftKeys.has(key);
  });

  const handleUndoAutoSelected = (modifierId: number) => {
    const record = autoAppliedByModifierId[modifierId];
    if (!record) return;
    const nextSelected: Record<number, number[]> = { ...selectedByGroup };
    const nextQtyMap: Record<number, number> = { ...modifierQuantityById };
    const group = product.modifierGroups.find((g) => g.id === record.groupId);
    const chosen = nextSelected[record.groupId] ?? [];

    if (record.groupIsSingleSelect) {
      nextSelected[record.groupId] =
        record.previousSingleSelectId != null ? [record.previousSingleSelectId] : [];
      delete nextQtyMap[modifierId];
    } else if (group?.allowQuantity) {
      const remaining = normalizeModifierQuantity(nextQtyMap[modifierId]) - record.addedQty;
      if (remaining <= 0) {
        nextSelected[record.groupId] = chosen.filter((id) => id !== modifierId);
        delete nextQtyMap[modifierId];
      } else {
        nextQtyMap[modifierId] = remaining;
      }
    } else {
      nextSelected[record.groupId] = chosen.filter((id) => id !== modifierId);
      delete nextQtyMap[modifierId];
    }

    const nextAutoMap = { ...autoAppliedByModifierId };
    delete nextAutoMap[modifierId];
    const nextRejectedIds = [...new Set([...manuallyRejectedModifierIds, modifierId])];
    commitManualSelectionState(nextSelected, nextQtyMap, nextAutoMap, nextRejectedIds);
  };

  const handleConvertIssue = (issue: QrItemNoteIssue) => {
    const nextRejectedIds = manuallyRejectedModifierIds.filter((id) => id !== issue.modifierId);
    const prevSingleId = selectedByGroup[issue.groupId]?.[0] ?? null;
    const applied = applyQrNoteIssuesToSelections({
      product,
      issues: [issue],
      selectedByGroup,
      modifierQuantityById,
    });
    if (applied.appliedModifierIds.length > 0) {
      const nextAutoMap = { ...autoAppliedByModifierId };
      const existingRecord = nextAutoMap[issue.modifierId];
      const deltaAdded =
        issue.kind === 'SOFT_INCREASE_QTY'
          ? Math.max(1, issue.detectedQuantity - issue.currentSelectedQty)
          : Math.max(1, issue.detectedQuantity);
      nextAutoMap[issue.modifierId] = {
        groupId: issue.groupId,
        modifierId: issue.modifierId,
        modifierName: issue.modifierName,
        extraPrice: issue.extraPrice,
        addedQty: existingRecord ? existingRecord.addedQty + deltaAdded : deltaAdded,
        groupIsSingleSelect: issue.groupIsSingleSelect,
        previousSingleSelectId: issue.groupIsSingleSelect
          ? (existingRecord?.previousSingleSelectId ?? prevSingleId)
          : null,
      };
      commitManualSelectionState(
        applied.selectedByGroup,
        applied.modifierQuantityById,
        nextAutoMap,
        nextRejectedIds,
      );
      setDebouncedNote(itemNote);
    }
  };

  const handleSelectAmbiguousCandidate = (
    issue: QrItemNoteIssue,
    candidate: QrAmbiguousCandidate,
  ) => {
    const syntheticIssue: QrItemNoteIssue = {
      ...issue,
      kind: 'BLOCK_CONVERT',
      groupId: candidate.groupId,
      groupName: candidate.groupName,
      groupIsSingleSelect: candidate.groupIsSingleSelect,
      groupAllowQuantity: candidate.groupAllowQuantity,
      groupMaxSelect: candidate.groupMaxSelect,
      modifierId: candidate.modifierId,
      modifierName: candidate.modifierName,
      extraPrice: candidate.extraPrice,
    };
    const nextRejectedIds = manuallyRejectedModifierIds.filter(
      (id) => id !== candidate.modifierId,
    );
    const applied = applyQrNoteIssuesToSelections({
      product,
      issues: [syntheticIssue],
      selectedByGroup,
      modifierQuantityById,
    });
    if (applied.appliedModifierIds.length > 0) {
      commitManualSelectionState(
        applied.selectedByGroup,
        applied.modifierQuantityById,
        autoAppliedByModifierId,
        nextRejectedIds,
      );
      setDebouncedNote(itemNote);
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
      const appliedSet = new Set(applied.appliedModifierIds);
      const nextRejectedIds = manuallyRejectedModifierIds.filter((id) => !appliedSet.has(id));
      const nextAutoMap = { ...autoAppliedByModifierId };
      for (const issue of convertibleIssues) {
        if (!appliedSet.has(issue.modifierId)) continue;
        nextAutoMap[issue.modifierId] = {
          groupId: issue.groupId,
          modifierId: issue.modifierId,
          modifierName: issue.modifierName,
          extraPrice: issue.extraPrice,
          addedQty: Math.max(1, issue.detectedQuantity),
          groupIsSingleSelect: issue.groupIsSingleSelect,
          previousSingleSelectId: issue.groupIsSingleSelect
            ? (selectedByGroup[issue.groupId]?.[0] ?? null)
            : null,
        };
      }
      commitManualSelectionState(
        applied.selectedByGroup,
        applied.modifierQuantityById,
        nextAutoMap,
        nextRejectedIds,
      );
      setDebouncedNote(itemNote);
    }
  };

  const handleRemoveIssueFromNote = (issue: QrItemNoteIssue) => {
    const cleaned = cleanQrNoteAfterConversion(itemNote, issue);
    const nextRejectedIds =
      issue.modifierId > 0
        ? manuallyRejectedModifierIds.filter((id) => id !== issue.modifierId)
        : manuallyRejectedModifierIds;
    setManuallyRejectedModifierIds(nextRejectedIds);
    selectionRef.current = {
      ...selectionRef.current,
      manuallyRejectedModifierIds: nextRejectedIds,
    };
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
    if (itemNote !== debouncedNote) {
      const reconciled = syncAutoSelectionForNote(itemNote);
      setDebouncedNote(itemNote);
      if (reconciled && (reconciled.selectionChanged || reconciled.analysis.hasBlockingIssue)) {
        return;
      }
    }
    if (uiAnalysis.hasBlockingIssue) {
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
        <SheetKeyboardScrollSync
          targetRef={noteSectionRef}
          scrollOnClose={autoSelectedItems.length > 0 || uiAnalysis.blockingIssues.length > 0}
        />
        <SheetHeader flush={false} className="max-h-[calc(42dvh/var(--page-zoom,1))] shrink-0 overflow-y-auto overscroll-contain border-b [@media(max-height:360px)]:max-h-[calc(28dvh/var(--page-zoom,1))] pl-4 pr-14 pt-1.5 pb-3 text-left sm:pl-5 sm:pr-12 sm:pt-2">
          <SheetTitle className="flex flex-wrap items-baseline gap-2 text-xl font-bold">
            <Flame className="h-5 w-5 text-accent-text self-center shrink-0" />
            <span className="min-w-0 [overflow-wrap:anywhere]">{product.name}</span>
            {product.subtitle ? (
              <span className="text-[15px] font-semibold text-muted-foreground">
                ({product.subtitle})
              </span>
            ) : null}
            <SheetKeyboardVisible>
              <span
                data-testid="modifier-keyboard-header-price"
                className="rounded-full bg-primary/15 px-2.5 py-0.5 text-xs font-bold text-accent-text tabular-nums"
              >
                {lineTotal.toLocaleString('vi-VN')} đ
              </span>
            </SheetKeyboardVisible>
          </SheetTitle>
          <SheetDescription hideOnKeyboard className="text-sm" data-testid="modifier-sheet-description">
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

                <div className="grid grid-cols-1 min-[340px]:grid-cols-2 gap-2 sm:grid-cols-3">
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
                          <div className="flex min-w-0 flex-1 items-center gap-1.5">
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
                            <div className="min-w-0 flex-1 overflow-hidden">
                              <span
                                className={cn(
                                  'block break-words font-bold leading-snug',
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

          <div ref={noteSectionRef} className="space-y-2 scroll-mt-2 scroll-mb-2">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="modifier-item-note"
                data-testid="modifier-note-label"
                className="text-[15px] font-bold"
              >
                {noteContext.label}
              </label>
              <SheetKeyboardDoneButton testId="qr-note-keyboard-done-btn" />
            </div>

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
                uiAnalysis.blockingIssues.length > 0
                  ? 'border-amber-500 focus:ring-amber-500/40'
                  : autoSelectedItems.length > 0
                    ? 'border-emerald-500 focus:ring-emerald-500/35'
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

            {autoSelectedItems.length > 0 ? (
              <div
                role="status"
                data-testid="qr-note-guard-auto-selected-card"
                className="space-y-2 rounded-xl border border-emerald-400/70 bg-emerald-50/90 p-3 text-xs text-emerald-950 dark:border-emerald-700/70 dark:bg-emerald-950/35 dark:text-emerald-100"
              >
                <div className="flex items-start gap-2 font-semibold">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  <div className="min-w-0 flex-1">
                    <p>
                      {resolveMessage('qr.noteGuard.autoSelectedBannerTitle', {
                        price: autoSelectedItems
                          .reduce((sum, item) => sum + item.extraPrice * item.addedQty, 0)
                          .toLocaleString('vi-VN'),
                      }).title}
                    </p>
                    <p className="mt-0.5 text-[11px] font-normal text-emerald-900/80 dark:text-emerald-200/80">
                      Ghi chú của bạn vẫn được giữ nguyên; giá bên dưới đã tự động cập nhật.
                    </p>
                  </div>
                </div>

                <div className="space-y-1.5">
                  {autoSelectedItems.map((item) => {
                    const label = formatModifierLabel(item.modifierName, item.addedQty);
                    const totalExtra = item.extraPrice * item.addedQty;
                    return (
                      <div
                        key={`auto-${item.modifierId}`}
                        className="flex flex-col gap-1.5 min-[420px]:flex-row min-[420px]:items-center min-[420px]:justify-between rounded-lg border border-emerald-300/60 bg-background/85 px-2.5 py-2 dark:border-emerald-800/60"
                      >
                        <div className="w-full min-[420px]:min-w-0 min-[420px]:flex-1 break-words text-xs">
                          <span className="font-semibold">{label}</span>{' '}
                          <span className="text-emerald-700 dark:text-emerald-300">
                            (+{totalExtra.toLocaleString('vi-VN')} đ)
                          </span>
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          data-testid="qr-note-guard-auto-undo-btn"
                          onClick={() => handleUndoAutoSelected(item.modifierId)}
                          className="h-auto min-h-8 w-full min-[420px]:w-auto shrink-0 whitespace-normal px-2.5 py-1 text-xs"
                        >
                          Bỏ chọn
                        </Button>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}

            {uiAnalysis.blockingIssues.length > 0 ? (
              <div
                role="alert"
                data-testid="qr-note-guard-blocking-card"
                className="space-y-2 rounded-xl border border-amber-400/80 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-700/80 dark:bg-amber-950/35 dark:text-amber-100"
              >
                <div className="flex items-start gap-2 font-semibold">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  <span className="min-w-0 flex-1 break-words">
                    {resolveMessage('qr.noteGuard.blockingBannerTitle').title}
                  </span>
                </div>

                {uiAnalysis.hasConflictingSingleSelect ? (
                  <p
                    data-testid="qr-note-guard-conflict-hint"
                    className="text-xs font-medium text-amber-900 dark:text-amber-200"
                  >
                    Bạn đang nhắc nhiều tuỳ chọn trong cùng một nhóm chọn 1 — vui lòng chọn 1 tuỳ chọn phù hợp hoặc xoá bớt khỏi ghi chú.
                  </p>
                ) : null}

                <div className="space-y-2">
                  {uiAnalysis.blockingIssues.map((issue) => {
                    const formattedName = formatModifierLabel(
                      issue.modifierName,
                      issue.detectedQuantity,
                    );
                    const totalExtra = issue.extraPrice * issue.detectedQuantity;
                    const wasManuallyRejected =
                      issue.modifierId > 0 && manuallyRejectedSet.has(issue.modifierId);
                    const availableAmbiguousCandidates =
                      issue.kind === 'BLOCK_AMBIGUOUS'
                        ? (issue.ambiguousCandidates ?? []).filter((c) => c.isAvailable)
                        : [];

                    return (
                      <div
                        key={`${issue.kind}-${issue.modifierId}-${issue.clauseIndex}-${issue.removeStart}`}
                        className="flex flex-col gap-2 rounded-lg border border-amber-300/60 bg-background/85 p-2.5 dark:border-amber-800/60"
                      >
                        <div className="w-full min-w-0 break-words text-xs">
                          <span className="font-semibold">{formattedName}</span>
                          {issue.kind !== 'BLOCK_AMBIGUOUS' ? (
                            <>
                              {' '}
                              <span className="text-amber-700 dark:text-amber-300">
                                (+{totalExtra.toLocaleString('vi-VN')} đ)
                              </span>
                            </>
                          ) : null}
                          {issue.kind === 'BLOCK_OUT_OF_STOCK' ? (
                            <p className="mt-0.5 text-[11px] text-destructive">
                              Mục này hiện đang tạm hết, không thể gọi thêm.
                            </p>
                          ) : issue.kind === 'BLOCK_LIMIT_REACHED' ? (
                            <p className="mt-0.5 text-[11px] text-destructive">
                              Nhóm "{issue.groupName}" đã đạt tối đa {issue.groupMaxSelect} lựa chọn.
                            </p>
                          ) : issue.kind === 'BLOCK_AMBIGUOUS' ? (
                            <p className="mt-0.5 text-[11px] text-muted-foreground">
                              {resolveMessage('qr.noteGuard.ambiguousPrompt', {
                                keyword: issue.modifierName,
                              }).title}
                            </p>
                          ) : wasManuallyRejected ? (
                            <p className="mt-0.5 text-[11px] text-amber-800 dark:text-amber-300">
                              {resolveMessage('qr.noteGuard.manualUncheckWarning', {
                                itemName: formattedName,
                              }).title}
                            </p>
                          ) : issue.groupIsSingleSelect ? (
                            <p className="mt-0.5 text-[11px] text-muted-foreground">
                              Nhấn để đổi lựa chọn trong nhóm "{issue.groupName}".
                            </p>
                          ) : null}
                        </div>

                        <div className="flex w-full flex-col gap-1.5 min-[420px]:flex-row min-[420px]:flex-wrap">
                          {issue.kind === 'BLOCK_AMBIGUOUS'
                            ? availableAmbiguousCandidates.map((cand) => {
                                const candLabel = formatModifierLabel(
                                  cand.modifierName,
                                  issue.detectedQuantity,
                                );
                                const candExtra = cand.extraPrice * issue.detectedQuantity;
                                return (
                                  <Button
                                    key={`amb-${cand.modifierId}`}
                                    type="button"
                                    size="sm"
                                    data-testid="qr-note-guard-disambiguate-btn"
                                    onClick={() => handleSelectAmbiguousCandidate(issue, cand)}
                                    className="h-auto min-h-9 w-full min-[420px]:w-auto gap-1 whitespace-normal bg-amber-600 px-2.5 py-1.5 text-center text-xs font-semibold leading-snug text-white hover:bg-amber-700"
                                  >
                                    <PlusCircle className="h-3.5 w-3.5 shrink-0" />
                                    <span>
                                      Chọn {candLabel} (+{candExtra.toLocaleString('vi-VN')} đ)
                                    </span>
                                  </Button>
                                );
                              })
                            : issue.kind === 'BLOCK_CONVERT' ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  data-testid="qr-note-guard-convert-btn"
                                  onClick={() => handleConvertIssue(issue)}
                                  className="h-auto min-h-9 w-full min-[420px]:w-auto gap-1 whitespace-normal bg-amber-600 px-2.5 py-1.5 text-center text-xs font-semibold leading-snug text-white hover:bg-amber-700"
                                >
                                  <PlusCircle className="h-3.5 w-3.5 shrink-0" />
                                  <span>
                                    {wasManuallyRejected
                                      ? 'Chọn lại'
                                      : issue.groupIsSingleSelect
                                        ? 'Đổi sang'
                                        : 'Chọn'}{' '}
                                    {formattedName}
                                  </span>
                                </Button>
                              ) : null}
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            data-testid="qr-note-guard-remove-btn"
                            onClick={() => handleRemoveIssueFromNote(issue)}
                            className="h-auto min-h-9 w-full min-[420px]:w-auto gap-1 whitespace-normal px-2.5 py-1.5 text-center text-xs leading-snug"
                          >
                            <X className="h-3 w-3 shrink-0" />
                            <span>Xoá khỏi ghi chú</span>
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
                    className="h-auto min-h-9 w-full whitespace-normal bg-amber-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-800"
                  >
                    <ListChecks className="mr-1.5 h-3.5 w-3.5 shrink-0" />
                    <span>Chọn lại tất cả ({convertibleIssues.length} món)</span>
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
                  const canStepMore =
                    issue.groupAllowQuantity &&
                    !issue.limitReached &&
                    targetQty > issue.currentSelectedQty;
                  return (
                    <div
                      key={`soft-${issue.modifierId}-${issue.clauseIndex}`}
                      className="flex flex-col gap-2"
                    >
                      <div className="flex items-start gap-2">
                        <Info className="mt-0.5 h-4 w-4 shrink-0 text-sky-600 dark:text-sky-400" />
                        <span className="min-w-0 flex-1 break-words">
                          Bạn đã chọn <strong>{issue.modifierName}</strong> (x
                          {issue.currentSelectedQty}).{' '}
                          {canStepMore
                            ? `Nếu muốn gọi lên x${targetQty}, bấm nút bên dưới:`
                            : issue.groupAllowQuantity && issue.limitReached
                              ? `Nhóm "${issue.groupName}" đã chọn đủ tối đa ${issue.groupMaxSelect} phần.`
                              : 'Mỗi tô tối đa 1 lựa chọn này; nếu muốn thêm phần, bạn có thể tăng Số lượng món.'}
                        </span>
                      </div>
                      <div className="flex w-full flex-col gap-1.5 min-[420px]:flex-row min-[420px]:flex-wrap min-[420px]:pl-6">
                        {canStepMore ? (
                          <Button
                            type="button"
                            size="sm"
                            data-testid="qr-note-guard-soft-increase-btn"
                            onClick={() => handleConvertIssue({ ...issue, detectedQuantity: targetQty })}
                            className="h-auto min-h-8 w-full min-[420px]:w-auto whitespace-normal bg-sky-600 px-2.5 py-1 text-center text-xs font-semibold text-white hover:bg-sky-700"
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
                          className="h-auto min-h-8 w-full min-[420px]:w-auto whitespace-normal px-2.5 py-1 text-center text-xs text-sky-800 hover:bg-sky-200/60 dark:text-sky-200"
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

          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 rounded-lg border bg-muted/30 p-2 min-[360px]:p-3">
            <span className="text-[15px] font-medium">Số lượng</span>
            <div className="flex shrink-0 items-center gap-1 min-[360px]:gap-3">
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

        <SheetKeyboardHidden>
          <SheetFooter className="shrink-0 border-t bg-background/95 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom),var(--app-toolbar-padding))] sm:px-5 [@media(max-height:360px)]:px-2 [@media(max-height:360px)]:pt-1.5 [@media(max-height:360px)]:pb-[max(0.25rem,env(safe-area-inset-bottom),var(--app-toolbar-padding))]">
            <Button
              type="button"
              data-testid="confirm-modifier-btn"
              disabled={!isAllRequiredSelected || uiAnalysis.hasBlockingIssue}
              onClick={handleSubmit}
              className="h-auto min-h-12 w-full whitespace-normal bg-primary px-4 py-2 text-[15px] font-bold leading-snug text-primary-foreground hover:bg-primary/90 [@media(max-height:360px)]:min-h-10 [@media(max-height:360px)]:px-2 [@media(max-height:360px)]:py-1 [@media(max-height:360px)]:text-xs"
            >
              {confirmLabel ?? 'Thêm vào giỏ'} — {lineTotal.toLocaleString('vi-VN')} đ
            </Button>
          </SheetFooter>
        </SheetKeyboardHidden>
      </SheetContent>
    </Sheet>
  );
}
