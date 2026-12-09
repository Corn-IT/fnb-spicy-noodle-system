import * as React from 'react';

export const POS_TOUCH_ROOT_ATTRIBUTE = 'data-pos-touch';

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? React.useLayoutEffect : React.useEffect;

/**
 * Gắn `data-pos-touch` lên <html> đồng bộ trước khi trình duyệt paint (`useLayoutEffect`)
 * để biến thể Tailwind `touch-ui:` không gây nhấp nháy kích thước khi vào/thoát POS Cảm ứng.
 * Hỗ trợ nested calls an toàn bằng reference counter.
 */
let activeTouchRootCount = 0;

export function useTouchUiRoot(enabled = true): void {
  useIsomorphicLayoutEffect(() => {
    if (!enabled) return;
    const root = document.documentElement;
    activeTouchRootCount += 1;
    root.setAttribute(POS_TOUCH_ROOT_ATTRIBUTE, 'true');
    return () => {
      activeTouchRootCount = Math.max(0, activeTouchRootCount - 1);
      if (activeTouchRootCount === 0) {
        root.removeAttribute(POS_TOUCH_ROOT_ATTRIBUTE);
      }
    };
  }, [enabled]);
}
