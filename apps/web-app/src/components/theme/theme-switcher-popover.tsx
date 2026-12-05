import { Moon, Sun } from 'lucide-react';
import * as React from 'react';

import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useStoreSettings } from '@/hooks/use-store-settings';
import { resolveThemeMode, useDeviceThemeIcon, useSystemTheme } from '@/hooks/use-system-theme';
import { useUiPreferencesStore } from '@/stores/ui-preferences.store';
import { cn } from '@/utils/cn';
import { ThemeCustomizerPanel } from './theme-customizer-panel';

interface ThemeSwitcherPopoverProps {
  variant?: 'navbar' | 'touch' | 'hub' | 'login';
  className?: string;
  align?: 'start' | 'center' | 'end';
  testId?: string;
}

export function ThemeSwitcherPopover({
  variant = 'navbar',
  className,
  align = 'end',
  testId = 'theme-switcher-trigger',
}: ThemeSwitcherPopoverProps) {
  const [open, setOpen] = React.useState(false);
  const { settings } = useStoreSettings();
  const systemMode = useSystemTheme();
  const { icon: DeviceIcon } = useDeviceThemeIcon();

  const userTheme = useUiPreferencesStore((state) => state.theme);
  const hasExplicitTheme = useUiPreferencesStore((state) => state.hasExplicitTheme);
  const themeCustomization = useUiPreferencesStore((state) => state.themeCustomization);

  const effectivePref = hasExplicitTheme ? userTheme : settings.defaultTheme;
  const resolvedMode = resolveThemeMode(effectivePref, systemMode);
  const effectiveColor = themeCustomization?.brandColor || settings.brandColor;

  const ActiveIcon =
    effectivePref === 'system' ? DeviceIcon : resolvedMode === 'dark' ? Moon : Sun;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        {variant === 'touch' ? (
          <Button
            type="button"
            variant="outline"
            size="icon"
            data-testid={testId}
            aria-label="Tuỳ chỉnh giao diện Sáng/Tối và màu sắc"
            title="Tuỳ chỉnh giao diện"
            className={cn('relative h-12 w-12 shrink-0', className)}
          >
            <ActiveIcon className="h-5 w-5" />
            <span
              aria-hidden="true"
              className="absolute bottom-1.5 right-1.5 h-2.5 w-2.5 rounded-full border border-background"
              style={{ backgroundColor: effectiveColor }}
            />
          </Button>
        ) : variant === 'hub' ? (
          <Button
            type="button"
            variant="ghost"
            data-testid={testId}
            aria-label="Tuỳ chỉnh giao diện Sáng/Tối và màu sắc"
            title="Tuỳ chỉnh giao diện"
            className={cn(
              'h-11 gap-2 rounded-xl border border-white/15 bg-white/10 px-3 text-sm font-bold text-white hover:bg-white/20 hover:text-white',
              className,
            )}
          >
            <ActiveIcon className="h-4 w-4 shrink-0" />
            <span
              aria-hidden="true"
              className="h-2.5 w-2.5 shrink-0 rounded-full border border-white/60"
              style={{ backgroundColor: effectiveColor }}
            />
            <span className="hidden min-[1100px]:inline">Giao diện</span>
          </Button>
        ) : (
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-testid={testId}
            aria-label="Tuỳ chỉnh giao diện Sáng/Tối và màu sắc"
            title="Tuỳ chỉnh giao diện"
            className={cn(
              'inline-flex items-center gap-1.5 min-h-10 min-w-10 lg:min-h-0 lg:min-w-0 px-2 sm:px-2.5',
              className,
            )}
          >
            <ActiveIcon className="h-4 w-4 shrink-0" />
            <span
              aria-hidden="true"
              className="h-2.5 w-2.5 shrink-0 rounded-full border border-black/15 dark:border-white/30"
              style={{ backgroundColor: effectiveColor }}
            />
            {variant === 'login' ? (
              <span className="text-xs font-semibold">Giao diện</span>
            ) : (
              <span className="sr-only">Giao diện</span>
            )}
          </Button>
        )}
      </PopoverTrigger>
      <PopoverContent
        align={align}
        className="w-[min(calc(100vw-1rem),430px)] max-h-[82dvh] overflow-y-auto p-3.5"
      >
        <ThemeCustomizerPanel compact />
      </PopoverContent>
    </Popover>
  );
}
