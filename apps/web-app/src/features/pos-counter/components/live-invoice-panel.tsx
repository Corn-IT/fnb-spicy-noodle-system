import {
  analyzePosOrderNoteFlags,
  canSplitOrderItems,
  formatProductNameWithSize,
  formatTakeawayLabel,
  type OrderDetailResponse,
  type PosOrderNoteFlagsResult,
  type Product,
} from '@fnb/shared';
import {
  AlertTriangle,
  ArrowLeftRight,
  CheckCircle,
  Clock3,
  CreditCard,
  GitMerge,
  HandCoins,
  Layers,
  Loader2,
  Maximize2,
  Minus,
  PackageCheck,
  Pencil,
  Plus,
  Printer,
  QrCode,
  RotateCcw,
  ShoppingBag,
  Split,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import * as React from 'react';

import { formatClockTime, formatElapsedSince } from '@/components/touch-shell';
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
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useStoreSettings } from '@/hooks/use-store-settings';
import { type OrderPendingAlertState } from '@/lib/qr-pending-reminder';
import { cn } from '@/utils/cn';
import { DraftDiscardButton } from './draft-discard-button';
import { CancelOrderConfirmDialog } from './cancel-order-confirm-dialog';
import type { PosMenuSelectedItem } from './pos-menu-types';

export type LiveInvoiceDraftTarget =
  | {
      orderType: 'DINE_IN';
      tableId: number | null;
      tableName?: string;
    }
  | {
      orderType: 'TAKEAWAY';
    }
  | { orderType: null };

export interface LiveInvoicePanelProps {
  order: OrderDetailResponse | null;
  nowMs?: number;
  draftTarget: LiveInvoiceDraftTarget | null;
  draftItems: PosMenuSelectedItem[];
  productsById?: ReadonlyMap<number, Product>;
  canCreate?: boolean;
  canSaveDraft?: boolean;
  canUpdate?: boolean;
  canSplitKitchen?: boolean;
  canTableAction?: boolean;
  canCheckout?: boolean;
  isSplitPending: boolean;
  isProvisionalPending: boolean;
  isApprovingQr: boolean;
  isSubmittingDraft: boolean;
  isSavingDraft?: boolean;
  isDraftPending?: boolean;
  canDiscardDraft?: boolean;
  onDiscardDraft?: () => Promise<boolean>;
  onClearDraftItems?: () => Promise<boolean>;
  isCancellingOrder?: boolean;
  isDiscountPending?: boolean;
  isReprintPending?: boolean;
  isReleaseTablePending?: boolean;
  isRestoreTablePending?: boolean;
  isMergeQueuedPending?: boolean;
  isHandoverPending?: boolean;
  isReleasingTableHold?: boolean;
  pendingAlert?: OrderPendingAlertState | null;
  onUpdateDraftQty: (index: number, delta: number) => void;
  onRemoveDraftItem: (index: number) => void;
  onEditDraftItem?: (index: number) => void;
  onSubmitDraftOrder: () => void;
  onSaveDraft?: () => void;
  onChooseDraftTarget?: () => void;
  onApproveQrOrder: () => void;
  onUpdateOrderItemQuantity: (orderItemId: number, newQuantity: number) => void;
  onToggleOrderItemTakeaway?: (orderItemId: number, nextIsTakeaway: boolean) => void;
  onRemoveOrCancelOrderItem: (orderItemId: number) => void;
  onEditOrderItem?: (orderItemId: number) => void;
  addonIsTakeaway?: boolean;
  onChangeAddonIsTakeaway?: (isTakeaway: boolean) => void;
  onOpenTableAction: () => void;
  onSplitKitchen: () => void;
  onReprintKitchen?: (batchNo?: number) => void;
  onPrintProvisionalBill: () => void;
  onPrintProvisionalAndRelease?: () => void;
  onReleaseTableForCheckout?: () => void;
  onRestoreDetachedOrder?: () => void;
  onMergeQueuedOrder?: () => void;
  onOpenSplitProvisionalBill?: () => void;
  onOpenCheckout: () => void;
  onOpenSplitCheckout?: () => void;
  onHandoverTakeaway?: () => void;
  onReleaseTableHold?: () => void;
  onReprintOfficialReceipt?: () => void;
  onCancelOrder?: (reason?: string) => void;
  onOpenDiscount?: () => void;
  onRemoveDiscount?: () => void;
}

export function LiveInvoicePanel({
  order,
  nowMs: nowMsProp,
  draftTarget,
  draftItems,
  productsById,
  canCreate = true,
  canSaveDraft = canCreate,
  canUpdate = true,
  canSplitKitchen = true,
  canTableAction = true,
  canCheckout = true,
  isSplitPending,
  isProvisionalPending,
  isApprovingQr,
  isSubmittingDraft,
  isSavingDraft = false,
  isDraftPending = false,
  canDiscardDraft = false,
  onDiscardDraft,
  onClearDraftItems,
  isCancellingOrder = false,
  isDiscountPending = false,
  isReprintPending = false,
  isReleaseTablePending = false,
  isRestoreTablePending = false,
  isMergeQueuedPending = false,
  isHandoverPending = false,
  isReleasingTableHold = false,
  pendingAlert = null,
  onUpdateDraftQty,
  onRemoveDraftItem,
  onEditDraftItem,
  onSubmitDraftOrder,
  onSaveDraft = () => undefined,
  onChooseDraftTarget = () => undefined,
  onApproveQrOrder,
  onUpdateOrderItemQuantity,
  onToggleOrderItemTakeaway,
  onRemoveOrCancelOrderItem,
  onEditOrderItem,
  addonIsTakeaway = false,
  onChangeAddonIsTakeaway,
  onOpenTableAction,
  onSplitKitchen,
  onReprintKitchen,
  onPrintProvisionalBill,
  onPrintProvisionalAndRelease,
  onReleaseTableForCheckout,
  onRestoreDetachedOrder,
  onMergeQueuedOrder,
  onOpenSplitProvisionalBill,
  onOpenCheckout,
  onOpenSplitCheckout,
  onHandoverTakeaway,
  onReleaseTableHold,
  onReprintOfficialReceipt,
  onCancelOrder,
  onOpenDiscount,
  onRemoveDiscount,
}: LiveInvoicePanelProps) {
  const [confirmDeleteItemId, setConfirmDeleteItemId] = React.useState<number | null>(null);
  const [confirmDeleteDraftIndex, setConfirmDeleteDraftIndex] = React.useState<number | null>(null);
  const [provisionalMenuOpen, setProvisionalMenuOpen] = React.useState(false);
  const [checkoutMenuOpen, setCheckoutMenuOpen] = React.useState(false);
  const [zoomOpen, setZoomOpen] = React.useState(false);
  const [cancelDialogOpen, setCancelDialogOpen] = React.useState(false);
  const { settings } = useStoreSettings();
  const [internalNowMs, setInternalNowMs] = React.useState<number>(() => Date.now());
  const isSelectedOrderActive = Boolean(
    order &&
      (order.status === 'PENDING' ||
        order.status === 'SERVING' ||
        (order.orderType === 'TAKEAWAY' &&
          order.status === 'PAID' &&
          order.takeawayPickupStatus === 'WAITING_PICKUP') ||
        (order.orderType === 'DINE_IN' &&
          order.status === 'PAID' &&
          order.tableHoldStatus === 'HOLDING')),
  );
  React.useEffect(() => {
    if (nowMsProp !== undefined || !isSelectedOrderActive) return;
    setInternalNowMs(Date.now());
    const timer = window.setInterval(() => {
      setInternalNowMs(Date.now());
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [nowMsProp, isSelectedOrderActive, order?.orderId]);
  const effectiveNowMs = nowMsProp ?? internalNowMs;
  const noteFlags = React.useMemo<PosOrderNoteFlagsResult>(() => {
    if (!order || !productsById || productsById.size === 0) {
      return { hasAnyFlag: false, flaggedCount: 0, itemFlagsById: {}, orderNoteReasons: [] };
    }
    return analyzePosOrderNoteFlags({
      order,
      productsById,
      config: settings.qr.noteGuard,
    });
  }, [order, productsById, settings.qr.noteGuard]);
  const canPerformAnyAction =
    canCreate || canUpdate || canSplitKitchen || canTableAction || canCheckout;

  if (!order && draftTarget) {
    const draftTotal = draftItems.reduce(
      (sum, item) => sum + item.unitPrice * item.quantity,
      0,
    );
    const label =
      draftTarget.orderType === 'TAKEAWAY'
        ? 'Đơn Mang về mới'
        : draftTarget.orderType === 'DINE_IN'
          ? draftTarget.tableName ?? (draftTarget.tableId ? `Bàn #${draftTarget.tableId}` : 'Chưa gán bàn')
          : 'Giỏ chưa gán bàn';

    return (
      <div className="flex min-h-min flex-1 flex-col bg-card p-3 sm:p-4">
        <div className="flex min-h-min flex-1 flex-col">
          <div className="flex items-center justify-between border-b pb-2.5 sm:pb-3 shrink-0">
            <div className="min-w-0 flex-1 pr-2">
              <h2 data-testid="invoice-header-label" className="text-base sm:text-lg font-bold leading-snug break-words">
                {label}
              </h2>
              <p className="text-xs text-muted-foreground leading-snug break-words">
                Đang chọn món tạo đơn mới ({draftTarget.orderType === null ? 'CHƯA GÁN BÀN' : draftTarget.orderType === 'DINE_IN' ? 'TẠI BÀN' : 'MANG VỀ'})
              </p>
            </div>
            <Badge className="shrink-0 bg-indigo-600 font-bold text-white shadow-xs px-2.5 py-0.5 text-xs">
              ĐƠN MỚI
            </Badge>
          </div>

          <div className="mt-3 min-h-28 flex-1 space-y-2.5 overflow-y-auto touch-pan-y pr-1">
            {draftItems.length === 0 ? (
              <p className="rounded-lg border border-dashed p-6 text-center text-xs text-muted-foreground">
                Chưa có món trong giỏ. Vui lòng chọn món bên Tab Thực đơn.
              </p>
            ) : (
              draftItems.map((item, idx) => {
                const { displayName, remainingModifiers } = formatProductNameWithSize(
                  item.name,
                  item.modifierLabels,
                );
                return (
                <div
                  key={`${item.productId}-${idx}`}
                  data-testid={`draft-item-${idx}`}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2.5 text-sm"
                >
                  {canCreate && onEditDraftItem ? (
                    <button
                      type="button"
                      data-testid={`edit-draft-item-${idx}`}
                      onClick={() => onEditDraftItem(idx)}
                      title="Bấm để chỉnh sửa tuỳ chọn, số lượng hoặc ghi chú"
                      className="min-w-0 flex-[1_1_7rem] pr-2 text-left rounded-md px-1.5 py-0.5 -mx-1.5 hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 transition-colors cursor-pointer group"
                    >
                      <p className="font-semibold flex items-center gap-1.5 group-hover:text-accent-text transition-colors">
                        <span className="min-w-0 break-words">{displayName}</span>
                        <Pencil className="h-3 w-3 shrink-0 text-muted-foreground opacity-75 group-hover:text-accent-text group-hover:opacity-100" />
                      </p>
                      {remainingModifiers.length > 0 ? (
                        <p className="text-xs text-muted-foreground">
                          {remainingModifiers.join(', ')}
                        </p>
                      ) : null}
                      {item.itemNote ? (
                        <p className="text-xs italic font-medium text-amber-700 dark:text-amber-300">
                          Ghi chú: {item.itemNote}
                        </p>
                      ) : null}
                      <p className="text-xs font-bold text-price">
                        {(item.unitPrice * item.quantity).toLocaleString('vi-VN')} đ
                      </p>
                    </button>
                  ) : (
                    <div className="min-w-0 flex-[1_1_7rem] pr-2">
                      <p className="font-semibold">{displayName}</p>
                      {remainingModifiers.length > 0 ? (
                        <p className="text-xs text-muted-foreground">
                          {remainingModifiers.join(', ')}
                        </p>
                      ) : null}
                      {item.itemNote ? (
                        <p className="text-xs italic font-medium text-amber-700 dark:text-amber-300">
                          Ghi chú: {item.itemNote}
                        </p>
                      ) : null}
                      <p className="text-xs font-bold text-price">
                        {(item.unitPrice * item.quantity).toLocaleString('vi-VN')} đ
                      </p>
                    </div>
                  )}
                  {canCreate ? (
                    <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-1.5">
                      <div className="flex items-center gap-1.5">
                        <Button
                          type="button"
                          size="icon"
                          variant="outline"
                          aria-label={`Giảm số lượng ${item.name}`}
                          className="h-7 w-7"
                          onClick={() => onUpdateDraftQty(idx, -1)}
                        >
                          <Minus className="h-3.5 w-3.5" />
                        </Button>
                        <span className="w-6 text-center text-xs font-bold">{item.quantity}</span>
                        <Button
                          type="button"
                          size="icon"
                          variant="outline"
                          aria-label={`Tăng số lượng ${item.name}`}
                          className="h-7 w-7"
                          onClick={() => onUpdateDraftQty(idx, 1)}
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                      <Popover
                        open={confirmDeleteDraftIndex === idx}
                        onOpenChange={(open) => setConfirmDeleteDraftIndex(open ? idx : null)}
                      >
                        <PopoverTrigger asChild>
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            aria-label={`Xoá ${item.name} khỏi giỏ`}
                            className="h-7 w-7 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </PopoverTrigger>
                        <PopoverContent side="bottom" align="end" sideOffset={4} className="w-48 p-2.5 shadow-lg border bg-popover text-popover-foreground">
                          <p className="text-xs font-semibold mb-2">Bỏ món khỏi giỏ?</p>
                          <div className="flex items-center justify-end gap-1.5">
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              className="h-6 px-2 text-xs"
                              onClick={() => setConfirmDeleteDraftIndex(null)}
                            >
                              Huỷ
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="destructive"
                              className="h-6 px-2.5 text-xs font-bold"
                              onClick={() => {
                                setConfirmDeleteDraftIndex(null);
                                onRemoveDraftItem(idx);
                              }}
                            >
                              Xoá
                            </Button>
                          </div>
                        </PopoverContent>
                      </Popover>
                    </div>
                    ) : (
                      <span className="text-xs font-bold tabular-nums">x{item.quantity}</span>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>

        <div className="shrink-0 border-t pt-3">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-medium text-muted-foreground">Tổng cộng tạm tính</span>
            <span className="text-lg font-bold text-price">
              {draftTotal.toLocaleString('vi-VN')} đ
            </span>
          </div>
          {draftItems.length > 0 ? (
            <Button type="button" variant="outline" className="mb-2 h-auto min-h-9 w-full whitespace-normal" disabled={isDraftPending} onClick={onChooseDraftTarget}>
              {draftTarget.orderType === null || (draftTarget.orderType === 'DINE_IN' && draftTarget.tableId === null)
                ? 'Gán bàn hoặc chọn Mang về'
                : 'Đổi bàn hoặc chọn Mang về'}
            </Button>
          ) : null}
          {(canDiscardDraft || canSaveDraft) && onDiscardDraft && onClearDraftItems ? (
            <div className="mb-2">
              <DraftDiscardButton testId="pos-discard-draft-btn" disabled={false} pending={isDraftPending} canCancel={canDiscardDraft} canClear={canSaveDraft && ((draftTarget.orderType !== null && !(draftTarget.orderType === 'DINE_IN' && draftTarget.tableId === null)) || canDiscardDraft)} cancelWhenEmpty={draftTarget.orderType === null || (draftTarget.orderType === 'DINE_IN' && draftTarget.tableId === null)} onDiscard={onDiscardDraft} onClearItems={onClearDraftItems} itemCount={draftItems.length} />
            </div>
          ) : null}
          {canCreate || canSaveDraft ? (
            <div className="grid grid-cols-2 gap-2">
              {canSaveDraft ? (
                <Button
                  type="button"
                  data-testid="pos-save-draft-btn"
                  variant="outline"
                  disabled={draftItems.length === 0 || isDraftPending || isSavingDraft}
                  onClick={onSaveDraft}
                  className="h-auto min-h-10 whitespace-normal font-bold"
                >
                  {isSavingDraft ? 'Đang lưu...' : 'Lưu tạm'}
                </Button>
              ) : null}
              {canCreate ? (
                <Button
                  type="button"
                  data-testid="pos-submit-new-order-btn"
                  disabled={draftItems.length === 0 || isDraftPending || isSubmittingDraft || draftTarget.orderType === null || (draftTarget.orderType === 'DINE_IN' && draftTarget.tableId === null)}
                  onClick={onSubmitDraftOrder}
                  className="h-auto min-h-10 whitespace-normal bg-primary font-bold text-primary-foreground hover:bg-primary/90 active:scale-[0.99] touch-manipulation shadow-sm"
                >
                  {isSubmittingDraft ? 'Đang tạo đơn...' : 'Xác nhận Tạo Đơn'}
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    );
  }

  if (!order) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center bg-card p-6 text-center">
        <p className="text-sm font-semibold text-foreground">Chưa chọn bàn hoặc đơn hàng</p>
        <p className="mt-1 text-xs text-muted-foreground">
          {canCreate
            ? 'Click vào một bàn trên sơ đồ hoặc bấm [TẠO ĐƠN MANG VỀ] để bắt đầu.'
            : 'Click vào một bàn đang phục vụ trên sơ đồ để xem chi tiết.'}
        </p>
      </div>
    );
  }

  const isOrderActive = order.status === 'PENDING' || order.status === 'SERVING';
  const isTakeawayWaitingPickup =
    order.orderType === 'TAKEAWAY' &&
    order.status === 'PAID' &&
    order.takeawayPickupStatus === 'WAITING_PICKUP';
  const isDineInTableHolding =
    order.orderType === 'DINE_IN' &&
    order.status === 'PAID' &&
    order.tableHoldStatus === 'HOLDING';
  const activeItems = order.items.filter((item) => item.kitchenStatus !== 'CANCELLED');
  const isAllCancelled = order.items.length > 0 && activeItems.length === 0;
  const newItemsCount = order.items
    .filter((item) => item.kitchenStatus === 'NEW')
    .reduce((sum, item) => sum + item.quantity, 0);
  const hasNewItems = newItemsCount > 0;
  const hasPrintedItems = order.items.some((item) => item.kitchenStatus === 'PRINTED');
  const canSplitByItems = canSplitOrderItems(order.items);
  const isDiscountLockedAfterSplit = Boolean(order.discountSnapshot?.hasDiscountedSplit);
  const hasProvisionalReleaseOption =
    order.orderType === 'DINE_IN' &&
    order.tableSeatState === 'SEATED' &&
    Boolean(onPrintProvisionalAndRelease);
  const isSplitDisabled = isSplitPending || !hasNewItems || (!isOrderActive && !isTakeawayWaitingPickup);

  // Group items by batchNo
  const batchesMap = new Map<number, OrderDetailResponse['items']>();
  for (const item of order.items) {
    const list = batchesMap.get(item.batchNo) ?? [];
    list.push(item);
    batchesMap.set(item.batchNo, list);
  }
  const sortedBatches = [...batchesMap.entries()].sort((a, b) => a[0] - b[0]);

  const resolvedHeaderLabel =
    order.tableLabel ??
    (order.orderType === 'TAKEAWAY'
      ? formatTakeawayLabel(order.takeawayNumber, order.takeawayLabelFormat)
      : `Bàn #${order.tableId}`);

  const resolvedStatusLabel =
    order.status === 'PENDING'
      ? 'Mới gọi món'
      : order.status === 'SERVING'
        ? 'Đang phục vụ'
        : order.status === 'PAID'
          ? 'Đã thanh toán'
          : order.status === 'VOIDED'
            ? 'Đã huỷ'
            : order.status === 'MERGED'
              ? 'Đã gộp'
              : order.status;

  const resolvedOrderSourceLabel =
    order.orderSource === 'QR_CODE'
      ? order.orderType === 'TAKEAWAY'
        ? 'Quét QR mang về'
        : 'Quét QR tại bàn'
      : order.orderSource === 'POS_COUNTER'
        ? 'Đặt đơn tại quầy'
        : order.orderSource;

  const seatedClockTime = formatClockTime(order.createdAt);
  const seatedElapsed = isOrderActive ? formatElapsedSince(order.createdAt, effectiveNowMs) : '';

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain bg-card px-3 pb-3 pt-2 sm:px-4 sm:pb-4 sm:pt-2.5">
      <div className="shrink-0 space-y-1.5 border-b pb-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h2 data-testid="invoice-header-label" className="text-base sm:text-lg font-bold leading-snug break-words">
              {resolvedHeaderLabel}
            </h2>
            <Badge
              data-testid="invoice-status-badge"
              className={cn(
                'shrink-0 font-bold shadow-xs px-2.5 py-0.5 text-xs',
                order.status === 'PENDING' && 'bg-amber-700 text-white',
                order.status === 'SERVING' && 'bg-rose-600 text-white',
                order.status === 'PAID' && 'bg-emerald-700 text-white',
                order.status === 'VOIDED' && 'bg-slate-600 text-white',
                order.status === 'MERGED' && 'bg-purple-600 text-white',
              )}
            >
              {resolvedStatusLabel}
            </Badge>
            {order.tableSeatState === 'DETACHED' ? (
              <Badge
                data-testid="invoice-detached-badge"
                variant="outline"
                className="shrink-0 border-amber-500/70 bg-amber-500/15 px-2 py-0.5 text-[11px] font-bold text-amber-900 dark:text-amber-200"
              >
                Chờ thu tại quầy
              </Badge>
            ) : order.tableSeatState === 'QUEUED' ? (
              <Badge
                data-testid="invoice-queued-badge"
                variant="outline"
                className="shrink-0 border-sky-500/70 bg-sky-500/15 px-2 py-0.5 text-[11px] font-bold text-sky-900 dark:text-sky-200"
              >
                Hàng chờ bàn
              </Badge>
            ) : isTakeawayWaitingPickup ? (
              <Badge
                data-testid="invoice-waiting-pickup-badge"
                variant="outline"
                className="shrink-0 border-emerald-600/70 bg-emerald-500/15 px-2 py-0.5 text-[11px] font-bold text-emerald-900 dark:text-emerald-200"
              >
                Chờ giao khách
              </Badge>
            ) : null}
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {canUpdate && isOrderActive && onCancelOrder ? (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                data-testid="btn-quick-cancel-order"
                disabled={isCancellingOrder}
                title={
                  order.orderType === 'TAKEAWAY'
                    ? 'Huỷ đơn mang về'
                    : 'Huỷ đơn & Giải phóng bàn'
                }
                aria-label={
                  order.orderType === 'TAKEAWAY'
                    ? 'Huỷ đơn mang về'
                    : 'Huỷ đơn & Giải phóng bàn'
                }
                className="h-7 w-7 shrink-0 text-rose-600 hover:bg-rose-50 hover:text-rose-700 dark:text-rose-400 dark:hover:bg-rose-950/50"
                onClick={() => setCancelDialogOpen(true)}
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            ) : null}
            <Button
              type="button"
              variant="ghost"
              size="icon"
              data-testid="zoom-invoice-btn"
              title="Phóng to danh sách món"
              aria-label="Phóng to danh sách món"
              className="h-7 w-7 shrink-0 text-muted-foreground hover:text-foreground"
              onClick={() => setZoomOpen(true)}
            >
              <Maximize2 className="h-4 w-4" />
            </Button>
          </div>
        </div>

        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1 space-y-0.5 text-xs text-muted-foreground leading-relaxed">
            <div>
              Mã HĐ: <span className="font-mono font-semibold">{order.orderCode}</span>
            </div>
            <div>
              Nguồn: <span className="whitespace-nowrap">{resolvedOrderSourceLabel}</span>
            </div>
            {seatedClockTime ? (
              <div
                data-testid="invoice-seated-time"
                className="flex flex-wrap items-center gap-1 tabular-nums"
              >
                <Clock3 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>
                  Giờ vào {seatedClockTime}
                  {seatedElapsed ? ` · ${seatedElapsed}` : ''}
                </span>
              </div>
            ) : null}
          </div>

          {canUpdate && order.status === 'PENDING' && order.orderSource === 'QR_CODE' ? (
            <Button
              type="button"
              size="sm"
              data-testid="approve-qr-order-btn"
              disabled={isApprovingQr}
              onClick={onApproveQrOrder}
              className="shrink-0 bg-amber-700 font-bold text-white hover:bg-amber-800"
            >
              <CheckCircle className="h-4 w-4 shrink-0" />
              <span>Duyệt đơn QR</span>
            </Button>
          ) : null}
        </div>

        {isTakeawayWaitingPickup ? (
          <div
            data-testid="invoice-waiting-pickup-banner"
            className="rounded-lg border border-emerald-500/50 bg-emerald-50/80 px-2.5 py-2 text-xs text-emerald-950 dark:bg-emerald-950/35 dark:text-emerald-100"
          >
            <div className="flex flex-wrap items-center justify-between gap-1 font-bold">
              <span className="inline-flex items-center gap-1.5">
                <PackageCheck className="h-4 w-4 text-emerald-700 dark:text-emerald-300 shrink-0" />
                <span>Đã thanh toán ({order.paymentMethod === 'CASH' ? 'Tiền mặt' : order.paymentMethod === 'TRANSFER' ? 'Chuyển khoản' : 'Kết hợp'})</span>
              </span>
              {order.paidAt ? (
                <span className="tabular-nums text-[11px] opacity-90">
                  TT lúc {formatClockTime(order.paidAt)} · {formatElapsedSince(order.paidAt, effectiveNowMs)}
                </span>
              ) : null}
            </div>
            <p className="mt-0.5 text-[11px] opacity-90">
              Đơn đang giữ ở chế độ xem món để đối chiếu khi bếp ra đồ. Bấm &quot;Xác nhận đã giao khách&quot; sau khi giao xong.
            </p>
          </div>
        ) : isDineInTableHolding ? (
          <div
            data-testid="invoice-dinein-hold-banner"
            className="rounded-lg border border-teal-500/50 bg-teal-50/80 px-2.5 py-2 text-xs text-teal-950 dark:bg-teal-950/35 dark:text-teal-100"
          >
            <div className="flex flex-wrap items-center justify-between gap-1 font-bold">
              <span className="inline-flex items-center gap-1.5">
                <Clock3 className="h-4 w-4 text-teal-700 dark:text-teal-300 shrink-0" />
                <span>Đã thanh toán · Khách còn ngồi</span>
              </span>
              {order.paidAt ? (
                <span className="tabular-nums text-[11px] opacity-90">
                  TT lúc {formatClockTime(order.paidAt)} · {formatElapsedSince(order.paidAt, effectiveNowMs)}
                </span>
              ) : null}
            </div>
            <p className="mt-0.5 text-[11px] opacity-90">
              Bàn đang được giữ để khách dùng bữa tiếp hoặc gọi thêm món qua QR. Bấm &quot;Khách đã rời bàn&quot; khi bàn trống.
            </p>
          </div>
        ) : order.tableHeldPaidOrder ? (
          <div
            data-testid="invoice-linked-held-paid-banner"
            className="rounded-lg border border-teal-500/50 bg-teal-50/80 px-2.5 py-2 text-xs text-teal-950 dark:bg-teal-950/35 dark:text-teal-100"
          >
            <div className="flex flex-wrap items-center justify-between gap-1 font-bold">
              <span>
                Đã TT trước: {order.tableHeldPaidOrder.totalAmount.toLocaleString('vi-VN')} đ (HĐ #{order.tableHeldPaidOrder.orderCode})
              </span>
            </div>
          </div>
        ) : null}

        {order.note ? (
          <div
            data-testid="invoice-order-note"
            className="rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-[11px] font-medium text-amber-900 dark:text-amber-200 break-words"
          >
            {order.note}
          </div>
        ) : null}

        {order.tableSeatState === 'QUEUED' ? (
          <div
            data-testid="invoice-queued-conflict-box"
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-sky-500/50 bg-sky-500/10 px-2.5 py-2 text-xs text-sky-950 dark:text-sky-100"
          >
            <div className="min-w-0 flex-1 leading-snug">
              <p className="font-bold">Đơn khách mới — Hàng chờ {resolvedHeaderLabel}</p>
              {order.tableCurrentActiveOrder ? (
                <p className="text-[11px] opacity-90">
                  Bàn đang giữ đơn{' '}
                  <span className="font-mono font-semibold">
                    #{order.tableCurrentActiveOrder.orderCode}
                  </span>{' '}
                  ({order.tableCurrentActiveOrder.totalAmount.toLocaleString('vi-VN')} đ).
                </p>
              ) : null}
            </div>
            {canTableAction && onMergeQueuedOrder ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                data-testid="btn-merge-queued-order"
                disabled={isMergeQueuedPending}
                onClick={onMergeQueuedOrder}
                className="h-8 px-2.5 text-[11px] font-bold gap-1 shrink-0"
              >
                <GitMerge className="h-3.5 w-3.5" />
                <span>Gộp vào đơn bàn</span>
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>

      {pendingAlert?.isOverdue ? (
        <div
          data-testid="invoice-overdue-qr-alert"
          role="alert"
          className="mt-2 flex shrink-0 items-start gap-2 rounded-lg border border-red-600 bg-red-600/15 px-2.5 py-2 text-xs font-bold text-red-900 dark:border-red-500 dark:bg-red-950/60 dark:text-red-100"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 text-red-600 dark:text-red-400 mt-0.5 animate-pulse" />
          <div className="leading-snug">
            <span>
              {pendingAlert.kind === 'ADDON'
                ? `Món gọi thêm QR đã chờ ${pendingAlert.elapsedMinutes} phút chưa tách bếp.`
                : `Đơn QR mới đã chờ ${pendingAlert.elapsedMinutes} phút chưa duyệt.`}
            </span>
            {pendingAlert.remainingBeforeCancelMinutes !== null ? (
              <span className="block text-[11px] font-semibold opacity-90">
                {pendingAlert.remainingBeforeCancelMinutes > 0
                  ? `Tự động huỷ sau khoảng ${pendingAlert.remainingBeforeCancelMinutes} phút nữa nếu chưa xác nhận.`
                  : 'Đang chờ hệ thống tự động huỷ đơn/món quá hạn...'}
              </span>
            ) : null}
          </div>
        </div>
      ) : null}

      {noteFlags.hasAnyFlag ? (
        <div
          data-testid="pos-note-review-banner"
          role="status"
          className="mt-2 shrink-0 space-y-1 rounded-lg border border-amber-500/70 bg-amber-50 px-2.5 py-2 text-xs text-amber-950 dark:border-amber-600/70 dark:bg-amber-950/40 dark:text-amber-100"
        >
          <div className="flex items-center gap-1.5 font-bold">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
            <span>
              Kiểm tra ghi chú QR ({noteFlags.flaggedCount} mục có thể gọi thêm ngoài tuỳ chọn)
            </span>
          </div>
          {noteFlags.orderNoteReasons.length > 0 ? (
            <ul className="list-disc pl-5 text-[11px] text-amber-900/90 dark:text-amber-200">
              {noteFlags.orderNoteReasons.map((reason, idx) => (
                <li key={`${reason}-${idx}`}>{reason}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      <div className="my-2 min-h-20 flex-1 space-y-3 overflow-y-auto overscroll-contain touch-pan-y pr-1">
        {order.items.length === 0 ? (
          <div className="flex h-36 flex-col items-center justify-center rounded-xl border border-dashed text-center text-muted-foreground p-4">
            <ShoppingBag className="h-8 w-8 mb-2 opacity-40 text-muted-foreground" />
            <p className="text-xs sm:text-sm font-semibold">Đơn chưa có món nào</p>
            <p className="text-[11px] text-muted-foreground mt-0.5">Chọn món từ thực đơn để thêm vào đơn này</p>
          </div>
        ) : (
          sortedBatches.map(([batchNo, batchItems]) => {
          const hasPrintedInBatch = batchItems.some((item) => item.kitchenStatus === 'PRINTED');
          return (
            <div key={batchNo} className="space-y-2">
              <div className="flex items-center justify-between rounded bg-muted px-2.5 py-1 text-xs font-bold uppercase tracking-wider text-muted-foreground">
                <span>{batchNo === 1 ? 'Lượt 1' : `GỌI THÊM - LƯỢT ${batchNo}`}</span>
                {canSplitKitchen && hasPrintedInBatch ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    data-testid={`btn-reprint-batch-${batchNo}`}
                    disabled={isReprintPending}
                    onClick={() => onReprintKitchen?.(batchNo)}
                    className="h-6 px-1.5 text-[11px] font-bold text-amber-800 dark:text-amber-400 hover:bg-amber-100/60 dark:hover:bg-amber-950/40 gap-1 flex items-center"
                    title={`In lại phiếu bếp Lượt ${batchNo}`}
                  >
                    <Printer className="h-3 w-3" />
                    <span>In lại</span>
                  </Button>
                ) : null}
              </div>

            <div className="space-y-2">
              {batchItems.map((item) => {
                const isCancelled = item.kitchenStatus === 'CANCELLED';
                const isPrinted = item.kitchenStatus === 'PRINTED';
                const isNew = item.kitchenStatus === 'NEW';
                const { displayName, remainingModifiers } = formatProductNameWithSize(
                  item.name,
                  item.modifiers,
                );
                const isTableOrder = order.orderType === 'DINE_IN';
                const itemIsTakeaway = Boolean(item.isTakeaway);
                const itemNoteFlag = noteFlags.itemFlagsById[item.id];

                const isItemEditable = isNew && canUpdate && isOrderActive && Boolean(onEditOrderItem);
                const statusBadge = (
                  <Badge
                    variant="outline"
                    className={cn(
                      'text-[10px] px-1.5 py-0.5 font-bold shrink-0',
                      isNew &&
                        'border-amber-500/80 bg-amber-50 text-amber-800 dark:border-amber-400/70 dark:bg-amber-950/60 dark:text-amber-200',
                      isPrinted &&
                        'border-emerald-600/80 bg-emerald-50 text-emerald-800 dark:border-emerald-400/70 dark:bg-emerald-950/60 dark:text-emerald-200',
                      isCancelled &&
                        'border-rose-500/80 bg-rose-50 text-rose-700 dark:border-rose-400/70 dark:bg-rose-950/60 dark:text-rose-200',
                    )}
                  >
                    {isNew ? 'Mới gọi' : isPrinted ? 'Đã in bếp' : 'Đã huỷ'}
                  </Badge>
                );
                const takeawayBadge =
                  isTableOrder && itemIsTakeaway ? (
                    <Badge
                      variant="outline"
                      data-testid={`invoice-item-takeaway-badge-${item.id}`}
                      className="text-[10px] px-1.5 py-0.5 font-bold shrink-0 border-sky-500/80 bg-sky-50 text-sky-800 dark:border-sky-400/70 dark:bg-sky-950/60 dark:text-sky-200"
                    >
                      Mang về
                    </Badge>
                  ) : null;

                return (
                  <div
                    key={item.id}
                    data-testid={`invoice-item-${item.id}`}
                    className={cn(
                      'flex items-center justify-between rounded-lg border p-2.5 text-sm',
                      itemNoteFlag && !isCancelled && 'border-amber-400/80 bg-amber-50/40 dark:border-amber-600/60 dark:bg-amber-950/20',
                      isCancelled && 'bg-muted/40 opacity-60 line-through',
                    )}
                  >
                    <div className="min-w-0 flex-1 pr-2 space-y-1">
                      {isItemEditable ? (
                        <button
                          type="button"
                          data-testid={`edit-new-item-${item.id}`}
                          onClick={() => onEditOrderItem?.(item.id)}
                          title="Bấm để chỉnh sửa tuỳ chọn, cấp độ cay, số lượng hoặc ghi chú"
                          className="w-full text-left rounded-md px-1.5 py-0.5 -mx-1.5 hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 transition-colors cursor-pointer group space-y-0.5"
                        >
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-semibold leading-snug group-hover:text-accent-text transition-colors">
                              {item.quantity}x {displayName}
                            </span>
                            <Pencil className="h-3 w-3 shrink-0 text-muted-foreground opacity-75 group-hover:text-accent-text group-hover:opacity-100" />
                            {statusBadge}
                            {takeawayBadge}
                            {itemNoteFlag ? (
                              <Badge
                                variant="outline"
                                data-testid={`pos-item-note-flag-${item.id}`}
                                title={itemNoteFlag.reasons.join(' • ')}
                                className="text-[10px] px-1.5 py-0.5 font-bold shrink-0 border-amber-500 bg-amber-100 text-amber-900 dark:bg-amber-950/70 dark:text-amber-200 gap-1"
                              >
                                <AlertTriangle className="h-2.5 w-2.5" />
                                Kiểm tra ghi chú
                              </Badge>
                            ) : null}
                          </div>
                          {remainingModifiers.length > 0 ? (
                            <p className="text-xs text-muted-foreground">
                              {remainingModifiers.join(', ')}
                            </p>
                          ) : null}
                          {item.itemNote ? (
                            <p className="text-xs italic font-medium text-amber-700 dark:text-amber-300">
                              Ghi chú: {item.itemNote}
                            </p>
                          ) : null}
                          {itemNoteFlag ? (
                            <p className="text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                              {itemNoteFlag.summary}
                            </p>
                          ) : null}
                          <p className="text-xs font-bold text-price tabular-nums">
                            {item.lineTotal.toLocaleString('vi-VN')} đ
                          </p>
                        </button>
                      ) : (
                        <div className="space-y-0.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-semibold leading-snug">
                              {item.quantity}x {displayName}
                            </span>
                            {statusBadge}
                            {takeawayBadge}
                            {itemNoteFlag ? (
                              <Badge
                                variant="outline"
                                data-testid={`pos-item-note-flag-${item.id}`}
                                title={itemNoteFlag.reasons.join(' • ')}
                                className="text-[10px] px-1.5 py-0.5 font-bold shrink-0 border-amber-500 bg-amber-100 text-amber-900 dark:bg-amber-950/70 dark:text-amber-200 gap-1"
                              >
                                <AlertTriangle className="h-2.5 w-2.5" />
                                Kiểm tra ghi chú
                              </Badge>
                            ) : null}
                          </div>
                          {remainingModifiers.length > 0 ? (
                            <p className="text-xs text-muted-foreground">
                              {remainingModifiers.join(', ')}
                            </p>
                          ) : null}
                          {item.itemNote ? (
                            <p className="text-xs italic font-medium text-amber-700 dark:text-amber-300">
                              Ghi chú: {item.itemNote}
                            </p>
                          ) : null}
                          {itemNoteFlag ? (
                            <p className="text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                              {itemNoteFlag.summary}
                            </p>
                          ) : null}
                          <p className="text-xs font-bold text-price tabular-nums">
                            {item.lineTotal.toLocaleString('vi-VN')} đ
                          </p>
                        </div>
                      )}
                      {isTableOrder && !isCancelled && canUpdate && isOrderActive && onToggleOrderItemTakeaway ? (
                        <div className="pt-0.5">
                          <button
                            type="button"
                            data-testid={`toggle-item-takeaway-${item.id}`}
                            onClick={() => onToggleOrderItemTakeaway(item.id, !itemIsTakeaway)}
                            className={cn(
                              'inline-flex min-h-7 items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-bold transition-colors',
                              itemIsTakeaway
                                ? 'border-sky-600/60 bg-sky-50 text-sky-800 hover:bg-sky-100 dark:border-sky-400/60 dark:bg-sky-950/60 dark:text-sky-200'
                                : 'border-border bg-muted/40 text-muted-foreground hover:bg-muted hover:text-foreground',
                            )}
                            title={itemIsTakeaway ? 'Đổi sang dùng tại bàn' : 'Đánh dấu món này đóng hộp mang về'}
                          >
                            <ShoppingBag className="h-3 w-3 shrink-0" />
                            <span>{itemIsTakeaway ? 'Mang về · Đổi tại bàn' : '+ Mang về'}</span>
                          </button>
                        </div>
                      ) : null}
                    </div>

                    {!isCancelled && canUpdate && isOrderActive ? (
                      <div className="flex shrink-0 items-center gap-1.5">
                        {isNew ? (
                          <>
                            <Button
                              type="button"
                              size="icon"
                              variant="outline"
                              aria-label={`Giảm số lượng ${item.name}`}
                              className="h-8 w-8"
                              disabled={item.quantity <= 1}
                              onClick={() =>
                                onUpdateOrderItemQuantity(item.id, item.quantity - 1)
                              }
                            >
                              <Minus className="h-3.5 w-3.5" />
                            </Button>
                            <Button
                              type="button"
                              size="icon"
                              variant="outline"
                              aria-label={`Tăng số lượng ${item.name}`}
                              className="h-8 w-8"
                              onClick={() =>
                                onUpdateOrderItemQuantity(item.id, item.quantity + 1)
                              }
                            >
                              <Plus className="h-3.5 w-3.5" />
                            </Button>
                            <Popover
                              open={confirmDeleteItemId === item.id}
                              onOpenChange={(open) =>
                                setConfirmDeleteItemId(open ? item.id : null)
                              }
                            >
                              <PopoverTrigger asChild>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  aria-label={`Xoá món ${item.name}`}
                                  data-testid={`delete-new-item-${item.id}`}
                                  className="text-xs text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/50"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </Button>
                              </PopoverTrigger>
                              <PopoverContent
                                side="top"
                                align="end"
                                className="w-52 p-3 shadow-lg border bg-popover text-popover-foreground"
                              >
                                <p className="text-xs font-semibold mb-2">
                                  Xác nhận xoá món khỏi đơn?
                                </p>
                                <div className="flex items-center justify-end gap-1.5">
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    className="h-7 px-2 text-xs"
                                    onClick={() => setConfirmDeleteItemId(null)}
                                  >
                                    Huỷ
                                  </Button>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="destructive"
                                    data-testid={`confirm-delete-new-item-${item.id}`}
                                    className="h-7 px-2.5 text-xs font-bold"
                                    onClick={() => {
                                      setConfirmDeleteItemId(null);
                                      onRemoveOrCancelOrderItem(item.id);
                                    }}
                                  >
                                    Xoá món
                                  </Button>
                                </div>
                              </PopoverContent>
                            </Popover>
                          </>
                        ) : (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            data-testid={`cancel-printed-item-${item.id}`}
                            onClick={() => onRemoveOrCancelOrderItem(item.id)}
                            className="h-8 px-2.5 border-rose-500 text-xs font-semibold text-rose-700 hover:bg-rose-50 dark:border-rose-400/70 dark:text-rose-300 dark:hover:bg-rose-950/50 whitespace-nowrap"
                          >
                            Huỷ món bếp
                          </Button>
                        )}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>
        );
      })
      )}
      </div>

      <div className="shrink-0 border-t pt-2.5 sm:pt-3">
        {(() => {
          const hasDiscount =
            Boolean(order.discountSnapshot) || (order.discountAmount ?? 0) > 0;
          const discountAmount = order.discountAmount ?? 0;
          const subtotalAmount = order.subtotalAmount ?? order.totalAmount + discountAmount;
          const discountLabel =
            order.discountSnapshot?.kind === 'CODE'
              ? (order.discountSnapshot.code ?? order.discountSnapshot.name)
              : (order.discountSnapshot?.name ?? 'Giảm tay');

          return (
            <>
              {canCheckout && order.status === 'SERVING' && order.items.length > 0 && onOpenDiscount ? (
                <div className="mb-2 flex items-center justify-between gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    data-testid="btn-open-discount"
                    disabled={isDiscountPending || isDiscountLockedAfterSplit}
                    title={
                      isDiscountLockedAfterSplit
                        ? 'Đơn đã tách thanh toán có giảm giá nên không thể đổi sang ưu đãi khác'
                        : undefined
                    }
                    onClick={onOpenDiscount}
                    className="h-7 gap-1.5 px-2.5 text-xs font-semibold"
                  >
                    <Tag className="h-3.5 w-3.5 text-accent-text" />
                    <span>{hasDiscount ? `Đổi ưu đãi (${discountLabel})` : 'Áp dụng giảm giá'}</span>
                  </Button>

                  {hasDiscount && onRemoveDiscount ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      data-testid="btn-remove-discount"
                      disabled={isDiscountPending}
                      onClick={onRemoveDiscount}
                      className="h-7 gap-1 px-2 text-xs font-semibold text-rose-600 hover:bg-rose-50 hover:text-rose-700 dark:hover:bg-rose-950/30"
                    >
                      <X className="h-3.5 w-3.5" />
                      <span>Gỡ</span>
                    </Button>
                  ) : null}
                </div>
              ) : null}

              {hasDiscount ? (
                <div className="mb-1.5 space-y-1 text-xs">
                  <div className="flex items-center justify-between text-muted-foreground">
                    <span>Tạm tính</span>
                    <span data-testid="invoice-subtotal-amount" className="font-semibold tabular-nums">
                      {subtotalAmount.toLocaleString('vi-VN')} đ
                    </span>
                  </div>
                  <div className="flex items-start justify-between gap-2 text-emerald-700 dark:text-emerald-400">
                    <span className="leading-snug break-words">Giảm giá ({discountLabel})</span>
                    <span data-testid="invoice-discount-amount" className="shrink-0 font-bold tabular-nums">
                      -{discountAmount.toLocaleString('vi-VN')} đ
                    </span>
                  </div>
                </div>
              ) : null}

              {order.discountWarning ? (
                <div
                  data-testid="invoice-discount-warning"
                  className="mb-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-[11px] font-medium text-amber-800 dark:text-amber-300"
                >
                  {order.discountWarning === 'MIN_ORDER_NOT_MET'
                    ? 'Chưa đạt đơn tối thiểu nên mức giảm hiện tại tạm về 0 đ.'
                    : 'Không có món thuộc phạm vi ưu đãi nên mức giảm tạm về 0 đ.'}
                </div>
              ) : null}
            </>
          );
        })()}

        {order.orderType === 'DINE_IN' &&
        isOrderActive &&
        order.items.length > 0 &&
        canUpdate &&
        onChangeAddonIsTakeaway ? (
          <div
            data-testid="invoice-addon-serving-mode-selector"
            className="mb-2.5 rounded-lg border border-border bg-muted/30 px-2.5 py-1.5 space-y-1"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-bold text-muted-foreground">
                Lượt gọi thêm:
              </span>
              <div className="inline-flex max-w-full rounded-md border bg-background p-0.5">
                <button
                  type="button"
                  data-testid="invoice-addon-mode-dine-in"
                  aria-pressed={!addonIsTakeaway}
                  onClick={() => onChangeAddonIsTakeaway(false)}
                  className={cn(
                    'rounded px-2.5 py-1 text-[11px] font-bold transition-colors',
                    !addonIsTakeaway
                      ? 'bg-primary text-primary-foreground'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  Dùng tại bàn
                </button>
                <button
                  type="button"
                  data-testid="invoice-addon-mode-takeaway"
                  aria-pressed={addonIsTakeaway}
                  onClick={() => onChangeAddonIsTakeaway(true)}
                  className={cn(
                    'rounded px-2.5 py-1 text-[11px] font-bold transition-colors',
                    addonIsTakeaway
                      ? 'bg-amber-700 text-white'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  Mang về
                </button>
              </div>
            </div>
            {addonIsTakeaway ? (
              <p className="text-[10px] font-medium text-amber-800 dark:text-amber-300">
                Đang áp dụng Mang về cho các món Mới gọi của quầy chưa tách bếp.
              </p>
            ) : null}
          </div>
        ) : null}

        <div className="mb-2.5 sm:mb-3 flex items-center justify-between">
          <span className="text-xs sm:text-sm font-semibold text-muted-foreground">Tổng thanh toán</span>
          <span
            data-testid="invoice-total-amount"
            className="text-lg sm:text-xl font-extrabold text-price tabular-nums"
          >
            {order.totalAmount.toLocaleString('vi-VN')} đ
          </span>
        </div>

        {order.items.length === 0 ? (
          <div className="space-y-2">
            <div className="rounded-lg border border-amber-500/30 bg-amber-50 p-2.5 text-center text-xs font-semibold text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
              {order.orderType === 'TAKEAWAY'
                ? 'Đơn mang về chưa có món nào. Bạn có thể huỷ đơn nếu không tiếp tục.'
                : 'Đơn chưa có món nào. Bạn có thể huỷ đơn để giải phóng bàn.'}
            </div>
            {canUpdate && isOrderActive ? (
              <Button
                type="button"
                data-testid="btn-void-empty-order"
                disabled={isCancellingOrder}
                onClick={() =>
                  onCancelOrder?.(
                    order.orderType === 'TAKEAWAY'
                      ? 'Thu ngân huỷ đơn mang về rỗng'
                      : 'Thu ngân huỷ đơn bàn rỗng',
                  )
                }
                className="w-full h-10 px-3 text-xs xl:text-sm bg-rose-600 font-bold text-white hover:bg-rose-700 disabled:opacity-50 touch-manipulation active:scale-[0.98] shadow-xs"
              >
                {isCancellingOrder ? (
                  <Loader2 className="h-4 w-4 animate-spin shrink-0" />
                ) : (
                  <Trash2 className="h-4 w-4 shrink-0" />
                )}
                <span>
                  {order.tableSeatState === 'DETACHED'
                    ? 'Huỷ đơn chờ thanh toán'
                    : order.tableSeatState === 'QUEUED'
                      ? 'Huỷ đơn hàng chờ'
                      : order.orderType === 'TAKEAWAY'
                        ? 'Huỷ đơn mang về'
                        : 'Huỷ đơn & Giải phóng bàn'}
                </span>
              </Button>
            ) : null}
          </div>
        ) : isAllCancelled ? (
          <div className="space-y-2">
            <div className="rounded-lg border border-rose-500/30 bg-rose-50 p-2.5 text-center text-xs font-semibold text-rose-800 dark:bg-rose-950/40 dark:text-rose-200">
              {order.orderType === 'TAKEAWAY'
                ? 'Tất cả món đã bị huỷ. Hãy huỷ đơn mang về.'
                : 'Tất cả món đã bị huỷ. Hãy huỷ đơn để giải phóng bàn.'}
            </div>
            {canUpdate && isOrderActive ? (
              <Button
                type="button"
                data-testid="btn-void-order"
                disabled={isCancellingOrder}
                onClick={() => onCancelOrder?.()}
                className="w-full h-10 px-3 text-xs xl:text-sm bg-rose-600 font-bold text-white hover:bg-rose-700 disabled:opacity-50 touch-manipulation active:scale-[0.98] shadow-xs"
              >
                {isCancellingOrder ? (
                  <Loader2 className="h-4 w-4 animate-spin shrink-0" />
                ) : (
                  <Trash2 className="h-4 w-4 shrink-0" />
                )}
                <span>
                  {order.tableSeatState === 'DETACHED'
                    ? 'Huỷ đơn chờ thanh toán'
                    : order.tableSeatState === 'QUEUED'
                      ? 'Huỷ đơn hàng chờ'
                      : order.orderType === 'TAKEAWAY'
                        ? 'Huỷ đơn mang về'
                        : 'Huỷ đơn & Giải phóng bàn'}
                </span>
              </Button>
            ) : null}
          </div>
        ) : isTakeawayWaitingPickup ? (
          <div className="space-y-2">
            {canSplitKitchen && hasNewItems ? (
              <Button
                type="button"
                data-testid="btn-split-kitchen-waiting-pickup"
                disabled={isSplitPending}
                onClick={onSplitKitchen}
                className="w-full h-10 px-3 text-xs xl:text-sm bg-amber-700 font-bold text-white hover:bg-amber-800 gap-1.5 shadow-xs"
              >
                {isSplitPending ? (
                  <Loader2 className="h-4 w-4 animate-spin shrink-0" />
                ) : (
                  <Printer className="h-4 w-4 shrink-0" />
                )}
                <span>Tách bếp ({newItemsCount} món chưa báo bếp)</span>
              </Button>
            ) : null}

            {(canUpdate || canCheckout) && onHandoverTakeaway ? (
              <Button
                type="button"
                data-testid="btn-handover-takeaway"
                disabled={isHandoverPending}
                onClick={onHandoverTakeaway}
                className="w-full h-11 px-3 text-sm bg-emerald-700 font-extrabold text-white hover:bg-emerald-800 active:scale-[0.98] gap-2 shadow-xs"
              >
                {isHandoverPending ? (
                  <Loader2 className="h-4 w-4 animate-spin shrink-0" />
                ) : (
                  <PackageCheck className="h-4 w-4 shrink-0" />
                )}
                <span>Xác nhận đã giao khách</span>
              </Button>
            ) : null}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {canSplitKitchen && hasPrintedItems ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-testid="btn-reprint-kitchen"
                  disabled={isReprintPending}
                  onClick={() => onReprintKitchen?.()}
                  className="h-9 px-2.5 text-xs font-semibold gap-1.5"
                >
                  <Printer className="h-3.5 w-3.5 shrink-0" />
                  <span>In lại phiếu bếp</span>
                </Button>
              ) : null}
              {onReprintOfficialReceipt ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-testid="btn-reprint-official-receipt"
                  onClick={onReprintOfficialReceipt}
                  className={cn(
                    'h-9 px-2.5 text-xs font-semibold gap-1.5',
                    !(canSplitKitchen && hasPrintedItems) && 'sm:col-span-2',
                  )}
                >
                  <Printer className="h-3.5 w-3.5 shrink-0" />
                  <span>In lại hoá đơn</span>
                </Button>
              ) : null}
            </div>
          </div>
        ) : isDineInTableHolding ? (
          <div className="space-y-2">
            {(canTableAction || canCheckout) && onReleaseTableHold ? (
              <Button
                type="button"
                data-testid="btn-release-table-hold"
                disabled={isReleasingTableHold}
                onClick={onReleaseTableHold}
                className="w-full h-11 px-3 text-sm bg-teal-700 font-extrabold text-white hover:bg-teal-800 active:scale-[0.98] gap-2 shadow-xs"
              >
                {isReleasingTableHold ? (
                  <Loader2 className="h-4 w-4 animate-spin shrink-0" />
                ) : (
                  <PackageCheck className="h-4 w-4 shrink-0" />
                )}
                <span>Khách đã rời bàn</span>
              </Button>
            ) : null}

            {canTableAction && onOpenTableAction ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-testid="btn-table-action-held"
                onClick={onOpenTableAction}
                className="w-full h-9 px-2.5 text-xs font-semibold gap-1.5"
              >
                <ArrowLeftRight className="h-3.5 w-3.5 shrink-0" />
                <span>Đổi bàn</span>
              </Button>
            ) : null}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {canSplitKitchen && hasPrintedItems ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-testid="btn-reprint-kitchen"
                  disabled={isReprintPending}
                  onClick={() => onReprintKitchen?.()}
                  className="h-9 px-2.5 text-xs font-semibold gap-1.5"
                >
                  <Printer className="h-3.5 w-3.5 shrink-0" />
                  <span>In lại phiếu bếp</span>
                </Button>
              ) : null}
              {onReprintOfficialReceipt ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-testid="btn-reprint-official-receipt"
                  onClick={onReprintOfficialReceipt}
                  className={cn(
                    'h-9 px-2.5 text-xs font-semibold gap-1.5',
                    !(canSplitKitchen && hasPrintedItems) && 'sm:col-span-2',
                  )}
                >
                  <Printer className="h-3.5 w-3.5 shrink-0" />
                  <span>In lại hoá đơn</span>
                </Button>
              ) : null}
            </div>
          </div>
        ) : !canPerformAnyAction ? null : (
          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-2">
              {canTableAction ? (
                <Button
                  type="button"
                  variant="outline"
                  data-testid="btn-table-action"
                  disabled={!isOrderActive || order.tableSeatState === 'QUEUED'}
                  onClick={onOpenTableAction}
                  className="h-auto min-h-11 lg:min-h-10 min-w-0 px-2 py-1.5 sm:px-3 text-xs xl:text-sm font-semibold whitespace-normal text-center leading-tight touch-manipulation active:scale-[0.98]"
                >
                  <ArrowLeftRight className="h-4 w-4 shrink-0" />
                  <span className="sm:hidden">{order.orderType === 'TAKEAWAY' ? 'Gán bàn' : 'Đổi bàn'}</span>
                  <span className="hidden sm:inline">{order.orderType === 'TAKEAWAY' ? 'Chuyển vào bàn / Gộp bàn' : 'Đổi / Gộp / Tách bàn'}</span>
                </Button>
              ) : null}

              {canSplitKitchen ? (
                <Button
                  type="button"
                  data-testid="btn-split-kitchen"
                  disabled={isSplitDisabled}
                  onClick={onSplitKitchen}
                  className="h-auto min-h-11 lg:min-h-10 min-w-0 px-2 py-1.5 sm:px-3 text-xs xl:text-sm bg-amber-700 font-bold text-white whitespace-normal text-center leading-tight hover:bg-amber-800 disabled:bg-muted disabled:text-muted-foreground disabled:border disabled:border-border disabled:opacity-100 disabled:shadow-none touch-manipulation active:scale-[0.98] shadow-xs"
                >
                  {isSplitPending ? (
                    <Loader2 className="h-4 w-4 animate-spin shrink-0" />
                  ) : (
                    <Printer className="h-4 w-4 shrink-0" />
                  )}
                  <span>Tách bếp</span>
                </Button>
              ) : null}

              {/* In tạm tính (QR): Chỉ mở Popover khi có từ 2 lựa chọn hợp lệ trở lên */}
              {!canSplitByItems && !hasProvisionalReleaseOption ? (
                <Button
                  type="button"
                  variant="secondary"
                  data-testid="btn-provisional-bill"
                  disabled={isProvisionalPending || order.status !== 'SERVING'}
                  onClick={onPrintProvisionalBill}
                  className="h-auto min-h-11 lg:min-h-10 min-w-0 px-2 py-1.5 sm:px-3 text-xs xl:text-sm font-semibold whitespace-normal text-center leading-tight touch-manipulation active:scale-[0.98]"
                >
                  <QrCode className="h-4 w-4 shrink-0" />
                  <span className="sm:hidden">Tạm tính QR</span>
                  <span className="hidden sm:inline">In tạm tính (QR)</span>
                </Button>
              ) : (
                <Popover open={provisionalMenuOpen} onOpenChange={setProvisionalMenuOpen}>
                  <PopoverTrigger asChild>
                    <Button
                      type="button"
                      variant="secondary"
                      data-testid="btn-provisional-bill"
                      disabled={isProvisionalPending || order.status !== 'SERVING'}
                      className="h-auto min-h-11 lg:min-h-10 min-w-0 px-2 py-1.5 sm:px-3 text-xs xl:text-sm font-semibold whitespace-normal text-center leading-tight touch-manipulation active:scale-[0.98]"
                    >
                      <QrCode className="h-4 w-4 shrink-0" />
                      <span className="sm:hidden">Tạm tính QR</span>
                      <span className="hidden sm:inline">In tạm tính (QR)</span>
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent
                    data-pos-billing-options
                    side="top"
                    align="start"
                    sideOffset={6}
                    className="w-52 space-y-1.5 border bg-popover p-2 text-popover-foreground shadow-xl [&>button]:h-auto [&>button]:min-h-8 [&>button]:whitespace-normal [&>button]:py-1.5 [&>button]:text-left"
                  >
                    <p className="px-1.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                      Chọn chế độ In tạm tính
                    </p>
                    <Button
                      type="button"
                      size="sm"
                      variant="default"
                      data-testid="provisional-option-all"
                      onClick={() => {
                        setProvisionalMenuOpen(false);
                        onPrintProvisionalBill();
                      }}
                      className="w-full justify-start gap-2 font-bold text-xs"
                    >
                      <Layers className="h-3.5 w-3.5 shrink-0" />
                      <span>Tất cả ({order.totalAmount.toLocaleString('vi-VN')} đ)</span>
                    </Button>
                    {hasProvisionalReleaseOption ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        data-testid="provisional-option-release"
                        disabled={isProvisionalPending}
                        title="In phiếu tạm tính, chuyển hoá đơn sang mục Chờ thanh toán tại quầy và trả bàn về trạng thái trống (không huỷ đơn)"
                        onClick={() => {
                          setProvisionalMenuOpen(false);
                          onPrintProvisionalAndRelease?.();
                        }}
                        className="w-full justify-start gap-2 font-bold text-xs text-amber-900 dark:text-amber-200"
                      >
                        <HandCoins className="h-3.5 w-3.5 shrink-0 text-amber-700 dark:text-amber-300" />
                        <span>Tạm tính &amp; Chuyển bill ra quầy</span>
                      </Button>
                    ) : null}
                    {canSplitByItems ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        data-testid="provisional-option-split"
                        onClick={() => {
                          setProvisionalMenuOpen(false);
                          onOpenSplitProvisionalBill?.();
                        }}
                        className="w-full justify-start gap-2 font-semibold text-xs"
                      >
                        <Split className="h-3.5 w-3.5 shrink-0 text-accent-text" />
                        <span>Tách đơn (Chọn từng món)</span>
                      </Button>
                    ) : null}
                  </PopoverContent>
                </Popover>
              )}

              {/* Thanh toán: Mở thẳng khi chỉ còn <= 1 phần món; từ 2 phần trở lên mở Popover Tất cả / Tách đơn */}
              {canCheckout ? (
                !canSplitByItems ? (
                  <Button
                    type="button"
                    data-testid="btn-checkout"
                    disabled={order.status !== 'SERVING'}
                    onClick={onOpenCheckout}
                    className="h-auto min-h-11 lg:min-h-10 min-w-0 px-2 py-1.5 sm:px-3 text-xs xl:text-sm bg-emerald-700 font-bold text-white whitespace-normal text-center leading-tight hover:bg-emerald-800 disabled:bg-muted disabled:text-muted-foreground disabled:border disabled:border-border disabled:opacity-100 disabled:shadow-none touch-manipulation active:scale-[0.98] shadow-xs"
                  >
                    <CreditCard className="h-4 w-4 shrink-0" />
                    <span>Thanh toán</span>
                  </Button>
                ) : (
                  <Popover open={checkoutMenuOpen} onOpenChange={setCheckoutMenuOpen}>
                    <PopoverTrigger asChild>
                      <Button
                        type="button"
                        data-testid="btn-checkout"
                        disabled={order.status !== 'SERVING'}
                        className="h-auto min-h-11 lg:min-h-10 min-w-0 px-2 py-1.5 sm:px-3 text-xs xl:text-sm bg-emerald-700 font-bold text-white whitespace-normal text-center leading-tight hover:bg-emerald-800 disabled:bg-muted disabled:text-muted-foreground disabled:border disabled:border-border disabled:opacity-100 disabled:shadow-none touch-manipulation active:scale-[0.98] shadow-xs"
                      >
                        <CreditCard className="h-4 w-4 shrink-0" />
                        <span>Thanh toán</span>
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent
                      data-pos-billing-options
                      side="top"
                      align="end"
                      sideOffset={6}
                      className="w-52 space-y-1.5 border bg-popover p-2 text-popover-foreground shadow-xl [&>button]:h-auto [&>button]:min-h-8 [&>button]:whitespace-normal [&>button]:py-1.5 [&>button]:text-left"
                    >
                      <p className="px-1.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                        Chọn chế độ Thanh toán
                      </p>
                      <Button
                        type="button"
                        size="sm"
                        data-testid="checkout-option-all"
                        onClick={() => {
                          setCheckoutMenuOpen(false);
                          onOpenCheckout();
                        }}
                        className="w-full justify-start gap-2 bg-emerald-700 text-white hover:bg-emerald-800 font-bold text-xs"
                      >
                        <Layers className="h-3.5 w-3.5 shrink-0" />
                        <span>Tất cả ({order.totalAmount.toLocaleString('vi-VN')} đ)</span>
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        data-testid="checkout-option-split"
                        onClick={() => {
                          setCheckoutMenuOpen(false);
                          onOpenSplitCheckout?.();
                        }}
                        className="w-full justify-start gap-2 font-semibold text-xs"
                      >
                        <Split className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                        <span>Tách đơn (Chọn từng món)</span>
                      </Button>
                    </PopoverContent>
                  </Popover>
                )
              ) : null}
            </div>

            {order.orderType === 'DINE_IN' &&
            order.status === 'SERVING' &&
            order.tableSeatState === 'SEATED' &&
            (canTableAction || canCheckout) &&
            onReleaseTableForCheckout ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-testid="btn-release-table-for-checkout"
                disabled={isReleaseTablePending}
                title="Giữ nguyên hoá đơn ở mục Chờ thanh toán tại quầy và trả bàn về trống cho khách mới (không huỷ đơn)"
                onClick={onReleaseTableForCheckout}
                className="w-full h-auto min-h-9 px-2.5 py-1.5 text-xs font-bold whitespace-normal text-center leading-tight border-amber-500/60 bg-amber-500/10 text-amber-900 hover:bg-amber-500/20 dark:text-amber-200 gap-1.5"
              >
                {isReleaseTablePending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                ) : (
                  <HandCoins className="h-3.5 w-3.5 shrink-0" />
                )}
                <span>Chuyển bill ra quầy (Trả bàn trống)</span>
              </Button>
            ) : null}

            {order.orderType === 'DINE_IN' &&
            order.status === 'SERVING' &&
            order.tableSeatState === 'DETACHED' &&
            (canTableAction || canCheckout) &&
            onRestoreDetachedOrder ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-testid="btn-restore-detached-table"
                disabled={isRestoreTablePending}
                onClick={onRestoreDetachedOrder}
                className="w-full h-auto min-h-9 px-2.5 py-1.5 text-xs font-bold whitespace-normal text-center leading-tight gap-1.5"
              >
                {isRestoreTablePending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                ) : (
                  <RotateCcw className="h-3.5 w-3.5 shrink-0" />
                )}
                <span>Đưa lại vào bàn</span>
              </Button>
            ) : null}

            {canSplitKitchen && hasPrintedItems ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-testid="btn-reprint-kitchen"
                disabled={isReprintPending}
                onClick={() => onReprintKitchen?.()}
                className="w-full h-auto min-h-8 px-2.5 py-1 text-xs font-semibold whitespace-normal text-center leading-tight gap-1.5"
                title="In lại toàn bộ phiếu bếp của đơn"
              >
                {isReprintPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                ) : (
                  <Printer className="h-3.5 w-3.5 shrink-0" />
                )}
                <span>In lại toàn bộ phiếu bếp</span>
              </Button>
            ) : null}
          </div>
        )}
      </div>

      <Dialog open={zoomOpen} onOpenChange={setZoomOpen}>
        <DialogContent
          flush
          closeLabel="Đóng"
          className="w-[calc(100vw-2rem)] sm:max-w-3xl lg:max-w-4xl"
          data-testid="zoom-invoice-dialog"
        >
          <DialogHeader flush className="pr-20 sm:pr-20">
            <DialogTitle className="flex flex-wrap items-center gap-2 text-lg font-bold">
              <span>{resolvedHeaderLabel}</span>
              <Badge
                className={cn(
                  'shrink-0 font-bold px-2.5 py-0.5 text-xs',
                  order.status === 'PENDING' && 'bg-amber-700 text-white',
                  order.status === 'SERVING' && 'bg-rose-600 text-white',
                  order.status === 'PAID' && 'bg-emerald-700 text-white',
                  order.status === 'VOIDED' && 'bg-slate-600 text-white',
                  order.status === 'MERGED' && 'bg-purple-600 text-white',
                )}
              >
                {resolvedStatusLabel}
              </Badge>
            </DialogTitle>
            <DialogDescription className="text-xs">
              Mã HĐ: <span className="font-mono font-semibold text-foreground">{order.orderCode}</span> • Nguồn: {resolvedOrderSourceLabel} • Tổng số lượng: {activeItems.reduce((sum, item) => sum + item.quantity, 0)} món
            </DialogDescription>
          </DialogHeader>

          <DialogBody className="space-y-4">
            {sortedBatches.length === 0 ? (
              <div className="py-10 text-center text-sm text-muted-foreground">
                Đơn chưa có món nào.
              </div>
            ) : (
              sortedBatches.map(([batchNo, batchItems]) => (
                <div key={batchNo} className="space-y-2">
                  <div className="rounded bg-muted px-3 py-1 text-xs font-bold uppercase tracking-wider text-muted-foreground">
                    {batchNo === 1 ? 'Lượt 1' : `GỌI THÊM - LƯỢT ${batchNo}`}
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {batchItems.map((item) => {
                      const isCancelled = item.kitchenStatus === 'CANCELLED';
                      const isPrinted = item.kitchenStatus === 'PRINTED';
                      const { displayName, remainingModifiers } = formatProductNameWithSize(
                        item.name,
                        item.modifiers,
                      );
                      return (
                        <div
                          key={item.id}
                          className={cn(
                            'flex items-start justify-between gap-2 rounded-lg border p-3 text-sm',
                            isCancelled && 'bg-muted/40 opacity-60 line-through',
                          )}
                        >
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-semibold">
                                {item.quantity}x {displayName}
                              </span>
                              <Badge variant="outline" className="text-[10px] px-1.5 py-0">
                                {item.kitchenStatus === 'NEW' ? 'Mới gọi' : isPrinted ? 'Đã in bếp' : 'Đã huỷ'}
                              </Badge>
                              {order.orderType === 'DINE_IN' && item.isTakeaway ? (
                                <Badge
                                  variant="outline"
                                  className="text-[10px] px-1.5 py-0 border-sky-500/80 bg-sky-50 text-sky-800 dark:border-sky-400/70 dark:bg-sky-950/60 dark:text-sky-200"
                                >
                                  Mang về
                                </Badge>
                              ) : null}
                            </div>
                            {remainingModifiers.length > 0 ? (
                              <p className="text-xs text-muted-foreground">{remainingModifiers.join(', ')}</p>
                            ) : null}
                            {item.itemNote ? (
                              <p className="text-xs italic text-amber-600 dark:text-amber-300">
                                Ghi chú: {item.itemNote}
                              </p>
                            ) : null}
                          </div>
                          <span className="shrink-0 font-bold text-price tabular-nums">
                            {item.lineTotal.toLocaleString('vi-VN')} đ
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))
            )}
          </DialogBody>

          <DialogFooter flush className="justify-between">
            <span className="text-sm font-medium text-muted-foreground">Tổng thanh toán</span>
            <span className="text-xl font-black text-price tabular-nums">
              {order.totalAmount.toLocaleString('vi-VN')} đ
            </span>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <CancelOrderConfirmDialog
        open={cancelDialogOpen}
        onOpenChange={setCancelDialogOpen}
        order={order}
        isPending={isCancellingOrder}
        onConfirm={async (reason) => {
          await onCancelOrder?.(reason);
          setCancelDialogOpen(false);
        }}
      />
    </div>
  );
}
