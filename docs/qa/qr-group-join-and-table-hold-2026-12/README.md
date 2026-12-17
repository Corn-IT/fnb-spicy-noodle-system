# Báo cáo kiểm thử Story 24 & Story 25 — Khung gộp nhóm QR & Thanh toán giữ bàn (12/2026)

- **Phạm vi:**
  - **Story 24:** Khung thời gian tự gộp đơn nhóm QR (`groupJoinWindowMinutes`), gợi ý an toàn `activeOrderHint`, chống gửi trùng `clientSubmissionId` & xung đột `409 QR_SUBMISSION_CONFLICT`.
  - **Story 25:** Thanh toán trước & Giữ bàn Tại bàn (`table_hold_status = 'HOLDING'`), gọi thêm liên kết trên bàn đang giữ, `release` + `undo` 8s, cảnh báo hổ phách `>= 45p`, `409 POS_TABLE_HELD_CONFIRM_RELEASE`, `voidInvoice` & rollover qua ngày `+07:00`.

## Kết quả Playwright E2E, Emulators, Ma trận Responsive & `@real` DB Smoke

| Hạng mục | Tệp spec / Project | Kết quả thực thi | Ghi chú |
|---|---|---|---|
| Flow & E2E Mock (Desktop + Mobile QR) | `qr-group-join-window-flow.spec.ts` + `dine-in-table-hold-flow.spec.ts` (`chromium-desktop`) | **6/6 PASS** (`S24-H01/H04/H09/H10/B02/N01/R01`, `S25-H01/H03/H06/H07/H08/H09/H10/H11/N10`) | Chạy cùng `qr-group-join-emulated-devices.spec.ts` đạt **9/9 PASS** |
| Thiết bị giả lập Mobile | `qr-group-join-emulated-devices.spec.ts` (`iPhone 13 Safari`, `Pixel 7 Chrome`, `Zalo-QA Android`, `chromium-desktop`) | **3/3 PASS** | Kiểm banner gộp nhóm, mất mạng + gửi lại idempotent, offline/online recovery & gọi thêm trên bàn giữ |
| Ma trận Responsive 38 Viewports × Sáng/Tối × 4 Scale | `qr-group-join-and-table-hold-responsive-matrix.spec.ts` (`chromium-desktop` + `webkit-mobile`) | **3/3 chạy PASS** (1 skipped có chủ đích trên `webkit-mobile` cho Desktop POS) | Quét 38 kích thước `320×568`..`3840×2160`, `auditPageLayout16` (15 blocking rules), 0 lỗi |
| Hồi quy Playwright liên quan | `table-turnover-qr-pos-flow.spec.ts`, `qr-table-transfer-redirect.spec.ts`, `qr-note-guard-pos-flow.spec.ts`, `pos-takeaway-pickup-and-invoice-sort-flow.spec.ts`, `pos-discount-split-print-mock.spec.ts`, `pos-touch.spec.ts` (`chromium-desktop`) | **41/41 chạy PASS** (`1` test `@real` skipped theo guard trong `qr-table-transfer-redirect.spec.ts`) | Không vỡ hành vi cũ về turnover, redirect, note guard, mang về, tách bill, Touch POS |
| Smoke API + PostgreSQL thật trên lab cô lập (`fnb_pos_e2e_audit`) | `qr-group-join-window-smoke-real.spec.ts`, `dine-in-table-hold-smoke-real.spec.ts`, `table-turnover-smoke-real.spec.ts`, `preprod/wave11-gaps-dialogs-uploads-cron.spec.ts` (`E2E_MODE=real E2E_REAL_ISOLATED=1`) | **6/6 PASS** (`1/1` Story 24, `1/1` Story 25, `1/1` Table Turnover, `3/3` Wave 11) | Xác minh migration `39/39`, constraint SQL `chk_order_table_hold` / partial unique index, concurrent 3-device race & release-vs-addon race |

## Tài liệu chi tiết kèm theo

- [Danh mục ca kiểm thử Story 24 & 25 (CSV)](test-cases.csv)
- [Đối chiếu các ca Playwright E2E & Responsive (CSV)](playwright-cases.csv)
- [Đối chiếu thiết bị giả lập Mobile (CSV)](emulator-cases.csv)
- [Sổ cái kiểm thử tổng hợp](../source-audit-2026-12/test-cases.tsv)
