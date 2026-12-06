import * as React from 'react';

export interface MobileKeyboardState {
  /** True when a mobile soft keyboard appears open (shrunk visual or layout viewport). */
  isKeyboardOpen: boolean;
  /** Bottom offset (CSS px in sheet coordinate space) when visual viewport sits above keyboard (e.g. iOS Safari). */
  bottomOffsetPx: number;
  /** Safe max-height (CSS px in sheet coordinate space) so the sheet fits cleanly above the keyboard. */
  sheetMaxHeightPx: number | null;
  /** Active visual viewport height in physical px, or null outside browser DOM. */
  visibleHeightPx: number | null;
  /** Blurs the focused editable control to dismiss the soft keyboard cleanly. */
  dismissKeyboard: () => void;
}

const DEFAULT_KEYBOARD_STATE: MobileKeyboardState = {
  isKeyboardOpen: false,
  bottomOffsetPx: 0,
  sheetMaxHeightPx: null,
  visibleHeightPx: null,
  dismissKeyboard: () => {},
};

const KEYBOARD_INSET_THRESHOLD_PX = 100;
const ANDROID_RESIZE_DROP_THRESHOLD_PX = 110;
const SAME_WIDTH_TOLERANCE_PX = 24;
const MAX_MOBILE_RESIZE_CONTENT_WIDTH_PX = 768;
const MAX_VISUAL_INSET_DETECT_WIDTH_PX = 1024;
const SHEET_TOP_BREATHING_MARGIN_PX = 12;
const MIN_KEYBOARD_SHEET_HEIGHT_PX = 180;

function isEditableElement(el: Element | null): boolean {
  if (!el || typeof HTMLElement === 'undefined' || !(el instanceof HTMLElement)) {
    return false;
  }
  const tag = el.tagName;
  return Boolean(
    tag === 'INPUT' ||
      tag === 'TEXTAREA' ||
      tag === 'SELECT' ||
      el.isContentEditable === true,
  );
}

function getActivePageZoom(): number {
  if (typeof document === 'undefined') return 1;
  if (document.documentElement.getAttribute('data-page-zoomed') !== 'true') {
    return 1;
  }
  const raw = Number.parseFloat(
    document.documentElement.style.getPropertyValue('--page-zoom') || '1',
  );
  return Number.isFinite(raw) && raw > 0 ? raw : 1;
}

/**
 * Tracks mobile virtual keyboard open/close state across both:
 * - Android Chrome/Brave (`interactive-widget=resizes-content`, where `window.innerHeight` shrinks alongside `visualViewport.height`)
 * - iOS Safari & legacy WebKit (where `window.visualViewport.height` shrinks while `window.innerHeight` remains full height)
 */
export function useMobileKeyboard(enabled: boolean): MobileKeyboardState {
  const baselineRef = React.useRef<{ width: number; height: number } | null>(null);
  const [state, setState] = React.useState<MobileKeyboardState>(DEFAULT_KEYBOARD_STATE);

  const dismissKeyboard = React.useCallback(() => {
    if (typeof document === 'undefined') return;
    const active = document.activeElement;
    if (isEditableElement(active) && active instanceof HTMLElement) {
      active.blur();
    }
  }, []);

  React.useEffect(() => {
    if (!enabled || typeof window === 'undefined' || typeof document === 'undefined') {
      baselineRef.current = null;
      setState((prev) =>
        prev.isKeyboardOpen || prev.bottomOffsetPx !== 0 || prev.sheetMaxHeightPx !== null
          ? { ...DEFAULT_KEYBOARD_STATE, dismissKeyboard }
          : prev,
      );
      return;
    }

    const delayedTimers: number[] = [];
    const clearDelayed = () => {
      while (delayedTimers.length > 0) {
        const tid = delayedTimers.pop();
        if (tid !== undefined) window.clearTimeout(tid);
      }
    };

    const measure = () => {
      const vv = window.visualViewport;
      const layoutHeight = window.innerHeight || 0;
      const visibleWidth = vv ? vv.width : window.innerWidth || 0;
      const visibleHeight = vv ? vv.height : layoutHeight;
      const offsetTop = vv ? vv.offsetTop : 0;
      const editableFocused = isEditableElement(document.activeElement);

      const rawVisualInset = Math.max(0, Math.round(layoutHeight - visibleHeight - offsetTop));

      // Keep a baseline viewport height per orientation width while no keyboard is open so
      // `interactive-widget=resizes-content` on Android Chrome/Brave is detected accurately.
      if (!baselineRef.current) {
        baselineRef.current = { width: visibleWidth, height: layoutHeight };
      } else {
        const widthChanged =
          Math.abs(visibleWidth - baselineRef.current.width) > SAME_WIDTH_TOLERANCE_PX;
        if (widthChanged && !editableFocused && rawVisualInset < KEYBOARD_INSET_THRESHOLD_PX) {
          baselineRef.current = { width: visibleWidth, height: layoutHeight };
        } else if (
          !widthChanged &&
          rawVisualInset < KEYBOARD_INSET_THRESHOLD_PX &&
          (!editableFocused || layoutHeight >= baselineRef.current.height)
        ) {
          if (!editableFocused || layoutHeight > baselineRef.current.height) {
            baselineRef.current = {
              width: visibleWidth,
              height: Math.max(baselineRef.current.height, layoutHeight),
            };
          }
        }
      }

      const sameWidthAsBaseline =
        Math.abs(visibleWidth - baselineRef.current.width) <= SAME_WIDTH_TOLERANCE_PX;
      const layoutHeightDrop = sameWidthAsBaseline
        ? Math.max(0, Math.round(baselineRef.current.height - visibleHeight))
        : 0;

      const hasVisualViewportKeyboard =
        visibleWidth < MAX_VISUAL_INSET_DETECT_WIDTH_PX &&
        rawVisualInset >= KEYBOARD_INSET_THRESHOLD_PX;
      const hasResizesContentKeyboard =
        editableFocused &&
        visibleWidth < MAX_MOBILE_RESIZE_CONTENT_WIDTH_PX &&
        layoutHeightDrop >= ANDROID_RESIZE_DROP_THRESHOLD_PX;

      const isKeyboardOpen = hasVisualViewportKeyboard || hasResizesContentKeyboard;
      const zoom = getActivePageZoom();
      const bottomOffsetPx = hasVisualViewportKeyboard
        ? Math.round(rawVisualInset / zoom)
        : 0;
      const sheetMaxHeightPx = isKeyboardOpen
        ? Math.max(
            MIN_KEYBOARD_SHEET_HEIGHT_PX,
            Math.floor((visibleHeight - SHEET_TOP_BREATHING_MARGIN_PX) / zoom),
          )
        : null;

      setState((prev) => {
        if (
          prev.isKeyboardOpen === isKeyboardOpen &&
          prev.bottomOffsetPx === bottomOffsetPx &&
          prev.sheetMaxHeightPx === sheetMaxHeightPx &&
          prev.visibleHeightPx === Math.round(visibleHeight) &&
          prev.dismissKeyboard === dismissKeyboard
        ) {
          return prev;
        }
        return {
          isKeyboardOpen,
          bottomOffsetPx,
          sheetMaxHeightPx,
          visibleHeightPx: Math.round(visibleHeight),
          dismissKeyboard,
        };
      });
    };

    const scheduleDelayedMeasurements = () => {
      clearDelayed();
      measure();
      delayedTimers.push(window.setTimeout(measure, 80));
      delayedTimers.push(window.setTimeout(measure, 240));
    };

    measure();
    const vv = window.visualViewport;
    vv?.addEventListener('resize', measure);
    vv?.addEventListener('scroll', measure);
    window.addEventListener('resize', measure);
    document.addEventListener('focusin', scheduleDelayedMeasurements);
    document.addEventListener('focusout', scheduleDelayedMeasurements);

    return () => {
      clearDelayed();
      vv?.removeEventListener('resize', measure);
      vv?.removeEventListener('scroll', measure);
      window.removeEventListener('resize', measure);
      document.removeEventListener('focusin', scheduleDelayedMeasurements);
      document.removeEventListener('focusout', scheduleDelayedMeasurements);
    };
  }, [enabled, dismissKeyboard]);

  return state;
}
