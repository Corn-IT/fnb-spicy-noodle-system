# Báo cáo chuyển bản và kiểm chứng bảo mật POS ngày 03/12/2026

**Cập nhật ngày 04/12/2026 (+07).** VPS đã chạy image API và web POS từ commit `2d64a5a`. **F-55 đã khắc phục và kiểm chứng sau reboot.** Hai ngoại lệ F-14/F-50 và 10 ca thiếu bằng chứng đang tạm dừng theo quyết định vận hành. [Kết quả tại 2d64a5a](#hoàn-tất-f-55-tại-2d64a5a) · [10 ca tạm dừng](#10-ca-kiểm-chứng-tạm-dừng)

**Mốc triển khai ngày 03/12.** Bản `302ea4129080bbfc094b329a315ab9cdc7845342` nhận lưu lượng lúc 22h38 giờ Việt Nam sau khi chuyển thủ công qua AZVPS VNC. Health HTTPS và kết nối PostgreSQL đạt sau khi cập nhật giám sát và dọn bản sao cũ. Bản kế tiếp `1d910d2` cùng nhánh `codex/pos-security-release-20261203` được triển khai sáng 04/12. [Mốc triển khai trước đó](#chuyển-bản-vps-ngày-04122026)

Trong **53 phát hiện** của đợt Pentest, **51 có bằng chứng khắc phục hoặc kiểm soát rủi ro**, gồm F-51 được đóng ở lần chuyển bản này. **F-14 và F-50 vẫn là hai ngoại lệ mức Cao**, tạm dừng xử lý theo quyết định của chủ hệ thống. Trong 12 ca thiếu bằng chứng ban đầu, `INFRA-DEPLOY` đạt cho quy trình phát hành thủ công và `ASVS-V12.3.2` đạt cho các kết nối TLS đang cấu hình. **10 ca trong nhóm này đang tạm dừng vì còn thiếu bằng chứng** để nghiệm thu toàn bộ phạm vi. Các phát hiện bổ sung F-54, F-55 và F-56 có trạng thái riêng ở các mục bên dưới. [Sổ phát hành](SECURITY-DEPLOYMENT-2026-12-03.csv) · [Báo cáo gốc](SECURITY-REPORT.md) · [Sổ gốc 4.353 dòng](SECURITY-LEDGER.csv)

Sau khi phát hành `302ea41`, đợt kiểm bổ sung ghi nhận F-54 về chẩn đoán HTTP, F-55 về cập nhật hệ điều hành và F-56 về quyền nhật ký audit. [F-54](#f-54--giảm-dữ-liệu-nhạy-cảm-trong-log-và-cảnh-báo-lỗi-http) · [F-55](#f-55--bản-vá-bảo-mật-ubuntu-chưa-được-áp-dụng) · [F-56](#f-56--tài-khoản-db-của-api-có-quyền-sửa-và-xóa-nhật-ký-audit)

## Đối chiếu điều kiện nghiệm thu

| Điều kiện trong kế hoạch | Bằng chứng và trạng thái hiện hành |
|---|---|
| Bề mặt, chủ thể, quyền và chuẩn kiểm chứng | Sổ gốc có các dòng kiểm kê API, UI, Socket.io, tích hợp và hạ tầng. Đợt khắc phục truy vết 140 tổ hợp method/route và cả 10 hard invariants. Checklist có 253 mục ASVS Level 1–2. Truy vết chứng minh phạm vi đã ghi nhận. Kết quả thực thi nằm trên từng dòng tương ứng. [Kiểm kê route](SECURITY-REMEDIATION.md#kiểm-kê-route-sau-khắc-phục) · [Truy vết chuẩn và invariants](SECURITY-REPORT.md#truy-vết-phạm-vi) |
| Lab và ca âm trên đúng lớp | Có bằng chứng qua Caddy, NestJS, PostgreSQL, trình duyệt và Socket.io. Sổ có ca phiên, quyền, đối tượng QR, tranh chấp thanh toán, dữ liệu bị từ chối, giao dịch lỗi và phục hồi. Máy in và két trên lab dùng fixture. Các ca phải chạy trên thiết bị thật vẫn cần bằng chứng vận hành. [Kết quả gốc](SECURITY-REPORT.md#kết-quả-thực-thi) · [Hồi quy ứng viên ban đầu](SECURITY-REMEDIATION.md#hồi-quy-toàn-worktree-ngày-03122026) · [Hồi quy bản đang phục vụ](#hồi-quy-bản-1d910d2-trong-lab) |
| Tác dụng phụ, nhật ký và phục hồi | Có đối chiếu DB, audit, sự kiện và restore trên lab. VPS có bằng chứng bản sao trước vá và hồi quy quyền audit. Hệ thống thu log thật và khôi phục từ kho sao lưu ngoài VPS vẫn cần bằng chứng riêng. [Quyền audit](#f-56--tài-khoản-db-của-api-có-quyền-sửa-và-xóa-nhật-ký-audit) · [Sao lưu từ kho đối tượng](#kiểm-toàn-vẹn-và-khôi-phục-bản-sao-lưu-trong-lab) |
| Sổ ca và hướng sửa | Hai CSV có ID duy nhất và các cột về môi trường, build, fixture, kỳ vọng, kết quả, bằng chứng và chủ xử lý. Báo cáo có vị trí và hướng sửa cho F-01 đến F-56. Các dòng thất bại trước khi sửa được giữ để truy vết lần kiểm chứng lại. [Sổ gốc](SECURITY-LEDGER.csv) · [Sổ sau triển khai](SECURITY-DEPLOYMENT-2026-12-03.csv) · [Hướng sửa và hồi quy](SECURITY-REMEDIATION.md) |
| Quyết định phát hành và đóng đợt kiểm chứng | **F-55 đã khắc phục tại `2d64a5a`.** Nghiệm thu toàn phạm vi đang tạm dừng với hai ngoại lệ F-14/F-50 và 10 ca còn thiếu bằng chứng. Hai trong 12 ca bị chặn ban đầu đã đủ bằng chứng. [Bằng chứng F-55](#hoàn-tất-f-55-tại-2d64a5a) · [Ca tạm dừng](#10-ca-kiểm-chứng-tạm-dừng) |

## Gói phát hành và sao lưu

| Mục | Kết quả |
|---|---|
| Gói AMD64 | SHA-256 `b5e4e784210920f4eee25060d718dc6a41a6d4f513eeb37c119c399859c26f83`. Sáu image khớp manifest, gồm API, Caddy/web, PostgreSQL, bảo trì, worker và ClamAV. API đang chạy có nhãn Git của commit phát hành và digest `sha256:6d7261c2f7c8c946e6094caaef6de10fa7198b9f441f38f9789c5ebe69aef45c`. |
| Lượt xem trước đầu tiên | Docker Compose trên VPS từ chối cờ `--no-build` của lệnh `run`. Quy trình tự khôi phục stack cũ trước khi bản mới nhận lưu lượng. HTTPS và DB của bản cũ hoạt động lại. Lệnh chạy tiếp dùng `--pull never` với image đã nạp và đối chiếu. |
| Sao lưu và phục hồi | Dump và role PostgreSQL chốt trước khi chuyển bản. Đã phục hồi lên volume ứng viên riêng, áp dụng 5 migration còn thiếu, đạt 27 migration. Hash dữ liệu đơn, bàn, món, tài khoản nhận tiền và người dùng khớp sau khi loại riêng các cột mới dùng để so sánh. Chỉ mở cổng công khai sau khi bản xem trước đạt. |
| Một archive giữ lại | `/root/fnb-pos-backups/fnb-pos-before-302ea4129080.tar.gz`, quyền `0600`, 352.354.981 byte, SHA-256 `7339c5089bc3a6a378129e2ffae10a3ef1563207c7c43c3cd437e072027cb1a3`. Archive chứa đúng dump đã phục hồi, role, cấu hình, ba image quay lui đã đối chiếu với digest cũ và bản các script giám sát đã thay. Kiểm lại gzip và nội dung archive trước khi dọn sáu tệp backup SQL cũ và năm thư mục chứa các bản sao trước đó. |
| Phương án phục hồi | Volume PostgreSQL hiện phục vụ là `fnb-pos-release-302ea4129080-retry-pgdata`. Nếu phát sinh sự cố sau khi mở bán, bảo toàn volume này và dữ liệu phát sinh kể từ chuyển bản. Bản sao lưu là mốc phục hồi trước chuyển bản. |

[Bằng chứng đã lọc của phiên VNC và kiểm HTTPS](build-inventory/vps-cutover-302ea41.txt)

## Kiểm tra VPS sau phát hành

| Mục | Kết quả |
|---|---|
| Web và API | Trang chủ và health trả `200`, DB báo `connected`. HTTP chuyển sang HTTPS bằng `308`. MDM chưa đăng nhập trả `401`. Hai đường nội bộ trả `404` từ bên ngoài. Health được kiểm lại sau dọn backup. |
| Caddy, realtime và F-53 | HTTPS có CSP, HSTS, nosniff, Referrer-Policy và Permissions-Policy. Engine.IO bắt tay polling và quảng bá WebSocket upgrade. SHA-256 của `/sw.js` trên VPS khớp tệp lab. Hành vi dọn thông báo đã được kiểm trên Firefox lab với Mozilla Autopush. Ca thông báo trên máy quầy vẫn là RT-05. |
| PostgreSQL | Quan sát kết nối API TLS 1.3 của role `fnb_runtime`, với `sslmode=require`, `sslaccept=strict` và tệp CA. Role không có quyền quản trị, tạo đối tượng trong schema public hoặc đọc bảng migration. Quyền cập nhật đơn vẫn hiện diện. |
| ClamAV | Container chạy và báo healthy. ClamAV `1.4.7` nhận bộ chữ ký `28200` tại thời điểm đo. BusyBox `1.37.0-r32`, libcrypto và libssl `3.5.10-r0` thuộc image đã vá. Lab đã xác nhận upload ảnh lành đi qua scanner. |
| Giám sát | Bốn worker `bot`, `daily`, `weekly`, `alert` đọc được API nội bộ trong lượt chạy thử. Hai dịch vụ bot hoạt động sau cập nhật, các timer báo cáo hoặc cảnh báo hiện có vẫn active, metrics nội bộ đọc được. Chưa gửi tin nhắn thử đến nhóm thật. |
| Mạng VPS | Listener TCP ngoài loopback là 22, 80 và 443. UFW chặn inbound/routed mặc định, cho SSH và web; UDP 443 cũng được cho phép. Docker chỉ publish cổng của Caddy. API, DB và ClamAV không publish cổng. Proxy bridge là internal; bridge API–DB có cấu hình bridge thường. UFW cho outbound mặc định. Bằng chứng này áp dụng cho máy chủ và topology đang chạy. |
| **F-14** | API production giữ khóa MFA và đúng danh sách bốn tài khoản ban đầu, đều đang hoạt động và không có quyền Super Admin. Một Super Admin đang hoạt động đã có TOTP và nằm ngoài danh sách ngoại lệ. Cùng build trong lab kiểm đủ bốn tài khoản tổng hợp đăng nhập bằng mật khẩu, refresh và đọc hồ sơ. Lab cũng xác nhận Super Admin thiếu mã hoặc dùng lại mã bị từ chối, mã mới được chấp nhận. |
| **F-50** | Dịch vụ SSH đang chạy. Cấu hình hiệu lực cho phép root và mật khẩu, tắt keyboard-interactive. Đường truyền tệp đã xác thực trước/sau phát hành. Khi chuyển bản không ghi lại cấu hình SSH hoặc xoay mật khẩu. |

Bằng chứng trên VPS gồm cấu hình đang chạy, kiểm tra HTTPS và truy vấn chỉ đọc. Các ca đăng nhập có mã thật, ghi đơn, chốt tiền và tác động lên thiết bị dùng kết quả lab hoặc bằng chứng vận hành riêng. Khi quầy mở lại tab POS, tải lại trang để dùng bản web mới, gồm cơ chế đồng bộ cookie giữa các tab và hợp đồng duyệt hóa đơn mới.

## Hồi quy và các sửa bổ sung

Typecheck, lint và build đạt. Suite Vitest đạt **1.388 ca** trên 192 tệp, worker giám sát đạt **35 ca**. Bộ Playwright mock toàn worktree đạt **341 ca**, bỏ qua 8 theo điều kiện browser/viewport. Trong lượt chuyên biệt, **12 ca cookie** chạy trên Chromium Desktop và WebKit Mobile với HTTP loopback trả `Set-Cookie` thật. Bản AMD64 phát hành được khởi động trong lab production-mode với 27 migration, HTTPS, DB qua TLS, ngoại lệ MFA, upload qua ClamAV, đọc dữ liệu worker và phục hồi thử. [Chi tiết khắc phục và hồi quy](SECURITY-REMEDIATION.md#kiểm-chứng-lại-sáu-phát-hiện-cloudflare-ngày-03122026) · [Kiểm cookie giữa các tab](SECURITY-REMEDIATION.md#cookie-phiên-khi-đổi-tài-khoản-và-phản-hồi-về-trễ)

| Nhóm theo rà soát nguồn bổ sung | Xác nhận và thay đổi |
|---|---|
| Kết ca | Mỗi két chốt một lần cho cùng khoảng giờ dù tên ca khác nhau. Hai lượt đồng thời tạo một bản ghi; lượt còn lại trả `409`. Các khoảng giờ thực sự khác nhau vẫn chốt riêng. |
| VietQR | Khi chọn tài khoản mới, cộng số sắp thu vào số đã thu khi xét hạn mức ngày/tháng/năm. Khi tất cả đều vượt, giữ luồng bán và cảnh báo. |
| Duyệt sửa thanh toán | Server đối chiếu phiên bản đề xuất mà người duyệt đã xem. Hóa đơn đã hủy không nhận quyết định duyệt; hủy hóa đơn dọn đề xuất chờ trong cùng transaction. |
| Realtime và đổi mật khẩu | Đổi SID xong thì ngắt socket thuộc phiên cũ. Lab theo dõi việc rời room và kết nối mới đúng quyền. |
| Đổi tài khoản khi HTTP phản hồi trễ | Client kiểm phiên trước khi ghi kết quả vào cache/auth store. Web Lock giữ thứ tự thao tác cookie giữa các tab cùng origin đã kiểm trên lab. |

Lượt kiểm nguồn Cloudflare giữ trạng thái lịch sử `incomplete`. Các sửa và kiểm phòng thủ thực hiện sau lượt đó có bằng chứng riêng. Trong 15 mục lúc đó ghi `Chưa thực hiện`, đợt này bổ sung traceback bản dựng, khôi phục, migration/quyền DB và kiểm công khai/cấu hình worker. Cấu hình và header HTTP đã có quan sát VPS. Phân biên HTTP, độ bền toàn bộ các luồng realtime khi mất mạng, tải tài nguyên dài hạn, quyền CI bên ngoài và hành vi trên thiết bị thật còn giới hạn bằng chứng. Mục CI do hệ thống khác chạy nằm ngoài đường phát hành thủ công này.

## 10 ca kiểm chứng tạm dừng

Cả 10 ca trong bảng có trạng thái **Tạm dừng**. Yêu cầu bằng chứng của từng ca được giữ để tiếp tục khi chủ hệ thống yêu cầu. Phần xác nhận lịch vá Ubuntu thuộc F-55 đã đạt tại `2d64a5a`. Ca `ASVS-V15.2.1` vẫn tạm dừng vì còn thiếu thời hạn vá theo mức rủi ro, người duyệt ngoại lệ và bằng chứng quản lý vòng đời gói/image.

| Case ID | Bằng chứng cần cung cấp để kiểm tiếp | Phụ trách |
|---|---|---|
| `RT-05` | Máy quầy thực và hai tài khoản thử, có thể quan sát banner/lịch sử thông báo trước và sau logout hoặc đổi tài khoản. | Vận hành quầy |
| `AI-06` | Đã lập danh sách nhóm trường theo mã nguồn. Cần trạng thái Cloud Billing và cài đặt Logs/Sharing cho từng project Gemini mà Web POS hoặc bot dùng, danh sách vai trò được nhận từ từng chat Telegram, phạm vi trường được duyệt và thời hạn lưu. Dùng thông tin đã che. | Chủ dữ liệu và tích hợp |
| `DEVICE-03` | Máy in Android/RawBT hoặc LAN và két thử. Cho kiểm đếm phiếu và số lần mở két khi in lỗi/thử lại. | Vận hành quầy |
| `DEVICE-04` | Sơ đồ Wi-Fi khách và mạng quầy, SSID/VLAN, ACL đã che dữ liệu và kiểm chứng thiết bị in cách ly khỏi mạng khách. | Vận hành mạng |
| `INFRA-R2` | Đã kiểm SHA-256 và restore bằng PostgreSQL cùng AWS CLI trên lab. Cần xác nhận đích backup ngoài VPS, quyền ghi/đọc, lịch, retention và một lượt restore cô lập từ chính đích đã chọn. | Vận hành backup |
| `ASVS-V4.2.1` | Toàn bộ ingress/upstream, gồm proxy/CDN nếu có; cần thêm báo cáo kiểm chứng xử lý biên thông điệp đã lọc cho topology đích. VPS đã có bằng chứng đường HTTP/HTTPS bình thường. | Hạ tầng |
| `ASVS-V14.2.4` | Đã đối chiếu quyền đọc/xuất hồ sơ và kiểm che metadata audit trong lab. Cần chính sách phân loại đã duyệt, thời hạn lưu và bằng chứng mã hóa, toàn vẹn, quyền và audit theo từng nhóm trên môi trường thật. | Chủ dữ liệu |
| `ASVS-V15.2.1` | Thời hạn cập nhật theo mức rủi ro, người duyệt ngoại lệ và lịch sử vòng đời gói/image. Đã có hồ sơ lockfile và liên kết image của bản phát hành. | Chủ dự án/DevOps |
| `ASVS-V16.2.3` | Danh mục đích nhật ký/cảnh báo được duyệt, quyền đọc/xuất, quy tắc che và thời hạn lưu. VPS quan sát được log container cục bộ và các dịch vụ giám sát. | Vận hành giám sát |
| `ASVS-V16.4.3` | Lab đã có mẫu trao đổi qua TLS hai chiều và kiểm gửi lại. Còn cần đích thu tách biệt trên môi trường thật, phạm vi sự kiện được duyệt, quyền gửi/đọc, retention, và đối chiếu một request ID sau khi triển khai. | Vận hành giám sát |

Hiện chỉ bán bằng tiền mặt và VietQR theo xác nhận của chủ hệ thống. Ca hạ tầng thanh toán thẻ được ghi `Không áp dụng` cho phạm vi đó. Điều kiện đóng Goal vẫn gồm đủ bằng chứng cho ca trọng yếu và xác minh lại khi triển khai giải pháp dài hạn cho F-14 và F-50, hoặc quyết định nghiệm thu chính thức với phạm vi ngoại lệ được chủ hệ thống chấp nhận.

## Kiểm chứng bổ sung sau chuyển bản

### Hồi quy bản `1d910d2` trong lab

**Playwright `@real` đạt 1/1 kịch bản** với đúng hai image API và Caddy của bản đang phục vụ, PostgreSQL mới có đủ 27 migration và 30 bàn giả. Kịch bản kiểm đăng nhập TOTP và mật khẩu theo vai trò demo, dữ liệu QR, frame Socket.io thật, nhận lại sau mất mạng, phản hồi `403` và `409`, cùng đồng bộ cấu hình in giữa tab khi chuyển tài khoản. Sau ca, checksum cấu hình khớp với trước khi chạy nếu bỏ `updatedAt`. Role `fnb_runtime` đã ghi audit và chỉ có quyền thêm, đọc audit trên DB thử. [Bằng chứng hồi quy](build-inventory/1d910d2-release-e2e-20261204.txt)

**Python monitoring đạt 70/70** khi chạy toàn bộ unittest dưới `scripts/monitoring` trên snapshot cùng commit. Lượt này dùng fixture Python. Việc nghiệm thu tích hợp thật vẫn theo `AI-06`, `ASVS-V16.2.3` và `ASVS-V16.4.3`. [Bằng chứng hồi quy](build-inventory/1d910d2-release-e2e-20261204.txt)

### Kiểm toàn vẹn và khôi phục bản sao lưu trong lab

Script cũ coi kích thước do máy chủ trả về là điều kiện hoàn thành. Trong lab, điều kiện đó vẫn đạt khi đối tượng đọc lại có một byte bị đổi nhưng giữ nguyên độ dài. [Script đã sửa](../../../scripts/backup.sh) tính SHA-256 của bản nén nguồn, tải lên, tải lại và đối chiếu toàn bộ nội dung trước khi báo hoàn tất. Job cần quyền đọc đối tượng và đủ dung lượng tạm cho hai bản nén.

**8/8 ca đạt** với PostgreSQL 16.16, AWS CLI 2.34.63 và một đích S3 giả lập qua HTTPS trong Docker cô lập. Bản hợp lệ được nạp vào PostgreSQL riêng và đối chiếu 27 migration, dữ liệu kiểm toán, tài khoản giả, đơn tiền mặt, số tiền thập phân và ghi chú tiếng Việt. Bảy ca lỗi gồm dữ liệu bị đổi dù cùng kích thước, mất quyền ghi, mất quyền đọc, mất đối tượng, nội dung bị cắt và chứng chỉ sai tên máy chủ kho đối tượng hoặc PostgreSQL. Mỗi ca lỗi trả mã `1` và dọn dữ liệu tạm. [Bằng chứng từng ca](build-inventory/r2-backup-integrity-20261204.txt)

Script đã chốt tại commit `1f8803d` và đi kèm gói AMD64 `5248149`. `INFRA-R2` vẫn `Bị chặn` cho môi trường thực đến khi có đích sao lưu được duyệt, quyền ghi/đọc, lịch, thời hạn giữ và kết quả khôi phục vào môi trường cô lập từ chính đích đó.

### Che trường nhạy cảm trong metadata audit lồng mảng

Rà quyền hồ sơ nhân viên xác nhận API chi tiết đầy đủ yêu cầu quyền xem và sửa hoặc vai trò Super Admin. API xuất chỉ trả các trường đã chọn và yêu cầu cả quyền xem lẫn quyền xuất. Ở lớp audit, hai ca kiểm bằng dữ liệu giả cho thấy bộ lọc cũ giữ nguyên các trường nhạy cảm bên trong mảng và bỏ sót tên trường `snake_case`. [API nhân sự](../../../apps/api-server/src/modules/hr-schedule/employees.controller.ts) · [Bằng chứng ca audit](build-inventory/audit-nested-redaction-20261204.txt)

Bản sửa duyệt phần tử mảng theo giới hạn độ sâu và che các trường nhạy cảm trước khi ghi cũng như khi trả bản ghi đã lưu. Hai ca thất bại trước sửa đều đạt sau sửa, gồm đối chứng giữ nguyên nội dung thay đổi trạng thái. Chưa có bằng chứng các giá trị dạng này từng xuất hiện trên VPS. Typecheck, lint, 61 ca audit/security và toàn bộ 1.393 ca Vitest đều đạt. Bản sửa đã chốt trên nhánh tại commit `5248149`. [Hàm che dữ liệu](../../../apps/api-server/src/common/security/redact.util.ts) · [Kiểm thử hồi quy](../../../apps/api-server/src/common/audit/__tests__/audit-log.service.spec.ts)

### Gói AMD64 `5248149`

Gói ứng viên dùng tám layer từ API hiện hành và một layer chỉ có tệp che nhật ký đã biên dịch. Cả 726 thành phần CycloneDX trùng bản nền. Giải nén gói, xác minh tám checksum và nạp lại được đúng image. Script backup đóng gói có cùng SHA-256 với script đã diễn tập trên lab. [Hồ sơ gói và checksum](build-inventory/5248149-amd64-candidate-20261204.txt)

Trên image nạp lại trong lab, API ghi giá trị đã che vào PostgreSQL. Qua HTTPS, người được sửa hồ sơ nhận lịch sử đã che và người chỉ có quyền xem nhận metadata rỗng. Playwright `@real` đạt 1/1. Khi quay lui về image nền, health vẫn xác nhận DB đã kết nối. Số migration, audit và đơn khớp trước và sau quay lui. [Biên bản lab](build-inventory/5248149-amd64-candidate-20261204.txt)

### Chuyển bản `5248149` trên VPS

VPS xác minh delta truyền qua VNC và tám blob OCI nền trước khi nạp đúng image. Cấu hình Compose chỉ khác image API. VPS dừng API lúc **08h08m27s**, tạo bản sao lưu rồi khôi phục vào PostgreSQL tách mạng và đối chiếu các bảng chính cùng 27 migration. API mới có health và DB kết nối lúc **08h08m38s**. Caddy, PostgreSQL và ClamAV giữ cùng container ID. [Biên bản chạy qua VNC](build-inventory/vps-cutover-5248149-20261204.txt)

**Sau chuyển bản, HTTPS đạt 12/12 ca.** Image và checksum tệp JavaScript đang chạy khớp gói đã kiểm. Superadmin vẫn dùng TOTP và đúng bốn tài khoản thường đăng nhập bằng mật khẩu theo F-14. Cấu hình SSH theo ngoại lệ F-50 vẫn cho root và mật khẩu, với keyboard-interactive tắt. Role DB của API vẫn đọc và thêm được audit. ClamAV trả `PONG`, bot nghiệp vụ và ba timer báo cáo/cảnh báo tiếp tục hoạt động. [Biên bản sau chuyển](build-inventory/vps-cutover-5248149-20261204.txt)

VPS còn một bản sao lưu `/root/fnb-pos-backups/fnb-pos-before-5248149.tar.gz`, quyền `0600`. Script sao lưu R2 có trong gói phát hành. Việc xác nhận kho ngoài VPS, lịch, thời hạn lưu và khôi phục thử từ kho vẫn thuộc `INFRA-R2`. [Bằng chứng sao lưu](build-inventory/vps-cutover-5248149-20261204.txt)

**Chuỗi cung ứng · ASVS V15.2.1.** Đọc cơ sở dữ liệu APK của cả sáu image AMD64 ở trạng thái dừng, xác nhận 197 mục gói khớp hồ sơ đóng gói và đối chiếu digest với log staging trên VPS. Dùng `apk version -t` để so theo gói nguồn với Alpine SecDB 3.24 main/community. Trong 1.576 lần so theo mốc bản vá, không ghi nhận gói cài thấp hơn mốc vá áp dụng trong hai feed. Kết quả chỉ bao phủ APK và advisory có mốc vá trong feed. [Danh mục theo image](build-inventory/final-amd64-secdb-302ea41.json) · [Alpine SecDB](https://secdb.alpinelinux.org/v3.24/)

API của đúng bản đang chạy dùng Node.js `24.23.0`, OpenSSL nhúng `3.5.9` và zlib nhúng `1.3.2.1-motley-9f9f52c`. Hai thư viện nhúng được đánh giá riêng với gói APK. OpenSSL upstream có bản vá `3.5.10`, với mức cao nhất trong đợt là Low theo nhà phát hành. Tại thời điểm kiểm, Node.js nhánh 24 vẫn phát hành đến `24.23.0`. Thông báo của Node.js dự kiến có đợt vá ngày 09/12/2026, khi có bản chính thức cần đối chiếu advisory, kiểm phiên bản nhúng của image mới và chạy hồi quy HTTPS/API trước phát hành. Chưa có kết luận các lỗi của OpenSSL upstream đều ảnh hưởng đường gọi POS. [Runtime chính thức của Node.js](https://nodejs.org/dist/latest-v24.x/) · [Lịch vá Node.js](https://nodejs.org/en/blog/vulnerability/december-2026-security-releases) · [Ghi chú OpenSSL 3.5](https://openssl-library.org/news/openssl-3.5-notes/index.html)

**TLS · ASVS V12.3.2.** Trên image worker chính thức của `302ea41`, chạy thực tế các hàm gửi Telegram, gọi Gemini sinh nội dung và đọc metadata Gemini. Stub HTTPS nằm ở loopback trong Docker tắt mạng. Mỗi luồng chấp nhận chứng chỉ hợp lệ đúng tên với đúng một HTTP request và từ chối chứng chỉ sai hostname, tự ký ngoài trust store, hoặc đã hết hạn với **0 HTTP request**. **12/12 ca đạt.** Kết quả bổ sung lớp thư viện đang phát hành. Để đóng yêu cầu còn cần đối chiếu trust store, proxy nếu có và danh sách đích thực tế cho từng worker, Web Push và dịch vụ sao lưu ngoài VPS được chọn. [Bằng chứng TLS theo từng ca](build-inventory/final-worker-tls-302ea41.txt)

**Cơ sở duyệt thời hạn vá.** ASVS V15.1.1 yêu cầu tài liệu có thời hạn khắc phục theo mức rủi ro. V15.2.1 đối chiếu gói đang dùng với thời hạn đã ghi. Bản dự thảo cho POS có thể dùng các mốc Critical 48 giờ, High 7 ngày, Medium 30 ngày và Low 90 ngày kể từ khi có bản vá áp dụng. Mục có ảnh hưởng cần ghi ngày tiếp nhận, hạn xử lý, người chịu trách nhiệm, bằng chứng giảm thiểu nếu phải hoãn và hạn hết hiệu lực của ngoại lệ. Đây là đề xuất để chủ hệ thống duyệt cùng phạm vi chịu trách nhiệm, chưa phải chính sách áp dụng. [ASVS 5.0.0 V15](https://raw.githubusercontent.com/OWASP/ASVS/v5.0.0/5.0/en/0x24-V15-Secure-Coding-and-Architecture.md)

## F-54 · Giảm dữ liệu nhạy cảm trong log và cảnh báo lỗi HTTP

**Phát hiện từ rà mã.** Bộ lọc lỗi của bản `302ea41` ghi stack ngoài IAM và chuyển tên cùng nội dung exception HTTP 5xx sang Telegram. Bộ ghi request chuyển URL gốc qua bộ lọc một số tham số đã biết. Khi lỗi thư viện có đường dẫn, đoạn dữ liệu của yêu cầu hoặc thông tin chẩn đoán, các đầu ra này có thể lưu hoặc chuyển thông tin ngoài mục đích truy vết. Phạm vi quan sát là mã nguồn và hợp đồng logger/alert, chưa xác nhận có dữ liệu thật đã được ghi hoặc gửi. Liên quan ASVS V16.2.5 và V16.5.1. [ASVS 5.0.0 V16](https://raw.githubusercontent.com/OWASP/ASVS/v5.0.0/5.0/en/0x25-V16-Security-Logging-and-Error-Handling.md)

**Bản sửa trong commit `0f107cc`.** Log và cảnh báo HTTP dùng mẫu route do Express đăng ký, request ID và metadata chẩn đoán cố định. Lỗi trước khi route khớp dùng nhãn cố định và có request ID. Production 5xx giữ mã nghiệp vụ POS nhưng ẩn chi tiết nội bộ. Phản hồi 4xx từ route đã khớp giữ thông báo và chi tiết xác thực hiện có. Audit IAM tiếp tục phân loại sự kiện theo hợp đồng cũ. [Bộ lọc lỗi HTTP](../../../apps/api-server/src/common/filters/global-exception.filter.ts) · [Bộ ghi request](../../../apps/api-server/src/common/interceptors/logging.interceptor.ts)

**Kết quả hồi quy.** Typecheck, lint và cả 1.391 ca Vitest đạt. Ca seed ban đầu vượt 5 giây trên AMD64 giả lập và đạt khi chạy lại toàn suite với giới hạn 20 giây riêng cho lab. Ca HTTPS qua Caddy và NestJS kiểm ba phản hồi `200`, `503`, `400`. Request ID khớp giữa phản hồi và log API, cùng bản ghi IAM hoặc đầu vào cảnh báo theo từng ca. Stub audit ghi trong bộ nhớ và cảnh báo dùng fixture, nên bằng chứng này áp dụng cho lớp lab. [Bằng chứng kiểm chứng](build-inventory/f54-http-diagnostics-retest.txt)

**Việc cần cho nghiệm thu.** Phát hành bản sửa trong một đợt bảo trì được thống nhất. Kiểm lại một lỗi hoặc cảnh báo giả đã được che từ API đến đích ghi nhận thực tế. Xác nhận người xem và thời hạn lưu trường IP đang có trên cảnh báo Telegram, các báo lỗi tiến trình ngoài đường HTTP và điểm thu nhật ký tách biệt. Hai dòng ASVS V16.2.3 và V16.4.3 vẫn chờ bằng chứng triển khai như bảng trên.

## Ứng viên AMD64 F-54 ngày 04/12/2026

Gói API cho commit `0f107cc` sử dụng đúng image API `302ea41` và thêm một lớp chứa ba tệp JavaScript biên dịch. Dockerfile gốc cần mạng ở bước APK nên lượt này tái sử dụng runtime và toolchain đã chuẩn bị. Cấu hình runtime và 726 mục CycloneDX khớp với bản trước. Archive nạp lại thành công. Digest manifest AMD64 là `sha256:c76fa90bb89858b2c517fb78cda56b494ae745db471a324b595f97e09b956ee1`. SHA-256 của archive là `f4414139a662bb7b7733b47b97770f3e61760dcf10eaabab049087cf0479f988`.

Lab production-mode dùng Caddy, PostgreSQL với 27 migration và ClamAV đã vá. Cả bốn tài khoản giả trong danh sách ngoại lệ đăng nhập, refresh và đọc hồ sơ. Super Admin giả dùng được TOTP mới. Ca thiếu hoặc dùng lại mã bị từ chối. Health HTTPS, quét PNG và phục hồi DB fixture đều đạt. Lỗi parse HTTP 400 có đúng một dòng audit IAM trong PostgreSQL khớp request ID từ response. Log API và Caddy của ca này không chứa dữ liệu fixture. [Bằng chứng gói và runtime](build-inventory/f54-amd64-release.txt)

Ứng viên này được kiểm và đóng gói khi VPS còn ở bản nền. Ca xác minh chuyển log tới hệ thống thu tách biệt còn cần đích đã duyệt. [Kết quả phát hành F-54](#chuyển-bản-vps-ngày-04122026)

### Diễn tập thay và quay lui riêng API

Lab chạy chuỗi `302ea41 → 0f107cc → 302ea41` qua Caddy HTTPS. Cả năm phiên đã mở trước khi đổi bản, gồm một Super Admin dùng TOTP và bốn tài khoản thường dùng mật khẩu, đều đọc được hồ sơ và làm mới cookie qua cả hai lần đổi image. Tùy chọn UI lưu trên ứng viên vẫn đọc được sau khi quay lui. Định danh container Caddy, PostgreSQL, ClamAV, volume PostgreSQL và checksum của 27 migration khớp ở ba mốc. Lượt này không áp dụng migration khi chuyển hoặc quay lui và chỉ dùng dữ liệu tổng hợp. [Bằng chứng diễn tập](build-inventory/f54-api-only-handoff-lab.txt)

## Phạm vi HTTP và cấu hình HTTP/3 ngày 04/12/2026

Mười hai truy vấn GET thông thường qua HTTP/1.1 và HTTP/2 tới VPS đều cho kết quả đúng. Chứng chỉ hợp lệ, DNS A và IP đầu nối HTTPS khớp VPS. Caddy trả health kết nối DB, MDM ẩn danh trả `401`. Hai đường nội bộ trả `404`. Trang chủ và service worker khớp SHA-256 giữa hai giao thức. Đối chiếu image phát hành ghi Caddy 2.11.9 dùng Go 1.27.3 và quic-go 0.63.0. API dùng Node 24.23.0, llhttp 9.4.4, NestJS 11.2.8 và Express 5.2.1. Upstream của Caddy dùng HTTPS và CA nội bộ. [Bằng chứng phiên bản và các ca](build-inventory/http-protocol-coverage-20261204.json)

Quan sát thấy `Alt-Svc` quảng bá HTTP/3. Với Chromium từ mạng kiểm tra, kết nối ép HTTP/3 dừng ở `ERR_QUIC_PROTOCOL_ERROR`. Cùng trình duyệt ở chế độ thường nhận health `200` bằng HTTP/2 hai lần. Cấu hình Compose gốc chỉ công bố 80/TCP và 443/TCP. Đây là điểm không khớp cấu hình/giao thức, và lỗi forced QUIC chỉ được quan sát từ mạng kiểm tra. [Mặc định giao thức Caddy](https://caddyserver.com/docs/caddyfile/options#protocols)

Commit `c25707f` giới hạn Caddy ở HTTP/1.1 và HTTP/2 để khớp cổng TCP thực tế. Ứng viên Caddy AMD64 dùng image và web assets đã phát hành, thêm đúng một lớp Caddyfile. Lab xác nhận `200`, `401`, hai `404` và không phát quảng bá HTTP/3 trên cả hai giao thức. Ứng viên chờ phát hành. Ca ASVS V4.2.1 vẫn mở vì kiểm hợp đồng HTTP bình thường mới xác nhận luồng chức năng. Phần còn thiếu là bằng chứng xử lý biên thông điệp khi chuyển giao thức, theo đúng toàn bộ topology đích. [ASVS 5.0.0 V4.2.1](https://raw.githubusercontent.com/OWASP/ASVS/v5.0.0/5.0/OWASP_Application_Security_Verification_Standard_5.0.0_en.pdf#page=40)

## Gói chung API và Caddy ngày 04/12/2026

Gói AMD64 147 MiB ghép API `0f107cc` và Caddy `c25707f`. Đã kiểm checksum tất cả tệp sau khi giải nén và nạp hai image từ archive. So sánh Compose ở đủ profile xác nhận chỉ đổi image API và Caddy. Tệp Compose quay lui hợp nhất ra đúng cấu hình nền.

Hai image chạy cùng nhau qua HTTPS với PostgreSQL và ClamAV trong lab. Health, ranh giới API nội bộ, hành vi F-54 và hai kiểu đăng nhập của F-14 đều đạt. Request ID của phản hồi 400 khớp một dòng audit IAM ghi trong PostgreSQL. Gói không thay cấu hình SSH. SHA-256 gói là `159b0c1cc7e3a4930a45c0ecd41a0fa6aebfc520a51d445c36dcaf3c879c9c9a`. VPS vẫn chờ cửa sổ triển khai và kiểm lại. [Bằng chứng gói chung](build-inventory/f54-caddy-joint-release-20261204.txt)

## Kiểm trước chuyển bản trên VPS ngày 04/12/2026

Đối chiếu VNC chỉ đọc lúc 01h03–01h06 xác nhận API và Caddy còn đúng hai digest nền của gói chung. API, PostgreSQL và ClamAV báo healthy. Caddy đang chạy và chỉ publish 80/TCP, 443/TCP. Đĩa còn 8,1 GiB. SSH giữ ngoại lệ F-50. Archive POS chốt trong VPS còn đúng một tệp quyền `0600`, SHA-256 khớp hồ sơ. [Bằng chứng VNC](build-inventory/vps-readonly-backup-and-host-patches-20261204.txt)

**Sao lưu nhà cung cấp.** Tab Sao lưu của dịch vụ AZVPS hiển thị sáu điểm khôi phục, mới nhất ngày 03/12 lúc 14h03 theo đồng hồ portal. Các điểm này do nhà cung cấp quản lý, tách khỏi một archive POS lưu trong VPS. AZVPS mô tả dịch vụ có sao lưu định kỳ. Cần xác minh điều khoản retention, vị trí lưu áp dụng cho dịch vụ hiện tại và khả năng khôi phục sang đích cô lập. Ca `INFRA-R2` giữ trạng thái thiếu bằng chứng, kể cả khi chọn backup AZVPS làm phương án ngoài VPS. [Tài liệu AZVPS](https://azvps.vn/huong-dan-quan-ly-vps/)

### F-55 · Bản vá bảo mật Ubuntu chưa được áp dụng

**Trạng thái hiện tại: Đã khắc phục.** Các kết quả có trạng thái mở ở dưới ghi lại thời điểm phát hiện và chuẩn bị. [Kết quả cuối tại 2d64a5a](#hoàn-tất-f-55-tại-2d64a5a)

OpenSSH Server, OpenSSL/libssl và kernel của host đang cũ hơn bản vá Ubuntu đã công bố. Đây là vấn đề ở hệ điều hành VPS. Container POS đã cập nhật ở một lớp khác. Ưu tiên vận hành **Cao** do máy chủ nhận SSH công khai và cung cấp toàn bộ POS. Mức ảnh hưởng của từng advisory lên cấu hình thực tế chưa được kiểm riêng. [OpenSSH USN-8928-1](https://ubuntu.com/security/notices/USN-8928-1) · [OpenSSL USN-8847-1](https://ubuntu.com/security/notices/USN-8847-1) · [Kernel USN-9173-1](https://ubuntu.com/security/notices/USN-9173-1)

| Thành phần | Đang chạy hoặc cài | Bản ứng viên trên cache đã kiểm |
|---|---|---|
| OpenSSH Server | `1:9.6p1-3ubuntu13` | `1:9.6p1-3ubuntu13.20` |
| OpenSSL và libssl3t64 | `3.0.13-0ubuntu3` | `3.0.13-0ubuntu3.16` |
| Kernel Ubuntu generic | `6.8.0-31-generic` đang boot | `6.8.0-151.151` |

Nguyên nhân đã xác nhận là `/etc/apt/apt.conf.d/20auto-upgrades` đặt cập nhật danh sách và cài vá tự động ở `0`. Timer vẫn chạy. Mô phỏng APT từ cache hiện có cho bốn gói và phụ thuộc báo 10 cập nhật, 7 gói mới và 0 gỡ bỏ. Đây là kết quả mô phỏng, cần lấy lại theo chỉ mục mới trước khi bảo trì. [Cập nhật tự động Ubuntu](https://ubuntu.com/server/docs/how-to/software/automatic-updates/)

Chủ xử lý là vận hành VPS. Trong khung bảo trì, chốt bản sao phục hồi, làm mới chỉ mục gói 24.04 LTS đã xác minh và áp bản vá bảo mật. Sau khi boot lại, đối chiếu kernel đang chạy, phiên bản OpenSSH và OpenSSL, VNC/SSH, health HTTPS, PostgreSQL, ClamAV và các worker. Cấp lịch lấy advisory và xác nhận việc áp bản vá thực tế. Giữ lựa chọn reboot theo khung vận hành để tránh gián đoạn ngoài giờ đã chốt. F-55 vẫn mở.

#### Chuẩn bị cài và reboot ngày 04/12/2026

Đã làm mới chỉ mục Ubuntu Noble có chữ ký và tải **17 gói, 198 MB** vào cache riêng trên VPS. Kế hoạch mới gồm 10 gói cập nhật, 7 gói mới, 0 gói gỡ và dự kiến tăng 306 MB dung lượng sau khi cài. Tên và phiên bản của 17 gói khớp kế hoạch APT, toàn bộ checksum đã kiểm. Phép kiểm chỉ dùng cache cũng hoàn thành trong chế độ chỉ tải. OpenSSH ứng viên là `1:9.6p1-3ubuntu13.20`, OpenSSL/libssl là `3.0.13-0ubuntu3.18`, kernel generic là `6.8.0-151.151`. [Bằng chứng chuẩn bị](build-inventory/vps-f55-apt-staging-20261204.txt) · [Ubuntu USN-9466-1](https://ubuntu.com/security/notices/USN-9466-1)

Đối chiếu chỉ mục tin cậy `noble-security` cho thấy **249 gói đã cài có bản mới hơn** tại thời điểm kiểm, trong đó **239 gói nằm ngoài đợt chuẩn bị tập trung F-55**. Đây là số gói có cập nhật, có thể gồm nhiều gói nhị phân của cùng một thành phần. Số này không phải số phát hiện mới. Cần đo lại sau khi vá và theo dõi phần cập nhật host còn lại ở `V15.2.1`.

Checksum danh mục gói đã cài và phiên bản kernel đang chạy đều khớp mốc trước kiểm. Docker được bật lúc khởi động, các timer báo cáo đang active, SSH giữ F-50 và POS tiếp tục trả health có PostgreSQL kết nối. Sau khi chủ hệ thống xác nhận POS nghỉ đến 09h, bước cài và reboot được thực hiện như bên dưới. [Hồ sơ trước cài](build-inventory/vps-f55-apt-staging-20261204.txt)

#### Cài và kiểm lại sau reboot ngày 04/12/2026

Tạo bản sao mới bằng dữ liệu và cấu hình PostgreSQL/POS tại thời điểm bảo trì, kèm cấu hình SSH, GRUB, APT và digest image đang chạy. Khôi phục dump vào PostgreSQL tạm không có mạng và đối chiếu số dòng tài khoản, đơn hàng, audit, migration. Sau khi kiểm checksum từng tệp, giữ một archive `/root/fnb-pos-backups/fnb-pos-before-f55-20261204.tar.gz` quyền `0600`, 464.940 byte. Bản sao trước đó và các bản trung gian được dọn sau xác minh.

Lượt APT đầu đứng lại sau khi `dpkg` con đã thoát và để lại các gói chưa cấu hình. Dừng tiến trình cha bị kẹt rồi hoàn tất bằng `dpkg --configure -a`. Lượt hoàn tất trả mã 0, `dpkg --audit` trống, `apt-get check` và cấu hình GRUB, initramfs, SSH đều đạt. GRUB giữ mục fallback từ kernel trước.

| Kiểm tra sau reboot | Kết quả |
|---|---|
| Bản vá trọng điểm F-55 | Boot ID đổi. Kernel đang chạy `6.8.0-151-generic`. OpenSSH Server `1:9.6p1-3ubuntu13.20`. OpenSSL và libssl `3.0.13-0ubuntu3.18`. |
| POS và HTTPS | Lần đo đầu không vào được lúc 05h48m39 và lần phục hồi lúc 05h48m57 (+07). 12/12 ca công khai đạt trên HTTP/1.1 và HTTP/2. API, PostgreSQL và ClamAV healthy. Digest hai image POS và 27 migration khớp. |
| Dịch vụ nền | ClamAV trả `PONG`. Docker, bot Telegram, bot nghiệp vụ và ba timer active. Không có unit systemd thất bại ở mốc kiểm. |
| F-14, F-50, F-56 | Một Super Admin có MFA và bốn tài khoản thường password-only theo kiểm đếm. SSH socket active, cổng 22 lắng nghe, chính sách hiệu lực giữ root/password và tắt keyboard-interactive. VNC đăng nhập được. Quyền runtime trên audit giữ trạng thái thêm được, sửa và xóa bị thu hồi. |

**Ba nhóm bản vá trọng điểm F-55 đã xác minh trên VPS.** Phép đếm lại còn 239 gói cài có bản mới hơn trong chỉ mục bảo mật được tin cậy, và hai cờ APT định kỳ vẫn đặt `0`. Phần này vẫn mở dưới quản lý cập nhật `V15.2.1`. [Biên bản bảo trì F-55](build-inventory/vps-f55-applied-20261204.txt)

#### Chuẩn bị đợt bảo mật Ubuntu mở rộng

Đã ghim phiên bản cho 239 gói theo chỉ mục `noble-security` có chữ ký. Mô phỏng APT bổ sung 6 phụ thuộc, không gỡ gói và để lại 134 mục ngoài giao dịch. Tải và đối chiếu **245/245 tệp** với tên, phiên bản và SHA-256. Cài đặt dự kiến tăng 280 MB dung lượng sau khi tải khoảng 802 MB gói nén. Phép kiểm chỉ dùng cache trả mã 0 và checksum danh mục gói đang cài không đổi. Kế hoạch có thay đổi hệ thống rộng, gồm `systemd`, `netplan`, `cloud-init`, libc và firmware. Đợt này ở bước chuẩn bị. [Bằng chứng kiểm gói](build-inventory/vps-f55-broad-staging-20261204.txt)

#### Hoàn tất F-55 tại 2d64a5a

Ngày 04/12/2026, đã hoàn tất phần vá Ubuntu còn lại và xác minh POS sau reboot. Image API và web POS đang chạy khớp commit `2d64a5a`. Cấu hình lịch vá đang áp dụng khớp bản trong repo. [Lịch vá được quản lý trong Git](../../../scripts/ubuntu-security/README.md)

| Hạng mục | Kết quả kiểm chứng |
|---|---|
| Sao lưu trước bảo trì | Đã kiểm SHA-256 và khôi phục thử trên PostgreSQL cô lập. Số bản ghi ở các bảng chính và dấu vân tay migration khớp. Đã giữ đúng một archive mới. |
| Bản vá Ubuntu | Đã cài 239 bản cập nhật bảo mật và 6 gói phụ thuộc. APT thoát mã 0, `dpkg --audit` trống và `apt-get check` đạt. Sau reboot, kiểm lại còn 0 gói đang cài có bản mới hơn trong kho Ubuntu `noble-security` đã xác minh. |
| Lịch định kỳ | Làm mới danh sách gói lúc 03:15 và cài bản vá bảo mật lúc 03:45 hằng ngày theo giờ Việt Nam. Đã xác nhận hai timer hoạt động, đúng kho bảo mật và chạy thử `unattended-upgrade --dry-run` đạt. Tự reboot được tắt. |
| POS và ngoại lệ vận hành | HTTPS đạt 12/12, PostgreSQL kết nối, ClamAV và dịch vụ báo cáo hoạt động. Cấu hình F-14 và F-50 khớp trước bảo trì. Hai ngoại lệ tiếp tục tạm dừng xử lý. |

## Đối chiếu TLS của tích hợp đang chạy ngày 04/12/2026

DB trên VPS có năm đăng ký Web Push, gồm bốn Apple Web Push và một Google FCM. Thống kê chỉ đọc tên nhà cung cấp và số lượng. DBHub dùng để nhận diện schema, nhưng dữ liệu ở đó có 21 migration và không được dùng làm bằng chứng VPS.

Client Node trong API `302ea41` xác minh chứng chỉ thành công qua TLS 1.3 cho cả năm đích Telegram, Gemini, Google TTS, Apple Web Push và Google FCM. Worker Python xác minh được Telegram và Gemini với `CERT_REQUIRED`, kiểm hostname và không có proxy urllib trong môi trường đã kiểm. Tiến trình bot Telegram trên host cũng không có các biến override TLS/proxy đã kiểm. Python cùng host bắt tay chuẩn với Telegram bằng xác minh chứng chỉ và hostname.

Client PostgreSQL thực của worker dùng libpq với `verify-full` và CA nội bộ. Truy vấn chỉ đọc xác nhận chính kết nối này dùng TLS 1.3. Các phép bắt tay chỉ gửi metadata TLS chuẩn. Caddy–API và API–PostgreSQL có bằng chứng TLS nội bộ từ đợt chuyển bản. [Bằng chứng VPS](build-inventory/vps-prod-tls-egress-20261204.txt) · [ASVS 5.0.0 V12.3.2](https://raw.githubusercontent.com/OWASP/ASVS/v5.0.0/5.0/OWASP_Application_Security_Verification_Standard_5.0.0_en.pdf#page=78)

### FreshClam và kết luận cho V12.3.2

Trên đúng image AMD64 đang chạy, FreshClam chấp nhận chứng chỉ đúng tên, còn hạn và thuộc CA của lab. Máy chủ giả nhận đúng một yêu cầu rồi trả HTTP 404 theo kịch bản. FreshClam từ chối chứng chỉ sai hostname, tự ký ngoài CA hoặc hết hạn trước khi gửi HTTP. **4/4 ca lab đạt**, cơ sở chữ ký không thay đổi.

Trên VPS lúc 01h19 ngày 04/12/2026 (+07), image và SHA-256 của gói CA khớp lab. Tiến trình FreshClam dùng mirror `database.clamav.net`. Cấu hình đã kiểm không có private mirror hoặc proxy, và môi trường tiến trình không có các tên biến ghi đè CA/proxy đã kiểm. Phép bắt tay chỉ đọc từ VPS dùng chính gói CA trong container, xác minh hostname thành công qua TLS 1.3. Đầu mối HTTPS phục vụ ảnh VietQR cũng qua một phép đối chiếu chứng chỉ từ máy kiểm thử. [Bằng chứng FreshClam](build-inventory/freshclam-tls-20261204.txt)

**`ASVS-V12.3.2` đạt trong phạm vi kết nối TLS đang cấu hình trên VPS.** Bằng chứng gồm thử nghiệm hành vi của client trên image thực trong lab và đối chiếu cấu hình, CA, chứng chỉ đích trên VPS. Tích hợp sao lưu ngoài VPS vẫn cần chứng từ và lượt restore ở `INFRA-R2`. Giao nhận Web Push trên máy quầy vẫn theo dõi ở `RT-05`.

## Bảo vệ và quản lý nhật ký ngày 04/12/2026

Đã đối chiếu lại bản ASVS 5.0.0 cố định. `V16.2.3` so đích lưu và gửi thực tế với danh mục đã lập. Quyền đọc và thời hạn lưu là phần tài liệu của `V16.1.1`. `V16.4.3` cần bằng chứng truyền an toàn đến hệ thống tách biệt. Cấu hình đã quan sát thấy log container của VPS lưu cục bộ và journald chuyển sang syslog cục bộ. Telegram có luồng cảnh báo chọn lọc. Cần xác nhận danh mục vận hành có bao gồm đúng kênh nhận đang cấu hình và xác định đích tiếp nhận nhật ký bảo mật tách biệt. Mã bot cũng có đích telemetry JSONL cục bộ mặc định với cửa sổ 7 ngày và tối đa 1.000 dòng. Hai giới hạn này chưa được xác minh trên VPS. [Chuẩn V16](https://github.com/OWASP/ASVS/blob/v5.0.0/5.0/en/0x25-V16-Security-Logging-and-Error-Handling.md) · [Kiểm kê trước đó](SECURITY-REMEDIATION.md#cấu-hình-tích-hợp-và-nhật-ký-quan-sát-qua-vnc-ngày-03122026) · [Telemetry bot](../../../scripts/monitoring/lona_bot/state/telemetry.py)

`V15.2.1` cần so từng thành phần và bản vá với thời hạn đã lập thành văn bản. Hồ sơ bản dựng AMD64 và phát hiện F-55 cho thấy phiên bản và độ lệch so với ứng viên vá. Bằng chứng còn thiếu là thời hạn áp dụng, ngày bắt đầu tính thời hạn và người duyệt ngoại lệ. [Chuẩn V15](https://github.com/OWASP/ASVS/blob/v5.0.0/5.0/en/0x24-V15-Secure-Coding-and-Architecture.md) · [Danh mục AMD64](build-inventory/final-amd64-secdb-302ea41.json)

### F-56 · Tài khoản DB của API có quyền sửa và xóa nhật ký audit

**Mức Trung bình.** Kiểm chỉ đọc trên VPS `302ea41` lúc 02h09 ngày 04/12/2026 (+07) cho thấy `fnb_runtime` có quyền hiệu lực `SELECT`, `INSERT`, `UPDATE` và `DELETE` trên `public.audit_logs`. Nếu thông tin xác thực DB của tiến trình API bị chiếm hoặc có đường thực thi truy vấn dưới quyền đó, các nhật ký đã ghi có thể bị thay đổi hoặc mất. Phát hiện xác nhận quyền trong PostgreSQL. Phép kiểm chỉ đọc metadata, không sửa nhật ký VPS. [Bằng chứng](build-inventory/audit-runtime-privileges-20261204.txt)

Nguyên nhân là script cấp CRUD cho hầu hết bảng trong schema `public`, gồm bảng audit. Service nghiệp vụ thêm bản ghi và cung cấp truy vấn đọc. Seed bảo trì có đường dọn dữ liệu demo dùng principal bảo trì. Đã sửa script để chạy trong cùng transaction với các quyền còn lại, loại bảng audit khỏi quyền CRUD chung, thu hồi quyền cũ rồi cấp lại `SELECT` và `INSERT`. [Script cấp quyền](../../../scripts/provision-pos-runtime.sql) · [AuditLogService](../../../apps/api-server/src/common/audit/audit-log.service.ts)

Commit `1d910d2` đã chạy hai lần trên PostgreSQL AMD64 có đủ 27 migration. Cả hai lần chỉ còn quyền đọc và thêm audit. Quyền trên đơn hàng và bảng migration giữ đúng như trước. Qua HTTPS của lab, Super Admin đọc được lịch sử IAM và yêu cầu kiểm thử ghi đúng một audit khớp request ID. Luồng MFA của Super Admin và đăng nhập bằng mật khẩu của bốn tài khoản mẫu đều đạt. Typecheck, lint và **1.391 ca Vitest** đạt. Thay đổi này nằm trong script cấp quyền DB, có thể áp bằng bước provision của quy trình phát hành. [Bằng chứng kiểm lại](build-inventory/audit-runtime-privileges-20261204.txt)

Chủ xử lý là vận hành VPS. Bản sửa đã qua hồi quy VPS ngày 04/12 gồm truy vấn metadata quyền hiệu lực, đọc audit với principal runtime và ghi một audit IAM mới qua API. Hệ thống thu log tách biệt vẫn là điều kiện riêng của `V16.4.3`. [Kết quả phát hành F-56](#chuyển-bản-vps-ngày-04122026)

## Gói chuyển bản chung từ worktree `1d910d2`

Gói `fnb-pos-hardening-1d910d2-linux-amd64.tar.gz` đưa hai image API/Caddy đã kiểm và bản sửa ACL F-56 vào một archive. Bước cập nhật ACL chạy trong transaction riêng, kiểm DB đích và quyền hiệu lực trước commit. Đã kiểm SHA-256 ngoài, danh sách 15 tệp, checksum từng tệp, platform và digest của hai image khi nạp lại từ chính archive. SHA-256 gói là `31fbe36db11d5cc9903ec1958e3f690581bbf73b65053508af053e91f63f9fb4`. [Bằng chứng gói](build-inventory/hardening-joint-cutover-20261204.txt)

Trong lab, khôi phục riêng bản sao trước thay đổi và đối chiếu số dòng tài khoản, audit và migration. Patch từ chối sai tên DB và chạy lặp thành công trên DB đích. Sau khi thay rồi quay lui cả hai image, năm phiên đã mở giữ được truy cập và làm mới cookie. Super Admin đọc được audit trên cả hai bản. Tùy chọn UI tạo trên ứng viên còn hiệu lực sau quay lui. PostgreSQL, ClamAV đã vá, volume DB, checksum 27 migration, CA của Caddy và quyền audit đã thu hẹp được giữ qua cả hai bước.

Gói đã được phát hành trong khung bảo trì ngày 04/12. Đợt vá Ubuntu trọng điểm F-55 diễn ra sau đó và có kết quả sau reboot. Các mục thiếu bằng chứng hạ tầng và thiết bị giữ trạng thái trong sổ.

### Đối chiếu với GitHub ngày 04/12/2026

HEAD local của nhánh `codex/pos-security-release-20261203` là `1d910d2` và khớp `sourceHead` của manifest gói. Ở thời điểm đối chiếu, nhánh này chưa tồn tại trên `origin`, còn `main` trên GitHub ở `76ea610`. Việc chuyển bản qua VNC dùng archive và digest của các image đã build từ commit local, nên trạng thái push GitHub độc lập với trạng thái chuyển VPS. Bộ báo cáo QA trong thư mục này là tài liệu làm việc cục bộ.

## Chuyển bản VPS ngày 04/12/2026

Gói `1d910d2` chuyển xong khoảng 02h36 (+07) qua VNC. Bản nén chuyển đến VPS chứa phần thay đổi OCI của hai image, SQL kiểm quyền và tệp thao tác. Các blob nền được lấy từ archive đã có trên VPS và xác minh theo digest. Hai digest sau nạp và sau chạy khớp manifest.

| Kiểm tra | Kết quả trên VPS |
|---|---|
| Sao lưu trước chuyển | Archive chốt quyền `0600`, 433.362 byte. Đã giải nén kiểm SHA-256 từng phần và restore dump vào PostgreSQL tạm cô lập. Số dòng tài khoản, đơn, audit và migration khớp dữ liệu trước khi đổi. Sau kiểm tra chỉ giữ `/root/fnb-pos-backups/fnb-pos-before-1d910d2.tar.gz`. |
| F-54 | Yêu cầu kiểm thử lỗi cú pháp nhận `400` với thông báo cố định. Dòng chẩn đoán API được che và đúng một sự kiện audit IAM khớp request ID. Kiểm này bao phủ API và DB audit trên VPS. |
| Caddy | 12/12 ca GET công khai đạt trên HTTP/1.1 và HTTP/2. Kiểm health, MDM ẩn danh, hai đường nội bộ, trang chủ và service worker. Cả hai giao thức không còn quảng bá HTTP/3. |
| F-56 | Tài khoản DB của API đọc và thêm audit được. Metadata xác nhận quyền sửa và xóa đã thu hồi. Ca audit mới của F-54 cũng xác nhận API vẫn ghi được. |
| F-14 và F-50 | Đối chiếu cấu hình trước và sau chuyển xác nhận một Super Admin đã cấp MFA và đúng bốn tài khoản thường trong danh sách password-only. Chính sách SSH hiệu lực giữ root/password và tắt keyboard-interactive. |
| Thiết bị quét và worker | PostgreSQL và ClamAV giữ cùng container, 27 migration giữ fingerprint. ClamAV `PONG`. Bot đang chạy và ba timer báo cáo/cảnh báo đều active. |

Giai đoạn làm nóng Caddy có một lượt bắt tay TLS lỗi trước khi health ổn định. Retry thành công và các ca công khai độc lập sau chuyển đều đạt. Đường nhận gói HTTPS tạm đã được gỡ, container nhận đã dọn và cổng thử truyền tạm không còn trong firewall. [Biên bản VPS và checksum](build-inventory/vps-cutover-1d910d2.txt)

**Trạng thái Goal.** F-55 đã hoàn tất tại `2d64a5a`. Hai ngoại lệ F-14/F-50 và 10 ca thiếu bằng chứng tạm dừng theo quyết định vận hành. [Danh sách 10 ca](#10-ca-kiểm-chứng-tạm-dừng)

## Chuyển nhật ký bảo mật sang nơi thu tách biệt trên lab ngày 04/12/2026

Lab chạy sender và collector riêng trên mạng Docker AMD64 nội bộ. Dữ liệu đầu vào gồm một dòng chẩn đoán thực do API ứng viên tạo bằng request giả và các mẫu tổng hợp. Cả hai hướng qua ca TLS chứng chỉ có tên ngoài danh sách. Phép thử RELP chấp nhận đường hợp lệ, giữ đúng request ID và hạn chế quyền đọc. Khi khởi động lại nơi nhận, sự kiện chờ chưa đến sau 25 giây trong lần thử này. Một ca khác quan sát tệp hàng đợi trên đĩa biến mất sau khi dừng relay trong lúc collector vẫn offline. Tài liệu của maintainer xác nhận cửa sổ RELP chưa được ACK có thể nằm trong bộ nhớ và mất khi relay restart. [Giới hạn đã ghi nhận của RELP](https://github.com/rsyslog/rsyslog/issues/5005)

Vector qua HTTPS đạt kiểm tên chứng chỉ hai chiều, giữ đúng request ID và chỉ lưu bốn trường `event`, `requestId`, `status`, `time`. Khi nơi nhận offline và relay bị buộc dừng, sự kiện chờ vẫn đến sau khi cả hai khởi động lại. Gửi lặp cùng sự kiện nhận xác nhận thành công và nơi nhận chỉ giữ một bản ghi cho request ID đó. Collector giả trả thành công sau khi đồng bộ dữ liệu vào đĩa. [Bằng chứng lab](build-inventory/remote-audit-transport-20261204.txt) · [Vector HTTP sink](https://vector.dev/docs/reference/configuration/sinks/http/) · [Cơ chế xác nhận](https://vector.dev/docs/architecture/guarantees/)

`V16.4.3` vẫn chờ bằng chứng môi trường thật. Lab mới bao phủ nhóm lỗi HTTP đã thu gọn. Việc nghiệm thu cần chốt nơi nhận tách khỏi quyền quản trị ứng dụng, quyền người đọc, thời hạn lưu và quy tắc chuyển log cho các sự kiện bảo mật còn lại. Sau khi cấu hình, gửi một sự kiện thử theo phạm vi đã duyệt, đối chiếu ID ở hai đầu và kiểm cảnh báo khi hàng đợi bị nghẽn.

## Đối chiếu dữ liệu gửi cho nhà cung cấp ở AI-06

| Tuyến | Dữ liệu mã nguồn cho phép gửi | Bằng chứng còn cần |
|---|---|---|
| Web POS → Gemini API | Câu hỏi hiện tại, tối đa sáu lượt ngữ cảnh đã lưu, ngữ cảnh chuyển từ Local AI, vai trò chức năng và kết quả tool theo quyền, gồm số liệu đơn, lịch và bảng lương nếu có quyền tương ứng. | Xác nhận từng project của khóa Web POS và khóa dự phòng. Đối chiếu billing, nhật ký, chia sẻ dữ liệu và nhóm dữ liệu được duyệt. |
| Bot nghiệp vụ → Gemini API | Câu hỏi hiện tại, tối đa ba cặp hỏi đáp trước, đoạn trả lời được trích tối đa 600 ký tự, chỉ dẫn và kết quả tool nghiệp vụ. | Xác nhận project của bot, quyết định cho từng nhóm ngữ cảnh và kết quả tool. Nhãn quota trong cấu hình bot chưa chứng minh billing. |
| Bot nghiệp vụ → Telegram | Chat đã cấu hình, nội dung phản hồi và ID tin để trả lời. Mã trả hồ sơ nhân viên có nhánh gửi họ tên, ngày vào làm, số điện thoại và tài khoản ngân hàng. Bot cũng dùng chat ID và message ID cho các hành động tương ứng. | Xác nhận chat riêng hay nhóm, vai trò và thành viên có quyền xem, nhóm trường được duyệt, thời hạn giữ và quy trình xóa tin. |
| Cảnh báo API → Telegram | Nhãn dịch vụ, route và handler theo cấu hình, số liệu vận hành, IP và request ID nếu có. | Xác nhận chat vận hành, các vai trò được nhận, chính sách trường IP và thời hạn giữ. |

Google phân biệt Gemini API qua project có Cloud Billing hoạt động và dịch vụ không trả phí về cách sử dụng dữ liệu. Chính sách giám sát lạm dụng công bố cửa sổ 55 ngày cho prompt, ngữ cảnh và output. Nhật ký tùy chọn của AI Studio có cài đặt retention riêng. Dataset được lưu từ log có vòng đời khác. Cần đối chiếu từng project để xác định cài đặt hiệu lực. Telegram mô tả lưu lịch sử cloud chat và yêu cầu nhà phát triển bot có quy trình lưu, xóa dữ liệu. Các tài liệu nhà cung cấp chưa chứng minh cài đặt riêng của quán. [Điều khoản Gemini API](https://ai.google.dev/gemini-api/terms) · [Giám sát lạm dụng](https://ai.google.dev/gemini-api/docs/usage-policies) · [Chính sách log AI Studio](https://ai.google.dev/gemini-api/docs/logs-policy) · [Quyền riêng tư Telegram](https://telegram.org/privacy) · [Điều khoản bot](https://telegram.org/tos/bot-developers)

Nguồn đối chiếu code gồm client Gemini Web POS, client Gemini của bot, renderer hồ sơ nhân viên và dịch vụ cảnh báo Telegram. Phần này đồng thời làm rõ chính sách dữ liệu ở `V14.2.4` và đích cảnh báo ở `V16.2.3`. [Client Web POS](../../../apps/api-server/src/modules/ai-assistant/gemini-multipool.service.ts) · [Client bot](../../../scripts/monitoring/lona_bot/ai/gemini_client.py) · [Hồ sơ nhân viên](../../../scripts/monitoring/lona_bot/handlers/local_entities.py) · [Cảnh báo API](../../../apps/api-server/src/common/monitoring/telegram-alert.service.ts)
