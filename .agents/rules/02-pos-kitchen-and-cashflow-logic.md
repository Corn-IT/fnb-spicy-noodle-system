---
trigger: model_decision
description: Core business logic for POS order creation, takeaway numbering, delta kitchen split printing, discounts, and cash-drawer shift settlement.
---

# Quy tắc 02 — POS, bếp và kết ca

> Áp dụng cho: Mọi Agent chỉnh sửa `PosModule`, `MenuModule`, `DiscountsModule`, `PaymentQrModule`, `InventoryModule`, `CashflowModule` và các màn hình POS/QR/Cashflow tương ứng.

---

## 1. Nguồn Tạo Đơn, Đơn Mang về & Redirect QR

| Nguồn | `order_type` | `order_source` | Status khởi tạo | Mô tả |
|-------|-------------|---------------|-----------------|-------|
| A1 | `DINE_IN` | `QR_CODE` | `PENDING` | Khách quét QR tại bàn (`/q/:token`, `/qr/:token`) → bàn chuyển `PENDING` + cảnh báo đa kênh |
| A2 | `TAKEAWAY` | `QR_CODE` | `PENDING` | Khách quét QR Mang về tại quầy → cấp `guestSessionToken` riêng cho phiên khách |
| B | `DINE_IN` | `POS_COUNTER` | `SERVING` | Thu ngân tạo đơn trên bàn trống → bàn chuyển `OCCUPIED` |
| C | `TAKEAWAY` | `POS_COUNTER` | `SERVING` | Thu ngân tạo đơn mang về → cấp `takeaway_number` tự tăng theo ngày |

- `takeaway_number` bắt đầu từ `1`, reset lúc `00:00:00` mỗi ngày theo giờ Việt Nam (`+07:00`), hiển thị `"Mang về #01"`, `"Mang về #02"`... Bộ đếm lưu trong `takeaway_sequences` và cấp số atomic; số đã cấp vẫn được ghi nhận khi đơn chuyển sang DINE_IN, nên không tái sử dụng trong cùng ngày. Lần cấp đầu ngày phải seed từ số takeaway cùng ngày còn trong `orders` và nhãn số trong `table_transfer_logs`.
- Khi `order_type = 'TAKEAWAY'`: `table_id` **MUST** là `NULL`; khi `DINE_IN`: `takeaway_number` **MUST** là `NULL` (Invariant 2).
- **POS draft:** giỏ tạm lưu trong `pos_drafts`, không tạo `orders`, không giữ chỗ bàn, không in/thanh toán và không lưu snapshot giá. Khi gửi, backend đọc lại menu/giá hiện tại trong transaction; revision kiểm tra sửa đồng thời, idempotency key ngăn tạo đơn lặp. `GET /api/v1/pos/drafts` yêu cầu `pos.view`; `POST` và gửi yêu cầu `pos.create`, `PUT` yêu cầu `pos.update`, `DELETE` yêu cầu `pos.delete`. Khi bàn có đơn `PENDING`/`OCCUPIED`, mọi draft chưa gửi gán bàn đó được trả về chưa gán bàn, giữ món và tăng revision. Draft có thể chưa chọn bàn/loại đơn; gửi chỉ được phép sau khi chọn DINE_IN với bàn trống hoặc TAKEAWAY.
- **Bảo mật QR (`QrSecurityService`) & Chống IDOR:**
  - `GET /api/v1/public/menu` và `POST /api/v1/public/orders/qr` kiểm tra khoá Wi-Fi IP và/hoặc GPS Geofence nếu bật (`pos:qrSecurity`).
  - Mỗi URL QR bàn gắn 1-1 với đúng bàn vật lý đó; phiên `DINE_IN` lưu tại `sessionStorage` kèm con trỏ HMAC `activeOrderId + guestSessionToken` TTL 4 giờ trong `localStorage` để khi khách xoá tác vụ nền mở lại vẫn tự chuyển đúng bàn mới (xoá sạch ngay khi `PAID`/`VOIDED` hoặc sau khi redirect xong; máy khách khác luôn thấy bàn cũ trống). Khi chuyển/gộp/hoán đổi bàn hoặc chuyển Mang về (`EC-POS-01`), tab khách cũ nhận `order:session_redirected` hoặc `public/menu.redirect` (khi có chữ ký `guestSessionToken` hợp lệ) để tự điều hướng sang đúng URL QR đích và xoá phiên ở bàn cũ; thao tác gửi món vào đúng khoảnh khắc vừa chuyển/gộp trả `409 QR_SESSION_REDIRECTED` để chuyển URL trước khi xác nhận gửi lại, còn cross-table IDOR bị chặn bằng `403`.
- **Cảnh báo Đa kênh & Tự động huỷ QR (`QrAutoCancelService`, `WebPushService`):**
  - Đơn QR mới/gọi thêm phát Socket.io + Web Push VAPID (`push_subscriptions`) + âm thanh/giọng nói tiếng Việt.
  - Service Worker (`sw.js`) gọi `GET /api/v1/public/orders/qr-pending-check` (chỉ trả `{ stillPending: boolean }`) để không báo lại thông báo cũ khi điện thoại tỉnh giấc sau Android Doze / iOS Low Power.
  - `GET /api/v1/public/tts` dùng timeout `2500ms` phía upstream và chỉ lưu `PosController.ttsCache` khi `content-type` hợp lệ (`audio/*` / `octet-stream` hoặc rỗng với payload nhị phân không rỗng, không bắt đầu bằng `<` kiểu HTML/XML); trả `503` khi upstream lỗi/rỗng/không phải audio để client lập tức rơi về Offline MP3.
  - `QrAutoCancelService` quét mỗi 10s để nhắc quá hạn và tự động huỷ đơn QR `PENDING` hoặc món QR add-on `NEW` quá thời gian cấu hình, phát `order:qr_auto_cancelled`.
- **Kiểm soát ghi chú chứa đồ gọi thêm tính phí (`QrNoteGuard`, `EC-POS-08`):**
  - Bộ máy thuần `@fnb/shared` (`analyzeQrItemNote`, `analyzeQrTakeawayNote`) chạy trên đơn QR (`POST /api/v1/public/orders/qr`) trong `resolveOrderItems` cho cả `DINE_IN` lẫn `TAKEAWAY`: từ chối HTTP `422 QR_NOTE_CONTAINS_PAID_MODIFIER` (kèm `{ itemIndex, modifierId }` trong `details.items`) nếu phát hiện tuỳ chọn `extraPrice > 0` chưa được tích chọn hoặc món topping bán rời (`isStandaloneAddonMenuProduct`, truy vấn có điều kiện khi `orderLevelNote` không rỗng) mà khách viết thêm vào `itemNote` hoặc `orderLevelNote`.
  - **Cấu hình & Khoá dòng:** Cấu hình `StoreSettings.qr.noteGuard` (`enabled`, `quickNoteChips`, `customSynonyms`) **MUST** được đọc qua `resolveStoreQrNoteGuardConfig()` **trước** khi vào `$transaction` / `SELECT ... FOR UPDATE` (Hard Invariant 5).
  - **Ngoại lệ bắt buộc:** Ghi chú chế biến hợp lệ cho topping **đã chọn sẵn** (VD: `"Để riêng phần Nấm Kim Châm ra không bỏ chung tô mì"`), yêu cầu phủ định (`"Không hành"`, `"Ít cay"`, `"Không bỏ nấm"`), khử đồng âm (`EXCLUDED_ACCENTED_HOMONYMS_BY_NORM`: `"Ít dầu mỡ"`, `"đau bụng"`, `"năm bát"`), đổi vị (`"Đổi tôm sang mực"`), và món không có nhóm `0đ` mặc định (chuyển sang cờ POS mềm) phải cho qua không chặn; vẫn bắt các mẫu lách `"bỏ <món> vào tô"`, viết liền không khoảng trắng và hậu tố tiền tách rời (`10 k`). **KHÔNG** áp dụng chặn cứng đối với đơn nhân viên tự tạo/sửa trên `/pos` và `/pos/touch` (`POS_COUNTER`).

- **Quy tắc Hiển thị 3 Trạng thái món (`Đang bán` · `Tạm hết` · `Tạm ẩn`) & Nhóm tuỳ chọn (`MenuModule` + `PosService`):**
  - `GET /api/v1/public/menu` trả về toàn bộ món đang mở trên thực đơn (`where: { sortOrder: { gte: 0 }, isHidden: false }`), **bao gồm** các món `Tạm hết` (`isAvailable = false, isHidden = false`), nhưng **loại trừ hoàn toàn** các món `Tạm ẩn` (`isHidden = true`) và món đã xoá mềm/lưu trữ (`sortOrder = -9999`). Trên POS Desktop (`/pos`), POS Cảm ứng (`/pos/touch`), Báo hết nhanh (`/pos/touch/stock-status`) và 3 giao diện QR khách, món `Tạm ẩn` được ẩn hoàn toàn khỏi giao diện và bị API `resolveOrderItems` từ chối nếu cố gọi; riêng món `Tạm hết` (hoặc món có nhóm bắt buộc hết toàn bộ lựa chọn qua `getProductOrderability`) **MUST** vẫn hiển thị ở trạng thái vô hiệu hoá kèm huy hiệu **`Tạm hết`** (cấm ẩn biến mất) và bị API từ chối nếu cố gửi đơn.
  - **Thứ tự hiển thị (`sortOrder` `1..N`):** Mọi món đang hoạt động (`sortOrder >= 0`) trên toàn thực đơn duy trì thứ tự duy nhất và liên tục `1..N` (khoá `SELECT ... FOR UPDATE ORDER BY id ASC` trong transaction khi thêm/sửa thứ tự/xoá/import Excel để tự đẩy/kéo các món liền kề và không trùng hoặc hổng số). Món `Tạm ẩn` giữ nguyên vị trí `1..N` trên `/menu`.
  - `POST /api/v1/menu/products` chỉ tự động gắn nhóm `Size` đồ uống khi field `modifierGroups` bị bỏ qua (`undefined`); nếu client gửi mảng rỗng `modifierGroups: []` (chủ quán chủ động xoá Size), server tôn trọng không chèn lại.
  - `PUT /api/v1/menu/products/:id` bảo toàn `modifier_groups.id` và `modifiers.id` theo cặp `(id, sort_order)` khi cập nhật (kiểm tra chống IDOR sở hữu `422`), đồng thời ép `extraPrice = 0` đối với chế độ `isAutoSelect` / `allowSubstitution` và từ chối nhóm/tuỳ chọn trùng tên (chuẩn hoá bỏ dấu tiếng Việt).
  - **Ma trận đổi món & `Ưu tiên đổi tự động thành` (`allowSubstitution`):** Khi `allowedSubstituteNames` là mảng explicit (khác `null`) và `defaultSubstituteName = null` (`-- Không đổi tự động (Chỉ trừ bỏ) --`), giao diện Admin **MUST** giữ nguyên trạng thái `""` khi hydrate/lưu/tương tác và runtime Preview/POS/QR mặc định phát `REMOVED_DEFAULT` (`Không <Tên món>`) khi bỏ tích nhưng vẫn mở tuỳ chọn đổi thủ công (`Đổi sang ...` / `Chỉ bỏ, không đổi`) theo danh sách `allowedSubstituteNames`.

---

Khi tạo hoặc cập nhật đơn qua bộ phân giải dòng món dùng chung, món đã ẩn hoặc không tồn tại trả `404`. Món tạm hết trả `422 VALIDATION_FAILED`, kể cả gửi từ giỏ POS hoặc QR đã mở trước đó.

## 2. Delta Split Đa Trạm Bếp & Huỷ/Sửa Món (Hard Invariant 3)

**API:** `POST /api/v1/pos/orders/:id/split-kitchen` (In lại chủ động dùng `POST /api/v1/pos/orders/:id/reprint-kitchen`)

### Thuật toán (Trong `prisma.$transaction()`):
1. Khoá dòng: `SELECT * FROM orders WHERE id = :id FOR UPDATE` (chống Double-Click Race `EC-POS-05`).
2. Lọc các `order_items` có `kitchen_status = 'NEW'`. Nếu rỗng → Commit & trả **HTTP 200 OK** `{ tickets: [], message: "Không có món mới cần tách" }` (Idempotent).
3. Với sản phẩm `station = 'COMBO'`: phân rã qua `combo_items` về đúng trạm vật lý (`BEP_NAU`, `BEP_CHIEN`, `PHA_CHE`, hoặc trạm mở rộng `BEP_*`) — **NEVER** gửi chữ `COMBO` xuống bếp.
4. Tính `batch_no = COALESCE(MAX(batch_no), 0) + 1`.
5. Nếu `order.status === 'PENDING'`: nâng `order.status = 'SERVING'` và `dining_tables.status = 'OCCUPIED'`. Cho phép tách bếp thêm cho đơn `TAKEAWAY` đang ở `status = 'PAID' && takeaway_pickup_status = 'WAITING_PICKUP'` (chỉ chuyển item `NEW` → `PRINTED`, giữ nguyên `status = 'PAID'`).
6. Cập nhật `kitchen_status = 'PRINTED'`, gắn `batch_no`, ghi `AuditLog`, và trả về mảng tickets (kèm cờ `isTakeaway` từng món nếu khách gói mang về). Với đơn `DINE_IN`, nếu toàn bộ món trên một phiếu trạm bếp có `is_takeaway = true`, phát `batchLabel = '[GỌI THÊM - LƯỢT N • MANG VỀ]'` (hoặc `'[MANG VỀ]'` ở Lượt 1) ở cả `splitKitchen` lẫn `reprintKitchen`.

### Quy tắc Huỷ/Sửa Món (`EC-POS-06`):
- **Món còn `NEW` (Nhánh A):** Sửa trực tiếp hoặc xoá cứng (`DELETE FROM order_items`), tính lại tổng qua `recomputeOrderTotals()`, **KHÔNG** in phiếu báo bếp.
- **Món đã `PRINTED` (Nhánh B):** Chuyển `kitchen_status = 'CANCELLED'`, tính lại tổng qua `recomputeOrderTotals()`, tự động sinh **`PHIẾU BÁO HUỶ MÓN`** gửi trạm bếp tương ứng.

---

## 3. Tách bạch Tạm tính (Xoay vòng VietQR) vs Thanh toán / Tách Thanh toán (Hard Invariant 4)

### Mở két theo lần thanh toán

Khi client yêu cầu mở két trong checkout và số tiền mặt dương, transaction lưu grant gắn với hoá đơn, phiên và driver. Sau commit, `POST /api/v1/pos/orders/:id/cash-drawer` kiểm đúng thu ngân, phiên còn hiệu lực, hoá đơn đã trả và grant còn hạn 120 giây. Backend tiêu thụ grant trước khi phát lệnh LAN hoặc trả quyền cho client (`RAWBT_USB` / `LOCAL_BRIDGE`). Mở két thủ công có endpoint riêng và quyền riêng. [CashDrawerService](../../apps/api-server/src/modules/pos/cash-drawer.service.ts)

### Xem và in tạm tính (`GET/HEAD/POST /api/v1/pos/orders/:id/provisional-bill` & `POST /api/v1/pos/orders/:id/split-provisional-bill`)
- **MUST** giữ `order.status = 'SERVING'` và bàn `'OCCUPIED'`.
- `PaymentQrService.selectActivePaymentAccountForBill`: duyệt `payment_accounts` (`is_active = TRUE`, `priority ASC, id ASC`), tính doanh thu `PAID` theo Ngày/Tháng/Năm múi giờ `+07:00`, chọn mã đầu tiên thoả `used + billAmount <= limit`. Nếu tất cả vượt hạn mức → fallback về mã ưu tiên cao nhất kèm `qrOverLimit = true` + `AuditLog` (không chặn bán hàng). Không có mã nào bật → `409 PAYMENT_QR_NOT_CONFIGURED`.
- GET và HEAD chỉ xem tạm tính. GET trả thông tin VietQR nếu đã có tài khoản được gắn. Chỉ POST phát phiếu và gắn `orders.payment_account_id` khi in toàn đơn lần đầu. In lại giữ tài khoản nhận hiện tại để đối soát khoản đã thu.
- Tạm tính tách đơn lưu lựa chọn tại `split_payment_quotes` theo đơn, nhóm món và số lượng. Mã VietQR dùng phần chuyển khoản đã nhập, mặc định là toàn bộ tiền của nhóm món. In lại cùng lựa chọn giữ tài khoản nhận đã phát nếu thông tin ngân hàng và số tài khoản còn khớp.

### Thanh toán (`POST /api/v1/pos/orders/:id/checkout` & `POST /api/v1/pos/orders/:id/split-checkout`):
- Dialog xác nhận 2 bước; bọc `$transaction` khoá `orders` → `dining_tables` → `discounts` (`ORDER BY id ASC FOR UPDATE`).
- Enforce `chk_order_payment_amounts`:
  - `CASH`: `cash_amount = total_amount`, `transfer_amount = 0`, `payment_account_id = NULL`.
  - `TRANSFER`: `transfer_amount = total_amount`, `cash_amount = 0`, gắn `payment_account_id` nếu chưa có.
  - `SPLIT`: `cash_amount > 0`, `transfer_amount > 0`, `cash_amount + transfer_amount = total_amount`, gắn `payment_account_id` nếu chưa có.
- `checkout` toàn đơn: chuyển `PAID`, `paid_at = NOW()`, với đơn đang ngồi thì giữ bàn nếu chọn `holdTableAfterPayment`, nếu không thì đôn đơn chờ hoặc trả bàn trống khi hết hàng chờ, emit `order:status_updated` + `table:grid_sync`.
  - **Nhánh `TAKEAWAY`:** nhận `holdForTakeawayPickup` (`true` → `takeaway_pickup_status = 'WAITING_PICKUP'`; `false` → `'HANDED_OVER'`, mặc định UI là `true`) và `splitKitchenOnCheckout` (tách ngay món `NEW` trong cùng `$transaction` trước khi đóng đơn và trả về `kitchenSplit`). Các đơn `TAKEAWAY` đã `PAID` và đang `WAITING_PICKUP` trong ngày kinh doanh `+07:00` vẫn giữ trong `GET /api/v1/pos/tables` (`takeaways`) cho tới khi gọi `POST /pos/orders/:id/handover` hoặc `POST /pos/takeaways/handover-all` (hỗ trợ `undo-handover` trong ngày `+07:00`; nếu bị `VOID` trong `/invoices`, reset `takeaway_pickup_status = 'NONE'`).
  - **Nhánh `DINE_IN` (`SEATED`) — Thanh toán giữ bàn (Story 25):** Nhận `holdTableAfterPayment` (mặc định `false`: `"Khách đã rời bàn"`) trên `checkout` và trên `split-checkout` khi thanh toán **trọn bộ phần món active** (chỉ định `holdTableAfterPayment = true` ở `TAKEAWAY`/`DETACHED`/`QUEUED` hoặc tách một phần bị từ chối `422`), kèm `splitKitchenOnCheckout` (mặc định bật trên UI khi còn món `NEW` và chọn giữ bàn, in nối tiếp tách bếp trước → hoá đơn chính thức sau). Khi `holdTableAfterPayment = true`: đơn chuyển `PAID` + `table_hold_status = 'HOLDING'`, tính ngay vào Kết ca (Invariant 6), giữ bàn ở `OCCUPIED` với `active_order_id = NULL` (không tự đôn đơn `QUEUED`), phát `ORDER_STATUS_UPDATED (PAID + HOLDING)` và `TABLE_AVAILABILITY_CHANGED (HELD_AFTER_PAID)`.
    - **Gọi thêm trên bàn đang giữ:** Khách giữ token của đơn `PAID + HOLDING` khi mở `GET /api/v1/public/menu` vẫn xem được đơn đã trả ở chế độ giữ bàn (và tự nâng cấp phiên nếu bàn đã mở đơn liên kết mới); khi gửi món qua `POST /api/v1/public/orders/qr` sẽ tạo đơn `SEATED` `PENDING` mới liên kết trên bàn đó (các lượt sau tiếp tục nối vào đơn liên kết). Thiết bị lạ quét bàn giữ nhận `isHeldAfterPayment = true`, không kích hoạt cửa sổ tự gộp, bắt buộc chọn (`409 QR_TABLE_OCCUPIED_MODE_REQUIRED`): `"Tôi đi cùng bàn đã thanh toán"` (`JOIN_CURRENT` → tạo đơn liên kết mới) hoặc `"Tôi là khách mới"` (`NEW_GUEST` → tạo đơn `QUEUED`).
    - **Giải phóng, Hoàn tác & Đổi bàn (Stories 25–26):** Thu ngân xác nhận `"Khách đã rời bàn"` qua `POST /api/v1/pos/orders/:id/table-hold/release` (`RELEASED`, trả bàn `AVAILABLE` hoặc tự đôn `QUEUED`), hỗ trợ hoàn tác trong **8 giây** qua `POST /api/v1/pos/orders/:id/table-hold/undo` (`409 POS_TABLE_HOLD_UNDO_EXPIRED` sau 8s hoặc khi bàn đã có khách mới). Bàn giữ hỗ trợ `MOVE` (sang bàn trống không có `HOLDING`/`QUEUED`) và `SWAP` (với bàn đang `SERVING` không có `HOLDING`/`QUEUED`); chặn `MERGE`/`TO_TAKEAWAY`/`SPLIT_TO_TABLE` bằng `409 POS_TABLE_HOLD_ACTION_NOT_ALLOWED`. Khi bàn có cả đơn giữ lẫn đơn liên kết (`SEATED`), `MOVE`/`SWAP` di chuyển/hoán đổi cả hai cùng lúc trong 1 transaction (Invariant 5), giữ nguyên `paidAt`. Mở đơn POS mới (`createOrder`), `approve` hoặc `split-kitchen` đơn `QUEUED` trên bàn giữ không có `releaseHeldTable: true` trả `409 POS_TABLE_HELD_CONFIRM_RELEASE`. Khi thanh toán thường/huỷ đơn giữ bàn (`VOIDED` reset `HOLDING -> NONE`) hoặc `MERGE`/`TO_TAKEAWAY` đơn liên kết, giữ bàn cũ tự giải phóng. Qua 00:00 `+07:00`, `QrAutoCancelService.releaseExpiredTableHolds()` tự động giải phóng các bàn giữ của ngày hôm trước.
  - **Tách đơn độc lập sang bàn khác (`SPLIT_TO_TABLE`, Story 27):** Chỉ áp dụng cho đơn `DINE_IN SEATED` đang mở (`PENDING`/`SERVING`), `>= 2` phần món active, chưa có giảm giá (`409 POS_DISCOUNT_MUST_BE_REMOVED_BEFORE_SPLIT_TABLE`), bàn đích `AVAILABLE` không có `HOLDING`/`QUEUED`, chặn tách 100% (`422 VALIDATION_FAILED`). Tạo đơn mới bằng `nextOrderCode`, không sao chép `clientSubmissionId`, tính lại `Decimal(12,2)` cho cả hai đơn, reset `provisional_printed_at = null` trên đơn gốc (`provisionalInvalidated: true`), chỉ in `movedItems` trong `TableTransferNoticeSlip` đối với món `PRINTED` và không redirect phiên QR đơn gốc.
  - Các đơn `WAITING_PICKUP` và `HOLDING` đã `PAID` đều tính ngay vào Kết ca / Cashflow theo Invariant 6.
- `GET /api/v1/public/menu` (nhánh `TAKEAWAY` có `guestSessionToken` hợp lệ) tiếp tục trả `activeOrder` (`status: 'PAID'`, `takeawayPickupStatus: 'WAITING_PICKUP'`) trong ngày hiện tại để khách xem tiến độ món ở chế độ chỉ đọc; chặn gọi thêm món vào đơn `PAID` bằng `409`.
- `GET /api/v1/invoices` hỗ trợ `sortBy = 'paidAt' | 'orderCode'` (mặc định `paidAt`) và `sortDir = 'asc' | 'desc'` (mặc định `desc`, tie-break `createdAt`, `id`, nulls last).
- `split-checkout`: tách nhóm món đã chọn thành hoá đơn con `PAID`, giữ đơn gốc `SERVING` và tính lại tổng còn lại.
- Cả `split-provisional-bill` và `split-checkout` **MUST** yêu cầu đơn có ít nhất **2 phần món đang hoạt động** (`SUM(quantity)` của các dòng `kitchenStatus !== 'CANCELLED'` `>= 2`; VD: 1 dòng SL = 2 vẫn hợp lệ, 1 dòng SL = 1 bị chặn với `409 POS_SPLIT_REQUIRES_MULTIPLE_ITEMS`).
- Nếu có phiếu tạm tính cho lựa chọn, `split-checkout` kiểm phiếu còn hiệu lực và đối chiếu giá, số lượng, phần chuyển khoản và tài khoản nhận trong cùng transaction với thanh toán. Một phiếu chỉ dùng một lần. Khi các thông tin thay đổi, đối chiếu khoản đã thu trước khi in lại.

---

## 4. Table Transfer Actions (`MOVE` / `MERGE` / `SWAP` / `TO_TAKEAWAY` / `SPLIT_TO_TABLE` — Hard Invariant 5)

**API:** `POST /api/v1/pos/orders/:id/table-action` (`{ action, targetTableId, reason }`)

- Khoá dòng theo `ORDER BY id ASC FOR UPDATE`: `orders` trước → `dining_tables` sau.
- **`MOVE`:** Bàn đích phải `AVAILABLE` (nếu không → `409 POS_TABLE_NOT_AVAILABLE`). Hỗ trợ cả `DINE_IN → DINE_IN` và `TAKEAWAY → DINE_IN`; khi đưa đơn TAKEAWAY vào bàn, đặt `is_takeaway = FALSE` cho món đã chuyển để phiếu bếp sau này không còn nhãn mang về.
- **`MERGE`:** Chấp nhận bàn đích `OCCUPIED` hoặc `PENDING` (nếu không → `409 POS_TABLE_NOT_OCCUPIED`); nếu đích là `PENDING`, tự nâng `targetOrder.status = 'SERVING'` và `targetTable.status = 'OCCUPIED'` trong cùng transaction, ghi nhận `AuditLog` và phát `order:status_updated` sau commit. Chặn cứng bàn đích đang giữ (`heldPaidOrder` → `409 POS_TABLE_HOLD_ACTION_NOT_ALLOWED`) và đơn đích đã tách thanh toán kèm giảm giá (`hasDiscountedSplit` trong snapshot hoặc kiểm tra chống bypass đơn con `PAID` qua JSONB `splitRootOrderId` có giới hạn `paidAt >= targetOrder.createdAt` → `409 POS_DISCOUNT_LOCKED_AFTER_SPLIT`). Hỗ trợ cả `DINE_IN → DINE_IN` và `TAKEAWAY → DINE_IN`; món chuyển từ TAKEAWAY đặt `is_takeaway = FALSE`. Tách cập nhật món: món đã `PRINTED`/`CANCELLED` giữ nguyên `kitchen_status`, `batch_no`, `item_source` (Hard Invariant 3); món `NEW` chuyển sang `item_source = 'POS_COUNTER'` (ngăn `QrAutoCancelService` xoá nhầm) và tính `batch_no = 1` nếu cả hai đơn chưa có món `PRINTED`/`CANCELLED`, ngược lại `Math.max(2, maxExistingBatch + 1)`. Nối `source.note` theo định dạng `[Từ <sourceLabel>]: <note>` (chống trùng/rỗng), huỷ hiệu lực `provisional_printed_at` của đơn đích (trả `provisionalInvalidated: true`), ghi `mergedNewItemIds` vào `table_transfer_logs` (để `split-kitchen`/`reprint-kitchen` chỉ in `[GHI CHÚ GỘP BÀN: ...]` đúng lượt chứa món gộp), trả `targetOrderId` trong response, gỡ giảm giá đơn nguồn, tính lại tổng đơn đích; đơn nguồn chuyển `MERGED`. Nếu giải phóng `heldPaidOrder` ở bàn nguồn, phát thêm `order:status_updated { status: 'PAID', tableHoldStatus: 'RELEASED' }` sau commit. Các quy tắc `hasDiscountedSplit`, `batch_no`, `item_source = 'POS_COUNTER'`, nối ghi chú và huỷ tạm tính áp dụng đồng nhất cho `merge-into-table`. Phiếu tách bếp (`SplitKitchenResponseSchema`) và phiếu huỷ món (`cancellationSlips`) chấp nhận không giới hạn số lượng trạm vật lý mở rộng `BEP_*`.
- **`SWAP`:** Cho hai bàn đang phục vụ hoặc bàn giữ với bàn đang phục vụ theo điều kiện ở trên. Đơn mang về đang mở không có bàn nguồn. Với bàn đích tồn tại, dù trống hay đang phục vụ, trả `409 POS_TAKEAWAY_CANNOT_SWAP`. Giữ hai lựa chọn `MOVE` và `MERGE` cho đơn mang về.
- **`TO_TAKEAWAY`:** Chuyển đơn `DINE_IN` sang `TAKEAWAY` (đôn đơn chờ hoặc trả bàn trống nếu không có đơn chờ, cấp `takeaway_number` mới trong ngày, reset `is_takeaway = FALSE`).
- Với đơn `DINE_IN` đang `DETACHED` (`Chờ thanh toán tại quầy`): hỗ trợ `MOVE` (vào bàn trống, gỡ `DETACHED`) và `TO_TAKEAWAY`; **FORBIDDEN** `MERGE`/`SWAP`/`SPLIT_TO_TABLE` trên đơn `DETACHED` (`409 POS_ORDER_NOT_ACTIVE`).
- **Xoay vòng bàn 2 lớp (`EC-POS-09`, `tableSeatState = SEATED | QUEUED | DETACHED | NONE`, trong đó `'NONE'` cho `TAKEAWAY`):**
  - **Lớp 1 — Khu Chờ thanh toán tại quầy (`DETACHED`):** `POST /api/v1/pos/orders/:id/release-table` (quyền `pos:checkout || pos:tableAction || isSuperAdmin`) hoặc `POST /api/v1/pos/orders/:id/provisional-bill` với `{ releaseTable: true }` tách đơn đang `SEATED` sang `DETACHED` (`table_released_at = NOW()`), mở bàn về `AVAILABLE` (hoặc tự đôn đơn `QUEUED` của bàn lên `SEATED`). Mọi nghiệp vụ bill (giảm giá, tách bill, in tạm tính, thanh toán/huỷ, sửa món, `MOVE`, `TO_TAKEAWAY`) giữ nguyên; chỉ khi đơn vừa `PAID`/`VOIDED` là `SEATED` mới được giải phóng `dining_tables`. QR khách của đơn `DETACHED` bị khoá ghi (`409 POS_ORDER_DETACHED_FOR_CHECKOUT`). Có thể hoàn tác bằng `POST /api/v1/pos/orders/:id/restore-table` (chọn bàn cũ nếu trống, hoặc bàn trống bất kỳ).
  - **Lớp 2 — Hàng chờ duyên dáng khi bàn chưa giải phóng (`QUEUED`), Cửa sổ Tự gộp Nhóm QR (`Story 24`) & Privacy-First QR:**
    - `StoreSettings.qr.groupJoinWindowMinutes` (`0–60`, mặc định `15`; `0` = tắt) tính từ `createdAt` của đơn `SEATED` hiện tại trên bàn (`DINE_IN`, kể cả đơn QR `PENDING` lẫn đơn POS `SERVING`; bỏ qua khi bàn đang giữ sau thanh toán `isHeldAfterPayment`). Trong cửa sổ thời gian khi `!provisionalPrinted && !hasQueuedOrder && !isHeldAfterPayment`: `GET /api/v1/public/menu` trả `groupJoinWindowEndsAt` + `activeOrderHint: { createdAt, itemCount }` (chỉ đọc thời gian và tổng số món, không lộ tên món/giá/mã đơn khi chưa vào nhóm); thiết bị bạn đi cùng bấm gửi (`guestIntent` bỏ trống hoặc `'AUTO'`) sẽ **tự động gộp** thẳng vào đơn bàn với `batch_no` mới (`autoJoined: true`, `joinedOrderCreatedAt`) mà không tạo đơn `QUEUED` trùng, ngoại trừ trường hợp client gửi tường minh `guestIntent = 'NEW_GUEST'`. Quá hạn cửa sổ (hoặc khi đặt `0`): mở lựa chọn cả khi bàn đang `PENDING` kèm `activeOrderHint`, yêu cầu chọn `JOIN_CURRENT` / `NEW_GUEST` (`409 QR_TABLE_OCCUPIED_MODE_REQUIRED`) hoặc tự điều hướng thành `NEW_GUEST` sau khi đã in tạm tính (`provisional_printed_at != null`). Tối đa **1 đơn `QUEUED`** đang mở trên mỗi bàn vật lý (`idx_one_queued_order_per_table`; nếu trùng trả `409 POS_TABLE_QUEUED_ORDER_EXISTS`).
    - **Chống gửi trùng khi rớt mạng (`Idempotency`):** Client gửi `clientSubmissionId` (UUID v4 bền qua lỗi mạng/reload và tự xoá khi sửa giỏ hoặc gửi xong), lưu ở `order_items.client_submission_id`. Nếu gửi lại trùng UUID với đúng bàn/loại đơn/nội dung giỏ → trả lại kết quả cũ (`idempotentReplay: true`) không chèn thêm món/phát socket; nếu lệch bàn/loại đơn/giỏ trả `409 QR_SUBMISSION_CONFLICT`.
    - Khi thu ngân `approve` hoặc `split-kitchen` đơn `QUEUED` mà bàn vẫn còn đơn `SEATED` (hoặc bàn đang giữ sau thanh toán), backend yêu cầu cờ `{ releaseCurrentTableOrder: true }` (`409 POS_TABLE_ACTIVE_ORDER_CONFIRM_RELEASE`) hoặc `{ releaseHeldTable: true }` (`409 POS_TABLE_HELD_CONFIRM_RELEASE`); hoặc gộp nhầm 1 chạm qua `POST /api/v1/pos/orders/:id/merge-into-table`.
- Phiên QR sau chuyển đổi dùng ID bàn và phiên bản mã QR ghi cùng transaction. Tên bàn trong lịch sử chỉ để hiển thị. Quyền chuyển tiếp hết khi đơn đích đóng hoặc phiên bản mã nguồn thay đổi. Lịch sử cũ thiếu liên kết theo ID chỉ dùng để đối chiếu nghiệp vụ.
- Mã QR mới cho bàn và Mang về dùng 32 byte ngẫu nhiên từ CSPRNG, lưu dạng 64 ký tự hex. Nhãn bàn chỉ để hiển thị. Khi thay mã đã in, yêu cầu người quản lý xác nhận, thu hồi kết nối dùng mã cũ sau commit và giữ các đơn đang mở.
- Nếu có món đã `PRINTED` → `requireKitchenNoticePrint = true` + `kitchenTransferSlip`. Món TAKEAWAY đã chuyển bàn bỏ nhãn `[MANG VỀ]`; lượt tách bếp sau đó vẫn in ghi chú tuyến chuyển từ `table_transfer_logs`. Emit `order:session_redirected` + `qr:order_notice` tới khách và `table:grid_sync` tới POS.

---

## 5. Công thức Kết ca, Blind Mode & Bù chênh lệch (Hard Invariant 6)

```
total_cash_sales     = SUM(CASE WHEN payment_method='CASH' THEN total_amount
                                WHEN payment_method='SPLIT' THEN cash_amount ELSE 0 END
                           WHERE status='PAID' AND payment_method IN ('CASH', 'SPLIT'))
total_transfer_sales = SUM(CASE WHEN payment_method='TRANSFER' THEN total_amount
                                WHEN payment_method='SPLIT' THEN transfer_amount ELSE 0 END
                           WHERE status='PAID' AND payment_method IN ('TRANSFER', 'SPLIT'))
total_cash_imports   = SUM(total_cost WHERE payment_source='CASH_DRAWER' AND is_deleted=FALSE)

expected_cash_in_drawer = opening_budget + total_cash_sales - total_cash_imports
discrepancy_amount      = actual_counted_cash - expected_cash_in_drawer
status                  = MATCHED (=0) | SURPLUS (>0) | SHORTAGE (<0)
```

- **FORBIDDEN** cộng `TRANSFER`, `SPLIT.transfer_amount`, `VOIDED`, hoặc trừ phiếu nhập `EXTERNAL` / `is_deleted = TRUE`.
- **Blind Mode (`GET /api/v1/cashflow/preview`):** Với mọi user không phải `isSuperAdmin`, trả `blindMode = true` và ẩn các trường tổng tiền lý thuyết (`null`) để thu ngân đếm thực tế khách quan qua bảng 9 mệnh giá (`500k`..`1k`). Dù ở `blindMode = true` hay `false`, preview **LUÔN** trả `counterSettlingSummary` (`count`, `totalAmount`, `orders[]`) cảnh báo các đơn `DETACHED` chưa thanh toán (KHÔNG cộng vào `expected_cash_in_drawer` chừng nào chưa `PAID` — bảo toàn Hard Invariant 6).
- Khi `discrepancy_amount !== 0`: bắt buộc có `note` giải trình (`chk_settlement_note_required`).
- Mỗi két chỉ chốt một lần cho cùng cặp thời điểm bắt đầu và kết thúc do server xác định. Trong transaction, khoá khoảng giờ trước khi đối chiếu các bản ghi cũ, rồi trả `409 CASHFLOW_ALREADY_SETTLED` nếu đã chốt. Các khoảng giờ khác nhau vẫn được chốt riêng.
- **Bù chênh lệch (`POST /api/v1/cashflow/settlements/:id/compensate`):** Yêu cầu quyền `cashflow:compensate` + ghi chú tối thiểu 3 ký tự, ghi `AuditLog`.
- **Ngân sách đầu ca (`PUT /api/v1/cashflow/default-budget`):** Yêu cầu quyền `cashflow:config`.

---

## 6. MDM Auto-Save & Chuẩn hoá Chuỗi (Hard Invariant 7)

- `MdmService.findOrCreate(category, rawInput, metadata)` luôn thực hiện `trim()` → `toTitleCase()` → `normalizeVietnameseString()` (NFD bỏ dấu + `đ/Đ -> d` + lowercase) → kiểm tra `UNIQUE(category, normalized_name)` trước khi INSERT.
- 7 danh mục người dùng: `POSITION`, `SPECIALTY`, `INGREDIENT`, `UNIT`, `SUPPLIER`, `MENU_CATEGORY`, `KITCHEN_STATION` (cộng nhóm nội bộ `SYSTEM_CONFIG`).

---

## 7. WebSocket Events Contract (26 Events — Namespace `/pos`, 12 Phòng RBAC Cô lập chuẩn Pentest `F-01`)

| Event | Hướng | Room | Khi nào |
|-------|-------|------|---------|
| `order:qr_new` | Server → POS | `pos_cashier_room` (+ `{ updatedAt }` `dashboard:updated` → `staff_dashboard_room`) | Khách gửi đơn QR mới |
| `order:qr_addon` | Server → POS | `pos_cashier_room` (+ `{ updatedAt }` `dashboard:updated` → `staff_dashboard_room`) | Khách gọi thêm món QR |
| `order:qr_auto_cancelled` | Server → POS & Khách | `pos_cashier_room`, `order_session_{id}` (+ `{ updatedAt }` `dashboard:updated` → `staff_dashboard_room`) | `QrAutoCancelService` tự huỷ đơn/món QR quá hạn |
| `order:session_redirected` | Server → Khách | `order_session_{id}` | Thu ngân `MOVE`/`MERGE`/`SWAP`/`TO_TAKEAWAY` |
| `order:status_updated` | Server → Khách | `order_session_{id}` | Duyệt đơn, tách bếp (`SERVING`), thanh toán (`PAID`), huỷ (`VOIDED`) |
| `qr:order_notice` | Server → Khách | `table_session_{id}`, `order_session_{id}` | Thông báo tức thời POS → khách (sửa/huỷ món, giảm giá, tạm tính...) |
| `table:qr_rotated` | Server → Khách | `qrCredentialRoom` của mã QR cũ (`tableId` hoặc `'takeaway'`) | Sau khi đổi mã bàn hoặc mã Mang về (`tableId: null`), server phát sự kiện rồi ngắt kết nối dùng mã đã hết hiệu lực |
| `table:availability_changed` | Server → Khách | `table_session_{tableId}` | Bàn được giải phóng (`DETACHED`/`PAID`/`VOIDED`/`MOVED`/`HOLD_RELEASED`), giữ sau thanh toán (`HELD_AFTER_PAID`), khôi phục (`RESTORED`) hoặc có/đôn đơn hàng chờ (`QUEUED_CREATED`/`QUEUED_PROMOTED`) |
| `table:grid_sync` | Server → POS | `pos_cashier_room` (+ `{ updatedAt }` `dashboard:updated` → `staff_dashboard_room`) | Đồng bộ sơ đồ bàn & danh sách đơn realtime (không forward payload POS thô ra ngoài `pos_cashier_room`) |
| `pos:drafts_updated` | Server → POS staff | `pos_cashier_room` | Lưu, xoá hoặc gửi giỏ tạm; chỉ invalidates danh sách draft của POS, không phát vào room khách QR |
| `menu:updated` | Server → Broadcast | Toàn namespace `/pos` | Cập nhật món/giá/tạm hết/trạm/danh mục (`MENU_CATEGORY`, `KITCHEN_STATION`) |
| `dashboard:updated` | Server → Quản lý | `staff_dashboard_room` (`dashboard:view`) | Tín hiệu làm mới KPI Dashboard khi có biến động đơn/hoá đơn/kết ca/nhập kho/lịch/lương |
| `invoices:updated` | Server → Hoá đơn | `staff_invoices_room` (`invoices:view`) | Checkout, tách thanh toán, huỷ hoá đơn (`VOID`), yêu cầu/duyệt sửa PTTT 2 bước |
| `cashflow:updated` | Server → Kết ca | `staff_cashflow_room` (`cashflow:view`) | Checkout, huỷ/sửa PTTT hoá đơn, chốt ca, bù chênh lệch, sửa ngân sách đầu ca, tạo/sửa/xoá phiếu nhập |
| `inventory:updated` | Server → Kho | `staff_inventory_room` (`inventory:view`) | Tạo lô nhập kho, cập nhật hoặc xoá mềm phiếu nhập |
| `discounts:updated` | Server → Giảm giá & POS | `staff_discounts_room`, `pos_cashier_room` | Tạo/sửa/bật-tắt/lưu trữ-xoá mã giảm giá, áp/gỡ giảm giá trên đơn, checkout/void có giảm giá |
| `payment-qr:updated` | Server → Mã QR TT & POS | `staff_payment_qr_room`, `pos_cashier_room` | Tạo/sửa/đổi ưu tiên/xoá tài khoản VietQR, in tạm tính, checkout, sửa/huỷ hoá đơn |
| `employees:updated` | Server → Nhân sự & Liên quan | `staff_employees_room`, `staff_schedules_room`, `staff_payroll_room`, `staff_rbac_room` | Tạo/sửa/tạm ngưng/khôi phục/xoá vĩnh viễn nhân sự, đổi tên hồ sơ |
| `schedule:updated` | Server → Lịch tuần | `staff_schedules_room` (+ sanitized `payroll:updated` → `staff_payroll_room` & `dashboard:updated` → `staff_dashboard_room`) | Lưu hoặc sao chép bảng công tuần, thay đổi danh sách nhân sự |
| `payroll:updated` | Server → Lương | `staff_payroll_room` (+ sanitized `dashboard:updated` → `staff_dashboard_room`) | Cập nhật cấu hình hoặc bảng lương nhân viên |
| `mdm:updated` | Server → Master Data | `staff_mdm_room` (+ `staff_inventory_room` với `SUPPLIER`/`INGREDIENT`/`UNIT`; + `staff_employees_room` với `POSITION`/`SPECIALTY`) | Thêm/sửa/vô hiệu hoá bản ghi Master Data hoặc tự tạo Nguyên liệu từ Nhập kho |
| `rbac:updated` | Server → Quản trị RBAC | `staff_rbac_room` (`rbac:view`) | Tạo/cập nhật tài khoản, đổi quyền, đặt lại mật khẩu, đăng nhập/đăng xuất/thu hồi phiên |
| `store-settings:updated` | Server → Broadcast | Toàn namespace `/pos` | Cập nhật `/settings`, ảnh thương hiệu, thông báo hoặc QR Security |
| `session:revoked` | Server → Thiết bị cũ | `user_session_{sessionId}` | Đăng nhập đè / thu hồi phiên / đổi mật khẩu / khoá tài khoản (tước toàn bộ 12 `STAFF_BUSINESS_ROOMS` + `user_account_{userId}` và ngắt socket) |
| `account:permissions_updated` | Server → User | `user_account_{userId}` | Admin cập nhật phân quyền tài khoản tức thì (`socketsLeave`/`socketsJoin` lại 12 phòng RBAC ngay lập tức) |
| `account:preferences_updated` | Server → User | `user_account_{userId}` | Đồng bộ `ui_preferences` cá nhân giữa các thiết bị |

- **Nguyên tắc phát & đồng bộ:**
  - Mọi `PosSocketGateway.emit*` **MUST** chạy **SAU** khi `prisma.$transaction()` commit thành công (Hard Invariant 5), không phát khi validation/transaction thất bại.
  - Khi kết nối lại socket / quay lại tab (`visibilitychange`) / có mạng (`online`), `SocketProvider.reconcile()` invalidate toàn bộ query root của các phân hệ đang hoạt động (giữ `refetchType: 'none'` riêng cho `admin-store-settings` để bảo toàn optimistic lock `expectedUpdatedAt` `409`).

---

## 8. Nghiệp vụ Giảm giá trên Đơn POS (Story 18)

- **Tính lại thống nhất (`recomputeOrderTotals(tx, orderId)`):** Mọi biến động món đều tính lại `subtotal_amount`, `discount_amount` (làm tròn xuống bội `1.000đ`, không vượt `eligibleSubtotal`), và `total_amount = subtotal_amount - discount_amount`.
- **Ma trận 2 × 3:** `FIXED` + `ORDER` (1 lần), `FIXED` + `CATEGORY`/`PRODUCT` (trên mỗi suất `value × eligibleQty`), `PERCENT` (trên `eligibleSubtotal`, giới hạn bởi `maxDiscountAmount`).
- **Vòng đời lượt dùng:** Checkout (`PAID`) và lần `split-checkout` có giảm giá đầu tiên trong cụm đơn (`!splitConsumedUsage`) khoá `orders → dining_tables → discounts` (`ORDER BY id ASC FOR UPDATE`) và tăng `used_count` atomic đúng **1 lượt cho cả bàn** (`WHERE used_count < usage_limit`, 0 dòng → `409 DISCOUNT_USAGE_EXHAUSTED`), đồng thời đánh dấu `splitConsumedUsage: true`. Các lần tách sau và lần thanh toán cuối của đơn gốc không trừ thêm lượt. `VOID` khoá `[id, splitRootOrderId]` tăng dần trước `discounts` (dùng `RetryWithLockedOrders` nếu cần), và chỉ hoàn trả `used_count = GREATEST(used_count - 1, 0)` khi huỷ hoá đơn `PAID` hưởng mã cuối cùng còn lại trong cụm (đồng thời reset `splitConsumedUsage: false` nếu đơn gốc vẫn đang `SERVING`).
- **Tương tác Split/Merge:** Đơn đang có giảm giá **ALLOWED** gọi `split-provisional-bill` / `split-checkout` thông qua `calculateSplitOrderDiscount` (`@fnb/shared`): tự động kế thừa & phân bổ giảm giá cho phần tách (`FIXED/CATEGORY|PRODUCT` theo suất; `PERCENT` không trần trực tiếp; `FIXED/ORDER` và `PERCENT` có trần chia tỷ lệ theo tiền hợp lệ và trừ dần `remainingFixedAmount` / `remainingMaxDiscountAmount` trên `discount_snapshot` đơn gốc; giữ trạng thái `minOrderAmount` qua `splitCommittedEligibleSubtotal`). Hoá đơn con lưu đầy đủ `discount_id`, `discount_amount`, `discount_snapshot` (kèm `splitRootOrderId`). Sau khi phát sinh lần tách thanh toán có giảm giá (`hasDiscountedSplit: true`), khoá đổi sang ưu đãi khác (`409 POS_DISCOUNT_LOCKED_AFTER_SPLIT`) nhưng vẫn cho phép gỡ giảm giá phần còn lại (`DELETE /discount`). `SplitPaymentQuote.snapshotKey` băm kèm trạng thái giảm giá để vô hiệu hoá quote cũ (`409 POS_SPLIT_QUOTE_CHANGED`). Khi `MERGE`, gỡ giảm giá đơn nguồn và tính lại trên đơn đích.
