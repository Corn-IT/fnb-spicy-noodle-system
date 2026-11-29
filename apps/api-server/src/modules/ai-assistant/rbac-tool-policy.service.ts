import { Injectable } from '@nestjs/common';
import {
  buildModuleAwareAiSuggestions,
  type AiModuleContext,
  type AiPersonaProfile,
  type AiSuggestionChip,
  type AuthPrincipal,
  type SemanticIntentId,
} from '@fnb/shared';

export interface RbacCheckResult {
  readonly allowed: boolean;
  readonly missingLabel?: string;
}

const SQL_FORBIDDEN_KEYWORDS =
  /\b(?:INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE|CREATE|GRANT|REVOKE|COPY|VACUUM|ANALYZE|REINDEX|CLUSTER|COMMENT|LOCK|SET|RESET|SHOW|BEGIN|COMMIT|ROLLBACK|SAVEPOINT|PREPARE|EXECUTE|DEALLOCATE|CALL|DO)\b/i;
const SQL_FORBIDDEN_SECRETS = /\b(?:password_hash|web_push_vapid_keys|p256dh|auth)\b/i;
const SQL_FORBIDDEN_FUNCTIONS =
  /\b(?:pg_read_file|pg_read_binary_file|pg_ls_dir|pg_stat_file|pg_sleep|dblink|lo_import|lo_export|inet_server_addr|current_setting)\b/i;

@Injectable()
export class RbacToolPolicyService {
  private readonly intentRules: Readonly<
    Record<SemanticIntentId, { label: string; check: (p: AuthPrincipal) => boolean }>
  > = {
    product_top_revenue: { label: 'Tổng quan doanh thu', check: (p) => p.permissions.dashboard.view },
    product_list_revenue: { label: 'Tổng quan doanh thu', check: (p) => p.permissions.dashboard.view },
    product_slow_popularity: { label: 'Thống kê món bán', check: (p) => p.permissions.dashboard.view },
    product_top_popularity: { label: 'Thống kê món bán', check: (p) => p.permissions.dashboard.view },
    product_list_popularity: { label: 'Thống kê món bán', check: (p) => p.permissions.dashboard.view },
    hour_peak_density: { label: 'Thống kê khung giờ', check: (p) => p.permissions.dashboard.view },
    hour_quiet_density: { label: 'Thống kê khung giờ', check: (p) => p.permissions.dashboard.view },
    staff_top_orders: { label: 'Tổng quan kinh doanh', check: (p) => p.permissions.dashboard.view },
    period_comparison: { label: 'Tổng quan kinh doanh', check: (p) => p.permissions.dashboard.view },
    payment_breakdown: { label: 'Tổng quan doanh thu', check: (p) => p.permissions.dashboard.view },
    fast_path_overview: { label: 'Tổng quan kinh doanh', check: (p) => p.permissions.dashboard.view },
    fast_path_revenue: { label: 'Tổng quan doanh thu', check: (p) => p.permissions.dashboard.view },
    fast_path_profit: {
      label: 'Lợi nhuận kinh doanh',
      check: (p) => p.permissions.dashboard.view && p.permissions.dashboard.viewProfit,
    },
    table_live_status: {
      label: 'Quầy POS & Trạng thái bàn',
      check: (p) => p.permissions.pos.view || p.permissions.invoices.view,
    },
    menu_catalog: {
      label: 'Thực đơn & Bảng giá',
      check: (p) => p.permissions.pos.view || p.permissions.menu.view || p.permissions.dashboard.view,
    },
    fast_path_kitchen: {
      label: 'Trạm bếp POS',
      check: (p) => p.permissions.pos.view || p.permissions.dashboard.view,
    },
    order_top_value: { label: 'Hóa đơn bán hàng', check: (p) => p.permissions.invoices.view },
    recent_orders: { label: 'Hóa đơn bán hàng', check: (p) => p.permissions.invoices.view },
    order_count: { label: 'Hóa đơn bán hàng', check: (p) => p.permissions.invoices.view },
    order_detail: {
      label: 'Hóa đơn bán hàng',
      check: (p) => p.permissions.invoices.view || p.permissions.pos.view,
    },
    staff_top_void: { label: 'Kiểm soát đơn hủy', check: (p) => p.permissions.invoices.view },
    fast_path_voids: { label: 'Hóa đơn hủy', check: (p) => p.permissions.invoices.view },
    fast_path_cashflow: { label: 'Sổ quỹ & Kết ca', check: (p) => p.permissions.cashflow.view },
    fast_path_qr: { label: 'Tài khoản nhận VietQR', check: (p) => p.permissions.paymentQr.view },
    fast_path_inventory: { label: 'Nhập kho nguyên liệu', check: (p) => p.permissions.inventory.view },
    fast_path_discounts: { label: 'Mã giảm giá', check: (p) => p.permissions.discounts.view },
    staff_list: { label: 'Hồ sơ Nhân sự', check: (p) => p.permissions.employees.view },
    active_sessions: { label: 'Phiên đăng nhập & Phân quyền', check: (p) => p.permissions.rbac.view },
    fast_path_schedule: {
      label: 'Lịch trực nhân sự',
      check: (p) => p.permissions.schedules.view || p.employeeId > 0,
    },
    fast_path_payroll: { label: 'Bảng lương nhân sự', check: (p) => p.permissions.payroll.view },
    fast_path_audit: { label: 'Nhật ký hệ thống (Chỉ Quản trị tối cao)', check: (p) => p.isSuperAdmin },
    system_docs: { label: 'Hướng dẫn sử dụng POS', check: () => true },
  };

  canAccessIntent(intentId: SemanticIntentId, principal: AuthPrincipal): RbacCheckResult {
    if (principal.isSuperAdmin) {
      return { allowed: true };
    }
    const rule = this.intentRules[intentId];
    if (!rule) {
      return { allowed: false, missingLabel: 'Phạm vi quản trị hệ thống' };
    }
    if (rule.check(principal)) {
      return { allowed: true };
    }
    return { allowed: false, missingLabel: rule.label };
  }

  canExecuteTool(toolName: string, principal: AuthPrincipal): RbacCheckResult {
    if (toolName === 'search_system_docs') return { allowed: true };
    if (toolName === 'run_readonly_sql') {
      return principal.isSuperAdmin
        ? { allowed: true }
        : { allowed: false, missingLabel: 'Truy vấn SQL nâng cao (Chỉ Super Admin)' };
    }
    if (principal.isSuperAdmin) return { allowed: true };

    switch (toolName) {
      case 'get_store_overview':
      case 'get_item_sales':
        return principal.permissions.dashboard.view
          ? { allowed: true }
          : { allowed: false, missingLabel: 'Tổng quan doanh thu' };
      case 'get_cashflow_status':
        return principal.permissions.cashflow.view
          ? { allowed: true }
          : { allowed: false, missingLabel: 'Sổ quỹ & Kết ca' };
      case 'get_recent_orders_and_counts':
        return principal.permissions.invoices.view || principal.permissions.pos.view
          ? { allowed: true }
          : { allowed: false, missingLabel: 'Hóa đơn bán hàng' };
      case 'get_payroll_summary':
        return principal.permissions.payroll.view
          ? { allowed: true }
          : { allowed: false, missingLabel: 'Bảng lương' };
      case 'get_work_schedule':
        return principal.permissions.schedules.view || principal.employeeId > 0
          ? { allowed: true }
          : { allowed: false, missingLabel: 'Lịch trực nhân sự' };
      default:
        return { allowed: false, missingLabel: 'Quyền hệ thống' };
    }
  }

  formatPermissionDenied(missingLabel: string, persona: AiPersonaProfile): string {
    if (persona.botSelf === 'em' || persona.botSelf === 'con') {
      return `Dạ tài khoản của ${persona.userCall} hiện chưa được cấp quyền xem <b>${missingLabel}</b> nên ${persona.botSelf} chưa thể tra thông tin này ạ.`;
    }
    return `Tài khoản của ${persona.userCall} hiện chưa được cấp quyền xem <b>${missingLabel}</b> nên ${persona.botSelf} chưa thể tra thông tin này nhé.`;
  }

  validateReadonlySql(rawSql: string): { ok: true; sql: string } | { ok: false; reason: string } {
    const cleaned = rawSql.trim().replace(/;+\s*$/, '');
    if (!cleaned) return { ok: false, reason: 'Câu lệnh SQL trống.' };
    if (/--|\/\*|\*\//.test(cleaned)) {
      return { ok: false, reason: 'Không cho phép comment SQL trong truy vấn AI.' };
    }
    if (cleaned.includes(';')) {
      return { ok: false, reason: 'Chỉ được phép chạy 1 câu lệnh SELECT duy nhất.' };
    }
    if (!/^(?:SELECT|WITH)\b/i.test(cleaned)) {
      return { ok: false, reason: 'Chỉ cho phép truy vấn SELECT hoặc WITH...SELECT.' };
    }
    if (SQL_FORBIDDEN_KEYWORDS.test(cleaned)) {
      return { ok: false, reason: 'Chặn từ khóa ghi/sửa dữ liệu trong chế độ chỉ đọc.' };
    }
    if (SQL_FORBIDDEN_SECRETS.test(cleaned)) {
      return { ok: false, reason: 'Chặn cột bí mật kỹ thuật (password_hash, vapid, p256dh/auth).' };
    }
    if (SQL_FORBIDDEN_FUNCTIONS.test(cleaned)) {
      return { ok: false, reason: 'Chặn hàm hệ thống PostgreSQL.' };
    }
    if (/\bmaster_data\b/i.test(cleaned)) {
      return { ok: false, reason: 'Hãy dùng view an toàn v_bot_master_data thay cho bảng master_data gốc.' };
    }
    return { ok: true, sql: cleaned };
  }

  getSuggestionChips(
    principal: AuthPrincipal,
    geminiEnabled: boolean,
    module: AiModuleContext = 'general',
    localEnabled = true,
  ): AiSuggestionChip[] {
    return buildModuleAwareAiSuggestions({
      module,
      principal: {
        isSuperAdmin: principal.isSuperAdmin,
        permissions: principal.permissions,
        employeeId: principal.employeeId,
      },
      geminiEnabled,
      localEnabled,
      limit: 6,
    });
  }
}
