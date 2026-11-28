import {
  DashboardDailyItemSalesResponseSchema,
  DashboardOverviewResponseSchema,
  SocketEvents,
} from '@fnb/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { apiClient } from '@/lib/api-client';
import * as socketProvider from '@/providers/socket-provider';
import {
  fetchDashboardDailyItemSales,
  fetchDashboardOverview,
  getDashboardCustomRangeError,
  getDashboardDailyItemSalesQueryKey,
  getDashboardQueryKey,
  useDashboardOverview,
} from '../dashboard.api';

describe('dashboard.api helpers & realtime coalesce hook', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('builds query keys and validates custom date range params', () => {
    expect(getDashboardQueryKey({ preset: 'today' })).toEqual(['dashboard', 'overview', 'today', '', '']);
    expect(
      getDashboardDailyItemSalesQueryKey({
        preset: 'custom',
        fromDate: '2026-11-01',
        toDate: '2026-11-10',
        station: 'BEP_NAU',
        categoryId: 2,
        search: 'mì',
      }),
    ).toEqual(['dashboard', 'daily-item-sales', 'custom', '2026-11-01', '2026-11-10', 'BEP_NAU', 2, 'mì']);

    expect(getDashboardCustomRangeError({ preset: 'today' })).toBeNull();
    expect(getDashboardCustomRangeError({ preset: 'custom' })).toBe('Vui lòng chọn đầy đủ Từ ngày và Đến ngày.');
    expect(
      getDashboardCustomRangeError({ preset: 'custom', fromDate: '2026-11-10', toDate: '2026-11-01' }),
    ).toBeTruthy();
  });

  it('fetches dashboard overview & daily item sales and coalesces realtime socket bursts', async () => {
    vi.useFakeTimers();
    const handlers = new Map<string, () => void>();
    const mockSocket = {
      connected: true,
      on: vi.fn((ev: string, fn: () => void) => handlers.set(ev, fn)),
      off: vi.fn(),
    };
    vi.spyOn(socketProvider, 'usePosSocketContext').mockReturnValue({
      socket: mockSocket as never,
      isConnected: true,
      connectGuestSocket: vi.fn(),
    });

    vi.spyOn(apiClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/api/v1/dashboard/daily-item-sales') {
        return {
          range: {
            preset: 'custom',
            label: '01/11 - 10/11',
            fromDate: '2026-11-01',
            toDate: '2026-11-10',
            dayCount: 10,
          },
          summary: { totalQuantity: 0, totalGrossRevenue: 0, activeProductsCount: 0, soldOutCount: 0 },
          stations: [],
          categories: [],
          items: [],
        };
      }
      return {
        range: {
          preset: 'custom',
          label: '01/11 - 10/11',
          fromDate: '2026-11-01',
          toDate: '2026-11-10',
          dayCount: 10,
        },
        kpis: {
          netRevenue: 0,
          grossRevenue: 0,
          totalDiscountAmount: 0,
          ordersCount: 0,
          paidOrdersCount: 0,
          averageOrderValue: 0,
          dineInCount: 0,
          takeawayCount: 0,
          cashRevenue: 0,
          transferRevenue: 0,
          splitCashRevenue: 0,
          splitTransferRevenue: 0,
          qrSelfOrderedCount: 0,
          inventoryTotalCost: 0,
          inventoryCashDrawerCost: 0,
          inventoryExternalCost: 0,
          grossProfit: 0,
          grossProfitMarginPct: 0,
          voidedOrdersCount: 0,
          voidedOrdersAmount: 0,
          previousPeriod: { netRevenue: 0, ordersCount: 0, grossProfit: 0, netRevenueDeltaPct: null, ordersDeltaPct: null },
        },
        revenueSeries: [],
        topProducts: [],
        stationBreakdown: [],
        live: {
          occupiedTables: 0,
          totalTables: 0,
          servingOrdersCount: 0,
          pendingQrOrdersCount: 0,
          pendingQrOverdue5mCount: 0,
          unprintedKitchenCount: 0,
          activeTakeawaysCount: 0,
          activeShiftOpenCount: 0,
        },
        insights: { peakHour: null, paymentMix: [], topVoidReason: null, slowMovingProducts: [] },
      };
    });

    vi.spyOn(DashboardOverviewResponseSchema, 'parse').mockImplementation((raw) => raw as never);
    vi.spyOn(DashboardDailyItemSalesResponseSchema, 'parse').mockImplementation((raw) => raw as never);
    await fetchDashboardOverview({ preset: 'custom', fromDate: '2026-11-01', toDate: '2026-11-10' });
    await fetchDashboardDailyItemSales({
      preset: 'custom',
      fromDate: '2026-11-01',
      toDate: '2026-11-10',
      station: 'BEP_NAU',
      categoryId: 3,
      search: 'mì ',
    });

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invSpy = vi.spyOn(queryClient, 'invalidateQueries');
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );

    const { unmount } = renderHook(() => useDashboardOverview({ preset: 'today' }), { wrapper });
    act(() => {
      handlers.get(SocketEvents.TABLE_GRID_SYNC)?.();
      handlers.get(SocketEvents.ORDER_STATUS_UPDATED)?.();
    });
    expect(invSpy).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(350);
    });
    expect(invSpy).toHaveBeenCalledWith({ queryKey: ['dashboard'] });

    // Unmount with a pending timer cleans up without throwing
    act(() => {
      handlers.get(SocketEvents.MENU_UPDATED)?.();
    });
    unmount();
  });
});
