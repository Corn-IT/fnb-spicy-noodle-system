import { ConflictException, ForbiddenException, HttpException, Logger, NotFoundException, type ArgumentsHost } from '@nestjs/common';
import type { AuthPrincipal } from '@fnb/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GlobalExceptionFilter } from '../../../common/filters/global-exception.filter';
import { TelegramAlertService } from '../../../common/monitoring/telegram-alert.service';
import {
  isNoiseBotScan404,
  isSensitiveBodyRoute,
  normalizeForFingerprint,
  sanitizeErrorPayload,
  sanitizeStackTrace,
  scrubErrorSecrets,
} from '../../../common/security/redact.util';
import { ErrorTrackingService } from '../error-tracking.service';

function makeStaffUser(overrides: Partial<AuthPrincipal> = {}): AuthPrincipal {
  return {
    id: 2,
    employeeId: 10,
    username: 'thungan01',
    isSuperAdmin: false,
    permissions: {} as AuthPrincipal['permissions'],
    ...overrides,
  };
}

function createInMemoryPrismaMock() {
  const issues = new Map<string, Record<string, unknown>>();
  const events = new Map<string, Record<string, unknown>>();
  let uuidCounter = 1;
  const nextUuid = () => `00000000-0000-4000-8000-${String(uuidCounter++).padStart(12, '0')}`;

  const prisma = {
    errorIssue: {
      findUnique: vi.fn(async ({ where, include }: { where: { fingerprint?: string; id?: string }; include?: unknown }) => {
        const found = where.fingerprint
          ? Array.from(issues.values()).find((i) => i.fingerprint === where.fingerprint)
          : where.id
            ? issues.get(where.id)
            : undefined;
        if (!found) return null;
        if (!include) return { ...found };
        const issueEvents = Array.from(events.values())
          .filter((e) => e.issueId === found.id)
          .sort((a, b) => (b.occurredAt as Date).getTime() - (a.occurredAt as Date).getTime());
        return { ...found, events: issueEvents };
      }),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const id = nextUuid();
        const row = {
          id,
          resolvedAt: null,
          resolvedById: null,
          resolvedNote: null,
          ...data,
        };
        issues.set(id, row);
        return { ...row };
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const existing = issues.get(where.id);
        if (!existing) throw new Error('Issue not found');
        const nextOcc =
          typeof data.occurrenceCount === 'object' && data.occurrenceCount !== null && 'increment' in data.occurrenceCount
            ? Number(existing.occurrenceCount) + Number((data.occurrenceCount as { increment: number }).increment)
            : (data.occurrenceCount ?? existing.occurrenceCount);
        const updated = { ...existing, ...data, occurrenceCount: nextOcc };
        issues.set(where.id, updated);
        return { ...updated };
      }),
      findMany: vi.fn(async () =>
        Array.from(issues.values()).map((i) => ({
          ...i,
          events: Array.from(events.values())
            .filter((e) => e.issueId === i.id && e.userNote !== null)
            .slice(0, 1)
            .map((e) => ({ id: e.id })),
        })),
      ),
      count: vi.fn(async ({ where }: { where?: Record<string, unknown> } = {}) => {
        if (!where) return issues.size;
        return Array.from(issues.values()).filter((i) => {
          if (where.status && typeof where.status === 'string' && i.status !== where.status) return false;
          return true;
        }).length;
      }),
      deleteMany: vi.fn(async () => ({ count: 1 })),
    },
    errorEvent: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const id = String(data.id ?? nextUuid());
        const row = {
          userNote: null,
          userNoteAt: null,
          userNoteBy: null,
          ...data,
          id,
        };
        events.set(id, row);
        return { ...row };
      }),
      findFirst: vi.fn(async ({ where, include }: { where: { id?: string; requestId?: string }; include?: unknown }) => {
        const found = Array.from(events.values()).find((e) =>
          where.id ? e.id === where.id : e.requestId === where.requestId,
        );
        if (!found) return null;
        const issue = issues.get(String(found.issueId));
        return include ? { ...found, issue: issue ? { ...issue } : null } : { ...found };
      }),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        const found = events.get(where.id);
        return found ? { ...found } : null;
      }),
      findMany: vi.fn(async ({ where, take }: { where?: { issueId?: string; occurredAt?: { lt: Date } }; take?: number }) => {
        const list = Array.from(events.values()).filter((e) => {
          if (where?.issueId && e.issueId !== where.issueId) return false;
          if (where?.occurredAt?.lt && (e.occurredAt as Date) >= where.occurredAt.lt) return false;
          return true;
        });
        return take ? list.slice(0, take) : list;
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const existing = events.get(where.id);
        if (!existing) throw new Error('Event not found');
        const updated = { ...existing, ...data };
        events.set(where.id, updated);
        return { ...updated };
      }),
      count: vi.fn(async () => events.size),
      deleteMany: vi.fn(async ({ where }: { where: { issueId?: string; id?: { notIn?: string[]; in?: string[] } } }) => {
        let deleted = 0;
        for (const [id, ev] of events.entries()) {
          if (where.issueId && ev.issueId !== where.issueId) continue;
          if (where.id?.notIn && where.id.notIn.includes(id)) continue;
          if (where.id?.in && !where.id.in.includes(id)) continue;
          events.delete(id);
          deleted += 1;
        }
        return { count: deleted };
      }),
    },
    _issues: issues,
    _events: events,
  };

  return prisma;
}

describe('Redaction & Security Utilities', () => {
  it('masks sensitive keys, base64 blobs, secrets in URLs/stacks, and truncates >8KB payloads', () => {
    expect(isSensitiveBodyRoute('/api/v1/auth/login')).toBe(true);
    expect(isSensitiveBodyRoute('/api/v1/profile/password')).toBe(true);
    expect(isSensitiveBodyRoute('/api/v1/profile/mfa/verify')).toBe(true);
    expect(isSensitiveBodyRoute('/api/v1/pos/orders')).toBe(false);

    const scrubbed = scrubErrorSecrets(
      'GET /q/secret-qr-token?qrToken=abc Bearer eyJhbGciOi.payload.sig bot123456:SECRET_KEY postgresql://u:pass123@db/pos',
    );
    expect(scrubbed).not.toContain('secret-qr-token');
    expect(scrubbed).not.toContain('eyJhbGciOi');
    expect(scrubbed).not.toContain('SECRET_KEY');
    expect(scrubbed).not.toContain('pass123');

    const payload = sanitizeErrorPayload({
      password: '123',
      bankAccountNo: '19008888',
      avatar: 'data:image/png;base64,AAAA',
      nested: { citizenId: '079099001234', item: 'Mì cay' },
    }) as Record<string, unknown>;
    expect(payload.password).toBe('[REDACTED]');
    expect(payload.bankAccountNo).toBe('[REDACTED]');
    expect(payload.avatar).toBe('[BASE64_REDACTED]');
    expect((payload.nested as Record<string, unknown>).citizenId).toBe('[REDACTED]');
    expect((payload.nested as Record<string, unknown>).item).toBe('Mì cay');

    const huge = sanitizeErrorPayload(
      { big: 'hello world '.repeat(70), arr: Array.from({ length: 20 }, () => 'sample item text '.repeat(30)) },
      1024,
    ) as {
      _truncated?: boolean;
      preview?: string;
    };
    expect(huge._truncated).toBe(true);
    expect((huge.preview ?? '').length).toBeLessThanOrEqual(1024);

    const stack = sanitizeStackTrace('Error: Bearer tok.abc.def\n  at fn1\n  at fn2', 2, 100);
    expect(stack).not.toContain('tok.abc.def');
    expect(stack?.split('\n')).toHaveLength(2);
    expect(sanitizeStackTrace('')).toBeNull();

    // Depth limit, >30 array items, and circular payload protection
    const deep = sanitizeErrorPayload({
      items: Array.from({ length: 35 }, (_, i) => i),
      a: { b: { c: { d: { e: 'too-deep' } } } },
    }) as { items: unknown[]; a: { b: { c: { d: unknown } } } };
    expect(deep.items).toHaveLength(31);
    expect(deep.items[30]).toBe('[+5 items]');
    expect(deep.a.b.c.d).toBe('[MAX_DEPTH]');

    const circular: Record<string, unknown> = { ok: 1 };
    circular.self = circular;
    const circSanitized = sanitizeErrorPayload(circular) as Record<string, unknown>;
    expect(circSanitized).toBeDefined();
  });

  it('filters unauthenticated bot scan 404s while keeping all /api/* and authenticated 404s', () => {
    expect(isNoiseBotScan404('/.env', false)).toBe(true);
    expect(isNoiseBotScan404('/wp-login.php', false)).toBe(true);
    expect(isNoiseBotScan404('/phpmyadmin/index.php', false)).toBe(true);
    expect(isNoiseBotScan404('/.env', true)).toBe(false);
    expect(isNoiseBotScan404('/api/v1/missing-endpoint', false)).toBe(false);
    expect(isNoiseBotScan404('//api/mobile/notify/find-count-notify-not-seen', false)).toBe(false);
  });

  it('normalizes dynamic IDs, UUIDs, and tokens for stable fingerprinting', () => {
    const a = normalizeForFingerprint('Order #812 /api/v1/orders/812 53bb85a0-d29f-43f1-9c70-148f20aa5a76');
    const b = normalizeForFingerprint('Order #999 /api/v1/orders/999 e0d73030-ccb7-4b15-ac1c-948f03c039e0');
    expect(a).toBe(b);
  });
});

describe('ErrorTrackingService', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('groups repeated backend errors, omits sensitive auth body, and skips 401/telemetry/bot-scan 404', async () => {
    const prisma = createInMemoryPrismaMock();
    const telegram = new TelegramAlertService();
    const alertSpy = vi.spyOn(telegram, 'sendTrackedErrorAlert').mockResolvedValue(undefined);
    const incSpy = vi.spyOn(telegram, 'increment5xxWindowCount');

    const service = new ErrorTrackingService(prisma as never, telegram);

    // 1. Should skip 401, telemetry path, and unauthenticated /.env 404
    service.captureBackendException({
      statusCode: 401,
      errorMessage: 'Unauthorized',
      method: 'GET',
      rawPath: '/api/v1/pos/tables',
      handler: 'JwtAuthGuard',
      hasAuthOrQrMarker: false,
    });
    service.captureBackendException({
      statusCode: 500,
      errorMessage: 'Loop guard',
      method: 'POST',
      rawPath: '/api/v1/telemetry/client-errors',
      handler: 'TelemetryController',
      hasAuthOrQrMarker: false,
    });
    service.captureBackendException({
      statusCode: 404,
      errorMessage: 'Cannot GET /.env',
      method: 'GET',
      rawPath: '/.env',
      handler: 'ExceptionFilter',
      hasAuthOrQrMarker: false,
    });
    await service.waitForQueueDrain();
    expect(prisma._issues.size).toBe(0);

    // 2. Sensitive auth route 422 should omit body completely
    service.captureBackendException({
      statusCode: 422,
      errorCode: 'VALIDATION_FAILED',
      errorMessage: 'Invalid credentials',
      method: 'POST',
      rawPath: '/api/v1/auth/login',
      routePath: '/api/v1/auth/login',
      handler: 'AuthController.login',
      body: { username: 'admin', password: 'SuperSecretPassword' },
      requestId: '11111111-1111-4111-8111-111111111111',
      hasAuthOrQrMarker: false,
    });
    await service.waitForQueueDrain();

    const authEvent = Array.from(prisma._events.values())[0];
    expect(authEvent?.requestContext).toMatchObject({ body: '[OMITTED_SENSITIVE_ROUTE]' });
    expect(JSON.stringify(authEvent)).not.toContain('SuperSecretPassword');

    // 3. Repeated 500 on two different order IDs should group into ONE issue and increment occurrenceCount
    service.captureBackendException({
      statusCode: 500,
      prismaCode: 'P2025',
      errorMessage: 'Order #101 not found',
      method: 'POST',
      rawPath: '/api/v1/pos/orders/101/split-kitchen',
      routePath: '/api/v1/pos/orders/:id/split-kitchen',
      handler: 'PosController.splitKitchen',
      requestId: '22222222-2222-4222-8222-222222222222',
      hasAuthOrQrMarker: true,
      actorUser: makeStaffUser({ id: 2, username: 'thungan01' }),
    });
    service.captureBackendException({
      statusCode: 500,
      prismaCode: 'P2025',
      errorMessage: 'Order #205 not found',
      method: 'POST',
      rawPath: '/api/v1/pos/orders/205/split-kitchen',
      routePath: '/api/v1/pos/orders/:id/split-kitchen',
      handler: 'PosController.splitKitchen',
      requestId: '33333333-3333-4333-8333-333333333333',
      hasAuthOrQrMarker: true,
      actorUser: makeStaffUser({ id: 3, username: 'thungan02' }),
    });
    await service.waitForQueueDrain();

    expect(incSpy).toHaveBeenCalledTimes(2);
    expect(prisma._issues.size).toBe(2); // auth 422 + grouped POS 500
    const posIssue = Array.from(prisma._issues.values()).find((i) => i.route === '/api/v1/pos/orders/:id/split-kitchen');
    expect(posIssue).toMatchObject({
      occurrenceCount: 2,
      affectedActorCount: 2,
      status: 'OPEN',
    });
    expect(alertSpy).toHaveBeenCalled();
  });

  it('auto-reopens RESOLVED issue on recurrence and suppresses Telegram when IGNORED', async () => {
    const prisma = createInMemoryPrismaMock();
    const telegram = new TelegramAlertService();
    const alertSpy = vi.spyOn(telegram, 'sendTrackedErrorAlert').mockResolvedValue(undefined);
    const service = new ErrorTrackingService(prisma as never, telegram);

    const firstRes = service.captureClientError(
      {
        kind: 'RUNTIME_CRASH',
        errorMessage: 'Cannot read comboItems',
        pageUrl: '/pos/touch',
      },
      { actorType: 'STAFF', actorUserId: 2, actorUsername: 'thungan01' },
    );
    expect(firstRes.accepted).toBe(true);
    expect(firstRes.eventId).toBeDefined();
    await service.waitForQueueDrain();

    const issueId = Array.from(prisma._issues.keys())[0]!;
    await service.updateIssueStatus(issueId, { status: 'RESOLVED', resolvedNote: 'Fixed' }, 1);

    // Re-trigger same error -> auto-reopen with alertType REOPENED
    service.captureClientError(
      {
        kind: 'RUNTIME_CRASH',
        errorMessage: 'Cannot read comboItems',
        pageUrl: '/pos/touch',
      },
      { actorType: 'STAFF', actorUserId: 2, actorUsername: 'thungan01' },
    );
    await service.waitForQueueDrain();

    expect(prisma._issues.get(issueId)?.status).toBe('OPEN');
    expect(alertSpy).toHaveBeenLastCalledWith(expect.objectContaining({ alertType: 'REOPENED' }));

    // Ignore issue -> suppresses Telegram on next occurrence
    await service.updateIssueStatus(issueId, { status: 'IGNORED' }, 1);
    const callsBeforeIgnore = alertSpy.mock.calls.length;
    service.captureClientError(
      {
        kind: 'RUNTIME_CRASH',
        errorMessage: 'Cannot read comboItems',
        pageUrl: '/pos/touch',
      },
      { actorType: 'STAFF', actorUserId: 2, actorUsername: 'thungan01' },
    );
    await service.waitForQueueDrain();
    expect(alertSpy.mock.calls.length).toBe(callsBeforeIgnore);
    expect(prisma._issues.get(issueId)?.status).toBe('IGNORED');
  });

  it('enforces bounded queue drop, pre-queue 429 throttle, and DB circuit breaker fallback to Telegram', async () => {
    const prisma = createInMemoryPrismaMock();
    prisma.errorIssue.findUnique.mockRejectedValue(new Error('DB connection lost'));
    const telegram = new TelegramAlertService();
    const alertSpy = vi.spyOn(telegram, 'sendTrackedErrorAlert').mockResolvedValue(undefined);
    const service = new ErrorTrackingService(prisma as never, telegram);

    // 429 throttle: 2 rapid 429s on same route enqueue at most once
    service.captureBackendException({
      statusCode: 429,
      errorMessage: 'Too Many Requests',
      method: 'POST',
      rawPath: '/api/v1/public/orders/qr',
      routePath: '/api/v1/public/orders/qr',
      handler: 'RateLimitGuard',
      hasAuthOrQrMarker: false,
    });
    service.captureBackendException({
      statusCode: 429,
      errorMessage: 'Too Many Requests',
      method: 'POST',
      rawPath: '/api/v1/public/orders/qr',
      routePath: '/api/v1/public/orders/qr',
      handler: 'RateLimitGuard',
      hasAuthOrQrMarker: false,
    });

    await service.waitForQueueDrain();
    expect(service.isDbCircuitOpen()).toBe(true);
    expect(alertSpy).toHaveBeenCalledWith(expect.objectContaining({ dbDegraded: true }));

    // Next error while circuit open immediately degrades to Telegram without hitting DB again
    const dbCallsBefore = prisma.errorIssue.findUnique.mock.calls.length;
    service.captureClientError(
      { kind: 'CHUNK_LOAD_ERROR', errorMessage: 'Chunk fail', pageUrl: '/pos' },
      { actorType: 'ANONYMOUS' },
    );
    await service.waitForQueueDrain();
    expect(prisma.errorIssue.findUnique.mock.calls.length).toBe(dbCallsBefore);

    // Bounded queue drop test when > 150 items pushed synchronously
    const slowPrisma = createInMemoryPrismaMock();
    let releaseFirst!: () => void;
    slowPrisma.errorIssue.findUnique.mockImplementationOnce(
      () => new Promise((resolve) => { releaseFirst = () => resolve(null); }),
    );
    const boundedService = new ErrorTrackingService(slowPrisma as never, telegram);
    for (let i = 0; i < 165; i += 1) {
      boundedService.captureClientError(
        { kind: 'RUNTIME_CRASH', errorMessage: `Err ${i}`, pageUrl: `/p/${i}` },
        { actorType: 'ANONYMOUS' },
      );
    }
    expect(boundedService.getDroppedCount()).toBeGreaterThan(0);
    expect(boundedService.getQueueDepth()).toBeLessThanOrEqual(150);
    releaseFirst();
    await boundedService.waitForQueueDrain();
  });

  it('enforces staff note ownership, 30-minute window, single-note cap, and dispatches STAFF_NOTE Telegram alert', async () => {
    const prisma = createInMemoryPrismaMock();
    const telegram = new TelegramAlertService();
    const alertSpy = vi.spyOn(telegram, 'sendTrackedErrorAlert').mockResolvedValue(undefined);
    const service = new ErrorTrackingService(prisma as never, telegram);

    const requestId = '44444444-4444-4444-8444-444444444444';
    service.captureBackendException({
      statusCode: 500,
      errorMessage: 'Split failed',
      method: 'POST',
      rawPath: '/api/v1/pos/orders/10/split-kitchen',
      routePath: '/api/v1/pos/orders/:id/split-kitchen',
      handler: 'PosController.splitKitchen',
      requestId,
      hasAuthOrQrMarker: true,
      actorUser: makeStaffUser({ id: 2, username: 'thungan01' }),
    });
    await service.waitForQueueDrain();

    // Another non-superadmin staff -> 403
    await expect(
      service.attachStaffNote({ requestId, note: 'Ghi chú sai người' }, makeStaffUser({ id: 9, username: 'other' })),
    ).rejects.toThrow(ForbiddenException);

    // Owner submits note via requestId -> succeeds and dispatches Telegram
    const noteRes = await service.attachStaffNote(
      { requestId, note: 'Em bấm in bếp bàn 05 ngay lúc khách đổi món' },
      makeStaffUser({ id: 2, username: 'thungan01' }),
    );
    expect(noteRes.userNote).toContain('bàn 05');
    expect(alertSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        alertType: 'STAFF_NOTE',
        staffNote: 'Em bấm in bếp bàn 05 ngay lúc khách đổi món',
        staffNoteBy: 'thungan01',
      }),
    );

    // Duplicate note -> 409
    await expect(
      service.attachStaffNote({ requestId, note: 'Gửi lần 2' }, makeStaffUser({ id: 2, username: 'thungan01' })),
    ).rejects.toThrow(ConflictException);

    // Missing event -> 404
    await expect(
      service.attachStaffNote(
        { eventId: '55555555-5555-4555-8555-555555555555', note: 'Missing' },
        makeStaffUser({ id: 2 }),
      ),
    ).rejects.toThrow(NotFoundException);

    // Expired > 30 minutes for regular staff
    const ev = prisma._events.get(noteRes.eventId)!;
    ev.userNote = null;
    ev.occurredAt = new Date(Date.now() - 35 * 60 * 1000);
    await expect(
      service.attachStaffNote({ eventId: noteRes.eventId, note: 'Muộn' }, makeStaffUser({ id: 2 })),
    ).rejects.toThrow(ConflictException);
  });

  it('supports list, detail, retention prune, and fatal process capture', async () => {
    const prisma = createInMemoryPrismaMock();
    const telegram = new TelegramAlertService();
    vi.spyOn(telegram, 'sendTrackedErrorAlert').mockResolvedValue(undefined);
    const service = new ErrorTrackingService(prisma as never, telegram);

    await service.captureFatalProcessError('unhandledRejection', new Error('Boom process postgresql://u:pw@db/pos'));
    const list = await service.listIssues({ status: 'ALL', source: 'ALL', severity: 'ALL', page: 1, limit: 20 });
    expect(list.items).toHaveLength(1);
    const eventId = list.items[0]!.lastEventId!;
    const detail = await service.getEventDetail(eventId);
    expect(detail.selectedEvent.errorMessage).not.toContain('pw');

    const pruned = await service.pruneOldErrors();
    expect(pruned.deletedIssues).toBeGreaterThanOrEqual(0);

    // Retention cleanup with real matching old events & DB failure catch
    prisma.errorEvent.findMany.mockResolvedValueOnce([{ id: 'old-1' }]);
    prisma.errorEvent.deleteMany.mockResolvedValueOnce({ count: 1 });
    const prunedBatch = await service.pruneOldErrors();
    expect(prunedBatch.deletedEvents).toBe(1);

    prisma.errorEvent.findMany.mockRejectedValueOnce(new Error('Prune failed'));
    const failedPrune = await service.pruneOldErrors();
    expect(failedPrune.deletedEvents).toBe(0);

    // Lifecycle hooks in production env vs test env
    const prevEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      service.onModuleInit();
    } finally {
      process.env.NODE_ENV = prevEnv;
      await service.onModuleDestroy();
    }
  });

  it('handles filtered queries, missing resource 404s, 30-event trimming, and GlobalExceptionFilter integration', async () => {
    const prisma = createInMemoryPrismaMock();
    const telegram = new TelegramAlertService();
    vi.spyOn(telegram, 'sendTrackedErrorAlert').mockResolvedValue(undefined);
    const service = new ErrorTrackingService(prisma as never, telegram);

    // 404 branches on missing issue/event
    await expect(service.getIssueDetail('00000000-0000-4000-8000-999999999999')).rejects.toThrow(NotFoundException);
    await expect(service.getEventDetail('00000000-0000-4000-8000-999999999999')).rejects.toThrow(NotFoundException);
    await expect(
      service.updateIssueStatus('00000000-0000-4000-8000-999999999999', { status: 'RESOLVED' }, 1),
    ).rejects.toThrow(NotFoundException);

    // Trigger 35 occurrences to exercise MAX_EVENTS_PER_ISSUE trimming
    for (let i = 0; i < 35; i += 1) {
      service.captureClientError(
        {
          kind: 'GATEWAY_ERROR',
          errorMessage: '502 Bad Gateway',
          pageUrl: '/qr/table-token-123',
          statusCode: 502,
          breadcrumbs: [{ at: '2026-12-14T13:00:00.000Z', type: 'NAV', label: '/qr/secret', meta: 'GET' }],
        },
        { actorType: 'QR_GUEST', userAgent: 'Version/17.0 Safari/605.1' },
      );
    }
    await service.waitForQueueDrain();
    expect(prisma._events.size).toBeLessThanOrEqual(30);

    // Filtered listIssues with status/source/severity/keyword
    await service.listIssues({ status: 'OPEN', source: 'WEB_QR', severity: 'ERROR', keyword: '502', page: 1, limit: 10 });
    expect(prisma.errorIssue.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: 'OPEN',
          source: 'WEB_QR',
          severity: 'ERROR',
          OR: expect.any(Array),
        }),
      }),
    );

    // GlobalExceptionFilter wiring with ErrorTrackingService (5xx + 4xx)
    const loggerSpy = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const filter = new GlobalExceptionFilter(telegram, undefined, service);
    const json = vi.fn();
    const status = vi.fn(() => ({ json }));
    const host = {
      switchToHttp: () => ({
        getRequest: () => ({
          requestId: '77777777-7777-4777-8777-777777777777',
          method: 'POST',
          url: '/api/v1/pos/orders/12/checkout',
          originalUrl: '/api/v1/pos/orders/12/checkout',
          route: { path: '/api/v1/pos/orders/:id/checkout' },
          headers: { authorization: 'Bearer tok', 'user-agent': 'Chrome/131.0' },
          params: { id: '12' },
          query: {},
          body: { paymentMethod: 'CASH' },
          user: makeStaffUser(),
        }),
        getResponse: () => ({ status, setHeader: vi.fn() }),
      }),
    } as unknown as ArgumentsHost;

    const prismaErr = Object.assign(new HttpException('Internal failure', 500), { code: 'P2002' });
    filter.catch(prismaErr, host);
    await new Promise((resolve) => setTimeout(resolve, 25));
    await service.waitForQueueDrain();
    expect(loggerSpy).toHaveBeenCalledWith(expect.stringContaining('prismaCode=P2002'));
    expect(prisma._issues.size).toBe(2);

    // Rejects third-party WebView injected noise (e.g. Zalo Android WebView) cleanly without enqueueing
    const zaloRes = service.captureClientError(
      {
        kind: 'RUNTIME_CRASH',
        errorName: 'ReferenceError',
        errorMessage: 'Uncaught ReferenceError: zaloJSV2 is not defined',
        stackTrace: 'ReferenceError: zaloJSV2 is not defined\n    at <anonymous>:1:2',
        pageUrl: '/q/test-token',
      },
      { actorType: 'QR_GUEST', userAgent: 'Zalo android/261201901' },
    );
    expect(zaloRes).toEqual({ accepted: false });
    await service.waitForQueueDrain();
    expect(prisma._issues.size).toBe(2);
  });

  it('captures wrong password/MFA 401s with attemptedUsername, Lona AI 500s, QR table names from qrToken, and subsystem errors', async () => {
    const prisma = createInMemoryPrismaMock();
    (prisma as unknown as Record<string, unknown>).diningTable = {
      findFirst: vi.fn(async ({ where }: { where: { qrToken: string } }) =>
        where.qrToken === 'tbl-05-token' ? { name: 'Bàn 05' } : null,
      ),
    };
    const telegram = new TelegramAlertService();
    const alertSpy = vi.spyOn(telegram, 'sendTrackedErrorAlert').mockResolvedValue(undefined);
    const service = new ErrorTrackingService(prisma as never, telegram);

    // Token expiry & MFA challenge step are still skipped
    service.captureBackendException({
      statusCode: 401,
      errorCode: 'AUTH_TOKEN_EXPIRED',
      errorMessage: 'Access token expired',
      method: 'GET',
      rawPath: '/api/v1/pos/tables',
      handler: 'JwtAuthGuard',
      hasAuthOrQrMarker: true,
    });
    service.captureBackendException({
      statusCode: 401,
      errorCode: 'AUTH_MFA_REQUIRED',
      errorMessage: 'MFA step required',
      method: 'POST',
      rawPath: '/api/v1/auth/login',
      handler: 'IamController.login',
      hasAuthOrQrMarker: false,
    });

    // Wrong password & wrong MFA 401s ARE captured with attemptedUsername and redacted body
    service.captureBackendException({
      statusCode: 401,
      errorCode: 'AUTH_CREDENTIALS_INVALID',
      errorMessage: 'Tên đăng nhập hoặc mật khẩu không đúng',
      method: 'POST',
      rawPath: '/api/v1/auth/login',
      routePath: '/api/v1/auth/login',
      handler: 'IamController.login',
      body: { username: 'superadmin', password: 'WrongPassword123' },
      clientIp: '113.161.10.1',
      hasAuthOrQrMarker: false,
    });
    service.captureBackendException({
      statusCode: 401,
      errorCode: 'AUTH_MFA_INVALID',
      errorMessage: 'Mã xác thực không hợp lệ',
      method: 'POST',
      rawPath: '/api/v1/auth/login',
      routePath: '/api/v1/auth/login',
      handler: 'IamController.login',
      body: { username: 'superadmin', password: 'CorrectPassword123', totpCode: '000000' },
      clientIp: '113.161.10.1',
      hasAuthOrQrMarker: false,
    });

    // Lona AI 500 is now captured
    service.captureBackendException({
      statusCode: 500,
      errorCode: 'INTERNAL_SERVER_ERROR',
      errorMessage: 'AI pool crash',
      method: 'POST',
      rawPath: '/api/v1/ai-assistant/chat',
      routePath: '/api/v1/ai-assistant/chat',
      handler: 'AiAssistantController.chat',
      hasAuthOrQrMarker: true,
    });

    // Public QR API error resolves qrTableName from body.qrToken asynchronously
    service.captureBackendException({
      statusCode: 403,
      errorCode: 'QR_WIFI_REQUIRED',
      errorMessage: 'Cần vào Wi-Fi quán',
      method: 'POST',
      rawPath: '/api/v1/public/orders/qr',
      routePath: '/api/v1/public/orders/qr',
      handler: 'PosController.createQrOrder',
      body: { qrToken: 'tbl-05-token', items: [] },
      clientIp: '14.161.5.2',
      hasAuthOrQrMarker: false,
    });

    // Internal subsystem error capture (Web Push / Gemini exhausted) + custom fingerprintKey collapsing QR_NEW & QR_ADDON
    service.captureInternalSubsystemError({
      errorCode: 'WEB_PUSH_DELIVERY_FAILED',
      route: 'internal://web-push',
      handler: 'WebPushService.sendNotificationToPos',
      errorMessage: 'Gửi Web Push báo đơn (QR_NEW) thất bại 1/3 thiết bị (admin02 · web.push.apple.com HTTP 400: BadWebPushTopic)',
      severity: 'WARNING',
      fingerprintKey: 'PARTIAL:web.push.apple.com:400:BadWebPushTopic',
      requestContext: { kind: 'QR_NEW', failed: 1, delivered: 2 },
    });
    service.captureInternalSubsystemError({
      errorCode: 'WEB_PUSH_DELIVERY_FAILED',
      route: 'internal://web-push',
      handler: 'WebPushService.sendNotificationToPos',
      errorMessage: 'Gửi Web Push báo đơn (QR_ADDON) thất bại 1/3 thiết bị (admin02 · web.push.apple.com HTTP 400: BadWebPushTopic)',
      severity: 'WARNING',
      fingerprintKey: 'PARTIAL:web.push.apple.com:400:BadWebPushTopic',
      requestContext: { kind: 'QR_ADDON', failed: 1, delivered: 2 },
    });

    await service.waitForQueueDrain();

    // Expect 5 captured issues: wrong password, wrong MFA, Lona AI, QR Wi-Fi, Web Push (QR_NEW + QR_ADDON merged into 1 issue)
    expect(prisma._issues.size).toBe(5);
    const webPushIssue = Array.from(prisma._issues.values()).find((i) => i.errorCode === 'WEB_PUSH_DELIVERY_FAILED');
    expect(webPushIssue?.severity).toBe('WARNING');
    expect(webPushIssue?.occurrenceCount).toBe(2);
    const events = Array.from(prisma._events.values());
    const webPushEvent = events.find((e) => e.errorCode === 'WEB_PUSH_DELIVERY_FAILED');
    expect(webPushEvent?.requestContext).toEqual({ kind: 'QR_NEW', failed: 1, delivered: 2 });
    const authCredEvent = events.find((e) => e.errorCode === 'AUTH_CREDENTIALS_INVALID');
    expect(authCredEvent?.actorUsername).toBe('superadmin');
    expect(JSON.stringify(authCredEvent)).not.toContain('WrongPassword123');

    const mfaEvent = events.find((e) => e.errorCode === 'AUTH_MFA_INVALID');
    expect(mfaEvent?.actorUsername).toBe('superadmin');
    expect(JSON.stringify(mfaEvent)).not.toContain('CorrectPassword123');

    const qrEvent = events.find((e) => e.errorCode === 'QR_WIFI_REQUIRED');
    expect(qrEvent?.qrTableName).toBe('Bàn 05');
    expect(alertSpy).toHaveBeenCalledWith(
      expect.objectContaining({ errorCode: 'QR_WIFI_REQUIRED', qrTableName: 'Bàn 05' }),
    );

    // Client NETWORK_ERROR persists as WARNING while GATEWAY_ERROR (502) persists as ERROR
    service.captureClientError(
      { kind: 'NETWORK_ERROR', errorMessage: 'POST /api/v1/pos/orders — Mất kết nối', pageUrl: '/pos' },
      { actorType: 'STAFF', actorUserId: 1, actorUsername: 'cashier' },
    );
    service.captureClientError(
      { kind: 'GATEWAY_ERROR', statusCode: 502, errorMessage: '502 Bad Gateway', pageUrl: '/pos' },
      { actorType: 'STAFF', actorUserId: 1, actorUsername: 'cashier' },
    );
    await service.waitForQueueDrain();
    const netIssue = Array.from(prisma._issues.values()).find((i) => i.errorCode === 'NETWORK_ERROR');
    expect(netIssue?.severity).toBe('WARNING');
    const gwIssue = Array.from(prisma._issues.values()).find((i) => i.errorCode === 'GATEWAY_ERROR');
    expect(gwIssue?.severity).toBe('ERROR');
  });

  it('suppresses unauthenticated curl 404s, consolidates noisy fingerprints, filters by category, and bulk-updates statuses', async () => {
    const prisma = createInMemoryPrismaMock();
    (prisma.errorIssue as unknown as { updateMany: ReturnType<typeof vi.fn> }).updateMany = vi.fn(
      async (args: { where: { id: { in: string[] } }; data: { status: string; resolvedNote: string | null } }) => {
        let count = 0;
        for (const id of args.where.id.in) {
          for (const item of prisma._issues.values()) {
            if (item.id === id) {
              item.status = args.data.status;
              item.resolvedNote = args.data.resolvedNote;
              count += 1;
            }
          }
        }
        return { count };
      },
    );
    const service = new ErrorTrackingService(prisma as never);

    // 1. Unauthenticated curl 404 -> suppressed
    service.captureBackendException({
      statusCode: 404,
      method: 'GET',
      rawPath: '/api/v1/settings/public',
      routePath: '(unmatched)',
      handler: 'ExceptionFilter',
      errorMessage: 'Cannot GET /api/v1/settings/public',
      hasAuthOrQrMarker: false,
      userAgent: 'curl/8.5.0',
    });

    // 2. AUTH_SESSION_REVOKED across 3 protected APIs -> coalesced into 1 issue; /auth/refresh stays separate
    for (const path of ['/api/v1/pos/tables', '/api/v1/menu/products', '/api/v1/pos/drafts']) {
      service.captureBackendException({
        statusCode: 401,
        errorCode: 'AUTH_SESSION_REVOKED',
        method: 'GET',
        rawPath: path,
        routePath: path,
        handler: 'ExceptionFilter',
        errorMessage: 'Phiên đăng nhập không còn hiệu lực.',
        hasAuthOrQrMarker: true,
      });
    }
    service.captureBackendException({
      statusCode: 401,
      errorCode: 'AUTH_SESSION_REVOKED',
      method: 'POST',
      rawPath: '/api/v1/auth/refresh',
      routePath: '/api/v1/auth/refresh',
      handler: 'IamController.refresh',
      errorMessage: 'Phiên đăng nhập đã hết hạn.',
      hasAuthOrQrMarker: true,
    });

    // 3. WEB_STAFF read 408 NETWORK_ERROR across pages & order IDs -> 1 consolidated issue; write POST stays separate
    service.captureClientError(
      { kind: 'NETWORK_ERROR', statusCode: 408, errorMessage: 'GET /api/v1/pos/orders/776 — timeout', pageUrl: '/pos' },
      { actorType: 'STAFF', actorUserId: 2, actorUsername: 'admin02' },
    );
    service.captureClientError(
      { kind: 'NETWORK_ERROR', statusCode: 408, errorMessage: 'GET /api/v1/pos/orders/399 — timeout', pageUrl: '/menu' },
      { actorType: 'STAFF', actorUserId: 2, actorUsername: 'admin02' },
    );
    service.captureClientError(
      { kind: 'NETWORK_ERROR', statusCode: 408, errorMessage: 'POST /api/v1/pos/orders — timeout', pageUrl: '/pos' },
      { actorType: 'STAFF', actorUserId: 2, actorUsername: 'admin02' },
    );

    // 4. POS_SOCKET_DISCONNECTED across /pos and /menu -> 1 consolidated issue
    service.captureClientError(
      { kind: 'REALTIME_ERROR', errorCode: 'POS_SOCKET_DISCONNECTED', errorMessage: 'Socket disconnected', pageUrl: '/pos' },
      { actorType: 'STAFF', actorUserId: 2, actorUsername: 'admin02' },
    );
    service.captureClientError(
      { kind: 'REALTIME_ERROR', errorCode: 'POS_SOCKET_DISCONNECTED', errorMessage: 'Socket disconnected', pageUrl: '/menu' },
      { actorType: 'STAFF', actorUserId: 2, actorUsername: 'admin02' },
    );

    await service.waitForQueueDrain();

    // Expect EXACTLY 5 issues total (0 curl, 1 revoked-api, 1 revoked-refresh, 1 net-read, 1 net-write, 1 socket)
    expect(prisma._issues.size).toBe(5);
    const issues = Array.from(prisma._issues.values());
    expect(issues.find((i) => i.title === '[NETWORK_ERROR] Đọc dữ liệu POS')?.occurrenceCount).toBe(2);
    expect(issues.find((i) => i.title === '[NETWORK_ERROR] Thao tác ghi POS')?.occurrenceCount).toBe(1);
    expect(issues.find((i) => i.title === '[POS_SOCKET_DISCONNECTED] Realtime POS')?.occurrenceCount).toBe(2);

    // Category filter: ACTIONABLE returns only write NETWORK_ERROR (not read/socket/revoked noise)
    const actionableRes = await service.listIssues({
      status: 'OPEN',
      source: 'ALL',
      severity: 'ALL',
      category: 'ACTIONABLE',
      page: 1,
      limit: 20,
    });
    expect(actionableRes.total).toBe(1);
    expect(actionableRes.items[0]?.title).toBe('[NETWORK_ERROR] Thao tác ghi POS');

    // Bulk update status
    const targetIds = issues.slice(0, 2).map((i) => i.id);
    const bulkRes = await service.bulkUpdateIssueStatus(
      { issueIds: targetIds, status: 'IGNORED', resolvedNote: 'Dọn nhiễu' },
      1,
    );
    expect(bulkRes).toEqual({ updatedCount: 2, status: 'IGNORED' });
  });

  it('records 503 TTS_UPSTREAM_UNAVAILABLE as WARNING without incrementing window5xxCount', async () => {
    const prisma = createInMemoryPrismaMock();
    const telegram = new TelegramAlertService();
    const inc5xxSpy = vi.spyOn(telegram, 'increment5xxWindowCount');
    vi.spyOn(telegram, 'sendTrackedErrorAlert').mockResolvedValue(undefined);
    const service = new ErrorTrackingService(prisma as never, telegram);

    service.captureBackendException({
      statusCode: 503,
      errorCode: 'TTS_UPSTREAM_UNAVAILABLE',
      errorName: 'ServiceUnavailableException',
      errorMessage: 'Không thể kết nối dịch vụ tổng hợp giọng nói trực tuyến',
      method: 'GET',
      rawPath: '/api/v1/public/tts?text=Ban+1',
      routePath: '/api/v1/public/tts',
      handler: 'PosController.synthesizeVietnameseTts',
      clientIp: '1.54.210.252',
    });

    await service.waitForQueueDrain();

    expect(inc5xxSpy).not.toHaveBeenCalled();
    const issues = Array.from(prisma._issues.values());
    expect(issues).toHaveLength(1);
    expect(issues[0]?.severity).toBe('WARNING');
    expect(issues[0]?.errorCode).toBe('TTS_UPSTREAM_UNAVAILABLE');
  });
});
