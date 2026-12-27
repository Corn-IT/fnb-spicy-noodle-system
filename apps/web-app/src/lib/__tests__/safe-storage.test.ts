import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  clearSafeStorageFallbackForTests,
  createSafeZustandStorage,
} from '@/lib/safe-storage';
import {
  THERMAL_PRINTER_CONFIG_STORAGE_KEY,
  useThermalPrinterConfigStore,
} from '@/components/print-slips/printer-config.store';
import {
  UI_PREFERENCES_STORAGE_KEY,
  useUiPreferencesStore,
} from '@/stores/ui-preferences.store';

describe('safe-storage & Zustand store resilience', () => {
  const originalLocalStorageDescriptor = Object.getOwnPropertyDescriptor(window, 'localStorage');

  afterEach(() => {
    vi.restoreAllMocks();
    clearSafeStorageFallbackForTests();
    if (originalLocalStorageDescriptor) {
      Object.defineProperty(window, 'localStorage', originalLocalStorageDescriptor);
    }
    window.localStorage.clear();
  });

  it('falls back to in-memory storage when window.localStorage getter throws SecurityError', () => {
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException('Blocked by privacy policy', 'SecurityError');
      },
    });

    const storage = createSafeZustandStorage<{ theme: string }>();
    expect(storage.getItem('k1')).toBeNull();
    expect(() => storage.setItem('k1', { state: { theme: 'dark' }, version: 0 })).not.toThrow();
    expect(storage.getItem('k1')).toEqual({ state: { theme: 'dark' }, version: 0 });
    expect(() => storage.removeItem('k1')).not.toThrow();
    expect(storage.getItem('k1')).toBeNull();
  });

  it('survives QuotaExceededError / SecurityError on Storage methods', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('Blocked', 'SecurityError');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError');
    });
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new DOMException('Blocked', 'SecurityError');
    });

    const storage = createSafeZustandStorage<{ count: number }>();
    expect(() => storage.setItem('k2', { state: { count: 3 }, version: 0 })).not.toThrow();
    expect(storage.getItem('k2')).toEqual({ state: { count: 3 }, version: 0 });
    expect(() => storage.removeItem('k2')).not.toThrow();
  });

  it('recovers cleanly when persisted store payloads contain corrupt JSON or invalid shapes', async () => {
    for (const badPayload of ['{broken-json', 'null', '[]', '{"state":"invalid"}']) {
      window.localStorage.setItem(UI_PREFERENCES_STORAGE_KEY, badPayload);
      await expect(useUiPreferencesStore.persist.rehydrate()).resolves.not.toThrow();
      expect(useUiPreferencesStore.getState().theme).toBeDefined();

      window.localStorage.setItem(THERMAL_PRINTER_CONFIG_STORAGE_KEY, badPayload);
      await expect(useThermalPrinterConfigStore.persist.rehydrate()).resolves.not.toThrow();
      expect(useThermalPrinterConfigStore.getState().config.driver).toBeDefined();
    }
  });
});
