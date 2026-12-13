import { afterEach, describe, expect, it, vi } from 'vitest';

import { trackBrowserViewport } from '@/lib/browser-viewport';

function installViewportEnvironment(initial: {
  innerHeight: number;
  vvHeight?: number;
  vvOffsetTop?: number;
  vvScale?: number;
  probeBottom?: number;
  userAgent?: string;
  isBrave?: boolean;
}) {
  const listeners = new Map<string, Set<EventListener>>();
  const vv = {
    width: 390,
    height: initial.vvHeight ?? initial.innerHeight,
    offsetTop: initial.vvOffsetTop ?? 0,
    scale: initial.vvScale ?? 1,
    addEventListener(type: string, listener: EventListener) {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(listener);
    },
    removeEventListener(type: string, listener: EventListener) {
      listeners.get(type)?.delete(listener);
    },
    dispatchResize(next: { height?: number; offsetTop?: number; scale?: number }) {
      if (next.height !== undefined) this.height = next.height;
      if (next.offsetTop !== undefined) this.offsetTop = next.offsetTop;
      if (next.scale !== undefined) this.scale = next.scale;
      for (const fn of listeners.get('resize') ?? []) {
        fn(new Event('resize'));
      }
    },
  };

  Object.defineProperty(window, 'innerHeight', {
    configurable: true,
    writable: true,
    value: initial.innerHeight,
  });
  Object.defineProperty(window, 'visualViewport', {
    configurable: true,
    writable: true,
    value: vv,
  });
  if (initial.userAgent !== undefined) {
    Object.defineProperty(navigator, 'userAgent', {
      configurable: true,
      value: initial.userAgent,
    });
  }
  if (initial.isBrave !== undefined) {
    Object.defineProperty(navigator, 'brave', {
      configurable: true,
      value: { isBrave: () => Promise.resolve(initial.isBrave!) },
    });
  }

  let currentProbeBottom = initial.probeBottom ?? initial.innerHeight;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    if (this.getAttribute('data-browser-viewport-probe') === 'true') {
      return {
        top: currentProbeBottom,
        bottom: currentProbeBottom,
        left: 0,
        right: 0,
        width: 0,
        height: 0,
        x: 0,
        y: currentProbeBottom,
        toJSON: () => ({}),
      };
    }
    return {
      top: 0,
      bottom: 0,
      left: 0,
      right: 0,
      width: 0,
      height: 0,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    };
  });

  return {
    vv,
    setProbeBottom: (nextBottom: number) => {
      currentProbeBottom = nextBottom;
    },
  };
}

describe('trackBrowserViewport', () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()?.();
    }
    vi.restoreAllMocks();
  });

  it('keeps bottom inset at 0px on Brave Android when visualViewport reports no occlusion', async () => {
    installViewportEnvironment({
      innerHeight: 700,
      vvHeight: 700,
      probeBottom: 700,
      userAgent: 'Mozilla/5.0 (Linux; Android 15) Mobile',
      isBrave: true,
    });

    cleanups.push(trackBrowserViewport());
    await Promise.resolve();

    const root = document.documentElement;
    expect(root.hasAttribute('data-browser-bottom-inset')).toBe(false);
    expect(root.style.getPropertyValue('--browser-visual-inset')).toBe('');
    expect(root.style.getPropertyValue('--browser-viewport-bottom')).toBe('');
  });

  it('tracks genuine visualViewport bottom occlusion relative to fixedBottom and clears when restored', () => {
    const { vv } = installViewportEnvironment({
      innerHeight: 700,
      vvHeight: 700,
      probeBottom: 700,
    });

    cleanups.push(trackBrowserViewport());
    const root = document.documentElement;
    expect(root.hasAttribute('data-browser-bottom-inset')).toBe(false);

    vv.dispatchResize({ height: 636 });
    expect(root.hasAttribute('data-browser-bottom-inset')).toBe(true);
    expect(root.style.getPropertyValue('--browser-visual-inset')).toBe('64px');
    expect(root.style.getPropertyValue('--browser-viewport-bottom')).toBe('636px');

    vv.dispatchResize({ height: 700 });
    expect(root.hasAttribute('data-browser-bottom-inset')).toBe(false);
    expect(root.style.getPropertyValue('--browser-visual-inset')).toBe('0px');
    expect(root.style.getPropertyValue('--browser-viewport-bottom')).toBe('');
  });

  it('prevents double-shifting when fixed bottom probe already aligns with visualViewport height despite larger innerHeight', () => {
    installViewportEnvironment({
      innerHeight: 700,
      vvHeight: 636,
      probeBottom: 636,
    });

    cleanups.push(trackBrowserViewport());
    const root = document.documentElement;
    expect(root.hasAttribute('data-browser-bottom-inset')).toBe(false);
    expect(root.style.getPropertyValue('--browser-visual-inset')).toBe('');
    expect(root.style.getPropertyValue('--browser-viewport-bottom')).toBe('');
  });

  it('ignores 1px fractional rounding noise and pinch-zoom scaling', () => {
    const { vv } = installViewportEnvironment({
      innerHeight: 700,
      vvHeight: 699,
      probeBottom: 700,
      vvScale: 1,
    });

    cleanups.push(trackBrowserViewport());
    const root = document.documentElement;
    expect(root.hasAttribute('data-browser-bottom-inset')).toBe(false);
    expect(root.style.getPropertyValue('--browser-visual-inset')).toBe('');

    vv.dispatchResize({ height: 500, scale: 1.5 });
    expect(root.hasAttribute('data-browser-bottom-inset')).toBe(false);
    expect(root.style.getPropertyValue('--browser-visual-inset')).toBe('');
  });
});
