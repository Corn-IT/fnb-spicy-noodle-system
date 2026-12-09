import { AlertTriangle, Eye, Minus, Plus } from 'lucide-react';
import * as React from 'react';

import {
  MAX_MODIFIER_QUANTITY,
  getProductOrderability,
  type Product,
  type ProductStation,
} from '@fnb/shared';
import { formatVnd } from '@/utils/currency';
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
import {
  buildSaveModifierGroupsPayload,
  type EditableModifierGroup,
} from '../utils/product-modifier-presets';

export interface ProductModifierPreviewDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  productName: string;
  productPrice: number;
  productAvailable: boolean;
  productHidden?: boolean;
  station: ProductStation;
  modifierGroups: EditableModifierGroup[];
}

function buildPreviewProduct(params: {
  productName: string;
  productPrice: number;
  productAvailable: boolean;
  productHidden?: boolean;
  station: ProductStation;
  modifierGroups: EditableModifierGroup[];
}): Product {
  const normalized = buildSaveModifierGroupsPayload(params.modifierGroups);
  let synthModId = 1000;
  return {
    id: 999999,
    name: params.productName.trim() || 'Món xem thử',
    subtitle: null,
    station: params.station,
    categoryId: null,
    categoryName: null,
    price: Number.isFinite(params.productPrice) && params.productPrice > 0 ? params.productPrice : 0,
    sortOrder: 0,
    isAvailable: params.productHidden ? false : params.productAvailable,
    isHidden: Boolean(params.productHidden),
    comboItems: [],
    modifierGroups: normalized.map((g, gIdx) => {
      const groupId = 100 + gIdx;
      return {
        id: groupId,
        name: g.name || `Nhóm #${gIdx + 1}`,
        sortOrder: gIdx,
        isRequired: Boolean(g.isRequired),
        maxSelect: g.maxSelect ?? 1,
        isAutoSelect: Boolean(g.isAutoSelect),
        allowSubstitution: Boolean(g.allowSubstitution),
        allowQuantity: Boolean(g.allowQuantity),
        modifiers: g.modifiers.map((m, mIdx) => {
          synthModId += 1;
          return {
            id: synthModId,
            name: m.name || `Tuỳ chọn #${mIdx + 1}`,
            sortOrder: mIdx,
            extraPrice: m.extraPrice ?? 0,
            isDefaultChecked: Boolean(m.isDefaultChecked),
            isAvailable: m.isAvailable ?? true,
            defaultSubstituteName: m.defaultSubstituteName ?? null,
            allowedSubstituteNames: m.allowedSubstituteNames ?? null,
          };
        }),
      };
    }),
  };
}

export function ProductModifierPreviewDialog({
  open,
  onOpenChange,
  productName,
  productPrice,
  productAvailable,
  productHidden = false,
  station,
  modifierGroups,
}: ProductModifierPreviewDialogProps) {
  const previewProduct = React.useMemo(
    () =>
      buildPreviewProduct({
        productName,
        productPrice,
        productAvailable,
        productHidden,
        station,
        modifierGroups,
      }),
    [productName, productPrice, productAvailable, productHidden, station, modifierGroups],
  );

  const [selectedByGroup, setSelectedByGroup] = React.useState<Record<number, number[]>>({});
  const [modifierQuantityById, setModifierQuantityById] = React.useState<Record<number, number>>(
    {},
  );
  const [manualSubstituteByModifierId, setManualSubstituteByModifierId] = React.useState<
    Record<number, number>
  >({});

  React.useEffect(() => {
    if (!open) return;
    setSelectedByGroup(buildInitialSelectedByGroup(previewProduct));
    setModifierQuantityById({});
    setManualSubstituteByModifierId({});
  }, [open, previewProduct]);

  const orderability = React.useMemo(
    () => getProductOrderability(previewProduct),
    [previewProduct],
  );

  const selectionValid = React.useMemo(
    () => isProductModifierSelectionValid(previewProduct, selectedByGroup, modifierQuantityById),
    [previewProduct, selectedByGroup, modifierQuantityById],
  );

  const payload = React.useMemo(
    () =>
      computeOrderModifiersPayload(
        previewProduct,
        selectedByGroup,
        manualSubstituteByModifierId,
        modifierQuantityById,
      ),
    [previewProduct, selectedByGroup, manualSubstituteByModifierId, modifierQuantityById],
  );

  const finalUnitPrice = previewProduct.price + payload.extraPrice;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        flush
        className="w-[calc(100vw-1rem)] sm:w-[min(94vw,46rem)] sm:max-w-[94vw] max-h-[88dvh]"
        data-testid="product-modifier-preview-dialog"
      >
        <DialogHeader flush>
          <DialogTitle className="flex items-center gap-2 text-base">
            <Eye className="h-4 w-4 text-accent-text" />
            <span>Xem thử hiển thị POS & QR — {previewProduct.name}</span>
          </DialogTitle>
          <DialogDescription className="text-xs">
            Mô phỏng tương tác thực tế của thu ngân và khách QR dựa trên cấu hình đang nhập.
          </DialogDescription>
        </DialogHeader>

        <DialogBody className="space-y-4">
          {!orderability.orderable ? (
            <div className="flex items-start gap-2 rounded-lg border border-rose-500/50 bg-rose-500/10 px-3 py-2.5 text-xs font-medium text-rose-700 dark:text-rose-300">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                {orderability.reason === 'PRODUCT_HIDDEN'
                  ? 'Món đang ở trạng thái Tạm ẩn nên sẽ không hiển thị trên POS, POS Cảm ứng và QR khách.'
                  : orderability.reason === 'PRODUCT_OUT_OF_STOCK'
                    ? 'Món đang Tạm hết nên POS/QR sẽ hiển thị thẻ bị vô hiệu hoá (Tạm hết).'
                    : `Nhóm bắt buộc "${orderability.exhaustedGroupNames.join(', ')}" đang hết toàn bộ lựa chọn — món tạm thời không thể gọi trên POS/QR.`}
              </span>
            </div>
          ) : null}

          {previewProduct.modifierGroups.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
              Món chưa có nhóm tuỳ chọn nào. POS & QR sẽ thêm món trực tiếp vào giỏ hàng không cần mở hộp thoại.
            </div>
          ) : (
            <div className="space-y-3">
              {previewProduct.modifierGroups.map((group) => {
                const chosenIds = selectedByGroup[group.id] ?? [];
                const isAutoCheckboxGroup = Boolean(group.isAutoSelect || group.allowSubstitution);
                const isSingle = !isAutoCheckboxGroup && group.maxSelect === 1;
                const totalQty = getGroupSelectedQuantityTotal(
                  group,
                  chosenIds,
                  modifierQuantityById,
                );
                const hasAnyAvail = group.modifiers.some((m) => m.isAvailable !== false);

                return (
                  <div
                    key={group.id}
                    className="space-y-2 rounded-xl border border-border bg-card p-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-foreground">{group.name}</span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {isAutoCheckboxGroup ? (
                          <Badge variant="outline" className="text-[11px]">
                            {group.allowSubstitution ? 'Mặc định · Đổi được' : 'Mặc định 0đ'}
                          </Badge>
                        ) : group.allowQuantity ? (
                          <Badge variant="secondary" className="text-[11px]">
                            Đã chọn {totalQty}/{group.maxSelect}
                          </Badge>
                        ) : isSingle ? (
                          <Badge variant="outline" className="text-[11px]">
                            Chọn tối đa 1
                          </Badge>
                        ) : (
                          <Badge variant="secondary" className="text-[11px]">
                            Đã chọn {totalQty}/{group.maxSelect}
                          </Badge>
                        )}
                        {!isAutoCheckboxGroup && group.isRequired ? (
                          <Badge variant="default" className="text-[11px]">
                            {group.maxSelect > 1 ? `Bắt buộc · Tối đa ${group.maxSelect}` : 'Bắt buộc'}
                          </Badge>
                        ) : null}
                      </div>
                    </div>

                    {!hasAnyAvail && (group.isRequired || group.allowSubstitution) ? (
                      <p className="text-xs font-medium text-destructive">
                        Tất cả lựa chọn trong nhóm bắt buộc này đang Tạm hết.
                      </p>
                    ) : null}

                    <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                      {group.modifiers.map((mod) => {
                        const isSelected = chosenIds.includes(mod.id);
                        const qty = isSelected ? Math.max(1, modifierQuantityById[mod.id] ?? 1) : 0;
                        const isAvail = mod.isAvailable !== false;
                        const subHint = getSubstitutionHintText(group, mod);
                        const subResolution =
                          group.allowSubstitution && !isSelected
                            ? resolveSubstituteForUncheckedModifier(
                                group,
                                mod,
                                chosenIds,
                                manualSubstituteByModifierId,
                              )
                            : null;

                        if (group.allowQuantity) {
                          return (
                            <div
                              key={mod.id}
                              className={cn(
                                'flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-xs',
                                !isAvail && 'opacity-50',
                                isSelected
                                  ? 'border-primary bg-primary/10 font-medium'
                                  : 'border-border bg-background',
                              )}
                            >
                              <div className="min-w-0 flex-1">
                                <span className={cn('break-words', !isAvail && 'line-through')}>
                                  {mod.name}
                                </span>
                                {mod.extraPrice > 0 ? (
                                  <span className="ml-1 inline-block whitespace-nowrap text-price tabular-nums">
                                    +{formatVnd(mod.extraPrice)}
                                  </span>
                                ) : null}
                                {!isAvail ? (
                                  <span className="ml-1 inline-block whitespace-nowrap text-[10px] font-semibold text-rose-600 dark:text-rose-300">
                                    Tạm hết
                                  </span>
                                ) : null}
                              </div>
                              <div className="flex shrink-0 items-center gap-1">
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  className="h-7 w-7 p-0"
                                  aria-label={`Giảm số lượng ${mod.name}`}
                                  title={`Giảm ${mod.name}`}
                                  disabled={qty <= 0 || !isAvail}
                                  onClick={() => {
                                    const next = stepModifierOptionQuantity({
                                      group,
                                      modifierId: mod.id,
                                      delta: -1,
                                      selectedByGroup,
                                      modifierQuantityById,
                                    });
                                    setSelectedByGroup(next.selectedByGroup);
                                    setModifierQuantityById(next.modifierQuantityById);
                                  }}
                                >
                                  <Minus className="h-3 w-3" />
                                </Button>
                                <span className="w-5 text-center font-semibold tabular-nums">
                                  {qty}
                                </span>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  className="h-7 w-7 p-0"
                                  aria-label={`Tăng số lượng ${mod.name}`}
                                  title={`Tăng ${mod.name}`}
                                  disabled={
                                    !isAvail ||
                                    qty >= MAX_MODIFIER_QUANTITY ||
                                    totalQty >= group.maxSelect
                                  }
                                  onClick={() => {
                                    const next = stepModifierOptionQuantity({
                                      group,
                                      modifierId: mod.id,
                                      delta: 1,
                                      selectedByGroup,
                                      modifierQuantityById,
                                    });
                                    setSelectedByGroup(next.selectedByGroup);
                                    setModifierQuantityById(next.modifierQuantityById);
                                  }}
                                >
                                  <Plus className="h-3 w-3" />
                                </Button>
                              </div>
                            </div>
                          );
                        }

                        return (
                          <div key={mod.id} className="space-y-1">
                            <button
                              type="button"
                              disabled={!isAvail}
                              onClick={() => {
                                const next = toggleModifierOptionSelection({
                                  group,
                                  modifierId: mod.id,
                                  selectedByGroup,
                                  modifierQuantityById,
                                });
                                setSelectedByGroup(next.selectedByGroup);
                                setModifierQuantityById(next.modifierQuantityById);
                              }}
                              className={cn(
                                'flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left text-xs transition-colors',
                                !isAvail && 'cursor-not-allowed opacity-55',
                                isSelected
                                  ? 'border-primary bg-primary/10 font-medium text-accent-text'
                                  : 'border-border bg-background hover:bg-muted/40',
                              )}
                            >
                              <span className={cn('min-w-0 break-words', !isAvail && 'line-through')}>
                                {mod.name}
                              </span>
                              <span className="shrink-0 whitespace-nowrap tabular-nums">
                                {!isAvail
                                  ? 'Tạm hết'
                                  : mod.extraPrice > 0 && !isAutoCheckboxGroup
                                    ? `+${formatVnd(mod.extraPrice)}`
                                    : '0đ'}
                              </span>
                            </button>
                            {subHint ? (
                              <p className="pl-1 text-[11px] text-muted-foreground">{subHint}</p>
                            ) : null}
                            {group.allowSubstitution && !isSelected && subResolution ? (
                              <div className="pl-1 space-y-1">
                                {subResolution.substituteName ? (
                                  <p className="text-[11px] font-medium text-blue-700 dark:text-blue-300">
                                    Bỏ {mod.name} → Đổi sang {subResolution.substituteName}
                                  </p>
                                ) : isAvail ? (
                                  <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                                    Không {mod.name} (Chỉ trừ bỏ, không đổi món)
                                  </p>
                                ) : null}
                                {subResolution.availableSubstitutes.length > 0 &&
                                (subResolution.availableSubstitutes.length > 1 ||
                                  !subResolution.substituteModifier ||
                                  (!mod.defaultSubstituteName?.trim() &&
                                    Array.isArray(mod.allowedSubstituteNames))) ? (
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
                                        className={cn(
                                          'rounded border px-1.5 py-0.5 text-[10px] font-semibold transition-colors',
                                          !subResolution.substituteModifier
                                            ? 'border-rose-600 bg-rose-600 text-white'
                                            : 'border-border bg-background text-muted-foreground hover:text-foreground',
                                        )}
                                      >
                                        Chỉ bỏ, không đổi
                                      </button>
                                    ) : null}
                                    {subResolution.availableSubstitutes.map((candidate) => (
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
                                          'rounded border px-1.5 py-0.5 text-[10px] font-semibold transition-colors',
                                          subResolution.substituteModifier?.id === candidate.id
                                            ? 'border-blue-700 bg-blue-700 text-white'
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
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Live Order Summary */}
          <div className="rounded-xl border border-primary/25 bg-primary/5 p-3 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm font-semibold">
              <span>Đơn giá tạm tính (1 phần):</span>
              <span className="text-price tabular-nums" data-testid="preview-total-price">
                {formatVnd(finalUnitPrice)}
              </span>
            </div>
            <div className="text-xs text-muted-foreground" data-testid="preview-modifier-labels">
              {payload.modifierLabels.length > 0
                ? `Hiển thị trên bill/bếp: ${payload.modifierLabels.join(', ')}`
                : 'Hiển thị trên bill/bếp: (Không có tuỳ chọn kèm theo)'}
            </div>
          </div>
        </DialogBody>

        <DialogFooter flush>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Đóng xem thử
          </Button>
          <Button
            type="button"
            disabled={!orderability.orderable || !selectionValid}
            data-testid="preview-submit-state-btn"
            onClick={() => onOpenChange(false)}
          >
            {orderability.orderable && selectionValid
              ? `Hợp lệ — Có thể gọi (${formatVnd(finalUnitPrice)})`
              : 'Chưa đủ điều kiện gọi món'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
