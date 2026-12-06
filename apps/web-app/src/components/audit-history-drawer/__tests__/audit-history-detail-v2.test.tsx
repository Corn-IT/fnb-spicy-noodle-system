import { render, screen, fireEvent } from '@testing-library/react';
import { DEFAULT_STORE_SETTINGS, type AuditLogItem } from '@fnb/shared';
import { describe, expect, it, vi } from 'vitest';
import { AuditHistoryDetail } from '../audit-history-detail';

function makeItem(overrides: Partial<AuditLogItem> = {}): AuditLogItem {
  return {
    id: 4338,
    module: 'POS',
    action: 'Huỷ đơn',
    actorId: 1,
    actorFullName: 'Thân Thị Loan',
    actorUsername: 'admin',
    summary: 'Nhân viên Thân Thị Loan (admin) đã thực hiện thao tác huỷ đơn đang phục vụ tại Sơ đồ bàn & Đặt món',
    ipAddress: '10.0.0.5',
    deviceLabel: 'Chrome · macOS',
    metadata: {},
    createdAt: '2026-12-06T02:14:19.000Z',
    ...overrides,
  };
}

describe('AuditHistoryDetail v2 Before/After presentation', () => {
  it('renders grouped Before/After diffs, subject, reason banner, and collapsible long lists', () => {
    const longList = Array.from({ length: 6 }, (_, i) => `${i + 1}× Mì Cay Cấp ${i + 1} — 45.000đ`).join('\n');
    render(
      <AuditHistoryDetail
        item={makeItem({
          metadata: {
            schemaVersion: 2,
            operationType: 'STATE_CHANGE',
            subject: 'HD-20261205-0008 · Bàn 07',
            reason: 'Khách đổi ý không dùng nữa',
            changes: [
              { field: 'Trạng thái đơn', from: 'Đang phục vụ', to: 'Đã huỷ', group: 'Trạng thái', kind: 'status' },
              { field: 'Danh sách món (6 dòng)', from: longList, to: 'Đã huỷ toàn bộ', group: 'Danh sách món', kind: 'list', collapsible: true },
            ],
          },
        })}
        isSuperAdmin
        onClose={vi.fn()}
      />,
    );

    const dialog = screen.getByRole('dialog', { name: 'Chi tiết thao tác' });
    expect(dialog).toHaveTextContent('HD-20261205-0008 · Bàn 07');
    expect(dialog).toHaveTextContent('Lý do / Ghi chú:');
    expect(dialog).toHaveTextContent('Khách đổi ý không dùng nữa');
    expect(dialog).toHaveTextContent('Chuyển trạng thái');
    expect(screen.getByTestId('audit-changes-4338')).toHaveTextContent('Đang phục vụ');
    expect(screen.getByTestId('audit-changes-4338')).toHaveTextContent('Đã huỷ toàn bộ');

    // Expand & collapse long list toggle
    const expandBtn = screen.getByRole('button', { name: /Xem đầy đủ/ });
    expect(dialog).not.toHaveTextContent('6× Mì Cay Cấp 6');
    fireEvent.click(expandBtn);
    expect(dialog).toHaveTextContent('6× Mì Cay Cấp 6');
    fireEvent.click(screen.getByRole('button', { name: /Thu gọn/ }));
    expect(dialog).not.toHaveTextContent('6× Mì Cay Cấp 6');
  });

  it('renders EVENT context block, legacy SETTINGS diff fallback, legacy partial notice, and EMPLOYEES restriction notice', () => {
    const { rerender } = render(
      <AuditHistoryDetail
        item={makeItem({
          id: 5001,
          module: 'INVOICES',
          action: 'In lại hoá đơn',
          metadata: {
            schemaVersion: 2,
            operationType: 'EVENT',
            subject: 'HD-970 · Bàn 03',
            context: [
              { label: 'Vị trí / Hình thức', value: 'Bàn 03', group: 'Thông tin hoá đơn' },
              { label: 'Tổng thanh toán', value: '100.000đ', group: 'Thông tin hoá đơn', kind: 'money' },
            ],
          },
        })}
        isSuperAdmin={false}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByTestId('audit-changes-5001')).toHaveTextContent('100.000đ');
    expect(screen.queryByText(/chưa lưu ảnh chụp chi tiết/i)).not.toBeInTheDocument();

    // Legacy SETTINGS fallback
    rerender(
      <AuditHistoryDetail
        item={makeItem({
          id: 5002,
          module: 'SETTINGS',
          action: 'Cập nhật cấu hình',
          metadata: {
            before: { ...DEFAULT_STORE_SETTINGS, storeName: 'Quán Cũ' },
            after: { ...DEFAULT_STORE_SETTINGS, storeName: 'Quán Mới' },
          },
        })}
        isSuperAdmin
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByTestId('audit-changes-5002')).toHaveTextContent('Quán Cũ');
    expect(screen.getByTestId('audit-changes-5002')).toHaveTextContent('Quán Mới');

    // Legacy partial record
    rerender(
      <AuditHistoryDetail
        item={makeItem({
          id: 4338,
          metadata: { orderCode: 'HD-20261205-0008', tableLabel: 'Bàn 07', voidReason: 'Khách đổi ý' },
        })}
        isSuperAdmin={false}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByText(/Bản ghi trước bản nâng cấp chưa lưu ảnh chụp chi tiết Trước\/Sau/i)).toBeInTheDocument();

    // EMPLOYEES restricted viewer
    rerender(
      <AuditHistoryDetail
        item={makeItem({
          id: 6001,
          module: 'EMPLOYEES',
          action: 'Cập nhật hồ sơ',
          metadata: {},
        })}
        isSuperAdmin={false}
        canViewEmployeeDetail={false}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByTestId('audit-changes-6001')).toHaveTextContent('Bạn không có quyền xem chi tiết thay đổi nhân sự');

    // Empty summary + unknown IP/device fallbacks + empty metadata partial banner + long single-line collapsible
    const singleLongLine = 'A'.repeat(160);
    rerender(
      <AuditHistoryDetail
        item={makeItem({
          id: 7001,
          module: 'POS',
          summary: '',
          ipAddress: null,
          deviceLabel: 'Safari',
          metadata: {},
        })}
        isSuperAdmin
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByTestId('audit-client-info-7001')).toHaveTextContent('IP: Không rõ · Safari');
    expect(screen.getByTestId('audit-changes-7001')).toHaveTextContent('Bản ghi trước bản nâng cấp');
    expect(screen.queryByText('Xem mô tả tóm tắt gốc')).not.toBeInTheDocument();

    const onCloseMock = vi.fn();
    rerender(
      <AuditHistoryDetail
        item={makeItem({
          id: 7002,
          ipAddress: '10.0.0.1',
          deviceLabel: null,
          metadata: {
            schemaVersion: 2,
            operationType: 'UPDATE',
            changes: [
              { field: 'Mô tả dài', from: singleLongLine, to: '', collapsible: true },
            ],
          },
        })}
        isSuperAdmin
        onClose={onCloseMock}
      />,
    );
    expect(screen.getByTestId('audit-client-info-7002')).toHaveTextContent('IP: 10.0.0.1 · Không rõ');
    expect(screen.getByRole('button', { name: /160 ký tự/ })).toBeInTheDocument();
    expect(screen.getByTestId('audit-changes-7002')).toHaveTextContent('Trống');
    fireEvent.click(screen.getByRole('button', { name: 'Đóng' }));
    expect(onCloseMock).toHaveBeenCalled();

    // Closed state (item === null)
    rerender(<AuditHistoryDetail item={null} isSuperAdmin={false} onClose={onCloseMock} />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
