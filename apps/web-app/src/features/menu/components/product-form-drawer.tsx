import {
  getProductAvailabilityStatus,
  isDrinkSizeCategoryName,
  toProductAvailabilityFlags,
  type CreateProductInput,
  type MdmItem,
  type Product,
  type ProductAvailabilityStatus,
  type ProductStation,
} from '@fnb/shared';
import * as React from 'react';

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
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { useAppMessages } from '@/hooks/use-app-messages';
import { DEFAULT_KITCHEN_STATIONS, type KitchenStationOption } from '@/lib/menu-sync';
import {
  useCreateProductMutation,
  useUpdateProductMutation,
} from '../api/menu-admin.api';
import {
  buildProductFormSnapshot,
  buildSaveModifierGroupsPayload,
  buildSizePresetGroup,
  findPresetGroupIndex,
  hydrateEditableModifierGroups,
  validateEditableModifierGroups,
  type EditableComboItem,
  type EditableModifierGroup,
  type GroupValidationResult,
  type ModifierPresetKey,
} from '../utils/product-modifier-presets';
import {
  ProductBasicInfoSection,
  ProductComboSection,
} from './product-basic-and-combo-sections';
import { ProductModifierGroupsSection } from './product-modifier-groups-section';

interface ProductFormDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editingProduct: Product | null;
  allProducts: Product[];
  categories: MdmItem[];
  stations?: KitchenStationOption[];
  onOpenCategoryManager: () => void;
  onOpenStationManager?: () => void;
}

function pickFirstGroupValidationReason(res: GroupValidationResult | undefined): string {
  if (!res) return 'Cấu hình nhóm tuỳ chọn chưa hợp lệ';
  if (res.groupNameError) return res.groupNameError;
  if (res.maxSelectError) return res.maxSelectError;
  if (res.defaultOverLimitError) return res.defaultOverLimitError;
  if (res.substitutionCountError) return res.substitutionCountError;
  const firstModErr = Object.values(res.modifierErrors)[0];
  if (firstModErr?.nameError) return firstModErr.nameError;
  if (firstModErr?.priceError) return firstModErr.priceError;
  return 'Cấu hình nhóm tuỳ chọn chưa hợp lệ';
}

/** Drawer form for creating and configuring menu items, combos, and dynamic modifier groups. */
export function ProductFormDrawer({
  open,
  onOpenChange,
  editingProduct,
  allProducts,
  categories,
  stations = DEFAULT_KITCHEN_STATIONS,
  onOpenCategoryManager,
  onOpenStationManager,
}: ProductFormDrawerProps) {
  const { notify, resolveErrorMessage } = useAppMessages();
  const [name, setName] = React.useState('');
  const [subtitle, setSubtitle] = React.useState('');
  const [station, setStation] = React.useState<ProductStation>('BEP_NAU');
  const [categoryId, setCategoryId] = React.useState<number | null>(null);
  const [price, setPrice] = React.useState<string>('69000');
  const [sortOrder, setSortOrder] = React.useState<string>('1');
  const [availabilityStatus, setAvailabilityStatus] =
    React.useState<ProductAvailabilityStatus>('AVAILABLE');
  const [modifierGroups, setModifierGroups] = React.useState<EditableModifierGroup[]>([]);
  const [comboItems, setComboItems] = React.useState<EditableComboItem[]>([]);
  const [collapsedKeys, setCollapsedKeys] = React.useState<Record<string, boolean>>({});
  const [initialSnapshot, setInitialSnapshot] = React.useState<string>('');
  const [showValidationErrors, setShowValidationErrors] = React.useState(false);
  const [dismissedAutoDrinkSize, setDismissedAutoDrinkSize] = React.useState(false);
  const [unsavedConfirmOpen, setUnsavedConfirmOpen] = React.useState(false);

  const sessionKeyRef = React.useRef<string | null>(null);
  const groupCardRefs = React.useRef<Record<string, HTMLDivElement | null>>({});

  const createMutation = useCreateProductMutation();
  const updateMutation = useUpdateProductMutation();

  const physicalProducts = React.useMemo(
    () => allProducts.filter((p) => p.station !== 'COMBO' && p.id !== editingProduct?.id),
    [allProducts, editingProduct],
  );

  const maxSortOrder = React.useMemo(
    () => (editingProduct ? Math.max(1, allProducts.length) : allProducts.length + 1),
    [editingProduct, allProducts.length],
  );

  React.useEffect(() => {
    if (!open) {
      sessionKeyRef.current = null;
      setUnsavedConfirmOpen(false);
      return;
    }

    const targetKey = editingProduct ? `edit:${editingProduct.id}` : 'create';
    if (sessionKeyRef.current === targetKey) return;
    sessionKeyRef.current = targetKey;

    if (editingProduct) {
      const initName = editingProduct.name;
      const initSubtitle = editingProduct.subtitle ?? '';
      const initStation = editingProduct.station;
      const initCategoryId = editingProduct.categoryId ?? null;
      const initPrice = String(editingProduct.price);
      const fallbackIdx = allProducts.findIndex((p) => p.id === editingProduct.id);
      const resolvedSortOrder =
        editingProduct.sortOrder >= 1
          ? editingProduct.sortOrder
          : fallbackIdx >= 0
            ? fallbackIdx + 1
            : 1;
      const initSortOrder = String(resolvedSortOrder);
      const initStatus = getProductAvailabilityStatus(editingProduct);
      const initFlags = toProductAvailabilityFlags(initStatus);
      const initGroups = hydrateEditableModifierGroups(editingProduct.modifierGroups);
      const initCombo = editingProduct.comboItems.map((c) => ({
        productId: c.productId,
        quantity: c.quantity,
      }));
      const nextCollapsed: Record<string, boolean> = {};
      if (initGroups.length >= 3) {
        for (const g of initGroups) {
          nextCollapsed[g.clientKey] = true;
        }
      }

      setName(initName);
      setSubtitle(initSubtitle);
      setStation(initStation);
      setCategoryId(initCategoryId);
      setPrice(initPrice);
      setSortOrder(initSortOrder);
      setAvailabilityStatus(initStatus);
      setModifierGroups(initGroups);
      setComboItems(initCombo);
      setCollapsedKeys(nextCollapsed);
      setShowValidationErrors(false);
      setDismissedAutoDrinkSize(false);
      setInitialSnapshot(
        buildProductFormSnapshot({
          name: initName,
          subtitle: initSubtitle,
          station: initStation,
          categoryId: initCategoryId,
          price: initPrice,
          sortOrder: initSortOrder,
          isAvailable: initFlags.isAvailable,
          isHidden: initFlags.isHidden,
          comboItems: initCombo,
          modifierGroups: initGroups,
        }),
      );
    } else {
      const firstCat =
        categories.find((c) => c.metadata?.defaultStation === 'BEP_NAU') ?? categories[0];
      const initCategoryId = firstCat ? firstCat.id : null;
      const initSortOrder = String(allProducts.length + 1);
      const initPrice = '69000';
      const initStation: ProductStation = 'BEP_NAU';

      setName('');
      setSubtitle('');
      setStation(initStation);
      setCategoryId(initCategoryId);
      setPrice(initPrice);
      setSortOrder(initSortOrder);
      setAvailabilityStatus('AVAILABLE');
      setModifierGroups([]);
      setComboItems([]);
      setCollapsedKeys({});
      setShowValidationErrors(false);
      setDismissedAutoDrinkSize(false);
      setInitialSnapshot(
        buildProductFormSnapshot({
          name: '',
          subtitle: '',
          station: initStation,
          categoryId: initCategoryId,
          price: initPrice,
          sortOrder: initSortOrder,
          isAvailable: true,
          isHidden: false,
          comboItems: [],
          modifierGroups: [],
        }),
      );
    }
  }, [open, editingProduct, categories, allProducts]);

  const currentFlags = React.useMemo(
    () => toProductAvailabilityFlags(availabilityStatus),
    [availabilityStatus],
  );

  const currentSnapshot = React.useMemo(
    () =>
      buildProductFormSnapshot({
        name,
        subtitle,
        station,
        categoryId,
        price,
        sortOrder,
        isAvailable: currentFlags.isAvailable,
        isHidden: currentFlags.isHidden,
        comboItems,
        modifierGroups,
      }),
    [name, subtitle, station, categoryId, price, sortOrder, currentFlags, comboItems, modifierGroups],
  );

  const isDirty = open && initialSnapshot !== '' && currentSnapshot !== initialSnapshot;

  const validationSummary = React.useMemo(
    () => validateEditableModifierGroups(modifierGroups),
    [modifierGroups],
  );

  const handleCategoryChange = (nextCategoryId: number | null) => {
    setCategoryId(nextCategoryId);
    if (nextCategoryId !== null && station !== 'COMBO') {
      const matched = categories.find((c) => c.id === nextCategoryId);
      const defaultStation = matched?.metadata?.defaultStation;
      if (typeof defaultStation === 'string' && defaultStation.trim()) {
        setStation(defaultStation as ProductStation);
      }
      if (!editingProduct && !dismissedAutoDrinkSize && isDrinkSizeCategoryName(matched?.name)) {
        setModifierGroups((prev) => {
          if (findPresetGroupIndex(prev, 'SIZE') >= 0) return prev;
          return [buildSizePresetGroup(), ...prev];
        });
      }
    }
  };

  const handlePresetStateChange = React.useCallback(
    (presetKey: ModifierPresetKey, action: 'inserted' | 'removed') => {
      if (presetKey !== 'SIZE') return;
      setDismissedAutoDrinkSize(action === 'removed');
    },
    [],
  );

  const handleToggleCollapse = React.useCallback((clientKey: string) => {
    setCollapsedKeys((prev) => ({
      ...prev,
      [clientKey]: !prev[clientKey],
    }));
  }, []);

  const handleSetAllCollapsed = React.useCallback(
    (collapsed: boolean) => {
      const next: Record<string, boolean> = {};
      for (const g of modifierGroups) {
        next[g.clientKey] = collapsed;
      }
      setCollapsedKeys(next);
    },
    [modifierGroups],
  );

  const handleExpandGroup = React.useCallback((clientKey: string) => {
    setCollapsedKeys((prev) => {
      if (!prev[clientKey]) return prev;
      return { ...prev, [clientKey]: false };
    });
  }, []);

  const handleSheetOpenChange = (nextOpen: boolean) => {
    if (nextOpen) {
      onOpenChange(true);
      return;
    }
    if (isDirty) {
      setUnsavedConfirmOpen(true);
      return;
    }
    onOpenChange(false);
  };

  const focusFirstValidationError = (groupKey?: string, inputId?: string) => {
    const focusTarget = () => {
      if (inputId && typeof document !== 'undefined') {
        const inputEl = document.getElementById(inputId);
        if (inputEl) {
          inputEl.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
          (inputEl as HTMLElement).focus?.();
          return;
        }
      }
      if (groupKey) {
        groupCardRefs.current[groupKey]?.scrollIntoView?.({
          behavior: 'smooth',
          block: 'center',
        });
      }
    };

    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(focusTarget);
      });
    } else {
      focusTarget();
    }
  };

  const handleSave = async () => {
    const trimmedName = name.trim();
    if (!trimmedName) {
      notify('menu.product.missingName', { variant: 'destructive' });
      return;
    }

    const numericPrice = Number(price);
    if (!Number.isFinite(numericPrice) || numericPrice < 0) {
      notify('menu.product.invalidPrice', { variant: 'destructive' });
      return;
    }

    if (station === 'COMBO' && comboItems.length === 0) {
      notify('menu.product.comboRequiresItems', { variant: 'destructive' });
      return;
    }

    if (!validationSummary.isValid) {
      setShowValidationErrors(true);
      if (validationSummary.firstErrorGroupKey) {
        handleExpandGroup(validationSummary.firstErrorGroupKey);
      }
      const firstGroupRes = validationSummary.firstErrorGroupKey
        ? validationSummary.groupResults[validationSummary.firstErrorGroupKey]
        : undefined;
      notify('menu.product.modifierGroupInvalidRule', {
        variant: 'destructive',
        vars: { reason: pickFirstGroupValidationReason(firstGroupRes) },
      });
      focusFirstValidationError(
        validationSummary.firstErrorGroupKey,
        validationSummary.firstErrorInputId,
      );
      return;
    }

    const rawSort = Number.parseInt(sortOrder || String(maxSortOrder), 10);
    const clampedSortOrder = Number.isFinite(rawSort)
      ? Math.min(maxSortOrder, Math.max(1, rawSort))
      : maxSortOrder;
    const payload: CreateProductInput = {
      name: trimmedName,
      subtitle: subtitle.trim() ? subtitle.trim() : null,
      categoryId,
      price: numericPrice,
      station,
      isAvailable: currentFlags.isAvailable,
      isHidden: currentFlags.isHidden,
      sortOrder: clampedSortOrder,
      comboItems: station === 'COMBO' ? comboItems : [],
      modifierGroups: buildSaveModifierGroupsPayload(modifierGroups),
    };

    try {
      if (editingProduct) {
        await updateMutation.mutateAsync({ id: editingProduct.id, body: payload });
        notify('menu.product.updateSuccess', {
          variant: 'success',
          vars: { productName: trimmedName },
        });
      } else {
        await createMutation.mutateAsync(payload);
        notify('menu.product.createSuccess', {
          variant: 'success',
          vars: { productName: trimmedName },
        });
      }
      onOpenChange(false);
    } catch (error) {
      const resolvedErr = resolveErrorMessage(
        'menu.product.saveError',
        error,
        'Không thể lưu cấu hình sản phẩm',
      );
      notify('menu.product.saveError', {
        variant: 'destructive',
        vars: { reason: resolvedErr.description ?? 'Không thể lưu cấu hình sản phẩm' },
      });
    }
  };

  return (
    <>
      <Sheet open={open} onOpenChange={handleSheetOpenChange}>
        <SheetContent
          side="right"
          flush
          className="w-full max-w-[100vw] sm:w-[min(96vw,56rem)] sm:max-w-[96vw] lg:w-[min(94vw,68rem)] xl:w-[min(92vw,76rem)] 2xl:w-[min(88vw,84rem)]"
          data-testid="product-form-drawer"
        >
          <SheetHeader flush>
            <SheetTitle className="text-base sm:text-xl font-bold leading-snug">
              {editingProduct
                ? `Cấu hình món: ${editingProduct.name}`
                : 'Thêm món mới vào Thực đơn'}
            </SheetTitle>
            <SheetDescription className="text-xs sm:text-sm">
              Thiết lập Phân cấp 3 tầng (Khu vực Bếp → Danh mục con → Sản phẩm + Subtitle động) và các nhóm tuỳ chọn linh hoạt.
            </SheetDescription>
          </SheetHeader>

          <SheetBody className="space-y-4">
            <ProductBasicInfoSection
              name={name}
              subtitle={subtitle}
              station={station}
              categoryId={categoryId}
              price={price}
              sortOrder={sortOrder}
              maxSortOrder={maxSortOrder}
              availabilityStatus={availabilityStatus}
              stations={stations}
              categories={categories}
              onNameChange={setName}
              onSubtitleChange={setSubtitle}
              onStationChange={setStation}
              onCategoryChange={handleCategoryChange}
              onPriceChange={setPrice}
              onSortOrderChange={setSortOrder}
              onAvailabilityStatusChange={setAvailabilityStatus}
              onOpenCategoryManager={onOpenCategoryManager}
              onOpenStationManager={onOpenStationManager}
            />

            {station === 'COMBO' ? (
              <ProductComboSection
                comboItems={comboItems}
                physicalProducts={physicalProducts}
                onComboItemsChange={setComboItems}
              />
            ) : null}

            <ProductModifierGroupsSection
              station={station}
              productName={name}
              productPrice={Number(price) || 0}
              productAvailable={currentFlags.isAvailable}
              productHidden={currentFlags.isHidden}
              allProducts={allProducts}
              editingProductId={editingProduct?.id ?? null}
              modifierGroups={modifierGroups}
              validationSummary={validationSummary}
              showValidationErrors={showValidationErrors}
              collapsedKeys={collapsedKeys}
              onToggleCollapse={handleToggleCollapse}
              onSetAllCollapsed={handleSetAllCollapsed}
              onExpandGroup={handleExpandGroup}
              onModifierGroupsChange={setModifierGroups}
              onPresetStateChange={handlePresetStateChange}
              groupCardRefs={groupCardRefs}
            />
          </SheetBody>

          <SheetFooter flush>
            <Button
              type="button"
              variant="outline"
              onClick={() => handleSheetOpenChange(false)}
            >
              Huỷ bỏ
            </Button>
            <Button
              type="button"
              data-testid="save-product-submit-btn"
              onClick={() => void handleSave()}
              disabled={createMutation.isPending || updateMutation.isPending}
              className="font-bold"
            >
              {editingProduct ? 'Lưu cấu hình sản phẩm' : 'Tạo sản phẩm vào Thực đơn'}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <Dialog open={unsavedConfirmOpen} onOpenChange={setUnsavedConfirmOpen}>
        <DialogContent
          flush
          className="w-[calc(100vw-1rem)] sm:max-w-md"
          data-testid="product-drawer-unsaved-dialog"
        >
          <DialogHeader flush>
            <DialogTitle className="text-base">Bạn có thay đổi chưa lưu</DialogTitle>
            <DialogDescription className="text-xs">
              Nếu đóng ngay bây giờ, các chỉnh sửa trong món này sẽ bị mất.
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="text-sm text-muted-foreground">
            Bạn muốn tiếp tục chỉnh sửa hay bỏ toàn bộ thay đổi chưa lưu?
          </DialogBody>
          <DialogFooter flush>
            <Button
              type="button"
              variant="outline"
              data-testid="unsaved-continue-editing-btn"
              onClick={() => setUnsavedConfirmOpen(false)}
            >
              Tiếp tục chỉnh sửa
            </Button>
            <Button
              type="button"
              variant="destructive"
              data-testid="unsaved-discard-close-btn"
              onClick={() => {
                setUnsavedConfirmOpen(false);
                onOpenChange(false);
              }}
            >
              Bỏ thay đổi &amp; Đóng
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
