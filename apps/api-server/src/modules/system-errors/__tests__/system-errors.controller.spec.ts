import { ForbiddenException, PayloadTooLargeException, UnauthorizedException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ErrorCodes } from '@fnb/shared';
import { describe, expect, it, vi } from 'vitest';
import { RbacGuard } from '../../../common/guards/rbac.guard';
import { createScopedJsonBodyParserOptions } from '../../../common/security/body-parser.middleware';
import { RateLimitGuard } from '../../../common/security/rate-limit.guard';
import { SystemErrorsController } from '../system-errors.controller';
import { TelemetryController } from '../telemetry.controller';

describe('SystemErrorsController, TelemetryController & Security Guards', () => {
  it('enforces @SuperAdminOnly RBAC on SystemErrorsController (401 unauthenticated, 403 non-superadmin, 200 superadmin)', () => {
    const reflector = new Reflector();
    const guard = new RbacGuard(reflector);

    const makeContext = (user?: Record<string, unknown>) =>
      ({
        getHandler: () => SystemErrorsController.prototype.listIssues,
        getClass: () => SystemErrorsController,
        switchToHttp: () => ({
          getRequest: () => ({ user }),
        }),
      }) as unknown as ExecutionContext;

    expect(() => guard.canActivate(makeContext(undefined))).toThrow(UnauthorizedException);
    expect(() =>
      guard.canActivate(makeContext({ id: 2, username: 'cashier', isSuperAdmin: false, permissions: {} })),
    ).toThrow(ForbiddenException);
    expect(
      guard.canActivate(makeContext({ id: 1, username: 'admin', isSuperAdmin: true, permissions: {} })),
    ).toBe(true);
  });

  it('rejects cross-site Telemetry requests and ignores spoofed client actor metadata', async () => {
    const captureClientError = vi.fn().mockReturnValue({ accepted: true, eventId: '11111111-1111-4111-8111-111111111111' });
    const errorTracking = { captureClientError } as never;
    const prisma = { user: { findUnique: vi.fn() } } as never;
    const jwtService = { verifyAsync: vi.fn().mockRejectedValue(new Error('invalid')) } as never;
    const config = {
      get: (key: string) => (key === 'nodeEnv' ? 'production' : 'https://pos.example.vn'),
    } as never;

    const controller = new TelemetryController(errorTracking, prisma, jwtService, config);

    await expect(
      controller.reportClientError(
        { kind: 'RUNTIME_CRASH', errorMessage: 'Crash', pageUrl: '/qr/table-1' },
        {
          headers: { 'sec-fetch-site': 'cross-site' },
          socket: { remoteAddress: '1.2.3.4' },
        } as never,
      ),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      controller.reportClientError(
        { kind: 'RUNTIME_CRASH', errorMessage: 'Crash', pageUrl: '/qr/table-1' },
        {
          headers: { origin: 'https://evil.attacker.example' },
          socket: { remoteAddress: '1.2.3.4' },
        } as never,
      ),
    ).rejects.toThrow(ForbiddenException);

    // Invalid token must NOT throw 401; safely degrades to QR_GUEST without trusting client spoofing
    const res = await controller.reportClientError(
      { kind: 'RUNTIME_CRASH', errorMessage: 'QR crash', pageUrl: '/qr/secret-table-token', qrTableName: 'Bàn 05' },
      {
        headers: {
          origin: 'https://pos.example.vn',
          authorization: 'Bearer spoofed-invalid-token',
          'user-agent': 'Mozilla/5.0',
        },
        socket: { remoteAddress: '10.0.0.5' },
      } as never,
    );

    expect(res.accepted).toBe(true);
    expect(captureClientError).toHaveBeenCalledWith(
      expect.objectContaining({ qrTableName: 'Bàn 05' }),
      expect.objectContaining({
        actorType: 'QR_GUEST',
      }),
    );
    const actorArg = captureClientError.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(actorArg.actorUserId).toBeUndefined();
    expect(actorArg.actorUsername).toBeUndefined();
  });

  it('resolves valid authenticated STAFF actor and referer origin in TelemetryController and handles submitErrorNote', async () => {
    const captureClientError = vi.fn().mockReturnValue({ accepted: true, eventId: '11111111-1111-4111-8111-111111111111' });
    const attachStaffNote = vi.fn().mockResolvedValue({
      eventId: '11111111-1111-4111-8111-111111111111',
      issueId: '22222222-2222-4222-8222-222222222222',
      userNote: 'Ghi chú',
      userNoteAt: '2026-12-14T13:00:00.000Z',
      userNoteBy: 'thungan01',
    });
    const errorTracking = { captureClientError, attachStaffNote } as never;
    const prisma = {
      user: {
        findUnique: vi.fn().mockResolvedValue({
          id: 2,
          username: 'thungan01',
          isSuperAdmin: false,
          roleLabel: 'Thu ngân',
          isActive: true,
          activeSessionId: 'sid-1',
          activeSessionAt: new Date(),
          activeSessionActivityAt: new Date(),
          activeSessionMfaVerified: false,
          mfaSecretEncrypted: null,
          lastRevokedNotice: null,
        }),
      },
    } as never;
    const jwtService = {
      verifyAsync: vi.fn().mockResolvedValue({ sub: 2, tokenType: 'access', sid: 'sid-1' }),
    } as never;
    const config = {
      get: (key: string) => (key === 'nodeEnv' ? 'production' : 'https://pos.example.vn'),
    } as never;

    const controller = new TelemetryController(errorTracking, prisma, jwtService, config);

    await controller.reportClientError(
      { kind: 'RUNTIME_CRASH', errorMessage: 'Staff crash', pageUrl: '/pos/touch' },
      {
        headers: {
          referer: 'https://pos.example.vn/pos/touch',
          authorization: 'Bearer valid-staff-token',
          'user-agent': 'Chrome/131.0',
        },
        socket: { remoteAddress: '10.0.0.8' },
      } as never,
    );

    expect(captureClientError).toHaveBeenCalledWith(
      expect.objectContaining({ pageUrl: '/pos/touch' }),
      expect.objectContaining({
        actorType: 'STAFF',
        actorUserId: 2,
        actorUsername: 'thungan01',
        actorRole: 'Thu ngân',
      }),
    );

    // Anonymous non-QR fallback with no origin
    await controller.reportClientError(
      { kind: 'NETWORK_ERROR', errorMessage: 'Timeout', pageUrl: '/login' },
      { headers: {}, socket: { remoteAddress: '10.0.0.9' } } as never,
    );
    expect(captureClientError).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ actorType: 'ANONYMOUS' }),
    );

    const noteRes = await controller.submitErrorNote(
      { eventId: '11111111-1111-4111-8111-111111111111', note: 'Ghi chú' },
      { id: 2, employeeId: 10, username: 'thungan01', isSuperAdmin: false, permissions: {} as never },
    );
    expect(noteRes.userNoteBy).toBe('thungan01');
  });

  it('delegates SystemErrorsController endpoints cleanly to ErrorTrackingService', async () => {
    const errorTracking = {
      listIssues: vi.fn().mockResolvedValue({ items: [], total: 0, page: 1, limit: 20, stats: {} }),
      getEventDetail: vi.fn().mockResolvedValue({ issue: { id: 'i1' } }),
      getIssueDetail: vi.fn().mockResolvedValue({ issue: { id: 'i1' } }),
      updateIssueStatus: vi.fn().mockResolvedValue({ id: 'i1', status: 'RESOLVED' }),
    };
    const controller = new SystemErrorsController(errorTracking as never);

    await controller.listIssues({ status: 'OPEN', source: 'ALL', severity: 'ALL', page: 1, limit: 20 });
    expect(errorTracking.listIssues).toHaveBeenCalledOnce();

    await controller.getEventDetail('11111111-1111-4111-8111-111111111111');
    expect(errorTracking.getEventDetail).toHaveBeenCalledWith('11111111-1111-4111-8111-111111111111');

    await controller.getIssueDetail('22222222-2222-4222-8222-222222222222', '11111111-1111-4111-8111-111111111111');
    expect(errorTracking.getIssueDetail).toHaveBeenCalledWith(
      '22222222-2222-4222-8222-222222222222',
      '11111111-1111-4111-8111-111111111111',
    );

    await controller.getIssueDetail('22222222-2222-4222-8222-222222222222', 'not-a-uuid');
    expect(errorTracking.getIssueDetail).toHaveBeenLastCalledWith('22222222-2222-4222-8222-222222222222', undefined);

    const updated = await controller.updateIssueStatus(
      '22222222-2222-4222-8222-222222222222',
      { status: 'RESOLVED', resolvedNote: 'Done' },
      { id: 1, employeeId: 1, username: 'admin', isSuperAdmin: true, permissions: {} as never },
    );
    expect(updated.status).toBe('RESOLVED');
  });

  it('enforces 16KB body parser limit and 2-tier rate limit + scraper UA block on /api/v1/telemetry/*', () => {
    const parserOptions = createScopedJsonBodyParserOptions();
    const oversizedBuf = Buffer.alloc(17 * 1024, 'a');
    expect(() =>
      parserOptions.verify(
        { method: 'POST', originalUrl: '/api/v1/telemetry/client-errors' } as never,
        {} as never,
        oversizedBuf,
      ),
    ).toThrow(PayloadTooLargeException);

    const guard = new RateLimitGuard();
    guard.setForceEnabled(true);

    const makeRateCtx = (ip: string, userAgent = 'Mozilla/5.0', path = '/api/v1/telemetry/client-errors') =>
      ({
        getType: () => 'http',
        switchToHttp: () => ({
          getRequest: () => ({
            method: 'POST',
            originalUrl: path,
            url: path,
            headers: { 'user-agent': userAgent },
            socket: { remoteAddress: ip },
          }),
          getResponse: () => ({ setHeader: vi.fn() }),
        }),
      }) as unknown as ExecutionContext;

    // Scraper UA blocked on /api/v1/telemetry/*
    expect(() => guard.canActivate(makeRateCtx('1.2.3.4', 'python-requests/2.31'))).toThrow(ForbiddenException);

    // 10 req/min/IP passes, 11th returns 429
    for (let i = 0; i < 10; i += 1) {
      expect(guard.canActivate(makeRateCtx('203.0.113.50'))).toBe(true);
    }
    try {
      guard.canActivate(makeRateCtx('203.0.113.50'));
      throw new Error('Expected 429');
    } catch (err) {
      expect(err).toMatchObject({
        status: 429,
        response: { code: 'RATE_LIMIT_EXCEEDED' },
      });
    }

    // Global anonymous bucket: 60 req/min across distinct IPs
    guard.resetAll();
    for (let i = 0; i < 60; i += 1) {
      expect(guard.canActivate(makeRateCtx(`198.51.100.${i + 1}`))).toBe(true);
    }
    expect(() => guard.canActivate(makeRateCtx('198.51.100.200'))).toThrow();
    expect(ErrorCodes.AUTH_ORIGIN_NOT_ALLOWED).toBe('AUTH_ORIGIN_NOT_ALLOWED');
  });

  it('enforces @SuperAdminOnly RBAC on bulkUpdateIssueStatus and forwards payload cleanly', async () => {
    const reflector = new Reflector();
    const guard = new RbacGuard(reflector);
    const makeCtx = (user?: Record<string, unknown>) =>
      ({
        getHandler: () => SystemErrorsController.prototype.bulkUpdateIssueStatus,
        getClass: () => SystemErrorsController,
        switchToHttp: () => ({ getRequest: () => ({ user }) }),
      }) as unknown as ExecutionContext;

    expect(() => guard.canActivate(makeCtx(undefined))).toThrow(UnauthorizedException);
    expect(() =>
      guard.canActivate(makeCtx({ id: 2, username: 'cashier', isSuperAdmin: false, permissions: {} })),
    ).toThrow(ForbiddenException);
    expect(
      guard.canActivate(makeCtx({ id: 1, username: 'admin', isSuperAdmin: true, permissions: {} })),
    ).toBe(true);

    const bulkUpdateIssueStatus = vi.fn().mockResolvedValue({ updatedCount: 2, status: 'IGNORED' });
    const controller = new SystemErrorsController({ bulkUpdateIssueStatus } as never);
    const res = await controller.bulkUpdateIssueStatus(
      {
        issueIds: [
          '11111111-1111-4111-8111-111111111111',
          '22222222-2222-4222-8222-222222222222',
        ],
        status: 'IGNORED',
        resolvedNote: 'Dọn nhiễu cũ',
      },
      { id: 1, username: 'admin', isSuperAdmin: true } as never,
    );
    expect(res).toEqual({ updatedCount: 2, status: 'IGNORED' });
    expect(bulkUpdateIssueStatus).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'IGNORED', resolvedNote: 'Dọn nhiễu cũ' }),
      1,
    );
  });
});
