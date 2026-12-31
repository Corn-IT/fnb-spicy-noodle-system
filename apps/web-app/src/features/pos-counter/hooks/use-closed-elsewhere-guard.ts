import type { OrderDetailResponse } from '@fnb/shared';
import * as React from 'react';

import { useAppMessages } from '@/hooks/use-app-messages';

const CLOSED_ORDER_ACTION: Partial<Record<string, string>> = {
  PAID: 'được thanh toán',
  VOIDED: 'bị huỷ',
  MERGED: 'được gộp sang bàn khác',
};

export interface UseClosedElsewhereGuardOptions {
  enabled: boolean;
  selectedOrderId: number | null;
  openedOrder: OrderDetailResponse | null | undefined;
  isOrderClosedLocally: (orderId: number) => boolean;
  onClosedElsewhere: () => void;
}

/**
 * Detects when the currently opened order is closed from another device/session
 * (paid, voided, merged, handed over, or released), notifies the cashier, and
 * exits the stale order view. Skips local closures and held/waiting-pickup states.
 */
export function useClosedElsewhereGuard({
  enabled,
  selectedOrderId,
  openedOrder,
  isOrderClosedLocally,
  onClosedElsewhere,
}: UseClosedElsewhereGuardOptions): void {
  const { notify } = useAppMessages();
  const onClosedRef = React.useRef(onClosedElsewhere);
  onClosedRef.current = onClosedElsewhere;

  React.useEffect(() => {
    if (!enabled || !openedOrder || selectedOrderId !== openedOrder.orderId) return;
    const isWaitingPickup =
      openedOrder.orderType === 'TAKEAWAY' &&
      openedOrder.status === 'PAID' &&
      openedOrder.takeawayPickupStatus === 'WAITING_PICKUP';
    const isDineInHolding =
      openedOrder.orderType === 'DINE_IN' &&
      openedOrder.status === 'PAID' &&
      openedOrder.tableHoldStatus === 'HOLDING';
    if (isWaitingPickup || isDineInHolding) return;
    const action =
      openedOrder.status === 'PAID' && openedOrder.takeawayPickupStatus === 'HANDED_OVER'
        ? 'được bàn giao cho khách'
        : openedOrder.status === 'PAID' && openedOrder.tableHoldStatus === 'RELEASED'
          ? 'được giải phóng khỏi bàn'
          : CLOSED_ORDER_ACTION[openedOrder.status];
    if (!action || isOrderClosedLocally(openedOrder.orderId)) return;
    notify('pos.order.closedElsewhere', {
      variant: 'warning',
      vars: { tableLabel: openedOrder.tableLabel ?? openedOrder.orderCode, action },
      duration: 5000,
    });
    onClosedRef.current();
  }, [
    enabled,
    openedOrder?.orderId,
    openedOrder?.status,
    openedOrder?.takeawayPickupStatus,
    openedOrder?.tableHoldStatus,
    selectedOrderId,
  ]);
}
