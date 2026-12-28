---
trigger: model_decision
description: Standard Error Response DTO, NestJS exception filters, request ID tracing, and structured logging conventions.
---

# Quy tắc 06 — Lỗi, nhật ký và kiểm toán

> Áp dụng cho: Mọi Agent làm việc trên Backend (`apps/api-server`), Shared (`packages/shared`) và xử lý lỗi trên Frontend (`apps/web-app`).

---

## 1. Standard Error Response Schema

Định nghĩa tại **`packages/shared/src/schemas/api-error.schema.ts`** (không tạo file trùng ở nơi khác):

```typescript
export const ApiErrorResponseSchema = z.object({
  statusCode: z.number(),
  error: z.string(),
  message: z.string(),
  code: z.string().optional(),
  details: z.unknown().optional(),
  requestId: z.string().optional(),
});
```

- **MUST** chuẩn hoá mọi exception qua `GlobalExceptionFilter` (`apps/api-server/src/common/filters/global-exception.filter.ts`).
- **NEVER** trả raw Prisma errors hoặc stack traces cho client ở production.
- Trên Frontend: map mã lỗi qua `packages/shared/src/constants/http-error-catalog.ts` và `message-catalog.ts` để hỗ trợ thông báo tuỳ biến từ `/settings`.

## 2. Error Codes Catalog (`packages/shared/src/constants/error-codes.ts`)

Hợp đồng chung khai báo 73 mã. Tra trạng thái HTTP tại handler hoặc bộ lọc lỗi của từng API.

- **AUTH** — `AUTH_TOKEN_MISSING`, `AUTH_TOKEN_EXPIRED`, `AUTH_TOKEN_INVALID`, `AUTH_CREDENTIALS_INVALID`, `AUTH_MFA_REQUIRED`, `AUTH_MFA_INVALID`, `AUTH_MFA_SETUP_REQUIRED`, `AUTH_SESSION_REPLACED`, `AUTH_ORIGIN_NOT_ALLOWED`, `AUTH_SESSION_REVOKED`, `AUTH_SESSION_CONFLICT_ONLINE`, `AUTH_SESSION_COOKIE_MISMATCH`.
- **RBAC** — `RBAC_PERMISSION_DENIED`, `RBAC_SUPER_ADMIN_REQUIRED`.
- Mã có trong danh mục chưa chắc được phát ở mọi nhánh. Gửi bếp khi hết món mới trả HTTP 200 với `tickets: []`. Đơn mang về đang mở yêu cầu SWAP với bàn đích tồn tại trả HTTP 409 với `POS_TAKEAWAY_CANNOT_SWAP`. Không dùng mã `POS_TAKEAWAY_CANNOT_MERGE` cho SWAP.
- **POS** — `POS_TABLE_NOT_AVAILABLE`, `POS_TABLE_NOT_OCCUPIED`, `POS_ORDER_NOT_ACTIVE`, `POS_NO_NEW_ITEMS_TO_SPLIT`, `POS_TAKEAWAY_CANNOT_SWAP`, `POS_TAKEAWAY_CANNOT_MERGE`, `POS_CONCURRENT_MODIFICATION`, `POS_SPLIT_QUOTE_CHANGED`, `POS_DISCOUNT_BLOCKS_SPLIT`, `POS_DISCOUNT_LOCKED_AFTER_SPLIT`, `POS_SPLIT_REQUIRES_MULTIPLE_ITEMS`, `POS_DRAFT_CONCURRENT_MODIFICATION`, `POS_DRAFT_ALREADY_SUBMITTED`, `POS_ITEM_ALREADY_PRINTED`, `POS_ORDER_DETACHED_FOR_CHECKOUT`, `POS_TABLE_QUEUED_ORDER_EXISTS`, `POS_TABLE_ACTIVE_ORDER_CONFIRM_RELEASE`, `POS_TABLE_HELD_CONFIRM_RELEASE`, `POS_TABLE_HOLD_UNDO_EXPIRED`, `POS_TABLE_HOLD_ACTION_NOT_ALLOWED`, `POS_DISCOUNT_MUST_BE_REMOVED_BEFORE_SPLIT_TABLE`.
- **CASHFLOW** — `CASHFLOW_ALREADY_SETTLED`, `CASHFLOW_BUDGET_NOT_SET`, `CASHFLOW_DISCREPANCY_NOTE_REQUIRED`.
- **INVOICE** — `INVOICE_PAYMENT_EDIT_STALE`.
- **INVENTORY** — `INVENTORY_ALREADY_DELETED`, `INVENTORY_PAST_SHIFT_FORBIDDEN`.
- **MDM** — `MDM_NAME_TAKEN`.
- **HR** — `HR_CITIZEN_ID_DUPLICATE`, `HR_USERNAME_TAKEN`, `HR_EMPLOYEE_DELETED`, `HR_EMPLOYEE_ACCOUNT_EXISTS`.
- **VALIDATION** — `VALIDATION_FAILED`.
- **QR** — `QR_WIFI_REQUIRED`, `QR_GEO_REQUIRED`, `QR_GEO_OUT_OF_RANGE`, `QR_SESSION_REDIRECTED`, `QR_NOTE_CONTAINS_PAID_MODIFIER`, `QR_TABLE_OCCUPIED_MODE_REQUIRED`, `QR_SUBMISSION_CONFLICT`.
- **PAYMENT** — `PAYMENT_QR_NOT_CONFIGURED`, `PAYMENT_QR_LOCKED_FIELD`, `PAYMENT_QR_IN_USE`, `PAYMENT_QR_CANNOT_DELETE_ACTIVE`, `PAYMENT_QR_LAST_ACTIVE`, `PAYMENT_QR_DUPLICATE_ACCOUNT`.
- **STORE** — `STORE_ASSET_INVALID_TYPE`, `STORE_ASSET_TOO_LARGE`, `STORE_ASSET_SCAN_REJECTED`, `STORE_ASSET_SCAN_UNAVAILABLE`, `STORE_SETTINGS_CONFLICT`.
- **DISCOUNT** — `DISCOUNT_NOT_FOUND`, `DISCOUNT_INACTIVE`, `DISCOUNT_EXPIRED`, `DISCOUNT_NOT_STARTED`, `DISCOUNT_OUT_OF_TIME_WINDOW`, `DISCOUNT_USAGE_EXHAUSTED`, `DISCOUNT_NOT_APPLICABLE`, `DISCOUNT_LOCKED_FIELDS`.
- **AI** — `AI_ASSISTANT_DISABLED`.

Gọi lại `split-kitchen` khi hết món mới trả HTTP 200 và `tickets: []`.

Món tạm hết trả `422 VALIDATION_FAILED` nếu được gửi từ POS hoặc giỏ QR cũ. Món đã ẩn hoặc không tồn tại trả `404`.

## 3. Zod Validation Error Format

- Dùng `ZodValidationPipe` (`apps/api-server/src/common/pipes/zod-validation.pipe.ts`) với schema từ `@fnb/shared`.
- Khi fail, ném `UnprocessableEntityException` (HTTP `422`) với `code: ErrorCodes.VALIDATION_FAILED` và `details: { fieldErrors: result.error.flatten().fieldErrors }`.

## 4. Audit Logging (`AuditLogModule` — `audit_logs`)

- Mọi thao tác ghi quan trọng trên 13 phân hệ (`POS`, `DISCOUNTS`, `MENU`, `INVOICES`, `INVENTORY`, `CASHFLOW`, `PAYMENT_QR`, `EMPLOYEES`, `SCHEDULES`, `PAYROLL`, `MDM`, `RBAC`, `SETTINGS`) **MUST** ghi nhận qua `AuditLogService` sử dụng hợp đồng `schemaVersion: 2` dùng chung (`AuditChangeEntry`, `AuditContextEntry`, `AuditOperationType`, `diffStoreSettings()`, `AUDIT_MODULE_CONFIG` trong `@fnb/shared` và `apps/api-server/src/common/audit/audit-change.util.ts`).
- **Phân loại dữ liệu chi tiết Trước / Sau:**
  - Các thao tác biến đổi dữ liệu (`CREATE`, `UPDATE`, `STATE_CHANGE`, `DELETE`) **MUST** ghi `metadata.changes` theo từng trường tiếng Việt có `from`, `to`, `group`, `kind` (`text | money | boolean | status | list`) và `collapsible: true` cho danh sách dài (chi tiết món gọi, thành phần combo/nhóm tuỳ chọn, 9 mệnh giá kết ca, kết quả nhập Excel, nhóm cấu hình cửa hàng). Không dump JSON thô trong pop-up.
  - Các sự kiện không có Trước/Sau (`EVENT`: in lại hoá đơn/phiếu bếp, mở két tiền, xoay vòng/vượt hạn mức QR, đăng nhập/đăng xuất/làm mới phiên/thu hồi phiên MFA) **MUST** ghi `metadata.context` có cấu trúc.
- **Bảo mật dữ liệu nhạy cảm:** `AuditLogService.sanitizeAuditMetadata()` tự động ẩn secrets, mật khẩu, token và ảnh base64; CCCD/STK nhân sự dùng `maskSensitiveIdentifier()`. `ip_address` và `device_label` chỉ trả về khi `actor.isSuperAdmin === true`. Nhật ký `RBAC` chỉ Super Admin xem được; `EMPLOYEES` ẩn `metadata`/IP/thiết bị nếu người xem không phải Super Admin và thiếu `employees:update`; `MENU` chấp nhận `menu:view || pos:view`. Đồng bộ cùng bộ lọc tại `AuditLogController` và `DashboardService.loadRecentAuditLogs`.

## 5. Structured Application Logging & Request ID Tracing

- `RequestIdMiddleware` sinh UUID v4 gắn vào `requestId` (`AsyncLocalStorage` trong `common/context/request-context.ts`) và trả header `X-Request-Id`.
- `LoggingInterceptor` log các sự kiện quan trọng kèm `requestId`.
- Audit phiên IAM lưu loại sự kiện, kết quả, lý do chuẩn hóa, request ID và mã tham chiếu băm của phiên nếu xác định được. Từ chối không xác định tài khoản ghi actor hệ thống và bỏ tên thử. Truy vấn HTTP tới các điểm vào phiên được loại khỏi log. Ghi audit thất bại chỉ cảnh báo module và request ID.
- **NEVER log:** Passwords, `password_hash`, JWT access/refresh tokens, VAPID private key, số `citizen_id` đầy đủ.

## 6. Health Check

- `GET /api/v1/health` (public) trả `{ status: 'ok', timestamp, database: 'connected' | 'disconnected', uptime }`, dùng cho Docker `HEALTHCHECK`.

## 7. Nhật ký Sự cố Production, Lọc Nhiễu & Cảnh báo Telegram (`SystemErrorsModule`)

- **Lưu trữ & phân quyền:**
  - Hai bảng Prisma `error_issues` và `error_events` (tự dọn sau 30 ngày, tối đa 30 event mẫu mỗi issue) ghi nhận 4 nguồn: `API`, `WEB_STAFF`, `WEB_QR`, `PROCESS`.
  - API quản trị `/api/v1/system-errors` (gồm lọc `category` và `PATCH /api/v1/system-errors/bulk-status` cập nhật 1–100 UUID mỗi lượt) **MUST** gắn `@UseGuards(JwtAuthGuard, RbacGuard)` và `@SuperAdminOnly()` (`401` khi chưa đăng nhập, `403` khi không phải Super Admin).
  - API telemetry `/api/v1/telemetry/client-errors` kiểm origin/rate-limit chống spam; `/api/v1/telemetry/error-notes` yêu cầu `JwtAuthGuard`.
- **Giảm nhiễu client nhưng giữ nguyên độ nhạy thao tác ghi:**
  - Trong `apps/web-app/src/lib/api-client.ts`, bỏ qua báo `408`/lỗi mạng ở endpoint nền (`GET /api/v1/public/store-settings`, `GET /api/v1/store-messages`, `GET /api/v1/profile`, `POST /api/v1/auth/session/activity`).
  - Áp dụng **wake-up grace 5 giây** sau sự kiện `visibilitychange` (`hidden -> visible`) chỉ cho `GET`/`HEAD` (tránh bão lỗi khi iOS Safari mở khóa màn hình); **mọi thao tác GHI (`POST`/`PUT`/`PATCH`/`DELETE` trừ `session/activity`) MUST báo lỗi ngay lập tức**.
  - Các `GET`/`HEAD` quá hạn hoặc rớt mạng được gộp chống lặp 30 giây và chuẩn hóa ID số thành `/:id`.
- **Đồng bộ phiên bản sau deploy & phục hồi VPN:**
  - `apps/web-app/src/lib/app-version-sync.ts` so sánh hash `/assets/(?:index|main)-*.js` qua `/index.html` (`cache: no-store`, timeout `3_000ms`, throttle `60_000ms`). `AppShell` kiểm tra khi kết nối lại Socket, chuyển sang `online`, tab về foreground (`visibilitychange`), **đổi route (`location.pathname`)**, và **định kỳ mỗi 5 phút khi tab đang hiển thị**. Khi phát hiện bản mới, hiện banner in-flow **không tự tắt** (`app-update-available-banner`) nhắc người dùng chỉ cập nhật khi không thao tác dở (không tự F5 trên màn hình nhân viên).
  - Trong `apps/web-app/src/providers/query-provider.tsx`, khi query gặp `ZodError` hoặc `ApiClientError(code === 'DATA_VALIDATION_ERROR')`: ép gọi `checkForNewAppVersion({ force: true, resurfaceBanner: true })` để bật lại banner xanh ngay (kể cả khi đã bấm `"Để sau"`), gửi telemetry `DATA_VALIDATION_ERROR` (kèm `queryKey` + chi tiết trường lệch, không gửi trùng lỗi mạng/5xx) về `/system-errors`, và nếu màn đang có dữ liệu cũ thì gắn nút **`"Tải lại trang"`** (`duration: 8_000ms`) trực tiếp trên toast lỗi.
  - Khi gặp `vite:preloadError`, chunk foreground lỗi, module động trả `undefined` (`route-prefetch.ts`), hoặc lệch schema menu/đơn QR (`qr-order.api.ts`), client tự reload đúng 1 lần trong cooldown 30 giây (kèm timer tự nhả an toàn `AUTO_RELOAD_RESET_MS = 8_000` để tránh kẹt trạng thái ở WebView hạn chế). Trong lúc `isAutoReloadPending() === true`, `reportClientError()` chặn bắn telemetry giả.
  - `AppShell` tự xóa trạng thái banner vàng mất mạng giả khi dùng VPN ngay khi `api-client` nhận phản hồi HTTP thật (`status < 502` qua `notifyServerReachable()`) hoặc khi Socket.io kết nối lại thành công.
- **Gộp fingerprint & ngưỡng cảnh báo Telegram:**
  - `ErrorTrackingService` bỏ qua `404` ẩn danh từ `curl/*` và gộp fingerprint thông minh cho `NETWORK_ERROR` (tách `write` vs `read`), `POS_SOCKET_DISCONNECTED`, và `AUTH_SESSION_REVOKED` (tách `refresh` vs `protected-api`).
  - `TelegramAlertService` **bắn ngay (0 độ trễ)** cho `5xx`/`FATAL`/`SYSTEM`/`QR_GUEST`/`HARDWARE_PRINT`/`MEDIA_UPLOAD`/`AI_ASSISTANT`/`AUTH_CREDENTIALS_INVALID`/`AUTH_MFA_INVALID`/`AUTH_TOKEN_INVALID`/`AUTH_SESSION_COOKIE_MISMATCH` và `NETWORK_ERROR` trên thao tác ghi.
  - Ngoại lệ `TTS_UPSTREAM_UNAVAILABLE` (`GET /api/v1/public/tts` trả `503` sau khi `TtsVoiceService` đã retry 1 lần): ghi đầy đủ vào `/system-errors` mức `WARNING` (không cộng `window5xxCount`, nhóm `REALTIME_PUSH` — máy quầy đã tự fallback MP3 offline) và chỉ bắn Telegram khi lỗi lặp **≥ 3 lượt trong 10 phút**.
  - Nhóm nhiễu (`AUTH_SESSION_REVOKED` tại `/api/v1/auth/refresh`, `WEB_STAFF` `NETWORK_ERROR` đọc dữ liệu, `WEB_STAFF` `POS_SOCKET_DISCONNECTED`) vẫn ghi đủ vào DB `/system-errors` nhưng chỉ bắn Telegram khi vượt ngưỡng **≥ 5 lượt HOẶC ≥ 2 thiết bị/tài khoản trong 10 phút** (cấu trúc sliding window giới hạn 500 khóa).
- **Chẩn đoán tiếng Việt dùng chung:**
  - Hàm `explainSystemErrorPlainVi()` trong `packages/shared/src/schemas/system-error.schema.ts` dịch lỗi kỹ thuật (kể cả JSON Zod `unrecognized_keys` bị cắt cụt) thành tiêu đề dễ hiểu và 3 mức ưu tiên (`FIX_CODE` / `ASSIST_USER` / `NOISE_NETWORK`) dùng chung trên `/system-errors` và Telegram.
