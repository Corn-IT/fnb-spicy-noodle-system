# Tài liệu hệ thống POS Mì Cay

Chọn tài liệu theo công việc. Các hướng dẫn kỹ thuật đối chiếu với mã nguồn và cấu hình đi cùng checkout.

| Công việc | Tài liệu |
|---|---|
| Dùng POS, quản trị cửa hàng, hướng dẫn ca và thiết bị | [Cẩm nang người dùng](HUONG_DAN_SU_DUNG_VA_GIAI_PHAP.md) |
| Hiểu yêu cầu và ngoại lệ nghiệp vụ | [PRD](bmad/product-requirements.md) · [Quyền và MDM](bmad/02-RBAC-And-MDM-Matrix.md) · [Ngoại lệ và bất biến](bmad/03-Edge-Cases-And-Invariants.md) |
| Tìm code và kiểm thử cho một phân hệ | [Đối chiếu màn hình, API, dữ liệu và module Nest](architecture/module-map.md) |
| Hiểu công nghệ, design pattern và phụ thuộc | [Kiến trúc ứng dụng](architecture/system-overview.md) · [Hợp đồng HTTP](api/http-api.md) · [Socket.io và Web Push](api/realtime-and-web-push.md) |
| Hiểu dữ liệu và giao dịch | [ERD](data/entity-relationships.mmd) · [Lịch sử migration](data/database-migrations.md) · [Sơ đồ trạng thái](architecture/order-state-machines.mmd) · [Trình tự các luồng POS](architecture/pos-sequences.mmd) |
| Cài máy phát triển, build, chạy test | [Quickstart](../README.md) · [Kiểm thử theo bộ runner](development/testing.md) |
| Làm việc bằng agent | [AGENTS.md](../AGENTS.md) · [8 quy tắc theo chủ đề](../AGENTS.md#quy-tac-du-an) · [Skill trong Git và manifest công cụ](development/agent-skills.md) |
| Tích hợp và phát hành | [Git cho solo developer, CI và triển khai VPS](operations/git-and-vps-deployment.md) · [Cấu hình](operations/runtime-configuration.md) · [Bot, timer và backup](operations/monitoring-and-backups.md) |
| Khôi phục và diễn tập | [Disaster Recovery Runbook](operations/disaster-recovery.md) · [Mẫu biên bản](operations/disaster-recovery.md#bien-ban) · [Kết quả 21/12/2026](qa/disaster-recovery-2026-12-21.md) |
| Từ một file Git tìm tài liệu phụ trách | [Danh mục từng file tại commit gốc](qa/source-audit-2026-12/tracked-files.tsv) |
| Tìm yêu cầu và tiêu chí nghiệm thu của một story | [Mục lục 29 stories](stories/README.md) |
| Tra kết quả kiểm thử, bằng chứng hoặc mục còn chờ xác minh | [Mục lục QA](qa/README.md) · [Biên bản đối soát source](qa/source-audit-2026-12/README.md) |

[Báo cáo nghiệm thu responsive POS và QR](qa/responsive-acceptance-2026-12/README.md) ghi phạm vi tự động đã đạt và các mục thực địa trước khi mở bán.

## Đặt tên và chọn thư mục

| Nội dung | Vị trí và quy ước |
|---|---|
| Yêu cầu sản phẩm, chính sách quyền và ngoại lệ | `bmad/` cho tài liệu nghiệp vụ dùng chung. `stories/story-NN-<chu-de>.md` cho phạm vi và tiêu chí của từng story. |
| Thiết kế đang áp dụng | `architecture/` cho cấu trúc và luồng qua nhiều module, `api/` cho giao tiếp HTTP và realtime, `data/` cho schema và migration. |
| Hướng dẫn làm việc | `development/` cho công cụ, skills và kiểm thử, `operations/` cho cấu hình, triển khai và bảo trì VPS. |
| Bằng chứng theo thời điểm | `qa/reports/` cho báo cáo độc lập. Với một đợt có nhiều bằng chứng, dùng `qa/<chu-de>-YYYY-MM-DD/` hoặc `qa/<chu-de>-YYYY-MM/` theo kỳ báo cáo. `test-reports/` giữ các đầu ra kiểm thử và ảnh đã lưu. |
| Đầu vào thiết kế lịch sử | `archive/design-reviews/` giữ các bản đánh giá ban đầu. |
| Hướng dẫn cho agent | Đặt luật chung trong `AGENTS.md` ở gốc repo, luật chuyên đề trong `.agents/rules/NN-<chu-de>.md`. Mỗi skill của dự án có điểm vào `SKILL.md` trong thư mục skill tương ứng. |

Tệp mới dùng tên tiếng Anh viết thường, nối từ bằng dấu gạch ngang, ví dụ `git-and-vps-deployment.md`. Dùng `README.md` cho mục lục. Giữ số thứ tự khi đó là mã rule hoặc story được dùng để tham chiếu.

Bot Lona nạp `AGENTS.md`, cẩm nang sử dụng, ma trận RBAC/MDM và danh mục ngoại lệ theo bốn đường dẫn cố định. Tên và vị trí hiện tại của bốn tài liệu này là một phần của bản dựng bot. [Dockerfile của bot](../scripts/monitoring/Dockerfile.business) · [Bộ nạp tài liệu](../scripts/monitoring/lona_bot/nlu/system_kb.py)

Nhân viên mở **Hướng dẫn sử dụng** trong sidebar hoặc **Trung tâm Quản lý** trên POS cảm ứng. Bài theo phân hệ dùng để tra từng màn hình và nút. Bài theo công việc dẫn qua các bước của một quy trình. [Nguồn nội dung cẩm nang](../apps/api-server/src/modules/handbook/content) · [Bảng đối chiếu khi đưa vào sử dụng](qa/reports/staff-handbook-2026-12-07.md)

## Tài liệu theo thời điểm

[Đầu vào thiết kế](archive/design-reviews) lưu đề xuất ban đầu. [Stories 01–29](stories/README.md) giữ phạm vi và tiêu chí từng đợt. Khi dùng chúng cho một thay đổi mới, tra lại hành vi hiện hành từ trang phân hệ, API và schema. [Hồ sơ QA](qa/README.md), [test reports](test-reports) và [bằng chứng chạy](../qa-evidence) ghi nhận kết quả tại thời điểm, phiên bản và môi trường được nêu trong từng đợt.
