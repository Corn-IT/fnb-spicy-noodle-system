import {
  type ColorOverride,
  type ThemePreset,
  type UserThemeCustomization,
} from '@fnb/shared';
import { Moon, Palette, RotateCcw, SlidersHorizontal, Sun } from 'lucide-react';
import * as React from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useStoreSettings } from '@/hooks/use-store-settings';
import { resolveThemeMode, useDeviceThemeIcon, useSystemTheme } from '@/hooks/use-system-theme';
import { persistAccountPreferences } from '@/lib/persist-account-preferences';
import { useAuthStore } from '@/stores/auth.store';
import { type ThemePreference, useUiPreferencesStore } from '@/stores/ui-preferences.store';
import { cn } from '@/utils/cn';
import { buildStoreThemeVariables } from '@/utils/store-theme';
import { ThemePresetGrid } from './theme-preset-grid';

const HEX_RE = /^#[0-9a-fA-F]{6}$/;

interface ThemeCustomizerPanelProps {
  compact?: boolean;
  showSaveStatus?: boolean;
}

const MODE_OPTIONS: ReadonlyArray<{
  value: ThemePreference;
  label: string;
}> = [
  { value: 'light', label: 'Sáng' },
  { value: 'dark', label: 'Tối' },
  { value: 'system', label: 'Theo thiết bị' },
];

export function ThemeCustomizerPanel({
  compact = false,
  showSaveStatus = true,
}: ThemeCustomizerPanelProps) {
  const { settings } = useStoreSettings();
  const systemMode = useSystemTheme();
  const { icon: DeviceIcon } = useDeviceThemeIcon();
  const isAuthenticated = useAuthStore((state) => Boolean(state.accessToken));

  const userTheme = useUiPreferencesStore((state) => state.theme);
  const hasExplicitTheme = useUiPreferencesStore((state) => state.hasExplicitTheme);
  const themeCustomization = useUiPreferencesStore((state) => state.themeCustomization);
  const userBackgroundPatternEnabled = useUiPreferencesStore(
    (state) => state.userBackgroundPatternEnabled,
  );
  const setTheme = useUiPreferencesStore((state) => state.setTheme);
  const setThemeCustomization = useUiPreferencesStore((state) => state.setThemeCustomization);
  const setUserBackgroundPatternEnabled = useUiPreferencesStore(
    (state) => state.setUserBackgroundPatternEnabled,
  );
  const resetThemeToStoreDefault = useUiPreferencesStore(
    (state) => state.resetThemeToStoreDefault,
  );

  const [showCustomColors, setShowCustomColors] = React.useState(false);
  const [brandHexInput, setBrandHexInput] = React.useState('');
  const [saveNotice, setSaveNotice] = React.useState<string | null>(null);

  const activePreference: ThemePreference = hasExplicitTheme ? userTheme : settings.defaultTheme;
  const resolvedMode = resolveThemeMode(activePreference, systemMode);

  const effectiveBrandColor = themeCustomization?.brandColor || settings.brandColor;
  const effectivePrimaryTextColor =
    themeCustomization?.primaryTextColor ?? settings.primaryTextColor;
  const effectiveAccentTextColor =
    themeCustomization?.accentTextColor ?? settings.accentTextColor;
  const effectivePriceColor = themeCustomization?.priceColor ?? settings.priceColor;

  React.useEffect(() => {
    setBrandHexInput(effectiveBrandColor.toUpperCase());
  }, [effectiveBrandColor]);

  const previewVars = React.useMemo(
    () =>
      buildStoreThemeVariables(
        HEX_RE.test(effectiveBrandColor) ? effectiveBrandColor : settings.brandColor,
        effectiveAccentTextColor,
        effectivePriceColor,
        effectivePrimaryTextColor,
      ),
    [
      effectiveBrandColor,
      effectiveAccentTextColor,
      effectivePriceColor,
      effectivePrimaryTextColor,
      settings.brandColor,
    ],
  );
  const currentVars = resolvedMode === 'dark' ? previewVars.dark : previewVars.light;

  const syncServer = React.useCallback(
    async (payload: Parameters<typeof persistAccountPreferences>[0]) => {
      if (!isAuthenticated) return;
      if (showSaveStatus) setSaveNotice('Đang lưu…');
      const ok = await persistAccountPreferences(payload);
      if (showSaveStatus) {
        setSaveNotice(ok ? 'Đã lưu cho tài khoản của bạn' : 'Đã áp dụng trên thiết bị này');
      }
    },
    [isAuthenticated, showSaveStatus],
  );

  const handleSelectMode = (mode: ThemePreference) => {
    setTheme(mode);
    void syncServer({ theme: mode, themeFollowStore: false });
  };

  const handleSelectPreset = (preset: ThemePreset) => {
    const nextCustomization: UserThemeCustomization = {
      presetId: preset.id,
      brandColor: preset.brandColor,
      primaryTextColor: preset.primaryTextColor,
      accentTextColor: preset.accentTextColor,
      priceColor: preset.priceColor,
    };
    setThemeCustomization(nextCustomization);
    void syncServer({ themeCustomization: nextCustomization });
  };

  const updateCustomColors = (patch: Partial<UserThemeCustomization>) => {
    const next: UserThemeCustomization = {
      presetId: null,
      brandColor: themeCustomization?.brandColor ?? settings.brandColor,
      primaryTextColor: themeCustomization?.primaryTextColor ?? settings.primaryTextColor,
      accentTextColor: themeCustomization?.accentTextColor ?? settings.accentTextColor,
      priceColor: themeCustomization?.priceColor ?? settings.priceColor,
      ...patch,
    };
    setThemeCustomization(next);
    void syncServer({ themeCustomization: next });
  };

  const handleResetToStoreDefault = () => {
    resetThemeToStoreDefault();
    setShowCustomColors(false);
    void syncServer({
      theme: 'system',
      themeFollowStore: true,
      themeCustomization: null,
      backgroundPatternEnabled: null,
    });
  };

  const effectiveWallpaperEnabled =
    userBackgroundPatternEnabled ?? settings.qr.backgroundPatternEnabled;
  const isCustomized =
    hasExplicitTheme || themeCustomization !== null || userBackgroundPatternEnabled !== undefined;
  const safeBrandPicker = HEX_RE.test(effectiveBrandColor)
    ? effectiveBrandColor.toUpperCase()
    : '#C86428';
  const safeAccentPicker = HEX_RE.test(effectiveAccentTextColor.light ?? '')
    ? effectiveAccentTextColor.light!.toUpperCase()
    : safeBrandPicker;
  const safePricePicker = HEX_RE.test(effectivePriceColor.light ?? '')
    ? effectivePriceColor.light!.toUpperCase()
    : '#0F766E';
  const hasPrimaryTextOverride =
    effectivePrimaryTextColor.light !== null || effectivePrimaryTextColor.dark !== null;

  return (
    <div className="space-y-3.5" data-testid="theme-customizer-panel">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-foreground">Giao diện cá nhân</p>
          <p className="text-[11px] text-muted-foreground">
            {hasExplicitTheme
              ? activePreference === 'system'
                ? `Đang theo thiết bị (hiện tại: ${systemMode === 'dark' ? 'Tối' : 'Sáng'})`
                : `Đang khoá chế độ ${activePreference === 'dark' ? 'Tối' : 'Sáng'}`
              : `Đang theo mặc định quán (${
                  settings.defaultTheme === 'system'
                    ? `Theo thiết bị · ${systemMode === 'dark' ? 'Tối' : 'Sáng'}`
                    : settings.defaultTheme === 'dark'
                      ? 'Tối'
                      : 'Sáng'
                })`}
          </p>
        </div>
        {isCustomized ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-testid="theme-reset-to-store-btn"
            onClick={handleResetToStoreDefault}
            className="h-7 shrink-0 gap-1 px-2 text-[11px] text-muted-foreground hover:text-foreground"
          >
            <RotateCcw className="h-3 w-3" />
            <span>Mặc định quán</span>
          </Button>
        ) : null}
      </div>

      {/* 3-mode selector: Light / Dark / System */}
      <div
        className="flex flex-wrap gap-1.5 rounded-xl border bg-muted/40 p-1 min-[340px]:grid min-[340px]:grid-cols-[1fr_1fr_1.35fr]"
        role="group"
        aria-label="Chọn chế độ Sáng hoặc Tối"
      >
        {MODE_OPTIONS.map((option) => {
          const Icon =
            option.value === 'light' ? Sun : option.value === 'dark' ? Moon : DeviceIcon;
          const isSelected = activePreference === option.value;
          return (
            <button
              key={option.value}
              type="button"
              data-testid={`personal-theme-mode-${option.value}`}
              aria-pressed={isSelected}
              onClick={() => handleSelectMode(option.value)}
              className={cn(
                'inline-flex min-h-9 flex-1 items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-semibold transition-all whitespace-nowrap',
                isSelected
                  ? 'bg-primary text-primary-foreground shadow-xs'
                  : 'text-muted-foreground hover:bg-background/70 hover:text-foreground',
              )}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" />
              <span>{option.label}</span>
            </button>
          );
        })}
      </div>

      {/* Per-account wallpaper toggle */}
      <div className="flex items-center justify-between gap-3 rounded-xl border bg-muted/25 px-3 py-2">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-foreground">Hoạ tiết nền món ăn</p>
          <p className="text-[11px] text-muted-foreground">
            {userBackgroundPatternEnabled === undefined
              ? `Theo quán (${settings.qr.backgroundPatternEnabled ? 'Đang bật' : 'Đang tắt'})`
              : userBackgroundPatternEnabled
                ? 'Đang bật cho tài khoản này'
                : 'Đã tắt cho tài khoản này'}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {userBackgroundPatternEnabled !== undefined ? (
            <button
              type="button"
              data-testid="personal-wallpaper-follow-store-btn"
              onClick={() => {
                setUserBackgroundPatternEnabled(undefined);
                void syncServer({ backgroundPatternEnabled: null });
              }}
              className="rounded-md px-1.5 py-1 text-[11px] font-medium text-muted-foreground hover:bg-background hover:text-foreground"
            >
              Theo quán
            </button>
          ) : null}
          <button
            type="button"
            role="switch"
            aria-checked={effectiveWallpaperEnabled}
            data-testid="personal-wallpaper-toggle"
            onClick={() => {
              const next = !effectiveWallpaperEnabled;
              setUserBackgroundPatternEnabled(next);
              void syncServer({ backgroundPatternEnabled: next });
            }}
            className={cn(
              'relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              effectiveWallpaperEnabled ? 'bg-primary' : 'bg-muted-foreground/30',
            )}
          >
            <span className="sr-only">Bật tắt hoạ tiết nền món ăn</span>
            <span
              className={cn(
                'pointer-events-none block h-5 w-5 rounded-full bg-white shadow-sm transition-transform',
                effectiveWallpaperEnabled ? 'translate-x-5' : 'translate-x-0',
              )}
            />
          </button>
        </div>
      </div>

      {/* Curated preset themes */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
            <Palette className="h-3.5 w-3.5 text-accent-text" />
            <span>Chủ đề gợi ý</span>
          </span>
          <button
            type="button"
            data-testid="toggle-custom-colors-btn"
            onClick={() => setShowCustomColors((prev) => !prev)}
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-accent-text hover:underline"
          >
            <SlidersHorizontal className="h-3 w-3" />
            <span>{showCustomColors ? 'Ẩn tuỳ chỉnh màu' : 'Tự chọn màu'}</span>
          </button>
        </div>

        <ThemePresetGrid
          compact={compact}
          testIdPrefix="personal-theme-preset"
          value={{
            brandColor: effectiveBrandColor,
            primaryTextColor: effectivePrimaryTextColor,
            accentTextColor: effectiveAccentTextColor,
            priceColor: effectivePriceColor,
          }}
          onSelectPreset={handleSelectPreset}
        />
      </div>

      {showCustomColors ? (
        <div
          data-testid="personal-custom-colors-box"
          className="space-y-3 rounded-xl border bg-muted/25 p-3"
        >
          <div className="space-y-1.5">
            <label htmlFor="personal-brand-hex" className="block text-xs font-semibold">
              Màu chủ đạo
            </label>
            <div className="flex items-center gap-2">
              <input
                type="color"
                aria-label="Chọn màu chủ đạo cá nhân"
                value={safeBrandPicker}
                onChange={(e) => {
                  const hex = e.target.value.toUpperCase();
                  setBrandHexInput(hex);
                  updateCustomColors({ brandColor: hex });
                }}
                className="h-9 w-11 shrink-0 cursor-pointer rounded-md border bg-background p-0.5"
              />
              <Input
                id="personal-brand-hex"
                data-testid="input-personal-brand-hex"
                value={brandHexInput}
                onChange={(e) => {
                  const next = e.target.value.toUpperCase();
                  setBrandHexInput(next);
                  if (HEX_RE.test(next)) {
                    updateCustomColors({ brandColor: next });
                  }
                }}
                placeholder="#C86428"
                className="h-9 w-28 font-mono text-xs uppercase"
              />
              <span
                className="ml-auto inline-flex items-center rounded-md px-2.5 py-1 text-xs font-bold shadow-2xs"
                style={{
                  backgroundColor: `hsl(${currentVars.primary})`,
                  color: `hsl(${currentVars.primaryForeground})`,
                }}
              >
                Gửi Bếp
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div className="space-y-1">
              <div className="flex items-center justify-between text-xs font-semibold">
                <span>Màu chữ nhấn</span>
                {themeCustomization?.accentTextColor?.light ? (
                  <button
                    type="button"
                    onClick={() => updateCustomColors({ accentTextColor: { light: null, dark: null } })}
                    className="text-[11px] font-medium text-muted-foreground hover:text-foreground"
                  >
                    Tự động
                  </button>
                ) : null}
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  aria-label="Chọn màu chữ nhấn cá nhân"
                  value={safeAccentPicker}
                  onChange={(e) => {
                    const hex = e.target.value.toUpperCase();
                    updateCustomColors({
                      accentTextColor: { light: hex, dark: null },
                    });
                  }}
                  className="h-8 w-10 shrink-0 cursor-pointer rounded-md border bg-background p-0.5"
                />
                <span
                  className="text-xs font-semibold"
                  style={{ color: `hsl(${currentVars.accentText})` }}
                >
                  Chi tiết đơn
                </span>
              </div>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between text-xs font-semibold">
                <span>Màu đơn giá</span>
                {themeCustomization?.priceColor?.light ? (
                  <button
                    type="button"
                    onClick={() => updateCustomColors({ priceColor: { light: null, dark: null } })}
                    className="text-[11px] font-medium text-muted-foreground hover:text-foreground"
                  >
                    Tự động
                  </button>
                ) : null}
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  aria-label="Chọn màu đơn giá cá nhân"
                  value={safePricePicker}
                  onChange={(e) => {
                    const hex = e.target.value.toUpperCase();
                    updateCustomColors({
                      priceColor: { light: hex, dark: null },
                    });
                  }}
                  className="h-8 w-10 shrink-0 cursor-pointer rounded-md border bg-background p-0.5"
                />
                <span
                  className="text-xs font-extrabold tabular-nums"
                  style={{ color: `hsl(${currentVars.price})` }}
                >
                  65.000 ₫
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2">
            <span className="text-[11px] font-semibold text-muted-foreground">
              Chữ trên nút chính:
            </span>
            <div className="flex flex-wrap items-center gap-1">
              {(
                [
                  { label: 'Tự động', value: { light: null, dark: null } },
                  { label: 'Trắng', value: { light: '#FFFFFF', dark: '#FFFFFF' } },
                  { label: 'Than đậm', value: { light: '#0F172A', dark: '#0F172A' } },
                ] satisfies Array<{ label: string; value: ColorOverride }>
              ).map((opt) => {
                const selected =
                  opt.value.light === null
                    ? !hasPrimaryTextOverride
                    : effectivePrimaryTextColor.light?.toUpperCase() === opt.value.light;
                return (
                  <button
                    key={opt.label}
                    type="button"
                    onClick={() => updateCustomColors({ primaryTextColor: opt.value })}
                    className={cn(
                      'rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors',
                      selected
                        ? 'border-primary bg-primary/15 text-accent-text'
                        : 'bg-background text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      ) : null}

      {showSaveStatus && saveNotice ? (
        <p role="status" className="text-[11px] text-muted-foreground">
          {saveNotice}
        </p>
      ) : null}
    </div>
  );
}
