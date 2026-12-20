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

Hợp đồng chung khai báo 71 mã. Tra trạng thái HTTP tại handler hoặc bộ lọc lỗi của từng API.

- **AUTH** — `AUTH_TOKEN_MISSING`, `AUTH_TOKEN_EXPIRED`, `AUTH_TOKEN_INVALID`, `AUTH_CREDENTIALS_INVALID`, `AUTH_MFA_REQUIRED`, `AUTH_MFA_INVALID`, `AUTH_MFA_SETUP_REQUIRED`, `AUTH_SESSION_REPLACED`, `AUTH_ORIGIN_NOT_ALLOWED`, `AUTH_SESSION_REVOKED`, `AUTH_SESSION_CONFLICT_ONLINE`, `AUTH_SESSION_COOKIE_MISMATCH`.
- **RBAC** — `RBAC_PERMISSION_DENIED`, `RBAC_SUPER_ADMIN_REQUIRED`.
- **POS** — `POS_TABLE_NOT_AVAILABLE`, `POS_TABLE_NOT_OCCUPIED`, `POS_ORDER_NOT_ACTIVE`, `POS_NO_NEW_ITEMS_TO_SPLIT`, `POS_TAKEAWAY_CANNOT_MERGE`, `POS_CONCURRENT_MODIFICATION`, `POS_SPLIT_QUOTE_CHANGED`, `POS_DISCOUNT_BLOCKS_SPLIT`, `POS_DISCOUNT_LOCKED_AFTER_SPLIT`, `POS_SPLIT_REQUIRES_MULTIPLE_ITEMS`, `POS_DRAFT_CONCURRENT_MODIFICATION`, `POS_DRAFT_ALREADY_SUBMITTED`, `POS_ITEM_ALREADY_PRINTED`, `POS_ORDER_DETACHED_FOR_CHECKOUT`, `POS_TABLE_QUEUED_ORDER_EXISTS`, `POS_TABLE_ACTIVE_ORDER_CONFIRM_RELEASE`, `POS_TABLE_HELD_CONFIRM_RELEASE`, `POS_TABLE_HOLD_UNDO_EXPIRED`, `POS_TABLE_HOLD_ACTION_NOT_ALLOWED`, `POS_DISCOUNT_MUST_BE_REMOVED_BEFORE_SPLIT_TABLE`.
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
