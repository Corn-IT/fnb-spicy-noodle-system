import { DEFAULT_THERMAL_PRINTER_DEVICE_CONFIG } from '@fnb/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  buildThermalPrinterExportPayload,
  parseThermalPrinterImportJson,
  summarizePrinterConfigDiff,
  syncPrinterConfigFromStorage,
  THERMAL_PRINTER_CONFIG_STORAGE_KEY,
  useThermalPrinterConfigStore,
} from '../printer-config.store';

describe('printer device storage synchronization', () => {
  beforeEach(() => {
    localStorage.clear();
    useThermalPrinterConfigStore.getState().setDeviceLabel('');
    useThermalPrinterConfigStore.getState().setLocalBridgeToken('');
    useThermalPrinterConfigStore.getState().resetConfig();
  });
  it('adopts validated configuration saved by another tab and ignores malformed data', () => {
    const saved = JSON.stringify({ state: { config: { ...DEFAULT_THERMAL_PRINTER_DEVICE_CONFIG, driver: 'LAN_ESCPOS', lanHost: '192.168.1.123' } }, version: 0 });
    localStorage.setItem(THERMAL_PRINTER_CONFIG_STORAGE_KEY, saved);
    syncPrinterConfigFromStorage(new StorageEvent('storage', { key: THERMAL_PRINTER_CONFIG_STORAGE_KEY, newValue: saved }));
    expect(useThermalPrinterConfigStore.getState().config.driver).toBe('LAN_ESCPOS');
    expect(useThermalPrinterConfigStore.getState().config.lanHost).toBe('192.168.1.123');
    for (const invalid of ['{', JSON.stringify({ state: { config: { driver: 'UNKNOWN' } } })]) {
      localStorage.setItem(THERMAL_PRINTER_CONFIG_STORAGE_KEY, invalid);
      syncPrinterConfigFromStorage(new StorageEvent('storage', { key: THERMAL_PRINTER_CONFIG_STORAGE_KEY, newValue: invalid }));
      expect(useThermalPrinterConfigStore.getState().config.lanHost).toBe('192.168.1.123');
    }
  });

  it('sanitizes valid vs invalid partial fields in setDriver/updateConfig and restores persisted config cleanly', () => {
    const store = useThermalPrinterConfigStore.getState();
    store.setDriver('RAWBT_USB');
    expect(useThermalPrinterConfigStore.getState().config.driver).toBe('RAWBT_USB');

    // Pass mix of valid and invalid fields -> fallback keeps safe current values for invalid keys
    store.updateConfig({
      driver: 'BAD_DRIVER' as never,
      paperWidthDots: 999 as never,
      cashDrawerKick: 'yes' as never,
      rawbtWsUrl: '   ',
      rawbtFallbackToIntent: 'no' as never,
      lanHost: '   ',
      lanPort: 99999,
      lanTimeoutMs: 10,
      leftMarginMm: 99,
      rightMarginMm: -2,
      feedLinesBeforeCut: 10,
    });
    const afterInvalid = useThermalPrinterConfigStore.getState().config;
    expect(afterInvalid.driver).toBe('RAWBT_USB');
    expect(afterInvalid.paperWidthDots).toBe(DEFAULT_THERMAL_PRINTER_DEVICE_CONFIG.paperWidthDots);

    // Valid sanitized update path (partial fallback where only subset is invalid)
    store.updateConfig({
      driver: 'LAN_ESCPOS',
      paperWidthDots: 384,
      cashDrawerKick: false,
      rawbtWsUrl: ' ws://localhost:40213 ',
      rawbtFallbackToIntent: false,
      lanHost: ' 192.168.1.88 ',
      lanPort: 9101,
      lanTimeoutMs: 3000,
      leftMarginMm: 2,
      rightMarginMm: 2,
      feedLinesBeforeCut: 99,
    });
    const updated = useThermalPrinterConfigStore.getState().config;
    expect(updated.driver).toBe('LAN_ESCPOS');
    expect(updated.lanHost).toBe('192.168.1.88');
    expect(updated.lanPort).toBe(9101);

    // Unrelated storage key / empty newValue early returns
    syncPrinterConfigFromStorage(new StorageEvent('storage', { key: 'other-key', newValue: '1' }));
    syncPrinterConfigFromStorage(new StorageEvent('storage', { key: THERMAL_PRINTER_CONFIG_STORAGE_KEY, newValue: null }));
    localStorage.removeItem(THERMAL_PRINTER_CONFIG_STORAGE_KEY);
    syncPrinterConfigFromStorage(new StorageEvent('storage', { key: THERMAL_PRINTER_CONFIG_STORAGE_KEY, newValue: 'x' }));
  });

  it('persists local deviceLabel across resets and supports versioned JSON export/import without deviceLabel', () => {
    const store = useThermalPrinterConfigStore.getState();
    store.setDeviceLabel('Quầy lễ tân - iMin D3');
    store.updateConfig({ driver: 'RAWBT_USB', paperWidthDots: 384, leftMarginMm: 1.5 });
    store.resetConfig();
    expect(useThermalPrinterConfigStore.getState().config.driver).toBe('BROWSER');
    expect(useThermalPrinterConfigStore.getState().deviceLabel).toBe('Quầy lễ tân - iMin D3');

    const customConfig = {
      ...DEFAULT_THERMAL_PRINTER_DEVICE_CONFIG,
      driver: 'RAWBT_USB' as const,
      paperWidthDots: 384 as const,
      leftMarginMm: 2,
    };
    const exported = buildThermalPrinterExportPayload(customConfig);
    expect(exported.schemaVersion).toBe(1);
    expect('deviceLabel' in exported).toBe(false);
    expect('deviceLabel' in exported.config).toBe(false);

    const parsed = parseThermalPrinterImportJson(JSON.stringify(exported));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.data.config).toEqual(customConfig);
    }

    const diffs = summarizePrinterConfigDiff(DEFAULT_THERMAL_PRINTER_DEVICE_CONFIG, customConfig);
    expect(diffs.map((d) => d.key)).toEqual(['driver', 'paperWidthDots', 'leftMarginMm']);

    expect(parseThermalPrinterImportJson('{bad json').ok).toBe(false);
    expect(parseThermalPrinterImportJson(JSON.stringify({ schemaVersion: 99, config: customConfig })).ok).toBe(false);
    expect(
      parseThermalPrinterImportJson(
        JSON.stringify({ schemaVersion: 1, config: { ...customConfig, deviceLabel: 'leaked' } }),
      ).ok,
    ).toBe(false);
    expect(
      parseThermalPrinterImportJson(
        JSON.stringify({ schemaVersion: 1, config: { ...customConfig, lanHost: '8.8.8.8' } }),
      ).ok,
    ).toBe(false);
    expect(
      parseThermalPrinterImportJson(
        JSON.stringify({ schemaVersion: 1, config: { ...customConfig, rawbtWsUrl: 'http://bad' } }),
      ).ok,
    ).toBe(false);

    // Cross-tab storage sync updates deviceLabel alongside config
    const syncedPayload = JSON.stringify({
      state: { config: customConfig, deviceLabel: 'Quầy Bếp Tầng 2', localBridgeToken: 'bridge-tok-123' },
      version: 0,
    });
    localStorage.setItem(THERMAL_PRINTER_CONFIG_STORAGE_KEY, syncedPayload);
    syncPrinterConfigFromStorage(
      new StorageEvent('storage', { key: THERMAL_PRINTER_CONFIG_STORAGE_KEY, newValue: syncedPayload }),
    );
    expect(useThermalPrinterConfigStore.getState().deviceLabel).toBe('Quầy Bếp Tầng 2');
    expect(useThermalPrinterConfigStore.getState().localBridgeToken).toBe('bridge-tok-123');
  });

  it('persists localBridgeToken across resetConfig, excludes it from JSON export, and rejects invalid bridge import URLs', () => {
    const store = useThermalPrinterConfigStore.getState();
    store.setLocalBridgeToken('super-secret-local-token');
    store.updateConfig({
      driver: 'BROWSER',
      localBridgeEnabled: true,
      localBridgeSilentPrint: true,
      localBridgePrinterName: 'Sapo SPR02 (XP-80C)',
      localBridgePin: 1,
    });
    store.resetConfig();
    expect(useThermalPrinterConfigStore.getState().localBridgeToken).toBe('super-secret-local-token');
    expect(useThermalPrinterConfigStore.getState().config.localBridgeEnabled).toBe(false);

    const exported = buildThermalPrinterExportPayload({
      ...DEFAULT_THERMAL_PRINTER_DEVICE_CONFIG,
      localBridgeEnabled: true,
      localBridgeSilentPrint: true,
      localBridgePrinterName: 'Sapo SPR02 (XP-80C)',
      localBridgePin: 2,
    });
    expect('localBridgeToken' in exported).toBe(false);
    expect('localBridgeToken' in exported.config).toBe(false);

    const diffs = summarizePrinterConfigDiff(DEFAULT_THERMAL_PRINTER_DEVICE_CONFIG, exported.config);
    expect(diffs.map((d) => d.key)).toEqual([
      'localBridgeEnabled',
      'localBridgeSilentPrint',
      'localBridgePrinterName',
      'localBridgePin',
    ]);

    expect(
      parseThermalPrinterImportJson(
        JSON.stringify({
          schemaVersion: 1,
          config: { ...exported.config, localBridgeToken: 'leaked' },
        }),
      ).ok,
    ).toBe(false);

    expect(
      parseThermalPrinterImportJson(
        JSON.stringify({
          schemaVersion: 1,
          config: { ...exported.config, localBridgeUrl: 'https://evil.example:40214' },
        }),
      ).ok,
    ).toBe(false);

    expect(
      parseThermalPrinterImportJson(
        JSON.stringify({
          schemaVersion: 1,
          config: { ...exported.config, localBridgeLanHost: '8.8.8.8' },
        }),
      ).ok,
    ).toBe(false);
  });
});
