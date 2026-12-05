// Post-fix regression checks. Historical characterization evidence remains unchanged.
import { SocketEvents, UserPermissionsSchema } from '@fnb/shared';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useToastStore } from '@/components/ui/toast';
import * as api from '@/lib/api-client';
import * as sockets from '@/lib/socket-client';
import { SocketProvider, usePosSocketContext } from '@/providers/socket-provider';
import { AppProvider } from '@/providers/app-provider';
import { queryClient as defaultQueryClient } from '@/providers/query-provider';
import { AUTH_SESSION_EVENT_KEY, AUTH_STORAGE_KEY, useAuthStore } from '@/stores/auth.store';

const user = { id: 10, employeeId: 10, username: 'audit-cashier', isSuperAdmin: false, permissions: UserPermissionsSchema.parse({ pos: { view: true } }) };
function token(seconds = 900): string {
  const encode = (value: object) => btoa(JSON.stringify(value)).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
  return `${encode({ alg: 'HS256' })}.${encode({ sub: 10, sid: 'audit-session', exp: Math.floor(Date.now() / 1000) + seconds })}.signature`;
}

describe('idle stability audit: transport regression', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    useAuthStore.getState().setAuth({ accessToken: token(), user });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    useAuthStore.getState().clearAuth();
  });

  it('refresh fetch is bounded for concurrent callers and retains the local session', async () => {
    const fetchSpy = vi.fn<typeof fetch>(() => new Promise<Response>(() => undefined));
    vi.stubGlobal('fetch', fetchSpy);
    const first = api.refreshAccessToken();
    const second = api.refreshAccessToken();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(await first).toBeNull();
    expect(await second).toBeNull();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    expect(useAuthStore.getState().user?.id).toBe(user.id);
  });

  it('ordinary API deadline includes a stalled response body', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, text: () => new Promise<string>(() => undefined) }));
    const pending = api.apiClient.get('/api/v1/pos/tables').catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(await pending).toMatchObject({ statusCode: 408 });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a transient proactive refresh failure is retried while active and stops on teardown', async () => {
    const socket = { connected: true, connect: vi.fn(), on: vi.fn(), off: vi.fn() };
    vi.spyOn(sockets, 'connectPosSocket').mockReturnValue(socket as never);
    vi.spyOn(sockets, 'disconnectPosSocket').mockImplementation(() => undefined);
    const refresh = vi.spyOn(api, 'refreshAccessToken').mockResolvedValue(null);
    const client = new QueryClient();
    render(<QueryClientProvider client={client}><SocketProvider><div /></SocketProvider></QueryClientProvider>);
    await act(async () => { await vi.advanceTimersByTimeAsync(13.5 * 60_000); });
    expect(refresh).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(106.5 * 60_000); });
    expect(refresh.mock.calls.length).toBeGreaterThan(1);
    expect(useAuthStore.getState().user?.id).toBe(user.id);
    cleanup();
    const calls = refresh.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(refresh).toHaveBeenCalledTimes(calls);
    client.clear();
  });

  it('refresh 503 preserves the session and a later explicit refresh can succeed', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(new Response('{}', { status: 503 })).mockResolvedValueOnce(new Response(JSON.stringify({ accessToken: token() }), { status: 200 }));
    vi.stubGlobal('fetch', fetchSpy);
    expect(await api.refreshAccessToken()).toBeNull();
    expect(useAuthStore.getState().user?.id).toBe(user.id);
    expect(await api.refreshAccessToken()).toBeTruthy();
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('socket reconnect and foreground return reconcile an active menu query after a missed event', async () => {
    useAuthStore.getState().setAccessToken(token(3 * 60 * 60));
    const handlers = new Map<string, () => void>();
    const socket = { connected: true, connect: vi.fn(), on: vi.fn((event: string, handler: () => void) => { handlers.set(event, handler); }), off: vi.fn() };
    vi.spyOn(sockets, 'connectPosSocket').mockReturnValue(socket as never);
    vi.spyOn(sockets, 'disconnectPosSocket').mockImplementation(() => undefined);
    const client = new QueryClient({ defaultOptions: defaultQueryClient.getDefaultOptions() });
    client.setQueryData(['menu-products'], ['old catalog']);
    client.setQueryData(['invoices'], ['old invoices']);
    const queryFn = vi.fn().mockResolvedValue(['new server catalog']);
    const invoicesQueryFn = vi.fn().mockResolvedValue(['fresh invoices']);
    function ActiveMenu() {
      const query = useQuery({ queryKey: ['menu-products'], queryFn });
      const invoices = useQuery({ queryKey: ['invoices'], queryFn: invoicesQueryFn });
      return <div>{JSON.stringify(query.data)}{JSON.stringify(invoices.data)}</div>;
    }
    render(<QueryClientProvider client={client}><SocketProvider><ActiveMenu /></SocketProvider></QueryClientProvider>);
    await act(async () => {
      socket.connected = false;
      handlers.get('disconnect')?.();
      await vi.advanceTimersByTimeAsync(30 * 60_000);
      socket.connected = true;
      handlers.get('connect')?.();
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('focus'));
    });
    expect(queryFn).toHaveBeenCalled();
    expect(invoicesQueryFn).toHaveBeenCalled();
    expect(client.getQueryData(['menu-products'])).toEqual(['new server catalog']);
    expect(client.getQueryData(['invoices'])).toEqual(['fresh invoices']);
    client.clear();
  });

  it('skips proactive refresh while hidden, recovers on connect_error with expired/auth message, and calls socket.connect on online when token is valid', async () => {
    const handlers = new Map<string, (arg?: unknown) => void>();
    const socket = {
      connected: false,
      connect: vi.fn(),
      on: vi.fn((event: string, handler: (arg?: unknown) => void) => {
        handlers.set(event, handler);
      }),
      off: vi.fn(),
    };
    vi.spyOn(sockets, 'connectPosSocket').mockReturnValue(socket as never);
    vi.spyOn(sockets, 'disconnectPosSocket').mockImplementation(() => undefined);
    const refreshSpy = vi.spyOn(api, 'refreshAccessToken').mockResolvedValue(token(900));

    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    const client = new QueryClient();
    render(
      <QueryClientProvider client={client}>
        <SocketProvider>
          <div />
        </SocketProvider>
      </QueryClientProvider>,
    );

    // 1. Proactive timer fires while hidden -> skips refresh, schedules 30s retry; becomes visible -> refreshes
    await act(async () => {
      await vi.advanceTimersByTimeAsync(13.5 * 60_000);
    });
    expect(refreshSpy).not.toHaveBeenCalled();

    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(refreshSpy).toHaveBeenCalledTimes(1);

    // 2. connect_error with jwt expired triggers reactive refresh and socket.connect()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(11_000);
      handlers.get('connect_error')?.(new Error('jwt expired'));
      await Promise.resolve();
    });
    expect(refreshSpy).toHaveBeenCalledTimes(2);
    expect(socket.connect).toHaveBeenCalled();

    // 3. online event with fresh long-lived token calls socket.connect() directly without extra refresh
    socket.connect.mockClear();
    useAuthStore.getState().setAccessToken(token(3600));
    await act(async () => {
      window.dispatchEvent(new Event('online'));
    });
    expect(refreshSpy).toHaveBeenCalledTimes(2);
    expect(socket.connect).toHaveBeenCalledTimes(1);
    client.clear();
  });

  it('uses identity-free events for cross-tab changes and discards the old persisted principal', async () => {
    vi.spyOn(sockets, 'connectPosSocket').mockReturnValue({ connected: false, connect: vi.fn(), on: vi.fn(), off: vi.fn() } as never);
    vi.spyOn(sockets, 'disconnectPosSocket').mockImplementation(() => undefined);
    localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify({ state: { user } }));
    const bootstrapSpy = vi.spyOn(api, 'bootstrapAuthSession')
      .mockResolvedValueOnce('tok')
      .mockImplementationOnce(async () => {
        expect(useAuthStore.getState().user).toBeNull();
        useAuthStore.getState().setAuth({ accessToken: 'server-tok', user: { ...user, id: 99, username: 'manager' } });
        return 'server-tok';
      });
    const client = new QueryClient();
    const clearSpy = vi.spyOn(client, 'clear');

    render(
      <AppProvider queryClient={client}>
        <div data-testid="app-provider-child" />
      </AppProvider>,
    );

    expect(localStorage.getItem(AUTH_STORAGE_KEY)).toBeNull();
    const signal = (value: string) => {
      localStorage.setItem(AUTH_SESSION_EVENT_KEY, value);
      window.dispatchEvent(new StorageEvent('storage', {
        key: AUTH_SESSION_EVENT_KEY, newValue: value, storageArea: localStorage,
      }));
    };
    await act(async () => signal('active:other-tab'));
    expect(clearSpy).toHaveBeenCalled();
    expect(useAuthStore.getState().user?.id).toBe(99);
    expect(bootstrapSpy).toHaveBeenCalledTimes(2);

    act(() => {
      signal('{bad');
      expect(useAuthStore.getState().user?.id).toBe(99);
      signal('signed-out:other-tab');
    });
    expect(useAuthStore.getState().user).toBeNull();
    expect(bootstrapSpy).toHaveBeenCalledTimes(2);
    client.clear();
  });

  it('handles domain invalidation events, permission/preference sync, SW table sync, guest socket, and session revocation reasons', async () => {
    const handlers = new Map<string, (payload?: unknown) => void>();
    const socket = {
      connected: true,
      connect: vi.fn(),
      on: vi.fn((ev: string, fn: (payload?: unknown) => void) => { handlers.set(ev, fn); }),
      off: vi.fn(),
    };
    const connectSpy = vi.spyOn(sockets, 'connectPosSocket').mockReturnValue(socket as never);
    vi.spyOn(sockets, 'disconnectPosSocket').mockImplementation(() => undefined);
    const swPostMessage = vi.fn();
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { controller: { postMessage: swPostMessage } },
    });

    let guestConnectFn: ((qrToken: string, orderId?: number | string | null) => unknown) | undefined;
    function Probe() {
      const ctx = usePosSocketContext();
      guestConnectFn = ctx.connectGuestSocket;
      return null;
    }

    const client = new QueryClient();
    const invSpy = vi.spyOn(client, 'invalidateQueries');
    render(
      <QueryClientProvider client={client}>
        <SocketProvider>
          <Probe />
        </SocketProvider>
      </QueryClientProvider>,
    );

    act(() => {
      handlers.get(SocketEvents.MENU_UPDATED)?.();
      handlers.get(SocketEvents.INVOICES_UPDATED)?.();
      handlers.get(SocketEvents.CASHFLOW_UPDATED)?.();
      handlers.get(SocketEvents.INVENTORY_UPDATED)?.();
      handlers.get(SocketEvents.DISCOUNTS_UPDATED)?.();
      handlers.get(SocketEvents.PAYMENT_QR_UPDATED)?.();
      handlers.get(SocketEvents.EMPLOYEES_UPDATED)?.();
      handlers.get(SocketEvents.SCHEDULE_UPDATED)?.();
      handlers.get(SocketEvents.PAYROLL_UPDATED)?.();
      handlers.get(SocketEvents.MDM_UPDATED)?.();
      handlers.get(SocketEvents.RBAC_UPDATED)?.();
      handlers.get(SocketEvents.STORE_SETTINGS_UPDATED)?.();
      handlers.get(SocketEvents.TABLE_GRID_SYNC)?.({ orderId: 42, status: 'PAID' });
      const nowIso = new Date().toISOString();
      handlers.get(SocketEvents.PERMISSIONS_UPDATED)?.({ userId: 999, permissions: UserPermissionsSchema.parse({}), updatedAt: nowIso });
      handlers.get(SocketEvents.PERMISSIONS_UPDATED)?.({ userId: user.id, permissions: UserPermissionsSchema.parse({ pos: { view: true, create: true } }), updatedAt: nowIso });
      handlers.get(SocketEvents.ACCOUNT_PREFERENCES_UPDATED)?.({ userId: user.id, uiPreferences: { theme: 'dark' }, updatedAt: nowIso });
    });

    expect(invSpy).toHaveBeenCalledWith({ queryKey: ['menu-products'] });
    expect(invSpy).toHaveBeenCalledWith({ queryKey: ['invoices'] });
    expect(invSpy).toHaveBeenCalledWith({ queryKey: ['audit-logs', 'INVOICES'] });
    expect(invSpy).toHaveBeenCalledWith({ queryKey: ['cashflow'] });
    expect(invSpy).toHaveBeenCalledWith({ queryKey: ['inventory-imports'] });
    expect(invSpy).toHaveBeenCalledWith({ queryKey: ['discounts'] });
    expect(invSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        predicate: expect.any(Function),
      }),
    );
    const discountPredicateCall = invSpy.mock.calls.find(
      ([arg]) => typeof (arg as { predicate?: unknown })?.predicate === 'function',
    );
    const discountPredicate = (
      discountPredicateCall?.[0] as unknown as { predicate: (q: { queryKey: unknown[] }) => boolean }
    ).predicate;
    expect(discountPredicate({ queryKey: ['pos', 'order', 55, 'applicable-discounts'] })).toBe(true);
    expect(discountPredicate({ queryKey: ['pos', 'table-grid'] })).toBe(false);
    expect(invSpy).toHaveBeenCalledWith({ queryKey: ['payment-qr'] });
    expect(invSpy).toHaveBeenCalledWith({ queryKey: ['employees'] });
    expect(invSpy).toHaveBeenCalledWith({ queryKey: ['schedules'] });
    expect(invSpy).toHaveBeenCalledWith({ queryKey: ['payroll'] });
    expect(invSpy).toHaveBeenCalledWith({ queryKey: ['mdm'] });
    expect(invSpy).toHaveBeenCalledWith({ queryKey: ['audit-logs', 'MDM'] });
    expect(invSpy).toHaveBeenCalledWith({ queryKey: ['users'] });
    expect(invSpy).toHaveBeenCalledWith({ queryKey: ['rbac-employee-candidates'] });
    expect(invSpy).toHaveBeenCalledWith({ queryKey: ['user-session-history'] });
    expect(invSpy).toHaveBeenCalledWith({ queryKey: ['audit-logs', 'RBAC'] });
    expect(swPostMessage).toHaveBeenCalledWith({ type: 'POS_CLOSE_ORDER_NOTIFICATIONS', orderId: 42 });
    expect(useAuthStore.getState().user?.permissions.pos.create).toBe(true);

    guestConnectFn?.('qr-tok-1', 77);
    expect(connectSpy).toHaveBeenCalledWith({ mode: 'qr_guest', qrToken: 'qr-tok-1', orderId: 77 });

    // Revocation variants: LOGGED_OUT -> SESSION_EXPIRED, NEW_LOGIN -> SESSION_REPLACED
    act(() => {
      handlers.get(SocketEvents.SESSION_REVOKED)?.({
        reason: 'LOGGED_OUT',
        sessionId: 'audit-session',
        at: new Date().toISOString(),
      });
    });
    expect(useAuthStore.getState().authNotice).toBe('SESSION_EXPIRED');

    useAuthStore.getState().setAuth({ accessToken: token(), user });
    await act(async () => { await Promise.resolve(); });
    act(() => {
      handlers.get(SocketEvents.SESSION_REVOKED)?.({
        reason: 'NEW_LOGIN',
        sessionId: 'audit-session',
        at: new Date().toISOString(),
      });
    });
    expect(useAuthStore.getState().authNotice).toBe('SESSION_REPLACED');
    expect(useToastStore.getState().toasts.length).toBeGreaterThan(0);
    client.clear();
  });
});
