import {
  ErrorCodes,
  formatTakeawayLabel,
  TableActionType,
  type ApplyPosDiscountRequest,
  type CheckoutCashDrawer,
  type CheckoutOrderRequest,
  type OrderDetailResponse,
  type PaymentMethod,
  type PosTableGridResponse,
  type SplitCheckoutOrderRequest,
  type TableActionRequest,
} from '@fnb/shared';
import { useQueryClient } from '@tanstack/react-query';
import * as React from 'react';

import {
  useThermalPrinter,
  useThermalPrinterConfigStore,
  validateLocalBridgeReady,
} from '@/components/print-slips';
import { useAppMessages } from '@/hooks/use-app-messages';
import { ApiClientError } from '@/lib/api-client';
import {
  posQueryKeys,
  useApplyPosDiscountMutation,
  useCancelPosOrderMutation,
  useCheckoutOrderMutation,
  useMergePosQueuedOrderMutation,
  useProvisionalBillMutation,
  useReleasePosTableMutation,
  useRemovePosDiscountMutation,
  useReprintKitchenMutation,
  useRestorePosDetachedOrderMutation,
  useSplitCheckoutOrderMutation,
  useSplitKitchenMutation,
  useSplitProvisionalBillMutation,
  useTableActionMutation,
} from '../api/pos.api';
import type { QueuedOrderPromptAction } from '../components/queued-order-confirm-dialog';
import type {
  SplitOrderDialogMode,
  SplitSelectedItemSummary,
} from '../components/split-order-items-dialog';
import type { NotifyErrFn } from './use-pos-workspace-types';

async function preloadVietQrImage(vietQrPayload: string | null | undefined): Promise<void> {
  if (!vietQrPayload || typeof Image === 'undefined') return;
  const img = new Image();
  img.src = vietQrPayload;
  if (!img.decode) return;
  try {
    await Promise.race([
      img.decode(),
      new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 1500)),
    ]);
  } catch {
    // fallback handled by ProvisionalVietQrSlip
  }
}

function notifyPaymentQrNotice(
  bill: {
    qrOverLimit?: boolean;
    qrRotated?: boolean;
    paymentAccount?: { label: string; bankName: string; accountNo: string } | null;
  },
  notify: ReturnType<typeof useAppMessages>['notify'],
): void {
  if (!bill.paymentAccount) return;
  if (bill.qrOverLimit) {
    notify('pos.paymentQr.overLimitWarning', {
      variant: 'warning',
      vars: {
        accountLabel: bill.paymentAccount.label,
        bankName: bill.paymentAccount.bankName,
        accountNo: bill.paymentAccount.accountNo,
      },
    });
  } else if (bill.qrRotated) {
    notify('pos.paymentQr.rotatedInfo', {
      variant: 'info',
      vars: {
        accountLabel: bill.paymentAccount.label,
        bankName: bill.paymentAccount.bankName,
        accountNo: bill.paymentAccount.accountNo,
      },
    });
  }
}

function resolvePosTableLabel(orderSnapshot: OrderDetailResponse): string {
  return (
    orderSnapshot.tableLabel ??
    (orderSnapshot.orderType === 'TAKEAWAY'
      ? formatTakeawayLabel(orderSnapshot.takeawayNumber, orderSnapshot.takeawayLabelFormat)
      : `Bàn #${orderSnapshot.tableId}`)
  );
}

function splitSelectionKey(orderId: number, items: SplitCheckoutOrderRequest['items']): string {
  return JSON.stringify([orderId, [...items].sort((a, b) => a.orderItemId - b.orderItemId)]);
}

interface UsePosBillingActionsParams {
  selectedOrderId: number | null;
  currentOrder: OrderDetailResponse | undefined;
  gridData: PosTableGridResponse | undefined;
  cashierName: string | undefined;
  setSelectedOrderId: (id: number | null) => void;
  clearAddonBadge: (orderId: number) => void;
  markClosingLocally: (orderId: number) => void;
  unmarkClosingLocally: (orderId: number) => void;
  notifyErr: NotifyErrFn;
}

/** Manages kitchen split/reprint, provisional VietQR printing, discounts, checkout, table transfers, and order voiding. */
export function usePosBillingActions({
  selectedOrderId,
  currentOrder,
  gridData,
  cashierName,
  setSelectedOrderId,
  clearAddonBadge,
  markClosingLocally,
  unmarkClosingLocally,
  notifyErr,
}: UsePosBillingActionsParams) {
  const queryClient = useQueryClient();
  const thermalPrinter = useThermalPrinter();
  const { notify } = useAppMessages();

  const [tableActionOpen, setTableActionOpen] = React.useState(false);
  const [checkoutOpen, setCheckoutOpen] = React.useState(false);
  const [discountDialogOpen, setDiscountDialogOpen] = React.useState(false);
  const [splitDialogMode, setSplitDialogMode] = React.useState<SplitOrderDialogMode | null>(null);
  const [restoreTableOpen, setRestoreTableOpen] = React.useState(false);
  const [queuedConfirmAction, setQueuedConfirmAction] =
    React.useState<QueuedOrderPromptAction | null>(null);
  const [lastSplitQuote, setLastSplitQuote] = React.useState<{ selectionKey: string; id: string } | null>(null);

  React.useEffect(() => {
    setLastSplitQuote(null);
    setRestoreTableOpen(false);
    setQueuedConfirmAction(null);
  }, [selectedOrderId]);

  const splitKitchenMutation = useSplitKitchenMutation();
  const reprintKitchenMutation = useReprintKitchenMutation();
  const provisionalBillMutation = useProvisionalBillMutation();
  const splitProvisionalBillMutation = useSplitProvisionalBillMutation();
  const checkoutMutation = useCheckoutOrderMutation();
  const splitCheckoutMutation = useSplitCheckoutOrderMutation();
  const tableActionMutation = useTableActionMutation();
  const cancelOrderMutation = useCancelPosOrderMutation();
  const applyDiscountMutation = useApplyPosDiscountMutation();
  const removeDiscountMutation = useRemovePosDiscountMutation();
  const releaseTableMutation = useReleasePosTableMutation();
  const restoreDetachedMutation = useRestorePosDetachedOrderMutation();
  const mergeQueuedMutation = useMergePosQueuedOrderMutation();

  const handleSplitKitchen = async (releaseCurrentTableOrder?: boolean) => {
    if (!selectedOrderId || splitKitchenMutation.isPending) return;
    if (
      currentOrder?.tableSeatState === 'QUEUED' &&
      currentOrder.tableCurrentActiveOrder &&
      !releaseCurrentTableOrder
    ) {
      setQueuedConfirmAction('split-kitchen');
      return;
    }
    try {
      const response = await splitKitchenMutation.mutateAsync({
        orderId: selectedOrderId,
        ...(releaseCurrentTableOrder ? { input: { releaseCurrentTableOrder: true } } : {}),
      });
      setQueuedConfirmAction(null);
      clearAddonBadge(selectedOrderId);
      if (response.tickets.length > 0) {
        thermalPrinter.printKitchenSplit({
          orderCode: currentOrder?.orderCode ?? `#${selectedOrderId}`,
          orderType: currentOrder?.orderType,
          tableLabel: currentOrder?.tableLabel,
          takeawayNumber: currentOrder?.takeawayNumber,
          takeawayLabelFormat: currentOrder?.takeawayLabelFormat,
          orderNote: currentOrder?.note,
          tickets: response.tickets,
        });
        notify('pos.kitchen.splitSuccess', {
          variant: 'success',
          vars: { batchNo: response.batchNo, ticketCount: response.tickets.length },
        });
      } else {
        notify('pos.kitchen.splitNoNewItems', {
          variant: 'info',
          vars: { message: response.message ?? 'Không có món mới cần tách' },
          duration: 3500,
        });
      }
    } catch (err) {
      if (
        err instanceof ApiClientError &&
        err.code === ErrorCodes.POS_TABLE_ACTIVE_ORDER_CONFIRM_RELEASE
      ) {
        void queryClient.invalidateQueries({ queryKey: posQueryKeys.orderDetail(selectedOrderId) });
        void queryClient.invalidateQueries({ queryKey: posQueryKeys.tableGrid() });
        setQueuedConfirmAction('split-kitchen');
        return;
      }
      notifyErr('pos.kitchen.splitError', err);
    }
  };

  const handleReprintKitchen = async (batchNo?: number) => {
    if (!selectedOrderId || reprintKitchenMutation.isPending) return;
    try {
      const response = await reprintKitchenMutation.mutateAsync({
        orderId: selectedOrderId,
        input: batchNo ? { batchNo } : undefined,
      });
      if (response.tickets.length > 0) {
        thermalPrinter.printKitchenSplit({
          orderCode: currentOrder?.orderCode ?? `#${selectedOrderId}`,
          orderType: currentOrder?.orderType,
          tableLabel: currentOrder?.tableLabel,
          takeawayNumber: currentOrder?.takeawayNumber,
          takeawayLabelFormat: currentOrder?.takeawayLabelFormat,
          orderNote: currentOrder?.note,
          isReprint: true,
          tickets: response.tickets,
        });
        notify(batchNo ? 'pos.kitchen.reprintBatchSuccess' : 'pos.kitchen.reprintAllSuccess', {
          variant: 'info',
          vars: batchNo
            ? { batchNo, ticketCount: response.tickets.length }
            : { ticketCount: response.tickets.length },
        });
      } else {
        notify('pos.kitchen.reprintEmpty', {
          variant: 'info',
          vars: { message: response.message ?? 'Không có món đã in nào để in lại' },
        });
      }
    } catch (err) {
      notifyErr('pos.kitchen.reprintError', err);
    }
  };

  const handlePrintProvisionalBill = async (releaseTable?: boolean) => {
    if (!selectedOrderId || provisionalBillMutation.isPending) return;
    try {
      const bill = await provisionalBillMutation.mutateAsync({
        orderId: selectedOrderId,
        ...(releaseTable ? { input: { releaseTable: true } } : {}),
      });
      await preloadVietQrImage(bill.vietQrPayload);
      thermalPrinter.printProvisionalVietQr({
        ...bill,
        tableLabel: currentOrder?.tableLabel,
        takeawayLabelFormat: bill.takeawayLabelFormat ?? currentOrder?.takeawayLabelFormat,
        cashierName,
        createdAt: currentOrder?.createdAt,
        openedAt: currentOrder?.openedAt ?? currentOrder?.createdAt,
      });
      notifyPaymentQrNotice(bill, notify);
      if (releaseTable) {
        notify('pos.table.releaseSuccess', {
          variant: 'success',
          vars: {
            tableLabel: currentOrder?.tableLabel ?? 'bàn',
            orderCode: bill.orderCode,
          },
        });
      } else {
        notify('pos.provisional.printSuccess', {
          variant: 'success',
          vars: { orderCode: bill.orderCode },
        });
      }
    } catch (err) {
      notifyErr('pos.provisional.printError', err);
    }
  };

  const handleReleaseTableForCheckout = async () => {
    if (!selectedOrderId || releaseTableMutation.isPending) return;
    try {
      const result = await releaseTableMutation.mutateAsync({ orderId: selectedOrderId });
      notify('pos.table.releaseSuccess', {
        variant: 'success',
        vars: {
          tableLabel: result.tableLabel,
          orderCode: result.orderCode,
        },
      });
    } catch (err) {
      notifyErr('pos.tableAction.error', err);
    }
  };

  const handleRestoreDetachedOrder = async (targetTableId?: number) => {
    if (!selectedOrderId || !currentOrder || restoreDetachedMutation.isPending) return;
    if (targetTableId === undefined) {
      const originalTable = gridData?.tables.find((t) => t.id === currentOrder.tableId);
      if (!originalTable || originalTable.status !== 'AVAILABLE') {
        setRestoreTableOpen(true);
        return;
      }
    }
    try {
      const result = await restoreDetachedMutation.mutateAsync({
        orderId: selectedOrderId,
        ...(targetTableId ? { input: { targetTableId } } : {}),
      });
      setRestoreTableOpen(false);
      notify('pos.table.restoreSuccess', {
        variant: 'success',
        vars: {
          orderCode: result.orderCode,
          tableLabel: result.tableLabel,
        },
      });
    } catch (err) {
      if (err instanceof ApiClientError && err.statusCode === 409) {
        void queryClient.invalidateQueries({ queryKey: posQueryKeys.tableGrid() });
        setRestoreTableOpen(true);
        return;
      }
      notifyErr('pos.tableAction.error', err);
    }
  };

  const handleMergeQueuedOrder = async () => {
    if (!selectedOrderId || mergeQueuedMutation.isPending) return;
    const closingOrderId = selectedOrderId;
    const queuedOrderCode = currentOrder?.orderCode ?? `#${closingOrderId}`;
    markClosingLocally(closingOrderId);
    try {
      const result = await mergeQueuedMutation.mutateAsync(closingOrderId);
      setQueuedConfirmAction(null);
      clearAddonBadge(closingOrderId);
      setSelectedOrderId(result.targetOrderId);
      notify('pos.table.mergeQueuedSuccess', {
        variant: 'success',
        vars: {
          queuedOrderCode,
          targetOrderCode: result.targetOrderCode,
        },
      });
    } catch (err) {
      unmarkClosingLocally(closingOrderId);
      notifyErr('pos.tableAction.error', err);
    }
  };

  const handleApplyDiscount = async (payload: ApplyPosDiscountRequest) => {
    if (!selectedOrderId) return;
    try {
      const updated = await applyDiscountMutation.mutateAsync({
        orderId: selectedOrderId,
        input: payload,
      });
      setDiscountDialogOpen(false);
      notify('pos.discount.applySuccess', {
        variant: 'success',
        vars: { amount: (updated.discountAmount ?? 0).toLocaleString('vi-VN') },
      });
      return updated;
    } catch (err) {
      notifyErr('pos.discount.applyError', err);
    }
  };

  const handleRemoveDiscount = async () => {
    if (!selectedOrderId || removeDiscountMutation.isPending) return;
    try {
      await removeDiscountMutation.mutateAsync(selectedOrderId);
      notify('pos.discount.removeSuccess', { variant: 'info' });
    } catch (err) {
      notifyErr('pos.discount.removeError', err);
    }
  };

  const buildDrawerRequest = (paymentMethod: PaymentMethod): CheckoutCashDrawer | undefined => {
    if (paymentMethod === 'TRANSFER') return undefined;
    const { config: printerConfig, localBridgeToken } = useThermalPrinterConfigStore.getState();
    if (!printerConfig.cashDrawerKick) return undefined;
    if (printerConfig.driver === 'BROWSER') {
      if (!printerConfig.localBridgeEnabled) return undefined;
      if (!validateLocalBridgeReady(printerConfig, localBridgeToken).ok) return undefined;
      return { driver: 'LOCAL_BRIDGE', requestId: crypto.randomUUID() };
    }
    return { driver: printerConfig.driver, requestId: crypto.randomUUID() };
  };

  const openCheckoutDrawer = (orderId: number, granted?: boolean) => {
    if (granted) void thermalPrinter.kickCheckoutCashDrawer(orderId).catch((error) => notifyErr('pos.checkout.cashDrawerError', error));
  };

  const handleConfirmCheckout = async (payload: CheckoutOrderRequest) => {
    if (!selectedOrderId) return;
    markClosingLocally(selectedOrderId);
    try {
      const orderSnapshot = currentOrder;
      const cashDrawer = buildDrawerRequest(payload.paymentMethod);
      const response = await checkoutMutation.mutateAsync({
        orderId: selectedOrderId,
        input: { ...payload, ...(cashDrawer ? { cashDrawer } : {}) },
      });
      openCheckoutDrawer(response.orderId, response.cashDrawerGranted);

      if (payload.printReceipt && orderSnapshot) {
        const discountLabel =
          orderSnapshot.discountSnapshot?.kind === 'CODE'
            ? (orderSnapshot.discountSnapshot.code ?? orderSnapshot.discountSnapshot.name)
            : (orderSnapshot.discountSnapshot?.name ?? null);
        thermalPrinter.printOfficialReceipt({
          orderCode: orderSnapshot.orderCode,
          tableLabel: resolvePosTableLabel(orderSnapshot),
          cashierName,
          paidAt: response.paidAt,
          openedAt: orderSnapshot.openedAt ?? orderSnapshot.createdAt,
          paymentMethod: payload.paymentMethod,
          cashAmount: payload.cashAmount,
          transferAmount: payload.transferAmount,
          subtotalAmount: orderSnapshot.subtotalAmount,
          discountAmount: orderSnapshot.discountAmount,
          discountLabel,
          totalAmount: orderSnapshot.totalAmount,
          items: orderSnapshot.items
            .filter((item) => item.kitchenStatus !== 'CANCELLED')
            .map((item) => ({
              name: item.name,
              quantity: item.quantity,
              unitPrice: item.unitPrice,
              lineTotal: item.lineTotal,
              modifiers: item.modifiers,
              pricedModifiers: item.pricedModifiers,
              note: item.itemNote,
              ...(orderSnapshot.orderType !== 'TAKEAWAY' && item.isTakeaway
                ? { isTakeaway: true }
                : {}),
            })),
        });
      }

      setCheckoutOpen(false);
      clearAddonBadge(selectedOrderId);
      setSelectedOrderId(null);
      notify(payload.printReceipt ? 'pos.checkout.successWithPrint' : 'pos.checkout.successNoPrint', {
        variant: 'success',
      });
    } catch (err) {
      unmarkClosingLocally(selectedOrderId);
      notifyErr('pos.checkout.error', err);
    }
  };

  const handlePrintSplitProvisional = async (
    selectedItems: SplitSelectedItemSummary[],
    splitTotal: number,
    transferAmount?: number,
  ) => {
    if (!currentOrder || splitProvisionalBillMutation.isPending) return;
    try {
      const items = selectedItems.map(({ orderItemId, quantity }) => ({ orderItemId, quantity }));
      const bill = await splitProvisionalBillMutation.mutateAsync({
        orderId: currentOrder.orderId,
        input: { items, transferAmount: transferAmount ?? Math.round(splitTotal * 100) / 100 },
      });
      setLastSplitQuote(bill.splitQuoteId ? {
        selectionKey: splitSelectionKey(currentOrder.orderId, items), id: bill.splitQuoteId,
      } : null);
      await preloadVietQrImage(bill.vietQrPayload);
      thermalPrinter.printProvisionalVietQr({
        ...bill,
        tableLabel: currentOrder.tableLabel,
        cashierName,
        createdAt: currentOrder.createdAt,
        openedAt: currentOrder.openedAt ?? currentOrder.createdAt,
      });
      setSplitDialogMode(null);
      notifyPaymentQrNotice(bill, notify);
      notify('pos.split.provisionalSuccess', {
        variant: 'success',
        vars: {
          itemCount: selectedItems.length,
          amount: splitTotal.toLocaleString('vi-VN'),
        },
      });
    } catch (err) {
      notifyErr('pos.split.provisionalError', err);
    }
  };

  const handleConfirmSplitCheckout = async (
    payload: SplitCheckoutOrderRequest,
    selectedItems: SplitSelectedItemSummary[],
    splitTotal: number,
  ) => {
    if (!selectedOrderId || !currentOrder) return;
    markClosingLocally(selectedOrderId);
    try {
      const orderSnapshot = currentOrder;
      const selectionKey = splitSelectionKey(selectedOrderId, payload.items);
      const splitQuoteId = lastSplitQuote?.selectionKey === selectionKey ? lastSplitQuote.id : undefined;
      const cashDrawer = buildDrawerRequest(payload.paymentMethod);
      const response = await splitCheckoutMutation.mutateAsync({
        orderId: selectedOrderId,
        input: {
          ...payload,
          ...(splitQuoteId ? { splitQuoteId } : {}),
          ...(cashDrawer ? { cashDrawer } : {}),
        },
      });
      setLastSplitQuote((quote) => quote?.selectionKey === selectionKey ? null : quote);
      openCheckoutDrawer(response.paidOrderId, response.cashDrawerGranted);

      if (payload.printReceipt) {
        thermalPrinter.printOfficialReceipt({
          orderCode: response.paidOrderCode,
          tableLabel: resolvePosTableLabel(orderSnapshot),
          cashierName,
          paidAt: response.paidAt,
          openedAt: orderSnapshot.openedAt ?? orderSnapshot.createdAt,
          paymentMethod: payload.paymentMethod,
          cashAmount: payload.cashAmount,
          transferAmount: payload.transferAmount,
          totalAmount: splitTotal,
          items: selectedItems.map((item) => ({
            name: item.name,
            quantity: item.quantity,
            unitPrice: item.unitPrice,
            lineTotal: item.lineTotal,
            modifiers: item.modifiers,
            ...(item.pricedModifiers !== undefined ? { pricedModifiers: item.pricedModifiers } : {}),
            note: item.note,
            ...(orderSnapshot.orderType !== 'TAKEAWAY' && item.isTakeaway
              ? { isTakeaway: true }
              : {}),
          })),
        });
      }

      setSplitDialogMode(null);
      if (response.isFullCheckout) {
        setSelectedOrderId(null);
      } else {
        unmarkClosingLocally(selectedOrderId);
      }
      notify(
        response.isFullCheckout
          ? 'pos.split.checkoutFullSuccess'
          : 'pos.split.checkoutPartialSuccess',
        {
          variant: 'success',
          vars: response.isFullCheckout
            ? undefined
            : {
                paidOrderCode: response.paidOrderCode,
                remainingAmount: response.remainingTotalAmount.toLocaleString('vi-VN'),
              },
        },
      );
    } catch (err) {
      unmarkClosingLocally(selectedOrderId);
      notifyErr('pos.split.checkoutError', err);
    }
  };

  const handleConfirmTableAction = async (input: TableActionRequest) => {
    if (!selectedOrderId) return;
    const closesThisOrder = input.action === TableActionType.MERGE;
    if (closesThisOrder) markClosingLocally(selectedOrderId);
    try {
      const mergedTargetOrderId =
        input.action === TableActionType.MERGE
          ? (gridData?.tables.find((t) => t.id === input.targetTableId)?.activeOrderId ?? null)
          : null;
      const result = await tableActionMutation.mutateAsync({
        orderId: selectedOrderId,
        input,
      });
      if (result.requireKitchenNoticePrint && result.kitchenTransferSlip) {
        thermalPrinter.printTableTransferNotice({
          ...result.kitchenTransferSlip,
          cashierName: cashierName || 'Thu ngân',
        });
      }
      setTableActionOpen(false);
      if (result.action === TableActionType.MERGE && mergedTargetOrderId) {
        setSelectedOrderId(mergedTargetOrderId);
      }
      const actionText =
        result.action === 'MOVE'
          ? 'chuyển'
          : result.action === 'MERGE'
            ? 'gộp'
            : result.action === 'TO_TAKEAWAY'
              ? 'chuyển sang Mang về'
              : 'hoán đổi';
      notify(
        result.requireKitchenNoticePrint
          ? 'pos.tableAction.successPrinted'
          : 'pos.tableAction.successSynced',
        {
          variant: 'success',
          vars: { actionText },
        },
      );
    } catch (err) {
      if (closesThisOrder) unmarkClosingLocally(selectedOrderId);
      notifyErr('pos.tableAction.error', err);
    }
  };

  const handleCancelOrder = async (reason?: string) => {
    if (!selectedOrderId || cancelOrderMutation.isPending) return;
    markClosingLocally(selectedOrderId);
    const isTakeaway = currentOrder?.orderType === 'TAKEAWAY';
    try {
      const defaultReason = isTakeaway
        ? 'Thu ngân huỷ đơn mang về'
        : 'Tất cả món trong đơn đã bị huỷ bởi thu ngân';
      const resolvedReason =
        typeof reason === 'string' && reason.trim().length >= 10
          ? reason.trim()
          : defaultReason;

      const orderSnapshot = currentOrder;
      const response = await cancelOrderMutation.mutateAsync({
        orderId: selectedOrderId,
        input: {
          voidReason: resolvedReason,
        },
      });
      if (
        response.requireCancellationSlip &&
        response.kitchenCancellationSlips.length > 0
      ) {
        thermalPrinter.printKitchenCancelItem({
          orderCode: orderSnapshot?.orderCode,
          slips: response.kitchenCancellationSlips,
        });
      }
      setSelectedOrderId(null);
      notify(isTakeaway ? 'pos.order.voidTakeawaySuccess' : 'pos.order.voidTableSuccess', {
        variant: 'success',
      });
    } catch (err) {
      unmarkClosingLocally(selectedOrderId);
      notifyErr('pos.order.voidError', err);
    }
  };

  return {
    pending: {
      isSplitPending: splitKitchenMutation.isPending,
      isProvisionalPending: provisionalBillMutation.isPending,
      isCancellingOrder: cancelOrderMutation.isPending,
      isReprintPending: reprintKitchenMutation.isPending,
      isDiscountPending: applyDiscountMutation.isPending || removeDiscountMutation.isPending,
      isApplyingDiscount: applyDiscountMutation.isPending,
      isCheckoutPending: checkoutMutation.isPending,
      isTableActionPending: tableActionMutation.isPending,
      isReleaseTablePending: releaseTableMutation.isPending,
      isRestoreTablePending: restoreDetachedMutation.isPending,
      isMergeQueuedPending: mergeQueuedMutation.isPending,
      isSplitDialogPending:
        splitCheckoutMutation.isPending || splitProvisionalBillMutation.isPending,
    },
    dialogs: {
      tableActionOpen,
      setTableActionOpen,
      checkoutOpen,
      setCheckoutOpen,
      discountDialogOpen,
      setDiscountDialogOpen,
      splitDialogMode,
      setSplitDialogMode,
      restoreTableOpen,
      setRestoreTableOpen,
      queuedConfirmAction,
      setQueuedConfirmAction,
    },
    actions: {
      splitKitchen: handleSplitKitchen,
      reprintKitchen: handleReprintKitchen,
      printProvisionalBill: () => handlePrintProvisionalBill(false),
      provisionalAndReleaseTable: () => handlePrintProvisionalBill(true),
      releaseTableForCheckout: handleReleaseTableForCheckout,
      restoreDetachedOrder: handleRestoreDetachedOrder,
      mergeQueuedOrder: handleMergeQueuedOrder,
      applyDiscount: handleApplyDiscount,
      removeDiscount: handleRemoveDiscount,
      confirmCheckout: handleConfirmCheckout,
      printSplitProvisional: handlePrintSplitProvisional,
      confirmSplitCheckout: handleConfirmSplitCheckout,
      confirmTableAction: handleConfirmTableAction,
      cancelOrder: handleCancelOrder,
    },
  };
}
