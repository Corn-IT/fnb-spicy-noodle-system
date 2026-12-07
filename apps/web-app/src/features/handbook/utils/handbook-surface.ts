import {
  HandbookSurface,
  HandbookSurfaceChoice,
  HandbookSurfaceChoiceSchema,
  type HandbookSurface as HandbookSurfaceValue,
  type HandbookSurfaceChoice as HandbookSurfaceChoiceValue,
} from '@fnb/shared';
import { useEffect, useState } from 'react';

import type { PosDeviceMode } from '@/lib/pos-device-mode';

/** Mốc đổi bố cục thật của POS thường (`PosUnifiedPage`: `min-[820px]:flex-row`). */
export const POS_DESKTOP_WIDE_MIN_WIDTH = 820;
/** Mốc chiều rộng tối thiểu thật của Touch Shell (`TouchShellLayout`: `TOO_NARROW_QUERY = (max-width: 767px)`). */
export const POS_TOUCH_MIN_WIDTH = 768;
/** Mốc chiều cao màn thấp thật của POS cảm ứng (`TouchCartPanel`: `SHORT_SCREEN_QUERY = (max-height: 640px)`). */
export const POS_TOUCH_SHORT_MAX_HEIGHT = 640;

export const HANDBOOK_SURFACE_SESSION_KEY = 'fnb-handbook-surface-choice';

export interface HandbookSurfaceOption {
  readonly id: HandbookSurfaceChoiceValue;
  readonly label: string;
  readonly shortLabel: string;
}

export const HANDBOOK_SURFACE_OPTIONS: readonly HandbookSurfaceOption[] = [
  { id: HandbookSurfaceChoice.AUTO, label: 'Tự động', shortLabel: 'Tự động' },
  {
    id: HandbookSurfaceChoice.DESKTOP_WIDE,
    label: 'POS thường – màn hình rộng',
    shortLabel: 'POS thường – rộng',
  },
  {
    id: HandbookSurfaceChoice.DESKTOP_NARROW,
    label: 'POS thường – màn hình hẹp',
    shortLabel: 'POS thường – hẹp',
  },
  { id: HandbookSurfaceChoice.TOUCH, label: 'POS cảm ứng', shortLabel: 'POS cảm ứng' },
] as const;

export const HANDBOOK_SURFACE_LABELS: Readonly<Record<HandbookSurfaceValue, string>> = {
  [HandbookSurface.DESKTOP_WIDE]: 'POS thường – màn hình rộng',
  [HandbookSurface.DESKTOP_NARROW]: 'POS thường – màn hình hẹp',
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

export function resolveActiveHandbookSurface(params: {
  choice: HandbookSurfaceChoiceValue;
  enteredFromTouchHub: boolean;
  posDeviceMode: PosDeviceMode;
  viewportWidth: number;
}): HandbookSurfaceValue {
  if (params.choice !== HandbookSurfaceChoice.AUTO) {
    return params.choice;
  }
  return resolveAutoHandbookSurface(params);
}

export function isTouchShortViewport(viewportHeight: number): boolean {
  return viewportHeight <= POS_TOUCH_SHORT_MAX_HEIGHT;
}

export function readStoredHandbookSurfaceChoice(): HandbookSurfaceChoiceValue {
  try {
    const raw = sessionStorage.getItem(HANDBOOK_SURFACE_SESSION_KEY);
    if (!raw) return HandbookSurfaceChoice.AUTO;
    const parsed = HandbookSurfaceChoiceSchema.safeParse(raw);
    return parsed.success ? parsed.data : HandbookSurfaceChoice.AUTO;
  } catch {
    return HandbookSurfaceChoice.AUTO;
  }
}

export function writeStoredHandbookSurfaceChoice(choice: HandbookSurfaceChoiceValue): void {
  try {
    if (choice === HandbookSurfaceChoice.AUTO) {
      sessionStorage.removeItem(HANDBOOK_SURFACE_SESSION_KEY);
    } else {
      sessionStorage.setItem(HANDBOOK_SURFACE_SESSION_KEY, choice);
    }
  } catch {
    // Trình duyệt chặn sessionStorage: giữ lựa chọn trong state hiện tại.
  }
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
