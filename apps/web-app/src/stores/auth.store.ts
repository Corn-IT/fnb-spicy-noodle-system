import { type SessionRevokeReason, type UserPermissions } from '@fnb/shared';
import { create } from 'zustand';

export const AUTH_STORAGE_KEY = 'fnb-auth' as const;
export const AUTH_SESSION_EVENT_KEY = 'fnb-auth-session-event' as const;
export type AuthSessionEvent = 'active' | 'signed-out';

async function closePreviousPosNotifications(): Promise<void> {
  const endedAt = Date.now();
  try {
    const registration = await globalThis.navigator?.serviceWorker?.getRegistration('/');
    for (const notification of (await registration?.getNotifications?.()) ?? []) {
      const shownAt: unknown = notification.data?.posShownAt;
      if (typeof shownAt !== 'number' || shownAt <= endedAt) notification.close();
    }
  } catch {
    // Notification APIs may be unavailable on this device. Always finish signing out.
  }
}

export function parseAuthSessionEvent(value: string | null): AuthSessionEvent | undefined {
  const match = /^(active|signed-out):[a-z0-9-]+$/.exec(value ?? '');
  return match?.[1] as AuthSessionEvent | undefined;
}

export function getBrowserSessionMarker(): string | null {
  try {
    return localStorage.getItem(AUTH_SESSION_EVENT_KEY);
  } catch {
    return null;
  }
}

export function isBrowserSignedOut(): boolean {
  return parseAuthSessionEvent(getBrowserSessionMarker()) === 'signed-out';
}

export function publishAuthSessionEvent(event: AuthSessionEvent): void {
  try {
    localStorage.removeItem(AUTH_STORAGE_KEY);
    const nonce = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    const marker = `${event}:${nonce}`;
    localStorage.setItem(AUTH_SESSION_EVENT_KEY, marker);
    useAuthStore.setState({ browserSessionMarker: marker });
  } catch {
    // The server cookie still controls authentication if storage is unavailable.
  }
}

export interface AuthenticatedUser {
  id: number;
  employeeId: number;
  username: string;
  fullName?: string;
  avatarUrl?: string | null;
  isSuperAdmin: boolean;
  isSystemAccount?: boolean;
  permissions: UserPermissions;
}

export type AuthNoticeReason =
  | 'SESSION_EXPIRED'
  | 'SESSION_REPLACED'
  | 'SESSION_REVOKED'
  | 'UNAUTHENTICATED';

export interface AuthNoticeMeta {
  reason?: SessionRevokeReason;
  at?: string | null;
}

interface AuthState {
  sessionRevision: number;
  browserSessionMarker: string | null;
  accessToken: string | null;
  user: AuthenticatedUser | null;
  authNotice: AuthNoticeReason | null;
  authNoticeMeta: AuthNoticeMeta | null;
  setAuth: (payload: { accessToken: string; user: AuthenticatedUser }, options?: { credentialLogin?: boolean }) => void;
  setAccessToken: (accessToken: string) => void;
  updateUser: (partial: Partial<AuthenticatedUser>) => void;
  clearAuth: (reason?: AuthNoticeReason | null, meta?: AuthNoticeMeta | null, options?: { syncFromPeer?: boolean }) => void;
  clearAuthNotice: () => void;
}

export const useAuthStore = create<AuthState>()((set, get) => ({
  sessionRevision: 0,
  browserSessionMarker: null,
  accessToken: null,
  user: null,
  authNotice: null,
  authNoticeMeta: null,
  setAuth: ({ accessToken, user }, options) => {
    const previousUser = get().user;
    if (options?.credentialLogin || (previousUser && previousUser.id !== user.id)) {
      void closePreviousPosNotifications();
    }
    set((state) => ({ accessToken, user, authNotice: null, authNoticeMeta: null,
      sessionRevision: state.sessionRevision + 1, browserSessionMarker: getBrowserSessionMarker() }));
  },
  setAccessToken: (accessToken) => set({ accessToken }),
  updateUser: (partial) =>
    set((state) => ({
      user: state.user ? { ...state.user, ...partial } : null,
    })),
  clearAuth: (reason = null, meta = null, options) => {
    // The originating tab handles cleanup before a sleeping peer can process the change.
    if (!options?.syncFromPeer && get().user) void closePreviousPosNotifications();
    set((state) => ({ accessToken: null, user: null, authNotice: reason, authNoticeMeta: meta,
      sessionRevision: state.sessionRevision + 1, browserSessionMarker: getBrowserSessionMarker() }));
  },
  clearAuthNotice: () => set({ authNotice: null, authNoticeMeta: null }),
}));
