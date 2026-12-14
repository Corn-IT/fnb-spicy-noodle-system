import { describe, expect, it } from 'vitest';
import {
  ALLOWED_STORE_NAV_PATHS,
  ListSystemErrorsQuerySchema,
  ReportClientErrorRequestSchema,
  SubmitErrorNoteRequestSchema,
  SystemErrorIssueDetailResponseSchema,
  SystemErrorListResponseSchema,
  UpdateSystemErrorStatusRequestSchema,
} from '../index';

describe('system-error.schema', () => {
  it('includes /system-errors in ALLOWED_STORE_NAV_PATHS', () => {
    expect(ALLOWED_STORE_NAV_PATHS).toContain('/system-errors');
  });

  it('validates ReportClientErrorRequestSchema within size and breadcrumb limits', () => {
    const valid = ReportClientErrorRequestSchema.parse({
      kind: 'RUNTIME_CRASH',
      errorName: 'TypeError',
      errorMessage: 'Cannot read properties of undefined',
      stackTrace: 'TypeError: Cannot read...\n  at PosPage',
      componentStack: 'at PosPage',
      pageUrl: '/pos/touch',
      statusCode: 500,
      errorCode: 'RUNTIME_CRASH',
      requestId: '53bb85a0-d29f-43f1-9c70-148f20aa5a76',
      qrTableName: 'Bàn 05',
      browser: 'Chrome/131.0',
      deviceType: 'tablet',
      buildVersion: 'index-abc123.js',
      breadcrumbs: [
        { at: '2026-12-14T13:00:00.000Z', type: 'NAV', label: '/pos/touch' },
        { at: '2026-12-14T13:00:05.000Z', type: 'CLICK', label: 'btn-split-kitchen' },
      ],
    });
    expect(valid.kind).toBe('RUNTIME_CRASH');
    expect(valid.breadcrumbs).toHaveLength(2);

    // Rejects > 15 breadcrumbs
    const tooManyBreadcrumbs = Array.from({ length: 16 }, (_, idx) => ({
      at: `2026-12-14T13:00:${String(idx).padStart(2, '0')}.000Z`,
      type: 'CLICK' as const,
      label: `btn-${idx}`,
    }));
    expect(() =>
      ReportClientErrorRequestSchema.parse({
        kind: 'RUNTIME_CRASH',
        errorMessage: 'Crash',
        pageUrl: '/pos',
        breadcrumbs: tooManyBreadcrumbs,
      }),
    ).toThrow();

    // Rejects invalid statusCode
    expect(() =>
      ReportClientErrorRequestSchema.parse({
        kind: 'NETWORK_ERROR',
        errorMessage: 'Timeout',
        pageUrl: '/pos',
        statusCode: 200,
      }),
    ).toThrow();
  });

  it('requires either eventId or requestId for SubmitErrorNoteRequestSchema', () => {
    expect(() =>
      SubmitErrorNoteRequestSchema.parse({
        note: 'Bấm in bếp bị lỗi',
      }),
    ).toThrow('Thiếu mã sự cố');

    expect(
      SubmitErrorNoteRequestSchema.parse({
        eventId: '53bb85a0-d29f-43f1-9c70-148f20aa5a76',
        note: '  Khách vừa đổi món QR  ',
      }).note,
    ).toBe('Khách vừa đổi món QR');

    expect(
      SubmitErrorNoteRequestSchema.parse({
        requestId: '53bb85a0-d29f-43f1-9c70-148f20aa5a76',
        note: 'Lỗi 500 khi thanh toán',
      }).requestId,
    ).toBe('53bb85a0-d29f-43f1-9c70-148f20aa5a76');
  });

  it('applies defaults for ListSystemErrorsQuerySchema and validates response contracts', () => {
    const query = ListSystemErrorsQuerySchema.parse({});
    expect(query).toEqual({
      status: 'OPEN',
      source: 'ALL',
      severity: 'ALL',
      page: 1,
      limit: 20,
    });

    const list = SystemErrorListResponseSchema.parse({
      items: [
        {
          id: '53bb85a0-d29f-43f1-9c70-148f20aa5a76',
          fingerprint: 'abc123',
          source: 'API',
          severity: 'ERROR',
          status: 'OPEN',
          statusCode: 500,
          errorCode: 'INTERNAL_SERVER_ERROR',
          method: 'POST',
          route: '/api/v1/pos/orders/:id/split-kitchen',
          handler: 'PosController.splitKitchen',
          title: 'POST /api/v1/pos/orders/:id/split-kitchen',
          sampleMessage: 'Record not found',
          occurrenceCount: 3,
          affectedActorCount: 2,
          firstSeenAt: '2026-12-14T13:00:00.000Z',
          lastSeenAt: '2026-12-14T13:05:00.000Z',
          resolvedAt: null,
          resolvedById: null,
          resolvedNote: null,
          lastEventId: 'e0d73030-ccb7-4b15-ac1c-948f03c039e0',
          hasStaffNote: true,
        },
      ],
      total: 1,
      page: 1,
      limit: 20,
      stats: {
        openCount: 1,
        criticalOpenCount: 1,
        eventsLast24h: 3,
        resolvedCount: 0,
      },
    });
    expect(list.items[0]?.hasStaffNote).toBe(true);

    const detail = SystemErrorIssueDetailResponseSchema.parse({
      issue: list.items[0],
      selectedEvent: {
        id: 'e0d73030-ccb7-4b15-ac1c-948f03c039e0',
        issueId: '53bb85a0-d29f-43f1-9c70-148f20aa5a76',
        requestId: '9f4c2b10-7e3a-4b22-a81c-112233445566',
        occurredAt: '2026-12-14T13:05:00.000Z',
        statusCode: 500,
        errorCode: 'INTERNAL_SERVER_ERROR',
        prismaCode: 'P2025',
        errorName: 'PrismaClientKnownRequestError',
        errorMessage: 'Record not found',
        stackTrace: 'Error: ...',
        componentStack: null,
        method: 'POST',
        path: '/api/v1/pos/orders/812/split-kitchen',
        route: '/api/v1/pos/orders/:id/split-kitchen',
        handler: 'PosController.splitKitchen',
        requestContext: { params: { id: '812' } },
        breadcrumbs: [{ at: '2026-12-14T13:04:55.000Z', type: 'CLICK', label: 'split' }],
        actorType: 'STAFF',
        actorUserId: 2,
        actorUsername: 'thungan01',
        actorRole: 'Thu ngân',
        qrTableName: null,
        clientIp: '127.0.0.1',
        userAgent: 'Mozilla/5.0',
        browser: 'Chrome/131.0',
        deviceType: 'desktop',
        buildVersion: 'index-abc123.js',
        pageUrl: '/pos',
        userNote: 'Khách đổi món',
        userNoteAt: '2026-12-14T13:05:10.000Z',
        userNoteBy: 'thungan01',
      },
      recentEvents: [
        {
          id: 'e0d73030-ccb7-4b15-ac1c-948f03c039e0',
          requestId: '9f4c2b10-7e3a-4b22-a81c-112233445566',
          occurredAt: '2026-12-14T13:05:00.000Z',
          actorType: 'STAFF',
          actorUsername: 'thungan01',
          actorRole: 'Thu ngân',
          qrTableName: null,
          hasUserNote: true,
        },
      ],
    });
    expect(detail.selectedEvent.prismaCode).toBe('P2025');

    expect(
      UpdateSystemErrorStatusRequestSchema.parse({
        status: 'RESOLVED',
        resolvedNote: 'Đã fix null check',
      }).status,
    ).toBe('RESOLVED');
  });
});
