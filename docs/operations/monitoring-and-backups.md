# Giám sát, bot nghiệp vụ và sao lưu

Trên VPS, stack web/API/PostgreSQL chạy theo Compose gốc. Giám sát host do systemd điều phối. Bot nghiệp vụ và các job báo cáo có thêm một file Compose, dùng chung image Python với danh tính riêng cho từng công việc. [Installer systemd](../../scripts/monitoring/install-vps-monitoring.sh) · [Compose nghiệp vụ](../../scripts/monitoring/compose.business.yml)

## Kiểm tra chỉ đọc Web, API và container

Chạy [runtime_status.py](../../scripts/monitoring/runtime_status.py) ngay trên host cần kiểm tra, với Python 3.9+, curl và Docker CLI trỏ tới daemon local. Xác nhận `docker context show`, `DOCKER_HOST`, nhãn project và tên miền đúng môi trường. Không dùng daemon từ xa vì loopback là máy chạy script. Không cần nạp `.env`, chạy Compose hoặc khởi động lại dịch vụ.

Từ thư mục dự án, đặt `DOMAIN` là hostname TLS, `PROJECT` là giá trị nhãn `com.docker.compose.project`. Dùng hai ID đầy đủ `sha256:` kèm 64 ký tự hex đã ghi riêng cho API và Web trong biên bản phát hành. Hai dịch vụ có thể dùng revision khác nhau. Không lấy ID đang chạy hoặc tag `latest` làm chuẩn.

```bash
FNB_EXPECTED_API_ID="${API_ID:?}" FNB_EXPECTED_WEB_ID="${WEB_ID:?}" \
  python3 scripts/monitoring/runtime_status.py --project "${PROJECT:?}" \
  --domain "${DOMAIN:?}" --require clamav --require biz-bot
```

Khi chưa có ID chuẩn, chỉ thu thập trạng thái bằng lệnh sau. Với VPS có đủ năm dịch vụ, giữ cả hai `--require` để phát hiện bot hoặc ClamAV bị thiếu.

```bash
env -u FNB_EXPECTED_API_ID -u FNB_EXPECTED_WEB_ID \
  python3 scripts/monitoring/runtime_status.py --project "${PROJECT:?}" \
  --domain "${DOMAIN:?}" --require clamav --require biz-bot
```

- Kiểm tra mỗi dịch vụ có đúng một container `running`, kể cả khi Docker còn lưu container đã dừng. API, PostgreSQL và ClamAV phải `healthy`. Caddy và bot có thể không khai báo healthcheck. Nếu có thì phải đạt. Chỉ bỏ `--require` tương ứng khi môi trường không dùng dịch vụ đó. Nếu vẫn có container thì script vẫn kiểm tra. Không tính job bảo trì hoặc báo cáo chạy một lần.
- Đọc `.Image`, trạng thái, health và số lần restart. Restart là số đếm của container hiện tại, không tự làm kiểm tra thất bại. So sánh với lần kiểm tra trước để điều tra tăng bất thường.
- Gọi GET `/` và `/api/v1/health` qua DNS rồi qua `127.0.0.1`, giữ hostname TLS. Mặc định cổng 443, đổi bằng `--port`. Mỗi yêu cầu tối đa 10 giây, không dùng proxy, không theo redirect, xác minh chứng chỉ. Cả bốn phải trả 200, hai phản hồi API phải có `status=ok` và `database=connected`. Kiểm tra này không thay thế đăng nhập và smoke test.
- Mã `0` khi khớp cả hai ID và mọi kiểm tra đạt. Mã `1` khi có lỗi vận hành hoặc lệch ID, kể cả lúc thiếu chuẩn đối chiếu. Mã `2` khi thiếu cả hai ID nhưng các phép đo khác đạt (`UNVERIFIED`), hoặc đầu vào không hợp lệ. Chỉ truyền một ID hoặc truyền sai định dạng sẽ dừng trước khi truy vấn.
- Script chỉ dùng `docker ps`, `docker container inspect` và GET HTTPS. Không ghi trạng thái monitoring hoặc gửi Telegram. Khi có lỗi, ghi nhận thời điểm UTC, ID và kết quả, báo chủ dự án, không tự chạy script deploy để sửa.

## Tra tiến trình và lịch chạy

| Unit hoặc service | Lịch trong installer | Công việc |
|---|---|---|
| `fnb-docker-watcher.service` | Liên tục | Đọc sự kiện Docker và báo thay đổi trạng thái container. |
| `fnb-health-probe.timer` | Lần đầu sau boot 45 giây, sau đó mỗi 60 giây | Kiểm health API, tài nguyên và hạn TLS nội bộ. |
| `fnb-hourly-report.timer` | Đầu mỗi giờ theo đồng hồ systemd trên host | Tổng hợp báo cáo hạ tầng. |
| `fnb-docker-prune.timer` | Chủ nhật 04:00 giờ Việt Nam | Dọn tài nguyên Docker theo bộ lọc trong script. [Phạm vi dọn](../../scripts/monitoring/docker-prune.sh) |
| `fnb-nightly-backup.timer` | 00:15 hằng ngày, giờ Việt Nam | Sao lưu PostgreSQL tự động: giữ 14 ngày trong `backups/daily/` và đẩy R2 giữ 30 ngày qua Lifecycle Rule. [Script sao lưu đêm](../../scripts/monitoring/nightly-backup.py) |
| `fnb-telegram-bot.service` | Liên tục | Nhận lệnh vận hành. Lệnh sao lưu thủ công kiểm quyền của người gửi. |
| `fnb-biz-bot.service` / `biz-bot` | Tiến trình nhận lệnh | Xử lý câu hỏi nghiệp vụ. Dùng socket nội bộ và kết nối PostgreSQL riêng cho phần được cấp quyền đọc. |
| `fnb-daily-biz-report.timer` / `biz-daily` | 23:00 hằng ngày, giờ Việt Nam | Lấy dữ liệu tổng hợp và xuất báo cáo ngày. |
| `fnb-weekly-biz-report.timer` / `biz-weekly` | Chủ nhật 23:05, giờ Việt Nam | Xuất báo cáo tuần bằng client weekly. |
| `fnb-biz-alert-probe.timer` / `biz-alert` | Lần đầu sau boot 60 giây, sau đó mỗi 120 giây | Kiểm điều kiện cảnh báo và lưu trạng thái để xử lý các lượt tiếp theo. |

## Khi đã pull thay đổi về bot hoặc monitoring

1. Xác định unit và image bị tác động. Với bot nghiệp vụ, xem entrypoint trong Compose và file Python tương ứng. Cấu hình bot hạ tầng nằm ở `/etc/fnb-monitor.env`. Bot nghiệp vụ dùng `/etc/fnb-biz-bot.env`. Job daily, weekly, alert dùng `/etc/fnb-biz-report.env` và tệp xác thực riêng cho từng client.
2. Kiểm worker có đúng socket, quyền đọc thư mục và thông tin xác thực khớp hash cấu hình phía API. Installer chỉ thực hiện phần provision role đọc và dựng image nghiệp vụ khi bốn file xác thực bot/daily/weekly/alert đã sẵn sàng. [Phân quyền API nội bộ](../../apps/api-server/src/common/monitoring/internal-biz-access.ts) · [SQL cấp quyền](../../scripts/monitoring/setup-bot-readonly-role.sql)
3. Nếu thay unit hoặc timer, triển khai unit mới theo installer. Dùng `systemctl list-timers --all 'fnb-*'` để xem lần chạy kế tiếp, `systemctl cat fnb-health-probe.service` để xem entrypoint và `journalctl -u fnb-health-probe.service -n 40 --no-pager` để đọc kết quả. Với bot, kiểm đúng unit và file báo cáo theo lịch.
4. Kiểm đường đọc dữ liệu bằng báo cáo in ra terminal. Chạy trong checkout có đúng bộ file Compose và tệp env quản trị. Lệnh sau xuất báo cáo ngày ra stdout. [Chương trình báo cáo](../../scripts/monitoring/daily-biz-report.py)

   ```bash
   docker compose -f docker-compose.yml -f scripts/monitoring/compose.business.yml run --rm --no-deps -T biz-daily scripts/monitoring/daily-biz-report.py --mode daily --stdout
   ```

## Phân biệt các nguồn sao lưu

- **Backup R2.** Job tạo dump PostgreSQL nén, kiểm gzip, tính SHA-256, tải lên R2 rồi tải lại để đối chiếu nội dung. Môi trường chạy cần PostgreSQL client, AWS CLI, gzip, sha256sum, CA và thông tin truy cập R2. Tìm object theo key trả về từ job. Compose gốc khai báo năm service và không cài lịch gọi script backup R2. [Script R2](../../scripts/backup.sh) · [Compose gốc](../../docker-compose.yml)
- **Backup tự động hằng đêm (Local + Cloudflare R2).** Unit `fnb-nightly-backup.timer` chạy `00:15` giờ Việt Nam (`Persistent=false`), gọi `nightly-backup.py` để tạo dump nguyên tử trong `backups/daily/`, kiểm `gzip -t` + SHA-256, xoay vòng 14 ngày trên VPS (không chạm bản Day-0 và `/backup` thủ công), đẩy lên prefix `daily/` trên Cloudflare R2 (thông tin kết nối trong `/etc/fnb-backup-r2.env`, quy tắc hết hạn 30 ngày cấu hình trên R2), rồi báo kết quả qua Telegram. [Script sao lưu đêm](../../scripts/monitoring/nightly-backup.py)
- **Lệnh backup thủ công của bot hạ tầng.** Handler tạo file `backup_manual_*.sql.gz` trong thư mục `backups/` của checkout. Kiểm nơi lưu theo loại job khi tìm bản phục hồi. [Handler của bot](../../scripts/monitoring/telegram-command-bot.py)

Bản mốc Day-0 đã được sao chép sang `milestones/day0/`. Ngày 21/12/2026, bản này không có header hết hạn trong khi bản gốc ở `daily/` có. Khi rà soát, kiểm tra lại lifecycle và checksum của cả hai nếu còn, không mặc định bản mốc được giữ vĩnh viễn.

Theo [Disaster Recovery Runbook](disaster-recovery.md), kiểm tra bản đêm hằng ngày và diễn tập phục hồi hằng tháng. Nếu thiếu object R2, đối chiếu log và bản local, báo lỗi sao lưu ngoài máy, ghi tuổi bản tốt cuối cùng. Không chạy bù hay thay lịch trong lúc kiểm tra chỉ đọc.
