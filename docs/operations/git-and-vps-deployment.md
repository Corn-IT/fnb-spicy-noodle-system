# Từ Git đến VPS phục vụ quán

Người vận hành cần biết mình đang chuẩn bị host lần đầu, đang cập nhật checkout hay đang thay bản mà khách sử dụng. `git pull` chỉ cập nhật file trong checkout. API chạy từ image, web nằm trong image Caddy, còn dữ liệu ở volume PostgreSQL.

## Git và phạm vi của CI

**Quy trình Git cho một người phát triển.** Chủ dự án có thể duyệt từng bước hoặc duyệt nhiều bước cùng lúc. Agent chỉ thực hiện các bước đã được duyệt.

1. **Tích hợp trên `develop`.** Kiểm tra diff, chạy typecheck, test và lint theo [Rule Git](../../.agents/rules/07-deployment-and-git.md). Có thể dùng nhánh `feat/` hoặc `fix/` nếu cần tách công việc. Khi được duyệt, commit và push trực tiếp lên `origin/develop`. Theo dõi CI của sự kiện `push` đến khi hoàn tất.
2. **Đưa thay đổi vào `main`.** Khi CI trên `develop` đạt và chủ dự án đồng ý, mở PR từ `develop` vào `main`. Tóm tắt diff, kiểm tra CI riêng của sự kiện `pull_request` và báo cáo trước khi merge. Chỉ merge khi chủ dự án duyệt đúng phiên bản đã kiểm tra. Nếu HEAD thay đổi, đối chiếu lại diff, CI và phạm vi đã duyệt. Không push trực tiếp lên `main`. Hotfix từ `main` cũng đi qua PR và phải được đồng bộ về `develop`.
3. **Sau merge.** Theo dõi CI của sự kiện `push` trên `main` tại SHA merge. Khi cần đồng bộ, fetch hai nhánh và kiểm tra lịch sử. Chỉ fast-forward `develop` nếu là tổ tiên của `main` và đã được duyệt đồng bộ. Theo dõi CI của lần push đó. Nếu hai nhánh phân kỳ, báo cáo khác biệt trước khi tích hợp, không force push.
4. **Production.** Chỉ deploy khi được duyệt riêng cho SHA trên `main` đã qua CI. Sao lưu và xác minh khả năng phục hồi trước khi chuyển phiên bản. Kiểm tra quyền đọc Handbook trong image ứng viên, sau đó kiểm tra health và smoke test các luồng liên quan sau triển khai. Thay đổi chỉ liên quan CI hoặc tài liệu thường không cần deploy.

**Branch Protection hiện tại.** Cả hai nhánh yêu cầu `Monorepo Quality Gate` và `Ops & Monitoring Checks` từ GitHub Actions. GitHub không bắt buộc PR, review hay cập nhật nhánh theo base mới nhất. Admin được miễn áp dụng, nên push trực tiếp có thể hiện `Bypassed rule violations` khi hai check còn chờ. Quy định PR vào `main` và duyệt merge ở trên là quy trình của dự án. Giữ nguyên cấu hình bảo vệ.

**Đọc kết quả CI.** Xác minh đúng nhánh, sự kiện và SHA. Với PR, đối chiếu cả số PR và HEAD mới nhất. Cả hai job phải thành công. Nếu có cảnh báo bypass, ghi nhận trong báo cáo và vẫn theo dõi CI. Nếu thiếu lượt chạy, job bị hủy hoặc thất bại, dừng bước tiếp theo, kiểm tra log và báo cáo. Nếu đã push, commit vẫn nằm trên nhánh. Sửa bằng commit tiếp theo hoặc revert sau khi được duyệt rồi kiểm tra lại.

[Workflow CI](../../.github/workflows/ci.yml) trên push/PR vào hai nhánh kiểm type, lint, Vitest, build, dependency audit và bộ kiểm tra script vận hành. Job `Ops & Monitoring Checks` còn [kiểm tra quyền đọc Handbook trong Docker](../development/testing.md#hồi-quy-quyền-handbook-trong-image-api) trên image dựng từ checkout CI. Vẫn phải kiểm tra lại image thực tế trên VPS trước khi thay container vì quyền tệp của checkout có thể khác. Sau khi CI thành công, người triển khai mới chọn commit và gói phát hành cho VPS. [Rule Git](../../.agents/rules/07-deployment-and-git.md)

Cả hai job dùng `actions/checkout@v7`. Job monorepo chạy `pnpm/action-setup@v6` trước `actions/setup-node@v7` để đọc phiên bản pnpm từ `package.json` và bật cache pnpm khi thiết lập Node.js 24. Job vận hành dùng `actions/setup-python@v7` để cài Python 3.12. Cả bốn action chạy bằng Node.js 24.

Xem [biến cấu hình theo từng tiến trình](runtime-configuration.md) để đặt đúng file trước khi build hoặc khởi động và [job giám sát](monitoring-and-backups.md) để kiểm systemd sau triển khai.

## VPS mới cần chuẩn bị gì?

| Thành phần | Nơi cần | Cách xác nhận |
|---|---|---|
| Git, Bash, curl, OpenSSL | Host Linux dùng checkout, kiểm health và cấp chứng chỉ nội bộ | `git --version`, `bash --version`, `curl --version`, `openssl version` |
| Docker Engine, Compose plugin, Buildx | Host chạy stack. Buildx phục vụ dựng image | `docker info`, `docker compose version`, `docker buildx version` |
| Domain, DNS, cổng TCP 80 và 443 | Caddy là cổng công khai. API và PostgreSQL dùng mạng nội bộ Compose | Đối chiếu DNS với đường vào host và giá trị `DOMAIN` |
| Chứng chỉ/CA, secret API, principal bảo trì và mật khẩu runtime | Host triển khai. Tệp ví dụ cung cấp tên biến | [Mẫu production](../../.env.production.example) · [Compose](../../docker-compose.yml) |
| systemd, Python 3, cấu hình Telegram, fail2ban theo cấu hình vận hành | Host bật giám sát và các bot. Các bot nghiệp vụ có Compose riêng | `systemctl --version`, `python3 --version`, `sudo fail2ban-client status sshd` |
| `pg_dump`, `gzip`, AWS CLI, `sha256sum`, CA và thông tin R2 | Môi trường thực thi job backup | [Script backup và các biến đầu vào](../../scripts/backup.sh) |
| Python 3, Docker Buildx, Syft | Máy dựng gói API truy vết được | [Script dựng bản phát hành](../../scripts/build-api-release.sh) |
| ClamAV, chữ ký còn hiệu lực và thư mục socket chia sẻ | Host có phục vụ ảnh đã quét. Profile đóng gói dùng image AMD64 và giới hạn RAM 3 GB | [Thiết lập bộ quét](../../README.md) · [Cấu hình ClamAV](../../scripts/clamav) |

Node, pnpm, Prisma CLI và bộ biên dịch đã có trong các stage Docker tương ứng. Khi chạy ứng dụng trực tiếp để phát triển, dùng bộ cài trên máy theo [quickstart](../../README.md).

### Cài gói trên Ubuntu 24.04 mới

Cài `git`, `ca-certificates`, `curl` và `openssl` từ APT. Với Docker CE, thêm kho APT chính thức của Docker cho Ubuntu và khoá ký theo hướng dẫn của nhà phát hành, rồi cài cả hai plugin mà repo sử dụng. [Hướng dẫn thêm kho Docker cho Ubuntu](https://docs.docker.com/engine/install/ubuntu/#install-using-the-apt-repository)

```bash
sudo apt update
sudo apt install git ca-certificates curl openssl
# Sau khi thêm kho Docker CE
sudo apt update
sudo apt install docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo systemctl is-active docker
sudo docker compose version
sudo docker buildx version
```

Khi host bật giám sát, chuẩn bị Python 3, `procps` (lệnh `free`), `coreutils` (gồm `df` và `timeout`), cùng systemd và fail2ban. Với chính sách cập nhật Ubuntu của repo, cài `unattended-upgrades` và áp các file timer theo hướng dẫn. Script Python chạy trong image bot đã mang theo PostgreSQL client và tzdata. [Health probe](../../scripts/monitoring/health-probe.sh) · [Chính sách Ubuntu](../../scripts/ubuntu-security/README.md) · [Image bot](../../scripts/monitoring/Dockerfile.business)

### Vừa pull xong cần làm gì với file đã đổi?

| Đường dẫn trong diff từ bản đang chạy đến bản mới | Thành phần chịu tác động | Thao tác trên VPS khi triển khai bản mới |
|---|---|---|
| Tài liệu, rules hoặc skill | Hướng dẫn và tooling máy phát triển | Đọc hướng dẫn mới. Bản cập nhật thuần tài liệu có thể kết thúc ở bước pull. |
| `apps/web-app/`, `Dockerfile.caddy`, `Caddyfile` | Web tĩnh, proxy và header | Build hoặc nạp image Caddy của bản mới, tạo lại service Caddy, kiểm trang web và đường API qua HTTPS. |
| `apps/api-server/src/` hoặc Dockerfile API | Backend HTTP, Socket.io và tiến trình nền | Nạp image API tương ứng, kiểm health và chức năng có thay đổi. |
| `packages/shared/`, lockfile hoặc manifest workspace | Cả web và API nếu dùng hợp đồng hoặc phụ thuộc thay đổi | Dựng các image tiêu thụ thay đổi từ cùng commit, bao gồm maintenance khi liên quan. |
| `apps/api-server/prisma/` | Schema, quyền runtime và dữ liệu cơ sở | Sao lưu, chạy maintenance đúng revision, cấp lại quyền. Soát nội dung seed khi release có thay đổi về danh mục. |
| Compose, TLS hoặc mẫu env | Mạng, volume, quyền đọc, cấu hình runtime | So sánh từng biến với cấu hình đang dùng, kiểm `docker compose config --quiet`, thay service bị ảnh hưởng. |
| `scripts/monitoring/`, `scripts/ubuntu-security/` | Các job ngoài vòng đời API | Soát unit/timer, image bot và thiết lập host theo đúng file thay đổi. Kiểm thời điểm chạy tiếp theo bằng `systemctl list-timers 'fnb-*'`. |
| `scripts/cash-drawer-bridge/` | Cầu nối PC thu ngân (Windows 11 / macOS) | **Không cài trên VPS.** Copy thư mục này sang PC tại quán có Node.js >= 20, chạy `install-windows-startup.ps1` và dán URL/Token vào `/pos/printer`. |

## Cài lần đầu trên host Linux

1. Clone repo, chọn commit đã duyệt. Chạy các lệnh Compose từ thư mục chứa `docker-compose.yml`. Kiểm kiến trúc CPU và dung lượng trước khi nạp gói cấp cho host. Gói API mặc định và image ClamAV trong Compose dùng AMD64.
2. Tạo bộ TLS nội bộ ở đường dẫn mới bằng `sudo sh scripts/provision-internal-tls.sh /etc/fnb-internal-tls`. Đặt `FNB_TLS_DIR` trong `.env`. Chứng chỉ lá phải có tên DNS `postgres` và `api-server`; các client trong container đọc CA ở `/etc/fnb-tls/ca.crt`. Dùng CA và private key hiện hành khi cập nhật host đã có chứng chỉ hợp lệ. [Script cấp TLS](../../scripts/provision-internal-tls.sh)
3. Chuẩn bị ba tệp ở root, giới hạn quyền đọc (ví dụ `chmod 600 .env .env.production .env.maintenance`). Trong `.env` đặt các biến nội suy Compose như `DOMAIN`, `POSTGRES_PASSWORD`, `FNB_TLS_DIR`. Trong `.env.production` đặt cấu hình API, DSN của `fnb_runtime`, origin HTTPS, JWT và khoá MFA. Trong `.env.maintenance` đặt `DATABASE_URL` của tài khoản thực hiện migration. DSN trong container trỏ tới `postgres`, yêu cầu TLS và CA của cụm. Chỉ đưa biến cần thiết cho từng service. [Biến được API kiểm tra](../../apps/api-server/src/config/env.config.ts)
4. Chuẩn bị thư mục socket nghiệp vụ `/var/lib/fnb-biz-api` cho UID/GID 1000, mode 0700. Nếu dùng ClamAV đóng gói, tạo thư mục socket ảnh cho UID 100/GID 101, mode 0750, xác minh checksum và nạp image đúng tag ở Compose. Service này có `pull_policy: never`. Khởi động bằng `docker compose --profile media-scan up -d clamav` và kiểm `clamdscan --ping` trong container theo README. Có thể dùng daemon ClamAV trên host với cùng socket/quyền. Thiếu bộ quét, ảnh chưa xác minh có thể trả 503.
5. Kiểm cú pháp cấu hình, dựng các image cần cho stack, khởi động DB và chạy migration. Khi một lệnh lỗi, đọc kết quả của bước đó trước khi mở dịch vụ cho quán.

   ```bash
   docker compose --profile maintenance config --quiet
   docker compose --profile maintenance build --pull postgres api-server db-maintenance caddy
   docker compose up -d postgres
   docker compose --profile maintenance run --rm db-maintenance
   ```

6. Nạp `FNB_RUNTIME_DB_PASSWORD` của role runtime vào môi trường terminal từ kho bí mật. Cấp quyền sau migration, rồi nạp danh mục và cấu hình cơ sở. Dữ liệu bàn, menu và tài khoản demo thuộc môi trường thử riêng.

   ```bash
   docker compose exec -T -u postgres -e FNB_RUNTIME_DB_PASSWORD postgres psql -X -U postgres -d fnb_pos < scripts/provision-pos-runtime.sql
   unset FNB_RUNTIME_DB_PASSWORD
   docker compose --profile maintenance run --rm db-maintenance db seed
   ```

7. Khi DB chưa có người dùng, chạy bootstrap Super Admin trong terminal riêng, với `FNB_MFA_ENCRYPTION_KEY` của chính API đích. Nhập mật khẩu và xác nhận mã TOTP theo prompt. Giữ khoá này trong kho bí mật để các lần nâng cấp đọc được MFA đã lưu. [Lệnh bootstrap](../../README.md#6-triển-khai-production-với-docker-compose) · [Chương trình bootstrap](../../apps/api-server/prisma/bootstrap-superadmin.ts)
8. Ghi ID mục tiêu của Web và API. Khi PostgreSQL đã healthy, dùng [lệnh chuyển bản với ID đã duyệt](#kiểm-tra-handbook-trước-khi-chuyển-phiên-bản) để kiểm tra image rồi khởi động Web và API. [Đối chiếu ID Web và API](#đối-chiếu-image-đang-phục-vụ-với-git). Dùng `docker compose ps` và `curl -fsS "https://$DOMAIN/api/v1/health"` (đặt biến shell `DOMAIN` thành tên miền thật). Kiểm API trả `status=ok` và `database=connected`, tải trang đăng nhập qua HTTPS. Thiết lập tài khoản, bàn, thực đơn và người nhận VietQR của quán.
9. Nếu dùng giám sát và bot, cấu hình `/etc/fnb-monitor.env`, `/etc/fnb-biz-bot.env` và đường dẫn checkout. Đọc các thay đổi về role đọc, unit, timer và thư mục state trước khi chạy installer bằng quyền quản trị. Sau khi cài, kiểm `systemctl list-timers 'fnb-*'` và trạng thái unit tương ứng. Kiểm backup R2 bằng tải lại đối tượng, checksum và diễn tập restore trong DB tách biệt. [Installer](../../scripts/monitoring/install-vps-monitoring.sh) · [Mẫu env bot](../../scripts/monitoring/fnb-biz-bot.env.example) · [Cập nhật bảo mật Ubuntu](../../scripts/ubuntu-security/README.md)

## Sau khi pull một bản mới

Nếu cần phục hồi dữ liệu, theo [Disaster Recovery Runbook](disaster-recovery.md). Dùng DB riêng để xác minh trước khi chuyển phiên bản. Không chuyển lưu lượng thật vào lab.

1. Ghi lại commit, container/image đang chạy, cấu hình Compose dùng khi khởi động và bản backup có thể phục hồi. Dùng `git status --short --branch`, `git rev-parse HEAD` và các lệnh inspect bên dưới. Duy trì đúng checkout và project Compose để dùng đúng volume dữ liệu.
2. Lấy bản đã duyệt. Khi theo nhánh phát hành dùng `git pull --ff-only` và đối chiếu `git rev-parse HEAD` với SHA dự kiến. Xem `git diff --name-status <sha-cu> <sha-moi>` cho migration, Dockerfile, Compose, mẫu env, script TLS, quyền DB, monitoring, web và API. Bổ sung biến mới từ mẫu vào tệp thực tế, giữ giá trị hiện hành của khoá/DSN. Nếu thay TLS, chuẩn bị bộ mới riêng và chuyển đồng bộ các bên dùng CA.
3. Dựng hoặc nạp các image tương ứng với phần thay đổi. Với bản vá gói hệ điều hành trong image, dùng build `--pull --no-cache` theo rule triển khai. Nếu bản phát hành có hồ sơ API, kiểm `SHA256SUMS`, nạp `api-image.tar` và dùng overlay `compose.api-release.yml` của gói khi khởi động API với `--no-build --pull never`. Web mới cần dựng và thay container Caddy. [Quy trình release](../../README.md#hồ-sơ-truy-vết-và-rollback-của-api)
4. [Kiểm tra quyền đọc Handbook trong image](#kiểm-tra-handbook-trước-khi-chuyển-phiên-bản) trước khi thay container hoặc thay đổi DB. Nếu diff có thay đổi schema hoặc migration, áp dụng bằng image maintenance khớp revision và cấp lại quyền runtime. Bổ sung seed cơ sở khi bản phát hành thay đổi dữ liệu mặc định. Truyền cặp ID đã duyệt khi chạy script trong cửa sổ triển khai. [Đối chiếu ID Web và API](#đối-chiếu-image-đang-phục-vụ-với-git), sau đó kiểm health, web, đăng nhập và tính năng thay đổi. Khi script giám sát hoặc unit thay đổi, đối chiếu cấu hình thực đang chạy trước khi áp dụng installer.
5. Để quay lui, dùng gói phát hành trước đã xác minh, kiểm tương thích với schema hiện tại. Nếu migration làm bản cũ không tương thích, lập phương án phục hồi DB từ bản sao đã diễn tập và tính tới giao dịch phát sinh sau backup.

Sau khi đồng bộ hai nhánh và đưa bản lên VPS, kiểm lại HTTPS, trang đăng nhập, service worker, manifest và route công khai. Ghi bản đang chạy để dùng cho [ca thực địa trước mở bán](../qa/responsive-acceptance-2026-12/README.md).

## Đối chiếu image đang phục vụ với Git

Áp dụng cho lần cài đầu, cập nhật và rollback. [Script chuyển phiên bản](../../scripts/start-web-api.sh) đọc cấu hình Compose hiệu lực của `api-server` và `caddy`, dùng `image` khai báo hoặc tên build mặc định `<project>-<service>`. Script lưu cả hai ID local trước khi kiểm tra Handbook và kiểm lại hai tham chiếu trước khi chạy `up`. Dùng cùng context, thư mục dự án, tên project và overlay trong suốt lượt triển khai. Không build hoặc retag đồng thời.

**Trước khi chuyển bản**, ghi SHA nguồn đã duyệt, Docker context, project Compose, các file overlay và ID đầy đủ của từng image mục tiêu vào biên bản. Ghi riêng hai ID đang chạy để quay lui. Nếu chỉ thay một dịch vụ, mục tiêu của dịch vụ giữ nguyên là ID đang phục vụ đã xác minh. Khi rollback, dùng cặp ID của bản quay lui.

- Với Web (`caddy`) và API (`api-server`) build tại chỗ, lấy ID từ kết quả build hoặc `docker image inspect --format '{{.Id}}' "$REF"` trên đúng Docker daemon với từng tham chiếu đã xác minh. Ghi nguồn build cho từng ID. Không dùng tag `latest` hoặc tra lại tag sau khi chuyển để đặt kỳ vọng.
- Với [gói API](../../scripts/build-api-release.sh), kiểm checksum và đối chiếu `localImageId`, `sourceRevision` trong `api-release.json` với image đã nạp và SHA đã duyệt. Kiểm nhãn bằng `docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$API_ID"`. Nếu không có nhãn và không có hồ sơ gắn ID với SHA, ghi **chưa xác minh phiên bản**. Không suy ra revision từ checkout hay tag.

**Khi triển khai**, đặt `API_ID` và `WEB_ID` bằng hai ID đã duyệt (`sha256:` và 64 ký tự hex). Truyền chúng vào [lệnh khởi động](#kiểm-tra-handbook-trước-khi-chuyển-phiên-bản) qua `FNB_EXPECTED_API_ID` và `FNB_EXPECTED_WEB_ID`. Nếu chỉ truyền một biến, biến rỗng hoặc ID lệch, script dừng trước `up`. Để tương thích với lệnh cũ, nếu bỏ cả hai biến, script lấy hai ID ban đầu của Compose làm mốc. Cách này không phát hiện được tag đã trỏ sai từ trước.

**Sau khi `up --wait` thành công**, script tự lấy mọi container của từng dịch vụ bằng `ps --all --quiet`, kể cả container đã dừng. Mỗi dịch vụ phải có đúng một container `running` với `.Image` bằng ID đã lưu trước khi chuyển bản. Script kiểm tra cả hai dịch vụ dù một bên lỗi. Nếu truy vấn thất bại hoặc kết quả không đạt, script trả mã khác 0. Cả lỗi `up` và lỗi đối chiếu đều có thể xảy ra sau khi container đã được thay. Không có rollback tự động.

**Kiểm tra lại chỉ đọc** khi cần điều tra hoặc khi triển khai thủ công ngoài script. Dùng hai ID đã lưu trước đó, không chạy lại script khởi động để kiểm tra. Dùng đúng `-p` và các `-f` như lúc triển khai.

```bash
(
  set -u
  compose=(docker compose)
  # Ví dụ nếu đã triển khai bằng overlay API, thay dòng trên bằng
  # compose=(docker compose -f docker-compose.yml -f /path/to/compose.api-release.yml)
  failed=0
  for service in caddy api-server; do
    expected=${WEB_ID:-}
    if [[ $service == api-server ]]; then expected=${API_ID:-}; fi
    printf '%s expected=%s\n' "$service" "$expected"
    if ! cid=$("${compose[@]}" ps --all --quiet "$service") ||
       [[ ! $cid =~ ^[0-9a-f]{12,64}$ ]]; then
      echo "$service cần đúng một container trong stack POS" >&2
      failed=1
      continue
    fi
    if ! row=$(docker container inspect --format '{{.State.Status}} {{.Image}}' "$cid"); then
      failed=1
      continue
    fi
    printf 'container=%s state/image=%s\n' "$cid" "$row"
    if [[ ! $expected =~ ^sha256:[0-9a-f]{64}$ || $row != "running $expected" ]]; then
      echo "$service chưa đạt" >&2
      failed=1
    fi
  done
  exit "$failed"
)
```

Ghi thời điểm, container ID, trạng thái, ID dự kiến và thực tế của cả hai dịch vụ. So `.Image` với ID image local, không so với `.Config.Image`, ID container hay digest manifest của registry. Chỉ nghiệm thu khi lệnh trả 0, nguồn đã xác minh, HTTPS Web trả 200, `/api/v1/health` trả 200 với `status=ok` và `database=connected`, đăng nhập và smoke test đạt.

Nếu lệch dù health xanh, đánh dấu **chưa đạt**. Giữ bằng chứng, kiểm tra lại context, project, overlay, ánh xạ tag và container cũ. Không tự retag, restart hoặc xoá container. Báo chủ dự án để duyệt thay lại đúng dịch vụ hoặc quay lui tương thích schema, sau đó lặp lại toàn bộ kiểm tra.

## Kiểm tra Handbook trước khi chuyển phiên bản

Lần triển khai ngày 21/12/2026 gặp lỗi `EACCES` khi API đọc `pos.json`. Shell giữ `umask 077` sau bước backup, nên tệp mới lấy từ Git chỉ cho chủ sở hữu đọc. Giới hạn `umask 077` trong subshell sao lưu và dùng `umask 022` khi tạo checkout sạch cho build. Giữ bí mật và backup ở quyền riêng, không chạy chmod đệ quy toàn repo.

[Dockerfile](../../apps/api-server/Dockerfile) kiểm tra ở tầng runner sau `USER node`. [Script đóng gói](../../scripts/build-api-release.sh) kiểm tra image trước khi xuất tar. Khi nạp gói có sẵn, chạy lại trên VPS trước khi thay đổi DB. Thay biến bên dưới bằng tag hoặc ID image API đã xác minh.

```bash
bash scripts/check-api-image.sh "${API_IMAGE:?Cần image API đã build hoặc nạp}"
```

[Kiểm tra runtime](../../scripts/handbook/check-runtime.mjs) nạp catalog thật, đọc `pos.json`, `office.json` và toàn bộ ảnh sáng, tối, kể cả biến thể theo màn hình. Lệnh chạy bằng user mặc định của image, từ chối root, không kết nối mạng, không mount dữ liệu và không chạy entrypoint. Bất kỳ lỗi nào đều phải dừng phát hành. Nếu gặp lỗi quyền, kiểm tra quyền đọc tệp và quyền đi qua thư mục cha trong build context, dựng lại image và kiểm tra lại. Giữ nguyên bản đang phục vụ.

Sau khi sao lưu, chuẩn bị sẵn cả hai image, xác nhận PostgreSQL healthy và hoàn tất các bước DB đã duyệt nếu có, chọn một trong hai lệnh dưới đây ở thư mục dự án. Giữ đúng project Compose và các overlay đang dùng.

```bash
# Image dựng bằng Compose
FNB_EXPECTED_API_ID="${API_ID:?}" FNB_EXPECTED_WEB_ID="${WEB_ID:?}" bash scripts/start-web-api.sh

# Hoặc dùng image API đã nạp từ gói release
FNB_EXPECTED_API_ID="${API_ID:?}" FNB_EXPECTED_WEB_ID="${WEB_ID:?}" bash scripts/start-web-api.sh -f docker-compose.yml -f /path/to/compose.api-release.yml
```

Script khởi động API và Caddy với `--no-deps --no-build --pull never --wait`, không chạy migration. Lưu hai dòng kết quả đối chiếu rồi kiểm HTTPS, health DB, đăng nhập và luồng nghiệp vụ. Khi có lỗi, giữ log và thực hiện quy trình xử lý sai lệch ở trên.
