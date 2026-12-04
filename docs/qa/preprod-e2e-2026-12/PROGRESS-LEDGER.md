# Sổ Theo Dõi Tiến Độ & Độ Phủ E2E Toàn Hệ Thống (2026-12)

> **Nhánh thực thi:** `qa/full-e2e-preprod`
> **Môi trường:** Local Real-Stack cô lập (`fnb_pos_e2e_audit` 28/28 migrations, API `:3100`, Web `:5174`, Mock TCP `:9191`)
> **Quy ước trạng thái:** `TODO` · `IN_PROGRESS` · `PASS` · `FAIL→FIXED` · `ESCALATED`

## Tổng Quan Theo Wave & Module

| Wave | Module | Tên phân hệ | Trạng thái | Kết quả / Ghi chú |
|:-:|:---|:---|:---|:---|
| 0 | Setup | Lab cô lập, 14-rule layout scanner, Watchdog, Sổ theo dõi | PASS | `fnb_pos_e2e_audit` 28/28 migrations, 39 viewports + 14 rules |
| 1 | M0 | Global Shell, `/login`, Session, Cookie, Logout Invariant 9, 404/Error | FAIL→FIXED | Fixed `PRE-01`, `PRE-02`; 100% pass desktop & 320px/390px Light/Dark |
| 1 | M1 | `/profile`, Avatar Crop, Password Policy 15-128, Self-Service MFA | FAIL→FIXED | Fixed `PRE-02`; full RFC 6238 TOTP + recovery codes + disable verified |
| 2 | M2 | `/rbac`, 14 Nhóm quyền, SuperAdmin TOTP, Realtime Permissions, Audit | FAIL→FIXED | Fixed `PRE-05`; create/edit/reset-pwd TOTP/realtime 403/session history PASS |
| 2 | M3 | `/master-data`, 7 Tabs, Invariant 7 Normalization, `/mdm/lookup` Invariant 8 | FAIL→FIXED | Fixed `PRE-04`; 6 tabs + `KITCHEN_STATION` check, Invariant 7 & 8 PASS |
| 2 | M4 | `/employees`, 1-1 User Link, `short_name`, View vs Update RBAC, Export | FAIL→FIXED | Fixed `PRE-03`, `PRE-04`; shortName collision, summary vs full RBAC, export PASS |
| 3 | M5 | `/schedules`, Matrix 7×ca, `(Đã nghỉ)`, 3-Layer Unsaved Guard, Export | PASS | Matrix `FULL_SHIFT`/`CUSTOM_HOURS` qua đêm `22:00-06:00`, `copy-previous-week`, `(Đã nghỉ)`, 3-layer unsaved guard, mobile day view & RBAC PASS |
| 3 | M6 | `/payroll`, Aggregation từ M5, Config, Override, `Decimal`, Export | FAIL→FIXED | Fixed `PRE-06` (`LonaPet` bubble `320px`), `PRE-07` (Toast close touch), `PRE-08` (Lona bubble close touch); Aggregation `(Đã nghỉ)`, Config, Override + XSS/`400` + `403` & Export PASS |
| 4 | M7 | `/menu`, `/pos/touch/menu`, `/pos/touch/stock-status`, 3-Level & Substitution | FAIL→FIXED | Fixed `PRE-13` (a11y remove btns), `PRE-14` (**P1** COMBO duplicate `childProductId` 500→422 + smart pick); Stations/Categories, 3-level product + substitution, COMBO, Realtime `menu:updated` sync to Touch Stock & Export/Import RBAC PASS |
| 4 | M8 | `/discounts`, 2×3 Matrix, Time/Day/Usage Rules, Locks | FAIL→FIXED | Fixed `PRE-09` (409 inline formError), `PRE-12` (mobile touch targets); `PERCENT`/`FIXED` × `ORDER`/`CATEGORY`/`PRODUCT`, Duplicate 409, Scope Filter, Toggle, Archive/Delete & RBAC PASS |
| 4 | M9 | `/payment-qr`, 20 Banks, Priority Rotation, Limits, Orders Drawer | FAIL→FIXED | Fixed `PRE-10` (sticky footer), `PRE-11` (mobile touch targets); 20 Banks + tooltip + live QR, Priority swap, Orders drawer, `LAST_ACTIVE` guard & RBAC PASS |
| 5 | M10A | `/pos` Split-View vs 3-Tab, 30 Tables, Menu/Options, `PosDraftsPanel` | FAIL→FIXED | Fixed `PRE-15` (tab label overlap), `PRE-16` (Lona occluding Checkout); `>=820` vs `<820` responsive, 30 tables, options, drafts `409` & QR steal, takeaway auto-increment PASS |
| 5 | M10B | `/pos` Delta Split, Table Actions, Discounts, Provisional vs Checkout | FAIL→FIXED | Fixed `PRE-17` (Split +/- a11y), `PRE-18` (QrSecurity sticky footer); Delta split + idempotent, `EC-POS-06`, `MOVE`/`SWAP`/`MERGE`/`TO_TAKEAWAY`, concurrency deadlock, discounts `403`/`409`, split & 2-step checkout, Table/QR dialogs & RBAC PASS |
| 5 | M10C | `/pos/printer`, 3 Drivers, JSON Backup, Tab Sync, Cash Drawer RBAC | PASS | 3 drivers (`BROWSER`/`RAWBT_USB`/`LAN_ESCPOS`), Mock TCP `:9191` & `ESC p` `hasDrawerKick`, JSON export, multi-tab `/pos/touch/printer` sync, 320px audit & `403` RBAC PASS |
| 6 | M11 | `/pos/touch/*` (13 Routes), 4 Board Tabs, Hub, Touch Actions & Subpages | FAIL→FIXED | Fixed `PRE-19` (hide Lona pet on Touch POS + `"Hỏi Lona AI"` menu action); 13/13 Touch routes, `<768px` guard, 4 tabs, drafts/submit/split/checkout & RBAC PASS |
| 6 | M12 | `/q/:token`, `/qr/:token`, QR Mang về, Locks, Cart 4h, 6 Socket Events | FAIL→FIXED | Fixed `PRE-20` (`ModifierSelectorSheet` sticky header/footer), `PRE-21` (`QrCartSheet` 320px), `PRE-22` (Wi-Fi/GPS locks 320px), `PRE-23` (WebKit `modifier-option-*` touch target); Chromium + `webkit-mobile` + live `ego-browser` multi-tab POS↔QR realtime sync, Takeaway QR, Anti-IDOR 403 & Rotated/Wi-Fi/GPS locks PASS |
| 7 | M13 | `/invoices`, Dual Filter, 2-Step Payment Edit, Void + Recalc, Reprint | PASS | Dual filter bar, Detail modal + Reprint, 2-Step payment edit (`thungan` request -> `superadmin` approve/reject), Void `>=10` chars + reprint `409` blocked, Excel export & `320px` PASS |
| 7 | M14 | `/inventory`, Multi-line Combobox MDM, Same-day Edit, Soft Delete | PASS | Multi-line `CASH_DRAWER`/`EXTERNAL`, Supplier & Ingredient MDM auto-create combobox, Same-day Edit, Soft delete, Excel export, `403` RBAC (`adminview`) & `320/390px` PASS |
| 7 | M15 | `/cashflow`, Blind Mode, 9 Denominations, Invariant 6, Compensate | PASS | Blind mode (`thungan`), 9 denominations counter, Invariant 6 (`openingBudget + cashSales - cashImports`) verified, Duplicate settle `409`, Void auto-recalc settled cashflow, Compensate, Excel & `320px` Dark PASS |
| 7 | M16 | `/dashboard`, KPIs, Charts, Daily Item Sales, RBAC `viewProfit` | FAIL→FIXED | Fixed `PRE-24` (raw `POS_COUNTER`/`CASH` leak), `PRE-25` (KPI price nowrap), `PRE-26` (`320px` tabs & view-all btn touch), `PRE-27` (mobile small price wrap); KPI/Charts/DailyItemSales filter+sort/2× Excel/Blind mode `thungan` vs `superadmin` & `320/1024/1366px` PASS |
| 8 | M17 | `/settings` (7 Tabs), Dynamic Theme/Scale/Nav/QR Card/Messages/ErrorGallery | FAIL→FIXED | Fixed `PRE-28` (`ErrorGalleryDialog`), `PRE-29` (`VoiceAnnouncer`/`MessageCatalog` mobile touch); 7/7 tabs, DisplayScale 125%->100%, `QrCardCustomizer`, 5 receipt tabs + `jsQR` EMVCo decode, Realtime `store-settings:updated` to Guest QR, `409 Conflict`, `403` RBAC (`thungan`) & `320px` Dark PASS |
| 8 | M18 | AI Lona Local NLU & 3D Floating Pet, Context Chips, Focus, RBAC | PASS | `LonaFloatingPet`, Drawer accessible focus + input focus retention, Local NLU Vietnamese query + contextual chips, Expand/Reset, `401` RBAC & `320px` Dark / `1366px` Light PASS |
| 8 | M19 | 6 Phiếu in 80mm, Mock TCP `:9191`, Cash Drawer Grant, Audit History 13 Modules | FAIL→FIXED | Fixed `PRE-30` (`AuditHistoryDrawer` `320px` Reset btn); Mock TCP ESC/POS receipt (`hasDrawerKick=false`), Forged `ESC p` `403`, `/pos/print/cash-drawer` `200` (`hasDrawerKick=true`) vs `403` (`adminview`), 13/13 Audit modules API + UI drawers (`1366px` & `320px`) PASS |
| 9 | Matrix | 39 Viewports (`320px–3840px`) × Light/Dark + 12×4 Display Scales + Flows A–D | IN_PROGRESS | Đang kiểm tra |
| 10 | Gate | Typecheck, Lint, Unit/Coverage, Build, Prod Preview Smoke, Cleanup, Report | TODO | — |
