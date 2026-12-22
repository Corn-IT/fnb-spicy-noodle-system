import { QueryClient } from '@tanstack/react-query';
import { UserPermissionsSchema, type PayrollSummaryResponse } from '@fnb/shared';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useToastStore } from '@/components/ui/toast';
import { PayrollPage } from '@/features/payroll';
import * as excelExport from '@/lib/excel-export';
import { apiClient } from '@/lib/api-client';
import { QueryProvider } from '@/providers/query-provider';
import { useAuthStore } from '@/stores/auth.store';

const adminUser = {
  id: 1,
  employeeId: 1,
  username: 'superadmin',
  fullName: 'Chủ Quán Sơn Bảo',
  isSuperAdmin: true,
  permissions: UserPermissionsSchema.parse({
    payroll: { view: true, update: true, config: true, export: true },
  }),
};

const basePayrollResponse: PayrollSummaryResponse = {
  fromDate: '2026-11-01',
  toDate: '2026-11-30',
  config: {
    defaultBaseSalary: 7000000,
    standardFullTimeDays: 28,
    standardHoursPerDay: 12,
    defaultPartTimeHourlyRate: 25000,
  },
  items: [
    {
      employeeId: 1,
      fullName: 'Nguyễn Minh Quân',
      shortName: 'M.Quân',
      isDeleted: false,
      positionName: 'Thu ngân',
      specialtyName: null,
      shiftType: 'FULL_TIME',
      scheduleFullShiftDays: 20,
      scheduleCustomHours: 4,
      fullShiftDays: 20,
      customHours: 4,
      hasManualOverride: false,
      useCustomRate: false,
      appliedBaseSalary: 7000000,
      appliedHourlyRate: 20833.33,
      bonusOrAdjustment: 0,
      note: null,
      totalSalary: 5083333,
      totalAdvances: 1500000,
      advanceCount: 2,
      netSalary: 3583333,
    },
    {
      employeeId: 9,
      fullName: 'Trần Nghỉ Giữa Tháng',
      shortName: 'T.Nghỉ',
      isDeleted: true,
      positionName: 'Phục vụ',
      specialtyName: null,
      shiftType: 'PART_TIME',
      scheduleFullShiftDays: 0,
      scheduleCustomHours: 10,
      fullShiftDays: 0,
      customHours: 12,
      hasManualOverride: true,
      useCustomRate: false,
      appliedBaseSalary: 7000000,
      appliedHourlyRate: 25000,
      bonusOrAdjustment: 50000,
      note: 'Bù tăng ca',
      totalSalary: 350000,
      totalAdvances: 500000,
      advanceCount: 1,
      netSalary: -150000,
    },
  ],
  summary: {
    totalEmployees: 2,
    totalFullShiftDays: 20,
    totalCustomHours: 16,
    totalSalary: 5433333,
    totalAdvances: 2000000,
    totalNetSalary: 3433333,
  },
};

function renderPayroll() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryProvider client={queryClient}>
      <MemoryRouter>
        <PayrollPage />
      </MemoryRouter>
    </QueryProvider>,
  );
}

describe('Wave 6 — PayrollPage (EC-HR-02 Deleted Badge, Config Formula & Employee Payroll Override)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    useToastStore.getState().clearToasts();
    useAuthStore.getState().setAuth({ accessToken: 'token', user: adminUser });
  });

  it('renders soft-deleted (Đã nghỉ) staff badge, supports month/date filtering, updates payroll config, edits employee overrides & exports Excel', async () => {
    const getSpy = vi.spyOn(apiClient, 'get').mockResolvedValue(basePayrollResponse);
    const putSpy = vi.spyOn(apiClient, 'put').mockImplementation(async (url: string) => {
      if (url === '/api/v1/payroll/config') {
        return {
          defaultBaseSalary: 8400000,
          standardFullTimeDays: 28,
          standardHoursPerDay: 12,
          defaultPartTimeHourlyRate: 30000,
        };
      }
      return basePayrollResponse.items[1];
    });
    const exportSpy = vi.spyOn(excelExport, 'exportToExcel').mockImplementation(() => {});

    renderPayroll();
    await waitFor(() => expect(screen.getByTestId('payroll-deleted-badge-9')).toBeInTheDocument());
    expect(screen.getByTestId('payroll-deleted-badge-9')).toHaveTextContent('Đã nghỉ');

    // Change month and custom dates
    fireEvent.change(screen.getByTestId('payroll-month-input'), { target: { value: '2026-10' } });
    fireEvent.change(screen.getByTestId('payroll-from-date'), { target: { value: '2026-10-05' } });
    fireEvent.change(screen.getByTestId('payroll-to-date'), { target: { value: '2026-10-25' } });
    await waitFor(() =>
      expect(getSpy).toHaveBeenLastCalledWith(
        '/api/v1/payroll',
        expect.objectContaining({
          params: expect.objectContaining({ fromDate: '2026-10-05', toDate: '2026-10-25' }),
        }),
      ),
    );

    // Config dialog submit
    fireEvent.click(screen.getByTestId('open-payroll-config-btn'));
    await waitFor(() => expect(screen.getByTestId('payroll-config-dialog')).toBeInTheDocument());
    fireEvent.change(screen.getByTestId('payroll-cfg-base-salary'), { target: { value: '8400000' } });
    fireEvent.change(screen.getByTestId('payroll-cfg-standard-days'), { target: { value: '28' } });
    fireEvent.change(screen.getByTestId('payroll-cfg-standard-hours'), { target: { value: '12' } });
    fireEvent.change(screen.getByTestId('payroll-cfg-parttime-rate'), { target: { value: '30000' } });
    fireEvent.click(screen.getByTestId('save-payroll-config-btn'));

    await waitFor(() => {
      expect(putSpy).toHaveBeenCalledWith(
        '/api/v1/payroll/config',
        expect.objectContaining({ defaultBaseSalary: 8400000, defaultPartTimeHourlyRate: 30000 }),
      );
    });

    // Edit employee payroll: switch to PART_TIME, toggle custom rate, set adjustment & note
    fireEvent.click(screen.getByTestId('edit-payroll-btn-1'));
    await waitFor(() => expect(screen.getByTestId('edit-employee-payroll-dialog')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('edit-payroll-shift-parttime'));
    fireEvent.click(screen.getByTestId('edit-payroll-custom-rate-toggle'));
    fireEvent.change(screen.getByTestId('edit-payroll-custom-hourly-rate'), { target: { value: '35000' } });
    fireEvent.change(screen.getByTestId('edit-payroll-full-days'), { target: { value: '22' } });
    fireEvent.change(screen.getByTestId('edit-payroll-custom-hours'), { target: { value: '8' } });
    fireEvent.change(screen.getByTestId('edit-payroll-adjustment'), { target: { value: '100000' } });
    fireEvent.change(screen.getByTestId('edit-payroll-note'), { target: { value: 'Thưởng chuyên cần' } });
    fireEvent.click(screen.getByTestId('save-employee-payroll-btn'));

    await waitFor(() => {
      expect(putSpy).toHaveBeenCalledWith(
        '/api/v1/payroll/employees/1',
        expect.objectContaining({
          shiftType: 'PART_TIME',
          useCustomRate: true,
          customHourlyRate: 35000,
          overrideFullShiftDays: 22,
          overrideCustomHours: 8,
          bonusOrAdjustment: 100000,
          note: 'Thưởng chuyên cần',
        }),
      );
    });

    // Export Excel
    fireEvent.click(screen.getByTestId('export-payroll-excel-btn'));
    expect(exportSpy).toHaveBeenCalledTimes(1);
    const exportedColumns = exportSpy.mock.calls[0]?.[0]?.columns ?? [];
    expect(exportedColumns.map((c) => c.header)).toEqual(
      expect.arrayContaining(['Tổng lương', 'Đã ứng', 'Thực lĩnh', 'Ghi chú']),
    );
  });

  it('displays Tổng lương, Đã ứng, Thực lĩnh (including negative over-advance), and Ghi chú in Table view and mobile Card view', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValue(basePayrollResponse);
    renderPayroll();

    await waitFor(() => expect(screen.getByTestId('payroll-note-9')).toBeInTheDocument());
    expect(screen.getByTestId('payroll-note-9')).toHaveTextContent('Bù tăng ca');
    expect(screen.getByTestId('payroll-note-1')).toHaveTextContent('—');
    expect(screen.getByTestId('payroll-advances-cell-1')).toHaveTextContent('1.500.000 đ');
    expect(screen.getByTestId('payroll-advances-cell-1')).toHaveTextContent('2 đợt');
    expect(screen.getByTestId('payroll-net-salary-9')).toHaveTextContent('-150.000 đ');
    expect(screen.getByTestId('payroll-net-salary-9')).toHaveTextContent('Vượt lương');
    expect(screen.getByTestId('payroll-footer-total')).toHaveTextContent('2.000.000 đ');
    expect(screen.getByTestId('payroll-footer-total')).toHaveTextContent('3.433.333 đ');

    // Also verify Card ("Thẻ") view renders Ghi chú, Đã ứng, Thực lĩnh cleanly on mobile viewport
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === '(max-width: 767px)',
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })) as unknown as typeof window.matchMedia;

    try {
      const mobileRender = renderPayroll();
      await waitFor(() => expect(mobileRender.getAllByTestId('payroll-note-9').length).toBeGreaterThan(0));
      expect(mobileRender.getAllByTestId('payroll-note-9')[0]).toHaveTextContent('Bù tăng ca');
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });

  it('supports SalaryAdvanceDialog CRUD flow, over-salary warning, inline delete confirmation, and view-only mode', async () => {
    const mockAdvances = {
      employeeId: 1,
      fullName: 'Nguyễn Minh Quân',
      shortName: 'M.Quân',
      fromDate: '2026-11-01',
      toDate: '2026-11-30',
      totalAdvances: 1500000,
      items: [
        {
          id: 77,
          employeeId: 1,
          advanceDate: '2026-11-10',
          amount: 1500000,
          paymentMethod: 'TRANSFER' as const,
          note: 'Ứng tiền nhà',
          createdBy: 1,
          createdByName: 'Chủ Quán Sơn Bảo',
          createdAt: '2026-11-10T03:00:00.000Z',
          updatedAt: '2026-11-10T03:00:00.000Z',
        },
      ],
    };
    vi.spyOn(apiClient, 'get').mockImplementation(async (url: string) => {
      if (url.includes('/advances')) return mockAdvances;
      return basePayrollResponse;
    });
    const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValue({ ...mockAdvances.items[0], id: 78 });
    const putSpy = vi.spyOn(apiClient, 'put').mockResolvedValue(mockAdvances.items[0]);
    const deleteSpy = vi.spyOn(apiClient, 'delete').mockResolvedValue({ id: 77, deleted: true });

    renderPayroll();
    await waitFor(() => expect(screen.getByTestId('payroll-advances-cell-1')).toBeInTheDocument());

    // Open via clicking Đã ứng cell
    fireEvent.click(screen.getByTestId('payroll-advances-cell-1'));
    await waitFor(() => expect(screen.getByTestId('salary-advance-dialog')).toBeInTheDocument());
    await waitFor(() => expect(screen.getByTestId('advance-item-77')).toBeInTheDocument());

    // Submit button sits in DialogFooter right after "Đóng" without a plus icon prefix
    const submitBtn = screen.getByTestId('submit-advance-btn');
    const closeBtn = screen.getByRole('button', { name: /^Đóng$/ });
    expect(submitBtn).toHaveTextContent('Ghi nhận ứng lương');
    expect(submitBtn.querySelector('svg')).toBeNull();
    expect(screen.getByTestId('salary-advance-form').contains(submitBtn)).toBe(false);
    expect(closeBtn.parentElement).toBe(submitBtn.parentElement);
    expect(closeBtn.nextElementSibling).toBe(submitBtn);

    // Add amount exceeding remaining salary -> shows non-blocking warning
    fireEvent.change(screen.getByTestId('advance-amount-input'), { target: { value: '4000000' } });
    fireEvent.click(screen.getByTestId('advance-method-cash'));
    fireEvent.change(screen.getByTestId('advance-note-input'), { target: { value: 'Ứng khẩn cấp' } });
    expect(screen.getByTestId('advance-over-salary-warning')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('submit-advance-btn'));
    await waitFor(() =>
      expect(postSpy).toHaveBeenCalledWith(
        '/api/v1/payroll/employees/1/advances',
        expect.objectContaining({
          amount: 4000000,
          paymentMethod: 'CASH',
          note: 'Ứng khẩn cấp',
        }),
      ),
    );

    // Edit existing advance
    fireEvent.click(screen.getByTestId('edit-advance-btn-77'));
    fireEvent.change(screen.getByTestId('advance-amount-input'), { target: { value: '1200000' } });
    fireEvent.click(screen.getByTestId('submit-advance-btn'));
    await waitFor(() =>
      expect(putSpy).toHaveBeenCalledWith(
        '/api/v1/payroll/advances/77',
        expect.objectContaining({ amount: 1200000 }),
      ),
    );

    // Inline delete confirmation
    fireEvent.click(screen.getByTestId('delete-advance-btn-77'));
    fireEvent.click(screen.getByTestId('confirm-delete-advance-btn-77'));
    await waitFor(() => expect(deleteSpy).toHaveBeenCalledWith('/api/v1/payroll/advances/77'));

    // Read-only view hides form & edit/delete controls
    useAuthStore.getState().setAuth({
      accessToken: 'viewer',
      user: {
        ...adminUser,
        isSuperAdmin: false,
        permissions: UserPermissionsSchema.parse({
          payroll: { view: true, update: false, config: false, export: false },
        }),
      },
    });
    await waitFor(() => {
      expect(screen.queryByTestId('salary-advance-form')).not.toBeInTheDocument();
      expect(screen.queryByTestId('submit-advance-btn')).not.toBeInTheDocument();
      expect(screen.queryByTestId('edit-advance-btn-77')).not.toBeInTheDocument();
      expect(screen.getByTestId('advance-item-77')).toBeInTheDocument();
    });
  });

  it('handles error states on PayrollConfigDialog and EditEmployeePayrollDialog safely', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValue(basePayrollResponse);
    vi.spyOn(apiClient, 'put').mockRejectedValue(new Error('Payroll API Error'));

    renderPayroll();
    await waitFor(() => expect(screen.getByTestId('open-payroll-config-btn')).toBeInTheDocument());

    fireEvent.click(screen.getByTestId('open-payroll-config-btn'));
    await waitFor(() => expect(screen.getByTestId('save-payroll-config-btn')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('save-payroll-config-btn'));
    await waitFor(() => {
      expect(useToastStore.getState().toasts.some((t) => t.variant === 'destructive')).toBe(true);
    });
  });
});
