import { expect, test, type Page } from '@playwright/test';

import { setupMockApi } from './fixtures/api-mock';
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

function filterBlocking(violations: Awaited<ReturnType<typeof auditPageLayout16>>) {
  return violations.filter((v) => BLOCKING_LAYOUT_RULES.has(v.rule));
}

async function setupUpdateBannerHarness(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const attach = () => {
      if (document.querySelector('script[data-fnb-e2e-entry="true"]')) return;
      const s = document.createElement('script');
      s.type = 'application/x-fnb-entry';
      s.setAttribute('data-fnb-e2e-entry', 'true');
      s.src = '/assets/index-matrix-v1.js';
      (document.head || document.documentElement).appendChild(s);
    };
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', attach, { once: true });
    } else {
      attach();
    }
  });

  await page.route('**/index.html', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: '<!doctype html><html><head><script type="module" crossorigin src="/assets/index-matrix-v2.js"></script></head><body><div id="root"></div></body></html>',
    });
  });
}

test.describe('Deploy Resilience — Full-Size 38-Viewport Responsive Matrix & Display Scale (Light + Dark)', () => {
  test('audits /dashboard, /pos, /pos/touch with persistent update banner and /login version-mismatch alert across viewports, themes, and scales', async ({
    page,
    isMobile,
  }) => {
    test.setTimeout(300_000);

    await setupUpdateBannerHarness(page);
    await setupMockApi(page, { authenticated: true });

    const viewportsToAudit = isMobile
      ? FULL_RESPONSIVE_VIEWPORTS.filter((vp) => vp.segment === 'phone')
      : FULL_RESPONSIVE_VIEWPORTS;
    const failures: string[] = [];

    const auditSurface = async (surfaceName: string, viewports = viewportsToAudit) => {
      for (const theme of ['light', 'dark'] as const) {
        await setUiTheme(page, theme);
        for (const vp of viewports) {
          await page.setViewportSize({ width: vp.width, height: vp.height });
          const violations = filterBlocking(
            await auditPageLayout16(page, { checkTouchTargets: false }),
          );
          for (const v of violations) {
            failures.push(
              `${surfaceName} [${theme} ${vp.name} ${vp.width}x${vp.height}]: ${v.rule} ${v.selector} ${v.detail}`,
            );
          }
        }
      }
    };

    const auditDisplayScales = async (surfaceName: string) => {
      if (isMobile) return;
      for (const theme of ['light', 'dark'] as const) {
        await setUiTheme(page, theme);
        for (const vp of DISPLAY_SCALE_REPRESENTATIVE_VIEWPORTS.slice(0, 3)) {
          await page.setViewportSize({ width: vp.width, height: vp.height });
          for (const scale of DISPLAY_SCALE_LEVELS) {
            await page.evaluate((pct) => {
              document.documentElement.style.setProperty('--page-zoom', String(pct / 100));
            }, scale);
            const violations = filterBlocking(
              await auditPageLayout16(page, { checkTouchTargets: false }),
            );
            for (const v of violations) {
              failures.push(
                `${surfaceName} [${theme} ${vp.width}x${vp.height} scale=${scale}%]: ${v.rule} ${v.selector} ${v.detail}`,
              );
            }
          }
        }
      }
      await page.evaluate(() => {
        document.documentElement.style.removeProperty('--page-zoom');
      });
    };

    // 1. /dashboard with app-update-available-banner visible
    await page.setViewportSize({ width: 1366, height: 800 });
    await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('[data-app-content="true"]')).toBeVisible();
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(page.getByTestId('app-update-available-banner')).toBeVisible();
    await auditSurface('Dashboard Update Banner');
    await auditDisplayScales('Dashboard Update Banner');

    // 2. /pos with app-update-available-banner visible
    await page.setViewportSize({ width: 1366, height: 800 });
    await page.goto('/pos', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('[data-app-content="true"]')).toBeVisible();
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(page.getByTestId('app-update-available-banner')).toBeVisible();
    await auditSurface('POS Desktop Update Banner');
    await auditDisplayScales('POS Desktop Update Banner');

    // 3. /pos/touch with app-update-available-banner visible
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.goto('/pos/touch', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('[data-app-content="true"]')).toBeVisible();
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(page.getByTestId('app-update-available-banner')).toBeVisible();
    await auditSurface('Touch POS Update Banner');
    await auditDisplayScales('Touch POS Update Banner');

    // 4. /login with friendly version-mismatch error visible (unauthenticated route mock)
    await page.route('**/api/v1/auth/refresh', async (route) =>
      route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({ code: 'AUTH_TOKEN_MISSING', message: 'Chưa đăng nhập' }),
      }),
    );
    await page.route('**/api/v1/auth/login', async (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ accessToken: '', user: { broken: true } }),
      }),
    );
    await page.route('**/index.html', async (route) =>
      route.fulfill({ status: 500, contentType: 'text/plain', body: 'Error' }),
    );
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.goto('/login', { waitUntil: 'domcontentloaded' });
    await page.getByLabel('Tên đăng nhập').fill('admin');
    await page.getByRole('textbox', { name: 'Mật khẩu' }).fill('Password@123');
    await page.getByRole('button', { name: 'Đăng nhập Quầy POS' }).click();
    await expect(page.getByRole('alert')).toContainText('Phiên bản trình duyệt đã cũ');
    await auditSurface('Login Friendly Mismatch Alert', viewportsToAudit.slice(0, 12));

    expect(failures, failures.join('\n')).toEqual([]);
  });
});
