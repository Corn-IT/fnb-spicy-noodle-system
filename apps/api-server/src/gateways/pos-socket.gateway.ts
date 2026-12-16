import {
  resolveTableQrOrderId,
  verifyTableGuestSessionToken,
} from '../common/security/table-qr-session.util';
import { createHash } from 'node:crypto';
import type { IncomingHttpHeaders, IncomingMessage } from 'node:http';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import {
  type AccountPreferencesUpdatedSocketPayload,
  AuthPrincipalSchema,
  type AuthPrincipal,
  type PermissionsUpdatedSocketPayload,
  QrOrderNoticePayloadSchema,
  QrTableRotatedPayloadSchema,
  TableAvailabilityChangedPayloadSchema,
  QrTokenSchema,
  SocketEvents,
  SocketNamespace,
  SocketRooms,
  normalizeQrToken,
  type QrAutoCancelledPayload,
  type QrOrderNoticePayload,
  type PosDraftInvalidationPayload,
  type TableAvailabilityChangedPayload,
  type UiPreferences,
  type UserPermissions,
  UserPermissionsSchema,
  type RevokedSessionNotice,
} from '@fnb/shared';
import {
  WebSocketGateway,
  WebSocketServer,
  type OnGatewayConnection,
  type OnGatewayDisconnect,
  type OnGatewayInit,
} from '@nestjs/websockets';
import type { Namespace, ServerOptions, Socket } from 'socket.io';
import { PrismaService } from '../common/prisma/prisma.service';
import { isAllowedCorsOrigin, parseAllowedCorsOrigins } from '../common/security/cors-origin.util';
import { STAFF_ACCESS_AUDIENCE } from '../common/security/token-keys';
import {
  assertActiveSessionMatches,
  extractTokenSessionId,
} from '../common/security/session-validation.util';
import {
  isTakeawayQrToken,
  verifyTakeawayGuestSessionToken,
} from '../common/security/takeaway-qr.util';

type SocketAuth = {
  token?: unknown;
  qrToken?: unknown;
  orderId?: unknown;
  guestSessionToken?: unknown;
};
type PosSocket = Socket & {
  data: Socket['data'] & {
    authMode?: 'staff' | 'guest';
    user?: AuthPrincipal;
    staffAuthorizationVersion?: number;
    guestAuthorizationVersion?: number;
    qrCredentialRoom?: string;
    sessionId?: string;
    sessionDeadline?: number;
    orderId?: number;
    tableId?: number;
  };
};

const STAFF_BUSINESS_ROOMS = [
  SocketRooms.POS_CASHIER,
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
] as const;
const REVOKING_STAFF_ROOM = 'staff_revoking_room';

function isConfiguredSocketOrigin(origin: string): boolean {
  const parsed = URL.parse(origin);
  if (!parsed || parsed.origin !== origin || (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')) {
    return false;
  }
  const configuredOrigins = parseAllowedCorsOrigins(
    process.env.FNB_CORS_ORIGIN ?? process.env.CORS_ORIGIN ?? 'http://localhost:5173',
  );
  return isAllowedCorsOrigin(origin, configuredOrigins, process.env.NODE_ENV ?? 'development');
}

function isSocketRequestOriginAllowed(headers: IncomingHttpHeaders | undefined): boolean {
  const origin = headers?.origin;
  if (origin !== undefined) return isConfiguredSocketOrigin(origin);
  const fetchSite = headers?.['sec-fetch-site'];
  // Same-origin polling GET and native clients can omit Origin. Namespace auth is still required.
  return fetchSite === 'same-origin' || fetchSite === undefined;
}

function qrCredentialRoom(tableId: number | 'takeaway', qrToken: string): string {
  const digest = createHash('sha256').update(normalizeQrToken(qrToken)).digest('hex');
  return `table_qr_${tableId}_${digest}`;
}

function staffBusinessRooms(permissions: UserPermissions, isSuperAdmin: boolean): string[] {
  if (isSuperAdmin) return [...STAFF_BUSINESS_ROOMS];
  return [
    ...(permissions.pos.view ? [SocketRooms.POS_CASHIER] : []),
    ...(permissions.dashboard.view ? [SocketRooms.STAFF_DASHBOARD] : []),
    ...(permissions.invoices.view ? [SocketRooms.STAFF_INVOICES] : []),
    ...(permissions.cashflow.view ? [SocketRooms.STAFF_CASHFLOW] : []),
    ...(permissions.inventory.view ? [SocketRooms.STAFF_INVENTORY] : []),
    ...(permissions.discounts.view ? [SocketRooms.STAFF_DISCOUNTS] : []),
    ...(permissions.paymentQr.view ? [SocketRooms.STAFF_PAYMENT_QR] : []),
    ...(permissions.employees.view ? [SocketRooms.STAFF_EMPLOYEES] : []),
    ...(permissions.schedules.view ? [SocketRooms.STAFF_SCHEDULES] : []),
    ...(permissions.payroll.view ? [SocketRooms.STAFF_PAYROLL] : []),
    ...(permissions.mdm.view ? [SocketRooms.STAFF_MDM] : []),
    ...(permissions.rbac.view ? [SocketRooms.STAFF_RBAC] : []),
  ];
}

@Injectable()
@WebSocketGateway({
  namespace: SocketNamespace,
  cors: {
    origin: (origin, callback) => callback(null, origin !== undefined && isConfiguredSocketOrigin(origin)),
  },
} satisfies Partial<ServerOptions> & { namespace: string })
export class PosSocketGateway
  implements OnGatewayInit<Namespace>, OnGatewayConnection<PosSocket>, OnGatewayDisconnect<PosSocket>
{
  @WebSocketServer()
  private server!: Namespace;

  private readonly logger = new Logger(PosSocketGateway.name);
  private readonly sessionConnections = new Map<string, Set<string>>();
  private readonly sessionDeadlines = new Map<string, { at: number; timer: ReturnType<typeof setTimeout> }>();
  private staffAuthorizationVersion = 0;
  private guestAuthorizationVersion = 0;
  private menuCatalogRevision = 0;

  constructor(
    @Inject(JwtService) private readonly jwtService: JwtService,
    @Inject(PrismaService) private readonly prisma: PrismaService,
  ) {}

  afterInit(server: Namespace): void {
    server.server.engine.use((request: IncomingMessage, _response: unknown, next: (error?: Error) => void) => {
      // Runs before Engine.IO creates a transport and for later polling requests and upgrades.
      next(isSocketRequestOriginAllowed(request.headers) ? undefined : new Error('Disallowed WebSocket origin'));
    });
    server.use((client, next) => {
      void this.authenticate(client as PosSocket).then(
        () => next(),
        () => next(new Error('Unauthorized')),
      );
    });
  }

  async handleConnection(client: PosSocket): Promise<void> {
    try {
      if (!client.data.authMode) await this.authenticate(client);
      if (client.data.authMode === 'staff') {
        while (client.data.staffAuthorizationVersion !== this.staffAuthorizationVersion) {
          await this.authenticate(client);
        }
        const user = client.data.user;
        if (!user) throw new Error('Missing staff principal');
        const rooms = [SocketRooms.userAccount(user.id), ...staffBusinessRooms(user.permissions, user.isSuperAdmin)];
        if (client.data.sessionId) {
          const sid = client.data.sessionId;
          const deadline = Math.max(client.data.sessionDeadline ?? 0, this.sessionDeadlines.get(sid)?.at ?? 0);
          if (deadline <= Date.now()) throw new Error('Staff session has expired');
          rooms.push(SocketRooms.userSession(sid));
          if (typeof client.id === 'string' && client.id.length > 0) {
            let sockets = this.sessionConnections.get(sid);
            if (!sockets) {
              sockets = new Set<string>();
              this.sessionConnections.set(sid, sockets);
            }
            sockets.add(client.id);
            this.updateStaffSessionDeadline(sid, user.id, deadline);
          }
        }
        await client.join(rooms);
        return;
      }
      if (client.data.authMode === 'guest') {
        while (client.data.guestAuthorizationVersion !== this.guestAuthorizationVersion) {
          await this.authenticate(client);
        }
        const rooms: string[] = [];
        if (!client.data.orderId && typeof client.data.tableId === 'number') {
          rooms.push(SocketRooms.tableSession(client.data.tableId));
        }
        if (client.data.qrCredentialRoom) rooms.push(client.data.qrCredentialRoom);
        if (client.data.orderId) {
          rooms.push(SocketRooms.orderSession(client.data.orderId));
        } else if (typeof client.data.tableId !== 'number') {
          rooms.push(SocketRooms.PUBLIC_MENU);
        }
        await client.join(rooms);
        return;
      }
      throw new Error('Socket authentication state is missing');
    } catch {
      this.logger.warn('Rejected unauthenticated POS socket connection');
      client.disconnect(true);
    }
  }

  handleDisconnect(client: PosSocket): void {
    const sessionId = client.data?.sessionId;
    if (!sessionId || typeof client.id !== 'string') return;
    const sockets = this.sessionConnections.get(sessionId);
    if (!sockets) return;
    sockets.delete(client.id);
    if (sockets.size === 0) {
      this.sessionConnections.delete(sessionId);
      this.clearSessionDeadline(sessionId);
    }
  }

  private clearSessionDeadline(sessionId: string): void {
    const deadline = this.sessionDeadlines.get(sessionId);
    if (deadline) clearTimeout(deadline.timer);
    this.sessionDeadlines.delete(sessionId);
  }

  updateStaffSessionDeadline(sessionId: string, userId: number, at: number): void {
    if (!this.sessionConnections.has(sessionId) || (this.sessionDeadlines.get(sessionId)?.at ?? 0) >= at) return;
    this.clearSessionDeadline(sessionId);
    const timer = setTimeout(() => {
      this.emitSessionRevoked(sessionId, { reason: 'SESSION_TIMEOUT', at: new Date(at).toISOString() }, userId);
    }, Math.max(0, at - Date.now()));
    timer.unref();
    this.sessionDeadlines.set(sessionId, { at, timer });
  }

  isSessionOnline(sessionId?: string | null): boolean {
    if (!sessionId) return false;
    return (this.sessionConnections.get(sessionId)?.size ?? 0) > 0;
  }

  private forgetStaffSession(sessionId: string): void {
    this.staffAuthorizationVersion++;
    this.sessionConnections.delete(sessionId);
    this.clearSessionDeadline(sessionId);
  }

  disconnectRotatedSession(sessionId: string): void {
    this.forgetStaffSession(sessionId);
    if (typeof this.server?.in === 'function') {
      this.server.in(SocketRooms.userSession(sessionId)).disconnectSockets(true);
    }
  }

  emitSessionRevoked(sessionId: string, payload: RevokedSessionNotice, userId?: number): void {
    if (!sessionId) return;
    this.forgetStaffSession(sessionId);
    this.server?.to(SocketRooms.userSession(sessionId)).emit(SocketEvents.SESSION_REVOKED, {
      ...payload,
      sessionId,
    });
    if (typeof this.server?.in === 'function') {
      const roomTarget = this.server.in(SocketRooms.userSession(sessionId));
      roomTarget.socketsJoin(REVOKING_STAFF_ROOM);
      roomTarget.socketsLeave(userId === undefined
        ? [...STAFF_BUSINESS_ROOMS]
        : [...STAFF_BUSINESS_ROOMS, SocketRooms.userAccount(userId)]);
      setTimeout(() => {
        roomTarget.disconnectSockets(true);
      }, 100);
    }
  }

  emitPermissionsUpdated(userId: number, permissions: UserPermissions, isSuperAdmin = false): void {
    this.staffAuthorizationVersion++;
    const accountRoom = SocketRooms.userAccount(userId);
    const account = typeof this.server?.in === 'function'
      ? this.server.in(accountRoom).except(REVOKING_STAFF_ROOM)
      : undefined;
    if (account) {
      const allowed = staffBusinessRooms(permissions, isSuperAdmin);
      account.socketsLeave(STAFF_BUSINESS_ROOMS.filter((room) => !allowed.includes(room)));
      if (allowed.length > 0) account.socketsJoin(allowed);
    }
    const payload: PermissionsUpdatedSocketPayload = {
      userId,
      permissions,
      updatedAt: new Date().toISOString(),
    };
    (account ?? this.server?.to(accountRoom))?.emit(SocketEvents.PERMISSIONS_UPDATED, payload);
  }

  emitAccountPreferencesUpdated(userId: number, uiPreferences: UiPreferences): void {
    const payload: AccountPreferencesUpdatedSocketPayload = {
      userId,
      uiPreferences,
      updatedAt: new Date().toISOString(),
    };
    this.server
      ?.to(SocketRooms.userAccount(userId))
      .emit(SocketEvents.ACCOUNT_PREFERENCES_UPDATED, payload);
  }

  emitQrNewOrder(payload: unknown): void {
    this.server.to(SocketRooms.POS_CASHIER).emit(SocketEvents.ORDER_QR_NEW, payload);
    this.emitTableGridSync(payload);
  }

  emitPosDraftsUpdated(payload: PosDraftInvalidationPayload): void {
    this.server?.to(SocketRooms.POS_CASHIER).emit(SocketEvents.POS_DRAFTS_UPDATED, payload);
  }

  emitQrAddonOrder(payload: unknown): void {
    this.server.to(SocketRooms.POS_CASHIER).emit(SocketEvents.ORDER_QR_ADDON, payload);
    this.emitTableGridSync(payload);
  }

  emitQrAutoCancelled(orderId: number, payload: QrAutoCancelledPayload): void {
    this.server?.to(SocketRooms.POS_CASHIER).emit(SocketEvents.ORDER_QR_AUTO_CANCELLED, payload);
    this.server?.to(SocketRooms.orderSession(orderId)).emit(SocketEvents.ORDER_QR_AUTO_CANCELLED, payload);
    this.emitDashboardUpdated({ updatedAt: new Date().toISOString() });
    if (payload.kind !== 'ADDON') this.closeGuestOrderRoom(orderId);
  }

  emitOrderStatusUpdated(orderId: number, payload: unknown): void {
    this.server.to(SocketRooms.orderSession(orderId)).emit(SocketEvents.ORDER_STATUS_UPDATED, payload);
    const status = (payload as { status?: unknown } | null)?.status;
    if (status === 'PAID' || status === 'VOIDED') this.closeGuestOrderRoom(orderId);
  }

  emitOrderSessionRedirected(previousOrderId: number, payload: unknown): void {
    this.server.to(SocketRooms.orderSession(previousOrderId)).emit(SocketEvents.ORDER_SESSION_REDIRECTED, payload);
    const nextOrder = (payload as { newActiveOrderId?: unknown } | null)?.newActiveOrderId;
    if (typeof nextOrder === 'number' && nextOrder !== previousOrderId) this.closeGuestOrderRoom(previousOrderId);
  }

  private closeGuestOrderRoom(orderId: number): void {
    this.guestAuthorizationVersion++;
    const room = SocketRooms.orderSession(orderId);
    // Let a terminal status and any immediately following cancellation notice reach current listeners first.
    queueMicrotask(() => this.server?.in?.(room).socketsLeave?.(room));
  }

  emitQrOrderNotice(orderId: number, payload: QrOrderNoticePayload): void {
    const validated = QrOrderNoticePayloadSchema.parse(payload);
    this.server?.to(SocketRooms.orderSession(orderId)).emit(SocketEvents.QR_ORDER_NOTICE, validated);
  }

  emitTableOrderNotice(
    tableId: number,
    payload: QrOrderNoticePayload,
    alsoOrderId?: number | null,
  ): void {
    const validated = QrOrderNoticePayloadSchema.parse(payload);
    const rooms =
      alsoOrderId && alsoOrderId !== undefined
        ? [SocketRooms.tableSession(tableId), SocketRooms.orderSession(alsoOrderId)]
        : SocketRooms.tableSession(tableId);
    this.server?.to(rooms).emit(SocketEvents.QR_ORDER_NOTICE, validated);
  }

  emitTableQrRotated(tableId: number, previousQrToken: string): void {
    this.guestAuthorizationVersion++;
    const validated = QrTableRotatedPayloadSchema.parse({
      tableId,
      rotatedAt: new Date().toISOString(),
    });
    const expired = this.server?.in(qrCredentialRoom(tableId, previousQrToken));
    expired?.emit(SocketEvents.TABLE_QR_ROTATED, validated);
    expired?.disconnectSockets();
  }

  emitTableAvailabilityChanged(payload: TableAvailabilityChangedPayload): void {
    const validated = TableAvailabilityChangedPayloadSchema.parse(payload);
    this.server
      ?.to(SocketRooms.tableSession(validated.tableId))
      .emit(SocketEvents.TABLE_AVAILABILITY_CHANGED, validated);
  }

  emitTakeawayQrRotated(previousQrToken: string): void {
    this.guestAuthorizationVersion++;
    const validated = QrTableRotatedPayloadSchema.parse({
      tableId: null,
      rotatedAt: new Date().toISOString(),
    });
    const expired = this.server?.in(qrCredentialRoom('takeaway', previousQrToken));
    expired?.emit(SocketEvents.TABLE_QR_ROTATED, validated);
    expired?.disconnectSockets();
  }

  emitTableGridSync(payload: unknown): void {
    this.server?.to(SocketRooms.POS_CASHIER).emit(SocketEvents.TABLE_GRID_SYNC, payload);
    // Only send a sanitized timestamp signal to Dashboard (never forward raw POS table/order payloads).
    this.emitDashboardUpdated({ updatedAt: new Date().toISOString() });
  }

  getMenuCatalogRevision(): number {
    return this.menuCatalogRevision;
  }

  emitMenuUpdated(payload: unknown = { updatedAt: new Date().toISOString() }): void {
    this.menuCatalogRevision += 1;
    this.server?.emit(SocketEvents.MENU_UPDATED, payload);
  }

  emitDashboardUpdated(payload: unknown = { updatedAt: new Date().toISOString() }): void {
    this.server?.to(SocketRooms.STAFF_DASHBOARD).emit(SocketEvents.DASHBOARD_UPDATED, payload);
  }

  emitInvoicesUpdated(payload: unknown = { updatedAt: new Date().toISOString() }): void {
    this.server?.to(SocketRooms.STAFF_INVOICES).emit(SocketEvents.INVOICES_UPDATED, payload);
  }

  emitCashflowUpdated(payload: unknown = { updatedAt: new Date().toISOString() }): void {
    this.server?.to(SocketRooms.STAFF_CASHFLOW).emit(SocketEvents.CASHFLOW_UPDATED, payload);
  }

  emitInventoryUpdated(payload: unknown = { updatedAt: new Date().toISOString() }): void {
    this.server?.to(SocketRooms.STAFF_INVENTORY).emit(SocketEvents.INVENTORY_UPDATED, payload);
  }

  emitDiscountsUpdated(payload: unknown = { updatedAt: new Date().toISOString() }): void {
    this.server?.to([SocketRooms.STAFF_DISCOUNTS, SocketRooms.POS_CASHIER]).emit(SocketEvents.DISCOUNTS_UPDATED, payload);
  }

  emitPaymentQrUpdated(payload: unknown = { updatedAt: new Date().toISOString() }): void {
    this.server?.to([SocketRooms.STAFF_PAYMENT_QR, SocketRooms.POS_CASHIER]).emit(SocketEvents.PAYMENT_QR_UPDATED, payload);
  }

  emitEmployeesUpdated(payload: unknown = { updatedAt: new Date().toISOString() }): void {
    this.server
      ?.to([
        SocketRooms.STAFF_EMPLOYEES,
        SocketRooms.STAFF_SCHEDULES,
        SocketRooms.STAFF_PAYROLL,
        SocketRooms.STAFF_RBAC,
      ])
      .emit(SocketEvents.EMPLOYEES_UPDATED, payload);
  }

  emitScheduleUpdated(payload: unknown = { updatedAt: new Date().toISOString() }): void {
    this.server?.to(SocketRooms.STAFF_SCHEDULES).emit(SocketEvents.SCHEDULE_UPDATED, payload);
    const sanitized = { updatedAt: new Date().toISOString() };
    this.server?.to(SocketRooms.STAFF_PAYROLL).emit(SocketEvents.PAYROLL_UPDATED, sanitized);
    this.emitDashboardUpdated(sanitized);
  }

  emitPayrollUpdated(payload: unknown = { updatedAt: new Date().toISOString() }): void {
    this.server?.to(SocketRooms.STAFF_PAYROLL).emit(SocketEvents.PAYROLL_UPDATED, payload);
    this.emitDashboardUpdated({ updatedAt: new Date().toISOString() });
  }

  emitMdmUpdated(payload: { category?: string; updatedAt?: string } = {}): void {
    const rooms: string[] = [SocketRooms.STAFF_MDM];
    if (
      payload.category === 'SUPPLIER' ||
      payload.category === 'INGREDIENT' ||
      payload.category === 'UNIT'
    ) {
      rooms.push(SocketRooms.STAFF_INVENTORY);
    }
    if (payload.category === 'POSITION' || payload.category === 'SPECIALTY') {
      rooms.push(SocketRooms.STAFF_EMPLOYEES);
    }
    const sanitized = {
      updatedAt: payload.updatedAt ?? new Date().toISOString(),
      ...(payload.category ? { category: payload.category } : {}),
    };
    this.server
      ?.to(rooms.length === 1 ? rooms[0]! : rooms)
      .emit(SocketEvents.MDM_UPDATED, sanitized);
  }

  emitRbacUpdated(payload: unknown = { updatedAt: new Date().toISOString() }): void {
    this.server?.to(SocketRooms.STAFF_RBAC).emit(SocketEvents.RBAC_UPDATED, payload);
  }

  emitStoreSettingsUpdated(payload: unknown = { version: new Date().toISOString() }): void {
    this.server?.emit(SocketEvents.STORE_SETTINGS_UPDATED, payload);
  }

  private async authenticate(client: PosSocket): Promise<void> {
    if (!isSocketRequestOriginAllowed(client.handshake.headers)) {
      throw new Error('Disallowed WebSocket origin');
    }

    const auth = (client.handshake.auth ?? {}) as SocketAuth;

    if (auth.token !== undefined) {
      const authorizationVersion = this.staffAuthorizationVersion;
      if (typeof auth.token !== 'string' || auth.token.length === 0) throw new Error('Invalid staff token');
      const payload = await this.jwtService.verifyAsync<{
        sub?: unknown;
        tokenType?: unknown;
        sid?: unknown;
      }>(auth.token, { audience: STAFF_ACCESS_AUDIENCE });
      const userId = typeof payload.sub === 'number' ? payload.sub : Number(payload.sub);
      if (payload.tokenType !== 'access' || !Number.isSafeInteger(userId) || userId < 1) {
        throw new Error('Invalid staff token claims');
      }

      const user = await this.prisma.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          employeeId: true,
          username: true,
          isSuperAdmin: true,
          isSystemAccount: true,
          permissions: true,
          isActive: true,
          activeSessionId: true,
          activeSessionAt: true,
          activeSessionActivityAt: true,
          activeSessionMfaVerified: true,
          mfaSecretEncrypted: true,
          lastRevokedNotice: true,
        },
      });
      const permissions = UserPermissionsSchema.safeParse(user?.permissions);
      if (!user?.isActive || !permissions.success) throw new Error('Inactive or invalid staff account');

      const tokenSid = extractTokenSessionId(payload);
      const deadline = assertActiveSessionMatches(user, tokenSid);

      const principal = AuthPrincipalSchema.parse({
        id: user.id,
        employeeId: user.employeeId,
        username: user.username,
        isSuperAdmin: user.isSuperAdmin,
        ...(user.isSystemAccount ? { isSystemAccount: true } : {}),
        permissions: permissions.data,
        ...(tokenSid ? { sessionId: tokenSid } : {}),
      });
      client.data.user = principal;
      client.data.staffAuthorizationVersion = authorizationVersion;
      if (tokenSid) {
        client.data.sessionId = tokenSid;
        if (deadline !== null) client.data.sessionDeadline = deadline;
      }
      client.data.authMode = 'staff';
      return;
    }

    const parsedQrToken = QrTokenSchema.safeParse(auth.qrToken);
    if (!parsedQrToken.success) {
      throw new Error('Invalid QR guest credentials');
    }

    const authorizationVersion = this.guestAuthorizationVersion;
    const qrToken = normalizeQrToken(parsedQrToken.data);
    const table = await this.prisma.diningTable.findUnique({
      where: { qrToken },
      select: { id: true, activeOrderId: true, qrRevision: true },
    });
    const isTakeawayQr = table ? false : await isTakeawayQrToken(this.prisma, qrToken);
    if (!table && !isTakeawayQr) throw new Error('Unknown QR table token');
    client.data.authMode = 'guest';
    client.data.guestAuthorizationVersion = authorizationVersion;
    client.data.tableId = table?.id;
    client.data.qrCredentialRoom = qrCredentialRoom(table?.id ?? 'takeaway', qrToken);
    client.data.orderId = undefined;

    const orderId = typeof auth.orderId === 'number' ? auth.orderId : Number(auth.orderId);
    if (Number.isSafeInteger(orderId) && orderId >= 1) {
      if (table) {
        const tableIdentity = { ...table, qrRevision: table.qrRevision ?? 1 };
        if (
          orderId !== table.activeOrderId &&
          !verifyTableGuestSessionToken(auth.guestSessionToken, orderId, table.id, tableIdentity.qrRevision)
        ) {
          throw new Error('Order does not belong to this QR table session');
        }
        const resolved = await resolveTableQrOrderId(this.prisma, tableIdentity, orderId);
        if (!resolved) throw new Error('Order does not belong to this QR table session');
        client.data.orderId = resolved;
        return;
      }
      const order = await this.prisma.order.findUnique({
        where: { id: orderId },
        select: { id: true, orderCode: true, orderType: true, orderSource: true, status: true, mergedIntoOrderId: true },
      });
      if (
        !order ||
        order.status === 'VOIDED' ||
        order.status === 'PAID' ||
        !verifyTakeawayGuestSessionToken(auth.guestSessionToken, order.id, order.orderCode)
      ) {
        throw new Error('Order does not belong to this QR table session');
      }
      let activeId = order.id;
      if (order.status === 'MERGED') {
        let nextId: number | null = order.mergedIntoOrderId ?? null;
        const visited = new Set<number>([order.id]);
        while (nextId !== null && !visited.has(nextId) && visited.size < 32) {
          visited.add(nextId);
          const mergedTarget = await this.prisma.order.findUnique({
            where: { id: nextId },
            select: { id: true, status: true, mergedIntoOrderId: true },
          });
          if (!mergedTarget || mergedTarget.status === 'VOIDED' || mergedTarget.status === 'PAID') {
            throw new Error('Order does not belong to this QR table session');
          }
          activeId = mergedTarget.id;
          if (mergedTarget.status !== 'MERGED') break;
          nextId = mergedTarget.mergedIntoOrderId ?? null;
        }
      }
      client.data.orderId = activeId;
    }
  }
}
