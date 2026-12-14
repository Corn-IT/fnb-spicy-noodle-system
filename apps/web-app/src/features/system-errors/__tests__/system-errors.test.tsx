import { UserPermissionsSchema } from '@fnb/shared';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SystemErrorsPage } from '@/features/system-errors';
import { APP_NAVIGATION_ROUTE_MAP, canUserAccessRoute } from '@/lib/app-navigation';
import { apiClient } from '@/lib/api-client';
import { QueryProvider, queryClient } from '@/providers/query-provider';
import { useAuthStore, type AuthenticatedUser } from '@/stores/auth.store';

const issueId = '11111111-1111-4111-8111-111111111111';
const eventId1 = '22222222-2222-4222-8222-222222222222';
const eventId2 = '33333333-3333-4333-8333-333333333333';

const mockListResponse = {
  items: [
    {
      id: issueId,
      fingerprint: 'fp-split-kitchen',
      source: 'API',
      severity: 'ERROR',
      status: 'OPEN',
      statusCode: 500,
      errorCode: 'INTERNAL_SERVER_ERROR',
      method: 'POST',
      route: '/api/v1/pos/orders/:id/split-kitchen',
      handler: 'PosController.splitKitchen',
      title: 'POST /api/v1/pos/orders/:id/split-kitchen',
      sampleMessage: 'Prisma P2025: Record to update not found',
      occurrenceCount: 2,
      affectedActorCount: 1,
      firstSeenAt: '2026-12-14T12:00:00.000Z',
      lastSeenAt: '2026-12-14T12:05:00.000Z',
      resolvedAt: null,
      resolvedById: null,
      resolvedNote: null,
      lastEventId: eventId2,
      hasStaffNote: true,
    },
  ],
  total: 1,
  page: 1,
  limit: 20,
  stats: {
    openCount: 1,
    criticalOpenCount: 1,
    eventsLast24h: 2,
    resolvedCount: 0,
  },
};

function makeDetailResponse(selectedId: string) {
  return {
    issue: mockListResponse.items[0],
    selectedEvent: {
      id: selectedId,
      issueId,
      requestId: '44444444-4444-4444-8444-444444444444',
      occurredAt: selectedId === eventId2 ? '2026-12-14T12:05:00.000Z' : '2026-12-14T12:00:00.000Z',
      statusCode: 500,
      errorCode: 'INTERNAL_SERVER_ERROR',
      prismaCode: 'P2025',
      errorName: 'PrismaClientKnownRequestError',
      errorMessage: selectedId === eventId2 ? 'Latest occurrence P2025' : 'Earlier occurrence P2025',
      stackTrace: 'PrismaClientKnownRequestError: Record not found\n  at PosService.splitKitchen',
      componentStack: null,
      method: 'POST',
      path: '/api/v1/pos/orders/812/split-kitchen',
      route: '/api/v1/pos/orders/:id/split-kitchen',
      handler: 'PosController.splitKitchen',
      requestContext: { params: { id: '812' }, body: { itemIds: [1] } },
      breadcrumbs: [{ at: '2026-12-14T12:04:55.000Z', type: 'CLICK', label: 'btn-split-kitchen' }],
      actorType: 'STAFF',
      actorUserId: 2,
      actorUsername: 'thungan01',
      actorRole: 'Thu ngân',
      qrTableName: null,
      clientIp: '127.0.0.1',
      userAgent: 'Chrome/131.0',
      browser: 'Chrome/131.0',
      deviceType: 'tablet',
      buildVersion: 'index-abc123.js',
      pageUrl: '/pos/touch',
      userNote: selectedId === eventId2 ? 'Khách vừa đổi món trên QR' : null,
      userNoteAt: selectedId === eventId2 ? '2026-12-14T12:05:30.000Z' : null,
      userNoteBy: selectedId === eventId2 ? 'thungan01' : null,
    },
    recentEvents: [
      {
        id: eventId2,
        requestId: '44444444-4444-4444-8444-444444444444',
        occurredAt: '2026-12-14T12:05:00.000Z',
        actorType: 'STAFF',
        actorUsername: 'thungan01',
        actorRole: 'Thu ngân',
        qrTableName: null,
        hasUserNote: true,
      },
      {
        id: eventId1,
        requestId: '55555555-5555-4555-8555-555555555555',
        occurredAt: '2026-12-14T12:00:00.000Z',
        actorType: 'STAFF',
        actorUsername: 'thungan01',
        actorRole: 'Thu ngân',
        qrTableName: null,
        hasUserNote: false,
      },
    ],
  };
}

describe('SystemErrorsPage & SuperAdmin Navigation', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    queryClient.clear();
    useAuthStore.getState().setAuth({
      accessToken: 'super-admin-token',
      user: {
        id: 1,
        employeeId: 1,
        username: 'admin',
        fullName: 'Chủ quán',
        isSuperAdmin: true,
        permissions: UserPermissionsSchema.parse({}),
      },
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('restricts /system-errors navigation strictly to Super Admin', () => {
    const route = APP_NAVIGATION_ROUTE_MAP.get('/system-errors')!;
    expect(route).toBeDefined();
    expect(route.requireSuperAdmin).toBe(true);

    const regularStaff: AuthenticatedUser = {
      id: 2,
      employeeId: 2,
      username: 'cashier01',
      fullName: 'Thu ngân',
      isSuperAdmin: false,
      permissions: UserPermissionsSchema.parse({ pos: { view: true }, settings: { view: true } }),
    };
    const superAdmin: AuthenticatedUser = { ...regularStaff, id: 1, isSuperAdmin: true };

    expect(canUserAccessRoute(null, route)).toBe(false);
    expect(canUserAccessRoute(regularStaff, route)).toBe(false);
    expect(canUserAccessRoute(superAdmin, route)).toBe(true);
  });

  it('auto-opens detail drawer from Telegram ?id=<eventId>, switches sample events, and marks RESOLVED', async () => {
    const getSpy = vi.spyOn(apiClient, 'get').mockImplementation(async (path: string, options) => {
      if (path === '/api/v1/system-errors') return mockListResponse;
      if (path === `/api/v1/system-errors/events/${eventId2}`) return makeDetailResponse(eventId2);
      if (path === `/api/v1/system-errors/${issueId}`) {
        const evId = String(options?.params?.eventId ?? eventId2);
        return makeDetailResponse(evId);
      }
      throw new Error(`Unexpected GET ${path}`);
    });
    const patchSpy = vi.spyOn(apiClient, 'patch').mockResolvedValue({
      ...mockListResponse.items[0],
      status: 'RESOLVED',
      resolvedAt: '2026-12-14T12:10:00.000Z',
      resolvedById: 1,
      resolvedNote: 'Đã xử lý',
    });

    render(
      <QueryProvider>
        <MemoryRouter initialEntries={[`/system-errors?id=${eventId2}`]}>
          <SystemErrorsPage />
        </MemoryRouter>
      </QueryProvider>,
    );

    expect(await screen.findByTestId('system-error-detail-drawer')).toBeInTheDocument();
    expect(await screen.findByTestId('detail-staff-note-card')).toHaveTextContent('Khách vừa đổi món trên QR');
    expect(screen.getByText('Tác động & Gợi ý xử lý')).toBeInTheDocument();
    expect(screen.getByText('Latest occurrence P2025')).toBeInTheDocument();

    // Switch sample event in dropdown
    fireEvent.change(screen.getByTestId('system-error-sample-select'), { target: { value: eventId1 } });
    expect(await screen.findByText('Earlier occurrence P2025')).toBeInTheDocument();

    // Mark RESOLVED
    fireEvent.click(screen.getByTestId('system-error-resolve-btn'));
    await waitFor(() => {
      expect(patchSpy).toHaveBeenCalledWith(
        `/api/v1/system-errors/${issueId}/status`,
        { status: 'RESOLVED' },
      );
    });

    // Status filter changes trigger new list fetch
    fireEvent.change(screen.getByTestId('system-errors-status-filter'), { target: { value: 'ALL' } });
    await waitFor(() => {
      expect(getSpy).toHaveBeenCalledWith(
        '/api/v1/system-errors',
        expect.objectContaining({
          params: expect.objectContaining({ status: 'ALL' }),
        }),
      );
    });
  });
});
