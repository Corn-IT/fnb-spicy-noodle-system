import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type AuditLogItem } from '@fnb/shared';
import { AuditHistoryDetail } from '../audit-history-detail';
afterEach(cleanup);
const base: AuditLogItem = { id: 3, module: 'MENU', action: 'Cập nhật', actorId: null, actorFullName: 'A', actorUsername: 'a', summary: 'Original', metadata: {}, ipAddress: null, deviceLabel: null, createdAt: 'invalid' };
describe('detail privacy and values', () => {
  it('consumes Escape so a containing drawer cannot also dismiss', () => {
    const close = vi.fn();
    render(<AuditHistoryDetail item={base} isSuperAdmin={false} onClose={close} onCloseAutoFocus={vi.fn()} />);
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    fireEvent(screen.getByRole('dialog'), event);
    expect(event.defaultPrevented).toBe(true);
    expect(close).toHaveBeenCalledTimes(1);
  });
  it.each([[null, null], ['10.0.0.1', null], [null, 'Device'], ['10.0.0.1', 'Device']] as const)('handles client info %s / %s', (ipAddress, deviceLabel) => {
    const close = vi.fn();
    const { rerender } = render(<AuditHistoryDetail item={{ ...base, ipAddress, deviceLabel }} isSuperAdmin onClose={close} onCloseAutoFocus={vi.fn()} />);
    expect(Boolean(screen.queryByTestId('audit-client-info-3'))).toBe(Boolean(ipAddress || deviceLabel));
    fireEvent.click(screen.getByRole('button', { name: 'Đóng hộp thoại' })); expect(close).toHaveBeenCalled();
    rerender(<AuditHistoryDetail item={{ ...base, ipAddress, deviceLabel, metadata: { changes: [{ field: 'Empty', from: 'A', to: '' }] } }} isSuperAdmin={false} onClose={close} onCloseAutoFocus={vi.fn()} />);
    expect(screen.queryByTestId('audit-client-info-3')).toBeNull();
    expect(screen.getByTestId('audit-changes-3')).toHaveTextContent('Trống');
  });
});
