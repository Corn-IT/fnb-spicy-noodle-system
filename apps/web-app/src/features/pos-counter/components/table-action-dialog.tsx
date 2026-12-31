import {
  canSplitOrderItems,
  countActiveOrderUnits,
  TableActionType,
  type OrderDetailResponse,
  type PosTableGridResponse,
  type TableActionRequest,
  type TableActionType as TableActionTypeValue,
} from '@fnb/shared';
import { Minus, Plus } from 'lucide-react';
import * as React from 'react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useAppMessages } from '@/hooks/use-app-messages';
import { cn } from '@/utils/cn';

export interface TableActionDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  order: OrderDetailResponse | null;
  tables: PosTableGridResponse['tables'];
  isSubmitting: boolean;
  onConfirm: (input: TableActionRequest) => void;
}

function formatMoney(amount: number): string {
  return `${Math.round(amount).toLocaleString('vi-VN')} đ`;
}

export function TableActionDialog({
  open,
  onOpenChange,
  order,
  tables,
  isSubmitting,
  onConfirm,
}: TableActionDialogProps) {
  const { resolveMessage } = useAppMessages();
  const [action, setAction] = React.useState<TableActionTypeValue>(TableActionType.MOVE);
  const [targetTableId, setTargetTableId] = React.useState<number | null>(null);
  const [reason, setReason] = React.useState('Khách yêu cầu đổi chỗ ngồi');
  const [splitQtyByItemId, setSplitQtyByItemId] = React.useState<Record<number, number>>({});

  React.useEffect(() => {
    if (open) {
      setAction(TableActionType.MOVE);
      setTargetTableId(null);
      setSplitQtyByItemId({});
      setReason(
        order?.orderType === 'TAKEAWAY'
          ? 'Khách đổi ý ngồi dùng tại bàn'
          : order?.status === 'PAID' && order?.tableHoldStatus === 'HOLDING'
            ? 'Khách đã thanh toán chuyển sang bàn khác'
            : 'Khách yêu cầu đổi chỗ ngồi',
      );
    }
  }, [open, order?.orderType, order?.status, order?.tableHoldStatus]);

  if (!order) return null;

  const isTakeaway = order.orderType === 'TAKEAWAY';
  const isDetached = order.tableSeatState === 'DETACHED';
  const isHeldPaidOrder = order.status === 'PAID' && order.tableHoldStatus === 'HOLDING';
  const requiresTargetTable = action !== TableActionType.TO_TAKEAWAY;

  const activeItems = order.items.filter(
    (item) => item.kitchenStatus === 'NEW' || item.kitchenStatus === 'PRINTED',
  );
  const totalActiveUnits = countActiveOrderUnits(activeItems);
  const canSplitByItems = canSplitOrderItems(activeItems);
  const hasActiveDiscount = Boolean(
    order.discountId || order.discountSnapshot || Number(order.discountAmount ?? 0) > 0,
  );

  const availableActions = isHeldPaidOrder
    ? ([
        { type: TableActionType.MOVE, label: 'Chuyển bàn trống' },
        { type: TableActionType.SWAP, label: 'Hoán đổi với bàn đang phục vụ' },
      ] as const)
    : isTakeaway
      ? ([
          { type: TableActionType.MOVE, label: 'Gán vào bàn trống' },
          { type: TableActionType.MERGE, label: 'Gộp vào bàn đang ăn' },
        ] as const)
      : isDetached
        ? ([
            { type: TableActionType.MOVE, label: 'Gán vào bàn trống' },
            { type: TableActionType.TO_TAKEAWAY, label: 'Chuyển sang Mang về' },
          ] as const)
        : ([
            { type: TableActionType.MOVE, label: 'Chuyển bàn trống' },
            { type: TableActionType.MERGE, label: 'Gộp vào bàn khác' },
            { type: TableActionType.SWAP, label: 'Hoán đổi 2 bàn' },
            { type: TableActionType.SPLIT_TO_TABLE, label: 'Tách sang bàn khác' },
            { type: TableActionType.TO_TAKEAWAY, label: 'Chuyển sang Mang về' },
          ] as const);

  const candidateTables = tables.filter((t) => {
    if (t.id === order.tableId) return false;
    const isTargetHeld = Boolean(t.heldPaidOrder);
    const hasTargetQueued = Boolean(t.queuedOrder);
    if (action === TableActionType.MOVE || action === TableActionType.SPLIT_TO_TABLE) {
      return t.status === 'AVAILABLE' && t.activeOrderId === null && !isTargetHeld && !hasTargetQueued;
    }
    if (action === TableActionType.MERGE) {
      return (
        (t.status === 'OCCUPIED' || t.status === 'PENDING') &&
        t.activeOrderId !== null &&
        !isTargetHeld &&
        !t.activeOrder?.hasDiscountedSplit
      );
    }
    if (action === TableActionType.SWAP) {
      return t.status === 'OCCUPIED' && t.activeOrderId !== null && !isTargetHeld && !hasTargetQueued;
    }
    return false;
  });

  const selectedSplitItems = activeItems
    .map((item) => ({
      item,
      quantity: Math.min(item.quantity, Math.max(0, splitQtyByItemId[item.id] ?? 0)),
    }))
    .filter((entry) => entry.quantity > 0);
  const selectedSplitUnits = selectedSplitItems.reduce((sum, entry) => sum + entry.quantity, 0);
  const splitTotalAmount = selectedSplitItems.reduce(
    (sum, entry) => sum + Math.round(entry.item.unitPrice) * entry.quantity,
    0,
  );
  const remainingTotalAmount = Math.max(0, Math.round(order.totalAmount) - splitTotalAmount);
  const isAllUnitsSelected = selectedSplitUnits > 0 && selectedSplitUnits >= totalActiveUnits;
  const isSplitBlocked =
    action === TableActionType.SPLIT_TO_TABLE &&
    (!canSplitByItems ||
      hasActiveDiscount ||
      selectedSplitUnits === 0 ||
      isAllUnitsSelected);

  const handleSelectAction = (nextAction: TableActionTypeValue) => {
    setAction(nextAction);
    setTargetTableId(null);
    if (nextAction === TableActionType.TO_TAKEAWAY) {
      setReason('Khách yêu cầu chuyển cả đơn sang Mang về');
    } else if (nextAction === TableActionType.SPLIT_TO_TABLE) {
      setReason('Tách món sang bàn mới');
    } else if (isHeldPaidOrder) {
      setReason('Khách đã thanh toán chuyển sang bàn khác');
    } else if (isTakeaway) {
      setReason(
        nextAction === TableActionType.MERGE
          ? 'Khách mang về gộp chung với bàn đang ăn'
          : 'Khách đổi ý ngồi dùng tại bàn',
      );
    } else {
      setReason('Khách yêu cầu đổi chỗ ngồi');
    }
  };

  const adjustSplitQty = (orderItemId: number, maxQty: number, delta: number) => {
    setSplitQtyByItemId((prev) => {
      const current = prev[orderItemId] ?? 0;
      const next = Math.min(maxQty, Math.max(0, current + delta));
      if (next === current) return prev;
      return { ...prev, [orderItemId]: next };
    });
  };

  const handleConfirm = () => {
    if (isSubmitting) return;
    if (!reason.trim()) return;
    if (requiresTargetTable && !targetTableId) return;
    if (action === TableActionType.SPLIT_TO_TABLE) {
      if (isSplitBlocked) return;
      onConfirm({
        action,
        targetTableId,
        reason: reason.trim(),
        items: selectedSplitItems.map(({ item, quantity }) => ({
          orderItemId: item.id,
          quantity,
        })),
      });
      return;
    }
    onConfirm({
      action,
      targetTableId: requiresTargetTable ? targetTableId : null,
      reason: reason.trim(),
    });
  };

  const dialogCopy = resolveMessage('pos.dialog.tableAction', {
    tableLabel: order.tableLabel,
  });

  const confirmLabel =
    action === TableActionType.MOVE
      ? isTakeaway
        ? 'Xác nhận Gán bàn'
        : 'Xác nhận Chuyển bàn'
      : action === TableActionType.MERGE
        ? 'Xác nhận Gộp bàn'
        : action === TableActionType.SPLIT_TO_TABLE
          ? 'Xác nhận Tách bàn'
          : action === TableActionType.TO_TAKEAWAY
            ? 'Xác nhận Chuyển sang Mang về'
            : 'Xác nhận Hoán đổi bàn';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-testid="table-action-dialog" className="flex max-h-[90dvh] flex-col overflow-hidden [@media(max-height:500px)]:overflow-y-auto">
        <DialogHeader className="shrink-0">
          <DialogTitle>
            {isHeldPaidOrder ? `Đổi bàn giữ (${order.tableLabel})` : dialogCopy.title}
          </DialogTitle>
          <DialogDescription>
            {isHeldPaidOrder
              ? 'Bàn đã thanh toán đang giữ chỗ chỉ hỗ trợ Chuyển sang bàn trống hoặc Hoán đổi với bàn đang phục vụ.'
              : dialogCopy.description}
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain py-2 pr-1 [@media(max-height:500px)]:flex-none [@media(max-height:500px)]:overflow-visible">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {availableActions.map((item) => {
              const disabledSplit =
                item.type === TableActionType.SPLIT_TO_TABLE && !canSplitByItems;
              return (
                <button
                  key={item.type}
                  type="button"
                  data-testid={`table-action-type-${item.type}`}
                  disabled={disabledSplit}
                  title={
                    disabledSplit
                      ? 'Cần từ 2 phần món trở lên để tách sang bàn khác'
                      : undefined
                  }
                  onClick={() => handleSelectAction(item.type)}
                  className={cn(
                    'flex items-center justify-center text-center rounded-lg border px-3 py-2 text-xs font-semibold transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 touch-ui:min-h-12 touch-ui:text-sm',
                    action === item.type
                      ? 'border-primary bg-primary text-primary-foreground shadow-xs'
                      : 'border-border bg-card hover:bg-muted',
                  )}
                >
                  {item.label}
                </button>
              );
            })}
          </div>

          {action === TableActionType.SPLIT_TO_TABLE ? (
            <div className="space-y-3" data-testid="split-table-section">
              {hasActiveDiscount ? (
                <div
                  data-testid="split-table-discount-warning"
                  className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs font-medium text-amber-800 dark:text-amber-300"
                >
                  Đơn đang áp dụng giảm giá. Vui lòng gỡ giảm giá trước khi tách món sang bàn độc lập khác.
                </div>
              ) : null}

              {!canSplitByItems ? (
                <div
                  data-testid="split-table-single-item-warning"
                  className="rounded-lg border border-dashed p-2.5 text-xs text-muted-foreground"
                >
                  Đơn cần có từ 2 phần món trở lên mới có thể tách sang bàn khác. Hãy dùng Chuyển bàn trống (MOVE).
                </div>
              ) : (
                <>
                  <div className="space-y-1.5">
                    <span className="text-xs font-semibold">
                      Chọn món tách sang bàn mới ({selectedSplitUnits}/{totalActiveUnits} phần)
                    </span>
                    <div className="max-h-40 space-y-1.5 overflow-y-auto rounded-lg border p-2">
                      {activeItems.map((item) => {
                        const selectedQty = splitQtyByItemId[item.id] ?? 0;
                        return (
                          <div
                            key={item.id}
                            data-testid={`split-table-item-${item.id}`}
                            className="flex items-center justify-between gap-2 rounded-md border bg-card px-2.5 py-2"
                          >
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-xs font-bold">{item.name}</p>
                              <p className="text-[11px] text-muted-foreground tabular-nums">
                                {formatMoney(item.unitPrice)} · Hiện có {item.quantity}
                                {item.kitchenStatus === 'PRINTED' ? ' · Đã báo bếp' : ' · Chưa báo bếp'}
                              </p>
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5">
                              <Button
                                type="button"
                                variant="outline"
                                size="icon"
                                className="h-8 w-8 touch-ui:h-10 touch-ui:w-10"
                                data-testid={`split-table-dec-${item.id}`}
                                aria-label={`Giảm số lượng tách ${item.name}`}
                                disabled={selectedQty <= 0 || hasActiveDiscount}
                                onClick={() => adjustSplitQty(item.id, item.quantity, -1)}
                              >
                                <Minus className="h-3.5 w-3.5" />
                              </Button>
                              <span
                                data-testid={`split-table-qty-${item.id}`}
                                className="w-6 text-center text-xs font-extrabold tabular-nums"
                              >
                                {selectedQty}
                              </span>
                              <Button
                                type="button"
                                variant="outline"
                                size="icon"
                                className="h-8 w-8 touch-ui:h-10 touch-ui:w-10"
                                data-testid={`split-table-inc-${item.id}`}
                                aria-label={`Tăng số lượng tách ${item.name}`}
                                disabled={selectedQty >= item.quantity || hasActiveDiscount}
                                onClick={() => adjustSplitQty(item.id, item.quantity, 1)}
                              >
                                <Plus className="h-3.5 w-3.5" />
                              </Button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {isAllUnitsSelected ? (
                    <p
                      data-testid="split-table-all-selected-warning"
                      className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-2 text-xs font-medium text-rose-800 dark:text-rose-200"
                    >
                      Không thể tách toàn bộ món sang bàn khác. Vui lòng dùng chức năng Chuyển bàn trống (MOVE).
                    </p>
                  ) : null}

                  <div className="grid grid-cols-2 gap-2 rounded-lg border bg-muted/40 p-2.5 text-xs">
                    <div>
                      <span className="text-muted-foreground">Còn lại ở {order.tableLabel}:</span>
                      <p data-testid="split-table-remaining-total" className="font-bold tabular-nums">
                        {formatMoney(remainingTotalAmount)}
                      </p>
                    </div>
                    <div className="text-right">
                      <span className="text-muted-foreground">Tổng đơn tách mới:</span>
                      <p data-testid="split-table-new-total" className="font-extrabold text-price tabular-nums">
                        {formatMoney(splitTotalAmount)}
                      </p>
                    </div>
                  </div>
                </>
              )}
            </div>
          ) : null}

          {requiresTargetTable ? (
            <div className="space-y-1.5">
              <span className="text-xs font-semibold">
                Chọn bàn đích ({candidateTables.length} bàn khả dụng)
              </span>
              {candidateTables.length === 0 ? (
                <p data-testid="table-action-no-target" className="rounded border border-dashed p-3 text-xs text-muted-foreground">
                  Không có bàn đích phù hợp. Hãy chọn thao tác khác hoặc thử lại khi trạng thái bàn thay đổi.
                </p>
              ) : (
                <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 pr-0.5 touch-ui:sm:grid-cols-5">
                  {candidateTables.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      data-testid={`target-table-${t.id}`}
                      onClick={() => setTargetTableId(t.id)}
                      className={cn(
                        'flex flex-col items-center justify-center text-center rounded-lg border p-2 text-xs font-bold transition active:scale-95 touch-ui:min-h-12 touch-ui:text-base',
                        targetTableId === t.id
                          ? 'border-primary bg-primary text-primary-foreground shadow-xs'
                          : 'border-border bg-card hover:bg-muted',
                      )}
                    >
                      <span>{t.name}</span>
                      {action === TableActionType.MERGE && t.status === 'PENDING' ? (
                        <span className="mt-0.5 text-[10px] font-medium leading-tight opacity-85">
                          (QR chờ duyệt · tự xác nhận khi gộp)
                        </span>
                      ) : null}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div
              data-testid="to-takeaway-info-box"
              className="rounded-lg border border-sky-500/40 bg-sky-500/10 p-3 text-xs font-medium text-sky-900 dark:text-sky-200"
            >
              Bàn hiện tại ({order.tableLabel}) sẽ được giải phóng về trạng thái <strong>Trống</strong>. Đơn hàng được cấp số Mang về tiếp theo trong ngày và giữ nguyên toàn bộ món ăn cùng trạng thái bếp.
            </div>
          )}

          <div className="space-y-1.5">
            <label htmlFor="table-action-reason" className="text-xs font-semibold">
              Lý do thực hiện
            </label>
            <textarea
              id="table-action-reason"
              data-testid="table-action-reason-input"
              className="w-full resize-y rounded-md border border-input bg-background px-3 py-2 text-base shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:text-sm touch-ui:text-base"
              rows={3}
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>

          {action === TableActionType.MERGE &&
          (Boolean(order.discountSnapshot) || (order.discountAmount ?? 0) > 0) ? (
            <div
              data-testid="merge-discount-drop-warning"
              className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs font-medium text-amber-800 dark:text-amber-300"
            >
              Cảnh báo: Đơn nguồn đang có ưu đãi giảm giá. Khi gộp bàn, giảm giá của đơn nguồn sẽ tự động bị huỷ và bàn đích sẽ tính lại tổng tiền.
            </div>
          ) : null}
        </div>

        <DialogFooter className="shrink-0 flex-wrap gap-2 border-t bg-background pt-2 [&>button]:h-auto [&>button]:min-h-9 [&>button]:whitespace-normal [&>button]:py-1.5">
          <Button
            type="button"
            variant="outline"
            className="font-semibold active:scale-[0.98] transition-transform select-none"
            onClick={() => onOpenChange(false)}
          >
            Huỷ bỏ
          </Button>
          <Button
            type="button"
            data-testid="confirm-table-action-btn"
            disabled={
              (requiresTargetTable && !targetTableId) ||
              !reason.trim() ||
              isSubmitting ||
              isSplitBlocked
            }
            onClick={handleConfirm}
            className="bg-primary text-primary-foreground hover:bg-primary/90 font-bold active:scale-[0.98] transition-transform select-none shadow-xs"
          >
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
