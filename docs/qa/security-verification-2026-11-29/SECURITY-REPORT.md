# Kiểm chứng bảo mật POS Mì Cay

**Trạng thái VPS ngày 04/12/2026.** POS chạy bản `5248149` từ 08h08. Bản này bổ sung kiểm soát che metadata audit lồng mảng. Sao lưu trước chuyển và hồi quy HTTPS đạt. Ba nhóm cập nhật ưu tiên của F-55 đã được cài và kiểm sau reboot. Phần cập nhật Ubuntu còn lại, hai ngoại lệ F-14/F-50 và 10 ca thiếu bằng chứng vẫn mở. [Báo cáo nghiệm thu](SECURITY-DEPLOYMENT-2026-12-03.md#đối-chiếu-điều-kiện-nghiệm-thu) · [Sổ kiểm lại sau triển khai](SECURITY-DEPLOYMENT-2026-12-03.csv)

[Kết quả khắc phục mức Cao, kiểm chứng tại bản hiện tại và bằng chứng còn cần](SECURITY-REMEDIATION.md)

**Cập nhật 03/12/2026.** Đợt gốc có kết quả cho 2.122/2.134 dòng áp dụng (99,4%). Đã xác minh bản sửa hoặc xử lý rủi ro cho 50/53 phát hiện, gồm bảy trong chín phát hiện mức Cao ban đầu. Mã QR trong log QA cũ không còn khớp với mã bàn hoặc mã mang về trên POS đang chạy. VPS còn bốn tài khoản thường chưa có MFA và SSH vẫn cho phép root bằng mật khẩu theo ngoại lệ tạm thời. [Đối chiếu F-13](SECURITY-REMEDIATION.md#log-qa-và-mã-qr-lịch-sử-f-13) · [Bằng chứng còn thiếu cho 12 ca](SECURITY-REMEDIATION.md#bằng-chứng-cần-cho-12-ca-bị-chặn-trong-đánh-giá-ban-đầu)

**Chưa đạt điều kiện nghiệm thu bảo mật.** Đợt kiểm chứng 29–30/11/2026 dùng commit `76ea610`. Rà mã, lab và VPS thử ghi nhận **51 phát hiện** gồm 9 Cao, 30 Trung bình và 12 Thấp. Quyền đọc đã đạt 198/198 ca trên 33 route JWT GET, bao phủ 14 nhóm quyền. Các phát hiện Cao còn mở và nhiều ca trọng yếu vẫn thiếu bằng chứng end-to-end.

[Sổ ca lọc được](SECURITY-LEDGER.csv) có 4.353 dòng. Đợt gốc có 2.211 dòng, gồm **1.713 Đạt**, **409 Không đạt**, **0 Chưa chạy**, **12 Bị chặn**, **77 Không áp dụng**. Các lượt sau có 2.142 dòng `RETEST-`, gồm 2.040 Đạt, 65 Không đạt và 37 Không áp dụng. Tổng cộng 4.227/4.239 lượt áp dụng đã có kết quả (99,7%). Sổ giữ cả kết quả gốc lẫn lần chạy lại để truy vết. Bản hiện tại đạt 317 ca Playwright mock, 8 ca bỏ qua theo browser hoặc viewport và 0 lỗi. Playwright `@real` đạt 1/1 kịch bản với ứng viên API, Caddy, PostgreSQL và Socket.io trong lab. [Hồi quy bản hiện tại](SECURITY-REMEDIATION.md#hồi-quy-toàn-worktree-ngày-03122026)

## Phạm vi và chất lượng bằng chứng

- So khớp `AGENTS.md`, tám rule, ma trận RBAC, hard invariants, các sổ QA trước đây và source bằng Graphify và kiểm kê tĩnh. Kiểm kê **134 tổ hợp method/route qua 23 controller**, **39 khai báo route hoặc fallback UI**, **16 sự kiện Socket.io**, sáu room và năm handler của service worker. API loopback, AI Assistant, Gemini, Telegram, Web Push, R2, thiết bị in/két và PostgreSQL đều có mục trong sổ. [RBAC](../../bmad/02-RBAC-And-MDM-Matrix.md) · [Invariants](../../bmad/03-Edge-Cases-And-Invariants.md) · [QA trước đây](../e2e-coverage-ledger.md#6-audit-bảo-mật--độ-chịu-lỗi)
- Dùng bản build production-mode từ Git archive, Caddy với CA lab, API và PostgreSQL 16.16 trên mạng Docker `internal`, 21 migration. Chỉ Caddy được map về loopback. DSN lab và database mới được xác minh trước khi seed. Dữ liệu thanh toán đã đổi sang dữ liệu tổng hợp. HTTPS bằng client Python xác minh CA lab. Chromium test cho phép chứng chỉ CA tạm trong config scratch riêng. Các tích hợp thật nằm ngoài đường kết nối của API lab. Stub hiện có được chạy ở lớp test của AI, Web Push và bot. Mạng lab khác sơ đồ production vì có thêm bridge chỉ cho Caddy.
- Với lớp HTTPS lab, dòng Đạt ghi điều kiện đã đo được, như mã HTTP, bảng DB hoặc hành vi browser. Với Vitest và Python, dòng Đạt chỉ xác nhận hành vi trong fixture ghi rõ ở cột bằng chứng. Truy vết route và tiêu chuẩn không được tính là ca đã chạy. Theo thông tin chủ dự án cung cấp, hiện có repo và lab phần mềm. VPS thử có một lượt kiểm chứng chỉ đọc bằng SSH và HTTPS. Hạ tầng ngoài VPS, CI và thiết bị vẫn cần bằng chứng riêng. Thiết bị quầy và hệ thống tích hợp ngoài lab vẫn cần môi trường tương ứng.

- Dùng ASVS 5.0.0 Level 2 làm chuẩn, nhập 253 mục Level 1–2 từ CSV phát hành, cùng WSTG v4.2, API Security Top 10 2023 và cả 10 invariants của dự án. Checklist đã có phân loại cho từng yêu cầu. Các mục bị chặn có bằng chứng còn thiếu và bên phụ trách. WebRTC được đánh dấu không áp dụng cho ứng dụng hiện tại. Phạm vi cửa hàng do chủ dự án xác nhận chỉ thu tiền mặt và VietQR. Ca PCI DSS được xếp Không áp dụng cho phạm vi đó. [ASVS CSV](https://raw.githubusercontent.com/OWASP/ASVS/v5.0.0/5.0/docs_en/OWASP_Application_Security_Verification_Standard_5.0.0_en.csv) · [WSTG](https://wstg.owasp.org/v4.2/) · [API Security](https://api-security.owasp.org/editions/2023/en/0x11-t10/) · [PCI DSS](https://www.pcisecuritystandards.org/standards/pci-dss/)

## Kết quả thực thi

| Kiểm tra | Kết quả | Phạm vi |
|---|---|---|
| `pnpm -r typecheck` | Đạt 3 package | TypeScript |
| `pnpm -r lint` | Đạt 3 package | ESLint |
| `pnpm -r test` | **1.276/1.276 đạt**, 185 file | Shared 104, API 537, web 635 |
| Python monitoring/bot | **52/52 đạt** | Fixture, guardrails, formatters, bot |
| Playwright mock | 270 đạt, 39 lỗi, 0 flaky, 8 bỏ qua | Chromium và WebKit theo cấu hình repo |
| Playwright `@real` | 1 đạt, 0 lỗi, 0 flaky, 0 bỏ qua | Caddy, DB, Socket.io, Settings và QR, Chromium |
| Playwright HTTPS bổ sung | 2 đạt, 0 lỗi, 0 flaky, 0 bỏ qua | Hai menu QR trong browser và MDM lookup |
| Playwright thanh toán/mang về bổ sung | 2 đạt, 0 lỗi, 0 flaky, 0 bỏ qua | Ca thông thường, tài khoản và dữ liệu giả |
| Playwright đối soát két | 1 đạt, 0 lỗi, 0 flaky, 0 bỏ qua | Ưu tiên đúng nguồn thu/chi |
| Ma trận REST đọc | **198/198 đạt** | Toàn bộ 33 route JWT GET × 6 chủ thể trong lab |
| `pnpm audit --json` | 7 advisory, 3 ở `--prod` | Mức và điều kiện áp dụng ghi riêng ở phần sau |
| Gitleaks 8.30.1 | 132 commit, 23 tín hiệu | Hai dòng log chứa cùng một token QR, giá trị đã che |
| Grype 0.122.1 | Quét 3 image Docker | 185 khớp package/version. Xem nhóm IMAGE và phân loại dưới đây. |
| PostgreSQL restore | Đạt trên snapshot lab | 1 đơn PAID, tổng tiền mặt 5.000, chuyển khoản 0 sau restore |

Playwright mock ghi lỗi ở `responsive-matrix.spec.ts` (32), `ai-assistant-responsive.spec.ts` (4), `dashboard-daily-item-sales.spec.ts` (1), `pos-touch-shell.spec.ts` (1), `pos-touch.spec.ts` (1). Các lỗi regression này được ghi riêng khỏi phát hiện bảo mật. Cấu hình mock giữ upstream API tách khỏi môi trường làm việc.

### Kiểm chứng bổ sung trên lab

- **116 route JWT × 6 chủ thể.** Kiểm 696 quyết định guard bằng metadata của controller, JWT ký cho fixture và stub danh tính PostgreSQL. Có 116 lần thiếu danh tính bị từ chối 401, 235 lần bị từ chối 403 và 345 lần qua guard. Kiểm được khai báo method/path của 134 route. Các ca này đo guard NestJS. Nhánh xử lý trong controller/service và tác dụng phụ vẫn cần bằng chứng riêng.
- **33 route JWT GET và 276 ca từ chối trên route ghi.** Lượt bổ sung kiểm thêm 19 route đọc × sáu chủ thể, đạt 114/114, cùng 84/84 lượt đầu. Nhóm ghi gồm 83 request ẩn danh nhận 401, 75 request quyền tối thiểu nhận 403 và 118 request Admin, AdminView hoặc thu ngân thiếu quyền nhận 403. Sau nhóm từ chối, fingerprint của `orders`, `discounts`, `dining_tables` và `master_data` trong lab khớp trước khi chạy.
- **168/168 quyết định điều hướng trên Chromium.** Mở thẳng 28 màn hình Desktop/Touch bằng khách và năm vai trò synthetic. Kiểm đến đúng màn hình, chuyển login hoặc hiển thị 403. Data payload và tác dụng phụ thuộc ca API riêng.
- **16 kịch bản HTTPS trên build cô lập.** Mọi ca nêu ở đây đạt sau khi chốt oracle và chạy lại. Bao gồm chuẩn hoá và chống trùng MDM, cách ly bộ đếm chat, thu hồi phiên trên Socket.io, sửa món sau khi in, logo, cạnh tranh MOVE, void và chốt ca trùng, khả năng cài worker, avatar, QR, submit giỏ lặp, cạnh tranh coupon, khóa tài khoản logout hai tab, cookie browser và các đường dẫn QR công khai. Các lần chạy đầu ghi khác biệt mã HTTP hoặc chờ worker tự đăng ký trên trang login. Đã đối chiếu contract `400` cho bytes ảnh bị từ chối, `201` cho MOVE đọc avatar ở `employee.avatarUrl` và đăng ký worker trực tiếp để đo khả năng cài trong browser. Logout kiểm user thực sự bị xóa khỏi state dù Zustand có thể ghi lại shell chứa user null. Ca worker này chưa chứng minh UI tự kích hoạt hoặc gửi Web Push.
- **Mô phỏng lỗi dịch vụ và thiết bị.** Dừng PostgreSQL lab làm health báo disconnected và API có JWT trả 500 theo envelope chuẩn, không trả dữ liệu riêng. Khởi động lại khôi phục health và HTTP 200. Máy in LAN giả nhận một phiếu 12 byte. Sau khi dừng stub, API trả 503. Cả bảy đường nội bộ qua Caddy không trả JSON. Hai mẫu gọi thật từ loopback trong container vẫn trả JSON theo mục đích vận hành.
- **Ranh dữ liệu và giờ kinh doanh.** Nhóm XLSX chọn lọc 5/5 đạt về workbook thường và ô văn bản. Rà mã vẫn ghi F-16 về thiếu ngân sách giải nén. Thử ba đơn ở -1, 0 và +1 giây quanh 00:00 +07 cho thấy API tiền mặt chỉ cộng hai đơn từ nửa đêm.
- **44 ca Vitest chọn lọc đạt.** Gồm sequence +07, schema PostgreSQL, payment QR, Web Push, audit và Socket.io. Kiểm tra catalog PostgreSQL lab thấy 23 cột numeric tiền/hạn mức đều `numeric(12,2)`, còn `quantity` của nhập kho là `numeric(10,2)`. Có các constraint loại đơn, cấu phần thanh toán và combo. Quét import frontend thấy 0 liên kết trực tiếp giữa feature ở mã chạy. Có 2 liên kết giữa test của feature và feature khác, cộng 25 từ các test tích hợp dùng nhiều feature.
- **Áp dụng ASVS theo thành phần hiện diện.** Phân loại thêm các yêu cầu dành riêng cho OAuth/OIDC, WebRTC, các tích hợp hoặc cơ chế xác thực không có trong repo/lab. Thiếu MFA được ghi `Không đạt` ở ASVS V6.3.3. Việc không có OTP/SAML không được dùng để đánh dấu đạt điều kiện MFA.

- **90/90 ca ghi HTTPS khớp kỳ vọng và có đối chiếu trạng thái.** Các ca dùng Super Admin, Admin và thu ngân tổng hợp, trên 32 tổ hợp method/route. Gồm MDM, món và trạm bếp, hồ sơ nhân viên, lịch, lương, nhập kho, VietQR và hóa đơn. Ca biên gồm lịch trùng người, chưa đủ thời hạn xóa hồ sơ, hạn mức VietQR sai, tài khoản VietQR còn bật, nhập sai tổng thanh toán, duyệt khi chưa có đề xuất và Admin thiếu quyền void. Để kiểm ca xóa quá thời hạn, chỉ mốc tạm ngưng của hai hồ sơ tổng hợp mới được dịch 31 ngày trong PostgreSQL lab. Có từng request ID ở nhóm API-WORKFLOW. 71 dòng API từng chờ đã có bằng chứng động phù hợp.
- **Duyệt và hủy hóa đơn.** Đề xuất từ thu ngân giữ nguyên số tiền đến lúc Admin hoặc Super Admin duyệt. Sau duyệt, cấu phần tiền đúng yêu cầu và đề xuất chờ đã được xóa. Admin nhận 403 khi hủy và hóa đơn vẫn PAID. Super Admin hủy thành công. Tính lại kết ca trong luồng này có bằng chứng Vitest.
- **7/7 endpoint nội bộ và vòng đời service worker.** Cả bảy endpoint trả HTTP 200 JSON theo hợp đồng khi gọi từ loopback bên trong API. Chromium sạch xác nhận cài, activate, claim và unregister worker. Ba file Vitest chọn lọc đạt 22/22, gồm xử lý cảnh báo cũ, lỗi kết nối, đóng theo đơn và click thông báo thường. Ranh giới phân phối thông báo giữa các tab vẫn không đạt tại F-10.

- **13/13 ca vòng đời phiên qua HTTPS.** Mật khẩu hiện tại sai bị từ chối và giữ phiên cũ. Tự đổi mật khẩu cấp phiên mới. Reset và thao tác thu hồi của Super Admin vô hiệu hóa token đã cấp. Sau reset, cookie refresh cũ bị từ chối và mật khẩu mới dùng được. Khôi phục mật khẩu fixture sau chạy. Các nhánh ngưng hồ sơ qua HR có phát hiện tĩnh riêng tại F-19.

- **18/18 ca Socket.io trên WSS, đủ 16 loại sự kiện đã kiểm kê.** Gồm QR mới/gọi thêm/tự hủy, redirect khi chuyển bàn, đồng bộ quầy, giỏ tạm, menu, settings, lịch, lương, thay quyền, tùy chọn tài khoản và thu hồi phiên. Đã kiểm người nhận theo hai bàn độc lập, hai khách mang về dùng chung QR và có token riêng, hai quầy, quản trị và khách duyệt menu. Khi kiểm scheduler tự hủy, chỉ mốc `created_at` của một đơn QR tổng hợp được chỉnh rồi khôi phục. Ở lần chuẩn bị, mốc đi qua 00:00 +07 đã làm một yêu cầu tạo đơn khác trong lab trả 500 do mã hóa đơn trùng. Khôi phục mốc của fixture và chạy lại thành công. Chưa có bằng chứng lỗi trùng mã trong luồng nghiệp vụ thông thường. Các lỗi ranh giới được ghi riêng tại F-01 và F-15.
- **TLS ingress và bảo vệ dữ liệu nhạy cảm.** OpenSSL xác nhận TLS 1.3 được ưu tiên, TLS 1.2 hoạt động, TLS 1.0/1.1 bị server từ chối. Kết nối PostgreSQL trong lab chưa mã hóa, còn phản hồi token, hồ sơ, lương và hóa đơn chưa có `no-store`. So mã và thực thi chi tiết tại F-20 và F-21.

- **22/22 ca về tiền, mã giảm giá và VietQR qua HTTPS.** Cạnh tranh tách thanh toán 2 trên 3 món trả 201 và 400, tổng tiền hóa đơn con và phần còn lại khớp đơn gốc. Khi A chạm hạn mức, tạm tính chọn B, có audit và chứng từ giữ B sau đổi thứ tự ưu tiên. Cả sửa số và xóa tài khoản đã có chứng từ bị từ chối. Kiểm mã hết hạn, hết lượt, phân quyền giảm tay, hoàn lượt khi void và tính lại tổng sau đổi số lượng. Thao tác tài khoản và đổi ưu tiên chỉ dùng tài khoản giả trong lab, thứ tự ưu tiên ban đầu đã được khôi phục. Ca chọn lọc ở bốn file Vitest đạt 33/33 và có nhánh VietQR khi mọi tài khoản đã đủ hạn mức hoặc không có tài khoản hoạt động.
- **3/3 ca gộp, đổi bàn và chuyển mang về trên PostgreSQL lab.** Hai yêu cầu gộp ngược chiều cùng cặp bàn và hai yêu cầu hoán đổi ngược chiều lần lượt đều cho một 201 và một 409. Bàn, đơn, số món và tổng tiền khớp trạng thái sau commit. Chuyển mang về giải phóng bàn cũ và có số mang về. Bằng chứng bổ sung cho 13 dòng API trước đây chưa chạy.

- **122/122 ca POS qua HTTPS trên bốn vai trò.** Kiểm tạo/đổi/xóa bàn, xoay mã, chuẩn hóa mã lặp, giỏ nháp, tạo và sửa đơn, duyệt/từ chối QR, in tạm tính, tách/in lại bếp, checkout, hủy và chuyển sang mang về. Dùng bàn, món, mã QR và giao dịch tổng hợp. Request ID và tình trạng sau thao tác có ở nhóm POS-WORKFLOW.
- **18/18 ca kết ca và 34/34 ca quản lý đăng ký Web Push.** Đối soát ngày +07 theo giao dịch trước giờ bắt đầu, đúng 00:00 và ở điểm đóng khoảng. Lab đổi mốc của các phiếu tổng hợp mới để tạo ca riêng và đặt lại ngân sách mặc định sau khi chạy. Lần chuẩn bị dùng ngày trên chứng từ nhập kho để làm điều kiện đối soát, trong khi mã kết ca lọc thời điểm ghi phiếu. Đã chỉnh fixture và chạy lại. Kiểm Web Push gồm ghi/xóa, lặp thao tác, phiên đăng xuất và lịch gửi. Endpoint đăng ký là fixture theo định dạng provider, được gỡ trước thời gian lên lịch gửi. Lab có mạng nội bộ cô lập. Chưa có bằng chứng delivery tới hệ điều hành.
- **16/16 ca HTTP công khai và 6 kiểm tra handler TTS với provider giả.** Gồm health, cấu hình công khai, menu, đơn QR, đúng một bit trạng thái, avatar và QR logo. Kiểm TTS chạy module production trong tiến trình riêng, có chuẩn hóa, giới hạn, cache và lỗi provider. Có 109 dòng API chuyển từ chưa chạy sang có bằng chứng trực tiếp.

- **166/166 ca HTTPS bổ sung.** Kiểm hồ sơ, đổi mật khẩu và tùy chọn theo 5 chủ thể. Kiểm AI Local và reset theo đúng tài khoản với cùng ID phiên phía client, trong cấu hình lab cô lập. Kiểm mã giảm giá, menu import với `syncMissingAsDeleted=false`, cài đặt, nhập kho, RBAC và ca biên HR/MDM/hóa đơn. Lời chào ngoài mẫu nhận phản hồi fallback và không lưu lượt. Ca đo bộ đếm dùng mẫu lời chào được bộ máy local hỗ trợ. Xóa nhập kho lặp nhận 409 theo contract. Mọi chỗ này ghi đúng điều kiện trong CSV.
- **Ranh in và hướng truy vết API.** Bốn role in hợp lệ gửi đúng một payload vào máy in TCP giả mỗi lần. Không tăng số phiếu cho tài khoản thiếu quyền hoặc dữ liệu sai. Khi thiết bị giả dừng, API in trả 503 và REST vẫn hoạt động. Một lần đăng nhập fixture bị giới hạn 429 trong lúc chuẩn bị. Lab chờ hết cửa sổ giới hạn rồi chạy lại. 112 dòng API từng chưa chạy đã có bằng chứng. Mỗi dòng trong nhóm API có trạng thái cho điều kiện được kiểm. Các mục ASVS và ca ghép còn thiếu bằng chứng riêng vẫn được kê trong báo cáo.
- **12 phép kiểm header và CORS, cùng 44 Vitest chọn lọc.** Chín mẫu HTTPS có HSTS, nosniff và Referrer-Policy theo cấu hình. Preflight chỉ cấp origin lab. Hai trang HTML mẫu vẫn thiếu CSP frame-ancestors, liên kết F-07. Rà seed và IAM bổ sung F-26, cùng các yêu cầu liên quan kiểm mật khẩu phổ biến và từng bị lộ ở F-08.

- **3/3 ca Chromium về fallback và máy dùng chung.** Khách bị đưa về login. Vai trò tối thiểu nhận 403 khi mở đường Touch không tồn tại, thu ngân quay về Touch Hub. Đường nghiệp vụ không tồn tại hiển thị 404 trong shell sau xác thực. Đăng xuất trên một tab xóa hồ sơ phiên cũ ở cả hai tab, giữ UI preferences và chỉ hiển thị tài khoản mới khi đăng nhập lại. Ca này đo state trình duyệt và DOM. Thiếu kiểm soát cache HTTP được theo dõi ở F-20.
- **6/6 ca thay quyền qua HTTPS.** Với cùng access token, API thực đơn trả lần lượt 403, 200 rồi 403 sau khi Super Admin cấp rồi thu hồi quyền. Hồ sơ cá nhân vẫn trả 200. Đã khôi phục tập quyền gốc của fixture. Rà luồng Socket.io ghi cùng F-01 vì đổi quyền chưa áp lại membership room.
- **Kiểm thêm cấu hình và log.** Hai yêu cầu TRACE bị từ chối, hai thư mục static không trả listing, hai đường nội bộ trả HTML SPA và không lộ số liệu. Hai cây thư mục image không có metadata Git/SVN. Log API ghi trùng request ID của một lần từ chối in 403. Đối chiếu thêm yêu cầu ASVS theo bằng chứng sẵn có và ghi F-27 về mã bàn, F-28 về thời hạn phiên.

- **Đối chiếu kiến trúc xác thực, mạng và lưu dữ liệu.** Bổ sung kết quả tại các mục ASVS về format, đăng xuất, ký token, vận hành nội bộ và nguồn IP. Phát hiện ba vấn đề từ mã và cấu hình là IP dùng cho rate limit/audit chưa ràng buộc nguồn, browser lưu dữ liệu cá nhân và API báo cáo chưa nhận dạng dịch vụ gọi theo nguyên tắc đặc quyền tối thiểu. Chứng chỉ CA công khai và đồng bộ thời gian ghi log của môi trường thật còn bị chặn.

- **6/6 lượt gọi bằng client bot thực trong lab.** Client Python dùng Docker exec theo repo và nhận JSON đúng cấu trúc cho tổng quan, món, lương, lịch, dự kiến két và lịch sử kết ca. Lần chuẩn bị thiếu tham số ngày ở lương nên nhận 422. Đã dùng tham số đúng contract và chạy lại cả nhóm. Ca này dùng dữ liệu tổng hợp, dừng ở API nội bộ. Phạm vi danh tính dịch vụ vẫn không đạt tại F-31.
- **Rà ba giao điểm giữa nghiệp vụ và quyền.** Tách thanh toán thiếu ràng buộc tài khoản VietQR với phiếu tạm tính. Khóa bàn khi tách thanh toán/hủy có thể dựa trên snapshot cũ sau chuyển bàn. Quyền chuyển tiếp QR một phần dựa vào tên bàn. Các kết luận này đến từ rà nguồn và có hướng sửa riêng tại F-32 đến F-34.

- **7/7 ca ảnh và hồ sơ qua HTTPS, 2/2 ca Chromium về Excel.** Avatar đúng 512 KiB và favicon đúng 128 KiB nhận 200. Vượt một byte nhận 413 và ảnh đã lưu giữ nguyên. Đã dọn ảnh fixture sau chạy. Hồ sơ tổng hợp có URL tham chiếu và bị từ chối với tài khoản tối thiểu. File nhân sự của AdminView có 10 cột, thiếu các cột CCCD, số tài khoản và giấy tờ theo thiết kế xuất. File lương có 6 cột và trường tiền lương. Cả hai route hiển thị 403 cho thu ngân. Đã chỉnh fixture lần đầu do kỳ vọng sai tiền tố tên file lương.
- **Kiểm bộ mã TLS và redirect HTTP.** Ba handshake TLS xác nhận mã AEAD và CA lab. Ba phép kiểm listener HTTP từ container Caddy trả 308 cho trang login, API health và Socket.io. Hai ca API/Socket.io không đạt yêu cầu V4.1.2. Ghi nhận thêm các điểm thiếu ở danh sách HR, origin cookie và bước kiểm nội dung ảnh qua rà mã.

- **12/12 ca hai khách mang về cùng mã quầy.** Hai client có đơn và phiên riêng. Gọi thêm của A đi đúng batch và chỉ tăng món của A. Kiểm API nhân viên cho thấy tổng, số món và trạng thái B giữ nguyên. Client mới chỉ thấy menu. Đơn tổng hợp đã dọn. Lần chuẩn bị dùng User-Agent mặc định bị guard public từ chối. Đã chạy lại theo đặc tính trình duyệt của fixture.
- **12/12 kiểm hồi quy vận hành với tối đa ba request song song.** Lab loopback đạt 200 cho health và quyền hợp lệ, 401/403 cho khách/tài khoản thiếu quyền. Lượt dài nhất 43 ms. Phạm vi này kiểm hồi quy tải nhẹ và không dùng để kết luận năng lực chịu tải production.
- **Cô lập module TypeScript.** Kiểm 198 file ứng dụng và test. Runtime không có import chéo giữa feature. Hai test trong module POS import trực tiếp module khác, nên invariant 1 ghi không đạt nếu áp cho cả cây feature. Nhóm test tích hợp chung ở thư mục riêng dùng 25 import liên phân hệ. Đây là lệch quy tắc repo, không tính là phát hiện bảo mật ứng dụng.

- **Đối chiếu ASVS về mật mã và tài liệu vận hành.** Rà thuật toán cho JWT, MAC khách mang về và mã hóa xác thực Web Push. Ghi thiếu tài liệu repo về vòng đời khóa, phân loại dữ liệu, SBOM, thời hạn vá và inventory log. Các thiếu sót tài liệu có trạng thái riêng trong CSV. Thêm phát hiện F-39 về nội dung thừa trong runner image.

- **7/7 mẫu MIME và 33/33 test chọn lọc.** Caddy trả đúng kiểu nội dung UTF-8 cho SPA, service worker và JSON ở các mã 200, 401, 404. Vitest đạt 4 ca Excel và 24 ca Backend về audit, security và socket. Python đạt 5 ca guardrails bot. Đối chiếu ASVS bổ sung về nội suy dữ liệu, phiên, audit, khóa và ranh giới Origin. Phần bcrypt đối chiếu hướng dẫn lưu mật khẩu. [OWASP Password Storage](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html) · [NIST Session Management](https://pages.nist.gov/800-63-4/sp800-63b/session/)

- **35/35 test hồi quy bổ sung.** Shared DTO tài khoản đạt 4/4. Backend security và Web Push đạt 31/31. Đã gán kết quả cho 25 yêu cầu ASVS còn mở theo bằng chứng trong repo/lab và ba phụ thuộc cần kiến trúc hoặc chính sách thực tế. Các phát hiện mới liên quan service worker, xác thực lại IAM, mã hóa trường log và kiểu query menu QR đến từ rà mã. [Socket.IO handshake](https://socket.io/docs/v4/server-options/#allowrequest) · [MDN DOMParser](https://developer.mozilla.org/en-US/docs/Web/API/DOMParser/parseFromString)

- **Khôi phục từ artifact của script backup.** Chạy script repo trên PostgreSQL lab, stub CLI nhận file gzip 70795 byte, script dọn file nguồn sau thành công. Dùng đúng file đã nhận để restore vào container riêng không có mạng. Có 6/6 chỉ số trùng nguồn, gồm 91 đơn, 40 PAID, tiền mặt 341690.00, chuyển khoản 70035.00, 4 bản chốt ca và 21 migration. Quyền bucket, mã hóa và retention trên R2 thật vẫn cần bằng chứng của môi trường triển khai. Cần sửa trạng thái khi cấu hình đích thiếu hoặc không khớp trước khi dựa vào job này cho phục hồi.
- **Bổ sung kiểm transport và thiết bị.** API health trả đúng ở HTTP/1.1 và HTTP/2. Client từ chối CA chưa tin và hostname không khớp. Ba container lệch không quá 0.954 giây trong mẫu và log UTC của API khớp request ID. Lần thử đầu dùng địa chỉ IP bị Caddy từ chối ở handshake trước khi xác minh hostname. Lần chạy lại dùng SNI localhost với hostname đối chiếu riêng để xác nhận phía client. Hai file Vitest in/két đạt 23/23, dùng máy in và RawBT giả.

- **Chạy lại 26 ca mock ở doanh số và POS Touch.** 23 đạt, 3 lỗi lặp lại. Khi thu viewport về 390 px, Lona nằm ngoài viewport ở ca doanh số. Ở POS Touch, Lona che thao tác mở menu tác vụ trong ca footer. Ca quyền mở két dừng do màn hình vào error boundary với hồ sơ mock chỉ cung cấp nhánh quyền POS. 26 dòng nhóm UI-REGRESSION ghi tên và kết quả từng ca. Các số này thuộc lượt chọn lọc, dùng cùng dự án Chromium.
- **2/2 ca quyền nút mở két thủ công trên lab HTTPS.** Với tài khoản đầy đủ từ API thật, cả Thu ngân và Admin mở được POS Touch. Thu ngân không có nút mở két, Admin thấy nút. Ca chỉ quan sát UI và không phát request in LAN. Quyền backend theo giao dịch và phần cứng thật giữ đánh giá riêng tại F-49 và DEVICE-03.

### VPS thử

Ngày 30/11/2026, kiểm chứng bằng SSH đã được cấp và yêu cầu HTTP/HTTPS thông thường. Khóa SSH của máy chủ khớp bản lưu. Các phiên SSH đã kết thúc. Các kiểm tra từ VPS dùng trạng thái và cấu hình chỉ đọc. Báo cáo giữ phiên bản, trạng thái và kết quả xác nhận cần thiết.

| Hạng mục | Kết quả quan sát | Dòng CSV |
|---|---|---|
| TLS và health | Public CA xác minh hostname. TLS 1.3. Health HTTP 200, PostgreSQL connected. | W14-VPS-TLS, W14-VPS-HEALTH |
| Mạng và cổng | Caddy publish 80/443. API và PostgreSQL không publish cổng. SSH được phép từ Internet. Mạng Docker của POS là bridge không đánh dấu internal. | W14-VPS-PORTS, W14-VPS-NETWORK |
| Image đang chạy | Caddy 2.11.9, Node.js 20.20.2, PostgreSQL 16.16. Checkout VPS ở 76ea610. Hash 472 file API và 117/117 tệp frontend thuộc manifest lab khớp. Hồ sơ build của API image còn thiếu. | W14-VPS-IMAGE-PROVENANCE, W15-API-PARITY-01 đến 04, W17-WEB-PARITY-01 đến 05 |
| Header và điều hướng | SPA thiếu CSP, API có CSP. HTTP của API health chuyển 308. Đường metrics mẫu trả HTML. Caddy có hai upstream API và WebSocket không khai TLS. | W14-VPS-CSP, W14-VPS-HTTP, W14-VPS-INTERNAL, W14-VPS-CADDY-UPSTREAM |
| Giờ và log | NTP đồng bộ. Log mẫu API có UTC và đúng request ID. Ba container dùng log xoay hạn mức 10 MB và 3 file. Các file rsyslog mặc định đã rà không có chỉ thị forward quan sát được. | W14-VPS-CLOCK, W14-VPS-LOG-ROTATION |
| SSH | Đăng nhập root bằng mật khẩu thành công qua cổng công khai. | W14-VPS-SSH, F-50 |

**Đối chiếu mã triển khai.** Tính SHA-256 trên đường dẫn và nội dung từng file. Bốn cây của API VPS và lab khớp 472 file. Lần kiểm đầu trên frontend xác nhận HTML gốc và 20 tài nguyên nạp cùng trang. Lần kiểm mở rộng dùng toàn bộ manifest thư mục `/srv/web-app` trong Caddy lab. Trên VPS thử, HTTPS công khai trả 200 và đúng byte cho 117/117 tệp trong manifest, tổng 5.544.655 byte. Yêu cầu đọc tệp không theo redirect. Phép so khớp có phạm vi là các đường dẫn thuộc image frontend của lab.

| Nhóm frontend | Số tệp trùng hash | Dòng CSV |
|---|---:|---|
| HTML gốc | 1/1 | `W17-WEB-PARITY-01` |
| Bundle, font và chunk tải theo route | 69/69 | `W17-WEB-PARITY-02` |
| Tài nguyên thông báo và giọng đọc | 36/36 | `W17-WEB-PARITY-03` |
| Ảnh tĩnh trong bản build | 7/7 | `W17-WEB-PARITY-04` |
| Tệp tĩnh ở cấp gốc | 4/4 | `W17-WEB-PARITY-05` |

`INFRA-DEPLOY` còn thiếu provenance từ CI hoặc registry, đối chiếu toàn bộ dependency native và chính sách mạng được phê duyệt cho môi trường đích. GitHub không có kết quả workflow, check hoặc status được ghi cho commit trong phép đọc.


### Kiểm chứng TLS outbound

Lab chạy mã TTS, Telegram alert và Gemini Web POS tại commit `76ea610` qua Vitest trên Node.js 22.23.5. Fixture điều hướng DNS và cổng về HTTPS loopback, giữ nguyên hostname và cơ chế xác minh chứng chỉ của `fetch`. Toàn bộ request dùng dữ liệu giả và được chặn khỏi mạng ngoài. Kết quả không dùng tài khoản provider thật.

| Chứng chỉ peer | TTS | Telegram alert | Gemini Web POS |
|---|---|---|---|
| CA được tin cậy, hostname đúng | 1 GET, trả audio giả | 1 POST, nhận JSON thành công | 1 POST, nhận bản tổng hợp giả |
| Tự ký, hostname đúng | 0 HTTP, trả 503 | 0 HTTP, log cảnh báo | 0 HTTP, trả fallback |
| CA được tin cậy, hostname sai | 0 HTTP, trả 503 | 0 HTTP, log cảnh báo | 0 HTTP, trả fallback |

Native TLS ghi `DEPTH_ZERO_SELF_SIGNED_CERT` cho cả ba luồng ở ca tự ký và `ERR_TLS_CERT_ALTNAME_INVALID` cho cả ba luồng ở ca sai hostname. Xem `W16-TLS-OUT-01` đến `W16-TLS-OUT-09`. `ASVS-V12.3.2` còn bị chặn do thiếu bằng chứng cho các tích hợp còn lại và cấu hình trust của triển khai đích.

### Chạy lại ma trận giao diện

Chạy 44 ca theo bốn cấu hình Playwright của repo. API và Socket.io dùng fixture loopback. Ma trận bố cục có 0 đạt, 32 lỗi. Ca Lona có 8 đạt, 4 lỗi. Các quyền từ API và kết nối phần cứng nằm ở các ca kiểm riêng.

- Bốn ca Lona nhận đúng phản hồi món giả nhưng ca cũ so nhãn `Local 0 token`. Khi chỉ cập nhật kỳ vọng sang nhãn `Cục bộ · 0 token` trên bản sao tạm, cả bốn dự án qua các bước còn lại, gồm đóng drawer và kiểm bố cục. Cần cập nhật assertion và giữ ca công tắc tắt trợ lý trong bộ hồi quy. Xem `W18-LOCALE-01` đến `W18-LOCALE-04`. [Ca gốc](../../../apps/web-app/e2e/ai-assistant-responsive.spec.ts#L25) · [Nhãn hiện tại](../../../apps/web-app/src/components/ai-assistant/ai-assistant-drawer.tsx#L110)
- Khi giảm chiều rộng từ 1.366 px xuống 390 px, mép phải của Lona có lúc ở 1346 px và ổn định tại 376 px sau hiệu ứng. Cần cập nhật tọa độ ngay trong sự kiện resize, rồi kiểm cả lúc chuyển tiếp và sau khi ổn định ở các breakpoint. Xem `W18-UI-GEOMETRY`. [Xử lý resize](../../../apps/web-app/src/components/ai-assistant/lona-floating-pet.tsx#L159) · [Hiệu ứng vị trí](../../../apps/web-app/src/components/ai-assistant/lona-floating-pet.tsx#L445)
- Trên POS Touch 960×540, tâm nút **Thêm** chạm vào Lona khi widget bật. Khi tắt widget trong fixture đối chứng, cùng thao tác mở được menu và hiện đổi/gộp bàn, giảm giá. Cần dành vùng thao tác cho nút POS và kiểm hit target với Lona bật. Xem `W18-UI-TOUCH-ON` và `W18-UI-TOUCH-OFF`. [Ca gốc](../../../apps/web-app/e2e/pos-touch.spec.ts#L103)

Các ca trên giữ nguyên kết quả baseline đã ghi. Nguyên nhân fixture, nhãn cũ và bố cục được đối chiếu trong CSV. Các ứng xử này không thêm phát hiện bảo mật mới.

### Nhận Web Push trong Chromium

Dùng bản `sw.js` trong image Caddy lab đã đối chiếu hash với commit `76ea610`. Playwright đưa sự kiện push tổng hợp vào một registration Chromium bằng Chrome DevTools Protocol. API trạng thái đơn dùng fixture loopback. Các ca đọc kết quả qua Notifications API của browser. Lần thử headless shell chưa quan sát được thông báo. Lượt dùng Chromium headless đầy đủ chạy với ca đối chứng xác nhận quyền notification và ghi được cả bốn kết quả. [Handler service worker](../../../apps/web-app/public/sw.js#L179) · [Chrome DevTools Protocol](https://chromedevtools.github.io/devtools-protocol/tot/ServiceWorker/#method-deliverPushMessage)

| Trạng thái | Quan sát trên Chromium | Case ID |
|---|---|---|
| Đơn đang chờ | 1 lần kiểm và 1 thông báo đúng tag | `W19-PUSH-01` |
| Đơn đã đóng trước khi push tới muộn | Thu hồi thông báo QR_ADDON cũ, từ 1 về 0 | `W19-PUSH-02` |
| API kiểm trạng thái trả 503 | 1 lần kiểm và vẫn đăng ký thông báo | `W19-PUSH-03` |
| Thông báo thử | 1 thông báo và 0 truy vấn trạng thái đơn | `W19-PUSH-04` |

Lượt Chromium đo registry của trình duyệt qua push tổng hợp. Lượt sau trên Firefox đã đo giao nhận thật qua Mozilla Autopush và đổi tài khoản trên cùng hồ sơ. `RT-05` còn thiếu quan sát banner và lịch sử thông báo trên hệ điều hành của thiết bị quầy. [Bằng chứng Firefox](SECURITY-REMEDIATION.md#giao-nhận-qua-mozilla-autopush-ngày-03122026)

### Dữ liệu gửi tới Gemini và Telegram

Năm ca Vitest xác minh nội dung ứng dụng tạo ở điểm gọi provider. Các request dùng dữ liệu synthetic và được chặn tại stub. Bằng chứng giữ tên nhóm dữ liệu và số đếm.

| Luồng | Dữ liệu quan sát trong lab | Case ID |
|---|---|---|
| Gemini từ thu ngân có dashboard tắt | Câu hỏi hiện tại, tối đa sáu lượt lịch sử được cắt còn 900 đơn vị ký tự JS mỗi lượt, cấu hình sinh và ba khai báo công cụ | `W20-OUTBOUND-01` |
| Gemini từ quyền thu ngân cũ | Quy tắc tương thích bổ sung hai công cụ dashboard khi bản ghi POS có quyền xem và thiếu nhóm dashboard | `W20-OUTBOUND-02` |
| Gemini từ Super Admin | Tám khai báo công cụ và metadata cấu trúc bảng/cột trong system prompt | `W20-OUTBOUND-03` |
| Telegram từ cảnh báo 503 ngoài AI | Định danh chat, thông báo có route, query đã che token trong mẫu kiểm, handler, IP, request ID, tóm tắt lỗi và chỉ số runtime | `W20-OUTBOUND-04` |
| Telegram từ lỗi AI chat | Bộ lọc cảnh báo giữ 0 request gửi Telegram | `W20-OUTBOUND-05` |

`AI-06` vẫn cần xác nhận người nhận, cấu hình provider, nhóm trường được phê duyệt và retention. `ASVS-V16.2.3` vẫn cần danh mục đích log được duyệt, bao gồm kênh Telegram vận hành nếu được bật. [Gemini](../../../apps/api-server/src/modules/ai-assistant/gemini-multipool.service.ts#L581) · [Telegram](../../../apps/api-server/src/common/monitoring/telegram-alert.service.ts#L614)

### Báo lỗi và chạy lại job sao lưu

Chạy `scripts/backup.sh` trên PostgreSQL tổng hợp bằng runner riêng trong mạng Docker nội bộ. Stub AWS CLI kiểm file gzip trước khi trả kết quả. Job dùng dữ liệu giả và không gọi Cloudflare R2.

| Điều kiện | Mã thoát | Quan sát | Case ID |
|---|---:|---|---|
| Database fixture không tồn tại | 1 | Bỏ qua upload, không báo hoàn tất | `W21-BACKUP-01` |
| Stub nhận gzip hợp lệ rồi báo lỗi | 42 | Một lần gọi upload. Không báo đã upload hay hoàn tất | `W21-BACKUP-02` |
| Chạy lại job sau khi stub phục hồi | 0 | Một lần gọi upload với gzip hợp lệ. Job báo hoàn tất | `W21-BACKUP-03` |

Lượt chạy lại do harness gọi để xác nhận khả năng phục hồi. Chính sách retry qua scheduler, lưu bền vững, quyền bucket và restore R2 thực tế còn cần bằng chứng triển khai. [Script backup](../../../scripts/backup.sh#L12)

### Phạm vi thanh toán thẻ

Chủ dự án xác nhận cửa hàng dự kiến **chỉ dùng tiền mặt và VietQR**. Hợp đồng ứng dụng có `CASH`, `TRANSFER` và `SPLIT`, trong đó `SPLIT` chia số tiền giữa tiền mặt và chuyển khoản. Ba nhóm ca lab xác nhận phương thức ngoài hợp đồng và trường thẻ chuyên dụng ngoài schema bị từ chối. URL ảnh VietQR tạo từ mã ngân hàng, tài khoản thụ hưởng, tên tài khoản, số tiền và nội dung chuyển khoản. Xem `W22-PAYMENT-01` đến `W22-PAYMENT-03`. [Phương thức](../../../packages/shared/src/enums/order.enum.ts#L35) · [Hợp đồng checkout](../../../packages/shared/src/schemas/order.schema.ts#L504) · [URL VietQR](../../../apps/api-server/src/modules/payment-qr/payment-qr.service.ts#L662)

`INFRA-PCI` được xếp **Không áp dụng trong phạm vi cửa hàng hiện tại** dựa trên xác nhận và đối chiếu ứng dụng. Nếu bổ sung chấp nhận thẻ, phạm vi cần đánh giá lại theo luồng dữ liệu, terminal và các hệ thống có thể ảnh hưởng môi trường dữ liệu thẻ. [PCI DSS](https://www.pcisecuritystandards.org/standards/pci-dss/) · [PCI SSC về terminal](https://www.pcisecuritystandards.org/faqs/1300/)

### Độ phủ từ sổ ca

| Nhóm | Đạt | Không đạt | Chưa chạy | Bị chặn | Không áp dụng |
|---|---:|---:|---:|---:|---:|
| AUTH | 20 | 13 | 0 | 0 | 0 |
| RBAC | 5 | 3 | 0 | 0 | 0 |
| QR | 9 | 6 | 0 | 0 | 0 |
| RT | 2 | 5 | 0 | 1 | 0 |
| POS | 10 | 2 | 0 | 0 | 0 |
| FIN | 12 | 5 | 0 | 0 | 0 |
| DATA | 5 | 10 | 0 | 0 | 0 |
| AI | 6 | 2 | 0 | 1 | 0 |
| DEVICE | 3 | 2 | 0 | 2 | 0 |
| INFRA | 9 | 9 | 0 | 2 | 1 |
| OPS | 9 | 6 | 0 | 0 | 0 |
| PWA | 9 | 2 | 0 | 0 | 0 |
| UI | 41 | 0 | 0 | 0 | 1 |
| SCA | 0 | 7 | 0 | 0 | 0 |
| IMAGE | 0 | 185 | 0 | 0 | 0 |
| API | 801 | 7 | 0 | 0 | 0 |
| WS | 21 | 1 | 0 | 0 | 0 |
| INV | 8 | 2 | 0 | 0 | 0 |
| ASVS | 78 | 94 | 0 | 6 | 75 |
| API-WORKFLOW | 175 | 0 | 0 | 0 | 0 |
| AUTH-WORKFLOW | 13 | 0 | 0 | 0 | 0 |
| WS-WORKFLOW | 52 | 0 | 0 | 0 | 0 |
| FIN-WORKFLOW | 43 | 0 | 0 | 0 | 0 |
| POS-WORKFLOW | 125 | 0 | 0 | 0 | 0 |
| PUBLIC-WORKFLOW | 22 | 0 | 0 | 0 | 0 |
| IAM-WORKFLOW | 78 | 0 | 0 | 0 | 0 |
| DEVICE-WORKFLOW | 11 | 0 | 0 | 0 | 0 |
| QR-WORKFLOW | 13 | 0 | 0 | 0 | 0 |
| INFRA-WORKFLOW | 49 | 2 | 0 | 0 | 0 |
| OPS-WORKFLOW | 19 | 0 | 0 | 0 | 0 |
| DATA-WORKFLOW | 11 | 0 | 0 | 0 | 0 |
| UI-REGRESSION | 36 | 41 | 0 | 0 | 0 |
| VPS-WORKFLOW | 18 | 5 | 0 | 0 | 0 |

## Phát hiện cần xử lý

Mức ưu tiên ứng dụng phản ánh quyền, dữ liệu và ảnh hưởng có thể có tại quán. Các phát hiện tĩnh mô tả điều kiện thấy trong code hoặc cấu hình. Ảnh hưởng cụ thể của egress, máy in và môi trường thật còn phụ thuộc triển khai. Đợt này dùng phân loại định tính, chưa gán điểm CVSS v4 khi thiếu điều kiện triển khai đã kiểm chứng. [FIRST CVSS v4.0](https://www.first.org/cvss/v4.0/)

| ID | Ưu tiên | Phát hiện | Bằng chứng |
|---|---|---|---|
| [F-01](#f-01) | Cao | Room POS cấp theo danh tính, thiếu kiểm tra quyền | Rà mã xác nhận, `RT-01` |
| [F-02](#f-02) | Cao | Backend in LAN thiếu danh sách đích được cấp | Rà mã xác nhận, `DEVICE-02` |
| [F-03](#f-03) | Cao | Role PostgreSQL runtime có đặc quyền superuser | Rà mã và metadata lab xác nhận, `INFRA-DB-ROLE` |
| [F-04](#f-04) | Cao | Tool AI SQL dùng Prisma runtime thay cho role độc lập | Rà mã xác nhận, `AI-03` |
| [F-05](#f-05) | Cao | Đích Web Push chưa giới hạn theo provider | Rà mã xác nhận, `RT-04` |
| [F-06](#f-06) | Trung bình | Nhánh lịch cá nhân Gemini giữ danh sách đồng nghiệp | `AI-02`. Bản sửa đạt 5 ca Vitest với dữ liệu giả và provider stub. |
| [F-07](#f-07) | Trung bình | CSP có ở API nhưng thiếu trên HTML của SPA | Rà mã và HTTPS lab xác nhận, `INFRA-SPA-CSP` |
| [F-08](#f-08) | Trung bình | Mật khẩu người dùng đặt có thể ngắn 6 ký tự | Rà mã xác nhận, `AUTH-008` |
| [F-09](#f-09) | Thấp | Refresh cookie thiếu tiền tố bảo vệ của trình duyệt | Rà mã và HTTPS lab xác nhận, `AUTH-COOKIE-PREFIX` |
| [F-10](#f-10) | Trung bình | Service worker chuyển payload POS cho mọi cửa sổ cùng origin | Rà mã xác nhận, `RT-06` |
| [F-11](#f-11) | Trung bình | AI dùng quyền xem lợi nhuận để hiện tiền két lý thuyết | Rà mã xác nhận, `FIN-AI-BLIND` |
| [F-12](#f-12) | Trung bình | Script backup không ràng buộc quyền tệp tạm và cleanup khi lỗi | Rà cấu hình xác nhận, `INFRA-BACKUP-PERM` |
| [F-13](#f-13) | Trung bình | Log QA đã version hóa chứa token QR trong URL | Rà Git và mã xác nhận, `INFRA-SECRET` |
| [F-14](#f-14) | Cao | Tài khoản nhân viên và quản trị chưa có yếu tố xác thực độc lập | Rà thiết kế và HTTPS lab xác nhận, `AUTH-MFA` |
| [F-15](#f-15) | Trung bình | Đổi mã QR chưa thu hồi membership socket cũ ở server | Rà mã xác nhận, `QR-WS-ROTATION` |
| [F-16](#f-16) | Trung bình | Nhập XLSX chưa giới hạn dữ liệu sau giải nén trong trình duyệt | Rà mã xác nhận, `DATA-02` |
| [F-17](#f-17) | Cao | Quyền quản lý thực đơn vượt phạm vi đối tượng MDM | Rà mã xác nhận, `RBAC-MENU-MDM-SCOPE` |
| [F-18](#f-18) | Thấp | bcrypt bỏ một phần mật khẩu UTF-8 dài | Rà mã xác nhận, `AUTH-BCRYPT-UTF8` |
| [F-19](#f-19) | Trung bình | Ngưng hồ sơ qua HR chưa thu hồi định danh phiên | Rà mã xác nhận, `AUTH-HR-SID` |
| [F-20](#f-20) | Trung bình | API nhạy cảm thiếu Cache-Control: no-store | HTTPS lab xác nhận, `CACHE-SENSITIVE-1` đến `CACHE-SENSITIVE-4` |
| [F-21](#f-21) | Trung bình | Kết nối proxy và PostgreSQL nội bộ thiếu mã hóa transport | `INFRA-DB-TRANSPORT`. Bản sửa đạt 10/10 ca Docker lab. |
| [F-22](#f-22) | Trung bình | GET tạm tính ghi tài khoản nhận tiền và phát sự kiện | `POS-GET-BILL-WRITE`. Bản sửa đạt 12 ca HTTP/PostgreSQL và một ca Playwright mock. |
| [F-23](#f-23) | Trung bình | Bù chênh lệch có thể ghi đè thay đổi đồng thời | Rà mã xác nhận, `FIN-COMPENSATE-LOCK` |
| [F-24](#f-24) | Trung bình | Bù chênh lệch làm lệch tổng mệnh giá của DTO | Rà mã xác nhận, `FIN-COMPENSATE-DENOM` |
| [F-25](#f-25) | Cao | Nhật ký URL bỏ sót token phiên khách mang về | Rà mã xác nhận, `OPS-GUEST-TOKEN-LOG` |
| [F-26](#f-26) | Trung bình | Seed dùng chung mật khẩu bootstrap và ghi đè khi chạy lại | Rà mã xác nhận, `AUTH-SEED-ROLE-PASSWORD` |
| [F-27](#f-27) | Trung bình | Mã QR bàn dùng để cấp quyền nhưng có phần ngẫu nhiên quá ngắn | Rà mã xác nhận, `QR-TABLE-TOKEN-ENTROPY` |
| [F-28](#f-28) | Trung bình | Phiên IAM thiếu thời hạn tối đa tuyệt đối | Rà mã xác nhận, `AUTH-ABSOLUTE-LIFETIME` |
| [F-29](#f-29) | Trung bình | Nguồn IP cho rate limit và audit chưa được ràng buộc qua proxy | Rà mã và cấu hình, `INFRA-PROXY-IP-TRUST` |
| [F-30](#f-30) | Thấp | Trình duyệt lưu danh tính staff và ghi chú QR lâu dài | Rà mã và fixture browser, `DATA-BROWSER-IDENTITY` |
| [F-31](#f-31) | Trung bình | API báo cáo nội bộ thiếu danh tính dịch vụ và quyền theo báo cáo | Rà mã và ca loopback, `OPS-BOT-SERVICE-IDENTITY` |
| [F-32](#f-32) | Trung bình | Tách thanh toán chưa gắn tài khoản nhận với phiếu tạm tính đã phát | `FIN-SPLIT-ACCOUNT-BINDING`. Bản sửa đạt 13 ca PostgreSQL và 2 ca Vitest giao diện. |
| [F-33](#f-33) | Trung bình | Khóa bàn có thể dựa trên snapshot cũ sau chuyển bàn đồng thời | `POS-LOCK-TABLE-SNAPSHOT`. Tám ca PostgreSQL đạt sau sửa. |
| [F-34](#f-34) | Trung bình | Quyền QR sau chuyển bàn phụ thuộc tên hiển thị có thể thay đổi | `QR-TRANSFER-IDENTITY`. Bản sửa đạt 12 ca NestJS, PostgreSQL và Socket.io, cùng 3 ca Playwright mock. |
| [F-35](#f-35) | Trung bình | Danh sách nhân sự trả trường vượt nhu cầu của bảng và Excel | `DATA-STAFF-LIST-MINIMUM`. Bản sửa đạt chín ca HTTP/PostgreSQL và bốn ca trình duyệt. |
| [F-36](#f-36) | Thấp | Thao tác phiên dựa vào cookie chưa kiểm origin ở handler | `AUTH-COOKIE-ORIGIN` |
| [F-37](#f-37) | Thấp | Caddy tự chuyển HTTPS cả API và Socket.io trên listener HTTP | `W9-HTTP-REDIRECT-02/03` |
| [F-38](#f-38) | Thấp | Đường phục vụ ảnh chưa có bước kiểm nội dung độc hại | `DATA-IMAGE-SCAN`. Bản sửa đạt chín ca dùng ClamAV thật và ba ca Vitest API/Web. |
| [F-39](#f-39) | Thấp | API runner mang source test và dependency của builder | Rà Dockerfile, `INFRA-IMAGE-RUNTIME-ONLY` |
| [F-40](#f-40) | Thấp | Nhân viên thiếu chức năng tự xem và thu hồi phiên sau xác thực lại | `AUTH-SELF-SESSION-MANAGEMENT`. Bản sửa đạt sáu ca HTTPS/PostgreSQL/WSS và một ca giao diện Vitest. |
| [F-41](#f-41) | Trung bình | Audit phiên chưa đủ sự kiện và thiếu khóa tương quan | Rà mã, `OPS-AUTH-AUDIT-COVERAGE` |
| [F-42](#f-42) | Trung bình | IAM và QR dùng chung nguồn khóa, thiếu ranh giới audience | Rà mã, `AUTH-KEY-PURPOSE` |
| [F-43](#f-43) | Thấp | Kiểm Origin chỉ có ở tầng namespace Socket.io | Rà mã, `RT-ORIGIN-HANDSHAKE` |
| [F-44](#f-44) | Thấp | Service worker chưa ràng buộc điều hướng và tin nhắn theo nguồn | Rà mã, `PWA-MESSAGE-BOUNDARY` |
| [F-45](#f-45) | Trung bình | Thao tác IAM đặc quyền chưa yêu cầu xác thực gần đây | `AUTH-ADMIN-REAUTH`. Bản sửa đạt 10 ca HTTPS/PostgreSQL/WSS và hai ca giao diện Vitest. |
| [F-46](#f-46) | Thấp | Nhãn bàn chưa được mã hóa theo định dạng log | Rà mã, `OPS-LOG-FIELD-ENCODING` |
| [F-47](#f-47) | Thấp | Query menu QR thiếu xác thực kiểu scalar trước khi xử lý | Rà mã, `QR-QUERY-SCALAR-VALIDATION` |
| [F-48](#f-48) | Trung bình | Job backup có thể báo hoàn tất dù chưa có bản lưu bền vững | Rà mã, `INFRA-BACKUP-DESTINATION-CONFIG` |
| [F-49](#f-49) | Trung bình | Mở két theo quyền checkout chưa gắn với giao dịch | Rà mã, `DEVICE-DRAWER-CHECKOUT-BINDING` |
| [F-50](#f-50) | Cao | SSH công khai chấp nhận root bằng mật khẩu | SSH hợp lệ và cấu hình hiệu lực, `W14-VPS-SSH` |
| [F-51](#f-51) | Trung bình | Thiếu dấu vết build của API image đang chạy trên VPS | Docker và Git metadata, `W14-VPS-IMAGE-PROVENANCE` |

### F-01

**Room POS cấp theo danh tính, thiếu kiểm tra quyền**. Mọi staff đã xác thực tham gia room POS dù REST dùng quyền pos:view. Một số broadcast có ID đơn, trạng thái và tổng tiền, nên dữ liệu bán hàng có thể đến tài khoản ngoài phạm vi. [apps/api-server/src/gateways/pos-socket.gateway.ts:83](../../../apps/api-server/src/gateways/pos-socket.gateway.ts#L83) · [apps/api-server/src/modules/pos/helpers/pos-qr.helper.ts:288](../../../apps/api-server/src/modules/pos/helpers/pos-qr.helper.ts#L288)

- **Phụ trách và hướng sửa.** Backend realtime. Chỉ cấp room POS cho principal có quyền phù hợp hoặc Super Admin. Tách room lịch/lương theo module. Cập nhật membership khi đổi quyền hoặc thu hồi phiên, giảm payload còn trường cần thiết.
- **Tiêu chí kiểm chứng lại.** Tài khoản không pos:view không nhận sự kiện nghiệp vụ. Thu ngân vẫn nhận đúng sự kiện. Hạ quyền trên phiên mở phải ngừng phân phối. Kiểm lại QR và room tài khoản.

### F-02

**Backend in LAN thiếu danh sách đích được cấp**. API dùng địa chỉ, cổng và dữ liệu in do client chọn. Ràng buộc địa chỉ theo dải LAN chưa xác thực đó là thiết bị in của quầy. Với quyền xem đủ điều kiện, phạm vi kết nối từ API rộng hơn mục đích in. [apps/api-server/src/modules/pos/pos.controller.ts:459](../../../apps/api-server/src/modules/pos/pos.controller.ts#L459) · [packages/shared/src/schemas/order.schema.ts:690](../../../packages/shared/src/schemas/order.schema.ts#L690) · [apps/api-server/src/modules/pos/thermal-lan-print.service.ts:77](../../../apps/api-server/src/modules/pos/thermal-lan-print.service.ts#L77)

- **Phụ trách và hướng sửa.** Backend POS và vận hành mạng. Dùng ID máy in do server quản lý, ánh xạ tới đích/cổng cố định, giới hạn egress theo thiết bị và xây lệnh in từ hành động nghiệp vụ. Giữ kiểm soát mở két tách riêng và ghi audit.
- **Tiêu chí kiểm chứng lại.** Transport giả chỉ nhận lệnh tới máy in đã cấu hình. Không phát sinh kết nối với đích ngoài danh sách. In thường, retry và quyền mở két vẫn đúng.

### F-03

**Role PostgreSQL runtime có đặc quyền superuser**. Cấu hình mẫu cấp runtime tài khoản quản trị PostgreSQL. Lab xác nhận role postgres là superuser. Blast radius khi API hoặc credential gặp sự cố bao trùm dữ liệu và quản trị DB. [docker-compose.yml:15](../../../docker-compose.yml#L15) · [.env.production.example:12](../../../.env.production.example#L12) · [apps/api-server/src/common/prisma/prisma.service.ts:10](../../../apps/api-server/src/common/prisma/prisma.service.ts#L10)

- **Phụ trách và hướng sửa.** Hạ tầng PostgreSQL và API. Tách role quản trị/migration khỏi role runtime. Giới hạn runtime theo schema và quyền DML thực sự cần, tách secret, chuyển entrypoint migration sang job riêng và thu hồi quyền cũ sau chuyển đổi.
- **Tiêu chí kiểm chứng lại.** Kiểm tra catalog bắt buộc runtime không superuser/owner và không có DDL, quyền quản trị hoặc quyền ngoài schema. Migration, POS, backup và restore tổng hợp vẫn chạy đúng.

### F-04

**Tool AI SQL dùng Prisma runtime thay cho role độc lập**. Tool chỉ dành cho Super Admin, có transaction chỉ đọc, giới hạn hàng và thời gian. Quyền đọc vẫn do Prisma runtime quyết định, thiếu ràng buộc cấp bảng/cột độc lập. Output có thể vào nhà cung cấp ngoài hệ thống. [apps/api-server/src/modules/ai-assistant/gemini-multipool.service.ts:476](../../../apps/api-server/src/modules/ai-assistant/gemini-multipool.service.ts#L476) · [apps/api-server/src/modules/ai-assistant/rbac-tool-policy.service.ts:95](../../../apps/api-server/src/modules/ai-assistant/rbac-tool-policy.service.ts#L95)

- **Phụ trách và hướng sửa.** AI Assistant và hạ tầng DB. Ưu tiên thay SQL tự do bằng tool truy vấn có tham số. Nếu giữ tool, dùng DSN/role chỉ đọc dành riêng cho view allowlist, bỏ quyền trực tiếp trên bảng nhạy cảm và kiểm tra dữ liệu trước khi trả về provider.
- **Tiêu chí kiểm chứng lại.** Role AI chỉ đọc view được cấp, không đọc bảng nhạy cảm và không ghi. Tool hợp lệ cho Super Admin vẫn chạy. Provider giả chỉ nhận trường cho phép.

### F-05

**Đích Web Push chưa giới hạn theo provider**. Điều kiện HTTPS không ràng buộc endpoint với dịch vụ Web Push đã tin cậy. Giá trị do client cung cấp được lưu và dùng làm đích kết nối máy chủ. Khả năng tiếp cận cụ thể phụ thuộc egress/TLS của deployment. [packages/shared/src/schemas/web-push.schema.ts:26](../../../packages/shared/src/schemas/web-push.schema.ts#L26) · [apps/api-server/src/modules/pos/web-push.service.ts:185](../../../apps/api-server/src/modules/pos/web-push.service.ts#L185) · [apps/api-server/src/modules/pos/web-push.service.ts:487](../../../apps/api-server/src/modules/pos/web-push.service.ts#L487)

- **Phụ trách và hướng sửa.** Backend realtime và vận hành mạng. Kiểm tra provider, scheme, cổng và đích hợp lệ ở lúc đăng ký lẫn lúc gửi. Tắt redirect không kiểm soát, xác minh DNS và áp chính sách egress. Rà lại subscription tồn tại.
- **Tiêu chí kiểm chứng lại.** Provider giả hợp lệ vẫn nhận notification. Các đích ngoài policy không có outbound. Kiểm tra timeout, lỗi provider và subscription cũ.

### F-06

**Nhánh lịch cá nhân Gemini giữ danh sách đồng nghiệp**. Nhánh selfOnly lọc ô theo người hỏi rồi trả nguyên ô kèm nhân viên cùng ca. Trong cùng hệ thống, nhánh local chỉ hiển thị lịch của người hỏi. Phạm vi dữ liệu tool rộng hơn nhãn selfOnly. [apps/api-server/src/modules/ai-assistant/gemini-multipool.service.ts:465](../../../apps/api-server/src/modules/ai-assistant/gemini-multipool.service.ts#L465) · [apps/api-server/src/modules/hr-schedule/schedules.service.ts:78](../../../apps/api-server/src/modules/hr-schedule/schedules.service.ts#L78)

- **Kiểm chứng bản sửa.** Local AI và Gemini cùng lấy ca cá nhân qua service HR. Năm ca `RETEST-F06-*` đạt với fixture, gồm người có quyền xem lịch đội, liên kết đã mất và nhánh cục bộ khi Gemini tắt. [Kết quả](SECURITY-REMEDIATION.md#cách-ly-lịch-cá-nhân-trong-trợ-lý-ai-f-06)
- **Phụ trách và hướng sửa.** AI Assistant và HR. Dùng một phép chiếu lịch cá nhân ở service, lấy giờ/ca và thông tin của principal. Áp dụng ở local và Gemini trước provider, giữ nhánh đầy đủ cho quyền schedules:view.
- **Tiêu chí kiểm chứng lại.** Hai nhân viên synthetic cùng ca. Người chỉ có quyền cá nhân không thấy tên/ID đồng nghiệp trong kết quả tool hoặc stub provider. Người có schedules:view giữ đúng dữ liệu.

### F-07

**Đã xác minh bản sửa trong lab Linux ngày 02/12/2026.** Caddy cấp CSP cho HTML frontend và service worker. Chromium và WebKit xác nhận chính sách vẫn giữ đăng nhập, QR, realtime, âm thanh cục bộ và in qua các đối chứng đã kiểm. [Kết quả](SECURITY-REMEDIATION.md#content-security-policy-của-frontend-f-07)

**CSP có ở API nhưng thiếu trên HTML của SPA**. Caddy phát HTML UI/QR mà không thêm CSP. Thiếu lớp giới hạn nguồn tài nguyên và script tại trình duyệt nếu phát sinh lỗi xử lý nội dung. [Caddyfile:8](../../../Caddyfile#L8) · [Caddyfile:36](../../../Caddyfile#L36) · [apps/api-server/src/common/security/security-headers.middleware.ts:28](../../../apps/api-server/src/common/security/security-headers.middleware.ts#L28) · [apps/web-app/index.html:3](../../../apps/web-app/index.html#L3)

- **Phụ trách và hướng sửa.** Frontend và Caddy. Áp header CSP cho HTML, triển khai report-only để xét phụ thuộc thật trước khi bật enforce. Kiểm riêng policy cho script, kết nối API/WS, ảnh, audio và in.
- **Tiêu chí kiểm chứng lại.** Kiểm header trên trang gốc, QR và route SPA sâu. Xác nhận login, realtime, in và âm thanh trên các trình duyệt hỗ trợ.

### F-08

**Đã xác minh bản sửa trong lab Linux ngày 02/12/2026.** Bốn luồng thiết lập mật khẩu áp cùng giới hạn 15–128 ký tự. API kiểm danh sách cục bộ và mật khẩu dựa theo tên. Tài khoản cũ vẫn đăng nhập theo dữ liệu đã tạo. [Kết quả](SECURITY-REMEDIATION.md#chính-sách-và-định-dạng-băm-mật-khẩu-f-08-và-f-18)

**Mật khẩu người dùng đặt có thể ngắn 6 ký tự**. Ba luồng tạo, reset và đổi cho phép thấp hơn ngưỡng ASVS 5.0 V6.2.1. Quy định seed production dài 16 không bao phủ ba luồng này. Rà thêm luồng tạo, reset và tự đổi thấy thiếu danh sách mật khẩu phổ biến, bị lộ và từ khóa theo ngữ cảnh ứng dụng. [packages/shared/src/schemas/rbac.schema.ts:428](../../../packages/shared/src/schemas/rbac.schema.ts#L428) · [packages/shared/src/schemas/rbac.schema.ts:466](../../../packages/shared/src/schemas/rbac.schema.ts#L466) · [packages/shared/src/schemas/profile.schema.ts:134](../../../packages/shared/src/schemas/profile.schema.ts#L134)

- **Phụ trách và hướng sửa.** IAM và shared schemas. Đặt policy dùng chung cho mật khẩu mới theo ASVS. Kết hợp danh sách mật khẩu phổ biến, từng bị lộ và từ khóa đặc thù cửa hàng. Giữ hợp đồng chuyển tiếp cho tài khoản cũ. Giữ kiểm tra mật khẩu hiện tại tương thích trong giai đoạn đổi mật khẩu cũ.
- **Tiêu chí kiểm chứng lại.** Tạo/reset/đổi từ chối dưới ngưỡng và mật khẩu phổ biến, chấp nhận passphrase dài. Kiểm login/đổi cho tài khoản legacy theo chính sách.

### F-09

**Đã xác minh bản sửa trong lab.** Caddy và hai trình duyệt xác nhận thuộc tính cookie `__Host-refreshToken`, refresh và logout. Phiên chỉ còn cookie cũ cần một lần đăng nhập lại khi chuyển bản. [Bằng chứng](SECURITY-REMEDIATION.md#origin-và-cookie-phiên-pos-f-09-và-f-36)

**Refresh cookie thiếu tiền tố bảo vệ của trình duyệt**. Thuộc tính Secure/HttpOnly/SameSite được đặt đúng production-mode. Cookie cùng host không có tiền tố ASVS yêu cầu. [apps/api-server/src/modules/iam/refresh-cookie.util.ts:6](../../../apps/api-server/src/modules/iam/refresh-cookie.util.ts#L6)

- **Phụ trách và hướng sửa.** IAM và Web. Chuyển sang cookie __Host- với Secure, Path=/, không Domain. Xử lý xóa cookie cũ trong giai đoạn chuyển đổi và giữ SameSite/HttpOnly.
- **Tiêu chí kiểm chứng lại.** Kiểm Set-Cookie trên Caddy, refresh và logout. Cả cookie chuyển tiếp và cookie mới hết hiệu lực sau logout theo contract.

### F-10

**Service worker chuyển payload POS cho mọi cửa sổ cùng origin**. Service worker gởi payload gồm định danh/thông tin bàn cho mọi window client đang mở, kể cả cửa sổ ngoài luồng POS. Rủi ro tập trung vào browser profile dùng chung, tab đã logout hoặc tab khách cùng origin. [apps/web-app/public/sw.js:123](../../../apps/web-app/public/sw.js#L123) · [apps/web-app/public/sw.js:185](../../../apps/web-app/public/sw.js#L185) · [apps/web-app/public/sw.js:204](../../../apps/web-app/public/sw.js#L204)

- **Phụ trách và hướng sửa.** Frontend PWA và realtime. Chỉ gửi tín hiệu tối thiểu tới cửa sổ POS đã đăng ký/ghi nhận phiên. Lấy dữ liệu nghiệp vụ qua API có quyền và xóa đăng ký khi logout/đổi phiên.
- **Tiêu chí kiểm chứng lại.** Hai tab nhiều vai trò cùng browser profile. Chỉ tab có phiên POS hợp lệ nhận dữ liệu cho phép. Tab QR, login và phiên cũ không nhận. Thông báo hợp lệ và tiếng báo vẫn hoạt động.

### F-11

**AI dùng quyền xem lợi nhuận để hiện tiền két lý thuyết**. Preview REST dùng isSuperAdmin để quyết định Blind Mode. Local AI và Gemini dùng thêm dashboard:viewProfit. Tài khoản có quyền xem lợi nhuận và dòng tiền có thể nhận số tiền lý thuyết ở kênh AI dù preview REST che. [apps/api-server/src/modules/ai-assistant/local-ai-engine.service.ts:1270](../../../apps/api-server/src/modules/ai-assistant/local-ai-engine.service.ts#L1270) · [apps/api-server/src/modules/ai-assistant/gemini-multipool.service.ts:395](../../../apps/api-server/src/modules/ai-assistant/gemini-multipool.service.ts#L395) · [apps/api-server/src/modules/cashflow/cashflow.controller.ts:25](../../../apps/api-server/src/modules/cashflow/cashflow.controller.ts#L25)

- **Phụ trách và hướng sửa.** AI Assistant và Cashflow. Đưa quyết định Blind Mode về một policy cấp service nhận principal. Dùng policy ở REST, local AI và Gemini trước khi dữ liệu đi tới UI/provider.
- **Tiêu chí kiểm chứng lại.** Đối chiếu cùng một role AdminView và Super Admin trên REST và AI. AdminView chỉ thấy đầu ca và các trường được cấp ở cả hai. Provider giả không nhận số lý thuyết bị che.

### F-12

**Đã xác minh quyền tệp và dọn lỗi của cả hai luồng sao lưu trong lab ngày 02/12/2026.** [Job theo lịch](SECURITY-REMEDIATION.md#sao-lưu-theo-lịch-f-12-và-f-48) · [Lệnh thủ công](SECURITY-REMEDIATION.md#sao-lưu-thủ-công-qua-telegram)

**Script backup không ràng buộc quyền tệp tạm và cleanup khi lỗi**. File nén chứa toàn bộ dữ liệu được ghi theo tên trong thư mục tạm chung. Script không đặt chế độ file riêng và chỉ dọn khi đi tới bước cuối. Mức ảnh hưởng phụ thuộc umask và tài khoản thực thi jobs trên VPS. [scripts/backup.sh:5](../../../scripts/backup.sh#L5) · [scripts/backup.sh:8](../../../scripts/backup.sh#L8) · [scripts/backup.sh:18](../../../scripts/backup.sh#L18) · [scripts/backup.sh:34](../../../scripts/backup.sh#L34)

- **Phụ trách và hướng sửa.** Vận hành backup. Dùng thư mục tạm riêng và umask hạn chế trước dump. Dọn trên mọi đường thoát, bảo vệ nội dung backup và xác minh log job đã che dữ liệu.
- **Tiêu chí kiểm chứng lại.** File chỉ đọc được bởi principal backup trên máy thử. Khi upload hoặc dump lỗi, không còn file rõ tại thư mục tạm. Restore artifact hợp lệ vẫn qua kiểm tra.

### F-13

**Đã xác minh bản sửa trong lab và đối chiếu giá trị lịch sử trên VPS.** Log QA thô đã được loại khỏi worktree. Mã trong lịch sử không khớp cả 30 mã bàn và mã mang về hiện hành. Các phiên bản lịch sử vẫn chứa bản ghi cũ. [Bằng chứng](SECURITY-REMEDIATION.md#log-qa-và-mã-qr-lịch-sử-f-13)

**Log QA đã version hóa chứa token QR trong URL**. Scan 132 commit cho 23 tín hiệu. Hai dòng log lưu cùng một giá trị token QR trong query menu. Phần còn lại nằm ở fixture hoặc schema. Không xác định token log còn hiệu lực. Redaction hiện tại cũng chưa liệt kê guestSessionToken trong URL. Dòng 130 và 1765 của log stdout QA trong commit gốc. · [apps/api-server/src/common/security/redact.util.ts:1](../../../apps/api-server/src/common/security/redact.util.ts#L1)

- **Phụ trách và hướng sửa.** Bảo trì repo và backend logging. Xác định môi trường của token đã lưu và xoay nếu còn dùng. Bỏ log thô khỏi artifact version hóa. Dùng redaction thống nhất cho query và path QR, áp dụng trước logger, metrics, alert và export QA.
- **Tiêu chí kiểm chứng lại.** Chạy lại secret scan có redaction. Snapshot log và artifact chỉ có route hoặc giá trị đã che. Quy trình xử lý lịch sử phải cân nhắc bản sao repo đã phát hành.

### F-14

**Tài khoản nhân viên và quản trị chưa có yếu tố xác thực độc lập**. Lab nhận phiên thu ngân và Super Admin sau một lần xác minh username/mật khẩu. JWT và cookie được cấp từ cùng lần xác minh, nên không bổ sung yếu tố xác thực. Kiến trúc hiện tại chưa đáp ứng yêu cầu MFA ASVS Level 2 V6.3.3. [apps/api-server/src/modules/iam/iam.controller.ts:46](../../../apps/api-server/src/modules/iam/iam.controller.ts#L46) · [apps/api-server/src/modules/iam/helpers/iam-session.helper.ts:161](../../../apps/api-server/src/modules/iam/helpers/iam-session.helper.ts#L161) · [packages/shared/src/schemas/rbac.schema.ts:428](../../../packages/shared/src/schemas/rbac.schema.ts#L428)

- **Phụ trách và hướng sửa.** IAM và chủ hệ thống. Chọn yếu tố độc lập cho đăng nhập nhân viên, triển khai bắt buộc trước với Super Admin và vai trò được phê duyệt, sau đó mở rộng theo chuẩn nội bộ. Duy trì quy trình khôi phục, audit và thu hồi phiên khi đổi yếu tố.
- **Tiêu chí kiểm chứng lại.** Kiểm chứng server chỉ cấp đầy đủ session sau đủ yếu tố. Kiểm tra phát hành lại token, reset, đăng nhập trên POS, thu hồi và trạng thái offline. Với role chưa đủ yếu tố, route nhạy cảm vẫn bị từ chối.

### F-15

**Đã xác minh bản sửa trong lab ngày 02/12/2026.** [Bản sửa và kiểm chứng lại](SECURITY-REMEDIATION.md#thu-hồi-kết-nối-khi-đổi-mã-qr-bàn-f-15)

**Đổi mã QR chưa thu hồi membership socket cũ ở server**. Mã cũ bị từ chối tại HTTP trong lab, còn server thông báo table:qr_rotated mà chưa thu hồi quyền room của kết nối guest đã xác thực. Kết nối tồn tại có thể tiếp tục nhận sự kiện thuộc đơn đang mở theo room đã cấp. [apps/api-server/src/modules/pos/helpers/pos-tables.helper.ts:333](../../../apps/api-server/src/modules/pos/helpers/pos-tables.helper.ts#L333) · [apps/api-server/src/gateways/pos-socket.gateway.ts:218](../../../apps/api-server/src/gateways/pos-socket.gateway.ts#L218) · [apps/api-server/src/gateways/pos-socket.gateway.ts:322](../../../apps/api-server/src/gateways/pos-socket.gateway.ts#L322)

- **Phụ trách và hướng sửa.** Backend realtime POS. Ràng buộc membership với phiên bản QR hoặc phiên khách. Khi xoay mã, server phát tín hiệu rồi xóa hoặc ngắt đúng các membership đã hết hiệu lực. Kiểm riêng room theo đơn và bàn tránh đá staff.
- **Tiêu chí kiểm chứng lại.** Ca hồi quy kiểm server không phát dữ liệu đơn tới kết nối guest hết hiệu lực sau xoay, guest mới và staff hợp lệ tiếp tục nhận đúng. Giữ 404 cho mã cũ ở HTTP.

### F-16

**Đã xác minh bản sửa ở lớp frontend ngày 02/12/2026.** [Bản sửa và kiểm chứng lại](SECURITY-REMEDIATION.md#giới-hạn-tài-nguyên-khi-nhập-excel-f-16)

**Nhập XLSX chưa giới hạn dữ liệu sau giải nén trong trình duyệt**. Luồng nhập thực đơn gọi parser trên file người dùng chọn. Parser đọc toàn bộ file và gom cả stream giải nén của một mục thành ArrayBuffer trước khi parse XML, chưa thấy giới hạn theo bytes giải nén hoặc số hàng. Rủi ro ở phiên trình duyệt quản trị/quầy đang nhập file. [apps/web-app/src/features/menu/components/menu-management-page.tsx:432](../../../apps/web-app/src/features/menu/components/menu-management-page.tsx#L432) · [apps/web-app/src/lib/excel-export.ts:363](../../../apps/web-app/src/lib/excel-export.ts#L363) · [apps/web-app/src/lib/excel-export.ts:407](../../../apps/web-app/src/lib/excel-export.ts#L407)

- **Phụ trách và hướng sửa.** Frontend thực đơn. Giới hạn kích thước file và tổng bytes giải nén theo stream, số mục ZIP và số hàng trước khi đưa dữ liệu vào màn hình. Hủy tác vụ khi vượt ngưỡng và trả lỗi có thể xử lý, giữ luồng nhập file bình thường.
- **Tiêu chí kiểm chứng lại.** Dùng bộ fixture nhỏ ở dưới và trên ngưỡng cấu hình, mock stream để xác minh dừng đọc đúng lúc. Kiểm file thường và dữ liệu văn bản vẫn nhập/xuất đúng, phiên POS còn hoạt động.

### F-17

**Quyền quản lý thực đơn vượt phạm vi đối tượng MDM.** Tạo trạm hoặc danh mục gắn đúng category. Bốn nhánh sửa và xóa dùng ID chung trong `master_data` mà service không kiểm tra category theo quyền của route. Bảng này cũng chứa dữ liệu điều chỉnh lương và cấu hình cửa hàng. Tài khoản chỉ có quyền quản lý trạm hoặc danh mục có thể tác động tới bản ghi thuộc phân hệ khác và nhận metadata qua phản hồi. Rà mã xác nhận thiếu điều kiện quyền theo đối tượng. Các ca HTTPS của hai vai trò được cấp quyền kiểm tra trên trạm và danh mục hợp lệ. [Quyền route](../../../apps/api-server/src/modules/menu/menu.controller.ts#L134) · [Tải bản ghi để sửa](../../../apps/api-server/src/modules/mdm/mdm.service.ts#L202) · [Tải bản ghi để xóa](../../../apps/api-server/src/modules/mdm/mdm.service.ts#L343) · [Dữ liệu lương](../../../apps/api-server/src/modules/hr-schedule/payroll.service.ts#L488) · [Cấu hình cửa hàng](../../../apps/api-server/src/modules/store-settings/store-settings.service.ts#L47)

- **Phụ trách và hướng sửa.** Backend thực đơn, MDM và HR. Truyền phạm vi category bắt buộc vào lớp service từ route. Ràng buộc thao tác theo ID và category trong truy vấn, trước khi áp validation nghiệp vụ hoặc trả metadata. Giới hạn service MDM công khai bằng danh sách category nghiệp vụ được phép. Dành đường ghi riêng có quyền của phân hệ cho `SYSTEM_CONFIG`. Kiểm cả cập nhật và xóa để đồng bộ quyền, audit và sự kiện.
- **Tiêu chí kiểm chứng lại.** Dùng các hồ sơ tổng hợp cho hai quyền tách riêng và tài khoản có quyền MDM. Tính năng hợp lệ vẫn hoạt động đúng. Kiểm fixture khác category và cấu hình nội bộ trả mã từ chối theo chính sách, không đổi bản ghi, không trả metadata và không phát sự kiện nghiệp vụ.

### F-18

**Đã xác minh bản sửa trong lab Linux ngày 02/12/2026.** Mật khẩu mới băm toàn bộ chuỗi đã chuẩn hóa NFC bằng scrypt. Hash bcrypt cũ xác thực được và đổi sang định dạng mới khi đổi hoặc đặt lại mật khẩu. [Kết quả](SECURITY-REMEDIATION.md#chính-sách-và-định-dạng-băm-mật-khẩu-f-08-và-f-18)

**bcrypt bỏ một phần mật khẩu UTF-8 dài.** Ba luồng tạo, reset và tự đổi chấp nhận chuỗi dài đến 128 theo Zod rồi chuyển thẳng vào bcryptjs. Thư viện chỉ dùng tối đa 72 byte. Với chuỗi Unicode, số ký tự được xử lý có thể ít hơn nhiều so với số ký tự người dùng đã nhập. Người dùng có thể dựa vào phần đuôi để tăng độ khó đoán dù phần đó không tham gia xác thực. [Schema](../../../packages/shared/src/schemas/profile.schema.ts#L133) · [Hash ở luồng đổi mật khẩu](../../../apps/api-server/src/modules/iam/helpers/iam-profile.helper.ts#L256) · [bcryptjs](https://github.com/dcodeIO/bcrypt.js#security-considerations)

- **Phụ trách và hướng sửa.** IAM. Dùng chính sách chung ở cả ba luồng, chuyển sang bộ băm hỗ trợ đầy đủ passphrase Unicode và đánh dấu phiên bản hash để chuyển đổi tương thích. Trong giai đoạn chuyển tiếp, kiểm độ dài UTF-8 trước khi nhận mật khẩu mới trên backend đang dùng bcrypt.
- **Tiêu chí kiểm chứng lại.** Kiểm chuỗi ASCII và Unicode sát ngưỡng. Mật khẩu được hệ thống chấp nhận phải được xác thực đủ ký tự. Kiểm tương thích tài khoản hiện có và quy trình cập nhật mật khẩu.

### F-19

**Đã xác minh bản sửa trong lab ngày 02/12/2026.** [Bản sửa và kiểm chứng lại](SECURITY-REMEDIATION.md#thu-hồi-phiên-khi-ngưng-nhân-sự-f-19)

**Ngưng hồ sơ qua HR chưa thu hồi định danh phiên.** Xóa mềm hoặc ngưng hồ sơ đặt `isActive` của tài khoản thành false. Hai nhánh vẫn giữ `activeSessionId`. Khi hồ sơ được kích hoạt lại, JWT hoặc cookie chưa hết hạn giữ sessionId cũ có thể có hiệu lực trở lại. Rà mã phân biệt nhánh này với thao tác vô hiệu hóa qua quản trị người dùng đã qua ca lab. [Xóa mềm nhân sự](../../../apps/api-server/src/modules/hr-schedule/employees.service.ts#L326) · [Đổi trạng thái nhân sự](../../../apps/api-server/src/modules/hr-schedule/employees.service.ts#L419) · [Kiểm phiên tại REST](../../../apps/api-server/src/common/guards/jwt-auth.guard.ts#L67) · [Kiểm phiên tại refresh](../../../apps/api-server/src/modules/iam/helpers/iam-session.helper.ts#L182)

- **Phụ trách và hướng sửa.** IAM và HR. Dùng cùng cơ chế thu hồi phiên cho mọi thao tác ngưng tài khoản. Xóa định danh phiên và ghi trạng thái thu hồi trong transaction với thay đổi HR. Phát sự kiện realtime đúng tài khoản sau commit. Khi phục hồi, yêu cầu đăng nhập mới.
- **Tiêu chí kiểm chứng lại.** Sau xóa mềm hoặc đổi trạng thái, phiên cũ bị từ chối trên REST, refresh và kết nối socket. Kiểm lại sau khi bật tài khoản. Phiên mới đăng nhập và dùng đúng quyền, phiên của nhân viên khác không đổi.

### F-20

**Đã xác minh bản sửa trong lab ngày 02/12/2026.** [Bản sửa và kiểm chứng lại](SECURITY-REMEDIATION.md#cache-của-phản-hồi-api-f-20)

**API nhạy cảm thiếu `Cache-Control: no-store`.** Qua Caddy, bốn phản hồi mang access token, hồ sơ cá nhân, giá trị lương hoặc tiền hóa đơn đều thiếu `no-store`. Các phản hồi GET mẫu có ETag. Kiểm này xác nhận chính sách HTTP thiếu chỉ dẫn chống lưu. Mức độ lưu trên thiết bị quầy còn phụ thuộc trình duyệt và môi trường. [Caddy upstream API](../../../Caddyfile#L18) · [Endpoint đăng nhập](../../../apps/api-server/src/modules/iam/iam.controller.ts#L46) · [Endpoint hồ sơ](../../../apps/api-server/src/modules/iam/profile.controller.ts#L42)

- **Phụ trách và hướng sửa.** API và reverse proxy. Đặt `Cache-Control: no-store` trên response xác thực và nhóm route có dữ liệu riêng, gồm export và lỗi có thông tin nhạy cảm. Duy trì cache riêng cho static asset công khai theo cấu hình.
- **Tiêu chí kiểm chứng lại.** Qua Caddy, kiểm header của login, refresh, profile, danh sách và export nhạy cảm ở trạng thái thành công/lỗi. Kiểm trở lại trang sau logout trên profile dùng chung và đúng hành vi nạp lại theo quyền.

### F-21

**Bản sửa đã xác minh trên Docker lab.** Caddy và Prisma xác minh danh tính dịch vụ. PostgreSQL từ chối TCP plaintext. Các ca migration, API, WSS, backup và restore đều đạt. VPS chưa chuyển bản. [Bằng chứng kiểm chứng lại](SECURITY-REMEDIATION.md#tls-nội-bộ-giữa-caddy-api-và-postgresql-f-21)

**Kết nối proxy và PostgreSQL nội bộ thiếu mã hóa transport.** Caddy kết thúc TLS ở ingress rồi chuyển HTTP/WebSocket tới NestJS qua bridge. PostgreSQL lab ghi các kết nối TCP runtime từ API đều có `ssl=false`. Chính sách mạng hạn chế phạm vi tiếp cận, song dữ liệu không có lớp bảo vệ transport nếu mạng nội bộ bị quan sát ở môi trường triển khai. [Caddy](../../../Caddyfile#L18) · [Cấu hình PostgreSQL](../../../docker-compose.yml#L5) · [DSN mẫu](../../../.env.production.example#L12)

- **Phụ trách và hướng sửa.** Hạ tầng, DBA và Backend. Mã hóa và xác minh CA/hostname cho hai kết nối nội bộ, hoặc dùng transport tương đương phù hợp kiến trúc. PostgreSQL phải bắt buộc TLS cho role runtime qua TCP. Bảo đảm migration, health check và kết nối sau phục hồi dùng đúng cấu hình tin cậy.
- **Tiêu chí kiểm chứng lại.** Kiểm toàn bộ kết nối runtime từ IP API có ssl=true, client từ chối chứng chỉ sai và ứng dụng không thể hạ xuống plaintext. Xác nhận HTTPS upstream, WSS, migration và restore lab.

### F-22

**Đã xác minh bản sửa trong lab ngày 02/12/2026.** GET và HEAD chỉ đọc. POST phát phiếu, và các lần in lại giữ tài khoản đã gắn. Checkout dùng cùng tài khoản đã xác nhận trên phiếu. [Kết quả kiểm chứng](SECURITY-REMEDIATION.md#tạm-tính-toàn-đơn-chỉ-đọc-khi-xem-f-22)

**GET tạm tính ghi tài khoản nhận tiền và phát sự kiện.** GET và POST dùng cùng helper. Helper lưu tài khoản nhận vào đơn, có thể ghi audit xoay mã và gửi sự kiện in tạm tính. Checkout chuyển khoản ưu tiên tài khoản đã lưu. Khi trình tích hợp chỉ đọc lại tạm tính, thao tác đó vẫn có thể thay lựa chọn người nhận đang dùng cho đối soát hoặc phát thông báo sai thời điểm. [Route GET](../../../apps/api-server/src/modules/pos/pos.controller.ts#L342) · [Ghi tài khoản](../../../apps/api-server/src/modules/pos/helpers/pos-billing.helper.ts#L417) · [Checkout](../../../apps/api-server/src/modules/pos/helpers/pos-billing.helper.ts#L640)

- **Phụ trách và hướng sửa.** Backend POS. Tách tra cứu bất biến và thao tác tạm tính có chủ đích qua POST. Giữ lựa chọn nhận tiền gắn với bản tạm tính đã phát hoặc version có kiểm soát. Rà tích hợp cũ dùng GET trước chuyển đổi.
- **Tiêu chí kiểm chứng lại.** Kiểm GET và HEAD giữ nguyên DB/audit/socket. POST hợp lệ ghi lựa chọn theo quy tắc, phát đúng một sự kiện, và chứng từ checkout đối soát đúng tài khoản đã xác nhận.

### F-23

**Đã xác minh bản sửa trong lab ngày 02/12/2026** cho các thao tác bù và tính lại kết ca từ hóa đơn. [Bản sửa và kiểm chứng lại](SECURITY-REMEDIATION.md#bù-chênh-lệch-và-tính-lại-kết-ca-f-23)

**Bù chênh lệch có thể ghi đè thay đổi đồng thời.** Transaction đọc chênh lệch và ghi chú, tính giá trị mới trong ứng dụng rồi cập nhật theo ID. Không thấy khóa dòng hoặc so phiên bản trước ghi. Nếu hai thao tác cùng đọc một trạng thái, thay đổi đến sau có thể ghi đè số và ghi chú trước. Nhật ký tác nhân có thể ghi cả hai. [Đọc bản ghi](../../../apps/api-server/src/modules/cashflow/cashflow.service.ts#L278) · [Cập nhật](../../../apps/api-server/src/modules/cashflow/cashflow.service.ts#L320)

- **Phụ trách và hướng sửa.** Backend cashflow. Khóa dòng ngay khi đọc để bù hoặc dùng phiên bản cùng điều kiện ghi và trả xung đột rõ. Áp cùng quy tắc khóa cho các đường tính lại kết ca do sửa, hủy chứng từ hoặc phiếu nhập. Ghi audit dựa trên thay đổi đã commit.
- **Tiêu chí kiểm chứng lại.** Hai thay đổi hợp lệ đồng thời đều phải được ghi nối tiếp theo trạng thái mới hoặc một phản hồi xung đột. Đối chiếu số thực đếm, trường ghi chú, audit và lần bù lại.

### F-24

**Đã xác minh bản sửa trong lab ngày 02/12/2026.** [Bản sửa và kiểm chứng lại](SECURITY-REMEDIATION.md#tiền-đếm-gốc-và-khoản-điều-chỉnh-f-24)

**Bù chênh lệch làm lệch tổng mệnh giá của DTO.** Bù thay đổi `actualCountedCash`, `discrepancyAmount` và trạng thái, giữ nguyên `denominationsDetail` từ lần đếm trước. DTO dùng chung yêu cầu tổng mệnh giá bằng `actualCountedCash`. Báo cáo hoặc client xác thực nghiêm có thể nhận số liệu mâu thuẫn hoặc từ chối bản ghi. [Cập nhật bù](../../../apps/api-server/src/modules/cashflow/cashflow.service.ts#L320) · [DTO](../../../packages/shared/src/schemas/cashflow.schema.ts#L113)

- **Phụ trách và hướng sửa.** Backend cashflow và shared schemas. Bảo toàn dữ liệu đếm gốc. Lưu bù chênh lệch như mục điều chỉnh riêng, tính số sau điều chỉnh và trả cả hai rõ ràng. Nếu nghiệp vụ yêu cầu đếm lại, nhận bảng mệnh giá mới và đối chiếu ở backend.
- **Tiêu chí kiểm chứng lại.** Chốt, bù một phần, bù đủ và export cùng đọc DTO hợp lệ. Số tiền và tổng mệnh giá phản ánh đúng ý nghĩa từng trường. Dữ liệu lịch sử còn giải thích và truy vết được.

### F-25

**Nhật ký URL bỏ sót token phiên khách mang về.** Frontend dùng token phiên trong truy vấn menu khi khách quay lại đơn. Interceptor ghi URL sau bộ che, danh sách hiện tại không bao gồm trường token phiên này. Giá trị cấp quyền của khách có thể xuất hiện trong hệ thống gom log. Báo cáo xác nhận đường đi qua code mà không ghi token vào bằng chứng. [Client QR](../../../apps/web-app/src/features/qr-order/api/qr-order.api.ts#L35) · [Tham số menu](../../../apps/api-server/src/modules/menu/menu.controller.ts#L41) · [Redaction](../../../apps/api-server/src/common/security/redact.util.ts#L1) · [Interceptor](../../../apps/api-server/src/common/interceptors/logging.interceptor.ts#L48)

- **Phụ trách và hướng sửa.** Backend QR và vận hành. Chuyển thông tin xác thực khỏi query URL trên luồng phiên. Ghi theo mẫu route và danh sách trường cho phép thay vì ghi cả query. Rà redaction ở API, proxy, giám sát và đối với bản ghi lịch sử. Thu hồi phiên bị lộ nếu xác nhận có token còn hiệu lực.
- **Tiêu chí kiểm chứng lại.** Chạy lại luồng QR mang về, refresh và reconnect bằng dữ liệu tổng hợp. So log ở API, proxy, hệ thống tập trung và lỗi. Không xuất hiện giá trị xác thực. Khách đúng phiên xem được đơn của mình.

### F-26

**Đã xác minh bản sửa trong lab ngày 02/12/2026.** Tách seed mặc định, seed demo và bootstrap Super Admin. Kiểm chứng bằng Prisma CLI, terminal và PostgreSQL với dữ liệu tổng hợp. [Bản sửa và 20 ca kiểm chứng](SECURITY-REMEDIATION.md#seed-và-khởi-tạo-tài-khoản-f-26)

**Seed dùng chung mật khẩu bootstrap và ghi đè khi chạy lại.** Seed ở production yêu cầu secret do người vận hành đặt đủ độ dài. Sau đó dùng một hash chung cho bộ tài khoản vai trò mẫu. Chạy seed lại trên tài khoản mẫu tồn tại có thể khôi phục mật khẩu seed, quyền theo vai trò mẫu và trạng thái hoạt động, kể cả sau khi quán đã cập nhật hiện trạng. Mức ảnh hưởng thực tế phụ thuộc môi trường nào đã chạy seed và khi nào mật khẩu được đổi. [Khởi tạo password](../../../apps/api-server/prisma/seed.ts#L34) · [Upsert tài khoản](../../../apps/api-server/prisma/seed.ts#L160) · [Tài khoản mẫu](../../../apps/api-server/prisma/seed-data.ts#L1009)

- **Phụ trách và hướng sửa.** IAM và vận hành. Giới hạn seed role mẫu trong môi trường thử. Quy trình bootstrap production tạo tài khoản cần thiết qua bí mật duy nhất từng tài khoản hoặc kích hoạt một lần. Chuyển phần seed dữ liệu chuẩn thành idempotent với thông tin xác thực và trạng thái người dùng hiện có.
- **Tiêu chí kiểm chứng lại.** Chạy khởi tạo và chạy lại trong DB tổng hợp. Tài khoản đã đổi mật khẩu, thay quyền hoặc bị vô hiệu hóa giữ nguyên. Bí mật bootstrap có thời hạn và mỗi vai trò chỉ nhận định danh được cấp.

### F-27

**Đã xác minh bản sửa trên lab.** Mã mới có 256 bit ngẫu nhiên và độc lập với tên bàn. Mã cũ cần được thay trên bản triển khai để thu hồi quyền của các thẻ đã in. [Bản sửa và 19 ca kiểm chứng](SECURITY-REMEDIATION.md#mã-qr-và-thay-thẻ-đã-in-f-27)

**Mã QR bàn dùng để cấp quyền nhưng có phần ngẫu nhiên quá ngắn.** Backend sinh slug từ nhãn bàn và nối hậu tố ngắn bằng CSPRNG. REST và Socket.io dùng mã làm một căn cứ để xác định phạm vi bàn. Khi cửa hàng dựa vào độ khó đoán của mã để cách ly bàn, thiết kế này không đạt mức entropy yêu cầu cho token bảo mật. Mức ảnh hưởng thực tế còn phụ thuộc trạng thái bàn và các điều kiện bổ sung như Wi‑Fi/GPS hoặc giới hạn request. [Tạo QR](../../../apps/api-server/src/common/utils/qr-token.util.ts#L17) · [Kiểm quyền khi vào room bàn](../../../apps/api-server/src/gateways/pos-socket.gateway.ts#L302)

- **Phụ trách và hướng sửa.** Backend POS. Tách định danh dễ đọc khỏi token cấp quyền. Sinh token ngẫu nhiên độc lập với nhãn và đủ tối thiểu 128 bit entropy. Chuẩn bị chuyển tiếp cho QR đang in, xác thực phạm vi và thu hồi cả REST lẫn WSS khi đổi token.
- **Tiêu chí kiểm chứng lại.** Kiểm thiết kế bộ sinh và vòng đời token. QR mới dùng được, QR đã thu hồi không còn quyền, phiên bàn hợp lệ và luồng chuyển/gộp/đổi bàn đúng phạm vi.

### F-28

**Đã xác minh bản sửa trong lab.** Phiên nhân viên có mốc không hoạt động và mốc tuyệt đối phía máy chủ. Hết mốc nào trước sẽ yêu cầu xác thực lại. [Bản sửa và 19 ca kiểm chứng](SECURITY-REMEDIATION.md#giới-hạn-thời-gian-phiên-nhân-viên-f-28)

**Phiên IAM thiếu thời hạn tối đa tuyệt đối.** Backend cấp JWT mới cho SID hiện tại nếu refresh JWT còn hợp lệ, tài khoản hoạt động và SID khớp. Điều kiện phát token không kiểm tuổi tuyệt đối của phiên. Tài khoản nhân viên trên máy quầy có thể tiếp tục dùng phiên đang hoạt động qua các kỳ gia hạn nếu chưa đăng xuất hoặc bị thu hồi. Tài liệu hiện nêu TTL của token riêng lẻ. [Kiểm refresh](../../../apps/api-server/src/modules/iam/helpers/iam-session.helper.ts#L181) · [Cấp token mới](../../../apps/api-server/src/modules/iam/helpers/iam-shared.helper.ts#L118) · [Contract IAM](../../bmad/02-RBAC-And-MDM-Matrix.md)

- **Phụ trách và hướng sửa.** IAM và realtime. Chốt giới hạn thời gian không hoạt động và thời gian tối đa theo vai trò, lưu mốc hết hạn phía server. Kiểm cùng chính sách ở refresh, API và Socket.io. Chuyển tiếp có chủ đích với phiên trước bản sửa.
- **Tiêu chí kiểm chứng lại.** Dùng đồng hồ fixture kiểm biên trước, đúng và sau mốc. Phiên hợp lệ gia hạn trong giới hạn. Phiên hết giới hạn phải đăng nhập lại. Cả REST, refresh và WSS thi hành cùng chính sách, kể cả khi đang online.

### F-29

**Đã xác minh bản sửa trên lab.** Caddy chuyển một địa chỉ đã xác định và NestJS dùng địa chỉ đó qua proxy được cấp đúng IP. Kiểm chế độ trực tiếp và edge fixture, audit cùng request ID, giới hạn theo IP, QR và WSS. Ingress CDN và firewall VPS thực tế vẫn thuộc `INFRA-DEPLOY`. [Bản sửa và 17 ca](SECURITY-REMEDIATION.md#nguồn-ip-qua-proxy-f-29)

**Nguồn IP cho rate limit và audit chưa được ràng buộc qua proxy.** Backend đọc metadata IP từ request header theo thứ tự riêng. Caddy trong repo không chuẩn hóa toàn bộ header mà backend tin cậy hoặc xác nhận hop Cloudflare trước khi chuyển tiếp. Rate limit và nhật ký đăng nhập có thể dựa trên giá trị không đại diện cho kết nối gốc. Mức ảnh hưởng thực tế phụ thuộc firewall, CDN và đường kết nối tới VPS. [Caddy](../../../Caddyfile#L18) · [Nguồn IP](../../../apps/api-server/src/common/security/client-info.util.ts#L37) · [Rate limit](../../../apps/api-server/src/common/security/rate-limit.guard.ts#L69)

- **Phụ trách và hướng sửa.** Hạ tầng và Backend. Chốt topology ingress, giới hạn nguồn tới proxy nếu dùng CDN, bỏ header ngoài trust chain ở biên và dùng một nguồn IP đã chuẩn hóa ở API. Áp cùng nguồn cho audit, giới hạn request và QR Security.
- **Tiêu chí kiểm chứng lại.** Dùng fixture proxy được tin và fixture client thường để xác nhận IP đã chuẩn hóa. Kiểm log cùng request ID, cơ chế giới hạn khi nhiều máy dùng chung Wi‑Fi, và tình huống không chạy CDN.

### F-30

**Đã xác minh bản sửa trong lab.** Danh tính và quyền staff chỉ ở bộ nhớ. Giỏ QR giữ món và tuỳ chọn trong bốn giờ, giới hạn ghi chú ở trang đang mở và phục hồi đơn đã gửi từ API. [Bằng chứng](SECURITY-REMEDIATION.md#danh-tính-staff-và-giỏ-qr-trong-trình-duyệt-f-30)

**Trình duyệt lưu danh tính staff và ghi chú QR lâu dài.** Zustand lưu user hiện tại gồm danh tính và quyền vào localStorage. Giỏ QR mang về cũng lưu ghi chú tự do tới khi gửi đơn hoặc người dùng xóa giỏ. Sau đóng đột ngột, dùng chung browser profile hoặc lưu máy quầy để truy cập lại, dữ liệu cá nhân có thể tồn tại lâu hơn phiên cần dùng. Logout chủ động đã dọn dữ liệu staff trên Chromium. [State đăng nhập](../../../apps/web-app/src/stores/auth.store.ts#L62) · [Lưu giỏ QR](../../../apps/web-app/src/features/qr-order/utils/qr-cart-storage.ts#L92)

- **Phụ trách và hướng sửa.** Frontend và bảo mật dữ liệu. Giữ danh tính và quyền trong bộ nhớ, phục hồi từ API xác thực. Giới hạn nội dung giỏ được lưu ngoài phiên, bỏ ghi chú tự do hoặc dùng phạm vi lưu và thời hạn phù hợp. Dọn khóa cũ khi cập nhật ứng dụng và giữ UI preferences.
- **Tiêu chí kiểm chứng lại.** Kiểm logout, kịch bản đóng trình duyệt, đổi người dùng và mở lại giỏ trên browser profile tổng hợp. Kiểm nội dung thực tế trong storage đã giảm theo chính sách.

### F-31

**Đã xác minh bản sửa trên lab Linux ngày 02/12/2026.** Bốn tiến trình báo cáo có danh tính riêng, mỗi tiến trình chạy trong container giới hạn quyền. Ba job chỉ gọi API qua Unix socket. Bot kết nối bằng role đọc theo cột và truy vấn tĩnh đã kiểm. Các tiến trình báo cáo không cần quyền Docker. Kết quả hiện có ở lab và chờ chạy lại trên build triển khai. [Kết quả](SECURITY-REMEDIATION.md#quyền-api-báo-cáo-nội-bộ-f-31)

**API báo cáo nội bộ thiếu danh tính dịch vụ và quyền theo báo cáo.** Sáu endpoint báo cáo chọn principal Super Admin sau khi socket được xác nhận là loopback. Bot gọi từ Docker exec bên trong container API. Kiểm lab xác nhận cách ly Caddy, đồng thời địa chỉ loopback là điều kiện duy nhất cho phép đọc các dữ liệu như lương, lịch và tiền trong API báo cáo. Tiến trình khác cùng môi trường chạy nếu có quyền truy cập loopback sẽ dùng chung phạm vi quyền này. [Principal nội bộ](../../../apps/api-server/src/common/monitoring/internal-biz.controller.ts#L26) · [Client bot](../../../scripts/monitoring/lona_bot/core/internal_api.py#L51)

- **Phụ trách và hướng sửa.** Vận hành bot và Backend. Tách bot khỏi Docker exec để có danh tính riêng. Xác thực dịch vụ và giới hạn scope theo từng nghiệp vụ. Dùng tài khoản không mang quyền Super Admin toàn cục. Giữ endpoint nội bộ ngoài ingress public.
- **Tiêu chí kiểm chứng lại.** Xác nhận caller không có danh tính hoặc scope bị từ chối. Bot hợp lệ nhận trường tối thiểu cho chức năng thiết lập. Ghi audit phân biệt được danh tính và quyền của từng client.

### F-32

**Đã xác minh bản sửa trong lab ngày 02/12/2026.** PostgreSQL giữ tài khoản nhận và số tiền trên từng phiếu tách. Hai thu ngân dùng cùng phiếu chỉ tạo một giao dịch. [Kết quả kiểm chứng](SECURITY-REMEDIATION.md#tài-khoản-nhận-vietqr-khi-tách-đơn-f-32)

**Tách thanh toán chưa gắn tài khoản nhận với phiếu tạm tính đã phát.** Màn POS lưu ID tài khoản của lần tạm tính tách ở state chung của hook, rồi đính kèm khi xác nhận. Backend chấp nhận ID nếu bản ghi tồn tại. Luồng này thiếu liên kết với đúng đơn, tập món, số tiền và lần tạm tính. Khi tạm tính cũ hoặc UI chuyển sang đơn khác, hóa đơn có thể ghi tài khoản khác với tài khoản đã hiện trên phiếu. [State phiếu tạm tính](../../../apps/web-app/src/features/pos-counter/hooks/use-pos-billing-actions.ts#L325) · [Chọn tài khoản khi in](../../../apps/api-server/src/modules/pos/helpers/pos-billing.helper.ts#L550) · [Ghi nhận khi tách thanh toán](../../../apps/api-server/src/modules/pos/helpers/pos-billing.helper.ts#L774)

- **Phụ trách và hướng sửa.** Backend POS và Frontend POS. Server giữ bản ghi hoặc định danh xác nhận cho lần phát phiếu, ràng buộc đơn, các món/số lượng, số tiền và tài khoản. Xóa state tạm khi đổi đơn, đổi tập món hoặc hết hạn. Giữ tài khoản đã xác nhận theo chính sách lịch sử.
- **Tiêu chí kiểm chứng lại.** Đối chiếu tách hợp lệ, đổi tập món sau tạm tính, nhiều cửa sổ, đổi thứ tự tài khoản và tình trạng tài khoản sau khi in. Phiếu, hóa đơn và đối soát khớp cùng quyết định phía server.

### F-33

**Đã xác minh bản sửa trong lab ngày 02/12/2026.** Hai giao dịch kiểm chứng thứ tự khóa và ánh xạ bàn sau khi chuyển. Các thao tác đóng đơn cũng giữ nguyên bàn khi bàn đã trỏ tới đơn khác. [Kết quả](SECURITY-REMEDIATION.md#khóa-bàn-khi-chuyển-bàn-đồng-thời-f-33)

**Khóa bàn có thể dựa trên snapshot cũ sau chuyển bàn đồng thời.** Tách thanh toán và hủy đọc tableId trước khi giữ khóa đơn. Sau khi giữ khóa, code khóa tường minh theo bàn cũ rồi cập nhật bàn theo bản ghi mới mà không đối chiếu hai giá trị. Vì vậy không giữ được bảo đảm phạm vi khóa ở invariant 5. Các race lab đã chạy riêng chưa cho thấy lệch tiền hoặc deadlock. [Tách thanh toán](../../../apps/api-server/src/modules/pos/helpers/pos-billing.helper.ts#L693) · [Hủy đơn](../../../apps/api-server/src/modules/pos/pos.service.ts#L280) · [Chuyển bàn](../../../apps/api-server/src/modules/pos/table-transfer.service.ts#L65)

- **Phụ trách và hướng sửa.** Backend POS. Sau khóa đơn, đọc lại liên kết bàn và khóa đúng tập bàn theo ID tăng dần hoặc từ chối snapshot đã thay đổi. Ràng buộc cập nhật với bàn đang trỏ tới đúng đơn. Rà các caller cùng mẫu lấy snapshot.
- **Tiêu chí kiểm chứng lại.** Dùng hai giao dịch PostgreSQL lab với điểm đồng bộ xác định cho chuyển bàn và tách thanh toán/hủy. Đơn, bàn nguồn, bàn đích, tiền và log khớp một trạng thái hợp lệ.

### F-34

**Đã xác minh bản sửa trong lab ngày 02/12/2026.** Cả ba bề mặt dùng ID bàn và phiên bản mã QR để kiểm quyền chuyển tiếp. Tên trong lịch sử cũ chỉ còn phục vụ hiển thị. [Kết quả kiểm chứng](SECURITY-REMEDIATION.md#quyền-qr-sau-khi-chuyển-bàn-f-34)

**Quyền QR sau chuyển bàn phụ thuộc tên hiển thị có thể thay đổi.** REST menu, ghi gọi thêm và WSS cấp quyền chuyển tiếp khi tên nguồn trong lịch sử trùng tên bàn hiện tại. Nhân viên có quyền quản trị bàn có thể chỉnh tên bàn trống. Khi tên thay đổi hoặc được dùng lại, so khớp tên có thể làm mất quyền của phiên đúng hoặc gắn quyền đơn đang mở vào bàn khác. [Quyền đọc](../../../apps/api-server/src/modules/menu/menu.service.ts#L273) · [Quyền ghi](../../../apps/api-server/src/modules/pos/helpers/pos-qr.helper.ts#L39) · [Quyền WSS](../../../apps/api-server/src/gateways/pos-socket.gateway.ts#L361) · [Chỉnh tên bàn](../../../apps/api-server/src/modules/pos/helpers/pos-tables.helper.ts#L220)

- **Phụ trách và hướng sửa.** Backend POS và Realtime. Dùng ID bàn hoặc hồ sơ chuyển quyền phiên bất biến, giới hạn theo đơn, phiên và thời hạn. Dùng cùng logic ở REST và WSS. Giữ nhãn hiển thị trong audit và xử lý chuyển tiếp thận trọng với lịch sử cũ thiếu ID.
- **Tiêu chí kiểm chứng lại.** Kiểm MOVE, MERGE, SWAP và chuyển mang về với bàn nguồn đổi tên và tên được dùng lại. Phiên hợp lệ giữ quyền trong thời hạn. Phạm vi đọc, gọi thêm và sự kiện cùng kết quả cấp quyền.

### F-35

**Đã xác minh bản sửa trong lab ngày 02/12/2026.** Giới hạn danh sách, hồ sơ chỉ xem, lịch sử và dữ liệu cấp cho Excel. Hồ sơ đầy đủ chỉ tải khi mở bằng tài khoản có quyền xem và sửa nhân sự, hoặc Super Admin. [Kết quả kiểm chứng](SECURITY-REMEDIATION.md#giới-hạn-dữ-liệu-nhân-sự-f-35)

**Danh sách nhân sự trả trường vượt nhu cầu của bảng và Excel.** Route danh sách dùng quyền employees:view rồi trả bản ghi Prisma gồm CCCD, tài khoản ngân hàng và URL hồ sơ. Tệp Excel đã tải trong lab dùng tập cột nhỏ hơn. Danh sách frontend cần thông tin tóm tắt, nên trả thêm các trường nhận dạng làm tăng dữ liệu nhạy cảm đi qua client. Rà mã xác nhận DTO hiện tại. Quyền xem chi tiết cần chính sách riêng của chủ hệ thống. [Quyền danh sách](../../../apps/api-server/src/modules/hr-schedule/employees.controller.ts#L27) · [Truy vấn và kết quả](../../../apps/api-server/src/modules/hr-schedule/employees.service.ts#L50) · [Cột Excel](../../../apps/web-app/src/features/employees/components/employees-page.tsx#L143)

- **Phụ trách và hướng sửa.** Backend HR, Frontend và chủ dữ liệu. Dùng select và DTO tóm tắt theo nhu cầu bảng. Định nghĩa trường và quyền cho chi tiết, giấy tờ và export. Khi xuất, chọn cột ở lớp tin cậy theo policy được chốt.
- **Tiêu chí kiểm chứng lại.** Ca danh sách, chi tiết và xuất cùng danh tính. Kiểm JSON và sheet đã tải có đúng cột. Ca cấp quyền đặc biệt và ca không có quyền được đối chiếu theo danh sách trường.

### F-36

**Đã xác minh bản sửa trong lab.** Login, refresh và logout từ chối origin ngoài danh sách trước khi thay đổi phiên hoặc cookie. Hai trình duyệt xác nhận cả luồng hợp lệ và luồng bị từ chối. [Bằng chứng](SECURITY-REMEDIATION.md#origin-và-cookie-phiên-pos-f-09-và-f-36)

**Thao tác phiên dựa vào cookie chưa kiểm origin ở handler.** Refresh và logout nhận cookie làm căn cứ để thay đổi hoặc kết thúc phiên. Cấu hình SameSite=Strict giảm request khác site. Với một origin khác nhưng cùng site, chính sách cookie không thực hiện phân biệt origin. Handler thiếu tình trạng từ chối riêng theo nguồn hoặc theo CSRF token. Mức ảnh hưởng phụ thuộc topology domain thực tế và các origin cùng site được phép vận hành. [Cookie](../../../apps/api-server/src/modules/iam/refresh-cookie.util.ts#L9) · [Refresh và logout](../../../apps/api-server/src/modules/iam/iam.controller.ts#L59) · [CORS](../../../apps/api-server/src/main.ts#L31)

- **Phụ trách và hướng sửa.** IAM và Hạ tầng. Ràng buộc thao tác trên cookie với origin của POS hoặc CSRF token, xác định contract cho client Bearer và cùng site. Giữ cookie Strict, HttpOnly và Secure.
- **Tiêu chí kiểm chứng lại.** Browser lab kiểm origin hợp lệ, nguồn khác site và khác origin cùng site. Kiểm cả renew, logout, refresh cookie và trạng thái SID sau từ chối.

### F-37

**Đã xác minh bản sửa trong lab.** Caddy từ chối đường dịch vụ HTTP bằng `404` trước bước chuyển tiếp. Trang đăng nhập, QR và POS Touch chuyển sang HTTPS. REST HTTPS và Socket.io qua TLS hoạt động. Khi có CDN, cần đối chiếu chính sách HTTP của CDN theo sơ đồ triển khai. [Bằng chứng](SECURITY-REMEDIATION.md#http-tại-caddy-và-origin-của-socketio-f-37-và-f-43)

**Caddy tự chuyển HTTPS cả API và Socket.io trên listener HTTP.** Caddy trả 308 khi nhận HTTP ở trang login và hai đường dịch vụ API/Socket.io trong lab. Điều này có thể làm client cấu hình sai tiếp tục mà không biết yêu cầu đầu tiên đã được gửi qua HTTP. Lab chỉ map 443 tới loopback. Compose chuẩn của repo có map cả 80 và 443. [Caddy routes](../../../Caddyfile#L18) · [Cổng trong Compose](../../../docker-compose.yml#L63)

- **Phụ trách và hướng sửa.** Hạ tầng. Giữ chuyển HTTPS cho route người dùng cần mở trong browser. Với API và Socket.io, chặn giao thức HTTP ở ingress hoặc tách host HTTPS-only theo cấu hình triển khai.
- **Tiêu chí kiểm chứng lại.** Trang login còn chuyển HTTPS theo yêu cầu. HTTP tới API và Socket.io bị từ chối. REST TLS và Socket.io WSS hợp lệ hoạt động đúng.

### F-38

**Bản sửa đã xác minh trên Docker lab.** Avatar và ảnh cửa hàng đi qua ClamAV trước khi ghi hoặc phục vụ. Ảnh được giải mã và mã hóa lại với giới hạn dung lượng, kích thước và thời gian. Upload bị chặn giữ ảnh cũ. Lỗi bộ quét trả `503` cho ảnh cần kiểm. VPS chưa chuyển bản. [Bằng chứng kiểm chứng lại](SECURITY-REMEDIATION.md#quét-và-chuẩn-hóa-ảnh-f-38)

**Đường phục vụ ảnh chưa có bước kiểm nội dung độc hại.** Avatar và ảnh cấu hình được giới hạn byte, kiểm magic bytes và phục vụ theo MIME phát hiện. Repo lưu nguyên dữ liệu đã decode và chưa có bước kiểm nội dung độc hại. Các ảnh hợp lệ đạt thử nghiệm, kiểm tại đây là thiếu lớp kiểm soát ASVS V5.4.3. [Kiểm ảnh](../../../apps/api-server/src/common/utils/image-binary.util.ts#L36) · [Ghi ảnh](../../../apps/api-server/src/modules/store-settings/store-settings.service.ts#L315)

- **Phụ trách và hướng sửa.** Backend media và Hạ tầng. Kiểm cấu trúc bằng bộ giải mã ảnh có giới hạn, loại metadata không cần thiết, tạo ảnh sạch trước khi phục vụ. Dùng cơ chế quét phù hợp theo mức độ tin cậy của nguồn file.
- **Tiêu chí kiểm chứng lại.** Dùng mẫu chuẩn với PNG/JPEG/WebP, ảnh quá giới hạn và fixture chuyên kiểm trạng thái scan. Ảnh bị từ chối hoặc chờ kiểm chưa được serve. Ảnh đạt vẫn hiển thị đúng.

### F-39

**Đã xác minh bản sửa trong lab.** Runner chỉ đóng gói bản build, Prisma Client và gói production của API. Image bảo trì chứa công cụ migration và seed. SBOM, 27 migration và các luồng REST/WSS đạt kiểm chứng trên Linux arm64. [Bằng chứng](SECURITY-REMEDIATION.md#tách-image-chạy-api-và-image-bảo-trì-f-39)

**API runner mang source test và dependency của builder.** Dockerfile cài toàn bộ workspace ở builder rồi chép node_modules và nguyên cây src của API vào runner sau khi đã có dist. Cây src chứa test và fixture. Điều này tăng số file và phụ thuộc có mặt ở môi trường chạy. Luồng startup hiện cần Prisma CLI và tsx để migrate và nạp ứng dụng theo cấu hình hiện tại. [API Dockerfile](../../../apps/api-server/Dockerfile#L31) · [Startup](../../../apps/api-server/docker-entrypoint.sh)

- **Phụ trách và hướng sửa.** DevOps và Backend. Xác định tập dependency runtime và file migration thực sự cần, bỏ test/fixture và công cụ build thừa. Kiểm riêng Prisma migrate deploy và các import khi chạy từ image tinh gọn.
- **Tiêu chí kiểm chứng lại.** Tạo image mới, kiểm filesystem và SBOM, khởi động từ DB rỗng qua migration rồi chạy ca API và WSS. Xác nhận test/fixture không có trong image chạy.

### F-40

**Bản sửa đã xác minh trên lab.** Trang Hồ sơ cho xem thông tin phiên hiện tại và thu hồi phiên trên mọi tab hoặc thiết bị đang dùng phiên đó. Người dùng xác nhận bằng mật khẩu hiện tại. Tài khoản thuộc chính sách MFA dùng thêm mã TOTP mới. [Bằng chứng kiểm chứng lại](SECURITY-REMEDIATION.md#tự-thu-hồi-phiên-f-40)

**Nhân viên thiếu chức năng tự xem và thu hồi phiên sau xác thực lại.** Staff có thể đăng xuất phiên trên máy đang dùng và đăng nhập đè để thay phiên. API xem lịch sử và thu hồi theo tài khoản chỉ dành cho Super Admin. Staff không có chức năng xem phiên của mình và thu hồi có xác thực lại, nên khó kiểm tra phiên đang mở trên máy quầy khác khi cần xử lý. [API hồ sơ](../../../apps/api-server/src/modules/iam/profile.controller.ts#L34) · [Quản trị phiên](../../../apps/api-server/src/modules/iam/users.controller.ts#L94)

- **Hướng sửa.** IAM và Frontend. Thêm chức năng riêng cho phiên của chính người dùng, hiển thị metadata tối thiểu và yêu cầu xác thực lại khi thu hồi từ xa. Giữ audit và thông báo tới đúng phiên.
- **Kiểm chứng lại.** Staff xem đúng phiên của mình. Thu hồi thất bại khi chưa xác thực lại. Sau thu hồi hợp lệ, JWT, refresh cookie và WSS của phiên cũ không còn dùng được.

### F-41

**Đã xác minh bản sửa trong lab.** Audit ghi phân loại vòng đời phiên, kết quả, lý do và tham chiếu phiên đã băm. Request ID đối soát được ở HTTP, log và PostgreSQL cho cả IAM và thanh toán POS. [Bằng chứng](SECURITY-REMEDIATION.md#audit-vòng-đời-phiên-và-mã-yêu-cầu-f-41)

**Audit phiên chưa đủ sự kiện và thiếu khóa tương quan.** Đăng nhập thành công và một số lần thất bại theo tài khoản có audit. Refresh thành công và lỗi tài khoản không tồn tại không ghi sự kiện IAM phân loại. HTTP log có request ID nhưng audit nghiệp vụ không lưu khóa đó. Khi cần điều tra một phiên hoặc một thao tác thanh toán, việc ghép log theo thời điểm và orderId có thể thiếu chính xác. [Đăng nhập](../../../apps/api-server/src/modules/iam/helpers/iam-session.helper.ts#L41) · [Refresh](../../../apps/api-server/src/modules/iam/helpers/iam-session.helper.ts#L166) · [Audit record](../../../apps/api-server/src/common/audit/audit-log.service.ts#L61)

- **Hướng sửa.** IAM, Backend và Vận hành. Chuẩn hóa sự kiện login, refresh, logout, thu hồi và thay phiên. Lưu outcome, lý do chuẩn hóa và correlation ID cùng định danh an toàn. Giữ token và thông tin xác thực ngoài log.
- **Kiểm chứng lại.** Một bộ ca auth thành công và từ chối có sự kiện đúng loại. Đối soát được trace HTTP với audit nghiệp vụ và SID đã che dữ liệu. Lỗi ghi log có cảnh báo theo chính sách.

### F-42

**Đã xác minh bản sửa trong lab.** Access và refresh kiểm issuer, audience và khóa riêng. Phiên mang về có khóa MAC riêng. Lab đã chạy các lượt đổi issuer, xoay khóa staff, xoay khóa QR và cấu hình dẫn xuất mặc định. [Bằng chứng](SECURITY-REMEDIATION.md#phân-tách-khóa-và-xoay-khóa-phiên-f-42)

**IAM và QR dùng chung nguồn khóa, thiếu ranh giới audience.** Secret cấu hình của IAM cũng được dùng để tính MAC phiên khách mang về. Access và refresh phân biệt bằng loại JWT và SID. Issuer và verifier không lấy audience riêng làm điều kiện. Nếu cùng khóa xuất hiện ở nhiều môi trường, verifier thiếu lớp giới hạn nơi token được sử dụng. Khi cần đổi khóa, hai luồng nghiệp vụ cùng chịu ảnh hưởng. [Cấu hình JWT](../../../apps/api-server/src/common/utils/jwt-module-options.ts#L9) · [MAC phiên QR](../../../apps/api-server/src/common/security/takeaway-qr.util.ts#L23) · [JWT claims](../../../apps/api-server/src/modules/iam/helpers/iam-shared.helper.ts#L104)

- **Hướng sửa.** IAM và Hạ tầng. Phân khóa theo mục đích và môi trường hoặc dẫn xuất riêng theo từng mục đích. Kiểm audience ở mọi verifier IAM. Xác định quy trình chọn khóa hiện hành, xoay khóa, thời hạn chuyển tiếp và thu hồi.
- **Kiểm chứng lại.** Xác nhận khóa và audience tách theo môi trường, đúng token hoạt động và bị từ chối ngoài phạm vi, lần xoay khóa thực hiện đúng thời hạn đã duyệt.

### F-43

**Đã xác minh bản sửa trong lab.** Engine.IO kiểm Origin ở yêu cầu đầu, polling và upgrade. Namespace vẫn xác thực phiên staff hoặc QR. Chromium và WebKit kết nối được từ Origin hợp lệ và từ chối Origin ngoài danh sách. [Bằng chứng](SECURITY-REMEDIATION.md#http-tại-caddy-và-origin-của-socketio-f-37-và-f-43)

**Kiểm Origin chỉ có ở tầng namespace Socket.io.** Gateway kiểm allowlist khi nhận Origin trong middleware xác thực namespace. Repo chưa cấu hình xác minh ở HTTP handshake ban đầu của Engine.IO và chưa định nghĩa khi nào client không có Origin được phép. Lớp token hoặc QR ở namespace vẫn thực thi. Kết luận này dựa trên cấu hình và mã, chưa đo bằng thử nghiệm đối với Origin ngoài phạm vi. [Cấu hình gateway và middleware](../../../apps/api-server/src/gateways/pos-socket.gateway.ts#L58) · [Kiểm Origin](../../../apps/api-server/src/gateways/pos-socket.gateway.ts#L254) · [Caddy Socket.io](../../../Caddyfile#L22)

- **Hướng sửa.** Realtime và Hạ tầng. Thi hành allowlist ngay ở handshake và giữ kiểm tra trong namespace. Chốt chính sách rõ ràng cho các client không gửi Origin.
- **Kiểm chứng lại.** Fixture browser chính thức kết nối được. Client ngoài trust policy bị từ chối trước khi cấp transport. Xác thực JWT/QR và scope nghiệp vụ giữ nguyên chính sách.

### F-44

**Đã xác minh bản sửa trong lab.** Chromium chạy worker thật cùng API kiểm quyền POS. Phiên đủ quyền chỉ đóng tag của đơn được chỉ định. Tab công khai, phiên thiếu quyền và phiên bị thu hồi bị từ chối. Đích click nằm trong hai route POS được duyệt. Giao thông báo qua hệ điều hành và nhà cung cấp vẫn thuộc RT-05. [Bằng chứng](SECURITY-REMEDIATION.md#nguồn-lệnh-và-đích-thông-báo-của-service-worker-f-44)

**Service worker chưa ràng buộc điều hướng và tin nhắn theo nguồn.** Lệnh đóng thông báo kiểm tên lệnh và kiểu của orderId. Luồng click chọn đích theo tiền tố đường dẫn. Chưa có kiểm nguồn cụ thể theo cửa sổ staff/guest hoặc đối chiếu origin trên URL đã chuẩn hóa. Backend hiện tạo đường dẫn cho các thông báo POS theo template nội bộ. Rà mã phát hiện một khoảng thiếu ở ranh giới worker, chưa xác nhận điều hướng ngoài POS trong lab. [Service worker](../../../apps/web-app/public/sw.js#L233) · [Client xử lý message](../../../apps/web-app/src/hooks/use-mobile-order-alerts.ts#L363) · [URL push](../../../apps/api-server/src/modules/pos/web-push.service.ts#L277)

- **Hướng sửa.** Frontend PWA. Xác thực envelope và client nguồn trước khi thay đổi thông báo. Chuẩn hóa URL, xác định origin và danh sách route POS được phép trước khi điều hướng.
- **Kiểm chứng lại.** Kiểm client staff, khách QR, message thiếu trường và đích ngoài phạm vi. Thông báo hợp lệ mở đúng đơn và chỉ client được cấp quyền có thể yêu cầu đóng.

### F-45

**Bản sửa đã xác minh trên lab.** Đổi tên đăng nhập, đổi nhân sự liên kết và đặt lại mật khẩu yêu cầu mã TOTP mới của Super Admin trong chính yêu cầu ghi. Kiểm lại phiên và tiêu thụ mã trong cùng giao dịch. VPS chưa chuyển bản. [Bằng chứng kiểm chứng lại](SECURITY-REMEDIATION.md#xác-thực-lại-cho-thao-tác-quản-trị-f-45)

**Thao tác IAM đặc quyền chưa yêu cầu xác thực gần đây.** Tự đổi mật khẩu yêu cầu mật khẩu hiện hành. Quản trị viên thay tên đăng nhập và đặt lại mật khẩu cho tài khoản khác chỉ qua kiểm JWT và quyền Super Admin. Một phiên đặc quyền đang mở trên máy dùng chung có thể thực hiện thao tác có ảnh hưởng đến quyền kiểm soát tài khoản. [Route người dùng](../../../apps/api-server/src/modules/iam/users.controller.ts#L64) · [Tự đổi mật khẩu](../../../apps/api-server/src/modules/iam/helpers/iam-profile.helper.ts#L244)

- **Hướng sửa.** IAM. Yêu cầu step-up trong thời hạn ngắn khi đổi định danh hoặc reset mật khẩu. Ràng buộc bằng chứng step-up với SID và action, hết hạn sau dùng hoặc hết phiên.
- **Kiểm chứng lại.** Quyền Super Admin đơn lẻ không đủ khi chưa có xác thực gần đây. Sau step-up, thao tác đúng mục tiêu chạy và được audit. Kiểm lại JWT/refresh/WSS của người bị tác động.

### F-46

**Đã xác minh bản sửa trong lab.** Mỗi thao tác chuyển bàn ghi một sự kiện JSON trên một dòng. Request ID liên kết được phản hồi HTTP, stdout và audit PostgreSQL. Kênh thu log thực tế vẫn thuộc các ca vận hành riêng. [Bằng chứng](SECURITY-REMEDIATION.md#qr-menu-và-nhật-ký-chuyển-bàn-f-46-và-f-47)

**Nhãn bàn chưa được mã hóa theo định dạng log.** Nhãn bàn do nhân viên cấu hình được trim và giới hạn chiều dài. Log chuyển bàn nội suy giá trị này trực tiếp. Ký tự điều khiển hợp lệ theo schema có thể làm sai ranh giới dòng trong sink dùng log văn bản. Chưa xác nhận cách xử lý tại hệ thống gom log của VPS. [Schema nhãn](../../../packages/shared/src/schemas/order.schema.ts#L571) · [Log chuyển bàn](../../../apps/api-server/src/modules/pos/table-transfer.service.ts#L429)

- **Hướng sửa.** Backend POS và Vận hành. Ghi nhãn là trường có kiểu trong logger cấu trúc. Khi xuất văn bản, chuẩn hóa ký tự điều khiển trong trường theo định dạng sink. Rà các logger cùng mẫu nội suy.
- **Kiểm chứng lại.** Log processor đọc đúng một sự kiện khi dữ liệu nguồn có nhiều dòng. Nhãn chuẩn, request ID và orderId vẫn đối soát được.

### F-47

**Đã xác minh bản sửa trong lab.** Query nhiều giá trị hoặc sai kiểu trả `422`. Mã QR đơn không hợp lệ vẫn trả `404`. Các luồng GPS, phiên mang về và QR sau chuyển bàn đạt hồi quy. [Bằng chứng](SECURITY-REMEDIATION.md#qr-menu-và-nhật-ký-chuyển-bàn-f-46-và-f-47)

**Query menu QR thiếu xác thực kiểu scalar trước khi xử lý.** Các trường query được khai kiểu chuỗi ở TypeScript. Handler thao tác trực tiếp lên dữ liệu parser HTTP bằng trim và ép số. Chưa có schema để ép đúng shape và phản hồi dự đoán được khi tham số có nhiều giá trị. Rà mã xác nhận đây là thiếu kiểm đầu vào, chưa ghi nhận truy cập sai đơn hay dữ liệu riêng. [Controller QR](../../../apps/api-server/src/modules/menu/menu.controller.ts#L35) · [Bootstrap HTTP](../../../apps/api-server/src/main.ts#L20)

- **Hướng sửa.** Backend QR. Parse một DTO cho toàn query, kiểm scalar, miền tọa độ và ID trước khi chạy QR security hoặc tìm đơn. Từ chối biểu diễn đa giá trị theo mã lỗi hợp đồng.
- **Kiểm chứng lại.** Query đơn hợp lệ giữ đúng menu và phiên. Trường sai hình dạng bị từ chối có kiểm soát. Kiểm thêm vị trí thiếu, giá trị biên và request không có guest context.

### F-48

**Đã xác minh kiểm soát trạng thái trong lab ngày 02/12/2026.** Bằng chứng với bucket và lịch chạy thật vẫn thuộc `INFRA-R2`. [Kết quả](SECURITY-REMEDIATION.md#sao-lưu-theo-lịch-f-12-và-f-48)

**Job backup có thể báo hoàn tất dù chưa có bản lưu bền vững.** Điều kiện bật upload đọc tên bucket tài nguyên và access key, trong khi đích ghi dùng tên bucket backup. Khi điều kiện không thỏa, script tiếp tục dọn bản local rồi báo hoàn tất. Với cấu hình một phần, tín hiệu thành công có thể không phản ánh khả năng khôi phục. Lab đã chạy nhánh cấu hình đầy đủ với stub, khôi phục được chính artifact stub nhận. [Điều kiện upload và cleanup](../../../scripts/backup.sh#L23) · [Cấu hình mẫu](../../../.env.example#L15)

- **Hướng sửa.** Vận hành backup. Đọc một cấu hình đích thống nhất, kiểm đủ cấu hình trước dump và báo thất bại khi thiếu tham số trong môi trường yêu cầu backup. Kiểm chứng lưu bền vững theo chính sách trước khi báo thành công.
- **Kiểm chứng lại.** Môi trường thử phân biệt rõ backup chưa cấu hình, upload thành công và upload lỗi. Cảnh báo phát đúng khi không có artifact bền vững. Restore từ đúng artifact đã upload và đối chiếu lại các chỉ số.

### F-49

**Đã xác minh bản sửa ở lớp ứng dụng trên lab.** Quyền mở két theo hóa đơn có thời hạn và dùng một lần. Backend tách lệnh mở két khỏi in phiếu. Đã kiểm hai máy in TCP giả và RawBT bằng fixture trình khách. Phần cứng, cấu hình RawBT ngoài POS và mạng quầy thật vẫn thuộc `DEVICE-03` và `DEVICE-04`. [Bản sửa và 16 ca](SECURITY-REMEDIATION.md#mở-két-gắn-với-giao-dịch-f-49)

**Mở két theo quyền checkout chưa gắn với giao dịch.** Quy tắc cửa hàng cho phép ngoại lệ mở két tự động khi thanh toán tiền mặt. Tuyến LAN cho phép lệnh két dựa trên quyền checkout cùng quyền in. Backend chưa ràng buộc ngoại lệ đó với giao dịch đã xác nhận, phương thức, máy in được cấp hoặc lần sử dụng. Vì vậy kiểm soát thủ công tại UI không đủ để chứng minh thao tác ở backend chỉ thuộc giao dịch tiền mặt. Kết luận này từ rà mã và tài liệu. Không có quan sát tác động tới két thật. [Quy tắc in và két](../../../.agents/rules/04-frontend-ux-table-and-print.md#L69) · [Kiểm quyền ở controller](../../../apps/api-server/src/modules/pos/pos.controller.ts#L459) · [Hợp đồng request](../../../packages/shared/src/schemas/order.schema.ts#L690)

- **Hướng sửa.** Backend POS và Vận hành thiết bị. Tách lệnh két thủ công khỏi luồng in. Sinh lệnh tự động từ checkout đã ghi nhận CASH hoặc phần tiền mặt của SPLIT, chọn thiết bị phía server và gắn với chứng từ. Dùng một lần, có audit và kết quả khi retry.
- **Kiểm chứng lại.** Người có quyền in/checkout chỉ có tác dụng két ở giao dịch hợp lệ. Thao tác thủ công dùng quyền riêng. Thiết bị giả xác nhận đúng một lệnh ở lần thành công, không mở lặp khi retry, TRANSFER không phát lệnh.

### F-50

**SSH công khai chấp nhận root bằng mật khẩu.** Trên VPS thử, UFW cho phép SSH 22/tcp từ Anywhere. Cấu hình sshd hiệu lực cho phép root và password authentication. Một phiên SSH đã được chủ VPS cấp và đăng nhập thành công. Thông tin xác thực đã được chia sẻ trong chat, vì vậy cần thay ngay. Tài khoản root có quyền thay đổi toàn bộ VPS, ứng dụng, cơ sở dữ liệu và nhật ký.

- **Hướng sửa.** Chủ VPS và DevOps. Dùng console nhà cung cấp để thay mật khẩu đã chia sẻ. Tạo người dùng quản trị riêng dùng SSH key và quyền nâng cấp có kiểm soát. Xác nhận đăng nhập mới trước khi tắt root và password authentication qua SSH. Giới hạn SSH qua VPN hoặc IP quản trị nếu phù hợp topology.
- **Kiểm chứng lại.** Xác minh quyền quản trị vẫn hoạt động qua danh tính được cấp. Cấu hình hiệu lực không cho phép root/password, và ingress bảo toàn 80/443 cho POS. Xem nhật ký đăng nhập gần thời điểm chia sẻ để xử lý nếu có phiên không nhận diện được.

### F-51

**Ứng viên phát hành đã có hồ sơ và qua kiểm tra trong Docker lab.** Đã nạp lại image API `linux/amd64` từ archive, xác nhận digest, nhãn commit và quyền đọc của UID 1000. Diễn tập lab đã xác nhận sao lưu, khôi phục và đăng nhập qua hai image trên cùng schema. VPS vẫn chạy image cũ. Cần gắn hồ sơ với image chạy trên VPS và xác minh phương án quay lui dành cho máy chủ đó. [Bằng chứng F-51](SECURITY-REMEDIATION.md#hồ-sơ-truy-vết-bản-dựng-api-f-51)

**Thiếu dấu vết build của API image đang chạy trên VPS.** Docker cung cấp image ID của container API, nhưng lệnh tra metadata bằng image ID báo không tìm thấy. Caddy và PostgreSQL có RepoDigest. Bốn manifest hash của 472 file từ source API, JavaScript API, Prisma và mã chia sẻ khớp byte với lab build từ 76ea610. Hai container chạy Node.js 20.20.2 và dùng dist/main.js. HTML gốc và 20 tài nguyên JS/CSS khai báo trực tiếp cũng khớp. API GitHub trả 0 Actions runs, 0 check runs và 0 commit statuses cho 76ea610. Lượt rà bổ sung cũng không thấy deployment gắn SHA, release hoặc Actions workflow trong metadata của kho. Hồ sơ CI, SBOM và artifact dùng cho rollback vẫn cần đối chiếu. Các hash đã kiểm xác nhận phần mã chạy và tài nguyên được lấy mẫu.

- **Hướng sửa.** DevOps. Phát hành API bằng artifact có digest và nhãn commit, lưu CI build ID và SBOM cùng manifest triển khai. Giữ phiên bản trước đủ để rollback theo quy trình.
- **Kiểm chứng lại.** Docker và CI cùng nhận diện digest/commit của API đang chạy. Health và các ca trọng yếu chạy lại đúng build, rollback trên VPS thử dùng được artifact trước đã duyệt.

### F-53

**Đã kiểm chứng bản sửa trong lab.** Firefox dọn thông báo đã hiện khi A đăng xuất. B đăng nhập cùng hồ sơ và nhận được thông báo thử qua Mozilla Autopush. Image frontend có bản sửa đã nạp lên VPS và lịch chuyển bản đang chờ 22h31 giờ Việt Nam ngày 03/12/2026. [Kết quả kiểm lại và lịch phát hành](SECURITY-REMEDIATION.md#kiểm-chứng-bản-sửa-f-53)

**Thông báo Web Push đã giao còn lại sau khi đổi tài khoản trên cùng hồ sơ Firefox.** Mozilla Autopush giao thông báo thử cho tài khoản A, gồm tên đăng nhập của A. Sau khi A đăng xuất, PostgreSQL xóa subscription của A và gắn lại cho tài khoản B khi B đăng nhập. Registry Firefox vẫn giữ tag của A. Trên thiết bị dùng chung, thông báo cũ có thể tiết lộ thông tin của phiên trước. Lượt thử đo registry trình duyệt. Mức Trung bình dựa trên phạm vi dữ liệu quan sát được và điều kiện dùng chung thiết bị. [Kết thúc phiên trên web](../../../apps/web-app/src/lib/clear-browser-session.ts#L7) · [Worker hiển thị thông báo](../../../apps/web-app/public/sw.js#L239) · [Sổ ca](SECURITY-LEDGER.csv)

- **Hướng sửa.** Frontend PWA. Dọn thông báo POS đã hiển thị khi kết thúc phiên, kiểm luồng thu hồi và đổi tài khoản trên nhiều tab. Giữ khả năng nhận push của phiên mới và lưu UI preferences.
- **Kiểm chứng lại.** Dùng hai tài khoản giả trên một hồ sơ. Kiểm thông báo đã giao trước đăng xuất, thông báo đang chờ và ca đối chứng chỉ nhận thông báo của B. Đối chiếu registry browser và banner của thiết bị quầy.

## Advisory của chuỗi cung ứng

Lượt ngày 02/12 phát hiện và đã vá `ws` 8.21.3 trong nhánh `socket.io-adapter` và `engine.io-client`. Lockfile và image API mới dùng 8.23.1. Hai ca xác thực và kết nối Socket.io đạt trên lab. Advisory được theo dõi riêng với danh sách phát hiện của ứng dụng. [Kết quả](SECURITY-REMEDIATION.md#phụ-thuộc-websocket) · [Advisory của ws](https://github.com/websockets/ws/security/advisories/GHSA-37g9-w4hg-h9qr)

Các phiên bản dưới đây được xác nhận trong lockfile. Mức bên dưới do nguồn advisory công bố. Chưa có ca tái hiện ảnh hưởng ứng dụng. Kiểm lại phiên bản có thể nâng cùng stack hiện tại trước khi đổi lockfile. [Lockfile](../../../pnpm-lock.yaml)

| Dependency | Mức advisory | Phiên bản hiện tại → mốc vá | Đánh giá áp dụng và hướng xử lý |
|---|---|---|---|
| [esbuild · GHSA-g7r4-m6w7-qqqr](https://github.com/advisories/GHSA-g7r4-m6w7-qqqr) | low | 0.27.7 → >=0.28.1 | Chỉ liên quan điều kiện dev server Windows. Nâng chuỗi esbuild và xác minh công cụ dev. |
| [react-router · GHSA-wrjc-x8rr-h8h6](https://github.com/advisories/GHSA-wrjc-x8rr-h8h6) | moderate | 6.30.6 → >=7.18.0 | Bundle SPA dùng router. Kiểm nguồn dữ liệu điều hướng, nâng router; rà riêng nhánh SSR vì build được kiểm là SPA. |
| [react-router · GHSA-337j-9hxr-rhxg](https://github.com/advisories/GHSA-337j-9hxr-rhxg) | moderate | 6.30.6 → >=7.18.0 | Bundle SPA dùng router. Kiểm nguồn dữ liệu điều hướng, nâng router; rà riêng nhánh SSR vì build được kiểm là SPA. |
| [deepmerge-ts · GHSA-ggr8-5vv4-36mx](https://github.com/advisories/GHSA-ggr8-5vv4-36mx) | high | 7.1.5 → >=8.0.0 | Qua Prisma Config, chủ yếu tooling. Nâng tổ hợp Prisma/dependency tương thích và kiểm lại generate/migrate/seed. |
| [multer · GHSA-q7qp-rjg7-q26m](https://github.com/advisories/GHSA-q7qp-rjg7-q26m) | high | 2.4.0 → >=2.5.0 | Có trong dependency runtime NestJS. Chưa thấy handler multipart/FileInterceptor trong mã API đã rà. Nâng bản vá, chạy lại các ca upload thực tế. |
| [minimatch · GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249) | moderate | 10.2.6 → >=11.0.1 | Chuỗi ESLint/dev. Nâng và chạy lại lint/CI. |
| [effect · GHSA-7589-6fvf-x4pw](https://github.com/advisories/GHSA-7589-6fvf-x4pw) | high | 3.21.0 → >=3.22.1 | Qua Prisma Config. Chưa thấy app dùng trực tiếp Schema.TemplateLiteral. Nâng theo tổ hợp Prisma tương thích. |

### Image lab

Grype 0.122.1 dùng DB cập nhật `2026-11-29T06:20:13Z`. Đếm theo cặp package/advisory trên từng image. Một advisory có thể khớp nhiều package cùng họ. Các dòng IMAGE trong CSV có digest đầy đủ, gói, mốc vá do scanner báo và nguồn đối chiếu. [Grype](https://github.com/anchore/grype/releases/tag/v0.122.1)

| Image | Critical | High | Medium | Low | Tổng |
|---|---:|---:|---:|---:|---:|
| API | 3 | 53 | 39 | 11 | 106 |
| Caddy | 1 | 21 | 17 | 0 | 39 |
| PostgreSQL | 0 | 25 | 12 | 3 | 40 |

- **API runtime.** Node `20.20.2` là binary trong image. Grype gắn Critical cho CVE-2026-111497. Node.js công bố High và liệt kê các nhánh được vá 22/24/26. Cần đối chiếu riêng nhánh 20 và ưu tiên đưa runtime lên nhánh đang được hỗ trợ có bản vá qua một thay đổi có kiểm thử. [Node.js security release](https://nodejs.org/en/blog/vulnerability/october-2026-security-releases#nodejs-brotli-decoder-out-of-bounds-write-permits-remote-code-execution-cve-2026-111497---high)
- **Phụ thuộc tooling.** `tar 6.2.1` được scanner định vị trong npm global của API image. Bản vá advisory là từ `7.5.19`. Ưu tiên bỏ package manager không cần thiết khỏi image chạy hoặc thay image có gói đã vá, sau đó kiểm lại build và entrypoint. [Advisory node-tar](https://github.com/isaacs/node-tar/security/advisories/GHSA-23hp-3jrh-7fpw)
- **Gói hệ điều hành.** `zlib` khớp CVE-2026-4738 trên API và Caddy. Cập nhật base image theo Alpine, pin digest đã quét lại. Kiểm tra phiên bản và điều kiện áp dụng của các match OpenSSL trên cả ba image. [Alpine CVE-2026-4738](https://security.alpinelinux.org/vuln/CVE-2026-4738)

## Truy vết phạm vi

Các bảng liên kết từng nhóm rủi ro với mã ca trong sổ. Kết quả của từng kỹ thuật và bằng chứng được giới hạn theo ca được dẫn.

### OWASP API Security Top 10 2023

[Danh mục rủi ro của OWASP](https://api-security.owasp.org/editions/2023/en/0x11-t10/)

| Mục | Phạm vi repo | Mã ca trong CSV | Kết luận đối chiếu |
|---|---|---|---|
| API1:2023 | Quyền theo đối tượng | `QR-01`, `QR-02`, `RBAC-MENU-MDM-SCOPE` | Có lỗi phạm vi MDM và điểm yếu nhận diện QR sau chuyển bàn. |
| API2:2023 | Xác thực và vòng đời phiên | `AUTH-004`, `AUTH-RT-REVOKE`, `AUTH-MFA`, `AUTH-ABSOLUTE-LIFETIME` | Thu hồi đã chạy trên lab. MFA và thời hạn tối đa thiếu. |
| API3:2023 | Quyền đọc, ghi theo trường | `DATA-01`, `DATA-04`, `DATA-STAFF-LIST-MINIMUM` | Xuất báo cáo và che trường đã có ca. API danh sách nhân sự trả thừa trường. |
| API4:2023 | Giới hạn tài nguyên | `AUTH-010`, `OPS-04`, `DATA-02`, `INFRA-PROXY-IP-TRUST` | Đã có kiểm hồi quy tải nhẹ. Còn thiếu giới hạn giải nén và trust chain nguồn IP. |
| API5:2023 | Quyền gọi chức năng | `INV-08`, `RT-01`, `DEVICE-01`, `DEVICE-DRAWER-CHECKOUT-BINDING` | REST có ma trận vai trò. Room realtime và ngữ cảnh mở két còn vấn đề. |
| API6:2023 | Ràng buộc luồng nghiệp vụ nhạy cảm | `FIN-01`, `FIN-DISCOUNT-RACE`, `POS-DRAFT-REPLAY`, `FIN-SPLIT-ACCOUNT-BINDING` | Các ca giao dịch trùng đã chạy. Tách thanh toán cần ràng buộc tài khoản theo chứng từ. |
| API7:2023 | Giới hạn kết nối do máy chủ khởi tạo | `DEVICE-02`, `RT-04`, `W12-TLS-VERIFY-01` | Rà kiểm soát đích in và Web Push. Nhánh TLS được kiểm trong lab. |
| API8:2023 | Cấu hình bảo mật | `INFRA-SPA-CSP`, `INFRA-DB-ROLE`, `INFRA-DB-TRANSPORT`, `INFRA-DEPLOY` | Có lỗi cấu hình repo và lab. Cần đối chiếu triển khai thật. |
| API9:2023 | Kiểm kê bề mặt và phiên bản API | `INFRA-INTERNAL`, `OPS-INTERNAL-INGRESS`, `INFRA-IMAGE`, `INFRA-DEPLOY` | Kiểm kê route và image lab. Danh mục endpoint/host thực tế phụ thuộc deploy. |
| API10:2023 | Tin cậy dịch vụ và dữ liệu từ tích hợp | `AI-04`, `AI-06`, `DEVICE-FAKE`, `W12-BACKUP-RESTORE` | Timeout, fallback và restore có bằng chứng lab. Policy và hợp đồng tích hợp thật còn thiếu. |

### OWASP WSTG v4.2

[Danh mục các nhóm kiểm WSTG v4.2](https://wstg.owasp.org/v4.2/4-Web_Application_Security_Testing/)

| Mục | Phạm vi repo | Mã ca trong CSV | Kết luận đối chiếu |
|---|---|---|---|
| 4.1 | Kiểm kê bề mặt | `INFRA-INTERNAL`, `PWA-REG`, `INFRA-SECRET` | 134 tổ hợp route/method. Đã rà mã và Git trong phạm vi repo. |
| 4.2 | Cấu hình và triển khai | `INFRA-ROOT`, `INFRA-IMAGE`, `INFRA-DEPLOY` | Có thử HTTPS và image lab. Thiếu perimeter/CI thật. |
| 4.3 | Danh tính và vai trò | `AUTH-LOGIN-adminview`, `AUTH-DISABLE`, `INV-08` | Có ca theo vai trò và tài khoản được vô hiệu hóa. |
| 4.4 | Xác thực | `AUTH-006`, `AUTH-008`, `AUTH-MFA`, `AUTH-ADMIN-REAUTH` | Có kiểm token và mật khẩu. MFA và xác thực gần đây cần sửa. |
| 4.5 | Phân quyền | `INV-08`, `QR-01`, `RT-01`, `DATA-STAFF-LIST-MINIMUM` | Có ma trận chức năng, đối tượng và trường. Các ngoại lệ nêu trong findings. |
| 4.6 | Phiên | `AUTH-COOKIE-BROWSER`, `AUTH-RT-REVOKE`, `AUTH-SHARED-TERM`, `AUTH-ABSOLUTE-LIFETIME` | Có bằng chứng cookie, hai tab và thu hồi WSS. Thời hạn phiên còn hạn chế. |
| 4.7 | Kiểm dữ liệu đầu vào | `DATA-02`, `DATA-AVATAR`, `QR-QUERY-SCALAR-VALIDATION` | Có kiểm dữ liệu sai, kích thước và kiểu. XLSX và query scalar cần chỉnh. |
| 4.8 | Xử lý lỗi | `OPS-04`, `OPS-DB-RECOVERY`, `ASVS-V16.5.1`, `OPS-05` | Có ca lỗi phụ thuộc, envelope và giảm trường trong audit fixture. |
| 4.9 | Mật mã và transport | `INFRA-TLS-PROTOCOL`, `AUTH-KEY-PURPOSE`, `INFRA-DB-TRANSPORT`, `W12-TLS-VERIFY-02` | Có kiểm TLS lab và tách khóa qua rà mã. Thiếu chuỗi chứng chỉ triển khai. |
| 4.10 | Logic nghiệp vụ | `INV-05`, `INV-06`, `FIN-02`, `DEVICE-DRAWER-CHECKOUT-BINDING` | Race, kết ca và tách thanh toán có ca. Quyền thao tác két chưa gắn chứng từ. |
| 4.11 | Bảo mật phía client | `PWA-03`, `PWA-MESSAGE-BOUNDARY`, `DATA-BROWSER-IDENTITY` | Worker có ca thực thi. Nguồn message và phân phối tab cần sửa. |

### Hard invariants của dự án

Lookup từng mã trong sổ CSV để xem môi trường, lớp bằng chứng và trường hợp bị từ chối.

| Mã | Kiểm soát | Kết quả |
|---|---|---|
| `INV-01` | Ranh giới frontend module | Không đạt. Phân tích TypeScript trên 198 file xác nhận 0 import trực tiếp giữa feature ở runtime. Có hai import chéo trong test đặt trong pos-counter và 25 import từ thư mục test tích hợp chung. Hai test pos-counter lệch quy tắc vị trí import. |
| `INV-02` | DINE_IN và TAKEAWAY | Đạt. Hai dạng đơn xuất hiện trong HTTPS lab. Prisma schema và catalog đều có constraint loại đơn; test clock mô phỏng qua mốc +07. |
| `INV-03` | Delta split | Đạt. Tách bếp hai lần không in lặp. POS-09 kiểm sửa và hủy theo trạng thái. Fixture Vitest kiểm combo và phiên chạy song song. |
| `INV-04` | Tạm tính và thanh toán | Đạt. Tạm tính giữ SERVING. Checkout hợp lệ chuyển PAID. CASH, TRANSFER và SPLIT với số phần tiền khớp fixture. |
| `INV-05` | Thứ tự khóa | Không đạt. Các race đã chạy khớp trạng thái sau commit. Rà giao cắt chuyển bàn với tách thanh toán/hủy còn thiếu bảo đảm khóa đúng bàn hiện hành. F-33. |
| `INV-06` | Công thức kết ca | Đạt. HTTPS lab kiểm CASH/TRANSFER/SPLIT, nguồn chi, void và chốt trùng. Fixture clock vẫn dùng cho biên ngày cụ thể. |
| `INV-07` | Chuẩn hoá MDM | Đạt. Hai biến thể Unicode ở cùng category nhận một ID. Kiểm unit thêm chuẩn hóa và conflict. |
| `INV-08` | 401/403 và MDM lookup | Đạt. 401, 403 và ngoại lệ MDM lookup theo 198 ca đọc, 276 ca từ chối ghi và fixture guard. |
| `INV-09` | Dọn auth, giữ tùy chọn | Đạt. Hai tab trên profile dùng chung mất phiên, tài khoản sau tách biệt. UI preference giữ sau logout. Nguồn logout gọi queryClient.clear. |
| `INV-10` | Tiền dạng decimal | Đạt. 23 cột tiền/hạn mức trong PostgreSQL lab đều numeric(12,2), quantity numeric(10,2). Vitest xác nhận Prisma schema. |

## Bằng chứng lab và các khoảng trống

- **Quyền đọc và phiên.** 198 ca gồm 33 route GET có JWT và sáu chủ thể. Khách ẩn danh nhận `401`, role thiếu quyền nhận `403`, role được cấp nhận `200` theo ma trận BMAD. Response logout là `204`, access token cũ nhận `401 AUTH_SESSION_REVOKED`, refresh không còn cookie nhận `401`. Mỗi dòng thực thi có request ID khi response cung cấp.
- **Đơn và tiền.** Tạm tính trả `200` và đơn vẫn `SERVING`. Tách bếp lần đầu có phiếu, lần hai trả `200` với 0 phiếu mới. Hai thu ngân cùng checkout một đơn nhận `201` và `409`, đơn `PAID`, bàn `AVAILABLE`. DB có đúng một audit thanh toán cho orderId. Audit DB tương quan bằng orderId/action vì audit table chưa lưu request ID riêng. Preview thu ngân bật Blind Mode và ẩn tiền lý thuyết. Ca tổng hợp có 6.000 tiền mặt và 9.000 chuyển khoản, chỉ trừ 400 nhập kho từ két. Khoản EXTERNAL 700 không trừ két.
- **Ngữ cảnh HTTP.** Checkout thành công theo contract trả `201`. MDM lookup cần `category`. Browser thực mở menu hai bàn lab nhận `200`. Request Python ban đầu bị bộ lọc User-Agent từ chối với `403`. Các phép kiểm này được ghi đúng phạm vi trong sổ.
- **Proxy và backup.** Xác minh TLS bằng CA lab. Có HSTS, frame denial và nosniff. CORS cấp cho origin lab và không cấp cho origin ngoài danh sách. Caddy trả fallback HTML trên đường metrics khi gọi từ ingress, không trả JSON metrics. Restore thực hiện sang DB lab riêng, đối chiếu số đơn, số PAID, tiền mặt và chuyển khoản. Chưa xác minh quyền bucket, retention hoặc job backup đang chạy.
- **Điều kiện trước nghiệm thu.** Ma trận API có trạng thái cho toàn bộ 808 dòng. Checklist ASVS có 78 Đạt, 94 Không đạt, 75 Không áp dụng, 0 Chưa chạy và 6 Bị chặn. Cần xử lý và kiểm chứng lại các phát hiện mức Cao, rồi hoàn tất bằng chứng phù hợp cho các yêu cầu trọng yếu. Kết quả hiện tại bao gồm ca tranh chấp trên PostgreSQL, kết ca qua mốc +07, thu hồi phiên, hai phiên QR và xuất Excel. Các nhánh áp quyền Socket.io, giao cắt chuyển bàn và tách thanh toán, cùng tối thiểu hóa dữ liệu vẫn có phát hiện trong báo cáo.

### Đối chiếu nghiệm thu

Tổng cộng **53 phát hiện**, gồm 51 ban đầu và F-52, F-53 bổ sung. **50 có bằng chứng xác minh bản sửa hoặc xử lý rủi ro**, **3 còn mở hoặc cần đủ bằng chứng**.

| Mức | Số còn mở | Phát hiện |
|---|---:|---|
| Cao | 2 | F-14, F-50 (ngoại lệ vận hành) |
| Trung bình | 1 | F-51 |
| Thấp | 0 | — |

F-14 và F-50 cần xử lý ngoại lệ vận hành. F-51 cần truy vết đầy đủ trên build triển khai. F-53 đã có kết quả kiểm lại trong Firefox lab với Mozilla Autopush. Việc xác nhận trên thiết bị quầy thuộc RT-05. Các dòng kết quả trước khi sửa được giữ để truy vết.

| Điều kiện từ kế hoạch | Kết quả |
|---|---|
| Kiểm kê bề mặt và truy vết theo vai trò | Đợt gốc có 134 tổ hợp method/route và kết quả cho cả 808 dòng API. Worktree có 140 tổ hợp, gồm sáu route thêm sau khắc phục đã có dòng kiểm chứng. Đủ 253 dòng ASVS Level 1–2 áp dụng hoặc được phân loại và có bằng chứng riêng cho cả 10 invariant dự án. [Kiểm kê bổ sung](SECURITY-REMEDIATION.md#kiểm-kê-route-sau-khắc-phục) |
| Ca trọng yếu trên đúng lớp | Caddy, NestJS, PostgreSQL, Chromium và WSS đã chạy trong lab. In LAN có thiết bị giả. Tích hợp đã thử ở lớp stub được ghi rõ. |
| Kiểm lỗi và tác dụng phụ | Đã ghi trạng thái sau từ chối, tranh chấp checkout, chuyển bàn, lỗi DB/thiết bị, thao tác lặp và thời điểm kết ca. Các phát hiện tĩnh ghi rõ nguồn và tiêu chí thử lại. |
| Sửa và thử lại phát hiện Cao | Đợt gốc ghi chín phát hiện. Sau khắc phục, bảy phát hiện có bằng chứng xác minh bản sửa. F-14 và F-50 còn ngoại lệ vận hành. [Trạng thái khắc phục](SECURITY-REMEDIATION.md#kết-quả-kiểm-chứng-lại) |
| Bằng chứng trên triển khai thực tế | Chưa đạt. 12 dòng Bị chặn ghi bằng chứng thiếu và chủ sở hữu. |

### Điều kiện đóng chín phát hiện mức Cao

Các dòng dưới đây đang mở trên commit `76ea610`. Khi có thay đổi, ghi commit hoặc phiên bản cấu hình, môi trường, case ID, kết quả và bằng chứng của lần chạy lại.

| Phát hiện | Phụ trách | Bằng chứng cần có để đóng |
|---|---|---|
| [F-50](#f-50) · SSH VPS | Chủ VPS và DevOps | Xác nhận đã đổi mật khẩu đã chia sẻ. Tài khoản quản trị dùng khóa đăng nhập và nâng quyền được. Cấu hình hiệu lực tắt đăng nhập SSH bằng root và mật khẩu. HTTPS của POS vẫn hoạt động. |
| [F-25](#f-25) · Token phiên QR trong log | Backend QR và vận hành | Luồng mang về, refresh và reconnect vẫn chạy. Log API, proxy và hệ thống tập trung chỉ giữ định danh an toàn đã duyệt. Kiểm tra thu hồi các phiên nếu xác nhận token từng bị ghi còn hiệu lực. |
| [F-03](#f-03) · Quyền PostgreSQL runtime | Hạ tầng PostgreSQL và API | Catalog của image đã triển khai cho thấy role runtime có đúng quyền nghiệp vụ, không giữ đặc quyền quản trị. Migration dùng role riêng. Đơn, thanh toán và khôi phục lab qua hồi quy. |
| [F-04](#f-04) · Quyền SQL của AI | Backend AI và hạ tầng DB | Kiểm query khai báo hoặc role AI chuyên biệt trên các view được cấp. Stub provider chỉ nhận trường được phép. Có ca đối chứng cho chức năng Super Admin và ca xác nhận không có quyền ghi hoặc đọc ngoài phạm vi. |
| [F-14](#f-14) · Xác thực đa yếu tố | IAM và chủ hệ thống | POS chỉ cấp phiên đầy đủ sau khi đáp ứng chính sách xác thực. Kiểm login quầy, reset, thu hồi, khôi phục và quyền truy cập route nhạy cảm. |
| [F-01](#f-01) · Quyền room POS | Backend realtime | Thu ngân nhận sự kiện đúng quyền. Tài khoản thiếu quyền và kết nối đã hạ quyền không nhận sự kiện POS. Kiểm hồi quy room QR, thông báo cá nhân và reconnect. |
| [F-17](#f-17) · Phạm vi MDM | Backend thực đơn, MDM và HR | Tài khoản có quyền chọn đúng nhóm được phép. Ca sai nhóm bị từ chối và snapshot DB, response, audit, sự kiện xác nhận không có tác dụng phụ. |
| [F-05](#f-05) · Đích gửi Web Push | Backend realtime và vận hành mạng | Provider lab được phép nhận thông báo. Các đích ngoài chính sách không được gọi. Kiểm subscription cũ, timeout, hướng chuyển tiếp và egress trên môi trường đích. |
| [F-02](#f-02) · Đích in LAN | Backend POS và vận hành mạng | Máy in thử được cấp nhận đúng phiếu. Transport ghi 0 kết nối ngoài danh sách. Kiểm in thường, retry, lỗi mạng, quyền mở két và phân đoạn mạng quầy. |

### Bằng chứng cho 12 ca đang bị chặn

| Case ID | Phụ trách | Bằng chứng cần bổ sung |
|---|---|---|
| `RT-05` | Frontend PWA và vận hành thiết bị | Dùng hai tài khoản thử trên thiết bị quầy để kiểm banner và lịch sử thông báo của hệ điều hành trước và sau logout, đổi tài khoản. Mozilla Autopush và registry Firefox desktop đã có bằng chứng. |
| `AI-06` | Chủ hệ thống AI và vận hành | Cấu hình Gemini và Telegram đã che định danh, nhóm trường được duyệt, người nhận và chính sách lưu giữ của provider. |
| `DEVICE-03` | Vận hành thiết bị | Kết quả in trên Android/RawBT, máy in LAN và két thử. Có số phiếu và số lần mở két khi thử lại sau lỗi. |
| `DEVICE-04` | Vận hành mạng | Sơ đồ SSID/VLAN và ACL. Có kết quả xác nhận mạng khách được cách ly khỏi host quầy và thiết bị in. |
| `INFRA-R2` | Vận hành backup | Xác nhận đích lưu ngoài VPS. Nếu dùng R2, cần quyền bucket, lịch job, chính sách retention và kết quả restore dữ liệu thử từ bucket. |
| `INFRA-DEPLOY` | Vận hành VPS | Hồ sơ liên kết commit, job build, digest image API và manifest triển khai. Bổ sung chính sách ingress/egress cho topology sẽ dùng. |
| `ASVS-V4.2.1` | Hạ tầng triển khai | Topology ingress và upstream, phiên bản các thành phần phân tích HTTP cùng báo cáo kiểm chứng phân biên thông điệp đã lọc. |
| `ASVS-V12.3.2` | Hạ tầng và chủ tích hợp | Danh sách TLS client theo từng tích hợp đích, cấu hình CA và xác nhận kiểm chứng chứng chỉ ở runtime. |
| `ASVS-V14.2.4` | Chủ dữ liệu và Hạ tầng | Chính sách phân loại dữ liệu đã duyệt và bằng chứng về mã hóa, kiểm toàn vẹn, retention, quyền đọc và log theo từng cấp. |
| `ASVS-V15.2.1` | Chủ dự án và DevOps | Thời hạn cập nhật theo mức rủi ro và lịch sử vòng đời của các gói và image trong build đang dùng. |
| `ASVS-V16.2.3` | Vận hành giám sát | Danh mục đích log được duyệt, gồm kênh cảnh báo. Đối chiếu với tuyến log và quyền nhận thực tế. |
| `ASVS-V16.4.3` | Vận hành giám sát | Cấu hình hệ thống log tách biệt, quyền của agent gửi và người đọc, cùng một ca chuyển log và truy vết đã che dữ liệu. |

VPS thử đã được kiểm ở lớp SSH, HTTPS và Docker. Cửa hàng đã xác nhận chỉ dùng tiền mặt và VietQR, nên `INFRA-PCI` được xếp Không áp dụng cho phạm vi đó.

### Mẫu đối chiếu kỹ thuật đã che dữ liệu

| Ca | Kỳ vọng / quan sát | Bằng chứng |
|---|---|---|
| `AUTH-001` | `[401, "AUTH_TOKEN_MISSING"]` | 08b1df98-3246-4381-b5dc-33dc471bb079 |
| `AUTH-002` | `200` | 7cb3edec-e16e-4c20-a650-3ba0d8168a22 |
| `AUTH-003` | `204` | 7330d271-dd7c-4d98-a842-4fceb1a8a0ea |
| `AUTH-004` | `[401, "AUTH_SESSION_REVOKED"]` | 635dc2e4-2271-4d02-8ace-e734f76abc6f |
| `AUTH-005` | `401` | b5e6bab1-1022-40c9-9fbe-801b14b4581a |
| `RBAC-001` | `403` | 974e63b4-2570-4947-8efc-03b9b9b767c3 |
| `RBAC-003` | `200` | e2d0e1b0-cd25-4e86-a0e3-78077504b328 |
| `INFRA-HEALTH` | `[200, "connected"]` | 4186bd6b-a0d8-43ec-aef6-e7b1f49bf61d |
| `INFRA-ROOT` | `[200, true, true, true]` | TLS / header / body đã lọc trong lab |
| `INFRA-SPA-CSP` | `false` | TLS / header / body đã lọc trong lab |
| `AUTH-COOKIE-PREFIX` | `false` | TLS / header / body đã lọc trong lab |
| `FIN-PROVISIONAL` | `[200, "SERVING"]` | 65115361-afb5-4dcf-b73f-c71c1c2f7616 |
| `POS-KITCHEN-2` | `[200, true]` | 3a0dd374-c58b-4b0a-8e16-24f6fb5c55c6 |
| `FIN-BLIND` | `[200, true, true]` | 890be410-fc0c-49b5-bc12-42bc9e4bac2c |
| `FIN-01` | `[[201, 409], "PAID", "AVAILABLE"]` | 9dbe45ad-1005-4fac-8579-d862c5c8fe3b, 3cbad102-150e-4eb0-a5b8-3f74ba0a7757 |

**Dấu vết build lab** gồm PostgreSQL `f2f98726820d`, API `f4e20e10f385`, Caddy `83897fa537f4`. Đợt kiểm chứng đầu đã dừng Colima riêng và dọn database/volume. Lượt bổ sung dùng lại image cùng digest và dựng DB tổng hợp mới. Lượt ngày 30/11 chạy lại lab từ image và volume tổng hợp đã lưu, xác minh network nội bộ và cổng loopback trước khi ghi. Báo cáo cập nhật 20:21 ICT. Các hướng sửa ở trên chưa được áp dụng trong đợt này.
