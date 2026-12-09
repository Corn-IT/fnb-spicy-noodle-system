import {
  DEFAULT_STORE_SETTINGS,
  ErrorCodes,
  type OrderDetailResponse,
  type PosTableGridResponse,
  type Product,
} from '@fnb/shared';
import { expect, test, type Page } from '@playwright/test';

import { MOCK_SUPER_ADMIN, setupMockApi } from './fixtures/api-mock';

const MULTI_CATEGORY_PRODUCTS: Product[] = [
  {
    id: 1,
    categoryId: 1,
    categoryName: 'Mì Cay 7 Cấp Độ Đặc Biệt',
    name: 'Mì Cay Hải Sản Thập Cẩm',
    subtitle: 'Tôm, mực, ngao',
    price: 55000,
    station: 'BEP_NAU',
    isAvailable: true,
    sortOrder: 1,
    imageUrl: null,
    modifierGroups: [],
    comboItems: [],
  },
  {
    id: 2,
    categoryId: 2,
    categoryName: 'Lẩu Kim Chi Hàn Quốc',
    name: 'Lẩu Bò Mỹ Kim Chi',
    subtitle: null,
    price: 199000,
    station: 'BEP_NAU',
    isAvailable: true,
    sortOrder: 2,
    imageUrl: null,
    modifierGroups: [],
    comboItems: [],
  },
  {
    id: 3,
    categoryId: 3,
    categoryName: 'Trà Sữa & Trà Trái Cây',
    name: 'Trà Đào Cam Sả',
    subtitle: 'Size L',
    price: 30000,
    station: 'PHA_CHE',
    isAvailable: true,
    sortOrder: 3,
    imageUrl: null,
    modifierGroups: [],
    comboItems: [],
  },
  {
    id: 4,
    categoryId: 4,
    categoryName: 'Đồ Chiên Ăn Vặt Giòn Rụm',
    name: 'Khoai Tây Lắc Phô Mai',
    subtitle: null,
    price: 25000,
    station: 'BEP_CHIEN',
    isAvailable: true,
    sortOrder: 4,
    imageUrl: null,
    modifierGroups: [],
    comboItems: [],
  },
];

function createOrdersFixture(): Record<number, OrderDetailResponse> {
  return {
    // 1 active unit + 1 cancelled unit -> NOT splittable (SEATED DINE_IN)
    101: {
      orderId: 101,
      orderCode: 'HD-20261209-0101',
      orderType: 'DINE_IN',
      orderSource: 'POS_COUNTER',
      tableId: 1,
      tableLabel: 'Bàn 01',
      tableSeatState: 'SEATED',
      takeawayNumber: null,
      status: 'SERVING',
      paymentMethod: null,
      cashAmount: 0,
      transferAmount: 0,
      subtotalAmount: 55000,
      discountAmount: 0,
      totalAmount: 55000,
      note: null,
      createdAt: '2026-12-09T02:00:00.000Z',
      paidAt: null,
      tableTransferLogs: [],
      items: [
        {
          id: 1001,
          productId: 1,
          categoryId: 1,
          name: 'Mì Cay Hải Sản Thập Cẩm',
          quantity: 1,
          unitPrice: 55000,
          lineTotal: 55000,
          modifiers: ['Cấp 1'],
          pricedModifiers: [],
          itemNote: null,
          batchNo: 1,
          kitchenStatus: 'PRINTED',
        },
        {
          id: 1002,
          productId: 3,
          categoryId: 3,
          name: 'Trà Đào Cam Sả',
          quantity: 2,
          unitPrice: 30000,
          lineTotal: 60000,
          modifiers: [],
          pricedModifiers: [],
          itemNote: null,
          batchNo: 1,
          kitchenStatus: 'CANCELLED',
        },
      ],
    },
    // 1 line qty = 2 -> SPLITTABLE (SEATED DINE_IN)
    102: {
      orderId: 102,
      orderCode: 'HD-20261209-0102',
      orderType: 'DINE_IN',
      orderSource: 'POS_COUNTER',
      tableId: 2,
      tableLabel: 'Bàn 02',
      tableSeatState: 'SEATED',
      takeawayNumber: null,
      status: 'SERVING',
      paymentMethod: null,
      cashAmount: 0,
      transferAmount: 0,
      subtotalAmount: 110000,
      discountAmount: 0,
      totalAmount: 110000,
      note: null,
      createdAt: '2026-12-09T02:05:00.000Z',
      paidAt: null,
      tableTransferLogs: [],
      items: [
        {
          id: 2001,
          productId: 1,
          categoryId: 1,
          name: 'Mì Cay Hải Sản Thập Cẩm',
          quantity: 2,
          unitPrice: 55000,
          lineTotal: 110000,
          modifiers: ['Cấp 2'],
          pricedModifiers: [],
          itemNote: null,
          batchNo: 1,
          kitchenStatus: 'PRINTED',
        },
      ],
    },
    // TAKEAWAY 1 active unit -> NOT splittable, no release button
    103: {
      orderId: 103,
      orderCode: 'HD-20261209-0103',
      orderType: 'TAKEAWAY',
      orderSource: 'POS_COUNTER',
      tableId: null,
      tableLabel: null,
      tableSeatState: 'NONE',
      takeawayNumber: 1,
      status: 'SERVING',
      paymentMethod: null,
      cashAmount: 0,
      transferAmount: 0,
      subtotalAmount: 30000,
      discountAmount: 0,
      totalAmount: 30000,
      note: null,
      createdAt: '2026-12-09T02:10:00.000Z',
      paidAt: null,
      tableTransferLogs: [],
      items: [
        {
          id: 3001,
          productId: 3,
          categoryId: 3,
          name: 'Trà Đào Cam Sả',
          quantity: 1,
          unitPrice: 30000,
          lineTotal: 30000,
          modifiers: [],
          pricedModifiers: [],
          itemNote: null,
          batchNo: 1,
          kitchenStatus: 'PRINTED',
        },
      ],
    },
    // DETACHED 1 active unit -> NOT splittable, no release button
    104: {
      orderId: 104,
      orderCode: 'HD-20261209-0104',
      orderType: 'DINE_IN',
      orderSource: 'POS_COUNTER',
      tableId: 4,
      tableLabel: 'Bàn 04',
      tableSeatState: 'DETACHED',
      tableReleasedAt: '2026-12-09T02:12:00.000Z',
      takeawayNumber: null,
      status: 'SERVING',
      paymentMethod: null,
      cashAmount: 0,
      transferAmount: 0,
      subtotalAmount: 55000,
      discountAmount: 0,
      totalAmount: 55000,
      note: null,
      createdAt: '2026-12-09T02:08:00.000Z',
      paidAt: null,
      tableTransferLogs: [],
      items: [
        {
          id: 4001,
          productId: 1,
          categoryId: 1,
          name: 'Mì Cay Hải Sản Thập Cẩm',
          quantity: 1,
          unitPrice: 55000,
          lineTotal: 55000,
          modifiers: [],
          pricedModifiers: [],
          itemNote: null,
          batchNo: 1,
          kitchenStatus: 'PRINTED',
        },
      ],
    },
  };
}

async function setupStatefulPosUxMock(
  page: Page,
  options: {
    userOverride?: Record<string, unknown>;
    storeSettingsOverride?: Record<string, unknown>;
    forceSplitConflictOnOrderId?: number;
  } = {},
) {
  const orders = createOrdersFixture();
  let currentSettings = {
    ...DEFAULT_STORE_SETTINGS,
    updatedAt: '2026-12-09T01:00:00.000Z',
    assets: { logo: null, favicon: null, qrLogo: null },
    qrMessages: {},
    ...(options.storeSettingsOverride ?? {}),
  };
  const savedSettingsPayloads: Array<Record<string, unknown>> = [];
  const provisionalCalls: number[] = [];
  const splitCheckoutCalls: Array<{ orderId: number; payload: Record<string, unknown> }> = [];

  await setupMockApi(page, { storeSettingsOverride: options.storeSettingsOverride });

  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const pathname = url.pathname;
    const method = route.request().method();

    const json = (data: unknown, status = 200) =>
      route.fulfill({
        status,
        contentType: 'application/json',
        headers: {
          'access-control-allow-origin': route.request().headers().origin ?? '*',
          'access-control-allow-credentials': 'true',
        },
        body: JSON.stringify(data),
      });

    if ((pathname.endsWith('/auth/refresh') || pathname.endsWith('/auth/me')) && options.userOverride) {
      return json({ accessToken: 'mock-e2e-token', user: options.userOverride });
    }

    if (
      method === 'GET' &&
      (pathname.endsWith('/settings') ||
        pathname.endsWith('/settings/public') ||
        pathname.endsWith('/public/store-settings'))
    ) {
      return json(currentSettings);
    }

    if (method === 'PUT' && pathname.endsWith('/settings')) {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      savedSettingsPayloads.push(body);
      const settingsFields = { ...body };
      delete settingsFields.expectedUpdatedAt;
      delete settingsFields.messages;
      currentSettings = {
        ...currentSettings,
        ...settingsFields,
        updatedAt: new Date().toISOString(),
      };
      return json(currentSettings);
    }

    if (pathname.endsWith('/pos/tables')) {
      const grid: PosTableGridResponse = {
        tables: Array.from({ length: 8 }, (_, idx) => {
          const id = idx + 1;
          const activeOrderId = id === 1 ? 101 : id === 2 ? 102 : null;
          const order = activeOrderId ? orders[activeOrderId] : null;
          return {
            id,
            name: `Bàn ${String(id).padStart(2, '0')}`,
            qrToken: `${String(id).padStart(2, '0')}${'a'.repeat(62)}`,
            status: order ? 'OCCUPIED' : 'AVAILABLE',
            activeOrderId,
            activeOrder: order
              ? {
                  orderId: order.orderId,
                  orderCode: order.orderCode,
                  orderType: order.orderType,
                  tableId: order.tableId,
                  tableLabel: order.tableLabel,
                  takeawayNumber: order.takeawayNumber,
                  status: order.status,
                  subtotalAmount: order.subtotalAmount,
                  discountAmount: order.discountAmount,
                  totalAmount: order.totalAmount,
                  createdAt: order.createdAt,
                }
              : null,
          };
        }),
        takeaways: [
          {
            orderId: 103,
            orderCode: 'HD-20261209-0103',
            orderType: 'TAKEAWAY',
            tableId: null,
            tableLabel: 'Mang về #01',
            tableSeatState: 'NONE',
            takeawayNumber: 1,
            status: 'SERVING',
            subtotalAmount: 30000,
            discountAmount: 0,
            totalAmount: 30000,
            createdAt: '2026-12-09T02:10:00.000Z',
          },
        ],
        counterSettlingOrders: [
          {
            orderId: 104,
            orderCode: 'HD-20261209-0104',
            orderType: 'DINE_IN',
            tableId: 4,
            tableLabel: 'Bàn 04',
            tableSeatState: 'DETACHED',
            tableReleasedAt: '2026-12-09T02:12:00.000Z',
            takeawayNumber: null,
            status: 'SERVING',
            subtotalAmount: 55000,
            discountAmount: 0,
            totalAmount: 55000,
            createdAt: '2026-12-09T02:08:00.000Z',
          },
        ],
        takeawayQrToken: 'b'.repeat(64),
      };
      return json(grid);
    }

    const orderDetailMatch = pathname.match(/\/pos\/orders\/(\d+)$/);
    if (orderDetailMatch && method === 'GET') {
      const orderId = Number(orderDetailMatch[1]);
      const found = orders[orderId];
      if (found) return json(found);
    }

    const provisionalMatch = pathname.match(/\/pos\/orders\/(\d+)\/provisional-bill$/);
    if (provisionalMatch && method === 'POST') {
      const orderId = Number(provisionalMatch[1]);
      provisionalCalls.push(orderId);
      const order = orders[orderId] ?? orders[101]!;
      return json({
        orderId: order.orderId,
        openedAt: order.createdAt,
        orderCode: order.orderCode,
        orderType: order.orderType,
        tableId: order.tableId,
        takeawayNumber: order.takeawayNumber,
        items: order.items.map((i) => ({
          name: i.name,
          quantity: i.quantity,
          unitPrice: i.unitPrice,
          lineTotal: i.lineTotal,
          modifiers: i.modifiers,
          note: i.itemNote,
        })),
        subtotalAmount: order.subtotalAmount,
        discountAmount: 0,
        discountSnapshot: null,
        discountWarning: null,
        totalAmount: order.totalAmount,
        status: 'SERVING',
        vietQrPayload: `https://img.vietqr.io/image/VCB-123-compact2.png?amount=${order.totalAmount}`,
        paymentAccount: {
          id: 1,
          label: 'TK Chính',
          bankCode: 'VCB',
          bankName: 'Vietcombank',
          accountNo: '123456',
          accountName: 'CHU QUAN',
        },
        qrRotated: false,
        qrOverLimit: false,
      });
    }

    const splitProvMatch = pathname.match(/\/pos\/orders\/(\d+)\/split-provisional-bill$/);
    if (splitProvMatch && method === 'POST') {
      const orderId = Number(splitProvMatch[1]);
      const order = orders[orderId];
      const activeUnits = (order?.items ?? [])
        .filter((i) => i.kitchenStatus !== 'CANCELLED')
        .reduce((s, i) => s + i.quantity, 0);
      if (options.forceSplitConflictOnOrderId === orderId || activeUnits <= 1) {
        return json(
          {
            statusCode: 409,
            error: 'Conflict',
            code: ErrorCodes.POS_SPLIT_REQUIRES_MULTIPLE_ITEMS,
            message: 'Đơn hàng cần có từ 2 phần món trở lên mới có thể tách đơn',
          },
          409,
        );
      }
      return json({
        orderId,
        openedAt: order!.createdAt,
        orderCode: order!.orderCode,
        orderType: order!.orderType,
        tableId: order!.tableId,
        takeawayNumber: order!.takeawayNumber,
        items: [],
        subtotalAmount: 55000,
        discountAmount: 0,
        discountSnapshot: null,
        discountWarning: null,
        totalAmount: 55000,
        status: 'SERVING',
        vietQrPayload: 'https://img.vietqr.io/image/VCB-123-compact2.png?amount=55000',
        paymentAccount: {
          id: 1,
          label: 'TK Chính',
          bankCode: 'VCB',
          bankName: 'Vietcombank',
          accountNo: '123456',
          accountName: 'CHU QUAN',
        },
        qrRotated: false,
        qrOverLimit: false,
      });
    }

    const splitCheckoutMatch = pathname.match(/\/pos\/orders\/(\d+)\/split-checkout$/);
    if (splitCheckoutMatch && method === 'POST') {
      const orderId = Number(splitCheckoutMatch[1]);
      const body = (route.request().postDataJSON() ?? {}) as Record<string, unknown>;
      const order = orders[orderId];
      const activeUnits = (order?.items ?? [])
        .filter((i) => i.kitchenStatus !== 'CANCELLED')
        .reduce((s, i) => s + i.quantity, 0);
      if (options.forceSplitConflictOnOrderId === orderId || activeUnits <= 1) {
        return json(
          {
            statusCode: 409,
            error: 'Conflict',
            code: ErrorCodes.POS_SPLIT_REQUIRES_MULTIPLE_ITEMS,
            message: 'Đơn hàng cần có từ 2 phần món trở lên mới có thể tách đơn',
          },
          409,
        );
      }
      splitCheckoutCalls.push({ orderId, payload: body });
      return json(
        {
          paidOrderId: 901,
          paidOrderCode: 'HD-20261209-0901',
          remainingOrderId: orderId,
          remainingTotalAmount: 55000,
          paidTotalAmount: 55000,
          isFullCheckout: false,
          paidAt: '2026-12-09T02:20:00.000Z',
          cashDrawerGranted: false,
        },
        201,
      );
    }

    if (pathname.includes('/menu/products') || pathname.includes('/pos/menu')) {
      return json(MULTI_CATEGORY_PRODUCTS);
    }

    if (pathname.includes('/menu/categories') || pathname.includes('/mdm/lookup')) {
      return json([
        { id: 1, name: 'Mì Cay 7 Cấp Độ Đặc Biệt', displayOrder: 1, isActive: true },
        { id: 2, name: 'Lẩu Kim Chi Hàn Quốc', displayOrder: 2, isActive: true },
        { id: 3, name: 'Trà Sữa & Trà Trái Cây', displayOrder: 3, isActive: true },
        { id: 4, name: 'Đồ Chiên Ăn Vặt Giòn Rụm', displayOrder: 4, isActive: true },
      ]);
    }

    return route.fallback();
  });

  return {
    savedSettingsPayloads,
    provisionalCalls,
    splitCheckoutCalls,
  };
}

test.describe('POS UX Enhancements — Feature E2E (/pos, /pos/touch, /settings)', () => {
  test('1. Chặn tách đơn khi <= 1 phần active trên /pos & /pos/touch (1 dòng SL=2 vẫn tách được, xử lý 409)', async ({
    page,
  }) => {
    const mocks = await setupStatefulPosUxMock(page);
    await page.setViewportSize({ width: 1366, height: 800 });

    await page.goto('/pos', { waitUntil: 'domcontentloaded' });

    // A. Bàn 01 (1 active + 1 CANCELLED, SEATED): In tạm tính mở Popover chỉ 2 nút (ẩn Tách đơn); Thanh toán bấm thẳng
    await page.getByTestId('table-card-1').click();
    await expect(page.getByTestId('invoice-header-label')).toContainText('Bàn 01');

    await page.getByTestId('btn-provisional-bill').click();
    await expect(page.getByTestId('provisional-option-all')).toBeVisible();
    await expect(page.getByTestId('provisional-option-release')).toBeVisible();
    await expect(page.getByTestId('provisional-option-split')).toHaveCount(0);
    await page.keyboard.press('Escape');

    await page.getByTestId('btn-checkout').click();
    await expect(page.getByTestId('checkout-option-split')).toHaveCount(0);
    await expect(page.getByTestId('checkout-confirm-dialog')).toBeVisible();
    await page.keyboard.press('Escape');

    // B. Mang về #01 (1 active): cả In tạm tính và Thanh toán đều chạy thẳng 1 chạm không mở Popover
    await page.getByTestId('takeaway-card-103').click();
    await expect(page.getByTestId('invoice-header-label')).toContainText('Mang về #01');
    await page.getByTestId('btn-provisional-bill').click();
    await expect(page.getByTestId('provisional-option-all')).toHaveCount(0);
    await expect.poll(() => mocks.provisionalCalls.includes(103)).toBe(true);

    // C. Đơn Chờ thanh toán tại quầy (DETACHED, 1 active): In tạm tính chạy thẳng 1 chạm
    await page.getByTestId('counter-settling-card-104').click();
    await page.getByTestId('btn-provisional-bill').click();
    await expect(page.getByTestId('provisional-option-all')).toHaveCount(0);
    await expect.poll(() => mocks.provisionalCalls.includes(104)).toBe(true);

    // D. Bàn 02 (1 dòng SL=2): vẫn mở Popover Tách đơn bình thường và tách được 1/2
    await page.getByTestId('table-card-2').click();
    await page.getByTestId('btn-checkout').click();
    await expect(page.getByTestId('checkout-option-split')).toBeEnabled();
    await page.getByTestId('checkout-option-split').click();
    await expect(page.getByTestId('split-order-items-dialog')).toBeVisible();
    await page.getByTestId('split-item-toggle-2001').click();
    // Giảm xuống 1/2
    await page.getByRole('button', { name: /Giảm số lượng tách/i }).click();
    await expect(page.getByTestId('split-item-qty-2001')).toHaveText('1/2');
    await page.getByTestId('confirm-split-checkout-noprint-btn').click();
    await expect.poll(() => mocks.splitCheckoutCalls.length).toBe(1);
    expect(mocks.splitCheckoutCalls[0]).toMatchObject({
      orderId: 102,
      payload: {
        items: [{ orderItemId: 2001, quantity: 1 }],
        paymentMethod: 'CASH',
      },
    });

    // E. POS Cảm ứng (/pos/touch): Thao tác khác khoá 2 mục tách món khi đơn chỉ còn 1 phần active
    await page.goto('/pos/touch', { waitUntil: 'domcontentloaded' });
    await page.getByTestId('touch-table-card-1').click();
    await page.getByTestId('touch-more-actions').click();
    await expect(page.getByTestId('touch-sheet-action-split-provisional')).toBeDisabled();
    await expect(page.getByTestId('touch-sheet-action-split-checkout')).toBeDisabled();
    await expect(page.getByTestId('touch-sheet-action-split-provisional')).toContainText(
      'Đơn cần từ 2 phần món trở lên để tách',
    );
    await page.keyboard.press('Escape');

    // Quay về bàn 02 (SL=2) -> bật lại bình thường
    await page.getByTestId('touch-back-to-tables').click();
    await page.getByTestId('touch-table-card-2').click();
    await page.getByTestId('touch-more-actions').click();
    await expect(page.getByTestId('touch-sheet-action-split-provisional')).toBeEnabled();
    await expect(page.getByTestId('touch-sheet-action-split-checkout')).toBeEnabled();
  });

  test('1b. Hiển thị toast lỗi 409 POS_SPLIT_REQUIRES_MULTIPLE_ITEMS nếu dữ liệu phía server bị thay đổi đồng thời', async ({
    page,
  }) => {
    await setupStatefulPosUxMock(page, { forceSplitConflictOnOrderId: 102 });
    await page.setViewportSize({ width: 1366, height: 800 });
    await page.goto('/pos', { waitUntil: 'domcontentloaded' });

    await page.getByTestId('table-card-2').click();
    await page.getByTestId('btn-checkout').click();
    await page.getByTestId('checkout-option-split').click();
    await page.getByTestId('split-item-toggle-2001').click();
    await page.getByTestId('confirm-split-checkout-noprint-btn').click();

    await expect(page.locator('[data-testid="toast"]').first()).toContainText(
      'Đơn hàng cần có từ 2 phần món trở lên',
    );
  });

  test('2. Tuỳ chỉnh linh động Touch Bottom Nav tại /settings, lối tắt Hub, nhãn tuỳ chỉnh, 0 tab phụ và RBAC', async ({
    page,
  }) => {
    const mocks = await setupStatefulPosUxMock(page);
    await page.setViewportSize({ width: 1280, height: 800 });

    // A. Mở từ Touch Hub bằng nút "Tuỳ chỉnh thanh đáy" -> nhảy thẳng vào tab Menu & Giao diện
    await page.goto('/pos/touch/hub', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('touch-hub-bottom-nav-btn')).toBeVisible();
    await page.getByTestId('touch-hub-bottom-nav-btn').click();
    await expect(page).toHaveURL(/\/pos\/touch\/settings\?tab=nav&section=touch-bottom-nav/);

    const panel = page.getByTestId('touch-bottom-nav-customization-panel');
    await expect(panel).toBeVisible();
    await expect(page.getByTestId('touch-nav-fixed-pos-row')).toContainText('Cố định (#1)');

    // Thêm Báo hết món & Máy in (đạt 5/5 tab phụ -> nút thêm còn lại bị disabled)
    await page.getByTestId('touch-nav-add-stock-status').click();
    await page.getByTestId('touch-nav-add-printer').click();
    await expect(page.getByTestId('touch-nav-add-menu')).toBeDisabled();

    // Đổi tên ngắn & đẩy lên trên, rồi lưu cài đặt
    await page.getByTestId('touch-nav-label-stock-status').fill('Hết món');
    await page.getByTestId('touch-nav-move-up-stock-status').click();
    await expect(page.getByTestId('touch-nav-live-preview')).toContainText('Hết món');

    await page.getByTestId('store-settings-save-btn').click();
    await expect.poll(() => mocks.savedSettingsPayloads.length).toBe(1);
    const savedTouchNav = mocks.savedSettingsPayloads[0]!.touchBottomNav as {
      extraPaths: string[];
      labels: Record<string, string>;
    };
    expect(savedTouchNav.extraPaths).toEqual([
      '/pos/touch/invoices',
      '/pos/touch/cashflow',
      '/pos/touch/stock-status',
      '/pos/touch/hub',
      '/pos/touch/printer',
    ]);
    expect(savedTouchNav.labels['/pos/touch/stock-status']).toBe('Hết món');

    // B. Kiểm tra TouchBottomNav thực tế sau khi cấu hình 6 tab
    await page.goto('/pos/touch/stock-status', { waitUntil: 'domcontentloaded' });
    const navButtons = page.locator('[data-testid="touch-bottom-nav"] button');
    await expect(navButtons).toHaveCount(6);
    await expect(page.getByTestId('touch-bottom-nav-pos')).toContainText('Bán hàng');
    await expect(page.getByTestId('touch-bottom-nav-stock-status')).toContainText('Hết món');
    await expect(page.getByTestId('touch-bottom-nav-stock-status')).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(page.getByTestId('touch-bottom-nav-hub')).not.toHaveAttribute(
      'aria-current',
      'page',
    );
    // Mở trực tiếp từ tab đã ghim -> nút quay lại trỏ về Bán hàng
    await expect(page.getByTestId('touch-subpage-back')).toContainText('Bán hàng');

    // C. Cấu hình chỉ còn duy nhất Bán hàng (extraPaths: []) -> kiosk menu ⋮ vẫn mở được Hub
    await setupStatefulPosUxMock(page, {
      storeSettingsOverride: {
        touchBottomNav: { extraPaths: [], labels: {} },
      },
    });
    await page.goto('/pos/touch', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('[data-testid="touch-bottom-nav"] button')).toHaveCount(1);
    await expect(page.getByTestId('touch-bottom-nav-pos')).toBeVisible();
    await page.getByTestId('touch-kiosk-menu-btn').click();
    await expect(page.getByTestId('touch-sheet-action-hub')).toBeVisible();

    // D. RBAC: tài khoản thiếu cashflow.view & settings.view -> ẩn tab Kết ca và ẩn nút Tuỳ chỉnh trên Hub
    await setupStatefulPosUxMock(page, {
      userOverride: {
        ...MOCK_SUPER_ADMIN,
        isSuperAdmin: false,
        permissions: {
          pos: { view: true, create: true, update: true },
          invoices: { view: true },
          cashflow: { view: false },
          settings: { view: false, update: false },
        },
      },
    });
    await page.goto('/pos/touch/hub', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('touch-hub-bottom-nav-btn')).toHaveCount(0);
    await expect(page.getByTestId('touch-bottom-nav-pos')).toBeVisible();
    await expect(page.getByTestId('touch-bottom-nav-invoices')).toBeVisible();
    await expect(page.getByTestId('touch-bottom-nav-cashflow')).toHaveCount(0);
  });

  test('3. Kích thước & kiểu nút Danh mục Tầng 2 ở Thực đơn Gọi món nhanh đồng bộ với Quản trị thực đơn', async ({
    page,
  }) => {
    await setupStatefulPosUxMock(page);
    await page.setViewportSize({ width: 1366, height: 800 });

    await page.goto('/pos', { waitUntil: 'domcontentloaded' });
    await page.getByTestId('pos-tab-menu').click();

    const allPill = page.getByTestId('pos-subcategory-pill-ALL');
    const catPill = page.getByTestId('pos-subcategory-pill-1');
    await expect(allPill).toBeVisible();
    await expect(catPill).toBeVisible();

    const desktopBox = await catPill.boundingBox();
    expect(desktopBox?.height ?? 0).toBeGreaterThanOrEqual(31);
    const fontSize = await catPill.evaluate((el) => Number.parseFloat(getComputedStyle(el).fontSize));
    expect(fontSize).toBeGreaterThanOrEqual(12);

    // Click chọn danh mục -> lọc đúng món; bấm lại lần nữa -> quay về tất cả
    await catPill.click();
    await expect(page.getByTestId('pos-menu-product-1')).toBeVisible();
    await expect(page.getByTestId('pos-menu-product-2')).toHaveCount(0);
    await catPill.click();
    await expect(page.getByTestId('pos-menu-product-2')).toBeVisible();

    // Ở viewport hẹp (< 1024px), min-h-9 -> chiều cao >= 35px (chờ reflow media query ổn định)
    await page.setViewportSize({ width: 768, height: 900 });
    await expect(page.getByTestId('pos-tab-menu')).toBeVisible();
    await page.getByTestId('pos-tab-menu').click();
    await expect
      .poll(async () => (await catPill.boundingBox())?.height ?? 0, { timeout: 5000 })
      .toBeGreaterThanOrEqual(35);
  });

  test('4. Chuyển cảnh vào/thoát POS Cảm ứng mượt mà, không kẹt overlay, không tự ép lại Fullscreen, không chồng lớp wallpaper', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      let fsCalls = 0;
      let fsActive = false;
      (window as unknown as { __fsCalls: () => number }).__fsCalls = () => fsCalls;
      Object.defineProperty(Document.prototype, 'fullscreenElement', {
        configurable: true,
        get: () => (fsActive ? document.documentElement : null),
      });
      Element.prototype.requestFullscreen = async function () {
        fsCalls += 1;
        fsActive = true;
      };
      Document.prototype.exitFullscreen = async function () {
        fsActive = false;
      };
    });

    await setupStatefulPosUxMock(page);
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.setViewportSize({ width: 1366, height: 800 });
    await page.goto('/pos', { waitUntil: 'domcontentloaded' });

    // Enter Touch mode from Desktop
    await page.getByTestId('pos-enter-touch-mode-btn').hover();
    await page.getByTestId('pos-enter-touch-mode-btn').click();
    await expect(page).toHaveURL(/\/pos\/touch$/);
    await expect(page.getByTestId('pos-touch-screen')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-pos-touch', 'true');
    await expect(page.getByTestId('pos-mode-transition-overlay')).toHaveAttribute(
      'data-phase',
      'idle',
    );

    const callsAfterEnter = await page.evaluate(
      () => (window as unknown as { __fsCalls: () => number }).__fsCalls(),
    );
    expect(callsAfterEnter).toBe(1);

    // Chạm/click ngẫu nhiên trên Touch POS sau khi nhấn Esc thoát fullscreen giả lập -> KHÔNG tự ép bật lại
    await page.evaluate(async () => {
      await document.exitFullscreen();
    });
    await page.getByTestId('touch-tab-tables').click();
    const callsAfterTap = await page.evaluate(
      () => (window as unknown as { __fsCalls: () => number }).__fsCalls(),
    );
    expect(callsAfterTap).toBe(1);

    // Không chồng lớp .qr-food-wallpaper ở touch shell & touch hub
    const touchShellHasWallpaper = await page
      .getByTestId('pos-touch-shell')
      .evaluate((el) => el.classList.contains('qr-food-wallpaper'));
    expect(touchShellHasWallpaper).toBe(false);

    // Thoát về Desktop từ Hub -> mượt, overlay về idle, gỡ data-pos-touch
    await page.getByTestId('touch-bottom-nav-hub').click();
    await expect(page.getByTestId('touch-hub-page')).toBeVisible();
    const hubHasWallpaper = await page
      .getByTestId('touch-hub-page')
      .evaluate((el) => el.classList.contains('qr-food-wallpaper'));
    expect(hubHasWallpaper).toBe(false);

    await page.getByTestId('touch-hub-exit-desktop').click();
    await expect(page).toHaveURL(/\/pos$/);
    await expect(page.getByTestId('pos-unified-screen')).toBeVisible();
    await expect(page.locator('html')).not.toHaveAttribute('data-pos-touch');
    await expect(page.getByTestId('pos-mode-transition-overlay')).toHaveAttribute(
      'data-phase',
      'idle',
    );

    // Kiểm tra chế độ reduced-motion
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.getByTestId('pos-enter-touch-mode-btn').click();
    await expect(page).toHaveURL(/\/pos\/touch$/);
    await expect(page.getByTestId('pos-mode-transition-overlay')).toHaveAttribute(
      'data-phase',
      'idle',
    );

    expect(pageErrors).toEqual([]);
  });
});
