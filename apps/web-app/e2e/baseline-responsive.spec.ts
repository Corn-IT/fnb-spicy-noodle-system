import * as fs from 'node:fs';
import { expect, test } from '@playwright/test';

import { MOCK_QR_TOKEN, setupMockApi } from './fixtures/api-mock';
import { auditPageLayout, RESPONSIVE_VIEWPORTS, type LayoutViolation } from './utils/layout-assertions';

const PAGES_TO_AUDIT = [
  { path: '/login', ready: '#login-username', authenticated: false },
  { path: '/pos', ready: '[data-testid="table-card-1"]' },
  { path: '/settings', ready: '[data-testid="input-store-name"]' },
  { path: '/menu', ready: '[data-testid="menu-management-page"]' },
  { path: '/invoices', ready: '[data-testid="invoices-page"]' },
  { path: `/q/${MOCK_QR_TOKEN}`, ready: '[data-testid="qr-product-grid"]', authenticated: false },
];

test.describe('Baseline responsive audit (100% scale)', () => {
  test('collect layout violations across key screens and viewports', async ({ page, browser, baseURL }, testInfo) => {
    test.setTimeout(180_000);
    await setupMockApi(page);
    const guestContext = await browser.newContext({ baseURL });
    const guest = await guestContext.newPage();
    await setupMockApi(guest, { authenticated: false });

    const report: Array<{
      page: string;
      viewport: string;
      violations: LayoutViolation[];
    }> = [];

    for (const target of PAGES_TO_AUDIT) {
      const targetPage = target.authenticated === false ? guest : page;
      for (const vp of RESPONSIVE_VIEWPORTS) {
        await targetPage.setViewportSize({ width: vp.width, height: vp.height });
        await targetPage.goto(target.path, { waitUntil: 'domcontentloaded' });
        await expect(targetPage.locator(target.ready), `${target.path} at ${vp.name}`).toBeVisible();

        const violations = await auditPageLayout(targetPage, {
          checkTouchTargets: vp.isTouch,
        });

        if (violations.length > 0) {
          report.push({
            page: target.path,
            viewport: `${vp.name} (${vp.width}x${vp.height})`,
            violations,
          });
        }
      }
    }
    await guestContext.close();

    const outPath = testInfo.outputPath('baseline-audit-output.json');
    fs.writeFileSync(outPath, JSON.stringify(report, null, 2), 'utf8');
    await testInfo.attach('baseline-audit', { path: outPath, contentType: 'application/json' });
    // Baseline collector succeeds while outputting findings for report & hotfix tracking
    expect(fs.existsSync(outPath)).toBe(true);
  });
});
