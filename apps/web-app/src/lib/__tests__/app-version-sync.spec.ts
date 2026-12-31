import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  BEFOREUNLOAD_RESET_MS,
  CHUNK_RELOAD_COOLDOWN_MS,
  CHUNK_RELOAD_STORAGE_KEY,
  checkForNewAppVersion,
  DEFAULT_VERSION_CHECK_TIMEOUT_MS,
  detectCurrentAppEntryHash,
  extractAppEntryHashFromHtml,
  installChunkLoadAutoRecovery,
  isAutoReloadPending,
  isPageUnloading,
  performAppNavigation,
  reloadWithCooldown,
  resetAppVersionSyncForTests,
  setAppReloadHandlerForTests,
  setCurrentAppEntryHashForTests,
  subscribeAppUpdateAvailable,
  VERSION_CHECK_INTERVAL_MS,
  VERSION_CHECK_THROTTLE_MS,
} from '@/lib/app-version-sync';
import {
  clearTelemetryDedupeCacheForTests,
  installGlobalErrorTelemetry,
  setClientTelemetryEnabledInTests,
} from '@/lib/error-telemetry';

describe('app-version-sync & chunk-load recovery', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    resetAppVersionSyncForTests();
    clearTelemetryDedupeCacheForTests();
    setClientTelemetryEnabledInTests(false);
    Object.defineProperty(window.navigator, 'onLine', {
      configurable: true,
      value: true,
    });
  });

  afterEach(() => {
    resetAppVersionSyncForTests();
    setClientTelemetryEnabledInTests(false);
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('extracts Vite entry bundle hash cleanly from index.html markup and DOM scripts', () => {
    expect(
      extractAppEntryHashFromHtml(
        '<script type="module" crossorigin src="/assets/index-Dpk0VCye.js"></script>',
      ),
    ).toBe('index-Dpk0VCye.js');
    expect(
      extractAppEntryHashFromHtml(
        "<script type='module' src='/assets/main-AbC_123.js?v=1'></script>",
      ),
    ).toBe('main-AbC_123.js');
    expect(extractAppEntryHashFromHtml('<html><body>No entry script</body></html>')).toBeNull();
    expect(extractAppEntryHashFromHtml('')).toBeNull();

    // Reads matching same-origin script tag from document.scripts
    const script = document.createElement('script');
    script.type = 'application/x-fnb-test';
    script.src = '/assets/index-DOM999.js';
    document.head.appendChild(script);
    try {
      expect(detectCurrentAppEntryHash()).toBe('index-DOM999.js');
    } finally {
      script.remove();
    }
  });

  it('detects new build hashes, notifies subscribers, respects 60s throttle, and fails safely offline or on HTTP errors', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-16T16:00:00.000Z'));

    // Dev mode without entry script returns false without fetching
    setCurrentAppEntryHashForTests(null);
    const fetchMock = vi.fn();
    await expect(checkForNewAppVersion({ fetchFn: fetchMock as never })).resolves.toEqual({
      hasUpdate: false,
      remoteHash: null,
    });
    expect(fetchMock).not.toHaveBeenCalled();

    expect(DEFAULT_VERSION_CHECK_TIMEOUT_MS).toBe(3_000);
    expect(VERSION_CHECK_INTERVAL_MS).toBe(5 * 60_000);

    // Production entry hash set
    setCurrentAppEntryHashForTests('index-v1.js');
    const notified: string[] = [];
    const resurfaceFlags: boolean[] = [];
    const unsubscribe = subscribeAppUpdateAvailable((h, meta) => {
      notified.push(h);
      resurfaceFlags.push(Boolean(meta?.resurface));
    });

    // VPN false-offline (navigator.onLine = false) STILL checks /index.html; real offline fetch failure fails safely
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: false });
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(checkForNewAppVersion({ fetchFn: fetchMock as never })).resolves.toEqual({
      hasUpdate: false,
      remoteHash: null,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: true });

    // Server error 500 returns false safely
    fetchMock.mockResolvedValueOnce(new Response('Server error', { status: 500 }));
    await expect(checkForNewAppVersion({ force: true, fetchFn: fetchMock as never })).resolves.toEqual({
      hasUpdate: false,
      remoteHash: null,
    });

    // Network throw / timeout returns false safely
    fetchMock.mockRejectedValueOnce(new Error('Network timeout'));
    await expect(checkForNewAppVersion({ force: true, fetchFn: fetchMock as never })).resolves.toEqual({
      hasUpdate: false,
      remoteHash: null,
    });

    // Same hash returns false
    fetchMock.mockResolvedValueOnce(
      new Response('<script type="module" src="/assets/index-v1.js"></script>', { status: 200 }),
    );
    await expect(checkForNewAppVersion({ force: true, fetchFn: fetchMock as never })).resolves.toEqual({
      hasUpdate: false,
      remoteHash: null,
    });

    // Different hash returns true and notifies subscribers; subsequent non-forced call within 60s is throttled
    fetchMock.mockResolvedValueOnce(
      new Response('<script type="module" src="/assets/index-v2.js"></script>', { status: 200 }),
    );
    await expect(checkForNewAppVersion({ force: true, fetchFn: fetchMock as never })).resolves.toEqual({
      hasUpdate: true,
      remoteHash: 'index-v2.js',
    });
    expect(notified).toEqual(['index-v2.js']);

    const callCountBeforeThrottle = fetchMock.mock.calls.length;
    await expect(checkForNewAppVersion({ fetchFn: fetchMock as never })).resolves.toEqual({
      hasUpdate: true,
      remoteHash: 'index-v2.js',
    });
    expect(fetchMock).toHaveBeenCalledTimes(callCountBeforeThrottle);

    // Resurface flag re-notifies subscriber even when remoteHash was already known / throttled
    await expect(checkForNewAppVersion({ resurfaceBanner: true, fetchFn: fetchMock as never })).resolves.toEqual({
      hasUpdate: true,
      remoteHash: 'index-v2.js',
    });
    expect(resurfaceFlags[resurfaceFlags.length - 1]).toBe(true);

    // Forced check with resurfaceBanner also passes { resurface: true }
    fetchMock.mockResolvedValueOnce(
      new Response('<script type="module" src="/assets/index-v2.js"></script>', { status: 200 }),
    );
    await expect(
      checkForNewAppVersion({ force: true, resurfaceBanner: true, fetchFn: fetchMock as never }),
    ).resolves.toEqual({ hasUpdate: true, remoteHash: 'index-v2.js' });
    expect(fetchMock).toHaveBeenCalledTimes(callCountBeforeThrottle + 1);
    expect(resurfaceFlags[resurfaceFlags.length - 1]).toBe(true);

    // After 60s throttle expires, fetches fresh index.html and detects v3
    vi.advanceTimersByTime(VERSION_CHECK_THROTTLE_MS + 100);
    fetchMock.mockResolvedValueOnce(
      new Response('<script type="module" src="/assets/index-v3.js"></script>', { status: 200 }),
    );
    await expect(checkForNewAppVersion({ fetchFn: fetchMock as never })).resolves.toEqual({
      hasUpdate: true,
      remoteHash: 'index-v3.js',
    });
    expect(notified).toEqual(['index-v2.js', 'index-v2.js', 'index-v2.js', 'index-v3.js']);
    unsubscribe();
  });

  it('enforces a strict 30s reload cooldown (even if sessionStorage throws SecurityError) and recovers after 30s', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-16T16:10:00.000Z'));

    const navMock = vi.fn();
    setAppReloadHandlerForTests(navMock);

    // 1st reload succeeds and sets pending flag
    expect(reloadWithCooldown('/pos')).toBe(true);
    expect(navMock).toHaveBeenCalledWith('/pos');
    expect(isAutoReloadPending()).toBe(true);

    // 2nd reload within 30s is blocked (anti-infinite-loop guard)
    expect(reloadWithCooldown('/pos')).toBe(false);
    expect(navMock).toHaveBeenCalledTimes(1);

    // After 30s passes, reload is allowed again
    vi.advanceTimersByTime(CHUNK_RELOAD_COOLDOWN_MS + 1);
    expect(reloadWithCooldown()).toBe(true);
    expect(navMock).toHaveBeenCalledTimes(2);
    expect(navMock).toHaveBeenLastCalledWith(undefined);

    // Even when sessionStorage throws (Safari Private mode), in-memory cooldown prevents loops cleanly
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('Blocked', 'SecurityError');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Blocked', 'SecurityError');
    });
    expect(reloadWithCooldown()).toBe(false);
    vi.advanceTimersByTime(CHUNK_RELOAD_COOLDOWN_MS + 1);
    expect(reloadWithCooldown()).toBe(true);
    expect(navMock).toHaveBeenCalledTimes(3);
  });

  it('handles vite:preloadError by auto-reloading once with telemetry suppression, then letting repeated failures surface', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-16T16:20:00.000Z'));

    const navMock = vi.fn();
    setAppReloadHandlerForTests(navMock);
    setClientTelemetryEnabledInTests(true);
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ accepted: true }), { status: 201 }));
    vi.stubGlobal('fetch', fetchSpy);

    const uninstallPreload = installChunkLoadAutoRecovery();
    const uninstallTelemetry = installGlobalErrorTelemetry();
    try {
      // 1st preload error -> prevented & triggers silent reload; window error for chunk is suppressed from telemetry
      const ev1 = new CustomEvent('vite:preloadError', {
        cancelable: true,
        detail: new Error('Failed to fetch dynamically imported module: https://pos.anvattran.com/assets/pos-abc.js'),
      });
      window.dispatchEvent(ev1);
      expect(ev1.defaultPrevented).toBe(true);
      expect(navMock).toHaveBeenCalledTimes(1);

      window.dispatchEvent(
        new ErrorEvent('error', {
          message: 'Failed to fetch dynamically imported module: https://pos.anvattran.com/assets/pos-abc.js',
        }),
      );
      expect(fetchSpy).not.toHaveBeenCalled();

      // Non-chunk error payload inside vite:preloadError is ignored
      const evNonChunk = new CustomEvent('vite:preloadError', {
        cancelable: true,
        detail: new Error('Completely unrelated syntax issue'),
      });
      window.dispatchEvent(evNonChunk);
      expect(evNonChunk.defaultPrevented).toBe(false);

      // 2nd preload error within 30s -> NOT prevented so error boundary + telemetry report the genuine failure
      const ev2 = new CustomEvent('vite:preloadError', {
        cancelable: true,
        detail: new Error('Unable to preload CSS for /assets/pos-abc.css'),
      });
      window.dispatchEvent(ev2);
      expect(ev2.defaultPrevented).toBe(false);
      expect(navMock).toHaveBeenCalledTimes(1);

      // Simulate fresh tab boot after reload where reload cooldown is still active in sessionStorage
      // Wait: autoReloadPending in a new page boot starts false while sessionStorage holds timestamp
      // We verify storage timestamp presence directly:
      expect(sessionStorage.getItem(CHUNK_RELOAD_STORAGE_KEY)).toBeTruthy();
      expect(typeof performAppNavigation).toBe('function');
    } finally {
      uninstallTelemetry();
      uninstallPreload();
    }
  });

  it('auto-resets isAutoReloadPending after 8 seconds and survives sessionStorage SecurityError', async () => {
    vi.useFakeTimers();
    const { AUTO_RELOAD_RESET_MS, isAutoReloadPending, reloadWithCooldown } = await import(
      '@/lib/app-version-sync'
    );
    const navMock = vi.fn();
    setAppReloadHandlerForTests(navMock);

    const getSpy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('Blocked', 'SecurityError');
    });
    const setSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Blocked', 'SecurityError');
    });
    try {
      expect(reloadWithCooldown()).toBe(true);
      expect(isAutoReloadPending()).toBe(true);
      // Cooldown still falls back to in-memory timestamp
      expect(reloadWithCooldown()).toBe(false);
      // Safety reset clears stuck pending flag after AUTO_RELOAD_RESET_MS
      vi.advanceTimersByTime(AUTO_RELOAD_RESET_MS);
      expect(isAutoReloadPending()).toBe(false);
      expect(navMock).toHaveBeenCalledTimes(1);
    } finally {
      getSpy.mockRestore();
      setSpy.mockRestore();
      vi.useRealTimers();
    }
  });

  it('skips reloadWithCooldown and vite:preloadError while page is unloading, resets on cancelled beforeunload or pageshow', () => {
    vi.useFakeTimers();
    const navMock = vi.fn();
    setAppReloadHandlerForTests(navMock);
    const uninstall = installChunkLoadAutoRecovery();

    try {
      window.dispatchEvent(new Event('beforeunload'));
      expect(isPageUnloading()).toBe(true);
      expect(reloadWithCooldown('/pos')).toBe(false);
      expect(navMock).not.toHaveBeenCalled();
      expect(sessionStorage.getItem(CHUNK_RELOAD_STORAGE_KEY)).toBeNull();

      const preloadEv = new CustomEvent('vite:preloadError', {
        cancelable: true,
        detail: new Error('Failed to fetch dynamically imported module: /assets/pos.js'),
      });
      window.dispatchEvent(preloadEv);
      expect(preloadEv.defaultPrevented).toBe(true);
      expect(navMock).not.toHaveBeenCalled();

      // Cancelled beforeunload prompt resets after BEFOREUNLOAD_RESET_MS
      vi.advanceTimersByTime(BEFOREUNLOAD_RESET_MS);
      expect(isPageUnloading()).toBe(false);

      // pagehide stays unloading past BEFOREUNLOAD_RESET_MS until pageshow (bfcache restore)
      window.dispatchEvent(new Event('pagehide'));
      expect(isPageUnloading()).toBe(true);
      vi.advanceTimersByTime(BEFOREUNLOAD_RESET_MS + 1000);
      expect(isPageUnloading()).toBe(true);
      expect(reloadWithCooldown('/pos')).toBe(false);
      expect(navMock).not.toHaveBeenCalled();

      window.dispatchEvent(new Event('pageshow'));
      expect(isPageUnloading()).toBe(false);
      expect(reloadWithCooldown('/pos')).toBe(true);
      expect(navMock).toHaveBeenCalledTimes(1);
    } finally {
      uninstall();
      vi.useRealTimers();
    }
  });
});
