# 🌶️ TÀI LIỆU GIẢI PHÁP & CẨM NANG HƯỚNG DẪN SỬ DỤNG TOÀN DIỆN
## Hệ thống POS & Quản trị Vận hành Thời gian thực — Quán Mì Cay (`fnb-spicy-noodle-system`)

> **Phiên bản tài liệu:** Đối chiếu theo mã nguồn `main` tại `b7a63a5` ngày 05/12/2026
> **Mục tiêu tài liệu:** Cung cấp cái nhìn tổng thể về **Giải pháp vận hành khép kín** và **Hướng dẫn thao tác từng bước trực quan nhất** cho Chủ quán, Quản lý cửa hàng, Thu ngân quầy POS (cả giao diện Desktop và POS Cảm ứng kiểu iPOS), Nhân viên phục vụ và Bếp/Pha chế (hỗ trợ giao diện Sáng/Tối tương phản cao và phóng to tỷ lệ hiển thị 80%–150%).

---

## PHẦN I. TỔNG QUAN GIẢI PHÁP & KIẾN TRÚC VẬN HÀNH

### 1. Bài toán Thực tế tại Quán Mì Cay & Giải pháp Đột phá

Quán mì cay quy mô **20–30 bàn, 3+ khu vực chế biến (Bếp Nấu, Bếp Chiên, Pha Chế và trạm mở rộng), 200–600 đơn/ngày** thường gặp 7 điểm nghẽn lớn trong giờ cao điểm. Hệ thống giải quyết triệt để từng điểm nghẽn như sau:

| Điểm nghẽn truyền thống | Giải pháp trên Hệ thống POS Mì Cay | Lợi ích thực tế tại quán |
| :--- | :--- | :--- |
| **1. Khách gọi món phức tạp** *(Chọn cấp cay 0–7, Size M/L, bỏ rau/kim chi, đổi tôm lấy mực, thêm topping, gói mang về từng món)* | **Thực đơn 3 tầng động + Engine Tuỳ chọn Đổi món thông minh (Auto-Check & Substitution)** | Thu ngân & khách quét QR chỉ cần **bỏ tích** món không ăn, hệ thống tự động suy luận món thay thế, gắn Size `(M)/(L)` và in rõ lên phiếu bếp. |
| **2. Chạy giấy tay xuống 3 bếp dễ sót món hoặc nấu trùng** | **Cơ chế Delta Split Đa Trạm Bếp (In nhiệt 80mm tự cắt)** | Chỉ in đúng **các món mới gọi thêm (`NEW`)**, tự động phân rã Combo về đúng Bếp Nấu / Bếp Chiên / Pha Chế, **không bao giờ in trùng** món đã làm. Hỗ trợ in qua Trình duyệt, **Android POS USB (RawBT)** và **LAN ESC/POS `:9100`**. |
| **3. Khách xin xem bill kiểm tra tiền nhưng bấm nhầm thành Thanh toán** | **Tách bạch "In tạm tính (Kèm VietQR động xoay vòng)" vs "Thanh toán 2 bước / Tách thanh toán"** | In tạm tính thoải mái (tự xoay vòng mã QR ngân hàng theo hạn mức Ngày/Tháng/Năm) mà bàn vẫn giữ **Đang phục vụ (`SERVING`)**; chỉ khi xác nhận thu tiền 2 bước mới đóng đơn & bung két tiền `RJ11`. |
| **4. Lệch tiền két cuối ca do lẫn lộn Chuyển khoản QR, tiền chi két và thiếu minh bạch** | **Công thức Kết ca Chuẩn xác + Blind Mode + Bù chênh lệch** | Tự động bóc tách riêng Tiền mặt (`CASH` + phần mặt của `SPLIT`) và trừ phiếu nhập từ két (`CASH_DRAWER`). Tiền chuyển khoản QR không làm sai lệch két; thu ngân đếm tiền theo bảng 9 mệnh giá ở chế độ ẩn số lý thuyết (**Blind Mode**). |
| **5. Dễ bỏ sót đơn khách quét QR trên điện thoại/tablet khi thu ngân bận** | **Cảnh báo Đa kênh (Socket.io + Giọng nói tiếng Việt + Web Push + Tự động huỷ quá hạn) & Bảo mật QR Wi-Fi/GPS** | Báo chuông + đọc giọng nói tiếng Việt + đẩy thông báo Web Push kể cả khi tắt màn hình (có kiểm tra chống báo lại đơn cũ khi tỉnh giấc), kèm khoá Wi-Fi/GPS chống đặt ảo từ xa. |
| **6. Khó thao tác nhanh trên máy POS cảm ứng tại quầy** | **Chế độ POS Cảm ứng Toàn màn hình (`/pos/touch` + Trung tâm Quản lý `/pos/touch/hub`)** | Giao diện kiểu iPOS với sơ đồ 4 tab (**Tất cả / Phòng bàn / Mang về / Lưu tạm**), thanh đáy 4 nút, báo hết món 1 chạm và cấu hình máy in/két tiền ngay tại quầy. |
| **7. Khách cũ ra quầy trả tiền, khách mới ngồi ngay vào bàn quét QR bị lẫn hoặc lộ bill** | **Cơ chế Xoay vòng Bàn 2 Lớp (`Chờ thanh toán tại quầy` + `Hàng chờ khách mới`)** | Thu ngân chuyển bill ra quầy 1 chạm (`Tạm tính & Chuyển bill ra quầy` hoặc `Chuyển bill ra quầy (Trả bàn trống)`) giữ bill ở dải riêng tại quầy để bàn trống cho khách mới; nếu quên chuyển trước, QR tự ẩn bill cũ (chỉ xem trước nếu tự bấm *"Xem món đã gọi"* và xác nhận), hỏi chọn 2 bước chống bấm nhầm (`Nhóm tôi đã gọi món trước đó` vs `Tôi là khách mới`), cho phép xếp hàng chờ `Khách mới (+1)`, và cuối ca `/cashflow` nhắc các bill chưa thu. |

---

### 2. Sơ đồ Luồng Vận hành Khép kín (End-to-End Workflow)

```mermaid
flowchart LR
  subgraph KHACH["1. KHÁCH HÀNG & GỌI MÓN"]
    QR["Quét QR Tại bàn / Mang về (/q/:token)"]
    POS_ORDER["Thu ngân tạo đơn (/pos hoặc /pos/touch)"]
  end

  subgraph QUAY_POS["2. TRUNG TÂM ĐIỀU PHỐI POS (REALTIME)"]
    TABLE_MAP["Sơ đồ Bàn + Đơn Mang về (Socket + WebPush + Voice)"]
    MOD_ENGINE["Cấp cay / Size M-L / Auto-Check / Đổi món / Gói mang về"]
    TABLE_ACT["MOVE / MERGE / SWAP / TO_TAKEAWAY"]
    DISCOUNT["Mã giảm giá & Giảm tay"]
  end

  subgraph BEP["3. IN NHIỆT 80MM ĐA TRẠM (Browser / RawBT / LAN :9100)"]
    BEP_NAU["Phiếu Bếp Nấu (Mì cay, Lẩu, Bánh mì chảo)"]
    BEP_CHIEN["Phiếu Bếp Chiên (Ăn vặt, Khoai tây, Phô mai)"]
    PHA_CHE["Phiếu Pha Chế (Trà sữa, Trà trái cây, Nước)"]
  end

  subgraph THU_NGAN["4. THANH TOÁN, KẾT CA & QUẢN TRỊ"]
    PROVISIONAL["In Tạm Tính + Xoay vòng VietQR theo Hạn mức"]
    CHECKOUT["Thanh toán 2 bước / Tách thanh toán + Bung két RJ11"]
    CASHFLOW["Kết ca Blind Mode, Nhập kho, Bảng công/Lương & Dashboard"]
  end

  QR -->|"Socket.io + WebPush"| TABLE_MAP
  POS_ORDER --> TABLE_MAP
  TABLE_MAP --> MOD_ENGINE
  MOD_ENGINE -->|"Tách Bếp (Chỉ món NEW)"| BEP_NAU
  MOD_ENGINE -->|"Tách Bếp (Chỉ món NEW)"| BEP_CHIEN
  MOD_ENGINE -->|"Tách Bếp (Chỉ món NEW)"| PHA_CHE
  TABLE_MAP --> TABLE_ACT
  TABLE_MAP --> DISCOUNT
  DISCOUNT --> PROVISIONAL
  PROVISIONAL --> CHECKOUT
  CHECKOUT --> CASHFLOW
```

---

### 3. Danh mục 16 Phân hệ Chức năng & Đường dẫn Truy cập Nhanh

Bạn có thể chuyển nhanh giữa các màn hình bằng **Thanh menu bên trái (Sidebar)**, tổ hợp phím **`Ctrl + K` / `Cmd + K`** (Command Palette — tự lọc theo quyền RBAC), hoặc **Thanh đáy & Hub** trong chế độ **POS Cảm ứng (`/pos/touch`)**:

| STT | Tên Phân hệ | Đường dẫn Desktop | Đường dẫn POS Cảm ứng | Đối tượng chính | Chức năng cốt lõi |
| :-: | :--- | :--- | :--- | :--- | :--- |
| **1** | **Bảng điều khiển Tổng quan** | `/dashboard` | `/pos/touch/dashboard` | Chủ quán, Quản lý, Thu ngân | KPI doanh thu, két tiền, chuyển khoản theo QR, bếp/cấp cay, lợi nhuận ước tính, cảnh báo quá hạn & rủi ro. |
| **2** | **Bán hàng POS (Desktop)** | `/pos` | — | Thu ngân, Quản lý | Màn hình Split-View: sơ đồ bàn + mang về, gọi món nhanh, tách bếp, chuyển/ghép/đổi bàn/chuyển mang về, giảm giá, tạm tính, thanh toán/tách bill. |
| **3** | **POS Cảm ứng & Hub (iPOS)** | — | `/pos/touch`, `/pos/touch/hub`, `/pos/touch/stock-status`, `/pos/touch/printer` | Thu ngân quầy cảm ứng | Toàn màn hình kiosk, chuyển mượt với `/pos`, 4 tab sơ đồ (**Tất cả / Phòng bàn / Mang về / Lưu tạm**), thanh đáy linh hoạt (`Bán hàng` cố định + 0–5 nút tuỳ chỉnh), báo hết món 1 chạm, máy in & mở két RJ11. |
| **4** | **Gọi món QR Khách hàng** | `/q/:token` hoặc `/qr/:token` | *(Mobile khách)* | Khách tại bàn & khách Mang về | Khách tự quét QR gọi món, chọn tuỳ chọn, theo dõi trạng thái realtime, nhận thông báo tức thời (có bảo mật Wi-Fi/GPS). |
| **5** | **Quản trị Thực đơn** | `/menu` | `/pos/touch/menu` | Chủ quán, Quản lý, Thu ngân | Thực đơn 3 tầng động, 4 nhóm tuỳ chọn thông minh, Size M/L, bật/tắt tạm hết món/topping, nhập/xuất Excel, quản lý trạm bếp & danh mục con. |
| **6** | **Quản lý Mã giảm giá** | `/discounts` | `/pos/touch/discounts` | Chủ quán, Quản lý | Tạo mã `%` / số tiền cố định theo toàn đơn, danh mục hoặc món; đặt khung giờ vàng, thứ trong tuần, giới hạn lượt dùng. |
| **7** | **Quản lý Hoá đơn** | `/invoices` | `/pos/touch/invoices` | Thu ngân, Quản lý | Tra cứu lịch sử đơn, xem chi tiết batch/chuyển bàn, in lại hoá đơn, quy trình gửi & duyệt sửa PTTT 2 bước, huỷ đơn ngoại lệ (`VOID`), xuất Excel. |
| **8** | **Nhập hàng Kho** | `/inventory` | `/pos/touch/inventory` | Thu ngân, Quản lý | Ghi nhận phiếu nhập nguyên vật liệu & nhà cung cấp, phân biệt lấy từ **Két tiền mặt (`CASH_DRAWER`)** hay **Quỹ ngoài (`EXTERNAL`)**, xuất Excel. |
| **9** | **Ngân sách & Kết ca** | `/cashflow` | `/pos/touch/cashflow` | Thu ngân, Quản lý | Cấu hình ngân sách đầu ca, đếm tiền 9 mệnh giá (**Blind Mode** với thu ngân), chốt ca, bù chênh lệch, xuất Excel. |
| **10** | **Mã QR Thanh toán** | `/payment-qr` | `/pos/touch/payment-qr` | Chủ quán, Quản lý | Quản lý nhiều tài khoản ngân hàng VietQR, thứ tự ưu tiên xoay vòng, hạn mức Ngày/Tháng/Năm và theo dõi doanh thu từng tài khoản. |
| **11** | **Hồ sơ Nhân sự** | `/employees` | — | Chủ quán, Quản lý | Quản lý nhân sự, chức vụ, chuyên môn, liên kết tài khoản 1-1, tạm ngưng/khôi phục nhân sự, xuất Excel. |
| **12** | **Bảng công / Lịch tuần** | `/schedules` | — | Quản lý, Nhân viên | Ma trận Excel 7 ngày × ca làm việc, chấm công **Đủ ca (`FULL_SHIFT`)** hoặc **Giờ lẻ (`CUSTOM_HOURS`)** — riêng **Ca Part-time** hỗ trợ **tối đa 4 khung giờ lệch không chồng lấn** trong ngày, sao chép tuần trước, cảnh báo chưa lưu, xuất Excel. |
| **13** | **Bảng tính Lương** | `/payroll` | — | Chủ quán, Quản lý | Tự động tổng hợp công/giờ (cộng dồn phút nguyên chính xác cho mọi khung giờ Part-time) từ Bảng công, hỗ trợ `FULL_TIME` & `PART_TIME`, tuỳ chỉnh mức lương/thưởng phạt, xuất Excel. |
| **14** | **Master Data (Dữ liệu gốc)** | `/master-data` | — | Chủ quán, Quản lý | Quản lý 7 danh mục chuẩn hoá không trùng lặp: Danh mục món, Trạm bếp, Chức vụ, Chuyên môn, Nguyên liệu, Nhà cung cấp, ĐVT. |
| **15** | **Phân quyền & Phiên đăng nhập** | `/rbac` | — | Chủ quán (SuperAdmin) | Tách riêng Drawer Thông tin tài khoản & Drawer Phân quyền 14 phân hệ, xem lịch sử phiên/IP, thu hồi phiên từ xa (Single-Session). |
| **16** | **Cài đặt Cửa hàng & Hồ sơ** | `/settings`, `/profile` | `/pos/touch/settings`, `/pos/touch/profile` | Chủ quán (`/settings`), Mọi NV (`/profile`) | Tuỳ biến thương hiệu, logo/favicon, bảng màu, 5 mẫu phiếu in 80mm, danh mục thông báo, thẻ QR, máy in vật lý, bảo mật QR; đổi mật khẩu & khôi phục cài đặt cá nhân. |

---

## PHẦN II. HƯỚNG DẪN SỬ DỤNG CHI TIẾT TỪNG NGHIỆP VỤ

### NGHIỆP VỤ 1: ĐĂNG NHẬP, SINGLE-SESSION & TIỆN ÍCH GIAO DIỆN

#### 1.1. 4 tài khoản demo (Dành cho môi trường đào tạo biệt lập — `seed-data.ts`)
Khi nạp rõ chế độ demo và giữ mật khẩu mẫu, bốn tài khoản sau dùng chung mật khẩu: **`Password@123`**

| Tên đăng nhập | Vai trò | Phạm vi thao tác chính |
| :--- | :--- | :--- |
| **`superadmin`** | Chủ Cửa Hàng (`Super Admin`) | Toàn quyền tuyệt đối trên cả 18 phân hệ, gồm Cẩm nang và Nhật ký sự cố, quản trị `/rbac`, xem IP phiên & mở khoá Blind Mode. |
| **`admin`** | Quản Lý Cửa Hàng (`ADMIN`) | Toàn quyền vận hành nghiệp vụ (trừ huỷ hoá đơn đã thu tiền `invoices:void` và thao tác `@SuperAdminOnly`). |
| **`adminview`** | Quản Lý Kiểm Toán (`ADMIN_VIEW`) | Chỉ xem (`view`) và xuất báo cáo Excel (`export`) phục vụ kiểm tra số liệu. |
| **`thungan`** | Thu Ngân Quầy (`CASHIER`) | Bán hàng POS, báo hết món, xem/in lại/gửi duyệt sửa PTTT hoá đơn, nhập hàng, kết ca & bù chênh lệch, xem lịch làm việc. |

#### 1.2. Chính sách Một Phiên Đăng nhập (Single-Session)
- Mỗi tài khoản chỉ đăng nhập đồng thời trên **1 thiết bị/trình duyệt**. Nếu tài khoản đang online ở máy khác, màn hình đăng nhập sẽ hiện hộp thoại cảnh báo để xác nhận **đăng xuất phiên cũ** trước khi vào phiên mới.
- Super Admin có thể xem danh sách phiên online, lịch sử đăng nhập theo IP/thiết bị và bấm **Thu hồi phiên** từ xa trong `/rbac`.

#### 1.3. Tiện ích Giao diện Cá nhân & Bảo toàn khi Đăng xuất
1. **Chế độ Sáng (Kem Ấm dịu mắt) / Tối (Than Ấm) / Theo thiết bị & Tự do tuỳ chỉnh màu sắc:** Mặc định toàn quán dùng tông **Cam Đất (`#C86428`)** và chế độ **`Theo thiết bị (System)`** (icon tự đổi Điện thoại `<768px`, Máy tính bảng `768–1023px`, Máy tính `>=1024px` và tự chuyển Sáng/Tối theo hệ điều hành). Mọi nhân viên (không cần phân quyền) đều có nút **Giao diện** ngay trên Navbar, POS Cảm ứng, màn Đăng nhập (thẻ đăng nhập căn giữa mọi kích thước) và trong **Hồ sơ (`/profile`)** để tự do đổi Sáng/Tối/Theo thiết bị, bật/tắt **hoạ tiết nền ẩm thực** cho toàn bộ nền hệ thống POS (`backgroundPatternEnabled`), chọn 1 trong **7 chủ đề gợi ý**, tự chỉnh 4 màu nhận diện hoặc bấm **Mặc định quán** cho riêng tài khoản của mình.
2. **Phóng to / Thu nhỏ tỷ lệ hiển thị (`displayScale`):** Tuỳ chỉnh trong Cài đặt Cửa hàng từ `80%` đến `150%` (toàn hệ thống hoặc từng trang riêng, phù hợp nhân sự lớn tuổi hoặc màn hình độ phân giải cao).
3. **Cấu hình cửa hàng và cá nhân (Hard Invariant 9):** Tỉ lệ hiển thị 80–150% và thứ tự menu/nhóm áp dụng chung từ Cài đặt Cửa hàng cho mọi tài khoản, kể cả điện thoại và POS cảm ứng. Chế độ giao diện cá nhân (`theme`, `themeFollowStore`, `themeCustomization`, `backgroundPatternEnabled`), độ rộng cột, độ rộng/thu gọn Sidebar và bật/tắt loa báo đơn QR lưu theo tài khoản (đồng bộ đa thiết bị). Đăng xuất xoá dữ liệu nghiệp vụ và phiên đăng nhập, giữ nguyên preferences; Hồ sơ có nút **Đặt lại loa và thanh bên**.
4. **QR khách:** Giữ bảng màu thương hiệu quán, mặc định theo thiết bị khách (`system`) và tự đổi khi thiết bị đổi Dark/Light; đồng thời có **nút đổi nhanh Sáng / Tối / Theo thiết bị** viền màu chủ đạo ngay cạnh tên bàn (icon đổi theo Mobile/Tablet/Desktop, lưu riêng trên máy khách) và **hoạ tiết nền ẩm thực** (mì cay, ớt, gà rán, khoai tây chiên, nem nướng, trà sữa, pizza) tự thích ứng Sáng/Tối (công tắc bật/tắt chung toàn hệ thống POS & QR trong Cài đặt Cửa hàng).
5. **Máy in và két tiền:** Super Admin hoặc nhân viên có quyền `pos.configureDevicePrinter` được chỉnh hoặc khôi phục cấu hình tại Cài đặt, Máy in POS desktop và Máy in POS cảm ứng. Nhân viên vẫn in bằng cấu hình đã lưu và mở két theo quyền hiện có. Cấu hình lưu riêng theo origin/profile trình duyệt, giữ khi logout/đổi tài khoản và đồng bộ giữa các tab; không quản lý từ xa.
6. **Đồng bộ real-time toàn hệ thống & Phục hồi kết nối:** Hệ thống sử dụng **26 sự kiện Socket.io** cô lập theo **12 phòng RBAC** (`F-01`) để đồng bộ tức thì không chỉ POS Quầy ↔ Touch POS ↔ Khách QR mà cả toàn bộ phân hệ quản trị (`/dashboard`, `/invoices`, `/cashflow`, `/inventory`, `/discounts`, `/payment-qr`, `/employees`, `/schedules`, `/payroll`, `/master-data`, `/rbac`, `/menu`, `/settings`). Khi kết nối lại Socket, quay lại tab hoặc mạng `online`, client tự đối soát làm mới dữ liệu các phân hệ đang mở; Settings và danh mục thông báo làm mới mỗi 60 giây khi tab ở foreground, giữ cache khi offline. Draft cài đặt đang sửa vẫn giữ `expectedUpdatedAt` để xử lý xung đột `409`.

---

### NGHIỆP VỤ 2: QUẢN TRỊ THỰC ĐƠN 3 TẦNG ĐỘNG & TUỲ CHỌN MÓN (`/menu`)

#### 2.1. Cấu trúc Phân cấp Thực đơn 3 Tầng
- **Tầng 1 — Khu vực Bếp (`Station`):** `Bếp nấu` (`BEP_NAU`), `Bếp chiên` (`BEP_CHIEN`), `Pha chế` (`PHA_CHE`), `Combo` (`COMBO`), hoặc các trạm vật lý mở rộng (`BEP_*`) cấu hình tại nút **`Khu vực bếp`**.
- **Tầng 2 — Danh mục con (`MENU_CATEGORY`):** Tạo tại nút **`Danh mục con`** (VD: `Mì Cay`, `Bánh Mì Chảo`, `Trà Sữa`, `Trà Trái Cây`, `Món Chiên Ăn Vặt`...) gắn với khu vực bếp mặc định.
- **Tầng 3 — Sản phẩm & Mô tả phụ (`Subtitle`):** Tên món, mô tả phụ hiển thị trong ngoặc (VD: `Ngao, tôm, mực`), đơn giá gốc, **3 trạng thái bán (`Đang bán / Tạm hết / Tạm ẩn`)** — trong đó món `Tạm hết` vẫn hiển thị ở trạng thái vô hiệu hoá trên POS & QR, còn món `Tạm ẩn` bị ẩn hoàn toàn khỏi POS & QR để chủ quán cấu hình trước — cùng **STT thứ tự hiển thị (`1..N`)** tự động đẩy/kéo chống đè số khi đổi vị trí, và cột **Nhóm tuỳ chọn** hiển thị gọn kèm tooltip chi tiết khi lia chuột.

#### 2.2. Các Nhóm Tuỳ Chọn Thông Minh (4 Chế độ Rõ ràng)
| Loại Nhóm / Chế độ | Cơ chế cấu hình | Hành vi trên POS & QR |
| :--- | :--- | :--- |
| **1. Chọn 1 (`SINGLE`)** — VD: *Cấp độ cay (0–7)*, *Size M/L (+5k)* | Chọn 1 lựa chọn duy nhất; bật/tắt `Bắt buộc chọn` (nếu không bắt buộc, khách bấm lại có thể bỏ chọn). | Hiển thị radio/pill 1 lựa chọn; Size đồ uống in gọn `Tên món (M)` / `Tên món (L)`. |
| **2. Chọn nhiều (`MULTI`)** — VD: *Topping thêm (+Giá)* | Đặt giới hạn tối đa (`maxSelect >= 2`), bật/tắt `Bắt buộc` và `Cho phép tăng giảm số lượng (+/-)` cho từng topping. | Cộng thẳng tiền theo số lượng (`+10.000đ x2`), đồng bộ đếm `Đã chọn X/N` và hỗ trợ `Bắt buộc · Tối đa N`. |
| **3. Có sẵn mặc định (`INCLUDED_DEFAULT`)** | Tự động bật sẵn với giá **cố định `0đ`** (VD: Kim chi, Súp lơ); ẩn ô nhập giá. | Tự tích sẵn tất cả; khi khách không ăn món nào chỉ cần bỏ tích → phiếu bếp in `Không Kim chi`. |
| **4. Thành phần chính — Đổi món (`SUBSTITUTION`)** | Tự bật sẵn (`0đ`), cấu hình danh sách được phép đổi và món ưu tiên thay thế theo giao diện 2 tầng. | Bỏ tích 1 món (VD: Tôm) tự đổi sang món thay thế khả dụng (Mực); chặn đặt nếu nhóm bắt buộc hoặc đổi món hết sạch lựa chọn. |

- Hỗ trợ **Nhập thực đơn hàng loạt từ Excel** (`Import Excel`), **Xuất Excel**, **Kéo/đẩy thứ tự `↑/↓`** (bảo toàn ID nhóm/tuỳ chọn khi sửa), **Nhân bản / Chép từ món khác thông minh (Upsert & Xem trước Diff)** (tự phát hiện trùng tên nhóm không dấu/hoa-thường, phân biệt **Thêm mới** xanh lá · **Cập nhật** hổ phách · **Không đổi** trung tính mặc định bỏ chọn và giữ nguyên nhóm riêng của món đích; 2 cột trên Desktop / 2 bước trên Mobile), **Xem thử trực tiếp trên POS & QR**, **Tự thu gọn khi >= 3 nhóm**, **Mở rộng Drawer linh hoạt theo kích thước màn hình** và **Cảnh báo mất thay đổi chưa lưu**.

---

### NGHIỆP VỤ 3: BÁN HÀNG POS DESKTOP (`/pos`) & POS CẢM ỨNG (`/pos/touch`)

#### 3.1. Chế độ POS Cảm ứng Toàn màn hình kiểu iPOS (`/pos/touch/*`)
- Chuyển nhanh từ Navbar/tiêu đề `/pos` (nút **Chế độ cảm ứng**) hoặc thoát về đúng màn Desktop tương ứng qua **Giao diện Máy tính** với lớp chuyển cảnh mượt không giật/không tự ép fullscreen lại hay chồng nền wallpaper.
- **Sơ đồ 4 Tab trên thanh trên cùng:**
  - **Tất cả (Mặc định):** Thẻ **`Giỏ chưa gán bàn`**, các giỏ **`Lưu tạm`**, ô **`+ Đơn mang về mới`**, các thẻ **`Mang về #NN`** đang phục vụ rồi đến `Bàn 01`. Thẻ `Giỏ chưa gán bàn` chỉ xuất hiện một lần.
  - **Phòng bàn:** Chỉ hiển thị lưới bàn vật lý (`Bàn 01`..`Bàn N`).
  - **Mang về:** Thẻ `Giỏ chưa gán bàn`, ô `+ Đơn mang về mới` và danh sách đơn mang về đang mở.
  - **Lưu tạm:** Thẻ `Giỏ chưa gán bàn` ở đầu lưới để bắt đầu giỏ mới, sau đó là danh sách các giỏ đã lưu. Thẻ tạo giỏ cũng có một lần xuất hiện ở tab này.
- **Thanh điều hướng đáy linh hoạt (`StoreSettings.touchBottomNav`):** Cố định duy nhất nút **`Bán hàng (/pos/touch)`** không thể xoá hay đổi; các nút còn lại (mặc định `Hoá đơn · Kết ca · Quản lý`, cấu hình được **0–5 nút phụ** từ 12 màn hình Touch Shell cùng tên rút gọn tối đa 20 ký tự và lọc theo quyền RBAC) được tuỳ chỉnh trực tiếp tại **Cài đặt → Thanh điều hướng (`/settings?tab=nav&section=touch-bottom-nav`)** hoặc qua lối tắt ngay trong **Hub (`/pos/touch/hub`)**. Thanh đáy tự ẩn khi vào màn gọi món/tính tiền (`TouchOrderScreen`). Bấm **Quản lý** mở **Hub (`/pos/touch/hub`)** gồm 4 thẻ nổi bật (**Tổng quan**, **Cài đặt**, **Mã giảm giá**, **Thực đơn**), lối tắt cấu hình thanh đáy và lưới ô quầy (**Báo hết món 1 chạm**, **Máy in & Két tiền**, **Hoá đơn**, **Kết ca**, **Nhập hàng**, **Mã QR TT**, **Hồ sơ**).

#### 3.2. Trạng thái Bàn, Gọi món, Tách Bếp & Thao tác Bàn
- **Thực đơn gọi món nhanh 3 tầng (`/pos`):** Tầng 1 lọc theo khu vực bếp (`flex-wrap` không che khuất trên màn hẹp), Tầng 2 hiển thị các danh mục con với kích thước/kiểu nút đồng bộ với `/menu` (`min-h-9 lg:min-h-8`), và Tầng 3 lưới món ăn kèm tìm kiếm không dấu `i/y`.
- **Màu trạng thái bàn & Thời gian ngồi:** Trống (`AVAILABLE`) · Chờ duyệt đơn QR (`PENDING`, nhấp nháy kèm chuông/giọng nói/Web Push) · Đang phục vụ (`OCCUPIED`). Cả POS Desktop (`/pos`) và POS Cảm ứng (`/pos/touch`) đều hiển thị thời gian ngồi/đơn trên thẻ bàn vật lý và thẻ đơn Mang về (`⏱ Vừa vào / Xp / Xh:YYp`), hiển thị `Giờ vào HH:mm · Xp` trong chi tiết hoá đơn (dừng đếm phút khi đơn đã `PAID`/`VOIDED`/`MERGED`) và trên cả 2 lựa chọn trong hộp thoại bàn có 2 lượt khách (`TableDualOrderPopover`).
- **Tách Bếp (`Tách đơn`):** Chỉ in các món trạng thái `NEW` về đúng từng trạm bếp (phân rã `COMBO`), đánh dấu lượt gọi (`Lượt 1`, `GỌI THÊM - LƯỢT 2`). Trên đơn tại bàn hỗn hợp (Lượt 1 khách quét QR + Lượt 2 thu ngân gọi thêm **Mang về**), bật/tắt `Dùng tại bàn | Mang về` tự động đồng bộ các món `NEW` bấm từ quầy (giữ nguyên món khách đặt từ `QR_CODE`), hiển thị `Dùng tại bàn | Mang về` trên cả `TouchMenuBoard` và `ProductOptionsDialog`, tự reset về `Dùng tại bàn` sau khi tách bếp thành công, và khi toàn bộ món của phiếu trạm đó là Mang về sẽ in tiêu đề **`[GỌI THÊM - LƯỢT N • MANG VỀ]`** (hoặc **`[MANG VỀ]`** cho Lượt 1) kèm banner `*** MANG VỀ ***`. Có nút **In lại phiếu bếp** riêng khi cần.
- **Huỷ / Sửa món:** Món chưa in (`NEW`) sửa/xoá trực tiếp không tốn giấy; món đã in (`PRINTED`) khi huỷ sẽ tự in **Phiếu báo huỷ món** xuống trạm bếp tương ứng.
- **5 thao tác bàn (`Chuyển / Ghép / Đổi bàn / Mang về / Tách bàn`):**
  1. **Chuyển bàn (`MOVE`):** Bàn → Bàn trống, hoặc **Mang về → Bàn trống**. Khi chuyển đơn Mang về vào bàn, các món cũ được bỏ cờ `[MANG VỀ]`; trạng thái `PRINTED` vẫn giữ nguyên.
  2. **Ghép bàn (`MERGE`):** Bàn → Bàn đang ăn, hoặc **Mang về → Bàn đang ăn**. Các món từ đơn Mang về được bỏ cờ `[MANG VỀ]`; trạng thái `PRINTED` vẫn giữ nguyên.
  3. **Đổi bàn (`SWAP`):** Hoán đổi 2 bàn đang có khách (không áp dụng cho đơn Mang về).
  4. **Chuyển sang Mang về (`TO_TAKEAWAY`):** Giải phóng bàn đang ngồi và cấp số `Mang về #NN` cho đơn đó.
  5. **Tách sang bàn khác (`SPLIT_TO_TABLE`)**. Chọn một phần món của đơn tại bàn chưa áp giảm giá và chọn bàn trống. Phải còn ít nhất một phần món ở bàn nguồn. Đơn mới tính tiền độc lập và giữ trạng thái bếp. Xem tình huống 11 bên dưới.
  - Nếu đơn đã có món `PRINTED`, hệ thống tự in **Phiếu Thông báo Đổi bàn** cho bếp và đồng bộ tức thời điện thoại khách (`order:session_redirected`). Với món từ đơn Mang về, phiếu bếp ở lượt tách sau bỏ nhãn `[MANG VỀ]` và giữ ghi chú tuyến chuyển như `Chuyển từ Mang về #02 sang Bàn 22`.

#### 3.3. Giỏ tạm POS dùng chung giữa các máy
- Có thể bắt đầu giỏ từ một bàn trống, từ **`+ Đơn mang về mới`**, hoặc chọn **`Giỏ chưa gán bàn`** để gọi món trước rồi chọn bàn/Mang về sau.
- Bấm **`Lưu tạm`** hoặc trở về **Sơ đồ bàn** để lưu giỏ vào danh sách giỏ tạm của POS. **Bỏ hết món** chỉ xóa các món và giữ giỏ đang mở; **Hủy đơn** mới xóa giỏ. Giỏ đã lưu xuất hiện trên các máy POS khác; thu ngân có thể mở lại, tiếp tục gọi món hoặc xoá.
- Giỏ tạm không tạo hoá đơn, không chiếm bàn, không gửi phiếu bếp và không thể thanh toán. Khi bấm gửi, hệ thống dùng giá món hiện hành. Bàn phải còn trống; nếu bàn đã có khách hoặc món không còn hợp lệ, giỏ vẫn được giữ để sửa/đổi đích.
- Draft được đồng bộ bằng thông báo staff POS. Khách QR không xem được danh sách giỏ tạm.
- Trong tab **Lưu tạm**, các giỏ hiển thị thành ô vuông. Chạm vào ô để mở lại; dùng nút **Hủy đơn** bên trong giỏ để xóa. Nút này yêu cầu quyền **Xóa giỏ lưu tạm** (`pos.deleteDrafts`), được cấp mặc định cho thu ngân; quyền này không cho phép hủy đơn đã xác nhận.
- Thẻ **Giỏ chưa gán bàn** có cùng hành vi ở các tab **Tất cả**, **Mang về** và **Lưu tạm**: mở một giỏ mới để gọi món trước, rồi chọn bàn hoặc Mang về sau. Tab **Phòng bàn** chỉ hiển thị bàn vật lý.
- Trước **Xác nhận tạo đơn**, bấm **Bỏ toàn bộ giỏ** rồi xác nhận để bỏ tất cả món cùng lúc. Với giỏ đã lưu, hệ thống chỉ xóa nội dung trên máy sau khi server xóa thành công đúng phiên bản. Nếu lỗi mạng hoặc giỏ đã được sửa ở máy khác, món và bàn đã chọn vẫn được giữ lại. Xóa giỏ không giải phóng hoặc thay đổi bàn đang có đơn QR.

---

### NGHIỆP VỤ 4: GIẢM GIÁ, TẠM TÍNH XOAY VÒNG VIETQR & THANH TOÁN

1. **Áp Mã giảm giá / Giảm giá tay:**
   - Chọn mã hợp lệ từ danh sách gợi ý (`applicable-discounts`) hoặc nhập mã; hệ thống tự kiểm tra điều kiện đơn tối thiểu, khung giờ, thứ trong tuần, phạm vi món/danh mục và lượt dùng.
   - **Giảm giá thủ công (Giảm tay):** Chỉ tài khoản được cấp quyền riêng **`pos:manualDiscount`** mới sử dụng được.
2. **In tạm tính & Tạm tính tách đơn (`GIỮ NGUYÊN SERVING`):**
   - Bấm **`In tạm tính`** (hoặc chọn món để **Tạm tính tách đơn** khi đơn có từ **2 phần món active trở lên**, kể cả 1 dòng số lượng `>= 2`): hệ thống tự động duyệt danh sách tài khoản ngân hàng đang bật trong **`/payment-qr`** theo thứ tự ưu tiên, chọn mã QR chưa chạm hạn mức Ngày/Tháng/Năm để sinh mã VietQR Napas247 chính xác số tiền sau giảm giá (kể cả khi tách món trên đơn đang áp dụng giảm giá, popup tự động hiển thị tạm tính, phần giảm giá được phân bổ và tổng thanh toán sau giảm). Nếu chỉ còn 1 phần món active (và không có tuỳ chọn giải phóng bàn), bấm **In tạm tính** in thẳng không mở menu tách. Nếu tất cả đều vượt hạn mức, vẫn in mã ưu tiên #1 kèm cảnh báo để không gián đoạn bán hàng.
3. **Thanh toán 2 bước & Tách thanh toán (`CHUYỂN SANG PAID`):**
   - Chọn **`Tiền mặt (CASH)`**, **`Chuyển khoản QR (TRANSFER)`**, hoặc **`Kết hợp (SPLIT)`** (nhập cả tiền mặt và chuyển khoản sao cho tổng khớp 100% hoá đơn). Khi đơn chỉ còn 1 phần món active, nút **Thanh toán** mở thẳng hộp thoại xác nhận thay vì mở chọn **Tách đơn** (và API chặn cứng tách đơn 1 phần bằng `409 POS_SPLIT_REQUIRES_MULTIPLE_ITEMS`).
   - Hỗ trợ **Tách thanh toán (`split-checkout`)** khi đơn có từ 2 phần món active trở lên (bao gồm cả đơn đang áp mã giảm giá hoặc giảm tay): tách một nhóm món trong bàn ra thanh toán thành hoá đơn riêng đã `PAID` kèm phần giảm giá tự động phân bổ cho các món đó, phần còn lại giữ nguyên trên bàn đang phục vụ (khoá đổi sang ưu đãi khác để tránh áp chồng 2 mã trên cùng bàn, nhưng vẫn cho gỡ giảm giá nếu cần). Cả bàn chỉ tính 1 lượt dùng mã giảm giá.
   - **Đơn Tại bàn thanh toán trước — Giữ bàn (`HOLDING` → `RELEASED`):** Khi thanh toán đơn `DINE_IN` đang ngồi tại bàn (kể cả tách thanh toán toàn bộ phần món), mặc định là **`Khách đã rời bàn`** (`AVAILABLE`), nhưng thu ngân có thể chọn **`Còn khách ngồi lại — giữ bàn`** (khi còn món `NEW`, hộp kiểm tự tách & in phiếu bếp trước hoá đơn được tích sẵn). Hoá đơn vẫn chốt **`PAID`** và tính ngay vào Kết ca; bàn chuyển sang thẻ xanh ngọc **`Đã TT · Khách còn ngồi`** (cảnh báo hổ phách **`Giữ bàn XXp`** từ `>= 45p`). Thiết bị QR đang giữ phiên của bàn tiếp tục xem lại hoá đơn đã trả và có thể **gọi thêm món** — lượt gọi thêm tự mở một **hoá đơn liên kết mới** (POS gắn badge **`Đã TT trước X đ`**), còn khách lạ quét cùng bàn giữ được hỏi phân biệt *"Tôi đi cùng bàn đã thanh toán"* vs *"Tôi là khách mới"*. Khi khách thực sự ra về, thu ngân bấm **`Khách đã rời bàn`** (kèm **`Hoàn tác`** 8 giây nếu bấm nhầm) hoặc hệ thống tự giải phóng khi thanh toán đơn liên kết / chuyển qua ngày mới `+07:00`.
   - **Đơn Mang về thanh toán trước — Giữ chờ giao khách (`WAITING_PICKUP` → `HANDED_OVER`):** Khi thanh toán đơn `TAKEAWAY`, thu ngân mặc định chọn **`Giữ đơn chờ giao khách`** (hoặc chuyển sang `Đã giao khách xong`), và nếu còn món chưa in bếp (`NEW`) có hộp cảnh báo tích sẵn **`Tự tách & in phiếu bếp ngay khi thanh toán`** (in nối tiếp phiếu bếp trước, hoá đơn sau). Doanh thu & kết ca được ghi nhận ngay khi thu tiền; đơn tiếp tục nằm ở mục Mang về với thẻ xanh ngọc **`Đã TT · Chờ giao`** (cảnh báo hổ phách từ `>= 20p`, badge **`Chưa tách bếp`** nếu còn món `NEW`) để đối chiếu món, tách nốt bếp hoặc bấm 1 chạm **`Xác nhận đã giao khách`** (kèm nút **`Hoàn tác`** 8 giây trên toast) hay **`Đã giao tất cả (N)`**. Màn QR khách Mang về giữ phiếu ở chế độ chỉ đọc (*"Đã thanh toán — Đang chuẩn bị món"*, nút **`Gọi đơn mới`**) cho tới khi hoàn tất bàn giao.
   - Khi thu tiền mặt hoặc thanh toán kết hợp có phần tiền mặt, phiên thu tiền có thể dùng quyền mở két một lần của hoá đơn theo cấu hình thiết bị. Trên POS cảm ứng, nút **Mở két** ở đầu màn Bán hàng gửi lệnh ngay khi người dùng có quyền `pos.openCashDrawer` hoặc là Super Admin. Trong **Máy in & Két tiền**, thao tác thủ công có bước xác nhận và còn cho phép người có quyền `settings.update`.

---

### NGHIỆP VỤ 5: KHÁCH QUÉT QR GỌI MÓN, BẢO MẬT QR & CẢNH BÁO REALTIME

- **Đường dẫn đặt món QR:** Hỗ trợ `/q/:token` và `/qr/:token` cho cả bàn vật lý và Mang về. Có thể đổi từng mã và xuất ảnh để in.
- **3 kiểu xem thực đơn trang QR:** Ngay cạnh ô tìm kiếm trên trang QR, khách có thể bấm chọn 1 chạm giữa **Mở rộng** (mặc định), **Cuộn ngang 2 hàng**, hoặc **Danh mục cột trái** (kèm Scroll-Spy tự sáng danh mục đang xem); quản lý có thể đặt kiểu mặc định cho quán trong **Cài đặt → Trang khách QR**.
- **Thay mã đã in:** Mã QR cũ tiếp tục dùng được đến khi người quản lý đổi mã. Trong **Quản lý Sơ đồ Bàn Vật lý**, chọn **Đổi các mã QR cũ** rồi xác nhận vào lúc có thể thay toàn bộ thẻ liên quan. Mã cũ hết hiệu lực ngay sau khi đổi (cả bàn vật lý và QR Mang về đều phát `table:qr_rotated` để khoá phiên QR cũ tức thì trên điện thoại khách). Các đơn đang mở vẫn còn trong POS. Xuất hoặc in lại thẻ đã đổi, thay thẻ giấy và đường dẫn đã gửi, rồi quét thử mã mới cho bàn và Mang về. Giao diện lỗi cho `/q` và `/q/:token` được cô lập hoàn toàn khỏi điều hướng POS nội bộ.
- **Khung thời gian tự gộp đơn nhóm QR & Chống gửi trùng (`groupJoinWindowMinutes` + `clientSubmissionId`):** Trong khoảng thời gian cấu hình tại **Cài đặt → Trang khách QR** (`0..60` phút, mặc định **15 phút** từ lúc đơn `SEATED` đầu tiên trên bàn được tạo, đặt `0` để tắt), bạn bè đi cùng quét lại mã QR của bàn sẽ thấy banner gợi ý giờ đơn đã mở (bảo mật không lộ chi tiết món/tiền) và khi bấm gửi món sẽ **tự động gộp chung vào đơn bàn** thay vì hiện hộp thoại hỏi khách mới gây tách 2 đơn nhầm lẫn (chỉ sau khi hết khung thời gian, in tạm tính, hoặc bàn đang giữ sau thanh toán mới áp dụng phân tách khách mới/cùng nhóm). Mỗi lượt gửi còn gắn mã `clientSubmissionId` bền vững qua rớt mạng/F5 để gửi lại không bao giờ nhân đôi món xuống bếp.
- **Bảo mật QR (Wi-Fi / GPS):** Quản lý có quyền `pos:qrSecurity` bật khoá theo IP Wi-Fi quán và/hoặc bán kính GPS trong `/settings` để chặn đơn đặt từ xa.
- **Chống bỏ sót đồ gọi thêm & Ghi chú mặc định cho mọi món QR (`QrNoteGuard`):** Khi khách chạm vào **bất kỳ món nào** trên trang QR (kể cả món chưa có nhóm tuỳ chọn như *Đồ Ăn Vặt*, *Gà Rán*, *Nước Ngọt*…), hệ thống đều mở bảng chọn kèm **chip gợi ý nhanh theo từng khu vực bếp/pha chế/nước đóng chai**, ô **Ghi chú tuỳ chọn** và bộ chọn số lượng. Hệ thống tự động phát hiện nếu khách viết tên món/topping tính phí vào ghi chú thay vì chọn Tuỳ chọn: giữ nút gửi ở trạng thái nhắc chọn 1 chạm để chuyển sang Tuỳ chọn (giữ nguyên phần *"không hành, để riêng nước..."*), chặn gửi API sai lệ phí (`422`), đồng thời vẫn cho qua hoàn toàn các ghi chú chế biến khi khách **đã tích chọn** topping phía trên (VD: *"Để riêng phần Nấm Kim Châm ra"*). Trên màn POS và POS cảm ứng, thu ngân vẫn thêm nhanh 1 chạm món không có tuỳ chọn, có thể chạm **"Chạm để sửa món"** để chọn nhanh bằng chip gợi ý, và các ghi chú QR mơ hồ nghi vấn được gắn cờ nhẹ **Kiểm tra ghi chú** để thu ngân rà trước khi gửi bếp.
- **Cảnh báo Đa kênh & Tự động huỷ quá hạn:**
  - Khi khách gửi đơn QR mới hoặc gọi thêm món, POS đổ chuông (`ting ting`), phát giọng nói tiếng Việt theo 3 tầng dự phòng (**Cloud TTS → Offline MP3 `01..30` kể cả đơn hàng chờ `(khách mới)` → Web Speech**, có thể chuyển sang **Giọng Offline MP3** trong `/settings` nếu mạng quán không ổn định) và gửi **Web Push** tới điện thoại nhân viên đang đăng ký (có kiểm tra `qr-pending-check` để không báo lại đơn đã xử lý).
  - Nếu đơn QR `PENDING` hoặc món gọi thêm không được duyệt sau thời gian cấu hình, hệ thống nhắc định kỳ và tự động huỷ quá hạn, thông báo đồng thời cho cả khách và thu ngân.

---

### NGHIỆP VỤ 6: HOÁ ĐƠN, NHẬP KHO, KẾT CA BLIND MODE & MÃ QR THANH TOÁN

- **Quản lý Hoá đơn (`/invoices` & `/pos/touch/invoices`):**
  - Bộ lọc kép theo khoảng ngày + từ khoá/trạng thái/PTTT, bấm trực tiếp tiêu đề cột **`Thời điểm`** (mặc định mới nhất trước) hoặc **`Mã HĐ`** để sắp xếp phía máy chủ (kèm bộ chọn nhanh trên mobile/Touch POS), in lại hoá đơn, xuất Excel giữ đúng chiều sắp xếp.
  - **Sửa PTTT 2 bước sau thanh toán:** Thu ngân (`invoices:update`) gửi yêu cầu đổi PTTT (VD: nhầm `CASH` sang `TRANSFER`) → Quản lý (`invoices:approve`) nhận cảnh báo trên Dashboard/Hoá đơn để phê duyệt hoặc từ chối.
  - **Huỷ hoá đơn (`VOID`):** Chỉ tài khoản có quyền `invoices:void`, bắt buộc nhập lý do ≥ 10 ký tự; tự động loại trừ khỏi Kết ca và hạn mức Mã QR.
- **Nhập hàng Kho (`/inventory`):**
  - Chọn/tạo nhanh Nguyên liệu, Nhà cung cấp và ĐVT qua Smart Combobox tự chuẩn hoá MDM; phân biệt nguồn **`CASH_DRAWER`** (trừ vào tiền mặt két) và **`EXTERNAL`** (quỹ ngoài, không trừ két).
- **Ngân sách & Kết ca (`/cashflow`):**
  - Công thức bất biến: `expected_cash = opening_budget + Thu Tiền mặt (CASH + phần mặt SPLIT) - Nhập hàng từ Két (CASH_DRAWER)`.
  - **Blind Mode:** Thu ngân chỉ thấy bảng đếm 9 mệnh giá để nhập số tiền thực đếm khách quan; sau khi chốt hệ thống hiển thị chênh lệch (`MATCHED` / `SURPLUS` / `SHORTAGE`), tiền giữ lại két (`opening_budget`) và tiền nộp chủ (`cashToHandOver`). Khi lệch bắt buộc ghi lý do; có chức năng **Bù chênh lệch** (`cashflow:compensate`).
- **Mã QR Thanh toán (`/payment-qr`):**
  - Thêm/sửa/sắp xếp thứ tự ưu tiên tài khoản ngân hàng, đặt hạn mức Ngày/Tháng/Năm, xem doanh thu thực tế và danh sách hoá đơn theo từng tài khoản.

---

### NGHIỆP VỤ 7: NHÂN SỰ, BẢNG CÔNG TUẦN, TÍNH LƯƠNG, MASTER DATA & PHÂN QUYỀN

- **Hồ sơ Nhân sự (`/employees`):** Quản lý hồ sơ, tạm ngưng/khôi phục nhân sự, xem tài khoản liên kết 1-1 ngay trên bảng hoặc tạo tài khoản kèm hồ sơ nhân sự mới.
- **Bảng công / Lịch tuần (`/schedules`):** Ma trận 7 ngày × ca làm việc, chọn nhân viên làm **Đủ ca (`FULL_SHIFT`)** hoặc nhập **Giờ lẻ (`CUSTOM_HOURS`)**. Riêng hàng **Ca Part-time** cho phép bấm **+ Thêm khung giờ** (tối đa **4 khung** không chồng lấn trong ngày, hỗ trợ khung cuối qua nửa đêm, tự sắp xếp theo giờ bắt đầu và hiển thị `Tổng: X giờ`); có nút **Sao chép từ tuần trước**, cảnh báo rời trang khi chưa lưu và xuất Excel đầy đủ các khung giờ.
- **Bảng tính Lương (`/payroll`):** Tự động lấy dữ liệu công/giờ từ Bảng công theo khoảng ngày chọn (cộng tổng số phút nguyên trên mọi khung giờ Part-time rồi mới đổi sang giờ để không lệch `0.01h`). Hỗ trợ nhân viên **Full-time** (lương cơ bản / công chuẩn) và **Part-time** (đơn giá theo giờ), cấu hình định mức chung (`payroll:config`), chỉnh sửa/ghi đè công-lương-thưởng/phạt từng người (`payroll:update`) và xuất Excel.
- **Master Data (`/master-data`):** Quản trị tập trung **7 danh mục chuẩn hoá** (`MENU_CATEGORY`, `KITCHEN_STATION`, `POSITION`, `SPECIALTY`, `INGREDIENT`, `SUPPLIER`, `UNIT`) — nhập Tên hiển thị để hệ thống tự tạo Tên không dấu. Trường này chỉ đọc. Khi báo trùng, kiểm tra cả mục đã ngưng dùng trước khi thêm. Tìm kiếm có thể khớp cả y và i, nhưng khi lưu hai chữ này được phân biệt.
- **Phân quyền (`/rbac`):** Tách rõ 2 bảng bên phải:
  - **Drawer Thông tin tài khoản:** Sửa username, nhãn vai trò hiển thị (`roleLabel`), liên kết nhân sự, khoá/mở tài khoản.
  - **Drawer Phân quyền:** Bật/tắt quyền chi tiết trên **14 phân hệ**, đẩy quyền realtime xuống thiết bị nhân viên ngay lập tức; đặt lại mật khẩu và quản lý phiên đăng nhập/IP.
- **Nhật ký Kiểm toán (`Audit Logs`):** Mỗi màn hình quản trị có lịch sử riêng theo 13 phân hệ (ngoài ra có thể bấm thẳng từng dòng trong thẻ **"Nhật ký Hệ thống gần đây"** ở `/dashboard`). Drawer hiển thị người thực hiện, thời gian, thao tác tóm tắt, định danh ngắn và số trường đã đổi. Bấm **Xem chi tiết** sẽ mở hộp thoại trình bày rõ **Trước → Sau** theo từng nhóm trường tiếng Việt (như danh sách món gọi, thành phần combo/nhóm tuỳ chọn, tiền mặt/chuyển khoản/chiết khấu, 9 mệnh giá két, cấu hình cửa hàng, thông số nhân sự đã che nhạy cảm) kèm nút **Xem đầy đủ / Thu gọn** cho danh sách dài, dải lý do/ghi chú nổi bật, khối thông tin ngữ cảnh cho sự kiện bảo mật/in lại (`EVENT`), và dòng mô tả gốc thu gọn ở cuối. Đóng pop-up sẽ quay lại drawer và giữ nguyên bộ lọc/trang hiện tại. IP/thiết bị chỉ dành cho Super Admin; dữ liệu thay đổi của `EMPLOYEES` chỉ hiển thị cho Super Admin hoặc tài khoản có quyền cập nhật nhân sự (`employees:update`); bản ghi cũ trước bản nâng cấp nếu thiếu ảnh chụp trước/sau sẽ nêu rõ trạng thái thay vì suy diễn.

---

### Tra món bán trong ngày, dùng Lona và bảo vệ tài khoản

- **Món bán trong ngày.** Trên Dashboard, chọn ngày trong **Thống kê món bán được trong ngày**. Bảng đếm món đã thanh toán và gồm topping/size. Để xem chi tiết, tài khoản cần quyền xem POS, Hoá đơn, Dòng tiền, quyền xem lợi nhuận hoặc Super Admin. Khi chỉ được xem số lượng, màn hình ẩn doanh thu. [Màn hình báo cáo](../apps/web-app/src/features/dashboard/components/daily-item-sales-section.tsx)
- **Trợ lý Lona.** Khi cửa hàng bật trợ lý, mở Lona trên giao diện nhân viên, chọn gợi ý theo màn hình hoặc nhập câu hỏi. Câu trả lời phụ thuộc dữ liệu tài khoản được xem và nhánh Local/Gemini mà cửa hàng bật. Dùng thao tác đặt lại hội thoại khi muốn bắt đầu câu hỏi mới trong phiên. [Giao diện Lona](../apps/web-app/src/components/ai-assistant/ai-assistant-drawer.tsx)
- **Xác thực hai bước.** Vào **Hồ sơ → Bảo mật**, chọn bật xác thực hai bước, nhập mật khẩu, quét mã QR hoặc nhập khoá vào ứng dụng xác thực. Nhập mã TOTP mới để hoàn tất rồi cất bộ mã dự phòng ở nơi riêng. Khi mất ứng dụng, dùng một mã dự phòng để đăng nhập và thiết lập ứng dụng thay thế trong thời hạn được hiển thị. [Màn hình MFA](../apps/web-app/src/features/profile/components/profile-mfa.tsx)

### NGHIỆP VỤ 8: CÀI ĐẶT CỬA HÀNG ĐỘNG (`/settings`) & MÁY IN VẬT LÝ

Tại `/settings` (quyền `settings:view` / `settings:update`), chủ quán có thể tuỳ biến toàn bộ quán mà không cần sửa code:
1. **Thông tin & Thương hiệu:** Tên quán, mô tả, tải lên `Logo`, `Favicon`, `QR Logo`.
2. **Giao diện & Màu sắc:** 7 bộ chủ đề gợi ý (mặc định Cam Đất `#C86428`), màu thương hiệu, màu chữ chính, màu chữ nhấn, màu đơn giá riêng cho Light (Kem Ấm dịu mắt) / Dark (Than Ấm), chế độ mặc định (`Theo thiết bị / Sáng / Tối`), bật/tắt hoạ tiết nền ẩm thực trang QR, tỷ lệ hiển thị (`80%–150%`), đổi tên/thứ tự nhóm menu Sidebar và tiêu đề từng trang.
3. **Phiếu in 80mm & Phần cứng:**
   - Tuỳ chỉnh đầy đủ **5 mẫu phiếu in** (`Phiếu tạm tính`, `Hoá đơn thanh toán`, `Phiếu tách bếp`, `Phiếu huỷ món`, `Phiếu đổi bàn`): tiêu đề, chân trang, cỡ chữ (`6pt–16pt`), ẩn/hiện từng khối thông tin, chọn danh mục hiện giá trên phiếu bếp.
   - Chọn 1 trong 3 chế độ in vật lý: **Trình duyệt (`--kiosk-printing`)**, **Cáp USB Android POS (`RawBT`)**, hoặc **LAN ESC/POS (`IP:9100`)**, kèm nút **In phiếu kiểm tra 80mm** và **Test bung két tiền (RJ11)**.
4. **Danh mục Thông báo & Giọng nói QR:** Chỉnh nội dung thông báo hiển thị trên POS/trang QR, cấu hình nhắc đơn QR quá hạn và tự động huỷ đơn QR.
5. **Thẻ QR & Bảo mật QR:** Tuỳ biến mẫu thẻ QR in dán bàn/mang về và thiết lập khoá Wi-Fi/GPS.
6. **Chống sót đồ gọi thêm trong Ghi chú QR (`QrNoteGuard`):** Trong **Tab `Trang khách QR`** của `/settings`, quản lý có thể bật/tắt bộ lọc ghi chú QR, chỉnh tối đa 12 **chip gợi ý chế biến nhanh**, bổ sung **từ đồng nghĩa / viết tắt** của quán (VD: `Bò Mỹ <- ba chi bo`) và chạy **bộ thử nghiệm nhanh** ngay trước khi lưu.

---

## PHẦN III. CÂU HỎI THƯỜNG GẶP & XỬ LÝ NHANH TẠI QUẦY (FAQ)

| Tình huống tại quán | Cách xử lý ngay trên hệ thống |
| :--- | :--- |
| **1. Khách gọi "Mì cay hải sản cấp 2, không ăn rau, đổi ngao sang mực, thêm bò Mỹ, 1 trà đào size L mang về"** | 1. Chọn **Mì cay hải sản** → tích **Cấp 2**, bỏ tích **Rau**, bỏ tích **Ngao** (tự hiện `↳ Thay thế bằng Mực`), tích thêm **Bò Mỹ (+10k)**.<br>2. Chọn **Trà đào** → tích **Size L (+5k)** và bật cờ **Gói mang về** cho dòng món đó → bấm **Tách bếp**. |
| **2. Khách đặt Mang về #03 nhưng đổi ý muốn vào ngồi Bàn 05 (hoặc gộp với bạn ở Bàn 08)** | Chọn đơn **Mang về #03** → bấm **Chuyển / Ghép / Đổi bàn** → chọn **Chuyển bàn (`MOVE`)** vào Bàn 05 đang trống hoặc **Ghép bàn (`MERGE`)** vào Bàn 08 đang ngồi. |
| **3. Khách bàn 04 chỉ muốn trả tiền trước phần đồ uống của 1 bạn về sớm** | Mở hoá đơn Bàn 04 → chọn **Tách thanh toán** (hoặc **Tạm tính tách đơn**) → chọn đúng các món cần trả → chốt thanh toán tạo hoá đơn con `PAID`, các món còn lại giữ nguyên trên Bàn 04. |
| **4. Thu ngân chọn nhầm PTTT Tiền mặt thay vì Chuyển khoản sau khi đã đóng đơn** | Vào **Hoá đơn (`/invoices`)** → mở chi tiết đơn → bấm **Sửa PTTT** chọn `Chuyển khoản` và ghi lý do → Quản lý (`invoices:approve`) vào bấm **Duyệt**, số liệu Kết ca & Mã QR tự động cập nhật lại chính xác. |
| **5. Hôm nay quán hết Mực hoặc hết món trong giờ cao điểm** | Trên máy POS cảm ứng vào **Quản lý → Báo hết món 1 chạm (`/pos/touch/stock-status`)** (hoặc `/menu` trên Desktop) gạt tắt món/topping. POS và trang QR khách sẽ khoá món ngay lập tức qua realtime. |
| **6. Khách gọi nhiều phần cùng một món ăn thêm (VD: "2x Xúc xích, 1x Bò Mỹ" trên 1 hoặc 2 tô Mì)** | Trong `/menu`, bật **`Cho phép chọn số lượng`** trên nhóm **Đồ ăn thêm** (trần tổng phần lấy theo `Tối đa`). Khi gọi món trên QR hoặc POS, chạm 1 lần chọn `1 phần`, dùng nút **`− / +`** ngay dưới thẻ topping để tăng/giảm phần. Khi tách bếp: topping `SL = 1` để trống cột SL (`+ Bò Mỹ (10k)`), topping `SL >= 2` in `x2` (nếu 1 tô) hoặc `x2/món` (nếu gọi từ 2 tô trở lên); hoá đơn in `+ Xúc xích (5k) x2`. |
| **7. Triển khai máy POS Android `iMin D3-505` cắm cáp USB vào máy in nhiệt `iPOS.vn iTP6` & két tiền `RJ11`** | 1. Cắm cáp USB từ **Cổng số 3 (USB-B)** máy in `iTP6` vào cổng USB của `iMin D3-505`, dây két tiền cắm vào **Cổng số 5 (RJ11 24V)**.<br>2. Cài **RawBT Print Service** trên `iMin D3-505`, chọn kết nối `USB` tới `iTP6` (`80mm / 576 dots`).<br>3. Trên Web POS vào **`/pos/touch/printer`** (hoặc **`/settings` → Tab `Phiếu in`**), chọn **`Cáp USB trực tiếp trên Android POS (RawBT)`** (hoặc **`Dây mạng LAN :9100`** nếu cắm cổng Ethernet số 4) rồi bấm **In phiếu kiểm tra 80mm** và **Test bung két tiền (RJ11)**. |
| **8. Khách quét QR không tích chọn topping trả phí mà gõ `"lấy thêm nấm kim châm"` vào ô ghi chú (hoặc quán muốn thêm từ viết tắt riêng)** | 1. Ngay trên màn hình chọn món QR, nút gửi tự khoá kèm thẻ nhắc 1 chạm **Chọn Nấm kim châm (+10.000đ)** — khách bấm 1 lần là tự tích tuỳ chọn, cộng giá đúng và dọn gọn ghi chú.<br>2. Nếu khách đã tích sẵn Nấm kim châm và chỉ ghi *"để riêng nấm kim châm"*, hệ thống cho qua không chặn.<br>3. Các ghi chú mơ hồ (*"cho nhiều thịt bò thêm"*) hiện huy hiệu **Kiểm tra ghi chú** tại POS để thu ngân rà trước khi gửi bếp.<br>4. Quản lý vào **`/settings` → Tab `Trang khách QR`** để thêm từ đồng nghĩa viết tắt riêng của quán hoặc chỉnh các chip ghi chú chế biến. |
| **9. Khách Bàn 10 đã đứng dậy ra quầy thanh toán nhưng thu ngân chưa kịp bấm `Thanh toán`, đúng lúc khách mới ngồi vào Bàn 10 quét QR** | 1. **Cách nhanh nhất (Lớp 1):** Ngay khi in tạm tính hoặc khách đi ra quầy, bấm **Tạm tính & Chuyển bill ra quầy** (hoặc **Chuyển bill ra quầy (Trả bàn trống)**) để đưa hoá đơn lên dải **`Chờ thanh toán tại quầy`**. Bàn 10 trở về trống để khách sau tự gọi món độc lập.<br>2. **Nếu khách mới lỡ quét trước khi quầy bấm chuyển bill (Lớp 2):** Trang QR tự giấu món của khách trước (chỉ hiện thanh *"Bạn đã đặt món tại bàn này trước đó phải không? → Xem món đã gọi"* ở chế độ xem trước, chưa gắn phiên nếu chưa bấm *"Đúng, đây là đơn nhóm tôi"*) và khi gửi món sẽ mở bảng chọn kèm hộp thoại xác nhận 2 bước (*Nhóm tôi đã gọi món trước đó* lên đầu vs *Tôi là khách mới*; nếu bàn đã in tạm tính sẽ tự xếp vào hàng chờ). POS gắn huy hiệu **`Khách mới (+1)`** trên Bàn 10: thu ngân mở hộp thoại chọn đơn để duyệt đơn mới (tự đẩy đơn cũ ra quầy thu tiền) hoặc bấm **Gộp vào đơn bàn** nếu thực chất hai người đi chung nhóm. Nếu bấm chuyển nhầm, dùng **Đưa lại vào bàn**. |
| **10. Khách đã thanh toán giữ bàn (màu xanh ngọc) muốn đổi sang bàn khác hoặc khách đã rời bàn** | Thẻ bàn giữ trên Desktop POS được giữ gọn; bấm vào thẻ bàn để mở panel bên phải: bấm **`Đổi bàn`** để chuyển sang bàn trống (`MOVE`) hoặc hoán đổi với bàn đang phục vụ (`SWAP`) — nếu có đơn gọi thêm liên kết sẽ chuyển cả hai cùng lúc, không ảnh hưởng Kết ca. Khi khách về hẳn, bấm **`Khách đã rời bàn`** (có nút **Hoàn tác** trong 8 giây). |
| **11. Hai khách ngồi chung một bàn rồi một người chuyển qua bàn khác, muốn tách riêng thành hoá đơn độc lập** | Mở bàn → bấm **`Đổi / Gộp / Tách bàn`** → chọn tab **`Tách sang bàn khác`**. Gỡ giảm giá trước nếu đơn đang áp ưu đãi → chọn số lượng từng món cần tách và bàn trống đích → bấm **Xác nhận Tách bàn**. Các món đã báo bếp tự in phiếu báo đổi bàn kèm danh sách món vừa tách; phiếu tạm tính đơn gốc (nếu đã in) tự huỷ hiệu lực để nhắc in lại. |
| **12. Muốn ẩn/hiện dòng `Phương thức thanh toán` trên Hoá đơn thanh toán hoặc kiểm tra định dạng `In`/`Out` & `ĐC | ĐT`** | Vào **`/settings` → Tab `Phiếu in` → `Hoá đơn thanh toán`**, bật/tắt công tắc **`Phương thức thanh toán`** (độc lập với mục *Chi tiết Tiền mặt & Chuyển khoản QR*). Trên cả Hoá đơn thanh toán và Phiếu tạm tính, `ĐC` và `ĐT` được gộp gọn trên 1 dòng ngăn cách bởi `|`; thời gian hiển thị `In`/`Out` gọn 1 dòng khi cùng ngày và tách 2 dòng (`In` trên `Out`) khi qua ngày (`+07:00`). |
