import { expect, test } from '@playwright/test';

import { MOCK_QR_TOKEN, setupMockApi } from './fixtures/api-mock';
import {
  auditPageLayout16,
  DISPLAY_SCALE_LEVELS,
} from './utils/layout-assertions';
import { setUiTheme } from './utils/real-stack-helpers';

const ISSUE_ZOD_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ISSUE_NET_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const EVENT_ZOD_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const EVENT_NET_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

const MOCK_ISSUES = [
  {
    id: ISSUE_ZOD_ID,
    fingerprint: 'fp-qr-zod',
    source: 'WEB_QR',
    severity: 'ERROR',
    status: 'OPEN',
    statusCode: null,
    errorCode: 'DATA_VALIDATION_ERROR',
    method: 'CLIENT',
    route: '/q/[redacted]',
    handler: 'RUNTIME_CRASH',
    title: '[RUNTIME_CRASH] /q/[redacted]',
    sampleMessage: '[{"code":"unrecognized_keys","keys":["groupJoinWindowEndsAt","activeOrderHint"],"path":["table"]}]',
    occurrenceCount: 58,
    affectedActorCount: 41,
    firstSeenAt: '2026-12-17T16:33:00.000Z',
    lastSeenAt: '2026-12-20T15:14:00.000Z',
    resolvedAt: null,
    resolvedById: null,
    resolvedNote: null,
    lastEventId: EVENT_ZOD_ID,
    hasStaffNote: false,
  },
  {
    id: ISSUE_NET_ID,
    fingerprint: 'fp-net-read',
    source: 'WEB_STAFF',
    severity: 'WARNING',
    status: 'OPEN',
    statusCode: 408,
    errorCode: 'NETWORK_ERROR',
    method: 'CLIENT',
    route: '/pos',
    handler: 'NETWORK_ERROR',
    title: '[NETWORK_ERROR] Đọc dữ liệu POS',
    sampleMessage: 'GET /api/v1/pos/tables — Máy chủ phản hồi quá thời gian chờ (15 giây).',
    occurrenceCount: 12,
    affectedActorCount: 2,
    firstSeenAt: '2026-12-19T10:00:00.000Z',
    lastSeenAt: '2026-12-20T11:59:00.000Z',
    resolvedAt: null,
    resolvedById: null,
    resolvedNote: null,
    lastEventId: EVENT_NET_ID,
    hasStaffNote: false,
  },
];

const BLOCKING_RULES = new Set([
  'HORIZONTAL_OVERFLOW',
  'ELEMENT_OUT_OF_BOUNDS',
  'DIALOG_OUT_OF_VIEWPORT',
  'BROKEN_IMAGE_OR_SVG',
  'FLOATING_WIDGET_OCCLUSION',
  'CONTRAST_OR_INVISIBLE_TEXT',
]);

test.describe('Error Resilience, Noise Filtering & /system-errors UX (E2E Flow + Responsive)', () => {
  test('QR guest route accepts extra future keys on menu response and never crashes on preload error', async ({
    page,
  }) => {
    const telemetryCalls: string[] = [];
    await page.route('**/api/v1/telemetry/client-errors', async (route) => {
      telemetryCalls.push(String(route.request().postData() ?? ''));
      await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ accepted: true }) });
    });

    await setupMockApi(page, { authenticated: false });
    await page.route('**/api/v1/public/menu**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          orderMode: 'DINE_IN',
          table: {
            tableId: 5,
            tableName: 'Bàn 05',
            status: 'AVAILABLE',
            activeOrderId: null,
            groupJoinWindowEndsAt: null,
            activeOrderHint: null,
            futureTableKey: 'forward-compat-ok',
          },
          products: [],
          futureMenuRootKey: true,
        }),
      });
    });

    await page.goto(`/q/${MOCK_QR_TOKEN}`, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('body')).toContainText('Bàn 05');
    expect(telemetryCalls).toHaveLength(0);
  });

  test('/system-errors renders plain-Vietnamese diagnosis, quick category pills, bulk selection reset, and retry on bulk failure', async ({
    page,
  }) => {
    await setupMockApi(page, { authenticated: true });
    let lastCategoryParam = 'ALL';
    let bulkAttempts = 0;

    await page.route('**/api/v1/system-errors/bulk-status', async (route) => {
      bulkAttempts += 1;
      if (bulkAttempts === 1) {
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ statusCode: 500, error: 'Internal Server Error', message: 'Lỗi mạng tạm thời' }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ updatedCount: 2, status: 'IGNORED' }),
      });
    });

    await page.route('**/api/v1/system-errors?**', async (route) => {
      const url = new URL(route.request().url());
      lastCategoryParam = url.searchParams.get('category') ?? 'ALL';
      const filtered =
        lastCategoryParam === 'QR_GUEST'
          ? [MOCK_ISSUES[0]]
          : lastCategoryParam === 'ACTIONABLE'
            ? [MOCK_ISSUES[0]]
            : MOCK_ISSUES;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          items: filtered,
          total: filtered.length,
          page: 1,
          limit: 20,
          stats: { openCount: 2, criticalOpenCount: 1, eventsLast24h: 2, resolvedCount: 0 },
        }),
      });
    });

    await page.route(`**/api/v1/system-errors/${ISSUE_ZOD_ID}**`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          issue: MOCK_ISSUES[0],
          selectedEvent: {
            id: EVENT_ZOD_ID,
            issueId: ISSUE_ZOD_ID,
            requestId: null,
            occurredAt: '2026-12-20T15:14:00.000Z',
            statusCode: null,
            errorCode: 'DATA_VALIDATION_ERROR',
            prismaCode: null,
            errorName: 'ZodError',
            errorMessage: MOCK_ISSUES[0]!.sampleMessage,
            stackTrace: null,
            componentStack: null,
            method: 'CLIENT',
            path: '/q/[redacted]',
            route: '/q/[redacted]',
            handler: 'RUNTIME_CRASH',
            requestContext: null,
            breadcrumbs: null,
            actorType: 'QR_GUEST',
            actorUserId: null,
            actorUsername: null,
            actorRole: null,
            qrTableName: 'Bàn 05',
            clientIp: null,
            userAgent: 'Safari',
            browser: 'Safari',
            deviceType: 'mobile',
            buildVersion: 'index-old.js',
            pageUrl: '/q/[redacted]',
            userNote: null,
            userNoteAt: null,
            userNoteBy: null,
          },
          recentEvents: [],
        }),
      });
    });

    await page.goto('/system-errors', { waitUntil: 'domcontentloaded' });
    await expect(page.getByText('Tab QR cũ trên máy khách lệch phiên bản sau deploy')).toBeVisible();
    await expect(page.getByText('Thiết bị mất mạng tạm thời hoặc vừa mở lại màn hình')).toBeVisible();

    // Open detail drawer and verify plain-Vietnamese box
    await page.getByTestId(`system-error-view-${ISSUE_ZOD_ID}`).click();
    await expect(page.getByTestId('system-error-plain-explanation')).toContainText('Giải thích dễ hiểu');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('system-error-detail-drawer')).not.toBeVisible();

    // Select all -> first bulk attempt fails -> selection preserved
    await page.getByTestId('system-errors-select-all-btn').click();
    await expect(page.getByTestId('system-errors-bulk-bar')).toContainText('Đã chọn 2 nhóm sự cố');
    await page.getByTestId('system-errors-bulk-ignore').click();
    await expect.poll(() => bulkAttempts).toBe(1);
    await expect(page.getByTestId('system-errors-bulk-bar')).toContainText('Đã chọn 2 nhóm sự cố');

    // Retry bulk ignore -> succeeds & clears selection
    await page.getByTestId('system-errors-bulk-ignore').click();
    await expect.poll(() => bulkAttempts).toBe(2);
    await expect(page.getByTestId('system-errors-bulk-bar')).toHaveCount(0);

    // Select one row, change category pill -> resets selection & sends category query param
    await page.getByTestId(`system-error-select-${ISSUE_ZOD_ID}`).click();
    await expect(page.getByTestId('system-errors-bulk-bar')).toContainText('Đã chọn 1 nhóm sự cố');
    await page.getByTestId('system-errors-category-pill-ACTIONABLE').click();
    await expect.poll(() => lastCategoryParam).toBe('ACTIONABLE');
    await expect(page.getByTestId('system-errors-bulk-bar')).toHaveCount(0);
  });

  test('/system-errors layout passes responsive & display-scale audit across Light/Dark themes', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await setupMockApi(page, { authenticated: true });
    await page.route('**/api/v1/system-errors?**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          items: MOCK_ISSUES,
          total: 2,
          page: 1,
          limit: 20,
          stats: { openCount: 2, criticalOpenCount: 1, eventsLast24h: 2, resolvedCount: 0 },
        }),
      });
    });

    const viewports = [
      { width: 390, height: 844, label: 'mobile-390' },
      { width: 768, height: 1024, label: 'tablet-768' },
      { width: 1280, height: 800, label: 'desktop-1280' },
    ];

    for (const vp of viewports) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto('/system-errors', { waitUntil: 'domcontentloaded' });
      await expect(page.getByTestId('system-errors-category-pills')).toBeVisible();

      for (const theme of ['light', 'dark'] as const) {
        await setUiTheme(page, theme);
        await page.waitForTimeout(80);
        const violations = (await auditPageLayout16(page)).filter((v) =>
          BLOCKING_RULES.has(v.rule),
        );
        expect(violations, `${vp.label} (${theme}) violations`).toEqual([]);
      }
    }

    // Display scale matrix at representative desktop size
    await page.setViewportSize({ width: 1280, height: 800 });
    for (const scale of DISPLAY_SCALE_LEVELS) {
      await page.evaluate((s) => {
        document.documentElement.dataset.displayScale = String(s);
      }, scale);
      await page.waitForTimeout(60);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `displayScale=${scale} horizontal overflow`).toBeLessThanOrEqual(2);
    }
  });
});
