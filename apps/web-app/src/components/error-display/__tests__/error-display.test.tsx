import { z } from 'zod';
import { HTTP_ERROR_CATALOG, UserPermissionsSchema } from '@fnb/shared';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import {
  createMemoryRouter,
  MemoryRouter,
  Route,
  RouterProvider,
  Routes,
} from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  AppShellRouteErrorElement,
  ErrorGalleryDialog,
  isGuestQrPathname,
  NotFoundPage,
  normalizeClientError,
  resolveStaffHomeDestination,
  RootRouteErrorElement,
  SystemErrorView,
} from '@/components/error-display';
import { RbacRouteGuard } from '@/components/layout/rbac-route-guard';
import { LoginPage } from '@/features/profile';
import { apiClient, ApiClientError } from '@/lib/api-client';
import * as appVersionSync from '@/lib/app-version-sync';
import * as errorTelemetry from '@/lib/error-telemetry';
import { QueryProvider, queryClient } from '@/providers/query-provider';
import { useAuthStore } from '@/stores/auth.store';
import { useToastStore } from '@/components/ui/toast';

function renderWithQueryAndRouter(ui: React.ReactNode, initialEntries: string[] = ['/']) {
  return render(
    <QueryProvider>
      <MemoryRouter
        initialEntries={initialEntries}
      >
        {ui}
      </MemoryRouter>
    </QueryProvider>,
  );
}

describe('System Error Display & Recovery Suite', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    useAuthStore.getState().clearAuth();
    useToastStore.getState().clearToasts();
  });

  it('normalizes every HTTP error code, Zod fieldErrors (422), 429 retryAfter, proxy HTML, chunk load, and network errors without leaking stacks', () => {
    const err422 = new ApiClientError({
      statusCode: 422,
      error: 'Unprocessable Entity',
      message: 'Dữ liệu không hợp lệ',
      code: 'VALIDATION_FAILED',
      details: {
        fieldErrors: {
          orderType: ['Phải là DINE_IN hoặc TAKEAWAY'],
          items: ['Cần tối thiểu 1 món'],
        },
      },
      requestId: '11111111-1111-4111-8111-111111111111',
    });

    const normalized422 = normalizeClientError(err422, { path: '/pos' });
    expect(normalized422.key).toBe('422');
    expect(normalized422.requestId).toBe('11111111-1111-4111-8111-111111111111');
    expect(normalized422.fieldErrors).toEqual([
      { field: 'orderType', messages: ['Phải là DINE_IN hoặc TAKEAWAY'] },
      { field: 'items', messages: ['Cần tối thiểu 1 món'] },
    ]);

    const err429 = new ApiClientError({
      statusCode: 429,
      error: 'Too Many Requests',
      message: 'Thao tác quá nhanh',
      code: 'RATE_LIMIT_EXCEEDED',
      details: { retryAfterSeconds: 12 },
    });
    const normalized429 = normalizeClientError(err429);
    expect(normalized429.key).toBe('429');
    expect(normalized429.reason).toContain('12 giây');

    const chunkErr = new TypeError('Failed to fetch dynamically imported module: https://pos.vn/assets/pos.js');
    expect(normalizeClientError(chunkErr).key).toBe('CHUNK_LOAD_ERROR');

    const networkErr = new ApiClientError({
      statusCode: 0,
      error: 'Network Error',
      code: 'NETWORK_ERROR',
      message: 'Mất kết nối tới máy chủ',
    });
    expect(normalizeClientError(networkErr).key).toBe('NETWORK_ERROR');

    const runtimeErr = new Error('Sensitive stack token secret');
    runtimeErr.stack = 'Error: secret\n at InternalDb.query (prisma.ts:44)';
    const normalizedCrash = normalizeClientError(runtimeErr);
    expect(normalizedCrash.key).toBe('RUNTIME_CRASH');
    expect(normalizedCrash.reason).not.toContain('InternalDb.query');
  });

  it('classifies response validation separately and strips data issues and QR secrets', () => {
    const error = z.object({ privateField: z.number() }).safeParse({ privateField: 'sensitive-payload' }).error!;
    const normalized = normalizeClientError(error, { path: '/q/private-token?jwt=secret#sensitive' });
    expect(normalized.key).toBe('DATA_VALIDATION_ERROR');
    expect(normalized.path).toBe('/q/[redacted]');
    expect(JSON.stringify(normalized)).not.toMatch(/privateField|private-token|sensitive-payload|jwt=secret/);
    expect(normalizeClientError(new Error('runtime')).key).toBe('RUNTIME_CRASH');
  });

  it('parses non-JSON 502 Caddy/Proxy HTML responses into crisp Vietnamese ApiClientError with X-Request-Id header', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('<html><body>502 Bad Gateway</body></html>', {
        status: 502,
        headers: {
          'Content-Type': 'text/html',
          'X-Request-Id': '22222222-2222-4222-8222-222222222222',
        },
      }),
    );

    await expect(apiClient.get('/api/v1/pos/tables')).rejects.toMatchObject({
      statusCode: 502,
      requestId: '22222222-2222-4222-8222-222222222222',
      message: expect.stringContaining('502'),
    });
  });

  it('renders 2-layer SystemErrorView with collapsible Technical Details & clipboard trace copy without leaking stack trace', () => {
    const clipboardMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: clipboardMock },
      configurable: true,
    });

    const err = new ApiClientError({
      statusCode: 500,
      error: 'Internal Server Error',
      message: 'Lỗi kết nối cơ sở dữ liệu',
      requestId: '33333333-3333-4333-8333-333333333333',
    });

    const onRetry = vi.fn();
    renderWithQueryAndRouter(<SystemErrorView error={err} onRetry={onRetry} />, ['/invoices']);

    expect(screen.getByTestId('error-status-badge')).toHaveTextContent('500 Internal Server Error');
    expect(screen.getByText('Vì sao lỗi này xảy ra?')).toBeInTheDocument();
    expect(screen.getByText('Hướng dẫn xử lý & Quay lại')).toBeInTheDocument();
    expect(screen.queryByTestId('error-tech-details-panel')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('error-tech-details-toggle'));
    const panel = screen.getByTestId('error-tech-details-panel');
    expect(panel).toBeInTheDocument();
    expect(panel).toHaveTextContent('33333333-3333-4333-8333-333333333333');
    expect(panel).toHaveTextContent('/invoices');

    fireEvent.click(screen.getByTestId('error-copy-trace-btn'));
    expect(clipboardMock).toHaveBeenCalledWith(
      expect.stringContaining('33333333-3333-4333-8333-333333333333'),
    );

    fireEvent.click(screen.getByTestId('error-retry-btn'));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('copies only safe diagnostics including ISO time, error class, browser and public entry filename', () => {
    const copy = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: copy }, configurable: true });
    const script = document.createElement('script');
    script.src = `${window.location.origin}/assets/index-public-build.js?secret=hidden`;
    document.head.append(script);
    const error = new Error('private-message payload=secret');
    error.name = 'secret-custom-class'; error.stack = 'private-stack';
    try {
      renderWithQueryAndRouter(<SystemErrorView error={error} />, ['/qr/private-token?auth=private-query#private-hash']);
      fireEvent.click(screen.getByTestId('error-tech-details-toggle'));
      fireEvent.click(screen.getByTestId('error-copy-trace-btn'));
      const diagnostic = copy.mock.calls[0]?.[0] as string;
      expect(diagnostic).toContain('Path: /qr/[redacted]');
      expect(diagnostic).toMatch(/Time: \d{4}-\d{2}-\d{2}T/);
      expect(diagnostic).toContain('Class: Error');
      expect(diagnostic).toContain('Browser:');
      expect(diagnostic).toContain('Build: index-public-build.js');
      expect(diagnostic).not.toMatch(/private|secret|stack|payload/);
    } finally { script.remove(); }
  });

  it('resolves smart home routes by role permissions cleanly on 403 Forbidden without clearing auth', () => {
    const cashierPerms = UserPermissionsSchema.parse({
      pos: { view: true },
    });
    const invoiceOnlyPerms = UserPermissionsSchema.parse({
      invoices: { view: true },
    });
    const emptyPerms = UserPermissionsSchema.parse({});

    expect(
      resolveStaffHomeDestination({
        id: 2,
        employeeId: 12,
        username: 'cashier01',
        isSuperAdmin: false,
        permissions: cashierPerms,
      }).path,
    ).toBe('/pos');

    expect(
      resolveStaffHomeDestination({
        id: 3,
        employeeId: 13,
        username: 'auditor',
        isSuperAdmin: false,
        permissions: invoiceOnlyPerms,
      }).path,
    ).toBe('/invoices');

    expect(
      resolveStaffHomeDestination({
        id: 4,
        employeeId: 14,
        username: 'minimal',
        isSuperAdmin: false,
        permissions: emptyPerms,
      }).path,
    ).toBe('/profile');

    useAuthStore.getState().setAuth({
      accessToken: 'cashier-tok',
      user: {
        id: 2,
        employeeId: 12,
        username: 'cashier01',
        isSuperAdmin: false,
        permissions: cashierPerms,
      },
    });

    renderWithQueryAndRouter(
      <Routes>
        <Route
          path="/rbac"
          element={
            <RbacRouteGuard module="rbac">
              <div>Secret RBAC</div>
            </RbacRouteGuard>
          }
        />
        <Route path="/pos" element={<h1>Màn hình POS</h1>} />
      </Routes>,
      ['/rbac'],
    );

    expect(screen.getByTestId('rbac-forbidden-screen')).toBeInTheDocument();
    expect(screen.getByText('@cashier01')).toBeInTheDocument();
    expect(screen.getByTestId('error-home-btn')).toHaveTextContent('Về Bán hàng POS');

    fireEvent.click(screen.getByTestId('error-home-btn'));
    expect(screen.getByRole('heading', { name: 'Màn hình POS' })).toBeInTheDocument();
    expect(useAuthStore.getState().accessToken).toBe('cashier-tok');
  });

  it('isolates QR Guest error screens cleanly without exposing staff links', () => {
    renderWithQueryAndRouter(<NotFoundPage variant="guest" />, ['/qr/']);

    expect(screen.getByTestId('not-found-page')).toHaveAttribute('data-error-key', '404');
    expect(screen.getByTestId('error-retry-btn')).toHaveTextContent('Tải lại thực đơn');
    expect(screen.queryByTestId('error-home-btn')).not.toBeInTheDocument();
    expect(screen.queryByTestId('error-back-btn')).not.toBeInTheDocument();
  });

  it('handles 404 wildcard routes and child route chunk crashes inside RouterProvider', async () => {
    function BrokenPage(): React.ReactElement {
      throw new TypeError('Failed to fetch dynamically imported module: chunk-123.js');
    }

    const router = createMemoryRouter(
      [
        {
          path: '/',
          errorElement: <RootRouteErrorElement />,
          children: [
            {
              errorElement: <AppShellRouteErrorElement />,
              children: [
                { path: 'broken', element: <BrokenPage /> },
                { path: '*', element: <NotFoundPage variant="section" /> },
              ],
            },
          ],
        },
      ],
      {
        initialEntries: ['/duong-dan-sai-404'],
      },
    );

    render(
      <QueryProvider>
        <RouterProvider router={router} />
      </QueryProvider>,
    );

    expect(await screen.findByTestId('not-found-page')).toHaveAttribute('data-error-key', '404');
    expect(screen.getByText(/Không tìm thấy trang hoặc dữ liệu/i)).toBeInTheDocument();

    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    await act(async () => {
      await router.navigate('/broken');
    });
    errSpy.mockRestore();
    await waitFor(() => {
      expect(screen.getByTestId('route-error-section')).toHaveAttribute(
        'data-error-key',
        'CHUNK_LOAD_ERROR',
      );
    });
    expect(screen.getByTestId('error-retry-btn')).toHaveTextContent('Tải lại trang mới');
  });

  it('displays explicit 401 reason banner on LoginPage when redirected from protected route or expired session', () => {
    render(
      <QueryProvider>
        <MemoryRouter
          initialEntries={[
            {
              pathname: '/login',
              state: { authNotice: 'SESSION_EXPIRED', from: { pathname: '/invoices' } },
            },
          ]}
        >
          <LoginPage />
        </MemoryRouter>
      </QueryProvider>,
    );

    const banner = screen.getByTestId('login-401-notice');
    expect(banner).toHaveTextContent('401 — Phiên đăng nhập đã hết hạn hoặc bị thu hồi');
  });

  it('allows previewing all 19 HTTP/System error screens and Guest/Staff modes in ErrorGalleryDialog', () => {
    renderWithQueryAndRouter(
      <ErrorGalleryDialog open onOpenChange={() => {}} />,
      ['/settings'],
    );

    expect(screen.getByTestId('error-gallery-dialog')).toBeInTheDocument();
    for (const entry of HTTP_ERROR_CATALOG) {
      expect(screen.getByTestId(`error-gallery-chip-${entry.key}`)).toBeInTheDocument();
    }

    fireEvent.click(screen.getByTestId('error-gallery-chip-502'));
    expect(screen.getByTestId('error-gallery-preview-card')).toHaveAttribute(
      'data-error-key',
      '502',
    );
    expect(screen.getByText('502 Bad Gateway')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('error-gallery-audience-guest'));
    expect(screen.getByTestId('error-gallery-preview-card')).toHaveTextContent(
      'Máy chủ quán đang khởi động lại',
    );
  });

  it('preserves cached data and dispatches destructive toast when background QueryCache refetch fails', async () => {
    queryClient.setQueryData(['test-bg-fail'], { ok: true });
    const existingQuery = queryClient.getQueryCache().find({ queryKey: ['test-bg-fail'] });
    expect(existingQuery).toBeDefined();

    const onError = queryClient.getQueryCache().config.onError;
    onError?.(
      new ApiClientError({
        statusCode: 503,
        error: 'Service Unavailable',
        message: 'Hệ thống đang bảo trì',
      }),
      existingQuery as never,
    );

    const toasts = useToastStore.getState().toasts;
    expect(toasts.some((t) => t.description?.includes('vẫn được giữ nguyên'))).toBe(true);
  });

  it('normalizes DATA_VALIDATION_ERROR ApiClientError cleanly for staff & guest, renders retry button, and avoids RUNTIME_CRASH toast', () => {
    const err = new ApiClientError({
      statusCode: 200,
      error: 'Unexpected HTML Response',
      code: 'DATA_VALIDATION_ERROR',
      message: 'Máy chủ hoặc cổng kết nối trả về trang HTML thay vì dữ liệu JSON.',
      requestId: '66666666-6666-4666-8666-666666666666',
    });

    const staffNorm = normalizeClientError(err, { audience: 'staff', path: '/settings' });
    expect(staffNorm.key).toBe('DATA_VALIDATION_ERROR');
    expect(staffNorm.title).toBe('Dữ liệu phản hồi chưa đúng cấu trúc');
    expect(staffNorm.reason).toContain('HTML');

    const guestNorm = normalizeClientError(err, { audience: 'guest', path: '/qr/token-secret' });
    expect(guestNorm.key).toBe('DATA_VALIDATION_ERROR');
    expect(guestNorm.reason).toBe('Thực đơn nhận được chưa đúng cấu trúc ứng dụng mong đợi.');
    expect(guestNorm.reason).not.toMatch(/HTML|JSON/);

    renderWithQueryAndRouter(<SystemErrorView error={err} />, ['/settings']);
    expect(screen.getByTestId('system-error-view')).toHaveAttribute('data-error-key', 'DATA_VALIDATION_ERROR');
    expect(screen.getByTestId('error-retry-btn')).toHaveTextContent('Thử tải lại');

    queryClient.setQueryData(['test-bg-malformed-json'], { ok: true });
    const existingQuery = queryClient.getQueryCache().find({ queryKey: ['test-bg-malformed-json'] });
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 10_000);
    try {
      const onError = queryClient.getQueryCache().config.onError;
      onError?.(err, existingQuery as never);
    } finally {
      nowSpy.mockRestore();
    }

    const toasts = useToastStore.getState().toasts;
    expect(
      toasts.some(
        (t) =>
          t.title === 'Dữ liệu phản hồi chưa đúng cấu trúc' &&
          t.description?.includes('vẫn được giữ nguyên'),
      ),
    ).toBe(true);
  });

  it('forces version check with resurface, reports DATA_VALIDATION_ERROR telemetry, adds 8s reload toast action for ZodError, and does not double-report NETWORK_ERROR', () => {
    const checkSpy = vi
      .spyOn(appVersionSync, 'checkForNewAppVersion')
      .mockResolvedValue({ hasUpdate: true, remoteHash: 'index-v2.js' });
    const navSpy = vi
      .spyOn(appVersionSync, 'performAppNavigation')
      .mockImplementation(() => undefined);
    const telemetrySpy = vi
      .spyOn(errorTelemetry, 'reportClientError')
      .mockResolvedValue('evt-1');

    const onError = queryClient.getQueryCache().config.onError;
    const baseNow = Date.now() + 20_000;
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(baseNow);

    try {
      // 1. ZodError with stale data -> forces version check + telemetry + toast with 8s duration & reload action
      const zodResult = z.object({ id: z.number() }).strict().safeParse({ id: 1, futureKey: true });
      expect(zodResult.success).toBe(false);
      if (zodResult.success) return;

      queryClient.setQueryData(['pos', 'tables'], { tables: [] });
      const tablesQuery = queryClient.getQueryCache().find({ queryKey: ['pos', 'tables'] });
      onError?.(zodResult.error, tablesQuery as never);

      expect(checkSpy).toHaveBeenCalledWith({ force: true, resurfaceBanner: true });
      expect(telemetrySpy).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: 'RUNTIME_CRASH',
          errorCode: 'DATA_VALIDATION_ERROR',
          errorMessage: expect.stringContaining('[query: ["pos","tables"]]'),
        }),
      );

      const schemaToast = useToastStore
        .getState()
        .toasts.find((t) => t.action?.label === 'Tải lại trang');
      expect(schemaToast).toBeDefined();
      expect(schemaToast?.duration).toBe(8_000);
      schemaToast?.action?.onClick();
      expect(navSpy).toHaveBeenCalledTimes(1);

      // 2. ZodError WITHOUT stale data -> still checks version & sends telemetry (no toast)
      checkSpy.mockClear();
      telemetrySpy.mockClear();
      const emptyQuery = { queryKey: ['menu', 'products'], state: { data: undefined } };
      onError?.(zodResult.error, emptyQuery as never);
      expect(checkSpy).toHaveBeenCalledWith({ force: true, resurfaceBanner: true });
      expect(telemetrySpy).toHaveBeenCalledTimes(1);

      // 3. NETWORK_ERROR / 500 -> does NOT trigger version check or duplicate telemetry
      checkSpy.mockClear();
      telemetrySpy.mockClear();
      const netErr = new ApiClientError({
        statusCode: 408,
        error: 'Request Timeout',
        code: 'NETWORK_ERROR',
        message: 'Timeout',
      });
      onError?.(netErr, tablesQuery as never);
      expect(checkSpy).not.toHaveBeenCalled();
      expect(telemetrySpy).not.toHaveBeenCalled();
    } finally {
      nowSpy.mockRestore();
      checkSpy.mockRestore();
      navSpy.mockRestore();
      telemetrySpy.mockRestore();
    }
  });

  it('covers SystemErrorView icon variants, fieldErrors, navigation callbacks, and RootRouteErrorElement staff/guest routes', async () => {
    // 1. Icon styles & fieldErrors rendering
    const err422 = new ApiClientError({
      statusCode: 422,
      error: 'Unprocessable Entity',
      message: 'Dữ liệu chưa hợp lệ',
      code: 'VALIDATION_FAILED',
      details: { fieldErrors: { tableId: ['Bàn không hợp lệ'] } },
    });
    const { rerender, unmount } = renderWithQueryAndRouter(
      <SystemErrorView error={err422} accountContextNote={<span>@cashier</span>} />,
      ['/pos'],
    );
    expect(screen.getByText('@cashier')).toBeInTheDocument();
    expect(screen.getByText('tableId')).toBeInTheDocument();
    expect(screen.getByText(/Bàn không hợp lệ/)).toBeInTheDocument();

    for (const key of ['401', '408', '504', '429', 'NETWORK_ERROR', '502', '503', 'CHUNK_LOAD_ERROR'] as const) {
      rerender(
        <QueryProvider>
          <MemoryRouter initialEntries={['/pos']}>
            <SystemErrorView statusKeyOverride={key} previewMode />
          </MemoryRouter>
        </QueryProvider>,
      );
      expect(screen.getByTestId('system-error-view')).toHaveAttribute('data-error-key', key);
    }

    // previewMode blocks callbacks safely
    fireEvent.click(screen.getByTestId('error-retry-btn'));
    fireEvent.click(screen.getByTestId('error-back-btn'));
    fireEvent.click(screen.getByTestId('error-home-btn'));

    // 2. Custom callbacks onBack, onGoHome, and default window.location.reload when no onRetry
    const onBack = vi.fn();
    const onGoHome = vi.fn();
    const reloadSpy = vi.fn();
    const origLocation = window.location;
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...origLocation, reload: reloadSpy },
    });
    try {
      rerender(
        <QueryProvider>
          <MemoryRouter initialEntries={['/pos']}>
            <SystemErrorView statusKeyOverride="503" onBack={onBack} onGoHome={onGoHome} />
          </MemoryRouter>
        </QueryProvider>,
      );
      fireEvent.click(screen.getByTestId('error-retry-btn'));
      fireEvent.click(screen.getByTestId('error-back-btn'));
      fireEvent.click(screen.getByTestId('error-home-btn'));
      expect(reloadSpy).toHaveBeenCalledTimes(1);
      expect(onBack).toHaveBeenCalledTimes(1);
      expect(onGoHome).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: origLocation });
      unmount();
    }

    // 3. Default handleBack (history <= 1 -> navigates home) & handleGoHome when 401/unauthenticated
    const origHistLen = window.history.length;
    Object.defineProperty(window.history, 'length', { configurable: true, value: 1 });
    try {
      const goHomeView = renderWithQueryAndRouter(
        <Routes>
          <Route path="/invoices" element={<SystemErrorView statusKeyOverride="401" />} />
          <Route path="/login" element={<div data-testid="login-dest">Login</div>} />
        </Routes>,
        ['/invoices'],
      );
      fireEvent.click(within(goHomeView.container).getByTestId('error-home-btn'));
      expect(within(goHomeView.container).getByTestId('login-dest')).toBeInTheDocument();
      goHomeView.unmount();

      const backView = renderWithQueryAndRouter(
        <Routes>
          <Route path="/invoices" element={<SystemErrorView statusKeyOverride="500" />} />
          <Route path="/login" element={<div data-testid="login-dest">Login</div>} />
        </Routes>,
        ['/invoices'],
      );
      fireEvent.click(within(backView.container).getByTestId('error-back-btn'));
      expect(within(backView.container).getByTestId('login-dest')).toBeInTheDocument();
      backView.unmount();
    } finally {
      Object.defineProperty(window.history, 'length', { configurable: true, value: origHistLen });
    }

    // 4. error-resolver branches: AbortError, Failed to fetch, custom store overrides, RouteErrorResponse, non-Error
    const abortErr = Object.assign(new Error('Aborted'), { name: 'AbortError' });
    const abortNorm = normalizeClientError(abortErr);
    expect(abortNorm.key).toBe('NETWORK_ERROR');
    expect(abortNorm.statusCode).toBe(408);
    expect(normalizeClientError(new TypeError('Failed to fetch')).key).toBe('NETWORK_ERROR');
    expect(normalizeClientError({ status: 503, statusText: 'Maintenance', internal: false, data: 'Đang bảo trì' }).key).toBe('503');
    expect(normalizeClientError({ status: 404, statusText: 'Not Found', internal: false, data: {} }).key).toBe('404');
    expect(normalizeClientError('raw-string-error').key).toBe('500');

    const customOverrideNorm = normalizeClientError(
      new ApiClientError({ statusCode: 409, error: 'Conflict', code: 'POS_TABLE_NOT_AVAILABLE', message: 'Raw' }),
      {
        customMessages: {
          'error.http.409': { title: 'Custom 409', description: 'Custom 409 desc' },
          'error.POS_TABLE_NOT_AVAILABLE': { title: 'Bàn bận rồi', description: 'Chọn bàn khác nhé' },
        },
      },
    );
    expect(customOverrideNorm.title).toBe('Bàn bận rồi');
    expect(customOverrideNorm.reason).toBe('Chọn bàn khác nhé');

    const httpOverrideOnly = normalizeClientError(
      new ApiClientError({ statusCode: 502, error: 'Bad Gateway', message: 'Bad Gateway' }),
      {
        customMessages: {
          'error.http.502': { title: 'Custom 502', description: 'Custom 502 desc' },
        },
      },
    );
    expect(httpOverrideOnly.title).toBe('Custom 502');
    expect(httpOverrideOnly.reason).toBe('Custom 502 desc');

    // 5. RootRouteErrorElement on both staff and /qr/* paths
    function CrashComponent(): React.ReactElement {
      throw new Error('Root crash');
    }
    const guestRouter = createMemoryRouter(
      [{ path: '/qr/:token', errorElement: <RootRouteErrorElement />, element: <CrashComponent /> }],
      { initialEntries: ['/qr/secret-tok'] },
    );
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const guestView = render(
        <QueryProvider>
          <RouterProvider router={guestRouter} />
        </QueryProvider>,
      );
      expect(await within(guestView.container).findByTestId('route-error-root')).toHaveAttribute('data-error-key', 'RUNTIME_CRASH');
      expect(within(guestView.container).getByTestId('error-retry-btn')).toHaveTextContent('Tải lại thực đơn');
      guestView.unmount();
    } finally {
      errSpy.mockRestore();
    }
  });

  it('isolates short /q and /q/* guest QR routes cleanly and supports main-*.js + execCommand copy fallback (Wave 18C)', async () => {
    expect(isGuestQrPathname('/q')).toBe(true);
    expect(isGuestQrPathname('/q/ban01-k7m9')).toBe(true);
    expect(isGuestQrPathname('/qr')).toBe(true);
    expect(isGuestQrPathname('/qr/ban01-k7m9')).toBe(true);
    expect(isGuestQrPathname('/qrst')).toBe(false);
    expect(isGuestQrPathname('/pos')).toBe(false);

    // 1. NotFoundPage at /q & /q/invalid/path stays in guest variant without POS text or staff links
    const notFoundView = renderWithQueryAndRouter(<NotFoundPage />, ['/q/extra/segment']);
    expect(screen.getByTestId('not-found-page')).toHaveAttribute('data-error-key', '404');
    expect(screen.getByText(/Đường dẫn QR bàn bạn mở không hợp lệ hoặc thiếu mã bàn/i)).toBeInTheDocument();
    expect(screen.queryByTestId('error-home-btn')).not.toBeInTheDocument();
    expect(screen.queryByTestId('error-back-btn')).not.toBeInTheDocument();
    notFoundView.unmount();

    // 2. RootRouteErrorElement at /q/:token renders guest UI without /login or staff back links
    function CrashComponent(): React.ReactElement {
      throw new Error('Chunk failure on /q route');
    }
    const shortQrRouter = createMemoryRouter(
      [{ path: '/q/:token', errorElement: <RootRouteErrorElement />, element: <CrashComponent /> }],
      { initialEntries: ['/q/ban01-k7m9'] },
    );
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const rootView = render(
        <QueryProvider>
          <RouterProvider router={shortQrRouter} />
        </QueryProvider>,
      );
      expect(await within(rootView.container).findByTestId('route-error-root')).toHaveAttribute('data-error-key', 'RUNTIME_CRASH');
      expect(within(rootView.container).getByTestId('error-retry-btn')).toHaveTextContent('Tải lại thực đơn');
      expect(within(rootView.container).queryByTestId('error-home-btn')).not.toBeInTheDocument();
      rootView.unmount();
    } finally {
      errSpy.mockRestore();
    }

    // 3. SystemErrorView detects main-*.js bundle and uses document.execCommand copy fallback
    const script = document.createElement('script');
    script.src = `${window.location.origin}/assets/main-prod-build.js`;
    document.body.appendChild(script);
    const originalClipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
    const execCommandMock = vi.fn(() => true);
    const originalExecCommand = document.execCommand;
    Object.defineProperty(document, 'execCommand', { configurable: true, value: execCommandMock });

    try {
      renderWithQueryAndRouter(<SystemErrorView statusKeyOverride="500" previewMode />, ['/pos']);
      fireEvent.click(screen.getByTestId('error-tech-details-toggle'));
      expect(screen.getByText('main-prod-build.js')).toBeInTheDocument();
      fireEvent.click(screen.getByTestId('error-copy-trace-btn'));
      await waitFor(() => {
        expect(execCommandMock).toHaveBeenCalledWith('copy');
        expect(screen.getByTestId('error-copy-trace-btn')).toHaveTextContent('Đã chép');
      });
    } finally {
      script.remove();
      if (originalClipboardDescriptor) {
        Object.defineProperty(navigator, 'clipboard', originalClipboardDescriptor);
      } else {
        delete (navigator as unknown as Record<string, unknown>).clipboard;
      }
      Object.defineProperty(document, 'execCommand', {
        configurable: true,
        value: originalExecCommand,
      });
    }
  });

  it('shows staff quick note box for logged-in staff on BE 500 requestId and hides it on Guest QR view', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          eventId: '77777777-7777-4777-8777-777777777777',
          issueId: '88888888-8888-4888-8888-888888888888',
          userNote: 'Bấm tách bếp bàn 05 bị lỗi 500',
          userNoteAt: '2026-12-14T13:10:00.000Z',
          userNoteBy: 'thungan01',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    useAuthStore.getState().setAuth({
      accessToken: 'staff-token-123',
      user: {
        id: 2,
        employeeId: 2,
        username: 'thungan01',
        fullName: 'Thu Ngân 01',
        isSuperAdmin: false,
        permissions: UserPermissionsSchema.parse({ pos: { view: true } }),
      },
    });

    const err = new ApiClientError({
      statusCode: 500,
      error: 'Internal Server Error',
      message: 'Lỗi máy chủ',
      requestId: '66666666-6666-4666-8666-666666666666',
    });

    const staffView = renderWithQueryAndRouter(<SystemErrorView variant="section" error={err} />, ['/pos']);
    expect(screen.getByTestId('error-staff-note-panel')).toBeInTheDocument();
    fireEvent.change(screen.getByTestId('error-staff-note-input'), {
      target: { value: 'Bấm tách bếp bàn 05 bị lỗi 500' },
    });
    fireEvent.click(screen.getByTestId('error-staff-note-submit'));

    expect(await screen.findByTestId('error-staff-note-submitted')).toHaveTextContent(
      'Bấm tách bếp bàn 05 bị lỗi 500',
    );
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/api/v1/telemetry/error-notes'),
      expect.objectContaining({ method: 'POST' }),
    );
    staffView.unmount();

    // Guest QR view MUST NOT expose staff note input even if error has requestId
    renderWithQueryAndRouter(<SystemErrorView variant="guest" error={err} />, ['/qr/table-1']);
    expect(screen.queryByTestId('error-staff-note-panel')).not.toBeInTheDocument();
  });
});
