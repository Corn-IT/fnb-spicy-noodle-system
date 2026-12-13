import { ForbiddenException } from '@nestjs/common';
import { ErrorCodes, UserPermissionsSchema, type AuthPrincipal } from '@fnb/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CashDrawerService, grantCheckoutDrawer } from '../cash-drawer.service';
import { decodeEscPosPayload, isReceiptCommandStream } from '../escpos-receipt';

function buildActor(overrides: Partial<AuthPrincipal> = {}): AuthPrincipal {
  return {
    id: 11,
    employeeId: 101,
    username: 'cashier1',
    fullName: 'Thu ngân 1',
    isSuperAdmin: false,
    sessionId: 'sess-1',
    permissions: UserPermissionsSchema.parse({ pos: { view: true, openCashDrawer: true } }),
    ...overrides,
  };
}

describe('escpos-receipt payload decoder & byte-stream validator', () => {
  it('decodes valid base64 ESC/POS buffers and rejects whitespace-only or malformed base64', () => {
    expect(decodeEscPosPayload('   ')).toBeNull();
    expect(decodeEscPosPayload('abc')).toBeNull();
    expect(decodeEscPosPayload('!@#$')).toBeNull();
    const valid = decodeEscPosPayload(' G0A= ');
    expect(valid).toEqual(Buffer.from([0x1b, 0x40]));
  });

  it('validates supported ESC/POS control sequences and GS v 0 raster graphics safely', () => {
    // Valid stream: ESC @ + ESC a 0 + ESC d 2 + GS L 0 + ASCII + LF/CR + GS V 66 0
    const textAndControls = Buffer.from([
      0x1b, 0x40,
      0x1b, 0x61, 0x00,
      0x1b, 0x64, 0x02,
      0x1d, 0x4c, 0x00, 0x00,
      0x4f, 0x4b, 0x0a, 0x0d,
      0x1d, 0x56, 0x42, 0x00,
    ]);
    expect(isReceiptCommandStream(textAndControls)).toBe(true);

    // Valid GS v 0 raster image: width=2 bytes, height=1 row => 2 bytes bitmap
    const validRaster = Buffer.from([0x1d, 0x76, 0x30, 0x00, 0x02, 0x00, 0x01, 0x00, 0xff, 0xaa]);
    expect(isReceiptCommandStream(validRaster)).toBe(true);

    // Truncated GS v 0 header or mismatched payload length
    expect(isReceiptCommandStream(Buffer.from([0x1d, 0x76, 0x30, 0x00, 0x02, 0x00]))).toBe(false);
    expect(isReceiptCommandStream(Buffer.from([0x1d, 0x76, 0x30, 0x00, 0x02, 0x00, 0x01, 0x00, 0xff]))).toBe(false);
    // Out-of-bounds width (0 or >72) or height (>128)
    expect(isReceiptCommandStream(Buffer.from([0x1d, 0x76, 0x30, 0x00, 0x00, 0x00, 0x01, 0x00]))).toBe(false);
    expect(isReceiptCommandStream(Buffer.from([0x1d, 0x76, 0x30, 0x00, 0x49, 0x00, 0x01, 0x00]))).toBe(false);
    // Arbitrary ESC p cash-drawer command (must not be spoofed via receipt print endpoint)
    expect(isReceiptCommandStream(Buffer.from([0x1b, 0x70, 0x00, 0x32, 0xfa]))).toBe(false);
  });
});

describe('grantCheckoutDrawer & CashDrawerService', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('skips grant creation when request omitted or cash <= 0, and rejects missing sessionId', async () => {
    const tx = { cashDrawerGrant: { createMany: vi.fn() } } as never;
    const paidAt = new Date('2026-12-04T10:00:00.000Z');
    await expect(grantCheckoutDrawer(tx, 1, undefined, 'sess-1', 50_000, paidAt)).resolves.toBe(false);
    await expect(
      grantCheckoutDrawer(tx, 1, { requestId: '11111111-1111-4111-8111-111111111111', driver: 'RAWBT_USB' }, 'sess-1', 0, paidAt),
    ).resolves.toBe(false);
    await expect(
      grantCheckoutDrawer(tx, 1, { requestId: '11111111-1111-4111-8111-111111111111', driver: 'RAWBT_USB' }, undefined, 1000, paidAt),
    ).rejects.toMatchObject({ status: 401 });
  });

  it('creates cash drawer grant for LAN_ESCPOS, RAWBT_USB, and LOCAL_BRIDGE and throws conflict on duplicate', async () => {
    vi.stubEnv('FNB_LAN_PRINTER_ENDPOINTS', '192.168.1.200:9100');
    const createMany = vi
      .fn()
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });
    const tx = { cashDrawerGrant: { createMany } } as never;
    const paidAt = new Date('2026-12-04T10:00:00.000Z');

    await expect(
      grantCheckoutDrawer(tx, 77, { requestId: '11111111-1111-4111-8111-111111111111', driver: 'LAN_ESCPOS' }, 'sess-1', 120_000, paidAt),
    ).resolves.toBe(true);
    expect(createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ driver: 'LAN_ESCPOS', lanEndpoint: '192.168.1.200:9100' }),
      }),
    );

    await expect(
      grantCheckoutDrawer(tx, 78, { requestId: '33333333-3333-4333-8333-333333333333', driver: 'LOCAL_BRIDGE' }, 'sess-1', 90_000, paidAt),
    ).resolves.toBe(true);
    expect(createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ driver: 'LOCAL_BRIDGE', lanEndpoint: null }),
      }),
    );

    await expect(
      grantCheckoutDrawer(tx, 77, { requestId: '22222222-2222-4222-8222-222222222222', driver: 'RAWBT_USB' }, 'sess-1', 120_000, paidAt),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('enforces RBAC on manual cash drawer open and audits RAWBT, LOCAL_BRIDGE, and LAN failure/success', async () => {
    vi.stubEnv('FNB_LAN_PRINTER_ENDPOINTS', '192.168.1.200:9100');
    const audit = { record: vi.fn().mockResolvedValue(undefined) };
    const lan = {
      openCashDrawer: vi
        .fn()
        .mockResolvedValueOnce({ host: '192.168.1.200', port: 9100, bytesSent: 5 })
        .mockRejectedValueOnce(new Error('ETIMEDOUT')),
    };
    const service = new CashDrawerService({} as never, lan as never, audit as never);

    const deniedActor = buildActor({
      permissions: UserPermissionsSchema.parse({ pos: { view: true, openCashDrawer: false } }),
    });
    await expect(service.manual('RAWBT_USB', deniedActor)).rejects.toThrow(ForbiddenException);
    await expect(service.manual('LOCAL_BRIDGE', deniedActor)).rejects.toThrow(ForbiddenException);

    const settingsManager = buildActor({
      permissions: UserPermissionsSchema.parse({ settings: { update: true } }),
    });
    await expect(service.manual('RAWBT_USB', settingsManager)).resolves.toEqual({ driver: 'RAWBT_USB' });
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: expect.objectContaining({ outcome: 'AUTHORIZED_RAWBT', source: 'MANUAL' }) }),
    );

    await expect(service.manual('LOCAL_BRIDGE', buildActor())).resolves.toEqual({ driver: 'LOCAL_BRIDGE' });
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({
          outcome: 'AUTHORIZED_LOCAL_BRIDGE',
          source: 'MANUAL',
          driver: 'LOCAL_BRIDGE',
          context: expect.arrayContaining([
            expect.objectContaining({ label: 'Cổng kết nối (Driver)', value: 'Cầu nối PC (Local Bridge)' }),
          ]),
        }),
      }),
    );

    const superAdmin = buildActor({ isSuperAdmin: true });
    await expect(service.manual('LAN_ESCPOS', superAdmin)).resolves.toEqual({
      driver: 'LAN_ESCPOS',
      print: { host: '192.168.1.200', port: 9100, bytesSent: 5 },
    });
    await expect(service.manual('LAN_ESCPOS', superAdmin)).rejects.toThrow('ETIMEDOUT');
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: expect.objectContaining({ outcome: 'FAILED', source: 'MANUAL' }) }),
    );
  });

  it('validates checkout grant state, session ownership, expiry, and single-claim race', async () => {
    const audit = { record: vi.fn().mockResolvedValue(undefined) };
    const lan = { openCashDrawer: vi.fn().mockResolvedValue({ host: '127.0.0.1', port: 9100, bytesSent: 5 }) };
    const baseTx = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      user: { findUnique: vi.fn() },
      cashDrawerGrant: { findUnique: vi.fn(), updateMany: vi.fn() },
    };
    const prisma = {
      $transaction: vi.fn(async (cb: (tx: typeof baseTx) => Promise<unknown>) => cb(baseTx)),
    };
    const service = new CashDrawerService(prisma as never, lan as never, audit as never);

    // No sessionId on actor
    await expect(service.checkout(10, buildActor({ sessionId: undefined }))).rejects.toMatchObject({ status: 401 });

    // Inactive actor
    baseTx.user.findUnique.mockResolvedValueOnce({ id: 11, isActive: false, activeSessionId: 'sess-1', lastRevokedNotice: 'revoked' });
    await expect(service.checkout(10, buildActor())).rejects.toMatchObject({ status: 401 });

    // Grant mismatch / wrong cashier
    const activeUser = { id: 11, isActive: true, activeSessionId: 'sess-1', activeSessionAt: new Date(), activeSessionActivityAt: new Date() };
    baseTx.user.findUnique.mockResolvedValue(activeUser);
    baseTx.cashDrawerGrant.findUnique.mockResolvedValueOnce({
      orderId: 10, sessionId: 'other-sess', order: { cashierId: 11, orderCode: 'HD-1', status: 'PAID', paymentMethod: 'CASH', cashAmount: { lte: () => false } },
    });
    await expect(service.checkout(10, buildActor())).rejects.toMatchObject({
      status: 403,
      response: expect.objectContaining({ code: ErrorCodes.RBAC_PERMISSION_DENIED }),
    });

    // Expired grant
    baseTx.cashDrawerGrant.findUnique.mockResolvedValueOnce({
      orderId: 10,
      sessionId: 'sess-1',
      driver: 'LAN_ESCPOS',
      lanEndpoint: '127.0.0.1:9100',
      consumedAt: null,
      expiresAt: new Date(Date.now() - 10_000),
      order: { cashierId: 11, orderCode: 'HD-1', status: 'PAID', paymentMethod: 'CASH', cashAmount: { lte: () => false } },
    });
    await expect(service.checkout(10, buildActor())).rejects.toMatchObject({ status: 409 });

    // Already claimed race (updateMany count === 0)
    baseTx.cashDrawerGrant.findUnique.mockResolvedValueOnce({
      orderId: 10,
      sessionId: 'sess-1',
      driver: 'RAWBT_USB',
      lanEndpoint: null,
      consumedAt: null,
      expiresAt: new Date(Date.now() + 60_000),
      order: { cashierId: 11, orderCode: 'HD-2', status: 'PAID', paymentMethod: 'SPLIT', cashAmount: { lte: () => false } },
    });
    baseTx.cashDrawerGrant.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(service.checkout(10, buildActor())).rejects.toMatchObject({ status: 409 });

    // Happy checkout LAN release
    baseTx.cashDrawerGrant.findUnique.mockResolvedValueOnce({
      orderId: 10,
      sessionId: 'sess-1',
      driver: 'LAN_ESCPOS',
      lanEndpoint: '127.0.0.1:9100',
      consumedAt: null,
      expiresAt: new Date(Date.now() + 60_000),
      order: { cashierId: 11, orderCode: 'HD-3', status: 'PAID', paymentMethod: 'CASH', cashAmount: { lte: () => false } },
    });
    baseTx.cashDrawerGrant.updateMany.mockResolvedValueOnce({ count: 1 });
    await expect(service.checkout(10, buildActor())).resolves.toEqual({
      driver: 'LAN_ESCPOS',
      print: { host: '127.0.0.1', port: 9100, bytesSent: 5 },
    });

    // Happy checkout LOCAL_BRIDGE release (does not invoke LAN socket)
    lan.openCashDrawer.mockClear();
    baseTx.cashDrawerGrant.findUnique.mockResolvedValueOnce({
      orderId: 11,
      sessionId: 'sess-1',
      driver: 'LOCAL_BRIDGE',
      lanEndpoint: null,
      consumedAt: null,
      expiresAt: new Date(Date.now() + 60_000),
      order: { cashierId: 11, orderCode: 'HD-4', status: 'PAID', paymentMethod: 'SPLIT', cashAmount: { lte: () => false } },
    });
    baseTx.cashDrawerGrant.updateMany.mockResolvedValueOnce({ count: 1 });
    await expect(service.checkout(11, buildActor())).resolves.toEqual({ driver: 'LOCAL_BRIDGE' });
    expect(lan.openCashDrawer).not.toHaveBeenCalled();
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        detail: 'HD-4',
        metadata: expect.objectContaining({
          driver: 'LOCAL_BRIDGE',
          outcome: 'AUTHORIZED_LOCAL_BRIDGE',
          source: 'CHECKOUT',
        }),
      }),
    );
  });
});
