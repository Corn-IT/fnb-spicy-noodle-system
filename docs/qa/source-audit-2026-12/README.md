# Mốc đối soát hệ thống POS Mì Cay ngày 05/12/2026

**Mốc source** là commit `b7a63a5bfde9328fa44dbe989822b15e42822672`. **Mốc triển khai có biên bản** là `fb68ff8d4763f4b7530c9421ad9102fe11d66919`. Phép đo trực tiếp xác nhận dịch vụ công khai truy cập được. Để chốt phiên bản đang phục vụ, còn cần ghép image ID của container thực chạy với nhãn revision hoặc hồ sơ phát hành.

Để sử dụng tài liệu đã cập nhật, bắt đầu từ [mục lục](../../README.md). Trong [danh mục file Git](tracked-files.tsv), cột `tai_lieu_tra_cuu` dẫn mỗi file tại mốc gốc tới tài liệu sử dụng hoặc vị trí triển khai tương ứng. Hai cột `duong_dan` và `git_blob` ghi đường dẫn và blob tại commit gốc. Cột `tai_lieu_tra_cuu` dùng vị trí sau khi sắp xếp tài liệu. Các đường dẫn bắt đầu ở gốc repo. Những kết luận QA và bảng so sánh dựa vào nội dung cũ vẫn giữ mốc commit ban đầu.

## Giai đoạn 1 · Phiên bản và môi trường

| Nguồn | Bằng chứng thu được | Phạm vi kết luận |
|---|---|---|
| Git trên máy và GitHub | `HEAD`, `origin/main` và `git ls-remote origin refs/heads/main` cùng trả `b7a63a5`. Commit merge PR #14 lúc 10:34:07 +07. Tree `549733a682e1a406cd88710b9a8f092bd5585afe`. | Checkout `main` sạch trước khi tạo hồ sơ này. Các worktree khác được tách khỏi mốc. |
| CI trên GitHub | Workflow CI cho đúng SHA trên trả `completed/success`. Hai job chạy trên `ubuntu-latest`. Job monorepo cấu hình Node 24, job vận hành cấu hình Python 3.12. | Xác nhận workflow tại commit. CI dùng runner riêng. [Lần chạy CI](https://github.com/Corn-IT/fnb-spicy-noodle-system/actions/runs/47473981227) · [Workflow](../../../.github/workflows/ci.yml) |
| Máy phát triển | macOS 26.7.3, arm64, Node 22.23.5, pnpm 12.18.0. `pnpm -r typecheck` đạt ở cả ba package. `pnpm -r test` đạt 196 file, 1.428 test, gồm shared 105, API 645 và web 678. | Bằng chứng Vitest và kiểu dữ liệu trên máy phát triển. |
| Lab hiện có | Docker Compose 5.8.0. Context mặc định thiếu socket. Context `colima-fnb-security-build` có Docker Server 29.5.2, Linux aarch64, Ubuntu 24.04.4 LTS, 4 CPU, 4 GiB, đĩa khai báo 32 GiB. Không có container ở thời điểm kiểm tra. Profile `fnb-security-lab` đang dừng. | Có môi trường build cục bộ. Cả hai profile đã tồn tại trước đợt này. |
| QA tiền triển khai | Checkpoint ghi nhánh `qa/full-e2e-preprod`, kết thúc 09:05 +07 ngày 05/12. Có checklist riêng cho máy in, két, QR/GPS, âm thanh và Web Push trên thiết bị thật. | Kết quả lịch sử. Chưa xác định một staging thường trực hoặc đã có thiết bị thật nào được kiểm trong đợt này. [Checkpoint](../preprod-e2e-2026-12/checkpoint.json) · [Checklist tại quán](../preprod-e2e-2026-12/HARDWARE-UAT-CHECKLIST.md) |
| Production trong hồ sơ | Báo cáo ngày 05/12 ghi build lại trên VPS tại `fb68ff8`. Biên bản ngày 04/12 ghi Ubuntu 24.04 LTS AMD64 và một lần chuyển bản trước đó. Từ `fb68ff8` tới mốc source có 12 file thay đổi, gồm rules, tài liệu, workflow CI và test seed. | Dùng đúng ngày và revision khi dẫn mỗi biên bản. GitHub Deployments của repo trả danh sách rỗng tại lần tra cứu. [Báo cáo triển khai](../preprod-e2e-2026-12/FINAL-REPORT.md) · [Biên bản hệ điều hành](../security-verification-2026-11-29/build-inventory/vps-f55-applied-20261204.txt) |
| Production quan sát trực tiếp | GET HTTPS tới health lúc **10:48:38 +07 ngày 05/12/2026** trả HTTP 200, `status=ok`, `database=connected`. Timestamp phía API là `2026-12-05T03:48:38.265Z`. | Xác nhận API trả lời và báo kết nối DB tại thời điểm đo. Response không chứa revision, image ID hay phiên bản host. [Health](https://pos.anvattran.com/api/v1/health) |
| Console AZVPS | Lúc 11:21 +07 ngày 05/12/2026, portal đã xác thực và VNC kết nối được tới console hiển thị Ubuntu 24.04 LTS, tên máy `pos.anvattran.com`, tty1. Console đang ở `pos login:`. | Chưa có shell đăng nhập để đọc image ID, nhãn revision hoặc commit trên VPS. Đã đóng phiên VNC tạm. Mục ghép image với commit tiếp tục chờ xác minh. |
| VPS sạch cho giai đoạn 6 | Cấu hình đối chiếu dự kiến là Ubuntu 24.04 LTS, AMD64, Docker Engine và Compose, theo host đã ghi trong biên bản và mặc định `linux/amd64` của công cụ đóng gói. | Chờ chốt số CPU, RAM, đĩa và phiên bản Docker trên host thực. Môi trường sạch riêng sẽ dùng dữ liệu thử để chạy cả cài mới và cập nhật. |

### Phụ thuộc và nguồn bằng chứng

| Thành phần | Căn cứ trong repo | Cần đối chiếu khi vận hành |
|---|---|---|
| PostgreSQL, API NestJS, Caddy phục vụ web và proxy HTTP/Socket.io | [Compose](../../../docker-compose.yml), [Caddyfile](../../../Caddyfile), [Dockerfile PostgreSQL](../../../Dockerfile.postgres), [Dockerfile API](../../../apps/api-server/Dockerfile), [Dockerfile web/Caddy](../../../Dockerfile.caddy) | Image thực chạy, version DB, bản frontend trong image Caddy, nguồn cấp CA nội bộ, volume và cấu hình ingress áp dụng. |
| Scanner ảnh và công cụ DB | Profiles `media-scan` và `maintenance` trong Compose, [hướng dẫn triển khai](../../../README.md) | Kiểu kết nối ClamAV thực dùng và thời điểm chạy migration. Công cụ bảo trì chạy theo tác vụ. |
| Backup, bot và giám sát | [Backup](../../../scripts/backup.sh), [systemd monitoring](../../../scripts/monitoring/install-vps-monitoring.sh), [Compose business-monitoring](../../../scripts/monitoring/compose.business.yml) | Đích lưu backup, trạng thái timer, job đã chạy, dịch vụ Telegram và kết quả đối soát. Ghi mã tham chiếu và kết quả thay cho thông tin xác thực. |
| Dịch vụ ngoài và thiết bị | [Quy tắc triển khai](../../../.agents/rules/07-deployment-and-git.md), [module trợ lý](../../../apps/api-server/src/modules/ai-assistant/ai-assistant.module.ts), [checklist thực địa](../preprod-e2e-2026-12/HARDWARE-UAT-CHECKLIST.md) | Cloudflare/R2, Gemini, Web Push, VietQR, RawBT/LAN, máy in, két và mạng tại quán. Mỗi tích hợp cần ghi rõ có dùng tại môi trường đó hay không và bằng chứng tương ứng. |
| Công cụ của developer và agent | [Quy tắc dự án](../../../AGENTS.md), [skill lock](../../../skills-lock.json), [.graphifyignore](../../../.graphifyignore) | Có 33 thư mục trong `.agents/skills/` tại mốc Git, gồm cả module record. Runtime `_bmad/` có renderer cục bộ. Graphify có báo cáo cục bộ dùng tra cứu. Git bỏ qua các đầu ra này và `.env`. Skill ngoài repo và kết nối DBHub FnB thuộc cấu hình máy hoặc tài khoản. |

### Bằng chứng cần để chốt mốc tại quán

Đầu mối cần xác định là người vận hành VPS FnB hoặc nguồn biên bản phát hành có thể đối chiếu với container hiện tại. Ghi thời điểm, hệ điều hành, kiến trúc, tài nguyên, phiên bản Docker/Compose, ID của API và Caddy. Với API đóng bằng công cụ phát hành của repo, lấy nhãn revision của image và kiểm ID với `api-release.json`. Khi dùng Compose build trực tiếp và image thiếu nhãn, cần hồ sơ build ghép được đúng image ID với commit. Checkout Git tại thư mục triển khai chỉ xác định phiên bản của thư mục. [Công cụ tạo hồ sơ phát hành](../../../scripts/build-api-release.sh)

Các lệnh chỉ đọc sau dùng tại thư mục Compose của deployment, với đúng project và bộ file Compose mà quán đang dùng. Chỉ ghi các trường kết quả liên quan vào biên bản.

```sh
date -Iseconds
uname -m
cat /etc/os-release
nproc
free -h
df -h /
docker version --format '{{.Server.Version}}'
docker compose version
docker compose ps --format 'table {{.Service}}\t{{.Status}}'
for service in api-server caddy; do
  container_id=$(docker compose ps -q "$service")
  if [ -n "$container_id" ]; then
    image_id=$(docker inspect --format '{{.Image}}' "$container_id")
    docker image inspect --format '{{.Id}} {{index .Config.Labels "org.opencontainers.image.revision"}}' "$image_id"
  fi
done
```

## Giai đoạn 2 · Danh mục và đối chiếu hai chiều tại commit đã chốt

[Danh mục file Git](tracked-files.tsv) gồm **1.494 đường dẫn** với mode, blob ID, vai trò sơ bộ, phạm vi và nguồn để đối chiếu. Cột cuối trỏ tới điểm bắt đầu đọc. Việc một file đã được phân loại chưa xác nhận tài liệu mô tả đúng nội dung của file đó.

| Khu vực | File | Khu vực | File |
|---|---:|---|---:|
| apps | 790 | docs | 279 |
| .agents | 260 | scripts | 89 |
| packages | 52 | gốc repo | 19 |
| qa-evidence | 4 | .github | 1 |

[Danh mục API khai báo](http-endpoints.tsv) gồm **144 cặp method/path** từ decorator của **23 controller**, kèm handler, file và dòng. Đây là điểm vào để đối soát giai đoạn 3. Cần kiểm tra tiếp wiring, guard, schema, mã lỗi, nhánh nghiệp vụ và kết quả thực thi.

[Danh mục route UI](ui-routes.tsv) có 42 khai báo path hoặc index, bao gồm route lồng, redirect và fallback. Một URL có thể xuất hiện ở nhiều cấp. Cột guard ghi module được nêu trực tiếp trên route. Quyền kế thừa cần đối chiếu thêm khi kiểm thử. Danh mục hành vi phải mở rộng tới các nhánh trong màn hình, sự kiện [Socket.io](../../../packages/shared/src/constants/socket-events.ts), SQL, thiết bị và tác vụ vận hành.

### Đọc kết quả theo câu hỏi cần trả lời

| Câu hỏi | Danh mục | Đơn vị và bằng chứng |
|---|---|---|
| Từng phân hệ trong PRD đi qua trang và controller nào? | [16 phân hệ](features.tsv) | Tên feature, dòng trong PRD, trang React và controller liên quan. Một controller có thể phục vụ nhiều phân hệ. |
| Yêu cầu nào cần lần theo khi rà chi tiết? | [Yêu cầu và đề mục](requirements.tsv) | 486 mục gồm 149 mục từ 21 story, 112 mục PRD, 96 đề mục rules, 43 dòng RBAC, 46 đề mục hướng dẫn, 19 tình huống biên, 10 invariant và 11 mục UAT. Mã và dòng trỏ về nội dung gốc, gồm cả điều kiện ở các dòng tiếp theo. |
| Endpoint nào có mô tả tương ứng? | [Đối chiếu API hai chiều](http-doc-coverage.tsv) | 144 khai báo trong controller và 14 cách viết bổ sung từ tài liệu. Mỗi dòng ghi vị trí của handler hoặc test liên quan, căn cứ tài liệu nếu tìm thấy và kết luận về cách ánh xạ. |
| Sự kiện và mã lỗi nào có bên sử dụng? | [Socket.io](socket-events.tsv) · [Mã lỗi](error-codes.tsv) | 25 tên sự kiện và 59 mã lỗi. Tham chiếu API, web hoặc shared dùng để lần theo nơi phát, nơi nhận, điều kiện trả lỗi và thông báo UI. |
| Công việc nào chạy ngoài màn hình bán hàng? | [Dữ liệu và vận hành](data-and-operations.tsv) | 308 dòng. Gồm 22 model Prisma, 28 migration, các DDL có tên, 19 module NestJS, 9 service Compose, 15 unit systemd, 2 timer APT, tác vụ hủy đơn QR, bot, Service Worker, CI, script pnpm và 31 skill cùng 2 module record. |
| Có thể kiểm tra trường hợp nào bằng test hiện có? | [Ca kiểm thử](test-cases.tsv) | 1.357 khai báo Vitest được runner liệt kê, 192 kịch bản Playwright phân biệt theo tên và vị trí, 36 ca Python. Ca có tham số có thể sinh nhiều lượt chạy. Các cấu hình Playwright `pw`, `pp`, `pc` lần lượt là mặc định, preprod và local Chrome. |

**Cách đọc trạng thái.** Trong sổ yêu cầu, 50 mục chứa đường dẫn source hoặc cặp method/path tra được trực tiếp. Với 436 mục còn lại, việc nối đúng nhánh xử lý thuộc giai đoạn 3. Cột cuối cung cấp gợi ý khi tìm được cùng định danh trong code. Một định danh trùng, một đề mục hoặc một test đã có tên đều cần đọc nội dung trước khi kết luận về hành vi. Các yêu cầu từng thời kỳ trong story vẫn giữ nguồn gốc lịch sử.

**Kiểm tra hai chiều cho HTTP.** Đọc method và đường dẫn viết đầy đủ trước, rồi đọc riêng các hàng viết gộp, mẫu wildcard và ví dụ có ID cụ thể. Ví dụ, tài liệu dùng `DELETE /api/v1/employees/12`. Controller nhận `DELETE /api/v1/employees/:id`. Với `HEAD /api/v1/pos/orders/:id/provisional-bill`, test HTTP kiểm trạng thái 200, body rỗng và việc gọi handler đọc. [Test controller POS](../../../apps/api-server/src/modules/pos/__tests__/pos.controller.spec.ts)

**Bằng chứng của lượt kiểm kê.** Đã đối chiếu tập đường dẫn, mode và blob với cây Git, kiểm tra vị trí source cho các danh mục, chạy lại typecheck ở ba package và 1.428 lượt Vitest đều đạt. Python monitoring đạt 36/36. Playwright CLI đã liệt kê ca theo cả ba cấu hình. Cột cấu hình ghi nơi phát hiện kịch bản. Kết quả E2E thực thi và UAT tại quán sẽ được ghi ở giai đoạn tương ứng.

### Sổ đối soát tại quán đã mở

| Hành vi cần quan sát | Sự kiện và bằng chứng để kết luận | Trạng thái tại quán |
|---|---|---|
| API kiểm tra kết nối DB | GET health chạy truy vấn đọc, trả trạng thái ứng dụng và kết nối DB. [Controller](../../../apps/api-server/src/health/health.controller.ts) | Đã quan sát phản hồi khớp lúc 10:48:38 +07. Revision đang chờ đối chiếu. |
| In tạm tính | Khi có lượt in tự nhiên, đối chiếu trạng thái đơn và bàn sau lần in, trước thanh toán. | Chờ nguồn quan sát tại quán. |
| Gửi bếp lại khi không còn món mới | Khi có lần gọi lại tự nhiên, đối chiếu response không có phiếu mới và kết quả ở trạm bếp của cùng đơn. | Chờ nguồn quan sát tại quán. |
| Kết ca có thanh toán hỗn hợp | Khi có ca đáp ứng điều kiện, đối chiếu tổng tiền mặt, phần tiền mặt của đơn hỗn hợp, phiếu nhập từ két và tiền dự kiến trong biên bản kết ca. | Chờ nguồn quan sát tại quán. |

Khi nhận được nguồn bằng chứng chỉ đọc, kiểm tra lịch sử trước rồi mới xác định trường hợp cần chờ phát sinh. Ghi thời điểm, phiên bản, kết quả và mã tham chiếu đã ẩn danh. Đầu mối vận hành và kênh cung cấp bằng chứng cho ba nghiệp vụ đang chờ xác định.

### Sai lệch tài liệu phát hiện tại commit gốc

Bảng sau giữ bằng chứng trước khi sửa. Các mục về số bảng/module, API/quyền, hai vị trí mở két, mã lỗi và mật khẩu đã được cập nhật trong bộ tài liệu làm việc. Các TSV vẫn mô tả cây Git tại commit gốc. Tra [API hiện hành](../../api/http-api.md), [kiến trúc](../../architecture/system-overview.md), [quy trình VPS](../../operations/git-and-vps-deployment.md) và [skill](../../development/agent-skills.md) khi sử dụng.

| Mục | Bằng chứng và ảnh hưởng | Tiêu chí kiểm lại |
|---|---|---|
| Số model và module ở phần tổng quan | `AGENTS.md` ghi 20 bảng Prisma và 15 NestJS module. Schema tại mốc có **22** khai báo `model`, cả 22 có `@@map`. Source ứng dụng có **19** lớp khai báo `@Module`, gồm cả `AppModule`. Số liệu tổng quan cũ làm sai mẫu số nếu dùng để kiểm kê. | Khi cập nhật tài liệu, nêu rõ đơn vị đếm, đối chiếu từng model với bảng tương ứng và phân biệt module gốc, nghiệp vụ, hạ tầng. Kiểm tra riêng số bảng vật lý theo từng DB. [Schema](../../../apps/api-server/prisma/schema.prisma) · [AppModule](../../../apps/api-server/src/app.module.ts) · [Tổng quan dự án](../../../AGENTS.md) |
| Bảng API và quyền | Bảng RBAC mục 5 có dòng Dashboard overview. Bốn endpoint cần bổ sung là `GET /api/v1/dashboard/daily-item-sales`, `GET /api/v1/ai-assistant/status`, `POST /api/v1/ai-assistant/chat` và `POST /api/v1/ai-assistant/reset`. | Khi cập nhật ma trận, đối chiếu cả guard cấp controller và kiểm tra cấp service. [Ma trận](../../bmad/02-RBAC-And-MDM-Matrix.md) · [Dashboard](../../../apps/api-server/src/modules/dashboard/dashboard.controller.ts) · [Trợ lý AI](../../../apps/api-server/src/modules/ai-assistant/ai-assistant.controller.ts) |
| Mở két từ header POS Touch | Story 21 mô tả chỉ có nút mở két trên màn máy in và cần xác nhận hai bước. Header bán hàng cũng có nút mở két một chạm cho tài khoản có quyền mở két hoặc Super Admin. Test giao diện mô tả rõ hành vi một chạm ở đúng vị trí này. | Ghi riêng hai điểm vào trong tài liệu vận hành, giữ dấu vết yêu cầu cũ để người phụ trách xử lý. Còn chờ bằng chứng thiết bị thật. [Story 21](../../stories/story-21-pos-touch-shell-and-hub.md) · [Nút mở két](../../../apps/web-app/src/components/touch-shell/touch-cash-drawer-button.tsx) · [Test Touch](../../../apps/web-app/e2e/pos-touch-shell.spec.ts) |
| Catalog mã lỗi | Rule 06 ghi 49 mã. Object `ErrorCodes` có 59 cặp khóa và giá trị tại mốc Git. | Dẫn nguồn catalog khi cập nhật số liệu và đối chiếu riêng các mã được giữ cho tương thích. [Rule 06](../../../.agents/rules/06-error-handling-and-logging.md) · [Catalog](../../../packages/shared/src/constants/error-codes.ts) |
| Lưu mật khẩu | Bảng users trong rule 01 ghi bcrypt và tối thiểu 6 ký tự. README mô tả chính sách mật khẩu mới 15–128 ký tự. Code ghi hash scrypt v1 và còn so khớp hash bcrypt cũ. | Đồng bộ mô tả về tạo mới và đọc dữ liệu cũ, kiểm tra chính sách đầu vào riêng với thuật toán lưu. [Rule 01](../../../.agents/rules/01-database-and-concurrency.md) · [Xử lý hash](../../../apps/api-server/src/common/security/password-hash.ts) · [Hướng dẫn](../../../README.md) |

## Kiểm tra hướng dẫn trên checkout tách biệt

Từ `git archive b7a63a5` trong thư mục trống trên macOS arm64, đã chạy cài đặt frozen lockfile, build shared, sinh Prisma Client, typecheck, Vitest và build cả ba package. Vitest đạt 105 test shared, 645 API và 678 web. Một container PostgreSQL 16.16 arm64 mới trong lab được cấp DB trống. Chạy `pnpm db:setup` hai lần liên tiếp thành công, ghi nhận 28 migration, 34 bản ghi master data, 0 tài khoản và 0 bàn. Chỉ sau khi nạp chế độ demo biệt lập mới có 4 tài khoản, 30 bàn và 164 sản phẩm. Container thử đã được dừng và xoá. Kết quả này xác minh luồng khởi tạo dữ liệu trên môi trường phát triển; nghiệm thu triển khai trên VPS AMD64 và quan sát thiết bị tại quán vẫn mở.

## Trạng thái nghiệm thu

Mốc Git và kết quả kiểm tra local đã có bằng chứng độc lập. Mốc production có biên bản lịch sử, phản hồi health và quan sát màn hình console AZVPS. Hạng mục đối chiếu image/commit, cấu hình host hiện hành và đầu mối theo dõi còn mở. Sổ file Git bao phủ cây Git tại commit ban đầu. Các tài liệu phát sinh trong đợt rà soát sẽ được đối chiếu ở commit bàn giao. Số hành vi toàn hệ thống và tỷ lệ đạt ở quán chưa được chốt.
