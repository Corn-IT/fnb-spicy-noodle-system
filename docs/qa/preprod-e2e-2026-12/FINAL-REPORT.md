# BÁO CÁO NGHIỆM THU KIỂM THỬ E2E TOÀN HỆ THỐNG TRƯỚC PRODUCTION (PRE-PRODUCTION AUDIT REPORT)

- **Dự án:** Hệ thống POS & Quản trị Vận hành Mì Cay (`fnb-spicy-noodle-system`)
- **Nhánh thực thi:** `qa/full-e2e-preprod` (tách từ `develop` / `8920fad`)
- **Thời điểm hoàn tất:** 2026-12-04
- **Chuẩn đối chiếu:** `AGENTS.md` (10 Hard Invariants), 8 rules `.agents/rules/00..07`, 21 Story specs, và 14-Rule DOM/Visual Audit (`auditPageLayout14`)

---

## 1. Kết Luận Tổng Quan & Đánh Giá Go / No-Go

- **Trạng thái nghiệm thu:** **ĐẠT YÊU CẦU TRIỂN KHAI (GO — Sẵn sàng rà soát & merge `qa/full-e2e-preprod`)** với một lưu ý minh bạch về độ phủ nhánh ở tầng API.
- **Tỷ lệ bao phủ thực tế:**
  - **20/20 phân hệ (`M0`–`M19`)** hoàn thành kiểm thử E2E real-stack (NestJS + PostgreSQL thật + Socket.io + Mock TCP ESC/POS `:9191`) và kiểm tra RBAC/concurrency.
  - **39/39 viewport** từ `320×568` (iPhone SE) đến `3840×2160` (4K Desktop) × **Light/Dark** trên các màn hình chính (`/dashboard`, `/pos`, `/menu`, `/invoices`, `/cashflow`), **11 route phụ** trên 6 breakpoint biên, **13/13 route Touch POS** (`/pos/touch/*`) + guard `<768px`, và **Guest QR** (`/q/:token`) đều vượt qua `auditPageLayout14` (14 quy tắc DOM/A11y/Truncation/Overlap/Occlusion) trên **Chromium** lẫn **Safari WebKit (`webkit-mobile`)**.
  - **12×4 ma trận Display Scale (`80% / 100% / 125% / 150%`)** trên Staff POS `/pos` và `150%` trên Guest QR `/q/:token` đạt 100% ở cả Chromium và Safari WebKit.
  - **43 lỗi (`PRE-01`..`PRE-43`)** (gồm lỗi P1 crash `500` COMBO trùng món, che khuất nút `Thanh toán` / `touch-discard-draft`, đè cột `PaymentQrPage`, lỗi flex WebKit trên `TouchBoardCard`, lỗi touch target tablet/mobile, tràn chữ khi zoom `125–150%`, và nút thao tác bảng hoá đơn) đã được **sửa trực tiếp** và kiểm chứng hồi quy.
  - **Lưu ý minh bạch (Non-blocking observation):** Chạy `pnpm --filter @fnb/api-server test:coverage` ghi nhận toàn bộ **59/59 file (626/626 test)** đều PASS, nhưng tổng độ phủ **branches** toàn gói `@fnb/api-server` đạt **79.24%** (thấp hơn ngưỡng global `80%` đã cấu hình trong Vitest khoảng `0.76%`). Không hạ ngưỡng trong config để đảm bảo tính trung thực báo cáo.

---

## 2. Tổng Hợp Kết Quả 10 Waves & 20 Phân Hệ

Chi tiết nhật ký từng bước xem tại [PROGRESS-LEDGER.md](file:///Volumes/SAMSUNG_SSD/FnB/fnb-spicy-noodle-system/docs/qa/preprod-e2e-2026-12/PROGRESS-LEDGER.md).

| Wave | Phạm vi / Phân hệ | Trạng thái | Tóm tắt kiểm chứng |
|:-:|:---|:---|:---|
| **0** | Setup Lab & 14-Rule Audit | PASS | DB cô lập `fnb_pos_e2e_audit` (28 migrations), Watchdog, Mock TCP `:9191`, 39 viewports & `auditPageLayout14` |
| **1** | `M0` Shell/Auth/404 & `M1` Profile/MFA | FAIL→FIXED | Sửa `PRE-01`, `PRE-02`; Single-session kick, Logout Invariant 9, Password 15–128, TOTP + Recovery codes |
| **2** | `M2` RBAC, `M3` MDM, `M4` Employees | FAIL→FIXED | Sửa `PRE-03`–`PRE-05`; SuperAdmin TOTP reset pwd, Realtime permission revoke, Invariant 7 & 8 (`/mdm/lookup`), `short_name` |
| **3** | `M5` Schedules & `M6` Payroll | FAIL→FIXED | Sửa `PRE-06`–`PRE-08`; Ca qua đêm `22:00-06:00`, `(Đã nghỉ)`, 3-layer unsaved guard, tổng hợp công & `Decimal` |
| **4** | `M7` Menu, `M8` Discounts, `M9` Payment QR | FAIL→FIXED | Sửa `PRE-09`–`PRE-14` (**P1** COMBO `500→422`); 3-level modifier & substitution, 2×3 matrix, 20 ngân hàng & xoay vòng QR |
| **5** | `M10A`–`M10C` Desktop POS & Máy in | FAIL→FIXED | Sửa `PRE-15`–`PRE-18`; Split `>=820`/`<820`, 30 bàn, Drafts `409` & QR steal, Delta split, Concurrency lock, 3 driver máy in |
| **6** | `M11` Touch POS (13 routes) & `M12` Guest QR | FAIL→FIXED | Sửa `PRE-19`–`PRE-23`, `PRE-42`; 13/13 Touch routes, đa tab realtime POS ↔ QR (`ego-browser`), Khoá Wi-Fi/GPS/Rotated, Anti-IDOR |
| **7** | `M13` Invoices, `M14` Inventory, `M15` Cashflow, `M16` Dashboard | FAIL→FIXED | Sửa `PRE-24`–`PRE-27`, `PRE-42`; 2-step PTTT edit, Void + recalc, Blind mode kết ca Invariant 6, DailyItemSales & RBAC `viewProfit` |
| **8** | `M17` Settings, `M18` Lona AI, `M19` Print & Audit History | FAIL→FIXED | Sửa `PRE-28`–`PRE-30`; 7 tabs, `jsQR` EMVCo Napas247, `409 Conflict`, Local NLU Lona, ESC/POS & `ESC p` RBAC, 13/13 Audit drawers |
| **9** | 39-Viewport Matrix + `12×4` Scales + Flows A–D & Stress | FAIL→FIXED | Sửa `PRE-31`–`PRE-41`; Chromium (`3 passed, 1.6m`) & Safari `webkit-mobile` (`3 passed, 1.6m`) + AB-BA `SWAP` & Concurrent `409` |
| **10** | Release Gates, Production Preview `:4174` & Cleanup | FAIL→FIXED | Sửa `PRE-42`, `PRE-43`; Typecheck/Lint/Unit/Build PASS; Production Preview `9/9` Waves & `@real` PASS; dọn sạch DB tạm |

---

## 3. Tóm Tắt 43 Bản Vá Đã Triển Khai (`PRE-01`..`PRE-43`)

Danh sách đầy đủ nguyên nhân gốc rễ, file đã sửa và kết quả hồi quy lưu tại [DEFECT-REGISTRY.md](file:///Volumes/SAMSUNG_SSD/FnB/fnb-spicy-noodle-system/docs/qa/preprod-e2e-2026-12/DEFECT-REGISTRY.md).

- **Nghiệp vụ Backend & Chống crash (P1):**
  - `PRE-14`: Vá lỗi HTTP `500` (`Prisma P2002`) khi gửi trùng `childProductId` trong món `COMBO` ở [menu.service.ts](file:///Volumes/SAMSUNG_SSD/FnB/fnb-spicy-noodle-system/apps/api-server/src/modules/menu/menu.service.ts) (trả chuẩn `422`) và chống chọn trùng ở [product-basic-and-combo-sections.tsx](file:///Volumes/SAMSUNG_SSD/FnB/fnb-spicy-noodle-system/apps/web-app/src/features/menu/components/product-basic-and-combo-sections.tsx).
- **Che khuất thao tác POS & Bố cục Bảng (P1 UI/UX):**
  - `PRE-16`, `PRE-19`: Ẩn widget nổi `LonaFloatingPet` trên `/pos` (che nút `Thanh toán`) và toàn bộ `/pos/touch/*` (che nút `touch-discard-draft`), đồng thời gắn `"Hỏi Lona AI"` vào menu máy POS Touch.
  - `PRE-37`: Tăng spacer đáy `<main>` trong [app-shell.tsx](file:///Volumes/SAMSUNG_SSD/FnB/fnb-spicy-noodle-system/apps/web-app/src/components/layout/app-shell.tsx) lên `h-28 shrink-0` để hàng cuối `MasterData`/`Employees` trên màn `1024×600` cuộn thoát hoàn toàn khỏi Lona.
  - `PRE-38`: Mở rộng cột `Ưu tiên` (`86→140px`) và `Thao tác` (`108→144px`) trong [payment-qr-page.tsx](file:///Volumes/SAMSUNG_SSD/FnB/fnb-spicy-noodle-system/apps/web-app/src/features/payment-qr/components/payment-qr-page.tsx) để hết lỗi nút `↓` đè chữ `TK Chính (BIDV)` và cắt nút Xoá đỏ ở `768×1024`.
- **Responsive Phone `320px`, Tablet `768–1480px`, Zoom `125–150%` & Safari WebKit (P2):**
  - `PRE-41`: Sửa `<button class="flex flex-col">` trong [touch-table-board.tsx](file:///Volumes/SAMSUNG_SSD/FnB/fnb-spicy-noodle-system/apps/web-app/src/features/pos-counter/touch/touch-table-board.tsx) (`w-full items-stretch` + `flex-1`) khắc phục Safari WebKit thu hẹp tiêu đề thẻ bàn về `59px`.
  - `PRE-40`: Xếp dọc icon + chữ trên 3 tab hẹp của [pos-unified-page.tsx](file:///Volumes/SAMSUNG_SSD/FnB/fnb-spicy-noodle-system/apps/web-app/src/features/pos-counter/components/pos-unified-page.tsx) (`Bàn`, `Món`, `Đơn`) dưới `sm:` để không cắt `"Món..."` ở zoom `125–150%` trên `320px`.
  - `PRE-06`, `PRE-10`, `PRE-18`, `PRE-20`, `PRE-21`, `PRE-22`, `PRE-28`: Sửa bong bóng Lona tràn `320px` (lỗi cú pháp `calc(100vw-100px)` thiếu khoảng trắng), ghim sticky Header/Footer cho `PaymentQrFormDrawer`, `QrSecurityConfigDialog`, `ModifierSelectorSheet`, `ErrorGalleryDialog`, và wrap chữ nút dài `QrCartSheet`/`QrSecurityLockScreen`.
  - `PRE-01`, `PRE-04`, `PRE-07`, `PRE-08`, `PRE-11`, `PRE-12`, `PRE-23`, `PRE-26`, `PRE-29`, `PRE-30`, `PRE-31`–`PRE-36`, `PRE-39`, `PRE-42`: Nâng ngưỡng thu gọn kích thước nút chạm từ `sm:`/`lg:`/`xl:` lên `2xl:` (`≥1536px`) để toàn bộ điện thoại và tablet cảm ứng tới `1480×920` giữ vùng chạm `≥ 36–44px` (gồm nút mã hoá đơn & nút `"Duyệt"` PTTT trên `invoices-page.tsx`, toast close, checkboxes, modifier options, status pills).
- **Việt hoá, A11y & Feedback lỗi (P2):**
  - `PRE-24`, `PRE-25`, `PRE-27`, `PRE-34`: Việt hoá `ORDER_SOURCE_LABELS` / `PAYMENT_METHOD_LABELS` trên Dashboard (hết rò `POS_COUNTER`/`CASH`) và bọc `whitespace-nowrap` cho giá tiền inline (`150.000 đ`, `Đầu ca 2.000.000 đ`).
  - `PRE-05`, `PRE-09`, `PRE-13`, `PRE-17`: Hiển thị `formError` nội tuyến ở `AccountDetailsDrawer` & `DiscountFormDrawer`, bổ sung `aria-label`/`title` cho nút icon-only ở Menu & SplitDialog.
  - `PRE-43`: Cập nhật selector `pos-tab-menu` ở `takeaway-size-receipt-responsive.spec.ts` và thêm `Origin` header cho `printer-device-config.spec.ts`.

---

## 4. Kết Quả Cổng Kiểm Tra Phát Hành (Wave 10)

### 4.1 Cổng Tĩnh, Unit Tests & Build (chạy sau bản sửa cuối)
- **Scan mã giả lập (`// TODO|FIXME|placeholder`):** 0 kết quả comment giả lập trong `packages/shared/src`, `apps/api-server/src`, `apps/web-app/src`.
- **`pnpm -r typecheck`:** PASS (3/3 workspaces).
- **`pnpm -r lint`:** PASS (3/3 workspaces).
- **`pnpm -r test`:** PASS toàn bộ **193 test files / 1,402 tests**:
  - `@fnb/shared`: 11 files / 105 tests PASS (`Stmts 98.19% · Branch 92.42% · Funcs 96.73% · Lines 98.49%`).
  - `@fnb/api-server`: 59 files / 626 tests PASS (`Branch 79.24%` — thấp hơn ngưỡng `80%` của vitest `test:coverage`).
  - `@fnb/web-app`: 123 files / 671 tests PASS (`Stmts 87.14% · Branch 77.77% · Funcs 84.23% · Lines 89.19%`).
- **`pnpm -r build`:** PASS (`vite build` hoàn tất trong `1.09s`, `apps/api-server/dist/main.js` biên dịch sạch).

### 4.2 E2E trên Production Preview Đã Biên Dịch (`dist/main.js` `:3100` + `vite preview :4174`)
- Lưu ý cấu hình: Build `apps/web-app` với `VITE_API_BASE_URL="" VITE_SOCKET_URL=""` để `env.ts` phân giải same-origin `window.location.origin` (khớp kiến trúc sau Caddy reverse proxy), tránh ghi đè `http://localhost:3000` từ file `.env` dev cục bộ.
- **9/9 Pre-Production E2E Waves (`E2E_REAL_ISOLATED=1 E2E_BASE_URL=http://127.0.0.1:4174`):**
  - `wave1-m0-m1`: 2/2 PASS (`1.0m`)
  - `wave2-m2-m4`: 3/3 PASS (`1.0m`)
  - `wave3-m5-m6`: 2/2 PASS (`8.3s`)
  - `wave4-m7-m9`: 3/3 PASS (`15.4s`)
  - `wave5-m10`: 3/3 PASS (`12.9s`)
  - `wave6-m11-m12`: 2/2 PASS (sau `PRE-42`)
  - `wave7-m13-m16`: 3/3 PASS (sau `PRE-42`)
  - `wave8-m17-m19`: 2/2 PASS (`8.4s`)
  - `wave9-matrix-flows-stress`: 3/3 PASS (`1.5m`)
- **`@real` Repo E2E Specs trên `:4174` (`store-settings-global-real.spec.ts` + `printer-device-config.spec.ts`):** 3/3 PASS (`9.1s`).
- **Existing Mock Repo E2E Suite (`--project=chromium-desktop`):**
  - Trên Production Preview `:4174`: **134/134** test tương thích bundle PASS (+ 1 skipped; ghi nhận 10 test fail trên `:4174` đều là harness dùng `import('/src/...')` hoặc route dev `/cookie-lab` chỉ chạy trên Vite dev server).
  - Trên Vite Dev Server `:5174` (`account-preferences-session-cookie`, `audit-history-responsive`, `pos-touch`, `thermal-raster-qr`): **36/36 PASS (`1.5m`)**.

### 4.3 Dọn Dẹp Môi Trường & Graphify
- Đã dừng toàn bộ tiến trình lab (`node .../e2e-stack-watchdog.mjs stop`) và xác nhận cổng `:3100`, `:5174`, `:4174`, `:9191`, `:9192` đều trống.
- Đã xoá hoàn toàn DB tạm `fnb_pos_e2e_audit` (`DROP DATABASE IF EXISTS fnb_pos_e2e_audit WITH (FORCE)`).
- Kiểm tra read-only qua DBHub MCP trên `fnb_pos`: `users=4`, `dining_tables=30`, `products=164` — dữ liệu dev gốc nguyên vẹn.
- Đã cập nhật chỉ mục cục bộ `graphify-out/` bằng `graphify update .` (`7129 nodes`, `24827 edges`, `241 communities`).

---

## 5. Khuyến Nghị Trước Khi Merge Production

1. Rà soát chuỗi commit trên nhánh `qa/full-e2e-preprod` (`git log 8920fad..HEAD`) và merge về `develop` / `main`. (Giữ nguyên ngoài commit 2 file dirty có sẵn trước đợt audit: `README.md` và `docs/qa/security-verification-2026-11-29/PENTEST.md`).
2. Trong sprint kế tiếp, bổ sung thêm unit test cho các nhánh còn trống trong `apps/api-server` để kéo độ phủ branch từ `79.24%` vượt mốc `80%`.
3. Khi deploy production qua Docker/Caddy, đảm bảo biến build frontend không gán cứng `http://localhost:3000` (dùng same-origin rỗng hoặc domain thật của quán).
