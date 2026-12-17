# Story 24 — Khung thời gian tự gộp đơn nhóm QR (`groupJoinWindowMinutes`) & Idempotency `clientSubmissionId`

- **Trạng thái:** Đã triển khai và nghiệm thu (Migration, Shared Contracts, Backend, Desktop & Touch POS Settings, Guest QR, Vitest, Playwright Flow/Emulators/Responsive 38 Viewports & `@real` DB Smoke)
- **Migration liên quan:** `20261218000000_add_order_item_client_submission_id`

---

## 1. Bối cảnh & Giải pháp nghiệp vụ

1. **Khung thời gian tự gộp đơn nhóm QR (`StoreSettings.qr.groupJoinWindowMinutes`):**
   - Trước đây khi Khách A và B đi chung một bàn, cả hai cùng quét mã QR tĩnh của bàn nhưng Khách A bấm gửi trước vài chục giây. Khi Khách B gửi tiếp sau đó, hệ thống mở bảng chọn *"Tôi là khách mới"* / *"Nhóm tôi đã gọi món trước đó"*, khiến Khách B không biết bạn đã gửi trước bấm nhầm *"Tôi là khách mới"* và tách thành 2 đơn riêng (1 `SEATED` + 1 `QUEUED`).
   - **Giải pháp:** Cấu hình `groupJoinWindowMinutes` (`0..60`, mặc định `15` phút; `0` để tắt) tính từ `createdAt` của đơn `SEATED` đầu tiên trên bàn (bất kể tạo từ `QR_CODE` hay `POS`). Trong khung thời gian hợp lệ (và bàn chưa in tạm tính, chưa có `QUEUED`, chưa ở trạng thái giữ bàn `HOLDING`):
     - `GET /api/v1/public/menu` trả thêm `table.groupJoinWindowEndsAt` và gợi ý bảo mật tối giản `table.activeOrderHint: { createdAt, itemCount }` (không lộ món, tiền hay token của Khách A).
     - Trang QR hiển thị banner đếm hợp lệ (*"Bàn đang có đơn gửi lúc HH:mm — món bạn chọn sẽ gộp chung"*) và khi Khách B gửi không truyền `guestIntent` (hoặc `AUTO`), server tự động gộp vào đơn hiện tại (`autoJoined: true`, trả `joinedOrderCreatedAt` và `guestSessionToken`). Chỉ khi khách chủ động gửi `guestIntent = 'NEW_GUEST'` mới tách vào hàng chờ `QUEUED`.
     - Khi hết khung thời gian hoặc bàn đã in tạm tính, hệ thống tự chuyển về luồng *Table Turnover Lớp 2* kèm hiển thị `activeOrderHint` trong `QrOccupiedTableChoiceSheet`.

2. **Chống gửi trùng khi rớt mạng / reload (`clientSubmissionId`):**
   - `CreateQrOrderSchema` nhận thêm `clientSubmissionId` (UUIDv4, lưu bền vững theo giỏ trong `localStorage` qua F5/mất mạng và tự xoá sau khi gửi thành công hoặc thay đổi giỏ).
   - Lưu xuống `order_items.client_submission_id UUID NULL` (kèm partial index `idx_order_items_client_submission_id`). Khi kiểm tra dưới khoá giao dịch bàn: nếu đã tồn tại cùng `(tableId, orderType, cartHash)` thì trả lại nguyên phản hồi cũ (`idempotentReplay: true`) và **không** phát trùng Socket/Web Push/phiếu bếp; nếu lệch bàn hoặc giỏ hàng → trả `409 QR_SUBMISSION_CONFLICT`.

---

## 2. Hợp đồng & Tệp chính

- **Shared:** `StoreSettings.qr.groupJoinWindowMinutes`, `PublicMenuActiveOrderHintSchema`, `CreateQrOrderSchema.clientSubmissionId`, `QrOrderResponse.autoJoined` / `joinedOrderCreatedAt` / `idempotentReplay`, `ErrorCodes.QR_SUBMISSION_CONFLICT`.
- **Backend:** `MenuService.getPublicMenu`, `pos-qr.helper.ts` (`createDineInQrOrderTx`), `StoreSettingsService`.
- **Frontend:** `StoreSettingsPage` (`qr-group-join-window-input`), `QrOrderPage` + `QrOrderHeader` (`qr-group-join-banner`) + `QrOccupiedTableChoiceSheet` (`qr-occupied-active-order-hint`), `qr-draft-storage.ts`.

---

## 3. Kiểm thử nghiệm thu

- **Shared & Backend (Vitest):** `packages/shared/src/__tests__/store-settings.spec.ts`, `packages/shared/src/__tests__/schemas.spec.ts`, `apps/api-server/src/modules/pos/__tests__/qr-group-join-window.spec.ts`, `apps/api-server/src/modules/menu/__tests__/menu.service.spec.ts`.
- **Frontend (Vitest):** `apps/web-app/src/features/qr-order/__tests__/story-24-qr-group-join.test.tsx`, `apps/web-app/src/features/store-settings/__tests__/store-settings.test.tsx`.
- **Playwright E2E, Emulators, Responsive & Real DB Smoke:**
  - `apps/web-app/e2e/qr-group-join-window-flow.spec.ts`
  - `apps/web-app/e2e/qr-group-join-emulated-devices.spec.ts` (iPhone 13 Safari, Pixel 7 Chrome, Zalo-QA Android)
  - `apps/web-app/e2e/qr-group-join-and-table-hold-responsive-matrix.spec.ts` (38 viewports × Light/Dark × 4 Display Scale trên `chromium-desktop` & `webkit-mobile`)
  - `apps/web-app/e2e/qr-group-join-window-smoke-real.spec.ts` (`@real` idempotent replay, `409 QR_SUBMISSION_CONFLICT`, 3-device concurrent auto-join, SQL-backdated expiry).
