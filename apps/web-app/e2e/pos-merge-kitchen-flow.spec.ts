import { expect, test } from '@playwright/test';

import { createStory24And25MockController } from './fixtures/qr-group-join-and-table-hold-mock';

test.describe('POS MERGE, Kitchen Status Visibility & Multi-Device Sync (Mock E2E)', () => {
  test('Desktop /pos: warm cache on Table A, MERGE unprinted Table B into A, split-kitchen shows all items printed and clears Chưa tách bếp badge', async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, 'Desktop POS MERGE + stale-cache flow');
    const controller = createStory24And25MockController({
      initialNowMs: Date.UTC(2026, 11, 30, 8, 0, 0),
    });
    const orderA = controller.seedTableOrder({
      tableId: 10,
      status: 'SERVING',
      kitchenStatus: 'NEW',
      productId: 1,
      quantity: 1,
    });
    const orderB = controller.seedTableOrder({
      tableId: 11,
      status: 'SERVING',
      kitchenStatus: 'NEW',
      productId: 2,
      quantity: 1,
    });
    const orderCPending = controller.seedTableOrder({
      tableId: 12,
      status: 'PENDING',
      kitchenStatus: 'NEW',
      productId: 3,
      quantity: 1,
    });
    const orderHeld = controller.seedHeldTableOrder({
      tableId: 13,
      paidAtIso: new Date(controller.getNowMs() - 5 * 60_000).toISOString(),
      productId: 1,
      quantity: 1,
    });
    const orderDiscountedSplit = controller.seedTableOrder({
      tableId: 14,
      status: 'SERVING',
      kitchenStatus: 'PRINTED',
      productId: 1,
      quantity: 1,
    });

    await controller.attachToPage(page);

    const buildGridJson = () => {
      const tableMeta: Array<{ id: number; name: string }> = [
        { id: 10, name: 'Bàn 10' },
        { id: 11, name: 'Bàn 11' },
        { id: 12, name: 'Bàn 12' },
        { id: 13, name: 'Bàn 13' },
        { id: 14, name: 'Bàn 14' },
      ];
      return {
        tables: tableMeta.map(({ id, name }) => {
          if (id === 13) {
            return {
              id,
              name,
              status: 'OCCUPIED',
              activeOrderId: null,
              activeOrder: null,
              heldPaidOrder: {
                orderId: orderHeld.orderId,
                orderCode: orderHeld.orderCode,
                totalAmount: orderHeld.totalAmount,
                paidAt: orderHeld.paidAt ?? orderHeld.createdAt,
              },
            };
          }
          const active = [...controller.orders.values()].find(
            (o) => o.tableId === id && (o.status === 'PENDING' || o.status === 'SERVING'),
          );
          return {
            id,
            name,
            status: active ? (active.status === 'PENDING' ? 'PENDING' : 'OCCUPIED') : 'AVAILABLE',
            activeOrderId: active?.orderId ?? null,
            activeOrder: active
              ? {
                  orderId: active.orderId,
                  orderCode: active.orderCode,
                  orderType: 'DINE_IN',
                  tableId: id,
                  tableLabel: name,
                  takeawayNumber: null,
                  status: active.status,
                  totalAmount: active.totalAmount,
                  createdAt: active.createdAt,
                  hasUnprintedItems: active.items.some((i) => i.kitchenStatus === 'NEW'),
                  ...(active.orderId === orderDiscountedSplit.orderId
                    ? { hasDiscountedSplit: true }
                    : {}),
                }
              : null,
          };
        }),
        takeaways: [],
      };
    };

    const buildDetailJson = (orderId: number) => {
      const order = controller.orders.get(orderId)!;
      return {
        orderId: order.orderId,
        orderCode: order.orderCode,
        orderType: order.orderType,
        orderSource: order.orderSource,
        tableId: order.tableId,
        tableLabel: order.tableLabel,
        takeawayNumber: null,
        status: order.status,
        paymentMethod: null,
        cashAmount: 0,
        transferAmount: 0,
        subtotalAmount: order.totalAmount,
        discountAmount: 0,
        discountId: null,
        discountSnapshot: null,
        discountWarning: null,
        totalAmount: order.totalAmount,
        note: order.note,
        createdAt: order.createdAt,
        paidAt: order.paidAt,
        tableTransferLogs: [],
        items: order.items.map((item) => ({
          id: item.id,
          productId: item.productId,
          name: item.name,
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          lineTotal: item.lineTotal,
          modifiers: [],
          itemNote: item.itemNote ?? null,
          batchNo: item.batchNo,
          kitchenStatus: item.kitchenStatus,
        })),
      };
    };

    await page.route('**/api/v1/pos/tables', async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(buildGridJson()) });
    });
    await page.route('**/api/v1/pos/orders/**', async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const match = url.pathname.match(/\/api\/v1\/pos\/orders\/(\d+)(?:\/(.+))?$/);
      if (!match) {
        await route.fallback();
        return;
      }
      const orderId = Number(match[1]);
      const action = match[2];
      if (!action && req.method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(buildDetailJson(orderId)),
        });
        return;
      }
      if (action === 'table-action' && req.method() === 'POST') {
        const body = req.postDataJSON() as { action: string; targetTableId: number };
        if (body.action === 'MERGE' && body.targetTableId === 10 && orderId === orderB.orderId) {
          const src = controller.orders.get(orderB.orderId)!;
          const dst = controller.orders.get(orderA.orderId)!;
          dst.items = [...dst.items, ...src.items];
          dst.totalAmount += src.totalAmount;
          src.status = 'MERGED';
          src.items = [];
          src.totalAmount = 0;
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              action: 'MERGE',
              sourceTableId: 11,
              targetTableId: 10,
              targetOrderId: orderA.orderId,
              provisionalInvalidated: true,
              requireKitchenNoticePrint: false,
            }),
          });
          return;
        }
      }
      if (action === 'split-kitchen' && req.method() === 'POST') {
        const dst = controller.orders.get(orderId)!;
        const newItems = dst.items.filter((i) => i.kitchenStatus === 'NEW');
        for (const item of newItems) item.kitchenStatus = 'PRINTED';
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            batchNo: 1,
            tickets: newItems.length > 0
              ? [
                  {
                    station: 'BEP_NAU',
                    stationTitle: 'BẾP NẤU (MÌ CAY)',
                    logoType: 'CHEF_HAT_NOODLE',
                    batchNo: 1,
                    transferNotice: '[GHI CHÚ GỘP BÀN: Gộp từ Bàn 11 vào Bàn 10]',
                    items: newItems.map((i) => ({ name: i.name, qty: i.quantity, modifiers: [], note: '' })),
                  },
                ]
              : [],
          }),
        });
        return;
      }
      await route.fallback();
    });

    await page.goto('/pos', { waitUntil: 'domcontentloaded' });

    // Both unprinted OCCUPIED tables display static "Chưa tách bếp"
    await expect(page.getByTestId('table-unprinted-badge-10')).toHaveText('Chưa tách bếp');
    await expect(page.getByTestId('table-unprinted-badge-11')).toHaveText('Chưa tách bếp');
    // Printed-only table 14 does NOT show Chưa tách bếp
    await expect(page.getByTestId('table-unprinted-badge-14')).toHaveCount(0);

    // Step 1: Pre-view Table A to warm inactive React Query cache
    await page.getByTestId('table-card-10').click();
    await expect(page.getByTestId('invoice-header-label')).toContainText('Bàn 10');

    // Step 2: Open Table B -> MERGE into Table A
    await page.getByTestId('table-card-11').click();
    await expect(page.getByTestId('invoice-header-label')).toContainText('Bàn 11');
    await page.getByTestId('btn-table-action').click();
    await page.getByTestId('table-action-type-MERGE').click();

    await expect(page.getByTestId('target-table-10')).toBeVisible();
    await expect(page.getByTestId('target-table-12')).toContainText('QR chờ duyệt · tự xác nhận khi gộp');
    await expect(page.getByTestId('target-table-11')).toHaveCount(0);
    await expect(page.getByTestId('target-table-13')).toHaveCount(0);
    await expect(page.getByTestId('target-table-14')).toHaveCount(0);
    expect(orderCPending.status).toBe('PENDING');

    await page.getByTestId('target-table-10').click();
    await page.getByTestId('confirm-table-action-btn').click();

    // Auto-switch to Table A shows warning toast for provisionalInvalidated + ALL items from A & B
    await expect(page.getByText(/Phiếu tạm tính bàn đích đã huỷ hiệu lực/)).toBeVisible();
    await expect(page.getByTestId('invoice-header-label')).toContainText('Bàn 10');
    const mergedOrderA = controller.orders.get(orderA.orderId)!;
    for (const item of mergedOrderA.items) {
      await expect(page.getByTestId(`invoice-item-${item.id}`)).toBeVisible();
    }

    // Step 3: Split kitchen -> all items become "Đã in bếp" & badge disappears
    await page.getByTestId('btn-split-kitchen').click();
    await expect(page.getByTestId('table-unprinted-badge-10')).toHaveCount(0);
    for (const item of mergedOrderA.items) {
      await expect(page.getByTestId(`invoice-item-${item.id}`)).toContainText('Đã in bếp');
    }
  });

  test('Desktop /pos: negative 409 preserves source selection; remote MERGED triggers closedElsewhere toast and clears panel', async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, 'Desktop negative & closedElsewhere flow');
    const controller = createStory24And25MockController({
      initialNowMs: Date.UTC(2026, 11, 30, 8, 0, 0),
    });
    const orderA = controller.seedTableOrder({
      tableId: 10,
      status: 'SERVING',
      kitchenStatus: 'NEW',
      productId: 1,
      quantity: 1,
    });
    const orderB = controller.seedTableOrder({
      tableId: 11,
      status: 'SERVING',
      kitchenStatus: 'NEW',
      productId: 2,
      quantity: 1,
    });
    let isRemoteMerged = false;

    await controller.attachToPage(page);

    await page.route(`**/api/v1/pos/orders/${orderB.orderId}/table-action`, async (route) => {
      await route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({
          code: 'POS_DISCOUNT_LOCKED_AFTER_SPLIT',
          message: 'Không thể gộp vào đơn đã tách thanh toán kèm giảm giá',
        }),
      });
    });

    await page.route(`**/api/v1/pos/orders/${orderB.orderId}`, async (route) => {
      if (route.request().method() !== 'GET') {
        await route.fallback();
        return;
      }
      const order = controller.orders.get(orderB.orderId)!;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          orderId: order.orderId,
          orderCode: order.orderCode,
          orderType: order.orderType,
          orderSource: order.orderSource,
          tableId: order.tableId,
          tableLabel: order.tableLabel,
          takeawayNumber: null,
          status: isRemoteMerged ? 'MERGED' : order.status,
          paymentMethod: null,
          cashAmount: 0,
          transferAmount: 0,
          subtotalAmount: order.totalAmount,
          discountAmount: 0,
          discountId: null,
          discountSnapshot: null,
          discountWarning: null,
          totalAmount: order.totalAmount,
          note: null,
          createdAt: order.createdAt,
          paidAt: null,
          tableTransferLogs: [],
          items: order.items.map((item) => ({
            id: item.id,
            productId: item.productId,
            name: item.name,
            quantity: item.quantity,
            unitPrice: item.unitPrice,
            lineTotal: item.lineTotal,
            modifiers: [],
            itemNote: null,
            batchNo: item.batchNo,
            kitchenStatus: item.kitchenStatus,
          })),
        }),
      });
    });

    await page.goto('/pos', { waitUntil: 'domcontentloaded' });
    await page.getByTestId('table-card-11').click();
    await page.getByTestId('btn-table-action').click();
    await page.getByTestId('table-action-type-MERGE').click();
    await page.getByTestId('target-table-10').click();
    await page.getByTestId('confirm-table-action-btn').click();

    await expect(page.getByText(/đã tách thanh toán kèm giảm giá/i)).toBeVisible();
    await expect(page.getByTestId('invoice-header-label')).toContainText('Bàn 11');

    // Simulate remote MERGE on another device + refocus/visibilitychange refetch
    isRemoteMerged = true;
    await page.evaluate(() => {
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('focus'));
    });
    await expect(page.getByText(/được gộp sang bàn khác/i)).toBeVisible();
    await expect(page.getByTestId('invoice-header-label')).toHaveCount(0);
    expect(orderA.orderId).toBeGreaterThan(0);
  });

  test('Touch /pos/touch: occupied unprinted table shows static Chưa tách bếp badge', async ({
    page,
  }) => {
    const controller = createStory24And25MockController({
      initialNowMs: Date.UTC(2026, 11, 30, 8, 0, 0),
    });
    const order = controller.seedTableOrder({
      tableId: 10,
      status: 'SERVING',
      kitchenStatus: 'NEW',
      productId: 1,
      quantity: 1,
    });
    await controller.attachToPage(page);
    await page.route('**/api/v1/pos/tables', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          tables: [
            {
              id: 10,
              name: 'Bàn 10',
              status: 'OCCUPIED',
              activeOrderId: order.orderId,
              activeOrder: {
                orderId: order.orderId,
                orderCode: order.orderCode,
                orderType: 'DINE_IN',
                tableId: 10,
                tableLabel: 'Bàn 10',
                takeawayNumber: null,
                status: 'SERVING',
                totalAmount: order.totalAmount,
                createdAt: order.createdAt,
                hasUnprintedItems: true,
              },
            },
          ],
          takeaways: [],
        }),
      });
    });

    await page.goto('/pos/touch', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('touch-table-card-10')).toContainText('Chưa tách bếp');
  });
});
