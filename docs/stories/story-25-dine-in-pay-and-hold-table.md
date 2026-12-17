# Story 25 — Thanh toán trước & Giữ bàn Tại bàn (`table_hold_status = 'HOLDING'`)

- **Trạng thái:** Đã triển khai và nghiệm thu (Migration, Shared Contracts, Backend, Desktop & Touch POS, Guest QR, Vitest, Playwright Flow/Responsive 38 Viewports & `@real` DB Smoke)
- **Migration liên quan:** `20261219000000_add_dine_in_table_hold`

---

## 1. Bối cảnh & Yêu cầu nghiệp vụ

1. **Bài toán thanh toán trước tại bàn nhưng vẫn giữ bàn:**
   - Ví dụ mẹ đưa con đến ăn tại bàn, có việc phải về trước nên muốn thanh toán trọn hoá đơn hiện tại cho con ngồi ăn tiếp và có thể gọi thêm món (tính thành hoá đơn mới), thay vì kết thúc đơn làm bàn giải phóng về `AVAILABLE` ngay lập tức.
   - **Giải pháp:**
     - Thêm trường `orders.table_hold_status` (`NONE` | `HOLDING` | `RELEASED`) với CHECK constraint `chk_order_table_hold` (chỉ đơn `DINE_IN` + `PAID` mới được mang `HOLDING` hoặc `RELEASED`) và partial unique index `idx_one_holding_order_per_table` (tối đa 1 đơn `HOLDING`/bàn).
     - Trên `CheckoutConfirmDialog` và `SplitOrderItemsDialog` (khi thu trọn phần món `isFullCheckout = true`) cho đơn `DINE_IN SEATED`, thu ngân có thể chọn **`Khách đã rời bàn`** (mặc định `false`) hoặc **`Còn khách ngồi lại — giữ bàn`** (`holdTableAfterPayment: true`). Nếu còn món `NEW`, hộp kiểm tự tách & in phiếu bếp trước hoá đơn được tích sẵn.
     - Hoá đơn vẫn chuyển `PAID` và ghi nhận doanh thu/kết ca ngay lập tức (bất biến Cashflow 6), còn bàn giữ trạng thái `OCCUPIED` với `active_order_id = NULL` (không tự đôn đơn `QUEUED`) và phát `order:status_updated` + `table:availability_changed (HELD_AFTER_PAID)`.

2. **Thao tác tại POS, Gọi thêm liên kết, Release/Undo 8s & Rollover `+07:00`:**
   - **Giao diện POS Desktop & Touch POS:** Thẻ bàn đang giữ hiện màu xanh ngọc **`Đã TT · Khách còn ngồi`** (chuyển sang cảnh báo hổ phách **`Giữ bàn XXp`** khi giữ ≥ `45` phút), hỗ trợ 1 chạm **`Khách đã rời bàn`** (`POST /pos/orders/:id/table-hold/release` kèm toast **`Hoàn tác`** 8 giây gọi `POST /pos/orders/:id/table-hold/undo`, quá hạn hoặc bàn có khách mới trả `409 POS_TABLE_HOLD_UNDO_EXPIRED`).
   - **Gọi thêm liên kết trên bàn đang giữ:**
     - Khách giữ token đơn `PAID + HOLDING` tiếp tục thấy phiếu đã trả ở chế độ chỉ đọc kèm banner giữ bàn; khi gọi thêm món, hệ thống tạo đơn liên kết `SEATED PENDING` mới (POS gắn badge **`Đã TT trước X đ`** và không trừ trùng mã giảm giá đã dùng ở đơn giữ); các lượt gọi thêm tiếp theo nhập vào đơn liên kết đó.
     - Khách lạ quét QR thấy `table.isHeldAfterPayment = true` và bắt buộc chọn `"Tôi đi cùng bàn đã thanh toán"` (`JOIN_CURRENT`) hoặc `"Tôi là khách mới"` (`NEW_GUEST`, thiếu intent trả `409 QR_TABLE_OCCUPIED_MODE_REQUIRED`).
   - **Bảo toàn & Đồng bộ trạng thái:** Thanh toán đơn liên kết (hoặc `MOVE`/`SWAP`/`TO_TAKEAWAY` đơn liên kết ra khỏi bàn) tự động chuyển đơn giữ sang `RELEASED`; mở đơn quầy/duyệt `QUEUED`/tách bếp trực tiếp trên bàn đang giữ bắt xác nhận `{ releaseHeldTable: true }` (thiếu trả `409 POS_TABLE_HELD_CONFIRM_RELEASE`); huỷ hoá đơn `HOLDING` đưa `table_hold_status = 'NONE'`; cron `QrAutoCancelService.releaseExpiredTableHolds` tự giải phóng bàn giữ qua ngày `+07:00`.

---

## 2. Hợp đồng API mới & mở rộng

- `POST /api/v1/pos/orders/:id/checkout` & `POST /api/v1/pos/orders/:id/split-checkout`: nhận thêm `holdTableAfterPayment?: boolean` (`DINE_IN SEATED`; `422` cho `TAKEAWAY`/`DETACHED`/`QUEUED` hoặc tách một phần), trả thêm `tableHoldStatus`.
- `POST /api/v1/pos/orders/:id/table-hold/release` (`pos:checkout` | `pos:tableAction`) → chuyển `HOLDING` → `RELEASED`, trả bàn `AVAILABLE` hoặc đôn đơn `QUEUED`.
- `POST /api/v1/pos/orders/:id/table-hold/undo` (`pos:checkout` | `pos:tableAction`) → khôi phục `HOLDING` trong 8 giây nếu bàn còn `AVAILABLE`.
- `GET /api/v1/pos/tables`: trả thêm `table.heldPaidOrder` (`{ orderId, orderCode, totalAmount, paidAt, tableReleasedAt }`).
- `GET /api/v1/public/menu`: trả thêm `table.isHeldAfterPayment` và mở đọc `activeOrder` cho chủ phiên `PAID + HOLDING`.

---

## 3. Kiểm thử nghiệm thu

- **Shared & Backend (Vitest):** `packages/shared/src/__tests__/schemas.spec.ts`, `prisma-schema.spec.ts`, `apps/api-server/src/modules/pos/__tests__/dine-in-table-hold.spec.ts`, `pos.controller.spec.ts`, `qr-auto-cancel.service.spec.ts`, `invoices.service.spec.ts`, `cashflow.service.spec.ts`.
- **Frontend (Vitest):** `apps/web-app/src/features/pos-counter/__tests__/story-25-dine-in-table-hold.test.tsx`.
- **Playwright E2E, Responsive & Real DB Smoke:**
  - `apps/web-app/e2e/dine-in-table-hold-flow.spec.ts` (Desktop POS checkout giữ bàn, QR con tạo đơn liên kết, release/undo 8s, Touch POS duyệt `QUEUED` xác nhận giải phóng bàn giữ)
  - `apps/web-app/e2e/qr-group-join-and-table-hold-responsive-matrix.spec.ts` (38 viewports × Light/Dark × 4 Display Scale trên `chromium-desktop` & `webkit-mobile`)
  - `apps/web-app/e2e/dine-in-table-hold-smoke-real.spec.ts` (`@real` checkout giữ bàn, partial unique index SQL, gọi thêm liên kết, Cashflow, release/undo, race release-vs-addon).
