import type { PosWorkspace } from '../hooks/use-pos-workspace';
import { CheckoutConfirmDialog } from './checkout-confirm-dialog';
import { PosDiscountDialog } from './pos-discount-dialog';
import { ProductOptionsDialog } from './product-options-dialog';
import { QueuedOrderConfirmDialog } from './queued-order-confirm-dialog';
import { RestoreTableDialog } from './restore-table-dialog';
import { SplitOrderItemsDialog } from './split-order-items-dialog';
import { TableActionDialog } from './table-action-dialog';
import { TableDualOrderPopover } from './table-dual-order-popover';

export interface PosWorkspaceDialogsProps {
  workspace: PosWorkspace;
  nowMs?: number;
}

/** Bộ dialog nghiệp vụ dùng chung (đổi/gộp bàn, thanh toán, giảm giá, tách đơn, chỉnh sửa món, hàng chờ 2 khách) của quầy POS. */
export function PosWorkspaceDialogs({ workspace, nowMs }: PosWorkspaceDialogsProps) {
  const {
    currentOrder,
    gridData,
    dialogs,
    pending,
    permissions,
    actions,
    dualOrderTable,
    setDualOrderTable,
  } = workspace;

  return (
    <>
      <ProductOptionsDialog
        product={dialogs.editingItemTarget?.product ?? null}
        mode="edit"
        editInstanceKey={dialogs.editingItemTarget?.editInstanceKey}
        initialValue={dialogs.editingItemTarget?.initialValue}
        showTakeawayToggle={Boolean(
          dialogs.editingItemTarget?.kind === 'order' &&
            currentOrder &&
            currentOrder.orderType === 'DINE_IN' &&
            (currentOrder.status === 'PENDING' || currentOrder.status === 'SERVING'),
        )}
        isSubmitting={
          dialogs.editingItemTarget?.kind === 'order' ? pending.isPatchingItems : false
        }
        onClose={() => dialogs.setEditingItemTarget(null)}
        onConfirm={actions.confirmEditItem}
      />

      <TableActionDialog
        open={dialogs.tableActionOpen}
        onOpenChange={dialogs.setTableActionOpen}
        order={currentOrder}
        tables={gridData?.tables ?? []}
        isSubmitting={pending.isTableActionPending}
        onConfirm={actions.confirmTableAction}
      />

      <CheckoutConfirmDialog
        open={dialogs.checkoutOpen}
        onOpenChange={dialogs.setCheckoutOpen}
        order={currentOrder}
        isSubmitting={pending.isCheckoutPending}
        onConfirmCheckout={actions.confirmCheckout}
      />

      <PosDiscountDialog
        open={dialogs.discountDialogOpen}
        onOpenChange={dialogs.setDiscountDialogOpen}
        order={currentOrder}
        isSubmitting={pending.isApplyingDiscount}
        onApplyDiscount={actions.applyDiscount}
      />

      <TableDualOrderPopover
        table={dualOrderTable}
        nowMs={nowMs}
        onOpenChange={(open) => {
          if (!open) setDualOrderTable(null);
        }}
        onSelectOrder={actions.selectSummaryOrder}
      />

      <QueuedOrderConfirmDialog
        open={Boolean(dialogs.queuedConfirmAction)}
        onOpenChange={(open) => {
          if (!open) dialogs.setQueuedConfirmAction(null);
        }}
        action={dialogs.queuedConfirmAction}
        queuedOrder={currentOrder}
        isSubmitting={pending.isApprovingQr || pending.isSplitPending}
        isMerging={pending.isMergeQueuedPending}
        onConfirmReleaseAndProceed={() => void actions.confirmQueuedActionWithRelease()}
        onMergeInstead={permissions.canTableAction ? () => void actions.mergeQueuedOrder() : undefined}
      />

      <RestoreTableDialog
        open={dialogs.restoreTableOpen}
        onOpenChange={dialogs.setRestoreTableOpen}
        order={currentOrder}
        tables={gridData?.tables ?? []}
        isSubmitting={pending.isRestoreTablePending}
        onConfirm={(tableId) => void actions.restoreDetachedOrder(tableId)}
      />

      {dialogs.splitDialogMode ? (
        <SplitOrderItemsDialog
          open={Boolean(dialogs.splitDialogMode)}
          onOpenChange={(open) => {
            if (!open) dialogs.setSplitDialogMode(null);
          }}
          mode={dialogs.splitDialogMode}
          order={currentOrder}
          isSubmitting={pending.isSplitDialogPending}
          onPrintSplitProvisional={actions.printSplitProvisional}
          onConfirmSplitCheckout={actions.confirmSplitCheckout}
        />
      ) : null}
    </>
  );
}
