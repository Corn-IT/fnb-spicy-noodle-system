import * as React from 'react';

import { useQrVoiceToggle } from '@/hooks/use-qr-voice-toggle';
import {
  getMobileKeepAliveRuntimeState,
  isIosDevice,
  isLikelyMobileDevice,
  isMobileBackgroundKeepAliveEnabled,
  isStandalonePwa,
  requestScreenWakeLock,
  setMobileBackgroundKeepAliveEnabled,
  startMobileAudioKeepAlive,
  stopMobileAudioKeepAlive,
  subscribeMobileBackgroundKeepAlivePref,
  subscribeMobileKeepAliveRuntimeState,
  type MobileKeepAliveRuntimeState,
} from '@/lib/mobile-audio-keepalive';
import {
  getQrAudioUnlockState,
  isQrVoiceAlertEnabled,
  playCashierChime,
  subscribeQrAudioUnlockState,
  unlockQrVoiceAudio,
  type QrAudioUnlockState,
} from '@/lib/qr-voice-announcer';
import {
  getCurrentBrowserPushSubscription,
  getWebPushSupportInfo,
  sendTestWebPush,
  subscribeDeviceToWebPush,
  syncExistingPushSubscriptionWithSession,
  unsubscribeDeviceFromWebPush,
  type WebPushSupportInfo,
} from '@/lib/web-push-client';
import { usePosSocketContext } from '@/providers/socket-provider';
import { useAuthStore } from '@/stores/auth.store';

export interface MobileOrderAlertsState {
  voiceEnabled: boolean;
  toggleVoice: () => void;
  audioUnlockState: QrAudioUnlockState;
  needsAudioTap: boolean;
  socketConnected: boolean;
  isMobile: boolean;
  isIos: boolean;
  isStandalone: boolean;
  keepAliveEnabled: boolean;
  keepAliveRuntime: MobileKeepAliveRuntimeState;
  toggleKeepAlive: () => Promise<void>;
  activateAudioNow: (options?: { playTestChime?: boolean; storeName?: string }) => Promise<boolean>;
  pushSupport: WebPushSupportInfo;
  pushSubscribed: boolean;
  pushBusy: boolean;
  pushTestBusy: boolean;
  pushMessage: string | null;
  togglePush: () => Promise<void>;
  sendTestPush: (delaySeconds?: number) => Promise<void>;
}

const PUSH_SUBSCRIPTION_SYNC_EVENT = 'fnb:web-push-subscription-changed';

function broadcastPushStateChange(subscribed: boolean): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(PUSH_SUBSCRIPTION_SYNC_EVENT, { detail: { subscribed } }));
}

/**
 * Shared React hook exposing live state and user actions for all 3 mobile notification layers:
 * 1) Foreground Web Audio unlock + voice toggle
 * 2) Background silent-audio Keep-Alive + Media Session + Wake Lock
 * 3) Web Push Notification subscription (with iOS Add-to-Home-Screen awareness)
 */
export function useMobileOrderAlerts(options?: {
  enabled?: boolean;
  storeName?: string;
}): MobileOrderAlertsState {
  const enabled = options?.enabled ?? true;
  const storeName = options?.storeName;

  const { voiceEnabled, toggleVoice } = useQrVoiceToggle();
  const { isConnected: socketConnected } = usePosSocketContext();
  const [audioUnlockState, setAudioUnlockState] = React.useState<QrAudioUnlockState>(() =>
    getQrAudioUnlockState(),
  );
  const [keepAliveEnabled, setKeepAliveEnabled] = React.useState<boolean>(() =>
    isMobileBackgroundKeepAliveEnabled(),
  );
  const [keepAliveRuntime, setKeepAliveRuntime] = React.useState<MobileKeepAliveRuntimeState>(() =>
    getMobileKeepAliveRuntimeState(),
  );
  const [pushSupport, setPushSupport] = React.useState<WebPushSupportInfo>(() =>
    getWebPushSupportInfo(),
  );
  const [pushSubscribed, setPushSubscribed] = React.useState<boolean>(false);
  const [pushBusy, setPushBusy] = React.useState<boolean>(false);
  const [pushTestBusy, setPushTestBusy] = React.useState<boolean>(false);
  const [pushMessage, setPushMessage] = React.useState<string | null>(null);

  const isMobile = isLikelyMobileDevice();
  const isIos = isIosDevice();
  const isStandalone = isStandalonePwa();

  React.useEffect(() => {
    setAudioUnlockState(getQrAudioUnlockState());
    return subscribeQrAudioUnlockState((next) => setAudioUnlockState(next));
  }, []);

  React.useEffect(() => {
    setKeepAliveEnabled(isMobileBackgroundKeepAliveEnabled());
    return subscribeMobileBackgroundKeepAlivePref((next) => setKeepAliveEnabled(next));
  }, []);

  React.useEffect(() => {
    setKeepAliveRuntime(getMobileKeepAliveRuntimeState());
    return subscribeMobileKeepAliveRuntimeState((next) => setKeepAliveRuntime(next));
  }, []);

  React.useEffect(() => {
    if (!enabled) {
      setPushSubscribed(false);
      return;
    }

    let cancelled = false;
    const refreshPushState = async () => {
      setPushSupport(getWebPushSupportInfo());
      const sub = await getCurrentBrowserPushSubscription();
      if (!cancelled) {
        setPushSubscribed(Boolean(sub));
      }
    };

    void refreshPushState();

    const handleBroadcast = (event: Event) => {
      const detail = (event as CustomEvent<{ subscribed?: boolean }>).detail;
      if (typeof detail?.subscribed === 'boolean') {
        setPushSubscribed(detail.subscribed);
      } else {
        void refreshPushState();
      }
    };

    window.addEventListener(PUSH_SUBSCRIPTION_SYNC_EVENT, handleBroadcast);
    return () => {
      cancelled = true;
      window.removeEventListener(PUSH_SUBSCRIPTION_SYNC_EVENT, handleBroadcast);
    };
  }, [enabled]);

  const activateAudioNow = React.useCallback(
    async (opts?: { playTestChime?: boolean; storeName?: string }): Promise<boolean> => {
      const unlocked = await unlockQrVoiceAudio();
      setAudioUnlockState(getQrAudioUnlockState());

      if (unlocked && opts?.playTestChime) {
        await playCashierChime(0.8);
      }

      if (unlocked && voiceEnabled && isMobileBackgroundKeepAliveEnabled()) {
        await startMobileAudioKeepAlive(opts?.storeName ?? storeName);
      }
      return unlocked;
    },
    [voiceEnabled, storeName],
  );

  const toggleKeepAlive = React.useCallback(async () => {
    const next = !keepAliveEnabled;
    setMobileBackgroundKeepAliveEnabled(next);
    setKeepAliveEnabled(next);
    if (next && voiceEnabled) {
      await unlockQrVoiceAudio();
      await startMobileAudioKeepAlive(storeName);
    } else {
      stopMobileAudioKeepAlive();
    }
  }, [keepAliveEnabled, voiceEnabled, storeName]);

  const togglePush = React.useCallback(async () => {
    if (pushBusy) return;
    setPushBusy(true);
    setPushMessage(null);
    try {
      if (pushSubscribed) {
        if (!await unsubscribeDeviceFromWebPush()) {
          setPushMessage('Chưa tắt được thông báo đẩy trên thiết bị này. Hãy thử lại.');
          return;
        }
        setPushSubscribed(false);
        broadcastPushStateChange(false);
        setPushSupport(getWebPushSupportInfo());
        setPushMessage('Đã tắt thông báo đẩy trên thiết bị này.');
      } else {
        const result = await subscribeDeviceToWebPush();
        setPushSupport(getWebPushSupportInfo());
        if (result.ok) {
          setPushSubscribed(true);
          broadcastPushStateChange(true);
          setPushMessage('Đã bật thông báo đẩy — sẽ báo chuông ngay cả khi tắt màn hình.');
        } else {
          setPushSubscribed(false);
          broadcastPushStateChange(false);
          setPushMessage(result.message);
        }
      }
    } finally {
      setPushBusy(false);
    }
  }, [pushBusy, pushSubscribed]);

  const sendTestPush = React.useCallback(
    async (delaySeconds = 5) => {
      if (pushTestBusy || !pushSubscribed) return;
      setPushTestBusy(true);
      setPushMessage(null);
      try {
        const res = await sendTestWebPush(delaySeconds);
        if (res.scheduled) {
          setPushMessage(
            `Đã hẹn gửi thử — hãy khoá màn hình, thông báo đẩy sẽ tới sau ${res.delaySeconds} giây!`,
          );
        } else {
          setPushMessage('Phiên đăng nhập chưa có đăng ký Push hợp lệ. Hãy tắt và bật lại Push.');
        }
      } catch (err) {
        setPushMessage(
          err instanceof Error ? err.message : 'Không thể gửi thử thông báo đẩy lúc này.',
        );
      } finally {
        setPushTestBusy(false);
      }
    },
    [pushTestBusy, pushSubscribed],
  );

  // Show the 1-tap activation bar whenever voice is ON and:
  // - Audio was explicitly blocked/interrupted ('locked') on any device, OR
  // - We are on a mobile device and the user has not unlocked audio yet ('unknown' / 'locked')
  const needsAudioTap =
    enabled &&
    voiceEnabled &&
    (audioUnlockState === 'locked' || (isMobile && audioUnlockState !== 'unlocked'));

  return {
    voiceEnabled,
    toggleVoice,
    audioUnlockState,
    needsAudioTap,
    socketConnected,
    isMobile,
    isIos,
    isStandalone,
    keepAliveEnabled,
    keepAliveRuntime,
    toggleKeepAlive,
    activateAudioNow,
    pushSupport,
    pushSubscribed,
    pushBusy,
    pushTestBusy,
    pushMessage,
    togglePush,
    sendTestPush,
  };
}

/**
 * Mounted once in AppShell for authenticated POS staff.
 * Handles:
 * - Resilient gesture unlock (click / keydown) that automatically
 *   re-unlocks whenever iOS/Android suspends or interrupts AudioContext after backgrounding
 * - Starting/stopping Layer 2 background keep-alive & Screen Wake Lock
 * - Silently re-syncing granted Web Push subscriptions to the active session
 */
export function useMobileOrderAlertLifecycle(options: {
  enabled: boolean;
  storeName?: string;
  onForegroundPushRefresh?: (isCurrentSession: () => boolean, onAudioStarted: () => void) => Promise<boolean>;
}): void {
  const { enabled, storeName, onForegroundPushRefresh } = options;
  const sessionRevision = useAuthStore((state) => state.sessionRevision);
  const refreshRef = React.useRef(onForegroundPushRefresh);
  refreshRef.current = onForegroundPushRefresh;

  const [voiceEnabled, setVoiceEnabled] = React.useState<boolean>(() => false);
  const { voiceEnabled: liveVoice } = useQrVoiceToggle();

  React.useEffect(() => {
    setVoiceEnabled(liveVoice);
  }, [liveVoice]);

  // 1. Resilient gesture unlock + visibility recovery for mobile & desktop
  React.useEffect(() => {
    if (!enabled || typeof window === 'undefined') {
      stopMobileAudioKeepAlive();
      return;
    }

    const attemptGestureUnlock = () => {
      if (!voiceEnabled) return;
      const unlockState = getQrAudioUnlockState();
      const shouldStartKeepAlive =
        isMobileBackgroundKeepAliveEnabled() && !getMobileKeepAliveRuntimeState().active;

      if (unlockState !== 'unlocked' || shouldStartKeepAlive) {
        void unlockQrVoiceAudio().then((ok) => {
          if (ok && isMobileBackgroundKeepAliveEnabled()) {
            void startMobileAudioKeepAlive(storeName);
          }
        });
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && voiceEnabled) {
        // Re-check AudioContext state and re-acquire Wake Lock when returning from lock screen
        void unlockQrVoiceAudio();
        if (isMobileBackgroundKeepAliveEnabled() && getMobileKeepAliveRuntimeState().active) {
          void requestScreenWakeLock();
        }
      }
    };

    // Unlock on click/keydown (never pointerdown/touchend) so dismissing an in-flow
    // activation banner cannot shift layout mid-tap between pointerdown and pointerup/click.
    window.addEventListener('click', attemptGestureUnlock, { passive: true });
    window.addEventListener('keydown', attemptGestureUnlock, { passive: true });
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.removeEventListener('click', attemptGestureUnlock);
      window.removeEventListener('keydown', attemptGestureUnlock);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [enabled, voiceEnabled, storeName]);

  // 2. Stop keep-alive cleanly when voice alert is toggled off
  React.useEffect(() => {
    if (!enabled || !voiceEnabled) {
      stopMobileAudioKeepAlive();
    }
  }, [enabled, voiceEnabled]);

  // 3. Allow this staff window to receive a refresh signal while its session is active.
  React.useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;

    void syncExistingPushSubscriptionWithSession();

    if (!('serviceWorker' in navigator)) return;
    const serviceWorker = navigator.serviceWorker;
    let registered: ServiceWorker | null = null;
    let active = true;
    const isCurrentSession = () => {
      const { accessToken, user, sessionRevision: current } = useAuthStore.getState();
      return Boolean(active && current === sessionRevision && accessToken && (user?.isSuperAdmin || user?.permissions.pos?.view));
    };
    const register = () => {
      if (!isCurrentSession()) return;
      const controller = serviceWorker.controller;
      if (!controller) return;
      if (registered !== controller) registered?.postMessage({ type: 'POS_ALERTS_UNREGISTER' });
      registered = controller;
      controller.postMessage({ type: 'POS_ALERTS_REGISTER', token: useAuthStore.getState().accessToken });
    };
    const handleSwMessage = (event: MessageEvent) => {
      if (event.source !== registered || !registered || !isCurrentSession() || event.data?.type !== 'POS_PUSH_REFRESH') return;
      const reply = event.ports?.[0];
      let replied = false;
      const acknowledge = (handled: boolean) => {
        if (!reply || replied) return;
        replied = true;
        window.clearTimeout(timeout);
        try {
          reply.postMessage({ handledByAudio: handled && isCurrentSession() && document.visibilityState === 'visible'
            && document.hasFocus()
            && isQrVoiceAlertEnabled() && getQrAudioUnlockState() === 'unlocked' });
        } catch {
          // The worker may have closed the port after its own deadline.
        } finally {
          reply.close();
        }
      };
      const timeout = reply ? window.setTimeout(() => acknowledge(false), 350) : 0;
      void Promise.resolve().then(() => isCurrentSession()
        ? refreshRef.current?.(isCurrentSession, () => acknowledge(true)) ?? false : false)
        .then((scheduled) => { if (!scheduled) acknowledge(false); }, () => acknowledge(false));
    };

    serviceWorker.addEventListener('message', handleSwMessage);
    serviceWorker.addEventListener('controllerchange', register);
    document.addEventListener('visibilitychange', register);
    window.addEventListener('focus', register);
    const renew = window.setInterval(() => {
      if (document.visibilityState === 'visible') register();
    }, 20_000);
    const unsubscribe = useAuthStore.subscribe((state, previous) => {
      if (state.accessToken !== previous.accessToken && isCurrentSession()) register();
    });
    register();
    return () => {
      active = false;
      unsubscribe();
      window.clearInterval(renew);
      window.removeEventListener('focus', register);
      serviceWorker.removeEventListener('message', handleSwMessage);
      serviceWorker.removeEventListener('controllerchange', register);
      document.removeEventListener('visibilitychange', register);
      registered?.postMessage({ type: 'POS_ALERTS_UNREGISTER' });
    };
  }, [enabled, sessionRevision]);
}
