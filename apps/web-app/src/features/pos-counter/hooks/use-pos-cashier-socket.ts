import {
  QrAutoCancelledPayloadSchema,
  SocketEvents,
  type QrAutoCancelledPayload,
} from '@fnb/shared';
import { useQueryClient } from '@tanstack/react-query';
import * as React from 'react';

import {
  buildOrderAlertDedupKey,
  shouldEmitDeduplicatedOrderAlert,
} from '@/components/layout/app-shell';
import { useAppMessages } from '@/hooks/use-app-messages';
import { enqueueQrVoiceAlert } from '@/lib/qr-voice-announcer';
import { usePosSocketContext } from '@/providers/socket-provider';
import { posQueryKeys } from '../api/pos.api';

interface QrOrderSocketPayload {
  orderId?: number;
  orderCode?: string;
  tableId?: number;
  tableLabel?: string;
  tableSeatState?: string;
  batchNo?: number;
  totalAmount?: number;
}

export interface UsePosCashierSocketOptions {
  onQrAutoCancelled?: (payload: QrAutoCancelledPayload) => void;
}

export function usePosCashierSocket(options?: UsePosCashierSocketOptions) {
  const { socket } = usePosSocketContext();
  const queryClient = useQueryClient();
  const { notify } = useAppMessages();
  const notifyRef = React.useRef(notify);
  notifyRef.current = notify;
  const autoCancelCallbackRef = React.useRef(options?.onQrAutoCancelled);
  autoCancelCallbackRef.current = options?.onQrAutoCancelled;
  const [addonBadgesByOrderId, setAddonBadgesByOrderId] = React.useState<Record<number, number>>({});

  const clearAddonBadge = React.useCallback((orderId: number) => {
    setAddonBadgesByOrderId((prev) => {
      if (!(orderId in prev)) return prev;
      const next = { ...prev };
      delete next[orderId];
      return next;
    });
  }, []);

  React.useEffect(() => {
    if (!socket) return;

    // Coalesce rapid bursts of socket events (e.g. ORDER_QR_NEW + TABLE_GRID_SYNC) with a leading call
    // and at most one trailing invalidation per 250ms window so /api/v1/pos/tables never self-DDoS into 429.
    const COALESCE_WINDOW_MS = 250;
    const createCoalescedInvalidator = (invalidate: () => void) => {
      let timer: ReturnType<typeof setTimeout> | null = null;
      let trailingPending = false;
      const trigger = () => {
        if (timer === null) {
          invalidate();
          timer = setTimeout(() => {
            timer = null;
            if (trailingPending) {
              trailingPending = false;
              trigger();
            }
          }, COALESCE_WINDOW_MS);
        } else {
          trailingPending = true;
        }
      };
      const cancel = () => {
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        trailingPending = false;
      };
      return { trigger, cancel };
    };

    const scheduleTableGridInvalidate = createCoalescedInvalidator(() => {
      void queryClient.invalidateQueries({ queryKey: posQueryKeys.tableGrid() });
    });
    const scheduleDraftsInvalidate = createCoalescedInvalidator(() => {
      void queryClient.invalidateQueries({ queryKey: posQueryKeys.drafts() });
    });

    const handleQrNew = (raw: unknown) => {
      const payload = raw as QrOrderSocketPayload;
      const tableLabel = payload?.tableLabel ?? 'Bàn';
      const isQueued = payload?.tableSeatState === 'QUEUED';
      const dedupKey = buildOrderAlertDedupKey({
        kind: 'NEW',
        tableLabel,
        orderId: payload?.orderId,
        isQueued,
      });
      if (shouldEmitDeduplicatedOrderAlert(dedupKey)) {
        void enqueueQrVoiceAlert({
          tableLabel: isQueued ? `${tableLabel} (khách mới)` : tableLabel,
          kind: 'NEW',
        });
        notifyRef.current(isQueued ? 'pos.socket.queuedQrOrder' : 'pos.socket.newQrOrder', {
          variant: 'warning',
          vars: { tableLabel, orderCode: payload?.orderCode ?? '' },
          duration: 6000,
        });
      }
      scheduleTableGridInvalidate.trigger();
      scheduleDraftsInvalidate.trigger();
      if (payload?.orderId) {
        void queryClient.invalidateQueries({
          queryKey: posQueryKeys.orderDetail(payload.orderId),
        });
      }
    };

    const handleQrAddon = (raw: unknown) => {
      const payload = raw as QrOrderSocketPayload;
      const tableLabel = payload?.tableLabel ?? 'Bàn';
      const batchNo = payload?.batchNo ?? 2;
      if (payload?.orderId && batchNo >= 2) {
        setAddonBadgesByOrderId((prev) => ({
          ...prev,
          [payload.orderId!]: batchNo,
        }));
      }
      const dedupKey = buildOrderAlertDedupKey({
        kind: 'ADDON',
        tableLabel,
        orderId: payload?.orderId,
        batchNo,
      });
      if (shouldEmitDeduplicatedOrderAlert(dedupKey)) {
        void enqueueQrVoiceAlert({ tableLabel, kind: 'ADDON' });
        notifyRef.current('pos.socket.qrAppendItems', {
          variant: 'info',
          vars: { tableLabel, batchNo },
          duration: 6000,
        });
      }
      scheduleTableGridInvalidate.trigger();
      if (payload?.orderId) {
        void queryClient.invalidateQueries({
          queryKey: posQueryKeys.orderDetail(payload.orderId),
        });
      }
    };

    const handleGridSync = (raw?: unknown) => {
      const payload = (raw ?? {}) as QrOrderSocketPayload & { status?: string };
      if (
        typeof payload.orderId === 'number' &&
        (payload.status === 'SERVING' ||
          payload.status === 'PAID' ||
          payload.status === 'AVAILABLE')
      ) {
        clearAddonBadge(payload.orderId);
      }
      scheduleTableGridInvalidate.trigger();
      if (typeof payload.orderId === 'number') {
        void queryClient.invalidateQueries({
          queryKey: posQueryKeys.orderDetail(payload.orderId),
        });
      } else {
        void queryClient.invalidateQueries({ queryKey: ['pos', 'order'] });
      }
    };

    const handleDraftsUpdated = () => {
      scheduleDraftsInvalidate.trigger();
    };

    const handleSocketReconnect = () => {
      scheduleTableGridInvalidate.trigger();
      void queryClient.invalidateQueries({ queryKey: ['pos', 'order'] });
    };

    const handleQrAutoCancelled = (raw: unknown) => {
      const parsed = QrAutoCancelledPayloadSchema.safeParse(raw);
      if (parsed.success) {
        clearAddonBadge(parsed.data.orderId);
        notifyRef.current('pos.socket.qrAutoCancelled', {
          variant: 'warning',
          vars: {
            tableLabel: parsed.data.tableLabel ?? 'Bàn',
            detail: parsed.data.reason,
          },
          duration: 7000,
        });
        autoCancelCallbackRef.current?.(parsed.data);
        void queryClient.invalidateQueries({
          queryKey: posQueryKeys.orderDetail(parsed.data.orderId),
        });
      }
      scheduleTableGridInvalidate.trigger();
    };

    socket.on(SocketEvents.ORDER_QR_NEW, handleQrNew);
    socket.on(SocketEvents.ORDER_QR_ADDON, handleQrAddon);
    socket.on(SocketEvents.ORDER_QR_AUTO_CANCELLED, handleQrAutoCancelled);
    socket.on(SocketEvents.TABLE_GRID_SYNC, handleGridSync);
    socket.on(SocketEvents.POS_DRAFTS_UPDATED, handleDraftsUpdated);
    socket.on('connect', handleSocketReconnect);

    return () => {
      scheduleTableGridInvalidate.cancel();
      scheduleDraftsInvalidate.cancel();
      socket.off(SocketEvents.ORDER_QR_NEW, handleQrNew);
      socket.off(SocketEvents.ORDER_QR_ADDON, handleQrAddon);
      socket.off(SocketEvents.ORDER_QR_AUTO_CANCELLED, handleQrAutoCancelled);
      socket.off(SocketEvents.TABLE_GRID_SYNC, handleGridSync);
      socket.off(SocketEvents.POS_DRAFTS_UPDATED, handleDraftsUpdated);
      socket.off('connect', handleSocketReconnect);
    };
  }, [socket, queryClient, clearAddonBadge]);

  return {
    addonBadgesByOrderId,
    clearAddonBadge,
  };
}
