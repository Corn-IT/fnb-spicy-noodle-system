import {
  CashDrawerReleaseResponseSchema,
  isAllowedLanPrinterHost,
  isAllowedLocalBridgeUrl,
  LanEscPosPrintResponseSchema,
  type LanEscPosPrintResponse,
  type ThermalPrinterDeviceConfig,
} from '@fnb/shared';
import { apiClient } from '@/lib/api-client';
import { reportClientError } from '@/lib/error-telemetry';
import { buildCashDrawerKickPayload, uint8ArrayToBase64 } from './escpos-encoder.util';

function reportPrintHardwareFailure(err: unknown): void {
  const errorMessage =
    err instanceof Error ? err.message : String(err || 'Lỗi thiết bị in / két tiền');
  void reportClientError({
    kind: 'PRINT_HARDWARE_ERROR',
    errorCode: 'PRINT_HARDWARE_ERROR',
    errorName: err instanceof Error ? err.name : 'PrintError',
    errorMessage,
    stackTrace: err instanceof Error ? err.stack : undefined,
  });
}

export interface PhysicalPrintDispatchResult {
  transport:
    | 'RAWBT_WS'
    | 'RAWBT_INTENT'
    | 'LAN_ESCPOS'
    | 'LOCAL_BRIDGE_OS_PRINTER'
    | 'LOCAL_BRIDGE_LAN_TCP';
  bytesSent: number;
  target?: string;
  rawbtUri?: string;
  lanResponse?: LanEscPosPrintResponse;
}

export interface LocalBridgeHealthResult {
  ok: true;
  version: string;
  platform: string;
  host: string;
  port: number;
}

export interface LocalBridgePrintersResult {
  ok: true;
  platform: string;
  printers: string[];
}

export interface RawbtDispatchOptions {
  wsUrl?: string;
  fallbackToIntent?: boolean;
  wsTimeoutMs?: number;
  onIntentUri?: (uri: string) => void;
}

/**
 * Sends raw ESC/POS binary bytes to the local RawBT WebSocket server on Android (`ws://127.0.0.1:40213/`).
 */
export function sendEscPosViaRawbtWebSocket(
  escPosBytes: Uint8Array,
  wsUrl = 'ws://127.0.0.1:40213/',
  timeoutMs = 1800,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (typeof WebSocket === 'undefined') {
      reject(new Error('Trình duyệt không hỗ trợ WebSocket'));
      return;
    }

    let socket: WebSocket;
    try {
      socket = new WebSocket(wsUrl);
    } catch (err) {
      reject(err instanceof Error ? err : new Error('Không thể khởi tạo RawBT WebSocket'));
      return;
    }

    socket.binaryType = 'arraybuffer';
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        socket.close();
      } catch {
        // Ignore close errors
      }
      reject(new Error(`Quá thời gian kết nối RawBT WebSocket (${timeoutMs}ms)`));
    }, timeoutMs);

    const finalize = (err?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) {
        reject(err);
      } else {
        resolve();
      }
    };

    socket.onopen = () => {
      try {
        socket.send(escPosBytes);
      } catch (sendErr) {
        finalize(
          sendErr instanceof Error ? sendErr : new Error('Lỗi gửi dữ liệu tới RawBT WebSocket'),
        );
        return;
      }
      finalize();
      try {
        socket.close(1000, 'ESC/POS print job sent');
      } catch {
        // The payload was already queued; closing must not trigger a second dispatch.
      }
    };

    socket.onerror = () => {
      finalize(new Error('Không kết nối được RawBT WebSocket tại ' + wsUrl));
    };
  });
}

/**
 * Triggers the Android RawBT URI scheme (`rawbt:base64,...`) without unloading the POS SPA tab.
 */
export function triggerRawbtIntentUri(
  escPosBytes: Uint8Array,
  customHandler?: (uri: string) => void,
): string {
  const base64Payload = uint8ArrayToBase64(escPosBytes);
  const uri = `rawbt:base64,${base64Payload}`;

  if (customHandler) {
    customHandler(uri);
    return uri;
  }

  if (typeof document !== 'undefined') {
    const anchor = document.createElement('a');
    anchor.href = uri;
    // Open custom intent URI in a blank browsing context so Desktop Chrome never unloads the POS SPA tab to chrome-error://.
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    anchor.style.display = 'none';
    anchor.setAttribute('data-testid', 'rawbt-intent-trigger');
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
  }

  return uri;
}

/**
 * Dispatches an ESC/POS payload to an Android USB thermal printer (`iMin D3-505` + `iPOS iTP6`)
 * via RawBT WebSocket first, falling back to `rawbt:base64,...` intent URI if enabled.
 */
export async function dispatchRawbtUsbPrint(
  escPosBytes: Uint8Array,
  options: RawbtDispatchOptions = {},
): Promise<PhysicalPrintDispatchResult> {
  const wsUrl = options.wsUrl?.trim() || 'ws://127.0.0.1:40213/';
  const fallbackToIntent = options.fallbackToIntent ?? true;
  const wsTimeoutMs = options.wsTimeoutMs ?? 1800;

  try {
    await sendEscPosViaRawbtWebSocket(escPosBytes, wsUrl, wsTimeoutMs);
    return {
      transport: 'RAWBT_WS',
      bytesSent: escPosBytes.byteLength,
    };
  } catch (wsErr) {
    if (!fallbackToIntent) {
      reportPrintHardwareFailure(wsErr);
      throw wsErr;
    }
    const rawbtUri = triggerRawbtIntentUri(escPosBytes, options.onIntentUri);
    return {
      transport: 'RAWBT_INTENT',
      bytesSent: escPosBytes.byteLength,
      rawbtUri,
    };
  }
}

/**
 * Dispatches an ESC/POS payload to a LAN Ethernet thermal printer (`Port 4 RJ45` on `iPOS iTP6`, TCP :9100)
 * through the backend `/api/v1/pos/print/lan-escpos` endpoint.
 */
export async function dispatchLanEscPosPrint(
  escPosBytes: Uint8Array,
  config: Pick<ThermalPrinterDeviceConfig, 'lanHost' | 'lanPort' | 'lanTimeoutMs'>,
): Promise<PhysicalPrintDispatchResult> {
  const payloadBase64 = uint8ArrayToBase64(escPosBytes);
  const rawResponse = await apiClient.post<unknown>('/api/v1/pos/print/lan-escpos', {
    host: config.lanHost.trim(),
    port: config.lanPort,
    payloadBase64,
    timeoutMs: config.lanTimeoutMs,
  });

  const parsed = LanEscPosPrintResponseSchema.safeParse(rawResponse);
  const lanResponse: LanEscPosPrintResponse = parsed.success
    ? parsed.data
    : {
        success: true,
        host: config.lanHost.trim(),
        port: config.lanPort,
        bytesSent: escPosBytes.byteLength,
        durationMs: 0,
      };

  return {
    transport: 'LAN_ESCPOS',
    bytesSent: lanResponse.bytesSent,
    lanResponse,
  };
}

function normalizeBridgeBaseUrl(rawUrl: string): string {
  return rawUrl.trim().replace(/\/+$/, '');
}

function buildLocalBridgeTargetPayload(
  config: Pick<
    ThermalPrinterDeviceConfig,
    'localBridgeTargetType' | 'localBridgePrinterName' | 'localBridgeLanHost' | 'localBridgeLanPort' | 'lanTimeoutMs'
  >,
) {
  if (config.localBridgeTargetType === 'LAN_TCP') {
    return {
      targetType: 'LAN_TCP' as const,
      host: config.localBridgeLanHost.trim(),
      port: config.localBridgeLanPort,
      timeoutMs: config.lanTimeoutMs,
    };
  }
  return {
    targetType: 'OS_PRINTER' as const,
    printerName: config.localBridgePrinterName.trim(),
  };
}

export function validateLocalBridgeReady(
  config: Pick<
    ThermalPrinterDeviceConfig,
    | 'localBridgeEnabled'
    | 'localBridgeUrl'
    | 'localBridgeTargetType'
    | 'localBridgePrinterName'
    | 'localBridgeLanHost'
    | 'localBridgeLanPort'
  >,
  token: string,
): { ok: true; url: string; token: string } | { ok: false; error: string } {
  if (!config.localBridgeEnabled) {
    return {
      ok: false,
      error:
        'Chế độ Trình duyệt trên PC cần bật Cầu nối PC (Local Bridge) trong Máy in thiết bị này để mở két tiền độc lập hoặc in 1 chạm.',
    };
  }

  const trimmedUrl = config.localBridgeUrl.trim();
  if (!isAllowedLocalBridgeUrl(trimmedUrl)) {
    return {
      ok: false,
      error:
        'URL Cầu nối PC (Local Bridge) không hợp lệ. Chỉ cho phép http://127.0.0.1:<cổng> hoặc http://localhost:<cổng>.',
    };
  }

  const trimmedToken = token.trim();
  if (!trimmedToken) {
    return {
      ok: false,
      error:
        'Chưa nhập Token xác thực cho Cầu nối PC (Local Bridge). Vui lòng mở Máy in thiết bị này để dán Token từ bridge-config.json.',
    };
  }

  if (config.localBridgeTargetType === 'OS_PRINTER') {
    if (!config.localBridgePrinterName.trim()) {
      return {
        ok: false,
        error:
          'Chưa chọn hoặc nhập tên máy in Windows/macOS cho Cầu nối PC (Local Bridge).',
      };
    }
  } else {
    if (!isAllowedLanPrinterHost(config.localBridgeLanHost)) {
      return {
        ok: false,
        error:
          'Địa chỉ IP máy in LAN cho Cầu nối PC không hợp lệ (chỉ cho phép IP nội bộ 192.168.x.x, 10.x.x.x, 172.16-31.x.x hoặc 127.0.0.1).',
      };
    }
    if (
      !Number.isInteger(config.localBridgeLanPort) ||
      config.localBridgeLanPort < 1 ||
      config.localBridgeLanPort > 65535
    ) {
      return {
        ok: false,
        error: 'Cổng TCP máy in LAN của Cầu nối PC phải từ 1 đến 65535.',
      };
    }
  }

  return {
    ok: true,
    url: normalizeBridgeBaseUrl(trimmedUrl),
    token: trimmedToken,
  };
}

async function fetchLocalBridgeJson<T>(
  url: string,
  token: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<T> {
  if (typeof fetch !== 'function') {
    throw new Error('Trình duyệt không hỗ trợ fetch để kết nối Local Bridge.');
  }

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = setTimeout(() => controller?.abort(), timeoutMs);

  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      headers: {
        ...(init.headers ?? {}),
        'X-Bridge-Token': token,
      },
      ...(controller ? { signal: controller.signal } : {}),
    });
  } catch (err) {
    clearTimeout(timer);
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error(`Quá thời gian kết nối Cầu nối PC (${timeoutMs}ms). Hãy kiểm tra dịch vụ Local Bridge đang chạy.`);
    }
    throw new Error(
      'Không thể kết nối Cầu nối PC (Local Bridge). Vui lòng kiểm tra Local Bridge đã chạy trên máy tính này.',
    );
  } finally {
    clearTimeout(timer);
  }

  let body: Record<string, unknown> | null = null;
  try {
    body = (await response.json()) as Record<string, unknown>;
  } catch {
    body = null;
  }

  if (!response.ok) {
    const serverMessage = typeof body?.error === 'string' && body.error.trim() ? body.error.trim() : null;
    if (response.status === 401) {
      throw new Error(serverMessage ?? 'Token Cầu nối PC (X-Bridge-Token) không đúng.');
    }
    if (response.status === 403) {
      throw new Error(serverMessage ?? 'Tên miền hiện tại chưa được cấp phép trong Local Bridge.');
    }
    throw new Error(serverMessage ?? `Local Bridge trả về lỗi HTTP ${response.status}.`);
  }

  return (body ?? {}) as T;
}

export async function checkLocalBridgeHealth(
  rawUrl: string,
  token: string,
  timeoutMs = 3000,
): Promise<LocalBridgeHealthResult> {
  const trimmedUrl = rawUrl.trim();
  if (!isAllowedLocalBridgeUrl(trimmedUrl)) {
    throw new Error('URL Cầu nối PC chỉ cho phép http://127.0.0.1:<cổng> hoặc http://localhost:<cổng>.');
  }
  const trimmedToken = token.trim();
  if (!trimmedToken) {
    throw new Error('Vui lòng nhập Token Cầu nối PC trước khi kiểm tra kết nối.');
  }
  return fetchLocalBridgeJson<LocalBridgeHealthResult>(
    `${normalizeBridgeBaseUrl(trimmedUrl)}/health`,
    trimmedToken,
    { method: 'GET' },
    timeoutMs,
  );
}

export async function fetchLocalBridgePrinters(
  rawUrl: string,
  token: string,
  timeoutMs = 5000,
): Promise<LocalBridgePrintersResult> {
  const trimmedUrl = rawUrl.trim();
  if (!isAllowedLocalBridgeUrl(trimmedUrl)) {
    throw new Error('URL Cầu nối PC chỉ cho phép http://127.0.0.1:<cổng> hoặc http://localhost:<cổng>.');
  }
  const trimmedToken = token.trim();
  if (!trimmedToken) {
    throw new Error('Vui lòng nhập Token Cầu nối PC trước khi tải danh sách máy in.');
  }
  return fetchLocalBridgeJson<LocalBridgePrintersResult>(
    `${normalizeBridgeBaseUrl(trimmedUrl)}/printers`,
    trimmedToken,
    { method: 'GET' },
    timeoutMs,
  );
}

export async function dispatchLocalBridgeCashDrawer(
  config: ThermalPrinterDeviceConfig,
  token: string,
  timeoutMs = 12000,
): Promise<PhysicalPrintDispatchResult> {
  const check = validateLocalBridgeReady(config, token);
  if (!check.ok) {
    throw new Error(check.error);
  }
  let result: {
    ok: boolean;
    transport: 'OS_PRINTER' | 'LAN_TCP';
    target: string;
    bytesSent: number;
  };
  try {
    result = await fetchLocalBridgeJson<{
      ok: boolean;
      transport: 'OS_PRINTER' | 'LAN_TCP';
      target: string;
      bytesSent: number;
    }>(
      `${check.url}/cash-drawer/kick`,
      check.token,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...buildLocalBridgeTargetPayload(config),
          pin: config.localBridgePin,
        }),
      },
      timeoutMs,
    );
  } catch (err) {
    reportPrintHardwareFailure(err);
    throw err;
  }
  return {
    transport: result.transport === 'LAN_TCP' ? 'LOCAL_BRIDGE_LAN_TCP' : 'LOCAL_BRIDGE_OS_PRINTER',
    bytesSent: result.bytesSent,
    target: result.target,
  };
}

export async function dispatchLocalBridgeEscPosPrint(
  escPosBytes: Uint8Array,
  config: ThermalPrinterDeviceConfig,
  token: string,
  timeoutMs = 20000,
): Promise<PhysicalPrintDispatchResult> {
  const check = validateLocalBridgeReady(config, token);
  if (!check.ok) {
    throw new Error(check.error);
  }
  const payloadBase64 = uint8ArrayToBase64(escPosBytes);
  let result: {
    ok: boolean;
    transport: 'OS_PRINTER' | 'LAN_TCP';
    target: string;
    bytesSent: number;
  };
  try {
    result = await fetchLocalBridgeJson<{
      ok: boolean;
      transport: 'OS_PRINTER' | 'LAN_TCP';
      target: string;
      bytesSent: number;
    }>(
      `${check.url}/print/escpos`,
      check.token,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...buildLocalBridgeTargetPayload(config),
          payloadBase64,
        }),
      },
      timeoutMs,
    );
  } catch (err) {
    reportPrintHardwareFailure(err);
    throw err;
  }
  return {
    transport: result.transport === 'LAN_TCP' ? 'LOCAL_BRIDGE_LAN_TCP' : 'LOCAL_BRIDGE_OS_PRINTER',
    bytesSent: result.bytesSent,
    target: result.target,
  };
}

export async function dispatchAuthorizedCashDrawer(
  config: ThermalPrinterDeviceConfig,
  paidOrderId?: number,
  localBridgeToken = '',
): Promise<PhysicalPrintDispatchResult> {
  if (paidOrderId === undefined && config.driver === 'BROWSER') {
    const check = validateLocalBridgeReady(config, localBridgeToken);
    if (!check.ok) {
      throw new Error(check.error);
    }
  } else if (paidOrderId !== undefined && config.driver === 'BROWSER' && config.localBridgeEnabled) {
    const check = validateLocalBridgeReady(config, localBridgeToken);
    if (!check.ok) {
      throw new Error(check.error);
    }
  }

  const response = paidOrderId === undefined
    ? await apiClient.post<unknown>('/api/v1/pos/print/cash-drawer', {
        driver: config.driver === 'BROWSER' ? 'LOCAL_BRIDGE' : config.driver,
      })
    : await apiClient.post<unknown>(`/api/v1/pos/orders/${paidOrderId}/cash-drawer`, {});
  const result = CashDrawerReleaseResponseSchema.parse(response);
  if (result.driver === 'LAN_ESCPOS') {
    return { transport: result.driver, bytesSent: result.print.bytesSent, lanResponse: result.print };
  }
  if (result.driver === 'LOCAL_BRIDGE') {
    return dispatchLocalBridgeCashDrawer(config, localBridgeToken);
  }
  return dispatchRawbtUsbPrint(buildCashDrawerKickPayload(), {
    wsUrl: config.rawbtWsUrl,
    fallbackToIntent: config.rawbtFallbackToIntent,
  });
}
