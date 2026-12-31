import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const BOOT_GUARD_SOURCE = fs.readFileSync(
  path.resolve(process.cwd(), 'public/boot-guard.js'),
  'utf8',
);

function loadBootGuard(options?: {
  pathname?: string;
  search?: string;
  userAgent?: string;
  timeoutMs?: number;
  reloadSpy?: () => void;
  replaceSpy?: (url: string) => void;
  fetchSpy?: typeof fetch;
  throwStorage?: boolean;
  preserveSessionStorage?: boolean;
}) {
  window.__fnbBootGuard?.markMounted();
  const pathname = options?.pathname ?? '/q/secret-table-token';
  const search = options?.search ?? '';
  document.head.innerHTML = '';
  document.body.innerHTML = '<div id="root"><div data-testid="initial-boot-loader">Đang tải trang...</div></div>';
  document.documentElement.classList.remove('dark');

  const scriptEl = document.createElement('script');
  scriptEl.setAttribute('src', '/boot-guard.js');
  if (options?.timeoutMs) {
    scriptEl.setAttribute('data-timeout-ms', String(options.timeoutMs));
  }
  document.head.appendChild(scriptEl);

  const entryScript = document.createElement('script');
  entryScript.setAttribute('src', '/assets/index-TEST123.js');
  document.head.appendChild(entryScript);

  const reload = options?.reloadSpy ?? vi.fn();
  const replace = options?.replaceSpy ?? vi.fn();

  Object.defineProperty(window, 'location', {
    configurable: true,
    value: {
      origin: 'https://pos.anvattran.com',
      pathname,
      search,
      href: `https://pos.anvattran.com${pathname}${search}`,
      reload,
      replace,
    },
  });

  if (options?.userAgent !== undefined) {
    Object.defineProperty(navigator, 'userAgent', {
      configurable: true,
      value: options.userAgent,
    });
  }

  if (options?.fetchSpy) {
    Object.defineProperty(window, 'fetch', {
      configurable: true,
      value: options.fetchSpy,
    });
  }

  if (options?.throwStorage) {
    Object.defineProperty(window, 'sessionStorage', {
      configurable: true,
      get() {
        throw new DOMException('Blocked', 'SecurityError');
      },
    });
  } else if (!options?.preserveSessionStorage) {
    try {
      window.sessionStorage.clear();
    } catch {
      // Ignore if mocked previously
    }
  }

  window.eval(BOOT_GUARD_SOURCE);
  return { reload, replace };
}

describe('public/boot-guard.js (ES5 pre-React watchdog & recovery)', () => {
  const originalLocation = window.location;
  const originalFetch = window.fetch;
  const originalSessionStorage = Object.getOwnPropertyDescriptor(window, 'sessionStorage');
  const originalBigInt = Object.getOwnPropertyDescriptor(globalThis, 'BigInt');
  const originalGlobalThis = Object.getOwnPropertyDescriptor(globalThis, 'globalThis');
  const originalXhr = Object.getOwnPropertyDescriptor(window, 'XMLHttpRequest');

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    window.__fnbBootGuard?.markMounted();
    vi.useRealTimers();
    vi.restoreAllMocks();
    Object.defineProperty(window, 'location', { configurable: true, value: originalLocation });
    Object.defineProperty(window, 'fetch', { configurable: true, value: originalFetch });
    if (originalSessionStorage) {
      Object.defineProperty(window, 'sessionStorage', originalSessionStorage);
    }
    if (originalBigInt) {
      Object.defineProperty(globalThis, 'BigInt', originalBigInt);
    }
    if (originalGlobalThis) {
      Object.defineProperty(globalThis, 'globalThis', originalGlobalThis);
    }
    if (originalXhr) {
      Object.defineProperty(window, 'XMLHttpRequest', originalXhr);
    }
  });

  it('cancels watchdog cleanly when React calls markMounted()', () => {
    const fetchSpy = vi.fn().mockResolvedValue({ ok: true });
    loadBootGuard({ timeoutMs: 500, fetchSpy });

    expect(window.__fnbBootGuard?.isMounted()).toBe(false);
    window.__fnbBootGuard?.markMounted();
    vi.advanceTimersByTime(5000);

    expect(window.__fnbBootGuard?.isMounted()).toBe(true);
    expect(document.querySelector('[data-testid="boot-guard-fallback"]')).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('reloads once on pre-mount asset 404, then shows isolated guest fallback without infinite loop', () => {
    const reloadSpy = vi.fn();
    const fetchSpy = vi.fn().mockResolvedValue({ ok: true });
    loadBootGuard({
      pathname: '/q/my-secret-table-qr',
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 15_8 like Mac OS X) Zalo/2612',
      reloadSpy,
      fetchSpy,
    });

    // First failure triggers 1 automatic reload (no fallback flash, no premature telemetry)
    window.__fnbBootGuard?.reportFailure('CHUNK_LOAD_ERROR', 'Failed to load script /assets/main-old.js');
    expect(reloadSpy).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[data-testid="boot-guard-fallback"]')).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();

    // Concurrent failure in the same page lifecycle while reload is pending must NOT flash fallback
    window.__fnbBootGuard?.reportFailure('CHUNK_LOAD_ERROR', 'Concurrent asset 404 during teardown');
    expect(reloadSpy).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[data-testid="boot-guard-fallback"]')).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();

    // Simulate Load #2 within 30s cooldown (sessionStorage persisted across reload)
    loadBootGuard({
      pathname: '/q/my-secret-table-qr',
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 15_8 like Mac OS X) Zalo/2612',
      reloadSpy,
      fetchSpy,
      preserveSessionStorage: true,
    });
    window.__fnbBootGuard?.reportFailure('CHUNK_LOAD_ERROR', 'Failed to load script /assets/main-old.js');
    expect(reloadSpy).toHaveBeenCalledTimes(1);

    const fallback = document.querySelector('[data-testid="boot-guard-fallback"]');
    expect(fallback).not.toBeNull();
    expect(window.__fnbBootGuard?.hasFallback?.()).toBe(true);
    expect(fallback?.getAttribute('data-audience')).toBe('guest');
    expect(fallback?.textContent).toContain('Tải lại trang');
    expect(fallback?.textContent).toContain('Mở bằng Safari');
    // Must NEVER leak staff routes to QR guests
    expect(fallback?.innerHTML).not.toMatch(/\/pos|\/dashboard|\/login/);

    // Telemetry redacts table QR token
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body ?? '{}'));
    expect(body.pageUrl).toBe('/q/[REDACTED]');
    expect(body.kind).toBe('CHUNK_LOAD_ERROR');
    expect(body.browser).toContain('Zalo/');
  });

  it('only prevents default on vite:preloadError when reloading so CSS preload 404 aborts React mount after cooldown', () => {
    const reloadSpy = vi.fn();
    const fetchSpy = vi.fn().mockResolvedValue({ ok: true });
    loadBootGuard({
      pathname: '/q/css-404-token',
      reloadSpy,
      fetchSpy,
    });

    const firstEvent = new Event('vite:preloadError', { cancelable: true }) as Event & { payload?: Error };
    firstEvent.payload = new Error('Unable to preload CSS for /assets/main-abc.css');
    window.dispatchEvent(firstEvent);
    expect(firstEvent.defaultPrevented).toBe(true);
    expect(reloadSpy).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[data-testid="boot-guard-fallback"]')).toBeNull();

    // Load #2 within cooldown: must NOT preventDefault so Vite throws and aborts import('./main')
    loadBootGuard({
      pathname: '/q/css-404-token',
      reloadSpy,
      fetchSpy,
      preserveSessionStorage: true,
    });
    const secondEvent = new Event('vite:preloadError', { cancelable: true }) as Event & { payload?: Error };
    secondEvent.payload = new Error('Unable to preload CSS for /assets/main-abc.css');
    window.dispatchEvent(secondEvent);
    expect(secondEvent.defaultPrevented).toBe(false);
    expect(reloadSpy).toHaveBeenCalledTimes(1);
    expect(window.__fnbBootGuard?.hasFallback?.()).toBe(true);
    expect(document.querySelector('[data-testid="boot-guard-fallback"]')).not.toBeNull();
  });

  it('uses _fnb_r=1 URL guard to prevent reload loops when sessionStorage is blocked', () => {
    const replaceSpy = vi.fn();
    const fetchSpy = vi.fn().mockRejectedValue(new Error('Network down'));

    loadBootGuard({
      pathname: '/qr/takeaway-token',
      search: '',
      replaceSpy,
      fetchSpy,
      throwStorage: true,
    });

    window.__fnbBootGuard?.reportFailure('CHUNK_LOAD_ERROR', 'Failed to fetch chunk');
    expect(replaceSpy).toHaveBeenCalledTimes(1);
    expect(String(replaceSpy.mock.calls[0]?.[0])).toContain('_fnb_r=1');

    // Simulate the reloaded page that now has _fnb_r=1 in URL
    loadBootGuard({
      pathname: '/qr/takeaway-token',
      search: '?_fnb_r=1',
      replaceSpy,
      fetchSpy,
      throwStorage: true,
    });
    window.__fnbBootGuard?.reportFailure('CHUNK_LOAD_ERROR', 'Still 404');
    expect(replaceSpy).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[data-testid="boot-guard-fallback"]')).not.toBeNull();
  });

  it('renders staff fallback after watchdog timeout and ignores post-mount Zalo noise', () => {
    const fetchSpy = vi.fn().mockResolvedValue({ ok: true });
    loadBootGuard({
      pathname: '/pos',
      timeoutMs: 300,
      fetchSpy,
    });

    vi.advanceTimersByTime(350);
    const fallback = document.querySelector('[data-testid="boot-guard-fallback"]');
    expect(fallback).not.toBeNull();
    expect(fallback?.getAttribute('data-audience')).toBe('staff');
    expect(fallback?.getAttribute('data-reason')).toBe('TIMEOUT');

    // Fresh page mounted -> Zalo noise must NOT trigger fallback
    loadBootGuard({ pathname: '/q/abc', timeoutMs: 300, fetchSpy });
    window.__fnbBootGuard?.markMounted();
    window.dispatchEvent(new ErrorEvent('error', { message: 'Uncaught ReferenceError: isReCreate is not defined' }));
    expect(document.querySelector('[data-testid="boot-guard-fallback"]')).toBeNull();
  });

  it('installs a safe globalThis shim when missing (Chrome 66-70 / Safari 12.0)', async () => {
    const vm = await import('node:vm');
    const fakeWindow: Record<string, unknown> = {
      location: { origin: 'https://pos.anvattran.com', pathname: '/q/legacy-globalthis', search: '', href: 'https://pos.anvattran.com/q/legacy-globalthis' },
      document: {
        getElementsByTagName: () => [],
        getElementById: () => null,
        documentElement: { classList: { contains: () => false } },
      },
      navigator: { userAgent: 'Chrome/66.0' },
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      setTimeout: () => 0,
      clearTimeout: () => undefined,
      Date,
    };
    fakeWindow.window = fakeWindow;
    const result = vm.runInNewContext(
      `Object.defineProperty(this, 'globalThis', { configurable: true, writable: true, value: undefined }); Object.defineProperty(this, 'BigInt', { configurable: true, writable: true, value: undefined });\n${BOOT_GUARD_SOURCE}\n({ same: globalThis === window, bigIntType: typeof BigInt })`,
      fakeWindow,
    ) as { same: boolean; bigIntType: string };
    expect(result.same).toBe(true);
    expect(result.bigIntType).toBe('function');
  });

  it('installs a safe BigInt shim when missing (iOS 12-13 / Android 9 WebView 66)', () => {
    Object.defineProperty(globalThis, 'BigInt', {
      configurable: true,
      writable: true,
      value: undefined,
    });
    expect(typeof (globalThis as Record<string, unknown>).BigInt).toBe('undefined');

    loadBootGuard({ pathname: '/q/legacy-bigint' });

    const shim = (globalThis as unknown as { BigInt: (v: string | number) => number }).BigInt;
    expect(typeof shim).toBe('function');
    expect(shim(0)).toBe(0);
    expect(shim('9223372036854775807')).toBeTypeOf('number');
  });

  it('falls back to XMLHttpRequest when fetch rejects (Chrome 66 keepalive failure)', async () => {
    const openSpy = vi.fn();
    const sendSpy = vi.fn();
    const setHeaderSpy = vi.fn();
    class FakeXhr {
      withCredentials = false;
      open = openSpy;
      setRequestHeader = setHeaderSpy;
      send = sendSpy;
    }
    Object.defineProperty(window, 'XMLHttpRequest', {
      configurable: true,
      writable: true,
      value: FakeXhr,
    });

    const fetchSpy = vi.fn().mockRejectedValue(new TypeError('keepalive not supported'));
    loadBootGuard({
      pathname: '/q/chrome66-xhr',
      fetchSpy,
    });

    window.__fnbBootGuard?.reportFailure('RUNTIME_CRASH', 'Simulated boot error');
    await vi.waitFor(() => {
      expect(sendSpy).toHaveBeenCalledTimes(1);
    });
    expect(openSpy).toHaveBeenCalledWith('POST', '/api/v1/telemetry/client-errors', true);
    const body = JSON.parse(String(sendSpy.mock.calls[0]?.[0] ?? '{}'));
    expect(body.pageUrl).toBe('/q/[REDACTED]');
  });

  it('ignores vite:preloadError and chunk errors during beforeunload/pagehide without reloading or showing fallback', () => {
    const reloadSpy = vi.fn();
    const fetchSpy = vi.fn().mockResolvedValue({ ok: true });
    loadBootGuard({
      pathname: '/pos',
      reloadSpy,
      fetchSpy,
    });

    window.dispatchEvent(new Event('beforeunload'));
    const preloadEv = new Event('vite:preloadError', { cancelable: true }) as Event & { payload?: Error };
    preloadEv.payload = new Error('Failed to fetch dynamically imported module: /assets/pos.js');
    window.dispatchEvent(preloadEv);
    expect(preloadEv.defaultPrevented).toBe(true);

    window.dispatchEvent(new ErrorEvent('error', { message: 'Importing a module script failed.' }));
    expect(reloadSpy).not.toHaveBeenCalled();
    expect(window.__fnbBootGuard?.hasFallback?.()).toBe(false);
    expect(document.querySelector('[data-testid="boot-guard-fallback"]')).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();

    // Cancelled beforeunload / pageshow re-enables recovery
    window.dispatchEvent(new Event('pagehide'));
    window.dispatchEvent(new ErrorEvent('error', { message: 'Importing a module script failed.' }));
    expect(reloadSpy).not.toHaveBeenCalled();

    window.dispatchEvent(new Event('pageshow'));
    window.dispatchEvent(new ErrorEvent('error', { message: 'Importing a module script failed.' }));
    expect(reloadSpy).toHaveBeenCalledTimes(1);
  });
});
