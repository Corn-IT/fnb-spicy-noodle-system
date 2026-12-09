# Đối chiếu phân hệ với mã nguồn

Muốn biết một thao tác trên màn hình do phần nào xử lý, chọn phân hệ bên dưới, mở controller để xem hợp đồng HTTP rồi theo service tới dữ liệu. Bảng dữ liệu được nhắc là nơi đối chiếu nghiệp vụ chính. Các phép ghi nhật ký, xác thực và phát sự kiện dùng chung giữa nhiều phân hệ.

## dashboard

**Dashboard.** Tổng hợp doanh thu, bàn, cảnh báo, kỳ so sánh và món đã thanh toán. Quyền xem lợi nhuận quyết định dữ liệu nhạy cảm hiển thị.

- Màn hình: [dashboard-page](../../apps/web-app/src/features/dashboard/components/dashboard-page.tsx)
- API: [DashboardController](../api/http-api.md#dashboardcontroller)
- Dữ liệu liên quan: `orders`, `order_items`, `inventory_imports`.
- Khi đối chiếu: Đối chiếu ngày kinh doanh, bộ lọc kỳ và meta.canViewSales trước khi so số lượng với hoá đơn.
- Kiểm thử giao diện trong repo: [daily-item-sales-section.test](../../apps/web-app/src/features/dashboard/__tests__/daily-item-sales-section.test.tsx) · [dashboard-page.test](../../apps/web-app/src/features/dashboard/__tests__/dashboard-page.test.tsx).

## menu

**Thực đơn.** Quản lý sản phẩm, trạm, danh mục, combo, nhóm chọn và trạng thái còn món. Màn báo hết món dùng lại dữ liệu thực đơn.

- Màn hình: [menu-management-page](../../apps/web-app/src/features/menu/components/menu-management-page.tsx) · [product-form-drawer](../../apps/web-app/src/features/menu/components/product-form-drawer.tsx) · [modifier-group-card](../../apps/web-app/src/features/menu/components/modifier-group-card.tsx) · [touch-stock-status-page](../../apps/web-app/src/features/menu/components/touch-stock-status-page.tsx)
- API: [MenuController](../api/http-api.md#menucontroller)
- Dữ liệu liên quan: `products`, `combo_items`, `modifier_groups`, `modifiers`, `master_data`.
- Khi đối chiếu: Combo cần gửi tới từng trạm vật lý. Nhóm tuỳ chọn có `sort_order`, bảo toàn ID khi cập nhật sản phẩm (`PUT`) và ép `0đ` ở nhóm mặc định/đổi món; món `isAvailable = false` (và món hết toàn bộ tuỳ chọn bắt buộc) giữ hiển thị ở trạng thái vô hiệu hoá `Tạm hết` trên cả POS lẫn QR.
- Kiểm thử giao diện trong repo: [dialogs-and-api.test](../../apps/web-app/src/features/menu/__tests__/dialogs-and-api.test.tsx) · [menu-management-page.test](../../apps/web-app/src/features/menu/__tests__/menu-management-page.test.tsx) · [product-form-drawer.test](../../apps/web-app/src/features/menu/__tests__/product-form-drawer.test.tsx).

## pos-counter

**Quầy POS.** Tạo đơn, lưu nháp, điều phối bàn, gửi bếp, giảm giá, in phiếu và thu tiền. Cùng một đơn dùng trên desktop và màn hình cảm ứng.

- Màn hình: [pos-unified-page](../../apps/web-app/src/features/pos-counter/components/pos-unified-page.tsx) · [pos-touch-page](../../apps/web-app/src/features/pos-counter/touch/pos-touch-page.tsx) · [pos-menu-panel](../../apps/web-app/src/features/pos-counter/components/pos-menu-panel.tsx) · [touch-bottom-nav](../../apps/web-app/src/components/touch-shell/touch-bottom-nav.tsx) · [pos-mode-transition](../../apps/web-app/src/components/touch-shell/pos-mode-transition.tsx)
- API & Hợp đồng dùng chung: [PosPushController](../api/http-api.md#pospushcontroller) · [PosController](../api/http-api.md#poscontroller) · [order-split.util](../../packages/shared/src/utils/order-split.util.ts)
- Dữ liệu liên quan: `orders`, `order_items`, `dining_tables`, `pos_drafts`, `takeaway_sequences`, `split_payment_quotes`, `cash_drawer_grants`.
- Khi đối chiếu: Giỏ nháp có revision. Gửi bếp lấy phần mới. Phiếu tách gắn với món và người nhận; chỉ cho phép tách tạm tính/thanh toán khi tổng phần món active `> 1` (`409 POS_SPLIT_REQUIRES_MULTIPLE_ITEMS`). Mở két sau thu tiền dùng quyền một lần của phiên. Món `NEW` thuộc đơn `QR_CODE` có ghi chú nghi vấn hiển thị cờ nhắc nhẹ thu ngân kiểm tra.
- Kiểm thử trong repo: [order-split.util.spec](../../packages/shared/src/__tests__/order-split.util.spec.ts) · [checkout-cash-drawer.test](../../apps/web-app/src/features/pos-counter/__tests__/checkout-cash-drawer.test.tsx) · [pos-counter.test](../../apps/web-app/src/features/pos-counter/__tests__/pos-counter.test.tsx) · [pos-touch-page.test](../../apps/web-app/src/features/pos-counter/touch/__tests__/pos-touch-page.test.tsx) · [touch-shell-and-hub.test](../../apps/web-app/src/components/touch-shell/__tests__/touch-shell-and-hub.test.tsx) · [pos-note-guard-flags.test](../../apps/web-app/src/features/pos-counter/__tests__/pos-note-guard-flags.test.tsx).

## qr-order

**Đặt món bằng QR.** Khách mở thực đơn theo QR bàn hoặc mang về, tạo đơn và gọi thêm. Phiên khách nhận thông báo duyệt, huỷ hoặc đổi đích đơn.

- Màn hình: [qr-order-page](../../apps/web-app/src/features/qr-order/components/qr-order-page.tsx) · [qr-order-header](../../apps/web-app/src/features/qr-order/components/qr-order-header.tsx) · [qr-food-pattern-light](../../apps/web-app/public/images/qr-food-pattern-light.svg) · [qr-food-pattern-dark](../../apps/web-app/public/images/qr-food-pattern-dark.svg)
- API: [PosController](../api/http-api.md#poscontroller)
- Dữ liệu liên quan: `dining_tables`, `orders`, `order_items`, `products`.
- Khi đối chiếu: Khi QR đổi hoặc phiên chuyển bàn, đối chiếu token, phiên khách và sự kiện đúng bàn/đơn. Ghi chú món và ghi chú Mang về đi qua `QrNoteGuard` (`@fnb/shared`) để gợi ý chọn tuỳ chọn trả phí theo cấu hình `qr.noteGuard`.
- Kiểm thử giao diện trong repo: [modifier-selector-sheet.test](../../apps/web-app/src/features/qr-order/__tests__/modifier-selector-sheet.test.tsx) · [qr-order-product-grid.test](../../apps/web-app/src/features/qr-order/__tests__/qr-order-product-grid.test.tsx) · [qr-note-guard.test](../../apps/web-app/src/features/qr-order/__tests__/qr-note-guard.test.tsx) · [qr-order-categories.test](../../apps/web-app/src/features/qr-order/__tests__/qr-order-categories.test.tsx).

## discounts

**Mã giảm giá.** Thiết lập giá trị, đối tượng, điều kiện thời gian và số lượt dùng. POS tính số tiền đủ điều kiện theo phạm vi ưu đãi.

- Màn hình: [discounts-page](../../apps/web-app/src/features/discounts/components/discounts-page.tsx)
- API: [DiscountsController](../api/http-api.md#discountscontroller)
- Dữ liệu liên quan: `discounts`, `discount_targets`, `orders`.
- Khi đối chiếu: Đối chiếu snapshot trên đơn, số lượt đã dùng và trạng thái đơn trước khi giải thích kết quả giảm.
- Kiểm thử giao diện trong repo: [discounts.test](../../apps/web-app/src/features/discounts/__tests__/discounts.test.tsx).

## invoices

**Hoá đơn.** Tra đơn, in lại, đề nghị chỉnh phương thức thu, duyệt hoặc huỷ. Các thao tác có quyền riêng.

- Màn hình: [invoices-page](../../apps/web-app/src/features/invoices/components/invoices-page.tsx)
- API: [InvoicesController](../api/http-api.md#invoicescontroller)
- Dữ liệu liên quan: `orders`, `order_items`, `payment_accounts`, `audit_logs`.
- Khi đối chiếu: Khi duyệt sửa phương thức thu, kiểm yêu cầu còn hiệu lực và ảnh hưởng tới phần tiền mặt của ca.
- Kiểm thử giao diện trong repo: [invoices.test](../../apps/web-app/src/features/invoices/__tests__/invoices.test.tsx).

## inventory

**Nhập hàng.** Lưu phiếu nhập cùng nguyên liệu, nhà cung cấp, giá và nguồn chi. Phiếu có thể bị huỷ theo điều kiện của ca.

- Màn hình: [inventory-page](../../apps/web-app/src/features/inventory/components/inventory-page.tsx)
- API: [InventoryController](../api/http-api.md#inventorycontroller)
- Dữ liệu liên quan: `inventory_imports`, `master_data`.
- Khi đối chiếu: Kết ca chỉ trừ phiếu còn hiệu lực và chi từ két. Phiếu dùng nguồn ngoài vẫn có mặt ở sổ nhập hàng.
- Kiểm thử giao diện trong repo: [inventory.test](../../apps/web-app/src/features/inventory/__tests__/inventory.test.tsx).

## cashflow

**Dòng tiền và kết ca.** Quản lý ngân sách, xem số liệu kết ca theo quyền, ghi tiền đếm và xử lý chênh lệch.

- Màn hình: [cashflow-page](../../apps/web-app/src/features/cashflow/components/cashflow-page.tsx)
- API: [CashflowController](../api/http-api.md#cashflowcontroller)
- Dữ liệu liên quan: `cash_drawer_settlements`, `orders`, `inventory_imports`, `master_data`.
- Khi đối chiếu: Đối chiếu phần tiền mặt của CASH/SPLIT và các phiếu nhập từ két trong kỳ.
- Kiểm thử giao diện trong repo: [cashflow.test](../../apps/web-app/src/features/cashflow/__tests__/cashflow.test.tsx).

## payment-qr

**Tài khoản nhận chuyển khoản.** Quản lý người nhận, thứ tự ưu tiên, trạng thái và hạn mức phục vụ chọn QR lúc in phiếu.

- Màn hình: [payment-qr-page](../../apps/web-app/src/features/payment-qr/components/payment-qr-page.tsx)
- API: [PaymentQrController](../api/http-api.md#paymentqrcontroller)
- Dữ liệu liên quan: `payment_accounts`, `orders`, `split_payment_quotes`.
- Khi đối chiếu: Khi kiểm giao dịch cũ, dùng tài khoản đã ghi cho phiếu hoặc đơn cùng số tiền chuyển khoản.
- Kiểm thử giao diện trong repo: [payment-qr.test](../../apps/web-app/src/features/payment-qr/__tests__/payment-qr.test.tsx).

## employees

**Nhân viên.** Tạo hồ sơ, gán chức vụ/chuyên môn, liên kết tài khoản và thay đổi trạng thái làm việc.

- Màn hình: [employees-page](../../apps/web-app/src/features/employees/components/employees-page.tsx)
- API: [EmployeesController](../api/http-api.md#employeescontroller)
- Dữ liệu liên quan: `employees`, `users`, `master_data`.
- Khi đối chiếu: Phân biệt trạng thái của hồ sơ và quyền đăng nhập của tài khoản liên kết.
- Kiểm thử giao diện trong repo: [employees-page.test](../../apps/web-app/src/features/employees/__tests__/employees-page.test.tsx) · [employees.api.test](../../apps/web-app/src/features/employees/api/__tests__/employees.api.test.tsx).

## schedules

**Lịch làm việc.** Lập lịch theo tuần và ô ca, chọn ca chuẩn hoặc giờ riêng, lưu thay đổi và sao chép tuần.

- Màn hình: [schedules-matrix-page](../../apps/web-app/src/features/schedules/components/schedules-matrix-page.tsx)
- API: [SchedulesController](../api/http-api.md#schedulescontroller)
- Dữ liệu liên quan: `work_schedules`, `employees`.
- Khi đối chiếu: Tuần bắt đầu, ngày trong tuần và ô ca xác định dòng lịch dùng để tính công.
- Kiểm thử giao diện trong repo: [schedules.api.test](../../apps/web-app/src/features/schedules/api/__tests__/schedules.api.test.tsx) · [schedules-matrix.test](../../apps/web-app/src/features/schedules/components/schedules-matrix.test.tsx).

## payroll

**Bảng lương.** Tổng hợp công theo lịch, định mức lương và điều chỉnh tiền lương trong kỳ.

- Màn hình: [payroll-page](../../apps/web-app/src/features/payroll/components/payroll-page.tsx)
- API: [PayrollController](../api/http-api.md#payrollcontroller)
- Dữ liệu liên quan: `work_schedules`, `employees`, `master_data`.
- Khi đối chiếu: Kiểm loại nhân viên, cấu hình tính công và khoản điều chỉnh khi đối chiếu bảng lương.
- Kiểm thử giao diện trong repo: [payroll.test](../../apps/web-app/src/features/payroll/__tests__/payroll.test.tsx).

## master-data

**Danh mục dùng chung.** Chuẩn hoá và tra cứu danh mục phục vụ thực đơn, nhân sự, nhập hàng. Đường lookup phục vụ tài khoản đã đăng nhập.

- Màn hình: [master-data-page](../../apps/web-app/src/features/master-data/components/master-data-page.tsx)
- API: [MdmController](../api/http-api.md#mdmcontroller)
- Dữ liệu liên quan: `master_data`.
- Khi đối chiếu: Khoá chống trùng gồm category và normalized_name. Tìm kiếm tiếng Việt có cơ chế chuẩn hoá riêng.
- Kiểm thử giao diện trong repo: [master-data.test](../../apps/web-app/src/features/master-data/__tests__/master-data.test.tsx).

## rbac

**Tài khoản và quyền.** Quản trị liên kết tài khoản, quyền thao tác, mật khẩu và thu hồi phiên. Backend kiểm lại quyền khi nhận request.

- Màn hình: [rbac-users-page](../../apps/web-app/src/features/rbac/components/rbac-users-page.tsx)
- API: [UsersController](../api/http-api.md#userscontroller)
- Dữ liệu liên quan: `users`, `employees`, `audit_logs`.
- Khi đối chiếu: Tách quyền xem màn RBAC với thao tác bắt buộc Super Admin. Thay đổi quyền tác động tới phòng Socket.io.
- Kiểm thử giao diện trong repo: [rbac.test](../../apps/web-app/src/features/rbac/__tests__/rbac.test.tsx).

## store-settings

**Cài đặt cửa hàng và thiết bị.** Cấu hình thương hiệu, giao diện, mẫu in, thông báo, tài sản ảnh và trợ lý. Cấu hình phần cứng máy in lưu theo thiết bị.

- Màn hình: [desktop-printer-page](../../apps/web-app/src/features/store-settings/components/desktop-printer-page.tsx) · [store-settings-page](../../apps/web-app/src/features/store-settings/components/store-settings-page.tsx) · [touch-bottom-nav-customization-panel](../../apps/web-app/src/features/store-settings/components/touch-bottom-nav-customization-panel.tsx) · [display-scale-panel](../../apps/web-app/src/features/store-settings/components/display-scale-panel.tsx) · [qr-note-guard-settings-card](../../apps/web-app/src/features/store-settings/components/qr-note-guard-settings-card.tsx) · [touch-printer-page](../../apps/web-app/src/features/store-settings/components/touch-printer-page.tsx) · [theme-switcher-popover](../../apps/web-app/src/components/theme/theme-switcher-popover.tsx) · [theme-preset-grid](../../apps/web-app/src/components/theme/theme-preset-grid.tsx) · [theme-init](../../apps/web-app/public/theme-init.js)
- API: [StoreSettingsController](../api/http-api.md#storesettingscontroller)
- Dữ liệu liên quan: `master_data`.
- Khi đối chiếu: Khi máy quầy mới có cấu hình in khác, kiểm profile trình duyệt và quyền configureDevicePrinter trước khi đổi cài đặt toàn quán. Cấu hình `qr.noteGuard` và `touchBottomNav` đồng bộ realtime xuống QR & POS/Touch qua `store-settings:updated` (Touch Bottom Nav giữ cố định `#1` `Bán hàng` + tối đa 5 nút phụ lọc theo RBAC).
- Kiểm thử trong repo: [store-settings.service.spec](../../apps/api-server/src/modules/store-settings/__tests__/store-settings.service.spec.ts) · [touch-bottom-nav-customization.test](../../apps/web-app/src/features/store-settings/__tests__/touch-bottom-nav-customization.test.tsx) · [ai-assistant-settings.test](../../apps/web-app/src/features/store-settings/__tests__/ai-assistant-settings.test.tsx) · [qr-note-guard-settings.test](../../apps/web-app/src/features/store-settings/__tests__/qr-note-guard-settings.test.tsx) · [message-catalog-regression.test](../../apps/web-app/src/features/store-settings/__tests__/message-catalog-regression.test.ts).

## profile

**Hồ sơ và phiên cá nhân.** Đăng nhập, đổi mật khẩu, đổi avatar, quản lý MFA, phiên và tuỳ chỉnh cá nhân.

- Màn hình: [login-page](../../apps/web-app/src/features/profile/components/login-page.tsx) · [profile-page](../../apps/web-app/src/features/profile/components/profile-page.tsx)
- API: [AuditLogController](../api/http-api.md#auditlogcontroller) · [IamController](../api/http-api.md#iamcontroller) · [ProfileController](../api/http-api.md#profilecontroller)
- Dữ liệu liên quan: `users`, `employees`.
- Khi đối chiếu: Đăng xuất dọn dữ liệu của phiên. Kiểm lớp tuỳ chỉnh cá nhân và cấu hình toàn cửa hàng khi đối chiếu giao diện.
- Kiểm thử giao diện trong repo: [auth.api.spec](../../apps/web-app/src/features/profile/api/auth.api.spec.ts) · [profile.api.test](../../apps/web-app/src/features/profile/api/profile.api.test.tsx).

## handbook

- Giao diện nhân viên mở danh mục theo hai cách tại `/handbook`, bài riêng tại `/handbook/:articleId`. Hub cảm ứng liên kết vào cùng trang.
- Phiên nhân viên hợp lệ được đọc toàn bộ bài. Quyền thực hiện từng thao tác vẫn được kiểm ở phân hệ nghiệp vụ.
- API phục vụ cả chữ và ảnh từ nội dung đóng gói trong backend. Trình duyệt tải ảnh qua API client có xác thực. [Giao diện](../../apps/web-app/src/features/handbook) · [API](../api/http-api.md#handbookcontroller)

## Route giao diện và quyền xem

Router khai báo cả layout, index và trang bắt đường dẫn sai. Cột quyền đã tính guard của layout cha. Với nhân viên, Super Admin đi qua kiểm tra quyền module. Quyền nhấn nút và quyền của API còn được kiểm trong component, controller hoặc service. [Router](../../apps/web-app/src/router.tsx) · [RbacRouteGuard](../../apps/web-app/src/components/layout/rbac-route-guard.tsx)

| URL | Loại | Trang hoặc component | Điều kiện ở router |
|---|---|---|---|
| `/q/:token` | route | [LazyQrOrderPage](../../apps/web-app/src/router.tsx#L67) | Công khai |
| `/q` | route | [NotFoundPage](../../apps/web-app/src/router.tsx#L78) | Công khai |
| `/q/*` | route | [NotFoundPage](../../apps/web-app/src/router.tsx#L83) | Công khai |
| `/qr/:token` | route | [LazyQrOrderPage](../../apps/web-app/src/router.tsx#L88) | Công khai |
| `/qr` | route | [NotFoundPage](../../apps/web-app/src/router.tsx#L99) | Công khai |
| `/qr/*` | route | [NotFoundPage](../../apps/web-app/src/router.tsx#L104) | Công khai |
| `/login` | route | [LazyLoginPage](../../apps/web-app/src/router.tsx#L109) | Công khai |
| `/` | layout | [AppShell](../../apps/web-app/src/router.tsx#L126) | Phiên nhân viên |
| `/` | index | [PosHomeRedirect](../../apps/web-app/src/router.tsx#L138) | Phiên nhân viên |
| `/dashboard` | route | [LazyDashboardPage](../../apps/web-app/src/router.tsx#L142) | Phiên nhân viên + `dashboard.view` |
| `/pos` | route | [LazyPosUnifiedPage](../../apps/web-app/src/router.tsx#L159) | Phiên nhân viên + `pos.view` |
| `/pos/printer` | route | [LazyDesktopPrinterPage](../../apps/web-app/src/router.tsx#L171) | Phiên nhân viên + `pos.view` |
| `/pos/touch` | layout | [TouchShellLayout](../../apps/web-app/src/router.tsx#L185) | Phiên nhân viên + `pos.view` |
| `/pos/touch` | index | [LazyPosTouchPage](../../apps/web-app/src/router.tsx#L193) | Phiên nhân viên + `pos.view` |
| `/pos/touch/hub` | route | [LazyTouchHubPage](../../apps/web-app/src/router.tsx#L205) | Phiên nhân viên + `pos.view` |
| `/pos/touch/stock-status` | route | [LazyTouchStockStatusPage](../../apps/web-app/src/router.tsx#L217) | Phiên nhân viên + `pos.view` + `menu.view` |
| `/pos/touch/printer` | route | [LazyTouchPrinterPage](../../apps/web-app/src/router.tsx#L231) | Phiên nhân viên + `pos.view` |
| `/pos/touch/invoices` | route | [LazyInvoicesPage](../../apps/web-app/src/router.tsx#L243) | Phiên nhân viên + `pos.view` + `invoices.view` |
| `/pos/touch/cashflow` | route | [LazyCashflowPage](../../apps/web-app/src/router.tsx#L257) | Phiên nhân viên + `pos.view` + `cashflow.view` |
| `/pos/touch/inventory` | route | [LazyInventoryPage](../../apps/web-app/src/router.tsx#L271) | Phiên nhân viên + `pos.view` + `inventory.view` |
| `/pos/touch/dashboard` | route | [LazyDashboardPage](../../apps/web-app/src/router.tsx#L285) | Phiên nhân viên + `pos.view` + `dashboard.view` |
| `/pos/touch/menu` | route | [LazyMenuManagementPage](../../apps/web-app/src/router.tsx#L302) | Phiên nhân viên + `pos.view` + `menu.view` |
| `/pos/touch/discounts` | route | [LazyDiscountsPage](../../apps/web-app/src/router.tsx#L319) | Phiên nhân viên + `pos.view` + `discounts.view` |
| `/pos/touch/payment-qr` | route | [LazyPaymentQrPage](../../apps/web-app/src/router.tsx#L336) | Phiên nhân viên + `pos.view` + `paymentQr.view` |
| `/pos/touch/settings` | route | [LazyStoreSettingsPage](../../apps/web-app/src/router.tsx#L353) | Phiên nhân viên + `pos.view` + `settings.view` |
| `/pos/touch/profile` | route | [LazyProfilePage](../../apps/web-app/src/router.tsx#L365) | Phiên nhân viên + `pos.view` |
| `/pos/touch/*` | route | [Navigate](../../apps/web-app/src/router.tsx#L375) | Phiên nhân viên + `pos.view` |
| `/menu` | route | [LazyMenuManagementPage](../../apps/web-app/src/router.tsx#L381) | Phiên nhân viên + `menu.view` |
| `/invoices` | route | [LazyInvoicesPage](../../apps/web-app/src/router.tsx#L395) | Phiên nhân viên + `invoices.view` |
| `/inventory` | route | [LazyInventoryPage](../../apps/web-app/src/router.tsx#L409) | Phiên nhân viên + `inventory.view` |
| `/cashflow` | route | [LazyCashflowPage](../../apps/web-app/src/router.tsx#L423) | Phiên nhân viên + `cashflow.view` |
| `/payment-qr` | route | [LazyPaymentQrPage](../../apps/web-app/src/router.tsx#L437) | Phiên nhân viên + `paymentQr.view` |
| `/discounts` | route | [LazyDiscountsPage](../../apps/web-app/src/router.tsx#L454) | Phiên nhân viên + `discounts.view` |
| `/employees` | route | [LazyEmployeesPage](../../apps/web-app/src/router.tsx#L468) | Phiên nhân viên + `employees.view` |
| `/schedules` | route | [LazySchedulesMatrixPage](../../apps/web-app/src/router.tsx#L482) | Phiên nhân viên + `schedules.view` |
| `/payroll` | route | [LazyPayrollPage](../../apps/web-app/src/router.tsx#L496) | Phiên nhân viên + `payroll.view` |
| `/master-data` | route | [LazyMasterDataPage](../../apps/web-app/src/router.tsx#L510) | Phiên nhân viên + `mdm.view` |
| `/rbac` | route | [LazyRbacUsersPage](../../apps/web-app/src/router.tsx#L524) | Phiên nhân viên + `rbac.view` |
| `/settings` | route | [LazyStoreSettingsPage](../../apps/web-app/src/router.tsx#L536) | Phiên nhân viên + `settings.view` |
| `/profile` | route | [LazyProfilePage](../../apps/web-app/src/router.tsx#L548) | Phiên nhân viên |
| `/handbook/:articleId?` | route | [HandbookPage](../../apps/web-app/src/features/handbook) | Phiên nhân viên |
| `/*` | route | [NotFoundPage](../../apps/web-app/src/router.tsx#L558) | Phiên nhân viên |
| `/*` | route | [NotFoundPage](../../apps/web-app/src/router.tsx#L566) | Công khai |

## Module backend và phụ thuộc

Danh sách theo decorator `@Module` trong mã ứng dụng. Cột phụ thuộc nêu các module nội bộ được nhập trực tiếp. Prisma/Audit/Realtime hoặc provider toàn cục có thể được dùng qua Nest DI mà không xuất hiện trong cột này. Mở file khai báo để xem provider và export của module.

| Module | Module nội bộ trong imports | Controller đã đăng ký |
|---|---|---|
| [AppModule](../../apps/api-server/src/app.module.ts) | MonitoringModule, PrismaModule, AuditLogModule, RealtimeModule, HealthModule, IamModule, MdmModule, MenuModule, PaymentQrModule, DiscountsModule, PosModule, InventoryModule, CashflowModule, HrScheduleModule, StoreSettingsModule, DashboardModule, AiAssistantModule, InternalBizModule | — |
| [AuditLogModule](../../apps/api-server/src/common/audit/audit-log.module.ts) | PrismaModule | [AuditLogController](../api/http-api.md#auditlogcontroller) |
| [InternalBizModule](../../apps/api-server/src/common/monitoring/internal-biz.module.ts) | DashboardModule, CashflowModule, HrScheduleModule | [InternalBizController](../api/http-api.md#internalbizcontroller) |
| [MonitoringModule](../../apps/api-server/src/common/monitoring/monitoring.module.ts) | — | [InternalMetricsController](../api/http-api.md#internalmetricscontroller) |
| [PrismaModule](../../apps/api-server/src/common/prisma/prisma.module.ts) | — | — |
| [RealtimeModule](../../apps/api-server/src/gateways/realtime.module.ts) | — | — |
| [HealthModule](../../apps/api-server/src/health/health.module.ts) | PrismaModule | [HealthController](../api/http-api.md#healthcontroller) |
| [HandbookModule](../../apps/api-server/src/modules/handbook/handbook.module.ts) | JwtModule | [HandbookController](../api/http-api.md#handbookcontroller) |
| [AiAssistantModule](../../apps/api-server/src/modules/ai-assistant/ai-assistant.module.ts) | StoreSettingsModule, DashboardModule, PosModule, CashflowModule, HrScheduleModule, InventoryModule, DiscountsModule, PaymentQrModule | [AiAssistantController](../api/http-api.md#aiassistantcontroller) |
| [CashflowModule](../../apps/api-server/src/modules/cashflow/cashflow.module.ts) | — | [CashflowController](../api/http-api.md#cashflowcontroller) |
| [DashboardModule](../../apps/api-server/src/modules/dashboard/dashboard.module.ts) | PosModule, CashflowModule, PaymentQrModule, HrScheduleModule | [DashboardController](../api/http-api.md#dashboardcontroller) |
| [DiscountsModule](../../apps/api-server/src/modules/discounts/discounts.module.ts) | — | [DiscountsController](../api/http-api.md#discountscontroller) |
| [HrScheduleModule](../../apps/api-server/src/modules/hr-schedule/hr-schedule.module.ts) | MdmModule, PosModule | [EmployeesController](../api/http-api.md#employeescontroller) · [SchedulesController](../api/http-api.md#schedulescontroller) · [PayrollController](../api/http-api.md#payrollcontroller) |
| [IamModule](../../apps/api-server/src/modules/iam/iam.module.ts) | PrismaModule | [IamController](../api/http-api.md#iamcontroller) · [UsersController](../api/http-api.md#userscontroller) · [ProfileController](../api/http-api.md#profilecontroller) · [PublicAvatarController](../api/http-api.md#publicavatarcontroller) |
| [InventoryModule](../../apps/api-server/src/modules/inventory/inventory.module.ts) | MdmModule | [InventoryController](../api/http-api.md#inventorycontroller) |
| [MdmModule](../../apps/api-server/src/modules/mdm/mdm.module.ts) | PrismaModule, PosModule | [MdmController](../api/http-api.md#mdmcontroller) |
| [MenuModule](../../apps/api-server/src/modules/menu/menu.module.ts) | PosModule, MdmModule | [MenuController](../api/http-api.md#menucontroller) |
| [PaymentQrModule](../../apps/api-server/src/modules/payment-qr/payment-qr.module.ts) | — | [PaymentQrController](../api/http-api.md#paymentqrcontroller) |
| [PosModule](../../apps/api-server/src/modules/pos/pos.module.ts) | PaymentQrModule, DiscountsModule | [PosController](../api/http-api.md#poscontroller) · [PosPushController](../api/http-api.md#pospushcontroller) · [InvoicesController](../api/http-api.md#invoicescontroller) |
| [StoreSettingsModule](../../apps/api-server/src/modules/store-settings/store-settings.module.ts) | PosModule | [StoreSettingsController](../api/http-api.md#storesettingscontroller) |

Trợ lý Lona dùng component chung và AiAssistantModule. API nội bộ của bot và endpoint metrics nằm trong hai module monitoring. [Luồng Lona](system-overview.md) · [Vận hành nền](../operations/monitoring-and-backups.md)
