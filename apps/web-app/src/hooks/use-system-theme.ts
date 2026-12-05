import * as React from 'react';

export type ResolvedThemeMode = 'light' | 'dark';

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
      return () => media.removeEventListener('change', handleChange);
    }
    media.addListener(handleChange);
    return () => media.removeListener(handleChange);
  }, []);

  return systemMode;
}
