import {
  analyzeQrTakeawayNote,
  cleanQrNoteAfterConversion,
  formatModifierLabel,
  formatProductNameWithSize,
  resolveQrNoteProductContext,
  type Product,
  type PublicMenuActiveOrder,
  type QrTakeawayNoteIssue,
} from '@fnb/shared';
import {
  AlertTriangle,
  ChevronUp,
  ClipboardList,
  Loader2,
  Minus,
  Pencil,
  Plus,
  PlusCircle,
  ShoppingBag,
  Trash2,
  X,
} from 'lucide-react';
import * as React from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetKeyboardDoneButton,
  SheetKeyboardHidden,
  SheetKeyboardScrollSync,
  SheetKeyboardVisible,
  SheetTitle,
} from '@/components/ui/sheet';
import { useAppMessages } from '@/hooks/use-app-messages';
import { useStoreSettings } from '@/hooks/use-store-settings';
import { cn } from '@/utils/cn';
import type {
  ReconciledCartLineItem,
  TakeawayCartProductContext,
} from '../utils/qr-cart-storage';

interface AddonServingModeToggleProps {
  variant: 'bar' | 'sheet';
  addonIsTakeawayBatch: boolean;
  onChange: (takeaway: boolean) => void;
}

function AddonServingModeToggle({
  variant,
  addonIsTakeawayBatch,
  onChange,
}: AddonServingModeToggleProps) {
  const isBar = variant === 'bar';
  const modePrefix = isBar ? 'qr-addon-mode' : 'qr-sheet-addon-mode';
  const paddingClass = isBar ? 'min-h-8 px-2.5 py-1' : 'min-h-8 sm:min-h-9 px-2.5 sm:px-3 py-1';

  return (
    <div
      data-testid={isBar ? 'qr-addon-serving-mode-bar' : 'qr-sheet-addon-serving-mode'}
      className={cn(
        'flex items-center justify-between gap-2 rounded-xl border',
        isBar ? 'bg-muted/40 px-2.5 py-1.5' : 'bg-muted/30 px-2.5 py-2',
      )}
    >
      <span className="text-xs sm:text-[13px] font-bold text-foreground whitespace-nowrap shrink-0">
        Lượt gọi này:
      </span>
      <div
        className={cn(
          'inline-flex shrink-0 rounded-lg border bg-background p-0.5',
          isBar && 'shadow-2xs',
        )}
      >
        <button
          type="button"
          data-testid={`${modePrefix}-dine-in`}
          aria-pressed={!addonIsTakeawayBatch}
          onClick={() => onChange(false)}
          className={cn(
            'whitespace-nowrap rounded-md text-xs sm:text-[13px] font-bold transition-colors',
            paddingClass,
            !addonIsTakeawayBatch
              ? 'bg-primary text-primary-foreground shadow-2xs'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          Dùng tại bàn
        </button>
        <button
          type="button"
          data-testid={`${modePrefix}-takeaway`}
          aria-pressed={addonIsTakeawayBatch}
          onClick={() => onChange(true)}
          className={cn(
            'whitespace-nowrap rounded-md text-xs sm:text-[13px] font-bold transition-colors',
            paddingClass,
            addonIsTakeawayBatch
              ? 'bg-amber-700 text-white shadow-2xs'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          Mang về
        </button>
      </div>
    </div>
  );
}

interface QrFloatingActionBarsProps {
  activeOrder: PublicMenuActiveOrder | null;
  cartLength: number;
  placedTotalQty: number;
  cartCount: number;
  cartTotal: number;
  hasUnavailableCartItem: boolean;
  unavailableWarningTitle: string | null;
  isAddonForDineIn: boolean;
  addonIsTakeawayBatch: boolean;
  resolvedActiveOrderId: number | undefined;
  isSubmitting: boolean;
  isPaidLocked: boolean;
  isTakeawayWaitingPickup?: boolean;
  isDetachedReadOnly?: boolean;
  onAddonModeChange: (takeaway: boolean) => void;
  onOpenPlacedOrders: () => void;
  onOpenCart: () => void;
  onSubmitOrder: () => void;
}

/** Floating bottom action bars for viewing placed items and submitting the current QR cart. */
export function QrFloatingActionBars({
  activeOrder,
  cartLength,
  placedTotalQty,
  cartCount,
  cartTotal,
  hasUnavailableCartItem,
  unavailableWarningTitle,
  isAddonForDineIn,
  addonIsTakeawayBatch,
  resolvedActiveOrderId,
  isSubmitting,
  isPaidLocked,
  isTakeawayWaitingPickup = false,
  isDetachedReadOnly = false,
  onAddonModeChange,
  onOpenPlacedOrders,
  onOpenCart,
  onSubmitOrder,
}: QrFloatingActionBarsProps) {
  if (!activeOrder && cartLength === 0) return null;

  return (
    <div
      data-qr-floating-bars="true"
      className="fixed inset-x-0 bottom-[var(--app-visual-bottom-inset)] z-40 mx-auto max-w-md md:max-w-2xl lg:max-w-3xl space-y-2 px-3 pt-2 pb-safe"
    >
      {activeOrder ? (
        <div className="flex items-stretch gap-2">
          <button
            type="button"
            data-testid="qr-placed-orders-bar"
            onClick={onOpenPlacedOrders}
            className="flex flex-1 items-center justify-between gap-2 rounded-2xl border border-emerald-500/40 bg-card/95 px-3.5 py-2.5 text-left shadow-lg backdrop-blur-md transition hover:border-emerald-500 active:scale-[0.99] min-w-0"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-600/15 text-emerald-600 dark:text-emerald-400">
                <ClipboardList className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <div className="text-[13px] sm:text-sm font-bold text-foreground">
                  Món đã gọi ({placedTotalQty} món)
                </div>
                <div className="text-xs sm:text-[13px] font-semibold text-emerald-600 dark:text-emerald-400 [overflow-wrap:anywhere]">
                  Tạm tính: {activeOrder.totalAmount.toLocaleString('vi-VN')} đ
                  <span className="hidden sm:inline"> • Bấm xem chi tiết</span>
                </div>
              </div>
            </div>
            <Badge variant="outline" className="shrink-0 border-emerald-500/40 text-emerald-700 dark:text-emerald-300 text-xs">
              Xem lại
            </Badge>
          </button>
        </div>
      ) : null}

      {cartLength > 0 ? (
        <div className="rounded-2xl border border-primary/40 bg-card/95 p-2.5 shadow-2xl backdrop-blur-md space-y-2">
          {hasUnavailableCartItem && unavailableWarningTitle ? (
            <div
              data-testid="qr-cart-unavailable-warning"
              role="alert"
              className="rounded-lg border border-red-500/40 bg-red-50 px-2.5 py-1.5 text-xs font-semibold text-red-800 dark:bg-red-950/60 dark:text-red-200"
            >
              {unavailableWarningTitle}
            </div>
          ) : null}
          {isAddonForDineIn ? (
            <AddonServingModeToggle
              variant="bar"
              addonIsTakeawayBatch={addonIsTakeawayBatch}
              onChange={onAddonModeChange}
            />
          ) : null}
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
            <button
              type="button"
              onClick={onOpenCart}
              className="flex min-w-0 max-w-full items-center gap-2.5 text-left transition active:scale-[0.98]"
              aria-label="Xem chi tiết giỏ hàng"
            >
              <div className="relative flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-sm">
                <ShoppingBag className="h-5 w-5 shrink-0" />
                <span className="absolute -right-1 -top-1 flex h-6 min-w-6 items-center justify-center rounded-full bg-amber-700 px-1 text-xs font-extrabold text-white ring-2 ring-background tabular-nums">
                  {cartCount}
                </span>
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1">
                  <span className="text-[13px] sm:text-sm font-semibold text-foreground whitespace-nowrap">Giỏ hàng</span>
                  <ChevronUp className="h-4 w-4 shrink-0 text-muted-foreground" />
                </div>
                <p className="text-[15px] sm:text-base font-extrabold text-price tabular-nums [overflow-wrap:anywhere]">
                  {cartTotal.toLocaleString('vi-VN')} đ
                </p>
              </div>
            </button>

            <Button
              type="button"
              data-testid="qr-submit-order-btn"
              disabled={
                isSubmitting ||
                hasUnavailableCartItem ||
                isPaidLocked ||
                isTakeawayWaitingPickup ||
                isDetachedReadOnly
              }
              onClick={onSubmitOrder}
              className="ml-auto h-auto min-h-12 max-w-full whitespace-normal rounded-xl bg-primary px-3.5 py-2 text-[13px] font-bold text-primary-foreground shadow-sm hover:bg-primary/90 active:scale-[0.98] sm:px-4 sm:text-sm"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin shrink-0" />
                  <span>Đang gửi...</span>
                </>
              ) : isPaidLocked || isTakeawayWaitingPickup ? (
                "Đã thanh toán — Bấm 'Gọi đơn mới'"
              ) : isDetachedReadOnly ? (
                'Đơn đang thu tại quầy'
              ) : hasUnavailableCartItem ? (
                'Có món hết hàng'
              ) : (
                `${resolvedActiveOrderId ? 'Gửi gọi thêm' : 'Gửi đặt món'} (${cartCount})`
              )}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

interface QrCartSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  resolvedTableName: string;
  cartCount: number;
  cartTotal: number;
  reconciledCart: ReconciledCartLineItem[];
  hasUnavailableCartItem: boolean;
  hasPriceChangedCartItem: boolean;
  unavailableWarningTitle: string | null;
  priceChangedTitle: string;
  isTakeaway: boolean;
  resolvedActiveOrderId: number | undefined;
  takeawayNote: string;
  isAddonForDineIn: boolean;
  addonIsTakeawayBatch: boolean;
  isSubmitting: boolean;
  isPaidLocked: boolean;
  isTakeawayWaitingPickup?: boolean;
  isDetachedReadOnly?: boolean;
  onClearCart: () => void;
  onUpdateQuantity: (key: string, delta: number) => void;
  onRemoveItem: (key: string) => void;
  onTakeawayNoteChange: (note: string) => void;
  onAddonModeChange: (takeaway: boolean) => void;
  onSubmitOrder: () => void;
  cartProductsForNoteGuard?: readonly TakeawayCartProductContext[];
  standaloneAddonProducts?: readonly Product[];
  onQuickAddStandaloneProduct?: (productId: number, quantity: number) => void;
  onEditItem?: (key: string) => void;
  noteErrorCartKeys?: ReadonlySet<string>;
  noteErrorMessagesByKey?: ReadonlyMap<string, string>;
}

/** Bottom cart drawer for reviewing selected items, updating quantities, and confirming submission. */
export function QrCartSheet({
  open,
  onOpenChange,
  resolvedTableName,
  cartCount,
  cartTotal,
  reconciledCart,
  hasUnavailableCartItem,
  hasPriceChangedCartItem,
  unavailableWarningTitle,
  priceChangedTitle,
  isTakeaway,
  resolvedActiveOrderId,
  takeawayNote,
  isAddonForDineIn,
  addonIsTakeawayBatch,
  isSubmitting,
  isPaidLocked,
  isTakeawayWaitingPickup = false,
  isDetachedReadOnly = false,
  onClearCart,
  onUpdateQuantity,
  onRemoveItem,
  onTakeawayNoteChange,
  onAddonModeChange,
  onSubmitOrder,
  cartProductsForNoteGuard = [],
  standaloneAddonProducts = [],
  onQuickAddStandaloneProduct,
  onEditItem,
  noteErrorCartKeys,
  noteErrorMessagesByKey,
}: QrCartSheetProps) {
  const { notify, resolveMessage } = useAppMessages();
  const { settings } = useStoreSettings();
  const noteGuardConfig = settings.qr.noteGuard;
  const takeawayNoteSectionRef = React.useRef<HTMLDivElement | null>(null);

  const shouldCheckTakeawayNote = isTakeaway && !resolvedActiveOrderId;

  const liveTakeawayAnalysis = React.useMemo(() => {
    if (!shouldCheckTakeawayNote) {
      return { blockingIssues: [] as QrTakeawayNoteIssue[], posReviewFlags: [], hasBlockingIssue: false };
    }
    return analyzeQrTakeawayNote({
      note: takeawayNote,
      cartProducts: cartProductsForNoteGuard,
      standaloneAddonProducts,
      config: noteGuardConfig,
    });
  }, [shouldCheckTakeawayNote, takeawayNote, cartProductsForNoteGuard, standaloneAddonProducts, noteGuardConfig]);

  const handleAddStandaloneAndCleanNote = (issue: QrTakeawayNoteIssue) => {
    if (issue.standaloneProductId != null && onQuickAddStandaloneProduct) {
      onQuickAddStandaloneProduct(issue.standaloneProductId, issue.detectedQuantity);
      const cleaned = cleanQrNoteAfterConversion(takeawayNote, issue);
      onTakeawayNoteChange(cleaned);
      const addedPrice =
        (issue.standaloneProductPrice ?? issue.extraPrice) * issue.detectedQuantity;
      notify('qr.noteGuard.convertedToast', {
        variant: 'success',
        vars: {
          itemName: issue.standaloneProductName ?? issue.modifierName,
          price: addedPrice.toLocaleString('vi-VN'),
        },
      });
    }
  };

  const handleRemoveTakeawayIssue = (issue: QrTakeawayNoteIssue) => {
    const cleaned = cleanQrNoteAfterConversion(takeawayNote, issue);
    onTakeawayNoteChange(cleaned);
  };
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        data-testid="qr-cart-sheet"
        className="group/qr-cart mx-auto w-full max-w-md md:max-w-2xl lg:max-w-3xl h-auto max-h-[90vh] supports-[height:90dvh]:max-h-[90dvh] rounded-t-3xl border-t bg-background px-4 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6 sm:pt-3 sm:pb-[max(1.5rem,env(safe-area-inset-bottom))] shadow-2xl flex flex-col gap-3 [@media(max-height:580px)]:gap-1.5 [@media(max-height:580px)]:pb-[max(0.5rem,env(safe-area-inset-bottom))]"
      >
        <SheetKeyboardScrollSync
          targetRef={takeawayNoteSectionRef}
          scrollOnClose={liveTakeawayAnalysis.blockingIssues.length > 0}
        />
        <div className="contents [@media(max-height:520px)]:flex [@media(max-height:520px)]:min-h-0 [@media(max-height:520px)]:flex-1 [@media(max-height:520px)]:flex-col [@media(max-height:520px)]:gap-1.5 [@media(max-height:520px)]:overflow-y-auto [@media(max-height:520px)]:group-data-[keyboard-open=true]/qr-cart:overflow-hidden">
        <SheetHeader className="max-h-[calc(32dvh/var(--page-zoom,1))] shrink-0 overflow-y-auto overscroll-contain border-b pb-3 pr-10 text-left [@media(max-height:580px)]:pb-1.5 [@media(max-height:520px)]:max-h-none [@media(max-height:520px)]:group-data-[keyboard-open=true]/qr-cart:max-h-[calc(32dvh/var(--page-zoom,1))]">
          <SheetTitle className="text-lg font-bold flex flex-wrap items-center gap-2">
            <ShoppingBag className="h-5 w-5 text-accent-text shrink-0" />
            <span>Giỏ hàng ({cartCount} món)</span>
            <SheetKeyboardVisible>
              <span
                data-testid="qr-cart-keyboard-header-price"
                className="rounded-full bg-primary/15 px-2.5 py-0.5 text-xs font-bold text-accent-text tabular-nums"
              >
                {cartTotal.toLocaleString('vi-VN')} đ
              </span>
            </SheetKeyboardVisible>
          </SheetTitle>
          <SheetDescription hideOnKeyboard className="text-sm text-muted-foreground">
            Đang gọi món cho {resolvedTableName}
          </SheetDescription>
        </SheetHeader>

        <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto py-2.5 pr-1 [@media(max-height:520px)]:flex-none [@media(max-height:520px)]:overflow-visible [@media(max-height:520px)]:group-data-[keyboard-open=true]/qr-cart:flex-1 [@media(max-height:520px)]:group-data-[keyboard-open=true]/qr-cart:overflow-y-auto">
          <div className="flex items-center justify-between px-0.5">
            <span className="text-[13px] font-semibold text-muted-foreground">
              Món đã chọn ({cartCount})
            </span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                onClearCart();
                onOpenChange(false);
              }}
              className="h-10 px-3 text-[13px] font-semibold text-rose-700 dark:text-rose-400 hover:text-rose-800 dark:hover:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/50 active:scale-95"
            >
              <Trash2 className="h-4 w-4" />
              <span>Xoá tất cả</span>
            </Button>
          </div>
          {hasUnavailableCartItem && unavailableWarningTitle ? (
            <div
              role="alert"
              className="rounded-xl border border-red-500/50 bg-red-50 p-3 text-[13px] font-semibold text-red-800 dark:bg-red-950/60 dark:text-red-200"
            >
              {unavailableWarningTitle}
            </div>
          ) : hasPriceChangedCartItem ? (
            <div className="rounded-xl border border-amber-500/50 bg-amber-50 p-3 text-[13px] font-semibold text-amber-900 dark:bg-amber-950/60 dark:text-amber-200">
              {priceChangedTitle}
            </div>
          ) : null}
          {reconciledCart.map((item) => {
            const { displayName, remainingModifiers } = formatProductNameWithSize(
              item.effectiveName,
              item.modifierLabels,
            );
            const hasNoteError = Boolean(noteErrorCartKeys?.has(item.key));
            const noteErrorMessage = noteErrorMessagesByKey?.get(item.key);
            return (
              <div
                key={item.key}
                data-testid={`qr-cart-item-${item.key}`}
                className={cn(
                  'flex flex-col gap-2 rounded-xl border bg-card p-3 shadow-xs sm:flex-row sm:items-center sm:justify-between sm:gap-3',
                  item.isUnavailable && 'border-red-500/50 bg-red-50/40 dark:bg-red-950/30',
                  hasNoteError && !item.isUnavailable && 'border-amber-500 bg-amber-50/50 dark:bg-amber-950/30',
                )}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <p className="font-semibold text-[15px] text-foreground leading-snug [overflow-wrap:anywhere]">{displayName}</p>
                    {item.isUnavailable ? (
                      <Badge
                        variant="outline"
                        data-testid="qr-cart-item-unavailable-badge"
                        className="border-red-500/60 bg-red-500/15 text-red-700 dark:text-red-300 text-[11px] font-bold"
                      >
                        Hết món
                      </Badge>
                    ) : item.priceChanged ? (
                      <Badge
                        variant="outline"
                        data-testid="qr-cart-item-price-changed-badge"
                        className="border-amber-500/60 bg-amber-500/15 text-amber-800 dark:text-amber-200 text-[11px] font-bold"
                      >
                        Giá mới
                      </Badge>
                    ) : null}
                    {hasNoteError ? (
                      <Badge
                        variant="outline"
                        data-testid="qr-cart-item-note-error-badge"
                        className="border-amber-500 bg-amber-100 text-amber-900 dark:bg-amber-950/70 dark:text-amber-200 text-[11px] font-bold"
                      >
                        Cần sửa ghi chú
                      </Badge>
                    ) : null}
                  </div>
                  {remainingModifiers.length > 0 ? (
                    <p className="text-[13px] text-muted-foreground leading-snug break-words">
                      {remainingModifiers.join(', ')}
                    </p>
                  ) : null}
                  {item.itemNote ? (
                    <p className="text-[13px] italic text-amber-600 leading-snug break-words">
                      Ghi chú: {item.itemNote}
                    </p>
                  ) : null}
                  {hasNoteError && noteErrorMessage ? (
                    <p className="mt-1 text-xs font-semibold text-amber-800 dark:text-amber-300">
                      {noteErrorMessage}
                    </p>
                  ) : null}
                  <p className="text-[13px] font-bold text-price mt-0.5 tabular-nums">
                    {(item.effectiveUnitPrice * item.quantity).toLocaleString('vi-VN')} đ
                  </p>
                </div>

                <div className="flex max-w-full flex-wrap items-center justify-end gap-1.5 self-end sm:shrink-0 sm:self-center">
                  {onEditItem && !item.isUnavailable ? (
                    <Button
                      type="button"
                      size="icon"
                      variant={hasNoteError ? 'default' : 'outline'}
                      data-testid="qr-cart-edit-item-btn"
                      onClick={() => onEditItem(item.key)}
                      aria-label={`Sửa ${item.name}`}
                      title="Sửa tuỳ chọn & ghi chú"
                      className={cn(
                        'h-10 w-10 rounded-lg active:scale-95 transition-transform select-none touch-manipulation',
                        hasNoteError && 'bg-amber-600 text-white hover:bg-amber-700',
                      )}
                    >
                      <Pencil className="h-4 w-4" />
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    size="icon"
                    variant="outline"
                    className="h-10 w-10 rounded-lg active:scale-95 transition-transform select-none touch-manipulation"
                    onClick={() => onUpdateQuantity(item.key, -1)}
                    aria-label="Giảm"
                  >
                    <Minus className="h-4 w-4" />
                  </Button>
                  <span className="w-7 text-center text-[15px] font-bold tabular-nums">{item.quantity}</span>
                  <Button
                    type="button"
                    size="icon"
                    variant="outline"
                    className="h-10 w-10 rounded-lg active:scale-95 transition-transform select-none touch-manipulation"
                    onClick={() => onUpdateQuantity(item.key, 1)}
                    aria-label="Tăng"
                  >
                    <Plus className="h-4 w-4" />
                  </Button>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="h-10 w-10 text-rose-500 hover:text-rose-700 ml-1 active:scale-95 transition-transform select-none touch-manipulation"
                    onClick={() => onRemoveItem(item.key)}
                    aria-label={`Xoá ${item.name}`}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            );
          })}

          {isTakeaway && !resolvedActiveOrderId ? (
            <div
              ref={takeawayNoteSectionRef}
              data-testid="qr-takeaway-customer-fields"
              className="space-y-2 rounded-xl border bg-muted/30 p-3 scroll-mt-2 scroll-mb-2"
            >
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="qr-takeaway-note"
                  className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground"
                >
                  Ghi chú đơn Mang về (tuỳ chọn)
                </label>
                <SheetKeyboardDoneButton testId="qr-takeaway-keyboard-done-btn" />
              </div>
              <Input
                id="qr-takeaway-note"
                name="takeawayNote"
                aria-label="Ghi chú đơn mang về"
                value={takeawayNote}
                onChange={(e) => onTakeawayNoteChange(e.target.value)}
                placeholder="Ghi chú đơn (VD: Để riêng nước dùng, không hành...)"
                maxLength={300}
                data-testid="qr-takeaway-note"
                className={cn(
                  'h-10 text-base sm:text-sm',
                  liveTakeawayAnalysis.blockingIssues.length > 0 && 'border-amber-500',
                )}
              />

              {noteGuardConfig.enabled ? (
                <p className="text-[11px] text-muted-foreground">
                  {resolveMessage(
                    (() => {
                      const contexts = cartProductsForNoteGuard.map((entry) =>
                        resolveQrNoteProductContext(entry.product),
                      );
                      const hasDrink = contexts.some((c) => c.kind === 'DRINK' || c.kind === 'COMBO');
                      const hasFood = contexts.some((c) => c.kind === 'FOOD_PREP' || c.kind === 'COMBO');
                      if (hasDrink && !hasFood) return 'qr.noteGuard.helperHintDrink';
                      if (hasDrink && hasFood) return 'qr.noteGuard.helperHintCombo';
                      return 'qr.noteGuard.helperHint';
                    })(),
                  ).title}
                </p>
              ) : null}

              {liveTakeawayAnalysis.blockingIssues.length > 0 ? (
                <div
                  role="alert"
                  data-testid="qr-takeaway-note-guard-card"
                  className="space-y-2 rounded-xl border border-amber-400/80 bg-amber-50 p-2.5 text-xs text-amber-950 dark:border-amber-700/80 dark:bg-amber-950/35 dark:text-amber-100"
                >
                  <div className="flex items-start gap-1.5 font-semibold">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                    <span>{resolveMessage('qr.noteGuard.blockingBannerTitle').title}</span>
                  </div>

                  <div className="space-y-1.5">
                    {liveTakeawayAnalysis.blockingIssues.map((issue) => {
                      const canAddStandalone =
                        issue.kind === 'BLOCK_TAKEAWAY_CONVERT' &&
                        issue.standaloneProductId != null &&
                        Boolean(onQuickAddStandaloneProduct);
                      const label = formatModifierLabel(
                        issue.standaloneProductName ?? issue.modifierName,
                        issue.detectedQuantity,
                      );
                      const addPrice =
                        (issue.standaloneProductPrice ?? issue.extraPrice) * issue.detectedQuantity;

                      return (
                        <div
                          key={`${issue.modifierName}-${issue.removeStart}`}
                          className="flex flex-col gap-2 rounded-lg border border-amber-300/60 bg-background/85 p-2.5 dark:border-amber-800/60"
                        >
                          <div className="w-full min-w-0 break-words">
                            <span className="font-semibold">{label}</span>{' '}
                            <span className="text-amber-700 dark:text-amber-300">
                              (+{addPrice.toLocaleString('vi-VN')} đ)
                            </span>
                            {!canAddStandalone ? (
                              <p className="mt-0.5 text-[11px] text-muted-foreground">
                                Vui lòng chọn topping ngay trong chi tiết món hoặc xoá khỏi ghi chú.
                              </p>
                            ) : null}
                          </div>
                          <div className="flex w-full flex-col gap-1.5 min-[420px]:flex-row min-[420px]:flex-wrap">
                            {canAddStandalone ? (
                              <Button
                                type="button"
                                size="sm"
                                data-testid="qr-takeaway-note-convert-btn"
                                onClick={() => handleAddStandaloneAndCleanNote(issue)}
                                className="h-auto min-h-9 w-full min-[420px]:w-auto gap-1 whitespace-normal bg-amber-600 px-2.5 py-1.5 text-center text-xs font-semibold leading-snug text-white hover:bg-amber-700"
                              >
                                <PlusCircle className="h-3.5 w-3.5 shrink-0" />
                                <span>Thêm {label}</span>
                              </Button>
                            ) : null}
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              data-testid="qr-takeaway-note-remove-btn"
                              onClick={() => handleRemoveTakeawayIssue(issue)}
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
                </div>
              ) : null}
            </div>
          ) : null}
        </div>

        <SheetKeyboardHidden>
          <div className="shrink-0 space-y-2.5 border-t pt-3 [@media(max-height:580px)]:space-y-1 [@media(max-height:580px)]:pt-1.5">
            {isAddonForDineIn ? (
              <AddonServingModeToggle
                variant="sheet"
                addonIsTakeawayBatch={addonIsTakeawayBatch}
                onChange={onAddonModeChange}
              />
            ) : null}
            <div className="flex flex-wrap items-center justify-between gap-x-2">
              <span className="text-[15px] font-semibold text-muted-foreground">Tổng cộng</span>
              <span className="text-xl font-extrabold text-price tabular-nums">
                {cartTotal.toLocaleString('vi-VN')} đ
              </span>
            </div>
            <Button
              type="button"
              data-testid="qr-cart-submit-btn"
              disabled={
                isSubmitting ||
                hasUnavailableCartItem ||
                isPaidLocked ||
                isTakeawayWaitingPickup ||
                isDetachedReadOnly ||
                liveTakeawayAnalysis.hasBlockingIssue
              }
              onClick={() => {
                if (liveTakeawayAnalysis.hasBlockingIssue) {
                  return;
                }
                onOpenChange(false);
                onSubmitOrder();
              }}
              className="w-full min-h-12 h-auto py-3 px-3 bg-primary text-[15px] font-bold text-primary-foreground hover:bg-primary/90 shadow-md rounded-xl active:scale-[0.98] touch-manipulation whitespace-normal text-center leading-snug [@media(max-height:580px)]:min-h-10 [@media(max-height:580px)]:px-2 [@media(max-height:580px)]:py-1.5 [@media(max-height:580px)]:text-xs"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin shrink-0" />
                  <span>Đang gửi đơn...</span>
                </>
              ) : (
                <>
                  <ShoppingBag className="h-4 w-4 shrink-0" />
                  <span>
                    {isPaidLocked || isTakeawayWaitingPickup
                      ? "Đơn đã thanh toán — Bấm 'Gọi đơn mới'"
                      : isDetachedReadOnly
                        ? 'Hoá đơn đang chờ thanh toán tại quầy'
                        : hasUnavailableCartItem
                          ? 'Vui lòng xoá món hết hàng trước khi gửi'
                          : `${resolvedActiveOrderId ? 'Xác nhận gọi thêm món' : 'Xác nhận gửi đơn đặt món'} (${cartCount} món)`}
                  </span>
                </>
              )}
            </Button>
          </div>
        </SheetKeyboardHidden>
        </div>
      </SheetContent>
    </Sheet>
  );
}
