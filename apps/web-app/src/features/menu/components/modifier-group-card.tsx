import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Ban,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  CornerDownRight,
  Info,
  Plus,
  Trash2,
} from 'lucide-react';
import * as React from 'react';

import { MAX_MODIFIER_QUANTITY, ModifierGroupMode } from '@fnb/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CurrencyInput } from '@/components/ui/currency-input';
import { Input } from '@/components/ui/input';
import { cn } from '@/utils/cn';
import type {
  EditableModifier,
  EditableModifierGroup,
  GroupValidationResult,
} from '../utils/product-modifier-presets';

const MODE_OPTIONS: readonly {
  mode: ModifierGroupMode;
  title: string;
  hint: string;
  badge: string;
}[] = [
  {
    mode: ModifierGroupMode.SINGLE,
    title: 'Chọn 1',
    hint: 'Size, cấp độ cay',
    badge: 'Chọn 1',
  },
  {
    mode: ModifierGroupMode.MULTI,
    title: 'Chọn nhiều',
    hint: 'Topping (+giá / SL)',
    badge: 'Chọn nhiều',
  },
  {
    mode: ModifierGroupMode.INCLUDED_DEFAULT,
    title: 'Có sẵn mặc định',
    hint: '0đ · Tự bật sẵn',
    badge: 'Mặc định 0đ',
  },
  {
    mode: ModifierGroupMode.SUBSTITUTION,
    title: 'Thành phần chính',
    hint: '0đ · Đổi món tương đương',
    badge: 'Đổi món 0đ',
  },
];

export interface ModifierGroupCardProps {
  group: EditableModifierGroup;
  groupIndex: number;
  totalGroups: number;
  isCollapsed: boolean;
  validation?: GroupValidationResult;
  showErrors: boolean;
  onToggleCollapse: (clientKey: string) => void;
  onMoveGroup: (fromIndex: number, toIndex: number) => void;
  onDuplicateGroup: (groupIndex: number) => void;
  onRemoveGroup: (groupIndex: number) => void;
  onGroupPatch: (groupIndex: number, patch: Partial<EditableModifierGroup>) => void;
  onAppendModifier: (groupIndex: number) => void;
  onMoveModifier: (groupIndex: number, fromIndex: number, toIndex: number) => void;
  onModifierPatch: (groupIndex: number, modIndex: number, patch: Partial<EditableModifier>) => void;
  onToggleAllowedSubstitute: (
    groupIndex: number,
    modIndex: number,
    targetName: string,
    checked: boolean,
  ) => void;
  onSetAllAllowedSubstitutes: (
    groupIndex: number,
    modIndex: number,
    selectAll: boolean,
  ) => void;
  onRemoveModifier: (groupIndex: number, modIndex: number) => void;
  cardRef?: (el: HTMLDivElement | null) => void;
}

export function ModifierGroupCard({
  group,
  groupIndex,
  totalGroups,
  isCollapsed,
  validation,
  showErrors,
  onToggleCollapse,
  onMoveGroup,
  onDuplicateGroup,
  onRemoveGroup,
  onGroupPatch,
  onAppendModifier,
  onMoveModifier,
  onModifierPatch,
  onToggleAllowedSubstitute,
  onSetAllAllowedSubstitutes,
  onRemoveModifier,
  cardRef,
}: ModifierGroupCardProps) {
  const [groupNameTouched, setGroupNameTouched] = React.useState(false);
  const [maxSelectTouched, setMaxSelectTouched] = React.useState(false);
  const [touchedModKeys, setTouchedModKeys] = React.useState<Record<string, boolean>>({});
  const pendingFocusCountRef = React.useRef<number | null>(null);
  const lastModInputRef = React.useRef<HTMLInputElement | null>(null);

  React.useEffect(() => {
    if (
      pendingFocusCountRef.current !== null &&
      group.modifiers.length === pendingFocusCountRef.current
    ) {
      pendingFocusCountRef.current = null;
      lastModInputRef.current?.focus();
    }
  }, [group.modifiers.length]);

  const isAutoFixedZero =
    group.mode === ModifierGroupMode.INCLUDED_DEFAULT ||
    group.mode === ModifierGroupMode.SUBSTITUTION;
  const isSubstitution = group.mode === ModifierGroupMode.SUBSTITUTION;
  const isMulti = group.mode === ModifierGroupMode.MULTI;
  const isSingle = group.mode === ModifierGroupMode.SINGLE;

  const unavailableCount = group.modifiers.filter((m) => !m.isAvailable).length;
  const modeMeta = MODE_OPTIONS.find((item) => item.mode === group.mode) ?? MODE_OPTIONS[0];
  const modeBadgeText =
    isMulti && group.allowQuantity ? 'Chọn nhiều (SL)' : modeMeta.badge;

  const showGroupNameError =
    Boolean(validation?.groupNameError) &&
    (showErrors || groupNameTouched || group.name.trim().length > 0);
  const showMaxSelectError =
    Boolean(validation?.maxSelectError) && (showErrors || maxSelectTouched);
  const showSubError = Boolean(validation?.substitutionCountError);
  const showDefaultOverError = Boolean(validation?.defaultOverLimitError);
  const warnings = validation?.warningMessages ?? [];

  const handleMaxSelectBlur = () => {
    setMaxSelectTouched(true);
    const trimmed = group.maxSelectText.trim();
    const parsed = /^\d+$/.test(trimmed) ? Number.parseInt(trimmed, 10) : Number.NaN;
    if (!Number.isFinite(parsed) || parsed < 2) {
      onGroupPatch(groupIndex, { maxSelect: 2, maxSelectText: '2' });
      return;
    }
    if (parsed > MAX_MODIFIER_QUANTITY) {
      onGroupPatch(groupIndex, {
        maxSelect: MAX_MODIFIER_QUANTITY,
        maxSelectText: String(MAX_MODIFIER_QUANTITY),
      });
    }
  };

  const handleLastModKeyDown = (
    e: React.KeyboardEvent<HTMLInputElement>,
    modIdx: number,
  ) => {
    if (
      e.key === 'Enter' &&
      !e.nativeEvent.isComposing &&
      modIdx === group.modifiers.length - 1
    ) {
      e.preventDefault();
      pendingFocusCountRef.current = group.modifiers.length + 1;
      onAppendModifier(groupIndex);
    }
  };

  return (
    <div
      ref={cardRef}
      data-testid={`modifier-group-card-${groupIndex}`}
      className={cn(
        'rounded-xl border bg-background/90 overflow-x-hidden transition-colors',
        (showErrors && validation?.hasErrors) || showDefaultOverError || showSubError
          ? 'border-destructive/60 shadow-sm'
          : warnings.length > 0
            ? 'border-amber-500/50'
            : 'border-border',
      )}
    >
      {/* Header bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-muted/35 px-3 py-2.5 sm:px-3.5">
        <div className="flex min-w-[210px] flex-1 flex-wrap items-center gap-1.5 sm:gap-2">
          <div className="flex shrink-0 items-center gap-0.5 rounded-md border border-border/70 bg-background p-0.5">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 w-7 p-0"
              disabled={groupIndex === 0}
              onClick={() => onMoveGroup(groupIndex, groupIndex - 1)}
              aria-label={`Đưa nhóm ${groupIndex + 1} lên trên`}
              data-testid={`modifier-group-move-up-${groupIndex}`}
              title="Đưa nhóm lên trên"
            >
              <ArrowUp className="h-3.5 w-3.5" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 w-7 p-0"
              disabled={groupIndex >= totalGroups - 1}
              onClick={() => onMoveGroup(groupIndex, groupIndex + 1)}
              aria-label={`Đưa nhóm ${groupIndex + 1} xuống dưới`}
              data-testid={`modifier-group-move-down-${groupIndex}`}
              title="Đưa nhóm xuống dưới"
            >
              <ArrowDown className="h-3.5 w-3.5" />
            </Button>
          </div>

          <button
            type="button"
            onClick={() => onToggleCollapse(group.clientKey)}
            data-testid={`modifier-group-collapse-btn-${groupIndex}`}
            aria-expanded={!isCollapsed}
            className="flex min-h-8 min-w-[135px] flex-1 basis-[140px] items-center gap-1.5 rounded-md px-1.5 py-1 text-left transition-colors hover:bg-muted/60 sm:basis-auto"
          >
            {isCollapsed ? (
              <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
            ) : (
              <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
            )}
            <span className="min-w-0 flex-1 text-sm font-semibold text-foreground break-words">
              {group.name.trim() || `Nhóm tuỳ chọn #${groupIndex + 1}`}
            </span>
          </button>

          <div className="flex max-w-full min-w-0 flex-wrap items-center gap-1">
            <Badge variant="outline" className="text-[11px] font-medium">
              {modeBadgeText}
            </Badge>
            {(isSingle || isMulti) && group.isRequired ? (
              <Badge variant="default" className="text-[11px]">
                Bắt buộc
              </Badge>
            ) : null}
            <Badge variant="secondary" className="text-[11px] tabular-nums">
              {group.modifiers.length} lựa chọn
            </Badge>
            {unavailableCount > 0 ? (
              <Badge
                variant="outline"
                className="border-amber-500/50 bg-amber-500/10 text-[11px] text-amber-700 dark:text-amber-300 tabular-nums"
              >
                {unavailableCount} tạm hết
              </Badge>
            ) : null}
            {validation?.hasErrors && (showErrors || showSubError || showDefaultOverError) ? (
              <Badge variant="destructive" className="text-[11px]">
                Có lỗi
              </Badge>
            ) : null}
            {warnings.length > 0 ? (
              <Badge
                variant="outline"
                className="border-amber-500/60 bg-amber-500/15 text-[11px] text-amber-800 dark:text-amber-200"
              >
                Cảnh báo
              </Badge>
            ) : null}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 gap-1 px-2.5 text-xs"
            onClick={() => onDuplicateGroup(groupIndex)}
            data-testid={`modifier-group-duplicate-btn-${groupIndex}`}
            title="Nhân bản nhóm này"
          >
            <Copy className="h-3.5 w-3.5" />
            <span>Nhân bản</span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-8 w-8 p-0 text-destructive hover:bg-destructive/10 hover:text-destructive"
            onClick={() => onRemoveGroup(groupIndex)}
            data-testid={`modifier-group-remove-btn-${groupIndex}`}
            title="Xoá nhóm tuỳ chọn này"
            aria-label="Xoá nhóm tuỳ chọn này"
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {/* Collapsible Body */}
      {!isCollapsed ? (
        <div className="space-y-3 border-t border-border/70 p-3 sm:p-3.5">
          {/* Group Name + 4-mode segmented selector */}
          <div className="space-y-2.5">
            <div>
              <label
                htmlFor={`group-name-${group.clientKey}`}
                className="mb-1 block text-xs font-medium text-muted-foreground"
              >
                Tên nhóm tuỳ chọn <span className="text-destructive">*</span>
              </label>
              <Input
                id={`group-name-${group.clientKey}`}
                placeholder="VD: Cấp độ cay, Đồ ăn mặc định (0đ), Đồ ăn thêm..."
                value={group.name}
                onChange={(e) => onGroupPatch(groupIndex, { name: e.target.value })}
                onBlur={() => setGroupNameTouched(true)}
                className={cn(
                  'h-9 font-medium',
                  showGroupNameError && 'border-destructive focus-visible:ring-destructive',
                )}
              />
              {showGroupNameError && validation?.groupNameError ? (
                <p
                  data-testid={`modifier-group-name-error-${groupIndex}`}
                  className="mt-1 text-xs font-medium text-destructive"
                >
                  {validation.groupNameError}
                </p>
              ) : null}
            </div>

            <div>
              <span className="mb-1.5 block text-xs font-medium text-muted-foreground">
                Kiểu vận hành nhóm
              </span>
              <div
                role="radiogroup"
                aria-label={`Kiểu vận hành nhóm ${group.name || groupIndex + 1}`}
                className="grid grid-cols-1 gap-1.5 min-[420px]:grid-cols-2 lg:grid-cols-4"
              >
                {MODE_OPTIONS.map((option) => {
                  const selected = group.mode === option.mode;
                  return (
                    <button
                      key={option.mode}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      data-testid={`modifier-group-mode-${groupIndex}-${option.mode}`}
                      onClick={() => onGroupPatch(groupIndex, { mode: option.mode })}
                      className={cn(
                        'flex min-h-11 flex-col items-start justify-center rounded-lg border px-2.5 py-1.5 text-left transition-colors',
                        selected
                          ? 'border-primary bg-primary/10 text-accent-text shadow-sm'
                          : 'border-border bg-background text-foreground hover:bg-muted/50',
                      )}
                    >
                      <span className="text-xs font-semibold leading-snug">{option.title}</span>
                      <span className="text-[11px] leading-snug text-muted-foreground">
                        {option.hint}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Mode-specific configuration strip */}
            {isSingle || isMulti ? (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-border/70 bg-muted/25 px-3 py-2">
                <label className="flex min-h-8 cursor-pointer items-center gap-2 text-xs font-medium select-none">
                  <input
                    type="checkbox"
                    checked={group.isRequired}
                    onChange={(e) =>
                      onGroupPatch(groupIndex, { isRequired: e.target.checked })
                    }
                    data-testid={`modifier-group-required-${groupIndex}`}
                    className="h-4 w-4 rounded accent-primary"
                  />
                  <span>Bắt buộc chọn (POS/QR không được bỏ trống)</span>
                </label>

                {isMulti ? (
                  <>
                    <div className="flex flex-wrap items-center gap-2">
                      <label
                        htmlFor={`group-max-${group.clientKey}`}
                        className="text-xs font-medium text-muted-foreground"
                      >
                        {group.allowQuantity ? 'Tổng SL tối đa:' : 'Chọn tối đa:'}
                      </label>
                      <Input
                        id={`group-max-${group.clientKey}`}
                        type="text"
                        inputMode="numeric"
                        value={group.maxSelectText}
                        onChange={(e) => {
                          const raw = e.target.value.replace(/[^\d]/g, '');
                          onGroupPatch(groupIndex, { maxSelectText: raw });
                        }}
                        onBlur={handleMaxSelectBlur}
                        data-testid={`modifier-group-max-select-${groupIndex}`}
                        className={cn(
                          'h-8 w-20 text-center text-xs tabular-nums',
                          showMaxSelectError && 'border-destructive focus-visible:ring-destructive',
                        )}
                      />
                    </div>

                    <label
                      className="flex min-h-8 cursor-pointer items-center gap-2 text-xs font-medium select-none text-amber-700 dark:text-amber-300"
                      title="Khách có thể bấm +/- chọn số lượng cho từng topping (VD: 2x Trứng, 3x Mỳ thêm)"
                    >
                      <input
                        type="checkbox"
                        checked={group.allowQuantity}
                        onChange={(e) =>
                          onGroupPatch(groupIndex, { allowQuantity: e.target.checked })
                        }
                        data-testid={`modifier-group-allow-quantity-${groupIndex}`}
                        className="h-4 w-4 rounded accent-primary"
                      />
                      <span>Cho phép tăng giảm số lượng (+/-)</span>
                    </label>
                  </>
                ) : null}
              </div>
            ) : (
              <div className="flex items-start gap-2 rounded-lg border border-blue-200/80 bg-blue-50/60 px-3 py-2 text-xs text-blue-900 dark:border-blue-900/60 dark:bg-blue-950/25 dark:text-blue-200">
                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  {isSubstitution
                    ? 'Tất cả thành phần dưới đây mặc định bật sẵn (0đ). Khi khách bỏ chọn một món, hệ thống sẽ tự đổi sang thành phần thay thế được phép bên dưới.'
                    : 'Các thành phần bên dưới mặc định bật sẵn với giá 0đ (VD: Kim chi, Súp lơ). Khách chỉ bỏ chọn nếu không ăn.'}
                </span>
              </div>
            )}

            {showMaxSelectError && validation?.maxSelectError ? (
              <p className="text-xs font-medium text-destructive">{validation.maxSelectError}</p>
            ) : null}
          </div>

          {/* Blocking Group-Level Alerts */}
          {showDefaultOverError && validation?.defaultOverLimitError ? (
            <div
              role="alert"
              data-testid={`modifier-group-default-limit-error-${groupIndex}`}
              className="flex items-start gap-2 rounded-lg border border-destructive/60 bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{validation.defaultOverLimitError}</span>
            </div>
          ) : null}

          {showSubError && validation?.substitutionCountError ? (
            <div
              role="alert"
              data-testid={`modifier-group-sub-error-${groupIndex}`}
              className="flex items-start gap-2 rounded-lg border border-destructive/60 bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{validation.substitutionCountError}</span>
            </div>
          ) : null}

          {/* Non-blocking Operational Warnings */}
          {warnings.length > 0 ? (
            <div
              data-testid={`modifier-group-warning-${groupIndex}`}
              className="space-y-1 rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200"
            >
              {warnings.map((warn, wIdx) => (
                <div key={wIdx} className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{warn}</span>
                </div>
              ))}
            </div>
          ) : null}

          {/* Modifiers List */}
          <div className="space-y-2">
            {group.modifiers.map((mod, mIdx) => {
              const rowErr = validation?.modifierErrors[mod.clientKey];
              const modTouched = Boolean(touchedModKeys[mod.clientKey]);
              const showNameError =
                Boolean(rowErr?.nameError) &&
                (showErrors || modTouched || mod.name.trim().length > 0);

              const siblingNames = group.modifiers
                .filter((_, idx) => idx !== mIdx)
                .map((s) => s.name.trim())
                .filter(Boolean);
              const allowedNames = Array.isArray(mod.allowedSubstituteNames)
                ? mod.allowedSubstituteNames
                : siblingNames;

              return (
                <div
                  key={mod.clientKey}
                  data-testid={`modifier-row-${groupIndex}-${mIdx}`}
                  className={cn(
                    'rounded-lg border p-2.5 transition-colors',
                    mod.isAvailable
                      ? 'border-border/80 bg-card'
                      : 'border-amber-500/45 bg-amber-500/5',
                    showNameError && 'border-destructive/60',
                  )}
                >
                  {/* Row Tier 1 */}
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                    <div className="flex min-w-0 flex-1 items-center gap-1.5">
                      <div className="flex shrink-0 items-center gap-0.5">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 w-7 p-0"
                          disabled={mIdx === 0}
                          onClick={() => onMoveModifier(groupIndex, mIdx, mIdx - 1)}
                          data-testid={`modifier-move-up-${groupIndex}-${mIdx}`}
                          aria-label={`Đưa lựa chọn ${mIdx + 1} lên trên`}
                          title="Lên trên"
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 w-7 p-0"
                          disabled={mIdx >= group.modifiers.length - 1}
                          onClick={() => onMoveModifier(groupIndex, mIdx, mIdx + 1)}
                          data-testid={`modifier-move-down-${groupIndex}-${mIdx}`}
                          aria-label={`Đưa lựa chọn ${mIdx + 1} xuống dưới`}
                          title="Xuống dưới"
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </Button>
                      </div>

                      <div className="min-w-0 flex-1">
                        <Input
                          id={`mod-name-${mod.clientKey}`}
                          ref={mIdx === group.modifiers.length - 1 ? lastModInputRef : undefined}
                          placeholder="Tên món (VD: Tôm, Xúc xích, Cấp 1)..."
                          value={mod.name}
                          onChange={(e) =>
                            onModifierPatch(groupIndex, mIdx, { name: e.target.value })
                          }
                          onBlur={() =>
                            setTouchedModKeys((prev) => ({
                              ...prev,
                              [mod.clientKey]: true,
                            }))
                          }
                          onKeyDown={(e) => handleLastModKeyDown(e, mIdx)}
                          className={cn(
                            'h-8 text-sm',
                            !mod.isAvailable && 'line-through opacity-75',
                            showNameError && 'border-destructive focus-visible:ring-destructive',
                          )}
                        />
                      </div>
                    </div>

                    {/* Right / Secondary Controls */}
                    <div className="flex flex-wrap items-center justify-between gap-2 sm:justify-end">
                      {isAutoFixedZero ? (
                        <Badge
                          variant="secondary"
                          className="h-8 shrink-0 px-2.5 text-xs font-medium"
                        >
                          {isSubstitution ? '0đ · Đổi món' : '0đ · Mặc định'}
                        </Badge>
                      ) : (
                        <div className="flex shrink-0 items-center gap-1">
                          <span className="text-xs font-medium text-muted-foreground">+</span>
                          <CurrencyInput
                            aria-label={`Giá thêm cho ${mod.name || `tuỳ chọn ${mIdx + 1}`}`}
                            value={mod.extraPrice}
                            onValueChange={(_, num) =>
                              onModifierPatch(groupIndex, mIdx, { extraPrice: num ?? '' })
                            }
                            className="h-8 w-24 sm:w-28"
                            placeholder="0"
                          />
                        </div>
                      )}

                      {isSingle || (isMulti && !group.allowQuantity) ? (
                        <label
                          className="flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-border/80 bg-background px-2 text-xs select-none"
                          title="Tự động chọn sẵn tuỳ chọn này khi mở món trên POS & QR"
                        >
                          <input
                            type="checkbox"
                            checked={mod.isDefaultChecked}
                            onChange={(e) =>
                              onModifierPatch(groupIndex, mIdx, {
                                isDefaultChecked: e.target.checked,
                              })
                            }
                            data-testid={`modifier-default-checkbox-${groupIndex}-${mIdx}`}
                            className="h-3.5 w-3.5 rounded accent-primary"
                          />
                          <span>Mặc định</span>
                        </label>
                      ) : null}

                      <button
                        type="button"
                        role="switch"
                        aria-checked={mod.isAvailable}
                        data-testid={`modifier-unavailable-toggle-${groupIndex}-${mIdx}`}
                        onClick={() =>
                          onModifierPatch(groupIndex, mIdx, {
                            isAvailable: !mod.isAvailable,
                          })
                        }
                        className={cn(
                          'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-xs font-semibold transition-colors',
                          mod.isAvailable
                            ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300'
                            : 'border-rose-500/50 bg-rose-500/15 text-rose-700 hover:bg-rose-500/25 dark:text-rose-300',
                        )}
                        title={
                          mod.isAvailable
                            ? 'Đang bán — Bấm để đánh dấu Tạm hết'
                            : 'Đang Tạm hết — Bấm để mở bán lại'
                        }
                      >
                        {mod.isAvailable ? (
                          <>
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            <span>Đang bán</span>
                          </>
                        ) : (
                          <>
                            <Ban className="h-3.5 w-3.5" />
                            <span>Tạm hết</span>
                          </>
                        )}
                      </button>

                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-8 w-8 shrink-0 p-0 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                        disabled={group.modifiers.length <= 1}
                        onClick={() => onRemoveModifier(groupIndex, mIdx)}
                        data-testid={`modifier-remove-btn-${groupIndex}-${mIdx}`}
                        aria-label={`Xoá dòng ${mIdx + 1}`}
                        title={
                          group.modifiers.length <= 1
                            ? 'Nhóm phải có ít nhất 1 lựa chọn'
                            : 'Xoá lựa chọn này'
                        }
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>

                  {showNameError && rowErr?.nameError ? (
                    <p
                      data-testid={`modifier-name-error-${groupIndex}-${mIdx}`}
                      className="mt-1 pl-1 text-xs font-medium text-destructive"
                    >
                      {rowErr.nameError}
                    </p>
                  ) : null}

                  {/* Tier 2: Spacious Substitution Rules */}
                  {isSubstitution ? (
                    <div className="mt-2.5 rounded-lg border border-blue-200/80 bg-blue-50/45 p-2.5 space-y-2 dark:border-blue-900/60 dark:bg-blue-950/20">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-blue-900 dark:text-blue-200">
                          <CornerDownRight className="h-3.5 w-3.5 shrink-0" />
                          <span>Khi bỏ &ldquo;{mod.name.trim() || `món #${mIdx + 1}`}&rdquo;, được đổi sang:</span>
                        </div>
                        <div className="flex items-center gap-1">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-7 px-2 text-[11px]"
                            data-testid={`modifier-sub-select-all-${groupIndex}-${mIdx}`}
                            onClick={() => onSetAllAllowedSubstitutes(groupIndex, mIdx, true)}
                          >
                            Chọn hết
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-7 px-2 text-[11px]"
                            data-testid={`modifier-sub-clear-all-${groupIndex}-${mIdx}`}
                            onClick={() => onSetAllAllowedSubstitutes(groupIndex, mIdx, false)}
                          >
                            Bỏ hết
                          </Button>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {group.modifiers.map((sibling, siblingIdx) => {
                          if (siblingIdx === mIdx) return null;
                          const siblingName = sibling.name.trim();
                          const isChecked =
                            Boolean(siblingName) && allowedNames.includes(siblingName);
                          return (
                            <label
                              key={sibling.clientKey}
                              className={cn(
                                'inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 text-xs select-none transition-colors',
                                !siblingName
                                  ? 'cursor-not-allowed border-dashed border-border opacity-60'
                                  : isChecked
                                    ? 'border-blue-500/60 bg-blue-500/15 font-medium text-blue-950 dark:text-blue-100'
                                    : 'border-border bg-background text-muted-foreground hover:bg-muted/40',
                              )}
                            >
                              <input
                                type="checkbox"
                                disabled={!siblingName}
                                checked={isChecked}
                                onChange={(e) =>
                                  siblingName &&
                                  onToggleAllowedSubstitute(
                                    groupIndex,
                                    mIdx,
                                    siblingName,
                                    e.target.checked,
                                  )
                                }
                                data-testid={`modifier-sub-checkbox-${groupIndex}-${mIdx}-${siblingIdx}`}
                                className="h-3.5 w-3.5 rounded accent-primary"
                              />
                              <span>{siblingName || `(Chưa đặt tên #${siblingIdx + 1})`}</span>
                              {!sibling.isAvailable && siblingName ? (
                                <span className="text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                                  (Tạm hết)
                                </span>
                              ) : null}
                            </label>
                          );
                        })}
                      </div>

                      <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center">
                        <span className="text-xs font-medium text-muted-foreground shrink-0">
                          Ưu tiên đổi tự động thành:
                        </span>
                        <select
                          value={mod.defaultSubstituteName}
                          disabled={allowedNames.length === 0}
                          onChange={(e) =>
                            onModifierPatch(groupIndex, mIdx, {
                              defaultSubstituteName: e.target.value,
                            })
                          }
                          data-testid={`modifier-default-sub-select-${groupIndex}-${mIdx}`}
                          className="h-8 w-full sm:w-auto sm:min-w-52 rounded-md border border-input bg-background px-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-ring disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          <option value="">
                            {allowedNames.length === 0
                              ? 'Chỉ bỏ, không đổi'
                              : '-- Không đổi tự động (Chỉ trừ bỏ) --'}
                          </option>
                          {allowedNames.map((targetName) => {
                            const targetMod = group.modifiers.find(
                              (item) => item.name.trim() === targetName,
                            );
                            const isTargetAvail = targetMod ? targetMod.isAvailable : true;
                            return (
                              <option key={targetName} value={targetName}>
                                {targetName}
                                {!isTargetAvail ? ' (Tạm hết)' : ''}
                              </option>
                            );
                          })}
                        </select>
                      </div>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-auto min-h-8 max-w-full whitespace-normal gap-1.5 px-2.5 py-1 text-xs"
              onClick={() => onAppendModifier(groupIndex)}
              data-testid={`modifier-add-row-btn-${groupIndex}`}
            >
              <Plus className="h-3.5 w-3.5 shrink-0" />
              <span>Thêm dòng tuỳ chọn</span>
            </Button>
            <span className="text-[11px] text-muted-foreground">
              Mẹo: Nhấn Enter ở dòng cuối để thêm nhanh dòng tiếp theo.
            </span>
          </div>
        </div>
      ) : null}
    </div>
  );
}
