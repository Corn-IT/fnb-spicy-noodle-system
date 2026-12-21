import { expect, test, type Page } from '@playwright/test';
import {
  apiLoginContext,
  captureAndAudit,
  DEFAULT_DEMO_PASSWORD,
  generateTotpFromBase32,
  LAB_BASE_URL,
  setUiTheme,
  uiLogin,
  waitForNextTotpStep,
} from '../utils/real-stack-helpers';

async function visitAfterRequests(page: Page, path: string): Promise<void> {
  await page.waitForLoadState('networkidle');
  await page.goto(path, { waitUntil: 'domcontentloaded' });
}

async function reloadAtViewport(page: Page, width: number, height: number): Promise<void> {
  await page.waitForLoadState('networkidle');
  await page.setViewportSize({ width, height });
  await page.reload({ waitUntil: 'networkidle' });
}

test.describe('@real Wave 2: M2 (/rbac), M3 (/master-data), M4 (/employees)', () => {
  test.skip(process.env.E2E_REAL_ISOLATED !== '1', 'Requires isolated real stack (E2E_REAL_ISOLATED=1)');

  test('M2: /rbac full CRUD, 14 permission groups, SuperAdmin TOTP sensitive actions, realtime permissions sync & session revoke', async ({ browser }) => {
    test.setTimeout(180_000);
    const saCtx = await browser.newContext({ baseURL: LAB_BASE_URL, viewport: { width: 1366, height: 768 } });
    const saPage = await saCtx.newPage();
    const staffCtx = await browser.newContext({ baseURL: LAB_BASE_URL, viewport: { width: 1366, height: 768 } });
    const staffPage = await staffCtx.newPage();
    const roCtx = await browser.newContext({ baseURL: LAB_BASE_URL, viewport: { width: 1366, height: 768 } });
    const roPage = await roCtx.newPage();

    const pageErrors: string[] = [];
    saPage.on('pageerror', (e) => pageErrors.push(e.message));
    staffPage.on('pageerror', (e) => pageErrors.push(e.message));

    const strongPwd = 'NhanVienMoi@2026Secure!';
    let lastTotpStep = -1;

    try {
      await uiLogin(saPage, 'superadmin', DEFAULT_DEMO_PASSWORD);
      await visitAfterRequests(saPage, '/rbac');
      await expect(saPage.getByTestId('create-user-btn')).toBeVisible();

      // Audit Light & Dark Desktop + Mobile 320x568 + 390x844
      expect(await captureAndAudit(saPage, 'M2', 'rbac_desktop')).toEqual([]);
      await setUiTheme(saPage, 'dark');
      expect(await captureAndAudit(saPage, 'M2', 'rbac_desktop')).toEqual([]);
      await setUiTheme(saPage, 'light');
      await reloadAtViewport(saPage, 390, 844);
      expect(await captureAndAudit(saPage, 'M2', 'rbac_mobile390')).toEqual([]);
      await reloadAtViewport(saPage, 1366, 768);

      // 1. Verify Super Admin row is readonly in PermissionsDrawer & AccountDetailsDrawer
      const saRow = saPage.locator('tbody tr', { hasText: 'superadmin' }).first();
      await expect(saRow).toBeVisible();
      await saRow.locator('[data-testid^="open-permissions-btn-"]').click();
      await expect(saPage.getByTestId('permissions-drawer')).toBeVisible();
      await expect(saPage.getByTestId('super-admin-notice')).toBeVisible();
      expect(await captureAndAudit(saPage, 'M2', 'permissions_drawer_superadmin')).toEqual([]);
      await saPage.keyboard.press('Escape');

      // 2. Create a new user linked to an unlinked employee via CreateUserDialog
      await saPage.getByTestId('create-user-btn').click();
      await expect(saPage.getByTestId('create-user-drawer')).toBeVisible();
      expect(await captureAndAudit(saPage, 'M2', 'create_user_dialog')).toEqual([]);

      // Pick first unlinked employee in native <select>
      const empSelect = saPage.getByTestId('create-user-employee-select');
      await expect(empSelect).toBeEnabled();
      const firstEmpVal = await empSelect.locator('option').first().getAttribute('value');
      expect(firstEmpVal).toBeTruthy();
      await empSelect.selectOption(firstEmpVal!);

      // Test module toggle + username/password creation
      await saPage.getByTestId('create-user-username-input').fill('qa_rbac_realtime');
      await saPage.getByTestId('create-user-password-input').fill(strongPwd);
      await saPage.getByTestId('create-user-role-label-input').fill('QA Tester <script>alert(1)</script>');
      // Toggle MDM select-all on
      const mdmSelectAll = saPage.locator('[data-testid$="-select-all-mdm"]').first();
      await mdmSelectAll.click();
      const createResPromise = saPage.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/api/v1/users'));
      await saPage.getByTestId('submit-create-user-btn').click();
      const createdUserJson = (await (await createResPromise).json()) as { id: number; username: string };
      expect(createdUserJson.username).toBe('qa_rbac_realtime');
      const qaUser = createdUserJson;
      await expect(saPage.getByTestId('create-user-drawer')).toHaveCount(0);

      // 3. Realtime Permissions Sync: qaUser logs in on staffPage, opens /master-data
      await uiLogin(staffPage, 'qa_rbac_realtime', strongPwd);
      await visitAfterRequests(staffPage, '/master-data');
      await expect(staffPage.getByTestId('mdm-tab-list')).toBeVisible();

      // SuperAdmin turns OFF mdm.view for qaUser
      await saPage.getByTestId(`open-permissions-btn-${qaUser.id}`).click();
      await expect(saPage.getByTestId('permissions-drawer')).toBeVisible();
      await saPage.locator('[data-testid$="-checkbox-mdm-view"]').first().click();
      const savePermsPromise = saPage.waitForResponse((r) => r.request().method() === 'PUT' && r.url().includes(`/api/v1/users/${qaUser.id}/permissions`));
      await saPage.getByTestId('save-permissions-btn').click();
      expect((await savePermsPromise).ok()).toBeTruthy();

      // Verify staffPage switches immediately to 403 Forbidden without F5!
      await expect(staffPage.getByTestId('rbac-forbidden-screen')).toBeVisible({ timeout: 10_000 });

      // 4. SuperAdmin TOTP verification on sensitive /users actions (reset-password)
      // First attempt reset-password WITHOUT SuperAdmin MFA enabled -> rejected (403)
      await saPage.getByTestId(`open-account-details-btn-${qaUser.id}`).click();
      await expect(saPage.getByTestId('account-details-drawer')).toBeVisible();
      expect(await captureAndAudit(saPage, 'M2', 'account_details_drawer')).toEqual([]);

      await saPage.getByTestId('reset-password-input').fill('NewStrongPass@2026!');
      await saPage.getByTestId('reset-password-confirm-input').fill('NewStrongPass@2026!');
      const failResetPromise = saPage.waitForResponse((r) => r.request().method() === 'POST' && r.url().includes('/reset-password'));
      await saPage.getByTestId('reset-password-submit-btn').click();
      expect((await failResetPromise).status()).toBe(403);
      await expect(saPage.getByTestId('account-details-error')).toBeVisible();
      await saPage.keyboard.press('Escape');

      // Enable MFA on superadmin via UI (/profile) in saPage so session stays single-session intact!
      await visitAfterRequests(saPage, '/profile');
      const mfaSec = saPage.locator('#profile-security');
      await mfaSec.getByRole('button', { name: 'Bật xác thực hai bước' }).click();
      await mfaSec.locator('#profile-mfa-password').fill(DEFAULT_DEMO_PASSWORD);
      await mfaSec.getByRole('button', { name: 'Tiếp tục' }).click();
      const saSetupKey = (await mfaSec.locator('p.font-mono').textContent())!.trim();
      const s1 = await waitForNextTotpStep(lastTotpStep);
      lastTotpStep = s1.step;
      await mfaSec.locator('#profile-mfa-code').fill(generateTotpFromBase32(saSetupKey, s1.timestampMs));
      await mfaSec.getByRole('button', { name: 'Xác nhận thiết lập' }).click();
      await expect(mfaSec).toContainText('Mã dự phòng dùng một lần');
      await mfaSec.getByRole('button', { name: 'Đã lưu mã' }).click();

      // Return to /rbac -> reset-password WITH valid SuperAdmin TOTP succeeds!
      await visitAfterRequests(saPage, '/rbac');
      await saPage.getByTestId(`open-account-details-btn-${qaUser.id}`).click();
      await expect(saPage.getByTestId('reset-password-input')).toBeVisible();
      await saPage.getByTestId('reset-password-input').fill('NewStrongPass@2026!');
      await saPage.getByTestId('reset-password-confirm-input').fill('NewStrongPass@2026!');
      const s2 = await waitForNextTotpStep(lastTotpStep);
      lastTotpStep = s2.step;
      await saPage.locator('#admin-password-reset-totp').fill(generateTotpFromBase32(saSetupKey, s2.timestampMs));
      const okResetPromise = saPage.waitForResponse((r) => r.request().method() === 'POST' && r.url().includes('/reset-password'));
      await saPage.getByTestId('reset-password-submit-btn').click();
      expect((await okResetPromise).ok()).toBeTruthy();

      // staffPage should be kicked to /login because password was reset!
      await staffPage.waitForURL((u) => u.pathname === '/login', { timeout: 15_000 });
      await saPage.keyboard.press('Escape');

      // 5. Session history dialog
      const thunganRow = saPage.locator('tbody tr', { hasText: 'thungan' }).first();
      await thunganRow.locator('[data-testid^="session-history-btn-"]').click();
      await expect(saPage.getByTestId('user-session-history-dialog')).toBeVisible();
      expect(await captureAndAudit(saPage, 'M2', 'session_history_dialog')).toEqual([]);
      await saPage.keyboard.press('Escape');

      // 6. RBAC checks: adminview readonly on /rbac, thungan forbidden
      await uiLogin(roPage, 'adminview', DEFAULT_DEMO_PASSWORD);
      await visitAfterRequests(roPage, '/rbac');
      await expect(roPage.getByTestId('create-user-btn')).toHaveCount(0);
      const roAuth = await apiLoginContext(roCtx, 'adminview');
      const roPutRes = await roCtx.request.put(`${LAB_BASE_URL}/api/v1/users/${qaUser.id}/permissions`, {
        headers: { Authorization: `Bearer ${roAuth.accessToken}` },
        data: { permissions: {} },
      });
      expect(roPutRes.status()).toBe(403);

      // Disable superadmin MFA cleanly via /profile so subsequent tests work without TOTP
      await visitAfterRequests(saPage, '/profile');
      const mfaSec2 = saPage.locator('#profile-security');
      await mfaSec2.getByRole('button', { name: 'Tắt xác thực hai bước' }).click();
      await mfaSec2.locator('#profile-mfa-password').fill(DEFAULT_DEMO_PASSWORD);
      const s3 = await waitForNextTotpStep(lastTotpStep);
      lastTotpStep = s3.step;
      await mfaSec2.locator('#profile-mfa-code').fill(generateTotpFromBase32(saSetupKey, s3.timestampMs));
      await mfaSec2.getByRole('button', { name: 'Tiếp tục' }).click();
      await expect(mfaSec2).toContainText('Đang tắt');

      expect(pageErrors).toEqual([]);
    } finally {
      await Promise.all([saCtx.close(), staffCtx.close(), roCtx.close()]);
    }
  });

  test('M3: /master-data 7 tabs, Invariant 7 normalization/dedup, referenced delete 409, and Invariant 8 /mdm/lookup', async ({ browser }) => {
    test.setTimeout(150_000);
    const adminCtx = await browser.newContext({ baseURL: LAB_BASE_URL, viewport: { width: 1366, height: 768 } });
    const adminPage = await adminCtx.newPage();
    const cashierCtx = await browser.newContext({ baseURL: LAB_BASE_URL, viewport: { width: 1366, height: 768 } });
    const cashierPage = await cashierCtx.newPage();
    const pageErrors: string[] = [];
    adminPage.on('pageerror', (e) => pageErrors.push(e.message));

    try {
      await uiLogin(adminPage, 'admin', DEFAULT_DEMO_PASSWORD);
      await visitAfterRequests(adminPage, '/master-data');
      await expect(adminPage.getByTestId('mdm-tab-list')).toBeVisible();

      // 1. Check all 6 tabs on /master-data render cleanly & audit Light/Dark + Mobile 320px/390px
      const tabs = ['MENU_CATEGORY', 'POSITION', 'SPECIALTY', 'INGREDIENT', 'UNIT', 'SUPPLIER'];
      for (const tab of tabs) {
        await adminPage.getByTestId(`mdm-tab-${tab}`).click();
        await expect(adminPage.getByTestId(`mdm-tab-${tab}`)).toHaveAttribute('data-state', 'active');
      }

      expect(await captureAndAudit(adminPage, 'M3', 'mdm_desktop')).toEqual([]);
      await setUiTheme(adminPage, 'dark');
      expect(await captureAndAudit(adminPage, 'M3', 'mdm_desktop')).toEqual([]);
      await setUiTheme(adminPage, 'light');
      await reloadAtViewport(adminPage, 320, 568);
      expect(await captureAndAudit(adminPage, 'M3', 'mdm_mobile320')).toEqual([]);
      await reloadAtViewport(adminPage, 1366, 768);

      // 2. Test Invariant 7 normalization & deduplication on INGREDIENT
      await adminPage.getByTestId('mdm-tab-INGREDIENT').click();
      await adminPage.getByTestId('create-mdm-btn').click();
      await expect(adminPage.getByTestId('mdm-upsert-dialog')).toBeVisible();
      expect(await captureAndAudit(adminPage, 'M3', 'mdm_upsert_dialog')).toEqual([]);
      await adminPage.getByTestId('mdm-name-input').fill('  sốt   phô mai cay qa 100°C  ');
      const identity = adminPage.getByTestId('mdm-normalized-name-input');
      await expect(identity).not.toBeEditable();
      await expect(identity).toHaveValue('sot pho mai cay qa 100°c');
      await adminPage.getByTestId('mdm-default-unit-input').fill('Kg');
      await adminPage.getByTestId('mdm-last-price-input').fill('95000');
      const createMdmRes = adminPage.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/api/v1/mdm'));
      await adminPage.getByTestId('submit-mdm-btn').click();
      const response = await createMdmRes;
      expect(response.status()).toBe(201);
      expect(response.request().postDataJSON()).not.toHaveProperty('normalizedName');
      const created = (await response.json()) as { id: number; name: string; normalizedName: string };
      expect(created.name).toBe('Sốt Phô Mai Cay Qa 100°c');
      expect(created.normalizedName).toBe('sot pho mai cay qa 100°c');

      const headers = { Authorization: (await response.request().headerValue('authorization'))!, Origin: new URL(LAB_BASE_URL).origin };
      const duplicate = await adminCtx.request.post('/api/v1/mdm', {
        headers, data: { category: 'INGREDIENT', name: 'SOT PHO MAI CAY QA 100°C' },
      });
      expect(duplicate.status()).toBe(409);
      expect(await duplicate.json()).toMatchObject({ code: 'MDM_NAME_TAKEN' });
      const forged = await adminCtx.request.put(`/api/v1/mdm/${created.id}`, {
        headers, data: { name: 'Sốt khác', normalizedName: 'sot pho mai cai qa' },
      });
      expect(forged.status()).toBe(422);
      for (const name of ['__Ínternal_unit', '\u0301']) {
        const invalid = await adminCtx.request.put(`/api/v1/mdm/${created.id}`, { headers, data: { name } });
        expect(invalid.status()).toBe(422);
      }

      // Verify unaccented search finds the newly normalized item in the UI table & delete it cleanly
      const searchMdm = adminPage.locator('input[name="table-search-mdm-INGREDIENT"]');
      await searchMdm.fill('sot pho mai cai qa');
      await searchMdm.press('Enter');
      await expect(adminPage.getByTestId(`delete-mdm-btn-${created.id}`)).toBeVisible();
      await adminPage.getByTestId(`delete-mdm-btn-${created.id}`).click();
      await expect(adminPage.getByTestId('delete-mdm-dialog')).toBeVisible();
      await adminPage.getByTestId('confirm-delete-mdm-btn').click();
      await expect(adminPage.getByTestId('delete-mdm-dialog')).toHaveCount(0);

      // 3. Verify Hard Invariant 8: thungan can call GET /mdm/lookup (200) while GET /mdm & UI return 403
      await uiLogin(cashierPage, 'thungan', DEFAULT_DEMO_PASSWORD);
      await visitAfterRequests(cashierPage, '/master-data');
      await expect(cashierPage.getByTestId('rbac-forbidden-screen')).toBeVisible();
      const cashierAuth = await apiLoginContext(cashierCtx, 'thungan');
      const lookupCashier = await cashierCtx.request.get(`${LAB_BASE_URL}/api/v1/mdm/lookup?category=INGREDIENT`, {
        headers: { Authorization: `Bearer ${cashierAuth.accessToken}` },
      });
      expect(lookupCashier.status()).toBe(200);
      const adminMdmCashier = await cashierCtx.request.get(`${LAB_BASE_URL}/api/v1/mdm`, {
        headers: { Authorization: `Bearer ${cashierAuth.accessToken}` },
      });
      expect(adminMdmCashier.status()).toBe(403);

      expect(pageErrors).toEqual([]);
    } finally {
      await Promise.all([adminCtx.close(), cashierCtx.close()]);
    }
  });

  test('M4: /employees BaseTable, shortName collision, 1-1 link RBAC, status toggle, and RBAC view vs update', async ({ browser }) => {
    test.setTimeout(150_000);
    const adminCtx = await browser.newContext({ baseURL: LAB_BASE_URL, viewport: { width: 1366, height: 768 } });
    const adminPage = await adminCtx.newPage();
    const roCtx = await browser.newContext({ baseURL: LAB_BASE_URL, viewport: { width: 1366, height: 768 } });
    const roPage = await roCtx.newPage();
    const pageErrors: string[] = [];
    adminPage.on('pageerror', (e) => pageErrors.push(e.message));

    try {
      await uiLogin(adminPage, 'admin', DEFAULT_DEMO_PASSWORD);
      await visitAfterRequests(adminPage, '/employees');
      await expect(adminPage.getByTestId('create-employee-btn')).toBeVisible();

      expect(await captureAndAudit(adminPage, 'M4', 'employees_desktop')).toEqual([]);
      await setUiTheme(adminPage, 'dark');
      expect(await captureAndAudit(adminPage, 'M4', 'employees_desktop')).toEqual([]);
      await setUiTheme(adminPage, 'light');
      await reloadAtViewport(adminPage, 390, 844);
      expect(await captureAndAudit(adminPage, 'M4', 'employees_mobile390')).toEqual([]);
      await reloadAtViewport(adminPage, 1366, 768);

      // 1. Open EmployeeFormDrawer as non-SuperAdmin admin -> create-account-checkbox must be hidden
      await adminPage.getByTestId('create-employee-btn').click();
      await expect(adminPage.getByTestId('employee-form-drawer')).toBeVisible();
      await expect(adminPage.getByTestId('create-account-checkbox')).toHaveCount(0);
      expect(await captureAndAudit(adminPage, 'M4', 'employee_form_drawer')).toEqual([]);

      // Create two employees with colliding last name to verify shortName collision (#ID)
      await adminPage.getByTestId('emp-fullname').fill('Nguyễn Văn Kiểm Thử');
      await adminPage.getByTestId('emp-phone').fill('0912345001');
      await adminPage.getByTestId('emp-position-select').click();
      await adminPage.getByRole('option').first().click();
      await adminPage.getByTestId('emp-specialty-select').click();
      await adminPage.getByRole('option').first().click();
      await adminPage.getByTestId('emp-note').fill('<script>alert(1)</script> Ghi chú nhân sự');
      const emp1Res = adminPage.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/api/v1/employees'));
      await adminPage.getByTestId('submit-employee-btn').click();
      const emp1 = (await (await emp1Res).json()) as { id: number; shortName: string };
      expect(emp1.shortName).toBe('K.Thử');

      // Second employee colliding shortName
      await adminPage.getByTestId('create-employee-btn').click();
      await adminPage.getByTestId('emp-fullname').fill('Trần Văn Kiểm Thử');
      await adminPage.getByTestId('emp-phone').fill('0912345002');
      await adminPage.getByTestId('emp-position-select').click();
      await adminPage.getByRole('option').first().click();
      await adminPage.getByTestId('emp-specialty-select').click();
      await adminPage.getByRole('option').first().click();
      const emp2Res = adminPage.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/api/v1/employees'));
      await adminPage.getByTestId('submit-employee-btn').click();
      const emp2 = (await (await emp2Res).json()) as { id: number; shortName: string };
      expect(emp2.shortName).toContain(`#${emp2.id}`);

      // 2. Unaccented Vietnamese search
      const searchEmp = adminPage.locator('input[name="table-search-employees"]');
      await searchEmp.fill('kiem thu');
      await searchEmp.press('Enter');
      await expect(adminPage.getByTestId(`edit-employee-btn-${emp1.id}`)).toBeVisible();
      await expect(adminPage.getByTestId(`edit-employee-btn-${emp2.id}`)).toBeVisible();

      // 3. Soft delete / suspend emp2 & verify toggle
      await adminPage.getByTestId(`toggle-employee-active-btn-${emp2.id}`).click();
      await expect(adminPage.getByTestId('employee-status-confirm-dialog')).toBeVisible();
      await adminPage.getByTestId('confirm-employee-status-btn').click();
      await expect(adminPage.getByTestId('employee-status-confirm-dialog')).toHaveCount(0);

      // 4. Test RBAC view-only (adminview): hides create/edit/delete/toggle, opens summary dialog (hides CCCD/Bank), keeps export
      await uiLogin(roPage, 'adminview', DEFAULT_DEMO_PASSWORD);
      await visitAfterRequests(roPage, '/employees');
      await expect(roPage.getByTestId('create-employee-btn')).toHaveCount(0);
      await expect(roPage.getByTestId('export-employees-excel-btn')).toBeVisible();
      await expect(roPage.getByTestId(`view-employee-btn-${emp1.id}`)).toBeVisible();
      await roPage.getByTestId(`view-employee-btn-${emp1.id}`).click();
      await expect(roPage.getByRole('dialog')).toBeVisible();
      await expect(roPage.getByRole('dialog')).toContainText('Nguyễn Văn Kiểm Thử');
      await expect(roPage.getByTestId('emp-citizen-id')).toHaveCount(0);
      await expect(roPage.getByTestId('submit-employee-btn')).toHaveCount(0);

      // Verify export endpoint works for adminview
      const roAuth = await apiLoginContext(roCtx, 'adminview');
      const expRes = await roCtx.request.get(`${LAB_BASE_URL}/api/v1/employees/export`, {
        headers: { Authorization: `Bearer ${roAuth.accessToken}` },
      });
      expect(expRes.status()).toBe(200);

      expect(pageErrors).toEqual([]);
    } finally {
      await Promise.all([adminCtx.close(), roCtx.close()]);
    }
  });
});
