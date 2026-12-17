import {
  formatTakeawayLabel,
  type PosOrderSummary,
  type PosTableGridResponse,
} from '@fnb/shared';
import * as React from 'react';

import { useAppMessages } from '@/hooks/use-app-messages';
import { evaluateOrderPendingAlert } from '@/lib/qr-pending-reminder';
import { getActiveQrReminderConfig } from '@/lib/qr-voice-announcer';
import { useAuthStore } from '@/stores/auth.store';
import {
  usePosDraftsQuery,
  usePosOrderDetailQuery,
  usePosProductsQuery,
  usePosTableGridQuery,
} from '../api/pos.api';
import { usePosBillingActions } from './use-pos-billing-actions';
import { usePosCashierSocket } from './use-pos-cashier-socket';
import { usePosDrafts } from './use-pos-drafts';
import { usePosOrderItems } from './use-pos-order-items';
import type {
  PosEditingItemTarget,
  PosWorkspaceViewEvent,
  UsePosWorkspaceOptions,
} from './use-pos-workspace-types';

export type { PosEditingItemTarget, PosWorkspaceViewEvent, UsePosWorkspaceOptions };

/**
 * Toàn bộ state, truy vấn, mutation và handler nghiệp vụ của quầy POS.
 * Không chứa giao diện: `PosUnifiedPage` (chuột) và `PosTouchPage` (cảm ứng) cùng dùng hook này
 * nên mọi luồng tách bếp / tạm tính / thanh toán / đổi bàn chạy đúng một đường code.
 */
export function usePosWorkspace({ onViewChange }: UsePosWorkspaceOptions = {}) {
  const onViewChangeRef = React.useRef(onViewChange);
  onViewChangeRef.current = onViewChange;
  const emitViewChange = (event: PosWorkspaceViewEvent) => {
    onViewChangeRef.current?.(event);
  };

  // Đơn do chính máy này đang đóng (thanh toán, thanh toán tách trọn đơn, huỷ, gộp sang bàn khác):
  // giao diện dùng để phân biệt với đơn bị đóng ở máy khác. Đánh dấu TRƯỚC khi gọi API và GỠ ngay nếu lỗi.
  const locallyClosedOrderIdsRef = React.useRef<Set<number>>(new Set());
  const markClosingLocally = (orderId: number) => {
    locallyClosedOrderIdsRef.current.add(orderId);
  };
  const unmarkClosingLocally = (orderId: number) => {
    locallyClosedOrderIdsRef.current.delete(orderId);
  };
  const isOrderClosedLocally = (orderId: number) => locallyClosedOrderIdsRef.current.has(orderId);

  const { notify, resolveErrorMessage } = useAppMessages();
  const notifyErr = (key: string, err: unknown) => {
    const resolved = resolveErrorMessage(key, err);
    notify(key, {
      variant: 'destructive',
      vars: { reason: resolved.description ?? 'Vui lòng thử lại' },
    });
  };

  const tableGridQuery = usePosTableGridQuery();
  const gridData = tableGridQuery.data;
  const productsQuery = usePosProductsQuery();
  const products = productsQuery.data ?? [];
  const productsById = React.useMemo(
    () => new Map(products.map((product) => [product.id, product])),
    [products],
  );
  const draftsQuery = usePosDraftsQuery();
  const parkedDrafts = draftsQuery.data ?? [];

  const [selectedOrderId, setSelectedOrderId] = React.useState<number | null>(null);
  const [addonIsTakeaway, setAddonIsTakeaway] = React.useState(false);
  const [dualOrderTable, setDualOrderTable] = React.useState<
    PosTableGridResponse['tables'][number] | null
  >(null);
  const queuedConfirmTriggerRef = React.useRef<() => void>(() => undefined);

  const { addonBadgesByOrderId, clearAddonBadge } = usePosCashierSocket({
    onQrAutoCancelled: (payload) => {
      if (payload.kind === 'NEW' && payload.orderId === selectedOrderId) {
        setSelectedOrderId(null);
      }
    },
  });

  const currentUser = useAuthStore((s) => s.user);
  const canCreateOrder = Boolean(currentUser?.isSuperAdmin || currentUser?.permissions?.pos?.create);
  const canUpdateOrder = Boolean(currentUser?.isSuperAdmin || currentUser?.permissions?.pos?.update);
  const canDeleteOrder = Boolean(currentUser?.isSuperAdmin || currentUser?.permissions?.pos?.delete);
  const canSplitKitchen = Boolean(
    currentUser?.isSuperAdmin || currentUser?.permissions?.pos?.splitKitchen,
  );
  const canTableAction = Boolean(
    currentUser?.isSuperAdmin || currentUser?.permissions?.pos?.tableAction,
  );
  const canCheckout = Boolean(currentUser?.isSuperAdmin || currentUser?.permissions?.pos?.checkout);
  const canDeleteDrafts = Boolean(
    currentUser?.isSuperAdmin || currentUser?.permissions?.pos?.deleteDrafts,
  );
  const canConfigureDevicePrinter = Boolean(
    currentUser?.isSuperAdmin || currentUser?.permissions?.pos?.configureDevicePrinter,
  );

  const { data: currentOrder } = usePosOrderDetailQuery(selectedOrderId);

  const clearEditingTargetRef = React.useRef<() => void>(() => undefined);

  const drafts = usePosDrafts({
    products,
    productsLoaded: productsQuery.isSuccess,
    canCreateOrder,
    canUpdateOrder,
    canDeleteDrafts,
    emitViewChange,
    onDraftResetOrderSelection: () => setSelectedOrderId(null),
    onDraftSubmittedOrder: (orderId) => setSelectedOrderId(orderId),
    onClearEditingTarget: () => clearEditingTargetRef.current(),
    notifyErr,
  });
  React.useEffect(() => {
    if (drafts.draftTarget?.orderType !== 'DINE_IN') return;
    const targetTableId = drafts.draftTarget.tableId;
    const table = gridData?.tables.find((candidate) => candidate.id === targetTableId);
    if (table && table.status === 'AVAILABLE' && table.activeOrderId === null) return;
    if (!gridData) return;
    const saved = parkedDrafts.find((candidate) => candidate.id === drafts.activeSavedDraft?.id);
    if (drafts.activeSavedDraft && (!saved || saved.orderType !== null)) return;
    drafts.syncReleasedTable(saved);
  }, [gridData, parkedDrafts, drafts.draftTarget, drafts.activeSavedDraft]);

  const orderItems = usePosOrderItems({
    selectedOrderId,
    currentOrder,
    productsById,
    draftItems: drafts.draftItems,
    addonIsTakeaway,
    onSetAddonIsTakeaway: setAddonIsTakeaway,
    canCreateOrder,
    canUpdateOrder,
    isDraftOperationBusy: () => drafts.draftOperationRef.current,
    onAddDraftMenuItem: drafts.addDraftMenuItem,
    onReplaceDraftItem: drafts.replaceDraftItem,
    onRequireApproveReleaseConfirm: () => queuedConfirmTriggerRef.current(),
    notifyErr,
  });

  clearEditingTargetRef.current = () => orderItems.setEditingItemTarget(null);

  const { setEditingItemTarget } = orderItems;
  React.useEffect(() => {
    setAddonIsTakeaway(false);
    setEditingItemTarget(null);
  }, [selectedOrderId, setEditingItemTarget]);

  const billing = usePosBillingActions({
    selectedOrderId,
    currentOrder,
    gridData,
    cashierName: currentUser?.fullName ?? currentUser?.username,
    setSelectedOrderId,
    clearAddonBadge,
    onResetAddonIsTakeaway: () => setAddonIsTakeaway(false),
    markClosingLocally,
    unmarkClosingLocally,
    notifyErr,
  });

  queuedConfirmTriggerRef.current = () => {
    billing.dialogs.setQueuedConfirmAction('approve');
  };

  const selectedTableRow = React.useMemo(
    () =>
      selectedOrderId !== null
        ? gridData?.tables.find(
            (table) =>
              table.activeOrderId === selectedOrderId ||
              table.queuedOrder?.orderId === selectedOrderId,
          ) ?? null
        : null,
    [gridData?.tables, selectedOrderId],
  );
  const selectedTakeawayRow = React.useMemo(
    () =>
      selectedOrderId !== null
        ? gridData?.takeaways.find((order) => order.orderId === selectedOrderId) ?? null
        : null,
    [gridData?.takeaways, selectedOrderId],
  );
  const selectedCounterSettlingRow = React.useMemo(
    () =>
      selectedOrderId !== null
        ? gridData?.counterSettlingOrders?.find((order) => order.orderId === selectedOrderId) ??
          null
        : null,
    [gridData?.counterSettlingOrders, selectedOrderId],
  );
  const selectedActivePendingOrder =
    (selectedTableRow?.queuedOrder?.orderId === selectedOrderId
      ? selectedTableRow.queuedOrder
      : selectedTableRow?.activeOrder) ??
    selectedTakeawayRow ??
    selectedCounterSettlingRow ??
    null;

  const [alertClockMs, setAlertClockMs] = React.useState<number>(() => Date.now());
  React.useEffect(() => {
    setAlertClockMs(Date.now());
    if (!selectedActivePendingOrder?.pendingQrSince && currentOrder?.status !== 'PENDING') {
      return;
    }
    const timer = window.setInterval(() => {
      setAlertClockMs(Date.now());
    }, 10_000);
    return () => window.clearInterval(timer);
  }, [selectedActivePendingOrder?.pendingQrSince, currentOrder?.status]);

  const selectedPendingAlert = React.useMemo(() => {
    if (!selectedActivePendingOrder) return null;
    const statusHint =
      selectedTableRow?.queuedOrder?.orderId === selectedOrderId
        ? 'PENDING'
        : selectedTableRow
          ? selectedTableRow.status
          : selectedTakeawayRow?.status === 'PENDING' || selectedCounterSettlingRow?.status === 'PENDING'
            ? 'PENDING'
            : 'OCCUPIED';
    return evaluateOrderPendingAlert(
      selectedActivePendingOrder,
      statusHint,
      alertClockMs,
      getActiveQrReminderConfig(),
    );
  }, [
    selectedActivePendingOrder,
    selectedTableRow,
    selectedOrderId,
    selectedTakeawayRow?.status,
    selectedCounterSettlingRow?.status,
    alertClockMs,
  ]);

  const handleSelectSummaryOrder = (order: PosOrderSummary) => {
    if (drafts.draftOperationRef.current) return;
    if (drafts.draftTarget && drafts.draftIsDirty && drafts.draftItems.length > 0) {
      notify('pos.draft.saveBeforeSwitch', { variant: 'warning' });
      return;
    }
    drafts.detachDraftOnOpenOrder();
    setSelectedOrderId(order.orderId);
    clearAddonBadge(order.orderId);
    emitViewChange('order-opened');
  };

  const handleSelectTable = (table: PosTableGridResponse['tables'][number]) => {
    if (drafts.draftOperationRef.current) return;
    if (drafts.draftTarget && drafts.draftIsDirty && drafts.draftItems.length > 0 && table.status !== 'AVAILABLE') {
      notify('pos.draft.saveBeforeSwitch', { variant: 'warning' });
      return;
    }
    if (table.activeOrder && table.queuedOrder) {
      setDualOrderTable(table);
      return;
    }
    if (table.heldPaidOrder && !table.activeOrder && !table.queuedOrder) {
      drafts.detachDraftOnOpenOrder();
      setSelectedOrderId(table.heldPaidOrder.orderId);
      emitViewChange('order-opened');
      return;
    }
    if (table.status === 'AVAILABLE' || (!table.activeOrderId && !table.queuedOrder)) {
      if (!canCreateOrder) {
        setSelectedOrderId(null);
        drafts.setDraftTarget(null);
        drafts.setDraftItems([]);
        return;
      }
      if (drafts.draftTarget && table.status === 'AVAILABLE') {
        drafts.setDraftTarget({ orderType: 'DINE_IN', tableId: table.id, tableName: table.name });
        drafts.setDraftIsDirty(true);
        emitViewChange('draft-started');
        return;
      }
      setSelectedOrderId(null);
      drafts.resetDineInDraftForTable(table);
      emitViewChange('draft-started');
      return;
    }

    const targetOrderId = table.activeOrderId ?? table.queuedOrder?.orderId ?? null;
    if (!targetOrderId) return;
    drafts.setDraftTarget(null);
    drafts.setDraftItems([]);
    setSelectedOrderId(targetOrderId);
    clearAddonBadge(targetOrderId);
    emitViewChange('order-opened');
  };

  const handleSelectTakeawayOrder = (order: PosOrderSummary) => {
    handleSelectSummaryOrder(order);
  };

  const handleSelectOrderById = (orderId: number): boolean => {
    if (!gridData || !Number.isInteger(orderId) || orderId <= 0) return false;
    const matchedTable = gridData.tables.find(
      (table) =>
        table.activeOrderId === orderId ||
        table.queuedOrder?.orderId === orderId ||
        table.heldPaidOrder?.orderId === orderId,
    );
    if (matchedTable) {
      if (matchedTable.heldPaidOrder?.orderId === orderId && !matchedTable.activeOrder && !matchedTable.queuedOrder) {
        drafts.detachDraftOnOpenOrder();
        setSelectedOrderId(orderId);
        emitViewChange('order-opened');
        return true;
      }
      const picked =
        matchedTable.queuedOrder?.orderId === orderId
          ? matchedTable.queuedOrder
          : matchedTable.activeOrder;
      if (picked) {
        handleSelectSummaryOrder(picked);
        return true;
      }
    }
    const matchedCounter = gridData.counterSettlingOrders?.find(
      (order) => order.orderId === orderId,
    );
    if (matchedCounter) {
      handleSelectSummaryOrder(matchedCounter);
      return true;
    }
    const matchedTakeaway = gridData.takeaways.find((order) => order.orderId === orderId);
    if (matchedTakeaway) {
      handleSelectTakeawayOrder(matchedTakeaway);
      return true;
    }
    return false;
  };

  const handleStartNewTakeaway = () => {
    if (drafts.draftOperationRef.current || !canCreateOrder) return;
    setSelectedOrderId(null);
    drafts.assignTargetDraft({ orderType: 'TAKEAWAY' });
    emitViewChange('draft-started');
  };

  const handleStartUntargetedDraft = () => {
    if (drafts.draftOperationRef.current || !canCreateOrder) return;
    setSelectedOrderId(null);
    drafts.assignTargetDraft({ orderType: null });
    emitViewChange('draft-started');
  };

  const activeBadgeCount = currentOrder
    ? currentOrder.items.filter((i) => i.kitchenStatus !== 'CANCELLED').length
    : drafts.draftItems.length;
  const activeTotal = currentOrder
    ? currentOrder.totalAmount
    : drafts.draftItems.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0);
  const activeLabel = currentOrder
    ? (currentOrder.tableLabel ??
      (currentOrder.orderType === 'TAKEAWAY'
        ? formatTakeawayLabel(currentOrder.takeawayNumber, currentOrder.takeawayLabelFormat)
        : `Bàn #${currentOrder.tableId}`))
    : drafts.draftTarget?.orderType === 'TAKEAWAY'
      ? 'Đơn Mang về mới'
      : drafts.draftTarget?.orderType === 'DINE_IN'
        ? drafts.draftTarget.tableName ?? 'Chưa gán bàn'
        : drafts.draftTarget?.orderType === null
          ? 'Giỏ chưa gán bàn'
          : 'Đang chọn bàn';

  const clearSelection = () => {
    if (drafts.draftOperationRef.current) return;
    setSelectedOrderId(null);
    drafts.clearDraft();
  };

  const confirmQueuedActionWithRelease = async () => {
    const action = billing.dialogs.queuedConfirmAction;
    if (!action) return;
    const isHeldOnlyRelease = Boolean(
      currentOrder?.tableHeldPaidOrder && !currentOrder.tableCurrentActiveOrder,
    );
    if (action === 'approve') {
      await orderItems.approveQrOrder(
        isHeldOnlyRelease ? { releaseHeldTable: true } : { releaseCurrentTableOrder: true },
      );
      billing.dialogs.setQueuedConfirmAction(null);
    } else {
      await billing.actions.splitKitchen(
        isHeldOnlyRelease ? { releaseHeldTable: true } : { releaseCurrentTableOrder: true },
      );
    }
  };

  return {
    tableGridQuery,
    gridData,
    counterSettlingOrders: gridData?.counterSettlingOrders ?? [],
    productsQuery,
    products,
    productsById,
    draftsQuery,
    parkedDrafts,
    activeDraftId: drafts.activeSavedDraft?.id ?? null,
    currentOrder: currentOrder ?? null,
    currentUser,
    selectedOrderId,
    dualOrderTable,
    setDualOrderTable,
    draftTarget: drafts.draftTarget,
    draftItems: drafts.draftItems,
    draftIsDirty: drafts.draftIsDirty,
    addonIsTakeaway,
    setAddonIsTakeaway: orderItems.changeAddonIsTakeaway,
    addonBadgesByOrderId,
    selectedPendingAlert,
    permissions: {
      canCreateOrder,
      canUpdateOrder,
      canDeleteOrder,
      canDeleteDrafts,
      canDiscardDraft: !drafts.activeSavedDraft || canDeleteDrafts,
      canSaveDraft: drafts.activeSavedDraft ? canUpdateOrder : canCreateOrder,
      canSplitKitchen,
      canTableAction,
      canCheckout,
      canConfigureDevicePrinter,
    },
    summary: {
      activeBadgeCount,
      activeTotal,
      activeLabel,
    },
    pending: {
      isDraftPending: drafts.draftOperationPending,
      isApprovingQr: orderItems.isApprovingQr,
      isSubmittingDraft: drafts.isSubmittingDraft,
      isSavingDraft: drafts.isSavingDraft,
      isPatchingItems: orderItems.isPatchingItems,
      ...billing.pending,
    },
    dialogs: {
      ...billing.dialogs,
      editingItemTarget: orderItems.editingItemTarget,
      setEditingItemTarget: orderItems.setEditingItemTarget,
    },
    isOrderClosedLocally,
    actions: {
      clearSelection,
      selectTable: handleSelectTable,
      selectTakeawayOrder: handleSelectTakeawayOrder,
      selectSummaryOrder: handleSelectSummaryOrder,
      selectOrderById: handleSelectOrderById,
      startNewTakeaway: handleStartNewTakeaway,
      startUntargetedDraft: handleStartUntargetedDraft,
      chooseDraftTarget: () => emitViewChange('draft-target-picker'),
      addItemFromMenu: orderItems.addItemFromMenu,
      updateDraftQty: drafts.handleUpdateDraftQty,
      removeDraftItem: drafts.handleRemoveDraftItem,
      openEditDraftItem: orderItems.openEditDraftItem,
      saveDraft: drafts.handleSaveDraft,
      parkDraftOnLeave: drafts.handleParkDraftOnLeave,
      clearDraftItems: drafts.handleClearDraftItems,
      resumeDraft: drafts.handleResumeDraft,
      deleteDraft: drafts.handleDeleteDraft,
      discardDraft: drafts.handleDiscardDraft,
      submitDraftOrder: drafts.handleSubmitDraftOrder,
      approveQrOrder: () => orderItems.approveQrOrder(),
      updateOrderItemQuantity: orderItems.updateOrderItemQuantity,
      toggleOrderItemTakeaway: orderItems.toggleOrderItemTakeaway,
      changeAddonIsTakeaway: orderItems.changeAddonIsTakeaway,
      removeOrCancelOrderItem: orderItems.removeOrCancelOrderItem,
      openEditOrderItem: orderItems.openEditOrderItem,
      confirmEditItem: orderItems.confirmEditItem,
      confirmQueuedActionWithRelease,
      ...billing.actions,
      splitKitchen: () => billing.actions.splitKitchen(),
    },
  };
}

export type PosWorkspace = ReturnType<typeof usePosWorkspace>;
