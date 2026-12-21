# Sai lệch cần xem xét ngày 21/12/2026

Đã tái hiện qua HTTP trên API từ `96ac350` với PostgreSQL tạm và dữ liệu demo. Đây là kết quả trước sửa. [Xem kết quả sau sửa SWAP và kiểm tra MDM](swap-mdm-2026-12-21.md). Các mức ảnh hưởng dưới đây là đánh giá cho đợt rà soát này.

## 1. Master Data có thể trùng tên hiển thị trong cùng danh mục

**Ảnh hưởng trung bình, cần chốt nghiệp vụ.** Nhân viên có thể chọn nhầm đơn vị có cùng tên. Ràng buộc duy nhất theo cặp danh mục và tên không dấu vẫn hoạt động.

1. Dùng tài khoản có quyền tạo MDM, gọi `POST /api/v1/mdm` với `category=UNIT`, `name=Gói Mẫu`, `metadata={}`.
2. Gửi lại với `normalizedName=goi mau`. Cả hai lần đều trả ID 92 trên bộ dữ liệu thử.
3. Giữ tên hiển thị, đổi `normalizedName=goi rieng`. API trả 201 và ID 93.

[Controller](../../../apps/api-server/src/modules/mdm/mdm.controller.ts) chuyển tên không dấu do người dùng nhập vào [findOrCreate](../../../apps/api-server/src/modules/mdm/mdm.service.ts#L86). [Giao diện](../../../apps/web-app/src/features/master-data/components/master-data-page.tsx) hỗ trợ sửa trường này. Cần xác định có cho phép khóa riêng khác với tên tự sinh trong invariant 7 hay không. Chưa có bằng chứng dữ liệu vận hành đã trùng.

## 2. Mã lỗi hoán đổi đơn mang về khác tài liệu cũ

**Ảnh hưởng thấp.** Thao tác bị chặn đúng. Client dựa vào mã lỗi cũ có thể hiển thị sai nguyên nhân.

1. Tạo một đơn tại bàn đang phục vụ và một đơn mang về. Gửi bếp cho cả hai.
2. Trên đơn mang về, gọi `POST /api/v1/pos/orders/:id/table-action` với `action=SWAP`, ID bàn đang phục vụ và lý do hợp lệ.
3. Nhận HTTP 409 với `POS_TABLE_NOT_OCCUPIED` dù bàn đích có khách. Quy tắc cũ ghi `POS_TAKEAWAY_CANNOT_MERGE`.

Nhánh SWAP tại `96ac350:apps/api-server/src/modules/pos/table-transfer.service.ts:1151` từng dùng chung lỗi cho sai loại đơn và sai trạng thái bàn. [Danh mục](../../../packages/shared/src/constants/error-codes.ts) vẫn có mã cũ. Nếu cần thông báo riêng cho loại đơn, nên thống nhất hợp đồng và thêm kiểm thử trước khi thay đổi.
