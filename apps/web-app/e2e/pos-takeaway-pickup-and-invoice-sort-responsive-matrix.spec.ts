import { DEFAULT_STORE_SETTINGS } from '@fnb/shared';
import { expect, test, type Page } from '@playwright/test';

import {
  createStory23MockController,
  STORY23_TAKEAWAY_QR_TOKEN,
} from './fixtures/takeaway-pickup-and-invoice-sort-mock';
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

async function waitAnimations(page: Page, testId: string) {
  await page
    .getByTestId(testId)
    .evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)))
    .catch(() => undefined);
}

test.describe('Story 23 Full-Size 38-Viewport Responsive Matrix & Display Scale (Light + Dark)', () => {
  test('audits /pos (Waiting Pickup Queue, Mixed Takeaway Add-on, Checkout Dialog), /pos/touch, /q/:takeaway, and /invoices across FULL_RESPONSIVE_VIEWPORTS in Light + Dark', async ({
    page,
    isMobile,
  }) => {
    test.setTimeout(300_000);
    const viewportsToAudit = isMobile
      ? FULL_RESPONSIVE_VIEWPORTS.filter((vp) => vp.segment === 'phone')
      : FULL_RESPONSIVE_VIEWPORTS;
    const failures: string[] = [];

    const auditSurface = async (
      surfaceName: string,
      viewports = viewportsToAudit,
      themes: readonly ('light' | 'dark')[] = ['light', 'dark'],
    ) => {
      for (const theme of themes) {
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

    const ctrl = createStory23MockController();
    await ctrl.attachToPage(page, { qrActiveOrderId: 702 });

    // 1. Desktop POS: Mixed Bàn 07 invoice + emerald Waiting-Pickup queue
    await page.setViewportSize({ width: 1366, height: 800 });
    await page.goto('/pos', { waitUntil: 'domcontentloaded' });
    await page.getByTestId('table-card-7').click();
    await expect(page.getByTestId('invoice-addon-serving-mode-selector')).toBeVisible();
    await expect(page.getByTestId('takeaway-card-701')).toHaveAttribute('data-pickup-overdue', 'true');
    await auditSurface('POS Mixed & Waiting Pickup');

    // Open CheckoutConfirmDialog for TAKEAWAY (order 601 with NEW item -> hold selector + auto-split alert)
    await page.getByTestId('takeaway-card-601').click();
    await page.getByTestId('btn-checkout').click();
    await expect(page.getByTestId('checkout-confirm-dialog')).toBeVisible();
    await waitAnimations(page, 'checkout-confirm-dialog');
    await auditSurface('POS Takeaway Checkout Dialog');
    await page.keyboard.press('Escape');

    // Open Handover-All confirm dialog
    await page.getByTestId('btn-handover-all-takeaways').click();
    await expect(page.getByTestId('handover-all-confirm-dialog')).toBeVisible();
    await waitAnimations(page, 'handover-all-confirm-dialog');
    await auditSurface('POS Handover-All Dialog');
    await page.keyboard.press('Escape');

    // 2. Touch POS (/pos/touch >= 768px): Waiting Pickup Tab + Mixed Order Menu Toggle
    if (!isMobile) {
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto('/pos/touch', { waitUntil: 'domcontentloaded' });
      await page.getByTestId('touch-tab-takeaway').click();
      await expect(page.getByTestId('touch-takeaway-card-701')).toBeVisible();
      await auditSurface(
        'Touch POS Waiting Pickup Board',
        FULL_RESPONSIVE_VIEWPORTS.filter((v) => v.width >= 768),
      );

      await page.getByTestId('touch-tab-all').click();
      await page.getByTestId('touch-table-card-7').click();
      await expect(page.getByTestId('touch-menu-addon-serving-mode-selector')).toBeVisible();
      await auditSurface(
        'Touch POS Order Mixed Toggle',
        FULL_RESPONSIVE_VIEWPORTS.filter((v) => v.width >= 768),
      );
    }

    // 3. QR Takeaway Guest Page (PAID + WAITING_PICKUP)
    await page.addInitScript((tok: string) => {
      sessionStorage.setItem(
        `fnb_qr_session_${tok}`,
        JSON.stringify({
          activeOrderId: 702,
          guestSessionToken: 'signed-tk-702-valid-token',
          currentTableLabel: 'Mang về #2',
          orderStatus: 'PAID',
          savedAt: Date.now(),
        }),
      );
    }, STORY23_TAKEAWAY_QR_TOKEN);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/q/${STORY23_TAKEAWAY_QR_TOKEN}`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('qr-takeaway-waiting-pickup-banner')).toBeVisible();
    await auditSurface('QR Takeaway Waiting Pickup');

    // 4. Invoices Page (/invoices) across all viewports (table sort headers >=1024px & card select <1024px)
    await page.setViewportSize({ width: 1366, height: 800 });
    await page.goto('/invoices', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('invoices-sort-paidAt')).toBeVisible();
    await auditSurface('Invoices Table + Mobile Sort');

    if (!isMobile) {
      await page.setViewportSize({ width: 1024, height: 768 });
      await page.goto('/pos/touch/invoices', { waitUntil: 'domcontentloaded' });
      await expect(page.getByTestId('invoices-mobile-sort-select')).toBeVisible();
      await auditSurface(
        'Touch POS Invoices Sort',
        FULL_RESPONSIVE_VIEWPORTS.filter((v) => v.width >= 768),
      );
    }

    expect(failures, failures.join('\n')).toEqual([]);
  });

  test('audits Display Scale (80%, 100%, 125%, 150%) across representative viewports on POS Takeaway Checkout Dialog, QR Waiting Pickup, and Invoices Sort', async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, 'Display Scale sweep runs from desktop harness');
    test.setTimeout(300_000);
    const failures: string[] = [];

    for (const scale of DISPLAY_SCALE_LEVELS) {
      const ctrl = createStory23MockController();
      await ctrl.attachToPage(page, {
        qrActiveOrderId: 702,
        storeSettingsOverride: {
          ...DEFAULT_STORE_SETTINGS,
          displayScale: { globalPercent: scale, perPath: {}, qrOrderPercent: scale },
        },
      });

      // QR Takeaway Waiting Pickup on <= 768px
      await page.addInitScript((tok: string) => {
        sessionStorage.setItem(
          `fnb_qr_session_${tok}`,
          JSON.stringify({
            activeOrderId: 702,
            guestSessionToken: 'signed-tk-702-valid-token',
            currentTableLabel: 'Mang về #2',
            orderStatus: 'PAID',
            savedAt: Date.now(),
          }),
        );
      }, STORY23_TAKEAWAY_QR_TOKEN);
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(`/q/${STORY23_TAKEAWAY_QR_TOKEN}`, { waitUntil: 'domcontentloaded' });
      await expect(page.getByTestId('qr-takeaway-waiting-pickup-banner')).toBeVisible();
      for (const vp of DISPLAY_SCALE_REPRESENTATIVE_VIEWPORTS.filter((v) => v.width <= 768)) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        for (const v of filterBlocking(await auditPageLayout16(page, { checkTouchTargets: false }))) {
          failures.push(`Scale ${scale}% QR [${vp.name}]: ${v.rule} ${v.selector} ${v.detail}`);
        }
      }

      // POS Takeaway Checkout Dialog on >= 1024px
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto('/pos', { waitUntil: 'domcontentloaded' });
      await page.getByTestId('takeaway-card-601').click();
      await page.getByTestId('btn-checkout').click();
      await expect(page.getByTestId('checkout-confirm-dialog')).toBeVisible();
      await waitAnimations(page, 'checkout-confirm-dialog');
      for (const vp of DISPLAY_SCALE_REPRESENTATIVE_VIEWPORTS.filter((v) => v.width >= 1024)) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        for (const v of filterBlocking(await auditPageLayout16(page, { checkTouchTargets: false }))) {
          failures.push(`Scale ${scale}% POS CheckoutDialog [${vp.name}]: ${v.rule} ${v.selector} ${v.detail}`);
        }
      }
      await page.keyboard.press('Escape');

      // Invoices across representative viewports
      await page.goto('/invoices', { waitUntil: 'domcontentloaded' });
      for (const vp of DISPLAY_SCALE_REPRESENTATIVE_VIEWPORTS) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        for (const v of filterBlocking(await auditPageLayout16(page, { checkTouchTargets: false }))) {
          failures.push(`Scale ${scale}% Invoices [${vp.name}]: ${v.rule} ${v.selector} ${v.detail}`);
        }
      }
    }

    expect(failures, failures.join('\n')).toEqual([]);
  });
});
