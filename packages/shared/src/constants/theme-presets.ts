import type { ColorOverride } from '../schemas/store-settings.schema';

export const DEFAULT_BRAND_COLOR = '#C86428';
export const LEGACY_DEFAULT_BRAND_COLOR = '#E11D48';

export interface ThemePresetPalette {
  brandColor: string;
  primaryTextColor: ColorOverride;
  accentTextColor: ColorOverride;
  priceColor: ColorOverride;
}

export interface ThemePreset extends ThemePresetPalette {
  id: string;
  name: string;
  description: string;
}

export const THEME_PRESETS: readonly ThemePreset[] = [
  {
    id: 'terracotta',
    name: 'Cam Đất Quán (Mặc định)',
    description: 'Tông cam đất ấm áp đồng bộ không gian quán mì cay',
    brandColor: DEFAULT_BRAND_COLOR,
    primaryTextColor: { light: null, dark: null },
    accentTextColor: { light: null, dark: null },
    priceColor: { light: '#0F766E', dark: '#2DD4BF' },
  },
  {
    id: 'spicy-chili',
    name: 'Ớt Cay Đỏ',
    description: 'Đỏ ớt đặc trưng vị cay nồng, nổi bật món ăn',
    brandColor: '#C82333',
    primaryTextColor: { light: null, dark: null },
    accentTextColor: { light: '#A51B28', dark: '#FB7185' },
    priceColor: { light: '#9A4212', dark: '#FBBF24' },
  },
  {
    id: 'milk-tea',
    name: 'Trà Sữa Caramel',
    description: 'Nâu hổ phách dịu nhẹ gợi nhớ trà sữa & đồ ăn vặt',
    brandColor: '#A66321',
    primaryTextColor: { light: null, dark: null },
    accentTextColor: { light: '#824A14', dark: '#E6A965' },
    priceColor: { light: '#0F766E', dark: '#2DD4BF' },
  },
  {
    id: 'matcha',
    name: 'Matcha Xanh Ngọc',
    description: 'Xanh trà dịu mắt, cân bằng độ tương phản cao',
    brandColor: '#157A5E',
    primaryTextColor: { light: null, dark: null },
    accentTextColor: { light: '#0F5E48', dark: '#34D399' },
    priceColor: { light: '#9A4212', dark: '#FB923C' },
  },
  {
    id: 'cobalt',
    name: 'Biển Đêm Cobalt',
    description: 'Xanh dương chuyên nghiệp, rõ nét ở môi trường sáng mạnh',
    brandColor: '#1D5FD6',
    primaryTextColor: { light: null, dark: null },
    accentTextColor: { light: '#184EB0', dark: '#60A5FA' },
    priceColor: { light: '#0F766E', dark: '#2DD4BF' },
  },
  {
    id: 'taro',
    name: 'Tím Khoai Môn',
    description: 'Tím khoai môn hiện đại, chữ nhấn êm mắt trên nền kem',
    brandColor: '#6D3CC9',
    primaryTextColor: { light: null, dark: null },
    accentTextColor: { light: '#582BA8', dark: '#A78BFA' },
    priceColor: { light: '#9A4212', dark: '#FBBF24' },
  },
  {
    id: 'charcoal',
    name: 'Than Tối Giản',
    description: 'Trung tính tối giản, tập trung tối đa vào dữ liệu đơn hàng',
    brandColor: '#3D3732',
    primaryTextColor: { light: null, dark: null },
    accentTextColor: { light: '#3D3732', dark: '#D6CFC7' },
    priceColor: { light: '#9A4212', dark: '#F29D63' },
  },
] as const;

function normalizeHexOrNull(hex: string | null | undefined): string | null {
  if (!hex) return null;
  const trimmed = hex.trim().toUpperCase();
  return /^#[0-9A-F]{6}$/.test(trimmed) ? trimmed : null;
}

function sameColorOverride(a: ColorOverride, b: ColorOverride): boolean {
  return (
    normalizeHexOrNull(a.light) === normalizeHexOrNull(b.light) &&
    normalizeHexOrNull(a.dark) === normalizeHexOrNull(b.dark)
  );
}

export function findMatchingThemePreset(palette: ThemePresetPalette): ThemePreset | null {
  const brandHex = normalizeHexOrNull(palette.brandColor);
  if (!brandHex) return null;

  return (
    THEME_PRESETS.find(
      (preset) =>
        preset.brandColor === brandHex &&
        sameColorOverride(preset.primaryTextColor, palette.primaryTextColor) &&
        sameColorOverride(preset.accentTextColor, palette.accentTextColor) &&
        sameColorOverride(preset.priceColor, palette.priceColor),
    ) ?? null
  );
}

export function getThemePresetById(id: string | null | undefined): ThemePreset | null {
  if (!id) return null;
  return THEME_PRESETS.find((preset) => preset.id === id) ?? null;
}
