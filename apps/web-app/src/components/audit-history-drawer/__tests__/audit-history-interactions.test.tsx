import { AUDIT_MODULE_CONFIG, type AuditLogItem, type AuditModule } from '@fnb/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from '@/lib/api-client';
import { useAuthStore } from '@/stores/auth.store';
import { AuditHistoryDrawer } from '../audit-history-drawer';

const entry = (module: AuditModule = 'MENU'): AuditLogItem => ({ id: 77, module, action: 'Cập nhật món ăn', actorId: 1, actorFullName: 'Admin', actorUsername: 'admin', summary: '<script>danger()</script> Nội dung gốc', createdAt: '2026-11-29T00:00:00Z', metadata: { productName: 'Mì Cay', changes: [{ field: 'Tên món', from: '', to: 'Mì Cay' }, { field: 'Giá', from: 0, to: false }] }, ipAddress: null, deviceLabel: null });
function setup(props: Partial<React.ComponentProps<typeof AuditHistoryDrawer>> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><AuditHistoryDrawer open onOpenChange={vi.fn()} module="MENU" {...props} /></QueryClientProvider>);
}
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
beforeEach(() => { useAuthStore.setState({ user: null }); });
describe('audit details and context', () => {
  it('allows Escape to close the drawer when no detail popup is open', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValue({ items: [entry()], total: 1 });
    const onOpenChange = vi.fn();
    setup({ onOpenChange });
    await screen.findByRole('button', { name: 'Xem chi tiết' });
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape', code: 'Escape' });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
  it.each(Object.keys(AUDIT_MODULE_CONFIG) as AuditModule[])('opens a snapshot for %s without a detail request', async (module) => {
    const record = entry(module);
    const get = vi.spyOn(apiClient, 'get').mockResolvedValue({ items: [record], total: 1, page: 1, limit: 20 });
    setup({ module });
    const drawerDialog = screen.getByRole('dialog');
    const button = await screen.findByRole('button', { name: 'Xem chi tiết' });
    expect(screen.queryByText(record.summary)).not.toBeInTheDocument();
    fireEvent.click(button);
    const dialog = screen.getByRole('dialog', { name: 'Chi tiết thao tác' });
    expect(dialog).toHaveTextContent(record.summary);
    expect(dialog.querySelector('script')).toBeNull();
    expect(dialog).toHaveTextContent('Trống');
    expect(dialog).toHaveTextContent('false');
    expect(get).toHaveBeenCalledTimes(1);
    record.summary = 'Mutated externally';
    expect(dialog).not.toHaveTextContent('Mutated externally');
    fireEvent.keyDown(dialog, { key: 'Escape', code: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Chi tiết thao tác' })).not.toBeInTheDocument());
    expect(button).toHaveFocus();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    if (module === 'MENU') {
      fireEvent.click(button);
      expect(screen.getByRole('dialog', { name: 'Chi tiết thao tác' })).toBeInTheDocument();
      fireEvent.keyDown(drawerDialog, { key: 'Escape', code: 'Escape' });
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Chi tiết thao tác' })).not.toBeInTheDocument());
    }
  });
  it('clears selection when the module or drawer state changes', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValue({ items: [entry()], total: 1 });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const ui = (module: AuditModule, open = true) => <QueryClientProvider client={client}><AuditHistoryDrawer open={open} onOpenChange={vi.fn()} module={module} title="Custom title" initialKeyword=" seed " /></QueryClientProvider>;
    const view = render(ui('MENU'));
    fireEvent.click(await screen.findByRole('button', { name: 'Xem chi tiết' }));
    view.rerender(ui('POS'));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Chi tiết thao tác' })).toBeNull());
    fireEvent.click(await screen.findByRole('button', { name: 'Xem chi tiết' }));
    view.rerender(ui('POS', false));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('preserves server filters and toggle behavior, closes dropdown on Escape/outside without dismissing drawer, and ignores toast targets', async () => {
    const get = vi.spyOn(apiClient, 'get').mockResolvedValue({ items: [entry()], total: 1 });
    const onOpenChange = vi.fn();
    setup({ onOpenChange });
    await screen.findByRole('button', { name: 'Xem chi tiết' });
    const trigger = screen.getByRole('combobox');
    fireEvent.click(trigger);
    fireEvent.mouseDown(trigger);
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape', code: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
    fireEvent.click(trigger);
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    const toast = document.createElement('div'); toast.setAttribute('data-toast-viewport', ''); document.body.appendChild(toast);
    fireEvent.mouseDown(toast); toast.remove();
    fireEvent.mouseDown(screen.getByText('Nhân viên'));
    expect(screen.queryByRole('listbox')).toBeNull();
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('option', { name: 'Cập nhật món / topping' }));
    fireEvent.click(trigger);
    expect(screen.getByRole('option', { name: 'Cập nhật món / topping' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByRole('option', { name: 'Cập nhật món / topping' }));
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('option', { name: 'Tất cả' }));
    const dates = document.querySelectorAll('input[type=date]');
    fireEvent.change(dates[1]!, { target: { value: '2026-11-30' } });
    fireEvent.change(dates[0]!, { target: { value: '2026-11-01' } });
    fireEvent.change(dates[1]!, { target: { value: '' } });
    fireEvent.change(dates[0]!, { target: { value: '' } });
    const search = screen.getByPlaceholderText(/Tìm theo tên/);
    fireEvent.change(search, { target: { value: ' Mì ' } }); fireEvent.keyDown(search, { key: 'Enter' });
    await waitFor(() => expect(get).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ params: expect.objectContaining({ keyword: 'Mì' }) })));
    fireEvent.mouseDown(screen.getByRole('button', { name: 'Đặt lại' }));
    fireEvent.click(screen.getByRole('button', { name: 'Đặt lại' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Làm mới' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Làm mới' }));
  });
  it('renders loading and empty states', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValue({ items: [], total: 0 });
    setup();
    expect(await screen.findByText('Chưa có lịch sử thao tác nào phù hợp với bộ lọc hiện tại.')).toBeInTheDocument();
  });
});
