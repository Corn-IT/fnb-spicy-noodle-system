import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { apiClient, clearNetworkErrorTrackingForTests } from '@/lib/api-client';
import {
  clearBreadcrumbs,
  getBreadcrumbs,
  installBreadcrumbCollectors,
  pushBreadcrumb,
} from '@/lib/error-breadcrumbs';
import {
  clearTelemetryDedupeCacheForTests,
  installGlobalErrorTelemetry,
  reportClientError,
  setClientTelemetryEnabledInTests,
  submitErrorStaffNote,
} from '@/lib/error-telemetry';
import { useAuthStore } from '@/stores/auth.store';

describe('error-breadcrumbs & error-telemetry', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    clearBreadcrumbs();
    clearTelemetryDedupeCacheForTests();
    setClientTelemetryEnabledInTests(true);
    useAuthStore.getState().clearAuth();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    setClientTelemetryEnabledInTests(false);
    clearBreadcrumbs();
    clearTelemetryDedupeCacheForTests();
    clearNetworkErrorTrackingForTests();
  });

  it('caps ring buffer at 15 items, redacts QR tokens, and never captures input values', () => {
    for (let i = 1; i <= 20; i += 1) {
      pushBreadcrumb({
        type: 'CLICK',
        label: `action-${i}`,
      });
    }
    const items = getBreadcrumbs();
    expect(items).toHaveLength(15);
    expect(items[0]?.label).toBe('action-6');
    expect(items[14]?.label).toBe('action-20');

    pushBreadcrumb({ type: 'NAV', label: '/qr/secret-qr-token-123?foo=bar' });
    const latest = getBreadcrumbs().at(-1);
    expect(latest?.label).toBe('/qr/[REDACTED]');

    // Collector ignores raw input values and captures testid only
    const cleanup = installBreadcrumbCollectors();
    const input = document.createElement('input');
    input.value = 'SuperSecretPassword123';
    input.setAttribute('data-testid', 'login-password-input');
    const btn = document.createElement('button');
    btn.setAttribute('data-testid', 'btn-submit-order');
    document.body.appendChild(input);
    document.body.appendChild(btn);

    try {
      input.click();
      btn.click();
      const labels = getBreadcrumbs().map((b) => b.label);
      expect(labels).toContain('[input:login-password-input]');
      expect(labels).toContain('btn-submit-order');
      expect(JSON.stringify(getBreadcrumbs())).not.toContain('SuperSecretPassword123');
    } finally {
      input.remove();
      btn.remove();
      cleanup();
    }
  });

  it('reports client errors with dedupe (10s), skips telemetry URLs, and submits staff notes', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          accepted: true,
          eventId: '11111111-1111-4111-8111-111111111111',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    useAuthStore.getState().setAuth({
      accessToken: 'staff-jwt-token',
      user: {
        id: 2,
        employeeId: 10,
        username: 'thungan01',
        fullName: 'Thu Ngân 01',
        isSuperAdmin: false,
        permissions: {} as never,
      },
    });

    // Ignored when message references telemetry endpoint
    const skipped = await reportClientError({
      kind: 'NETWORK_ERROR',
      errorMessage: 'Failed POST /api/v1/telemetry/client-errors',
    });
    expect(skipped).toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();

    // First report sends POST with Authorization header and breadcrumbs
    const firstId = await reportClientError({
      kind: 'RUNTIME_CRASH',
      errorName: 'TypeError',
      errorMessage: 'Cannot read comboItems',
      pageUrl: '/pos/touch',
    });
    expect(firstId).toBe('11111111-1111-4111-8111-111111111111');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Second identical report within 10s is deduped locally
    const secondId = await reportClientError({
      kind: 'RUNTIME_CRASH',
      errorName: 'TypeError',
      errorMessage: 'Cannot read comboItems',
      pageUrl: '/pos/touch',
    });
    expect(secondId).toBe('11111111-1111-4111-8111-111111111111');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Staff note submission
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          eventId: '11111111-1111-4111-8111-111111111111',
          issueId: '22222222-2222-4222-8222-222222222222',
          userNote: 'Bấm tách món bàn 05',
          userNoteAt: '2026-12-14T13:05:00.000Z',
          userNoteBy: 'thungan01',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    const noteRes = await submitErrorStaffNote({
      eventId: '11111111-1111-4111-8111-111111111111',
      note: 'Bấm tách món bàn 05',
    });
    expect(noteRes.userNoteBy).toBe('thungan01');
  });

  it('installs global error and unhandledrejection listeners skipping ResizeObserver and backend-tracked errors', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ accepted: true }), { status: 200 }),
    );
    const cleanup = installGlobalErrorTelemetry();
    try {
      // Benign ResizeObserver warning ignored
      window.dispatchEvent(new ErrorEvent('error', { message: 'ResizeObserver loop limit exceeded' }));
      expect(fetchMock).not.toHaveBeenCalled();

      // Third-party WebView / browser extension noise ignored
      window.dispatchEvent(
        new ErrorEvent('error', {
          message: 'Uncaught ReferenceError: zaloJSV2 is not defined',
          filename: '<anonymous>',
        }),
      );
      window.dispatchEvent(
        new ErrorEvent('error', {
          message: 'TypeError: Cannot read properties of null',
          filename: 'chrome-extension://abcdef/content.js',
        }),
      );
      expect(fetchMock).not.toHaveBeenCalled();

      // Chunk load error captured
      window.dispatchEvent(
        new ErrorEvent('error', { message: 'Failed to fetch dynamically imported module /assets/pos.js' }),
      );
      await vi.waitFor(() => {
        expect(fetchMock).toHaveBeenCalledTimes(1);
      });

      // Unhandled rejection WITH requestId is skipped (already tracked on BE)
      const trackedRejection = new CustomEvent('unhandledrejection') as unknown as PromiseRejectionEvent;
      Object.defineProperty(trackedRejection, 'reason', {
        value: { requestId: '33333333-3333-4333-8333-333333333333', message: 'Backend 500' },
      });
      window.dispatchEvent(trackedRejection);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      cleanup();
    }
  });

  it('auto-detects data-qr-table-name from DOM when reporting QR errors', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ accepted: true, eventId: '44444444-4444-4444-8444-444444444444' }), { status: 201 }),
    );
    const marker = document.createElement('div');
    marker.setAttribute('data-qr-table-name', 'Bàn 08');
    document.body.appendChild(marker);
    try {
      await reportClientError({
        kind: 'NETWORK_ERROR',
        errorMessage: 'Network timeout',
        pageUrl: '/q/my-secret-token',
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const sentBody = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as {
        pageUrl: string;
        qrTableName?: string;
      };
      expect(sentBody.pageUrl).toBe('/q/[REDACTED]');
      expect(sentBody.qrTableName).toBe('Bàn 08');
    } finally {
      marker.remove();
    }
  });

  it('gates client NETWORK_ERROR telemetry: skips offline/hidden/passive polling, delays GET until retry fails, reports POST immediately with endpoint', async () => {
    clearNetworkErrorTrackingForTests();
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
      if (url.includes('/api/v1/telemetry/client-errors')) {
        return new Response(JSON.stringify({ accepted: true, eventId: '55555555-5555-4555-8555-555555555555' }), { status: 201 });
      }
      throw new TypeError('Failed to fetch');
    });

    const telemetryCalls = () =>
      fetchMock.mock.calls.filter(([input]) => String(input).includes('/api/v1/telemetry/client-errors'));

    // 1. Offline device skips telemetry
    const onlineSpy = vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
    await expect(apiClient.post('/api/v1/public/orders/qr', {})).rejects.toThrow();
    expect(telemetryCalls()).toHaveLength(0);

    // Restore online, hidden tab skips telemetry
    onlineSpy.mockReturnValue(true);
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    await expect(apiClient.post('/api/v1/public/orders/qr', {})).rejects.toThrow();
    expect(telemetryCalls()).toHaveLength(0);

    // Visible + online: passive polling GET /api/v1/public/store-settings skips even twice
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    await expect(apiClient.get('/api/v1/public/store-settings', { skipAuthRefresh: true })).rejects.toThrow();
    await expect(apiClient.get('/api/v1/public/store-settings', { skipAuthRefresh: true })).rejects.toThrow();
    expect(telemetryCalls()).toHaveLength(0);

    // 2. Primary GET skips 1st transient drop, reports on 2nd consecutive failure within 30s
    await expect(apiClient.get('/api/v1/pos/tables', { skipAuthRefresh: true })).rejects.toThrow();
    expect(telemetryCalls()).toHaveLength(0);
    await expect(apiClient.get('/api/v1/pos/tables', { skipAuthRefresh: true })).rejects.toThrow();
    await vi.waitFor(() => {
      expect(telemetryCalls()).toHaveLength(1);
    });
    const getBody = JSON.parse(String(telemetryCalls()[0]?.[1]?.body)) as { errorMessage: string };
    expect(getBody.errorMessage).toContain('GET /api/v1/pos/tables —');

    // 3. POST mutation reports immediately on 1st failure with METHOD + path
    await expect(apiClient.post('/api/v1/public/orders/qr', {}, { skipAuthRefresh: true })).rejects.toThrow();
    await vi.waitFor(() => {
      expect(telemetryCalls()).toHaveLength(2);
    });
    const postBody = JSON.parse(String(telemetryCalls()[1]?.[1]?.body)) as { errorMessage: string };
    expect(postBody.errorMessage).toContain('POST /api/v1/public/orders/qr —');
  });

  it('skips all client error telemetry when authenticated user is a system account', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ accepted: true }), { status: 200 }),
    );

    useAuthStore.getState().setAuth({
      accessToken: 'sys-jwt-token',
      user: {
        id: 99,
        employeeId: 99,
        username: 'sys_maint',
        fullName: 'System Maintainer',
        isSuperAdmin: true,
        isSystemAccount: true,
        permissions: {} as never,
      },
    });

    const eventId = await reportClientError({
      kind: 'RUNTIME_CRASH',
      errorName: 'TypeError',
      errorMessage: 'Silent system crash',
      pageUrl: '/pos',
    });

    expect(eventId).toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
