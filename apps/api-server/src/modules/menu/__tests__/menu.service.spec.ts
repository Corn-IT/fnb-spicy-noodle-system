import { NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { signTableGuestSessionToken } from '../../../common/security/table-qr-session.util';
import { signTakeawayGuestSessionToken } from '../../../common/security/takeaway-qr.util';
import { MenuService } from '../menu.service';

const productRow = {
  id: 1,
  name: 'Mì bò',
  price: new Prisma.Decimal('45000.00'),
  station: 'BEP_NAU',
  isAvailable: true,
  imageUrl: null,
  sortOrder: 0,
  modifierGroups: [{
    id: 10,
    name: 'Cấp độ cay',
    isRequired: true,
    maxSelect: 1,
    modifiers: [{ id: 100, name: 'Cấp độ 3', extraPrice: new Prisma.Decimal('0.00') }],
  }],
  comboParents: [],
};

describe('MenuService', () => {
  it('should include out-of-stock products (sortOrder >= 0, isHidden = false) while excluding hidden and archived (-9999) products in getPublicMenu', async () => {
    const outOfStockRow = {
      ...productRow,
      id: 2,
      name: 'Mì tạm hết',
      isAvailable: false,
      isHidden: false,
      sortOrder: 5,
    };
    const hiddenRow = {
      ...productRow,
      id: 4,
      name: 'Mì tạm ẩn',
      isAvailable: false,
      isHidden: true,
      sortOrder: 6,
    };
    const archivedRow = {
      ...productRow,
      id: 3,
      name: 'Mì đã xoá lịch sử',
      isAvailable: false,
      isHidden: true,
      sortOrder: -9999,
    };
    const prisma = {
      diningTable: { findUnique: vi.fn().mockResolvedValue({ id: 7, name: 'Bàn 07', status: 'OCCUPIED', activeOrderId: 42 }) },
      product: { findMany: vi.fn().mockResolvedValue([productRow, outOfStockRow, hiddenRow, archivedRow]) },
    };
    const service = new MenuService(prisma as never);

    const result = await service.getPublicMenu('a'.repeat(64));

    expect(result).toMatchObject({
      table: {
        tableId: 7,
        tableName: 'Bàn 07',
        status: 'OCCUPIED',
        activeOrderId: null,
        isJoinCurrentAvailable: true,
        provisionalPrinted: false,
      },
      activeOrder: null,
      products: [
        { id: 1, price: 45000, isAvailable: true, isHidden: false, modifierGroups: [{ modifiers: [{ extraPrice: 0 }] }], comboItems: [] },
        { id: 2, name: 'Mì tạm hết', isAvailable: false, isHidden: false },
      ],
    });
    expect(prisma.product.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { sortOrder: { gte: 0 }, isHidden: false } }));
  });

  it('should reject an unknown QR token without loading the menu', async () => {
    const prisma = {
      diningTable: { findUnique: vi.fn().mockResolvedValue(null) },
      product: { findMany: vi.fn() },
    };
    const service = new MenuService(prisma as never);

    await expect(service.getPublicMenu('x'.repeat(64))).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.product.findMany).not.toHaveBeenCalled();
  });

  it('should treat malformed QR tokens as an unknown table without querying the database', async () => {
    const prisma = {
      diningTable: { findUnique: vi.fn() },
      product: { findMany: vi.fn() },
    };
    const service = new MenuService(prisma as never);

    await expect(service.getPublicMenu('invalid')).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.diningTable.findUnique).not.toHaveBeenCalled();
  });

  it('should persist a product and all of its modifier and combo configuration atomically', async () => {
    const tx = {
      product: {
        findMany: vi.fn().mockResolvedValue([{ id: 2, station: 'BEP_NAU' }]),
        create: vi.fn().mockResolvedValue({
          ...productRow,
          station: 'COMBO',
          comboParents: [{ childProductId: 2, quantity: 2 }],
        }),
      },
    };
    const prisma = {
      $transaction: vi.fn(async (operation: (client: typeof tx) => Promise<unknown>) => operation(tx)),
    };
    const service = new MenuService(prisma as never);

    await service.createProduct({
      name: 'Combo đôi',
      price: 99000,
      station: 'COMBO',
      comboItems: [{ productId: 2, quantity: 2 }],
      modifierGroups: [{
        name: 'Cấp độ cay', isRequired: true, maxSelect: 1,
        modifiers: [{ name: 'Cấp độ 3', extraPrice: 0 }],
      }],
    });

    expect(prisma.$transaction).toHaveBeenCalledOnce();
    expect(tx.product.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        name: 'Combo đôi',
        comboParents: { create: [{ childProduct: { connect: { id: 2 } }, quantity: 2 }] },
        modifierGroups: { create: [{
          name: 'Cấp độ cay', isRequired: true, maxSelect: 1, sortOrder: 0,
          modifiers: { create: [{ name: 'Cấp độ 3', extraPrice: new Prisma.Decimal('0.00'), sortOrder: 0 }] },
        }] },
      }),
      include: expect.any(Object),
    }));
  });

  it('should reject duplicate normalized topping names before creating a product', async () => {
    const tx = { product: { findMany: vi.fn(), create: vi.fn() } };
    const prisma = {
      $transaction: vi.fn(async (operation: (client: typeof tx) => Promise<unknown>) => operation(tx)),
    };
    const service = new MenuService(prisma as never);

    await expect(service.createProduct({
      name: 'Mì cay',
      price: 45000,
      station: 'BEP_NAU',
      modifierGroups: [{
        name: 'Topping',
        modifiers: [
          { name: 'Thêm Bò Viên', extraPrice: 5000 },
          { name: '  them bo vien  ', extraPrice: 10000 },
        ],
      }],
    })).rejects.toBeInstanceOf(UnprocessableEntityException);

    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(tx.product.create).not.toHaveBeenCalled();
  });

  it('should reject duplicate normalized topping names when updating a product', async () => {
    const prisma = { $transaction: vi.fn() };
    const service = new MenuService(prisma as never);

    await expect(service.updateProduct(1, {
      modifierGroups: [{
        name: 'Topping',
        modifiers: [
          { name: 'Trứng', extraPrice: 5000 },
          { name: 'TRUNG', extraPrice: 5000 },
        ],
      }],
    })).rejects.toBeInstanceOf(UnprocessableEntityException);

    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('should reject a combo containing another combo product', async () => {
    const tx = {
      product: {
        findMany: vi.fn().mockResolvedValue([{ id: 2, station: 'COMBO' }]),
        create: vi.fn(),
      },
    };
    const prisma = {
      $transaction: vi.fn(async (operation: (client: typeof tx) => Promise<unknown>) => operation(tx)),
    };
    const service = new MenuService(prisma as never);

    await expect(service.createProduct({
      name: 'Combo đôi', price: 99000, station: 'COMBO', comboItems: [{ productId: 2, quantity: 1 }],
    })).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(tx.product.create).not.toHaveBeenCalled();
  });

  it('should reject duplicate child productIds inside COMBO items instead of triggering Prisma P2002 500', async () => {
    const tx = {
      product: {
        findMany: vi.fn(),
        create: vi.fn(),
      },
    };
    const prisma = {
      $transaction: vi.fn(async (operation: (client: typeof tx) => Promise<unknown>) => operation(tx)),
    };
    const service = new MenuService(prisma as never);

    await expect(service.createProduct({
      name: 'Combo trùng món',
      price: 99000,
      station: 'COMBO',
      comboItems: [
        { productId: 2, quantity: 1 },
        { productId: 2, quantity: 2 },
      ],
    })).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(tx.product.findMany).not.toHaveBeenCalled();
    expect(tx.product.create).not.toHaveBeenCalled();
  });

  it('should sync non-hidden stations & categories, expose activeOrder, and preserve modifier isAvailable in getPublicMenu', async () => {
    const prisma = {
      diningTable: { findUnique: vi.fn().mockResolvedValue({ id: 5, name: 'Bàn 05', status: 'OCCUPIED', activeOrderId: 900 }) },
      product: {
        findMany: vi.fn().mockResolvedValue([
          {
            ...productRow,
            id: 1,
            station: 'BEP_NAU',
            modifierGroups: [{
              id: 20,
              name: 'Đồ ăn chính',
              isRequired: false,
              maxSelect: 3,
              isAutoSelect: true,
              allowSubstitution: true,
              modifiers: [
                { id: 201, name: 'Tôm', extraPrice: new Prisma.Decimal('0.00'), isDefaultChecked: true, isAvailable: false, defaultSubstituteName: 'Mực' },
                { id: 202, name: 'Mực', extraPrice: new Prisma.Decimal('0.00'), isDefaultChecked: true, isAvailable: true, defaultSubstituteName: 'Tôm' },
              ],
            }],
          },
          {
            ...productRow,
            id: 2,
            station: 'HIDDEN_ST',
          },
        ]),
      },
      masterData: {
        findMany: vi.fn()
          .mockResolvedValueOnce([
            { id: 10, name: 'Bếp Nấu', isActive: true, metadata: { code: 'BEP_NAU', sortOrder: 1 } },
            { id: 11, name: 'Trạm Ẩn', isActive: true, metadata: { code: 'HIDDEN_ST', isHidden: true, sortOrder: 2 } },
          ])
          .mockResolvedValueOnce([
            { id: 100, name: 'Mì Cay', isActive: true, metadata: { code: 'MI_CAY', stationCode: 'BEP_NAU', sortOrder: 1 } },
            { id: 101, name: 'Mục Ẩn', isActive: true, metadata: { code: 'HIDDEN_CAT', isHidden: true, sortOrder: 2 } },
          ]),
      },
      order: {
        findUnique: vi.fn().mockResolvedValue({
          id: 900,
          orderCode: 'HD-20261114-0900',
          status: 'SERVING',
          totalAmount: new Prisma.Decimal('45000.00'),
          createdAt: new Date('2026-11-14T04:00:00.000Z'),
          items: [
            {
              id: 1,
              productId: 1,
              product: { name: 'Mì bò' },
              quantity: 1,
              unitPrice: new Prisma.Decimal('45000.00'),
              batchNo: 1,
              kitchenStatus: 'PRINTED',
              itemNote: null,
              modifiersSnapshot: [{ groupId: 20, modifierId: 202, name: 'Mực', extraPrice: '0.00' }],
              createdAt: new Date('2026-11-14T04:00:00.000Z'),
            },
          ],
        }),
      },
    };
    const service = new MenuService(prisma as never);

    const result = await service.getPublicMenu('b'.repeat(64), { joinCurrentOrder: true });

    expect(result.stations).toEqual([{ id: 10, code: 'BEP_NAU', name: 'Bếp Nấu', sortOrder: 1 }]);
    expect(result.categories).toEqual([{ id: 100, code: 'MI_CAY', name: 'Mì Cay', stationCode: 'BEP_NAU', sortOrder: 1 }]);
    expect(result.products).toHaveLength(1);
    expect(result.products[0]?.modifierGroups[0]?.modifiers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 201, name: 'Tôm', isAvailable: false }),
        expect.objectContaining({ id: 202, name: 'Mực', isAvailable: true }),
      ]),
    );
    expect(result.activeOrder).toMatchObject({
      orderId: 900,
      orderCode: 'HD-20261114-0900',
      status: 'SERVING',
      totalAmount: 45000,
    });
  });

  it('should create new products, update existing products (clearing blank fields), and delete omitted products in importProductsExcel', async () => {
    const tx = {
      product: {
        findMany: vi.fn().mockResolvedValue([
          { ...productRow, id: 1, name: 'Mì bò', subtitle: 'Cay nhẹ', categoryId: 10, sortOrder: 1 },
          { ...productRow, id: 2, name: 'Trà sữa cũ', subtitle: null, categoryId: 10, sortOrder: 2 },
        ]),
        findUnique: vi.fn().mockResolvedValue({ _count: { orderItems: 0, comboChildren: 0 } }),
        update: vi.fn().mockResolvedValue({ ...productRow, id: 1 }),
        create: vi.fn().mockResolvedValue({ ...productRow, id: 3, name: 'Bánh mì mới' }),
        delete: vi.fn().mockResolvedValue({ id: 2 }),
      },
      orderItem: {
        count: vi.fn().mockResolvedValue(0),
      },
      masterData: {
        findMany: vi.fn()
          .mockResolvedValueOnce([{ name: 'Bếp Nấu', metadata: { code: 'BEP_NAU' } }])
          .mockResolvedValueOnce([{ id: 10, name: 'Mì Cay', normalizedName: 'mi cay', isActive: true }]),
        create: vi.fn().mockResolvedValue({ id: 11, name: 'Ăn Sáng', normalizedName: 'an sang', isActive: true }),
      },
    };
    const prisma = {
      $transaction: vi.fn(async (op: (client: typeof tx) => Promise<unknown>) => op(tx)),
    };
    const posSocketGateway = { emitMenuUpdated: vi.fn() };
    const service = new MenuService(prisma as never, posSocketGateway as never);

    const res = await service.importProductsExcel({
      syncMissingAsDeleted: true,
      items: [
        {
          name: 'Mì bò',
          subtitle: null,
          categoryName: null,
          station: 'Bếp Nấu',
          price: 49000,
          modifierGroupsText: null,
          isAvailable: true,
          sortOrder: 1,
        },
        {
          name: 'Bánh mì mới',
          subtitle: 'Giòn nóng',
          categoryName: 'Ăn Sáng',
          station: 'Bếp Chiên',
          price: 30000,
          isAvailable: true,
          sortOrder: 2,
        },
      ],
    });

    expect(res).toEqual({
      createdCount: 1,
      updatedCount: 1,
      deletedCount: 1,
      skippedActiveOrderProducts: [],
    });
    expect(tx.product.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 1 },
      data: expect.objectContaining({
        subtitle: null,
        category: { disconnect: true },
        modifierGroups: { deleteMany: {} },
      }),
    }));
    expect(tx.product.create).toHaveBeenCalledTimes(1);
    expect(tx.product.delete).toHaveBeenCalledWith({ where: { id: 2 } });
    expect(posSocketGateway.emitMenuUpdated).toHaveBeenCalledTimes(1);
  });

  it('never leaks transferred order under old table QR URL and returns signed redirect only for verified old guest tab (anti-IDOR)', async () => {
    const table3Token = 'c'.repeat(64);
    const prisma = {
      diningTable: {
        findUnique: vi.fn().mockResolvedValue({
          id: 1,
          name: 'Bàn 01 mới', qrRevision: 1,
          status: 'AVAILABLE',
          activeOrderId: null,
        }),
      },
      product: { findMany: vi.fn().mockResolvedValue([]) },
      masterData: { findMany: vi.fn().mockResolvedValue([]) },
      order: {
        findUnique: vi
          .fn()
          // 1. Transferred order lookup with valid guestSessionToken -> resolves destination Bàn 03
          .mockResolvedValueOnce({
            id: 700,
            orderCode: 'HD-700',
            orderType: 'DINE_IN',
            tableId: 3,
            takeawayNumber: null,
            status: 'SERVING',
            mergedIntoOrderId: null,
            qrTransferGrants: [{ tableId: 1, qrRevision: 1 }],
            table: { id: 3, name: 'Bàn 03', qrToken: table3Token, qrRevision: 2 },
          })
          // 2. Cross-table IDOR attempt (order 888 never transferred from Bàn 01)
          .mockResolvedValueOnce({
            id: 888,
            orderCode: 'HD-888',
            orderType: 'DINE_IN',
            tableId: 8,
            takeawayNumber: null,
            status: 'SERVING',
            mergedIntoOrderId: null,
            qrTransferGrants: [],
            table: { id: 8, name: 'Bàn 08', qrToken: 'd'.repeat(64), qrRevision: 1 },
          }),
      },
    };
    const service = new MenuService(prisma as never);

    // Without guestSessionToken (fresh scan / unverified F5): Table 1 stays clean AVAILABLE!
    const freshRes = await service.getPublicMenu('ban01-zry8', { activeOrderId: 700 });
    expect(freshRes.table).toMatchObject({ tableName: 'Bàn 01 mới', status: 'AVAILABLE', activeOrderId: null });
    expect(freshRes.activeOrder).toBeNull();
    expect(freshRes.redirect).toBeUndefined();

    // Old guest tab waking up with signed guestSessionToken -> returns redirect to Bàn 03, never Bàn 03's items under Bàn 01!
    const guestToken = signTableGuestSessionToken(700, 1, 1);
    const movedRes = await service.getPublicMenu('ban01-zry8', {
      activeOrderId: 700,
      guestSessionToken: guestToken,
    });
    expect(movedRes.table).toMatchObject({ tableName: 'Bàn 01 mới', status: 'AVAILABLE', activeOrderId: null });
    expect(movedRes.activeOrder).toBeNull();
    expect(movedRes.redirect).toMatchObject({
      targetQrToken: table3Token,
      targetOrderMode: 'DINE_IN',
      targetOrderId: 700,
      targetTableLabel: 'Bàn 03',
      guestSessionToken: signTableGuestSessionToken(700, 3, 2),
    });

    // IDOR attempt even with forged/other orderId returns no activeOrder and no redirect
    const idorToken = signTableGuestSessionToken(888, 1, 1);
    const idorRes = await service.getPublicMenu('ban01-zry8', {
      activeOrderId: 888,
      guestSessionToken: idorToken,
    });
    expect(idorRes.activeOrder).toBeNull();
    expect(idorRes.redirect).toBeUndefined();
  });

  it('redirects swapped guest tab to their new table while keeping physical table clean for new guests', async () => {
    const table2Token = 'b'.repeat(64);
    const prisma = {
      diningTable: {
        findUnique: vi.fn().mockResolvedValue({
          id: 1,
          name: 'Bàn 01',
          status: 'OCCUPIED',
          activeOrderId: 119, qrRevision: 1,
        }),
      },
      product: { findMany: vi.fn().mockResolvedValue([]) },
      masterData: { findMany: vi.fn().mockResolvedValue([]) },
      order: {
        findUnique: vi
          .fn()
          // 1. Old swapped tab (118) with valid token -> resolves to Bàn 02
          .mockResolvedValueOnce({
            id: 118,
            orderCode: 'HD-118',
            orderType: 'DINE_IN',
            tableId: 2,
            takeawayNumber: null,
            status: 'SERVING',
            mergedIntoOrderId: null,
            qrTransferGrants: [{ tableId: 1, qrRevision: 1 }],
            table: { id: 2, name: 'Bàn 02', qrToken: table2Token, qrRevision: 1 },
          })
          // 2. Fresh/join scans at Bàn 01 -> loads Bàn 01's actual order 119
          .mockResolvedValue({
            id: 119,
            orderCode: 'HD-119',
            status: 'SERVING',
            subtotalAmount: new Prisma.Decimal('45000.00'),
            discountAmount: new Prisma.Decimal('0.00'),
            totalAmount: new Prisma.Decimal('45000.00'),
            createdAt: new Date('2026-11-22T05:00:00.000Z'),
            table: { name: 'Bàn 01' },
            items: [
              {
                id: 2,
                productId: 1,
                product: { name: 'Mì bò' },
                quantity: 1,
                unitPrice: new Prisma.Decimal('45000.00'),
                batchNo: 1,
                kitchenStatus: 'PRINTED',
                itemNote: null,
                modifiersSnapshot: [],
                createdAt: new Date('2026-11-22T05:00:00.000Z'),
              },
            ],
          }),
      },
    };
    const service = new MenuService(prisma as never);

    const swappedRes = await service.getPublicMenu('ban01-zry8', {
      activeOrderId: 118,
      guestSessionToken: signTableGuestSessionToken(118, 1, 1),
    });
    expect(swappedRes.activeOrder).toBeNull();
    expect(swappedRes.redirect).toMatchObject({
      targetQrToken: table2Token,
      targetOrderMode: 'DINE_IN',
      targetOrderId: 118,
      targetTableLabel: 'Bàn 02',
    });

    // Anonymous fresh scan hides order 119 by default while offering explicit join-current opt-in
    const newGuestRes = await service.getPublicMenu('ban01-zry8');
    expect(newGuestRes.activeOrder).toBeNull();
    expect(newGuestRes.table.isJoinCurrentAvailable).toBe(true);
    expect(newGuestRes.guestSessionToken).toBeUndefined();
    expect(newGuestRes.redirect).toBeUndefined();

    // Co-diner tapping joinCurrentOrder sees order 119 on Bàn 01 with scoped token
    const joinRes = await service.getPublicMenu('ban01-zry8', { joinCurrentOrder: true });
    expect(joinRes.activeOrder).toMatchObject({
      orderId: 119,
      tableLabel: 'Bàn 01',
      totalAmount: 45000,
    });
    expect(joinRes.guestSessionToken).toBe(signTableGuestSessionToken(119, 1, 1));
    expect(joinRes.redirect).toBeUndefined();
  });

  it('exposes groupJoinWindowEndsAt and privacy-safe activeOrderHint on PENDING & OCCUPIED tables while suppressing them on provisional print or QUEUED (S24-U9/S02)', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-17T12:05:00.000Z'));
    try {
      const orderCreatedAt = new Date('2026-12-17T12:00:00.000Z');
      const productRow = {
        id: 1,
        name: 'Mì Cay Bò',
        subtitle: null,
        categoryId: 10,
        price: { toNumber: () => 55000 },
        station: 'BEP_NAU',
        isAvailable: true,
        isHidden: false,
        sortOrder: 1,
        category: { id: 10, name: 'Mì Cay', isActive: true },
        modifierGroups: [],
        comboParents: [],
      };
      const prisma = {
        diningTable: {
          findUnique: vi.fn().mockResolvedValue({
            id: 4,
            name: 'Bàn 04',
            status: 'PENDING',
            activeOrderId: 401,
            qrRevision: 1,
          }),
        },
        product: { findMany: vi.fn().mockResolvedValue([productRow]) },
        masterData: {
          findUnique: vi.fn().mockResolvedValue({
            isActive: true,
            metadata: { qr: { groupJoinWindowMinutes: 15 } },
          }),
          findMany: vi.fn().mockResolvedValue([]),
        },
        order: {
          findUnique: vi.fn().mockResolvedValue({
            id: 401,
            orderCode: 'HD-401',
            orderType: 'DINE_IN',
            orderSource: 'QR_CODE',
            tableSeatState: 'SEATED',
            tableReleasedAt: null,
            provisionalPrintedAt: null,
            status: 'PENDING',
            subtotalAmount: new Prisma.Decimal('110000'),
            discountAmount: new Prisma.Decimal('0'),
            totalAmount: new Prisma.Decimal('110000'),
            createdAt: orderCreatedAt,
            table: { name: 'Bàn 04' },
            items: [
              {
                id: 1,
                productId: 1,
                quantity: 2,
                unitPrice: new Prisma.Decimal('55000'),
                modifiersSnapshot: [],
                itemNote: null,
                batchNo: 1,
                kitchenStatus: 'NEW',
                createdAt: orderCreatedAt,
                product: { name: 'Mì Cay Bò' },
              },
            ],
          }),
          findFirst: vi.fn().mockResolvedValue(null),
        },
      };
      const svc = new MenuService(prisma as never);
      const res = await svc.getPublicMenu('ban04-aaaa');
      expect(res.table.isJoinCurrentAvailable).toBe(true);
      expect(res.table.groupJoinWindowEndsAt).toBe('2026-12-17T12:15:00.000Z');
      expect(res.table.activeOrderHint).toEqual({
        createdAt: orderCreatedAt.toISOString(),
        itemCount: 2,
      });
      // Privacy-First: activeOrder stays null and no item names/prices/codes leak
      expect(res.activeOrder).toBeNull();
      expect(res.guestSessionToken).toBeUndefined();

      // Past 15-minute window: groupJoinWindowEndsAt becomes null, activeOrderHint & isJoinCurrentAvailable remain available
      vi.setSystemTime(new Date('2026-12-17T12:16:00.000Z'));
      const expiredRes = await svc.getPublicMenu('ban04-aaaa');
      expect(expiredRes.table.groupJoinWindowEndsAt).toBeNull();
      expect(expiredRes.table.isJoinCurrentAvailable).toBe(true);
      expect(expiredRes.table.activeOrderHint).toEqual({
        createdAt: orderCreatedAt.toISOString(),
        itemCount: 2,
      });

      // Provisional printed hides both window & hint
      prisma.order.findUnique.mockResolvedValueOnce({
        id: 401,
        orderCode: 'HD-401',
        orderType: 'DINE_IN',
        orderSource: 'QR_CODE',
        tableSeatState: 'SEATED',
        tableReleasedAt: null,
        provisionalPrintedAt: new Date('2026-12-17T12:04:00.000Z'),
        status: 'SERVING',
        subtotalAmount: new Prisma.Decimal('110000'),
        discountAmount: new Prisma.Decimal('0'),
        totalAmount: new Prisma.Decimal('110000'),
        createdAt: orderCreatedAt,
        table: { name: 'Bàn 04' },
        items: [
          {
            id: 1,
            productId: 1,
            quantity: 2,
            unitPrice: new Prisma.Decimal('55000'),
            modifiersSnapshot: [],
            itemNote: null,
            batchNo: 1,
            kitchenStatus: 'PRINTED',
            createdAt: orderCreatedAt,
            product: { name: 'Mì Cay Bò' },
          },
        ],
      });
      const provRes = await svc.getPublicMenu('ban04-aaaa');
      expect(provRes.table.isJoinCurrentAvailable).toBe(false);
      expect(provRes.table.groupJoinWindowEndsAt).toBeNull();
      expect(provRes.table.activeOrderHint).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('redirects multi-hop MOVE -> MERGE table guest and TAKEAWAY -> DINE_IN guest cleanly', async () => {
    const table1Token = 'a'.repeat(64);
    const table4Token = 'd'.repeat(64);
    const takeawayToken = 'e'.repeat(64);
    const prisma = {
      diningTable: {
        findUnique: vi
          .fn()
          .mockResolvedValueOnce({ id: 2, name: 'Bàn 02', status: 'AVAILABLE', activeOrderId: null, qrRevision: 1 })
          .mockResolvedValueOnce(null),
      },
      product: { findMany: vi.fn().mockResolvedValue([]) },
      masterData: {
        findMany: vi.fn().mockResolvedValue([]),
        findUnique: vi.fn().mockResolvedValue({ isActive: true, metadata: { qrToken: takeawayToken } }),
      },
      order: {
        findUnique: vi
          .fn()
          // Multi-hop: Bàn 2 (order 200) moved to Bàn 4, then merged into order 100 on Bàn 1
          .mockResolvedValueOnce({
            id: 200,
            orderCode: 'HD-200',
            orderType: 'DINE_IN',
            tableId: 4,
            takeawayNumber: null,
            status: 'MERGED',
            mergedIntoOrderId: 100,
            qrTransferGrants: [{ tableId: 2, qrRevision: 1 }],
            table: null,
          })
          .mockResolvedValueOnce({
            id: 100,
            orderCode: 'HD-100',
            orderType: 'DINE_IN',
            tableId: 1,
            takeawayNumber: null,
            status: 'SERVING',
            mergedIntoOrderId: null,
            qrTransferGrants: [{ tableId: 2, qrRevision: 1 }, { tableId: 4, qrRevision: 1 }],
            table: { id: 1, name: 'Bàn 01', qrToken: table1Token, qrRevision: 1 },
          })
          // Takeaway order 300 moved to Bàn 4
          .mockResolvedValueOnce(null) // loadPublicActiveOrder returns null because orderType is DINE_IN now
          .mockResolvedValueOnce({
            id: 300,
            orderCode: 'HD-300',
            orderType: 'DINE_IN',
            status: 'SERVING',
            mergedIntoOrderId: null,
            table: { id: 4, name: 'Bàn 04', qrToken: table4Token, qrRevision: 1 },
          }),
      },
    };
    const service = new MenuService(prisma as never);

    const multiHopRes = await service.getPublicMenu('ban02-p34g', {
      activeOrderId: 200,
      guestSessionToken: signTableGuestSessionToken(200, 2, 1),
    });
    expect(multiHopRes.activeOrder).toBeNull();
    expect(multiHopRes.redirect).toMatchObject({
      targetQrToken: table1Token,
      targetOrderMode: 'DINE_IN',
      targetOrderId: 100,
      targetTableLabel: 'Bàn 01',
    });

    const takeawayMovedRes = await service.getPublicMenu(takeawayToken, {
      activeOrderId: 300,
      guestSessionToken: signTakeawayGuestSessionToken(300, 'HD-300'),
    });
    expect(takeawayMovedRes.activeOrder).toBeNull();
    expect(takeawayMovedRes.redirect).toMatchObject({
      targetQrToken: table4Token,
      targetOrderMode: 'DINE_IN',
      targetOrderId: 300,
      targetTableLabel: 'Bàn 04',
    });
  });

  it('automatically attaches default Size when modifierGroups is omitted for drink categories, but respects explicit empty []', async () => {
    const tx = {
      masterData: {
        findUnique: vi.fn().mockResolvedValue({ name: 'Trà Sữa' }),
      },
      product: {
        findMany: vi.fn().mockResolvedValue([]),
        create: vi.fn()
          .mockResolvedValueOnce({
            ...productRow,
            id: 50,
            name: 'Trà Sữa Mới',
            station: 'PHA_CHE',
            price: new Prisma.Decimal('30000.00'),
            modifierGroups: [
              {
                id: 500,
                name: 'Size',
                isRequired: true,
                maxSelect: 1,
                modifiers: [
                  { id: 501, name: 'Size M', extraPrice: new Prisma.Decimal('0.00'), isDefaultChecked: true },
                  { id: 502, name: 'Size L', extraPrice: new Prisma.Decimal('5000.00'), isDefaultChecked: false },
                ],
              },
            ],
            comboParents: [],
          })
          .mockResolvedValueOnce({
            ...productRow,
            id: 51,
            name: 'Trà Sữa Không Đổi Size',
            station: 'PHA_CHE',
            price: new Prisma.Decimal('30000.00'),
            modifierGroups: [],
            comboParents: [],
          }),
      },
    };
    const prisma = {
      $transaction: vi.fn(async (op: (client: typeof tx) => Promise<unknown>) => op(tx)),
    };
    const service = new MenuService(prisma as never);

    await service.createProduct({
      name: 'Trà Sữa Mới',
      categoryId: 15,
      price: 30000,
      station: 'PHA_CHE',
    });

    expect(tx.product.create).toHaveBeenNthCalledWith(1, expect.objectContaining({
      data: expect.objectContaining({
        modifierGroups: {
          create: [
            expect.objectContaining({
              name: 'Size',
              isRequired: true,
              maxSelect: 1,
              sortOrder: 0,
              modifiers: {
                create: [
                  expect.objectContaining({ name: 'Size M', extraPrice: new Prisma.Decimal(0), isDefaultChecked: true, sortOrder: 0 }),
                  expect.objectContaining({ name: 'Size L', extraPrice: new Prisma.Decimal(5000), sortOrder: 1 }),
                ],
              },
            }),
          ],
        },
      }),
    }));

    const explicitEmptyRes = await service.createProduct({
      name: 'Trà Sữa Không Đổi Size',
      categoryId: 15,
      price: 30000,
      station: 'PHA_CHE',
      modifierGroups: [],
    });
    expect(explicitEmptyRes.modifierGroups).toEqual([]);
    expect(tx.product.create).toHaveBeenNthCalledWith(2, expect.objectContaining({
      data: expect.objectContaining({
        modifierGroups: { create: [] },
      }),
    }));
  });

  it('should persist allowedSubstituteNames matrix and return parsed allowlists in toProduct', async () => {
    const tx = {
      product: {
        findMany: vi.fn().mockResolvedValue([]),
        create: vi.fn().mockResolvedValue({
          id: 50,
          name: 'Mì Cay Hải Sản',
          subtitle: null,
          categoryId: 1,
          category: { id: 1, name: 'Mì Cay', isActive: true },
          price: new Prisma.Decimal('69000.00'),
          station: 'BEP_NAU',
          isAvailable: true,
          imageUrl: null,
          sortOrder: 1,
          modifierGroups: [
            {
              id: 30,
              name: 'Đồ ăn món chính',
              isRequired: false,
              maxSelect: 3,
              isAutoSelect: true,
              allowSubstitution: true,
              modifiers: [
                {
                  id: 301,
                  name: 'Ngao',
                  extraPrice: new Prisma.Decimal('0.00'),
                  isDefaultChecked: true,
                  isAvailable: true,
                  defaultSubstituteName: null,
                  allowedSubstituteNames: [],
                },
                {
                  id: 302,
                  name: 'Tôm',
                  extraPrice: new Prisma.Decimal('0.00'),
                  isDefaultChecked: true,
                  isAvailable: true,
                  defaultSubstituteName: 'Mực',
                  allowedSubstituteNames: ['Mực'],
                },
                {
                  id: 303,
                  name: 'Mực',
                  extraPrice: new Prisma.Decimal('0.00'),
                  isDefaultChecked: true,
                  isAvailable: true,
                  defaultSubstituteName: 'Tôm',
                  allowedSubstituteNames: ['Tôm', 'Ngao'],
                },
              ],
            },
          ],
          comboParents: [],
        }),
      },
    };
    const prisma = {
      $transaction: vi.fn(async (op: (client: typeof tx) => Promise<unknown>) => op(tx)),
    };
    const service = new MenuService(prisma as never);

    const created = await service.createProduct({
      name: 'Mì Cay Hải Sản',
      price: 69000,
      station: 'BEP_NAU',
      modifierGroups: [
        {
          name: 'Đồ ăn món chính',
          isRequired: false,
          maxSelect: 3,
          isAutoSelect: true,
          allowSubstitution: true,
          modifiers: [
            {
              name: 'Ngao',
              extraPrice: 0,
              isDefaultChecked: true,
              isAvailable: true,
              defaultSubstituteName: null,
              allowedSubstituteNames: [],
            },
            {
              name: 'Tôm',
              extraPrice: 0,
              isDefaultChecked: true,
              isAvailable: true,
              defaultSubstituteName: 'Mực',
              allowedSubstituteNames: ['Mực'],
            },
            {
              name: 'Mực',
              extraPrice: 0,
              isDefaultChecked: true,
              isAvailable: true,
              defaultSubstituteName: 'Tôm',
              allowedSubstituteNames: ['Tôm', 'Ngao'],
            },
          ],
        },
      ],
    });

    expect(tx.product.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        modifierGroups: {
          create: [
            expect.objectContaining({
              allowSubstitution: true,
              modifiers: {
                create: expect.arrayContaining([
                  expect.objectContaining({ name: 'Ngao', allowedSubstituteNames: [] }),
                  expect.objectContaining({ name: 'Tôm', defaultSubstituteName: 'Mực', allowedSubstituteNames: ['Mực'] }),
                  expect.objectContaining({ name: 'Mực', defaultSubstituteName: 'Tôm', allowedSubstituteNames: ['Tôm', 'Ngao'] }),
                ]),
              },
            }),
          ],
        },
      }),
    }));
    expect(created.modifierGroups[0]?.modifiers[0]?.allowedSubstituteNames).toEqual([]);
    expect(created.modifierGroups[0]?.modifiers[1]?.allowedSubstituteNames).toEqual(['Mực']);
  });

  it('should reject self-substitution, unknown targets, or default omitted from allowedSubstituteNames', async () => {
    const prisma = { $transaction: vi.fn() };
    const service = new MenuService(prisma as never);

    await expect(service.createProduct({
      name: 'Mì Hải Sản',
      price: 69000,
      station: 'BEP_NAU',
      modifierGroups: [{
        name: 'Đồ ăn chính',
        allowSubstitution: true,
        modifiers: [
          { name: 'Ngao', extraPrice: 0, allowedSubstituteNames: [], defaultSubstituteName: 'Tôm' },
          { name: 'Tôm', extraPrice: 0, allowedSubstituteNames: ['Mực'], defaultSubstituteName: 'Mực' },
          { name: 'Mực', extraPrice: 0, allowedSubstituteNames: ['Tôm'], defaultSubstituteName: 'Tôm' },
        ],
      }],
    })).rejects.toBeInstanceOf(UnprocessableEntityException);

    await expect(service.updateProduct(1, {
      modifierGroups: [{
        name: 'Đồ ăn chính',
        allowSubstitution: true,
        modifiers: [
          { name: 'Tôm', extraPrice: 0, allowedSubstituteNames: ['Tôm'], defaultSubstituteName: 'Tôm' },
          { name: 'Mực', extraPrice: 0, allowedSubstituteNames: ['Tôm'], defaultSubstituteName: 'Tôm' },
        ],
      }],
    })).rejects.toBeInstanceOf(UnprocessableEntityException);

    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('should invalidate cached getPublicMenu catalog immediately whenever PosSocketGateway.emitMenuUpdated bumps revision', async () => {
    let revision = 0;
    const fakeGateway = {
      getMenuCatalogRevision: () => revision,
      emitMenuUpdated: () => {
        revision += 1;
      },
    };
    const findManyProducts = vi.fn().mockResolvedValue([productRow]);
    const prisma = {
      diningTable: { findUnique: vi.fn().mockResolvedValue({ id: 7, name: 'Bàn 07', status: 'AVAILABLE', activeOrderId: null }) },
      product: { findMany: findManyProducts },
    };
    const service = new MenuService(prisma as never, fakeGateway as never);

    // First call populates cache; second call hits cache
    await service.getPublicMenu('a'.repeat(64));
    await service.getPublicMenu('a'.repeat(64));
    expect(findManyProducts).toHaveBeenCalledTimes(1);

    // External MDM / Menu mutation calls emitMenuUpdated() -> bumps revision -> forces fresh DB read
    fakeGateway.emitMenuUpdated();
    await service.getPublicMenu('a'.repeat(64));
    expect(findManyProducts).toHaveBeenCalledTimes(2);
  });

  it('should preserve existing comboItems on partial COMBO updates while still rejecting empty COMBO conversions', async () => {
    const comboProduct = {
      ...productRow,
      id: 50,
      name: 'Combo Đặc Biệt',
      station: 'COMBO',
      comboParents: [{ childProductId: 1, quantity: 2 }],
      modifierGroups: [],
    };
    const nonComboProduct = {
      ...productRow,
      id: 51,
      station: 'BEP_NAU',
      comboParents: [],
      modifierGroups: [],
    };

    const tx = {
      product: {
        findUnique: vi
          .fn()
          .mockResolvedValueOnce(comboProduct)
          .mockResolvedValueOnce(nonComboProduct),
        update: vi.fn().mockResolvedValue({ ...comboProduct, isAvailable: false }),
      },
      comboItem: { deleteMany: vi.fn() },
    };
    const prisma = {
      $transaction: vi.fn(async (op: (client: typeof tx) => Promise<unknown>) => op(tx)),
    };
    const service = new MenuService(prisma as never);

    const toggled = await service.updateProduct(50, { isAvailable: false });
    expect(toggled.isAvailable).toBe(false);
    expect(toggled.comboItems).toEqual([{ productId: 1, quantity: 2 }]);

    // Converting a regular product to COMBO without comboItems still rejects validation (422)
    await expect(service.updateProduct(51, { station: 'COMBO' })).rejects.toMatchObject({ status: 422 });
  });

  it('should enforce deleteProduct active-order & combo-child guards, soft-archive historical items, and hard-delete unused items', async () => {
    const prismaActiveOrder = {
      $transaction: vi.fn(async (op: (client: unknown) => Promise<unknown>) =>
        op({
          product: { findUnique: vi.fn().mockResolvedValue({ id: 1, name: 'Mì Cay', _count: { orderItems: 0, comboChildren: 0 } }) },
          orderItem: { count: vi.fn().mockResolvedValue(2) },
        }),
      ),
    };
    await expect(new MenuService(prismaActiveOrder as never).deleteProduct(1))
      .rejects.toMatchObject({ response: { code: 'PRODUCT_IN_ACTIVE_ORDER' } });

    const prismaInCombo = {
      $transaction: vi.fn(async (op: (client: unknown) => Promise<unknown>) =>
        op({
          product: { findUnique: vi.fn().mockResolvedValue({ id: 2, name: 'Xúc Xích', _count: { orderItems: 0, comboChildren: 1 } }) },
          orderItem: { count: vi.fn().mockResolvedValue(0) },
          comboItem: { count: vi.fn().mockResolvedValue(1) },
        }),
      ),
    };
    await expect(new MenuService(prismaInCombo as never).deleteProduct(2))
      .rejects.toMatchObject({ response: { code: 'PRODUCT_IN_COMBO' } });

    const historicalUpdate = vi.fn().mockResolvedValue({ id: 3 });
    const prismaHistorical = {
      $transaction: vi.fn(async (op: (client: unknown) => Promise<unknown>) =>
        op({
          product: {
            findUnique: vi.fn().mockResolvedValue({ id: 3, name: 'Trà Đào Cũ', _count: { orderItems: 5, comboChildren: 0 } }),
            update: historicalUpdate,
          },
          orderItem: { count: vi.fn().mockResolvedValue(0) },
        }),
      ),
    };
    const resArchive = await new MenuService(prismaHistorical as never).deleteProduct(3);
    expect(resArchive.deleted).toBe(true);
    expect(historicalUpdate).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ isAvailable: false, sortOrder: -9999 }),
    }));
  });

  it('lists active products, records field change diffs in updateProduct, and runs importProductsExcel sync', async () => {
    const gateway = { emitMenuUpdated: vi.fn() };
    const auditLog = { record: vi.fn() };
    const comboDeleteMany = vi.fn().mockResolvedValue({ count: 1 });
    const existingProduct = {
      id: 77,
      categoryId: 10,
      category: { id: 10, name: 'Mỳ Cay', isActive: true, metadata: { defaultStation: 'BEP_NAU' } },
      station: 'COMBO',
      name: 'Combo Mì Bò',
      subtitle: 'Cũ',
      price: new Prisma.Decimal('80000'),
      isAvailable: true,
      sortOrder: 1,
      imageUrl: null,
      modifierGroups: [
        {
          id: 1,
          name: 'Cấp độ',
          isRequired: true,
          maxSelect: 1,
          isAutoSelect: false,
          allowSubstitution: false,
          modifiers: [{ id: 11, name: 'Trứng', extraPrice: new Prisma.Decimal('0'), isDefaultChecked: false, isAvailable: true, isHidden: false }],
        },
      ],
      comboParents: [{ childProductId: 1, quantity: 1 }],
    };
    const updatedProduct = {
      ...existingProduct,
      comboParents: [],
      categoryId: 20,
      category: { id: 20, name: 'Trà Trái Cây', isActive: true, metadata: { defaultStation: 'PHA_CHE' } },
      station: 'BEP_NAU',
      name: 'Mì Bò Đặc Biệt',
      subtitle: 'Mới',
      price: new Prisma.Decimal('95000'),
      isAvailable: false,
      modifierGroups: [
        {
          id: 2,
          name: 'Topping',
          isRequired: false,
          maxSelect: 3,
          isAutoSelect: false,
          allowSubstitution: false,
          modifiers: [{ id: 12, name: 'Trứng', extraPrice: new Prisma.Decimal('10000'), isDefaultChecked: false, isAvailable: false, isHidden: false }],
        },
      ],
    };

    const tx = {
      product: {
        findMany: vi.fn().mockResolvedValue([existingProduct]),
        findUnique: vi.fn().mockResolvedValue(existingProduct),
        create: vi.fn().mockResolvedValue({ ...existingProduct, id: 88, name: 'Trà Đào Mới', station: 'PHA_CHE', modifierGroups: [], comboParents: [] }),
        update: vi.fn().mockResolvedValue(updatedProduct),
        delete: vi.fn().mockResolvedValue({ id: 77 }),
      },
      comboItem: { deleteMany: comboDeleteMany },
      masterData: {
        findMany: vi.fn()
          .mockResolvedValueOnce([{ name: 'Pha Chế', metadata: { code: 'PHA_CHE' } }])
          .mockResolvedValueOnce([{ id: 10, name: 'Trà Trái Cây', normalizedName: 'tra trai cay', isActive: false }]),
        update: vi.fn().mockResolvedValue({ id: 10, isActive: true }),
        create: vi.fn().mockResolvedValue({ id: 30, name: 'Trà Sữa', normalizedName: 'tra sua', isActive: true }),
      },
      orderItem: { count: vi.fn().mockResolvedValue(0) },
    };
    const prisma = {
      ...tx,
      product: { ...tx.product, findMany: vi.fn().mockResolvedValue([updatedProduct]) },
      $transaction: vi.fn(async (op: (client: typeof tx) => Promise<unknown>) => op(tx)),
    };

    const svc = new MenuService(prisma as never, gateway as never, auditLog as never);
    const listed = await svc.listProducts();
    expect(listed[0]?.name).toBe('Mì Bò Đặc Biệt');

    const res = await svc.updateProduct(
      77,
      {
        name: 'Mì Bò Đặc Biệt',
        subtitle: 'Mới',
        categoryId: 20,
        price: 95000,
        station: 'BEP_NAU',
        isAvailable: false,
        modifierGroups: [
          {
            name: 'Topping',
            isRequired: false,
            maxSelect: 3,
            modifiers: [{ name: 'Trứng', extraPrice: 10000, isAvailable: false }],
          },
        ],
      },
      { id: 1, employeeId: 1, username: 'admin', isSuperAdmin: true } as never,
    );
    expect(res.price).toBe(95000);
    expect(comboDeleteMany).toHaveBeenCalledWith({ where: { parentProductId: 77 } });
    expect(auditLog.record).toHaveBeenCalledWith(expect.objectContaining({
      module: 'MENU',
      action: 'Cập nhật món ăn',
    }));

    const importSummary = await svc.importProductsExcel(
      {
        items: [
          { name: 'Combo Mì Bò', station: 'BEP_NAU', categoryName: 'Trà Trái Cây', price: 85000, isAvailable: true, sortOrder: 1, subtitle: '', modifierGroupsText: '' },
          { name: 'Trà Sữa Trân Châu', station: 'Pha Chế', categoryName: 'Trà Sữa', price: 32000, isAvailable: true, sortOrder: 2 },
        ],
        syncMissingAsDeleted: true,
      },
      { id: 1, employeeId: 1, username: 'admin', isSuperAdmin: true } as never,
    );
    expect(importSummary).toMatchObject({ createdCount: 1, updatedCount: 1 });
  });

  it('rejects malformed importProductsExcel input with 422 and resolves BEP_CHIEN / custom station codes', async () => {
    const svcEmpty = new MenuService({} as never);
    await expect(
      svcEmpty.importProductsExcel({ items: [{ name: '', price: -1, station: 'BEP_NAU', isAvailable: true, sortOrder: 0 }], syncMissingAsDeleted: false }),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);

    const created: Array<{ station: string; name: string }> = [];
    const tx = {
      product: {
        findMany: vi.fn().mockResolvedValue([]),
        create: vi.fn(async ({ data }: { data: { station: string; name: string } }) => {
          created.push(data);
          return { ...productRow, id: created.length + 10, name: data.name, station: data.station, modifierGroups: [], comboParents: [] };
        }),
      },
      masterData: {
        findMany: vi
          .fn()
          .mockResolvedValueOnce([
            { name: 'Quầy Tráng Miệng', metadata: { stationCode: 'BEP_TRANG_MIENG' } },
          ])
          .mockResolvedValueOnce([]),
        create: vi.fn().mockResolvedValue({ id: 55, name: 'Ăn Vặt', normalizedName: 'an vat', isActive: true }),
      },
      orderItem: { count: vi.fn().mockResolvedValue(0) },
    };
    const prisma = {
      ...tx,
      $transaction: vi.fn(async (cb: (client: typeof tx) => Promise<unknown>) => cb(tx)),
    };
    const svc = new MenuService(prisma as never);
    const res = await svc.importProductsExcel({
      items: [
        { name: 'Khoai Tây Chiên', station: 'Bếp Chiên', price: 35000, isAvailable: true, sortOrder: 1 },
        { name: 'Bingsu Xoài', station: 'Quầy Tráng Miệng', price: 45000, isAvailable: true, sortOrder: 2 },
        { name: 'Canh Kim Chi', station: 'Trạm Không Rõ', price: 40000, isAvailable: true, sortOrder: 3 },
      ],
      syncMissingAsDeleted: false,
    });

    expect(res.createdCount).toBe(3);
    expect(created.map((c) => c.station)).toEqual(['BEP_CHIEN', 'BEP_TRANG_MIENG', 'BEP_NAU']);
  });

  it('guards updateProduct (404 / missing combo items) and deleteProduct (404 / active order / combo parent / historical archive / clean delete)', async () => {
    const productUpdate = vi.fn();
    const productDelete = vi.fn().mockResolvedValue({ id: 12 });
    const comboDeleteMany = vi.fn().mockResolvedValue({ count: 1 });
    const orderItemCount = vi.fn();
    const comboItemCount = vi.fn();
    const productFindUnique = vi.fn();
    const auditLog = { record: vi.fn().mockResolvedValue(undefined) };

    const tx = {
      product: { findUnique: productFindUnique, update: productUpdate, delete: productDelete },
      orderItem: { count: orderItemCount },
      comboItem: { count: comboItemCount, deleteMany: comboDeleteMany },
    };
    const prisma = {
      $transaction: vi.fn(async (cb: (client: typeof tx) => Promise<unknown>) => cb(tx)),
    };
    const svc = new MenuService(prisma as never, undefined, auditLog as never);

    productFindUnique.mockResolvedValueOnce(null);
    await expect(svc.updateProduct(999, { name: 'Không tồn tại' })).rejects.toBeInstanceOf(NotFoundException);

    await expect(svc.updateProduct(1, { name: 'Combo rỗng', station: 'COMBO' })).rejects.toMatchObject({ status: 422 });

    productFindUnique.mockResolvedValueOnce(null);
    await expect(svc.deleteProduct(999)).rejects.toBeInstanceOf(NotFoundException);

    productFindUnique.mockResolvedValueOnce({ ...productRow, _count: { orderItems: 2, comboChildren: 0 } });
    orderItemCount.mockResolvedValueOnce(1);
    await expect(svc.deleteProduct(1)).rejects.toMatchObject({
      status: 400,
      response: expect.objectContaining({ code: 'PRODUCT_IN_ACTIVE_ORDER' }),
    });

    productFindUnique.mockResolvedValueOnce({ ...productRow, _count: { orderItems: 0, comboChildren: 1 } });
    orderItemCount.mockResolvedValueOnce(0);
    comboItemCount.mockResolvedValueOnce(1);
    await expect(svc.deleteProduct(1)).rejects.toMatchObject({
      status: 400,
      response: expect.objectContaining({ code: 'PRODUCT_IN_COMBO' }),
    });

    productFindUnique.mockResolvedValueOnce({ ...productRow, id: 11, name: 'Mì Cũ', _count: { orderItems: 3, comboChildren: 0 } });
    orderItemCount.mockResolvedValueOnce(0);
    await expect(svc.deleteProduct(11)).resolves.toMatchObject({ deleted: true, id: 11 });
    expect(productUpdate).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 11 }, data: expect.objectContaining({ sortOrder: -9999 }) }));

    productFindUnique.mockResolvedValueOnce({ ...productRow, id: 12, name: 'Mì Mới', _count: { orderItems: 0, comboChildren: 0 } });
    orderItemCount.mockResolvedValueOnce(0);
    await expect(svc.deleteProduct(12)).resolves.toMatchObject({ deleted: true, id: 12 });
    expect(productDelete).toHaveBeenCalledWith({ where: { id: 12 } });
  });

  it('persists allowQuantity, validates incompatible flags, and exposes quantity>1 in activeOrder', async () => {
    const createFn = vi.fn().mockResolvedValue({
      ...productRow,
      id: 88,
      modifierGroups: [
        {
          id: 40,
          name: 'Đồ ăn thêm',
          isRequired: false,
          maxSelect: 10,
          isAutoSelect: false,
          allowSubstitution: false,
          allowQuantity: true,
          modifiers: [
            { id: 401, name: 'Xúc xích (5k)', extraPrice: new Prisma.Decimal('5000.00'), isDefaultChecked: false, isAvailable: true, defaultSubstituteName: null, allowedSubstituteNames: [] },
          ],
        },
      ],
    });
    const tx = {
      product: { findMany: vi.fn().mockResolvedValue([]), create: createFn },
    };
    const prisma = {
      $transaction: vi.fn(async (cb: (client: typeof tx) => Promise<unknown>) => cb(tx)),
      diningTable: {
        findUnique: vi.fn().mockResolvedValue({ id: 7, name: 'Bàn 07', status: 'OCCUPIED', activeOrderId: 91 }),
      },
      product: { findMany: vi.fn().mockResolvedValue([productRow]) },
      masterData: { findMany: vi.fn().mockResolvedValue([]) },
      order: {
        findUnique: vi.fn().mockResolvedValue({
          id: 91,
          orderCode: 'HD-91',
          status: 'SERVING',
          totalAmount: new Prisma.Decimal('65000.00'),
          createdAt: new Date('2026-12-05T03:00:00.000Z'),
          items: [
            {
              id: 501,
              productId: 88,
              product: { name: 'Mì Cay' },
              quantity: 1,
              unitPrice: new Prisma.Decimal('65000.00'),
              batchNo: 1,
              kitchenStatus: 'NEW',
              itemNote: null,
              modifiersSnapshot: [
                { groupId: 40, modifierId: 401, name: 'Bò Mỹ (10k)', extraPrice: 10000 },
                { groupId: 40, modifierId: 402, name: 'Xúc xích (5k)', extraPrice: 5000, quantity: 2 },
              ],
              createdAt: new Date('2026-12-05T03:00:00.000Z'),
            },
          ],
        }),
      },
    };
    const svc = new MenuService(prisma as never);

    // Invalid combinations rejected before DB write
    await expect(svc.createProduct({
      name: 'Mì lỗi maxSelect',
      price: 45000,
      station: 'BEP_NAU',
      modifierGroups: [{ name: 'Đồ ăn thêm', maxSelect: 1, allowQuantity: true, modifiers: [{ name: 'Xúc xích', extraPrice: 5000 }] }],
    })).rejects.toBeInstanceOf(UnprocessableEntityException);

    await expect(svc.createProduct({
      name: 'Mì lỗi substitution',
      price: 45000,
      station: 'BEP_NAU',
      modifierGroups: [{ name: 'Đồ ăn thêm', maxSelect: 5, allowSubstitution: true, allowQuantity: true, modifiers: [{ name: 'Xúc xích', extraPrice: 5000 }] }],
    })).rejects.toBeInstanceOf(UnprocessableEntityException);

    await expect(svc.createProduct({
      name: 'Mì lỗi autoSelect',
      price: 45000,
      station: 'BEP_NAU',
      modifierGroups: [{ name: 'Đồ ăn thêm', maxSelect: 5, isAutoSelect: true, allowQuantity: true, modifiers: [{ name: 'Xúc xích', extraPrice: 5000 }] }],
    })).rejects.toBeInstanceOf(UnprocessableEntityException);

    const created = await svc.createProduct({
      name: 'Mì Sườn Sụn',
      price: 45000,
      station: 'BEP_NAU',
      modifierGroups: [{
        name: 'Đồ ăn thêm',
        isRequired: false,
        maxSelect: 10,
        allowQuantity: true,
        modifiers: [{ name: 'Xúc xích (5k)', extraPrice: 5000 }],
      }],
    });
    expect(created.modifierGroups[0]?.allowQuantity).toBe(true);
    expect(createFn).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        modifierGroups: {
          create: [expect.objectContaining({ allowQuantity: true, maxSelect: 10 })],
        },
      }),
    }));

    const pub = await svc.getPublicMenu('c'.repeat(64), { joinCurrentOrder: true });
    expect(pub.activeOrder?.items[0]?.modifiers).toEqual([
      { groupId: 40, modifierId: 401, name: 'Bò Mỹ (10k)', extraPrice: 10000 },
      { groupId: 40, modifierId: 402, name: 'Xúc xích (5k)', extraPrice: 5000, quantity: 2 },
    ]);
    expect('quantity' in (pub.activeOrder?.items[0]?.modifiers[0] ?? {})).toBe(false);
  });

  it('preserves existing group/modifier IDs on updateProduct (reorder, toggle stock, add/delete) and blocks cross-product IDOR IDs', async () => {
    const existingProduct = {
      ...productRow,
      id: 77,
      modifierGroups: [
        {
          id: 10,
          name: 'Độ cay',
          isRequired: true,
          maxSelect: 1,
          isAutoSelect: false,
          allowSubstitution: false,
          allowQuantity: false,
          sortOrder: 0,
          modifiers: [
            { id: 101, name: 'Cấp 0', extraPrice: new Prisma.Decimal('0'), isDefaultChecked: true, isAvailable: true, defaultSubstituteName: null, allowedSubstituteNames: null, sortOrder: 0 },
            { id: 102, name: 'Cấp 1', extraPrice: new Prisma.Decimal('0'), isDefaultChecked: false, isAvailable: true, defaultSubstituteName: null, allowedSubstituteNames: null, sortOrder: 1 },
          ],
        },
        {
          id: 20,
          name: 'Đồ ăn thêm',
          isRequired: false,
          maxSelect: 5,
          isAutoSelect: false,
          allowSubstitution: false,
          allowQuantity: true,
          sortOrder: 1,
          modifiers: [
            { id: 201, name: 'Xúc xích', extraPrice: new Prisma.Decimal('5000'), isDefaultChecked: false, isAvailable: true, defaultSubstituteName: null, allowedSubstituteNames: null, sortOrder: 0 },
            { id: 202, name: 'Bò Mỹ', extraPrice: new Prisma.Decimal('10000'), isDefaultChecked: false, isAvailable: true, defaultSubstituteName: null, allowedSubstituteNames: null, sortOrder: 1 },
          ],
        },
      ],
    };

    const productUpdate = vi.fn().mockResolvedValue(existingProduct);
    const tx = {
      product: {
        findUnique: vi.fn().mockResolvedValue(existingProduct),
        update: productUpdate,
      },
    };
    const prisma = {
      $transaction: vi.fn(async (op: (client: typeof tx) => Promise<unknown>) => op(tx)),
    };
    const svc = new MenuService(prisma as never);

    // 1. Reorder groups (20 first, 10 second), reorder/edit modifiers in 20, remove 102, add new mod in 10
    await svc.updateProduct(77, {
      modifierGroups: [
        {
          id: 20,
          name: 'Đồ ăn thêm',
          isRequired: false,
          maxSelect: 6,
          allowQuantity: true,
          modifiers: [
            { id: 202, name: 'Bò Mỹ', extraPrice: 12000, isAvailable: false },
            { id: 201, name: 'Xúc xích', extraPrice: 5000, isAvailable: true },
          ],
        },
        {
          id: 10,
          name: 'Độ cay',
          isRequired: true,
          maxSelect: 1,
          modifiers: [
            { id: 101, name: 'Cấp 0', extraPrice: 0, isDefaultChecked: true, isAvailable: true },
            { name: 'Cấp 3 mới', extraPrice: 0, isDefaultChecked: false, isAvailable: true },
          ],
        },
      ],
    });

    expect(productUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 77 },
        data: expect.objectContaining({
          modifierGroups: {
            update: [
              {
                where: { id: 20 },
                data: expect.objectContaining({
                  sortOrder: 0,
                  maxSelect: 6,
                  modifiers: {
                    update: [
                      {
                        where: { id: 202 },
                        data: expect.objectContaining({ name: 'Bò Mỹ', isAvailable: false, sortOrder: 0 }),
                      },
                      {
                        where: { id: 201 },
                        data: expect.objectContaining({ name: 'Xúc xích', isAvailable: true, sortOrder: 1 }),
                      },
                    ],
                  },
                }),
              },
              {
                where: { id: 10 },
                data: expect.objectContaining({
                  sortOrder: 1,
                  modifiers: {
                    deleteMany: { id: { in: [102] } },
                    update: [
                      {
                        where: { id: 101 },
                        data: expect.objectContaining({ name: 'Cấp 0', isDefaultChecked: true, sortOrder: 0 }),
                      },
                    ],
                    create: [
                      expect.objectContaining({ name: 'Cấp 3 mới', sortOrder: 1 }),
                    ],
                  },
                }),
              },
            ],
          },
        }),
      }),
    );

    // 2. Legacy caller omitting IDs still matches existing IDs 1-1 by normalized name
    productUpdate.mockClear();
    await svc.updateProduct(77, {
      modifierGroups: [
        {
          name: 'do cay',
          isRequired: true,
          maxSelect: 1,
          modifiers: [{ name: 'cap 0', extraPrice: 0, isDefaultChecked: true }],
        },
      ],
    });
    expect(productUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          modifierGroups: {
            deleteMany: { id: { in: [20] } },
            update: [
              expect.objectContaining({
                where: { id: 10 },
                data: expect.objectContaining({
                  modifiers: expect.objectContaining({
                    deleteMany: { id: { in: [102] } },
                    update: [expect.objectContaining({ where: { id: 101 } })],
                  }),
                }),
              }),
            ],
          },
        }),
      }),
    );

    // 3. Anti-IDOR: foreign group.id or foreign modifier.id -> 422 before write
    productUpdate.mockClear();
    await expect(
      svc.updateProduct(77, {
        modifierGroups: [
          {
            id: 9999,
            name: 'Nhóm của món khác',
            modifiers: [{ name: 'Hack', extraPrice: 0 }],
          },
        ],
      }),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(productUpdate).not.toHaveBeenCalled();

    await expect(
      svc.updateProduct(77, {
        modifierGroups: [
          {
            id: 10,
            name: 'Độ cay',
            modifiers: [{ id: 201, name: 'Xúc xích thuộc nhóm 20', extraPrice: 5000 }],
          },
        ],
      }),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(productUpdate).not.toHaveBeenCalled();
  });

  it('persists defaultSubstituteName transitions (target <-> null) and records modifier default changes in audit log', async () => {
    const gateway = { emitMenuUpdated: vi.fn() };
    const auditLog = { record: vi.fn().mockResolvedValue(undefined) };

    const makeRecord = (tomDefault: string | null) => ({
      id: 4,
      name: 'Mì Hải Sản',
      subtitle: 'Ngao, tôm, mực',
      price: new Prisma.Decimal('69000.00'),
      station: 'BEP_NAU',
      categoryId: 10,
      category: { name: 'Mì Cay' },
      isAvailable: true,
      sortOrder: 4,
      imageUrl: null,
      modifierGroups: [
        {
          id: 417,
          name: 'Đồ ăn món chính',
          sortOrder: 0,
          isRequired: false,
          maxSelect: 3,
          isAutoSelect: true,
          allowSubstitution: true,
          allowQuantity: false,
          modifiers: [
            {
              id: 1384,
              name: 'Ngao',
              sortOrder: 0,
              extraPrice: new Prisma.Decimal('0'),
              isDefaultChecked: true,
              isAvailable: true,
              isHidden: false,
              defaultSubstituteName: null,
              allowedSubstituteNames: [],
            },
            {
              id: 1385,
              name: 'Tôm',
              sortOrder: 1,
              extraPrice: new Prisma.Decimal('0'),
              isDefaultChecked: true,
              isAvailable: true,
              isHidden: false,
              defaultSubstituteName: tomDefault,
              allowedSubstituteNames: ['Ngao', 'Mực'],
            },
            {
              id: 1386,
              name: 'Mực',
              sortOrder: 2,
              extraPrice: new Prisma.Decimal('0'),
              isDefaultChecked: true,
              isAvailable: true,
              isHidden: false,
              defaultSubstituteName: 'Tôm',
              allowedSubstituteNames: ['Ngao', 'Tôm'],
            },
          ],
        },
      ],
      comboParents: [],
    });

    const initialProduct = makeRecord(null);
    const updatedToNgao = makeRecord('Ngao');
    const updatedToNull = makeRecord(null);

    const tx = {
      product: {
        findUnique: vi
          .fn()
          .mockResolvedValueOnce(initialProduct)
          .mockResolvedValueOnce(updatedToNgao),
        update: vi
          .fn()
          .mockResolvedValueOnce(updatedToNgao)
          .mockResolvedValueOnce(updatedToNull),
      },
      comboItem: { deleteMany: vi.fn() },
    };
    const prisma = {
      ...tx,
      $transaction: vi.fn(async (op: (client: typeof tx) => Promise<unknown>) => op(tx)),
    };

    const svc = new MenuService(prisma as never, gateway as never, auditLog as never);

    // 1. null -> "Ngao"
    const res1 = await svc.updateProduct(
      4,
      {
        modifierGroups: [
          {
            id: 417,
            name: 'Đồ ăn món chính',
            isRequired: false,
            maxSelect: 3,
            isAutoSelect: true,
            allowSubstitution: true,
            allowQuantity: false,
            modifiers: [
              { id: 1384, name: 'Ngao', extraPrice: 0, isDefaultChecked: true, isAvailable: true, allowedSubstituteNames: [], defaultSubstituteName: null },
              { id: 1385, name: 'Tôm', extraPrice: 0, isDefaultChecked: true, isAvailable: true, allowedSubstituteNames: ['Ngao', 'Mực'], defaultSubstituteName: 'Ngao' },
              { id: 1386, name: 'Mực', extraPrice: 0, isDefaultChecked: true, isAvailable: true, allowedSubstituteNames: ['Ngao', 'Tôm'], defaultSubstituteName: 'Tôm' },
            ],
          },
        ],
      },
      { id: 1, employeeId: 1, username: 'admin', isSuperAdmin: true } as never,
    );

    expect(res1.modifierGroups[0]?.modifiers[1]?.defaultSubstituteName).toBe('Ngao');
    expect(tx.product.update).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        data: expect.objectContaining({
          modifierGroups: expect.objectContaining({
            update: [
              expect.objectContaining({
                where: { id: 417 },
                data: expect.objectContaining({
                  modifiers: expect.objectContaining({
                    update: expect.arrayContaining([
                      expect.objectContaining({
                        where: { id: 1385 },
                        data: expect.objectContaining({
                          defaultSubstituteName: 'Ngao',
                          allowedSubstituteNames: ['Ngao', 'Mực'],
                        }),
                      }),
                    ]),
                  }),
                }),
              }),
            ],
          }),
        }),
      }),
    );
    expect(auditLog.record).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        module: 'MENU',
        action: 'Cập nhật món ăn',
        metadata: expect.objectContaining({
          changes: expect.arrayContaining([
            expect.objectContaining({ field: 'Nhóm tuỳ chọn' }),
            expect.objectContaining({
              field: 'Quy tắc đổi món',
              from: expect.stringContaining('Tôm: [Ngao/Mực] (Ưu tiên: Không đổi tự động)'),
              to: expect.stringContaining('Tôm: [Ngao/Mực] (Ưu tiên: Ngao)'),
            }),
          ]),
        }),
      }),
    );

    // 2. "Ngao" -> null (back to "-- Không đổi tự động (Chỉ trừ bỏ) --")
    const res2 = await svc.updateProduct(
      4,
      {
        modifierGroups: [
          {
            id: 417,
            name: 'Đồ ăn món chính',
            isRequired: false,
            maxSelect: 3,
            isAutoSelect: true,
            allowSubstitution: true,
            allowQuantity: false,
            modifiers: [
              { id: 1384, name: 'Ngao', extraPrice: 0, isDefaultChecked: true, isAvailable: true, allowedSubstituteNames: [], defaultSubstituteName: null },
              { id: 1385, name: 'Tôm', extraPrice: 0, isDefaultChecked: true, isAvailable: true, allowedSubstituteNames: ['Ngao', 'Mực'], defaultSubstituteName: null },
              { id: 1386, name: 'Mực', extraPrice: 0, isDefaultChecked: true, isAvailable: true, allowedSubstituteNames: ['Ngao', 'Tôm'], defaultSubstituteName: 'Tôm' },
            ],
          },
        ],
      },
      { id: 1, employeeId: 1, username: 'admin', isSuperAdmin: true } as never,
    );

    expect(res2.modifierGroups[0]?.modifiers[1]?.defaultSubstituteName).toBeNull();
    expect(tx.product.update).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        data: expect.objectContaining({
          modifierGroups: expect.objectContaining({
            update: [
              expect.objectContaining({
                data: expect.objectContaining({
                  modifiers: expect.objectContaining({
                    update: expect.arrayContaining([
                      expect.objectContaining({
                        where: { id: 1385 },
                        data: expect.objectContaining({
                          defaultSubstituteName: null,
                          allowedSubstituteNames: ['Ngao', 'Mực'],
                        }),
                      }),
                    ]),
                  }),
                }),
              }),
            ],
          }),
        }),
      }),
    );
    expect(auditLog.record).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        metadata: expect.objectContaining({
          changes: expect.arrayContaining([
            expect.objectContaining({ field: 'Nhóm tuỳ chọn' }),
            expect.objectContaining({
              field: 'Quy tắc đổi món',
              from: expect.stringContaining('Tôm: [Ngao/Mực] (Ưu tiên: Ngao)'),
              to: expect.stringContaining('Tôm: [Ngao/Mực] (Ưu tiên: Không đổi tự động)'),
            }),
          ]),
        }),
      }),
    );
  });

  it('records schemaVersion 2 Before/After metadata on createProduct and deleteProduct', async () => {
    const auditLog = { record: vi.fn().mockResolvedValue(undefined) };
    const createdProduct = {
      id: 88,
      categoryId: 10,
      category: { id: 10, name: 'Mỳ Cay', isActive: true, metadata: {} },
      station: 'COMBO',
      name: 'Combo Lẩu',
      subtitle: 'Đặc biệt',
      price: new Prisma.Decimal('150000'),
      isAvailable: true,
      sortOrder: 5,
      imageUrl: null,
      modifierGroups: [
        { id: 1, name: 'Cay', isRequired: true, maxSelect: 1, modifiers: [{ id: 1, name: 'Cấp 1', extraPrice: new Prisma.Decimal('0') }] },
        { id: 2, name: 'Thịt', isRequired: false, maxSelect: 2, modifiers: [{ id: 2, name: 'Bò', extraPrice: new Prisma.Decimal('15000') }] },
        { id: 3, name: 'Rau', isRequired: false, maxSelect: 1, modifiers: [{ id: 3, name: 'Hành lá', extraPrice: new Prisma.Decimal('0') }] },
      ],
      comboParents: [{ childProductId: 1, quantity: 1 }],
    };
    const prisma = {
      masterData: { findUnique: vi.fn().mockResolvedValue({ id: 10, isActive: true }) },
      product: {
        findMany: vi.fn().mockImplementation(async (args?: { where?: { id?: { in?: number[] } } }) => {
          const all = [
            { id: 1, name: 'Mì Kim Chi', station: 'BEP_NAU' },
            { id: 2, name: 'Khoai Tây', station: 'BEP_CHIEN' },
          ];
          const ids = args?.where?.id?.in;
          return Array.isArray(ids) ? all.filter((item) => ids.includes(item.id)) : all;
        }),
        findUnique: vi.fn().mockResolvedValue({
          ...createdProduct,
          _count: { orderItems: 0, comboChildren: 0 },
        }),
        create: vi.fn().mockResolvedValue(createdProduct),
        update: vi
          .fn()
          .mockResolvedValueOnce({
            ...createdProduct,
            sortOrder: 9,
            imageUrl: 'https://cdn.example.com/combo.png',
            comboParents: [{ childProductId: 2, quantity: 2 }],
          })
          .mockResolvedValue({ ...createdProduct, isAvailable: false }),
        delete: vi.fn().mockResolvedValue(createdProduct),
      },
      orderItem: { count: vi.fn().mockResolvedValue(0) },
      $transaction: vi.fn(async (op: (tx: unknown) => Promise<unknown>) => op(prisma)),
    };
    const svc = new MenuService(prisma as never, undefined, auditLog as never);

    await svc.createProduct(
      {
        name: 'Combo Lẩu',
        subtitle: 'Đặc biệt',
        categoryId: 10,
        price: 150000,
        station: 'COMBO',
        isAvailable: true,
        sortOrder: 5,
        comboItems: [{ productId: 1, quantity: 1 }],
        modifierGroups: [
          { name: 'Cay', isRequired: true, maxSelect: 1, modifiers: [{ name: 'Cấp 1', extraPrice: 0 }] },
          { name: 'Thịt', isRequired: false, maxSelect: 2, modifiers: [{ name: 'Bò', extraPrice: 15000 }] },
          { name: 'Rau', isRequired: false, maxSelect: 1, modifiers: [{ name: 'Hành lá', extraPrice: 0 }] },
        ],
      } as never,
      { id: 1, employeeId: 1, username: 'admin', isSuperAdmin: true } as never,
    );
    expect(auditLog.record).toHaveBeenLastCalledWith(
      expect.objectContaining({
        module: 'MENU',
        action: 'Thêm món ăn',
        metadata: expect.objectContaining({
          schemaVersion: 2,
          operationType: 'CREATE',
          changes: expect.arrayContaining([
            expect.objectContaining({ field: expect.stringContaining('Thành phần Combo') }),
            expect.objectContaining({ field: expect.stringContaining('Nhóm tuỳ chọn'), collapsible: true }),
          ]),
        }),
      }),
    );

    await svc.deleteProduct(88, { id: 1, employeeId: 1, username: 'admin', isSuperAdmin: true } as never);
    expect(auditLog.record).toHaveBeenLastCalledWith(
      expect.objectContaining({
        module: 'MENU',
        action: 'Xoá món ăn',
        metadata: expect.objectContaining({
          schemaVersion: 2,
          operationType: 'DELETE',
          subject: 'Combo Lẩu',
          changes: expect.arrayContaining([
            expect.objectContaining({ field: 'Tên món', from: 'Combo Lẩu', to: 'Đã xoá khỏi thực đơn' }),
            expect.objectContaining({ field: 'Đơn giá', from: '150.000đ', to: 'Đã xoá' }),
          ]),
        }),
      }),
    );

    await svc.updateProduct(
      88,
      {
        station: 'COMBO',
        comboItems: [{ productId: 2, quantity: 2 }],
        imageUrl: 'https://cdn.example.com/combo.png',
        sortOrder: 9,
      } as never,
      { id: 1, employeeId: 1, username: 'admin', isSuperAdmin: true } as never,
    );
    expect(auditLog.record).toHaveBeenLastCalledWith(
      expect.objectContaining({
        module: 'MENU',
        action: 'Cập nhật món ăn',
        metadata: expect.objectContaining({
          changes: expect.arrayContaining([
            expect.objectContaining({ field: 'Thứ tự hiển thị', from: '5', to: '9' }),
            expect.objectContaining({ field: 'Hình ảnh món', from: 'Chưa có ảnh', to: 'Đã gắn ảnh' }),
            expect.objectContaining({ field: 'Thành phần Combo' }),
          ]),
        }),
      }),
    );

    // Also cover historical-archive deleteProduct audit branch
    prisma.product.findUnique.mockResolvedValueOnce({
      ...createdProduct,
      _count: { orderItems: 3, comboChildren: 0 },
    });
    await svc.deleteProduct(88, { id: 1, employeeId: 1, username: 'admin', isSuperAdmin: true } as never);
    expect(auditLog.record).toHaveBeenLastCalledWith(
      expect.objectContaining({
        module: 'MENU',
        action: 'Xoá món ăn',
        metadata: expect.objectContaining({
          changes: expect.arrayContaining([
            expect.objectContaining({ field: 'Tên món', to: 'Đã lưu trữ (ẩn lịch sử)' }),
          ]),
        }),
      }),
    );
  });

  it('rebalances global contiguous 1..N sortOrder when moving products up, down, creating, deleting, and enforcing isHidden state', async () => {
    const store = new Map<number, typeof productRow & { isHidden: boolean }>([
      [1, { ...productRow, id: 1, name: 'Món 1', sortOrder: 1, isAvailable: true, isHidden: false }],
      [2, { ...productRow, id: 2, name: 'Món 2 (Số 0 lỗi)', sortOrder: 0, isAvailable: true, isHidden: false }],
      [3, { ...productRow, id: 3, name: 'Món 3', sortOrder: 2, isAvailable: true, isHidden: false }],
      [4, { ...productRow, id: 4, name: 'Món A', sortOrder: 9, isAvailable: true, isHidden: false }],
      [5, { ...productRow, id: 5, name: 'Món X', sortOrder: 10, isAvailable: true, isHidden: false }],
      [6, { ...productRow, id: 6, name: 'Món Y', sortOrder: 11, isAvailable: true, isHidden: false }],
      [7, { ...productRow, id: 7, name: 'Món B', sortOrder: 12, isAvailable: true, isHidden: false }],
    ]);

    const tx = {
      $queryRaw: vi.fn(async () =>
        [...store.values()]
          .filter((r) => r.sortOrder >= 0)
          .sort((a, b) => a.id - b.id)
          .map((r) => ({ id: r.id, sortOrder: r.sortOrder })),
      ),
      $executeRaw: vi.fn(async (sqlObj: { values?: unknown[] }) => {
        // Parse pairs (id, sort_order) from Prisma.sql values when available, else verify via product.update fallback
        const vals = Array.isArray(sqlObj?.values) ? sqlObj.values : [];
        for (let i = 0; i + 1 < vals.length; i += 2) {
          const targetId = Number(vals[i]);
          const nextOrder = Number(vals[i + 1]);
          const rec = store.get(targetId);
          if (rec) rec.sortOrder = nextOrder;
        }
        return 1;
      }),
      product: {
        findUnique: vi.fn(async ({ where }: { where: { id: number } }) => {
          const row = store.get(where.id);
          return row ? { ...row, _count: { orderItems: 0, comboChildren: 0 } } : null;
        }),
        findMany: vi.fn(async () => [...store.values()]),
        create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
          const created = {
            ...productRow,
            id: 8,
            name: String(data.name),
            price: data.price as Prisma.Decimal,
            station: String(data.station),
            isAvailable: Boolean(data.isAvailable),
            isHidden: Boolean(data.isHidden),
            sortOrder: Number(data.sortOrder),
            modifierGroups: [],
            comboParents: [],
          };
          store.set(8, created);
          return created;
        }),
        update: vi.fn(async ({ where, data }: { where: { id: number }; data: Record<string, unknown> }) => {
          const current = store.get(where.id)!;
          const next = {
            ...current,
            ...(data.isAvailable !== undefined ? { isAvailable: Boolean(data.isAvailable) } : {}),
            ...(data.isHidden !== undefined ? { isHidden: Boolean(data.isHidden) } : {}),
            ...(data.sortOrder !== undefined ? { sortOrder: Number(data.sortOrder) } : {}),
          };
          store.set(where.id, next);
          return next;
        }),
        delete: vi.fn(async ({ where }: { where: { id: number } }) => {
          const current = store.get(where.id);
          store.delete(where.id);
          return current;
        }),
      },
    };

    // Use product.update fallback so in-memory store reflects every rebalanced sortOrder directly
    const txWithFallback = {
      ...tx,
      $executeRaw: undefined,
    };
    const prisma = {
      $transaction: vi.fn(async (cb: (client: typeof txWithFallback) => Promise<unknown>) => cb(txWithFallback)),
      product: { findMany: tx.product.findMany },
    };
    const svc = new MenuService(prisma as never);

    // Move Món B (id=7, currently last at position 7) to position 4 (where Món A is)
    const movedUp = await svc.updateProduct(7, { sortOrder: 4 });
    expect(movedUp.sortOrder).toBe(4);
    expect([...store.values()].sort((a, b) => a.sortOrder - b.sortOrder).map((p) => [p.id, p.sortOrder])).toEqual([
      [2, 1],
      [1, 2],
      [3, 3],
      [7, 4],
      [4, 5],
      [5, 6],
      [6, 7],
    ]);

    // Move Món B (id=7) back down from 4 to 7
    const movedDown = await svc.updateProduct(7, { sortOrder: 7 });
    expect(movedDown.sortOrder).toBe(7);
    expect([...store.values()].sort((a, b) => a.sortOrder - b.sortOrder).map((p) => [p.id, p.sortOrder])).toEqual([
      [2, 1],
      [1, 2],
      [3, 3],
      [4, 4],
      [5, 5],
      [6, 6],
      [7, 7],
    ]);

    // Create new hidden product inserted at position 2 -> forces isAvailable = false and shifts 2..7 -> 3..8
    const createdHidden = await svc.createProduct({
      name: 'Món Bí Mật',
      price: 55000,
      station: 'BEP_NAU',
      isAvailable: true,
      isHidden: true,
      sortOrder: 2,
      comboItems: [],
    });
    expect(createdHidden.isHidden).toBe(true);
    expect(createdHidden.isAvailable).toBe(false);
    expect(createdHidden.sortOrder).toBe(2);
    expect(store.get(1)?.sortOrder).toBe(3);
    expect(store.get(7)?.sortOrder).toBe(8);

    // Delete item at position 2 -> compacts remaining back to 1..7
    await svc.deleteProduct(8);
    expect([...store.values()].sort((a, b) => a.sortOrder - b.sortOrder).map((p) => p.sortOrder)).toEqual([
      1, 2, 3, 4, 5, 6, 7,
    ]);
  });

  it('returns activeOrder for pre-paid takeaway WAITING_PICKUP with matching guestSessionToken, rejects HANDED_OVER and IDOR token', async () => {
    const takeawayToken = 'e'.repeat(64);
    const validGuestToken = signTakeawayGuestSessionToken(801, 'HD-20261217-0801');
    const prisma = {
      diningTable: { findUnique: vi.fn().mockResolvedValue(null) },
      product: { findMany: vi.fn().mockResolvedValue([productRow]) },
      masterData: {
        findMany: vi.fn().mockResolvedValue([]),
        findUnique: vi.fn().mockResolvedValue({ isActive: true, metadata: { qrToken: takeawayToken } }),
      },
      order: {
        findUnique: vi.fn().mockResolvedValue({
          id: 801,
          orderCode: 'HD-20261217-0801',
          orderType: 'TAKEAWAY',
          orderSource: 'QR_CODE',
          takeawayNumber: 3,
          takeawayLabelFormat: 'NUMBER',
          status: 'PAID',
          takeawayPickupStatus: 'WAITING_PICKUP',
          paidAt: new Date(),
          tableSeatState: 'SEATED',
          totalAmount: new Prisma.Decimal('45000.00'),
          note: null,
          createdAt: new Date(),
          table: null,
          items: [
            {
              id: 1,
              productId: 1,
              product: { name: 'Mì bò' },
              quantity: 1,
              unitPrice: new Prisma.Decimal('45000.00'),
              batchNo: 1,
              kitchenStatus: 'PRINTED',
              itemNote: null,
              modifiersSnapshot: [],
              createdAt: new Date(),
            },
          ],
        }),
      },
    };
    const svc = new MenuService(prisma as never);

    // Matching token + same day WAITING_PICKUP -> activeOrder returned with PAID & WAITING_PICKUP
    const allowed = await svc.getPublicMenu(takeawayToken, {
      activeOrderId: 801,
      guestSessionToken: validGuestToken,
    });
    expect(allowed.activeOrder).toMatchObject({
      orderId: 801,
      orderCode: 'HD-20261217-0801',
      status: 'PAID',
      takeawayPickupStatus: 'WAITING_PICKUP',
      totalAmount: 45000,
    });

    // Wrong guestSessionToken (IDOR) -> null activeOrder
    const wrongToken = await svc.getPublicMenu(takeawayToken, {
      activeOrderId: 801,
      guestSessionToken: signTakeawayGuestSessionToken(801, 'OTHER-CODE'),
    });
    expect(wrongToken.activeOrder).toBeNull();

    // HANDED_OVER takeaway -> null activeOrder
    prisma.order.findUnique.mockResolvedValue({
      id: 801,
      orderCode: 'HD-20261217-0801',
      orderType: 'TAKEAWAY',
      orderSource: 'QR_CODE',
      takeawayNumber: 3,
      takeawayLabelFormat: 'NUMBER',
      status: 'PAID',
      takeawayPickupStatus: 'HANDED_OVER',
      paidAt: new Date(),
      tableSeatState: 'SEATED',
      totalAmount: new Prisma.Decimal('45000.00'),
      note: null,
      createdAt: new Date(),
      table: null,
      items: [],
    });
    const handedOver = await svc.getPublicMenu(takeawayToken, {
      activeOrderId: 801,
      guestSessionToken: validGuestToken,
    });
    expect(handedOver.activeOrder).toBeNull();
  });
});
