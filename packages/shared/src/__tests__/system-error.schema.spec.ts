import { describe, expect, it } from 'vitest';
import {
  ALLOWED_STORE_NAV_PATHS,
  classifySystemErrorCategory,
  getSystemErrorCategoryMeta,
  getSystemErrorImpactHint,
  isIgnorableClientNoiseError,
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
      category: 'ALL',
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

  it('filters third-party WebView, browser extension, and opaque Script error noise without dropping own app frames', () => {
    expect(
      isIgnorableClientNoiseError({
        message: 'Uncaught ReferenceError: zaloJSV2 is not defined',
        stackTrace: 'ReferenceError: zaloJSV2 is not defined\n    at <anonymous>:1:2',
      }),
    ).toBe(true);

    expect(
      isIgnorableClientNoiseError({
        message: 'Uncaught ReferenceError: isReCreate is not defined',
        stackTrace: 'ReferenceError: isReCreate is not defined\n    at <anonymous>:1:2',
      }),
    ).toBe(true);

    expect(isIgnorableClientNoiseError({ message: "Can't find variable: WeixinJSBridge" })).toBe(true);
    expect(isIgnorableClientNoiseError({ message: 'window.__gCrWeb.autofill is undefined' })).toBe(true);
    expect(isIgnorableClientNoiseError({ message: 'webkit.messageHandlers.bridge missing' })).toBe(true);
    expect(isIgnorableClientNoiseError({ message: '_AutofillCallbackHandler is not defined' })).toBe(true);

    expect(
      isIgnorableClientNoiseError({
        message: 'TypeError: Cannot read properties of null',
        filename: 'chrome-extension://abcdef/content.js',
      }),
    ).toBe(true);
    expect(
      isIgnorableClientNoiseError({
        message: 'ReferenceError: foo',
        stackTrace: 'at safari-web-extension://1234/script.js:1:10',
      }),
    ).toBe(true);

    expect(isIgnorableClientNoiseError({ message: 'Script error.' })).toBe(true);

    // Real app errors must NEVER be suppressed
    expect(
      isIgnorableClientNoiseError({
        message: 'TypeError: Cannot read properties of undefined',
        stackTrace: 'TypeError: ...\n    at MenuList (https://pos.anvattran.com/assets/qr-order-abc.js:12:3)',
      }),
    ).toBe(false);

    expect(
      isIgnorableClientNoiseError({
        message: 'ReferenceError: zaloJSV2 helper check failed',
        stackTrace: 'ReferenceError: ...\n    at init (https://pos.anvattran.com/assets/main-abc.js:10:5)',
      }),
    ).toBe(false);
  });

  it('classifies all 8 operational error categories and resolves Vietnamese impact hints', () => {
    expect(classifySystemErrorCategory({ errorCode: 'AUTH_CREDENTIALS_INVALID', statusCode: 401 })).toBe('SECURITY_AUTH');
    expect(classifySystemErrorCategory({ errorCode: 'AUTH_MFA_INVALID', route: '/api/v1/auth/login', statusCode: 401 })).toBe('SECURITY_AUTH');
    expect(classifySystemErrorCategory({ errorCode: 'PRINT_HARDWARE_ERROR', route: '/pos/touch' })).toBe('HARDWARE_PRINT');
    expect(classifySystemErrorCategory({ route: '/api/v1/pos/print/lan-escpos', statusCode: 500 })).toBe('HARDWARE_PRINT');
    expect(classifySystemErrorCategory({ route: '/api/v1/ai-assistant/chat', statusCode: 500 })).toBe('AI_ASSISTANT');
    expect(classifySystemErrorCategory({ errorCode: 'STORE_ASSET_SCAN_REJECTED', route: '/api/v1/settings/assets/logo' })).toBe('MEDIA_UPLOAD');
    expect(classifySystemErrorCategory({ errorCode: 'WEB_PUSH_DELIVERY_FAILED', route: 'internal://web-push' })).toBe('REALTIME_PUSH');
    expect(classifySystemErrorCategory({ errorCode: 'TTS_UPSTREAM_UNAVAILABLE', route: '/api/v1/public/tts', statusCode: 503 })).toBe('REALTIME_PUSH');
    expect(classifySystemErrorCategory({ route: '/api/v1/public/tts', statusCode: 503 })).toBe('REALTIME_PUSH');
    expect(classifySystemErrorCategory({ errorCode: 'QR_WIFI_REQUIRED', source: 'API', route: '/api/v1/public/orders/qr', statusCode: 403, qrTableName: 'Bàn 05' })).toBe('QR_GUEST');
    expect(classifySystemErrorCategory({ source: 'API', route: '/api/v1/pos/orders', statusCode: 500 })).toBe('SYSTEM');
    expect(classifySystemErrorCategory({ errorCode: 'GATEWAY_ERROR', statusCode: 502 })).toBe('SYSTEM');
    expect(classifySystemErrorCategory({ errorCode: 'NETWORK_ERROR', source: 'WEB_STAFF', route: '/login' })).toBe('REALTIME_PUSH');
    expect(classifySystemErrorCategory({ errorCode: 'NETWORK_ERROR', source: 'WEB_QR', route: '/q/[redacted]', qrTableName: 'Bàn 05' })).toBe('QR_GUEST');
    expect(classifySystemErrorCategory({ source: 'API', route: '/api/v1/discounts', statusCode: 400 })).toBe('BUSINESS_4XX');

    expect(getSystemErrorCategoryMeta('SECURITY_AUTH').icon).toBe('🔐');
    expect(getSystemErrorCategoryMeta('REALTIME_PUSH').label).toBe('REALTIME & MẠNG');
    expect(getSystemErrorCategoryMeta('QR_GUEST').badgeClass).not.toContain('text-primary');
    expect(getSystemErrorImpactHint({ category: 'REALTIME_PUSH', errorCode: 'NETWORK_ERROR' })).toContain('Wi-Fi/4G');
    expect(getSystemErrorImpactHint({ category: 'REALTIME_PUSH', errorCode: 'WEB_PUSH_DELIVERY_FAILED' })).toContain('Web Push');
    expect(getSystemErrorImpactHint({ category: 'REALTIME_PUSH', errorCode: 'TTS_UPSTREAM_UNAVAILABLE', statusCode: 503 })).toContain('MP3 offline');
    expect(getSystemErrorImpactHint({ category: 'REALTIME_PUSH' })).toContain('Socket.io');
    expect(getSystemErrorImpactHint({ category: 'QR_GUEST', errorCode: 'QR_WIFI_REQUIRED', qrTableName: 'Bàn 05' })).toContain('Bàn 05');
    expect(getSystemErrorImpactHint({ category: 'QR_GUEST', errorCode: 'QR_TABLE_OCCUPIED_MODE_REQUIRED' })).toContain('Gọi thêm');
    expect(getSystemErrorImpactHint({ category: 'QR_GUEST', errorCode: 'QR_SUBMISSION_CONFLICT', qrTableName: 'Bàn 06' })).toContain('Bàn 06');
    expect(getSystemErrorImpactHint({ category: 'QR_GUEST', errorCode: 'QR_SUBMISSION_CONFLICT' })).toContain('mã chống trùng');
    expect(getSystemErrorImpactHint({ category: 'BUSINESS_4XX', errorCode: 'POS_TABLE_HELD_CONFIRM_RELEASE', qrTableName: 'Bàn 07' })).toContain('Bàn 07');
    expect(getSystemErrorImpactHint({ category: 'BUSINESS_4XX', errorCode: 'POS_TABLE_HELD_CONFIRM_RELEASE' })).toContain('giữ chỗ');
    expect(getSystemErrorImpactHint({ category: 'BUSINESS_4XX', errorCode: 'POS_TABLE_HOLD_UNDO_EXPIRED' })).toContain('8 giây');
    expect(getSystemErrorImpactHint({ category: 'BUSINESS_4XX', errorCode: 'POS_TABLE_HOLD_ACTION_NOT_ALLOWED' })).toContain('MOVE');
    expect(getSystemErrorImpactHint({ category: 'BUSINESS_4XX', errorCode: 'POS_DISCOUNT_MUST_BE_REMOVED_BEFORE_SPLIT_TABLE' })).toContain('giảm giá');
    expect(getSystemErrorImpactHint({ category: 'QR_GUEST', errorCode: 'QR_NOTE_CONTAINS_PAID_MODIFIER', qrTableName: 'Bàn 08' })).toContain('Bàn 08');
    expect(getSystemErrorImpactHint({ category: 'QR_GUEST' })).toContain('token QR');
    expect(getSystemErrorImpactHint({ category: 'HARDWARE_PRINT' })).toContain('Phiếu in');
    expect(getSystemErrorImpactHint({ category: 'AI_ASSISTANT', errorCode: 'AI_GEMINI_EXHAUSTED' })).toContain('0-token');
    expect(getSystemErrorImpactHint({ category: 'AI_ASSISTANT' })).toContain('Gemini');
    expect(getSystemErrorImpactHint({ category: 'SECURITY_AUTH', errorCode: 'AUTH_MFA_INVALID' })).toContain('MFA');
    expect(getSystemErrorImpactHint({ category: 'SECURITY_AUTH', errorCode: 'AUTH_CREDENTIALS_INVALID' })).toContain('sai mật khẩu');
    expect(getSystemErrorImpactHint({ category: 'SECURITY_AUTH', errorCode: 'AUTH_SESSION_REVOKED' })).toContain('thu hồi');
    expect(getSystemErrorImpactHint({ category: 'SECURITY_AUTH', errorCode: 'AUTH_TOKEN_INVALID' })).toContain('không hợp lệ');
    expect(getSystemErrorImpactHint({ category: 'SECURITY_AUTH' })).toContain('phiên đăng nhập');
    expect(getSystemErrorImpactHint({ category: 'MEDIA_UPLOAD', errorCode: 'STORE_ASSET_SCAN_REJECTED' })).toContain('ClamAV');
    expect(getSystemErrorImpactHint({ category: 'MEDIA_UPLOAD', errorCode: 'STORE_ASSET_SCAN_UNAVAILABLE', statusCode: 503 })).toContain('ClamAV');
    expect(getSystemErrorImpactHint({ category: 'MEDIA_UPLOAD' })).toContain('Tải lên hoặc lưu ảnh');
    expect(getSystemErrorImpactHint({ category: 'BUSINESS_4XX', statusCode: 429 })).toContain('429');
    expect(getSystemErrorImpactHint({ category: 'SYSTEM' })).toContain('Stack Trace');
    expect(getSystemErrorImpactHint({ category: 'BUSINESS_4XX' })).toContain('4xx');
    expect(
      getSystemErrorImpactHint({
        category: 'QR_GUEST',
        errorMessage: '[{"code":"unrecognized_keys","keys":["groupJoinWindowEndsAt"]}]',
      }),
    ).toContain('JS cũ');
  });

  it('explains errors in plain Vietnamese across all patterns and dirty edge cases', async () => {
    const {
      BulkUpdateSystemErrorStatusRequestSchema,
      BulkUpdateSystemErrorStatusResponseSchema,
      explainSystemErrorPlainVi,
    } = await import('../schemas/system-error.schema');

    // Truncated Zod JSON from production
    const zodTrunc = explainSystemErrorPlainVi({
      source: 'WEB_QR',
      errorCode: 'DATA_VALIDATION_ERROR',
      errorMessage: '[   {     "code": "unrecognized_keys",     "keys": [       "groupJoinWindowEndsAt",       "activeOrderHint"     ],     "path": [       "table"     ],     "message": "Unrecognized keys: \\"groupJoinWind',
    });
    expect(zodTrunc.actionTier).toBe('FIX_CODE');
    expect(zodTrunc.headline).toContain('Tab QR cũ');
    expect(zodTrunc.summary).toContain('groupJoinWindowEndsAt');

    // QrOrderPage undefined crash
    const qrCrash = explainSystemErrorPlainVi({
      source: 'WEB_QR',
      errorCode: 'RUNTIME_CRASH',
      errorMessage: "Cannot read properties of undefined (reading 'QrOrderPage')",
    });
    expect(qrCrash.actionTier).toBe('FIX_CODE');
    expect(qrCrash.headline).toContain('thiếu mã giao diện');

    // Read vs Write NETWORK_ERROR
    expect(
      explainSystemErrorPlainVi({
        source: 'WEB_STAFF',
        errorCode: 'NETWORK_ERROR',
        errorMessage: 'GET /api/v1/pos/tables — Máy chủ phản hồi quá thời gian chờ (15 giây).',
      }).actionTier,
    ).toBe('NOISE_NETWORK');
    expect(
      explainSystemErrorPlainVi({
        source: 'WEB_STAFF',
        errorCode: 'NETWORK_ERROR',
        errorMessage: 'POST /api/v1/pos/orders — Máy chủ phản hồi quá thời gian chờ (15 giây).',
      }).actionTier,
    ).toBe('FIX_CODE');
    expect(
      explainSystemErrorPlainVi({
        source: 'WEB_QR',
        errorCode: 'NETWORK_ERROR',
        qrTableName: 'Bàn 03',
        errorMessage: 'GET /api/v1/public/menu — timeout',
      }).headline,
    ).toContain('Bàn 03');

    // Auth / Business / Infra patterns
    expect(
      explainSystemErrorPlainVi({
        route: '/api/v1/auth/refresh',
        errorCode: 'AUTH_SESSION_REVOKED',
        statusCode: 401,
      }).actionTier,
    ).toBe('NOISE_NETWORK');
    expect(
      explainSystemErrorPlainVi({
        errorCode: 'CASHFLOW_DISCREPANCY_NOTE_REQUIRED',
        statusCode: 422,
      }).actionTier,
    ).toBe('ASSIST_USER');
    expect(
      explainSystemErrorPlainVi({
        errorCode: 'POS_ORDER_NOT_ACTIVE',
        statusCode: 409,
      }).headline,
    ).toContain('thanh toán lặp');
    expect(
      explainSystemErrorPlainVi({
        errorCode: 'AUTH_CREDENTIALS_INVALID',
        statusCode: 401,
      }).headline,
    ).toContain('sai mật khẩu');
    expect(
      explainSystemErrorPlainVi({
        errorCode: 'AUTH_MFA_INVALID',
        statusCode: 401,
      }).headline,
    ).toContain('MFA');
    expect(
      explainSystemErrorPlainVi({
        errorCode: 'AUTH_SESSION_CONFLICT_ONLINE',
        statusCode: 409,
      }).actionTier,
    ).toBe('NOISE_NETWORK');
    expect(
      explainSystemErrorPlainVi({
        errorCode: 'POS_TABLE_QUEUED_ORDER_EXISTS',
        statusCode: 409,
      }).actionTier,
    ).toBe('ASSIST_USER');
    expect(
      explainSystemErrorPlainVi({
        errorCode: 'RATE_LIMIT_EXCEEDED',
        statusCode: 429,
      }).headline,
    ).toContain('429');
    expect(
      explainSystemErrorPlainVi({
        errorCode: 'WEB_PUSH_DELIVERY_FAILED',
      }).actionTier,
    ).toBe('FIX_CODE');
    expect(
      explainSystemErrorPlainVi({
        errorCode: 'TTS_UPSTREAM_UNAVAILABLE',
        route: '/api/v1/public/tts',
        statusCode: 503,
      }),
    ).toEqual(
      expect.objectContaining({
        actionTier: 'NOISE_NETWORK',
        headline: expect.stringContaining('Google TTS'),
        summary: expect.stringContaining('MP3 offline'),
      }),
    );
    expect(
      explainSystemErrorPlainVi({
        errorCode: 'STORE_ASSET_SCAN_UNAVAILABLE',
        statusCode: 503,
      }).summary,
    ).toContain('fnb-pos-clamav-1');
    expect(
      explainSystemErrorPlainVi({
        errorCode: 'POS_SOCKET_DISCONNECTED',
      }).actionTier,
    ).toBe('NOISE_NETWORK');
    expect(
      explainSystemErrorPlainVi({
        errorCode: 'VALIDATION_FAILED',
        statusCode: 422,
        errorMessage: 'Món "Combo 50k" đang tạm hết',
      }).headline,
    ).toContain('tạm hết');

    // Empty / null / very long dirty message fallback
    const emptyFallback = explainSystemErrorPlainVi({ errorCode: null, errorMessage: '' });
    expect(emptyFallback.headline.length).toBeGreaterThan(0);
    const longFallback = explainSystemErrorPlainVi({ errorMessage: 'x'.repeat(2000), statusCode: 500 });
    expect(longFallback.summary.length).toBeLessThanOrEqual(220);

    // Negative boundary checks for BulkUpdateSystemErrorStatusRequestSchema
    const uuid = '11111111-1111-4111-8111-111111111111';
    expect(BulkUpdateSystemErrorStatusRequestSchema.safeParse({ issueIds: [], status: 'IGNORED' }).success).toBe(false);
    expect(
      BulkUpdateSystemErrorStatusRequestSchema.safeParse({
        issueIds: Array.from({ length: 101 }, () => uuid),
        status: 'IGNORED',
      }).success,
    ).toBe(false);
    expect(
      BulkUpdateSystemErrorStatusRequestSchema.safeParse({
        issueIds: ['not-a-uuid'],
        status: 'IGNORED',
      }).success,
    ).toBe(false);
    expect(
      BulkUpdateSystemErrorStatusRequestSchema.safeParse({
        issueIds: [uuid],
        status: 'IGNORED',
        bogusKey: true,
      }).success,
    ).toBe(false);
    expect(
      BulkUpdateSystemErrorStatusRequestSchema.safeParse({
        issueIds: [uuid],
        status: 'IGNORED',
      }).success,
    ).toBe(true);
    expect(
      BulkUpdateSystemErrorStatusResponseSchema.safeParse({
        updatedCount: 1,
        status: 'IGNORED',
        futureField: 'ok',
      }).success,
    ).toBe(true);
  });
});
