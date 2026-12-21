import { expect, test, type Page } from '@playwright/test';

import { MOCK_SUPER_ADMIN, setupMockApi } from './fixtures/api-mock';

interface MockAdvance {
  id: number;
  employeeId: number;
  advanceDate: string;
  amount: number;
  paymentMethod: 'TRANSFER' | 'CASH';
  note: string | null;
  createdBy: number;
  createdByName: string | null;
  createdAt: string;
  updatedAt: string;
}

async function attachStatefulPayrollMock(page: Page, options?: { viewOnly?: boolean }) {
  await setupMockApi(page, { authenticated: true });

  const user = options?.viewOnly
    ? {
        ...MOCK_SUPER_ADMIN,
        id: 2,
        username: 'adminview',
        fullName: 'Quản lý chỉ xem',
        isSuperAdmin: false,
        permissions: {
          ...MOCK_SUPER_ADMIN.permissions,
          payroll: { view: true, update: false, config: false, export: false },
        },
      }
    : MOCK_SUPER_ADMIN;

  let nextId = 100;
  let advances: MockAdvance[] = [
    {
      id: 11,
      employeeId: 1,
      advanceDate: '2026-12-08',
      amount: 500000,
      paymentMethod: 'TRANSFER',
      note: 'Ứng đợt 1 chuyển khoản Vietcombank',
      createdBy: 1,
      createdByName: 'Chủ Quán Sơn Bảo',
      createdAt: '2026-12-08T03:00:00.000Z',
      updatedAt: '2026-12-08T03:00:00.000Z',
    },
  ];

  const baseItems = [
    {
      employeeId: 1,
      fullName: 'Nguyễn Minh Quân',
      shortName: 'M.Quân',
      isDeleted: false,
      positionName: 'Thu ngân',
      specialtyName: null,
      shiftType: 'FULL_TIME',
      scheduleFullShiftDays: 12,
      scheduleCustomHours: 4,
      fullShiftDays: 12,
      customHours: 4,
      hasManualOverride: true,
      useCustomRate: false,
      appliedBaseSalary: 7000000,
      appliedHourlyRate: 20833.33,
      bonusOrAdjustment: 200000,
      note: 'Thưởng chuyên cần tháng 12 và hỗ trợ kiểm kho cuối tuần',
      totalSalary: 3283333,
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
      scheduleCustomHours: 8,
      fullShiftDays: 0,
      customHours: 8,
      hasManualOverride: false,
      useCustomRate: false,
      appliedBaseSalary: 7000000,
      appliedHourlyRate: 25000,
      bonusOrAdjustment: 0,
      note: null,
      totalSalary: 200000,
    },
  ];

  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const method = request.method();
    const url = new URL(request.url());
    const pathname = url.pathname;
    const json = (data: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });

    if (pathname.endsWith('/auth/refresh') || pathname.endsWith('/auth/me')) {
      return json({ accessToken: 'mock-token', user });
    }

    if (method === 'GET' && pathname === '/api/v1/payroll') {
      const fromDate = url.searchParams.get('fromDate') ?? '2026-12-01';
      const toDate = url.searchParams.get('toDate') ?? '2026-12-31';
      const items = baseItems.map((item) => {
        const empAdv = advances.filter(
          (a) => a.employeeId === item.employeeId && a.advanceDate >= fromDate && a.advanceDate <= toDate,
        );
        const totalAdvances = empAdv.reduce((s, a) => s + a.amount, 0);
        return {
          ...item,
          totalAdvances,
          advanceCount: empAdv.length,
          netSalary: item.totalSalary - totalAdvances,
        };
      });
      const totalSalary = items.reduce((s, r) => s + r.totalSalary, 0);
      const totalAdvances = items.reduce((s, r) => s + r.totalAdvances, 0);
      return json({
        fromDate,
        toDate,
        config: {
          defaultBaseSalary: 7000000,
          standardFullTimeDays: 28,
          standardHoursPerDay: 12,
          defaultPartTimeHourlyRate: 25000,
        },
        items,
        summary: {
          totalEmployees: items.length,
          totalFullShiftDays: 12,
          totalCustomHours: 12,
          totalSalary,
          totalAdvances,
          totalNetSalary: totalSalary - totalAdvances,
        },
      });
    }

    const listMatch = pathname.match(/^\/api\/v1\/payroll\/employees\/(\d+)\/advances$/);
    if (listMatch && method === 'GET') {
      const empId = Number(listMatch[1]);
      const fromDate = url.searchParams.get('fromDate') ?? '2026-12-01';
      const toDate = url.searchParams.get('toDate') ?? '2026-12-31';
      const emp = baseItems.find((b) => b.employeeId === empId)!;
      const items = advances
        .filter((a) => a.employeeId === empId && a.advanceDate >= fromDate && a.advanceDate <= toDate)
        .sort((a, b) => (a.advanceDate < b.advanceDate ? 1 : -1));
      return json({
        employeeId: empId,
        fullName: emp.fullName,
        shortName: emp.shortName,
        fromDate,
        toDate,
        totalAdvances: items.reduce((s, a) => s + a.amount, 0),
        items,
      });
    }

    if (listMatch && method === 'POST') {
      const empId = Number(listMatch[1]);
      const body = request.postDataJSON() as {
        advanceDate: string;
        amount: number;
        paymentMethod: 'TRANSFER' | 'CASH';
        note?: string | null;
      };
      const created: MockAdvance = {
        id: nextId++,
        employeeId: empId,
        advanceDate: body.advanceDate,
        amount: body.amount,
        paymentMethod: body.paymentMethod,
        note: body.note ?? null,
        createdBy: 1,
        createdByName: 'Chủ Quán Sơn Bảo',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      advances = [created, ...advances];
      return json(created, 201);
    }

    const itemMatch = pathname.match(/^\/api\/v1\/payroll\/advances\/(\d+)$/);
    if (itemMatch && method === 'PUT') {
      const advId = Number(itemMatch[1]);
      const body = request.postDataJSON() as {
        advanceDate: string;
        amount: number;
        paymentMethod: 'TRANSFER' | 'CASH';
        note?: string | null;
      };
      advances = advances.map((a) =>
        a.id === advId
          ? {
              ...a,
              advanceDate: body.advanceDate,
              amount: body.amount,
              paymentMethod: body.paymentMethod,
              note: body.note ?? null,
              updatedAt: new Date().toISOString(),
            }
          : a,
      );
      return json(advances.find((a) => a.id === advId)!);
    }

    if (itemMatch && method === 'DELETE') {
      const advId = Number(itemMatch[1]);
      advances = advances.filter((a) => a.id !== advId);
      return json({ id: advId, deleted: true });
    }

    await route.fallback();
  });
}

test.describe('Payroll — Salary Advances & Note column E2E flow', () => {
  test('Desktop Table + Mobile Card views display Ghi chú, Đã ứng, Thực lĩnh and support full advance CRUD with over-salary warning', async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, 'Desktop+Mobile viewport flow runs in chromium-desktop');
    await page.setViewportSize({ width: 1440, height: 900 });
    await attachStatefulPayrollMock(page);

    await page.goto('/payroll', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('payroll-page')).toBeVisible();

    // Verify Ghi chú column shows non-empty note and em-dash for empty note
    await expect(page.getByTestId('payroll-note-1')).toContainText('Thưởng chuyên cần tháng 12');
    await expect(page.getByTestId('payroll-note-9')).toHaveText('—');
    await expect(page.getByTestId('payroll-advances-cell-1')).toContainText('500.000');
    await expect(page.getByTestId('payroll-advances-cell-1')).toContainText('1 đợt');

    // Open SalaryAdvanceDialog from Đã ứng cell
    await page.getByTestId('payroll-advances-cell-1').click();
    await expect(page.getByTestId('salary-advance-dialog')).toBeVisible();
    await expect(page.getByTestId('advance-item-11')).toContainText('Ứng đợt 1');

    // Create a second CASH advance exceeding totalSalary -> shows warning but allows submit
    await page.getByTestId('advance-date-input').fill('2026-12-15');
    await page.getByTestId('advance-amount-input').fill('3000000');
    await page.getByTestId('advance-method-cash').click();
    await page.getByTestId('advance-note-input').fill('Ứng đợt 2 tiền mặt khẩn cấp');
    await expect(page.getByTestId('advance-over-salary-warning')).toBeVisible();
    await page.getByTestId('submit-advance-btn').click();

    await expect(page.getByTestId('salary-advance-list')).toContainText('Ứng đợt 2 tiền mặt khẩn cấp');
    await expect(page.getByTestId('advance-dialog-total-advances')).toContainText('3.500.000');
    await expect(page.getByTestId('advance-dialog-net-salary')).toContainText('-216.667');

    // Edit advance #11
    await page.getByTestId('edit-advance-btn-11').click();
    await page.getByTestId('advance-amount-input').fill('400000');
    await page.getByTestId('submit-advance-btn').click();
    await expect(page.getByTestId('advance-dialog-total-advances')).toContainText('3.400.000');

    // Delete advance #11 via inline confirm
    await page.getByTestId('delete-advance-btn-11').click();
    await page.getByTestId('confirm-delete-advance-btn-11').click();
    await expect(page.getByTestId('advance-item-11')).toHaveCount(0);
    await expect(page.getByTestId('advance-dialog-total-advances')).toContainText('3.000.000');

    // Close dialog and verify Table cells + Footer updated
    await page.getByRole('button', { name: 'Đóng', exact: true }).click();
    await expect(page.getByTestId('payroll-advances-cell-1')).toContainText('3.000.000');
    await expect(page.getByTestId('payroll-net-salary-1')).toContainText('283.333');
    await expect(page.getByTestId('payroll-footer-total')).toContainText('3.000.000');

    // Switch to Mobile Card ("Thẻ") viewport and verify Ghi chú expands fully
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByTestId('payroll-note-1')).toContainText(
      'Thưởng chuyên cần tháng 12 và hỗ trợ kiểm kho cuối tuần',
    );
  });

  test('View-only user (payroll:view) sees Ghi chú and opens SalaryAdvanceDialog in read-only mode', async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, 'Desktop view-only flow runs in chromium-desktop');
    await page.setViewportSize({ width: 1366, height: 768 });
    await attachStatefulPayrollMock(page, { viewOnly: true });

    await page.goto('/payroll', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('open-advances-btn-1')).toContainText('Xem ứng');
    await expect(page.getByTestId('edit-payroll-btn-1')).toHaveCount(0);

    await page.getByTestId('open-advances-btn-1').click();
    await expect(page.getByTestId('salary-advance-dialog')).toBeVisible();
    await expect(page.getByTestId('advance-item-11')).toBeVisible();
    await expect(page.getByTestId('salary-advance-form')).toHaveCount(0);
    await expect(page.getByTestId('edit-advance-btn-11')).toHaveCount(0);
    await expect(page.getByTestId('delete-advance-btn-11')).toHaveCount(0);
  });
});
