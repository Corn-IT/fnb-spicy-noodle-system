---
trigger: model_decision
description: Docker Compose production deployment, Caddyfile reverse proxy, environment setup, and Git branch/commit conventions.
---

# Quy tắc 07 — Git và triển khai

> Áp dụng cho: Mọi Agent thao tác trên Docker, Caddy, Environment Variables và Git workflow. Đối chiếu với `docker-compose.yml`, `Dockerfile.caddy`, `Caddyfile` và `.env.example` tại root.

---

Xem [cài gói và xử lý từng loại thay đổi sau khi pull](../../docs/operations/git-and-vps-deployment.md), [cấu hình theo tiến trình](../../docs/operations/runtime-configuration.md) và [lịch job systemd](../../docs/operations/monitoring-and-backups.md).

## 1. Kiến trúc Docker Compose Production (`docker-compose.yml`)

Stack mặc định gồm **3 service**. Compose còn có `db-maintenance` (profile `maintenance`) và `clamav` (profile `media-scan`). PostgreSQL và API dùng `fnb_internal`. Caddy và API dùng thêm mạng riêng `fnb_proxy`:
1. **`postgres` (`Dockerfile.postgres`, từ `postgres:16-alpine`):** `POSTGRES_DB=fnb_pos`, `POSTGRES_USER=postgres`, tối ưu bộ nhớ (`shared_buffers=512MB`, `max_connections=80`, `mem_limit: 1200m`), volume `pgdata`, healthcheck `pg_isready`.
2. **`api-server` (`apps/api-server/Dockerfile`):** `NODE_ENV=production`, `NODE_OPTIONS="--max-old-space-size=768"`, `mem_limit: 1200m`, đọc `env_file: .env.production`, expose cổng TLS `3000` nội bộ. Health check xác minh CA và tên `api-server`.
3. **`caddy` (`Dockerfile.caddy`):** Multi-stage build static `apps/web-app` vào `/srv/web-app` và chạy Caddy reverse proxy (`mem_limit: 256m`, ports `80:80`, `443:443`, volume `caddy_data`).

Image chạy API gồm mã đã build, Prisma Client đã sinh và các gói production. Dịch vụ `db-maintenance` dùng stage `maintenance` với Prisma CLI, migration, seed và bootstrap. Khi đổi stage build, kiểm đủ API, Socket.io và migration từ PostgreSQL rỗng.

### Quy tắc Reverse Proxy (`Caddyfile`):
- Caddy chỉ chuyển `/api`, `/api/*`, `/socket.io` và `/socket.io/*` tới API qua site HTTPS. Cổng HTTP từ chối các đường dịch vụ này và đường nội bộ bằng `404`. Các đường trang web vẫn chuyển sang HTTPS.
- Caddy xác minh TLS upstream bằng CA nội bộ và tên DNS. API và Prisma CLI production bắt buộc `sslmode=require&sslaccept=strict`. PostgreSQL bắt buộc TLS qua TCP và xác thực SCRAM. Client libpq dùng `verify-full`.
- Cổng public chỉ thuộc Caddy. Giữ `fnb_proxy` dành riêng cho Caddy và API, với địa chỉ Caddy cố định được truyền vào `FNB_TRUSTED_PROXY_IP`. Caddy ghi đè `X-Forwarded-For` bằng địa chỉ đã xác định và loại các header IP thay thế. Khi có Cloudflare, chỉ nhận `CF-Connecting-IP` từ dải origin được khai báo và kiểm soát ingress ngoài Docker.
- `/assets/*` và `/audio/*` (JS/CSS hash & Vietnamese MP3 voice clips) → `Cache-Control: public, max-age=31536000, immutable`. Avatar và ảnh cửa hàng phục vụ qua API quét nội dung với ClamAV, chuẩn hóa dữ liệu ảnh và cho cache tối đa 300 giây.
- SPA fallback (`try_files {path} /index.html`) → `Cache-Control: no-cache`.
- Caddy cấp CSP cho frontend và service worker trong nhánh phục vụ file ứng dụng. Xác minh tải script cùng origin, WebSocket POS, đích RawBT (`:40213`) và đích Cầu nối PC Local Bridge (`:40214`) khi thay cấu hình.
- Bắt buộc duy trì security headers: `HSTS`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Permissions-Policy` cho phép `geolocation=(self)` (phục vụ QR GPS Geofence).

---

## 2. Environment Variables (`.env.example` & `.env.production.example`)

- Backend (`apps/api-server/src/config/env.config.ts`) hỗ trợ song song tiền tố `FNB_*` và biến chuẩn:
  - `FNB_DATABASE_URL` / `DATABASE_URL` (PostgreSQL URL)
  - `FNB_JWT_SECRET` / `JWT_SECRET` (**tối thiểu 64 ký tự**)
  - `FNB_TOKEN_ISSUER` định danh riêng từng môi trường, mặc định là origin đầu tiên của CORS. `FNB_QR_SESSION_SECRET` là khóa gốc riêng cho phiên QR mang về khi cần xoay độc lập với staff.
  - `FNB_JWT_EXPIRES_IN` / `JWT_EXPIRES_IN` (mặc định `15m`)
  - `FNB_JWT_REFRESH_EXPIRES_IN` / `JWT_REFRESH_EXPIRES_IN` (mặc định `7d`)
  - `FNB_PORT` / `PORT` (mặc định `3000`)
  - `FNB_CORS_ORIGIN` / `CORS_ORIGIN`
  - Seed mặc định production chỉ thêm các cấu hình và danh mục chuẩn còn thiếu. Bootstrap Super Admin một lần trên DB chưa có tài khoản qua terminal riêng, kèm xác nhận TOTP trước khi lưu. Demo seed yêu cầu môi trường ngoài production và `FNB_DEMO_SEED_ISOLATED=1`.
  - Tuỳ chọn: `FNB_R2_*` (Cloudflare R2), `FNB_VAPID_PUBLIC_KEY` / `FNB_VAPID_PRIVATE_KEY` / `FNB_VAPID_SUBJECT` (Web Push — nếu bỏ trống hệ thống tự sinh & lưu trong PostgreSQL).
- Frontend: `VITE_API_BASE_URL`, `VITE_SOCKET_URL`.
- **NEVER** commit `.env` hoặc `.env.production`.

---

## 3. Git Branch Strategy & Commit Convention

```
main ← production-ready
  └── develop ← integration branch
        ├── feat/<scope>-<description>
        ├── fix/<scope>-<description>
        └── ...
hotfix/<description> ← branch từ main, merge lại main + develop
```

Theo [quy trình solo developer](../../docs/operations/git-and-vps-deployment.md#git-và-phạm-vi-của-ci), có thể push trực tiếp lên `develop` khi đã được duyệt. Mọi thay đổi vào `main` đi qua PR. Báo cáo kết quả CI trên PR và chờ chủ dự án duyệt merge. Theo dõi CI trên `main` sau merge. Nếu đồng bộ `develop`, ưu tiên fast-forward khi lịch sử cho phép và kiểm tra CI sau push. Không force push hay thay đổi Branch Protection để vượt kiểm tra.

### Conventional Commits (English):
```
<type>(<scope>): <description>
```
- **Types:** `feat`, `fix`, `docs`, `style`, `refactor`, `test`, `chore`, `ci`
- **Scopes:** `shared`, `api`, `web`, `pos`, `menu`, `discounts`, `invoices`, `cashflow`, `payment-qr`, `inventory`, `hr`, `payroll`, `mdm`, `rbac`, `settings`, `dashboard`, `infra`
- Mỗi commit phải atomic (1 thay đổi logic rõ ràng).

---

## 4. Production Deploy Checklist

1. Chạy `pnpm -r typecheck && pnpm -r test && pnpm -r lint` tại local trước khi push. Chỉ deploy SHA trên `main` đã qua cả hai job CI và được chủ dự án duyệt triển khai riêng. Tạo và kiểm tra bản sao lưu trước khi triển khai, kể cả khi không migration. Trong `Ops & Monitoring Checks`, lỗi build runner hoặc kiểm thử quyền Handbook phải làm job thất bại. Dù CI đạt, vẫn kiểm tra image được chọn trên VPS trước khi chuyển phiên bản. Khi đổi phiên bản GitHub Actions, kiểm tra `runs.using: node24` của từng JavaScript action và các input đang dùng. Thiết lập `node-version: 24` chỉ chọn Node.js cho các bước chạy lệnh của dự án.
2. Đối chiếu diff từ revision đang chạy. Khi có thay đổi migration hoặc schema, sao lưu và chạy migration qua service `db-maintenance` trong profile `maintenance` với DSN quản trị riêng ở `.env.maintenance`. API chỉ kết nối bằng role `fnb_runtime`. Cấp quyền qua `scripts/provision-pos-runtime.sql` sau migration. Xem trình tự trong README.
3. Seed cơ sở có thể chạy lại để bổ sung danh mục và cấu hình còn thiếu. Chỉ bootstrap Super Admin khi DB chưa có tài khoản. Giữ thông tin xác thực của migration và seed ngoài cấu hình API.
4. Giữ `FNB_MFA_ENCRYPTION_KEY` hiện hành cho API để đọc các seed đã mã hóa. Kiểm tra tài khoản đã bật MFA và tài khoản chưa bật sau migration. Tài khoản tự quản lý MFA trong Hồ sơ.
5. **MUST** giới hạn `umask 077` trong bước backup, dùng `022` cho checkout phục vụ build và giữ nguyên quyền riêng của bí mật. Trước khi đổi DB hoặc thay container, chạy `bash scripts/check-api-image.sh "$API_IMAGE"` trên image ứng viên bằng user mặc định khác root. Phải nạp được cả hai catalog và đọc được toàn bộ ảnh sáng, tối. Nếu lỗi, giữ bản đang chạy, sửa nguồn và build lại. **MUST** dùng [scripts/start-web-api.sh](../../scripts/start-web-api.sh) với đúng project và overlay để kiểm lại image ngay trước khi chuyển Web và API. Không dùng root để vượt kiểm tra. Kiểm tra `/api/v1/health` trả `200 OK` với `"status":"ok","database":"connected"`.
6. Xác nhận `scripts/monitoring/health-probe.sh` chạy sạch (kiểm tra `/api/v1/health`, RAM/Disk và cảnh báo sớm hạn chứng chỉ Internal TLS `api-server.crt`, `postgres.crt`, `ca.crt` qua `FNB_INTERNAL_TLS_WARN_DAYS=21`, cooldown 12h) và `fail2ban` (`sshd` jail với `backend = systemd`, `maxretry = 5`) đang `active` trên VPS.


**MUST** ghi ID image mục tiêu của `caddy` và `api-server` trước khi chuyển bản. Khi deploy hoặc rollback, truyền đủ `FNB_EXPECTED_API_ID` và `FNB_EXPECTED_WEB_ID` cho `start-web-api.sh`. Sau `up --wait`, script tự [đối chiếu cả hai ID](../../docs/operations/git-and-vps-deployment.md#đối-chiếu-image-đang-phục-vụ-với-git) với `.Image` của container đang chạy trong đúng project và overlay. Nếu script lỗi, kiểm tra cả hai dịch vụ, không tự chạy lại hoặc rollback. Ghi ID dự kiến, ID thực tế, revision, health qua HTTPS và kết quả smoke. Nếu thiếu bằng chứng nguồn, thiếu hoặc thừa container, sai trạng thái hoặc lệch ID, dừng nghiệm thu và báo chủ dự án kể cả khi health xanh. Chốt mở bán theo [checklist thực địa](../../docs/qa/preprod-e2e-2026-12/HARDWARE-UAT-CHECKLIST.md).

Khi chỉ xem trạng thái, dùng [script kiểm tra độc lập](../../docs/operations/monitoring-and-backups.md#kiểm-tra-chỉ-đọc-web-api-và-container) trên đúng host và Docker project. Không chạy lệnh chuyển bản hoặc health probe có ghi trạng thái. Dùng cặp ID từ biên bản đã xác minh. Không kết luận khớp phiên bản khi thiếu ID. Không tự khắc phục nếu phát hiện sai lệch.

**Khôi phục hệ thống.** Dùng [runbook DR](../../docs/operations/disaster-recovery.md). Khi diễn tập, kiểm tra context, mount, mạng và khóa riêng trước khi đọc backup. Chọn đúng bản theo mốc dữ liệu, tách Day-0 khỏi luồng hằng đêm. Dừng nếu không bảo đảm cách ly. Giữ nguyên nguồn, không dùng DB đã có giao dịch thử cho production. Chuyển lưu lượng thật cần duyệt riêng và phương án quay lui.

## 5. MUST / NEVER Commit

- **MUST commit:** `docker-compose.yml`, `Dockerfile.caddy`, `Dockerfile.postgres`, `apps/api-server/Dockerfile`, `Caddyfile`, `.env.example`, `.env.production.example`, `prisma/schema.prisma`, `prisma/migrations/`, `pnpm-lock.yaml`, BMAD project skills/module records and `skills-lock.json`.
- **NEVER commit:** `.env`, `.env.production`, `certs/*`, `node_modules/`, `dist/`, `coverage/`.

## 6. BMAD Skills & Project Runtime

- Version the project BMAD entry skills, module records and `skills-lock.json`; keep `bmad-build` / `bmad-build-auto` on the same BMAD Method release as the `bmad` / Core Tools runtime.
- BMAD setup scripts require `uv`. The Skills CLI currently requires Node.js `>=22.20.0`; use that for skill management without changing the Node runtime used by the POS app.
- Initial project installation (run with Node.js `>=22.20.0`):

```bash
npx skills add bmad-code-org/BMAD-METHOD/skills/core-tools --skill bmad bmod-core-tools -a codex -y
npx skills add bmad-code-org/BMAD-METHOD/skills/method --skill bmad-build bmad-build-auto bmod-method -a codex -y
```

- Then run the `bmad` skill's `bmad setup` flow to generate or repair `_bmad/`. If an implementation request is already authorized, setup is part of that work; do not pause to ask permission. **NEVER** hand-write `_bmad/scripts` or bypass a parser error with a temporary skill copy.
- If `render_skill.py` reports old template syntax, update the project skills with `npx skills update -p -y`, run `bmad setup`, then render the project-local skill again. Preserve retired skills until the user authorizes removal.
- `_bmad/` and `_bmad-output/` are generated local runtime and planning artifacts; keep them ignored. Commit the skill sources and lock so another developer can reproduce setup.

If the app shell has Node.js older than 22.20.0, run the CLI with an isolated newer runtime instead of changing the app toolchain:

```bash
npx --yes --package=node@22.20.0 --package=skills@1.9.0 -c 'skills update -p -y'
```
