# BMAD Quy tắc Bất biến & Danh mục Tình huống Biên
# 03-Edge-Cases-And-Invariants.md — 10 Hard Invariants & Edge Cases Catalog

> **Tài liệu:** `docs/bmad/03-Edge-Cases-And-Invariants.md`  
> **Phiên bản:** Bản gốc Stories 01–21 tại `b7a63a5`. Cập nhật phần liên quan đến phân hệ và nghiệp vụ tại `96ac350`.
> **Vai trò thực hiện:** BMAD Business Analyst, Principal Architect & QA Specialist  
> **Trạng thái:** Tài liệu theo mã nguồn
> **Ngày phê duyệt gốc:** 2026-11-07 · **Đối chiếu bổ sung:** 2026-12-21
> **Mục tiêu:** Định hình "Hiến pháp kỹ thuật", loại bỏ 100% mơ hồ nghiệp vụ và rủi ro sập hệ thống trong giờ cao điểm.

---

## PHẦN 1: 10 QUY TẮC BẤT BIẾN (HARD INVARIANTS)

> [!CAUTION]
> **VIOLATION = REJECT.**  
> Mọi dòng code, migration, truy vấn SQL, cấu hình giao diện hay bài test vi phạm bất kỳ quy tắc nào dưới đây đều bị từ chối nghiệm thu ngay lập tức mà không có ngoại lệ.

```
┌────────────────────────────────────────────────────────────────────────────────────────┐
│                               10 HARD INVARIANTS CỦA DỰ ÁN                             │
├────┬─────────────────────────────────┬─────────────────────────────────────────────────┤
│ #  │ Tên Quy tắc                     │ Tôn chỉ Bất biến (Non-negotiable Directive)     │
├────┼─────────────────────────────────┼─────────────────────────────────────────────────┤
│ 1  │ Cô lập Module                   │ CẤM import trực tiếp giữa các src/features/*    │
│ 2  │ Đơn Mang về (TAKEAWAY)          │ table_id = NULL, takeaway_number NOT NULL       │
│ 3  │ Delta Split Trạm Bếp            │ CHỈ lọc kitchen_status = 'NEW', CẤM in lại cũ   │
│ 4  │ Tách bạch Tạm tính vs Thanh toán│ In tạm tính giữ SERVING; Thanh toán đóng PAID   │
│ 5  │ Khoá dòng Table Actions         │ Bắt buộc SELECT ... FOR UPDATE trong $trans     │
│ 6  │ Công thức Kết ca Dòng tiền      │ CASH + SPLIT.cash - CASH_DRAWER; CẤM cộng QR    │
│ 7  │ MDM Chuẩn hoá Chuỗi             │ trim() -> Title Case -> strip diacritics -> low │
│ 8  │ RBAC 401 vs 403                 │ 401 khi lỗi Auth/Session; 403 khi thiếu Quyền   │
│ 9  │ Giữ UI Preferences khi Logout   │ Xoá token & data cache; CẤM xoá ui_preferences  │
│ 10 │ Kiểu Tiền tệ NUMERIC(12, 2)     │ Bắt buộc NUMERIC / Decimal; CẤM FLOAT / INT     │
└────┴─────────────────────────────────┴─────────────────────────────────────────────────┘
```

---

### INVARIANT 1: CÔ LẬP MODULE (FEATURE ISOLATION)
- **Đặc tả:** Frontend (`apps/web-app/src/features/*`, hiện có 16 features) tuân thủ `bulletproof-react`. Mỗi thư mục feature là một Bounded Context đóng kín:
  - Sole Public API là file barrel `index.ts`.
  - **NGHIÊM CẤM** import trực tiếp giữa các thư mục feature (kể cả trong Touch Shell `/pos/touch/*`, việc gắn trang chỉ đi qua `React.lazy()` ở `router.tsx` / `route-prefetch.ts`).
  - Mọi thành phần chia sẻ đặt trong `packages/shared/` (`@fnb/shared`), `apps/web-app/src/components/`, `src/hooks/`, `src/lib/` hoặc `src/utils/`.

---

### INVARIANT 2: ĐƠN MANG VỀ (TAKEAWAY VS DINE-IN ENFORCEMENT)
- **Đặc tả:** Được enforce bởi CHECK Constraint `chk_order_type_target` trong PostgreSQL:
  ```sql
  ALTER TABLE orders ADD CONSTRAINT chk_order_type_target CHECK (
    (order_type = 'DINE_IN' AND table_id IS NOT NULL AND takeaway_number IS NULL) OR
    (order_type = 'TAKEAWAY' AND table_id IS NULL AND takeaway_number IS NOT NULL)
  );
  ```
- Bảng `dining_tables` **CHỈ** lưu các bàn ăn vật lý (`Bàn 01`..`Bàn N`), **CẤM** tạo bản ghi bàn `"Mang về"` trong `dining_tables`.
- `takeaway_number` tự tăng từ `1` và reset mỗi ngày mới theo giờ Việt Nam (`+07:00`).

---

### INVARIANT 3: DELTA SPLIT TRẠM BẾP (IN TÁCH BẾP MÓN MỚI)
- **Đặc tả:** `POST /api/v1/pos/orders/:id/split-kitchen`:
  1. **CHỈ** lọc `order_items` có `kitchen_status = 'NEW'`.
  2. Món `station = 'COMBO'` bắt buộc phân rã qua `combo_items` về đúng trạm vật lý (`BEP_NAU`, `BEP_CHIEN`, `PHA_CHE`, `BEP_*`) — **CẤM** gửi chữ `COMBO` xuống bếp.
  3. Nâng `order.status` từ `'PENDING'` → `'SERVING'` (và `dining_tables.status` → `'OCCUPIED'`) nếu là đơn QR mới, chuyển món sang `'PRINTED'` và gán `batch_no = MAX(batch_no) + 1`.
  4. Khi không có món `'NEW'`, trả về **HTTP 200 OK idempotent** (`{ tickets: [] }`). **CẤM** in lại món đã `PRINTED` qua endpoint này (việc in lại chủ động đi qua endpoint riêng `POST /pos/orders/:id/reprint-kitchen`).

---

### INVARIANT 4: TÁCH BẠCH TẠM TÍNH VÀ THANH TOÁN (BILLING FLOW INTEGRITY)
- **Nút "In tạm tính" (`provisional-bill`, `split-provisional-bill`):**
  - Giữ nguyên `order.status = 'SERVING'` và `dining_tables.status = 'OCCUPIED'`.
  - Xoay vòng mã QR thanh toán (`payment_accounts`) và sinh mã VietQR động.
  - **CẤM TUYỆT ĐỐI** chuyển trạng thái sang `'PAID'`.
- **Nút "Thanh toán" (`checkout`, `split-checkout`):**
  - Bắt buộc xác nhận 2 bước (`CASH` / `TRANSFER` / `SPLIT`), kiểm tra `chk_order_payment_amounts`.
  - Chuyển sang `'PAID'`, ghi `paid_at = NOW()`, cho phần đã thu. Khi thu trọn đơn đang ngồi, chọn giữ bàn sẽ đặt `HOLDING`, giữ `OCCUPIED` và không đôn đơn chờ. Nếu trả bàn, đôn đơn chờ hoặc chuyển bàn về `AVAILABLE` khi không còn đơn chờ.

---

### INVARIANT 5: KHOÁ DÒNG CHO TABLE ACTIONS & ORDER MUTATIONS (CONCURRENCY CONTROL)
- **Đặc tả:** Mọi thao tác `MOVE` / `MERGE` / `SWAP` / `TO_TAKEAWAY` / `SPLIT_TO_TABLE`, `split-kitchen`, `checkout`, `split-checkout` **BẮT BUỘC** bọc trong `prisma.$transaction()` dùng `SELECT ... FOR UPDATE`. Bàn giữ (`PAID + HOLDING`) cho phép `MOVE`/`SWAP` (kèm đơn liên kết nếu có, giữ nguyên `paidAt`); cấm `MERGE`/`TO_TAKEAWAY`/`SPLIT_TO_TABLE` (`409 POS_TABLE_HOLD_ACTION_NOT_ALLOWED`). `SPLIT_TO_TABLE` yêu cầu đơn `DINE_IN SEATED` đang mở, `>= 2` phần món active, không giảm giá (`409 POS_DISCOUNT_MUST_BE_REMOVED_BEFORE_SPLIT_TABLE`), bàn đích `AVAILABLE` không có `HOLDING`/`QUEUED`, và chặn tách 100% (`422 VALIDATION_FAILED`).
- **Thứ tự khoá chống AB-BA Deadlock:** **ALWAYS** khoá bảng `orders` (`ORDER BY id ASC FOR UPDATE`) trước, sau đó mới khoá bảng `dining_tables` (`ORDER BY id ASC FOR UPDATE`).
- **CẤM** gọi API bên ngoài (VietQR, Web Push HTTP, LAN printer TCP) trong lúc đang giữ khoá DB.

---

### INVARIANT 6: CÔNG THỨC KẾT CA DÒNG TIỀN (CASHFLOW SETTLEMENT)
- **Đặc tả:**
  ```sql
  expected_cash_in_drawer = opening_budget
    + SUM(CASE WHEN payment_method = 'CASH'  THEN total_amount
               WHEN payment_method = 'SPLIT' THEN cash_amount
               ELSE 0 END
          WHERE status = 'PAID' AND payment_method IN ('CASH', 'SPLIT'))
    - SUM(total_cost WHERE payment_source = 'CASH_DRAWER' AND is_deleted = FALSE)

  discrepancy_amount = actual_counted_cash - expected_cash_in_drawer
  ```
- **QUY TẮC CẤM:**
  1. **FORBIDDEN** cộng doanh thu chuyển khoản (`TRANSFER` hoặc `transfer_amount` của đơn `SPLIT`) vào `expected_cash_in_drawer`.
  2. **FORBIDDEN** cộng hoá đơn đã huỷ (`VOIDED`) hoặc trừ phiếu nhập hàng `EXTERNAL` / đã xoá mềm (`is_deleted = TRUE`).

---

### INVARIANT 7: MASTER DATA CHUẨN HOÁ CHUỖI (DATA NORMALIZATION)
- `MdmService.findOrCreate()` luôn thực hiện: `trim()` → Title Case → bỏ dấu tiếng Việt + `đ/Đ -> d` + lowercase (`normalized_name`) → đối chiếu `UNIQUE(category, normalized_name)` trước khi INSERT.
- Hàm PostgreSQL `f_search_norm()` (dùng `unaccent`, gộp `y -> i`) chỉ phục vụ tìm kiếm mờ, không thay thế cột `normalized_name`.

---

### INVARIANT 8: PHÂN ĐỊNH MÃ LỖI RBAC 401 VS 403 & MỞ MDM LOOKUP
- **`401 Unauthorized`:** Thiếu token, token hỏng/hết hạn, sai mật khẩu, hoặc phiên single-session bị thu hồi (`AUTH_SESSION_REVOKED`). **CẤM** trả `403`.
- **`403 Forbidden`:** Đã xác thực hợp lệ nhưng thiếu quyền hoặc không phải Super Admin. **CẤM** trả `401`.
- **`GET /api/v1/mdm/lookup`:** Mở cho mọi tài khoản đã đăng nhập (`JwtAuthGuard`), không đòi quyền `mdm:*`.

---

### INVARIANT 9: GIỮ NGUYÊN CẤU HÌNH GIAO DIỆN KHI ĐĂNG XUẤT
- Khi bấm Đăng xuất: gọi `queryClient.clear()`, xoá Access/Refresh Token và Auth State.
- **CẤM** xoá `ui_preferences` (`theme`, `sidebarWidth`, `columnWidths`, `displayScale`, `navOrder`, `navGroupOrder`, `sidebarCollapsed`, `voiceAlertEnabled`) khỏi `localStorage` và `users.ui_preferences` trên DB.
- Khi tài khoản cập nhật thiết lập cá nhân, đồng bộ sang các thiết bị khác qua sự kiện `account:preferences_updated` (và có nút Reset cài đặt cá nhân chủ động trong `/profile`).

---

### INVARIANT 10: KIỂU TIỀN TỆ BẮT BUỘC `NUMERIC(12, 2)` / `Decimal`
- 100% cột tiền tệ trên `products`, `modifiers`, `orders` (`cash_amount`, `transfer_amount`, `subtotal_amount`, `discount_amount`, `total_amount`), `order_items`, `payment_accounts`, `discounts`, `inventory_imports`, `cash_drawer_settlements` dùng `NUMERIC(12, 2)` / `@db.Decimal(12, 2)`. **CẤM** dùng `FLOAT`, `DOUBLE`, `REAL`, hoặc `INT`.

---

## PHẦN 2: MINH HOẠ KỊCH BẢN KẾT CA HỖN HỢP (CASH + TRANSFER + SPLIT)

### Dữ liệu Đầu vào trong Ca
1. **Ngân sách đầu ca (`opening_budget`):** `1.000.000 đ`
2. **Doanh thu bán hàng (`status = 'PAID'`):**
   - Đơn `HD001`: `150.000 đ` (`CASH`) → Tiền mặt `+150.000 đ`
   - Đơn `HD002`: `220.000 đ` (`TRANSFER`) → Ngân hàng `+220.000 đ` (không cộng két)
   - Đơn `HD003`: `300.000 đ` (`SPLIT`: `cash_amount = 100.000 đ`, `transfer_amount = 200.000 đ`) → Tiền mặt `+100.000 đ`, Ngân hàng `+200.000 đ`
   - Đơn `HD004`: `105.000 đ` (`CASH`) → Tiền mặt `+105.000 đ`
   - Đơn `HD005`: `180.000 đ` (`VOIDED`) → Bị loại trừ hoàn toàn (`0 đ`)
   - *Tổng thu tiền mặt vào két:* `150.000 + 100.000 + 105.000 = 355.000 đ`
   - *Tổng thu chuyển khoản đối soát ngân hàng:* `220.000 + 200.000 = 420.000 đ`
3. **Chi nhập hàng trong ca (Module Nhập hàng):**
   - Phiếu 1: Mua đá bi & rau nấm: `120.000 đ` (`CASH_DRAWER`) → Trừ két `-120.000 đ`
   - Phiếu 2: Nhập mì Koreno: `570.000 đ` (`EXTERNAL`) → Không trừ két (`0 đ`)
4. **Tiền thực đếm (`actual_counted_cash` từ lưới 9 mệnh giá):** `1.235.000 đ`

### Kết quả Chuẩn
$$\text{expected\_cash\_in\_drawer} = 1.000.000 + 355.000 - 120.000 = 1.235.000\text{ đ}$$
$$\text{discrepancy\_amount} = 1.235.000 - 1.235.000 = 0\text{ đ} \implies \text{status} = \text{'MATCHED'}$$
$$\text{cashRetainedInDrawer} = 1.000.000\text{ đ}, \quad \text{cashToHandOver} = 235.000\text{ đ}$$

---

## PHẦN 3: DANH MỤC TÌNH HUỐNG BIÊN TOÀN DIỆN (DETAILED EDGE CASES CATALOG)

### 3.1. Nhóm POS, Đặt món QR & Tách Bếp

#### `EC-POS-01`: Khách quét QR ở Bàn 01, dọn sang Bàn 07 hoặc gộp sang bàn khác
- Mỗi URL `/q/:token` gắn chặt 1-1 với đúng bàn vật lý đó (phiên `DINE_IN` dùng `sessionStorage` theo tab kèm con trỏ HMAC `activeOrderId + guestSessionToken` có TTL 4 giờ trong `localStorage` để phục hồi ngay cả khi khách xoá tác vụ nền mở lại link cũ, và tự xoá khi đã chuyển hướng hoặc đơn `PAID`/`VOIDED`).
- Khi thu ngân `MOVE`/`MERGE`/`SWAP`/`TO_TAKEAWAY` (hoặc đưa đơn `TAKEAWAY` vào bàn):
  - Tab khách đang mở nhận WebSocket `order:session_redirected` kèm `targetQrToken` + `guestSessionToken` đã ký HMAC → tự động điều hướng trình duyệt (`replace: true`) sang URL QR đích, mang theo giỏ nháp sang key mới và xoá sạch phiên ở bàn nguồn.
  - Nếu tab cũ bị tắt màn hình hoặc khách xoá tác vụ nền rồi mở lại link cũ (trong vòng 4 giờ TTL), trang gửi `activeOrderId` + `guestSessionToken` (ký theo `orderId + tableId + qrRevision`), `GET /api/v1/public/menu` trả trường `redirect` tới đúng URL đích (kể cả qua nhiều chặng `MOVE` → `MERGE`) thay vì hiển thị đơn của bàn khác dưới URL bàn cũ; mọi máy khách mới chưa có con trỏ phiên cũ luôn thấy đúng trạng thái hiện tại của bàn.
  - Nếu khách bấm Gửi món đúng tích tắc bàn vừa chuyển/gộp, `POST /api/v1/public/orders/qr` trả `409 Conflict` (`QR_SESSION_REDIRECTED`) kèm thông tin redirect để frontend giữ nguyên giỏ nháp, chuyển sang URL mới và nhắc khách bấm Gửi lại xác nhận.

#### `EC-POS-02`: Bàn đích khi `MOVE` đang có khách (`OCCUPIED`)
- Backend kiểm tra trong `$transaction` và trả `409 Conflict` (`POS_TABLE_NOT_AVAILABLE`), rollback toàn bộ giao dịch.

#### `EC-POS-03`: Chuyển đổi 2 chiều giữa Đơn Mang về (`TAKEAWAY`) và Đơn Tại bàn (`DINE_IN`)
- **`MOVE` (Mang về → Bàn trống):** Đổi `order_type = 'DINE_IN'`, gắn `table_id`, `takeaway_number = NULL`, giữ nguyên/reset các món đã mang về thành `is_takeaway = FALSE` (để phiếu bếp/hoá đơn đồng bộ tại bàn).
- **`MERGE` (Mang về hoặc Tại bàn → Bàn đang ăn / `PENDING`):** Chấp nhận bàn đích `OCCUPIED` hoặc `PENDING` (tự duyệt thành `OCCUPIED`/`SERVING`); chặn cứng bàn đích có `heldPaidOrder` (`409 POS_TABLE_HOLD_ACTION_NOT_ALLOWED`) hoặc `hasDiscountedSplit` (`409 POS_DISCOUNT_LOCKED_AFTER_SPLIT`, kiểm tra cả snapshot lẫn đơn con `PAID` qua JSONB `splitRootOrderId`). Món `PRINTED`/`CANCELLED` giữ nguyên `kitchen_status`/`batch_no`/`item_source`; món `NEW` đặt `item_source = 'POS_COUNTER'` (chống `QrAutoCancelService` xoá nhầm), `batch_no = 1` nếu chưa có món `PRINTED`/`CANCELLED` (ngược lại `Math.max(2, maxExistingBatch + 1)`), nối `source.note`, huỷ hiệu lực tạm tính bàn đích (`provisionalInvalidated: true`), ghi `mergedNewItemIds` vào `table_transfer_logs` để `split-kitchen`/`reprint-kitchen` chỉ in `[GHI CHÚ GỘP BÀN: ...]` đúng lượt chứa món gộp, và trả `targetOrderId` trong response. Nếu bàn nguồn có `TAKEAWAY`, reset `is_takeaway = FALSE`; nếu nguồn giải phóng `heldPaidOrder`, phát `order:status_updated { status: 'PAID', tableHoldStatus: 'RELEASED' }` sau commit. Đóng đơn nguồn `status = 'MERGED'`. Áp dụng đồng nhất cho `merge-into-table`.
- **`TO_TAKEAWAY` (Tại bàn → Mang về):** Đôn đơn chờ hoặc giải phóng bàn nguồn nếu không có đơn chờ, đổi `order_type = 'TAKEAWAY'`, cấp `takeaway_number`, reset `is_takeaway = FALSE`.
- **Cấm `SWAP` với đơn `TAKEAWAY`:** Đơn đang mở với bàn đích tồn tại trả `409 POS_TAKEAWAY_CANNOT_SWAP`. Gán vào bàn trống qua `MOVE` hoặc gộp vào bàn đang phục vụ qua `MERGE`.
- **`SPLIT_TO_TABLE`** chỉ tách một phần món sang bàn trống không có đơn chờ hoặc giữ bàn. Đơn tại bàn phải còn món sau khi tách và phải gỡ giảm giá trước khi tách. Đơn đích độc lập, món đã in vẫn giữ `PRINTED`.

#### `EC-POS-04`: Chuyển/Gộp bàn khi đơn ĐÃ CÓ món gửi bếp (`kitchen_status = 'PRINTED'`)
- Trả cờ `requireKitchenNoticePrint = true` cùng `kitchenTransferSlip` để tự động in phiếu `THÔNG BÁO ĐỔI BÀN` xuống các trạm bếp bị ảnh hưởng.

#### `EC-POS-05`: Thu ngân Double-Click liên tiếp vào nút "Tách đơn"
- Frontend disable nút khi `isPending = true`; Backend khoá dòng `FOR UPDATE`, request thứ 2+ thấy 0 món `NEW` và trả HTTP `200 OK` idempotent `{ tickets: [] }`.

#### `EC-POS-06`: Huỷ/Sửa món TRƯỚC vs SAU khi bấm "Tách đơn"
- **Nhánh A (`NEW`):** Hard delete hoặc sửa trực tiếp trong DB, không in phiếu báo bếp.
- **Nhánh B (`PRINTED`):** Chuyển sang `CANCELLED`, tính lại tổng tiền (và giảm giá nếu có), tự động in `PHIẾU BÁO HUỶ MÓN` xuống trạm bếp tương ứng.

#### `EC-POS-07`: Bảo mật QR (Wi-Fi/GPS), QR Auto-Cancel & Chống phát lại Web Push cũ khi tỉnh giấc
- **Wi-Fi / GPS Lock:** `QrSecurityService` xác thực IP mạng quán và/hoặc khoảng cách GPS trước khi cho xem menu hoặc gửi đơn QR.
- **QR Auto-Cancel:** `QrAutoCancelService` định kỳ quét (mỗi 10s) để đẩy nhắc quá hạn và tự động huỷ đơn QR `PENDING` hoặc món QR add-on `NEW` quá thời gian cấu hình, phát `order:qr_auto_cancelled`.
- **Stale Push Prevention:** Khi điện thoại nhận Web Push trễ sau Android Doze / iOS Low Power, Service Worker (`sw.js`) gọi `GET /api/v1/public/orders/qr-pending-check` (chỉ trả `{ stillPending: boolean }`) để bỏ qua thông báo nếu thu ngân đã xử lý đơn.

#### `EC-POS-08`: Khách QR ghi đồ ăn gọi thêm tính tiền vào Ghi chú thay vì chọn Tuỳ chọn (`QrNoteGuard`)
- **Tầng 1 (Chặn & Chuyển đổi 1 chạm):** Khi khách chưa tích chọn tuỳ chọn trả phí (`extraPrice > 0`) nhưng viết yêu cầu thêm món/đổi size/`"bỏ ... vào tô"` vào `itemNote` (chi tiết món) hoặc `orderLevelNote` (cả `DINE_IN` lẫn `TAKEAWAY`, kể cả khi giỏ chỉ gồm món 0 modifier đi cùng topping bán rời qua `isStandaloneAddonMenuProduct`), UI hiển thị cảnh báo đồng bộ `0ms` và vô hiệu hoá nút gửi kèm chuyển đổi 1 chạm giữ nguyên các chỉ dẫn chế biến xung quanh (giữ lại cụm `"Lấy thêm ..."` khi chuyển từng món trong danh sách, ẩn nút gộp nếu xung đột radio `maxSelect = 1`, mở giỏ + tô sáng đúng dòng `{ itemIndex, modifierId }` kèm nút Sửa khi backend trả `HTTP 422 QR_NOTE_CONTAINS_PAID_MODIFIER`).
- **Ngoại lệ bắt buộc:** Ghi chú chế biến khi khách **đã tích chọn** topping tính phí (VD: *"Để riêng phần Nấm Kim Châm ra không bỏ chung tô mì"*), yêu cầu phủ định/miễn phí (*"Không hành lá"*, *"Ít cay"*, *"Ít đá"*), đồng âm tiếng Việt (*"Ít dầu mỡ"*, *"Đau bụng"* ≠ `Đậu`; *"Năm bát"* ≠ `Nấm`; *"bò"* ≠ `bỏ`), đổi vị ngang hàng (*"Đổi tôm sang mực"*), và ghi chú chế biến trên món không có nhóm `0đ` mặc định (như `Bánh Mì Chảo`: *"Pate chín kỹ"*) không chặn khách gửi đơn; đơn thu ngân tạo trên `/pos` và `/pos/touch` không bị chặn.
- **Tầng 2 & Cờ Thu ngân POS:** Khi khách đã chọn `x1` nhưng viết thêm phần (`"thêm 2 xúc xích"`), hiển thị gợi ý nhẹ nâng số lượng (ẩn nút tăng khi đã đạt trần `maxSelect`); các cụm mơ hồ hoặc ghi chú trên món không nhóm `0đ` (*"cho nhiều thịt bò"*, *"Pate chín kỹ"*) vẫn cho gửi nhưng gắn huy hiệu **Kiểm tra ghi chú** trên POS để thu ngân rà nhanh trước khi tách bếp. Cấu hình bật/tắt, chip gợi ý và từ đồng nghĩa tuỳ chỉnh lưu trong `StoreSettings.qr.noteGuard` (`master_data`), và toàn bộ 164 món menu seed được kiểm chứng qua `qr-note-guard-seed-corpus.spec.ts`.

#### `EC-POS-09`: Khách trước đang thanh toán tại quầy, khách sau ngồi vào bàn vừa trống và quét QR (`Table Turnover 2 Lớp`)
- **Bối cảnh:** Khách A ăn xong rời Bàn 10 ra quầy lễ tân chờ thanh toán (đơn A vẫn đang `SERVING` hoặc vừa in tạm tính). Khách B thấy Bàn 10 trống liền ngồi vào và quét lại mã QR tĩnh gắn trên Bàn 10 trước khi thu ngân kịp chốt `PAID` cho Khách A.
- **Lớp 1 — Chủ động chuyển bill sang khu `Chờ thanh toán tại quầy` (`tableSeatState = 'DETACHED'`):** Thu ngân bấm **Tạm tính & Chuyển bill ra quầy** (`POST /pos/orders/:id/provisional-bill` với `{ releaseTable: true }`) hoặc **Chuyển bill ra quầy (Trả bàn trống)** (`POST /pos/orders/:id/release-table`). Đơn A được tách khỏi mặt bằng bàn sang dải ghim `CounterSettlingStrip` (`DETACHED`, gắn mốc `table_released_at` để tô đậm quá hạn `>= 10` phút) và giữ đầy đủ nghiệp vụ thu tiền/tách bill/giảm giá/in/sửa món/`MOVE`/`TO_TAKEAWAY` nhưng **cấm** `MERGE`/`SWAP` (`409 POS_ORDER_NOT_ACTIVE`). Bàn 10 trở về `AVAILABLE` ngay lập tức (hoặc tự đôn đơn `QUEUED` đang chờ) để Khách B quét QR tạo đơn bình thường không thấy hoá đơn Khách A; thiết bị của Khách A tự khoá chỉ đọc (`QrDetachedCheckoutBanner`) và bị từ chối `409 POS_ORDER_DETACHED_FOR_CHECKOUT` nếu gửi gọi thêm. Khi đơn `DETACHED` kết thúc (`PAID`/`VOIDED`), hệ thống giữ nguyên bàn cho Khách B. Nếu chuyển nhầm, thu ngân dùng **Đưa lại vào bàn** (`POST /pos/orders/:id/restore-table`) để gán lại bàn cũ hoặc chọn một bàn `AVAILABLE` khác khi bàn cũ đã có Khách B.
- **Lớp 2 — Hàng chờ duyên dáng khi thu ngân chưa kịp chuyển bill (`tableSeatState = 'QUEUED'`):** Khi Khách B quét QR vào bàn vẫn còn đơn `SEATED`, `GET /api/v1/public/menu` ẩn toàn bộ `activeOrder` để bảo mật hoá đơn Khách A; chỉ hiện dải opt-in *"Bạn đã đặt món tại bàn này trước đó phải không?"* với nút *"Xem món đã gọi"* (`joinCurrentOrder=1`, mở `QrPlacedOrdersSheet` ở chế độ xem trước chưa gắn phiên cho tới khi khách xác nhận *"Đúng, đây là đơn nhóm tôi"*) khi bàn chưa in tạm tính (`!provisionalPrinted`) và chưa có hàng chờ. Khi bấm gửi món trước khi tạm tính, `QrOccupiedTableChoiceSheet` đặt *"Nhóm tôi đã gọi món trước đó"* (`JOIN_CURRENT`) lên đầu và *"Tôi là khách mới tại {tableName}"* (`NEW_GUEST` → tạo đơn `PENDING` trạng thái `QUEUED`, tối đa 1 đơn `QUEUED`/bàn qua `idx_one_queued_order_per_table`; nếu vượt giới hạn trả `409 POS_TABLE_QUEUED_ORDER_EXISTS`) xuống dưới, kèm hộp thoại xác nhận 2 bước (`qr-occupied-confirm-dialog`) chống bấm nhầm; nếu bàn đã in tạm tính (`provisional_printed_at != NULL`), opt-in bị ẩn hoàn toàn và đơn mới tự động xếp `NEW_GUEST` vào hàng chờ. Trên POS, bàn hiện huy hiệu `Khách mới (+1)` + `TableDualOrderPopover`; khi thu ngân duyệt/tách bếp đơn `QUEUED` lúc bàn vẫn còn đơn `SEATED`, hệ thống bắt buộc xác nhận `QueuedOrderConfirmDialog` (`{ releaseCurrentTableOrder: true }`, không có cờ trả `409 POS_TABLE_ACTIVE_ORDER_CONFIRM_RELEASE`) để đồng thời chuyển Khách A sang `DETACHED` và gán Khách B vào bàn, hoặc gộp nhầm 1 chạm qua **Gộp vào đơn bàn** (`POST /pos/orders/:id/merge-into-table`).
- **Chống bỏ quên cuối ca (`/cashflow`):** `GET /api/v1/cashflow/preview` luôn trả `counterSettlingSummary` ngay cả khi đang bật `blindMode = true` và khoá nút kết ca cho đến khi thu ngân tích xác nhận hoặc quay về POS xử lý; các đơn `DETACHED` chưa thu tuyệt đối không cộng vào `expected_cash_in_drawer` (Hard Invariant 6).

#### `EC-POS-10`: Chặn tách đơn khi chỉ có `<= 1` phần món active & Tuỳ biến Thanh đáy POS Cảm ứng
- **Chặn tách hoá đơn chỉ 1 phần món (`canSplitOrderItems` / `countActiveOrderUnits` trong `@fnb/shared`):** Đếm tổng `quantity` của các `order_items` có `kitchen_status != 'CANCELLED'`. Đơn có 1 dòng SL=1 (hoặc chỉ còn 1 phần active sau khi huỷ bớt món `PRINTED`) **KHÔNG** thể tách đơn: UI ở `/pos` (`LiveInvoicePanel`) mở/chạy thẳng `Tạm tính` hoặc `Thanh toán` (riêng `In tạm tính` trên bàn `SEATED` vẫn giữ chọn *Tất cả* vs *Tạm tính & Chuyển bill ra quầy*), `/pos/touch` (`TouchActionSheet`) hiển thị gợi ý chỉ tách được khi có từ 2 phần trở lên, và Backend (`split-provisional-bill` / `split-checkout`) chặn cứng bằng **`HTTP 409 POS_SPLIT_REQUIRES_MULTIPLE_ITEMS`**. Ngược lại, đơn có **1 dòng với `quantity >= 2`** (VD: 2 tô cùng cấu hình) vẫn tách bình thường.
- **Thanh điều hướng đáy linh hoạt (`StoreSettings.touchBottomNav`):** Cố định duy nhất vị trí `#1` **Bán hàng (`/pos/touch`)**; các nút phụ (`0..5` nút, tối đa 6 nút tổng) chọn từ 12 màn Touch Shell được `sanitizeTouchBottomNav` làm sạch (khử trùng, ép giới hạn 5, nhãn tối đa 20 ký tự), lọc theo quyền RBAC của phiên đăng nhập, và lưu vào Cài đặt Cửa hàng kèm ghi nhật ký kiểm toán (`diffStoreSettings`).

#### `EC-POS-11`: Khung thời gian tự gộp đơn nhóm QR (`groupJoinWindowMinutes`) & Idempotency `clientSubmissionId` (Story 24)
- **Mục tiêu:** Tránh tình trạng nhóm bạn đi chung cùng quét mã QR tĩnh trên bàn trong ít phút đầu nhưng người B gửi sau bị bung bảng hỏi *"Tôi là khách mới"* rồi bấm nhầm tách làm 2 đơn tách biệt trên POS.
- **Quy tắc thời gian & điều kiện biên:** Lấy `groupJoinWindowMinutes` trong `StoreSettings.qr` (`0..60`, mặc định `15` phút; đặt `0` để tắt). Thời điểm mốc `createdAt` tính từ **đơn `SEATED` đầu tiên** hiện tại trên bàn (bất kể tạo từ `QR_CODE` hay `POS`). Trong khung thời gian hợp lệ (`now <= createdAt + groupJoinWindowMinutes * 60s`), nếu bàn chưa in tạm tính (`provisional_printed_at IS NULL`), chưa có đơn `QUEUED`, và chưa ở trạng thái `HOLDING`:
  - `GET /api/v1/public/menu` trả về `groupJoinWindowEndsAt` và gợi ý bảo mật tối giản `activeOrderHint: { createdAt, itemCount }` (không lộ tên món, tổng tiền hay `guestSessionToken` cho máy lạ) để hiển thị banner *"Bàn đang có đơn gửi lúc HH:mm — món bạn chọn sẽ gộp chung"*.
  - Khách B gửi `POST /api/v1/public/orders/qr` không truyền `guestIntent` (hoặc `AUTO`) sẽ tự động gộp vào đơn mở của bàn (`autoJoined: true`, trả kèm `joinedOrderCreatedAt` và `guestSessionToken`). Chỉ khi khách chủ động gửi `guestIntent = 'NEW_GUEST'` mới tách vào hàng chờ `QUEUED`. Hết khung thời gian, cơ chế `EC-POS-09` (Lớp 2) quay lại hoạt động với `activeOrderHint` trong bảng lựa chọn.
- **Chống gửi trùng khi rớt mạng / reload (`clientSubmissionId`):** `order_items.client_submission_id UUID NULL` (kèm partial unique/index `idx_order_items_client_submission_id`) lưu mã gửi sinh một lần trên giỏ nháp cho tới khi thành công hoặc đổi giỏ. Nếu request lặp lại dưới khoá bàn với cùng `(tableId, orderType, cartHash)`, server trả lại nguyên kết quả trước (`idempotentReplay: true`) và **không** phát trùng Socket/Push/phiếu bếp; nếu sai khác bàn hoặc món → `409 QR_SUBMISSION_CONFLICT`.

#### `EC-POS-12`: Thanh toán trước & Giữ bàn Tại bàn (`table_hold_status = 'HOLDING'`, Story 25)
- **Mục tiêu:** Cho phép khách ăn tại bàn (`DINE_IN` `SEATED`) thanh toán trước để ghi nhận doanh thu/kết ca ngay lập tức (`PAID`, Hard Invariant 6) khi vẫn còn người nhà/khách ngồi lại ở bàn, đồng thời nhận diện đúng lượt gọi thêm sau đó là hoá đơn mới tách biệt khỏi hoá đơn đã trả.
- **Check-out giữ bàn (`holdTableAfterPayment`):** Thu ngân chọn giữa **"Khách đã rời bàn"** (mặc định `false`, giải phóng bàn) và **"Còn khách ngồi lại — giữ bàn"** (`true`) trên hộp thoại thanh toán hoặc tách thanh toán toàn bộ phần món (`isFullCheckout = true`; bị `422` nếu gọi cho `TAKEAWAY`, `DETACHED`, `QUEUED`, hoặc tách một phần). Khi đơn còn món `NEW`, hộp thoại tự tích sẵn tự tách & in phiếu bếp trước khi in hoá đơn thanh toán. Sau checkout: `orders.status = 'PAID'`, `orders.table_hold_status = 'HOLDING'` (ràng buộc `chk_order_table_hold` và tối đa 1 đơn giữ/bàn qua `idx_one_holding_order_per_table`), `dining_tables.status = 'OCCUPIED'`, `active_order_id = NULL` (không tự đôn đơn `QUEUED`), phát `order:status_updated` + `table:availability_changed (HELD_AFTER_PAID)`.
- **Gọi thêm liên kết & Khách lạ trên bàn giữ:** Thiết bị giữ token đơn đã trả tiếp tục thấy phiếu cũ ở chế độ chỉ đọc kèm banner giữ bàn; nếu gọi thêm món mới, server tự tạo một đơn liên kết mới (`SEATED PENDING`, POS hiển thị badge *"Đã TT trước ... đ"* và giữ nguyên không trừ trùng mã giảm giá đã dùng trên đơn giữ); các lượt gọi thêm tiếp theo gắn vào đơn liên kết đó. Thiết bị lạ quét QR thấy `isHeldAfterPayment = true` và bắt buộc chọn `"Tôi đi cùng bàn đã thanh toán"` (`JOIN_CURRENT` → tạo/nhập vào đơn liên kết) hoặc `"Tôi là khách mới"` (`NEW_GUEST` → `QUEUED`, thiếu intent → `409 QR_TABLE_OCCUPIED_MODE_REQUIRED`).
- **Giải phóng giữ bàn, Hoàn tác 8s, Guards & Rollover `+07:00`:**
  - Khi chuyển hoặc hoán đổi đơn liên kết bằng `MOVE` hoặc `SWAP`, hóa đơn giữ đi cùng đơn liên kết trong một giao dịch, vẫn `HOLDING` và giữ nguyên `paidAt`. Khi thanh toán mặc định hoặc chuyển chính đơn liên kết sang `TO_TAKEAWAY`, hóa đơn giữ chuyển `RELEASED`. Không được thao tác `TO_TAKEAWAY` trực tiếp trên hóa đơn giữ. Nếu bàn đang `HOLDING` ≥ `45` phút, thẻ bàn đổi cảnh báo màu hổ phách (`Giữ bàn XXp`).
  - Thu ngân có thể bấm `"Khách đã rời bàn"` (`POST /pos/orders/:id/table-hold/release` → chuyển `RELEASED`, đôn đơn `QUEUED` nếu có hoặc về `AVAILABLE`), kèm **Hoàn tác trong 8 giây** (`POST /pos/orders/:id/table-hold/undo`, quá 8 giây hoặc bàn đã có khách mới → `409 POS_TABLE_HOLD_UNDO_EXPIRED`).
  - Mọi thao tác mở đơn tại quầy/duyệt đơn `QUEUED` hoặc tách bếp trên bàn đang giữ (chưa có đơn liên kết) đều chặn `409 POS_TABLE_HELD_CONFIRM_RELEASE` cho tới khi xác nhận `{ releaseHeldTable: true }`; huỷ hoá đơn `PAID + HOLDING` (`/invoices/:id/void`) đưa `table_hold_status` về `'NONE'` và giải phóng bàn; cuối ngày `+07:00`, cron `QrAutoCancelService.releaseExpiredTableHolds` tự giải phóng các bàn giữ qua ngày.

---

### 3.2. Nhóm Hoá đơn, Giảm giá, Mã QR Thanh toán & Dòng tiền

#### `EC-FIN-01`: Huỷ hoá đơn đã thanh toán (`status = 'PAID'` → `'VOIDED'`)
- Bắt buộc quyền `invoices:void` và `voidReason` ≥ 10 ký tự; khoá `orders` (`id` và `splitRootOrderId` tăng dần qua `RetryWithLockedOrders` nếu là hoá đơn tách) → `discounts`, chỉ hoàn trả `used_count` mã giảm giá khi huỷ hoá đơn `PAID` hưởng mã cuối cùng còn lại trong cụm (và mở khoá lại `splitConsumedUsage` nếu đơn gốc vẫn `SERVING`), tự động loại trừ khỏi doanh thu Kết ca (kèm gọi `recalculateSettledCashflowsForTimestamp` đồng bộ lại các phiên đã kết ca trước đó qua `syncedSettlementIds`) và hạn mức Mã QR.

#### `EC-FIN-02`: Thanh toán Hỗn hợp (`SPLIT`)
- Ràng buộc cứng `chk_order_payment_amounts`: `cash_amount > 0`, `transfer_amount > 0`, `cash_amount + transfer_amount = total_amount`. Kết ca chỉ cộng `cash_amount` vào tiền mặt két.

#### `EC-FIN-03`: Thừa (`SURPLUS`) / Thiếu (`SHORTAGE`) tiền két khi Kết ca & Bù chênh lệch
- Khi `discrepancy_amount ≠ 0`, ràng buộc DB `chk_settlement_note_required` bắt buộc có ghi chú giải trình. Quản lý/thu ngân có quyền `cashflow:compensate` có thể thực hiện bù chênh lệch (`POST /cashflow/settlements/:id/compensate`) kèm lý do tối thiểu 3 ký tự.

#### `EC-FIN-04`: Xoay vòng Mã QR Thanh toán khi tất cả đều vượt hạn mức & Khoá sửa tài khoản đã dùng
- Nếu tất cả `payment_accounts` đang bật đều vượt hạn mức, fallback về mã có `priority` cao nhất kèm cảnh báo `qrOverLimit = true` và ghi `AuditLog` (không chặn bán hàng). Nếu không có mã nào đang bật → `409 PAYMENT_QR_NOT_CONFIGURED`.
- Mã QR đã gắn với ít nhất 1 hoá đơn bị khoá sửa `bankCode`/`accountNo` (`409 PAYMENT_QR_LOCKED_FIELD`) và cấm xoá (`409 PAYMENT_QR_IN_USE`).

#### `EC-FIN-05`: Chỉnh sửa PTTT Hoá đơn 2 bước & Blind Mode Kết ca
- Nhân viên chỉ có `invoices:update` (không có `invoices:approve`) khi sửa PTTT hoá đơn `PAID` chỉ ghi nhận vào `pending_payment_edit` chờ quản lý duyệt/từ chối (`POST /invoices/:id/payment-method/review`).
- `GET /api/v1/cashflow/preview` bật `blindMode = true` (trả `null` cho số lý thuyết) với mọi tài khoản không phải `isSuperAdmin`.

#### `EC-FIN-06`: Giảm giá Mã vs Giảm tay, Tính lại khi thay đổi món & Tách đơn có giảm giá
- Mọi đơn hàng thoả mãn `chk_order_discount_amounts`: `discount_amount >= 0`, `discount_amount <= subtotal_amount`, `total_amount = subtotal_amount - discount_amount`.
- Khi thêm/bớt/huỷ món trên đơn đang áp mã giảm giá, hệ thống tự động tính lại `discount_amount` (hoặc cảnh báo `NOT_APPLICABLE` / `MIN_ORDER_NOT_MET`). Giảm tay `MANUAL` bắt buộc quyền riêng `pos:manualDiscount`.
- Khi tách tạm tính (`split-provisional-bill`) hoặc tách thanh toán (`split-checkout`) trên đơn đang áp dụng giảm giá, `calculateSplitOrderDiscount` kế thừa `discount_snapshot` để giảm giá luôn cho các món tách (phân bổ theo suất / `%` không trần, hoặc chia tỷ lệ & trừ dần `remainingFixedAmount` / `remainingMaxDiscountAmount` đối với `FIXED/ORDER` & `%` có trần), bảo toàn điều kiện `minOrderAmount` qua `splitCommittedEligibleSubtotal`, chỉ trừ đúng 1 lượt `used_count` cho cả cụm đơn, và khoá đổi sang ưu đãi khác sau khi đã tách thanh toán có giảm giá (`409 POS_DISCOUNT_LOCKED_AFTER_SPLIT`) nhưng vẫn cho phép gỡ giảm giá phần còn lại.

---

#### Tạm tính tách đơn thay đổi trước khi thu tiền

Phiếu tách gắn lựa chọn món, snapshot, số tiền chuyển khoản và người nhận. Nếu khi chốt có thay đổi ảnh hưởng phiếu, POS trả `409 POS_SPLIT_QUOTE_CHANGED`. Thu ngân đối chiếu phiếu và khoản khách đã chuyển trước khi xác nhận lại. [Quy tắc POS](../../.agents/rules/02-pos-kitchen-and-cashflow-logic.md)

#### Mở két sau khi đã thu tiền

Yêu cầu mở két theo thanh toán dùng grant một lần của hoá đơn, gắn với phiên thu ngân. Service kiểm trạng thái PAID, phần tiền mặt dương, hạn và thời điểm đã dùng trước khi gửi lệnh. Với hai lần chạm liên tiếp, lần sau không thể nhận lại grant đã tiêu thụ. [CashDrawerService](../../apps/api-server/src/modules/pos/cash-drawer.service.ts)

### 3.3. Nhóm Nhân sự, Lịch làm việc & Bảng lương

#### `EC-HR-01`: Xung đột trùng tên viết tắt (`short_name`)
- Tự động đổi từ `V.Anh` sang `N.V.Anh (#12)` và `T.V.Anh (#15)` để phân biệt rõ trên ma trận bảng công.

#### `EC-HR-02`: Nhân viên bị ngưng hoạt động (`is_deleted = true`) giữa tuần làm việc
- Lịch tuần và bảng lương vẫn truy vấn được bản ghi nhân sự đã nghỉ, hiển thị trạng thái xám mờ `(Đã nghỉ)` không gây crash.

#### `EC-HR-03`: Quên bấm "Lưu" trên Ma trận Lịch làm việc
- Bảo vệ 2 lớp (`beforeunload` + React Router Navigation Blocker) bật modal xác nhận trước khi rời trang.

---

### 3.4. Nhóm Xác thực, Giao diện & Trải nghiệm

#### `EC-AUTH-01`: Đăng nhập đè phiên đang online (Single-Session Conflict) & Đá phiên từ xa
- Nếu tài khoản đang có kết nối socket online trên thiết bị khác và đăng nhập mới không truyền `force: true` → trả `409 AUTH_SESSION_CONFLICT_ONLINE`.
- Khi xác nhận `force: true` hoặc Super Admin gọi `POST /users/:id/revoke-session` → cập nhật `active_session_id` + `last_revoked_notice`, phát `session:revoked` buộc phiên cũ đăng xuất tức thì và hiển thị rõ lý do.

#### `EC-UI-01`: Đăng xuất sạch trên Máy Quầy dùng chung (Hard Invariant 9)
- Gọi `queryClient.clear()`, xoá token/auth state, nhưng giữ nguyên `ui_preferences` trong `localStorage` và DB.

#### `EC-UI-02`: Command Palette (`Ctrl + K`) & Touch Hub lọc tuyệt đối theo RBAC
- Mọi mục điều hướng trong Sidebar, Command Palette và Touch Hub (`/pos/touch/hub`) chỉ hiển thị các màn hình tài khoản có quyền `view === true` (hoặc `isSuperAdmin`).

---

## PHẦN 4: MA TRẬN TRUY VẾT PHÂN HỆ ĐẾN 10 INVARIANTS (TRACEABILITY MATRIX)

| Phân hệ | Inv 1 (Cô lập) | Inv 2 (Takeaway) | Inv 3 (Delta Split) | Inv 4 (Tạm tính) | Inv 5 (Khoá dòng) | Inv 6 (Kết ca) | Inv 7 (MDM) | Inv 8 (401/403) | Inv 9 (UI Prefs) | Inv 10 (Numeric) |
|:---|:---:|:---:|:---:|:---:|:---:|:---:|:---:|:---:|:---:|:---:|
| **Dashboard (`/dashboard`)** | ✅ | ✅ | — | — | — | ✅ | — | ✅ | — | ✅ |
| **Menu & Bàn (`/menu`)** | ✅ | ✅ | ✅ | — | — | — | ✅ | ✅ | — | ✅ |
| **POS Quầy & Touch (`/pos`, `/pos/touch/*`)** | ✅ | ✅ | ✅ | ✅ | ✅ | — | — | ✅ | ✅ | ✅ |
| **QR Khách (`/q/:token`, `/qr/:token`)** | ✅ | ✅ | ✅ | ✅ | ✅ | — | — | — | — | ✅ |
| **Mã giảm giá (`/discounts`)** | ✅ | — | — | ✅ | ✅ | — | — | ✅ | — | ✅ |
| **Hoá đơn (`/invoices`)** | ✅ | ✅ | — | ✅ | — | ✅ | — | ✅ | — | ✅ |
| **Nhập hàng (`/inventory`)** | ✅ | — | — | — | — | ✅ | ✅ | ✅ | — | ✅ |
| **Dòng tiền (`/cashflow`)** | ✅ | — | — | — | ✅ | ✅ | — | ✅ | — | ✅ |
| **Mã QR Thanh toán (`/payment-qr`)** | ✅ | — | — | ✅ | — | ✅ | — | ✅ | — | ✅ |
| **Nhân sự (`/employees`)** | ✅ | — | — | — | — | — | ✅ | ✅ | — | — |
| **Bảng công (`/schedules`)** | ✅ | — | — | — | — | — | — | ✅ | — | — |
| **Bảng lương (`/payroll`)** | ✅ | — | — | — | — | — | — | ✅ | — | ✅ |
| **Master Data (`/master-data`)** | ✅ | — | — | — | — | — | ✅ | ✅ | — | — |
| **Phân quyền (`/rbac`)** | ✅ | — | — | — | — | — | — | ✅ | — | — |
| **Cài đặt Cửa hàng (`/settings`)** | ✅ | — | — | — | — | — | ✅ | ✅ | ✅ | — |
| **Hồ sơ & Layout (`/profile`)** | ✅ | — | — | — | — | — | — | ✅ | ✅ | — |
