import { defaultUserPermissions, type ScheduleAttendanceEntry } from '@fnb/shared';
import { expect, test, type Page } from '@playwright/test';

import { setupMockApi } from './fixtures/api-mock';

function getMondayOfCurrentWeek(): string {
  const d = new Date();
  const day = d.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const dt = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${dt}`;
}

function computeTotalMinutesFromCells(
  cells: Array<{
    timeSlot: string;
    employeeIds: number[];
    attendances?: ScheduleAttendanceEntry[];
  }>,
  empId: number,
): number {
  let minutes = 0;
  for (const cell of cells) {
    if (!cell.employeeIds.includes(empId)) continue;
    const att = cell.attendances?.find((a) => a.employeeId === empId);
    if (!att || att.mode === 'FULL_SHIFT') continue;
    const segs =
      att.segments && att.segments.length > 0
        ? att.segments
        : att.startTime && att.endTime
          ? [{ startTime: att.startTime, endTime: att.endTime }]
          : [];
    for (const seg of segs) {
      const [sh, sm] = seg.startTime.split(':').map(Number);
      const [eh, em] = seg.endTime.split(':').map(Number);
      if ([sh, sm, eh, em].some((n) => Number.isNaN(n))) continue;
      let diff = eh! * 60 + em! - (sh! * 60 + sm!);
      if (diff <= 0) diff += 1440;
      minutes += diff;
    }
  }
  return minutes;
}

async function attachSchedulePayrollMock(page: Page) {
  const weekStartDate = getMondayOfCurrentWeek();
  const employees = [
    { id: 1, fullName: 'Nguyễn An', shortName: 'An', isDeleted: false, specialtyCode: 'PHUC_VU' },
    { id: 2, fullName: 'Trần Bình', shortName: 'Bình', isDeleted: false, specialtyCode: 'BEP_NAU' },
  ];

  let storedCells: Array<{
    id: number;
    dayOfWeek: number;
    timeSlot: string;
    employeeIds: number[];
    attendances?: ScheduleAttendanceEntry[];
    employees: typeof employees;
  }> = [];

  await setupMockApi(page, {
    user: {
      id: 1,
      employeeId: 1,
      username: 'admin',
      fullName: 'Quản Lý',
      isSuperAdmin: true,
      permissions: defaultUserPermissions,
    },
  });

  await page.route('**/api/v1/schedules**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method() === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          weekStartDate: url.searchParams.get('weekStartDate') ?? weekStartDate,
          cells: storedCells,
          availableEmployees: employees,
        }),
      });
      return;
    }
    if (req.method() === 'PUT' && url.pathname.endsWith('/bulk-save')) {
      const body = req.postDataJSON() as {
        weekStartDate: string;
        cells: Array<{
          dayOfWeek: number;
          timeSlot: string;
          employeeIds: number[];
          attendances?: ScheduleAttendanceEntry[];
        }>;
      };
      storedCells = body.cells.map((cell, idx) => ({
        id: idx + 1,
        ...cell,
        employees: cell.employeeIds
          .map((id) => employees.find((e) => e.id === id))
          .filter((e): e is typeof employees[number] => Boolean(e)),
      }));
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ weekStartDate: body.weekStartDate, savedCells: body.cells.length }),
      });
      return;
    }
    await route.continue();
  });

  await page.route('**/api/v1/payroll**', async (route) => {
    const url = new URL(route.request().url());
    const fromDate = url.searchParams.get('fromDate') ?? weekStartDate;
    const toDate = url.searchParams.get('toDate') ?? weekStartDate;
    const rate = 25000;
    const items = employees.map((emp) => {
      const customMinutes = computeTotalMinutesFromCells(storedCells, emp.id);
      const customHours = Math.round((customMinutes / 60) * 100) / 100;
      return {
        employeeId: emp.id,
        fullName: emp.fullName,
        shortName: emp.shortName,
        isDeleted: emp.isDeleted,
        positionName: 'Phục vụ',
        specialtyName: 'Phục vụ',
        shiftType: 'PART_TIME',
        scheduleFullShiftDays: 0,
        scheduleCustomHours: customHours,
        fullShiftDays: 0,
        customHours,
        hasManualOverride: false,
        useCustomRate: false,
        appliedBaseSalary: 7000000,
        appliedHourlyRate: rate,
        bonusOrAdjustment: 0,
        note: null,
        totalSalary: Math.round(customHours * rate),
        totalAdvances: 0,
        advanceCount: 0,
        netSalary: Math.round(customHours * rate),
      };
    });
    const totalCustomHours = Math.round(items.reduce((s, r) => s + r.customHours, 0) * 100) / 100;
    const totalSalary = items.reduce((s, r) => s + r.totalSalary, 0);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        fromDate,
        toDate,
        config: {
          defaultBaseSalary: 7000000,
          standardFullTimeDays: 28,
          standardHoursPerDay: 12,
          defaultPartTimeHourlyRate: rate,
        },
        items,
        summary: {
          totalEmployees: items.length,
          totalFullShiftDays: 0,
          totalCustomHours,
          totalSalary,
          totalAdvances: 0,
          totalNetSalary: totalSalary,
        },
      }),
    });
  });

  return {
    getStoredCells: () => storedCells,
  };
}

test.describe('Story 29: Part-time multi-segment schedule & payroll flow', () => {
  test('Desktop happy + negative flow: up to 4 segments on Part-time only, overlap/0-min blocked, payroll calculates 6h accurately', async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, 'Desktop matrix flow runs on chromium-desktop project');
    await page.setViewportSize({ width: 1366, height: 768 });
    const mock = await attachSchedulePayrollMock(page);

    await page.goto('/schedules', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('schedule-matrix-table')).toBeVisible();

    // Negative: Full-time CUSTOM_HOURS has NO add segment button
    const triggers = page.getByTestId('schedule-cell-trigger');
    await triggers.nth(0).click();
    await page.getByTestId('schedule-option-1').click();
    await page.getByTestId('schedule-mode-custom-1').click();
    await expect(page.getByTestId('schedule-add-segment-1')).toHaveCount(0);
    await page.getByTestId('schedule-option-1').click(); // uncheck
    await page.keyboard.press('Escape');

    // Happy: Part-time Monday (row 1, col 0 -> trigger index 7)
    await triggers.nth(7).click();
    await page.getByTestId('schedule-option-1').click();
    await page.getByTestId('schedule-start-time-1-hour').selectOption('09');
    await page.getByTestId('schedule-end-time-1-hour').selectOption('12');
    await expect(page.getByTestId('schedule-total-hours-1')).toContainText('Tổng: 3 giờ');

    // Add 2nd segment -> auto-suggests 15:00-18:00 -> 6 hours
    await page.getByTestId('schedule-add-segment-1').click();
    await expect(page.getByTestId('schedule-start-time-1-1-hour')).toHaveValue('15');
    await expect(page.getByTestId('schedule-end-time-1-1-hour')).toHaveValue('18');
    await expect(page.getByTestId('schedule-total-hours-1')).toContainText('Tổng: 6 giờ');

    // Negative: overlap blocks Save with inline alert & banner
    await page.getByTestId('schedule-start-time-1-1-hour').selectOption('11');
    await expect(page.getByTestId('schedule-segment-error-1')).toContainText('không được chồng lấn');
    await expect(page.getByTestId('schedule-validation-banner')).toBeVisible();
    await expect(page.getByTestId('save-schedule-btn')).toBeDisabled();

    // Negative: 0-minute segment blocks Save
    await page.getByTestId('schedule-start-time-1-1-hour').selectOption('18');
    await expect(page.getByTestId('schedule-segment-error-1')).toContainText('0 phút');
    await expect(page.getByTestId('save-schedule-btn')).toBeDisabled();

    // Restore 15:00-18:00, test max 4 segments hides "+ Thêm khung giờ"
    await page.getByTestId('schedule-start-time-1-1-hour').selectOption('15');
    await expect(page.getByTestId('save-schedule-btn')).toBeEnabled();
    await page.getByTestId('schedule-add-segment-1').click();
    await page.getByTestId('schedule-add-segment-1').click();
    await expect(page.getByTestId('schedule-add-segment-1')).toHaveCount(0);

    // Remove back to 2 segments (09:00-12:00 & 15:00-18:00)
    await page.getByTestId('schedule-remove-segment-1-3').click();
    await page.getByTestId('schedule-remove-segment-1-2').click();
    await expect(page.getByTestId('schedule-add-segment-1')).toBeVisible();
    await expect(page.getByTestId('schedule-total-hours-1')).toContainText('Tổng: 6 giờ');

    await page.keyboard.press('Escape');
    await expect(triggers.nth(7).getByTestId('schedule-tag-1')).toContainText(
      'An (09:00-12:00, 15:00-18:00)',
    );

    await page.getByTestId('save-schedule-btn').click();
    await expect.poll(() => mock.getStoredCells().length).toBeGreaterThanOrEqual(7);

    // Navigate to Payroll and confirm 6 giờ & 150.000 đ
    await page.goto('/payroll', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('payroll-page')).toBeVisible();
    const anRow = page.locator('tr', { has: page.getByTestId('payroll-short-name-1') });
    await expect(anRow).toContainText('6 giờ');
    await expect(anRow).toContainText('150.000 đ');
  });

  test('Mobile 390x844 day view: Part-time multi-segment popover fits cleanly without horizontal overflow', async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, 'Runs explicitly at 390x844 on chromium project');
    await page.setViewportSize({ width: 390, height: 844 });
    await attachSchedulePayrollMock(page);

    await page.goto('/schedules', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('schedule-mobile-day-view')).toBeVisible();

    // Second card is Ca Part-time
    const ptTrigger = page.getByTestId('schedule-cell-trigger').nth(1);
    await ptTrigger.click();
    await page.getByTestId('schedule-option-1').click();
    await page.getByTestId('schedule-start-time-1-hour').selectOption('09');
    await page.getByTestId('schedule-end-time-1-hour').selectOption('12');
    await page.getByTestId('schedule-add-segment-1').click();

    await expect(page.getByTestId('schedule-total-hours-1')).toContainText('Tổng: 6 giờ');

    const metrics = await page.evaluate(() => {
      const popover = document.querySelector('[data-schedule-employee-picker]') as HTMLElement | null;
      const rect = popover?.getBoundingClientRect();
      return {
        docOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
        popoverLeft: rect?.left ?? -1,
        popoverRight: rect?.right ?? 9999,
        viewportWidth: window.innerWidth,
      };
    });
    expect(metrics.docOverflow).toBe(false);
    expect(metrics.popoverLeft).toBeGreaterThanOrEqual(0);
    expect(metrics.popoverRight).toBeLessThanOrEqual(metrics.viewportWidth + 1);
  });
});
