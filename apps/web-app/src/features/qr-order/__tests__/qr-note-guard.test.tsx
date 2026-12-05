import {
  DEFAULT_STORE_SETTINGS,
  ErrorCodes,
  type Product,
  type PublicStoreSettingsResponse,
} from '@fnb/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import * as React from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { StoreSettingsContext } from '@/hooks/use-store-settings';
import { ApiClientError, apiClient } from '@/lib/api-client';
import { applyQrNoteIssuesToSelections, toggleQuickNoteChipText } from '@/lib/modifier-selection';
import { QrCartSheet } from '../components/qr-cart-sheet';
import { QrOrderPage } from '../components/qr-order-page';
import type { ReconciledCartLineItem } from '../utils/qr-cart-storage';

vi.mock('@/providers/socket-provider', () => ({
  useSocket: () => ({ socket: null, status: 'disconnected' }),
}));

const mainNoodleProduct: Product = {
  id: 1,
  name: 'Mì Cay Hải Sản',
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
        { id: 102, name: 'Xúc xích', extraPrice: 12000, isAvailable: true },
      ],
    },
  ],
};

const standaloneMushroomProduct: Product = {
  id: 99,
  name: 'Topping Nấm kim châm',
  categoryName: 'Topping gọi thêm',
  price: 10000,
  station: 'BEP_NAU',
  isAvailable: true,
  imageUrl: null,
  sortOrder: 10,
  comboItems: [],
  modifierGroups: [],
};

const baseCartLine: ReconciledCartLineItem = {
  key: '1-plain',
  productId: 1,
  name: 'Mì Cay Hải Sản',
  effectiveName: 'Mì Cay Hải Sản',
  quantity: 1,
  unitPrice: 55000,
  effectiveUnitPrice: 55000,
  modifiers: [],
  modifierLabels: [],
  isUnavailable: false,
  priceChanged: false,
};

function Harness({
  withStandalone = true,
  onQuickAdd = vi.fn(),
  onSubmitOrder = vi.fn(),
}: {
  withStandalone?: boolean;
  onQuickAdd?: (productId: number, qty: number) => void;
  onSubmitOrder?: () => void;
}) {
  const [takeawayNote, setTakeawayNote] = React.useState('');
  return (
    <StoreSettingsContext.Provider
      value={{
        settings: {
          ...DEFAULT_STORE_SETTINGS,
          updatedAt: null,
          assets: { logo: null, favicon: null, qrLogo: null },
        },
      }}
    >
      <QrCartSheet
        open
        onOpenChange={vi.fn()}
        resolvedTableName="Khách Mang về"
        cartCount={1}
        cartTotal={55000}
        reconciledCart={[baseCartLine]}
        hasUnavailableCartItem={false}
        hasPriceChangedCartItem={false}
        unavailableWarningTitle={null}
        priceChangedTitle="Giá thay đổi"
        isTakeaway
        resolvedActiveOrderId={undefined}
        takeawayNote={takeawayNote}
        isAddonForDineIn={false}
        addonIsTakeawayBatch={false}
        isSubmitting={false}
        isPaidLocked={false}
        onClearCart={vi.fn()}
        onUpdateQuantity={vi.fn()}
        onRemoveItem={vi.fn()}
        onTakeawayNoteChange={setTakeawayNote}
        onAddonModeChange={vi.fn()}
        onSubmitOrder={onSubmitOrder}
        cartProductsForNoteGuard={[{ product: mainNoodleProduct, selectedByGroup: {} }]}
        standaloneAddonProducts={withStandalone ? [standaloneMushroomProduct] : []}
        onQuickAddStandaloneProduct={onQuickAdd}
      />
    </StoreSettingsContext.Provider>
  );
}

describe('QrCartSheet Takeaway Note Guard & modifier-selection helpers', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
  });

  it('blocks takeaway note containing paid topping, offers 1-tap standalone product add, and preserves valid note segment', () => {
    const onQuickAdd = vi.fn();
    const onSubmitOrder = vi.fn();
    render(<Harness onQuickAdd={onQuickAdd} onSubmitOrder={onSubmitOrder} />);

    const noteInput = screen.getByTestId('qr-takeaway-note');
    fireEvent.change(noteInput, { target: { value: 'Không hành, lấy thêm 2 nấm kim châm' } });
    fireEvent.blur(noteInput);

    expect(screen.getByTestId('qr-cart-submit-btn')).toBeDisabled();
    const guardCard = screen.getByTestId('qr-takeaway-note-guard-card');
    expect(guardCard).toHaveTextContent('Topping Nấm kim châm x2');

    fireEvent.click(screen.getByTestId('qr-takeaway-note-convert-btn'));
    expect(onQuickAdd).toHaveBeenCalledWith(99, 2);
    expect(noteInput).toHaveValue('Không hành');
    expect(screen.getByTestId('qr-cart-submit-btn')).not.toBeDisabled();
  });

  it('falls back to Remove from note when no standalone topping product is on the menu', () => {
    render(<Harness withStandalone={false} />);

    const noteInput = screen.getByTestId('qr-takeaway-note');
    fireEvent.change(noteInput, { target: { value: 'thêm xúc xích' } });
    fireEvent.blur(noteInput);

    expect(screen.getByTestId('qr-takeaway-note-guard-card')).toBeInTheDocument();
    expect(screen.queryByTestId('qr-takeaway-note-convert-btn')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('qr-takeaway-note-remove-btn'));
    expect(noteInput).toHaveValue('');
    expect(screen.getByTestId('qr-cart-submit-btn')).not.toBeDisabled();
  });

  it('applyQrNoteIssuesToSelections & toggleQuickNoteChipText handle non-quantity and repeated toggle cases cleanly', () => {
    const noteAfterAdd = toggleQuickNoteChipText('', 'Không hành lá');
    expect(noteAfterAdd).toBe('Không hành lá');
    const noteAfterSecond = toggleQuickNoteChipText(noteAfterAdd, 'Ít cay hơn');
    expect(noteAfterSecond).toBe('Không hành lá, Ít cay hơn');
    const noteAfterRemove = toggleQuickNoteChipText(noteAfterSecond, 'không hành lá');
    expect(noteAfterRemove).toBe('Ít cay hơn');

    const res = applyQrNoteIssuesToSelections({
      product: mainNoodleProduct,
      issues: [
        { groupId: 10, modifierId: 101, detectedQuantity: 2, kind: 'BLOCK_CONVERT' },
        { groupId: 10, modifierId: 102, detectedQuantity: 1, kind: 'BLOCK_OUT_OF_STOCK' },
      ],
      selectedByGroup: {},
      modifierQuantityById: {},
    });
    expect(res.appliedModifierIds).toEqual([101]);
    expect(res.selectedByGroup[10]).toEqual([101]);
    expect(res.modifierQuantityById[101]).toBe(2);
  });

  it('hardening FN-05 & UX-04/05: 0ms takeaway guard on 0-modifier cart dish + cart Edit button & 422 row highlight', async () => {
    // 1. Standalone QrCartSheet check: FN-05 (0-modifier dish) + UX-04 (0ms sync without blur) + UX-05 (edit btn & badge)
    const zeroModProduct: Product = {
      id: 2,
      name: 'Đùi Gà KFC',
      categoryName: 'Đồ ăn vặt',
      price: 35000,
      station: 'BEP_CHIEN',
      isAvailable: true,
      imageUrl: null,
      sortOrder: 2,
      comboItems: [],
      modifierGroups: [],
    };
    const zeroModCartLine: ReconciledCartLineItem = {
      key: '2-kfc',
      productId: 2,
      name: 'Đùi Gà KFC',
      effectiveName: 'Đùi Gà KFC',
      quantity: 1,
      unitPrice: 35000,
      effectiveUnitPrice: 35000,
      modifiers: [],
      modifierLabels: [],
      isUnavailable: false,
      priceChanged: false,
    };
    const onEditItem = vi.fn();

    function HardeningHarness() {
      const [takeawayNote, setTakeawayNote] = React.useState('');
      return (
        <StoreSettingsContext.Provider
          value={{
            settings: {
              ...DEFAULT_STORE_SETTINGS,
              updatedAt: null,
              assets: { logo: null, favicon: null, qrLogo: null },
            },
          }}
        >
          <QrCartSheet
            open
            onOpenChange={vi.fn()}
            resolvedTableName="Khách Mang về"
            cartCount={1}
            cartTotal={35000}
            reconciledCart={[zeroModCartLine]}
            hasUnavailableCartItem={false}
            hasPriceChangedCartItem={false}
            unavailableWarningTitle={null}
            priceChangedTitle="Giá thay đổi"
            isTakeaway
            resolvedActiveOrderId={undefined}
            takeawayNote={takeawayNote}
            isAddonForDineIn={false}
            addonIsTakeawayBatch={false}
            isSubmitting={false}
            isPaidLocked={false}
            onClearCart={vi.fn()}
            onUpdateQuantity={vi.fn()}
            onRemoveItem={vi.fn()}
            onTakeawayNoteChange={setTakeawayNote}
            onAddonModeChange={vi.fn()}
            onSubmitOrder={vi.fn()}
            cartProductsForNoteGuard={[{ product: zeroModProduct, selectedByGroup: {} }]}
            standaloneAddonProducts={[standaloneMushroomProduct]}
            onQuickAddStandaloneProduct={vi.fn()}
            onEditItem={onEditItem}
            noteErrorCartKeys={new Set(['2-kfc'])}
            noteErrorMessagesByKey={new Map([['2-kfc', 'Ghi chú có Nấm kim châm tính phí']])}
          />
        </StoreSettingsContext.Provider>
      );
    }

    const { unmount } = render(<HardeningHarness />);
    expect(screen.getByTestId('qr-cart-item-note-error-badge')).toHaveTextContent(
      'Cần sửa ghi chú',
    );
    expect(screen.getByTestId('qr-cart-item-2-kfc')).toHaveTextContent(
      'Ghi chú có Nấm kim châm tính phí',
    );
    fireEvent.click(screen.getByTestId('qr-cart-edit-item-btn'));
    expect(onEditItem).toHaveBeenCalledWith('2-kfc');

    // Immediate 0ms takeaway guard check BEFORE blur
    fireEvent.change(screen.getByTestId('qr-takeaway-note'), {
      target: { value: 'lấy thêm nấm kim châm' },
    });
    expect(screen.getByTestId('qr-takeaway-note-guard-card')).toBeInTheDocument();
    expect(screen.getByTestId('qr-cart-submit-btn')).toBeDisabled();
    unmount();

    // 2. Full QrOrderPage 422 recovery flow: server rejects 422 with details.items[0] -> highlights row -> Edit -> Update -> Submit 201
    const token = 'b'.repeat(64);
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const publicSettings: PublicStoreSettingsResponse = {
      ...DEFAULT_STORE_SETTINGS,
      updatedAt: '2026-11-15T10:00:00.000Z',
      assets: { logo: null, favicon: null, qrLogo: null },
    };

    vi.spyOn(apiClient, 'get').mockImplementation(async (url: string) => {
      if (url.startsWith('/api/v1/public/menu')) {
        return {
          table: { tableId: 5, tableName: 'Bàn 05', status: 'AVAILABLE', activeOrderId: null },
          stations: [],
          categories: [{ id: 1, code: 'MI_CAY', name: 'Mì Cay', sortOrder: 1 }],
          activeOrder: null,
          products: [{ ...mainNoodleProduct, categoryId: 1, subtitle: null }],
          updatedAt: '2026-11-15T10:00:00.000Z',
        };
      }
      throw new Error(`Unexpected GET ${url}`);
    });

    const postSpy = vi
      .spyOn(apiClient, 'post')
      .mockRejectedValueOnce(
        new ApiClientError({
          statusCode: 422,
          error: 'Unprocessable Entity',
          code: ErrorCodes.QR_NOTE_CONTAINS_PAID_MODIFIER,
          message: 'Ghi chú chứa tùy chọn tính phí',
          details: {
            items: [
              {
                itemIndex: 0,
                modifierId: 101,
                modifierName: 'Nấm kim châm',
                itemName: 'Mì Cay Hải Sản',
                matchedPhrase: 'nấm',
                extraPrice: 10000,
              },
            ],
          },
        }),
      )
      .mockResolvedValueOnce({
        orderId: 901,
        orderCode: 'ORD-901',
        tableId: 5,
        status: 'PENDING',
        items: [],
      });

    render(
      <QueryClientProvider client={qc}>
        <StoreSettingsContext.Provider
          value={{ settings: publicSettings, messages: undefined, query: {} as never }}
        >
          <MemoryRouter initialEntries={[`/qr/${token}`]}>
            <Routes>
              <Route path="/qr/:token" element={<QrOrderPage />} />
            </Routes>
          </MemoryRouter>
        </StoreSettingsContext.Provider>
      </QueryClientProvider>,
    );

    const productCard = await screen.findByTestId('qr-product-card-1');
    fireEvent.click(productCard);

    fireEvent.change(screen.getByTestId('modifier-note-input'), {
      target: { value: 'Ít hành lá' },
    });
    fireEvent.click(screen.getByTestId('confirm-modifier-btn'));

    const submitFloating = await screen.findByTestId('qr-submit-order-btn');
    fireEvent.click(submitFloating);

    // 422 opens QrCartSheet and highlights row 0 with note error badge + Edit button
    await waitFor(() => {
      expect(screen.getByTestId('qr-cart-item-note-error-badge')).toBeInTheDocument();
      expect(screen.getByText(/Nấm kim châm/)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('qr-cart-edit-item-btn'));

    // Hydrated ModifierSelectorSheet opens with 'Cập nhật món' and previous note
    expect(screen.getByTestId('modifier-note-input')).toHaveValue('Ít hành lá');
    expect(screen.getByTestId('confirm-modifier-btn')).toHaveTextContent(/Cập nhật món/);

    // Select paid Nấm kim châm & confirm edit -> reopens QrCartSheet -> submit succeeds!
    fireEvent.click(screen.getByTestId('modifier-option-101'));
    fireEvent.click(screen.getByTestId('confirm-modifier-btn'));

    const cartSubmitBtn = await screen.findByTestId('qr-cart-submit-btn');
    fireEvent.click(cartSubmitBtn);

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledTimes(2);
    });
    qc.clear();
  });

  it('opens sheet on zero-modifier dishes, splits/merges by note, preserves privacy in localStorage draft, and keeps 1-tap standalone takeaway CTA', async () => {
    const token = 'c'.repeat(64);
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const publicSettings: PublicStoreSettingsResponse = {
      ...DEFAULT_STORE_SETTINGS,
      updatedAt: '2026-11-15T10:00:00.000Z',
      assets: { logo: null, favicon: null, qrLogo: null },
    };

    const friedSnack: Product = {
      id: 201,
      name: 'Khoai Tây Chiên',
      categoryName: 'Đồ Ăn Vặt',
      price: 30000,
      station: 'BEP_CHIEN',
      isAvailable: true,
      imageUrl: null,
      sortOrder: 1,
      comboItems: [],
      modifierGroups: [],
    };
    const coca: Product = {
      id: 202,
      name: 'Coca Cola',
      categoryName: 'Nước Ngọt - Bia - Rượu',
      price: 15000,
      station: 'PHA_CHE',
      isAvailable: true,
      imageUrl: null,
      sortOrder: 2,
      comboItems: [],
      modifierGroups: [],
    };

    vi.spyOn(apiClient, 'get').mockImplementation(async (url: string) => {
      if (url.startsWith('/api/v1/public/menu')) {
        return {
          orderMode: 'TAKEAWAY',
          table: { tableId: null, tableName: 'Mang về', status: 'AVAILABLE', activeOrderId: null },
          stations: [],
          categories: [
            { id: 10, code: 'AN_VAT', name: 'Đồ Ăn Vặt', sortOrder: 1 },
            { id: 20, code: 'NUOC_NGOT', name: 'Nước Ngọt - Bia - Rượu', sortOrder: 2 },
            { id: 30, code: 'TOPPING', name: 'Topping gọi thêm', sortOrder: 3 },
          ],
          activeOrder: null,
          products: [
            { ...friedSnack, categoryId: 10, subtitle: null },
            { ...coca, categoryId: 20, subtitle: null },
            { ...standaloneMushroomProduct, categoryId: 30, subtitle: null },
          ],
          updatedAt: '2026-11-15T10:00:00.000Z',
        };
      }
      throw new Error(`Unexpected GET ${url}`);
    });

    const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValue({
      orderId: 990,
      orderCode: 'MV-990',
      tableId: null,
      status: 'PENDING',
      items: [],
    });

    render(
      <QueryClientProvider client={qc}>
        <StoreSettingsContext.Provider
          value={{ settings: publicSettings, messages: undefined, query: {} as never }}
        >
          <MemoryRouter initialEntries={[`/qr/${token}`]}>
            <Routes>
              <Route path="/qr/:token" element={<QrOrderPage />} />
            </Routes>
          </MemoryRouter>
        </StoreSettingsContext.Provider>
      </QueryClientProvider>,
    );

    // 1. Tap zero-modifier fried snack -> opens sheet -> add blank note line
    fireEvent.click(await screen.findByTestId('qr-product-card-201'));
    expect(await screen.findByTestId('modifier-selector-sheet')).toBeInTheDocument();
    expect(screen.getByTestId('modifier-sheet-description')).toHaveTextContent(
      /Chọn số lượng hoặc thêm ghi chú theo ý bạn/i,
    );
    fireEvent.click(screen.getByTestId('confirm-modifier-btn'));
    expect(screen.getByTestId('qr-product-cart-qty-201')).toHaveTextContent('1');

    // 2. Tap same card again -> pick quick chip "Chiên giòn" -> splits into 2 cart lines (total badge = 2)
    fireEvent.click(screen.getByTestId('qr-product-card-201'));
    fireEvent.click(await screen.findByRole('button', { name: 'Chiên giòn' }));
    fireEvent.click(screen.getByTestId('confirm-modifier-btn'));
    expect(screen.getByTestId('qr-product-cart-qty-201')).toHaveTextContent('2');

    // 3. Tap same card again with "Chiên giòn" -> merges into existing line 2 (total badge = 3)
    fireEvent.click(screen.getByTestId('qr-product-card-201'));
    fireEvent.click(await screen.findByRole('button', { name: 'Chiên giòn' }));
    fireEvent.click(screen.getByTestId('confirm-modifier-btn'));
    expect(screen.getByTestId('qr-product-cart-qty-201')).toHaveTextContent('3');

    // 4. Open Cart sheet -> 2 distinct lines -> edit blank line to add "Ít dầu mỡ" -> trigger Takeaway Note Guard 1-tap standalone CTA
    fireEvent.click(screen.getByRole('button', { name: 'Xem chi tiết giỏ hàng' }));
    const cartSheet = screen.getByTestId('qr-cart-sheet');
    const snackLines = within(cartSheet).getAllByText('Khoai Tây Chiên');
    expect(snackLines).toHaveLength(2);

    const editBtns = within(cartSheet).getAllByTestId('qr-cart-edit-item-btn');
    fireEvent.click(editBtns[0]!);
    fireEvent.click(await screen.findByRole('button', { name: 'Ít dầu mỡ' }));
    fireEvent.click(screen.getByTestId('confirm-modifier-btn'));

    // Takeaway Note Guard 1-tap CTA adds standalone mushroom directly WITHOUT opening ModifierSelectorSheet
    fireEvent.change(await screen.findByTestId('qr-takeaway-note'), {
      target: { value: 'thêm nấm kim châm' },
    });
    const standaloneCta = await screen.findByTestId('qr-takeaway-note-convert-btn');
    fireEvent.click(standaloneCta);
    expect(screen.queryByTestId('modifier-selector-sheet')).not.toBeInTheDocument();
    expect(within(screen.getByTestId('qr-cart-sheet')).getByText('Topping Nấm kim châm')).toBeInTheDocument();

    // LocalStorage draft strips itemNote while keeping cart quantities
    await waitFor(() => {
      const draftRaw = localStorage.getItem(`fnb_qr_draft_cart_${token}`);
      expect(draftRaw).toBeTruthy();
      expect(draftRaw).not.toContain('Chiên giòn');
      expect(draftRaw).not.toContain('Ít dầu mỡ');
    });

    // Submit order -> POST payload preserves both itemNotes
    fireEvent.click(screen.getByTestId('qr-cart-submit-btn'));
    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/api/v1/public/orders/qr',
        expect.objectContaining({
          items: expect.arrayContaining([
            expect.objectContaining({ productId: 201, quantity: 1, itemNote: 'Ít dầu mỡ' }),
            expect.objectContaining({ productId: 201, quantity: 2, itemNote: 'Chiên giòn' }),
            expect.objectContaining({ productId: 99, quantity: 1 }),
          ]),
        }),
        expect.anything(),
      );
    });
    qc.clear();
  });
});
