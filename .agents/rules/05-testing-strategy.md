---
trigger: model_decision
description: Vitest unit/integration testing, coverage thresholds, and Playwright E2E testing conventions for FnB.
---

# Quy tắc 05 — Kiểm thử

> Áp dụng cho: Mọi Agent viết và chạy test trên `@fnb/shared`, `@fnb/api-server`, `@fnb/web-app`. Toàn bộ monorepo sử dụng **Vitest** (unit/integration) và **Playwright** (E2E).

---

Xem [lệnh chạy theo từng bộ Vitest, Playwright và monitoring](../../docs/development/testing.md) để chọn đúng dữ liệu và môi trường.

## 1. Triết lý Testing & Runner Chuẩn

- **MUST** áp dụng TDD (**Red → Green → Refactor**) cho mọi business logic quan trọng và luôn viết regression test khi sửa bug.
- **Test Runner thống nhất toàn monorepo: `Vitest`** (`vi.fn()`, `vi.mock()`, `vi.spyOn()`). **FORBIDDEN** dùng API của Jest (`jest.mock`, `jest.fn`) vì cả 3 packages đều chạy `vitest run`.

## 2. Phân loại Test & Coverage Targets

| Loại | Ngưỡng khóa (Thresholds) | Vị trí | Tools |
|------|--------------------------|--------|-------|
| Shared Unit Tests | `95 / 92 / 95 / 95` (Stmts/Branch/Funcs/Lines) | `packages/shared/src/__tests__/*.spec.ts` | Vitest (`pnpm --filter @fnb/shared test:coverage`) |
| Backend Unit & Service Tests | `90 / 80 / 90 / 92` (core services ≥ 90%) | `apps/api-server/src/**/__tests__/*.spec.ts` | Vitest + Prisma mocks (`pnpm --filter @fnb/api-server test:coverage`) |
| Frontend Component & Hook Tests | `85 / 76 / 80 / 85` | `apps/web-app/src/**/__tests__/*.{test,spec}.{ts,tsx}` | Vitest + RTL (`pnpm --filter @fnb/web-app test:coverage`) |
| E2E Regression & Responsive Matrix | Chromium Desktop + WebKit Mobile/Tablet/Desktop (17 viewports × 4 scales × 2 themes + `@real` build suite) | `apps/web-app/e2e/**` | Playwright CLI (`pnpm e2e`, `E2E_REAL_ISOLATED=1`) |

Kiểm tra `Monorepo Quality Gate` và `Ops & Monitoring Checks` theo từng sự kiện và đúng SHA. Theo dõi mỗi lượt push lên `develop` hoặc `main` và CI riêng của PR đến khi cả hai job hoàn tất. Nếu Admin bypass khi push, báo cáo cảnh báo và tiếp tục kiểm tra. Chỉ chuyển bước khi cả hai job thành công. Xem [quy trình xử lý khi CI lỗi](../../docs/operations/git-and-vps-deployment.md#git-và-phạm-vi-của-ci).

Ngoài các test TypeScript, CI kiểm cú pháp từng script shell và chạy unit test Python cho monitoring. Job `Ops & Monitoring Checks` phải build API runner Linux amd64 và chạy [hồi quy quyền Handbook](../../scripts/handbook/test-runtime.sh) trên image vừa build. Ba ca tệp chỉ root đọc được phải bị chặn trước khi tạo container Compose. Hai image hợp lệ có ID khác nhau phải khởi động được và khớp đúng từng dịch vụ. Chạy [hồi quy đối chiếu image](../../scripts/handbook/test-deployment.sh) cho cả trước và sau `up`, gồm sai ID từng bên, thiếu hoặc thừa container, dừng và lỗi Docker. Vị trí test frontend theo cấu hình Vite gồm cả file `.test.tsx` nằm cạnh component. Quyền cấp grant sau checkout, MFA tự phục vụ và giới hạn dữ liệu của Lona có thể kiểm bằng test tương ứng với phần source đã đổi. [CI](../../.github/workflows/ci.yml) · [Cấu hình web](../../apps/web-app/vite.config.ts) Khi nâng cấp action, kiểm tra cú pháp workflow bằng actionlint và đối chiếu cảnh báo runtime trong log của cả hai job sau khi push.

## 3. Quy ước Đặt tên Test

- Dùng tên mô tả đọc như specification: `it('should [hành vi mong đợi] when [điều kiện]', ...)` hoặc tiếng Việt rõ ngữ cảnh nghiệp vụ.
- **NEVER** dùng tên mơ hồ: `"should work"`, `"test 1"`.

## 4. Các Kịch bản Test BẮT BUỘC (MANDATORY)

### 4.1. POS, QR Realtime & Discounts:
- `splitKitchen`: chỉ xử lý `kitchen_status = 'NEW'`, phân rã `COMBO` qua `combo_items` về trạm vật lý (`BEP_NAU`, `BEP_CHIEN`, `PHA_CHE`, `BEP_*`), nâng `PENDING → SERVING`, tăng `batch_no`, trả HTTP `200 OK` idempotent `{ tickets: [] }` khi không có món `NEW`, trừ đúng `extraPrice * quantity` khi tính `snapshotBaseUnitPrice`, và xuất `modifierDetails` (`SL = 1` bỏ trống cột SL, `>= 2` hiện `xN` / `xN/món`).
- `allowQuantity` & Topping Multi-Qty: ràng buộc giới hạn cộng dồn `SUM(quantity) <= group.maxSelect`, từ chối `quantity > 1` ở nhóm `allowQuantity = false`, tính đơn giá `Decimal(extraPrice).mul(quantity)`, giữ topping `0đ` trong nhóm `allowQuantity`, và tách dòng giỏ/đơn theo `buildCanonicalModifierKey`.
- `Menu & Nhóm tuỳ chọn (4 chế độ, ID preservation & Món Tạm hết)`: bảo toàn `modifier_groups.id` / `modifiers.id` & `sort_order` qua `PUT /api/v1/menu/products/:id` (chống IDOR `422`), tôn trọng `modifierGroups: []` khi xoá Size đồ uống, ép `0đ` cho `INCLUDED_DEFAULT`/`SUBSTITUTION`, cho phép bỏ chọn nhóm `SINGLE` không bắt buộc, giữ món `isAvailable = false` hiển thị dạng thẻ vô hiệu hoá `Tạm hết` ở POS/Touch/QR (3 chế độ xem) kèm chặn đặt món hết hoặc hết toàn bộ nhóm bắt buộc (`422`), plus E2E + Full-Size Responsive Matrix (`38 viewports × 4 scales × 2 themes`) + `@real` smoke (`menu-modifier-groups-and-out-of-stock-qr-pos.spec.ts`, `menu-modifier-groups-responsive-matrix.spec.ts`, `menu-modifier-groups-smoke-real.spec.ts`).
- `cancelOrModifyItem`: xoá cứng không in phiếu khi còn `NEW`; chuyển `CANCELLED` + in phiếu huỷ khi đã `PRINTED` (`EC-POS-06`).
- `provisionalBill` / `splitProvisionalBill`: giữ `status = 'SERVING'`, xoay vòng `payment_accounts` theo hạn mức Ngày/Tháng/Năm (`+07:00`), fallback priority #1 kèm `qrOverLimit = true` khi tất cả vượt hạn mức; chặn tách đơn khi đơn chỉ còn `<= 1` phần món active (`countActiveOrderUnits` / `canSplitOrderItems` → `409 POS_SPLIT_REQUIRES_MULTIPLE_ITEMS`), vẫn cho tách khi 1 dòng có `quantity >= 2`.
- `checkout` / `splitCheckout`: enforce `chk_order_payment_amounts` (`CASH`/`TRANSFER`/`SPLIT`), kiểm tra cả ba kết quả khi thu trọn đơn tại bàn đang ngồi (trả bàn trống, đôn đơn chờ, giữ bàn không đôn đơn), tăng `discounts.used_count` atomic; chặn `splitCheckout` khi còn `<= 1` phần món active (`409 POS_SPLIT_REQUIRES_MULTIPLE_ITEMS`), UI mở thẳng dialog khi không tách được.
- **POS UX, Touch Bottom Nav, Thời gian ngồi Desktop & Âm thanh QR (`/pos`, `/pos/touch`, `/settings`):** kiểm thử hợp đồng & UI (`order-split.util.spec.ts`, `pos-counter.test.tsx`, `pos-touch-page.test.tsx`, `touch-bottom-nav-customization.test.tsx`, `touch-shell-and-hub.test.tsx`, `store-settings.service.spec.ts`, `qr-voice-announcer.spec.ts`, `mobile-delay-diagnostics.spec.ts`, `pos.controller.spec.ts`), Playwright E2E mock (`pos-ux-enhancements-flow.spec.ts` gồm chuyển cảnh vào/thoát Touch POS không giật/không tự ép fullscreen và kiểm thử pill danh mục Tầng 2), ma trận full-size `38 FULL_RESPONSIVE_VIEWPORTS × Light/Dark × 4 displayScale` trên Chromium & WebKit (`pos-ux-enhancements-responsive-matrix.spec.ts`), và `@real` full-stack smoke (`pos-ux-enhancements-smoke-real.spec.ts`).
- `createOrder`: `TAKEAWAY` (`table_id = NULL`, `takeaway_number ≠ NULL`) vs `DINE_IN` (`table_id ≠ NULL`, `takeaway_number = NULL`).
- POS drafts: create/resume/update/delete without an `orders` or table mutation; stale `expectedRevision` conflicts; submit reads current menu prices, refuses an occupied/missing target while preserving the draft, and replays the same idempotency key without duplicate orders. Include unassigned, DINE_IN, and TAKEAWAY targets.
- Takeaway sequence: atomic allocation across POS create, QR create, split checkout, `TO_TAKEAWAY`, and draft submit; keep issued numbers after MOVE/MERGE and reset only at the Vietnam (`+07:00`) day boundary. Seed from same-day active orders and transfer-log labels.
- `createQrOrder`: chống cross-table IDOR (`403`), hỗ trợ redirect phiên khi đã `MOVE`/`MERGE` (`EC-POS-01`), kiểm tra Wi-Fi/GPS (`QrSecurityService`), `QrNoteGuard` v3 chặn `422 QR_NOTE_CONTAINS_PAID_MODIFIER` (kèm `details.items: [{ itemIndex, modifierId }]`, riêng `BLOCK_AMBIGUOUS` có `modifierId: null`) cho ghi chú chứa đồ gọi thêm chưa chọn hoặc bị khách bỏ chọn lại trên cả `itemNote` và `orderLevelNote` (`DINE_IN` + `TAKEAWAY`, kể cả món 0 modifier kèm topping bán rời `isStandaloneAddonMenuProduct`), đồng thời **tự động tích chọn live (`reconcileQrAutoSelectedModifiers`) giữ nguyên ghi chú** cho các cụm cộng thêm chắc chắn (`comma-list` + từ khoá đầu cụm an toàn `"thêm nấm"` → `"Nấm kim châm"`) và giữ ngữ cảnh chế biến/pha chế hợp lệ + chống false-positive `wantsMorePortions`/`analyzePosOrderNoteFlags`; hỗ trợ ngữ cảnh theo Trạm tầng 1 (`quickNoteChipsByStation`, Drink/Food/Combo/Đồ Ăn Vặt quầy nước) và tự nhận diện tuỳ chọn tính phí mới tạo (`qr-note-guard.util.spec.ts` kèm micro-benchmark `< 250ms / 1000 lượt`, **corpus 164 món seed `qr-note-guard-seed-corpus.spec.ts`**, backend `qr-note-guard.spec.ts` & `store-settings.service.spec.ts`, UI hardening `modifier-selector-sheet.test.tsx` + `qr-note-guard.test.tsx` + `qr-note-guard-settings.test.tsx` + `pos-note-guard-flags.test.tsx` + `use-mobile-keyboard.test.ts` + `sheet.test.tsx`, Playwright E2E mock Chromium + WebKit `qr-note-guard-pos-flow.spec.ts` gồm giả lập bàn phím ảo Android/iOS Option B, `@real qr-note-guard-real.spec.ts`, và **ma trận full-size `qr-note-guard-responsive-matrix.spec.ts`** quét `38 FULL_RESPONSIVE_VIEWPORTS × Light/Dark`, `12 viewports × 4 displayScale`, `14 WebKit mobile viewports` qua `layout-assertions.ts` gồm Rules 17–18 `CHILD_OVERFLOWS_CONTAINER` & `SIBLING_ELEMENT_OVERLAP`), và `qr-pending-check` cho Web Push.
- `discounts`: làm tròn xuống bội `1.000đ`, kế thừa và phân bổ giảm giá khi `split-provisional-bill` / `split-checkout` (`calculateSplitOrderDiscount`), bảo toàn `minOrderAmount` qua `splitCommittedEligibleSubtotal`, trừ đúng 1 lượt `used_count` cho cả cụm đơn và hoàn cụm khi `VOID` hoá đơn cuối (`RetryWithLockedOrders`), khoá đổi ưu đãi sau tách (`409 POS_DISCOUNT_LOCKED_AFTER_SPLIT`) nhưng vẫn cho gỡ, vô hiệu hoá quote cũ (`409 POS_SPLIT_QUOTE_CHANGED`), kiểm tra strict `pos:manualDiscount`, kèm quét responsive `POS discounted split` (`responsive-transaction-states.sweep.ts`) và `@real` smoke (`pos-discount-split-smoke-real.spec.ts`).
- **Xoay vòng bàn 2 lớp (`EC-POS-09`, `tableSeatState = SEATED | DETACHED | QUEUED`):**
  - **Backend (`table-turnover.spec.ts`):** Lớp 1 (`release-table`, `provisional-bill { releaseTable: true }`, `restore-table` & tự động chuyển sang chọn bàn trống khi bàn cũ đã có khách, `checkout`/`void` trên đơn `DETACHED` không giải phóng nhầm bàn khách sau, `DETACHED` được `MOVE`/`TO_TAKEAWAY` nhưng cấm `MERGE`/`SWAP` `409`, khoá QR add-on `409 POS_ORDER_DETACHED_FOR_CHECKOUT`), Lớp 2 (Privacy-first `/public/menu` ẩn `activeOrder`, opt-in `joinCurrentOrder=1` trước khi tạm tính, `409 QR_TABLE_OCCUPIED_MODE_REQUIRED`, `NEW_GUEST` tạo tối đa 1 đơn `QUEUED`/bàn & giới hạn hàng chờ đồng thời, `approve`/`split-kitchen` thiếu `releaseCurrentTableOrder` bị chặn `409` và có cờ thì tách đơn cũ + đôn đơn mới atomic, `merge-into-table`, `QrAutoCancelService` không nhầm trạng thái bàn của đơn `QUEUED`), Cashflow `preview` luôn trả `counterSettlingSummary` kể cả Blind Mode mà giữ nguyên `expectedCashInDrawer`, RBAC `401/403`, và thứ tự khoá dòng canonical `orders -> dining_tables`.
  - **Frontend & E2E (`table-turnover-ui.test.tsx`, `use-qr-session-socket.test.tsx`, `use-pos-cashier-socket.test.tsx`, `app-shell-overdue-banner.test.tsx`, `qr-pending-reminder.spec.ts`):** `WeakMap` đồng bộ `queriedOrderId` khi xác nhận gắn phiên xem trước (`markPublicMenuQueriedOrderId`), chế độ xem trước không gắn nhầm (`qr-preview-confirm-join-btn` / `qr-preview-decline-join-btn`), cô lập socket `order_*` cho khách mới, `QrOccupiedTableChoiceSheet` đảo thứ tự + hộp thoại xác nhận 2 bước (`qr-occupied-confirm-dialog`), `buildOrderAlertDedupKey` chống lặp đôi toast `ORDER_QR_NEW`/`QUEUED` giữa `AppShell` và `usePosCashierSocket`, `QrDetachedCheckoutBanner`, `CounterSettlingStrip` (`data-aging="overdue"`), `TableDualOrderPopover` (kèm `Giờ vào HH:mm · Xp`), `QueuedOrderConfirmDialog`, `RestoreTableDialog`, Touch POS `/pos/touch`, và xác nhận kết ca khi còn đơn `DETACHED`. Playwright đa tác nhân happy + non-happy + `409` race (`table-turnover-qr-pos-flow.spec.ts`), ma trận responsive full-size `38 viewports × Light/Dark × 4 displayScale` gồm cả `qr-occupied-confirm-dialog`, `qr-placed-orders-sheet` preview, thẻ bàn và `TableDualOrderPopover` (`table-turnover-responsive-matrix.spec.ts`), và `@real` full-stack smoke trên PostgreSQL (`table-turnover-smoke-real.spec.ts`).
- **Cửa sổ Tự gộp Nhóm QR & Thanh toán giữ bàn tại bàn (Stories 24 & 25):**
  - **Shared & Backend:** `schemas.spec.ts`, `store-settings.spec.ts`, `audit-diff.util.spec.ts`, `prisma-schema.spec.ts`, `qr-group-join-window.spec.ts`, `menu.service.spec.ts`, `dine-in-table-hold.spec.ts`, `pos.controller.spec.ts` (RBAC 401/403/200), `invoices.service.spec.ts`, `cashflow.service.spec.ts`, `qr-auto-cancel.service.spec.ts`.
  - **Frontend, Emulated Devices & E2E:** `story-24-qr-group-join.test.tsx`, `story-25-dine-in-table-hold.test.tsx`, `story-26-27-held-transfer-and-split-table.test.tsx` (gồm static scan `S26-U03` kiểm mọi key `notify`/`notifyErr`), `thermal-print.test.tsx` & `physical-thermal-printer.test.tsx` (576 dots / 80mm & 384 dots / 58mm), Playwright flow (`qr-group-join-window-flow.spec.ts`, `dine-in-table-hold-flow.spec.ts`, `stories-26-27-28-flow.spec.ts`, `pos-print-layout.spec.ts`), giả lập 3 thiết bị iPhone 13 / Pixel 7 / Zalo-QA (`qr-group-join-emulated-devices.spec.ts`), ma trận full-size `38 viewports × Light/Dark × 4 Display Scales` (`qr-group-join-and-table-hold-responsive-matrix.spec.ts`), và `@real` smoke DB race (`qr-group-join-window-smoke-real.spec.ts`, `dine-in-table-hold-smoke-real.spec.ts`, `stories-26-27-28-smoke-real.spec.ts`).

### 4.2. Table Transfer (`MOVE` / `MERGE` / `SWAP` / `TO_TAKEAWAY` / `SPLIT_TO_TABLE`):
- `MOVE`: `DINE_IN → AVAILABLE` và `TAKEAWAY → AVAILABLE` (`is_takeaway = false` for TAKEAWAY items); bàn đích đang `OCCUPIED` → `409 POS_TABLE_NOT_AVAILABLE`.
- `MERGE`: `DINE_IN → OCCUPIED` và `TAKEAWAY → OCCUPIED` (`is_takeaway = false` for transferred TAKEAWAY items, giữ nguyên `kitchen_status = 'PRINTED'`, gỡ giảm giá đơn nguồn, tính lại tổng đơn đích).
- Khi `MOVE` hoặc `SWAP` đơn liên kết, kiểm tra hóa đơn giữ đi cùng, vẫn `HOLDING` và giữ nguyên `paidAt`.
- `SWAP`: hoán đổi 2 bàn `DINE_IN`; kiểm tra cả bàn giữ với bàn đang phục vụ. Kiểm tra đơn mang về với cả bàn trống và bàn đang phục vụ. Cả hai phải trả `409 POS_TAKEAWAY_CANNOT_SWAP`, không đổi đơn, bàn hoặc điều hướng phiên QR. Kiểm tra tiếp `MOVE` và `MERGE` hợp lệ.
- `SPLIT_TO_TABLE`: kiểm tra giữ trạng thái bếp, còn món tại nguồn, từ chối bàn đích không trống và đơn chưa gỡ giảm giá.
- `TO_TAKEAWAY`: đôn đơn chờ hoặc trả bàn trống khi không có đơn chờ, cấp `takeaway_number` mới, reset `is_takeaway = false`.
- Khoá dòng `SELECT ... FOR UPDATE` theo thứ tự `orders (id ASC)` → `dining_tables (id ASC)`; emit `order:session_redirected` + sinh `kitchenTransferSlip` nếu có món `PRINTED`.

### 4.3. Cashflow & Invoices:
- Kết ca: chỉ cộng `CASH` và `SPLIT.cash_amount`, loại trừ `TRANSFER`, `SPLIT.transfer_amount`, `VOIDED`; chỉ trừ `CASH_DRAWER` (`is_deleted = false`), loại trừ `EXTERNAL`.
- `preview`: bật `blindMode = true` (ẩn tiền lý thuyết) với tài khoản non-SuperAdmin.
- `discrepancy`: `=0 MATCHED`, `>0 SURPLUS`, `<0 SHORTAGE` (bắt buộc `note`), hỗ trợ `compensate` (`cashflow:compensate`).
- Invoices: cấm in lại hoá đơn `VOIDED` (`409`); quy trình sửa PTTT 2 bước (`invoices:update` → `pending_payment_edit` → `invoices:approve`); sắp xếp `sortBy = 'paidAt' | 'orderCode'` × `sortDir = 'asc' | 'desc'`, reset `takeawayPickupStatus = 'NONE'` khi void đơn `TAKEAWAY`.
- Mixed Takeaway, Pre-Paid Waiting Pickup & Invoices Sort (Story 23):
  - **Shared & Backend:** `schemas.spec.ts`, `prisma-schema.spec.ts`, `kitchen-split.spec.ts`, `takeaway-pickup.spec.ts`, `pos.controller.spec.ts` (RBAC 401/403/200), `invoices.service.spec.ts`, `cashflow.service.spec.ts`, `menu.service.spec.ts`.
  - **Frontend & E2E:** `story-23-takeaway-pickup-and-invoice-sort.test.tsx`, Playwright `pos-takeaway-pickup-and-invoice-sort-flow.spec.ts`, `pos-takeaway-pickup-and-invoice-sort-responsive-matrix.spec.ts` (38 viewports × Light/Dark × 4 Display Scales trên Chromium + `webkit-mobile`), và `@real pos-takeaway-pickup-and-invoice-sort-smoke-real.spec.ts`.

### 4.4. Auth, Single-Session, RBAC & WebSocket:
- Chưa xác thực / token hết hạn / phiên bị thu hồi → `401` (KHÔNG phải `403`).
- Thiếu quyền / gọi `@SuperAdminOnly` → `403` (KHÔNG phải `401`); Super Admin bypass toàn bộ.
- `GET /api/v1/mdm/lookup` mở cho mọi `authenticated` user.
- Single-Session: đăng nhập đè phiên đang online không có `force: true` → `409 AUTH_SESSION_CONFLICT_ONLINE`; có `force: true` → phát `session:revoked`.
- `PosSocketGateway`: Staff JWT kiểm tra `activeSessionId`, QR Guest chỉ join `table_session_*` / `order_session_*` (cấm `pos_cashier_room`).

### 4.5. MDM, HR, Schedules, Payroll & UI Preferences:
- Kiểm tra khóa `Ly → ly`, `Mì Cay → mi cay` và tìm mờ bằng `mi cai`. Khi đổi tên phải tính lại khóa. Kiểm tra form chỉ đọc, body gửi khóa trả 422, quản trị tạo trùng trả 409 và tạo nhanh trong giao dịch tái sử dụng ID.
- Kiểm tra tạo và đổi tên qua form và API với `100°C`, `Mì–Cay` và `Sốt Ớt 🌶`. Chặn tên chỉ chứa dấu kết hợp và khóa bắt đầu bằng `__internal_` sau chuẩn hóa.
- MDM `findOrCreate`: `trim()` → Title Case → bỏ dấu + `đ/Đ -> d` + lowercase; tìm kiếm mờ dùng `f_search_norm()`.
- HR: `short_name` & chống trùng `N.V.Anh (#12)`; nhân viên `is_deleted = true` vẫn render xám mờ `(Đã nghỉ)` trên `/schedules` và `/payroll` (kể cả khi chỉ có phiếu ứng lương trong kỳ).
- **Ứng lương & Cột Ghi chú (`/payroll`):** kiểm thử hợp đồng `schemas.spec.ts` & `prisma-schema.spec.ts`, service/controller `payroll.service.spec.ts` + `payroll.controller.spec.ts` (cộng dồn nhiều đợt, `netSalary` âm, bảo toàn `totalSalary` cho Dashboard, độc lập Kết ca, RBAC `401/403/200`, `422`, AuditLog v2), UI Bảng + Thẻ mobile + Dialog (`payroll.test.tsx`, `payroll-and-features.test.tsx`), Playwright E2E (`payroll-advances-and-note-flow.spec.ts`), ma trận full-size 38 viewports × Light/Dark × 4 `displayScale` trên Chromium & WebKit (`payroll-advances-responsive-matrix.spec.ts`), và `@real` full-stack smoke trên DB cô lập (`payroll-advances-smoke-real.spec.ts`).
- Logout: gọi `queryClient.clear()`, xoá token/auth state, **giữ nguyên `ui_preferences`**.

### 4.6. Audit History Before/After & Responsive Matrix:
- **Shared & Backend:** `audit-diff.util.spec.ts`, `audit-change.util.spec.ts`, `session-audit.util.spec.ts`, `audit-log.controller-permissions.spec.ts`, `dashboard.service.spec.ts` cùng test audit của từng module (`pos`, `menu`, `mdm`, `discounts`, `invoices`, `inventory`, `cashflow`, `payment-qr`, `hr-schedule`, `payroll`, `store-settings`, `iam-rbac`). Đảm bảo `metadata.changes`/`context` schemaVersion 2 không chứa secret/base64/JSON thô và che `EMPLOYEES` với người thiếu `employees:update`.
- **Frontend & E2E:** `audit-history-parser.test.ts`, `audit-history-detail-v2.test.tsx`, `audit-history-drawer.spec.tsx`, `dashboard-page.test.tsx` (đạt ngưỡng coverage `>= 95%` trên `src/components/audit-history-drawer/*.{ts,tsx}`), Playwright mock 13 module + Dashboard + `/pos/touch` (`audit-history-responsive.spec.ts`), ma trận full-size 38 `FULL_RESPONSIVE_VIEWPORTS` × Light/Dark × 4 `displayScale` (`audit-history-responsive-matrix.spec.ts`), và kiểm thử full-stack cô lập DB (`@real audit-history-before-after-smoke-real.spec.ts`).

### 4.7. Nghiệm thu responsive POS và QR trước mở bán

- Quét chiều rộng CSS 280–5120 px theo bước 1 px ở 80%, 100%, 125% và 150% cho trạng thái có áp dụng tỷ lệ ứng dụng. Quét chiều cao CSS 240–2880 px theo bước 1 px ở các chiều rộng đại diện ghi trong ma trận. Kiểm đủ 15 mức tỷ lệ trong vùng rủi ro đã chọn trên Chromium và WebKit.
- Ghi tên trạng thái, bộ máy, tỷ lệ, chủ đề, kích thước và bản dựng trong bằng chứng. Kiểm nhãn, chữ, nút, vùng chạm và cuộn đến hành động chính bằng cả phép đo lẫn thao tác. Khi sửa lỗi, chạy lại vùng ảnh hưởng và luồng liên quan trên cả hai bộ máy.
- Kiểm riêng thanh công cụ dưới của trình duyệt khi mới mở tab, khi thu gọn và khi xoay màn hình. Ca `browser-toolbar-responsive.spec.ts` kiểm vị trí và thao tác trên nút thêm món, gửi đơn QR và nút `"In lại toàn bộ phiếu bếp"` ở `LiveInvoicePanel` khi có từ 2 món trở lên (tránh tràn bị cắt bởi `overflow-hidden`), đo theo `VisualViewport` so với đáy cố định (`fixedBottom`) để không đẩy đúp sheet khi trình duyệt tự co viewport. Ghi rõ bằng chứng dùng mô phỏng hay trình duyệt trên thiết bị thật.
- Kiểm cả nút và viền dưới của ngăn kéo, giỏ nổi. Khi có số đo `VisualViewport` bị che thực sự so với đáy cố định, viền phải theo số đo; khi trình duyệt không báo bị che, giữ sheet sát đáy với khoảng đệm an toàn chuẩn (`env(safe-area-inset-bottom)`), không cộng thêm khoảng đệm dự phòng cứng theo User-Agent.
- Ghi bằng chứng từ API cô lập, giả lập hệ điều hành và thiết bị tại quán theo môi trường đã dùng. Thử màn hình khóa, QR giấy, ứng dụng Zalo, máy in và két theo checklist triển khai. [Cách chạy](../../docs/development/testing.md) · [Ma trận nghiệm thu](../../docs/qa/responsive-acceptance-2026-12/README.md).

[Hồi quy kiểm tra chỉ đọc](../../scripts/monitoring/tests/test_runtime_status.py) phải chạy trong bộ unittest monitoring, không phụ thuộc Docker daemon hoặc production. Kiểm cả trường hợp thiếu ID chuẩn, sai ID dù health xanh và lỗi riêng từng đường HTTPS.

**Diễn tập phục hồi định kỳ.** Theo [lịch và tiêu chí DR](../../docs/operations/disaster-recovery.md#lich), kiểm tra SHA-256, gzip, dữ liệu từng bảng, sequence, migration và ràng buộc trước smoke test. Dùng Playwright CLI với Web và API thật trong lab. Ghi thời gian chuẩn bị, lúc health đạt, kết quả nghiệp vụ và thời gian xử lý lỗi. Báo riêng các hạng mục chưa thử và xác nhận dọn lab. Không coi CI xanh là kết quả restore.

## 5. Pre-Completion Checklist

**TRƯỚC KHI** báo cáo hoàn thành bất kỳ thay đổi code nào, Agent **MUST** chạy:

```bash
pnpm -r typecheck
pnpm -r test
pnpm -r lint
```

Và đảm bảo không để lại comment `// TODO`, `// FIXME`, `// placeholder` trong mã nguồn đã sửa.
