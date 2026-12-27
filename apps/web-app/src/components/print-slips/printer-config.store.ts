import {
  DEFAULT_THERMAL_PRINTER_DEVICE_CONFIG,
  isAllowedLanPrinterHost,
  isAllowedLocalBridgeUrl,
  LocalBridgePinSchema,
  LocalBridgeTargetTypeSchema,
  THERMAL_PRINTER_EXPORT_SCHEMA_VERSION,
  ThermalPrinterConfigExportSchema,
  ThermalPrinterDeviceConfigSchema,
  type LocalBridgePin,
  type LocalBridgeTargetType,
  type ThermalPrinterConfigExport,
  type ThermalPrinterDeviceConfig,
  type ThermalPrinterDriver,
} from '@fnb/shared';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';

import { createSafeZustandStorage } from '@/lib/safe-storage';

export const THERMAL_PRINTER_CONFIG_STORAGE_KEY = 'fnb-thermal-printer-device-config' as const;
export const MAX_DEVICE_LABEL_LENGTH = 80;
export const MAX_LOCAL_BRIDGE_TOKEN_LENGTH = 128;
export const MAX_PRINTER_IMPORT_FILE_BYTES = 64 * 1024;

export interface ThermalPrinterConfigState {
  config: ThermalPrinterDeviceConfig;
  deviceLabel: string;
  localBridgeToken: string;
  setDriver: (driver: ThermalPrinterDriver) => void;
  updateConfig: (partial: Partial<ThermalPrinterDeviceConfig>) => void;
  setDeviceLabel: (label: string) => void;
  setLocalBridgeToken: (token: string) => void;
  resetConfig: () => void;
}

export interface PrinterConfigDiffItem {
  key: keyof ThermalPrinterDeviceConfig;
  label: string;
  from: string;
  to: string;
}

const DRIVER_DISPLAY_NAMES: Record<ThermalPrinterDriver, string> = {
  BROWSER: 'In qua Trình duyệt',
  RAWBT_USB: 'RawBT trên Android (USB / Wi-Fi / LAN)',
  LAN_ESCPOS: 'Mạng nội bộ LAN / Wi-Fi qua Server (:9100)',
};

function formatConfigFieldValue(
  key: keyof ThermalPrinterDeviceConfig,
  value: ThermalPrinterDeviceConfig[keyof ThermalPrinterDeviceConfig],
): string {
  if (key === 'driver') {
    return DRIVER_DISPLAY_NAMES[value as ThermalPrinterDriver] ?? String(value);
  }
  if (key === 'paperWidthDots') {
    return value === 384 ? '58mm (384 dots)' : '80mm (576 dots)';
  }
  if (typeof value === 'boolean') {
    return value ? 'Bật' : 'Tắt';
  }
  if (key === 'leftMarginMm' || key === 'rightMarginMm') {
    return `${value} mm`;
  }
  if (key === 'feedLinesBeforeCut') {
    return `${value} dòng`;
  }
  if (key === 'lanTimeoutMs') {
    return `${value} ms`;
  }
  if (key === 'localBridgeTargetType') {
    return value === 'LAN_TCP' ? 'Máy in LAN nội bộ (:9100)' : 'Máy in Windows/macOS';
  }
  if (key === 'localBridgePin') {
    if (value === 1) return 'Pin 5';
    if (value === 2) return 'Pin 2 & Pin 5';
    return 'Pin 2 (Mặc định)';
  }
  return String(value);
}

const CONFIG_FIELD_LABELS: Record<keyof ThermalPrinterDeviceConfig, string> = {
  driver: 'Phương thức kết nối',
  paperWidthDots: 'Độ rộng đầu in',
  cashDrawerKick: 'Tự bung két tiền RJ11',
  rawbtWsUrl: 'RawBT WebSocket URL',
  rawbtFallbackToIntent: 'Fallback RawBT URI Intent',
  lanHost: 'Địa chỉ IP máy in LAN',
  lanPort: 'Cổng TCP LAN',
  lanTimeoutMs: 'Thời gian chờ LAN',
  leftMarginMm: 'Lề trái',
  rightMarginMm: 'Lề phải',
  feedLinesBeforeCut: 'Đẩy giấy trước khi cắt',
  localBridgeEnabled: 'Bật Cầu nối PC (Local Bridge)',
  localBridgeSilentPrint: 'In 1 chạm qua Local Bridge',
  localBridgeUrl: 'URL Local Bridge',
  localBridgeTargetType: 'Đích Local Bridge',
  localBridgePrinterName: 'Tên máy in OS (Local Bridge)',
  localBridgeLanHost: 'IP máy in LAN (Local Bridge)',
  localBridgeLanPort: 'Cổng LAN (Local Bridge)',
  localBridgePin: 'Chân kích két tiền (Pin RJ11)',
};

/** Tạo payload JSON chuẩn (không kèm tên thiết bị cục bộ) để xuất file sao lưu. */
export function buildThermalPrinterExportPayload(
  config: ThermalPrinterDeviceConfig,
): ThermalPrinterConfigExport {
  return {
    schemaVersion: THERMAL_PRINTER_EXPORT_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    config: ThermalPrinterDeviceConfigSchema.parse(config),
  };
}

/** Kiểm tra và giải mã chuỗi JSON cấu hình máy in nhập từ file dự phòng. */
export function parseThermalPrinterImportJson(
  rawJson: string,
): { ok: true; data: ThermalPrinterConfigExport } | { ok: false; error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { ok: false, error: 'File không đúng định dạng JSON hợp lệ.' };
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { ok: false, error: 'Cấu trúc file JSON không hợp lệ.' };
  }

  const record = parsed as Record<string, unknown>;
  if (record.schemaVersion !== THERMAL_PRINTER_EXPORT_SCHEMA_VERSION) {
    return {
      ok: false,
      error: `Phiên bản file cấu hình không được hỗ trợ (cần schemaVersion = ${THERMAL_PRINTER_EXPORT_SCHEMA_VERSION}).`,
    };
  }

  const result = ThermalPrinterConfigExportSchema.safeParse(parsed);
  if (!result.success) {
    return {
      ok: false,
      error: 'Thông số máy in trong file JSON không hợp lệ hoặc có trường không được hỗ trợ.',
    };
  }

  if (!isAllowedLanPrinterHost(result.data.config.lanHost)) {
    return {
      ok: false,
      error:
        'Địa chỉ IP máy in LAN trong file JSON không hợp lệ (chỉ cho phép IP nội bộ 192.168.x.x, 10.x.x.x, 172.16-31.x.x hoặc 127.0.0.1).',
    };
  }

  if (!/^wss?:\/\/\S+/i.test(result.data.config.rawbtWsUrl)) {
    return {
      ok: false,
      error: 'Địa chỉ RawBT WebSocket trong file JSON phải bắt đầu bằng ws:// hoặc wss://.',
    };
  }

  if (!isAllowedLocalBridgeUrl(result.data.config.localBridgeUrl)) {
    return {
      ok: false,
      error:
        'URL Local Bridge trong file JSON không hợp lệ (chỉ cho phép http://127.0.0.1:<cổng> hoặc http://localhost:<cổng>).',
    };
  }

  if (!isAllowedLanPrinterHost(result.data.config.localBridgeLanHost)) {
    return {
      ok: false,
      error:
        'Địa chỉ IP máy in LAN cho Local Bridge trong file JSON không hợp lệ (chỉ cho phép IP nội bộ).',
    };
  }

  return { ok: true, data: result.data };
}

/** Liệt kê danh sách trường thay đổi giữa cấu hình hiện tại và cấu hình sắp nhập. */
export function summarizePrinterConfigDiff(
  current: ThermalPrinterDeviceConfig,
  next: ThermalPrinterDeviceConfig,
): PrinterConfigDiffItem[] {
  const keys = Object.keys(CONFIG_FIELD_LABELS) as Array<keyof ThermalPrinterDeviceConfig>;
  const diffs: PrinterConfigDiffItem[] = [];
  for (const key of keys) {
    if (current[key] !== next[key]) {
      diffs.push({
        key,
        label: CONFIG_FIELD_LABELS[key],
        from: formatConfigFieldValue(key, current[key]),
        to: formatConfigFieldValue(key, next[key]),
      });
    }
  }
  return diffs;
}

function sanitizePrinterConfig(
  current: ThermalPrinterDeviceConfig,
  partial: Partial<ThermalPrinterDeviceConfig>,
): ThermalPrinterDeviceConfig {
  const merged = {
    ...current,
    ...partial,
  };
  const parsed = ThermalPrinterDeviceConfigSchema.safeParse(merged);
  if (parsed.success) {
    return parsed.data;
  }
  return {
    ...current,
    driver: ThermalPrinterDeviceConfigSchema.shape.driver.safeParse(merged.driver).success
      ? merged.driver
      : current.driver,
    paperWidthDots:
      merged.paperWidthDots === 384 || merged.paperWidthDots === 576
        ? merged.paperWidthDots
        : current.paperWidthDots,
    cashDrawerKick:
      typeof merged.cashDrawerKick === 'boolean'
        ? merged.cashDrawerKick
        : current.cashDrawerKick,
    rawbtWsUrl:
      typeof merged.rawbtWsUrl === 'string' && merged.rawbtWsUrl.trim().length > 0
        ? merged.rawbtWsUrl.trim()
        : current.rawbtWsUrl,
    rawbtFallbackToIntent:
      typeof merged.rawbtFallbackToIntent === 'boolean'
        ? merged.rawbtFallbackToIntent
        : current.rawbtFallbackToIntent,
    lanHost:
      typeof merged.lanHost === 'string' && merged.lanHost.trim().length > 0
        ? merged.lanHost.trim()
        : current.lanHost,
    lanPort:
      typeof merged.lanPort === 'number' &&
      Number.isInteger(merged.lanPort) &&
      merged.lanPort >= 1 &&
      merged.lanPort <= 65535
        ? merged.lanPort
        : current.lanPort,
    lanTimeoutMs:
      typeof merged.lanTimeoutMs === 'number' &&
      Number.isInteger(merged.lanTimeoutMs) &&
      merged.lanTimeoutMs >= 500 &&
      merged.lanTimeoutMs <= 15000
        ? merged.lanTimeoutMs
        : current.lanTimeoutMs,
    leftMarginMm:
      typeof merged.leftMarginMm === 'number' &&
      Number.isFinite(merged.leftMarginMm) &&
      merged.leftMarginMm >= 0 &&
      merged.leftMarginMm <= 8
        ? merged.leftMarginMm
        : current.leftMarginMm,
    rightMarginMm:
      typeof merged.rightMarginMm === 'number' &&
      Number.isFinite(merged.rightMarginMm) &&
      merged.rightMarginMm >= 0 &&
      merged.rightMarginMm <= 8
        ? merged.rightMarginMm
        : current.rightMarginMm,
    feedLinesBeforeCut:
      typeof merged.feedLinesBeforeCut === 'number' &&
      Number.isInteger(merged.feedLinesBeforeCut) &&
      merged.feedLinesBeforeCut >= 0 &&
      merged.feedLinesBeforeCut <= 5
        ? merged.feedLinesBeforeCut
        : current.feedLinesBeforeCut,
    localBridgeEnabled:
      typeof merged.localBridgeEnabled === 'boolean'
        ? merged.localBridgeEnabled
        : current.localBridgeEnabled,
    localBridgeSilentPrint:
      typeof merged.localBridgeSilentPrint === 'boolean'
        ? merged.localBridgeSilentPrint
        : current.localBridgeSilentPrint,
    localBridgeUrl:
      typeof merged.localBridgeUrl === 'string' && merged.localBridgeUrl.trim().length > 0
        ? merged.localBridgeUrl.trim().slice(0, 200)
        : current.localBridgeUrl,
    localBridgeTargetType: LocalBridgeTargetTypeSchema.safeParse(merged.localBridgeTargetType).success
      ? (merged.localBridgeTargetType as LocalBridgeTargetType)
      : current.localBridgeTargetType,
    localBridgePrinterName:
      typeof merged.localBridgePrinterName === 'string'
        ? merged.localBridgePrinterName.trim().slice(0, 120)
        : current.localBridgePrinterName,
    localBridgeLanHost:
      typeof merged.localBridgeLanHost === 'string'
        ? merged.localBridgeLanHost.trim().slice(0, 64)
        : current.localBridgeLanHost,
    localBridgeLanPort:
      typeof merged.localBridgeLanPort === 'number' &&
      Number.isInteger(merged.localBridgeLanPort) &&
      merged.localBridgeLanPort >= 1 &&
      merged.localBridgeLanPort <= 65535
        ? merged.localBridgeLanPort
        : current.localBridgeLanPort,
    localBridgePin: LocalBridgePinSchema.safeParse(merged.localBridgePin).success
      ? (merged.localBridgePin as LocalBridgePin)
      : current.localBridgePin,
  };
}

export const useThermalPrinterConfigStore = create<ThermalPrinterConfigState>()(
  persist(
    (set) => ({
      config: { ...DEFAULT_THERMAL_PRINTER_DEVICE_CONFIG },
      deviceLabel: '',
      localBridgeToken: '',
      setDriver: (driver) =>
        set((state) => ({
          config: sanitizePrinterConfig(state.config, { driver }),
        })),
      updateConfig: (partial) =>
        set((state) => ({
          config: sanitizePrinterConfig(state.config, partial),
        })),
      setDeviceLabel: (label) =>
        set({
          deviceLabel: label.slice(0, MAX_DEVICE_LABEL_LENGTH),
        }),
      setLocalBridgeToken: (token) =>
        set({
          localBridgeToken: token.trim().slice(0, MAX_LOCAL_BRIDGE_TOKEN_LENGTH),
        }),
      resetConfig: () =>
        set({
          config: { ...DEFAULT_THERMAL_PRINTER_DEVICE_CONFIG },
        }),
    }),
    {
      name: THERMAL_PRINTER_CONFIG_STORAGE_KEY,
      storage: createSafeZustandStorage(),
      partialize: (state) => ({
        config: state.config,
        deviceLabel: state.deviceLabel,
        localBridgeToken: state.localBridgeToken,
      }),
      merge: (persistedState, currentState) => {
        const persisted = persistedState as Partial<ThermalPrinterConfigState> | undefined;
        const parsed = ThermalPrinterDeviceConfigSchema.safeParse(persisted?.config);
        const deviceLabel =
          typeof persisted?.deviceLabel === 'string'
            ? persisted.deviceLabel.slice(0, MAX_DEVICE_LABEL_LENGTH)
            : currentState.deviceLabel;
        const localBridgeToken =
          typeof persisted?.localBridgeToken === 'string'
            ? persisted.localBridgeToken.trim().slice(0, MAX_LOCAL_BRIDGE_TOKEN_LENGTH)
            : currentState.localBridgeToken;
        return {
          ...currentState,
          config: parsed.success ? parsed.data : currentState.config,
          deviceLabel,
          localBridgeToken,
        };
      },
    },
  ),
);

// Browser storage events only arrive in other tabs; do not persist again and create an echo loop.
export function syncPrinterConfigFromStorage(event: StorageEvent): void {
  if (event.key !== THERMAL_PRINTER_CONFIG_STORAGE_KEY || !event.newValue) return;
  try {
    const raw = localStorage.getItem(THERMAL_PRINTER_CONFIG_STORAGE_KEY);
    if (!raw) return;
    const stored = JSON.parse(raw) as {
      state?: { config?: unknown; deviceLabel?: unknown; localBridgeToken?: unknown };
    };
    const parsed = ThermalPrinterDeviceConfigSchema.safeParse(stored.state?.config);
    if (!parsed.success) return;
    if (
      stored.state?.deviceLabel !== undefined &&
      typeof stored.state.deviceLabel !== 'string'
    ) {
      return;
    }
    if (
      stored.state?.localBridgeToken !== undefined &&
      typeof stored.state.localBridgeToken !== 'string'
    ) {
      return;
    }
    void useThermalPrinterConfigStore.persist.rehydrate();
  } catch {
    // Ignore malformed or inaccessible browser storage.
  }
}
if (typeof window !== 'undefined') {
  window.addEventListener('storage', syncPrinterConfigFromStorage);
}
