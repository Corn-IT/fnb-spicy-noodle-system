import {
  analyzePosOrderNoteFlags,
  canSplitOrderItems,
  formatProductNameWithSize,
  type OrderDetailResponse,
  type PosOrderNoteItemFlag,
} from '@fnb/shared';
import {
  AlertTriangle,
  ArrowLeftRight,
  CheckCircle,
  ChefHat,
  CreditCard,
  GitMerge,
  HandCoins,
  Loader2,
  Minus,
  MoreHorizontal,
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

import { Button } from '@/components/ui/button';
import { useStoreSettings } from '@/hooks/use-store-settings';
import { cn } from '@/utils/cn';
import { DraftDiscardButton } from '../components/draft-discard-button';
import { CancelOrderConfirmDialog } from '../components/cancel-order-confirm-dialog';
import type { PosMenuSelectedItem } from '../components/pos-menu-types';
import type { PosWorkspace } from '../hooks/use-pos-workspace';
import { TouchActionSheet, type TouchSheetAction } from './touch-action-sheet';
import { TouchConfirmDialog, useTouchConfirm } from './touch-confirm-dialog';
import { SHORT_SCREEN_QUERY, useMediaQuery } from './use-media-query';

type OrderItem = OrderDetailResponse['items'][number];

const formatMoney = (amount: number) => `${amount.toLocaleString('vi-VN')} đ`;

export interface TouchCartPanelProps {
  workspace: PosWorkspace;
}

/** Cột giỏ hàng / hoá đơn bên phải màn đặt món cảm ứng. */
export function TouchCartPanel({ workspace }: TouchCartPanelProps) {
  const confirm = useTouchConfirm();
  const { currentOrder } = workspace;

  return (
    <aside
      data-testid="touch-cart-panel"
      className="flex w-[320px] max-w-[56%] shrink-0 flex-col overflow-y-auto overscroll-contain border-l bg-card min-[1100px]:w-[360px] xl:w-[400px]"
    >
      {currentOrder ? (
        <LiveOrderCart workspace={workspace} order={currentOrder} askConfirm={confirm.ask} />
      ) : (
        <DraftCart workspace={workspace} askConfirm={confirm.ask} />
      )}
      <TouchConfirmDialog request={confirm.request} onClose={confirm.close} />
    </aside>
  );
}

type AskConfirm = ReturnType<typeof useTouchConfirm>['ask'];

function DraftCart({ workspace, askConfirm }: { workspace: PosWorkspace; askConfirm: AskConfirm }) {
  const { draftItems, draftTarget, permissions, pending, actions } = workspace;
  const isShortScreen = useMediaQuery(SHORT_SCREEN_QUERY);
  const total = draftItems.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0);

  return (
    <>
      <div className="min-h-20 flex-1 space-y-2 overflow-y-auto overscroll-contain p-3">
        {draftItems.length === 0 ? (
          <EmptyCart
            title="Chưa chọn món"
            hint={
              draftTarget
                ? 'Chạm vào món bên trái để thêm vào đơn mới.'
                : 'Quay lại sơ đồ bàn để chọn bàn.'
            }
          />
        ) : (
          draftItems.map((item, index) => (
            <DraftItemRow
              key={`${item.productId}-${index}`}
              item={item}
              index={index}
              canEdit={permissions.canCreateOrder}
              onEdit={() => actions.openEditDraftItem(index)}
              onDecrease={() => actions.updateDraftQty(index, -1)}
              onIncrease={() => actions.updateDraftQty(index, 1)}
              onRemove={() =>
                askConfirm({
                  title: 'Bỏ món khỏi đơn?',
                  description: `${item.quantity} x ${item.name}`,
                  confirmLabel: 'Bỏ món',
                  tone: 'destructive',
                  onConfirm: () => actions.removeDraftItem(index),
                })
              }
            />
          ))
        )}
      </div>
      <div className="shrink-0 space-y-3 border-t p-3">
        <TotalRow amount={total} />
        {draftItems.length > 0 ? (
          <Button type="button" variant="outline" className="w-full" disabled={pending.isDraftPending} onClick={actions.chooseDraftTarget}>
            {draftTarget?.orderType === null || (draftTarget?.orderType === 'DINE_IN' && draftTarget.tableId === null)
              ? 'Gán bàn hoặc chọn Mang về'
              : 'Đổi bàn hoặc chọn Mang về'}
          </Button>
        ) : null}
        {draftTarget && (permissions.canDiscardDraft || permissions.canSaveDraft) ? (
          <DraftDiscardButton testId="touch-discard-draft" disabled={false} pending={pending.isDraftPending} canCancel={permissions.canDiscardDraft} canClear={permissions.canSaveDraft && ((draftTarget.orderType !== null && !(draftTarget.orderType === 'DINE_IN' && draftTarget.tableId === null)) || permissions.canDiscardDraft)} cancelWhenEmpty={draftTarget.orderType === null || (draftTarget.orderType === 'DINE_IN' && draftTarget.tableId === null)} onDiscard={actions.discardDraft} onClearItems={actions.clearDraftItems} itemCount={draftItems.length} />
        ) : null}
        <Button
          type="button"
          variant="outline"
          data-testid="touch-save-draft"
          disabled={!permissions.canSaveDraft || draftItems.length === 0 || pending.isDraftPending || pending.isSavingDraft}
          onClick={() => void actions.saveDraft()}
          className={cn('w-full font-bold', isShortScreen ? 'h-11 text-sm' : 'h-12 text-base')}
        >
          {pending.isSavingDraft ? 'Đang lưu giỏ tạm...' : 'Lưu giỏ tạm'}
        </Button>
        <Button
          type="button"
          data-testid="touch-submit-draft"
          disabled={
            !permissions.canCreateOrder || draftItems.length === 0 || pending.isDraftPending || pending.isSubmittingDraft
            || !draftTarget || draftTarget.orderType === null || (draftTarget.orderType === 'DINE_IN' && draftTarget.tableId === null)
          }
          onClick={() => void actions.submitDraftOrder()}
          className={cn(
            'w-full bg-emerald-700 font-extrabold text-white hover:bg-emerald-800',
            isShortScreen ? 'h-12 text-base' : 'h-16 text-lg',
          )}
        >
          {pending.isSubmittingDraft ? (
            <Loader2 className="h-5 w-5 animate-spin" />
          ) : (
            <CheckCircle className="h-5 w-5" />
          )}
          Xác nhận tạo đơn
        </Button>
      </div>
    </>
  );
}

function DraftItemRow({
  item,
  index,
  canEdit = false,
  onEdit,
  onDecrease,
  onIncrease,
  onRemove,
}: {
  item: PosMenuSelectedItem;
  index: number;
  canEdit?: boolean;
  onEdit?: () => void;
  onDecrease: () => void;
  onIncrease: () => void;
  onRemove: () => void;
}) {
  return (
    <div
      data-testid={`touch-draft-item-${index}`}
      className="space-y-2 rounded-xl border bg-background p-2.5"
    >
      {canEdit && onEdit ? (
        <button
          type="button"
          data-testid={`touch-edit-draft-item-${index}`}
          onClick={onEdit}
          className="w-full text-left rounded-lg p-1 -m-1 hover:bg-muted/40 active:bg-muted/70 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
        >
          <ItemText
            name={item.name}
            modifiers={item.modifierLabels}
            note={item.itemNote ?? null}
            lineTotal={item.unitPrice * item.quantity}
          />
          <span className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-accent-text">
            <Pencil className="h-3 w-3" />
            Chạm để sửa món
          </span>
        </button>
      ) : (
        <ItemText
          name={item.name}
          modifiers={item.modifierLabels}
          note={item.itemNote ?? null}
          lineTotal={item.unitPrice * item.quantity}
        />
      )}
      <div className="flex items-center justify-between gap-2">
        <QuantityStepper
          name={item.name}
          quantity={item.quantity}
          canDecrease={item.quantity > 1}
          onDecrease={onDecrease}
          onIncrease={onIncrease}
        />
        <RemoveButton label={`Bỏ món ${item.name}`} onClick={onRemove} />
      </div>
    </div>
  );
}

function LiveOrderCart({
  workspace,
  order,
  askConfirm,
}: {
  workspace: PosWorkspace;
  order: OrderDetailResponse;
  askConfirm: AskConfirm;
}) {
  const { permissions, pending, actions, dialogs, selectedPendingAlert, addonIsTakeaway, setAddonIsTakeaway, productsById } = workspace;
  const { settings } = useStoreSettings();
  const { canUpdateOrder, canSplitKitchen, canTableAction, canCheckout } = permissions;
  const [moreOpen, setMoreOpen] = React.useState(false);
  const [cancelOpen, setCancelOpen] = React.useState(false);
  // Màn thấp: gom Đổi/Gộp bàn và Giảm giá vào "Thêm…" để danh sách món còn đủ chỗ hiển thị.
  const isShortScreen = useMediaQuery(SHORT_SCREEN_QUERY);

  const noteFlags = React.useMemo(() => {
    if (!productsById || productsById.size === 0) {
      return { hasAnyFlag: false, flaggedCount: 0, itemFlagsById: {}, orderNoteReasons: [] };
    }
    return analyzePosOrderNoteFlags({
      order,
      productsById,
      config: settings.qr.noteGuard,
    });
  }, [order, productsById, settings.qr.noteGuard]);

  const isOrderActive = order.status === 'PENDING' || order.status === 'SERVING';
  const isServing = order.status === 'SERVING';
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
  const newItemCount = order.items
    .filter((item) => item.kitchenStatus === 'NEW')
    .reduce((sum, item) => sum + item.quantity, 0);
  const hasPrintedItems = order.items.some((item) => item.kitchenStatus === 'PRINTED');
  const canSplitByItems = canSplitOrderItems(order.items);
  const hasDiscount = Boolean(order.discountSnapshot) || (order.discountAmount ?? 0) > 0;
  const discountAmount = order.discountAmount ?? 0;
  const subtotalAmount = order.subtotalAmount ?? order.totalAmount + discountAmount;
  const discountLabel =
    order.discountSnapshot?.kind === 'CODE'
      ? (order.discountSnapshot.code ?? order.discountSnapshot.name)
      : (order.discountSnapshot?.name ?? 'Giảm tay');
  const canUseDiscount = canCheckout && isServing && order.items.length > 0;
  const cancelOrderLabel =
    order.tableSeatState === 'DETACHED'
      ? 'Huỷ đơn chờ thanh toán'
      : order.tableSeatState === 'QUEUED'
        ? 'Huỷ đơn hàng chờ'
        : order.orderType === 'TAKEAWAY'
          ? 'Huỷ đơn mang về'
          : 'Huỷ đơn & giải phóng bàn';

  const batches = React.useMemo(() => {
    const map = new Map<number, OrderItem[]>();
    for (const item of order.items) {
      const list = map.get(item.batchNo) ?? [];
      list.push(item);
      map.set(item.batchNo, list);
    }
    return [...map.entries()].sort((a, b) => a[0] - b[0]);
  }, [order.items]);

  const tableActionDisabled = !canTableAction || !isOrderActive || order.tableSeatState === 'QUEUED';
  const isDiscountLockedAfterSplit = Boolean(order.discountSnapshot?.hasDiscountedSplit);
  const discountDisabled = !canUseDiscount || pending.isDiscountPending || isDiscountLockedAfterSplit;

  const moreActions: TouchSheetAction[] = [
    ...(isShortScreen
      ? [
          {
            key: 'table-action',
            label: order.orderType === 'TAKEAWAY' ? 'Gán bàn' : 'Đổi / Gộp / Tách bàn',
            icon: ArrowLeftRight,
            disabled: tableActionDisabled,
            onSelect: () => dialogs.setTableActionOpen(true),
          },
          {
            key: 'discount',
            label: hasDiscount ? 'Đổi ưu đãi' : 'Áp dụng giảm giá',
            ...(isDiscountLockedAfterSplit
              ? { hint: 'Đã tách bill có giảm giá nên không thể đổi ưu đãi khác' }
              : {}),
            icon: Tag,
            disabled: discountDisabled,
            onSelect: () => dialogs.setDiscountDialogOpen(true),
          },
        ]
      : []),
    ...(canUseDiscount && hasDiscount
      ? [
          {
            key: 'remove-discount',
            label: 'Gỡ giảm giá',
            hint: `${discountLabel}: -${formatMoney(discountAmount)}`,
            icon: X,
            disabled: pending.isDiscountPending,
            onSelect: () => void actions.removeDiscount(),
          },
        ]
      : []),
    {
      key: 'split-provisional',
      label: 'Tạm tính tách món',
      hint: !canSplitByItems
        ? 'Đơn cần từ 2 phần món trở lên để tách'
        : hasDiscount
          ? 'Tự động áp dụng ưu đãi của đơn cho các món tách'
          : 'Chọn từng món để in tạm tính',
      icon: Split,
      disabled: !isServing || !canSplitByItems,
      onSelect: () => dialogs.setSplitDialogMode('PROVISIONAL'),
    },
    ...(canCheckout
      ? [
          {
            key: 'split-checkout',
            label: 'Thanh toán tách món',
            hint: !canSplitByItems
              ? 'Đơn cần từ 2 phần món trở lên để tách'
              : hasDiscount
                ? 'Tự động áp dụng ưu đãi của đơn cho các món tách'
                : 'Khách trả riêng một phần món',
            icon: Split,
            tone: 'success' as const,
            disabled: !isServing || !canSplitByItems,
            onSelect: () => dialogs.setSplitDialogMode('CHECKOUT'),
          },
        ]
      : []),
    ...(order.orderType === 'DINE_IN' &&
    isServing &&
    order.tableSeatState === 'SEATED' &&
    (canTableAction || canCheckout)
      ? [
          {
            key: 'release-table',
            label: 'Chuyển bill ra quầy',
            hint: 'Trả bàn trống cho khách mới, giữ nguyên bill ở khu Chờ thanh toán tại quầy',
            icon: HandCoins,
            disabled: pending.isReleaseTablePending,
            onSelect: () => void actions.releaseTableForCheckout(),
          },
          {
            key: 'provisional-and-release',
            label: 'In tạm tính & Chuyển bill ra quầy',
            hint: 'In QR tạm tính và chuyển bill ra quầy, trả bàn trống ngay',
            icon: QrCode,
            disabled: pending.isProvisionalPending,
            onSelect: () => void actions.provisionalAndReleaseTable(),
          },
        ]
      : []),
    ...(order.orderType === 'DINE_IN' &&
    isServing &&
    order.tableSeatState === 'DETACHED' &&
    (canTableAction || canCheckout)
      ? [
          {
            key: 'restore-table',
            label: 'Đưa lại vào bàn',
            hint: 'Gán đơn chờ thu trở lại bàn trống',
            icon: RotateCcw,
            disabled: pending.isRestoreTablePending,
            onSelect: () => void actions.restoreDetachedOrder(),
          },
        ]
      : []),
    ...(order.orderType === 'DINE_IN' && order.tableSeatState === 'QUEUED' && canTableAction
      ? [
          {
            key: 'merge-queued-into-table',
            label: 'Gộp vào đơn hiện tại của bàn',
            hint: 'Khách ngồi chung nhóm đang phục vụ',
            icon: GitMerge,
            disabled: pending.isMergeQueuedPending,
            onSelect: () => void actions.mergeQueuedOrder(),
          },
        ]
      : []),
    ...(canSplitKitchen && hasPrintedItems
      ? [
          {
            key: 'reprint-kitchen',
            label: 'In lại toàn bộ phiếu bếp',
            icon: Printer,
            disabled: pending.isReprintPending,
            onSelect: () => void actions.reprintKitchen(),
          },
        ]
      : []),
    ...(canUpdateOrder && isOrderActive
      ? [
          {
            key: 'cancel-order',
            label: cancelOrderLabel,
            hint: 'Cần nhập lý do huỷ',
            icon: Trash2,
            tone: 'destructive' as const,
            disabled: pending.isCancellingOrder,
            onSelect: () => setCancelOpen(true),
          },
        ]
      : []),
  ];

  const confirmRemoveItem = (item: OrderItem) => {
    const isPrinted = item.kitchenStatus === 'PRINTED';
    askConfirm({
      title: isPrinted ? 'Huỷ món đã gửi bếp?' : 'Xoá món khỏi đơn?',
      description: isPrinted
        ? `${item.quantity} x ${item.name} — máy sẽ in phiếu báo huỷ xuống bếp.`
        : `${item.quantity} x ${item.name}`,
      confirmLabel: isPrinted ? 'Huỷ món' : 'Xoá món',
      tone: 'destructive',
      onConfirm: () => void actions.removeOrCancelOrderItem(item.id),
    });
  };

  return (
    <>
      {isTakeawayWaitingPickup ? (
        <div
          data-testid="touch-waiting-pickup-banner"
          className="mx-3 mt-3 flex shrink-0 flex-col gap-1 rounded-xl border border-emerald-500/50 bg-emerald-50/80 px-3 py-2 text-xs font-bold text-emerald-950 dark:bg-emerald-950/35 dark:text-emerald-100"
        >
          <span className="inline-flex items-center gap-1.5">
            <PackageCheck className="h-4 w-4 text-emerald-700 dark:text-emerald-300 shrink-0" />
            <span>Đã thanh toán · Đang chờ giao khách</span>
          </span>
          <span className="font-medium opacity-90">
            Kiểm tra món khi bếp ra đồ rồi bấm &quot;Xác nhận đã giao khách&quot;.
          </span>
        </div>
      ) : isDineInTableHolding ? (
        <div
          data-testid="touch-dinein-hold-banner"
          className="mx-3 mt-3 flex shrink-0 flex-col gap-1 rounded-xl border border-teal-500/50 bg-teal-50/80 px-3 py-2 text-xs font-bold text-teal-950 dark:bg-teal-950/35 dark:text-teal-100"
        >
          <span className="inline-flex items-center gap-1.5">
            <PackageCheck className="h-4 w-4 text-teal-700 dark:text-teal-300 shrink-0" />
            <span>Đã thanh toán · Khách còn ngồi</span>
          </span>
          <span className="font-medium opacity-90">
            Bàn vẫn đang giữ để khách ăn tiếp hoặc gọi thêm món. Bấm &quot;Khách đã rời bàn&quot; khi khách ra về.
          </span>
        </div>
      ) : order.tableHeldPaidOrder ? (
        <div
          data-testid="touch-linked-held-paid-banner"
          className="mx-3 mt-3 flex shrink-0 flex-col gap-1 rounded-xl border border-teal-500/50 bg-teal-50/80 px-3 py-2 text-xs font-bold text-teal-950 dark:bg-teal-950/35 dark:text-teal-100"
        >
          <span>
            Đã TT trước: {formatMoney(order.tableHeldPaidOrder.totalAmount)} (HĐ #{order.tableHeldPaidOrder.orderCode})
          </span>
        </div>
      ) : order.tableSeatState === 'DETACHED' ? (
        <div
          data-testid="touch-detached-banner"
          className="mx-3 mt-3 flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/50 bg-amber-500/15 px-3 py-2 text-xs font-bold text-amber-950 dark:text-amber-100"
        >
          <span>Đang chờ thanh toán tại quầy (bàn đã giải phóng)</span>
          {canTableAction || canCheckout ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              data-testid="touch-restore-detached-btn"
              disabled={pending.isRestoreTablePending}
              onClick={() => void actions.restoreDetachedOrder()}
              className="h-8 text-xs font-bold gap-1"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Đưa lại bàn
            </Button>
          ) : null}
        </div>
      ) : order.tableSeatState === 'QUEUED' ? (
        <div
          data-testid="touch-queued-banner"
          className="mx-3 mt-3 flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-500/50 bg-sky-500/15 px-3 py-2 text-xs font-bold text-sky-950 dark:text-sky-100"
        >
          <span>
            Hàng chờ khách mới
            {order.tableCurrentActiveOrder
              ? ` • Bàn đang giữ #${order.tableCurrentActiveOrder.orderCode}`
              : ''}
          </span>
          {canTableAction ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              data-testid="touch-merge-queued-btn"
              disabled={pending.isMergeQueuedPending}
              onClick={() => void actions.mergeQueuedOrder()}
              className="h-8 text-xs font-bold gap-1"
            >
              <GitMerge className="h-3.5 w-3.5" />
              Gộp vào đơn bàn
            </Button>
          ) : null}
        </div>
      ) : null}

      {canUpdateOrder && order.status === 'PENDING' && order.orderSource === 'QR_CODE' ? (
        <div className="shrink-0 border-b p-3">
          <Button
            type="button"
            data-testid="touch-approve-qr"
            disabled={pending.isApprovingQr}
            onClick={() => void actions.approveQrOrder()}
            className="h-14 w-full bg-amber-700 text-base font-extrabold text-white hover:bg-amber-800"
          >
            <CheckCircle className="h-5 w-5" />
            Duyệt đơn QR
          </Button>
        </div>
      ) : null}

      {selectedPendingAlert?.isOverdue ? (
        <div
          role="alert"
          className="mx-3 mt-3 flex shrink-0 items-start gap-2 rounded-xl border border-red-600 bg-red-600/15 p-3 text-sm font-bold text-red-900 dark:text-red-100"
        >
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 animate-pulse text-red-600" />
          <span>
            {selectedPendingAlert.kind === 'ADDON'
              ? `Món gọi thêm QR đã chờ ${selectedPendingAlert.elapsedMinutes} phút chưa gửi bếp.`
              : `Đơn QR mới đã chờ ${selectedPendingAlert.elapsedMinutes} phút chưa duyệt.`}
          </span>
        </div>
      ) : null}

      {order.note ? (
        <div className="mx-3 mt-3 shrink-0 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm font-medium text-amber-900 dark:text-amber-200">
          {order.note}
        </div>
      ) : null}

      {noteFlags.hasAnyFlag ? (
        <div
          data-testid="touch-note-review-banner"
          role="status"
          className="mx-3 mt-2 shrink-0 space-y-1 rounded-xl border border-amber-500/70 bg-amber-50 px-3 py-2 text-xs text-amber-950 dark:border-amber-600/70 dark:bg-amber-950/40 dark:text-amber-100"
        >
          <div className="flex items-center gap-1.5 font-bold">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <span>Kiểm tra ghi chú QR ({noteFlags.flaggedCount} mục cần chú ý)</span>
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

      <div className="min-h-20 flex-1 space-y-3 overflow-y-auto overscroll-contain p-3">
        {order.items.length === 0 ? (
          <EmptyCart title="Đơn chưa có món nào" hint="Chạm vào món bên trái để thêm." />
        ) : (
          batches.map(([batchNo, items]) => {
            const hasPrintedInBatch = items.some((item) => item.kitchenStatus === 'PRINTED');
            return (
              <section key={batchNo} className="space-y-2">
                <header className="flex min-h-10 items-center justify-between rounded-lg bg-muted px-3 text-xs font-extrabold uppercase tracking-wider text-muted-foreground">
                  <span>{batchNo === 1 ? 'Lượt 1' : `Gọi thêm - Lượt ${batchNo}`}</span>
                  {canSplitKitchen && hasPrintedInBatch ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      data-testid={`touch-reprint-batch-${batchNo}`}
                      disabled={pending.isReprintPending}
                      onClick={() => void actions.reprintKitchen(batchNo)}
                      className="gap-1 text-amber-800 dark:text-amber-400"
                    >
                      <Printer className="h-4 w-4" />
                      In lại
                    </Button>
                  ) : null}
                </header>
                {items.map((item) => (
                  <LiveItemRow
                    key={item.id}
                    item={item}
                    noteFlag={noteFlags.itemFlagsById[item.id]}
                    isTableOrder={order.orderType === 'DINE_IN'}
                    canEdit={canUpdateOrder && isOrderActive}
                    onEdit={
                      item.kitchenStatus === 'NEW' && canUpdateOrder && isOrderActive
                        ? () => actions.openEditOrderItem(item.id)
                        : undefined
                    }
                    onChangeQuantity={(quantity) =>
                      void actions.updateOrderItemQuantity(item.id, quantity)
                    }
                    onToggleTakeaway={() =>
                      void actions.toggleOrderItemTakeaway(item.id, !item.isTakeaway)
                    }
                    onRemove={() => confirmRemoveItem(item)}
                  />
                ))}
              </section>
            );
          })
        )}
      </div>

      <div className={cn('shrink-0 border-t', isShortScreen ? 'space-y-2 p-2.5' : 'space-y-2.5 p-3')}>
        {order.orderType === 'DINE_IN' &&
        isOrderActive &&
        order.items.length > 0 &&
        canUpdateOrder ? (
          <div
            data-testid="touch-addon-serving-mode-selector"
            className="flex items-center justify-between gap-2 rounded-xl border bg-muted/30 px-2.5 py-1.5"
          >
            <span className="text-xs font-bold text-muted-foreground">Lượt gọi thêm:</span>
            <div className="inline-flex rounded-lg border bg-background p-0.5">
              <button
                type="button"
                data-testid="touch-addon-mode-dine-in"
                aria-pressed={!addonIsTakeaway}
                onClick={() => setAddonIsTakeaway(false)}
                className={cn(
                  'rounded-md px-3 py-1.5 text-xs font-bold transition-colors',
                  !addonIsTakeaway
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground',
                )}
              >
                Dùng tại bàn
              </button>
              <button
                type="button"
                data-testid="touch-addon-mode-takeaway"
                aria-pressed={addonIsTakeaway}
                onClick={() => setAddonIsTakeaway(true)}
                className={cn(
                  'rounded-md px-3 py-1.5 text-xs font-bold transition-colors',
                  addonIsTakeaway
                    ? 'bg-amber-700 text-white'
                    : 'text-muted-foreground',
                )}
              >
                Mang về
              </button>
            </div>
          </div>
        ) : null}
        {hasDiscount ? (
          <div className="space-y-1 text-sm">
            <div className="flex justify-between text-muted-foreground">
              <span>Tạm tính</span>
              <span className="font-semibold tabular-nums">{formatMoney(subtotalAmount)}</span>
            </div>
            <div className="flex items-start justify-between gap-2 text-emerald-700 dark:text-emerald-400">
              <span className="leading-snug break-words">Giảm giá ({discountLabel})</span>
              <span className="shrink-0 font-bold tabular-nums">-{formatMoney(discountAmount)}</span>
            </div>
          </div>
        ) : null}
        {order.discountWarning ? (
          <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs font-medium text-amber-800 dark:text-amber-300">
            {order.discountWarning === 'MIN_ORDER_NOT_MET'
              ? 'Chưa đạt đơn tối thiểu nên mức giảm hiện tại tạm về 0 đ.'
              : 'Không có món thuộc phạm vi ưu đãi nên mức giảm tạm về 0 đ.'}
          </p>
        ) : null}
        <TotalRow amount={order.totalAmount} />

        {order.items.length === 0 || isAllCancelled ? (
          canUpdateOrder && isOrderActive ? (
            <Button
              type="button"
              data-testid="touch-void-order"
              disabled={pending.isCancellingOrder}
              onClick={() =>
                askConfirm({
                  title: `${cancelOrderLabel}?`,
                  description: isAllCancelled
                    ? 'Tất cả món trong đơn đã bị huỷ.'
                    : 'Đơn chưa có món nào.',
                  confirmLabel: 'Huỷ đơn',
                  tone: 'destructive',
                  onConfirm: () =>
                    void actions.cancelOrder(
                      isAllCancelled
                        ? undefined
                        : order.orderType === 'TAKEAWAY'
                          ? 'Thu ngân huỷ đơn mang về rỗng'
                          : 'Thu ngân huỷ đơn bàn rỗng',
                    ),
                })
              }
              className="h-14 w-full bg-rose-600 text-base font-bold text-white hover:bg-rose-700"
            >
              <Trash2 className="h-5 w-5" />
              {cancelOrderLabel}
            </Button>
          ) : null
        ) : isTakeawayWaitingPickup ? (
          <div className="space-y-2">
            {canSplitKitchen && newItemCount > 0 ? (
              <Button
                type="button"
                data-testid="touch-split-kitchen-waiting-pickup"
                disabled={pending.isSplitPending}
                onClick={() => void actions.splitKitchen()}
                className="h-12 w-full bg-amber-700 text-sm font-bold text-white hover:bg-amber-800"
              >
                {pending.isSplitPending ? (
                  <Loader2 className="h-5 w-5 animate-spin" />
                ) : (
                  <ChefHat className="h-5 w-5" />
                )}
                <span>Gửi bếp ({newItemCount} món chưa báo)</span>
              </Button>
            ) : null}

            {canUpdateOrder || canCheckout ? (
              <Button
                type="button"
                data-testid="touch-handover-takeaway"
                disabled={pending.isHandoverPending}
                onClick={() => void actions.handoverTakeaway()}
                className="h-14 w-full bg-emerald-700 text-base font-extrabold text-white hover:bg-emerald-800"
              >
                {pending.isHandoverPending ? (
                  <Loader2 className="h-5 w-5 animate-spin" />
                ) : (
                  <PackageCheck className="h-5 w-5" />
                )}
                <span>Xác nhận đã giao khách</span>
              </Button>
            ) : null}

            <div className="grid grid-cols-2 gap-2">
              {canSplitKitchen && hasPrintedItems ? (
                <Button
                  type="button"
                  variant="outline"
                  data-testid="touch-reprint-kitchen"
                  disabled={pending.isReprintPending}
                  onClick={() => void actions.reprintKitchen()}
                  className="h-12 text-xs font-bold"
                >
                  <Printer className="h-4 w-4" />
                  <span>In lại bếp</span>
                </Button>
              ) : null}
              <Button
                type="button"
                variant="outline"
                data-testid="touch-reprint-official-receipt"
                onClick={() => actions.reprintOfficialReceipt()}
                className={cn(
                  'h-12 text-xs font-bold',
                  !(canSplitKitchen && hasPrintedItems) && 'col-span-2',
                )}
              >
                <Printer className="h-4 w-4" />
                <span>In lại hoá đơn</span>
              </Button>
            </div>
          </div>
        ) : isDineInTableHolding ? (
          <div className="space-y-2">
            {(canTableAction || canCheckout) ? (
              <Button
                type="button"
                data-testid="touch-release-table-hold"
                disabled={pending.isReleasingTableHold}
                onClick={() => void actions.releaseTableHold()}
                className="h-14 w-full bg-teal-700 text-base font-extrabold text-white hover:bg-teal-800"
              >
                {pending.isReleasingTableHold ? (
                  <Loader2 className="h-5 w-5 animate-spin" />
                ) : (
                  <PackageCheck className="h-5 w-5" />
                )}
                <span>Khách đã rời bàn</span>
              </Button>
            ) : null}

            {canTableAction ? (
              <Button
                type="button"
                variant="outline"
                data-testid="touch-table-action-held"
                onClick={() => dialogs.setTableActionOpen(true)}
                className="h-12 w-full text-sm font-bold gap-2"
              >
                <ArrowLeftRight className="h-4 w-4 shrink-0" />
                <span>Đổi bàn</span>
              </Button>
            ) : null}

            <div className="grid grid-cols-2 gap-2">
              {canSplitKitchen && hasPrintedItems ? (
                <Button
                  type="button"
                  variant="outline"
                  data-testid="touch-reprint-kitchen"
                  disabled={pending.isReprintPending}
                  onClick={() => void actions.reprintKitchen()}
                  className="h-12 text-xs font-bold"
                >
                  <Printer className="h-4 w-4" />
                  <span>In lại bếp</span>
                </Button>
              ) : null}
              <Button
                type="button"
                variant="outline"
                data-testid="touch-reprint-official-receipt"
                onClick={() => actions.reprintOfficialReceipt()}
                className={cn(
                  'h-12 text-xs font-bold',
                  !(canSplitKitchen && hasPrintedItems) && 'col-span-2',
                )}
              >
                <Printer className="h-4 w-4" />
                <span>In lại hoá đơn</span>
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            <div
              className={cn(
                'grid',
                isShortScreen
                  ? 'grid-cols-[minmax(0,1.45fr)_minmax(0,1.1fr)_minmax(0,0.8fr)] gap-1.5'
                  : 'grid-cols-2 gap-2',
              )}
            >
              {canSplitKitchen ? (
                <Button
                  type="button"
                  data-testid="touch-split-kitchen"
                  disabled={pending.isSplitPending || newItemCount === 0 || !isOrderActive}
                  onClick={() => void actions.splitKitchen()}
                  className={cn(
                    'bg-amber-700 font-bold text-white hover:bg-amber-800 disabled:bg-muted disabled:text-muted-foreground',
                    isShortScreen ? 'h-auto min-h-12 gap-1 whitespace-normal px-1 py-1.5 text-center text-sm leading-tight' : 'h-14 text-base',
                  )}
                >
                  {pending.isSplitPending ? (
                    <Loader2 className="h-5 w-5 animate-spin" />
                  ) : (
                    <ChefHat className="h-5 w-5" />
                  )}
                  <span>Gửi bếp{newItemCount > 0 ? ` (${newItemCount})` : ''}</span>
                </Button>
              ) : null}
              <Button
                type="button"
                variant="secondary"
                data-testid="touch-provisional-bill"
                disabled={pending.isProvisionalPending || !isServing}
                onClick={() => void actions.printProvisionalBill()}
                className={cn(
                  'font-bold',
                  isShortScreen ? 'h-auto min-h-12 gap-1 whitespace-normal px-1 py-1.5 text-center text-sm leading-tight' : 'h-14 text-base',
                  !canSplitKitchen && !isShortScreen && 'col-span-2',
                )}
              >
                {pending.isProvisionalPending ? (
                  <Loader2 className="h-5 w-5 animate-spin" />
                ) : (
                  <QrCode className="h-5 w-5" />
                )}
                <span>Tạm tính</span>
              </Button>
              {isShortScreen ? (
                <MoreButton disabled={moreActions.length === 0} compact onClick={() => setMoreOpen(true)} />
              ) : null}
            </div>
            {isShortScreen ? null : (
              <div className="grid grid-cols-3 gap-2">
                <Button
                  type="button"
                  variant="outline"
                  data-testid="touch-table-action"
                  disabled={tableActionDisabled}
                  onClick={() => dialogs.setTableActionOpen(true)}
                  className="h-auto min-h-14 min-w-0 flex-col gap-0.5 whitespace-normal px-1 py-1.5 text-center text-xs font-bold leading-tight [overflow-wrap:anywhere]"
                >
                  <ArrowLeftRight className="h-5 w-5" />
                  <span className="max-w-full">
                    {order.orderType === 'TAKEAWAY' ? 'Gán bàn' : <>Đổi/Gộp/<wbr />Tách bàn</>}
                  </span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  data-testid="touch-open-discount"
                  disabled={discountDisabled}
                  title={
                    isDiscountLockedAfterSplit
                      ? 'Đơn đã tách thanh toán có giảm giá nên không thể đổi sang ưu đãi khác'
                      : undefined
                  }
                  onClick={() => dialogs.setDiscountDialogOpen(true)}
                  className="h-auto min-h-14 min-w-0 flex-col gap-0.5 whitespace-normal px-1 py-1.5 text-center text-xs font-bold leading-tight [overflow-wrap:anywhere]"
                >
                  <Tag className="h-5 w-5" />
                  <span className="max-w-full">{hasDiscount ? 'Đổi ưu đãi' : 'Giảm giá'}</span>
                </Button>
                <MoreButton disabled={moreActions.length === 0} onClick={() => setMoreOpen(true)} />
              </div>
            )}
            {canCheckout ? (
              <Button
                type="button"
                data-testid="touch-checkout"
                disabled={!isServing}
                onClick={() => dialogs.setCheckoutOpen(true)}
                className={cn(
                  'w-full justify-between bg-emerald-700 px-5 font-extrabold text-white hover:bg-emerald-800 disabled:bg-muted disabled:text-muted-foreground',
                  isShortScreen ? 'h-12 text-base' : 'h-16 text-lg',
                )}
              >
                <span className="flex items-center gap-2">
                  <CreditCard className="h-6 w-6" />
                  Thanh toán
                </span>
                <span className="tabular-nums">{formatMoney(order.totalAmount)}</span>
              </Button>
            ) : null}
            {order.status === 'PENDING' ? (
              <p className="text-center text-xs font-medium text-muted-foreground">
                Gửi bếp hoặc duyệt đơn QR để mở Tạm tính và Thanh toán.
              </p>
            ) : null}
          </div>
        )}
      </div>

      <TouchActionSheet
        open={moreOpen}
        onOpenChange={setMoreOpen}
        title="Thao tác khác"
        description={order.tableLabel ?? order.orderCode}
        actions={moreActions}
        testId="touch-more-sheet"
      />

      <CancelOrderConfirmDialog
        open={cancelOpen}
        onOpenChange={setCancelOpen}
        order={order}
        isPending={pending.isCancellingOrder}
        onConfirm={async (reason) => {
          await actions.cancelOrder(reason);
          setCancelOpen(false);
        }}
      />
    </>
  );
}

function MoreButton({
  disabled,
  compact = false,
  onClick,
}: {
  disabled: boolean;
  compact?: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      type="button"
      variant="outline"
      data-testid="touch-more-actions"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'flex-col gap-0.5 px-1 text-xs font-bold',
        compact ? 'h-12' : 'h-14',
      )}
    >
      <MoreHorizontal className="h-5 w-5" />
      Thêm…
    </Button>
  );
}

function LiveItemRow({
  item,
  noteFlag,
  isTableOrder,
  canEdit,
  onEdit,
  onChangeQuantity,
  onToggleTakeaway,
  onRemove,
}: {
  item: OrderItem;
  noteFlag?: PosOrderNoteItemFlag;
  isTableOrder: boolean;
  canEdit: boolean;
  onEdit?: () => void;
  onChangeQuantity: (quantity: number) => void;
  onToggleTakeaway: () => void;
  onRemove: () => void;
}) {
  const isCancelled = item.kitchenStatus === 'CANCELLED';
  const isNew = item.kitchenStatus === 'NEW';
  const itemIsTakeaway = Boolean(item.isTakeaway);

  return (
    <div
      data-testid={`touch-order-item-${item.id}`}
      className={cn(
        'space-y-2 rounded-xl border bg-background p-2.5',
        noteFlag && !isCancelled && 'border-amber-400/80 bg-amber-50/40 dark:border-amber-600/60 dark:bg-amber-950/20',
        isCancelled && 'opacity-55',
      )}
    >
      <div className="flex items-start gap-2">
        <div className={cn('min-w-0 flex-1', isCancelled && 'line-through')}>
          {isNew && canEdit && onEdit ? (
            <button
              type="button"
              data-testid={`touch-edit-item-${item.id}`}
              onClick={onEdit}
              className="w-full min-w-0 text-left rounded-lg p-1 -m-1 hover:bg-muted/40 active:bg-muted/70 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
            >
              <ItemText
                name={`${item.quantity} x ${item.name}`}
                modifiers={item.modifiers}
                note={item.itemNote}
                lineTotal={item.lineTotal}
              />
              {noteFlag ? (
                <div
                  data-testid={`touch-item-note-flag-${item.id}`}
                  className="mt-1 inline-flex items-center gap-1 rounded-md border border-amber-500 bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-900 dark:bg-amber-950/70 dark:text-amber-200"
                >
                  <AlertTriangle className="h-3 w-3 shrink-0" />
                  <span>Kiểm tra ghi chú: {noteFlag.summary}</span>
                </div>
              ) : null}
              <span className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-accent-text">
                <Pencil className="h-3 w-3" />
                Chạm để sửa món
              </span>
            </button>
          ) : (
            <div>
              <ItemText
                name={`${item.quantity} x ${item.name}`}
                modifiers={item.modifiers}
                note={item.itemNote}
                lineTotal={item.lineTotal}
              />
              {noteFlag ? (
                <div
                  data-testid={`touch-item-note-flag-${item.id}`}
                  className="mt-1 inline-flex items-center gap-1 rounded-md border border-amber-500 bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-900 dark:bg-amber-950/70 dark:text-amber-200"
                >
                  <AlertTriangle className="h-3 w-3 shrink-0" />
                  <span>Kiểm tra ghi chú: {noteFlag.summary}</span>
                </div>
              ) : null}
            </div>
          )}
        </div>
        <div className="flex flex-col items-end gap-1 shrink-0">
          <span
            className={cn(
              'rounded-md px-2 py-0.5 text-xs font-bold',
              isNew && 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-200',
              item.kitchenStatus === 'PRINTED' &&
                'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200',
              isCancelled && 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-200',
            )}
          >
            {isNew ? 'Mới' : isCancelled ? 'Đã huỷ' : 'Đã in bếp'}
          </span>
          {isTableOrder && itemIsTakeaway ? (
            <span className="rounded-md bg-sky-100 px-2 py-0.5 text-xs font-bold text-sky-800 dark:bg-sky-950/60 dark:text-sky-200">
              Mang về
            </span>
          ) : null}
          {isTableOrder && canEdit && !isCancelled ? (
            <button
              type="button"
              data-testid={`touch-toggle-item-takeaway-${item.id}`}
              onClick={onToggleTakeaway}
              className={cn(
                'inline-flex min-h-8 items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-bold transition-colors',
                itemIsTakeaway
                  ? 'border-sky-600/60 bg-sky-50 text-sky-800 dark:border-sky-400/60 dark:bg-sky-950/60 dark:text-sky-200'
                  : 'border-border bg-muted/40 text-muted-foreground',
              )}
            >
              <ShoppingBag className="h-3.5 w-3.5 shrink-0" />
              <span>{itemIsTakeaway ? 'Mang về · Đổi tại bàn' : '+ Mang về'}</span>
            </button>
          ) : null}
        </div>
      </div>
      {canEdit && !isCancelled ? (
        <div className="flex items-center justify-between gap-2">
          {isNew ? (
            <QuantityStepper
              name={item.name}
              quantity={item.quantity}
              canDecrease={item.quantity > 1}
              onDecrease={() => onChangeQuantity(item.quantity - 1)}
              onIncrease={() => onChangeQuantity(item.quantity + 1)}
            />
          ) : (
            <span />
          )}
          {isNew ? (
            <RemoveButton label={`Xoá món ${item.name}`} onClick={onRemove} />
          ) : (
            <Button
              type="button"
              variant="outline"
              data-testid={`touch-cancel-printed-${item.id}`}
              onClick={onRemove}
              className="border-rose-500 font-semibold text-rose-700 dark:text-rose-300"
            >
              Huỷ món bếp
            </Button>
          )}
        </div>
      ) : null}
    </div>
  );
}

function ItemText({
  name,
  modifiers,
  note,
  lineTotal,
}: {
  name: string;
  modifiers: string[];
  note: string | null;
  lineTotal: number;
}) {
  const { displayName, remainingModifiers } = formatProductNameWithSize(name, modifiers);
  return (
    <div className="min-w-0 space-y-0.5">
      <p className="text-base font-bold leading-snug">{displayName}</p>
      {remainingModifiers.length > 0 ? (
        <p className="text-sm text-muted-foreground">{remainingModifiers.join(', ')}</p>
      ) : null}
      {note ? (
        <p className="text-sm font-medium italic text-amber-700 dark:text-amber-300">
          Ghi chú: {note}
        </p>
      ) : null}
      <p className="text-sm font-bold text-price tabular-nums">{formatMoney(lineTotal)}</p>
    </div>
  );
}

function QuantityStepper({
  name,
  quantity,
  canDecrease,
  onDecrease,
  onIncrease,
}: {
  name: string;
  quantity: number;
  canDecrease: boolean;
  onDecrease: () => void;
  onIncrease: () => void;
}) {
  return (
    <div className="flex items-center gap-1.5">
      <Button
        type="button"
        variant="outline"
        size="icon"
        aria-label={`Giảm số lượng ${name}`}
        disabled={!canDecrease}
        onClick={onDecrease}
        className="h-11 w-11"
      >
        <Minus className="h-5 w-5" />
      </Button>
      <span className="w-9 text-center text-lg font-extrabold tabular-nums">{quantity}</span>
      <Button
        type="button"
        variant="outline"
        size="icon"
        aria-label={`Tăng số lượng ${name}`}
        onClick={onIncrease}
        className="h-11 w-11"
      >
        <Plus className="h-5 w-5" />
      </Button>
    </div>
  );
}

function RemoveButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      aria-label={label}
      onClick={onClick}
      className="h-11 w-11 text-rose-600 dark:text-rose-400"
    >
      <Trash2 className="h-5 w-5" />
    </Button>
  );
}

function TotalRow({ amount }: { amount: number }) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-base font-semibold text-muted-foreground">Tổng cộng</span>
      <span
        data-testid="touch-cart-total"
        className="text-2xl font-extrabold text-price tabular-nums"
      >
        {formatMoney(amount)}
      </span>
    </div>
  );
}

function EmptyCart({ title, hint }: { title: string; hint: string }) {
  return (
    <div className="flex h-48 flex-col items-center justify-center rounded-2xl border border-dashed p-4 text-center text-muted-foreground">
      <ShoppingBag className="mb-2 h-10 w-10 opacity-40" />
      <p className="text-base font-semibold">{title}</p>
      <p className="mt-1 text-sm">{hint}</p>
    </div>
  );
}
