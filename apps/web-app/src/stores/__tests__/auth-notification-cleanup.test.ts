import { UserPermissionsSchema } from '@fnb/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { type AuthenticatedUser, useAuthStore } from '@/stores/auth.store';

const now = 1_800_000_000_000;
const account = (id: number): AuthenticatedUser => ({
  id, employeeId: id, username: `staff-${id}`, isSuperAdmin: false,
  permissions: UserPermissionsSchema.parse({}),
});

describe('POS notifications at an authentication boundary', () => {
  const getNotifications = vi.fn();
  const getRegistration = vi.fn();

  beforeEach(() => {
    useAuthStore.setState(useAuthStore.getInitialState());
    vi.spyOn(Date, 'now').mockReturnValue(now);
    getNotifications.mockReset().mockResolvedValue([]);
    getRegistration.mockReset().mockResolvedValue({ getNotifications });
    vi.stubGlobal('navigator', { serviceWorker: { getRegistration } });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('closes existing alerts on revocation and preserves alerts shown after it', async () => {
    const legacy = { close: vi.fn() };
    const old = { data: { posShownAt: now - 10 }, close: vi.fn() };
    const newSession = { data: { posShownAt: now + 10 }, close: vi.fn() };
    getNotifications.mockResolvedValue([legacy, old, newSession]);
    useAuthStore.getState().setAuth({ accessToken: 'first', user: account(1) });
    useAuthStore.getState().clearAuth('SESSION_REVOKED');
    expect(useAuthStore.getState().user).toBeNull();
    useAuthStore.getState().setAuth({ accessToken: 'second', user: account(2) });
    await vi.waitFor(() => expect(old.close).toHaveBeenCalledOnce());
    expect(getRegistration).toHaveBeenCalledExactlyOnceWith('/');
    expect(legacy.close).toHaveBeenCalledOnce();
    expect(newSession.close).not.toHaveBeenCalled();
    expect(useAuthStore.getState().user?.id).toBe(2);
  });

  it('cleans up on direct account replacement while preserving alerts during token refresh', async () => {
    useAuthStore.getState().setAuth({ accessToken: 'first', user: account(1) });
    useAuthStore.getState().setAccessToken('refreshed');
    useAuthStore.getState().setAuth({ accessToken: 'restored', user: account(1) });
    expect(getRegistration).not.toHaveBeenCalled();
    useAuthStore.getState().setAuth({ accessToken: 'second', user: account(2) });
    await vi.waitFor(() => expect(getNotifications).toHaveBeenCalledOnce());
  });

  it('still signs out when notifications are unavailable', async () => {
    getRegistration.mockRejectedValue(new Error('Notifications unavailable'));
    useAuthStore.getState().setAuth({ accessToken: 'first', user: account(1) });
    useAuthStore.getState().clearAuth();
    await vi.waitFor(() => expect(getRegistration).toHaveBeenCalledOnce());
    expect(useAuthStore.getState().accessToken).toBeNull();
  });

  it('cleans up on credential login with no previous account in memory', async () => {
    const close = vi.fn();
    getNotifications.mockResolvedValue([{ close }]);
    useAuthStore.getState().setAuth({ accessToken: 'next', user: account(2) }, { credentialLogin: true });
    await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
  });

  it('lets the originating tab handle notification cleanup', () => {
    useAuthStore.getState().setAuth({ accessToken: 'first', user: account(1) });
    useAuthStore.getState().clearAuth(null, null, { syncFromPeer: true });
    expect(useAuthStore.getState().user).toBeNull();
    expect(getRegistration).not.toHaveBeenCalled();
  });
});
