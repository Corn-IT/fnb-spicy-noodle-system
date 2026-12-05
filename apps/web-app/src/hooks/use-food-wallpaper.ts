import { useStoreSettings } from '@/hooks/use-store-settings';
import { useUiPreferencesStore } from '@/stores/ui-preferences.store';

export function useFoodWallpaper() {
  const { settings } = useStoreSettings();
  const userOverride = useUiPreferencesStore((state) => state.userBackgroundPatternEnabled);
  const storeEnabled = settings.qr.backgroundPatternEnabled;
  return {
    enabled: userOverride ?? storeEnabled,
    storeEnabled,
    userOverride,
  };
}
