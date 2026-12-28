import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import * as contracts from '../index';
import { stripStrictForResponse } from '../schemas/response-compat.util';

describe('Deploy forward-compatibility: strict Requests vs strip-tolerant Responses', () => {
  const validPrefsPayload = {
    theme: 'dark' as const,
    themeFollowStore: true,
    themeCustomization: {
      presetId: 'spicy-terracotta',
      brandColor: '#C86428',
    },
    sidebarWidth: 260,
    columnWidths: { invoices: 180 },
    displayScale: { globalPercent: 110, perPath: { '/pos': 105 } },
    navOrder: ['/pos', '/dashboard'],
    navGroupOrder: ['sales', 'finance'],
    sidebarCollapsed: false,
    voiceAlertEnabled: true,
  };

  it('keeps strict validation (rejecting unknown keys) on all Request / Write schemas', () => {
    expect(
      contracts.LoginRequestSchema.safeParse({
        username: 'admin',
        password: 'Password@123',
        unexpectedField: true,
      }).success,
    ).toBe(false);

    expect(
      contracts.UpdateUiPreferencesSchema.safeParse({
        theme: 'dark',
        futureUnknownPref: 'x',
      }).success,
    ).toBe(false);

    expect(
      contracts.UpdateUiPreferencesSchema.safeParse({
        themeCustomization: { brandColor: '#C86428', futureNestedKey: 1 },
      }).success,
    ).toBe(false);

    expect(
      contracts.UserPermissionsSchema.safeParse({
        pos: { view: true, futurePosPerm: true },
      }).success,
    ).toBe(false);

    expect(
      contracts.UpdatePermissionsSchema.safeParse({
        permissions: { pos: { view: true, futurePosPerm: true } },
      }).success,
    ).toBe(false);

    expect(
      contracts.CreateUserSchema.safeParse({
        employeeId: 2,
        username: 'cashier02',
        password: 'LongValidPassword#2026',
        permissions: { pos: { view: true }, futureModule: { view: true } },
      }).success,
    ).toBe(false);

    const validSettings = contracts.PublicStoreSettingsResponseSchema.parse({
      ...contracts.DEFAULT_STORE_SETTINGS,
      updatedAt: null,
      assets: { logo: null, favicon: null, qrLogo: null },
    });
    const baseSettings = {
      ...validSettings,
      expectedUpdatedAt: null,
      qr: { ...validSettings.qr, futureQrToggle: true },
    };
    delete (baseSettings as Record<string, unknown>).updatedAt;
    delete (baseSettings as Record<string, unknown>).assets;
    expect(contracts.UpdateStoreSettingsSchema.safeParse(baseSettings).success).toBe(false);

    expect(
      contracts.DashboardQuerySchema.safeParse({
        preset: 'today',
        unknownFilter: 'hack',
      }).success,
    ).toBe(false);
  });

  it('accepts and strips unknown future keys on Auth, Profile, Socket, StoreSettings, and Dashboard Response schemas', () => {
    const authRes = contracts.AuthResponseSchema.safeParse({
      accessToken: 'jwt-token-1',
      futureTopLevelFlag: 'ignore-me',
      user: {
        id: 1,
        employeeId: 1,
        username: 'admin',
        isSuperAdmin: false,
        roleLabel: null,
        futureUserField: 42,
        permissions: {
          pos: { view: true, configureDevicePrinter: true, futurePosPerm: true },
          futureModule: { view: true },
        },
        employee: {
          fullName: 'Nguyễn Văn Admin',
          shortName: 'N.V.Admin',
          avatarUrl: null,
          position: null,
          specialty: null,
        },
        uiPreferences: {
          ...validPrefsPayload,
          futurePrefToggle: 'enabled',
          themeCustomization: {
            ...validPrefsPayload.themeCustomization,
            futureColorToken: '#FFFFFF',
          },
          displayScale: {
            ...validPrefsPayload.displayScale,
            futureScaleMode: 'compact',
          },
        },
      },
    });
    expect(authRes.success).toBe(true);
    if (authRes.success) {
      expect((authRes.data as Record<string, unknown>).futureTopLevelFlag).toBeUndefined();
      expect((authRes.data.user.permissions.pos as Record<string, unknown>).futurePosPerm).toBeUndefined();
      expect(authRes.data.user.permissions.pos.configureDevicePrinter).toBe(true);
      expect((authRes.data.user.uiPreferences as Record<string, unknown>).futurePrefToggle).toBeUndefined();
      expect(authRes.data.user.uiPreferences.themeFollowStore).toBe(true);
    }

    const socketPermRes = contracts.PermissionsUpdatedSocketPayloadSchema.safeParse({
      userId: 5,
      permissions: { pos: { view: true, futureSubPerm: true } },
      updatedAt: '2026-12-16T10:00:00.000Z',
      futureEnvelope: true,
    });
    expect(socketPermRes.success).toBe(true);

    const storeSettingsRes = contracts.PublicStoreSettingsResponseSchema.safeParse({
      ...contracts.DEFAULT_STORE_SETTINGS,
      updatedAt: '2026-12-16T10:00:00.000Z',
      assets: { logo: null, favicon: null, qrLogo: null },
      futureStoreFeature: { enabled: true },
      qr: { ...contracts.DEFAULT_STORE_SETTINGS.qr, futureQrFeature: true },
      aiAssistant: { ...contracts.DEFAULT_STORE_SETTINGS.aiAssistant, futureAiOption: 'fast' },
    });
    expect(storeSettingsRes.success).toBe(true);
    if (storeSettingsRes.success) {
      expect((storeSettingsRes.data.qr as Record<string, unknown>).futureQrFeature).toBeUndefined();
    }

    const dailySalesRes = contracts.DashboardDailyItemSalesResponseSchema.safeParse({
      meta: {
        preset: 'today',
        fromDate: '2026-12-16',
        toDate: '2026-12-16',
        generatedAt: '2026-12-16T10:00:00.000Z',
        blindMode: false,
        canViewProfit: true,
        canViewSales: true,
        futureMetaField: 'x',
      },
      summary: {
        totalProductsSold: 1,
        totalQuantity: 2,
        totalRevenue: 100000,
        totalOrders: 1,
        futureSummaryField: 99,
      },
      categories: [{ id: 1, name: 'Mì cay', futureCatField: 1 }],
      stations: ['BEP_NAU'],
      items: [],
      futureDashboardField: true,
    });
    expect(dailySalesRes.success).toBe(true);
  });

  it('still rejects invalid field types inside forward-compatible Response schemas', () => {
    expect(
      contracts.AuthResponseSchema.safeParse({
        accessToken: '',
        user: {
          id: 'not-an-id',
          employeeId: 1,
          username: 'admin',
          isSuperAdmin: false,
          permissions: { pos: { view: 'yes' } },
          employee: {
            fullName: 'A',
            shortName: 'A',
            avatarUrl: null,
            position: null,
            specialty: null,
          },
          uiPreferences: validPrefsPayload,
        },
      }).success,
    ).toBe(false);

    expect(
      contracts.UiPreferencesSchema.safeParse({
        sidebarWidth: 'wide',
      }).success,
    ).toBe(false);
  });

  it('stripStrictForResponse recursively strips tuple, union, pipe, and handles non-Zod inputs safely', () => {
    const nonSchema = {} as unknown as z.ZodTypeAny;
    expect(stripStrictForResponse(nonSchema)).toBe(nonSchema);

    const tupleSchema = stripStrictForResponse(
      z.tuple([z.object({ a: z.string() }).strict()], z.object({ r: z.number() }).strict()),
    );
    expect(tupleSchema.parse([{ a: 'ok', extra: 1 }, { r: 2, extra2: 3 }])).toEqual([
      { a: 'ok' },
      { r: 2 },
    ]);

    const simpleTupleSchema = stripStrictForResponse(
      z.tuple([z.object({ b: z.boolean() }).strict()]),
    );
    expect(simpleTupleSchema.parse([{ b: true, extra: 1 }])).toEqual([{ b: true }]);

    const pipeUnionSchema = stripStrictForResponse(
      z.union([
        z.object({ kind: z.literal('A') }).strict(),
        z.object({ n: z.number() }).strict().pipe(z.object({ n: z.number() }).strict()),
      ]),
    );
    expect(pipeUnionSchema.parse({ kind: 'A', futureFlag: true })).toEqual({ kind: 'A' });
    expect(pipeUnionSchema.parse({ n: 5, extraNum: 1 })).toEqual({ n: 5 });

    const intersectionSchema = stripStrictForResponse(
      z.intersection(
        z.object({ x: z.string() }).strict(),
        z.object({ y: z.number() }).strict(),
      ),
    );
    expect(intersectionSchema.parse({ x: 'a', y: 2, future: true })).toEqual({ x: 'a', y: 2 });

    const readonlySchema = stripStrictForResponse(
      z.object({ r: z.boolean() }).strict().readonly(),
    );
    expect(readonlySchema.parse({ r: true, extra: 9 })).toEqual({ r: true });
  });

  it('accepts unknown future keys on ALL newly wrapped Response schemas while keeping Request schemas strict', () => {
    // 1. PublicMenuResponseSchema accepts groupJoinWindowEndsAt, activeOrderHint & future keys
    const menuOk = contracts.PublicMenuResponseSchema.safeParse({
      orderMode: 'DINE_IN',
      table: {
        tableId: 5,
        tableName: 'Bàn 05',
        status: 'OCCUPIED',
        activeOrderId: 101,
        groupJoinWindowEndsAt: '2026-12-21T12:00:00.000Z',
        activeOrderHint: {
          createdAt: '2026-12-21T11:45:00.000Z',
          itemCount: 3,
          futureHintField: 'x',
        },
        futureTableField: true,
      },
      products: [],
      futureRootField: 123,
    });
    expect(menuOk.success).toBe(true);
    // Negative: still rejects wrong type / missing required fields
    expect(
      contracts.PublicMenuResponseSchema.safeParse({
        table: { tableId: 'bad', tableName: '', status: 'INVALID', activeOrderId: null },
        products: [],
      }).success,
    ).toBe(false);
    // Request query MUST remain strict
    expect(
      contracts.PublicMenuQuerySchema.safeParse({ token: 'abc', injectedKey: '1' }).success,
    ).toBe(false);

    // 2. QrOrderResponseSchema & CashDrawerReleaseResponseSchema (discriminated union)
    expect(
      contracts.QrOrderResponseSchema.safeParse({
        orderId: 1,
        activeOrderId: 1,
        orderCode: 'ORD-001',
        currentTableLabel: 'Bàn 01',
        status: 'PENDING',
        batchNo: 1,
        totalAmount: 55000,
        futureQrField: 'hello',
      }).success,
    ).toBe(true);
    expect(
      contracts.CashDrawerReleaseResponseSchema.safeParse({
        driver: 'LAN_ESCPOS',
        print: {
          success: true,
          host: '192.168.1.200',
          port: 9100,
          bytesSent: 10,
          durationMs: 20,
          futurePrintField: true,
        },
        futureDrawerField: 'ok',
      }).success,
    ).toBe(true);
    // Write request stays strict
    expect(
      contracts.ManualCashDrawerRequestSchema.safeParse({
        driver: 'LAN_ESCPOS',
        bogus: true,
      }).success,
    ).toBe(false);
    expect(
      contracts.ImportMenuExcelRequestSchema.safeParse({
        items: [],
        bogus: 1,
      }).success,
    ).toBe(false);
    expect(
      contracts.UpdateQrSecurityConfigSchema.safeParse({
        futureField: 1,
      }).success,
    ).toBe(false);
    expect(
      contracts.ReleaseTableForCheckoutRequestSchema.safeParse({
        bogus: 1,
      }).success,
    ).toBe(false);
    expect(
      contracts.RestoreDetachedOrderRequestSchema.safeParse({
        bogus: 1,
      }).success,
    ).toBe(false);

    // 3. Other wrapped Response schemas accept extra fields
    expect(
      contracts.ImportMenuExcelResponseSchema.safeParse({
        createdCount: 1,
        updatedCount: 2,
        deletedCount: 0,
        skippedActiveOrderProducts: [],
        futureField: 'ok',
      }).success,
    ).toBe(true);
    expect(
      contracts.HandoverAllTakeawaysResponseSchema.safeParse({
        count: 2,
        orderIds: [1, 2],
        futureField: true,
      }).success,
    ).toBe(true);
    expect(
      contracts.RotateTakeawayQrResponseSchema.safeParse({
        qrToken: '11111111-1111-4111-8111-111111111111',
        futureField: true,
      }).success,
    ).toBe(true);
    expect(
      contracts.AiResetResponseSchema.safeParse({
        cleared: true,
        futureField: 'x',
      }).success,
    ).toBe(true);
    expect(
      contracts.QrPendingCheckResponseSchema.safeParse({
        stillPending: false,
        futureField: 1,
      }).success,
    ).toBe(true);
    expect(
      contracts.AuditLogListResponseSchema.safeParse({
        items: [],
        total: 0,
        page: 1,
        limit: 20,
        futureField: 'ok',
      }).success,
    ).toBe(true);
    expect(
      contracts.DiscountListResponseSchema.safeParse({
        page: 1,
        limit: 20,
        total: 0,
        items: [],
        futureField: 'ok',
      }).success,
    ).toBe(true);
    expect(
      contracts.PaymentAccountOrdersResponseSchema.safeParse({
        page: 1,
        limit: 20,
        total: 0,
        totalTransferAmount: 0,
        items: [],
        futureField: 'ok',
      }).success,
    ).toBe(true);
    expect(
      contracts.MdmListResponseSchema.safeParse({
        page: 1,
        limit: 20,
        total: 0,
        items: [],
        futureField: 'ok',
      }).success,
    ).toBe(true);
  });

  it('strips unknown future keys on ProductSchema (keeping combo refine), DiningTableSchema, PaymentAccountSchema, and MfaSetupSchema while keeping writes strict', () => {
    const productRes = contracts.ProductSchema.safeParse({
      id: 10,
      name: 'Mì Cay Sườn Sụn',
      subtitle: null,
      categoryId: 1,
      categoryName: 'Mì Cay',
      price: 45000,
      station: 'BEP_NAU',
      isAvailable: true,
      isHidden: false,
      imageUrl: null,
      sortOrder: 1,
      futureProductField: 'ignore-me',
      modifierGroups: [
        {
          id: 1,
          name: 'Cấp độ cay',
          isRequired: true,
          maxSelect: 1,
          futureGroupField: true,
          modifiers: [
            {
              id: 11,
              name: 'Cấp 1',
              extraPrice: 0,
              futureModifierField: 99,
            },
          ],
        },
      ],
      comboItems: [],
    });
    expect(productRes.success).toBe(true);
    if (productRes.success) {
      expect((productRes.data as Record<string, unknown>).futureProductField).toBeUndefined();
      expect((productRes.data.modifierGroups[0] as Record<string, unknown>).futureGroupField).toBeUndefined();
      expect((productRes.data.modifierGroups[0]!.modifiers[0] as Record<string, unknown>).futureModifierField).toBeUndefined();
    }

    // Business refine MUST still reject COMBO with empty comboItems
    expect(
      contracts.ProductSchema.safeParse({
        id: 11,
        name: 'Combo Lỗi',
        price: 99000,
        station: 'COMBO',
        modifierGroups: [],
        comboItems: [],
      }).success,
    ).toBe(false);

    // Product write schemas stay strict
    expect(
      contracts.CreateProductSchema.safeParse({
        name: 'Mì mới',
        price: 45000,
        station: 'BEP_NAU',
        unknownWriteKey: true,
      }).success,
    ).toBe(false);
    expect(
      contracts.UpdateProductSchema.safeParse({
        name: 'Mì sửa',
        unknownWriteKey: true,
      }).success,
    ).toBe(false);

    // DiningTableSchema accepts future keys
    expect(
      contracts.DiningTableSchema.safeParse({
        id: 1,
        name: 'Bàn 01',
        qrToken: '11111111-1111-4111-8111-111111111111',
        status: 'AVAILABLE',
        activeOrderId: null,
        futureTableFlag: true,
      }).success,
    ).toBe(true);

    // PaymentAccountBriefSchema & PaymentAccountSchema accept future keys while write stays strict
    expect(
      contracts.PaymentAccountBriefSchema.safeParse({
        id: 1,
        label: 'VCB',
        bankCode: 'VCB',
        bankName: 'Vietcombank',
        accountNo: '0123456789',
        accountName: 'TRAN VAN HUNG',
        futureBriefFlag: 1,
      }).success,
    ).toBe(true);
    expect(
      contracts.PaymentAccountSchema.safeParse({
        id: 1,
        label: 'VCB',
        bankCode: 'VCB',
        bankName: 'Vietcombank',
        accountNo: '0123456789',
        accountName: 'TRAN VAN HUNG',
        priority: 1,
        isActive: true,
        dailyLimit: null,
        monthlyLimit: null,
        yearlyLimit: null,
        usedDay: 0,
        usedMonth: 0,
        usedYear: 0,
        status: 'AVAILABLE',
        hasOrders: false,
        orderCount: 0,
        createdAt: '2026-12-28T00:00:00.000Z',
        updatedAt: '2026-12-28T00:00:00.000Z',
        futurePaymentField: 'ok',
      }).success,
    ).toBe(true);
    expect(
      contracts.CreatePaymentAccountRequestSchema.safeParse({
        label: 'VCB',
        bankCode: 'VCB',
        bankName: 'Vietcombank',
        accountNo: '0123456789',
        accountName: 'TRAN VAN HUNG',
        priority: 1,
        isActive: true,
        dailyLimit: null,
        monthlyLimit: null,
        yearlyLimit: null,
        unknownKey: true,
      }).success,
    ).toBe(false);

    // MfaSetupSchema accepts future keys while StartMfaSetupSchema stays strict
    expect(
      contracts.MfaSetupSchema.safeParse({
        challenge: 'a'.repeat(64),
        setupKey: 'A'.repeat(32),
        otpAuthUri: 'otpauth://totp/FnB:admin?secret=' + 'A'.repeat(32),
        expiresAt: '2026-12-28T01:00:00.000Z',
        futureMfaField: true,
      }).success,
    ).toBe(true);
    expect(
      contracts.StartMfaSetupSchema.safeParse({
        currentPassword: 'Password@123',
        replace: false,
        unknownKey: true,
      }).success,
    ).toBe(false);
  });
});
