import { type LucideIcon, Monitor, Smartphone, Tablet } from 'lucide-react';
import * as React from 'react';

export type ResolvedThemeMode = 'light' | 'dark';
export type DeviceScreenCategory = 'mobile' | 'tablet' | 'desktop';

const MOBILE_MEDIA_QUERY = '(max-width: 767px)';
const TABLET_MEDIA_QUERY = '(min-width: 768px) and (max-width: 1023px)';

export function readSystemThemeMode(): ResolvedThemeMode {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return 'light';
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function resolveThemeMode(
  preference: 'light' | 'dark' | 'system',
  systemMode: ResolvedThemeMode,
): ResolvedThemeMode {
  return preference === 'system' ? systemMode : preference;
}

export function readDeviceScreenCategory(): DeviceScreenCategory {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return 'desktop';
  }
  if (window.matchMedia(MOBILE_MEDIA_QUERY).matches) return 'mobile';
  if (window.matchMedia(TABLET_MEDIA_QUERY).matches) return 'tablet';
  return 'desktop';
}

export function getDeviceIconMeta(category: DeviceScreenCategory): {
  category: DeviceScreenCategory;
  icon: LucideIcon;
  label: string;
} {
  if (category === 'mobile') {
    return { category, icon: Smartphone, label: 'Điện thoại' };
  }
  if (category === 'tablet') {
    return { category, icon: Tablet, label: 'Máy tính bảng' };
  }
  return { category, icon: Monitor, label: 'Máy tính' };
}

/**
 * Tracks screen width breakpoints (<768px Mobile, 768-1023px Tablet, >=1024px Desktop)
 * so "Theo thiết bị" displays the matching device icon consistently across POS & Guest QR.
 */
export function useDeviceThemeIcon(): {
  category: DeviceScreenCategory;
  icon: LucideIcon;
  label: string;
} {
  const [category, setCategory] = React.useState<DeviceScreenCategory>(() =>
    readDeviceScreenCategory(),
  );

  React.useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mobileQuery = window.matchMedia(MOBILE_MEDIA_QUERY);
    const tabletQuery = window.matchMedia(TABLET_MEDIA_QUERY);
    const update = () => setCategory(readDeviceScreenCategory());
    update();

    const cleanups: Array<() => void> = [];
    for (const mq of [mobileQuery, tabletQuery]) {
      if (typeof mq.addEventListener === 'function') {
        mq.addEventListener('change', update);
        cleanups.push(() => {
          if (typeof mq.removeEventListener === 'function') mq.removeEventListener('change', update);
        });
      } else if (typeof mq.addListener === 'function') {
        mq.addListener(update);
        cleanups.push(() => {
          if (typeof mq.removeListener === 'function') mq.removeListener(update);
        });
      }
    }
    return () => {
      for (const cleanup of cleanups) cleanup();
    };
  }, []);

  return React.useMemo(() => getDeviceIconMeta(category), [category]);
}

/**
 * Tracks the OS/device `prefers-color-scheme: dark` setting in real time so themes set to
 * `'system'` automatically switch whenever the device toggles Light/Dark mode.
 */
export function useSystemTheme(): ResolvedThemeMode {
  const [systemMode, setSystemMode] = React.useState<ResolvedThemeMode>(() => readSystemThemeMode());

  React.useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const handleChange = () => {
      setSystemMode(media.matches ? 'dark' : 'light');
    };
    handleChange();
    if (typeof media.addEventListener === 'function') {
      media.addEventListener('change', handleChange);
      return () => {
        if (typeof media.removeEventListener === 'function') {
          media.removeEventListener('change', handleChange);
        }
      };
    }
    if (typeof media.addListener === 'function') {
      media.addListener(handleChange);
      return () => {
        if (typeof media.removeListener === 'function') {
          media.removeListener(handleChange);
        }
      };
    }
    return undefined;
  }, []);

  return systemMode;
}
