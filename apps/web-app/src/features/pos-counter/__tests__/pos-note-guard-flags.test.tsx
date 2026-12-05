import { DEFAULT_STORE_SETTINGS, type OrderDetailResponse, type Product } from '@fnb/shared';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { StoreSettingsContext } from '@/hooks/use-store-settings';
import { LiveInvoicePanel } from '../components/live-invoice-panel';
import { TouchCartPanel } from '../touch/touch-cart-panel';
import type { PosWorkspace } from '../hooks/use-pos-workspace';

const noodleProduct: Product = {
  id: 1,
  name: 'Mì Cay Bò',
  categoryName: 'Mì Cay',
  price: 55000,
  station: 'BEP_NAU',
  isAvailable: true,
  imageUrl: null,
  sortOrder: 1,
  comboItems: [],
  modifierGroups: [
    {
      id: 10,
      name: 'Đồ gọi thêm',
      isRequired: false,
      maxSelect: 5,
      allowQuantity: true,
      modifiers: [
        { id: 101, name: 'Nấm kim châm', extraPrice: 10000, isAvailable: true },
        { id: 102, name: 'Trứng gà', extraPrice: 8000, isAvailable: true },
      ],
    },
  ],
};

function makeOrder(overrides: Partial<OrderDetailResponse> = {}): OrderDetailResponse {
  return {
    orderId: 77,
    orderCode: 'ORD-20261206-077',
    orderType: 'DINE_IN',
    orderSource: 'QR_CODE',
    status: 'PENDING',
    tableId: 3,
    tableLabel: 'Bàn 03',
    takeawayNumber: null,
    note: null,
    subtotalAmount: 55000,
    discountAmount: 0,
    discountSnapshot: null,
    totalAmount: 55000,
    paymentMethod: null,
    cashAmount: 0,
    transferAmount: 0,
    createdAt: '2026-12-06T00:00:00.000Z',
    paidAt: null,
    tableTransferLogs: [],
    items: [
      {
        id: 701,
        productId: 1,
        name: 'Mì Cay Bò',
        quantity: 1,
        unitPrice: 55000,
        lineTotal: 55000,
        kitchenStatus: 'NEW',
        batchNo: 1,
        isTakeaway: false,
        modifiers: [],
        modifierSelections: [],
        itemNote: 'cho nhiều thịt bò thêm',
      },
      {
        id: 702,
        productId: 1,
        name: 'Mì Cay Bò',
        quantity: 1,
        unitPrice: 55000,
        lineTotal: 55000,
        kitchenStatus: 'NEW',
        batchNo: 1,
        isTakeaway: false,
        modifiers: [],
        modifierSelections: [],
        itemNote: 'Không hành lá, ít cay',
      },
    ],
    ...overrides,
  };
}

const providerValue = {
  settings: {
    ...DEFAULT_STORE_SETTINGS,
    updatedAt: null,
    assets: { logo: null, favicon: null, qrLogo: null },
  },
};

describe('POS Desktop & Touch Cashier Note Review Flags', () => {
  afterEach(() => {
    cleanup();
  });

  it('LiveInvoicePanel shows summary banner & per-item badge only for suspicious NEW QR items and opens edit dialog on click', () => {
    const onEditOrderItem = vi.fn();
    const productsById = new Map([[1, noodleProduct]]);
    const order = makeOrder();

    const { rerender } = render(
      <StoreSettingsContext.Provider value={providerValue}>
        <LiveInvoicePanel
          order={order}
          draftTarget={null}
          draftItems={[]}
          productsById={productsById}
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
          onEditOrderItem={onEditOrderItem}
          onOpenTableAction={vi.fn()}
          onSplitKitchen={vi.fn()}
          onPrintProvisionalBill={vi.fn()}
          onOpenCheckout={vi.fn()}
        />
      </StoreSettingsContext.Provider>,
    );

    expect(screen.getByTestId('pos-note-review-banner')).toBeInTheDocument();
    expect(screen.getByTestId('pos-item-note-flag-701')).toBeInTheDocument();
    expect(screen.queryByTestId('pos-item-note-flag-702')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('edit-new-item-701'));
    expect(onEditOrderItem).toHaveBeenCalledWith(701);

    // Manual POS_COUNTER orders must NOT trigger QR nag banners
    rerender(
      <StoreSettingsContext.Provider value={providerValue}>
        <LiveInvoicePanel
          order={makeOrder({ orderSource: 'POS_COUNTER' })}
          draftTarget={null}
          draftItems={[]}
          productsById={productsById}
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
          onEditOrderItem={onEditOrderItem}
          onOpenTableAction={vi.fn()}
          onSplitKitchen={vi.fn()}
          onPrintProvisionalBill={vi.fn()}
          onOpenCheckout={vi.fn()}
        />
      </StoreSettingsContext.Provider>,
    );
    expect(screen.queryByTestId('pos-note-review-banner')).not.toBeInTheDocument();
  });

  it('TouchCartPanel renders touch-note-review-banner and per-item touch-item-note-flag badge', () => {
    const openEditOrderItem = vi.fn();
    const order = makeOrder();
    const mockWorkspace = {
      currentOrder: order,
      productsById: new Map([[1, noodleProduct]]),
      addonIsTakeaway: false,
      setAddonIsTakeaway: vi.fn(),
      selectedPendingAlert: null,
      permissions: {
        canCreateOrder: true,
        canUpdateOrder: true,
        canSplitKitchen: true,
        canTableAction: true,
        canCheckout: true,
      },
      pending: {
        isApprovingQr: false,
        isSplitPending: false,
        isProvisionalPending: false,
        isDiscountPending: false,
        isReprintPending: false,
        isCancellingOrder: false,
        isSubmittingDraft: false,
        isSavingDraft: false,
      },
      dialogs: {
        setSplitProvisionalOpen: vi.fn(),
        setSplitCheckoutOpen: vi.fn(),
        setTableActionOpen: vi.fn(),
        setDiscountOpen: vi.fn(),
        setCheckoutOpen: vi.fn(),
      },
      actions: {
        openEditOrderItem,
        approveQrOrder: vi.fn(),
        splitKitchen: vi.fn(),
        reprintKitchen: vi.fn(),
        printProvisionalBill: vi.fn(),
        removeDiscount: vi.fn(),
        updateOrderItemQuantity: vi.fn(),
        toggleOrderItemTakeaway: vi.fn(),
        removeOrCancelOrderItem: vi.fn(),
        cancelOrder: vi.fn(),
      },
    } as unknown as PosWorkspace;

    render(
      <StoreSettingsContext.Provider value={providerValue}>
        <TouchCartPanel workspace={mockWorkspace} />
      </StoreSettingsContext.Provider>,
    );

    expect(screen.getByTestId('touch-note-review-banner')).toBeInTheDocument();
    expect(screen.getByTestId('touch-item-note-flag-701')).toBeInTheDocument();
    expect(screen.queryByTestId('touch-item-note-flag-702')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('touch-edit-item-701'));
    expect(openEditOrderItem).toHaveBeenCalledWith(701);
  });

  it('hardening FP-02 & FN-03/05: flags "Cho thêm 2 trứng gà vào tô", flags Bánh Mì Chảo review cue, and flags takeaway standalone addon in order note', () => {
    const banhMiChao: Product = {
      id: 2,
      name: 'Bánh Mì Chảo',
      categoryName: 'Bánh Mì Chảo',
      price: 55000,
      station: 'BEP_CHIEN',
      isAvailable: true,
      imageUrl: null,
      sortOrder: 2,
      comboItems: [],
      modifierGroups: [
        {
          id: 20,
          name: 'Đồ ăn gọi thêm',
          isRequired: false,
          maxSelect: 5,
          allowQuantity: true,
          modifiers: [
            { id: 201, name: 'Pate', extraPrice: 12000, isAvailable: true },
            { id: 202, name: 'Xúc xích', extraPrice: 12000, isAvailable: true },
          ],
        },
      ],
    };
    const standaloneTopping: Product = {
      id: 99,
      name: 'Topping Nấm kim châm',
      categoryName: 'Topping gọi thêm',
      price: 10000,
      station: 'BEP_NAU',
      isAvailable: true,
      imageUrl: null,
      sortOrder: 99,
      comboItems: [],
      modifierGroups: [],
    };
    const zeroModProduct: Product = {
      id: 3,
      name: 'Đùi Gà KFC',
      categoryName: 'Đồ ăn vặt',
      price: 35000,
      station: 'BEP_CHIEN',
      isAvailable: true,
      imageUrl: null,
      sortOrder: 3,
      comboItems: [],
      modifierGroups: [],
    };

    const productsById = new Map<number, Product>([
      [1, noodleProduct],
      [2, banhMiChao],
      [3, zeroModProduct],
      [99, standaloneTopping],
    ]);

    const order = makeOrder({
      orderType: 'TAKEAWAY',
      tableId: null,
      tableLabel: null,
      takeawayNumber: 5,
      note: 'lấy thêm 2 nấm kim châm',
      items: [
        {
          id: 801,
          productId: 1,
          name: 'Mì Cay Bò',
          quantity: 1,
          unitPrice: 55000,
          lineTotal: 55000,
          kitchenStatus: 'NEW',
          batchNo: 1,
          isTakeaway: true,
          modifiers: [],
          modifierSelections: [],
          itemNote: 'Cho thêm 2 trứng gà vào tô',
        },
        {
          id: 802,
          productId: 2,
          name: 'Bánh Mì Chảo',
          quantity: 1,
          unitPrice: 55000,
          lineTotal: 55000,
          kitchenStatus: 'NEW',
          batchNo: 1,
          isTakeaway: true,
          modifiers: [],
          modifierSelections: [],
          itemNote: 'Pate chín kỹ',
        },
        {
          id: 803,
          productId: 3,
          name: 'Đùi Gà KFC',
          quantity: 1,
          unitPrice: 35000,
          lineTotal: 35000,
          kitchenStatus: 'NEW',
          batchNo: 1,
          isTakeaway: true,
          modifiers: [],
          modifierSelections: [],
          itemNote: null,
        },
      ],
    });

    render(
      <StoreSettingsContext.Provider value={providerValue}>
        <LiveInvoicePanel
          order={order}
          draftTarget={null}
          draftItems={[]}
          productsById={productsById}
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
          onEditOrderItem={vi.fn()}
          onOpenTableAction={vi.fn()}
          onSplitKitchen={vi.fn()}
          onPrintProvisionalBill={vi.fn()}
          onOpenCheckout={vi.fn()}
        />
      </StoreSettingsContext.Provider>,
    );

    expect(screen.getByTestId('pos-note-review-banner')).toBeInTheDocument();
    expect(screen.getByTestId('pos-item-note-flag-801')).toBeInTheDocument(); // FN-03 not wiped!
    expect(screen.getByTestId('pos-item-note-flag-802')).toBeInTheDocument(); // FP-02 soft POS review badge
    expect(screen.getByTestId('pos-note-review-banner')).toHaveTextContent(/Nấm kim châm/); // FN-05 order-level flag
  });
});
