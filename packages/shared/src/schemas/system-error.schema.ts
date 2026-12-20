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
    route.startsWith('internal://web-push') ||
    route.includes('/pos/push')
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

/** Returns concise Vietnamese impact & troubleshooting guidance for Telegram alerts and Super Admin drawer. */
export function getSystemErrorImpactHint(input: {
  category: SystemErrorCategory;
  errorCode?: string | null;
  statusCode?: number | null;
  qrTableName?: string | null;
}): string {
  const code = (input.errorCode ?? '').trim().toUpperCase();
  const tableLabel = (input.qrTableName ?? '').trim();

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
