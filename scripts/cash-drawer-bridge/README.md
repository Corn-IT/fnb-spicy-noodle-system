# FnB Cash Drawer & 1-Touch Print Local Bridge

Cầu nối cục bộ chạy trên PC thu ngân (Windows 11 / macOS / Linux), lắng nghe duy nhất tại `127.0.0.1:40214` để:
1. **Mở két tiền độc lập (`POST /cash-drawer/kick`):** Gửi thẳng 7 bytes `ESC @ + ESC p` qua máy in cài trong hệ điều hành (WinSpool `RAW` / CUPS `lp -o raw`) hoặc máy in LAN `:9100` — **0 tốn giấy**, không hiện hộp thoại in.
2. **In 1 chạm không hộp thoại (`POST /print/escpos`):** Nhận luồng raster ESC/POS 80mm (`576 dots`) từ trình duyệt và đẩy thẳng xuống máy in mà **không cần cờ `--kiosk-printing`**. Endpoint này **chặn lệnh `ESC p`** để mọi thao tác mở két đều đi qua phân quyền & `AuditLog` của máy chủ POS.

---

## 1. Cài đặt tự chạy ngầm trên Windows 11 (Không cần quyền Admin)

Yêu cầu: đã cài **Node.js >= 20**.

Mở **PowerShell** tại thư mục repo và chạy:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\cash-drawer-bridge\install-windows-startup.ps1
```

Script sẽ:
- Sinh file cấu hình cục bộ `%LOCALAPPDATA%\FnB-CashDrawer-Bridge\bridge-config.json` với `token` ngẫu nhiên 32 bytes và allowlist mặc định (`https://pos.anvattran.com`, `http://localhost:*`, `http://127.0.0.1:*`).
- Tạo launcher chạy ẩn trong Windows Startup (`FnB-CashDrawer-Bridge.vbs`) và khởi chạy ngay.
- Kiểm tra `/health` và `/printers`, in ra **URL**, **Token**, và **danh sách máy in OS** (ví dụ `Sapo SPR02 (XP-80C)`) để dán vào `/pos/printer` trên Web POS.

### Lưu ý bắt buộc trên Driver Windows (`Sapo SPR02 / XP-80C`)
Mở **Control Panel → Devices and Printers → Sapo SPR02 (XP-80C) → Printer Properties → Device Settings → Cash Select**:
- Chọn **`No Cash Drawer`** (tương đương `Config:xpCashDrawer = Option1`) để tránh bung két nhầm khi in phiếu bếp/tạm tính hoặc bung 2 lần.

### Cập nhật bản mới trên máy Windows đang chạy Bridge
Sau khi `git pull` (hoặc chép bản mới thư mục `scripts/cash-drawer-bridge/` — dùng `-PayloadFile` để in phiếu raster 80mm dài không bị giới hạn dòng lệnh Windows), chạy lại đúng lệnh cài đặt:
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\cash-drawer-bridge\install-windows-startup.ps1
```
Script sẽ giữ nguyên `token` cũ trong `%LOCALAPPDATA%\FnB-CashDrawer-Bridge\bridge-config.json` (không cần nhập lại Token trên Web POS) và khởi động lại dịch vụ nền bằng mã nguồn mới.

### Gỡ cài đặt trên Windows

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\cash-drawer-bridge\uninstall-windows-startup.ps1
```
(Thêm `-RemoveConfig` nếu muốn xoá luôn `bridge-config.json`.)

---

## 2. Chạy thử trên macOS / Linux

```bash
node scripts/cash-drawer-bridge/server.mjs --print-config
```

File cấu hình lưu tại `~/.config/fnb-cash-drawer-bridge/bridge-config.json` (quyền `0600`).

---

## 3. API Endpoints (`127.0.0.1:40214`)

Mọi request (trừ `OPTIONS`) bắt buộc có header `X-Bridge-Token: <token>` và `Origin` nằm trong `allowedOrigins`.

- `GET /health` → `{ ok: true, version, platform, host, port }`
- `GET /printers` → `{ ok: true, platform, printers: string[] }`
- `POST /cash-drawer/kick` → `{ targetType: "OS_PRINTER" | "LAN_TCP", printerName?, host?, port?, pin?: 0 | 1 | 2 }`
- `POST /print/escpos` → `{ targetType: "OS_PRINTER" | "LAN_TCP", printerName?, host?, port?, payloadBase64 }`
