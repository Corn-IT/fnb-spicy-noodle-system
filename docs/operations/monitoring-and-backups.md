# Giám sát, bot nghiệp vụ và sao lưu

Trên VPS, stack web/API/PostgreSQL chạy theo Compose gốc. Giám sát host do systemd điều phối. Bot nghiệp vụ và các job báo cáo có thêm một file Compose, dùng chung image Python với danh tính riêng cho từng công việc. [Installer systemd](../../scripts/monitoring/install-vps-monitoring.sh) · [Compose nghiệp vụ](../../scripts/monitoring/compose.business.yml)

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
