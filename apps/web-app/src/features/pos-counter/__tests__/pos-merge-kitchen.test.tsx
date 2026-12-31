import {
  OrderSource,
  OrderStatus,
  OrderType,
  TableActionType,
  type OrderDetailResponse,
  type PosTableGridResponse,
} from '@fnb/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { apiClient } from '@/lib/api-client';
import { posQueryKeys, useTableActionMutation } from '../api/pos.api';
import { TableActionDialog } from '../components/table-action-dialog';
import { TableGridPanel } from '../components/table-grid-panel';
import { useClosedElsewhereGuard } from '../hooks/use-closed-elsewhere-guard';
import { usePosBillingActions } from '../hooks/use-pos-billing-actions';
import { TouchTableBoard } from '../touch/touch-table-board';

const notifyMock = vi.fn();
const notifyErrMock = vi.fn();
vi.mock('@/hooks/use-app-messages', () => ({
  useAppMessages: () => ({
    notify: notifyMock,
    notifyErr: notifyErrMock,
    resolveMessage: (_key: string, fallback?: string) => fallback ?? '',
  }),
}));

vi.mock('@/components/print-slips', () => ({
  useThermalPrinter: () => ({
    printTableTransferNotice: vi.fn(),
    printKitchenTickets: vi.fn(),
    printProvisionalBill: vi.fn(),
    printFinalReceipt: vi.fn(),
  }),
}));

vi.mock('@/stores/auth.store', () => ({
  useAuthStore: (selector: (state: unknown) => unknown) =>
    selector({
      user: {
        id: 1,
        fullName: 'Thu ngân',
        role: 'CASHIER',
        isSuperAdmin: true,
        permissions: {
          pos: { view: true, create: true, update: true, delete: true, splitKitchen: true, tableAction: true, checkout: true },
        },
      },
    }),
}));

const makeOrder = (overrides: Partial<OrderDetailResponse> = {}): OrderDetailResponse => ({
  orderId: 20,
  orderCode: 'HD-20261230-0020',
  orderType: OrderType.DINE_IN,
  orderSource: OrderSource.POS_COUNTER,
  tableId: 2,
  tableLabel: 'Bàn 02',
  takeawayNumber: null,
  status: OrderStatus.SERVING,
  paymentMethod: null,
  cashAmount: 0,
  transferAmount: 0,
  subtotalAmount: 60000,
  discountAmount: 0,
  discountId: null,
  discountSnapshot: null,
  discountWarning: null,
  totalAmount: 60000,
  note: null,
  createdAt: '2026-12-30T08:00:00.000Z',
  paidAt: null,
  tableTransferLogs: [],
  items: [
    {
      id: 201,
      productId: 10,
      name: 'Mì Bò Mỹ',
      quantity: 1,
      unitPrice: 60000,
      lineTotal: 60000,
      modifiers: [],
      itemNote: null,
      batchNo: 1,
      kitchenStatus: 'NEW',
    },
  ],
  ...overrides,
});

const makeTables = (): PosTableGridResponse['tables'] => [
  {
    id: 1,
    name: 'Bàn 01',
    status: 'OCCUPIED',
    activeOrderId: 10,
    activeOrder: {
      orderId: 10,
      orderCode: 'HD-0010',
      orderType: 'DINE_IN',
      tableId: 1,
      tableLabel: 'Bàn 01',
      takeawayNumber: null,
      status: 'SERVING',
      totalAmount: 50000,
      createdAt: '2026-12-30T08:00:00.000Z',
      hasUnprintedItems: true,
    },
  },
  {
    id: 2,
    name: 'Bàn 02',
    status: 'OCCUPIED',
    activeOrderId: 20,
    activeOrder: {
      orderId: 20,
      orderCode: 'HD-0020',
      orderType: 'DINE_IN',
      tableId: 2,
      tableLabel: 'Bàn 02',
      takeawayNumber: null,
      status: 'SERVING',
      totalAmount: 60000,
      createdAt: '2026-12-30T08:00:00.000Z',
      hasUnprintedItems: true,
    },
  },
  {
    id: 3,
    name: 'Bàn 03 (QR)',
    status: 'PENDING',
    activeOrderId: 30,
    activeOrder: {
      orderId: 30,
      orderCode: 'HD-0030',
      orderType: 'DINE_IN',
      tableId: 3,
      tableLabel: 'Bàn 03 (QR)',
      takeawayNumber: null,
      status: 'PENDING',
      totalAmount: 45000,
      createdAt: '2026-12-30T08:00:00.000Z',
      hasUnprintedItems: true,
    },
  },
  {
    id: 4,
    name: 'Bàn 04 (Giữ)',
    status: 'OCCUPIED',
    activeOrderId: 40,
    activeOrder: {
      orderId: 40,
      orderCode: 'HD-0040',
      orderType: 'DINE_IN',
      tableId: 4,
      tableLabel: 'Bàn 04 (Giữ)',
      takeawayNumber: null,
      status: 'SERVING',
      totalAmount: 45000,
      createdAt: '2026-12-30T08:00:00.000Z',
    },
    heldPaidOrder: {
      orderId: 400,
      orderCode: 'HD-0400',
      totalAmount: 90000,
      paidAt: '2026-12-30T07:30:00.000Z',
    },
  },
  {
    id: 5,
    name: 'Bàn 05 (Tách GG)',
    status: 'OCCUPIED',
    activeOrderId: 50,
    activeOrder: {
      orderId: 50,
      orderCode: 'HD-0050',
      orderType: 'DINE_IN',
      tableId: 5,
      tableLabel: 'Bàn 05 (Tách GG)',
      takeawayNumber: null,
      status: 'SERVING',
      totalAmount: 70000,
      createdAt: '2026-12-30T08:00:00.000Z',
      hasDiscountedSplit: true,
    },
  },
  {
    id: 6,
    name: 'Bàn 06 (Trống)',
    status: 'AVAILABLE',
    activeOrderId: null,
    activeOrder: null,
  },
];

describe('POS MERGE, Kitchen Visibility & Multi-Device Sync', () => {
  beforeEach(() => {
    notifyMock.mockClear();
    notifyErrMock.mockClear();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it('useTableActionMutation forces refetchType="all" on inactive targetOrderId cache after MERGE', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');
    queryClient.setQueryData(posQueryKeys.orderDetail(10), makeOrder({ orderId: 10, tableId: 1, tableLabel: 'Bàn 01' }));

    vi.spyOn(apiClient, 'post').mockResolvedValueOnce({
      action: 'MERGE',
      sourceTableId: 2,
      targetTableId: 1,
      targetOrderId: 10,
      provisionalInvalidated: true,
      requireKitchenNoticePrint: false,
    });

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => useTableActionMutation(), { wrapper });

    await act(async () => {
      await result.current.mutateAsync({
        orderId: 20,
        input: { action: TableActionType.MERGE, targetTableId: 1, reason: 'Gộp bàn B vào A' },
      });
    });

    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: posQueryKeys.orderDetail(10),
      refetchType: 'all',
    });
  });

  it('TableActionDialog MERGE includes PENDING target with auto-confirm hint and excludes AVAILABLE, source, heldPaidOrder, and hasDiscountedSplit', async () => {
    const onConfirm = vi.fn();
    render(
      <TableActionDialog
        open
        onOpenChange={vi.fn()}
        order={makeOrder()}
        tables={makeTables()}
        isSubmitting={false}
        onConfirm={onConfirm}
      />,
    );

    fireEvent.click(screen.getByTestId('table-action-type-MERGE'));

    expect(screen.getByTestId('target-table-1')).toBeInTheDocument();
    expect(screen.getByTestId('target-table-3')).toHaveTextContent('QR chờ duyệt · tự xác nhận khi gộp');
    expect(screen.queryByTestId('target-table-2')).not.toBeInTheDocument();
    expect(screen.queryByTestId('target-table-4')).not.toBeInTheDocument();
    expect(screen.queryByTestId('target-table-5')).not.toBeInTheDocument();
    expect(screen.queryByTestId('target-table-6')).not.toBeInTheDocument();

    // Confirm disabled until target selected and reason non-empty
    expect(screen.getByTestId('confirm-table-action-btn')).toBeDisabled();
    fireEvent.click(screen.getByTestId('target-table-3'));
    fireEvent.change(screen.getByTestId('table-action-reason-input'), { target: { value: '   ' } });
    expect(screen.getByTestId('confirm-table-action-btn')).toBeDisabled();
    fireEvent.change(screen.getByTestId('table-action-reason-input'), { target: { value: 'Gộp vào bàn QR' } });
    fireEvent.click(screen.getByTestId('confirm-table-action-btn'));
    expect(onConfirm).toHaveBeenCalledWith({
      action: TableActionType.MERGE,
      targetTableId: 3,
      reason: 'Gộp vào bàn QR',
    });
  });

  it('TableActionDialog shows clean empty state when no valid MERGE targets exist', () => {
    const tables = makeTables().filter((t) => t.id === 2 || t.id === 4 || t.id === 5 || t.id === 6);
    render(
      <TableActionDialog
        open
        onOpenChange={vi.fn()}
        order={makeOrder()}
        tables={tables}
        isSubmitting={false}
        onConfirm={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByTestId('table-action-type-MERGE'));
    expect(screen.getByTestId('table-action-no-target')).toBeInTheDocument();
    expect(screen.getByTestId('confirm-table-action-btn')).toBeDisabled();
  });

  it('TableGridPanel & TouchTableBoard show static "Chưa tách bếp" on OCCUPIED DINE_IN cards without overriding addon/held-only states', () => {
    const tables = makeTables();
    const tablesWithAddon: PosTableGridResponse['tables'] = [
      tables[0]!,
      {
        ...tables[1]!,
        activeOrder: {
          ...tables[1]!.activeOrder!,
          hasUnprintedItems: true,
          unprintedAddonBatchNo: 2,
          hasUnprintedAddon: true,
        },
      },
      {
        id: 7,
        name: 'Bàn 07 (Đã in)',
        status: 'OCCUPIED',
        activeOrderId: 70,
        activeOrder: {
          orderId: 70,
          orderCode: 'HD-0070',
          orderType: 'DINE_IN',
          tableId: 7,
          tableLabel: 'Bàn 07 (Đã in)',
          takeawayNumber: null,
          status: 'SERVING',
          totalAmount: 50000,
          createdAt: '2026-12-30T08:00:00.000Z',
          hasUnprintedItems: false,
        },
      },
      {
        id: 8,
        name: 'Bàn 08 (Chỉ giữ)',
        status: 'OCCUPIED',
        activeOrderId: null,
        activeOrder: null,
        heldPaidOrder: {
          orderId: 800,
          orderCode: 'HD-0800',
          totalAmount: 100000,
          paidAt: '2026-12-30T07:30:00.000Z',
        },
      },
    ];

    const gridQueryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={gridQueryClient}>
        <TableGridPanel
          tables={tablesWithAddon}
          takeaways={[]}
          selectedOrderId={null}
          draftTarget={null}
          drafts={[]}
          activeDraftId={null}
          addonBadgesByOrderId={{}}
          onSelectTable={vi.fn()}
          onSelectTakeawayOrder={vi.fn()}
          onStartNewTakeaway={vi.fn()}
          onStartUntargetedDraft={vi.fn()}
          onResumeDraft={vi.fn()}
          onDeleteDraft={vi.fn()}
          nowMs={Date.parse('2026-12-30T08:05:00.000Z')}
        />
      </QueryClientProvider>,
    );

    expect(screen.getByTestId('table-unprinted-badge-1')).toHaveTextContent('Chưa tách bếp');
    expect(screen.queryByTestId('table-addon-bell-1')).not.toBeInTheDocument();
    // Add-on badge takes precedence over static unprinted badge
    expect(screen.queryByTestId('table-unprinted-badge-2')).not.toBeInTheDocument();
    expect(screen.getByTestId('table-addon-bell-2')).toBeInTheDocument();
    // Printed-only & held-only tables must NOT show Chưa tách bếp
    expect(screen.queryByTestId('table-unprinted-badge-7')).not.toBeInTheDocument();
    expect(screen.queryByTestId('table-unprinted-badge-8')).not.toBeInTheDocument();

    cleanup();

    render(
      <TouchTableBoard
        tab="tables"
        tables={tablesWithAddon}
        takeaways={[]}
        drafts={[]}
        draftsLoaded
        draftsLoading={false}
        draftsError={false}
        activeDraftId={null}
        onlyOccupied={false}
        nowMs={Date.parse('2026-12-30T08:05:00.000Z')}
        canCreateOrder
        canDeleteDraft
        addonBadgesByOrderId={{}}
        onSelectTable={vi.fn()}
        onSelectTakeaway={vi.fn()}
        onStartNewTakeaway={vi.fn()}
        onStartUntargetedDraft={vi.fn()}
        onResumeDraft={vi.fn()}
        onDeleteDraft={vi.fn()}
        onRetryDrafts={vi.fn()}
      />,
    );

    expect(screen.getByTestId('touch-table-card-1')).toHaveTextContent('Chưa tách bếp');
    expect(screen.getByTestId('touch-table-card-2')).not.toHaveTextContent('Chưa tách bếp');
    expect(screen.getByTestId('touch-table-card-7')).not.toHaveTextContent('Chưa tách bếp');
    expect(screen.getByTestId('touch-table-card-8')).not.toHaveTextContent('Chưa tách bếp');
  });

  it('useClosedElsewhereGuard notifies & clears on remote MERGED/PAID/VOIDED/HANDED_OVER/RELEASED, skips local & WAITING_PICKUP/HOLDING', async () => {
    const onClosed = vi.fn();
    const closedLocally = vi.fn((id: number) => id === 99);

    const { rerender } = renderHook(
      (props: { order: OrderDetailResponse | null }) =>
        useClosedElsewhereGuard({
          enabled: true,
          selectedOrderId: props.order?.orderId ?? null,
          openedOrder: props.order,
          isOrderClosedLocally: closedLocally,
          onClosedElsewhere: onClosed,
        }),
      { initialProps: { order: makeOrder({ orderId: 10, status: OrderStatus.MERGED }) } },
    );

    await waitFor(() => expect(onClosed).toHaveBeenCalledTimes(1));
    expect(notifyMock).toHaveBeenCalledWith(
      'pos.order.closedElsewhere',
      expect.objectContaining({
        variant: 'warning',
        vars: expect.objectContaining({ action: 'được gộp sang bàn khác' }),
      }),
    );

    // Local close must NOT notify or exit
    onClosed.mockClear();
    notifyMock.mockClear();
    rerender({ order: makeOrder({ orderId: 99, status: OrderStatus.MERGED }) });
    expect(onClosed).not.toHaveBeenCalled();

    // WAITING_PICKUP & HOLDING must NOT notify or exit
    rerender({
      order: makeOrder({
        orderId: 101,
        orderType: OrderType.TAKEAWAY,
        tableId: null,
        tableLabel: 'Mang về #01',
        takeawayNumber: 1,
        status: OrderStatus.PAID,
        takeawayPickupStatus: 'WAITING_PICKUP',
      }),
    });
    rerender({
      order: makeOrder({
        orderId: 102,
        orderType: OrderType.DINE_IN,
        status: OrderStatus.PAID,
        tableHoldStatus: 'HOLDING',
      }),
    });
    expect(onClosed).not.toHaveBeenCalled();

    // HANDED_OVER & RELEASED DO notify
    rerender({
      order: makeOrder({
        orderId: 101,
        orderType: OrderType.TAKEAWAY,
        tableId: null,
        tableLabel: 'Mang về #01',
        takeawayNumber: 1,
        status: OrderStatus.PAID,
        takeawayPickupStatus: 'HANDED_OVER',
      }),
    });
    await waitFor(() => expect(onClosed).toHaveBeenCalledTimes(1));

    rerender({
      order: makeOrder({
        orderId: 102,
        orderType: OrderType.DINE_IN,
        status: OrderStatus.PAID,
        tableHoldStatus: 'RELEASED',
      }),
    });
    await waitFor(() => expect(onClosed).toHaveBeenCalledTimes(2));
  });

  it('usePosBillingActions MERGE prefers targetOrderId, clears addon badge, warns on provisionalInvalidated, falls back to gridData, and unmarks on 409', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const setSelectedOrderId = vi.fn();
    const clearAddonBadge = vi.fn();
    const markClosingLocally = vi.fn();
    const unmarkClosingLocally = vi.fn();
    const gridData: PosTableGridResponse = { tables: makeTables(), takeaways: [] };
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );

    const { result } = renderHook(
      () =>
        usePosBillingActions({
          selectedOrderId: 20,
          currentOrder: makeOrder({ orderId: 20 }),
          gridData,
          cashierName: 'Thu ngân',
          setSelectedOrderId,
          clearAddonBadge,
          markClosingLocally,
          unmarkClosingLocally,
          notifyErr: notifyErrMock,
        }),
      { wrapper },
    );

    // 1. Success with server targetOrderId (overrides stale gridData activeOrderId=10) + provisionalInvalidated warning
    const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValueOnce({
      action: 'MERGE',
      sourceTableId: 2,
      targetTableId: 1,
      targetOrderId: 777,
      provisionalInvalidated: true,
      requireKitchenNoticePrint: false,
    });
    await act(async () => {
      await result.current.actions.confirmTableAction({
        action: TableActionType.MERGE,
        targetTableId: 1,
        reason: 'Gộp bàn',
      });
    });
    expect(markClosingLocally).toHaveBeenCalledWith(20);
    expect(clearAddonBadge).toHaveBeenCalledWith(20);
    expect(setSelectedOrderId).toHaveBeenCalledWith(777);
    expect(notifyMock).toHaveBeenCalledWith(
      'pos.tableAction.successSynced',
      expect.objectContaining({
        variant: 'warning',
        vars: expect.objectContaining({
          actionText: expect.stringContaining('Phiếu tạm tính bàn đích đã huỷ hiệu lực'),
        }),
      }),
    );

    // 2. Fallback to gridData activeOrderId when response omits targetOrderId
    setSelectedOrderId.mockClear();
    clearAddonBadge.mockClear();
    postSpy.mockResolvedValueOnce({
      action: 'MERGE',
      sourceTableId: 2,
      targetTableId: 1,
      requireKitchenNoticePrint: false,
    });
    await act(async () => {
      await result.current.actions.confirmTableAction({
        action: TableActionType.MERGE,
        targetTableId: 1,
        reason: 'Gộp fallback',
      });
    });
    expect(clearAddonBadge).toHaveBeenCalledWith(20);
    expect(setSelectedOrderId).toHaveBeenCalledWith(10);

    // 3. Conflict 409 unmarks closing locally & preserves source order selection
    setSelectedOrderId.mockClear();
    clearAddonBadge.mockClear();
    unmarkClosingLocally.mockClear();
    postSpy.mockRejectedValueOnce(new Error('409 POS_TABLE_HOLD_ACTION_NOT_ALLOWED'));
    await act(async () => {
      await result.current.actions.confirmTableAction({
        action: TableActionType.MERGE,
        targetTableId: 1,
        reason: 'Thử gộp bàn giữ',
      });
    });
    expect(unmarkClosingLocally).toHaveBeenCalledWith(20);
    expect(clearAddonBadge).not.toHaveBeenCalled();
    expect(setSelectedOrderId).not.toHaveBeenCalled();
    expect(notifyErrMock).toHaveBeenCalledWith('pos.tableAction.error', expect.any(Error));
  });
});
