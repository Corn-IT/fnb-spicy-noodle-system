# Kiểm thử và đọc bằng chứng của repo

## Từ checkout mới tới unit test

Chạy từ root bằng phiên bản pnpm trong `package.json`. Build shared trước để các workspace phân giải được hợp đồng đã biên dịch, rồi sinh Prisma Client cho API. [Workspace](../../package.json) · [CI](../../.github/workflows/ci.yml) Runtime của action do `runs.using` trong `action.yml` của từng bản phát hành quyết định. Khi nâng cấp, kiểm tra giá trị `node24` rồi xem log cả hai job trên GitHub để xác nhận không còn cảnh báo Node.js 20.

```bash
pnpm install --frozen-lockfile
pnpm --filter @fnb/shared build
pnpm --filter @fnb/api-server exec prisma generate
pnpm -r typecheck
pnpm -r lint
pnpm -r test
pnpm -r build
```

Vitest chạy riêng cho shared, API và web. Suite API có test service với Prisma mock. Để kiểm ngưỡng coverage đặt trong cấu hình các package, dùng `pnpm -r test:coverage`. Bộ monitoring Python dùng `python3 -m unittest discover -s scripts/monitoring/tests -v` trong workflow. [Quy tắc kiểm thử](../../.agents/rules/05-testing-strategy.md) · [Các test monitoring](../../scripts/monitoring/tests)

## Chọn đúng bộ Playwright

| Muốn kiểm | Lệnh từ root | Điều kiện và kết quả |
|---|---|---|
| Giao diện với API mock | `pnpm --filter @fnb/web-app e2e:mock` | Loại test gắn `@real`. Config mặc định có webServer Vite, Chromium desktop và ba project WebKit với bộ lọc tên file riêng (bao gồm `qr-note-guard-pos-flow.spec.ts`, `menu-modifier-groups-and-out-of-stock-qr-pos.spec.ts`, `table-turnover-qr-pos-flow.spec.ts`, `pos-ux-enhancements-flow.spec.ts`, `pos-takeaway-pickup-and-invoice-sort-flow.spec.ts`, `qr-group-join-window-flow.spec.ts`, `dine-in-table-hold-flow.spec.ts`, `stories-26-27-28-flow.spec.ts`, `payroll-advances-and-note-flow.spec.ts`, `pos-print-layout.spec.ts`, `qr-group-join-emulated-devices.spec.ts`, `audit-history-responsive.spec.ts`, và các ma trận responsive 38 viewports × 4 mức scale `menu-modifier-groups-responsive-matrix.spec.ts`, `audit-history-responsive-matrix.spec.ts`, `table-turnover-responsive-matrix.spec.ts`, `pos-ux-enhancements-responsive-matrix.spec.ts`, `pos-takeaway-pickup-and-invoice-sort-responsive-matrix.spec.ts`, `qr-group-join-and-table-hold-responsive-matrix.spec.ts`, `payroll-advances-responsive-matrix.spec.ts`). |
| Luồng qua API thật trên lab | `E2E_MODE=real E2E_REAL_ISOLATED=1 pnpm --filter @fnb/web-app e2e:real` | Chuẩn bị stack thử và dữ liệu riêng (bao gồm `@real qr-note-guard-real.spec.ts`, `@real menu-modifier-groups-smoke-real.spec.ts`, `@real audit-history-before-after-smoke-real.spec.ts`, `@real table-turnover-smoke-real.spec.ts`, `@real pos-ux-enhancements-smoke-real.spec.ts`, `@real pos-discount-split-smoke-real.spec.ts`, `@real pos-takeaway-pickup-and-invoice-sort-smoke-real.spec.ts`, `@real qr-group-join-window-smoke-real.spec.ts`, `@real dine-in-table-hold-smoke-real.spec.ts`, `@real stories-26-27-28-smoke-real.spec.ts`, và `@real payroll-advances-smoke-real.spec.ts`). Script lọc theo `@real`, còn `E2E_MODE` chọn chạy một worker. Đặt `E2E_BASE_URL` đúng lab trước khi chạy. |
| Các wave preprod | `pnpm --filter @fnb/web-app exec playwright test -c playwright.preprod.config.ts` | Config riêng quét `e2e/preprod`, một worker, base URL mặc định cổng 5174. Cần stack lab đang phục vụ, đặt cờ và tài khoản theo từng spec. |
| Tra danh sách test trước khi chạy | `pnpm --filter @fnb/web-app exec playwright test --list` | Hiện test mà cấu hình đã chọn thu thập được trên từng project. |

Lần đầu trên máy test, cài browser cho Playwright bằng `pnpm --filter @fnb/web-app exec playwright install chromium webkit`. Với luồng có backend, đặt URL web và API theo cấu hình lab. Với spec chụp ảnh dùng real-stack helper, đặt `E2E_SCREENSHOT_DIR` thành thư mục ghi được trên máy hiện tại. Repo còn có cấu hình riêng dùng Chrome cài trên máy. Danh mục theo test và theo loại runner có ở [sổ ca kiểm thử](../qa/source-audit-2026-12/test-cases.tsv). [Playwright mặc định](../../apps/web-app/playwright.config.ts) · [Preprod](../../apps/web-app/playwright.preprod.config.ts) · [Helper lab](../../apps/web-app/e2e/utils/real-stack-helpers.ts)

## Đọc kết quả đúng phạm vi

[Kiểm thử phục hồi định kỳ](../operations/disaster-recovery.md#lich) dùng backup trên DB cô lập. CI kiểm tra quyền đọc Handbook và các bài test thông thường không chứng minh được khả năng phục hồi. Ghi riêng kiểm thử giao diện, API, dữ liệu và phần chưa thử vào [biên bản](../operations/disaster-recovery.md#bien-ban).

- Một test handler hoặc service xác nhận nhánh nghiệp vụ trong điều kiện fixture. Test giao diện mock xác nhận phản ứng của web với response được cấp. Kiểm DB trống và migration bằng PostgreSQL riêng để bắt khác biệt schema, seed hoặc quyền.
- Test phần cứng trong lab có thể xác nhận phiếu hoặc lệnh đã tạo. Kết quả giấy in, xung két, âm thanh và thông báo hệ điều hành được ghi theo thiết bị đã dùng. [Checklist thiết bị](../qa/preprod-e2e-2026-12/HARDWARE-UAT-CHECKLIST.md)
- `scripts/load-test-40vus.js` và `scripts/seed-load-test-20k.ts` dành cho thử tải và dữ liệu thử. Đọc đầu vào, URL và yêu cầu dữ liệu của script trước khi chạy trên lab. [Kịch bản tải](../../scripts/load-test-40vus.js) · [Dữ liệu tải](../../scripts/seed-load-test-20k.ts)
## Quét responsive trước khi mở bán

`playwright.responsive.config.ts` chạy riêng các ca nghiệm thu trên Chromium và WebKit. Mặc định dùng 20 cặp kích thước để kiểm nhanh các ngưỡng POS và QR. Các ca `Landing` kiểm trang mở đầu theo route với tài khoản fixture. Ca theo nghiệp vụ dùng một trạng thái có tên riêng trong báo cáo.

```bash
# Chạy thử ghi chú QR và thao tác POS ở các ngưỡng thay đổi bố cục
pnpm --filter @fnb/web-app exec playwright test -c playwright.responsive.config.ts

# Một lượt quét đủ 4.841 chiều rộng của thực đơn QR ở chiều cao 800 px
FNB_SWEEP_WIDTHS=280-5120 FNB_SWEEP_HEIGHTS=800 FNB_SWEEP_SCALES=80,100,125,150 \
  pnpm --filter @fnb/web-app exec playwright test -c playwright.responsive.config.ts -g 'QR menu full product names'

# Quét các cặp rộng × cao quanh một ngưỡng của màn tuỳ chọn QR ở cả 15 mức
FNB_SWEEP_WIDTHS=339-341 FNB_SWEEP_HEIGHTS=240-242 FNB_SWEEP_SCALES=80-150 \
  pnpm --filter @fnb/web-app exec playwright test -c playwright.responsive.config.ts -g 'QR options sheet'

# Kiểm các trạng thái giao dịch ở kích thước mẫu, gồm màn 280 × 240 px
FNB_SWEEP_SCALES=100,150 pnpm --filter @fnb/web-app exec playwright test \
  -c playwright.responsive.config.ts responsive-transaction-states

# Kiểm màn thiếu quyền của thu ngân ở đủ 15 tỷ lệ trong vùng màn hình hẹp
FNB_SWEEP_ACCESS=1 FNB_SWEEP_WIDTHS=280-282 FNB_SWEEP_HEIGHTS=240-242 FNB_SWEEP_SCALES=80-150 \
  pnpm --filter @fnb/web-app exec playwright test -c playwright.responsive.config.ts -g 'Cashier access denied at'
```

- Thiết lập cả `FNB_SWEEP_WIDTHS` và `FNB_SWEEP_HEIGHTS` để chọn cặp ngoài danh sách mặc định. Mỗi biến nhận số hoặc khoảng nguyên, phân cách bằng dấu phẩy. Chiều rộng hợp lệ là 280–5120 px và chiều cao hợp lệ là 240–2880 px. Đặt `FNB_SWEEP_THEME=dark` để kiểm giao diện tối. Thêm `FNB_SWEEP_ROUTES=1` và chọn `-g 'Landing'` để chạy nhóm route.
- Playwright chia tối đa 240 cặp cho mỗi ca. Dùng `--shard` hoặc chọn lại lô theo tên nếu cần chạy tiếp. Tệp `responsive-coverage.json` được lưu khi mỗi lô kết thúc, kể cả khi cả lượt chạy bị ngắt sau đó. Tệp ghi kích thước yêu cầu và đo được, bộ máy, tỷ lệ, chủ đề và kết quả kiểm bố cục. Dùng `--reporter=list,json` cùng `PLAYWRIGHT_JSON_OUTPUT_NAME` và thư mục `--output` riêng cho từng lượt để giữ báo cáo và bằng chứng. Đặt `FNB_SWEEP_SCREENSHOT=1` khi cần ảnh cả ở các ca đạt, hoặc `FNB_SWEEP_TRACE=1` khi chạy lại lô cần điều tra bằng Playwright Trace Viewer.
- Đối chiếu tập đã đo với tập dự kiến cho từng trạng thái, bộ máy, tỷ lệ và chủ đề trước khi ghi đạt. Mỗi báo cáo chỉ xác nhận đúng cấu hình và trạng thái đã chạy. Dùng ca `@real` với stack cô lập và lưu riêng bằng chứng thao tác trên thiết bị thật.
- `responsive-transaction-states.sweep.ts` mở từng trạng thái giao dịch trước khi quét. Các trạng thái gồm giỏ tại bàn, đơn đã gửi, bàn có khách, thực đơn QR dạng ngang và cột bên, màn mã sai và giới hạn mạng hoặc vị trí, đơn nháp POS, xác nhận thanh toán, tạm tính và thanh toán tách món (cả đơn thường lẫn đơn đang áp dụng giảm giá), chuyển bàn và nhập mã giảm giá. Các ca thao tác ở 280 × 240 px dùng cuộn và bấm đích tại vị trí thật trong trình duyệt.
- `responsive-office-states.sweep.ts` kiểm form tạo món, mã giảm giá, phiếu nhập, tài khoản nhận tiền, nhân viên, tài khoản nhân viên, Master Data, cấu hình lương và ngân sách mặc định. Khi chạy nhiều lô, khởi động preview của bản build trước rồi đặt `E2E_BASE_URL` trỏ tới preview. Cấu hình quét sẽ dùng địa chỉ đã chỉ định mà không tự khởi động Vite dev.

## Kiểm QR và Web Push trên mobile

```bash
pnpm --filter @fnb/web-app exec playwright test \
  device-handoff-responsive.spec.ts zalo-ios-pwa-responsive.spec.ts browser-toolbar-responsive.spec.ts \
  --project chromium-desktop --project webkit-mobile

# Cổng kiểm tương thích đa trình duyệt trên bản build production + CSP/Cache-Control y hệt Caddyfile
pnpm --filter @fnb/web-app build:compat
pnpm --filter @fnb/web-app check:compat
pnpm --filter @fnb/web-app exec playwright test -c playwright.compat.config.ts
# Hoặc chạy trọn gói:
pnpm --filter @fnb/web-app e2e:compat
```

`check:compat` ([verify-browser-compat-build.mjs](../../apps/web-app/scripts/verify-browser-compat-build.mjs)) quét AST JS (`dist/assets/*.js`), ES5 thuần (`public/theme-init.js`, `public/boot-guard.js`), CSS (`dist/assets/*.css`), CSP/noscript/boot-guard trong `dist/index.html`, cô lập luồng QR không nạp `print-slips`/`touch-shell`, quy tắc `Caddyfile` và API runtime chưa bọc phòng thủ trong `src/`. Cấu hình [playwright.compat.config.ts](../../apps/web-app/playwright.compat.config.ts) chạy 17 ca happy/negative/edge (`51` test trên 3 bộ máy: `chromium-mobile`, `webkit-mobile`, `firefox-mobile-viewport`) phục vụ từ `dist/` (build qua `build:compat` với `VITE_API_BASE_URL=""` và `VITE_SOCKET_URL=""` y hệt `Dockerfile.caddy`) bằng [serve-dist-with-csp.mjs](../../apps/web-app/scripts/serve-dist-with-csp.mjs).

Bộ Playwright bao phủ đường dẫn QR bàn và mang về, trình duyệt nhúng hạn chế API, vùng bàn phím, tablet, quyền thông báo, đăng ký/hủy Push và xử lý thông báo trong service worker. Dùng hồ sơ Android Emulator hoặc iOS Simulator để xác minh bàn phím, xoay màn hình, chuyển ứng dụng và cài PWA trên hệ điều hành tương ứng. Ghi riêng việc nhận Push qua APNs, quét Zalo chính thức, mạng quán, máy in và két trên thiết bị thực. [Báo cáo nghiệm thu](../qa/responsive-acceptance-2026-12/README.md) · [Checklist thực địa](../qa/preprod-e2e-2026-12/HARDWARE-UAT-CHECKLIST.md).

Ca thanh công cụ kiểm toàn bộ chiều cao nút thêm món, giỏ nổi, gửi đơn QR và khả năng hiển thị nút `"In lại toàn bộ phiếu bếp"` trong `LiveInvoicePanel` khi đơn có từ 2 món trở lên. Khi kiểm trên thiết bị thật có thanh công cụ dưới (như Brave Android, Safari iOS), mở URL từ tab mới với thanh dưới bật, kiểm tra lại sau khi thu gọn thanh hoặc xoay máy.

Đo khoảng cách từ viền ngăn kéo đến đáy `VisualViewport` so với vị trí đáy `position: fixed; bottom: 0` thực tế (`fixedBottom`). Khi `VisualViewport` báo phần che thực sự (`fixedBottom > visibleBottom`), viền dưới sheet tự căn theo `visibleBottom`; khi trình duyệt đã tự co viewport phía trên thanh công cụ (`fixedBottom === visibleBottom`), không cộng thêm khoảng đệm dự phòng theo User-Agent để tránh đẩy sheet lên quá cao.

## Hồi quy quyền Handbook trong image API

[Workflow CI](../../.github/workflows/ci.yml) chạy kiểm thử Docker trong job bắt buộc `Ops & Monitoring Checks` trên PR vào `develop` hoặc `main`, khi push lên hai nhánh và khi chạy thủ công. Job dựng tầng `runner` cho Linux amd64, gắn tag theo SHA của checkout và chạy bài hồi quy trên chính image đó. Lỗi build hoặc test làm job thất bại. Kiểm tra catalog và route ở `Monorepo Quality Gate` vẫn chạy độc lập.

Để tái hiện tại thư mục gốc trên máy thử có Docker, Compose v2 trở lên và Python 3, chạy lần lượt các lệnh sau. Máy ARM cần hỗ trợ chạy image amd64.

```bash
docker build --platform linux/amd64 --target runner -f apps/api-server/Dockerfile -t fnb-api:handbook-test . &&
  bash scripts/handbook/test-runtime.sh fnb-api:handbook-test
```

Chạy `python3 -m unittest discover -s scripts/monitoring/tests -p test_runtime_status.py -v` để kiểm [trạng thái chỉ đọc](../operations/monitoring-and-backups.md#kiểm-tra-chỉ-đọc-web-api-và-container). Job Python monitoring trong CI đã bao gồm [bộ hồi quy này](../../scripts/monitoring/tests/test_runtime_status.py). Test giả lập Docker và curl, kiểm tra từng ID, project, số lượng và trạng thái container, lỗi truy vấn, DNS, loopback, cờ xác minh TLS, timeout, redirect, JSON và kết nối DB. Thử tích hợp trên lab cô lập có HTTPS trước khi dùng trên VPS.

CI chạy `bash scripts/handbook/test-deployment.sh` với [Docker CLI giả lập](../../scripts/handbook/test-deployment.sh), không cần daemon. Kiểm hai cách chọn ID, cặp ID thiếu hoặc sai, đổi tag khi kiểm Handbook, lỗi `up`, sai ID từng dịch vụ, container thiếu, trùng hoặc dừng và lỗi `ps` hoặc `inspect`. Giữ nguyên project và overlay cho mọi lệnh Compose. Sau `up` thành công, [đối chiếu ID Web và API](../operations/git-and-vps-deployment.md#đối-chiếu-image-đang-phục-vụ-với-git) phải kiểm tra cả hai bên và trả mã khác 0 nếu có sai lệch.

[Bài kiểm tra Docker](../../scripts/handbook/test-runtime.sh) xác nhận image gốc đọc được catalog, sau đó tạo lần lượt ba image tạm có `pos.json`, `office.json` hoặc ảnh tối chỉ cho root đọc. Mỗi lần phải báo `EACCES` đúng tệp và không tạo container Compose. Cuối cùng dùng hai image có ID khác nhau, truyền đủ cặp ID dự kiến và kiểm tra tự động trên hai container thử chạy `sleep` với mạng và healthcheck tắt. Bước này kiểm tra điều kiện cho phép chuyển phiên bản. Kiểm tra sức khỏe API thực tế thuộc quy trình triển khai. Dùng project cô lập, không chạy trên VPS phục vụ quán. [Quy trình phát hành](../operations/git-and-vps-deployment.md#kiểm-tra-handbook-trước-khi-chuyển-phiên-bản)
