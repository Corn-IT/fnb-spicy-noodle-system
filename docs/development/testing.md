# Kiểm thử và đọc bằng chứng của repo

## Từ checkout mới tới unit test

Chạy từ root bằng phiên bản pnpm trong `package.json`. Build shared trước để các workspace phân giải được hợp đồng đã biên dịch, rồi sinh Prisma Client cho API. [Workspace](../../package.json) · [CI](../../.github/workflows/ci.yml)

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
| Giao diện với API mock | `pnpm --filter @fnb/web-app e2e:mock` | Loại test gắn `@real`. Config mặc định có webServer Vite, Chromium desktop và ba project WebKit với bộ lọc tên file riêng (bao gồm `qr-note-guard-pos-flow.spec.ts`, `menu-modifier-groups-and-out-of-stock-qr-pos.spec.ts`, `table-turnover-qr-pos-flow.spec.ts`, `pos-ux-enhancements-flow.spec.ts`, `audit-history-responsive.spec.ts`, và các ma trận responsive 38 viewports × 4 mức scale `menu-modifier-groups-responsive-matrix.spec.ts`, `audit-history-responsive-matrix.spec.ts`, `table-turnover-responsive-matrix.spec.ts`, `pos-ux-enhancements-responsive-matrix.spec.ts`). |
| Luồng qua API thật trên lab | `E2E_MODE=real E2E_REAL_ISOLATED=1 pnpm --filter @fnb/web-app e2e:real` | Chuẩn bị stack thử và dữ liệu riêng (bao gồm `@real qr-note-guard-real.spec.ts`, `@real menu-modifier-groups-smoke-real.spec.ts`, `@real audit-history-before-after-smoke-real.spec.ts`, `@real table-turnover-smoke-real.spec.ts`, và `@real pos-ux-enhancements-smoke-real.spec.ts`). Script lọc theo `@real`, còn `E2E_MODE` chọn chạy một worker. Đặt `E2E_BASE_URL` đúng lab trước khi chạy. |
| Các wave preprod | `pnpm --filter @fnb/web-app exec playwright test -c playwright.preprod.config.ts` | Config riêng quét `e2e/preprod`, một worker, base URL mặc định cổng 5174. Cần stack lab đang phục vụ, đặt cờ và tài khoản theo từng spec. |
| Tra danh sách test trước khi chạy | `pnpm --filter @fnb/web-app exec playwright test --list` | Hiện test mà cấu hình đã chọn thu thập được trên từng project. |

Lần đầu trên máy test, cài browser cho Playwright bằng `pnpm --filter @fnb/web-app exec playwright install chromium webkit`. Với luồng có backend, đặt URL web và API theo cấu hình lab. Với spec chụp ảnh dùng real-stack helper, đặt `E2E_SCREENSHOT_DIR` thành thư mục ghi được trên máy hiện tại. Repo còn có cấu hình riêng dùng Chrome cài trên máy. Danh mục theo test và theo loại runner có ở [sổ ca kiểm thử](../qa/source-audit-2026-12/test-cases.tsv). [Playwright mặc định](../../apps/web-app/playwright.config.ts) · [Preprod](../../apps/web-app/playwright.preprod.config.ts) · [Helper lab](../../apps/web-app/e2e/utils/real-stack-helpers.ts)

## Đọc kết quả đúng phạm vi

- Một test handler hoặc service xác nhận nhánh nghiệp vụ trong điều kiện fixture. Test giao diện mock xác nhận phản ứng của web với response được cấp. Kiểm DB trống và migration bằng PostgreSQL riêng để bắt khác biệt schema, seed hoặc quyền.
- Test phần cứng trong lab có thể xác nhận phiếu hoặc lệnh đã tạo. Kết quả giấy in, xung két, âm thanh và thông báo hệ điều hành được ghi theo thiết bị đã dùng. [Checklist thiết bị](../qa/preprod-e2e-2026-12/HARDWARE-UAT-CHECKLIST.md)
- `scripts/load-test-40vus.js` và `scripts/seed-load-test-20k.ts` dành cho thử tải và dữ liệu thử. Đọc đầu vào, URL và yêu cầu dữ liệu của script trước khi chạy trên lab. [Kịch bản tải](../../scripts/load-test-40vus.js) · [Dữ liệu tải](../../scripts/seed-load-test-20k.ts)
