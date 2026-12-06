---
trigger: model_decision
description: Frontend React UX, POS core layout, Base Table (TanStack Table v8), and 80mm thermal receipt printing rules for apps/web-app.
---

# Quy tắc 04 — Giao diện POS, bảng dữ liệu và in nhiệt

> Áp dụng cho: Mọi Agent chỉnh sửa `apps/web-app/`. Đồng bộ với Stories 08–21 (`StoreSettings`, `PrintTemplates`, `MessageCatalog`, `Discounts`, `Physical Thermal Printer`, `POS Touch Shell & Hub`).

---

## 1. Core Layout, Store Settings Động & UI Preferences

### Sidebar & Navbar (Desktop Shell — `AppShell`)
- **Sidebar (trái):** Resizable (`180px–480px`), hỗ trợ thu gọn (`sidebarCollapsed`), tuỳ biến tên/thứ tự nhóm menu cấp cửa hàng (`navLabels`, `navGroupLabels`, `navOrder`, `navGroupOrder`) áp dụng cho mọi tài khoản. Các thứ tự cá nhân cũ trong `users.ui_preferences` được giữ nhưng không ghi đè cấu hình cửa hàng. **CHỈ** hiện màn hình mà user có quyền `view = true` (hoặc `isSuperAdmin`).
- **Navbar (trên):** Command Palette (`Ctrl+K` / `Cmd+K`, lọc tuyệt đối theo RBAC), chuyển nhanh POS Cảm ứng, tuỳ chỉnh giao diện cá nhân (`ThemeSwitcherPopover` không yêu cầu phân quyền), điều khiển cảnh báo âm thanh/Web Push, Avatar dropdown (`Hồ sơ tài khoản`, `Đăng xuất`).
- **Trang Hồ sơ (`/profile`):** JOIN `employees` + `users`; `Chức vụ` & `Chuyên môn` readonly; cho phép sửa thông tin cá nhân/ngân hàng, tải/xoá Avatar (`/api/v1/profile/avatar`), đổi mật khẩu (`PATCH /api/v1/profile/password`), tuỳ chỉnh giao diện cá nhân (`Sáng/Tối/Theo thiết bị`, Preset/Custom màu), xem phiên hiện tại, và **Đặt lại loa và thanh bên**.
- **Cài đặt Cửa hàng Động (`/settings`):** Áp dụng động qua `StoreSettingsProvider` (7 `THEME_PRESETS` với mặc định `#C86428` Cam Đất & `defaultTheme: 'system'`, `brandColor`, `primaryTextColor`, `accentTextColor`, `priceColor`, `pageHeaders`, `displayScale` `80%–150%`, `logo`/`favicon`/`qr-logo`, `qr.backgroundPatternEnabled`, `qr.menuLayout` (`expanded` / `horizontal` / `sidebar`), 5 mẫu `printTemplates`, `qrCard`, và `messages` catalog).

## 2. Logout Behavior (Hard Invariant 9)

Khi bấm Đăng xuất, thực hiện **ĐÚNG** thứ tự:
1. `queryClient.clear()` → xoá sạch bộ nhớ đệm API dữ liệu nghiệp vụ.
2. Xoá auth tokens & Zustand auth state (`auth.store.ts`).
3. **FORBIDDEN** xoá `ui_preferences` (`theme`, `themeFollowStore`, `themeCustomization`, `sidebarWidth`, `columnWidths`, `displayScale`, `navOrder`, `navGroupOrder`, `sidebarCollapsed`, `voiceAlertEnabled`) khỏi `localStorage` và DB.
4. Khi tài khoản thay đổi `ui_preferences`, đồng bộ đa thiết bị qua `account:preferences_updated` và sync khi focus lại cửa sổ.

## 3. BaseTable Component (`apps/web-app/src/components/base-table/`)

- Xây dựng trên **TanStack Table v8** với `columnResizeMode: 'onChange'`, dùng **CSS Variables + `requestAnimationFrame`** (60fps, debounce `500ms` lưu vào `localStorage` & `PATCH /api/v1/profile/ui-prefs`).
- Hỗ trợ 2D touch pan mượt trên thiết bị di động/tablet và nâng cấp biến thể `touch-ui:` khi chạy trong Touch Shell.
- Hỗ trợ tìm kiếm tiếng Việt không dấu (chuẩn hoá đồng bộ với backend `f_search_norm`), bộ lọc kép tách bạch, phân trang server-side và xuất Excel (`src/lib/excel-export.ts`).
- **Lưu ý quy tắc phân biệt tìm kiếm ở `/inventory`:** Thanh tìm kiếm trên BaseTable dùng để **lọc lịch sử**; Combobox trong Drawer bên phải dùng để **tìm/tạo mới Nguyên liệu & Nhà cung cấp** qua `GET /api/v1/mdm/lookup`.
- **Master Data (`/master-data`):** Quản trị 7 danh mục chuẩn hoá (`POSITION`, `SPECIALTY`, `INGREDIENT`, `UNIT`, `SUPPLIER`, `MENU_CATEGORY`, `KITCHEN_STATION`).
- **Phân quyền (`/rbac`):** Tách riêng **Drawer Thông tin tài khoản** (`PUT /api/v1/users/:id`) và **Drawer Phân quyền** (`PUT /api/v1/users/:id/permissions`); hàng Super Admin luôn readonly/disabled.
- **Toast & Overlays:** Bấm tắt toast góc màn hình **KHÔNG** được làm đóng Dialog/Drawer/Dropdown đang mở (`utils/toast-target.ts`).
- **Audit History Drawer & Detail Modal (`components/audit-history-drawer/`):**
  - Drawer dùng chung cho 13 phân hệ quản trị + nút bấm trực tiếp trên thẻ `"Nhật ký Hệ thống gần đây"` của `/dashboard` (`dashboard-insights-row.tsx`) mở `AuditHistoryDetail` (`"Chi tiết thao tác"`); **KHÔNG** gắn nút lịch sử lên thanh header `/pos/touch`.
  - `audit-history-parser.ts` chuẩn hoá cả `schemaVersion: 2` (`changes` Trước/Sau phân nhóm + `context` cho `EVENT`) lẫn bản ghi cũ (`SETTINGS` `{ before, after }` qua `diffStoreSettings()`, upload/xoá tài nguyên ảnh, `INVOICES` đổi PTTT, `voidReason`/scalar cũ), ẩn mã lý do nội bộ kiểu `UPPER_SNAKE_CASE` khi `context` đã có bản dịch tiếng Việt, và hiển thị thông báo rõ ràng khi bản ghi cũ trước nâng cấp không có ảnh chụp Trước/Sau.
  - Danh sách dài (`collapsible: true`) dùng nút `Xem đầy đủ` / `Thu gọn` đạt touch-target; nút `Đặt lại` và ô chọn lọc thao tác (`AUDIT_MODULE_CONFIG`) đạt `>= 32px` ở mọi viewport; khung lọc đặt trong `SheetBody` để footer phân trang không tràn khỏi màn `320px` ở `displayScale = 150%`. Dùng `text-primary-text` (NEVER `text-primary`). `EMPLOYEES` hiển thị thông báo khoá quyền khi người xem thiếu `employees:update` & `!isSuperAdmin`.

## 4. POS Desktop (`/pos`) & POS Cảm ứng Touch Shell (`/pos/touch/*`)

### 4.1. POS Desktop Split-View (`/pos`)
- **POS Desktop (`/pos`):** Bố cục Split-View (`>= 820px` dùng `clamp(...)` giữ tỷ lệ hợp lý trên 80%–150% scale; `< 820px` chuyển sang 3 tab `Bàn · Món · Đơn`). Bảng bàn, khu Mang về và Live Invoice Panel dùng chung hook `usePosWorkspace` với Touch POS.
- **Mobile 3-Layer Alert Banner (`mobile-alert-controls.tsx` & `use-mobile-order-alerts.ts`):** Banner kích hoạt loa trên di động render **in-flow** (`shrink-0`, **FORBIDDEN** `fixed` đè lên nút thao tác) và chỉ mở khoá âm thanh thụ động ở sự kiện `click`/`keydown` (**NEVER** `pointerdown`/`touchend`) để tránh thu gọn banner giữa lúc chạm làm trượt mục tiêu nút bấm trên iOS/WebKit.
- **POS Desktop Detail & Thực đơn (`/menu`):**
  - Drawer cấu hình món (`ProductFormDrawer`) dùng chiều rộng co giãn responsive (`min(XXvw, ...)`), bảo vệ thay đổi chưa lưu (`Unsaved Changes Guard` chỉ bật khi `isDirty`), và tổ chức Mục **2. Các Nhóm Tuỳ Chọn Trong Sản Phẩm** theo **4 chế độ tường minh** (`SINGLE` Chọn 1 · `MULTI` Chọn nhiều · `INCLUDED_DEFAULT` Có sẵn mặc định 0đ · `SUBSTITUTION` Thành phần chính đổi món 0đ) kèm cache khôi phục khi đổi mode, nút đẩy thứ tự `↑/↓`, nhân bản nhóm, chép từ món khác, xem thử POS & QR tương tác, dãy mẫu nhanh theo khu vực bếp (`✓ Đã thêm`), tự thu gọn khi `>= 3` nhóm và tự mở card lỗi khi lưu.
  - Bảng `/menu` và xuất Excel dùng nhãn **`Tạm hết`** (khi `isAvailable = false`), chỉ dùng `Đang ẩn` cho trạm/danh mục con đang ẩn.
  - Trên **POS Desktop** (`/pos`), **POS Cảm ứng** (`/pos/touch`) và **Khách QR** (`/q/:token`), giữ hiển thị đầy đủ các món `isAvailable = false` hoặc hết toàn bộ tuỳ chọn bắt buộc dưới dạng thẻ vô hiệu hoá **`Tạm hết`** (`data-orderable="false"`), đồng thời cho phép bỏ chọn khi bấm lại mục đang chọn ở nhóm `SINGLE` không bắt buộc (`!isRequired && maxSelect === 1`). Trái: Sơ đồ bàn (`AVAILABLE` / `PENDING` / `OCCUPIED`) + khu Mang về (`MV-#`) và Thực đơn 3 tầng động (Cấp cay, Size M/L, Auto-Check, Đổi món chính, Topping, cờ `Gói mang về` từng món).
- Phải: `LiveInvoicePanel` theo từng lượt gọi (`batch_no`), áp/gỡ giảm giá, `[Tách đơn]`, `[In lại bếp]`, `[Chuyển/Gộp/Đổi bàn/Mang về]`, `[In tạm tính / Tạm tính tách đơn]`, `[Thanh toán / Tách thanh toán]`. Khi đơn không còn `PENDING`/`SERVING`, bắt buộc khoá/ẩn toàn bộ nút thao tác ghi.
- Giỏ chưa gửi có thể bắt đầu từ bàn, từ Mang về hoặc chưa gán bàn; phải có mục riêng để lưu/resume/xoá giỏ đã lưu trên mọi máy POS. Draft hiển thị giá hiện tại để tham khảo nhưng backend chỉ chốt giá mới nhất lúc tạo đơn. Trước khi gửi phải chọn bàn vật lý còn trống hoặc Mang về. Draft không chiếm trạng thái bàn hay xuất hiện trong danh sách đơn/QR khách. Khi TAKEAWAY được MOVE/MERGE vào bàn, các món chuyển phải có `is_takeaway = false` để phiếu bếp không còn nhãn `[MANG VỀ]`.
- Với đơn TAKEAWAY đang mở, thao tác bàn trên invoice gọi nhãn **`Gán bàn`** và mở picker MOVE hiện có; tiếp tục dùng kiểm tra bàn trống và flow in thông báo đổi bàn đã có.

### 4.2. POS Cảm ứng Toàn màn hình kiểu iPOS (`/pos/touch/*` — Stories 20 & 21)
- Kích hoạt chế độ kiosk (`data-pos-touch="true"`, Tailwind variant `touch-ui:`, Screen Wake Lock), ẩn Sidebar/Navbar của `AppShell`.
- **Sơ đồ 4 Tab trên `/pos/touch`:**
  - `Tất cả` *(mặc định)*: Ô `Giỏ chưa gán bàn` → các giỏ `Lưu tạm` → ô `+ Đơn mang về mới` → các thẻ `Mang về #NN` → các thẻ `Bàn 01..N`. Ô `Giỏ chưa gán bàn` chỉ xuất hiện một lần trong lưới.
  - `Phòng bàn`: Chỉ lưới bàn vật lý.
  - `Mang về`: Ô `Giỏ chưa gán bàn` → ô `+ Đơn mang về mới` → đơn mang về đang phục vụ. Ô `Giỏ chưa gán bàn` chỉ xuất hiện một lần trong lưới.
  - `Lưu tạm`: Ô `Giỏ chưa gán bàn` ở đầu lưới, sau đó là danh sách giỏ đã lưu; hiển thị số lượng và empty state, chọn thẻ để mở lại; hủy giỏ bên trong theo quyền `pos.deleteDrafts`. Ô tạo giỏ chỉ xuất hiện một lần.
- `Giỏ chưa gán bàn` mở giỏ mới chưa gán đích; có ở `Tất cả`, `Mang về` và `Lưu tạm`, không có ở `Phòng bàn`. Sau khi lưu thành công, POS Touch tự chuyển sang tab `Lưu tạm`. Draft dùng cùng state hook với Desktop và không tạo `orders` trước khi bấm gửi.
- **TouchShellLayout & Thanh đáy 4 nút (`Bán hàng · Hoá đơn · Kết ca · Quản lý`):** Tự động ẩn khi ở màn gọi món/tính tiền (`TouchOrderScreen`).
- **Trung tâm Quản lý (`/pos/touch/hub`) & 2 màn cảm ứng chuyên biệt:**
  - `/pos/touch/stock-status`: Báo hết món & topping 1 chạm (`menu` permission).
  - `/pos/touch/printer`: Cấu hình máy in & mở két tiền (`pos.view`, nút **Mở két tiền** thủ công yêu cầu xác nhận 2 bước và quyền `pos.openCashDrawer || settings.update || isSuperAdmin`).
  - Tái sử dụng các màn sẵn có qua `React.lazy()` trong `router.tsx` (tuân thủ Invariant 1): `/pos/touch/dashboard`, `/pos/touch/invoices`, `/pos/touch/cashflow`, `/pos/touch/inventory`, `/pos/touch/menu`, `/pos/touch/discounts`, `/pos/touch/payment-qr`, `/pos/touch/settings`, `/pos/touch/profile`.

## 5. QR Order Page (`/q/:token` & `/qr/:token` — Mobile-first)

- Hỗ trợ cả đường dẫn ngắn `/q/:token`, đường dẫn đầy đủ `/qr/:token`, và **QR Mang về** (`guestSessionToken`).
- **Chống bỏ sót đồ gọi thêm trong Ghi chú (`QrNoteGuard`) & Sheet Ghi chú mặc định QR:**
  - Mọi món trên trang QR (kể cả món chưa có nhóm tuỳ chọn `modifierGroups.length === 0`) khi bấm đều mở `ModifierSelectorSheet` để khách có thể chọn số lượng và nhập ghi chú tuỳ thích trước khi thêm vào giỏ (ghi chú là tuỳ chọn; với món 0 tuỳ chọn dùng tiêu đề phụ `"Chọn số lượng hoặc thêm ghi chú theo ý bạn"` và catalog hướng dẫn `qr.noteGuard.helperHintNoModifiers` / `qr.noteGuard.helperHintDrinkNoModifiers`, `maxLength={500}`). Riêng CTA 1 chạm `"Thêm ..."` trong cảnh báo ghi chú Mang về (`handleQuickAddStandaloneProduct`) giữ nguyên thêm thẳng vào giỏ không mở sheet.
  - Trên **POS Desktop** (`/pos`) và **POS Touch** (`/pos/touch`), giữ nguyên thêm nhanh 1 chạm khi bấm món 0 tuỳ chọn; khi bấm `"Chạm để sửa món"` / biểu tượng bút sửa dòng nháp hoặc món `NEW`, `ProductOptionsDialog` hiển thị thêm dãy chip gợi ý nhanh 1 chạm (`pos-quick-note-chips`), nhãn & placeholder theo trạm (`resolveQrNoteProductContext`, `resolveQrQuickNoteChipsForProduct`), `maxLength={500}`, và không bật cảnh báo chặn của QR.
  - Trong `ModifierSelectorSheet` (`itemNote`) và `QrCartSheet` (`takeawayNote`), sử dụng `resolveQrNoteProductContext` + `resolveQrQuickNoteChipsForProduct` để đổi động tiêu đề/placeholder/sub-title (`Ghi chú chế biến` / `Ghi chú pha chế` / `Ghi chú đồ uống` cho danh mục đóng chai/lon `Nước Ngọt - Bia - Rượu` / `Ghi chú chế biến & pha chế`, kèm ngoại lệ danh mục *Ăn vặt* tại quầy nước) và chip gợi ý theo Trạm tầng 1 (`quickNoteChipsByStation` / `DEFAULT_QR_QUICK_NOTE_CHIPS_PACKAGED_DRINK` / fallback `quickNoteChips`); dùng icon phi-AI (`PlusCircle`, `ListChecks`, `FlaskConical`, không dùng `Sparkles`).
  - **Tự động tích chọn live & bảo toàn ghi chú (QrNoteGuard v3):** Trên `ModifierSelectorSheet`, các tuỳ chọn tính phí khớp chắc chắn (bao gồm kế thừa chuỗi dấu phẩy `"Lấy thêm tôm, trứng, nấm"` và từ khoá đầu cụm duy nhất an toàn `"thêm nấm"` → `"Nấm kim châm"`) được **tự động tích chọn** qua `reconcileQrAutoSelectedModifiers` sau `300ms` debounce (cộng kích hoạt tức thì khi `onBlur` / `handleSubmit` để cập nhật giá chính xác trước khi thêm giỏ) trong khi **giữ nguyên văn `itemNote`** trên UI, màn hình POS và phiếu bếp 80mm; hiển thị dải xanh ngọc (`qr-note-guard-auto-selected-card`) kèm nút `Bỏ chọn`. Nếu khách chủ động bỏ chọn lại tuỳ chọn vừa tự động tích mà không sửa ghi chú → không tự ép lại, bật card cảnh báo hổ phách (`qr-note-guard-blocking-card` với `Chọn lại` / `Xoá khỏi ghi chú`) và vô hiệu hoá nút xác nhận. Với từ khoá ngắn khớp `>= 2` tuỳ chọn (`BLOCK_AMBIGUOUS`), hiển thị nút chọn 1 chạm (`qr-note-guard-disambiguate-btn`). Tại cấp giỏ Mang về (`QrCartSheet`), giữ xác nhận 1 chạm (`+ Thêm <Topping>` / `Xoá khỏi ghi chú`).
  - **Layout stacked mobile-first & Bàn phím ảo Mobile (Option B):** Mọi card cảnh báo/tự động chọn trong `ModifierSelectorSheet` và `QrCartSheet` dùng bố cục xếp dọc trên màn nhỏ (`flex-col`, nhóm nút `min-[420px]:flex-row flex-wrap`), lưới tuỳ chọn `grid-cols-1 min-[340px]:grid-cols-2 sm:grid-cols-3`, `min-w-0 flex-1 overflow-hidden break-words` và nút footer `h-auto min-h-12 whitespace-normal`; bảo đảm không tràn ngang hay đè chữ từ `320px` đến `3840px` và ở `displayScale` `80%–150%`. Để tránh bàn phím ảo trên Android Chrome/Brave và iOS Safari đẩy trôi header hoặc cắt nửa nút CTA đáy sheet, [index.html](../../apps/web-app/index.html) khai báo `interactive-widget=resizes-content`, [use-mobile-keyboard.ts](../../apps/web-app/src/hooks/use-mobile-keyboard.ts) kết hợp [sheet.tsx](../../apps/web-app/src/components/ui/sheet.tsx) tự ghim `SheetContent side="bottom"` nằm trọn phía trên `visualViewport` (tương thích `--page-zoom`), thu gọn `SheetHeader` (giữ badge giá live, giữ `SheetDescription` trong `sr-only`), hiện nút 1 chạm `Xong` (`SheetKeyboardDoneButton`) cạnh ô ghi chú và tạm ẩn thanh footer cố định cho tới khi bàn phím hạ xuống. Mọi thông báo toast dùng `useAppMessages().notify(...)`.
- **Cảnh báo ghi chú trên POS Desktop & Touch POS:** `LiveInvoicePanel` và `TouchCartPanel` hiển thị banner + huy hiệu `Kiểm tra ghi chú` cho món `NEW` thuộc đơn `QR_CODE` có ghi chú nghi vấn/mơ hồ (`analyzePosOrderNoteFlags`), mở thẳng dialog chỉnh sửa khi bấm và không chặn thu ngân.
- **Thực đơn 3 chế độ xem & Thẻ món tối giản:** Thanh công cụ 1 dòng gồm ô tìm kiếm thu gọn bên trái và 3 nút đổi nhanh kiểu xem (`expanded` Mở rộng mặc định · `horizontal` Cuộn ngang 2 hàng · `sidebar` Danh mục cột trái + 2 cột món kèm nút `+`). Hai chế độ mới chia nhóm theo danh mục kèm Scroll-Spy tự sáng danh mục đang xem; thẻ món QR bỏ dòng phụ mô tả và dòng gợi ý `Tuỳ chọn: ...` để tối ưu diện tích và giữ cỡ chữ lớn dễ đọc.
- Không yêu cầu JWT; hỗ trợ kiểm tra Wi-Fi/GPS (`QrSecurityService`).
- Lắng nghe Socket.io: `order:status_updated`, `order:session_redirected`, `order:qr_auto_cancelled`, `qr:order_notice` (thông báo tức thời tự tắt sau ~6s, nút `✕` `>= 44×44px`, không replay sau F5), `table:qr_rotated` (khoá phiên QR cũ tức thì cho cả bàn vật lý lẫn QR Mang về `tableId: null`), `menu:updated`, `store-settings:updated`, và đồng bộ lại khi quay về foreground (`visibilitychange`).
- **Cô lập màn hình báo lỗi Khách QR & Lona Pet (`error-display/`):** `isGuestQrPathname()` nhận diện cả `/q`, `/q/:token`, `/qr`, `/qr/:token` trên toàn bộ 4 lớp xử lý lỗi (`NotFoundPage`, `RootRouteErrorElement`, `AppErrorBoundary`, `QueryProvider`) để lỗi mạng/chunk/404 của khách QR luôn hiển thị giao diện khách riêng, không lộ nút quay về `/pos` hay `/dashboard`. Khi bất kỳ màn hình lỗi hệ thống (`SystemErrorView` / `RouteErrorFallback`) nào đang hiển thị, `useHasActiveErrorView()` ẩn `LonaFloatingPet` để tránh che khuất nút hành động trên viewport `<= 1366×768`.
- **TanStack Query `networkMode: 'always'`:** Khi mất mạng không treo nút gửi, báo toast lỗi rõ ràng và bảo toàn giỏ hàng.

<a id="in-nhiet-va-ket-tien"></a>

## 6. In nhiệt 80mm Đa Nền tảng & 5 Mẫu Phiếu Tuỳ biến (Stories 16 & 19)

### 3 Chế độ In Vật lý (`src/components/print-slips/`):
1. **Browser Kiosk (`BROWSER`):** `#thermal-print-container` + `@page { size: 80mm auto; margin: 0; }` + `break-after: page` + Chrome/Edge `--kiosk-printing`.
2. **Android POS USB (`RAWBT`):** Cho máy `iMin D3-505` (Android 11) cắm cáp USB tới máy in nhiệt `iPOS.vn iTP6` (80mm / 576 dots) qua RawBT Print Service, gửi byte ESC/POS trực tiếp.
3. **LAN ESC/POS (`LAN_ESCPOS`):** Gửi payload ESC/POS qua `POST /api/v1/pos/print/lan-escpos` tới IP máy in cổng TCP `:9100`.
- Lệnh mở két tách khỏi dữ liệu in, kể cả khi in lại hóa đơn tiền mặt. Mở thủ công qua `POST /api/v1/pos/print/cash-drawer` yêu cầu `pos:openCashDrawer || settings:update || isSuperAdmin`. Mở theo thanh toán qua `POST /api/v1/pos/orders/:id/cash-drawer` dùng quyền `pos:checkout` và quyền một lần trong hai phút, gắn với hóa đơn có tiền mặt và phiên đã trả tiền. Với tách đơn, dùng ID hóa đơn vừa thanh toán. Máy chủ chọn đích két LAN, ghi nhận lượt sử dụng trước khi gửi lệnh và ghi audit kết quả. Khi gửi lỗi hoặc chưa rõ thiết bị đã nhận lệnh, yêu cầu lặp không tự mở lại. RawBT trực tiếp cần ranh giới quản trị thiết bị Android.

### 5 Mẫu Phiếu Chuẩn (Cấu hình động qua `storeSettings.printTemplates`, cỡ chữ `6pt–16pt` bước `0.5pt`):
1. `kitchen` — Phiếu tách bếp cắt rời từng trạm (`BEP_NAU`, `BEP_CHIEN`, `PHA_CHE`, `BEP_*`, nhãn `GỌI THÊM - LƯỢT N`, nhãn `[MANG VỀ]`). Quy tắc hiển thị SL tuỳ chọn: topping có `quantity === 1` để trống cột SL (`data-print-kind="text"`); topping có `quantity >= 2` hiển thị căn phải (`data-print-kind="pair"`, `data-print-indent="1"`) là `xN` khi món chính có `qty === 1` và `xN/món` khi món chính có `qty >= 2`. Trên tạm tính (`provisional`) và hoá đơn (`official`) chỉ gắn hậu tố `xN` từ `2` trở lên.
2. `tableTransfer` — Phiếu thông báo đổi/gộp/chuyển bàn (`EC-POS-04`).
3. `kitchenCancel` — Phiếu báo huỷ món đã in bếp (`EC-POS-06` Nhánh B).
4. `provisional` — Phiếu tạm tính kèm mã VietQR động xoay vòng (giữ nguyên `SERVING` — Invariant 4).
5. `official` — Hoá đơn thanh toán chính thức (`PAID`, cấm in lại hoá đơn `VOIDED`).

## 7. Unsaved Changes Guard (`/schedules`)

- Bắt buộc duy trì đồng thời: `window.addEventListener('beforeunload', ...)` + React Router navigation blocker + hộp thoại xác nhận khi đổi tuần chưa lưu.

## Chính sách cấu hình cửa hàng dùng chung & Tuỳ biến Giao diện

- Display scale (80–150%, gồm điện thoại và Touch POS) và thứ tự menu/nhóm luôn lấy từ Store Settings; không dùng override cá nhân cũ.
- **Giao diện (Light Kem Ấm dịu mắt `#F3F0EA` / Dark Than Ấm `#181513`) & Màu sắc cá nhân:** Store Settings giữ bộ mặc định thương hiệu quán (`#C86428`, `defaultTheme: 'system'`); mọi tài khoản được tự do đổi `Sáng / Tối / Theo thiết bị` (tự động đổi theo `prefers-color-scheme`; icon `Theo thiết bị` đổi theo độ rộng màn hình `<768px` / `768–1023px` / `>=1024px`), bật/tắt **hoạ tiết nền ẩm thực** cho toàn bộ canvas POS (kế thừa từ `qr.backgroundPatternEnabled`, ẩn khi `@media print`), chọn 1 trong 7 Chủ đề gợi ý hoặc tuỳ chỉnh 4 màu nhận diện cho riêng mình không cần phân quyền (lưu `users.ui_preferences` + `localStorage`, đồng bộ qua `account:preferences_updated`, có nút quay về mặc định quán, giữ nguyên khi đăng xuất theo Invariant 9).
- **QR khách:** Giữ bảng màu thương hiệu quán, hỗ trợ nút đổi nhanh `Sáng / Tối / Theo thiết bị` có viền nhấn màu chủ đạo ngay trên header QR (lưu `fnb-qr-guest-theme` trong `localStorage`, icon `Theo thiết bị` đổi theo độ rộng thiết bị, mặc định dùng `qr.theme = 'system'` theo OS và tự đổi khi OS đổi), nút đổi 3 kiểu xem menu (`expanded` / `horizontal` / `sidebar`, lưu `fnb-qr-guest-menu-layout` trong `localStorage`, mặc định lấy `qr.menuLayout = 'expanded'` từ Store Settings), kèm hoạ tiết nền doodle ẩm thực Light/Dark (`qr-food-pattern-light.svg` / `qr-food-pattern-dark.svg`, điều khiển qua công tắc chung `qr.backgroundPatternEnabled`).
- Giỏ QR lưu món, số lượng và tuỳ chọn theo mã QR tối đa bốn giờ kể từ lần sửa các mục trong giỏ. Ghi chú món và ghi chú đơn chỉ giữ ở trang đang mở tới khi gửi. Khi nạp ứng dụng, dọn bản nháp quá hạn và bỏ ghi chú khỏi dữ liệu cũ.
- Settings, danh mục thông báo và toàn bộ các phân hệ staff (`SocketProvider.reconcile()`) đồng bộ authenticated khi socket connect/reconnect, trở lại foreground (`visibilitychange`), mạng `online`; Settings & thông báo còn làm mới mỗi 60 giây foreground; giữ cache khi offline. Riêng `admin-store-settings` invalidate với `refetchType: 'none'` để giữ draft quản trị và phiên bản `expectedUpdatedAt` cho 409.
- Trên header Bán hàng cảm ứng, Super Admin hoặc người có `pos.openCashDrawer` có nút mở két một chạm. Trong Máy in cảm ứng, nút thủ công cần xác nhận và chấp nhận thêm `settings.update`. [Header](../../apps/web-app/src/components/touch-shell/touch-cash-drawer-button.tsx) · [Màn máy in](../../apps/web-app/src/features/store-settings/components/touch-printer-page.tsx)
- Chỉ Super Admin hoặc tài khoản có `pos.configureDevicePrinter` chỉnh/khôi phục/xuất-nhập phần cứng tại Settings, `/pos/printer` và `/pos/touch/printer`; tài khoản khác xem và in bằng cấu hình có sẵn, quyền mở két giữ nguyên. Cấu hình local (gồm tên thiết bị cục bộ) lưu theo origin/browser profile, đồng bộ tab, giữ khi đổi tài khoản/logout; đây là UI permission, không chống DevTools.
- Nội dung/cấu hình giọng nói chung ở Settings; bật/tắt loa cá nhân ở profile và toolbar.
