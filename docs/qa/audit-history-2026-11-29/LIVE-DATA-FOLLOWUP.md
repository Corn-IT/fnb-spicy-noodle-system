# QA bổ sung — dữ liệu thật cho 10 module còn lại

**PASS — 10/10 module**, ngày 29/11/2026, ứng dụng thật `http://localhost:5173`, PostgreSQL `fnb_pos`, Ego Browser TaskSpace `FnB audit history live-data QA` (3), phiên Super Admin có sẵn. Thao tác tạo/cập nhật/khôi phục thực hiện bằng API nghiệp vụ thật qua `apiClient` của ứng dụng; không mock response, không chèn audit trực tiếp và không ghi SQL vào database.

Mỗi module được kiểm tra: drawer tóm tắt, mở đúng audit ID, mô tả gốc trong pop-up khớp API, không gọi thêm API chi tiết, Escape giữ drawer và trả focus về nút. Các bản ghi có changes hiển thị Trước/Sau; bản ghi chưa lưu changes dùng mô tả gốc. Kết quả máy đọc: [10 luồng UI](live-extra-results.json).

## Kết quả và ảnh

| Module | Thao tác thật / audit được xem | Khôi phục | Ảnh Ego Browser |
|---|---|---|---|
| CASHFLOW | #402 — Ngân sách đầu ca 2.000.000 → 2.001.000 → 2.000.000đ | PASS — Giá trị ngân sách và expected cash trở lại 2.000.000đ | [Drawer](live-CASHFLOW-drawer.png) · [Pop-up](live-CASHFLOW-detail.png) |
| PAYROLL | #404 — Lương cơ bản mặc định 7.000.000 → 7.001.000 → 7.000.000đ | PASS — Toàn bộ cấu hình 4 trường khớp baseline | [Drawer](live-PAYROLL-drawer.png) · [Pop-up](live-PAYROLL-detail.png) |
| EMPLOYEES | #406 — Cập nhật ghi chú nhân viên #41 → trả giá trị cũ | PASS — Ghi chú trở lại “Tổ Bếp Nấu (Ca chính)” | [Drawer](live-EMPLOYEES-drawer.png) · [Pop-up](live-EMPLOYEES-detail.png) |
| MDM | #408 — Cập nhật mô tả nhà cung cấp #866 → phục hồi metadata | PASS — Metadata được đối chiếu bằng đúng cấu trúc trước thử | [Drawer](live-MDM-drawer.png) · [Pop-up](live-MDM-detail.png) |
| POS | #411 — Tạo → cập nhật → xoá giỏ nháp không gán bàn | PASS — 0 giỏ → 0 giỏ; không tạo đơn từ draft | [Drawer](live-POS-drawer.png) · [Pop-up](live-POS-detail.png) |
| DISCOUNTS | #414 — Tạo mã QA inactive → sửa tên → xoá | PASS — Mã thử #9 đã xoá; giữ nguyên #8/#7 và lượt dùng 0 | [Drawer](live-DISCOUNTS-drawer.png) · [Pop-up](live-DISCOUNTS-detail.png) |
| PAYMENT_QR | #417 — Tạo QR QA inactive → sửa nhãn → xoá | PASS — QR thử #22 đã xoá; giữ nguyên #20/#21, thứ tự và trạng thái | [Drawer](live-PAYMENT_QR-drawer.png) · [Pop-up](live-PAYMENT_QR-detail.png) |
| SCHEDULES | #419 — Lưu 7 ô tuần 2030-01-07 với 1 phân ca → phục hồi từ tuần trước rỗng | PASS — 0 ô trước thử → 0 ô sau phục hồi; không còn công thử | [Drawer](live-SCHEDULES-drawer.png) · [Pop-up](live-SCHEDULES-detail.png) |
| INVOICES | #423 — Tạo đơn bàn #52 → CASH 40.000đ → sửa/duyệt SPLIT → VOID | PASS — Hoá đơn HD-20261129-0001 giữ VOIDED theo lựa chọn của user; doanh thu/paid count về 0, bàn được giải phóng | [Drawer](live-INVOICES-drawer.png) · [Pop-up](live-INVOICES-detail.png) |
| INVENTORY | #426 — Tạo phiếu EXTERNAL #1 → sửa giá/số lượng/ghi chú → huỷ | PASS — Không còn phiếu hoạt động; chi phí 0; metadata giá/đơn vị nguyên liệu #867 đã phục hồi | [Drawer](live-INVENTORY-drawer.png) · [Pop-up](live-INVENTORY-detail.png) |

Phiếu nhập có nhiều trường đã được cuộn để xác minh phần cuối vẫn đọc được: [ảnh cuối pop-up](live-INVENTORY-detail-bottom.png).

![Chi tiết sửa phương thức thanh toán thật](live-INVOICES-detail.png)

![Chi tiết sửa phiếu nhập thật](live-INVENTORY-detail.png)

## Đối chiếu sau khi dọn dữ liệu

- [Ledger trước/sau và cách khôi phục](live-restoration.json): cả 10 module có `restored: true`.
- [Đối chiếu cuối qua API thật](live-final-restoration.json): 12 kiểm tra trạng thái đều PASS, gồm budget, payroll, ghi chú, metadata nhà cung cấp/nguyên liệu, giỏ nháp, mã giảm giá, QR, lịch, bàn, nhập kho và hoá đơn.
- [Đọc DBHub readonly đúng source fnb_pos](live-db-restoration.json): hoá đơn #52 `status = VOIDED`; phiếu nhập #1 `is_deleted = true`, `payment_source = EXTERNAL`. Cả hai SELECT đều có LIMIT, không có SQL ghi.
- Doanh thu thanh toán **0đ**, tiền mặt/chuyển khoản ghi nhận trong tổng hợp **0đ**, số hoá đơn PAID **0**, chi phí nhập đang hoạt động **0đ**. Expected cash **2.000.000đ**, khớp trước thử. Toàn bộ trạng thái bàn khớp baseline, không còn giỏ nháp hoặc ô lịch thử.
- Không in phiếu thật, không gửi lệnh máy in/két tiền, không chuyển tiền ngân hàng. Kho dùng EXTERNAL; metadata `last_price` và `default_unit` được trả lại đúng giá trị cũ.

## Hồ sơ được giữ lại có chủ đích

User đã chọn: **“Tạo rồi huỷ hoá đơn thử; giữ bản ghi VOIDED và audit”**. Vì vậy đây là khôi phục trạng thái nghiệp vụ, không phải tua database về bản sao bit-for-bit:

- Giữ hoá đơn **HD-20261129-0001 (#52)** và các dòng món ở trạng thái VOIDED; các số tiền lịch sử 40.000đ (20.000đ cash + 20.000đ transfer) vẫn nằm trên chứng từ huỷ nhưng bị loại khỏi doanh thu và tiền két theo invariant.
- Giữ phiếu nhập **#1** đã huỷ (`is_deleted=true`, giá trị lịch sử 572.000đ) cùng audit; không nằm trong danh sách/chi phí nhập hoạt động.
- Giữ audit tạo/sửa/huỷ/khôi phục, các timestamp và sequence ID đã phát sinh. Không xoá audit hoặc tua sequence.
- Giỏ nháp, mã giảm giá và QR thử đã được xoá thật qua API; cấu hình và dữ liệu hiện hữu được trả lại giá trị cũ.

Tổng cộng bổ sung **21 ảnh thật**, đưa bộ bằng chứng lên **68 ảnh**. Cả 13 phân hệ hiện đã có bằng chứng pop-up với log thật, gồm MENU/RBAC/SETTINGS từ vòng trước. [Số lượng log hiện tại](live-results-final.json).

## Source và coverage

Vòng này chỉ thực hiện QA dữ liệu thật và cập nhật artifacts/tài liệu, **không đổi source production, test hoặc config**. Kết quả typecheck/lint, 1.276 unit/component tests, 40 Playwright E2E và gate per-file ≥95% từ vòng triển khai vẫn áp dụng cho cùng phiên bản source; không mô tả chúng là các lượt chạy lại trong vòng dữ liệu này.
