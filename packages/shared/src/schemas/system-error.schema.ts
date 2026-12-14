import { z } from 'zod';

export const ErrorSourceSchema = z.enum(['API', 'WEB_STAFF', 'WEB_QR', 'PROCESS']);
export type ErrorSource = z.infer<typeof ErrorSourceSchema>;

export const ErrorSeveritySchema = z.enum(['FATAL', 'ERROR', 'WARNING']);
export type ErrorSeverity = z.infer<typeof ErrorSeveritySchema>;

export const ErrorIssueStatusSchema = z.enum(['OPEN', 'RESOLVED', 'IGNORED']);
export type ErrorIssueStatus = z.infer<typeof ErrorIssueStatusSchema>;

export const ErrorActorTypeSchema = z.enum(['STAFF', 'QR_GUEST', 'ANONYMOUS', 'SYSTEM']);
export type ErrorActorType = z.infer<typeof ErrorActorTypeSchema>;

export const ClientErrorKindSchema = z.enum([
  'RUNTIME_CRASH',
  'ROUTE_ERROR',
  'UNHANDLED_REJECTION',
  'CHUNK_LOAD_ERROR',
  'NETWORK_ERROR',
  'GATEWAY_ERROR',
]);
export type ClientErrorKind = z.infer<typeof ClientErrorKindSchema>;

export const ErrorBreadcrumbSchema = z.object({
  at: z.string().trim().min(1).max(40),
  type: z.enum(['NAV', 'CLICK', 'API', 'SOCKET', 'CONSOLE']),
  label: z.string().trim().min(1).max(240),
  meta: z.string().trim().max(160).optional(),
});
export type ErrorBreadcrumb = z.infer<typeof ErrorBreadcrumbSchema>;

export const ReportClientErrorRequestSchema = z.object({
  kind: ClientErrorKindSchema,
  errorName: z.string().trim().max(128).optional(),
  errorMessage: z.string().trim().min(1).max(1000),
  stackTrace: z.string().max(4000).optional(),
  componentStack: z.string().max(2500).optional(),
  pageUrl: z.string().trim().min(1).max(512),
  statusCode: z.number().int().min(400).max(599).optional(),
  errorCode: z.string().trim().max(64).optional(),
  requestId: z.string().uuid().optional(),
  qrTableName: z.string().trim().max(64).optional(),
  browser: z.string().trim().max(64).optional(),
  deviceType: z.string().trim().max(32).optional(),
  buildVersion: z.string().trim().max(128).optional(),
  breadcrumbs: z.array(ErrorBreadcrumbSchema).max(15).optional(),
});
export type ReportClientErrorRequest = z.infer<typeof ReportClientErrorRequestSchema>;

export const ReportClientErrorResponseSchema = z.object({
  accepted: z.boolean(),
  eventId: z.string().uuid().optional(),
  issueId: z.string().uuid().optional(),
});
export type ReportClientErrorResponse = z.infer<typeof ReportClientErrorResponseSchema>;

export const SubmitErrorNoteRequestSchema = z
  .object({
    eventId: z.string().uuid().optional(),
    requestId: z.string().uuid().optional(),
    note: z.string().trim().min(1, 'Vui lòng nhập nội dung mô tả lỗi').max(500, 'Ghi chú tối đa 500 ký tự'),
  })
  .refine((value) => Boolean(value.eventId || value.requestId), {
    message: 'Thiếu mã sự cố (eventId hoặc requestId)',
    path: ['eventId'],
  });
export type SubmitErrorNoteRequest = z.infer<typeof SubmitErrorNoteRequestSchema>;

export const SubmitErrorNoteResponseSchema = z.object({
  eventId: z.string().uuid(),
  issueId: z.string().uuid(),
  userNote: z.string(),
  userNoteAt: z.string(),
  userNoteBy: z.string(),
});
export type SubmitErrorNoteResponse = z.infer<typeof SubmitErrorNoteResponseSchema>;

export const ListSystemErrorsQuerySchema = z.object({
  status: z.enum(['OPEN', 'RESOLVED', 'IGNORED', 'ALL']).default('OPEN'),
  source: z.enum(['API', 'WEB_STAFF', 'WEB_QR', 'PROCESS', 'ALL']).default('ALL'),
  severity: z.enum(['FATAL', 'ERROR', 'WARNING', 'ALL']).default('ALL'),
  keyword: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type ListSystemErrorsQuery = z.infer<typeof ListSystemErrorsQuerySchema>;

export const SystemErrorStatsSummarySchema = z.object({
  openCount: z.number().int().min(0),
  criticalOpenCount: z.number().int().min(0),
  eventsLast24h: z.number().int().min(0),
  resolvedCount: z.number().int().min(0),
});
export type SystemErrorStatsSummary = z.infer<typeof SystemErrorStatsSummarySchema>;

export const SystemErrorIssueSummarySchema = z.object({
  id: z.string().uuid(),
  fingerprint: z.string(),
  source: ErrorSourceSchema,
  severity: ErrorSeveritySchema,
  status: ErrorIssueStatusSchema,
  statusCode: z.number().int().nullable(),
  errorCode: z.string().nullable(),
  method: z.string().nullable(),
  route: z.string(),
  handler: z.string().nullable(),
  title: z.string(),
  sampleMessage: z.string(),
  occurrenceCount: z.number().int().min(1),
  affectedActorCount: z.number().int().min(0),
  firstSeenAt: z.string(),
  lastSeenAt: z.string(),
  resolvedAt: z.string().nullable(),
  resolvedById: z.number().int().nullable(),
  resolvedNote: z.string().nullable(),
  lastEventId: z.string().uuid().nullable(),
  hasStaffNote: z.boolean(),
});
export type SystemErrorIssueSummary = z.infer<typeof SystemErrorIssueSummarySchema>;

export const SystemErrorEventSummarySchema = z.object({
  id: z.string().uuid(),
  requestId: z.string().nullable(),
  occurredAt: z.string(),
  actorType: ErrorActorTypeSchema,
  actorUsername: z.string().nullable(),
  actorRole: z.string().nullable(),
  qrTableName: z.string().nullable(),
  hasUserNote: z.boolean(),
});
export type SystemErrorEventSummary = z.infer<typeof SystemErrorEventSummarySchema>;

export const SystemErrorEventDetailSchema = z.object({
  id: z.string().uuid(),
  issueId: z.string().uuid(),
  requestId: z.string().nullable(),
  occurredAt: z.string(),
  statusCode: z.number().int().nullable(),
  errorCode: z.string().nullable(),
  prismaCode: z.string().nullable(),
  errorName: z.string().nullable(),
  errorMessage: z.string(),
  stackTrace: z.string().nullable(),
  componentStack: z.string().nullable(),
  method: z.string().nullable(),
  path: z.string().nullable(),
  route: z.string().nullable(),
  handler: z.string().nullable(),
  requestContext: z.unknown().nullable(),
  breadcrumbs: z.array(ErrorBreadcrumbSchema).nullable(),
  actorType: ErrorActorTypeSchema,
  actorUserId: z.number().int().nullable(),
  actorUsername: z.string().nullable(),
  actorRole: z.string().nullable(),
  qrTableName: z.string().nullable(),
  clientIp: z.string().nullable(),
  userAgent: z.string().nullable(),
  browser: z.string().nullable(),
  deviceType: z.string().nullable(),
  buildVersion: z.string().nullable(),
  pageUrl: z.string().nullable(),
  userNote: z.string().nullable(),
  userNoteAt: z.string().nullable(),
  userNoteBy: z.string().nullable(),
});
export type SystemErrorEventDetail = z.infer<typeof SystemErrorEventDetailSchema>;

export const SystemErrorListResponseSchema = z.object({
  items: z.array(SystemErrorIssueSummarySchema),
  total: z.number().int().min(0),
  page: z.number().int().min(1),
  limit: z.number().int().min(1),
  stats: SystemErrorStatsSummarySchema,
});
export type SystemErrorListResponse = z.infer<typeof SystemErrorListResponseSchema>;

export const SystemErrorIssueDetailResponseSchema = z.object({
  issue: SystemErrorIssueSummarySchema,
  selectedEvent: SystemErrorEventDetailSchema,
  recentEvents: z.array(SystemErrorEventSummarySchema),
});
export type SystemErrorIssueDetailResponse = z.infer<typeof SystemErrorIssueDetailResponseSchema>;

export const UpdateSystemErrorStatusRequestSchema = z.object({
  status: ErrorIssueStatusSchema,
  resolvedNote: z.string().trim().max(500).optional(),
});
export type UpdateSystemErrorStatusRequest = z.infer<typeof UpdateSystemErrorStatusRequestSchema>;

const OWN_APP_FRAME_REGEX = /\/(?:assets|src)\//i;

const ALWAYS_IGNORABLE_MESSAGE_MARKERS = [
  'resizeobserver loop',
  'aborterror',
  'the operation was aborted',
  '/api/v1/telemetry/',
] as const;

const EXTENSION_FRAME_PREFIXES = [
  'chrome-extension://',
  'moz-extension://',
  'safari-extension://',
  'safari-web-extension://',
  'edge-extension://',
  'webkit-masked-url://',
] as const;

const THIRD_PARTY_WEBVIEW_MARKERS = [
  'zalojsv2',
  'zalojavascriptinterface',
  'weixinjsbridge',
  'fb_xd_fragment',
  'webkit.messagehandlers',
  '__gcrweb',
  '_autofillcallbackhandler',
  'ucshelljava',
  'instantsearchsdkjsbridgeclearhighlight',
  'mttjsbridge',
  'toutiaojsbridge',
] as const;

/** Filters third-party WebView injections, browser extensions, and benign browser noise unless an own app frame is present. */
export function isIgnorableClientNoiseError(input: {
  message?: string | null;
  stackTrace?: string | null;
  filename?: string | null;
}): boolean {
  const message = (input.message ?? '').trim();
  const stackTrace = (input.stackTrace ?? '').trim();
  const filename = (input.filename ?? '').trim();
  const lowerMsg = message.toLowerCase();
  const lowerStack = stackTrace.toLowerCase();
  const lowerFilename = filename.toLowerCase();

  if (ALWAYS_IGNORABLE_MESSAGE_MARKERS.some((marker) => lowerMsg.includes(marker))) {
    return true;
  }

  const hasOwnAppFrame = OWN_APP_FRAME_REGEX.test(stackTrace) || OWN_APP_FRAME_REGEX.test(filename);
  if (hasOwnAppFrame) {
    return false;
  }

  if (
    EXTENSION_FRAME_PREFIXES.some(
      (prefix) => lowerFilename.includes(prefix) || lowerStack.includes(prefix),
    )
  ) {
    return true;
  }

  if ((lowerMsg === 'script error.' || lowerMsg === 'script error') && !stackTrace) {
    return true;
  }

  if (
    THIRD_PARTY_WEBVIEW_MARKERS.some(
      (marker) => lowerMsg.includes(marker) || lowerStack.includes(marker),
    )
  ) {
    return true;
  }

  return false;
}
