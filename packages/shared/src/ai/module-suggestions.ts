import {
  AiModuleContextSchema,
  type AiModuleContext,
  type AiSuggestionCategory,
  type AiSuggestionChip,
} from '../schemas/ai-assistant.schema';
import type { UserPermissions } from '../schemas/rbac.schema';

export interface AiSuggestionPrincipal {
  readonly isSuperAdmin: boolean;
  readonly permissions?: UserPermissions;
  readonly employeeId?: number;
}

export interface ModuleSuggestionSeed {
  readonly id: string;
  readonly label: string;
  readonly prompt: string;
  readonly category: AiSuggestionCategory;
  readonly engineHint: 'local' | 'gemini';
  readonly canAccess: (p: AiSuggestionPrincipal) => boolean;
}

export const AI_MODULE_LABELS: Readonly<Record<AiModuleContext, string>> = {
  general: 'Toàn hệ thống',
  dashboard: 'Tổng quan',
  pos: 'Quầy POS',
  touch_hub: 'Trung tâm POS',
  invoices: 'Hóa đơn',
  inventory: 'Nhập kho',
  cashflow: 'Sổ quỹ & Kết ca',
  payment_qr: 'Tài khoản VietQR',
  discounts: 'Mã giảm giá',
  menu: 'Thực đơn',
  employees: 'Nhân sự',
  schedules: 'Bảng công',
  payroll: 'Bảng lương',
  mdm: 'Danh mục gốc',
  rbac: 'Phân quyền RBAC',
  settings: 'Cài đặt quán',
  printer: 'Máy in & Mẫu phiếu',
  profile: 'Hồ sơ cá nhân',
};

export function parseAiModuleContext(raw?: string | null): AiModuleContext {
  const parsed = AiModuleContextSchema.safeParse(raw?.trim());
  return parsed.success ? parsed.data : 'general';
}

export function resolveAiModuleFromPath(pathname: string): AiModuleContext {
  const clean = pathname.split('?')[0]?.split('#')[0]?.replace(/\/+$/, '') || '/';
  if (clean === '/dashboard' || clean === '/pos/touch/dashboard') return 'dashboard';
  if (clean === '/pos/touch/hub') return 'touch_hub';
  if (clean === '/pos/touch/printer' || clean === '/pos/printer') return 'printer';
  if (clean === '/pos/touch/stock-status') return 'menu';
  if (clean === '/pos' || clean === '/pos/touch') return 'pos';
  if (clean === '/invoices' || clean === '/pos/touch/invoices') return 'invoices';
  if (clean === '/inventory' || clean === '/pos/touch/inventory') return 'inventory';
  if (clean === '/cashflow' || clean === '/pos/touch/cashflow') return 'cashflow';
  if (clean === '/payment-qr' || clean === '/pos/touch/payment-qr') return 'payment_qr';
  if (clean === '/discounts' || clean === '/pos/touch/discounts') return 'discounts';
  if (clean === '/menu' || clean === '/pos/touch/menu') return 'menu';
  if (clean === '/employees') return 'employees';
  if (clean === '/schedules') return 'schedules';
  if (clean === '/payroll') return 'payroll';
  if (clean === '/master-data') return 'mdm';
  if (clean === '/rbac') return 'rbac';
  if (clean === '/settings' || clean === '/pos/touch/settings') return 'settings';
  if (clean === '/profile' || clean === '/pos/touch/profile') return 'profile';
  return 'general';
}

export function getAiModuleLabel(module: AiModuleContext): string {
  return AI_MODULE_LABELS[module] ?? AI_MODULE_LABELS.general;
}

const hasAnyDashboard = (p: AiSuggestionPrincipal) =>
  p.isSuperAdmin || Boolean(p.permissions?.dashboard?.view);
const hasProfit = (p: AiSuggestionPrincipal) =>
  p.isSuperAdmin || Boolean(p.permissions?.dashboard?.view && p.permissions?.dashboard?.viewProfit);
const hasInvoices = (p: AiSuggestionPrincipal) =>
  p.isSuperAdmin || Boolean(p.permissions?.invoices?.view);
const hasPosOrInvoices = (p: AiSuggestionPrincipal) =>
  p.isSuperAdmin || Boolean(p.permissions?.pos?.view || p.permissions?.invoices?.view);
const hasMenuRead = (p: AiSuggestionPrincipal) =>
  p.isSuperAdmin ||
  Boolean(p.permissions?.menu?.view || p.permissions?.pos?.view || p.permissions?.dashboard?.view);
const hasKitchen = (p: AiSuggestionPrincipal) =>
  p.isSuperAdmin || Boolean(p.permissions?.pos?.view || p.permissions?.dashboard?.view);
const hasCashflow = (p: AiSuggestionPrincipal) =>
  p.isSuperAdmin || Boolean(p.permissions?.cashflow?.view);
const hasPaymentQr = (p: AiSuggestionPrincipal) =>
  p.isSuperAdmin || Boolean(p.permissions?.paymentQr?.view);
const hasInventory = (p: AiSuggestionPrincipal) =>
  p.isSuperAdmin || Boolean(p.permissions?.inventory?.view);
const hasDiscounts = (p: AiSuggestionPrincipal) =>
  p.isSuperAdmin || Boolean(p.permissions?.discounts?.view);
const hasEmployees = (p: AiSuggestionPrincipal) =>
  p.isSuperAdmin || Boolean(p.permissions?.employees?.view);
const hasSchedule = (p: AiSuggestionPrincipal) =>
  p.isSuperAdmin || Boolean(p.permissions?.schedules?.view) || (p.employeeId ?? 0) > 0;
const hasPayroll = (p: AiSuggestionPrincipal) =>
  p.isSuperAdmin || Boolean(p.permissions?.payroll?.view);
const hasRbac = (p: AiSuggestionPrincipal) =>
  p.isSuperAdmin || Boolean(p.permissions?.rbac?.view);
const alwaysAllowed = () => true;

const CHIP_LIVE_TABLES: ModuleSuggestionSeed = {
  id: 'live-tables',
  label: 'Bàn đang phục vụ',
  prompt: 'Hiện tại có bao nhiêu bàn đang phục vụ?',
  category: 'ops',
  engineHint: 'local',
  canAccess: hasPosOrInvoices,
};

const CHIP_UNPAID_ORDERS: ModuleSuggestionSeed = {
  id: 'unpaid-orders',
  label: 'Đơn chưa thanh toán',
  prompt: 'Danh sách đơn chưa thanh toán hôm nay',
  category: 'ops',
  engineHint: 'local',
  canAccess: hasInvoices,
};

const CHIP_KITCHEN_STATIONS: ModuleSuggestionSeed = {
  id: 'kitchen-stations',
  label: 'Sản lượng trạm bếp',
  prompt: 'Tình hình các trạm bếp hôm nay',
  category: 'ops',
  engineHint: 'local',
  canAccess: hasKitchen,
};

const CHIP_RECENT_TAKEAWAY: ModuleSuggestionSeed = {
  id: 'recent-takeaway',
  label: 'Đơn mang về gần nhất',
  prompt: '5 đơn mang về gần nhất hôm nay',
  category: 'ops',
  engineHint: 'local',
  canAccess: hasInvoices,
};

const CHIP_POS_PRINTER_GUIDE: ModuleSuggestionSeed = {
  id: 'pos-printer',
  label: 'Cách tách bếp & in',
  prompt: 'Quy tắc tách bếp COMBO và in RawBT 80mm hoạt động thế nào?',
  category: 'system',
  engineHint: 'local',
  canAccess: alwaysAllowed,
};

const CHIP_POS_TABLES_GUIDE: ModuleSuggestionSeed = {
  id: 'pos-tables-guide',
  label: 'Cách chuyển & ghép bàn',
  prompt: 'Quy tắc đơn mang về và chuyển bàn ghép bàn hoạt động thế nào?',
  category: 'system',
  engineHint: 'local',
  canAccess: alwaysAllowed,
};

const CHIP_OVERVIEW_TODAY: ModuleSuggestionSeed = {
  id: 'overview',
  label: 'Tổng quan hôm nay',
  prompt: 'Tổng quan tình hình kinh doanh hôm nay',
  category: 'ops',
  engineHint: 'local',
  canAccess: hasAnyDashboard,
};

const CHIP_TOP_PRODUCT: ModuleSuggestionSeed = {
  id: 'top-product',
  label: 'Món gọi nhiều nhất',
  prompt: 'Món ăn được gọi nhiều nhất hôm nay là món nào?',
  category: 'ops',
  engineHint: 'local',
  canAccess: hasAnyDashboard,
};

const CHIP_PEAK_HOUR: ModuleSuggestionSeed = {
  id: 'peak-hour',
  label: 'Khung giờ cao điểm',
  prompt: 'Khung giờ nào quán đông khách nhất hôm nay?',
  category: 'ops',
  engineHint: 'local',
  canAccess: hasAnyDashboard,
};

const CHIP_PROFIT_TODAY: ModuleSuggestionSeed = {
  id: 'profit-today',
  label: 'Lợi nhuận hôm nay',
  prompt: 'Lợi nhuận kinh doanh hôm nay bao nhiêu?',
  category: 'finance',
  engineHint: 'local',
  canAccess: hasProfit,
};

const CHIP_COMPARE_YESTERDAY: ModuleSuggestionSeed = {
  id: 'compare-yesterday',
  label: 'So với hôm qua',
  prompt: 'So sánh doanh thu hôm nay với hôm qua',
  category: 'ops',
  engineHint: 'local',
  canAccess: hasAnyDashboard,
};

const CHIP_RECENT_INVOICES: ModuleSuggestionSeed = {
  id: 'recent-invoices',
  label: '5 hóa đơn gần nhất',
  prompt: '5 hóa đơn gần nhất hôm nay',
  category: 'ops',
  engineHint: 'local',
  canAccess: hasInvoices,
};

const CHIP_TOP_INVOICE: ModuleSuggestionSeed = {
  id: 'top-invoice',
  label: 'Đơn giá trị cao nhất',
  prompt: 'Hóa đơn có giá trị cao nhất hôm nay',
  category: 'finance',
  engineHint: 'local',
  canAccess: hasInvoices,
};

const CHIP_VOIDS_TODAY: ModuleSuggestionSeed = {
  id: 'voids-today',
  label: 'Đơn hủy hôm nay',
  prompt: 'Hôm nay có bao nhiêu đơn hủy?',
  category: 'ops',
  engineHint: 'local',
  canAccess: hasInvoices,
};

const CHIP_INVOICES_GUIDE: ModuleSuggestionSeed = {
  id: 'invoices-guide',
  label: 'Cách sửa PTTT & hủy đơn',
  prompt: 'Quy trình sửa phương thức thanh toán và hủy hóa đơn đã thu tiền thế nào?',
  category: 'system',
  engineHint: 'local',
  canAccess: alwaysAllowed,
};

const CHIP_CASH_DRAWER: ModuleSuggestionSeed = {
  id: 'cash-drawer',
  label: 'Kiểm tra két tiền',
  prompt: 'Kiểm tra két tiền chốt ca hôm nay',
  category: 'finance',
  engineHint: 'local',
  canAccess: hasCashflow,
};

const CHIP_PAYMENT_BREAKDOWN: ModuleSuggestionSeed = {
  id: 'payment-breakdown',
  label: 'Tiền mặt vs chuyển khoản',
  prompt: 'Doanh thu tiền mặt và chuyển khoản hôm nay',
  category: 'finance',
  engineHint: 'local',
  canAccess: hasAnyDashboard,
};

const CHIP_CASHFLOW_GUIDE: ModuleSuggestionSeed = {
  id: 'cashflow-guide',
  label: 'Công thức kết ca & kiểm két',
  prompt: 'Công thức kết ca và chế độ kiểm két kín hoạt động thế nào?',
  category: 'system',
  engineHint: 'local',
  canAccess: alwaysAllowed,
};

const CHIP_INV_TODAY: ModuleSuggestionSeed = {
  id: 'inv-today',
  label: 'Nhập kho hôm nay',
  prompt: 'Chi phí nhập kho hôm nay',
  category: 'inventory',
  engineHint: 'local',
  canAccess: hasInventory,
};

const CHIP_INV_WEEK: ModuleSuggestionSeed = {
  id: 'inv-week',
  label: 'Nhập kho tuần này',
  prompt: 'Chi phí nhập kho tuần này',
  category: 'inventory',
  engineHint: 'local',
  canAccess: hasInventory,
};

const CHIP_INV_MONTH: ModuleSuggestionSeed = {
  id: 'inv-month',
  label: 'Nhập kho tháng này',
  prompt: 'Chi phí nhập kho tháng này',
  category: 'inventory',
  engineHint: 'local',
  canAccess: hasInventory,
};

const CHIP_INV_GUIDE: ModuleSuggestionSeed = {
  id: 'inv-guide',
  label: 'Tiền trong két vs quỹ ngoài',
  prompt: 'Quy tắc nhập kho bằng tiền trong két và nguồn quỹ ngoài hoạt động thế nào?',
  category: 'system',
  engineHint: 'local',
  canAccess: alwaysAllowed,
};

const CHIP_QR_LIMIT: ModuleSuggestionSeed = {
  id: 'qr-limit',
  label: 'Hạn mức VietQR',
  prompt: 'Hạn mức tài khoản VietQR hôm nay',
  category: 'finance',
  engineHint: 'local',
  canAccess: hasPaymentQr,
};

const CHIP_QR_GUIDE: ModuleSuggestionSeed = {
  id: 'qr-guide',
  label: 'Xoay vòng VietQR & Wi-Fi',
  prompt: 'Cơ chế xoay vòng hạn mức VietQR và bảo mật Wi-Fi GPS hoạt động thế nào?',
  category: 'system',
  engineHint: 'local',
  canAccess: alwaysAllowed,
};

const CHIP_PROVISIONAL_GUIDE: ModuleSuggestionSeed = {
  id: 'provisional-guide',
  label: 'In tạm tính vs Thanh toán',
  prompt: 'Quy tắc in tạm tính kèm VietQR động và thanh toán khác nhau thế nào?',
  category: 'system',
  engineHint: 'local',
  canAccess: alwaysAllowed,
};

const CHIP_DISCOUNTS_ACTIVE: ModuleSuggestionSeed = {
  id: 'discounts-active',
  label: 'Mã giảm giá đang bật',
  prompt: 'Hiện có những mã giảm giá nào đang hoạt động?',
  category: 'ops',
  engineHint: 'local',
  canAccess: hasDiscounts,
};

const CHIP_DISCOUNTS_GUIDE: ModuleSuggestionSeed = {
  id: 'discounts-guide',
  label: 'Quy tắc giảm giá POS',
  prompt: 'Hướng dẫn dùng mã giảm giá và giảm giá tay trên POS',
  category: 'system',
  engineHint: 'local',
  canAccess: alwaysAllowed,
};

const CHIP_MENU_CATALOG: ModuleSuggestionSeed = {
  id: 'menu-catalog',
  label: 'Danh sách thực đơn',
  prompt: 'Quán đang có những món nào trong thực đơn?',
  category: 'ops',
  engineHint: 'local',
  canAccess: hasMenuRead,
};

const CHIP_TOP_5_PRODUCTS: ModuleSuggestionSeed = {
  id: 'top-5-products',
  label: 'Top 5 món bán chạy',
  prompt: 'Top 5 món bán chạy hôm nay',
  category: 'ops',
  engineHint: 'local',
  canAccess: hasAnyDashboard,
};

const CHIP_SLOW_PRODUCTS: ModuleSuggestionSeed = {
  id: 'slow-products',
  label: 'Món bán chậm tuần này',
  prompt: 'Món nào bán chậm nhất tuần này?',
  category: 'ops',
  engineHint: 'local',
  canAccess: hasAnyDashboard,
};

const CHIP_MENU_GUIDE: ModuleSuggestionSeed = {
  id: 'menu-guide',
  label: 'Thực đơn 3 tầng & hết món',
  prompt: 'Hướng dẫn thực đơn 3 tầng, đổi món chính và báo hết món',
  category: 'system',
  engineHint: 'local',
  canAccess: alwaysAllowed,
};

const CHIP_STAFF_LIST: ModuleSuggestionSeed = {
  id: 'staff-list',
  label: 'Danh sách nhân viên',
  prompt: 'Quán có bao nhiêu nhân viên?',
  category: 'hr',
  engineHint: 'local',
  canAccess: hasEmployees,
};

const CHIP_STAFF_TOP_ORDERS: ModuleSuggestionSeed = {
  id: 'staff-top-orders',
  label: 'Nhân viên bán nhiều nhất',
  prompt: 'Nhân viên nào bán được nhiều đơn nhất hôm nay?',
  category: 'hr',
  engineHint: 'local',
  canAccess: hasAnyDashboard,
};

const CHIP_SCHEDULE_TODAY: ModuleSuggestionSeed = {
  id: 'my-schedule',
  label: 'Lịch trực hôm nay',
  prompt: 'Lịch trực hôm nay có những ai?',
  category: 'hr',
  engineHint: 'local',
  canAccess: hasSchedule,
};

const CHIP_SCHEDULE_WEEK: ModuleSuggestionSeed = {
  id: 'schedule-week',
  label: 'Lịch trực tuần này',
  prompt: 'Lịch trực tuần này thế nào?',
  category: 'hr',
  engineHint: 'local',
  canAccess: hasSchedule,
};

const CHIP_SCHEDULE_EVENING: ModuleSuggestionSeed = {
  id: 'schedule-evening',
  label: 'Ca tối hôm nay',
  prompt: 'Lịch trực ca tối hôm nay có những ai?',
  category: 'hr',
  engineHint: 'local',
  canAccess: hasSchedule,
};

const CHIP_SCHEDULE_GUIDE: ModuleSuggestionSeed = {
  id: 'schedule-guide',
  label: 'Cách chấm công bảng tuần',
  prompt: 'Hướng dẫn chấm công đủ ca và giờ lẻ trên bảng công',
  category: 'system',
  engineHint: 'local',
  canAccess: alwaysAllowed,
};

const CHIP_PAYROLL_MONTH: ModuleSuggestionSeed = {
  id: 'payroll-month',
  label: 'Quỹ lương tháng này',
  prompt: 'Bảng lương tháng này tổng cộng bao nhiêu?',
  category: 'hr',
  engineHint: 'local',
  canAccess: hasPayroll,
};

const CHIP_PAYROLL_PREV_MONTH: ModuleSuggestionSeed = {
  id: 'payroll-prev-month',
  label: 'Bảng lương tháng trước',
  prompt: 'Bảng lương tháng trước bao nhiêu?',
  category: 'hr',
  engineHint: 'local',
  canAccess: hasPayroll,
};

const CHIP_PAYROLL_GUIDE: ModuleSuggestionSeed = {
  id: 'payroll-guide',
  label: 'Cách tính lương Toàn/Bán TG',
  prompt: 'Hướng dẫn cách tính lương nhân viên toàn thời gian và bán thời gian từ bảng công',
  category: 'system',
  engineHint: 'local',
  canAccess: alwaysAllowed,
};

const CHIP_MDM_GUIDE: ModuleSuggestionSeed = {
  id: 'mdm-guide',
  label: 'Quy tắc danh mục dùng chung',
  prompt: 'Danh mục gốc dùng chung và quy tắc chống trùng tên hoạt động thế nào?',
  category: 'system',
  engineHint: 'local',
  canAccess: alwaysAllowed,
};

const CHIP_INVARIANTS_GUIDE: ModuleSuggestionSeed = {
  id: 'invariants-guide',
  label: '10 nguyên tắc vận hành POS',
  prompt: '10 quy tắc bất biến của hệ thống POS gồm những gì?',
  category: 'system',
  engineHint: 'local',
  canAccess: alwaysAllowed,
};

const CHIP_AUDIT_RECENT: ModuleSuggestionSeed = {
  id: 'audit-recent',
  label: 'Nhật ký thao tác mới',
  prompt: '5 thao tác gần nhất trong nhật ký hệ thống',
  category: 'system',
  engineHint: 'local',
  canAccess: (p) => p.isSuperAdmin,
};

const CHIP_ACTIVE_SESSIONS: ModuleSuggestionSeed = {
  id: 'active-sessions',
  label: 'Phiên đang đăng nhập',
  prompt: 'Hiện có bao nhiêu phiên đang đăng nhập?',
  category: 'system',
  engineHint: 'local',
  canAccess: hasRbac,
};

const CHIP_RBAC_GUIDE: ModuleSuggestionSeed = {
  id: 'rbac-guide',
  label: 'Phân quyền & 1 thiết bị',
  prompt: 'Phân quyền như thế nào và đăng nhập một thiết bị hoạt động ra sao?',
  category: 'system',
  engineHint: 'local',
  canAccess: alwaysAllowed,
};

const CHIP_SETTINGS_APPEARANCE_GUIDE: ModuleSuggestionSeed = {
  id: 'settings-appearance-guide',
  label: 'Giao diện & Tỷ lệ 80–150%',
  prompt: 'Hướng dẫn cài đặt giao diện, màu sắc và tỷ lệ hiển thị màn hình',
  category: 'system',
  engineHint: 'local',
  canAccess: alwaysAllowed,
};

const CHIP_SETTINGS_AI_GUIDE: ModuleSuggestionSeed = {
  id: 'settings-ai-guide',
  label: 'Cấu hình Trợ lý AI Lona',
  prompt: 'Hướng dẫn bật tắt Trợ lý AI Lona và đồng bộ trạng thái Telegram',
  category: 'system',
  engineHint: 'local',
  canAccess: alwaysAllowed,
};

const CHIP_PRINTER_GUIDE: ModuleSuggestionSeed = {
  id: 'printer-hardware-guide',
  label: 'Máy in 80mm, RawBT & LAN',
  prompt: 'Hướng dẫn cấu hình máy in nhiệt 80mm, RawBT và mạng LAN 9100',
  category: 'system',
  engineHint: 'local',
  canAccess: alwaysAllowed,
};

const CHIP_TOUCH_POS_GUIDE: ModuleSuggestionSeed = {
  id: 'touch-pos-guide',
  label: 'POS Cảm ứng & Giỏ lưu tạm',
  prompt: 'Hướng dẫn màn hình POS cảm ứng và giỏ lưu tạm dùng chung',
  category: 'system',
  engineHint: 'local',
  canAccess: alwaysAllowed,
};

const CHIP_PROFILE_PREFS_GUIDE: ModuleSuggestionSeed = {
  id: 'profile-prefs-guide',
  label: 'Lưu giao diện khi đăng xuất',
  prompt: 'Hướng dẫn giữ tùy chọn giao diện cá nhân khi đăng xuất',
  category: 'system',
  engineHint: 'local',
  canAccess: alwaysAllowed,
};

const CHIP_SHORTCUTS_GUIDE: ModuleSuggestionSeed = {
  id: 'shortcuts-guide',
  label: 'Phím tắt Ctrl+K & Ctrl+J',
  prompt: 'Hệ thống có những phân hệ nào và phím tắt Ctrl+K Ctrl+J dùng thế nào?',
  category: 'system',
  engineHint: 'local',
  canAccess: alwaysAllowed,
};

const CHIP_HR_GUIDE: ModuleSuggestionSeed = {
  id: 'hr-guide',
  label: 'Hồ sơ Nhân sự & Liên kết 1-1',
  prompt: 'Hướng dẫn quản lý nhân sự, bảng công và liên kết tài khoản',
  category: 'system',
  engineHint: 'local',
  canAccess: alwaysAllowed,
};

const CHIP_AI_TREND_GEMINI: ModuleSuggestionSeed = {
  id: 'ai-trend',
  label: 'Phân tích xu hướng',
  prompt: 'Phân tích chi tiết xu hướng doanh thu tuần này và đề xuất món nên đẩy bán',
  category: 'ops',
  engineHint: 'gemini',
  canAccess: hasAnyDashboard,
};

const MODULE_SUGGESTION_MAP: Readonly<Record<AiModuleContext, readonly ModuleSuggestionSeed[]>> = {
  pos: [
    CHIP_LIVE_TABLES,
    CHIP_UNPAID_ORDERS,
    CHIP_KITCHEN_STATIONS,
    CHIP_POS_PRINTER_GUIDE,
    CHIP_RECENT_TAKEAWAY,
    CHIP_POS_TABLES_GUIDE,
  ],
  touch_hub: [
    CHIP_LIVE_TABLES,
    CHIP_CASH_DRAWER,
    CHIP_SCHEDULE_TODAY,
    CHIP_TOUCH_POS_GUIDE,
    CHIP_PRINTER_GUIDE,
  ],
  dashboard: [
    CHIP_OVERVIEW_TODAY,
    CHIP_TOP_PRODUCT,
    CHIP_PEAK_HOUR,
    CHIP_PROFIT_TODAY,
    CHIP_COMPARE_YESTERDAY,
    CHIP_AI_TREND_GEMINI,
  ],
  invoices: [
    CHIP_RECENT_INVOICES,
    CHIP_TOP_INVOICE,
    CHIP_VOIDS_TODAY,
    CHIP_INVOICES_GUIDE,
    CHIP_RECENT_TAKEAWAY,
  ],
  cashflow: [
    CHIP_CASH_DRAWER,
    CHIP_PAYMENT_BREAKDOWN,
    CHIP_INV_TODAY,
    CHIP_CASHFLOW_GUIDE,
  ],
  inventory: [
    CHIP_INV_TODAY,
    CHIP_INV_WEEK,
    CHIP_INV_MONTH,
    CHIP_INV_GUIDE,
  ],
  payment_qr: [
    CHIP_QR_LIMIT,
    CHIP_PAYMENT_BREAKDOWN,
    CHIP_QR_GUIDE,
    CHIP_PROVISIONAL_GUIDE,
  ],
  discounts: [
    CHIP_DISCOUNTS_ACTIVE,
    CHIP_DISCOUNTS_GUIDE,
    CHIP_RECENT_INVOICES,
    CHIP_OVERVIEW_TODAY,
  ],
  menu: [
    CHIP_MENU_CATALOG,
    CHIP_TOP_5_PRODUCTS,
    CHIP_SLOW_PRODUCTS,
    CHIP_MENU_GUIDE,
  ],
  employees: [
    CHIP_STAFF_LIST,
    CHIP_STAFF_TOP_ORDERS,
    CHIP_SCHEDULE_TODAY,
    CHIP_HR_GUIDE,
  ],
  schedules: [
    CHIP_SCHEDULE_TODAY,
    CHIP_SCHEDULE_WEEK,
    CHIP_SCHEDULE_EVENING,
    CHIP_SCHEDULE_GUIDE,
  ],
  payroll: [
    CHIP_PAYROLL_MONTH,
    CHIP_PAYROLL_PREV_MONTH,
    CHIP_SCHEDULE_WEEK,
    CHIP_PAYROLL_GUIDE,
  ],
  mdm: [
    CHIP_MDM_GUIDE,
    CHIP_AUDIT_RECENT,
    CHIP_MENU_CATALOG,
    CHIP_INVARIANTS_GUIDE,
  ],
  rbac: [
    CHIP_ACTIVE_SESSIONS,
    CHIP_STAFF_LIST,
    CHIP_AUDIT_RECENT,
    CHIP_RBAC_GUIDE,
  ],
  settings: [
    CHIP_SETTINGS_APPEARANCE_GUIDE,
    CHIP_SETTINGS_AI_GUIDE,
    CHIP_PRINTER_GUIDE,
    CHIP_QR_GUIDE,
  ],
  printer: [
    CHIP_PRINTER_GUIDE,
    CHIP_POS_PRINTER_GUIDE,
    CHIP_PROVISIONAL_GUIDE,
    CHIP_LIVE_TABLES,
  ],
  profile: [
    CHIP_SCHEDULE_TODAY,
    CHIP_PROFILE_PREFS_GUIDE,
    CHIP_SHORTCUTS_GUIDE,
    CHIP_LIVE_TABLES,
  ],
  general: [
    CHIP_TOP_PRODUCT,
    CHIP_OVERVIEW_TODAY,
    CHIP_PEAK_HOUR,
    CHIP_LIVE_TABLES,
    CHIP_CASH_DRAWER,
    CHIP_SCHEDULE_TODAY,
    CHIP_POS_PRINTER_GUIDE,
    CHIP_AI_TREND_GEMINI,
  ],
};

const GENERAL_LOCAL_FALLBACKS: readonly ModuleSuggestionSeed[] = [
  CHIP_OVERVIEW_TODAY,
  CHIP_TOP_PRODUCT,
  CHIP_LIVE_TABLES,
  CHIP_CASH_DRAWER,
  CHIP_QR_LIMIT,
  CHIP_INV_WEEK,
  CHIP_SCHEDULE_TODAY,
  CHIP_POS_PRINTER_GUIDE,
  CHIP_SHORTCUTS_GUIDE,
];

function toChip(seed: ModuleSuggestionSeed): AiSuggestionChip {
  return {
    id: seed.id,
    label: seed.label,
    prompt: seed.prompt,
    category: seed.category,
    engineHint: seed.engineHint,
  };
}

/**
 * Builds RBAC-filtered, module-contextual AI suggestions prioritizing 0-token Local AI.
 * Gemini suggestions are included only when `geminiEnabled` is true and placed after local chips.
 */
export function buildModuleAwareAiSuggestions(input: {
  module?: AiModuleContext | null;
  principal: AiSuggestionPrincipal;
  geminiEnabled: boolean;
  localEnabled?: boolean;
  limit?: number;
}): AiSuggestionChip[] {
  const activeModule = input.module ?? 'general';
  const localEnabled = input.localEnabled ?? true;
  const maxChips = Math.max(1, Math.min(12, input.limit ?? 6));

  const primarySeeds = MODULE_SUGGESTION_MAP[activeModule] ?? MODULE_SUGGESTION_MAP.general;
  const seen = new Set<string>();
  const localChips: AiSuggestionChip[] = [];
  const geminiChips: AiSuggestionChip[] = [];

  const collect = (seeds: readonly ModuleSuggestionSeed[], allowGemini: boolean) => {
    for (const seed of seeds) {
      if (seen.has(seed.id)) continue;
      if (!seed.canAccess(input.principal)) continue;
      if (seed.engineHint === 'local') {
        if (!localEnabled) continue;
        seen.add(seed.id);
        localChips.push(toChip(seed));
      } else if (allowGemini && input.geminiEnabled) {
        seen.add(seed.id);
        geminiChips.push(toChip(seed));
      }
    }
  };

  collect(primarySeeds, true);

  if (localChips.length < Math.min(4, maxChips)) {
    collect(GENERAL_LOCAL_FALLBACKS, false);
  }

  // Always prioritize Local 0-token suggestions before Gemini suggestions
  return [...localChips, ...geminiChips].slice(0, maxChips);
}
