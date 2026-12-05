import { Injectable } from '@nestjs/common';
import { stripVietnamese } from '@fnb/shared';

export interface KnowledgeSection {
  readonly id: string;
  readonly topic: string;
  readonly title: string;
  readonly keywords: readonly string[];
  readonly content: string;
}

const SYSTEM_KB_SECTIONS: readonly KnowledgeSection[] = [
  {
    id: 'system_overview_modules',
    topic: 'overview',
    title: 'Tổng quan 16 Phân hệ Phần mềm Quán Ăn Vặt Tran & Phím tắt',
    keywords: [
      'he thong', 'phan he', 'module', 'tinh nang', 'chuc nang', 'duong dan',
      'phim tat', 'ctrl+k', 'ctrl+j', 'command palette', 'sidebar', 'bao nhieu module',
    ],
    content:
      '• Phần mềm gồm 16 màn hình nghiệp vụ khép kín: Tổng quan Doanh thu, POS Quầy Thu ngân, POS Cảm ứng & Trung tâm điều khiển, Đặt món qua mã QR tại bàn, Thực đơn, Mã giảm giá, Hóa đơn, Nhập kho, Kết ca két tiền, Tài khoản VietQR, Nhân sự, Bảng công, Bảng lương, Danh mục dùng chung, Phân quyền, Cài đặt cửa hàng và Hồ sơ cá nhân.\n' +
      '• Phím tắt nhanh: nhấn Ctrl+K (hoặc Cmd+K trên Mac) để nhảy nhanh tới màn hình được phân quyền; nhấn Ctrl+J (hoặc Cmd+J) để bật/tắt khung Trợ lý AI Lona.',
  },
  {
    id: 'pos_menu_modifiers',
    topic: 'menu',
    title: 'Thực đơn 3 tầng, Cấp cay, Cỡ M/L, Đổi món & Báo hết món',
    keywords: [
      'thuc don', 'menu', '3 tang', 'cap cay', 'size m', 'size l', 'auto check', 'auto bat',
      'doi mon chinh', 'substitution', 'topping', 'bao het mon', 'tam het', 'excel', 'import',
    ],
    content:
      '• Thực đơn phân cấp 3 tầng: Khu vực Bếp (Bếp Nấu, Bếp Chiên, Quầy Pha Chế, Combo và các trạm bếp mở rộng) → Danh mục món → Món ăn & nhóm tùy chọn kèm theo.\n' +
      '• Tùy chọn thông minh: Cấp độ cay 0–7 (bắt buộc chọn 1 mức), Cỡ M/L tự gắn nhãn (M)/(L), tự chọn sẵn đồ ăn kèm (khi bỏ tích hệ thống in rõ "Không ..."), đổi nguyên liệu chính linh hoạt (ví dụ bỏ Tôm tự thay sang Mực), và cho phép chọn số lượng nhiều (>= 2) đối với các nhóm Đồ ăn thêm trong giới hạn tổng số phần của nhóm.\n' +
      '• Nút "Báo hết món 1 chạm" trên màn hình POS Cảm ứng khóa món hoặc topping ngay lập tức trên cả quầy POS lẫn thực đơn quét QR của khách; hỗ trợ nhập/xuất danh sách bằng file Excel.',
  },
  {
    id: 'pos_split_kitchen',
    topic: 'pos',
    title: 'Gửi bếp theo từng lượt mới, Phân rã Combo & Hủy món',
    keywords: [
      'tach bep', 'gui bep', 'tach don', 'combo', 'phan ra', 'bep nau', 'bep chien',
      'pha che', 'in lai bep', 'printed', 'huy mon', 'phieu huy', 'luot goi',
    ],
    content:
      '• Khi bấm nút "Tách đơn / Gửi bếp", hệ thống chỉ lọc các món mới gọi chưa gửi bếp và tự động đánh số Lượt 1, Lượt 2...\n' +
      '• Trên phiếu tách bếp 80mm, các tùy chọn có số lượng là 1 được để trống cột SL cho gọn; tùy chọn có số lượng từ 2 trở lên sẽ hiển thị rõ ở cột SL (x2 khi gọi 1 món, hoặc x2/món khi gọi từ 2 món trở lên).\n' +
      '• Các món Combo được tự động tách về đúng từng khu bếp chế biến thực tế (Bếp Nấu, Bếp Chiên, Quầy Pha Chế...) — tuyệt đối không in chung chữ "Combo" xuống bếp khiến đầu bếp nhầm lẫn.\n' +
      '• Món đã gửi bếp trước đó không bao giờ bị in trùng lại khi khách gọi thêm món mới. Nếu muốn in lại phiếu cũ, thu ngân chủ động bấm nút "In lại phiếu bếp"; khi hủy món đã gửi bếp, hệ thống tự xuất Phiếu báo hủy xuống đúng trạm bếp tương ứng.',
  },
  {
    id: 'pos_takeaway_and_tables',
    topic: 'pos',
    title: 'Đơn Mang về & 4 thao tác Chuyển, Ghép, Đổi bàn, Tách mang về',
    keywords: [
      'mang ve', 'takeaway', 'ban ao', 'chuyen ban', 'gop ban', 'ghep ban',
      'doi ban', 'move', 'merge', 'swap', 'to_takeaway', 'ban trong',
    ],
    content:
      '• Đơn Mang về không gắn với bàn ăn vật lý nào và được cấp số thứ tự riêng tự tăng từ #1 mỗi ngày theo giờ Việt Nam; sơ đồ bàn chỉ hiển thị các bàn phục vụ tại quán.\n' +
      '• Hỗ trợ 4 thao tác linh hoạt trên sơ đồ bàn: Chuyển bàn sang bàn trống, Ghép hai bàn vào cùng một hóa đơn, Đổi chỗ hai bàn đang có khách và Chuyển đơn bàn sang Mang về (được khóa an toàn để tránh trùng dữ liệu khi nhiều thu ngân thao tác cùng lúc).\n' +
      '• Khi ghép đơn Mang về vào bàn hoặc đổi bàn đã in bếp, nhãn [Mang về] trên món cũ được tự động gỡ bỏ, hệ thống in phiếu báo đổi bàn xuống bếp và tự chuyển hướng màn hình quét QR của khách sang bàn mới.',
  },
  {
    id: 'pos_touch_and_drafts',
    topic: 'pos',
    title: 'Màn hình POS Cảm ứng & Giỏ lưu tạm dùng chung',
    keywords: [
      'pos cam ung', 'touch pos', 'ipos', 'hub', '4 tab', 'gio tam', 'luu tam',
      'chua gan ban', 'xoa gio tam',
    ],
    content:
      '• Giao diện POS Cảm ứng được tối ưu cho màn hình chạm với 4 thẻ chuyển nhanh (Tất cả · Phòng bàn · Mang về · Lưu tạm), thanh điều hướng phía dưới và Trung tâm điều khiển nhanh.\n' +
      '• Giỏ Lưu tạm được đồng bộ tức thời giữa tất cả máy POS mà chưa chiếm bàn hay gửi phiếu xuống bếp; khi xác nhận tạo đơn, hệ thống tự áp dụng đơn giá mới nhất. Thao tác xóa giỏ lưu tạm chỉ dành cho tài khoản được cấp quyền.',
  },
  {
    id: 'pos_provisional_checkout',
    topic: 'pos',
    title: 'In Tạm tính kèm VietQR vs Thanh toán 2 bước, Tách hóa đơn & Giảm giá',
    keywords: [
      'tam tinh', 'thanh toan', 'tach thanh toan', 'tach bill', 'split',
      'tien mat', 'chuyen khoan', 'giam gia', 'giam tay', 'voucher', 'khuyen mai',
    ],
    content:
      '• Bấm "In tạm tính" sẽ giữ nguyên đơn ở trạng thái Đang phục vụ và bàn vẫn giữ trạng thái Đang có khách, có thể in kèm mã VietQR động xoay vòng theo hạn mức.\n' +
      '• Bấm "Thanh toán → Xác nhận" (Tiền mặt, Chuyển khoản hoặc Kết hợp cả hai) mới chốt đơn sang Đã thanh toán, giải phóng bàn về Trống và tự động mở ngăn kéo đựng tiền (nếu tài khoản có quyền mở két).\n' +
      '• Hỗ trợ Tách thanh toán một phần món cho khách trả riêng và áp dụng mã khuyến mãi theo phần trăm/số tiền, khung giờ vàng/thứ trong tuần; thao tác giảm giá thủ công yêu cầu quyền giảm giá riêng.',
  },
  {
    id: 'invoices_void_and_pm',
    topic: 'invoices',
    title: 'Quản lý Hóa đơn, Sửa phương thức thanh toán 2 bước & Hủy hóa đơn',
    keywords: [
      'hoa don', 'invoices', 'in lai hoa don', 'sua pttt', 'duyet pttt',
      'phuong thuc thanh toan', 'huy don', 'huy hoa don', 'void', 'ly do huy',
    ],
    content:
      '• Tại màn hình Hóa đơn: dễ dàng lọc theo ngày, trạng thái đơn, hình thức thanh toán, in lại hóa đơn cho khách hoặc xuất file Excel.\n' +
      '• Sửa phương thức thanh toán 2 bước: Thu ngân gửi yêu cầu đổi giữa Tiền mặt và Chuyển khoản → Quản lý bấm duyệt để hệ thống tự động cân đối lại tiền Kết ca và hạn mức VietQR.\n' +
      '• Hủy hóa đơn đã thu tiền yêu cầu tài khoản có quyền hủy hóa đơn và bắt buộc nhập lý do tối thiểu 10 ký tự; hóa đơn đã hủy bị loại hoàn toàn khỏi doanh thu, két tiền mặt và hạn mức QR.',
  },
  {
    id: 'cashflow_settlement',
    topic: 'cashflow',
    title: 'Công thức Kết ca, Kiểm két kín & Nguồn tiền Nhập kho',
    keywords: [
      'ket ca', 'chot ca', 'ket tien', 'expected_cash', 'blind mode', 'menh gia',
      'bu chenh lech', 'nhap kho', 'cash_drawer', 'external', 'dau ca', 'tien le',
    ],
    content:
      '• Công thức tính tiền két cuối ca: Tiền lý thuyết trong két = Tiền lẻ đầu ca + Tổng thu Tiền mặt (từ các đơn Tiền mặt và phần Tiền mặt của đơn Kết hợp đã thanh toán) − Các phiếu nhập kho chi trực tiếp từ két.\n' +
      '• Doanh thu chuyển khoản QR, hóa đơn đã hủy và phiếu nhập kho dùng quỹ ngoài két TUYỆT ĐỐI không cộng hay trừ vào tiền mặt trong két.\n' +
      '• Chế độ kiểm két kín giúp thu ngân đếm thực tế 9 mệnh giá tiền khách quan trước khi xem số chênh lệch; quản lý có thể lập phiếu bù chênh lệch ngay trên màn hình Kết ca.',
  },
  {
    id: 'qr_geofence_and_rotation',
    topic: 'qr',
    title: 'Khách quét QR tại bàn, Khóa Wi-Fi/GPS & Xoay vòng hạn mức VietQR',
    keywords: [
      'qr', 'quang ma qr', 'quet qr', 'khong quet duoc', 'loi qr', 'wifi', 'geofencing', 'gps', 'vi tri',
      'han muc', 'xoay vong', 'vietqr', 'web push', 'giong noi', 'tu huy qua han',
    ],
    content:
      '• Khách quét mã QR tại bàn hoặc quầy để đặt món trực tiếp, đơn báo về quầy POS theo thời gian thực kèm chuông reo, giọng đọc tiếng Việt và thông báo đẩy (nếu thu ngân chưa duyệt quá thời gian quy định đơn sẽ tự động hủy).\n' +
      '• Chống đặt đơn ảo từ xa: Quản trị viên có thể bật kiểm tra địa chỉ mạng Wi-Fi của quán và/hoặc phạm vi định vị GPS quanh quán trong phần Cài đặt.\n' +
      '• Đa tài khoản VietQR: hệ thống tự động xoay vòng theo thứ tự ưu tiên sang tài khoản ngân hàng còn hạn mức Ngày / Tháng / Năm.',
  },
  {
    id: 'printer_hardware',
    topic: 'printer',
    title: 'Máy in nhiệt 80mm, Android iMin RawBT USB, Mạng LAN & Mở két tiền',
    keywords: [
      'may in', 'rawbt', 'imin', 'd3-505', 'itp6', '80mm', 'in nhiet',
      'lan', '9100', 'in bill', 'khong in', 'rj11', 'ket tien', 'mau phieu',
    ],
    content:
      '• Hệ thống hỗ trợ 3 phương thức in nhiệt 80mm linh hoạt tại mục Cài đặt: (1) In qua Trình duyệt, (2) Máy POS Android iMin D3-505 kết nối RawBT qua cáp USB tới máy in iTP6, (3) Máy in mạng nội bộ LAN.\n' +
      '• Cho phép tùy chỉnh cỡ chữ và nội dung cho 5 loại phiếu riêng biệt (Tạm tính, Hóa đơn, Phiếu bếp, Báo hủy món, Đổi bàn) và thử nghiệm In kiểm tra / Bung két tiền mặt trực tiếp trên POS.',
  },
  {
    id: 'hr_schedule_payroll',
    topic: 'hr',
    title: 'Quản lý Nhân sự, Bảng công tuần & Bảng lương',
    keywords: [
      'nhan su', 'nhan vien', 'bang cong', 'lich truc', 'lich lam', 'cham cong',
      'full_shift', 'custom_hours', 'sao chep tuan', 'tinh luong', 'bang luong', 'full_time', 'part_time',
    ],
    content:
      '• Quản lý Nhân sự: lưu trữ hồ sơ nhân viên, chức vụ, chuyên môn bếp/quầy, liên kết 1-1 với tài khoản đăng nhập và hỗ trợ xuất danh sách Excel.\n' +
      '• Bảng công tuần: xếp lịch theo ma trận 7 ngày × các khung ca trực, hỗ trợ chấm Đủ ca hoặc Giờ lẻ thực tế và sao chép nhanh lịch từ tuần trước.\n' +
      '• Bảng lương: tự động tổng hợp công từ Bảng công theo nhân viên Toàn thời gian hoặc Bán thời gian, hỗ trợ nhập thêm phụ cấp, thưởng/phạt và chốt kỳ lương.',
  },
  {
    id: 'mdm_audit_system',
    topic: 'mdm',
    title: 'Danh mục dùng chung chống trùng tên & Nhật ký thao tác',
    keywords: [
      'mdm', 'master data', 'du lieu goc', 'chuan hoa', 'nguyen lieu', 'nha cung cap',
      'don vi tinh', 'nhat ky', 'audit log', 'lich su thao tac',
    ],
    content:
      '• Danh mục dùng chung chuẩn hóa 7 nhóm dữ liệu gốc (Danh mục món, Trạm bếp, Chức vụ, Chuyên môn, Nguyên liệu, Nhà cung cấp, Đơn vị tính): tự động bỏ khoảng trắng thừa, viết hoa chữ cái đầu và chặn trùng tên dù gõ có dấu hay không dấu.\n' +
      '• Hệ thống ghi nhận đầy đủ lịch sử thao tác cho toàn bộ các khu vực nghiệp vụ để Quản trị viên dễ dàng kiểm tra lại khi cần đối soát.',
  },
  {
    id: 'rbac_single_session',
    topic: 'rbac',
    title: 'Phân quyền 14 phân hệ, Đăng nhập một thiết bị & Lưu tùy chọn giao diện',
    keywords: [
      'rbac', 'phan quyen', 'single session', '401', '403', 'dang xuat',
      'bi vang', 'bi da', 'thu hoi phien', 'ip', 'ui_preferences',
    ],
    content:
      '• Màn hình Phân quyền cho phép bật/tắt chi tiết từng quyền cho 14 nhóm chức năng và đồng bộ xuống máy nhân viên ngay lập tức.\n' +
      '• Cơ chế Một phiên đăng nhập duy nhất: mỗi tài khoản chỉ hoạt động trên 1 thiết bị tại cùng thời điểm; khi có máy khác đăng nhập vào hoặc bị quản trị thu hồi phiên, máy cũ sẽ tự động đăng xuất về màn hình đăng nhập để bảo mật.\n' +
      '• Khi đăng xuất chủ động: thông tin phiên và bộ nhớ tạm nghiệp vụ được dọn sạch, nhưng các tùy chọn giao diện cá nhân (nền Sáng/Tối, độ rộng cột, tỷ lệ phóng to/thu nhỏ, thứ tự thanh menu, loa thông báo đơn) vẫn được giữ nguyên.',
  },
  {
    id: 'settings_appearance',
    topic: 'settings',
    title: 'Cài đặt Giao diện, Thương hiệu quán & Tỷ lệ hiển thị 80%–150%',
    keywords: [
      'cai dat', 'settings', 'giao dien', 'theme', 'sang toi', 'dark mode',
      'ty le hien thi', 'display scale', 'phong to', 'logo', 'mau sac', 'menu sidebar',
    ],
    content:
      '• Tại Cài đặt Cửa hàng: chỉnh tên quán, Logo thương hiệu, Logo in trên mã QR, chế độ nền Sáng/Tối mặc định và tỷ lệ phóng to/thu nhỏ màn hình từ 80% đến 150%.\n' +
      '• Có thể đổi tên, ẩn/hiện hoặc kéo thả sắp xếp lại thứ tự menu thanh bên; từng nhân viên vẫn giữ độ rộng cột bảng và công tắc loa thông báo riêng trong Hồ sơ cá nhân.',
  },
  {
    id: 'ai_lona_assistant',
    topic: 'ai',
    title: 'Trợ lý AI Lona (Tự động · Cục bộ 0-token · Gemini AI & Đồng bộ Telegram)',
    keywords: [
      'ai lona', 'lona ai', 'tro ly ai', 'bot', 'gemini', 'ai local', '0 token',
      'dong bo telegram', 'dong bo trang thai', 'ctrl+j', 'gioi han luot', 'quota',
    ],
    content:
      '• Trợ lý AI Lona (phím tắt Ctrl+J) hỗ trợ 3 chế độ chọn ngay trên khung chat: Tự động (ưu tiên Cục bộ 0-token và tự chuyển sang Gemini AI nếu câu trả lời Cục bộ lặp lại quá 2 lần), chỉ Cục bộ 0-token và Gemini AI chuyên sâu.\n' +
      '• Quản trị viên có thể bật/tắt linh hoạt từng nhánh AI và tùy chọn Đồng bộ trạng thái sang Bot Telegram trong phần Cài đặt cửa hàng.\n' +
      '• Mọi số liệu Lona trả lời luôn tuân thủ nghiêm ngặt đúng theo phạm vi quyền hạn của tài khoản đang đăng nhập.',
  },
  {
    id: 'invariants_summary',
    topic: 'architecture',
    title: '10 Nguyên tắc Vận hành Cốt lõi của Hệ thống POS Ăn Vặt Tran',
    keywords: [
      '10 quy tac', 'bat bien', 'nguyen tac van hanh', 'tien te', 'an toan du lieu',
    ],
    content:
      '• 10 nguyên tắc đảm bảo vận hành chuẩn xác: (1) Các phân hệ hoạt động độc lập, không xung đột; (2) Đơn Mang về luôn cấp số thứ tự riêng theo ngày, không dùng bàn ảo; (3) Gửi bếp chỉ in món mới gọi và tự tách Combo về từng khu bếp; (4) Tách biệt rõ In tạm tính với Xác nhận thanh toán; (5) Khóa an toàn chống trùng đơn khi nhiều thu ngân chuyển/ghép bàn đồng thời; (6) Kết ca két tiền mặt không tính chuyển khoản QR, đơn hủy hoặc nhập kho quỹ ngoài; (7) Chống trùng tên danh mục dù có dấu hay không dấu; (8) Mỗi tài khoản chỉ giữ 1 phiên đăng nhập hiệu lực; (9) Luôn giữ lại tùy chọn giao diện cá nhân khi đăng xuất; (10) Tính toán tiền tệ chính xác tuyệt đối, không sai số làm tròn.',
  },
];

const KB_STOP_WORDS = new Set([
  'la', 'gi', 'the', 'nao', 'nhu', 'cach', 'lam', 'sao', 'cho', 'toi', 'minh', 'ban',
  'hoi', 've', 'cua', 'trong', 'co', 'khong', 'duoc', 'nhung', 'cac', 'mot', 'tai', 'vi',
  'de', 'can', 'muon', 'thi', 'roi', 'nay', 'kia', 'do', 'day', 'oi', 'a', 'nhe', 'nha',
  'giup', 'em', 'anh', 'chi', 'sep', 'va', 'hay', 'voi', 'bi', 'bi_gi', 'sao_vay', 'vay',
]);

@Injectable()
export class SystemKbService {
  searchDocs(query: string, topic?: string | null, limit = 2): KnowledgeSection[] {
    const normQuery = stripVietnamese(query);
    const normTopic = topic ? stripVietnamese(topic) : '';
    const tokens = normQuery
      .split(/\s+/)
      .filter((t) => t.length >= 2 && !KB_STOP_WORDS.has(t));
    const paddedQuery = ` ${normQuery} `;

    const scored = SYSTEM_KB_SECTIONS.map((sec) => {
      let score = 0;
      if (normTopic && sec.topic === normTopic) score += 8;
      const hay = stripVietnamese(`${sec.title} ${sec.keywords.join(' ')} ${sec.content}`);
      const normTitle = stripVietnamese(sec.title);
      for (const kw of sec.keywords) {
        const cleanKw = stripVietnamese(kw);
        if (!cleanKw) continue;
        if (paddedQuery.includes(` ${cleanKw} `) || (cleanKw.length >= 4 && normQuery.includes(cleanKw))) {
          score += cleanKw.includes(' ') ? 8 : 4;
        }
      }
      for (const tok of tokens) {
        if (normTitle.includes(tok)) score += 2.5;
        else if (hay.includes(tok)) score += 1;
      }
      return { sec, score };
    })
      .filter((item) => item.score >= 3.5)
      .sort((a, b) => b.score - a.score);

    return scored.slice(0, Math.max(1, limit)).map((s) => s.sec);
  }
}
