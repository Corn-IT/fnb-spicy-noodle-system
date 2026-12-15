import { SocketNamespace } from '@fnb/shared';
import { io, type Socket } from 'socket.io-client';

import { env } from '@/config/env';
import { reportClientError } from '@/lib/error-telemetry';

export type SocketAuthMode =
  | {
      mode: 'staff';
      token: string;
      getToken?: () => string | null;
    }
  | {
      mode: 'qr_guest';
      qrToken: string;
      orderId?: number | string | null;
      guestSessionToken?: string | null;
    };

let activeStaffSocket: Socket | null = null;
let activeGuestSocket: Socket | null = null;
let staffDisconnectTimer: ReturnType<typeof setTimeout> | null = null;
let staffLifecycleCleanup: (() => void) | null = null;
let staffOutageReported = false;
let staffAuthFailureActive = false;

const STAFF_AUTH_SOCKET_ERROR_PATTERN =
  /unauthorized|jwt|expired|token|auth_session_revoked|forbidden/i;

function isStaffAuthSocketError(error: unknown): boolean {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : typeof (error as { message?: unknown } | null)?.message === 'string'
          ? String((error as { message?: unknown }).message)
          : '';
  return STAFF_AUTH_SOCKET_ERROR_PATTERN.test(message);
}

function isPageVisibleAndOnline(): boolean {
  if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
    return false;
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return false;
  }
  return true;
}

function clearStaffDisconnectTimer(): void {
  if (staffDisconnectTimer !== null) {
    clearTimeout(staffDisconnectTimer);
    staffDisconnectTimer = null;
  }
}

function clearStaffSocketMonitoring(): void {
  clearStaffDisconnectTimer();
  if (staffLifecycleCleanup) {
    staffLifecycleCleanup();
    staffLifecycleCleanup = null;
  }
  staffOutageReported = false;
  staffAuthFailureActive = false;
}

export function connectPosSocket(authConfig: SocketAuthMode): Socket {
  if (authConfig.mode === 'staff') {
    clearStaffSocketMonitoring();
    if (activeStaffSocket) {
      activeStaffSocket.disconnect();
      activeStaffSocket = null;
    }
  } else if (activeGuestSocket) {
    activeGuestSocket.disconnect();
    activeGuestSocket = null;
  }

  const baseUrl = env.VITE_SOCKET_URL.replace(/\/+$/, '');
  const namespaceUrl = baseUrl.endsWith(SocketNamespace)
    ? baseUrl
    : `${baseUrl}${SocketNamespace}`;

  const authOption =
    authConfig.mode === 'staff'
      ? (cb: (data: Record<string, unknown>) => void) => {
          const latestToken = authConfig.getToken?.() ?? authConfig.token;
          cb({ token: latestToken });
        }
      : {
          qrToken: authConfig.qrToken,
          ...(authConfig.orderId !== undefined && authConfig.orderId !== null
            ? { orderId: authConfig.orderId }
            : {}),
          ...(authConfig.guestSessionToken
            ? { guestSessionToken: authConfig.guestSessionToken }
            : {}),
        };

  const instance = io(namespaceUrl, {
    auth: authOption,
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 5000,
    timeout: 10_000,
  });

  if (authConfig.mode === 'staff') {
    activeStaffSocket = instance;
    if (typeof instance.on === 'function') {
      const hasLiveStaffToken = () =>
        authConfig.getToken ? Boolean(authConfig.getToken()) : Boolean(authConfig.token);

      const scheduleDisconnectAlert = () => {
        if (
          staffDisconnectTimer !== null ||
          staffOutageReported ||
          staffAuthFailureActive ||
          !isPageVisibleAndOnline() ||
          !hasLiveStaffToken()
        ) {
          return;
        }
        staffDisconnectTimer = setTimeout(() => {
          staffDisconnectTimer = null;
          if (
            instance === activeStaffSocket &&
            !instance.connected &&
            !staffOutageReported &&
            !staffAuthFailureActive &&
            isPageVisibleAndOnline() &&
            hasLiveStaffToken()
          ) {
            staffOutageReported = true;
            void reportClientError({
              kind: 'REALTIME_ERROR',
              errorCode: 'POS_SOCKET_DISCONNECTED',
              errorName: 'SocketError',
              errorMessage: 'Kết nối Realtime POS (Socket.io) bị gián đoạn quá 15 giây',
            });
          }
        }, 15_000);
      };

      instance.on('connect', () => {
        clearStaffDisconnectTimer();
        staffOutageReported = false;
        staffAuthFailureActive = false;
      });
      instance.on('connect_error', (err?: unknown) => {
        if (isStaffAuthSocketError(err)) {
          staffAuthFailureActive = true;
          clearStaffDisconnectTimer();
          return;
        }
        staffAuthFailureActive = false;
        scheduleDisconnectAlert();
      });
      instance.on('disconnect', (reason: string) => {
        if (reason === 'io client disconnect') {
          clearStaffDisconnectTimer();
          return;
        }
        scheduleDisconnectAlert();
      });

      if (typeof document !== 'undefined' && typeof window !== 'undefined') {
        const handleEnvironmentChange = () => {
          if (!isPageVisibleAndOnline()) {
            clearStaffDisconnectTimer();
            return;
          }
          if (instance === activeStaffSocket && !instance.connected) {
            scheduleDisconnectAlert();
          }
        };
        document.addEventListener('visibilitychange', handleEnvironmentChange);
        window.addEventListener('online', handleEnvironmentChange);
        window.addEventListener('offline', handleEnvironmentChange);
        staffLifecycleCleanup = () => {
          document.removeEventListener('visibilitychange', handleEnvironmentChange);
          window.removeEventListener('online', handleEnvironmentChange);
          window.removeEventListener('offline', handleEnvironmentChange);
        };
      }
    }
  } else {
    activeGuestSocket = instance;
  }

  return instance;
}

export function getPosSocket(mode?: 'staff' | 'qr_guest'): Socket | null {
  if (mode === 'staff') return activeStaffSocket;
  if (mode === 'qr_guest') return activeGuestSocket;
  return activeStaffSocket ?? activeGuestSocket;
}

export function disconnectPosSocket(mode?: 'staff' | 'qr_guest'): void {
  if (mode === 'staff') {
    clearStaffSocketMonitoring();
    if (activeStaffSocket) {
      activeStaffSocket.disconnect();
      activeStaffSocket = null;
    }
    return;
  }
  if (mode === 'qr_guest') {
    if (activeGuestSocket) {
      activeGuestSocket.disconnect();
      activeGuestSocket = null;
    }
    return;
  }
  clearStaffSocketMonitoring();
  if (activeStaffSocket) {
    activeStaffSocket.disconnect();
    activeStaffSocket = null;
  }
  if (activeGuestSocket) {
    activeGuestSocket.disconnect();
    activeGuestSocket = null;
  }
}
