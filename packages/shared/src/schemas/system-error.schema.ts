import { z } from 'zod';
import { stripStrictForResponse } from './response-compat.util';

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
  'PRINT_HARDWARE_ERROR',
  'REALTIME_ERROR',
]);
export type ClientErrorKind = z.infer<typeof ClientErrorKindSchema>;

export const SystemErrorCategorySchema = z.enum([
  'SECURITY_AUTH',
  'QR_GUEST',
  'HARDWARE_PRINT',
  'AI_ASSISTANT',
  'MEDIA_UPLOAD',
  'REALTIME_PUSH',
  'SYSTEM',
  'BUSINESS_4XX',
]);
export type SystemErrorCategory = z.infer<typeof SystemErrorCategorySchema>;

export const SystemErrorActionTierSchema = z.enum(['FIX_CODE', 'ASSIST_USER', 'NOISE_NETWORK']);
export type SystemErrorActionTier = z.infer<typeof SystemErrorActionTierSchema>;

export const SystemErrorFilterCategorySchema = z.enum([
  'ALL',
  'ACTIONABLE',
  'SYSTEM',
  'QR_GUEST',
  'SECURITY_AUTH',
  'BUSINESS_4XX',
  'HARDWARE_PRINT',
  'REALTIME_PUSH',
  'MEDIA_UPLOAD',
  'AI_ASSISTANT',
]);
export type SystemErrorFilterCategory = z.infer<typeof SystemErrorFilterCategorySchema>;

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

export const ReportClientErrorResponseSchema = stripStrictForResponse(z.object({
  accepted: z.boolean(),
  eventId: z.string().uuid().optional(),
  issueId: z.string().uuid().optional(),
}));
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

export const SubmitErrorNoteResponseSchema = stripStrictForResponse(z.object({
  eventId: z.string().uuid(),
  issueId: z.string().uuid(),
  userNote: z.string(),
  userNoteAt: z.string(),
  userNoteBy: z.string(),
}));
export type SubmitErrorNoteResponse = z.infer<typeof SubmitErrorNoteResponseSchema>;

export const ListSystemErrorsQuerySchema = z.object({
  status: z.enum(['OPEN', 'RESOLVED', 'IGNORED', 'ALL']).default('OPEN'),
  source: z.enum(['API', 'WEB_STAFF', 'WEB_QR', 'PROCESS', 'ALL']).default('ALL'),
  severity: z.enum(['FATAL', 'ERROR', 'WARNING', 'ALL']).default('ALL'),
  category: SystemErrorFilterCategorySchema.default('ALL'),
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

export const SystemErrorListResponseSchema = stripStrictForResponse(z.object({
  items: z.array(SystemErrorIssueSummarySchema),
  total: z.number().int().min(0),
  page: z.number().int().min(1),
  limit: z.number().int().min(1),
  stats: SystemErrorStatsSummarySchema,
}));
export type SystemErrorListResponse = z.infer<typeof SystemErrorListResponseSchema>;

export const SystemErrorIssueDetailResponseSchema = stripStrictForResponse(z.object({
  issue: SystemErrorIssueSummarySchema,
  selectedEvent: SystemErrorEventDetailSchema,
  recentEvents: z.array(SystemErrorEventSummarySchema),
}));
export type SystemErrorIssueDetailResponse = z.infer<typeof SystemErrorIssueDetailResponseSchema>;

export const UpdateSystemErrorStatusRequestSchema = z.object({
  status: ErrorIssueStatusSchema,
  resolvedNote: z.string().trim().max(500).optional(),
});
export type UpdateSystemErrorStatusRequest = z.infer<typeof UpdateSystemErrorStatusRequestSchema>;

export const BulkUpdateSystemErrorStatusRequestSchema = z.object({
  issueIds: z.array(z.string().uuid()).min(1, 'Vui lòng chọn ít nhất 1 sự cố').max(100, 'Tối đa 100 sự cố mỗi lần'),
  status: ErrorIssueStatusSchema,
  resolvedNote: z.string().trim().max(500).optional(),
}).strict();
export type BulkUpdateSystemErrorStatusRequest = z.infer<typeof BulkUpdateSystemErrorStatusRequestSchema>;

export const BulkUpdateSystemErrorStatusResponseSchema = stripStrictForResponse(z.object({
  updatedCount: z.number().int().min(0),
  status: ErrorIssueStatusSchema,
}));
export type BulkUpdateSystemErrorStatusResponse = z.infer<typeof BulkUpdateSystemErrorStatusResponseSchema>;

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
  'isrecreate is not defined',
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

const SECURITY_AUTH_CODES = new Set([
  'AUTH_CREDENTIALS_INVALID',
  'AUTH_MFA_INVALID',
  'AUTH_SESSION_REVOKED',
  'AUTH_SESSION_COOKIE_MISMATCH',
  'AUTH_ORIGIN_NOT_ALLOWED',
]);

const SYSTEM_CLIENT_CODES = new Set([
  'RUNTIME_CRASH',
  'ROUTE_ERROR',
  'UNHANDLED_REJECTION',
  'CHUNK_LOAD_ERROR',
  'GATEWAY_ERROR',
]);

/** Classifies an error issue/event into one of the 8 operational monitoring domains. */
export function classifySystemErrorCategory(input: {
  source?: string | null;
  route?: string | null;
  errorCode?: string | null;
  statusCode?: number | null;
  qrTableName?: string | null;
}): SystemErrorCategory {
  const code = (input.errorCode ?? '').trim().toUpperCase();
  const route = (input.route ?? '').trim().toLowerCase();
  const statusCode = input.statusCode ?? null;
  const source = (input.source ?? '').trim().toUpperCase();

  if (
    SECURITY_AUTH_CODES.has(code) ||
    ((route.startsWith('/api/v1/auth/') || route.startsWith('/api/v1/profile/mfa')) &&
      (statusCode === 401 || statusCode === 403))
  ) {
    return 'SECURITY_AUTH';
  }

  if (code === 'PRINT_HARDWARE_ERROR' || route.includes('/pos/print/') || route.includes('/cash-drawer')) {
    return 'HARDWARE_PRINT';
  }

  if (route.startsWith('/api/v1/ai-assistant') || code.startsWith('AI_')) {
    return 'AI_ASSISTANT';
  }

  if (
    route.includes('/store-assets') ||
    route.includes('/settings/assets') ||
    route.includes('/profile/avatar') ||
    code.startsWith('STORE_ASSET_')
  ) {
    return 'MEDIA_UPLOAD';
  }

  if (
    code === 'REALTIME_ERROR' ||
    code === 'POS_SOCKET_DISCONNECTED' ||
    code === 'WEB_PUSH_DELIVERY_FAILED' ||
    code === 'TTS_UPSTREAM_UNAVAILABLE' ||
    route.startsWith('internal://web-push') ||
    route.includes('/pos/push') ||
    (statusCode === 503 && route.includes('/public/tts'))
  ) {
    return 'REALTIME_PUSH';
  }

  if (
    source === 'WEB_QR' ||
    Boolean((input.qrTableName ?? '').trim()) ||
    route.startsWith('/api/v1/public/orders/qr') ||
    route.startsWith('/api/v1/public/menu') ||
    route.startsWith('/q/') ||
    route.startsWith('/qr/')
  ) {
    return 'QR_GUEST';
  }

  if (code === 'NETWORK_ERROR') {
    return 'REALTIME_PUSH';
  }

  if (
    source === 'PROCESS' ||
    (statusCode !== null && statusCode >= 500) ||
    SYSTEM_CLIENT_CODES.has(code)
  ) {
    return 'SYSTEM';
  }

  return 'BUSINESS_4XX';
}

export interface SystemErrorCategoryMeta {
  icon: string;
  label: string;
  badgeClass: string;
}

const CATEGORY_META_MAP: Record<SystemErrorCategory, SystemErrorCategoryMeta> = {
  SECURITY_AUTH: {
    icon: '🔐',
    label: 'BẢO MẬT & ĐĂNG NHẬP',
    badgeClass: 'border-fuchsia-500/35 bg-fuchsia-500/10 text-fuchsia-700 dark:text-fuchsia-300',
  },
  QR_GUEST: {
    icon: '🍜',
    label: 'KHÁCH QR',
    badgeClass: 'border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-300',
  },
  HARDWARE_PRINT: {
    icon: '🖨️',
    label: 'IN ẤN & KÉT TIỀN',
    badgeClass: 'border-cyan-500/35 bg-cyan-500/10 text-cyan-800 dark:text-cyan-300',
  },
  AI_ASSISTANT: {
    icon: '🤖',
    label: 'LONA AI ASSISTANT',
    badgeClass: 'border-indigo-500/35 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300',
  },
  MEDIA_UPLOAD: {
    icon: '🛡️',
    label: 'UPLOAD & QUÉT ẢNH',
    badgeClass: 'border-teal-500/35 bg-teal-500/10 text-teal-800 dark:text-teal-300',
  },
  REALTIME_PUSH: {
    icon: '📡',
    label: 'REALTIME & MẠNG',
    badgeClass: 'border-sky-500/35 bg-sky-500/10 text-sky-700 dark:text-sky-300',
  },
  SYSTEM: {
    icon: '🔥',
    label: 'LỖI HỆ THỐNG',
    badgeClass: 'border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300',
  },
  BUSINESS_4XX: {
    icon: '⚠️',
    label: 'NGHIỆP VỤ POS / QUẢN TRỊ',
    badgeClass: 'border-orange-500/35 bg-orange-500/10 text-orange-800 dark:text-orange-300',
  },
};

export function getSystemErrorCategoryMeta(category: SystemErrorCategory): SystemErrorCategoryMeta {
  return CATEGORY_META_MAP[category];
}

export interface PlainViErrorExplanation {
  headline: string;
  summary: string;
  actionTier: SystemErrorActionTier;
  actionLabel: string;
}

const ACTION_TIER_LABELS: Record<SystemErrorActionTier, string> = {
  FIX_CODE: 'Cần sửa kỹ thuật',
  ASSIST_USER: 'Hỗ trợ thao tác',
  NOISE_NETWORK: 'Nhiễu mạng & phiên',
};

function makeExplanation(
  actionTier: SystemErrorActionTier,
  headline: string,
  summary: string,
): PlainViErrorExplanation {
  return {
    headline,
    summary,
    actionTier,
    actionLabel: ACTION_TIER_LABELS[actionTier],
  };
}

/** Detects raw Zod unrecognized_keys / schema version mismatch payloads (even when truncated). */
export function isZodVersionMismatchMessage(raw?: string | null): boolean {
  if (!raw) return false;
  const text = raw.toLowerCase();
  return (
    text.includes('unrecognized_keys') ||
    text.includes('unrecognized key') ||
    text.includes('appversionmismatcherror')
  );
}

/** Translates technical error records into concise plain-Vietnamese diagnostics for operators. */
export function explainSystemErrorPlainVi(input: {
  source?: string | null;
  route?: string | null;
  errorCode?: string | null;
  statusCode?: number | null;
  errorMessage?: string | null;
  qrTableName?: string | null;
}): PlainViErrorExplanation {
  const source = (input.source ?? '').trim().toUpperCase();
  const route = (input.route ?? '').trim().toLowerCase();
  const code = (input.errorCode ?? '').trim().toUpperCase();
  const statusCode = input.statusCode ?? null;
  const rawMessage = (input.errorMessage ?? '').replace(/\s+/g, ' ').trim();
  const lowerMsg = rawMessage.toLowerCase();
  const tableLabel = (input.qrTableName ?? '').trim();

  if (isZodVersionMismatchMessage(rawMessage)) {
    const keysMatch = rawMessage.match(/"keys"\s*:\s*\[([^\]]{0,180})/);
    const keysPreview = keysMatch?.[1]
      ?.replace(/"/g, '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 4)
      .join(', ');
    return makeExplanation(
      'FIX_CODE',
      source === 'WEB_QR'
        ? 'Tab QR cũ trên máy khách lệch phiên bản sau deploy'
        : 'Trình duyệt đang dùng bản cũ chưa đồng bộ sau deploy',
      keysPreview
        ? `Máy chủ vừa bổ sung trường dữ liệu mới (${keysPreview}) nhưng tab cũ chưa tải lại bản mới. Đã được khắc phục bằng cơ chế tương thích tiến và tự reload.`
        : 'Cấu trúc dữ liệu trả về khác phiên bản JS cũ trong cache trình duyệt. Yêu cầu tải lại trang hoặc kiểm tra bản vá tương thích tiến.',
    );
  }

  if (
    lowerMsg.includes("reading 'qrorderpage'") ||
    lowerMsg.includes("evaluating 'e.qrorderpage'") ||
    (code === 'CHUNK_LOAD_ERROR') ||
    lowerMsg.includes('failed to fetch dynamically imported module')
  ) {
    return makeExplanation(
      'FIX_CODE',
      'Trình duyệt tải thiếu mã giao diện sau lần deploy mới',
      'Một tệp JS cũ không còn tồn tại hoặc đang trong vài mili-giây tự tải lại trang. Nếu lặp lại sau khi reload, cần kiểm tra bộ nạp chunk.',
    );
  }

  if (code === 'NETWORK_ERROR') {
    const isWrite = /^(post|put|patch|delete)\s+/i.test(rawMessage) && !lowerMsg.includes('/auth/session/activity');
    if (source === 'WEB_QR') {
      return makeExplanation(
        'ASSIST_USER',
        tableLabel ? `Khách ${tableLabel} rớt mạng hoặc chờ tải menu quá hạn` : 'Khách QR rớt mạng hoặc tải menu quá hạn',
        'Đường truyền 4G/Wi-Fi trên điện thoại khách bị chập chờn hoặc hết thời gian chờ 15 giây. Nhân viên kiểm tra nhanh để hỗ trợ bàn nếu khách cần.',
      );
    }
    if (isWrite) {
      return makeExplanation(
        'FIX_CODE',
        'Mất kết nối hoặc quá hạn khi đang GHI dữ liệu POS',
        'Thao tác gửi dữ liệu (tạo đơn, thanh toán, lưu phiếu...) không nhận kịp phản hồi sau 15 giây. Cần kiểm tra lại trạng thái đơn và đường truyền tại quầy.',
      );
    }
    return makeExplanation(
      'NOISE_NETWORK',
      'Thiết bị mất mạng tạm thời hoặc vừa mở lại màn hình',
      'Thường xảy ra khi điện thoại khóa màn hình/chuyển app rồi quay lại khiến các request đọc dữ liệu bị quá hạn 15 giây. Nếu không ảnh hưởng bán hàng thì có thể bỏ qua.',
    );
  }

  if (code === 'POS_SOCKET_DISCONNECTED' || code === 'REALTIME_ERROR') {
    return makeExplanation(
      'NOISE_NETWORK',
      'Kết nối cập nhật trực tiếp (Socket.io) gián đoạn thoáng qua',
      'Thiết bị mất kết nối realtime quá 15 giây do Wi-Fi chập chờn hoặc tắt màn hình. Hệ thống sẽ tự kết nối và đồng bộ lại khi có mạng.',
    );
  }

  if (code === 'AUTH_SESSION_REVOKED') {
    if (route.includes('/auth/refresh')) {
      return makeExplanation(
        'NOISE_NETWORK',
        'Tab cũ mở lại với phiên đăng nhập đã hết hạn',
        'Tình huống bình thường khi mở lại trình duyệt sáng hôm sau hoặc sau khi đã đăng nhập đè trên thiết bị khác — nhân viên chỉ cần đăng nhập lại.',
      );
    }
    return makeExplanation(
      'NOISE_NETWORK',
      'Phiên đăng nhập đang mở bị thu hồi hoặc đăng nhập từ máy khác',
      'Hệ thống Single-Session đã ngắt phiên cũ để đảm bảo an toàn. Nếu không có ai đăng nhập trùng tài khoản thì mới cần kiểm tra bảo mật.',
    );
  }

  if (code === 'AUTH_CREDENTIALS_INVALID') {
    return makeExplanation(
      'ASSIST_USER',
      'Có người nhập sai mật khẩu khi đăng nhập',
      'Kiểm tra xem có phải nhân viên gõ nhầm mật khẩu không. Nếu lặp lại liên tục từ IP lạ thì cần kiểm tra bảo mật.',
    );
  }

  if (code === 'AUTH_MFA_INVALID') {
    return makeExplanation(
      'ASSIST_USER',
      'Nhập sai mã xác thực 2 lớp (MFA)',
      'Kiểm tra đồng hồ điện thoại hoặc ứng dụng lấy mã OTP của tài khoản Super Admin.',
    );
  }

  if (code === 'AUTH_SESSION_CONFLICT_ONLINE') {
    return makeExplanation(
      'NOISE_NETWORK',
      'Đăng nhập trùng tài khoản đang mở ở thiết bị khác',
      'Cơ chế Single-Session hoạt động đúng — hệ thống đã hỏi xác nhận trước khi đá phiên thiết bị cũ.',
    );
  }

  if (code === 'CASHFLOW_DISCREPANCY_NOTE_REQUIRED') {
    return makeExplanation(
      'ASSIST_USER',
      'Chưa nhập ghi chú giải trình khi kết ca lệch tiền',
      'Thu ngân bấm Kết ca nhưng tiền đếm thực tế khác tiền lý thuyết và bỏ trống ghi chú. Hệ thống chặn đúng quy tắc kế toán.',
    );
  }

  if (code === 'CASHFLOW_ALREADY_SETTLED') {
    return makeExplanation(
      'ASSIST_USER',
      'Bấm kết ca lặp lại cho ca đã chốt xong',
      'Ca làm việc đã được kết ca trước đó — không cần thao tác lại.',
    );
  }

  if (code === 'POS_ORDER_NOT_ACTIVE') {
    return makeExplanation(
      'ASSIST_USER',
      'Bấm thao tác/thanh toán lặp vào đơn đã hoàn tất',
      'Đơn hàng đã được thanh toán hoặc đóng ở thiết bị/cú bấm trước đó. Hướng dẫn thu ngân tải lại danh sách nếu màn hình chưa cập nhật.',
    );
  }

  if (code === 'POS_TABLE_QUEUED_ORDER_EXISTS') {
    return makeExplanation(
      'ASSIST_USER',
      tableLabel ? `Khách ${tableLabel} gửi đơn khi bàn đang có đơn chờ duyệt` : 'Khách QR gửi đơn khi bàn đang có đơn chờ duyệt',
      'Thu ngân cần duyệt hoặc xử lý đơn chờ hiện có tại bàn trước khi nhận thêm đơn mới.',
    );
  }

  if (code === 'VALIDATION_FAILED' && lowerMsg.includes('tạm hết')) {
    return makeExplanation(
      'ASSIST_USER',
      'Chọn phải món đang đánh dấu tạm hết',
      rawMessage.slice(0, 200),
    );
  }

  if (code === 'RATE_LIMIT_EXCEEDED' || statusCode === 429) {
    return makeExplanation(
      'ASSIST_USER',
      'Gửi thao tác quá nhanh (chạm giới hạn tần suất 429)',
      'Thiết bị hoặc IP vừa gọi API dồn dập vượt ngưỡng an toàn. Nhắc thao tác chậm lại hoặc kiểm tra IP lạ nếu lặp lại nhiều.',
    );
  }

  if (code === 'WEB_PUSH_DELIVERY_FAILED') {
    return makeExplanation(
      'FIX_CODE',
      'Gửi thông báo đẩy (Web Push) tới thiết bị thu ngân thất bại',
      'Trình duyệt đăng ký cũ đã hết hạn token hoặc mạng máy chủ tới FCM/Push gặp lỗi. Thu ngân bật lại quyền thông báo trên thiết bị nếu bị lỡ chuông.',
    );
  }

  if (code === 'TTS_UPSTREAM_UNAVAILABLE' || (statusCode === 503 && route.includes('/public/tts'))) {
    return makeExplanation(
      'NOISE_NETWORK',
      'Dịch vụ đọc giọng nói trực tuyến (Google TTS) chậm hoặc gián đoạn — máy quầy đã tự phát MP3 offline',
      'Máy chủ không lấy kịp file đọc động từ Google TTS sau khi đã thử lại. Loa tại quầy đã tự chuyển sang bộ MP3 offline dự phòng nên không bỏ lỡ đơn. Chỉ cần kiểm tra kết nối mạng VPS tới Google nếu lỗi này lặp lại liên tục.',
    );
  }

  if (code === 'STORE_ASSET_SCAN_UNAVAILABLE' || (statusCode === 503 && route.includes('store-assets'))) {
    return makeExplanation(
      'FIX_CODE',
      'Dịch vụ quét virus ảnh (ClamAV) tạm chưa sẵn sàng',
      'Kiểm tra trạng thái container fnb-pos-clamav-1 trên VPS nếu lỗi này còn lặp lại.',
    );
  }

  if (source === 'PROCESS' || (statusCode !== null && statusCode >= 500) || code === 'RUNTIME_CRASH' || code === 'UNHANDLED_REJECTION' || code === 'ROUTE_ERROR') {
    return makeExplanation(
      'FIX_CODE',
      'Lỗi kỹ thuật hệ thống cần lập trình viên kiểm tra',
      rawMessage ? rawMessage.slice(0, 220) : 'Đã xảy ra lỗi không mong muốn ở máy chủ hoặc trình duyệt.',
    );
  }

  if (statusCode === 404 && route.includes('{*path}')) {
    return makeExplanation(
      'NOISE_NETWORK',
      'Truy cập đường dẫn API không tồn tại (404)',
      rawMessage ? rawMessage.slice(0, 200) : 'Có thể là bot quét hoặc lệnh kiểm thử cũ.',
    );
  }

  const category = classifySystemErrorCategory(input);
  if (category === 'QR_GUEST') {
    return makeExplanation(
      'ASSIST_USER',
      tableLabel ? `Khách ${tableLabel} gặp trục trặc khi dùng menu QR` : 'Khách QR gặp trục trặc khi tải menu hoặc gửi đơn',
      rawMessage ? rawMessage.slice(0, 220) : 'Kiểm tra token QR bàn, trạng thái món hoặc mạng tại quán.',
    );
  }

  return makeExplanation(
    statusCode !== null && statusCode >= 400 && statusCode < 500 ? 'ASSIST_USER' : 'FIX_CODE',
    rawMessage ? rawMessage.slice(0, 120) : `Sự cố hệ thống${statusCode ? ` (HTTP ${statusCode})` : ''}`,
    rawMessage ? rawMessage.slice(0, 240) : 'Mở chi tiết sự cố để xem ngữ cảnh yêu cầu và nhật ký tái hiện.',
  );
}

/** Returns concise Vietnamese impact & troubleshooting guidance for Telegram alerts and Super Admin drawer. */
export function getSystemErrorImpactHint(input: {
  category: SystemErrorCategory;
  errorCode?: string | null;
  statusCode?: number | null;
  qrTableName?: string | null;
  errorMessage?: string | null;
}): string {
  const code = (input.errorCode ?? '').trim().toUpperCase();
  const tableLabel = (input.qrTableName ?? '').trim();

  if (isZodVersionMismatchMessage(input.errorMessage)) {
    return 'Trình duyệt đang mở bản JS cũ sau khi deploy tính năng mới — khách/nhân viên tải lại trang sẽ hoạt động bình thường (đã bổ sung tương thích tiến và tự reload).';
  }

  if (code === 'AUTH_CREDENTIALS_INVALID') {
    return 'Có người nhập sai mật khẩu đăng nhập — kiểm tra nhân viên đang thao tác hoặc xem có dấu hiệu dò mật khẩu từ IP lạ.';
  }
  if (code === 'AUTH_MFA_INVALID') {
    return 'Nhập sai mã xác thực MFA (TOTP / mã khôi phục) — kiểm tra lại đồng hồ thiết bị hoặc cảnh báo đăng nhập bất thường.';
  }
  if (code === 'AUTH_SESSION_REVOKED' || code === 'AUTH_SESSION_COOKIE_MISMATCH' || code === 'AUTH_ORIGIN_NOT_ALLOWED') {
    return 'Phiên đăng nhập bị từ chối hoặc thu hồi bất thường — yêu cầu nhân viên đăng nhập lại để đảm bảo an toàn phiên.';
  }
  if (code === 'AUTH_TOKEN_INVALID') {
    return 'Tài khoản bị khoá hoặc phiên token không hợp lệ khi truy cập hệ thống — kiểm tra trạng thái nhân viên trong RBAC.';
  }

  if (code === 'QR_WIFI_REQUIRED' || code === 'QR_GEO_REQUIRED' || code === 'QR_GEO_OUT_OF_RANGE') {
    return tableLabel
      ? `Khách tại ${tableLabel} chưa nối Wi-Fi quán hoặc chưa cấp quyền GPS trong bán kính — thu ngân/phục vụ hỗ trợ khách hoặc gọi món hộ.`
      : 'Khách QR chưa nối Wi-Fi quán hoặc chưa cấp quyền GPS — nhân viên hỗ trợ khách kết nối lại để gọi món.';
  }
  if (code === 'QR_TABLE_OCCUPIED_MODE_REQUIRED') {
    return tableLabel
      ? `Khách tại ${tableLabel} quét khi bàn đang có đơn mở — màn hình đang hỏi khách chọn Gọi thêm món hoặc Tạo đơn chờ riêng.`
      : 'Khách quét QR vào bàn đang có đơn mở — hệ thống đang hỏi khách chọn Gọi thêm hoặc Tạo đơn chờ riêng.';
  }
  if (code === 'QR_SUBMISSION_CONFLICT') {
    return tableLabel
      ? `Thiết bị tại ${tableLabel} gửi lại mã đơn đã dùng nhưng khác giỏ hàng hoặc khác bàn — hệ thống đã chặn để tránh trùng món.`
      : 'Thiết bị gửi lại mã chống trùng nhưng khác nội dung giỏ hàng hoặc khác bàn — hệ thống đã chặn an toàn.';
  }
  if (code === 'POS_TABLE_HELD_CONFIRM_RELEASE') {
    return tableLabel
      ? `${tableLabel} đang giữ chỗ cho khách đã thanh toán — thu ngân cần xác nhận khách cũ đã rời bàn trước khi nhận đơn mới.`
      : 'Bàn đang giữ chỗ sau thanh toán — thu ngân cần xác nhận giải phóng bàn trước khi tạo/duyệt đơn mới.';
  }
  if (code === 'POS_TABLE_HOLD_UNDO_EXPIRED') {
    return 'Yêu cầu hoàn tác giải phóng bàn đã quá 8 giây hoặc bàn đã nhận khách mới — giữ nguyên trạng thái hiện tại.';
  }
  if (code === 'POS_TABLE_HOLD_ACTION_NOT_ALLOWED') {
    return 'Bàn đang giữ chỗ sau thanh toán chỉ hỗ trợ Chuyển bàn trống (MOVE) hoặc Hoán đổi với bàn đang phục vụ (SWAP), không hỗ trợ Gộp/Chuyển mang về/Tách bàn.';
  }
  if (code === 'POS_DISCOUNT_MUST_BE_REMOVED_BEFORE_SPLIT_TABLE') {
    return 'Đơn đang áp dụng giảm giá — thu ngân cần gỡ giảm giá trước khi tách món sang bàn độc lập khác.';
  }
  if (code === 'QR_NOTE_CONTAINS_PAID_MODIFIER') {
    return tableLabel
      ? `Khách tại ${tableLabel} nhập yêu cầu topping tính phí vào ô ghi chú miễn phí — khách cần tick mục Tuỳ chọn món.`
      : 'Khách nhập yêu cầu topping tính phí vào ô ghi chú — hướng dẫn khách tick trực tiếp trong Tuỳ chọn món.';
  }

  if (input.category === 'HARDWARE_PRINT') {
    return 'Phiếu in hoặc két tiền chưa kích hoạt được — kiểm tra nguồn máy in, dây mạng LAN hoặc dịch vụ Local Bridge / RawBT tại máy quầy.';
  }
  if (input.category === 'AI_ASSISTANT') {
    return code === 'AI_GEMINI_EXHAUSTED'
      ? 'Toàn bộ pool key/model Gemini đang hết quota hoặc lỗi mạng — Lona AI đã fallback sang tra cứu 0-token; kiểm tra key Gemini.'
      : 'Lona AI gặp sự cố xử lý — kiểm tra cấu hình Gemini API key, giới hạn quota ngày hoặc payload truy vấn.';
  }
  if (input.category === 'MEDIA_UPLOAD') {
    if (code === 'STORE_ASSET_SCAN_REJECTED') {
      return 'ClamAV đã chặn tệp tải lên có dấu hiệu mã độc hoặc sai chữ ký — giữ nguyên chặn file, kiểm tra người tải lên.';
    }
    if (code === 'STORE_ASSET_SCAN_UNAVAILABLE' || (input.statusCode ?? 0) === 503) {
      return 'Dịch vụ quét virus ClamAV tạm không sẵn sàng (503) — kiểm tra container fnb-pos-clamav-1 trên VPS.';
    }
    return 'Tải lên hoặc lưu ảnh cửa hàng / avatar thất bại — kiểm tra dung lượng, định dạng ảnh và kết nối R2/ClamAV.';
  }
  if (input.category === 'REALTIME_PUSH') {
    if (code === 'TTS_UPSTREAM_UNAVAILABLE') {
      return 'Dịch vụ đọc giọng nói trực tuyến (Google TTS) chậm hoặc lỗi sau khi đã thử lại — loa tại quầy đã tự phát MP3 offline dự phòng. Kiểm tra kết nối VPS tới Google nếu lỗi này lặp lại liên tục.';
    }
    if (code === 'WEB_PUSH_DELIVERY_FAILED') {
      return 'Server gửi thông báo Web Push đơn QR tới trình duyệt thu ngân bị lỗi — kiểm tra VAPID hoặc kết nối mạng tới FCM/Push.';
    }
    if (code === 'NETWORK_ERROR') {
      return 'Thiết bị vừa mất kết nối mạng hoặc máy chủ phản hồi quá hạn khi gửi thao tác — kiểm tra Wi-Fi/4G thiết bị hoặc đường truyền mạng tại quán.';
    }
    return 'Kết nối Realtime Socket.io POS bị gián đoạn quá 15 giây — kiểm tra mạng Wi-Fi máy quầy thu ngân.';
  }
  if (input.statusCode === 429) {
    return 'Phát hiện gửi request vượt giới hạn tần suất (Rate Limit 429) — kiểm tra có thao tác bấm lặp hoặc bot spam từ IP trên.';
  }
  if (input.category === 'SECURITY_AUTH') {
    return 'Sự cố xác thực / bảo mật phiên đăng nhập — kiểm tra chi tiết tài khoản và IP trong Nhật ký kiểm toán.';
  }
  if (input.category === 'QR_GUEST') {
    return tableLabel
      ? `Khách tại ${tableLabel} gặp trục trặc khi tải menu hoặc gửi đơn QR — nhân viên kiểm tra nhanh để hỗ trợ bàn này.`
      : 'Khách QR gặp trục trặc khi tải menu hoặc gửi đơn — kiểm tra token QR bàn, trạng thái món hoặc mạng tại quán.';
  }
  if (input.category === 'SYSTEM') {
    return 'Lỗi kỹ thuật ở Backend hoặc Crash trên trình duyệt — mở link Chi tiết để xem Stack Trace và Breadcrumbs tái hiện.';
  }
  return 'Thao tác nghiệp vụ bị từ chối (4xx) — xem chi tiết Request Payload để biết người dùng vướng bước kiểm tra dữ liệu nào.';
}
