# 🌶️ Hệ thống POS & Quản trị Vận hành Thời gian thực — Quán Mì Cay Sơn Bảo

Hệ thống **Point of Sale (POS) & Quản trị Vận hành khép kín** được thiết kế chuyên biệt cho mô hình Quán Mì Cay quy mô **20–30 bàn, 3 khu vực bếp (`Bếp Nấu`, `Bếp Chiên`, `Pha Chế`), 200–600 đơn/ngày**.

👉 **Xem ngay Tài liệu Giải pháp & Hướng dẫn Sử dụng Trực quan cho End-User tại:** [`docs/HUONG_DAN_SU_DUNG_VA_GIAI_PHAP.md`](docs/HUONG_DAN_SU_DUNG_VA_GIAI_PHAP.md)

**[Mục lục tài liệu toàn hệ thống](docs/README.md)**

**Tài liệu cho người phát triển và vận hành**

- [Kiến trúc, công nghệ và điểm vào của 18 phân hệ](docs/architecture/system-overview.md)
- [API HTTP theo controller, schema và quyền](docs/api/http-api.md)
- [Các skill của dự án](docs/development/agent-skills.md)
- [Quy trình Git cho solo developer, CI và triển khai VPS](docs/operations/git-and-vps-deployment.md)

[Báo cáo Pentest POS và kế hoạch kiểm chứng lại](docs/qa/security-verification-2026-11-29/PENTEST.md)

---

## 1. Tính năng Nổi bật

- **Thực đơn 3 Tầng Động & Tuỳ chọn Đổi món Thông minh (`/menu`, `/pos`, `/qr/:token`):**
  - Phân cấp 3 tầng linh hoạt: **Tầng 1 (Khu vực Bếp)** → **Tầng 2 (Danh mục con MDM)** → **Tầng 3 (Sản phẩm + Subtitle động)**.
  - Hỗ trợ đầy đủ 4 nhóm tuỳ chọn đặc thù quán mì cay: **Cấp độ cay (1–7)**, **Đồ ăn mặc định 0đ (Auto-check, bỏ tích để dặn bếp `"Không ..."`)**, **Đồ ăn chính (Bỏ tích tự động đổi sang món còn lại hoặc tự khoá về món duy nhất còn lại)**, và **Đồ ăn thêm (+Giá)**.
- **Tách 3 Bếp Thông minh — Delta Split 80mm (`POST /api/v1/pos/orders/:id/split-kitchen`):**
  - Chỉ lọc và in các món mới gọi (`kitchen_status = 'NEW'`), tự động phân rã món `COMBO` về đúng trạm bếp thực tế (`BEP_NAU`, `BEP_CHIEN`, `PHA_CHE`), chống in trùng tuyệt đối.
- **Điều phối Bàn & Đơn Mang về An toàn Giao dịch (`SELECT ... FOR UPDATE`):**
  - Quản lý 30 bàn vật lý (`DINE_IN`) và đơn Mang về (`TAKEAWAY` tự tăng số thứ tự hàng ngày).
  - Hỗ trợ **Chuyển bàn (`MOVE`)**, **Ghép bàn (`MERGE`)**, **Đổi bàn (`SWAP`)** chống Race Condition & Deadlock.
- **Tách bạch In Tạm Tính (Kèm VietQR Động) vs Thanh toán 2 Bước:**
  - In tạm tính giữ nguyên trạng thái bàn đang phục vụ (`SERVING`); Thanh toán hỗ trợ `CASH`, `TRANSFER`, và `SPLIT` (Kết hợp Tiền mặt + Chuyển khoản).
- **Đối soát & Kết ca Két Tiền mặt Chính xác (`/cashflow`, `/inventory`):**
  - Tự động tính tiền mặt lý thuyết trong két từ Ngân sách đầu ca + Doanh thu tiền mặt thực thu − Phiếu nhập kho lấy từ két (`CASH_DRAWER`).
- **Quản trị Nhân sự, Lịch làm việc Tuần dạng Excel, Master Data & RBAC (`/employees`, `/schedules`, `/master-data`, `/rbac`).**

---

## 2. Cấu trúc Monorepo & Tech Stack

```text
fnb-spicy-noodle-system/
├── apps/
│   ├── api-server/          # Backend: NestJS 11 + Prisma 6 + Socket.io 4 + PostgreSQL 16
│   └── web-app/             # Frontend: React 19 + Vite 8 + TanStack Query/Table + TailwindCSS
├── packages/
│   └── shared/              # Shared TypeScript Contracts: Zod Schemas, Enums, DTOs (@fnb/shared)
├── docs/
│   └── README.md            # Mục lục nghiệp vụ, kỹ thuật, vận hành và QA
├── AGENTS.md                # Hiến pháp kỹ thuật & 10 Quy tắc bất biến (Hard Invariants)
└── docker-compose.yml       # Cấu hình triển khai Production (Caddy + API + PostgreSQL, profile bảo trì và quét ảnh)
```

---

## 3. Yêu cầu Môi trường (Prerequisites)

Trước khi bắt đầu, hãy đảm bảo máy của bạn đã cài đặt:
1. **Node.js:** Dùng Node 24 LTS để đồng bộ với bản dựng Docker.
2. **pnpm:** Phiên bản `12.18.0` theo `packageManager` (Kích hoạt nhanh bằng lệnh `corepack enable`).
3. **PostgreSQL:** Phiên bản `>= 16.x` đang chạy tại cổng `5432` (hoặc chạy nhanh qua Docker ở Bước 2 bên dưới).
4. **Git:** Để clone mã nguồn.

---

## 4. Hướng dẫn Cài đặt & Chạy Dự án sau khi Clone từ GitHub (5 Bước)

### Bước 1: Clone kho mã nguồn và cài đặt thư viện

```bash
git clone https://github.com/Corn-IT/fnb-spicy-noodle-system.git
cd fnb-spicy-noodle-system

# Cài đặt toàn bộ dependencies cho cả Monorepo (shared, api-server, web-app)
pnpm install --frozen-lockfile
```

### Bước 2: Khởi tạo tập tin biến môi trường (`.env`)

Sao chép file cấu hình mẫu `.env.example` sang `.env` cho cả Backend và Frontend:

- **Trên Windows (PowerShell):**
  ```powershell
  Copy-Item .env.example .env
  Copy-Item apps/api-server/.env.example apps/api-server/.env
  Copy-Item apps/web-app/.env.example apps/web-app/.env
  ```

- **Trên macOS / Linux (Bash):**
  ```bash
  cp .env.example .env
  cp apps/api-server/.env.example apps/api-server/.env
  cp apps/web-app/.env.example apps/web-app/.env
  ```

> **Lưu ý kết nối PostgreSQL:**
> Mặc định file `apps/api-server/.env` kết nối tới:
> `postgresql://postgres:postgres@127.0.0.1:5432/fnb_pos?schema=public`
> - Nếu bạn đã cài sẵn PostgreSQL trên máy với mật khẩu khác, hãy sửa lại `user:password` trong `apps/api-server/.env` và tạo database trống tên là `fnb_pos`.
> - Nếu bạn chưa cài PostgreSQL trên máy và muốn bật nhanh qua **Docker**, chỉ cần chạy lệnh:
>   ```bash
>   docker run --name fnb-postgres -e POSTGRES_USER=postgres -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=fnb_pos -p 127.0.0.1:5432:5432 -d postgres:16-alpine
>   ```

### Bước 3: Build gói dùng chung, chạy Migration và nạp dữ liệu mẫu (Seed)

Từ thư mục gốc, build hợp đồng dùng chung rồi chạy `db:setup`. Xem [danh mục 39 migration](docs/data/database-migrations.md) để kiểm tra thứ tự nâng cấp. Lệnh này sinh Prisma Client, áp dụng các migration còn thiếu và nạp cấu hình cơ sở. Với DB trống, chỉ bước demo tuỳ chọn bên dưới mới nạp bàn, món và tài khoản mẫu.

```bash
pnpm --filter @fnb/shared build
pnpm db:setup

# Tuỳ chọn, chỉ trên cơ sở dữ liệu demo biệt lập
FNB_DEMO_SEED_ISOLATED=1 pnpm --filter @fnb/api-server exec prisma db seed -- --demo
```

*(Hoặc nếu bạn muốn chạy từng lệnh riêng lẻ trong `apps/api-server`):*
```bash
cd apps/api-server
npx prisma generate
npx prisma migrate deploy
npx prisma db seed
# Tuỳ chọn cho demo biệt lập
FNB_DEMO_SEED_ISOLATED=1 npx prisma db seed -- --demo
cd ../..
```

### Bước 4: Khởi động Hệ thống (Backend API + Frontend Web App)

Tại thư mục gốc của dự án, chạy lệnh:

```bash
pnpm dev
```

Hệ thống sẽ đồng thời khởi chạy:
- **Frontend Web App (React + Vite):** [http://localhost:5173](http://localhost:5173)
- **Backend API & Socket.io Server (NestJS):** [http://localhost:3000/api/v1/health](http://localhost:3000/api/v1/health)

Trên Windows, `start-all.bat` khởi động PostgreSQL và mở hai cửa sổ dev bằng đường dẫn công cụ gắn với máy đã tạo script. Trên máy mới, dùng `pnpm dev` từ root sau khi đã chuẩn bị PostgreSQL và env ở các bước trên. Với PowerShell, đặt cờ demo bằng `$env:FNB_DEMO_SEED_ISOLATED = "1"` trước khi chạy lệnh Prisma với `--demo` ở lab.

### Bước 5: Đăng nhập và Trải nghiệm

Trong lab đã nạp dữ liệu bằng `--demo`, mở **[http://localhost:5173](http://localhost:5173)** và đăng nhập bằng một trong các tài khoản mẫu:

| Vai trò | Tên đăng nhập (`username`) | Mật khẩu (`password`) | Quyền hạn |
| :--- | :--- | :--- | :--- |
| **Chủ quán (`SUPERADMIN`)** | `superadmin` | `Password@123` | Toàn quyền tuyệt đối trên 14 nhóm quyền (POS Desktop & `/pos/touch`, Thực đơn `/menu`, Hoá đơn, Kho, Kết ca, Nhân sự, Lịch tuần, Bảng lương, MDM, Phân quyền RBAC, Cài đặt). |
| **Quản lý (`ADMIN`)** | `admin` | `Password@123` | Toàn quyền vận hành nghiệp vụ (trừ huỷ hoá đơn đã thu tiền `invoices:void` và thao tác `@SuperAdminOnly` ở `/rbac`). |
| **Kiểm toán (`ADMIN_VIEW`)** | `adminview` | `Password@123` | Chỉ xem (`view`) và xuất Excel (`export`) các phân hệ quản trị & báo cáo. |
| **Thu ngân (`CASHIER`)** | `thungan` | `Password@123` | Bán hàng POS Desktop & `/pos/touch`, Tách bếp, Chuyển/Ghép/Đổi bàn, Thanh toán, Nhập kho, Kết ca (Blind Mode), Bảng công (chỉ xem). |

---

## 5. Các Lệnh CLI Thường Dùng trong Phát triển & Kiểm thử

| Lệnh CLI | Mô tả chức năng |
| :--- | :--- |
| `pnpm dev` | Chạy đồng thời API Server (`:3000`) và Web App (`:5173`) ở chế độ Watch/Hot-Reload. |
| `pnpm -r build` | Biên dịch toàn bộ các gói (`@fnb/shared`, `@fnb/api-server`, `@fnb/web-app`). |
| `pnpm -r typecheck` | Kiểm tra nghiêm ngặt kiểu dữ liệu TypeScript trên toàn bộ Monorepo. |
| `pnpm -r test` | Chạy toàn bộ bộ kiểm thử tự động (Unit & Integration Tests với Vitest). |
| `bash scripts/handbook/test-runtime.sh <tag-api-local>` | [Kiểm tra quyền đọc Handbook trong image API](docs/development/testing.md#hồi-quy-quyền-handbook-trong-image-api). CI chạy trong `Ops & Monitoring Checks`. |
| `pnpm -r test:coverage` | Chạy kiểm thử kèm báo cáo độ phủ mã nguồn (Coverage Report). |
| `pnpm -r lint` | Kiểm tra quy chuẩn mã nguồn với ESLint. |
| `pnpm db:setup` | Sinh Prisma Client, áp dụng migration và chạy seed cơ sở. |
| `pnpm db:seed` | Bổ sung cấu hình và danh mục cơ sở còn thiếu. Chế độ demo và reset có tham số riêng. |

---

## 6. Triển khai Production với Docker Compose

Khi triển khai lên máy chủ VPS Production:

1. Đặt mật khẩu PostgreSQL quản trị trong `.env` cho container PostgreSQL. Tạo chứng chỉ TLS nội bộ và đặt `FNB_TLS_DIR` trong cùng tệp `.env`. Tạo `.env.maintenance` với `DATABASE_URL` của principal thực hiện migration. API dùng `.env.production` với DSN của `fnb_runtime` cùng mật khẩu riêng. Cập nhật domain, CORS, JWT và khóa mã hóa MFA trong cấu hình API.
2. Build các image từ base mới rồi khởi động PostgreSQL và thực hiện migration qua dịch vụ bảo trì. Với đợt cập nhật gói Alpine, dùng `--no-cache` để chạy lại bước lấy bản vá dù base image giữ cùng digest. Trước khi đổi bản trên hệ thống đang dùng, lưu và diễn tập khôi phục bản sao DB. Chạy lại provision quyền sau mỗi migration. Nạp biến môi trường `FNB_RUNTIME_DB_PASSWORD` từ kho bí mật hoặc prompt cục bộ.

   ```bash
   docker compose --profile maintenance build --pull --no-cache postgres api-server db-maintenance caddy
   docker compose up -d postgres
   docker compose --profile maintenance run --rm db-maintenance
   docker compose exec -T -u postgres -e FNB_RUNTIME_DB_PASSWORD postgres psql -X -U postgres -d fnb_pos < scripts/provision-pos-runtime.sql
   unset FNB_RUNTIME_DB_PASSWORD
   ```

   Service `db-maintenance` dùng image bảo trì riêng chứa Prisma CLI, migration và seed. Image chạy API gồm bản build và các gói production. Quyền của `fnb_runtime` trên bảng `audit_logs` chỉ gồm đọc và thêm bản ghi. Các thao tác bảo trì nhật ký dùng principal bảo trì.

3. Nạp cấu hình và danh mục hệ thống còn thiếu qua `docker compose --profile maintenance run --rm db-maintenance db seed`. Lệnh chạy lại được trên DB đang dùng và giữ các giá trị đã có. Thiết lập bàn, thực đơn và tài khoản VietQR thực tế trong POS sau khi khởi tạo Super Admin.
4. Nếu bảng tài khoản còn trống, tạo một Super Admin trong terminal riêng. Nạp `FNB_MFA_ENCRYPTION_KEY` của API đích từ kho bí mật vào môi trường shell rồi chạy lệnh sau. Tự chọn mật khẩu riêng và nhập mã TOTP hiện tại theo hướng dẫn trong terminal. Tài khoản được ghi cùng cấu hình MFA sau khi mã được xác nhận.

   ```bash
   docker compose --profile maintenance run --rm -e FNB_MFA_ENCRYPTION_KEY --entrypoint node db-maintenance \
     --import tsx prisma/bootstrap-superadmin.ts <username> "<họ tên>"
   unset FNB_MFA_ENCRYPTION_KEY
   ```

   Tài khoản hiện có giữ trạng thái MFA khi chạy migration. Tài khoản mới do POS tạo bắt đầu với MFA tắt. Người dùng tự bật trong **Hồ sơ → Bảo mật**. Bản này xác định MFA theo cấu hình của từng tài khoản và bỏ biến `FNB_TEMP_PASSWORD_ONLY_USER_IDS`.

5. Đặt `WEB_ID` và `API_ID` bằng ID đầy đủ của hai image đã duyệt trên máy triển khai. Khi PostgreSQL đã healthy, dùng [bước kiểm tra Handbook trong image](docs/operations/git-and-vps-deployment.md#kiểm-tra-handbook-trước-khi-chuyển-phiên-bản) trước khi khởi động API và Caddy. Nếu kiểm tra lỗi, dừng phát hành. Nếu dùng máy in LAN, khai báo từng endpoint được quản trị viên cho phép trong `FNB_LAN_PRINTER_ENDPOINTS` của API. Khi có nhiều đích in, đặt `FNB_LAN_CASH_DRAWER_ENDPOINT` thành đúng đích có két nối vật lý. Nếu chỉ có một đích in thì API dùng đích đó mặc định. Kiểm thử máy in và két trước khi giao ca.

   ```bash
   FNB_EXPECTED_API_ID="${API_ID:?}" FNB_EXPECTED_WEB_ID="${WEB_ID:?}" bash scripts/start-web-api.sh
   ```

6. Kiểm tra kết quả [đối chiếu ID image Web và API tự động](docs/operations/git-and-vps-deployment.md#đối-chiếu-image-đang-phục-vụ-với-git) với cặp ID đã ghi trước khi khởi động. Nếu script lỗi, dừng nghiệm thu và kiểm tra trạng thái cả hai dịch vụ. Nếu đạt, kiểm tra HTTPS bằng tên miền đã cấu hình.
   ```bash
   curl -f https://pos.yourdomain.vn/api/v1/health
   ```

Khi chỉ cần [xem image ID và health trên máy đang chạy](docs/operations/monitoring-and-backups.md#kiểm-tra-chỉ-đọc-web-api-và-container), dùng `scripts/monitoring/runtime_status.py` độc lập với các bước khởi động.

### Hồ sơ truy vết và rollback của API

Chạy công cụ từ repo đã chốt commit trên máy có Docker Buildx, Python 3 và Syft. Công cụ lấy source bằng `git archive` của commit chỉ định. Có thể chọn kiến trúc với `FNB_RELEASE_PLATFORM`, mặc định `linux/amd64`.

```bash
bash scripts/build-api-release.sh <commit-đã-duyệt> <thư-mục-hồ-sơ-mới>
```

Hồ sơ gồm image archive, SBOM CycloneDX, metadata BuildKit, SHA-256, manifest Compose và JSON liên kết commit với image. Xác nhận SHA-256 trên host đích trước khi load. Chỉ nạp hồ sơ từ kênh chuyển bản đã duyệt.

```bash
(cd <thư-mục-hồ-sơ> && sha256sum -c SHA256SUMS)
docker load -i <thư-mục-hồ-sơ>/api-image.tar
```

Khi đổi bản, dùng file `compose.api-release.yml` cùng Compose gốc và `--no-build --pull never` cho API sau khi thực hiện bước sao lưu và migration tương ứng. Kiểm tra cả hai ID sau chuyển bản. Riêng API, đối chiếu ID và nhãn revision với `api-release.json`, ghi lại kết quả smoke test và giữ hồ sơ trước để rollback. Kiểm tính tương thích schema giữa hai bản trước khi quay lui API.

### TLS cho kết nối nội bộ

Trên host Docker Linux, chạy `sudo sh scripts/provision-internal-tls.sh /etc/fnb-internal-tls` với một đường dẫn mới. Đặt `FNB_TLS_DIR=/etc/fnb-internal-tls` trong tệp `.env` dùng cho Compose. Tệp được cấp cho tên DNS `api-server` và `postgres`. Mỗi service chỉ mount khóa riêng của mình. Các client mount CA công khai `/etc/fnb-tls/ca.crt`. Nếu dùng CA của tổ chức, cấp chứng chỉ theo cùng tên DNS, chỉ định tệp theo tên trong Compose và đặt quyền đọc khóa cho đúng UID/GID của image. Probe API xác minh tên `api-server` qua CA này.

DSN của API và image bảo trì cần `sslmode=require&sslaccept=strict&sslcert=/etc/fnb-tls/ca.crt`. Dùng hostname `postgres` trong URL. PostgreSQL cho phép TCP qua TLS với SCRAM. Các lệnh DB trong container chạy `docker compose exec -u postgres postgres ...` để dùng local peer. Với DB nâng cấp, kiểm các role dùng SCRAM trước khi chuyển bản. Bot nghiệp vụ và job backup dùng `PGSSLMODE=verify-full` và CA công khai, với tên DNS phải khớp chứng chỉ.

Chứng chỉ tự cấp có hạn 90 ngày. Tạo bộ mới trong thư mục khác trước khi hết hạn. Cập nhật `FNB_TLS_DIR`, chuyển đồng bộ PostgreSQL, API, Caddy và các job dùng CA trong cửa sổ bảo trì. Sau đó kiểm health, WSS, migration và bản backup thử. Giữ bộ cũ trong nơi bảo mật để quay lui trong cửa sổ chuyển đổi, rồi hủy theo chính sách vận hành. Script `scripts/monitoring/health-probe.sh` tự động kiểm tra hạn `api-server.crt`, `postgres.crt`, `ca.crt` trong `FNB_INTERNAL_TLS_DIR` và gửi cảnh báo Telegram (cooldown `12` giờ qua `FNB_INTERNAL_TLS_COOLDOWN_SEC`) khi còn `<= 21` ngày (`FNB_INTERNAL_TLS_WARN_DAYS`). Trên host VPS, bật kèm `fail2ban` cho jail `sshd` (`backend = systemd`, `maxretry = 5`) bên cạnh cấu hình khoá mật khẩu SSH.

### Quét ảnh cửa hàng và ảnh đại diện

Ảnh PNG, JPEG và WebP đi qua ClamAV trước khi lưu. API giải mã và mã hóa lại ảnh để bỏ metadata của tệp, tự xoay theo hướng EXIF và giữ định dạng thực. Giới hạn mỗi chiều là 4.096 pixel. Favicon tối đa 128 KiB, các ảnh còn lại tối đa 512 KiB. API quét lại dữ liệu trước khi phục vụ, dùng kết quả sạch trong bộ nhớ tối đa năm phút. Ảnh cũ được làm sạch khi đọc. Khi bộ quét chưa có kết quả, yêu cầu ghi và yêu cầu ảnh chưa được xác minh trả `503`.

Trên host Linux có đủ RAM, xác minh checksum trong hồ sơ phát hành rồi nạp image ClamAV đã vá từ gói AMD64. Đối chiếu image ID sau khi nạp và khởi động profile Compose dành cho bộ quét trước khi cập nhật API. Container x86-64 chạy dưới UID 100, GID 101. API chỉ truy cập qua Unix socket trên thư mục riêng. Dữ liệu chữ ký có volume riêng và lưu qua các lần khởi động. Mạng của ClamAV dùng để cập nhật chữ ký.

```bash
sudo install -d -m 0750 -o 100 -g 101 /var/lib/fnb-asset-scan
docker compose --profile media-scan up -d clamav
docker compose --profile media-scan exec -T clamav clamdscan --config-file=/etc/fnb-clamav/clamd.conf --ping 1:1
```

Nếu đã có daemon ClamAV được quản lý trên host, đặt socket tên `clamd.sock` vào thư mục cấu hình bởi `FNB_IMAGE_SCAN_DIR` với quyền cho GID 101 truy cập. Cấp ngân sách RAM theo tài liệu ClamAV và kiểm tra số dư bộ nhớ cho POS trước khi dùng chung VPS. Kiểm bằng ảnh hợp lệ từ tài khoản thử sau khi đổi bản. [Tài liệu triển khai ClamAV](https://docs.clamav.net/manual/Installing/Docker.html)

### Nguồn IP cho API, nhật ký và QR

Caddy và API kết nối qua `fnb_proxy`, với IP cố định của Caddy. API và PostgreSQL dùng mạng riêng của ứng dụng. Chỉ Caddy publish cổng web. Nếu dải mặc định va chạm trên VPS, đặt đồng thời `FNB_PROXY_SUBNET`, `FNB_CADDY_API_IP` và `FNB_API_PROXY_IP` trong `.env` trước khi chuyển bản. Triển khai Caddy và API cùng lần để cả hai cùng dùng ranh giới mới.

Khi DNS trỏ trực tiếp, để `FNB_CADDY_TRUSTED_EDGE_CIDRS` trống. Khi bật Cloudflare proxy, dùng Full (strict), khai báo danh sách IPv4 và IPv6 chính thức dùng tới origin trong biến này, phân cách CIDR bằng dấu cách, và đối chiếu danh sách với quy tắc ingress vào cổng web trên VPS. Caddy chỉ sử dụng `CF-Connecting-IP` từ nguồn đã khai báo và chuyển một địa chỉ duy nhất cho API. Giới hạn ingress web vào Cloudflare theo mô hình triển khai đã duyệt. [Cloudflare IP ranges](https://www.cloudflare.com/ips/) · [Bảo vệ origin](https://developers.cloudflare.com/fundamentals/security/protect-your-origin-server/)

Sau khi chuyển bản, đăng nhập từ máy quầy rồi đối chiếu IP ở **Bảo mật Quét QR** và nhật ký đăng nhập. Kiểm lại Wi‑Fi khách với đúng cấu hình cho phép của quán, đồng thời xác nhận HTTPS và Socket.io hoạt động.

### Origin và cookie phiên POS

Đặt `FNB_CORS_ORIGIN` đúng địa chỉ HTTPS mà nhân viên mở POS, gồm cổng nếu dùng cổng khác mặc định. Login, refresh và logout từ trình duyệt cần origin trong danh sách. Khi chuyển sang `__Host-refreshToken`, nhân viên đang dùng cookie tên cũ cần đăng nhập lại một lần. Kiểm tra ba thao tác phiên qua địa chỉ POS chính sau khi triển khai.

Socket.io đối chiếu Origin với cùng danh sách ở transport và namespace. Polling cùng origin có thể dùng `Sec-Fetch-Site: same-origin` khi trình duyệt không gửi Origin. Client không gửi cả hai header vẫn cần access token hoặc thông tin phiên QR hợp lệ để vào namespace. Tại cổng HTTP của Caddy, đường trang web chuyển sang HTTPS. Đường API, Socket.io và nội bộ trả `404`. Cấu hình URL của mỗi client bằng `https://`.

### Cấu hình và xoay khóa phiên

Đặt `FNB_TOKEN_ISSUER` là URL định danh ổn định và riêng cho từng môi trường. Nếu bỏ trống, API dùng origin đầu tiên trong CORS. Tạo `FNB_JWT_SECRET` và `FNB_QR_SESSION_SECRET` bằng hai lần chạy riêng `openssl rand -hex 48` cho mỗi môi trường và lưu trong kho bí mật. Nếu bỏ trống khóa gốc QR, API dẫn xuất khóa MAC QR từ khóa gốc staff với mục đích riêng. Khi đã cấu hình khóa gốc độc lập, xoay khóa staff giữ hiệu lực phiên QR. Xoay khóa QR giữ hiệu lực phiên staff.

Lần chuyển đầu tiên sang cơ chế này làm hết hiệu lực JWT staff và mã phiên mang về đã phát. Mã QR đã in vẫn dùng được. Chuyển bản và xoay khóa trong cửa sổ bảo trì, xử lý xong các đơn mang về đang mở trước khi đổi khóa QR hoặc issuer. Dừng các replica cũ, cập nhật thống nhất giá trị mới, khởi động lại và kiểm login, refresh, WSS, menu công khai và gửi đơn mang về. Nhân viên đăng nhập lại sau khi thay khóa staff hoặc issuer. Khóa cũ hết hiệu lực ngay khi replica mới phục vụ. Nếu cần thu hồi riêng tài khoản, dùng chức năng thu hồi phiên.

### Bật và khôi phục xác thực hai bước

Trong **Hồ sơ → Bảo mật**, nhập mật khẩu hiện tại, quét QR hoặc nhập khóa vào ứng dụng xác thực, rồi xác nhận bằng mã 6 chữ số. POS hiển thị tám mã dự phòng một lần. Tài khoản đã bật từ console có thể cấp mã dự phòng ở cùng mục bằng mật khẩu hiện tại và một mã TOTP mới. Lưu các mã dự phòng riêng với thiết bị dùng để đăng nhập.

Khi mất thiết bị, chọn **Dùng mã dự phòng** trên màn hình đăng nhập. Mật khẩu và một mã dùng một lần hợp lệ cho phép vào POS ngay. Trong vòng 10 phút, dùng mật khẩu hiện tại để thiết lập lại ứng dụng xác thực trong **Hồ sơ → Bảo mật**, kể cả sau khi dùng mã dự phòng cuối. Xác nhận ứng dụng mới sẽ thay toàn bộ mã dự phòng cũ. Tắt MFA hoặc cấp lại bộ mã dự phòng yêu cầu mật khẩu và mã TOTP mới. Các thay đổi có hiệu lực khi hoàn tất và xoay phiên hiện tại. Super Admin cần bật MFA và nhập mã TOTP chưa dùng để đổi tên đăng nhập, đổi nhân sự liên kết hoặc đặt lại mật khẩu của tài khoản khác.

Production cần `FNB_MFA_ENCRYPTION_KEY` (32 byte hex từ `openssl rand -hex 32`). Lưu khóa trong kho bí mật, giữ bản sao riêng với bản sao PostgreSQL và đồng bộ giờ máy chủ, máy POS và điện thoại.

Nếu người dùng mất cả thiết bị lẫn mã dự phòng, xác minh danh tính theo quy trình quản trị trước khi hỗ trợ qua console bảo trì. Dừng API để ngắt các socket đang mở. Nạp khóa của API đích vào shell và chạy lệnh sau bằng terminal riêng, dùng DSN TLS của môi trường bảo trì. Người dùng đưa khóa thiết lập trực tiếp vào ứng dụng rồi xác nhận trên terminal riêng. Chạy lại dịch vụ API sau khi hoàn tất, đăng nhập bằng mã mới và tạo lại mã dự phòng trong Hồ sơ.

```bash
docker compose --profile maintenance run --rm -e FNB_MFA_ENCRYPTION_KEY --entrypoint node db-maintenance \
  --import tsx prisma/provision-mfa.ts <username> --replace
unset FNB_MFA_ENCRYPTION_KEY
```

Nếu mất khóa mã hóa MFA, đặt khóa mới và cấp lại cho các tài khoản đã bật MFA trước khi mở lại truy cập. Giữ khóa thiết lập và mã xác thực ngoài chat, ticket, ảnh chụp, nhật ký và terminal có ghi lại nội dung.

### Chính sách mật khẩu tài khoản POS

Mật khẩu mới phải dài 15–128 ký tự Unicode. Backend áp cùng chính sách cho cấp tài khoản, tạo nhân sự kèm tài khoản, đặt lại và tự đổi. Danh sách mật khẩu phổ biến được đóng gói tại API và so cục bộ. Backend cũng kiểm tên tài khoản, người dùng, cửa hàng và tên hệ thống với biến thể dấu, chữ hoa và số đầu/cuối. Mật khẩu cho phép khoảng trắng và chuẩn hóa Unicode NFC. [NIST SP 800-63B](https://pages.nist.gov/800-63-4/sp800-63b.html) · [Nguồn danh sách zxcvbn-ts](https://zxcvbn-ts.github.io/zxcvbn/guide/languages/)

Hash cũ dùng bcrypt vẫn đăng nhập theo thông tin đã có. Khi cấp, đổi hoặc đặt lại mật khẩu, API ghi định dạng scrypt v1 có salt ngẫu nhiên. Chọn image quay lui đọc được cả hai định dạng trước khi chuyển bản. Sau khi hệ thống có hash scrypt, image cũ chỉ biết bcrypt sẽ từ chối những tài khoản đã được cập nhật. [OWASP Password Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)

### Sao lưu PostgreSQL theo lịch

Xem [Disaster Recovery Runbook](docs/operations/disaster-recovery.md) để chọn bản đêm, phục hồi Web/API/PostgreSQL, đo RTO và tổ chức diễn tập hằng tháng. [Biên bản 21/12/2026](docs/qa/disaster-recovery-2026-12-21.md).

Chạy `sh scripts/backup.sh` từ job riêng có `pg_dump`, `gzip`, `sha256sum`, AWS CLI và đường kết nối tới PostgreSQL. Cấp `POSTGRES_HOST`, `POSTGRES_USER`, `POSTGRES_DB`, `POSTGRES_PASSWORD` và `PGSSLROOTCERT` cho job. Tên host phải khớp chứng chỉ. Cấu hình R2 của job gồm `FNB_R2_ACCOUNT_ID`, `FNB_R2_BACKUP_BUCKET`, `FNB_R2_ACCESS_KEY_ID` và `FNB_R2_SECRET_ACCESS_KEY`. Giới hạn thông tin xác thực R2 trong bucket backup và cấp quyền tải lên cùng quyền đọc lại đối tượng.

Job tạo một đối tượng `.sql.gz` với tên duy nhất dưới `daily/`. Mã thoát `0` xác nhận script đã tải lên, tải lại đúng đối tượng và đối chiếu SHA-256 với bản dump. Cấp đủ dung lượng tạm cho hai bản nén trong lúc xác minh và phát cảnh báo nếu job trả lỗi. Diễn tập phục hồi định kỳ bằng cách tải đúng đối tượng, kiểm `gzip -t`, nạp SQL vào PostgreSQL cô lập với `psql -v ON_ERROR_STOP=1` và đối chiếu dữ liệu với nguồn. [AWS CLI trên R2](https://developers.cloudflare.com/r2/examples/aws/aws-cli/) · [Sao lưu SQL PostgreSQL](https://www.postgresql.org/docs/16/backup-dump.html)

### Sao lưu thủ công qua bot Telegram

Với chat nhóm, đặt `FNB_TELEGRAM_BACKUP_USER_IDS` trong `/etc/fnb-monitor.env` thành danh sách ID người dùng Telegram được cấp quyền, phân cách bằng dấu phẩy. Với chat riêng đã cấu hình, người dùng có ID trùng `FNB_TELEGRAM_CHAT_ID` có thể gọi lệnh khi danh sách để trống. Tài khoản được cấp quyền gửi `/backup` bằng danh tính cá nhân. [Telegram Bot API](https://core.telegram.org/bots/api#message)

Lệnh lưu bản `.sql.gz` dưới `FNB_PROJECT_DIR/backups`. Tài khoản chạy bot phải sở hữu thư mục này. Job đặt quyền thư mục `0700` và tệp `0600`. Phản hồi Telegram gồm trạng thái, tên và dung lượng tệp. Trạng thái thành công xác nhận bản sao cục bộ đã qua kiểm gzip.

### API báo cáo nội bộ

Triển khai API và các job báo cáo cùng đợt. Dành một bí mật riêng cho mỗi dịch vụ `bot`, `daily`, `weekly` và `alert`. Trong kho bí mật, tạo cho mỗi dịch vụ 32 byte ngẫu nhiên dưới dạng chuỗi hex chữ thường dài 64 ký tự. Ghi chuỗi gốc vào `FNB_BIZ_API_SECRET` trong tệp `/etc/fnb-biz-api-<dịch-vụ>.env` của chính dịch vụ đó, với chủ sở hữu `root` và quyền `0600`. Giữ nội dung token khỏi lịch sử lệnh và nhật ký. Trong `.env.production`, đặt biến `FNB_BIZ_API_<DỊCH_VỤ>_SHA256` thành SHA-256 của chuỗi hex **không có ký tự xuống dòng**.

Trong tệp của riêng dịch vụ `bot`, đặt thêm `FNB_BIZ_DB_PASSWORD` bằng một bí mật độc lập cùng định dạng. Trình cài `scripts/monitoring/install-vps-monitoring.sh` đồng bộ role `fnb_bot_ro` từ tệp này sau khi PostgreSQL đã chạy và migration hoàn tất. PostgreSQL cần xác thực mật khẩu từ mạng Compose. Kiểm tra kết nối đã xác thực cho role trước khi đưa bot vào vận hành. Các job ngày, tuần và cảnh báo chạy trên mạng Compose riêng, gọi API qua socket và dùng token Telegram, chat ID, tên quán và ngưỡng cảnh báo từ `/etc/fnb-biz-report.env`. Trình cài tạo tệp này từ cấu hình bot ở lần đầu. Khi xoay token Telegram, cập nhật cả hai tệp trước khi khởi động lại.

1. Tạo thư mục socket trên host bằng `sudo install -d -m 0700 -o 1000 -g 1000 /var/lib/fnb-biz-api`. Bật `FNB_BIZ_API_SOCKET=/run/fnb-biz-api/reports.sock` trong API container. Compose gắn thư mục host vào đúng đường dẫn này.
2. Khởi động bản API mới rồi chạy trình cài trong cửa sổ bảo trì. Trình cài dựng image cho bốn worker, cấu hình quyền DB và cập nhật các unit systemd. Worker chạy bằng UID 1000, hệ tệp chỉ đọc và không gắn Docker socket. Bot và cảnh báo lưu trạng thái vào hai thư mục riêng.
3. Để kiểm tra báo cáo mà không gửi Telegram, chạy `docker compose -f docker-compose.yml -f scripts/monitoring/compose.business.yml run --rm --no-deps -T biz-daily scripts/monitoring/daily-biz-report.py --mode daily --stdout`. Đổi thành `biz-weekly` với `--mode weekly` để kiểm báo cáo tuần. Với cảnh báo, dùng `biz-alert scripts/monitoring/biz-alert-probe.py --stdout --dry-run`. Caddy trả HTTP `404` cho đường dẫn nội bộ. Nhật ký API ghi `business-report-access` cùng danh tính dịch vụ, báo cáo, quyết định cấp quyền và request ID.

### Content Security Policy của frontend

Caddy thực thi CSP cho HTML frontend và service worker. JavaScript và font tải từ origin của POS. Chính sách cho phép CSS inline phục vụ bố cục và phiếu in, ảnh HTTPS cho URL thương hiệu, ảnh `data:` và `blob:` cho xem trước, cùng audio cục bộ. Socket.io dùng WSS cùng host và cổng. RawBT mặc định dùng WebSocket loopback trên cổng `40213`, và Cầu nối PC (`LOCAL_BRIDGE`) dùng HTTP loopback trên cổng `40214` (`http://127.0.0.1:40214`, `http://localhost:40214`).

Nếu máy quầy dùng địa chỉ RawBT hoặc cổng Local Bridge tuỳ chỉnh, hoặc build frontend đặt `VITE_API_BASE_URL` hay `VITE_SOCKET_URL` khác origin, khai báo đúng nguồn kết nối trong biến Compose `FNB_WEB_CSP_CONNECT_SOURCES` ở tệp `.env` của host. Mỗi nguồn gồm scheme, host và cổng nếu có. Khi kiểm thử một cấu hình mới, có thể đặt `FNB_WEB_CSP_HEADER=Content-Security-Policy-Report-Only` để thu sự kiện vi phạm trong trình duyệt thử. Sau khi xác nhận các luồng quầy và QR hoạt động, bỏ biến này để áp chính sách mặc định. [Caddy header](https://caddyserver.com/docs/caddyfile/directives/header) · [CSP connect-src](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/connect-src)
