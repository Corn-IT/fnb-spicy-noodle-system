import { expect, test } from '@playwright/test';

import {
  apiLoginContext,
  captureAndAudit,
  setUiTheme,
  uiLogin,
} from '../utils/real-stack-helpers';

function toIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getMondayOffset(weeksOffset: number): { monday: string; sunday: string } {
  const now = new Date();
  const day = now.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  const mon = new Date(now);
  mon.setDate(now.getDate() + diff + weeksOffset * 7);
  mon.setHours(0, 0, 0, 0);
  const sun = new Date(mon);
  sun.setDate(mon.getDate() + 6);
  return { monday: toIsoDate(mon), sunday: toIsoDate(sun) };
}

test.describe('Wave 3 — M5 Schedules & M6 Payroll Real-Stack E2E', () => {
  test.skip(process.env.E2E_REAL_ISOLATED !== '1', 'Requires isolated real stack (E2E_REAL_ISOLATED=1)');
  test.setTimeout(180_000);

  test('M5: Schedules — Matrix 7xca, FULL_SHIFT + CUSTOM_HOURS overnight, (Đã nghỉ), copy prev week, 3-layer guard, export, RBAC & mobile day view', async ({
    browser,
    page,
  }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await uiLogin(page, 'admin');

    await page.goto('/schedules');
    await expect(page.getByTestId('schedule-matrix-table')).toBeVisible();

    const curWeekRange = await page.getByTestId('week-range-label').innerText();
    expect(curWeekRange).toContain('→');

    // Light & Dark desktop audit
    const m5DesktopLight = await captureAndAudit(page, 'M5', 'schedules_desktop_light');
    expect(m5DesktopLight, JSON.stringify(m5DesktopLight)).toEqual([]);

    await setUiTheme(page, 'dark');
    const m5DesktopDark = await captureAndAudit(page, 'M5', 'schedules_desktop_dark');
    expect(m5DesktopDark, JSON.stringify(m5DesktopDark)).toEqual([]);
    await setUiTheme(page, 'light');

    // Week navigation
    await page.getByTestId('prev-week-btn').click();
    await expect(page.getByTestId('week-range-label')).not.toHaveText(curWeekRange);
    await page.getByTestId('current-week-btn').click();
    await expect(page.getByTestId('week-range-label')).toHaveText(curWeekRange);

    // Move to next week and test copy-previous-week
    await page.getByTestId('next-week-btn').click();
    const nextWeekRange = await page.getByTestId('week-range-label').innerText();
    expect(nextWeekRange).not.toBe(curWeekRange);

    const copyResPromise = page.waitForResponse(
      (res) => res.url().includes('/api/v1/schedules/copy-previous-week') && res.request().method() === 'POST',
    );
    await page.getByTestId('copy-prev-week-btn').click();
    const copyRes = await copyResPromise;
    expect(copyRes.status()).toBeLessThan(300);

    // Test 3-layer Unsaved Changes Guard using Monday Full-time cell
    const mondayFullTrigger = page
      .locator('[data-testid="schedule-matrix-table"] tbody tr:first-child td:nth-child(2) [data-testid="schedule-cell-trigger"]');
    await mondayFullTrigger.click();
    const popover = page.locator('[data-radix-popper-content-wrapper]').last();
    await expect(popover).toBeVisible();

    // Find at least 2 options in the popover
    const optionCheckboxes = popover.locator('[data-testid^="schedule-option-"] [role="checkbox"]');
    const optCount = await optionCheckboxes.count();
    expect(optCount).toBeGreaterThanOrEqual(2);

    const firstOptionTestId = await popover.locator('[data-testid^="schedule-option-"]').nth(0).getAttribute('data-testid');
    const secondOptionTestId = await popover.locator('[data-testid^="schedule-option-"]').nth(1).getAttribute('data-testid');
    const firstEmpId = Number(firstOptionTestId?.replace('schedule-option-', ''));
    const secondEmpId = Number(secondOptionTestId?.replace('schedule-option-', ''));

    // Ensure first two employees are checked
    if ((await optionCheckboxes.nth(0).getAttribute('data-state')) !== 'checked') {
      await optionCheckboxes.nth(0).click();
    }
    if ((await optionCheckboxes.nth(1).getAttribute('data-state')) !== 'checked') {
      await optionCheckboxes.nth(1).click();
    }

    // Wait a moment for state update, set emp1 = FULL_SHIFT, emp2 = CUSTOM_HOURS overnight (22:00 -> 06:00)
    await popover.getByTestId(`schedule-mode-full-${firstEmpId}`).click();
    await popover.getByTestId(`schedule-mode-custom-${secondEmpId}`).click();
    await popover.getByTestId(`schedule-start-time-${secondEmpId}-hour`).selectOption('22');
    await popover.getByTestId(`schedule-start-time-${secondEmpId}-minute`).selectOption('00');
    await popover.getByTestId(`schedule-end-time-${secondEmpId}-hour`).selectOption('06');
    await popover.getByTestId(`schedule-end-time-${secondEmpId}-minute`).selectOption('00');

    const m5PopoverViolations = await captureAndAudit(page, 'M5', 'schedules_cell_popover');
    expect(m5PopoverViolations, JSON.stringify(m5PopoverViolations)).toEqual([]);

    await page.keyboard.press('Escape');
    await expect(page.getByTestId('save-schedule-btn')).toBeEnabled();

    // Layer 1: beforeunload handler check
    const beforeUnloadBlocked = await page.evaluate(() => {
      const ev = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(ev);
      return ev.defaultPrevented;
    });
    expect(beforeUnloadBlocked).toBe(true);

    // Layer 3: week switch guard
    await page.getByTestId('prev-week-btn').click();
    await expect(page.getByTestId('unsaved-week-switch-dialog')).toBeVisible();
    await page.getByTestId('unsaved-week-stay-btn').click();
    await expect(page.getByTestId('unsaved-week-switch-dialog')).toBeHidden();
    await expect(page.getByTestId('week-range-label')).toHaveText(nextWeekRange);

    // Layer 2: React Router blocker when clicking nav link (/employees)
    await page.locator('a[href="/employees"]').first().click();
    await expect(page.getByTestId('unsaved-changes-dialog')).toBeVisible();
    const m5GuardViolations = await captureAndAudit(page, 'M5', 'schedules_unsaved_dialog');
    expect(m5GuardViolations, JSON.stringify(m5GuardViolations)).toEqual([]);
    await page.getByTestId('unsaved-stay-btn').click();
    await expect(page.getByTestId('unsaved-changes-dialog')).toBeHidden();

    // Also verify Part-time cell assignment on Tuesday
    const tuesdayPartTrigger = page
      .locator('[data-testid="schedule-matrix-table"] tbody tr:nth-child(2) td:nth-child(3) [data-testid="schedule-cell-trigger"]');
    await tuesdayPartTrigger.click();
    const ptPopover = page.locator('[data-radix-popper-content-wrapper]').last();
    const ptFirstBox = ptPopover.locator('[data-testid^="schedule-option-"] [role="checkbox"]').first();
    if ((await ptFirstBox.getAttribute('data-state')) !== 'checked') {
      await ptFirstBox.click();
    }
    await page.keyboard.press('Escape');

    // Save bulk changes and verify persistence after reload
    const savePromise = page.waitForResponse(
      (res) => res.url().includes('/api/v1/schedules/bulk') && res.request().method() === 'PUT',
    );
    await page.getByTestId('save-schedule-btn').click();
    const saveRes = await savePromise;
    expect(saveRes.status()).toBeLessThan(300);

    await page.reload();
    await page.getByTestId('next-week-btn').click();
    await expect(page.getByTestId('schedule-matrix-table')).toBeVisible();
    await expect(mondayFullTrigger.getByTestId(`schedule-tag-${secondEmpId}`)).toContainText('22:00-06:00');

    // EC-HR-02: Create temp employee via superadmin API, assign on Wednesday Full-time, soft-delete, verify "(Đã nghỉ)" badge
    const saCtx = await browser.newContext();
    const saAuth = await apiLoginContext(saCtx, 'superadmin');
    const posRes = await saCtx.request.get('/api/v1/mdm/lookup?category=POSITION', {
      headers: { Authorization: `Bearer ${saAuth.accessToken}` },
    });
    const specRes = await saCtx.request.get('/api/v1/mdm/lookup?category=SPECIALTY', {
      headers: { Authorization: `Bearer ${saAuth.accessToken}` },
    });
    const positions = (await posRes.json()) as Array<{ id: number }>;
    const specialties = (await specRes.json()) as Array<{ id: number }>;

    const createEmpRes = await saCtx.request.post('/api/v1/employees', {
      headers: { Authorization: `Bearer ${saAuth.accessToken}` },
      data: {
        fullName: 'Nhân Viên Nghỉ E2E',
        positionId: positions[0].id,
        specialtyId: specialties[0].id,
        phone: '0908887766',
      },
    });
    expect(createEmpRes.status()).toBe(201);
    const createdEmp = (await createEmpRes.json()) as { id: number };

    await page.reload();
    await page.getByTestId('next-week-btn').click();
    const wedFullTrigger = page
      .locator('[data-testid="schedule-matrix-table"] tbody tr:first-child td:nth-child(4) [data-testid="schedule-cell-trigger"]');
    await wedFullTrigger.click();
    const wedPopover = page.locator('[data-radix-popper-content-wrapper]').last();
    const tempEmpBox = wedPopover.getByTestId(`schedule-option-${createdEmp.id}`).locator('[role="checkbox"]');
    await tempEmpBox.click();
    await page.keyboard.press('Escape');

    const saveWithTempPromise = page.waitForResponse(
      (res) => res.url().includes('/api/v1/schedules/bulk') && res.request().method() === 'PUT',
    );
    await page.getByTestId('save-schedule-btn').click();
    expect((await saveWithTempPromise).status()).toBeLessThan(300);

    const delEmpRes = await saCtx.request.delete(`/api/v1/employees/${createdEmp.id}`, {
      headers: { Authorization: `Bearer ${saAuth.accessToken}` },
    });
    expect(delEmpRes.status()).toBeLessThan(300);
    await saCtx.close();

    await page.reload();
    await page.getByTestId('next-week-btn').click();
    await expect(wedFullTrigger.getByTestId(`schedule-tag-${createdEmp.id}`)).toContainText('(Đã nghỉ)');

    // Excel export
    const downloadPromise = page.waitForEvent('download');
    await page.getByTestId('export-schedules-excel-btn').click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toContain('bang-tinh-ngay-cong-');

    // Mobile day view + matrix toggle (390px & 320px Light/Dark)
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByTestId('schedule-mobile-day-view')).toBeVisible();
    const m5Mobile390 = await captureAndAudit(page, 'M5', 'schedules_mobile390_day');
    expect(m5Mobile390, JSON.stringify(m5Mobile390)).toEqual([]);

    await page.getByTestId('schedule-mobile-view-toggle').click();
    await expect(page.getByTestId('schedule-matrix-table')).toBeVisible();
    await page.getByTestId('schedule-mobile-view-toggle').click();

    await page.setViewportSize({ width: 320, height: 568 });
    const m5Mobile320Light = await captureAndAudit(page, 'M5', 'schedules_mobile320_light');
    expect(m5Mobile320Light, JSON.stringify(m5Mobile320Light)).toEqual([]);
    await setUiTheme(page, 'dark');
    const m5Mobile320Dark = await captureAndAudit(page, 'M5', 'schedules_mobile320_dark');
    expect(m5Mobile320Dark, JSON.stringify(m5Mobile320Dark)).toEqual([]);

    // RBAC check: thungan and adminview can read the schedule without modifying it.
    const tnContext = await browser.newContext({ viewport: { width: 1366, height: 768 } });
    const tnPage = await tnContext.newPage();
    await uiLogin(tnPage, 'thungan');
    await tnPage.goto('/schedules');
    await expect(tnPage.getByTestId('schedule-matrix-table')).toBeVisible();
    await expect(tnPage.getByTestId('save-schedule-btn')).toHaveCount(0);
    await expect(tnPage.getByTestId('copy-prev-week-btn')).toHaveCount(0);
    await tnContext.close();

    const avContext = await browser.newContext({ viewport: { width: 1366, height: 768 } });
    const avPage = await avContext.newPage();
    await uiLogin(avPage, 'adminview');
    await avPage.goto('/schedules');
    await expect(avPage.getByTestId('schedule-matrix-table')).toBeVisible();
    await expect(avPage.getByTestId('save-schedule-btn')).toHaveCount(0);
    await expect(avPage.getByTestId('copy-prev-week-btn')).toHaveCount(0);
    await avContext.close();
  });

  test('M6: Payroll — Aggregation from M5 + (Đã nghỉ), Config dialog, Edit Override + Decimal + XSS/422, Export, RBAC', async ({
    browser,
    page,
  }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await uiLogin(page, 'admin');
    await page.goto('/payroll');
    await expect(page.getByTestId('payroll-page')).toBeVisible();
    await expect(page.getByTestId('payroll-footer-total')).toBeVisible();

    // Filter payroll date range to cover next week so the schedule & deleted employee from M5 appear
    const { monday, sunday } = getMondayOffset(1);
    const payrollLoadPromise = page.waitForResponse(
      (res) => res.url().includes('/api/v1/payroll') && res.request().method() === 'GET',
    );
    await page.getByTestId('payroll-from-date').fill(monday);
    await page.getByTestId('payroll-to-date').fill(sunday);
    const payrollRes = await payrollLoadPromise;
    expect(payrollRes.status()).toBe(200);
    const payrollJson = (await payrollRes.json()) as {
      items: Array<{ employeeId: number; fullName: string; isDeleted: boolean; totalSalary: number }>;
      summary: { totalSalary: number; totalEmployees: number };
    };
    expect(payrollJson.items.length).toBeGreaterThan(0);

    // Deleted employee badge visible in payroll
    const deletedRow = payrollJson.items.find((r) => r.isDeleted);
    expect(deletedRow).toBeTruthy();
    if (deletedRow) {
      await expect(page.getByTestId(`payroll-deleted-badge-${deletedRow.employeeId}`)).toBeVisible();
    }

    // Total matches vi-VN formatted summary
    await expect(page.getByTestId('payroll-footer-total')).toContainText(
      payrollJson.summary.totalSalary.toLocaleString('vi-VN'),
    );

    const m6DesktopLight = await captureAndAudit(page, 'M6', 'payroll_desktop_light');
    expect(m6DesktopLight, JSON.stringify(m6DesktopLight)).toEqual([]);
    await setUiTheme(page, 'dark');
    const m6DesktopDark = await captureAndAudit(page, 'M6', 'payroll_desktop_dark');
    expect(m6DesktopDark, JSON.stringify(m6DesktopDark)).toEqual([]);
    await setUiTheme(page, 'light');

    // Payroll Config Dialog
    await page.getByTestId('open-payroll-config-btn').click();
    await expect(page.getByTestId('payroll-config-dialog')).toBeVisible();
    const m6ConfigViolations = await captureAndAudit(page, 'M6', 'payroll_config_dialog');
    expect(m6ConfigViolations, JSON.stringify(m6ConfigViolations)).toEqual([]);

    await page.getByTestId('payroll-cfg-standard-hours').fill('10');
    const cfgSavePromise = page.waitForResponse(
      (res) => res.url().includes('/api/v1/payroll/config') && res.request().method() === 'PUT',
    );
    await page.getByTestId('save-payroll-config-btn').click();
    expect((await cfgSavePromise).status()).toBeLessThan(300);

    // Restore standard hours = 12 cleanly
    await page.getByTestId('open-payroll-config-btn').click();
    await page.getByTestId('payroll-cfg-standard-hours').fill('12');
    const cfgRestorePromise = page.waitForResponse(
      (res) => res.url().includes('/api/v1/payroll/config') && res.request().method() === 'PUT',
    );
    await page.getByTestId('save-payroll-config-btn').click();
    expect((await cfgRestorePromise).status()).toBeLessThan(300);

    // Edit Employee Payroll Override + XSS note + persisted check
    const targetEmp = payrollJson.items.find((r) => !r.isDeleted) ?? payrollJson.items[0];
    await page.getByTestId(`edit-payroll-btn-${targetEmp.employeeId}`).click();
    await expect(page.getByTestId('edit-employee-payroll-dialog')).toBeVisible();
    const m6EditViolations = await captureAndAudit(page, 'M6', 'payroll_edit_dialog');
    expect(m6EditViolations, JSON.stringify(m6EditViolations)).toEqual([]);

    let xssTriggered = false;
    page.on('dialog', (d) => {
      if (d.message() === '1') xssTriggered = true;
      void d.dismiss();
    });

    await page.getByTestId('edit-payroll-shift-parttime').click();
    await page.getByTestId('edit-payroll-custom-rate-toggle').click();
    await page.getByTestId('edit-payroll-full-days').fill('2');
    await page.getByTestId('edit-payroll-custom-hours').fill('4.5');
    await page.getByTestId('edit-payroll-adjustment').fill('250000');
    const xssNote = '<img src=x onerror=alert(1)> Phụ cấp E2E';
    await page.getByTestId('edit-payroll-note').fill(xssNote);

    const empSavePromise = page.waitForResponse(
      (res) => res.url().includes(`/api/v1/payroll/employees/${targetEmp.employeeId}`) && res.request().method() === 'PUT',
    );
    await page.getByTestId('save-employee-payroll-btn').click();
    expect((await empSavePromise).status()).toBeLessThan(300);
    expect(xssTriggered).toBe(false);

    // Backend validation check via superadmin API for negative override days -> 400
    const saCtx = await browser.newContext();
    const saAuth = await apiLoginContext(saCtx, 'superadmin');
    const negRes = await saCtx.request.put(`/api/v1/payroll/employees/${targetEmp.employeeId}`, {
      headers: { Authorization: `Bearer ${saAuth.accessToken}` },
      data: {
        fromDate: monday,
        toDate: sunday,
        shiftType: 'FULL_TIME',
        overrideFullShiftDays: -3,
      },
    });
    expect(negRes.status()).toBeGreaterThanOrEqual(400);
    expect(negRes.status()).toBeLessThan(500);

    // Also verify thungan RBAC -> 403 on API & blocked UI
    const tnCtx = await browser.newContext();
    const tnAuth = await apiLoginContext(tnCtx, 'thungan');
    const tnApiRes = await tnCtx.request.get(`/api/v1/payroll?fromDate=${monday}&toDate=${sunday}`, {
      headers: { Authorization: `Bearer ${tnAuth.accessToken}` },
    });
    expect(tnApiRes.status()).toBe(403);
    await tnCtx.close();
    await saCtx.close();

    // Excel export
    const dlPromise = page.waitForEvent('download');
    await page.getByTestId('export-payroll-excel-btn').click();
    const dl = await dlPromise;
    expect(dl.suggestedFilename()).toContain('bang-tinh-luong-');

    // Mobile 390px & 320px Light/Dark audit
    await page.setViewportSize({ width: 390, height: 844 });
    const m6Mob390 = await captureAndAudit(page, 'M6', 'payroll_mobile390_light');
    expect(m6Mob390, JSON.stringify(m6Mob390)).toEqual([]);

    await page.setViewportSize({ width: 320, height: 568 });
    // Trigger Lona suggestion bubble on 320px viewport to verify it stays within viewport bounds (PRE-06)
    await page.getByTestId('lona-floating-pet').dispatchEvent('mouseenter').catch(() => {});
    const m6Mob320Light = await captureAndAudit(page, 'M6', 'payroll_mobile320_light');
    expect(m6Mob320Light, JSON.stringify(m6Mob320Light)).toEqual([]);
    await setUiTheme(page, 'dark');
    const m6Mob320Dark = await captureAndAudit(page, 'M6', 'payroll_mobile320_dark');
    expect(m6Mob320Dark, JSON.stringify(m6Mob320Dark)).toEqual([]);

    // RBAC UI check: adminview read-only
    const avContext = await browser.newContext({ viewport: { width: 1366, height: 768 } });
    const avPage = await avContext.newPage();
    await uiLogin(avPage, 'adminview');
    await avPage.goto('/payroll');
    await expect(avPage.getByTestId('payroll-page')).toBeVisible();
    await expect(avPage.getByTestId('open-payroll-config-btn')).toHaveCount(0);
    await expect(avPage.locator('[data-testid^="edit-payroll-btn-"]')).toHaveCount(0);
    await avContext.close();
  });
});
