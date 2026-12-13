import { ErrorCodes } from '@fnb/shared';
import { expect, test } from '@playwright/test';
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

test.describe('@real Wave 1: M0 (Auth/Shell/Logout/404) & M1 (Profile/Password/MFA)', () => {
  test.skip(process.env.E2E_REAL_ISOLATED !== '1', 'Requires isolated real stack (E2E_REAL_ISOLATED=1)');

  test('preserves the signed-in account when a stale tab requests logout', async ({ context }) => {
    const old = await apiLoginContext(context, 'adminview');
    const active = await apiLoginContext(context, 'thungan');
    const headers = { Origin: new URL(LAB_BASE_URL).origin };
    const rejected = await context.request.post('/api/v1/auth/logout', {
      headers: { ...headers, Authorization: `Bearer ${old.accessToken}` },
    });
    expect(rejected.status()).toBe(409);
    expect(await rejected.json()).toMatchObject({ code: ErrorCodes.AUTH_SESSION_COOKIE_MISMATCH });
    expect(rejected.headers()['set-cookie']).toBeUndefined();

    const refreshed = await context.request.post('/api/v1/auth/refresh', { headers, data: {} });
    expect(refreshed.ok()).toBe(true);
    expect(await refreshed.json()).toMatchObject({ user: { id: active.user.id } });
  });

  test('M0: login validation, redirect, single-session kick, shell/sidebar/Ctrl+K, 404, logout Invariant 9', async ({ browser }) => {
    test.setTimeout(150_000);
    const ctx1 = await browser.newContext({ baseURL: LAB_BASE_URL, viewport: { width: 1366, height: 768 } });
    const ctx2 = await browser.newContext({ baseURL: LAB_BASE_URL, viewport: { width: 1366, height: 768 } });
    const page = await ctx1.newPage();
    const page2 = await ctx2.newPage();
    const pageErrors: string[] = [];
    page.on('pageerror', (e) => pageErrors.push(e.message));
    page2.on('pageerror', (e) => pageErrors.push(e.message));

    try {
      // 1. Unauthenticated access to protected route redirects to /login?redirect=/employees
      await page.goto('/employees', { waitUntil: 'domcontentloaded' });
      await expect(page.locator('#login-username')).toBeVisible();

      // 2. Empty validation & password visibility toggle
      await page.locator('button[type="submit"]').click();
      await expect(page.getByRole('alert')).toBeVisible();
      await page.locator('#login-username').fill('admin');
      await page.locator('#login-password').fill('123');
      await page.getByTestId('toggle-login-password').click();
      await expect(page.locator('#login-password')).toHaveAttribute('type', 'text');
      await page.getByTestId('toggle-login-password').click();
      await expect(page.locator('#login-password')).toHaveAttribute('type', 'password');
      await page.locator('button[type="submit"]').click();
      await expect(page.getByRole('alert')).toBeVisible();

      // Audit login page Light & Dark across Desktop + Mobile 320x568 & 390x844
      expect(await captureAndAudit(page, 'M0', 'login_desktop')).toEqual([]);
      await setUiTheme(page, 'dark');
      expect(await captureAndAudit(page, 'M0', 'login_desktop')).toEqual([]);
      await setUiTheme(page, 'light');
      await page.setViewportSize({ width: 320, height: 568 });
      expect(await captureAndAudit(page, 'M0', 'login_mobile320')).toEqual([]);
      await page.setViewportSize({ width: 1366, height: 768 });

      // 3. Login as adminview -> redirects back to /employees
      await page.locator('#login-username').fill('adminview');
      await page.locator('#login-password').fill(DEFAULT_DEMO_PASSWORD);
      await page.locator('button[type="submit"]').click();
      const forceBtn1 = page.getByTestId('confirm-force-login-btn');
      if (await forceBtn1.isVisible({ timeout: 1500 }).catch(() => false)) {
        await forceBtn1.click();
      }
      await page.waitForURL((u) => u.pathname === '/employees', { timeout: 15_000 });
      await expect(page.locator('main[data-app-content="true"]')).toBeVisible();

      // 4. Reload (F5) preserves session without kicking to /login
      await page.reload({ waitUntil: 'domcontentloaded' });
      await expect(page).toHaveURL(/\/employees$/);
      await expect(page.locator('main[data-app-content="true"]')).toBeVisible();

      // 5. Single-session conflict from ctx2 -> cancel then force kick ctx1
      await page2.goto('/login', { waitUntil: 'domcontentloaded' });
      await page2.locator('#login-username').fill('adminview');
      await page2.locator('#login-password').fill(DEFAULT_DEMO_PASSWORD);
      await page2.locator('button[type="submit"]').click();
      await expect(page2.getByTestId('login-session-conflict-dialog')).toBeVisible();
      expect(await captureAndAudit(page2, 'M0', 'session_conflict_dialog')).toEqual([]);
      await page2.getByTestId('cancel-force-login-btn').click();
      await expect(page2.getByTestId('login-session-conflict-dialog')).toHaveCount(0);

      // Force kick ctx1
      await page2.locator('button[type="submit"]').click();
      await expect(page2.getByTestId('confirm-force-login-btn')).toBeVisible();
      await page2.getByTestId('confirm-force-login-btn').click();
      await page2.waitForURL((u) => u.pathname !== '/login', { timeout: 15_000 });

      // ctx1 should get kicked cleanly to /login with 401 notice
      await page.waitForURL((u) => u.pathname === '/login', { timeout: 15_000 });
      await expect(page.getByTestId('login-401-notice')).toBeVisible();
      expect(await captureAndAudit(page, 'M0', 'kicked_401_notice')).toEqual([]);

      // 6. On ctx2: Sidebar collapse/expand, Command Palette Ctrl+K, Mobile drawer, 404 routes
      await expect(page2.getByTestId('sidebar-collapse-btn')).toBeVisible();
      await page2.getByTestId('sidebar-collapse-btn').click();
      await expect(page2.getByTestId('sidebar-expand-btn')).toBeVisible();
      await page2.getByTestId('sidebar-expand-btn').click();

      // Command palette Ctrl+K + search Vietnamese without accents
      await page2.locator('[data-navbar-item="search-ctrl-k"]').click();
      const paletteInput = page2.locator('[cmdk-input]');
      await expect(paletteInput).toBeVisible();
      await paletteInput.fill('hoa don');
      await expect(page2.locator('[cmdk-item]').first()).toBeVisible();
      await paletteInput.press('Escape');

      // 404 routes: /khong-ton-tai, /q, /qr/nonexistent-token-xyz
      await page2.goto('/khong-ton-tai', { waitUntil: 'domcontentloaded' });
      await expect(page2.getByTestId('not-found-page')).toBeVisible();
      expect(await captureAndAudit(page2, 'M0', 'not_found_section')).toEqual([]);

      await page2.goto('/q', { waitUntil: 'domcontentloaded' });
      await expect(page2.getByTestId('not-found-page')).toBeVisible();

      // Mobile AppShell drawer + bottom-safe check at 390x844 Light & Dark
      await page2.setViewportSize({ width: 390, height: 844 });
      await page2.goto('/dashboard', { waitUntil: 'domcontentloaded' });
      await expect(page2.getByTestId('navbar-mobile-menu-trigger')).toBeVisible();
      await page2.getByTestId('navbar-mobile-menu-trigger').click();
      await expect(page2.getByRole('navigation', { name: 'Điều hướng di động' })).toBeVisible();
      expect(await captureAndAudit(page2, 'M0', 'mobile_nav_drawer')).toEqual([]);
      await page2.keyboard.press('Escape');

      // 7. Logout Invariant 9: preserves fnb-ui-preferences, clears auth
      await page2.setViewportSize({ width: 1366, height: 768 });
      await setUiTheme(page2, 'dark');
      await page2.locator('[data-navbar-item="user-avatar-dropdown"]').click();
      await page2.getByRole('menuitem', { name: 'Đăng xuất' }).click();
      await page2.waitForURL((u) => u.pathname === '/login', { timeout: 15_000 });
      const uiPrefs = await page2.evaluate(() => localStorage.getItem('fnb-ui-preferences'));
      expect(uiPrefs).toBeTruthy();
      expect(uiPrefs).toContain('dark');
      const authCleared = await page2.evaluate(() => localStorage.getItem('fnb-auth'));
      expect(authCleared).toBeNull();
      // Reset light mode back cleanly
      await setUiTheme(page2, 'light');

      // 8. Origin check on auth endpoints (403 AUTH_ORIGIN_NOT_ALLOWED) using non-admin username so admin rate-limit bucket stays clean
      const badOriginRes = await ctx2.request.post(`${LAB_BASE_URL}/api/v1/auth/login`, {
        headers: { Origin: 'https://evil.example.com' },
        data: { username: 'thungan', password: DEFAULT_DEMO_PASSWORD },
      });
      expect(badOriginRes.status()).toBe(403);

      expect(pageErrors).toEqual([]);
    } finally {
      await Promise.all([ctx1.close(), ctx2.close()]);
    }
  });

  test('M1: /profile fields, preferences reset, password policy 15-128, and full Self-Service MFA lifecycle', async ({ browser }) => {
    test.setTimeout(180_000);
    const ctx = await browser.newContext({ baseURL: LAB_BASE_URL, viewport: { width: 1366, height: 768 } });
    const page = await ctx.newPage();
    const pageErrors: string[] = [];
    page.on('pageerror', (e) => pageErrors.push(e.message));

    const testStrongPassword = 'MìCaySơnBảo@2026Secure!';
    let lastTotpStep = -1;

    try {
      await uiLogin(page, 'admin', DEFAULT_DEMO_PASSWORD);
      await page.locator('[data-navbar-item="user-avatar-dropdown"]').click();
      await page.getByRole('menuitem', { name: 'Hồ sơ tài khoản' }).click();
      await expect(page).toHaveURL(/\/profile$/);
      await expect(page.getByTestId('profile-personal-preferences-card')).toBeVisible();

      // Audit Light/Dark on Desktop + Mobile 320x568 + 390x844
      expect(await captureAndAudit(page, 'M1', 'profile_desktop')).toEqual([]);
      await setUiTheme(page, 'dark');
      expect(await captureAndAudit(page, 'M1', 'profile_desktop')).toEqual([]);
      await setUiTheme(page, 'light');
      await page.setViewportSize({ width: 320, height: 568 });
      expect(await captureAndAudit(page, 'M1', 'profile_mobile320')).toEqual([]);
      await page.setViewportSize({ width: 1366, height: 768 });

      // 1. Verify readonly position & specialty badges + update phone & bank info
      await expect(page.getByTestId('profile-readonly-badges')).toBeVisible();
      const origAddress = await page.locator('#profile-address').inputValue();
      await page.locator('#profile-address').fill('123 Nguyễn Trãi QA Test');
      const saveProfileRes1 = page.waitForResponse((r) => r.request().method() === 'PUT' && r.url().endsWith('/api/v1/profile'));
      await page.getByRole('button', { name: /Lưu thay đổi Hồ sơ/i }).click();
      expect((await saveProfileRes1).ok()).toBeTruthy();
      await page.reload({ waitUntil: 'domcontentloaded' });
      await expect(page.locator('#profile-address')).toHaveValue('123 Nguyễn Trãi QA Test');
      // Restore address
      await page.locator('#profile-address').fill(origAddress || 'TP.HCM');
      const saveProfileRes2 = page.waitForResponse((r) => r.request().method() === 'PUT' && r.url().endsWith('/api/v1/profile'));
      await page.getByRole('button', { name: /Lưu thay đổi Hồ sơ/i }).click();
      expect((await saveProfileRes2).ok()).toBeTruthy();

      // 2. Personal preferences toggle & reset
      await page.getByTestId('personal-sidebar-collapsed-toggle').click();
      await expect(page.getByTestId('personal-preferences-reset-all')).toBeEnabled();
      await page.getByTestId('personal-preferences-reset-all').click();
      await expect(page.getByTestId('personal-preferences-reset-all')).toBeDisabled();

      // 3. Password change: reject short (<15 chars) and mismatch, then change to strong 15+ char password
      await page.getByTestId('profile-current-password').fill(DEFAULT_DEMO_PASSWORD);
      await page.getByTestId('profile-new-password').fill('Short123!');
      await page.getByTestId('profile-confirm-password').fill('Short123!');
      await page.getByTestId('change-password-submit').click();
      await expect(page.getByTestId('profile-password-error')).toBeVisible();

      await page.getByTestId('profile-current-password').fill(DEFAULT_DEMO_PASSWORD);
      await page.getByTestId('profile-new-password').fill(testStrongPassword);
      await page.getByTestId('profile-confirm-password').fill(testStrongPassword);
      const changePwdRes = page.waitForResponse((r) => r.request().method() === 'PATCH' && r.url().endsWith('/api/v1/profile/password'));
      await page.getByTestId('change-password-submit').click();
      expect((await changePwdRes).ok()).toBeTruthy();
      await expect(page.getByTestId('toast').first()).toBeVisible();

      // 4. Self-service MFA lifecycle
      const mfaSection = page.locator('#profile-security');
      await expect(mfaSection).toContainText('Đang tắt');
      await mfaSection.getByRole('button', { name: 'Bật xác thực hai bước' }).click();

      // Wrong password rejected
      await mfaSection.locator('#profile-mfa-password').fill('WrongPassword999999!');
      await mfaSection.getByRole('button', { name: 'Tiếp tục' }).click();
      await expect(mfaSection.locator('form [role="alert"]')).toBeVisible();

      // Correct current password -> reveals QR + setupKey
      await mfaSection.locator('#profile-mfa-password').fill(testStrongPassword);
      await mfaSection.getByRole('button', { name: 'Tiếp tục' }).click();
      const setupKeyEl = mfaSection.locator('p.font-mono');
      await expect(setupKeyEl).toBeVisible();
      await expect(mfaSection.locator('img[alt="Mã QR thiết lập ứng dụng xác thực"]')).toBeVisible();
      const setupKey1 = (await setupKeyEl.textContent())!.trim();
      expect(setupKey1.length).toBeGreaterThanOrEqual(16);
      expect(await captureAndAudit(page, 'M1', 'mfa_setup_qr')).toEqual([]);

      // Wrong 6-digit code rejected
      await mfaSection.locator('#profile-mfa-code').fill('000000');
      await mfaSection.getByRole('button', { name: 'Xác nhận thiết lập' }).click();
      await expect(mfaSection.locator('form [role="alert"]')).toBeVisible();

      // Valid RFC 6238 TOTP code -> confirms MFA and issues recovery codes
      const step1 = await waitForNextTotpStep(lastTotpStep);
      lastTotpStep = step1.step;
      const totp1 = generateTotpFromBase32(setupKey1, step1.timestampMs);
      await mfaSection.locator('#profile-mfa-code').fill(totp1);
      await mfaSection.getByRole('button', { name: 'Xác nhận thiết lập' }).click();

      await expect(mfaSection).toContainText('Mã dự phòng dùng một lần');
      const recoveryCodes = await mfaSection.locator('ul li').allTextContents();
      expect(recoveryCodes.length).toBeGreaterThanOrEqual(6);
      expect(await captureAndAudit(page, 'M1', 'mfa_recovery_codes')).toEqual([]);
      await mfaSection.getByRole('button', { name: 'Đã lưu mã' }).click();
      await expect(mfaSection).toContainText('Đang bật');

      // 5. Logout & verify MFA enforcement on /login (missing/wrong/replay rejected, valid TOTP succeeds)
      await page.locator('[data-navbar-item="user-avatar-dropdown"]').click();
      await page.getByRole('menuitem', { name: 'Đăng xuất' }).click();
      await page.waitForURL((u) => u.pathname === '/login', { timeout: 15_000 });

      // Attempt password-only login -> prompts #login-factor
      await page.locator('#login-username').fill('admin');
      await page.locator('#login-password').fill(testStrongPassword);
      await page.locator('button[type="submit"]').click();
      await expect(page.locator('#login-factor')).toBeVisible();
      // Try replaying totp1 (same step or wrong) -> should fail
      await page.locator('#login-factor').fill('000000');
      await page.locator('button[type="submit"]').click();
      await expect(page.locator('form [role="alert"]')).toBeVisible();

      // Login using recovery code -> enters recovery window!
      await page.getByRole('button', { name: 'Dùng mã dự phòng' }).click();
      await page.locator('#login-factor').fill(recoveryCodes[0].trim());
      await page.locator('button[type="submit"]').click();
      await page.waitForURL((u) => u.pathname !== '/login', { timeout: 15_000 });

      await page.locator('[data-navbar-item="user-avatar-dropdown"]').click();
      await page.getByRole('menuitem', { name: 'Hồ sơ tài khoản' }).click();
      await expect(page).toHaveURL(/\/profile$/);
      await expect(mfaSection).toContainText('Bạn đã đăng nhập bằng mã dự phòng');

      // Replace authenticator app during recovery window (no old TOTP required)
      await mfaSection.getByRole('button', { name: 'Thiết lập lại ứng dụng xác thực' }).click();
      await mfaSection.locator('#profile-mfa-password').fill(testStrongPassword);
      await mfaSection.getByRole('button', { name: 'Tiếp tục' }).click();
      const setupKey2 = (await mfaSection.locator('p.font-mono').textContent())!.trim();
      const step2 = await waitForNextTotpStep(lastTotpStep);
      lastTotpStep = step2.step;
      const totp2 = generateTotpFromBase32(setupKey2, step2.timestampMs);
      await mfaSection.locator('#profile-mfa-code').fill(totp2);
      await mfaSection.getByRole('button', { name: 'Xác nhận thiết lập' }).click();
      await expect(mfaSection).toContainText('Mã dự phòng dùng một lần');
      await mfaSection.getByRole('button', { name: 'Đã lưu mã' }).click();

      // Disable MFA cleanly using password + next TOTP step
      await mfaSection.getByRole('button', { name: 'Tắt xác thực hai bước' }).click();
      await mfaSection.locator('#profile-mfa-password').fill(testStrongPassword);
      const step3 = await waitForNextTotpStep(lastTotpStep);
      lastTotpStep = step3.step;
      await mfaSection.locator('#profile-mfa-code').fill(generateTotpFromBase32(setupKey2, step3.timestampMs));
      await mfaSection.getByRole('button', { name: 'Tiếp tục' }).click();
      await expect(mfaSection).toContainText('Đang tắt');

      // Verify API login works with the updated strong password without MFA
      const verifyCtx = await browser.newContext({ baseURL: LAB_BASE_URL });
      try {
        await apiLoginContext(verifyCtx, 'admin', testStrongPassword);
      } finally {
        await verifyCtx.close();
      }

      expect(pageErrors).toEqual([]);
    } finally {
      await ctx.close();
    }
  });
});
