import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useMobileKeyboard } from '@/hooks/use-mobile-keyboard';

function installViewportMock(initial: {
  innerWidth: number;
  innerHeight: number;
  vvHeight?: number;
  vvOffsetTop?: number;
}) {
  const listeners = new Map<string, Set<EventListener>>();
  const vv = {
    width: initial.innerWidth,
    height: initial.vvHeight ?? initial.innerHeight,
    offsetTop: initial.vvOffsetTop ?? 0,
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
    dispatchResize(next: { width?: number; height: number; offsetTop?: number }) {
      if (next.width !== undefined) this.width = next.width;
      this.height = next.height;
      if (next.offsetTop !== undefined) this.offsetTop = next.offsetTop;
      for (const fn of listeners.get('resize') ?? []) {
        fn(new Event('resize'));
      }
    },
  };

  Object.defineProperty(window, 'innerWidth', {
    configurable: true,
    writable: true,
    value: initial.innerWidth,
  });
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

  return vv;
}

describe('useMobileKeyboard', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    document.documentElement.removeAttribute('data-page-zoomed');
    document.documentElement.style.removeProperty('--page-zoom');
    vi.restoreAllMocks();
  });

  it('detects Android interactive-widget=resizes-content shrink while editable is focused and resets when hardware back restores height', () => {
    const vv = installViewportMock({ innerWidth: 360, innerHeight: 800 });
    const textarea = document.createElement('textarea');
    document.body.appendChild(textarea);

    const { result } = renderHook(() => useMobileKeyboard(true));
    expect(result.current.isKeyboardOpen).toBe(false);
    expect(result.current.bottomOffsetPx).toBe(0);
    expect(result.current.sheetMaxHeightPx).toBeNull();

    // Focus textarea & simulate Android resizes-content viewport drop (800 -> 390)
    act(() => {
      textarea.focus();
      document.dispatchEvent(new Event('focusin'));
      window.innerHeight = 390;
      vv.dispatchResize({ height: 390 });
    });

    expect(result.current.isKeyboardOpen).toBe(true);
    expect(result.current.bottomOffsetPx).toBe(0);
    expect(result.current.sheetMaxHeightPx).toBe(378);

    // Hardware back lowers soft keyboard while textarea retains focus -> layout height returns to 800
    act(() => {
      window.innerHeight = 800;
      vv.dispatchResize({ height: 800 });
    });
    expect(result.current.isKeyboardOpen).toBe(false);
    expect(result.current.sheetMaxHeightPx).toBeNull();

    // Re-open keyboard and click Xong (dismissKeyboard)
    act(() => {
      window.innerHeight = 400;
      vv.dispatchResize({ height: 400 });
    });
    expect(result.current.isKeyboardOpen).toBe(true);

    act(() => {
      result.current.dismissKeyboard();
    });
    expect(document.activeElement).not.toBe(textarea);
    expect(result.current.isKeyboardOpen).toBe(false);
  });

  it('detects iOS Safari visualViewport shrink, sets bottom offset + maxHeight, and scales by --page-zoom', () => {
    const vv = installViewportMock({ innerWidth: 390, innerHeight: 844 });
    document.documentElement.setAttribute('data-page-zoomed', 'true');
    document.documentElement.style.setProperty('--page-zoom', '1.25');

    const { result } = renderHook(() => useMobileKeyboard(true));
    expect(result.current.isKeyboardOpen).toBe(false);

    // iOS keeps innerHeight=844 while visualViewport shrinks to 412px
    act(() => {
      vv.dispatchResize({ height: 412, offsetTop: 0 });
    });

    expect(result.current.isKeyboardOpen).toBe(true);
    // raw inset = 844 - 412 = 432; 432 / 1.25 = 345.6 -> 346
    expect(result.current.bottomOffsetPx).toBe(346);
    // (412 - 12) / 1.25 = 320
    expect(result.current.sheetMaxHeightPx).toBe(320);
  });

  it('ignores desktop focus and non-keyboard viewport width switches', () => {
    const vv = installViewportMock({ innerWidth: 1366, innerHeight: 768 });
    const textarea = document.createElement('textarea');
    document.body.appendChild(textarea);

    const { result } = renderHook(() => useMobileKeyboard(true));
    act(() => {
      textarea.focus();
      document.dispatchEvent(new Event('focusin'));
      vv.dispatchResize({ height: 500 });
    });
    expect(result.current.isKeyboardOpen).toBe(false);

    // Narrow viewport resize WITHOUT editable focus does not mark keyboard open
    act(() => {
      textarea.blur();
      document.dispatchEvent(new Event('focusout'));
      window.innerWidth = 320;
      window.innerHeight = 568;
      vv.dispatchResize({ width: 320, height: 568 });
    });
    expect(result.current.isKeyboardOpen).toBe(false);
  });
});
