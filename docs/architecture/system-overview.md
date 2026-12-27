# Kiến trúc POS Mì Cay

Ba workspace chia sẻ một hợp đồng TypeScript. Trình duyệt tải ứng dụng React từ Caddy. Caddy chuyển HTTP API và Socket.io qua TLS tới một tiến trình NestJS. Prisma kết nối PostgreSQL. Phiếu in có thể đi qua trình duyệt, RawBT trên thiết bị hoặc API in LAN tùy driver. [Workspace](../../pnpm-workspace.yaml) · [Compose](../../docker-compose.yml) · [Caddyfile](../../Caddyfile)

Cây giao diện có 18 thư mục tính năng. AppModule nhập 20 module nội bộ, gồm Cẩm nang và Nhật ký sự cố, cùng ConfigModule của NestJS. [Bảng tuyến và module](../../.agents/rules/00-architecture-and-monorepo.md) · [Đối chiếu kiểm thử từng phân hệ](../qa/responsive-acceptance-2026-12/README.md).

## Công nghệ theo nơi chạy

| Nơi chạy | Công nghệ | Nguồn quản lý phiên bản |
|---|---|---|
| Build và kiểm thử | `turbo 2.11.10`, `typescript 5.9.3`, `vitest 5.1.0` | [Manifest](../../package.json) |
| API và dữ liệu | `@nestjs/core 11.2.8`, `@prisma/client 6.19.3`, `socket.io ^4.8.4` | [Manifest](../../apps/api-server/package.json) |
| Giao diện | `react ^19.3.1`, `vite ^8.3.6`, `tailwindcss ^3.4.19`, `@tanstack/react-query ^5.106.1`, `@tanstack/react-table ^8.21.3`, `zustand ^5.1.0`, `@playwright/test ^1.65.1` | [Manifest](../../apps/web-app/package.json) |
| Hợp đồng chung | `zod 4.6.7` | [Manifest](../../packages/shared/package.json) |
| Môi trường dựng và lưu trữ | Node 24 trong CI và image, pnpm 12.18.0, PostgreSQL 16 | [CI](../../.github/workflows/ci.yml) · [API image](../../apps/api-server/Dockerfile) · [DB image](../../Dockerfile.postgres) |

Phiên bản có ký hiệu `^` là dải phiên bản trong manifest. Bản cài từ checkout dùng [pnpm-lock.yaml](../../pnpm-lock.yaml).

Web tĩnh chạy trong Caddy 2 Alpine. Image bot nghiệp vụ dùng Alpine, Python 3 và PostgreSQL client. Script bảo trì host dùng Bash hoặc sh, unit/timer dùng systemd, còn kịch bản tải chạy bằng k6. Các công cụ này phục vụ từng môi trường riêng. Người phát triển chạy ứng dụng bằng workspace Node và PostgreSQL. [Caddy](../../Dockerfile.caddy) · [Bot](../../scripts/monitoring/Dockerfile.business) · [Kịch bản tải](../../scripts/load-test-40vus.js)

## Cách dùng package shared

`@fnb/shared` xuất JavaScript và khai báo kiểu từ `dist/`. Build package này trước khi chạy API và web từ checkout mới. Các schema cụ thể dưới đây là điểm vào để tra tên field, enum, mặc định, giới hạn và cách chuẩn hoá dữ liệu. [Manifest và exports](../../packages/shared/package.json) · [Barrel](../../packages/shared/src/index.ts)

| Nhóm | Hợp đồng nguồn |
|---|---|
| Kiểu dùng chung, quyền, phiên và mật khẩu | [Tiền, số lượng, phân trang](../../packages/shared/src/schemas/common.schema.ts) · [RBAC](../../packages/shared/src/schemas/rbac.schema.ts) · [Mật khẩu](../../packages/shared/src/schemas/password.schema.ts) · [Hồ sơ/MFA](../../packages/shared/src/schemas/profile.schema.ts) |
| Bán hàng | [Đơn, dòng món, nháp và thanh toán](../../packages/shared/src/schemas/order.schema.ts) · [Thực đơn](../../packages/shared/src/schemas/menu.schema.ts) · [Giảm giá](../../packages/shared/src/schemas/discount.schema.ts) · [Người nhận QR](../../packages/shared/src/schemas/payment-qr.schema.ts) |
| Vận hành quán | [Dashboard](../../packages/shared/src/schemas/dashboard.schema.ts) · [Kho](../../packages/shared/src/schemas/inventory.schema.ts) · [Dòng tiền](../../packages/shared/src/schemas/cashflow.schema.ts) · [Nhân sự](../../packages/shared/src/schemas/hr-schedule.schema.ts) · [MDM](../../packages/shared/src/schemas/mdm.schema.ts) |
| Dùng xuyên phân hệ | [Cài đặt cửa hàng](../../packages/shared/src/schemas/store-settings.schema.ts) · [Lona](../../packages/shared/src/schemas/ai-assistant.schema.ts) · [Web Push](../../packages/shared/src/schemas/web-push.schema.ts) · [Audit](../../packages/shared/src/schemas/audit-log.schema.ts) · [Lỗi API](../../packages/shared/src/schemas/api-error.schema.ts) · [Nhật ký sự cố](../../packages/shared/src/schemas/system-error.schema.ts) · [Tương thích tiến](../../packages/shared/src/schemas/response-compat.util.ts) |

Các hàm shared còn tính giảm giá, xác định món thay thế và định dạng nhãn mang về. Web dùng cùng logic để trình bày lựa chọn. Backend dùng hợp đồng và dữ liệu hiện hành để quyết định kết quả ghi. [Tiện ích nghiệp vụ](../../packages/shared/src/utils) · [Enum](../../packages/shared/src/enums) · [Catalog hằng số](../../packages/shared/src/constants)

## Phân ranh và design pattern

- **Modular monolith và dependency injection.** AppModule ghép 14 module nghiệp vụ/vận hành (gồm `HandbookModule` và `SystemErrorsModule`) với 6 module hạ tầng của dự án gồm Prisma, audit, realtime, health, monitoring và API nghiệp vụ nội bộ. Tính cả AppModule có 20 lớp module nội bộ được nhập. Nest ConfigModule nạp và kiểm cấu hình môi trường. Controller nhận request, guard kiểm quyền, pipe parse dữ liệu rồi service mới xử lý nghiệp vụ. [AppModule](../../apps/api-server/src/app.module.ts) · [Controller dashboard](../../apps/api-server/src/modules/dashboard/dashboard.controller.ts)
- **Hợp đồng dùng chung.** Cả web và API nhập schema, kiểu suy diễn, enum và hằng số từ `@fnb/shared`. Một thay đổi ở schema có thể ảnh hưởng form nhập, request và lỗi trả về. Kiểm tra cả bên gọi và handler. [Shared](../../packages/shared/src/index.ts) · [Validation pipe](../../apps/api-server/src/common/pipes/zod-validation.pipe.ts) · [API theo từng method](../api/http-api.md)
- **Frontend theo tính năng.** Router ghép trang desktop, touch và QR. TanStack Query quản lý dữ liệu máy chủ, Zustand giữ trạng thái phiên và tuỳ chỉnh phía client. UI dùng chung như trợ lý, nút két và mẫu phiếu nằm ngoài thư mục feature. [Router](../../apps/web-app/src/router.tsx) · [Stores](../../apps/web-app/src/stores) · [Quy tắc import](../../.agents/rules/00-architecture-and-monorepo.md)
- **Giao dịch và cạnh tranh.** Đổi/gộp bàn, chuyển trạng thái đơn và thanh toán cần đọc lại bản ghi trong giao dịch. Khi khoá nhiều bản ghi, quy tắc là khoá đơn, rồi bàn, rồi giảm giá theo ID tăng dần trong từng nhóm. Luồng giỏ lưu tạm dùng revision để phát hiện ghi đè. [TableTransferService](../../apps/api-server/src/modules/pos/table-transfer.service.ts) · [Rule giao dịch](../../.agents/rules/01-database-and-concurrency.md)
- **Sự kiện và phòng nhận.** Gateway phân phối sự kiện cho phiên, tài khoản, phòng nhân viên theo quyền, hoặc phòng QR đúng bàn/đơn. Frontend nhận thay đổi mà không cần tải lại trang. Shared khai báo 25 tên sự kiện. [Gateway](../../apps/api-server/src/gateways/pos-socket.gateway.ts) · [Tên sự kiện và phòng](../../packages/shared/src/constants/socket-events.ts)
- **Thiết bị và phương thức in.** UI đưa phiếu cho thermal print provider. Driver được cấu hình theo thiết bị. Đường in LAN gọi service backend tới máy in được phép. Lệnh in phiếu, mở két thủ công và mở két theo thanh toán có endpoint và điều kiện riêng. [Provider](../../apps/web-app/src/components/print-slips/thermal-print-provider.tsx) · [LAN](../../apps/api-server/src/modules/pos/thermal-lan-print.service.ts) · [Két tiền](../../apps/api-server/src/modules/pos/cash-drawer.service.ts)

## Bên trong ứng dụng web

Lúc khởi động, `index.html` nạp tuần tự `theme-init.js` và `boot-guard.js` (thuần ES5, CSP `script-src 'self'`), hiển thị vỏ chờ tải trong `#root` kèm `<noscript>`, rồi chạy `bootstrap.ts` (`browser-polyfills.ts` → `z.config({ jitless: true })` → `installChunkLoadAutoRecovery()` → dynamic `import('./main')`). `AppProvider` lồng các lớp dùng chung theo thứ tự Query → đồng bộ phiên giữa các tab → cấu hình cửa hàng → theme → socket; còn `ThermalPrintProvider` được bọc cùng `AppShell` trong `StaffShellLayout` (lazy-loaded) để khách quét QR `/q/:token`, `/qr/:token` không tải trước mã in nhiệt hay Touch Shell. Ngưỡng trình duyệt mục tiêu được khoá bằng Vite `build.target`/`cssTarget` và cổng AST `check:compat`: **iOS 12.2+ (Safari 12.1+), Android Chrome/WebView 71+, Firefox 78+, Edge 79+, Samsung Internet 11+, Opera 58+ / Mobile 50+, Cốc Cốc, Brave, Zalo, HeyTapBrowser, MIUI**. [AppProvider](../../apps/web-app/src/providers/app-provider.tsx) · [StaffShellLayout](../../apps/web-app/src/components/layout/staff-shell-layout.tsx) · [boot-guard.js](../../apps/web-app/public/boot-guard.js) · [browser-polyfills.ts](../../apps/web-app/src/lib/browser-polyfills.ts)

| Nhu cầu | Thành phần chịu trách nhiệm | Khi chẩn đoán |
|---|---|---|
| Phục hồi phiên sau tải trang hoặc đổi tài khoản ở tab khác | Auth store giữ access token trong bộ nhớ. Provider nghe thông báo phiên giữa các tab, dọn query, đặt lại trợ lý và phục hồi phiên nếu cần. | Phân biệt cookie refresh, marker đồng bộ giữa tab và quyền thật phía API. [Auth store](../../apps/web-app/src/stores/auth.store.ts) |
| Lấy dữ liệu và hiển thị lỗi nền | Query provider và API client xử lý cache, trạng thái kết nối, timeout và lỗi. | Lỗi tải lần đầu khác với lỗi refresh khi màn hình vẫn còn dữ liệu cũ. [Query provider](../../apps/web-app/src/providers/query-provider.tsx) |
| Theme và kích thước hiển thị | StoreSettingsProvider nạp chính sách quán, ThemeProvider áp dụng theme. Trang QR tự quản lý theme của khách. | Kiểm cài đặt toàn quán trước khi phục hồi tuỳ chọn của tài khoản. [Theme](../../apps/web-app/src/providers/theme-provider.tsx) · [Store settings](../../apps/web-app/src/providers/store-settings-provider.tsx) |
| Bảng dữ liệu, export và audit | BaseTable dùng lại giữa các màn quản trị. Tiện ích xuất Excel, drawer lịch sử 13 module, parser và pop-up Trước/Sau (`schemaVersion: 2`) nằm ở phần dùng chung — đồng thời được Dashboard gắn kết trực tiếp ở danh sách nhật ký gần đây. | Đối chiếu bộ lọc, định dạng hợp đồng `@fnb/shared`, quyền xem `MENU`/`RBAC`/`EMPLOYEES` và phạm vi trả về của API. [BaseTable](../../apps/web-app/src/components/base-table) · [Excel](../../apps/web-app/src/lib/excel-export.ts) · [Audit](../../apps/web-app/src/components/audit-history-drawer) |
| In tại quầy | Provider chọn mẫu phiếu, mã hoá ESC/POS và chuyển qua driver của máy. Bộ font, logo trạm và mẫu phiếu nằm cùng thư mục. | Khi phiếu sai nội dung, kiểm mẫu và snapshot. Khi nội dung đúng nhưng giấy không ra, kiểm driver, quyền và đích thiết bị. [Bộ in](../../apps/web-app/src/components/print-slips) |
| Tài nguyên tĩnh | Caddy phục vụ bundle, font, ảnh và âm thanh. Các đoạn âm báo tiếng Việt có script tạo riêng. Service worker nhận push. | Kiểm URL và cache tài nguyên, rồi đối chiếu điều kiện kích hoạt âm thanh của phiên quầy. [Tài nguyên công khai](../../apps/web-app/public) · [Tạo âm thanh](../../apps/web-app/scripts/generate-vi-voice-assets.mjs) · [Web Push](../api/realtime-and-web-push.md) |
| Đồng bộ phiên bản sau deploy, VPN offline & báo lỗi | `app-version-sync.ts` kiểm hash bundle mới qua `/index.html`, hiển thị banner cập nhật không tự tắt trong `AppShell`, và tự reload đúng 1 lần (cooldown 30s) khi gặp lỗi chunk hoặc lệch schema QR. `api-client.ts` phát tín hiệu xóa banner offline giả khi dùng VPN nếu có phản hồi HTTP `< 502`, đồng thời áp dụng wake-up grace 5s cho `GET` nền và báo lỗi ngay với thao tác ghi về `SystemErrorsModule`. | Đối chiếu `build_version`, `explainSystemErrorPlainVi()` và quy tắc ngưỡng Telegram tại [Quy tắc 06](../../.agents/rules/06-error-handling-and-logging.md). [app-version-sync](../../apps/web-app/src/lib/app-version-sync.ts) · [error-telemetry](../../apps/web-app/src/lib/error-telemetry.ts) |

Xem [đối chiếu từng phân hệ](module-map.md) để nối các lớp dùng chung này với màn hình nghiệp vụ và module Nest tương ứng.

## Từ màn hình tới nghiệp vụ

Mỗi hàng là một thư mục feature của web. Nhiều màn hình có thể dùng chung một module NestJS. Ví dụ, nhân viên, lịch làm việc và bảng lương dùng chung `hr-schedule`. Bảng nối tới trang và controller để lần theo luồng đọc, ghi hoặc xuất báo cáo.

| Feature | Điểm vào giao diện | Controller liên quan |
|---|---|---|
| `dashboard` | [dashboard-page](../../apps/web-app/src/features/dashboard/components/dashboard-page.tsx) | [dashboard.controller](../../apps/api-server/src/modules/dashboard/dashboard.controller.ts) |
| `menu` | [menu-management-page](../../apps/web-app/src/features/menu/components/menu-management-page.tsx) · [touch-stock-status-page](../../apps/web-app/src/features/menu/components/touch-stock-status-page.tsx) | [menu.controller](../../apps/api-server/src/modules/menu/menu.controller.ts) |
| `pos-counter` | [pos-unified-page](../../apps/web-app/src/features/pos-counter/components/pos-unified-page.tsx) · [pos-touch-page](../../apps/web-app/src/features/pos-counter/touch/pos-touch-page.tsx) | [pos-push.controller](../../apps/api-server/src/modules/pos/pos-push.controller.ts) · [pos.controller](../../apps/api-server/src/modules/pos/pos.controller.ts) |
| `qr-order` | [qr-order-page](../../apps/web-app/src/features/qr-order/components/qr-order-page.tsx) | [pos.controller](../../apps/api-server/src/modules/pos/pos.controller.ts) |
| `discounts` | [discounts-page](../../apps/web-app/src/features/discounts/components/discounts-page.tsx) | [discounts.controller](../../apps/api-server/src/modules/discounts/discounts.controller.ts) |
| `invoices` | [invoices-page](../../apps/web-app/src/features/invoices/components/invoices-page.tsx) | [invoices.controller](../../apps/api-server/src/modules/pos/invoices.controller.ts) |
| `inventory` | [inventory-page](../../apps/web-app/src/features/inventory/components/inventory-page.tsx) | [inventory.controller](../../apps/api-server/src/modules/inventory/inventory.controller.ts) |
| `cashflow` | [cashflow-page](../../apps/web-app/src/features/cashflow/components/cashflow-page.tsx) | [cashflow.controller](../../apps/api-server/src/modules/cashflow/cashflow.controller.ts) |
| `payment-qr` | [payment-qr-page](../../apps/web-app/src/features/payment-qr/components/payment-qr-page.tsx) | [payment-qr.controller](../../apps/api-server/src/modules/payment-qr/payment-qr.controller.ts) |
| `employees` | [employees-page](../../apps/web-app/src/features/employees/components/employees-page.tsx) | [employees.controller](../../apps/api-server/src/modules/hr-schedule/employees.controller.ts) |
| `schedules` | [schedules-matrix-page](../../apps/web-app/src/features/schedules/components/schedules-matrix-page.tsx) | [schedules.controller](../../apps/api-server/src/modules/hr-schedule/schedules.controller.ts) |
| `payroll` | [payroll-page](../../apps/web-app/src/features/payroll/components/payroll-page.tsx) | [payroll.controller](../../apps/api-server/src/modules/hr-schedule/payroll.controller.ts) |
| `master-data` | [master-data-page](../../apps/web-app/src/features/master-data/components/master-data-page.tsx) | [mdm.controller](../../apps/api-server/src/modules/mdm/mdm.controller.ts) |
| `rbac` | [rbac-users-page](../../apps/web-app/src/features/rbac/components/rbac-users-page.tsx) | [users.controller](../../apps/api-server/src/modules/iam/users.controller.ts) |
| `store-settings` | [desktop-printer-page](../../apps/web-app/src/features/store-settings/components/desktop-printer-page.tsx) · [store-settings-page](../../apps/web-app/src/features/store-settings/components/store-settings-page.tsx) · [touch-printer-page](../../apps/web-app/src/features/store-settings/components/touch-printer-page.tsx) | [store-settings.controller](../../apps/api-server/src/modules/store-settings/store-settings.controller.ts) |
| `profile` | [login-page](../../apps/web-app/src/features/profile/components/login-page.tsx) · [profile-page](../../apps/web-app/src/features/profile/components/profile-page.tsx) | [audit-log.controller](../../apps/api-server/src/common/audit/audit-log.controller.ts) · [iam.controller](../../apps/api-server/src/modules/iam/iam.controller.ts) · [profile.controller](../../apps/api-server/src/modules/iam/profile.controller.ts) |
| `handbook` | [handbook-page](../../apps/web-app/src/features/handbook/components/handbook-page.tsx) | [handbook.controller](../../apps/api-server/src/modules/handbook/handbook.controller.ts) |
| `system-errors` | [system-errors-page](../../apps/web-app/src/features/system-errors/components/system-errors-page.tsx) | [system-errors.controller](../../apps/api-server/src/modules/system-errors/system-errors.controller.ts) · [telemetry.controller](../../apps/api-server/src/modules/system-errors/telemetry.controller.ts) |


Trợ lý Lona nằm trong bộ component chung. Khi mở trợ lý, web đọc trạng thái theo phiên client và màn hình. Các yêu cầu chat và reset đi vào `AiAssistantModule`. Bot Telegram vận hành có tiến trình và cấu hình triển khai riêng. [Drawer](../../apps/web-app/src/components/ai-assistant/ai-assistant-drawer.tsx) · [Service trợ lý web](../../apps/api-server/src/modules/ai-assistant/ai-assistant.service.ts) · [Compose bot](../../scripts/monitoring/compose.business.yml)

### Trợ lý Lona xử lý một câu hỏi như thế nào?

1. Drawer lấy trạng thái qua `GET /api/v1/ai-assistant/status`. API xét cấu hình bật/tắt chung, hai engine Local và Gemini, ngữ cảnh màn hình và tài khoản để trả trạng thái cùng gợi ý. Quản trị cấu hình hai engine trong phần trợ lý của cài đặt cửa hàng. [Panel cài đặt](../../apps/web-app/src/features/store-settings/components/ai-assistant-settings-panel.tsx)
2. `POST /api/v1/ai-assistant/chat` nhận câu hỏi cùng ngữ cảnh theo schema chung. Nếu cửa hàng tắt trợ lý, API trả 403 với mã `AI_ASSISTANT_DISABLED`. Policy ánh xạ ý định hoặc tool tới quyền nghiệp vụ. Ví dụ, thống kê món kiểm quyền Dashboard, còn số liệu lợi nhuận có điều kiện quyền riêng. [Schema](../../packages/shared/src/schemas/ai-assistant.schema.ts) · [Policy](../../apps/api-server/src/modules/ai-assistant/rbac-tool-policy.service.ts)
3. Service chọn nhánh xử lý theo yêu cầu, engine đang bật, phạm vi quyền và khả năng phục vụ. Nhánh Gemini đọc cấu hình model, khoá và hạn mức từ môi trường máy chủ. Khi chẩn đoán, đối chiếu trạng thái engine và kết quả của API trước khi kết luận có lỗi kết nối. [Service điều phối](../../apps/api-server/src/modules/ai-assistant/ai-assistant.service.ts) · [Gemini](../../apps/api-server/src/modules/ai-assistant/gemini-multipool.service.ts)
4. Lịch sử hội thoại ở bộ nhớ tiến trình, phân theo người dùng và phiên client. Bộ nhớ giữ tối đa tám lượt hỏi/đáp cho mỗi phiên, tối đa 200 phiên và dọn phiên quá 15 phút từ lần cập nhật. `POST /api/v1/ai-assistant/reset` xoá hội thoại của người dùng và phiên được chỉ định. [Bộ nhớ hội thoại](../../apps/api-server/src/modules/ai-assistant/ai-session-memory.service.ts)

## Ví dụ từ gọi món đến kết ca

1. Khách quét QR, trang gọi món gửi yêu cầu đặt món. Backend kiểm điều kiện QR và đích bàn/mang về. Đơn QR mới vào trạng thái chờ. Quầy nhận thông báo theo quyền của phiên. [Controller POS](../../apps/api-server/src/modules/pos/pos.controller.ts) · [Gateway](../../apps/api-server/src/gateways/pos-socket.gateway.ts)
2. Khi quầy gửi bếp, hệ thống lấy các dòng `NEW`, phân rã combo theo trạm, ghi trạng thái và trả phiếu theo bếp. Gửi lại khi hết dòng mới trả danh sách rỗng. Khi cần in lại, quầy dùng thao tác reprint. [KitchenSplitService](../../apps/api-server/src/modules/pos/kitchen-split.service.ts)
3. In tạm tính giữ đơn đang phục vụ. Với tách bill, bản ghi `split_payment_quotes` lưu lựa chọn món, số tiền và người nhận để đối chiếu lúc chốt. Thanh toán trọn đơn chuyển hóa đơn sang `PAID`. Nếu thu ngân chọn giữ bàn, bàn vẫn `OCCUPIED` và chưa đôn đơn chờ. Khi trả bàn, hệ thống đôn đơn chờ nếu có, nếu không thì chuyển bàn sang `AVAILABLE`. Xem [sơ đồ trạng thái](order-state-machines.mmd) và [trình tự thanh toán](pos-sequences.mmd). Với CASH hoặc SPLIT có tiền mặt, việc mở két theo hoá đơn dùng grant gắn với phiên thu tiền. [ERD](../data/entity-relationships.mmd) · [Hợp đồng POS](../api/http-api.md#poscontroller)
4. Kết ca cộng phần tiền mặt đã thu, trừ phiếu nhập lấy từ két và đối chiếu với tiền đếm thực tế. Báo cáo doanh thu có thể gồm cả chuyển khoản. [Quy tắc kết ca](../../.agents/rules/02-pos-kitchen-and-cashflow-logic.md) · [Module cashflow](../../apps/api-server/src/modules/cashflow)

## Dữ liệu và vận hành

Schema Prisma ánh xạ 24 bảng ứng dụng. 39 migration SQL còn định nghĩa các CHECK, index và hàm tìm kiếm. Dùng ERD để đọc quan hệ, dùng file migration để xác định điều kiện thực thi ngay cả khi ghi dữ liệu bên ngoài Prisma. [Schema](../../apps/api-server/prisma/schema.prisma) · [Migration](../../apps/api-server/prisma/migrations) · [ERD](../data/entity-relationships.mmd)

Quy trình đưa một commit lên quán gồm kiểm CI, chuẩn bị TLS và môi trường, migration bằng principal bảo trì, cấp quyền runtime, chạy dịch vụ và kiểm image. [Git và VPS](../operations/git-and-vps-deployment.md)
