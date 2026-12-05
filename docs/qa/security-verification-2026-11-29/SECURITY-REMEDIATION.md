# Khắc phục và kiểm chứng bảo mật POS

**Trạng thái VPS ngày 04/12/2026.** API và web POS chạy bản `2d64a5a`. F-55 đã khắc phục và kiểm chứng sau reboot. F-14/F-50 giữ nguyên ngoại lệ vận hành và tạm dừng xử lý. 10 ca thiếu bằng chứng tiếp tục tạm dừng. [Kết quả F-55](SECURITY-DEPLOYMENT-2026-12-03.md#hoàn-tất-f-55-tại-2d64a5a) · [Sổ kiểm chứng](SECURITY-DEPLOYMENT-2026-12-03.csv)

**F-14 trên nhánh MFA tự quản.** Chủ tài khoản có thể bật hoặc tắt trong Hồ sơ, kể cả Super Admin. Khi bật, POS yêu cầu TOTP hoặc mã dự phòng dùng một lần khi đăng nhập. Super Admin vẫn phải bật MFA và dùng TOTP mới khi đặt lại mật khẩu, đổi tên đăng nhập hoặc đổi nhân sự liên kết. Trạng thái MFA hiện có được giữ qua migration. Đăng nhập chỉ bằng mật khẩu khi chưa bật MFA tiếp tục là ngoại lệ so với ASVS 5.0.0 L2 V6.3.3. Nội dung này áp dụng cho ứng viên trong worktree. Trạng thái VPS nằm ở dòng trên.

Lab HTTPS chạy API ở chế độ production với PostgreSQL cô lập. Đã kiểm tra migration trên DB mới và DB có tài khoản đã bật MFA, luồng bật MFA và đăng nhập bằng mã dự phòng trên Desktop và Touch, cùng ca đổi phiên khi phản hồi HTTP đến trễ. Kiểm thử tự động bao phủ tiêu thụ mã đúng một lần, thiết lập lại sau khi dùng mã cuối, bảo toàn MFA khi đặt lại mật khẩu và `Cache-Control: no-store` trên phản hồi chứa dữ liệu thiết lập.

Ngày 30/11/2026. Nhánh `codex/remediate-high-security-findings` bắt đầu từ commit `76ea610c9765e77d1c2387390de191c7cf14096f`. Báo cáo và CSV gốc giữ kết quả tại thời điểm đánh giá. Bảng dưới đây ghi kết quả kiểm chứng bản sửa trong workspace và lab.

Ngày 01/12/2026, chủ hệ thống xác nhận VPS đang phục vụ POS và cửa sổ đóng hệ thống bắt đầu sau 22:30 giờ Việt Nam. Các ghi nhận mô tả “VPS thử” dưới đây thuộc đợt triển khai trước thời điểm thông báo. Lượt kiểm chứng hiện tại dùng HTTPS chỉ đọc trên POS đang vận hành và chạy các thao tác ghi trên lab. Xem [lượt kiểm chứng trên bản hiện tại](#lượt-kiểm-chứng-trên-bản-hiện-tại).

## Kết quả kiểm chứng lại

| ID | Thay đổi | Kết quả |
|---|---|---|
| F-01 | Tách room POS, lịch và lương theo quyền. Đồng bộ membership khi cập nhật quyền, gỡ quyền nghiệp vụ ngay khi thu hồi phiên. | Đạt kiểm thử gateway và single-session. Client chỉ có quyền lịch vào room lịch. Tài khoản giữ được sự kiện cấu hình cá nhân. |
| F-02 | Máy chủ chỉ kết nối tới đúng cặp địa chỉ IPv4 và cổng của máy in được cấp trong `FNB_LAN_PRINTER_ENDPOINTS`. | Đạt kiểm thử chặn cổng ngoài danh sách. TCP fixture nhận đúng byte in tại đích được cấp. Xác minh lại thiết bị và VLAN thật trong DEVICE-03 và DEVICE-04. |
| F-03 | Tách job migration khỏi API. API production yêu cầu role PostgreSQL `fnb_runtime` hạn chế. | PostgreSQL lab chấp nhận DML nghiệp vụ và từ chối tạo bảng hoặc đọc bảng migration. Migration chạy trên DB mới. API trả health 200 với role runtime và từ chối khởi động với role quản trị. |
| F-04 | Bỏ công cụ chạy SQL do mô hình cung cấp trong Gemini Web POS và Telegram. Giữ công cụ nghiệp vụ có tên và quyền rõ ràng. | Đạt kiểm thử Web và bot. Super Admin còn dùng công cụ nghiệp vụ hợp lệ, dispatcher từ chối công cụ SQL cũ. |
| F-05 | Xác minh đích Web Push khi đăng ký và khi gửi. Giới hạn HTTPS theo provider, bỏ subscription cũ sai chính sách và chặn chuyển hướng. | Đạt kiểm thử schema, gửi qua stub và dọn subscription. Cần đối chiếu giao thông báo qua các provider thực tế trong RT-05. |
| F-14 | Bắt buộc mật khẩu và mã TOTP cho staff production. Seed TOTP mã hóa, giới hạn thử và chống dùng lại mã. Cấp hoặc thay MFA qua console quản trị. | Đạt kiểm tra production-mode trên PostgreSQL lab. Mật khẩu đơn lẻ, tài khoản chưa cấp MFA, mã đã dùng lại và phiên REST/WSS cũ bị từ chối. Mã hợp lệ đăng nhập và mở phiên mới. |
| F-17 | Ràng buộc sửa và xóa theo ID và category MDM. Menu trạm bếp và danh mục dùng hai phạm vi riêng. MDM chung chỉ xử lý loại nghiệp vụ công khai. | Đạt kiểm thử mutation hợp lệ và kiểm không phát sinh ghi khi danh mục ngoài phạm vi. |
| F-25 | Chuyển thông tin xác thực phiên khách khỏi URL ở bản web mới. Che tham số cũ trong log ứng dụng và loại URI/header khỏi logger Caddy. | Đạt kiểm thử redaction, header luồng QR, nhóm Playwright QR và cấu hình Caddy. Client cũ còn tương thích trong lúc chuyển bản. Đích lưu log thật vẫn nằm trong ASVS-V16.2.3 và V16.4.3. |
| F-50 | Đã tắt root, mật khẩu và keyboard-interactive qua SSH ngày 30/11; ngày 01/12 chủ VPS yêu cầu tạm bật lại root và password SSH để tiện quản trị VPS thử. | Đường SSH root/password đã được khôi phục và kiểm chứng đăng nhập thật qua cổng 22 (`id -u` trả `0`). Đây là ngoại lệ được chủ hệ thống chấp nhận; phát hiện bảo mật F-50 đang mở/tạm hoãn, không được tính là đã khắc phục. |

### Chuẩn bị triển khai qua VNC ngày 30/11/2026

| Hạng mục | Kết quả |
|---|---|
| Sao lưu PostgreSQL, cấu hình và image | Qua AZVPS VNC, tạo bản sao lưu chỉ root truy cập tại `/root/fnb-predeploy-20261130.6HF4Mn`. Lưu dump PostgreSQL, cấu hình Compose/Caddy, môi trường và systemd của bot, commit gốc, chênh lệch mã trên VPS, định nghĩa role PostgreSQL và archive image API/Caddy đang chạy. SHA-256 khớp toàn bộ mục đã kiểm. Bản sao lưu lưu tại VPS. |
| Diễn tập khôi phục | Tạo PostgreSQL tạm trên VPS với mạng tắt và dữ liệu trong tmpfs. Nạp role trước, sau đó `pg_restore --exit-on-error` thành công với quyền từ dump. Kiểm tra sau khôi phục ghi nhận 5 tài khoản và 855 đơn tại thời điểm sao lưu. Container thử đã được dừng. |
| Kiểm thử trước triển khai | Typecheck và lint đạt. Chạy lại 1.288 ca Vitest và 26 ca Python, tất cả đạt. HTTPS health của bản đang chạy trả 200, PostgreSQL kết nối được và HTTP chuyển hướng 308. |
| Chuyển bản và kiểm chứng trên VPS | Bị chặn ở bước cấp MFA. Cả 5 tài khoản hiện đang hoạt động và chủ hệ thống xác nhận có nhân viên đang sử dụng POS. Bản phát hành bắt buộc mã TOTP khi đăng nhập và vô hiệu phiên trước triển khai. Giữ bản đang chạy, chưa áp migration vào DB đang phục vụ và chưa chạy kiểm chứng sau triển khai cho tám phát hiện. |

Tại thời điểm kiểm tra ngày 30/11, cửa hàng còn có tài khoản nhân viên sử dụng nên việc chuyển bản được hoãn. Các bước chuyển bản và kết quả sau khi chủ hệ thống xác nhận VPS chỉ còn dùng thử nghiệm được ghi bên dưới. [Trình tự triển khai](../../../README.md#6-triển-khai-production-với-docker-compose) · [Báo cáo đánh giá ban đầu](SECURITY-REPORT.md)

### Triển khai và kiểm chứng trên VPS thử ngày 01/12/2026

- Tám bản sửa đã được triển khai qua console AZVPS. Bản dựng dùng checkout gốc `76ea610`, giữ các chỉnh sửa sẵn có trên VPS và kiểm tra SHA-256 của gói trước khi giải nén. Gói được truyền tới chính VPS qua kết nối TLS có xác minh vân tay chứng chỉ và giới hạn IP nguồn. Rule firewall tạm được gỡ sau khi nhận.
- Tạo thêm bản sao lưu PostgreSQL ngay trước lần chuyển bản thành công trong `/root/fnb-predeploy-20261130.6HF4Mn/cutover-20261201.4ay2Bq`. SHA-256 của dump, danh mục restore và định nghĩa role khớp. Khôi phục thử bản sao sát thời điểm chuyển trong PostgreSQL tạm với mạng tắt, đọc lại được 5 tài khoản và 855 đơn. Bản sao trước đó có thêm image quay lui và cấu hình.
- Lần chuyển đầu quay về image cũ khi tiến trình API chạy dưới user `node` không đọc được manifest `@fnb/shared` do quyền tệp của checkout dùng để build. Đã sửa quyền đọc mã nguồn trong checkout dựng image, dựng lại và kiểm tra trên container riêng trước khi chuyển lại. Các tệp cấu hình có secret giữ quyền root.
- Lần chuyển thứ hai ghi `DEPLOY_OK`. HTTPS health trả `200` và PostgreSQL kết nối thành công. HTTP trả `308`. Image API `sha256:68fb600d38adca5c43fb39aee1161c8ab08db27d40a058d5e9cc15b8434c6431`. Image Caddy `sha256:7a2f110ee548f79d9de7ff66c239763c689089053395feb94bf1417e92010f8d`.
- Sau kiểm thử, PostgreSQL ghi nhận 5 tài khoản cũ, 855 đơn và 0 tài khoản đã cấp TOTP. Phản hồi trang chủ qua HTTPS có cùng SHA-256 với `/srv/web-app/index.html` trong container Caddy. Docker chỉ publish 80 và 443 qua Caddy. Ca `INFRA-DEPLOY` có bằng chứng manifest, cổng, TLS, nhật ký build và image đang chạy cho VPS thử. VPS này dựng thủ công qua VNC.

| ID | Bằng chứng kiểm chứng sau khi chuyển bản |
|---|---|
| F-01 | API mới đang chạy. Các ca phân quyền room và thu hồi phiên đã đạt ở bộ kiểm thử gateway và single-session. Chưa kết nối thiết bị nhân viên thật. |
| F-02 | API mới đang chạy với danh sách đích in LAN rỗng. Ca kiểm phép đúng đích và từ chối sai đích đã đạt với TCP fixture. Máy in vật lý nằm ngoài môi trường VPS thử. |
| F-03 | Đạt trên container đang phục vụ. Prisma kết nối bằng `fnb_runtime`. Role không có quyền `CREATE` trên schema public và không đọc được bảng migration. DML tạo và dọn fixture đạt. |
| F-04 | API được dựng với phần thay đổi Gemini. Dịch vụ Telegram nghiệp vụ đã khởi động lại và đang hoạt động. SHA-256 module tại VPS khớp nguồn đã sửa. Ca kiểm các công cụ được cấp đạt trong Vitest và Python. Chưa gửi dữ liệu qua nhà cung cấp thật để thử. |
| F-05 | API mới đang chạy. Kiểm provider allowlist, chặn redirect và loại subscription cũ đạt với stub. Ca giao nhận Web Push thật vẫn thiếu thiết bị và subscription thử. |
| F-14 | Đạt trên container đang phục vụ với tài khoản tổng hợp. Thiếu TOTP trả `401`, mã đúng trả `200`, dùng lại trả `401`. Đã dọn tài khoản thử. Các tài khoản cũ cần được cấp MFA khi dùng lại. |
| F-17 | API mới đang chạy và `GET /api/v1/mdm/lookup` khi chưa đăng nhập trả `401`. Các ca sửa và xóa theo đúng danh mục và ca ngoài danh mục đạt trong kiểm thử service với fixture. |
| F-25 | Caddy và web mới được triển khai. Cấu hình container đang phục vụ xóa trường URI và header của request khi ghi log mặc định. Ca redaction và QR đạt trong bộ kiểm thử. Kiểm kê các đích log tập trung vẫn là ca riêng. |

Typecheck, lint, 1.288 ca Vitest và 26 ca Python đều đạt. Playwright mock chạy đủ 317 ca trên ứng dụng cục bộ. Có 269 ca đạt, 40 ca thất bại và 8 ca bỏ qua theo điều kiện của bộ kiểm thử. Nhóm thất bại gồm 32 ca bố cục responsive, 4 ca AI drawer và 4 ca thuộc dashboard, POS Touch hoặc nhãn mang về. Chạy lại 6 ca đại diện trên checkout sạch `76ea610` và cả 6 cũng thất bại. Kết quả đối chiếu chỉ áp dụng cho các ca đã chạy ở cả hai bản. Bản HTML của lần chạy được tạo cục bộ tại `apps/web-app/playwright-report/index.html`.

### Ngoại lệ đăng nhập tạm thời ngày 01/12/2026

Sau khi cửa hàng hoạt động lại, bật đăng nhập bằng mật khẩu cho đúng bốn tài khoản thường đang hoạt động và chưa có MFA theo yêu cầu của chủ hệ thống. Super Admin đã cấp TOTP vẫn bắt buộc MFA. Ngoại lệ chỉ áp dụng cho phiên mới và hết hiệu lực với từng tài khoản khi tài khoản được cấp MFA hoặc bị gỡ khỏi cấu hình. [Cấu hình và cách kết thúc ngoại lệ](../../../README.md#6-triển-khai-production-với-docker-compose)

Qua VNC, sao lưu cấu hình, image API và PostgreSQL trước khi chuyển API, kiểm SHA-256 và kiểm đọc danh mục phục hồi của dump. Bản mới khởi động thành công, kiểm tra trước chuyển bản xác nhận đúng phạm vi bốn tài khoản trên DB, sau chuyển bản HTTPS trả `200` và PostgreSQL kết nối bình thường. Lab production-mode kiểm đăng nhập mật khẩu, API bảo vệ và làm mới phiên đều trả `200` cho tài khoản tổng hợp trong danh sách. Tài khoản ngoài danh sách và Super Admin thiếu TOTP trả `401`. Super Admin với TOTP hợp lệ trả `200`. Typecheck, lint và 1.290 ca Vitest đạt.

### Kiểm chứng F-50 trên VPS thử

- Qua VNC, xác nhận trước thay đổi `permitrootlogin yes` và `passwordauthentication yes`.
- Thêm cấu hình riêng `/etc/ssh/sshd_config.d/00-pos-console-hardening.conf`. Kiểm bằng `sshd -t` và nạp lại `ssh.service`. Sau thay đổi, `sshd -T` áp dụng `permitrootlogin no`, `passwordauthentication no` và `kbdinteractiveauthentication no` cho ngữ cảnh root.
- Đổi mật khẩu từ console Linux và xác minh bằng đăng xuất, đăng nhập lại vào VNC, chạy `id -u` nhận `0`, rồi đóng phiên root. Mật khẩu mới lưu trong login Keychain của máy quản trị. Bằng chứng không chứa giá trị mật khẩu.
- Sau thay đổi, HTTP trả 308 tới HTTPS. Health HTTPS trả 200 với trạng thái `ok` và DB `connected`.

### Ngoại lệ F-50 theo yêu cầu chủ VPS ngày 01/12/2026

- VPS được chủ hệ thống xác nhận chỉ dùng thử nghiệm và yêu cầu khôi phục đăng nhập Terminal bằng `root` cùng mật khẩu để phần hardening này làm sau.
- Sao lưu `/etc/ssh/sshd_config` và toàn bộ `/etc/ssh/sshd_config.d` trước khi sửa tại `/root/fnb-ssh-restore-20261201` (thư mục chỉ root truy cập).
- Cấu hình hiện tại tại `/etc/ssh/sshd_config.d/00-pos-console-hardening.conf` đặt `PermitRootLogin yes`, `PasswordAuthentication yes`, `KbdInteractiveAuthentication no`, kèm chú thích ngoại lệ tạm. `sshd -t` đạt; `sshd -T -C user=root,host=localhost,addr=127.0.0.1` trả lần lượt `permitrootlogin yes`, `passwordauthentication yes`, `kbdinteractiveauthentication no`; `systemctl reload ssh.service` thành công và service `ssh` ở trạng thái `active`.
- Đặt lại mật khẩu Linux root về giá trị đã lưu trong Login Keychain trên máy quản trị, mục `AZVPS-POS-VNC-pos.anvattran.com` / tài khoản `root`. Không ghi giá trị bí mật vào báo cáo. Mật khẩu đang hiển thị trong trang portal AZVPS không xác thực được SSH; dùng mật khẩu trong Keychain.
- Xác minh từ máy quản trị bằng SSH với host key đã lưu, ép xác thực password và tắt public-key cho lần thử. Đăng nhập thành công; lệnh `id -u` từ VPS trả `0`.
- **Trạng thái:** kiểm tra khả năng truy cập SSH theo yêu cầu vận hành **Đạt**. Kiểm soát bảo mật F-50 **Tạm hoãn / rủi ro được chủ hệ thống chấp nhận**, vì cổng SSH công khai cho phép `root` và password. Đây không phải trạng thái khắc phục bảo mật; cần bật lại hardening sau khi người dùng chuyển sang phương thức quản trị khác.
- Lấy mật khẩu hiện tại trên chính máy quản trị bằng Keychain Access, hoặc chạy `security find-generic-password -a root -s 'AZVPS-POS-VNC-pos.anvattran.com' -w` trong Terminal. Không gửi kết quả lệnh vào chat.

## Kiểm tra đã chạy

- `pnpm -r typecheck`, `pnpm -r lint` và build API/Web đều đạt.
- `pnpm -r test` đạt 1.288 ca gồm 105 shared, 547 API và 636 web.
- Bộ kiểm thử Python monitoring đạt 26 ca. Playwright mock chọn lọc cho Menu, POS, QR và layout in đạt 5 ca Chromium.
- PostgreSQL cô lập kiểm migration sạch, quyền DML và từ chối role đặc quyền. Kiểm MFA production-mode xác nhận ca cạnh tranh cùng mã có một lần thành công. Caddy qua bước kiểm cấu hình bằng image lab.
- Lần kiểm đầu API từ chối role đặc quyền nhưng tiến trình trả mã 0. Đã sửa bootstrap trả mã thất bại khi khởi động lỗi và kiểm lại đạt.

## Bằng chứng cần cho 12 ca bị chặn trong đánh giá ban đầu

Sổ vẫn có đủ 12 ca ở trạng thái **Bị chặn**. Gói ứng viên đã nạp lên VPS và có hồ sơ build, digest cùng kết quả diễn tập quay lui. API công khai đang chạy bản cũ. Dùng bằng chứng đã che secret, định danh và dữ liệu thật.

| Ca | Thông tin hoặc bằng chứng cần cung cấp |
|---|---|
| RT-05 | Đã đo giao thông báo thật qua Mozilla Autopush và đổi hai tài khoản thử trong một hồ sơ Firefox desktop. Cần quan sát banner và lịch sử thông báo ở hệ điều hành trên thiết bị quầy dùng thực tế, gồm sau đăng xuất và đổi tài khoản. |
| AI-06 | Gemini và Telegram nào được phép dùng, ai có quyền nhận dữ liệu, nhóm trường được phép gửi, thời hạn lưu và cấu hình liên quan đã che. Mẫu request tổng hợp là đủ để đối chiếu, không cần API key. |
| DEVICE-03 | Model máy Android/RawBT, máy in LAN, loại két và cửa sổ thao tác trên thiết bị thử. Cần quan sát phiếu và số lần mở két khi in lỗi rồi thử lại. |
| DEVICE-04 | Sơ đồ mạng quầy và khách, tên hoặc nhãn SSID/VLAN, địa chỉ mạng và danh sách ACL/firewall đã che. Cần đường truy cập thử từ hai phân đoạn để xác nhận cách ly. |
| INFRA-R2 | Lượt kiểm qua VNC chưa thấy cấu hình R2 trong Compose hiện hành hoặc ứng viên hay lịch sao lưu dữ liệu POS ở các nguồn hệ điều hành đã kiểm. Cần xác nhận đích lưu ngoài VPS dự kiến hoặc dịch vụ chạy ngoài máy chủ. Nếu dùng R2, cần quyền bucket đã che, lịch job, thời hạn lưu và bản sao dữ liệu thử có thể khôi phục. |
| INFRA-DEPLOY | Cần gắn hồ sơ ứng viên với container thực tế sau chuyển bản, kiểm ingress/egress theo chính sách đã duyệt và ghi kết quả quay lui. Hiện có manifest image VPS và bằng chứng diễn tập với image cũ. |
| ASVS-V4.2.1 | Đã có phiên bản Caddy/NestJS, cấu hình upstream đang chạy và kết quả health qua HTTP/1.1, HTTP/2. Cần xác nhận đầy đủ chuỗi môi trường đích và bằng chứng phân biên thông điệp đã lọc. |
| ASVS-V12.3.2 | Node trong API hiện hành đã xác minh TLS 1.3 với Telegram, Gemini, Google TTS và Mozilla Autopush. Cần đối chiếu đường gửi của các worker triển khai, những đích Web Push thực tế còn lại và chặng proxy hoặc CA riêng nếu có. Nếu dùng R2, bổ sung kiểm chứng AWS CLI. |
| ASVS-V14.2.4 | Đã đối chiếu bảy nhóm dữ liệu với kiểm soát trong nguồn và ca lab liên quan. Cần chủ dữ liệu chốt mức bảo vệ, thời hạn lưu, quyền và quy tắc chia sẻ cho từng nhóm, sau đó đối chiếu với cấu hình chạy thực tế. Xem [ma trận dữ liệu](#ma-trận-dữ-liệu-và-kiểm-soát-đã-quan-sát). |
| ASVS-V15.2.1 | Đã gắn danh mục APK với năm image AMD64 đã nạp trên VPS. Cần kiểm danh mục của worker được build trên VPS, đối chiếu digest đang chạy sau chuyển bản, và xác nhận thời hạn vá theo mức độ cùng người phê duyệt ngoại lệ. |
| ASVS-V16.2.3 | Đã biết driver và cấu hình xoay log của ba container. Cần danh sách đầy đủ đích log đã duyệt, thời hạn lưu, nhóm có quyền đọc và một mẫu đã che cho từng tuyến. |
| ASVS-V16.4.3 | Journald chuyển log tới syslog trên VPS. Lượt kiểm chưa thấy đích thu riêng qua các cấu hình rsyslog và dịch vụ chuyển log đã kiểm. Cần tên nơi thu log tách biệt, phương thức chuyển, quyền ghi/đọc, thời hạn lưu và một request ID thử nhìn thấy ở cả đầu gửi lẫn hệ thống thu. |

## Đợt sửa phòng thủ bổ sung ngày 03/12/2026

| Mục | Thay đổi và kiểm chứng | Trạng thái |
|---|---|---|
| Quyền bảng công | Lưu và sao chép tuần kiểm quyền thêm, sửa và xóa trên từng phân ca. PostgreSQL giữ khóa tuần đích từ trước lúc đọc đến khi ghi xong. Thiếu quyền trả `403` trước khi ghi, phát sự kiện hoặc tạo audit thành công. Giao diện giữ các ca cũ ngoài lưới khi lưu. Đã kiểm ca trống, biểu diễn lịch cũ, tham chiếu nhân sự không còn tồn tại, từng quyền độc lập và sao chép thay đổi hỗn hợp. [Service bảng công](../../../apps/api-server/src/modules/hr-schedule/schedules.service.ts) | Đã sửa và kiểm tại worktree. |
| Dữ liệu nhận diện của worker | Dockerfile đóng gói `semantic-intents.json` vào đường dẫn worker dùng. Image AMD64 build từ Dockerfile đã sửa, chạy UID 1000 và tắt mạng, tải đủ 32 định nghĩa. Bộ hồi quy Python trên fixture đủ dữ liệu đạt 35/35 trước khi đóng gói. [Dockerfile](../../../scripts/monitoring/Dockerfile.business) | Đã sửa và kiểm image lab. |
| Dump PostgreSQL lịch sử | Lượt VNC ghi nhận sáu file nén trong `/opt/fnb-pos/backups` có mode `0644`, với thư mục `0755`. Kiểm gzip đạt 6/6. Chủ hệ thống chọn dọn các bản sao lưu POS cũ và chỉ giữ một file backup chốt của đợt chuyển bản mới. | Chờ dọn theo chính sách giữ một file sau khi xác minh bản thay thế. |
| F-14, F-50, F-51 và chuyển bản | F-14 và F-50 còn ngoại lệ vận hành. F-51 chờ kiểm bản sao cuối và image thực tế sau chuyển bản. Hai thay đổi tại worktree chưa vào gói đã chuẩn bị trước đó trên VPS. | Chờ đóng gói ứng viên mới và xác minh khi chuyển bản thủ công. |

Hồi quy worktree đạt **1.381 ca Vitest** gồm 105 Shared, 614 API và 662 Web, cùng typecheck, lint và build. Lượt chạy mặc định trước đó có một ca seed timeout khi hai package cùng chạy. Ca seed đạt 5/5 khi chạy riêng. Lượt chạy tuần tự cuối cùng đạt toàn bộ. Lab PostgreSQL không nối mạng xác nhận khóa cùng tuần chờ đến khi giao dịch nhả khóa và tuần khác vẫn lấy được khóa. Lượt này dùng kiểm chứng phòng thủ. Audit Cloudflare đầy đủ và kiểm tra sau chuyển bản Prod vẫn chưa hoàn tất.

### Giữ một file sao lưu POS trước chuyển bản

Khi thực hiện chuyển bản thủ công, tạm dừng ghi và chụp đúng một bản sao lưu chốt. Lưu một archive ở thư mục hạn chế truy cập. Archive chứa PostgreSQL dump, thông tin role và cấu hình cần khôi phục cùng manifest các image quay lui. Dùng quyền `0700` cho thư mục và `0600` cho file khi chỉ root quản lý. Ghi SHA-256 vào biên bản, rồi phục hồi thử vào PostgreSQL cô lập và đối chiếu dữ liệu nghiệp vụ.

Chỉ dọn các file sao lưu POS cũ sau khi archive mới khôi phục đạt và bản chuyển đã qua kiểm tra vận hành. Kiểm kê đúng file cần dọn theo đường dẫn đã xác minh, ghi danh sách đã dọn và xác nhận còn đúng một archive chốt. Nếu bước sao lưu, khôi phục hoặc chuyển bản thất bại, giữ các bản cũ để phục hồi. Quyết định này áp dụng cho file backup POS trên VPS. Image hoặc volume đang cần cho quay lui được quản lý theo quy trình phục hồi.

## Lượt kiểm chứng trên bản hiện tại

| Hạng mục | Kết quả và phạm vi |
|---|---|
| POS đang vận hành | HTTPS health lúc 19:16 trả `200`, xác minh được chứng chỉ và PostgreSQL báo `connected`. Một lần đọc trang gốc trả `200`. HTML và tên entry JS của trang gốc khớp bản frontend lab. Phép so khớp chỉ bao phủ HTML gốc và đường dẫn entry. |
| Build, Caddy và PostgreSQL lab | Build API và frontend thành công. Cấu hình Caddy hợp lệ. API và DB chỉ nối mạng nội bộ. Caddy mở HTTPS ở loopback và client CLI xác minh CA lab. Migration trên DB trống áp đủ 22/22. Prisma runtime dùng `fnb_runtime`, thiếu quyền tạo bảng trong schema `public` và thiếu quyền đọc bảng migration. |
| Khôi phục bản sao lab | Hai lần `pg_restore --exit-on-error` thành công trên PostgreSQL tạm không có mạng. Lần đầu đối chiếu 4 tài khoản giả, 30 bàn và 22 migration. Lần sau đối chiếu đơn `PAID`, tiền mặt 15.000 đồng, chuyển khoản 0 và một bản ghi audit. Các giá trị khớp DB nguồn. |
| Thanh toán đồng thời trên lab | Thu ngân và Super Admin cùng xác nhận một đơn tại bàn. Một yêu cầu trả `201`, yêu cầu kia trả `409`. Bàn về `AVAILABLE`. PostgreSQL ghi một đơn `PAID`, 15.000 đồng tiền mặt, 0 chuyển khoản và một lần audit thanh toán. |
| MFA trên POS đang vận hành | Super Admin đã bật TOTP theo xác nhận của chủ hệ thống. Bốn tài khoản thường đang đăng nhập bằng mật khẩu theo ngoại lệ. Phát hiện F-14 còn một phần mở ở bốn tài khoản cho đến khi được cấp MFA và xóa ngoại lệ. |
| Quyền truy cập SSH | Khả năng truy cập root bằng mật khẩu đã đạt tại lượt xác minh trước. F-50 vẫn mở ở tiêu chí hardening. Lượt này chưa đo lại cấu hình SSH trên POS đang vận hành. |
| MFA và phiên trên lab | 9/9 ca HTTPS đạt. Quyền đăng nhập mật khẩu, làm mới phiên và đọc MDM đúng với tài khoản giả trong ngoại lệ. Thiếu danh tính và thiếu TOTP bị từ chối. Mã TOTP hợp lệ đăng nhập được, mã dùng lại bị từ chối. |
| Typecheck, lint, Vitest và Python | Typecheck và lint đạt trên cả ba package. Vitest đạt 1.291/1.291 trên lượt chạy riêng sau Playwright (105 shared, 550 API và 636 web). Lượt Vitest chạy đồng thời với Playwright báo 5 timeout web, cả bộ đã đạt khi chạy lại riêng. Python monitoring đạt 26/26. |
| Playwright trên lab thật | 1/1 đạt trên Chromium, qua Caddy, NestJS production, Socket.io và PostgreSQL. Kiểm đồng bộ cài đặt giữa nhân viên và QR, xử lý yêu cầu cũ `409`, quyền sửa `403`, phục hồi sau offline và đổi tài khoản. Bản chạy dùng bản sao test trong thư mục tạm, bổ sung đăng nhập TOTP bằng seed giả và chấp nhận CA nội bộ ở Chromium. CLI kiểm CA lab riêng. |
| Playwright mock | Chạy đủ 317 ca: 270 đạt, 39 không đạt, 8 bỏ qua theo điều kiện suite. Phân bố lỗi khớp năm file của đợt gốc: responsive (32), AI drawer (4), dashboard (1), Touch shell (1) và POS Touch (1). Sổ có 317 dòng `RETEST-MOCK-*`. Lượt đầu bị hỏng liên kết dependency tại máy chạy đã được loại khỏi kết quả sau khi khôi phục liên kết. |
| Phạm vi báo cáo | Sổ ban đầu ghi 51 phát hiện. Lượt này phát hiện thêm F-52 mức Trung bình. Mười hai ca gốc còn thiếu bằng chứng, trong đó `INFRA-DEPLOY` đã có kết quả một phần từ lần triển khai trước. |

### F-52 · Hai phiên cùng mở POS lần đầu có thể làm một request lỗi

**Mức Trung bình.** Trên DB lab mới, Chromium mở phiên thu ngân đồng thời với phiên Super Admin đọc danh sách bàn. Một request thất bại khi hai luồng cùng tạo bản ghi cấu hình QR mang về. Log Prisma ghi xung đột ràng buộc duy nhất `(category, normalized_name)` tại request `bf2b5a91-d187-4346-8b17-0f20df4ab535`. Phạm vi quan sát là lần mở đầu khi DB chưa có bản ghi này. Ảnh hưởng tại quán là một phiên có thể không tải được danh sách bàn ở lần mở đó.

Nguyên nhân nằm tại hàm `getOrCreateTakeawayQrToken`. Hai lượt đọc đều có thể thấy thiếu cấu hình trước khi Prisma ghi. Bản sửa để PostgreSQL xử lý trùng tại INSERT, sau đó mỗi luồng đọc đúng bản ghi đã được lưu. Quy trình xoay QR giữ nguyên. Dev Backend phụ trách kiểm chứng hai phiên nhận cùng mã, đúng một cấu hình hoạt động, và thao tác xoay hợp lệ vẫn đổi mã. [Hàm tạo cấu hình](../../../apps/api-server/src/common/security/takeaway-qr.util.ts#L75) · [Ca hồi quy](../../../apps/api-server/src/common/security/__tests__/takeaway-qr-security.spec.ts#L49)

**Đã xác minh bản sửa trong lab.** Hai phiên giả cùng đọc khi chưa có cấu hình, cùng nhận HTTP `200` và cùng mã QR. PostgreSQL ghi đúng một cấu hình hoạt động. AdminView thiếu quyền xoay nhận `403`. Super Admin xoay thành công và thu ngân đọc được mã mới. Bản API lab có image ID `sha256:c2ec860b0a5478ea97d0db6f19206f19556a42947175810013cae9df789ad905`. Chi tiết từng request nằm ở các dòng `RETEST-QR-*` trong [sổ CSV](SECURITY-LEDGER.csv). Bản sửa nằm ở commit cục bộ `77b7e270e97bd3fed5e91971d7c1956a3bb9c9c5` và chưa triển khai lên POS đang vận hành.

## Kiểm chứng ngày 02/12/2026

Các thay đổi trong mục này nằm ở worktree với base `77b7e27`. Các đợt build và kiểm chứng dùng lab cục bộ. Việc nghiệm thu bảo mật vẫn chờ F-14, F-50 và 12 ca trong bảng bằng chứng.

### Ranh giới Web Push

F-10 đã được sửa ở lớp worker và web. Worker kiểm tra phiên và quyền POS trên API trước khi gửi tín hiệu làm mới cục bộ. Tín hiệu chỉ chứa loại sự kiện. Tab POS đọc dữ liệu từ API theo quyền của phiên hiện tại. Worker giữ thông báo hệ điều hành khi chưa có xác nhận bắt đầu phát âm thanh, đồng thời giữ thông báo nhắc đơn quá hạn. Lệnh đóng thông báo theo đơn cũng cần tab đã đăng ký và phiên được API xác nhận. Các kiểm tra này xác minh F-10 và phần xử lý điều hướng, nguồn tin nhắn của F-44. [Worker](../../../apps/web-app/public/sw.js) · [Hook](../../../apps/web-app/src/hooks/use-mobile-order-alerts.ts)

Các bộ kiểm tra chọn lọc đạt 43/43 ở web và 21/21 ở API. Worker VM đo được tín hiệu tối thiểu, từ chối tab không hợp lệ, giữ thông báo theo loại và mở đúng route POS từ thao tác click. Chromium cài worker thật trên HTTPS lab và gửi sự kiện tổng hợp qua Chrome DevTools. Trong cùng browser profile, tab thu ngân nhận đúng một tín hiệu `POS_PUSH_REFRESH`, còn tab khách QR nhận 0 tin nhắn. Chrome headless không trả bản ghi thông báo hệ điều hành trong fixture này. RT-05 vẫn cần thiết bị PWA và giao thông báo thật qua nhà cung cấp. [Sổ ca](SECURITY-LEDGER.csv) · [Chrome DevTools ServiceWorker](https://chromedevtools.github.io/devtools-protocol/tot/ServiceWorker/)

#### Giao nhận qua Mozilla Autopush ngày 03/12/2026

Playwright chạy Firefox 159.0 trên macOS 26.7.3 với một hồ sơ riêng, hai tài khoản giả và Web Push thật qua Mozilla Autopush. API và Caddy dùng image ứng viên `1ddbfd275c18`. PostgreSQL riêng có 27 migration, chỉ Caddy lắng nghe loopback. Giao diện POS dùng đăng nhập, menu Push và đăng xuất thông thường.

Tài khoản A đăng ký đúng một subscription và nhận một thông báo thử qua service worker thật. PostgreSQL ghi `last_notified_at` sau khi provider chấp nhận. Sau khi đóng thông báo đối chứng, POS hẹn một thông báo khác cho A. Đăng xuất xóa bản ghi theo SID của A. Đăng nhập B trên cùng hồ sơ gắn subscription lại cho B. Sau thời điểm hẹn, bộ đăng ký thông báo Firefox có đúng một tag của B. Bản ghi của B cũng bị xóa sau đăng xuất. Ca Playwright đạt trong 19 giây. Lượt này đo registry của Firefox. Banner và lịch sử thông báo trên hệ điều hành của thiết bị quầy vẫn cần đo riêng. [Kiến trúc Mozilla Autopush](https://firefox-source-docs.mozilla.org/dom/push/) · [Sổ ca](SECURITY-LEDGER.csv)

#### Kiểm chứng bản sửa F-53

Auth store dọn thông báo POS đã hiện khi kết thúc phiên hoặc khi đăng nhập bằng thông tin xác thực. Tab nhận sự kiện đồng bộ nhường thao tác dọn cho tab khởi tạo. Service worker đánh dấu thời điểm bắt đầu hiển thị để thao tác dọn đang chờ giữ được thông báo mới. Các thông báo từ bản cũ cũng được dọn.

Trên Firefox 159.0 với Mozilla Autopush thật, A nhận thông báo đối chứng, hẹn lượt tiếp theo và đăng xuất. Registry về 0 mà không có thao tác đóng từ bộ kiểm thử. B dùng cùng hồ sơ và nhận đúng thông báo của B. PostgreSQL không còn subscription sau khi B đăng xuất. Ca Playwright đạt trong 19,8 giây. Đối chiếu SHA-256 của 120 file frontend giữa image Caddy ARM64 dùng trong lab và AMD64 chuẩn bị phát hành cho kết quả trùng khớp. Typecheck, lint và 1.372 ca Vitest monorepo đạt. Hồi quy Playwright mock sau bản sửa kết thúc với 317 ca đạt, 8 ca bỏ qua theo điều kiện trình duyệt hoặc viewport và 0 lỗi.

Lab đo registry trình duyệt và lượt hẹn do API thực hiện. Ca RT-05 còn cần bằng chứng về lịch sử thông báo của hệ điều hành trên thiết bị quầy và tình huống provider đã nhận gói trước logout nhưng giao đến sau đó. [Kết thúc phiên](../../../apps/web-app/src/stores/auth.store.ts) · [Bằng chứng từng ca](SECURITY-LEDGER.csv)

#### Cửa sổ chuyển bản có F-53

Qua VNC, đã nạp image AMD64 có bản sửa F-53, đối chiếu image, nội dung frontend và kiểm cấu hình Caddy trong container không có mạng. Đã so cấu hình MFA và đúng bốn tài khoản ngoại lệ với API đang phục vụ. Lịch VPS xác nhận chờ một lượt chạy lúc **22h31 ngày 03/12/2026, giờ Việt Nam**. Lệnh từ chối chạy ngoài khung giờ đã định. HTTPS công khai trước giờ chuyển vẫn báo PostgreSQL kết nối.

**Đã gỡ lịch tự chạy lúc 15h34 ngày 03/12/2026 theo yêu cầu vận hành.** VNC ghi nhận timer và service đều `inactive` và không còn timer tương ứng trong danh sách. Checksum của lệnh chuyển bản vẫn khớp. HTTPS công khai tiếp tục trả health tốt, PostgreSQL kết nối và service worker vẫn thuộc bản cũ. [Hồ sơ phát hành F-53](build-inventory/f53-vps-staging-20261203.json)

Lệnh đã chuẩn bị `cutover-f53.sh deploy` thuộc gói F-53 trước đợt sửa bảng công và worker. Lần chuyển bản thủ công tiếp theo cần đóng gói lại từ worktree hiện tại và áp dụng chính sách một file sao lưu ở trên. Bản sao cuối, image thực tế và kết quả sau mở cổng chờ xác minh sau lượt chạy thủ công.

Lượt đối chiếu từ bên ngoài VPS lúc 14h28 xác nhận cả HTTP/1.1 và HTTP/2 dùng chứng chỉ hợp lệ, health `200` kết nối DB và `mdm/lookup` ẩn danh trả `401`. Hash HTML gốc và service worker khác ứng viên. Cả 20 tài nguyên JS/CSS được HTML khai báo trực tiếp tải được, 3 tệp trùng hash ứng viên. Hai đường `/internal/metrics` và `/internal/biz/overview` trả HTML có cùng hash với trang chủ. Sau chuyển bản, cần khớp hash frontend với ứng viên và xác nhận hai đường nội bộ trả `404` qua cả hai giao thức. Phép kiểm từ bên ngoài xác nhận frontend và cách xử lý request. Digest của API và volume PostgreSQL cần đối chiếu trực tiếp trên VPS. [Hồ sơ đối chiếu](build-inventory/f53-vps-staging-20261203.json)

### Blind Mode khi hỏi AI về két

F-11 đã được sửa ở Cashflow Service. REST, Local AI và công cụ Gemini truyền danh tính vào cùng hàm tính preview. Chỉ Super Admin thấy số thu, chi và két lý thuyết của ca hiện tại. AdminView có quyền xem lợi nhuận vẫn giữ Blind Mode. [Cashflow Service](../../../apps/api-server/src/modules/cashflow/cashflow.service.ts)

Đã kiểm tra qua HTTPS và PostgreSQL với hai tài khoản giả trên API `sha256:cfc2b89950fb26674b486b7fd800d3e8eee0b7a076bad409f465536335b7538e`. AdminView nhận bốn trường số liệu bằng `null` trong REST và thông báo kiểm két kín trong Local AI. Super Admin dùng TOTP và xem số liệu theo quyền ở cả hai kênh. Gemini stub xác nhận request tiếp theo tới nhà cung cấp chứa bốn trường đã ẩn khi người hỏi là AdminView. Bộ chọn lọc của Cashflow, AI và endpoint báo cáo nội bộ đạt 37/37. [Sổ ca `RETEST-F11-*`](SECURITY-LEDGER.csv)

### Dependency và image

| Thành phần | Kết quả trên worktree |
|---|---|
| Multer 2.5.0, Engine.IO 6.6.13 và React Router 7.18.7 | Đã nâng lên bản có vá theo advisory. `pnpm audit --prod` trả 0 advisory trên lockfile. Route đăng nhập kiểm tra bổ sung đường dẫn quay lại, và ca hợp lệ vẫn trở về trang mong muốn. |
| `cross-spawn` 7.1.2 | Lượt audit toàn bộ sau cập nhật không còn báo advisory Critical đã ghi cho gói này. |
| `deepmerge-ts`, `effect` | Bản dựng đầu còn hai advisory High qua Prisma config. Lượt bổ sung đã vá và kiểm thử lại lệnh bảo trì DB. Vòng đời hỗ trợ Prisma ORM là việc riêng với bản vá dependency này. [Trạng thái hỗ trợ Prisma ORM](https://www.prisma.io/docs/orm/release-status) |
| `minimatch`, `esbuild` | Bản dựng đầu còn một Moderate qua ESLint và một Low qua dev server trên Windows. Lượt bổ sung đã nâng công cụ và xác minh bản vá. |
| Node.js | API runtime và hai stage build đã chuyển sang Node 24 LTS vì Node 20 hết hỗ trợ. Hai image đã build thành công bằng lockfile cố định. API chạy Node 24.23.0. [Lịch hỗ trợ Node.js](https://nodejs.org/en/about/previous-releases) |

Image local Linux/arm64 dùng cho lượt này là API `sha256:1401dc299c5af7dea381ede4d234bf304bcb20d46d0f69bcf500f4466b9ea7f6` và Caddy `sha256:e41dc07d0fdb00e443440e54e07e8531e58e3f59bda3025e3b9820d5c67cd8ac`. API chạy trên Alpine 3.24.4 với OpenSSL 3.5.9. Caddy 2.11.9 chỉ lộ HTTPS trên loopback. PostgreSQL 16.16 áp 22/22 migration. Lệnh seed ban đầu thiếu `tsx` trong PATH của image bảo trì. Đã sửa Prisma gọi `node --import tsx` và chạy lại thành công qua `prisma db seed` trên DB lab mới. Catalog xác nhận role API có DML trên `orders`, không có `CREATE` trên schema `public` và không đọc được bảng migration. [Ca lab trong sổ CSV](SECURITY-LEDGER.csv)

### Hồi quy POS và trình duyệt

- Khôi phục dump mới bằng `pg_restore --exit-on-error` vào PostgreSQL tạm không có mạng. Đối chiếu 4 tài khoản tổng hợp, 30 bàn, 22 migration, 0 đơn và 92 bản ghi danh mục đều khớp nguồn. Lượt này kiểm restore cục bộ. INFRA-R2 vẫn cần đích backup ngoài VPS.
- `pnpm -r typecheck` và `pnpm -r lint` đạt trên ba package. Vitest có 1.296/1.296 kết quả đạt, gồm 105 shared, 551 API sau bản F-11 và 640 web. Python monitoring đạt 26/26.
- Playwright mock trước đợt chỉnh Router và Lona cuối cùng có 270 đạt, 39 không đạt, 8 bỏ qua. Trace xác định bốn ca đợi nhãn tiếng Anh cũ, 34 ca có liên quan vị trí nút nổi Lona gồm 32 ca responsive, một ca dashboard và một ca nút Thêm trên Touch, cùng một ca Touch văng trang khi nhóm quyền vắng trong payload.
- Sau bản sửa, 37/37 ca chọn lọc đạt ở Chromium desktop. Ca Touch xác nhận màn hình tải được với hồ sơ chỉ có nhóm quyền POS và vẫn ẩn nút mở két. [Ca Touch](../../../apps/web-app/e2e/pos-touch-shell.spec.ts#L112)
- Full mock trên bản sửa kết thúc với 306 đạt, 3 không đạt, 8 bỏ qua và 0 flaky trên 317 ca. Ba ca còn lại ở WebKit mobile tại ma trận responsive. Ở 80%, Lona che nút sửa hoặc xóa món tại một số viewport của Menu. Ở 100%, một đoạn gợi ý che nút điều hướng Hub trong Touch Settings. Bằng chứng này chỉ thuộc lớp UI mock. Mỗi ca có một dòng `RETEST-1202-MOCK-*` trong sổ CSV. [Ma trận responsive](../../../apps/web-app/e2e/responsive-matrix.spec.ts#L12) · [Sổ ca](SECURITY-LEDGER.csv)
- Playwright `@real` đạt 1/1 với dữ liệu giả qua Caddy, Socket.io và PostgreSQL mới. Ca có đăng nhập Super Admin bằng TOTP, tài khoản đóng vai thu ngân, cập nhật cài đặt tới nhân viên và QR, từ chối thiếu quyền `403`, xung đột phiên bản `409`, phục hồi sau khi offline và kiểm tra quyền chỉnh cấu hình máy in. Fixture hoàn nguyên cài đặt sau khi chạy. Chromium dùng thiết lập chứng chỉ riêng cho lab. Client CLI xác minh trực tiếp CA của lab.

### Hồi quy WebKit và vị trí nút Lona

- Lượt trước khi sửa tái hiện hai ca Menu WebKit mobile ở 80%, sáng và tối. Ca Touch Settings tối ở 100% đạt trong lượt tái hiện, sau khi từng lỗi ở lượt full mock. Menu hiện dùng nút Lona trên thanh điều hướng. Các trang con Touch có nút trong thanh tiêu đề. Vùng trong suốt quanh Lona ở các màn giữ nút nổi cho phép con trỏ thao tác với nội dung bên dưới. [Vỏ ứng dụng](../../../apps/web-app/src/components/layout/app-shell.tsx) · [Thanh tiêu đề Touch](../../../apps/web-app/src/components/touch-shell/touch-subpage-header.tsx)
- Playwright mock chạy 76 ca chọn từ bộ responsive, AI và POS Touch. **32/32 đạt trong ma trận responsive**, gồm cả ba ca WebKit mobile từng lỗi. Toàn nhóm có 75 đạt và một ca mới trên WebKit tablet còn mở ngăn kéo sau phím Escape. Chạy lại kịch bản cảm ứng bằng nút đóng ngăn kéo và quay về Hub, đạt 4/4 trên Chromium desktop và ba cấu hình WebKit. Hành vi phím Escape của màn Touch Settings trên WebKit tablet còn cần kiểm lại. [Ca trợ lý AI](../../../apps/web-app/e2e/ai-assistant-responsive.spec.ts) · [Sổ ca `RETEST-WEBKIT-*`](SECURITY-LEDGER.csv)
- Sau thay đổi bố cục, chạy lại `pnpm -r test` đạt 1.296/1.296 ca. Typecheck và lint đạt trên cả ba package.

### Toàn bộ Playwright mock và sổ đo bố cục

Lượt đầy đủ có 313 đạt, 8 bỏ qua và 4 lỗi ghi báo cáo trong 325 ca. Bốn lỗi xảy ra khi bộ thu thập bố cục ghi vào thư mục chưa tạo trong sandbox. Bộ kiểm thử giờ ghi và đính kèm báo cáo riêng theo từng trình duyệt, đợi sáu màn hình xuất hiện và dùng phiên khách riêng cho Login và QR. Bốn ca cập nhật đạt khi chạy lại. Bốn báo cáo lưu 81 ghi chú bố cục tại 35 tổ hợp trang và viewport có ghi chú. Đây là bộ thu thập, còn ma trận responsive chạy điều kiện chặn riêng. Hành vi Escape tại Touch Settings trên WebKit tablet vẫn cần xác minh. [Bộ thu thập bố cục](../../../apps/web-app/e2e/baseline-responsive.spec.ts) · [Sổ ca `RETEST-FULL-MOCK-*` và `RETEST-BASELINE-*`](SECURITY-LEDGER.csv)

### Escape trong Touch Settings

WebKit tablet thoát toàn màn hình bằng lần nhấn Escape đầu tiên. Phép đo ghi `fullscreenElement` từ có sang không và trang không nhận `keydown` Escape ở lần đó. Kịch bản hồi quy xác nhận focus nằm trong ngăn kéo, thoát toàn màn hình nếu cần rồi kiểm Escape, mở lại, đóng bằng nút và quay về Hub. Hai lượt trên mỗi cấu hình Chromium desktop, WebKit mobile, WebKit tablet và WebKit desktop đều đạt. [Kịch bản Playwright](../../../apps/web-app/e2e/ai-assistant-responsive.spec.ts) · [Sổ ca `RETEST-TOUCH-ESCAPE-*`](SECURITY-LEDGER.csv)

### Cache của phản hồi API F-20

Middleware đặt `Cache-Control: no-store` mặc định. Exception filter áp cùng chính sách cho lỗi, gồm lỗi parser đến trước middleware của route. API thông báo staff dùng chính sách mặc định. Các phản hồi công khai tiếp tục dùng chính sách riêng đã khai báo. [Middleware](../../../apps/api-server/src/common/security/security-headers.middleware.ts) · [Exception filter](../../../apps/api-server/src/common/filters/global-exception.filter.ts)

Build API `0a17a61b4035` kiểm với Caddy `29cd64338ea6` và PostgreSQL lab đã khôi phục. Cả 15 kiểm tra HTTP qua TLS xác minh CA đều đạt. Login, refresh, hồ sơ, lương, hóa đơn, thông báo staff và phản hồi `400`, `401`, `403` đều có `no-store`. Trang SPA trả `no-cache`, còn asset có tên hashed giữ cache immutable. Chromium đã xác nhận endpoint cấu hình công khai trả `200 no-cache`, rồi đăng nhập, mở hồ sơ và hóa đơn, đăng xuất và quay về màn đăng nhập khi bấm Back. Ca này dùng code API mới, image web từ lab trước và tài khoản giả có quyền phù hợp. [Sổ ca `RETEST-F20-*`](SECURITY-LEDGER.csv)

### Thu hồi phiên khi ngưng nhân sự F-19

Tạm ngưng và xóa mềm khóa hồ sơ rồi khóa tài khoản liên kết. Thay đổi trạng thái, xóa thông tin phiên và ghi lý do thu hồi trong cùng transaction. Sau commit, gateway gửi `ACCOUNT_DISABLED` và ngắt các kết nối của phiên đó. Khôi phục hồ sơ cũng xóa định danh cũ còn sót từ bản trước. Gửi lại yêu cầu giữ hoạt động cho hồ sơ đang hoạt động giữ được phiên hiện tại. Xóa vĩnh viễn lấy cùng khóa hồ sơ trước khi kiểm tra điều kiện. [Employees Service](../../../apps/api-server/src/modules/hr-schedule/employees.service.ts)

API `1a3d88e4c496`, Caddy `29cd64338ea6` và PostgreSQL cô lập đạt 14 ca. Mỗi lần tạm ngưng hoặc xóa mềm, cả hai kết nối Socket.io của thu ngân thử đều nhận thông báo rồi bị ngắt. Tài khoản đối chứng vẫn hoạt động. Sau khôi phục, REST và refresh của phiên cũ trả `401`, Socket.io từ chối phiên cũ và phiên đăng nhập mới hoạt động. Khi đăng nhập và tạm ngưng chạy đồng thời, API đã cấp một phiên nhưng phiên đó trả `401` sau khi hồ sơ được bật lại. PostgreSQL có đủ sáu bản ghi HR cho hai lần tạm ngưng, một lần xóa mềm và ba lần khôi phục. Typecheck, lint và 1.298/1.298 Vitest đạt. [Sổ ca `RETEST-F19-*`](SECURITY-LEDGER.csv)

### Bù chênh lệch và tính lại kết ca F-23

Bù chênh lệch khóa dòng kết ca trước khi đọc số tiền và ghi chú. Các thao tác hóa đơn dùng cùng khóa khi tính lại các ca trong ngày, theo thứ tự ID tăng dần. Ca từng khớp quỹ tự nhận ghi chú hệ thống nếu hóa đơn thay đổi làm phát sinh chênh lệch. Ghi chú đã có được bảo toàn. [Bù chênh lệch](../../../apps/api-server/src/modules/cashflow/cashflow.service.ts) · [Tính lại kết ca](../../../apps/api-server/src/common/utils/cashflow-settlement.util.ts)

API `54b280ba97d3`, Caddy `29cd64338ea6` và PostgreSQL cô lập đạt 7 ca. Hai lần bù một phần đều ghi đủ tiền và ghi chú. Hai yêu cầu bù đủ đồng thời trả `201` và `409`, với một audit. Ca bù 2.000đ đồng thời với hủy hóa đơn 10.000đ cho kết quả còn thiếu 8.000đ. Một ca đặt khóa dòng trong hai giây ghi nhận cả hai kết nối API cùng chờ ở `pg_stat_activity`. Khi thả khóa, hai khoản bù 4.000đ và 7.000đ được ghi nối tiếp, giữ cả hai audit và số dư đúng. Vitest 1.298/1.298, typecheck và lint đều đạt. [Sổ ca `RETEST-F23-*`](SECURITY-LEDGER.csv)

### Tiền đếm gốc và khoản điều chỉnh F-24

API giữ tên `actualCountedCash` cho số tiền sau điều chỉnh, bổ sung `originalCountedCash` và `cashAdjustmentAmount`. Bảng mệnh giá là căn cứ tính tiền đếm gốc. Mỗi lần bù lưu khoản điều chỉnh có dấu và số tiền trước/sau trong audit. Bản ghi cũ thiếu bảng mệnh giá hợp lệ trả `null` ở ba trường liên quan đến số liệu gốc. Tiền sau điều chỉnh, chênh lệch và trạng thái của ca vẫn đọc được. Lịch sử Desktop/Touch và Excel trình bày riêng ba số tiền. [Schema](../../../packages/shared/src/schemas/cashflow.schema.ts) · [Lịch sử và xuất Excel](../../../apps/web-app/src/features/cashflow/components/cashflow-page.tsx)

Lab dùng API `3dfe653ba3fb`, Caddy `c39637c1b57f` và PostgreSQL đã khôi phục. Tám ca đạt gồm chốt mới, bù một phần và bù đủ cho cả thiếu và thừa, đọc dữ liệu cũ, đối chiếu audit và kiểm schema. Playwright tải file từ Desktop trên Chromium và Touch trên WebKit. Đối chiếu cả hai XLSX xác nhận ba cột tiền là ô số và hai ô số liệu gốc để trống khi nguồn thiếu. Typecheck, lint và 1.298/1.298 Vitest đạt. [Sổ ca `RETEST-F24-*`](SECURITY-LEDGER.csv)

### Thu hồi kết nối khi đổi mã QR bàn F-15

Gateway xác định nhóm kết nối khách theo bàn và dấu băm của mã QR đã xác thực. Sau commit, đổi mã trực tiếp hoặc thu gọn mã dài phát `table:qr_rotated` vào nhóm của mã cũ và ngắt các kết nối đó. Gateway kiểm lại nếu quá trình xác thực diễn ra cùng lúc với đổi mã. Luồng thu gọn đọc lại mã hiện tại sau khi lấy khóa bàn để giữ mã vừa được đổi bởi yêu cầu khác. [Gateway](../../../apps/api-server/src/gateways/pos-socket.gateway.ts) · [Xoay mã bàn](../../../apps/api-server/src/modules/pos/helpers/pos-tables.helper.ts)

API `47408b6459f9`, Caddy `c39637c1b57f` và PostgreSQL lab xác minh 10 ca. Khi đổi mã bàn nguồn sau chuyển đơn, cả kết nối xem đơn và kết nối rảnh dùng mã cũ bị ngắt. Khách dùng mã bàn đích vẫn nhận cập nhật đơn. Một bàn khác và staff giữ kết nối. Mã cũ trả `404` qua HTTPS và bị từ chối khi mở lại WSS. Chromium hiện khóa trên trang đã mở và tải thực đơn bằng mã mới. Đã đối chiếu trạng thái đơn và audit bằng dữ liệu giả. Typecheck, lint và 1.300/1.300 Vitest đạt. [Sổ ca `RETEST-F15-*`](SECURITY-LEDGER.csv)

### Giới hạn tài nguyên khi nhập Excel F-16

Parser giới hạn file 5 MiB trước khi đọc, tối đa 512 mục ZIP, 4 MiB mỗi mục XML được đọc và 8 MiB cộng dồn. DEFLATE nhận dữ liệu theo khối 1 KiB. Chương trình đếm số byte thực nhận, hủy reader khi quá giới hạn và chỉ chuyển XML hợp lệ vào DOM. Bảng giới hạn 2.000 dòng dữ liệu cộng một tiêu đề, 128 cột, 60.000 ô và độ dài văn bản. Giới hạn số dòng khớp với hợp đồng API nhập thực đơn. [Parser](../../../apps/web-app/src/lib/excel-export.ts) · [Hợp đồng nhập](../../../packages/shared/src/schemas/menu.schema.ts)

Chín ca đạt. Fixture xác nhận file lớn bị từ chối trước `arrayBuffer`, reader được hủy trước khi gọi DOMParser, file 2.000 dòng đọc được và file thêm một dòng bị từ chối. Chromium và WebKit chạy bản Vite production với API giả lập. Hai trình duyệt cùng hiển thị lý do từ chối, gửi 0 yêu cầu cho file quá lớn, nhập được workbook DEFLATE hợp lệ sau khi xác nhận và mở được bảng bàn POS. Typecheck, lint, build frontend và 1.303/1.303 Vitest đạt. [Sổ ca `RETEST-F16-*`](SECURITY-LEDGER.csv)

### Sao lưu theo lịch F-12 và F-48

`scripts/backup.sh` kiểm tra cấu hình backup trước khi gọi PostgreSQL. `pg_dump` ghi trực tiếp SQL nén vào thư mục `0700` với tệp `0600`. Script tự dọn khi hoàn tất, lỗi hoặc bị ngắt bằng `TERM`. Mỗi lượt ghi một khóa riêng dưới `daily/`, kiểm gzip cục bộ và xác nhận `HeadObject` trả đúng kích thước rồi mới in dòng hoàn tất. Log thất bại ghi giai đoạn lỗi. [Script](../../../scripts/backup.sh) · [Cấu hình job](../../../README.md#sao-lưu-postgresql-theo-lịch)

Mười một ca đạt trên PostgreSQL `9851189c6b99` và runner không phải root. Đã đo quyền tệp, khóa riêng giữa hai lượt, thiếu cấu hình trước dump, lỗi dump, gzip hỏng, lỗi upload, lỗi metadata, sai kích thước và `TERM`. Từ đúng đối tượng mà stub nhận, restore sang DB riêng khớp 4 tài khoản, 30 bàn, 22 migration, 1 đơn, 4 dòng audit và tiền mặt 10.000đ. Typecheck, lint và 1.303/1.303 Vitest đạt. `INFRA-R2` còn cần cấu hình và bằng chứng vận hành thật. [Sổ ca `RETEST-BACKUP-*`](SECURITY-LEDGER.csv)

### Sao lưu thủ công qua Telegram

Luồng `/backup` yêu cầu chat đã cấu hình và danh tính cá nhân hợp lệ. Trong nhóm, cấp tài khoản qua `FNB_TELEGRAM_BACKUP_USER_IDS`. Chat riêng có thể dùng ID người dùng trùng chat đã cấu hình. Bot tạo tệp riêng `0600` trong thư mục `0700` do tài khoản chạy bot sở hữu, kiểm gzip và đồng bộ tệp rồi mới đổi tên. Phản hồi chỉ chứa trạng thái và thông tin bản sao cục bộ. [Handler](../../../scripts/monitoring/telegram-command-bot.py) · [Cấu hình](../../../README.md#sao-lưu-thủ-công-qua-bot-telegram) · [Telegram Bot API](https://core.telegram.org/bots/api#message)

Mười ca đạt. Fixture kiểm danh tính và nhánh dump lỗi, timeout, gzip sai, thư mục symlink và lỗi đồng bộ thư mục. Hai lượt đồng thời tạo hai bản gzip hợp lệ từ PostgreSQL `9851189c6b99`. Kiểm dispatcher dùng cập nhật Telegram giả lập và PostgreSQL thật của lab. Thành viên chưa được cấp quyền tạo 0 tệp, thành viên được cấp quyền tạo đúng 1 tệp. Restore từ bản sao cục bộ khớp 4 tài khoản, 30 bàn, 22 migration, 1 đơn, 4 audit và tiền mặt 10.000đ. Python monitoring đạt 32/32, Vitest đạt 1.303/1.303, typecheck và lint đạt. [Sổ ca `RETEST-MANUAL-BACKUP-*`](SECURITY-LEDGER.csv)

### Cách ly lịch cá nhân trong trợ lý AI F-06

Local AI và Gemini dùng chung truy vấn lịch cá nhân trong HR. Truy vấn xác nhận hồ sơ nhân viên còn hoạt động và liên kết đúng tài khoản. Kết quả cá nhân chỉ có ngày, tên ca và khung giờ của người hỏi. Tài khoản có quyền `schedules:view` và Super Admin giữ chế độ lịch đội. [Service lịch](../../../apps/api-server/src/modules/hr-schedule/schedules.service.ts#L79) · [Gemini](../../../apps/api-server/src/modules/ai-assistant/gemini-multipool.service.ts#L453) · [Local AI](../../../apps/api-server/src/modules/ai-assistant/local-ai-engine.service.ts#L1361)

Năm ca đạt với dữ liệu giả. Đã kiểm nội dung JSON gửi tới Gemini stub khi hai nhân viên làm cùng ca, quyền xem lịch đội, liên kết tài khoản đã mất, phản hồi Local AI khi Gemini tắt và lịch cũ lưu nhân viên bằng ID số. Luồng cá nhân giữ giờ tùy chỉnh của người hỏi. Typecheck, lint và 1.308/1.308 Vitest trên monorepo đạt. Bản sửa ở worktree và chưa triển khai VPS. Chính sách dữ liệu với nhà cung cấp thực tế vẫn chờ `AI-06`. [Sổ ca `RETEST-F06-*`](SECURITY-LEDGER.csv)

### Khóa bàn khi chuyển bàn đồng thời F-33

Tách thanh toán và hủy đơn chờ khóa đơn rồi mới đọc bàn hiện tại và khóa bàn đó. Áp dụng cùng thứ tự cho sửa món, gắn hoặc gỡ giảm giá và duyệt đơn QR. Khi checkout trọn đơn, tách thanh toán hết món hoặc hủy đơn, câu cập nhật bàn yêu cầu bàn vẫn trỏ tới đúng đơn. Nếu điều kiện sai, thao tác trả `409 POS_CONCURRENT_MODIFICATION` và hoàn tác transaction. [Tách thanh toán](../../../apps/api-server/src/modules/pos/helpers/pos-billing.helper.ts#L689) · [Hủy đơn](../../../apps/api-server/src/modules/pos/pos.service.ts#L280) · [Điều kiện giải phóng bàn](../../../apps/api-server/src/modules/pos/helpers/pos-shared.helper.ts#L198)

Tám ca đạt với Prisma và PostgreSQL 16.16 trên loopback, migration sạch và dữ liệu giả. Ca chuyển bàn chạy `TableTransferService` trong transaction riêng. Giữ transaction ở điểm trước commit và dùng `pg_blocking_pids()` xác nhận thao tác thứ hai đang chờ câu `SELECT ... FOR UPDATE` trên đơn. Sau commit, đối chiếu tham số câu khóa bàn, trạng thái đơn và bàn, số lượng món, tiền, audit DB và sự kiện từ gateway stub.

| Ca | Kết quả |
|---|---|
| Chuyển bàn rồi tách hết món | Chỉ khóa bàn đích, đơn `PAID` 10.000đ, cả hai bàn `AVAILABLE`, một audit. |
| Chuyển bàn rồi tách một phần | Chỉ khóa bàn đích, mỗi đơn giữ một phần 10.000đ, bàn đích trỏ tới đơn còn `SERVING`, một audit. |
| Chuyển bàn rồi hủy đơn | Chỉ khóa bàn đích, đơn `VOIDED` với tổng 0đ, hai bàn `AVAILABLE`, một audit. |
| Chuyển bàn rồi checkout thông thường | Chỉ khóa bàn đích, đơn `PAID` 10.000đ, hai bàn `AVAILABLE`, một audit. |
| Chuyển sang mang về rồi tách hết món | Khóa đơn, giữ số mang về, bàn cũ `AVAILABLE`, đơn `PAID` 10.000đ, một audit. |
| Bàn đã trỏ tới đơn khác, đối chiếu ba đường đóng đơn | Tách hết món, hủy và checkout đều trả `409`. Đơn, món, tiền và tham chiếu bàn giữ nguyên. Không phát sinh audit hay sự kiện. |

Hai ca Vitest bổ sung giữ thứ tự khóa cho tách thanh toán và hủy đơn. Typecheck, lint và 1.310/1.310 Vitest đạt. Kết quả áp dụng cho bản sửa trong worktree, chưa triển khai lên VPS. [Sổ ca `RETEST-F33-*`](SECURITY-LEDGER.csv)

### Tài khoản nhận VietQR khi tách đơn F-32

Migration thêm `split_payment_quotes` để giữ ID phiếu, đơn, nhóm món, số lượng, tổng tiền, số tiền VietQR và tài khoản nhận. Tạo và dùng phiếu dưới khóa đơn. Tách thanh toán kiểm cùng giá và số lượng, dùng phiếu một lần trong transaction, ghi ID phiếu và tài khoản vào audit khi chốt. Giá trị `paymentAccountId` của client cũ chỉ dùng để đối chiếu. Hai cửa sổ in lại cùng lựa chọn nhận cùng phiếu khi dữ liệu còn hiệu lực. Việc đổi ưu tiên hoặc tắt một tài khoản giữ đích của phiếu đã in. Đổi ngân hàng hoặc số tài khoản bị chặn khi có phiếu đang phục vụ. Nếu tài khoản bị xóa hoặc giá đổi, phiếu cũ trả `409`. [Migration](../../../apps/api-server/prisma/migrations/20261202000000_bind_split_payment_quote/migration.sql) · [Ràng buộc phiếu](../../../apps/api-server/src/modules/pos/helpers/split-payment-quote.helper.ts) · [Kiểm tra đích đã gắn](../../../apps/api-server/src/modules/payment-qr/payment-qr.service.ts#L184)

Màn in tạm tính cho phép nhập riêng phần chuyển khoản. Ví dụ phiếu tổng 10.000đ với 4.000đ tiền mặt chỉ tạo VietQR 6.000đ. Phiếu in ghi riêng tổng và phần VietQR. Màn thanh toán chỉ gửi ID phiếu đã in khi đơn và các món/số lượng khớp. Số tiền trên mã dùng nguyên đồng vì bộ tạo VietQR làm tròn phần thập phân. [Màn in tạm tính](../../../apps/web-app/src/features/pos-counter/components/split-order-items-dialog.tsx#L306) · [Phiếu in](../../../apps/web-app/src/components/print-slips/provisional-vietqr-slip.tsx#L53)

Mười ba ca đạt trên PostgreSQL 16.16 với hai Prisma client dùng `fnb_runtime`, dữ liệu giả và gateway stub. Bao gồm hai lần in đồng thời, hai thu ngân cùng chốt một phiếu, nhóm món khác, đơn khác, đổi giá, chuyển sai tiền, đổi ưu tiên, tắt và xóa tài khoản, thứ tự món, client cũ và thanh toán trực tiếp. Kiểm quyền migration ghi được bảng mới và vẫn thiếu quyền tạo bảng. Migration nâng DB lab có dữ liệu từ 22 lên 23 migration. Tám đơn fixture F-33 giữ nguyên số lượng bản ghi. Hai cột tiền của phiếu có kiểu `NUMERIC(12,2)`. Hai ca Vitest giao diện kiểm số tiền cho phép nhập và số tiền hiển thị trên phiếu. Typecheck, lint, build API/Web và 1.310/1.310 Vitest đạt. [Sổ ca `RETEST-F32-*`](SECURITY-LEDGER.csv)

Bản sửa chưa triển khai lên VPS. Trước khi chuyển đồng thời API và Web, cần đối chiếu các phiếu tách đã phát trước migration vì chúng chưa có bản ghi để xác nhận. Kiểm tra này dùng tài khoản ngân hàng giả và dữ liệu QR tạo tại lab.

### Tạm tính toàn đơn chỉ đọc khi xem F-22

GET và HEAD đọc trạng thái đơn, món và tài khoản trong cùng snapshot PostgreSQL. GET có thông tin VietQR khi đơn đã gắn tài khoản. POST chọn tài khoản trong transaction có khóa đơn và đối chiếu lại thông tin nhận tiền trước khi gắn. In lại giữ tài khoản đã gắn kể cả khi đổi ưu tiên hoặc tài khoản được tắt. API quản trị khóa đổi ngân hàng, số tài khoản và xóa cứng tài khoản khi đã gắn với đơn đang phục vụ. Đơn vẫn `SERVING`, bàn vẫn `OCCUPIED` cho tới khi checkout. [Đường dẫn HTTP](../../../apps/api-server/src/modules/pos/pos.controller.ts#L344) · [Đọc và phát phiếu](../../../apps/api-server/src/modules/pos/helpers/pos-billing.helper.ts#L423) · [Quản trị tài khoản QR](../../../apps/api-server/src/modules/payment-qr/payment-qr.service.ts#L184)

Mười hai ca đạt qua HTTP NestJS trên loopback với PostgreSQL 16.16, `fnb_runtime`, guard JWT/RBAC và stub gateway. Trước và sau GET/HEAD, đơn, bàn, audit và sự kiện khớp. Nhật ký câu lệnh của Prisma không có ghi hoặc khóa dòng. Khi tài khoản ưu tiên chạm hạn mức, POST gắn tài khoản kế tiếp, ghi một audit xoay QR và phát một thông báo. Hai POST đồng thời tạo hai kết quả in cùng tài khoản và chỉ ghi binding một lần. Đổi số tài khoản giữa chọn và lưu trả `409`, giữ nguyên đơn. Thiếu tài khoản trả `409`, sau khi bật lại tài khoản thì thử lại thành công. Checkout dùng tài khoản đã in, ghi đúng 10.000đ chuyển khoản và giải phóng bàn. [Sổ ca `RETEST-F22-*`](SECURITY-LEDGER.csv)

Playwright Chromium mock đạt một ca in tạm tính có nội dung chuyển khoản `TT MVEA`, kiểm cả nhãn mang về và chuyển bàn. Chạy lại toàn bộ 13 ca PostgreSQL F-32 đạt. Typecheck, lint và 1.310/1.310 Vitest đạt. Web trong repo đã dùng POST để in. Client bên ngoài đang dùng GET để phát phiếu cần chuyển sang POST. Bản sửa ở worktree, chưa triển khai VPS. [Luồng Web](../../../apps/web-app/src/features/pos-counter/api/pos.api.ts#L172)

### Giới hạn dữ liệu nhân sự F-35

Backend dùng Prisma `select` và DTO riêng cho danh sách. Bảng giữ tên, năm sinh, điện thoại, chức vụ, chuyên môn, trạng thái, tài khoản và ghi chú đã hiển thị trước đây. Cột quản lý giữ ngày tạo và ngày tạm ngưng để kiểm thời hạn xóa. CCCD, ngày sinh đầy đủ, địa chỉ, tài khoản ngân hàng, avatar và liên kết hồ sơ nằm ở API chi tiết. Dùng quyền `employees:update` hiện có, kết hợp `employees:view`, để cấp hồ sơ đầy đủ và chi tiết thay đổi trong nhật ký. Super Admin có toàn quyền. Người chỉ xem nhận bản tóm tắt và phần tóm tắt lịch sử. Chỉnh sửa từ Web giữ các liên kết đính kèm sẵn có khi thao tác không thay đổi chúng. [Chiếu dữ liệu](../../../apps/api-server/src/modules/hr-schedule/employees.service.ts#L45) · [Quyền chi tiết](../../../apps/api-server/src/modules/hr-schedule/employees.controller.ts#L34) · [Quyền nhật ký](../../../apps/api-server/src/common/audit/audit-log.controller.ts#L60)

`GET /employees/export` kiểm cả quyền xem và xuất tại API. Server trả đúng dữ liệu cho các cột Excel theo bộ lọc hiện tại. Chín ca HTTP đạt với guard thật, PostgreSQL 16.16 và `fnb_runtime`. Đã đối chiếu `401/403`, JSON và SQL cho quyền xem, hồ sơ đầy đủ của người sửa và Super Admin, quyền xuất độc lập, lọc theo tên có dấu và theo trạng thái, giá trị chuỗi `false`, cập nhật giữ đính kèm và hai đường đọc nhật ký có bản ghi cũ.

Bốn ca Playwright trên Chromium desktop và WebKit tablet đạt. Cả hai tải danh sách từ API lab, kiểm lượt tải chi tiết và đọc XML của workbook XLSX thực tế. File có đúng 10 cột, giữ năm sinh và số điện thoại, không chứa CCCD, số tài khoản ngân hàng hoặc URL hồ sơ của fixture. Typecheck, lint và 1.313/1.313 Vitest đạt. [Sổ ca `RETEST-F35-*`](SECURITY-LEDGER.csv)

Bản sửa ở worktree, chưa lên VPS. Triển khai API và Web cùng bản, sau đó tải lại trình duyệt các máy quầy trước khi cho phép sửa nhân sự. Client cũ từng dùng dữ liệu danh sách để điền form chỉnh sửa.

### Quyền QR sau khi chuyển bàn F-34

POST gọi thêm, GET thực đơn và Socket.io cùng kiểm ID bàn, phiên bản mã QR và đơn đang mở. Chuyển bàn, gộp, đổi bàn và chuyển sang mang về lưu quyền chuyển tiếp trong transaction đang khóa đơn và bàn. Gộp nhiều lần nối đến đơn còn hoạt động, có giới hạn số bước. PostgreSQL tăng `qr_revision` mỗi khi mã thay đổi. Đổi tên bàn giữ nguyên phiên bản. Gọi thêm đọc lại mã sau khi lấy khóa bàn để xử lý xoay mã đồng thời. Khi bàn mở đơn mới, socket đang theo một đơn chỉ nhận room của đơn đó. Socket rời room nguồn sau redirect gộp, hủy hoặc thanh toán. [Kiểm quyền QR](../../../apps/api-server/src/common/security/table-qr-session.util.ts#L26) · [Lưu quyền khi chuyển](../../../apps/api-server/src/modules/pos/table-transfer.service.ts#L101) · [Migration](../../../apps/api-server/prisma/migrations/20261202010000_bind_table_qr_transfer_grants/migration.sql)

Mười hai ca đạt với NestJS HTTP, Socket.io thật trên loopback và PostgreSQL 16.16 dùng `fnb_runtime`. Đã kiểm bàn hiện tại, chuyển rồi đổi tên, tên cũ dùng trên bàn khác, xoay và cấp lại cùng chuỗi QR, gọi thêm chờ khóa khi mã đổi, hai lần gộp liên tiếp, hai phía đổi bàn, chuyển sang mang về, thu hồi khi đóng và vết cũ chỉ có tên. Kiểm room là hai ca có socket đang theo đơn và socket chỉ quét mã. Cả ba đường vào cùng phân giải đơn đích còn mở. Ca chờ khóa PostgreSQL từ chối mã cũ với `404`, số món giữ nguyên.

Playwright mock đạt ba ca trên Chromium desktop và WebKit mobile, một kịch bản Menu Admin/POS được bộ kiểm thử bỏ qua trên mobile. Bộ mock phát cảnh báo React khi `ProductOptionsForm` cập nhật `Toaster` trong lúc render. Cảnh báo thuộc luồng Menu Admin, ca thao tác vẫn đạt. Typecheck, lint và 1.313/1.313 Vitest đạt. [Sổ ca `RETEST-F34-*`](SECURITY-LEDGER.csv)

Quyền theo bàn tồn tại đến khi đơn đóng hoặc mã nguồn đổi phiên bản. Lịch sử trước migration chỉ có tên không được dùng để cấp quyền chuyển tiếp. Khách ở đơn cũ tại bàn cần quét mã ở bàn hiện tại. Đơn được chuyển sang mang về trước migration và chưa thanh toán cần xử lý tại quầy. Bản sửa chưa triển khai trên VPS.

### Quyền API báo cáo nội bộ F-31

Bot, báo cáo ngày, báo cáo tuần và cảnh báo dùng bốn danh tính riêng qua Unix socket. API kiểm quyền theo báo cáo trước khi gọi service. Dashboard dùng quyền đọc được chỉ định. API báo cáo giới hạn các trường lương, lịch và lịch sử kết ca, che số tài khoản VietQR, bỏ token QR và dữ liệu audit người dùng khỏi tổng quan. Audit truy cập ghi quyết định, danh tính đã xác thực, loại báo cáo và request ID. [Kiểm quyền dịch vụ](../../../apps/api-server/src/common/monitoring/internal-biz-access.ts) · [Client Python](../../../scripts/monitoring/lona_bot/core/internal_api.py)

**14/14 ca đạt** với API production-mode, PostgreSQL 16 cô lập và client Python thật. Bot đọc được sáu báo cáo. Hai job dựng báo cáo ngày và tuần với dữ liệu giả. Client cảnh báo chỉ nhận hai nhóm dữ liệu VietQR và yêu cầu đổi phương thức thanh toán. Thiếu hoặc sai xác thực nhận `401`. Sai quyền và gọi qua cổng TCP thông thường nhận `403`. Đối chiếu audit đủ bốn danh tính và request ID, không có credential thử. Typecheck, lint, 1.313 Vitest và 33 unittest Python đạt. [Sổ ca `RETEST-F31-*`](SECURITY-LEDGER.csv)

**4/4 ca triển khai lab Linux đạt.** Image API `sha256:b47997d6ef54d7c3a44d04b59594f578a188f69dee212bb902843c3f65abeada` chạy với PostgreSQL mới. Từ Linux host, gọi socket qua bind mount nhận `200` với khóa job tuần và `401` khi thiếu khóa. Thư mục socket có quyền `0700`. Caddy validate đạt, health qua HTTPS trả `200`, đường dẫn báo cáo trả `404`. Client kiểm route dùng chứng chỉ lab và bỏ xác minh chứng chỉ ở lượt đó. Bốn tệp unit qua `systemd-analyze verify`. Ca systemd chỉ kiểm cấu hình. [Sổ ca `RETEST-F31-LINUX-*`](SECURITY-LEDGER.csv)

**Đã xác minh phần cô lập tiến trình và quyền PostgreSQL trên lab Linux.** Systemd điều phối bốn worker Compose. Các worker chạy UID 1000, bỏ toàn bộ capability và không có Docker socket hoặc Docker CLI. Báo cáo ngày, tuần và cảnh báo chỉ dùng Unix socket và nằm ngoài mạng PostgreSQL. Bot dùng `psql` qua mạng Compose với role `fnb_bot_ro`. Rule PostgreSQL cấp quyền đọc các cột cần cho truy vấn tĩnh, loại quyền đọc token QR, định danh phiên, CCCD, subscription, tài khoản VietQR và cấu hình MDM thô. Các lệnh nhân sự hiện có vẫn dùng số điện thoại và tài khoản ngân hàng theo phạm vi nghiệp vụ của bot. Chính sách chia sẻ nội dung với Telegram và Gemini thuộc AI-06. [Worker Compose](../../../scripts/monitoring/compose.business.yml) · [Quyền PostgreSQL](../../../scripts/monitoring/setup-bot-readonly-role.sql)

**47/47 ca bổ sung đạt** trên hai image Linux arm64, API `43455fae7fec` và worker `d9a993898d67`. PostgreSQL mới chạy đủ 24 migration. Cấp lại role hai lần sau khi nạp quyền cũ, rồi đối chiếu catalog và kiểm DB từ worker với khóa đúng/sai. Thực thi 33 truy vấn tĩnh với tham số fixture. Hai báo cáo theo lịch dựng được qua CLI và cảnh báo chỉ đọc đơn hủy trong ngày VN hiện tại. Bốn unit mới qua `systemd-analyze verify`. Kiểm sao chép trạng thái cũ đạt với tệp hợp lệ, symlink và trạng thái mới hơn. Typecheck, lint, 1.313 Vitest và 33 unittest Python đạt. Lượt lab chặn kết nối ngoài, dựng báo cáo ra stdout và chưa chuyển bản trên VPS. [Sổ ca `RETEST-F31-WORKER-*` và `RETEST-F31-SQL-*`](SECURITY-LEDGER.csv) · [Cấu hình triển khai](../../../README.md#api-báo-cáo-nội-bộ)

### Content Security Policy của frontend F-07

Caddy áp CSP cho frontend và service worker. JavaScript chỉ tải cùng origin. WSS dùng đúng host/cổng đang phục vụ. RawBT dùng mặc định WebSocket loopback trên cổng `40213`. CSS inline vẫn được cấp cho bố cục và phiếu in. Ảnh HTTPS, `data:` và `blob:` phục vụ ảnh thương hiệu và xem trước. Có chế độ Report-Only và tùy chọn cho các nguồn kết nối cụ thể khi triển khai khác origin. [Caddyfile](../../../Caddyfile) · [Cấu hình triển khai](../../../README.md#content-security-policy-của-frontend)

Lượt thử phát hiện Zod thăm dò khả năng sinh hàm khi các module khởi tạo. Frontend cấu hình `jitless` ở entrypoint trước khi nạp ứng dụng, nên CSP vẫn chặn `eval` và trình duyệt không ghi vi phạm khi khởi động hợp lệ. [Entrypoint frontend](../../../apps/web-app/src/bootstrap.ts)

**42 ca đạt, 3 ca không áp dụng theo cấu hình trình duyệt** trên Caddy `74f2feeee90a2` và API `43455fae7fec`. Có 9 phép kiểm HTTPS xác minh CA hoặc cấu hình header, 16 ca trình duyệt về CSP, đăng nhập, âm thanh, ảnh, service worker và RawBT loopback giả, 15 ca giao diện với API mock cho QR, phiếu in, raster VietQR và font, cùng 2 ca với NestJS, Socket.io và PostgreSQL thật trong lab. Cả Chromium và WebKit nhận sự kiện cập nhật cửa hàng qua WebSocket, kiểm sửa cài đặt sau offline và xác nhận phân quyền máy in. Ca font dựa vào đường dẫn source của Vite ở lượt đầu. Bản chạy production kiểm lại bằng font đã đóng gói và API trình duyệt. Chromium dùng vân tay khóa chứng chỉ lab để đăng ký service worker. Typecheck, lint và 1.313 Vitest đạt. Lượt này chưa chuyển bản trên VPS. Các ca máy in, két và mạng thực vẫn thuộc nhóm DEVICE. [Sổ ca `RETEST-F07-*`](SECURITY-LEDGER.csv)

### Chính sách và định dạng băm mật khẩu F-08 và F-18

API dùng một chính sách cho tạo tài khoản RBAC, tạo hồ sơ HR kèm tài khoản, đặt lại và tự đổi. Mật khẩu mới dài 15–128 ký tự Unicode sau khi chuẩn hóa NFC. API so với 49.233 mục của bộ từ điển mật khẩu phổ biến zxcvbn-ts và các biến thể dựa theo tên cửa hàng, nhân viên, tài khoản hoặc hệ thống. So khớp diễn ra cục bộ. Danh sách có phạm vi hữu hạn. UI áp cùng giới hạn độ dài và hiển thị lỗi trả từ API. [Chính sách](../../../apps/api-server/src/common/security/staff-password-policy.ts) · [OWASP ASVS V6 Authentication](https://github.com/OWASP/ASVS/blob/v5.0.0/5.0/en/0x15-V6-Authentication.md)

Mật khẩu mới dùng hash scrypt v1 với salt ngẫu nhiên. Bản ghi bcrypt cũ vẫn xác thực được theo hành vi trước đây và đổi sang scrypt khi người dùng đổi hoặc quản trị viên đặt lại mật khẩu. Hash cũ còn giới hạn đầu vào bcrypt đến khi xoay mật khẩu. Thiết lập mật khẩu khi khởi tạo tài khoản dùng chung chính sách mật khẩu kể từ bản sửa F-26. Khi chuyển bản, image quay lui phải đọc được định dạng scrypt. [Hasher](../../../apps/api-server/src/common/security/password-hash.ts) · [OWASP Password Storage](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)

**31/31 ca HTTP và PostgreSQL đạt** qua Caddy với CA lab, API `f03c70aacddb` và 24 migration. Cả bốn luồng từ chối mật khẩu ngắn, mẫu trong từ điển và mẫu dựa theo tên cửa hàng. 12 ca bị từ chối giữ nguyên hồ sơ và hash. Ca bcrypt sáu ký tự đăng nhập thành công rồi đổi mật khẩu. Các kiểm tra xác nhận phần đuôi Unicode dài và khoảng trắng tham gia xác thực, NFC/NFD tương đương, độ dài 128 được chấp nhận và 129 bị từ chối. Phiên trước đổi hoặc reset bị thu hồi. Bốn đường ghi tạo hash khác nhau cùng định dạng scrypt.

**2/2 ca Playwright đạt** trên Chromium và WebKit desktop, frontend `b2fc94e56675`. Cả hai giữ luồng Socket.io, chặn mật khẩu ngắn ngay ở UI, đổi mật khẩu Unicode qua API và tải lại hồ sơ với phiên mới. Typecheck, lint và 1.325 Vitest đạt. Bản sửa đã kiểm trong lab và chưa triển khai lên VPS. [Sổ ca `RETEST-PASSWORD-*`](SECURITY-LEDGER.csv)

### Seed và khởi tạo tài khoản F-26

Seed mặc định chỉ bổ sung danh mục chuẩn và cấu hình còn thiếu. Seed demo và các tùy chọn reset cần môi trường ngoài production, cờ xác nhận DB cô lập và tham số rõ ràng. Chạy lại seed giữ nguyên thông tin xác thực, quyền và trạng thái tài khoản. CLI bootstrap dùng terminal riêng, xác nhận mật khẩu theo chính sách chung và kiểm TOTP trước khi ghi tài khoản. PostgreSQL khóa bảng tài khoản khi kiểm DB trống để hai lượt đồng thời chỉ tạo một Super Admin. [Seed](../../../apps/api-server/prisma/seed.ts) · [Bootstrap](../../../apps/api-server/prisma/bootstrap-superadmin.ts)

Lượt cài mới trên PostgreSQL phát hiện một tài khoản nhận VietQR được thêm bởi migration cũ. Migration bổ sung chỉ loại bản ghi nguyên trạng do migration lịch sử tạo trên DB chưa có người dùng, hồ sơ và đơn hàng. Hệ thống cài mới cần cấu hình đích VietQR qua POS. [Migration](../../../apps/api-server/prisma/migrations/20261202020000_remove_unconfigured_vietqr_default/migration.sql)

**20/20 ca lab đạt** trên API `d4ff1587e944` và PostgreSQL 16.16. 25 migration chạy thành công trên DB mới. Hai CLI cùng bootstrap chỉ ghi một tài khoản cùng hồ sơ và MFA mã hóa. Từ chối mã sai và xác nhận sai giữ DB trống. Seed chạy lại giữ nguyên checksum các hàng tài khoản. Typecheck, lint và 1.327 ca Vitest đạt. Kết quả F-26 bao phủ terminal, Prisma CLI và DB. Bản này chờ triển khai VPS. [Sổ ca `RETEST-F26-*`](SECURITY-LEDGER.csv)

### Mã QR và thay thẻ đã in F-27

Seed demo, tạo bàn, cấp mã Mang về lần đầu và thao tác xoay sinh mã từ 32 byte CSPRNG. Định dạng 64 ký tự hex tương thích với các trình khách đang đọc định dạng dài. Đổi tên bàn giữ mã. Nhật ký che toàn bộ mã mới. [Bộ sinh](../../../apps/api-server/src/common/utils/qr-token.util.ts) · [Xoay mã và thay theo lô](../../../apps/api-server/src/modules/pos/helpers/pos-tables.helper.ts)

Thẻ cũ còn dùng được đến lúc người quản lý xác nhận thay. Chức năng theo lô giữ các mã 64 hex đã có, thay mã ngắn và UUID còn dùng, rồi ngắt Socket.io dùng thông tin xác thực cũ. Endpoint giữ đường dẫn hiện có và yêu cầu `replacePrintedCodes: true`. Việc đổi mã bàn tăng phiên bản QR và làm hết các grant từ phiên bản cũ. Xoay mã Mang về dùng khóa giao dịch để mỗi lượt thu hồi đúng mã ngay trước đó. [Hướng dẫn thay thẻ](../../HUONG_DAN_SU_DUNG_VA_GIAI_PHAP.md) · [Quản lý phiên Socket.io](../../../apps/api-server/src/gateways/pos-socket.gateway.ts)

**17/17 ca HTTPS, Socket.io và PostgreSQL cùng 2/2 ca Playwright đạt** trên API `92bf2b6d6f29`, Caddy `2f8044339de2` và PostgreSQL 16.16. Kiểm cấp mã, đổi tên, mã in cũ trước và sau khi thay, quyền quản lý, xác nhận thay mã, chạy lặp, hai yêu cầu xoay Mang về đồng thời và nhật ký. Khách dùng mã mới vẫn chuyển, gộp và đổi bàn đúng phạm vi. Một mã Mang về công khai thiếu token phiên riêng vẫn không xem được đơn riêng. Typecheck, lint và 1.327 ca Vitest đạt. Bản sửa chờ triển khai và thay thẻ đã in trên hệ thống vận hành. [Sổ ca `RETEST-F27-*`](SECURITY-LEDGER.csv)

### Giới hạn thời gian phiên nhân viên F-28

Mốc phía máy chủ là hạn sớm hơn giữa thời gian kể từ lần đăng nhập và thời gian không hoạt động. Nhân viên dùng 12 giờ và 30 phút, Super Admin dùng 8 giờ và 15 phút. Input ở tab nhân viên hiển thị mới ghi hoạt động. API ghi tối đa một lần mỗi 30 giây cho SID. Đọc nền, refresh JWT, tab QR khách và đổi mật khẩu giữ mốc xác thực ban đầu. Đổi mật khẩu vẫn cấp SID mới. Phiên có từ trước migration dùng thời điểm đăng nhập cho tới khi có mốc hoạt động. Phiên đã vượt ngưỡng phải đăng nhập lại khi chuyển bản. [Chính sách phiên](../../bmad/02-RBAC-And-MDM-Matrix.md) · [OWASP ASVS V7](https://github.com/OWASP/ASVS/blob/v5.0.0/5.0/en/0x16-V7-Session-Management.md)

**13 ca HTTPS, Socket.io và PostgreSQL, 2 ca Playwright, 4 ca Vitest theo phạm vi đều đạt.** API `13feacefe90b`, Caddy `9b2bc79f5798` và PostgreSQL 16.16 với 26 migration. Đã kiểm refresh khi còn hạn, hoạt động dời mốc idle, SID sau đổi mật khẩu giữ giờ bắt đầu, socket đang kết nối bị ngắt tại mốc tối đa, QR khách còn kết nối, hết hạn đúng ngưỡng theo hai vai trò và subscription hết hạn bị loại trước khi gửi tới provider stub. Chromium và WebKit xác nhận phím thật ghi hoạt động và phiên quá hạn trở về đăng nhập. Typecheck, lint và 1.330 ca Vitest đạt. Bản sửa chờ triển khai VPS. [Sổ ca `RETEST-F28-*`](SECURITY-LEDGER.csv)

### Nguồn IP qua proxy F-29

Caddy ghi đè thông tin chuyển tiếp IP thành một địa chỉ đã xác định cho cả API và Socket.io. Mặc định dùng địa chỉ kết nối. Nếu khai báo edge Cloudflare, Caddy chỉ dùng `CF-Connecting-IP` khi địa chỉ kết nối nằm trong dải đã cấu hình. NestJS chỉ tin X-Forwarded-For từ IP cố định của Caddy trong mạng riêng giữa hai container. Rate limit, nhật ký và kiểm tra QR dùng địa chỉ đã xác định bởi Express và chuẩn hóa IPv4/IPv6. Audit lưu request ID phía máy chủ để đối chiếu với nhật ký request. [Caddy](../../../Caddyfile) · [Mạng Compose](../../../docker-compose.yml) · [Cấu hình triển khai](../../../README.md#nguồn-ip-cho-api-nhật-ký-và-qr)

**15 ca trên mạng Docker và 2 ca cấu hình đạt.** Dùng API `d325278b4b4a`, Caddy `deb044a9366d`, PostgreSQL 16.16 và 26 migration. Kết nối trực tiếp dùng một bộ đếm dù các trường IP đầu vào khác nhau. Hai IP khách hợp lệ qua edge fixture có bộ đếm riêng. IPv6 được chuẩn hóa. Ba lần login liên kết đúng response, log và bản ghi audit bằng request ID. QR cho phép và từ chối theo địa chỉ đã xác định. Socket.io kết nối được qua WSS. Typecheck, lint và 1.331 ca Vitest đạt. Bản sửa chờ triển khai VPS. Sơ đồ ingress CDN, firewall thật và Wi‑Fi tại quán vẫn cần đối chiếu. [Sổ ca `RETEST-F29-*`](SECURITY-LEDGER.csv)

### Mở két gắn với giao dịch F-49

Checkout và split-checkout cấp quyền mở két trong cùng giao dịch PostgreSQL với hóa đơn có tiền mặt. Quyền áp dụng trong hai phút, cho một hóa đơn và phiên đã thu tiền. Backend đánh dấu đã dùng trước khi gửi lệnh và chọn đích két LAN theo cấu hình máy chủ. Với SPLIT, quyền thuộc hóa đơn vừa thanh toán. Thao tác mở thủ công dùng endpoint và quyền riêng. In tạm tính, in hóa đơn và in lại chỉ gửi dữ liệu phiếu. [Quyền POS](../../bmad/02-RBAC-And-MDM-Matrix.md) · [Cấu hình thiết bị LAN](../../../README.md#6-triển-khai-production-với-docker-compose)

**15 ca NestJS, PostgreSQL và thiết bị TCP giả cùng 1 ca RawBT với WebSocket giả đạt.** Hai lần mở đồng thời trả 200 và 409, với một lệnh đến đúng thiết bị. Lỗi kết nối trả 503, ghi audit lỗi, giữ hóa đơn PAID và từ chối gửi lại. Phiên bị thay, grant hết hạn, chuyển khoản và mở bằng tài khoản khác đều được kiểm. API dùng build cục bộ, hash của dịch vụ `6fa800a4bd0d`, PostgreSQL 16.16 với 27 migration và role `fnb_runtime`. [Sổ ca `RETEST-F49-*`](SECURITY-LEDGER.csv)

Kết quả LAN xác nhận lần gửi tới TCP giả. RawBT chỉ xác nhận POS cấp phép trước khi gửi qua client; các ứng dụng Android kết nối trực tiếp với RawBT và tác động vật lý thuộc ca `DEVICE-03`. Phân đoạn mạng quầy thuộc `DEVICE-04`. Bản sửa chờ triển khai VPS.

### Origin và cookie phiên POS F-09 và F-36

API production cấp cookie `__Host-refreshToken` với `Secure`, `HttpOnly`, `SameSite=Strict`, `Path=/` và bỏ thuộc tính `Domain`. API chỉ đọc tên cookie được chọn cho môi trường và dọn cookie cũ tại đường dẫn auth khi set hoặc clear. Phiên trên trình duyệt chỉ có cookie cũ cần đăng nhập lại khi chuyển bản.

Login, refresh và logout đối chiếu origin với danh sách CORS trước khi đổi phiên hoặc cookie. Khi yêu cầu gửi cookie phiên hoặc có thông tin Fetch Metadata từ trình duyệt, API yêu cầu origin hợp lệ. Client ngoài trình duyệt dùng token tường minh vẫn thực hiện refresh và logout theo hợp đồng. Logout kiểm loại token và định danh phiên trước khi thu hồi.

**15/15 ca đạt** trên NestJS production-mode qua Caddy 2.11.4, PostgreSQL 16.16 với 27 migration, Chromium và WebKit. Các ca đối chiếu thuộc tính cookie, origin hợp lệ, origin khác cùng site, origin khác site, cookie cũ, session ID sau từ chối và vòng đời refresh/logout. Typecheck, lint và **1.337 ca Vitest** đạt. Bản sửa đang ở worktree cục bộ. [Sổ ca `RETEST-F36-*`](SECURITY-LEDGER.csv) · [OWASP ASVS 5.0 V3](https://github.com/OWASP/ASVS/blob/v5.0.0/5.0/en/0x12-V3-Web-Frontend-Security.md)

### QR menu và nhật ký chuyển bàn F-46 và F-47

**F-46.** Log vận hành chuyển bàn ghi một sự kiện `pos.table_transfer` với request ID, ID đơn, hành động, ID và nhãn hai bàn, cùng ID người thao tác. JSON giữ dấu ngoặc kép và ký tự phân tách trong giá trị trường. Các ký tự điều khiển và phân tách Unicode được escape trước khi xuất ra dòng văn bản. Hai lần chuyển bàn đều ghi một sự kiện và đối chiếu được chính xác với phản hồi HTTP và audit trong PostgreSQL. Tên bàn vẫn giữ nguyên ở luồng hiển thị. Các ca thu và lưu log trên hạ tầng thật giữ trạng thái riêng. [Log chuyển bàn](../../../apps/api-server/src/modules/pos/table-transfer.service.ts)

**F-47.** Một schema Zod kiểm toàn bộ query trước khi xử lý GPS hoặc đọc thực đơn. Query sai shape, tọa độ ngoài miền và ID ngoài giới hạn PostgreSQL trả `422 VALIDATION_FAILED`. Mã QR đơn thiếu, sai định dạng hoặc không tồn tại trả `404`. Vị trí là tùy chọn ở DTO. Khi quán bật bảo vệ GPS, chính sách hiện hành quyết định kết quả nếu thiếu hoặc ở xa. Header phiên mang về được ưu tiên, query kiểu cũ hợp lệ vẫn hoạt động. Log che cả giá trị của trường xác thực có tên dạng dấu ngoặc. [Schema](../../../packages/shared/src/schemas/menu.schema.ts) · [Controller](../../../apps/api-server/src/modules/menu/menu.controller.ts) · [Che giá trị log](../../../apps/api-server/src/common/security/redact.util.ts)

**16/16 ca HTTPS lab đạt** qua Caddy 2.11.4, NestJS production-mode và PostgreSQL 16.16 với 27 migration. Typecheck và lint đạt. Lần chạy đầu Vitest bị timeout ở một ca seed khi chạy cùng các lệnh kiểm tra khác. Lượt `pnpm -r test` chạy riêng sau đó đạt **1.345/1.345 ca**. Bản sửa đang ở worktree cục bộ. [Sổ ca `RETEST-F4647-*`](SECURITY-LEDGER.csv)

### Nguồn lệnh và đích thông báo của service worker F-44

Worker chỉ đăng ký và xử lý lệnh đóng thông báo từ cửa sổ cùng origin ngoài trang đăng nhập và hai route QR công khai. Khi thực thi, worker dùng phiên đã đăng ký để hỏi API và yêu cầu quyền POS còn hiệu lực. Lệnh đóng chỉ nhận ID số nguyên dương trong miền cột PostgreSQL. Đích click được chuẩn hóa thành `/pos` hoặc `/pos/touch` với tối đa một ID hợp lệ. Chế độ Touch được chọn khi có cửa sổ Touch đã đăng ký và phiên được API xác nhận. [Service worker](../../../apps/web-app/public/sw.js)

**7/7 ca kiểm chứng Chromium đạt.** Playwright dùng Chromium với worker thật qua Caddy 2.11.4 và NestJS production-mode trên PostgreSQL 16.16 với 27 migration. Ứng dụng xác minh cửa sổ đang điều khiển worker và kết quả quyền REST thật. Thao tác đóng tag và mở cửa sổ dùng fixture để đo đích chính xác. Ca RT-05 vẫn cần giao thông báo từ provider tới thiết bị thật. [Sổ ca `RETEST-F44-*`](SECURITY-LEDGER.csv)

### HTTP tại Caddy và Origin của Socket.io F-37 và F-43

**F-37.** Site HTTP của Caddy trả `404` và `Cache-Control: no-store` khi nhận các đường API, Socket.io hoặc nội bộ. Các đường trang web chuyển sang HTTPS theo domain cấu hình. API và Socket.io chỉ được proxy trên site HTTPS. `caddy adapt --validate` đạt với Caddyfile gốc. Kiểm trực tiếp cổng HTTP trong lab xác nhận không có chuyển hướng hoặc request ID từ upstream tại đường dịch vụ. Ca HTTPS xác minh health, TLS và HSTS; Socket.io chạy qua WSS. Khi dùng CDN, chính sách ở lớp CDN cần được đối chiếu riêng. [Caddyfile](../../../Caddyfile) · [Caddy Automatic HTTPS](https://caddyserver.com/docs/automatic-https)

**F-43.** Middleware của Engine.IO kiểm Origin trước khi cấp transport và khi xử lý polling hoặc upgrade sau đó. Origin tường minh phải có dạng chuẩn và nằm trong `FNB_CORS_ORIGIN`. Polling cùng origin có thể gửi `Sec-Fetch-Site: same-origin` thay cho Origin. Client vắng cả hai header vẫn phải xác thực JWT hoặc QR ở namespace. Polling từ frontend khác origin trong danh sách có CORS tương ứng. [Gateway](../../../apps/api-server/src/gateways/pos-socket.gateway.ts) · [Socket.IO CORS](https://socket.io/docs/v4/handling-cors)

**20/20 ca lab đạt** qua Caddy 2.11.4, NestJS production-mode, PostgreSQL 16.16 với 27 migration, Chromium và WebKit. Các ca xác minh HTTP và TLS, Origin hợp lệ hoặc bị từ chối, polling cùng origin và Origin khác được cấp, nâng cấp WSS, xác thực namespace và thu hồi phiên đang kết nối. Cấu hình Caddy và API đang ở worktree cục bộ. [Sổ ca `RETEST-F3743-*`](SECURITY-LEDGER.csv)

### Tách image chạy API và image bảo trì F-39

Stage runner cài từ tập gói production của `@fnb/api-server`, nhận `dist`, thư viện shared đã build và Prisma Client đã sinh cho Linux. Stage `maintenance` phục vụ `db-maintenance`, giữ CLI, migration, seed và bootstrap. Cả hai stage chạy dưới user `node`. `tsx` là gói production vì entrypoint dùng nó để nạp bản build ESM. [Dockerfile](../../../apps/api-server/Dockerfile) · [Docker Compose](../../../docker-compose.yml) · [pnpm deploy](https://pnpm.io/cli/deploy)

**8/8 ca đạt trên Docker Linux arm64.** Migration chạy trên PostgreSQL 16.16 rỗng và chạy lại vẫn có đúng 27 migration. Seed chuẩn và seed demo cô lập chạy bằng image bảo trì. Runner dùng role hạn chế `fnb_runtime`. Caddy TLS xác nhận REST, phiên staff, QR và WSS. SBOM Syft 1.57.2 ghi **159 gói dưới `/app`**, giảm từ **570 gói** ở image đối chiếu `d325278b4b4a`. Dung lượng theo Docker inspect giảm từ 226,5 MB xuống 113,2 MB. Runner `sha256:0e020f8049b4d21a26b44f3681326ce4da454b5dc868d59db01d31b92ad99e94` và maintenance `sha256:daf5eb52a666cfe2866c45ab77631283cd1c6657aad7ed80003518e9c878df5d` được dựng trong lab. SHA-256 SBOM SPDX của runner là `efd7ded451a22469523d3a328156c31fbd773b9fd4b360b93f053da35a889ca3`. [Sổ ca `RETEST-F39-*`](SECURITY-LEDGER.csv) · [Syft 1.57.2](https://github.com/anchore/syft/releases/tag/v1.57.2)

### Danh tính staff và giỏ QR trong trình duyệt F-30

Frontend giữ access token, danh tính và quyền staff trong bộ nhớ. Khi mở hoặc tải lại trang staff, route có RBAC chờ kết quả refresh qua cookie HttpOnly. Ứng dụng dọn khóa `fnb-auth` từ bản cũ. Tín hiệu đăng nhập và đăng xuất giữa các tab chỉ mang trạng thái và giá trị ngẫu nhiên. Tab nhận tín hiệu dọn cache nghiệp vụ, ngữ cảnh AI và danh tính cũ trước khi lấy danh tính hiện tại từ máy chủ. Cờ đăng xuất cục bộ ngăn tự khôi phục bằng cookie còn sót khi request logout mất mạng. Tuỳ chọn giao diện giữ theo Invariant 9. [Auth store](../../../apps/web-app/src/stores/auth.store.ts) · [Phục hồi trình duyệt](../../../apps/web-app/src/providers/app-provider.tsx)

Giỏ QR giữ món, số lượng và tuỳ chọn theo mã tối đa bốn giờ kể từ lần sửa giỏ. Ghi chú món, ghi chú đơn và định danh dòng từng chứa ghi chú được loại khỏi dữ liệu lưu. Bản cũ được chuyển sang định dạng mới và giỏ hết hạn được dọn khi nạp ứng dụng. Làm mới hoặc mở tab mới vẫn phục hồi đơn mang về đang được phép xem. Nội dung ghi chú đã gửi thuộc dữ liệu đơn do API cung cấp. [Lưu giỏ QR](../../../apps/web-app/src/lib/qr-draft-storage.ts)

**22/22 ca lab đạt** trên Chromium và WebKit với bản frontend production, Caddy 2.11.4, NestJS và PostgreSQL 16.16. Các ca xác nhận mở lại staff, chuyển tài khoản, 403 theo đúng quyền, đăng xuất khi có mạng hoặc mất mạng, dọn dữ liệu cũ, expiry của giỏ và quay lại đơn mang về sau lần gửi HTTP 201. Nhóm Playwright mock chọn lọc có 64 ca đạt và 6 ca bỏ qua. Bản sửa đang ở worktree cục bộ. [Sổ ca `RETEST-F30-*`](SECURITY-LEDGER.csv)

### Audit vòng đời phiên và mã yêu cầu F-41

IAM ghi sự kiện đăng nhập, làm mới, đăng xuất và thu hồi từ xa vào audit RBAC, với kết quả và lý do theo hợp đồng. Thay phiên liên kết phiên trước và phiên mới bằng mã tham chiếu băm. Từ chối trước khi chạy IAM được ghi ở biên xử lý lỗi, gồm lỗi body, Origin, thông tin phiên thiếu, rate limit và quyền thu hồi. Trường hợp chưa xác định tài khoản ghi actor hệ thống. Nhật ký HTTP chỉ giữ đường dẫn của các endpoint phiên. Khi ghi audit thất bại, cảnh báo giữ module và request ID. Metadata lịch sử trả qua API che trường SID gốc. Dữ liệu đã ghi ở DB và các đích log lịch sử vẫn áp dụng chính sách lưu trữ riêng. [Mã audit phiên](../../../apps/api-server/src/common/audit/session-audit.util.ts) · [Audit service](../../../apps/api-server/src/common/audit/audit-log.service.ts)

**11/11 ca lab đạt** qua Caddy 2.11.4, NestJS production-mode và PostgreSQL 16.16 với 27 migration. Đối chiếu HTTPS, WSS, stdout và DB cho kết quả đăng nhập, làm mới, thay phiên, đăng xuất và thu hồi. Khi fixture khiến PostgreSQL từ chối ghi audit, refresh vẫn trả 200 và stdout ghi đúng request ID mà không ghi chi tiết lỗi DB. Thanh toán tiền mặt có cùng request ID trong header, log và audit. Các ca thu gom log bên ngoài và phân quyền duy trì log trên triển khai thật giữ trạng thái riêng. [Sổ ca `RETEST-F41-*`](SECURITY-LEDGER.csv)

### Phân tách khóa và xoay khóa phiên F-42

IAM kiểm issuer theo môi trường, dùng audience riêng cho access và refresh, giới hạn HS256 và dẫn xuất hai khóa khác nhau bằng HKDF-SHA256. REST, refresh, logout và Socket.io chọn audience theo tác vụ. Khóa QR mang về dùng mục đích dẫn xuất riêng. Có thể cấu hình một khóa gốc QR khác với khóa staff để xoay độc lập. [Cấu hình JWT](../../../apps/api-server/src/common/utils/jwt-module-options.ts) · [Quy trình vận hành](../../../README.md#cấu-hình-và-xoay-khóa-phiên) · [RFC 8725](https://www.rfc-editor.org/rfc/rfc8725.html#section-3.12)

**8/8 ca lab đạt** qua Caddy 2.11.4, NestJS production-mode và PostgreSQL 16.16. Lab khởi động lại API với issuer khác, xoay root staff và root QR độc lập, rồi thử cấu hình QR dẫn xuất từ root staff. Kiểm chứng được JWT hay mã phiên nào hết hiệu lực qua REST, refresh, logout và WSS. QR công khai ban đầu vẫn dùng để gửi đơn mới. Lần triển khai đầu cần đăng nhập lại staff và hoàn tất đơn mang về đang mở trước khi chuyển bản. Bản sửa chưa được triển khai lên VPS. [Sổ ca `RETEST-F42-*`](SECURITY-LEDGER.csv)

### Log QA và mã QR lịch sử F-13

Đã bỏ hai tệp stdout/stderr thô khỏi worktree. Tệp log khớp quy tắc ignore hiện có. Đối chiếu 808 tệp văn bản trong source và docs không thấy giá trị QR lịch sử xuất hiện lại. Hàm che dữ liệu của API bao phủ tham số phiên khách, tham số có dấu ngoặc và đường dẫn trang QR. NestJS ghi request ID cùng query đã che. Caddy với access log bật trong lab loại URI và header khỏi JSON. [Sổ ca `RETEST-F13-*`](SECURITY-LEDGER.csv)

Tệp cũ xuất hiện từ commit `a7a3109` ngày 10/11/2026. Log khởi động ghi Vite ở `localhost:5173`. Hai dòng yêu cầu chỉ có route tương đối. Dấu vết này xác nhận quá trình QA dùng frontend cục bộ, chưa xác định nguồn PostgreSQL ban đầu. Các bản sao Git lịch sử vẫn giữ log cũ. [Báo cáo F-13](SECURITY-REPORT.md#f-13)

Đối chiếu SHA-256 qua DBHub ở nguồn FnB cục bộ vòng lặp. Dấu băm không khớp với 30 mã bàn hiện hữu hoặc một mã mang về hiện hữu. Kết quả giới hạn ở cơ sở dữ liệu này. Mã gốc và dấu băm không được ghi vào sổ. [Sổ ca `RETEST-F13-LOCAL-DB-MATCH`](SECURITY-LEDGER.csv)

Ngày 03/12, kiểm tra chỉ đọc qua VNC trên PostgreSQL đang phục vụ POS. Đối chiếu SHA-256 cho kết quả 0 trên 30 mã bàn và 0 trên một mã mang về. Đã xác minh việc xử lý log trong lab và tính vô hiệu của giá trị đã lộ trên hai cơ sở dữ liệu hiện hành đã kiểm. Kết quả chỉ ghi số lượng. [Sổ ca `RETEST-F13-VPS-DB-MATCH`](SECURITY-LEDGER.csv)

### TLS nội bộ giữa Caddy, API và PostgreSQL F-21

Caddy dùng HTTPS upstream và xác minh tên `api-server` bằng CA nội bộ. API và Prisma CLI production yêu cầu `sslmode=require` và `sslaccept=strict`. PostgreSQL bắt buộc TLS và SCRAM với kết nối TCP. Lệnh quản trị tại chỗ dùng peer, còn backup và bot báo cáo dùng libpq với `verify-full`. Health check của container cũng xác minh tên và CA của API. [Caddy](../../../Caddyfile) · [Compose](../../../docker-compose.yml) · [Hướng dẫn cấp và xoay chứng chỉ](../../../README.md#tls-cho-kết-nối-nội-bộ) · [Tài liệu Caddy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy) · [Tài liệu Prisma](https://www.prisma.io/docs/orm/v6/overview/databases/postgresql) · [Tài liệu PostgreSQL](https://www.postgresql.org/docs/16/auth-pg-hba-conf.html)

**10/10 ca Docker lab đạt** trên API `d9f6a1fff0a3`, image bảo trì `1e47204d8279`, PostgreSQL `17c668016600` và Caddy `be9b697370e1`. Mạng Docker cô lập dùng dữ liệu tổng hợp và CA riêng. Migration chạy từ DB mới, kiểm `pg_stat_ssl` xác nhận pool runtime được mã hóa. Prisma, libpq và Caddy từ chối sai tên trên chứng chỉ ở đúng điểm kiểm. HTTPS, Socket.io WSS và restore qua TLS đều đạt. Lệnh `pnpm -r typecheck`, `pnpm -r test` và `pnpm -r lint` đạt với 1.365 ca Vitest. Toàn bộ 33 ca Python monitoring đạt, gồm kiểm tra cấu hình TLS của tiến trình con bot. [Sổ ca `RETEST-F21-*`](SECURITY-LEDGER.csv)

Bản sửa đang ở worktree. Cần cấp chứng chỉ, kiểm tra verifier SCRAM của các role hiện hữu và chuyển đồng bộ API, PostgreSQL, Caddy cùng các job sử dụng CA trong cửa sổ bảo trì. `ASVS-V12.3.2` vẫn cần bằng chứng về đích và chính sách tin cậy outbound thực tế. [Bằng chứng TLS outbound](#xác-minh-tls-cho-luồng-gửi-ra-ngoài)

Lệnh bootstrap và cấp lại MFA dùng image bảo trì `5966217a8c14`. Lab xác nhận cả hai lệnh tải được script và yêu cầu terminal tương tác. Hai lệnh và seed kiểm DSN TLS trong production. F-14 vẫn mở cho đến khi xử lý và xác minh ngoại lệ của bốn tài khoản thường. [Quy trình cấp MFA](../../../README.md#6-triển-khai-production-với-docker-compose)

### Xác thực lại cho thao tác quản trị F-45

Khi MFA bật, Super Admin nhập mã TOTP chưa dùng để đổi tên đăng nhập, đổi nhân sự liên kết hoặc đặt lại mật khẩu. API khóa các tài khoản liên quan theo thứ tự ID, kiểm lại phiên và quyền của người thực hiện, tiêu thụ mã và ghi thay đổi trong cùng giao dịch. Mã thiếu, sai, hết hạn hoặc đã dùng bị từ chối. Nhãn vai trò hiển thị vẫn sửa được theo quyền hiện hữu. Các thao tác ghi thành công và từ chối xác thực được lưu kèm request ID, không lưu bí mật. [Quy tắc IAM](../../../.agents/rules/03-rbac-security-and-hr-schedule.md) · [Xử lý cập nhật tài khoản](../../../apps/api-server/src/modules/iam/helpers/iam-users.helper.ts) · [Drawer tài khoản](../../../apps/web-app/src/features/rbac/components/account-details-drawer.tsx)

**10/10 ca Docker lab đạt** với API `7daf306b485d`, Caddy `be9b697370e1` và PostgreSQL `17c668016600`. Mã dùng để đăng nhập bị từ chối khi xác thực lại. Hai yêu cầu reset đồng thời chỉ đổi mật khẩu một lần và phát thông báo thu hồi tới kết nối WSS cũ. REST, refresh và kết nối lại bằng phiên của tài khoản bị tác động đều bị từ chối. Giới hạn thử TOTP được dùng chung giữa các thao tác. Hai ca Vitest giao diện xác nhận mã đi cùng đúng yêu cầu khi lưu định danh và đặt lại mật khẩu. Typecheck, lint và 1.365 ca Vitest toàn repo đạt. [Sổ ca `RETEST-F45-*`](SECURITY-LEDGER.csv)

Bản sửa chưa lên VPS. Triển khai API cùng Web để drawer có chỗ nhập mã. Sau khi nhập một mã khi đăng nhập hoặc thao tác thành công, cần lấy mã tiếp theo trong ứng dụng xác thực cho thao tác nhạy cảm kế tiếp. [Báo cáo F-45](SECURITY-REPORT.md#f-45)

### Tự thu hồi phiên F-40

Màn Hồ sơ sử dụng thông tin phiên hiện tại từ `GET /api/v1/profile`. API mới `POST /api/v1/profile/session/revoke` nhận mật khẩu hiện tại và mã TOTP mới khi tài khoản thuộc chính sách MFA. Máy chủ lấy danh tính và SID từ JWT, kiểm lại trạng thái phiên dưới khóa PostgreSQL và thu hồi phiên trong cùng giao dịch. Sau khi thành công, ứng dụng xóa cookie refresh, ngắt WSS và dọn trạng thái phiên trong trình duyệt. Tùy chọn giao diện được giữ lại. [Controller](../../../apps/api-server/src/modules/iam/profile.controller.ts) · [Giao diện Hồ sơ](../../../apps/web-app/src/features/profile/components/profile-session-revoke.tsx)

**6/6 ca Docker lab đạt** với API `d1c3739677de`, Caddy `be9b697370e1` và PostgreSQL `17c668016600`. Ca gồm hai tài khoản cách ly, thiếu JWT, chỉ định ID tài khoản khác, sai mật khẩu hoặc TOTP, thu hồi đồng thời, tài khoản có ngoại lệ mật khẩu và tài khoản dùng MFA. Mỗi yêu cầu thu hồi thành công được đối chiếu qua REST, refresh, WSS và audit. Một ca Vitest giao diện kiểm lỗi xác thực giữ phiên, rồi thành công xóa cache và thông tin xác thực nhưng giữ `ui_preferences`. Typecheck, lint và 1.366 ca Vitest toàn repo đạt. [Sổ ca `RETEST-F40-*`](SECURITY-LEDGER.csv)

Các sửa đổi đang ở worktree. Cần chuyển đồng thời API và Web để giao diện gọi được đường mới. [Báo cáo F-40](SECURITY-REPORT.md#f-40)

### Quét và chuẩn hóa ảnh F-38

API quét dữ liệu avatar, logo, favicon và logo QR qua Unix socket của ClamAV. Ảnh hợp lệ được xuất lại dưới đúng định dạng PNG, JPEG hoặc WebP sau khi áp giới hạn byte và kích thước 4.096 pixel mỗi chiều. Ảnh cũ được giải mã và chuẩn hóa khi đọc. Các kết quả sạch được lưu theo SHA-256 tối đa năm phút. Giao diện dùng URL phiên bản mới để xin lại ảnh từ API. Cổng nhận lệnh ClamAV chỉ tồn tại qua socket cục bộ. [Kiểm tệp](../../../apps/api-server/src/common/utils/image-binary.util.ts) · [Kết nối ClamAV](../../../apps/api-server/src/common/security/image-scan.ts) · [Quy trình vận hành](../../../README.md#quét-ảnh-cửa-hàng-và-ảnh-đại-diện) · [ClamAV INSTREAM](https://docs.clamav.net/manual/Usage/ClamdProtocol.html) · [Xử lý ảnh Sharp](https://sharp.pixelplumbing.com/api-output/)

**9/9 ca Docker lab đạt** với API `7459afe3f042`, Caddy `be9b697370e1`, PostgreSQL `17c668016600` và ClamAV 1.4.7. Dùng một chữ ký chỉ nhận diện chuỗi thử vô hại trong ảnh tổng hợp. Bộ quét phát hiện đúng trên dữ liệu tải lên và ảnh cũ. API giữ ảnh hợp lệ khi upload bị từ chối, làm sạch metadata trước khi phục vụ, giới hạn byte/pixel và kiểm quyền ghi. Khi bộ quét ngừng hoạt động, upload và ảnh cũ chưa có kết quả trả `503`, health và hồ sơ POS trả `200`. Các ca Vitest tập trung có 39 ca API và 14 ca Web đạt. Quét `pnpm audit --prod` ghi 0 advisory npm trên lockfile đã kiểm. [Sổ ca `RETEST-F38-*`](SECURITY-LEDGER.csv)

Bản sửa chưa triển khai. Hồ sơ chuyển bản cần socket sẵn sàng, cơ chế cập nhật chữ ký và ngân sách RAM đã đo trên VPS. URL mới buộc bản Web cập nhật tải lại ảnh. Bản sao do trình duyệt hoặc công cụ khác đã lưu từ trước còn phụ thuộc bộ nhớ của thiết bị đó. [Yêu cầu tài nguyên ClamAV](https://docs.clamav.net/manual/Installing/Docker.html#memory-ram-requirements)

### Hồ sơ truy vết bản dựng API F-51

Công cụ build API từ một commit chỉ định qua `git archive`, gắn nhãn commit và build ID vào image, xuất metadata BuildKit, SBOM CycloneDX, archive khôi phục, checksum và Compose override. Hồ sơ ghi cả digest do BuildKit tạo, Docker image ID và SHA-256 của lockfile. [Công cụ xây hồ sơ](../../../scripts/build-api-release.sh) · [Hướng dẫn chuyển bản và quay lui](../../../README.md#hồ-sơ-truy-vết-và-rollback-của-api)

Lab dùng commit tổng hợp `f09753c8c8cd` để kiểm quy trình. File đã sửa ngoài commit không vào image. Năm checksum khớp. Sau khi gỡ tag thử và nạp lại archive, Docker image ID, nhãn commit và nội dung file khớp nguồn đã chốt. F-51 còn mở cho đến khi liên kết hồ sơ tương ứng với container API chạy trên VPS và kiểm chứng đường quay lui. [Sổ ca `RETEST-F51-BUNDLE-*`](SECURITY-LEDGER.csv)

Ngày 03/12, kiểm ứng viên POS `linux/amd64` từ snapshot Git cục bộ `1ddbfd275c18`, tạo riêng từ worktree trên base `77b7e27`. Lượt đầu phát hiện tệp source giải nén với quyền quá chặt khiến UID 1000 không đọc được Docker image. Sau sửa, image `8c67193c2c27` qua 16 điểm kiểm với PostgreSQL, TLS, Caddy và ClamAV trong lab. SBOM CycloneDX có 726 thành phần. Năm checksum khớp. Image nạp lại từ archive giữ image ID, nhãn commit và quyền đọc ở UID 1000. [Hồ sơ ứng viên](build-inventory/api-release-candidate-20261203.json) · [Sổ ca `RETEST-F51-POS-*`](SECURITY-LEDGER.csv)

Đối chiếu SHA-1 của Git blob với worktree cho 851 tệp nguồn runtime, gồm API, Prisma, frontend, shared, Compose, Caddy, lockfile và các script. Toàn bộ tệp trong phạm vi khớp với snapshot ứng viên. [Sổ ca `RETEST-F51-POS-SNAPSHOT-SOURCE-20261203`](SECURITY-LEDGER.csv)

Diễn tập sao lưu và quay lui trong Docker lab. `pg_dump` tạo bản sao có SHA-256. `pg_restore --exit-on-error` khôi phục vào database riêng và đối chiếu được 4 tài khoản, 30 bàn, 0 đơn, 27 migration và định dạng scrypt của tài khoản thử. Sau đó giữ nguyên Caddy và database, đổi API từ ứng viên `8c67193c2c27` (`linux/amd64`) sang image lab trước đó `7459afe3f042` (`linux/arm64`), rồi phục hồi ứng viên. Ở cả ba bước, image ID đúng dự kiến, health qua HTTPS báo PostgreSQL kết nối và thu ngân thử vẫn đăng nhập với mật khẩu lưu theo scrypt. Các mục dữ liệu đối chiếu giữ nguyên. VPS cần image quay lui tương thích với kiến trúc, cấu hình kết nối và dữ liệu thực tế của máy chủ. [Sổ ca `RETEST-20261203-F51-*`](SECURITY-LEDGER.csv)

Diễn tập nâng cấp PostgreSQL từ 22 lên 27 migration bằng Prisma với hai tài khoản nhận tiền giả và một đơn chuyển khoản đã thanh toán trên schema cũ. Checksum tài khoản, số tiền, trạng thái và liên kết nhận tiền khớp trước và sau. Quyền DB `fnb_runtime` có thao tác ghi cần thiết trên hai bảng nghiệp vụ mới và không có quyền đọc `_prisma_migrations`. Chạy lại `migrate deploy` thành công với cùng số migration và checksum. [Sổ ca `RETEST-20261203-F51-UPGRADE-*`](SECURITY-LEDGER.csv)

Docker Compose xác nhận file override chọn đúng image API từ bundle và chỉ Caddy công bố cổng 80/443. Mạng `fnb_proxy` chỉ nối Caddy và API, với `internal: true`. PostgreSQL và API dùng `fnb_internal`, là bridge thường. Quyền kết nối ra ngoài của bridge này cần đối chiếu với chính sách mạng trên VPS trong ca `INFRA-DEPLOY`. [Sổ ca `RETEST-20261203-F51-COMPOSE-PREFLIGHT`](SECURITY-LEDGER.csv)

Đã build Caddy `3f833e398f0b`, PostgreSQL `82016bfb7cfe` và Prisma maintenance `22e462e2376b` từ cùng snapshot `1ddbfd275c18` trên `linux/amd64`. Archive chứa đúng ba tag và vượt kiểm gzip, SHA-256, kiến trúc và nhãn nguồn trong manifest. Khi chạy cùng API ứng viên trong lab, tám điểm kiểm về khởi động, TLS, migration và ClamAV đều đạt. Playwright `@real` đạt 1/1, checksum cấu hình sau khôi phục khớp. Bốn image đã được kiểm trên cùng kiến trúc với VPS. [Hồ sơ image phụ thuộc](build-inventory/support-images-candidate-20261203.json) · [Sổ ca `RETEST-20261203-F51-SUPPORT-AMD64-*`](SECURITY-LEDGER.csv)

### Kiểm tra chỉ đọc VPS ngày 03/12/2026

Đăng nhập console AZVPS VNC và kiểm PostgreSQL cùng metadata Docker. Có năm tài khoản đang bật, một tài khoản có thông tin MFA. `sshd -T` xác nhận `PermitRootLogin yes`, `PasswordAuthentication yes` và `KbdInteractiveAuthentication no`. Hai ngoại lệ được giữ theo yêu cầu vận hành. Image API đang chạy `40f7dfb4f384` chưa có nhãn commit hoặc build ID. Health HTTPS công khai trả `200`, PostgreSQL báo `connected`. Lượt này chỉ đọc cấu hình và dữ liệu tổng hợp. [Sổ ca](SECURITY-LEDGER.csv)

Máy chủ có 3.916 MiB RAM, 2.765 MiB khả dụng tại thời điểm đo, hai CPU và khoảng 15 GiB trống trên phân vùng `/`. Thư mục sao lưu trước triển khai ngày 30/11 vẫn hiện diện. Trước khi đổi bản cần tạo bản sao mới và xác nhận tài nguyên cho ClamAV khi POS hoạt động. [Hướng dẫn triển khai](../../../README.md#6-triển-khai-production-với-docker-compose)

Lượt VNC lúc 01:46–01:47 +07 xác nhận API và PostgreSQL đang healthy, API vẫn chạy image `40f7dfb4f384`. Kiểm SHA-256 tại chỗ của bộ sao lưu sát lần chuyển bản ngày 01/12 cho kết quả OK ở cả ba tệp dump, danh mục restore và định nghĩa role. Archive image lịch sử còn hiện diện. Kết quả này xác minh bộ sao lưu ngày 01/12. Lần chuyển bản tiếp theo cần bản sao mới và image quay lui khớp cấu hình VPS. [Sổ ca `RETEST-20261203-F51-VPS-BACKUP-CHECKSUM`](SECURITY-LEDGER.csv)

### Sao lưu mới và khôi phục thử trên VPS ngày 03/12/2026

Qua AZVPS VNC, tạo thư mục chỉ root truy cập lúc khoảng 03:12 +07. Lưu PostgreSQL dump, định nghĩa role không kèm mật khẩu, danh mục restore, image ID đang chạy, archive của các image đó, revision và năm tệp cấu hình. SHA-256 và kiểm gzip đều đạt. Dump có quyền `0600`, thư mục `0700`. Bản sao nằm trên VPS. [Sổ ca `RETEST-20261203-F51-VPS-FRESH-BACKUP`](SECURITY-LEDGER.csv)

Khôi phục dump vào PostgreSQL tạm dùng image đang chạy, mạng tắt và dữ liệu trong tmpfs. `pg_restore --exit-on-error` hoàn tất ở chế độ bỏ owner và ACL. Đối chiếu với DB đang phục vụ khớp **5 tài khoản, 1.008 đơn, 30 bàn và 22 migration**. Kiểm này xác minh dữ liệu đã phục hồi. Quyền DB sau phục hồi cần kiểm bằng cấu hình đích. Container thử được dừng khi kết thúc. Health HTTPS của POS trả OK và báo PostgreSQL kết nối. Chưa chuyển bản. [Sổ ca `RETEST-20261203-F51-VPS-FRESH-RESTORE`](SECURITY-LEDGER.csv)

### Nạp gói ứng viên vào VPS ngày 03/12/2026

Truyền gói 689.887.232 byte tới VPS qua TLS, xác minh vân tay khóa qua VNC, giới hạn IP nguồn và yêu cầu mã dùng một lần. Gói nhận trả HTTP `201`. SHA-256 của gói, source, manifest và các archive khớp ngay trên VPS. Đã đóng listener, gỡ rule firewall tạm và xóa khóa cùng mã truyền.

Bốn image từ snapshot `1ddbfd275c18` đã nạp vào Docker trên VPS. Archive API giữ OCI index, còn ba image lưu với `--platform linux/amd64` dùng digest của manifest theo kiến trúc. Đã tính lại digest từ nội dung archive và đối chiếu từng image ID trên VPS. API đang phục vụ vẫn là `40f7dfb4f384`, health báo PostgreSQL kết nối. PostgreSQL ghi nhận hai đơn tại bàn ở trạng thái `SERVING`, đều được mở trong 24 giờ trước và không có đơn nào được mở trong 6 giờ trước lần đo 03:26 +07. Lượt này chỉ nạp image và đọc dữ liệu tổng hợp. [Hồ sơ đối chiếu VPS](build-inventory/release-vps-staging-20261203.json) · [Sổ ca `RETEST-20261203-F51-VPS-STAGE-*`](SECURITY-LEDGER.csv)

Diễn tập thêm trên image PostgreSQL và Prisma `linux/amd64` của ứng viên với hai đơn `SERVING` giả, hai bàn `OCCUPIED`, một món `PRINTED` và một món `NEW`. Sau khi nâng từ 22 lên 27 migration, checksum của trạng thái đơn, bàn, món, giá, QR bàn và lịch sử chuyển bàn khớp. Revision QR bắt đầu ở 1 và không có quyền chuyển tiếp mới sinh từ lịch sử. Chạy lại migration giữ nguyên dữ liệu. Kết quả kiểm dữ liệu của đơn đang mở trong lab. Việc kiểm quyền phiên QR và luồng phục vụ của hai đơn thực tế cần thực hiện tại thời điểm chuyển bản. [Sổ ca `RETEST-20261203-F51-OPEN-ORDERS-MIGRATION`](SECURITY-LEDGER.csv)

### Diễn tập nâng cấp từ bản sao VPS ngày 03/12/2026

Kiểm cấu hình đang chạy qua VNC. API, PostgreSQL và Caddy dùng cùng bridge Docker hiện hành. PostgreSQL báo `ssl=off` và DSN của API chưa có tham số TLS. Khóa MFA và ngoại lệ mật khẩu có trong cấu hình API hiện hành. Khi chuyển bản cần bảo toàn hai cấu hình MFA đã được chủ hệ thống yêu cầu. [Sổ ca `RETEST-20261203-F51-VPS-RUNTIME-BASELINE`](SECURITY-LEDGER.csv)

Khôi phục role, owner và ACL của bản sao VPS vào PostgreSQL ứng viên dùng tmpfs và mạng Docker cô lập. Chạy Prisma maintenance qua TLS với mật khẩu và CA dành riêng cho diễn tập. Nâng từ 22 lên 27 migration, cấp lại role runtime và chạy lại migration thành công. Trước và sau đều có **5 tài khoản, 30 bàn, 1.008 đơn, 2 đơn đang phục vụ, 3.254 dòng món và 3 tài khoản nhận tiền**. Checksum toàn bộ đơn, bàn, dòng món và tài khoản nhận tiền khớp sau khi loại hai trường mới dự kiến. Role runtime ghi được hai bảng nghiệp vụ mới và không đọc được bảng migration. Job thoát `0`, tự dọn container và mạng thử. API và PostgreSQL đang phục vụ vẫn healthy. [Sổ ca `RETEST-20261203-F51-VPS-SHADOW-*`](SECURITY-LEDGER.csv)

Kiểm source snapshot thấy báo cáo giờ và lệnh `/errors` của Telegram vẫn gọi metrics API qua HTTP loopback. API ứng viên dùng HTTPS nội bộ. Cần xác minh hai đường gọi giám sát qua đúng CA và tên chứng chỉ của API trước khi chuyển bản. Tại thời điểm đọc metadata trên VPS, các dịch vụ bot và theo dõi Docker đang chạy. [Báo cáo giờ](../../../scripts/monitoring/hourly-report.sh#L56) · [Lệnh Telegram](../../../scripts/monitoring/telegram-command-bot.py#L324)

### Tương thích giám sát khi bật TLS nội bộ

Báo cáo giờ và lệnh `/errors` dùng chung helper chạy Node qua `docker compose exec -T` trong container API. Helper kết nối `127.0.0.1`, đọc CA từ cấu hình đã mount và xác minh tên chứng chỉ `api-server`. Báo cáo định kỳ đặt lại cửa sổ số liệu. Báo cáo theo yêu cầu và `/errors` chỉ đọc. Hai luồng báo rõ khi thiếu số liệu. [Helper metrics](../../../scripts/monitoring/read-api-metrics.sh)

Trên API ứng viên trong Docker lab, hai lần đọc giữ nguyên số đếm. Lần reset trả về số liệu trước đó và lần đọc tiếp theo thấy bộ đếm về 0. CA sai bị từ chối kể cả khi môi trường Node thử đặt biến tắt xác minh. Fixture HTTPS kiểm thêm hostname sai, CA thiếu, phản hồi chuyển hướng và thứ tự ưu tiên cổng. **35 ca Python monitoring** đạt, gồm hai ca mới về `/errors`. Typecheck, lint và Vitest toàn worktree đạt. Bản vá ba script đã đối chiếu với source snapshot ứng viên và chưa triển khai lên VPS. [Sổ ca `RETEST-20261203-F51-METRICS-*`](SECURITY-LEDGER.csv)

### Chuẩn bị cấu hình chuyển bản trên VPS

Áp bản vá metrics trong vùng chuẩn bị trên VPS sau khi khớp SHA-256. Kiểm cú pháp shell đạt. Cấu hình Compose ứng viên giữ khóa MFA và danh sách ngoại lệ hiện hành, dùng TLS cho cả DSN API và bảo trì, dùng volume mới cho PostgreSQL và giữ đúng domain. Chỉ Caddy công bố cổng 80/443.

ClamAV dành cho bản phát hành đã tải đúng digest. Scanner khởi động healthy bằng cấu hình Compose trong project thử riêng, không có cổng công khai. Một lần đo khi healthy ghi **954,5 MiB RAM**. Project thử được dọn. Kết quả này kiểm khởi động scanner và mức tài nguyên tại thời điểm đo.

Đã kiểm cấu hình bốn danh tính riêng cho bot, báo cáo ngày, báo cáo tuần và cảnh báo. Chỉ bot được cấp thông tin đăng nhập PostgreSQL. Worker build trên VPS từ source archive riêng bằng Dockerfile đường dẫn tuyệt đối, đăng ký revision `1ddbfd275c18`, và chạy kiểm tra offline ở UID 1000. Compose trỏ cả bốn worker tới image `2347d321a648`, với filesystem chỉ đọc và không công bố cổng. Lượt này chưa chạy các job nghiệp vụ với dữ liệu hoặc nhà cung cấp thật. Image API đang phục vụ lúc 07:00 +07 vẫn là `40f7dfb4f384` và healthy. [Hồ sơ image](build-inventory/release-vps-staging-20261203.json) · [Sổ ca `RETEST-20261203-F51-VPS-*`](SECURITY-LEDGER.csv)

Qua VNC lúc 07:03 +07, Compose gốc chọn đúng image hiện hành của PostgreSQL `f2f98726820d`, API `40f7dfb4f384` và Caddy `7a2f110ee548`. Hai volume được chọn khớp với mount của container đang phục vụ. Đây là bằng chứng cho đường quay lui trước khi bản ứng viên nhận giao dịch. Sau khi bản mới nhận dữ liệu ghi, cần giữ volume mới và đối soát chênh lệch trước khi chuyển lại volume cũ. [Sổ ca `RETEST-20261203-F51-VPS-ROLLBACK-RESOLVE`](SECURITY-LEDGER.csv)

### Kiểm kết nối của worker báo cáo trong lab

Worker build tại máy kiểm thử từ cùng snapshot `1ddbfd275c18` chạy với image API và PostgreSQL ứng viên trên `linux/amd64`. Bốn danh tính thử `bot`, `daily`, `weekly` và `alert` đều nhận phản hồi theo phạm vi của mình qua Unix socket khi container worker tắt mạng và filesystem chỉ đọc. Với role `fnb_bot_ro` và CA lab, worker `bot` đọc được một bàn thử qua libpq `verify-full`. Dữ liệu và bí mật đều là fixture. Còn cần kiểm các worker đang triển khai trên VPS trong lúc chuyển bản. [Sổ ca `RETEST-20261203-F51-WORKER-*`](SECURITY-LEDGER.csv)

### Diễn tập quay lui với image trước chuyển bản trên VPS

Trên VPS lúc 07:13 +07, đã đối chiếu ba image trong manifest backup với image đang phục vụ. Dùng PostgreSQL và API cũ khởi động stack tạm trong mạng Docker internal, không công bố cổng. Mật khẩu và khóa của stack tạm được tạo mới. Khôi phục dump ngày 03/12 với role, owner và ACL. API cũ trả health `200` và báo PostgreSQL kết nối. Kiểm DB trước và sau cùng kết quả **5 tài khoản, 1.008 đơn, 2 đơn `SERVING`, 30 bàn và 22 migration**. Caddy cũ chạy `validate` thành công trong container tắt mạng. Job thoát `0`. [Sổ ca `RETEST-20261203-F51-VPS-LEGACY-*`](SECURITY-LEDGER.csv)

Cấu hình xem trước được tạo trong vùng chuẩn bị và qua kiểm tra Docker Compose trên VPS. Chỉ Caddy gắn cổng 80/443 vào `127.0.0.1`, PostgreSQL dùng volume ứng viên, gửi thông báo Telegram của API bị tắt cho lượt xem trước. Lượt này kiểm cấu hình. Trong khung bảo trì, cần chụp bản sao cuối sau khi dừng ghi, kiểm ứng viên qua loopback, rồi mới công bố cổng. Phương án quay lại volume cũ áp dụng trước khi bản mới nhận giao dịch. [Sổ ca `RETEST-20261203-F51-VPS-CUTOVER-LOOPBACK-CONFIG`](SECURITY-LEDGER.csv)

### Kiểm lệnh chuyển POS sang chế độ xem trước

Đã đưa lệnh vận hành vào vùng chuẩn bị trên VPS qua VNC, đối chiếu SHA-256 và chạy `check` tại 07:25 +07. Kết quả xác nhận các image hiện hành khớp manifest backup, checksum bản sao hợp lệ, tệp env có quyền `0600`, Caddy xem trước bind loopback và PostgreSQL ứng viên dùng volume riêng. Lượt chạy kiểm tra giờ trả mã `2` trước 22h30, giữ nguyên image và thời điểm khởi động của ba container đang phục vụ. Health HTTPS vẫn báo PostgreSQL kết nối.

Fixture mô phỏng Docker kiểm các tình huống còn lại. Chế độ kiểm tra chỉ đọc cấu hình và metadata. Lỗi tạo dump sau khi vào giờ bảo trì gọi lại Compose gốc và xác nhận health cũ. Khi có marker công bố bản ứng viên, lệnh quay lui từ chối tự chuyển về volume cũ. Các nhánh dừng, phục hồi và mở bản xem trước chưa chạy trên POS công khai. [Hồ sơ file lệnh](build-inventory/release-vps-staging-20261203.json) · [Sổ ca `RETEST-20261203-F51-CUTOVER-PREVIEW-*`](SECURITY-LEDGER.csv)

### Kiểm lệnh mở bản mới cho người dùng

Lệnh mở bản mới kiểm lại checksum bản sao cuối, đối chiếu các bảng nghiệp vụ, image, volume, 27 migration và HTTPS qua loopback. Bốn danh tính worker được kiểm qua Unix socket bằng yêu cầu chỉ đọc. Worker bot có thêm bước đọc PostgreSQL bằng vai trò hạn chế. Lệnh ghi mốc trước khi khởi động Caddy công khai. Khi đã qua mốc, lỗi health hoặc lỗi khởi động cần xử lý trên volume ứng viên để bảo toàn giao dịch đến sau thời điểm mở cổng.

Fixture shell đạt 7/7 ca, gồm chế độ kiểm tra chỉ đọc, từ chối trước giờ, thiếu bản xem trước, lỗi worker trước khi mở cổng, lỗi khi mở cổng, từ chối chạy lặp sau mốc và đường mở bản thành công. Các lệnh Docker và yêu cầu HTTPS của lượt này được mô phỏng. Trạng thái F-51 cần kết quả chuyển bản và kiểm tra từ bên ngoài VPS.

Đã nạp lệnh qua VNC và so SHA-256 của gói và tệp lệnh trên VPS lúc 07:34 ngày 03/12. Chế độ `check` qua kiểm cấu hình cổng, volume và image. Chế độ `publish` trả mã `2` trước 22h30. Image và thời điểm khởi động của API, PostgreSQL và Caddy khớp trước và sau lượt kiểm. HTTPS công khai vẫn báo PostgreSQL kết nối. [Hồ sơ file lệnh](build-inventory/release-vps-staging-20261203.json) · [Sổ ca](SECURITY-LEDGER.csv)

### Đối chiếu HTTPS công khai và cấu hình log hiện hành

Ngày 03/12 lúc 07:15–07:18 +07, DNS A và IP peer HTTPS khớp IP VPS. Health trả `200` JSON qua HTTP/1.1 và HTTP/2 với chứng chỉ hợp lệ. `GET /internal/metrics` từ bên ngoài trả `200` HTML có checksum giống trang chủ trên cả hai giao thức. Caddy đang phục vụ là 2.11.9, API chạy Node 20.20.2 và NestJS 11.2.8, DB dùng PostgreSQL 16.16. Cấu hình reverse proxy thực tế dùng HTTP đến `api-server:3000`. Bằng chứng này mô tả đường truyền bình thường đã quan sát và hành vi fallback của bản cũ. Ca `ASVS-V4.2.1` còn cần bằng chứng phân biên thông điệp trên cấu hình đích. [Sổ ca `RETEST-20261203-INFRA-VPS-*`](SECURITY-LEDGER.csv)

Ba container dùng Docker log driver `json-file` với `max-size=10m` và `max-file=3`. `rsyslog` và `systemd-journald` đang chạy, có thư mục journal lưu bền. Ca `ASVS-V16.2.3` và `ASVS-V16.4.3` còn cần danh mục log đã duyệt kèm quyền đọc, thời hạn lưu và bằng chứng nơi thu tách biệt. [Sổ ca `RETEST-20261203-OPS-VPS-LOCAL-LOG-DRIVERS`](SECURITY-LEDGER.csv)

### Hồi quy toàn worktree ngày 03/12/2026

`pnpm -r typecheck`, `pnpm -r lint` và `pnpm -r test` đạt. Vitest chạy 105 ca shared, 606 ca API và 656 ca Web. Lượt Vitest trước đó chạy cùng Playwright có 23 ca Web lỗi, chủ yếu timeout. Lượt chạy lại tách riêng đã đạt cả 656 ca Web. [Sổ ca `RETEST-REGRESSION-VITEST-20261203`](SECURITY-LEDGER.csv)

Lượt Playwright mock chạy đồng thời trước đó có 160 ca đạt, 158 ca lỗi và 7 ca bỏ qua. Log ghi 91 ca timeout, 31 lỗi điều hướng giao thức và 36 ca mất page hoặc browser context theo nhóm lỗi đầu tiên.

Lượt chạy lại với một worker kết thúc mã thoát `0` sau 56,6 phút. **317 ca đạt, 8 ca bỏ qua, 0 lỗi, 0 flaky.** Trong 158 ca lỗi ở lượt trước, 157 ca đạt ở lần chạy lại. Ca còn lại thuộc hành vi chỉ dành cho điện thoại nên được bỏ qua trên WebKit tablet. Chromium và WebKit dùng Vite, API và Socket ở lớp mock. [Sổ ca `RETEST-20261203-MOCK-*`](SECURITY-LEDGER.csv)

| Cấu hình | Đạt | Không đạt | Bỏ qua |
|---|---:|---:|---:|
| Chromium desktop | 136 | 0 | 1 |
| WebKit mobile | 59 | 0 | 5 |
| WebKit tablet | 61 | 0 | 1 |
| WebKit desktop | 61 | 0 | 1 |

Playwright `e2e:real` đạt **1/1 kịch bản** với API `8c67193c2c27` và Caddy `2418d4c8a32c` cùng snapshot `1ddbfd275c18`. PostgreSQL mới có 30 bàn giả và 0 đơn trước ca. API và DB giữ cổng trong mạng Docker nội bộ. Health HTTPS được xác minh bằng chứng chỉ lab. Chromium dùng chế độ chấp nhận chứng chỉ tự ký giới hạn ở địa chỉ loopback. Chromium xác minh đăng nhập TOTP, sự kiện Socket.io của nhân viên, đồng bộ lại sau mất mạng, giao diện QR và các kết quả `403` khi thiếu quyền, `409` khi revision cũ. Kiểm cấu hình in dùng hai tab và hai hồ sơ browser. PostgreSQL xác nhận checksum cấu hình trước và sau ca khớp khi loại trường `updatedAt`. Ngoại lệ mật khẩu cho tài khoản thu ngân và AdminView trong lượt này chỉ áp dụng cho fixture. [Kịch bản Playwright](../../../apps/web-app/e2e/store-settings-global-real.spec.ts) · [Sổ ca `RETEST-20261203-REAL-*`](SECURITY-LEDGER.csv)

### Kiểm kê route sau khắc phục

Đối chiếu decorator HTTP trên mã ngoài test ghi nhận 140 method/route trong 23 controller, tăng sáu so với đợt gốc. Các route bổ sung có bằng chứng trên lab ở nhóm sau. [Sổ ca](SECURITY-LEDGER.csv)

| Route bổ sung | Nhóm ca trong sổ |
|---|---|
| `GET /internal/biz/void-alerts` | `RETEST-F31-WORKER-*`, `RETEST-F31-SQL-*` |
| `GET /api/v1/employees/export` | `RETEST-F35-EXPORT-*` |
| `POST /api/v1/auth/session/activity` | `RETEST-F28-ACTIVITY-*` |
| `POST /api/v1/profile/session/revoke` | `RETEST-F40-*` |
| `POST /api/v1/pos/orders/:id/cash-drawer` | `RETEST-F49-CASH-*`, `RETEST-F49-SESSION-BINDING` |
| `POST /api/v1/pos/print/cash-drawer` | `RETEST-F49-MANUAL-*` |

### Phụ thuộc WebSocket

`pnpm audit --prod` tìm thấy `ws` 8.21.3 qua `socket.io-adapter` và `engine.io-client`. Override dòng 8 lên 8.23.1. `pnpm audit` và `pnpm audit --prod` đều trả 0 advisory trên lockfile đã kiểm. Image API `f03c70aacddb` chỉ có `ws` 8.23.1. Hai ca `RETEST-PASSWORD-UI-*` xác nhận Chromium và WebKit nhận khung Socket.io sau thay đổi. [Sổ ca `RETEST-SCA-WS-20261202`](SECURITY-LEDGER.csv) · [GHSA-37g9-w4hg-h9qr](https://github.com/websockets/ws/security/advisories/GHSA-37g9-w4hg-h9qr)

### Kiểm chứng lại bốn advisory của công cụ build

| Dependency | Bản cũ → bản đã kiểm | Cách cập nhật |
|---|---|---|
| `deepmerge-ts` | 7.1.5 → 8.0.2 | Override chỉ dưới `@prisma/config@6.19.3`. |
| `effect` | 3.21.0 → 3.22.5 | Override chỉ dưới `@prisma/config@6.19.3`. |
| `minimatch` | 10.2.6 → 11.0.9 | Nâng ESLint lên 10.16.0, TypeScript ESLint lên 8.74.0. |
| `esbuild` | 0.27.7 → 0.28.2 | Nâng tsx lên 4.23.15. Vite 8 đang dùng chấp nhận dòng 0.28. |

`pnpm audit` giảm từ 4 advisory xuống 0. `pnpm audit --prod` cũng trả 0 trên lockfile đã kiểm. Typecheck và lint đạt. Vitest đạt 1.296/1.296. Playwright Chromium chọn lọc đạt 35, bỏ qua 1 theo điều kiện của spec. API `9a4f3297e743` và Caddy `e63a8833b63c` (Linux/arm64) build từ lockfile cố định. Prisma validate, generate, migrate và seed đều đạt. DB mới có đủ 22 migration và `migrate status` báo đã cập nhật. Tách bếp lặp hai lần cho 1 rồi 0 phiếu. Hai lần checkout đồng thời trả `201` và `409`. DB có đúng một đơn `PAID`, một audit, số tiền khớp và bàn về `AVAILABLE`. [Sổ kiểm chứng](SECURITY-LEDGER.csv)

### Gói Alpine trong API, Caddy và PostgreSQL

Lượt so khớp đầu với Alpine SecDB chỉ ra tám cặp image và gói cần cập nhật. Bước nâng APK hiện nằm trong Dockerfile. PostgreSQL giữ phiên bản 16.16, volume cũ và cấu hình mạng nội bộ. Xem danh sách gói cài và phiên bản ghi nhận trong [đối chiếu Alpine SecDB](build-inventory/alpine-secdb-crosscheck-20261202.json).

| Image sau bản vá (Linux/arm64) | Gói đã kiểm chứng | Kết quả |
|---|---|---|
| API `3335c7e3cbd0` | BusyBox 1.37.0-r32, zlib 1.4-r0 | 2/2 cặp đạt. [APK API](build-inventory/fnb-native-20261202-api.apk.txt) |
| Caddy `29cd64338ea6` | BusyBox 1.37.0-r32, OpenSSL 3.5.10-r0, zlib 1.4-r0 | 3/3 cặp đạt. [APK Caddy](build-inventory/fnb-native-20261202-caddy.apk.txt) |
| PostgreSQL `9851189c6b99` | BusyBox 1.37.0-r32, OpenSSL 3.5.10-r0, libxml2 2.13.9-r5 | 3/3 cặp đạt. [APK PostgreSQL](build-inventory/fnb-native-20261202-postgres.apk.txt) |

Đã diễn tập khôi phục dump có một đơn thanh toán tiền mặt từ lab trước bản vá vào container PostgreSQL mới. Số bản ghi nguồn và đích khớp ở 4 tài khoản giả, 30 bàn, 22 migration, 1 đơn và 4 audit. Đơn vẫn `PAID`, bàn `AVAILABLE` và có đúng một audit thanh toán. Prisma báo schema đã cập nhật. Caddy validate và health HTTPS đạt. API đọc lại được đơn đã thanh toán và đúng số tiền sau khôi phục.

Phép so phiên bản chỉ bao phủ các bản sửa được ghi trong Alpine SecDB. Node 24.23.0 báo OpenSSL đi kèm là 3.5.9 và zlib đi kèm là 1.3.2.1-motley-9f9f52c. Việc nâng gói APK không đổi hai phiên bản đó. Đánh giá khả năng áp dụng cần đối chiếu advisory và bản phát hành của Node. [Alpine SecDB](https://git-old.alpinelinux.org/alpine-secdb/) · [Node 24.23.0](https://nodejs.org/en/blog/release/v24.23.0) · [OpenSSL 3.5](https://www.openssl-library.org/news/openssl-3.5-notes/)

#### Thư viện đóng gói trong Node.js của API AMD64

Kiểm trực tiếp image API AMD64 `8c67193c2c27` với mạng tắt. Node `24.23.0` tích hợp OpenSSL `3.5.9`, zlib `1.3.2.1-motley-9f9f52c`, Brotli `1.2.1` và nghttp2 `1.71.0`. `process.config` đánh dấu cả bốn là thư viện tích hợp. `ldd` cũng cho thấy binary chỉ liên kết động tới các thư viện hệ thống nền. Bản API dùng bản Node LTS 24 mới nhất đã công bố tại thời điểm kiểm tra, sau bản phát hành bảo mật `24.22.3` tháng 11. [Hồ sơ runtime](build-inventory/fnb-amd64-node-runtime-20261203.json) · [Chỉ mục phát hành Node.js](https://nodejs.org/dist/index.json) · [Node.js 24.22.3](https://nodejs.org/en/blog/release/v24.22.3)

OpenSSL phát hành `3.5.10` ngày 01/12 và xếp mức cao nhất của bản cập nhật là Low. Image API tắt QUIC trong cấu hình build Node. Hai luồng mật mã ứng dụng đã rà là TOTP và Web Push dùng AES-GCM. Đối với zlib, hồ sơ CVE-2026-4738 nêu phần `infback9` trong bản GDAL, còn danh sách nguồn build zlib của tag Node 24.23.0 chưa cho thấy thành phần đó. Đây là đối chiếu phạm vi theo phiên bản, cấu hình build và mã nguồn. Cần tiếp tục theo dõi đánh giá của Node về OpenSSL tích hợp; thông báo bản bảo mật Node ngày 09/12 chưa công bố nội dung bản vá tại thời điểm kiểm. [OpenSSL 3.5.10](https://openssl-library.org/news/openssl-3.5-notes/index.html) · [Hồ sơ CVE](https://cveawg.mitre.org/api/cve/CVE-2026-4738) · [Danh sách nguồn build zlib của Node](https://raw.githubusercontent.com/nodejs/node/v24.23.0/deps/zlib/zlib.gyp) · [Thông báo của Node.js](https://nodejs.org/en/blog/vulnerability/december-2026-security-releases)

## Bằng chứng bổ sung cho TLS, bản dựng và nhật ký

### Xác minh TLS cho luồng gửi ra ngoài

Chạy mã hiện tại của `WebPushService`, bot Telegram và bot Gemini với dữ liệu giả. Mỗi client giữ hostname từ URL do ứng dụng tạo. Harness chỉ chuyển socket TCP vào địa chỉ loopback, dùng CA lab và bật xác minh chứng chỉ. Web Push dùng `fetch` của Undici 8.12.4 với dispatcher fixture. Bot dùng HTTPS của Python với opener fixture.

| Chứng chỉ của peer | Web Push | Bot Telegram | Bot Gemini |
|---|---|---|---|
| CA lab, hostname đúng | 1 POST, báo giao thành công | 1 POST, nhận JSON fixture | 1 POST, nhận JSON fixture |
| Tự ký, hostname đúng | 0 POST, `DEPTH_ZERO_SELF_SIGNED_CERT` | 0 POST, OpenSSL 18 | 0 POST, OpenSSL 18 |
| CA lab, hostname sai | 0 POST, `ERR_TLS_CERT_ALTNAME_INVALID` | 0 POST, OpenSSL 62 | 0 POST, OpenSSL 62 |

Ba nhóm TLS mới ghi ở dòng `RETEST-TLS-*`. Kết hợp với [các ca TTS, Telegram alert và Gemini Web POS](SECURITY-REPORT.md#kiểm-chứng-tls-outbound), lab đã đo sáu luồng. `ASVS-V12.3.2` còn thiếu xác minh cấu hình trust, proxy và đích outbound thực tế, cùng kiểm chứng TLS của AWS CLI nếu VPS dùng R2. Bằng chứng này chưa đo giao Web Push đến thiết bị hoặc chính sách chia sẻ dữ liệu của hai nhà cung cấp.

### Danh mục thành phần của bản dựng

Tạo CycloneDX 1.7 bằng `pnpm 12.18.0`, chế độ `--lockfile-only --prod --split`. SHA-256 của lockfile là `1f0b0e825e8939371a9855bd7455a745fba84770450b3e2ed1327fd1802cff00`. Đối chiếu mọi cạnh dependency có component tương ứng trong từng file.

| Danh mục | Số thành phần |
|---|---:|
| [API Server](build-inventory/fnb-api-server.cdx.json) | 143 |
| [Web App](build-inventory/fnb-web-app.cdx.json) | 104 |
| [Shared](build-inventory/fnb-shared.cdx.json) | 1 |

Lấy danh sách gói OS bằng `apk info -v` trong container tạm với mạng tắt. Các image dưới đây của lab dùng `linux/arm64`.

| Image lab | Image ID | Alpine · Gói APK |
|---|---|---:|
| [API đã sửa F-52](build-inventory/fnb-defense-retest-api.apk.txt) | `sha256:c2ec860b0a5478ea97d0db6f19206f19556a42947175810013cae9df789ad905` | 3.23.4 · 19 |
| [Caddy + frontend](build-inventory/fnb-defense-retest-caddy.apk.txt) | `sha256:87df68c3abe05f8a9a2eff3d01d2b243960ab56fec2737fab8c7c5f8cf5537e6` | 3.24.4 · 32 |
| [PostgreSQL](build-inventory/postgres.apk.txt) | `sha256:f2f98726820d0342055351c6e9d36e705f5bfffb3dd53ff556325114b08afb6d` | 3.24.4 · 45 |

SBOM từ lockfile ghi phụ thuộc production đã khai báo. Danh sách APK ghi các gói có trong image lab. Để đóng `ASVS-V15.2.1`, cần liên kết danh mục với bản đang chạy trên VPS, ghi thời hạn vá đã duyệt cho từng mức độ và người duyệt ngoại lệ. Ngày bản vá đi vào build là bằng chứng để đối chiếu thời hạn.

#### Gói APK trong các image AMD64 phát hành

Ngày 03/12 lúc 14h31, đọc cơ sở dữ liệu APK từ filesystem của container tạm chưa khởi động. Đã kiểm SHA-256 descriptor và config từ archive, đối chiếu với hồ sơ image đã nạp lên VPS, rồi so phiên bản bằng `apk version -t` với Alpine SecDB 3.24. Danh mục lưu thời điểm build, toàn bộ tên và phiên bản APK, digest từng image, SHA-256 của các feed và kết quả ghép theo gói nguồn. [Danh mục AMD64](build-inventory/fnb-amd64-release-apk-20261203.json) · [Alpine SecDB 3.24](https://secdb.alpinelinux.org/v3.24/)

| Image | Gói APK | Kết quả đối chiếu phiên bản |
|---|---:|---|
| API `8c67193c2c27` | 20 | Không ghi nhận phiên bản thấp hơn mốc vá trong các mục SecDB đã so. |
| PostgreSQL `5e476fb5f743` | 45 | Không ghi nhận phiên bản thấp hơn mốc vá trong các mục SecDB đã so. |
| Bảo trì `b9f8d369077f` | 20 | Không ghi nhận phiên bản thấp hơn mốc vá trong các mục SecDB đã so. |
| Caddy có F-53 `fcd6dc498c42` | 32 | Không ghi nhận phiên bản thấp hơn mốc vá trong các mục SecDB đã so. |
| ClamAV `55e069d518bf` | 39 | BusyBox `1.37.0-r31` và OpenSSL `3.5.9-r1` thấp hơn các mốc vá trong feed đã kiểm. |
| Worker build trong lab `895b5ad75d38` | 41 | BusyBox, OpenSSL và zlib có phiên bản thấp hơn các mốc vá. Image worker được build trên VPS có digest `2347d321a648` và cần danh mục riêng. |

Các kết quả này xác định phiên bản gói ở lớp hệ điều hành và mốc vá được công bố. Mức ảnh hưởng từng luồng POS, thư viện nhúng và trạng thái image đang phục vụ cần bằng chứng riêng. Với worker, lấy danh mục từ đúng digest trên VPS trước khi kết luận phiên bản đang triển khai.

Bản vá lab `61b0cc614ee5` dùng image ClamAV đã ghim và năm gói có chữ ký Alpine. Build chạy tắt mạng. Image sau vá dùng BusyBox `1.37.0-r32` và OpenSSL `3.5.10-r0`. Scanner khởi động với cấu hình `clamd` của repo, Unix socket phản hồi, tệp lành trả mã `0` và tệp chứa dấu kiểm thử tổng hợp trả mã `1`. Mức RAM tại thời điểm đo là 963,3 MiB. Lượt này chưa đo tải thật và vận hành trên VPS. Lịch production đang tham chiếu image scanner `55e069d518bf`. [Hồ sơ build và kết quả ca lab](build-inventory/fnb-amd64-release-apk-20261203.json)

Lượt riêng lúc 14h37 chạy FreshClam bằng UID/GID `100:101` và cấu hình repo trên container lab AMD64 có mạng ra ngoài. Bộ chữ ký hằng ngày cập nhật từ `28196` lên `28200`, hai bộ còn lại đã cập nhật. FreshClam thoát `0`, `sigtool` xác minh cả ba bộ chữ ký sau cập nhật. Lượt kiểm chạy trước khi mở clamd, nên thông báo gửi tới Unix socket báo chưa có dịch vụ nhận. [Hồ sơ bằng chứng](build-inventory/fnb-amd64-release-apk-20261203.json) · [Tài liệu cập nhật chữ ký ClamAV](https://docs.clamav.net/manual/Usage/SignatureManagement.html)

Lượt lúc 14h39 khởi động clamd và xác nhận bộ chữ ký `28196` qua lệnh `VERSION` trên Unix socket. FreshClam tải bản mới và thông báo thành công cho cùng tiến trình. Nhật ký ghi reload hoàn tất với 3.628.218 chữ ký. Một client lab không có mạng đọc được phiên bản `28200` qua socket và `PING` vẫn đạt sau reload. Còn cần xác minh luồng cập nhật và reload trên VPS nếu phát hành bản vá scanner. [Hồ sơ kết quả reload](build-inventory/fnb-amd64-release-apk-20261203.json)

### Đích log đã xác định từ repo

| Đích | Bằng chứng hiện có | Phần cần từ môi trường thực |
|---|---|---|
| Caddy | `caddy adapt` trên image lab cho thấy logger mặc định dùng filter, xóa URI và request headers. Không có khai báo access log trên HTTP server trong cấu hình đã adapt. | Cấu hình hiệu lực, log phụ nếu có và quyền đọc trên VPS. |
| stdout/stderr API, Caddy, PostgreSQL | Compose đặt `json-file`, `10m`, `3` file mỗi container. | Thời hạn và quyền đọc theo thiết lập thực, cùng đích chuyển log nếu được cấu hình. |
| Bảng `audit_logs` | Mã ghi danh tính, IP, nhãn thiết bị và metadata đã lọc. Ca thanh toán lab trước đó có đúng một dòng audit. | Quyền đọc và thời hạn lưu audit đã được duyệt. |
| Telegram và systemd | Ứng dụng có alert Telegram. Script vận hành định nghĩa các unit báo cáo, health probe và bot. | Nhóm được nhận dữ liệu, danh sách trường được phép gửi, thời hạn lưu và dịch vụ thu log tách khỏi API nếu có. |

Các mục `ASVS-V16.2.3` và `ASVS-V16.4.3` còn chờ bằng chứng triển khai. Để đối chiếu đường chuyển log, cần một request ID mẫu đã che dữ liệu, thấy ở cả nơi phát và nơi thu, cùng tên đích, quyền đọc/ghi và thời hạn lưu.

### Cấu hình tích hợp và nhật ký quan sát qua VNC ngày 03/12/2026

| Mục | Quan sát trên VPS | Phần còn cần xác minh |
|---|---|---|
| Sao lưu ngoài VPS | Kiểm tra trạng thái năm biến R2 trong `.env` của bản hiện hành và ứng viên cho kết quả 0/5. Không tìm thấy service backup trong cấu hình Compose hoặc dòng backup tương ứng trong các tệp cron hệ thống đã kiểm. Timer backup duy nhất tìm được theo tên là `dpkg-db-backup.timer` của hệ điều hành. | Cấu hình snapshot hoặc job ngoài VPS, đích lưu, retention và restore từ chính đích đó. |
| Tích hợp đang cấu hình | API hiện hành và ứng viên có cấu hình Telegram và Gemini. Tệp môi trường của hai bot có cấu hình tương ứng. Phép kiểm chỉ hiển thị tên biến có giá trị và kiểm sự hiện diện của các biến proxy/CA đã liệt kê. | Chủ sở hữu dữ liệu xác nhận nhóm nhận, nhóm trường cho phép gửi và thời hạn lưu của các dịch vụ đang dùng. |
| TLS outbound | Node trong container API hiện hành bắt tay với `api.telegram.org`, `generativelanguage.googleapis.com`, `translate.googleapis.com` và `updates.push.services.mozilla.com`. Bốn kết nối đều `authorized` qua TLS 1.3. Phép kiểm không gửi request HTTP hay nội dung ứng dụng tới các dịch vụ này. | Xác minh luồng của từng worker đang triển khai qua cấu hình đích và các nhà cung cấp khác đang dùng. |
| Đích log | Docker dùng `json-file`. Journald đặt `ForwardToSyslog=yes`, rsyslog hoạt động. Không quan sát quy tắc chuyển ra ngoài ở các tệp rsyslog đã đọc hay dịch vụ nhận diện theo danh sách đã kiểm. | Đích thu ngoài máy chủ nếu có, quyền đọc/ghi, retention và bằng chứng đối chiếu cùng request ID. |

Timer chuyển bản được kiểm trực tiếp qua `systemctl` trong cùng lượt và ở trạng thái `active/waiting`. Service tương ứng chưa chạy. HTTP health công khai trả `200`, PostgreSQL báo `connected`. [Sổ ca kiểm chứng](SECURITY-LEDGER.csv) · [Hồ sơ chuyển bản](build-inventory/f53-vps-staging-20261203.json)

### Ma trận dữ liệu và kiểm soát đã quan sát

Đối chiếu ASVS 5.0.0 V14.1.1, V14.1.2 và V14.2.4 trên toàn bộ bảy nhóm nghiệp vụ dưới đây theo mã hiện có. Cột cuối ghi nội dung cần chủ dữ liệu phê duyệt hoặc cần bằng chứng cấu hình đang chạy. Chính sách do chủ dữ liệu duyệt là căn cứ để kiểm mức bảo vệ, toàn vẹn, thời hạn lưu, nhật ký và quyền truy cập. [OWASP ASVS 5.0.0 · V14](https://raw.githubusercontent.com/OWASP/ASVS/v5.0.0/5.0/OWASP_Application_Security_Verification_Standard_5.0.0_en.pdf#page=84)

| Nhóm dữ liệu | Kiểm soát đã quan sát | Quyết định và bằng chứng còn thiếu |
|---|---|---|
| Thông tin xác thực và phiên | Mật khẩu được băm bằng scrypt. TOTP lưu dạng AES-256-GCM và gắn bản mã với tài khoản qua dữ liệu xác thực bổ sung. Cookie refresh dùng `HttpOnly` và `SameSite=Strict`. Audit phiên đã có kiểm thử che SID. [Băm mật khẩu](../../../apps/api-server/src/common/security/password-hash.ts) · [TOTP](../../../apps/api-server/src/modules/iam/helpers/iam-totp.ts) · [Cookie](../../../apps/api-server/src/modules/iam/refresh-cookie.util.ts) | Người giữ khóa, quy trình xoay và phục hồi khóa, thời hạn lưu dữ liệu phiên đã kết thúc, và bằng chứng quyền truy cập khóa trên host. |
| Hồ sơ định danh nhân viên và ngân hàng trả lương | Danh sách và export chọn trường, bỏ CCCD và tài khoản ngân hàng. Chi tiết đầy đủ yêu cầu Super Admin hoặc `employees.update` cùng quyền xem. Audit thay đổi che số CCCD và số tài khoản. Các cột dữ liệu nghiệp vụ nằm trong bảng `employees`. [Schema](../../../apps/api-server/prisma/schema.prisma#L29) · [Quyền đọc và xuất](../../../apps/api-server/src/modules/hr-schedule/employees.controller.ts#L29) · [Che định danh](../../../apps/api-server/src/modules/hr-schedule/employees.service.ts#L315) | Vai trò được đọc chi tiết, mã hóa lúc lưu, chu kỳ xóa lưu trữ khi nhân viên nghỉ và cách thu hồi hoặc kiểm soát bản export đã tải xuống. |
| Tiền lương, báo cáo lợi nhuận và tiền két | Payroll có quyền riêng cho xem, sửa và cấu hình. API kế toán xác định phạm vi quyền theo nghiệp vụ. Blind Mode ẩn tiền két lý thuyết trong REST và công cụ AI của tài khoản thiếu quyền. [Payroll](../../../apps/api-server/src/modules/hr-schedule/payroll.controller.ts#L24) · [Blind Mode trong lab](#blind-mode-khi-hỏi-ai-về-két) | Quyền truy cập và xuất kết quả theo từng vai trò, mã hóa bản lưu và export, chính sách đưa số liệu vào báo cáo hoặc gửi qua bot. |
| Đơn hàng, hóa đơn, tài khoản nhận VietQR | Đơn và tài khoản nhận liên kết ở PostgreSQL. Cấu hình tài khoản nhận tách quyền `view`, `create`, `update`, `delete`. Lab có kiểm nhất quán tiền và gắn tài khoản với phiếu tạm tính khi tách thanh toán. [Schema](../../../apps/api-server/prisma/schema.prisma#L167) · [Quyền quản lý VietQR](../../../apps/api-server/src/modules/payment-qr/payment-qr.controller.ts#L33) · [Kết quả F-32](SECURITY-REPORT.md#f-32) | Thời hạn giữ hóa đơn, danh sách trường được xuất hoặc in, quyền xem số tài khoản, người được phép sửa và chính sách bảo vệ bản sao lưu. |
| Phiên QR, giỏ khách và đăng ký Web Push | QR dùng phạm vi bàn hoặc phiên mang về. Lab đã kiểm chuyển bàn, xoay mã và ngăn chéo phạm vi. Thông tin đăng ký Push liên kết SID, và Firefox lab đã xác nhận dọn thông báo đã hiện khi đổi tài khoản. [Kết quả xoay QR](SECURITY-REPORT.md#f-15) · [F-53](#kiểm-chứng-bản-sửa-f-53) · [Schema Push](../../../apps/api-server/prisma/schema.prisma#L443) | Thời hạn lưu dữ liệu khách và bản ghi đăng ký hết hiệu lực, quyền xem trên thiết bị quầy và chính sách cho thông báo đã giao vào lịch sử hệ điều hành. |
| Audit ứng dụng và nhật ký vận hành | Audit giữ định danh thao tác và metadata đã lọc. Quyền đọc theo nhóm, trường IP và thiết bị được cấp riêng. VPS quan sát thấy Docker `json-file` và journald chuyển tới syslog cục bộ. [Audit service](../../../apps/api-server/src/common/audit/audit-log.service.ts#L45) · [Ranh giới đọc](../../../apps/api-server/src/common/audit/audit-log.controller.ts#L45) · [VPS](#cấu-hình-tích-hợp-và-nhật-ký-quan-sát-qua-vnc-ngày-03122026) | Thời hạn lưu theo đích, quyền tìm và xuất, khả năng phát hiện sửa log, đích thu tách biệt và mẫu tương quan đã che dữ liệu. |
| Bản sao lưu và dữ liệu gửi nhà cung cấp | Lab đã kiểm SHA-256 và diễn tập restore. VPS có bằng chứng backup cục bộ. Gemini và Telegram có bộ kiểm thử đối chiếu dữ liệu ở ranh provider, gồm lớp stub và phép kiểm TLS. [Sao lưu và khôi phục trên VPS](#diễn-tập-quay-lui-với-image-trước-chuyển-bản-trên-vps) · [TLS outbound](#xác-minh-tls-cho-luồng-gửi-ra-ngoài) | Đích lưu bền vững, mã hóa khi lưu, quyền phục hồi, thời hạn giữ và xóa, bên nhận được phép cùng danh mục trường và thời hạn giữ tại nhà cung cấp. |

## Kiểm chứng lại sáu phát hiện Cloudflare ngày 03/12/2026

Bản kiểm chứng dùng worktree hiện tại tại HEAD `77b7e27` cùng các thay đổi cục bộ. PostgreSQL 16 mới áp dụng đủ 27 migration, chạy qua Unix socket riêng và dùng dữ liệu giả. Kết nối Socket.IO lab chỉ lắng nghe loopback. Vitest kiểm thêm nhánh MFA và ngoại lệ đăng nhập bằng mật khẩu của nhân viên.

| Mục | Nguyên nhân và bản sửa | Kết quả sau sửa |
|---|---|---|
| Kết ca trùng kỳ | Trước đó phép tính dùng khoảng giờ trong khi kiểm trùng dùng tên ca. Service khóa giao dịch theo cặp thời điểm đầu và cuối, rồi đối chiếu các bản ghi cũ theo cùng cách tính. Mỗi két chốt một lần cho đúng kỳ, kể cả khi tên ca khác nhau. | PostgreSQL ghi một bản khi hai thu ngân chốt đồng thời cùng khoảng. Yêu cầu còn lại trả `409 CASHFLOW_ALREADY_SETTLED`. Ca cả ngày vẫn chốt riêng với ca tối. |
| Realtime khi tự đổi mật khẩu | SID trong DB đã đổi nhưng socket của SID cũ chưa được đóng. Sau khi ghi thành công, gateway ngắt các socket thuộc SID cũ và dọn trạng thái theo dõi của SID đó. | IAM ghi SID mới, socket cũ rời room và token mới kết nối vào room đúng quyền trên Socket.IO lab. |
| Duyệt điều chỉnh hóa đơn đã hủy | Giao dịch duyệt đọc trạng thái nhưng thiếu điều kiện `PAID`. Bản sửa kiểm trạng thái dưới khóa dòng và xóa đề xuất chờ ngay trong giao dịch hủy. | PostgreSQL giữ nguyên các trường thanh toán của hóa đơn `VOIDED`, đề xuất chờ đã được xóa và quyết định đến sau trả `409`. |
| Duyệt đúng phiên bản đề xuất | Quyết định trước đó áp vào đề xuất hiện tại theo ID hóa đơn. UI nay gửi `reviewVersion` của đề xuất đã hiển thị và API đối chiếu dưới khóa dòng. | Đề xuất đã thay đổi trả `409 INVOICE_PAYMENT_EDIT_STALE` và giữ nguyên bản đang chờ duyệt. UI tải lại danh sách. Đề xuất cũ trong DB vẫn duyệt được với phiên bản ổn định do server tạo. |
| Phản hồi hồ sơ qua mốc đổi phiên | Kết quả thành công đến trễ trước đây có thể cập nhật cache chung hoặc auth store. HTTP client kiểm lại phiên khi nhận kết quả, và mutation hồ sơ kiểm tiếp trước khi ghi state. | Kiểm thử web với hai tài khoản giả xác nhận cache, danh tính và token của tài khoản mới được giữ đúng khi kết quả từ phiên trước đến trễ. |
| Hạn mức VietQR | Service từng xoay theo số tiền đã thu. Khi chọn tài khoản mới, service nay cộng khoản sắp thu bằng Decimal và đối chiếu đủ hạn mức ngày, tháng, năm. | PostgreSQL và Vitest xác nhận chọn được khi vừa bằng hạn mức, xoay khi vượt và dùng tài khoản ưu tiên cao nhất kèm cảnh báo khi tất cả đều vượt. |

Vitest đạt 1.388 ca trên 192 tệp. Typecheck, lint và build của monorepo đều đạt. PostgreSQL lab và Socket.IO có thêm 5 ca đạt. Trong 18 ca Playwright mock, 16 ca Chromium đạt lần đầu, ca giữ bản nháp cài đặt đạt khi thử lại và khi chạy riêng với retry bằng 0, ca dành cho điện thoại đạt trên WebKit Mobile.

Các bản kết ca đã lưu được giữ nguyên để bảo toàn lịch sử. Kiểm chứng phản hồi hồ sơ ở lượt này bao phủ lớp ứng dụng web. Kết quả đối chiếu cookie trình duyệt nằm ở mục kế tiếp.

Khi đưa bản này lên VPS, triển khai API và web cùng lượt do endpoint duyệt yêu cầu `reviewVersion`. Người đang mở màn hình hóa đơn cần tải lại để nhận giao diện mới. Lượt này chỉ thực hiện trên worktree và lab.

## Cookie phiên khi đổi tài khoản và phản hồi về trễ

Các phản hồi đăng nhập, làm mới phiên và đổi mật khẩu có thể ghi vào cùng cookie refresh. Đăng xuất và tự thu hồi phiên có thể xóa cookie này. Trình duyệt áp dụng `Set-Cookie` ở lớp HTTP, trước việc ứng dụng kiểm tra danh tính gắn với phản hồi.

Web app dùng một Web Lock chung giữa các tab cùng origin để giữ thứ tự thao tác đổi cookie và cập nhật trạng thái phiên. Tab cũ kiểm lại dấu hiệu phiên trước khi gửi thao tác đang chờ. Dấu hiệu này dùng để đồng bộ giao diện, còn JWT và phiên máy chủ vẫn quyết định quyền truy cập. Luồng đổi mật khẩu có thể tự làm mới access token trong thời gian giữ khóa.

Playwright dùng hai tài khoản giả và một máy chủ HTTP loopback trả `Set-Cookie` thật. Chromium Desktop và WebKit Mobile kiểm sáu tình huống gồm làm mới phiên, đổi mật khẩu, đăng xuất, tự thu hồi phiên, đăng nhập chồng nhau và làm mới phiên quá thời hạn. Ca đổi mật khẩu đi qua nhánh `401` do access token hết hạn rồi làm mới và thử lại. Kiểm tra gồm cookie `HttpOnly` của tài khoản mới, việc bỏ thao tác đăng xuất từ tab cũ và danh tính khôi phục sau khi tải lại trang. Bộ kiểm IAM còn kiểm các thuộc tính `Secure`, `HttpOnly`, `SameSite=Strict` và `Path=/` của `__Host-refreshToken` trong cấu hình production. [Ca Playwright cookie](../../../apps/web-app/e2e/account-preferences-session-cookie.spec.ts) · [Hợp đồng cookie production](../../../apps/api-server/src/modules/iam/__tests__/iam-rbac.spec.ts#L755)

Lượt hồi quy cuối đạt 34 ca Playwright, gồm 12 ca cookie. Bốn ca được bỏ qua theo điều kiện nền tảng của suite. Cả 12 ca cookie cũng đạt khi chạy riêng với hai worker và tắt retry. Vitest đạt 1.388 ca. Typecheck, lint, build và `git diff --check` đều đạt.

Phạm vi bảo vệ giữa các tab được kiểm chứng trên cùng origin, có Web Locks và cho phép lưu dấu hiệu phiên trong trình duyệt. Khi phát hành, tải lại các tab POS đang mở để mọi tab dùng bản web có cơ chế đồng bộ. Lượt này thực hiện trên worktree và lab.
