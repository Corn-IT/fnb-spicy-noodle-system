import {
  DEFAULT_STORE_SETTINGS,
  type OrderDetailResponse,
  type PosOrderSummary,
  type PosTableGridResponse,
  type PublicMenuActiveOrder,
} from '@fnb/shared';
import type { Page } from '@playwright/test';

import {
  MOCK_TAKEAWAY_QR_TOKEN,
  setupMockApi,
  type MockApiOptions,
} from './api-mock';

export const STORY23_TABLE_7_ID = 7;
export const STORY23_TAKEAWAY_QR_TOKEN = MOCK_TAKEAWAY_QR_TOKEN;

export interface Story23MockInvoiceRow {
  orderId: number;
  orderCode: string;
  orderType: 'DINE_IN' | 'TAKEAWAY';
  tableId: number | null;
  tableLabel: string | null;
  takeawayNumber: number | null;
  status: 'PAID';
  paymentMethod: 'CASH' | 'TRANSFER' | 'SPLIT';
  cashAmount: number;
  transferAmount: number;
  subtotalAmount: number;
  discountAmount: number;
  totalAmount: number;
  createdAt: string;
  paidAt: string;
  note: string | null;
  pendingPaymentEdit: null;
}

export function createStory23MockController() {
  const now = Date.now();
  const minAgo = (m: number) => new Date(now - m * 60_000).toISOString();

  const orders = new Map<number, OrderDetailResponse>([
    // Order 501: Mixed QR (Batch 1 NEW) + POS (Batch 2 NEW) on Table 07
    [
      501,
      {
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
        createdAt: minAgo(18),
        openedAt: minAgo(18),
        paidAt: null,
        handedOverAt: null,
        tableTransferLogs: [],
        items: [
          {
            id: 9001,
            productId: 1,
            name: 'Mì Cay Hải Sản Thập Cẩm',
            quantity: 1,
            unitPrice: 59000,
            lineTotal: 59000,
            modifiers: ['Cấp độ 1'],
            pricedModifiers: [],
            modifierSelections: [],
            itemNote: null,
            batchNo: 1,
            itemSource: 'QR_CODE',
            kitchenStatus: 'NEW',
            isTakeaway: false,
          },
          {
            id: 9002,
            productId: 3,
            name: 'Trà Đào Cam Sả',
            quantity: 1,
            unitPrice: 30000,
            lineTotal: 30000,
            modifiers: ['Ít đá'],
            pricedModifiers: [],
            modifierSelections: [],
            itemNote: null,
            batchNo: 2,
            itemSource: 'POS_COUNTER',
            kitchenStatus: 'NEW',
            isTakeaway: false,
          },
        ],
      },
    ],
    // Order 601: SERVING Takeaway with 1 NEW item (tests checkout default WAITING_PICKUP + auto split)
    [
      601,
      {
        orderId: 601,
        orderCode: 'HD-20261217-0601',
        orderType: 'TAKEAWAY',
        orderSource: 'POS_COUNTER',
        tableId: null,
        tableLabel: null,
        takeawayNumber: 3,
        takeawayLabelFormat: 'NUMBER',
        status: 'SERVING',
        takeawayPickupStatus: 'NONE',
        paymentMethod: null,
        cashAmount: 0,
        transferAmount: 0,
        subtotalAmount: 59000,
        discountAmount: 0,
        totalAmount: 59000,
        note: null,
        createdAt: minAgo(8),
        openedAt: minAgo(8),
        paidAt: null,
        handedOverAt: null,
        tableTransferLogs: [],
        items: [
          {
            id: 9101,
            productId: 1,
            name: 'Mì Cay Bò Mỹ',
            quantity: 1,
            unitPrice: 59000,
            lineTotal: 59000,
            modifiers: ['Cấp độ 2'],
            pricedModifiers: [],
            modifierSelections: [],
            itemNote: null,
            batchNo: 1,
            itemSource: 'POS_COUNTER',
            kitchenStatus: 'NEW',
            isTakeaway: true,
          },
        ],
      },
    ],
    // Order 701: PAID + WAITING_PICKUP (>= 25p overdue + hasUnprintedItems)
    [
      701,
      {
        orderId: 701,
        orderCode: 'HD-20261217-0701',
        orderType: 'TAKEAWAY',
        orderSource: 'POS_COUNTER',
        tableId: null,
        tableLabel: null,
        takeawayNumber: 1,
        takeawayLabelFormat: 'NUMBER',
        status: 'PAID',
        takeawayPickupStatus: 'WAITING_PICKUP',
        paymentMethod: 'CASH',
        cashAmount: 89000,
        transferAmount: 0,
        subtotalAmount: 89000,
        discountAmount: 0,
        totalAmount: 89000,
        note: null,
        createdAt: minAgo(28),
        openedAt: minAgo(28),
        paidAt: minAgo(26),
        handedOverAt: null,
        tableTransferLogs: [],
        items: [
          {
            id: 9201,
            productId: 1,
            name: 'Mì Cay Hải Sản Thập Cẩm',
            quantity: 1,
            unitPrice: 59000,
            lineTotal: 59000,
            modifiers: ['Cấp độ 1'],
            pricedModifiers: [],
            modifierSelections: [],
            itemNote: null,
            batchNo: 1,
            itemSource: 'POS_COUNTER',
            kitchenStatus: 'PRINTED',
            isTakeaway: true,
          },
          {
            id: 9202,
            productId: 3,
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
            isTakeaway: true,
          },
        ],
      },
    ],
    // Order 702: PAID + WAITING_PICKUP (fresh 3m ago, QR takeaway)
    [
      702,
      {
        orderId: 702,
        orderCode: 'HD-20261217-0702',
        orderType: 'TAKEAWAY',
        orderSource: 'QR_CODE',
        tableId: null,
        tableLabel: null,
        takeawayNumber: 2,
        takeawayLabelFormat: 'NUMBER',
        status: 'PAID',
        takeawayPickupStatus: 'WAITING_PICKUP',
        paymentMethod: 'TRANSFER',
        cashAmount: 0,
        transferAmount: 45000,
        subtotalAmount: 45000,
        discountAmount: 0,
        totalAmount: 45000,
        note: null,
        createdAt: minAgo(5),
        openedAt: minAgo(5),
        paidAt: minAgo(3),
        handedOverAt: null,
        tableTransferLogs: [],
        items: [
          {
            id: 9301,
            productId: 1,
            name: 'Mì Kim Chi Đùi Gà',
            quantity: 1,
            unitPrice: 45000,
            lineTotal: 45000,
            modifiers: [],
            pricedModifiers: [],
            modifierSelections: [],
            itemNote: null,
            batchNo: 1,
            itemSource: 'QR_CODE',
            kitchenStatus: 'PRINTED',
            isTakeaway: true,
          },
        ],
      },
    ],
  ]);

  // Invoices deliberately have older orderCode (0001) paid LATER than newer orderCode (0002),
  // so sorting by paidAt vs orderCode visibly reorders rows!
  const invoices: Story23MockInvoiceRow[] = [
    {
      orderId: 801,
      orderCode: 'HD-20261217-0001',
      orderType: 'DINE_IN',
      tableId: 3,
      tableLabel: 'Bàn 03',
      takeawayNumber: null,
      status: 'PAID',
      paymentMethod: 'CASH',
      cashAmount: 120000,
      transferAmount: 0,
      subtotalAmount: 120000,
      discountAmount: 0,
      totalAmount: 120000,
      createdAt: minAgo(90),
      paidAt: minAgo(5),
      note: 'Mở sớm thanh toán muộn',
      pendingPaymentEdit: null,
    },
    {
      orderId: 802,
      orderCode: 'HD-20261217-0002',
      orderType: 'TAKEAWAY',
      tableId: null,
      tableLabel: null,
      takeawayNumber: 4,
      status: 'PAID',
      paymentMethod: 'TRANSFER',
      cashAmount: 0,
      transferAmount: 65000,
      subtotalAmount: 65000,
      discountAmount: 0,
      totalAmount: 65000,
      createdAt: minAgo(40),
      paidAt: minAgo(30),
      note: 'Mở sau thanh toán trước',
      pendingPaymentEdit: null,
    },
    {
      orderId: 803,
      orderCode: 'HD-20261217-0003',
      orderType: 'DINE_IN',
      tableId: 2,
      tableLabel: 'Bàn 02',
      takeawayNumber: null,
      status: 'PAID',
      paymentMethod: 'SPLIT',
      cashAmount: 50000,
      transferAmount: 50000,
      subtotalAmount: 100000,
      discountAmount: 0,
      totalAmount: 100000,
      createdAt: minAgo(60),
      paidAt: minAgo(15),
      note: null,
      pendingPaymentEdit: null,
    },
  ];

  const toSummary = (o: OrderDetailResponse): PosOrderSummary => ({
    orderId: o.orderId,
    orderCode: o.orderCode,
    orderType: o.orderType,
    status: o.status,
    takeawayPickupStatus: o.takeawayPickupStatus,
    takeawayNumber: o.takeawayNumber,
    takeawayLabelFormat: o.takeawayLabelFormat,
    tableId: o.tableId,
    tableLabel: o.tableLabel,
    totalAmount: o.totalAmount,
    createdAt: o.createdAt,
    paidAt: o.paidAt,
    handedOverAt: o.handedOverAt,
    hasUnprintedItems: o.items.some((it) => it.kitchenStatus === 'NEW'),
  });

  const buildTableGrid = (): PosTableGridResponse => {
    const order501 = orders.get(501)!;
    const takeaways: PosOrderSummary[] = [];
    for (const o of orders.values()) {
      if (o.orderType !== 'TAKEAWAY') continue;
      if (o.status === 'PENDING' || o.status === 'SERVING') {
        takeaways.push(toSummary(o));
      } else if (o.status === 'PAID' && o.takeawayPickupStatus === 'WAITING_PICKUP') {
        takeaways.push(toSummary(o));
      }
    }
    return {
      tables: [
        {
          id: 1,
          name: 'Bàn 01',
          qrToken: 'a'.repeat(64),
          status: 'AVAILABLE',
          activeOrderId: null,
          activeOrder: null,
        },
        {
          id: 7,
          name: 'Bàn 07',
          qrToken: `07${'a'.repeat(62)}`,
          status: order501.status === 'PAID' ? 'AVAILABLE' : 'OCCUPIED',
          activeOrderId: order501.status === 'PAID' ? null : 501,
          activeOrder: order501.status === 'PAID' ? null : toSummary(order501),
        },
      ],
      takeaways,
      counterSettlingOrders: [],
      takeawayQrToken: STORY23_TAKEAWAY_QR_TOKEN,
    };
  };

  let activeQrTakeawayOrderId: number | null = 702;
  const recordedInvoiceRequests: Array<{ sortBy?: string; sortDir?: string; page: number }> = [];

  async function attachToPage(
    page: Page,
    options: MockApiOptions & { qrActiveOrderId?: number | null } = {},
  ) {
    if (options.qrActiveOrderId !== undefined) {
      activeQrTakeawayOrderId = options.qrActiveOrderId;
    }

    await setupMockApi(page, {
      ...options,
      qrTakeaway: options.qrTakeaway ?? true,
      storeSettingsOverride: {
        ...DEFAULT_STORE_SETTINGS,
        updatedAt: '2026-12-17T00:00:00.000Z',
        assets: { logo: null, favicon: null, qrLogo: null },
        ...(options.storeSettingsOverride ?? {}),
      },
    });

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

      if (pathname.endsWith('/pos/tables') && method === 'GET') {
        return json(buildTableGrid());
      }

      if (pathname.endsWith('/pos/drafts') && method === 'GET') {
        return json({ drafts: [] });
      }

      if (pathname.endsWith('/pos/takeaways/handover-all') && method === 'POST') {
        const ids: number[] = [];
        for (const o of orders.values()) {
          if (o.orderType === 'TAKEAWAY' && o.status === 'PAID' && o.takeawayPickupStatus === 'WAITING_PICKUP') {
            o.takeawayPickupStatus = 'HANDED_OVER';
            o.handedOverAt = new Date().toISOString();
            ids.push(o.orderId);
          }
        }
        return json({ count: ids.length, orderIds: ids });
      }

      const orderMatch = pathname.match(/\/api\/v1\/pos\/orders\/(\d+)(?:\/(.*))?$/);
      if (orderMatch) {
        const oid = Number(orderMatch[1]);
        const sub = orderMatch[2] ?? '';
        const order = orders.get(oid);
        if (!order) return json({ message: 'Not found' }, 404);

        if (!sub && method === 'GET') {
          return json(order);
        }

        if (sub === 'items' && method === 'PATCH') {
          const body = JSON.parse(route.request().postData() || '{}') as {
            updates?: Array<{ orderItemId: number; isTakeaway?: boolean; quantity?: number }>;
          };
          for (const upd of body.updates ?? []) {
            const targetItem = order.items.find((i) => i.id === upd.orderItemId);
            if (targetItem) {
              if (upd.isTakeaway !== undefined) targetItem.isTakeaway = upd.isTakeaway;
              if (upd.quantity !== undefined) targetItem.quantity = upd.quantity;
            }
          }
          return json({
            orderId: order.orderId,
            totalAmount: order.totalAmount,
            requireCancellationSlip: false,
            kitchenCancellationSlips: [],
          });
        }

        if (sub === 'split-kitchen' && method === 'POST') {
          const newItems = order.items.filter((i) => i.kitchenStatus === 'NEW');
          const nextBatch = newItems.reduce((m, i) => Math.max(m, i.batchNo), 1);
          const stations = new Set(newItems.map((i) => (i.productId === 3 ? 'PHA_CHE' : 'BEP_NAU')));
          const tickets = [...stations].map((st) => {
            const stItems = newItems.filter((i) => (st === 'PHA_CHE' ? i.productId === 3 : i.productId !== 3));
            const allTakeaway = stItems.length > 0 && stItems.every((i) => i.isTakeaway);
            const prefix = nextBatch > 1 ? `GỌI THÊM - LƯỢT ${nextBatch}` : '';
            const batchLabel =
              allTakeaway && order.orderType === 'DINE_IN'
                ? prefix
                  ? `[${prefix} • MANG VỀ]`
                  : '[MANG VỀ]'
                : prefix
                  ? `[${prefix}]`
                  : undefined;
            return {
              station: st,
              stationTitle: st === 'PHA_CHE' ? 'QUẦY NƯỚC UỐNG' : 'BẾP NẤU (MÌ CAY)',
              logoType: st === 'PHA_CHE' ? 'DRINK_CUP' : 'CHEF_HAT_NOODLE',
              batchNo: nextBatch,
              ...(batchLabel ? { batchLabel } : {}),
              items: stItems.map((i) => ({
                name: i.name,
                qty: i.quantity,
                modifiers: i.modifiers,
                modifierDetails: [],
                note: i.itemNote ?? '',
                ...(i.isTakeaway ? { isTakeaway: true } : {}),
              })),
            };
          });
          for (const item of newItems) item.kitchenStatus = 'PRINTED';
          return json({
            batchNo: tickets.length > 0 ? nextBatch : null,
            tickets,
            ...(tickets.length === 0 ? { message: 'Không có món mới cần tách' } : {}),
          });
        }

        if (sub === 'checkout' && method === 'POST') {
          const body = JSON.parse(route.request().postData() || '{}') as {
            paymentMethod?: 'CASH' | 'TRANSFER' | 'SPLIT';
            holdForTakeawayPickup?: boolean;
            splitKitchenOnCheckout?: boolean;
          };
          let kitchenSplit = undefined;
          if (body.splitKitchenOnCheckout) {
            const newItems = order.items.filter((i) => i.kitchenStatus === 'NEW');
            if (newItems.length > 0) {
              kitchenSplit = {
                batchNo: 1,
                tickets: [
                  {
                    station: 'BEP_NAU',
                    stationTitle: 'BẾP NẤU (MÌ CAY)',
                    logoType: 'CHEF_HAT_NOODLE',
                    batchNo: 1,
                    items: newItems.map((i) => ({
                      name: i.name,
                      qty: i.quantity,
                      modifiers: i.modifiers,
                      modifierDetails: [],
                      note: '',
                    })),
                  },
                ],
              };
              for (const i of newItems) i.kitchenStatus = 'PRINTED';
            }
          }
          order.status = 'PAID';
          order.paymentMethod = body.paymentMethod ?? 'CASH';
          order.cashAmount = order.totalAmount;
          order.paidAt = new Date().toISOString();
          order.takeawayPickupStatus =
            order.orderType === 'TAKEAWAY'
              ? body.holdForTakeawayPickup === false
                ? 'HANDED_OVER'
                : 'WAITING_PICKUP'
              : 'NONE';
          return json({
            orderId: order.orderId,
            orderCode: order.orderCode,
            status: 'PAID',
            takeawayPickupStatus: order.takeawayPickupStatus,
            paidAt: order.paidAt,
            totalAmount: order.totalAmount,
            ...(kitchenSplit ? { kitchenSplit } : {}),
          });
        }

        if (sub === 'handover' && method === 'POST') {
          order.takeawayPickupStatus = 'HANDED_OVER';
          order.handedOverAt = new Date().toISOString();
          return json({
            orderId: order.orderId,
            orderCode: order.orderCode,
            takeawayPickupStatus: 'HANDED_OVER',
            handedOverAt: order.handedOverAt,
          });
        }

        if (sub === 'undo-handover' && method === 'POST') {
          order.takeawayPickupStatus = 'WAITING_PICKUP';
          order.handedOverAt = null;
          return json({
            orderId: order.orderId,
            orderCode: order.orderCode,
            takeawayPickupStatus: 'WAITING_PICKUP',
            handedOverAt: null,
          });
        }
      }

      if (pathname.endsWith('/public/menu') || pathname.includes('/public/menu/')) {
        const order = activeQrTakeawayOrderId ? orders.get(activeQrTakeawayOrderId) : null;
        const exposed: PublicMenuActiveOrder | null =
          order && (order.status !== 'PAID' || order.takeawayPickupStatus === 'WAITING_PICKUP')
            ? {
                orderId: order.orderId,
                orderCode: order.orderCode,
                status: order.status as 'PENDING' | 'SERVING' | 'PAID',
                takeawayPickupStatus: order.takeawayPickupStatus,
                paidAt: order.paidAt,
                createdAt: order.createdAt,
                totalAmount: order.totalAmount,
                note: order.note,
                items: order.items.map((it) => ({
                  id: it.id,
                  productId: it.productId,
                  productName: it.name,
                  quantity: it.quantity,
                  unitPrice: it.unitPrice,
                  lineTotal: it.lineTotal,
                  batchNo: it.batchNo,
                  kitchenStatus: it.kitchenStatus,
                  itemNote: it.itemNote,
                  modifiers: [],
                  createdAt: order.createdAt,
                })),
              }
            : null;
        return json({
          orderMode: 'TAKEAWAY',
          table: {
            tableId: null,
            tableName: exposed && order?.takeawayNumber ? `Mang về #${order.takeawayNumber}` : 'Mang về',
            status: exposed ? 'OCCUPIED' : 'AVAILABLE',
            activeOrderId: exposed?.orderId ?? null,
          },
          stations: [{ id: 1, code: 'BEP_NAU', name: 'Bếp nấu', sortOrder: 1 }],
          categories: [{ id: 1, code: 'MI_CAY', name: 'Mì Cay', sortOrder: 1 }],
          activeOrder: exposed,
          products: [
            {
              id: 1,
              categoryId: 1,
              categoryName: 'Mì Cay',
              station: 'BEP_NAU',
              name: 'Mì Kim Chi Đùi Gà',
              subtitle: null,
              price: 45000,
              isAvailable: true,
              sortOrder: 1,
              imageUrl: null,
              modifierGroups: [],
              comboItems: [],
            },
          ],
          updatedAt: new Date().toISOString(),
        });
      }

      if (pathname.endsWith('/invoices') && method === 'GET') {
        const sortBy = url.searchParams.get('sortBy') ?? 'paidAt';
        const sortDir = url.searchParams.get('sortDir') ?? 'desc';
        const pageNum = Number(url.searchParams.get('page') ?? '1');
        const limitNum = Number(url.searchParams.get('limit') ?? '20');
        recordedInvoiceRequests.push({ sortBy, sortDir, page: pageNum });

        const sorted = [...invoices].sort((a, b) => {
          const factor = sortDir === 'asc' ? 1 : -1;
          if (sortBy === 'orderCode') {
            return a.orderCode.localeCompare(b.orderCode) * factor;
          }
          const ta = Date.parse(a.paidAt || a.createdAt);
          const tb = Date.parse(b.paidAt || b.createdAt);
          return (ta - tb) * factor;
        });

        const totalPaidAmount = sorted.reduce((s, r) => s + r.totalAmount, 0);
        const totalCashAmount = sorted.reduce((s, r) => s + r.cashAmount, 0);
        const totalTransferAmount = sorted.reduce((s, r) => s + r.transferAmount, 0);

        return json({
          page: pageNum,
          limit: limitNum,
          total: sorted.length,
          summary: { totalPaidAmount, totalCashAmount, totalTransferAmount },
          items: sorted,
        });
      }

      return route.fallback();
    });
  }

  return {
    orders,
    invoices,
    recordedInvoiceRequests,
    attachToPage,
  };
}
