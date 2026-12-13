import {
  InventoryImportListResponseSchema,
  MdmItemSchema,
  PaymentAccountSchema,
  UserListResponseSchema,
  UserSessionHistoryResponseSchema,
  VIETQR_BANKS,
} from '@fnb/shared';
import { expect, test, type Locator, type Page } from '@playwright/test';

import { MOCK_SUPER_ADMIN } from './fixtures/api-mock';
import { auditPageLayout } from './utils/layout-assertions';
import { installResponsiveFixture } from './utils/responsive-fixture';
import { responsiveBatches, responsiveScales, sweepLayout } from './utils/responsive-sweep';

const PILOT = [
  { width: 280, height: 480 },
  { width: 320, height: 568 },
  { width: 390, height: 844 },
  { width: 767, height: 900 },
  { width: 768, height: 1024 },
  { width: 1024, height: 600 },
  { width: 1366, height: 768 },
  { width: 1536, height: 864 },
  { width: 5120, height: 2880 },
];

const OFFICE_FORMS = [
  { path: '/menu', label: 'Thêm món vào Thực đơn', overlay: 'product-form-drawer', submit: 'save-product-submit-btn' },
  { path: '/discounts', label: 'Tạo mã giảm giá', overlay: 'discount-form-drawer' },
  { path: '/inventory', trigger: 'open-import-drawer-btn', overlay: 'inventory-import-drawer', submit: 'submit-import-batch-btn' },
  { path: '/payment-qr', trigger: 'btn-create-payment-qr', overlay: 'payment-qr-form-drawer', submit: 'payment-qr-submit-btn' },
  { path: '/employees', label: 'Thêm nhân viên', overlay: 'employee-form-drawer', submit: 'submit-employee-btn' },
  { path: '/rbac', label: 'Thêm mới tài khoản', overlay: 'create-user-drawer', submit: 'submit-create-user-btn' },
  { path: '/master-data', trigger: 'create-mdm-btn', overlay: 'mdm-upsert-dialog', submit: 'submit-mdm-btn' },
  { path: '/payroll', trigger: 'open-payroll-config-btn', overlay: 'payroll-config-dialog', submit: 'save-payroll-config-btn' },
  { path: '/cashflow', trigger: 'open-default-budget-btn', overlay: 'default-budget-dialog', submit: 'save-default-budget-btn' },
] as const;

async function openSessionHistory(page: Page, scale: number) {
  const employee = {
    id: 2, fullName: 'Nguyễn Thị Mai Phương nhân viên phục vụ ca tối',
    shortName: 'N.T.M.Phương', avatarUrl: null, position: null, specialty: null,
  };
  const session = {
    isActiveSession: true, isSocketOnline: true, ipAddress: '2001:db8:86a3:08d3:1319:8a2e:0370:7347',
    deviceLabel: 'Thiết bị dùng chung tại quầy thu ngân và khu vực nhận đơn mang về',
    startedAt: '2026-12-13T00:00:00.000Z',
  };
  const account = {
    ...MOCK_SUPER_ADMIN, id: 2, employeeId: 2, username: 'thungan_ca_toi_tai_quay_nhan_don_mang_ve',
    isSuperAdmin: false, isActive: true, permissions: { pos: { view: true } }, uiPreferences: {}, employee, session,
  };
  const list = UserListResponseSchema.parse({ page: 1, limit: 20, total: 1, items: [account] });
  const history = UserSessionHistoryResponseSchema.parse({
    user: { ...account, fullName: employee.fullName },
    currentSession: session,
    items: [{
      id: 1, eventType: 'LOGIN', actionLabel: 'Đăng nhập thành công', summary: 'Phiên tại quầy',
      deviceLabel: session.deviceLabel, ipAddress: session.ipAddress, createdAt: session.startedAt,
    }],
  });
  await installResponsiveFixture(page, '/rbac', scale, {}, async (fixturePage) => {
    await fixturePage.route(/\/api\/v1\/users(?:\?|$)/, (route) => route.fulfill({ json: list }));
    await fixturePage.route(/\/api\/v1\/users\/2\/session-history(?:\?|$)/, (route) =>
      route.fulfill({ json: history }));
  });
  await page.getByTestId('session-history-btn-2').click();
  const dialog = page.getByTestId('user-session-history-dialog');
  await expect(dialog).toContainText(session.deviceLabel);
  await expect(dialog.getByTestId('session-history-list')).toBeVisible();
  return dialog;
}

async function prepareScheduleEmployeePicker(page: Page, scale: number) {
  const lastEmployeeShortName = 'N.T.M.PhươngNhânViênPhụcVụCaTối';
  const employees = Array.from({ length: 12 }, (_, index) => ({
    id: index + 1,
    fullName: `Nguyễn Thị Mai Phương nhân viên phục vụ ca tối số ${index + 1}`,
    shortName: index === 11 ? lastEmployeeShortName : `N.T.M.Phương ${index + 1}`,
    isDeleted: false,
  }));
  await installResponsiveFixture(page, '/schedules', scale, {}, async (fixturePage) => {
    await fixturePage.route(/\/api\/v1\/schedules(?:\?|$)/, (route) => {
      const weekStartDate = new URL(route.request().url()).searchParams.get('weekStartDate');
      return route.fulfill({ json: { weekStartDate, cells: [], availableEmployees: employees } });
    });
  });
  return {
    trigger: page.locator('[data-testid="schedule-cell-trigger"]:visible').first(),
    picker: page.getByTestId('schedule-employee-picker'),
    lastEmployeeShortName,
  };
}

async function bankListLayoutErrors(listbox: Locator) {
  return listbox.evaluate(async (element) => {
    const outsideViewport = (rect: DOMRect) =>
      rect.x < -1 || rect.y < -1 || rect.right > window.innerWidth + 1 || rect.bottom > window.innerHeight + 1;
    let rect = element.getBoundingClientRect();
    if (outsideViewport(rect)) {
      // The anchored list is repositioned by Floating UI after the viewport resize event.
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      rect = element.getBoundingClientRect();
    }
    const issues: string[] = [];
    if (outsideViewport(rect)) {
      issues.push(`The bank listbox is outside the viewport at ${rect.x},${rect.y}–${rect.right},${rect.bottom}.`);
    }
    for (const option of element.querySelectorAll('[role="option"]')) {
      if (option.scrollWidth > option.clientWidth + 1) issues.push(`Clipped bank name: ${option.textContent}`);
    }
    return issues;
  });
}

const NARROW_OFFICE_FIELDS = [
  { overlay: 'discount-form-drawer', field: 'discount-name-input', value: 'Ưu đãi khách dùng bữa tối' },
  { overlay: 'employee-form-drawer', field: 'emp-fullname', value: 'Nguyễn Hà Phương Mai' },
  { overlay: 'payment-qr-form-drawer', field: 'payment-qr-label-input', value: 'Tài khoản nhận tiền tại quầy' },
  { overlay: 'create-user-drawer', field: 'create-user-role-label-input', value: 'Quản lý ca chiều' },
  { overlay: 'mdm-upsert-dialog', field: 'mdm-name-input', value: 'Danh mục nghiệm thu giao diện' },
  { overlay: 'payroll-config-dialog', field: 'payroll-cfg-standard-hours', value: '10' },
] as const;

for (const { overlay, field, value } of NARROW_OFFICE_FIELDS) {
  test(`Office ${overlay} can edit and close by pointer at 280x240 and 150%`, async ({ page }) => {
    const form = OFFICE_FORMS.find((entry) => entry.overlay === overlay)!;
    await page.setViewportSize({ width: 280, height: 240 });
    await installResponsiveFixture(page, form.path, 150);
    const trigger = 'trigger' in form
      ? page.getByTestId(form.trigger)
      : page.getByRole('button', { name: form.label, exact: true });
    await trigger.click();
    const dialog = page.getByTestId(overlay);
    const input = dialog.getByTestId(field);
    await input.click();
    await input.fill(value);
    await expect(input).toHaveValue(value);
    await dialog.getByRole('button', { name: /^Huỷ( bỏ)?$/ }).click();
    await expect(dialog).toBeHidden();
  });
}

for (const scale of responsiveScales()) {
  for (const { suffix, viewports } of responsiveBatches(PILOT)) {
    if (process.env.FNB_SWEEP_RBAC_SESSIONS === '1') {
      test(`RBAC populated session history at ${scale}%${suffix}`, async ({ page }, info) => {
        const dialog = await openSessionHistory(page, scale);
        const actions = [
          dialog.getByRole('button', { name: 'Làm mới', exact: true }),
          dialog.getByTestId('session-history-revoke-btn'),
          dialog.getByTestId('session-history-open-full-audit-btn'),
          dialog.getByRole('button', { name: 'Đóng', exact: true }),
        ];
        await sweepLayout(page, info, viewports, scale, async () => {
          const visible = await Promise.all(actions.map((action) => action.isVisible()));
          return visible.every(Boolean) ? [] : ['A session history action disappeared.'];
        });
      });
    }
    if (process.env.FNB_SWEEP_SCHEDULE_PICKER === '1') {
      test(`Schedule employee picker at ${scale}%${suffix}`, async ({ page }, info) => {
        const { trigger, picker } = await prepareScheduleEmployeePicker(page, scale);
        await trigger.click();
        await expect(picker.getByTestId('schedule-option-12')).toBeVisible();
        let wasMobile = (page.viewportSize()?.width ?? 1280) < 768;
        await sweepLayout(page, info, viewports, scale, async ({ width }) => {
          const isMobile = width < 768;
          if (isMobile !== wasMobile) {
            await page.getByTestId('schedule-mobile-day-view').waitFor({ state: isMobile ? 'visible' : 'hidden' });
            wasMobile = isMobile;
          }
          if (!(await picker.isVisible())) {
            await trigger.click();
            await expect(picker).toBeVisible();
          }
          return [];
        });
      });
    }

    for (const form of OFFICE_FORMS) {
      test(`Office ${form.overlay} at ${scale}%${suffix}`, async ({ page }, info) => {
        await installResponsiveFixture(page, form.path, scale);
        const trigger = 'trigger' in form
          ? page.getByTestId(form.trigger)
          : page.getByRole('button', { name: form.label, exact: true });
        await trigger.click();
        const dialog = page.getByTestId(form.overlay);
        const title = dialog.getByRole('heading', { level: 2 });
        const submit = 'submit' in form ? dialog.getByTestId(form.submit) : dialog.locator('button[type="submit"]');
        await expect(title).toBeVisible();
        await expect(submit).toBeVisible();
        await dialog.evaluate((element) => Promise.all(element.getAnimations().map((animation) => animation.finished)));
        await sweepLayout(page, info, viewports, scale, async () => {
          if (!await title.isVisible()) return ['Form title disappeared'];
          return await submit.isVisible() ? [] : ['Form submit button disappeared'];
        });
      });
    }

    test(`VietQR bank options at ${scale}%${suffix}`, async ({ page }, info) => {
      await installResponsiveFixture(page, '/payment-qr', scale);
      await page.getByTestId('btn-create-payment-qr').click();
      await page.getByTestId('payment-qr-bank-select').click();
      const listbox = page.getByTestId('payment-qr-bank-listbox');
      await expect(listbox).toBeVisible();
      await sweepLayout(page, info, viewports, scale, async () => {
        if (!await listbox.isVisible()) return ['The bank listbox disappeared.'];
        return bankListLayoutErrors(listbox);
      });
    });
  }
}

test('RBAC session history can refresh and open revoke confirmation at 280x240 and 150%', async ({ page }) => {
  await page.setViewportSize({ width: 280, height: 240 });
  const dialog = await openSessionHistory(page, 150);
  const refreshed = page.waitForResponse((response) =>
    response.url().includes('/users/2/session-history') && response.request().method() === 'GET',
  );
  await dialog.getByRole('button', { name: 'Làm mới', exact: true }).click();
  expect((await refreshed).ok()).toBe(true);
  await dialog.getByTestId('session-history-revoke-btn').click();
  const confirm = page.getByTestId('revoke-session-dialog');
  await expect(confirm).toBeVisible();
  const cancel = confirm.getByRole('button', { name: 'Huỷ bỏ', exact: true });
  await cancel.click();
  await expect(confirm).toBeHidden();
  await dialog.getByTestId('session-history-revoke-btn').click();
  await expect(cancel).toBeFocused();
  await cancel.press('Escape');
  await expect(confirm).toBeHidden();
  await dialog.getByRole('button', { name: 'Đóng', exact: true }).click();
  await expect(dialog).toBeHidden();
});

test('RBAC session history can retry a failed refresh at 280x240 and 150%', async ({ page }) => {
  await page.setViewportSize({ width: 280, height: 240 });
  const dialog = await openSessionHistory(page, 150);
  let recovering = false;
  await page.route(/\/api\/v1\/users\/2\/session-history(?:\?|$)/, (route) =>
    recovering
      ? route.fallback()
      : route.fulfill({ status: 503, json: { message: 'Không tải được lịch sử phiên' } }));

  await dialog.getByRole('button', { name: 'Làm mới', exact: true }).click();
  const failure = dialog.getByRole('alert');
  await expect(failure).toContainText('Không tải được lịch sử phiên đăng nhập');
  recovering = true;
  await failure.getByRole('button', { name: 'Thử lại', exact: true }).click();
  await expect(failure).toBeHidden();
  await expect(dialog.getByTestId('session-history-list')).toBeVisible();
});

test('RBAC session history can open the filtered audit log at 280x240 and 150%', async ({ page }) => {
  await page.setViewportSize({ width: 280, height: 240 });
  const dialog = await openSessionHistory(page, 150);
  const keyword = 'thungan_ca_toi_tai_quay_nhan_don_mang_ve';
  await page.route(/\/api\/v1\/audit-logs\/RBAC(?:\?|$)/, (route) =>
    route.fulfill({ json: { items: [], page: 1, limit: 20, total: 0 } }));
  const filtered = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname === '/api/v1/audit-logs/RBAC' && url.searchParams.get('keyword') === keyword;
  });
  await dialog.getByTestId('session-history-open-full-audit-btn').click();
  await expect(dialog).toBeHidden();
  await expect(page.getByPlaceholder('Tìm theo tên, tài khoản, IP, thiết bị hoặc nội dung...')).toHaveValue(keyword);
  expect((await filtered).ok()).toBe(true);
});

test('Schedule employee picker can edit hours and reach the last name at 280x240 and 150%', async ({ page }) => {
  await page.setViewportSize({ width: 280, height: 240 });
  const { trigger, picker, lastEmployeeShortName } = await prepareScheduleEmployeePicker(page, 150);
  await trigger.click();
  await picker.getByTestId('schedule-option-1').click();
  await picker.getByTestId('schedule-mode-custom-1').click();
  const hour = picker.getByTestId('schedule-start-time-1-hour');
  const minute = picker.getByTestId('schedule-start-time-1-minute');
  await hour.selectOption('09');
  await minute.selectOption('30');
  await expect(hour).toHaveValue('09');
  await expect(minute).toHaveValue('30');
  const lastEmployee = picker.getByTestId('schedule-option-12');
  await lastEmployee.click();
  await expect(lastEmployee.getByRole('checkbox')).toBeChecked();
  const lastEmployeeBadge = lastEmployee.getByText(lastEmployeeShortName, { exact: true });
  expect(await lastEmployeeBadge.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await page.keyboard.press('Escape');
  await expect(picker).toBeHidden();
  await expect(trigger.getByTestId('schedule-tag-1')).toContainText('09:30');
  await expect(trigger.getByTestId('schedule-tag-12')).toBeVisible();
});

test('VietQR can select the last bank after narrowing the open picker to 760px', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 568 });
  await installResponsiveFixture(page, '/payment-qr', 100);
  await page.getByTestId('btn-create-payment-qr').click();
  const trigger = page.getByTestId('payment-qr-bank-select');
  const listbox = page.getByTestId('payment-qr-bank-listbox');
  await trigger.click();
  await expect(listbox).toBeVisible();
  await page.setViewportSize({ width: 760, height: 568 });
  expect(await bankListLayoutErrors(listbox)).toEqual([]);
  const bank = VIETQR_BANKS[VIETQR_BANKS.length - 1];
  await listbox.getByTestId(`payment-qr-bank-option-${bank.code}`).click();
  await expect(listbox).toBeHidden();
  await expect(trigger).toContainText(bank.name);
});

test('Office inventory drawer can save a populated import at 389x521 and 150%', async ({ page }) => {
  await page.setViewportSize({ width: 389, height: 521 });
  await installResponsiveFixture(page, '/inventory', 150, {}, async (mockPage) => {
    await mockPage.route('**/api/v1/inventory-imports', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      return route.fulfill({ status: 201, json: { items: [], totalCost: 40_000 } });
    });
  });

  await page.getByTestId('open-import-drawer-btn').click();
  const drawer = page.getByTestId('inventory-import-drawer');
  await drawer.getByTestId('supplier-combobox-input').fill('Nhà cung cấp nghiệm thu');
  await drawer.getByTestId('ingredient-combobox-input-0').fill('Nấm kim châm');
  await drawer.getByTestId('import-unit-input-0').fill('Gói');
  await drawer.getByTestId('import-price-input-0').fill('20000');
  await drawer.getByTestId('import-qty-input-0').fill('2');
  await expect(drawer.getByTestId('import-drawer-batch-total')).toContainText('40.000');

  const saved = page.waitForResponse((response) =>
    response.url().endsWith('/api/v1/inventory-imports') && response.request().method() === 'POST',
  );
  await drawer.getByTestId('submit-import-batch-btn').click();
  const response = await saved;
  expect(response.status()).toBe(201);
  expect(response.request().postDataJSON()).toMatchObject({
    supplierName: 'Nhà cung cấp nghiệm thu',
    items: [{ ingredientName: 'Nấm kim châm', unitName: 'Gói', unitPrice: 20_000, quantity: 2 }],
  });
  await expect(drawer).toBeHidden();
});

test('Office payment account can pick a bank and save at 280x240 and 150%', async ({ page }, info) => {
  await page.setViewportSize({ width: 280, height: 240 });
  const label = 'Tài khoản nhận tiền tại quầy';
  const account = PaymentAccountSchema.parse({
    id: 1, label, bankCode: 'MB', bankName: 'Ngân hàng Quân đội',
    accountNo: '99988877766', accountName: 'NGUYEN VAN NGHIEM THU',
    priority: 1, isActive: true, dailyLimit: 5_000_000, monthlyLimit: null, yearlyLimit: null,
    usedDay: 0, usedMonth: 0, usedYear: 0, status: 'AVAILABLE', hasOrders: false, orderCount: 0,
    createdAt: '2026-12-12T08:00:00.000Z', updatedAt: '2026-12-12T08:00:00.000Z',
  });
  await installResponsiveFixture(page, '/payment-qr', 150, {}, async (mockPage) => {
    await mockPage.route('https://img.vietqr.io/**', (route) => route.abort());
    await mockPage.route('**/api/v1/payment-qr', (route) =>
      route.request().method() === 'POST'
        ? route.fulfill({ status: 201, json: account })
        : route.fallback(),
    );
  });

  await page.getByTestId('btn-create-payment-qr').click();
  const drawer = page.getByTestId('payment-qr-form-drawer');
  await drawer.getByTestId('payment-qr-label-input').fill(label);
  const bankTrigger = drawer.getByTestId('payment-qr-bank-select');
  const bankOptions = page.getByTestId('payment-qr-bank-listbox');
  await bankTrigger.click();
  await expect(bankOptions.getByRole('option')).toHaveCount(VIETQR_BANKS.length);
  if (process.env.FNB_SWEEP_SCREENSHOT === '1') {
    await info.attach('bank-picker-open', { contentType: 'image/png', body: await page.screenshot() });
  }
  await page.keyboard.press('Escape');
  await expect(bankOptions).toBeHidden();
  await expect(drawer).toBeVisible();
  await bankTrigger.click();
  const lastBank = VIETQR_BANKS[VIETQR_BANKS.length - 1];
  await bankOptions.getByTestId(`payment-qr-bank-option-${lastBank.code}`).click();
  await expect(bankTrigger).toContainText(lastBank.name);
  await bankTrigger.click();
  await bankOptions.getByTestId('payment-qr-bank-option-MB').click();
  await drawer.getByTestId('payment-qr-account-no-input').fill(account.accountNo);
  await drawer.getByTestId('payment-qr-account-name-input').fill(account.accountName);
  await drawer.getByTestId('payment-qr-daily-limit-input').fill('5000000');
  await expect(drawer.getByTestId('payment-qr-live-preview-img')).toBeVisible();

  const saved = page.waitForResponse((response) =>
    response.url().endsWith('/api/v1/payment-qr') && response.request().method() === 'POST',
  );
  await drawer.getByTestId('payment-qr-submit-btn').click();
  const response = await saved;
  expect(response.status()).toBe(201);
  expect(response.request().postDataJSON()).toMatchObject({
    label, bankCode: 'MB', accountNo: account.accountNo, accountName: account.accountName, dailyLimit: 5_000_000,
  });
  await expect(drawer).toBeHidden();
});

test('Office payroll config can save an edited value at 280x240 and 150%', async ({ page }) => {
  await page.setViewportSize({ width: 280, height: 240 });
  await installResponsiveFixture(page, '/payroll', 150, {}, (mockPage) =>
    mockPage.route('**/api/v1/payroll/config', (route) =>
      route.request().method() === 'PUT'
        ? route.fulfill({ json: route.request().postDataJSON() })
        : route.fallback(),
    ),
  );
  await page.getByTestId('open-payroll-config-btn').click();
  const dialog = page.getByTestId('payroll-config-dialog');
  await dialog.getByTestId('payroll-cfg-standard-hours').fill('10');

  const saved = page.waitForResponse((response) =>
    response.url().endsWith('/api/v1/payroll/config') && response.request().method() === 'PUT',
  );
  await dialog.getByTestId('save-payroll-config-btn').click();
  const response = await saved;
  expect(response.ok()).toBe(true);
  expect(response.request().postDataJSON()).toMatchObject({ standardHoursPerDay: 10 });
  await expect(dialog).toBeHidden();
});

const employeeJobNames = ['Quản lý quầy phục vụ khách mang về', 'Điều phối đơn hàng và kiểm tra máy in'] as const;
const maxLengthJobNames = [
  'Quản lý quầy phục vụ khách mang về và hỗ trợ tiếp nhận đơn giao tận nơi từ các ứng dụng đặt món trong khung giờ cao điểm',
  'W'.repeat(117) + 'END',
] as const;

async function openEmployeeJobForm(
  page: Page,
  scale: number,
  [positionName, specialtyName]: readonly [string, string] = employeeJobNames,
) {
  const fullName = 'Nguyễn Hà Phương Mai';
  const normalizedName = (name: string) => name.toLowerCase().normalize('NFD').replace(/\p{Mark}/gu, '').replace(/đ/g, 'd');
  const position = MdmItemSchema.parse({
    id: 201, category: 'POSITION', name: positionName,
    normalizedName: normalizedName(positionName), isActive: true, createdAt: '2026-12-12T08:00:00.000Z',
  });
  const specialty = MdmItemSchema.parse({
    id: 301, category: 'SPECIALTY', name: specialtyName,
    normalizedName: normalizedName(specialtyName), isActive: true, createdAt: '2026-12-12T08:00:00.000Z',
  });
  await installResponsiveFixture(page, '/employees', scale, {}, async (mockPage) => {
    await mockPage.route('**/api/v1/mdm/lookup?*', (route) => {
      const category = new URL(route.request().url()).searchParams.get('category');
      return route.fulfill({ json: [position, specialty].filter((item) => item.category === category) });
    });
    await mockPage.route('**/api/v1/employees', (route) =>
      route.request().method() === 'POST'
        ? route.fulfill({ status: 201, json: { id: 1, fullName } })
        : route.fallback(),
    );
  });
  await page.getByRole('button', { name: 'Thêm nhân viên', exact: true }).click();
  const drawer = page.getByTestId('employee-form-drawer');
  await drawer.getByTestId('emp-fullname').fill(fullName);
  const fields = [
    ['emp-position-select', position.name],
    ['emp-specialty-select', specialty.name],
  ] as const;
  return { drawer, fields, expected: { fullName, positionId: position.id, specialtyId: specialty.id } };
}

async function openEmployeeWithLongJobNames(
  page: Page,
  scale: number,
  jobNames: readonly [string, string] = employeeJobNames,
) {
  const form = await openEmployeeJobForm(page, scale, jobNames);
  for (const [testId, name] of form.fields) {
    const trigger = form.drawer.getByTestId(testId);
    await trigger.scrollIntoViewIfNeeded();
    await trigger.click();
    await page.getByRole('option', { name, exact: true }).click();
  }
  return form;
}

async function clippedEmployeeJobNames(page: Page, fields: readonly (readonly [string, string])[]) {
  return page.evaluate((choices) => {
    const clipped = [];
    for (const [id, name] of choices) {
      const button = document.querySelector(`[data-testid="${id}"]`);
      const label = button?.querySelector('span');
      if (!button || !label || label.textContent?.trim() !== name) {
        clipped.push(`Missing selected label: ${name}`);
        continue;
      }
      const control = button.getBoundingClientRect();
      const text = document.createRange();
      text.selectNodeContents(label);
      if ([...text.getClientRects()].some((line) =>
        line.left < control.left - 1 || line.right > control.right + 1 ||
        line.top < control.top - 1 || line.bottom > control.bottom + 1,
      )) clipped.push(`Clipped selected label: ${name}`);
    }
    return clipped;
  }, fields);
}

for (const scale of responsiveScales()) {
  for (const { suffix, viewports } of responsiveBatches(PILOT)) {
    test(`Employee selected job names at ${scale}%${suffix}`, async ({ page }, info) => {
      const { fields } = await openEmployeeWithLongJobNames(page, scale);
      await sweepLayout(page, info, viewports, scale, () => clippedEmployeeJobNames(page, fields));
    });
  }
}

test('Office employee can scroll to and select job choices at 1280x720 and 150%', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const { drawer, fields } = await openEmployeeJobForm(page, 150);
  const body = drawer.locator('[data-overlay-body]');
  for (const [testId, name] of fields) {
    const trigger = drawer.getByTestId(testId);
    await expect.poll(async () => {
      const bounds = await body.boundingBox();
      const button = await trigger.boundingBox();
      if (!bounds || !button) return false;
      if (button.y >= bounds.y && button.y + button.height <= bounds.y + bounds.height) return true;
      await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
      await page.mouse.wheel(0, 120);
      return false;
    }).toBe(true);
    await trigger.click();
    const option = page.getByRole('option', { name, exact: true });
    await expect(option).toBeInViewport({ ratio: 1 });
    await option.click();
    await expect(trigger).toContainText(name);
  }
  await expect.poll(() => clippedEmployeeJobNames(page, fields)).toEqual([]);
});

test('Office employee can read and select 120-character job names and save at 280x240 and 150%', async ({ page }, info) => {
  await page.setViewportSize({ width: 280, height: 240 });
  const { drawer, fields, expected } = await openEmployeeWithLongJobNames(page, 150, maxLengthJobNames);
  await expect.poll(() => clippedEmployeeJobNames(page, fields)).toEqual([]);
  const specialty = drawer.getByTestId('emp-specialty-select');
  const lastLineIsVisible = () => specialty.evaluate((control) => {
    const label = control.querySelector('span');
    const sheet = control.closest('[data-compact-overlay]');
    if (!label || !sheet) return false;
    const range = document.createRange();
    range.selectNodeContents(label);
    const lastLine = [...range.getClientRects()].at(-1);
    const bounds = sheet.getBoundingClientRect();
    return Boolean(lastLine && lastLine.top >= Math.max(bounds.top, 0) &&
      lastLine.bottom <= Math.min(bounds.bottom, window.innerHeight));
  });
  await page.mouse.move(140, 120);
  await expect.poll(async () => {
    if (await lastLineIsVisible()) return true;
    await page.mouse.wheel(0, 100);
    return false;
  }).toBe(true);
  if (process.env.FNB_SWEEP_SCREENSHOT === '1') {
    await info.attach('employee-job-names-selected', { contentType: 'image/png', body: await page.screenshot() });
  }
  const saved = page.waitForResponse((response) =>
    response.url().endsWith('/api/v1/employees') && response.request().method() === 'POST',
  );
  await drawer.getByTestId('submit-employee-btn').click();
  const response = await saved;
  expect(response.status()).toBe(201);
  expect(response.request().postDataJSON()).toMatchObject(expected);
  await expect(drawer).toBeHidden();
});

test('Office inventory shows a long note on the phone and expands a clipped table note in one tap', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, hasTouch: true, viewport: { width: 1024, height: 768 } });
  try {
    const page = await context.newPage();
    const note = 'Đã đối chiếu nhà cung cấp. Hai gói giao cuối buổi được ghi riêng để nhân viên ca chiều đối chiếu lại khi kiểm kho.';
    const data = InventoryImportListResponseSchema.parse({
      items: [{
        id: 1,
        ingredientMdmId: 2,
        supplierMdmId: 3,
        supplierNameSnapshot: 'Nhà cung cấp nghiệm thu',
        itemNameSnapshot: 'Nấm kim châm',
        unitName: 'Gói',
        unitPrice: 20_000,
        quantity: 2,
        totalCost: 40_000,
        paymentSource: 'CASH_DRAWER',
        importDate: '2026-12-12',
        note,
        createdBy: 1,
        isDeleted: false,
        createdAt: '2026-12-12T09:00:00.000Z',
      }],
      page: 1, limit: 20, total: 1,
      summary: { totalImportCost: 40_000, totalCashDrawerCost: 40_000, totalExternalCost: 0 },
    });
    await installResponsiveFixture(page, '/inventory', 150, {}, (mockPage) =>
      mockPage.route('**/api/v1/inventory-imports?*', (route) => route.fulfill({ json: data })),
    );
    const clipped = page.getByRole('button', { name: note, exact: true });
    await expect(clipped).toHaveAttribute('aria-expanded', 'false');
    await expect(clipped).toHaveClass(/decoration-dotted/);
    await clipped.tap();
    await expect(clipped).toHaveAttribute('aria-expanded', 'true');
    await expect.poll(() => clipped.evaluate((element) =>
      element.scrollWidth <= element.clientWidth + 1 && element.scrollHeight <= element.clientHeight + 1,
    )).toBe(true);

    await page.setViewportSize({ width: 280, height: 568 });
    const mobileNote = page.getByText(note, { exact: false }).filter({ visible: true }).last();
    await expect(mobileNote).toContainText(note);
    await expect.poll(() => mobileNote.evaluate((element) =>
      element.scrollWidth <= element.clientWidth + 1 && element.scrollHeight <= element.clientHeight + 1,
    )).toBe(true);
  } finally {
    await context.close();
  }
});


test('inventory import starts with a reachable payment source before opening supplier search', async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  await installResponsiveFixture(page, '/inventory', 150);
  await page.getByTestId('open-import-drawer-btn').click();
  const drawer = page.getByTestId('inventory-import-drawer');
  await expect(drawer.getByRole('heading', { name: /Thêm mới Phiếu Nhập hàng/ })).toBeFocused();
  await drawer.getByTestId('payment-source-EXTERNAL').click();
  const supplier = drawer.getByTestId('supplier-combobox-input');
  await supplier.click();
  await supplier.fill('Nhà cung cấp nghiệm thu mới');
  await expect(drawer.getByRole('button', { name: /Nhà cung cấp nghiệm thu mới/ })).toBeVisible();
});

test('each active product status stays readable in its selected state at 320x568', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await installResponsiveFixture(page, '/menu', 150);
  await page.getByRole('button', { name: 'Thêm món vào Thực đơn', exact: true }).click();
  const form = page.getByTestId('product-form-drawer');
  for (const status of ['AVAILABLE', 'OUT_OF_STOCK', 'HIDDEN']) {
    const control = form.getByTestId(`product-status-option-${status}`);
    await control.click();
    await expect(control).toHaveAttribute('aria-checked', 'true');
    await expect.poll(async () => {
      const violations = await auditPageLayout(page, { checkContrast: true });
      return violations.filter(({ rule, selector }) =>
        rule === 'LOW_COLOR_CONTRAST' && selector.includes(`product-status-option-${status}`),
      );
    }).toEqual([]);
  }
});

test('inventory import adds another row at 280 × 1024 and 135%', async ({ page }) => {
  await page.setViewportSize({ width: 280, height: 1024 });
  await installResponsiveFixture(page, '/inventory', 135);
  await page.getByTestId('open-import-drawer-btn').click();
  const drawer = page.getByTestId('inventory-import-drawer');
  const addRow = drawer.getByTestId('add-import-row-btn');
  await expect(addRow).toHaveAccessibleName('Thêm dòng hàng');
  await expect.poll(() => addRow.evaluate((element) =>
    element.getBoundingClientRect().right <= window.innerWidth,
  )).toBe(true);
  await addRow.click();
  await expect(drawer.getByText('Danh sách mặt hàng (2 dòng)')).toBeVisible();
});
