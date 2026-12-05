import {
  DEFAULT_STORE_SETTINGS,
  THEME_PRESETS,
  UserPermissionsSchema,
  type PublicStoreSettingsResponse,
} from '@fnb/shared';
import { QueryClient } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ThemeSwitcherPopover } from '@/components/theme';
import { StoreSettingsContext } from '@/hooks/use-store-settings';
import { apiClient } from '@/lib/api-client';
import { clearBrowserSession } from '@/lib/clear-browser-session';
import { resetAccountPreferencesQueueForTesting } from '@/lib/persist-account-preferences';
import { ThemeProvider } from '@/providers/theme-provider';
import { useAuthStore } from '@/stores/auth.store';
import { UI_PREFERENCES_STORAGE_KEY, useUiPreferencesStore } from '@/stores/ui-preferences.store';

function makeStoreSettings(overrides?: Partial<PublicStoreSettingsResponse>): PublicStoreSettingsResponse {
  return {
    ...DEFAULT_STORE_SETTINGS,
    updatedAt: null,
    assets: { logo: null, favicon: null, qrLogo: null },
    qrMessages: {},
    ...overrides,
  };
}

function mockMatchMedia(
  initialDark: boolean,
  initialDevice: 'mobile' | 'tablet' | 'desktop' = 'desktop',
) {
  let dark = initialDark;
  let device = initialDevice;
  const listenersByQuery = new Map<string, Set<(event: MediaQueryListEvent) => void>>();

  const evaluateQuery = (query: string): boolean => {
    if (query.includes('prefers-color-scheme: dark')) return dark;
    if (query.includes('767px')) return device === 'mobile';
    if (query.includes('768px') && query.includes('1023px')) return device === 'tablet';
    return false;
  };

  vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => {
    let listeners = listenersByQuery.get(query);
    if (!listeners) {
      listeners = new Set();
      listenersByQuery.set(query, listeners);
    }
    return {
      get matches() {
        return evaluateQuery(query);
      },
      media: query,
      onchange: null,
      addEventListener: (_event: string, listener: (event: MediaQueryListEvent) => void) => {
        listeners.add(listener);
      },
      removeEventListener: (_event: string, listener: (event: MediaQueryListEvent) => void) => {
        listeners.delete(listener);
      },
      addListener: (listener: (event: MediaQueryListEvent) => void) => {
        listeners.add(listener);
      },
      removeListener: (listener: (event: MediaQueryListEvent) => void) => {
        listeners.delete(listener);
      },
      dispatchEvent: () => true,
    } as unknown as MediaQueryList;
  });

  const emitAll = () => {
    for (const [query, listeners] of listenersByQuery.entries()) {
      const evt = { matches: evaluateQuery(query), media: query } as MediaQueryListEvent;
      for (const listener of listeners) listener(evt);
    }
  };

  return {
    setDark(nextDark: boolean) {
      dark = nextDark;
      emitAll();
    },
    setDevice(nextDevice: 'mobile' | 'tablet' | 'desktop') {
      device = nextDevice;
      emitAll();
    },
  };
}

describe('ThemeSwitcherPopover & OS system theme auto-switching', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    resetAccountPreferencesQueueForTesting();
    localStorage.clear();
    document.documentElement.classList.remove('light', 'dark');
    useAuthStore.getState().clearAuth();
    useUiPreferencesStore.setState({
      theme: 'system',
      hasExplicitTheme: false,
      themeCustomization: null,
      userBackgroundPatternEnabled: undefined,
      accountSyncPending: false,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('auto-switches between light and dark when OS prefers-color-scheme changes in system mode', () => {
    const media = mockMatchMedia(false);
    render(
      <StoreSettingsContext.Provider value={{ settings: makeStoreSettings({ defaultTheme: 'system' }) }}>
        <ThemeProvider>
          <ThemeSwitcherPopover />
        </ThemeProvider>
      </StoreSettingsContext.Provider>,
    );

    expect(document.documentElement.classList.contains('light')).toBe(true);

    act(() => {
      media.setDark(true);
    });
    expect(document.documentElement.classList.contains('dark')).toBe(true);

    act(() => {
      media.setDark(false);
    });
    expect(document.documentElement.classList.contains('light')).toBe(true);
  });

  it('allows any staff member without admin permission to customize mode, preset, custom color, reset, and preserves preferences on logout', async () => {
    mockMatchMedia(false);
    const patchSpy = vi.spyOn(apiClient, 'patch').mockResolvedValue({} as never);
    useAuthStore.getState().setAuth({
      accessToken: 'cashier-token',
      user: {
        id: 8,
        employeeId: 8,
        username: 'cashier01',
        fullName: 'Thu Ngân',
        isSuperAdmin: false,
        permissions: UserPermissionsSchema.parse({ pos: { view: true } }),
      },
    });

    const settings = makeStoreSettings({ defaultTheme: 'light' });
    render(
      <StoreSettingsContext.Provider value={{ settings }}>
        <ThemeProvider>
          <ThemeSwitcherPopover />
        </ThemeProvider>
      </StoreSettingsContext.Provider>,
    );

    fireEvent.click(screen.getByTestId('theme-switcher-trigger'));

    // Switch mode to Dark
    fireEvent.click(screen.getByTestId('personal-theme-mode-dark'));
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(useUiPreferencesStore.getState().theme).toBe('dark');
    expect(useUiPreferencesStore.getState().hasExplicitTheme).toBe(true);

    // Pick a curated preset (Matcha)
    const matcha = THEME_PRESETS.find((p) => p.id === 'matcha')!;
    fireEvent.click(screen.getByTestId('personal-theme-preset-matcha'));
    expect(useUiPreferencesStore.getState().themeCustomization?.brandColor).toBe(matcha.brandColor);
    expect(document.documentElement.style.getPropertyValue('--primary')).toContain('163.');

    // Toggle custom color editor & set custom hex
    fireEvent.click(screen.getByTestId('toggle-custom-colors-btn'));
    fireEvent.change(screen.getByTestId('input-personal-brand-hex'), {
      target: { value: '#1D5FD6' },
    });
    expect(useUiPreferencesStore.getState().themeCustomization?.brandColor).toBe('#1D5FD6');

    await waitFor(() => {
      expect(patchSpy).toHaveBeenCalledWith(
        '/api/v1/profile/ui-prefs',
        expect.objectContaining({
          theme: 'dark',
          themeFollowStore: false,
          themeCustomization: expect.objectContaining({ brandColor: '#1D5FD6' }),
        }),
      );
    });

    // Invariant 9: Logout clears auth but preserves personal theme preferences
    const qc = new QueryClient();
    clearBrowserSession(qc);
    expect(useAuthStore.getState().accessToken).toBeNull();
    expect(useUiPreferencesStore.getState().theme).toBe('dark');
    expect(useUiPreferencesStore.getState().themeCustomization?.brandColor).toBe('#1D5FD6');
    expect(localStorage.getItem(UI_PREFERENCES_STORAGE_KEY)).toContain('#1D5FD6');

    // Reset back to store defaults
    fireEvent.click(screen.getByTestId('theme-reset-to-store-btn'));
    expect(useUiPreferencesStore.getState().hasExplicitTheme).toBe(false);
    expect(useUiPreferencesStore.getState().themeCustomization).toBeNull();
    expect(document.documentElement.classList.contains('light')).toBe(true);
  });

  it('switches the "Theo thiết bị" icon dynamically across mobile, tablet, and desktop breakpoints and supports per-user wallpaper toggles', async () => {
    const media = mockMatchMedia(false, 'mobile');
    const patchSpy = vi.spyOn(apiClient, 'patch').mockResolvedValue({} as never);
    useAuthStore.getState().setAuth({
      accessToken: 'cashier-token',
      user: {
        id: 8,
        employeeId: 8,
        username: 'cashier01',
        fullName: 'Thu Ngân',
        isSuperAdmin: false,
        permissions: UserPermissionsSchema.parse({ pos: { view: true } }),
      },
    });

    render(
      <StoreSettingsContext.Provider value={{ settings: makeStoreSettings({ defaultTheme: 'system' }) }}>
        <ThemeProvider>
          <ThemeSwitcherPopover />
        </ThemeProvider>
      </StoreSettingsContext.Provider>,
    );

    const trigger = screen.getByTestId('theme-switcher-trigger');
    expect(trigger.querySelector('svg.lucide-smartphone')).toBeTruthy();

    fireEvent.click(trigger);
    expect(
      screen.getByTestId('personal-theme-mode-system').querySelector('svg.lucide-smartphone'),
    ).toBeTruthy();

    act(() => {
      media.setDevice('tablet');
    });
    expect(trigger.querySelector('svg.lucide-tablet')).toBeTruthy();
    expect(
      screen.getByTestId('personal-theme-mode-system').querySelector('svg.lucide-tablet'),
    ).toBeTruthy();

    act(() => {
      media.setDevice('desktop');
    });
    expect(trigger.querySelector('svg.lucide-monitor')).toBeTruthy();
    expect(
      screen.getByTestId('personal-theme-mode-system').querySelector('svg.lucide-monitor'),
    ).toBeTruthy();

    // Toggle per-account food wallpaper off, then restore via store default reset
    const wallpaperSwitch = screen.getByTestId('personal-wallpaper-toggle');
    expect(wallpaperSwitch).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(wallpaperSwitch);
    expect(wallpaperSwitch).toHaveAttribute('aria-checked', 'false');
    expect(useUiPreferencesStore.getState().userBackgroundPatternEnabled).toBe(false);

    await waitFor(() => {
      expect(patchSpy).toHaveBeenCalledWith(
        '/api/v1/profile/ui-prefs',
        expect.objectContaining({ backgroundPatternEnabled: false }),
      );
    });

    fireEvent.click(screen.getByTestId('personal-wallpaper-follow-store-btn'));
    expect(useUiPreferencesStore.getState().userBackgroundPatternEnabled).toBeUndefined();
    await waitFor(() => {
      expect(patchSpy).toHaveBeenCalledWith(
        '/api/v1/profile/ui-prefs',
        expect.objectContaining({ backgroundPatternEnabled: null }),
      );
    });
  });
});
