import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  DEFAULT_STORE_SETTINGS,
  MESSAGE_CATALOG_BY_KEY,
  StoreSettingsSchema,
  TableActionType,
  type OrderDetailResponse,
  type PosTableGridResponse,
} from '@fnb/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { TableTransferNoticeSlip } from '@/components/print-slips';
import { StoreSettingsContext } from '@/hooks/use-store-settings';
import { LiveInvoicePanel } from '../components/live-invoice-panel';
import { TableActionDialog } from '../components/table-action-dialog';
import { TableGridPanel } from '../components/table-grid-panel';

const storeCtxValue = {
  settings: { ...StoreSettingsSchema.parse(DEFAULT_STORE_SETTINGS), assets: { qrLogo: null, logo: null } },
  isLoading: false,
  isFetching: false,
  refetch: vi.fn(),
};

function renderWithStore(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <StoreSettingsContext.Provider value={storeCtxValue as never}>
        {ui}
      </StoreSettingsContext.Provider>
    </QueryClientProvider>,
  );
}

function makeOrder(overrides: Partial<OrderDetailResponse> = {}): OrderDetailResponse {
  return {
    orderId: 10,
    orderCode: 'HD-20261220-0010',
    orderType: 'DINE_IN',
    orderSource: 'POS_COUNTER',
    tableId: 1,
    tableLabel: 'Bàn 01',
    takeawayNumber: null,
    status: 'SERVING',
    tableSeatState: 'SEATED',
    tableHoldStatus: 'NONE',
    tableReleasedAt: null,
    provisionalPrintedAt: null,
    tableCurrentActiveOrder: null,
    tableHeldPaidOrder: null,
    openedAt: '2026-12-20T02:00:00.000Z',
    createdAt: '2026-12-20T02:00:00.000Z',
    paidAt: null,
    subtotalAmount: 139000,
    discountAmount: 0,
    totalAmount: 139000,
    discountId: null,
    discountSnapshot: null,
    discountWarning: null,
    paymentMethod: null,
    cashAmount: 0,
    transferAmount: 0,
    note: null,
    tableTransferLogs: [],
    items: [
      {
        id: 101,
        productId: 11,
        name: 'Mì Cay Hải Sản',
        quantity: 2,
        unitPrice: 55000,
        lineTotal: 110000,
        modifiers: ['Cấp 2'],
        itemNote: null,
        batchNo: 1,
        kitchenStatus: 'PRINTED',
      },
      {
        id: 102,
        productId: 12,
        name: 'Trà Đào Cam Sả',
        quantity: 1,
        unitPrice: 29000,
        lineTotal: 29000,
        modifiers: [],
        itemNote: null,
        batchNo: 1,
        kitchenStatus: 'NEW',
      },
    ],
    ...overrides,
  };
}

const sampleTables: PosTableGridResponse['tables'] = [
  {
    id: 1,
    name: 'Bàn 01',
    status: 'OCCUPIED',
    activeOrderId: 10,
    activeOrder: null,
    heldPaidOrder: null,
    queuedOrder: null,
  },
  {
    id: 2,
    name: 'Bàn 02',
    status: 'AVAILABLE',
    activeOrderId: null,
    activeOrder: null,
    heldPaidOrder: null,
    queuedOrder: null,
  },
  {
    id: 3,
    name: 'Bàn 03',
    status: 'OCCUPIED',
    activeOrderId: 30,
    activeOrder: null,
    heldPaidOrder: null,
    queuedOrder: null,
  },
  {
    id: 4,
    name: 'Bàn 04',
    status: 'OCCUPIED',
    activeOrderId: null,
    activeOrder: null,
    heldPaidOrder: {
      orderId: 40,
      orderCode: 'HD-HOLD-4',
      totalAmount: 55000,
      paidAt: '2026-12-20T01:00:00.000Z',
    },
    queuedOrder: null,
  },
  {
    id: 5,
    name: 'Bàn 05',
    status: 'OCCUPIED',
    activeOrderId: 50,
    activeOrder: null,
    heldPaidOrder: null,
    queuedOrder: {
      orderId: 51,
      orderCode: 'HD-Q-5',
      orderType: 'DINE_IN',
      orderSource: 'QR_CODE',
      tableId: 5,
      tableLabel: 'Bàn 05',
      takeawayNumber: null,
      status: 'PENDING',
      tableSeatState: 'QUEUED',
      totalAmount: 29000,
      createdAt: '2026-12-20T02:30:00.000Z',
      itemCount: 1,
    } as never,
  },
];

describe('Stories 26 & 27 UI — Held-table cleanup, toast keys, MOVE/SWAP & SPLIT_TO_TABLE', () => {
  it('S26-U03: every notify/notifyErr key in use-pos-billing-actions.ts exists in MESSAGE_CATALOG_BY_KEY', () => {
    const filePath = resolve(
      process.cwd(),
      'src/features/pos-counter/hooks/use-pos-billing-actions.ts',
    );
    const source = readFileSync(filePath, 'utf8');
    const regex = /\b(?:notify|notifyErr)\(\s*'([^']+)'/g;
    const keys = [...source.matchAll(regex)].map((m) => m[1]);
    expect(keys.length).toBeGreaterThan(5);
    const missing = keys.filter((key) => !MESSAGE_CATALOG_BY_KEY.has(key));
    expect(missing).toEqual([]);
    for (const required of [
      'pos.tableHold.releaseSuccess',
      'pos.tableHold.releaseError',
      'pos.tableHold.undoSuccess',
      'pos.tableHold.undoError',
    ]) {
      expect(MESSAGE_CATALOG_BY_KEY.has(required)).toBe(true);
    }
  });

  it('S26-U01: Desktop TableGridPanel omits release button on card while keeping held badge & 45m warning', () => {
    const nowMs = Date.parse('2026-12-20T02:00:00.000Z');
    renderWithStore(
      <TableGridPanel
        tables={[sampleTables[3]!]}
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
      />,
    );
    expect(screen.queryByTestId('btn-release-table-hold-card-4')).toBeNull();
    expect(screen.getByTestId('table-held-badge-4')).toBeInTheDocument();
    expect(screen.getByTestId('table-card-4').getAttribute('data-hold-warning')).toBe('true');
  });

  it('S26-H04: LiveInvoicePanel shows Đổi bàn on held order & Đổi / Gộp / Tách bàn on active DINE_IN order', () => {
    const onOpenTableAction = vi.fn();
    const commonProps = {
      draftTarget: null,
      draftItems: [],
      isSplitPending: false,
      isProvisionalPending: false,
      isApprovingQr: false,
      isSubmittingDraft: false,
      canTableAction: true,
      onUpdateDraftQty: vi.fn(),
      onRemoveDraftItem: vi.fn(),
      onSubmitDraftOrder: vi.fn(),
      onApproveQrOrder: vi.fn(),
      onUpdateOrderItemQuantity: vi.fn(),
      onRemoveOrCancelOrderItem: vi.fn(),
      onOpenTableAction,
      onSplitKitchen: vi.fn(),
      onPrintProvisionalBill: vi.fn(),
      onOpenCheckout: vi.fn(),
      onReleaseTableHold: vi.fn(),
    };

    const { rerender } = renderWithStore(
      <LiveInvoicePanel
        {...commonProps}
        order={makeOrder({
          status: 'PAID',
          tableHoldStatus: 'HOLDING',
          paidAt: '2026-12-20T02:10:00.000Z',
          paymentMethod: 'CASH',
        })}
      />,
    );
    fireEvent.click(screen.getByTestId('btn-table-action-held'));
    expect(onOpenTableAction).toHaveBeenCalledTimes(1);

    rerender(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <StoreSettingsContext.Provider value={storeCtxValue as never}>
          <LiveInvoicePanel {...commonProps} order={makeOrder()} />
        </StoreSettingsContext.Provider>
      </QueryClientProvider>,
    );
    expect(screen.getByTestId('btn-table-action')).toHaveTextContent('Đổi / Gộp / Tách bàn');
  });

  it('S26-H04: TableActionDialog on held order shows ONLY MOVE & SWAP and excludes HOLDING/QUEUED targets', () => {
    renderWithStore(
      <TableActionDialog
        open
        onOpenChange={vi.fn()}
        order={makeOrder({
          orderId: 40,
          tableId: 4,
          tableLabel: 'Bàn 04',
          status: 'PAID',
          tableHoldStatus: 'HOLDING',
        })}
        tables={sampleTables}
        isSubmitting={false}
        onConfirm={vi.fn()}
      />,
    );
    expect(screen.getByTestId('table-action-type-MOVE')).toBeInTheDocument();
    expect(screen.getByTestId('table-action-type-SWAP')).toBeInTheDocument();
    expect(screen.queryByTestId('table-action-type-MERGE')).toBeNull();
    expect(screen.queryByTestId('table-action-type-TO_TAKEAWAY')).toBeNull();
    expect(screen.queryByTestId('table-action-type-SPLIT_TO_TABLE')).toBeNull();

    // MOVE only shows AVAILABLE table 2
    expect(screen.getByTestId('target-table-2')).toBeInTheDocument();
    expect(screen.queryByTestId('target-table-3')).toBeNull();
    expect(screen.queryByTestId('target-table-5')).toBeNull();

    // SWAP excludes table 5 (has QUEUED order) & table 4 (self/HOLDING)
    fireEvent.click(screen.getByTestId('table-action-type-SWAP'));
    expect(screen.getByTestId('target-table-3')).toBeInTheDocument();
    expect(screen.queryByTestId('target-table-5')).toBeNull();
    expect(screen.queryByTestId('target-table-4')).toBeNull();
  });

  it('S27-H06 / B01 / N01 / R01: TableActionDialog SPLIT_TO_TABLE handles steppers, live totals, 100% guard, discount warning, and submit', () => {
    const onConfirm = vi.fn();
    renderWithStore(
      <TableActionDialog
        open
        onOpenChange={vi.fn()}
        order={makeOrder()}
        tables={sampleTables}
        isSubmitting={false}
        onConfirm={onConfirm}
      />,
    );

    fireEvent.click(screen.getByTestId('table-action-type-SPLIT_TO_TABLE'));
    expect(screen.getByTestId('split-table-section')).toBeInTheDocument();
    expect(screen.getByTestId('confirm-table-action-btn')).toBeDisabled();

    // Select all 3 units -> blocked with 100% warning
    fireEvent.click(screen.getByTestId('split-table-inc-101'));
    fireEvent.click(screen.getByTestId('split-table-inc-101'));
    fireEvent.click(screen.getByTestId('split-table-inc-102'));
    fireEvent.click(screen.getByTestId('target-table-2'));
    expect(screen.getByTestId('split-table-all-selected-warning')).toBeInTheDocument();
    expect(screen.getByTestId('confirm-table-action-btn')).toBeDisabled();

    // Step back item 101 to 1 (total split = 1*55k + 1*29k = 84k, remaining = 55k)
    fireEvent.click(screen.getByTestId('split-table-dec-101'));
    expect(screen.getByTestId('split-table-new-total')).toHaveTextContent('84.000 đ');
    expect(screen.getByTestId('split-table-remaining-total')).toHaveTextContent('55.000 đ');
    expect(screen.getByTestId('confirm-table-action-btn')).not.toBeDisabled();

    fireEvent.click(screen.getByTestId('confirm-table-action-btn'));
    expect(onConfirm).toHaveBeenCalledWith({
      action: TableActionType.SPLIT_TO_TABLE,
      targetTableId: 2,
      reason: 'Tách món sang bàn mới',
      items: [
        { orderItemId: 101, quantity: 1 },
        { orderItemId: 102, quantity: 1 },
      ],
    });
  });

  it('S27-N01 / H02: shows discount warning when active discount exists and renders movedItems on TableTransferNoticeSlip', () => {
    renderWithStore(
      <div>
        <TableActionDialog
          open
          onOpenChange={vi.fn()}
          order={makeOrder({ discountId: 7, discountAmount: 10000, totalAmount: 129000 })}
          tables={sampleTables}
          isSubmitting={false}
          onConfirm={vi.fn()}
        />
        <TableTransferNoticeSlip
          orderCode="HD-20261220-0099"
          fromLabel="Bàn 01"
          toLabel="Bàn 02"
          affectedStations={['BEP_NAU']}
          movedItems={[{ name: 'Mì Cay Hải Sản', quantity: 1, modifiers: ['Cấp 2'] }]}
        />
      </div>,
    );
    fireEvent.click(screen.getByTestId('table-action-type-SPLIT_TO_TABLE'));
    expect(screen.getByTestId('split-table-discount-warning')).toBeInTheDocument();
    expect(screen.getByTestId('split-table-inc-101')).toBeDisabled();

    const movedBlock = screen.getByTestId('table-transfer-moved-items');
    expect(movedBlock).toHaveTextContent('1x Mì Cay Hải Sản');
    expect(movedBlock).toHaveTextContent('(Cấp 2)');
  });
});
