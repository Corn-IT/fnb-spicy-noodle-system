import { describe, expect, it } from 'vitest';
import { AUDIT_MODULE_CONFIG, type AuditModule, type AuditLogItem } from '@fnb/shared';
import { getAuditChanges, formatCompactAuditSummary, getAuditIdentity, getModuleMetaTags, resolveActionBadgeClass, formatDateTime } from '../audit-history-format';

const item = (action: string, changes: unknown): AuditLogItem => ({ id: 1, module: 'MENU', action, summary: 'Verbose historical prose', metadata: { changes }, actorId: null, actorFullName: 'Admin', actorUsername: 'admin', ipAddress: null, deviceLabel: null, createdAt: '' });
describe('compact audit summaries', () => {
  it('summarizes distinct fields without reading historical prose', () => {
    expect(formatCompactAuditSummary(item('Cập nhật món ăn', [{ field: 'Tên món', from: 'A', to: 'B' }]))).toBe('Cập nhật tên món ăn');
    expect(formatCompactAuditSummary(item('Cập nhật món ăn', [{ field: 'Giá' }, { field: 'Giá' }, { field: 'Tên món' }]))).toBe('Cập nhật món ăn · 2 trường');
    expect(formatCompactAuditSummary(item('Huỷ đơn', [{ field: 'Tên' }]))).toBe('Huỷ đơn');
  });
  it('handles malformed history and preserves false and zero', () => {
    expect(getAuditChanges({ changes: [null, 1, {}, { field: ' ' }, { field: ' X ', from: 0, to: false }, { field: 'Y', from: null, to: '' }] })).toEqual([{ field: 'X', from: '0', to: 'false' }, { field: 'Y', from: '', to: '' }]);
    expect(getAuditChanges({ changes: {} })).toEqual([]);
    expect(formatCompactAuditSummary(item('Cập nhật món ăn', null))).toBe('Cập nhật món ăn');
  });
  it('selects one supported identity without exposing arbitrary metadata', () => {
    expect(getAuditIdentity('MENU', { productName: ' Mì cay ', recordName: 'Other' })).toBe('Món: Mì cay');
    expect(getAuditIdentity('SETTINGS', { secret: 'hidden' })).toBeNull();
  });
});

describe('supported metadata and formatting', () => {
  it('formats every module with populated and empty metadata', () => {
    const metadata = { orderCode: 'HD1', tableLabel: 'Bàn 1', fromLabel: 'Bàn 1', toLabel: 'Bàn 2', paymentMethodLabel: 'Cash', discountCode: 'VIP', reason: 'Reason', code: 'VIP', name: 'Discount', productName: 'Mì', stationLabel: 'Bếp', categoryLabel: 'Loại', recordName: 'Record', decisionLabel: 'OK', fromPaymentMethodLabel: 'Cash', toPaymentMethodLabel: 'QR', itemName: 'Thịt', paymentSourceLabel: 'Két', settlementDate: '2026-11-29', note: 'Note', employeeName: 'An', weekStartDate: '2026-11-23', targetWeekStartDate: '2026-11-30', targetUsername: 'admin', label: 'QR1', assetLabel: 'Logo', unavailableToppings: ['Trứng', null, '', 1], failureReason: 'INVALID_PASSWORD' };
    for (const module of Object.keys(AUDIT_MODULE_CONFIG) as AuditModule[]) {
      expect(getModuleMetaTags(module, {})).toEqual([]);
      expect(getModuleMetaTags(module, metadata).every((tag) => typeof tag === 'string')).toBe(true);
      expect(getAuditIdentity(module, metadata)).toBeTruthy();
      expect(getAuditIdentity(module, {})).toBeNull();
    }
    expect(getModuleMetaTags('MENU', { recordName: 'Danh mục', unavailableToppings: [] })).toEqual(['Tên: Danh mục']);
    expect(getModuleMetaTags('MENU', { unavailableToppings: 'bad', productName: 1 })).toEqual([]);
    expect(getModuleMetaTags('POS', { fromLabel: 'A' })).toEqual([]);
    expect(getModuleMetaTags('POS', { fromLabel: '', toLabel: 'B' })).toEqual([]);
    expect(getModuleMetaTags('INVOICES', { fromPaymentMethodLabel: 'A' })).toEqual([]);
    expect(getModuleMetaTags('RBAC', { failureReason: 'ACCOUNT_DISABLED' })).toEqual(['Lý do: Tài khoản bị khoá']);
    expect(getAuditIdentity('MENU', { productName: ' ', recordName: 'Fallback' })).toBe('Tên: Fallback');
    expect(getAuditIdentity('MENU', { productName: 3 })).toBeNull();
  });
  it('normalizes supported change values without inferring differences', () => {
    expect(getAuditChanges({})).toEqual([]);
    expect(getAuditChanges({ changes: [{ field: 1 }, { field: 'A', from: ' x ', to: 0 }, { field: 'B', from: false, to: null }, { field: 'C', to: ' y ' }] })).toEqual([{ field: 'A', from: 'x', to: '0' }, { field: 'B', from: 'false', to: '' }, { field: 'C', from: '', to: 'y' }]);
    for (const action of ['Cập nhật', 'Chỉnh sửa', 'Sửa', 'Lưu lịch tuần', 'Cấu hình']) {
      expect(formatCompactAuditSummary(item(action, [{ field: 'Giá' }]))).toBe(`${action} · Giá`);
    }
    expect(formatCompactAuditSummary({ ...item('Cập nhật món ăn', [{ field: 'Tên món' }]), module: 'POS' })).toBe('Cập nhật món ăn · Tên món');
    expect(formatCompactAuditSummary(item('Huỷ', []))).toBe('Huỷ');
  });
  it('keeps action color semantics and handles invalid dates', () => {
    for (const action of ['Xoá', 'Huỷ', 'Từ chối', 'Ngưng', 'Khoá / Mở', 'Thu hồi phiên', 'Chiếm phiên', 'Thất bại']) expect(resolveActionBadgeClass(action)).toContain('red');
    for (const action of ['Duyệt', 'Thanh toán', 'Tạo', 'Thêm', 'Khôi phục', 'Đăng nhập']) expect(resolveActionBadgeClass(action)).toContain('emerald');
    for (const action of ['Bù', 'Tách', 'Chuyển', 'Gộp', 'Đổi']) expect(resolveActionBadgeClass(action)).toContain('amber');
    for (const action of ['Chốt', 'In lại']) expect(resolveActionBadgeClass(action)).toContain('indigo');
    expect(resolveActionBadgeClass('Cập nhật')).toContain('sky');
    expect(formatDateTime('invalid')).toBe('invalid');
    expect(formatDateTime('2026-11-29T01:02:03Z')).toContain('2026');
  });
});
