# Story 27 · Tách đơn độc lập sang bàn khác (`SPLIT_TO_TABLE`)

## Phạm vi

Bổ sung hành động `TableActionType.SPLIT_TO_TABLE` trực tiếp trong `TableActionDialog` (đổi nhãn nút mở từ *"Đổi / Gộp bàn"* sang *"Đổi / Gộp / Tách bàn"*).

## Điều kiện & quy tắc bất biến

- Chỉ áp dụng cho đơn `DINE_IN`, `table_seat_state = 'SEATED'`, `status ∈ {PENDING, SERVING}`, có từ **2 phần món active trở lên** (`canSplitOrderItems`), và **chưa áp dụng giảm giá** (nếu có giảm giá → UI hiện cảnh báo `split-table-discount-warning`, backend chặn `409 POS_DISCOUNT_MUST_BE_REMOVED_BEFORE_SPLIT_TABLE`).
- Bàn đích phải đang `AVAILABLE` và không có `HOLDING`/`QUEUED` (`409 POS_TABLE_NOT_AVAILABLE`).
- Chặn tách 100% số lượng món (`422 VALIDATION_FAILED`, hướng dẫn dùng `MOVE`).
- **Transaction (Invariant 5):** Khoá `orders ASC` → `dining_tables ASC`, cấp mã hoá đơn bằng `lockOrderSequence` + `nextOrderCode`, tạo đơn mới `DINE_IN SEATED` tại bàn đích. Tách nguyên dòng hoặc tách một phần `quantity` (không sao chép `clientSubmissionId`), giữ nguyên `kitchen_status`, `batch_no`, `item_source`, `modifiers`, `item_note`, `is_takeaway`. Tính lại `subtotal_amount`/`total_amount` bằng `Decimal(12,2)` (Invariant 10) cho cả hai đơn.
- Nếu đơn gốc đã in tạm tính (`provisional_printed_at != null`), reset về `null` và trả `provisionalInvalidated: true` nhắc thu ngân in lại tạm tính.
- Nếu trong số món tách có món `PRINTED`, trả `requireKitchenNoticePrint = true` cùng `kitchenTransferSlip.movedItems` để `TableTransferNoticeSlip` in rõ danh sách món vừa tách xuống đúng các trạm bếp bị ảnh hưởng. Món `NEW` giữ nguyên `NEW` trên đơn mới.
- Không redirect phiên QR của đơn gốc; khách mới quét QR tại bàn mới trong khung 15 phút (Story 24) sẽ tự gộp vào đơn mới vừa tách.
- Ghi đầy đủ `AuditLog` (`Tách đơn sang bàn`, danh sách món tách, tổng tiền hai đơn, mã đơn mới, cờ huỷ tạm tính nếu có).

## Tiêu chí nghiệm thu chính

- Validate chặt bằng Zod (`items` bắt buộc, không trùng `orderItemId`, cấm truyền `items` ở action khác).
- Tổng tiền 2 đơn sau khi tách cộng lại bằng tổng tiền đơn gốc (`Decimal(12,2)`).
- Chống race condition khi hai thu ngân cùng tách vào cùng bàn trống (`201` / `409`, 0 deadlock).
- Kiểm tra unit, E2E Desktop & Touch, responsive dialog và smoke `@real` trên DB cô lập pass.
