import { expect, test } from '@playwright/test';

import { MOCK_QR_TOKEN, setupMockApi } from './fixtures/api-mock';
import { auditPageLayout } from './utils/layout-assertions';

function buildBaseProduct(allowQuantity = true) {
  return {
    id: 1,
    categoryId: 1,
    categoryName: 'Mì Cay 7 Cấp Độ',
    name: 'Mì Sườn Sụn',
    subtitle: null,
    price: 45000,
    station: 'BEP_NAU',
    isAvailable: true,
    sortOrder: 1,
    imageUrl: null,
    comboItems: [],
    modifierGroups: [
      {
        id: 10,
        name: 'Cấp độ cay',
        isRequired: true,
        maxSelect: 1,
        isAutoSelect: false,
        allowSubstitution: false,
        allowQuantity: false,
        modifiers: [
          { id: 101, name: 'Cấp độ 1', extraPrice: 0, isDefaultChecked: true, isAvailable: true },
          { id: 102, name: 'Cấp độ 2', extraPrice: 0, isDefaultChecked: false, isAvailable: true },
        ],
      },
      {
        id: 40,
        name: 'Đồ ăn thêm',
        isRequired: false,
        maxSelect: 4,
        isAutoSelect: false,
        allowSubstitution: false,
        allowQuantity,
        modifiers: [
          { id: 401, name: 'Bò Mỹ (10k)', extraPrice: 10000, isDefaultChecked: false, isAvailable: true },
          { id: 402, name: 'Xúc xích (5k)', extraPrice: 5000, isDefaultChecked: false, isAvailable: true },
          { id: 403, name: 'Tôm viên (5k)', extraPrice: 5000, isDefaultChecked: false, isAvailable: true },
        ],
      },
    ],
  };
}

function setupQuantityE2ERoutes(
  page: Parameters<typeof setupMockApi>[0],
  options: { initialAllowQuantity?: boolean } = {},
) {
  let product = buildBaseProduct(options.initialAllowQuantity ?? true);
  const savedProductPayloads: Array<Record<string, unknown>> = [];
  const createdOrderPayloads: Array<Record<string, unknown>> = [];
  const qrSubmittedPayloads: Array<Record<string, unknown>> = [];

  let nextItemId = 9001;
  let activeOrder: Record<string, unknown> | null = null;
  let savedDraft: {
    id: string;
    orderType: 'DINE_IN' | 'TAKEAWAY' | null;
    tableId: number | null;
    items: Array<{
      productId: number;
      quantity: number;
      modifiers?: Array<{ groupId: number; modifierId: number; quantity?: number }>;
      itemNote?: string | null;
      isTakeaway?: boolean;
    }>;
    note: string | null;
    revision: number;
    tableName: string | null;
    createdAt: string;
    updatedAt: string;
  } | null = null;
  const modifierDetailsByItemId = new Map<number, Array<{ name: string; quantity: number }>>();

  const formatModLabel = (name: string, qty: number) => (qty > 1 ? `${name} x${qty}` : name);

  const resolveOrderItems = (
    rawItems: Array<{
      productId: number;
      quantity: number;
      modifiers?: Array<{ groupId: number; modifierId: number; quantity?: number }>;
      itemNote?: string | null;
      isTakeaway?: boolean;
    }>,
    batchNo: number,
  ) =>
    rawItems.map((raw) => {
      const resolvedMods = (raw.modifiers ?? []).map((sel) => {
        const mod = product.modifierGroups.flatMap((g) => g.modifiers).find((m) => m.id === sel.modifierId);
        const qty = Math.max(1, sel.quantity ?? 1);
        return {
          groupId: sel.groupId,
          modifierId: sel.modifierId,
          name: mod?.name ?? '',
          extraPrice: mod?.extraPrice ?? 0,
          quantity: qty,
        };
      });
      const modExtra = resolvedMods.reduce((s, m) => s + m.extraPrice * m.quantity, 0);
      const unitPrice = product.price + modExtra;
      const itemId = nextItemId++;
      modifierDetailsByItemId.set(
        itemId,
        resolvedMods.map((m) => ({ name: m.name, quantity: m.quantity })),
      );
      return {
        id: itemId,
        productId: product.id,
        categoryId: product.categoryId,
        name: product.name,
        quantity: raw.quantity,
        unitPrice,
        lineTotal: unitPrice * raw.quantity,
        modifiers: resolvedMods.map((m) => formatModLabel(m.name, m.quantity)),
        pricedModifiers: resolvedMods
          .filter((m) => m.extraPrice > 0)
          .map((m) => formatModLabel(m.name, m.quantity)),
        modifierSelections: resolvedMods.map((m) => ({
          groupId: m.groupId,
          modifierId: m.modifierId,
          ...(m.quantity > 1 ? { quantity: m.quantity } : {}),
        })),
        itemNote: raw.itemNote ?? null,
        batchNo,
        kitchenStatus: 'NEW',
        isTakeaway: Boolean(raw.isTakeaway),
      };
    });

  const install = async () => {
    await setupMockApi(page);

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
            'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
            'access-control-allow-headers':
              route.request().headers()['access-control-request-headers'] ?? 'content-type, authorization',
          },
          body: JSON.stringify(data),
        });

      if (pathname.endsWith('/menu/categories')) {
        return json([
          {
            id: 1,
            category: 'MENU_CATEGORY',
            name: 'Mì Cay 7 Cấp Độ',
            normalizedName: 'mi cay 7 cap do',
            isActive: true,
            metadata: { code: 'MI_CAY', defaultStation: 'BEP_NAU', sortOrder: 1 },
          },
        ]);
      }

      if (pathname.endsWith('/menu/products/1') && method === 'PUT') {
        const body = route.request().postDataJSON() as Record<string, unknown>;
        savedProductPayloads.push(body);
        const groups = Array.isArray(body.modifierGroups)
          ? (body.modifierGroups as Array<Record<string, unknown>>)
          : [];
        product = {
          ...product,
          modifierGroups: product.modifierGroups.map((g, gIdx) => {
            const nextGroup = groups[gIdx];
            if (!nextGroup) return g;
            return {
              ...g,
              maxSelect: Number(nextGroup.maxSelect ?? g.maxSelect),
              allowQuantity: Boolean(nextGroup.allowQuantity),
              isAutoSelect: Boolean(nextGroup.isAutoSelect),
              allowSubstitution: Boolean(nextGroup.allowSubstitution),
            };
          }),
        };
        return json(product);
      }

      if (pathname.endsWith('/menu/products') || pathname.endsWith('/pos/menu')) {
        return json([product]);
      }

      if (pathname.endsWith('/pos/tables')) {
        return json({
          tables: [
            {
              id: 1,
              name: 'Bàn 01',
              qrToken: MOCK_QR_TOKEN,
              status: activeOrder ? 'OCCUPIED' : 'AVAILABLE',
              activeOrderId: activeOrder ? (activeOrder.orderId as number) : null,
              activeOrder: activeOrder
                ? {
                    orderId: activeOrder.orderId,
                    orderCode: activeOrder.orderCode,
                    orderType: 'DINE_IN',
                    tableId: 1,
                    tableLabel: 'Bàn 01',
                    takeawayNumber: null,
                    status: activeOrder.status,
                    subtotalAmount: activeOrder.subtotalAmount,
                    discountAmount: 0,
                    totalAmount: activeOrder.totalAmount,
                    createdAt: activeOrder.createdAt,
                  }
                : null,
            },
            {
              id: 2,
              name: 'Bàn 02',
              qrToken: 'c'.repeat(64),
              status: 'AVAILABLE',
              activeOrderId: null,
              activeOrder: null,
            },
          ],
          takeaways: [],
          takeawayQrToken: 'b'.repeat(64),
        });
      }

      if (pathname.endsWith('/pos/drafts') && method === 'GET') {
        return json({ drafts: savedDraft ? [savedDraft] : [] });
      }

      if (pathname.endsWith('/pos/drafts') && method === 'POST') {
        const body = route.request().postDataJSON() as {
          orderType: 'DINE_IN' | 'TAKEAWAY' | null;
          tableId: number | null;
          items: Array<{
            productId: number;
            quantity: number;
            modifiers?: Array<{ groupId: number; modifierId: number; quantity?: number }>;
            itemNote?: string | null;
            isTakeaway?: boolean;
          }>;
          note: string | null;
        };
        savedDraft = {
          id: 'draft-qty-1',
          orderType: body.orderType,
          tableId: body.tableId,
          items: body.items ?? [],
          note: body.note ?? null,
          revision: 1,
          tableName: body.tableId === 1 ? 'Bàn 01' : body.tableId === 2 ? 'Bàn 02' : null,
          createdAt: '2026-12-05T14:00:00.000Z',
          updatedAt: '2026-12-05T14:00:00.000Z',
        };
        return json(savedDraft, 201);
      }

      if (/\/pos\/drafts\/[^/]+$/.test(pathname) && method === 'PUT' && savedDraft) {
        const body = route.request().postDataJSON() as typeof savedDraft;
        savedDraft = {
          ...savedDraft,
          orderType: body.orderType,
          tableId: body.tableId,
          items: body.items ?? [],
          note: body.note ?? null,
          revision: savedDraft.revision + 1,
          updatedAt: '2026-12-05T14:00:01.000Z',
        };
        return json(savedDraft);
      }

      if (/\/pos\/drafts\/[^/]+\/submit$/.test(pathname) && method === 'POST' && savedDraft) {
        createdOrderPayloads.push({ items: savedDraft.items, orderType: savedDraft.orderType });
        const items = resolveOrderItems(savedDraft.items, 1);
        const total = items.reduce((s, it) => s + it.lineTotal, 0);
        const tableId = savedDraft.tableId;
        const orderType = savedDraft.orderType ?? 'DINE_IN';
        savedDraft = null;
        activeOrder = {
          orderId: 707,
          orderCode: 'HD-20261205-0707',
          orderType,
          orderSource: 'POS_COUNTER',
          tableId,
          tableLabel: tableId === 1 ? 'Bàn 01' : 'Bàn 02',
          takeawayNumber: null,
          takeawayLabelFormat: null,
          status: 'SERVING',
          paymentMethod: null,
          cashAmount: 0,
          transferAmount: 0,
          subtotalAmount: total,
          discountAmount: 0,
          totalAmount: total,
          note: null,
          createdAt: '2026-12-05T14:00:00.000Z',
          openedAt: '2026-12-05T14:00:00.000Z',
          paidAt: null,
          tableTransferLogs: [],
          items,
        };
        return json({
          draftId: 'draft-qty-1',
          order: {
            orderId: 707,
            orderCode: 'HD-20261205-0707',
            orderType,
            tableId,
            takeawayNumber: null,
            tableLabel: tableId === 1 ? 'Bàn 01' : 'Bàn 02',
            status: 'SERVING',
            subtotalAmount: total,
            discountAmount: 0,
            totalAmount: total,
          },
          idempotentReplay: false,
        });
      }

      if (pathname.endsWith('/pos/orders') && method === 'POST') {
        const body = route.request().postDataJSON() as {
          orderType: string;
          tableId: number | null;
          items: Array<{
            productId: number;
            quantity: number;
            modifiers?: Array<{ groupId: number; modifierId: number; quantity?: number }>;
            itemNote?: string | null;
            isTakeaway?: boolean;
          }>;
        };
        createdOrderPayloads.push(body as unknown as Record<string, unknown>);
        const items = resolveOrderItems(body.items, 1);
        const total = items.reduce((s, it) => s + it.lineTotal, 0);
        activeOrder = {
          orderId: 707,
          orderCode: 'HD-20261205-0707',
          orderType: body.orderType,
          orderSource: 'POS_COUNTER',
          tableId: body.tableId,
          tableLabel: 'Bàn 01',
          takeawayNumber: null,
          takeawayLabelFormat: null,
          status: 'SERVING',
          paymentMethod: null,
          cashAmount: 0,
          transferAmount: 0,
          subtotalAmount: total,
          discountAmount: 0,
          totalAmount: total,
          note: null,
          createdAt: '2026-12-05T14:00:00.000Z',
          openedAt: '2026-12-05T14:00:00.000Z',
          paidAt: null,
          tableTransferLogs: [],
          items,
        };
        return json(
          {
            orderId: 707,
            orderCode: 'HD-20261205-0707',
            orderType: 'DINE_IN',
            tableId: 1,
            takeawayNumber: null,
            tableLabel: 'Bàn 01',
            status: 'SERVING',
            subtotalAmount: total,
            discountAmount: 0,
            totalAmount: total,
          },
          201,
        );
      }

      if (pathname.endsWith('/pos/orders/707') && method === 'GET' && activeOrder) {
        return json(activeOrder);
      }

      if (pathname.endsWith('/pos/orders/707/split-kitchen') && method === 'POST' && activeOrder) {
        const orderItems = activeOrder.items as Array<Record<string, unknown>>;
        const newItems = orderItems.filter((it) => it.kitchenStatus === 'NEW');
        activeOrder = {
          ...activeOrder,
          items: orderItems.map((it) => (it.kitchenStatus === 'NEW' ? { ...it, kitchenStatus: 'PRINTED' } : it)),
        };
        return json({
          batchNo: 1,
          tickets: [
            {
              station: 'BEP_NAU',
              stationTitle: 'BẾP NẤU (MÌ CAY)',
              logoType: 'CHEF_HAT_NOODLE',
              batchNo: 1,
              batchLabel: 'Lượt 1',
              items: newItems.map((it) => ({
                name: it.name,
                qty: it.quantity,
                modifiers: it.modifiers,
                modifierDetails: modifierDetailsByItemId.get(Number(it.id)) ?? [],
                note: it.itemNote ?? '',
                isTakeaway: Boolean(it.isTakeaway),
              })),
            },
          ],
          message: 'Đã tách bếp lượt 1',
        });
      }

      if (pathname.endsWith('/pos/orders/707/provisional-bill') && method === 'POST' && activeOrder) {
        const orderItems = activeOrder.items as Array<Record<string, unknown>>;
        return json({
          orderId: 707,
          openedAt: activeOrder.openedAt,
          orderCode: activeOrder.orderCode,
          orderType: 'DINE_IN',
          tableId: 1,
          takeawayNumber: null,
          subtotalAmount: activeOrder.subtotalAmount,
          discountAmount: 0,
          totalAmount: activeOrder.totalAmount,
          status: 'SERVING',
          vietQrPayload: 'data:image/png;base64,ZmFrZQ==',
          paymentAccount: {
            id: 1,
            label: 'BIDV',
            bankName: 'BIDV',
            bankCode: 'BIDV',
            accountNo: '8878564012',
            accountName: 'QUAN MI CAY',
          },
          items: orderItems.map((it) => ({
            name: it.name,
            quantity: it.quantity,
            unitPrice: it.unitPrice,
            lineTotal: it.lineTotal,
            modifiers: it.modifiers,
            pricedModifiers: it.pricedModifiers,
            note: it.itemNote ?? null,
            isTakeaway: Boolean(it.isTakeaway),
          })),
        });
      }

      if (pathname.endsWith('/pos/orders/707/checkout') && method === 'POST' && activeOrder) {
        activeOrder = { ...activeOrder, status: 'PAID', paymentMethod: 'CASH', paidAt: '2026-12-05T14:15:00.000Z' };
        return json({
          orderId: 707,
          status: 'PAID',
          paidAt: '2026-12-05T14:15:00.000Z',
        });
      }

      if (pathname.endsWith('/public/menu')) {
        return json({
          orderMode: 'DINE_IN',
          table: {
            tableId: 1,
            tableName: 'Bàn 01',
            status: activeOrder ? 'SERVING' : 'AVAILABLE',
            activeOrderId: activeOrder ? 707 : null,
          },
          categories: [{ id: 1, code: 'MI_CAY', name: 'Mì Cay 7 Cấp Độ', sortOrder: 1 }],
          activeOrder: activeOrder
            ? {
                orderId: 707,
                orderCode: 'HD-20261205-0707',
                tableLabel: 'Bàn 01',
                status: 'SERVING',
                totalAmount: activeOrder.totalAmount,
                createdAt: '2026-12-05T14:00:00.000Z',
                items: (activeOrder.items as Array<Record<string, unknown>>).map((it) => ({
                  id: it.id,
                  productId: it.productId,
                  productName: it.name,
                  quantity: it.quantity,
                  unitPrice: it.unitPrice,
                  lineTotal: it.lineTotal,
                  modifiers: (modifierDetailsByItemId.get(Number(it.id)) ?? []).map((m, idx) => ({
                    groupId: 40,
                    modifierId: 401 + idx,
                    name: m.name,
                    extraPrice: m.name.includes('10k') ? 10000 : m.name.includes('5k') ? 5000 : 0,
                    ...(m.quantity > 1 ? { quantity: m.quantity } : {}),
                  })),
                  itemNote: null,
                  batchNo: 1,
                  kitchenStatus: 'NEW',
                  isTakeaway: false,
                  createdAt: '2026-12-05T14:00:00.000Z',
                })),
              }
            : null,
          products: [product],
          updatedAt: '2026-12-05T14:00:00.000Z',
        });
      }

      if (pathname.endsWith('/public/orders/qr') && method === 'POST') {
        const body = route.request().postDataJSON() as {
          items: Array<{
            productId: number;
            quantity: number;
            modifiers?: Array<{ groupId: number; modifierId: number; quantity?: number }>;
            itemNote?: string | null;
          }>;
        };
        qrSubmittedPayloads.push(body as unknown as Record<string, unknown>);
        const items = resolveOrderItems(body.items, 1);
        const total = items.reduce((s, it) => s + it.lineTotal, 0);
        activeOrder = {
          orderId: 707,
          orderCode: 'HD-20261205-0707',
          orderType: 'DINE_IN',
          tableId: 1,
          tableLabel: 'Bàn 01',
          status: 'PENDING',
          subtotalAmount: total,
          discountAmount: 0,
          totalAmount: total,
          items,
        };
        return json(
          {
            orderId: 707,
            activeOrderId: 707,
            orderCode: 'HD-20261205-0707',
            currentTableLabel: 'Bàn 01',
            status: 'PENDING',
            batchNo: 1,
            totalAmount: total,
          },
          201,
        );
      }

      return route.fallback();
    });
  };

  return { install, savedProductPayloads, createdOrderPayloads, qrSubmittedPayloads };
}

test.describe('Modifier Quantity Selection + Smart Kitchen Slip SL (QR, Menu Admin, POS, Prints)', () => {
  test('configures allowQuantity in /menu, orders in /pos & /pos/touch, prints kitchen SL (blank / x2 / xN/món), and prints receipts', async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, 'Menu Admin & POS Desktop/Touch flow runs on desktop/tablet viewports');
    await page.setViewportSize({ width: 1366, height: 768 });

    const mock = setupQuantityE2ERoutes(page, { initialAllowQuantity: false });
    await mock.install();

    // 1. /menu: enable allowQuantity on group index 1 ("Đồ ăn thêm") and save
    await page.goto('/menu', { waitUntil: 'domcontentloaded' });
    await page.getByTestId('edit-product-btn-1').click();
    await expect(page.getByTestId('product-form-drawer')).toBeVisible();

    const allowQtyBox = page.getByTestId('modifier-group-allow-quantity-1');
    await expect(allowQtyBox).not.toBeChecked();
    await allowQtyBox.check();
    await expect(allowQtyBox).toBeChecked();

    await page.getByTestId('save-product-submit-btn').click();
    await expect.poll(() => mock.savedProductPayloads.length).toBe(1);
    const savedGroups = mock.savedProductPayloads[0]!.modifierGroups as Array<Record<string, unknown>>;
    expect(savedGroups[1]).toMatchObject({ name: 'Đồ ăn thêm', allowQuantity: true, maxSelect: 4 });

    // 2. /pos: order item 1 (qty=1, Bò Mỹ x1 + Xúc xích x2) & item 2 (qty=2, Xúc xích x3)
    await page.goto('/pos', { waitUntil: 'domcontentloaded' });
    await page.getByTestId('table-card-1').click();

    await page.getByTestId('pos-menu-product-1').click();
    await expect(page.getByTestId('pos-modifier-modal')).toBeVisible();
    await page.getByTestId('pos-mod-option-401').click();
    await page.getByTestId('pos-mod-option-402').click();
    await page.getByTestId('pos-mod-qty-inc-402').click();
    await expect(page.getByTestId('pos-mod-qty-value-402')).toHaveText('2');
    await expect(page.getByTestId('pos-mod-group-count-40')).toHaveText('Đã chọn 3/4');
    await page.getByTestId('pos-confirm-modifier-btn').click();

    await expect(page.getByTestId('draft-item-0')).toContainText('Bò Mỹ (10k)');
    await expect(page.getByTestId('draft-item-0')).toContainText('Xúc xích (5k) x2');

    // Verify edit-draft round-trip preserves topping quantity = 2
    await page.getByTestId('edit-draft-item-0').click();
    await expect(page.getByTestId('pos-mod-qty-value-402')).toHaveText('2');
    await page.getByTestId('pos-confirm-modifier-btn').click();

    // Add item 2: qty=2 bowls, Xúc xích x3
    await page.getByTestId('pos-menu-product-1').click();
    await page.getByTestId('pos-mod-option-402').click();
    await page.getByTestId('pos-mod-qty-inc-402').click();
    await page.getByTestId('pos-mod-qty-inc-402').click();
    await page.getByRole('button', { name: 'Tăng số lượng', exact: true }).click();
    await page.getByTestId('pos-confirm-modifier-btn').click();

    await expect(page.getByTestId('draft-item-1')).toContainText('Xúc xích (5k) x3');

    await page.getByTestId('pos-submit-new-order-btn').click();
    await expect.poll(() => mock.createdOrderPayloads.length).toBe(1);

    // 3. Kitchen Split Slip: verify SL blank (qty=1), "x2" (parent qty=1), and "x3/món" (parent qty=2)
    await page.getByTestId('btn-split-kitchen').click();
    const printContainer = page.locator('#thermal-print-container');
    await expect(printContainer.getByTestId('kitchen-topping-row-0-0')).toContainText('+ Bò Mỹ (10k)');
    await expect(printContainer.getByTestId('kitchen-topping-qty-0-0')).toHaveCount(0);
    await expect(printContainer.getByTestId('kitchen-topping-row-0-1')).toContainText('+ Xúc xích (5k)');
    await expect(printContainer.getByTestId('kitchen-topping-qty-0-1')).toHaveText('x2');
    await expect(printContainer.getByTestId('kitchen-topping-row-1-0')).toContainText('+ Xúc xích (5k)');
    await expect(printContainer.getByTestId('kitchen-topping-qty-1-0')).toHaveText('x3/món');

    // 4. Provisional VietQR Slip: verify + Xúc xích (5k) x2 / x3 and NEVER x1
    await page.getByTestId('btn-provisional-bill').click();
    await page.getByTestId('provisional-option-all').click();
    const provTable = printContainer.getByTestId('provisional-items-table');
    await expect(provTable).toContainText('+ Bò Mỹ (10k)');
    await expect(provTable).toContainText('+ Xúc xích (5k) x2');
    await expect(provTable).toContainText('+ Xúc xích (5k) x3');
    expect(await provTable.innerText()).not.toContain('x1');

    // 5. Checkout Official Receipt: verify + Xúc xích (5k) x2 / x3 and NEVER x1
    await page.getByTestId('btn-checkout').click();
    await page.getByTestId('checkout-option-all').click();
    await page.getByTestId('checkout-confirm-print-btn').click();
    const officialTable = printContainer.getByTestId('official-items-table');
    await expect(officialTable).toContainText('+ Bò Mỹ (10k)');
    await expect(officialTable).toContainText('+ Xúc xích (5k) x2');
    await expect(officialTable).toContainText('+ Xúc xích (5k) x3');
    expect(await officialTable.innerText()).not.toContain('x1');

    // 6. Quick smoke on /pos/touch mode with inline quantity stepper
    await page.goto('/pos/touch', { waitUntil: 'domcontentloaded' });
    await page.getByTestId('touch-table-card-2').click();
    await page.getByTestId('touch-product-1').click();
    await page.getByTestId('pos-mod-option-402').click();
    await page.getByTestId('pos-mod-qty-inc-402').click();
    await expect(page.getByTestId('pos-mod-qty-value-402')).toHaveText('2');
    const modalViolations = await auditPageLayout(page);
    const overflowViolations = modalViolations.filter(
      (v) => v.rule === 'HORIZONTAL_OVERFLOW' || v.rule === 'DIALOG_OUT_OF_VIEWPORT',
    );
    expect(overflowViolations).toEqual([]);
  });

  test('selects topping quantities on Customer QR /q/:token across desktop & mobile WebKit with cumulative cap & separate lines', async ({
    page,
  }) => {
    const mock = setupQuantityE2ERoutes(page, { initialAllowQuantity: true });
    await mock.install();

    await page.goto(`/q/${MOCK_QR_TOKEN}`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('qr-table-header')).toContainText('Bàn 01');

    // Line 1: Bò Mỹ x1 + Xúc xích x3 (reaches cap 4/4)
    await page.getByTestId('qr-product-card-1').click();
    await expect(page.getByTestId('modifier-selector-sheet')).toBeVisible();
    await page.getByTestId('modifier-option-401').click();
    await page.getByTestId('modifier-option-402').click();
    await page.getByTestId('modifier-qty-inc-402').click();
    await page.getByTestId('modifier-qty-inc-402').click();

    await expect(page.getByTestId('modifier-group-count-40')).toHaveText('Đã chọn 4/4');
    await expect(page.getByTestId('modifier-qty-inc-401')).toBeDisabled();
    await expect(page.getByTestId('modifier-qty-inc-402')).toBeDisabled();
    await expect(page.getByTestId('modifier-option-403')).toBeDisabled();
    await expect(page.getByTestId('confirm-modifier-btn')).toContainText('70.000');

    const sheetViolations = await auditPageLayout(page);
    const criticalSheetIssues = sheetViolations.filter(
      (v) => v.rule === 'HORIZONTAL_OVERFLOW' || v.rule === 'DIALOG_OUT_OF_VIEWPORT',
    );
    expect(criticalSheetIssues).toEqual([]);

    await page.getByTestId('confirm-modifier-btn').click();

    // Line 2: same dish with Xúc xích x1 -> MUST stay on separate cart line
    await page.getByTestId('qr-product-card-1').click();
    await page.getByTestId('modifier-option-402').click();
    await page.getByTestId('confirm-modifier-btn').click();

    await page.getByRole('button', { name: /Giỏ hàng/i }).click();
    const cartSheet = page.getByRole('dialog');
    await expect(cartSheet).toContainText('Xúc xích (5k) x3');
    await expect(cartSheet).toContainText('Bò Mỹ (10k)');
    expect(await cartSheet.innerText()).not.toContain('x1');

    await page.getByTestId('qr-cart-submit-btn').click();
    await expect.poll(() => mock.qrSubmittedPayloads.length).toBe(1);
    const submittedItems = mock.qrSubmittedPayloads[0]!.items as Array<Record<string, unknown>>;
    expect(submittedItems).toHaveLength(2);
    expect(submittedItems[0]!.modifiers).toEqual(
      expect.arrayContaining([
        { groupId: 40, modifierId: 401 },
        { groupId: 40, modifierId: 402, quantity: 3 },
      ]),
    );
    expect(submittedItems[1]!.modifiers).toEqual(
      expect.arrayContaining([{ groupId: 40, modifierId: 402 }]),
    );
  });
});
