# Story 26 · Gọn thẻ bàn giữ, sửa toast raw-key & chuyển / hoán đổi bàn giữ (`MOVE` / `SWAP`)

## Phạm vi

1. **Gọn thẻ bàn Desktop POS (P1):** Bỏ nút thao tác trực tiếp `"Khách đã rời bàn"` (`btn-release-table-hold-card-*`) ngoài thẻ bàn trong `TableGridPanel` và bỏ các props không còn dùng ở `PosUnifiedPage`. Giữ nguyên badge `Đã TT · Khách còn ngồi`, cảnh báo hổ phách từ 45 phút (`data-hold-warning`), nút `"Khách đã rời bàn"` trong panel hoá đơn (`btn-release-table-hold`) và Touch POS (`touch-release-table-hold`), cùng toast **Hoàn tác 8 giây**.
2. **Sửa lỗi toast hiện raw key (P1b):** Bổ sung 4 key còn thiếu vào `packages/shared/src/constants/message-catalog.ts` (`pos.tableHold.releaseSuccess`, `pos.tableHold.releaseError`, `pos.tableHold.undoSuccess`, `pos.tableHold.undoError`) và sửa 2 lời gọi `pos.tableHold.checkoutHeldSuccess` thành `pos.tableHold.checkoutHeld` trong `use-pos-billing-actions.ts`. Kèm unit test quét tĩnh (`S26-U03`) đối chiếu mọi key `notify`/`notifyErr` với `MESSAGE_CATALOG_BY_KEY`.
3. **Chuyển / Hoán đổi bàn giữ (P2):**
   - Đơn `PAID + table_hold_status = 'HOLDING'` hỗ trợ `MOVE` (sang bàn `AVAILABLE`, không có `HOLDING`/`QUEUED`) và `SWAP` (với bàn `OCCUPIED` đang `SERVING`, không có `HOLDING`/`QUEUED`).
   - Chặn `MERGE`, `TO_TAKEAWAY`, `SPLIT_TO_TABLE` trên đơn giữ với `409 POS_TABLE_HOLD_ACTION_NOT_ALLOWED`.
   - Khi bàn có **cả đơn giữ lẫn đơn liên kết (`SEATED`)**: `MOVE`/`SWAP` di chuyển hoặc hoán đổi **cả hai trong 1 transaction** (khoá theo Invariant 5: `orders ASC` → `dining_tables ASC`). Đơn liên kết vẫn `SEATED`, khách QR nhận `order:session_redirected`.
   - Giữ nguyên `paidAt` để cảnh báo 45 phút và quét rollover qua ngày `+07:00` tính đúng trên bàn mới.
   - Không đổi doanh thu / `expected_cash` (Invariant 6).
   - Nút `"Đổi bàn"` đặt trong panel hoá đơn (`btn-table-action-held`) và Touch POS (`touch-table-action-held`), dùng quyền `pos:tableAction`, mở `TableActionDialog` chỉ hiện `MOVE` & `SWAP`.

## Tiêu chí nghiệm thu chính

- Thẻ bàn giữ trên Desktop không còn nút `btn-release-table-hold-card-*`.
- 100% key toast `pos.tableHold.*` tồn tại trong `MESSAGE_CATALOG_BY_KEY` và hiển thị tiếng Việt.
- `MOVE`/`SWAP` bàn giữ (độc lập hoặc kèm đơn liên kết) hoạt động nguyên tử, chặn `MERGE`/`TO_TAKEAWAY`/`SPLIT_TO_TABLE` (`409`), chặn `SWAP` vào bàn `HOLDING` (`409 POS_TABLE_NOT_AVAILABLE`) hoặc `QUEUED` (`409 POS_TABLE_QUEUED_ORDER_EXISTS`).
- Kiểm tra unit (shared, backend, frontend), Playwright E2E (Desktop & Touch), ma trận responsive và smoke `@real` trên DB cô lập đều pass.
