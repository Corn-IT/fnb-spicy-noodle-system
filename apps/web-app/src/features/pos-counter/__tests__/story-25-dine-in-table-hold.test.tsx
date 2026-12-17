import {
  DEFAULT_STORE_SETTINGS,
  StoreSettingsSchema,
  type OrderDetailResponse,
  type PosTableGridResponse,
} from '@fnb/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { StoreSettingsContext } from '@/hooks/use-store-settings';
import { QrOccupiedTableChoiceSheet } from '@/features/qr-order/components/qr-occupied-table-choice-sheet';
import { CheckoutConfirmDialog } from '../components/checkout-confirm-dialog';
import { LiveInvoicePanel } from '../components/live-invoice-panel';
import { QueuedOrderConfirmDialog } from '../components/queued-order-confirm-dialog';
import { SplitOrderItemsDialog } from '../components/split-order-items-dialog';
import { TableGridPanel } from '../components/table-grid-panel';
import { TouchTableBoard } from '../touch/touch-table-board';

vi.mock('@/hooks/use-display-scale', () => ({
  useDisplayScale: vi.fn(),
}));

const storeCtxValue = {
  settings: { ...StoreSettingsSchema.parse(DEFAULT_STORE_SETTINGS), assets: { qrLogo: null, logo: null } },
  isLoading: false,
  isFetching: false,
  refetch: vi.fn(),
};

function makeOrder(overrides: Partial<OrderDetailResponse> = {}): OrderDetailResponse {
  return {
    orderId: 501,
    orderCode: 'HD-20261219-0501',
    orderType: 'DINE_IN',
    orderSource: 'POS_COUNTER',
    tableId: 5,
    tableLabel: 'Bàn 05',
    takeawayNumber: null,
    status: 'SERVING',
    tableSeatState: 'SEATED',
    tableHoldStatus: 'NONE',
    tableReleasedAt: null,
    provisionalPrintedAt: null,
    tableCurrentActiveOrder: null,
    tableHeldPaidOrder: null,
    paymentMethod: null,
    cashAmount: 0,
    transferAmount: 0,
    subtotalAmount: 65000,
    discountAmount: 0,
    discountId: null,
    discountSnapshot: null,
    discountWarning: null,
    totalAmount: 65000,
    note: null,
    createdAt: '2026-12-19T05:00:00.000Z',
    paidAt: null,
    tableTransferLogs: [],
    items: [
      {
        id: 1,
        productId: 11,
        name: 'Mì Kim Chi Hải Sản',
        quantity: 2,
        unitPrice: 32500,
        lineTotal: 65000,
        modifiers: [],
        itemNote: null,
        batchNo: 1,
        kitchenStatus: 'NEW',
      },
    ],
    ...overrides,
  };
}

function renderWithSettings(ui: React.ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <StoreSettingsContext.Provider value={storeCtxValue as never}>
        {ui}
      </StoreSettingsContext.Provider>
    </QueryClientProvider>,
  );
}

describe('Story 25 — Dine-in Pay-and-Hold UI components', () => {
  it('CheckoutConfirmDialog defaults to Khách đã rời bàn and submits holdTableAfterPayment + splitKitchenOnCheckout when toggled', () => {
    const onConfirm = vi.fn();
    const { rerender } = renderWithSettings(
      <CheckoutConfirmDialog
        open
        onOpenChange={vi.fn()}
        order={makeOrder()}
        isSubmitting={false}
        onConfirmCheckout={onConfirm}
      />,
    );

    const leaveBtn = screen.getByTestId('checkout-dinein-leave-btn');
    const holdBtn = screen.getByTestId('checkout-dinein-hold-btn');
    expect(leaveBtn.getAttribute('aria-pressed')).toBe('true');
    expect(holdBtn.getAttribute('aria-pressed')).toBe('false');
    expect(screen.queryByTestId('checkout-dinein-auto-split-kitchen')).toBeNull();

    // Default confirm does NOT set holdTableAfterPayment
    fireEvent.click(screen.getByTestId('checkout-confirm-noprint-btn'));
    expect(onConfirm).toHaveBeenLastCalledWith(
      expect.not.objectContaining({ holdTableAfterPayment: true }),
    );

    // Select hold mode -> pre-checks splitKitchenOnCheckout when NEW items exist
    fireEvent.click(holdBtn);
    expect(holdBtn.getAttribute('aria-pressed')).toBe('true');
    const splitChk = screen.getByTestId('checkout-dinein-auto-split-kitchen') as HTMLInputElement;
    expect(splitChk.checked).toBe(true);

    fireEvent.click(screen.getByTestId('checkout-confirm-print-btn'));
    expect(onConfirm).toHaveBeenLastCalledWith(
      expect.objectContaining({
        holdTableAfterPayment: true,
        splitKitchenOnCheckout: true,
        printReceipt: true,
      }),
    );

    // Hidden on TAKEAWAY or DETACHED
    rerender(
      <StoreSettingsContext.Provider value={storeCtxValue as never}>
        <CheckoutConfirmDialog
          open
          onOpenChange={vi.fn()}
          order={makeOrder({ tableSeatState: 'DETACHED' })}
          isSubmitting={false}
          onConfirmCheckout={onConfirm}
        />
      </StoreSettingsContext.Provider>,
    );
    expect(screen.queryByTestId('checkout-dinein-hold-mode')).toBeNull();
  });

  it('SplitOrderItemsDialog exposes hold mode ONLY on full selection for SEATED dine-in orders', () => {
    const onConfirmSplit = vi.fn();
    renderWithSettings(
      <SplitOrderItemsDialog
        open
        onOpenChange={vi.fn()}
        mode="CHECKOUT"
        order={makeOrder({ items: [{ ...makeOrder().items[0], kitchenStatus: 'PRINTED', quantity: 2 }] })}
        isSubmitting={false}
        onPrintSplitProvisional={vi.fn()}
        onConfirmSplitCheckout={onConfirmSplit}
      />,
    );

    // Partial selection (+1 out of 2) -> hold toggle hidden
    fireEvent.click(screen.getByTitle('Tăng số lượng tách'));
    expect(screen.queryByTestId('split-dinein-hold-mode')).toBeNull();

    // Full selection (+2 out of 2) -> hold toggle appears & submits holdTableAfterPayment=true
    fireEvent.click(screen.getByTitle('Tăng số lượng tách'));
    const holdBtn = screen.getByTestId('split-dinein-hold-btn');
    fireEvent.click(holdBtn);
    fireEvent.click(screen.getByTestId('confirm-split-checkout-print-btn'));
    expect(onConfirmSplit).toHaveBeenCalledWith(
      expect.objectContaining({ holdTableAfterPayment: true }),
      expect.any(Array),
      65000,
    );
  });

  it('TableGridPanel and TouchTableBoard show held-table status, 45m amber warning, linked prior-paid badge, and 1-tap release', () => {
    const nowMs = Date.parse('2026-12-19T10:00:00.000Z');
    const recentPaidAt = new Date(nowMs - 10 * 60_000).toISOString();
    const overduePaidAt = new Date(nowMs - 50 * 60_000).toISOString();
    const onRelease = vi.fn();

    const tables: PosTableGridResponse['tables'] = [
      {
        id: 5,
        name: 'Bàn 05',
        status: 'OCCUPIED',
        activeOrderId: null,
        activeOrder: null,
        heldPaidOrder: { orderId: 501, orderCode: 'HD-501', totalAmount: 65000, paidAt: recentPaidAt },
      },
      {
        id: 6,
        name: 'Bàn 06',
        status: 'OCCUPIED',
        activeOrderId: null,
        activeOrder: null,
        heldPaidOrder: { orderId: 502, orderCode: 'HD-502', totalAmount: 85000, paidAt: overduePaidAt },
      },
      {
        id: 7,
        name: 'Bàn 07',
        status: 'OCCUPIED',
        activeOrderId: 503,
        activeOrder: {
          orderId: 503,
          orderCode: 'HD-503',
          orderType: 'DINE_IN',
          tableId: 7,
          tableLabel: 'Bàn 07',
          takeawayNumber: null,
          status: 'SERVING',
          totalAmount: 45000,
          createdAt: recentPaidAt,
        },
        heldPaidOrder: { orderId: 500, orderCode: 'HD-500', totalAmount: 120000, paidAt: recentPaidAt },
      },
    ];

    renderWithSettings(
      <div>
        <TableGridPanel
          tables={tables}
          takeaways={[]}
          selectedOrderId={null}
          nowMs={nowMs}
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
          canReleaseTableHold
          onReleaseTableHold={onRelease}
        />
        <TouchTableBoard
          tab="tables"
          tables={tables}
          takeaways={[]}
          drafts={[]}
          draftsLoaded
          draftsLoading={false}
          draftsError={false}
          activeDraftId={null}
          onlyOccupied={false}
          nowMs={nowMs}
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
        />
      </div>,
    );

    expect(screen.getByTestId('table-held-badge-5').textContent).toContain('Đã TT · Khách còn ngồi');
    expect(screen.getByTestId('table-card-6').getAttribute('data-hold-warning')).toBe('true');
    expect(screen.getByTestId('table-held-badge-6').textContent).toContain('Giữ bàn 50p');
    expect(screen.getByTestId('table-linked-held-badge-7').textContent).toContain('120.000 đ');

    fireEvent.click(screen.getByTestId('btn-release-table-hold-card-5'));
    expect(onRelease).toHaveBeenCalledWith(501);

    expect(screen.getByTestId('touch-table-card-5').getAttribute('data-tone')).toBe('held');
    expect(screen.getByTestId('touch-table-card-6').getAttribute('data-tone')).toBe('heldWarning');
    expect(screen.getByTestId('touch-table-card-7').textContent).toContain('Đã TT trước 120.000 đ');
  });

  it('LiveInvoicePanel, QueuedOrderConfirmDialog, and QrOccupiedTableChoiceSheet render Story 25 banners & actions', () => {
    const onRelease = vi.fn();
    renderWithSettings(
      <div>
        <LiveInvoicePanel
          order={makeOrder({
            status: 'PAID',
            tableHoldStatus: 'HOLDING',
            paidAt: '2026-12-19T05:10:00.000Z',
            paymentMethod: 'CASH',
          })}
          draftTarget={null}
          draftItems={[]}
          isSplitPending={false}
          isProvisionalPending={false}
          isApprovingQr={false}
          isSubmittingDraft={false}
          onUpdateDraftQty={vi.fn()}
          onRemoveDraftItem={vi.fn()}
          onSubmitDraftOrder={vi.fn()}
          onApproveQrOrder={vi.fn()}
          onUpdateOrderItemQuantity={vi.fn()}
          onRemoveOrCancelOrderItem={vi.fn()}
          onOpenTableAction={vi.fn()}
          onSplitKitchen={vi.fn()}
          onPrintProvisionalBill={vi.fn()}
          onOpenCheckout={vi.fn()}
          onReleaseTableHold={onRelease}
        />
        <QueuedOrderConfirmDialog
          open
          onOpenChange={vi.fn()}
          action="approve"
          queuedOrder={makeOrder({
            orderId: 599,
            orderCode: 'HD-599',
            status: 'PENDING',
            tableSeatState: 'QUEUED',
            tableHeldPaidOrder: {
              orderId: 501,
              orderCode: 'HD-501',
              totalAmount: 65000,
              paidAt: '2026-12-19T05:10:00.000Z',
            },
          })}
          isSubmitting={false}
          isMerging={false}
          onConfirmReleaseAndProceed={vi.fn()}
        />
        <QrOccupiedTableChoiceSheet
          open
          onOpenChange={vi.fn()}
          tableName="Bàn 05"
          cartCount={1}
          isSubmitting={false}
          isJoining={false}
          canJoinCurrent
          isHeldAfterPayment
          onSelectNewGuest={vi.fn()}
          onSelectJoinCurrent={vi.fn()}
        />
      </div>,
    );

    expect(screen.getByTestId('invoice-dinein-hold-banner').textContent).toContain('Đã thanh toán · Khách còn ngồi');
    fireEvent.click(screen.getByTestId('btn-release-table-hold'));
    expect(onRelease).toHaveBeenCalledTimes(1);

    expect(screen.getByTestId('queued-confirm-held-banner')).toBeTruthy();
    expect(screen.getByTestId('qr-choice-join-current-btn').textContent).toContain(
      'Tôi đi cùng bàn đã thanh toán',
    );
  });
});
