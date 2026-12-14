import { UserPermissionsSchema } from '@fnb/shared';
import { expect, test, type Page } from '@playwright/test';

import { MOCK_QR_TOKEN, MOCK_SUPER_ADMIN, setupMockApi } from './fixtures/api-mock';

const VALID_SUPER_ADMIN_LOGIN_USER = {
  id: MOCK_SUPER_ADMIN.id,
  employeeId: MOCK_SUPER_ADMIN.employeeId,
  username: MOCK_SUPER_ADMIN.username,
  fullName: MOCK_SUPER_ADMIN.fullName,
  shortName: 'Admin',
  avatarUrl: null,
  isSuperAdmin: true,
  roleLabel: 'Super Admin',
  permissions: UserPermissionsSchema.parse({}),
  uiPreferences: {},
  employee: {
    id: 1,
    fullName: MOCK_SUPER_ADMIN.fullName,
    shortName: 'Admin',
    avatarUrl: null,
    position: null,
    specialty: null,
  },
};

const ISSUE_ID = '11111111-1111-4111-8111-111111111111';
const EVENT_ID = '22222222-2222-4222-8222-222222222222';
const REQUEST_ID = '33333333-3333-4333-8333-333333333333';

function createSystemErrorFixtures() {
  let issueStatus: 'OPEN' | 'RESOLVED' | 'IGNORED' = 'OPEN';
  let userNote: string | null = 'Em bấm in bếp bàn 05 ngay lúc khách đổi món';
  let userNoteBy: string | null = 'thungan01';
  let userNoteAt: string | null = '2026-12-14T13:05:00.000Z';

  const makeIssue = () => ({
    id: ISSUE_ID,
    fingerprint: 'fp-split-kitchen-500',
    source: 'API' as const,
    severity: 'ERROR' as const,
    status: issueStatus,
    statusCode: 500,
    errorCode: 'INTERNAL_SERVER_ERROR',
    method: 'POST',
    route: '/api/v1/pos/orders/:id/split-kitchen',
    handler: 'PosController.splitKitchen',
    title: 'POST /api/v1/pos/orders/:id/split-kitchen',
    sampleMessage: 'Prisma P2025: Record to update not found',
    occurrenceCount: 4,
    affectedActorCount: 2,
    firstSeenAt: '2026-12-14T12:45:00.000Z',
    lastSeenAt: '2026-12-14T13:04:00.000Z',
    resolvedAt: issueStatus === 'OPEN' ? null : '2026-12-14T13:10:00.000Z',
    resolvedById: issueStatus === 'OPEN' ? null : 1,
    resolvedNote: issueStatus === 'OPEN' ? null : 'Đã xử lý xong',
    lastEventId: EVENT_ID,
    hasStaffNote: Boolean(userNote),
  });

  const makeDetail = () => ({
    issue: makeIssue(),
    selectedEvent: {
      id: EVENT_ID,
      issueId: ISSUE_ID,
      requestId: REQUEST_ID,
      occurredAt: '2026-12-14T13:04:00.000Z',
      statusCode: 500,
      errorCode: 'INTERNAL_SERVER_ERROR',
      prismaCode: 'P2025',
      errorName: 'PrismaClientKnownRequestError',
      errorMessage: 'Prisma P2025: Record to update not found in order_items',
      stackTrace:
        'PrismaClientKnownRequestError: Record to update not found\n  at PosService.splitKitchen (pos.service.ts:418:19)\n  at PosController.splitKitchen (pos.controller.ts:210:12)',
      componentStack: null,
      method: 'POST',
      path: '/api/v1/pos/orders/812/split-kitchen',
      route: '/api/v1/pos/orders/:id/split-kitchen',
      handler: 'PosController.splitKitchen',
      requestContext: { params: { id: '812' }, query: {}, body: { itemIds: [4012] } },
      breadcrumbs: [
        { at: '2026-12-14T13:03:45.000Z', type: 'NAV', label: '/pos/touch' },
        { at: '2026-12-14T13:03:58.000Z', type: 'CLICK', label: 'btn-split-kitchen' },
      ],
      actorType: 'STAFF' as const,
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
      userNote,
      userNoteAt,
      userNoteBy,
    },
    recentEvents: [
      {
        id: EVENT_ID,
        requestId: REQUEST_ID,
        occurredAt: '2026-12-14T13:04:00.000Z',
        actorType: 'STAFF' as const,
        actorUsername: 'thungan01',
        actorRole: 'Thu ngân',
        qrTableName: null,
        hasUserNote: Boolean(userNote),
      },
    ],
  });

  async function attachSystemErrorRoutes(
    page: Page,
    options: { initialAuthenticated: boolean; user?: typeof MOCK_SUPER_ADMIN },
  ) {
    let isAuthed = options.initialAuthenticated;
    const activeUser = options.user ?? MOCK_SUPER_ADMIN;
    const telemetryCalls: Array<{ kind: string; pageUrl: string }> = [];

    await page.route('**/api/v1/**', async (route) => {
      const url = new URL(route.request().url());
      const pathname = url.pathname;
      const method = route.request().method();
      const json = (data: unknown, status = 200) =>
        route.fulfill({
          status,
          contentType: 'application/json',
          body: JSON.stringify(data),
        });

      if (pathname.endsWith('/auth/login') && method === 'POST') {
        isAuthed = true;
        return json({
          accessToken: 'mock-superadmin-jwt',
          refreshToken: 'mock-refresh-token',
          user: VALID_SUPER_ADMIN_LOGIN_USER,
        });
      }

      if (pathname.endsWith('/auth/refresh') || pathname.endsWith('/auth/me')) {
        if (!isAuthed) return json({ code: 'AUTH_TOKEN_MISSING' }, 401);
        return json({ accessToken: 'mock-superadmin-jwt', user: activeUser });
      }

      if (pathname.endsWith('/telemetry/client-errors') && method === 'POST') {
        try {
          const parsed = JSON.parse(route.request().postData() ?? '{}') as { kind: string; pageUrl: string };
          telemetryCalls.push(parsed);
        } catch {
          // ignore
        }
        return json({ accepted: true, eventId: EVENT_ID });
      }

      if (pathname.endsWith('/telemetry/error-notes') && method === 'POST') {
        const parsed = JSON.parse(route.request().postData() ?? '{}') as { note: string };
        userNote = parsed.note;
        userNoteBy = activeUser.username;
        userNoteAt = '2026-12-14T13:06:00.000Z';
        return json({
          eventId: EVENT_ID,
          issueId: ISSUE_ID,
          userNote,
          userNoteAt,
          userNoteBy,
        });
      }

      if (pathname === '/api/v1/system-errors' && method === 'GET') {
        return json({
          items: [makeIssue()],
          total: 1,
          page: 1,
          limit: 20,
          stats: {
            openCount: issueStatus === 'OPEN' ? 1 : 0,
            criticalOpenCount: issueStatus === 'OPEN' ? 1 : 0,
            eventsLast24h: 4,
            resolvedCount: issueStatus === 'RESOLVED' ? 1 : 0,
          },
        });
      }

      if (pathname === `/api/v1/system-errors/events/${EVENT_ID}` && method === 'GET') {
        return json(makeDetail());
      }

      if (pathname === `/api/v1/system-errors/${ISSUE_ID}` && method === 'GET') {
        return json(makeDetail());
      }

      if (pathname === `/api/v1/system-errors/${ISSUE_ID}/status` && method === 'PATCH') {
        const parsed = JSON.parse(route.request().postData() ?? '{}') as {
          status: 'OPEN' | 'RESOLVED' | 'IGNORED';
        };
        issueStatus = parsed.status;
        return json(makeIssue());
      }

      await route.fallback();
    });

    return {
      telemetryCalls,
      setStatus: (s: 'OPEN' | 'RESOLVED' | 'IGNORED') => {
        issueStatus = s;
      },
      getStatus: () => issueStatus,
      getUserNote: () => userNote,
    };
  }

  return { attachSystemErrorRoutes };
}

test.describe('System Errors — End-to-End Flows', () => {
  test('deep-link /system-errors?id=<eventId> redirects through /login back to detail drawer and resolves issue', async ({
    page,
  }) => {
    const { attachSystemErrorRoutes } = createSystemErrorFixtures();
    await setupMockApi(page, { authenticated: false });
    const ctrl = await attachSystemErrorRoutes(page, { initialAuthenticated: false });

    await page.goto(`/system-errors?id=${EVENT_ID}`, { waitUntil: 'domcontentloaded' });
    await expect(page).toHaveURL(/\/login/);

    await page.locator('input[name="username"]').fill('admin');
    await page.locator('input[name="password"]').fill('Password@123');
    await page.locator('button[type="submit"]').click();

    await expect(page).toHaveURL(new RegExp(`/system-errors\\?id=${EVENT_ID}`));
    await expect(page.getByTestId('system-error-detail-drawer')).toBeVisible();
    await expect(page.getByTestId('detail-staff-note-card')).toContainText('Em bấm in bếp bàn 05');

    await page.getByTestId('system-error-resolve-btn').click();
    await expect.poll(() => ctrl.getStatus()).toBe('RESOLVED');
  });

  test('blocks non-superadmin staff at /system-errors with in-place 403 RBAC screen', async ({
    page,
  }) => {
    const { attachSystemErrorRoutes } = createSystemErrorFixtures();
    await setupMockApi(page, { authenticated: true });
    await attachSystemErrorRoutes(page, {
      initialAuthenticated: true,
      user: {
        ...MOCK_SUPER_ADMIN,
        id: 2,
        username: 'thungan01',
        isSuperAdmin: false,
      },
    });

    await page.goto('/system-errors', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('rbac-forbidden-screen')).toBeVisible();
    await expect(page).toHaveURL(/\/system-errors/);
  });

  test('hides staff note box on Guest QR error screen while still sending background telemetry', async ({
    page,
  }) => {
    const { attachSystemErrorRoutes } = createSystemErrorFixtures();
    await setupMockApi(page, { authenticated: false });
    const ctrl = await attachSystemErrorRoutes(page, { initialAuthenticated: false });

    await page.route('**/api/v1/public/menu*', async (route) => {
      await route.fulfill({
        status: 502,
        contentType: 'text/html',
        body: '<html>502 Bad Gateway</html>',
      });
    });

    await page.goto(`/q/${MOCK_QR_TOKEN}`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Máy chủ quán đang khởi động lại' })).toBeVisible();
    await expect(page.getByTestId('error-staff-note-panel')).toHaveCount(0);
    await expect.poll(() => ctrl.telemetryCalls.length).toBeGreaterThan(0);
  });
});
