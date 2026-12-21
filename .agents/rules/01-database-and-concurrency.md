---
trigger: model_decision
description: Prisma database schema, PostgreSQL data types, transactions, SELECT FOR UPDATE locking, and concurrency rules for FnB API.
---

# Quy tắc 01 — Cơ sở dữ liệu và xử lý đồng thời

> Áp dụng cho: Mọi Agent thao tác trên Prisma Schema, Migrations, Services và SQL Transactions. Đối chiếu với `apps/api-server/prisma/schema.prisma` (25 bảng, 40 migration) và `docs/data/entity-relationships.mmd`.

---

## 1. Kiểu Dữ liệu Bắt buộc (Hard Invariant 10)

- Mọi cột tiền tệ (`price`, `extra_price`, `unit_price`, `subtotal_amount`, `discount_amount`, `total_amount`, `cash_amount`, `transfer_amount`, `daily_limit`, `monthly_limit`, `yearly_limit`, `value`, `max_discount_amount`, `min_order_amount`, `total_cost`, `opening_budget`, `total_cash_sales`, `total_transfer_sales`, `total_cash_imports`, `expected_cash_in_drawer`, `actual_counted_cash`, `discrepancy_amount`, `amount`) **MUST** dùng `NUMERIC(12, 2)` trong PostgreSQL và `Decimal` (`@db.Decimal(12, 2)`) trong Prisma.
- **FORBIDDEN**: `FLOAT`, `DOUBLE`, `REAL`, hoặc `Int` cho tiền tệ.
- Timestamps **MUST** dùng `TIMESTAMPTZ(6)` (`DateTime @db.Timestamptz(6)`).
- JSONB cho: `metadata`, `attachment_urls`, `permissions`, `ui_preferences`, `last_revoked_notice`, `discount_snapshot`, `active_weekdays`, `table_transfer_logs`, `pending_payment_edit`, `modifiers_snapshot`, `denominations_detail`, `employee_ids`.

---

## 2. Schema — 25 Bảng Vật lý Chuẩn (`schema.prisma`)

### 2.1. `master_data`

Tạo và đổi tên dùng `normalizeMdmName` từ `@fnb/shared`. Không gộp `y` thành `i` khi ghi khóa. Chỉ thay đổi metadata hoặc trạng thái thì giữ nguyên khóa. Không để giao diện ghi đè `normalized_name`. Giữ ràng buộc duy nhất cả với mục ngưng dùng và bảo toàn các khóa cấu hình nội bộ.

| Cột | Kiểu | Ràng buộc |
|-----|------|-----------|
| `id` | SERIAL | PK |
| `category` | VARCHAR(32) | NOT NULL: `POSITION`, `SPECIALTY`, `INGREDIENT`, `UNIT`, `SUPPLIER`, `MENU_CATEGORY`, `KITCHEN_STATION`, và nhóm nội bộ `SYSTEM_CONFIG` |
| `name` | VARCHAR(255) | NOT NULL (Title Case) |
| `normalized_name` | VARCHAR(255) | NOT NULL, Composite UNIQUE `uq_mdm_category_normalized (category, normalized_name)` |
| `metadata` | JSONB | DEFAULT `'{}'` (`default_unit`, `last_price`, `station`, `storeSettings`, assets, payroll/budget/QR security/VAPID config...) |
| `is_active` | BOOLEAN | NOT NULL DEFAULT TRUE |
| `created_at` | TIMESTAMPTZ(6) | NOT NULL DEFAULT NOW() |

### 2.2. `employees`
| Cột | Kiểu | Ràng buộc |
|-----|------|-----------|
| `id` | SERIAL | PK |
| `full_name` | VARCHAR(255) | NOT NULL |
| `short_name` | VARCHAR(64) | NOT NULL (`V.Anh` hoặc `N.V.Anh (#12)` khi trùng) |
| `dob`, `phone`, `address` | DATE / VARCHAR(32) / TEXT | Nullable |
| `citizen_id`, `citizen_id_issued_place` | VARCHAR(32) UNIQUE / VARCHAR(255) | Nullable |
| `position_id`, `specialty_id` | INT | Nullable FK → `master_data(id)` `ON DELETE RESTRICT` |
| `start_date` | DATE | Nullable |
| `bank_name`, `bank_account_no`, `bank_account_name` | VARCHAR | Nullable |
| `avatar_url` | VARCHAR(2048) | Nullable (`/api/v1/public/avatars/:employeeId` hoặc URL) |
| `attachment_urls` | JSONB | DEFAULT `'[]'` |
| `note` | TEXT | Nullable |
| `is_deleted`, `deleted_at` | BOOLEAN / TIMESTAMPTZ(6) | Soft delete / ngưng hoạt động |
| `created_at` | TIMESTAMPTZ(6) | NOT NULL DEFAULT NOW() |

### 2.3. `users`
- `is_system_account` mặc định false. Chỉ một tài khoản được đặt true và tài khoản đó phải có quyền Super Admin. Trên đơn hàng, `voided_by_system` đánh dấu thao tác hủy từ tài khoản hệ thống.
| Cột | Kiểu | Ràng buộc |
|-----|------|-----------|
| `id` | SERIAL | PK |
| `employee_id` | INT | NOT NULL **UNIQUE** FK → `employees(id)` (`ON DELETE RESTRICT`, Strict 1-1) |
| `username` | VARCHAR(64) | NOT NULL UNIQUE |
| `password_hash` | TEXT | NOT NULL (mật khẩu mới dùng scrypt có phiên bản, chính sách 15–128 ký tự; đăng nhập hỗ trợ hash bcrypt cũ) |
| `is_super_admin` | BOOLEAN | NOT NULL DEFAULT FALSE |
| `role_label` | VARCHAR(64) | Nullable (nhãn vai trò hiển thị tuỳ chỉnh) |
| `permissions` | JSONB | NOT NULL DEFAULT `'{}'` (14 nhóm quyền) |
| `ui_preferences` | JSONB | NOT NULL DEFAULT `'{}'` (`theme`, `theme_follow_store`, `theme_customization`, `sidebarWidth`, `columnWidths`, `displayScale`, `navOrder`, `navGroupOrder`, `sidebarCollapsed`, `voiceAlertEnabled`) |
| `is_active` | BOOLEAN | NOT NULL DEFAULT TRUE |
| `active_session_id`, `active_session_ip`, `active_session_device`, `active_session_agent`, `active_session_at` | VARCHAR / TIMESTAMPTZ(6) | Single-Session tracking |
| `last_revoked_notice` | JSONB | Nullable (`{ reason, at }`) |
| `created_at` | TIMESTAMPTZ(6) | NOT NULL DEFAULT NOW() |

Các mốc hoạt động, xác thực MFA của phiên và các trường thiết lập TOTP/mã dự phòng nằm trên `users`. [Tên và kiểu từng cột](../../docs/data/entity-relationships.mmd)

### 2.4. `dining_tables`
- `id`, `name` (UNIQUE, chỉ bàn vật lý `Bàn 01`..`Bàn N`, **FORBIDDEN** tạo bàn `"Mang về"`), `qr_token` (UNIQUE), `qr_revision` (mặc định 1), `status` (`AVAILABLE | PENDING | OCCUPIED`), `active_order_id` (Nullable FK → `orders(id)` `ON DELETE SET NULL`). Thao tác `MOVE`/`SWAP` bàn giữ (`PAID + HOLDING`) và `SPLIT_TO_TABLE` không thêm migration mới — tái sử dụng ràng buộc `chk_order_type_target`, `idx_one_seated_order_per_table`, và thứ tự khoá `orders ASC → dining_tables ASC` (Invariant 5).

### 2.5. `products`, `combo_items`, `modifier_groups`, `modifiers`
- `products`: `id`, `name`, `subtitle` (`VARCHAR(255)`), `category_id` (FK → `master_data` `ON DELETE SET NULL`), `price` (`DECIMAL(12,2)`), `station` (`BEP_NAU | BEP_CHIEN | PHA_CHE | COMBO | BEP_*`), `is_available`, `is_hidden` (`BOOLEAN NOT NULL DEFAULT FALSE`, kèm `chk_products_hidden_unavailable`: `NOT (is_hidden AND is_available)`), `image_url`, `sort_order` (đánh số liên tục `1..N` cho toàn thực đơn đang hoạt động; `-9999` cho món lưu trữ lịch sử), `created_at`. Index `(is_hidden, sort_order, id)`.
- `combo_items`: composite PK `(parent_product_id, child_product_id)`, `quantity > 0`, CHECK `parent_product_id <> child_product_id`.
- `modifier_groups`: `id`, `product_id` (`ON DELETE CASCADE`), `name`, `sort_order` (`INT NOT NULL DEFAULT 0`, index `(product_id, sort_order, id)`), `is_required`, `max_select`, `is_auto_select`, `allow_substitution`, `allow_quantity` (`BOOLEAN NOT NULL DEFAULT FALSE`, kèm `chk_modifier_group_allow_quantity` và `chk_modifier_group_substitution_requires_auto`: không cho phép `allow_substitution = TRUE` khi `is_auto_select = FALSE`; hai chế độ `is_auto_select` / `allow_substitution` ép `extra_price = 0` và `max_select >= 1`).
- `modifiers`: `id`, `group_id` (`ON DELETE CASCADE`), `name`, `sort_order` (`INT NOT NULL DEFAULT 0`, index `(group_id, sort_order, id)`), `extra_price` (`DECIMAL(12,2)`), `is_default_checked`, `is_available`, `default_substitute_name`, `allowed_substitute_names` (`JSONB` nullable: `null` = mọi món anh em hợp lệ, `[]` = cấm đổi).
  *(Lưu ý `order_items.modifiers_snapshot`: mỗi phần tử có trường tuỳ chọn `quantity`, chỉ lưu khi `>= 2`; mặc định khi thiếu field là `1`.)*

### 2.6. `payment_accounts`
- `id`, `label`, `bank_code`, `account_no`, `account_name`, `priority`, `is_active`, `daily_limit`, `monthly_limit`, `yearly_limit` (`DECIMAL(12,2)` nullable > 0), `created_at`, `updated_at`.
- UNIQUE `(bank_code, account_no)`; Index `(is_active, priority)`. *(Lưu ý: KHÔNG có cột `bank_name` trong DB — tên ngân hàng ánh xạ từ `packages/shared/src/constants/vietqr-banks.ts` theo `bank_code`.)*

### 2.7. `discounts` & `discount_targets`
- `discounts`: `id`, `code` (UNIQUE), `name`, `value_type` (`PERCENT | FIXED`), `value` (`DECIMAL(12,2)`), `max_discount_amount`, `scope` (`ORDER | CATEGORY | PRODUCT`), `min_order_amount`, `starts_at`, `ends_at`, `active_weekdays` (`JSONB`), `time_window_start`, `time_window_end`, `usage_limit`, `used_count`, `is_active`, `is_archived`, `created_by` (FK → `users`), `created_at`, `updated_at`.
- `discount_targets`: `id`, `discount_id` (`ON DELETE CASCADE`), `category_id` (FK → `master_data`), `product_id` (FK → `products`), CHECK chỉ 1 trong 2 khác NULL (`chk_discount_target_one`).

### 2.8. `orders` & `order_items`
- `orders`: `id`, `order_code` (UNIQUE `HD-YYYYMMDD-NNNN`), `order_type` (`DINE_IN | TAKEAWAY`), `order_source` (`QR_CODE | POS_COUNTER`), `table_id`, `takeaway_number`, `takeaway_label_format` (`NUMBER | LETTER` snapshot), `table_seat_state` (`VARCHAR(16)`, mặc định `'SEATED'`: `SEATED | QUEUED | DETACHED | NONE`, với `'NONE'` cho `TAKEAWAY`, enforce bởi `chk_order_table_seat_state`), `table_released_at` (`TIMESTAMPTZ(6)` nullable), `table_hold_status` (`VARCHAR(16) NOT NULL DEFAULT 'NONE'`: `NONE | HOLDING | RELEASED`, enforce bởi `chk_order_table_hold`), `table_hold_released_at` (`TIMESTAMPTZ(6)` nullable), `table_hold_released_by` (`INT` nullable), `provisional_printed_at` (`TIMESTAMPTZ(6)` nullable), `status` (`PENDING | SERVING | PAID | MERGED | VOIDED`), `payment_method` (`CASH | TRANSFER | SPLIT`), `payment_account_id` (FK → `payment_accounts`), `cash_amount`, `transfer_amount`, `subtotal_amount`, `discount_amount`, `discount_id` (FK → `discounts`), `discount_snapshot`, `total_amount`, `merged_into_order_id`, `table_transfer_logs`, `cashier_id`, `note`, `void_reason`, `pending_payment_edit` (`JSONB`), `opened_at`, `created_at`, `paid_at`.
- `order_items`: `id`, `order_id` (`ON DELETE CASCADE`), `product_id` (`ON DELETE RESTRICT`), `quantity > 0`, `unit_price` (`DECIMAL(12,2)`), `modifiers_snapshot`, `item_note`, `batch_no`, `item_source` (`POS_COUNTER | QR_CODE`), `kitchen_status` (`NEW | PRINTED | CANCELLED`), `is_takeaway` (`BOOLEAN DEFAULT FALSE`), `client_submission_id` (`UUID` nullable, index từng phần `idx_order_items_client_submission` phục vụ idempotency khi khách QR gửi lại do rớt mạng), `created_at`.

### 2.9. `inventory_imports`, `cash_drawer_settlements`, `work_schedules`, `salary_advances`
- `inventory_imports`: `id`, `ingredient_mdm_id`, `supplier_mdm_id`, `supplier_name_snapshot`, `item_name_snapshot`, `unit_name`, `unit_price` (`DECIMAL(12,2)`), `quantity` (`DECIMAL(10,2)`), `total_cost` (`DECIMAL(12,2)`), `payment_source` (`CASH_DRAWER | EXTERNAL`), `import_date`, `note`, `created_by`, `is_deleted`, `deleted_at`, `created_at`.
- `cash_drawer_settlements`: `id`, `settlement_date`, `shift_name` (UNIQUE `uq_settlement_date_shift`), `opening_budget`, `total_cash_sales`, `total_transfer_sales`, `total_cash_imports`, `expected_cash_in_drawer`, `actual_counted_cash`, `discrepancy_amount`, `status` (`MATCHED | SURPLUS | SHORTAGE`), `denominations_detail`, `note`, `closed_by`, `created_at`.
- `work_schedules`: `id`, `week_start_date`, `day_of_week` (`0..6`), `time_slot` (UNIQUE `uq_schedule_cell`), `employee_ids` (`JSONB`, hỗ trợ cả `FULL_SHIFT` và `CUSTOM_HOURS`), `created_by`, `updated_at`.
- `salary_advances`: `id`, `employee_id` (FK → `employees(id)` `ON DELETE RESTRICT`), `advance_date` (`DATE`), `amount` (`DECIMAL(12,2)`, `CHECK amount > 0`), `payment_method` (`VARCHAR(16)`, `'TRANSFER' | 'CASH'`, mặc định `'TRANSFER'`), `note` (`TEXT` nullable), `created_by` (FK → `users(id)` `ON DELETE RESTRICT`), `is_deleted`, `deleted_at`, `created_at`, `updated_at`. Indexes: `idx_salary_advances_emp_date`, `idx_salary_advances_date_active`. Độc lập với Kết ca (Invariant 6).

### 2.10. `audit_logs` & `push_subscriptions`
- `audit_logs`: `id`, `module` (13 modules), `action`, `actor_id` (nullable), `actor_full_name`, `actor_username`, `summary`, `ip_address`, `device_label`, `metadata`, `created_at`. Indexes: `(module, created_at DESC)`, `(ip_address)`.
- `push_subscriptions`: `id`, `user_id` (`ON DELETE CASCADE`), `session_id`, `endpoint` (UNIQUE), `p256dh`, `auth`, `user_agent`, `device_label`, `created_at`, `updated_at`, `last_notified_at`. Index: `(user_id, session_id)`.

### 2.11. `pos_drafts` & `takeaway_sequences`
- `pos_drafts`: `id` (CUID), `order_type` (nullable), `table_id` (`ON DELETE SET NULL`), `items` (`JSONB`), `note`, `revision` (`INT DEFAULT 1`, optimistic concurrency `409`), `created_by`, `updated_by`, `submitted_order_id` (`ON DELETE SET NULL`), `submit_idempotency_key`, `submitted_at`, `created_at`, `updated_at`.
- `takeaway_sequences`: `business_date` (PK `CHAR(8)` ngày kinh doanh `+07:00`), `last_number` (`INT`), `updated_at`. Atomic increment/reset qua `INSERT ... ON CONFLICT DO UPDATE`.

---

### 2.12. Quyền mở két và tạm tính tách bill

- `cash_drawer_grants` dùng `order_id` làm PK và FK. `request_id` duy nhất, gắn với phiên thu tiền, driver (`chk_cash_drawer_grants_driver` qua migration `20261214160500_allow_local_bridge_cash_drawer_grant` cho phép `'LAN_ESCPOS'`, `'RAWBT_USB'`, `'LOCAL_BRIDGE'`), đích LAN nếu có, hạn dùng và thời điểm tiêu thụ.
- `split_payment_quotes` giữ lựa chọn món, snapshot, người nhận, số tiền và tài khoản thanh toán của phiếu tách. Khoá duy nhất gồm `order_id` và `selection_key`. `consumed_at` ghi thời điểm sử dụng.

### 2.13. `error_issues` và `error_events`

- `error_issues.fingerprint` là duy nhất. Nhiều sự kiện có thể thuộc một nhóm qua `error_events.issue_id` (xóa theo nhóm bằng `ON DELETE CASCADE`). Dùng `occurrence_count` để đọc số lần xảy ra vì hệ thống chỉ lưu mẫu sự kiện.
- Xem [quy tắc xử lý lỗi](06-error-handling-and-logging.md) khi thay đổi cách lọc, ẩn dữ liệu nhạy cảm hoặc dọn sự kiện.

## 3. Database Constraints, Indexes & Vietnamese Search Extension

- **Core CHECK constraints:** `chk_order_type_target`, `chk_order_table_seat_state`, `chk_order_table_hold`, `chk_order_takeaway_pickup_status`, `chk_order_payment_amounts`, `chk_order_discount_amounts`, `chk_cash_drawer_grants_driver`, `chk_discount_value`, `chk_discount_usage`, `chk_discount_target_one`, `chk_payment_accounts_limits_positive`, `chk_combo_no_self_ref`, `chk_order_item_source`, `chk_void_reason_required`, `chk_settlement_status_amounts`, `chk_settlement_note_required`, `chk_modifier_group_allow_quantity`, `chk_modifier_group_substitution_requires_auto`, `chk_products_hidden_unavailable`, `chk_salary_advances_amount`, `chk_salary_advances_payment_method`.
- **Unique & Partial Unique Indexes:** `uq_mdm_category_normalized`, `uq_schedule_cell`, `uq_settlement_date_shift`, `uq_payment_accounts_bank_account`, `uq_discount_target_category`, `uq_discount_target_product`, `uq_push_subscriptions_endpoint`, `idx_one_seated_order_per_table` (`WHERE status IN ('PENDING', 'SERVING') AND table_id IS NOT NULL AND table_seat_state = 'SEATED'`), `idx_one_queued_order_per_table` (`WHERE status IN ('PENDING', 'SERVING') AND table_id IS NOT NULL AND table_seat_state = 'QUEUED'`), `idx_one_holding_order_per_table` (`WHERE order_type = 'DINE_IN' AND status = 'PAID' AND table_hold_status = 'HOLDING' AND table_id IS NOT NULL`), `idx_order_items_client_submission` (`WHERE client_submission_id IS NOT NULL`).
- **Migration idempotency QR & giữ bàn tại bàn (`20261218000000_add_order_item_client_submission_id`, `20261219000000_add_dine_in_table_hold`):** Bổ sung `order_items.client_submission_id` (`UUID`), cùng `orders.table_hold_status` (`NONE | HOLDING | RELEASED`), `table_hold_released_at`, `table_hold_released_by`, ràng buộc `chk_order_table_hold` (cho phép `PAID` với `HOLDING`/`RELEASED` và `VOIDED` khi đã `RELEASED`) và `idx_one_holding_order_per_table`.
- **Migration hàng đợi Mang về chờ giao & sort hoá đơn (`20261217000000_add_takeaway_pickup_and_invoice_sort_index`):** Bổ sung `takeaway_pickup_status VARCHAR(16) NOT NULL DEFAULT 'NONE'` (`NONE | WAITING_PICKUP | HANDED_OVER`), `handed_over_at`, `handed_over_by`, ràng buộc `chk_order_takeaway_pickup_status`, partial index `idx_orders_takeaway_waiting_pickup`, và `idx_orders_status_paid_at` phục vụ `GET /api/v1/invoices` sắp xếp theo `paid_at`.
- **Migration xoay vòng bàn (`20261206200000_add_table_turnover_seat_state`):** Thêm các cột `table_seat_state VARCHAR(16) NOT NULL DEFAULT 'SEATED'`, `table_released_at`, `provisional_printed_at` vào `orders`, backfill `'NONE'` cho đơn `TAKEAWAY`, thêm `chk_order_table_seat_state`, thay partial unique index cũ `idx_one_active_order_per_table` bằng `idx_one_seated_order_per_table`, thêm `idx_one_queued_order_per_table` và index tra nhanh đơn chờ thu quầy `idx_orders_counter_settling`.
- **Search Extension (`20261123000000_add_unaccent_search_norm`):** `CREATE EXTENSION IF NOT EXISTS unaccent;` và hàm `f_search_norm(text)` (bỏ dấu, `đ->d`, lowercase, `y->i`) **chỉ dùng cho truy vấn tìm kiếm**, không dùng thay `master_data.normalized_name`.

---

## 4. Concurrency Control (Khoá dòng & Chống AB-BA Deadlock — Hard Invariant 5)

- Mọi thao tác `split-kitchen`, `approve`, `release-table`, `restore-table`, `merge-into-table`, `table-hold/release`, `table-hold/undo`, `provisional-bill { releaseTable: true }`, `table-action` (`MOVE`/`MERGE`/`SWAP`/`TO_TAKEAWAY`), `applyDiscount`/`removeDiscount`, `checkout`, `split-checkout`, `handover`, `undo-handover`, `handover-all`, `void` **MUST** chạy trong `prisma.$transaction()` dùng `SELECT ... FOR UPDATE`.
- **Thứ tự khoá bắt buộc:**
  1. `orders` theo `ORDER BY id ASC FOR UPDATE`
  2. `dining_tables` theo `ORDER BY id ASC FOR UPDATE`
  3. `discounts` theo `ORDER BY id ASC FOR UPDATE` (nếu có cộng/trừ `used_count`)
- **NEVER** gọi external HTTP/TCP (VietQR, Web Push, LAN printer, TTS) bên trong transaction đang giữ khoá.

---

## 5. Soft Delete & State Machines (Đồng bộ `order-state-machines.mmd`)

- **Soft Delete:** `employees.is_deleted` (+ `deleted_at`), `inventory_imports.is_deleted` (+ `deleted_at`), `salary_advances.is_deleted` (+ `deleted_at`), `users.is_active`, `products.is_available`, `modifiers.is_available`, `master_data.is_active`, `discounts.is_archived`.
- **Ngoại lệ `EC-HR-02`:** `GET /api/v1/schedules` và `GET /api/v1/payroll` KHÔNG lọc bỏ nhân viên `is_deleted = true` đã có lịch trong kỳ để hiển thị trạng thái `(Đã nghỉ)` không gây crash.
- **Order Lifecycle:**
  - `QR_CODE` (Tại bàn hoặc QR Mang về) → `PENDING` → `SERVING` (`approve` / `split-kitchen`) hoặc `VOIDED` (từ chối hoặc `QrAutoCancelService`).
  - `POS_COUNTER` → `SERVING` → `PAID` (`checkout`), `MERGED` (`MERGE`), hoặc `VOIDED` (`cancel`).
  - `SERVING` hỗ trợ `split-checkout` (tạo đơn con `PAID`, đơn gốc giữ `SERVING`), `provisional-bill` / `split-provisional-bill` (giữ nguyên `SERVING`), và `TO_TAKEAWAY`.
  - `PAID` hỗ trợ yêu cầu sửa PTTT (`pending_payment_edit` → duyệt/từ chối bởi `invoices:approve`) và `VOIDED` ngoại lệ (`invoices:void` + `void_reason >= 10` ký tự).
  - **FORBIDDEN:** `PAID → SERVING|PENDING`, `MERGED → *`, `VOIDED → *`, `PRINTED → NEW`, `CANCELLED → *`, hoặc Hard Delete món đã `PRINTED`.
