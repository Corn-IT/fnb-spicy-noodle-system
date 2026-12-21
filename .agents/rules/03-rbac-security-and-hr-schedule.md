---
trigger: model_decision
description: JWT authentication, RBAC roles and permissions, security guards, rate limiting, and HR work-schedule rules.
---

# Quy tắc 03 — Phân quyền, phiên đăng nhập và nhân sự

> Áp dụng cho: Mọi Agent làm việc trên `IamModule`, `HrScheduleModule` (Employees, Schedules, Payroll), `RbacGuard`, `JwtAuthGuard`, và các màn hình `/rbac`, `/employees`, `/schedules`, `/payroll`, `/profile`. Đồng bộ 100% với `packages/shared/src/schemas/rbac.schema.ts` và `docs/bmad/02-RBAC-And-MDM-Matrix.md`.

---

## 1. Authentication (JWT) & Single-Session Policy

- **Login:** `POST /api/v1/auth/login` (`{ username, password, totpCode?, recoveryCode?, force? }`) → `{ accessToken, user, recoveryExpiresAt? }` và cookie làm mới HttpOnly. Tài khoản đã bật MFA cần đúng một yếu tố thứ hai.
- **MFA:** Người dùng tự bật hoặc tắt cho tài khoản của mình trong Hồ sơ. Thiết lập cần mật khẩu và xác nhận TOTP của ứng dụng mới. Tắt hoặc cấp lại mã dự phòng cần mật khẩu và TOTP hiện tại chưa dùng. Đăng nhập bằng mã dự phòng hợp lệ cấp phiên POS và cho phép thay ứng dụng trong 10 phút sau khi xác minh lại mật khẩu. Chỉ lưu seed đã mã hóa và hash mã dự phòng. Giữ seed và mã thô ngoài log, cache và hồ sơ trả về. Với tài khoản đã bật MFA, mã thiếu, sai hoặc đã dùng trả `401` khi đăng nhập. Phiên không có xác nhận MFA bị từ chối trên REST, refresh và Socket.io.
- **Single-Session (`active_session_id`):**
  - Nếu tài khoản đang có kết nối socket online (`isSessionOnline(activeSessionId)`) và `force !== true` → trả `409 Conflict` (`AUTH_SESSION_CONFLICT_ONLINE`).
  - Khi đăng nhập thành công (`force: true` hoặc phiên cũ offline): sinh `active_session_id` mới, lưu IP/thiết bị/User-Agent, phát `session:revoked` tới room `user_session_{oldSid}` để đá phiên cũ tức thì và ghi `AuditLog`.
- **`accessToken`:** TTL `15m`, Header `Authorization: Bearer <token>`, claims `{ sub, tokenType: 'access', sid }`.
- **Ranh giới token:** JWT dùng HS256, issuer riêng từng môi trường và audience riêng theo tác vụ. Access và refresh dùng hai khóa dẫn xuất HKDF khác nhau. QR mang về dùng khóa MAC khác với IAM. Chuyển sang cơ chế khóa mới hoặc xoay khóa không có khoảng chấp nhận khóa cũ.
- **Cookie làm mới:** TTL JWT `7d`, đối khớp `active_session_id` qua `POST /api/v1/auth/refresh`. Production dùng `__Host-refreshToken`, `Secure`, `HttpOnly`, `SameSite=Strict`, `Path=/` và không đặt `Domain`. Phiên chỉ có cookie tên cũ cần đăng nhập lại. HTTP phát triển dùng cookie riêng `refreshToken` theo đường dẫn auth.
- **Trạng thái staff trong trình duyệt:** Access token, danh tính và quyền chỉ ở bộ nhớ. Khi nạp trang staff, phục hồi bằng API refresh trước khi hiển thị route có RBAC. Tín hiệu giữa các tab chứa trạng thái đăng nhập hoặc đăng xuất và giá trị ngẫu nhiên. Tab nhận dọn cache phiên cũ và chỉ nhận danh tính mới từ API. Đăng xuất cục bộ cũng chặn lần tự khôi phục sau tải lại khi mất mạng.
- **Origin của thao tác phiên:** Login, refresh và logout do trình duyệt gửi phải có `Origin` hợp lệ theo cấu hình CORS. API trả `403 AUTH_ORIGIN_NOT_ALLOWED` trước khi cấp, gia hạn hoặc kết thúc phiên nếu origin không được duyệt. Client tự động không gửi cookie hoặc Fetch Metadata vẫn dùng được refresh token trong body hoặc access token qua Bearer để logout.
- **Thời hạn phiên:** Nhân viên mặc định đăng nhập lại sau 6 giờ không hoạt động hoặc tối đa 16 giờ; Super Admin mặc định áp dụng 1 giờ và 12 giờ (cấu hình được trong khoảng `1m`–`7d` qua `FNB_STAFF_SESSION_IDLE_TTL`, `FNB_STAFF_SESSION_ABSOLUTE_TTL`, `FNB_SUPERADMIN_SESSION_IDLE_TTL`, `FNB_SUPERADMIN_SESSION_ABSOLUTE_TTL`). API, refresh, Socket.io và Web Push dùng cùng thời hạn phía máy chủ. `POST /api/v1/auth/session/activity` cần access token của phiên hiện hành và chỉ kéo dài giới hạn không hoạt động. Refresh, polling và đổi mật khẩu không đặt lại mốc bắt đầu của phiên.
- **Mật khẩu:** Cấp tài khoản, tạo nhân sự kèm tài khoản, đặt lại và tự đổi dùng chung chính sách mật khẩu mới từ 15 đến 128 ký tự Unicode. Kiểm danh sách phổ biến và từ khóa theo tài khoản/cửa hàng ở backend. Mật khẩu mới dùng scrypt có phiên bản và salt ngẫu nhiên. Hash bcrypt hiện có vẫn dùng được khi đăng nhập. Tài khoản không tồn tại hoặc đã khóa chạy một phép băm đối chứng.
- **Rate Limiting:** `RateLimitGuard` (global `APP_GUARD`) tách riêng bucket cho `/auth/refresh` và `/auth/login` để tránh `429` khi nhiều thiết bị dùng chung Wi-Fi quán.

---

- Khi đăng xuất, nếu access token và cookie refresh đều xác thực nhưng thuộc hai phiên khác nhau, trả `409 AUTH_SESSION_COOKIE_MISMATCH` và bảo toàn cookie đang dùng. Kiểm ca tab cũ đăng xuất sau khi một tài khoản khác vào cùng trình duyệt.

## 2. RBAC Permission Model — 14 Nhóm Quyền (`rbac.schema.ts`)

`UserPermissionsSchema` (có `normalizeLegacyPermissions` tự chuyển đổi dữ liệu cũ `mdm.write` / `rbac.manage`):

| # | Module Key | Quyền chi tiết (`boolean`) |
|:-:|:---|:---|
| 1 | `dashboard` | `view`, `viewProfit`, `export` |
| 2 | `pos` | `view`, `create`, `update`, `delete`, `deleteDrafts` *(strict)*, `splitKitchen`, `tableAction`, `checkout`, `qrSecurity` *(strict)*, `manualDiscount` *(strict)*, `openCashDrawer` *(strict)*, `configureDevicePrinter` *(strict)* |
| 3 | `menu` | `view`, `create`, `update`, `delete`, `manageStations`, `manageCategories`, `import`, `export` |
| 4 | `invoices` | `view`, `reprint`, `update` *(gửi yêu cầu sửa PTTT)*, `approve` *(duyệt/từ chối sửa PTTT)*, `void` *(huỷ đơn PAID, `voidReason >= 10`)*, `export` |
| 5 | `inventory` | `view`, `create`, `update`, `delete`, `export` |
| 6 | `cashflow` | `view`, `create` *(chốt ca)*, `compensate` *(bù chênh lệch)*, `config` *(ngân sách đầu ca)*, `export` |
| 7 | `employees` | `view`, `create`, `update`, `delete`, `export` |
| 8 | `schedules` | `view`, `create`, `update`, `delete`, `export` |
| 9 | `payroll` | `view`, `update`, `config`, `export` |
| 10 | `discounts` | `view`, `create`, `update`, `delete` |
| 11 | `mdm` | `view`, `create`, `update`, `delete` |
| 12 | `rbac` | `view`, `create`, `update`, `resetPassword` |
| 13 | `paymentQr` | `view`, `create`, `update`, `delete` |
| 14 | `settings` | `view`, `update` |

### Decorators & `RbacGuard` (`apps/api-server/src/common/decorators/permissions.decorator.ts`)
- `/system-errors` và API quản trị sự cố yêu cầu Super Admin. Không suy quyền đọc nhật ký từ quyền gửi báo lỗi.
- `/handbook` yêu cầu đăng nhập. Lọc theo quyền từng mục và kiểm tra lại khi tải ảnh trực tiếp. Không cấp quyền thao tác nghiệp vụ chỉ vì người dùng xem được hướng dẫn.
- 3 Decorators chuẩn: `@RequirePermission(module, action)`, `@RequireAnyPermission(...reqs)`, `@SuperAdminOnly()`.
- **Cô lập phòng WebSocket theo RBAC (`PosSocketGateway` — chuẩn Pentest `F-01`):** `staffBusinessRooms()` chỉ join staff vào đúng các phòng trong 12 `STAFF_BUSINESS_ROOMS` (`pos`, `dashboard`, `invoices`, `cashflow`, `inventory`, `discounts`, `paymentQr`, `employees`, `schedules`, `payroll`, `mdm`, `rbac`) tương ứng với quyền `:view === true` (hoặc tất cả nếu `isSuperAdmin`). Khi Admin đổi quyền (`account:permissions_updated`), gateway gọi `socketsLeave`/`socketsJoin` động; khi thu hồi/hết phiên (`session:revoked`), gateway tước toàn bộ 12 phòng + `user_account_{id}` rồi ngắt kết nối.
- Luồng kiểm tra:
  1. `JwtAuthGuard` (Tầng 1): Thiếu token / token hỏng / hết hạn / phiên bị thu hồi → **`401 Unauthorized`** (**NEVER** `403`).
  2. `RbacGuard` (Tầng 2): `user.isSuperAdmin === true` → **ALLOW** (bypass toàn bộ).
  3. Nếu `@SuperAdminOnly()` → **`403 Forbidden`** (`RBAC_SUPER_ADMIN_REQUIRED`).
  4. Kiểm tra `permissions[module][action] === true` (chỉ fallback sang `pos.create || pos.update` cho 3 sub-action `splitKitchen`, `tableAction`, `checkout` khi key chưa khai báo; `deleteDrafts`, `qrSecurity`, `manualDiscount`, `openCashDrawer`, `configureDevicePrinter` kiểm tra **strict**). Thiếu quyền → **`403 Forbidden`** (`RBAC_PERMISSION_DENIED`, **NEVER** `401`).

### Mapping Endpoints Chính (xem bảng đầy đủ tại `docs/bmad/02-RBAC-And-MDM-Matrix.md` §5)
- `GET /api/v1/mdm/lookup` → **`JwtAuthGuard` (`AuthenticatedOnly` — Hard Invariant 8)**, KHÔNG đòi quyền `mdm:*`.
- `GET/POST/PUT/DELETE /api/v1/mdm` → `mdm:view|create|update|delete`.
- `GET /api/v1/users` → `rbac:view` (ẩn IP/thiết bị phiên đối với non-SuperAdmin).
- `POST /api/v1/users`, `PUT /api/v1/users/:id`, `PUT /api/v1/users/:id/permissions`, `POST /api/v1/users/:id/reset-password`, `GET /api/v1/users/:id/session-history`, `POST /api/v1/users/:id/revoke-session` → **`@SuperAdminOnly()`**.
- Trong production, đổi tên đăng nhập, đổi nhân sự liên kết và đặt lại mật khẩu qua `/users` yêu cầu Super Admin bật MFA và nhập mã TOTP chưa dùng. Xác minh phiên, tiêu thụ mã và ghi thay đổi trong cùng giao dịch. Phiên hợp lệ chưa bật MFA, thiếu mã hoặc mã sai nhận `403`. Phiên hết hiệu lực nhận `401`.
- `GET /api/v1/audit-logs/:module` → `JwtAuthGuard` + quyền `view` của module tương ứng (`MENU` chấp nhận `menu:view || pos:view`; `RBAC` chỉ Super Admin; `EMPLOYEES` ẩn `metadata`/IP/thiết bị khi thiếu `employees:update` và không phải Super Admin; `ipAddress`/`deviceLabel` chỉ trả cho Super Admin). `DashboardService.loadRecentAuditLogs` áp dụng cùng quy tắc phạm vi và che dữ liệu nhạy cảm.
- `GET/PUT/PATCH/DELETE /api/v1/profile/*` & `GET /api/v1/store-messages` → `AuthenticatedOnly`.
- `GET /api/v1/profile` trả thông tin phiên hiện tại của chính tài khoản, không trả SID. `POST /api/v1/profile/session/revoke` chỉ thu hồi phiên được xác thực của chính người dùng. Yêu cầu mật khẩu hiện tại và mã TOTP chưa dùng nếu phiên thuộc chính sách MFA. Thu hồi thành công vô hiệu REST, refresh, Socket.io và thông báo của phiên cũ, đồng thời giữ `ui_preferences`.

---

## 3. HTTP Status Code Rules (Hard Invariant 8)

| Code | Khi nào | Ví dụ |
|------|---------|-------|
| `401` | Thiếu token, token hỏng/hết hạn, sai mật khẩu, phiên single-session bị thu hồi | `AUTH_TOKEN_EXPIRED`, `AUTH_SESSION_REVOKED` |
| `403` | Đã xác thực hợp lệ nhưng thiếu quyền / không phải Super Admin | `RBAC_PERMISSION_DENIED`, `RBAC_SUPER_ADMIN_REQUIRED` |
| `404` | Resource không tồn tại | Order/Employee/Discount ID không tồn tại |
| `409` | Xung đột phiên online hoặc vi phạm quy tắc nghiệp vụ | `AUTH_SESSION_CONFLICT_ONLINE`, `AUTH_SESSION_COOKIE_MISMATCH`, `POS_TABLE_NOT_AVAILABLE`, `PAYMENT_QR_IN_USE` |
| `422` | Sai Zod Schema validation | `VALIDATION_FAILED` |

---

## 4. Super Admin & 4 Tài khoản Seed Chuẩn (`seed-data.ts`)

- 4 tài khoản của chế độ demo biệt lập (mật khẩu demo mặc định `Password@123`): `superadmin` (`isSuperAdmin: true`), `admin` (quản lý vận hành), `adminview` (chỉ xem & xuất báo cáo), `thungan` (thu ngân quầy).
- Trên UI `/rbac`: tách riêng **Drawer Thông tin tài khoản** (`username`, `roleLabel`, liên kết nhân sự, `isActive`) và **Drawer Phân quyền** (14 nhóm quyền, đẩy realtime qua `account:permissions_updated`). Tài khoản Super Admin luôn readonly, không thể tự hạ quyền hay vô hiệu hoá.

---

## 5. Nhân sự (1-1), Bảng công & Bảng tính lương (`HrScheduleModule`)

### 5.1. Liên kết Employee ↔ User (Strict 1-1) & Short Name
- `users.employee_id` là `UNIQUE FK → employees.id`. Danh sách `/employees` hiển thị ánh xạ tài khoản liên kết; hồ sơ `/profile` đọc/ghi đồng bộ về `employees`.
- `GET /employees` trả dữ liệu tóm tắt, gồm năm sinh và trạng thái. `GET /employees/:id` yêu cầu `employees:view` và trả hồ sơ đầy đủ khi có thêm `employees:update` hoặc là Super Admin. Người chỉ có quyền xem nhận bản tóm tắt và phần lịch sử nhân sự không chứa chi tiết thay đổi.
- `GET /employees/export` yêu cầu cả `employees:view` và `employees:export`. Backend chọn các trường cho Excel và dùng cùng bộ lọc với bảng nhân sự.
- Thuật toán `generateShortName`: `"Nguyễn Văn Anh"` → `"V.Anh"`; khi trùng → `"N.V.Anh (#12)"`.
- Hỗ trợ tạm ngưng/khôi phục (`PATCH /api/v1/employees/:id/status`) và xoá vĩnh viễn (`DELETE /api/v1/employees/:id/permanent` khi chưa có phát sinh).

### 5.2. Bảng công Tuần (`/schedules`)
- API: `GET /api/v1/schedules?weekStartDate=...`, `PUT /api/v1/schedules/bulk-save`, `POST /api/v1/schedules/copy-previous-week`.
- Mỗi ô hỗ trợ 2 chế độ chấm công: **`FULL_SHIFT`** (đủ ca) và **`CUSTOM_HOURS`** (`startTime`–`endTime`).
- **Nhiều khung giờ lệch trên `Part-time` (Story 29):** Chỉ áp dụng cho ô `Part-time` (không bật trên `Full-time`). Mỗi nhân viên được phép khai báo **tối đa 4 khung giờ** (`segments?: { startTime, endTime }[]`, dùng chung `@fnb/shared` `validateScheduleTimeSegments`): chặn chặt `422` khi chồng lấn, khung 0 phút (`startTime === endTime`), vượt 4 khung hoặc tổng > 24h; tự sắp xếp tăng dần theo giờ bắt đầu khi lưu (vẫn giữ tương thích ngược JSONB 1 khung không có `segments`); hỗ trợ **khung cuối cùng qua nửa đêm** (ví dụ `09:00–12:00, 21:00–01:00`) miễn không chồng sang khung đầu ngày. `copyPreviousWeek`, `getOwnScheduleWeek`, xuất Excel và AuditLog đều bảo toàn đầy đủ danh sách khung giờ.
- **Unsaved Changes Guard:** Bắt buộc cài đủ 2 lớp (`beforeunload` + React Router blocker + cảnh báo chuyển tuần khi chưa lưu).
- **Edge case `EC-HR-02`:** Nhân viên đã `is_deleted = true` vẫn hiển thị xám mờ kèm `(Đã nghỉ)` trên bảng công & bảng lương, không gây crash.

### 5.3. Bảng tính Lương (`/payroll`)
- API: `GET /api/v1/payroll?fromDate=&toDate=`, `PUT /api/v1/payroll/config` (`payroll:config`), `PUT /api/v1/payroll/employees/:employeeId` (`payroll:update`).
- **Ứng lương (Sổ phiếu theo từng đợt — `salary_advances`):**
  - API (dùng chung quyền `payroll:view` / `payroll:update`): `GET /api/v1/payroll/employees/:employeeId/advances?fromDate=&toDate=`, `POST /api/v1/payroll/employees/:employeeId/advances`, `PUT /api/v1/payroll/advances/:advanceId`, `DELETE /api/v1/payroll/advances/:advanceId` (xoá mềm).
  - Mỗi phiếu lưu `advanceDate`, `amount` (`DECIMAL(12,2) > 0`), `paymentMethod` (`'TRANSFER' | 'CASH'`, mặc định `'TRANSFER'`), `note` tuỳ chọn.
  - **Bảo toàn chi phí & Độc lập Kết ca:** `totalSalary` (Tổng lương) vẫn giữ là chi phí nhân sự gốc cho Lợi nhuận trên Dashboard (`buildProfitKpi`); ứng lương **KHÔNG** trừ vào tiền két Kết ca (Hard Invariant 6). `totalAdvances` tự cộng dồn theo `[fromDate, toDate]` và `netSalary = totalSalary - totalAdvances` (cho phép số âm khi ứng vượt lương tạm tính, hiển thị cảnh báo không chặn trong form).
  - **EC-HR-02:** Nhân viên `is_deleted = true` có phát sinh ứng lương trong kỳ vẫn hiển thị xám mờ `(Đã nghỉ)` trên `/payroll`.
  - Mọi thao tác tạo/sửa/xoá phiếu ứng ghi `AuditLog` (`module: 'PAYROLL'`, `schemaVersion: 2`) và phát `payroll:updated`.
- Tự tổng hợp `scheduleFullShiftDays` và `scheduleCustomHours` từ `work_schedules` (cộng dồn **tổng số phút nguyên** qua toàn bộ `segments` trong kỳ rồi mới chia `60` làm tròn 2 chữ số để không lệch số lẻ `0.01h`); hỗ trợ `FULL_TIME` (mặc định `7.000.000đ / 28 công / 12h`) và `PART_TIME` (mặc định `25.000đ/giờ`), ghi đè công/giờ, lương riêng và thưởng/phạt (`bonusOrAdjustment`).
- Giao diện Bảng / Thẻ (`BaseTable`) và xuất Excel tách rõ **`Tổng lương`**, **`Đã ứng`** (bấm mở Dialog lịch sử ứng lương), **`Thực lĩnh`** và cột **`Ghi chú`** (`row.note`, 2-line clamp + tooltip trên Bảng, hiển thị đầy đủ trên Thẻ, `"—"` khi trống).
