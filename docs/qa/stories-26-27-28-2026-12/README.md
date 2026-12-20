# Báo cáo QA — Stories 26, 27 & 28 (12/2026)

- **Story 26:** Gọn thẻ bàn giữ Desktop (`btn-release-table-hold-card-*` đã bỏ), sửa lỗi raw-key toast (`pos.tableHold.releaseSuccess/Error/undoSuccess/Error` + `checkoutHeldSuccess -> checkoutHeld` kèm static scan test `S26-U03`), và `MOVE`/`SWAP` bàn giữ (độc lập hoặc kèm đơn liên kết trong 1 transaction).
- **Story 27:** Tách đơn độc lập sang bàn trống (`TableActionType.SPLIT_TO_TABLE`) ngay trong `TableActionDialog` (*"Đổi / Gộp / Tách bàn"*), `movedItems` trên `TableTransferNoticeSlip`, reset `provisionalPrintedAt`, chặn giảm giá `409 POS_DISCOUNT_MUST_BE_REMOVED_BEFORE_SPLIT_TABLE`.
- **Story 28:** Công tắc độc lập `printTemplates.official.blocks.paymentMethod`, định dạng `In`/`Out` (`Asia/Ho_Chi_Minh`, cùng ngày 1 dòng vs khác ngày `In` trên `Out`), và gộp dòng `ĐC | ĐT` không nhân đôi `ĐC:`.

Xem danh sách chi tiết tại [test-cases.csv](test-cases.csv) và [playwright-cases.csv](playwright-cases.csv).
