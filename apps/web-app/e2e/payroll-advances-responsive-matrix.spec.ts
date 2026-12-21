import { expect, test } from '@playwright/test';

import { MOCK_SUPER_ADMIN, setupMockApi } from './fixtures/api-mock';
import {
  auditPageLayout16,
  DISPLAY_SCALE_LEVELS,
  DISPLAY_SCALE_REPRESENTATIVE_VIEWPORTS,
  FULL_RESPONSIVE_VIEWPORTS,
} from './utils/layout-assertions';
import { setUiTheme } from './utils/real-stack-helpers';

const BLOCKING_LAYOUT_RULES = new Set([
  'HORIZONTAL_OVERFLOW',
  'ELEMENT_OUT_OF_BOUNDS',
  'TEXT_CLIPPED',
  'UNREADABLE_MOBILE_TRUNCATION',
  'DIALOG_OUT_OF_VIEWPORT',
  'INTERACTIVE_OCCLUDED',
  'AWKWARD_TEXT_OR_PRICE_WRAP',
  'BROKEN_IMAGE_OR_SVG',
  'SCROLL_CONTAINER_TRAPPED',
  'ICON_BUTTON_MISSING_A11Y_LABEL',
  'RAW_KEY_OR_UNLOCALIZED_LEAK',
  'FLOATING_WIDGET_OCCLUSION',
  'CONTRAST_OR_INVISIBLE_TEXT',
  'CHILD_OVERFLOWS_CONTAINER',
  'SIBLING_ELEMENT_OVERLAP',
]);

const PAYROLL_RESPONSE = {
  fromDate: '2026-12-01',
  toDate: '2026-12-31',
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
      hasManualOverride: true,
      useCustomRate: false,
      appliedBaseSalary: 7000000,
      appliedHourlyRate: 20833.33,
      bonusOrAdjustment: 200000,
      note: 'Thưởng chuyên cần tháng 12 kèm phụ cấp trực tối cuối tuần rất bận rộn',
      totalSalary: 5283333,
      totalAdvances: 1500000,
      advanceCount: 2,
      netSalary: 3783333,
    },
    {
      employeeId: 2,
      fullName: 'Lê Thị Ngọc Hân',
      shortName: 'N.Hân',
      isDeleted: false,
      positionName: 'Bếp nấu',
      specialtyName: 'Nấu mì cay',
      shiftType: 'PART_TIME',
      scheduleFullShiftDays: 0,
      scheduleCustomHours: 24,
      fullShiftDays: 0,
      customHours: 24,
      hasManualOverride: false,
      useCustomRate: false,
      appliedBaseSalary: 7000000,
      appliedHourlyRate: 25000,
      bonusOrAdjustment: 0,
      note: null,
      totalSalary: 600000,
      totalAdvances: 800000,
      advanceCount: 1,
      netSalary: -200000,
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
      customHours: 10,
      hasManualOverride: false,
      useCustomRate: false,
      appliedBaseSalary: 7000000,
      appliedHourlyRate: 25000,
      bonusOrAdjustment: 0,
      note: 'Bù tăng ca ngày lễ trước khi nghỉ việc',
      totalSalary: 250000,
      totalAdvances: 0,
      advanceCount: 0,
      netSalary: 250000,
    },
  ],
  summary: {
    totalEmployees: 3,
    totalFullShiftDays: 20,
    totalCustomHours: 38,
    totalSalary: 6133333,
    totalAdvances: 2300000,
    totalNetSalary: 3833333,
  },
};

const ADVANCES_RESPONSE = {
  employeeId: 2,
  fullName: 'Lê Thị Ngọc Hân',
  shortName: 'N.Hân',
  fromDate: '2026-12-01',
  toDate: '2026-12-31',
  totalAdvances: 800000,
  items: [
    {
      id: 21,
      employeeId: 2,
      advanceDate: '2026-12-14',
      amount: 500000,
      paymentMethod: 'TRANSFER',
      note: 'Ứng tiền nhà đợt 1 chuyển khoản Vietcombank số tài khoản đã xác minh',
      createdBy: 1,
      createdByName: 'Chủ Quán Sơn Bảo',
      createdAt: '2026-12-14T03:00:00.000Z',
      updatedAt: '2026-12-14T03:00:00.000Z',
    },
    {
      id: 22,
      employeeId: 2,
      advanceDate: '2026-12-18',
      amount: 300000,
      paymentMethod: 'CASH',
      note: 'Ứng tiền mặt đột xuất cuối tuần',
      createdBy: 1,
      createdByName: 'Chủ Quán Sơn Bảo',
      createdAt: '2026-12-18T08:00:00.000Z',
      updatedAt: '2026-12-18T08:00:00.000Z',
    },
  ],
};

test.describe('Payroll Advances & Note — Full-Size Responsive Matrix (Light + Dark)', () => {
  test('audits /payroll Table/Card, SalaryAdvanceDialog (warning + history), and EditEmployeePayrollDialog across viewports, themes, and display scales', async ({
    page,
    isMobile,
  }) => {
    test.setTimeout(300_000);

    await setupMockApi(page, { authenticated: true });
    await page.route('**/api/v1/**', async (route) => {
      const url = new URL(route.request().url());
      const pathname = url.pathname;
      const json = (data: unknown) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });

      if (pathname.endsWith('/auth/refresh') || pathname.endsWith('/auth/me')) {
        return json({ accessToken: 'mock-admin-token', user: MOCK_SUPER_ADMIN });
      }
      if (pathname === '/api/v1/payroll') {
        return json(PAYROLL_RESPONSE);
      }
      if (pathname.endsWith('/advances')) {
        return json(ADVANCES_RESPONSE);
      }
      await route.fallback();
    });

    const viewports = isMobile
      ? FULL_RESPONSIVE_VIEWPORTS.filter((vp) => vp.segment === 'phone')
      : FULL_RESPONSIVE_VIEWPORTS;
    const failures: string[] = [];

    await page.goto('/payroll', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('payroll-page')).toBeVisible();
    await expect(page.getByTestId('payroll-note-1')).toBeVisible();

    // 1. Audit /payroll list (Table on desktop/tablet landscape, Card on mobile/tablet portrait)
    for (const theme of ['light', 'dark'] as const) {
      await setUiTheme(page, theme);
      for (const vp of viewports) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        const violations = (await auditPageLayout16(page, { checkTouchTargets: false })).filter((v) =>
          BLOCKING_LAYOUT_RULES.has(v.rule),
        );
        for (const v of violations) {
          failures.push(`List [${theme} ${vp.width}x${vp.height}]: ${v.rule} ${v.selector} ${v.detail}`);
        }
      }
    }

    // 2. Audit SalaryAdvanceDialog (with over-salary warning + history items)
    await page.setViewportSize(isMobile ? { width: 390, height: 844 } : { width: 1366, height: 768 });
    await page.getByTestId('open-advances-btn-2').click();
    await expect(page.getByTestId('salary-advance-dialog')).toBeVisible();
    await expect(page.getByTestId('advance-over-salary-warning')).toBeVisible();
    await expect(page.getByTestId('advance-item-21')).toBeVisible();

    const dialogViewports = isMobile
      ? FULL_RESPONSIVE_VIEWPORTS.filter((vp) => vp.segment === 'phone').slice(0, 6)
      : DISPLAY_SCALE_REPRESENTATIVE_VIEWPORTS;

    for (const theme of ['light', 'dark'] as const) {
      await setUiTheme(page, theme);
      for (const vp of dialogViewports) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        const violations = (await auditPageLayout16(page, { checkTouchTargets: false })).filter((v) =>
          BLOCKING_LAYOUT_RULES.has(v.rule),
        );
        for (const v of violations) {
          failures.push(`AdvanceDialog [${theme} ${vp.width}x${vp.height}]: ${v.rule} ${v.selector} ${v.detail}`);
        }
      }
    }

    // 3. Display scale sanity across all 4 levels (80%, 100%, 125%, 150%)
    if (!isMobile) {
      await page.setViewportSize({ width: 1366, height: 768 });
      for (const scale of DISPLAY_SCALE_LEVELS) {
        await page.evaluate((pct) => {
          document.documentElement.style.fontSize = `${(16 * pct) / 100}px`;
        }, scale);
        const violations = (await auditPageLayout16(page, { checkTouchTargets: false })).filter((v) =>
          BLOCKING_LAYOUT_RULES.has(v.rule),
        );
        for (const v of violations) {
          failures.push(`AdvanceDialog scale ${scale}%: ${v.rule} ${v.selector} ${v.detail}`);
        }
      }
      await page.evaluate(() => {
        document.documentElement.style.fontSize = '16px';
      });
    }

    await page.getByRole('button', { name: 'Đóng', exact: true }).click();

    // 4. Audit EditEmployeePayrollDialog with active advances preview
    await page.getByTestId('edit-payroll-btn-1').click();
    await expect(page.getByTestId('edit-employee-payroll-dialog')).toBeVisible();
    for (const vp of dialogViewports.slice(0, 3)) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      const violations = (await auditPageLayout16(page, { checkTouchTargets: false })).filter((v) =>
        BLOCKING_LAYOUT_RULES.has(v.rule),
      );
      for (const v of violations) {
        failures.push(`EditPayrollDialog [${vp.width}x${vp.height}]: ${v.rule} ${v.selector} ${v.detail}`);
      }
    }

    expect(failures, failures.join('\n')).toEqual([]);
  });
});
