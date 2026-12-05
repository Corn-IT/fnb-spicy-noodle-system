import { describe, expect, it } from 'vitest';
import {
  DEFAULT_BRAND_COLOR,
  DEFAULT_STORE_SETTINGS,
  findMatchingThemePreset,
  getThemePresetById,
  LEGACY_DEFAULT_BRAND_COLOR,
  StoreSettingsSchema,
  THEME_PRESETS,
  UiPreferencesSchema,
  UpdateUiPreferencesSchema,
  UserThemeCustomizationSchema,
} from '../index';

describe('theme presets and default terracotta contracts', () => {
  it('uses #C86428 terracotta as the default brand color and system as default theme', () => {
    expect(DEFAULT_BRAND_COLOR).toBe('#C86428');
    expect(LEGACY_DEFAULT_BRAND_COLOR).toBe('#E11D48');
    expect(DEFAULT_STORE_SETTINGS.brandColor).toBe('#C86428');
    expect(DEFAULT_STORE_SETTINGS.defaultTheme).toBe('system');
    expect(DEFAULT_STORE_SETTINGS.qr.theme).toBe('system');
    expect(DEFAULT_STORE_SETTINGS.qr.backgroundPatternEnabled).toBe(true);
    expect(StoreSettingsSchema.safeParse(DEFAULT_STORE_SETTINGS).success).toBe(true);
  });

  it('defines 7 valid curated presets and resolves matching palettes accurately', () => {
    expect(THEME_PRESETS.length).toBe(7);
    expect(THEME_PRESETS[0]?.id).toBe('terracotta');
    expect(THEME_PRESETS[0]?.brandColor).toBe('#C86428');

    for (const preset of THEME_PRESETS) {
      expect(getThemePresetById(preset.id)).toEqual(preset);
      const parsed = StoreSettingsSchema.safeParse({
        ...DEFAULT_STORE_SETTINGS,
        brandColor: preset.brandColor,
        primaryTextColor: preset.primaryTextColor,
        accentTextColor: preset.accentTextColor,
        priceColor: preset.priceColor,
      });
      expect(parsed.success, preset.id).toBe(true);
      expect(
        findMatchingThemePreset({
          brandColor: preset.brandColor.toLowerCase(),
          primaryTextColor: preset.primaryTextColor,
          accentTextColor: preset.accentTextColor,
          priceColor: preset.priceColor,
        })?.id,
      ).toBe(preset.id);
    }

    expect(
      findMatchingThemePreset({
        brandColor: '#123456',
        primaryTextColor: { light: null, dark: null },
        accentTextColor: { light: null, dark: null },
        priceColor: { light: null, dark: null },
      }),
    ).toBeNull();
  });

  it('validates per-user themeFollowStore and themeCustomization preferences', () => {
    const custom = {
      presetId: 'matcha',
      brandColor: '#157A5E',
      primaryTextColor: { light: null, dark: null },
      accentTextColor: { light: '#0F5E48', dark: '#34D399' },
      priceColor: { light: '#9A4212', dark: '#FB923C' },
    };

    expect(UserThemeCustomizationSchema.safeParse(custom).success).toBe(true);
    expect(
      UserThemeCustomizationSchema.safeParse({ ...custom, brandColor: 'bad-hex' }).success,
    ).toBe(false);

    expect(
      UpdateUiPreferencesSchema.safeParse({
        theme: 'system',
        themeFollowStore: false,
        themeCustomization: custom,
        backgroundPatternEnabled: false,
      }).success,
    ).toBe(true);

    expect(
      UiPreferencesSchema.safeParse({
        theme: 'system',
        themeFollowStore: true,
        themeCustomization: null,
        backgroundPatternEnabled: null,
      }).success,
    ).toBe(true);
  });
});
