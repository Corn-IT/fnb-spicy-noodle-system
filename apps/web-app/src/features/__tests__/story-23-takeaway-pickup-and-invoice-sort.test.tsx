import { QueryClient } from '@tanstack/react-query';
import {
  DEFAULT_STORE_SETTINGS,
  type OrderDetailResponse,
  type PosTableGridResponse,
  type Product,
  type PublicMenuResponse,
  UserPermissionsSchema,
} from '@fnb/shared';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import * as React from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  KitchenSplitSlip,
  ThermalPrintProvider,
  useThermalPrinter,
} from '@/components/print-slips';
import { Toaster, useToastStore } from '@/components/ui/toast';
import { InvoicesPage } from '@/features/invoices';
import { PosUnifiedPage } from '@/features/pos-counter';
import { CheckoutConfirmDialog } from '@/features/pos-counter/components/checkout-confirm-dialog';
import { ProductOptionsDialog } from '@/features/pos-counter/components/product-options-dialog';
import { TouchTableBoard } from '@/features/pos-counter/touch/touch-table-board';
import { QrOrderPage } from '@/features/qr-order';
import { apiClient } from '@/lib/api-client';
import * as excelExport from '@/lib/excel-export';
import * as socketClient from '@/lib/socket-client';
import { QueryProvider } from '@/providers/query-provider';
import { SocketProvider } from '@/providers/socket-provider';
import { StoreSettingsContext } from '@/hooks/use-store-settings';
import { useAuthStore } from '@/stores/auth.store';

const cashierUser = {
  id: 2,
  employeeId: 12,
  username: 'cashier01',
  fullName: 'Nguyễn Văn Anh',
  isSuperAdmin: false,
  permissions: UserPermissionsSchema.parse({
    pos: {
      view: true,
      create: true,
      update: true,
      splitKitchen: true,
      tableAction: true,
      checkout: true,
    },
    invoices: { view: true, reprint: true, export: true },
  }),
};

const sampleProducts: Product[] = [
  {
    id: 11,
    categoryId: 10,
    categoryName: 'Mì Cay',
    station: 'BEP_NAU',
    name: 'Mì Kim Chi Hải Sản',
    subtitle: 'Mực tôm tươi',
    price: 59000,
    isAvailable: true,
    sortOrder: 1,
    imageUrl: null,
    comboItems: [],
    modifierGroups: [],
  },
  {
    id: 12,
    categoryId: 20,
    categoryName: 'Trà Sữa',
    station: 'PHA_CHE',
    name: 'Trà Đào Cam Sả',
    subtitle: null,
    price: 30000,
    isAvailable: true,
    sortOrder: 2,
    imageUrl: null,
    comboItems: [],
    modifierGroups: [],
  },
];

function renderWithPosShell(ui: React.ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <MemoryRouter initialEntries={['/pos']}>
      <QueryProvider client={queryClient}>
        <SocketProvider>
          <ThermalPrintProvider>
            {ui}
            <Toaster />
          </ThermalPrintProvider>
        </SocketProvider>
      </QueryProvider>
    </MemoryRouter>,
  );
}

describe('Story 23 — Mixed Takeaway Add-on, Pre-Paid Waiting Pickup Queue & Invoices Sorting', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    useToastStore.getState().clearToasts();
    useAuthStore.getState().setAuth({
      accessToken: 'test-token',
      user: cashierUser,
    });
    vi.spyOn(window, 'print').mockImplementation(() => {});
    vi.spyOn(socketClient, 'connectPosSocket').mockReturnValue({
      on: vi.fn(),
      off: vi.fn(),
      emit: vi.fn(),
      disconnect: vi.fn(),
    } as never);
  });

  afterEach(() => {
    vi.useRealTimers();
    useAuthStore.getState().clearAuth();
  });

  it('1. Mixed QR (Batch 1) + POS (Batch 2) takeaway toggle syncs only POS NEW items and auto-resets after splitKitchen', async () => {
    const mixedOrder: OrderDetailResponse = {
      orderId: 501,
      orderCode: 'HD-20261217-0501',
      orderType: 'DINE_IN',
      orderSource: 'QR_CODE',
      tableId: 7,
      tableLabel: 'Bàn 07',
      takeawayNumber: null,
      status: 'SERVING',
      paymentMethod: null,
      cashAmount: 0,
      transferAmount: 0,
      subtotalAmount: 89000,
      discountAmount: 0,
      totalAmount: 89000,
      note: null,
      createdAt: '2026-12-17T03:00:00.000Z',
      paidAt: null,
      tableTransferLogs: [],
      items: [
        {
          id: 901,
          productId: 11,
          name: 'Mì Kim Chi Hải Sản',
          quantity: 1,
          unitPrice: 59000,
          lineTotal: 59000,
          modifiers: [],
          pricedModifiers: [],
          modifierSelections: [],
          itemNote: null,
          batchNo: 1,
          itemSource: 'QR_CODE',
          kitchenStatus: 'NEW',
          isTakeaway: false,
        },
        {
          id: 902,
          productId: 12,
          name: 'Trà Đào Cam Sả',
          quantity: 1,
          unitPrice: 30000,
          lineTotal: 30000,
          modifiers: [],
          pricedModifiers: [],
          modifierSelections: [],
          itemNote: null,
          batchNo: 2,
          itemSource: 'POS_COUNTER',
          kitchenStatus: 'NEW',
          isTakeaway: false,
        },
      ],
    };

    const grid: PosTableGridResponse = {
      tables: [
        {
          id: 7,
          name: 'Bàn 07',
          status: 'OCCUPIED',
          activeOrderId: 501,
          activeOrder: {
            orderId: 501,
            orderCode: 'HD-20261217-0501',
            orderType: 'DINE_IN',
            status: 'SERVING',
            takeawayNumber: null,
            tableId: 7,
            tableLabel: 'Bàn 07',
            totalAmount: 89000,
            createdAt: '2026-12-17T03:00:00.000Z',
            hasUnprintedItems: true,
          },
        },
      ],
      takeaways: [],
    };

    vi.spyOn(apiClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/api/v1/pos/tables') return grid;
      if (url === '/api/v1/pos/drafts') return { drafts: [] };
      if (url === '/api/v1/menu/products') return { items: sampleProducts };
      if (url === '/api/v1/pos/orders/501') return mixedOrder;
      return {};
    });

    const patchSpy = vi.spyOn(apiClient, 'patch').mockResolvedValue({
      orderId: 501,
      totalAmount: 89000,
      requireCancellationSlip: false,
      kitchenCancellationSlips: [],
    });
    const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValue({
      batchNo: 2,
      tickets: [
        {
          station: 'PHA_CHE',
          stationTitle: 'QUẦY NƯỚC UỐNG',
          logoType: 'DRINK_CUP',
          batchNo: 2,
          batchLabel: '[GỌI THÊM - LƯỢT 2 • MANG VỀ]',
          items: [{ name: 'Trà Đào Cam Sả', qty: 1, modifiers: [], modifierDetails: [], note: '', isTakeaway: true }],
        },
      ],
    });

    renderWithPosShell(<PosUnifiedPage />);
    fireEvent.click(await screen.findByTestId('table-card-7'));
    await screen.findByTestId('invoice-item-902');

    // Toggle Mang về in invoice panel -> syncs ONLY item 902 (POS_COUNTER NEW), leaves 901 (QR_CODE NEW) untouched
    fireEvent.click(await screen.findByTestId('invoice-addon-mode-takeaway'));
    await waitFor(() => {
      expect(patchSpy).toHaveBeenCalledWith('/api/v1/pos/orders/501/items', {
        updates: [{ orderItemId: 902, isTakeaway: true }],
      });
    });

    // Click Split Kitchen -> auto-resets addon toggle back to Dùng tại bàn
    fireEvent.click(await screen.findByTestId('btn-split-kitchen'));
    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith('/api/v1/pos/orders/501/split-kitchen');
    });
    await waitFor(() => {
      expect(screen.getByTestId('invoice-addon-mode-dine-in')).toHaveAttribute('aria-pressed', 'true');
    });
  });

  it('2. ProductOptionsDialog renders takeaway toggle for DINE_IN (and hides it for TAKEAWAY) and preserves isTakeaway choice', () => {
    const onConfirm = vi.fn();
    const { rerender } = render(
      <ProductOptionsDialog
        product={sampleProducts[0]!}
        showTakeawayToggle
        defaultIsTakeaway={false}
        onClose={() => {}}
        onConfirm={onConfirm}
      />,
    );

    expect(screen.getByTestId('pos-item-takeaway-toggle')).toBeInTheDocument();
    expect(screen.getByTestId('pos-modal-mode-dine-in')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByTestId('pos-modal-mode-takeaway'));
    expect(screen.getByTestId('pos-modal-mode-takeaway')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByTestId('pos-confirm-modifier-btn'));

    expect(onConfirm).toHaveBeenCalledWith(
      expect.objectContaining({
        productId: 11,
        isTakeaway: true,
      }),
    );

    rerender(
      <ProductOptionsDialog
        product={sampleProducts[0]!}
        showTakeawayToggle={false}
        onClose={() => {}}
        onConfirm={onConfirm}
      />,
    );
    expect(screen.queryByTestId('pos-item-takeaway-toggle')).not.toBeInTheDocument();
  });

  it('3. CheckoutConfirmDialog defaults TAKEAWAY to WAITING_PICKUP + splitKitchenOnCheckout=true (when NEW items exist) and hides selector for DINE_IN', () => {
    const onConfirmCheckout = vi.fn();
    const takeawayOrder: OrderDetailResponse = {
      orderId: 601,
      orderCode: 'HD-601',
      orderType: 'TAKEAWAY',
      orderSource: 'POS_COUNTER',
      tableId: null,
      tableLabel: null,
      takeawayNumber: 3,
      status: 'SERVING',
      paymentMethod: null,
      cashAmount: 0,
      transferAmount: 0,
      totalAmount: 59000,
      note: null,
      createdAt: '2026-12-17T03:00:00.000Z',
      paidAt: null,
      tableTransferLogs: [],
      items: [
        {
          id: 1,
          productId: 11,
          name: 'Mì Kim Chi Hải Sản',
          quantity: 1,
          unitPrice: 59000,
          lineTotal: 59000,
          modifiers: [],
          itemNote: null,
          batchNo: 1,
          kitchenStatus: 'NEW',
          isTakeaway: true,
        },
      ],
    };

    const { rerender } = render(
      <CheckoutConfirmDialog
        open
        onOpenChange={() => {}}
        order={takeawayOrder}
        isSubmitting={false}
        onConfirmCheckout={onConfirmCheckout}
      />,
    );

    expect(screen.getByTestId('checkout-takeaway-pickup-mode')).toBeInTheDocument();
    expect(screen.getByTestId('checkout-pickup-waiting-btn')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('checkout-auto-split-warning')).toBeInTheDocument();
    expect(screen.getByTestId('checkout-auto-split-kitchen')).toBeChecked();

    fireEvent.click(screen.getByTestId('checkout-confirm-print-btn'));
    expect(onConfirmCheckout).toHaveBeenLastCalledWith({
      paymentMethod: 'CASH',
      cashAmount: 59000,
      transferAmount: 0,
      totalAmount: 59000,
      printReceipt: true,
      holdForTakeawayPickup: true,
      splitKitchenOnCheckout: true,
    });

    // Switch to HANDED_OVER + uncheck auto split
    fireEvent.click(screen.getByTestId('checkout-pickup-done-btn'));
    fireEvent.click(screen.getByTestId('checkout-auto-split-kitchen'));
    fireEvent.click(screen.getByTestId('checkout-confirm-noprint-btn'));
    expect(onConfirmCheckout).toHaveBeenLastCalledWith({
      paymentMethod: 'CASH',
      cashAmount: 59000,
      transferAmount: 0,
      totalAmount: 59000,
      printReceipt: false,
      holdForTakeawayPickup: false,
      splitKitchenOnCheckout: false,
    });

    // DINE_IN hides takeaway pickup selector
    rerender(
      <CheckoutConfirmDialog
        open
        onOpenChange={() => {}}
        order={{ ...takeawayOrder, orderType: 'DINE_IN', tableId: 4, tableLabel: 'Bàn 04', takeawayNumber: null }}
        isSubmitting={false}
        onConfirmCheckout={onConfirmCheckout}
      />,
    );
    expect(screen.queryByTestId('checkout-takeaway-pickup-mode')).not.toBeInTheDocument();
  });

  it('4. Waiting-Pickup cards (overdue >= 20p & unprinted badge), 1-tap handover + 8s undo toast & bulk handover-all work across Desktop & Touch', async () => {
    const overduePaidAt = new Date(Date.now() - 25 * 60_000).toISOString();
    const freshPaidAt = new Date(Date.now() - 2 * 60_000).toISOString();

    const grid: PosTableGridResponse = {
      tables: [],
      takeaways: [
        {
          orderId: 701,
          orderCode: 'HD-701',
          orderType: 'TAKEAWAY',
          status: 'PAID',
          takeawayPickupStatus: 'WAITING_PICKUP',
          takeawayNumber: 1,
          tableId: null,
          tableLabel: 'Mang về #1',
          totalAmount: 59000,
          createdAt: overduePaidAt,
          paidAt: overduePaidAt,
          hasUnprintedItems: true,
        },
        {
          orderId: 702,
          orderCode: 'HD-702',
          orderType: 'TAKEAWAY',
          status: 'PAID',
          takeawayPickupStatus: 'WAITING_PICKUP',
          takeawayNumber: 2,
          tableId: null,
          tableLabel: 'Mang về #2',
          totalAmount: 30000,
          createdAt: freshPaidAt,
          paidAt: freshPaidAt,
          hasUnprintedItems: false,
        },
      ],
    };

    const waitingDetail: OrderDetailResponse = {
      orderId: 701,
      orderCode: 'HD-701',
      orderType: 'TAKEAWAY',
      orderSource: 'POS_COUNTER',
      tableId: null,
      tableLabel: null,
      takeawayNumber: 1,
      status: 'PAID',
      takeawayPickupStatus: 'WAITING_PICKUP',
      paymentMethod: 'CASH',
      cashAmount: 59000,
      transferAmount: 0,
      totalAmount: 59000,
      note: null,
      createdAt: overduePaidAt,
      paidAt: overduePaidAt,
      tableTransferLogs: [],
      items: [
        {
          id: 1,
          productId: 11,
          name: 'Mì Kim Chi Hải Sản',
          quantity: 1,
          unitPrice: 59000,
          lineTotal: 59000,
          modifiers: [],
          itemNote: null,
          batchNo: 1,
          kitchenStatus: 'NEW',
          isTakeaway: true,
        },
      ],
    };

    vi.spyOn(apiClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/api/v1/pos/tables') return grid;
      if (url === '/api/v1/pos/drafts') return { drafts: [] };
      if (url === '/api/v1/menu/products') return { items: sampleProducts };
      if (url === '/api/v1/pos/orders/701') return waitingDetail;
      return {};
    });

    const postSpy = vi.spyOn(apiClient, 'post').mockImplementation(async (url: string) => {
      if (url === '/api/v1/pos/orders/701/handover') {
        return { orderId: 701, orderCode: 'HD-701', takeawayPickupStatus: 'HANDED_OVER', handedOverAt: new Date().toISOString() };
      }
      if (url === '/api/v1/pos/orders/701/undo-handover') {
        return { orderId: 701, orderCode: 'HD-701', takeawayPickupStatus: 'WAITING_PICKUP', handedOverAt: null };
      }
      if (url === '/api/v1/pos/takeaways/handover-all') {
        return { count: 2, orderIds: [701, 702] };
      }
      return {};
    });

    renderWithPosShell(<PosUnifiedPage />);

    const card1 = await screen.findByTestId('takeaway-card-701');
    const card2 = await screen.findByTestId('takeaway-card-702');
    expect(card1).toHaveAttribute('data-pickup-state', 'WAITING_PICKUP');
    expect(card1).toHaveAttribute('data-pickup-overdue', 'true');
    expect(card2).not.toHaveAttribute('data-pickup-overdue', 'true');
    expect(screen.getByTestId('takeaway-unprinted-badge-701')).toBeInTheDocument();

    // Open card 701 -> read-only waiting banner + split-kitchen + handover action
    fireEvent.click(card1);
    expect(await screen.findByTestId('invoice-waiting-pickup-banner')).toBeInTheDocument();
    expect(screen.getByTestId('btn-split-kitchen-waiting-pickup')).toBeInTheDocument();

    // Handover + 8s Hoàn tác toast
    fireEvent.click(screen.getByTestId('btn-handover-takeaway'));
    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith('/api/v1/pos/orders/701/handover', {});
    });
    const undoBtn = await screen.findByTestId('toast-action-btn');
    fireEvent.click(undoBtn);
    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith('/api/v1/pos/orders/701/undo-handover', {});
    });

    // Bulk handover-all dialog
    fireEvent.click(screen.getByTestId('btn-handover-all-takeaways'));
    expect(await screen.findByTestId('handover-all-confirm-dialog')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('confirm-handover-all-btn'));
    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith('/api/v1/pos/takeaways/handover-all', {});
    });

    // Also verify TouchTableBoard waiting-pickup cards & handover-all trigger
    const onHandoverAll = vi.fn();
    render(
      <TouchTableBoard
        tab="takeaway"
        tables={[]}
        takeaways={grid.takeaways}
        drafts={[]}
        draftsLoaded
        draftsLoading={false}
        draftsError={false}
        activeDraftId={null}
        onlyOccupied={false}
        nowMs={Date.now()}
        canCreateOrder
        canDeleteDraft
        canHandoverTakeaways
        addonBadgesByOrderId={{}}
        onHandoverAllTakeaways={onHandoverAll}
        onSelectTable={() => {}}
        onSelectTakeaway={() => {}}
        onStartNewTakeaway={() => {}}
        onStartUntargetedDraft={() => {}}
        onResumeDraft={() => {}}
        onDeleteDraft={() => {}}
        onRetryDrafts={() => {}}
      />,
    );
    expect(screen.getByTestId('touch-takeaway-card-701')).toHaveAttribute('data-pickup-overdue', 'true');
    fireEvent.click(screen.getByTestId('touch-handover-all-takeaways'));
    fireEvent.click(await screen.findByTestId('touch-confirm-handover-all-btn'));
    expect(onHandoverAll).toHaveBeenCalledOnce();
  });

  it('5. KitchenSplitSlip displays mixed takeaway batchLabel and ThermalPrintProvider sequences KITCHEN_SPLIT before OFFICIAL_RECEIPT with append:true', async () => {
    render(
      <div id="print-check">
        <KitchenSplitSlip
          orderCode="HD-777"
          tableLabel="BÀN 07"
          printedAt="17/12/2026 10:00:00"
          orderNote={null}
          tickets={[
            {
              station: 'BEP_NAU',
              stationTitle: 'BẾP NẤU (MÌ CAY)',
              logoType: 'CHEF_HAT_NOODLE',
              batchNo: 2,
              batchLabel: '[GỌI THÊM - LƯỢT 2 • MANG VỀ]',
              items: [{ name: 'Mì Kim Chi Bò', qty: 1, modifiers: ['Cấp 1'], note: '', isTakeaway: true }],
            },
          ]}
        />
      </div>,
    );
    expect(screen.getByText('[GỌI THÊM - LƯỢT 2 • MANG VỀ]')).toBeInTheDocument();

    const calls: string[] = [];
    vi.spyOn(window, 'print').mockImplementation(() => {
      const html = document.getElementById('thermal-print-container')?.textContent ?? '';
      if (html.includes('BẾP NẤU')) calls.push('KITCHEN_SPLIT');
      else if (html.includes('HD-800')) calls.push('OFFICIAL_RECEIPT');
    });

    function FifoHarness() {
      const printer = useThermalPrinter();
      return (
        <button
          type="button"
          data-testid="trigger-fifo"
          onClick={() => {
            printer.printKitchenSplit({
              orderCode: 'HD-800',
              tableLabel: 'MANG VỀ #1',
              printedAt: '17/12/2026 10:00:00',
              tickets: [
                {
                  station: 'BEP_NAU',
                  stationTitle: 'BẾP NẤU',
                  logoType: 'CHEF_HAT_NOODLE',
                  batchNo: 1,
                  batchLabel: '[MANG VỀ]',
                  items: [{ name: 'Mì Bò', qty: 1, modifiers: [], note: '' }],
                },
              ],
            });
            printer.printOfficialReceipt(
              {
                orderCode: 'HD-800',
                tableLabel: 'MANG VỀ #1',
                paymentMethod: 'CASH',
                cashAmount: 59000,
                transferAmount: 0,
                totalAmount: 59000,
                items: [{ name: 'Mì Bò', quantity: 1, unitPrice: 59000, lineTotal: 59000, modifiers: [], note: null }],
              },
              { append: true },
            );
          }}
        >
          Print FIFO
        </button>
      );
    }

    render(
      <ThermalPrintProvider>
        <FifoHarness />
      </ThermalPrintProvider>,
    );

    fireEvent.click(screen.getByTestId('trigger-fifo'));
    await waitFor(() => {
      expect(calls).toEqual(['KITCHEN_SPLIT', 'OFFICIAL_RECEIPT']);
    });
  });

  it('6. QR Takeaway keeps ticket open while PAID + WAITING_PICKUP, shows waiting banner + Gọi đơn mới CTA, and ends on HANDED_OVER socket event', async () => {
    const handlers = new Map<string, (payload: unknown) => void>();
    vi.spyOn(socketClient, 'connectPosSocket').mockReturnValue({
      connected: true,
      on: vi.fn((event: string, fn: (payload: unknown) => void) => handlers.set(event, fn)),
      off: vi.fn(),
      emit: vi.fn(),
      disconnect: vi.fn(),
    } as never);

    const qrMenuResponse: PublicMenuResponse = {
      orderMode: 'TAKEAWAY',
      table: {
        tableId: null,
        tableName: 'Mang về #4',
        status: 'OCCUPIED',
        activeOrderId: 901,
      },
      stations: [{ id: 1, code: 'BEP_NAU', name: 'Bếp nấu', sortOrder: 1 }],
      categories: [{ id: 10, code: 'MI', name: 'Mì Cay', stationCode: 'BEP_NAU', sortOrder: 1 }],
      activeOrder: {
        orderId: 901,
        orderCode: 'HD-901',
        status: 'PAID',
        takeawayPickupStatus: 'WAITING_PICKUP',
        paidAt: '2026-12-17T03:01:00.000Z',
        createdAt: '2026-12-17T03:00:00.000Z',
        totalAmount: 59000,
        note: null,
        items: [
          {
            id: 1,
            productId: 11,
            productName: 'Mì Kim Chi Hải Sản',
            quantity: 1,
            unitPrice: 59000,
            lineTotal: 59000,
            batchNo: 1,
            kitchenStatus: 'PRINTED',
            itemNote: null,
            modifiers: [],
            createdAt: '2026-12-17T03:00:00.000Z',
          },
        ],
      },
      products: [
        {
          id: 11,
          categoryId: 10,
          categoryName: 'Mì Cay',
          station: 'BEP_NAU',
          name: 'Mì Kim Chi Hải Sản',
          price: 59000,
          isAvailable: true,
          sortOrder: 1,
          comboItems: [],
          modifierGroups: [],
        },
      ],
      updatedAt: '2026-12-17T03:01:00.000Z',
    };

    vi.spyOn(apiClient, 'get').mockResolvedValue(qrMenuResponse);

    const tk = 'e'.repeat(64);
    sessionStorage.setItem(
      `fnb_qr_session_${tk}`,
      JSON.stringify({
        activeOrderId: 901,
        guestSessionToken: 'signed-tk-token-123456',
        currentTableLabel: 'Mang về #4',
        orderStatus: 'PAID',
        savedAt: Date.now(),
      }),
    );

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    render(
      <MemoryRouter initialEntries={[`/q/${tk}`]}>
        <QueryProvider client={queryClient}>
          <StoreSettingsContext.Provider
            value={{
              settings: {
                ...DEFAULT_STORE_SETTINGS,
                updatedAt: '2026-12-17T00:00:00.000Z',
                assets: { logo: null, favicon: null, qrLogo: null },
              },
            }}
          >
            <Routes>
              <Route path="/q/:token" element={<QrOrderPage />} />
            </Routes>
          </StoreSettingsContext.Provider>
        </QueryProvider>
      </MemoryRouter>,
    );

    const banners = await screen.findAllByTestId('qr-takeaway-waiting-pickup-banner');
    expect(banners.length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByTestId('qr-takeaway-new-order-btn').length).toBeGreaterThanOrEqual(1);

    // Emitting HANDED_OVER finishes ticket cleanly
    const statusHandler = handlers.get('order:status_updated');
    expect(statusHandler).toBeDefined();
    await act(async () => {
      statusHandler?.({ orderId: 901, status: 'PAID', takeawayPickupStatus: 'HANDED_OVER' });
    });
    const endedBanner = await screen.findByTestId('qr-status-banner');
    expect(endedBanner).toHaveTextContent(/Đã bàn giao món/i);
  });

  it('7. /invoices defaults to sortBy=paidAt&sortDir=desc, toggles column headers + mobile sort selector, resets page=1, and exports Excel with active sort', async () => {
    const capturedParams: Array<Record<string, unknown>> = [];
    vi.spyOn(apiClient, 'get').mockImplementation(async (url: string, opts?: { params?: Record<string, unknown> }) => {
      if (url === '/api/v1/invoices') {
        capturedParams.push({ ...(opts?.params ?? {}) });
        return {
          page: Number(opts?.params?.page ?? 1),
          limit: Number(opts?.params?.limit ?? 20),
          total: 45,
          summary: { totalPaidAmount: 500000, totalCashAmount: 300000, totalTransferAmount: 200000 },
          items: [
            {
              orderId: 501,
              orderCode: 'HD-20261217-0001',
              orderType: 'DINE_IN',
              tableId: 5,
              tableLabel: 'Bàn 05',
              takeawayNumber: null,
              status: 'PAID',
              paymentMethod: 'CASH',
              cashAmount: 59000,
              transferAmount: 0,
              totalAmount: 59000,
              createdAt: '2026-12-17T02:00:00.000Z',
              paidAt: '2026-12-17T03:00:00.000Z',
              note: null,
            },
          ],
        };
      }
      return {};
    });
    const exportSpy = vi.spyOn(excelExport, 'exportToExcel').mockImplementation(() => {});

    renderWithPosShell(<InvoicesPage />);
    await screen.findByText('HD-20261217-0001');

    expect(capturedParams[0]).toMatchObject({ sortBy: 'paidAt', sortDir: 'desc', page: 1 });
    expect(screen.getByTestId('invoices-sort-paidAt')).toHaveAttribute('aria-sort', 'descending');
    expect(screen.getByTestId('invoices-sort-orderCode')).toHaveAttribute('aria-sort', 'none');

    // Toggle Thời điểm -> asc
    fireEvent.click(screen.getByTestId('invoices-sort-paidAt'));
    await waitFor(() => {
      expect(capturedParams.at(-1)).toMatchObject({ sortBy: 'paidAt', sortDir: 'asc', page: 1 });
    });
    expect(screen.getByTestId('invoices-sort-paidAt')).toHaveAttribute('aria-sort', 'ascending');

    // Switch to Mã HĐ -> orderCode desc, then click again -> orderCode asc
    fireEvent.click(screen.getByTestId('invoices-sort-orderCode'));
    await waitFor(() => {
      expect(capturedParams.at(-1)).toMatchObject({ sortBy: 'orderCode', sortDir: 'desc', page: 1 });
    });
    fireEvent.click(screen.getByTestId('invoices-sort-orderCode'));
    await waitFor(() => {
      expect(capturedParams.at(-1)).toMatchObject({ sortBy: 'orderCode', sortDir: 'asc', page: 1 });
    });

    // Mobile sort select updates sort cleanly
    fireEvent.change(screen.getByTestId('invoices-mobile-sort-select'), {
      target: { value: 'paidAt:desc' },
    });
    await waitFor(() => {
      expect(capturedParams.at(-1)).toMatchObject({ sortBy: 'paidAt', sortDir: 'desc', page: 1 });
    });

    // Export forwards active sortBy/sortDir
    fireEvent.click(screen.getByTestId('export-invoices-excel-btn'));
    await waitFor(() => {
      expect(exportSpy).toHaveBeenCalledOnce();
    });
    expect(capturedParams.at(-1)).toMatchObject({ sortBy: 'paidAt', sortDir: 'desc' });
  });
});
