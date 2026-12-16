import { QueryClient } from '@tanstack/react-query';
import {
  ErrorCodes,
  UserPermissionsSchema,
  type OrderDetailResponse,
  type PosDraftResponse,
  type PosTableGridResponse,
  type PublicMenuResponse,
} from '@fnb/shared';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ThermalPrintProvider } from '@/components/print-slips';
import { useToastStore } from '@/components/ui/toast';
import { ApiClientError, apiClient } from '@/lib/api-client';
import { POS_DEVICE_MODE_STORAGE_KEY } from '@/lib/pos-device-mode';
import * as socketClient from '@/lib/socket-client';
import { QueryProvider } from '@/providers/query-provider';
import { SocketProvider } from '@/providers/socket-provider';
import { useAuthStore } from '@/stores/auth.store';
import { PosTouchPage } from '../pos-touch-page';
import { TouchMenuBoard } from '../touch-menu-board';

type EventHandler = (payload: unknown) => void;

class MockSocket {
  public listeners = new Map<string, Set<EventHandler>>();
  on(event: string, handler: EventHandler) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event)!.add(handler);
    return this;
  }
  off(event: string, handler?: EventHandler) {
    if (!handler) this.listeners.delete(event);
    else this.listeners.get(event)?.delete(handler);
    return this;
  }
  disconnect() {}
}

const products: PublicMenuResponse['products'] = [
  {
    id: 101,
    name: 'Mì Kim Chi Bò Mỹ',
    price: 55000,
    station: 'BEP_NAU',
    isAvailable: true,
    imageUrl: null,
    sortOrder: 1,
    comboItems: [],
    modifierGroups: [
      {
        id: 1,
        name: 'Cấp độ cay',
        isRequired: true,
        maxSelect: 1,
        modifiers: [
          { id: 10, name: 'Cấp 0', extraPrice: 0 },
          { id: 11, name: 'Cấp 1', extraPrice: 0 },
        ],
      },
    ],
  },
  {
    id: 102,
    name: 'Trà Đào Cam Sả',
    price: 30000,
    station: 'PHA_CHE',
    isAvailable: true,
    imageUrl: null,
    sortOrder: 2,
    comboItems: [],
    modifierGroups: [],
  },
];

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

const grid: PosTableGridResponse = {
  tables: [
    { id: 1, name: 'Bàn 01', status: 'AVAILABLE', activeOrderId: null, activeOrder: null },
    {
      id: 7,
      name: 'Bàn 07',
      status: 'OCCUPIED',
      activeOrderId: 700,
      activeOrder: {
        orderId: 700,
        orderCode: 'HD-20261123-0020',
        orderType: 'DINE_IN',
        tableId: 7,
        tableLabel: 'Bàn 07',
        takeawayNumber: null,
        status: 'SERVING',
        totalAmount: 85000,
        createdAt: minutesAgo(81),
      },
    },
  ],
  takeaways: [],
};

const takeaway02: PosTableGridResponse['takeaways'][number] = {
  orderId: 802,
  orderCode: 'HD-20261124-0802',
  orderType: 'TAKEAWAY',
  tableId: null,
  tableLabel: null,
  takeawayNumber: 2,
  status: 'SERVING',
  totalAmount: 30000,
  createdAt: minutesAgo(20),
};

const takeaway01: PosTableGridResponse['takeaways'][number] = {
  orderId: 801,
  orderCode: 'HD-20261124-0801',
  orderType: 'TAKEAWAY',
  tableId: null,
  tableLabel: null,
  takeawayNumber: 1,
  status: 'SERVING',
  totalAmount: 45000,
  createdAt: minutesAgo(10),
};

const boardGridWithTakeaways: PosTableGridResponse = {
  ...grid,
  takeaways: [takeaway02, takeaway01],
};

const parkedDraft: PosDraftResponse = {
  id: 'draft-701',
  revision: 2,
  orderType: 'DINE_IN',
  tableId: 1,
  tableName: 'Bàn 01',
  items: [{ productId: 102, quantity: 1, modifiers: [] }],
  note: null,
  createdAt: '2026-11-23T08:15:00.000Z',
  updatedAt: '2026-11-23T08:15:00.000Z',
};

const servingOrder: OrderDetailResponse = {
  orderId: 700,
  orderCode: 'HD-20261123-0020',
  orderType: 'DINE_IN',
  orderSource: 'POS_COUNTER',
  tableId: 7,
  tableLabel: 'Bàn 07',
  takeawayNumber: null,
  status: 'SERVING',
  paymentMethod: null,
  cashAmount: 0,
  transferAmount: 0,
  totalAmount: 85000,
  note: null,
  createdAt: minutesAgo(81),
  paidAt: null,
  tableTransferLogs: [],
  items: [
    {
      id: 9001,
      productId: 101,
      name: 'Mì Kim Chi Bò Mỹ',
      quantity: 1,
      unitPrice: 55000,
      lineTotal: 55000,
      modifiers: ['Cấp 1'],
      itemNote: null,
      batchNo: 1,
      kitchenStatus: 'PRINTED',
    },
    {
      id: 9002,
      productId: 102,
      name: 'Trà Đào Cam Sả',
      quantity: 1,
      unitPrice: 30000,
      lineTotal: 30000,
      modifiers: [],
      itemNote: null,
      batchNo: 2,
      kitchenStatus: 'NEW',
    },
  ],
};

function mockGetApi(
  tableGrid: PosTableGridResponse = grid,
  drafts: PosDraftResponse[] | (() => PosDraftResponse[]) = [],
) {
  return vi.spyOn(apiClient, 'get').mockImplementation(async (url: string) => {
    if (url === '/api/v1/pos/tables') return tableGrid;
    if (url === '/api/v1/pos/drafts') return { drafts: typeof drafts === 'function' ? drafts() : drafts };
    if (url === '/api/v1/menu/products') return products;
    if (url === '/api/v1/pos/orders/700') return servingOrder;
    return [];
  });
}

function renderTouchPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryProvider client={queryClient}>
      <SocketProvider>
        <ThermalPrintProvider>
          <MemoryRouter initialEntries={['/pos/touch']}>
            <Routes>
              <Route path="/pos/touch" element={<PosTouchPage />} />
              <Route path="/pos/touch/hub" element={<div data-testid="touch-hub-route" />} />
              <Route path="/pos" element={<div data-testid="desktop-pos-route" />} />
              <Route path="/login" element={<div data-testid="login-route" />} />
            </Routes>
          </MemoryRouter>
        </ThermalPrintProvider>
      </SocketProvider>
    </QueryProvider>,
  );
  return Object.assign(view, { queryClient });
}

function mockGetApiWithOrderStatus(getStatus: () => OrderDetailResponse['status']) {
  return vi.spyOn(apiClient, 'get').mockImplementation(async (url: string) => {
    if (url === '/api/v1/pos/tables') return grid;
    if (url === '/api/v1/pos/drafts') return { drafts: [] };
    if (url === '/api/v1/menu/products') return products;
    if (url === '/api/v1/pos/orders/700') return { ...servingOrder, status: getStatus() };
    return [];
  });
}

const toastTexts = () =>
  useToastStore
    .getState()
    .toasts.map((t) => `${t.title} ${t.description ?? ''}`)
    .join(' | ');

describe('POS cảm ứng (/pos/touch)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    useToastStore.getState().clearToasts();
    useAuthStore.getState().clearAuth();

    const socket = new MockSocket();
    vi.spyOn(socketClient, 'connectPosSocket').mockReturnValue(
      socket as unknown as ReturnType<typeof socketClient.connectPosSocket>,
    );
    vi.spyOn(socketClient, 'getPosSocket').mockImplementation(
      () => socket as unknown as ReturnType<typeof socketClient.getPosSocket>,
    );

    useAuthStore.getState().setAuth({
      accessToken: 'cashier-jwt-token',
      user: {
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
            delete: true,
            splitKitchen: true,
            tableAction: true,
            checkout: true,
          },
        }),
      },
    });
  });

  it('marks <html> for touch sizing while mounted and shows the table summary with seated time', async () => {
    mockGetApi();
    const view = renderTouchPage();

    expect(document.documentElement).toHaveAttribute('data-pos-touch', 'true');
    await screen.findByTestId('touch-table-card-7');
    expect(screen.getByTestId('touch-table-summary')).toHaveTextContent('Trống 1/2 bàn');
    expect(screen.getByTestId('touch-table-card-7')).toHaveTextContent('1h:21p');
    expect(screen.getByTestId('touch-table-card-1')).toHaveTextContent('Bàn trống');

    fireEvent.click(screen.getByTestId('touch-only-occupied'));
    expect(screen.queryByTestId('touch-table-card-1')).not.toBeInTheDocument();

    view.unmount();
    expect(document.documentElement).not.toHaveAttribute('data-pos-touch');
  });

  it('taps an empty table, adds items through the option dialog and creates a DINE_IN order', async () => {
    mockGetApi();
    const postSpy = vi.spyOn(apiClient, 'post').mockImplementation(async (url: string, body?: unknown) => {
      if (url === '/api/v1/pos/drafts') {
        return {
          ...(body as Record<string, unknown>),
          id: 'draft-701',
          revision: 1,
          tableName: 'Bàn 01',
          createdAt: '2026-11-23T08:15:00.000Z',
          updatedAt: '2026-11-23T08:15:00.000Z',
        };
      }
      if (url === '/api/v1/pos/drafts/draft-701/submit') {
        return {
          draftId: 'draft-701',
          idempotentReplay: false,
          order: {
            orderId: 701,
            orderCode: 'HD-20261123-0021',
            orderType: 'DINE_IN',
            tableId: 1,
            takeawayNumber: null,
            tableLabel: 'Bàn 01',
            status: 'SERVING',
            totalAmount: 115000,
          },
        };
      }
      throw new Error(`Unexpected POST ${url}`);
    });
    renderTouchPage();

    fireEvent.click(await screen.findByTestId('touch-table-card-1'));
    expect(await screen.findByTestId('touch-order-screen')).toBeInTheDocument();
    expect(screen.getByTestId('touch-order-title')).toHaveTextContent('Bàn 01');

    fireEvent.click(await screen.findByTestId('touch-product-102'));
    fireEvent.click(screen.getByTestId('touch-product-102'));
    expect(screen.getByTestId('touch-product-qty-102')).toHaveTextContent('2');
    // Chạm lặp lại cùng món thì cộng dồn trên một dòng, không tách thành 2 dòng.
    expect(screen.getByTestId('touch-draft-item-0')).toBeInTheDocument();
    expect(screen.queryByTestId('touch-draft-item-1')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('touch-product-101'));
    const modal = await screen.findByTestId('pos-modifier-modal');
    fireEvent.click(within(modal).getByTestId('pos-mod-option-11'));
    fireEvent.click(within(modal).getByTestId('pos-confirm-modifier-btn'));

    expect(screen.getByTestId('touch-cart-total')).toHaveTextContent('115.000 đ');

    fireEvent.click(screen.getByTestId('touch-submit-draft'));
    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/api/v1/pos/drafts',
        expect.objectContaining({
          orderType: 'DINE_IN',
          tableId: 1,
          items: [
            expect.objectContaining({ productId: 102, quantity: 2 }),
            expect.objectContaining({
              productId: 101,
              quantity: 1,
              modifiers: [expect.objectContaining({ modifierId: 11 })],
            }),
          ],
        }),
      );
      expect(postSpy).toHaveBeenCalledWith(
        '/api/v1/pos/drafts/draft-701/submit',
        expect.objectContaining({ expectedRevision: 1, idempotencyKey: expect.any(String) }),
      );
    });
  });

  it('filters the menu as you type without needing Enter (accent-insensitive)', async () => {
    mockGetApi();
    renderTouchPage();

    fireEvent.click(await screen.findByTestId('touch-table-card-1'));
    await screen.findByTestId('touch-product-101');
    fireEvent.change(screen.getByTestId('touch-menu-search'), { target: { value: 'tra dao' } });

    await waitFor(() => {
      expect(screen.queryByTestId('touch-product-101')).not.toBeInTheDocument();
    });
    expect(screen.getByTestId('touch-product-102')).toBeInTheDocument();
  });

  it('opens an occupied table, sends only NEW items to the kitchen and opens checkout', async () => {
    mockGetApi();
    const postSpy = vi.spyOn(apiClient, 'post').mockImplementation(async (url: string) => {
      if (url === '/api/v1/pos/orders/700/split-kitchen') {
        return { tickets: [], batchNo: 2, message: 'Không có món mới cần tách' };
      }
      throw new Error(`Unexpected POST ${url}`);
    });
    renderTouchPage();

    fireEvent.click(await screen.findByTestId('touch-table-card-7'));
    const splitButton = await screen.findByTestId('touch-split-kitchen');
    expect(splitButton).toHaveTextContent('Gửi bếp (1)');
    expect(screen.getByTestId('touch-order-title')).toHaveTextContent('Bàn 07');

    fireEvent.click(splitButton);
    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith('/api/v1/pos/orders/700/split-kitchen');
    });

    fireEvent.click(screen.getByTestId('touch-checkout'));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });

  it('asks before cancelling a printed item and only then calls the API', async () => {
    mockGetApi();
    const patchSpy = vi.spyOn(apiClient, 'patch').mockResolvedValue({
      orderId: 700,
      totalAmount: 30000,
      requireCancellationSlip: false,
      kitchenCancellationSlips: [],
    });
    renderTouchPage();

    fireEvent.click(await screen.findByTestId('touch-table-card-7'));
    fireEvent.click(await screen.findByTestId('touch-cancel-printed-9001'));
    expect(await screen.findByTestId('touch-confirm-dialog')).toHaveTextContent(
      'Huỷ món đã gửi bếp?',
    );
    expect(patchSpy).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('touch-confirm-accept'));
    await waitFor(() => {
      expect(patchSpy).toHaveBeenCalledWith('/api/v1/pos/orders/700/items', {
        removeItemIds: [9001],
      });
    });
  });

  it('saves the unsent cart and returns without a confirmation', async () => {
    mockGetApi();
    vi.spyOn(apiClient, 'post').mockResolvedValue({ ...parkedDraft, tableId: 1, tableName: 'Bàn 01' });
    renderTouchPage();

    fireEvent.click(await screen.findByTestId('touch-table-card-1'));
    fireEvent.click(await screen.findByTestId('touch-product-102'));
    fireEvent.click(screen.getByTestId('touch-back-to-tables'));

    expect(screen.queryByTestId('touch-confirm-dialog')).not.toBeInTheDocument();
    expect(await screen.findByTestId('touch-table-board')).toBeInTheDocument();
  });

  it('kiosk menu toggles the device mode and exits back to the full /pos screen', async () => {
    mockGetApi();
    renderTouchPage();

    await screen.findByTestId('touch-table-card-1');
    fireEvent.click(screen.getByTestId('touch-kiosk-menu-btn'));
    fireEvent.click(await screen.findByTestId('touch-sheet-action-device-mode'));
    await waitFor(() => {
      expect(localStorage.getItem(POS_DEVICE_MODE_STORAGE_KEY)).toBe('touch');
    });

    fireEvent.click(screen.getByTestId('touch-kiosk-menu-btn'));
    fireEvent.click(await screen.findByTestId('touch-sheet-action-exit'));
    expect(await screen.findByTestId('desktop-pos-route')).toBeInTheDocument();
    // Thoát không xoá ghi nhớ của máy: lần đăng nhập sau vẫn vào thẳng màn cảm ứng.
    expect(localStorage.getItem(POS_DEVICE_MODE_STORAGE_KEY)).toBe('touch');
  });

  it('warns and returns to the table map when the open order is paid on another device', async () => {
    let status: OrderDetailResponse['status'] = 'SERVING';
    mockGetApiWithOrderStatus(() => status);
    const view = renderTouchPage();

    fireEvent.click(await screen.findByTestId('touch-table-card-7'));
    expect(await screen.findByTestId('touch-checkout')).toBeEnabled();

    // Thu ngân khác vừa thanh toán đơn này; socket làm mới dữ liệu đơn.
    status = 'PAID';
    await view.queryClient.invalidateQueries();

    expect(await screen.findByTestId('touch-table-board')).toBeInTheDocument();
    await waitFor(() => expect(toastTexts()).toContain('máy khác'));
  });

  it('does not claim "another device" when this screen checks the order out itself', async () => {
    let status: OrderDetailResponse['status'] = 'SERVING';
    mockGetApiWithOrderStatus(() => status);
    const view = renderTouchPage();
    vi.spyOn(apiClient, 'post').mockImplementation(async (url: string) => {
      if (url === '/api/v1/pos/orders/700/checkout') {
        status = 'PAID';
        // Như trình duyệt thật: dữ liệu đơn (đã PAID) về và hiển thị TRƯỚC khi lệnh thanh toán
        // trả kết quả và màn hình bỏ chọn đơn.
        await view.queryClient.refetchQueries({ queryKey: ['pos', 'order', 700] });
        await new Promise((resolve) => setTimeout(resolve, 50));
        return { orderId: 700, status: 'PAID', paidAt: new Date().toISOString() };
      }
      throw new Error(`Unexpected POST ${url}`);
    });

    fireEvent.click(await screen.findByTestId('touch-table-card-7'));
    fireEvent.click(await screen.findByTestId('touch-checkout'));
    fireEvent.click(await screen.findByTestId('payment-method-CASH'));
    fireEvent.click(screen.getByTestId('checkout-confirm-noprint-btn'));

    expect(await screen.findByTestId('touch-table-board')).toBeInTheDocument();
    await waitFor(() => expect(toastTexts()).toMatch(/thanh toán/i));
    expect(toastTexts()).not.toContain('máy khác');
  });

  it('selects the All tab and shows a board for the default tab', async () => {
    mockGetApi();
    renderTouchPage();

    await screen.findByTestId('touch-table-card-1');
    expect(screen.getByTestId('touch-tab-all')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('touch-table-board')).toHaveAttribute('data-tab', 'all');
  });

  it('shows the new takeaway tile, numbered takeaways and then tables in one All grid', async () => {
    mockGetApi(boardGridWithTakeaways);
    renderTouchPage();

    const takeawayCard01 = await screen.findByTestId('touch-takeaway-card-801');
    expect(takeawayCard01).toHaveTextContent('Mang về');
    expect(takeawayCard01).toHaveTextContent('#01');
    expect(screen.getByTestId('touch-takeaway-card-802')).toHaveTextContent('#02');
    expect(screen.getByTestId('touch-table-card-7')).toBeInTheDocument();
    expect(Array.from(screen.getByTestId('touch-table-grid').children).map((child) => child.getAttribute('data-testid'))).toEqual([
      'touch-new-untargeted-draft',
      'touch-new-takeaway',
      'touch-takeaway-card-801',
      'touch-takeaway-card-802',
      'touch-table-card-1',
      'touch-table-card-7',
    ]);
  });

  it('shows saved carts in their own tab and resumes the selected draft', async () => {
    mockGetApi(grid, [parkedDraft]);
    renderTouchPage();

    expect(screen.queryByTestId('pos-parked-drafts')).not.toBeInTheDocument();
    const draftsTab = await screen.findByTestId('touch-tab-drafts');
    await waitFor(() => expect(draftsTab).toHaveTextContent('Lưu tạm (1)'));
    fireEvent.click(draftsTab);

    expect(screen.getByTestId('touch-table-board')).toHaveAttribute('data-tab', 'drafts');
    expect(screen.queryByTestId('touch-table-card-1')).not.toBeInTheDocument();
    expect(screen.getByTestId('touch-table-grid').firstElementChild).toHaveAttribute(
      'data-testid',
      'touch-new-untargeted-draft',
    );
    expect(screen.getAllByTestId('touch-new-untargeted-draft')).toHaveLength(1);
    expect(screen.getByTestId('pos-parked-drafts')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('pos-resume-draft-draft-701'));

    expect(await screen.findByTestId('touch-order-screen')).toBeInTheDocument();
    expect(screen.getByTestId('touch-order-title')).toHaveTextContent('Bàn 01');
  });

  it('waits for saved carts before showing the empty state', async () => {
    let resolveDrafts!: (value: { drafts: PosDraftResponse[] }) => void;
    const pendingDrafts = new Promise<{ drafts: PosDraftResponse[] }>((resolve) => {
      resolveDrafts = resolve;
    });
    vi.spyOn(apiClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/api/v1/pos/tables') return grid;
      if (url === '/api/v1/pos/drafts') return pendingDrafts;
      if (url === '/api/v1/menu/products') return products;
      return [];
    });
    renderTouchPage();

    fireEvent.click(await screen.findByTestId('touch-tab-drafts'));
    expect(screen.getByTestId('touch-drafts-loading')).toHaveTextContent('Đang tải giỏ tạm');
    expect(screen.queryByTestId('touch-drafts-empty-state')).not.toBeInTheDocument();

    resolveDrafts({ drafts: [] });
    expect(await screen.findByTestId('touch-drafts-empty-state')).toHaveTextContent('Chưa có giỏ tạm');
  });

  it('shows a retry action when saved carts fail to load', async () => {
    let attempts = 0;
    vi.spyOn(apiClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/api/v1/pos/tables') return grid;
      if (url === '/api/v1/pos/drafts') {
        attempts += 1;
        if (attempts === 1) throw new Error('network unavailable');
        return { drafts: [] };
      }
      if (url === '/api/v1/menu/products') return products;
      return [];
    });
    renderTouchPage();

    fireEvent.click(await screen.findByTestId('touch-tab-drafts'));
    fireEvent.click(await screen.findByRole('button', { name: 'Thử lại' }));

    expect(await screen.findByTestId('touch-drafts-empty-state')).toHaveTextContent('Chưa có giỏ tạm');
    expect(attempts).toBe(2);
  });

  it('shows an empty state in Lưu tạm and switches to it after saving a cart', async () => {
    let savedDrafts: PosDraftResponse[] = [];
    mockGetApi(grid, () => savedDrafts);
    vi.spyOn(apiClient, 'post').mockImplementation(async (url: string, body?: unknown) => {
      if (url !== '/api/v1/pos/drafts') throw new Error(`Unexpected POST ${url}`);
      const now = new Date().toISOString();
      const draft: PosDraftResponse = {
        ...(body as Omit<PosDraftResponse, 'id' | 'revision' | 'tableName' | 'createdAt' | 'updatedAt'>),
        id: 'draft-702',
        revision: 1,
        tableName: null,
        createdAt: now,
        updatedAt: now,
      };
      savedDrafts = [draft];
      return draft;
    });
    renderTouchPage();

    fireEvent.click(await screen.findByTestId('touch-tab-drafts'));
    expect(screen.getByTestId('touch-drafts-empty-state')).toHaveTextContent('Chưa có giỏ tạm');
    fireEvent.click(screen.getByTestId('touch-tab-all'));
    fireEvent.click(screen.getByTestId('touch-new-untargeted-draft'));
    fireEvent.click(await screen.findByTestId('touch-product-102'));
    fireEvent.click(screen.getByTestId('touch-save-draft'));

    await waitFor(() => expect(screen.getByTestId('touch-tab-drafts')).toHaveAttribute('aria-selected', 'true'));
    expect(await screen.findByTestId('pos-resume-draft-draft-702')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('pos-resume-draft-draft-702'));
    await screen.findByTestId('touch-order-screen');
    fireEvent.click(screen.getByRole('button', { name: 'Gán bàn hoặc chọn Mang về' }));

    expect(await screen.findByTestId('touch-table-board')).toHaveAttribute('data-tab', 'all');
    expect(await screen.findByTestId('touch-table-card-1')).toBeInTheDocument();
    expect(screen.getByTestId('touch-new-takeaway')).toBeInTheDocument();
  });

  it('omits the new takeaway tile without create permission and starts with the first takeaway', async () => {
    mockGetApi(boardGridWithTakeaways);
    const user = useAuthStore.getState().user!;
    useAuthStore.getState().setAuth({
      accessToken: 'cashier-jwt-token',
      user: {
        ...user,
        permissions: UserPermissionsSchema.parse({ pos: { view: true, create: false } }),
      },
    });
    renderTouchPage();

    await screen.findByTestId('touch-takeaway-card-801');
    expect(screen.queryByTestId('touch-new-takeaway')).not.toBeInTheDocument();
    expect(screen.getByTestId('touch-table-grid').firstElementChild).toHaveAttribute(
      'data-testid',
      'touch-takeaway-card-801',
    );
  });

  it('starts with the first table when there are no takeaways and no create permission', async () => {
    mockGetApi({ ...grid, takeaways: [] });
    const user = useAuthStore.getState().user!;
    useAuthStore.getState().setAuth({
      accessToken: 'cashier-jwt-token',
      user: {
        ...user,
        permissions: UserPermissionsSchema.parse({ pos: { view: true, create: false } }),
      },
    });
    renderTouchPage();

    await screen.findByTestId('touch-table-card-1');
    expect(screen.queryByTestId('touch-new-takeaway')).not.toBeInTheDocument();
    expect(screen.getByTestId('touch-table-grid').firstElementChild).toHaveAttribute(
      'data-testid',
      'touch-table-card-1',
    );
  });

  it('shows only table cards in the Tables tab', async () => {
    mockGetApi(boardGridWithTakeaways);
    renderTouchPage();

    fireEvent.click(await screen.findByTestId('touch-tab-tables'));

    expect(screen.getByTestId('touch-table-board')).toHaveAttribute('data-tab', 'tables');
    expect(screen.queryByTestId('touch-new-takeaway')).not.toBeInTheDocument();
    expect(screen.queryByTestId('touch-new-untargeted-draft')).not.toBeInTheDocument();
    expect(screen.queryByTestId('touch-takeaway-card-801')).not.toBeInTheDocument();
    expect(Array.from(screen.getByTestId('touch-table-grid').children).map((child) => child.getAttribute('data-testid'))).toEqual([
      'touch-table-card-1',
      'touch-table-card-7',
    ]);
  });

  it('shows only takeaways in the Takeaway tab and hides the table filter', async () => {
    mockGetApi(boardGridWithTakeaways);
    renderTouchPage();

    fireEvent.click(await screen.findByTestId('touch-tab-takeaway'));

    expect(screen.getByTestId('touch-table-board')).toHaveAttribute('data-tab', 'takeaway');
    expect(screen.queryByTestId('touch-table-card-1')).not.toBeInTheDocument();
    expect(screen.getByTestId('touch-new-takeaway')).toBeInTheDocument();
    expect(screen.getAllByTestId('touch-new-untargeted-draft')).toHaveLength(1);
    expect(screen.getByTestId('touch-takeaway-card-801')).toBeInTheDocument();
    expect(screen.getByTestId('touch-tab-takeaway')).toHaveTextContent('Mang về (2)');
    expect(screen.queryByTestId('touch-only-occupied')).not.toBeInTheDocument();
  });

  it('starts a new unassigned cart from the Drafts tab', async () => {
    mockGetApi(grid, [parkedDraft]);
    renderTouchPage();

    fireEvent.click(await screen.findByTestId('touch-tab-drafts'));
    expect(screen.getAllByTestId('touch-new-untargeted-draft')).toHaveLength(1);
    fireEvent.click(screen.getByTestId('touch-new-untargeted-draft'));

    expect(await screen.findByTestId('touch-order-screen')).toBeInTheDocument();
    expect(screen.getByTestId('touch-order-title')).toHaveTextContent('Giỏ chưa gán bàn');
  });

  it('does not duplicate a takeaway while switching tabs when its id matches a table id', async () => {
    mockGetApi({
      ...grid,
      takeaways: [{ ...takeaway01, orderId: 7, takeawayNumber: 7 }],
    });
    renderTouchPage();

    const allTab = await screen.findByTestId('touch-tab-all');
    const tablesTab = screen.getByTestId('touch-tab-tables');
    const takeawayTab = screen.getByTestId('touch-tab-takeaway');
    const board = screen.getByTestId('touch-table-grid');

    for (let index = 0; index < 3; index += 1) {
      fireEvent.click(tablesTab);
      fireEvent.click(takeawayTab);
      expect(within(board).getAllByTestId('touch-takeaway-card-7')).toHaveLength(1);
      fireEvent.click(allTab);
      expect(within(board).getAllByTestId('touch-takeaway-card-7')).toHaveLength(1);
    }
  });

  it('keeps takeaway tiles visible when the All tab filters out empty tables', async () => {
    mockGetApi(boardGridWithTakeaways);
    renderTouchPage();

    fireEvent.click(await screen.findByTestId('touch-only-occupied'));

    expect(screen.queryByTestId('touch-table-card-1')).not.toBeInTheDocument();
    expect(screen.getByTestId('touch-new-takeaway')).toBeInTheDocument();
    expect(screen.getByTestId('touch-takeaway-card-801')).toBeInTheDocument();
    expect(screen.getByTestId('touch-table-card-7')).toBeInTheDocument();
  });

  it('keeps takeaway tiles and shows the existing empty-table message when no tables have orders', async () => {
    const emptyTableGrid: PosTableGridResponse = {
      tables: grid.tables.map((table) => ({
        ...table,
        status: 'AVAILABLE',
        activeOrderId: null,
        activeOrder: null,
      })),
      takeaways: [takeaway02, takeaway01],
    };
    mockGetApi(emptyTableGrid);
    renderTouchPage();

    fireEvent.click(await screen.findByTestId('touch-only-occupied'));

    expect(screen.queryByTestId('touch-table-card-1')).not.toBeInTheDocument();
    expect(screen.queryByTestId('touch-table-card-7')).not.toBeInTheDocument();
    expect(screen.getByTestId('touch-new-takeaway')).toBeInTheDocument();
    expect(screen.getByTestId('touch-takeaway-card-801')).toBeInTheDocument();
    expect(screen.queryByText('Chưa có bàn nào đang có hoá đơn')).not.toBeInTheDocument();
  });

  it('shows the existing empty-table message when the All filter removes every table and takeaway', async () => {
    const emptyTableGrid: PosTableGridResponse = {
      tables: grid.tables.map((table) => ({
        ...table,
        status: 'AVAILABLE',
        activeOrderId: null,
        activeOrder: null,
      })),
      takeaways: [],
    };
    mockGetApi(emptyTableGrid);
    renderTouchPage();

    fireEvent.click(await screen.findByTestId('touch-only-occupied'));

    expect(await screen.findByText('Chưa có bàn nào đang có hoá đơn')).toBeInTheDocument();
    expect(screen.getByTestId('touch-new-takeaway')).toBeInTheDocument();
  });

  it('keeps the selected board tab after opening a takeaway and returning to the board', async () => {
    vi.spyOn(apiClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/api/v1/pos/tables') return boardGridWithTakeaways;
      if (url === '/api/v1/menu/products') return products;
      if (url === '/api/v1/pos/orders/801') {
        return {
          ...servingOrder,
          orderId: 801,
          orderCode: takeaway01.orderCode,
          orderType: 'TAKEAWAY',
          tableId: null,
          tableLabel: 'Mang về #01',
          takeawayNumber: 1,
        };
      }
      return [];
    });
    renderTouchPage();

    fireEvent.click(await screen.findByTestId('touch-tab-takeaway'));
    fireEvent.click(await screen.findByTestId('touch-takeaway-card-801'));
    await waitFor(() =>
      expect(screen.getByTestId('touch-order-title')).toHaveTextContent('Mang về'),
    );
    fireEvent.click(screen.getByTestId('touch-back-to-tables'));

    await waitFor(() => {
      expect(screen.getByTestId('touch-table-board')).toHaveAttribute('data-tab', 'takeaway');
      expect(screen.getByTestId('touch-tab-takeaway')).toHaveAttribute('aria-selected', 'true');
    });
  });

  it('shows the empty takeaway message when the cashier cannot create orders', async () => {
    mockGetApi({ ...grid, takeaways: [] });
    const user = useAuthStore.getState().user!;
    useAuthStore.getState().setAuth({
      accessToken: 'cashier-jwt-token',
      user: {
        ...user,
        permissions: UserPermissionsSchema.parse({ pos: { view: true, create: false } }),
      },
    });
    renderTouchPage();

    fireEvent.click(await screen.findByTestId('touch-tab-takeaway'));
    expect(await screen.findByText('Chưa có đơn mang về nào đang phục vụ')).toBeInTheDocument();
  });

  it('starts a new takeaway from the All tab tile', async () => {
    mockGetApi();
    renderTouchPage();

    fireEvent.click(await screen.findByTestId('touch-new-takeaway'));
    expect(await screen.findByTestId('touch-order-title')).toHaveTextContent('Mang về');
  });

  it('lets the cashier pick table and menu columns from the ⋮ menu, saved for this device', async () => {
    mockGetApi();
    renderTouchPage();

    await screen.findByTestId('touch-table-card-1');
    expect(screen.getByTestId('touch-table-grid')).toHaveAttribute('data-columns', '6');

    fireEvent.click(screen.getByTestId('touch-kiosk-menu-btn'));
    fireEvent.click(await screen.findByTestId('touch-sheet-action-layout'));
    const dialog = await screen.findByTestId('touch-layout-dialog');
    expect(within(dialog).getByTestId('layout-tables-auto')).toHaveAttribute('aria-checked', 'true');

    fireEvent.click(within(dialog).getByTestId('layout-tables-4'));
    fireEvent.click(within(dialog).getByTestId('layout-menu-3'));
    expect(screen.getByTestId('touch-table-grid')).toHaveAttribute('data-columns', '4');
    expect(JSON.parse(localStorage.getItem('fnb-pos-touch-layout') ?? '{}')).toEqual({
      tableColumns: 4,
      menuColumns: 3,
    });

    fireEvent.keyDown(dialog, { key: 'Escape' });
    fireEvent.click(screen.getByTestId('touch-table-card-1'));
    expect(await screen.findByTestId('touch-menu-grid')).toHaveAttribute('data-columns', '3');
  });

  it('still warns when another device pays an order this screen only moved to another table', async () => {
    let status: OrderDetailResponse['status'] = 'SERVING';
    mockGetApiWithOrderStatus(() => status);
    vi.spyOn(apiClient, 'post').mockImplementation(async (url: string) => {
      if (url === '/api/v1/pos/orders/700/table-action') {
        return { action: 'MOVE', sourceTableId: 7, targetTableId: 1, requireKitchenNoticePrint: false };
      }
      throw new Error(`Unexpected POST ${url}`);
    });
    const view = renderTouchPage();

    fireEvent.click(await screen.findByTestId('touch-table-card-7'));
    fireEvent.click(await screen.findByTestId('touch-table-action'));
    fireEvent.click(await screen.findByTestId('target-table-1'));
    fireEvent.click(screen.getByTestId('confirm-table-action-btn'));
    await waitFor(() => expect(screen.queryByTestId('table-action-dialog')).not.toBeInTheDocument());

    status = 'PAID';
    await view.queryClient.invalidateQueries();
    expect(await screen.findByTestId('touch-table-board')).toBeInTheDocument();
    await waitFor(() => expect(toastTexts()).toContain('máy khác'));
  });

  it('displays #AA LETTER takeaway labels on Touch board and edits draft / NEW order items directly (with 409 guard)', async () => {
    const letterGrid: PosTableGridResponse = {
      ...grid,
      takeaways: [
        {
          orderId: 801,
          orderCode: 'HD-20261127-0005',
          orderType: 'TAKEAWAY',
          tableId: null,
          tableLabel: 'Mang về #AA',
          takeawayNumber: 5,
          takeawayLabelFormat: 'LETTER',
          status: 'SERVING',
          totalAmount: 55000,
          createdAt: minutesAgo(3),
        },
      ],
    };
    mockGetApi(letterGrid);
    const patchSpy = vi.spyOn(apiClient, 'patch').mockResolvedValue({
      orderId: 700,
      totalAmount: 95000,
      requireCancellationSlip: false,
      kitchenCancellationSlips: [],
    });

    renderTouchPage();

    // LETTER takeaway badge appears cleanly as #AA on the card
    const takeawayCard = await screen.findByTestId('touch-takeaway-card-801');
    expect(takeawayCard).toHaveTextContent('#AA');

    // Open table 700: PRINTED item (9001) has no edit trigger; NEW item (9002) does
    fireEvent.click(screen.getByTestId('touch-table-card-7'));
    expect(await screen.findByTestId('touch-order-item-9001')).toBeInTheDocument();
    expect(screen.queryByTestId('touch-edit-item-9001')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('touch-edit-item-9002'));
    expect(await screen.findByTestId('pos-modifier-modal')).toBeInTheDocument();
    fireEvent.change(screen.getByTestId('pos-item-note-input'), {
      target: { value: 'Ít đá lại' },
    });
    fireEvent.click(screen.getByTestId('pos-confirm-modifier-btn'));

    await waitFor(() => {
      expect(patchSpy).toHaveBeenCalledWith('/api/v1/pos/orders/700/items', {
        updates: [
          {
            orderItemId: 9002,
            expectedKitchenStatus: 'NEW',
            quantity: 1,
            modifiers: [],
            itemNote: 'Ít đá lại',
          },
        ],
      });
    });

    // 409 race closes modal cleanly & shows toast
    patchSpy.mockRejectedValueOnce(
      new ApiClientError({
        statusCode: 409,
        error: 'Conflict',
        code: ErrorCodes.POS_ITEM_ALREADY_PRINTED,
        message: 'Món đã tách bếp',
        details: null,
        requestId: 'touch-409',
      }),
    );
    fireEvent.click(screen.getByTestId('touch-edit-item-9002'));
    expect(await screen.findByTestId('pos-modifier-modal')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('pos-confirm-modifier-btn'));
    await waitFor(() => {
      expect(screen.queryByTestId('pos-modifier-modal')).not.toBeInTheDocument();
    });
    expect(toastTexts()).toContain('Món đã tách bếp');

    // Draft item edit on empty table 1
    fireEvent.click(screen.getByTestId('touch-back-to-tables'));
    fireEvent.click(await screen.findByTestId('touch-table-card-1'));
    fireEvent.click(await screen.findByTestId('touch-product-101'));
    expect(await screen.findByTestId('pos-modifier-modal')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('pos-mod-option-10'));
    fireEvent.click(screen.getByTestId('pos-confirm-modifier-btn'));

    fireEvent.click(await screen.findByTestId('touch-edit-draft-item-0'));
    expect(await screen.findByTestId('pos-modifier-modal')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('pos-mod-option-11'));
    fireEvent.change(screen.getByTestId('pos-item-note-input'), {
      target: { value: 'Không ớt' },
    });
    fireEvent.click(screen.getByTestId('pos-confirm-modifier-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('touch-draft-item-0')).toHaveTextContent('Cấp 1');
      expect(screen.getByTestId('touch-draft-item-0')).toHaveTextContent('Không ớt');
    });
  });

  it('exercises touch-cart-panel addon takeaway toggle, batch reprint, printed item cancel, and cancel-order custom reason dialog', async () => {
    mockGetApi();
    const postSpy = vi.spyOn(apiClient, 'post').mockImplementation(async (url: string) => {
      if (url === '/api/v1/pos/orders/700/reprint-kitchen') {
        return {
          orderId: 700,
          orderCode: 'HD-20261123-0020',
          orderType: 'DINE_IN',
          tableLabel: 'Bàn 07',
          tickets: [],
        };
      }
      if (url === '/api/v1/pos/orders/700/cancel') {
        return {
          orderId: 700,
          status: 'VOIDED',
          requireCancellationSlip: true,
          kitchenCancellationSlips: [],
        };
      }
      return {};
    });
    const patchSpy = vi.spyOn(apiClient, 'patch').mockResolvedValue({
      orderId: 700,
      totalAmount: 30000,
      requireCancellationSlip: true,
      kitchenCancellationSlips: [],
    });

    renderTouchPage();

    fireEvent.click(await screen.findByTestId('touch-table-card-7'));
    expect(await screen.findByTestId('touch-order-item-9001')).toBeInTheDocument();

    // Addon mode selector toggle
    fireEvent.click(screen.getByTestId('touch-addon-mode-takeaway'));
    expect(screen.getByTestId('touch-addon-mode-takeaway')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByTestId('touch-addon-mode-dine-in'));
    expect(screen.getByTestId('touch-addon-mode-dine-in')).toHaveAttribute('aria-pressed', 'true');

    // Reprint printed batch 1
    fireEvent.click(screen.getByTestId('touch-reprint-batch-1'));
    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith('/api/v1/pos/orders/700/reprint-kitchen', { batchNo: 1 });
    });

    // Cancel printed item 9001 with confirm dialog
    fireEvent.click(screen.getByTestId('touch-cancel-printed-9001'));
    const confirmCancelItemBtn = await screen.findByRole('button', { name: 'Huỷ món' });
    fireEvent.click(confirmCancelItemBtn);
    await waitFor(() => {
      expect(patchSpy).toHaveBeenCalledWith('/api/v1/pos/orders/700/items', {
        removeItemIds: [9001],
      });
    });

    // Open More actions -> Cancel Order -> Custom reason -> Confirm
    fireEvent.click(screen.getByTestId('touch-more-actions'));
    fireEvent.click(await screen.findByTestId('touch-sheet-action-cancel-order'));
    expect(await screen.findByTestId('cancel-order-confirm-dialog')).toBeInTheDocument();
    expect(screen.getByTestId('cancel-order-printed-warning')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('cancel-reason-chip-custom'));
    const reasonInput = screen.getByTestId('cancel-order-custom-reason-input');
    fireEvent.change(reasonInput, { target: { value: 'Ngắn' } });
    expect(screen.getByTestId('cancel-order-reason-error')).toBeInTheDocument();
    expect(screen.getByTestId('btn-cancel-order-confirm')).toBeDisabled();

    fireEvent.change(reasonInput, { target: { value: 'Khách báo đổi món khác' } });
    fireEvent.click(screen.getByTestId('btn-cancel-order-confirm'));
    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith('/api/v1/pos/orders/700/cancel', {
        voidReason: 'Khách báo đổi món khác',
      });
    });
  });

  it('exercises live workspace applyDiscount, split-provisional (qrOverLimit), and split-checkout (partial & full) from Touch mode', async () => {
    vi.spyOn(apiClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/api/v1/pos/tables') return grid;
      if (url === '/api/v1/pos/drafts') return { drafts: [] };
      if (url === '/api/v1/menu/products') return products;
      if (url === '/api/v1/pos/orders/700') return servingOrder;
      if (url === '/api/v1/pos/orders/700/applicable-discounts') {
        return {
          subtotalAmount: 85000,
          currentDiscountSnapshot: null,
          items: [
            {
              id: 1,
              code: 'GIAM10',
              name: 'Giảm 10%',
              valueType: 'PERCENT',
              value: 10,
              maxDiscountAmount: 20000,
              scope: 'ORDER',
              minOrderAmount: null,
              targetCategoryIds: [],
              targetProductIds: [],
              endsAt: null,
              usageLimit: null,
              usedCount: 0,
              remainingCount: null,
              estimatedDiscountAmount: 8500,
              isEligibleForCurrentOrder: true,
              warningCode: null,
              warningMessage: null,
            },
          ],
        };
      }
      return [];
    });
    const postSpy = vi.spyOn(apiClient, 'post').mockImplementation(async (url: string) => {
      if (url === '/api/v1/pos/orders/700/discount') {
        return { ...servingOrder, subtotalAmount: 85000, discountAmount: 8500, totalAmount: 76500 };
      }
      if (url === '/api/v1/pos/orders/700/split-provisional-bill') {
        return {
          orderId: 700,
          orderCode: 'HD-20261123-0020',
          orderType: 'DINE_IN',
          tableId: 7,
          takeawayNumber: null,
          subtotalAmount: 55000,
          discountAmount: 0,
          totalAmount: 55000,
          status: 'SERVING',
          items: [
            {
              name: 'Mì Kim Chi Bò Mỹ',
              quantity: 1,
              unitPrice: 55000,
              lineTotal: 55000,
              modifiers: [],
              note: null,
            },
          ],
          paymentAccount: {
            id: 1,
            label: 'TK VPBank',
            bankCode: 'VPB',
            bankName: 'VPBank',
            accountNo: '123',
            accountName: 'CHU QUAN',
          },
          qrOverLimit: true,
          qrRotated: false,
        };
      }
      if (url === '/api/v1/pos/orders/700/split-checkout') {
        return {
          paidOrderId: 799,
          paidOrderCode: 'HD-20261123-0799',
          paidAt: '2026-11-28T02:00:00.000Z',
          isFullCheckout: false,
          remainingTotalAmount: 30000,
        };
      }
      return {};
    });

    renderTouchPage();
    fireEvent.click(await screen.findByTestId('touch-table-card-7'));
    expect(await screen.findByTestId('touch-open-discount')).toBeEnabled();

    // Apply discount code via PosDiscountDialog
    fireEvent.click(screen.getByTestId('touch-open-discount'));
    expect(await screen.findByTestId('applicable-discount-GIAM10')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('applicable-discount-GIAM10'));
    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith('/api/v1/pos/orders/700/discount', { code: 'GIAM10' });
    });

    // Open Split Provisional via More Actions sheet
    fireEvent.click(screen.getByTestId('touch-more-actions'));
    fireEvent.click(await screen.findByTestId('touch-sheet-action-split-provisional'));
    expect(await screen.findByTestId('split-order-items-dialog')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('split-item-toggle-9001'));
    fireEvent.click(screen.getByTestId('confirm-split-provisional-btn'));
    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/api/v1/pos/orders/700/split-provisional-bill',
        expect.objectContaining({ items: [{ orderItemId: 9001, quantity: 1 }] }),
      );
    });
    expect(toastTexts()).toContain('Đã in phiếu tạm tính tách đơn');

    // Open Split Checkout via More Actions sheet (even while discounted!)
    fireEvent.click(screen.getByTestId('touch-more-actions'));
    fireEvent.click(await screen.findByTestId('touch-sheet-action-split-checkout'));
    expect(await screen.findByTestId('split-order-items-dialog')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('split-item-toggle-9002'));
    fireEvent.click(screen.getByTestId('confirm-split-checkout-print-btn'));
    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/api/v1/pos/orders/700/split-checkout',
        expect.objectContaining({ paymentMethod: 'CASH', printReceipt: true }),
      );
    });
  });

  it('allows splitting discounted orders in Touch mode and locks changing discount when hasDiscountedSplit=true while keeping remove enabled', async () => {
    const discountedOrder = {
      ...servingOrder,
      subtotalAmount: 85000,
      discountAmount: 8000,
      discountId: 1,
      totalAmount: 77000,
      discountSnapshot: {
        kind: 'CODE' as const,
        discountId: 1,
        code: 'GIAM10',
        name: 'Giảm 10%',
        valueType: 'PERCENT' as const,
        value: 10,
        maxDiscountAmount: null,
        scope: 'ORDER' as const,
        targetCategoryIds: [],
        targetProductIds: [],
        minOrderAmount: null,
        appliedAt: '2026-11-28T01:00:00.000Z',
        appliedBy: 1,
        reason: null,
        hasDiscountedSplit: true,
      },
    };
    vi.spyOn(apiClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/api/v1/pos/tables') return grid;
      if (url === '/api/v1/pos/drafts') return { drafts: [] };
      if (url === '/api/v1/menu/products') return products;
      if (url === '/api/v1/pos/orders/700') return discountedOrder;
      return [];
    });

    renderTouchPage();
    fireEvent.click(await screen.findByTestId('touch-table-card-7'));
    expect(await screen.findByTestId('touch-open-discount')).toBeDisabled();

    fireEvent.click(screen.getByTestId('touch-more-actions'));
    expect(await screen.findByTestId('touch-sheet-action-remove-discount')).toBeEnabled();
    expect(screen.getByTestId('touch-sheet-action-split-provisional')).toBeEnabled();
    expect(screen.getByTestId('touch-sheet-action-split-checkout')).toBeEnabled();
  });

  it('handles narrow mobile viewport guard, initial error + retry recovery, and kiosk menu actions', async () => {
    const matchMediaSpy = vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({
      matches: /max-width:\s*767px/.test(query),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    try {
      mockGetApi();
      const narrowView = renderTouchPage();
      expect(await screen.findByTestId('touch-too-narrow')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Mở POS thường' }));
      expect(await screen.findByTestId('desktop-pos-route')).toBeInTheDocument();
      narrowView.unmount();
    } finally {
      matchMediaSpy.mockRestore();
    }

    // Initial table load error renders SystemErrorView and recovers on retry
    let failTables = true;
    vi.spyOn(apiClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/api/v1/pos/tables') {
        if (failTables) {
          throw new ApiClientError({ statusCode: 503, error: 'Service Unavailable', message: 'Bảo trì' });
        }
        return grid;
      }
      if (url === '/api/v1/pos/drafts') return { drafts: [] };
      if (url === '/api/v1/menu/products') return products;
      return [];
    });

    const view = renderTouchPage();
    expect(await screen.findByTestId('system-error-view')).toHaveAttribute('data-error-key', '503');
    failTables = false;
    fireEvent.click(screen.getByTestId('error-retry-btn'));
    expect(await screen.findByTestId('touch-table-card-1')).toBeInTheDocument();

    // Kiosk menu: reload, toggle device mode, open Management Hub
    fireEvent.click(screen.getByTestId('touch-kiosk-menu-btn'));
    fireEvent.click(await screen.findByTestId('touch-sheet-action-refresh'));
    fireEvent.click(screen.getByTestId('touch-kiosk-menu-btn'));
    fireEvent.click(await screen.findByTestId('touch-sheet-action-device-mode'));
    await waitFor(() => {
      expect(localStorage.getItem(POS_DEVICE_MODE_STORAGE_KEY)).toBe('touch');
    });
    fireEvent.click(screen.getByTestId('touch-kiosk-menu-btn'));
    fireEvent.click(await screen.findByTestId('touch-sheet-action-hub'));
    expect(await screen.findByTestId('touch-hub-route')).toBeInTheDocument();
    view.unmount();

    // Unsaved draft is saved when returning to the board
    vi.spyOn(apiClient, 'post').mockResolvedValue({ ...parkedDraft, tableId: 1, tableName: 'Bàn 01' });
    const view2 = renderTouchPage();
    fireEvent.click(await screen.findByTestId('touch-table-card-1'));
    fireEvent.click(await screen.findByTestId('touch-product-101'));
    expect(await screen.findByTestId('pos-modifier-modal')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('pos-mod-option-10'));
    fireEvent.click(screen.getByTestId('pos-confirm-modifier-btn'));

    // Back saves the draft and leaves without a confirmation dialog
    fireEvent.click(screen.getByTestId('touch-back-to-tables'));
    expect(await screen.findByTestId('touch-table-board')).toBeInTheDocument();
    expect(screen.queryByTestId('touch-confirm-accept')).not.toBeInTheDocument();

    // Kiosk logout
    fireEvent.click(screen.getByTestId('touch-kiosk-menu-btn'));
    fireEvent.click(await screen.findByText('Đăng xuất'));
    expect(await screen.findByTestId('login-route')).toBeInTheDocument();
    view2.unmount();
  });

  it('keeps out-of-stock products visible in TouchMenuBoard with disabled Tạm hết pill and blocks tapping', () => {
    vi.spyOn(apiClient, 'get').mockResolvedValue([]);
    const onAddItem = vi.fn();
    const outProduct: PublicMenuResponse['products'][number] = {
      id: 109,
      name: 'Mì Hết Touch',
      price: 58000,
      station: 'BEP_NAU',
      isAvailable: false,
      imageUrl: null,
      sortOrder: 3,
      comboItems: [],
      modifierGroups: [],
    };
    const hiddenProduct: PublicMenuResponse['products'][number] = {
      id: 110,
      name: 'Mì Tạm Ẩn Touch',
      price: 68000,
      station: 'BEP_NAU',
      isAvailable: false,
      isHidden: true,
      imageUrl: null,
      sortOrder: 4,
      comboItems: [],
      modifierGroups: [],
    };
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryProvider client={qc}>
        <TouchMenuBoard
          products={[...products, outProduct, hiddenProduct]}
          canAddItems
          quantityByProductId={new Map()}
          onAddItem={onAddItem}
        />
      </QueryProvider>,
    );

    expect(screen.queryByTestId('touch-product-110')).not.toBeInTheDocument();
    expect(screen.queryByText('Mì Tạm Ẩn Touch')).not.toBeInTheDocument();
    const card = screen.getByTestId('touch-product-109');
    expect(card).toBeDisabled();
    expect(card).toHaveAttribute('data-available', 'false');
    expect(card).toHaveAttribute('data-orderable', 'false');
    expect(screen.getByTestId('touch-product-out-of-stock-109')).toHaveTextContent('Tạm hết');
    fireEvent.click(card);
    expect(onAddItem).not.toHaveBeenCalled();
  });

  it('disables split provisional & split checkout with explanatory hint on 1-unit active orders in TouchCartPanel', async () => {
    const singleUnitOrder: OrderDetailResponse = {
      ...servingOrder,
      subtotalAmount: 55000,
      discountAmount: 0,
      totalAmount: 55000,
      items: [
        { ...servingOrder.items[0]!, quantity: 1, kitchenStatus: 'PRINTED' },
        { ...servingOrder.items[1]!, quantity: 1, kitchenStatus: 'CANCELLED' },
      ],
    };

    vi.spyOn(apiClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/api/v1/pos/tables') return grid;
      if (url === '/api/v1/pos/drafts') return { drafts: [] };
      if (url === '/api/v1/menu/products') return products;
      if (url === '/api/v1/pos/orders/700') return singleUnitOrder;
      return [];
    });

    renderTouchPage();
    fireEvent.click(await screen.findByTestId('touch-table-card-7'));
    fireEvent.click(await screen.findByTestId('touch-more-actions'));

    const splitProv = await screen.findByTestId('touch-sheet-action-split-provisional');
    const splitPay = await screen.findByTestId('touch-sheet-action-split-checkout');
    expect(splitProv).toBeDisabled();
    expect(splitPay).toBeDisabled();
    expect(splitProv).toHaveTextContent('Đơn cần từ 2 phần món trở lên để tách');
    expect(splitPay).toHaveTextContent('Đơn cần từ 2 phần món trở lên để tách');
  });

  it('holds Tất cả board cards behind placeholder skeleton tiles until initial drafts settle, while Phòng bàn still renders immediately', async () => {
    let resolveDrafts!: (value: { drafts: PosDraftResponse[] }) => void;
    const pendingDrafts = new Promise<{ drafts: PosDraftResponse[] }>((resolve) => {
      resolveDrafts = resolve;
    });
    vi.spyOn(apiClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/api/v1/pos/tables') return grid;
      if (url === '/api/v1/pos/drafts') return pendingDrafts;
      if (url === '/api/v1/menu/products') return products;
      return [];
    });

    renderTouchPage();

    // Waiting on first drafts fetch in Tất cả shows skeleton placeholders rather than tables that would later shift
    const board = await screen.findByTestId('touch-table-board');
    expect(board.querySelectorAll('[data-testid^="touch-table-card-"]')).toHaveLength(0);

    // Switching to Phòng bàn shows tables immediately without waiting on drafts
    fireEvent.click(screen.getByTestId('touch-tab-tables'));
    expect(screen.getByTestId('touch-table-card-1')).toBeInTheDocument();

    // Back to Tất cả -> resolve drafts -> both parked draft and tables render together atomically
    fireEvent.click(screen.getByTestId('touch-tab-all'));
    resolveDrafts({ drafts: [parkedDraft] });
    expect(await screen.findByTestId('pos-draft-card-draft-701')).toBeInTheDocument();
    expect(screen.getByTestId('touch-table-card-1')).toBeInTheDocument();
  });
});
