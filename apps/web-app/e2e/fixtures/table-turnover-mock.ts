import type {
  CashflowPreviewResponse,
  OrderDetailResponse,
  OrderStatus,
  PosOrderSummary,
  PosTableGridResponse,
  Product,
  ProvisionalBillResponse,
  PublicMenuActiveOrder,
  PublicMenuResponse,
  TableSeatState,
} from '@fnb/shared';
import type { Page } from '@playwright/test';

import { setupMockApi, type MockApiOptions } from './api-mock';

export const MOCK_TABLE_10_QR_TOKEN = `10${'a'.repeat(62)}`;
export const MOCK_TABLE_11_QR_TOKEN = `11${'a'.repeat(62)}`;
export const MOCK_TAKEAWAY_QR_TOKEN = 'b'.repeat(64);

export interface MockOrderItemRecord {
  id: number;
  productId: number;
  categoryId: number | null;
  name: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  modifiers: string[];
  pricedModifiers: string[];
  modifierSelections: Array<{
    groupId: number;
    modifierId: number;
    quantity?: number;
  }>;
  itemNote: string | null;
  batchNo: number;
  kitchenStatus: 'NEW' | 'PRINTED' | 'CANCELLED';
  isTakeaway: boolean;
  createdAt: string;
}

export interface MockOrderRecord {
  orderId: number;
  orderCode: string;
  orderType: 'DINE_IN' | 'TAKEAWAY';
  orderSource: 'QR_CODE' | 'POS_COUNTER';
  tableId: number | null;
  tableLabel: string | null;
  takeawayNumber: number | null;
  tableSeatState: TableSeatState;
  tableReleasedAt: string | null;
  provisionalPrintedAt: string | null;
  status: OrderStatus;
  paymentMethod: 'CASH' | 'TRANSFER' | 'SPLIT' | null;
  cashAmount: number;
  transferAmount: number;
  subtotalAmount: number;
  discountAmount: number;
  totalAmount: number;
  note: string | null;
  createdAt: string;
  openedAt: string;
  paidAt: string | null;
  guestSessionToken: string;
  items: MockOrderItemRecord[];
}

export interface MockTableRecord {
  id: number;
  name: string;
  qrToken: string;
}

export const TURNOVER_MOCK_CATALOG: Product[] = [
  {
    id: 1,
    categoryId: 1,
    categoryName: 'Mì Cay',
    name: 'Mì Hải Sản',
    subtitle: 'Tôm mực tươi',
    price: 55000,
    station: 'BEP_NAU',
    isAvailable: true,
    sortOrder: 1,
    imageUrl: null,
    comboItems: [],
    modifierGroups: [
      {
        id: 10,
        name: 'Cấp độ cay',
        sortOrder: 0,
        isRequired: true,
        maxSelect: 1,
        isAutoSelect: false,
        allowSubstitution: false,
        allowQuantity: false,
        modifiers: [
          {
            id: 101,
            name: 'Cấp 1',
            sortOrder: 0,
            extraPrice: 0,
            isDefaultChecked: true,
            isAvailable: true,
          },
          {
            id: 102,
            name: 'Cấp 3',
            sortOrder: 1,
            extraPrice: 0,
            isDefaultChecked: false,
            isAvailable: true,
          },
        ],
      },
      {
        id: 40,
        name: 'Đồ ăn thêm',
        sortOrder: 1,
        isRequired: false,
        maxSelect: 5,
        isAutoSelect: false,
        allowSubstitution: false,
        allowQuantity: true,
        modifiers: [
          {
            id: 401,
            name: 'Tôm thêm',
            sortOrder: 0,
            extraPrice: 15000,
            isDefaultChecked: false,
            isAvailable: true,
          },
          {
            id: 402,
            name: 'Nấm kim châm',
            sortOrder: 1,
            extraPrice: 10000,
            isDefaultChecked: false,
            isAvailable: true,
          },
        ],
      },
    ],
  },
  {
    id: 2,
    categoryId: 2,
    categoryName: 'Ăn Vặt',
    name: 'Khoai Tây Chiên',
    subtitle: 'Giòn rụm',
    price: 25000,
    station: 'BEP_CHIEN',
    isAvailable: true,
    sortOrder: 2,
    imageUrl: null,
    comboItems: [],
    modifierGroups: [],
  },
  {
    id: 3,
    categoryId: 3,
    categoryName: 'Đồ Uống',
    name: 'Trà Đào Cam Sả',
    subtitle: 'Size tiêu chuẩn',
    price: 30000,
    station: 'PHA_CHE',
    isAvailable: true,
    sortOrder: 3,
    imageUrl: null,
    comboItems: [],
    modifierGroups: [
      {
        id: 30,
        name: 'Kích cỡ',
        sortOrder: 0,
        isRequired: true,
        maxSelect: 1,
        isAutoSelect: false,
        allowSubstitution: false,
        allowQuantity: false,
        modifiers: [
          {
            id: 301,
            name: 'Size M',
            sortOrder: 0,
            extraPrice: 0,
            isDefaultChecked: true,
            isAvailable: true,
          },
          {
            id: 302,
            name: 'Size L',
            sortOrder: 1,
            extraPrice: 8000,
            isDefaultChecked: false,
            isAvailable: true,
          },
        ],
      },
    ],
  },
];

export interface TurnoverMockController {
  tables: MockTableRecord[];
  orders: Map<number, MockOrderRecord>;
  blindMode: boolean;
  rejectNextQrSubmitAsDetached: boolean;
  seedTableOrder: (params: {
    tableId: number;
    status?: 'PENDING' | 'SERVING';
    tableSeatState?: TableSeatState;
    orderSource?: 'QR_CODE' | 'POS_COUNTER';
    kitchenStatus?: 'NEW' | 'PRINTED';
    provisionalPrintedAt?: string | null;
    tableReleasedAt?: string | null;
    productId?: number;
    quantity?: number;
    orderCode?: string;
    guestSessionToken?: string;
  }) => MockOrderRecord;
  detachOrderOnServer: (orderId: number, releasedAtIso?: string) => void;
  getSeatedOrderForTable: (tableId: number) => MockOrderRecord | null;
  getQueuedOrderForTable: (tableId: number) => MockOrderRecord | null;
  attachToPage: (page: Page, mockOptions?: MockApiOptions) => Promise<void>;
}

function recomputeTotals(order: MockOrderRecord): void {
  const activeItems = order.items.filter((i) => i.kitchenStatus !== 'CANCELLED');
  const subtotal = activeItems.reduce((sum, i) => sum + i.lineTotal, 0);
  order.subtotalAmount = subtotal;
  order.totalAmount = Math.max(0, subtotal - order.discountAmount);
}

function toSummary(order: MockOrderRecord): PosOrderSummary {
  const newItems = order.items.filter((i) => i.kitchenStatus === 'NEW');
  const hasNew = newItems.length > 0;
  const maxBatch = newItems.reduce((m, i) => Math.max(m, i.batchNo), 0);
  return {
    orderId: order.orderId,
    orderCode: order.orderCode,
    orderType: order.orderType,
    tableId: order.tableId,
    tableLabel: order.tableLabel,
    takeawayNumber: order.takeawayNumber,
    takeawayLabelFormat: 'NUMBER',
    tableSeatState: order.tableSeatState,
    tableReleasedAt: order.tableReleasedAt,
    provisionalPrintedAt: order.provisionalPrintedAt,
    status: order.status,
    subtotalAmount: order.subtotalAmount,
    discountAmount: order.discountAmount,
    totalAmount: order.totalAmount,
    createdAt: order.createdAt,
    hasUnprintedAddon: order.status === 'SERVING' && hasNew,
    unprintedAddonBatchNo: order.status === 'SERVING' && hasNew ? maxBatch : null,
    pendingQrSince:
      order.orderSource === 'QR_CODE' && (order.status === 'PENDING' || hasNew)
        ? order.createdAt
        : null,
    pendingQrKind:
      order.orderSource === 'QR_CODE' && (order.status === 'PENDING' || hasNew)
        ? order.status === 'PENDING'
          ? 'NEW'
          : 'ADDON'
        : null,
  };
}

function toOrderDetail(
  order: MockOrderRecord,
  seatedOther: MockOrderRecord | null,
): OrderDetailResponse {
  return {
    orderId: order.orderId,
    orderCode: order.orderCode,
    orderType: order.orderType,
    orderSource: order.orderSource,
    tableId: order.tableId,
    tableLabel: order.tableLabel,
    takeawayNumber: order.takeawayNumber,
    takeawayLabelFormat: 'NUMBER',
    tableSeatState: order.tableSeatState,
    tableReleasedAt: order.tableReleasedAt,
    provisionalPrintedAt: order.provisionalPrintedAt,
    tableCurrentActiveOrder:
      order.tableSeatState === 'QUEUED' && seatedOther ? toSummary(seatedOther) : null,
    status: order.status,
    paymentMethod: order.paymentMethod,
    cashAmount: order.cashAmount,
    transferAmount: order.transferAmount,
    subtotalAmount: order.subtotalAmount,
    discountAmount: order.discountAmount,
    discountId: null,
    discountSnapshot: null,
    discountWarning: null,
    totalAmount: order.totalAmount,
    note: order.note,
    createdAt: order.createdAt,
    openedAt: order.openedAt,
    paidAt: order.paidAt,
    pendingPaymentEdit: null,
    tableTransferLogs: [],
    items: order.items.map((item) => ({
      id: item.id,
      productId: item.productId,
      categoryId: item.categoryId,
      name: item.name,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      lineTotal: item.lineTotal,
      modifiers: item.modifiers,
      pricedModifiers: item.pricedModifiers,
      modifierSelections: item.modifierSelections,
      itemNote: item.itemNote,
      batchNo: item.batchNo,
      kitchenStatus: item.kitchenStatus,
      isTakeaway: item.isTakeaway,
    })),
  };
}

function toPublicActiveOrder(order: MockOrderRecord): PublicMenuActiveOrder {
  return {
    orderId: order.orderId,
    orderCode: order.orderCode,
    status: order.status === 'PENDING' ? 'PENDING' : 'SERVING',
    tableSeatState: order.tableSeatState,
    tableReleasedAt: order.tableReleasedAt,
    subtotalAmount: order.subtotalAmount,
    discountAmount: order.discountAmount,
    totalAmount: order.totalAmount,
    tableLabel: order.tableLabel ?? 'Bàn QR',
    note: order.note,
    items: order.items
      .filter((i) => i.kitchenStatus !== 'CANCELLED')
      .map((item) => ({
        id: item.id,
        productId: item.productId,
        productName: item.name,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        lineTotal: item.lineTotal,
        batchNo: item.batchNo,
        kitchenStatus: item.kitchenStatus,
        itemNote: item.itemNote,
        isTakeaway: item.isTakeaway,
        modifiers: item.modifiers.map((name) => ({ name })),
        createdAt: item.createdAt,
      })),
    createdAt: order.createdAt,
  };
}

export function createTableTurnoverMockController(): TurnoverMockController {
  const tables: MockTableRecord[] = Array.from({ length: 16 }, (_, idx) => ({
    id: idx + 1,
    name: `Bàn ${String(idx + 1).padStart(2, '0')}`,
    qrToken: `${String(idx + 1).padStart(2, '0')}${'a'.repeat(62)}`,
  }));

  const orders = new Map<number, MockOrderRecord>();
  let nextOrderId = 900;
  let nextItemId = 9000;
  let nextTakeawayNo = 1;

  const controller: TurnoverMockController = {
    tables,
    orders,
    blindMode: false,
    rejectNextQrSubmitAsDetached: false,

    getSeatedOrderForTable(tableId: number) {
      for (const order of orders.values()) {
        if (
          order.orderType === 'DINE_IN' &&
          order.tableId === tableId &&
          (order.status === 'PENDING' || order.status === 'SERVING') &&
          order.tableSeatState === 'SEATED'
        ) {
          return order;
        }
      }
      return null;
    },

    getQueuedOrderForTable(tableId: number) {
      for (const order of orders.values()) {
        if (
          order.orderType === 'DINE_IN' &&
          order.tableId === tableId &&
          (order.status === 'PENDING' || order.status === 'SERVING') &&
          order.tableSeatState === 'QUEUED'
        ) {
          return order;
        }
      }
      return null;
    },

    seedTableOrder(params) {
      const table = tables.find((t) => t.id === params.tableId);
      if (!table) throw new Error(`Unknown table ${params.tableId}`);
      const id = ++nextOrderId;
      const product =
        TURNOVER_MOCK_CATALOG.find((p) => p.id === (params.productId ?? 1)) ??
        TURNOVER_MOCK_CATALOG[0]!;
      const qty = params.quantity ?? 1;
      const nowIso = new Date().toISOString();
      const kitchenStatus = params.kitchenStatus ?? (params.status === 'PENDING' ? 'NEW' : 'PRINTED');
      const item: MockOrderItemRecord = {
        id: ++nextItemId,
        productId: product.id,
        categoryId: product.categoryId,
        name: product.name,
        quantity: qty,
        unitPrice: product.price,
        lineTotal: product.price * qty,
        modifiers: product.id === 1 ? ['Cấp 1'] : product.id === 3 ? ['Size M'] : [],
        pricedModifiers: [],
        modifierSelections:
          product.id === 1
            ? [{ groupId: 10, modifierId: 101 }]
            : product.id === 3
              ? [{ groupId: 30, modifierId: 301 }]
              : [],
        itemNote: null,
        batchNo: 1,
        kitchenStatus,
        isTakeaway: false,
        createdAt: nowIso,
      };
      const record: MockOrderRecord = {
        orderId: id,
        orderCode: params.orderCode ?? `HD-20261206-${String(id).padStart(4, '0')}`,
        orderType: 'DINE_IN',
        orderSource: params.orderSource ?? 'QR_CODE',
        tableId: table.id,
        tableLabel: table.name,
        takeawayNumber: null,
        tableSeatState: params.tableSeatState ?? 'SEATED',
        tableReleasedAt: params.tableReleasedAt ?? null,
        provisionalPrintedAt: params.provisionalPrintedAt ?? null,
        status: params.status ?? 'SERVING',
        paymentMethod: null,
        cashAmount: 0,
        transferAmount: 0,
        subtotalAmount: item.lineTotal,
        discountAmount: 0,
        totalAmount: item.lineTotal,
        note: null,
        createdAt: nowIso,
        openedAt: nowIso,
        paidAt: null,
        guestSessionToken:
          params.guestSessionToken ?? `${String(id).padStart(4, '0')}${'c'.repeat(60)}`,
        items: [item],
      };
      orders.set(id, record);
      return record;
    },

    detachOrderOnServer(orderId: number, releasedAtIso?: string) {
      const order = orders.get(orderId);
      if (!order) return;
      const previousTableId = order.tableId;
      order.tableSeatState = 'DETACHED';
      order.tableReleasedAt = releasedAtIso ?? new Date().toISOString();
      if (previousTableId) {
        const queued = controller.getQueuedOrderForTable(previousTableId);
        if (queued) {
          queued.tableSeatState = 'SEATED';
        }
      }
    },

    async attachToPage(page: Page, mockOptions?: MockApiOptions) {
      await setupMockApi(page, mockOptions);

      await page.route('**/api/v1/**', async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        const pathname = url.pathname;
        const method = request.method().toUpperCase();

        const json = (body: unknown, status = 200) =>
          route.fulfill({ status, json: body });

        const parseBody = (): Record<string, unknown> => {
          try {
            return (request.postDataJSON() as Record<string, unknown>) ?? {};
          } catch {
            return {};
          }
        };

        const appendSubmittedItems = (
          order: MockOrderRecord,
          rawItems: unknown[],
          kitchenStatus: 'NEW' | 'PRINTED',
          batchNo: number,
          isTakeaway = false,
        ) => {
          const nowIso = new Date().toISOString();
          for (const raw of rawItems) {
            const entry = raw as {
              productId: number;
              quantity?: number;
              itemNote?: string | null;
              modifiers?: Array<{ groupId: number; modifierId: number; quantity?: number }>;
            };
            const prod =
              TURNOVER_MOCK_CATALOG.find((p) => p.id === entry.productId) ??
              TURNOVER_MOCK_CATALOG[0]!;
            const qty = Math.max(1, Number(entry.quantity ?? 1));
            const selections = Array.isArray(entry.modifiers) ? entry.modifiers : [];
            const modLabels: string[] = [];
            const pricedLabels: string[] = [];
            let extraPerUnit = 0;
            for (const sel of selections) {
              const group = prod.modifierGroups.find((g) => g.id === sel.groupId);
              const mod = group?.modifiers.find((m) => m.id === sel.modifierId);
              if (mod) {
                const modQty = Math.max(1, Number(sel.quantity ?? 1));
                const label = modQty > 1 ? `${mod.name} x${modQty}` : mod.name;
                modLabels.push(label);
                if (mod.extraPrice > 0) {
                  pricedLabels.push(label);
                  extraPerUnit += mod.extraPrice * modQty;
                }
              }
            }
            const unitPrice = prod.price + extraPerUnit;
            order.items.push({
              id: ++nextItemId,
              productId: prod.id,
              categoryId: prod.categoryId,
              name: prod.name,
              quantity: qty,
              unitPrice,
              lineTotal: unitPrice * qty,
              modifiers: modLabels,
              pricedModifiers: pricedLabels,
              modifierSelections: selections,
              itemNote: entry.itemNote ?? null,
              batchNo,
              kitchenStatus,
              isTakeaway,
              createdAt: nowIso,
            });
          }
          recomputeTotals(order);
        };

        // Menu catalog endpoints
        if (pathname.endsWith('/menu/products') || pathname.endsWith('/pos/menu')) {
          if (method === 'GET') {
            return json(TURNOVER_MOCK_CATALOG);
          }
        }

        // Public QR Menu (with Layer 1/Layer 2 table turnover redaction & opt-in)
        if (pathname.endsWith('/public/menu') && method === 'GET') {
          const token = (url.searchParams.get('token') ?? '').trim().toLowerCase();
          if (token === MOCK_TAKEAWAY_QR_TOKEN) {
            return json({
              orderMode: 'TAKEAWAY',
              table: {
                tableId: null,
                tableName: 'Mang về',
                status: 'AVAILABLE',
                activeOrderId: null,
              },
              stations: [
                { id: 1, code: 'BEP_NAU', name: 'Bếp Nấu', sortOrder: 1 },
                { id: 2, code: 'BEP_CHIEN', name: 'Bếp Chiên', sortOrder: 2 },
                { id: 3, code: 'PHA_CHE', name: 'Pha Chế', sortOrder: 3 },
              ],
              categories: [
                { id: 1, code: 'MI_CAY', name: 'Mì Cay', stationCode: 'BEP_NAU', sortOrder: 1 },
                { id: 2, code: 'AN_VAT', name: 'Ăn Vặt', stationCode: 'BEP_CHIEN', sortOrder: 2 },
                { id: 3, code: 'DO_UONG', name: 'Đồ Uống', stationCode: 'PHA_CHE', sortOrder: 3 },
              ],
              activeOrder: null,
              products: TURNOVER_MOCK_CATALOG,
              updatedAt: new Date().toISOString(),
            } satisfies PublicMenuResponse);
          }

          const table = tables.find((t) => t.qrToken === token) ?? tables[0]!;
          const seatedOrder = controller.getSeatedOrderForTable(table.id);
          const queuedOrder = controller.getQueuedOrderForTable(table.id);
          const requestedOrderId = Number(url.searchParams.get('activeOrderId') ?? 0) || null;
          const guestHeader = (
            request.headers()[`x-qr-guest-session`] ?? ''
          ).trim();
          const joinCurrentOrder = url.searchParams.get('joinCurrentOrder') === '1';

          if (requestedOrderId) {
            const matchedOrder = orders.get(requestedOrderId);
            const tokenMatches =
              matchedOrder &&
              matchedOrder.tableId === table.id &&
              (matchedOrder.status === 'PENDING' || matchedOrder.status === 'SERVING') &&
              (!guestHeader || matchedOrder.guestSessionToken === guestHeader);

            if (tokenMatches && matchedOrder) {
              const provisionalPrinted = Boolean(matchedOrder.provisionalPrintedAt);
              return json({
                orderMode: 'DINE_IN',
                table: {
                  tableId: table.id,
                  tableName: table.name,
                  status:
                    matchedOrder.tableSeatState === 'DETACHED'
                      ? seatedOrder
                        ? seatedOrder.status === 'PENDING'
                          ? 'PENDING'
                          : 'OCCUPIED'
                        : 'AVAILABLE'
                      : matchedOrder.status === 'PENDING'
                        ? 'PENDING'
                        : 'OCCUPIED',
                  activeOrderId:
                    matchedOrder.tableSeatState === 'DETACHED'
                      ? null
                      : matchedOrder.orderId,
                  isJoinCurrentAvailable: false,
                  hasQueuedOrder: Boolean(queuedOrder),
                  provisionalPrinted,
                },
                stations: [
                  { id: 1, code: 'BEP_NAU', name: 'Bếp Nấu', sortOrder: 1 },
                  { id: 2, code: 'BEP_CHIEN', name: 'Bếp Chiên', sortOrder: 2 },
                  { id: 3, code: 'PHA_CHE', name: 'Pha Chế', sortOrder: 3 },
                ],
                categories: [
                  { id: 1, code: 'MI_CAY', name: 'Mì Cay', stationCode: 'BEP_NAU', sortOrder: 1 },
                  { id: 2, code: 'AN_VAT', name: 'Ăn Vặt', stationCode: 'BEP_CHIEN', sortOrder: 2 },
                  { id: 3, code: 'DO_UONG', name: 'Đồ Uống', stationCode: 'PHA_CHE', sortOrder: 3 },
                ],
                activeOrder: toPublicActiveOrder(matchedOrder),
                guestSessionToken: matchedOrder.guestSessionToken,
                redirect: null,
                products: TURNOVER_MOCK_CATALOG,
                updatedAt: new Date().toISOString(),
              } satisfies PublicMenuResponse);
            }
          }

          if (!seatedOrder) {
            return json({
              orderMode: 'DINE_IN',
              table: {
                tableId: table.id,
                tableName: table.name,
                status: queuedOrder ? 'PENDING' : 'AVAILABLE',
                activeOrderId: null,
                isJoinCurrentAvailable: false,
                hasQueuedOrder: Boolean(queuedOrder),
                provisionalPrinted: false,
              },
              stations: [
                { id: 1, code: 'BEP_NAU', name: 'Bếp Nấu', sortOrder: 1 },
                { id: 2, code: 'BEP_CHIEN', name: 'Bếp Chiên', sortOrder: 2 },
                { id: 3, code: 'PHA_CHE', name: 'Pha Chế', sortOrder: 3 },
              ],
              categories: [
                { id: 1, code: 'MI_CAY', name: 'Mì Cay', stationCode: 'BEP_NAU', sortOrder: 1 },
                { id: 2, code: 'AN_VAT', name: 'Ăn Vặt', stationCode: 'BEP_CHIEN', sortOrder: 2 },
                { id: 3, code: 'DO_UONG', name: 'Đồ Uống', stationCode: 'PHA_CHE', sortOrder: 3 },
              ],
              activeOrder: null,
              redirect: null,
              products: TURNOVER_MOCK_CATALOG,
              updatedAt: new Date().toISOString(),
            } satisfies PublicMenuResponse);
          }

          const provisionalPrinted = Boolean(seatedOrder.provisionalPrintedAt);
          const isJoinCurrentAvailable = !provisionalPrinted && !queuedOrder;

          if (joinCurrentOrder && isJoinCurrentAvailable) {
            return json({
              orderMode: 'DINE_IN',
              table: {
                tableId: table.id,
                tableName: table.name,
                status: seatedOrder.status === 'PENDING' ? 'PENDING' : 'OCCUPIED',
                activeOrderId: seatedOrder.orderId,
                isJoinCurrentAvailable: true,
                hasQueuedOrder: Boolean(queuedOrder),
                provisionalPrinted: false,
              },
              stations: [
                { id: 1, code: 'BEP_NAU', name: 'Bếp Nấu', sortOrder: 1 },
                { id: 2, code: 'BEP_CHIEN', name: 'Bếp Chiên', sortOrder: 2 },
                { id: 3, code: 'PHA_CHE', name: 'Pha Chế', sortOrder: 3 },
              ],
              categories: [
                { id: 1, code: 'MI_CAY', name: 'Mì Cay', stationCode: 'BEP_NAU', sortOrder: 1 },
                { id: 2, code: 'AN_VAT', name: 'Ăn Vặt', stationCode: 'BEP_CHIEN', sortOrder: 2 },
                { id: 3, code: 'DO_UONG', name: 'Đồ Uống', stationCode: 'PHA_CHE', sortOrder: 3 },
              ],
              activeOrder: toPublicActiveOrder(seatedOrder),
              guestSessionToken: seatedOrder.guestSessionToken,
              redirect: null,
              products: TURNOVER_MOCK_CATALOG,
              updatedAt: new Date().toISOString(),
            } satisfies PublicMenuResponse);
          }

          return json({
            orderMode: 'DINE_IN',
            table: {
              tableId: table.id,
              tableName: table.name,
              status: seatedOrder.status === 'PENDING' ? 'PENDING' : 'OCCUPIED',
              activeOrderId: null,
              isJoinCurrentAvailable,
              hasQueuedOrder: Boolean(queuedOrder),
              provisionalPrinted,
            },
            stations: [
              { id: 1, code: 'BEP_NAU', name: 'Bếp Nấu', sortOrder: 1 },
              { id: 2, code: 'BEP_CHIEN', name: 'Bếp Chiên', sortOrder: 2 },
              { id: 3, code: 'PHA_CHE', name: 'Pha Chế', sortOrder: 3 },
            ],
            categories: [
              { id: 1, code: 'MI_CAY', name: 'Mì Cay', stationCode: 'BEP_NAU', sortOrder: 1 },
              { id: 2, code: 'AN_VAT', name: 'Ăn Vặt', stationCode: 'BEP_CHIEN', sortOrder: 2 },
              { id: 3, code: 'DO_UONG', name: 'Đồ Uống', stationCode: 'PHA_CHE', sortOrder: 3 },
            ],
            activeOrder: null,
            redirect: null,
            products: TURNOVER_MOCK_CATALOG,
            updatedAt: new Date().toISOString(),
          } satisfies PublicMenuResponse);
        }

        // Submit QR Order
        if (pathname.endsWith('/public/orders/qr') && method === 'POST') {
          const body = parseBody();
          const token = String(body.qrToken ?? '').trim().toLowerCase();
          const rawItems = Array.isArray(body.items) ? body.items : [];
          const requestedOrderId =
            typeof body.activeOrderId === 'number' ? body.activeOrderId : null;
          const guestIntent =
            body.guestIntent === 'NEW_GUEST' || body.guestIntent === 'JOIN_CURRENT'
              ? body.guestIntent
              : null;

          if (controller.rejectNextQrSubmitAsDetached && requestedOrderId) {
            controller.rejectNextQrSubmitAsDetached = false;
            controller.detachOrderOnServer(requestedOrderId);
            return json(
              {
                statusCode: 409,
                error: 'Conflict',
                code: 'POS_ORDER_DETACHED_FOR_CHECKOUT',
                message: 'Đơn đã chuyển sang chờ thanh toán tại quầy.',
              },
              409,
            );
          }

          if (token === MOCK_TAKEAWAY_QR_TOKEN) {
            const id = ++nextOrderId;
            const num = nextTakeawayNo++;
            const nowIso = new Date().toISOString();
            const record: MockOrderRecord = {
              orderId: id,
              orderCode: `HD-20261206-${String(id).padStart(4, '0')}`,
              orderType: 'TAKEAWAY',
              orderSource: 'QR_CODE',
              tableId: null,
              tableLabel: `Mang về #${String(num).padStart(2, '0')}`,
              takeawayNumber: num,
              tableSeatState: 'NONE',
              tableReleasedAt: null,
              provisionalPrintedAt: null,
              status: 'PENDING',
              paymentMethod: null,
              cashAmount: 0,
              transferAmount: 0,
              subtotalAmount: 0,
              discountAmount: 0,
              totalAmount: 0,
              note: typeof body.orderLevelNote === 'string' ? body.orderLevelNote : null,
              createdAt: nowIso,
              openedAt: nowIso,
              paidAt: null,
              guestSessionToken: `${String(id).padStart(4, '0')}${'d'.repeat(60)}`,
              items: [],
            };
            appendSubmittedItems(record, rawItems, 'NEW', 1, true);
            orders.set(id, record);
            return json({
              orderId: record.orderId,
              activeOrderId: record.orderId,
              orderCode: record.orderCode,
              currentTableLabel: record.tableLabel,
              status: record.status,
              batchNo: 1,
              totalAmount: record.totalAmount,
              guestSessionToken: record.guestSessionToken,
            }, 201);
          }

          const table = tables.find((t) => t.qrToken === token) ?? tables[0]!;
          const seatedOrder = controller.getSeatedOrderForTable(table.id);
          const existingQueued = controller.getQueuedOrderForTable(table.id);

          if (requestedOrderId) {
            const target = orders.get(requestedOrderId);
            if (!target) {
              return json({ statusCode: 404, error: 'Not Found', message: 'Order not found' }, 404);
            }
            if (target.tableSeatState === 'DETACHED') {
              return json(
                {
                  statusCode: 409,
                  error: 'Conflict',
                  code: 'POS_ORDER_DETACHED_FOR_CHECKOUT',
                  message: 'Đơn đã chuyển sang chờ thanh toán tại quầy.',
                },
                409,
              );
            }
            const nextBatch = target.items.reduce((m, i) => Math.max(m, i.batchNo), 0) + 1;
            appendSubmittedItems(
              target,
              rawItems,
              'NEW',
              nextBatch,
              Boolean(body.addonIsTakeaway),
            );
            return json({
              orderId: target.orderId,
              activeOrderId: target.orderId,
              orderCode: target.orderCode,
              currentTableLabel: table.name,
              status: target.status,
              batchNo: nextBatch,
              totalAmount: target.totalAmount,
              guestSessionToken: target.guestSessionToken,
            }, 201);
          }

          if (seatedOrder) {
            const isPrinted = Boolean(seatedOrder.provisionalPrintedAt);
            if (!guestIntent && !isPrinted) {
              return json(
                {
                  statusCode: 409,
                  error: 'Conflict',
                  code: 'QR_TABLE_OCCUPIED_MODE_REQUIRED',
                  message: 'Bàn đang có đơn phục vụ. Vui lòng chọn chế độ gọi món.',
                },
                409,
              );
            }
            if (guestIntent === 'JOIN_CURRENT') {
              if (seatedOrder.tableSeatState === 'DETACHED' || isPrinted) {
                return json(
                  {
                    statusCode: 409,
                    error: 'Conflict',
                    code: 'POS_ORDER_DETACHED_FOR_CHECKOUT',
                    message: 'Bàn đã in tạm tính hoặc chuyển chờ thu tại quầy.',
                  },
                  409,
                );
              }
              const nextBatch = seatedOrder.items.reduce((m, i) => Math.max(m, i.batchNo), 0) + 1;
              appendSubmittedItems(seatedOrder, rawItems, 'NEW', nextBatch, false);
              return json({
                orderId: seatedOrder.orderId,
                activeOrderId: seatedOrder.orderId,
                orderCode: seatedOrder.orderCode,
                currentTableLabel: table.name,
                status: seatedOrder.status,
                batchNo: nextBatch,
                totalAmount: seatedOrder.totalAmount,
                guestSessionToken: seatedOrder.guestSessionToken,
              }, 201);
            }

            if (existingQueued) {
              const nextBatch = existingQueued.items.reduce((m, i) => Math.max(m, i.batchNo), 0) + 1;
              appendSubmittedItems(existingQueued, rawItems, 'NEW', nextBatch, false);
              return json({
                orderId: existingQueued.orderId,
                activeOrderId: existingQueued.orderId,
                orderCode: existingQueued.orderCode,
                currentTableLabel: table.name,
                status: existingQueued.status,
                batchNo: nextBatch,
                totalAmount: existingQueued.totalAmount,
                guestSessionToken: existingQueued.guestSessionToken,
              }, 201);
            }

            const queuedId = ++nextOrderId;
            const nowIso = new Date().toISOString();
            const queuedRecord: MockOrderRecord = {
              orderId: queuedId,
              orderCode: `HD-20261206-${String(queuedId).padStart(4, '0')}`,
              orderType: 'DINE_IN',
              orderSource: 'QR_CODE',
              tableId: table.id,
              tableLabel: table.name,
              takeawayNumber: null,
              tableSeatState: 'QUEUED',
              tableReleasedAt: null,
              provisionalPrintedAt: null,
              status: 'PENDING',
              paymentMethod: null,
              cashAmount: 0,
              transferAmount: 0,
              subtotalAmount: 0,
              discountAmount: 0,
              totalAmount: 0,
              note: null,
              createdAt: nowIso,
              openedAt: nowIso,
              paidAt: null,
              guestSessionToken: `${String(queuedId).padStart(4, '0')}${'e'.repeat(60)}`,
              items: [],
            };
            appendSubmittedItems(queuedRecord, rawItems, 'NEW', 1, false);
            orders.set(queuedId, queuedRecord);
            return json({
              orderId: queuedRecord.orderId,
              activeOrderId: queuedRecord.orderId,
              orderCode: queuedRecord.orderCode,
              currentTableLabel: table.name,
              status: queuedRecord.status,
              batchNo: 1,
              totalAmount: queuedRecord.totalAmount,
              guestSessionToken: queuedRecord.guestSessionToken,
            }, 201);
          }

          // Available table -> create normal seated PENDING order
          const newId = ++nextOrderId;
          const nowIso = new Date().toISOString();
          const newRecord: MockOrderRecord = {
            orderId: newId,
            orderCode: `HD-20261206-${String(newId).padStart(4, '0')}`,
            orderType: 'DINE_IN',
            orderSource: 'QR_CODE',
            tableId: table.id,
            tableLabel: table.name,
            takeawayNumber: null,
            tableSeatState: 'SEATED',
            tableReleasedAt: null,
            provisionalPrintedAt: null,
            status: 'PENDING',
            paymentMethod: null,
            cashAmount: 0,
            transferAmount: 0,
            subtotalAmount: 0,
            discountAmount: 0,
            totalAmount: 0,
            note: null,
            createdAt: nowIso,
            openedAt: nowIso,
            paidAt: null,
            guestSessionToken: `${String(newId).padStart(4, '0')}${'f'.repeat(60)}`,
            items: [],
          };
          appendSubmittedItems(newRecord, rawItems, 'NEW', 1, false);
          orders.set(newId, newRecord);
          return json({
            orderId: newRecord.orderId,
            activeOrderId: newRecord.orderId,
            orderCode: newRecord.orderCode,
            currentTableLabel: table.name,
            status: newRecord.status,
            batchNo: 1,
            totalAmount: newRecord.totalAmount,
            guestSessionToken: newRecord.guestSessionToken,
          }, 201);
        }

        // POS Table Grid
        if (pathname.endsWith('/pos/tables') && method === 'GET') {
          const tableDtos = tables.map((table) => {
            const seated = controller.getSeatedOrderForTable(table.id);
            const queued = controller.getQueuedOrderForTable(table.id);
            return {
              id: table.id,
              name: table.name,
              qrToken: table.qrToken,
              status: seated
                ? seated.status === 'PENDING'
                  ? ('PENDING' as const)
                  : ('OCCUPIED' as const)
                : queued
                  ? ('PENDING' as const)
                  : ('AVAILABLE' as const),
              activeOrderId: seated?.orderId ?? null,
              activeOrder: seated ? toSummary(seated) : null,
              queuedOrder: queued ? toSummary(queued) : null,
            };
          });
          const takeaways = Array.from(orders.values())
            .filter(
              (o) =>
                o.orderType === 'TAKEAWAY' &&
                (o.status === 'PENDING' || o.status === 'SERVING'),
            )
            .map(toSummary);
          const counterSettlingOrders = Array.from(orders.values())
            .filter(
              (o) =>
                (o.status === 'PENDING' || o.status === 'SERVING') &&
                o.tableSeatState === 'DETACHED',
            )
            .map(toSummary);

          return json({
            tables: tableDtos,
            takeaways,
            counterSettlingOrders,
            takeawayQrToken: MOCK_TAKEAWAY_QR_TOKEN,
          } satisfies PosTableGridResponse);
        }

        // POS Order Actions: /pos/orders/:id/...
        const orderMatch = /^\/api\/v1\/pos\/orders\/(\d+)(?:\/([a-z-]+))?$/.exec(pathname);
        if (orderMatch) {
          const orderId = Number(orderMatch[1]);
          const action = orderMatch[2] ?? '';
          const order = orders.get(orderId);
          if (!order) {
            return json({ statusCode: 404, error: 'Not Found', message: 'Không tìm thấy đơn' }, 404);
          }

          if (!action && method === 'GET') {
            const seatedOther =
              order.tableId && order.tableSeatState === 'QUEUED'
                ? controller.getSeatedOrderForTable(order.tableId)
                : null;
            return json(toOrderDetail(order, seatedOther));
          }

          if (action === 'items' && method === 'PATCH') {
            const body = parseBody();
            if (Array.isArray(body.addItems)) {
              const nextBatch = order.items.reduce((m, i) => Math.max(m, i.batchNo), 0) + 1;
              appendSubmittedItems(order, body.addItems, 'NEW', nextBatch, false);
            }
            return json({
              orderId: order.orderId,
              subtotalAmount: order.subtotalAmount,
              discountAmount: order.discountAmount,
              discountWarning: null,
              totalAmount: order.totalAmount,
              requireCancellationSlip: false,
              kitchenCancellationSlips: [],
            });
          }

          if (action === 'release-table' && method === 'POST') {
            if (
              order.orderType !== 'DINE_IN' ||
              order.tableSeatState !== 'SEATED' ||
              (order.status !== 'PENDING' && order.status !== 'SERVING')
            ) {
              return json(
                {
                  statusCode: 409,
                  error: 'Conflict',
                  code: 'POS_ORDER_NOT_ACTIVE',
                  message: 'Đơn không ở trạng thái đang ngồi tại bàn.',
                },
                409,
              );
            }
            const tableId = order.tableId!;
            const table = tables.find((t) => t.id === tableId)!;
            const nowIso = new Date().toISOString();
            order.tableSeatState = 'DETACHED';
            order.tableReleasedAt = nowIso;
            const queued = controller.getQueuedOrderForTable(tableId);
            if (queued) {
              queued.tableSeatState = 'SEATED';
            }
            return json({
              orderId: order.orderId,
              orderCode: order.orderCode,
              tableId,
              tableLabel: table.name,
              tableSeatState: 'DETACHED',
              tableReleasedAt: nowIso,
              tableBecameAvailable: !queued,
              promotedOrderId: queued?.orderId ?? null,
            });
          }

          if (action === 'restore-table' && method === 'POST') {
            if (order.tableSeatState !== 'DETACHED') {
              return json(
                {
                  statusCode: 409,
                  error: 'Conflict',
                  code: 'POS_ORDER_NOT_ACTIVE',
                  message: 'Đơn không ở trạng thái chờ thanh toán tại quầy.',
                },
                409,
              );
            }
            const body = parseBody();
            const targetTableId =
              typeof body.targetTableId === 'number' ? body.targetTableId : order.tableId!;
            const targetTable = tables.find((t) => t.id === targetTableId);
            if (!targetTable) {
              return json({ statusCode: 404, error: 'Not Found', message: 'Không thấy bàn đích' }, 404);
            }
            if (
              controller.getSeatedOrderForTable(targetTable.id) ||
              controller.getQueuedOrderForTable(targetTable.id)
            ) {
              return json(
                {
                  statusCode: 409,
                  error: 'Conflict',
                  code: 'POS_TABLE_NOT_AVAILABLE',
                  message: 'Bàn này hiện đã có khách khác ngồi.',
                },
                409,
              );
            }
            order.tableId = targetTable.id;
            order.tableLabel = targetTable.name;
            order.tableSeatState = 'SEATED';
            order.tableReleasedAt = null;
            return json({
              orderId: order.orderId,
              orderCode: order.orderCode,
              tableId: targetTable.id,
              tableLabel: targetTable.name,
              tableSeatState: 'SEATED',
            });
          }

          if (action === 'merge-into-table' && method === 'POST') {
            if (order.tableSeatState !== 'QUEUED' || !order.tableId) {
              return json(
                {
                  statusCode: 409,
                  error: 'Conflict',
                  code: 'POS_ORDER_NOT_ACTIVE',
                  message: 'Chỉ đơn trong hàng chờ mới gộp được.',
                },
                409,
              );
            }
            const target = controller.getSeatedOrderForTable(order.tableId);
            if (!target) {
              return json(
                {
                  statusCode: 409,
                  error: 'Conflict',
                  code: 'POS_TABLE_NOT_OCCUPIED',
                  message: 'Bàn hiện không có đơn đang phục vụ để gộp.',
                },
                409,
              );
            }
            const nextBatch = target.items.reduce((m, i) => Math.max(m, i.batchNo), 0) + 1;
            const addedCount = order.items.length;
            for (const item of order.items) {
              target.items.push({ ...item, id: ++nextItemId, batchNo: nextBatch });
            }
            recomputeTotals(target);
            order.status = 'MERGED';
            order.tableSeatState = 'SEATED';
            return json({
              mergedOrderId: order.orderId,
              targetOrderId: target.orderId,
              targetOrderCode: target.orderCode,
              tableId: target.tableId!,
              tableLabel: target.tableLabel ?? `Bàn ${target.tableId}`,
              newTotalAmount: target.totalAmount,
              addedItemCount: addedCount,
            });
          }

          if (action === 'approve' && method === 'POST') {
            const body = parseBody();
            if (order.tableSeatState === 'QUEUED' && order.tableId) {
              const currentSeated = controller.getSeatedOrderForTable(order.tableId);
              if (currentSeated && !body.releaseCurrentTableOrder) {
                return json(
                  {
                    statusCode: 409,
                    error: 'Conflict',
                    code: 'POS_TABLE_OCCUPIED_REQUIRES_RELEASE',
                    message: 'Bàn đang có đơn phục vụ. Cần giải phóng đơn hiện tại trước.',
                  },
                  409,
                );
              }
              if (currentSeated) {
                currentSeated.tableSeatState = 'DETACHED';
                currentSeated.tableReleasedAt = new Date().toISOString();
              }
              order.tableSeatState = 'SEATED';
            }
            return json({
              orderId: order.orderId,
              status: order.status,
            });
          }

          if (action === 'split-kitchen' && method === 'POST') {
            const body = parseBody();
            if (order.tableSeatState === 'QUEUED' && order.tableId) {
              const currentSeated = controller.getSeatedOrderForTable(order.tableId);
              if (currentSeated && !body.releaseCurrentTableOrder) {
                return json(
                  {
                    statusCode: 409,
                    error: 'Conflict',
                    code: 'POS_TABLE_OCCUPIED_REQUIRES_RELEASE',
                    message: 'Bàn đang có đơn phục vụ. Cần giải phóng đơn hiện tại trước.',
                  },
                  409,
                );
              }
              if (currentSeated) {
                currentSeated.tableSeatState = 'DETACHED';
                currentSeated.tableReleasedAt = new Date().toISOString();
              }
              order.tableSeatState = 'SEATED';
            }
            const newItems = order.items.filter((i) => i.kitchenStatus === 'NEW');
            if (order.status === 'PENDING') {
              order.status = 'SERVING';
            }
            if (newItems.length === 0) {
              return json({ tickets: [], message: 'Không có món mới cần tách' });
            }
            const batchNo = newItems.reduce((m, i) => Math.max(m, i.batchNo), 1);
            for (const item of newItems) {
              item.kitchenStatus = 'PRINTED';
            }
            return json({
              batchNo,
              isAddonBatch: order.items.some((i) => i.batchNo < batchNo),
              tickets: [
                {
                  station: 'BEP_NAU',
                  stationTitle: 'BẾP NẤU',
                  logoType: 'CHEF_HAT_NOODLE',
                  batchNo,
                  items: newItems.map((i) => ({
                    name: i.name,
                    qty: i.quantity,
                    modifiers: i.modifiers,
                    note: i.itemNote ?? '',
                    unitPrice: i.unitPrice,
                    categoryId: i.categoryId,
                    isTakeaway: i.isTakeaway,
                  })),
                },
              ],
            });
          }

          if (action === 'provisional-bill') {
            const body = method === 'POST' ? parseBody() : {};
            const nowIso = new Date().toISOString();
            if (method === 'POST') {
              order.provisionalPrintedAt = nowIso;
              if (body.releaseTable === true && order.tableSeatState === 'SEATED') {
                order.tableSeatState = 'DETACHED';
                order.tableReleasedAt = nowIso;
                if (order.tableId) {
                  const queued = controller.getQueuedOrderForTable(order.tableId);
                  if (queued) {
                    queued.tableSeatState = 'SEATED';
                  }
                }
              }
            }
            return json({
              orderId: order.orderId,
              openedAt: order.openedAt,
              orderCode: order.orderCode,
              orderType: order.orderType,
              tableId: order.tableId,
              takeawayNumber: order.takeawayNumber,
              takeawayLabelFormat: 'NUMBER',
              releasedTable: Boolean(method === 'POST' && body.releaseTable === true),
              tableSeatState: order.tableSeatState,
              tableReleasedAt: order.tableReleasedAt,
              provisionalPrintedAt: order.provisionalPrintedAt,
              items: order.items
                .filter((i) => i.kitchenStatus !== 'CANCELLED')
                .map((i) => ({
                  name: i.name,
                  quantity: i.quantity,
                  unitPrice: i.unitPrice,
                  lineTotal: i.lineTotal,
                  modifiers: i.modifiers,
                  pricedModifiers: i.pricedModifiers,
                  note: i.itemNote,
                  isTakeaway: i.isTakeaway,
                })),
              subtotalAmount: order.subtotalAmount,
              discountAmount: order.discountAmount,
              discountSnapshot: null,
              discountWarning: null,
              totalAmount: order.totalAmount,
              status: 'SERVING',
              vietQrPayload: `00020101021238570010A000000727012700069704220113123456789000053037045405${order.totalAmount}5802VN`,
              vietQrAmount: order.totalAmount,
              paymentAccount: {
                id: 1,
                label: 'Quầy chính MB',
                bankCode: 'MB',
                bankName: 'MBBank',
                accountNo: '1234567890000',
                accountName: 'QUAN MI CAY',
              },
              qrRotated: false,
              qrOverLimit: false,
            } satisfies ProvisionalBillResponse);
          }

          if (action === 'checkout' && method === 'POST') {
            const body = parseBody();
            const nowIso = new Date().toISOString();
            const wasSeated = order.tableSeatState === 'SEATED' && order.tableId;
            order.status = 'PAID';
            order.paymentMethod = (body.paymentMethod as 'CASH' | 'TRANSFER' | 'SPLIT') ?? 'CASH';
            order.cashAmount = Number(body.cashAmount ?? order.totalAmount);
            order.transferAmount = Number(body.transferAmount ?? 0);
            order.paidAt = nowIso;
            if (wasSeated && order.tableId) {
              const queued = controller.getQueuedOrderForTable(order.tableId);
              if (queued) {
                queued.tableSeatState = 'SEATED';
              }
            }
            return json({
              orderId: order.orderId,
              status: 'PAID',
              paidAt: nowIso,
            });
          }

          if (action === 'cancel' && method === 'POST') {
            order.status = 'VOIDED';
            if (order.tableSeatState === 'SEATED' && order.tableId) {
              const queued = controller.getQueuedOrderForTable(order.tableId);
              if (queued) queued.tableSeatState = 'SEATED';
            }
            return json({
              orderId: order.orderId,
              status: 'VOIDED',
              tableId: order.tableId,
              requireCancellationSlip: false,
              kitchenCancellationSlips: [],
            });
          }

          if (action === 'table-action' && method === 'POST') {
            const body = parseBody();
            const reqAction = String(body.action ?? '');
            const prevLabel = order.tableLabel ?? 'Bàn';
            if (reqAction === 'MOVE') {
              const targetId = Number(body.targetTableId);
              const targetTable = tables.find((t) => t.id === targetId)!;
              order.tableId = targetTable.id;
              order.tableLabel = targetTable.name;
              order.tableSeatState = 'SEATED';
              order.tableReleasedAt = null;
              return json({
                action: 'MOVE',
                sourceTableId: null,
                targetTableId: targetTable.id,
                takeawayNumber: null,
                takeawayLabelFormat: 'NUMBER',
                requireKitchenNoticePrint: false,
              });
            }
            if (reqAction === 'TO_TAKEAWAY') {
              const num = nextTakeawayNo++;
              order.orderType = 'TAKEAWAY';
              order.tableId = null;
              order.tableLabel = `Mang về #${String(num).padStart(2, '0')}`;
              order.takeawayNumber = num;
              order.tableSeatState = 'NONE';
              order.tableReleasedAt = null;
              return json({
                action: 'TO_TAKEAWAY',
                sourceTableId: null,
                targetTableId: null,
                takeawayNumber: num,
                takeawayLabelFormat: 'NUMBER',
                requireKitchenNoticePrint: false,
                kitchenTransferSlip: {
                  orderCode: order.orderCode,
                  fromLabel: prevLabel,
                  toLabel: order.tableLabel,
                  affectedStations: ['BEP_NAU'],
                },
              });
            }
          }
        }

        // Cashflow Preview & Settle
        if (pathname.endsWith('/cashflow/preview') && method === 'GET') {
          const detachedOpen = Array.from(orders.values()).filter(
            (o) =>
              (o.status === 'PENDING' || o.status === 'SERVING') &&
              o.tableSeatState === 'DETACHED',
          );
          const cashSales = Array.from(orders.values())
            .filter((o) => o.status === 'PAID' && (o.paymentMethod === 'CASH' || o.paymentMethod === 'SPLIT'))
            .reduce((sum, o) => sum + (o.paymentMethod === 'CASH' ? o.totalAmount : o.cashAmount), 0);
          const transferSales = Array.from(orders.values())
            .filter((o) => o.status === 'PAID' && (o.paymentMethod === 'TRANSFER' || o.paymentMethod === 'SPLIT'))
            .reduce((sum, o) => sum + (o.paymentMethod === 'TRANSFER' ? o.totalAmount : o.transferAmount), 0);
          const openingBudget = 1_000_000;

          return json({
            settlementDate: '2026-12-06',
            shiftName: 'Ca tối',
            blindMode: controller.blindMode,
            openingBudget,
            totalCashSales: controller.blindMode ? null : cashSales,
            totalTransferSales: controller.blindMode ? null : transferSales,
            totalCashImports: controller.blindMode ? null : 0,
            expectedCashInDrawer: controller.blindMode ? null : openingBudget + cashSales,
            counterSettlingSummary: {
              count: detachedOpen.length,
              totalAmount: detachedOpen.reduce((sum, o) => sum + o.totalAmount, 0),
              orders: detachedOpen.map((o) => ({
                orderId: o.orderId,
                orderCode: o.orderCode,
                tableId: o.tableId,
                tableLabel: o.tableLabel,
                totalAmount: o.totalAmount,
                tableReleasedAt: o.tableReleasedAt,
              })),
            },
          } satisfies CashflowPreviewResponse);
        }

        if (pathname.endsWith('/cashflow/settlements') && method === 'GET') {
          return json({ page: 1, limit: 20, total: 0, items: [] });
        }

        if (pathname.endsWith('/cashflow/settle') && method === 'POST') {
          const body = parseBody();
          const actualCounted = Number(body.actualCountedCash ?? 1_000_000);
          const cashSales = Array.from(orders.values())
            .filter((o) => o.status === 'PAID' && (o.paymentMethod === 'CASH' || o.paymentMethod === 'SPLIT'))
            .reduce((sum, o) => sum + (o.paymentMethod === 'CASH' ? o.totalAmount : o.cashAmount), 0);
          const transferSales = Array.from(orders.values())
            .filter((o) => o.status === 'PAID' && (o.paymentMethod === 'TRANSFER' || o.paymentMethod === 'SPLIT'))
            .reduce((sum, o) => sum + (o.paymentMethod === 'TRANSFER' ? o.totalAmount : o.transferAmount), 0);
          const openingBudget = 1_000_000;
          const expected = openingBudget + cashSales;
          const discrepancy = Math.round((actualCounted - expected) * 100) / 100;
          const status = discrepancy === 0 ? 'MATCHED' : discrepancy > 0 ? 'SURPLUS' : 'SHORTAGE';
          return json(
            {
              id: 700,
              settlementDate: '2026-12-06',
              shiftName: 'Ca tối',
              openingBudget,
              totalCashSales: cashSales,
              totalTransferSales: transferSales,
              totalCashImports: 0,
              expectedCashInDrawer: expected,
              actualCountedCash: actualCounted,
              originalCountedCash: null,
              cashAdjustmentAmount: null,
              discrepancyAmount: discrepancy,
              cashRetainedInDrawer: openingBudget,
              cashToHandOver: actualCounted - openingBudget,
              status,
              denominationsDetail: null,
              note: typeof body.note === 'string' && body.note.trim() ? body.note.trim() : null,
              closedBy: 1,
              closedByName: 'Quản trị viên',
              closedByUsername: 'admin',
              createdAt: new Date().toISOString(),
            },
            201,
          );
        }

        return route.fallback();
      });
    },
  };

  return controller;
}
