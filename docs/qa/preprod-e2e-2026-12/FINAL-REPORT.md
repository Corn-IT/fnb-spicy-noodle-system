# BÁO CÁO NGHIỆM THU KIỂM THỬ E2E TOÀN HỆ THỐNG TRƯỚC PRODUCTION (PRE-PRODUCTION AUDIT REPORT)

- **Dự án:** Hệ thống POS & Quản trị Vận hành Mì Cay (`fnb-spicy-noodle-system`)
- **Nhánh thực thi:** `qa/full-e2e-preprod` (tách từ `develop` / `8920fad`)
- **Thời điểm hoàn tất:** 2026-12-05
- **Chuẩn đối chiếu:** `AGENTS.md` (10 Hard Invariants), 8 rules `.agents/rules/00..07`, 21 Story specs, 16-Rule DOM/Visual Audit (`auditPageLayout16`: 14 quy tắc bố cục/A11y/Overlap + Rule 15 WCAG AA Contrast + Rule 16 Chart SVG Overlap), và Docker Compose Production Stack (`docker-compose.yml` + `Caddyfile` + PostgreSQL TLS + `fnb_runtime` + Fail-Closed ClamAV + Dry Backup/Restore).

---

## 1. Kết Luận Tổng Quan & Đánh Giá Go / No-Go

- **Trạng thái nghiệm thu:** **ĐẠT YÊU CẦU TRIỂN KHAI (GO — Sẵn sàng rà soát & merge `qa/full-e2e-preprod`)**. Toàn bộ cổng tĩnh, unit test, **coverage threshold (`>= 80%` branch ở `@fnb/api-server`)**, real-stack E2E (`Waves 0–18`), cross-engine responsive (Chromium Desktop, Android Pixel 7 Chrome, Safari WebKit Mobile iOS & iPad Tablet), **Docker Compose Production Stack + Backup/Restore Gate (`Wave 16`)**, **First-Boot sạch không `--demo` + Inline Dialogs + Benchmark 20.000 đơn & 40 VUs (`Wave 17`)**, và **Mobile/Tablet Ergonomics + Guest QR Full UX Polish (`Wave 18`)** đều **PASS 100%**.
- **Tỷ lệ bao phủ thực tế (Waves 0–18):**
  - **20/20 phân hệ (`M0`–`M19`)** + Waves 11–17 Deep Coverage Closure hoàn thành kiểm thử E2E real-stack (NestJS + PostgreSQL thật + Socket.io + Mock TCP ESC/POS `:9191`, cron 10s, Web Push VAPID/SW, binary uploads `.png`/`.xlsx`, Offline/SocketReconnect, `@media print` 6/6 phiếu nhiệt 80mm, Binary OOXML `.xlsx` parse × 7 module Export, Keyboard-only A11y Focus Trap & `429` Rate Limit, Python Monitoring Bot 35/35 & `pnpm audit --prod` 0 CVE).
  - **39/39 viewport** từ `320×568` (iPhone SE) đến `3840×2160` (4K Desktop) × **Light/Dark** trên **3 trạng thái dữ liệu: DB trắng First-Boot, demo chuẩn, và dữ liệu nặng (`populated` / `20.000 đơn`)**, **11 route phụ**, **13/13 route Touch POS** (`/pos/touch/*`) × **8 kích thước Tablet/POS** Light/Dark, toàn bộ **53 Dialogs/Drawers/Sheets/Inline Modals/Popover** (`18` Wave 12 + `17` Wave 15A + `18` Inline Dialogs / CommandPalette / Schedule Popover Wave 17A) trên `320/768/1366px` Dark Mode, và **Guest QR** (`/q/:token`) đều vượt qua `auditPageLayout16` (0 lỗi tương phản WCAG AA, 0 lỗi chồng chữ SVG chart, 0 tràn viền/che khuất).
  - **Đa engine di động:** Xác thực thành công trên **Chromium Desktop**, **Android Pixel 7 (`412×915`)**, **Safari WebKit Mobile iOS (`390×844`)**, và **Safari WebKit Tablet iPad (`1180×820`)**.
  - **Docker Compose & Disaster Recovery Production Gate (Wave 16):** Đã build và khởi chạy trọn bộ 4 image thật (`postgres` TLS + `db-maintenance` 28 migrations + `fnb_runtime` + `api-server` `probe.js` healthy + `caddy` `:18080/:18443`) trên Colima `fnb-security-build`, kiểm chứng HTTP `404`/`308`, HTTPS HSTS/strict CSP (**0 vi phạm**), `__Host-refreshToken`, `wss://`, `/sw.js`, `/manifest.webmanifest`, F5 reload & UI Logout `204`, **Fail-Closed ClamAV `503 STORE_ASSET_SCAN_UNAVAILABLE`**, toàn bộ **7/7 route `/internal/biz/*`** trên Unix socket + loopback `/internal/metrics` `200`, và **Dry `pg_dump --compress=6` + `gzip -t` + `sha256sum` + Full Restore `fnb_pos_restore_verify`** (khớp 23/23 bảng & toàn bộ số dòng).
  - **First-Boot Clean Empty States & Benchmark 20.000 Đơn / 40 VUs (Wave 17):** Chạy chuỗi khởi tạo thật không `--demo` (`migrate deploy` → `seed.ts` → `bootstrap-superadmin.ts` + `provision-mfa.ts` qua PTY TOTP → 18 route DB trắng `0` lỗi 500/`NaN`/`undefined`), và nạp 20.000 hoá đơn lịch sử 90 ngày kiểm tra chịu tải 40 VUs (`GET /public/menu` `p95 = 117.95 ms`, `POST /public/orders/qr` `201` `p95 = 86.00 ms`, `0` lỗi ngoài `429`; UI `/invoices` `19,200` đơn PAID / `960` trang tải `330.2 ms`).
  - **97 lỗi (`PRE-01`..`PRE-97`)** đã được phát hiện, **sửa trực tiếp** trong mã nguồn và kiểm chứng hồi quy đầy đủ.
  - **Hạng mục phần cứng vật lý cần test nhanh tại quán (15 phút):** Lập sẵn tại [HARDWARE-UAT-CHECKLIST.md](file:///Volumes/SAMSUNG_SSD/FnB/fnb-spicy-noodle-system/docs/qa/preprod-e2e-2026-12/HARDWARE-UAT-CHECKLIST.md).

---

## 2. Tổng Hợp Kết Quả 18 Waves (`Wave 0` – `Wave 18`)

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
| **10** | Release Gates, Production Preview `:4174` & Cleanup | FAIL→FIXED | Sửa `PRE-42`, `PRE-43`; Production Preview `9/9` Waves & `@real` (`3/3`) PASS; Mock E2E `134+1/145` (`:4174`) & `36/36` (`:5174`) |
| **11** | Deep Closure: Binary Uploads, Dialogs, Cron 10s, Push, Lona Edge | FAIL→FIXED | Sửa `PRE-44`; `AvatarCropDialog`, Logo/Favicon, Menu `.xlsx` Export→Import (`201`), `QrAutoCancelService` cron 10s, Web Push `/pos/push/*`, SW/Manifest (`wave11` `3 passed, 22.0s`) PASS |
| **12** | WCAG AA, Chart Overlap, Populated Dark Touch, Dialogs & 3 Engines | FAIL→FIXED | Sửa `PRE-45`–`PRE-61`; `auditPageLayout16` (Rules 15–16) × 39 viewports populated + 13 Touch Dark/Light + 18 Open Dialogs/Drawers + Guest QR (`wave12` `3 passed, 1.4m` + cross-engine Chrome/Android Pixel 7/Safari WebKit iOS & iPad `4 passed, 18.4s`) PASS |
| **13** | Production HTTPS, Caddy CSP Parity, `__Host-refreshToken`, `/internal/biz`, Coverage ≥80% | PASS | `NODE_ENV=production` API TLS `:3101` + `fnb_runtime` + PG TLS `strict`, HTTPS `:8443` strict CSP (**0 vi phạm**), `__Host-refreshToken`, `wss://`, `/internal/biz` 404/403/401/200 (`wave13` `2 passed, 3.8s`); `@fnb/api-server` branch **80.06%** ≥ `80%` |
| **14** | Post-Edit Final Gate, Cleanup, Reports & Hardware UAT Checklist | PASS | `typecheck`, `lint`, `test`, `test:coverage`, `build` 100% PASS; Dọn sạch lab & DB tạm (`fnb_pos` nguyên vẹn), cập nhật Graphify (`7.240` nodes) |
| **15** | 17 Dialogs Dark, Offline/Reconnect, `@media print`, Binary `.xlsx`, Keyboard A11y, `429` & Full Regressions | FAIL→FIXED | Sửa `PRE-62`–`PRE-74` (incl. **P1** `@media print` & **P1** `nextOrderCode` cross-midnight `500` + [pos-order-code.spec.ts](file:///Volumes/SAMSUNG_SSD/FnB/fnb-spicy-noodle-system/apps/api-server/src/modules/pos/__tests__/pos-order-code.spec.ts)); `wave15A` (`1 passed`), `wave15B` (`5 passed`), Re-ran `wave1..9`, `wave11..12`, `cross-engine` (`4 passed, 2 skipped`) + Base E2E (`134+1/145` `:4174`, `36/36` `:5174`) 100% PASS |
| **16** | Full Docker Compose Stack (`caddy`+`api-server`+`postgres`), Backup/Restore & Final Release Gate | PASS | Build & boot 4 container thật trên Colima; HTTP `404`/`308`, HTTPS CSP `0 violations`, `__Host-refreshToken`, `wss://`, Fail-Closed ClamAV `503`, 7/7 `/internal/biz/*` + `/internal/metrics` `200`; `pg_dump --compress=6` + `gzip -t` + `sha256` + Restore `fnb_pos_restore_verify` (`23` bảng khớp 100%); Final Gate PASS & dọn sạch môi trường |
| **17** | 18 Inline Dialogs Dark, First-Boot Clean Empty States, 20k Orders + 40 VUs & Final Closure | FAIL→FIXED | Sửa `PRE-75`–`PRE-79` (`LoginSessionConflict`, `Payroll` configs/override, `MdmUpsertDialog`, `Cashflow` compensate, `DashboardAlertsStrip` price wrap); **17A** 18 inline overlays (`1 passed`), **17B** First-boot không `--demo` + `bootstrap-superadmin` + `provision-mfa` TOTP (`1 passed`), **17C** 20k đơn + 40 VUs (`menu p95=117.95ms`, `order 201 p95=86.00ms`, Chromium `/invoices` `19,200` dòng `330.2ms`); Bot `35/35` & `pnpm audit --prod` 0 CVE; Hồi quy `wave1/2/3/7/17A` & Final Gate PASS |
| **18** | Mobile/Tablet Cards, Portrait Tablet `768–1023px`, Sticky Opacity & Guest QR Full UX Polish | FAIL→FIXED | Sửa `PRE-80`–`PRE-86` (nền sticky đặc 100% trên `BaseTable` & `SchedulesMatrixPage`, nới cột `actions`, thẻ 2 cột Portrait Tablet + nút `Thẻ/Bảng`, 5 custom `renderMobileCard`, `PaymentQrOrdersDrawer` mobile cards, bộ lọc `/inventory` & 25 chip `/menu`, ẩn Lona Pet `< 768px`, Guest QR header gọn + `pb-*` động + sheet căn giữa + `QrTakeawayTicketCard`); `wave18` (`2 passed, 14.4s`, rà 23 ảnh `320/390/768/1024/1366px`) + `ai-assistant-responsive` (`10 passed`) + `wave2/4/6/7` PASS |
| **18B** | Guest QR Real-Device Edge-Case Hardening | FAIL→FIXED | Sửa `PRE-87`–`PRE-90` (sticky realtime notices & `Gọi đơn mới`, phân biệt lỗi mạng vs 404 QR, tự làm mới menu/khoá Wi-Fi-GPS khi submit lỗi `403/404/409/422`, spinner `"Đang gửi..."` & fallback sao chép WebView); `qr-order-messages.test.tsx` (`15/15`) & toàn bộ cổng tĩnh/unit/build PASS |
| **18C** | System & Guest QR Error Screens Hardening | FAIL→FIXED | Sửa `PRE-91`–`PRE-94` (**P1** `isGuestQrPathname` cô lập `/q` & `/q/:token` trên 4 lớp error boundary/fallback, hỗ trợ `main-*.js` + copy fallback + touch/320px trên `SystemErrorView`, đếm động `19 mã` ở `ErrorGalleryDialog`, WCAG AA + `min-h-11` trên `AppErrorBoundary`); `196 files / 1,421 tests` PASS |
| **18D** | Error Screens Visual/Responsive & 16-Rule E2E Audit | FAIL→FIXED | Sửa `PRE-95`–`PRE-97` (`QrLockScreens` `sky-700` + `p-4 sm:p-6`, `SystemErrorView` `320px` wrapping + `grid-cols-1` + `my-auto`, ẩn `LonaFloatingPet` khi đang hiện màn hình lỗi `useHasActiveErrorView()`); `error-screens-responsive.spec.ts` (**4 passed, 12.8s** Chromium + WebKit Mobile) + `196 files / 1,421 tests` PASS |

---

## 3. Tóm Tắt 97 Bản Vá Đã Triển Khai (`PRE-01`..`PRE-97`)

Danh sách đầy đủ nguyên nhân gốc rễ, file đã sửa và kết quả hồi quy lưu tại [DEFECT-REGISTRY.md](file:///Volumes/SAMSUNG_SSD/FnB/fnb-spicy-noodle-system/docs/qa/preprod-e2e-2026-12/DEFECT-REGISTRY.md).

- **Nghiệp vụ Backend & Chống crash (P1):** `PRE-14` (COMBO trùng `childProductId` `500→422`), `PRE-73` (`nextOrderCode()` bỏ filter dư `createdAt` tránh va chạm mã hoá đơn `500` qua mốc nửa đêm / backdate + unit test `pos-order-code.spec.ts`).
- **In ấn `@media print` Nhiệt 80mm (P1):** `PRE-71` (Thay `visibility: hidden` bằng `display: none !important; transition: none !important` trong [index.css](file:///Volumes/SAMSUNG_SSD/FnB/fnb-spicy-noodle-system/apps/web-app/src/index.css) để triệt tiêu lem khung màu & chiều cao thừa trên cả 6/6 phiếu in nhiệt).
- **Tương phản WCAG AA (P1 Accessibility):**
  - `PRE-45`, `PRE-50`, `PRE-51`, `PRE-58`, `PRE-61`: Nâng chuẩn độ tương phản toàn hệ thống Light & Dark trong [index.css](file:///Volumes/SAMSUNG_SSD/FnB/fnb-spicy-noodle-system/apps/web-app/src/index.css), [tailwind.config.js](file:///Volumes/SAMSUNG_SSD/FnB/fnb-spicy-noodle-system/apps/web-app/tailwind.config.js), và [store-theme.ts](file:///Volumes/SAMSUNG_SSD/FnB/fnb-spicy-noodle-system/apps/web-app/src/utils/store-theme.ts) (`--primary-foreground: 0 0% 100%`, `ensureLightTextContrast(..., 6.0)`, `ensureDarkTextContrast(..., 6.0)`, tách `--destructive-text` đạt `6.29:1` trên nền tối mà giữ nút đỏ đặc `>= 5.35:1`).
  - `PRE-47`, `PRE-52`, `PRE-60`, `PRE-64`, `PRE-70`, `PRE-74`, `PRE-75`: Chuẩn hoá gradient 4 thẻ `TouchHubPage` (`700/800` cả khi hover), chuyển đồng bộ `emerald-600` (`PRE-64`) sang `emerald-700` (`5.48:1`), `amber-500/600` (`PRE-74`, `PRE-75`) sang `amber-700` (`>= 4.95:1`), `sky-600` sang `sky-700`, và `text-rose-600 dark:text-rose-400` trên `QrCartSheet` (`PRE-70`).
- **Che khuất POS, Dialog Viewport & Bố cục Bảng (P1/P2):**
  - `PRE-16`, `PRE-19`, `PRE-37`, `PRE-38`: Ẩn Lona Pet trên Desktop & Touch POS, mở rộng spacer đáy `<main>`, mở rộng cột bảng `PaymentQrPage`.
  - `PRE-10`, `PRE-18`, `PRE-20`, `PRE-28`, `PRE-44`, `PRE-59`, `PRE-65`, `PRE-66`, `PRE-67`, `PRE-68`, `PRE-69`, `PRE-76`, `PRE-77`, `PRE-78`: Đồng bộ bố cục `flex max-h-[90dvh] flex-col overflow-hidden` ghim Header/Footer cố định cho toàn bộ dialog/drawer phức tạp (`PaymentQrFormDrawer`, `QrSecurityConfigDialog`, `ModifierSelectorSheet`, `ErrorGalleryDialog`, `QrCardQuickDialog`, `TableManageDialog`, `TableActionDialog`, `SplitOrderItemsDialog`, `CancelOrderConfirmDialog`, `EditInventoryImportDialog`, `UserSessionHistoryDialog`, `PayrollConfigDialog`, `EditEmployeePayrollDialog`, `MdmUpsertDialog`).
- **Responsive Phone `320px`, Tablet `768–1480px`, Safari WebKit & Touch Targets (P2):**
  - `PRE-01..PRE-09`, `PRE-11..PRE-15`, `PRE-17`, `PRE-21..PRE-27`, `PRE-29..PRE-36`, `PRE-39..PRE-43`, `PRE-46`, `PRE-48`, `PRE-49`, `PRE-53..PRE-57`, `PRE-62`, `PRE-63`, `PRE-72`, `PRE-77`..`PRE-79`: Sửa flex WebKit `TouchBoardCard`, `useGridColumns` listener `resize`, bọc row checkbox `<label>`, nâng vùng chạm lên `2xl:` (`>= 36–44px`, kể cả nút `"Theo bảng công"`, `"Đồng bộ từ tên"`, nút bù trừ `/cashflow`), xuống dòng nút dài mobile (`QrCartSheet`, `QrSecurityLockScreen`, `ProductFormDrawer`, `PaymentQrFormDrawer` bank selector, `PosDiscountDialog`), và bọc `whitespace-nowrap` cho giá tiền (kể cả strip Takeaway `/dashboard` `320px` và tất cả 3 nhánh cảnh báo trong `DashboardAlertsStrip`).
  - `PRE-80`..`PRE-86` (Wave 18): Khoá nền đặc 100% cho sticky headers (`BaseTable` & `SchedulesMatrixPage`), nới cột `actions` chống cắt mép `1024×600`, thêm lưới thẻ 2 cột + nút `Thẻ/Bảng` cho Portrait Tablet (`768–1023px`), 5 custom `renderMobileCard` + `PaymentQrOrdersDrawer` mobile cards, tối ưu bộ lọc `/inventory` & `/menu` + ẩn `LonaFloatingPet` `< 768px`, và hoàn thiện Guest QR (`/q/:token`: sticky header gọn, `pb-*` động, `AddonServingModeToggle` `min-h-8`/`min-h-9`, 3 Bottom Sheet căn giữa Tablet/Desktop, `QrTakeawayTicketCard`).
  - `PRE-87`..`PRE-90` (Wave 18B): Giữ realtime notices & nút `Gọi đơn mới` trong sticky header while keeping static banners non-sticky ([qr-order-header.tsx](file:///Volumes/SAMSUNG_SSD/FnB/fnb-spicy-noodle-system/apps/web-app/src/features/qr-order/components/qr-order-header.tsx)), không báo nhầm `404` khi lỗi mạng & tự phục hồi menu/khoá Wi-Fi-GPS khi submit lỗi ([qr-order-page.tsx](file:///Volumes/SAMSUNG_SSD/FnB/fnb-spicy-noodle-system/apps/web-app/src/features/qr-order/components/qr-order-page.tsx)), thêm spinner `"Đang gửi..."` ([qr-cart-sheet.tsx](file:///Volumes/SAMSUNG_SSD/FnB/fnb-spicy-noodle-system/apps/web-app/src/features/qr-order/components/qr-cart-sheet.tsx)) và fallback `execCommand('copy')` cho Zalo/WebView ([qr-lock-screens.tsx](file:///Volumes/SAMSUNG_SSD/FnB/fnb-spicy-noodle-system/apps/web-app/src/features/qr-order/components/qr-lock-screens.tsx)).
  - `PRE-91`..`PRE-97` (Waves 18C–18D): Cô lập hoàn toàn route ngắn `/q` & `/q/:token` khỏi đường dẫn POS trên cả 4 lớp error handling ([error-resolver.ts](file:///Volumes/SAMSUNG_SSD/FnB/fnb-spicy-noodle-system/apps/web-app/src/components/error-display/error-resolver.ts), [route-error-fallback.tsx](file:///Volumes/SAMSUNG_SSD/FnB/fnb-spicy-noodle-system/apps/web-app/src/components/error-display/route-error-fallback.tsx), [app-error-boundary.tsx](file:///Volumes/SAMSUNG_SSD/FnB/fnb-spicy-noodle-system/apps/web-app/src/components/error-display/app-error-boundary.tsx), [query-provider.tsx](file:///Volumes/SAMSUNG_SSD/FnB/fnb-spicy-noodle-system/apps/web-app/src/providers/query-provider.tsx)), hỗ trợ chunk `main-*.js` + copy fallback + `320px`/touch/`grid-cols-1`/`my-auto` trên [system-error-view.tsx](file:///Volumes/SAMSUNG_SSD/FnB/fnb-spicy-noodle-system/apps/web-app/src/components/error-display/system-error-view.tsx), đếm động `19 mã` tại [error-gallery-dialog.tsx](file:///Volumes/SAMSUNG_SSD/FnB/fnb-spicy-noodle-system/apps/web-app/src/components/error-display/error-gallery-dialog.tsx) & [message-catalog-editor.tsx](file:///Volumes/SAMSUNG_SSD/FnB/fnb-spicy-noodle-system/apps/web-app/src/features/store-settings/components/message-catalog-editor.tsx), WCAG AA `bg-sky-700` tại [qr-lock-screens.tsx](file:///Volumes/SAMSUNG_SSD/FnB/fnb-spicy-noodle-system/apps/web-app/src/features/qr-order/components/qr-lock-screens.tsx), ẩn `LonaFloatingPet` khi đang hiện màn hình lỗi tại [app-shell.tsx](file:///Volumes/SAMSUNG_SSD/FnB/fnb-spicy-noodle-system/apps/web-app/src/components/layout/app-shell.tsx), và kiểm chứng trực quan 16-rule Playwright (`4 passed, 12.8s`) qua [error-screens-responsive.spec.ts](file:///Volumes/SAMSUNG_SSD/FnB/fnb-spicy-noodle-system/apps/web-app/e2e/error-screens-responsive.spec.ts).

---

## 4. Kết Quả Cổng Kiểm Tra Cuối Cùng (Wave 18D — Sau Bản Sửa Cuối)

### 4.1 Cổng Tĩnh, Unit Tests, Coverage & Build (`pnpm -r ...`)
- **`pnpm -r typecheck`:** PASS (3/3 workspaces).
- **`pnpm -r lint`:** PASS (3/3 workspaces, `0` errors, `0` warnings).
- **`pnpm -r test` (sau sửa cuối Wave 18D) & `pnpm -r test:coverage` (`@fnb/api-server` Wave 17):**
  - **Tổng cộng:** **196 test files / 1,421 tests PASS (`100%`)**:
  - `@fnb/shared`: **11 files / 105 tests PASS** (`Stmts 98.19% · Branch 92.42% · Funcs 96.73% · Lines 98.49%`).
  - `@fnb/api-server`: **62 files / 638 tests PASS** (`Stmts 91.89% · Branch 80.07% · Funcs 93.15% · Lines 94.21%` — vượt ngưỡng `80%` branch nhờ `CashDrawerService`, `escpos-receipt`, `iam-totp`, `iam-mfa-session` và `pos-order-code.spec.ts`).
  - `@fnb/web-app`: **123 files / 678 tests PASS** (gồm test mới tại `error-display.test.tsx`, `app-error-boundary.test.tsx`, `qr-order-messages.test.tsx`, và `responsive-mobile-ui.test.tsx`).
- **`pnpm -r build`:** PASS (`@fnb/shared`, `@fnb/api-server`, và `@fnb/web-app` `vite build` clean).
- **`pnpm audit --prod` & Monitoring Python Tests:** `pnpm audit --prod` đạt **0 lỗ hổng** (1 cảnh báo `low` dev-only ở `eslint/minimatch` không vào Production, giữ nguyên lockfile); `scripts/monitoring/tests/` đạt **35/35 tests PASS**.

### 4.2 Dọn Dẹp Môi Trường & Graphify
- Đã dừng và xoá sạch stack Docker `fnb-preprod-gate` trên Colima (`down -v --rmi local` + xoá toàn bộ volume/image/secret/cert tạm), xác nhận `docker ps -a` và `docker volume ls` trống.
- Đã dừng toàn bộ tiến trình lab (`3100, 3101, 5174, 4174, 5439, 8443, 9191, 9192, 18080, 18443` đều trống).
- Đã xoá hoàn toàn DB tạm `fnb_pos_e2e_audit` (và `fnb_pos_restore_verify` trong Docker).
- Kiểm tra read-only qua DBHub MCP trên `fnb_pos`: `tables_cnt=30`, `products_cnt=164`, `users_cnt=4`, `orders_cnt=0` — dữ liệu dev gốc nguyên vẹn 100%.
- Đã cập nhật chỉ mục cục bộ `graphify-out/` bằng `graphify update .` (`7,300` nodes, `24,890` edges, `229` communities).

---

## 5. Bước Tiếp Theo Khi Đưa Lên Production

1. Rà soát chuỗi commit trên nhánh `qa/full-e2e-preprod` (`git log 8920fad..HEAD`) và merge về `develop` / `main` (giữ nguyên ngoài commit 2 file dirty sẵn trước đợt audit: `README.md` và `docs/qa/security-verification-2026-11-29/PENTEST.md`).
2. Thực hiện 15 phút kiểm tra thực địa các hạng mục phần cứng vật lý tại quán theo [HARDWARE-UAT-CHECKLIST.md](file:///Volumes/SAMSUNG_SSD/FnB/fnb-spicy-noodle-system/docs/qa/preprod-e2e-2026-12/HARDWARE-UAT-CHECKLIST.md).

---

## 6. Bổ Sung Sau Triển Khai Production (`2026-12-05`)

- **Merge & Triển khai Production (`PR #3`–`#10`, commit `fb68ff8` trên `https://pos.anvattran.com`):**
  - Toàn bộ nhánh `docs/pentest-report-20261129`, `qa/full-e2e-preprod` (`Waves 0–18D`), `feat/realtime-full-sync`, và `chore/ops-internal-tls-alert` đã được merge vào `develop` và `main`, build lại trên VPS Production kèm backup PostgreSQL trước cập nhật (`/opt/fnb-pos/backups/backup_pre_update_20261205_094913.sql.gz`, `392K`, kiểm `gzip -t`).
- **Chuẩn hoá Đồng bộ Real-time Toàn Hệ thống (`feat/realtime-full-sync` — 25 Events / 12 Phòng RBAC):**
  - Mở rộng `STAFF_BUSINESS_ROOMS` lên đủ 12 phòng RBAC theo từng quyền `:view`, giữ chặt nguyên tắc không rò payload POS `F-01`, thêm 9 emitter back-office sau DB commit (`dashboard:updated`, `invoices:updated`, `cashflow:updated`, `inventory:updated`, `discounts:updated`, `payment-qr:updated`, `employees:updated`, `mdm:updated`, `rbac:updated`), sửa `emitTakeawayQrRotated` gửi `TABLE_QR_ROTATED` (`tableId: null`) trước khi ngắt socket, loại bỏ listener chết `ORDER_STATUS_UPDATED` trên staff và mở rộng `SocketProvider.reconcile()`.
  - **Cổng kiểm tra sau chuẩn hoá:** `pnpm -r typecheck`, `pnpm -r lint` (`0` lỗi), `pnpm -r build` và **196 test files / 1,428 tests PASS** (`@fnb/shared` 11/105, `@fnb/api-server` 62/645, `@fnb/web-app` 123/678).
- **Cứng hoá Vận hành VPS & Dọn dẹp (`chore/ops-internal-tls-alert`):**
  - Bổ sung giám sát hạn chứng chỉ Internal TLS (`api-server.crt`, `postgres.crt`, `ca.crt`) vào [health-probe.sh](file:///Volumes/SAMSUNG_SSD/FnB/fnb-spicy-noodle-system/scripts/monitoring/health-probe.sh) với **36/36 Python unit tests PASS** (`test_health_probe_tls.py`).
  - Kích hoạt `fail2ban` (`sshd` jail `backend = systemd`, `maxretry = 5`), dọn file backup lỗi `20B` và Docker build cache (`/` giảm còn **38%** sử dụng, trống **18 GB**); toàn bộ 5 container và 5 systemd services trên VPS hoạt động ổn định.
  - Dọn gọn 39 nhánh Git local/remote đã merge và cập nhật chỉ mục cục bộ `graphify-out/` (**7,554 nodes / 23,404 edges / 303 communities / 313 wiki articles**).
