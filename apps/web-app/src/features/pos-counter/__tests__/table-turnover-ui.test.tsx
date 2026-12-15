import {
  DEFAULT_STORE_SETTINGS,
  ErrorCodes,
  TableActionType,
  defaultUserPermissions,
  type OrderDetailResponse,
  type PosTableGridResponse,
  type Product,
} from '@fnb/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { formatClockTime } from '@/components/touch-shell';
import { ThermalPrintProvider } from '@/components/print-slips';
import { StoreSettingsContext } from '@/hooks/use-store-settings';
import { ApiClientError, apiClient } from '@/lib/api-client';
import * as socketClient from '@/lib/socket-client';
import { QueryProvider } from '@/providers/query-provider';
import { SocketProvider } from '@/providers/socket-provider';
import { useAuthStore, type AuthenticatedUser } from '@/stores/auth.store';
import { CashflowPage } from '@/features/cashflow/components/cashflow-page';
import { QrOccupiedTableChoiceSheet } from '@/features/qr-order/components/qr-occupied-table-choice-sheet';
import { QrOrderPage } from '@/features/qr-order/components/qr-order-page';
import { PosUnifiedPage } from '../components/pos-unified-page';
import { QueuedOrderConfirmDialog } from '../components/queued-order-confirm-dialog';
import { TableActionDialog } from '../components/table-action-dialog';
import { TableDualOrderPopover } from '../components/table-dual-order-popover';
import { PosTouchPage } from '../touch/pos-touch-page';

vi.mock('@/hooks/use-display-scale', () => ({
  useDisplayScale: vi.fn(),
}));

const TEST_QR_TOKEN = 'ban10-2345';

const superUser: AuthenticatedUser = {
  id: 1,
  employeeId: 1,
  username: 'admin',
  fullName: 'Quản trị viên',
  avatarUrl: null,
  isSuperAdmin: true,
  permissions: {
    ...defaultUserPermissions,
    pos: {
      ...defaultUserPermissions.pos,
      view: true,
      create: true,
      update: true,
      delete: true,
      splitKitchen: true,
      tableAction: true,
      checkout: true,
      configureDevicePrinter: true,
    },
    cashflow: { view: true, create: true, config: true, export: true, compensate: true },
  },
};

const sampleProducts: Product[] = [
  {
    id: 11,
    name: 'Mì Kim Chi Hải Sản',
    subtitle: 'Ngon chuẩn vị',
    price: 55000,
    station: 'BEP_NAU',
    categoryId: 1,
    categoryName: 'Mì Cay',
    imageUrl: null,
    isAvailable: true,
    sortOrder: 1,
    modifierGroups: [],
    comboItems: [],
  },
];

function makeOrderDetail(overrides: Partial<OrderDetailResponse> = {}): OrderDetailResponse {
  return {
    orderId: 501,
    orderCode: 'HD-20261206-0501',
    orderType: 'DINE_IN',
    orderSource: 'QR_CODE',
    tableId: 10,
    tableLabel: 'Bàn 10',
    takeawayNumber: null,
    status: 'SERVING',
    tableSeatState: 'SEATED',
    tableReleasedAt: null,
    provisionalPrintedAt: null,
    tableCurrentActiveOrder: null,
    paymentMethod: null,
    cashAmount: 0,
    transferAmount: 0,
    subtotalAmount: 55000,
    discountAmount: 0,
    discountId: null,
    discountSnapshot: null,
    discountWarning: null,
    totalAmount: 55000,
    note: null,
    createdAt: '2026-12-06T12:00:00.000Z',
    paidAt: null,
    tableTransferLogs: [],
    items: [
      {
        id: 1,
        productId: 11,
        name: 'Mì Kim Chi Hải Sản',
        quantity: 1,
        unitPrice: 55000,
        lineTotal: 55000,
        modifiers: [],
        itemNote: null,
        batchNo: 1,
        kitchenStatus: 'PRINTED',
      },
    ],
    ...overrides,
  };
}

describe('Table Turnover 2-Layer Flow UI (Desktop POS, Touch POS, QR Guest & Cashflow)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    useAuthStore.getState().setAuth({ accessToken: 'tok-admin', user: superUser });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    useAuthStore.getState().clearAuth();
  });

  it('supports CounterSettlingStrip with overdue aging, TableDualOrderPopover, release-table, provisional-and-release, and restore-table picker on PosUnifiedPage', async () => {
    const mockSocket = { on: vi.fn(), off: vi.fn(), connect: vi.fn(), disconnect: vi.fn() };
    vi.spyOn(socketClient, 'connectPosSocket').mockReturnValue(mockSocket as never);
    vi.spyOn(window, 'print').mockImplementation(() => undefined);

    const overdueIso = new Date(Date.now() - 15 * 60_000).toISOString();
    let table10Occupied = true;

    const order500Detached = makeOrderDetail({
      orderId: 500,
      orderCode: 'HD-DET-500',
      tableId: 10,
      tableLabel: 'Bàn 10',
      status: 'SERVING',
      tableSeatState: 'DETACHED',
      tableReleasedAt: overdueIso,
    });
    const order501Seated = makeOrderDetail({
      orderId: 501,
      orderCode: 'HD-ACT-501',
      tableId: 10,
      tableLabel: 'Bàn 10',
      status: 'SERVING',
      tableSeatState: 'SEATED',
    });
    const order502Queued = makeOrderDetail({
      orderId: 502,
      orderCode: 'HD-QUE-502',
      tableId: 10,
      tableLabel: 'Bàn 10',
      status: 'PENDING',
      tableSeatState: 'QUEUED',
      tableCurrentActiveOrder: {
        orderId: 501,
        orderCode: 'HD-ACT-501',
        orderType: 'DINE_IN',
        tableId: 10,
        tableLabel: 'Bàn 10',
        takeawayNumber: null,
        status: 'SERVING',
        totalAmount: 55000,
        createdAt: '2026-12-06T12:00:00.000Z',
      },
      items: [
        {
          id: 2,
          productId: 11,
          name: 'Mì Kim Chi Hải Sản',
          quantity: 1,
          unitPrice: 55000,
          lineTotal: 55000,
          modifiers: [],
          itemNote: null,
          batchNo: 1,
          kitchenStatus: 'NEW',
        },
      ],
    });

    vi.spyOn(apiClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/api/v1/pos/tables') {
        const grid: PosTableGridResponse = {
          tables: [
            {
              id: 10,
              name: 'Bàn 10',
              status: table10Occupied ? 'OCCUPIED' : 'AVAILABLE',
              activeOrderId: table10Occupied ? 501 : null,
              activeOrder: table10Occupied
                ? {
                    orderId: 501,
                    orderCode: 'HD-ACT-501',
                    orderType: 'DINE_IN',
                    tableId: 10,
                    tableLabel: 'Bàn 10',
                    takeawayNumber: null,
                    status: 'SERVING',
                    totalAmount: 55000,
                    createdAt: '2026-12-06T12:00:00.000Z',
                    tableSeatState: 'SEATED',
                  }
                : null,
              queuedOrder: {
                orderId: 502,
                orderCode: 'HD-QUE-502',
                orderType: 'DINE_IN',
                tableId: 10,
                tableLabel: 'Bàn 10',
                takeawayNumber: null,
                status: 'PENDING',
                totalAmount: 55000,
                createdAt: '2026-12-06T12:05:00.000Z',
                pendingQrKind: 'NEW',
                pendingQrSince: '2026-12-06T12:05:00.000Z',
                tableSeatState: 'QUEUED',
              },
            },
            {
              id: 12,
              name: 'Bàn 12',
              status: 'AVAILABLE',
              activeOrderId: null,
              activeOrder: null,
            },
          ],
          takeaways: [],
          counterSettlingOrders: [
            {
              orderId: 500,
              orderCode: 'HD-DET-500',
              orderType: 'DINE_IN',
              tableId: 10,
              tableLabel: 'Bàn 10',
              takeawayNumber: null,
              status: 'SERVING',
              totalAmount: 120000,
              createdAt: overdueIso,
              tableSeatState: 'DETACHED',
              tableReleasedAt: overdueIso,
            },
          ],
        };
        return grid;
      }
      if (url === '/api/v1/pos/drafts') return { drafts: [] };
      if (url === '/api/v1/menu/products') return sampleProducts;
      if (url === '/api/v1/pos/orders/500') return order500Detached;
      if (url === '/api/v1/pos/orders/501') return order501Seated;
      if (url === '/api/v1/pos/orders/502') return order502Queued;
      return { ...DEFAULT_STORE_SETTINGS, updatedAt: '2026-12-06T12:00:00.000Z', assets: { logo: null, favicon: null, qrLogo: null } };
    });

    const postSpy = vi.spyOn(apiClient, 'post').mockImplementation(async (url: string, body?: unknown) => {
      if (url === '/api/v1/pos/orders/501/provisional-bill') {
        return {
          orderId: 501,
          orderCode: 'HD-ACT-501',
          orderType: 'DINE_IN',
          tableId: 10,
          tableLabel: 'Bàn 10',
          takeawayNumber: null,
          totalAmount: 55000,
          status: 'SERVING',
          items: [],
          qrContent: 'QR-PAY',
          vietQrPayload: 'data:image/png;base64,AA==',
          paymentAccount: {
            id: 1,
            label: 'VCB Quầy',
            bankCode: 'VCB',
            bankName: 'Vietcombank',
            accountNo: '0123456789',
            accountName: 'MI CAY',
            status: 'ACTIVE',
          },
          expiresAt: '2026-12-06T13:00:00.000Z',
          printedAt: '2026-12-06T12:06:00.000Z',
        };
      }
      if (url === '/api/v1/pos/orders/501/release-table') {
        table10Occupied = false;
        return {
          orderId: 501,
          orderCode: 'HD-ACT-501',
          tableId: 10,
          tableLabel: 'Bàn 10',
          tableSeatState: 'DETACHED',
          tableReleasedAt: '2026-12-06T12:06:00.000Z',
          tableBecameAvailable: true,
          promotedOrderId: null,
        };
      }
      if (url === '/api/v1/pos/orders/500/restore-table') {
        return {
          orderId: 500,
          orderCode: 'HD-DET-500',
          tableId: 12,
          tableLabel: 'Bàn 12',
          tableSeatState: 'SEATED',
          body,
        };
      }
      if (url === '/api/v1/pos/orders/502/approve') {
        return { orderId: 502, status: 'SERVING' };
      }
      if (url === '/api/v1/pos/orders/502/split-kitchen') {
        return {
          orderId: 502,
          batchNo: 1,
          tickets: [],
          message: 'Đã tách bếp',
        };
      }
      return {};
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(
      <QueryProvider client={qc}>
        <SocketProvider>
          <ThermalPrintProvider>
            <MemoryRouter initialEntries={['/pos']}>
              <PosUnifiedPage />
            </MemoryRouter>
          </ThermalPrintProvider>
        </SocketProvider>
      </QueryProvider>,
    );

    // 1. Pinned counter settling strip + overdue aging >=10m + queued badge
    const strip = await screen.findByTestId('counter-settling-strip');
    expect(strip).toBeInTheDocument();
    const detachedCard = screen.getByTestId('counter-settling-card-500');
    expect(detachedCard).toHaveAttribute('data-aging', 'overdue');
    expect(screen.getByTestId('table-queued-badge-10')).toHaveTextContent('Khách mới (+1)');

    // 2. Click Bàn 10 (dual order) -> TableDualOrderPopover opens -> pick SEATED #501
    fireEvent.click(screen.getByTestId('table-card-10'));
    await screen.findByTestId('table-dual-order-dialog');
    fireEvent.click(screen.getByTestId('dual-order-pick-active'));
    await waitFor(() => {
      expect(screen.getByTestId('invoice-header-label')).toHaveTextContent('Bàn 10');
    });

    // 3. Hard Invariant 4 check: normal provisional-option-all omits releaseTable, while provisional-option-release passes { releaseTable: true }
    fireEvent.click(screen.getByTestId('btn-provisional-bill'));
    fireEvent.click(await screen.findByTestId('provisional-option-all'));
    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith('/api/v1/pos/orders/501/provisional-bill', {});
    });

    fireEvent.click(screen.getByTestId('btn-provisional-bill'));
    const releaseOption = await screen.findByTestId('provisional-option-release');
    expect(releaseOption).toHaveTextContent('Tạm tính & Chuyển bill ra quầy');
    expect(releaseOption).toHaveAttribute('title', expect.stringContaining('không huỷ đơn'));
    fireEvent.click(releaseOption);
    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith('/api/v1/pos/orders/501/provisional-bill', { releaseTable: true });
    });

    // 4. Direct release button
    const releaseBtn = screen.getByTestId('btn-release-table-for-checkout');
    expect(releaseBtn).toHaveTextContent('Chuyển bill ra quầy (Trả bàn trống)');
    expect(releaseBtn).toHaveAttribute('title', expect.stringContaining('không huỷ đơn'));
    fireEvent.click(releaseBtn);
    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith('/api/v1/pos/orders/501/release-table', {});
    });

    // 5. Click detached #500 -> Bàn 10 occupied? Open RestoreTableDialog if table 10 occupied!
    table10Occupied = true;
    await qc.invalidateQueries({ queryKey: ['pos', 'tables'] });
    fireEvent.click(screen.getByTestId('counter-settling-card-500'));
    await screen.findByTestId('invoice-detached-badge');
    fireEvent.click(await screen.findByTestId('btn-restore-detached-table'));
    await screen.findByTestId('restore-table-dialog');
    fireEvent.click(screen.getByTestId('restore-target-table-12'));
    fireEvent.click(screen.getByTestId('confirm-restore-table-btn'));
    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith('/api/v1/pos/orders/500/restore-table', { targetTableId: 12 });
    });

    // 6. Pick QUEUED #502 -> Approve opens QueuedOrderConfirmDialog -> Confirm sends releaseCurrentTableOrder: true
    fireEvent.click(screen.getByTestId('table-card-10'));
    fireEvent.click(await screen.findByTestId('dual-order-pick-queued'));
    await screen.findByTestId('invoice-queued-badge');
    fireEvent.click(screen.getByTestId('approve-qr-order-btn'));
    await screen.findByTestId('queued-order-confirm-dialog');
    fireEvent.click(screen.getByTestId('confirm-release-and-promote-btn'));
    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith('/api/v1/pos/orders/502/approve', {
        approved: true,
        releaseCurrentTableOrder: true,
      });
    });
  });

  it('hides MERGE and SWAP in TableActionDialog when order is DETACHED or QUEUED', () => {
    const onConfirm = vi.fn();
    render(
      <TableActionDialog
        open
        onOpenChange={() => undefined}
        order={makeOrderDetail({ tableSeatState: 'DETACHED' })}
        tables={[]}
        isSubmitting={false}
        onConfirm={onConfirm}
      />,
    );

    expect(screen.getByTestId(`table-action-type-${TableActionType.MOVE}`)).toBeInTheDocument();
    expect(screen.getByTestId(`table-action-type-${TableActionType.TO_TAKEAWAY}`)).toBeInTheDocument();
    expect(screen.queryByTestId(`table-action-type-${TableActionType.MERGE}`)).not.toBeInTheDocument();
    expect(screen.queryByTestId(`table-action-type-${TableActionType.SWAP}`)).not.toBeInTheDocument();
  });

  it('renders CounterSettlingStrip, dual-order badge, and DETACHED/QUEUED actions in Touch POS (/pos/touch)', async () => {
    const mockSocket = { on: vi.fn(), off: vi.fn(), connect: vi.fn(), disconnect: vi.fn() };
    vi.spyOn(socketClient, 'connectPosSocket').mockReturnValue(mockSocket as never);

    vi.spyOn(apiClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/api/v1/pos/tables') {
        const grid: PosTableGridResponse = {
          tables: [
            {
              id: 10,
              name: 'Bàn 10',
              status: 'OCCUPIED',
              activeOrderId: 501,
              activeOrder: {
                orderId: 501,
                orderCode: 'HD-ACT-501',
                orderType: 'DINE_IN',
                tableId: 10,
                tableLabel: 'Bàn 10',
                takeawayNumber: null,
                status: 'SERVING',
                totalAmount: 55000,
                createdAt: '2026-12-06T12:00:00.000Z',
              },
              queuedOrder: {
                orderId: 502,
                orderCode: 'HD-QUE-502',
                orderType: 'DINE_IN',
                tableId: 10,
                tableLabel: 'Bàn 10',
                takeawayNumber: null,
                status: 'PENDING',
                totalAmount: 55000,
                createdAt: '2026-12-06T12:05:00.000Z',
              },
            },
          ],
          takeaways: [],
          counterSettlingOrders: [
            {
              orderId: 500,
              orderCode: 'HD-DET-500',
              orderType: 'DINE_IN',
              tableId: 9,
              tableLabel: 'Bàn 09',
              takeawayNumber: null,
              status: 'SERVING',
              totalAmount: 85000,
              createdAt: '2026-12-06T11:45:00.000Z',
              tableSeatState: 'DETACHED',
              tableReleasedAt: '2026-12-06T11:55:00.000Z',
            },
          ],
        };
        return grid;
      }
      if (url === '/api/v1/pos/drafts') return { drafts: [] };
      if (url === '/api/v1/menu/products') return sampleProducts;
      if (url === '/api/v1/pos/orders/500') {
        return makeOrderDetail({ orderId: 500, orderCode: 'HD-DET-500', tableId: 9, tableLabel: 'Bàn 09', tableSeatState: 'DETACHED' });
      }
      if (url === '/api/v1/pos/orders/502') {
        return makeOrderDetail({
          orderId: 502,
          orderCode: 'HD-QUE-502',
          tableSeatState: 'QUEUED',
          status: 'PENDING',
          tableCurrentActiveOrder: {
            orderId: 501,
            orderCode: 'HD-ACT-501',
            orderType: 'DINE_IN',
            tableId: 10,
            tableLabel: 'Bàn 10',
            takeawayNumber: null,
            status: 'SERVING',
            totalAmount: 55000,
            createdAt: '2026-12-06T12:00:00.000Z',
          },
        });
      }
      return { ...DEFAULT_STORE_SETTINGS, updatedAt: '2026-12-06T12:00:00.000Z', assets: { logo: null, favicon: null, qrLogo: null } };
    });
    const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValue({
      mergedOrderId: 502,
      targetOrderId: 501,
      targetOrderCode: 'HD-ACT-501',
      tableId: 10,
      tableLabel: 'Bàn 10',
      newTotalAmount: 110000,
      addedItemCount: 1,
    });

    Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 1024 });
    Object.defineProperty(window, 'innerHeight', { writable: true, configurable: true, value: 768 });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(
      <QueryProvider client={qc}>
        <SocketProvider>
          <ThermalPrintProvider>
            <MemoryRouter initialEntries={['/pos/touch']}>
              <PosTouchPage />
            </MemoryRouter>
          </ThermalPrintProvider>
        </SocketProvider>
      </QueryProvider>,
    );

    await screen.findByTestId('counter-settling-strip');
    expect(screen.getByTestId('touch-table-card-10')).toHaveTextContent('Khách mới (+1)');

    // Click Bàn 10 -> dual picker -> pick QUEUED -> triggers merge-into-table
    fireEvent.click(screen.getByTestId('touch-table-card-10'));
    fireEvent.click(await screen.findByTestId('dual-order-pick-queued'));
    await screen.findByTestId('touch-queued-banner');
    fireEvent.click(screen.getByTestId('touch-merge-queued-btn'));
    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith('/api/v1/pos/orders/502/merge-into-table', {});
    });
  });

  it('handles Guest B occupied-table choice sheet, provisional bypass auto-submit, and DETACHED read-only banner on QR page', async () => {
    const mockSocket = { on: vi.fn(), off: vi.fn(), connect: vi.fn(), disconnect: vi.fn() };
    vi.spyOn(socketClient, 'connectPosSocket').mockReturnValue(mockSocket as never);

    const provisionalPrinted = false;
    let isDetached = false;
    let guestTokenOwned = false;

    vi.spyOn(apiClient, 'get').mockImplementation(async (url: string, cfg?: { params?: Record<string, unknown> }) => {
      if (url.startsWith('/api/v1/public/menu')) {
        if (guestTokenOwned || cfg?.params?.joinCurrentOrder === '1') {
          return {
            orderMode: 'DINE_IN',
            table: {
              tableId: 10,
              tableName: 'Bàn 10',
              status: 'OCCUPIED',
              activeOrderId: 501,
              isJoinCurrentAvailable: !provisionalPrinted,
              provisionalPrinted,
            },
            stations: [],
            categories: [{ id: 1, code: 'MI', name: 'Mì Cay', sortOrder: 1 }],
            activeOrder: {
              orderId: 501,
              orderCode: 'HD-ACT-501',
              status: 'SERVING',
              tableLabel: 'Bàn 10',
              tableSeatState: isDetached ? 'DETACHED' : 'SEATED',
              tableReleasedAt: isDetached ? '2026-12-06T12:10:00.000Z' : null,
              subtotalAmount: 55000,
              discountAmount: 0,
              totalAmount: 55000,
              items: [
                {
                  id: 1,
                  productId: 11,
                  productName: 'Mì Kim Chi Hải Sản',
                  quantity: 1,
                  unitPrice: 55000,
                  lineTotal: 55000,
                  batchNo: 1,
                  kitchenStatus: 'PRINTED',
                  itemNote: null,
                  modifiers: [],
                  createdAt: '2026-12-06T12:00:00.000Z',
                },
              ],
              createdAt: '2026-12-06T12:00:00.000Z',
            },
            guestSessionToken: 'g'.repeat(64),
            products: sampleProducts,
            updatedAt: '2026-12-06T12:00:00.000Z',
          };
        }
        return {
          orderMode: 'DINE_IN',
          table: {
            tableId: 10,
            tableName: 'Bàn 10',
            status: 'OCCUPIED',
            activeOrderId: null,
            isJoinCurrentAvailable: !provisionalPrinted,
            provisionalPrinted,
          },
          stations: [],
          categories: [{ id: 1, code: 'MI', name: 'Mì Cay', sortOrder: 1 }],
          activeOrder: null,
          products: sampleProducts,
          updatedAt: '2026-12-06T12:00:00.000Z',
        };
      }
      throw new Error(`Unexpected GET ${url}`);
    });

    const postSpy = vi.spyOn(apiClient, 'post').mockImplementation(async (url: string, body?: unknown) => {
      if (url === '/api/v1/public/orders/qr') {
        const typed = body as { guestIntent?: string };
        if (typed.guestIntent === 'JOIN_CURRENT' && isDetached) {
          throw new ApiClientError({
            statusCode: 409,
            error: 'Conflict',
            message: 'Order detached',
            code: ErrorCodes.POS_ORDER_DETACHED_FOR_CHECKOUT,
          });
        }
        return {
          orderId: 502,
          activeOrderId: 502,
          orderCode: 'HD-QUE-502',
          currentTableLabel: 'Bàn 10',
          status: 'PENDING',
          batchNo: 1,
          totalAmount: 55000,
          guestSessionToken: 'q'.repeat(64),
        };
      }
      throw new Error(`Unexpected POST ${url}`);
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <StoreSettingsContext.Provider
          value={{ settings: { ...DEFAULT_STORE_SETTINGS, updatedAt: '2026-12-06T12:00:00.000Z', assets: { logo: null, favicon: null, qrLogo: null } }, messages: undefined, query: {} as never }}
        >
          <MemoryRouter initialEntries={[`/q/${TEST_QR_TOKEN}`]}>
            <Routes>
              <Route path="/q/:token" element={<QrOrderPage />} />
            </Routes>
          </MemoryRouter>
        </StoreSettingsContext.Provider>
      </QueryClientProvider>,
    );

    // 1. Subtle "Bạn đã đặt món tại bàn này trước đó phải không?" pill shown while activeOrder hides Guest A's items
    const optInBar = await screen.findByTestId('qr-join-current-optin-bar');
    expect(optInBar).toHaveTextContent('Bạn đã đặt món tại bàn này trước đó phải không?');
    expect(screen.getByTestId('qr-join-current-btn')).toHaveTextContent('Xem món đã gọi');
    expect(screen.queryByTestId('qr-placed-orders-bar')).not.toBeInTheDocument();

    // 2. Add 1 dish and hit submit -> QrOccupiedTableChoiceSheet opens -> pick "Tôi là khách mới" -> confirm dialog
    fireEvent.click(screen.getByRole('button', { name: 'Chọn' }));
    fireEvent.click(await screen.findByTestId('confirm-modifier-btn'));
    fireEvent.click(await screen.findByTestId('qr-submit-order-btn'));

    await screen.findByTestId('qr-occupied-choice-sheet');
    fireEvent.click(screen.getByTestId('qr-choice-new-guest-btn'));
    expect(postSpy).not.toHaveBeenCalled();

    const confirmDialog = await screen.findByTestId('qr-occupied-confirm-dialog');
    expect(confirmDialog).toHaveTextContent('Bạn là khách mới tại Bàn 10?');
    fireEvent.click(screen.getByTestId('qr-choice-confirm-submit-btn'));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/api/v1/public/orders/qr',
        expect.objectContaining({ guestIntent: 'NEW_GUEST' }),
        expect.anything(),
      );
    });

    // 3. Test opt-in Join -> DETACHED read-only banner locks submit controls
    isDetached = true;
    guestTokenOwned = true;
    await qc.invalidateQueries({ queryKey: ['public-menu', TEST_QR_TOKEN] });
    await screen.findByTestId('qr-detached-checkout-banner');
  });

  it('requires explicit confirmation checkbox on CashflowPage when detached counter orders exist and navigates to /pos', async () => {
    function LocationEcho() {
      const loc = useLocation();
      return <div data-testid="current-route">{loc.pathname}</div>;
    }

    vi.spyOn(apiClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/api/v1/cashflow/preview') {
        return {
          settlementDate: '2026-12-06',
          shiftName: 'CA_NGAY',
          blindMode: true,
          openingBudget: 500000,
          totalCashSales: null,
          totalTransferSales: null,
          totalCashImports: null,
          expectedCashInDrawer: null,
          counterSettlingSummary: {
            count: 2,
            totalAmount: 245000,
            orders: [
              { orderId: 501, orderCode: 'HD-501', tableId: 10, tableLabel: 'Bàn 10', totalAmount: 145000 },
              { orderId: 502, orderCode: 'HD-502', tableId: 8, tableLabel: 'Bàn 08', totalAmount: 100000 },
            ],
          },
        };
      }
      if (url.startsWith('/api/v1/cashflow/settlements')) {
        return { page: 1, limit: 20, total: 0, items: [] };
      }
      return {};
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(
      <QueryProvider client={qc}>
        <MemoryRouter initialEntries={['/cashflow']}>
          <Routes>
            <Route path="/cashflow" element={<><LocationEcho /><CashflowPage /></>} />
            <Route path="/pos" element={<LocationEcho />} />
          </Routes>
        </MemoryRouter>
      </QueryProvider>,
    );

    const warning = await screen.findByTestId('cashflow-detached-warning');
    expect(warning).toHaveTextContent('245.000 đ');
    const settleBtn = screen.getByTestId('submit-settlement-btn');
    expect(settleBtn).toBeDisabled();

    fireEvent.click(screen.getByTestId('cashflow-ack-detached-checkbox'));
    expect(settleBtn).not.toBeDisabled();

    fireEvent.click(screen.getByTestId('cashflow-open-pos-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('current-route')).toHaveTextContent('/pos');
    });
  });

  it('hides join-current option on QrOccupiedTableChoiceSheet when canJoinCurrent=false and omits reverse join hint in confirm dialog', async () => {
    const onSelectNewGuest = vi.fn();
    render(
      <QrOccupiedTableChoiceSheet
        open
        onOpenChange={() => undefined}
        tableName="Bàn 10"
        cartCount={2}
        isSubmitting={false}
        isJoining={false}
        canJoinCurrent={false}
        onSelectNewGuest={onSelectNewGuest}
        onSelectJoinCurrent={() => undefined}
        onInspectCurrentOrder={() => undefined}
      />,
    );

    expect(screen.getByTestId('qr-choice-new-guest-btn')).toBeInTheDocument();
    expect(screen.queryByTestId('qr-choice-join-current-btn')).not.toBeInTheDocument();
    expect(screen.queryByTestId('qr-choice-inspect-current-btn')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('qr-choice-new-guest-btn'));
    const confirmDialog = await screen.findByTestId('qr-occupied-confirm-dialog');
    expect(confirmDialog).toHaveTextContent('Bạn là khách mới tại Bàn 10?');
    expect(confirmDialog).not.toHaveTextContent('Nếu bạn đi cùng nhóm đã gọi món trước đó');
    fireEvent.click(screen.getByTestId('qr-choice-confirm-submit-btn'));
    expect(onSelectNewGuest).toHaveBeenCalledTimes(1);
  });

  it('orders "Nhóm tôi đã gọi món trước đó" first on QrOccupiedTableChoiceSheet, avoids "Bàn Bàn", and requires confirmation before submitting', async () => {
    const onSelectJoinCurrent = vi.fn();
    const onOpenChange = vi.fn();
    render(
      <QrOccupiedTableChoiceSheet
        open
        onOpenChange={onOpenChange}
        tableName="Bàn 30"
        cartCount={1}
        isSubmitting={false}
        isJoining={false}
        canJoinCurrent
        onSelectNewGuest={() => undefined}
        onSelectJoinCurrent={onSelectJoinCurrent}
        onInspectCurrentOrder={() => undefined}
      />,
    );

    const sheet = screen.getByTestId('qr-occupied-choice-sheet');
    expect(sheet).toHaveTextContent('Bàn 30 hiện đang có đơn tại bàn');
    expect(sheet.textContent).not.toContain('Bàn Bàn');

    const joinBtn = screen.getByTestId('qr-choice-join-current-btn');
    const newGuestBtn = screen.getByTestId('qr-choice-new-guest-btn');
    expect(joinBtn).toHaveTextContent('Nhóm tôi đã gọi món trước đó');
    // Join-current appears before new-guest in DOM order
    expect(
      joinBtn.compareDocumentPosition(newGuestBtn) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    fireEvent.click(joinBtn);
    expect(onSelectJoinCurrent).not.toHaveBeenCalled();

    const confirmDialog = await screen.findByTestId('qr-occupied-confirm-dialog');
    expect(confirmDialog).toHaveTextContent('Xác nhận gọi thêm cùng nhóm?');
    expect(confirmDialog).toHaveTextContent('Nếu bạn là khách mới ngồi vào bàn, hãy bấm "Chọn lại".');

    // Cancel returns cleanly to the choice sheet without closing it
    fireEvent.click(screen.getByTestId('qr-choice-confirm-cancel-btn'));
    await waitFor(() => {
      expect(screen.queryByTestId('qr-occupied-confirm-dialog')).not.toBeInTheDocument();
    });
    expect(onSelectJoinCurrent).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalledWith(false);

    // Confirm triggers submit callback
    fireEvent.click(joinBtn);
    await screen.findByTestId('qr-occupied-confirm-dialog');
    fireEvent.click(screen.getByTestId('qr-choice-confirm-submit-btn'));
    expect(onSelectJoinCurrent).toHaveBeenCalledTimes(1);
  });

  it('previews existing table order items on first click of "Xem món đã gọi" without binding session until confirmed', async () => {
    let menuFetchCount = 0;
    vi.spyOn(apiClient, 'get').mockImplementation(async (url: string, config?: unknown) => {
      const cfg = config as { params?: Record<string, string>; headers?: Record<string, string> } | undefined;
      if (url === '/api/v1/store-settings/public') {
        return {
          ...DEFAULT_STORE_SETTINGS,
          updatedAt: '2026-12-06T12:00:00.000Z',
          assets: { logo: null, favicon: null, qrLogo: null },
        };
      }
      if (url.startsWith('/api/v1/public/menu')) {
        menuFetchCount += 1;
        const hasGuestSession = Boolean(cfg?.headers?.['x-qr-guest-session']);
        if (hasGuestSession || cfg?.params?.joinCurrentOrder === '1') {
          return {
            orderMode: 'DINE_IN',
            table: {
              tableId: 30,
              tableName: 'Bàn 30',
              status: 'OCCUPIED',
              activeOrderId: 701,
              isJoinCurrentAvailable: true,
              provisionalPrinted: false,
            },
            stations: [],
            categories: [{ id: 1, code: 'MI', name: 'Mì Cay', sortOrder: 1 }],
            activeOrder: {
              orderId: 701,
              orderCode: 'HD-ACT-701',
              status: 'SERVING',
              tableLabel: 'Bàn 30',
              tableSeatState: 'SEATED',
              tableReleasedAt: null,
              subtotalAmount: 55000,
              discountAmount: 0,
              totalAmount: 55000,
              items: [
                {
                  id: 1,
                  productId: 11,
                  productName: 'Mì Kim Chi Hải Sản',
                  quantity: 1,
                  unitPrice: 55000,
                  lineTotal: 55000,
                  batchNo: 1,
                  kitchenStatus: 'PRINTED',
                  itemNote: null,
                  modifiers: [],
                  createdAt: '2026-12-06T12:00:00.000Z',
                },
              ],
              createdAt: '2026-12-06T12:00:00.000Z',
            },
            guestSessionToken: 'g'.repeat(64),
            products: sampleProducts,
            updatedAt: '2026-12-06T12:00:00.000Z',
          };
        }
        return {
          orderMode: 'DINE_IN',
          table: {
            tableId: 30,
            tableName: 'Bàn 30',
            status: 'OCCUPIED',
            activeOrderId: null,
            isJoinCurrentAvailable: true,
            provisionalPrinted: false,
          },
          stations: [],
          categories: [{ id: 1, code: 'MI', name: 'Mì Cay', sortOrder: 1 }],
          activeOrder: null,
          products: sampleProducts,
          updatedAt: '2026-12-06T12:00:00.000Z',
        };
      }
      throw new Error(`Unexpected GET ${url}`);
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <StoreSettingsContext.Provider
          value={{
            settings: {
              ...DEFAULT_STORE_SETTINGS,
              updatedAt: '2026-12-06T12:00:00.000Z',
              assets: { logo: null, favicon: null, qrLogo: null },
            },
            messages: undefined,
            query: {} as never,
          }}
        >
          <MemoryRouter initialEntries={[`/q/${TEST_QR_TOKEN}`]}>
            <Routes>
              <Route path="/q/:token" element={<QrOrderPage />} />
            </Routes>
          </MemoryRouter>
        </StoreSettingsContext.Provider>
      </QueryClientProvider>,
    );

    const previewBtn = await screen.findByTestId('qr-join-current-btn');
    const fetchesBeforeClick = menuFetchCount;
    fireEvent.click(previewBtn);

    // First click immediately renders existing dishes inside preview sheet, without background cache wipe
    const placedSheet = await screen.findByTestId('qr-placed-orders-sheet');
    expect(placedSheet).toHaveTextContent('Mì Kim Chi Hải Sản');
    expect(screen.getByTestId('qr-placed-preview-notice')).toBeInTheDocument();
    expect(menuFetchCount).toBe(fetchesBeforeClick + 1);

    // Declining keeps guest unattached (opt-in bar remains visible, sessionStorage not bound)
    fireEvent.click(screen.getByTestId('qr-preview-decline-join-btn'));
    await waitFor(() => {
      expect(screen.queryByTestId('qr-placed-orders-sheet')).not.toBeInTheDocument();
    });
    expect(screen.getByTestId('qr-join-current-optin-bar')).toBeInTheDocument();
    const storedAfterDecline = JSON.parse(
      sessionStorage.getItem(`fnb_qr_session_${TEST_QR_TOKEN}`) ?? '{}',
    ) as { activeOrderId?: number | null; guestSessionToken?: string | null };
    expect(storedAfterDecline.activeOrderId ?? null).toBeNull();
    expect(storedAfterDecline.guestSessionToken ?? null).toBeNull();

    // Confirming binds the session cleanly and hides the opt-in bar while keeping active order bar
    fireEvent.click(screen.getByTestId('qr-join-current-btn'));
    await screen.findByTestId('qr-preview-confirm-join-btn');
    fireEvent.click(screen.getByTestId('qr-preview-confirm-join-btn'));
    await waitFor(() => {
      expect(screen.queryByTestId('qr-join-current-optin-bar')).not.toBeInTheDocument();
    });
    expect(screen.getByTestId('qr-placed-orders-bar')).toBeInTheDocument();
    const storedAfterConfirm = JSON.parse(
      sessionStorage.getItem(`fnb_qr_session_${TEST_QR_TOKEN}`) ?? '{}',
    ) as { activeOrderId?: number | null; guestSessionToken?: string | null };
    expect(storedAfterConfirm.activeOrderId).toBe(701);
    expect(storedAfterConfirm.guestSessionToken).toBe('g'.repeat(64));
  });

  it('disables release-and-promote action on QueuedOrderConfirmDialog when current active order is PENDING', () => {
    const queuedOrder = makeOrderDetail({
      orderId: 602,
      orderCode: 'HD-QUE-602',
      status: 'PENDING',
      tableSeatState: 'QUEUED',
      tableCurrentActiveOrder: {
        orderId: 601,
        orderCode: 'HD-ACT-601',
        orderType: 'DINE_IN',
        tableId: 10,
        tableLabel: 'Bàn 10',
        takeawayNumber: null,
        tableSeatState: 'SEATED',
        status: 'PENDING',
        totalAmount: 55000,
        createdAt: '2026-12-06T12:00:00.000Z',
      },
    });

    render(
      <QueuedOrderConfirmDialog
        open
        onOpenChange={() => undefined}
        action="approve"
        queuedOrder={queuedOrder}
        isSubmitting={false}
        isMerging={false}
        onConfirmReleaseAndProceed={() => undefined}
        onMergeInstead={() => undefined}
      />,
    );

    expect(screen.getByTestId('queued-confirm-pending-warning')).toBeInTheDocument();
    expect(screen.getByTestId('confirm-release-and-promote-btn')).toBeDisabled();
    expect(screen.getByTestId('merge-queued-instead-btn')).not.toBeDisabled();
  });

  it('shows Giờ vào HH:mm · Xp for both seated and queued orders in TableDualOrderPopover', () => {
    const nowMs = new Date('2026-12-15T14:00:00.000Z').getTime();
    const activeCreatedAt = new Date(nowMs - 42 * 60_000).toISOString();
    const queuedCreatedAt = new Date(nowMs - 3 * 60_000).toISOString();

    render(
      <TableDualOrderPopover
        table={{
          id: 10,
          name: 'Bàn 10',
          status: 'OCCUPIED',
          qrToken: 'qr-10',
          activeOrderId: 501,
          activeOrder: {
            orderId: 501,
            orderCode: 'HD-ACT-501',
            orderType: 'DINE_IN',
            tableId: 10,
            tableLabel: 'Bàn 10',
            takeawayNumber: null,
            tableSeatState: 'SEATED',
            status: 'SERVING',
            totalAmount: 185000,
            createdAt: activeCreatedAt,
          },
          queuedOrder: {
            orderId: 502,
            orderCode: 'HD-QUE-502',
            orderType: 'DINE_IN',
            tableId: 10,
            tableLabel: 'Bàn 10',
            takeawayNumber: null,
            tableSeatState: 'QUEUED',
            status: 'PENDING',
            totalAmount: 65000,
            createdAt: queuedCreatedAt,
          },
        }}
        nowMs={nowMs}
        onOpenChange={() => undefined}
        onSelectOrder={() => undefined}
      />,
    );

    expect(screen.getByTestId('dual-order-active-time')).toHaveTextContent(
      `Giờ vào ${formatClockTime(activeCreatedAt)} · 42p`,
    );
    expect(screen.getByTestId('dual-order-queued-time')).toHaveTextContent(
      `Giờ vào ${formatClockTime(queuedCreatedAt)} · 3p`,
    );
  });
});
