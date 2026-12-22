import { createHash, randomUUID } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import {
  type AuthPrincipal,
  type BulkUpdateSystemErrorStatusRequest,
  type BulkUpdateSystemErrorStatusResponse,
  classifySystemErrorCategory,
  ErrorBreadcrumbSchema,
  explainSystemErrorPlainVi,
  isIgnorableClientNoiseError,
  type ListSystemErrorsQuery,
  type ReportClientErrorRequest,
  type ReportClientErrorResponse,
  type SubmitErrorNoteRequest,
  type SubmitErrorNoteResponse,
  type SystemErrorEventDetail,
  type SystemErrorIssueDetailResponse,
  type SystemErrorIssueSummary,
  type SystemErrorListResponse,
  type UpdateSystemErrorStatusRequest,
} from '@fnb/shared';
import type { Prisma } from '@prisma/client';
import { JwtService } from '@nestjs/jwt';
import { isSystemAccountRequest } from '../../common/context/request-context';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TelegramAlertService } from '../../common/monitoring/telegram-alert.service';
import {
  isNoiseBotScan404,
  isSensitiveBodyRoute,
  normalizeForFingerprint,
  redactSensitiveUrl,
  sanitizeErrorPayload,
  sanitizeStackTrace,
  scrubErrorSecrets,
} from '../../common/security/redact.util';
import { STAFF_ACCESS_AUDIENCE } from '../../common/security/token-keys';
import { isTakeawayQrToken } from '../../common/security/takeaway-qr.util';

export interface BackendExceptionCaptureInput {
  statusCode: number;
  errorCode?: string | null;
  prismaCode?: string | null;
  errorName?: string | null;
  errorMessage: string;
  stackTrace?: string | null;
  method: string;
  rawPath: string;
  routePath?: string | null;
  handler: string;
  params?: unknown;
  query?: unknown;
  body?: unknown;
  requestId?: string | null;
  clientIp?: string | null;
  userAgent?: string | null;
  hasAuthOrQrMarker: boolean;
  actorUser?: AuthPrincipal;
  /** In-memory only for unmatched/pre-guard system account detection; never persisted or logged. */
  authorizationHeader?: string | null;
}

export interface ClientErrorActorContext {
  actorType: 'STAFF' | 'QR_GUEST' | 'ANONYMOUS';
  actorUserId?: number | null;
  actorUsername?: string | null;
  actorRole?: string | null;
  isSystemAccount?: boolean;
  clientIp?: string | null;
  userAgent?: string | null;
}

interface PersistErrorJob {
  eventId: string;
  issueFingerprint: string;
  source: 'API' | 'WEB_STAFF' | 'WEB_QR' | 'PROCESS';
  severity: 'FATAL' | 'ERROR' | 'WARNING';
  statusCode: number | null;
  errorCode: string | null;
  prismaCode: string | null;
  errorName: string | null;
  errorMessage: string;
  stackTrace: string | null;
  componentStack: string | null;
  method: string | null;
  path: string;
  route: string;
  handler: string | null;
  title: string;
  requestContext: Prisma.InputJsonValue | null;
  breadcrumbs: Prisma.InputJsonValue | null;
  actorType: 'STAFF' | 'QR_GUEST' | 'ANONYMOUS' | 'SYSTEM';
  actorUserId: number | null;
  actorUsername: string | null;
  actorRole: string | null;
  qrTableName: string | null;
  qrTokenForLookup?: string | null;
  /** In-memory only for unmatched/pre-guard system account detection; never persisted or logged. */
  authorizationHeader?: string | null;
  actorKey: string | null;
  actorSummary: string;
  clientIp: string | null;
  userAgent: string | null;
  browser: string | null;
  deviceType: string | null;
  buildVersion: string | null;
  pageUrl: string | null;
  requestId: string | null;
}

const MAX_QUEUE_SIZE = 150;
const DB_CIRCUIT_COOLDOWN_MS = 30_000;
const RATE_LIMIT_429_THROTTLE_MS = 60_000;
const MAX_EVENTS_PER_ISSUE = 30;
const MAX_ACTOR_KEYS_TRACKED = 100;
const RETENTION_DAYS = 30;
const RETENTION_INTERVAL_MS = 12 * 60 * 60 * 1000;
const STAFF_NOTE_WINDOW_MS = 30 * 60 * 1000;

@Injectable()
export class ErrorTrackingService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ErrorTrackingService.name);
  private readonly queue: PersistErrorJob[] = [];
  private readonly throttle429Map = new Map<string, number>();
  private isProcessingQueue = false;
  private activeDrainPromise: Promise<void> | null = null;
  private dbCircuitOpenUntil = 0;
  private droppedCount = 0;
  private retentionTimer: ReturnType<typeof setInterval> | null = null;
  private isReportingFatal = false;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Optional() @Inject(TelegramAlertService) private readonly telegramAlert?: TelegramAlertService,
    @Optional() @Inject(JwtService) private readonly jwtService?: JwtService,
  ) {}

  onModuleInit(): void {
    if (process.env.NODE_ENV === 'test') {
      return;
    }
    this.retentionTimer = setInterval(() => {
      void this.pruneOldErrors();
    }, RETENTION_INTERVAL_MS);
    this.retentionTimer.unref();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.retentionTimer) {
      clearInterval(this.retentionTimer);
      this.retentionTimer = null;
    }
    await this.waitForQueueDrain(2000);
  }

  getQueueDepth(): number {
    return this.queue.length;
  }

  getDroppedCount(): number {
    return this.droppedCount;
  }

  isDbCircuitOpen(now = Date.now()): boolean {
    return now < this.dbCircuitOpenUntil;
  }

  captureBackendException(input: BackendExceptionCaptureInput): void {
    if (input.actorUser?.isSystemAccount || isSystemAccountRequest()) {
      return;
    }

    if (
      input.statusCode === 401 &&
      !shouldCaptureUnauthorized(input.errorCode ?? null, input.errorMessage)
    ) {
      return;
    }

    const cleanPath = (input.rawPath.split('?')[0] ?? '').trim() || '/';
    if (cleanPath.startsWith('/api/v1/telemetry/')) {
      return;
    }

    if (input.statusCode === 404 && isNoiseBotScan404(cleanPath, input.hasAuthOrQrMarker)) {
      return;
    }

    if (
      input.statusCode === 404 &&
      !input.hasAuthOrQrMarker &&
      typeof input.userAgent === 'string' &&
      /^curl\//i.test(input.userAgent.trim())
    ) {
      return;
    }

    const isTtsUpstreamUnavailable =
      input.errorCode === 'TTS_UPSTREAM_UNAVAILABLE' ||
      (input.statusCode === 503 && cleanPath === '/api/v1/public/tts');

    if (input.statusCode >= 500 && !isTtsUpstreamUnavailable) {
      this.telegramAlert?.increment5xxWindowCount();
    }

    const routeForGrouping = input.routePath && input.routePath !== '(unmatched)'
      ? input.routePath
      : `/${normalizeForFingerprint(cleanPath).replace(/^\/+/, '')}`;

    if (input.statusCode === 429 && !this.allow429Enqueue(routeForGrouping)) {
      return;
    }

    const safeMessage = scrubErrorSecrets(input.errorMessage || `HTTP ${input.statusCode}`).slice(0, 1500);
    const normalizedMsg = normalizeForFingerprint(safeMessage);
    const fingerprint =
      input.statusCode === 401 && input.errorCode === 'AUTH_SESSION_REVOKED'
        ? this.computeFingerprint([
            'API',
            '401',
            'AUTH_SESSION_REVOKED',
            cleanPath.includes('/auth/refresh') ? 'refresh' : 'protected-api',
          ])
        : this.computeFingerprint([
            'API',
            String(input.statusCode),
            routeForGrouping,
            input.errorCode ?? '',
            input.prismaCode ?? '',
            normalizedMsg,
          ]);

    const redactedPath = redactSensitiveUrl(input.rawPath).slice(0, 512);
    const requestContext = isSensitiveBodyRoute(cleanPath)
      ? {
          params: sanitizeErrorPayload(input.params),
          query: sanitizeErrorPayload(input.query),
          body: '[OMITTED_SENSITIVE_ROUTE]',
        }
      : {
          params: sanitizeErrorPayload(input.params),
          query: sanitizeErrorPayload(input.query),
          body: sanitizeErrorPayload(input.body),
        };

    const attemptedUsername = !input.actorUser && cleanPath.startsWith('/api/v1/auth/')
      ? extractAttemptedUsername(input.body)
      : null;
    const qrTokenForLookup = extractQrTokenForLookup(cleanPath, input);

    const actorType = input.actorUser ? 'STAFF' : 'ANONYMOUS';
    const actorUsername = input.actorUser?.username ?? attemptedUsername;
    const actorSummary = input.actorUser
      ? `${input.actorUser.username}${input.actorUser.isSuperAdmin ? ' (Super Admin)' : ''}`
      : attemptedUsername
        ? `Tài khoản "${attemptedUsername}"${input.clientIp ? ` · IP ${input.clientIp}` : ''}`
        : input.clientIp
          ? `Khách / IP ${input.clientIp}`
          : 'Ẩn danh';

    const severity: 'ERROR' | 'WARNING' =
      input.statusCode >= 500 && !isTtsUpstreamUnavailable ? 'ERROR' : 'WARNING';
    const title = `${input.method.toUpperCase()} ${routeForGrouping}`.slice(0, 300);

    this.enqueueJob({
      eventId: randomUUID(),
      issueFingerprint: fingerprint,
      source: 'API',
      severity,
      statusCode: input.statusCode,
      errorCode: input.errorCode?.slice(0, 64) ?? null,
      prismaCode: input.prismaCode?.slice(0, 32) ?? null,
      errorName: input.errorName?.slice(0, 128) ?? null,
      errorMessage: safeMessage,
      stackTrace: sanitizeStackTrace(input.stackTrace),
      componentStack: null,
      method: input.method.toUpperCase().slice(0, 16),
      path: redactedPath,
      route: routeForGrouping.slice(0, 255),
      handler: input.handler.slice(0, 128),
      title,
      requestContext: requestContext as Prisma.InputJsonValue,
      breadcrumbs: null,
      actorType,
      actorUserId: input.actorUser?.id ?? null,
      actorUsername,
      actorRole: input.actorUser?.isSuperAdmin ? 'Super Admin' : null,
      qrTableName: null,
      qrTokenForLookup,
      authorizationHeader: input.authorizationHeader ?? null,
      actorKey: input.actorUser
        ? `staff:${input.actorUser.id}`
        : attemptedUsername
          ? `auth:${attemptedUsername}`
          : input.clientIp
            ? `ip:${input.clientIp}`
            : null,
      actorSummary,
      clientIp: input.clientIp?.slice(0, 64) ?? null,
      userAgent: input.userAgent?.slice(0, 512) ?? null,
      browser: extractBrowserLabel(input.userAgent),
      deviceType: null,
      buildVersion: null,
      pageUrl: null,
      requestId: input.requestId?.slice(0, 64) ?? null,
    });
  }

  /** Captures non-HTTP internal subsystem failures (Web Push, Gemini pool exhausted, etc.). */
  captureInternalSubsystemError(input: {
    errorCode: string;
    errorName?: string;
    errorMessage: string;
    route: string;
    handler: string;
    severity?: 'ERROR' | 'WARNING';
    actorSummary?: string;
    fingerprintKey?: string;
    requestContext?: Record<string, unknown> | null;
  }): void {
    if (isSystemAccountRequest()) {
      return;
    }

    const safeMessage = scrubErrorSecrets(input.errorMessage || input.errorCode).slice(0, 1500);
    const normalizedMsg = normalizeForFingerprint(safeMessage);
    const customFingerprintKey = input.fingerprintKey?.trim();
    const fingerprint = this.computeFingerprint([
      'API',
      input.errorCode,
      input.route,
      customFingerprintKey || normalizedMsg,
    ]);
    const sanitizedContext = input.requestContext
      ? (sanitizeErrorPayload(input.requestContext) as Prisma.InputJsonValue)
      : null;

    this.enqueueJob({
      eventId: randomUUID(),
      issueFingerprint: fingerprint,
      source: 'API',
      severity: input.severity ?? 'ERROR',
      statusCode: null,
      errorCode: input.errorCode.slice(0, 64),
      prismaCode: null,
      errorName: (input.errorName ?? input.errorCode).slice(0, 128),
      errorMessage: safeMessage,
      stackTrace: null,
      componentStack: null,
      method: 'INTERNAL',
      path: input.route.slice(0, 512),
      route: input.route.slice(0, 255),
      handler: input.handler.slice(0, 128),
      title: `[${input.errorCode}] ${input.route}`.slice(0, 300),
      requestContext: sanitizedContext,
      breadcrumbs: null,
      actorType: 'SYSTEM',
      actorUserId: null,
      actorUsername: null,
      actorRole: null,
      qrTableName: null,
      actorKey: `subsystem:${input.errorCode}`,
      actorSummary: input.actorSummary ?? 'Hệ thống Backend',
      clientIp: null,
      userAgent: null,
      browser: null,
      deviceType: null,
      buildVersion: null,
      pageUrl: null,
      requestId: null,
    });
  }

  async captureFatalProcessError(
    kind: 'uncaughtException' | 'unhandledRejection',
    error: unknown,
  ): Promise<void> {
    if (this.isReportingFatal) {
      return;
    }
    this.isReportingFatal = true;
    try {
      const errorName = error instanceof Error ? error.name : kind;
      const rawMsg =
        error instanceof Error
          ? error.message
          : typeof error === 'string'
            ? error
            : 'Lỗi tiến trình Node.js không xác định';
      const safeMessage = scrubErrorSecrets(rawMsg).slice(0, 1500);
      const rawStack = error instanceof Error ? error.stack : undefined;
      const stackTrace = sanitizeStackTrace(rawStack);
      const fingerprint = this.computeFingerprint([
        'PROCESS',
        kind,
        errorName,
        normalizeForFingerprint(safeMessage),
      ]);

      const job: PersistErrorJob = {
        eventId: randomUUID(),
        issueFingerprint: fingerprint,
        source: 'PROCESS',
        severity: 'FATAL',
        statusCode: 500,
        errorCode: kind.toUpperCase(),
        prismaCode: null,
        errorName: errorName.slice(0, 128),
        errorMessage: safeMessage,
        stackTrace,
        componentStack: null,
        method: null,
        path: `process://${kind}`,
        route: `process://${kind}`,
        handler: kind,
        title: `PROCESS ${kind}: ${errorName}`.slice(0, 300),
        requestContext: null,
        breadcrumbs: null,
        actorType: 'SYSTEM',
        actorUserId: null,
        actorUsername: null,
        actorRole: null,
        qrTableName: null,
        actorKey: 'system:process',
        actorSummary: 'Hệ thống Node.js',
        clientIp: null,
        userAgent: null,
        browser: null,
        deviceType: null,
        buildVersion: null,
        pageUrl: null,
        requestId: null,
      };

      await Promise.race([
        this.persistAndNotify(job),
        new Promise<void>((resolve) => setTimeout(resolve, 2000)),
      ]);
    } finally {
      this.isReportingFatal = false;
    }
  }

  captureClientError(
    payload: ReportClientErrorRequest,
    actor: ClientErrorActorContext,
  ): ReportClientErrorResponse {
    if (actor.isSystemAccount || isSystemAccountRequest()) {
      return { accepted: false };
    }

    const cleanPageUrl = redactSensitiveUrl(payload.pageUrl).split('?')[0]?.slice(0, 512) || '/';
    if (cleanPageUrl.startsWith('/api/v1/telemetry/')) {
      return { accepted: false };
    }
    if (
      isIgnorableClientNoiseError({
        message: payload.errorMessage,
        stackTrace: payload.stackTrace,
      })
    ) {
      return { accepted: false };
    }

    const isQrRoute = cleanPageUrl.startsWith('/qr/') || cleanPageUrl.startsWith('/q/') || cleanPageUrl === '/qr';
    const source: 'WEB_STAFF' | 'WEB_QR' =
      actor.actorType === 'QR_GUEST' || (actor.actorType !== 'STAFF' && isQrRoute)
        ? 'WEB_QR'
        : 'WEB_STAFF';

    const routeForGrouping = `/${normalizeForFingerprint(cleanPageUrl).replace(/^\/+/, '')}`;
    const safeMessage = scrubErrorSecrets(payload.errorMessage).slice(0, 1000);
    const normalizedMsg = normalizeForFingerprint(safeMessage);
    const effectiveErrorCode = (payload.errorCode ?? payload.kind).slice(0, 64);
    const isNetworkError = effectiveErrorCode === 'NETWORK_ERROR' || payload.kind === 'NETWORK_ERROR';
    const isSocketDisconnect =
      effectiveErrorCode === 'POS_SOCKET_DISCONNECTED' ||
      (payload.kind === 'REALTIME_ERROR' && /socket/i.test(safeMessage));
    const isWriteNetworkOp =
      isNetworkError &&
      /^(POST|PUT|PATCH|DELETE)\s+/i.test(safeMessage) &&
      !/\/api\/v1\/auth\/session\/activity/i.test(safeMessage);

    const fingerprint = isNetworkError
      ? this.computeFingerprint([
          'CLIENT_NET',
          source,
          String(payload.statusCode ?? ''),
          isWriteNetworkOp ? 'write' : 'read',
        ])
      : isSocketDisconnect
        ? this.computeFingerprint(['CLIENT_SOCKET', source, 'POS_SOCKET_DISCONNECTED'])
        : this.computeFingerprint([
            source,
            payload.kind,
            String(payload.statusCode ?? ''),
            routeForGrouping,
            payload.errorCode ?? '',
            normalizedMsg,
          ]);

    const issueTitle = isNetworkError
      ? `[NETWORK_ERROR] ${source === 'WEB_QR' ? 'Khách QR' : isWriteNetworkOp ? 'Thao tác ghi POS' : 'Đọc dữ liệu POS'}`
      : isSocketDisconnect
        ? `[POS_SOCKET_DISCONNECTED] ${source === 'WEB_QR' ? 'Khách QR' : 'Realtime POS'}`
        : `[${payload.kind}] ${routeForGrouping}`.slice(0, 300);

    const scrubbedBreadcrumbs = (payload.breadcrumbs ?? []).slice(-15).map((item) => ({
      at: item.at.slice(0, 40),
      type: item.type,
      label: scrubErrorSecrets(item.label).slice(0, 240),
      ...(item.meta ? { meta: scrubErrorSecrets(item.meta).slice(0, 160) } : {}),
    }));

    const severity: 'ERROR' | 'WARNING' =
      payload.kind === 'RUNTIME_CRASH' ||
      payload.kind === 'CHUNK_LOAD_ERROR' ||
      payload.kind === 'UNHANDLED_REJECTION' ||
      payload.kind === 'GATEWAY_ERROR' ||
      (payload.statusCode !== undefined && payload.statusCode >= 500)
        ? 'ERROR'
        : 'WARNING';

    const eventId = randomUUID();
    const actorSummary =
      actor.actorType === 'STAFF' && actor.actorUsername
        ? `${actor.actorUsername}${actor.actorRole ? ` (${actor.actorRole})` : ''}`
        : payload.qrTableName
          ? `Khách QR (${payload.qrTableName})`
          : source === 'WEB_QR'
            ? 'Khách QR'
            : 'Người dùng Web';

    const actorKey =
      actor.actorUserId
        ? `staff:${actor.actorUserId}`
        : payload.qrTableName
          ? `qr:${payload.qrTableName}`
          : actor.clientIp
            ? `ip:${actor.clientIp}`
            : null;

    this.enqueueJob({
      eventId,
      issueFingerprint: fingerprint,
      source,
      severity,
      statusCode: payload.statusCode ?? null,
      errorCode: (payload.errorCode ?? payload.kind).slice(0, 64),
      prismaCode: null,
      errorName: payload.errorName?.slice(0, 128) ?? payload.kind,
      errorMessage: safeMessage,
      stackTrace: sanitizeStackTrace(payload.stackTrace),
      componentStack: sanitizeStackTrace(payload.componentStack, 20, 2500),
      method: 'CLIENT',
      path: cleanPageUrl,
      route: routeForGrouping.slice(0, 255),
      handler: payload.kind,
      title: issueTitle,
      requestContext: null,
      breadcrumbs: scrubbedBreadcrumbs as Prisma.InputJsonValue,
      actorType: source === 'WEB_QR' && actor.actorType !== 'STAFF' ? 'QR_GUEST' : actor.actorType,
      actorUserId: actor.actorUserId ?? null,
      actorUsername: actor.actorUsername ?? null,
      actorRole: actor.actorRole ?? null,
      qrTableName: payload.qrTableName?.slice(0, 64) ?? null,
      actorKey,
      actorSummary,
      clientIp: actor.clientIp?.slice(0, 64) ?? null,
      userAgent: actor.userAgent?.slice(0, 512) ?? null,
      browser: payload.browser?.slice(0, 64) ?? extractBrowserLabel(actor.userAgent),
      deviceType: payload.deviceType?.slice(0, 32) ?? null,
      buildVersion: payload.buildVersion?.slice(0, 128) ?? null,
      pageUrl: cleanPageUrl,
      requestId: payload.requestId ?? null,
    });

    return { accepted: true, eventId };
  }

  async attachStaffNote(
    input: SubmitErrorNoteRequest,
    user: AuthPrincipal,
  ): Promise<SubmitErrorNoteResponse> {
    if (this.isProcessingQueue || this.hasQueuedMatch(input.eventId, input.requestId)) {
      await this.waitForQueueDrain(1500);
    }

    const event = await this.prisma.errorEvent.findFirst({
      where: input.eventId
        ? { id: input.eventId }
        : { requestId: input.requestId },
      orderBy: { occurredAt: 'desc' },
      include: { issue: true },
    });

    if (!event) {
      throw new NotFoundException('Không tìm thấy bản ghi sự cố để gắn ghi chú');
    }

    if (event.actorUserId !== null && event.actorUserId !== user.id && !user.isSuperAdmin) {
      throw new ForbiddenException('Bạn không có quyền thêm ghi chú cho sự cố của tài khoản khác');
    }

    if (Date.now() - event.occurredAt.getTime() > STAFF_NOTE_WINDOW_MS && !user.isSuperAdmin) {
      throw new ConflictException('Đã quá thời gian 30 phút để bổ sung ghi chú cho sự cố này');
    }

    if (event.userNote !== null) {
      throw new ConflictException('Sự cố này đã có ghi chú bổ sung từ nhân viên');
    }

    const noteAt = new Date();
    const updated = await this.prisma.errorEvent.update({
      where: { id: event.id },
      data: {
        userNote: input.note,
        userNoteAt: noteAt,
        userNoteBy: user.username,
      },
    });

    if (!user.isSystemAccount) {
      void this.telegramAlert?.sendTrackedErrorAlert({
        alertType: 'STAFF_NOTE',
        fingerprint: event.issue.fingerprint,
        issueId: event.issueId,
        eventId: event.id,
        source: event.issue.source as 'API' | 'WEB_STAFF' | 'WEB_QR' | 'PROCESS',
        severity: event.issue.severity as 'FATAL' | 'ERROR' | 'WARNING',
        statusCode: event.statusCode,
        errorCode: event.errorCode,
        prismaCode: event.prismaCode,
        method: event.method,
        route: event.issue.route,
        handler: event.handler,
        errorMessage: event.errorMessage,
        actorSummary: `${user.username}${user.isSuperAdmin ? ' (Super Admin)' : ''}`,
        requestId: event.requestId,
        occurrenceCount: event.issue.occurrenceCount,
        affectedActorCount: event.issue.affectedActorCount,
        staffNote: input.note,
        staffNoteBy: user.username,
      });
    }

    return {
      eventId: updated.id,
      issueId: updated.issueId,
      userNote: updated.userNote ?? input.note,
      userNoteAt: (updated.userNoteAt ?? noteAt).toISOString(),
      userNoteBy: updated.userNoteBy ?? user.username,
    };
  }

  async listIssues(query: ListSystemErrorsQuery): Promise<SystemErrorListResponse> {
    const where: Prisma.ErrorIssueWhereInput = {
      ...(query.status !== 'ALL' ? { status: query.status } : {}),
      ...(query.source !== 'ALL' ? { source: query.source } : {}),
      ...(query.severity !== 'ALL' ? { severity: query.severity } : {}),
      ...(query.keyword
        ? {
            OR: [
              { title: { contains: query.keyword, mode: 'insensitive' } },
              { route: { contains: query.keyword, mode: 'insensitive' } },
              { sampleMessage: { contains: query.keyword, mode: 'insensitive' } },
              { errorCode: { contains: query.keyword, mode: 'insensitive' } },
              {
                events: {
                  some: {
                    OR: [
                      { requestId: { contains: query.keyword, mode: 'insensitive' } },
                      { actorUsername: { contains: query.keyword, mode: 'insensitive' } },
                      { qrTableName: { contains: query.keyword, mode: 'insensitive' } },
                    ],
                  },
                },
              },
            ],
          }
        : {}),
    };

    const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const skip = (query.page - 1) * query.limit;

    const categoryFilter = query.category ?? 'ALL';
    const [openCount, criticalOpenCount, eventsLast24h, resolvedCount] = await Promise.all([
      this.prisma.errorIssue.count({ where: { status: 'OPEN' } }),
      this.prisma.errorIssue.count({ where: { status: 'OPEN', severity: { in: ['FATAL', 'ERROR'] } } }),
      this.prisma.errorEvent.count({ where: { occurredAt: { gte: since24h } } }),
      this.prisma.errorIssue.count({ where: { status: 'RESOLVED' } }),
    ]);

    if (categoryFilter !== 'ALL') {
      const candidates = await this.prisma.errorIssue.findMany({
        where,
        orderBy: { lastSeenAt: 'desc' },
        include: {
          events: {
            where: { userNote: { not: null } },
            take: 1,
            select: { id: true },
          },
        },
      });
      const matched = candidates.filter((item) => {
        if (categoryFilter === 'ACTIONABLE') {
          const explained = explainSystemErrorPlainVi({
            source: item.source,
            route: item.route,
            errorCode: item.errorCode,
            statusCode: item.statusCode,
            errorMessage: item.sampleMessage,
          });
          return explained.actionTier !== 'NOISE_NETWORK' || item.severity !== 'WARNING';
        }
        return (
          classifySystemErrorCategory({
            source: item.source,
            route: item.route,
            errorCode: item.errorCode,
            statusCode: item.statusCode,
          }) === categoryFilter
        );
      });
      const paged = matched.slice(skip, skip + query.limit);
      return {
        items: paged.map((item) => mapIssueSummary(item, item.events.length > 0)),
        total: matched.length,
        page: query.page,
        limit: query.limit,
        stats: {
          openCount,
          criticalOpenCount,
          eventsLast24h,
          resolvedCount,
        },
      };
    }

    const [items, total] = await Promise.all([
      this.prisma.errorIssue.findMany({
        where,
        orderBy: { lastSeenAt: 'desc' },
        skip,
        take: query.limit,
        include: {
          events: {
            where: { userNote: { not: null } },
            take: 1,
            select: { id: true },
          },
        },
      }),
      this.prisma.errorIssue.count({ where }),
    ]);

    return {
      items: items.map((item) => mapIssueSummary(item, item.events.length > 0)),
      total,
      page: query.page,
      limit: query.limit,
      stats: {
        openCount,
        criticalOpenCount,
        eventsLast24h,
        resolvedCount,
      },
    };
  }

  async getIssueDetail(issueId: string, selectedEventId?: string): Promise<SystemErrorIssueDetailResponse> {
    const issue = await this.prisma.errorIssue.findUnique({
      where: { id: issueId },
      include: {
        events: {
          orderBy: { occurredAt: 'desc' },
          take: MAX_EVENTS_PER_ISSUE,
        },
      },
    });

    if (!issue || issue.events.length === 0) {
      throw new NotFoundException('Không tìm thấy nhóm sự cố hệ thống');
    }

    const selected =
      (selectedEventId ? issue.events.find((e) => e.id === selectedEventId) : undefined) ??
      issue.events[0]!;

    return {
      issue: mapIssueSummary(issue, issue.events.some((e) => e.userNote !== null)),
      selectedEvent: mapEventDetail(selected),
      recentEvents: issue.events.map((e) => ({
        id: e.id,
        requestId: e.requestId,
        occurredAt: e.occurredAt.toISOString(),
        actorType: e.actorType as 'STAFF' | 'QR_GUEST' | 'ANONYMOUS' | 'SYSTEM',
        actorUsername: e.actorUsername,
        actorRole: e.actorRole,
        qrTableName: e.qrTableName,
        hasUserNote: e.userNote !== null,
      })),
    };
  }

  async getEventDetail(eventId: string): Promise<SystemErrorIssueDetailResponse> {
    const event = await this.prisma.errorEvent.findUnique({
      where: { id: eventId },
      select: { issueId: true },
    });
    if (!event) {
      throw new NotFoundException('Không tìm thấy bản ghi sự cố');
    }
    return this.getIssueDetail(event.issueId, eventId);
  }

  async updateIssueStatus(
    issueId: string,
    dto: UpdateSystemErrorStatusRequest,
    actorUserId: number,
  ): Promise<SystemErrorIssueSummary> {
    const existing = await this.prisma.errorIssue.findUnique({
      where: { id: issueId },
      include: {
        events: {
          where: { userNote: { not: null } },
          take: 1,
          select: { id: true },
        },
      },
    });
    if (!existing) {
      throw new NotFoundException('Không tìm thấy nhóm sự cố hệ thống');
    }

    const updated = await this.prisma.errorIssue.update({
      where: { id: issueId },
      data: {
        status: dto.status,
        resolvedAt: dto.status === 'OPEN' ? null : new Date(),
        resolvedById: dto.status === 'OPEN' ? null : actorUserId,
        resolvedNote: dto.status === 'OPEN' ? null : (dto.resolvedNote?.trim() || null),
      },
    });

    return mapIssueSummary(updated, existing.events.length > 0);
  }

  async bulkUpdateIssueStatus(
    dto: BulkUpdateSystemErrorStatusRequest,
    actorUserId: number,
  ): Promise<BulkUpdateSystemErrorStatusResponse> {
    const uniqueIds = Array.from(new Set(dto.issueIds));
    const result = await this.prisma.errorIssue.updateMany({
      where: { id: { in: uniqueIds } },
      data: {
        status: dto.status,
        resolvedAt: dto.status === 'OPEN' ? null : new Date(),
        resolvedById: dto.status === 'OPEN' ? null : actorUserId,
        resolvedNote: dto.status === 'OPEN' ? null : (dto.resolvedNote?.trim() || null),
      },
    });
    return {
      updatedCount: result.count,
      status: dto.status,
    };
  }

  async pruneOldErrors(): Promise<{ deletedEvents: number; deletedIssues: number }> {
    const cutoff = new Date(Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000);
    let deletedEvents = 0;

    try {
      for (let batch = 0; batch < 10; batch += 1) {
        const oldEvents = await this.prisma.errorEvent.findMany({
          where: { occurredAt: { lt: cutoff } },
          select: { id: true },
          take: 500,
        });
        if (oldEvents.length === 0) break;
        const result = await this.prisma.errorEvent.deleteMany({
          where: { id: { in: oldEvents.map((e) => e.id) } },
        });
        deletedEvents += result.count;
        if (oldEvents.length < 500) break;
      }

      const deletedIssueRes = await this.prisma.errorIssue.deleteMany({
        where: {
          OR: [
            { status: { in: ['RESOLVED', 'IGNORED'] }, lastSeenAt: { lt: cutoff } },
            { events: { none: {} }, lastSeenAt: { lt: cutoff } },
          ],
        },
      });
      return { deletedEvents, deletedIssues: deletedIssueRes.count };
    } catch (error) {
      this.logger.warn(`Retention cleanup skipped: ${error instanceof Error ? error.message : String(error)}`);
      return { deletedEvents, deletedIssues: 0 };
    }
  }

  async waitForQueueDrain(timeoutMs = 2000): Promise<void> {
    if (!this.isProcessingQueue && this.queue.length === 0) return;
    const start = Date.now();
    while ((this.isProcessingQueue || this.queue.length > 0) && Date.now() - start < timeoutMs) {
      if (this.activeDrainPromise) {
        await Promise.race([
          this.activeDrainPromise,
          new Promise<void>((resolve) => setTimeout(resolve, 100)),
        ]);
      } else {
        await new Promise<void>((resolve) => setTimeout(resolve, 25));
      }
    }
  }

  private enqueueJob(job: PersistErrorJob): void {
    if (this.queue.length >= MAX_QUEUE_SIZE) {
      this.droppedCount += 1;
      return;
    }
    this.queue.push(job);
    if (!this.isProcessingQueue) {
      this.activeDrainPromise = this.processQueue();
    }
  }

  private hasQueuedMatch(eventId?: string, requestId?: string): boolean {
    return this.queue.some(
      (job) =>
        (eventId !== undefined && job.eventId === eventId) ||
        (requestId !== undefined && job.requestId === requestId),
    );
  }

  private allow429Enqueue(route: string): boolean {
    const now = Date.now();
    if (this.throttle429Map.size > 500) {
      for (const [k, ts] of this.throttle429Map.entries()) {
        if (now - ts >= RATE_LIMIT_429_THROTTLE_MS) {
          this.throttle429Map.delete(k);
        }
      }
    }
    const lastTs = this.throttle429Map.get(route);
    if (lastTs !== undefined && now - lastTs < RATE_LIMIT_429_THROTTLE_MS) {
      return false;
    }
    this.throttle429Map.set(route, now);
    return true;
  }

  private async processQueue(): Promise<void> {
    this.isProcessingQueue = true;
    try {
      while (this.queue.length > 0) {
        const job = this.queue.shift();
        if (!job) continue;
        await this.persistAndNotify(job);
      }
    } finally {
      this.isProcessingQueue = false;
      this.activeDrainPromise = null;
    }
  }

  private async persistAndNotify(job: PersistErrorJob): Promise<void> {
    if (this.shouldCheckSystemAccountJob(job) && (await this.isSystemAccountJob(job))) {
      return;
    }

    const now = Date.now();
    if (this.isDbCircuitOpen(now)) {
      await this.dispatchAlertSafely(job, {
        alertType: 'NEW',
        occurrenceCount: 1,
        affectedActorCount: 1,
        dbDegraded: true,
      });
      return;
    }

    try {
      if (!job.qrTableName && job.qrTokenForLookup) {
        await this.enrichQrTableContext(job);
      }
      const outcome = await this.persistJobToDatabase(job);
      if (outcome.issueStatus === 'IGNORED') {
        return;
      }
      await this.dispatchAlertSafely(job, {
        alertType: outcome.wasReopened ? 'REOPENED' : outcome.isNewIssue ? 'NEW' : 'REPEAT',
        issueId: outcome.issueId,
        occurrenceCount: outcome.occurrenceCount,
        affectedActorCount: outcome.affectedActorCount,
        dbDegraded: false,
      });
    } catch (error) {
      this.dbCircuitOpenUntil = Date.now() + DB_CIRCUIT_COOLDOWN_MS;
      const msg = error instanceof Error ? error.message : String(error);
      this.logger.warn(`ErrorTracking DB write failed (circuit open 30s): ${msg}`);
      await this.dispatchAlertSafely(job, {
        alertType: 'NEW',
        occurrenceCount: 1,
        affectedActorCount: 1,
        dbDegraded: true,
      });
    }
  }

  private async persistJobToDatabase(job: PersistErrorJob): Promise<{
    issueId: string;
    issueStatus: string;
    isNewIssue: boolean;
    wasReopened: boolean;
    occurrenceCount: number;
    affectedActorCount: number;
  }> {
    const nowDate = new Date();
    const existing = await this.prisma.errorIssue.findUnique({
      where: { fingerprint: job.issueFingerprint },
    });

    if (!existing) {
      const initialActorKeys = job.actorKey ? [job.actorKey] : [];
      const created = await this.prisma.errorIssue.create({
        data: {
          fingerprint: job.issueFingerprint,
          source: job.source,
          severity: job.severity,
          status: 'OPEN',
          statusCode: job.statusCode,
          errorCode: job.errorCode,
          method: job.method,
          route: job.route,
          handler: job.handler,
          title: job.title,
          sampleMessage: job.errorMessage,
          occurrenceCount: 1,
          affectedActorCount: Math.max(1, initialActorKeys.length),
          affectedActorKeys: initialActorKeys,
          firstSeenAt: nowDate,
          lastSeenAt: nowDate,
          lastEventId: job.eventId,
        },
      });

      await this.createEventRecord(created.id, job, nowDate);
      return {
        issueId: created.id,
        issueStatus: 'OPEN',
        isNewIssue: true,
        wasReopened: false,
        occurrenceCount: 1,
        affectedActorCount: created.affectedActorCount,
      };
    }

    const existingKeys = Array.isArray(existing.affectedActorKeys)
      ? existing.affectedActorKeys.filter((k): k is string => typeof k === 'string')
      : [];
    let nextKeys = existingKeys;
    let nextAffectedCount = existing.affectedActorCount;
    if (job.actorKey && !existingKeys.includes(job.actorKey)) {
      nextKeys = [...existingKeys, job.actorKey].slice(-MAX_ACTOR_KEYS_TRACKED);
      nextAffectedCount += 1;
    }

    const wasReopened = existing.status === 'RESOLVED';
    const nextStatus = wasReopened ? 'OPEN' : existing.status;

    const updatedIssue = await this.prisma.errorIssue.update({
      where: { id: existing.id },
      data: {
        status: nextStatus,
        severity: job.severity === 'FATAL' ? 'FATAL' : existing.severity,
        sampleMessage: job.errorMessage,
        occurrenceCount: { increment: 1 },
        affectedActorCount: nextAffectedCount,
        affectedActorKeys: nextKeys,
        lastSeenAt: nowDate,
        lastEventId: job.eventId,
        ...(wasReopened
          ? {
              resolvedAt: null,
              resolvedById: null,
              resolvedNote: null,
            }
          : {}),
      },
    });

    await this.createEventRecord(existing.id, job, nowDate);

    if (updatedIssue.occurrenceCount > MAX_EVENTS_PER_ISSUE && updatedIssue.occurrenceCount % 5 === 0) {
      await this.trimExcessIssueEvents(existing.id);
    }

    return {
      issueId: updatedIssue.id,
      issueStatus: updatedIssue.status,
      isNewIssue: false,
      wasReopened,
      occurrenceCount: updatedIssue.occurrenceCount,
      affectedActorCount: updatedIssue.affectedActorCount,
    };
  }

  private async createEventRecord(issueId: string, job: PersistErrorJob, occurredAt: Date): Promise<void> {
    await this.prisma.errorEvent.create({
      data: {
        id: job.eventId,
        issueId,
        requestId: job.requestId,
        occurredAt,
        statusCode: job.statusCode,
        errorCode: job.errorCode,
        prismaCode: job.prismaCode,
        errorName: job.errorName,
        errorMessage: job.errorMessage,
        stackTrace: job.stackTrace,
        componentStack: job.componentStack,
        method: job.method,
        path: job.path,
        route: job.route,
        handler: job.handler,
        requestContext: job.requestContext ?? undefined,
        breadcrumbs: job.breadcrumbs ?? undefined,
        actorType: job.actorType,
        actorUserId: job.actorUserId,
        actorUsername: job.actorUsername,
        actorRole: job.actorRole,
        qrTableName: job.qrTableName,
        clientIp: job.clientIp,
        userAgent: job.userAgent,
        browser: job.browser,
        deviceType: job.deviceType,
        buildVersion: job.buildVersion,
        pageUrl: job.pageUrl,
      },
    });
  }

  private async trimExcessIssueEvents(issueId: string): Promise<void> {
    const keep = await this.prisma.errorEvent.findMany({
      where: { issueId },
      orderBy: { occurredAt: 'desc' },
      take: MAX_EVENTS_PER_ISSUE,
      select: { id: true },
    });
    if (keep.length < MAX_EVENTS_PER_ISSUE) return;
    await this.prisma.errorEvent.deleteMany({
      where: {
        issueId,
        id: { notIn: keep.map((item) => item.id) },
      },
    });
  }

  private async dispatchAlertSafely(
    job: PersistErrorJob,
    meta: {
      alertType: 'NEW' | 'REOPENED' | 'REPEAT';
      issueId?: string;
      occurrenceCount: number;
      affectedActorCount: number;
      dbDegraded: boolean;
    },
  ): Promise<void> {
    if (!this.telegramAlert) return;
    await this.telegramAlert.sendTrackedErrorAlert({
      alertType: meta.alertType,
      fingerprint: job.issueFingerprint,
      issueId: meta.issueId,
      eventId: meta.dbDegraded ? undefined : job.eventId,
      source: job.source,
      severity: job.severity,
      statusCode: job.statusCode,
      errorCode: job.errorCode,
      prismaCode: job.prismaCode,
      method: job.method,
      route: job.route,
      handler: job.handler,
      errorMessage: job.errorMessage,
      actorSummary: job.actorSummary,
      actorKey: job.actorKey,
      qrTableName: job.qrTableName,
      requestId: job.requestId,
      occurrenceCount: meta.occurrenceCount,
      affectedActorCount: meta.affectedActorCount,
      dbDegraded: meta.dbDegraded,
    });
  }

  private async enrichQrTableContext(job: PersistErrorJob): Promise<void> {
    if (job.qrTableName || !job.qrTokenForLookup) return;
    try {
      const token = job.qrTokenForLookup;
      let resolvedName: string | null = null;
      const diningModel = (this.prisma as unknown as {
        diningTable?: { findFirst?: (args: unknown) => Promise<{ name?: string | null } | null> };
      }).diningTable;
      if (typeof diningModel?.findFirst === 'function') {
        const table = await diningModel.findFirst({
          where: { qrToken: token },
          select: { name: true },
        });
        if (table?.name) {
          resolvedName = table.name;
        }
      }
      if (!resolvedName && (await isTakeawayQrToken(this.prisma, token))) {
        resolvedName = 'Mang về';
      }
      if (resolvedName) {
        job.qrTableName = resolvedName.slice(0, 64);
        job.actorType = 'QR_GUEST';
        job.actorSummary = `Khách QR · ${job.qrTableName}${job.clientIp ? ` (IP ${job.clientIp})` : ''}`;
        job.actorKey = `qr:${job.qrTableName}`;
      }
    } catch {
      // Never block error persistence when table lookup fails
    }
  }

  private shouldCheckSystemAccountJob(job: PersistErrorJob): boolean {
    const isAuthAttempt =
      job.actorType === 'ANONYMOUS' &&
      Boolean(job.actorUsername) &&
      (job.route.startsWith('/api/v1/auth') || job.path.startsWith('/api/v1/auth'));
    const hasBearerHeader =
      !job.actorUserId &&
      Boolean(this.jwtService) &&
      typeof job.authorizationHeader === 'string' &&
      /^Bearer\s+\S+/i.test(job.authorizationHeader.trim());
    return Boolean(job.actorUserId) || isAuthAttempt || hasBearerHeader;
  }

  private async isSystemAccountJob(job: PersistErrorJob): Promise<boolean> {
    if (!this.shouldCheckSystemAccountJob(job)) {
      return false;
    }
    const userModel = (this.prisma as unknown as {
      user?: { findFirst?: (args: unknown) => Promise<{ id: number } | null> };
    }).user;
    if (typeof userModel?.findFirst !== 'function') {
      return false;
    }
    let resolvedUserId = job.actorUserId;
    if (!resolvedUserId && this.jwtService && typeof job.authorizationHeader === 'string') {
      const match = /^Bearer\s+(\S+)$/i.exec(job.authorizationHeader.trim());
      if (match?.[1]) {
        try {
          const payload = await this.jwtService.verifyAsync<{ sub?: unknown; tokenType?: unknown }>(
            match[1],
            { audience: STAFF_ACCESS_AUDIENCE },
          );
          const userId = typeof payload.sub === 'number' ? payload.sub : Number(payload.sub);
          if (payload.tokenType === 'access' && Number.isSafeInteger(userId) && userId >= 1) {
            resolvedUserId = userId;
          }
        } catch {
          // Invalid or expired Bearer token: fall through cleanly without suppressing real errors
        }
      }
    }
    job.authorizationHeader = null;

    const isAuthAttempt =
      job.actorType === 'ANONYMOUS' &&
      Boolean(job.actorUsername) &&
      (job.route.startsWith('/api/v1/auth') || job.path.startsWith('/api/v1/auth'));
    if (!resolvedUserId && !isAuthAttempt) {
      return false;
    }

    try {
      const matched = await userModel.findFirst({
        where: {
          isSystemAccount: true,
          ...(resolvedUserId ? { id: resolvedUserId } : { username: job.actorUsername! }),
        },
        select: { id: true },
      });
      return Boolean(matched);
    } catch {
      return false;
    }
  }

  private computeFingerprint(parts: string[]): string {
    return createHash('sha256').update(parts.join('|')).digest('hex').slice(0, 64);
  }
}

function shouldCaptureUnauthorized(errorCode: string | null, errorMessage: string): boolean {
  if (
    errorCode === 'AUTH_CREDENTIALS_INVALID' ||
    errorCode === 'AUTH_MFA_INVALID' ||
    errorCode === 'AUTH_SESSION_REVOKED' ||
    errorCode === 'AUTH_SESSION_COOKIE_MISMATCH'
  ) {
    return true;
  }
  if (errorCode === 'AUTH_TOKEN_INVALID' && /không hoạt động/i.test(errorMessage)) {
    return true;
  }
  return false;
}

function extractAttemptedUsername(body: unknown): string | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const raw = (body as { username?: unknown }).username;
  if (typeof raw !== 'string') return null;
  const cleaned = scrubErrorSecrets(raw).replace(/[\r\n\t]+/g, ' ').trim();
  return cleaned ? cleaned.slice(0, 64) : null;
}

function extractQrTokenForLookup(cleanPath: string, input: BackendExceptionCaptureInput): string | null {
  const isQrEndpoint =
    cleanPath.startsWith('/api/v1/public/orders/qr') ||
    cleanPath.startsWith('/api/v1/public/menu');
  if (!isQrEndpoint) return null;

  const bodyToken =
    input.body && typeof input.body === 'object' && !Array.isArray(input.body)
      ? (input.body as { qrToken?: unknown }).qrToken
      : undefined;
  const queryToken =
    input.query && typeof input.query === 'object' && !Array.isArray(input.query)
      ? ((input.query as { qrToken?: unknown; token?: unknown }).qrToken ??
        (input.query as { token?: unknown }).token)
      : undefined;
  const paramToken =
    input.params && typeof input.params === 'object' && !Array.isArray(input.params)
      ? (input.params as { token?: unknown }).token
      : undefined;

  const candidate =
    typeof bodyToken === 'string'
      ? bodyToken
      : typeof queryToken === 'string'
        ? queryToken
        : typeof paramToken === 'string'
          ? paramToken
          : null;
  const trimmed = candidate?.trim() ?? '';
  return trimmed ? trimmed.slice(0, 128) : null;
}

function extractBrowserLabel(userAgent?: string | null): string | null {
  if (!userAgent) return null;
  const match = userAgent.match(/(?:Edg|Chrome|Firefox|Safari|Version)\/[\d.]+/);
  return match?.[0]?.slice(0, 64) ?? null;
}

function mapIssueSummary(
  issue: {
    id: string;
    fingerprint: string;
    source: string;
    severity: string;
    status: string;
    statusCode: number | null;
    errorCode: string | null;
    method: string | null;
    route: string;
    handler: string | null;
    title: string;
    sampleMessage: string;
    occurrenceCount: number;
    affectedActorCount: number;
    firstSeenAt: Date;
    lastSeenAt: Date;
    resolvedAt: Date | null;
    resolvedById: number | null;
    resolvedNote: string | null;
    lastEventId: string | null;
  },
  hasStaffNote: boolean,
): SystemErrorIssueSummary {
  return {
    id: issue.id,
    fingerprint: issue.fingerprint,
    source: issue.source as SystemErrorIssueSummary['source'],
    severity: issue.severity as SystemErrorIssueSummary['severity'],
    status: issue.status as SystemErrorIssueSummary['status'],
    statusCode: issue.statusCode,
    errorCode: issue.errorCode,
    method: issue.method,
    route: issue.route,
    handler: issue.handler,
    title: issue.title,
    sampleMessage: issue.sampleMessage,
    occurrenceCount: issue.occurrenceCount,
    affectedActorCount: issue.affectedActorCount,
    firstSeenAt: issue.firstSeenAt.toISOString(),
    lastSeenAt: issue.lastSeenAt.toISOString(),
    resolvedAt: issue.resolvedAt ? issue.resolvedAt.toISOString() : null,
    resolvedById: issue.resolvedById,
    resolvedNote: issue.resolvedNote,
    lastEventId: issue.lastEventId,
    hasStaffNote,
  };
}

function mapEventDetail(event: {
  id: string;
  issueId: string;
  requestId: string | null;
  occurredAt: Date;
  statusCode: number | null;
  errorCode: string | null;
  prismaCode: string | null;
  errorName: string | null;
  errorMessage: string;
  stackTrace: string | null;
  componentStack: string | null;
  method: string | null;
  path: string | null;
  route: string | null;
  handler: string | null;
  requestContext: Prisma.JsonValue | null;
  breadcrumbs: Prisma.JsonValue | null;
  actorType: string;
  actorUserId: number | null;
  actorUsername: string | null;
  actorRole: string | null;
  qrTableName: string | null;
  clientIp: string | null;
  userAgent: string | null;
  browser: string | null;
  deviceType: string | null;
  buildVersion: string | null;
  pageUrl: string | null;
  userNote: string | null;
  userNoteAt: Date | null;
  userNoteBy: string | null;
}): SystemErrorEventDetail {
  const parsedBreadcrumbs = ErrorBreadcrumbSchema.array().safeParse(event.breadcrumbs);
  return {
    id: event.id,
    issueId: event.issueId,
    requestId: event.requestId,
    occurredAt: event.occurredAt.toISOString(),
    statusCode: event.statusCode,
    errorCode: event.errorCode,
    prismaCode: event.prismaCode,
    errorName: event.errorName,
    errorMessage: event.errorMessage,
    stackTrace: event.stackTrace,
    componentStack: event.componentStack,
    method: event.method,
    path: event.path,
    route: event.route,
    handler: event.handler,
    requestContext: event.requestContext ?? null,
    breadcrumbs: parsedBreadcrumbs.success ? parsedBreadcrumbs.data : null,
    actorType: event.actorType as SystemErrorEventDetail['actorType'],
    actorUserId: event.actorUserId,
    actorUsername: event.actorUsername,
    actorRole: event.actorRole,
    qrTableName: event.qrTableName,
    clientIp: event.clientIp,
    userAgent: event.userAgent,
    browser: event.browser,
    deviceType: event.deviceType,
    buildVersion: event.buildVersion,
    pageUrl: event.pageUrl,
    userNote: event.userNote,
    userNoteAt: event.userNoteAt ? event.userNoteAt.toISOString() : null,
    userNoteBy: event.userNoteBy,
  };
}
