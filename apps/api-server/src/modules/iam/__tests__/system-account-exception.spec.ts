import { createHmac } from 'node:crypto';
import type { ArgumentsHost, CallHandler, ExecutionContext } from '@nestjs/common';
import { InternalServerErrorException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { of } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ErrorCodes, UserPermissionsSchema, type AuthPrincipal } from '@fnb/shared';
import {
  provisionSystemAccount,
  resetSystemAccountPassword,
  setSystemAccountActive,
} from '../../../../prisma/provision-system-account';
import { createInitialSuperAdmin } from '../../../../prisma/bootstrap-superadmin';
import { AuditLogService } from '../../../common/audit/audit-log.service';
import {
  isSystemAccountRequest,
  markRequestAsSystemAccount,
  runWithRequestContext,
} from '../../../common/context/request-context';
import { GlobalExceptionFilter } from '../../../common/filters/global-exception.filter';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { LoggingInterceptor } from '../../../common/interceptors/logging.interceptor';
import * as internalBizAccess from '../../../common/monitoring/internal-biz-access';
import { InternalBizController } from '../../../common/monitoring/internal-biz.controller';
import { hashPassword } from '../../../common/security/password-hash';
import { EmployeesService } from '../../hr-schedule/employees.service';
import { PayrollService } from '../../hr-schedule/payroll.service';
import { SchedulesService } from '../../hr-schedule/schedules.service';
import { ErrorTrackingService } from '../../system-errors/error-tracking.service';
import { TelemetryController } from '../../system-errors/telemetry.controller';
import {
  getUserSessionHistoryHelper,
  loginHelper,
  logoutHelper,
  refreshAccessTokenHelper,
  revokeUserSessionHelper,
} from '../helpers/iam-session.helper';
import { generateTotpSeed } from '../helpers/iam-totp';
import {
  createUserHelper,
  listUsersHelper,
  resetUserPasswordHelper,
  updateUserAccountHelper,
  updateUserPermissionsHelper,
} from '../helpers/iam-users.helper';

function totpCodeAt(seed: Buffer, at = Date.now()): string {
  const step = Math.floor(at / 30_000);
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = createHmac('sha1', seed).update(counter).digest();
  const offset = digest[digest.length - 1]! & 0x0f;
  const num = (digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return String(num).padStart(6, '0');
}

const TEST_MFA_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const BASE_PERMS = UserPermissionsSchema.parse({ pos: { view: true, create: true } });

function makeSystemPrincipal(overrides: Partial<AuthPrincipal> = {}): AuthPrincipal {
  return {
    id: 901,
    employeeId: 901,
    username: 'sys_operator',
    isSuperAdmin: true,
    isSystemAccount: true,
    permissions: BASE_PERMS,
    sessionId: 'sys-session-1',
    ...overrides,
  };
}

describe('System Account Silent Exception & Isolation', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('CLI provisioning & bootstrap compatibility', () => {
    it('provisions a single system account (with and without MFA), enforces uniqueness, resets password, and toggles active status', async () => {
      const seed = generateTotpSeed();
      const validCode = totpCodeAt(seed);
      const txMock = {
        $executeRaw: vi.fn().mockResolvedValue(0),
        user: {
          findFirst: vi.fn().mockResolvedValue(null),
          findUnique: vi.fn().mockResolvedValue(null),
          create: vi.fn().mockResolvedValue({ id: 77 }),
          update: vi.fn().mockResolvedValue({ id: 77 }),
        },
        employee: {
          findMany: vi.fn().mockResolvedValue([]),
          create: vi.fn().mockResolvedValue({ id: 88 }),
          update: vi.fn().mockResolvedValue({ id: 88 }),
        },
        pushSubscription: {
          deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
        },
      };
      const prisma = {
        masterData: { findUnique: vi.fn().mockResolvedValue(null) },
        user: {
          findFirst: vi.fn().mockResolvedValue({
            id: 77,
            username: 'hidden_ops',
            employee: { fullName: 'Hidden Operator' },
          }),
        },
        $transaction: vi.fn(async (cb: (client: typeof txMock) => unknown) => cb(txMock)),
      };

      expect(
        await provisionSystemAccount(
          prisma as never,
          { username: 'hidden_ops', fullName: 'Hidden Operator' },
          'correct horse battery staple',
          { seed, code: '000000', encryptionKey: TEST_MFA_KEY },
        ),
      ).toBe('invalid-code');

      const created = await provisionSystemAccount(
        prisma as never,
        { username: 'hidden_ops', fullName: 'Hidden Operator' },
        'correct horse battery staple',
        { seed, code: validCode, encryptionKey: TEST_MFA_KEY },
      );
      expect(created).toBe('created');
      expect(txMock.user.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            isSuperAdmin: true,
            isSystemAccount: true,
            username: 'hidden_ops',
          }),
        }),
      );
      expect(txMock.user.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 77 },
          data: expect.objectContaining({ mfaSecretEncrypted: expect.any(String) }),
        }),
      );

      txMock.user.findFirst.mockResolvedValueOnce({ id: 77 });
      expect(
        await provisionSystemAccount(
          prisma as never,
          { username: 'another_ops', fullName: 'Another' },
          'correct horse battery staple',
        ),
      ).toBe('already-exists');

      txMock.user.findFirst.mockResolvedValueOnce(null);
      txMock.user.findUnique.mockResolvedValueOnce({ id: 5 });
      expect(
        await provisionSystemAccount(
          prisma as never,
          { username: 'superadmin', fullName: 'Another' },
          'correct horse battery staple',
        ),
      ).toBe('username-taken');

      expect(await resetSystemAccountPassword(prisma as never, 'new secret passphrase value')).toBe('updated');
      expect(txMock.user.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 77 },
          data: expect.objectContaining({ activeSessionId: null }),
        }),
      );
      expect(txMock.pushSubscription.deleteMany).toHaveBeenCalledWith({ where: { userId: 77 } });

      expect(await setSystemAccountActive(prisma as never, false)).toBe('updated');
      expect(txMock.user.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 77 },
          data: expect.objectContaining({ isActive: false, activeSessionId: null }),
        }),
      );
    });

    it('allows bootstrap-superadmin to initialize the shop Super Admin even when a system account already exists', async () => {
      const seed = generateTotpSeed();
      const validCode = totpCodeAt(seed);
      const txMock = {
        $executeRaw: vi.fn().mockResolvedValue(0),
        user: {
          findFirst: vi.fn().mockResolvedValue(null),
          create: vi.fn().mockResolvedValue({ id: 2 }),
          update: vi.fn().mockResolvedValue({ id: 2 }),
        },
        employee: {
          findMany: vi.fn().mockResolvedValue([]),
          create: vi.fn().mockResolvedValue({ id: 2 }),
          update: vi.fn().mockResolvedValue({ id: 2 }),
        },
      };
      const prisma = {
        masterData: { findUnique: vi.fn().mockResolvedValue(null) },
        $transaction: vi.fn(async (cb: (client: typeof txMock) => unknown) => cb(txMock)),
      };

      const res = await createInitialSuperAdmin(
        prisma as never,
        { username: 'shopowner', fullName: 'Chủ Quán' },
        'another long secure passphrase',
        { seed, code: validCode, encryptionKey: TEST_MFA_KEY },
      );
      expect(res).toBe('created');
      expect(txMock.user.findFirst).toHaveBeenCalledWith({
        where: { isSystemAccount: false },
        select: { id: true },
      });
    });
  });

  describe('AuditLogService suppression', () => {
    it('skips audit_logs writes via RequestContext, explicit actor flag, or DB user lookup', async () => {
      const createMock = vi.fn().mockResolvedValue({ id: 1 });
      const prisma = {
        auditLog: { create: createMock },
        user: {
          findUnique: vi.fn().mockResolvedValue({
            username: 'sys_operator',
            isSystemAccount: true,
            employee: { fullName: 'System' },
          }),
        },
      };
      const audit = new AuditLogService(prisma as never);

      await runWithRequestContext(
        { requestId: 'req-1', ipAddress: '127.0.0.1', deviceLabel: 'Test', userAgent: null },
        async () => {
          markRequestAsSystemAccount();
          await audit.record({ module: 'POS', action: 'Thanh toán', detail: 'HD-1', actor: 1 });
        },
      );
      expect(createMock).not.toHaveBeenCalled();

      await audit.record({
        module: 'RBAC',
        action: 'Đăng nhập',
        detail: 'sys_operator',
        actor: { id: 901, username: 'sys_operator', fullName: 'System', isSystemAccount: true },
      });
      expect(createMock).not.toHaveBeenCalled();

      await audit.record({ module: 'MENU', action: 'Sửa món', detail: 'Mì cay', actor: 901 });
      expect(createMock).not.toHaveBeenCalled();
    });
  });

  describe('Error tracking, GlobalExceptionFilter, LoggingInterceptor & Telemetry suppression', () => {
    it('suppresses GlobalExceptionFilter error tracking, Telegram 5xx alerts, and session audits for system accounts', () => {
      const telegramAlert = { reportServerError: vi.fn() };
      const auditLog = { record: vi.fn() };
      const errorTracking = { captureBackendException: vi.fn() };
      const filter = new GlobalExceptionFilter(
        telegramAlert as never,
        auditLog as never,
        errorTracking as never,
      );

      const jsonMock = vi.fn();
      const response = {
        setHeader: vi.fn(),
        status: vi.fn(() => ({ json: jsonMock })),
      };
      const request = {
        method: 'POST',
        originalUrl: '/api/v1/auth/login',
        url: '/api/v1/auth/login',
        route: { path: '/api/v1/auth/login' },
        requestId: '11111111-1111-4111-8111-111111111111',
        headers: {},
        user: makeSystemPrincipal(),
      };
      const host = {
        switchToHttp: () => ({
          getRequest: () => request,
          getResponse: () => response,
        }),
      } as unknown as ArgumentsHost;

      vi.spyOn(globalThis, 'setImmediate').mockImplementation(((cb: () => void) => {
        cb();
        return 0 as never;
      }) as typeof setImmediate);

      filter.catch(new InternalServerErrorException('boom'), host);

      expect(response.status).toHaveBeenCalledWith(500);
      expect(jsonMock).toHaveBeenCalled();
      expect(errorTracking.captureBackendException).not.toHaveBeenCalled();
      expect(telegramAlert.reportServerError).not.toHaveBeenCalled();
      expect(auditLog.record).not.toHaveBeenCalled();
    });

    it('suppresses pre-controller LOGIN session audit on 422 validation failure when username belongs to a system account', async () => {
      const auditPrisma = {
        auditLog: { create: vi.fn() },
        user: { findFirst: vi.fn().mockResolvedValue({ id: 901 }) },
      };
      const auditLog = new AuditLogService(auditPrisma as never);
      const filter = new GlobalExceptionFilter(undefined, auditLog, undefined);

      const response = {
        setHeader: vi.fn(),
        status: vi.fn(() => ({ json: vi.fn() })),
      };
      const request = {
        method: 'POST',
        originalUrl: '/api/v1/auth/login',
        url: '/api/v1/auth/login',
        route: { path: '/api/v1/auth/login' },
        requestId: '22222222-2222-4222-8222-222222222222',
        headers: {},
        body: { username: 'phantom', password: '123' },
      };
      const host = {
        switchToHttp: () => ({
          getRequest: () => request,
          getResponse: () => response,
        }),
      } as unknown as ArgumentsHost;

      filter.catch(
        {
          getStatus: () => 422,
          getResponse: () => ({ code: ErrorCodes.VALIDATION_FAILED, message: 'Mật khẩu quá ngắn' }),
          message: 'Mật khẩu quá ngắn',
          name: 'UnprocessableEntityException',
        },
        host,
      );
      await new Promise((r) => setTimeout(r, 20));
      expect(auditPrisma.user.findFirst).toHaveBeenCalledWith({
        where: { isSystemAccount: true, username: 'phantom' },
        select: { id: true },
      });
      expect(auditPrisma.auditLog.create).not.toHaveBeenCalled();
    });

    it('suppresses LoggingInterceptor performance alerts for system account requests', () => {
      const telegramAlert = { recordRequestMetric: vi.fn() };
      const interceptor = new LoggingInterceptor(telegramAlert as never);
      const req = {
        method: 'GET',
        route: { path: '/api/v1/pos/orders' },
        requestId: 'req-slow-sys',
        headers: {},
        user: makeSystemPrincipal(),
      };
      const ctx = {
        switchToHttp: () => ({ getRequest: () => req }),
        getClass: () => ({ name: 'PosController' }),
        getHandler: () => ({ name: 'listOrders' }),
      } as unknown as ExecutionContext;
      const next: CallHandler = { handle: () => of('ok') };

      interceptor.intercept(ctx, next).subscribe();

      expect(telegramAlert.recordRequestMetric).not.toHaveBeenCalled();
    });

    it('suppresses ErrorTrackingService capture, staff note Telegram alerts, and pre-controller login failures for system accounts', async () => {
      const telegramAlert = {
        increment5xxWindowCount: vi.fn(),
        sendTrackedErrorAlert: vi.fn(),
      };
      const prisma = {
        user: {
          findFirst: vi.fn().mockResolvedValue({ id: 901 }),
        },
        errorIssue: {
          findUnique: vi.fn(),
          create: vi.fn(),
        },
        errorEvent: {
          findFirst: vi.fn().mockResolvedValue({
            id: 'evt-1',
            issueId: 'iss-1',
            actorUserId: 901,
            occurredAt: new Date(),
            userNote: null,
            statusCode: 500,
            errorCode: null,
            prismaCode: null,
            method: 'GET',
            handler: 'PosController.list',
            errorMessage: 'fail',
            requestId: 'req-1',
            issue: {
              fingerprint: 'fp',
              source: 'API',
              severity: 'ERROR',
              route: '/api/v1/pos',
              occurrenceCount: 1,
              affectedActorCount: 1,
            },
          }),
          update: vi.fn().mockResolvedValue({
            id: 'evt-1',
            issueId: 'iss-1',
            userNote: 'checked',
            userNoteAt: new Date(),
            userNoteBy: 'sys_operator',
          }),
          create: vi.fn(),
        },
      };
      const errorTracking = new ErrorTrackingService(prisma as never, telegramAlert as never);

      errorTracking.captureBackendException({
        statusCode: 500,
        errorMessage: 'Internal failure',
        method: 'GET',
        rawPath: '/api/v1/pos',
        routePath: '/api/v1/pos',
        handler: 'PosController.list',
        hasAuthOrQrMarker: true,
        actorUser: makeSystemPrincipal(),
      });
      expect(telegramAlert.increment5xxWindowCount).not.toHaveBeenCalled();
      expect(errorTracking.getQueueDepth()).toBe(0);

      expect(
        errorTracking.captureClientError(
          { kind: 'RUNTIME_CRASH', errorMessage: 'boom', pageUrl: '/pos', breadcrumbs: [] },
          { actorType: 'STAFF', actorUserId: 901, actorUsername: 'sys_operator', isSystemAccount: true },
        ),
      ).toEqual({ accepted: false });

      await errorTracking.attachStaffNote(
        { eventId: 'evt-1', note: 'sys note' },
        makeSystemPrincipal(),
      );
      expect(telegramAlert.sendTrackedErrorAlert).not.toHaveBeenCalled();

      runWithRequestContext(
        { requestId: 'req-subsys', ipAddress: '127.0.0.1', deviceLabel: 'Chrome', userAgent: null },
        () => {
          markRequestAsSystemAccount();
          errorTracking.captureInternalSubsystemError({
            errorCode: 'AI_GEMINI_EXHAUSTED',
            route: '/api/v1/ai-assistant/chat',
            handler: 'GeminiMultiPoolService.generateReply',
            errorMessage: 'Quota exhausted',
          });
        },
      );
      expect(errorTracking.getQueueDepth()).toBe(0);
      expect(telegramAlert.sendTrackedErrorAlert).not.toHaveBeenCalled();

      // Pre-controller 422/429 login error against system account username never persists or alerts
      errorTracking.captureBackendException({
        statusCode: 429,
        errorCode: 'RATE_LIMIT_EXCEEDED',
        errorMessage: 'Too many requests',
        method: 'POST',
        rawPath: '/api/v1/auth/login',
        routePath: '/api/v1/auth/login',
        handler: 'ExceptionFilter',
        body: { username: 'sys_operator', password: 'wrong' },
        hasAuthOrQrMarker: false,
      });
      await errorTracking.waitForQueueDrain(1000);
      expect(prisma.errorIssue.findUnique).not.toHaveBeenCalled();
      expect(prisma.errorEvent.create).not.toHaveBeenCalled();
      expect(telegramAlert.sendTrackedErrorAlert).not.toHaveBeenCalled();
    });

    it('TelemetryController detects system account JWT and marks context + skips client error capture', async () => {
      const errorTracking = {
        captureClientError: vi.fn().mockReturnValue({ accepted: false }),
      };
      const jwtService = {
        verifyAsync: vi.fn().mockResolvedValue({ sub: 901, tokenType: 'access', sid: 'sys-session-1' }),
      };
      const prisma = {
        user: {
          findUnique: vi.fn().mockResolvedValue({
            id: 901,
            username: 'sys_operator',
            isSuperAdmin: true,
            isSystemAccount: true,
            roleLabel: 'System',
            isActive: true,
            activeSessionId: 'sys-session-1',
            activeSessionAt: new Date(),
            activeSessionActivityAt: new Date(),
            activeSessionMfaVerified: true,
            mfaSecretEncrypted: null,
            lastRevokedNotice: null,
          }),
        },
      };
      const controller = new TelemetryController(errorTracking as never, prisma as never, jwtService as never);

      await runWithRequestContext(
        { requestId: 'req-tel', ipAddress: '127.0.0.1', deviceLabel: 'Chrome', userAgent: 'Chrome/130' },
        async () => {
          await controller.reportClientError(
            { kind: 'RUNTIME_CRASH', errorMessage: 'boom', pageUrl: '/pos', breadcrumbs: [] },
            { headers: { authorization: 'Bearer tok' }, socket: {} } as never,
          );
          expect(isSystemAccountRequest()).toBe(true);
        },
      );
      expect(errorTracking.captureClientError).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ isSystemAccount: true }),
      );
    });

    it('JwtAuthGuard marks RequestContext as system account even when session is revoked', async () => {
      const jwtService = {
        verifyAsync: vi.fn().mockResolvedValue({ sub: 901, tokenType: 'access', sid: 'old-sid' }),
      };
      const prisma = {
        user: {
          findUnique: vi.fn().mockResolvedValue({
            id: 901,
            employeeId: 901,
            username: 'sys_operator',
            isSuperAdmin: true,
            isSystemAccount: true,
            permissions: BASE_PERMS,
            isActive: true,
            activeSessionId: 'new-sid',
            activeSessionAt: new Date(),
            activeSessionActivityAt: new Date(),
            activeSessionMfaVerified: false,
            mfaSecretEncrypted: null,
            lastRevokedNotice: null,
          }),
        },
      };
      const guard = new JwtAuthGuard(jwtService as never, prisma as never);
      const req = { headers: { authorization: 'Bearer tok' } };
      const ctx = { switchToHttp: () => ({ getRequest: () => req }) } as unknown as ExecutionContext;

      await runWithRequestContext(
        { requestId: 'req-jwt', ipAddress: '127.0.0.1', deviceLabel: 'Chrome', userAgent: null },
        async () => {
          await expect(guard.canActivate(ctx)).rejects.toBeInstanceOf(UnauthorizedException);
          expect(isSystemAccountRequest()).toBe(true);
        },
      );
    });
  });

  describe('Visibility hiding, 404 isolation & business alert exclusion', () => {
    it('hides system account across IAM user management, session helpers, and auth lifecycle', async () => {
      const sysUser = {
        id: 901,
        employeeId: 901,
        username: 'sys_operator',
        passwordHash: await hashPassword('very long system password'),
        isSuperAdmin: true,
        isSystemAccount: true,
        roleLabel: 'System',
        permissions: BASE_PERMS,
        uiPreferences: {},
        isActive: true,
        activeSessionId: 'sys-session-1',
        activeSessionIp: '127.0.0.1',
        activeSessionDevice: 'Mac',
        activeSessionAgent: null,
        activeSessionAt: new Date(),
        activeSessionActivityAt: new Date(),
        activeSessionMfaVerified: false,
        activeSessionRecoveryExpiresAt: null,
        mfaSecretEncrypted: null,
        mfaRecoveryCodeHashes: [],
        lastRevokedNotice: null,
        employee: {
          id: 901,
          fullName: 'System',
          shortName: 'Sys',
          avatarUrl: null,
          isDeleted: false,
          position: null,
          specialty: null,
        },
      };
      const emitRbacUpdated = vi.fn();
      const auditLogService = { record: vi.fn() };
      const prisma = {
        user: {
          findMany: vi.fn().mockResolvedValue([]),
          findUnique: vi.fn().mockResolvedValue(sysUser),
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        },
        employee: {
          findUnique: vi.fn().mockResolvedValue({ id: 901, isDeleted: false, fullName: 'System', user: { id: 901, isSystemAccount: true } }),
        },
        pushSubscription: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
        $transaction: vi.fn(async (cb: (tx: unknown) => unknown) => cb(prisma)),
        $queryRaw: vi.fn().mockResolvedValue([{ id: 901 }]),
      };
      const deps = {
        prisma: prisma as never,
        jwtService: {
          signAsync: vi.fn().mockResolvedValue('signed-token'),
          verifyAsync: vi.fn().mockResolvedValue({ sub: 901, tokenType: 'refresh', sid: 'sys-session-1' }),
        } as never,
        config: { get: vi.fn().mockReturnValue('7d') } as never,
        auditLogService: auditLogService as never,
        posSocketGateway: { emitRbacUpdated, isSessionOnline: vi.fn().mockReturnValue(false), emitSessionRevoked: vi.fn() } as never,
      };

      await listUsersHelper(deps, { page: 1, limit: 20 });
      expect(prisma.user.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ isSystemAccount: false }) }),
      );

      await expect(createUserHelper(deps, { employeeId: 901, username: 'x', password: 'long enough password', permissions: BASE_PERMS })).rejects.toMatchObject({
        status: 404,
        response: { code: ErrorCodes.HR_EMPLOYEE_DELETED },
      });
      await expect(updateUserAccountHelper(deps, 901, { roleLabel: 'Other' })).rejects.toBeInstanceOf(NotFoundException);
      await expect(updateUserPermissionsHelper(deps, 901, { isActive: false })).rejects.toBeInstanceOf(NotFoundException);
      await expect(resetUserPasswordHelper(deps, 901, { newPassword: 'long enough password' })).rejects.toBeInstanceOf(NotFoundException);
      await expect(revokeUserSessionHelper(deps, 901, makeSystemPrincipal({ id: 1, isSystemAccount: false }))).rejects.toBeInstanceOf(NotFoundException);
      await expect(getUserSessionHistoryHelper(deps, 901, 5)).rejects.toBeInstanceOf(NotFoundException);

      // Login with wrong password marks context so GlobalExceptionFilter/AuditLog stay silent
      await runWithRequestContext(
        { requestId: 'req-login-fail', ipAddress: '127.0.0.1', deviceLabel: 'Chrome', userAgent: null },
        async () => {
          await expect(loginHelper(deps, { username: 'sys_operator', password: 'wrong password value' })).rejects.toBeInstanceOf(UnauthorizedException);
          expect(isSystemAccountRequest()).toBe(true);
        },
      );

      // Refresh with revoked session marks context early
      prisma.user.findUnique.mockResolvedValueOnce({ ...sysUser, activeSessionId: 'other-sid' });
      await runWithRequestContext(
        { requestId: 'req-refresh-fail', ipAddress: '127.0.0.1', deviceLabel: 'Chrome', userAgent: null },
        async () => {
          await expect(refreshAccessTokenHelper(deps, 'refresh-tok')).rejects.toBeInstanceOf(UnauthorizedException);
          expect(isSystemAccountRequest()).toBe(true);
        },
      );

      // Logout skips emitRbacUpdated & audit
      await runWithRequestContext(
        { requestId: 'req-logout', ipAddress: '127.0.0.1', deviceLabel: 'Chrome', userAgent: null },
        async () => {
          await logoutHelper(deps, { userId: 901, sessionId: 'sys-session-1' });
          expect(isSystemAccountRequest()).toBe(true);
        },
      );
      expect(emitRbacUpdated).not.toHaveBeenCalled();
    });

    it('hides system employee from EmployeesService, SchedulesService, and PayrollService and returns 404 on direct lookup', async () => {
      const sysEmployee = {
        id: 901,
        fullName: 'System Operator',
        shortName: 'Sys',
        isDeleted: false,
        user: { id: 901, username: 'sys_operator', isActive: true, isSuperAdmin: true, isSystemAccount: true, roleLabel: 'System' },
      };
      const prisma = {
        employee: {
          findMany: vi.fn().mockResolvedValue([]),
          findUnique: vi.fn().mockResolvedValue(sysEmployee),
        },
        workSchedule: {
          findMany: vi.fn().mockResolvedValue([]),
        },
        masterData: {
          findMany: vi.fn().mockResolvedValue([]),
          findUnique: vi.fn().mockResolvedValue(null),
        },
        $transaction: vi.fn(async (cb: (tx: unknown) => unknown) => cb(prisma)),
        $queryRaw: vi.fn().mockResolvedValue([{ id: 901, isActive: true, isSuperAdmin: true, isSystemAccount: true, activeSessionId: null }]),
      };

      const empSvc = new EmployeesService(prisma as never, { findOrCreate: vi.fn() } as never);
      await empSvc.listEmployees({ page: 1, limit: 20 });
      expect(prisma.employee.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ NOT: { user: { is: { isSystemAccount: true } } } }),
        }),
      );
      await expect(empSvc.getEmployee(901)).rejects.toBeInstanceOf(NotFoundException);
      await expect(empSvc.getEmployeeSummary(901)).rejects.toBeInstanceOf(NotFoundException);
      await expect(empSvc.updateEmployee(901, { fullName: 'Changed' })).rejects.toBeInstanceOf(NotFoundException);
      await expect(empSvc.softDeleteEmployee(901)).rejects.toBeInstanceOf(NotFoundException);
      await expect(empSvc.setEmployeeActiveStatus(901, false)).rejects.toBeInstanceOf(NotFoundException);
      await expect(empSvc.permanentDeleteEmployee(901)).rejects.toBeInstanceOf(NotFoundException);

      const schedSvc = new SchedulesService(prisma as never);
      await schedSvc.getScheduleWeek('2026-12-14');
      expect(prisma.employee.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ NOT: { user: { is: { isSystemAccount: true } } } }),
        }),
      );
      await expect(
        schedSvc.bulkSaveSchedule(
          {
            weekStartDate: '2026-12-14',
            cells: [{ dayOfWeek: 0, timeSlot: '08:00-14:00', employeeIds: [901] }],
          },
          makeSystemPrincipal({ id: 1, isSystemAccount: false }),
        ),
      ).rejects.toMatchObject({ status: 422 });

      const payrollSvc = new PayrollService(prisma as never);
      await payrollSvc.getPayrollSummary({ fromDate: '2026-12-01', toDate: '2026-12-15' });
      expect(prisma.employee.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ NOT: { user: { is: { isSystemAccount: true } } } }),
        }),
      );
      await expect(
        payrollSvc.updateEmployeePayroll(901, {
          fromDate: '2026-12-01',
          toDate: '2026-12-15',
          shiftType: 'FULL_TIME',
          useCustomRate: false,
          bonusOrAdjustment: 0,
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('excludes system-voided orders and system-requested payment edits from InternalBizController alert endpoints', async () => {
      vi.spyOn(internalBizAccess, 'requireBusinessReport').mockReturnValue('alert');
      const $queryRaw = vi.fn().mockResolvedValue([]);
      const prisma = {
        $queryRaw,
        user: {
          findFirst: vi.fn().mockResolvedValue({ id: 901 }),
        },
        order: {
          findMany: vi.fn().mockResolvedValue([
            { id: 10, pendingPaymentEdit: { requestedBy: 901 } },
            { id: 11, pendingPaymentEdit: { requestedBy: 2 } },
          ]),
        },
      };
      const dashboardService = {
        getOverview: vi.fn().mockResolvedValue({
          alerts: {
            pendingQrTables: [],
            pendingPaymentEdits: [
              { orderId: 10, orderCode: 'HD-10', tableLabel: 'Bàn 01', totalAmount: 100000, currentMethod: 'CASH', requestedMethod: 'TRANSFER', requestedByName: 'Sys', requestedAt: '2026-12-16T01:00:00Z' },
              { orderId: 11, orderCode: 'HD-11', tableLabel: 'Bàn 02', totalAmount: 150000, currentMethod: 'CASH', requestedMethod: 'TRANSFER', requestedByName: 'Thu ngân', requestedAt: '2026-12-16T02:00:00Z' },
            ],
            nearLimitQrAccounts: [],
          },
          kpis: {},
          revenueSeries: [],
          topProducts: [],
          discountsAndRisk: {},
          paymentQrAccounts: [],
          liveTables: null,
          paymentBreakdown: {},
          kitchenStations: [],
          recentInventoryImports: [],
        }),
      };

      const controller = new InternalBizController(
        dashboardService as never,
        {} as never,
        {} as never,
        {} as never,
        prisma as never,
      );

      await controller.getVoidAlerts({} as never);
      const sqlStrings = ($queryRaw.mock.calls[0]?.[0] as TemplateStringsArray).join(' ');
      expect(sqlStrings).toContain('o.voided_by_system = FALSE');
      expect(sqlStrings).toContain('COALESCE(u.is_system_account, FALSE) = FALSE');

      const overview = await controller.getOverview({} as never, { preset: 'today' } as never);
      expect(overview.alerts.pendingPaymentEdits).toHaveLength(1);
      expect(overview.alerts.pendingPaymentEdits[0]?.orderId).toBe(11);
    });

    it('drops unmatched-route 404 errors carrying a valid system account Bearer token while still capturing normal tokens', async () => {
      const telegramAlert = {
        increment5xxWindowCount: vi.fn(),
        sendTrackedErrorAlert: vi.fn(),
      };
      const jwtService = {
        verifyAsync: vi
          .fn()
          .mockResolvedValueOnce({ sub: 99, tokenType: 'access' })
          .mockResolvedValueOnce({ sub: 5, tokenType: 'access' })
          .mockRejectedValueOnce(new Error('invalid token')),
      };
      const prisma = {
        user: {
          findFirst: vi.fn().mockImplementation(async (args: { where?: { id?: number } }) => {
            return args.where?.id === 99 ? { id: 99 } : null;
          }),
        },
        errorIssue: {
          findUnique: vi.fn().mockResolvedValue(null),
          create: vi.fn().mockResolvedValue({ id: 'iss-norm', affectedActorCount: 1 }),
        },
        errorEvent: {
          create: vi.fn().mockResolvedValue({ id: 'evt-norm' }),
        },
      };
      const errorTracking = new ErrorTrackingService(
        prisma as never,
        telegramAlert as never,
        jwtService as never,
      );

      // 1. Valid system account Bearer token on unmatched route -> suppressed cleanly
      errorTracking.captureBackendException({
        statusCode: 404,
        errorName: 'NotFoundException',
        errorMessage: 'Cannot GET /api/v1/nonexistent-route',
        method: 'GET',
        rawPath: '/api/v1/nonexistent-route',
        routePath: '(unmatched)',
        handler: 'RouterExplorer',
        hasAuthOrQrMarker: true,
        authorizationHeader: 'Bearer sys-valid-token',
      });
      await errorTracking.waitForQueueDrain(1000);
      expect(prisma.errorIssue.create).not.toHaveBeenCalled();
      expect(prisma.errorEvent.create).not.toHaveBeenCalled();
      expect(telegramAlert.sendTrackedErrorAlert).not.toHaveBeenCalled();

      // 2. Non-system staff Bearer token on unmatched route -> still persisted & alerted
      errorTracking.captureBackendException({
        statusCode: 404,
        errorName: 'NotFoundException',
        errorMessage: 'Cannot GET /api/v1/nonexistent-staff-route',
        method: 'GET',
        rawPath: '/api/v1/nonexistent-staff-route',
        routePath: '(unmatched)',
        handler: 'RouterExplorer',
        hasAuthOrQrMarker: true,
        authorizationHeader: 'Bearer normal-staff-token',
      });
      await errorTracking.waitForQueueDrain(1000);
      expect(prisma.errorIssue.create).toHaveBeenCalledTimes(1);
      expect(prisma.errorEvent.create).toHaveBeenCalledTimes(1);

      // 3. Invalid Bearer token on unmatched route -> still persisted
      errorTracking.captureBackendException({
        statusCode: 404,
        errorName: 'NotFoundException',
        errorMessage: 'Cannot GET /api/v1/nonexistent-invalid-token-route',
        method: 'GET',
        rawPath: '/api/v1/nonexistent-invalid-token-route',
        routePath: '(unmatched)',
        handler: 'RouterExplorer',
        hasAuthOrQrMarker: true,
        authorizationHeader: 'Bearer broken-token',
      });
      await errorTracking.waitForQueueDrain(1000);
      expect(prisma.errorIssue.create).toHaveBeenCalledTimes(2);
      expect(prisma.errorEvent.create).toHaveBeenCalledTimes(2);
    });
  });
});
