import { SocketEvents, UserPermissionsSchema, type PosTableGridResponse } from '@fnb/shared';
import { QueryClient } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  AppShell,
  buildOrderAlertDedupKey,
  resetAppShellOrderAlertDedupForTesting,
  shouldEmitDeduplicatedOrderAlert,
} from '@/components/layout/app-shell';
import { usePosCashierSocket } from '@/features/pos-counter/hooks/use-pos-cashier-socket';
import { useToastStore } from '@/components/ui/toast';
import { apiClient, notifyServerReachable } from '@/lib/api-client';
import {
  resetAppVersionSyncForTests,
  setAppReloadHandlerForTests,
  setCurrentAppEntryHashForTests,
} from '@/lib/app-version-sync';
import * as qrVoiceAnnouncer from '@/lib/qr-voice-announcer';
import { QueryProvider } from '@/providers/query-provider';
import { useAuthStore } from '@/stores/auth.store';

type SocketHandler = (payload: unknown) => void;
class FakeShellSocket {
  public connected = true;
  private handlers = new Map<string, Set<SocketHandler>>();
  on(event: string, fn: SocketHandler) {
    if (!this.handlers.has(event)) this.handlers.set(event, new Set());
    this.handlers.get(event)!.add(fn);
    return this;
  }
  off(event: string, fn?: SocketHandler) {
    if (!fn) this.handlers.delete(event);
    else this.handlers.get(event)?.delete(fn);
    return this;
  }
  emitFromServer(event: string, payload: unknown) {
    for (const fn of this.handlers.get(event) ?? []) {
      fn(payload);
    }
  }
}

let activeMockSocket: FakeShellSocket | null = null;

vi.mock('@/providers/socket-provider', () => ({
  SocketProvider: ({ children }: { children: React.ReactNode }) => children,
  usePosSocketContext: () => ({
    socket: activeMockSocket,
    isConnected: Boolean(activeMockSocket?.connected),
    connectGuestSocket: vi.fn(),
  }),
}));

describe('AppShell global QR overdue warning banner & reminder monitor', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    activeMockSocket = null;
    resetAppVersionSyncForTests();
    resetAppShellOrderAlertDedupForTesting();
    useToastStore.getState().clearToasts();
    useAuthStore.getState().setAuth({
      accessToken: 'cashier-tok',
      user: {
        id: 2,
        employeeId: 12,
        username: 'cashier01',
        fullName: 'Thu ngân',
        isSuperAdmin: false,
        permissions: UserPermissionsSchema.parse({
          pos: { view: true },
          invoices: { view: true },
        }),
      },
    });
  });

  afterEach(() => {
    cleanup();
    useAuthStore.getState().clearAuth();
    resetAppVersionSyncForTests();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
  });

  it('shows red overdue banner on non-POS routes, fires voice reminder at >= 5m, and navigates to /pos on click', async () => {
    const enqueueSpy = vi
      .spyOn(qrVoiceAnnouncer, 'enqueueQrVoiceAlert')
      .mockResolvedValue(undefined);
    const sixMinsAgo = new Date(Date.now() - 6 * 60_000).toISOString();
    const gridPayload: PosTableGridResponse = {
      tables: [
        {
          id: 5,
          name: 'Bàn 05',
          status: 'PENDING',
          activeOrderId: 505,
          activeOrder: {
            orderId: 505,
            orderCode: 'HD-505',
            orderType: 'DINE_IN',
            tableId: 5,
            tableLabel: 'Bàn 05',
            takeawayNumber: null,
            status: 'PENDING',
            totalAmount: 55000,
            createdAt: sixMinsAgo,
            pendingQrSince: sixMinsAgo,
            pendingQrKind: 'NEW',
          },
        },
      ],
      takeaways: [],
    };

    vi.spyOn(apiClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/api/v1/pos/tables') return gridPayload;
      throw new Error(`Unexpected GET ${url}`);
    });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryProvider client={queryClient}>
        <MemoryRouter initialEntries={['/invoices']}>
          <Routes>
            <Route element={<AppShell />}>
              <Route path="/invoices" element={<div data-testid="mock-invoices-view">Invoices</div>} />
              <Route path="/pos" element={<div data-testid="mock-pos-view">POS View</div>} />
            </Route>
          </Routes>
        </MemoryRouter>
      </QueryProvider>,
    );

    const banner = await screen.findByTestId('global-overdue-qr-banner');
    expect(banner).toHaveTextContent('Bàn 05');

    await waitFor(() => {
      expect(enqueueSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          tableLabel: 'Bàn 05',
          kind: 'NEW',
          isReminder: true,
        }),
      );
    });

    fireEvent.click(banner);
    expect(await screen.findByTestId('mock-pos-view')).toBeInTheDocument();
    expect(screen.queryByTestId('global-overdue-qr-banner')).not.toBeInTheDocument();
  });

  it('plays socket alerts across routes and reads current QR data from the API after a worker signal', async () => {
    activeMockSocket = new FakeShellSocket();
    const enqueueSpy = vi
      .spyOn(qrVoiceAnnouncer, 'enqueueQrVoiceAlert')
      .mockResolvedValue(undefined);

    let grid: PosTableGridResponse = { tables: [], takeaways: [] };
    const getSpy = vi.spyOn(apiClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/api/v1/pos/tables') return grid;
      throw new Error(`Unexpected GET ${url}`);
    });

    const swListeners = new Set<(event: MessageEvent) => void>();
    const controller = { postMessage: vi.fn() };
    Object.defineProperty(window.navigator, 'serviceWorker', {
      configurable: true,
      value: {
        controller,
        getRegistration: vi.fn(async () => null),
        addEventListener: vi.fn((type: string, fn: (event: MessageEvent) => void) => {
          if (type === 'message') swListeners.add(fn);
        }),
        removeEventListener: vi.fn((type: string, fn: (event: MessageEvent) => void) => {
          if (type === 'message') swListeners.delete(fn);
        }),
      },
    });

    function NavProbe({ label }: { label: string }) {
      const nav = useNavigate();
      return (
        <div>
          <span data-testid="active-route-label">{label}</span>
          <button type="button" data-testid="go-invoices" onClick={() => nav('/invoices')}>
            Invoices
          </button>
          <button type="button" data-testid="go-menu" onClick={() => nav('/menu')}>
            Menu
          </button>
          <button type="button" data-testid="go-pos" onClick={() => nav('/pos')}>
            POS
          </button>
          <button type="button" data-testid="go-guest" onClick={() => nav('/q/fixture')}>
            Guest
          </button>
        </div>
      );
    }

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryProvider client={queryClient}>
        <MemoryRouter initialEntries={['/pos']}>
          <Routes>
            <Route element={<AppShell />}>
              <Route path="/pos" element={<NavProbe label="POS" />} />
              <Route path="/invoices" element={<NavProbe label="INVOICES" />} />
              <Route path="/menu" element={<NavProbe label="MENU" />} />
            </Route>
            <Route path="/q/:token" element={<NavProbe label="GUEST" />} />
          </Routes>
        </MemoryRouter>
      </QueryProvider>,
    );

    expect(await screen.findByTestId('active-route-label')).toHaveTextContent('POS');

    // 1. Navigate away from /pos to /invoices -> ORDER_QR_NEW arrives at t=0
    fireEvent.click(screen.getByTestId('go-invoices'));
    expect(await screen.findByTestId('active-route-label')).toHaveTextContent('INVOICES');

    act(() => {
      activeMockSocket!.emitFromServer(SocketEvents.ORDER_QR_NEW, {
        orderId: 301,
        tableLabel: 'Bàn 03',
      });
    });

    expect(enqueueSpy).toHaveBeenCalledWith({
      tableLabel: 'Bàn 03',
      kind: 'NEW',
    });
    expect(
      useToastStore.getState().toasts.some((t) => /Bàn 03/i.test(`${t.title} ${t.description ?? ''}`)),
    ).toBe(true);

    // 2. Navigate to /menu -> ORDER_QR_ADDON arrives at t=0
    fireEvent.click(screen.getByTestId('go-menu'));
    expect(await screen.findByTestId('active-route-label')).toHaveTextContent('MENU');

    act(() => {
      activeMockSocket!.emitFromServer(SocketEvents.ORDER_QR_ADDON, {
        orderId: 301,
        tableLabel: 'Bàn 03',
        batchNo: 2,
      });
    });

    expect(enqueueSpy).toHaveBeenCalledWith({
      tableLabel: 'Bàn 03',
      kind: 'ADDON',
      batchNo: 2,
    });

    const setPending = (id: number, label: string, createdAt: string) => {
      grid = {
        tables: [{ id, name: label, status: 'PENDING', activeOrderId: id, activeOrder: {
          orderId: id, orderCode: `HD-${id}`, orderType: 'DINE_IN', tableId: id, tableLabel: label,
          takeawayNumber: null, status: 'PENDING', totalAmount: 5_000, createdAt,
          pendingQrSince: createdAt, pendingQrKind: 'NEW',
        } }],
        takeaways: [],
      };
    };
    const reply = { postMessage: vi.fn(), close: vi.fn() };
    const sendSignal = (source: object = controller) => {
      for (const listener of swListeners) {
        listener({ source, ports: [reply], data: { type: 'POS_PUSH_REFRESH' } } as unknown as MessageEvent);
      }
    };
    expect(controller.postMessage).toHaveBeenCalledWith({ type: 'POS_ALERTS_REGISTER', token: 'cashier-tok' });
    setPending(808, 'Bàn 08', new Date().toISOString());
    const callsBeforeSignal = getSpy.mock.calls.length;
    await act(async () => { sendSignal({}); });
    expect(getSpy).toHaveBeenCalledTimes(callsBeforeSignal);
    await act(async () => { sendSignal(); });

    await waitFor(() => expect(enqueueSpy).toHaveBeenCalledWith(expect.objectContaining({
      tableLabel: 'Bàn 08',
      kind: 'NEW',
    })));
    expect(reply.postMessage).not.toHaveBeenCalled();
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    vi.spyOn(qrVoiceAnnouncer, 'isQrVoiceAlertEnabled').mockReturnValue(true);
    vi.spyOn(qrVoiceAnnouncer, 'getQrAudioUnlockState').mockReturnValue('unlocked');
    act(() => enqueueSpy.mock.lastCall?.[0].onAudioStarted?.());
    expect(reply.postMessage).toHaveBeenCalledWith({ handledByAudio: true });

    enqueueSpy.mockClear();
    setPending(909, 'Bàn 09', new Date(Date.now() - 60_000).toISOString());
    await act(async () => { sendSignal(); });
    await waitFor(() => expect(reply.postMessage).toHaveBeenCalledTimes(2));
    expect(enqueueSpy).not.toHaveBeenCalled();
    expect(
      useToastStore.getState().toasts.some((t) => /Bàn 08/i.test(`${t.title} ${t.description ?? ''}`)),
    ).toBe(true);

    // The earliest pending QR time still drives reminders. A new QR batch on the same
    // order has its own current alert, even while the earlier batch is unprinted.
    const addonOrder = { ...grid.tables[0]!.activeOrder!, status: 'SERVING' as const,
      pendingQrKind: 'ADDON' as const, latestQrAddon: { batchNo: 4, since: new Date().toISOString() } };
    grid.tables = [{ ...grid.tables[0]!, status: 'OCCUPIED', activeOrder: addonOrder }];
    await act(async () => { sendSignal(); });
    expect(enqueueSpy).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'ADDON', batchNo: 4 }));
    grid.tables = [{ ...grid.tables[0]!, activeOrder: {
      ...addonOrder, latestQrAddon: { batchNo: 5, since: new Date().toISOString() },
    } }];
    await act(async () => { sendSignal(); });
    expect(enqueueSpy).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'ADDON', batchNo: 5 }));
    enqueueSpy.mockClear();

    let completeGuestRead!: (value: PosTableGridResponse) => void;
    const readBeforeGuest = getSpy.mock.calls.length;
    getSpy.mockImplementationOnce(() => new Promise((resolve) => { completeGuestRead = resolve; }));
    await act(async () => { sendSignal(); });
    await waitFor(() => expect(getSpy).toHaveBeenCalledTimes(readBeforeGuest + 1));
    fireEvent.click(screen.getByTestId('go-guest'));
    expect(await screen.findByTestId('active-route-label')).toHaveTextContent('GUEST');
    expect(useAuthStore.getState().accessToken).toBe('cashier-tok');
    setPending(911, 'Bàn 11', new Date().toISOString());
    await act(async () => { completeGuestRead(grid); });
    expect(enqueueSpy).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('go-menu'));
    expect(await screen.findByTestId('active-route-label')).toHaveTextContent('MENU');

    const readBeforeLogout = getSpy.mock.calls.length;
    let completeGridRead!: (value: PosTableGridResponse) => void;
    getSpy.mockImplementationOnce(() => new Promise((resolve) => { completeGridRead = resolve; }));
    await act(async () => { sendSignal(); });
    await waitFor(() => expect(getSpy).toHaveBeenCalledTimes(readBeforeLogout + 1));
    act(() => useAuthStore.getState().clearAuth());
    expect(controller.postMessage).toHaveBeenCalledWith({ type: 'POS_ALERTS_UNREGISTER' });
    setPending(910, 'Bàn 10', new Date().toISOString());
    await act(async () => { completeGridRead(grid); });
    await waitFor(() => expect(reply.postMessage).toHaveBeenLastCalledWith({ handledByAudio: false }));
    expect(enqueueSpy).not.toHaveBeenCalled();
    const afterLogout = getSpy.mock.calls.length;
    await act(async () => { sendSignal(); });
    expect(getSpy).toHaveBeenCalledTimes(afterLogout);
  });

  it('on wake-up after >=20s hidden: stays silent if all orders were handled, reads single order for 1 pending, reads ONE grouped announcement for >=2 pending (including overdue), and stays silent if hidden <20s', async () => {
    activeMockSocket = new FakeShellSocket();
    const enqueueSpy = vi
      .spyOn(qrVoiceAnnouncer, 'enqueueQrVoiceAlert')
      .mockResolvedValue(undefined);

    let currentGrid: PosTableGridResponse = { tables: [], takeaways: [] };
    vi.spyOn(apiClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/api/v1/pos/tables') return currentGrid;
      throw new Error(`Unexpected GET ${url}`);
    });

    let fakeNow = Date.parse('2026-11-25T12:00:00.000Z');
    const dateNowSpy = vi.spyOn(Date, 'now').mockImplementation(() => fakeNow);

    const setVisibility = (state: 'visible' | 'hidden') => {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        value: state,
      });
      act(() => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
    };

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryProvider client={queryClient}>
        <MemoryRouter initialEntries={['/pos']}>
          <Routes>
            <Route element={<AppShell />}>
              <Route path="/pos" element={<div data-testid="mock-pos-view">POS</div>} />
            </Route>
          </Routes>
        </MemoryRouter>
      </QueryProvider>,
    );

    expect(await screen.findByTestId('mock-pos-view')).toBeInTheDocument();
    enqueueSpy.mockClear();

    // Case 1: Tab hidden for 3 minutes, orders were already confirmed/printed -> grid has 0 pending -> MUST stay silent
    setVisibility('hidden');
    fakeNow += 3 * 60_000;
    currentGrid = { tables: [], takeaways: [] };
    setVisibility('visible');
    await waitFor(() => {
      expect(apiClient.get).toHaveBeenCalledWith('/api/v1/pos/tables', {
        headers: { 'x-pos-push-alert-state': '1' },
      });
    });
    expect(enqueueSpy).not.toHaveBeenCalled();

    // Case 2: Tab hidden for only 10s (< 20s) with 1 pending -> wake catch-up skipped (live socket handles it)
    const freshIso = new Date(fakeNow - 5_000).toISOString();
    currentGrid = {
      tables: [
        {
          id: 4,
          name: 'Bàn 04',
          status: 'PENDING',
          activeOrderId: 401,
          activeOrder: {
            orderId: 401,
            orderCode: 'HD-401',
            orderType: 'DINE_IN',
            tableId: 4,
            tableLabel: 'Bàn 04',
            takeawayNumber: null,
            status: 'PENDING',
            totalAmount: 55000,
            createdAt: freshIso,
            pendingQrSince: freshIso,
            pendingQrKind: 'NEW',
          },
        },
      ],
      takeaways: [],
    };
    setVisibility('hidden');
    fakeNow += 10_000;
    setVisibility('visible');
    await new Promise((r) => setTimeout(r, 30));
    expect(enqueueSpy).not.toHaveBeenCalled();

    // Case 3: Tab hidden for 25s (>= 20s) with 1 pending -> reads single order announcement
    setVisibility('hidden');
    fakeNow += 25_000;
    setVisibility('visible');
    await waitFor(() => {
      expect(enqueueSpy).toHaveBeenCalledWith({
        tableLabel: 'Bàn 04',
        kind: 'NEW',
        orderCode: 'HD-401',
      });
    });

    // Case 4: Tab hidden for 6 minutes with 2 pending orders (1 fresh + 1 overdue >5m) -> reads ONE grouped announcement covering both
    enqueueSpy.mockClear();
    const overdueIso = new Date(fakeNow - 6 * 60_000).toISOString();
    const recentIso = new Date(fakeNow - 60_000).toISOString();
    currentGrid = {
      tables: [
        {
          id: 5,
          name: 'Bàn 05',
          status: 'PENDING',
          activeOrderId: 501,
          activeOrder: {
            orderId: 501,
            orderCode: 'HD-501',
            orderType: 'DINE_IN',
            tableId: 5,
            tableLabel: 'Bàn 05',
            takeawayNumber: null,
            status: 'PENDING',
            totalAmount: 65000,
            createdAt: overdueIso,
            pendingQrSince: overdueIso,
            pendingQrKind: 'NEW',
          },
        },
        {
          id: 8,
          name: 'Bàn 08',
          status: 'OCCUPIED',
          activeOrderId: 801,
          activeOrder: {
            orderId: 801,
            orderCode: 'HD-801',
            orderType: 'DINE_IN',
            tableId: 8,
            tableLabel: 'Bàn 08',
            takeawayNumber: null,
            status: 'SERVING',
            totalAmount: 90000,
            createdAt: overdueIso,
            hasUnprintedAddon: true,
            unprintedAddonBatchNo: 2,
            pendingQrSince: recentIso,
            pendingQrKind: 'ADDON',
          },
        },
      ],
      takeaways: [],
    };
    setVisibility('hidden');
    fakeNow += 6 * 60_000;
    setVisibility('visible');
    await waitFor(() => {
      expect(enqueueSpy).toHaveBeenCalledWith({
        tableLabel: 'Bàn 05, Bàn 08',
        kind: 'NEW',
        isReminder: true,
        reminderTables: [
          { tableLabel: 'Bàn 05', kind: 'NEW' },
          { tableLabel: 'Bàn 08', kind: 'ADDON' },
        ],
      });
    });

    dateNowSpy.mockRestore();
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'visible',
    });
  });

  it('displays offline network banner when window goes offline and hides it on online recovery', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValue({ tables: [], takeaways: [] });

    render(
      <QueryProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/dashboard']}>
          <Routes>
            <Route element={<AppShell />}>
              <Route path="/dashboard" element={<div data-testid="dash-body">Dashboard</div>} />
            </Route>
          </Routes>
        </MemoryRouter>
      </QueryProvider>,
    );

    expect(screen.getByTestId('dash-body')).toBeInTheDocument();
    expect(screen.queryByTestId('network-offline-banner')).not.toBeInTheDocument();

    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    expect(await screen.findByTestId('network-offline-banner')).toBeInTheDocument();

    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    await waitFor(() => {
      expect(screen.queryByTestId('network-offline-banner')).not.toBeInTheDocument();
    });
  });

  it('shows socket disconnect banner, handles qr:auto_cancelled toast on non-POS routes, and prunes dedup cache > 100 entries', async () => {
    activeMockSocket = new FakeShellSocket();
    vi.spyOn(qrVoiceAnnouncer, 'enqueueQrVoiceAlert').mockResolvedValue(undefined);
    vi.spyOn(apiClient, 'get').mockResolvedValue({ tables: [], takeaways: [] });

    render(
      <QueryProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/invoices']}>
          <Routes>
            <Route element={<AppShell />}>
              <Route path="/invoices" element={<div data-testid="mock-inv">Invoices</div>} />
            </Route>
          </Routes>
        </MemoryRouter>
      </QueryProvider>,
    );

    expect(await screen.findByTestId('mock-inv')).toBeInTheDocument();

    act(() => {
      activeMockSocket!.connected = false;
      activeMockSocket!.emitFromServer('disconnect', 'transport close');
    });
    expect(await screen.findByTestId('network-offline-banner')).toHaveTextContent('Kết nối thời gian thực đang gián đoạn');

    act(() => {
      activeMockSocket!.connected = true;
      activeMockSocket!.emitFromServer('connect', undefined);
    });
    await waitFor(() => {
      expect(screen.queryByTestId('network-offline-banner')).not.toBeInTheDocument();
    });

    act(() => {
      activeMockSocket!.emitFromServer(SocketEvents.ORDER_QR_AUTO_CANCELLED, {
        orderId: 91,
        orderCode: 'HD-091',
        tableId: 4,
        tableLabel: 'Bàn 04',
        kind: 'NEW',
        cancelledItemCount: 2,
        autoCancelMinutes: 15,
        cancelledAt: new Date().toISOString(),
        reason: 'Quá 15 phút chưa xác nhận',
      });
    });
    await waitFor(() => {
      expect(useToastStore.getState().toasts.some((t) => `${t.title} ${t.description ?? ''}`.includes('Bàn 04'))).toBe(true);
    });

    // Dedup helper prunes stale entries past 100 items cleanly
    for (let i = 0; i < 105; i += 1) {
      expect(shouldEmitDeduplicatedOrderAlert(`NEW:ban-${i}:1`)).toBe(true);
    }
    expect(shouldEmitDeduplicatedOrderAlert('NEW:ban-0:1')).toBe(false);

    // Click mobile menu drawer trigger
    const menuBtn = screen.getByTestId('navbar-mobile-menu-trigger');
    fireEvent.click(menuBtn);
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });

  it('emits only ONE toast (zero double toast) when both AppShell and usePosCashierSocket receive ORDER_QR_NEW / QUEUED / ORDER_QR_ADDON', async () => {
    activeMockSocket = new FakeShellSocket();
    vi.spyOn(qrVoiceAnnouncer, 'enqueueQrVoiceAlert').mockResolvedValue(undefined);
    vi.spyOn(apiClient, 'get').mockResolvedValue({ tables: [], takeaways: [] });

    function PosRouteWithCashierSocket() {
      usePosCashierSocket();
      return <div data-testid="pos-route-active">POS</div>;
    }

    render(
      <QueryProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/pos']}>
          <Routes>
            <Route element={<AppShell />}>
              <Route path="/pos" element={<PosRouteWithCashierSocket />} />
            </Route>
          </Routes>
        </MemoryRouter>
      </QueryProvider>,
    );

    expect(await screen.findByTestId('pos-route-active')).toBeInTheDocument();
    useToastStore.setState({ toasts: [] });

    expect(
      buildOrderAlertDedupKey({ kind: 'NEW', tableLabel: 'Bàn 03', orderId: 401 }),
    ).toBe('NEW:bàn 03:401');

    act(() => {
      activeMockSocket!.emitFromServer(SocketEvents.ORDER_QR_NEW, {
        orderId: 401,
        orderCode: 'HD-401',
        tableLabel: 'Bàn 03',
      });
    });

    await waitFor(() => {
      expect(
        useToastStore.getState().toasts.filter((t) => `${t.title}`.includes('Bàn 03')),
      ).toHaveLength(1);
    });

    useToastStore.setState({ toasts: [] });
    act(() => {
      activeMockSocket!.emitFromServer(SocketEvents.ORDER_QR_NEW, {
        orderId: 402,
        orderCode: 'HD-402',
        tableLabel: 'Bàn 05',
        tableSeatState: 'QUEUED',
      });
    });

    await waitFor(() => {
      expect(
        useToastStore.getState().toasts.filter((t) => `${t.title}`.includes('Bàn 05')),
      ).toHaveLength(1);
    });
  });

  it('clears VPN false-offline banner when API becomes reachable or Socket connects', async () => {
    activeMockSocket = new FakeShellSocket();
    activeMockSocket.connected = false;
    vi.spyOn(apiClient, 'get').mockResolvedValue({ tables: [], takeaways: [] });

    render(
      <QueryProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/dashboard']}>
          <Routes>
            <Route element={<AppShell />}>
              <Route path="/dashboard" element={<div data-testid="dash-vpn">Dash</div>} />
            </Route>
          </Routes>
        </MemoryRouter>
      </QueryProvider>,
    );

    expect(await screen.findByTestId('dash-vpn')).toBeInTheDocument();

    // 1. Browser offline event (e.g. VPN virtual adapter) shows banner, then API reachability clears it
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    expect(await screen.findByTestId('network-offline-banner')).toBeInTheDocument();

    act(() => {
      notifyServerReachable();
    });
    await waitFor(() => {
      expect(screen.queryByTestId('network-offline-banner')).not.toBeInTheDocument();
    });

    // 2. Subsequent offline event cleared when Socket reconnects
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    expect(await screen.findByTestId('network-offline-banner')).toBeInTheDocument();

    act(() => {
      activeMockSocket!.connected = true;
      activeMockSocket!.emitFromServer('connect', undefined);
    });
    await waitFor(() => {
      expect(screen.queryByTestId('network-offline-banner')).not.toBeInTheDocument();
    });
  });

  it('displays non-auto-dismissing update banner with safety warning on new deploy hash, supports dismiss per version, and reloads on confirmation', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-16T16:30:00.000Z'));

    activeMockSocket = new FakeShellSocket();
    setCurrentAppEntryHashForTests('index-v1.js');
    const navMock = vi.fn();
    setAppReloadHandlerForTests(navMock);

    let servedHtml = '<script type="module" src="/assets/index-v2.js"></script>';
    const fetchMock = vi.fn(async () => new Response(servedHtml, { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(apiClient, 'get').mockResolvedValue({ tables: [], takeaways: [] });

    render(
      <QueryProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/dashboard']}>
          <Routes>
            <Route element={<AppShell />}>
              <Route path="/dashboard" element={<div data-testid="dash-upd">Dash</div>} />
            </Route>
          </Routes>
        </MemoryRouter>
      </QueryProvider>,
    );

    expect(screen.getByTestId('dash-upd')).toBeInTheDocument();

    // Trigger socket reconnect after deploy
    await act(async () => {
      activeMockSocket!.emitFromServer('connect', undefined);
      await Promise.resolve();
      await Promise.resolve();
    });

    const banner = screen.getByTestId('app-update-available-banner');
    expect(banner).toHaveTextContent('Hệ thống đã có phiên bản mới');
    expect(banner).toHaveTextContent('Chỉ bấm cập nhật khi đang không thao tác dở');

    // Does NOT auto-dismiss even after 10 minutes
    await act(async () => {
      vi.advanceTimersByTime(600_000);
    });
    expect(screen.getByTestId('app-update-available-banner')).toBeInTheDocument();

    // Clicking "Để sau" hides for v2
    fireEvent.click(screen.getByTestId('app-update-dismiss-btn'));
    expect(screen.queryByTestId('app-update-available-banner')).not.toBeInTheDocument();

    // Forced resurface (triggered by background ZodError / DATA_VALIDATION_ERROR) re-shows banner for v2
    const { checkForNewAppVersion } = await import('@/lib/app-version-sync');
    await act(async () => {
      await checkForNewAppVersion({ force: true, resurfaceBanner: true });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByTestId('app-update-available-banner')).toBeInTheDocument();

    // Dismiss again, then advance 5 minutes (periodic foreground check) -> banner stays dismissed for SAME v2
    fireEvent.click(screen.getByTestId('app-update-dismiss-btn'));
    expect(screen.queryByTestId('app-update-available-banner')).not.toBeInTheDocument();
    await act(async () => {
      vi.advanceTimersByTime(5 * 60_000 + 100);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.queryByTestId('app-update-available-banner')).not.toBeInTheDocument();

    // When an even newer v3 deploys and the 5-minute periodic foreground interval fires -> banner re-appears
    servedHtml = '<script type="module" src="/assets/index-v3.js"></script>';
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    await act(async () => {
      vi.advanceTimersByTime(5 * 60_000 + 100);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByTestId('app-update-available-banner')).toBeInTheDocument();

    // Clicking "Cập nhật ngay" triggers reload
    fireEvent.click(screen.getByTestId('app-update-reload-btn'));
    expect(navMock).toHaveBeenCalledTimes(1);
  });
});
