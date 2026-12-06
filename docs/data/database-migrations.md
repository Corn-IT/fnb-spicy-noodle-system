# Đọc và triển khai migration PostgreSQL

Prisma schema mô tả trạng thái đích. Lịch sử SQL còn chứa chuyển đổi dữ liệu cũ, index có điều kiện, trigger và CHECK. Khi chuẩn bị nâng phiên bản, xem mọi migration giữa commit đang chạy và commit đích theo thứ tự bên dưới. [Schema hiện hành](../../apps/api-server/prisma/schema.prisma) · [ERD](entity-relationships.mmd)

| Migration theo thứ tự | Ảnh hưởng chính |
|---|---|
| [20261107000000_init_schema_and_constraints](../../apps/api-server/prisma/migrations/20261107000000_init_schema_and_constraints/migration.sql) | Khởi tạo schema lõi với bảng nghiệp vụ, khoá ngoại, index và CHECK. |
| [20261108000000_inventory_cashflow_config_and_settlement_lock](../../apps/api-server/prisma/migrations/20261108000000_inventory_cashflow_config_and_settlement_lock/migration.sql) | Bổ sung khoá duy nhất ngày/ca kết toán và index tra phiếu nhập theo thời gian, nguồn chi. |
| [20261108190000_add_inventory_supplier_mdm](../../apps/api-server/prisma/migrations/20261108190000_add_inventory_supplier_mdm/migration.sql) | Gắn nhà cung cấp trong phiếu nhập với danh mục MDM. |
| [20261110000000_menu_hierarchy_and_dynamic_modifiers](../../apps/api-server/prisma/migrations/20261110000000_menu_hierarchy_and_dynamic_modifiers/migration.sql) | Phân cấp thực đơn và bổ sung cấu hình nhóm tuỳ chọn. |
| [20261114064907_add_modifier_availability_invoice_edit_audit_logs](../../apps/api-server/prisma/migrations/20261114064907_add_modifier_availability_invoice_edit_audit_logs/migration.sql) | Bổ sung trạng thái tuỳ chọn, yêu cầu sửa phương thức thanh toán và nhật ký thao tác. |
| [20261114131103_add_employee_deleted_at](../../apps/api-server/prisma/migrations/20261114131103_add_employee_deleted_at/migration.sql) | Thêm deleted_at cho nhân viên và phiếu nhập hàng. |
| [20261115101500_add_payment_accounts_qr_rotation](../../apps/api-server/prisma/migrations/20261115101500_add_payment_accounts_qr_rotation/migration.sql) | Tạo bảng người nhận VietQR và liên kết đơn với người nhận. Có bước xử lý tiếp cho DB mới ở migration 20261202020000. |
| [20261115134905_add_discounts](../../apps/api-server/prisma/migrations/20261115134905_add_discounts/migration.sql) | Tạo giảm giá, đối tượng áp dụng và số liệu giảm trên đơn. |
| [20261117074812_add_single_session_and_audit_ip](../../apps/api-server/prisma/migrations/20261117074812_add_single_session_and_audit_ip/migration.sql) | Lưu phiên nhân viên và bổ sung IP/thiết bị cho nhật ký. |
| [20261117140453_add_order_item_source_and_qr_pending_indexes](../../apps/api-server/prisma/migrations/20261117140453_add_order_item_source_and_qr_pending_indexes/migration.sql) | Ghi nguồn của từng dòng món và bổ sung index tra đơn QR chờ. |
| [20261122143000_shorten_legacy_qr_tokens](../../apps/api-server/prisma/migrations/20261122143000_shorten_legacy_qr_tokens/migration.sql) | Chuyển token QR dài cũ của bàn và cấu hình mang về theo điều kiện trong migration. |
| [20261123000000_add_unaccent_search_norm](../../apps/api-server/prisma/migrations/20261123000000_add_unaccent_search_norm/migration.sql) | Bật extension unaccent và tạo hàm chuẩn hoá phục vụ tìm kiếm tiếng Việt. |
| [20261124084500_add_order_item_takeaway_and_drink_sizes](../../apps/api-server/prisma/migrations/20261124084500_add_order_item_takeaway_and_drink_sizes/migration.sql) | Đánh dấu món mang về trên dòng đơn và cập nhật dữ liệu kích cỡ đồ uống. |
| [20261124103500_update_drink_size_l_price_to_5000](../../apps/api-server/prisma/migrations/20261124103500_update_drink_size_l_price_to_5000/migration.sql) | Điều chỉnh phụ thu kích cỡ L của đồ uống theo dữ liệu được migration chọn. |
| [20261124213000_add_push_subscriptions](../../apps/api-server/prisma/migrations/20261124213000_add_push_subscriptions/migration.sql) | Tạo bảng subscription phục vụ thông báo Web Push. |
| [20261125170500_add_user_role_label](../../apps/api-server/prisma/migrations/20261125170500_add_user_role_label/migration.sql) | Bổ sung nhãn vai trò hiển thị cho tài khoản. |
| [20261126000000_add_pos_drafts_and_takeaway_sequence](../../apps/api-server/prisma/migrations/20261126000000_add_pos_drafts_and_takeaway_sequence/migration.sql) | Tạo giỏ nháp POS và bộ đếm số mang về theo ngày kinh doanh. |
| [20261127000000_add_pos_delete_drafts_permission](../../apps/api-server/prisma/migrations/20261127000000_add_pos_delete_drafts_permission/migration.sql) | Cập nhật cờ quyền xoá giỏ nháp cho bản ghi quyền phù hợp. |
| [20261127064542_add_order_takeaway_label_format](../../apps/api-server/prisma/migrations/20261127064542_add_order_takeaway_label_format/migration.sql) | Lưu kiểu nhãn mang về trên đơn để giữ cách hiển thị. |
| [20261127074741_add_modifier_allowed_substitutes](../../apps/api-server/prisma/migrations/20261127074741_add_modifier_allowed_substitutes/migration.sql) | Lưu danh sách lựa chọn được phép thay thế cho tuỳ chọn món. |
| [20261128000000_add_order_opened_at](../../apps/api-server/prisma/migrations/20261128000000_add_order_opened_at/migration.sql) | Thêm opened_at cho đơn cũ từ created_at, sau đó áp ràng buộc bắt buộc. |
| [20261130000000_add_staff_mfa](../../apps/api-server/prisma/migrations/20261130000000_add_staff_mfa/migration.sql) | Bổ sung trạng thái MFA, khoá đã mã hoá và thông tin cấp phiên. |
| [20261202000000_bind_split_payment_quote](../../apps/api-server/prisma/migrations/20261202000000_bind_split_payment_quote/migration.sql) | Lưu phiếu tách thanh toán theo lựa chọn món và snapshot, tạo khoá duy nhất cho đơn và lựa chọn. |
| [20261202010000_bind_table_qr_transfer_grants](../../apps/api-server/prisma/migrations/20261202010000_bind_table_qr_transfer_grants/migration.sql) | Tăng revision khi token QR bàn thay đổi và lưu quyền chuyển bàn theo đơn. |
| [20261202020000_remove_unconfigured_vietqr_default](../../apps/api-server/prisma/migrations/20261202020000_remove_unconfigured_vietqr_default/migration.sql) | Xử lý người nhận VietQR mẫu trên DB chưa cấu hình theo các điều kiện của migration. Dữ liệu quán đã khởi tạo được xét riêng. |
| [20261202030000_track_staff_session_activity](../../apps/api-server/prisma/migrations/20261202030000_track_staff_session_activity/migration.sql) | Lưu mốc hoạt động gần nhất của phiên nhân viên. |
| [20261202040000_bind_cash_drawer_to_payment](../../apps/api-server/prisma/migrations/20261202040000_bind_cash_drawer_to_payment/migration.sql) | Gắn quyền mở két có hạn với hoá đơn, phiên và request ID. |
| [20261204000000_add_mfa_self_service](../../apps/api-server/prisma/migrations/20261204000000_add_mfa_self_service/migration.sql) | Thêm dữ liệu xác nhận MFA đang thiết lập, theo dõi mã TOTP và lần thử. |
| [20261205130000_migrate_default_terracotta_theme](../../apps/api-server/prisma/migrations/20261205130000_migrate_default_terracotta_theme/migration.sql) | Nâng cấp màu thương hiệu mặc định từ `#E11D48` sang `#C86428` (Cam Đất) và `defaultTheme` sang `system` nếu cửa hàng chưa tuỳ chỉnh màu riêng. |
| [20261205221000_add_modifier_group_allow_quantity](../../apps/api-server/prisma/migrations/20261205221000_add_modifier_group_allow_quantity/migration.sql) | Bổ sung cột `allow_quantity BOOLEAN NOT NULL DEFAULT FALSE` cho `modifier_groups`, backfill bật sẵn cho các nhóm topping mở (`is_auto_select = FALSE`, `allow_substitution = FALSE`, `max_select > 1`, có tuỳ chọn trả phí) và ràng buộc `chk_modifier_group_allow_quantity`. |
| [20261206124500_add_modifier_sort_order_and_group_guards](../../apps/api-server/prisma/migrations/20261206124500_add_modifier_sort_order_and_group_guards/migration.sql) | Bổ sung `sort_order INT NOT NULL DEFAULT 0` + index sắp xếp cho `modifier_groups` và `modifiers`, chuẩn hoá `is_auto_select = TRUE` + `extra_price = 0` cho dữ liệu auto/đổi món cũ và thêm ràng buộc `chk_modifier_group_substitution_requires_auto`. |

## Cài mới, nâng cấp và seed

Trên DB phát triển trống, `pnpm db:setup` sinh client, chạy migrate deploy rồi seed cơ sở. Khi nâng cấp, Prisma chỉ áp dụng các migration còn thiếu. Seed cơ sở bổ sung mục còn thiếu theo khoá. Bộ bàn, món và tài khoản đào tạo dùng chế độ demo biệt lập. Trên VPS, chạy migration qua service maintenance rồi áp quyền cho role runtime theo quy trình phát hành. [Seed](../../apps/api-server/prisma/seed.ts) · [Hướng dẫn VPS](../operations/git-and-vps-deployment.md)

Khi cần tra một quyết định, xem schema và migration liên quan. Chẳng hạn, ERD cho biết đơn có thể liên kết bàn, CHECK quyết định trường nào bắt buộc theo DINE_IN/TAKEAWAY, còn trigger của migration QR quyết định lúc nào revision thay đổi. Việc thay lại image API không tự đảo ngược các bước chuyển dữ liệu đã áp dụng.
