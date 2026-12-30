import { devices, expect, test } from '@playwright/test';
import { captureAndAudit, setUiTheme, uiLogin } from '../utils/real-stack-helpers';
import { auditPageLayout16 } from '../utils/layout-assertions';

async function getFirstQrPathFromUi(page: import('@playwright/test').Page): Promise<string | null> {
  await page.evaluate(() => {
    window.history.pushState({}, '', '/pos');
    window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
  });
  await page.waitForFunction(() => window.location.pathname === '/pos', null, { timeout: 10_000 });
  await page.getByTestId('open-table-manager-btn').click();
  await expect(page.getByTestId('table-manage-dialog')).toBeVisible();
  const qrLinkText =
    (await page.locator('[data-testid="table-manage-dialog"] button[title*="sao chép"]').first().textContent())?.trim() ??
    '';
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('table-manage-dialog')).toBeHidden();
  return qrLinkText.startsWith('/q/') ? qrLinkText : null;
}

test.describe('Wave 12 Cross-Engine Responsive Closure (Chromium Android + WebKit iOS/iPad)', () => {
  test.skip(process.env.E2E_REAL_ISOLATED !== '1', 'Requires isolated real stack (E2E_REAL_ISOLATED=1)');
  test('12D: Guest QR, Touch POS Dark Mode, Popover & Dialogs pass Rules 1–16 on active engine (WebKit / Chromium)', async ({
    page,
  }, testInfo) => {
    test.setTimeout(120_000);
    // 1 login only per project (rotate between superadmin / admin across projects)
    const uiRole = testInfo.project.name === 'webkit-tablet' ? 'admin' : 'superadmin';
    await uiLogin(page, uiRole);
    await setUiTheme(page, 'dark');

    await page.getByTestId('mobile-alerts-menu-trigger').click();
    await expect(page.getByTestId('mobile-alerts-popover')).toBeVisible();
    const popV = await auditPageLayout16(page, { checkTouchTargets: testInfo.project.name !== 'chromium-desktop' });
    expect(popV, `[${testInfo.project.name}] MobileAlertsPopover: ${JSON.stringify(popV)}`).toEqual([]);
    await page.keyboard.press('Escape');

    for (const touchPath of ['/pos/touch', '/pos/touch/hub', '/pos/touch/stock-status']) {
      await page.evaluate((p) => {
        window.history.pushState({}, '', p);
        window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
      }, touchPath);
      await page.waitForFunction((p) => window.location.pathname === p, touchPath, { timeout: 10_000 });
      await page.waitForLoadState('networkidle').catch(() => {});
      await page.waitForTimeout(200);
      const tV = await auditPageLayout16(page, { checkTouchTargets: true });
      expect(tV, `[${testInfo.project.name}] ${touchPath} (dark): ${JSON.stringify(tV)}`).toEqual([]);
    }
    await captureAndAudit(page, 'W12', `cross_engine_${testInfo.project.name}_touch_hub`);

    // Grab Guest QR path via UI & inspect Light + Dark ModifierSelectorSheet
    const qrPath = await getFirstQrPathFromUi(page);
    expect(qrPath).toBeTruthy();
    await page.goto(qrPath!);
    await expect(page.getByTestId('qr-product-grid')).toBeVisible();
    const guestLightV = await auditPageLayout16(page, { checkTouchTargets: true });
    expect(guestLightV, `[${testInfo.project.name}] Guest QR light: ${JSON.stringify(guestLightV)}`).toEqual([]);

    const modCard = page.locator('[data-testid^="qr-product-card-"]').first();
    await modCard.click();
    if (await page.getByTestId('modifier-selector-sheet').isVisible({ timeout: 1500 }).catch(() => false)) {
      await setUiTheme(page, 'dark');
      const sheetV = await auditPageLayout16(page, { checkTouchTargets: true });
      expect(sheetV, `[${testInfo.project.name}] ModifierSheet dark: ${JSON.stringify(sheetV)}`).toEqual([]);
      await page.keyboard.press('Escape');
    }
    await setUiTheme(page, 'light');
  });

  test('12E: Phone profiles audit Touch POS, Dashboard and Guest QR on their browser engines', async ({
    browser,
    browserName,
  }, testInfo) => {
    test.skip(testInfo.project.name === 'chromium-mobile', 'The Chromium desktop project creates the Pixel 7 context.');
    test.setTimeout(90_000);
    const profile = browserName === 'webkit' ? 'iPhone 13' : 'Pixel 7';
    const mobileContext = await browser.newContext({ ...devices[profile] });
    try {
      const page = await mobileContext.newPage();

      await uiLogin(page, 'admin');
      await setUiTheme(page, 'dark');
      for (const p of ['/pos/touch', '/pos/touch/hub', '/dashboard']) {
        await page.evaluate((target) => {
          window.history.pushState({}, '', target);
          window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
        }, p);
        await page.waitForFunction((target) => window.location.pathname === target, p, { timeout: 10_000 });
        await page.waitForLoadState('networkidle').catch(() => {});
        await page.waitForTimeout(200);
        const violations = await auditPageLayout16(page, { checkTouchTargets: true });
        expect(violations, `${profile} ${p} (dark): ${JSON.stringify(violations)}`).toEqual([]);
      }
      await captureAndAudit(page, 'W12', `${browserName}_phone_touch_dark`);

      const qrPath = await getFirstQrPathFromUi(page);
      expect(qrPath).toBeTruthy();
      await page.goto(qrPath!);
      await expect(page.getByTestId('qr-product-grid')).toBeVisible();
      const violations = await auditPageLayout16(page, { checkTouchTargets: true });
      expect(violations, `${profile} Guest QR: ${JSON.stringify(violations)}`).toEqual([]);
    } finally {
      await mobileContext.close();
    }
  });
});
