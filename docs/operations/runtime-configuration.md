# Cấu hình của từng tiến trình

Cùng một tên biến có thể được đọc ở bước build, khi Compose thay giá trị trong YAML, hoặc khi tiến trình Node/Python khởi động. Khi một cấu hình mới chưa có tác dụng sau khi pull, xác định chỗ đọc biến trước khi dựng lại dịch vụ.

| Nơi đặt | Người đọc | Sau khi đổi |
|---|---|---|
| `.env` ở root, môi trường shell | Compose thay biến trong YAML, gồm domain, mật khẩu khởi tạo PostgreSQL, mạng và đường dẫn mount | Kiểm `docker compose --profile maintenance config --quiet`, tạo lại service liên quan khi triển khai. |
| `.env.production` | `api-server` qua `env_file` | Tạo lại container API để nhận môi trường mới. Các biến cùng tên đặt trực tiếp trong `services.api-server.environment` có giá trị cụ thể theo Compose. |
| `.env.maintenance` | Job `db-maintenance` | Lần chạy maintenance tiếp theo đọc DSN của principal bảo trì. Kiểm host PostgreSQL và CA trong container. |
| `apps/web-app/.env` khi phát triển, build args `VITE_*` của Dockerfile Caddy khi đóng gói | Vite đưa URL vào bundle frontend. Khi bỏ trống trong trình duyệt, web lấy origin của trang. | Dựng lại web/Caddy khi đổi URL đã đóng gói. |
| `apps/api-server/.env` khi phát triển | Nest, Prisma CLI và seed, theo thư mục chạy và Prisma config | Khởi động lại API hoặc chạy lại lệnh CLI với đúng môi trường. |
| `/etc/fnb-monitor.env`, `/etc/fnb-biz-*.env` | systemd và các worker trong Compose nghiệp vụ | Đối chiếu file được unit/worker tham chiếu rồi chạy lại đúng job hoặc service. |

Nguồn cấu hình là [Compose](../../docker-compose.yml), [Dockerfile web](../../Dockerfile.caddy), [đọc URL frontend](../../apps/web-app/src/config/env.ts), [schema môi trường Nest](../../apps/api-server/src/config/env.config.ts) và [cấu hình Prisma](../../apps/api-server/prisma.config.ts).

## Các nhóm thường gặp khi bàn giao

- **Kết nối DB.** Backend đọc `FNB_DATABASE_URL` trước `DATABASE_URL`. Bên trong Compose, PostgreSQL có hostname `postgres`. API dùng role runtime. Job migration dùng principal riêng. DSN cho production phải phù hợp chứng chỉ và CA được mount. [Kiểm TLS](../../apps/api-server/src/common/prisma/postgres-tls.ts)
- **Phiên nhân viên, QR và MFA.** `FNB_JWT_SECRET` hoặc `JWT_SECRET` tối thiểu 64 ký tự. Hai TTL mặc định là 15 phút và 7 ngày. `FNB_TOKEN_ISSUER` nhận URL của hệ thống. Nếu cấu hình khoá QR riêng thì dùng tối thiểu 64 ký tự và khác khoá nhân viên. Production yêu cầu `FNB_MFA_ENCRYPTION_KEY` gồm 64 ký tự hex cho 32 byte. Khi cập nhật host, giữ đúng khoá đang mã hoá TOTP của quán. [Kiểm đầu vào](../../apps/api-server/src/config/env.config.ts) · [Issuer](../../apps/api-server/src/common/security/token-keys.ts)
- **LAN và két.** Cấu hình địa chỉ được phép ở API bằng `FNB_LAN_PRINTER_ENDPOINTS`. Chỉ định đúng máy có két qua `FNB_LAN_CASH_DRAWER_ENDPOINT` khi dùng nhiều đích. Thiết lập driver ở trình duyệt máy POS và danh sách đích mà máy chủ chấp nhận có tác dụng ở hai đầu khác nhau. [LAN service](../../apps/api-server/src/modules/pos/thermal-lan-print.service.ts)
- **Quét ảnh.** `FNB_IMAGE_SCAN_DIR` chọn thư mục host, Compose mount cho API và ClamAV. API đọc `FNB_IMAGE_SCAN_SOCKET` bên trong container. Khi upload hoặc đọc ảnh cũ bị 503, kiểm daemon, quyền socket và chữ ký. [Bộ quét](../../apps/api-server/src/common/security/image-scan.ts)
- **Web Push.** Khi cấp cặp khoá qua môi trường, dùng `FNB_VAPID_PUBLIC_KEY`, `FNB_VAPID_PRIVATE_KEY` và subject. Service cũng có đường đọc hoặc tạo cặp khoá trong cấu hình hệ thống. Khi chuyển máy chủ, đối chiếu nguồn khoá và subscription đang sử dụng. [WebPushService](../../apps/api-server/src/modules/pos/web-push.service.ts)
- **Trợ lý Lona và bot.** API web đọc cấu hình bật engine của quán, khoá Gemini và hạn mức của web. Bot có bộ env riêng. Các job daily, weekly và alert dùng danh tính tương ứng để gọi API báo cáo qua socket. [Gemini trên web](../../apps/api-server/src/modules/ai-assistant/gemini-multipool.service.ts) · [Env bot](../../scripts/monitoring/fnb-biz-bot.env.example)
- **Backup R2.** Job backup dùng account, bucket và khoá truy cập backup của chính job cùng CA xác minh PostgreSQL. Đối chiếu tên biến mà script đọc trước khi cấp quyền cho một job mới. [Script backup](../../scripts/backup.sh)

## Tệp mẫu trong Git

Bảng liệt kê tên biến được gán trực tiếp trong từng tệp mẫu tại commit đối chiếu. Một số biến tuỳ chọn chỉ được mô tả trong comment hoặc được đọc trực tiếp tại service. Mở mẫu để xem chú thích theo phiên bản.

**[.env.example](../../.env.example)**

`FNB_DATABASE_URL`, `DATABASE_URL`, `FNB_JWT_SECRET`, `JWT_SECRET`, `FNB_JWT_EXPIRES_IN`, `JWT_EXPIRES_IN`, `FNB_JWT_REFRESH_EXPIRES_IN`, `JWT_REFRESH_EXPIRES_IN`, `FNB_STAFF_SESSION_IDLE_TTL`, `FNB_STAFF_SESSION_ABSOLUTE_TTL`, `FNB_SUPERADMIN_SESSION_IDLE_TTL`, `FNB_SUPERADMIN_SESSION_ABSOLUTE_TTL`, `FNB_PORT`, `PORT`, `FNB_CORS_ORIGIN`, `CORS_ORIGIN`, `FNB_R2_ACCOUNT_ID`, `FNB_R2_ACCESS_KEY_ID`, `FNB_R2_SECRET_ACCESS_KEY`, `FNB_R2_BUCKET_NAME`, `FNB_R2_BACKUP_BUCKET`, `VITE_API_BASE_URL`, `VITE_SOCKET_URL`, `FNB_TELEGRAM_BOT_TOKEN`, `FNB_TELEGRAM_CHAT_ID`, `FNB_TELEGRAM_ERROR_BOT_TOKEN`, `FNB_TELEGRAM_ERROR_CHAT_ID`, `FNB_TELEGRAM_ERROR_THREAD_ID`, `FNB_PUBLIC_APP_URL`, `FNB_ALERT_PROJECT_NAME`, `FNB_ALERT_SOURCE_NAME`, `FNB_ALERT_SLOW_MS`, `FNB_ALERT_RAM_DIFF_MB`, `FNB_ALERT_CPU_DIFF_MS`, `FNB_ALERT_COOLDOWN_MS`, `NODE_ENV`.

**[.env.production.example](../../.env.production.example)**

`DOMAIN`, `FNB_TLS_DIR`, `POSTGRES_PASSWORD`, `FNB_DATABASE_URL`, `DATABASE_URL`, `FNB_JWT_SECRET`, `JWT_SECRET`, `FNB_TOKEN_ISSUER`, `FNB_QR_SESSION_SECRET`, `FNB_JWT_EXPIRES_IN`, `JWT_EXPIRES_IN`, `FNB_JWT_REFRESH_EXPIRES_IN`, `JWT_REFRESH_EXPIRES_IN`, `FNB_STAFF_SESSION_IDLE_TTL`, `FNB_STAFF_SESSION_ABSOLUTE_TTL`, `FNB_SUPERADMIN_SESSION_IDLE_TTL`, `FNB_SUPERADMIN_SESSION_ABSOLUTE_TTL`, `FNB_PORT`, `PORT`, `FNB_CORS_ORIGIN`, `CORS_ORIGIN`, `NODE_ENV`, `FNB_TELEGRAM_BOT_TOKEN`, `FNB_TELEGRAM_CHAT_ID`, `FNB_TELEGRAM_ERROR_BOT_TOKEN`, `FNB_TELEGRAM_ERROR_CHAT_ID`, `FNB_TELEGRAM_ERROR_THREAD_ID`, `FNB_PUBLIC_APP_URL`, `FNB_ALERT_PROJECT_NAME`, `FNB_ALERT_SOURCE_NAME`, `FNB_ALERT_SLOW_MS`, `FNB_ALERT_RAM_DIFF_MB`, `FNB_ALERT_CPU_DIFF_MS`, `FNB_ALERT_COOLDOWN_MS`, `FNB_BIZ_API_BOT_SHA256`, `FNB_BIZ_API_DAILY_SHA256`, `FNB_BIZ_API_WEEKLY_SHA256`, `FNB_BIZ_API_ALERT_SHA256`, `FNB_WEB_GEMINI_API_KEY`, `FNB_GEMINI_API_KEY`, `FNB_GEMINI_MODEL_POOL`, `FNB_AI_WEB_STAFF_DAILY_GEMINI_LIMIT`, `FNB_AI_WEB_RESERVE_RPD`, `FNB_LAN_PRINTER_ENDPOINTS`, `FNB_LAN_CASH_DRAWER_ENDPOINT`, `FNB_MFA_ENCRYPTION_KEY`.

**[apps/api-server/.env.example](../../apps/api-server/.env.example)**

`FNB_DATABASE_URL`, `DATABASE_URL`, `FNB_JWT_SECRET`, `JWT_SECRET`, `FNB_JWT_EXPIRES_IN`, `JWT_EXPIRES_IN`, `FNB_JWT_REFRESH_EXPIRES_IN`, `JWT_REFRESH_EXPIRES_IN`, `FNB_STAFF_SESSION_IDLE_TTL`, `FNB_STAFF_SESSION_ABSOLUTE_TTL`, `FNB_SUPERADMIN_SESSION_IDLE_TTL`, `FNB_SUPERADMIN_SESSION_ABSOLUTE_TTL`, `FNB_PORT`, `PORT`, `FNB_CORS_ORIGIN`, `CORS_ORIGIN`, `FNB_VIETQR_BANK_ID`, `FNB_VIETQR_ACCOUNT_NO`, `FNB_VIETQR_ACCOUNT_NAME`, `FNB_TELEGRAM_BOT_TOKEN`, `FNB_TELEGRAM_CHAT_ID`, `FNB_TELEGRAM_ERROR_BOT_TOKEN`, `FNB_TELEGRAM_ERROR_CHAT_ID`, `FNB_TELEGRAM_ERROR_THREAD_ID`, `FNB_PUBLIC_APP_URL`, `FNB_ALERT_SLOW_MS`, `FNB_ALERT_RAM_DIFF_MB`, `FNB_ALERT_CPU_DIFF_MS`, `FNB_ALERT_COOLDOWN_MS`, `NODE_ENV`, `FNB_WEB_GEMINI_API_KEY`, `FNB_GEMINI_API_KEY`, `FNB_GEMINI_MODEL_POOL`, `FNB_AI_WEB_STAFF_DAILY_GEMINI_LIMIT`, `FNB_AI_WEB_RESERVE_RPD`.

**[apps/web-app/.env.example](../../apps/web-app/.env.example)**

`VITE_API_BASE_URL`, `VITE_SOCKET_URL`.

**[scripts/monitoring/fnb-biz-bot.env.example](../../scripts/monitoring/fnb-biz-bot.env.example)**

`FNB_ALERT_PROJECT_NAME`, `FNB_DOMAIN`, `FNB_PROJECT_DIR`, `FNB_BIZ_BOT_TOKEN`, `FNB_BIZ_CHAT_ID`, `FNB_GEMINI_API_KEY`, `FNB_GEMINI_MODEL`, `FNB_GEMINI_FALLBACK_MODEL`, `FNB_GEMINI_MODEL_POOL`, `FNB_BIZ_HIGH_VOID_THRESHOLD`, `FNB_BIZ_ALERT_STATE_FILE`, `FNB_GEMINI_TIER_NAME`, `FNB_GEMINI_RPD_LIMIT`, `FNB_GEMINI_RPM_LIMIT`, `FNB_GEMINI_TPM_LIMIT`.
