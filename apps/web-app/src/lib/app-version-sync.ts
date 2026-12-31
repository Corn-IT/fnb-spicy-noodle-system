import { isChunkLoadErrorMessage } from '@fnb/shared';

export const CHUNK_RELOAD_STORAGE_KEY = 'fnb:chunk-auto-reload-at';
export const CHUNK_RELOAD_COOLDOWN_MS = 30_000;
export const AUTO_RELOAD_RESET_MS = 8_000;
export const VERSION_CHECK_THROTTLE_MS = 60_000;
export const VERSION_CHECK_INTERVAL_MS = 5 * 60_000;
export const DEFAULT_VERSION_CHECK_TIMEOUT_MS = 3_000;
export const BEFOREUNLOAD_RESET_MS = 2_000;

const ENTRY_HASH_PATH_REGEX = /\/assets\/((?:index|main)-[\w-]+\.js)(?:[?#]|$)/i;
const ENTRY_HASH_HTML_REGEX = /<script\b[^>]*\bsrc=["'][^"']*\/assets\/((?:index|main)-[\w-]+\.js)(?:[?#][^"']*)?["']/i;

let lastVersionCheckAt = 0;
let detectedRemoteHash: string | null = null;
let autoReloadPending = false;
let autoReloadResetTimer: ReturnType<typeof setTimeout> | null = null;
let pageUnloading = false;
let pageUnloadResetTimer: ReturnType<typeof setTimeout> | null = null;
let pageUnloadListenersAttached = false;
let inMemoryLastReloadAt = 0;
let chunkAutoRecoveryInstalled = false;
let testEntryHashOverride: string | null | undefined = undefined;
let customReloadHandler: ((targetUrl?: string) => void) | null = null;

function clearPageUnloadResetTimer(): void {
  if (pageUnloadResetTimer !== null) {
    clearTimeout(pageUnloadResetTimer);
    pageUnloadResetTimer = null;
  }
}

function handlePageBeforeUnload(): void {
  pageUnloading = true;
  clearPageUnloadResetTimer();
  pageUnloadResetTimer = setTimeout(() => {
    pageUnloading = false;
    pageUnloadResetTimer = null;
  }, BEFOREUNLOAD_RESET_MS);
  if (
    typeof pageUnloadResetTimer === 'object' &&
    pageUnloadResetTimer !== null &&
    'unref' in pageUnloadResetTimer
  ) {
    (pageUnloadResetTimer as { unref: () => void }).unref();
  }
}

function handlePageHide(): void {
  clearPageUnloadResetTimer();
  pageUnloading = true;
}

function handlePageShow(): void {
  clearPageUnloadResetTimer();
  pageUnloading = false;
}

function ensurePageUnloadTracking(): void {
  if (pageUnloadListenersAttached || typeof window === 'undefined') {
    return;
  }
  pageUnloadListenersAttached = true;
  window.addEventListener('beforeunload', handlePageBeforeUnload);
  window.addEventListener('pagehide', handlePageHide);
  window.addEventListener('pageshow', handlePageShow);
}

ensurePageUnloadTracking();

export function isPageUnloading(): boolean {
  return pageUnloading;
}

export interface AppUpdateAvailableMeta {
  resurface?: boolean;
}

const updateListeners = new Set<(remoteHash: string, meta?: AppUpdateAvailableMeta) => void>();

export interface AppVersionCheckResult {
  hasUpdate: boolean;
  remoteHash: string | null;
}

export function setCurrentAppEntryHashForTests(hash: string | null | undefined): void {
  testEntryHashOverride = hash;
}

export function setAppReloadHandlerForTests(
  handler: ((targetUrl?: string) => void) | null,
): void {
  customReloadHandler = handler;
}

export function resetAppVersionSyncForTests(): void {
  lastVersionCheckAt = 0;
  detectedRemoteHash = null;
  autoReloadPending = false;
  if (autoReloadResetTimer !== null) {
    clearTimeout(autoReloadResetTimer);
    autoReloadResetTimer = null;
  }
  pageUnloading = false;
  clearPageUnloadResetTimer();
  ensurePageUnloadTracking();
  inMemoryLastReloadAt = 0;
  chunkAutoRecoveryInstalled = false;
  testEntryHashOverride = undefined;
  customReloadHandler = null;
  updateListeners.clear();
  try {
    sessionStorage.removeItem(CHUNK_RELOAD_STORAGE_KEY);
  } catch {
    // Ignore restricted storage environments
  }
}

export function isAutoReloadPending(): boolean {
  return autoReloadPending;
}

export function getDetectedRemoteAppHash(): string | null {
  return detectedRemoteHash;
}

export function subscribeAppUpdateAvailable(
  listener: (remoteHash: string, meta?: AppUpdateAvailableMeta) => void,
): () => void {
  updateListeners.add(listener);
  return () => {
    updateListeners.delete(listener);
  };
}

function notifyUpdateListeners(remoteHash: string, meta?: AppUpdateAvailableMeta): void {
  for (const listener of updateListeners) {
    try {
      listener(remoteHash, meta);
    } catch {
      // Ignore subscriber errors
    }
  }
}

/**
 * Extracts the current Vite entry bundle filename (e.g. `index-Dpk0VCye.js`) loaded in this tab.
 */
export function detectCurrentAppEntryHash(): string | null {
  if (testEntryHashOverride !== undefined) {
    return testEntryHashOverride;
  }
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return null;
  }
  for (const script of Array.from(document.scripts)) {
    if (!script.src) continue;
    try {
      const url = new URL(script.src, window.location.href);
      if (url.origin !== window.location.origin) continue;
      const match = ENTRY_HASH_PATH_REGEX.exec(url.pathname);
      if (match?.[1]) {
        return match[1];
      }
    } catch {
      // Ignore malformed script src
    }
  }
  return null;
}

/**
 * Extracts the latest deployed Vite entry bundle filename from `/index.html` markup.
 */
export function extractAppEntryHashFromHtml(html: string): string | null {
  if (!html) return null;
  const match = ENTRY_HASH_HTML_REGEX.exec(html);
  return match?.[1] ?? null;
}

function readStoredReloadTimestamp(): number {
  let stored = 0;
  try {
    const raw = sessionStorage.getItem(CHUNK_RELOAD_STORAGE_KEY);
    if (raw) {
      const parsed = Number.parseInt(raw, 10);
      if (Number.isFinite(parsed) && parsed > 0) {
        stored = parsed;
      }
    }
  } catch {
    // Safari Private / restricted contexts fall back to in-memory timestamp
  }
  return Math.max(stored, inMemoryLastReloadAt);
}

function writeReloadTimestamp(now: number): void {
  inMemoryLastReloadAt = now;
  try {
    sessionStorage.setItem(CHUNK_RELOAD_STORAGE_KEY, String(now));
  } catch {
    // Ignore storage quota or SecurityError
  }
}

export function performAppNavigation(targetUrl?: string): void {
  if (customReloadHandler) {
    customReloadHandler(targetUrl);
    return;
  }
  if (typeof window === 'undefined') return;
  if (targetUrl) {
    window.location.replace(targetUrl);
  } else {
    window.location.reload();
  }
}

/**
 * Triggers a single reload (or `location.replace` to `targetUrl`) guarded by a 30-second
 * `sessionStorage` + in-memory cooldown so broken chunks never cause an infinite reload loop.
 */
export function reloadWithCooldown(targetUrl?: string): boolean {
  if (isPageUnloading()) {
    return false;
  }
  const now = Date.now();
  const lastReloadAt = readStoredReloadTimestamp();
  if (lastReloadAt > 0 && now - lastReloadAt < CHUNK_RELOAD_COOLDOWN_MS) {
    return false;
  }
  writeReloadTimestamp(now);
  autoReloadPending = true;
  if (autoReloadResetTimer !== null) {
    clearTimeout(autoReloadResetTimer);
  }
  autoReloadResetTimer = setTimeout(() => {
    autoReloadPending = false;
    autoReloadResetTimer = null;
  }, AUTO_RELOAD_RESET_MS);
  if (typeof autoReloadResetTimer === 'object' && autoReloadResetTimer !== null && 'unref' in autoReloadResetTimer) {
    (autoReloadResetTimer as { unref: () => void }).unref();
  }
  performAppNavigation(targetUrl);
  return true;
}

/**
 * Checks `/index.html` (`cache: no-store`) to detect whether the server now serves a newer
 * frontend build hash than the one currently executing in this browser tab.
 */
export async function checkForNewAppVersion(options?: {
  timeoutMs?: number;
  force?: boolean;
  resurfaceBanner?: boolean;
  fetchFn?: typeof fetch;
}): Promise<AppVersionCheckResult> {
  if (typeof window === 'undefined') {
    return { hasUpdate: false, remoteHash: null };
  }

  const currentHash = detectCurrentAppEntryHash();
  if (!currentHash) {
    return { hasUpdate: false, remoteHash: null };
  }

  const now = Date.now();
  if (!options?.force && lastVersionCheckAt > 0 && now - lastVersionCheckAt < VERSION_CHECK_THROTTLE_MS) {
    const hasUpdate = Boolean(detectedRemoteHash && detectedRemoteHash !== currentHash);
    if (hasUpdate && options?.resurfaceBanner && detectedRemoteHash) {
      notifyUpdateListeners(detectedRemoteHash, { resurface: true });
    }
    return {
      hasUpdate,
      remoteHash: detectedRemoteHash,
    };
  }
  lastVersionCheckAt = now;

  const fetchImpl = options?.fetchFn ?? (typeof fetch === 'function' ? fetch : undefined);
  if (!fetchImpl) {
    return { hasUpdate: false, remoteHash: null };
  }

  const timeoutMs = options?.timeoutMs ?? DEFAULT_VERSION_CHECK_TIMEOUT_MS;
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer =
    controller && timeoutMs > 0
      ? setTimeout(() => controller.abort(), timeoutMs)
      : undefined;

  try {
    const response = await fetchImpl('/index.html', {
      method: 'GET',
      cache: 'no-store',
      credentials: 'same-origin',
      headers: { Accept: 'text/html' },
      ...(controller ? { signal: controller.signal } : {}),
    });
    if (!response.ok) {
      return { hasUpdate: false, remoteHash: null };
    }
    const html = await response.text();
    const remoteHash = extractAppEntryHashFromHtml(html);
    if (!remoteHash || remoteHash === currentHash) {
      return { hasUpdate: false, remoteHash: null };
    }
    detectedRemoteHash = remoteHash;
    notifyUpdateListeners(
      remoteHash,
      options?.resurfaceBanner ? { resurface: true } : undefined,
    );
    return { hasUpdate: true, remoteHash };
  } catch {
    return { hasUpdate: false, remoteHash: null };
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

/**
 * Installs a listener for Vite's `vite:preloadError` event so dynamic route/module failures
 * right after a deploy reload cleanly once instead of flashing `CHUNK_LOAD_ERROR`.
 */
export function installChunkLoadAutoRecovery(): () => void {
  ensurePageUnloadTracking();
  if (typeof window === 'undefined' || chunkAutoRecoveryInstalled) {
    return () => undefined;
  }
  chunkAutoRecoveryInstalled = true;

  const handlePreloadError = (event: Event) => {
    if (isPageUnloading()) {
      event.preventDefault();
      return;
    }
    const payload = (event as CustomEvent<unknown>)?.detail;
    const msg =
      payload instanceof Error
        ? payload.message
        : typeof payload === 'string'
          ? payload
          : (event as { payload?: { message?: unknown } })?.payload?.message;

    if (typeof msg === 'string' && msg.trim() && !isChunkLoadErrorMessage(msg)) {
      return;
    }
    if (reloadWithCooldown()) {
      event.preventDefault();
    }
  };

  window.addEventListener('vite:preloadError', handlePreloadError);
  return () => {
    chunkAutoRecoveryInstalled = false;
    window.removeEventListener('vite:preloadError', handlePreloadError);
  };
}
