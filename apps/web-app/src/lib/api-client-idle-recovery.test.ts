import { ErrorCodes, UserPermissionsSchema } from '@fnb/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useToastStore } from '@/components/ui/toast';
import { env } from '@/config/env';
import { apiClient, getJwtExpirationMs, getJwtSessionId, refreshAccessToken } from '@/lib/api-client';
import { useAuthStore } from '@/stores/auth.store';
import { STORE_MESSAGES_CACHE_KEY } from '@/utils/store-messages-cache';

const user = { id: 10, employeeId: 10, username: 'cashier', isSuperAdmin: false, permissions: UserPermissionsSchema.parse({}) };
const never = () => new Promise<never>(() => undefined);

describe('idle HTTP recovery', () => {
  beforeEach(() => { vi.useFakeTimers(); useAuthStore.getState().setAuth({ accessToken: 'old', user }); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); useAuthStore.getState().clearAuth(); });

  it.each(['fetch', 'body'])('bounds shared refresh %s and releases it for later recovery', async (phase) => {
    const fetchMock = vi.fn().mockImplementationOnce(phase === 'fetch' ? never : async () => ({ ok: true, json: never }))
      .mockResolvedValueOnce(new Response('{"accessToken":"recovered"}'));
    vi.stubGlobal('fetch', fetchMock);
    const first = refreshAccessToken();
    const second = refreshAccessToken();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(await first).toBeNull(); expect(await second).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[1].signal.aborted).toBe(true);
    expect(useAuthStore.getState().accessToken).toBe('old');
    expect(await refreshAccessToken()).toBe('recovered');
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([200, 401, 503])('bounds a stalled %s response body even with a caller signal', async (status) => {
    const fetchMock = vi.fn().mockResolvedValue({ status, ok: status === 200, text: never });
    vi.stubGlobal('fetch', fetchMock);
    const result = apiClient.post('/api/v1/pos/orders', {}, { signal: new AbortController().signal }).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(await result).toMatchObject({ statusCode: 408 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('preserves AbortError for explicit cancellation', async () => {
    vi.stubGlobal('fetch', vi.fn(never));
    const controller = new AbortController();
    const result = apiClient.get('/api/v1/pos/tables', { signal: controller.signal }).catch((error: unknown) => error);
    controller.abort();
    expect(await result).toMatchObject({ name: 'AbortError' });
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(['/api/v1/pos/orders', '/api/v1/pos/orders/101/split-kitchen', '/api/v1/pos/orders/101/checkout'])('never replays a timed-out POST %s', async (path) => {
    const fetchMock = vi.fn(never);
    vi.stubGlobal('fetch', fetchMock);
    const pending = apiClient.post(path, {}).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(120 * 60_000);
    expect(await pending).toMatchObject({ statusCode: 408 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not send a pre-cancelled mutation', async () => {
    const fetchMock = vi.fn(never); vi.stubGlobal('fetch', fetchMock);
    const controller = new AbortController(); controller.abort();
    await expect(apiClient.post('/api/v1/pos/orders', {}, { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([new Response('broken-json'), new Response('{}', { status: 403 }), new Response('{}', { status: 503 })])('preserves session on malformed success or transient/permission refresh failure', async (response) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));
    expect(await refreshAccessToken()).toBeNull();
    expect(useAuthStore.getState().accessToken).toBe('old');
  });

  it('cancels one caller waiting for refresh without cancelling the shared refresh', async () => {
    useAuthStore.setState({ accessToken: null });
    let release!: (value: Response) => void;
    const fetchMock = vi.fn().mockImplementationOnce(() => new Promise<Response>((resolve) => { release = resolve; })).mockResolvedValueOnce(new Response('{"tables":[]}'));
    vi.stubGlobal('fetch', fetchMock);
    const controller = new AbortController();
    const cancelled = apiClient.get('/api/v1/pos/tables', { signal: controller.signal }).catch((error: unknown) => error);
    const shared = refreshAccessToken();
    controller.abort();
    expect(await cancelled).toMatchObject({ name: 'AbortError' });
    release(new Response('{"accessToken":"shared-fresh"}'));
    expect(await shared).toBe('shared-fresh');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not reuse a bootstrap refresh after a cross-tab account replacement', async () => {
    useAuthStore.setState({ accessToken: null });
    let release!: (value: Response) => void;
    const fetchMock = vi.fn().mockImplementationOnce(() => new Promise<Response>((resolve) => { release = resolve; })).mockResolvedValueOnce(new Response('{"accessToken":"account-b"}'));
    vi.stubGlobal('fetch', fetchMock);
    const pending = refreshAccessToken();
    useAuthStore.setState({ accessToken: null, user: { ...user, id: 20 } });
    expect(await refreshAccessToken()).toBe('account-b');
    release(new Response('{"accessToken":"account-a-late"}'));
    expect(await pending).toBeNull();
    expect(useAuthStore.getState().accessToken).toBe('account-b');
  });

  it('discards a completed profile request after another session becomes active', async () => {
    let finishResponse!: (response: Response) => void;
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => { finishResponse = resolve; })));
    const pending = apiClient.get('/api/v1/profile');
    const assertion = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    useAuthStore.getState().setAuth({ accessToken: 'account-b', user: { ...user, id: 20 } });
    finishResponse(new Response('{"id":10}'));
    await assertion;
    expect(useAuthStore.getState()).toMatchObject({ accessToken: 'account-b', user: { id: 20 } });
  });

  it.each(['AUTH_SESSION_REVOKED', 'AUTH_TOKEN_EXPIRED'])('ignores delayed %s after direct cross-tab account replacement', async (code) => {
    let release!: (value: Response) => void;
    const fetchMock = vi.fn(() => new Promise<Response>((resolve) => { release = resolve; }));
    vi.stubGlobal('fetch', fetchMock);
    const pending = apiClient.post('/api/v1/pos/orders', {}).catch((error: unknown) => error);
    useAuthStore.setState({ accessToken: 'account-b', user: { ...user, id: 20 } });
    release(new Response(JSON.stringify({ code, message: 'Unauthorized' }), { status: 401 }));
    expect(await pending).toMatchObject({ name: 'AbortError' });
    expect(useAuthStore.getState().accessToken).toBe('account-b');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each(['bootstrap', '401'])('does not send or replay a mutation after account replacement during %s refresh', async (phase) => {
    if (phase === 'bootstrap') useAuthStore.setState({ accessToken: null });
    let release!: (value: Response) => void;
    const refreshStarted = new Promise<void>((resolveStarted) => {
      const fetchMock = vi.fn(async (url: string) => {
        if (url.includes('/auth/refresh')) {
          resolveStarted();
          return new Promise<Response>((resolve) => { release = resolve; });
        }
        return new Response('{}', { status: 401 });
      });
      vi.stubGlobal('fetch', fetchMock);
    });
    const pending = apiClient.post('/api/v1/pos/orders', {}).catch((error: unknown) => error);
    await refreshStarted;
    useAuthStore.setState({ accessToken: 'account-b', user: { ...user, id: 20 } });
    release(new Response('{"accessToken":"account-a-late"}'));
    expect(await pending).toMatchObject({ name: 'AbortError' });
    expect(useAuthStore.getState().accessToken).toBe('account-b');
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(phase === 'bootstrap' ? 1 : 2);
  });

  it.each([200, 401])('ignores a late refresh %s after account replacement', async (status) => {
    let release!: (value: Response) => void;
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => { release = resolve; })));
    const pending = refreshAccessToken();
    useAuthStore.getState().clearAuth();
    useAuthStore.getState().setAuth({ accessToken: 'new-account', user: { ...user, id: 20 } });
    release(new Response('{"accessToken":"late"}', { status }));
    expect(await pending).toBeNull();
    expect(useAuthStore.getState().accessToken).toBe('new-account');
    expect(useAuthStore.getState().user?.id).toBe(20);
  });

  it.each([
    {
      label: 'truncated JSON',
      body: '{"tables":[{"id":1',
      headers: { 'Content-Type': 'application/json', 'X-Request-Id': '44444444-4444-4444-8444-444444444444' },
      expectedMessagePart: 'JSON hợp lệ',
    },
    {
      label: 'unexpected HTML proxy page',
      body: '<!DOCTYPE html><html><body>Proxy Login</body></html>',
      headers: { 'Content-Type': 'text/html', 'X-Request-Id': '55555555-5555-4555-8555-555555555555' },
      expectedMessagePart: 'trang HTML',
    },
  ])('classifies HTTP 200 $label as ApiClientError(DATA_VALIDATION_ERROR) instead of raw SyntaxError', async ({ body, headers, expectedMessagePart }) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(body, { status: 200, headers })));
    const err = await apiClient.get('/api/v1/settings').catch((e: unknown) => e);
    expect(err).toMatchObject({
      name: 'ApiClientError',
      statusCode: 200,
      code: 'DATA_VALIDATION_ERROR',
      requestId: headers['X-Request-Id'],
      message: expect.stringContaining(expectedMessagePart),
    });
  });

  it('returns undefined for empty/whitespace 200 or 205 responses and rejects invalid refresh token shapes safely', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn()
        .mockResolvedValueOnce(new Response('   \n', { status: 200 }))
        .mockResolvedValueOnce(new Response(null, { status: 205 }))
        .mockResolvedValueOnce(new Response(JSON.stringify({ accessToken: 123, user: 'corrupt' }), { status: 200 })),
    );
    expect(await apiClient.get('/api/v1/pos/ping')).toBeUndefined();
    expect(await apiClient.post('/api/v1/pos/ack')).toBeUndefined();
    expect(await refreshAccessToken()).toBeNull();
    expect(useAuthStore.getState().accessToken).toBe('old');
  });

  it('handles revoked 401 refresh, invalid JWT decode, /api/v1 base URL stripping, delete helper, and store overrides on malformed 200', async () => {
    // Malformed JWT payload safely returns null
    expect(getJwtExpirationMs('header.!!!not-base64!!!.sig')).toBeNull();
    expect(getJwtSessionId('header.!!!not-base64!!!.sig')).toBeNull();

    // Base URL ending in /api/v1 strips duplicate prefix cleanly + apiClient.delete works
    const origBase = env.VITE_API_BASE_URL;
    (env as { VITE_API_BASE_URL: string }).VITE_API_BASE_URL = 'https://pos.example.com/api/v1';
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    try {
      await apiClient.delete('/api/v1/pos/drafts/1');
      expect(fetchMock.mock.calls[0]?.[0]).toBe('https://pos.example.com/api/v1/pos/drafts/1');
      expect(fetchMock.mock.calls[0]?.[1]?.method).toBe('DELETE');
    } finally {
      (env as { VITE_API_BASE_URL: string }).VITE_API_BASE_URL = origBase;
    }

    // Store override applies to malformed 200 JSON responses
    localStorage.setItem(
      STORE_MESSAGES_CACHE_KEY,
      JSON.stringify({ 'error.http.DATA_VALIDATION_ERROR': { title: 'Tùy biến', description: 'Lỗi JSON riêng' } }),
    );
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{broken', { status: 200 })));
    await expect(apiClient.get('/api/v1/settings')).rejects.toMatchObject({
      code: 'DATA_VALIDATION_ERROR',
      message: 'Lỗi JSON riêng',
    });
    localStorage.removeItem(STORE_MESSAGES_CACHE_KEY);

    // Refresh 401 with AUTH_SESSION_REVOKED clears auth with SESSION_REVOKED notice
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ code: ErrorCodes.AUTH_SESSION_REVOKED }), { status: 401 }),
      ),
    );
    expect(await refreshAccessToken()).toBeNull();
    expect(useAuthStore.getState().user).toBeNull();
    expect(useAuthStore.getState().authNotice).toBe('SESSION_REVOKED');
  });

  it('applies HTTP store overrides without error code, title-only error code override, and 403 toast without clearing auth', async () => {
    useToastStore.getState().clearToasts();
    localStorage.setItem(
      STORE_MESSAGES_CACHE_KEY,
      JSON.stringify({
        'error.http.500': { title: 'Lỗi máy chủ tuỳ biến', description: 'Vui lòng thử lại' },
        'error.POS_TABLE_NOT_AVAILABLE': { title: 'Chỉ có tiêu đề tuỳ biến' },
      }),
    );

    vi.stubGlobal(
      'fetch',
      vi.fn()
        .mockResolvedValueOnce(new Response(JSON.stringify({ message: 'Raw 500' }), { status: 500 }))
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({ code: ErrorCodes.POS_TABLE_NOT_AVAILABLE, message: 'Raw conflict' }),
            { status: 409 },
          ),
        )
        .mockResolvedValueOnce(new Response(JSON.stringify({ message: 'Forbidden action' }), { status: 403 })),
    );

    await expect(apiClient.get('/api/v1/reports')).rejects.toMatchObject({
      statusCode: 500,
      message: 'Lỗi máy chủ tuỳ biến: Vui lòng thử lại',
    });

    await expect(apiClient.post('/api/v1/pos/orders', {})).rejects.toMatchObject({
      statusCode: 409,
      message: 'Chỉ có tiêu đề tuỳ biến',
    });

    await expect(apiClient.get('/api/v1/admin/only')).rejects.toMatchObject({
      statusCode: 403,
    });
    expect(useAuthStore.getState().user?.id).toBe(user.id);
    expect(
      useToastStore.getState().toasts.some((t) => t.title === 'Không đủ quyền truy cập (403)'),
    ).toBe(true);
    localStorage.removeItem(STORE_MESSAGES_CACHE_KEY);
  });

  it('preserves user session and avoids unauthenticated downstream 429/403 status & message mislabeling on bootstrap refresh failure', async () => {
    useAuthStore.setState({ accessToken: null, user });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ statusCode: 429, code: 'RATE_LIMIT_EXCEEDED' }), { status: 429 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ statusCode: 403, code: 'AUTH_ORIGIN_NOT_ALLOWED' }), { status: 403 }),
      );
    vi.stubGlobal('fetch', fetchMock);

    await expect(apiClient.get('/api/v1/employees')).rejects.toMatchObject({
      statusCode: 429,
      code: 'RATE_LIMIT_EXCEEDED',
      message: 'Thao tác làm mới phiên quá nhanh, vui lòng thử lại sau ít giây',
    });
    await expect(apiClient.get('/api/v1/employees')).rejects.toMatchObject({
      statusCode: 403,
      message: 'Yêu cầu làm mới phiên không được máy chủ cho phép',
    });
    // Each call must hit /auth/refresh once and never fire /employees without a Bearer token
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(useAuthStore.getState().user?.id).toBe(user.id);
  });
});
