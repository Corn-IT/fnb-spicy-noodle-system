import type { IncomingHttpHeaders } from 'node:http';
import { JwtService } from '@nestjs/jwt';
import { UiPreferencesSchema, UserPermissionsSchema, SocketEvents, SocketRooms } from '@fnb/shared';
import { describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../../common/prisma/prisma.service';
import { signTableGuestSessionToken } from '../../common/security/table-qr-session.util';
import { PosSocketGateway } from '../pos-socket.gateway';

const staff = {
  id: 3,
  employeeId: 9,
  username: 'cashier01',
  isSuperAdmin: false,
  isActive: true,
  permissions: UserPermissionsSchema.parse({ pos: { view: true } }),
};

function createClient(auth: Record<string, unknown>) {
  return {
    handshake: { auth },
    data: {} as Record<string, unknown>,
    join: vi.fn(async () => undefined),
    disconnect: vi.fn(),
  };
}

describe('PosSocketGateway', () => {
  it('should allow a valid staff access token into the cashier room', async () => {
    const jwt = { verifyAsync: vi.fn().mockResolvedValue({ sub: 3, tokenType: 'access' }) };
    const prisma = { user: { findUnique: vi.fn().mockResolvedValue(staff) }, diningTable: { findUnique: vi.fn() } };
    const client = createClient({ token: 'valid-jwt' });
    const gateway = new PosSocketGateway(jwt as unknown as JwtService, prisma as never);

    await gateway.handleConnection(client as never);

    expect(jwt.verifyAsync).toHaveBeenCalledWith('valid-jwt', { audience: 'fnb-pos:staff-access' });
    expect(client.data.user).toMatchObject({ id: 3, username: 'cashier01' });
    expect(client.join).toHaveBeenCalledWith(expect.arrayContaining([SocketRooms.POS_CASHIER]));
    expect(client.disconnect).not.toHaveBeenCalled();
  });

  it('keeps account updates available while restricting business rooms by module', async () => {
    const jwt = { verifyAsync: vi.fn().mockResolvedValue({ sub: 3, tokenType: 'access' }) };
    const permissions = UserPermissionsSchema.parse({ schedules: { view: true } });
    const prisma = { user: { findUnique: vi.fn().mockResolvedValue({ ...staff, permissions }) } };
    const client = createClient({ token: 'fixture' });
    const gateway = new PosSocketGateway(jwt as never, prisma as never);
    await gateway.handleConnection(client as never);
    expect(client.join).toHaveBeenCalledWith([SocketRooms.userAccount(3), SocketRooms.STAFF_SCHEDULES]);

    const account = { socketsLeave: vi.fn(), socketsJoin: vi.fn(), emit: vi.fn() };
    (gateway as unknown as { server: unknown }).server = { in: () => ({ except: () => account }) };
    gateway.emitPermissionsUpdated(3, UserPermissionsSchema.parse({ pos: { view: true }, dashboard: { view: false } }));
    expect(account.socketsLeave).toHaveBeenCalledWith([
      SocketRooms.STAFF_DASHBOARD,
      SocketRooms.STAFF_INVOICES,
      SocketRooms.STAFF_CASHFLOW,
      SocketRooms.STAFF_INVENTORY,
      SocketRooms.STAFF_DISCOUNTS,
      SocketRooms.STAFF_PAYMENT_QR,
      SocketRooms.STAFF_EMPLOYEES,
      SocketRooms.STAFF_SCHEDULES,
      SocketRooms.STAFF_PAYROLL,
      SocketRooms.STAFF_MDM,
      SocketRooms.STAFF_RBAC,
    ]);
    expect(account.socketsJoin).toHaveBeenCalledWith([SocketRooms.POS_CASHIER]);
    expect(account.emit).toHaveBeenCalledWith(SocketEvents.PERMISSIONS_UPDATED, expect.anything());
  });

  it('separates an order-bound guest from the table room used by idle guests', async () => {
    const jwt = { verifyAsync: vi.fn() };
    const prisma = {
      user: { findUnique: vi.fn() },
      diningTable: { findUnique: vi.fn().mockResolvedValue({ id: 7, name: 'Bàn 07', activeOrderId: 42, qrRevision: 1 }) },
      order: { findUnique: vi.fn().mockResolvedValue({ id: 42, tableId: 7, status: 'SERVING' }) },
    };
    const clientWithOrder = createClient({ qrToken: 'a'.repeat(64), orderId: '42' });
    const clientIdle = createClient({ qrToken: 'a'.repeat(64) });
    const gateway = new PosSocketGateway(jwt as unknown as JwtService, prisma as never);

    await gateway.handleConnection(clientWithOrder as never);
    await gateway.handleConnection(clientIdle as never);

    const credentialRoom = expect.stringMatching(/^table_qr_7_[a-f0-9]{64}$/);
    expect(clientWithOrder.join).toHaveBeenCalledExactlyOnceWith([credentialRoom, SocketRooms.orderSession(42)]);
    expect(clientIdle.join).toHaveBeenCalledExactlyOnceWith([SocketRooms.tableSession(7), credentialRoom]);
    expect(jwt.verifyAsync).not.toHaveBeenCalled();
  });

  it('notifies and disconnects only the previous QR credential, even when another guest shares the order room', async () => {
    const oldToken = 'a'.repeat(64);
    const newToken = 'b'.repeat(64);
    const gateway = new PosSocketGateway({} as JwtService, {
      diningTable: { findUnique: vi.fn(async ({ where }) => ({ id: 7, name: where.qrToken, activeOrderId: 42, qrRevision: 1 })) },
      order: { findUnique: vi.fn().mockResolvedValue({ id: 42, tableId: 7, status: 'SERVING' }) },
    } as never);
    const priorClient = createClient({ qrToken: oldToken.toUpperCase(), orderId: 42 });
    const currentClient = createClient({ qrToken: newToken, orderId: 42 });
    await gateway.handleConnection(priorClient as never);
    await gateway.handleConnection(currentClient as never);
    const expired = { emit: vi.fn(), disconnectSockets: vi.fn() };
    const targetRoom = vi.fn(() => expired);
    (gateway as unknown as { server: unknown }).server = { in: targetRoom };

    gateway.emitTableQrRotated(7, oldToken);

    expect(targetRoom).toHaveBeenCalledExactlyOnceWith(priorClient.data.qrCredentialRoom);
    expect(priorClient.data.qrCredentialRoom).not.toBe(currentClient.data.qrCredentialRoom);
    expect(priorClient.data.qrCredentialRoom).not.toContain(oldToken);
    expect(expired.emit).toHaveBeenCalledExactlyOnceWith(SocketEvents.TABLE_QR_ROTATED, { tableId: 7, rotatedAt: expect.any(String) });
    expect(expired.emit).toHaveBeenCalledBefore(expired.disconnectSockets);
    expect(expired.disconnectSockets).toHaveBeenCalledOnce();
  });

  it('rechecks credentials when QR rotation overlaps guest authentication before the room join', async () => {
    const table = { id: 7, name: 'Bàn 07', activeOrderId: 42, qrRevision: 1 };
    let enteredLookup = () => {};
    let finishLookup = () => {};
    const lookupStarted = new Promise<void>((resolve) => { enteredLookup = resolve; });
    const lookupMayFinish = new Promise<void>((resolve) => { finishLookup = resolve; });
    const findTable = vi.fn().mockResolvedValueOnce(table).mockResolvedValueOnce(null);
    const gateway = new PosSocketGateway({} as JwtService, {
      diningTable: { findUnique: findTable },
      masterData: { findUnique: vi.fn().mockResolvedValue(null) },
      order: { findUnique: vi.fn(async () => {
        enteredLookup();
        await lookupMayFinish;
        return { id: 42, tableId: 7, status: 'SERVING' };
      }) },
    } as never);
    const client = createClient({ qrToken: 'a'.repeat(64), orderId: 42 });
    const connecting = gateway.handleConnection(client as never);
    await lookupStarted;
    gateway.emitTableQrRotated(7, 'a'.repeat(64));
    finishLookup();
    await connecting;

    expect(findTable).toHaveBeenCalledTimes(2);
    expect(client.join).not.toHaveBeenCalled();
    expect(client.disconnect).toHaveBeenCalledWith(true);
  });

  it('should reject a DINE_IN QR guest joining another table active order (anti-IDOR)', async () => {
    const prisma = {
      diningTable: { findUnique: vi.fn().mockResolvedValue({ id: 2, name: 'Bàn 02' }) },
      order: {
        findUnique: vi.fn().mockResolvedValue({
          id: 42,
          orderCode: 'HD-42',
          tableId: 1,
          orderType: 'DINE_IN',
          orderSource: 'QR_CODE',
          status: 'SERVING',
          tableTransferLogs: [],
        }),
      },
    } as unknown as PrismaService;
    const gateway = new PosSocketGateway({} as JwtService, prisma);
    const client = {
      handshake: { auth: { qrToken: 'b'.repeat(64), orderId: 42 } },
      data: {},
      join: vi.fn(),
    };

    await expect(
      (gateway as unknown as { authenticate: (s: unknown) => Promise<void> }).authenticate(client),
    ).rejects.toThrow(/Order does not belong/);
    expect(client.join).not.toHaveBeenCalled();
  });

  it('should disconnect clients with missing or invalid staff authentication', async () => {
    const jwt = { verifyAsync: vi.fn().mockRejectedValue(new Error('invalid signature')) };
    const prisma = { user: { findUnique: vi.fn() }, diningTable: { findUnique: vi.fn() } };
    const gateway = new PosSocketGateway(jwt as unknown as JwtService, prisma as never);
    const missing = createClient({});
    const invalid = createClient({ token: 'expired-or-invalid' });

    await gateway.handleConnection(missing as never);
    await gateway.handleConnection(invalid as never);

    expect(missing.disconnect).toHaveBeenCalledWith(true);
    expect(invalid.disconnect).toHaveBeenCalledWith(true);
    expect(missing.join).not.toHaveBeenCalled();
    expect(invalid.join).not.toHaveBeenCalled();
  });

  it('should validate the handshake in connection middleware before the socket joins its namespace', async () => {
    const jwt = { verifyAsync: vi.fn().mockRejectedValue(new Error('expired')) };
    const prisma = { user: { findUnique: vi.fn() }, diningTable: { findUnique: vi.fn() } };
    const gateway = new PosSocketGateway(jwt as unknown as JwtService, prisma as never);
    let middleware: ((client: never, next: (error?: Error) => void) => void) | undefined;
    gateway.afterInit({
      server: { engine: { use: vi.fn() } },
      use: (handler: typeof middleware) => { middleware = handler; },
    } as never);
    const client = createClient({ token: 'invalid' });
    const next = vi.fn();

    await new Promise<void>((resolve) => middleware?.(client as never, (error) => { next(error); resolve(); }));

    expect(next).toHaveBeenCalledWith(expect.any(Error));
    expect(client.join).not.toHaveBeenCalled();
  });

  it('checks Origin and Fetch Metadata before the Engine.IO transport handles the request', () => {
    type Guard = (request: { headers: IncomingHttpHeaders }, response: unknown, next: (error?: Error) => void) => void;
    const useEngineMiddleware = vi.fn<(guard: Guard) => void>();
    const gateway = new PosSocketGateway({} as JwtService, {} as PrismaService);
    gateway.afterInit({
      server: { engine: { use: useEngineMiddleware } },
      use: vi.fn(),
    } as never);
    const guard = useEngineMiddleware.mock.calls[0]?.[0];
    expect(guard).toBeTypeOf('function');

    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('FNB_CORS_ORIGIN', 'https://pos.example.test');
    try {
      const requestCases: Array<[IncomingHttpHeaders, boolean]> = [
        [{ origin: 'https://pos.example.test' }, true],
        [{ 'sec-fetch-site': 'same-origin' }, true],
        [{}, true],
        [{ 'sec-fetch-site': 'cross-site' }, false],
        [{ 'sec-fetch-site': 'same-site' }, false],
        [{ origin: 'null' }, false],
        [{ origin: 'https://pos.example.test/' }, false],
        [{ origin: 'https://pos.example.test:443' }, false],
        [{ origin: 'https://other.example.test' }, false],
        [{ origin: 'http://localhost:5173' }, false],
      ];
      for (const [headers, allowed] of requestCases) {
        const next = vi.fn();
        guard?.({ headers }, null, next);
        expect(next).toHaveBeenCalledExactlyOnceWith(allowed ? undefined : expect.any(Error));
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('should reject WebSocket handshakes from untrusted cross-origin domains', async () => {
    const gateway = new PosSocketGateway(
      { verifyAsync: vi.fn() } as unknown as JwtService,
      { diningTable: { findUnique: vi.fn() } } as unknown as PrismaService,
    );
    let middleware: ((client: unknown, next: (err?: Error) => void) => Promise<void>) | undefined;
    gateway.afterInit({
      server: { engine: { use: vi.fn() } },
      use: (fn: (client: unknown, next: (err?: Error) => void) => Promise<void>) => {
        middleware = fn;
      },
    } as never);

    const client = {
      handshake: {
        headers: { origin: 'https://evil-attacker.com' },
        auth: { token: 'valid.jwt.token' },
      },
      data: {},
      join: vi.fn(),
    };
    const next = vi.fn();

    await middleware?.(client, next);

    expect(next).toHaveBeenCalledWith(expect.any(Error));
    expect(client.join).not.toHaveBeenCalled();
  });

  it('should reject guest QR socket from joining an order room that is VOIDED or TAKEAWAY (anti-IDOR)', async () => {
    const prisma = {
      diningTable: {
        findUnique: vi.fn().mockResolvedValue({ id: 5, tableNumber: 5, isActive: true }),
      },
      order: {
        findUnique: vi.fn().mockResolvedValue({
          id: 999,
          tableId: null,
          orderType: 'TAKEAWAY',
          orderSource: 'POS_CASHIER',
          status: 'SERVING',
        }),
      },
    } as unknown as PrismaService;
    const gateway = new PosSocketGateway({} as JwtService, prisma);
    let middleware: ((client: unknown, next: (err?: Error) => void) => Promise<void>) | undefined;
    gateway.afterInit({
      server: { engine: { use: vi.fn() } },
      use: (fn: (client: unknown, next: (err?: Error) => void) => Promise<void>) => {
        middleware = fn;
      },
    } as never);

    const client = {
      handshake: { auth: { qrToken: 'table-5-qr-token', orderId: 999 } },
      data: {},
      join: vi.fn(),
    };
    const next = vi.fn();

    await middleware?.(client, next);

    expect(next).toHaveBeenCalledWith(expect.any(Error));
    expect(client.join).not.toHaveBeenCalled();
  });

  it('should publish POS and QR events to their contracted rooms and global broadcasts', () => {
    const emissions: Array<{ room: string | null; event: string; payload: unknown }> = [];
    const gateway = new PosSocketGateway({} as JwtService, {} as PrismaService);
    (
      gateway as unknown as {
        server: {
          emit: (event: string, payload: unknown) => void;
          to: (room: string) => { emit: (event: string, payload: unknown) => void };
        };
      }
    ).server = {
      emit: (event, payload) => emissions.push({ room: null, event, payload }),
      to: (room) => ({ emit: (event, payload) => emissions.push({ room, event, payload }) }),
    };
    const payload = { orderId: 42 };

    gateway.emitQrNewOrder(payload);
    gateway.emitQrAddonOrder(payload);
    gateway.emitOrderStatusUpdated(42, payload);
    gateway.emitOrderSessionRedirected(42, payload);
    gateway.emitTableGridSync(payload);
    gateway.emitMenuUpdated({ updatedAt: 't1' });
    gateway.emitScheduleUpdated(payload);
    gateway.emitPayrollUpdated(payload);
    gateway.emitStoreSettingsUpdated({ version: 'v1' });
    const perms = UserPermissionsSchema.parse({ pos: { view: true } });
    gateway.emitPermissionsUpdated(7, perms);
    const prefs = UiPreferencesSchema.parse({ sidebarCollapsed: true });
    gateway.emitAccountPreferencesUpdated(7, prefs);
    const qrNotice = {
      orderId: 42,
      tableId: 7,
      kind: 'PROVISIONAL_BILL_PRINTED' as const,
      totalAmount: 150000,
      timestamp: '2026-11-22T12:00:00.000Z',
    };
    gateway.emitQrOrderNotice(42, qrNotice);
    gateway.emitTableOrderNotice(7, {
      orderId: 42,
      tableId: 7,
      kind: 'GUEST_ORDER_CREATED',
      batchNo: 1,
      totalAmount: 50000,
      timestamp: '2026-11-22T12:00:00.000Z',
    });

    expect(emissions).toEqual([
      { room: SocketRooms.POS_CASHIER, event: SocketEvents.ORDER_QR_NEW, payload },
      { room: SocketRooms.POS_CASHIER, event: SocketEvents.TABLE_GRID_SYNC, payload },
      { room: SocketRooms.STAFF_DASHBOARD, event: SocketEvents.DASHBOARD_UPDATED, payload: { updatedAt: expect.any(String) } },
      { room: SocketRooms.POS_CASHIER, event: SocketEvents.ORDER_QR_ADDON, payload },
      { room: SocketRooms.POS_CASHIER, event: SocketEvents.TABLE_GRID_SYNC, payload },
      { room: SocketRooms.STAFF_DASHBOARD, event: SocketEvents.DASHBOARD_UPDATED, payload: { updatedAt: expect.any(String) } },
      { room: SocketRooms.orderSession(42), event: SocketEvents.ORDER_STATUS_UPDATED, payload },
      { room: SocketRooms.orderSession(42), event: SocketEvents.ORDER_SESSION_REDIRECTED, payload },
      { room: SocketRooms.POS_CASHIER, event: SocketEvents.TABLE_GRID_SYNC, payload },
      { room: SocketRooms.STAFF_DASHBOARD, event: SocketEvents.DASHBOARD_UPDATED, payload: { updatedAt: expect.any(String) } },
      { room: null, event: SocketEvents.MENU_UPDATED, payload: { updatedAt: 't1' } },
      { room: SocketRooms.STAFF_SCHEDULES, event: SocketEvents.SCHEDULE_UPDATED, payload },
      { room: SocketRooms.STAFF_PAYROLL, event: SocketEvents.PAYROLL_UPDATED, payload: { updatedAt: expect.any(String) } },
      { room: SocketRooms.STAFF_DASHBOARD, event: SocketEvents.DASHBOARD_UPDATED, payload: { updatedAt: expect.any(String) } },
      { room: SocketRooms.STAFF_PAYROLL, event: SocketEvents.PAYROLL_UPDATED, payload },
      { room: SocketRooms.STAFF_DASHBOARD, event: SocketEvents.DASHBOARD_UPDATED, payload: { updatedAt: expect.any(String) } },
      { room: null, event: SocketEvents.STORE_SETTINGS_UPDATED, payload: { version: 'v1' } },
      {
        room: SocketRooms.userAccount(7),
        event: SocketEvents.PERMISSIONS_UPDATED,
        payload: { userId: 7, permissions: perms, updatedAt: expect.any(String) },
      },
      {
        room: SocketRooms.userAccount(7),
        event: SocketEvents.ACCOUNT_PREFERENCES_UPDATED,
        payload: { userId: 7, uiPreferences: prefs, updatedAt: expect.any(String) },
      },
      { room: SocketRooms.orderSession(42), event: SocketEvents.QR_ORDER_NOTICE, payload: qrNotice },
      {
        room: SocketRooms.tableSession(7),
        event: SocketEvents.QR_ORDER_NOTICE,
        payload: {
          orderId: 42,
          tableId: 7,
          kind: 'GUEST_ORDER_CREATED',
          batchNo: 1,
          totalAmount: 50000,
          timestamp: '2026-11-22T12:00:00.000Z',
        },
      },
    ]);
  });

  it('tracks staff session presence, revokes rooms, broadcasts drafts/auto-cancel, and handles transferred QR guests', async () => {
    vi.useFakeTimers();
    try {
      const emissions: Array<{ room: string; event: string; payload: unknown }> = [];
      const disconnectSockets = vi.fn();
      const jwt = { verifyAsync: vi.fn().mockResolvedValue({ sub: 3, tokenType: 'access', sid: 'sid-1' }) };
      const prisma = {
        user: { findUnique: vi.fn().mockResolvedValue({ ...staff, activeSessionId: 'sid-1', activeSessionAt: new Date() }) },
        diningTable: {
          findUnique: vi.fn(async ({ where }: { where: { qrToken: string } }) => (
            where.qrToken === 'a'.repeat(64)
              ? { id: 9, name: 'Bàn 09 mới', activeOrderId: null, qrRevision: 1 }
              : null
          )),
        },
        masterData: {
          findUnique: vi.fn().mockResolvedValue({ metadata: { qrToken: 'c'.repeat(64) } }),
        },
        order: {
          findUnique: vi.fn().mockResolvedValue({
            id: 77,
            orderCode: 'HD-77',
            tableId: 12,
            orderType: 'DINE_IN',
            orderSource: 'QR_CODE',
            status: 'SERVING',
            qrTransferGrants: [{ tableId: 9, qrRevision: 1 }],
          }),
        },
      };

      const gateway = new PosSocketGateway(jwt as unknown as JwtService, prisma as never);
      (gateway as unknown as { server: unknown }).server = {
        emit: vi.fn(),
        to: (room: string) => ({ emit: (event: string, payload: unknown) => emissions.push({ room, event, payload }) }),
        in: () => ({ disconnectSockets, socketsJoin: vi.fn(), socketsLeave: vi.fn() }),
      };

      const staffSocket = { ...createClient({ token: 'tok' }), id: 'sock-1' };
      await gateway.handleConnection(staffSocket as never);
      expect(gateway.isSessionOnline('sid-1')).toBe(true);
      expect(gateway.isSessionOnline(null)).toBe(false);

      gateway.emitSessionRevoked('sid-1', {
        reason: 'FORCED_LOGOUT',
        revokedAt: '2026-11-28T00:00:00.000Z',
        message: 'Đã đăng xuất',
      });
      expect(gateway.isSessionOnline('sid-1')).toBe(false);
      await vi.advanceTimersByTimeAsync(150);
      expect(disconnectSockets).toHaveBeenCalledWith(true);

      // Connect another staff socket & disconnect cleanly
      const staffSocket2 = { ...createClient({ token: 'tok' }), id: 'sock-2' };
      await gateway.handleConnection(staffSocket2 as never);
      gateway.handleDisconnect(staffSocket2 as never);
      expect(gateway.isSessionOnline('sid-1')).toBe(false);

      // Transferred table QR guest authenticates for old table with signed guestSessionToken so wake-up redirect completes
      const transferredGuest = createClient({
        qrToken: 'a'.repeat(64),
        orderId: 77,
        guestSessionToken: signTableGuestSessionToken(77, 9, 1),
      });
      await gateway.handleConnection(transferredGuest as never);
      expect(transferredGuest.join).toHaveBeenCalledWith(expect.arrayContaining([SocketRooms.orderSession(77)]));

      // Transferred table QR guest without signed guestSessionToken is rejected (anti-eavesdropping)
      const unauthenticatedTransferredGuest = createClient({ qrToken: 'a'.repeat(64), orderId: 77 });
      await expect(
        (gateway as unknown as { authenticate: (s: unknown) => Promise<void> }).authenticate(unauthenticatedTransferredGuest),
      ).rejects.toThrow(/Order does not belong/);

      // Takeaway guest without orderId joins PUBLIC_MENU
      const takeawayPublicGuest = createClient({ qrToken: 'c'.repeat(64) });
      await gateway.handleConnection(takeawayPublicGuest as never);
      expect(takeawayPublicGuest.join).toHaveBeenCalledWith(expect.arrayContaining([SocketRooms.PUBLIC_MENU]));

      // Extra event emitters + catalog revision
      const revBefore = gateway.getMenuCatalogRevision();
      gateway.emitMenuUpdated({ updatedAt: 't2' });
      expect(gateway.getMenuCatalogRevision()).toBe(revBefore + 1);
      gateway.emitPosDraftsUpdated({ action: 'UPSERT', draftId: 5, revision: 2 });
      gateway.emitQrAutoCancelled(77, {
        orderId: 77,
        orderCode: 'HD-77',
        tableId: 12,
        tableLabel: 'Bàn 12',
        kind: 'NEW',
        cancelledItemCount: 2,
        autoCancelMinutes: 12,
        reason: 'Expired',
        cancelledAt: '2026-11-28T00:00:00.000Z',
      });
      expect(emissions.some((e) => e.event === SocketEvents.POS_DRAFTS_UPDATED)).toBe(true);
      expect(emissions.some((e) => e.event === SocketEvents.ORDER_QR_AUTO_CANCELLED)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('enforces strict 12-module RBAC room isolation, session revocation cleanup, and sanitized cross-room emitters', async () => {
    const cases = [
      { key: 'pos', room: SocketRooms.POS_CASHIER },
      { key: 'dashboard', room: SocketRooms.STAFF_DASHBOARD },
      { key: 'invoices', room: SocketRooms.STAFF_INVOICES },
      { key: 'cashflow', room: SocketRooms.STAFF_CASHFLOW },
      { key: 'inventory', room: SocketRooms.STAFF_INVENTORY },
      { key: 'discounts', room: SocketRooms.STAFF_DISCOUNTS },
      { key: 'paymentQr', room: SocketRooms.STAFF_PAYMENT_QR },
      { key: 'employees', room: SocketRooms.STAFF_EMPLOYEES },
      { key: 'schedules', room: SocketRooms.STAFF_SCHEDULES },
      { key: 'payroll', room: SocketRooms.STAFF_PAYROLL },
      { key: 'mdm', room: SocketRooms.STAFF_MDM },
      { key: 'rbac', room: SocketRooms.STAFF_RBAC },
    ] as const;

    for (const entry of cases) {
      const jwt = { verifyAsync: vi.fn().mockResolvedValue({ sub: 11, tokenType: 'access' }) };
      const permissions = UserPermissionsSchema.parse({
        [entry.key]: { view: true },
        ...(entry.key === 'dashboard' ? {} : { dashboard: { view: false } }),
      });
      const prisma = { user: { findUnique: vi.fn().mockResolvedValue({ ...staff, id: 11, permissions }) } };
      const client = createClient({ token: 'tok' });
      const gateway = new PosSocketGateway(jwt as never, prisma as never);
      await gateway.handleConnection(client as never);
      expect(client.join).toHaveBeenCalledExactlyOnceWith([SocketRooms.userAccount(11), entry.room]);
    }

    // Super admin joins all 12 business rooms
    const superJwt = { verifyAsync: vi.fn().mockResolvedValue({ sub: 1, tokenType: 'access' }) };
    const superPrisma = {
      user: {
        findUnique: vi.fn().mockResolvedValue({
          ...staff,
          id: 1,
          isSuperAdmin: true,
          permissions: UserPermissionsSchema.parse({}),
        }),
      },
    };
    const superClient = createClient({ token: 'tok' });
    const superGateway = new PosSocketGateway(superJwt as never, superPrisma as never);
    await superGateway.handleConnection(superClient as never);
    expect(superClient.join).toHaveBeenCalledExactlyOnceWith([
      SocketRooms.userAccount(1),
      ...cases.map((c) => c.room),
    ]);

    // emitSessionRevoked strips all 12 rooms + userAccount
    const revokeRoom = { socketsJoin: vi.fn(), socketsLeave: vi.fn(), emit: vi.fn(), disconnectSockets: vi.fn() };
    const gateway = new PosSocketGateway({} as JwtService, {} as PrismaService);
    const emissions: Array<{ room: string | string[]; event: string; payload: unknown }> = [];
    (gateway as unknown as { server: unknown }).server = {
      to: (room: string | string[]) => ({ emit: (event: string, payload: unknown) => emissions.push({ room, event, payload }) }),
      in: () => revokeRoom,
    };
    gateway.emitSessionRevoked('sid-revoke', { reason: 'ADMIN_REVOKED', at: '2026-12-05T02:00:00.000Z' }, 99);
    expect(revokeRoom.socketsLeave).toHaveBeenCalledWith([
      ...cases.map((c) => c.room),
      SocketRooms.userAccount(99),
    ]);

    // Zero leakage from TABLE_GRID_SYNC -> STAFF_DASHBOARD
    emissions.length = 0;
    gateway.emitTableGridSync({ orderId: 88, sensitiveAmount: 999000 });
    expect(emissions).toEqual([
      { room: SocketRooms.POS_CASHIER, event: SocketEvents.TABLE_GRID_SYNC, payload: { orderId: 88, sensitiveAmount: 999000 } },
      { room: SocketRooms.STAFF_DASHBOARD, event: SocketEvents.DASHBOARD_UPDATED, payload: { updatedAt: expect.any(String) } },
    ]);

    // Category-scoped MDM routing + new back-office emitters
    emissions.length = 0;
    gateway.emitDashboardUpdated({ reason: 'void' });
    gateway.emitInvoicesUpdated({ reason: 'checkout' });
    gateway.emitCashflowUpdated({ reason: 'settled' });
    gateway.emitInventoryUpdated({ reason: 'created' });
    gateway.emitDiscountsUpdated({ reason: 'toggled' });
    gateway.emitPaymentQrUpdated({ reason: 'reordered' });
    gateway.emitEmployeesUpdated({ reason: 'updated' });
    gateway.emitMdmUpdated({ category: 'SUPPLIER' });
    gateway.emitMdmUpdated({ category: 'POSITION' });
    gateway.emitMdmUpdated({ category: 'MENU_CATEGORY' });
    gateway.emitRbacUpdated({ reason: 'permissions_updated' });

    expect(emissions).toEqual([
      { room: SocketRooms.STAFF_DASHBOARD, event: SocketEvents.DASHBOARD_UPDATED, payload: { reason: 'void' } },
      { room: SocketRooms.STAFF_INVOICES, event: SocketEvents.INVOICES_UPDATED, payload: { reason: 'checkout' } },
      { room: SocketRooms.STAFF_CASHFLOW, event: SocketEvents.CASHFLOW_UPDATED, payload: { reason: 'settled' } },
      { room: SocketRooms.STAFF_INVENTORY, event: SocketEvents.INVENTORY_UPDATED, payload: { reason: 'created' } },
      { room: [SocketRooms.STAFF_DISCOUNTS, SocketRooms.POS_CASHIER], event: SocketEvents.DISCOUNTS_UPDATED, payload: { reason: 'toggled' } },
      { room: [SocketRooms.STAFF_PAYMENT_QR, SocketRooms.POS_CASHIER], event: SocketEvents.PAYMENT_QR_UPDATED, payload: { reason: 'reordered' } },
      {
        room: [SocketRooms.STAFF_EMPLOYEES, SocketRooms.STAFF_SCHEDULES, SocketRooms.STAFF_PAYROLL, SocketRooms.STAFF_RBAC],
        event: SocketEvents.EMPLOYEES_UPDATED,
        payload: { reason: 'updated' },
      },
      {
        room: [SocketRooms.STAFF_MDM, SocketRooms.STAFF_INVENTORY],
        event: SocketEvents.MDM_UPDATED,
        payload: { updatedAt: expect.any(String), category: 'SUPPLIER' },
      },
      {
        room: [SocketRooms.STAFF_MDM, SocketRooms.STAFF_EMPLOYEES],
        event: SocketEvents.MDM_UPDATED,
        payload: { updatedAt: expect.any(String), category: 'POSITION' },
      },
      {
        room: SocketRooms.STAFF_MDM,
        event: SocketEvents.MDM_UPDATED,
        payload: { updatedAt: expect.any(String), category: 'MENU_CATEGORY' },
      },
      { room: SocketRooms.STAFF_RBAC, event: SocketEvents.RBAC_UPDATED, payload: { reason: 'permissions_updated' } },
    ]);
  });

  it('emitTakeawayQrRotated notifies stale takeaway guests with TABLE_QR_ROTATED before disconnecting them', () => {
    const expired = { emit: vi.fn(), disconnectSockets: vi.fn() };
    const inRoom = vi.fn(() => expired);
    const gateway = new PosSocketGateway({} as JwtService, {} as PrismaService);
    (gateway as unknown as { server: unknown }).server = { in: inRoom };

    gateway.emitTakeawayQrRotated('t'.repeat(64));

    expect(inRoom).toHaveBeenCalledWith(expect.stringMatching(/^table_qr_takeaway_[a-f0-9]{64}$/));
    expect(expired.emit).toHaveBeenCalledExactlyOnceWith(SocketEvents.TABLE_QR_ROTATED, {
      tableId: null,
      rotatedAt: expect.any(String),
    });
    expect(expired.emit).toHaveBeenCalledBefore(expired.disconnectSockets);
    expect(expired.disconnectSockets).toHaveBeenCalledOnce();
  });
});
