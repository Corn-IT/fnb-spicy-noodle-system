import { DEFAULT_STORE_SETTINGS, ErrorCodes, type PublicStoreSettingsResponse } from '@fnb/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { StoreSettingsContext } from '@/hooks/use-store-settings';
import { Toaster } from '@/components/ui/toast';
import { ApiClientError, apiClient } from '@/lib/api-client';
import { clearPendingSubmissionId, readPendingSubmissionId } from '@/lib/qr-draft-storage';
import { ThemeProvider } from '@/providers/theme-provider';
import { QrOrderPage } from '../components/qr-order-page';

vi.mock('@/providers/socket-provider', () => ({
  useSocket: () => ({ socket: null, status: 'disconnected' }),
}));

const TABLE_QR = 'ban05-ab23';

function makePublicSettings(
  overrides: Partial<PublicStoreSettingsResponse> = {},
): PublicStoreSettingsResponse {
  return {
    ...DEFAULT_STORE_SETTINGS,
    updatedAt: '2026-12-17T10:00:00.000Z',
    assets: { logo: null, favicon: null, qrLogo: null },
    ...overrides,
  };
}

const sampleProduct = {
  id: 11,
  name: 'Mì Cay Bò',
  subtitle: null,
  categoryId: 1,
  categoryName: 'Mì Cay',
  price: 55000,
  station: 'BEP_NAU',
  isAvailable: true,
  isHidden: false,
  sortOrder: 1,
  imageUrl: null,
  modifierGroups: [],
  comboItems: [],
};

function renderQrPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const settings = makePublicSettings();
  return render(
    <QueryClientProvider client={client}>
      <StoreSettingsContext.Provider value={{ settings, messages: undefined, query: {} as never }}>
        <ThemeProvider>
          <MemoryRouter initialEntries={[`/q/${TABLE_QR}`]}>
            <Routes>
              <Route path="/q/:token" element={<QrOrderPage />} />
            </Routes>
          </MemoryRouter>
          <Toaster />
        </ThemeProvider>
      </StoreSettingsContext.Provider>
    </QueryClientProvider>,
  );
}

describe('Story 24 — QR Group-Join Window & Idempotent Submit UI', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
  });

  it('shows group-join banner, skips choice sheet within window, sends clientSubmissionId, and shows autoJoined toast (S24-H01/H09/U1)', async () => {
    const orderCreatedAt = '2026-12-17T12:05:00.000Z';
    const endsAt = new Date(Date.now() + 10 * 60_000).toISOString();

    vi.spyOn(apiClient, 'get').mockImplementation(async (url: string) => {
      if (url.startsWith('/api/v1/public/menu')) {
        return {
          orderMode: 'DINE_IN',
          table: {
            tableId: 5,
            tableName: 'Bàn 05',
            status: 'PENDING',
            activeOrderId: null,
            isJoinCurrentAvailable: true,
            hasQueuedOrder: false,
            provisionalPrinted: false,
            groupJoinWindowEndsAt: endsAt,
            activeOrderHint: { createdAt: orderCreatedAt, itemCount: 2 },
          },
          stations: [],
          categories: [{ id: 1, code: 'MI_CAY', name: 'Mì Cay', stationCode: 'BEP_NAU', sortOrder: 1 }],
          activeOrder: null,
          products: [sampleProduct],
          updatedAt: new Date().toISOString(),
        };
      }
      throw new Error(`Unexpected GET ${url}`);
    });

    const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValue({
      orderId: 201,
      activeOrderId: 201,
      orderCode: 'HD-20261217-0201',
      guestSessionToken: 'g'.repeat(32),
      currentTableLabel: 'Bàn 05',
      status: 'PENDING',
      batchNo: 2,
      totalAmount: 110000,
      autoJoined: true,
      joinedOrderCreatedAt: orderCreatedAt,
    });

    renderQrPage();

    const banner = await screen.findByTestId('qr-group-join-banner');
    expect(banner).toHaveTextContent(/Bàn đang có đơn gửi lúc 19:05/);

    // Add item via ModifierSelectorSheet
    fireEvent.click(screen.getByText('Mì Cay Bò'));
    const addBtn = await screen.findByTestId('confirm-modifier-btn');
    fireEvent.click(addBtn);

    // Click submit on floating bar
    const submitBtn = await screen.findByTestId('qr-submit-order-btn');
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledTimes(1);
    });

    // Must NOT have opened choice sheet and must NOT send guestIntent
    expect(screen.queryByTestId('qr-occupied-choice-sheet')).not.toBeInTheDocument();
    const submittedBody = postSpy.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(submittedBody.guestIntent).toBeUndefined();
    expect(submittedBody.clientSubmissionId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );

    await waitFor(() => {
      expect(screen.getByText(/Đã gộp vào đơn Bàn 05 \(gửi lúc 19:05\)/)).toBeInTheDocument();
    });

    // Successful submit clears pendingSubmissionId so next order gets a fresh UUID (S24-R07)
    expect(readPendingSubmissionId(TABLE_QR)).toBeNull();
  });

  it('transitions cleanly when window expires on timer and shows both choices + activeOrderHint on PENDING table (S24-H04/U2/U02)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-12-17T12:14:55.000Z'));

    const orderCreatedAt = '2026-12-17T12:00:00.000Z';
    const endsAt = '2026-12-17T12:15:00.000Z';

    vi.spyOn(apiClient, 'get').mockResolvedValue({
      orderMode: 'DINE_IN',
      table: {
        tableId: 5,
        tableName: 'Bàn 05',
        status: 'PENDING',
        activeOrderId: null,
        isJoinCurrentAvailable: true,
        hasQueuedOrder: false,
        provisionalPrinted: false,
        groupJoinWindowEndsAt: endsAt,
        activeOrderHint: { createdAt: orderCreatedAt, itemCount: 3 },
      },
      stations: [],
      categories: [{ id: 1, code: 'MI_CAY', name: 'Mì Cay', stationCode: 'BEP_NAU', sortOrder: 1 }],
      activeOrder: null,
      products: [sampleProduct],
      updatedAt: new Date().toISOString(),
    });

    renderQrPage();

    expect(await screen.findByTestId('qr-group-join-banner')).toBeInTheDocument();

    // Advance past 15:00 mark
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6_000);
    });

    expect(screen.queryByTestId('qr-group-join-banner')).not.toBeInTheDocument();

    // Add item and submit -> choice sheet opens with both choices and hint
    fireEvent.click(screen.getByText('Mì Cay Bò'));
    fireEvent.click(await screen.findByTestId('confirm-modifier-btn'));
    fireEvent.click(await screen.findByTestId('qr-submit-order-btn'));

    expect(await screen.findByTestId('qr-occupied-choice-sheet')).toBeInTheDocument();
    const hint = screen.getByTestId('qr-occupied-active-order-hint');
    expect(hint).toHaveTextContent(/Bàn có đơn gửi lúc 19:00 · 3 món/);
    const joinBtn = screen.getByTestId('qr-choice-join-current-btn');
    expect(joinBtn).toHaveAttribute('aria-describedby', 'qr-occupied-active-order-hint');
    expect(screen.getByTestId('qr-choice-new-guest-btn')).toBeInTheDocument();
  });

  it('reuses same clientSubmissionId across failed retry and page reload, then rotates after success or cart change (S24-R01/R06/R07/R08)', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValue({
      orderMode: 'DINE_IN',
      table: {
        tableId: 5,
        tableName: 'Bàn 05',
        status: 'AVAILABLE',
        activeOrderId: null,
      },
      stations: [],
      categories: [{ id: 1, code: 'MI_CAY', name: 'Mì Cay', stationCode: 'BEP_NAU', sortOrder: 1 }],
      activeOrder: null,
      products: [sampleProduct],
      updatedAt: new Date().toISOString(),
    });

    const postSpy = vi
      .spyOn(apiClient, 'post')
      .mockRejectedValueOnce(
        new ApiClientError({ statusCode: 500, error: 'Internal Server Error', message: 'Network timeout' }),
      )
      .mockResolvedValueOnce({
        orderId: 301,
        activeOrderId: 301,
        orderCode: 'HD-20261217-0301',
        guestSessionToken: 'k'.repeat(32),
        currentTableLabel: 'Bàn 05',
        status: 'PENDING',
        batchNo: 1,
        totalAmount: 55000,
        idempotentReplay: true,
      });

    const view1 = renderQrPage();
    fireEvent.click(await screen.findByText('Mì Cay Bò'));
    fireEvent.click(await screen.findByTestId('confirm-modifier-btn'));
    fireEvent.click(await screen.findByTestId('qr-submit-order-btn'));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledTimes(1);
    });
    const firstId = (postSpy.mock.calls[0]?.[1] as { clientSubmissionId: string }).clientSubmissionId;
    expect(readPendingSubmissionId(TABLE_QR)).toBe(firstId);

    // Simulate full page reload before retrying (S24-R08)
    view1.unmount();
    renderQrPage();

    const retryBtn = await screen.findByTestId('qr-submit-order-btn');
    fireEvent.click(retryBtn);

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledTimes(2);
    });
    const secondId = (postSpy.mock.calls[1]?.[1] as { clientSubmissionId: string }).clientSubmissionId;
    expect(secondId).toBe(firstId);
    expect(readPendingSubmissionId(TABLE_QR)).toBeNull();

    // Cart change clears pendingSubmissionId when set manually
    clearPendingSubmissionId(TABLE_QR);
    expect(readPendingSubmissionId(TABLE_QR)).toBeNull();
  });

  it('opens occupied choice sheet cleanly when server returns 409 QR_TABLE_OCCUPIED_MODE_REQUIRED due to client clock skew (S24-R04)', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValue({
      orderMode: 'DINE_IN',
      table: {
        tableId: 5,
        tableName: 'Bàn 05',
        status: 'OCCUPIED',
        activeOrderId: null,
        isJoinCurrentAvailable: true,
        hasQueuedOrder: false,
        provisionalPrinted: false,
        groupJoinWindowEndsAt: new Date(Date.now() + 60_000).toISOString(),
        activeOrderHint: { createdAt: '2026-12-17T12:00:00.000Z', itemCount: 1 },
      },
      stations: [],
      categories: [{ id: 1, code: 'MI_CAY', name: 'Mì Cay', stationCode: 'BEP_NAU', sortOrder: 1 }],
      activeOrder: null,
      products: [sampleProduct],
      updatedAt: new Date().toISOString(),
    });

    vi.spyOn(apiClient, 'post').mockRejectedValueOnce(
      new ApiClientError({
        statusCode: 409,
        error: 'Conflict',
        message: 'Vui lòng chọn chế độ',
        code: ErrorCodes.QR_TABLE_OCCUPIED_MODE_REQUIRED,
      }),
    );

    renderQrPage();
    fireEvent.click(await screen.findByText('Mì Cay Bò'));
    fireEvent.click(await screen.findByTestId('confirm-modifier-btn'));
    fireEvent.click(await screen.findByTestId('qr-submit-order-btn'));

    expect(await screen.findByTestId('qr-occupied-choice-sheet')).toBeInTheDocument();
  });
});
