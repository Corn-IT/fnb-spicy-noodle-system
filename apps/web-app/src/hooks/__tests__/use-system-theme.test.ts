import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useDeviceThemeIcon, useSystemTheme } from '@/hooks/use-system-theme';

describe('useSystemTheme & useDeviceThemeIcon legacy matchMedia guards', () => {
  const originalMatchMedia = window.matchMedia;

  afterEach(() => {
    Object.defineProperty(window, 'matchMedia', { configurable: true, writable: true, value: originalMatchMedia });
  });

  it('does not crash when window.matchMedia is undefined', () => {
    Object.defineProperty(window, 'matchMedia', { configurable: true, writable: true, value: undefined });

    const themeHook = renderHook(() => useSystemTheme());
    expect(themeHook.result.current).toBe('light');

    const iconHook = renderHook(() => useDeviceThemeIcon());
    expect(iconHook.result.current.category).toBe('desktop');
  });

  it('does not crash when MediaQueryList lacks both addEventListener and addListener', () => {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: vi.fn().mockReturnValue({
        matches: true,
        media: '(prefers-color-scheme: dark)',
      }),
    });

    const themeHook = renderHook(() => useSystemTheme());
    expect(themeHook.result.current).toBe('dark');
    expect(() => themeHook.unmount()).not.toThrow();

    const iconHook = renderHook(() => useDeviceThemeIcon());
    expect(iconHook.result.current.category).toBe('mobile');
    expect(() => iconHook.unmount()).not.toThrow();
  });
});
