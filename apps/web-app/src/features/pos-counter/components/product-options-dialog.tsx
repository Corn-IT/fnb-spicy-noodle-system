import {
  normalizeModifierQuantity,
  resolveQrNoteProductContext,
  resolveQrQuickNoteChipsForProduct,
  type ModifierGroup,
  type Product,
} from '@fnb/shared';
import { Check, Flame, Minus, Plus, RefreshCw } from 'lucide-react';
import * as React from 'react';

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
import { useAppMessages } from '@/hooks/use-app-messages';
import { useStoreSettings } from '@/hooks/use-store-settings';
import {
  buildInitialSelectedByGroup,
  computeOrderModifiersPayload,
  getGroupSelectedQuantityTotal,
  getSubstitutionHintText,
  isProductModifierSelectionValid,
  resolveSubstituteForUncheckedModifier,
  stepModifierOptionQuantity,
  toggleModifierOptionSelection,
  toggleQuickNoteChipText,
} from '@/lib/modifier-selection';
import { cn } from '@/utils/cn';

import type { PosMenuSelectedItem } from './pos-menu-types';

export interface ProductOptionsDialogInitialValue {
  quantity: number;
  selectedByGroup: Record<number, number[]>;
  manualSubstituteByModifierId: Record<number, number>;
  modifierQuantityById?: Record<number, number>;
  itemNote?: string;
  isTakeaway?: boolean;
}

export interface ProductOptionsDialogProps {
  product: Product | null;
  mode?: 'create' | 'edit';
  editInstanceKey?: string;
  initialValue?: ProductOptionsDialogInitialValue;
  showTakeawayToggle?: boolean;
  defaultIsTakeaway?: boolean;
  isSubmitting?: boolean;
  onClose: () => void;
  onConfirm: (item: PosMenuSelectedItem) => void | Promise<void>;
}

/**
 * Modal chọn tuỳ chọn (topping, cấp độ, món thay thế), ghi chú và số lượng cho 1 món.
 * Dùng chung cho màn POS chuột và màn POS cảm ứng (cả chế độ thêm mới và chỉnh sửa món chưa in bếp).
 */
export function ProductOptionsDialog({
  product,
  mode = 'create',
  editInstanceKey,
  initialValue,
  showTakeawayToggle = false,
  defaultIsTakeaway = false,
  isSubmitting = false,
  onClose,
  onConfirm,
}: ProductOptionsDialogProps) {
  return (
    <Dialog
      open={Boolean(product)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        flush
        data-testid="pos-modifier-modal"
        className="max-h-[90dvh] sm:max-h-[86vh] w-[calc(100vw-1.5rem)] sm:max-w-2xl lg:max-w-3xl"
      >
        {product ? (
          <ProductOptionsForm
            key={`${product.id}-${mode}-${editInstanceKey ?? 'new'}`}
            product={product}
            mode={mode}
            initialValue={initialValue}
            showTakeawayToggle={showTakeawayToggle}
            defaultIsTakeaway={defaultIsTakeaway}
            isSubmitting={isSubmitting}
            onClose={onClose}
            onConfirm={onConfirm}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

interface ProductOptionsFormProps {
  product: Product;
  mode: 'create' | 'edit';
  initialValue?: ProductOptionsDialogInitialValue;
  showTakeawayToggle: boolean;
  defaultIsTakeaway: boolean;
  isSubmitting: boolean;
  onClose: () => void;
  onConfirm: (item: PosMenuSelectedItem) => void | Promise<void>;
}

function ProductOptionsForm({
  product,
  mode,
  initialValue,
  showTakeawayToggle,
  defaultIsTakeaway,
  isSubmitting,
  onClose,
  onConfirm,
}: ProductOptionsFormProps) {
  const { notify } = useAppMessages();
  const { settings } = useStoreSettings();
  const [quantity, setQuantity] = React.useState(() => Math.max(1, initialValue?.quantity ?? 1));
  const [isTakeaway, setIsTakeaway] = React.useState(
    () => initialValue?.isTakeaway ?? defaultIsTakeaway,
  );
  const [selectedByGroup, setSelectedByGroup] = React.useState<Record<number, number[]>>(() =>
    initialValue ? { ...initialValue.selectedByGroup } : buildInitialSelectedByGroup(product),
  );
  const [modifierQuantityById, setModifierQuantityById] = React.useState<Record<number, number>>(
    () => (initialValue?.modifierQuantityById ? { ...initialValue.modifierQuantityById } : {}),
  );
  const [manualSubstituteByModifierId, setManualSubstituteByModifierId] = React.useState<
    Record<number, number>
  >(() => (initialValue ? { ...initialValue.manualSubstituteByModifierId } : {}));
  const [itemNote, setItemNote] = React.useState(() => initialValue?.itemNote ?? '');

  const noteContext = React.useMemo(() => resolveQrNoteProductContext(product), [product]);
  const quickNoteChips = React.useMemo(
    () => resolveQrQuickNoteChipsForProduct(product, settings.qr.noteGuard),
    [product, settings.qr.noteGuard],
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

  const isValid = isProductModifierSelectionValid(
    product,
    selectedByGroup,
    modifierQuantityById,
  );

  const computedPayload = React.useMemo(
    () =>
      computeOrderModifiersPayload(
        product,
        selectedByGroup,
        manualSubstituteByModifierId,
        modifierQuantityById,
      ),
    [product, selectedByGroup, manualSubstituteByModifierId, modifierQuantityById],
  );

  const handleConfirm = async () => {
    if (!isValid || isSubmitting) return;
    try {
      await onConfirm({
        productId: product.id,
        name: product.name,
        quantity,
        unitPrice: product.price + computedPayload.extraPrice,
        modifiers: computedPayload.modifiers,
        modifierLabels: computedPayload.modifierLabels,
        itemNote: itemNote.trim() ? itemNote.trim() : undefined,
        ...(showTakeawayToggle ? { isTakeaway } : {}),
      });
      onClose();
    } catch {
      // Lỗi mutation đã được xử lý thông báo ở hook workspace; giữ modal để người dùng điều chỉnh.
    }
  };

  return (
    <>
      <DialogHeader flush>
        <DialogTitle className="flex flex-wrap items-baseline gap-2 text-base sm:text-lg font-bold touch-ui:text-xl">
          <Flame className="h-5 w-5 text-accent-text shrink-0 self-center" />
          <span>{product.name}</span>
          {product.subtitle ? (
            <span
              data-testid="pos-modal-product-subtitle"
              className="text-sm font-semibold text-muted-foreground"
            >
              ({product.subtitle})
            </span>
          ) : null}
          {mode === 'edit' ? (
            <Badge variant="secondary" data-testid="pos-modal-edit-badge" className="text-[10px] self-center">
              Chỉnh sửa món
            </Badge>
          ) : null}
        </DialogTitle>
        <DialogDescription className="text-xs text-muted-foreground mt-0.5 flex items-center justify-between touch-ui:text-sm">
          <span>
            Đơn giá gốc: <strong>{product.price.toLocaleString('vi-VN')} đ</strong>
          </span>
          {computedPayload.extraPrice > 0 ? (
            <span className="font-bold text-price">
              + Tuỳ chọn thêm: +{computedPayload.extraPrice.toLocaleString('vi-VN')} đ
            </span>
          ) : null}
        </DialogDescription>
      </DialogHeader>

      <DialogBody className="space-y-3.5">
        {product.modifierGroups.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border/70 bg-muted/20 px-3 py-2.5 text-xs text-muted-foreground">
            Món này chưa cấu hình tuỳ chọn thêm. Bạn có thể chỉnh số lượng hoặc ghi chú bếp bên dưới.
          </p>
        ) : null}
        {product.modifierGroups.map((group) => {
          const chosenIds = selectedByGroup[group.id] ?? [];
          const isAutoGroup = Boolean(group.isAutoSelect || group.allowSubstitution);
          const hasAvailableModifiers = group.modifiers.some((m) => m.isAvailable !== false);
          const isMandatoryGroupExhausted =
            !hasAvailableModifiers && (group.allowSubstitution || (!isAutoGroup && group.isRequired));
          const groupTotalQty = getGroupSelectedQuantityTotal(
            group,
            chosenIds,
            modifierQuantityById,
          );
          const isGroupAtLimit = Boolean(group.allowQuantity && groupTotalQty >= group.maxSelect);

          return (
            <div
              key={group.id}
              className="space-y-2 rounded-xl border border-border/70 bg-muted/15 p-3"
              data-testid={`pos-mod-group-${group.id}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-1">
                <span className="text-xs sm:text-sm font-bold text-foreground touch-ui:text-base">
                  {group.name}
                </span>
                <div className="flex items-center gap-1.5">
                  {group.allowSubstitution ? (
                    <Badge
                      variant="outline"
                      className="text-[10px] font-semibold border-blue-500/40 text-blue-700 dark:text-blue-300 touch-ui:text-xs"
                    >
                      Bỏ tích tự động đổi sang món còn lại
                    </Badge>
                  ) : isAutoGroup ? (
                    <Badge
                      variant="outline"
                      className="text-[10px] font-semibold border-emerald-500/40 text-emerald-700 dark:text-emerald-300 touch-ui:text-xs"
                    >
                      Mặc định tích sẵn (Bỏ tích nếu khách không ăn)
                    </Badge>
                  ) : group.allowQuantity ? (
                    <Badge
                      variant={groupTotalQty > 0 ? 'default' : 'secondary'}
                      data-testid={`pos-mod-group-count-${group.id}`}
                      className="text-[10px] font-semibold tabular-nums touch-ui:text-xs"
                    >
                      {groupTotalQty > 0
                        ? `Đã chọn ${groupTotalQty}/${group.maxSelect}`
                        : group.isRequired
                          ? `Bắt buộc · Tối đa ${group.maxSelect} phần`
                          : `Tối đa ${group.maxSelect} phần`}
                    </Badge>
                  ) : (
                    <Badge
                      variant={group.isRequired || chosenIds.length > 0 ? 'default' : 'secondary'}
                      className="text-[10px] font-semibold tabular-nums touch-ui:text-xs"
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
                    </Badge>
                  )}
                </div>
              </div>

              {isMandatoryGroupExhausted ? (
                <div
                  role="alert"
                  data-testid={`pos-mod-group-exhausted-${group.id}`}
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
                        'flex flex-col justify-between rounded-xl border p-2.5 text-left transition-all',
                        isOutOfStock
                          ? canSubstitute
                            ? 'border-amber-500/60 bg-amber-500/10 text-foreground'
                            : 'border-dashed border-border/80 bg-muted/50 text-muted-foreground opacity-85'
                          : isSelected
                            ? 'border-primary bg-primary/10 text-accent-text shadow-2xs'
                            : canSubstitute
                              ? 'border-amber-500/60 bg-amber-500/10 text-foreground'
                              : isAutoGroup
                                ? 'border-dashed border-border bg-muted/40 text-muted-foreground'
                                : 'border-border bg-card hover:bg-muted/50',
                      )}
                    >
                      <button
                        type="button"
                        data-testid={`pos-mod-option-${mod.id}`}
                        disabled={isOutOfStock || isLockedByLimit}
                        aria-disabled={isOutOfStock || isLockedByLimit}
                        aria-pressed={isSelected}
                        onClick={() => handleToggleModifier(group, mod.id)}
                        className={cn(
                          'flex min-h-10 2xl:min-h-0 w-full items-center 2xl:items-start justify-between gap-2 text-left touch-ui:min-h-11 touch-ui:items-center',
                          (isOutOfStock || isLockedByLimit) && 'cursor-not-allowed opacity-60',
                        )}
                      >
                        <div className="flex items-start gap-2 min-w-0 touch-ui:items-center">
                          <span
                            className={cn(
                              'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors touch-ui:mt-0 touch-ui:h-6 touch-ui:w-6',
                              isOutOfStock
                                ? 'border-muted-foreground/30 bg-muted'
                                : isSelected
                                  ? 'border-primary bg-primary text-primary-foreground'
                                  : 'border-muted-foreground/50 bg-background',
                            )}
                          >
                            {isSelected ? (
                              <Check className="h-3 w-3 stroke-[3] touch-ui:h-4 touch-ui:w-4" />
                            ) : null}
                          </span>
                          <div className="min-w-0">
                            <span
                              className={cn(
                                'block text-xs font-bold leading-snug touch-ui:text-sm',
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
                                data-testid={`pos-mod-out-of-stock-${mod.id}`}
                                className="mt-0.5 block text-[10px] font-semibold text-rose-600 dark:text-rose-400 touch-ui:text-xs"
                              >
                                Tạm hết
                              </span>
                            ) : null}
                          </div>
                        </div>

                        {mod.extraPrice > 0 ? (
                          <span
                            className={cn(
                              'shrink-0 text-[11px] font-extrabold text-price touch-ui:text-sm',
                              isOutOfStock && 'line-through opacity-60',
                            )}
                          >
                            +
                            {mod.extraPrice >= 1000
                              ? `${mod.extraPrice / 1000}k`
                              : `${mod.extraPrice}đ`}
                          </span>
                        ) : null}
                      </button>

                      {/* Stepper số lượng cho nhóm allowQuantity khi đang tích chọn */}
                      {group.allowQuantity && isSelected && !isOutOfStock ? (
                        <div
                          data-testid={`pos-mod-qty-stepper-${mod.id}`}
                          className="mt-1.5 flex items-center justify-between gap-1 border-t border-primary/25 pt-1.5"
                        >
                          <button
                            type="button"
                            data-testid={`pos-mod-qty-dec-${mod.id}`}
                            aria-label={`Giảm số lượng ${mod.name}`}
                            onClick={() => handleStepModifierQuantity(group, mod.id, -1)}
                            className="flex h-8 w-8 touch-ui:h-10 touch-ui:w-10 items-center justify-center rounded-lg border border-border bg-background text-foreground hover:bg-muted active:scale-95"
                          >
                            <Minus className="h-3.5 w-3.5" />
                          </button>
                          <span
                            data-testid={`pos-mod-qty-value-${mod.id}`}
                            className="min-w-6 text-center text-xs sm:text-sm font-extrabold tabular-nums text-foreground touch-ui:text-base"
                          >
                            {modQty}
                          </span>
                          <button
                            type="button"
                            data-testid={`pos-mod-qty-inc-${mod.id}`}
                            aria-label={`Tăng số lượng ${mod.name}`}
                            disabled={isGroupAtLimit}
                            onClick={() => handleStepModifierQuantity(group, mod.id, 1)}
                            className="flex h-8 w-8 touch-ui:h-10 touch-ui:w-10 items-center justify-center rounded-lg border border-primary/40 bg-primary/10 text-accent-text hover:bg-primary/20 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            <Plus className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ) : null}

                      {/* Subtitle động cho Đồ ăn chính khi bỏ tích chọn */}
                      {group.allowSubstitution && !isSelected && subInfo && canSubstitute ? (
                        <div
                          data-testid={`pos-mod-substitute-${mod.id}`}
                          className="mt-1.5 border-t border-amber-500/30 pt-1.5 space-y-1"
                        >
                          <div className="flex items-center gap-1 text-[11px] font-bold text-amber-800 dark:text-amber-300 touch-ui:text-xs">
                            <RefreshCw className="h-3 w-3 shrink-0" />
                            <span>Thay thế bằng {subInfo.substituteName}</span>
                          </div>
                          {subInfo.availableSubstitutes.length > 1 ||
                          (!mod.defaultSubstituteName?.trim() &&
                            Array.isArray(mod.allowedSubstituteNames)) ? (
                            <div className="flex flex-wrap gap-1 touch-ui:gap-1.5">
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
                                  className="min-h-10 2xl:min-h-0 rounded px-2 2xl:px-1.5 py-1 2xl:py-0.5 text-[10px] font-semibold border border-rose-500/40 bg-background text-rose-700 hover:bg-rose-50 dark:text-rose-300 transition-colors touch-ui:min-h-10 touch-ui:rounded-lg touch-ui:px-3 touch-ui:text-xs"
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
                                    'min-h-10 2xl:min-h-0 rounded px-2 2xl:px-1.5 py-1 2xl:py-0.5 text-[10px] font-semibold border transition-colors touch-ui:min-h-10 touch-ui:rounded-lg touch-ui:px-3 touch-ui:text-xs',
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

                      {/* Subtitle gợi ý mặc định khi đang tích chọn Đồ ăn chính */}
                      {substitutionHint ? (
                        <span className="mt-1 pl-6 text-[10px] font-medium text-muted-foreground touch-ui:text-xs">
                          {substitutionHint}
                        </span>
                      ) : null}

                      {/* Subtitle khi bỏ tích Đồ ăn mặc định hoặc món chính không đổi */}
                      {!isOutOfStock &&
                      !isSelected &&
                      isAutoGroup &&
                      (!group.allowSubstitution || !canSubstitute) ? (
                        <span
                          data-testid={`pos-mod-removed-${mod.id}`}
                          className="mt-1 pl-6 text-[10px] font-semibold text-rose-600 dark:text-rose-400 touch-ui:text-xs"
                        >
                          Không {mod.name}
                        </span>
                      ) : null}

                      {/* Tuỳ chọn đổi thủ công khi đang ở chế độ Không đổi tự động (Chỉ trừ bỏ) */}
                      {group.allowSubstitution &&
                      !isSelected &&
                      subInfo &&
                      !canSubstitute &&
                      subInfo.availableSubstitutes.length > 0 ? (
                        <div
                          data-testid={`pos-mod-manual-swap-${mod.id}`}
                          className="mt-1.5 border-t border-border/60 pt-1.5 flex flex-wrap gap-1 touch-ui:gap-1.5"
                        >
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
                              className="min-h-10 2xl:min-h-0 rounded px-2 2xl:px-1.5 py-1 2xl:py-0.5 text-[10px] font-semibold border border-border bg-background text-muted-foreground hover:text-foreground transition-colors touch-ui:min-h-10 touch-ui:rounded-lg touch-ui:px-3 touch-ui:text-xs"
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

        <div className="space-y-1.5">
          <label
            htmlFor="pos-item-note"
            data-testid="pos-note-label"
            className="text-xs font-bold text-foreground touch-ui:text-sm"
          >
            {noteContext.label}
          </label>
          {quickNoteChips.length > 0 ? (
            <div className="flex flex-wrap gap-1.5" data-testid="pos-quick-note-chips">
              {quickNoteChips.map((chip) => {
                const isActive = itemNote
                  .split(',')
                  .map((s) => s.trim().toLowerCase())
                  .includes(chip.trim().toLowerCase());
                return (
                  <button
                    key={chip}
                    type="button"
                    data-testid="pos-quick-note-chip"
                    aria-pressed={isActive}
                    onClick={() => setItemNote((prev) => toggleQuickNoteChipText(prev, chip))}
                    className={cn(
                      'min-h-9 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors touch-ui:min-h-10 touch-ui:px-3.5 touch-ui:text-sm',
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
            id="pos-item-note"
            data-testid="pos-item-note-input"
            rows={2}
            maxLength={500}
            placeholder={noteContext.placeholder}
            value={itemNote}
            onChange={(e) => setItemNote(e.target.value)}
            className="flex w-full rounded-xl border border-input bg-background px-3 py-2 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-ring touch-ui:text-base"
          />
        </div>

        {showTakeawayToggle ? (
          <div
            data-testid="pos-item-takeaway-toggle"
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/70 bg-muted/20 px-3 py-2"
          >
            <span className="text-xs font-bold text-foreground touch-ui:text-sm">
              Hình thức phục vụ món này
            </span>
            <div className="inline-flex rounded-lg border bg-background p-0.5">
              <button
                type="button"
                data-testid="pos-modal-mode-dine-in"
                aria-pressed={!isTakeaway}
                onClick={() => setIsTakeaway(false)}
                className={cn(
                  'min-h-8 rounded-md px-3 py-1 text-xs font-bold transition-colors touch-ui:min-h-10 touch-ui:text-sm',
                  !isTakeaway
                    ? 'bg-primary text-primary-foreground shadow-2xs'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                Dùng tại bàn
              </button>
              <button
                type="button"
                data-testid="pos-modal-mode-takeaway"
                aria-pressed={isTakeaway}
                onClick={() => setIsTakeaway(true)}
                className={cn(
                  'min-h-8 rounded-md px-3 py-1 text-xs font-bold transition-colors touch-ui:min-h-10 touch-ui:text-sm',
                  isTakeaway
                    ? 'bg-amber-700 text-white shadow-2xs'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                Mang về
              </button>
            </div>
          </div>
        ) : null}

        <div className="flex items-center justify-between border-t border-border/40 pt-3">
          <span className="text-sm font-bold touch-ui:text-base">Số lượng món</span>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              size="icon"
              variant="outline"
              aria-label="Giảm số lượng"
              onClick={() => setQuantity((q) => Math.max(1, q - 1))}
            >
              <Minus className="h-4 w-4" />
            </Button>
            <span className="w-8 text-center font-bold touch-ui:text-lg">{quantity}</span>
            <Button
              type="button"
              size="icon"
              variant="outline"
              aria-label="Tăng số lượng"
              onClick={() => setQuantity((q) => q + 1)}
            >
              <Plus className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </DialogBody>

      <DialogFooter flush className="flex-col-reverse sm:flex-row sm:justify-between sm:items-center">
        <div className="text-xs text-muted-foreground touch-ui:text-sm">
          Tổng cộng:{' '}
          <strong className="text-sm text-price touch-ui:text-lg">
            {((product.price + computedPayload.extraPrice) * quantity).toLocaleString('vi-VN')} đ
          </strong>
        </div>
        <div className="flex items-center justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Huỷ
          </Button>
          <Button
            type="button"
            data-testid="pos-confirm-modifier-btn"
            disabled={!isValid || isSubmitting}
            onClick={() => void handleConfirm()}
            className="bg-primary font-bold text-primary-foreground hover:bg-primary/90 active:scale-[0.98]"
          >
            {isSubmitting ? 'Đang lưu...' : mode === 'edit' ? 'Lưu thay đổi' : 'Xác nhận thêm món'}
          </Button>
        </div>
      </DialogFooter>
    </>
  );
}
