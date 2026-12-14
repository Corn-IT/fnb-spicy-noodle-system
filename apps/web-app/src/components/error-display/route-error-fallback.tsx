import { isChunkLoadErrorMessage } from '@fnb/shared';
import * as React from 'react';
import { isRouteErrorResponse, useLocation, useRouteError } from 'react-router-dom';

import { isGuestQrPathname } from '@/components/error-display/error-resolver';
import { SystemErrorView } from '@/components/error-display/system-error-view';
import { ApiClientError } from '@/lib/api-client';
import { reportClientError } from '@/lib/error-telemetry';

function useReportRouteError(error: unknown, pathname: string): void {
  const reportedRef = React.useRef<unknown>(null);

  React.useEffect(() => {
    if (!error || reportedRef.current === error) return;
    reportedRef.current = error;

    if (error instanceof ApiClientError) {
      if (error.requestId || error.statusCode === 401 || error.statusCode === 403 || error.statusCode === 404) {
        return;
      }
      void reportClientError({
        kind: error.code === 'NETWORK_ERROR' || error.statusCode === 408 ? 'NETWORK_ERROR' : 'ROUTE_ERROR',
        errorName: error.name,
        errorMessage: error.message,
        statusCode: error.statusCode || undefined,
        errorCode: error.code,
        pageUrl: pathname,
      });
      return;
    }

    if (isRouteErrorResponse(error)) {
      if (error.status === 401 || error.status === 403) return;
      void reportClientError({
        kind: 'ROUTE_ERROR',
        errorName: 'RouteErrorResponse',
        errorMessage: `${error.status} ${error.statusText || 'Route error'}`,
        statusCode: error.status,
        pageUrl: pathname,
      });
      return;
    }

    const msg = error instanceof Error ? error.message : String(error || 'Unknown route error');
    const isChunk = isChunkLoadErrorMessage(msg);
    void reportClientError({
      kind: isChunk ? 'CHUNK_LOAD_ERROR' : 'ROUTE_ERROR',
      errorName: error instanceof Error ? error.name : 'RouteError',
      errorMessage: msg,
      stackTrace: error instanceof Error ? error.stack : undefined,
      pageUrl: pathname,
    });
  }, [error, pathname]);
}

export interface NotFoundPageProps {
  variant?: 'section' | 'page' | 'guest';
}

export function NotFoundPage({ variant = 'section' }: NotFoundPageProps) {
  const location = useLocation();
  const isGuestQrPath = isGuestQrPathname(location.pathname);
  const resolvedVariant = variant === 'guest' || isGuestQrPath ? 'guest' : variant;

  return (
    <SystemErrorView
      variant={resolvedVariant}
      statusKeyOverride="404"
      descriptionOverride={
        isGuestQrPath
          ? 'Đường dẫn QR bàn bạn mở không hợp lệ hoặc thiếu mã bàn.'
          : `Đường dẫn "${location.pathname}" không tồn tại trong hệ thống POS.`
      }
      testId="not-found-page"
    />
  );
}

export function AppShellRouteErrorElement() {
  const error = useRouteError();
  const location = useLocation();
  useReportRouteError(error, location.pathname);
  return (
    <SystemErrorView
      variant="section"
      error={error}
      testId="route-error-section"
    />
  );
}

export function RootRouteErrorElement() {
  const error = useRouteError();
  const location = useLocation();
  const variant = isGuestQrPathname(location.pathname) ? 'guest' : 'page';
  useReportRouteError(error, location.pathname);

  return (
    <SystemErrorView
      variant={variant}
      error={error}
      testId="route-error-root"
    />
  );
}
