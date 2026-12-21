# Biên bản diễn tập khôi phục POS ngày 21/12/2026

**Đạt trong phạm vi lab đã chuẩn bị.** Chủ dự án duyệt diễn tập Web, API và PostgreSQL. Agent thực hiện trên máy local. [Runbook và mẫu biên bản](../operations/disaster-recovery.md). Mọi mốc giờ dưới đây dùng UTC+7.

## Nguồn và cách ly

- R2 `daily/fnb_pos_20261221_001508_7cb4d1bb.sql.gz` lúc 00:15:08, 947.492 byte nén, 8.651.632 byte sau giải nén. SHA-256 `beb951b9584c15027add8f6f88efab042b390e2a4683cdd4f15df8ce22afe23f`. Khớp bản local trên VPS. Bỏ qua Day-0 được sao chép muộn hơn. Tuổi dữ liệu lúc bắt đầu lượt cuối khoảng 19 giờ 55 phút, không có sự cố mất dữ liệu thật.
- Dựng từ `35e7d68`, PostgreSQL 16.16, Caddy 2.11.9, Docker Linux amd64 giả lập trên ARM. ID image local rút gọn API `b24d0730e528` và Web `1566e559c9c2`. Không dùng ID này để xác định image đang chạy trên VPS.
- Đọc R2 qua SSH, không kết nối DB production. Mạng Docker nội bộ không có tuyến Internet, PostgreSQL trên tmpfs, Web qua loopback. TLS, JWT, QR và MFA riêng. Thay thông tin đăng nhập trên bản sao sau đối chiếu. Chưa thử giải mã MFA thật hay cấp lại chứng chỉ công khai.

## Thời gian và sự cố

Lượt cuối bắt đầu 20:10:06 trên DB trống, có sẵn image, mạng, chứng chỉ và công cụ. Đồng hồ chạy liên tục từ lúc lấy R2 tới kiểm tra cuối.

| Mốc hoàn thành | Giây từ đầu lượt |
|---|---:|
| Lấy và xác minh R2 | 2,137 |
| PostgreSQL sẵn sàng | 5,114 |
| Nạp xong SQL | 6,193 |
| Đối chiếu và cấp quyền xong | 7,153 |
| Tạo xong container API và Web | 7,641 |
| Health qua Caddy đạt | 14,995 |
| Handbook và smoke test đạt | 24,438 |
| Kiểm tra cuối | **24,710** |

Thời gian nạp SQL riêng là 1,079 giây. Build thành công API mất 1 phút 47 giây và Web 2 phút 23 giây, chạy song song. Cả phiên gồm viết công cụ tạm, xử lý lỗi và dọn lab khoảng 13 phút. Chưa đo RTO khi mất VPS hoặc chuyển lưu lượng thật.

- Chuẩn bị gặp lỗi DNS máy ảo local và lỗi quyền đọc `package.json` do giải nén source với `umask 077`. Đã khởi động lại máy ảo thử, tách quyền source `022` và dữ liệu riêng `077`, build lại. Kiểm tra Handbook qua với UID 1000, 2 catalog, 1.034 ảnh.
- Lượt đầu dừng sau 26,413 giây do trình thử gửi body null trên GET, nhận 400. Bỏ body thì phép thử không đăng nhập trả đúng 401.
- Lượt tiếp theo mất 69,223 giây, gồm khởi động lại Caddy sau lỗi runtime trong môi trường giả lập. Lượt cuối giới hạn `GOMAXPROCS=1` riêng cho Caddy thử, cả ba container có 0 restart. Không kết luận lỗi tương tự trên VPS.

## Bằng chứng

Trước smoke test, xuất lại với UTC và so từng dòng theo bảng. Khớp 25 bảng gồm lịch sử Prisma, 12.939 dòng, 17 sequence và 39 checksum migration. Không chạy seed hay migration.

| Kiểm tra trên bản phục hồi | Kết quả |
|---|---|
| Đăng nhập Chromium bằng MFA thử, tải POS, kiểm tra 401 | Đạt |
| Menu, QR, MDM, dashboard, Handbook và xem trước kết ca | Đạt |
| Hai đơn tại bàn, SWAP, tách bếp hai lần, tạm tính | Đạt |
| Thanh toán, giữ và trả bàn, mang về, QR qua duyệt và bếp | Đạt |
| Chặn trùng MDM khác dấu và đối soát bốn giao dịch tiền mặt | Đạt |

Playwright kiểm giao diện đăng nhập và tải bàn. Các giao dịch dùng API thật của lab. Đơn tăng từ 936 lên 940, đơn PAID từ 887 lên 891, mang về từ 217 lên 218, dòng món từ 3.430 lên 3.434 và MDM từ 104 lên 105. Tiền két dự kiến tăng đúng tổng bốn đơn, chuyển khoản không đổi. Không phát hiện sai lệch ở liên kết bàn, dòng món, tổng thanh toán, trùng MDM, constraint hoặc index đã kiểm.

Đã dừng proxy, xóa container, tmpfs, volume TLS, mạng, image và thư mục riêng của lượt thử, dừng máy ảo local. Giữ nguyên R2 và production. Không thử phần cứng, giao dịch ngân hàng, bot, Web Push hay DNS thật. Lượt tiếp theo dự kiến trong tuần đầu tháng 01/2027 do chủ dự án điều phối theo [lịch định kỳ](../operations/disaster-recovery.md#lich), ưu tiên kiểm tra quy trình lấy lại bí mật trên hạ tầng thử mới.
