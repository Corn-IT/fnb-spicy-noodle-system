# Báo cáo nghiệm thu cuối trước mở bán

**Dự án** Hệ thống POS và Đặt món QR · **Ngày chốt** 13/12/2026

**Kết luận** Phần nghiệm thu tự động và giả lập **đạt theo danh mục đã chốt**. Có bằng chứng cho **17/17 phân hệ giao diện và 19/19 module nội bộ API**, bao gồm các nhóm tính năng đã đăng ký của từng phân hệ. **Chưa chốt mở bán**. Các mục thực địa trong báo cáo đang chờ thiết bị và môi trường tại quán.

## Kết quả đã đạt

| Phạm vi | Kết quả | Bằng chứng |
|---|---|---|
| Ma trận responsive | **9.582/9.582 lô**, 2.181.212 phép đo hợp lệ trong 19 nhóm. Quét từng 1 px từ **280 đến 5120 px** cho 36 tuyến/trạng thái mở đầu và 8 trạng thái bổ sung, ở các tỷ lệ chính 80%, 100%, 125% và 150% khi màn hỗ trợ tỷ lệ ứng dụng. | [Kết quả theo lô](responsive-batches.csv) · [Kích thước theo trạng thái](responsive-states.csv) |
| Trục chiều cao và vùng rủi ro | Quét từng 1 px từ **240 đến 2880 px** cho 35 trạng thái tại chiều rộng 390, 768 và 1366 px, tổng 554.610 phép đo. Các vùng rủi ro đã chọn chạy cả 15 tỷ lệ, trên hai bộ máy và hai chủ đề. Các hộp thoại và ngăn kéo có tập kích thước ghi riêng. | [Vùng rủi ro POS và QR](responsive-risk-regions.csv) · [Đối chiếu hộp thoại](responsive-dialogs.csv) |
| Ca Playwright đã đăng ký | **449/449 ca có kết quả đạt trên cả Chromium và WebKit**, tổng **898/898 lượt**. Đã kiểm lại tên ca, bộ máy và kết quả qua 114 báo cáo JSON, gồm 270 ca Playwright, 134 mẫu responsive và 45 ca trên API cô lập. | [Đối chiếu từng ca và nguồn kết quả](playwright-cases.csv) |
| Giả lập hệ điều hành mobile | **43/43 lượt**, gồm Android Chrome 26/26 và Safari iOS/iPadOS 17/17. Có bằng chứng bàn phím, xoay, QR tại bàn và mang về, duyệt đơn, thanh toán thử, camera ảo, Web Push Android và định vị thử. | [Đối chiếu từng lượt giả lập](mobile-emulator-cases.csv) |
| Màn đăng nhập sau sửa | **4.841 chiều rộng mỗi bộ máy**, thêm 396 lượt ở kích thước rủi ro và **6/6** hồi quy đăng nhập, phiên và MFA. Đã xác nhận lại dòng hướng dẫn mật khẩu trên Safari iPhone SE. | [Cách chạy kiểm thử](../../development/testing.md) |
| Zalo và Web Push PWA iOS | **48/48 lượt trên bản dựng cuối**, gồm 11 ca bổ sung và 13 ca hồi quy mỗi bộ máy. Thêm **10/10** lượt chủ đề tối. Đã kiểm trình duyệt nhúng hạn chế API, mã hết hiệu lực, quyền Push, gắn lại phiên, lỗi đăng ký/hủy, thử lại và xử lý thông báo trong service worker. | [Cách chạy kiểm thử](../../development/testing.md#kiểm-qr-và-web-push-trên-mobile) |
| Kiểm tra bản dựng | Typecheck, lint, build web, **1.652/1.652 Vitest**, kiểm tra toàn vẹn Cẩm nang và kiểm tra định dạng Git đều đạt. **128/128 tệp web** khớp mã SHA-256 của bản ứng viên cuối. | [SHA-256 bản ứng viên](verified-web.sha256) |

Phạm vi 100% tính theo **các trạng thái, cặp kích thước, tỷ lệ và ca kiểm đã ghi trong danh mục**. Phép quét chiều rộng dùng chiều cao chuẩn của từng trạng thái. Phép quét chiều cao dùng ba chiều rộng đại diện. Hai chủ đề và 15 tỷ lệ được phối hợp trong vùng rủi ro đã chọn. Số liệu có lượt chạy lặp và hồi quy, nên đọc riêng theo từng dòng. [Phạm vi ma trận](../../development/testing.md#quét-responsive-trước-khi-mở-bán).

## Từng phân hệ và nhóm tính năng

| Phân hệ | Chức năng đã có bằng chứng đạt | Còn chờ tại quán |
|---|---|---|
| Tổng quan | KPI theo thời gian và quyền, thống kê món, biểu đồ, dữ liệu sau thanh toán, xuất Excel. | — |
| Thực đơn | Trạm, danh mục, món, combo, tùy chọn, topping, thứ tự, ẩn/hết món, nhập và xuất Excel. | — |
| Bán hàng POS thường và Touch | Điều hướng, quay về POS thường dưới 768 px, giỏ nháp, tại bàn/mang về, duyệt QR, đổi/ghép/chuyển bàn, tách bếp, hủy, tạm tính, thu đủ/tách món, thanh toán kết hợp. | Kiểm quy trình tại quầy, in đúng trạm, mở két và nhận báo đơn. |
| Đặt món QR | Hai loại QR và hai tiền tố, các kiểu thực đơn, tìm/chọn món, tùy chọn, ghi chú, giỏ, gửi đơn/gọi thêm, trạng thái đơn, số chờ, đổi bàn, hết hạn, Wi-Fi/GPS và khôi phục kết nối. | Camera, Zalo, QR in giấy, mạng quán, vị trí và kết nối từ thiết bị khách tới POS. |
| Mã giảm giá | Tạo/sửa/xóa/bật tắt, số tiền/phần trăm, phạm vi, điều kiện, áp/gỡ trong POS. | — |
| Hóa đơn | Tra cứu, chi tiết, in lại, đề nghị và duyệt sửa phương thức, hủy, đối soát, xuất Excel. | Đối chiếu phiếu giấy khi in hoặc in lại tại quán. |
| Nhập hàng | Nhập nhiều dòng, sửa, xóa mềm, lọc, chi từ két/nguồn ngoài, danh mục và xuất Excel. | — |
| Ngân sách và kết ca | Ngân sách đầu ca, đếm theo mệnh giá, che số lý thuyết, xử lý chênh lệch, đối soát theo phương thức thanh toán, xuất Excel. | Đối chiếu tiền két trong ca thử xuyên thiết bị. |
| Tài khoản nhận VietQR | Cấu hình tài khoản, ngân hàng, bật/tắt/xóa theo điều kiện, hạn mức, luân phiên, giao dịch và đọc mã sinh ra. | App ngân hàng đọc đúng tài khoản và số tiền trên phiếu in thật. |
| Hồ sơ nhân sự | Hồ sơ, chức vụ/chuyên môn, tài khoản liên kết, tạm ngưng/khôi phục, xóa theo điều kiện, xuất Excel. | — |
| Lịch làm việc | Ma trận tuần, ca chuẩn và giờ riêng, chọn nhân viên, bảo vệ dữ liệu chưa lưu, đổi/sao chép tuần, xuất Excel. | — |
| Bảng lương | Tính công/giờ, lương theo chế độ, cấu hình, ghi đè/điều chỉnh, xuất Excel. | — |
| Danh mục MDM | Bảy danh mục, thêm/sửa/xóa, chuẩn hóa/chống trùng, quyền tra cứu. | — |
| Phân quyền và phiên | Ma trận quyền, tài khoản, đặt lại mật khẩu, 401/403, MFA, phiên đơn, lịch sử và thu hồi phiên. | — |
| Cài đặt cửa hàng | Thương hiệu, hình ảnh, giao diện, tỷ lệ, tường/thẻ QR, mẫu in, thông báo, điều hướng và xung đột lưu. | Xác nhận cấu hình mạng, trình in và thông báo trên thiết bị sẽ dùng. |
| Hồ sơ cá nhân | Ảnh đại diện, thông tin, mật khẩu, MFA, đồng bộ và giữ thiết lập sau đăng xuất hoặc thu hồi phiên. | — |
| Cẩm nang | Danh mục, bài trực tiếp, tìm kiếm, ảnh sáng/tối, phóng ảnh, quyền đọc và cập nhật quyền trong phiên. | — |

Cột còn chờ ghi các ca thực địa gắn riêng với từng phân hệ..

**19/19 module nội bộ API** được đối chiếu với bằng chứng kiểm thử theo phạm vi nghiệp vụ. Danh sách gồm Iam, Mdm, Menu, PaymentQr, Discounts, Pos, Inventory, Cashflow, HrSchedule, StoreSettings, Dashboard, AiAssistant, Handbook, AuditLog, Realtime, Prisma, Health, Monitoring và InternalBiz. Các luồng dùng chung có bằng chứng cho nhật ký, Socket.io, điều hướng, màn lỗi, bảng dữ liệu, trợ lý Lona và vận hành trên môi trường cô lập..

## Các mục còn chờ trước khi mở bán

| Mục | Điều kiện đạt tại quán | Trạng thái |
|---|---|---|
| Đúng bản và môi trường triển khai | Xác nhận mã bản đang phục vụ, cấu hình tên miền thực tế, HTTPS và kết nối realtime trên trình duyệt dùng tại quán. | **Chờ môi trường thật** |
| Điện thoại, tablet và laptop | Dùng máy dự kiến vận hành, gồm điện thoại nhỏ/lớn, tablet dọc/ngang và laptop 14/15,6 inch nếu sử dụng. Đổi giữa POS Touch/POS thường, mở bàn phím và thao tác đến nút xác nhận theo kích thước cửa sổ và tỷ lệ thực tế. | **Chờ thiết bị** |
| QR in giấy, Camera và Zalo | Quét mã tại bàn và mang về qua Camera và Zalo chính thức, vào đúng thực đơn, gửi đơn thử và thấy đúng bàn/số chờ trên POS. | **Chờ thiết bị và QR in giấy** |
| Wi-Fi, 4G/5G và định vị | Kiểm nhánh trong/ngoài mạng, vị trí trong/ngoài vùng và thử lại sau mất mạng bằng cấu hình tại quán. | **Chờ mạng và vị trí thực** |
| Báo đơn, chuông và Push | Xác minh âm thanh trên máy quầy. Trên iPhone, cài PWA, cấp quyền, nhận Push qua APNs khi khóa màn hình rồi chạm thông báo để mở đúng đơn. Kiểm chuyển ứng dụng trên cấu hình sẽ sử dụng. | **Chờ thiết bị và dịch vụ thực** |
| Máy in, VietQR và két | In phiếu 80 mm đúng trạm, đúng chữ/lề/dao cắt. Dùng app ngân hàng kiểm VietQR. Xác nhận két mở đúng thao tác được phép và không tự bật khi in lại, in bếp hoặc thu thuần chuyển khoản. | **Chờ phần cứng** |
| Luồng vận hành xuyên thiết bị | Chạy một đơn thử từ khách quét QR đến thu ngân duyệt, bếp nhận phiếu, thanh toán, trả bàn và đối chiếu kết ca. Ghi mã phiên bản, thiết bị và bằng chứng. | **Chờ ca thử tại quán** |

Trên iPhone SE Simulator, POS đã cài và mở từ Màn hình chính, đã hiện hộp thoại của iOS và đã cấp quyền. Dịch vụ Push của máy ảo chưa trả đăng ký. Bản sửa hiện thông báo sau 15,7 giây và mở lại nút thử. Ca nhận thông báo qua APNs thực tế vẫn chờ..

## Bản dựng và bàn giao

Báo cáo tổng hợp bằng chứng qua nhiều đợt. Các tên tệp trong bảng đối chiếu chỉ định báo cáo gốc trong bộ bằng chứng nội bộ của đợt nghiệm thu. Các bản sửa sau ma trận gốc đã được hồi quy theo phạm vi ảnh hưởng, gần nhất là màn đăng nhập và Web Push PWA. SHA-256 của danh sách 128 mã tệp bản web ứng viên là **8ab537588aa24ed1a0b4a67f48da6d0a7a60f5c4adae5797fe2a3cdfe7512e82**. [Danh sách SHA-256](verified-web.sha256).

**Trạng thái bàn giao** Đã chốt kết quả phần mềm theo ma trận. **Chờ nghiệm thu thực địa trước mở bán.** [Biên bản để ghi kết quả tại quán](../preprod-e2e-2026-12/HARDWARE-UAT-CHECKLIST.md).
