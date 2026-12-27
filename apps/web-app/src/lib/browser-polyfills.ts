type AnyGlobal = Record<string, unknown>;

function getGlobalObject(): AnyGlobal | null {
  if (typeof globalThis === 'object' && globalThis !== null) {
    return globalThis as unknown as AnyGlobal;
  }
  if (typeof window === 'object' && window !== null) {
    return window as unknown as AnyGlobal;
  }
  if (typeof self === 'object' && self !== null) {
    return self as unknown as AnyGlobal;
  }
  return null;
}

/**
 * Installs minimal, idempotent polyfills for older mobile browsers
 * (iOS 12.2-13.3 Safari/WebKit, Android Chrome/WebView 71-75, Firefox 78-91).
 */
export function installBrowserPolyfills(): void {
  const g = getGlobalObject();
  if (!g) return;

  if (typeof g.globalThis === 'undefined') {
    g.globalThis = g;
  }

  if (typeof Object.fromEntries !== 'function') {
    Object.defineProperty(Object, 'fromEntries', {
      configurable: true,
      writable: true,
      value: function fromEntries<T = unknown>(
        entries: Iterable<readonly [PropertyKey, T]>,
      ): Record<string, T> {
        const result: Record<string, T> = {};
        for (const pair of entries) {
          if (pair !== null && (typeof pair === 'object' || typeof pair === 'function')) {
            const key = (pair as readonly [PropertyKey, T])[0];
            const val = (pair as readonly [PropertyKey, T])[1];
            result[String(key)] = val;
          }
        }
        return result;
      },
    });
  }

  const objectWithHasOwn = Object as typeof Object & {
    hasOwn?: (target: object, key: PropertyKey) => boolean;
  };
  if (typeof objectWithHasOwn.hasOwn !== 'function') {
    Object.defineProperty(Object, 'hasOwn', {
      configurable: true,
      writable: true,
      value: function hasOwn(target: object, key: PropertyKey): boolean {
        return Object.prototype.hasOwnProperty.call(target, key);
      },
    });
  }

  if (typeof Promise.allSettled !== 'function') {
    Object.defineProperty(Promise, 'allSettled', {
      configurable: true,
      writable: true,
      value: function allSettled<T>(
        iterable: Iterable<T | PromiseLike<T>>,
      ): Promise<Array<PromiseSettledResult<Awaited<T>>>> {
        const promises = Array.from(iterable, (item) =>
          Promise.resolve(item).then(
            (value): PromiseFulfilledResult<Awaited<T>> => ({
              status: 'fulfilled',
              value: value as Awaited<T>,
            }),
            (reason): PromiseRejectedResult => ({
              status: 'rejected',
              reason,
            }),
          ),
        );
        return Promise.all(promises);
      },
    });
  }

  if (typeof g.queueMicrotask !== 'function') {
    g.queueMicrotask = function queueMicrotaskPolyfill(callback: () => void): void {
      Promise.resolve()
        .then(callback)
        .catch((err) => {
          setTimeout(() => {
            throw err;
          }, 0);
        });
    };
  }

  const arrayProto = Array.prototype as Array<unknown> & {
    at?: (index: number) => unknown;
  };
  if (typeof arrayProto.at !== 'function') {
    Object.defineProperty(Array.prototype, 'at', {
      configurable: true,
      writable: true,
      value: function arrayAt(this: unknown[], index: number): unknown {
        const len = this.length;
        const relative = Math.trunc(Number(index)) || 0;
        const resolved = relative >= 0 ? relative : len + relative;
        if (resolved < 0 || resolved >= len) return undefined;
        return this[resolved];
      },
    });
  }

  const stringProto = String.prototype as {
    replaceAll?: (searchValue: string | RegExp, replaceValue: string | ((substring: string, ...args: unknown[]) => string)) => string;
  };
  if (typeof stringProto.replaceAll !== 'function') {
    Object.defineProperty(String.prototype, 'replaceAll', {
      configurable: true,
      writable: true,
      value: function replaceAllPolyfill(
        this: string,
        searchValue: string | RegExp,
        replaceValue: string | ((substring: string, ...args: unknown[]) => string),
      ): string {
        if (searchValue instanceof RegExp) {
          if (!searchValue.global) {
            throw new TypeError('String.prototype.replaceAll called with a non-global RegExp argument');
          }
          return this.replace(searchValue, replaceValue as string);
        }
        const escaped = String(searchValue).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        return this.replace(new RegExp(escaped, 'g'), replaceValue as string);
      },
    });
  }

  if (
    typeof Element !== 'undefined' &&
    typeof Element.prototype.toggleAttribute !== 'function'
  ) {
    Object.defineProperty(Element.prototype, 'toggleAttribute', {
      configurable: true,
      writable: true,
      value: function toggleAttributePolyfill(
        this: Element,
        name: string,
        force?: boolean,
      ): boolean {
        const has = this.hasAttribute(name);
        if (force === undefined) {
          if (has) {
            this.removeAttribute(name);
            return false;
          }
          this.setAttribute(name, '');
          return true;
        }
        if (force) {
          if (!has) this.setAttribute(name, '');
          return true;
        }
        if (has) this.removeAttribute(name);
        return false;
      },
    });
  }

  if (typeof g.ResizeObserver === 'undefined') {
    class NoopResizeObserver {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
    g.ResizeObserver = NoopResizeObserver;
  }
}

function fallbackDeepClone<T>(value: T, seen = new WeakMap<object, unknown>()): T {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (value instanceof Date) {
    return new Date(value.getTime()) as unknown as T;
  }
  if (value instanceof RegExp) {
    return new RegExp(value.source, value.flags) as unknown as T;
  }
  const obj = value as unknown as object;
  if (seen.has(obj)) {
    return seen.get(obj) as T;
  }
  if (Array.isArray(value)) {
    const out: unknown[] = [];
    seen.set(obj, out);
    for (let i = 0; i < value.length; i += 1) {
      out[i] = fallbackDeepClone(value[i], seen);
    }
    return out as unknown as T;
  }
  if (value instanceof Map) {
    const out = new Map();
    seen.set(obj, out);
    value.forEach((v, k) => {
      out.set(fallbackDeepClone(k, seen), fallbackDeepClone(v, seen));
    });
    return out as unknown as T;
  }
  if (value instanceof Set) {
    const out = new Set();
    seen.set(obj, out);
    value.forEach((v) => {
      out.add(fallbackDeepClone(v, seen));
    });
    return out as unknown as T;
  }
  const cloned: Record<string, unknown> = {};
  seen.set(obj, cloned);
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    cloned[key] = fallbackDeepClone(record[key], seen);
  }
  return cloned as unknown as T;
}

/**
 * Deep-clones structured values safely across browsers lacking `structuredClone`
 * (iOS < 15.4, Android Chrome/WebView < 98, Firefox < 94).
 */
export function safeStructuredClone<T>(value: T): T {
  const cloneFn = (globalThis as unknown as { structuredClone?: <U>(v: U) => U }).structuredClone;
  if (typeof cloneFn === 'function') {
    return cloneFn(value);
  }
  return fallbackDeepClone(value);
}

/**
 * Generates an RFC-4122 v4 UUID safely across older browsers and non-HTTPS LAN contexts
 * where `crypto.randomUUID` is unavailable.
 */
export function generateClientUuid(): string {
  const cryptoApi = (
    typeof crypto !== 'undefined' ? crypto : undefined
  ) as (Crypto & { randomUUID?: () => string }) | undefined;
  if (cryptoApi && typeof cryptoApi.randomUUID === 'function') {
    return cryptoApi.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (cryptoApi && typeof cryptoApi.getRandomValues === 'function') {
    cryptoApi.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  let hex = '';
  for (let i = 0; i < 16; i += 1) {
    hex += bytes[i]!.toString(16).padStart(2, '0');
  }
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

installBrowserPolyfills();
