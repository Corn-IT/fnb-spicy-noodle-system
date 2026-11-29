# QA — Lịch sử thao tác tóm tắt và pop-up chi tiết

Ngày kiểm tra: **29/11/2026**, Asia/Ho_Chi_Minh. Trạng thái: **PASS — triển khai và kiểm chứng hoàn tất**.

## QA dữ liệu thật bổ sung — hoàn tất

**10/10 module còn lại PASS với log thật**, bổ sung 21 ảnh Ego Browser; tổng cộng **68 ảnh**. Cả 13 phân hệ hiện có bằng chứng pop-up thật. Dữ liệu nghiệp vụ đã đối chiếu khôi phục; riêng hoá đơn #52 giữ VOIDED theo lựa chọn của user và phiếu nhập #1 giữ trạng thái đã huỷ, cùng audit. [Báo cáo chi tiết và ledger khôi phục](LIVE-DATA-FOLLOWUP.md).

## Thay đổi đã kiểm tra

Drawer của 13 phân hệ hiển thị người thao tác, thời gian, tên thao tác/tên trường hoặc số trường và tối đa một định danh. Mọi bản ghi có **Xem chi tiết**; pop-up chứa mô tả gốc, metadata nghiệp vụ được hỗ trợ, Trước/Sau đã lưu và IP/thiết bị chỉ cho Super Admin. Mobile xếp mỗi hàng thành hai dòng để không cuộn ngang. Không đổi API, database hoặc ghi nhận audit backend.

## Môi trường và phương pháp

- Ứng dụng thật: `http://localhost:5173`, backend qua proxy `/api`, phiên Super Admin có sẵn trong Ego Browser TaskSpace `FnB audit history QA` (1).
- Ego Browser kiểm tra trực tiếp cả 13 route/drawer và dữ liệu API thật. Một số thao tác pointer của Ego không kích hoạt nút khi điều hướng mới; dùng DOM activation sau khi quan sát snapshot, kết hợp kiểm tra bàn phím thực. Kiểm tra hit target/pointer lặp lại do Playwright thực hiện.
- **Dữ liệu thật:** vòng đầu có 10 module rỗng ([baseline](live-results.json)); vòng bổ sung đã tạo thao tác nghiệp vụ thật và kiểm tra pop-up của cả 10 module này. Hiện cả 13 endpoint scoped trả HTTP 200 và có log thật. [Kết quả cuối](live-results-final.json).
- **Fixture:** Playwright chạy trình duyệt Chromium và WebKit thực, thay API bằng fixture có nội dung dài, Unicode, XSS dạng text, giá trị `0`/`false` và nhiều changes. Ảnh có tiền tố `fixture-` không phải dữ liệu nghiệp vụ thật.
- Ma trận tự động: Chromium desktop 1366×768; WebKit mobile 390×844, tablet 1180×820, desktop 1440×900; mỗi project chạy 2 theme × 4 scale (80/100/125/150%) trên đủ 13 module, thêm test filters/privacy/toast/backdrop và Touch Shell. Touch Shell được kiểm tra ở chiều ngang ≥768px; điện thoại hẹp phải thấy hướng dẫn dùng giao diện thường.
- Ego kiểm tra thêm mobile 390×844 và Touch 1180×820 bằng viewport emulation. Đây không phải kiểm thử trên thiết bị POS vật lý.

## Ma trận 13 module — Ego Browser và bằng chứng

Ma trận dưới đây là kết quả cuối sau vòng QA bổ sung. Cả 13 module đã kiểm tra drawer/pop-up với log thật. Ảnh fixture được giữ làm bằng chứng regression tự động riêng biệt.

| Module | Ego — dữ liệu thật | Ảnh bằng chứng |
|---|---|---|
| POS | PASS — 5 bản ghi thật | [Drawer thật](live-POS-drawer.png) · [Chi tiết thật](live-POS-detail.png) · [Chi tiết fixture](fixture-POS-detail.png) |
| DISCOUNTS | PASS — 3 bản ghi thật | [Drawer thật](live-DISCOUNTS-drawer.png) · [Chi tiết thật](live-DISCOUNTS-detail.png) · [Chi tiết fixture](fixture-DISCOUNTS-detail.png) |
| MENU | PASS — 3 bản ghi thật | [Drawer thật](MENU-drawer.png) · [Chi tiết thật](MENU-rename-detail.png) · [Chi tiết fixture](fixture-MENU-detail.png) |
| INVOICES | PASS — 2 bản ghi thật | [Drawer thật](live-INVOICES-drawer.png) · [Chi tiết thật](live-INVOICES-detail.png) · [Chi tiết fixture](fixture-INVOICES-detail.png) |
| INVENTORY | PASS — 3 bản ghi thật | [Drawer thật](live-INVENTORY-drawer.png) · [Chi tiết thật](live-INVENTORY-detail.png) · [Chi tiết fixture](fixture-INVENTORY-detail.png) |
| CASHFLOW | PASS — 2 bản ghi thật | [Drawer thật](live-CASHFLOW-drawer.png) · [Chi tiết thật](live-CASHFLOW-detail.png) · [Chi tiết fixture](fixture-CASHFLOW-detail.png) |
| PAYMENT_QR | PASS — 3 bản ghi thật | [Drawer thật](live-PAYMENT_QR-drawer.png) · [Chi tiết thật](live-PAYMENT_QR-detail.png) · [Chi tiết fixture](fixture-PAYMENT_QR-detail.png) |
| EMPLOYEES | PASS — 2 bản ghi thật | [Drawer thật](live-EMPLOYEES-drawer.png) · [Chi tiết thật](live-EMPLOYEES-detail.png) · [Chi tiết fixture](fixture-EMPLOYEES-detail.png) |
| SCHEDULES | PASS — 2 bản ghi thật | [Drawer thật](live-SCHEDULES-drawer.png) · [Chi tiết thật](live-SCHEDULES-detail.png) · [Chi tiết fixture](fixture-SCHEDULES-detail.png) |
| PAYROLL | PASS — 2 bản ghi thật | [Drawer thật](live-PAYROLL-drawer.png) · [Chi tiết thật](live-PAYROLL-detail.png) · [Chi tiết fixture](fixture-PAYROLL-detail.png) |
| MDM | PASS — 3 bản ghi thật | [Drawer thật](live-MDM-drawer.png) · [Chi tiết thật](live-MDM-detail.png) · [Chi tiết fixture](fixture-MDM-detail.png) |
| RBAC | PASS — 4 bản ghi thật | [Drawer thật](RBAC-drawer.png) · [Chi tiết thật](RBAC-detail.png) · [Chi tiết fixture](fixture-RBAC-detail.png) |
| SETTINGS | PASS — 7 bản ghi thật | [Drawer thật](SETTINGS-drawer.png) · [Chi tiết thật](SETTINGS-detail.png) · [Chi tiết fixture](fixture-SETTINGS-detail.png) |

### Luồng thực tế và kiểm tra trực quan

- MENU: đổi `Mì Xúc Xích` thành `Mì Xúc Xích [QA lịch sử]` tạo audit #399; sửa tên và mô tả tạo audit #400; khôi phục mô tả tạo #401. Đã xác minh món #1480 trở lại **Mì Xúc Xích**, `subtitle: null`. Các audit thử nghiệm được giữ lại theo đúng tính chất lịch sử; không xóa dữ liệu audit.
- Drawer hiện **Cập nhật tên món ăn** hoặc **Cập nhật món ăn · 2 trường**; [đổi tên](MENU-rename-detail.png) và [nhiều trường](MENU-multifield-detail.png) hiển thị đầy đủ giá trị trước/sau.
- Mở chi tiết bằng bàn phím không phát sinh request audit bổ sung; Escape giữ drawer mở và trả focus về nút. [Kết quả tương tác thật](live-interactions.json).
- [Drawer mobile](MENU-mobile-drawer.png) sau sửa không cuộn ngang: vùng danh sách `clientWidth = scrollWidth = 339px`. [Pop-up mobile](MENU-mobile-detail.png) xếp trước/sau dọc và nằm trong viewport.
- [Drawer Touch](MENU-touch-drawer.png) · [Pop-up Touch](MENU-touch-detail.png).

![Drawer mobile](MENU-mobile-drawer.png)

![Pop-up mobile](MENU-mobile-detail.png)

## Coverage từng file production thay đổi

Đo bằng Vitest V8 với 6 file test liên quan, **44 test PASS**. Các test/config/docs/e2e không phải source production được instrument. Gate 95% được áp dụng **per-file** cho thư mục audit; giữ nguyên global frontend thresholds 85/76/80/85. Không thêm exclusion hoặc giảm ngưỡng.

| File | Statements | Branches | Functions | Lines |
|---|---:|---:|---:|---:|
| audit-history-drawer.tsx | 96.87% | 97.53% | 100% | 97.7% |
| audit-history-detail.tsx | 100% | 95.23% | 100% | 100% |
| audit-history-format.ts | 100% | 100% | 100% | 100% |

[Kết quả coverage máy đọc được](coverage-summary.json). Helper đạt 100% ở cả bốn chỉ số.

Lệnh đo riêng các file audit:

```bash
pnpm --filter @fnb/web-app exec vitest run \
  src/components/audit-history-drawer/__tests__ \
  src/features/__tests__/single-session-ui.test.tsx \
  --coverage --coverage.include='src/components/audit-history-drawer/*.{ts,tsx}' \
  --coverage.reporter=text --coverage.reporter=json-summary \
  --coverage.reportsDirectory=/tmp/fnb-audit-final-coverage
```

## Kết quả lệnh kiểm chứng

Log kiểm chứng: [typecheck](typecheck.log), [unit/component tests](tests.log), [lint](lint.log), [Playwright](playwright.log), [coverage tập trung](focused-coverage.log), [coverage toàn frontend](coverage.log). Không lưu token, mật khẩu hoặc DSN.

| Lệnh | Kết quả cuối |
|---|---|
| `pnpm -r typecheck` | PASS — cả 3 package |
| `pnpm -r test` | PASS — 1.276 tests: shared 104, API 537, web 635 |
| `pnpm -r lint` | PASS — cả 3 package |
| `pnpm --filter @fnb/web-app test:coverage` | PASS — toàn frontend 87,39% statements / 77,85% branches / 84,24% functions / 89,24% lines; gate riêng từng file audit ≥95% |
| Focused audit coverage (6 suites) | PASS — 44 tests, mọi file production ≥95% |
| `pnpm --filter @fnb/web-app exec playwright test audit-history-responsive.spec.ts` | PASS — 40/40, Chromium + WebKit mobile/tablet/desktop, 3.4 phút |

## Lỗi phát hiện và xử lý

- Ảnh Ego cho thấy bảng mobile buộc cuộn ngang: đổi hàng mobile thành grid hai dòng, giữ ba cột desktop; thêm assertion overflow trong ma trận E2E.
- WebKit mobile scale 150% với định danh rất dài làm tràn ô: bổ sung `w-full` để chiều rộng dòng định danh không vượt ô, vẫn truncate; case 13 module ở 150% đã chạy lại PASS.
- E2E phát hiện Escape có thể đóng cả drawer do modal lồng nhau: drawer và pop-up phối hợp consume Escape khi Radix đang cài listener qua effect; thêm regression test `defaultPrevented` và kiểm tra focus/drawer trên Chromium/WebKit.
- Fixture non-SuperAdmin ban đầu thiếu nhóm quyền và sai wrapper `/auth/me`: sửa fixture dùng `defaultUserPermissions` và response envelope hiện có. Không thay code nghiệp vụ để thích nghi fixture sai.
- Test toast phải chọn nút trong viewport đang bị modal ẩn khỏi cây accessibility; dùng `includeHidden: true` nhưng vẫn click thật (không force).
- Lượt coverage chạy song song E2E có một test QR Card Settings timeout 5s; chạy lại riêng đã PASS. Giữ nguyên timeout, không bỏ test.

## Giới hạn

- Vòng bổ sung đã hoàn tất pop-up thật cho cả 10 module còn lại. Hoá đơn VOIDED, phiếu nhập đã huỷ và audit được giữ có chủ đích; xem [ledger khôi phục](live-restoration.json). Không tuyên bố database được tua về bản sao bit-for-bit.
- Kiểm tra tài khoản thường và payload có IP/thiết bị được cố ý đưa vào để chứng minh UI che thông tin được thực hiện trong RTL/Playwright fixture; phiên Ego thật dùng Super Admin.
- Không xây generic diff cho Settings `before/after`, không suy diễn lịch sử thiếu dữ liệu, không đổi dashboard hoặc lịch sử phiên riêng.
- Chưa deploy hoặc push. Thay đổi AI Assistant/Lona hiện có được giữ nguyên.

## Rà soát

Quick review độc lập ban đầu không phát hiện lỗi production; yêu cầu hoàn tất docs/báo cáo QA đã được xử lý tại đây. Lượt review độc lập bổ sung dừng do workspace hết credits; agent chính tự kiểm tra diff cuối và các bản sửa Escape/mobile, kết hợp test thực thi. Không tuyên bố review độc lập lần hai đã hoàn tất.
