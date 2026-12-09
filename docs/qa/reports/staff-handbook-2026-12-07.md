# Đối chiếu cẩm nang POS nội bộ

Mốc nguồn `7810d9ff0ae448b45d3b4b5e60ba8135c5b9e4e2` trên `origin/main`. Ngày 07/12/2026, các đường dẫn dưới đây mở được bằng phiên nhân viên có quyền trên VPS. Phần đối chiếu ghi nhận đường dẫn và tên màn hình. Mã bản dựng web và API đang phục vụ trên VPS chưa được xác nhận từ hồ sơ phát hành.

## Các màn hình và bài cần đối chiếu

| Màn hình | Đường dẫn đã mở trên VPS | Bài theo phân hệ | Kết quả cần ghi khi thử nghiệp vụ |
| --- | --- | --- | --- |
| Tổng quan | `/dashboard`, `/pos/touch/dashboard` | `dashboard` | Phạm vi kỳ báo cáo, cách đọc doanh thu và cảnh báo. |
| Bán hàng POS | `/pos`, `/pos/touch`, `/pos/touch/hub` | `pos-counter`, `qr-order` | Đơn tại bàn và mang về, giỏ tạm, thay đổi bàn, lượt gửi bếp, tạm tính và thanh toán. |
| Máy in thiết bị | `/pos/printer`, `/pos/touch/printer` | `pos-printer` | Chế độ in đang chọn, phiếu đúng trạm, kết quả giấy và mở két. |
| Thực đơn | `/menu`, `/pos/touch/menu`, `/pos/touch/stock-status` | `menu` | Nhóm tùy chọn, giới hạn số lượng và trạng thái hết món tại POS và QR. |
| Mã giảm giá | `/discounts`, `/pos/touch/discounts` | `discounts` | Điều kiện áp dụng, tổng sau giảm giá và xử lý khi hết lượt. |
| Hóa đơn | `/invoices`, `/pos/touch/invoices` | `invoices` | Tìm chi tiết, in lại, yêu cầu điều chỉnh và kết quả duyệt. |
| Nhập hàng | `/inventory`, `/pos/touch/inventory` | `inventory` | Tổng, nguồn tiền và ảnh hưởng tới tiền két. |
| Ngân sách và kết ca | `/cashflow`, `/pos/touch/cashflow` | `cashflow` | Đếm theo mệnh giá, số dự kiến theo quyền, giải trình khi lệch. |
| Mã QR thanh toán | `/payment-qr`, `/pos/touch/payment-qr` | `payment-qr` | Thứ tự nhận tiền, hạn mức và tài khoản trên phiếu. |
| Nhân sự | `/employees` | `employees` | Trạng thái nhân viên, liên kết tài khoản và lịch sử thay đổi theo quyền. |
| Ngày công | `/schedules` | `schedules` | Tuần, ca, giờ lẻ, cảnh báo chưa lưu và kết quả sao chép. |
| Lương | `/payroll` | `payroll` | Kỳ, dữ liệu nguồn và tiền lương sau điều chỉnh. |
| Master Data | `/master-data` | `master-data` | Danh mục dùng lại, tên trùng và dữ liệu ngừng sử dụng. |
| Phân quyền | `/rbac` | `rbac` | Quyền thao tác, tác động khi đổi quyền, phiên được thu hồi. |
| Cài đặt cửa hàng | `/settings`, `/pos/touch/settings` | `store-settings` | Cài đặt dùng chung, ảnh hưởng lên quầy, QR và mẫu phiếu. |
| Hồ sơ cá nhân | `/profile`, `/pos/touch/profile` | `profile` | Hồ sơ, đăng nhập lại, thiết lập bảo mật và tuỳ chọn cá nhân. |

Tên bài, thao tác và ảnh được lưu theo [nội dung quầy](../../../apps/api-server/src/modules/handbook/content/pos.json) và [nội dung quản lý](../../../apps/api-server/src/modules/handbook/content/office.json). Khi cập nhật, đối chiếu cả thao tác lặp ở nhiều màn hình như lọc cột, xuất Excel, xem lịch sử và sử dụng Lona.

## Kết quả trên môi trường kiểm thử

- Có 17 bài theo phân hệ, 12 bài theo công việc, 89 mục và 25 ảnh từ dữ liệu đào tạo. Các bài theo phân hệ đều có ảnh và chú thích. Từng ảnh có tệp tương ứng được đóng gói vào backend. API yêu cầu phiên hợp lệ cho cả bài và ảnh.
- Luồng mẫu trên Bàn 03 nhận hai Coca từ QR, duyệt riêng rồi gửi bếp, nhận thêm một Coca và kiểm tra hai lượt bếp. Phiếu tạm tính giữ bàn đang phục vụ. Checkout chặn tổng tiền kết hợp nhập sai. Khi thu đúng 20.000 đ tiền mặt và 25.000 đ chuyển khoản, hóa đơn đã thanh toán và bàn trở về trống. [Kịch bản và cách chụp lại ảnh mẫu](../../../apps/web-app/e2e/handbook-pilot.spec.ts)
- Bàn 04 gửi bếp trực tiếp từ đơn QR chờ. Đóng hộp thoại thanh toán toàn bộ giữ nguyên đơn 30.000 đ. Tách một Coca tạo hóa đơn 15.000 đ và giữ bàn đang phục vụ với một Coca còn lại. Tách hết phần còn lại chốt hóa đơn gốc và trả bàn về trống.
- Chromium và WebKit kiểm tra mở bài trực tiếp, quyền đọc của nhân viên, hai mục lục, phóng to ảnh và lối vào Hub theo kích thước thiết bị được hỗ trợ. Lượt đối chiếu hai tab đã mở POS trên VPS và bài QR đến thanh toán trên bản thử. Cả bảy ảnh của bài mẫu tải được và mở được chế độ phóng to.
- `pnpm -r typecheck` và `pnpm -r test` đạt trên nhánh triển khai. Vitest chạy 1.575 kiểm thử trên shared, API và web.
- Smoke test trên bản build web và API với PostgreSQL đào tạo đã đạt. Kiểm tra mở bài trực tiếp khi chưa đăng nhập, đăng nhập, mở bài từ sidebar, tải và phóng to ảnh, rồi đăng xuất. API từ chối đọc bài và ảnh khi thiếu phiên hợp lệ. Hai kịch bản nghiệp vụ Bàn 03 và Bàn 04 cũng chạy đạt trên cùng bản build.

## Bằng chứng để duyệt tại quán

Lần kiểm tra trước phát hành mở lại POS, máy in, Hub cảm ứng, hóa đơn, kết ca, thực đơn và hồ sơ qua phiên nhân viên. `/api/v1/health` trả HTTP 200, báo API hoạt động và PostgreSQL kết nối. Trình duyệt tải điểm vào web `/assets/index-Bxij3TEw.js`. HTTP health không công bố commit. Đối chiếu commit, image ID và hồ sơ phát hành của Caddy và API từ console VPS vẫn đang chờ thực hiện.

- Ghi mã bản dựng web và API, vai trò, thiết bị và cấu hình liên quan. Mở cẩm nang và POS song song. Với mỗi thao tác, ghi kết quả mong đợi, kết quả thực tế, mục liên quan và ảnh đối chiếu.
- Chọn dữ liệu dành cho kiểm thử. Kiểm tra trên màn hình bằng dữ liệu thử và dùng ảnh chụp từ môi trường đào tạo khi cần tái lập. Ghi kết quả riêng cho máy in theo trạm, phiếu giấy và két tiền.
- Cho nhân viên thử dùng cả hai mục lục mà không được chỉ trước. Bài đủ điều kiện khi người thử tìm được thao tác và nhận biết kết quả. Ghi lại điểm chưa rõ và kết quả sau khi sửa.
- Ghi riêng các biến thể theo quyền, thiết bị, cấu hình và trạng thái đơn. Mục chưa có bằng chứng vẫn nằm trong đối chiếu đợt. Chỉ xác nhận nghiệm thu khi mọi mục trong phạm vi đều đạt.

[Kịch bản đường dẫn và quyền đọc](../../../apps/web-app/e2e/handbook-responsive.spec.ts) · [Checklist thiết bị thực](../preprod-e2e-2026-12/HARDWARE-UAT-CHECKLIST.md) · [Quy trình đối chiếu phiên bản VPS](../../operations/git-and-vps-deployment.md#đối-chiếu-image-đang-phục-vụ-với-git)


## Bản bổ sung ảnh theo từng bước

Nội dung sử dụng các màn hình nghiệp vụ trên mốc `7810d9ff0ae448b45d3b4b5e60ba8135c5b9e4e2` của `origin/main` và tiếp nối bản cẩm nang nội bộ `d1e4d8e`. Các ảnh dùng dữ liệu đào tạo từ hệ thống POS có API và PostgreSQL. Ảnh hoặc thông tin dùng để quét mã và nhận chuyển khoản được che ở những màn cần minh hoạ.

- Cẩm nang gồm 29 bài và 93 mục, với ít nhất một ảnh cho mỗi mục. Có 138 tệp ảnh được dùng tại 203 vị trí. Trong đó 115 vị trí gắn ngay dưới bước tương ứng.
- Bài mẫu tách món theo dõi từ điểm mở trên máy tính và POS cảm ứng đến màn chọn số lượng, phiếu tạm tính, đơn gốc còn một món và sơ đồ sau khi thu phần còn lại. Phiếu 15.000 đ giữ đơn gốc 30.000 đ. Thu 15.000 đ cho phần đầu giữ bàn đang phục vụ. Thu hết phần còn lại trả bàn về trống.
- Các nhóm nhu cầu thường gặp minh hoạ bằng ảnh đúng trạng thái, gồm giỏ lưu tạm và khi mở lại, chuyển hoặc gộp bàn, ảnh trước và sau khi báo hết món, yêu cầu sửa phương thức thanh toán và kết quả duyệt, biên bản kết ca, lịch đã lưu và cấu hình theo quyền.
- Smoke test trên bản build mở đủ 29 bài bằng phiên nhân viên ở kích thước 390 × 844, đọc được ảnh tại đủ 203 vị trí và kiểm đúng vị trí trong từng bước. Playwright kiểm các lối vào, phóng to ảnh và định vị mục trên Chromium và WebKit. Hub được kiểm ở kích thước máy tính bảng và máy tính. Kịch bản cũng kiểm API từ chối yêu cầu đọc bài và ảnh từ phiên chưa đăng nhập. [Kịch bản kiểm tra toàn bộ cẩm nang](../../../apps/web-app/e2e/handbook-catalog.spec.ts)
- Phần máy in minh họa lệnh và kết quả trong ứng dụng. Máy in nhiệt, phiếu giấy và két cần được quan sát tại quầy. Phần xác thực hai bước và Lona minh họa các màn dẫn vào thao tác. Mã xác thực, mã dự phòng và kết quả Lona trên hệ thống thật chưa được diễn tập.


## Chú thích và ảnh theo giao diện sáng, tối

Chú thích gồm tên màn hình hoặc kết quả và dòng giải thích căn giữa. Các ảnh mở phóng to dùng cùng ảnh và chú thích với bài. Chế độ theo thiết bị dùng ảnh tương ứng với giao diện POS tại thời điểm đọc.

Có 138 cặp ảnh cho 203 vị trí trong 29 bài. Bản tối của các màn hình là ảnh chụp từ giao diện tối POS. Hai ảnh phiếu tạm tính có bản xem nền tối để đọc trong cẩm nang. Phần giấy in vẫn theo mẫu in của POS.

Playwright kiểm tra đổi sáng sang tối và ngược lại, vị trí chú thích và ảnh mở phóng to trên Chromium và WebKit. Smoke test trên bản build kiểm cùng nội dung trên màn hình 390 × 844 ở cả hai chế độ, bao gồm quyền đọc ảnh khi chưa đăng nhập.


## Rà soát chú thích và trạng thái minh họa

Đối chiếu riêng hai chế độ phát hiện ảnh lịch sử phiên đăng nhập ở chế độ tối chụp khi danh sách rỗng và lớp che trên ảnh tạm ngưng nhân viên ở chế độ sáng đè lên câu xác nhận. Đã chụp lại hai cặp đó và đồng bộ ảnh chọn nhân viên chấm công ở trạng thái đã chọn. Bài giỏ lưu tạm có thêm ảnh xác nhận hủy và ảnh sơ đồ sau khi giỏ bị xóa.

Bản rà soát có 29 bài, 93 mục và 140 cặp ảnh ở 205 vị trí. Kết quả này kiểm nội dung hiển thị và các thao tác thử trong môi trường đào tạo. Để nghiệm thu tại quán, người làm ca cần tự tìm và làm theo bài trên thiết bị thường dùng. Máy in phiếu, két tiền, xác thực hai bước và kết quả trả lời Lona cần bằng chứng riêng theo cấu hình đang sử dụng.

## Kiểm thử quyền đọc theo tài khoản

Máy chủ lọc 29 bài theo quyền của từng mục. Kiểm tra 165 mục với 79 tổ hợp quyền tối thiểu để bảo đảm phần được phép đọc vẫn có ảnh. Đối chiếu đủ 93 mã neo cũ với bản trước khi phân quyền.

- Tài khoản chỉ xem POS đọc được tạm tính tách món. Cả hai tệp ảnh xác nhận thanh toán trả `403` cho đến khi tài khoản được cấp quyền Thanh toán.
- Người gửi yêu cầu sửa phương thức thanh toán và người duyệt nhận các mục theo quyền riêng. Bản hiển thị cũng lọc bài liên quan, tìm kiếm và các ảnh chi tiết quản trị.
- Kiểm thử trình duyệt giữ bài và ảnh phóng to đang mở khi thu hồi quyền. Nội dung cũ biến mất ngay khi nhận sự kiện quyền, kể cả khi tab bỏ lỡ lần cấp quyền trước đó.
- Phiên thiếu, hết hạn hoặc bị thu hồi nhận `401`. Tệp ngoài danh mục trả `404`. Super Admin đọc đủ 29 bài ở cả hai giao diện.

## Triển khai cẩm nang theo giao diện thao tác (`codex/handbook-responsive`)

### 1. Mốc đối chiếu & trạng thái môi trường

- **Nguồn nghiệp vụ (`origin/main`):** `7810d9ff0ae448b45d3b4b5e60ba8135c5b9e4e2` (xác minh khớp merge-base của `codex/pos-handbook`).
- **Bản nền cẩm nang (`codex/pos-handbook`):** `29fe4666cb227c336d187391a5662082b4a4dfa3`.
- **VPS (`https://pos.anvattran.com/`, host `103.252.136.192`, đối chiếu chỉ đọc qua SSH + phiên `superadmin` trên Ego Lite):**
  - Checkout `/opt/fnb-pos`: nhánh `main...origin/main`, `HEAD = 7810d9ff0ae448b45d3b4b5e60ba8135c5b9e4e2` (khớp 100% `origin/main`).
  - Container `fnb-pos-api-server-1` (`04b30283c4be493baf7e23ec874d0d7e600639716260307fb1faee4d23465e50`, `healthy`): image `fnb-pos-api:29fe4666cb22-20261207T133122Z-1567` (`sha256:93d7b17adc8690a61a3c2640fb466987626f165d1f5f3a49cd81df8dbb86ba8b`), nhãn `org.opencontainers.image.revision = 29fe4666cb227c336d187391a5662082b4a4dfa3`, khớp `localImageId` và `sourceRevision` trong `/root/fnb-pos-handbook-releases/29fe4666cb/api/api-release.json`.
  - Container `fnb-pos-caddy-1` (`1a6f927e6df255ed68298a9cd232ce6267e77dc2790db7910eeb9c78a50d8928`, `Up`): image `fnb-pos-caddy:handbook-29fe4666cb` (`sha256:963478c7ab3de2c565f176f8eb99db45386921a4cc0a41a6ee05cf663e8362ce`), nhãn `org.opencontainers.image.revision = 29fe4666cb227c336d187391a5662082b4a4dfa3`, phục vụ bundle `/assets/index-BFHO5ClE.js`.
  - `/api/v1/health` trả HTTP 200 (`status: "ok"`, `database: "connected"`).
  - **Khác biệt giữa `origin/main` (`7810d9ff`) và bản đang phục vụ trên VPS (`29fe4666`):** `29fe4666` dựng trực tiếp trên merge-base `7810d9ff` và chỉ cộng thêm bản cẩm nang nền `codex/pos-handbook` (chưa có bộ chọn `Giao diện đang thao tác`). **0 màn hình nghiệp vụ bị lệch** giữa `origin/main` và VPS; chỉ có màn `/handbook` đã bật bản nền `29fe4666`.
  - **Đối chiếu UI & nhãn nút trực tiếp trên VPS (chỉ đọc, không tạo/sửa dữ liệu):** đã mở đủ 20 đường dẫn (`/pos`, `/pos/printer`, `/pos/touch`, `/pos/touch/hub`, `/pos/touch/stock-status`, `/pos/touch/printer`, `/handbook` và 14 màn quản trị `/dashboard`..`/profile`); 100% tiêu đề, nhãn tab (`Bàn/Sơ đồ Bàn`, `Món/Thực đơn`, `Đơn/Hoá đơn`, `Tất cả`, `Phòng bàn/Bàn`, `Mang về`, `Lưu tạm`), nhãn nút thao tác và cấu trúc 12 ô trên `/pos/touch/hub` (không có 5 phân hệ quản trị chỉ có ở máy tính) đều khớp nội dung 29 bài cẩm nang.
- **Thiết bị thật (điện thoại, máy tính bảng, máy in nhiệt 80 mm, két tiền):** **Chưa xác minh** (chỉ kiểm thử qua Playwright Chromium/WebKit trên stack cô lập).

### 2. Kiến trúc bộ chọn giao diện, ranh giới thật và tối ưu ảnh

- **Bộ chọn `Giao diện đang thao tác`:** Giữ một bài và một URL (`/handbook/:id#muc-...`) cho mỗi chủ đề; 4 chế độ gồm `Tự động`, `POS thường – màn hình rộng`, `POS thường – màn hình hẹp`, `POS cảm ứng`. Chế độ `Tự động` dựa theo lối vào (`fromTouchHub`), chế độ thiết bị POS (`fnb-pos-device-mode`) và ranh giới thật của ứng dụng (`820 px` cho POS thường, tối thiểu `768 px` cho Touch Shell, và `640/641 px` chiều cao cho thanh thao tác POS cảm ứng chuyển `Đổi/Gộp bàn` + `Giảm giá` vào `Thêm…`). Lựa chọn thủ công lưu theo `sessionStorage`, giữ nguyên khi chuyển bài và chỉ đổi nội dung hướng dẫn.
- **Tải ảnh theo vùng cuộn & phóng/kéo trên di động:** `IntersectionObserver` (`rootMargin: 80px 0px`) chỉ tải ảnh khớp giao diện và theme đang xem; không tải trước ảnh ngoài vùng cuộn, ảnh theme đối diện hoặc ảnh giao diện chưa chọn. Hộp thoại xem ảnh hỗ trợ phóng `100%–350%`, nhấn đúp, chụm 2 ngón (pinch-to-zoom) và kéo xem (pan).
- **Sửa lỗi phát hiện trong phạm vi kiểm thử:** Tách `GET /api/v1/handbook/images/*` sang rate-limit bucket riêng (`handbook-img:<actor>`, 1200 req/phút) trong `RateLimitGuard` để việc đọc cẩm nang nhiều ảnh không làm cạn quota `api:<actor>` (300 req/phút) của các API bán hàng POS trực tiếp.
- **Tối ưu ảnh (trước → sau):**
  - Trước (`29fe4666`): `405` tệp (`341 .webp` + `64 .png`, gồm `73` tệp mồ côi), tổng **`15.923.414 bytes` (`15,19 MB`)**.
  - Sau (đã xoá 73 ảnh mồ côi, chuyển toàn bộ PNG sang WebP lossless `effort: 6`, bổ sung 16 cặp ảnh biến thể giao diện thật sáng/tối = 32 tệp mới): `364` tệp (`364 .webp` = `182` cặp sáng/tối, `0 .png`, `0` ảnh mồ côi, `0` ảnh thiếu), tổng **`10.215.234 bytes` (`9,74 MB`)** — giảm ròng **`41` tệp** và **`5.708.180 bytes` (`5,44 MB`, `-35,85%`)**.

### 3. Checklist rà soát 29 bài (165 mục, 65 mục có biến thể giao diện, 15 mục có ghi chú phạm vi giao diện)

| Loại | Mã bài | Số mục | Số mục có biến thể | Tóm tắt khác biệt giao diện / ghi chú phạm vi |
| --- | --- | ---: | ---: | --- |
| Phân hệ | `pos-counter` | 17 | 14 | 3 thẻ `Bàn · Món · Đơn` `< 820 px`, thanh nổi `Xem đơn`, nhãn rút gọn `Tạm tính QR`/`Đổi bàn`, thanh thao tác Touch `640/641 px` (`Thêm…`), `Quản lý bàn vật lý` chỉ có trên POS thường |
| Phân hệ | `qr-order` | 5 | 3 | Nhận/duyệt đơn QR theo giao diện; `Lấy/in/đổi thẻ QR` & `Bảo mật QR` chỉ có trên POS thường |
| Phân hệ | `pos-printer` | 7 | 3 | Lối vào `/pos/printer` vs `/pos/touch/printer`; `Mở két` 1 chạm chỉ có trên header POS cảm ứng; `Lịch sử` trên header chỉ có ở POS thường |
| Công việc | `qr-den-thanh-toan` | 9 | 8 | Trọn luồng QR → bếp → tạm tính → thanh toán → tra hoá đơn cho rộng, hẹp và cảm ứng |
| Công việc | `tao-va-luu-gio-pos` | 5 | 4 | Lưu tạm & mở giỏ trên rộng, hẹp (`thẻ Đơn`) và thẻ `Lưu tạm` POS cảm ứng |
| Công việc | `chuyen-ghep-doi-ban` | 5 | 1 | `Đổi bàn` màn hẹp vs `Đổi/Gộp bàn` trên hàng 2 (`>= 641 px`) hoặc trong `Thêm…` (`<= 640 px`) ở POS cảm ứng |
| Công việc | `tam-tinh-va-thanh-toan-tach-mon` | 2 | 2 | Bài mẫu trọng điểm: đường vào, hộp thoại chọn số lượng, trạng thái còn lại và giải phóng bàn trên đủ 3 giao diện |
| Phân hệ | `dashboard` | 8 | 1 | Lối vào sidebar (desktop/mobile) vs Trung tâm Quản lý (`/pos/touch/dashboard`) |
| Phân hệ | `menu` | 10 | 2 | Thẻ di động `Đang bán`/`Hết món` dưới `820 px`; màn 1 chạm `/pos/touch/stock-status` chỉ có trong POS cảm ứng |
| Phân hệ | `discounts` | 4 | 2 | Lối vào + đường mở `Giảm giá` trên POS cảm ứng (`640/641 px`) |
| Phân hệ | `invoices` | 7 | 1 | Lối vào sidebar vs `/pos/touch/invoices` |
| Phân hệ | `inventory` | 6 | 1 | Lối vào sidebar vs `/pos/touch/inventory` |
| Phân hệ | `cashflow` | 7 | 1 | Lối vào sidebar vs `/pos/touch/cashflow` |
| Phân hệ | `payment-qr` | 5 | 1 | Lối vào sidebar vs `/pos/touch/payment-qr` |
| Phân hệ | `employees` | 6 | 1 | Ghi chú phân hệ chỉ có trên giao diện quản trị máy tính/điện thoại (không nằm trên Touch Hub) |
| Phân hệ | `schedules` | 7 | 1 | Chế độ di động `Theo ngày` / nút `Ma trận` dưới `768 px`; chỉ có ngoài Touch Hub |
| Phân hệ | `payroll` | 5 | 1 | Chỉ có trên giao diện quản trị (không nằm trên Touch Hub) |
| Phân hệ | `master-data` | 5 | 1 | Chỉ có trên giao diện quản trị (không nằm trên Touch Hub) |
| Phân hệ | `rbac` | 6 | 1 | Chỉ có trên giao diện quản trị (không nằm trên Touch Hub) |
| Phân hệ | `store-settings` | 4 | 1 | Lối vào sidebar vs `/pos/touch/settings` |
| Phân hệ | `profile` | 4 | 2 | Lối vào menu tài khoản vs `/pos/touch/profile` + đăng xuất trên Touch Hub |
| Công việc | `start-staff-shift` | 2 | 2 | Đăng nhập & chọn/chuyển POS cảm ứng, kết ca trên Touch |
| Công việc | `opening-and-closing-cash` | 6 | 2 | Kiểm ngân sách & kết hợp thanh toán từ Touch Hub |
| Công việc | `correct-paid-invoice` | 4 | 1 | Đường mở hoá đơn đã thanh toán trên hẹp & Touch Hub |
| Công việc | `record-supplier-purchase` | 2 | 1 | Đường vào nhập hàng từ Touch Hub |
| Công việc | `update-stock-during-service` | 4 | 2 | Bật/tắt hết món từ `/menu` (rộng/hẹp) vs `/pos/touch/stock-status` (cảm ứng) |
| Công việc | `hire-and-calculate-payroll` | 6 | 2 | Hồ sơ nhân sự (ngoài Touch Hub) & chấm công di động (`Theo ngày`/`Ma trận`) |
| Công việc | `audit-and-export` | 5 | 2 | Lịch sử thay đổi & nhật ký phiên khi đang ở POS cảm ứng |
| Công việc | `use-lona` | 2 | 1 | Nút Lona trên header; biểu tượng nổi Lona ẩn dưới `768 px`, trong Touch Shell và tại `/pos`, `/menu` |

### 4. Kết quả kiểm thử (Playwright trên bản build + Vitest + Typecheck/Lint)

- **Responsive (`e2e/handbook-responsive.spec.ts` trên `vite preview` bản build, 4 projects Chromium & WebKit):** **45 passed, 0 failed, 3 skipped** (3 skip có chủ đích tránh lặp ma trận 12 viewport đã chạy trên cả Chromium lẫn WebKit và bỏ qua Touch Hub trên `webkit-mobile` `< 768 px`). Đã kiểm đủ 12 kích thước (`320×568`, `360×800`, `390×844`, `430×932`, `844×390`, `768×1024`, `820×1180`, `1024×768`, `1180×820`, `1366×768`, `1440×900`, `1920×1080`) × Sáng/Tối, ranh giới `767/768`, `819/820`, thanh thao tác POS cảm ứng `640/641`, xoay màn hình, bàn phím di động khi tìm kiếm, giữ lựa chọn thủ công qua bài, đặt lại Tự động, phóng/kéo ảnh và kiểm request không tải trước ảnh ngoài vùng cuộn/theme đối diện/giao diện chưa chọn.
- **Workflow & Logic (`e2e/handbook-pilot.spec.ts` `@real` trên bản build API + Web + PostgreSQL cô lập):** **7 passed, 0 failed, 0 skipped**.
  - Bài Tách món chạy trọn 4 điểm kiểm tra UI + API trên đủ 3 giao diện (`desktop-wide` 1440×900, `desktop-narrow` 390×844, `touch` 1024×768 + thanh thao tác `640/641`): kiểm tổng tiền, khoá `+` & API từ chối vượt số lượng/lệch tổng `SPLIT`, tạm tính & huỷ hộp thoại giữ `SERVING`/`OCCUPIED`, thanh toán một phần tạo hoá đơn con `PAID` giữ đơn gốc `SERVING`, thanh toán phần còn lại chốt `PAID` + giải phóng bàn `AVAILABLE`, đối chiếu đủ 6 hoá đơn trong `/invoices`.
  - Hồi quy 29 bài: đơn mang về (`tableId=null`, `takeawayNumber>=1`), tách bếp lượt 1 & bổ sung lượt 2, nhận & duyệt đơn QR, lưu/mở đơn nháp, thao tác bàn (`MOVE`/`SWAP`/`MERGE`/`TO_TAKEAWAY`), tạm tính vs thanh toán, kiểm đủ 14 màn hình quản lý + `/pos/printer` + `/pos/touch/printer` + `/pos/touch/stock-status` + `/pos/touch/hub` + chuyển chế độ di động `/schedules` + chặn `403` các màn hình quản lý với thu ngân.
- **RBAC & Full Catalog Build Smoke (`e2e/handbook-catalog.spec.ts` `@real` trên bản build API + Web):** **3 passed, 0 failed, 0 skipped**.
  - Quét giải mã đủ 29 bài, 253 vị trí di động + 85 vị trí biến thể rộng/cảm ứng ở cả Sáng và Tối (tổng 676 lượt giải mã ảnh thực, không tải chéo theme đối diện).
  - Kiểm đủ 4 vai trò: chưa đăng nhập/token lỗi (`401` + redirect `/login`), nhân viên quyền một phần (`thungan`: `200`/`403` trên cả ảnh gốc lẫn biến thể hẹp/cảm ứng sáng/tối + cấp và thu hồi quyền trực tiếp qua Socket.io tự đóng hộp thoại phóng ảnh và ẩn mục/ảnh), quản lý vận hành (`admin`: thấy 1/6 mục `rbac`, nhận `403` cho các mục & ảnh `superAdmin`), và `superadmin` (29/29 bài, 6/6 mục `rbac`, `200` toàn bộ ảnh).
- **Cổng chất lượng mã nguồn (`pnpm -r typecheck`, `pnpm -r lint`, `pnpm -r test`, `pnpm -r build`):** Đều đạt 100%, 0 lỗi.

### 5. Rà soát hiển thị responsive & chuẩn ảnh từng giao diện trên toàn bộ 29 bài / 165 mục

- **Đồng bộ hoá chuẩn ảnh theo thiết bị & chủ đề:**
  - Sửa triệt để `11` cặp ảnh Sáng/Tối lệch kích thước điểm ảnh, loại bỏ toàn bộ `36` ảnh dạng dải mảnh (`ratio > 4.2` hoặc `height < 120 px`), chụp mới bằng `deviceScaleFactor: 1` tại đúng khung nhìn `390×844` (hẹp/di động) và `1024×768` (POS cảm ứng + Touch Hub / các trang quản trị trong `/pos/touch/*`).
  - Tổng hợp kho ảnh sau khi dọn tệp mồ côi: **`670` tệp `.webp` lossless (`335` cặp sáng/tối)**, tổng dung lượng **`18.402.188 bytes` (`17,55 MB`)** (tăng từ `364` tệp / `10.215.234 bytes` ở vòng trước để phủ kín ảnh riêng đúng kích thước cho mọi mục trên cả 3 giao diện mà vẫn giữ chuẩn WebP lossless, `0` tệp `.png`, `0` tệp mồ côi, `0` cặp lệch kích thước Sáng/Tối, cô lập phân quyền từng tệp không trộn quyền giữa các vai trò).
  - Toàn bộ các mục chỉ khả dụng trên một giao diện (gồm `15` mục ban đầu cùng các mục con thuộc phân hệ quản trị chỉ có ở máy tính như Nhân sự, Ngày công, Bảng lương, Master Data, Phân quyền, Nhật ký hệ thống khi xem trên chế độ POS cảm ứng) đều khai báo `supportedSurface` để hiển thị nút chuyển nhanh ngay trong `handbook-availability-note`, đồng thời gắn `sourceSurface` (`Minh hoạ từ ...`) cho ảnh tham chiếu chéo phân hệ.
- **Cải tiến hiển thị responsive tại `/handbook`:**
  - Khung `<figure>` tự thích ứng bề rộng tự nhiên của ảnh (`max-w-[27rem]` cho ảnh dọc/hẹp, `max-w-2xl` cỡ trung, `max-w-4xl` cỡ rộng), gắn `aspect-ratio` dự phòng chống CLS, nút gợi ý `Phóng to` rõ ràng, và căn thẳng lề ảnh bước trên màn hình nhỏ (`< 640 px`) bằng `max-sm:-ml-6`.
  - Bổ sung thanh chọn giao diện nổi nhỏ gọn khi cuộn bài dài (`StickySurfaceBar`, hiển thị ở chiều cao khung nhìn `> 440 px`).
- **Kết quả kiểm thử xác nhận sau khi chốt thay đổi:**
  - **Typecheck, Lint & Unit Tests (`pnpm -r typecheck && pnpm -r lint && pnpm -r test`):** Pass 100%, 0 lỗi (`@fnb/shared`: `17` test files / `150` tests; `@fnb/api-server`: `68` test files / `694` tests gồm cổng kiểm tra 165/165 mục, tỉ lệ khung hình, Sáng/Tối trùng kích thước & rà quyền tối thiểu; `@fnb/web-app`: `132` test files / `750` tests).
  - **Build (`pnpm -r build`):** Build sạch `@fnb/shared`, `@fnb/api-server` (`dist/main.js` + assets `content/`) và `@fnb/web-app` (`vite build`).
  - **Responsive Playwright (`e2e/handbook-responsive.spec.ts` trên `vite preview` + built API, 4 projects Chromium & WebKit):** `49 passed, 3 skipped, 0 failed` (bao gồm ca mới kiểm tra ảnh dọc, căn lề bước di động, nút `Phóng to`, huy hiệu `Minh hoạ từ ...`, nút chuyển nhanh 1 chạm và thanh chọn nổi khi cuộn).
  - **Catalog & RBAC Build Smoke (`e2e/handbook-catalog.spec.ts` `@real`, 4 projects Chromium & WebKit):** `12 passed, 0 failed, 0 skipped` (mỗi trình duyệt quét đủ `29` bài / `165` mục / `3` giao diện trên Light & Dark: `244` vị trí ảnh di động + `478` vị trí biến thể rộng/cảm ứng, xác nhận `0` tràn ngang, chiều cao hiển thị `>= 48 px`, chú thích căn giữa, không tải chéo theme/giao diện, kèm RBAC 4 vai trò và thu hồi quyền trực tiếp).
  - **Workflow & Pilot (`e2e/handbook-pilot.spec.ts` `@real`, `--project=chromium-desktop` trên bản build):** `2 passed, 5 skipped (các ca capture khi đặt E2E_CAPTURE_HANDBOOK=1), 0 failed` — xác nhận luồng Tách món trên cả 3 giao diện và hồi quy 29 bài / 14 màn quản trị. (Lần chạy không lọc project ban đầu trên API giữ nguyên giới hạn tốc độ đăng nhập 5 lần/phút bị HTTP `429` do đăng nhập liên tiếp qua nhiều project cùng lúc từ `127.0.0.1` sau lượt catalog trước đó.)
- **Trạng thái phát hành sau vòng 165 mục:** Đã hoàn tất nâng cấp tiếp tại vòng 6 bên dưới.

### 6. Tự động nhận diện thiết bị, tách bài POS cảm ứng (30 bài / 176 mục) & chụp lại 100% ảnh full-size

- **Loại bỏ hoàn toàn bộ chọn giao diện thủ công:** Gỡ bỏ `HandbookSurfaceChoice`, `HandbookSurfaceChoiceSchema`, `supportedSurface`, `SurfaceSelectorBar`, `StickySurfaceBar` và nút `handbook-switch-supported-surface`. `/handbook` tự động áp dụng đúng giao diện của thiết bị đang xem (`< 820 px` → `desktop-narrow`, `>= 820 px` → `desktop-wide`, vào từ `/pos/touch/hub` hoặc `posDeviceMode === 'touch'` với `width >= 768 px` → `touch`).
- **Tách riêng bài `POS cảm ứng` (`pos-touch`, 11 mục) & ghim `fixedSurface: 'touch'`:** Bài `pos-touch` và các mục chỉ thao tác trên quầy cảm ứng (`pos-printer / Mở két từ màn bán hàng cảm ứng`, `menu / Báo hết món tại quầy cảm ứng`) luôn hiển thị ảnh chuẩn POS cảm ứng (`1024×768` / `1024×640`) ngay cả khi mở trên điện thoại `< 768 px`, giữ bố cục không tràn ngang và phóng to/kéo xem chi tiết mượt mà. Các phân hệ chỉ có trên máy tính (`employees`, `schedules`, `payroll`, `master-data`, `rbac`, `hire-and-calculate-payroll` và các mục xuất bảng lương/ngày công/nhân sự) giữ minh hoạ `1440×900` gắn nhãn `sourceSurface: 'desktop-wide'` (`Minh hoạ từ Bản đầy đủ`) khi xem từ `touch`.
- **Chụp lại full-size từng mục trên môi trường cô lập (không trộn ảnh chéo thiết bị):**
  - Toàn bộ **`994` tệp `.webp` lossless (`497` cặp sáng/tối)** thuộc **`30` bài / `176` mục** (`497` vị trí, tổng dung lượng **`75.664.666 bytes` / `72,16 MB`**): **`182`** cặp `1440×900` (Máy tính/Bản đầy đủ), **`179`** cặp `390×844` (Di động + màn QR khách `/q/:token`), **`133`** cặp `1024×768` (POS cảm ứng & Touch Hub), **`1`** cặp `1024×640` (`guide-pos-touch-cart-short-more` cho thanh `Thêm…` màn thấp), **`2`** cặp `303×510` (mẫu phiếu tạm tính nhiệt 80 mm `pilot-provisional` và `guide-pos-split-provisional-preview`). `0` tệp mồ côi, `0` cặp lệch kích thước sáng/tối, `0` dị thường trong bảng đối chiếu HTML.
- **Kết quả kiểm thử xác nhận (trên nhánh `codex/handbook-responsive`):**
  - **Typecheck, Lint, Unit & Build (`pnpm -r typecheck && pnpm -r lint && pnpm -r test && pnpm -r build`):** Đạt 100% (`@fnb/shared`: `17` test files / `150` tests; `@fnb/api-server`: `68` test files / `694` tests gồm cổng kiểm tra `30` bài / `176` mục theo `resolvedSurface`, `sourceSurface`, và cặp sáng/tối; `@fnb/web-app`: `132` test files / `749` tests).
  - **Responsive Playwright (`e2e/handbook-responsive.spec.ts` trên `vite preview` + `dist/main.js`, 4 projects `chromium-desktop`, `webkit-mobile`, `webkit-tablet`, `webkit-desktop`):** **`49 passed, 3 skipped` (bỏ qua có chủ đích theo viewport cho ma trận/Touch Hub), `0 failed`**.
  - **Catalog & RBAC Build Smoke (`e2e/handbook-catalog.spec.ts` `@real`, `E2E_REAL_ISOLATED=1` trên cả 4 projects):** `chromium-desktop` + `webkit-mobile` **`6 passed, 0 failed`**; `webkit-tablet` + `webkit-desktop` **`6 passed, 0 failed`** (tổng **`12 passed, 0 failed, 0 skipped`** — giải mã đủ `30` bài / `176` mục / `3` giao diện trên Light & Dark: `268` vị trí di động + `503` vị trí biến thể rộng/cảm ứng mỗi trình duyệt, kèm RBAC 4 vai trò và thu hồi quyền trực tiếp).
  - **Workflow & Pilot (`e2e/handbook-pilot.spec.ts` `@real`, `--project=chromium-desktop` trên bản build):** **`2 passed, 5 skipped` (bỏ qua 5 ca chụp pilot khi không đặt `HANDBOOK_SCREENSHOT_DIR`), `0 failed`**.
- **Trạng thái phát hành:** Chưa deploy lên VPS `pos.anvattran.com` (chờ người dùng rà soát gallery trực quan và xác nhận triển khai).
