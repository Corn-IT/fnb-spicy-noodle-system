# API HTTP của hệ thống POS

Danh mục đối chiếu 161 cặp phương thức và đường dẫn trong 26 controller tại `96ac350`. Mỗi dòng ghép method, URL, dữ liệu đầu vào và điều kiện truy cập khai báo tại controller. Tên handler dẫn tới logic xử lý và kiểu kết quả.

## Điều phối bàn và thanh toán

- [TableActionRequestSchema](../../packages/shared/src/schemas/order.schema.ts) yêu cầu lý do cho mỗi thao tác. Chỉ `TO_TAKEAWAY` bỏ bàn đích. Chỉ `SPLIT_TO_TABLE` nhận `items` và yêu cầu ít nhất một lựa chọn, không lặp `orderItemId`.
- [TableTransferService](../../apps/api-server/src/modules/pos/table-transfer.service.ts) từ chối tách sang bàn khác nếu chưa gỡ giảm giá. Khác với tách thanh toán, thao tác này tạo đơn độc lập, chưa thu tiền. Bàn đang giữ sau thanh toán chỉ cho phép `MOVE` và `SWAP`.
- Đơn mang về đang mở gọi `POST /api/v1/pos/orders/:id/table-action` với `action=SWAP` và bàn đích tồn tại trả HTTP 409, `code=POS_TAKEAWAY_CANNOT_SWAP`. Bàn trống và bàn đang phục vụ cho cùng kết quả. Chọn `MOVE` để gán bàn trống hoặc `MERGE` để gộp vào đơn tại bàn.
- [Khi thu trọn đơn](../../apps/api-server/src/modules/pos/helpers/pos-billing.helper.ts), kiểm tra trạng thái bàn ngoài trạng thái hóa đơn. `PAID` vẫn có thể đi cùng `HOLDING`. Dùng `POST /api/v1/pos/orders/:id/table-hold/release` khi khách rời bàn. Nếu có đơn chờ được đôn lên, bàn chưa trống.

## Quy ước cho client

- REST của ứng dụng dùng tiền tố `/api/v1`. API nghiệp vụ nội bộ dùng `/internal/biz` qua Unix socket và các quyền riêng của dịch vụ gọi. Metrics kiểm tra loopback. Caddy chặn truy cập công khai tới các đường nội bộ.
- Client nhân viên gửi access token. Đăng nhập trả access token và thông tin người dùng, còn refresh token được đặt bằng cookie. Các handler IAM còn kiểm tra origin và trạng thái phiên. Token thiếu, hết hạn hoặc bị thu hồi trả 401. Thiếu quyền trên phiên hợp lệ trả 403.
- Body và query có tên schema được parse bằng Zod. Khi thất bại, API trả 422 với mã `VALIDATION_FAILED` và lỗi theo trường. Lỗi chuẩn có `statusCode`, `error`, `message`, có thể kèm `code`, `details`, `requestId`. [Hợp đồng dùng chung](../../packages/shared/src/schemas/api-error.schema.ts) · [Bộ lọc lỗi](../../apps/api-server/src/common/filters/global-exception.filter.ts)
- Cùng một đường dẫn tạm tính, GET/HEAD đọc phiếu và POST phát phiếu. Muốn in lại bếp, gọi endpoint reprint. Gọi lại split-kitchen khi hết món mới trả danh sách phiếu rỗng. [Luồng POS](../../apps/api-server/src/modules/pos/pos.controller.ts)
- Cột truy cập ghi guard và metadata khai báo. Các kiểm tra sản phẩm, QR, MFA, session, quyền theo dữ liệu và điều kiện trước khi ghi vẫn nằm trong handler hoặc service. RateLimitGuard được đăng ký toàn cục. [AppModule](../../apps/api-server/src/app.module.ts)

## Thiết kế API khi tích hợp một màn hình

1. **Chọn method theo tác động.** Đọc danh sách, xem chi tiết hoặc đọc tạm tính dùng GET. Các hành động nghiệp vụ có đường dẫn riêng như `split-kitchen`, `checkout`, `reprint-kitchen`. Khi in phiếu tạm tính có cấp người nhận, client dùng POST. Ở danh mục dùng chung, DELETE đánh dấu ngừng sử dụng theo service. [Controller MDM](../../apps/api-server/src/modules/mdm/mdm.controller.ts) · [Controller POS](../../apps/api-server/src/modules/pos/pos.controller.ts)
2. **Dùng đúng schema của endpoint.** ID số phải là số nguyên dương khi dùng `IdSchema`. Ngày lịch và thời điểm ISO có schema riêng. Các endpoint dùng `PaginationFields` mặc định trang 1, 20 dòng, tối đa 100 dòng mỗi trang. Với API dùng `MoneyAmountSchema`, số tiền hữu hạn, không âm và tối đa hai chữ số thập phân. [Schema chung](../../packages/shared/src/schemas/common.schema.ts)
3. **Xử lý quyền ở cả hai lớp.** Guard kiểm quyền vào endpoint, service có thể thu hẹp phạm vi dữ liệu theo tài khoản. Client có thể dùng cùng HTTP 200 để hiển thị dữ liệu đầy đủ, dữ liệu giới hạn hoặc trạng thái rỗng. Dashboard là ví dụ có trường `meta` mô tả phạm vi. [Dashboard](../../apps/api-server/src/modules/dashboard/helpers/dashboard-daily-sales.helper.ts)
4. **Xử lý retry theo thao tác.** Khi sửa nháp, gửi `expectedRevision` của phiên bản đã đọc. Nếu có xung đột, tải lại để người dùng xem thay đổi. Khi gửi lại **cùng lần nộp nháp**, dùng lại `idempotencyKey` để lấy đúng đơn đã tạo. Với thanh toán đã mất phản hồi, đọc lại trạng thái đơn trước khi quyết định hành động. [Logic nháp](../../apps/api-server/src/modules/pos/helpers/pos-drafts.helper.ts)
5. **Ghi nhận lỗi có thể tra được.** Middleware tạo UUID cho từng request và trả header `X-Request-Id`. Khi báo lỗi từ giao diện, ghi method, URL đã bỏ tham số nhạy cảm, HTTP status, `code` và request ID. API client có timeout mặc định 15 giây, phối hợp refresh theo phiên và phân biệt lỗi phiên với lỗi phân quyền. [Middleware](../../apps/api-server/src/common/middleware/request-id.middleware.ts) · [API client](../../apps/web-app/src/lib/api-client.ts)

### Ví dụ tích hợp

**Tra đơn vị cho combobox.** Gửi `GET /api/v1/mdm/lookup?category=UNIT&page=1&limit=20` với Bearer token của nhân viên. Kết quả là một mảng. Trang quản trị gọi `GET /api/v1/mdm?category=UNIT&page=1&limit=20` với quyền `mdm.view` và nhận object gồm `page`, `limit`, `total`, `items`. Khi viết client, phân biệt hai kiểu kết quả ngay cả khi dùng chung schema query. [MdmController](#mdmcontroller) · [MdmService](../../apps/api-server/src/modules/mdm/mdm.service.ts)

**Gửi giỏ lưu tạm thành đơn.** Thu ngân có `pos.create` gửi `POST /api/v1/pos/drafts/:id/submit`, thay `:id` bằng ID giỏ và lấy revision từ lần đọc gần nhất. Ví dụ body khi revision bằng 2:

```json
{"expectedRevision": 2, "idempotencyKey": "training-draft-submit-0001"}
```

Client tạo khoá mới cho mỗi ý định gửi và giữ khoá đó nếu phải gửi lại cùng lần. Thành công trả `draftId`, `order`, `idempotentReplay`. Revision cũ gây xung đột, client tải lại giỏ trước khi tiếp tục. [Schema](../../packages/shared/src/schemas/order.schema.ts) · [Xử lý gửi nháp](../../apps/api-server/src/modules/pos/helpers/pos-drafts.helper.ts)

## Cách đọc hợp đồng và kết quả

- Các method trong bảng là khai báo trực tiếp trong source. HEAD của phiếu tạm tính đi qua GET của Express. Thao tác ghi như checkout, tạo phiếu hoặc đổi trạng thái có endpoint riêng. Khi cùng có GET và POST, chọn theo tác động nghiệp vụ của handler.
- `GET /api/v1/health` trả `status`, `database`, `timestamp` và `uptime`. Khi DB lỗi, handler vẫn trả body với `status: "error"` và `database: "disconnected"`. Probe cần kiểm hai giá trị trong body. [HealthController](../../apps/api-server/src/health/health.controller.ts)
- `POST /api/v1/auth/login` trả `accessToken`, `user` và có thể thêm `recoveryExpiresAt` sau đăng nhập bằng mã dự phòng. Trình duyệt giữ cookie refresh do máy chủ cấp. [IamController](../../apps/api-server/src/modules/iam/iam.controller.ts)
- `GET /api/v1/dashboard/daily-item-sales` kiểm `dashboard:view` ở controller rồi giới hạn dữ liệu tại service. Dựa vào `meta.canViewSales` và chế độ ẩn doanh thu khi hiển thị. [Logic phạm vi dữ liệu](../../apps/api-server/src/modules/dashboard/helpers/dashboard-daily-sales.helper.ts)
- In qua LAN yêu cầu Super Admin hoặc một trong các quyền `pos.view`, `invoices.view`, `invoices.reprint`, `settings.view`. Mở két thủ công cần `pos.openCashDrawer`, `settings.update` hoặc Super Admin (`driver`: `LAN_ESCPOS`, `RAWBT_USB` hoặc `LOCAL_BRIDGE`). Mở theo checkout kiểm cả grant, phiên thu ngân, hoá đơn PAID và số tiền mặt dương. Grant hết hiệu lực sau 120 giây hoặc sau lần sử dụng đầu tiên. [Controller POS](../../apps/api-server/src/modules/pos/pos.controller.ts) · [CashDrawerService](../../apps/api-server/src/modules/pos/cash-drawer.service.ts)
- `/internal/biz` dành cho client dịch vụ đã cấu hình. Cùng một URL overview, service có thể lọc các trường khác nhau cho báo cáo ngày, tuần và cảnh báo. [InternalBizController](../../apps/api-server/src/common/monitoring/internal-biz.controller.ts)

¹ Cột kết quả ghi mã thành công mặc định của Nest hoặc mã đặt tại handler. Với JSON dạng object, bảng nêu tối đa bảy tên trường cấp đầu theo kiểu trả về của TypeScript. Kiểu hợp nhất có thể trả một trong nhiều dạng. Tệp, mảng và body rỗng được ghi riêng.

## AuditLogController

[Controller](../../apps/api-server/src/common/audit/audit-log.controller.ts)

| Method và URL | Body, query và tham số đường dẫn | Truy cập | Kết quả thành công¹ | Handler |
|---|---|---|---|---|
| `GET /api/v1/audit-logs/:module` | `Param 'module',` [AuditModuleSchema](../../packages/shared/src/schemas/audit-log.schema.ts#L21)<br>`Query` [AuditLogScopedQuerySchema](../../packages/shared/src/schemas/audit-log.schema.ts#L253) | `JwtAuthGuard` | HTTP 200 · `items`, `total`, `page`, `limit` | [listByModule](../../apps/api-server/src/common/audit/audit-log.controller.ts#L24) |
| `GET /api/v1/audit-logs` | `Query` [AuditLogFilterQuerySchema](../../packages/shared/src/schemas/audit-log.schema.ts#L265) | `JwtAuthGuard` | HTTP 200 · `items`, `total`, `page`, `limit` | [list](../../apps/api-server/src/common/audit/audit-log.controller.ts#L37) |

Mỗi bản ghi mới trả `metadata.schemaVersion = 2` (`operationType`, `subject`, `reason`, `changes` Trước/Sau theo nhóm, `context` cho `EVENT`). Quyền xem lọc theo phân hệ: `MENU` chấp nhận `menu:view` hoặc `pos:view`, `RBAC` chỉ Super Admin, `EMPLOYEES` ẩn `metadata`/IP/thiết bị nếu người gọi thiếu `employees:update` và không phải Super Admin, còn `ipAddress`/`deviceLabel` chỉ trả cho Super Admin. [Quy ước kiểm toán](../../.agents/rules/06-error-handling-and-logging.md#4-audit-logging-auditlogmodule--audit_logs)

## InternalBizController

[Controller](../../apps/api-server/src/common/monitoring/internal-biz.controller.ts)

| Method và URL | Body, query và tham số đường dẫn | Truy cập | Kết quả thành công¹ | Handler |
|---|---|---|---|---|
| `GET /internal/biz/overview` | `Query` [DashboardQuerySchema](../../packages/shared/src/schemas/dashboard.schema.ts#L51) | Quyền báo cáo theo dịch vụ | HTTP 200 · Nhiều dạng kết quả, xem handler | [getOverview](../../apps/api-server/src/common/monitoring/internal-biz.controller.ts#L65) |
| `GET /internal/biz/daily-items` | `Query` [DashboardItemSalesQuerySchema](../../packages/shared/src/schemas/dashboard.schema.ts#L56) | Quyền báo cáo theo dịch vụ | HTTP 200 · `meta`, `summary`, `categories`, `stations`, `items` | [getDailyItems](../../apps/api-server/src/common/monitoring/internal-biz.controller.ts#L108) |
| `GET /internal/biz/payroll` | `Query` [PayrollQuerySchema](../../packages/shared/src/schemas/hr-schedule.schema.ts#L214) | Quyền báo cáo theo dịch vụ | HTTP 200 · `fromDate`, `toDate`, `summary`, `items` | [getPayroll](../../apps/api-server/src/common/monitoring/internal-biz.controller.ts#L118) |
| `GET /internal/biz/schedule` | `Query` [ScheduleWeekQuerySchema](../../packages/shared/src/schemas/hr-schedule.schema.ts#L152) | Quyền báo cáo theo dịch vụ | HTTP 200 · `weekStartDate`, `cells` | [getSchedule](../../apps/api-server/src/common/monitoring/internal-biz.controller.ts#L134) |
| `GET /internal/biz/cashflow/preview` | — | Quyền báo cáo theo dịch vụ | HTTP 200 · `settlementDate`, `shiftName`, `blindMode`, `openingBudget`, `totalCashSales`, `totalTransferSales`, `totalCashImports`… | [getCashflowPreview](../../apps/api-server/src/common/monitoring/internal-biz.controller.ts#L150) |
| `GET /internal/biz/cashflow/settlements` | `Query` [CashflowSettlementFilterQuerySchema](../../packages/shared/src/schemas/cashflow.schema.ts#L54) | Quyền báo cáo theo dịch vụ | HTTP 200 · `page`, `limit`, `total`, `items` | [getCashflowSettlements](../../apps/api-server/src/common/monitoring/internal-biz.controller.ts#L157) |
| `GET /internal/biz/void-alerts` | — | Quyền báo cáo theo dịch vụ | HTTP 200 · `items` | [getVoidAlerts](../../apps/api-server/src/common/monitoring/internal-biz.controller.ts#L174) |

## InternalMetricsController

[Controller](../../apps/api-server/src/common/monitoring/internal-metrics.controller.ts)

| Method và URL | Body, query và tham số đường dẫn | Truy cập | Kết quả thành công¹ | Handler |
|---|---|---|---|---|
| `GET /internal/metrics` | `Query 'reset'` | Loopback | HTTP 200 · `status`, `uptimeSeconds`, `rssMb`, `heapUsedMb`, `heapTotalMb`, `loadAvg1m`, `loadAvg5m`… | [getMetrics](../../apps/api-server/src/common/monitoring/internal-metrics.controller.ts#L17) |

## HealthController

[Controller](../../apps/api-server/src/health/health.controller.ts)

| Method và URL | Body, query và tham số đường dẫn | Truy cập | Kết quả thành công¹ | Handler |
|---|---|---|---|---|
| `GET /api/v1/health` | — | Xem điều kiện trong handler | HTTP 200 · `status`, `timestamp`, `database`, `uptime` | [check](../../apps/api-server/src/health/health.controller.ts#L9) |

## AiAssistantController

[Controller](../../apps/api-server/src/modules/ai-assistant/ai-assistant.controller.ts)

| Method và URL | Body, query và tham số đường dẫn | Truy cập | Kết quả thành công¹ | Handler |
|---|---|---|---|---|
| `GET /api/v1/ai-assistant/status` | `Query 'clientSessionId'`<br>`Query 'module'` | `JwtAuthGuard` | HTTP 200 · `activeEngines`, `modeSummary`, `canChat`, `quotaStatus`, `suggestions`, `greeting`, `sessionTurnCount`… | [getStatus](../../apps/api-server/src/modules/ai-assistant/ai-assistant.controller.ts#L26) |
| `POST /api/v1/ai-assistant/chat` | `Body` [AiChatRequestSchema](../../packages/shared/src/schemas/ai-assistant.schema.ts#L132) | `JwtAuthGuard` | HTTP 200 · `reply`, `route`, `intentId`, `period`, `persona`, `tokensUsed`, `latencyMs`… | [chat](../../apps/api-server/src/modules/ai-assistant/ai-assistant.controller.ts#L36) |
| `POST /api/v1/ai-assistant/reset` | `Body` [AiResetRequestSchema](../../packages/shared/src/schemas/ai-assistant.schema.ts#L183) | `JwtAuthGuard` | HTTP 200 · `cleared` | [reset](../../apps/api-server/src/modules/ai-assistant/ai-assistant.controller.ts#L45) |

## CashflowController

[Controller](../../apps/api-server/src/modules/cashflow/cashflow.controller.ts)

| Method và URL | Body, query và tham số đường dẫn | Truy cập | Kết quả thành công¹ | Handler |
|---|---|---|---|---|
| `GET /api/v1/cashflow/preview` | — | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('cashflow', 'view')` | HTTP 200 · `settlementDate`, `shiftName`, `blindMode`, `openingBudget`, `totalCashSales`, `totalTransferSales`, `totalCashImports`, `counterSettlingSummary`… | [preview](../../apps/api-server/src/modules/cashflow/cashflow.controller.ts#L27) |
| `GET /api/v1/cashflow/settlements` | `Query` [CashflowSettlementFilterQuerySchema](../../packages/shared/src/schemas/cashflow.schema.ts#L54) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('cashflow', 'view')` | HTTP 200 · `page`, `limit`, `total`, `items` | [settlements](../../apps/api-server/src/modules/cashflow/cashflow.controller.ts#L33) |
| `POST /api/v1/cashflow/settle` | `Body` [CreateSettlementRequestSchema](../../packages/shared/src/schemas/cashflow.schema.ts#L41) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('cashflow', 'create')` | HTTP 201 · `createdAt`, `closedByUsername`, `closedByName`, `note`, `closedBy`, `denominationsDetail`, `originalCountedCash`… | [settle](../../apps/api-server/src/modules/cashflow/cashflow.controller.ts#L39) |
| `POST /api/v1/cashflow/settlements/:id/compensate` | `Param 'id', ParseIntPipe`<br>`Body` [CompensateSettlementRequestSchema](../../packages/shared/src/schemas/cashflow.schema.ts#L70) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('cashflow', 'compensate')` | HTTP 201 · `createdAt`, `closedByUsername`, `closedByName`, `note`, `closedBy`, `denominationsDetail`, `originalCountedCash`… | [compensate](../../apps/api-server/src/modules/cashflow/cashflow.controller.ts#L48) |
| `PUT /api/v1/cashflow/default-budget` | `Body` [UpdateDefaultBudgetSchema](../../packages/shared/src/schemas/cashflow.schema.ts#L65) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('cashflow', 'config')` | HTTP 200 · `openingBudget` | [setDefaultBudget](../../apps/api-server/src/modules/cashflow/cashflow.controller.ts#L58) |

## DashboardController

[Controller](../../apps/api-server/src/modules/dashboard/dashboard.controller.ts)

| Method và URL | Body, query và tham số đường dẫn | Truy cập | Kết quả thành công¹ | Handler |
|---|---|---|---|---|
| `GET /api/v1/dashboard/overview` | `Query` [DashboardQuerySchema](../../packages/shared/src/schemas/dashboard.schema.ts#L51) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('dashboard', 'view')` | HTTP 200 · `meta`, `alerts`, `kpis`, `revenueSeries`, `paymentBreakdown`, `paymentQrAccounts`, `liveTables`… | [getOverview](../../apps/api-server/src/modules/dashboard/dashboard.controller.ts#L23) |
| `GET /api/v1/dashboard/daily-item-sales` | `Query` [DashboardItemSalesQuerySchema](../../packages/shared/src/schemas/dashboard.schema.ts#L56) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('dashboard', 'view')` | HTTP 200 · `meta`, `summary`, `categories`, `stations`, `items` | [getDailyItemSales](../../apps/api-server/src/modules/dashboard/dashboard.controller.ts#L32) |

## DiscountsController

[Controller](../../apps/api-server/src/modules/discounts/discounts.controller.ts)

| Method và URL | Body, query và tham số đường dẫn | Truy cập | Kết quả thành công¹ | Handler |
|---|---|---|---|---|
| `GET /api/v1/discounts` | `Query` [DiscountFilterQuerySchema](../../packages/shared/src/schemas/discount.schema.ts#L231) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('discounts', 'view')` | HTTP 200 · `page`, `limit`, `total`, `items` | [list](../../apps/api-server/src/modules/discounts/discounts.controller.ts#L39) |
| `POST /api/v1/discounts` | `Body` [CreateDiscountSchema](../../packages/shared/src/schemas/discount.schema.ts#L203) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('discounts', 'create')` | HTTP 201 · `id`, `code`, `name`, `valueType`, `value`, `maxDiscountAmount`, `scope`… | [create](../../apps/api-server/src/modules/discounts/discounts.controller.ts#L45) |
| `PUT /api/v1/discounts/:id` | `Param 'id', ParseIntPipe`<br>`Body` [UpdateDiscountSchema](../../packages/shared/src/schemas/discount.schema.ts#L209) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('discounts', 'update')` | HTTP 200 · `id`, `code`, `name`, `valueType`, `value`, `maxDiscountAmount`, `scope`… | [update](../../apps/api-server/src/modules/discounts/discounts.controller.ts#L54) |
| `PATCH /api/v1/discounts/:id/status` | `Param 'id', ParseIntPipe`<br>`Body` [ToggleDiscountStatusSchema](../../packages/shared/src/schemas/discount.schema.ts#L215) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('discounts', 'update')` | HTTP 200 · `id`, `code`, `name`, `valueType`, `value`, `maxDiscountAmount`, `scope`… | [toggleStatus](../../apps/api-server/src/modules/discounts/discounts.controller.ts#L64) |
| `DELETE /api/v1/discounts/:id` | `Param 'id', ParseIntPipe` | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('discounts', 'delete')` | HTTP 200 · `deleted`, `archived` | [remove](../../apps/api-server/src/modules/discounts/discounts.controller.ts#L74) |

## EmployeesController

[Controller](../../apps/api-server/src/modules/hr-schedule/employees.controller.ts)

| Method và URL | Body, query và tham số đường dẫn | Truy cập | Kết quả thành công¹ | Handler |
|---|---|---|---|---|
| `GET /api/v1/employees` | `Query` [EmployeeFilterQuerySchema](../../packages/shared/src/schemas/hr-schedule.schema.ts#L50) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('employees', 'view')` | HTTP 200 · `page`, `limit`, `total`, `items` | [list](../../apps/api-server/src/modules/hr-schedule/employees.controller.ts#L30) |
| `GET /api/v1/employees/export` | `Query` [EmployeeFilterQuerySchema](../../packages/shared/src/schemas/hr-schedule.schema.ts#L50) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('employees', 'view')` | HTTP 200 · `page`, `limit`, `total`, `items` | [exportRows](../../apps/api-server/src/modules/hr-schedule/employees.controller.ts#L36) |
| `GET /api/v1/employees/:id` | `Param 'id', ParseIntPipe` | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('employees', 'view')` | HTTP 200 · `id`, `fullName`, `shortName`, `birthYear`, `phone`, `note`, `isDeleted`… / `user`, `position`, `specialty`, `id`, `note`, `createdAt`, `fullName`… | [get](../../apps/api-server/src/modules/hr-schedule/employees.controller.ts#L48) |
| `POST /api/v1/employees` | `Body` [CreateEmployeeSchema](../../packages/shared/src/schemas/hr-schedule.schema.ts#L36) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('employees', 'create')` | HTTP 201 · `user`, `position`, `specialty`, `id`, `note`, `createdAt`, `fullName`… | [create](../../apps/api-server/src/modules/hr-schedule/employees.controller.ts#L56) |
| `PUT /api/v1/employees/:id` | `Param 'id', ParseIntPipe`<br>`Body` [UpdateEmployeeSchema](../../packages/shared/src/schemas/hr-schedule.schema.ts#L42) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('employees', 'update')` | HTTP 200 · `user`, `position`, `specialty`, `id`, `note`, `createdAt`, `fullName`… | [update](../../apps/api-server/src/modules/hr-schedule/employees.controller.ts#L65) |
| `DELETE /api/v1/employees/:id` | `Param 'id', ParseIntPipe` | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('employees', 'delete')` | HTTP 200 · `id`, `isDeleted` | [delete](../../apps/api-server/src/modules/hr-schedule/employees.controller.ts#L75) |
| `DELETE /api/v1/employees/:id/permanent` | `Param 'id', ParseIntPipe` | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('employees', 'delete')` | HTTP 200 · `id`, `deleted` | [permanentDelete](../../apps/api-server/src/modules/hr-schedule/employees.controller.ts#L81) |
| `PATCH /api/v1/employees/:id/status` | `Param 'id', ParseIntPipe`<br>`Body` [SetEmployeeActiveStatusSchema](../../packages/shared/src/schemas/hr-schedule.schema.ts#L47) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('employees', 'update')` | HTTP 200 · `id`, `isDeleted`, `isActive` | [setStatus](../../apps/api-server/src/modules/hr-schedule/employees.controller.ts#L87) |

## PayrollController

[Controller](../../apps/api-server/src/modules/hr-schedule/payroll.controller.ts)

| Method và URL | Body, query và tham số đường dẫn | Truy cập | Kết quả thành công¹ | Handler |
|---|---|---|---|---|
| `GET /api/v1/payroll` | `Query` [PayrollQuerySchema](../../packages/shared/src/schemas/hr-schedule.schema.ts#L214) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('payroll', 'view')` | HTTP 200 · `fromDate`, `toDate`, `config`, `items` *(kèm `totalAdvances`, `advanceCount`, `netSalary`, `note`)*, `summary` *(kèm `totalSalary`, `totalAdvances`, `totalNetSalary`; tổng hợp `scheduleCustomHours` theo tổng phút nguyên qua mọi `segments` trong kỳ rồi chia `60`)* | [getSummary](../../apps/api-server/src/modules/hr-schedule/payroll.controller.ts#L38) |
| `PUT /api/v1/payroll/config` | `Body` [UpdatePayrollConfigSchema](../../packages/shared/src/schemas/hr-schedule.schema.ts#L211) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('payroll', 'config')` | HTTP 200 · `defaultBaseSalary`, `standardFullTimeDays`, `standardHoursPerDay`, `defaultPartTimeHourlyRate` | [updateConfig](../../apps/api-server/src/modules/hr-schedule/payroll.controller.ts#L44) |
| `PUT /api/v1/payroll/employees/:employeeId` | `Param 'employeeId', ParseIntPipe`<br>`Body` [UpdateEmployeePayrollSchema](../../packages/shared/src/schemas/hr-schedule.schema.ts#L224) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('payroll', 'update')` | HTTP 200 · `employeeId`, `fullName`, `shortName`, `isDeleted`, `positionName`, `specialtyName`, `shiftType`, `totalSalary`, `totalAdvances`, `advanceCount`, `netSalary`… / null | [updateEmployeePayroll](../../apps/api-server/src/modules/hr-schedule/payroll.controller.ts#L53) |
| `GET /api/v1/payroll/employees/:employeeId/advances` | `Param 'employeeId', ParseIntPipe`<br>`Query` [SalaryAdvanceListQuerySchema](../../packages/shared/src/schemas/hr-schedule.schema.ts#L254) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('payroll', 'view')` | HTTP 200 · `employeeId`, `fullName`, `shortName`, `fromDate`, `toDate`, `totalAdvances`, `items` | [listEmployeeAdvances](../../apps/api-server/src/modules/hr-schedule/payroll.controller.ts#L63) |
| `POST /api/v1/payroll/employees/:employeeId/advances` | `Param 'employeeId', ParseIntPipe`<br>`Body` [CreateSalaryAdvanceSchema](../../packages/shared/src/schemas/hr-schedule.schema.ts#L263) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('payroll', 'update')` | HTTP 201 · `SalaryAdvance` | [createEmployeeAdvance](../../apps/api-server/src/modules/hr-schedule/payroll.controller.ts#L72) |
| `PUT /api/v1/payroll/advances/:advanceId` | `Param 'advanceId', ParseIntPipe`<br>`Body` [UpdateSalaryAdvanceSchema](../../packages/shared/src/schemas/hr-schedule.schema.ts#L271) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('payroll', 'update')` | HTTP 200 · `SalaryAdvance` | [updateSalaryAdvance](../../apps/api-server/src/modules/hr-schedule/payroll.controller.ts#L82) |
| `DELETE /api/v1/payroll/advances/:advanceId` | `Param 'advanceId', ParseIntPipe` | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('payroll', 'update')` | HTTP 200 · `{ id, deleted: true }` *(xoá mềm)* | [deleteSalaryAdvance](../../apps/api-server/src/modules/hr-schedule/payroll.controller.ts#L92) |

## SchedulesController

[Controller](../../apps/api-server/src/modules/hr-schedule/schedules.controller.ts)

| Method và URL | Body, query và tham số đường dẫn | Truy cập | Kết quả thành công¹ | Handler |
|---|---|---|---|---|
| `GET /api/v1/schedules` | `Query` [ScheduleWeekQuerySchema](../../packages/shared/src/schemas/hr-schedule.schema.ts#L152) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('schedules', 'view')` | HTTP 200 · `weekStartDate`, `cells` *(kèm `attendances[].segments` nếu nhân viên Part-time có >= 2 khung giờ)*, `availableEmployees` | [getWeek](../../apps/api-server/src/modules/hr-schedule/schedules.controller.ts#L25) |
| `PUT /api/v1/schedules/bulk-save` | `Body` [BulkSaveScheduleRequestSchema](../../packages/shared/src/schemas/hr-schedule.schema.ts#L160) | `JwtAuthGuard, RbacGuard`<br>`RequireAnyPermission( { module: 'schedules', action: 'create' }, { module: 'schedules', action: 'update' }, { module: 'schedules', action: 'delete' }, )` | HTTP 200 · `weekStartDate`, `savedCells` *(hàng `Part-time` cho phép tối đa 4 khung `segments` không chồng lấn, tự sắp xếp tăng dần; `Full-time` tối đa 1 khung)* | [bulkSave](../../apps/api-server/src/modules/hr-schedule/schedules.controller.ts#L35) |
| `POST /api/v1/schedules/copy-previous-week` | `Body` [CopyPreviousWeekRequestSchema](../../packages/shared/src/schemas/hr-schedule.schema.ts#L178) | `JwtAuthGuard, RbacGuard`<br>`RequireAnyPermission( { module: 'schedules', action: 'create' }, { module: 'schedules', action: 'update' }, )` | HTTP 201 · `sourceWeekStartDate`, `targetWeekStartDate`, `copiedCells` | [copyPreviousWeek](../../apps/api-server/src/modules/hr-schedule/schedules.controller.ts#L47) |

## HandbookController

| Method | URL | Truy cập | Kết quả |
| --- | --- | --- | --- |
| GET | `/api/v1/handbook` | Phiên nhân viên, kiểm quyền theo từng mục | Danh mục, nội dung, ảnh và bài liên quan đã lọc cho tài khoản hiện tại. |
| GET | `/api/v1/handbook/images/:file` | Phiên nhân viên có quyền xem ảnh được mục cẩm nang tham chiếu | Tệp ảnh đúng MIME. Thiếu quyền trả `403`, tên tệp ngoài danh mục trả `404`. |

Cả hai endpoint yêu cầu access token và trả `401` khi phiên thiếu hoặc hết hiệu lực. Phản hồi đọc dùng `Cache-Control: private, no-store`. Super Admin xem toàn bộ. Hướng dẫn tự phục vụ theo phiên nhân viên. Quyền cho nội dung trong bài nhiều thao tác được kiểm riêng theo từng mục. Trường nội bộ khai báo quyền được bỏ khỏi phản hồi.

`anchor` là mã mục ổn định để mở trực tiếp bằng link. `afterStep` là số thứ tự bước tính từ 1. `file` và `darkFile` là hai phiên bản ảnh có cùng phạm vi truy cập. Ảnh có nội dung giới hạn thêm chỉ xuất hiện khi thỏa cả quyền của mục và giới hạn của tệp. [Controller](../../apps/api-server/src/modules/handbook/handbook.controller.ts) · [Mô hình dữ liệu](../../packages/shared/src/schemas/handbook.schema.ts)

## IamController

[Controller](../../apps/api-server/src/modules/iam/iam.controller.ts)

| Method và URL | Body, query và tham số đường dẫn | Truy cập | Kết quả thành công¹ | Handler |
|---|---|---|---|---|
| `POST /api/v1/auth/login` | `Body` [LoginRequestSchema](../../packages/shared/src/schemas/rbac.schema.ts#L299) | Xem điều kiện trong handler | HTTP 200 · `accessToken`, `user`, `recoveryExpiresAt` | [login](../../apps/api-server/src/modules/iam/iam.controller.ts#L60) |
| `POST /api/v1/auth/refresh` | `Body` [RefreshRequestSchema](../../packages/shared/src/schemas/rbac.schema.ts#L442) | Xem điều kiện trong handler | HTTP 200 · `accessToken`, `user`, `recoveryExpiresAt` | [refresh](../../apps/api-server/src/modules/iam/iam.controller.ts#L74) |
| `POST /api/v1/auth/session/activity` | — | `JwtAuthGuard` | HTTP 204 · Body rỗng | [recordSessionActivity](../../apps/api-server/src/modules/iam/iam.controller.ts#L95) |
| `POST /api/v1/auth/logout` | — | Xem điều kiện trong handler | HTTP 204 · Body rỗng. HTTP 409 `AUTH_SESSION_COOKIE_MISMATCH` giữ cookie khi access token và cookie thuộc hai phiên đã xác thực khác nhau. | [logout](../../apps/api-server/src/modules/iam/iam.controller.ts) |

## ProfileController

[Controller](../../apps/api-server/src/modules/iam/profile.controller.ts)

| Method và URL | Body, query và tham số đường dẫn | Truy cập | Kết quả thành công¹ | Handler |
|---|---|---|---|---|
| `GET /api/v1/profile` | — | `JwtAuthGuard` | HTTP 200 · `id`, `username`, `isSuperAdmin`, `permissions`, `uiPreferences`, `employee`, `session`… | [getProfile](../../apps/api-server/src/modules/iam/profile.controller.ts#L59) |
| `POST /api/v1/profile/mfa/setup` | `Body` [StartMfaSetupSchema](../../packages/shared/src/schemas/profile.schema.ts#L194) | `JwtAuthGuard` | HTTP 200 · `challenge`, `setupKey`, `otpAuthUri`, `expiresAt` | [startMfaSetup](../../apps/api-server/src/modules/iam/profile.controller.ts#L65) |
| `POST /api/v1/profile/mfa/confirm` | `Body` [ConfirmMfaSetupSchema](../../packages/shared/src/schemas/profile.schema.ts#L209) | `JwtAuthGuard` | HTTP 200 · `accessToken`, `user`, `mfa`, `recoveryExpiresAt`, `recoveryCodes` | [confirmMfaSetup](../../apps/api-server/src/modules/iam/profile.controller.ts#L76) |
| `POST /api/v1/profile/mfa/disable` | `Body` [ManageMfaSchema](../../packages/shared/src/schemas/profile.schema.ts#L215) | `JwtAuthGuard` | HTTP 200 · `accessToken`, `user`, `mfa`, `recoveryExpiresAt`, `recoveryCodes` | [disableMfa](../../apps/api-server/src/modules/iam/profile.controller.ts#L88) |
| `POST /api/v1/profile/mfa/recovery-codes` | `Body` [ManageMfaSchema](../../packages/shared/src/schemas/profile.schema.ts#L215) | `JwtAuthGuard` | HTTP 200 · `accessToken`, `user`, `mfa`, `recoveryExpiresAt`, `recoveryCodes` | [regenerateMfaRecoveryCodes](../../apps/api-server/src/modules/iam/profile.controller.ts#L100) |
| `POST /api/v1/profile/session/revoke` | `Body` [RevokeOwnSessionSchema](../../packages/shared/src/schemas/profile.schema.ts#L176) | `JwtAuthGuard` | HTTP 204 · Body rỗng | [revokeOwnSession](../../apps/api-server/src/modules/iam/profile.controller.ts#L125) |
| `PUT /api/v1/profile` | `Body` [UpdateProfileSchema](../../packages/shared/src/schemas/profile.schema.ts#L140) | `JwtAuthGuard` | HTTP 200 · `id`, `username`, `isSuperAdmin`, `permissions`, `uiPreferences`, `employee`, `session`… | [updateProfile](../../apps/api-server/src/modules/iam/profile.controller.ts#L136) |
| `PUT /api/v1/profile/avatar` | `Body` [UploadAvatarSchema](../../packages/shared/src/schemas/profile.schema.ts#L134) | `JwtAuthGuard` | HTTP 200 · `id`, `username`, `isSuperAdmin`, `permissions`, `uiPreferences`, `employee`, `session`… | [uploadAvatar](../../apps/api-server/src/modules/iam/profile.controller.ts#L144) |
| `DELETE /api/v1/profile/avatar` | — | `JwtAuthGuard` | HTTP 200 · `id`, `username`, `isSuperAdmin`, `permissions`, `uiPreferences`, `employee`, `session`… | [deleteAvatar](../../apps/api-server/src/modules/iam/profile.controller.ts#L152) |
| `PATCH /api/v1/profile/ui-prefs` | `Body` [UpdateUiPreferencesSchema](../../packages/shared/src/schemas/profile.schema.ts#L96) | `JwtAuthGuard` | HTTP 200 · `theme`, `themeFollowStore`, `themeCustomization`, `sidebarWidth`, `columnWidths`, `displayScale`, `navOrder`, `navGroupOrder`, `sidebarCollapsed`… | [updateUiPreferences](../../apps/api-server/src/modules/iam/profile.controller.ts#L157) |
| `PATCH /api/v1/profile/password` | `Body` [ChangePasswordSchema](../../packages/shared/src/schemas/profile.schema.ts#L161) | `JwtAuthGuard` | HTTP 200 · `accessToken`, `user`, `message` / `message`, `accessToken`, `user` | [changePassword](../../apps/api-server/src/modules/iam/profile.controller.ts#L165) |

## PublicAvatarController

[Controller](../../apps/api-server/src/modules/iam/public-avatar.controller.ts)

| Method và URL | Body, query và tham số đường dẫn | Truy cập | Kết quả thành công¹ | Handler |
|---|---|---|---|---|
| `GET /api/v1/public/avatars/:employeeId` | `Param 'employeeId', ParseIntPipe` | Xem điều kiện trong handler | HTTP 200 · Tệp ảnh theo Content-Type | [getPublicAvatar](../../apps/api-server/src/modules/iam/public-avatar.controller.ts#L12) |

## UsersController

[Controller](../../apps/api-server/src/modules/iam/users.controller.ts)

| Method và URL | Body, query và tham số đường dẫn | Truy cập | Kết quả thành công¹ | Handler |
|---|---|---|---|---|
| `GET /api/v1/users` | `Query` [UserListQuerySchema](../../packages/shared/src/schemas/rbac.schema.ts#L491) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('rbac', 'view')` | HTTP 200 · `page`, `limit`, `total`, `items` | [list](../../apps/api-server/src/modules/iam/users.controller.ts#L31) |
| `POST /api/v1/users` | `Body` [CreateUserSchema](../../packages/shared/src/schemas/rbac.schema.ts#L447) | `JwtAuthGuard, RbacGuard`<br>`SuperAdminOnly()` | HTTP 201 · `id`, `employeeId`, `username`, `isSuperAdmin`, `permissions`, `roleLabel`, `uiPreferences`… | [create](../../apps/api-server/src/modules/iam/users.controller.ts#L57) |
| `PUT /api/v1/users/:id` | `Param 'id', ParseIntPipe`<br>`Body` [UpdateUserAccountSchema](../../packages/shared/src/schemas/rbac.schema.ts#L456) | `JwtAuthGuard, RbacGuard`<br>`SuperAdminOnly()` | HTTP 200 · `id`, `employeeId`, `username`, `isSuperAdmin`, `permissions`, `roleLabel`, `uiPreferences`… | [updateAccount](../../apps/api-server/src/modules/iam/users.controller.ts#L66) |
| `PUT /api/v1/users/:id/permissions` | `Param 'id', ParseIntPipe`<br>`Body` [UpdatePermissionsSchema](../../packages/shared/src/schemas/rbac.schema.ts#L477) | `JwtAuthGuard, RbacGuard`<br>`SuperAdminOnly()` | HTTP 200 · `id`, `employeeId`, `username`, `isSuperAdmin`, `permissions`, `roleLabel`, `uiPreferences`… | [updatePermissions](../../apps/api-server/src/modules/iam/users.controller.ts#L76) |
| `POST /api/v1/users/:id/reset-password` | `Param 'id', ParseIntPipe`<br>`Body` [ResetUserPasswordSchema](../../packages/shared/src/schemas/rbac.schema.ts#L485) | `JwtAuthGuard, RbacGuard`<br>`SuperAdminOnly()` | HTTP 201 · `message` | [resetPassword](../../apps/api-server/src/modules/iam/users.controller.ts#L86) |
| `GET /api/v1/users/:id/session-history` | `Param 'id', ParseIntPipe`<br>`Query` [UserSessionHistoryQuerySchema](../../packages/shared/src/schemas/rbac.schema.ts#L525) | `JwtAuthGuard, RbacGuard`<br>`SuperAdminOnly()` | HTTP 200 · `user`, `currentSession`, `items` | [getSessionHistory](../../apps/api-server/src/modules/iam/users.controller.ts#L96) |
| `POST /api/v1/users/:id/revoke-session` | `Param 'id', ParseIntPipe` | `JwtAuthGuard, RbacGuard`<br>`SuperAdminOnly()` | HTTP 201 · `revoked`, `userId` | [revokeSession](../../apps/api-server/src/modules/iam/users.controller.ts#L105) |

## InventoryController

[Controller](../../apps/api-server/src/modules/inventory/inventory.controller.ts)

| Method và URL | Body, query và tham số đường dẫn | Truy cập | Kết quả thành công¹ | Handler |
|---|---|---|---|---|
| `GET /api/v1/inventory-imports` | `Query` [InventoryImportFilterQuerySchema](../../packages/shared/src/schemas/inventory.schema.ts#L97) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('inventory', 'view')` | HTTP 200 · `page`, `limit`, `total`, `items`, `summary` | [list](../../apps/api-server/src/modules/inventory/inventory.controller.ts#L25) |
| `POST /api/v1/inventory-imports` | `Body` [CreateInventoryImportBatchSchema](../../packages/shared/src/schemas/inventory.schema.ts#L24) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('inventory', 'create')` | HTTP 201 · `items`, `totalCost` | [create](../../apps/api-server/src/modules/inventory/inventory.controller.ts#L31) |
| `PUT /api/v1/inventory-imports/:id` | `Param 'id', ParseIntPipe`<br>`Body` [UpdateInventoryImportSchema](../../packages/shared/src/schemas/inventory.schema.ts#L37) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('inventory', 'update')` | HTTP 200 · `id`, `note`, `createdAt`, `isDeleted`, `deletedAt`, `createdBy`, `quantity`… | [update](../../apps/api-server/src/modules/inventory/inventory.controller.ts#L40) |
| `DELETE /api/v1/inventory-imports/:id` | `Param 'id', ParseIntPipe` | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('inventory', 'delete')` | HTTP 200 · `id`, `note`, `createdAt`, `isDeleted`, `deletedAt`, `createdBy`, `quantity`… | [delete](../../apps/api-server/src/modules/inventory/inventory.controller.ts#L50) |

## MdmController

Tên không dấu `normalizedName` chỉ có trong phản hồi. Form và API dùng `MdmNameSchema` cho tên hiển thị từ 1 đến 120 ký tự sau khi cắt khoảng trắng hai đầu. Giữ các ký hiệu Unicode như °, – và 🌶. Khóa rỗng sau chuẩn hóa hoặc có tiền tố `__internal_` bị từ chối với HTTP 422 khi gửi tên qua POST hoặc PUT. Khi tạo hoặc sửa MDM, trạm bếp hoặc danh mục thực đơn, client gửi tên hiển thị `name` nếu cần đặt tên. Body chứa `normalizedName` bị từ chối với HTTP 422 kể cả khi giá trị khớp. Phát hành web cùng API và tải lại các tab cũ trước khi chỉnh danh mục.

`POST /api/v1/mdm` trả 409 `MDM_NAME_TAKEN` khi khóa đã tồn tại trong danh mục, kể cả khi mục đã ngưng dùng. `PUT /api/v1/mdm/:id` tính lại khóa nếu có tên và trả cùng lỗi nếu trùng mục khác. Cập nhật riêng metadata hoặc trạng thái không đổi khóa. Ví dụ, `Mì Cay` có khóa `mi cay`, truy vấn tìm kiếm `mi cai` vẫn có thể khớp.

[Controller](../../apps/api-server/src/modules/mdm/mdm.controller.ts)

| Method và URL | Body, query và tham số đường dẫn | Truy cập | Kết quả thành công¹ | Handler |
|---|---|---|---|---|
| `GET /api/v1/mdm/lookup` | `Query` [MdmLookupQuerySchema](../../packages/shared/src/schemas/mdm.schema.ts#L23) | `JwtAuthGuard` | HTTP 200 · Danh sách | [lookup](../../apps/api-server/src/modules/mdm/mdm.controller.ts#L26) |
| `GET /api/v1/mdm` | `Query` [MdmLookupQuerySchema](../../packages/shared/src/schemas/mdm.schema.ts#L23) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('mdm', 'view')` | HTTP 200 · `page`, `limit`, `total`, `items` | [list](../../apps/api-server/src/modules/mdm/mdm.controller.ts#L33) |
| `POST /api/v1/mdm` | `Body` [UpsertMdmSchema](../../packages/shared/src/schemas/mdm.schema.ts#L39) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('mdm', 'create')` | HTTP 201 · `id`, `createdAt`, `isActive`, `name`, `category`, `normalizedName`, `metadata` | [create](../../apps/api-server/src/modules/mdm/mdm.controller.ts#L40) |
| `PUT /api/v1/mdm/:id` | `Param 'id', ParseIntPipe`<br>`Body` [UpdateMdmSchema](../../packages/shared/src/schemas/mdm.schema.ts#L46) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('mdm', 'update')` | HTTP 200 · `id`, `createdAt`, `isActive`, `name`, `category`, `normalizedName`, `metadata` | [update](../../apps/api-server/src/modules/mdm/mdm.controller.ts#L50) |
| `DELETE /api/v1/mdm/:id` | `Param 'id', ParseIntPipe` | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('mdm', 'delete')` | HTTP 200 · `id`, `createdAt`, `isActive`, `name`, `category`, `normalizedName`, `metadata` | [disable](../../apps/api-server/src/modules/mdm/mdm.controller.ts#L61) |

## MenuController

[Controller](../../apps/api-server/src/modules/menu/menu.controller.ts)

| Method và URL | Body, query và tham số đường dẫn | Truy cập | Kết quả thành công¹ | Handler |
|---|---|---|---|---|
| `GET /api/v1/public/menu` | `Query` [PublicMenuQuerySchema](../../packages/shared/src/schemas/menu.schema.ts#L318) | Xem điều kiện trong handler | HTTP 200 · `table` (`isJoinCurrentAvailable`, `hasQueuedOrder`, `provisionalPrinted`, `isHeldAfterPayment`, `groupJoinWindowEndsAt`, `activeOrderHint`), `products` (gồm món `isAvailable: false` trừ bản ghi đã lưu trữ `sortOrder < 0`), `orderMode`, `stations`, `categories`, `activeOrder` (chỉ trả theo phiên hợp lệ gồm cả đơn `PAID + HOLDING`, hoặc `?joinCurrentOrder=1` trước tạm tính), `updatedAt` | [publicMenu](../../apps/api-server/src/modules/menu/menu.controller.ts#L41) |
| `GET /api/v1/menu/products` | — | `JwtAuthGuard, RbacGuard`<br>`RequireAnyPermission( { module: 'menu', action: 'view' }, { module: 'pos', action: 'view' }, )` | HTTP 200 · Danh sách | [listProducts](../../apps/api-server/src/modules/menu/menu.controller.ts#L75) |
| `POST /api/v1/menu/products` | `Body` [CreateProductSchema](../../packages/shared/src/schemas/menu.schema.ts#L150) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('menu', 'create')` | HTTP 201 · `modifierGroups` (`undefined` tự gắn Size đồ uống, `[]` giữ nguyên), `comboItems`, `name`, `price`, `station`, `isAvailable`, `sortOrder`… | [createProduct](../../apps/api-server/src/modules/menu/menu.controller.ts#L82) |
| `POST /api/v1/menu/products/import-excel` | `Body` [ImportMenuExcelRequestSchema](../../packages/shared/src/schemas/menu.schema.ts#L341) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('menu', 'import')` | HTTP 201 · `createdCount`, `updatedCount`, `deletedCount`, `skippedActiveOrderProducts` | [importProductsExcel](../../apps/api-server/src/modules/menu/menu.controller.ts#L92) |
| `PUT /api/v1/menu/products/:id` | `Param 'id', ParseIntPipe`<br>`Body` [UpdateProductSchema](../../packages/shared/src/schemas/menu.schema.ts#L170) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('menu', 'update')` | HTTP 200 · Bảo toàn ID nhóm/tuỳ chọn kèm `sortOrder` khi truyền `id` hợp lệ (anti-IDOR `422`) | [updateProduct](../../apps/api-server/src/modules/menu/menu.controller.ts#L102) |
| `DELETE /api/v1/menu/products/:id` | `Param 'id', ParseIntPipe` | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('menu', 'delete')` | HTTP 200 · `deleted`, `softDisabled`, `id` | [deleteProduct](../../apps/api-server/src/modules/menu/menu.controller.ts#L113) |
| `POST /api/v1/menu/stations` | `Body` [UpsertMdmSchema](../../packages/shared/src/schemas/mdm.schema.ts#L39) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('menu', 'manageStations')` | HTTP 201 · `id`, `createdAt`, `isActive`, `name`, `category`, `normalizedName`, `metadata` | [createStation](../../apps/api-server/src/modules/menu/menu.controller.ts#L123) |
| `PUT /api/v1/menu/stations/:id` | `Param 'id', ParseIntPipe`<br>`Body` [UpdateMdmSchema](../../packages/shared/src/schemas/mdm.schema.ts#L46) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('menu', 'manageStations')` | HTTP 200 · `id`, `createdAt`, `isActive`, `name`, `category`, `normalizedName`, `metadata` | [updateStation](../../apps/api-server/src/modules/menu/menu.controller.ts#L135) |
| `DELETE /api/v1/menu/stations/:id` | `Param 'id', ParseIntPipe` | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('menu', 'manageStations')` | HTTP 200 · `id`, `createdAt`, `isActive`, `name`, `category`, `normalizedName`, `metadata` | [deleteStation](../../apps/api-server/src/modules/menu/menu.controller.ts#L148) |
| `POST /api/v1/menu/categories` | `Body` [UpsertMdmSchema](../../packages/shared/src/schemas/mdm.schema.ts#L39) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('menu', 'manageCategories')` | HTTP 201 · `id`, `createdAt`, `isActive`, `name`, `category`, `normalizedName`, `metadata` | [createCategory](../../apps/api-server/src/modules/menu/menu.controller.ts#L157) |
| `PUT /api/v1/menu/categories/:id` | `Param 'id', ParseIntPipe`<br>`Body` [UpdateMdmSchema](../../packages/shared/src/schemas/mdm.schema.ts#L46) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('menu', 'manageCategories')` | HTTP 200 · `id`, `createdAt`, `isActive`, `name`, `category`, `normalizedName`, `metadata` | [updateCategory](../../apps/api-server/src/modules/menu/menu.controller.ts#L169) |
| `DELETE /api/v1/menu/categories/:id` | `Param 'id', ParseIntPipe` | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('menu', 'manageCategories')` | HTTP 200 · `id`, `createdAt`, `isActive`, `name`, `category`, `normalizedName`, `metadata` | [deleteCategory](../../apps/api-server/src/modules/menu/menu.controller.ts#L182) |

## PaymentQrController

[Controller](../../apps/api-server/src/modules/payment-qr/payment-qr.controller.ts)

| Method và URL | Body, query và tham số đường dẫn | Truy cập | Kết quả thành công¹ | Handler |
|---|---|---|---|---|
| `GET /api/v1/payment-qr` | — | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('paymentQr', 'view')` | HTTP 200 · Danh sách | [list](../../apps/api-server/src/modules/payment-qr/payment-qr.controller.ts#L40) |
| `GET /api/v1/payment-qr/:id/orders` | `Param 'id', ParseIntPipe`<br>`Query` [PaymentAccountOrdersQuerySchema](../../packages/shared/src/schemas/payment-qr.schema.ts#L143) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('paymentQr', 'view')` | HTTP 200 · `page`, `limit`, `total`, `totalTransferAmount`, `items` | [listOrders](../../apps/api-server/src/modules/payment-qr/payment-qr.controller.ts#L46) |
| `POST /api/v1/payment-qr` | `Body` [CreatePaymentAccountRequestSchema](../../packages/shared/src/schemas/payment-qr.schema.ts#L89) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('paymentQr', 'create')` | HTTP 201 · `id`, `label`, `bankCode`, `bankName`, `accountNo`, `accountName`, `priority`… | [create](../../apps/api-server/src/modules/payment-qr/payment-qr.controller.ts#L55) |
| `PUT /api/v1/payment-qr/reorder` | `Body` [ReorderPaymentAccountsRequestSchema](../../packages/shared/src/schemas/payment-qr.schema.ts#L135) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('paymentQr', 'update')` | HTTP 200 · Danh sách | [reorder](../../apps/api-server/src/modules/payment-qr/payment-qr.controller.ts#L64) |
| `PUT /api/v1/payment-qr/:id` | `Param 'id', ParseIntPipe`<br>`Body` [UpdatePaymentAccountRequestSchema](../../packages/shared/src/schemas/payment-qr.schema.ts#L115) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('paymentQr', 'update')` | HTTP 200 · `id`, `label`, `bankCode`, `bankName`, `accountNo`, `accountName`, `priority`… | [update](../../apps/api-server/src/modules/payment-qr/payment-qr.controller.ts#L73) |
| `DELETE /api/v1/payment-qr/:id` | `Param 'id', ParseIntPipe` | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('paymentQr', 'delete')` | HTTP 200 · `deletedId` | [remove](../../apps/api-server/src/modules/payment-qr/payment-qr.controller.ts#L83) |

## InvoicesController

[Controller](../../apps/api-server/src/modules/pos/invoices.controller.ts)

| Method và URL | Body, query và tham số đường dẫn | Truy cập | Kết quả thành công¹ | Handler |
|---|---|---|---|---|
| `GET /api/v1/invoices` | `Query` [InvoiceFilterQuerySchema](../../packages/shared/src/schemas/order.schema.ts#L723) (`sortBy?: 'paidAt' \| 'orderCode'`, `sortDir?: 'asc' \| 'desc'`, mặc định `paidAt desc`) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('invoices', 'view')` | HTTP 200 · `page`, `limit`, `total`, `summary`, `items` | [list](../../apps/api-server/src/modules/pos/invoices.controller.ts#L27) |
| `GET /api/v1/invoices/:id` | `Param 'id', ParseIntPipe` | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('invoices', 'view')` | HTTP 200 · `orderId`, `orderCode`, `orderType`, `orderSource`, `tableId`, `tableLabel`, `takeawayNumber`… | [get](../../apps/api-server/src/modules/pos/invoices.controller.ts#L33) |
| `POST /api/v1/invoices/:id/reprint` | `Param 'id', ParseIntPipe` | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('invoices', 'reprint')` | HTTP 201 · `orderId`, `orderCode`, `orderType`, `orderSource`, `tableId`, `tableLabel`, `takeawayNumber`… | [reprint](../../apps/api-server/src/modules/pos/invoices.controller.ts#L39) |
| `PATCH /api/v1/invoices/:id/payment-method` | `Param 'id', ParseIntPipe`<br>`Body` [UpdateInvoicePaymentMethodSchema](../../packages/shared/src/schemas/order.schema.ts#L746) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('invoices', 'update')` | HTTP 200 · Nhiều dạng kết quả, xem handler | [requestPaymentMethodEdit](../../apps/api-server/src/modules/pos/invoices.controller.ts#L45) |
| `POST /api/v1/invoices/:id/payment-method/review` | `Param 'id', ParseIntPipe`<br>`Body` [ReviewInvoicePaymentEditSchema](../../packages/shared/src/schemas/order.schema.ts#L754) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('invoices', 'approve')` | HTTP 201 · `orderId`, `orderCode`, `status`, `paymentMethod`, `cashAmount`, `transferAmount`, `syncedSettlementIds` | [reviewPaymentMethodEdit](../../apps/api-server/src/modules/pos/invoices.controller.ts#L55) |
| `POST /api/v1/invoices/:id/void` | `Param 'id', ParseIntPipe`<br>`Body` [VoidInvoiceRequestSchema](../../packages/shared/src/schemas/order.schema.ts#L741) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('invoices', 'void')` | HTTP 201 · `orderId`, `orderCode`, `status`, `voidReason`, `syncedSettlementIds` | [voidInvoice](../../apps/api-server/src/modules/pos/invoices.controller.ts#L65) |

## PosPushController

[Controller](../../apps/api-server/src/modules/pos/pos-push.controller.ts)

| Method và URL | Body, query và tham số đường dẫn | Truy cập | Kết quả thành công¹ | Handler |
|---|---|---|---|---|
| `GET /api/v1/pos/push/vapid-public-key` | — | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('pos', 'view')` | HTTP 200 · `publicKey` | [getVapidPublicKey](../../apps/api-server/src/modules/pos/pos-push.controller.ts#L39) |
| `GET /api/v1/pos/push/subscriptions/status` | `Query 'endpoint'` | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('pos', 'view')` | HTTP 200 · `subscribed`, `activeCount` | [getSubscriptionStatus](../../apps/api-server/src/modules/pos/pos-push.controller.ts#L46) |
| `POST /api/v1/pos/push/subscriptions` | `Body` [RegisterWebPushSubscriptionSchema](../../packages/shared/src/schemas/web-push.schema.ts#L50) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('pos', 'view')` | HTTP 200 · `subscribed`, `activeCount` | [registerSubscription](../../apps/api-server/src/modules/pos/pos-push.controller.ts#L56) |
| `DELETE /api/v1/pos/push/subscriptions` | `Body` [UnregisterWebPushSubscriptionSchema](../../packages/shared/src/schemas/web-push.schema.ts#L65) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('pos', 'view')` | HTTP 200 · `subscribed`, `activeCount` | [unregisterSubscription](../../apps/api-server/src/modules/pos/pos-push.controller.ts#L70) |
| `POST /api/v1/pos/push/test` | `Body` [SendTestWebPushSchema](../../packages/shared/src/schemas/web-push.schema.ts#L98) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('pos', 'view')` | HTTP 200 · `scheduled`, `delaySeconds`, `activeSubscriptions` | [sendTestPush](../../apps/api-server/src/modules/pos/pos-push.controller.ts#L81) |

## PosController

[Controller](../../apps/api-server/src/modules/pos/pos.controller.ts)

| Method và URL | Body, query và tham số đường dẫn | Truy cập | Kết quả thành công¹ | Handler |
|---|---|---|---|---|
| `GET /api/v1/public/tts` | `Query 'text'` | Xem điều kiện trong handler | HTTP 200 · Âm thanh `audio/mpeg` (L1 RAM + L2 disk cache `FNB_TTS_CACHE_DIR`, single-flight dedup, retry 1 lần; trả `503 TTS_UPSTREAM_UNAVAILABLE` nếu upstream lỗi/rỗng/HTML, không cache lỗi) | [synthesizeVietnameseTts](../../apps/api-server/src/modules/pos/pos.controller.ts#L79) |
| `GET /api/v1/public/orders/qr-pending-check` | `Query 'orderId'`<br>`Query 'kind'`<br>`Query 'batchNo'` | Xem điều kiện trong handler | HTTP 200 · `stillPending` | [checkQrOrderPending](../../apps/api-server/src/modules/pos/pos.controller.ts#L149) |
| `POST /api/v1/public/orders/qr` | `Body` [CreateQrOrderSchema](../../packages/shared/src/schemas/order.schema.ts#L55) (`guestIntent?`, `clientSubmissionId?`) | Xem điều kiện trong handler | HTTP 201 · `orderId`, `activeOrderId`, `orderCode`, `currentTableLabel`, `status`, `batchNo`, `totalAmount`, `autoJoined?`, `joinedOrderCreatedAt?`, `idempotentReplay?`… (tự gộp vào đơn mở nếu đang trong khung `groupJoinWindowMinutes` chưa tạm tính/giữ bàn và không truyền `NEW_GUEST`; khi bàn đang `HOLDING`, khách giữ phiên cũ gọi thêm sẽ tự tạo đơn liên kết `SEATED`, còn khách lạ bắt buộc chọn `JOIN_CURRENT` / `NEW_GUEST`; trả `409 QR_TABLE_OCCUPIED_MODE_REQUIRED` / `QR_SUBMISSION_CONFLICT` / `POS_TABLE_QUEUED_ORDER_EXISTS` / `POS_ORDER_DETACHED_FOR_CHECKOUT`, `422 QR_NOTE_CONTAINS_PAID_MODIFIER` khi ghi chú chứa tuỳ chọn tính phí, `422 VALIDATION_FAILED` khi món tạm hết và `404` khi món không còn trong thực đơn) | [createQrOrder](../../apps/api-server/src/modules/pos/pos.controller.ts#L164) |
| `GET /api/v1/pos/qr-security-config` | — | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('pos', 'qrSecurity')` | HTTP 200 · `wifiProtectionEnabled`, `autoSyncPosIp`, `allowedWifiIps`, `wifiSsid`, `wifiPassword`, `geoProtectionEnabled`, `shopLatitude`… / undefined | [getQrSecurityConfig](../../apps/api-server/src/modules/pos/pos.controller.ts#L182) |
| `PUT /api/v1/pos/qr-security-config` | `Body` [UpdateQrSecurityConfigSchema](../../packages/shared/src/schemas/order.schema.ts#L804) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('pos', 'qrSecurity')` | HTTP 200 · `wifiProtectionEnabled`, `autoSyncPosIp`, `allowedWifiIps`, `wifiSsid`, `wifiPassword`, `geoProtectionEnabled`, `shopLatitude`… / undefined | [updateQrSecurityConfig](../../apps/api-server/src/modules/pos/pos.controller.ts#L189) |
| `GET /api/v1/pos/tables` | — | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('pos', 'view')` | HTTP 200 · `tables` (`queuedOrder?`, `heldPaidOrder?`), `takeaways`, `counterSettlingOrders`, `takeawayQrToken` | [getTableGrid](../../apps/api-server/src/modules/pos/pos.controller.ts#L207) |
| `POST /api/v1/pos/tables` | `Body` [CreateDiningTableSchema](../../packages/shared/src/schemas/order.schema.ts#L761) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('pos', 'update')` | HTTP 201 · `id`, `name`, `status`, `activeOrderId` | [createTable](../../apps/api-server/src/modules/pos/pos.controller.ts#L217) |
| `PUT /api/v1/pos/tables/:id` | `Param 'id', ParseIntPipe`<br>`Body` [UpdateDiningTableSchema](../../packages/shared/src/schemas/order.schema.ts#L766) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('pos', 'update')` | HTTP 200 · `id`, `name`, `status`, `activeOrderId` | [updateTable](../../apps/api-server/src/modules/pos/pos.controller.ts#L227) |
| `DELETE /api/v1/pos/tables/:id` | `Param 'id', ParseIntPipe` | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('pos', 'update')` | HTTP 200 · `deleted`, `id`, `archived` | [deleteTable](../../apps/api-server/src/modules/pos/pos.controller.ts#L238) |
| `POST /api/v1/pos/tables/:id/rotate-qr` | `Param 'id', ParseIntPipe` | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('pos', 'update')` | HTTP 200 · `id`, `name`, `qrToken`, `status`, `activeOrderId` | [rotateTableQr](../../apps/api-server/src/modules/pos/pos.controller.ts#L246) |
| `POST /api/v1/pos/takeaway-qr/rotate` | — | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('pos', 'update')` | HTTP 200 · `qrToken` | [rotateTakeawayQr](../../apps/api-server/src/modules/pos/pos.controller.ts#L254) |
| `POST /api/v1/pos/tables/shorten-qr` | `Body` [UpgradeQrTokensRequestSchema](../../packages/shared/src/schemas/order.schema.ts#L354) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('pos', 'update')` | HTTP 200 · `updatedTables`, `updatedTakeaway` | [shortenLegacyQrTokens](../../apps/api-server/src/modules/pos/pos.controller.ts#L262) |
| `GET /api/v1/pos/drafts` | — | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('pos', 'view')` | HTTP 200 · `drafts` | [listPosDrafts](../../apps/api-server/src/modules/pos/pos.controller.ts#L272) |
| `POST /api/v1/pos/drafts` | `Body` [CreatePosDraftRequestSchema](../../packages/shared/src/schemas/order.schema.ts#L105) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('pos', 'create')` | HTTP 201 · `orderType`, `tableId`, `items`, `note`, `id`, `revision`, `tableName`… | [createPosDraft](../../apps/api-server/src/modules/pos/pos.controller.ts#L279) |
| `PUT /api/v1/pos/drafts/:id` | `Param 'id'`<br>`Body` [UpdatePosDraftRequestSchema](../../packages/shared/src/schemas/order.schema.ts#L108) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('pos', 'update')` | HTTP 200 · `orderType`, `tableId`, `items`, `note`, `id`, `revision`, `tableName`… | [updatePosDraft](../../apps/api-server/src/modules/pos/pos.controller.ts#L289) |
| `DELETE /api/v1/pos/drafts/:id` | `Param 'id'`<br>`Query 'revision', ParseIntPipe` | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('pos', 'deleteDrafts')` | HTTP 200 · `id`, `deleted` | [deletePosDraft](../../apps/api-server/src/modules/pos/pos.controller.ts#L300) |
| `POST /api/v1/pos/drafts/:id/submit` | `Param 'id'`<br>`Body` [SubmitPosDraftRequestSchema](../../packages/shared/src/schemas/order.schema.ts#L113) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('pos', 'create')` | HTTP 201 · `draftId`, `order`, `idempotentReplay` | [submitPosDraft](../../apps/api-server/src/modules/pos/pos.controller.ts#L311) |
| `POST /api/v1/pos/orders` | `Body` [CreatePosOrderSchema](../../packages/shared/src/schemas/order.schema.ts#L71) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('pos', 'create')` | HTTP 201 · `orderId`, `orderCode`, `orderType`, `tableId`, `takeawayNumber`, `tableLabel`, `status`… (`422 VALIDATION_FAILED` khi món tạm hết và `404` khi món không còn trong thực đơn) | [createOrder](../../apps/api-server/src/modules/pos/pos.controller.ts#L322) |
| `GET /api/v1/pos/orders/:id` | `Param 'id', ParseIntPipe` | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('pos', 'view')` | HTTP 200 · `orderId`, `orderCode`, `orderType`, `orderSource`, `tableId`, `tableLabel`, `takeawayNumber`… | [getOrder](../../apps/api-server/src/modules/pos/pos.controller.ts#L332) |
| `POST /api/v1/pos/orders/:id/approve` | `Param 'id', ParseIntPipe`<br>`Body` [ApproveQrOrderSchema](../../packages/shared/src/schemas/order.schema.ts#L181) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('pos', 'update')` | HTTP 201 · `orderId`, `status` (với đơn `QUEUED` cần `releaseCurrentTableOrder: true` nếu bàn đang có đơn `SEATED`, thiếu trả `409 POS_TABLE_ACTIVE_ORDER_CONFIRM_RELEASE`) | [approveQrOrder](../../apps/api-server/src/modules/pos/pos.controller.ts#L339) |
| `POST /api/v1/pos/orders/:id/cancel` | `Param 'id', ParseIntPipe`<br>`Body` [VoidInvoiceRequestSchema](../../packages/shared/src/schemas/order.schema.ts#L741) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('pos', 'update')` | HTTP 201 · `orderId`, `status`, `tableId`, `requireCancellationSlip`, `kitchenCancellationSlips` | [cancelOrder](../../apps/api-server/src/modules/pos/pos.controller.ts#L350) |
| `PATCH /api/v1/pos/orders/:id/items` | `Param 'id', ParseIntPipe`<br>`Body` [PatchOrderItemsSchema](../../packages/shared/src/schemas/order.schema.ts#L172) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('pos', 'update')` | HTTP 200 · `orderId`, `totalAmount`, `requireCancellationSlip`, `kitchenCancellationSlips`, `subtotalAmount`, `discountAmount`, `discountWarning` | [patchOrderItems](../../apps/api-server/src/modules/pos/pos.controller.ts#L361) |
| `GET /api/v1/pos/orders/:id/provisional-bill` | `Param 'id', ParseIntPipe` | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('pos', 'view')` | HTTP 200 · `orderId`, `orderCode`, `orderType`, `tableId`, `takeawayNumber`, `items`, `totalAmount`… | [getProvisionalBill](../../apps/api-server/src/modules/pos/pos.controller.ts#L372) |
| `POST /api/v1/pos/orders/:id/provisional-bill` | `Param 'id', ParseIntPipe`<br>`Body?` [ProvisionalBillRequestSchema](../../packages/shared/src/schemas/order.schema.ts#L614) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('pos', 'view')` (`releaseTable: true` yêu cầu thêm `pos.checkout` hoặc `pos.tableAction`) | HTTP 200 · `orderId`, `orderCode`, `releasedTable`, `tableSeatState`, `provisionalPrintedAt`, `items`, `totalAmount`… | [createProvisionalBill](../../apps/api-server/src/modules/pos/pos.controller.ts#L380) |
| `POST /api/v1/pos/orders/:id/release-table` | `Param 'id', ParseIntPipe`<br>`Body?` [ReleaseTableForCheckoutRequestSchema](../../packages/shared/src/schemas/order.schema.ts#L974) | `JwtAuthGuard, RbacGuard`<br>`RequireAnyPermission('pos:checkout', 'pos:tableAction')` | HTTP 200 · `orderId`, `orderCode`, `tableId`, `tableLabel`, `tableSeatState`, `tableReleasedAt`, `tableBecameAvailable`, `promotedOrderId` | [releaseTableForCheckout](../../apps/api-server/src/modules/pos/pos.controller.ts#L417) |
| `POST /api/v1/pos/orders/:id/restore-table` | `Param 'id', ParseIntPipe`<br>`Body?` [RestoreDetachedOrderRequestSchema](../../packages/shared/src/schemas/order.schema.ts#L991) | `JwtAuthGuard, RbacGuard`<br>`RequireAnyPermission('pos:checkout', 'pos:tableAction')` | HTTP 200 · `orderId`, `orderCode`, `tableId`, `tableLabel`, `tableSeatState` | [restoreDetachedOrder](../../apps/api-server/src/modules/pos/pos.controller.ts#L442) |
| `POST /api/v1/pos/orders/:id/merge-into-table` | `Param 'id', ParseIntPipe` | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('pos', 'tableAction')` | HTTP 200 · `mergedOrderId`, `targetOrderId`, `targetOrderCode`, `tableId`, `tableLabel`, `newTotalAmount`, `addedItemCount` | [mergeQueuedOrderIntoTable](../../apps/api-server/src/modules/pos/pos.controller.ts#L464) |
| `POST /api/v1/pos/orders/:id/split-provisional-bill` | `Param 'id', ParseIntPipe`<br>`Body` [SplitProvisionalBillRequestSchema](../../packages/shared/src/schemas/order.schema.ts#L771) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('pos', 'view')` | HTTP 200 · `orderId`, `orderCode`, `orderType`, `tableId`, `takeawayNumber`, `items`, `totalAmount`… (đơn `<= 1` phần món active trả `409 POS_SPLIT_REQUIRES_MULTIPLE_ITEMS`) | [createSplitProvisionalBill](../../apps/api-server/src/modules/pos/pos.controller.ts#L475) |
| `POST /api/v1/pos/orders/:id/checkout` | `Param 'id', ParseIntPipe`<br>`Body` [CheckoutOrderRequestSchema](../../packages/shared/src/schemas/order.schema.ts#L668) (`holdForTakeawayPickup?`, `holdTableAfterPayment?`, `splitKitchenOnCheckout?`) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('pos', 'checkout')` | HTTP 201 · `cashDrawerGranted`, `orderId`, `status`, `takeawayPickupStatus?`, `tableHoldStatus?`, `paidAt`, `kitchenSplit?` (`holdTableAfterPayment: true` chỉ áp dụng cho `DINE_IN` đang `SEATED`, đặt `HOLDING` và giữ bàn `OCCUPIED`) | [checkout](../../apps/api-server/src/modules/pos/pos.controller.ts#L486) |
| `POST /api/v1/pos/orders/:id/table-hold/release` | `Param 'id', ParseIntPipe` | `JwtAuthGuard, RbacGuard`<br>`RequireAnyPermission('pos:checkout', 'pos:tableAction')` | HTTP 200 · `orderId`, `orderCode`, `tableId`, `tableHoldStatus` (`RELEASED`), `tableReleasedAt`, `promotedOrderId` | [releaseTableHold](../../apps/api-server/src/modules/pos/pos.controller.ts#L540) |
| `POST /api/v1/pos/orders/:id/table-hold/undo` | `Param 'id', ParseIntPipe` | `JwtAuthGuard, RbacGuard`<br>`RequireAnyPermission('pos:checkout', 'pos:tableAction')` | HTTP 200 · `orderId`, `orderCode`, `tableId`, `tableHoldStatus` (`HOLDING`) — giới hạn trong cửa sổ 8 giây và bàn phải đang `AVAILABLE` (`409 POS_TABLE_HOLD_UNDO_EXPIRED` nếu quá hạn hoặc bàn đã có khách) | [undoTableHold](../../apps/api-server/src/modules/pos/pos.controller.ts#L554) |
| `POST /api/v1/pos/orders/:id/handover` | `Param 'id', ParseIntPipe` | `JwtAuthGuard, RbacGuard`<br>`RequireAnyPermission('pos:update', 'pos:checkout')` | HTTP 200 · `orderId`, `orderCode`, `takeawayPickupStatus` (`HANDED_OVER`), `handedOverAt` | [handoverTakeawayOrder](../../apps/api-server/src/modules/pos/pos.controller.ts#L501) |
| `POST /api/v1/pos/orders/:id/undo-handover` | `Param 'id', ParseIntPipe` | `JwtAuthGuard, RbacGuard`<br>`RequireAnyPermission('pos:update', 'pos:checkout')` | HTTP 200 · `orderId`, `orderCode`, `takeawayPickupStatus` (`WAITING_PICKUP`), `handedOverAt` (`null`) — giới hạn trong ngày kinh doanh `+07:00` | [undoHandoverTakeawayOrder](../../apps/api-server/src/modules/pos/pos.controller.ts#L515) |
| `POST /api/v1/pos/takeaways/handover-all` | — | `JwtAuthGuard, RbacGuard`<br>`RequireAnyPermission('pos:update', 'pos:checkout')` | HTTP 200 · `count`, `orderIds` (toàn bộ đơn `TAKEAWAY` `PAID + WAITING_PICKUP` trong ngày `+07:00`) | [handoverAllTakeaways](../../apps/api-server/src/modules/pos/pos.controller.ts#L529) |
| `POST /api/v1/pos/orders/:id/split-checkout` | `Param 'id', ParseIntPipe`<br>`Body` [SplitCheckoutOrderRequestSchema](../../packages/shared/src/schemas/order.schema.ts#L777) (`holdTableAfterPayment?`) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('pos', 'checkout')` | HTTP 201 · `cashDrawerGranted`, `isFullCheckout`, `paidOrderId`, `paidOrderCode`, `tableHoldStatus?`, `remainingOrderId`, `remainingTotalAmount`, `paidTotalAmount`… (đơn `<= 1` phần món active trả `409 POS_SPLIT_REQUIRES_MULTIPLE_ITEMS`; `holdTableAfterPayment: true` chỉ hợp lệ khi `isFullCheckout = true` trên `DINE_IN` đang `SEATED`) | [splitCheckout](../../apps/api-server/src/modules/pos/pos.controller.ts#L564) |
| `POST /api/v1/pos/orders/:id/split-kitchen` | `Param 'id', ParseIntPipe`<br>`Body?` [SplitKitchenRequestSchema](../../packages/shared/src/schemas/order.schema.ts#L503) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('pos', 'splitKitchen')` | HTTP 200 · `tickets` (hỗ trợ không giới hạn trạm vật lý mở rộng `BEP_*`; hỗ trợ cả `TAKEAWAY` `PAID + WAITING_PICKUP` giữ nguyên `PAID`; trạm toàn món mang về trên đơn `DINE_IN` phát `batchLabel` có `MANG VỀ`; lượt tách/in lại chứa `mergedNewItemIds` phát `[GHI CHÚ GỘP BÀN: ...]`), `batchNo`, `isAddonBatch`, `message` (đơn `QUEUED` yêu cầu `releaseCurrentTableOrder: true` khi bàn đang bận, thiếu trả `409 POS_TABLE_ACTIVE_ORDER_CONFIRM_RELEASE`) | [splitKitchen](../../apps/api-server/src/modules/pos/pos.controller.ts#L576) |
| `POST /api/v1/pos/orders/:id/reprint-kitchen` | `Param 'id', ParseIntPipe`<br>`Body` [ReprintKitchenRequestSchema](../../packages/shared/src/schemas/order.schema.ts#L517) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('pos', 'splitKitchen')` | HTTP 200 · `tickets`, `batchNo`, `isAddonBatch`, `message` | [reprintKitchen](../../apps/api-server/src/modules/pos/pos.controller.ts#L600) |
| `POST /api/v1/pos/orders/:id/table-action` | `Param 'id', ParseIntPipe`<br>`Body` [TableActionRequestSchema](../../packages/shared/src/schemas/order.schema.ts#L529) (`MOVE` / `MERGE` / `SWAP` / `TO_TAKEAWAY` / `SPLIT_TO_TABLE`; `items` bắt buộc & không trùng khi `SPLIT_TO_TABLE`) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('pos', 'tableAction')` | HTTP 201 · `action`, `sourceTableId`, `targetTableId`, `targetOrderId?` (khi `MERGE`), `requireKitchenNoticePrint`, `takeawayNumber`, `takeawayLabelFormat`, `kitchenTransferSlip` (kèm `movedItems?` cho món `PRINTED` khi tách), `createdOrderId?`, `createdOrderCode?`, `sourceRemainingTotalAmount?`, `createdOrderTotalAmount?`, `provisionalInvalidated?` (khi `SPLIT_TO_TABLE` hoặc `MERGE`). `MERGE` chấp nhận đích `OCCUPIED` hoặc `PENDING` (tự duyệt thành `OCCUPIED`/`SERVING`), chặn đích `HOLDING` (`409 POS_TABLE_HOLD_ACTION_NOT_ALLOWED`) và đích `hasDiscountedSplit` (`409 POS_DISCOUNT_LOCKED_AFTER_SPLIT`), gán `itemSource='POS_COUNTER'` và `batchNo` động cho món `NEW`. Bàn giữ (`PAID + HOLDING`) chỉ cho `MOVE`/`SWAP` (`409 POS_TABLE_HOLD_ACTION_NOT_ALLOWED`); tách đơn khi có giảm giá trả `409 POS_DISCOUNT_MUST_BE_REMOVED_BEFORE_SPLIT_TABLE`. | [tableAction](../../apps/api-server/src/modules/pos/pos.controller.ts#L611) |
| `GET /api/v1/pos/orders/:id/applicable-discounts` | `Param 'id', ParseIntPipe` | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('pos', 'checkout')` | HTTP 200 · `subtotalAmount`, `currentDiscountSnapshot`, `items` | [getApplicableDiscounts](../../apps/api-server/src/modules/pos/pos.controller.ts#L622) |
| `POST /api/v1/pos/orders/:id/discount` | `Param 'id', ParseIntPipe`<br>`Body` [ApplyPosDiscountRequestSchema](../../packages/shared/src/schemas/discount.schema.ts#L310) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('pos', 'checkout')` | HTTP 201 · `orderId`, `orderCode`, `orderType`, `orderSource`, `tableId`, `tableLabel`, `takeawayNumber`… | [applyDiscount](../../apps/api-server/src/modules/pos/pos.controller.ts#L629) |
| `DELETE /api/v1/pos/orders/:id/discount` | `Param 'id', ParseIntPipe` | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('pos', 'checkout')` | HTTP 200 · `orderId`, `orderCode`, `orderType`, `orderSource`, `tableId`, `tableLabel`, `takeawayNumber`… | [removeDiscount](../../apps/api-server/src/modules/pos/pos.controller.ts#L640) |
| `POST /api/v1/pos/print/lan-escpos` | `Body` [LanEscPosPrintRequestSchema](../../packages/shared/src/schemas/order.schema.ts#L933) | `JwtAuthGuard` | HTTP 200 · `success`, `host`, `port`, `bytesSent`, `durationMs` | [printLanEscPos](../../apps/api-server/src/modules/pos/pos.controller.ts#L650) |
| `POST /api/v1/pos/orders/:id/cash-drawer` | `Param 'id', ParseIntPipe` | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('pos', 'checkout')` | HTTP 200 · `driver` / `driver`, `print` | [releaseCheckoutCashDrawer](../../apps/api-server/src/modules/pos/pos.controller.ts#L685) |
| `POST /api/v1/pos/print/cash-drawer` | `Body` [ManualCashDrawerRequestSchema](../../packages/shared/src/schemas/order.schema.ts#L962) | `JwtAuthGuard` | HTTP 200 · `driver` / `driver`, `print` | [releaseManualCashDrawer](../../apps/api-server/src/modules/pos/pos.controller.ts#L693) |

## StoreSettingsController

[Controller](../../apps/api-server/src/modules/store-settings/store-settings.controller.ts)

| Method và URL | Body, query và tham số đường dẫn | Truy cập | Kết quả thành công¹ | Handler |
|---|---|---|---|---|
| `GET /api/v1/public/store-settings` | — | Xem điều kiện trong handler | HTTP 200 · `storeName`, `subtitle`, `description`, `brandColor`, `primaryTextColor`, `accentTextColor`, `priceColor`, `defaultTheme`, `qr.backgroundPatternEnabled`, `qr.menuLayout`, `qr.noteGuard`, `touchBottomNav`… | [getPublicSettings](../../apps/api-server/src/modules/store-settings/store-settings.controller.ts#L39) |
| `GET /api/v1/public/store-assets/:kind` | `Param 'kind',` [StoreAssetKindSchema](../../packages/shared/src/schemas/store-settings.schema.ts#L332) | Xem điều kiện trong handler | HTTP 200 · Tệp ảnh theo Content-Type | [getPublicAsset](../../apps/api-server/src/modules/store-settings/store-settings.controller.ts#L44) |
| `GET /api/v1/settings` | — | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('settings', 'view')` | HTTP 200 · `storeName`, `subtitle`, `description`, `brandColor`, `primaryTextColor`, `accentTextColor`, `priceColor`, `defaultTheme`, `qr.backgroundPatternEnabled`, `qr.menuLayout`, `qr.noteGuard`, `touchBottomNav`… | [getSettings](../../apps/api-server/src/modules/store-settings/store-settings.controller.ts#L58) |
| `GET /api/v1/store-messages` | — | `JwtAuthGuard` | HTTP 200 · `messages`, `updatedAt` | [getStoreMessages](../../apps/api-server/src/modules/store-settings/store-settings.controller.ts#L64) |
| `PUT /api/v1/settings` | `Body` [UpdateStoreSettingsSchema](../../packages/shared/src/schemas/store-settings.schema.ts#L696) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('settings', 'update')` | HTTP 200 · `storeName`, `subtitle`, `description`, `brandColor`, `primaryTextColor`, `accentTextColor`, `priceColor`, `defaultTheme`, `qr.backgroundPatternEnabled`, `qr.menuLayout`, `qr.noteGuard`, `touchBottomNav`… | [updateSettings](../../apps/api-server/src/modules/store-settings/store-settings.controller.ts#L71) |
| `PUT /api/v1/settings/assets/:kind` | `Param 'kind',` [StoreAssetKindSchema](../../packages/shared/src/schemas/store-settings.schema.ts#L332)<br>`Body` [UploadStoreAssetSchema](../../packages/shared/src/schemas/store-settings.schema.ts#L703) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('settings', 'update')` | HTTP 200 · `storeName`, `subtitle`, `description`, `brandColor`, `primaryTextColor`, `accentTextColor`, `priceColor`… | [uploadAsset](../../apps/api-server/src/modules/store-settings/store-settings.controller.ts#L81) |
| `DELETE /api/v1/settings/assets/:kind` | `Param 'kind',` [StoreAssetKindSchema](../../packages/shared/src/schemas/store-settings.schema.ts#L332) | `JwtAuthGuard, RbacGuard`<br>`RequirePermission('settings', 'update')` | HTTP 200 · `storeName`, `subtitle`, `description`, `brandColor`, `primaryTextColor`, `accentTextColor`, `priceColor`… | [deleteAsset](../../apps/api-server/src/modules/store-settings/store-settings.controller.ts#L92) |

## SystemErrorsController

[Controller](../../apps/api-server/src/modules/system-errors/system-errors.controller.ts)

| Method và URL | Body, query và tham số đường dẫn | Truy cập | Kết quả thành công¹ | Handler |
|---|---|---|---|---|
| `GET /api/v1/system-errors` | `Query` [ListSystemErrorsQuerySchema](../../packages/shared/src/schemas/system-error.schema.ts) (`status`, `source`, `severity`, `category`, `keyword`, `page`, `limit`) | `JwtAuthGuard, RbacGuard`<br>`SuperAdminOnly()` | HTTP 200 · `items`, `total`, `page`, `limit`, `stats` | [listIssues](../../apps/api-server/src/modules/system-errors/system-errors.controller.ts#L41) |
| `GET /api/v1/system-errors/events/:eventId` | `Param 'eventId', ParseUUIDPipe` | `JwtAuthGuard, RbacGuard`<br>`SuperAdminOnly()` | HTTP 200 · `issue`, `selectedEvent`, `recentEvents` | [getEventDetail](../../apps/api-server/src/modules/system-errors/system-errors.controller.ts#L48) |
| `GET /api/v1/system-errors/:issueId` | `Param 'issueId', ParseUUIDPipe`<br>`Query 'eventId'?` | `JwtAuthGuard, RbacGuard`<br>`SuperAdminOnly()` | HTTP 200 · `issue`, `selectedEvent`, `recentEvents` | [getIssueDetail](../../apps/api-server/src/modules/system-errors/system-errors.controller.ts#L55) |
| `PATCH /api/v1/system-errors/bulk-status` | `Body` [BulkUpdateSystemErrorStatusRequestSchema](../../packages/shared/src/schemas/system-error.schema.ts) (`issueIds`: 1–100 UUID, `status`, `resolvedNote?`, `.strict()`) | `JwtAuthGuard, RbacGuard`<br>`SuperAdminOnly()` | HTTP 200 · `updatedCount`, `status` | [bulkUpdateIssueStatus](../../apps/api-server/src/modules/system-errors/system-errors.controller.ts#L67) |
| `PATCH /api/v1/system-errors/:issueId/status` | `Param 'issueId', ParseUUIDPipe`<br>`Body` [UpdateSystemErrorStatusRequestSchema](../../packages/shared/src/schemas/system-error.schema.ts) | `JwtAuthGuard, RbacGuard`<br>`SuperAdminOnly()` | HTTP 200 · `SystemErrorIssueSummary` | [updateIssueStatus](../../apps/api-server/src/modules/system-errors/system-errors.controller.ts#L75) |

## TelemetryController

[Controller](../../apps/api-server/src/modules/system-errors/telemetry.controller.ts)

| Method và URL | Body, query và tham số đường dẫn | Truy cập | Kết quả thành công¹ | Handler |
|---|---|---|---|---|
| `POST /api/v1/telemetry/client-errors` | `Body` [ReportClientErrorRequestSchema](../../packages/shared/src/schemas/system-error.schema.ts) | Public cùng nguồn (kiểm `sec-fetch-site`/`Origin` + rate-limit) | HTTP 201 · `accepted`, `eventId?`, `issueId?` | [reportClientError](../../apps/api-server/src/modules/system-errors/telemetry.controller.ts#L46) |
| `POST /api/v1/telemetry/error-notes` | `Body` [SubmitErrorNoteRequestSchema](../../packages/shared/src/schemas/system-error.schema.ts) | `JwtAuthGuard` | HTTP 201 · `eventId`, `issueId`, `userNote`, `userNoteAt`, `userNoteBy` | [submitErrorNote](../../apps/api-server/src/modules/system-errors/telemetry.controller.ts#L58) |
