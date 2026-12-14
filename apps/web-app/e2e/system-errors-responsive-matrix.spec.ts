import { expect, test } from '@playwright/test';

import { MOCK_SUPER_ADMIN, setupMockApi } from './fixtures/api-mock';
import {
  auditPageLayout16,
  DISPLAY_SCALE_LEVELS,
  DISPLAY_SCALE_REPRESENTATIVE_VIEWPORTS,
  FULL_RESPONSIVE_VIEWPORTS,
} from './utils/layout-assertions';
import { setUiTheme } from './utils/real-stack-helpers';

const ISSUE_ID = '11111111-1111-4111-8111-111111111111';
const EVENT_ID = '22222222-2222-4222-8222-222222222222';
const REQUEST_ID = '33333333-3333-4333-8333-333333333333';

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

test.describe('System Errors — Responsive Matrix & Display Scale (Light + Dark)', () => {
  test('audits /system-errors list and detail drawer (with long stack trace & payload) across viewports and themes', async ({
    page,
    isMobile,
  }) => {
    test.setTimeout(240_000);

    await setupMockApi(page, { authenticated: true });
    await page.route('**/api/v1/**', async (route) => {
      const url = new URL(route.request().url());
      const pathname = url.pathname;
      const json = (data: unknown) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });

      if (pathname.endsWith('/auth/refresh') || pathname.endsWith('/auth/me')) {
        return json({ accessToken: 'mock-admin-token', user: MOCK_SUPER_ADMIN });
      }
      if (pathname === '/api/v1/system-errors') {
        return json({
          items: [
            {
              id: ISSUE_ID,
              fingerprint: 'fp-1',
              source: 'API',
              severity: 'ERROR',
              status: 'OPEN',
              statusCode: 500,
              errorCode: 'INTERNAL_SERVER_ERROR',
              method: 'POST',
              route: '/api/v1/pos/orders/:id/split-kitchen',
              handler: 'PosController.splitKitchen',
              title: 'POST /api/v1/pos/orders/:id/split-kitchen',
              sampleMessage:
                'PrismaClientKnownRequestError: Record to update not found during splitKitchen transaction on Bàn 05',
              occurrenceCount: 8,
              affectedActorCount: 3,
              firstSeenAt: '2026-12-14T12:00:00.000Z',
              lastSeenAt: '2026-12-14T13:05:00.000Z',
              resolvedAt: null,
              resolvedById: null,
              resolvedNote: null,
              lastEventId: EVENT_ID,
              hasStaffNote: true,
            },
          ],
          total: 1,
          page: 1,
          limit: 20,
          stats: { openCount: 1, criticalOpenCount: 1, eventsLast24h: 8, resolvedCount: 0 },
        });
      }
      if (
        pathname === `/api/v1/system-errors/events/${EVENT_ID}` ||
        pathname === `/api/v1/system-errors/${ISSUE_ID}`
      ) {
        return json({
          issue: {
            id: ISSUE_ID,
            fingerprint: 'fp-1',
            source: 'API',
            severity: 'ERROR',
            status: 'OPEN',
            statusCode: 500,
            errorCode: 'INTERNAL_SERVER_ERROR',
            method: 'POST',
            route: '/api/v1/pos/orders/:id/split-kitchen',
            handler: 'PosController.splitKitchen',
            title: 'POST /api/v1/pos/orders/:id/split-kitchen',
            sampleMessage: 'PrismaClientKnownRequestError: Record to update not found',
            occurrenceCount: 8,
            affectedActorCount: 3,
            firstSeenAt: '2026-12-14T12:00:00.000Z',
            lastSeenAt: '2026-12-14T13:05:00.000Z',
            resolvedAt: null,
            resolvedById: null,
            resolvedNote: null,
            lastEventId: EVENT_ID,
            hasStaffNote: true,
          },
          selectedEvent: {
            id: EVENT_ID,
            issueId: ISSUE_ID,
            requestId: REQUEST_ID,
            occurredAt: '2026-12-14T13:05:00.000Z',
            statusCode: 500,
            errorCode: 'INTERNAL_SERVER_ERROR',
            prismaCode: 'P2025',
            errorName: 'PrismaClientKnownRequestError',
            errorMessage: 'Record to update not found in order_items',
            stackTrace:
              'PrismaClientKnownRequestError: Record to update not found\n  at PosService.splitKitchen (/app/apps/api-server/src/modules/pos/services/kitchen-split.service.ts:418:19)\n  at async PosController.splitKitchen (/app/apps/api-server/src/modules/pos/pos.controller.ts:210:12)',
            componentStack: null,
            method: 'POST',
            path: '/api/v1/pos/orders/812/split-kitchen',
            route: '/api/v1/pos/orders/:id/split-kitchen',
            handler: 'PosController.splitKitchen',
            requestContext: {
              params: { id: '812' },
              query: {},
              body: { itemIds: [4012, 4013], note: 'Ít cay, không hành' },
            },
            breadcrumbs: [
              { at: '2026-12-14T13:04:40.000Z', type: 'NAV', label: '/pos/touch' },
              { at: '2026-12-14T13:04:55.000Z', type: 'CLICK', label: 'btn-split-kitchen' },
            ],
            actorType: 'STAFF',
            actorUserId: 2,
            actorUsername: 'thungan01',
            actorRole: 'Thu ngân',
            qrTableName: null,
            clientIp: '113.160.10.20',
            userAgent: 'Mozilla/5.0',
            browser: 'Chrome/131.0',
            deviceType: 'tablet',
            buildVersion: 'index-8a9f1c.js',
            pageUrl: '/pos/touch',
            userNote: 'Khách vừa đổi món trên QR thì em bấm tách bếp',
            userNoteAt: '2026-12-14T13:05:10.000Z',
            userNoteBy: 'thungan01',
          },
          recentEvents: [
            {
              id: EVENT_ID,
              requestId: REQUEST_ID,
              occurredAt: '2026-12-14T13:05:00.000Z',
              actorType: 'STAFF',
              actorUsername: 'thungan01',
              actorRole: 'Thu ngân',
              qrTableName: null,
              hasUserNote: true,
            },
          ],
        });
      }

      await route.fallback();
    });

    const viewports = isMobile
      ? FULL_RESPONSIVE_VIEWPORTS.filter((vp) => vp.segment === 'phone')
      : DISPLAY_SCALE_REPRESENTATIVE_VIEWPORTS;
    const failures: string[] = [];

    await page.goto('/system-errors', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('system-errors-page')).toBeVisible();

    for (const theme of ['light', 'dark'] as const) {
      await setUiTheme(page, theme);
      for (const vp of viewports) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        const violations = (await auditPageLayout16(page, { checkTouchTargets: false })).filter((v) =>
          BLOCKING_LAYOUT_RULES.has(v.rule),
        );
        for (const v of violations) {
          failures.push(`List [${theme} ${vp.width}x${vp.height}]: ${v.rule} ${v.selector} ${v.detail}`);
        }
      }
    }

    // Open detail drawer and audit across representative viewports + display scales
    await page.getByTestId(`system-error-view-${ISSUE_ID}`).click();
    await expect(page.getByTestId('system-error-detail-drawer')).toBeVisible();
    await expect(page.getByTestId('detail-staff-note-card')).toBeVisible();

    for (const theme of ['light', 'dark'] as const) {
      await setUiTheme(page, theme);
      for (const vp of viewports.slice(0, 4)) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        const violations = (await auditPageLayout16(page, { checkTouchTargets: false })).filter((v) =>
          BLOCKING_LAYOUT_RULES.has(v.rule),
        );
        for (const v of violations) {
          failures.push(`Drawer [${theme} ${vp.width}x${vp.height}]: ${v.rule} ${v.selector} ${v.detail}`);
        }
      }
    }

    // Display scale sanity at 125% and 150%
    if (!isMobile) {
      await page.setViewportSize({ width: 1366, height: 768 });
      for (const scale of DISPLAY_SCALE_LEVELS.filter((s) => s === 125 || s === 150)) {
        await page.evaluate((pct) => {
          document.documentElement.style.fontSize = `${(16 * pct) / 100}px`;
        }, scale);
        const violations = (await auditPageLayout16(page, { checkTouchTargets: false })).filter((v) =>
          BLOCKING_LAYOUT_RULES.has(v.rule),
        );
        for (const v of violations) {
          failures.push(`Drawer scale ${scale}%: ${v.rule} ${v.selector} ${v.detail}`);
        }
      }
    }

    expect(failures, failures.join('\n')).toEqual([]);
  });
});
