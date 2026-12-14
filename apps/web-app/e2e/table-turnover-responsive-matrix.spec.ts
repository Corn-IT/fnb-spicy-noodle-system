import { DEFAULT_STORE_SETTINGS } from '@fnb/shared';
import { expect, test, type Page } from '@playwright/test';

import {
  createTableTurnoverMockController,
  MOCK_TABLE_10_QR_TOKEN,
} from './fixtures/table-turnover-mock';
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

function filterBlockingViolations(
  violations: Awaited<ReturnType<typeof auditPageLayout16>>,
) {
  return violations.filter((v) => BLOCKING_LAYOUT_RULES.has(v.rule));
}

async function waitAnimations(page: Page, testId: string) {
  await page
    .getByTestId(testId)
    .evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)))
    .catch(() => undefined);
}

test.describe('Table Turnover — Full-Size 38-Viewport Responsive Matrix & Display Scale (Light + Dark)', () => {
  test('audits QR Guest turnover surfaces (Opt-In Bar, Choice Sheet, Detached Banner, Queued Banner) across FULL_RESPONSIVE_VIEWPORTS in Light + Dark', async ({
    page,
    isMobile,
  }) => {
    test.setTimeout(300_000);
    const viewportsToAudit = isMobile
      ? FULL_RESPONSIVE_VIEWPORTS.filter((vp) => vp.segment === 'phone')
      : FULL_RESPONSIVE_VIEWPORTS;
    const failures: string[] = [];

    const auditViewports = async (
      surfaceName: string,
      themes: readonly ('light' | 'dark')[],
    ) => {
      for (const theme of themes) {
        await setUiTheme(page, theme);
        for (const vp of viewportsToAudit) {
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
    };

    // 1. Occupied Table Opt-In Bar + Choice Sheet
    const ctrl1 = createTableTurnoverMockController();
    ctrl1.seedTableOrder({ tableId: 10, status: 'SERVING', kitchenStatus: 'PRINTED' });
    await ctrl1.attachToPage(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/q/${MOCK_TABLE_10_QR_TOKEN}`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('qr-join-current-optin-bar')).toBeVisible();
    await auditViewports('QR Occupied Opt-In', ['light', 'dark']);

    await page.getByTestId('qr-join-current-btn').click();
    await expect(page.getByTestId('qr-placed-orders-sheet')).toBeVisible();
    await waitAnimations(page, 'qr-placed-orders-sheet');
    await auditViewports('QR Placed Orders Preview Sheet', ['light', 'dark']);
    await page.getByTestId('qr-preview-decline-join-btn').click();
    await expect(page.getByTestId('qr-placed-orders-sheet')).toHaveCount(0);

    await page.getByTestId('qr-product-card-2').click();
    await page.getByTestId('confirm-modifier-btn').click();
    await page.getByTestId('qr-submit-order-btn').click();
    await expect(page.getByTestId('qr-occupied-choice-sheet')).toBeVisible();
    await waitAnimations(page, 'qr-occupied-choice-sheet');
    await auditViewports('QR Occupied Choice Sheet', ['light', 'dark']);

    // Open confirm dialog, audit across viewports, then confirm NEW_GUEST -> Queued banner state
    await page.getByTestId('qr-choice-new-guest-btn').click();
    await expect(page.getByTestId('qr-occupied-confirm-dialog')).toBeVisible();
    await auditViewports('QR Occupied Confirm Dialog', ['light', 'dark']);
    await page.getByTestId('qr-choice-confirm-submit-btn').click();
    await expect(page.getByTestId('qr-status-banner')).toContainText('Hàng chờ');
    await auditViewports('QR Queued Status Banner', ['light', 'dark']);

    // 2. Guest A DETACHED Read-Only Banner
    const ctrl2 = createTableTurnoverMockController();
    const detachedOrder = ctrl2.seedTableOrder({
      tableId: 11,
      status: 'SERVING',
      tableSeatState: 'DETACHED',
      tableReleasedAt: new Date().toISOString(),
    });
    const table11Token = ctrl2.tables[10]!.qrToken;
    await ctrl2.attachToPage(page);
    await page.evaluate(
      ({ token, orderId, gst }) => {
        sessionStorage.setItem(
          `fnb_qr_session_${token}`,
          JSON.stringify({ activeOrderId: orderId, guestSessionToken: gst }),
        );
      },
      { token: table11Token, orderId: detachedOrder.orderId, gst: detachedOrder.guestSessionToken },
    );
    await page.goto(`/q/${table11Token}`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('qr-detached-checkout-banner')).toBeVisible();
    await auditViewports('QR Detached Read-Only Banner', ['light', 'dark']);

    expect(failures, failures.join('\n')).toEqual([]);
  });

  test('audits POS Desktop (/pos), Touch POS (/pos/touch), Overlays, and Cashflow across FULL_RESPONSIVE_VIEWPORTS in Light + Dark', async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, 'Full 38-viewport POS & Cashflow layout matrix runs from desktop browser projects');
    test.setTimeout(300_000);
    const failures: string[] = [];

    const controller = createTableTurnoverMockController();
    const fifteenMinsAgo = new Date(Date.now() - 15 * 60_000).toISOString();
    // Seed 2 detached counter-settling bills (1 normal on occupied Table 10 for Restore dialog test, 1 overdue >= 10m)
    const detachedOnOccupied10 = controller.seedTableOrder({
      tableId: 10,
      status: 'SERVING',
      tableSeatState: 'DETACHED',
      tableReleasedAt: new Date().toISOString(),
      productId: 1,
    });
    controller.seedTableOrder({
      tableId: 5,
      status: 'SERVING',
      tableSeatState: 'DETACHED',
      tableReleasedAt: fifteenMinsAgo,
      productId: 3,
    });
    // Seed Table 10 with seated A + queued B
    controller.seedTableOrder({
      tableId: 10,
      status: 'SERVING',
      kitchenStatus: 'PRINTED',
      productId: 1,
    });
    controller.seedTableOrder({
      tableId: 10,
      status: 'PENDING',
      tableSeatState: 'QUEUED',
      kitchenStatus: 'NEW',
      productId: 2,
    });

    await controller.attachToPage(page);

    const runAcrossViewports = async (
      surface: string,
      viewports: readonly (typeof FULL_RESPONSIVE_VIEWPORTS)[number][],
      themes: readonly ('light' | 'dark')[] = ['light', 'dark'],
    ) => {
      for (const theme of themes) {
        await setUiTheme(page, theme);
        for (const vp of viewports) {
          await page.setViewportSize({ width: vp.width, height: vp.height });
          const violations = filterBlockingViolations(
            await auditPageLayout16(page, { checkTouchTargets: false }),
          );
          for (const v of violations) {
            failures.push(
              `${surface} [${theme} ${vp.name} ${vp.width}x${vp.height}]: ${v.rule} ${v.selector} ${v.detail}`,
            );
          }
        }
      }
    };

    // 1. /pos with CounterSettlingStrip + Queued conflict invoice selected
    await page.setViewportSize({ width: 1366, height: 800 });
    await page.goto('/pos', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('counter-settling-strip')).toBeVisible();
    await page.getByTestId('table-card-10').click();
    await expect(page.getByTestId('table-dual-order-dialog')).toBeVisible();
    await runAcrossViewports('POS DualOrderDialog', [
      FULL_RESPONSIVE_VIEWPORTS[0]!, // 320px
      FULL_RESPONSIVE_VIEWPORTS[4]!, // 390px
      FULL_RESPONSIVE_VIEWPORTS[18]!, // 768px
      FULL_RESPONSIVE_VIEWPORTS[23]!, // 1024x600
      FULL_RESPONSIVE_VIEWPORTS[30]!, // 1366x768
      FULL_RESPONSIVE_VIEWPORTS[35]!, // 2560x1440
    ]);

    await page.setViewportSize({ width: 1366, height: 800 });
    await page.getByTestId('dual-order-pick-queued').click();
    await expect(page.getByTestId('invoice-queued-conflict-box')).toBeVisible();
    // Split view >= 820px vs mobile tabs < 820px
    await runAcrossViewports(
      'POS Desktop + CounterSettlingStrip',
      FULL_RESPONSIVE_VIEWPORTS.filter((v) => v.width >= 820),
    );
    await runAcrossViewports(
      'POS Compact <820px + CounterSettlingStrip',
      FULL_RESPONSIVE_VIEWPORTS.filter((v) => v.width < 820),
    );

    // 2. QueuedOrderConfirmDialog
    await page.setViewportSize({ width: 1366, height: 800 });
    await page.getByTestId('approve-qr-order-btn').click();
    await expect(page.getByTestId('queued-order-confirm-dialog')).toBeVisible();
    await runAcrossViewports('POS QueuedOrderConfirmDialog', [
      FULL_RESPONSIVE_VIEWPORTS[0]!,
      FULL_RESPONSIVE_VIEWPORTS[4]!,
      FULL_RESPONSIVE_VIEWPORTS[18]!,
      FULL_RESPONSIVE_VIEWPORTS[30]!,
    ]);
    await page.keyboard.press('Escape');

    // 3. RestoreTableDialog (from CounterSettlingCard whose original table 10 is already occupied)
    await page.setViewportSize({ width: 1366, height: 800 });
    await page.getByTestId(`counter-settling-card-${detachedOnOccupied10.orderId}`).click();
    await expect(page.getByTestId('btn-restore-detached-table')).toBeVisible();
    await page.getByTestId('btn-restore-detached-table').click();
    await expect(page.getByTestId('restore-table-dialog')).toBeVisible();
    await runAcrossViewports('POS RestoreTableDialog', [
      FULL_RESPONSIVE_VIEWPORTS[0]!,
      FULL_RESPONSIVE_VIEWPORTS[4]!,
      FULL_RESPONSIVE_VIEWPORTS[18]!,
      FULL_RESPONSIVE_VIEWPORTS[30]!,
    ]);
    await page.keyboard.press('Escape');

    // 4. Touch POS (/pos/touch) >= 768px
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/pos/touch', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('counter-settling-strip')).toBeVisible();
    await runAcrossViewports(
      'Touch POS CounterSettlingStrip',
      FULL_RESPONSIVE_VIEWPORTS.filter((v) => v.width >= 768),
    );

    // 5. Cashflow (/cashflow) Detached Warning
    await page.setViewportSize({ width: 1366, height: 800 });
    await page.goto('/cashflow', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('cashflow-detached-warning')).toBeVisible();
    await runAcrossViewports('Cashflow DetachedWarning', FULL_RESPONSIVE_VIEWPORTS);

    expect(failures, failures.join('\n')).toEqual([]);
  });

  test('audits Display Scale (80%, 100%, 125%, 150%) across 12 representative viewports on QR + POS + Cashflow', async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, 'Display Scale sweep runs from desktop harness');
    test.setTimeout(300_000);
    const failures: string[] = [];

    for (const scale of DISPLAY_SCALE_LEVELS) {
      const controller = createTableTurnoverMockController();
      controller.seedTableOrder({
        tableId: 4,
        status: 'SERVING',
        tableSeatState: 'DETACHED',
        tableReleasedAt: new Date(Date.now() - 12 * 60_000).toISOString(),
        productId: 1,
      });
      controller.seedTableOrder({
        tableId: 10,
        status: 'SERVING',
        kitchenStatus: 'PRINTED',
        productId: 1,
      });
      await controller.attachToPage(page, {
        storeSettingsOverride: {
          ...DEFAULT_STORE_SETTINGS,
          displayScale: { globalPercent: scale, perPath: {}, qrOrderPercent: scale },
        },
      });

      // QR Opt-in + Occupied Sheet at representative phones/tablets
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(`/q/${MOCK_TABLE_10_QR_TOKEN}`, { waitUntil: 'domcontentloaded' });
      await expect(page.getByTestId('qr-join-current-optin-bar')).toBeVisible();
      await page.getByTestId('qr-product-card-2').click();
      await page.getByTestId('confirm-modifier-btn').click();
      await page.getByTestId('qr-submit-order-btn').click();
      await expect(page.getByTestId('qr-occupied-choice-sheet')).toBeVisible();
      await waitAnimations(page, 'qr-occupied-choice-sheet');
      for (const vp of DISPLAY_SCALE_REPRESENTATIVE_VIEWPORTS.filter((v) => v.width <= 768)) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        const violations = filterBlockingViolations(
          await auditPageLayout16(page, { checkTouchTargets: false }),
        );
        for (const v of violations) {
          failures.push(`Scale ${scale}% QR [${vp.name}]: ${v.rule} ${v.selector} ${v.detail}`);
        }
      }

      // Also audit Confirm Dialog across representative phones/tablets at this Display Scale
      await page.getByTestId('qr-choice-new-guest-btn').click();
      await expect(page.getByTestId('qr-occupied-confirm-dialog')).toBeVisible();
      for (const vp of DISPLAY_SCALE_REPRESENTATIVE_VIEWPORTS.filter((v) => v.width <= 768)) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        const violations = filterBlockingViolations(
          await auditPageLayout16(page, { checkTouchTargets: false }),
        );
        for (const v of violations) {
          failures.push(
            `Scale ${scale}% QR ConfirmDialog [${vp.name}]: ${v.rule} ${v.selector} ${v.detail}`,
          );
        }
      }

      // POS Desktop at >= 1024px viewports
      await page.goto('/pos', { waitUntil: 'domcontentloaded' });
      await expect(page.getByTestId('counter-settling-strip')).toBeVisible();
      for (const vp of DISPLAY_SCALE_REPRESENTATIVE_VIEWPORTS.filter((v) => v.width >= 1024)) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        const violations = filterBlockingViolations(
          await auditPageLayout16(page, { checkTouchTargets: false }),
        );
        for (const v of violations) {
          failures.push(`Scale ${scale}% POS [${vp.name}]: ${v.rule} ${v.selector} ${v.detail}`);
        }
      }

      // Cashflow across representative viewports
      await page.goto('/cashflow', { waitUntil: 'domcontentloaded' });
      await expect(page.getByTestId('cashflow-detached-warning')).toBeVisible();
      for (const vp of DISPLAY_SCALE_REPRESENTATIVE_VIEWPORTS) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        const violations = filterBlockingViolations(
          await auditPageLayout16(page, { checkTouchTargets: false }),
        );
        for (const v of violations) {
          failures.push(
            `Scale ${scale}% Cashflow [${vp.name}]: ${v.rule} ${v.selector} ${v.detail}`,
          );
        }
      }
    }

    expect(failures, failures.join('\n')).toEqual([]);
  });
});
