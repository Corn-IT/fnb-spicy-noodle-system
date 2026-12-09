import * as React from 'react';
import { isGuestQrPath } from '@/hooks/use-display-scale';
import { useStoreSettings } from '@/hooks/use-store-settings';
import { resolveThemeMode, useSystemTheme } from '@/hooks/use-system-theme';
import { ThemeModeContext } from '@/lib/theme-mode-context';
import { useUiPreferencesStore } from '@/stores/ui-preferences.store';
import { syncDocumentThemeMode } from '@/utils/store-theme';

interface ThemeProviderProps {
  children: React.ReactNode;
}

export function ThemeProvider({ children }: ThemeProviderProps) {
  const { settings } = useStoreSettings();
  const userTheme = useUiPreferencesStore((state) => state.theme);
  const hasExplicitTheme = useUiPreferencesStore((state) => state.hasExplicitTheme);
  const themeCustomization = useUiPreferencesStore((state) => state.themeCustomization);
  const systemMode = useSystemTheme();

  const effectivePreference = hasExplicitTheme ? userTheme : settings.defaultTheme;
  const activeMode = resolveThemeMode(effectivePreference, systemMode);
  const effectiveBrandColor = themeCustomization?.brandColor || settings.brandColor;
  const effectivePrimaryTextColor =
    themeCustomization?.primaryTextColor ?? settings.primaryTextColor;
  const effectiveAccentTextColor =
    themeCustomization?.accentTextColor ?? settings.accentTextColor;
  const effectivePriceColor = themeCustomization?.priceColor ?? settings.priceColor;

  React.useEffect(() => {
    // Guest QR owns its document theme, including during shared branding refreshes.
    if (isGuestQrPath(window.location.pathname)) return;
    syncDocumentThemeMode(
      activeMode,
      effectiveBrandColor,
      effectiveAccentTextColor,
      effectivePriceColor,
      effectivePrimaryTextColor,
    );
  }, [
    activeMode,
    effectiveBrandColor,
    effectiveAccentTextColor,
    effectivePriceColor,
    effectivePrimaryTextColor,
  ]);

  return <ThemeModeContext.Provider value={activeMode}>{children}</ThemeModeContext.Provider>;
}
