import {
  Check,
  CheckSquare,
  ChevronsDownUp,
  ChevronsUpDown,
  Copy,
  Eye,
  Flame,
  Layers,
  Plus,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import * as React from 'react';

import type { Product, ProductStation } from '@fnb/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useAppMessages } from '@/hooks/use-app-messages';
import { cn } from '@/utils/cn';
import {
  appendBlankModifier,
  applyGroupPatch,
  applyModifierPatch,
  applyRemoveModifier,
  applySetAllAllowedSubstitutes,
  applyToggleAllowedSubstitute,
  buildBlankModifierGroup,
  cloneModifierGroupsFromProduct,
  duplicateModifierGroup,
  findPresetGroupIndex,
  getOrderedPresetsForStation,
  moveItemByIndex,
  type EditableModifier,
  type EditableModifierGroup,
  type ModifierPresetKey,
  type ProductModifierValidationSummary,
} from '../utils/product-modifier-presets';
import { CopyModifierGroupsDialog } from './copy-modifier-groups-dialog';
import { ModifierGroupCard } from './modifier-group-card';
import { ProductModifierPreviewDialog } from './product-modifier-preview-dialog';

interface ProductModifierGroupsSectionProps {
  station: ProductStation;
  productName: string;
  productPrice: number;
  productAvailable: boolean;
  productHidden?: boolean;
  allProducts: Product[];
  editingProductId: number | null;
  modifierGroups: EditableModifierGroup[];
  validationSummary: ProductModifierValidationSummary;
  showValidationErrors: boolean;
  collapsedKeys: Record<string, boolean>;
  onToggleCollapse: (clientKey: string) => void;
  onSetAllCollapsed: (collapsed: boolean) => void;
  onExpandGroup: (clientKey: string) => void;
  onModifierGroupsChange: React.Dispatch<React.SetStateAction<EditableModifierGroup[]>>;
  onPresetStateChange?: (presetKey: ModifierPresetKey, action: 'inserted' | 'removed') => void;
  groupCardRefs?: React.MutableRefObject<Record<string, HTMLDivElement | null>>;
}

function getPresetIcon(presetKey: ModifierPresetKey) {
  switch (presetKey) {
    case 'SIZE':
      return <Layers className="h-3.5 w-3.5 text-sky-500" />;
    case 'SPICE':
      return <Flame className="h-3.5 w-3.5 text-orange-500" />;
    case 'INCLUDED_DEFAULT':
      return <CheckSquare className="h-3.5 w-3.5 text-emerald-500" />;
    case 'SUBSTITUTION':
      return <RefreshCw className="h-3.5 w-3.5 text-blue-500" />;
    case 'EXTRA_TOPPING':
      return <Sparkles className="h-3.5 w-3.5 text-amber-500" />;
  }
}

export function ProductModifierGroupsSection({
  station,
  productName,
  productPrice,
  productAvailable,
  productHidden = false,
  allProducts,
  editingProductId,
  modifierGroups,
  validationSummary,
  showValidationErrors,
  collapsedKeys,
  onToggleCollapse,
  onSetAllCollapsed,
  onExpandGroup,
  onModifierGroupsChange,
  onPresetStateChange,
  groupCardRefs,
}: ProductModifierGroupsSectionProps) {
  const { notify } = useAppMessages();
  const [copyDialogOpen, setCopyDialogOpen] = React.useState(false);
  const [previewDialogOpen, setPreviewDialogOpen] = React.useState(false);

  const orderedPresets = React.useMemo(
    () => getOrderedPresetsForStation(station),
    [station],
  );

  const allCollapsed =
    modifierGroups.length > 0 &&
    modifierGroups.every((g) => Boolean(collapsedKeys[g.clientKey]));

  const scrollToGroupCard = React.useCallback(
    (clientKey: string) => {
      if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
        window.requestAnimationFrame(() => {
          groupCardRefs?.current[clientKey]?.scrollIntoView?.({
            behavior: 'smooth',
            block: 'nearest',
          });
        });
      } else {
        groupCardRefs?.current[clientKey]?.scrollIntoView?.({
          behavior: 'smooth',
          block: 'nearest',
        });
      }
    },
    [groupCardRefs],
  );

  const handlePresetClick = (presetKey: ModifierPresetKey, buildFn: () => EditableModifierGroup) => {
    const existingIdx = findPresetGroupIndex(modifierGroups, presetKey);
    if (existingIdx >= 0) {
      const targetKey = modifierGroups[existingIdx].clientKey;
      onExpandGroup(targetKey);
      scrollToGroupCard(targetKey);
      return;
    }
    const created = buildFn();
    onModifierGroupsChange((prev) => [...prev, created]);
    onExpandGroup(created.clientKey);
    onPresetStateChange?.(presetKey, 'inserted');
    scrollToGroupCard(created.clientKey);
  };

  const handleAddBlankGroup = () => {
    const created = buildBlankModifierGroup();
    onModifierGroupsChange((prev) => [...prev, created]);
    onExpandGroup(created.clientKey);
    scrollToGroupCard(created.clientKey);
  };

  const handleDuplicateGroup = (groupIdx: number) => {
    const target = modifierGroups[groupIdx];
    if (!target) return;
    const cloned = duplicateModifierGroup(target, modifierGroups);
    onModifierGroupsChange((prev) => {
      const next = [...prev];
      next.splice(groupIdx + 1, 0, cloned);
      return next;
    });
    onExpandGroup(cloned.clientKey);
    scrollToGroupCard(cloned.clientKey);
  };

  const handleRemoveGroup = (groupIdx: number) => {
    const target = modifierGroups[groupIdx];
    onModifierGroupsChange((prev) => prev.filter((_, i) => i !== groupIdx));
    if (target && findPresetGroupIndex([target], 'SIZE') === 0) {
      onPresetStateChange?.('SIZE', 'removed');
    }
  };

  const handleMoveGroup = (fromIdx: number, toIdx: number) => {
    onModifierGroupsChange((prev) => moveItemByIndex(prev, fromIdx, toIdx));
  };

  const handleGroupPatch = (groupIdx: number, patch: Partial<EditableModifierGroup>) => {
    onModifierGroupsChange((prev) =>
      prev.map((g, idx) => (idx === groupIdx ? applyGroupPatch(g, patch) : g)),
    );
  };

  const handleAppendModifier = (groupIdx: number) => {
    onModifierGroupsChange((prev) =>
      prev.map((g, idx) => (idx === groupIdx ? appendBlankModifier(g) : g)),
    );
  };

  const handleMoveModifier = (groupIdx: number, fromIdx: number, toIdx: number) => {
    onModifierGroupsChange((prev) =>
      prev.map((g, idx) =>
        idx === groupIdx
          ? { ...g, modifiers: moveItemByIndex(g.modifiers, fromIdx, toIdx) }
          : g,
      ),
    );
  };

  const handleModifierPatch = (
    groupIdx: number,
    modIdx: number,
    patch: Partial<EditableModifier>,
  ) => {
    onModifierGroupsChange((prev) =>
      prev.map((g, idx) => (idx === groupIdx ? applyModifierPatch(g, modIdx, patch) : g)),
    );
  };

  const handleToggleAllowedSubstitute = (
    groupIdx: number,
    modIdx: number,
    targetName: string,
    checked: boolean,
  ) => {
    onModifierGroupsChange((prev) =>
      prev.map((g, idx) =>
        idx === groupIdx
          ? applyToggleAllowedSubstitute(g, modIdx, targetName, checked)
          : g,
      ),
    );
  };

  const handleSetAllAllowedSubstitutes = (
    groupIdx: number,
    modIdx: number,
    selectAll: boolean,
  ) => {
    onModifierGroupsChange((prev) =>
      prev.map((g, idx) =>
        idx === groupIdx ? applySetAllAllowedSubstitutes(g, modIdx, selectAll) : g,
      ),
    );
  };

  const handleRemoveModifier = (groupIdx: number, modIdx: number) => {
    onModifierGroupsChange((prev) =>
      prev.map((g, idx) => (idx === groupIdx ? applyRemoveModifier(g, modIdx) : g)),
    );
  };

  const handleConfirmCopyFromProduct = (
    sourceProduct: Product,
    strategy: 'replace' | 'append',
  ) => {
    const nextGroups = cloneModifierGroupsFromProduct(
      sourceProduct,
      modifierGroups,
      strategy,
    );
    const addedCount =
      strategy === 'replace'
        ? nextGroups.length
        : Math.max(0, nextGroups.length - modifierGroups.length);
    onModifierGroupsChange(nextGroups);
    if (strategy === 'replace') {
      nextGroups.forEach((g) => onExpandGroup(g.clientKey));
    } else {
      nextGroups.slice(modifierGroups.length).forEach((g) => onExpandGroup(g.clientKey));
    }
    notify('menu.product.copyGroupsSuccess', {
      variant: 'success',
      vars: { count: addedCount, productName: sourceProduct.name },
    });
  };

  return (
    <section className="min-w-0 max-w-full space-y-3 rounded-xl border border-border bg-card/40 p-3 sm:p-4">
      {/* Top Action Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm font-bold uppercase tracking-wider text-foreground">
          <Layers className="h-4 w-4 text-accent-text shrink-0" />
          <span className="break-words">2. Các Nhóm Tuỳ Chọn Trong Sản Phẩm ({modifierGroups.length})</span>
          {validationSummary.hasWarnings ? (
            <Badge
              variant="outline"
              className="border-amber-500/60 bg-amber-500/10 text-[11px] font-semibold normal-case text-amber-800 dark:text-amber-200"
            >
              Có cảnh báo vận hành
            </Badge>
          ) : null}
        </div>

        <div className="flex max-w-full flex-wrap items-center gap-1.5">
          {modifierGroups.length >= 2 ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-auto min-h-8 max-w-full whitespace-normal gap-1.5 px-2.5 py-1 text-xs"
              data-testid="toggle-all-groups-collapse-btn"
              onClick={() => onSetAllCollapsed(!allCollapsed)}
            >
              {allCollapsed ? (
                <>
                  <ChevronsUpDown className="h-3.5 w-3.5 shrink-0" />
                  <span>Mở tất cả</span>
                </>
              ) : (
                <>
                  <ChevronsDownUp className="h-3.5 w-3.5 shrink-0" />
                  <span>Thu gọn tất cả</span>
                </>
              )}
            </Button>
          ) : null}

          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-auto min-h-8 max-w-full whitespace-normal gap-1.5 px-2.5 py-1 text-xs"
            data-testid="preview-modifier-groups-btn"
            onClick={() => setPreviewDialogOpen(true)}
          >
            <Eye className="h-3.5 w-3.5 shrink-0" />
            <span>Xem thử POS &amp; QR</span>
          </Button>

          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-auto min-h-8 max-w-full whitespace-normal gap-1.5 px-2.5 py-1 text-xs"
            data-testid="copy-modifier-groups-btn"
            onClick={() => setCopyDialogOpen(true)}
          >
            <Copy className="h-3.5 w-3.5 shrink-0" />
            <span>Chép từ món khác</span>
          </Button>

          <Button
            type="button"
            size="sm"
            onClick={handleAddBlankGroup}
            data-testid="add-blank-modifier-group-btn"
            className="h-auto min-h-8 max-w-full whitespace-normal gap-1 px-2.5 py-1 text-xs font-semibold"
          >
            <Plus className="h-3.5 w-3.5 shrink-0" />
            <span>Tự thêm nhóm tuỳ chọn</span>
          </Button>
        </div>
      </div>

      {/* Contextual Station-Ordered Quick Preset Bar */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium text-muted-foreground">Chèn mẫu nhanh:</span>
        {orderedPresets.map((preset) => {
          const isInserted = findPresetGroupIndex(modifierGroups, preset.key) >= 0;
          return (
            <Button
              key={preset.key}
              type="button"
              size="sm"
              variant="outline"
              data-testid={`preset-btn-${preset.key}`}
              data-added={isInserted ? 'true' : 'false'}
              onClick={() => handlePresetClick(preset.key, preset.build)}
              className={cn(
                'h-auto min-h-8 max-w-full whitespace-normal gap-1.5 px-2.5 py-1 text-left text-xs transition-colors',
                isInserted
                  ? 'border-emerald-500/60 bg-emerald-500/10 text-emerald-800 hover:bg-emerald-500/15 dark:text-emerald-200'
                  : 'border-dashed',
              )}
              title={
                isInserted
                  ? 'Nhóm mẫu này đã có trong danh sách — Bấm để mở & cuộn tới nhóm'
                  : `Chèn mẫu "${preset.label}"`
              }
            >
              {isInserted ? (
                <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-300" />
              ) : (
                getPresetIcon(preset.key)
              )}
              <span>{preset.label}</span>
              {isInserted ? (
                <span className="text-[10px] font-semibold opacity-80">✓ Đã thêm</span>
              ) : null}
            </Button>
          );
        })}
      </div>

      {modifierGroups.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border p-5 text-center text-xs sm:text-sm text-muted-foreground">
          Sản phẩm này chưa có nhóm tuỳ chọn nào. Bạn có thể bấm{' '}
          <span className="font-semibold text-foreground">Chèn mẫu nhanh</span>,{' '}
          <span className="font-semibold text-foreground">Chép từ món khác</span> hoặc{' '}
          <span className="font-semibold text-foreground">Tự thêm nhóm tuỳ chọn</span>.
        </div>
      ) : (
        <div className="space-y-3">
          {modifierGroups.map((group, gIdx) => (
            <ModifierGroupCard
              key={group.clientKey}
              group={group}
              groupIndex={gIdx}
              totalGroups={modifierGroups.length}
              isCollapsed={Boolean(collapsedKeys[group.clientKey])}
              validation={validationSummary.groupResults[group.clientKey]}
              showErrors={showValidationErrors}
              onToggleCollapse={onToggleCollapse}
              onMoveGroup={handleMoveGroup}
              onDuplicateGroup={handleDuplicateGroup}
              onRemoveGroup={handleRemoveGroup}
              onGroupPatch={handleGroupPatch}
              onAppendModifier={handleAppendModifier}
              onMoveModifier={handleMoveModifier}
              onModifierPatch={handleModifierPatch}
              onToggleAllowedSubstitute={handleToggleAllowedSubstitute}
              onSetAllAllowedSubstitutes={handleSetAllAllowedSubstitutes}
              onRemoveModifier={handleRemoveModifier}
              cardRef={(el) => {
                if (groupCardRefs) {
                  groupCardRefs.current[group.clientKey] = el;
                }
              }}
            />
          ))}
        </div>
      )}

      <CopyModifierGroupsDialog
        open={copyDialogOpen}
        onOpenChange={setCopyDialogOpen}
        allProducts={allProducts}
        editingProductId={editingProductId}
        hasExistingGroups={modifierGroups.length > 0}
        onConfirmCopy={handleConfirmCopyFromProduct}
      />

      <ProductModifierPreviewDialog
        open={previewDialogOpen}
        onOpenChange={setPreviewDialogOpen}
        productName={productName}
        productPrice={productPrice}
        productAvailable={productAvailable}
        productHidden={productHidden}
        station={station}
        modifierGroups={modifierGroups}
      />
    </section>
  );
}
