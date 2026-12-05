import {
  findMatchingThemePreset,
  THEME_PRESETS,
  type ThemePreset,
  type ThemePresetPalette,
} from '@fnb/shared';
import { Check } from 'lucide-react';

import { cn } from '@/utils/cn';
import { buildStoreThemeVariables } from '@/utils/store-theme';

interface ThemePresetGridProps {
  value: ThemePresetPalette;
  disabled?: boolean;
  compact?: boolean;
  testIdPrefix?: string;
  onSelectPreset: (preset: ThemePreset) => void;
}

export function ThemePresetGrid({
  value,
  disabled = false,
  compact = false,
  testIdPrefix = 'theme-preset',
  onSelectPreset,
}: ThemePresetGridProps) {
  const matched = findMatchingThemePreset(value);

  return (
    <div
      className={cn(
        'grid gap-2',
        compact ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3',
      )}
      data-testid={`${testIdPrefix}-grid`}
    >
      {THEME_PRESETS.map((preset) => {
        const isActive = matched?.id === preset.id;
        const previewVars = buildStoreThemeVariables(
          preset.brandColor,
          preset.accentTextColor,
          preset.priceColor,
          preset.primaryTextColor,
        );

        return (
          <button
            key={preset.id}
            type="button"
            disabled={disabled}
            data-testid={`${testIdPrefix}-${preset.id}`}
            aria-pressed={isActive}
            title={preset.description}
            onClick={() => onSelectPreset(preset)}
            className={cn(
              'group flex items-center gap-2.5 rounded-xl border px-3 py-2 text-left transition-all disabled:opacity-50',
              isActive
                ? 'border-primary bg-primary/10 ring-1 ring-primary/35 shadow-2xs'
                : 'border-border/80 bg-background/70 hover:border-primary/40 hover:bg-muted/50',
            )}
          >
            <span className="relative flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-black/10 shadow-2xs" style={{ backgroundColor: preset.brandColor }}>
              {isActive ? (
                <Check
                  className="h-3.5 w-3.5"
                  style={{ color: `hsl(${previewVars.light.primaryForeground})` }}
                />
              ) : null}
              <span
                className="absolute -bottom-1 -right-1 h-3 w-3 rounded-full border border-background"
                style={{ backgroundColor: `hsl(${previewVars.light.price})` }}
              />
            </span>
            <span className="min-w-0 flex-1">
              <span
                className={cn(
                  'block font-semibold text-foreground',
                  compact ? 'text-[11.5px] leading-snug' : 'truncate text-xs',
                )}
              >
                {preset.name}
              </span>
              {!compact ? (
                <span className="block truncate text-[11px] text-muted-foreground">
                  {preset.description}
                </span>
              ) : null}
            </span>
          </button>
        );
      })}
    </div>
  );
}
