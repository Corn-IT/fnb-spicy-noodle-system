import { QrAutoCancelledPayloadSchema, SocketEvents, type PosTableGridResponse } from '@fnb/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, RefreshCw, WifiOff } from 'lucide-react';
import * as React from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';

import { AiAssistantDrawer, LonaFloatingPet } from '@/components/ai-assistant';
import { useHasActiveErrorView } from '@/components/error-display';
import { CommandPalette } from '@/components/layout/command-palette';
import {
  APP_NAVIGATION_ROUTES,
  getAccessibleRoutes,
} from '@/lib/app-navigation';
import { MobileAudioActivationBanner } from '@/components/layout/mobile-alert-controls';
import { MobileSidebarNav, ResizableSidebar, TabletIconRail } from '@/components/layout/resizable-sidebar';
import { TopNavbar } from '@/components/layout/top-navbar';
import { clearPendingNavigation, TopProgressBar } from '@/components/loading';
import {
  findTouchRouteMeta,
  isPosLiveBoardPath,
  isPosTouchShellPath,
  PosModeTransitionOverlay,
  TOUCH_PATHS,
} from '@/components/touch-shell';
import { useMediaQuery } from '@/components/touch-shell/use-media-query';
import { Sheet, SheetContent } from '@/components/ui/sheet';
import { useAppMessages } from '@/hooks/use-app-messages';
import { useDisplayScale } from '@/hooks/use-display-scale';
import { useFoodWallpaper } from '@/hooks/use-food-wallpaper';
import { useMobileOrderAlertLifecycle } from '@/hooks/use-mobile-order-alerts';
import { resolveNavLabel, useStoreSettings } from '@/hooks/use-store-settings';
import { useSyncAccountPreferencesOnFocus } from '@/hooks/use-sync-account-preferences-on-focus';
import { subscribeServerReachable } from '@/lib/api-client';
import {
  checkForNewAppVersion,
  getDetectedRemoteAppHash,
  performAppNavigation,
  subscribeAppUpdateAvailable,
  VERSION_CHECK_INTERVAL_MS,
} from '@/lib/app-version-sync';
import { fetchPosTableGrid, POS_TABLE_GRID_QUERY_KEY } from '@/lib/pos-table-grid-query';
import {
  useQrPendingReminderMonitor,
  collectPendingQrItems,
  type PendingQrItem,
} from '@/lib/qr-pending-reminder';
import { enqueueQrVoiceAlert, type QrVoiceAlertItem } from '@/lib/qr-voice-announcer';
import { startIdleRouteChunkWarmup } from '@/lib/route-prefetch';
import { getCurrentBrowserPushSubscription } from '@/lib/web-push-client';
import { usePosSocketContext } from '@/providers/socket-provider';
import { useAuthStore } from '@/stores/auth.store';
import { cn } from '@/utils/cn';

interface QrSocketAlertPayload {
  orderId?: number;
  orderCode?: string;
  tableLabel?: string;
  tableSeatState?: string;
  batchNo?: number;
}

const RECENT_ORDER_ALERT_DEDUP_MS = 10_000;
const recentOrderAlertSeen = new Map<string, number>();
type PushAudio = Pick<QrVoiceAlertItem, 'canPlay' | 'onAudioStarted'>;

export function buildOrderAlertDedupKey(params: {
  kind: 'NEW' | 'ADDON';
  tableLabel?: string;
  orderId?: number;
  batchNo?: number;
  isQueued?: boolean;
}): string {
  const normalizedTable = (params.tableLabel?.trim() || 'bàn').toLowerCase();
  if (params.kind === 'ADDON') {
    return `ADDON:${normalizedTable}:${params.orderId ?? 'na'}:${params.batchNo ?? 2}`;
  }
  const prefix = params.isQueued ? 'QUEUED' : 'NEW';
  return `${prefix}:${normalizedTable}:${params.orderId ?? 1}`;
}

function pendingAlertKey(item: PendingQrItem): string {
  return item.batchNo === undefined ? item.key : `${item.orderId}:ADDON:${item.batchNo}`;
}

export function resetAppShellOrderAlertDedupForTesting(): void {
  recentOrderAlertSeen.clear();
}

export function shouldEmitDeduplicatedOrderAlert(dedupKey: string): boolean {
  const now = Date.now();
  const last = recentOrderAlertSeen.get(dedupKey);
  if (last !== undefined && now - last < RECENT_ORDER_ALERT_DEDUP_MS) {
    return false;
  }
  recentOrderAlertSeen.set(dedupKey, now);
  if (recentOrderAlertSeen.size > 100) {
    for (const [k, ts] of recentOrderAlertSeen.entries()) {
      if (now - ts >= RECENT_ORDER_ALERT_DEDUP_MS) {
        recentOrderAlertSeen.delete(k);
      }
    }
  }
  return true;
}

function triggerBackgroundTabBrowserNotification(params: {
  title: string;
  body: string;
  tag: string;
}): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const isBackgroundOrUnfocused =
    document.visibilityState === 'hidden' ||
    (typeof document.hasFocus === 'function' && !document.hasFocus());
  if (!isBackgroundOrUnfocused) return;
  if (!('Notification' in window) || window.Notification.permission !== 'granted') return;

  // Skip if Web Push subscription is already active (Service Worker push handles background alerts)
  void getCurrentBrowserPushSubscription()
    .then((sub) => {
      if (sub) return;
      try {
        const n = new window.Notification(params.title, {
          body: params.body,
          tag: params.tag,
          icon: '/images/logo-icon-square.png',
        });
        n.onclick = () => {
          try {
            window.focus();
            n.close();
          } catch {
            // Ignore focus error
          }
        };
      } catch {
        // Ignore browsers that disallow direct Notification constructor
      }
    })
    .catch(() => undefined);
}

export function AppShell() {
  useSyncAccountPreferencesOnFocus();
  const queryClient = useQueryClient();
  const location = useLocation();
  const navigate = useNavigate();
  const { settings } = useStoreSettings();
  const { enabled: wallpaperEnabled } = useFoodWallpaper();
  const { notify } = useAppMessages();
  const notifyRef = React.useRef(notify);
  notifyRef.current = notify;
  const { socket } = usePosSocketContext();
  const user = useAuthStore((s) => s.user);
  const accessToken = useAuthStore((s) => s.accessToken);
  const sessionRevision = useAuthStore((s) => s.sessionRevision);
  const canReceivePosAlerts = Boolean(user?.isSuperAdmin || user?.permissions.pos?.view);

  const [commandOpen, setCommandOpen] = React.useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = React.useState(false);
  const [isBrowserOnline, setIsBrowserOnline] = React.useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine !== false : true,
  );
  const [isSocketDisconnected, setIsSocketDisconnected] = React.useState<boolean>(false);
  const [isResyncingAfterWake, setIsResyncingAfterWake] = React.useState<boolean>(false);
  const [availableUpdateHash, setAvailableUpdateHash] = React.useState<string | null>(() =>
    getDetectedRemoteAppHash(),
  );
  const [dismissedUpdateHash, setDismissedUpdateHash] = React.useState<string | null>(null);

  // Chỉ màn bán hàng POS trực tiếp (`/pos` và `/pos/touch`) có `usePosWorkspace` nghe socket QR.
  // Các màn con trong Touch Shell (`/pos/touch/hub`, `/pos/touch/invoices`...) vẫn cần AppShell
  // phát giọng đọc QR mới và hiện banner đỏ cảnh báo đơn QR quá hạn.
  const isPosLiveBoardRoute = isPosLiveBoardPath(location.pathname);
  // Toàn bộ nhánh Touch Shell (`/pos/touch` và `/pos/touch/*`) chạy kiểu "trình chiếu":
  // ẩn sidebar, navbar, command palette. Chỉ áp dụng khi tài khoản xem được POS; nếu không (403),
  // giữ sidebar/navbar để người dùng còn đường sang màn khác hoặc đăng xuất.
  const isPosTouchRoute =
    canReceivePosAlerts && isPosTouchShellPath(location.pathname);
  const path = location.pathname.toLowerCase().replace(/\/+$/, '');
  const canFitFloatingPet = useMediaQuery('(min-width: 768px) and (min-height: 421px)');
  const hasActiveErrorView = useHasActiveErrorView();
  // Menu, Desktop POS (/pos), Touch Shell (/pos/touch*), active error screens, and narrow or short screens use navbar/menu launchers so cards & bottom CTAs stay unobstructed.
  const showFloatingPet =
    canFitFloatingPet &&
    !hasActiveErrorView &&
    path !== '/menu' &&
    path !== '/pos' &&
    !isPosTouchRoute;
  useDisplayScale(location.pathname);

  const globalTableGridQuery = useQuery<PosTableGridResponse>({
    queryKey: POS_TABLE_GRID_QUERY_KEY,
    queryFn: fetchPosTableGrid,
    enabled: Boolean(accessToken && canReceivePosAlerts),
    retry: false,
    staleTime: 10_000,
    refetchInterval: isSocketDisconnected ? 12_000 : 25_000,
  });

  // Pause client-side overdue reminders while offline, socket disconnected, or resyncing after
  // phone wake-up so stale cached PENDING tables never trigger false reminders for already-printed orders.
  const canEvaluateOverdueReminders = Boolean(
    accessToken &&
      canReceivePosAlerts &&
      isBrowserOnline &&
      !isSocketDisconnected &&
      !globalTableGridQuery.isFetching &&
      !isResyncingAfterWake,
  );

  const overdueQrItems = useQrPendingReminderMonitor(
    globalTableGridQuery.data,
    canEvaluateOverdueReminders,
  );

  // When phone wakes up from lock screen / background tab, force-refetch live table grid
  // before re-enabling client-side overdue reminders, then read ONE catch-up announcement
  // covering every order that is STILL waiting for confirmation (including overdue ones).
  const knownPendingQrKeysRef = React.useRef<Set<string> | null>(null);
  const pushRefreshCountRef = React.useRef(0);
  React.useEffect(() => {
    knownPendingQrKeysRef.current = null;
  }, [sessionRevision]);
  const hiddenAtMsRef = React.useRef<number | null>(null);
  React.useEffect(() => {
    if (!accessToken || !canReceivePosAlerts || typeof document === 'undefined') return;
    let active = true;
    const WAKE_CATCH_UP_MIN_HIDDEN_MS = 20_000;
    const handleVisibility = () => {
      if (document.visibilityState !== 'visible') {
        if (hiddenAtMsRef.current === null) hiddenAtMsRef.current = Date.now();
        return;
      }
      const hiddenMs = hiddenAtMsRef.current === null ? 0 : Date.now() - hiddenAtMsRef.current;
      hiddenAtMsRef.current = null;
      setIsResyncingAfterWake(true);
      void queryClient
        .refetchQueries({ queryKey: POS_TABLE_GRID_QUERY_KEY })
        .then(() => {
          if (!active) return;
          const grid = queryClient.getQueryData<PosTableGridResponse | null>(
            POS_TABLE_GRID_QUERY_KEY,
          );
          const pending = collectPendingQrItems(grid);
          // Mark everything currently pending as known so the diff detector never repeats it.
          knownPendingQrKeysRef.current = new Set(pending.map(pendingAlertKey));
          if (hiddenMs < WAKE_CATCH_UP_MIN_HIDDEN_MS || pending.length === 0) return;
          if (pending.length === 1) {
            const only = pending[0]!;
            void enqueueQrVoiceAlert({
              tableLabel: only.tableLabel,
              kind: only.kind,
              orderCode: only.orderCode,
            });
          } else {
            void enqueueQrVoiceAlert({
              tableLabel: pending.map((item) => item.tableLabel).join(', '),
              kind: pending[0]!.kind,
              isReminder: true,
              reminderTables: pending.map((item) => ({
                tableLabel: item.tableLabel,
                kind: item.kind,
              })),
            });
          }
        })
        .finally(() => {
          if (active) setIsResyncingAfterWake(false);
        });
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [accessToken, canReceivePosAlerts, queryClient]);

  // Track browser online/offline state, clear VPN false-offline on real HTTP/socket reachability,
  // and check for newly deployed frontend versions on foreground wake-up.
  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleOnline = () => {
      setIsBrowserOnline(true);
      void queryClient.invalidateQueries();
      void checkForNewAppVersion();
    };
    const handleOffline = () => {
      setIsBrowserOnline(false);
    };
    const handleAppVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        void checkForNewAppVersion();
      }
    };
    const unsubscribeReachable = subscribeServerReachable(() => {
      setIsBrowserOnline(true);
    });
    const unsubscribeUpdate = subscribeAppUpdateAvailable((remoteHash, meta) => {
      setAvailableUpdateHash(remoteHash);
      if (meta?.resurface) {
        setDismissedUpdateHash(null);
      }
    });

    const versionInterval = window.setInterval(() => {
      if (
        (typeof document === 'undefined' || document.visibilityState === 'visible') &&
        (typeof navigator === 'undefined' || navigator.onLine !== false)
      ) {
        void checkForNewAppVersion();
      }
    }, VERSION_CHECK_INTERVAL_MS);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleAppVisibility);
    }
    return () => {
      window.clearInterval(versionInterval);
      unsubscribeReachable();
      unsubscribeUpdate();
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleAppVisibility);
      }
    };
  }, [queryClient]);

  // Track realtime Socket disconnect / server crash and auto-resync + version check upon reconnect
  React.useEffect(() => {
    if (!socket) {
      setIsSocketDisconnected(false);
      return;
    }
    if (socket.connected) {
      setIsBrowserOnline(true);
      setIsSocketDisconnected(false);
    }
    const handleConnect = () => {
      setIsBrowserOnline(true);
      setIsSocketDisconnected(false);
      void queryClient.invalidateQueries();
      void checkForNewAppVersion();
    };
    const handleDisconnect = () => {
      setIsSocketDisconnected(true);
    };
    const handleConnectError = () => {
      setIsSocketDisconnected(true);
    };

    socket.on('connect', handleConnect);
    socket.on('disconnect', handleDisconnect);
    socket.on('connect_error', handleConnectError);
    return () => {
      socket.off('connect', handleConnect);
      socket.off('disconnect', handleDisconnect);
      socket.off('connect_error', handleConnectError);
    };
  }, [socket, queryClient]);

  React.useEffect(() => {
    clearPendingNavigation();
    void checkForNewAppVersion();
  }, [location.pathname]);

  React.useEffect(() => {
    if (!accessToken || !user) return;
    const accessiblePaths = getAccessibleRoutes(user).map((route) => route.path);
    const warmupPaths = canReceivePosAlerts
      ? [...accessiblePaths, TOUCH_PATHS.POS, TOUCH_PATHS.HUB]
      : accessiblePaths;
    return startIdleRouteChunkWarmup(warmupPaths);
  }, [accessToken, user, canReceivePosAlerts]);

  React.useEffect(() => {
    const touchMeta = findTouchRouteMeta(location.pathname);
    if (touchMeta) {
      const resolvedLabel = touchMeta.navLabelPath
        ? resolveNavLabel(touchMeta.navLabelPath, touchMeta.label, settings.navLabels)
        : touchMeta.label;
      document.title = `${resolvedLabel} · ${settings.storeName}`;
      return;
    }

    const matchedRoute = APP_NAVIGATION_ROUTES.find(
      (route) =>
        location.pathname === route.path ||
        location.pathname.startsWith(`${route.path}/`),
    );
    if (matchedRoute) {
      const resolvedLabel = resolveNavLabel(
        matchedRoute.path,
        matchedRoute.label,
        settings.navLabels,
      );
      document.title = `${resolvedLabel} · ${settings.storeName}`;
    } else {
      document.title = settings.storeName;
    }
  }, [location.pathname, settings.navLabels, settings.storeName]);

  const dispatchUnifiedQrOrderAlert = React.useCallback(
    (params: {
      kind: 'NEW' | 'ADDON';
      tableLabel?: string;
      orderId?: number;
      orderCode?: string;
      isQueued?: boolean;
      batchNo?: number;
      invalidateGrid?: boolean;
      pushAudio?: PushAudio;
    }) => {
      const tableLabel = params.tableLabel?.trim() || 'Bàn';
      const batchNo = params.batchNo ?? 2;
      const isQueued = Boolean(params.isQueued);
      const dedupKey = buildOrderAlertDedupKey({
        kind: params.kind,
        tableLabel,
        orderId: params.orderId,
        batchNo,
        isQueued,
      });

      void enqueueQrVoiceAlert({
        tableLabel: params.kind === 'NEW' && isQueued ? `${tableLabel} (khách mới)` : tableLabel,
        kind: params.kind,
        ...(params.kind === 'ADDON' ? { batchNo } : {}),
        ...params.pushAudio,
      });

      if (shouldEmitDeduplicatedOrderAlert(dedupKey)) {
        if (params.kind === 'NEW') {
          notifyRef.current(isQueued ? 'pos.socket.queuedQrOrder' : 'pos.socket.newQrOrder', {
            variant: 'warning',
            vars: { tableLabel, orderCode: params.orderCode ?? '' },
            duration: 6000,
          });
          triggerBackgroundTabBrowserNotification({
            title: isQueued ? `Khách mới chờ duyệt · ${tableLabel}` : `Đơn QR mới · ${tableLabel}`,
            body: isQueued
              ? `${tableLabel} vừa có khách mới gửi đơn chờ duyệt. Chạm để mở quầy POS xác nhận.`
              : `${tableLabel} vừa gửi đơn QR mới. Chạm để mở quầy POS xác nhận.`,
            tag: `pos-tab-qr-new-${params.orderId ?? tableLabel}`,
          });
        } else {
          notifyRef.current('pos.socket.qrAppendItems', {
            variant: 'info',
            vars: { tableLabel, batchNo },
            duration: 6000,
          });
          triggerBackgroundTabBrowserNotification({
            title: `Gọi thêm món · ${tableLabel}`,
            body: `${tableLabel} vừa gọi thêm lượt ${batchNo}. Chạm để xem ngay.`,
            tag: `pos-tab-qr-addon-${params.orderId ?? tableLabel}-${batchNo}`,
          });
        }
      }

      if (params.invalidateGrid !== false) {
        void queryClient.invalidateQueries({ queryKey: POS_TABLE_GRID_QUERY_KEY });
      }
    },
    [queryClient],
  );

  // Diff-based fallback detector: if a new pending QR order or addon appears in `globalTableGridQuery.data`
  // (via background poll, tab focus refetch, or reconnect) that was missed by Socket.io, alert immediately at t=0
  // instead of waiting 5 minutes for the overdue reminder!
  const reconcilePendingQrAlerts = React.useCallback((grid: PosTableGridResponse, pushAudio?: PushAudio) => {
    const currentItems = collectPendingQrItems(grid);
    const knownKeys = knownPendingQrKeysRef.current;
    knownPendingQrKeysRef.current = new Set(currentItems.map(pendingAlertKey));
    if (knownKeys === null && !pushAudio) return false;
    const freshItems = currentItems.filter(
      (item) => !knownKeys?.has(pendingAlertKey(item))
        && (!pushAudio || Date.now() - (item.latestAlertSinceMs ?? item.sinceMs) <= 20_000),
    );
    if (freshItems.length >= 2) {
      // Catch-up after wake-up: read ONE grouped sentence instead of replaying every order.
      void enqueueQrVoiceAlert({
        tableLabel: freshItems.map((item) => item.tableLabel).join(', '),
        kind: freshItems[0]!.kind,
        isReminder: true,
        reminderTables: freshItems.map((item) => ({
          tableLabel: item.tableLabel,
          kind: item.kind,
        })),
        ...pushAudio,
      });
      notifyRef.current('pos.socket.newQrOrder', {
        variant: 'warning',
        vars: { tableLabel: freshItems.map((item) => item.tableLabel).join(', ') },
        duration: 6000,
      });
    } else if (freshItems.length === 1) {
      const item = freshItems[0]!;
      dispatchUnifiedQrOrderAlert({
        kind: item.kind,
        tableLabel: item.tableLabel,
        orderId: item.orderId,
        orderCode: item.orderCode,
        isQueued: item.isQueued,
        batchNo: item.batchNo,
        invalidateGrid: false,
        pushAudio,
      });
    }
    return freshItems.length > 0;
  }, [dispatchUnifiedQrOrderAlert]);

  React.useEffect(() => {
    if (!accessToken || !canReceivePosAlerts || !globalTableGridQuery.data || pushRefreshCountRef.current > 0) return;
    reconcilePendingQrAlerts(globalTableGridQuery.data);
  }, [accessToken, canReceivePosAlerts, globalTableGridQuery.data, reconcilePendingQrAlerts]);

  // Resilient mobile/desktop audio unlock, Layer 2 background keep-alive & Layer 3 Web Push sync
  useMobileOrderAlertLifecycle({
    enabled: Boolean(accessToken && canReceivePosAlerts),
    storeName: settings.storeName,
    onForegroundPushRefresh: async (isCurrentSession, onAudioStarted) => {
      pushRefreshCountRef.current += 1;
      try {
        const grid = await globalTableGridQuery.refetch({ cancelRefetch: false });
        const active = useAuthStore.getState();
        if (!isCurrentSession() || !grid.isSuccess || !active.accessToken || active.sessionRevision !== sessionRevision
            || !(active.user?.isSuperAdmin || active.user?.permissions.pos?.view)) return false;
        return reconcilePendingQrAlerts(grid.data, { canPlay: isCurrentSession, onAudioStarted });
      } finally {
        pushRefreshCountRef.current -= 1;
      }
    },
  });

  // Always-mounted global QR order voice alert & toast across ALL routes (including /pos, /pos/touch, and all other modules).
  // When on /pos or /pos/touch, usePosCashierSocket also runs; deduplication ensures zero double-toasts or double-voice.
  React.useEffect(() => {
    if (!socket || !canReceivePosAlerts) return;

    const handleGlobalQrNew = (raw: unknown) => {
      const payload = raw as QrSocketAlertPayload;
      dispatchUnifiedQrOrderAlert({
        kind: 'NEW',
        tableLabel: payload?.tableLabel ?? 'Bàn',
        orderId: payload?.orderId,
        orderCode: payload?.orderCode,
        isQueued: payload?.tableSeatState === 'QUEUED',
      });
    };

    const handleGlobalQrAddon = (raw: unknown) => {
      const payload = raw as QrSocketAlertPayload;
      dispatchUnifiedQrOrderAlert({
        kind: 'ADDON',
        tableLabel: payload?.tableLabel ?? 'Bàn',
        orderId: payload?.orderId,
        batchNo: payload?.batchNo ?? 2,
      });
    };

    const handleGlobalGridSync = () => {
      void queryClient.invalidateQueries({ queryKey: POS_TABLE_GRID_QUERY_KEY });
    };

    const handleGlobalQrAutoCancelled = (raw: unknown) => {
      const parsed = QrAutoCancelledPayloadSchema.safeParse(raw);
      if (parsed.success && !isPosLiveBoardRoute) {
        notifyRef.current('pos.socket.qrAutoCancelled', {
          variant: 'warning',
          vars: {
            tableLabel: parsed.data.tableLabel ?? 'Bàn',
            detail: parsed.data.reason,
          },
          duration: 7000,
        });
      }
      void queryClient.invalidateQueries({ queryKey: POS_TABLE_GRID_QUERY_KEY });
    };

    socket.on(SocketEvents.ORDER_QR_NEW, handleGlobalQrNew);
    socket.on(SocketEvents.ORDER_QR_ADDON, handleGlobalQrAddon);
    socket.on(SocketEvents.TABLE_GRID_SYNC, handleGlobalGridSync);
    socket.on(SocketEvents.ORDER_QR_AUTO_CANCELLED, handleGlobalQrAutoCancelled);
    return () => {
      socket.off(SocketEvents.ORDER_QR_NEW, handleGlobalQrNew);
      socket.off(SocketEvents.ORDER_QR_ADDON, handleGlobalQrAddon);
      socket.off(SocketEvents.TABLE_GRID_SYNC, handleGlobalGridSync);
      socket.off(SocketEvents.ORDER_QR_AUTO_CANCELLED, handleGlobalQrAutoCancelled);
    };
  }, [socket, canReceivePosAlerts, isPosLiveBoardRoute, queryClient, dispatchUnifiedQrOrderAlert]);

  return (
    <div
      data-pos-wallpaper={wallpaperEnabled ? 'enabled' : 'disabled'}
      className={cn(
        'fixed inset-0 flex h-[var(--app-viewport-height)] w-full overflow-hidden overscroll-none text-foreground',
        wallpaperEnabled ? 'qr-food-wallpaper' : 'bg-background',
      )}
    >
      <TopProgressBar />
      {isPosTouchRoute ? null : (
        <>
          <ResizableSidebar />
          <TabletIconRail onOpenDrawer={() => setMobileMenuOpen(true)} />
        </>
      )}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {!isBrowserOnline || isSocketDisconnected ? (
          <div
            role="status"
            data-testid="network-offline-banner"
            className={cn(
              'pointer-events-none fixed bottom-[calc(var(--browser-bottom-inset)+0.75rem)] left-1/2 z-50 flex w-max max-w-[calc(100vw-1.5rem)] -translate-x-1/2 items-center justify-center gap-2 rounded-full border border-amber-600/30 bg-amber-500/95 px-3.5 py-1.5 text-center text-xs font-bold text-amber-950 shadow-lg backdrop-blur-xs',
              isPosTouchRoute && 'bottom-[calc(var(--browser-bottom-inset)+5rem)] py-2 text-sm',
            )}
          >
            <WifiOff className="h-3.5 w-3.5 shrink-0" />
            <span className="leading-snug">
              {!isBrowserOnline
                ? 'Đang mất kết nối mạng — Phiên đăng nhập vẫn được giữ nguyên, sẽ tự đồng bộ khi có mạng.'
                : 'Kết nối thời gian thực đang gián đoạn — Đang tự động kết nối lại...'}
            </span>
          </div>
        ) : null}
        {isPosTouchRoute ? null : (
          <TopNavbar
            queryClient={queryClient}
            onOpenCommandPalette={() => setCommandOpen(true)}
            onToggleMobileMenu={() => setMobileMenuOpen(true)}
          />
        )}
        <MobileAudioActivationBanner compact={isPosTouchRoute} />
        {availableUpdateHash &&
        availableUpdateHash !== dismissedUpdateHash &&
        isBrowserOnline ? (
          <div
            role="status"
            aria-live="polite"
            data-testid="app-update-available-banner"
            className={cn(
              'shrink-0 w-full flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between border-b border-sky-200 bg-sky-50 px-3 py-2 text-sky-950 dark:border-sky-800 dark:bg-sky-950 dark:text-sky-50 print:hidden',
              isPosTouchRoute && 'px-3.5 py-2.5',
            )}
          >
            <div className="flex min-w-0 flex-1 items-start gap-2">
              <RefreshCw className="mt-0.5 h-4 w-4 shrink-0 text-sky-700 dark:text-sky-300" />
              <div className="min-w-0 flex-1 space-y-0.5">
                <p className="text-xs font-bold leading-snug sm:text-sm break-words">
                  Hệ thống đã có phiên bản mới
                </p>
                <p className="text-xs leading-snug text-sky-900 dark:text-sky-100 break-words">
                  Lưu ý: Chỉ bấm cập nhật khi đang không thao tác dở (nhập đơn, thanh toán hay điền biểu mẫu).
                </p>
              </div>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="app-update-reload-btn"
                onClick={() => performAppNavigation()}
                className="inline-flex min-h-9 touch-ui:min-h-11 items-center justify-center rounded-md bg-sky-700 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-sky-800 dark:bg-sky-400 dark:text-slate-950 dark:hover:bg-sky-300 whitespace-nowrap"
              >
                Cập nhật ngay
              </button>
              <button
                type="button"
                data-testid="app-update-dismiss-btn"
                onClick={() => setDismissedUpdateHash(availableUpdateHash)}
                className="inline-flex min-h-9 touch-ui:min-h-11 items-center justify-center rounded-md border border-sky-300 bg-white px-3 py-1.5 text-xs font-medium text-sky-950 transition-colors hover:bg-sky-100 dark:border-sky-700 dark:bg-sky-900 dark:text-sky-50 dark:hover:bg-sky-800 whitespace-nowrap"
              >
                Để sau
              </button>
            </div>
          </div>
        ) : null}
        {!isPosLiveBoardRoute && overdueQrItems.length > 0 ? (
          <button
            type="button"
            data-testid="global-overdue-qr-banner"
            onClick={() => {
              const firstOrderId = overdueQrItems[0]?.orderId;
              const base = isPosTouchRoute ? TOUCH_PATHS.POS : '/pos';
              navigate(firstOrderId ? `${base}?orderId=${firstOrderId}` : base);
            }}
            className={cn(
              'flex min-h-10 2xl:min-h-0 w-full items-center justify-center gap-2 bg-red-600 px-3 py-2 2xl:py-1.5 text-center text-xs font-bold text-white shadow-xs transition-colors hover:bg-red-700 animate-pulse',
              isPosTouchRoute && 'min-h-12 py-2.5 text-sm',
            )}
          >
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 touch-ui:h-5 touch-ui:w-5" />
            <span className="leading-snug break-words">
              Cảnh báo đỏ: {overdueQrItems.map((entry) => entry.tableLabel).join(', ')} chưa xác nhận đơn QR quá hạn — Nhấn để mở quầy POS xử lý ngay
            </span>
          </button>
        ) : null}
        <main
          data-app-content="true"
          className={cn(
            'flex-1 min-h-0 flex flex-col',
            isPosTouchRoute ? 'p-0' : 'p-2.5 sm:p-4 md:p-5',
            isPosLiveBoardRoute || isPosTouchRoute
              ? 'overflow-hidden'
              : 'overflow-y-auto overflow-x-hidden overscroll-y-contain pb-8 sm:pb-6',
          )}
        >
          <Outlet />
          {showFloatingPet && !isPosLiveBoardRoute && !isPosTouchRoute ? (
            <div className="h-28 shrink-0" aria-hidden="true" />
          ) : null}
        </main>
      </div>
      {isPosTouchRoute ? null : (
        <>
          <CommandPalette open={commandOpen} onOpenChange={setCommandOpen} />

          <Sheet open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
            <SheetContent side="left" flush className="w-[min(18rem,calc(100vw-2rem))]">
              <MobileSidebarNav
                onClose={() => setMobileMenuOpen(false)}
                onOpenCommandPalette={() => setCommandOpen(true)}
              />
            </SheetContent>
          </Sheet>
        </>
      )}
      {accessToken && user && settings.aiAssistant.enabled ? (
        <>
          {showFloatingPet ? <LonaFloatingPet /> : null}
          <AiAssistantDrawer />
        </>
      ) : null}
      <PosModeTransitionOverlay />
    </div>
  );
}
