# Story 23 — Gọi thêm Mang về trên đơn hỗn hợp (QR + POS), Hàng đợi Mang về Chờ giao sau thanh toán & Sắp xếp Hoá đơn

- **Trạng thái:** Đã triển khai và nghiệm thu (Migration, Shared Contracts, Backend, Desktop & Touch POS, QR Khách, Vitest & Playwright Responsive/Real Smoke)
- **Migration liên quan:** `20261217000000_add_takeaway_pickup_and_invoice_sort_index`

---

## 1. Bối cảnh & Yêu cầu nghiệp vụ

1. **Đơn hỗn hợp QR (Lượt 1) + Quầy POS gọi thêm "Mang về" (Lượt 2+):**
   - Trước đây nút toggle `Dùng tại bàn | Mang về` chỉ gắn cho các món bấm *sau khi bật*, chưa đồng bộ lại các món `NEW` vừa bấm từ quầy, chưa có trên Touch POS / Modal chọn món, và phiếu bếp Lượt 2 chỉ ghi `[GỌI THÊM - LƯỢT 2]` nếu không chú ý dòng banner nhỏ.
   - **Giải pháp:**
     - Giữ nguyên sự cô lập nguồn món (`itemSource`): bật/tắt `Dùng tại bàn | Mang về` tự động đồng bộ các món `NEW` có `itemSource !== 'QR_CODE'` của đơn `DINE_IN` (giữ nguyên các món do khách tự đặt từ `QR_CODE`, vẫn cho phép bấm pill `+ Mang về` từng dòng nếu thu ngân muốn đổi riêng).
     - Bổ sung toggle `Dùng tại bàn | Mang về` lên thanh đầu `TouchMenuBoard` (POS cảm ứng) và modal `ProductOptionsDialog` (`DINE_IN`), đồng thời **tự reset** `addonIsTakeaway = false` sau khi `Tách bếp` trả phiếu mới để tránh lượt gọi tiếp theo dính nhầm Mang về.
     - Tại backend `KitchenSplitService`: nếu toàn bộ món trên 1 phiếu trạm bếp của đơn `DINE_IN` có `isTakeaway = true`, phát `batchLabel = '[GỌI THÊM - LƯỢT N • MANG VỀ]'` (hoặc `'[MANG VỀ]'` cho Lượt 1) kèm giữ banner `*** MANG VỀ ***` trong phiếu nhiệt 80 mm (cả `splitKitchen` lẫn `reprintKitchen`).

2. **Đơn Mang về thanh toán trước — Giữ chờ giao khách (`WAITING_PICKUP` → `HANDED_OVER`):**
   - Khi khách `TAKEAWAY` thanh toán ngay tại quầy nhưng bếp đang làm món, cần tách bạch **trạng thái thu tiền (`orders.status = 'PAID'`)** khỏi **trạng thái bàn giao món (`orders.takeaway_pickup_status`)** để:
     - Ghi nhận doanh thu & kết ca ngay lập tức (không vi phạm Hard Invariant 6 hay chặn chốt ca).
     - Vẫn giữ thẻ đơn màu xanh ngọc (`Đã TT · Chờ giao`) trong danh sách Mang về trên POS (cảnh báo quá hạn hổ phách từ `>= 20p`, badge `Chưa tách bếp` nếu còn món `NEW`), cho phép đối chiếu món read-only, `Tách bếp` nốt món `NEW` (giữ `status = 'PAID'`), `In lại phiếu bếp`, `In lại hoá đơn`, bấm 1 chạm `Xác nhận đã giao khách` (kèm toast `Hoàn tác` 8 giây), hoặc bấm `Đã giao tất cả (N)` khi có từ 2 đơn chờ giao trở lên.
     - Trong `CheckoutConfirmDialog` cho đơn `TAKEAWAY`: mặc định chọn `Giữ đơn chờ giao khách` (`holdForTakeawayPickup: true`), có lựa chọn `Đã giao khách xong` (`false`), và khi đơn còn món `NEW` hiển thị hộp cảnh báo tích sẵn `Tự tách & in phiếu bếp ngay khi thanh toán` (`splitKitchenOnCheckout: true`) — hệ thống in nối tiếp phiếu `KITCHEN_SPLIT` trước rồi mới in `OFFICIAL_RECEIPT` qua hàng đợi FIFO.
     - Trên màn hình QR khách Mang về (`/q/:token`): khi đơn đã `PAID` và đang `WAITING_PICKUP`, tiếp tục hiển thị phiếu Mang về ở chế độ chỉ đọc với banner *"Đã thanh toán — Đang chuẩn bị món"* và nút `Gọi đơn mới` cho đến khi quầy bấm `Xác nhận đã giao khách` (`HANDED_OVER` → phát Socket chuyển màn kết thúc đơn).
     - Danh sách chờ giao trên `GET /api/v1/pos/tables`, API `handover-all`, và khôi phục `undo-handover` được giới hạn trong **ngày kinh doanh Việt Nam hiện tại (`+07:00`)**; nếu huỷ hoá đơn (`/invoices/:id/void`) một đơn `TAKEAWAY`, reset `takeaway_pickup_status = 'NONE'` và đồng bộ lại sơ đồ bàn.

3. **Sắp xếp phía máy chủ cho Quản lý Hoá đơn (`/invoices` & `/pos/touch/invoices`):**
   - Cho phép bấm trực tiếp vào tiêu đề cột **`Thời điểm`** (`sortBy = 'paidAt'`, **mặc định `DESC`**) và **`Mã HĐ`** (`sortBy = 'orderCode'`) kèm mũi tên chỉ chiều (`asc` / `desc`) & `aria-sort`.
   - Bổ sung bộ chọn nhanh trên Card View `< lg` / Touch POS (`data-testid="invoices-mobile-sort-select"`), tự động reset `page = 1` và truyền đồng bộ `sortBy`/`sortDir` sang xuất Excel (`exportToExcel`).

---

## 2. Hợp đồng API mới & mở rộng

- `POST /api/v1/pos/orders/:id/handover` (`pos:update` | `pos:checkout`) → chuyển `WAITING_PICKUP` → `HANDED_OVER`.
- `POST /api/v1/pos/orders/:id/undo-handover` (`pos:update` | `pos:checkout`) → hoàn tác về `WAITING_PICKUP` (trong ngày kinh doanh `+07:00`).
- `POST /api/v1/pos/takeaways/handover-all` (`pos:update` | `pos:checkout`) → xác nhận đã giao toàn bộ đơn `PAID + WAITING_PICKUP` trong ngày hiện tại.
- `POST /api/v1/pos/orders/:id/checkout`: nhận thêm `holdForTakeawayPickup?: boolean` và `splitKitchenOnCheckout?: boolean`; trả thêm `takeawayPickupStatus` & `kitchenSplit`.
- `POST /api/v1/pos/orders/:id/split-kitchen`: hỗ trợ thêm cho đơn `TAKEAWAY` ở trạng thái `PAID + WAITING_PICKUP` (chỉ chuyển item `NEW` → `PRINTED`, giữ nguyên `orders.status = 'PAID'`).
- `GET /api/v1/invoices`: nhận thêm `sortBy=paidAt|orderCode` (mặc định `paidAt`) và `sortDir=asc|desc` (mặc định `desc`).

---

## 3. Kiểm thử nghiệm thu

- **Shared & Backend (Vitest):** `packages/shared/src/__tests__/schemas.spec.ts`, `prisma-schema.spec.ts`, `kitchen-split.spec.ts`, `takeaway-pickup.spec.ts`, `pos.controller.spec.ts`, `invoices.service.spec.ts`, `cashflow.service.spec.ts`, `menu.service.spec.ts`.
- **Frontend (Vitest):** `apps/web-app/src/features/__tests__/story-23-takeaway-pickup-and-invoice-sort.test.tsx` (7/7 scenarios).
- **Playwright E2E:**
  - `apps/web-app/e2e/pos-takeaway-pickup-and-invoice-sort-flow.spec.ts`
  - `apps/web-app/e2e/pos-takeaway-pickup-and-invoice-sort-responsive-matrix.spec.ts` (38 viewports `320×568`..`3840×2160`, Sáng/Tối, Display Scale `80/100/125/150%`, `chromium-desktop` + `webkit-mobile`)
  - `apps/web-app/e2e/pos-takeaway-pickup-and-invoice-sort-smoke-real.spec.ts` (`@real` với NestJS API + PostgreSQL thật).
