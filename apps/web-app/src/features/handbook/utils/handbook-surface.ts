import {
  HandbookSurface,
  type HandbookSurface as HandbookSurfaceValue,
} from '@fnb/shared';
import { useEffect, useState } from 'react';

import type { PosDeviceMode } from '@/lib/pos-device-mode';

/** Mốc đổi bố cục thật của POS thường (`PosUnifiedPage`: `min-[820px]:flex-row`). */
export const POS_DESKTOP_WIDE_MIN_WIDTH = 820;
/** Mốc chiều rộng tối thiểu thật của Touch Shell (`TouchShellLayout`: `TOO_NARROW_QUERY = (max-width: 767px)`). */
export const POS_TOUCH_MIN_WIDTH = 768;
/** Mốc chiều cao màn thấp thật của POS cảm ứng (`TouchCartPanel`: `SHORT_SCREEN_QUERY = (max-height: 640px)`). */
export const POS_TOUCH_SHORT_MAX_HEIGHT = 640;

export const HANDBOOK_SURFACE_LABELS: Readonly<Record<HandbookSurfaceValue, string>> = {
  [HandbookSurface.DESKTOP_WIDE]: 'Bản đầy đủ',
  [HandbookSurface.DESKTOP_NARROW]: 'Điện thoại',
  [HandbookSurface.TOUCH]: 'POS cảm ứng',
};

export function resolveAutoHandbookSurface(params: {
  enteredFromTouchHub: boolean;
  posDeviceMode: PosDeviceMode;
  viewportWidth: number;
}): HandbookSurfaceValue {
  const wantsTouch = params.enteredFromTouchHub || params.posDeviceMode === 'touch';
  if (wantsTouch && params.viewportWidth >= POS_TOUCH_MIN_WIDTH) {
    return HandbookSurface.TOUCH;
  }
  return params.viewportWidth >= POS_DESKTOP_WIDE_MIN_WIDTH
    ? HandbookSurface.DESKTOP_WIDE
    : HandbookSurface.DESKTOP_NARROW;
}

export function resolveArticleEffectiveSurface(
  fixedSurface: HandbookSurfaceValue | undefined,
  autoSurface: HandbookSurfaceValue,
): HandbookSurfaceValue {
  return fixedSurface ?? autoSurface;
}

export function isTouchShortViewport(viewportHeight: number): boolean {
  return viewportHeight <= POS_TOUCH_SHORT_MAX_HEIGHT;
}

export interface HandbookViewportSize {
  width: number;
  height: number;
}

function readViewportSize(): HandbookViewportSize {
  if (typeof window === 'undefined') {
    return { width: 1366, height: 768 };
  }
  return {
    width: window.innerWidth,
    height: window.innerHeight,
  };
}

export function useHandbookViewport(): HandbookViewportSize {
  const [size, setSize] = useState<HandbookViewportSize>(readViewportSize);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const sync = () => {
      const next = readViewportSize();
      setSize((prev) =>
        prev.width === next.width && prev.height === next.height ? prev : next,
      );
    };
    sync();
    window.addEventListener('resize', sync);
    window.addEventListener('orientationchange', sync);
    return () => {
      window.removeEventListener('resize', sync);
      window.removeEventListener('orientationchange', sync);
    };
  }, []);

  return size;
}
