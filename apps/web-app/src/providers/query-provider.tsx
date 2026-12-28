import { QueryCache, QueryClient, QueryClientProvider, type QueryKey } from '@tanstack/react-query';
import * as React from 'react';
import { ZodError } from 'zod';

import { isGuestQrPathname, normalizeClientError } from '@/components/error-display/error-resolver';
import { toast } from '@/components/ui/toast';
import { ApiClientError } from '@/lib/api-client';
import { checkForNewAppVersion, performAppNavigation } from '@/lib/app-version-sync';
import { reportClientError } from '@/lib/error-telemetry';

let lastBackgroundErrorToastAt = 0;

const SCHEMA_ERROR_TOAST_DURATION_MS = 8_000;

export function isSchemaValidationError(error: unknown): boolean {
  return (
    error instanceof ZodError ||
    (error instanceof ApiClientError && error.code === 'DATA_VALIDATION_ERROR')
  );
}

function formatQueryKeyForTelemetry(queryKey?: QueryKey): string {
  if (!queryKey || queryKey.length === 0) return 'unknown';
  try {
    const raw = JSON.stringify(queryKey);
    return raw.length > 120 ? `${raw.slice(0, 117)}...` : raw;
  } catch {
    return 'unserializable';
  }
}

function buildSchemaTelemetryMessage(error: unknown, queryKey?: QueryKey): string {
  const keyLabel = formatQueryKeyForTelemetry(queryKey);
  const rawDetail =
    error instanceof Error && error.message.trim()
      ? error.message.trim()
      : 'Response schema mismatch';
  return `[query: ${keyLabel}] ${rawDetail}`.slice(0, 1000);
}

function handleBackgroundQueryError(
  error: unknown,
  hasStaleData: boolean,
  queryKey?: QueryKey,
): void {
  const isSchemaMismatch = isSchemaValidationError(error);

  if (isSchemaMismatch) {
    // Force a fresh /index.html version check and re-surface the blue update banner
    // (even if the user clicked "Để sau" earlier), while never auto-reloading staff POS.
    void checkForNewAppVersion({ force: true, resurfaceBanner: true });
    void reportClientError({
      kind: 'RUNTIME_CRASH',
      errorCode: 'DATA_VALIDATION_ERROR',
      errorName: error instanceof Error ? error.name : 'DataValidationError',
      errorMessage: buildSchemaTelemetryMessage(error, queryKey),
      ...(error instanceof Error && error.stack ? { stackTrace: error.stack } : {}),
      ...(error instanceof ApiClientError && error.statusCode >= 400
        ? { statusCode: error.statusCode }
        : {}),
      ...(error instanceof ApiClientError && error.requestId ? { requestId: error.requestId } : {}),
    });
  }

  // Only toast when data is already visible on screen (so we never wipe active POS work).
  // When data === undefined, the route's SystemErrorView handles initial load errors directly.
  if (!hasStaleData) return;

  // 403 is already toasted in apiClient, and 401 redirects to /login on session expiry.
  if (error instanceof ApiClientError && (error.statusCode === 403 || error.statusCode === 401)) {
    return;
  }

  const now = Date.now();
  if (now - lastBackgroundErrorToastAt < 4000) return;
  lastBackgroundErrorToastAt = now;

  const isGuest = typeof window !== 'undefined' && isGuestQrPathname(window.location.pathname);
  const normalized = normalizeClientError(error, {
    audience: isGuest ? 'guest' : 'staff',
  });

  toast({
    variant: 'destructive',
    title: normalized.title,
    description: `${normalized.reason} Dữ liệu đang hiển thị trên màn hình vẫn được giữ nguyên.`,
    ...(isSchemaMismatch
      ? {
          duration: SCHEMA_ERROR_TOAST_DURATION_MS,
          action: {
            label: 'Tải lại trang',
            onClick: () => performAppNavigation(),
          },
        }
      : {}),
  });
}

export const queryClient = new QueryClient({
  queryCache: new QueryCache({
    onError: (error, query) => {
      handleBackgroundQueryError(error, query.state.data !== undefined, query.queryKey);
    },
  }),
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: false,
      retry: 1,
      networkMode: 'always',
    },
    mutations: {
      // Allow LAN/local mutations to execute and fail fast with NETWORK_ERROR instead of stalling buttons disabled while navigator.onLine is false
      networkMode: 'always',
    },
  },
});

export interface QueryProviderProps {
  children: React.ReactNode;
  client?: QueryClient;
}

export function QueryProvider({ children, client = queryClient }: QueryProviderProps) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
