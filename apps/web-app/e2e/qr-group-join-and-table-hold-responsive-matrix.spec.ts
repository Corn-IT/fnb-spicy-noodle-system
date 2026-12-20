import { expect, test, type Page } from '@playwright/test';

import {
  MOCK_TABLE_10_QR_TOKEN,
  createStory24And25MockController,
} from './fixtures/qr-group-join-and-table-hold-mock';
import {
  auditPageLayout16,
  DISPLAY_SCALE_LEVELS,
  DISPLAY_SCALE_REPRESENTATIVE_VIEWPORTS,
  FULL_RESPONSIVE_VIEWPORTS,
} from './utils/layout-assertions';
import { setUiTheme } from './utils/real-stack-helpers';

async function setDisplayScale(page: Page, scale: number): Promise<void> {
  await page.evaluate((targetScale) => {
    const raw = localStorage.getItem('fnb-ui-preferences');
    let parsed: Record<string, unknown> = {};
    if (raw) {
      try {
        parsed = JSON.parse(raw);
      } catch {}
    }
    const state = (parsed.state as Record<string, unknown> | undefined) ?? parsed;
    state.userDisplayScale = { globalPercent: targetScale, perPath: {} };
    if (parsed.state) parsed.state = state;
    else parsed = state;
    localStorage.setItem('fnb-ui-preferences', JSON.stringify(parsed));
  }, scale);
}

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

function filterBlockingViolations(violations: Awaited<ReturnType<typeof auditPageLayout16>>) {
  return violations.filter((v) => BLOCKING_LAYOUT_RULES.has(v.rule));
}

async function auditViewports(
  page: Page,
  surfaceName: string,
  viewports: typeof FULL_RESPONSIVE_VIEWPORTS,
  themes: readonly ('light' | 'dark')[],
  failures: string[],
) {
  for (const theme of themes) {
    await setUiTheme(page, theme);
    for (const vp of viewports) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      const violations = filterBlockingViolations(
        await auditPageLayout16(page, { checkTouchTargets: false }),
      );
      for (const v of violations) {
        failures.push(
          `${surfaceName} [${theme} ${vp.name} ${vp.width}x${vp.height}]: ${v.rule} ${v.selector} ${v.detail}`,
        );
      }
    }
  }
}

test.describe('Stories 24 & 25 — Full 38-Viewport Responsive Matrix & 4 Display Scales', () => {
  test('audits Story 24/25 QR surfaces across FULL_RESPONSIVE_VIEWPORTS in Light + Dark', async ({
    page,
    isMobile,
  }) => {
    test.setTimeout(300_000);
    const viewports = isMobile
      ? FULL_RESPONSIVE_VIEWPORTS.filter((vp) => vp.segment === 'phone')
      : FULL_RESPONSIVE_VIEWPORTS;
    const failures: string[] = [];

    // 1. QR Group-Join Banner (within window)
    const ctrl1 = createStory24And25MockController({
      initialNowMs: Date.UTC(2026, 11, 17, 12, 0, 0),
      groupJoinWindowMinutes: 15,
    });
    const order1 = ctrl1.seedTableOrder({ tableId: 10, status: 'PENDING', kitchenStatus: 'NEW' });
    order1.createdAt = new Date(ctrl1.getNowMs()).toISOString();
    ctrl1.advanceMinutes(3);
    await page.clock.install({ time: ctrl1.getNowMs() });
    await ctrl1.attachToPage(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/q/${MOCK_TABLE_10_QR_TOKEN}`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('qr-group-join-banner')).toBeVisible();
    await auditViewports(page, 'S24 QR Group-Join Banner', viewports, ['light', 'dark'], failures);

    // 2. QR Occupied Choice Sheet + Active Order Hint (outside window)
    const ctrl2 = createStory24And25MockController({
      initialNowMs: Date.UTC(2026, 11, 17, 12, 0, 0),
      groupJoinWindowMinutes: 15,
    });
    const order2 = ctrl2.seedTableOrder({ tableId: 10, status: 'PENDING', kitchenStatus: 'NEW' });
    order2.createdAt = new Date(ctrl2.getNowMs()).toISOString();
    ctrl2.advanceMinutes(20);
    await page.clock.setFixedTime(ctrl2.getNowMs());
    await ctrl2.attachToPage(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/q/${MOCK_TABLE_10_QR_TOKEN}`, { waitUntil: 'domcontentloaded' });
    await page.getByTestId('qr-product-card-3').click();
    await page.getByTestId('confirm-modifier-btn').click();
    await page.getByTestId('qr-submit-order-btn').click();
    await expect(page.getByTestId('qr-occupied-active-order-hint')).toBeVisible();
    await auditViewports(
      page,
      'S24 QR Choice Sheet + Hint',
      viewports,
      ['light', 'dark'],
      failures,
    );

    // 3. QR Dine-In Held Paid Banner (clear Step 2 draft cart & modal state first)
    const ctrl3 = createStory24And25MockController({
      initialNowMs: Date.UTC(2026, 11, 19, 10, 0, 0),
    });
    const heldOrder = ctrl3.seedHeldTableOrder({
      tableId: 10,
      paidAtIso: new Date(ctrl3.getNowMs() - 10 * 60_000).toISOString(),
    });
    await ctrl3.attachToPage(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(
      ({ qrToken, orderId, token, savedAt }) => {
        localStorage.clear();
        sessionStorage.clear();
        const payload = JSON.stringify({
          activeOrderId: orderId,
          guestSessionToken: token,
          currentTableLabel: 'Bàn 10',
          orderMode: 'DINE_IN',
          savedAt,
        });
        sessionStorage.setItem(`fnb_qr_session_${qrToken}`, payload);
        localStorage.setItem(`fnb_qr_session_${qrToken}`, payload);
      },
      {
        qrToken: MOCK_TABLE_10_QR_TOKEN,
        orderId: heldOrder.orderId,
        token: heldOrder.guestSessionToken,
        savedAt: ctrl3.getNowMs(),
      },
    );
    await page.goto(`/q/${MOCK_TABLE_10_QR_TOKEN}`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('qr-dinein-held-paid-banner')).toBeVisible();
    await auditViewports(
      page,
      'S25 QR Held-Paid Banner',
      viewports,
      ['light', 'dark'],
      failures,
    );

    expect(failures).toEqual([]);
  });

  test('audits Story 25 Desktop & Touch POS held-table surfaces + Settings across FULL_RESPONSIVE_VIEWPORTS and 4 display scales', async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, 'Desktop/Tablet/Touch POS responsive matrix runs on chromium desktop project');
    test.setTimeout(300_000);
    const failures: string[] = [];

    const ctrl = createStory24And25MockController({
      initialNowMs: Date.UTC(2026, 11, 19, 10, 0, 0),
    });
    ctrl.seedHeldTableOrder({
      tableId: 10,
      paidAtIso: new Date(ctrl.getNowMs() - 10 * 60_000).toISOString(),
    });
    ctrl.seedHeldTableOrder({
      tableId: 11,
      paidAtIso: new Date(ctrl.getNowMs() - 50 * 60_000).toISOString(),
    });

    await page.clock.install({ time: ctrl.getNowMs() });
    await ctrl.attachToPage(page);

    // Desktop POS held table cards + LiveInvoicePanel held banner
    await page.goto('/pos', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('table-held-badge-10')).toBeVisible();
    await expect(page.getByTestId('table-held-badge-11')).toContainText('Giữ bàn 50p');
    await page.getByTestId('table-card-10').click();
    await expect(page.getByTestId('invoice-dinein-hold-banner')).toBeVisible();
    await auditViewports(
      page,
      'S25 Desktop POS Held Table',
      FULL_RESPONSIVE_VIEWPORTS,
      ['light', 'dark'],
      failures,
    );

    // Touch POS held table cards across tablet/touch viewports
    await page.goto('/pos/touch', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('touch-table-card-10')).toHaveAttribute('data-tone', 'held');
    await expect(page.getByTestId('touch-table-card-11')).toHaveAttribute(
      'data-tone',
      'heldWarning',
    );
    await auditViewports(
      page,
      'S25 Touch POS Held Board',
      FULL_RESPONSIVE_VIEWPORTS.filter((vp) => vp.width >= 768),
      ['light', 'dark'],
      failures,
    );

    // 4 Display Scales on representative viewports for /settings?tab=qr, /settings?tab=receipt & SPLIT_TO_TABLE dialog
    await setUiTheme(page, 'light');
    for (const scale of DISPLAY_SCALE_LEVELS) {
      await setDisplayScale(page, scale);
      for (const vp of DISPLAY_SCALE_REPRESENTATIVE_VIEWPORTS) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await page.goto('/settings?tab=qr', { waitUntil: 'domcontentloaded' });
        await expect(page.getByTestId('qr-group-join-window-input')).toBeVisible();
        const violations = filterBlockingViolations(
          await auditPageLayout16(page, { checkTouchTargets: false }),
        );
        for (const v of violations) {
          failures.push(
            `S24 Settings [scale=${scale} ${vp.width}x${vp.height}]: ${v.rule} ${v.selector} ${v.detail}`,
          );
        }

        await page.goto('/settings?tab=receipt', { waitUntil: 'domcontentloaded' });
        await expect(page.getByTestId('official-receipt-slip')).toBeVisible();
        const receiptViolations = filterBlockingViolations(
          await auditPageLayout16(page, { checkTouchTargets: false }),
        );
        for (const v of receiptViolations) {
          failures.push(
            `S28 Receipt Settings [scale=${scale} ${vp.width}x${vp.height}]: ${v.rule} ${v.selector} ${v.detail}`,
          );
        }
      }
    }

    // Story 27: SPLIT_TO_TABLE dialog layout check across representative viewports in Light + Dark
    const splitCtrl = createStory24And25MockController({
      initialNowMs: Date.UTC(2026, 11, 20, 4, 0, 0),
    });
    splitCtrl.seedTableOrder({
      tableId: 10,
      status: 'SERVING',
      kitchenStatus: 'PRINTED',
      productId: 1,
      quantity: 2,
    });
    await page.clock.setFixedTime(splitCtrl.getNowMs());
    await splitCtrl.attachToPage(page);
    await setDisplayScale(page, 100);
    await page.goto('/pos', { waitUntil: 'domcontentloaded' });
    await page.getByTestId('table-card-10').click();
    await page.getByTestId('btn-table-action').click();
    await page.getByTestId('table-action-type-SPLIT_TO_TABLE').click();
    await expect(page.getByTestId('split-table-section')).toBeVisible();
    await auditViewports(
      page,
      'S27 SPLIT_TO_TABLE Dialog',
      DISPLAY_SCALE_REPRESENTATIVE_VIEWPORTS,
      ['light', 'dark'],
      failures,
    );

    expect(failures).toEqual([]);
  });
});
