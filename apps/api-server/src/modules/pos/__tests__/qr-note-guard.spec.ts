import { ErrorCodes } from '@fnb/shared';
import { Prisma } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { resolveStoreQrNoteGuardConfig } from '../../../common/utils/qr-note-guard-config.util';
import { signTakeawayGuestSessionToken } from '../../../common/security/takeaway-qr.util';
import { KitchenSplitService } from '../kitchen-split.service';
import { PosService } from '../pos.service';
import { TableTransferService } from '../table-transfer.service';

const noodleProduct = {
  id: 11,
  name: 'Mì Hải Sản',
  price: new Prisma.Decimal('45000.00'),
  station: 'BEP_NAU',
  isAvailable: true,
  modifierGroups: [
    {
      id: 1,
      name: 'Cấp độ cay',
      isRequired: true,
      maxSelect: 1,
      isAutoSelect: false,
      allowSubstitution: false,
      allowQuantity: false,
      modifiers: [
        { id: 101, name: 'Cấp độ 1', extraPrice: new Prisma.Decimal('0.00'), isDefaultChecked: true, isAvailable: true },
      ],
    },
    {
      id: 2,
      name: 'Đồ ăn mặc định (0đ)',
      isRequired: false,
      maxSelect: 6,
      isAutoSelect: true,
      allowSubstitution: false,
      allowQuantity: false,
      modifiers: [
        { id: 201, name: 'Nấm kim châm', extraPrice: new Prisma.Decimal('0.00'), isDefaultChecked: true, isAvailable: true },
      ],
    },
    {
      id: 4,
      name: 'Đồ ăn thêm',
      isRequired: false,
      maxSelect: 10,
      isAutoSelect: false,
      allowSubstitution: false,
      allowQuantity: true,
      modifiers: [
        { id: 401, name: 'Nấm kim châm (5k)', extraPrice: new Prisma.Decimal('5000.00'), isDefaultChecked: false, isAvailable: true },
        { id: 402, name: 'Xúc xích (5k)', extraPrice: new Prisma.Decimal('5000.00'), isDefaultChecked: false, isAvailable: true },
      ],
    },
  ],
};

function createNoteGuardHarness(noteGuardMetadata?: unknown) {
  let takeawaySequence = 0;
  const tx = {
    $queryRaw: vi.fn(async (strings: TemplateStringsArray) => {
      const sql = strings.raw.join('');
      if (sql.includes('INSERT INTO takeaway_sequences')) return [{ takeawayNumber: ++takeawaySequence }];
      return [];
    }),
    $executeRaw: vi.fn(async () => 1),
    masterData: {
      findUnique: vi.fn(async ({ where }: { where: { category_normalizedName: { normalizedName: string } } }) => {
        if (where.category_normalizedName.normalizedName === 'takeaway_qr_config') {
          return { metadata: { qrToken: 'b'.repeat(64) }, isActive: true };
        }
        if (where.category_normalizedName.normalizedName === 'store_settings') {
          return noteGuardMetadata !== undefined
            ? { metadata: { qr: { noteGuard: noteGuardMetadata } }, isActive: true }
            : null;
        }
        return null;
      }),
    },
    diningTable: {
      findUnique: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    order: {
      findUnique: vi.fn(),
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
      aggregate: vi.fn().mockResolvedValue({ _max: { takeawayNumber: null } }),
      create: vi.fn(),
      update: vi.fn(),
    },
    orderItem: {
      findMany: vi.fn().mockResolvedValue([]),
      aggregate: vi.fn().mockResolvedValue({ _max: { batchNo: 1 } }),
      createMany: vi.fn(),
    },
    posDraft: { findMany: vi.fn().mockResolvedValue([]), updateMany: vi.fn() },
    product: { findMany: vi.fn().mockResolvedValue([noodleProduct]) },
    comboItem: { findMany: vi.fn() },
  };
  const prisma = {
    ...tx,
    $transaction: vi.fn(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
  };
  const gateway = {
    emitQrNewOrder: vi.fn(),
    emitQrAddonOrder: vi.fn(),
    emitTableOrderNotice: vi.fn(),
    emitQrOrderNotice: vi.fn(),
    emitOrderStatusUpdated: vi.fn(),
    emitTableGridSync: vi.fn(),
  };
  const config = { get: vi.fn() };
  const service = new PosService(
    prisma as never,
    gateway as never,
    config as never,
    new KitchenSplitService(prisma as never, gateway as never),
    new TableTransferService(prisma as never, gateway as never),
  );
  return { service, tx, prisma, gateway };
}

describe('QR Note Guard backend enforcement & StoreSettings config', () => {
  it('resolves store qr.noteGuard config defensively and handles missing/corrupt metadata', async () => {
    expect((await resolveStoreQrNoteGuardConfig(null)).enabled).toBe(true);
    expect(
      (await resolveStoreQrNoteGuardConfig({ masterData: { findUnique: vi.fn().mockRejectedValue(new Error('db')) } })).enabled,
    ).toBe(true);
    expect(
      (await resolveStoreQrNoteGuardConfig({ masterData: { findUnique: vi.fn().mockResolvedValue({ isActive: false, metadata: {} }) } })).enabled,
    ).toBe(true);
    expect(
      (await resolveStoreQrNoteGuardConfig({ masterData: { findUnique: vi.fn().mockResolvedValue({ isActive: true, metadata: { qr: 'invalid' } }) } })).enabled,
    ).toBe(true);
    const custom = await resolveStoreQrNoteGuardConfig({
      masterData: {
        findUnique: vi.fn().mockResolvedValue({
          isActive: true,
          metadata: {
            qr: {
              noteGuard: {
                enabled: false,
                quickNoteChips: ['Không hành lá'],
                customSynonyms: [{ canonical: 'Nấm kim châm', aliases: ['nam dai'] }],
              },
            },
          },
        }),
      },
    });
    expect(custom.enabled).toBe(false);
    expect(custom.customSynonyms).toEqual([{ canonical: 'Nấm kim châm', aliases: ['nam dai'] }]);
  });

  it('rejects bypassed QR dine-in order with 422 QR_NOTE_CONTAINS_PAID_MODIFIER when paid modifier is in itemNote without selection', async () => {
    const { service, tx } = createNoteGuardHarness();
    tx.diningTable.findUnique.mockResolvedValue({
      id: 3,
      name: 'Bàn 03',
      qrToken: 'a'.repeat(64),
      qrRevision: 1,
      status: 'AVAILABLE',
      activeOrderId: null,
    });

    await expect(
      service.createQrOrder({
        qrToken: 'a'.repeat(64),
        items: [
          {
            productId: 11,
            quantity: 1,
            modifiers: [{ groupId: 1, modifierId: 101 }],
            itemNote: 'Lấy thêm nấm kim châm',
          },
        ],
      }),
    ).rejects.toMatchObject({
      status: 422,
      response: { code: ErrorCodes.QR_NOTE_CONTAINS_PAID_MODIFIER },
    });
    expect(tx.order.create).not.toHaveBeenCalled();
  });

  it('rejects bypassed QR addon & takeaway order notes containing unpaid modifiers, including custom synonyms', async () => {
    const { service, tx } = createNoteGuardHarness({
      enabled: true,
      quickNoteChips: ['Không hành lá'],
      customSynonyms: [{ canonical: 'Nấm kim châm', aliases: ['nam dai'] }],
    });

    // 1. Dine-in addon with custom synonym bypass
    tx.diningTable.findUnique.mockResolvedValue({
      id: 3,
      name: 'Bàn 03',
      qrToken: 'a'.repeat(64),
      qrRevision: 1,
      status: 'OCCUPIED',
      activeOrderId: 55,
    });
    tx.order.findUnique.mockResolvedValue({
      id: 55,
      orderCode: 'HD-20261206-0055',
      orderType: 'DINE_IN',
      orderSource: 'QR_CODE',
      tableId: 3,
      takeawayNumber: null,
      status: 'SERVING',
      totalAmount: new Prisma.Decimal('45000.00'),
      table: { id: 3, name: 'Bàn 03', qrToken: 'a'.repeat(64), qrRevision: 1 },
    });

    await expect(
      service.createQrOrder({
        qrToken: 'a'.repeat(64),
        activeOrderId: 55,
        items: [
          {
            productId: 11,
            quantity: 1,
            modifiers: [{ groupId: 1, modifierId: 101 }],
            itemNote: 'Cho thêm nam dai nhé',
          },
        ],
      }),
    ).rejects.toMatchObject({
      status: 422,
      response: { code: ErrorCodes.QR_NOTE_CONTAINS_PAID_MODIFIER },
    });

    // 2. Takeaway new order with order-level note bypass
    tx.diningTable.findUnique.mockResolvedValue(null);
    await expect(
      service.createQrOrder({
        qrToken: 'b'.repeat(64),
        note: 'Lấy thêm xúc xích giúp mình',
        items: [
          {
            productId: 11,
            quantity: 1,
            modifiers: [{ groupId: 1, modifierId: 101 }],
          },
        ],
      }),
    ).rejects.toMatchObject({
      status: 422,
      response: { code: ErrorCodes.QR_NOTE_CONTAINS_PAID_MODIFIER },
    });

    // 3. Takeaway addon with itemNote bypass
    tx.order.findUnique.mockResolvedValue({
      id: 77,
      orderCode: 'HD-20261206-0077',
      orderType: 'TAKEAWAY',
      orderSource: 'QR_CODE',
      tableId: null,
      takeawayNumber: 4,
      status: 'PENDING',
      totalAmount: new Prisma.Decimal('45000.00'),
      table: null,
    });
    const takeawayGuestToken = signTakeawayGuestSessionToken(77, 'HD-20261206-0077');
    await expect(
      service.createQrOrder({
        qrToken: 'b'.repeat(64),
        activeOrderId: 77,
        guestSessionToken: takeawayGuestToken,
        items: [
          {
            productId: 11,
            quantity: 1,
            modifiers: [{ groupId: 1, modifierId: 101 }],
            itemNote: 'Thêm 2 xúc xích',
          },
        ],
      }),
    ).rejects.toMatchObject({
      status: 422,
      response: { code: ErrorCodes.QR_NOTE_CONTAINS_PAID_MODIFIER },
    });
  });

  it('allows QR order when paid modifier IS selected and itemNote is a serving/prep instruction, or when disabled, and never blocks POS counter', async () => {
    const { service, tx } = createNoteGuardHarness();
    tx.diningTable.findUnique.mockResolvedValue({
      id: 3,
      name: 'Bàn 03',
      qrToken: 'a'.repeat(64),
      qrRevision: 1,
      status: 'AVAILABLE',
      activeOrderId: null,
    });
    tx.order.create.mockResolvedValue({
      id: 88,
      orderCode: 'HD-20261206-0088',
      orderType: 'DINE_IN',
      orderSource: 'QR_CODE',
      tableId: 3,
      takeawayNumber: null,
      status: 'PENDING',
      totalAmount: new Prisma.Decimal('50000.00'),
    });

    const validQrRes = await service.createQrOrder({
      qrToken: 'a'.repeat(64),
      items: [
        {
          productId: 11,
          quantity: 1,
          modifiers: [
            { groupId: 1, modifierId: 101 },
            { groupId: 4, modifierId: 401, quantity: 1 },
          ],
          itemNote: 'Để riêng phần Nấm Kim Châm gọi thêm ra không bỏ vào chung tô mì',
        },
      ],
    });
    expect(validQrRes).toMatchObject({ orderId: 88, totalAmount: 50000 });

    // POS counter createOrder MUST NOT block staff free-text notes
    tx.diningTable.findUnique.mockResolvedValue({
      id: 4,
      name: 'Bàn 04',
      status: 'AVAILABLE',
      activeOrderId: null,
    });
    tx.order.create.mockResolvedValueOnce({
      id: 89,
      orderCode: 'HD-20261206-0089',
      orderType: 'DINE_IN',
      orderSource: 'POS_COUNTER',
      tableId: 4,
      takeawayNumber: null,
      status: 'SERVING',
      totalAmount: new Prisma.Decimal('45000.00'),
    });
    const posRes = await service.createOrder(
      {
        orderType: 'DINE_IN',
        tableId: 4,
        items: [
          {
            productId: 11,
            quantity: 1,
            modifiers: [{ groupId: 1, modifierId: 101 }],
            itemNote: 'Lấy thêm nấm kim châm (thu ngân ghi tay)',
          },
        ],
      },
      1,
    );
    expect(posRes).toMatchObject({ orderId: 89, status: 'SERVING' });

    // When disabled in StoreSettings, even un-selected QR note passes
    const disabledHarness = createNoteGuardHarness({
      enabled: false,
      quickNoteChips: [],
      customSynonyms: [],
    });
    disabledHarness.tx.diningTable.findUnique.mockResolvedValue({
      id: 5,
      name: 'Bàn 05',
      qrToken: 'c'.repeat(64),
      qrRevision: 1,
      status: 'AVAILABLE',
      activeOrderId: null,
    });
    disabledHarness.tx.order.create.mockResolvedValue({
      id: 90,
      orderCode: 'HD-20261206-0090',
      orderType: 'DINE_IN',
      orderSource: 'QR_CODE',
      tableId: 5,
      takeawayNumber: null,
      status: 'PENDING',
      totalAmount: new Prisma.Decimal('45000.00'),
    });
    const disabledRes = await disabledHarness.service.createQrOrder({
      qrToken: 'c'.repeat(64),
      items: [
        {
          productId: 11,
          quantity: 1,
          modifiers: [{ groupId: 1, modifierId: 101 }],
          itemNote: 'Lấy thêm nấm kim châm',
        },
      ],
    });
    expect(disabledRes).toMatchObject({ orderId: 90 });
  });

  it('hardening FN-04, FN-05 & UX-05: rejects DINE_IN order note bypass, zero-modifier takeaway standalone bypass, and returns itemIndex details', async () => {
    // 1. DINE_IN new order with unpaid modifier in order-level note (FN-04) + multi-item itemIndex (UX-05)
    const { service, tx } = createNoteGuardHarness();
    tx.diningTable.findUnique.mockResolvedValue({
      id: 3,
      name: 'Bàn 03',
      qrToken: 'a'.repeat(64),
      qrRevision: 1,
      status: 'AVAILABLE',
      activeOrderId: null,
    });

    await expect(
      service.createQrOrder({
        qrToken: 'a'.repeat(64),
        note: 'Bỏ thêm nấm kim châm vào tô',
        items: [
          { productId: 11, quantity: 1, modifiers: [{ groupId: 1, modifierId: 101 }], itemNote: 'Không hành' },
          { productId: 11, quantity: 1, modifiers: [{ groupId: 1, modifierId: 101 }], itemNote: 'Bỏ 2 xúc xích vào tô' },
        ],
      }),
    ).rejects.toMatchObject({
      status: 422,
      response: {
        code: ErrorCodes.QR_NOTE_CONTAINS_PAID_MODIFIER,
        details: {
          items: expect.arrayContaining([
            expect.objectContaining({ itemIndex: 1, modifierId: 402 }),
            expect.objectContaining({ itemIndex: -1, modifierName: 'Nấm kim châm (5k)' }),
          ]),
        },
      },
    });

    // 2. TAKEAWAY cart with zero-modifier dish + standalone topping note (FN-05)
    const friedChicken = {
      id: 99,
      name: 'Đùi Gà KFC',
      category: { name: 'Gà Rán - Gà Tươi' },
      price: new Prisma.Decimal('30000.00'),
      station: 'BEP_CHIEN',
      isAvailable: true,
      modifierGroups: [],
    };
    const standaloneTopping = {
      id: 100,
      name: 'Topping Nấm Kim Châm',
      category: { name: 'Topping Mì Cay' },
      price: new Prisma.Decimal('5000.00'),
      station: 'BEP_NAU',
      isAvailable: true,
      modifierGroups: [],
    };
    tx.diningTable.findUnique.mockResolvedValue(null);
    tx.product.findMany
      .mockResolvedValueOnce([friedChicken])
      .mockResolvedValueOnce([friedChicken, standaloneTopping]);

    await expect(
      service.createQrOrder({
        qrToken: 'b'.repeat(64),
        note: 'Thêm 2 Topping Nấm Kim Châm giúp mình',
        items: [{ productId: 99, quantity: 1, modifiers: [] }],
      }),
    ).rejects.toMatchObject({
      status: 422,
      response: {
        code: ErrorCodes.QR_NOTE_CONTAINS_PAID_MODIFIER,
        details: {
          items: expect.arrayContaining([
            expect.objectContaining({ itemIndex: -1, modifierId: 100 }),
          ]),
        },
      },
    });
  });

  it('allows verbatim note when all auto-selected modifiers are included, and enforces BLOCK_AMBIGUOUS until resolved', async () => {
    const drinkWithTwoPearls = {
      id: 202,
      name: 'Hồng Trà Sữa',
      category: { name: 'Trà Sữa' },
      price: new Prisma.Decimal('30000.00'),
      station: 'PHA_CHE',
      isAvailable: true,
      modifierGroups: [
        {
          id: 20,
          name: 'Cỡ ly',
          isRequired: true,
          maxSelect: 1,
          isAutoSelect: false,
          allowSubstitution: false,
          allowQuantity: false,
          modifiers: [
            { id: 2001, name: 'Ly M', extraPrice: new Prisma.Decimal('0.00'), isDefaultChecked: true, isAvailable: true },
          ],
        },
        {
          id: 21,
          name: 'Topping',
          isRequired: false,
          maxSelect: 5,
          isAutoSelect: false,
          allowSubstitution: false,
          allowQuantity: true,
          modifiers: [
            { id: 2101, name: 'Trân châu trắng (5k)', extraPrice: new Prisma.Decimal('5000.00'), isDefaultChecked: false, isAvailable: true },
            { id: 2102, name: 'Trân châu đường đen (8k)', extraPrice: new Prisma.Decimal('8000.00'), isDefaultChecked: false, isAvailable: true },
          ],
        },
      ],
    };

    const { service, tx } = createNoteGuardHarness();
    tx.diningTable.findUnique.mockResolvedValue({
      id: 7,
      name: 'Bàn 07',
      qrToken: 'a'.repeat(64),
      qrRevision: 1,
      status: 'AVAILABLE',
      activeOrderId: null,
    });

    // 1. Comma-list verbatim auto-selected order (Lấy thêm nấm, xúc xích) with 401 & 402 chosen -> allowed!
    tx.product.findMany.mockResolvedValueOnce([noodleProduct]);
    tx.order.create.mockResolvedValueOnce({
      id: 120,
      orderCode: 'HD-20261206-0120',
      orderType: 'DINE_IN',
      orderSource: 'QR_CODE',
      tableId: 7,
      takeawayNumber: null,
      status: 'PENDING',
      totalAmount: new Prisma.Decimal('55000.00'),
    });
    const verbatimOk = await service.createQrOrder({
      qrToken: 'a'.repeat(64),
      items: [
        {
          productId: 11,
          quantity: 1,
          modifiers: [
            { groupId: 1, modifierId: 101 },
            { groupId: 4, modifierId: 401, quantity: 1 },
            { groupId: 4, modifierId: 402, quantity: 1 },
          ],
          itemNote: 'Lấy thêm nấm, xúc xích',
        },
      ],
    });
    expect(verbatimOk).toMatchObject({ orderId: 120, totalAmount: 55000 });

    // 2. Unresolved BLOCK_AMBIGUOUS -> rejected with 422 and modifierId: null
    tx.product.findMany.mockResolvedValueOnce([drinkWithTwoPearls]);
    await expect(
      service.createQrOrder({
        qrToken: 'a'.repeat(64),
        items: [
          {
            productId: 202,
            quantity: 1,
            modifiers: [{ groupId: 20, modifierId: 2001 }],
            itemNote: 'Thêm trân châu',
          },
        ],
      }),
    ).rejects.toMatchObject({
      status: 422,
      response: {
        code: ErrorCodes.QR_NOTE_CONTAINS_PAID_MODIFIER,
        details: {
          items: expect.arrayContaining([
            expect.objectContaining({ modifierId: null }),
          ]),
        },
      },
    });

    // 3. Picking 1 candidate resolves BLOCK_AMBIGUOUS even while keeping verbatim "Thêm trân châu"
    tx.product.findMany.mockResolvedValueOnce([drinkWithTwoPearls]);
    tx.order.create.mockResolvedValueOnce({
      id: 121,
      orderCode: 'HD-20261206-0121',
      orderType: 'DINE_IN',
      orderSource: 'QR_CODE',
      tableId: 7,
      takeawayNumber: null,
      status: 'PENDING',
      totalAmount: new Prisma.Decimal('35000.00'),
    });
    const resolvedPearl = await service.createQrOrder({
      qrToken: 'a'.repeat(64),
      items: [
        {
          productId: 202,
          quantity: 1,
          modifiers: [
            { groupId: 20, modifierId: 2001 },
            { groupId: 21, modifierId: 2101, quantity: 1 },
          ],
          itemNote: 'Thêm trân châu',
        },
      ],
    });
    expect(resolvedPearl).toMatchObject({ orderId: 121, totalAmount: 35000 });
  });
});
