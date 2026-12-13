# CHECKLIST NGHIỆM THU PHẦN CỨNG & MÔI TRƯỜNG THỰC TẾ TẠI QUÁN (HARDWARE UAT)

> Tài liệu này liệt kê **duy nhất** các hạng mục phụ thuộc vào phần cứng vật lý, hệ điều hành di động hoặc hạ tầng mạng thực tế tại quán không thể giả lập tuyệt đối bằng trình duyệt / Mock TCP tự động, cần chủ quán hoặc nhân viên chạy kiểm tra thực địa 15 phút trước khi mở bán ca đầu tiên.

---

## 1. Máy In Nhiệt 80mm & Hộp Đựng Tiền (RJ11 Cash Drawer)

- [ ] **Driver LAN ESC/POS (`:9100`):**
  - Bật máy in Xprinter/Zywell 80mm thực tế tại quầy và thu ngân.
  - Mở `/pos/printer` (hoặc `/pos/touch/printer`) → chọn Driver `LAN_ESCPOS` → nhập đúng IP tĩnh nội bộ của máy in tại quán → bấm **"In thử phiếu mẫu 80mm"**.
  - Kiểm tra thực tế trên cuộn giấy nhiệt: chữ tiếng Việt có dấu **UTF-8 sắc nét** (không lỗi ô vuông font), **mã QR Napas247 VietQR quét được bằng app ngân hàng**, và dao cắt giấy **cắt gọn cuối phiếu** (`GS V 66 0`).
- [ ] **Mở két tiền tự động & thủ công (RJ11 Kick `ESC p`):**
  - Cắm dây RJ11 từ đáy máy in vào hộp két tiền mặt.
  - Thanh toán 1 đơn thử `Tiền mặt (CASH)` hoặc bấm nút **"Mở két"** trên POS → xác nhận lẫy két bung mở ngay lập tức.
  - Bắt buộc kiểm tra hộp két **KHÔNG** tự bật khi in đơn bếp tách trạm (`split-kitchen`), in lại hoá đơn (`reprint`) hoặc thanh toán thuần `Chuyển khoản (TRANSFER)`.
- [ ] **Driver RawBT (Android Tablet/Phone):**
  - Cài app **RawBT** trên máy Android thu ngân và kết nối máy in Bluetooth/USB.
  - Chọn Driver `RAWBT_USB` tại `/pos/printer`, thử in phiếu tạm tính + bấm "Mở két" → xác nhận app RawBT bật chế độ lắng nghe nền & nhả giấy chuẩn khổ 80mm.
- [ ] **Driver Trình duyệt (`BROWSER` / AirPrint trên iPad/Desktop):**
  - Mở hộp thoại in hệ điều hành (`window.print()`) khi in tạm tính & 3 phiếu bếp → kiểm tra lề giấy `0mm`, chọn đúng khổ giấy `80mm`, không bị kẹp header/footer URL mặc định của trình duyệt.

---

## 2. Âm Thanh Thông Báo & Web Push Trên Thiết Bị Thật (iOS / Android)

- [ ] **iPhone / iPad (iOS Safari — nút gạt chuông & khoá màn hình):**
  - Tắt gạt **Chế độ im lặng (Silent switch)** ở cạnh bên iPhone/iPad (Safari iOS chặn Web Audio nếu gạt rung bật).
  - Mở `/pos` hoặc `/pos/touch`, bấm popover **Báo đơn** → chạm nút **"Kích hoạt loa"** → kiểm tra tiếng chuông ting-ting + giọng đọc tiếng Việt rõ âm lượng.
  - Cài ứng dụng ra Màn hình chính (**Share → Add to Home Screen** PWA) trên iOS 16.4+ → mở icon PWA ngoài màn hình chính → bật **3. Thông báo đẩy (Web Push)** → cấp quyền Notification → bấm **"Gửi thử Push (sau 5s)"** và khoá màn hình ngay để xác nhận Push kêu chuông trên màn hình khoá.
- [ ] **Máy tính bảng Android & Desktop Chrome:**
  - Kiểm tra **2. Giữ đọc khi tắt màn hình** (Media Session keep-alive) hoạt động khi chuyển tab hoặc tối màn hình nhẹ; lưu ý cắm sạc cố định tại quầy thu ngân theo khuyến cáo trong popover **Báo đơn**.

---

## 3. Wi-Fi Quán, Định Vị GPS & Quét Mã QR Từ Camera Điện Thoại Thật

- [ ] **Kiểm thử luồng Khách quét QR trên Wi-Fi quán thật:**
  - Mở POS → Quản lý Bàn → Cấu hình Bảo mật QR: bấm **"+ Lấy IP mạng hiện tại"** khi kết nối đúng Wi-Fi quán để cập nhật IP WAN/LAN chính xác (không để `127.0.0.1` hay `localhost`).
  - Dùng điện thoại khách (iOS Camera / Zalo QR) kết nối vào Wi-Fi quán → quét thẻ QR trên **Bàn 01** & thẻ **Mang về** → xác nhận vào thẳng thực đơn `/q/:token` và gửi đơn xuất hiện realtime lên bảng POS trong `< 1 giây`.
- [ ] **Kiểm thử chống spam từ xa (4G ngoài quán):**
  - Tắt Wi-Fi, bật 4G/5G và thử mở lại link QR vừa quét khi tắt chế độ GPS dự phòng → xác nhận màn hình **Khoá ngoài vùng Wi-Fi quán** hiển thị đúng tên Wi-Fi + nút copy mật khẩu.
- [ ] **Kiểm thử Phương án 2 (GPS Geofencing khi mất Wi-Fi quán):**
  - Tại POS đứng ở giữa quầy → bật GPS dự phòng và bấm **"Lấy toạ độ quán hiện tại"**, đặt bán kính `50m–100m`.
  - Dùng điện thoại khách bật 4G ngay tại bàn → bấm **"Xác nhận vị trí tại quán để mở thực đơn"** → cho phép quyền Vị trí (`Geolocation`) → xác nhận mở menu bình thường.

---

## 4. Bàn Phím Ảo & Môi Trường Triển Khai Production (`HTTPS` + Caddy)

- [ ] **Bàn phím ảo Mobile (`iOS Safari` & `Android Gboard`):**
  - Trên điện thoại thật (`360–430px`), mở ô nhập tìm kiếm món, ghi chú bếp trong `ModifierSelectorSheet` và các ô tiền (`CurrencyInput`) → kiểm tra khi bàn phím ảo trượt lên, nút xác nhận vẫn cuộn tới được và không bị lỗi phóng to font ngoài ý muốn (`input >= 16px` / viewport ổn định).
- [ ] **Xác nhận biến môi trường Build Production trước khi `docker compose up -d`:**
  - Đảm bảo `.env.production` cấu hình đầy đủ: `POSTGRES_PASSWORD`, `FNB_JWT_SECRET` (`>= 64` ký tự), `FNB_QR_SESSION_SECRET` (`!= FNB_JWT_SECRET`, `>= 64` ký tự), `FNB_MFA_ENCRYPTION_KEY` (64 hex), `FNB_DOMAIN` thực tế của quán, `VITE_API_BASE_URL=""` (same-origin sau Caddy), `FNB_LAN_PRINTER_ENDPOINTS` đúng IP máy in, và file chứng chỉ nội bộ PostgreSQL/API (`sslmode=require&sslaccept=strict`).
  - Kiểm tra chứng chỉ HTTPS thật (Let's Encrypt / Cloudflare Origin Cert) hợp lệ xanh trên cả Safari iOS và Chrome Android trước giờ mở bán.

## 5. Xác nhận ca mở bán trên bản triển khai

Ghi mã phiên bản đang dùng, thiết bị, trình duyệt, kích thước CSS và tỷ lệ hiển thị của cửa sổ thực tế. Trên điện thoại nhỏ/lớn và tablet dọc/ngang, kiểm gõ ghi chú, nhập tiền và cuộn tới nút xác nhận. Với laptop sẽ dùng, kiểm ở cửa sổ tối đa và kéo hẹp. Chạy một đơn thử từ Camera hoặc Zalo chính thức tới POS, bếp, thanh toán, trả bàn và đối soát. Trên iPhone cài PWA, xác minh cả nhận thông báo khi khóa màn hình và chạm mở đúng đơn. [Bảng còn chờ của đợt responsive](../responsive-acceptance-2026-12/README.md).
