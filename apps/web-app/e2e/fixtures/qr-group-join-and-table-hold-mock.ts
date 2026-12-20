import {
  DEFAULT_STORE_SETTINGS,
  ErrorCodes,
  OrderDetailResponseSchema,
  PosTableGridResponseSchema,
  PublicMenuResponseSchema,
  buildCanonicalModifierKey,
  type PublicMenuResponse,
  type TableHoldStatus,
} from '@fnb/shared';
import type { Page } from '@playwright/test';

import {
  TURNOVER_MOCK_CATALOG,
  createTableTurnoverMockController,
  type MockOrderRecord,
} from './table-turnover-mock';

export { MOCK_TABLE_10_QR_TOKEN, MOCK_TABLE_11_QR_TOKEN } from './table-turnover-mock';

interface SubmissionRecord {
  orderId: number;
  batchNo: number;
  tableId: number | null;
  signature: string;
}

export function createStory24And25MockController(options?: {
  initialNowMs?: number;
  groupJoinWindowMinutes?: number;
}) {
  const base = createTableTurnoverMockController();
  let nowMs = options?.initialNowMs ?? Date.UTC(2026, 11, 17, 12, 0, 0);
  let groupJoinWindowMinutes = options?.groupJoinWindowMinutes ?? 15;
  let storeSettingsState = structuredClone(DEFAULT_STORE_SETTINGS);
  let storeSettingsUpdatedAt: string | null = new Date(nowMs).toISOString();
  const submissions = new Map<string, SubmissionRecord>();
  const holdStatusByOrderId = new Map<number, TableHoldStatus>();
  const holdReleasedAtByOrderId = new Map<number, string | null>();
  let simulateNextPostDropAfterWrite = false;
  let nextTableActionFailure: { status: number; message: string } | null = null;
  let nextMockOrderSeq = 9200;

  const getNowIso = () => new Date(nowMs).toISOString();

  const getHeldOrderForTable = (tableId: number): MockOrderRecord | null => {
    for (const order of base.orders.values()) {
      if (
        order.orderType === 'DINE_IN' &&
        order.tableId === tableId &&
        order.status === 'PAID' &&
        holdStatusByOrderId.get(order.orderId) === 'HOLDING'
      ) {
        return order;
      }
    }
    return null;
  };

  const buildHeldSummary = (order: MockOrderRecord | null) =>
    order
      ? {
          orderId: order.orderId,
          orderCode: order.orderCode,
          totalAmount: order.totalAmount,
          paidAt: order.paidAt ?? order.createdAt,
        }
      : null;

  const buildItemSig = (
    rawItems: Array<{
      productId: number;
      quantity: number;
      modifiers?: unknown[];
      itemNote?: string;
    }>,
  ) =>
    rawItems
      .map((i) =>
        JSON.stringify([
          i.productId,
          i.quantity,
          buildCanonicalModifierKey(i.modifiers ?? []),
          (i.itemNote ?? '').trim(),
        ]),
      )
      .sort()
      .join('|');

  const controller = {
    ...base,
    getNowMs: () => nowMs,
    getNowIso,
    advanceMinutes(minutes: number) {
      nowMs += Math.round(minutes * 60_000);
    },
    setNowMs(nextMs: number) {
      nowMs = nextMs;
    },
    getGroupJoinWindowMinutes: () => groupJoinWindowMinutes,
    setGroupJoinWindowMinutes(minutes: number) {
      groupJoinWindowMinutes = minutes;
    },
    dropNextQrResponseAfterWrite() {
      simulateNextPostDropAfterWrite = true;
    },
    failNextTableAction(status = 500, message = 'Lỗi mạng tạm thời') {
      nextTableActionFailure = { status, message };
    },
    getHeldOrderForTable,
    getTableHoldStatus: (orderId: number): TableHoldStatus =>
      holdStatusByOrderId.get(orderId) ?? 'NONE',
    seedHeldTableOrder(params: {
      tableId: number;
      paidAtIso?: string;
      productId?: number;
      quantity?: number;
    }) {
      const order = base.seedTableOrder({
        tableId: params.tableId,
        status: 'SERVING',
        kitchenStatus: 'PRINTED',
        productId: params.productId ?? 1,
        quantity: params.quantity ?? 1,
      });
      const paidAt = params.paidAtIso ?? getNowIso();
      order.status = 'PAID';
      order.paymentMethod = 'CASH';
      order.cashAmount = order.totalAmount;
      order.transferAmount = 0;
      order.paidAt = paidAt;
      holdStatusByOrderId.set(order.orderId, 'HOLDING');
      holdReleasedAtByOrderId.set(order.orderId, null);
      return order;
    },
    async attachToPage(page: Page) {
      await base.attachToPage(page);

      // Register AFTER base.attachToPage so Playwright executes this handler first.
      await page.route('**/api/v1/**', async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        const pathname = url.pathname;
        const method = request.method().toUpperCase();

        const json = (payload: unknown, status = 200) =>
          route.fulfill({
            status,
            contentType: 'application/json',
            body: JSON.stringify(payload),
          });

        const parseBody = (): Record<string, unknown> => {
          const raw = request.postData();
          if (!raw) return {};
          try {
            return JSON.parse(raw) as Record<string, unknown>;
          } catch {
            return {};
          }
        };

        // Public store settings & admin store settings sync groupJoinWindowMinutes & printTemplates
        if (pathname.endsWith('/store-settings/public') && method === 'GET') {
          return json({
            ...storeSettingsState,
            qr: {
              ...storeSettingsState.qr,
              groupJoinWindowMinutes,
            },
            updatedAt: storeSettingsUpdatedAt,
            assets: { logo: null, favicon: null, qrLogo: null },
            qrMessages: {},
          });
        }

        if (pathname.endsWith('/store-settings') && method === 'GET') {
          return json({
            ...storeSettingsState,
            qr: {
              ...storeSettingsState.qr,
              groupJoinWindowMinutes,
            },
            updatedAt: storeSettingsUpdatedAt,
            assets: { logo: null, favicon: null, qrLogo: null },
            messages: {},
          });
        }

        if (pathname.endsWith('/store-settings') && method === 'PUT') {
          const body = parseBody();
          const qrBody = body.qr as { groupJoinWindowMinutes?: unknown } | undefined;
          if (typeof qrBody?.groupJoinWindowMinutes === 'number') {
            groupJoinWindowMinutes = qrBody.groupJoinWindowMinutes;
          }
          if (body.printTemplates && typeof body.printTemplates === 'object') {
            storeSettingsState = {
              ...storeSettingsState,
              printTemplates: structuredClone(body.printTemplates as typeof storeSettingsState.printTemplates),
            };
          }
          if (body.receipt && typeof body.receipt === 'object') {
            storeSettingsState = {
              ...storeSettingsState,
              receipt: structuredClone(body.receipt as typeof storeSettingsState.receipt),
            };
          }
          storeSettingsUpdatedAt = getNowIso();
          return json({
            ...storeSettingsState,
            qr: {
              ...storeSettingsState.qr,
              groupJoinWindowMinutes,
            },
            updatedAt: storeSettingsUpdatedAt,
            assets: { logo: null, favicon: null, qrLogo: null },
            messages: {},
          });
        }

        // Story 24 GET /api/v1/public/menu override with groupJoinWindowEndsAt & activeOrderHint
        if (pathname.endsWith('/public/menu') && method === 'GET') {
          const token = (url.searchParams.get('token') ?? '').trim();
          const table = base.tables.find((t) => t.qrToken === token) ?? base.tables[0]!;
          const requestedOrderId = Number(url.searchParams.get('activeOrderId') ?? 0) || null;
          const joinCurrentOrder = url.searchParams.get('joinCurrentOrder') === '1';

          const seatedOrder = base.getSeatedOrderForTable(table.id);
          const queuedOrder = base.getQueuedOrderForTable(table.id);
          const heldOrder = getHeldOrderForTable(table.id);

          // Guest holding PAID + HOLDING token (Mother / Child)
          if (requestedOrderId) {
            const targetOrder = base.orders.get(requestedOrderId);
            if (
              targetOrder &&
              targetOrder.orderType === 'DINE_IN' &&
              targetOrder.tableId === table.id &&
              targetOrder.status === 'PAID' &&
              holdStatusByOrderId.get(targetOrder.orderId) === 'HOLDING'
            ) {
              const effectiveOrder = seatedOrder ?? targetOrder;
              const isLinked = effectiveOrder.orderId !== targetOrder.orderId;
              return json(
                PublicMenuResponseSchema.parse({
                  orderMode: 'DINE_IN',
                  table: {
                    tableId: table.id,
                    tableName: table.name,
                    status: seatedOrder
                      ? seatedOrder.status === 'PENDING'
                        ? 'PENDING'
                        : 'OCCUPIED'
                      : 'OCCUPIED',
                    activeOrderId: effectiveOrder.orderId,
                    isJoinCurrentAvailable: !queuedOrder,
                    hasQueuedOrder: Boolean(queuedOrder),
                    provisionalPrinted: false,
                    groupJoinWindowEndsAt: null,
                    activeOrderHint: null,
                    ...(!seatedOrder ? { isHeldAfterPayment: true } : {}),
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
                  activeOrder: {
                    orderId: effectiveOrder.orderId,
                    orderCode: effectiveOrder.orderCode,
                    status: effectiveOrder.status === 'PAID' ? 'PAID' : effectiveOrder.status === 'PENDING' ? 'PENDING' : 'SERVING',
                    paidAt: effectiveOrder.paidAt,
                    tableSeatState: effectiveOrder.tableSeatState,
                    tableReleasedAt: effectiveOrder.tableReleasedAt,
                    ...(!isLinked ? { tableHoldStatus: 'HOLDING' as const } : {}),
                    subtotalAmount: effectiveOrder.subtotalAmount,
                    discountAmount: effectiveOrder.discountAmount,
                    totalAmount: effectiveOrder.totalAmount,
                    tableLabel: table.name,
                    note: effectiveOrder.note,
                    createdAt: effectiveOrder.createdAt,
                    items: effectiveOrder.items
                      .filter((i) => i.kitchenStatus !== 'CANCELLED')
                      .map((i) => ({
                        id: i.id,
                        productId: i.productId,
                        productName: i.name,
                        quantity: i.quantity,
                        unitPrice: i.unitPrice,
                        lineTotal: i.lineTotal,
                        batchNo: i.batchNo,
                        kitchenStatus: i.kitchenStatus,
                        itemNote: i.itemNote,
                        isTakeaway: i.isTakeaway,
                        modifiers: i.modifiers.map((name) => ({ name })),
                        createdAt: i.createdAt,
                      })),
                  },
                  guestSessionToken: effectiveOrder.guestSessionToken,
                  redirect: null,
                  products: TURNOVER_MOCK_CATALOG,
                  updatedAt: getNowIso(),
                }),
              );
            }
          }

          if (requestedOrderId || joinCurrentOrder) {
            return route.fallback();
          }

          // Strange guest scanning a held table without active open order
          if (!seatedOrder && heldOrder) {
            return json({
              orderMode: 'DINE_IN',
              table: {
                tableId: table.id,
                tableName: table.name,
                status: 'OCCUPIED',
                activeOrderId: null,
                isJoinCurrentAvailable: !queuedOrder,
                hasQueuedOrder: Boolean(queuedOrder),
                provisionalPrinted: false,
                groupJoinWindowEndsAt: null,
                activeOrderHint: null,
                isHeldAfterPayment: true,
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
              updatedAt: getNowIso(),
            } satisfies PublicMenuResponse);
          }

          if (!seatedOrder) {
            return route.fallback();
          }

          const provisionalPrinted = Boolean(seatedOrder.provisionalPrintedAt);
          const isJoinCurrentAvailable = !provisionalPrinted && !queuedOrder;
          let groupJoinWindowEndsAt: string | null = null;
          let activeOrderHint: { createdAt: string; itemCount: number } | null = null;
          if (isJoinCurrentAvailable) {
            const createdMs = new Date(seatedOrder.createdAt).getTime();
            const endsMs =
              groupJoinWindowMinutes > 0 ? createdMs + groupJoinWindowMinutes * 60_000 : null;
            groupJoinWindowEndsAt =
              endsMs !== null && endsMs > nowMs ? new Date(endsMs).toISOString() : null;
            activeOrderHint = {
              createdAt: seatedOrder.createdAt,
              itemCount: seatedOrder.items
                .filter((i) => i.kitchenStatus !== 'CANCELLED')
                .reduce((sum, i) => sum + i.quantity, 0),
            };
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
              groupJoinWindowEndsAt,
              activeOrderHint,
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
            updatedAt: getNowIso(),
          } satisfies PublicMenuResponse);
        }

        // Story 24 POST /api/v1/public/orders/qr override with auto-join + clientSubmissionId idempotency
        if (pathname.endsWith('/public/orders/qr') && method === 'POST') {
          const body = parseBody();
          const token = String(body.qrToken ?? '').trim();
          const table = base.tables.find((t) => t.qrToken === token) ?? base.tables[0]!;
          const activeOrderId =
            typeof body.activeOrderId === 'number' ? body.activeOrderId : null;
          const guestIntent = typeof body.guestIntent === 'string' ? body.guestIntent : null;
          const clientSubmissionId =
            typeof body.clientSubmissionId === 'string' ? body.clientSubmissionId : null;
          const rawItems = Array.isArray(body.items)
            ? (body.items as Array<{
                productId: number;
                quantity: number;
                modifiers?: unknown[];
                itemNote?: string;
              }>)
            : [];
          const incomingSig = buildItemSig(rawItems);

          if (clientSubmissionId && submissions.has(clientSubmissionId)) {
            const prev = submissions.get(clientSubmissionId)!;
            const prevOrder = base.orders.get(prev.orderId);
            if (!prevOrder || prev.tableId !== table.id || prev.signature !== incomingSig) {
              return json(
                {
                  statusCode: 409,
                  error: 'Conflict',
                  code: ErrorCodes.QR_SUBMISSION_CONFLICT,
                  message:
                    'Yêu cầu gửi món bị trùng mã nhưng khác nội dung giỏ hàng hoặc bàn.',
                },
                409,
              );
            }
            return json({
              orderId: prevOrder.orderId,
              activeOrderId: prevOrder.orderId,
              orderCode: prevOrder.orderCode,
              currentTableLabel: table.name,
              status: prevOrder.status,
              batchNo: prev.batchNo,
              totalAmount: prevOrder.totalAmount,
              guestSessionToken: prevOrder.guestSessionToken,
              idempotentReplay: true,
            });
          }

          const seatedOrder = base.getSeatedOrderForTable(table.id);
          const queuedOrder = base.getQueuedOrderForTable(table.id);
          const heldOrder = getHeldOrderForTable(table.id);

          const finishWithOptionalDrop = (
            order: MockOrderRecord,
            batchNo: number,
            payload: Record<string, unknown>,
            statusCode = 201,
          ) => {
            if (clientSubmissionId) {
              submissions.set(clientSubmissionId, {
                orderId: order.orderId,
                batchNo,
                tableId: table.id,
                signature: incomingSig,
              });
            }
            if (simulateNextPostDropAfterWrite) {
              simulateNextPostDropAfterWrite = false;
              return route.abort('connectionreset');
            }
            return json(payload, statusCode);
          };

          const createLinkedSeatedOrder = () => {
            const newId = ++nextMockOrderSeq;
            const orderItems = rawItems.map((item, idx) => {
              const prod = TURNOVER_MOCK_CATALOG.find((p) => p.id === item.productId)!;
              return {
                id: newId * 100 + idx + 1,
                productId: prod.id,
                categoryId: prod.categoryId ?? null,
                name: prod.name,
                quantity: item.quantity,
                unitPrice: prod.price,
                lineTotal: prod.price * item.quantity,
                modifiers: [],
                pricedModifiers: [],
                modifierSelections: [],
                itemNote: item.itemNote ?? null,
                batchNo: 1,
                kitchenStatus: 'NEW' as const,
                isTakeaway: false,
                createdAt: getNowIso(),
              };
            });
            const subtotal = orderItems.reduce((s, i) => s + i.lineTotal, 0);
            const created: MockOrderRecord = {
              orderId: newId,
              orderCode: `HD-20261219-${newId}`,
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
              subtotalAmount: subtotal,
              discountAmount: 0,
              totalAmount: subtotal,
              note: null,
              createdAt: getNowIso(),
              openedAt: getNowIso(),
              paidAt: null,
              guestSessionToken: `${table.id}abcdef${String(newId).padStart(54, '0')}`.slice(0, 64),
              items: orderItems,
            };
            base.orders.set(newId, created);
            return created;
          };

          // Held-table flows: activeOrderId points to held paid order, OR fresh scan on empty held table
          if (heldOrder && (!seatedOrder || activeOrderId === heldOrder.orderId)) {
            if (activeOrderId === heldOrder.orderId) {
              if (seatedOrder) {
                const nextBatch = seatedOrder.items.reduce((m, i) => Math.max(m, i.batchNo), 0) + 1;
                for (const item of rawItems) {
                  const prod = TURNOVER_MOCK_CATALOG.find((p) => p.id === item.productId)!;
                  const lineTotal = prod.price * item.quantity;
                  seatedOrder.items.push({
                    id: Math.floor(Math.random() * 100000) + 10000,
                    productId: prod.id,
                    categoryId: prod.categoryId ?? null,
                    name: prod.name,
                    quantity: item.quantity,
                    unitPrice: prod.price,
                    lineTotal,
                    modifiers: [],
                    pricedModifiers: [],
                    modifierSelections: [],
                    itemNote: item.itemNote ?? null,
                    batchNo: nextBatch,
                    kitchenStatus: 'NEW',
                    isTakeaway: false,
                    createdAt: getNowIso(),
                  });
                  seatedOrder.subtotalAmount += lineTotal;
                  seatedOrder.totalAmount += lineTotal;
                }
                return finishWithOptionalDrop(seatedOrder, nextBatch, {
                  orderId: seatedOrder.orderId,
                  activeOrderId: seatedOrder.orderId,
                  orderCode: seatedOrder.orderCode,
                  currentTableLabel: table.name,
                  status: seatedOrder.status,
                  batchNo: nextBatch,
                  totalAmount: seatedOrder.totalAmount,
                  guestSessionToken: seatedOrder.guestSessionToken,
                });
              }
              const linked = createLinkedSeatedOrder();
              return finishWithOptionalDrop(linked, 1, {
                orderId: linked.orderId,
                activeOrderId: linked.orderId,
                orderCode: linked.orderCode,
                currentTableLabel: table.name,
                status: linked.status,
                batchNo: 1,
                totalAmount: linked.totalAmount,
                guestSessionToken: linked.guestSessionToken,
              });
            }

            if (!seatedOrder) {
              if (!guestIntent || guestIntent === 'AUTO') {
                return json(
                  {
                    statusCode: 409,
                    error: 'Conflict',
                    code: ErrorCodes.QR_TABLE_OCCUPIED_MODE_REQUIRED,
                    message:
                      'Bàn đang phục vụ khách đã thanh toán trước. Vui lòng chọn gọi thêm cùng bàn hay tạo đơn khách mới.',
                  },
                  409,
                );
              }
              if (guestIntent === 'JOIN_CURRENT') {
                const linked = createLinkedSeatedOrder();
                return finishWithOptionalDrop(linked, 1, {
                  orderId: linked.orderId,
                  activeOrderId: linked.orderId,
                  orderCode: linked.orderCode,
                  currentTableLabel: table.name,
                  status: linked.status,
                  batchNo: 1,
                  totalAmount: linked.totalAmount,
                  guestSessionToken: linked.guestSessionToken,
                });
              }
              if (guestIntent === 'NEW_GUEST') {
                const queuedCreated = createLinkedSeatedOrder();
                queuedCreated.tableSeatState = 'QUEUED';
                return finishWithOptionalDrop(queuedCreated, 1, {
                  orderId: queuedCreated.orderId,
                  activeOrderId: queuedCreated.orderId,
                  orderCode: queuedCreated.orderCode,
                  currentTableLabel: table.name,
                  status: queuedCreated.status,
                  batchNo: 1,
                  totalAmount: queuedCreated.totalAmount,
                  guestSessionToken: queuedCreated.guestSessionToken,
                });
              }
            }
          }

          if (!activeOrderId && seatedOrder) {
            const isPrinted = Boolean(seatedOrder.provisionalPrintedAt);
            const createdMs = new Date(seatedOrder.createdAt).getTime();
            const withinWindow =
              groupJoinWindowMinutes > 0 &&
              nowMs - createdMs <= groupJoinWindowMinutes * 60_000;
            const isAutoIntent = !guestIntent || guestIntent === 'AUTO';
            const shouldAutoJoin =
              isAutoIntent &&
              withinWindow &&
              !isPrinted &&
              !queuedOrder &&
              seatedOrder.tableSeatState === 'SEATED';

            if (shouldAutoJoin) {
              const nextBatch = seatedOrder.items.reduce((m, i) => Math.max(m, i.batchNo), 0) + 1;
              for (const item of rawItems) {
                const prod = TURNOVER_MOCK_CATALOG.find((p) => p.id === item.productId)!;
                const lineTotal = prod.price * item.quantity;
                seatedOrder.items.push({
                  id: Math.floor(Math.random() * 100000) + 10000,
                  productId: prod.id,
                  categoryId: prod.categoryId ?? null,
                  name: prod.name,
                  quantity: item.quantity,
                  unitPrice: prod.price,
                  lineTotal,
                  modifiers: [],
                  pricedModifiers: [],
                  modifierSelections: [],
                  itemNote: item.itemNote ?? null,
                  batchNo: nextBatch,
                  kitchenStatus: 'NEW',
                  isTakeaway: false,
                  createdAt: getNowIso(),
                });
                seatedOrder.subtotalAmount += lineTotal;
                seatedOrder.totalAmount += lineTotal;
              }
              return finishWithOptionalDrop(seatedOrder, nextBatch, {
                orderId: seatedOrder.orderId,
                activeOrderId: seatedOrder.orderId,
                orderCode: seatedOrder.orderCode,
                currentTableLabel: table.name,
                status: seatedOrder.status,
                batchNo: nextBatch,
                totalAmount: seatedOrder.totalAmount,
                guestSessionToken: seatedOrder.guestSessionToken,
                autoJoined: true,
                joinedOrderCreatedAt: seatedOrder.createdAt,
              });
            }
          }

          // Delegate creation / QUEUED / explicit JOIN_CURRENT to base mock
          return route.fallback();
        }

        // Story 25 POS table grid with heldPaidOrder + OCCUPIED state
        if (pathname.endsWith('/pos/tables') && method === 'GET') {
          const tableDtos = base.tables.map((table) => {
            const seated = base.getSeatedOrderForTable(table.id);
            const queued = base.getQueuedOrderForTable(table.id);
            const held = getHeldOrderForTable(table.id);
            return {
              id: table.id,
              name: table.name,
              qrToken: table.qrToken,
              status: seated
                ? seated.status === 'PENDING'
                  ? ('PENDING' as const)
                  : ('OCCUPIED' as const)
                : held
                  ? ('OCCUPIED' as const)
                  : queued
                    ? ('PENDING' as const)
                    : ('AVAILABLE' as const),
              activeOrderId: seated?.orderId ?? null,
              activeOrder: seated
                ? {
                    orderId: seated.orderId,
                    orderCode: seated.orderCode,
                    orderType: seated.orderType,
                    tableId: seated.tableId,
                    tableLabel: seated.tableLabel,
                    takeawayNumber: seated.takeawayNumber,
                    takeawayLabelFormat: 'NUMBER' as const,
                    tableSeatState: seated.tableSeatState,
                    tableReleasedAt: seated.tableReleasedAt,
                    provisionalPrintedAt: seated.provisionalPrintedAt,
                    status: seated.status,
                    subtotalAmount: seated.subtotalAmount,
                    discountAmount: seated.discountAmount,
                    totalAmount: seated.totalAmount,
                    createdAt: seated.createdAt,
                  }
                : null,
              queuedOrder: queued
                ? {
                    orderId: queued.orderId,
                    orderCode: queued.orderCode,
                    orderType: queued.orderType,
                    tableId: queued.tableId,
                    tableLabel: queued.tableLabel,
                    takeawayNumber: queued.takeawayNumber,
                    takeawayLabelFormat: 'NUMBER' as const,
                    tableSeatState: queued.tableSeatState,
                    tableReleasedAt: queued.tableReleasedAt,
                    provisionalPrintedAt: queued.provisionalPrintedAt,
                    status: queued.status,
                    subtotalAmount: queued.subtotalAmount,
                    discountAmount: queued.discountAmount,
                    totalAmount: queued.totalAmount,
                    createdAt: queued.createdAt,
                  }
                : null,
              heldPaidOrder: buildHeldSummary(held),
            };
          });
          return json(
            PosTableGridResponseSchema.parse({
              tables: tableDtos,
              takeaways: [],
              counterSettlingOrders: Array.from(base.orders.values())
                .filter(
                  (o) =>
                    (o.status === 'PENDING' || o.status === 'SERVING') &&
                    o.tableSeatState === 'DETACHED',
                )
                .map((o) => ({
                  orderId: o.orderId,
                  orderCode: o.orderCode,
                  orderType: o.orderType,
                  tableId: o.tableId,
                  tableLabel: o.tableLabel,
                  takeawayNumber: o.takeawayNumber,
                  takeawayLabelFormat: 'NUMBER' as const,
                  tableSeatState: o.tableSeatState,
                  tableReleasedAt: o.tableReleasedAt,
                  provisionalPrintedAt: o.provisionalPrintedAt,
                  status: o.status,
                  subtotalAmount: o.subtotalAmount,
                  discountAmount: o.discountAmount,
                  totalAmount: o.totalAmount,
                  createdAt: o.createdAt,
                })),
              takeawayQrToken: 'e'.repeat(64),
            }),
          );
        }

        // Story 25 order detail & hold-table endpoints
        const orderActionMatch = /^\/api\/v1\/pos\/orders\/(\d+)(?:\/([a-z-]+(?:\/[a-z-]+)?))?$/.exec(pathname);
        if (orderActionMatch) {
          const orderId = Number(orderActionMatch[1]);
          const action = orderActionMatch[2] ?? '';
          const order = base.orders.get(orderId);
          if (!order) {
            return route.fallback();
          }

          if (!action && method === 'GET') {
            const held = order.tableId ? getHeldOrderForTable(order.tableId) : null;
            const seatedOther =
              order.tableId && order.tableSeatState === 'QUEUED'
                ? base.getSeatedOrderForTable(order.tableId)
                : null;
            return json(
              OrderDetailResponseSchema.parse({
                orderId: order.orderId,
                orderCode: order.orderCode,
                orderType: order.orderType,
                orderSource: order.orderSource,
                tableId: order.tableId,
                tableLabel: order.tableLabel,
                takeawayNumber: order.takeawayNumber,
                takeawayLabelFormat: 'NUMBER',
                tableSeatState: order.tableSeatState,
                tableHoldStatus: holdStatusByOrderId.get(order.orderId) ?? 'NONE',
                tableReleasedAt: order.tableReleasedAt,
                provisionalPrintedAt: order.provisionalPrintedAt,
                tableCurrentActiveOrder:
                  order.tableSeatState === 'QUEUED' && seatedOther
                    ? {
                        orderId: seatedOther.orderId,
                        orderCode: seatedOther.orderCode,
                        orderType: seatedOther.orderType,
                        tableId: seatedOther.tableId,
                        tableLabel: seatedOther.tableLabel,
                        takeawayNumber: seatedOther.takeawayNumber,
                        takeawayLabelFormat: 'NUMBER',
                        tableSeatState: seatedOther.tableSeatState,
                        tableReleasedAt: seatedOther.tableReleasedAt,
                        provisionalPrintedAt: seatedOther.provisionalPrintedAt,
                        status: seatedOther.status,
                        subtotalAmount: seatedOther.subtotalAmount,
                        discountAmount: seatedOther.discountAmount,
                        totalAmount: seatedOther.totalAmount,
                        createdAt: seatedOther.createdAt,
                      }
                    : null,
                tableHeldPaidOrder:
                  held && held.orderId !== order.orderId ? buildHeldSummary(held) : null,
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
              }),
            );
          }

          if (action === 'checkout' && method === 'POST') {
            const body = parseBody();
            const holdRequested = body.holdTableAfterPayment === true;
            if (
              holdRequested &&
              (order.orderType !== 'DINE_IN' || order.tableSeatState !== 'SEATED')
            ) {
              return json(
                {
                  statusCode: 422,
                  error: 'Unprocessable Entity',
                  message: 'Chỉ đơn tại bàn đang ngồi mới hỗ trợ thanh toán giữ bàn',
                },
                422,
              );
            }
            const paidIso = getNowIso();
            let kitchenSplit: unknown = undefined;
            if (body.splitKitchenOnCheckout === true) {
              const newItems = order.items.filter((i) => i.kitchenStatus === 'NEW');
              if (newItems.length > 0) {
                for (const item of newItems) item.kitchenStatus = 'PRINTED';
                kitchenSplit = {
                  batchNo: 1,
                  tickets: [
                    {
                      station: 'BEP_NAU',
                      stationTitle: 'BẾP NẤU',
                      logoType: 'CHEF_HAT_NOODLE',
                      batchNo: 1,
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
                };
              }
            }
            if (order.tableId) {
              const prevHeld = getHeldOrderForTable(order.tableId);
              if (prevHeld && prevHeld.orderId !== order.orderId) {
                holdStatusByOrderId.set(prevHeld.orderId, 'RELEASED');
                holdReleasedAtByOrderId.set(prevHeld.orderId, paidIso);
              }
            }
            order.status = 'PAID';
            order.paymentMethod = (body.paymentMethod as 'CASH' | 'TRANSFER' | 'SPLIT') ?? 'CASH';
            order.cashAmount = Number(body.cashAmount ?? order.totalAmount);
            order.transferAmount = Number(body.transferAmount ?? 0);
            order.paidAt = paidIso;
            const tableHoldStatus: TableHoldStatus = holdRequested ? 'HOLDING' : 'NONE';
            holdStatusByOrderId.set(order.orderId, tableHoldStatus);
            if (!holdRequested && order.tableId) {
              const queued = base.getQueuedOrderForTable(order.tableId);
              if (queued) queued.tableSeatState = 'SEATED';
            }
            return json({
              orderId: order.orderId,
              status: 'PAID',
              paidAt: paidIso,
              tableHoldStatus,
              ...(kitchenSplit ? { kitchenSplit } : {}),
            });
          }

          if (action === 'table-hold/release' && method === 'POST') {
            if (
              order.orderType !== 'DINE_IN' ||
              order.status !== 'PAID' ||
              holdStatusByOrderId.get(order.orderId) !== 'HOLDING'
            ) {
              return json(
                {
                  statusCode: 409,
                  error: 'Conflict',
                  code: 'POS_ORDER_NOT_ACTIVE',
                  message: 'Đơn không ở trạng thái đang giữ bàn',
                },
                409,
              );
            }
            const releasedIso = getNowIso();
            holdStatusByOrderId.set(order.orderId, 'RELEASED');
            holdReleasedAtByOrderId.set(order.orderId, releasedIso);
            const table = base.tables.find((t) => t.id === order.tableId);
            const queued = order.tableId ? base.getQueuedOrderForTable(order.tableId) : null;
            const seated = order.tableId ? base.getSeatedOrderForTable(order.tableId) : null;
            let promotedOrderId: number | null = null;
            if (!seated && queued) {
              queued.tableSeatState = 'SEATED';
              promotedOrderId = queued.orderId;
            }
            return json({
              orderId: order.orderId,
              orderCode: order.orderCode,
              tableId: order.tableId!,
              tableLabel: table?.name ?? `Bàn ${order.tableId}`,
              tableHoldStatus: 'RELEASED',
              promotedOrderId,
              tableBecameAvailable: !seated && !queued,
            });
          }

          if (action === 'table-hold/undo' && method === 'POST') {
            const releasedIso = holdReleasedAtByOrderId.get(order.orderId);
            const elapsedMs = releasedIso ? nowMs - Date.parse(releasedIso) : 99_999;
            const seated = order.tableId ? base.getSeatedOrderForTable(order.tableId) : null;
            const queued = order.tableId ? base.getQueuedOrderForTable(order.tableId) : null;
            if (
              holdStatusByOrderId.get(order.orderId) !== 'RELEASED' ||
              elapsedMs > 8000 ||
              seated ||
              queued
            ) {
              return json(
                {
                  statusCode: 409,
                  error: 'Conflict',
                  code: ErrorCodes.POS_TABLE_HOLD_UNDO_EXPIRED,
                  message: 'Đã quá thời gian 8 giây hoàn tác hoặc bàn đã có khách mới.',
                },
                409,
              );
            }
            holdStatusByOrderId.set(order.orderId, 'HOLDING');
            holdReleasedAtByOrderId.set(order.orderId, null);
            const table = base.tables.find((t) => t.id === order.tableId);
            return json({
              orderId: order.orderId,
              orderCode: order.orderCode,
              tableId: order.tableId!,
              tableLabel: table?.name ?? `Bàn ${order.tableId}`,
              tableHoldStatus: 'HOLDING',
            });
          }

          if (action === 'table-action' && method === 'POST') {
            if (nextTableActionFailure) {
              const fail = nextTableActionFailure;
              nextTableActionFailure = null;
              return json({ statusCode: fail.status, message: fail.message }, fail.status);
            }
            const body = parseBody();
            const act = String(body.action ?? '');
            const targetTableId = typeof body.targetTableId === 'number' ? body.targetTableId : null;
            const isHeld = order.status === 'PAID' && holdStatusByOrderId.get(order.orderId) === 'HOLDING';

            if (isHeld) {
              if (act !== 'MOVE' && act !== 'SWAP') {
                return json(
                  {
                    statusCode: 409,
                    error: 'Conflict',
                    code: ErrorCodes.POS_TABLE_HOLD_ACTION_NOT_ALLOWED,
                    message: 'Bàn giữ chỉ hỗ trợ MOVE và SWAP.',
                  },
                  409,
                );
              }
              const srcTable = base.tables.find((t) => t.id === order.tableId);
              const dstTable = base.tables.find((t) => t.id === targetTableId);
              if (!srcTable || !dstTable) {
                return json({ statusCode: 404, message: 'Không tìm thấy bàn' }, 404);
              }
              const linkedOrder = base.getSeatedOrderForTable(srcTable.id);
              if (act === 'MOVE') {
                if (
                  getHeldOrderForTable(dstTable.id) ||
                  base.getSeatedOrderForTable(dstTable.id) ||
                  base.getQueuedOrderForTable(dstTable.id)
                ) {
                  return json({ statusCode: 409, code: ErrorCodes.POS_TABLE_NOT_AVAILABLE, message: 'Bàn đích không trống' }, 409);
                }
                order.tableId = dstTable.id;
                order.tableLabel = dstTable.name;
                if (linkedOrder) {
                  linkedOrder.tableId = dstTable.id;
                  linkedOrder.tableLabel = dstTable.name;
                }
                return json({
                  action: 'MOVE',
                  sourceTableId: srcTable.id,
                  targetTableId: dstTable.id,
                  requireKitchenNoticePrint: false,
                });
              }
              const dstOrder = base.getSeatedOrderForTable(dstTable.id);
              if (!dstOrder || getHeldOrderForTable(dstTable.id) || base.getQueuedOrderForTable(dstTable.id)) {
                return json({ statusCode: 409, code: ErrorCodes.POS_TABLE_NOT_AVAILABLE, message: 'Bàn đích không phù hợp để hoán đổi' }, 409);
              }
              order.tableId = dstTable.id;
              order.tableLabel = dstTable.name;
              dstOrder.tableId = srcTable.id;
              dstOrder.tableLabel = srcTable.name;
              if (linkedOrder) {
                linkedOrder.tableId = dstTable.id;
                linkedOrder.tableLabel = dstTable.name;
              }
              return json({
                action: 'SWAP',
                sourceTableId: srcTable.id,
                targetTableId: dstTable.id,
                requireKitchenNoticePrint: true,
                kitchenTransferSlip: {
                  orderCode: linkedOrder?.orderCode ?? dstOrder.orderCode,
                  fromLabel: srcTable.name,
                  toLabel: dstTable.name,
                  affectedStations: ['BEP_NAU'],
                },
              });
            }

            if (!isHeld && (act === 'MOVE' || act === 'SWAP') && order.orderType === 'DINE_IN' && order.tableId) {
              const srcTable = base.tables.find((t) => t.id === order.tableId);
              const dstTable = base.tables.find((t) => t.id === targetTableId);
              const linkedHeld = srcTable ? getHeldOrderForTable(srcTable.id) : null;
              if (srcTable && dstTable && linkedHeld) {
                if (act === 'MOVE') {
                  if (getHeldOrderForTable(dstTable.id) || base.getSeatedOrderForTable(dstTable.id) || base.getQueuedOrderForTable(dstTable.id)) {
                    return json({ statusCode: 409, code: ErrorCodes.POS_TABLE_NOT_AVAILABLE, message: 'Bàn đích không trống' }, 409);
                  }
                  order.tableId = dstTable.id;
                  order.tableLabel = dstTable.name;
                  linkedHeld.tableId = dstTable.id;
                  linkedHeld.tableLabel = dstTable.name;
                  return json({
                    action: 'MOVE',
                    sourceTableId: srcTable.id,
                    targetTableId: dstTable.id,
                    requireKitchenNoticePrint: false,
                  });
                }
                const dstOrder = base.getSeatedOrderForTable(dstTable.id);
                if (!dstOrder || getHeldOrderForTable(dstTable.id) || base.getQueuedOrderForTable(dstTable.id)) {
                  return json({ statusCode: 409, code: ErrorCodes.POS_TABLE_NOT_AVAILABLE, message: 'Bàn đích không phù hợp để hoán đổi' }, 409);
                }
                order.tableId = dstTable.id;
                order.tableLabel = dstTable.name;
                dstOrder.tableId = srcTable.id;
                dstOrder.tableLabel = srcTable.name;
                linkedHeld.tableId = dstTable.id;
                linkedHeld.tableLabel = dstTable.name;
                return json({
                  action: 'SWAP',
                  sourceTableId: srcTable.id,
                  targetTableId: dstTable.id,
                  requireKitchenNoticePrint: true,
                  kitchenTransferSlip: {
                    orderCode: order.orderCode,
                    fromLabel: srcTable.name,
                    toLabel: dstTable.name,
                    affectedStations: ['BEP_NAU'],
                  },
                });
              }
            }

            if (act === 'SPLIT_TO_TABLE') {
              const srcTable = base.tables.find((t) => t.id === order.tableId);
              const dstTable = base.tables.find((t) => t.id === targetTableId);
              if (!srcTable || !dstTable) {
                return json({ statusCode: 404, message: 'Không tìm thấy bàn' }, 404);
              }
              if (order.discountId || order.discountSnapshot || Number(order.discountAmount ?? 0) > 0) {
                return json(
                  {
                    statusCode: 409,
                    code: ErrorCodes.POS_DISCOUNT_MUST_BE_REMOVED_BEFORE_SPLIT_TABLE,
                    message: 'Vui lòng gỡ giảm giá trước khi tách sang bàn khác.',
                  },
                  409,
                );
              }
              const reqItems = Array.isArray(body.items)
                ? (body.items as Array<{ orderItemId: number; quantity: number }>)
                : [];
              const newOrderId = ++nextMockOrderSeq;
              const newOrderCode = `HD-SPLIT-${newOrderId}`;
              const movedItems: MockOrderRecord['items'] = [];
              const movedPrinted: Array<{ name: string; quantity: number; modifiers?: string[] }> = [];

              for (const sel of reqItems) {
                const idx = order.items.findIndex((it) => it.id === sel.orderItemId);
                if (idx < 0) continue;
                const it = order.items[idx]!;
                const qty = Math.min(it.quantity, sel.quantity);
                const clone = { ...it, id: ++nextMockOrderSeq, quantity: qty, lineTotal: it.unitPrice * qty };
                movedItems.push(clone);
                if (it.kitchenStatus === 'PRINTED') {
                  movedPrinted.push({
                    name: it.name,
                    quantity: qty,
                    ...(it.modifiers.length > 0 ? { modifiers: it.modifiers } : {}),
                  });
                }
                if (qty >= it.quantity) {
                  order.items.splice(idx, 1);
                } else {
                  it.quantity -= qty;
                  it.lineTotal = it.unitPrice * it.quantity;
                }
              }

              const srcTotal = order.items.reduce((s, it) => s + it.lineTotal, 0);
              const newTotal = movedItems.reduce((s, it) => s + it.lineTotal, 0);
              order.subtotalAmount = srcTotal;
              order.totalAmount = srcTotal;
              const provisionalInvalidated = Boolean(order.provisionalPrintedAt);
              order.provisionalPrintedAt = null;

              base.orders.set(newOrderId, {
                ...structuredClone(order),
                orderId: newOrderId,
                orderCode: newOrderCode,
                tableId: dstTable.id,
                tableLabel: dstTable.name,
                createdAt: getNowIso(),
                subtotalAmount: newTotal,
                discountAmount: 0,
                totalAmount: newTotal,
                provisionalPrintedAt: null,
                items: movedItems,
              });

              return json({
                action: 'SPLIT_TO_TABLE',
                sourceTableId: srcTable.id,
                targetTableId: dstTable.id,
                requireKitchenNoticePrint: movedPrinted.length > 0,
                ...(movedPrinted.length > 0
                  ? {
                      kitchenTransferSlip: {
                        orderCode: newOrderCode,
                        fromLabel: srcTable.name,
                        toLabel: dstTable.name,
                        affectedStations: ['BEP_NAU'],
                        movedItems: movedPrinted,
                      },
                    }
                  : {}),
                createdOrderId: newOrderId,
                createdOrderCode: newOrderCode,
                sourceRemainingTotalAmount: srcTotal,
                createdOrderTotalAmount: newTotal,
                provisionalInvalidated,
              });
            }

            return route.fallback();
          }

          if ((action === 'approve' || action === 'split-kitchen') && method === 'POST') {
            const body = parseBody();
            if (order.tableSeatState === 'QUEUED' && order.tableId) {
              const seatedOther = base.getSeatedOrderForTable(order.tableId);
              const heldOther = getHeldOrderForTable(order.tableId);
              if (!seatedOther && heldOther && body.releaseHeldTable !== true) {
                return json(
                  {
                    statusCode: 409,
                    error: 'Conflict',
                    code: ErrorCodes.POS_TABLE_HELD_CONFIRM_RELEASE,
                    message: 'Bàn đang giữ sau thanh toán. Vui lòng xác nhận giải phóng bàn trước.',
                  },
                  409,
                );
              }
              if (!seatedOther && heldOther && body.releaseHeldTable === true) {
                holdStatusByOrderId.set(heldOther.orderId, 'RELEASED');
                holdReleasedAtByOrderId.set(heldOther.orderId, getNowIso());
              }
            }
            return route.fallback();
          }

          return route.fallback();
        }

        return route.fallback();
      });
    },
  };

  return controller;
}
