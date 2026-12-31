import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DashboardOverviewResponseSchema,
  PosTableGridResponseSchema,
  PublicStoreSettingsResponseSchema,
  UserPermissionsSchema,
} from '@fnb/shared';
import { apiClient } from '@/lib/api-client';
import { queryClient } from '@/providers/query-provider';
import { useAuthStore } from '@/stores/auth.store';
import {
  cancelRoutePrefetch,
  clearAllRoutePrefetchTimers,
  createMemoizedLoader,
  loadQrOrderPage,
  prefetchRouteChunk,
  prefetchRouteData,
  scheduleRoutePrefetch,
  startIdleRouteChunkWarmup,
} from '@/lib/route-prefetch';
import {
  resetAppVersionSyncForTests,
  setAppReloadHandlerForTests,
} from '@/lib/app-version-sync';

const stubComponent = () => null;

vi.mock('@/features/qr-order', () => ({ QrOrderPage: stubComponent }));
vi.mock('@/features/profile', () => ({ LoginPage: stubComponent, ProfilePage: stubComponent }));
vi.mock('@/features/dashboard', () => ({ DashboardPage: stubComponent }));
vi.mock('@/features/pos-counter', () => ({ PosUnifiedPage: stubComponent, PosTouchPage: stubComponent }));
vi.mock('@/components/touch-shell', () => ({ TouchHubPage: stubComponent }));
vi.mock('@/features/menu', () => ({
  TouchStockStatusPage: stubComponent,
  MenuManagementPage: stubComponent,
}));
vi.mock('@/features/store-settings', () => ({
  TouchPrinterPage: stubComponent,
  StoreSettingsPage: stubComponent,
}));
vi.mock('@/features/invoices', () => ({ InvoicesPage: stubComponent }));
vi.mock('@/features/inventory', () => ({ InventoryPage: stubComponent }));
vi.mock('@/features/cashflow', () => ({ CashflowPage: stubComponent }));
vi.mock('@/features/payment-qr', () => ({ PaymentQrPage: stubComponent }));
vi.mock('@/features/discounts', () => ({ DiscountsPage: stubComponent }));
vi.mock('@/features/employees', () => ({ EmployeesPage: stubComponent }));
vi.mock('@/features/schedules', () => ({ SchedulesMatrixPage: stubComponent }));
vi.mock('@/features/payroll', () => ({ PayrollPage: stubComponent }));
vi.mock('@/features/master-data', () => ({ MasterDataPage: stubComponent }));
vi.mock('@/features/rbac', () => ({ RbacUsersPage: stubComponent }));

describe('route-prefetch', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    clearAllRoutePrefetchTimers();
    useAuthStore.getState().setAuth({
      accessToken: 'staff-token',
      user: {
        id: 1,
        employeeId: 1,
        username: 'admin',
        fullName: 'Quản trị',
        isSuperAdmin: true,
        permissions: UserPermissionsSchema.parse({}),
      },
    });
  });

  afterEach(() => {
    clearAllRoutePrefetchTimers();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('skips prefetchRouteData and prefetchRouteChunk when logged out', async () => {
    useAuthStore.getState().clearAuth();
    const getSpy = vi.spyOn(apiClient, 'get');
    const prefetchSpy = vi.spyOn(queryClient, 'prefetchQuery');

    await prefetchRouteData('/dashboard');
    await prefetchRouteChunk('/dashboard');
    scheduleRoutePrefetch('/dashboard', 50);

    expect(getSpy).not.toHaveBeenCalled();
    expect(prefetchSpy).not.toHaveBeenCalled();
  });

  it('prefetches query keys and invokes queryFn across every staff route', async () => {
    const requestedUrls: string[] = [];
    vi.spyOn(apiClient, 'get').mockImplementation(async (url: string) => {
      requestedUrls.push(url);
      if (url === '/api/v1/menu/products') {
        return [
          {
            id: 1,
            name: 'Mì bò',
            price: 55000,
            station: 'BEP_NAU',
            modifierGroups: [],
            comboItems: [],
          },
        ] as never;
      }
      if (url === '/api/v1/payment-qr') {
        return [
          {
            id: 1,
            label: 'TK Chính',
            bankCode: 'VPB',
            bankName: 'VPBank',
            accountNo: '123456',
            accountName: 'QUAN MI CAY',
            priority: 1,
            isActive: true,
            dailyLimit: null,
            monthlyLimit: null,
            yearlyLimit: null,
            usedDay: 0,
            usedMonth: 0,
            usedYear: 0,
            status: 'AVAILABLE',
            hasOrders: false,
            orderCount: 0,
            createdAt: '2026-11-28T00:00:00.000Z',
            updatedAt: '2026-11-28T00:00:00.000Z',
          },
        ] as never;
      }
      return { ok: true } as never;
    });
    vi.spyOn(DashboardOverviewResponseSchema, 'parse').mockImplementation((v) => v as never);
    vi.spyOn(PosTableGridResponseSchema, 'parse').mockImplementation((v) => v as never);
    vi.spyOn(PublicStoreSettingsResponseSchema, 'parse').mockImplementation((v) => v as never);

    vi.spyOn(queryClient, 'prefetchQuery').mockImplementation((async (opts: { queryFn?: () => Promise<unknown> }) => {
      if (opts.queryFn) {
        await opts.queryFn();
      }
      return undefined;
    }) as never);

    const routes = [
      '/dashboard',
      '/pos',
      '/menu',
      '/discounts',
      '/invoices',
      '/cashflow',
      '/payment-qr',
      '/inventory',
      '/employees',
      '/schedules',
      '/payroll',
      '/master-data',
      '/rbac',
      '/settings',
      '/profile',
      '/unknown-route',
    ];

    for (const route of routes) {
      await prefetchRouteData(route);
    }

    expect(requestedUrls).toEqual([
      '/api/v1/dashboard/overview',
      '/api/v1/pos/tables',
      '/api/v1/menu/products',
      '/api/v1/menu/products',
      '/api/v1/discounts?page=1&limit=50',
      '/api/v1/invoices',
      '/api/v1/cashflow/preview',
      '/api/v1/cashflow/settlements',
      '/api/v1/payment-qr',
      '/api/v1/inventory-imports',
      '/api/v1/employees',
      '/api/v1/schedules',
      '/api/v1/payroll',
      '/api/v1/mdm',
      '/api/v1/users',
      '/api/v1/settings',
      '/api/v1/profile',
    ]);
  });

  it('loads route chunks, schedules debounced prefetches, cancels pending timers, and warms idle chunks', async () => {
    vi.useFakeTimers();

    const prefetchSpy = vi.spyOn(queryClient, 'prefetchQuery').mockResolvedValue(undefined);
    await prefetchRouteChunk('/unknown-chunk');
    await loadQrOrderPage();
    for (const chunkPath of [
      '/dashboard',
      '/pos',
      '/pos/printer',
      '/menu',
      '/discounts',
      '/invoices',
      '/cashflow',
      '/payment-qr',
      '/inventory',
      '/employees',
      '/schedules',
      '/payroll',
      '/master-data',
      '/rbac',
      '/settings',
      '/profile',
      '/pos/touch',
      '/pos/touch/hub',
      '/pos/touch/stock-status',
      '/pos/touch/printer',
    ]) {
      await prefetchRouteChunk(chunkPath);
    }

    // Same current pathname is skipped
    window.history.replaceState({}, '', '/invoices');
    scheduleRoutePrefetch('/invoices', 100);
    await vi.advanceTimersByTimeAsync(150);
    expect(prefetchSpy).not.toHaveBeenCalled();

    // Cancel before firing prevents prefetch
    scheduleRoutePrefetch('/cashflow', 100);
    cancelRoutePrefetch('/cashflow');
    await vi.advanceTimersByTimeAsync(150);
    expect(prefetchSpy).not.toHaveBeenCalled();

    // Debounced prefetch fires both chunk & data after delay
    scheduleRoutePrefetch('/rbac', 80);
    await vi.advanceTimersByTimeAsync(100);
    expect(prefetchSpy).toHaveBeenCalledTimes(1);

    // Warmup with fallback timer path (no requestIdleCallback)
    const origIdle = (window as { requestIdleCallback?: unknown }).requestIdleCallback;
    delete (window as { requestIdleCallback?: unknown }).requestIdleCallback;
    const stopFallback = startIdleRouteChunkWarmup(['/inventory', '/discounts'], {
      initialDelayMs: 50,
      stepDelayMs: 25,
    });
    await vi.advanceTimersByTimeAsync(200);
    stopFallback();

    // Warmup with requestIdleCallback + cancellation before idle callback runs
    const cancelIdle = vi.fn();
    Object.defineProperty(window, 'requestIdleCallback', {
      configurable: true,
      value: (cb: () => void) => {
        void cb;
        return 42;
      },
    });
    Object.defineProperty(window, 'cancelIdleCallback', {
      configurable: true,
      value: cancelIdle,
    });
    const stopIdle = startIdleRouteChunkWarmup(['/employees', '/payroll'], {
      initialDelayMs: 20,
      stepDelayMs: 10,
    });
    await vi.advanceTimersByTimeAsync(30);
    stopIdle();
    expect(cancelIdle).toHaveBeenCalledWith(42);

    // Empty queue returns no-op cleanup cleanly
    const stopEmpty = startIdleRouteChunkWarmup(['/non-existent']);
    stopEmpty();

    if (origIdle !== undefined) {
      Object.defineProperty(window, 'requestIdleCallback', { configurable: true, value: origIdle });
    }
  });

  it('auto-reloads once on foreground createMemoizedLoader chunk error, rethrows when on cooldown, and never reloads on non-chunk error', async () => {
    resetAppVersionSyncForTests();
    const navMock = vi.fn();
    setAppReloadHandlerForTests(navMock);

    // 1. Non-chunk error rethrows cleanly without triggering reload
    const nonChunkLoader = createMemoizedLoader(
      async () => {
        throw new Error('Syntax mismatch');
      },
      () => stubComponent,
    );
    await expect(nonChunkLoader()).rejects.toThrow('Syntax mismatch');
    expect(navMock).not.toHaveBeenCalled();

    // 2. First foreground chunk failure triggers reload and keeps pending promise to avoid flashing fallback
    const chunkLoader = createMemoizedLoader(
      async () => {
        throw new Error('Failed to fetch dynamically imported module: /assets/pos-counter-old.js');
      },
      () => stubComponent,
    );
    const pendingOrRace = await Promise.race([
      chunkLoader().then(() => 'resolved', () => 'rejected'),
      new Promise<string>((resolve) => setTimeout(() => resolve('pending'), 30)),
    ]);
    expect(pendingOrRace).toBe('pending');
    expect(navMock).toHaveBeenCalledTimes(1);

    // 3. Second chunk failure within 30s cooldown rethrows to RouteErrorFallback
    const secondLoader = createMemoizedLoader(
      async () => {
        throw new Error('Failed to fetch dynamically imported module: /assets/pos-counter-old.js');
      },
      () => stubComponent,
    );
    await expect(secondLoader()).rejects.toThrow('Failed to fetch dynamically imported module');
    expect(navMock).toHaveBeenCalledTimes(1);
    resetAppVersionSyncForTests();
  });

  it('guards against undefined dynamic import modules (QrOrderPage crash regression)', async () => {
    resetAppVersionSyncForTests();
    const navMock = vi.fn();
    setAppReloadHandlerForTests(navMock);

    // Case A: mod is undefined and autoReloadPending is FALSE -> triggers reload once and stays pending
    const undefinedLoader1 = createMemoizedLoader(
      async () => undefined as unknown as Record<string, unknown>,
      (m) => (m as { QrOrderPage: typeof stubComponent }).QrOrderPage,
    );
    const outcome1 = await Promise.race([
      undefinedLoader1().then(() => 'resolved', () => 'rejected'),
      new Promise<string>((resolve) => setTimeout(() => resolve('pending'), 30)),
    ]);
    expect(outcome1).toBe('pending');
    expect(navMock).toHaveBeenCalledTimes(1);

    // Case B: mod is undefined and autoReloadPending is TRUE -> stays pending silently without TypeError or extra reload
    const undefinedLoader2 = createMemoizedLoader(
      async () => undefined as unknown as Record<string, unknown>,
      (m) => (m as { QrOrderPage: typeof stubComponent }).QrOrderPage,
    );
    const outcome2 = await Promise.race([
      undefinedLoader2().then(() => 'resolved', () => 'rejected'),
      new Promise<string>((resolve) => setTimeout(() => resolve('pending'), 30)),
    ]);
    expect(outcome2).toBe('pending');
    expect(navMock).toHaveBeenCalledTimes(1);

    resetAppVersionSyncForTests();
  });

  it('keeps dynamic import promise pending without triggering reload or throwing during page unload', async () => {
    resetAppVersionSyncForTests();
    const navMock = vi.fn();
    setAppReloadHandlerForTests(navMock);

    window.dispatchEvent(new Event('beforeunload'));
    const unloadingLoader = createMemoizedLoader(
      async () => {
        throw new Error('Failed to fetch dynamically imported module: /assets/pos-counter.js');
      },
      () => stubComponent,
    );
    const unloadOutcome = await Promise.race([
      unloadingLoader().then(() => 'resolved', () => 'rejected'),
      new Promise<string>((resolve) => setTimeout(() => resolve('pending'), 30)),
    ]);
    expect(unloadOutcome).toBe('pending');
    expect(navMock).not.toHaveBeenCalled();

    // After pageshow, chunk failures trigger normal single reload recovery
    window.dispatchEvent(new Event('pageshow'));
    const recoveredLoader = createMemoizedLoader(
      async () => {
        throw new Error('Failed to fetch dynamically imported module: /assets/pos-counter.js');
      },
      () => stubComponent,
    );
    const postShowOutcome = await Promise.race([
      recoveredLoader().then(() => 'resolved', () => 'rejected'),
      new Promise<string>((resolve) => setTimeout(() => resolve('pending'), 30)),
    ]);
    expect(postShowOutcome).toBe('pending');
    expect(navMock).toHaveBeenCalledTimes(1);

    resetAppVersionSyncForTests();
  });
});
