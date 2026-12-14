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

function clearStaffDisconnectTimer(): void {
  if (staffDisconnectTimer !== null) {
    clearTimeout(staffDisconnectTimer);
    staffDisconnectTimer = null;
  }
}

export function connectPosSocket(authConfig: SocketAuthMode): Socket {
  if (authConfig.mode === 'staff') {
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
      const scheduleDisconnectAlert = () => {
        if (staffDisconnectTimer !== null) return;
        staffDisconnectTimer = setTimeout(() => {
          staffDisconnectTimer = null;
          if (!instance.connected) {
            void reportClientError({
              kind: 'REALTIME_ERROR',
              errorCode: 'POS_SOCKET_DISCONNECTED',
              errorName: 'SocketError',
              errorMessage: 'Kết nối Realtime POS (Socket.io) bị gián đoạn quá 15 giây',
            });
          }
        }, 15_000);
      };
      instance.on('connect', () => clearStaffDisconnectTimer());
      instance.on('connect_error', () => scheduleDisconnectAlert());
      instance.on('disconnect', (reason: string) => {
        if (reason === 'io client disconnect') {
          clearStaffDisconnectTimer();
          return;
        }
        scheduleDisconnectAlert();
      });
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
    clearStaffDisconnectTimer();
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
  clearStaffDisconnectTimer();
  if (activeStaffSocket) {
    activeStaffSocket.disconnect();
    activeStaffSocket = null;
  }
  if (activeGuestSocket) {
    activeGuestSocket.disconnect();
    activeGuestSocket = null;
  }
}
