# Stories theo đợt triển khai

Mỗi story ghi phạm vi và tiêu chí nghiệm thu tại thời điểm xây dựng. Để tra hành vi hiện tại của cùng chức năng, xem [bản đồ phân hệ](../architecture/module-map.md).

## 01–07 · Nền tảng và backend

- [01 · Monorepo và hợp đồng dùng chung](story-01-monorepo-and-shared-contracts.md)
- [02 · Schema Prisma, migrations và seed](story-02-prisma-schema-migrations-and-seed.md)
- [03 · Đăng nhập, RBAC và dữ liệu danh mục](story-03-iam-auth-rbac-and-mdm-backend.md)
- [04 · Thực đơn, bàn và tạo đơn POS](story-04-menu-tables-and-pos-core-backend.md)
- [05 · Tách phiếu bếp và chuyển bàn](story-05-pos-delta-split-and-table-transfer-backend.md)
- [06 · Nhập kho và kết ca](story-06-inventory-and-cashflow-settlement-backend.md)
- [07 · Nhân sự và lịch làm việc](story-07-hr-employees-and-excel-schedule-backend.md)

## 08–12 · Giao diện và tích hợp

- [08 · Khung giao diện, thanh điều hướng và BaseTable](story-08-frontend-shell-basetable-and-navbar.md)
- [09 · Đặt món bằng QR và POS](story-09-frontend-qr-mobile-and-unified-pos.md)
- [10 · In nhiệt 80 mm và VietQR](story-10-frontend-thermal-print-80mm-and-vietqr.md)
- [11 · Hoá đơn, nhập kho và kết ca trên giao diện](story-11-frontend-invoices-inventory-and-cashflow.md)
- [12 · Quản trị nhân sự, MDM, RBAC và đóng gói triển khai](story-12-frontend-hr-excel-schedule-mdm-and-rbac.md)

## 13–29 · Thanh toán, cấu hình cửa hàng, POS cảm ứng, giữ bàn & cải tiến vận hành

- [13 · Xoay vòng mã QR thanh toán](story-13-payment-qr-rotation.md)
- [14 · Cấu hình và nhận diện cửa hàng](story-14-dynamic-store-settings-and-branding.md)
- [15 · Màu giao diện và tiêu đề trang](story-15-dynamic-theme-colors-and-page-headers.md)
- [16 · Tuỳ chỉnh mẫu phiếu in](story-16-thermal-print-template-customizer.md)
- [17 · Danh mục thông báo](story-17-customizable-message-catalog.md)
- [18 · Giảm giá trên hoá đơn POS](story-18-discounts.md)
- [19 · Máy in nhiệt và két tiền](story-19-physical-thermal-printer-and-cash-drawer.md)
- [20 · Các tab sơ đồ bàn trên POS cảm ứng](story-20-pos-touch-board-tabs.md)
- [21 · Khung POS cảm ứng và trung tâm quản lý](story-21-pos-touch-shell-and-hub.md)
- [22 · Chống bỏ sót & gian lận đồ gọi thêm trong ghi chú QR](story-22-qr-note-guard-anti-fraud.md)
- [23 · Gọi thêm Mang về (QR + POS), Hàng đợi Chờ giao & Sắp xếp Hoá đơn](story-23-mixed-takeaway-addon-pickup-queue-and-invoice-sorting.md)
- [24 · Khung thời gian tự gộp đơn nhóm QR & Idempotency `clientSubmissionId`](story-24-qr-group-join-window-and-idempotency.md)
- [25 · Thanh toán trước & Giữ bàn Tại bàn (`table_hold_status`)](story-25-dine-in-pay-and-hold-table.md)
- [26 · Gọn thẻ bàn giữ, sửa toast raw-key & chuyển / hoán đổi bàn giữ](story-26-held-table-transfer-and-card-cleanup.md)
- [27 · Tách đơn độc lập sang bàn khác (`SPLIT_TO_TABLE`)](story-27-split-order-to-independent-table.md)
- [28 · Cải tiến Phiếu in Nhiệt (`paymentMethod` toggle, `Vào/Ra`, `ĐC | ĐT`)](story-28-receipt-print-slip-formatting-and-payment-method-toggle.md)
- [29 · Nhiều khung giờ lệch cho Ca Part-time & Tổng hợp phút nguyên trên Bảng lương](story-29-part-time-multi-segment-schedule-and-payroll.md)
