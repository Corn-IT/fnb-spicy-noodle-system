import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  generateClientUuid,
  installBrowserPolyfills,
  safeStructuredClone,
} from '@/lib/browser-polyfills';

const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

describe('browser-polyfills', () => {
  const originalFromEntries = Object.fromEntries;
  const originalHasOwn = (Object as typeof Object & { hasOwn?: unknown }).hasOwn;
  const originalAllSettled = Promise.allSettled;
  const originalQueueMicrotask = globalThis.queueMicrotask;
  const originalResizeObserver = globalThis.ResizeObserver;
  const originalStructuredClone = globalThis.structuredClone;
  const originalCrypto = globalThis.crypto;
  const originalArrayAt = Array.prototype.at;
  const originalReplaceAll = String.prototype.replaceAll;

  afterEach(() => {
    Object.defineProperty(Object, 'fromEntries', { configurable: true, writable: true, value: originalFromEntries });
    Object.defineProperty(Object, 'hasOwn', { configurable: true, writable: true, value: originalHasOwn });
    Object.defineProperty(Promise, 'allSettled', { configurable: true, writable: true, value: originalAllSettled });
    globalThis.queueMicrotask = originalQueueMicrotask;
    globalThis.ResizeObserver = originalResizeObserver;
    globalThis.structuredClone = originalStructuredClone;
    Object.defineProperty(globalThis, 'crypto', { configurable: true, writable: true, value: originalCrypto });
    Object.defineProperty(Array.prototype, 'at', { configurable: true, writable: true, value: originalArrayAt });
    Object.defineProperty(String.prototype, 'replaceAll', { configurable: true, writable: true, value: originalReplaceAll });
  });

  it('installs legacy polyfills when missing on iOS 12.2 / Chrome 71 globals', async () => {
    Object.defineProperty(Object, 'fromEntries', { configurable: true, writable: true, value: undefined });
    Object.defineProperty(Object, 'hasOwn', { configurable: true, writable: true, value: undefined });
    Object.defineProperty(Promise, 'allSettled', { configurable: true, writable: true, value: undefined });
    Object.defineProperty(globalThis, 'queueMicrotask', { configurable: true, writable: true, value: undefined });
    Object.defineProperty(globalThis, 'ResizeObserver', { configurable: true, writable: true, value: undefined });
    Object.defineProperty(Array.prototype, 'at', { configurable: true, writable: true, value: undefined });
    Object.defineProperty(String.prototype, 'replaceAll', { configurable: true, writable: true, value: undefined });

    installBrowserPolyfills();

    expect(Object.fromEntries([['a', 1], ['b', 2]])).toEqual({ a: 1, b: 2 });
    const nullProto = Object.create(null) as Record<string, number>;
    nullProto.foo = 42;
    expect((Object as typeof Object & { hasOwn: (o: object, k: PropertyKey) => boolean }).hasOwn(nullProto, 'foo')).toBe(true);
    expect((Object as typeof Object & { hasOwn: (o: object, k: PropertyKey) => boolean }).hasOwn(nullProto, 'toString')).toBe(false);

    const settled = await Promise.allSettled([Promise.resolve('ok'), Promise.reject(new Error('fail')), 123]);
    expect(settled[0]).toEqual({ status: 'fulfilled', value: 'ok' });
    expect(settled[1]?.status).toBe('rejected');
    expect(settled[2]).toEqual({ status: 'fulfilled', value: 123 });

    const microRan = await new Promise<boolean>((resolve) => {
      globalThis.queueMicrotask(() => resolve(true));
    });
    expect(microRan).toBe(true);

    expect([10, 20, 30].at(-1)).toBe(30);
    expect([10, 20].at(5)).toBeUndefined();
    expect('a.b.c'.replaceAll('.', '_')).toBe('a_b_c');
    expect(() => 'abc'.replaceAll(/a/, 'x')).toThrow(TypeError);

    const observer = new globalThis.ResizeObserver(() => {});
    expect(() => {
      observer.observe(document.body);
      observer.unobserve(document.body);
      observer.disconnect();
    }).not.toThrow();
  });

  it('deep-clones complex structures when native structuredClone is unavailable', () => {
    Object.defineProperty(globalThis, 'structuredClone', { configurable: true, writable: true, value: undefined });
    const source = {
      nested: { items: [1, 2, { label: 'Mì cay' }] },
      date: new Date('2026-12-27T00:00:00.000Z'),
      map: new Map([['k', { v: 1 }]]),
      set: new Set(['a', 'b']),
      nil: null,
    };
    const cloned = safeStructuredClone(source);
    expect(cloned).toEqual(source);
    expect(cloned.nested).not.toBe(source.nested);
    expect(cloned.date).not.toBe(source.date);
    expect(cloned.map).not.toBe(source.map);
    expect(cloned.set).not.toBe(source.set);
  });

  it('generates valid RFC-4122 v4 UUIDs across all 3 fallback tiers', () => {
    expect(generateClientUuid()).toMatch(UUID_V4_RE);

    Object.defineProperty(globalThis, 'crypto', {
      configurable: true,
      writable: true,
      value: {
        getRandomValues: (arr: Uint8Array) => {
          for (let i = 0; i < arr.length; i += 1) arr[i] = (i * 17 + 3) % 256;
          return arr;
        },
      },
    });
    expect(generateClientUuid()).toMatch(UUID_V4_RE);

    const randomSpy = vi.spyOn(Math, 'random').mockReturnValue(0.42);
    Object.defineProperty(globalThis, 'crypto', { configurable: true, writable: true, value: undefined });
    expect(generateClientUuid()).toMatch(UUID_V4_RE);
    randomSpy.mockRestore();
  });
});
