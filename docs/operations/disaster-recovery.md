# Disaster Recovery Runbook — khôi phục POS từ Cloudflare R2

Chủ dự án điều phối phục hồi Web/Caddy, API và PostgreSQL. Khi có sự cố, bắt đầu ở bước 1. Khi diễn tập, chọn kịch bản theo [lịch kiểm thử](#lich), thực hiện các bước 1–5 và 7, rồi lưu [biên bản](#bien-ban). **Diễn tập dừng trước khi chuyển lưu lượng.** [Kết quả ngày 21/12/2026](../qa/disaster-recovery-2026-12-21.md) là số đo tham khảo cho môi trường đã chuẩn bị sẵn.

<a id="lich"></a>
## Lịch kiểm thử và mục tiêu

| Khi nào | Chủ dự án thực hiện | Bằng chứng cần lưu |
|---|---|---|
| Sau mỗi lịch sao lưu 00:15 giờ Việt Nam | Kiểm tra kết quả timer, thời điểm dump, object R2 và cảnh báo. Nếu máy tắt lúc chạy, kiểm tra ngay khi máy trở lại vì `Persistent=false`. | Ngày đủ/thiếu, lỗi và cách xử lý |
| Tuần đầu mỗi tháng, ngoài giờ bán | Phục hồi từ bản đêm mới nhất vào lab trống, kiểm dữ liệu và chạy toàn bộ bảng smoke test. | Biên bản, thời gian các bước, kết quả dọn lab |
| Trước thay đổi lớn về schema, xác thực hoặc hạ tầng backup | Thử bản phục hồi với phiên bản tương thích trước. Nếu cần đánh giá nâng cấp, dùng bản sao lab thứ hai và kế hoạch migration riêng. Kiểm lại sau bản sao lưu đầu tiên của phiên bản mới. | Phiên bản, khả năng quay lui, kết quả trước/sau |
| Mỗi quý hoặc khi đổi nhà cung cấp | Diễn tập mất VPS trên host thử mới, gồm cấp máy, khôi phục bí mật thử, dựng image, TLS và định tuyến thử. | Thời gian từ báo sự cố đến khi người dùng thử truy cập được |

Lịch diễn tập do chủ dự án chủ động thực hiện. Không có cron, timer hoặc workflow restore tự động đi kèm tài liệu này.

- **RPO mục tiêu ≤ 24 giờ.** Tính khoảng cách từ thời điểm sự cố đến thời điểm dữ liệu của bản tốt gần nhất. Dùng thời điểm chụp dữ liệu, không dùng thời điểm sao chép object. Nếu chỉ biết giờ bắt đầu dump, ghi rõ đây là ước tính. Nếu vượt mục tiêu, báo ngay mức mất dữ liệu có thể xảy ra.
- **RTO đề xuất** ≤ 5 phút khi có sẵn máy và image, ≤ 15 phút khi cần build lại, ≤ 60 phút khi mất VPS. Đây là mục tiêu để đánh giá, chưa phải cam kết. Đo từ lúc phát hiện gián đoạn đến khi truy cập được và các kiểm tra thiết yếu đạt. Tính cả thời gian chờ, sửa lỗi và thử lại. Ghi tách thời gian kỹ thuật trong lab, bắt đầu trước khi lấy R2, kết thúc sau kiểm tra cuối. Không lấy thời gian nạp SQL làm RTO.

## 1. Xác định phạm vi và ngăn ghi nhầm

1. Ghi giờ bắt đầu, triệu chứng và ảnh hưởng. Nếu chỉ hỏng Web/API và DB còn tốt, ưu tiên [quay lui image tương thích](git-and-vps-deployment.md#sau-khi-pull-một-bản-mới). Không ghi đè DB tốt bằng dump cũ.
2. Khi mất hoặc hỏng dữ liệu, xác định mốc cuối còn tin cậy. Trong sự cố thật, xin duyệt trước khi chặn ghi, giữ nguyên hệ thống cũ và bảo toàn bản sao hiện trạng nếu có thể. Ghi riêng đơn hàng, thanh toán và nhập kho phát sinh sau mốc phục hồi để đối soát.
3. Dùng máy thử riêng hoặc Docker context local riêng. Đặt tên tài nguyên theo mã lượt thử, dùng mạng `--internal`, volume mới hoặc tmpfs đủ chỗ. Xác minh context, network, mount, dung lượng và không có tuyến ra ngoài. Chỉ mở Web trên loopback, không công khai API hay PostgreSQL. Không dùng volume, socket ứng dụng, DNS, file env, endpoint, tài khoản hoặc chứng chỉ production.
4. Chuẩn bị image và công cụ trước khi đưa dữ liệu vào lab. Nếu build, lấy đúng SHA tương thích từ hồ sơ phát hành, dùng `umask 022` cho source, `077` cho thư mục bí mật và dump ngoài repo. Dùng [Dockerfile Web](../../Dockerfile.caddy), [API](../../apps/api-server/Dockerfile) và [PostgreSQL](../../Dockerfile.postgres). Ghi lại digest và kiến trúc máy. Đặt khóa JWT, QR, MFA và [TLS nội bộ](../../scripts/provision-internal-tls.sh) riêng. Không chuyển hướng DNS thật.
5. Tắt bot, timer, SMTP, Web Push, máy in, két, thanh toán và các tích hợp ra ngoài. Chặn egress cả trình duyệt thử, dùng profile mới, không cho service worker hoặc WebSocket kết nối ngoài lab. Chỉ tiến trình lấy backup được đọc R2 qua kênh đã xác thực. **Dừng nếu chưa chứng minh được cách ly.**

## 2. Chọn và xác minh bản sao

- Xem [nguồn backup](monitoring-and-backups.md). Liệt kê đủ các trang object dưới prefix của job đêm, mặc định `daily/`. Lọc đúng tên `fnb_pos_YYYYMMDD_HHMMSS_<8 ký tự hex>.sql.gz` theo [script](../../scripts/monitoring/nightly-backup.py). Chọn theo thời điểm dump giờ Việt Nam, trước sự cố nếu dữ liệu bị hỏng. Loại bản tạm, bản thủ công và `milestones/day0/`. Không chọn theo LastModified toàn bucket.
- Dùng quyền đọc tối thiểu. Ghi key, phiên bản object nếu có, kích thước và SHA-256. Tải một lần vào vùng riêng. So với checksum tin cậy khi sao lưu hoặc bản local cùng tên nếu còn. Nếu mất cả VPS và không có checksum độc lập, ghi nhận hạn chế này và yêu cầu quyết định trước khi dùng cho production. Không coi ETag là SHA-256.
- Kiểm tra gzip, tiêu đề và dấu kết thúc dump PostgreSQL. Không in dữ liệu hay token. Nếu sai checksum hoặc hỏng dump, giữ bằng chứng, chọn bản tốt liền trước và tính lại RPO. Không sửa dump để bỏ qua lỗi.

## 3. Restore PostgreSQL và kiểm tra trước khi mở ứng dụng

Dựng PostgreSQL 16 trống với `unaccent`, TLS và cấu hình xác thực tương thích. Tạo DB trống, không chạy seed hoặc tự động migrate. Sau khi kiểm tra đích, có thể dùng đoạn Bash dưới đây cho lab Docker. Đặt `DR_CONTEXT` là context local chuyên dụng, `DR_PG` là container mới có nhãn `fnb.dr=isolated`, `DR_DUMP` là đường dẫn bản nén và `DR_SHA256` là checksum đối chứng. Đoạn lệnh chỉ nhận DB `fnb_pos` trống trong container thử, chạy qua Unix socket.

```bash
(
  set -euo pipefail
  unset DOCKER_HOST DOCKER_CONTEXT
  : "${DR_CONTEXT:?}" "${DR_PG:?}" "${DR_DUMP:?}" "${DR_SHA256:?}"
  [[ $(docker context inspect "$DR_CONTEXT" -f '{{.Endpoints.docker.Host}}') == unix://* ]] || exit 1
  dc=(docker --context "$DR_CONTEXT")
  id=$("${dc[@]}" inspect --type container -f '{{.Id}}' "$DR_PG") || exit 1
  [[ $("${dc[@]}" inspect -f '{{index .Config.Labels "fnb.dr"}}' "$id") == isolated ]] || exit 1
  net=$("${dc[@]}" inspect -f '{{.HostConfig.NetworkMode}}' "$id") || exit 1
  [[ $("${dc[@]}" network inspect -f '{{.Internal}}' "$net") == true ]] || exit 1
  [[ $("${dc[@]}" inspect -f '{{len .NetworkSettings.Networks}}' "$id") == 1 ]] || exit 1
  [[ $(shasum -a 256 < "$DR_DUMP" | awk '{print $1}') == "$DR_SHA256" ]] || exit 1
  gzip -t "$DR_DUMP" || exit 1
  db=("${dc[@]}" exec -i -u postgres "$id" psql -X -h /var/run/postgresql -U postgres -d fnb_pos -v ON_ERROR_STOP=1)
  [[ $("${db[@]}" -Atc "SELECT count(*) FROM pg_tables WHERE schemaname='public'") == 0 ]] || exit 1
  gzip -dc "$DR_DUMP" | "${db[@]}" --single-transaction -f -
)
```

Nếu bất kỳ lệnh nào lỗi, bỏ DB thử đó và tạo lại DB trống. Không tiếp tục trên trạng thái nạp dở. Đối chiếu trước khi thay đổi tài khoản thử hoặc khởi động API có thể phát sinh ghi.

- Xuất lại bằng `pg_dump --no-owner --no-privileges` cùng phiên bản và múi giờ UTC. So danh sách bảng, cột, số dòng và tập hash SHA-256 từng dòng trong mỗi khối `COPY`, giữ số lần xuất hiện, bỏ qua thứ tự. So cả giá trị và cờ `is_called` trong từng `setval`. Không so trực tiếp hai tệp SQL nén.
- So từng tên và checksum migration hoàn tất trong `_prisma_migrations` với `migration.sql` tại SHA đã chọn. Điều tra mọi lần lỗi hoặc rollback. Không cố định số bảng hay số migration theo biên bản cũ.
- Các truy vấn sau chạy trên bản phục hồi cô lập trước khi tạo giao dịch. Kết quả mong đợi đều bằng 0. Điều tra sai lệch trước khi tiếp tục.

```sql
BEGIN READ ONLY;
SELECT count(*) FROM pg_constraint WHERE connamespace='public'::regnamespace AND NOT convalidated;
SELECT count(*) FROM pg_index WHERE NOT indisvalid OR NOT indisready;
SELECT count(*) FROM order_items i LEFT JOIN orders o ON o.id=i.order_id WHERE o.id IS NULL;
SELECT count(*) FROM orders WHERE status='PAID' AND total_amount <> cash_amount + transfer_amount;
SELECT count(*) FROM orders WHERE
  (order_type='DINE_IN' AND (table_id IS NULL OR takeaway_number IS NOT NULL)) OR
  (order_type='TAKEAWAY' AND (table_id IS NOT NULL OR takeaway_number IS NULL));
SELECT count(*) FROM (SELECT category, normalized_name FROM master_data
  GROUP BY category, normalized_name HAVING count(*) > 1) AS duplicates;
SELECT count(*) FROM dining_tables t LEFT JOIN orders o ON o.id=t.active_order_id
  WHERE t.active_order_id IS NOT NULL AND (o.id IS NULL OR o.table_id IS DISTINCT FROM t.id
    OR o.status IN ('PAID','VOIDED') OR o.table_seat_state <> 'SEATED');
COMMIT;
```

## 4. Khởi động API và Web

1. Dump không mang theo đầy đủ role và quyền. Dùng [script cấp quyền](../../scripts/provision-pos-runtime.sql) trên DB mới, cấp `FNB_RUNTIME_DB_PASSWORD` riêng trong tiến trình chạy script. API chỉ dùng `fnb_runtime`, xác nhận TLS với PostgreSQL. Kiểm tra cả `FNB_DATABASE_URL` và `DATABASE_URL` theo [cấu hình](runtime-configuration.md).
2. Trong lab, dùng tài khoản thử với mật khẩu và TOTP mới trên bản sao sau khi đối chiếu. Không cần đưa khóa thật vào lab. Khi phục hồi thật, lấy đúng `FNB_MFA_ENCRYPTION_KEY` và bí mật cần thiết từ nơi lưu độc lập đã duyệt. Nếu mất khóa, dừng và lập phương án phục hồi xác thực riêng. Không vô hiệu MFA hàng loạt.
3. [Kiểm tra Handbook](git-and-vps-deployment.md#kiểm-tra-handbook-trước-khi-chuyển-phiên-bản) bằng user runtime không phải root trên đúng image. Nếu lỗi quyền, kiểm tra quyền đọc file và quyền đi qua thư mục trong source, build lại và kiểm lại. Không đổi user sang root.
4. Ghi hai ID mục tiêu trước khi khởi động API rồi Caddy trong mạng thử. [Đối chiếu image thực tế](git-and-vps-deployment.md#đối-chiếu-image-đang-phục-vụ-với-git) trên đúng lab trước khi smoke test. Khi dùng `start-web-api.sh`, truyền cặp ID đã duyệt và lưu kết quả kiểm tra tự động. Nếu dùng Docker trực tiếp, lấy ID container từ lượt chạy thay cho Compose để kiểm tra thủ công. Dùng tên DNS nội bộ khớp chứng chỉ, IP proxy tin cậy và origin trùng URL Web của lab. Kiểm tra Web `/` trả 200 và tải được ứng dụng. Qua Caddy, `GET /api/v1/health` phải trả 200, `status=ok` và `database=connected`. Ghi thời điểm sẵn sàng và số lần restart.

## 5. Smoke test trên bản sao

Dùng [Playwright CLI](../development/testing.md) và [hợp đồng API](../api/http-api.md) với URL lab đã xác nhận. Bài test dựa trên DB seed có thể giả định tài khoản hay dữ liệu khác. Không chạy cả bộ trên bản dump nếu chưa kiểm tra các giả định. Ghi số liệu nền trước khi tạo đơn, không phát lệnh in hoặc mở két thật.

| Luồng | Điều kiện đạt |
|---|---|
| Đăng nhập và phân quyền | Web đăng nhập bằng mật khẩu và TOTP thử, tải sơ đồ POS. API thiếu token trả 401. |
| Menu và quản trị | Tra bàn, menu nhân viên và menu QR; dashboard, Handbook, MDM và xem trước kết ca trả thành công. |
| Đổi bàn | Tạo hai đơn tại hai bàn trống. SWAP đổi đúng hai ID đơn đang hoạt động. |
| Bếp và tạm tính | Lần tách đầu có phiếu, lần hai không thêm món trả danh sách rỗng. Tạm tính vẫn giữ bàn. |
| Thanh toán | Thanh toán tiền mặt, giữ bàn rồi trả bàn. Thanh toán đơn còn lại. Hai bàn trở về AVAILABLE. |
| Mang về và QR | Tạo và thu đơn mang về. Đặt qua QR, duyệt, tách bếp và thu tiền. |
| Chuẩn hóa MDM | Tạo đơn vị mới, tạo trùng khác dấu trả 409. |
| Đối soát | Bốn đơn thử đều PAID. Tiền bán tiền mặt và tiền két dự kiến tăng đúng tổng bốn đơn, chuyển khoản không đổi. Không chốt ca thật. |

Chạy lại các truy vấn bước 3, kiểm health và restart count. Chỉ kết luận đạt khi không có sai lệch chưa giải thích. Lưu cả lần lỗi và thời gian can thiệp.

## 6. Chỉ khi có sự cố thật và được duyệt chuyển hệ thống

Giữ ứng dụng cũ ngừng ghi. Không đưa DB đã chạy giao dịch thử vào production. Dùng đích sạch và snapshot đã duyệt, khôi phục lại, kiểm tra dữ liệu và quyền, xác nhận khóa thật, TLS, DNS, assets và tích hợp. Đối soát phần dữ liệu thiếu với chủ quán trước khi mở bán. Chỉ cho một hệ thống ghi. Chuyển lưu lượng theo [quy trình VPS](git-and-vps-deployment.md), theo dõi lỗi và mở lại từng tích hợp, timer, bot. Nếu lỗi, khóa ghi đích mới, giữ bằng chứng và đối soát mọi ghi phát sinh trước khi quyết định quay lui. Không chuyển ngược mù quáng khi hai DB đã khác nhau.

## 7. Kết thúc và dọn lab

Lưu biên bản đã ẩn thông tin nhạy cảm. Dừng proxy, đóng kết nối, xóa theo tên/ID đúng container, volume, mạng, image riêng, tệp tạm, chứng chỉ, khóa và hồ sơ trình duyệt của lượt thử. Không dùng prune toàn cục. Xác minh không còn listener, dữ liệu hoặc tiến trình thử và không có thay đổi ở nguồn. Nếu có lỗi hoặc vượt mục tiêu, ghi người phụ trách, hạn sửa, hẹn diễn tập lại và giữ trạng thái chưa đạt đến khi kiểm lại.

<a id="bien-ban"></a>
## Mẫu biên bản cho từng lượt

| Trường | Nội dung cần ghi |
|---|---|
| Phạm vi | Ngày giờ và múi giờ, người phụ trách, kịch bản, mục tiêu, điều kiện có sẵn |
| Nguồn | Thời điểm dữ liệu, key, kích thước, SHA-256, nguồn đối chứng, tuổi dữ liệu |
| Môi trường | Commit, phiên bản và digest image, kiến trúc, cách ly mạng/DB, khóa thử |
| Mốc thời gian | Bắt đầu, lấy backup, DB sẵn sàng, restore, đối chiếu, health, smoke, kết thúc |
| Kiểm chứng | Bảng/dòng/sequence, migrations, truy vấn lỗi, từng luồng và đối soát |
| Quyết định | Đạt/chưa đạt, thời gian thực tế và giới hạn, sự cố, hành động, lịch thử lại |
| Dọn dẹp | Tài nguyên đã xóa, xác minh nguồn không đổi, người xác nhận |

Không lưu dump, nội dung đơn, dữ liệu nhân viên, mã QR, token, DSN hay khóa vào Git, Graphify hoặc biên bản.
