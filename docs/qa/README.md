# Hồ sơ QA và đối soát

Để tra trạng thái xác minh của bản source ngày 05/12/2026, mở [biên bản đối soát](source-audit-2026-12/README.md). Để chọn lệnh chạy lại một bộ test, xem [hướng dẫn kiểm thử](../development/testing.md).

## Hồ sơ theo đợt

| Phạm vi | Điểm bắt đầu |
|---|---|
| SWAP và Master Data | [Kết quả sửa SWAP và kiểm tra dữ liệu MDM](reports/swap-mdm-2026-12-21.md) |
| Đồng bộ tài liệu ngày 21/12/2026 | [Checklist 18 phân hệ](reports/docs-sync-2026-12-21.md) · [Sai lệch cần xem xét](reports/pos-discrepancies-2026-12-21.md) |
| Đối soát từng file Git, endpoint, màn hình và sự kiện | [Mốc source và danh mục truy vết](source-audit-2026-12/README.md) |
| E2E tiền triển khai tháng 12/2026 | [Kết quả tổng hợp](preprod-e2e-2026-12/FINAL-REPORT.md) · [Danh sách lỗi](preprod-e2e-2026-12/DEFECT-REGISTRY.md) · [Kiểm tra thiết bị tại quán](preprod-e2e-2026-12/HARDWARE-UAT-CHECKLIST.md) |
| Nhật ký kiểm toán, 29/11/2026 | [Phạm vi và bằng chứng](audit-history-2026-11-29/README.md) · [Hành vi chờ phát sinh tại quán](audit-history-2026-11-29/LIVE-DATA-FOLLOWUP.md) |
| Xác minh bảo mật, 29/11/2026 | [Báo cáo bảo mật](security-verification-2026-11-29/SECURITY-REPORT.md) · [Hồ sơ kiểm thử](security-verification-2026-11-29/PENTEST.md) |
| Độ ổn định khi để máy chờ, 28/11/2026 | [Kịch bản và kết quả](idle-stability-2026-11-28/README.md) |

## Báo cáo theo chủ đề

| Chủ đề | Báo cáo và bằng chứng |
|---|---|
| Kiến trúc | [Đối soát kiến trúc](reports/architecture-audit.md) |
| QA toàn hệ thống | [Báo cáo](reports/comprehensive-qa-report.md) · [Sổ theo dõi](reports/comprehensive-qa-ledger.md) |
| E2E | [Báo cáo](reports/e2e-final-report.md) · [Bảng độ bao phủ](reports/e2e-coverage-ledger.md) |
| QR và realtime | [Báo cáo](reports/qr-realtime-final-report.md) · [Sổ theo dõi](reports/qr-realtime-ledger.md) · [Kịch bản rà soát](prompts/qr-realtime-e2e.md) |
| Cấu hình cửa hàng | [Báo cáo chính sách chung](reports/store-settings-global-policy-report.md) |
| Nghiệm thu POS và giao diện | [Nghiệm thu POS](../test-reports/pos-acceptance-report.md) · [Kiểm tra responsive](../test-reports/responsive/RESPONSIVE_AUDIT_REPORT.md) |
