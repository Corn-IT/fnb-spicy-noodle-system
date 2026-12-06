import { DEFAULT_STORE_SETTINGS } from '@fnb/shared';
import { expect, test, type Page } from '@playwright/test';

import { MOCK_QR_TOKEN, setupMockApi } from './fixtures/api-mock';
import { auditPageLayout } from './utils/layout-assertions';

const TAKEAWAY_QR_TOKEN = 'b'.repeat(64);

function buildNoodleMenuProducts() {
  return [
    {
      id: 1,
      categoryId: 1,
      categoryName: 'Mì Cay 7 Cấp Độ',
      name: 'Mì Cay Hải Sản',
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
          name: 'Kích cỡ tô',
          isRequired: true,
          maxSelect: 1,
          isAutoSelect: false,
          allowSubstitution: false,
          allowQuantity: false,
          modifiers: [
            { id: 101, name: 'Size M', extraPrice: 0, isDefaultChecked: true, isAvailable: true },
            { id: 103, name: 'Size Vừa', extraPrice: 5000, isDefaultChecked: false, isAvailable: true },
            { id: 102, name: 'Size L', extraPrice: 10000, isDefaultChecked: false, isAvailable: true },
          ],
        },
        {
          id: 40,
          name: 'Đồ ăn gọi thêm',
          isRequired: false,
          maxSelect: 5,
          isAutoSelect: false,
          allowSubstitution: false,
          allowQuantity: true,
          modifiers: [
            { id: 401, name: 'Nấm kim châm', extraPrice: 10000, isDefaultChecked: false, isAvailable: true },
            { id: 402, name: 'Xúc xích', extraPrice: 12000, isDefaultChecked: false, isAvailable: true },
            { id: 404, name: 'Tôm (10k)', extraPrice: 10000, isDefaultChecked: false, isAvailable: true },
            { id: 405, name: 'Trứng (5k)', extraPrice: 5000, isDefaultChecked: false, isAvailable: true },
            { id: 403, name: 'Thịt bò Mỹ', extraPrice: 25000, isDefaultChecked: false, isAvailable: false },
          ],
        },
      ],
    },
    {
      id: 2,
      categoryId: 1,
      categoryName: 'Lẩu & Combo',
      name: 'Lẩu Thái 1-2 Người',
      subtitle: 'Kèm rau và bún',
      price: 199000,
      station: 'BEP_NAU',
      isAvailable: true,
      sortOrder: 2,
      imageUrl: null,
      comboItems: [],
      modifierGroups: [
        {
          id: 20,
          name: 'Gọi thêm Lẩu',
          isRequired: false,
          maxSelect: 5,
          isAutoSelect: false,
          allowSubstitution: false,
          allowQuantity: true,
          modifiers: [
            { id: 201, name: 'Rau/Đậu', extraPrice: 40000, isDefaultChecked: false, isAvailable: true },
            { id: 202, name: 'Kim chi/Nấm', extraPrice: 35000, isDefaultChecked: false, isAvailable: true },
          ],
        },
      ],
    },
    {
      id: 3,
      categoryId: 2,
      categoryName: 'Bánh Mì Chảo',
      name: 'Bánh Mì Chảo Đặc Biệt',
      subtitle: 'Đầy đủ pate trứng xúc xích',
      price: 55000,
      station: 'BEP_CHIEN',
      isAvailable: true,
      sortOrder: 3,
      imageUrl: null,
      comboItems: [],
      modifierGroups: [
        {
          id: 30,
          name: 'Đồ ăn gọi thêm',
          isRequired: false,
          maxSelect: 5,
          isAutoSelect: false,
          allowSubstitution: false,
          allowQuantity: true,
          modifiers: [
            { id: 301, name: 'Pate', extraPrice: 12000, isDefaultChecked: false, isAvailable: true },
          ],
        },
      ],
    },
    {
      id: 4,
      categoryId: 2,
      categoryName: 'Trà Sữa',
      name: 'Hồng Trà Sữa Trân Châu',
      subtitle: 'Size M tiêu chuẩn',
      price: 30000,
      station: 'PHA_CHE',
      isAvailable: true,
      sortOrder: 4,
      imageUrl: null,
      comboItems: [],
      modifierGroups: [
        {
          id: 40,
          name: 'Cỡ ly',
          isRequired: true,
          maxSelect: 1,
          isAutoSelect: false,
          allowSubstitution: false,
          allowQuantity: false,
          modifiers: [
            { id: 4001, name: 'Ly M', extraPrice: 0, isDefaultChecked: true, isAvailable: true },
            { id: 4002, name: 'Ly XL', extraPrice: 8000, isDefaultChecked: false, isAvailable: true },
          ],
        },
        {
          id: 41,
          name: 'Topping pha chế',
          isRequired: false,
          maxSelect: 4,
          isAutoSelect: false,
          allowSubstitution: false,
          allowQuantity: true,
          modifiers: [
            { id: 4101, name: 'Trân châu trắng (5k)', extraPrice: 5000, isDefaultChecked: false, isAvailable: true },
            { id: 4103, name: 'Trân châu đường đen (8k)', extraPrice: 8000, isDefaultChecked: false, isAvailable: true },
            { id: 4102, name: 'Kem cheese (10k)', extraPrice: 10000, isDefaultChecked: false, isAvailable: true },
          ],
        },
      ],
    },
    {
      id: 99,
      categoryId: 2,
      categoryName: 'Topping gọi thêm',
      name: 'Topping Nấm kim châm',
      subtitle: 'Gọi thêm ngoài tô',
      price: 10000,
      station: 'BEP_NAU',
      isAvailable: true,
      sortOrder: 5,
      imageUrl: null,
      comboItems: [],
      modifierGroups: [],
    },
    {
      id: 5,
      categoryId: 3,
      categoryName: 'Đồ Ăn Vặt',
      name: 'Khoai Tây Chiên',
      subtitle: null,
      price: 30000,
      station: 'BEP_CHIEN',
      isAvailable: true,
      sortOrder: 6,
      imageUrl: null,
      comboItems: [],
      modifierGroups: [],
    },
    {
      id: 6,
      categoryId: 4,
      categoryName: 'Nước Ngọt - Bia - Rượu',
      name: 'Coca Cola',
      subtitle: null,
      price: 15000,
      station: 'PHA_CHE',
      isAvailable: true,
      sortOrder: 7,
      imageUrl: null,
      comboItems: [],
      modifierGroups: [],
    },
  ];
}

function setupNoteGuardE2ERoutes(
  page: Page,
  options: {
    storeSettingsOverride?: Record<string, unknown>;
    forceQrSubmit422?: boolean;
    forceQrSubmit422Once?: boolean;
    initialActivePosOrder?: Record<string, unknown> | null;
  } = {},
) {
  const products = buildNoodleMenuProducts();
  const qrSubmittedPayloads: Array<Record<string, unknown>> = [];
  const savedSettingsPayloads: Array<Record<string, unknown>> = [];
  let remainingForced422 = options.forceQrSubmit422Once ? 1 : 0;
  let activeOrder: Record<string, unknown> | null = options.initialActivePosOrder ?? null;
  let currentSettings: Record<string, unknown> = {
    ...DEFAULT_STORE_SETTINGS,
    updatedAt: '2026-12-06T00:00:00.000Z',
    assets: { logo: null, favicon: null, qrLogo: null },
    qrMessages: {},
    ...(options.storeSettingsOverride ?? {}),
  };

  const install = async () => {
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
            'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
            'access-control-allow-headers':
              route.request().headers()['access-control-request-headers'] ?? 'content-type, authorization',
          },
          body: JSON.stringify(data),
        });

      if (
        (pathname.endsWith('/settings') ||
          pathname.endsWith('/settings/public') ||
          pathname.endsWith('/public/store-settings')) &&
        method === 'GET'
      ) {
        return json(currentSettings);
      }

      if (pathname.endsWith('/settings') && method === 'PUT') {
        const body = route.request().postDataJSON() as Record<string, unknown>;
        savedSettingsPayloads.push(body);
        currentSettings = {
          ...currentSettings,
          ...body,
          updatedAt: new Date().toISOString(),
        };
        return json(currentSettings);
      }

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
          {
            id: 2,
            category: 'MENU_CATEGORY',
            name: 'Topping gọi thêm',
            normalizedName: 'topping goi them',
            isActive: true,
            metadata: { code: 'TOPPING', defaultStation: 'BEP_NAU', sortOrder: 2 },
          },
          {
            id: 3,
            category: 'MENU_CATEGORY',
            name: 'Đồ Ăn Vặt',
            normalizedName: 'do an vat',
            isActive: true,
            metadata: { code: 'AN_VAT', defaultStation: 'BEP_CHIEN', sortOrder: 3 },
          },
          {
            id: 4,
            category: 'MENU_CATEGORY',
            name: 'Nước Ngọt - Bia - Rượu',
            normalizedName: 'nuoc ngot - bia - ruou',
            isActive: true,
            metadata: { code: 'NUOC_NGOT', defaultStation: 'PHA_CHE', sortOrder: 4 },
          },
        ]);
      }

      if (pathname.endsWith('/menu/products') || pathname.endsWith('/pos/menu')) {
        return json(products);
      }

      if (pathname.endsWith('/public/menu')) {
        const token = url.searchParams.get('token');
        const isTakeaway = token === TAKEAWAY_QR_TOKEN;
        return json({
          orderMode: isTakeaway ? 'TAKEAWAY' : 'DINE_IN',
          table: isTakeaway
            ? { tableId: null, tableName: 'Mang về', status: 'AVAILABLE', activeOrderId: null }
            : {
                tableId: 1,
                tableName: 'Bàn 01',
                status: activeOrder ? 'OCCUPIED' : 'AVAILABLE',
                activeOrderId: activeOrder ? 707 : null,
              },
          categories: [
            { id: 1, code: 'MI_CAY', name: 'Mì Cay 7 Cấp Độ', sortOrder: 1 },
            { id: 2, code: 'TOPPING', name: 'Topping gọi thêm', sortOrder: 2 },
            { id: 3, code: 'AN_VAT', name: 'Đồ Ăn Vặt', sortOrder: 3 },
            { id: 4, code: 'NUOC_NGOT', name: 'Nước Ngọt - Bia - Rượu', sortOrder: 4 },
          ],
          activeOrder: activeOrder
            ? {
                orderId: 707,
                orderCode: 'HD-20261206-0707',
                tableLabel: isTakeaway ? 'Mang về' : 'Bàn 01',
                status: 'PENDING',
                totalAmount: activeOrder.totalAmount,
                createdAt: '2026-12-06T00:00:00.000Z',
                items: [],
              }
            : null,
          products,
          updatedAt: '2026-12-06T00:00:00.000Z',
        });
      }

      if (pathname.endsWith('/public/orders/qr') && method === 'POST') {
        if (options.forceQrSubmit422 || remainingForced422 > 0) {
          if (remainingForced422 > 0) {
            remainingForced422 -= 1;
          }
          return json(
            {
              statusCode: 422,
              code: 'QR_NOTE_CONTAINS_PAID_MODIFIER',
              message:
                'Ghi chú của món "Mì Cay Hải Sản" có yêu cầu gọi thêm "Nấm kim châm" (+10.000đ). Vui lòng chọn trực tiếp ở mục Tuỳ chọn.',
              details: {
                items: [
                  {
                    itemIndex: 0,
                    modifierId: 401,
                    modifierName: 'Nấm kim châm',
                    itemName: 'Mì Cay Hải Sản',
                    matchedPhrase: 'nấm',
                    extraPrice: 10000,
                  },
                ],
              },
            },
            422,
          );
        }
        const body = route.request().postDataJSON() as Record<string, unknown>;
        qrSubmittedPayloads.push(body);
        const isTakeaway = body.qrToken === TAKEAWAY_QR_TOKEN;
        activeOrder = {
          orderId: 707,
          orderCode: 'HD-20261206-0707',
          orderType: isTakeaway ? 'TAKEAWAY' : 'DINE_IN',
          orderSource: 'QR_CODE',
          tableId: isTakeaway ? null : 1,
          tableLabel: isTakeaway ? 'Mang về #01' : 'Bàn 01',
          takeawayNumber: isTakeaway ? 1 : null,
          takeawayLabelFormat: isTakeaway ? 'NUMBER' : null,
          status: 'PENDING',
          paymentMethod: null,
          cashAmount: 0,
          transferAmount: 0,
          subtotalAmount: 65000,
          discountAmount: 0,
          totalAmount: 65000,
          note: (body.note as string | undefined) ?? null,
          createdAt: '2026-12-06T00:00:00.000Z',
          openedAt: '2026-12-06T00:00:00.000Z',
          paidAt: null,
          tableTransferLogs: [],
          items: [],
        };
        return json(
          {
            orderId: 707,
            activeOrderId: 707,
            orderCode: 'HD-20261206-0707',
            currentTableLabel: isTakeaway ? 'Mang về #01' : 'Bàn 01',
            status: 'PENDING',
            batchNo: 1,
            totalAmount: 65000,
            guestSessionToken: 'guest-session-1',
          },
          201,
        );
      }

      if (pathname.endsWith('/pos/tables')) {
        return json({
          tables: [
            {
              id: 1,
              name: 'Bàn 01',
              qrToken: MOCK_QR_TOKEN,
              status: activeOrder ? 'PENDING' : 'AVAILABLE',
              activeOrderId: activeOrder ? 707 : null,
              activeOrder: activeOrder
                ? {
                    orderId: 707,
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
          ],
          takeaways: [],
          takeawayQrToken: TAKEAWAY_QR_TOKEN,
        });
      }

      if (pathname.endsWith('/pos/orders/707') && method === 'GET' && activeOrder) {
        return json(activeOrder);
      }

      return route.fallback();
    });
  };

  return { install, qrSubmittedPayloads, savedSettingsPayloads };
}

test.describe('QR Note Guard & POS Cashier Review Flags (Mock E2E)', () => {
  test.beforeEach(() => {
    test.setTimeout(60_000);
  });

  test('auto-selects paid add-ons live on QR dine-in preserving verbatim note, blocks manual uncheck, and passes layout audit', async ({
    page,
  }) => {
    const mock = setupNoteGuardE2ERoutes(page);
    await mock.install();

    await page.goto(`/q/${MOCK_QR_TOKEN}`, { waitUntil: 'load', timeout: 30_000 });
    await page.getByTestId('qr-product-card-1').waitFor({ state: 'visible', timeout: 25_000 });
    await page.getByTestId('qr-product-card-1').click();
    await expect(page.getByTestId('modifier-selector-sheet')).toBeVisible();

    const noteInput = page.getByTestId('modifier-note-input');
    // Comma-list + short keyword "nấm" auto-selects Tôm (10k), Trứng (5k), and Nấm kim châm (10k) -> 80.000 đ
    await noteInput.fill('Không hành lá, lấy thêm tôm, trứng, nấm');
    await expect(page.getByTestId('qr-note-guard-auto-selected-card')).toBeVisible();
    await expect(page.getByTestId('qr-note-guard-auto-selected-card')).toContainText('Nấm kim châm');
    await expect(page.getByTestId('qr-note-guard-blocking-card')).toHaveCount(0);
    await expect(noteInput).toHaveValue('Không hành lá, lấy thêm tôm, trứng, nấm');
    await expect(page.getByTestId('confirm-modifier-btn')).toBeEnabled();
    await expect(page.getByTestId('confirm-modifier-btn')).toContainText('80.000');

    await page
      .getByTestId('modifier-selector-sheet')
      .evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
    const autoViolations = await auditPageLayout(page, { includeExtendedRules: true });
    expect(
      autoViolations.filter(
        (v) =>
          v.rule === 'HORIZONTAL_OVERFLOW' ||
          v.rule === 'DIALOG_OUT_OF_VIEWPORT' ||
          v.rule === 'CHILD_OVERFLOWS_CONTAINER' ||
          v.rule === 'SIBLING_ELEMENT_OVERLAP',
      ),
    ).toEqual([]);

    // Unchecking Nấm manually shows amber warning card & disables Confirm until re-selected
    await page.getByTestId('qr-note-guard-auto-undo-btn').last().click();
    await expect(page.getByTestId('qr-note-guard-blocking-card')).toBeVisible();
    await expect(page.getByTestId('qr-note-guard-convert-btn')).toContainText('Chọn lại');
    await expect(page.getByTestId('confirm-modifier-btn')).toBeDisabled();

    const blockViolations = await auditPageLayout(page, { includeExtendedRules: true });
    expect(
      blockViolations.filter(
        (v) =>
          v.rule === 'HORIZONTAL_OVERFLOW' ||
          v.rule === 'DIALOG_OUT_OF_VIEWPORT' ||
          v.rule === 'CHILD_OVERFLOWS_CONTAINER' ||
          v.rule === 'SIBLING_ELEMENT_OVERLAP',
      ),
    ).toEqual([]);

    // Re-selecting restores 80.000 đ while still keeping verbatim note
    await page.getByTestId('qr-note-guard-convert-btn').click();
    await expect(page.getByTestId('qr-note-guard-blocking-card')).toHaveCount(0);
    await expect(noteInput).toHaveValue('Không hành lá, lấy thêm tôm, trứng, nấm');
    await expect(page.getByTestId('confirm-modifier-btn')).toBeEnabled();
    await expect(page.getByTestId('confirm-modifier-btn')).toContainText('80.000');

    await page.getByTestId('confirm-modifier-btn').click();
    await page.getByRole('button', { name: /Giỏ hàng/i }).click();
    await page.getByTestId('qr-cart-submit-btn').click();

    await expect.poll(() => mock.qrSubmittedPayloads.length).toBe(1);
    const submitted = mock.qrSubmittedPayloads[0]!.items as Array<Record<string, unknown>>;
    expect(submitted[0]!.itemNote).toBe('Không hành lá, lấy thêm tôm, trứng, nấm');
    expect(submitted[0]!.modifiers).toEqual(
      expect.arrayContaining([
        { groupId: 10, modifierId: 101 },
        { groupId: 40, modifierId: 401 },
        { groupId: 40, modifierId: 404 },
        { groupId: 40, modifierId: 405 },
      ]),
    );
  });

  test('allows legitimate prep note on pre-selected topping and keeps note clear of false POS increase prompts', async ({
    page,
  }) => {
    const mock = setupNoteGuardE2ERoutes(page);
    await mock.install();

    await page.goto(`/q/${MOCK_QR_TOKEN}`, { waitUntil: 'load', timeout: 30_000 });
    await page.getByTestId('qr-product-card-1').waitFor({ state: 'visible', timeout: 25_000 });
    await page.getByTestId('qr-product-card-1').click();
    await page.getByTestId('modifier-option-401').click();

    const noteInput = page.getByTestId('modifier-note-input');
    await noteInput.fill('Để riêng phần Nấm Kim Châm ra không bỏ vào chung tô mì');
    await page.waitForTimeout(350);

    await expect(page.getByTestId('qr-note-guard-blocking-card')).toHaveCount(0);
    await expect(page.getByTestId('qr-note-guard-soft-card')).toHaveCount(0);
    await expect(page.getByTestId('confirm-modifier-btn')).toBeEnabled();

    // Auto-select bumps manual Xúc xích x1 -> x2 cleanly when guest types "thêm 2 xúc xích"
    await page.getByTestId('modifier-option-402').click();
    await noteInput.fill('thêm 2 xúc xích');
    await noteInput.blur();
    await expect(page.getByTestId('confirm-modifier-btn')).toContainText('89.000');
  });

  test('blocks sneaky paid topping in Takeaway order note and adds standalone topping in 1 tap', async ({
    page,
  }) => {
    const mock = setupNoteGuardE2ERoutes(page);
    await mock.install();

    await page.goto(`/q/${TAKEAWAY_QR_TOKEN}`, { waitUntil: 'load', timeout: 30_000 });
    await page.getByTestId('qr-product-card-1').waitFor({ state: 'visible', timeout: 25_000 });
    await page.getByTestId('qr-product-card-1').click();
    await page.getByTestId('confirm-modifier-btn').click();

    await page.getByRole('button', { name: /Giỏ hàng/i }).click();
    const takeawayNote = page.getByTestId('qr-takeaway-note');
    await takeawayNote.fill('Không hành, thêm 2 nấm kim châm');

    await expect(page.getByTestId('qr-takeaway-note-guard-card')).toBeVisible();
    await expect(page.getByTestId('qr-cart-submit-btn')).toBeDisabled();

    await page.getByTestId('qr-takeaway-note-convert-btn').click();
    await expect(page.getByTestId('qr-takeaway-note-guard-card')).toHaveCount(0);
    await expect(takeawayNote).toHaveValue('Không hành');
    await expect(page.getByTestId('qr-cart-submit-btn')).toBeEnabled();

    await page.getByTestId('qr-cart-submit-btn').click();
    await expect.poll(() => mock.qrSubmittedPayloads.length).toBe(1);
    const payload = mock.qrSubmittedPayloads[0]!;
    expect(payload.note).toBe('Không hành');
    expect((payload.items as unknown[]).length).toBe(2);
  });

  test('surfaces friendly error notice when backend returns 422 QR_NOTE_CONTAINS_PAID_MODIFIER', async ({
    page,
  }) => {
    const mock = setupNoteGuardE2ERoutes(page, {
      storeSettingsOverride: {
        qr: {
          ...DEFAULT_STORE_SETTINGS.qr,
          noteGuard: {
            enabled: false,
            quickNoteChips: [...DEFAULT_STORE_SETTINGS.qr.noteGuard.quickNoteChips],
            customSynonyms: [],
          },
        },
      },
      forceQrSubmit422: true,
    });
    await mock.install();

    await page.goto(`/q/${MOCK_QR_TOKEN}`, { waitUntil: 'load', timeout: 30_000 });
    await page.getByTestId('qr-product-card-1').waitFor({ state: 'visible', timeout: 25_000 });
    await page.getByTestId('qr-product-card-1').click();
    await page.getByTestId('modifier-note-input').fill('lấy thêm nấm kim châm');
    await expect(page.getByTestId('confirm-modifier-btn')).toBeEnabled();
    await page.getByTestId('confirm-modifier-btn').click();

    await page.getByRole('button', { name: /Giỏ hàng/i }).click();
    await page.getByTestId('qr-cart-submit-btn').click();

    await expect(page.getByText(/Ghi chú có chứa món tính phí chưa được chọn/i)).toBeVisible();
  });

  test('flags ambiguous QR notes on POS Desktop (and Touch POS on desktop viewport) without blocking', async ({
    page,
  }, testInfo) => {
    const activePosOrder = {
      orderId: 707,
      orderCode: 'HD-20261206-0707',
      orderType: 'DINE_IN',
      orderSource: 'QR_CODE',
      tableId: 1,
      tableLabel: 'Bàn 01',
      takeawayNumber: null,
      takeawayLabelFormat: null,
      status: 'PENDING',
      paymentMethod: null,
      cashAmount: 0,
      transferAmount: 0,
      subtotalAmount: 55000,
      discountAmount: 0,
      totalAmount: 55000,
      note: null,
      createdAt: '2026-12-06T00:00:00.000Z',
      openedAt: '2026-12-06T00:00:00.000Z',
      paidAt: null,
      tableTransferLogs: [],
      items: [
        {
          id: 1002,
          productId: 1,
          categoryId: 1,
          name: 'Mì Cay Hải Sản',
          quantity: 1,
          unitPrice: 55000,
          lineTotal: 55000,
          modifiers: ['Size M'],
          pricedModifiers: [],
          modifierSelections: [{ groupId: 10, modifierId: 101 }],
          itemNote: 'cho nhiều thịt bò thêm',
          batchNo: 1,
          kitchenStatus: 'NEW',
          isTakeaway: false,
        },
      ],
    };

    const mock = setupNoteGuardE2ERoutes(page, { initialActivePosOrder: activePosOrder });
    await mock.install();

    await page.goto('/pos', { waitUntil: 'load', timeout: 30_000 });
    await page.getByTestId('table-card-1').waitFor({ state: 'visible', timeout: 25_000 });
    await page.getByTestId('table-card-1').click();

    await expect(page.getByTestId('pos-note-review-banner')).toBeVisible();
    await expect(page.getByTestId('pos-item-note-flag-1002')).toBeVisible();

    if (!testInfo.project.name.includes('mobile')) {
      await page.goto('/pos/touch', { waitUntil: 'load', timeout: 30_000 });
      await page.getByText('Bàn 01').first().waitFor({ state: 'visible', timeout: 25_000 });
      await page.getByText('Bàn 01').first().click();
      await expect(page.getByTestId('touch-note-review-banner')).toBeVisible();
      await expect(page.getByTestId('touch-item-note-flag-1002')).toBeVisible();
    }
  });

  test('configures custom synonyms & runs live simulator in /settings Trang khách QR tab', async ({
    page,
  }) => {
    const mock = setupNoteGuardE2ERoutes(page);
    await mock.install();

    await page.goto('/settings', { waitUntil: 'load', timeout: 30_000 });
    await page.getByRole('tab', { name: 'Trang khách QR' }).waitFor({ state: 'visible', timeout: 25_000 });
    await page.getByRole('tab', { name: 'Trang khách QR' }).click();

    await expect(page.getByTestId('qr-note-guard-settings-card')).toBeVisible();
    // Station chips tabs switch context & chips cleanly (PHA_CHE vs BEP_NAU)
    await page.getByTestId('qr-note-guard-station-tab-PHA_CHE').click();
    await expect(page.getByTestId('qr-note-guard-station-preview')).toContainText('Ghi chú pha chế');
    await page.getByTestId('qr-note-guard-chip-input').fill('Ít trà');
    await page.getByTestId('qr-note-guard-chip-add-btn').click();
    await expect(page.getByTestId('qr-note-guard-chips-list')).toContainText('Ít trà');

    // Expand collapsed Advanced synonyms section to add custom alias rule
    await expect(page.getByTestId('qr-note-guard-advanced-panel')).toHaveCount(0);
    await page.getByTestId('qr-note-guard-advanced-toggle').click();
    await expect(page.getByTestId('qr-note-guard-advanced-panel')).toBeVisible();

    await page.getByTestId('qr-note-guard-synonym-canonical').fill('Nấm kim châm');
    await page.getByTestId('qr-note-guard-synonym-aliases').fill('nam trang, nam tuyet');
    await page.getByTestId('qr-note-guard-synonym-add-btn').click();

    await page.getByTestId('qr-note-guard-simulator-input').fill('lấy thêm nam tuyet');
    await expect(page.getByTestId('qr-note-guard-simulator-result')).toContainText('Nấm kim châm');

    await page.getByTestId('store-settings-save-btn').click();
    await expect.poll(() => mock.savedSettingsPayloads.length).toBe(1);
    const savedQr = mock.savedSettingsPayloads[0]!.qr as {
      noteGuard?: { customSynonyms?: unknown[]; quickNoteChipsByStation?: Record<string, string[]> };
    };
    expect(savedQr.noteGuard?.quickNoteChipsByStation?.PHA_CHE).toContain('Ít trà');
    expect(savedQr.noteGuard?.customSynonyms).toEqual([
      { canonical: 'Nấm kim châm', aliases: ['nam trang', 'nam tuyet'] },
    ]);

    const settingsViolations = await auditPageLayout(page);
    const criticalSettingsViolations = settingsViolations.filter(
      (v) => v.rule === 'HORIZONTAL_OVERFLOW' || v.rule === 'ELEMENT_OUT_OF_BOUNDS',
    );
    expect(criticalSettingsViolations).toEqual([]);
  });

  test('hardening FP-01..02, FN-01..02 & UX-01..05: zero false-positive on homonyms/prep, 1-by-1 convert, Tier 2 cap, conflict hint, and 422 Edit recovery', async ({
    page,
  }) => {
    const mock = setupNoteGuardE2ERoutes(page, { forceQrSubmit422Once: true });
    await mock.install();

    await page.goto(`/q/${MOCK_QR_TOKEN}`, { waitUntil: 'load', timeout: 30_000 });
    await page.getByTestId('qr-product-card-2').waitFor({ state: 'visible', timeout: 25_000 });

    // FP-01: Hotpot "Ít dầu mỡ, đau bụng không cay" with Rau/Đậu paid modifier passes silently
    await page.getByTestId('qr-product-card-2').click();
    await page.getByTestId('modifier-note-input').fill('Ít dầu mỡ, đau bụng không cay');
    await expect(page.getByTestId('qr-note-guard-blocking-card')).toHaveCount(0);
    await expect(page.getByTestId('confirm-modifier-btn')).toBeEnabled();
    await page.getByRole('button', { name: /Close|Đóng/i }).or(page.locator('[data-testid="sheet-drag-handle"]')).first().press('Escape');

    // FP-02: Bánh Mì Chảo "Pate chín kỹ" with zero 0đ groups passes silently for guest
    await page.getByTestId('qr-product-card-3').click();
    await page.getByTestId('modifier-note-input').fill('Pate chín kỹ');
    await expect(page.getByTestId('qr-note-guard-blocking-card')).toHaveCount(0);
    await expect(page.getByTestId('confirm-modifier-btn')).toBeEnabled();
    await page.keyboard.press('Escape');

    // Drink station awareness, smart auto-select ("Ghi chú pha chế", tct + Ly XL), & BLOCK_AMBIGUOUS ("Thêm trân châu")
    await page.getByTestId('qr-product-card-4').click();
    await expect(page.getByTestId('modifier-note-label')).toHaveText('Ghi chú pha chế');
    await expect(page.getByTestId('qr-note-helper-hint')).toContainText('cách pha chế');
    await expect(page.getByTestId('qr-quick-note-chips')).toContainText('Ít đá');

    await page.getByTestId('modifier-note-input').fill('ít đá, them 2 tct, đổi cốc xl');
    await expect(page.getByTestId('qr-note-guard-auto-selected-card')).toBeVisible();
    await expect(page.getByTestId('qr-note-guard-auto-selected-card')).toContainText('Trân châu trắng');
    await expect(page.getByTestId('qr-note-guard-auto-selected-card')).toContainText('Ly XL');

    // Ambiguous "Thêm trân châu" prompts 2 choices & keeps note verbatim once picked
    await page.getByTestId('modifier-note-input').fill('Thêm trân châu');
    await expect(page.getByTestId('qr-note-guard-blocking-card')).toBeVisible();
    await expect(page.getByTestId('qr-note-guard-disambiguate-btn')).toHaveCount(2);
    await page.getByTestId('qr-note-guard-disambiguate-btn').first().click();
    await expect(page.getByTestId('qr-note-guard-blocking-card')).toHaveCount(0);
    await expect(page.getByTestId('modifier-note-input')).toHaveValue('Thêm trân châu');
    await page.keyboard.press('Escape');

    // FN-01/02 + UX-01..03 on Mì Cay Hải Sản
    await page.getByTestId('qr-product-card-1').click();
    const noteInput = page.getByTestId('modifier-note-input');

    // UX-03: Two sizes in maxSelect=1 radio group shows conflict hint & hides Convert All
    await noteInput.fill('đổi cỡ vừa hoặc cỡ lớn');
    await expect(page.getByTestId('qr-note-guard-conflict-hint')).toBeVisible();
    await expect(page.getByTestId('qr-note-guard-convert-all-btn')).toHaveCount(0);

    // FN-01/02: "bỏ 2 xúc xích vào tô, lấy thêm nấm kim châm" auto-selects BOTH while keeping note
    await noteInput.fill('bỏ 2 xúc xích vào tô, lấy thêm nấm kim châm');
    await expect(page.getByTestId('qr-note-guard-auto-selected-card')).toBeVisible();
    await expect(page.getByTestId('confirm-modifier-btn')).toBeEnabled();
    await expect(page.getByTestId('confirm-modifier-btn')).toContainText('89.000');

    // Undo both -> amber card -> re-select 1-by-1 keeps button disabled until all restored
    await page.getByTestId('qr-note-guard-auto-undo-btn').first().click();
    await page.getByTestId('qr-note-guard-auto-undo-btn').first().click();
    await expect(page.getByTestId('qr-note-guard-blocking-card')).toBeVisible();
    await expect(page.getByTestId('confirm-modifier-btn')).toBeDisabled();

    await page.getByTestId('qr-note-guard-convert-btn').first().click();
    await expect(page.getByTestId('qr-note-guard-blocking-card')).toBeVisible();
    await expect(page.getByTestId('confirm-modifier-btn')).toBeDisabled();

    await page.getByTestId('qr-note-guard-convert-btn').click();
    await expect(page.getByTestId('qr-note-guard-blocking-card')).toHaveCount(0);
    await expect(page.getByTestId('confirm-modifier-btn')).toBeEnabled();

    // UX-02: Fill remaining capacity to 5/5 manually -> asks for 5 more -> Tier 2 hides dead increase button
    await page.getByTestId('modifier-note-input').fill('');
    await page.getByTestId('modifier-option-401').click();
    await page.getByTestId('modifier-option-402').click();
    for (let i = 0; i < 3; i++) {
      await page.getByTestId('modifier-qty-inc-402').click(); // Xúc xích x4 + Nấm x1 = 5/5
    }
    await noteInput.fill('thêm 5 xúc xích');
    await expect(page.getByTestId('qr-note-guard-soft-card')).toBeVisible();
    await expect(page.getByTestId('qr-note-guard-soft-increase-btn')).toHaveCount(0);

    // Clear for clean item submit, then trigger 422 recovery (UX-05)
    await noteInput.fill('Ít hành lá');
    await page.getByTestId('modifier-option-401').click(); // uncheck 401 so server 422 asks to pick 401
    await page.getByTestId('confirm-modifier-btn').click();

    await page.getByRole('button', { name: /Giỏ hàng/i }).click();
    await page.getByTestId('qr-cart-submit-btn').click();

    // Backend 422 highlights row 0 with note error badge & Edit button
    await expect(page.getByTestId('qr-cart-item-note-error-badge')).toBeVisible();
    const cartViolations = await auditPageLayout(page);
    const cartOverflow = cartViolations.filter(
      (v) => v.rule === 'HORIZONTAL_OVERFLOW' || v.rule === 'DIALOG_OUT_OF_BOUNDS',
    );
    expect(cartOverflow).toEqual([]);

    await page.getByTestId('qr-cart-edit-item-btn').click();
    await expect(page.getByTestId('confirm-modifier-btn')).toContainText('Cập nhật món');
    await expect(page.getByTestId('modifier-note-input')).toHaveValue('Ít hành lá');

    await page.getByTestId('modifier-option-401').click();
    await page.getByTestId('confirm-modifier-btn').click();
    await page.getByTestId('qr-cart-submit-btn').click();

    await expect.poll(() => mock.qrSubmittedPayloads.length).toBe(1);
  });

  test('opens default note sheet for zero-modifier QR items and supports packaged-drink chips', async ({
    page,
  }) => {
    const mock = setupNoteGuardE2ERoutes(page);
    await mock.install();

    await page.goto(`/q/${MOCK_QR_TOKEN}`, { waitUntil: 'load', timeout: 30_000 });
    await page.getByTestId('qr-product-card-5').waitFor({ state: 'visible', timeout: 25_000 });

    // 1. Fried snack without modifiers (Khoai Tây Chiên) opens ModifierSelectorSheet with kitchen chips
    await page.getByTestId('qr-product-card-5').click();
    await expect(page.getByTestId('modifier-selector-sheet')).toBeVisible();
    await expect(page.getByTestId('modifier-sheet-description')).toContainText(
      'Chọn số lượng hoặc thêm ghi chú theo ý bạn',
    );
    await expect(page.getByTestId('qr-note-helper-hint')).toContainText(
      'chọn trực tiếp trong thực đơn',
    );
    await expect(page.getByTestId('qr-quick-note-chips')).toContainText('Chiên giòn');

    // Add first line with blank note
    await page.getByTestId('confirm-modifier-btn').click();
    await expect(page.getByTestId('modifier-selector-sheet')).toBeHidden();

    // Add second line of same item with "Chiên giòn" chip -> splits into distinct cart line
    await page.getByTestId('qr-product-card-5').click();
    await page.getByTestId('qr-quick-note-chips').getByRole('button', { name: 'Chiên giòn' }).click();
    await page.getByTestId('confirm-modifier-btn').click();
    await expect(page.getByTestId('qr-product-cart-qty-5')).toHaveText('2');

    // 2. Packaged drink (Coca Cola) opens sheet with packaged-drink chips + passes layout audit
    await page.getByTestId('qr-product-card-6').click();
    await expect(page.getByTestId('modifier-note-label')).toHaveText('Ghi chú đồ uống');
    await expect(page.getByTestId('qr-quick-note-chips')).toContainText('Thêm đá');
    await expect(page.getByTestId('qr-quick-note-chips')).toContainText('Ướp lạnh');
    await expect(page.getByTestId('qr-quick-note-chips')).not.toContainText('Không đường');

    await page
      .getByTestId('modifier-selector-sheet')
      .evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
    const sheetViolations = await auditPageLayout(page);
    const criticalSheetOverflow = sheetViolations.filter(
      (v) => v.rule === 'HORIZONTAL_OVERFLOW' || v.rule === 'DIALOG_OUT_OF_VIEWPORT',
    );
    expect(criticalSheetOverflow).toEqual([]);

    await page.getByTestId('qr-quick-note-chips').getByRole('button', { name: 'Ướp lạnh' }).click();
    await page.getByTestId('confirm-modifier-btn').click();

    // Open cart sheet: verify 2 lines for Khoai Tây Chiên + 1 line for Coca Cola -> submit
    await page.getByRole('button', { name: /Giỏ hàng/i }).click();
    await expect(page.getByTestId('qr-cart-sheet')).toContainText('Ghi chú: Chiên giòn');
    await expect(page.getByTestId('qr-cart-sheet')).toContainText('Ghi chú: Ướp lạnh');
    await page.getByTestId('qr-cart-submit-btn').click();

    await expect.poll(() => mock.qrSubmittedPayloads.length).toBe(1);
    const items = mock.qrSubmittedPayloads[0]!.items as Array<Record<string, unknown>>;
    expect(items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ productId: 5, quantity: 1 }),
        expect.objectContaining({ productId: 5, quantity: 1, itemNote: 'Chiên giòn' }),
        expect.objectContaining({ productId: 6, quantity: 1, itemNote: 'Ướp lạnh' }),
      ]),
    );
  });

  test('keeps 1-tap quick-add on POS for zero-modifier items and shows station quick note chips in edit dialog', async ({
    page,
  }, testInfo) => {
    const mock = setupNoteGuardE2ERoutes(page);
    await mock.install();

    await page.goto('/pos', { waitUntil: 'load', timeout: 30_000 });
    await page.getByTestId('table-card-1').waitFor({ state: 'visible', timeout: 25_000 });
    await page.getByTestId('table-card-1').click();

    if (testInfo.project.name.includes('mobile')) {
      await page.getByRole('tab', { name: 'Món' }).click();
    }
    await page.getByTestId('pos-menu-product-6').click();
    await expect(page.getByTestId('pos-modifier-modal')).toHaveCount(0);

    if (testInfo.project.name.includes('mobile')) {
      await page.getByRole('tab', { name: 'Đơn' }).click();
    }
    await page.getByTestId('edit-draft-item-0').click();
    await expect(page.getByTestId('pos-modifier-modal')).toBeVisible();
    await expect(page.getByTestId('pos-note-label')).toHaveText('Ghi chú đồ uống');
    await page.getByTestId('pos-quick-note-chips').getByRole('button', { name: 'Để đá riêng' }).click();
    await page.getByTestId('pos-confirm-modifier-btn').click();
    await expect(page.getByTestId('draft-item-0')).toContainText('Ghi chú: Để đá riêng');

    if (!testInfo.project.name.includes('mobile')) {
      await page.goto('/pos/touch', { waitUntil: 'load', timeout: 30_000 });
      await page.getByText('Bàn 01').first().waitFor({ state: 'visible', timeout: 25_000 });
      await page.getByText('Bàn 01').first().click();
      await page.getByRole('button', { name: /Coca Cola/i }).first().click();
      await expect(page.getByTestId('pos-modifier-modal')).toHaveCount(0);
      await page.getByTestId('touch-edit-draft-item-0').click();
      await expect(page.getByTestId('pos-modifier-modal')).toBeVisible();
      await expect(page.getByTestId('pos-note-label')).toHaveText('Ghi chú đồ uống');
      await page.getByTestId('pos-quick-note-chips').getByRole('button', { name: 'Ướp lạnh' }).click();
      await page.getByTestId('pos-confirm-modifier-btn').click();
      await expect(page.getByTestId('touch-draft-item-0')).toContainText('Ghi chú: Ướp lạnh');
    }
  });

  test('Option B soft-keyboard UX: keeps header pinned, hides footer CTA to avoid button clipping, auto-selects paid items, and restores full sheet on Xong / Takeaway', async ({
    page,
  }) => {
    const mock = setupNoteGuardE2ERoutes(page);
    await mock.install();

    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto(`/q/${MOCK_QR_TOKEN}`, { waitUntil: 'load', timeout: 30_000 });
    await page.getByTestId('qr-product-card-1').waitFor({ state: 'visible', timeout: 25_000 });
    await page.getByTestId('qr-product-card-1').click();

    const sheet = page.getByTestId('modifier-selector-sheet');
    await expect(sheet).toBeVisible();
    await sheet.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));

    const noteInput = page.getByTestId('modifier-note-input');
    await noteInput.click();
    // Simulate Android Chrome/Brave interactive-widget=resizes-content soft keyboard shrink (800 -> 390)
    await page.setViewportSize({ width: 360, height: 390 });

    await expect(sheet).toHaveAttribute('data-keyboard-open', 'true');
    await expect(page.getByTestId('qr-note-keyboard-done-btn')).toBeVisible();
    await expect(page.getByTestId('confirm-modifier-btn')).toHaveCount(0);

    await noteInput.fill('Lấy thêm tôm, trứng, nấm');
    await expect(page.getByTestId('qr-note-guard-auto-selected-card')).toBeVisible();
    await expect(page.getByTestId('modifier-keyboard-header-price')).toContainText('80.000');

    // Sheet remains strictly bounded within the 360x390 area above soft keyboard (header top >= 0, sheet bottom <= 390)
    const sheetBox = await sheet.boundingBox();
    expect(sheetBox).not.toBeNull();
    expect(sheetBox!.y).toBeGreaterThanOrEqual(0);
    expect(sheetBox!.y + sheetBox!.height).toBeLessThanOrEqual(391);

    const kbViolations = await auditPageLayout(page, { includeExtendedRules: true });
    expect(
      kbViolations.filter(
        (v) =>
          v.rule === 'HORIZONTAL_OVERFLOW' ||
          v.rule === 'DIALOG_OUT_OF_VIEWPORT' ||
          v.rule === 'CHILD_OVERFLOWS_CONTAINER' ||
          v.rule === 'SIBLING_ELEMENT_OVERLAP',
      ),
    ).toEqual([]);

    // Tap Xong + restore keyboard height -> confirm footer returns with updated 80.000 đ
    await page.getByTestId('qr-note-keyboard-done-btn').click();
    await page.setViewportSize({ width: 360, height: 800 });
    await expect(page.getByTestId('confirm-modifier-btn')).toBeVisible();
    await expect(page.getByTestId('confirm-modifier-btn')).toContainText('80.000');
    await expect(noteInput).toHaveValue('Lấy thêm tôm, trứng, nấm');

    // Takeaway QrCartSheet Option B soft-keyboard check
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/q/${TAKEAWAY_QR_TOKEN}`, { waitUntil: 'load', timeout: 30_000 });
    await page.getByTestId('qr-product-card-1').waitFor({ state: 'visible', timeout: 25_000 });
    await page.getByTestId('qr-product-card-1').click();
    await page.getByTestId('confirm-modifier-btn').click();

    await page.getByRole('button', { name: /Giỏ hàng/i }).click();
    const cartSheet = page.getByTestId('qr-cart-sheet');
    await expect(cartSheet).toBeVisible();
    await cartSheet.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));

    const takeawayNote = page.getByTestId('qr-takeaway-note');
    await takeawayNote.click();
    await page.setViewportSize({ width: 390, height: 400 });

    await expect(cartSheet).toHaveAttribute('data-keyboard-open', 'true');
    await expect(page.getByTestId('qr-takeaway-keyboard-done-btn')).toBeVisible();
    await expect(page.getByTestId('qr-cart-submit-btn')).toHaveCount(0);

    await takeawayNote.fill('thêm 2 nấm kim châm');
    await expect(page.getByTestId('qr-takeaway-note-guard-card')).toBeVisible();

    const cartBox = await cartSheet.boundingBox();
    expect(cartBox).not.toBeNull();
    expect(cartBox!.y).toBeGreaterThanOrEqual(0);
    expect(cartBox!.y + cartBox!.height).toBeLessThanOrEqual(401);

    await page.getByTestId('qr-takeaway-keyboard-done-btn').click();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByTestId('qr-cart-submit-btn')).toBeVisible();
  });
});
