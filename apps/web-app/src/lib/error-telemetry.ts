import {
  isIgnorableClientNoiseError,
  ReportClientErrorResponseSchema,
  SubmitErrorNoteResponseSchema,
  type ClientErrorKind,
  type ReportClientErrorRequest,
  type SubmitErrorNoteRequest,
  type SubmitErrorNoteResponse,
} from '@fnb/shared';

import { env } from '@/config/env';
import { getBreadcrumbs } from '@/lib/error-breadcrumbs';
import { useAuthStore } from '@/stores/auth.store';

export interface ClientErrorReportInput {
  kind: ClientErrorKind;
  errorName?: string;
  errorMessage: string;
  stackTrace?: string;
  componentStack?: string;
  pageUrl?: string;
  statusCode?: number;
  errorCode?: string;
  requestId?: string;
  qrTableName?: string;
}

const CLIENT_DEDUPE_WINDOW_MS = 10_000;
const MAX_DEDUPE_KEYS = 50;
const MAX_EVENT_CACHE = 40;

const recentSignatures = new Map<string, number>();
const reportedEventIdsByKey = new Map<string, string>();
const reportedEventListeners = new Set<() => void>();
let globalTelemetryInstalled = false;
let telemetryEnabledInTest = false;

export function setClientTelemetryEnabledInTests(enabled: boolean): void {
  telemetryEnabledInTest = enabled;
}

function buildTelemetryUrl(path: string): string {
  let base = env.VITE_API_BASE_URL.replace(/\/+$/, '');
  if (base.endsWith('/api/v1') && path.startsWith('/api/v1')) {
    base = base.slice(0, -'/api/v1'.length);
  }
  return `${base}${path}`;
}

function sanitizePageUrl(raw?: string): string {
  const source =
    raw ??
    (typeof window !== 'undefined' ? window.location.pathname : '/');
  const pathOnly = source.split('?')[0]?.trim() || '/';
  return pathOnly.replace(/^(\/(?:q|qr))\/[^/]+/i, '$1/[REDACTED]').slice(0, 512);
}

function detectBrowserLabel(): string {
  if (typeof navigator === 'undefined') return 'Unknown';
  return (navigator.userAgent ?? '').match(/(?:Edg|Chrome|Firefox|Safari|Version)\/[\d.]+/)?.[0]?.slice(0, 64) ?? 'Unknown';
}

function detectDeviceType(): string {
  if (typeof window === 'undefined') return 'unknown';
  const width = window.innerWidth || 0;
  if (width > 0 && width < 640) return 'mobile';
  if (width >= 640 && width < 1024) return 'tablet';
  return 'desktop';
}

function detectEntryBuildVersion(): string | undefined {
  if (typeof document === 'undefined') return undefined;
  return Array.from(document.scripts)
    .map((script) => {
      try {
        const url = new URL(script.src, window.location.href);
        return url.origin === window.location.origin && /^\/assets\/(?:index|main)-[\w-]+\.js$/.test(url.pathname)
          ? url.pathname.split('/').pop()
          : undefined;
      } catch {
        return undefined;
      }
    })
    .find(Boolean);
}

function detectQrTableName(pageUrl: string): string | undefined {
  if (typeof document === 'undefined') return undefined;
  if (!pageUrl.startsWith('/qr') && !pageUrl.startsWith('/q')) return undefined;
  const el = document.querySelector('[data-qr-table-name]');
  const attr = el?.getAttribute('data-qr-table-name')?.trim();
  return attr ? attr.slice(0, 64) : undefined;
}

export function buildErrorSignatureKey(input: {
  kind: string;
  pageUrl: string;
  errorMessage: string;
  statusCode?: number;
  requestId?: string;
}): string {
  return [
    input.kind,
    input.statusCode ?? '',
    input.pageUrl,
    input.errorMessage.slice(0, 120),
    input.requestId ?? '',
  ].join('|');
}

export function getReportedEventId(signatureKey: string): string | undefined {
  return reportedEventIdsByKey.get(signatureKey);
}

export function subscribeReportedEvents(listener: () => void): () => void {
  reportedEventListeners.add(listener);
  return () => {
    reportedEventListeners.delete(listener);
  };
}

function cacheReportedEventId(signatureKey: string, eventId: string, requestId?: string): void {
  if (reportedEventIdsByKey.size >= MAX_EVENT_CACHE) {
    const oldest = reportedEventIdsByKey.keys().next().value;
    if (oldest !== undefined) reportedEventIdsByKey.delete(oldest);
  }
  reportedEventIdsByKey.set(signatureKey, eventId);
  if (requestId) {
    reportedEventIdsByKey.set(`req:${requestId}`, eventId);
  }
  for (const listener of reportedEventListeners) {
    listener();
  }
}

export function clearTelemetryDedupeCacheForTests(): void {
  recentSignatures.clear();
  reportedEventIdsByKey.clear();
}

export async function reportClientError(input: ClientErrorReportInput): Promise<string | undefined> {
  if (import.meta.env?.MODE === 'test' && !telemetryEnabledInTest) {
    return undefined;
  }
  if (useAuthStore.getState().user?.isSystemAccount) {
    return undefined;
  }
  const cleanMessage = (input.errorMessage || 'Unknown client error').trim().slice(0, 1000);
  if (
    !cleanMessage ||
    isIgnorableClientNoiseError({
      message: cleanMessage,
      stackTrace: input.stackTrace,
    })
  ) {
    return undefined;
  }

  const pageUrl = sanitizePageUrl(input.pageUrl);
  if (pageUrl.startsWith('/api/v1/telemetry/')) {
    return undefined;
  }

  const signatureKey = buildErrorSignatureKey({
    kind: input.kind,
    pageUrl,
    errorMessage: cleanMessage,
    statusCode: input.statusCode,
    requestId: input.requestId,
  });

  const now = Date.now();
  const lastAt = recentSignatures.get(signatureKey);
  if (lastAt !== undefined && now - lastAt < CLIENT_DEDUPE_WINDOW_MS) {
    return getReportedEventId(signatureKey);
  }

  if (recentSignatures.size >= MAX_DEDUPE_KEYS) {
    const oldest = recentSignatures.keys().next().value;
    if (oldest !== undefined) recentSignatures.delete(oldest);
  }
  recentSignatures.set(signatureKey, now);

  const qrTableName = input.qrTableName ?? detectQrTableName(pageUrl);
  const payload: ReportClientErrorRequest = {
    kind: input.kind,
    ...(input.errorName ? { errorName: input.errorName.slice(0, 128) } : {}),
    errorMessage: cleanMessage,
    ...(input.stackTrace ? { stackTrace: input.stackTrace.slice(0, 4000) } : {}),
    ...(input.componentStack ? { componentStack: input.componentStack.slice(0, 2500) } : {}),
    pageUrl,
    ...(input.statusCode !== undefined && input.statusCode >= 400 && input.statusCode <= 599
      ? { statusCode: input.statusCode }
      : {}),
    ...(input.errorCode ? { errorCode: input.errorCode.slice(0, 64) } : {}),
    ...(input.requestId ? { requestId: input.requestId } : {}),
    ...(qrTableName ? { qrTableName } : {}),
    browser: detectBrowserLabel(),
    deviceType: detectDeviceType(),
    ...(detectEntryBuildVersion() ? { buildVersion: detectEntryBuildVersion() } : {}),
    breadcrumbs: getBreadcrumbs(),
  };

  try {
    const token = useAuthStore.getState().accessToken;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const response = await fetch(buildTelemetryUrl('/api/v1/telemetry/client-errors'), {
      method: 'POST',
      headers,
      credentials: 'include',
      keepalive: true,
      body: JSON.stringify(payload),
    });
    if (!response.ok) return undefined;

    const json = (await response.json()) as unknown;
    const parsed = ReportClientErrorResponseSchema.safeParse(json);
    if (parsed.success && parsed.data.eventId) {
      cacheReportedEventId(signatureKey, parsed.data.eventId, input.requestId);
      return parsed.data.eventId;
    }
  } catch {
    // Telemetry failures must never impact POS/QR UX or recurse
  }
  return undefined;
}

export async function submitErrorStaffNote(input: SubmitErrorNoteRequest): Promise<SubmitErrorNoteResponse> {
  const token = useAuthStore.getState().accessToken;
  if (!token) {
    throw new Error('Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại');
  }

  const response = await fetch(buildTelemetryUrl('/api/v1/telemetry/error-notes'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
    },
    credentials: 'include',
    body: JSON.stringify(input),
  });

  if (!response.ok) {
    let message = 'Không thể gửi ghi chú lỗi';
    try {
      const errJson = (await response.json()) as { message?: unknown };
      if (typeof errJson?.message === 'string' && errJson.message.trim()) {
        message = errJson.message;
      }
    } catch {
      // ignore non-json
    }
    throw new Error(message);
  }

  const data = (await response.json()) as unknown;
  return SubmitErrorNoteResponseSchema.parse(data);
}

export function installGlobalErrorTelemetry(): () => void {
  if (typeof window === 'undefined' || globalTelemetryInstalled) {
    return () => undefined;
  }
  globalTelemetryInstalled = true;

  const handleWindowError = (event: ErrorEvent) => {
    const msg = event.message || (event.error instanceof Error ? event.error.message : 'Uncaught script error');
    const stackTrace = event.error instanceof Error ? event.error.stack : undefined;
    if (isIgnorableClientNoiseError({ message: msg, stackTrace, filename: event.filename })) return;
    const isChunk = /chunk|dynamically imported module|loading css chunk/i.test(msg);
    void reportClientError({
      kind: isChunk ? 'CHUNK_LOAD_ERROR' : 'RUNTIME_CRASH',
      errorName: event.error instanceof Error ? event.error.name : 'Error',
      errorMessage: msg,
      stackTrace,
    });
  };

  const handleUnhandledRejection = (event: PromiseRejectionEvent) => {
    const reason = event.reason;
    const msg =
      reason instanceof Error
        ? reason.message
        : typeof reason === 'string'
          ? reason
          : 'Unhandled promise rejection';
    const stackTrace = reason instanceof Error ? reason.stack : undefined;
    if (isIgnorableClientNoiseError({ message: msg, stackTrace })) return;
    // Skip ApiClientError that already came with a backend requestId (backend already tracked it)
    if (
      typeof reason === 'object' &&
      reason !== null &&
      'requestId' in reason &&
      typeof (reason as { requestId?: unknown }).requestId === 'string'
    ) {
      return;
    }
    const isChunk = /chunk|dynamically imported module|loading css chunk/i.test(msg);
    void reportClientError({
      kind: isChunk ? 'CHUNK_LOAD_ERROR' : 'UNHANDLED_REJECTION',
      errorName: reason instanceof Error ? reason.name : 'UnhandledRejection',
      errorMessage: msg,
      stackTrace,
    });
  };

  window.addEventListener('error', handleWindowError);
  window.addEventListener('unhandledrejection', handleUnhandledRejection);

  return () => {
    globalTelemetryInstalled = false;
    window.removeEventListener('error', handleWindowError);
    window.removeEventListener('unhandledrejection', handleUnhandledRejection);
  };
}
