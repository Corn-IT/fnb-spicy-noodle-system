import {
  isAllowedLanPrinterHost,
  isAllowedLocalBridgeUrl,
  type LocalBridgePin,
  type PublicStoreSettingsResponse,
  type ThermalPaperWidthDots,
  type ThermalPrinterDeviceConfig,
  type ThermalPrinterDriver,
} from '@fnb/shared';
import {
  AlertTriangle,
  Cable,
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  Loader2,
  Monitor,
  Network,
  Printer,
  RefreshCw,
  RotateCcw,
  Upload,
  Vault,
} from 'lucide-react';
import * as React from 'react';

import {
  buildThermalPrinterExportPayload,
  checkLocalBridgeHealth,
  fetchLocalBridgePrinters,
  MAX_DEVICE_LABEL_LENGTH,
  MAX_LOCAL_BRIDGE_TOKEN_LENGTH,
  MAX_PRINTER_IMPORT_FILE_BYTES,
  parseThermalPrinterImportJson,
  summarizePrinterConfigDiff,
  useThermalPrinter,
  useThermalPrinterConfigStore,
  validateLocalBridgeReady,
  type PrinterConfigDiffItem,
} from '@/components/print-slips';
import {
  TouchConfirmDialog,
  useTouchConfirm,
} from '@/components/touch-shell';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAuthStore } from '@/stores/auth.store';
import { cn } from '@/utils/cn';

export interface PrinterHardwareSettingsPanelProps {
  storeSettings?: PublicStoreSettingsResponse;
  /** Bật xác nhận 2 bước khi bấm Mở két tiền (dùng cho màn POS cảm ứng để tránh chạm nhầm). */
  confirmCashDrawerKick?: boolean;
  /** Có được phép hiển thị nút mở két tiền thủ công hay không (mặc định true cho /settings). */
  canKickCashDrawer?: boolean;
}

const DRIVER_OPTIONS: ReadonlyArray<{
  value: ThermalPrinterDriver;
  title: string;
  badge: string;
  description: string;
  icon: typeof Monitor;
}> = [
  {
    value: 'BROWSER',
    title: 'In qua Trình duyệt / Cầu nối PC (Local Bridge)',
    badge: 'PC Windows / macOS',
    description:
      'In qua window.print() hoặc bật Cầu nối PC (Local Bridge) để mở két tiền độc lập (0 tốn giấy) và in 1 chạm không cần --kiosk-printing.',
    icon: Monitor,
  },
  {
    value: 'RAWBT_USB',
    title: 'RawBT trên Android (USB / Wi-Fi / LAN)',
    badge: 'Android POS / Máy tính bảng',
    description:
      'Dùng ứng dụng RawBT Print Service trên Android để in 1 chạm ESC/POS & tự cắt giấy: cắm cáp USB trực tiếp (iMin D3-505 + iPOS iTP6) hoặc kết nối không dây qua Wi-Fi / LAN (IP:9100).',
    icon: Cable,
  },
  {
    value: 'LAN_ESCPOS',
    title: 'Mạng nội bộ LAN / Wi-Fi qua Server (TCP :9100)',
    badge: 'Chỉ dùng khi Server tại quán',
    description:
      'Máy chủ POS (api-server) gửi lệnh ESC/POS trực tiếp tới IP máy in qua cổng TCP 9100. Chỉ hoạt động khi máy chủ đặt tại quán; hiện máy chủ ở VPS nên không dùng được.',
    icon: Network,
  },
];

const PAPER_WIDTH_OPTIONS: ReadonlyArray<{
  value: ThermalPaperWidthDots;
  label: string;
}> = [
  { value: 576, label: 'Khổ 80mm chuẩn iPOS iTP6 (576 dots / vùng in 72mm)' },
  { value: 384, label: 'Khổ 58mm nhỏ (384 dots / vùng in 48mm)' },
];

export function PrinterHardwareSettingsPanel({
  storeSettings,
  confirmCashDrawerKick = false,
  canKickCashDrawer: canKickCashDrawerProp,
}: PrinterHardwareSettingsPanelProps) {
  const currentUser = useAuthStore((state) => state.user);
  const canEdit = Boolean(
    currentUser?.isSuperAdmin || currentUser?.permissions?.pos?.configureDevicePrinter,
  );
  const canKickCashDrawer =
    canKickCashDrawerProp ??
    Boolean(
      currentUser?.isSuperAdmin ||
        currentUser?.permissions?.pos?.openCashDrawer ||
        currentUser?.permissions?.settings?.update,
    );
  const config = useThermalPrinterConfigStore((s) => s.config);
  const deviceLabel = useThermalPrinterConfigStore((s) => s.deviceLabel);
  const localBridgeToken = useThermalPrinterConfigStore((s) => s.localBridgeToken);
  const setDriver = useThermalPrinterConfigStore((s) => s.setDriver);
  const updateConfig = useThermalPrinterConfigStore((s) => s.updateConfig);
  const setDeviceLabel = useThermalPrinterConfigStore((s) => s.setDeviceLabel);
  const setLocalBridgeToken = useThermalPrinterConfigStore((s) => s.setLocalBridgeToken);
  const resetConfig = useThermalPrinterConfigStore((s) => s.resetConfig);
  const drawerConfirm = useTouchConfirm();
  const importInputRef = React.useRef<HTMLInputElement | null>(null);

  const {
    printOfficialReceipt,
    kickCashDrawerNow,
    lastPhysicalPrintResult,
    lastPhysicalPrintError,
  } = useThermalPrinter();

  const [statusNote, setStatusNote] = React.useState<{
    tone: 'success' | 'error' | 'info';
    text: string;
  } | null>(null);
  const [isKickingDrawer, setIsKickingDrawer] = React.useState(false);
  const [showBridgeToken, setShowBridgeToken] = React.useState(false);
  const [isCheckingBridge, setIsCheckingBridge] = React.useState(false);
  const [isLoadingBridgePrinters, setIsLoadingBridgePrinters] = React.useState(false);
  const [bridgePrinters, setBridgePrinters] = React.useState<string[]>([]);
  const [bridgeCheckNote, setBridgeCheckNote] = React.useState<{
    tone: 'success' | 'error' | 'info';
    text: string;
  } | null>(null);
  const [storagePersistence, setStoragePersistence] = React.useState<
    'checking' | 'persisted' | 'denied' | 'unsupported'
  >('checking');
  const [pendingImport, setPendingImport] = React.useState<{
    config: ThermalPrinterDeviceConfig;
    diffs: PrinterConfigDiffItem[];
  } | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    async function ensurePersistentStorage() {
      if (typeof navigator === 'undefined' || !navigator.storage) {
        if (!cancelled) setStoragePersistence('unsupported');
        return;
      }
      try {
        const alreadyPersisted =
          typeof navigator.storage.persisted === 'function'
            ? await navigator.storage.persisted()
            : false;
        if (alreadyPersisted) {
          if (!cancelled) setStoragePersistence('persisted');
          return;
        }
        if (typeof navigator.storage.persist === 'function') {
          const granted = await navigator.storage.persist();
          if (!cancelled) setStoragePersistence(granted ? 'persisted' : 'denied');
          return;
        }
        if (!cancelled) setStoragePersistence('unsupported');
      } catch {
        if (!cancelled) {
          setStoragePersistence(
            typeof navigator.storage?.persist === 'function' ? 'denied' : 'unsupported',
          );
        }
      }
    }
    void ensurePersistentStorage();
    return () => {
      cancelled = true;
    };
  }, []);

  const isLanHostValid = React.useMemo(
    () => isAllowedLanPrinterHost(config.lanHost),
    [config.lanHost],
  );
  const isBridgeUrlValid = React.useMemo(
    () => isAllowedLocalBridgeUrl(config.localBridgeUrl),
    [config.localBridgeUrl],
  );
  const isBridgeLanHostValid = React.useMemo(
    () => isAllowedLanPrinterHost(config.localBridgeLanHost),
    [config.localBridgeLanHost],
  );

  const handleCheckBridgeHealth = async () => {
    setBridgeCheckNote(null);
    setIsCheckingBridge(true);
    try {
      const res = await checkLocalBridgeHealth(config.localBridgeUrl, localBridgeToken);
      setBridgeCheckNote({
        tone: 'success',
        text: `Kết nối Local Bridge v${res.version} thành công (${res.platform} · ${res.host}:${res.port}).`,
      });
    } catch (err) {
      setBridgeCheckNote({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Không thể kết nối Local Bridge.',
      });
    } finally {
      setIsCheckingBridge(false);
    }
  };

  const handleFetchBridgePrinters = async () => {
    setBridgeCheckNote(null);
    setIsLoadingBridgePrinters(true);
    try {
      const res = await fetchLocalBridgePrinters(config.localBridgeUrl, localBridgeToken);
      setBridgePrinters(res.printers);
      if (res.printers.length === 0) {
        setBridgeCheckNote({
          tone: 'info',
          text: 'Local Bridge kết nối thành công nhưng chưa tìm thấy máy in nào trong hệ điều hành.',
        });
      } else {
        setBridgeCheckNote({
          tone: 'success',
          text: `Đã tải ${res.printers.length} máy in từ hệ điều hành. Bấm vào tên máy in để chọn.`,
        });
      }
    } catch (err) {
      setBridgeCheckNote({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Không thể tải danh sách máy in từ Local Bridge.',
      });
    } finally {
      setIsLoadingBridgePrinters(false);
    }
  };

  const handleExportConfig = () => {
    if (!canEdit) return;
    setStatusNote(null);
    const payload = buildThermalPrinterExportPayload(config);
    const jsonText = JSON.stringify(payload, null, 2);
    if (typeof document !== 'undefined' && typeof URL.createObjectURL === 'function') {
      const blob = new Blob([jsonText], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'fnb-printer-config.json';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL?.(url);
    }
    setStatusNote({
      tone: 'info',
      text: 'Đã xuất file cấu hình máy in JSON (không kèm tên thiết bị cục bộ và Token Local Bridge).',
    });
  };

  const handleImportFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !canEdit) return;
    setStatusNote(null);
    if (file.size > MAX_PRINTER_IMPORT_FILE_BYTES) {
      setStatusNote({
        tone: 'error',
        text: 'File cấu hình quá lớn (tối đa 64 KB). Vui lòng chọn đúng file JSON cấu hình máy in.',
      });
      return;
    }
    try {
      const rawText =
        typeof file.text === 'function'
          ? await file.text()
          : await new Promise<string>((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(String(reader.result ?? ''));
              reader.onerror = () => reject(reader.error ?? new Error('Không đọc được file'));
              reader.readAsText(file);
            });
      const parsed = parseThermalPrinterImportJson(rawText);
      if (!parsed.ok) {
        setStatusNote({ tone: 'error', text: parsed.error });
        return;
      }
      const diffs = summarizePrinterConfigDiff(config, parsed.data.config);
      setPendingImport({ config: parsed.data.config, diffs });
    } catch {
      setStatusNote({
        tone: 'error',
        text: 'Không thể đọc file JSON cấu hình máy in.',
      });
    }
  };

  const handleConfirmImport = () => {
    if (!pendingImport || !canEdit) return;
    updateConfig(pendingImport.config);
    setPendingImport(null);
    setStatusNote({
      tone: 'success',
      text: 'Đã nhập và áp dụng cấu hình máy in mới (tên thiết bị trên máy này được giữ nguyên).',
    });
  };

  const handleTestThermalPrint = () => {
    setStatusNote(null);
    if (config.driver === 'LAN_ESCPOS' && !isLanHostValid) {
      setStatusNote({
        tone: 'error',
        text: 'Địa chỉ IP máy in LAN không hợp lệ (chỉ chấp nhận IP nội bộ 192.168.x.x, 10.x.x.x, 172.16-31.x.x hoặc 127.0.0.1).',
      });
      return;
    }

    const useLocalBridgeSilentPrint =
      config.driver === 'BROWSER' && config.localBridgeEnabled && config.localBridgeSilentPrint;
    if (useLocalBridgeSilentPrint) {
      const bridgeCheck = validateLocalBridgeReady(config, localBridgeToken);
      if (!bridgeCheck.ok) {
        setStatusNote({ tone: 'error', text: bridgeCheck.error });
        return;
      }
    }

    const normalizedDeviceLabel = deviceLabel.trim();
    printOfficialReceipt({
      orderCode: 'HD-TEST-ITP6',
      tableLabel: normalizedDeviceLabel
        ? `BÀN TEST 80MM · ${normalizedDeviceLabel}`
        : 'BÀN TEST 80MM',
      cashierName: 'Kiểm tra thiết bị',
      paymentMethod: 'CASH',
      cashAmount: 55000,
      transferAmount: 0,
      subtotalAmount: 55000,
      discountAmount: 0,
      totalAmount: 55000,
      items: [
        {
          name: 'Mì Cay Hải Sản (Phiếu Test iPOS iTP6)',
          quantity: 1,
          unitPrice: 55000,
          lineTotal: 55000,
          modifiers: ['Cấp độ 1', 'Đầy đủ rau & kim chi'],
          note: 'Kiểm tra tiếng Việt, cắt giấy GS V & két tiền RJ11',
        },
      ],
      storeSettings,
    });

    setStatusNote({
      tone: 'info',
      text: useLocalBridgeSilentPrint
        ? `Đã mã hoá phiếu test ESC/POS (${config.paperWidthDots} dots) và gửi in 1 chạm qua Cầu nối PC (${
            config.localBridgeTargetType === 'LAN_TCP'
              ? `${config.localBridgeLanHost}:${config.localBridgeLanPort}`
              : config.localBridgePrinterName
          }).`
        : config.driver === 'BROWSER'
          ? 'Đã gửi lệnh window.print() kiểm tra khổ 80mm trên trình duyệt.'
          : config.driver === 'RAWBT_USB'
            ? `Đã mã hoá phiếu test ESC/POS (${config.paperWidthDots} dots) và gửi tới cầu nối RawBT trên thiết bị Android.`
            : `Đã gửi gói lệnh ESC/POS tới máy in LAN ${config.lanHost}:${config.lanPort}.`,
    });
  };

  const handleTestCashDrawerKick = async () => {
    setStatusNote(null);
    if (config.driver === 'LAN_ESCPOS' && !isLanHostValid) {
      setStatusNote({
        tone: 'error',
        text: 'Địa chỉ IP máy in LAN không hợp lệ. Vui lòng nhập IP nội bộ của máy in iPOS iTP6.',
      });
      return;
    }

    setIsKickingDrawer(true);
    try {
      const res = await kickCashDrawerNow();
      let transportLabel = 'RawBT Android Intent';
      if (res?.transport === 'LAN_ESCPOS') {
        transportLabel = `LAN ${config.lanHost}:${config.lanPort}`;
      } else if (res?.transport === 'RAWBT_WS') {
        transportLabel = 'RawBT WebSocket';
      } else if (res?.transport === 'LOCAL_BRIDGE_OS_PRINTER') {
        transportLabel = `Cầu nối PC (${res.target ?? config.localBridgePrinterName})`;
      } else if (res?.transport === 'LOCAL_BRIDGE_LAN_TCP') {
        transportLabel = `Cầu nối PC LAN (${res.target ?? `${config.localBridgeLanHost}:${config.localBridgeLanPort}`})`;
      }
      setStatusNote({
        tone: 'success',
        text: `Đã phát xung mở két tiền RJ11 (ESC p — ${res?.bytesSent ?? 7} bytes) qua ${transportLabel}.`,
      });
    } catch (err) {
      setStatusNote({
        tone: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Không thể gửi xung mở két đựng tiền RJ11.',
      });
    } finally {
      setIsKickingDrawer(false);
    }
  };

  return (
    <div
      data-testid="printer-hardware-settings-panel"
      className="mb-4 min-w-0 shrink-0 space-y-4 rounded-xl border bg-card p-4 sm:p-5 shadow-xs"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b pb-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Printer className="h-4 w-4 text-accent-text shrink-0" />
            <h3 className="text-base font-bold text-foreground">
              Cấu hình Kết nối Máy in Nhiệt Vật lý & Két tiền (Trên thiết bị này)
            </h3>
            <span
              data-testid="printer-device-label-badge"
              className="inline-flex items-center rounded-full border border-primary/30 bg-primary/10 px-2.5 py-0.5 text-[11px] font-semibold text-accent-text"
            >
              Thiết bị: {deviceLabel.trim() || 'Chưa đặt tên'}
            </span>
          </div>
          <p className="text-xs text-muted-foreground">
            Thiết lập lưu <strong>trên chính trình duyệt &amp; máy đang mở</strong> (dùng chung cho mọi tài khoản đăng nhập trên máy này, giữ nguyên khi đăng xuất đổi ca).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={importInputRef}
            type="file"
            accept="application/json,.json"
            data-testid="input-import-printer-config-file"
            className="hidden"
            onChange={(e) => {
              void handleImportFileChange(e);
            }}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!canEdit}
            data-testid="btn-export-printer-config"
            onClick={handleExportConfig}
            className="h-auto max-w-full whitespace-normal break-words gap-1.5 py-2 text-xs"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Xuất JSON</span>
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!canEdit}
            data-testid="btn-import-printer-config"
            onClick={() => importInputRef.current?.click()}
            className="h-auto max-w-full whitespace-normal break-words gap-1.5 py-2 text-xs"
          >
            <Upload className="h-3.5 w-3.5" />
            <span>Nhập JSON</span>
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!canEdit}
            data-testid="btn-reset-printer-hardware-config"
            onClick={() => {
              resetConfig();
              setStatusNote({
                tone: 'info',
                text: 'Đã khôi phục cấu hình thiết bị in về mặc định (In qua Trình duyệt).',
              });
            }}
            className="h-auto max-w-full whitespace-normal break-words gap-1.5 py-2 text-xs"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Khôi phục mặc định</span>
          </Button>
        </div>
      </div>

      {storagePersistence === 'denied' ? (
        <div
          data-testid="printer-storage-persistence-warning"
          className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-800 dark:text-amber-200"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <p>
            Trình duyệt không cấp quyền lưu trữ bền vững (thường gặp ở <strong>tab Ẩn danh</strong> hoặc khi hạn chế lưu dữ liệu). Cấu hình máy in có thể bị xoá khi đóng trình duyệt — hãy bấm <strong>Xuất JSON</strong> để lưu dự phòng.
          </p>
        </div>
      ) : null}

      {!canEdit ? (
        <p className="text-xs text-muted-foreground">
          Chỉ Super Admin hoặc tài khoản có quyền Cấu hình máy in thiết bị được thay đổi cấu hình này. Bạn vẫn có thể xem và in bằng cấu hình đã lưu.
        </p>
      ) : null}

      <div className="min-w-0 space-y-4">
        {/* Local Device Label */}
        <div className="rounded-lg border bg-muted/20 p-3.5">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,320px)_1fr] sm:items-center sm:gap-4">
            <div className="space-y-1">
              <label
                htmlFor="printer-device-label-input"
                className="block text-xs font-bold uppercase tracking-wider text-muted-foreground"
              >
                Tên thiết bị này (Cục bộ)
              </label>
              <Input
                id="printer-device-label-input"
                data-testid="input-printer-device-label"
                disabled={!canEdit}
                maxLength={MAX_DEVICE_LABEL_LENGTH}
                value={deviceLabel}
                onChange={(e) => setDeviceLabel(e.target.value)}
                placeholder="Vd: Quầy lễ tân - iMin D3"
                className="h-9 text-xs"
              />
            </div>
            <p className="text-[11px] leading-relaxed text-muted-foreground sm:pt-4">
              Giúp nhân viên nhận biết máy nào đang được cấu hình và tự động in lên <strong>phiếu test 80mm</strong>. Tên này chỉ lưu tại trình duyệt này, không nằm trong file Xuất JSON.
            </p>
          </div>
        </div>

        {/* 3 Driver Mode Cards */}
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
          {DRIVER_OPTIONS.map((option) => {
            const Icon = option.icon;
            const isSelected = config.driver === option.value;
            return (
              <button
                key={option.value}
                type="button"
                disabled={!canEdit}
                data-testid={`printer-driver-option-${option.value}`}
                aria-pressed={isSelected}
                onClick={() => {
                  setDriver(option.value);
                  setStatusNote(null);
                }}
                className={cn(
                  'flex min-w-0 flex-col items-start gap-2 rounded-xl border p-3.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60',
                  isSelected
                    ? 'border-primary bg-primary/5 ring-1 ring-primary'
                    : 'border-border bg-background hover:bg-muted/40',
                )}
              >
                <div className="flex w-full min-w-0 flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex min-w-0 max-w-full items-center gap-1.5 text-sm font-bold text-foreground">
                    <Icon className="h-4 w-4 text-accent-text shrink-0" />
                    <span className="min-w-0 break-words">{option.title}</span>
                  </span>
                  <span
                    className={cn(
                      'max-w-full break-words rounded-full px-2 py-0.5 text-[10px] font-bold uppercase',
                      isSelected
                        ? 'bg-primary text-primary-foreground'
                        : 'bg-muted text-muted-foreground',
                    )}
                  >
                    {option.badge}
                  </span>
                </div>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {option.description}
                </p>
              </button>
            );
          })}
        </div>

        {/* Paper Width & Cash Drawer RJ11 Controls */}
        <div className="grid grid-cols-1 gap-4 rounded-lg border bg-muted/20 p-3.5 md:grid-cols-2">
          <div className="space-y-2">
            <span className="block text-xs font-bold uppercase tracking-wider text-muted-foreground">
              Độ rộng đầu in nhiệt (ESC/POS Raster)
            </span>
            <div className="flex flex-wrap gap-2">
              {PAPER_WIDTH_OPTIONS.map((opt) => (
                <Button
                  key={opt.value}
                  type="button"
                  size="sm"
                  disabled={!canEdit}
                  variant={config.paperWidthDots === opt.value ? 'default' : 'outline'}
                  data-testid={`printer-width-${opt.value}`}
                  onClick={() => updateConfig({ paperWidthDots: opt.value })}
                  className="h-auto max-w-full whitespace-normal break-words py-2 text-xs"
                >
                  {opt.label}
                </Button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <span className="block text-xs font-bold uppercase tracking-wider text-muted-foreground">
              Két đựng tiền mặt (Cổng số 5 RJ11 24V sau máy in iTP6)
            </span>
            <label className="flex min-h-9 cursor-pointer items-start gap-2.5 py-1 text-xs font-medium text-foreground">
              <Checkbox
                disabled={!canEdit}
                data-testid="printer-cash-drawer-kick-checkbox"
                checked={config.cashDrawerKick}
                onCheckedChange={(checked) =>
                  updateConfig({ cashDrawerKick: Boolean(checked) })
                }
                className="mt-0.5"
              />
              <span>
                Tự động phát xung <code>ESC p</code> bung ngăn kéo đựng tiền khi in Hoá đơn Thanh toán có thu Tiền mặt (<code>CASH</code> / <code>SPLIT</code>).
              </span>
            </label>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="printer-left-margin-mm"
              className="block text-xs font-bold uppercase tracking-wider text-muted-foreground"
            >
              Hiệu chỉnh lề trái (0–8 mm)
            </label>
            <Input
              id="printer-left-margin-mm"
              data-testid="input-printer-left-margin-mm"
              disabled={!canEdit}
              type="number"
              min={0}
              max={8}
              step={0.5}
              value={config.leftMarginMm}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v)) {
                  updateConfig({ leftMarginMm: Math.max(0, Math.min(8, v)) });
                }
              }}
              className="h-9 max-w-[140px] font-mono text-xs"
            />
            <p className="text-[11px] text-muted-foreground">
              Mặc định 0mm để tiết kiệm giấy tối đa. Tăng nếu đầu in bị lệch sang trái.
            </p>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="printer-right-margin-mm"
              className="block text-xs font-bold uppercase tracking-wider text-muted-foreground"
            >
              Hiệu chỉnh lề phải (0–8 mm)
            </label>
            <Input
              id="printer-right-margin-mm"
              data-testid="input-printer-right-margin-mm"
              disabled={!canEdit}
              type="number"
              min={0}
              max={8}
              step={0.5}
              value={config.rightMarginMm}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v)) {
                  updateConfig({ rightMarginMm: Math.max(0, Math.min(8, v)) });
                }
              }}
              className="h-9 max-w-[140px] font-mono text-xs"
            />
            <p className="text-[11px] text-muted-foreground">
              Mặc định 0mm. Tăng nếu chữ bị cắt hụt ở mép phải.
            </p>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="printer-feed-lines-before-cut"
              className="block text-xs font-bold uppercase tracking-wider text-muted-foreground"
            >
              Đẩy giấy trước khi cắt (0–5 dòng)
            </label>
            <Input
              id="printer-feed-lines-before-cut"
              data-testid="input-printer-feed-lines-before-cut"
              disabled={!canEdit}
              type="number"
              min={0}
              max={5}
              step={1}
              value={config.feedLinesBeforeCut}
              onChange={(e) => {
                const v = Math.floor(Number(e.target.value));
                if (Number.isFinite(v)) {
                  updateConfig({ feedLinesBeforeCut: Math.max(0, Math.min(5, v)) });
                }
              }}
              className="h-9 max-w-[140px] font-mono text-xs"
            />
            <p className="text-[11px] text-muted-foreground">
              Mặc định 0 dòng. Tăng lên 1–2 nếu dao cắt lẹm vào dòng cuối phiếu.
            </p>
          </div>
        </div>

        {/* Contextual Config for BROWSER + Local Bridge (PC Windows / macOS) */}
        {config.driver === 'BROWSER' ? (
          <div
            data-testid="printer-local-bridge-config-box"
            className="space-y-3 rounded-lg border border-primary/30 bg-primary/5 p-3.5"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="space-y-1">
                <h4 className="text-sm font-bold text-foreground">
                  Cầu nối PC (Local Bridge) — Mở két độc lập &amp; In 1 chạm
                </h4>
                <p className="text-xs text-muted-foreground">
                  Chạy nền tại <code>127.0.0.1:40214</code> trên PC để mở két trực tiếp (0 tốn giấy) và tuỳ chọn in 1 chạm không hiện hộp thoại trình duyệt.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <label className="flex min-h-9 cursor-pointer items-start gap-2.5 rounded-md border bg-background/80 p-2.5 text-xs font-medium text-foreground">
                <Checkbox
                  disabled={!canEdit}
                  data-testid="local-bridge-enabled-checkbox"
                  checked={config.localBridgeEnabled}
                  onCheckedChange={(checked) => {
                    const enabled = Boolean(checked);
                    updateConfig({
                      localBridgeEnabled: enabled,
                      ...(enabled ? {} : { localBridgeSilentPrint: false }),
                    });
                  }}
                  className="mt-0.5"
                />
                <span>
                  <strong>Bật Cầu nối PC (Local Bridge)</strong> cho mở két độc lập &amp; tự bung két khi thu tiền mặt/kết hợp.
                </span>
              </label>

              <label
                className={cn(
                  'flex min-h-9 items-start gap-2.5 rounded-md border bg-background/80 p-2.5 text-xs font-medium text-foreground',
                  !canEdit || !config.localBridgeEnabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer',
                )}
              >
                <Checkbox
                  disabled={!canEdit || !config.localBridgeEnabled}
                  data-testid="local-bridge-silent-print-checkbox"
                  checked={config.localBridgeSilentPrint}
                  onCheckedChange={(checked) =>
                    updateConfig({ localBridgeSilentPrint: Boolean(checked) })
                  }
                  className="mt-0.5"
                />
                <span>
                  <strong>In 1 chạm không hiện hộp thoại qua Local Bridge</strong> (gửi trực tiếp ESC/POS, không cần cờ <code>--kiosk-printing</code>; tắt để dùng <code>window.print()</code>).
                </span>
              </label>
            </div>

            {config.localBridgeEnabled ? (
              <div className="space-y-3 rounded-md border bg-background/90 p-3">
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  <div className="space-y-1">
                    <label
                      htmlFor="local-bridge-url-input"
                      className="block text-xs font-semibold text-foreground"
                    >
                      Địa chỉ Cầu nối PC (Loopback)
                    </label>
                    <Input
                      id="local-bridge-url-input"
                      data-testid="input-local-bridge-url"
                      disabled={!canEdit}
                      value={config.localBridgeUrl}
                      onChange={(e) => updateConfig({ localBridgeUrl: e.target.value })}
                      placeholder="http://127.0.0.1:40214"
                      className="font-mono text-xs"
                    />
                    {!isBridgeUrlValid ? (
                      <p
                        data-testid="local-bridge-url-error"
                        className="text-[11px] font-medium text-destructive"
                      >
                        Chỉ cho phép URL loopback http://127.0.0.1:&lt;cổng&gt; hoặc http://localhost:&lt;cổng&gt;.
                      </p>
                    ) : null}
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="local-bridge-token-input"
                      className="block text-xs font-semibold text-foreground"
                    >
                      Token cục bộ (<code>X-Bridge-Token</code>)
                    </label>
                    <div className="flex items-center gap-1.5">
                      <Input
                        id="local-bridge-token-input"
                        data-testid="input-local-bridge-token"
                        type={showBridgeToken ? 'text' : 'password'}
                        disabled={!canEdit}
                        maxLength={MAX_LOCAL_BRIDGE_TOKEN_LENGTH}
                        value={localBridgeToken}
                        onChange={(e) => setLocalBridgeToken(e.target.value)}
                        placeholder="Dán token từ bridge-config.json"
                        className="font-mono text-xs"
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        data-testid="btn-toggle-local-bridge-token"
                        aria-label={showBridgeToken ? 'Ẩn token' : 'Hiện token'}
                        onClick={() => setShowBridgeToken((v) => !v)}
                        className="h-9 w-9 shrink-0"
                      >
                        {showBridgeToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </Button>
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      Chỉ lưu trên trình duyệt này, tự động giữ khi đăng xuất và <strong>không nằm trong file Xuất JSON</strong>.
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    data-testid="btn-check-local-bridge-health"
                    disabled={isCheckingBridge}
                    onClick={() => void handleCheckBridgeHealth()}
                    className="h-8 gap-1.5 text-xs font-semibold"
                  >
                    {isCheckingBridge ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <CheckCircle2 className="h-3.5 w-3.5" />
                    )}
                    <span>Kiểm tra kết nối</span>
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    data-testid="btn-fetch-local-bridge-printers"
                    disabled={isLoadingBridgePrinters}
                    onClick={() => void handleFetchBridgePrinters()}
                    className="h-8 gap-1.5 text-xs font-semibold"
                  >
                    {isLoadingBridgePrinters ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="h-3.5 w-3.5" />
                    )}
                    <span>Tải danh sách máy in</span>
                  </Button>
                </div>

                {bridgeCheckNote ? (
                  <p
                    data-testid="local-bridge-check-note"
                    className={cn(
                      'rounded-md border px-2.5 py-1.5 text-xs font-medium',
                      bridgeCheckNote.tone === 'error'
                        ? 'border-destructive/40 bg-destructive/10 text-destructive'
                        : bridgeCheckNote.tone === 'success'
                          ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
                          : 'border-border bg-muted/40 text-foreground',
                    )}
                  >
                    {bridgeCheckNote.text}
                  </p>
                ) : null}

                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  <div className="space-y-1.5">
                    <span className="block text-xs font-semibold text-foreground">
                      Đích nhận lệnh của Cầu nối PC
                    </span>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        size="sm"
                        disabled={!canEdit}
                        variant={config.localBridgeTargetType === 'OS_PRINTER' ? 'default' : 'outline'}
                        data-testid="local-bridge-target-OS_PRINTER"
                        onClick={() => updateConfig({ localBridgeTargetType: 'OS_PRINTER' })}
                        className="h-8 text-xs font-semibold"
                      >
                        Máy in Windows / macOS (USB)
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        disabled={!canEdit}
                        variant={config.localBridgeTargetType === 'LAN_TCP' ? 'default' : 'outline'}
                        data-testid="local-bridge-target-LAN_TCP"
                        onClick={() => updateConfig({ localBridgeTargetType: 'LAN_TCP' })}
                        className="h-8 text-xs font-semibold"
                      >
                        Máy in LAN nội bộ (:9100)
                      </Button>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <span className="block text-xs font-semibold text-foreground">
                      Chân kích két RJ11 (<code>ESC p</code>)
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {(
                        [
                          { pin: 0, label: 'Pin 2 (Mặc định)' },
                          { pin: 1, label: 'Pin 5' },
                          { pin: 2, label: 'Cả Pin 2 & 5' },
                        ] as ReadonlyArray<{ pin: LocalBridgePin; label: string }>
                      ).map((opt) => (
                        <Button
                          key={opt.pin}
                          type="button"
                          size="sm"
                          disabled={!canEdit}
                          variant={config.localBridgePin === opt.pin ? 'default' : 'outline'}
                          data-testid={`local-bridge-pin-${opt.pin}`}
                          onClick={() => updateConfig({ localBridgePin: opt.pin })}
                          className="h-8 text-xs"
                        >
                          {opt.label}
                        </Button>
                      ))}
                    </div>
                  </div>
                </div>

                {config.localBridgeTargetType === 'OS_PRINTER' ? (
                  <div className="space-y-2">
                    <label
                      htmlFor="local-bridge-printer-name-input"
                      className="block text-xs font-semibold text-foreground"
                    >
                      Tên máy in trong Windows / macOS
                    </label>
                    <Input
                      id="local-bridge-printer-name-input"
                      data-testid="input-local-bridge-printer-name"
                      disabled={!canEdit}
                      maxLength={120}
                      value={config.localBridgePrinterName}
                      onChange={(e) => updateConfig({ localBridgePrinterName: e.target.value })}
                      placeholder="Vd: Sapo SPR02 (XP-80C)"
                      className="font-mono text-xs"
                    />
                    {bridgePrinters.length > 0 ? (
                      <div
                        data-testid="local-bridge-printers-list"
                        className="flex flex-wrap gap-1.5 pt-0.5"
                      >
                        {bridgePrinters.map((printerName) => (
                          <Button
                            key={printerName}
                            type="button"
                            size="sm"
                            disabled={!canEdit}
                            variant={config.localBridgePrinterName === printerName ? 'default' : 'outline'}
                            data-testid={`local-bridge-printer-chip-${printerName}`}
                            onClick={() => updateConfig({ localBridgePrinterName: printerName })}
                            className="h-7 text-[11px]"
                          >
                            {printerName}
                          </Button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div className="space-y-1 sm:col-span-2">
                      <label
                        htmlFor="local-bridge-lan-host-input"
                        className="block text-xs font-semibold text-foreground"
                      >
                        IP nội bộ máy in LAN (từ PC)
                      </label>
                      <Input
                        id="local-bridge-lan-host-input"
                        data-testid="input-local-bridge-lan-host"
                        disabled={!canEdit}
                        value={config.localBridgeLanHost}
                        onChange={(e) => updateConfig({ localBridgeLanHost: e.target.value })}
                        placeholder="192.168.1.200"
                        className="font-mono text-xs"
                      />
                      {!isBridgeLanHostValid ? (
                        <p className="text-[11px] font-medium text-destructive">
                          Chỉ cho phép IP mạng nội bộ LAN (192.168.x.x, 10.x.x.x, 172.16-31.x.x hoặc 127.0.0.1).
                        </p>
                      ) : null}
                    </div>
                    <div className="space-y-1">
                      <label
                        htmlFor="local-bridge-lan-port-input"
                        className="block text-xs font-semibold text-foreground"
                      >
                        Cổng TCP LAN
                      </label>
                      <Input
                        id="local-bridge-lan-port-input"
                        data-testid="input-local-bridge-lan-port"
                        disabled={!canEdit}
                        type="number"
                        min={1}
                        max={65535}
                        value={config.localBridgeLanPort}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          if (Number.isInteger(val) && val >= 1 && val <= 65535) {
                            updateConfig({ localBridgeLanPort: val });
                          }
                        }}
                        className="font-mono text-xs"
                      />
                    </div>
                  </div>
                )}

                <div
                  data-testid="local-bridge-setup-guide"
                  className="rounded-md border bg-muted/20 p-2.5 text-xs leading-relaxed text-muted-foreground"
                >
                  <p className="font-bold text-foreground">
                    Hướng dẫn cài đặt nhanh 1 lần trên PC (Windows 11 / macOS):
                  </p>
                  <ol className="mt-1 list-decimal space-y-1 pl-4">
                    <li>
                      Trên laptop Windows 11, mở PowerShell tại thư mục dự án và chạy:{' '}
                      <code className="break-all rounded bg-muted px-1 py-0.5 text-[11px] text-foreground">
                        powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\cash-drawer-bridge\install-windows-startup.ps1
                      </code>{' '}
                      (không cần quyền Admin; trên macOS chạy{' '}
                      <code className="break-all rounded bg-muted px-1 py-0.5 text-[11px] text-foreground">
                        node scripts/cash-drawer-bridge/server.mjs --print-config
                      </code>
                      ).
                    </li>
                    <li>
                      Dán <strong>URL</strong> (<code>http://127.0.0.1:40214</code>) và <strong>Token</strong> vào 2 ô phía trên ➔ bấm <strong>Kiểm tra kết nối</strong> &amp; <strong>Tải danh sách máy in</strong> ➔ chọn đúng máy in (vd: <code>Sapo SPR02 (XP-80C)</code>).
                    </li>
                    <li>
                      <strong>Lưu ý trình duyệt Chrome/Edge lần đầu:</strong> Khi mở từ <code>https://pos.anvattran.com</code>, nếu trình duyệt hỏi quyền truy cập thiết bị trên mạng cục bộ (<em>Local / Private Network Access</em>), hãy bấm <strong>Cho phép (Allow)</strong> để gửi lệnh xuống <code>127.0.0.1:40214</code>.
                    </li>
                  </ol>
                </div>

                <div className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs text-amber-800 dark:text-amber-200">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <p>
                    <strong>Lưu ý Windows Driver (Sapo SPR02 / XP-80C):</strong> Hãy đặt <code>Cash Select</code> về <strong>No Cash Drawer</strong> trong <em>Printer Properties → Device Settings</em> để két không tự bung nhầm khi in phiếu bếp/tạm tính và không bị bung 2 lần.
                  </p>
                </div>
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Contextual Config for RAWBT_USB (Android USB / Wi-Fi / LAN) */}
        {config.driver === 'RAWBT_USB' ? (
          <div
            data-testid="printer-rawbt-usb-config-box"
            className="space-y-3 rounded-lg border border-primary/30 bg-primary/5 p-3.5"
          >
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div className="space-y-1">
                <label
                  htmlFor="rawbt-ws-url-input"
                  className="block text-xs font-semibold text-foreground"
                >
                  Địa chỉ WebSocket nội bộ của RawBT trên máy Android POS
                </label>
                <Input
                  id="rawbt-ws-url-input"
                  data-testid="input-rawbt-ws-url"
                  disabled={!canEdit}
                  value={config.rawbtWsUrl}
                  onChange={(e) => updateConfig({ rawbtWsUrl: e.target.value })}
                  placeholder="ws://127.0.0.1:40213/"
                  className="font-mono text-xs"
                />
              </div>

              <div className="flex items-end pb-1">
                <label className="flex min-h-9 cursor-pointer items-start gap-2.5 py-1 text-xs font-medium text-foreground">
                  <Checkbox
                    disabled={!canEdit}
                    data-testid="rawbt-fallback-intent-checkbox"
                    checked={config.rawbtFallbackToIntent}
                    onCheckedChange={(checked) =>
                      updateConfig({ rawbtFallbackToIntent: Boolean(checked) })
                    }
                    className="mt-0.5"
                  />
                  <span>
                    Tự động fallback sang <code>rawbt:base64,...</code> (Android URI Intent) nếu dịch vụ WebSocket nền chưa bật.
                  </span>
                </label>
              </div>
            </div>

            <Tabs defaultValue="usb" className="w-full">
              <TabsList className="grid w-full max-w-[420px] grid-cols-2">
                <TabsTrigger
                  value="usb"
                  data-testid="rawbt-guide-tab-usb"
                  className="text-xs font-semibold"
                >
                  Cáp USB
                </TabsTrigger>
                <TabsTrigger
                  value="wifi"
                  data-testid="rawbt-guide-tab-wifi"
                  className="text-xs font-semibold"
                >
                  Wi-Fi / LAN không dây
                </TabsTrigger>
              </TabsList>

              <TabsContent
                value="usb"
                data-testid="rawbt-guide-panel-usb"
                className="mt-2 rounded-md border bg-background/90 p-3 text-xs leading-relaxed text-muted-foreground"
              >
                <p className="font-bold text-foreground">
                  Hướng dẫn kết nối 1 lần trên máy POS iMin D3-505 (Android 11) + Máy in iPOS.vn iTP6 (Cáp USB):
                </p>
                <ol className="mt-1 list-decimal space-y-0.5 pl-4">
                  <li>
                    Kiểm tra mặt sau máy in <strong>iPOS iTP6</strong>: Cổng số 1 cắm nguồn <code>24V</code>, Cổng số 3 (USB vuông) cắm cáp USB vào máy <strong>iMin D3-505</strong>, Cổng số 5 (RJ11 ngoài cùng bên phải) cắm dây xuống két tiền.
                  </li>
                  <li>
                    Cài ứng dụng <strong>RawBT Print Service</strong> trên máy <code>iMin D3-505</code> ➔ Mở RawBT chọn <strong>Connection method: USB</strong> ➔ Chọn thiết bị USB <code>iTP6 / POS80</code> và tích chọn <em>Luôn mở cho thiết bị USB này</em>.
                  </li>
                  <li>
                    Bấm nút <strong>In phiếu kiểm tra kết nối (80mm)</strong> hoặc <strong>Test bung két tiền (RJ11)</strong> bên dưới để nghiệm thu.
                  </li>
                </ol>
              </TabsContent>

              <TabsContent
                value="wifi"
                data-testid="rawbt-guide-panel-wifi"
                className="mt-2 space-y-2 rounded-md border bg-background/90 p-3 text-xs leading-relaxed text-muted-foreground"
              >
                <p className="font-bold text-foreground">
                  Hướng dẫn kết nối 1 lần bằng Wi-Fi / LAN qua RawBT (dành cho máy in nhiệt hỗ trợ Wi-Fi hoặc cắm dây LAN vào router):
                </p>
                <ol className="list-decimal space-y-0.5 pl-4">
                  <li>
                    Xác nhận máy in hỗ trợ Wi-Fi: tắt máy in ➔ giữ nút <code>FEED</code> rồi bật nguồn để in trang tự kiểm tra (Self-test), kiểm tra có mục <code>WLAN / Wi-Fi</code>. (Nếu máy in chỉ có cổng LAN RJ45, có thể cắm dây mạng từ máy in vào router Wi-Fi của quán rồi dùng tương tự.)
                  </li>
                  <li>
                    Dùng phần mềm cấu hình của hãng hoặc trang web cấu hình của máy in để kết nối máy in vào <strong>mạng Wi-Fi của quán</strong> (ưu tiên băng tần <code>2.4GHz</code> — phần lớn máy in nhiệt không hỗ trợ <code>5GHz</code>).
                  </li>
                  <li>
                    Đặt <strong>IP tĩnh</strong> cho máy in (hoặc giữ cố định IP theo địa chỉ MAC trong router) để địa chỉ IP không đổi sau khi mất điện hay khởi động lại router.
                  </li>
                  <li>
                    In lại trang Self-test để xem IP máy in ➔ trên máy Android, mở <strong>RawBT Print Service</strong> ➔ chọn <strong>Connection method: Network (Wi-Fi / LAN)</strong> ➔ nhập địa chỉ IP và cổng <code>9100</code>.
                  </li>
                  <li>
                    Đảm bảo đang chọn chế độ <strong>RawBT trên Android</strong> ở trên, rồi bấm <strong>In phiếu kiểm tra kết nối (80mm)</strong> và <strong>Test bung két tiền (RJ11)</strong> để nghiệm thu.
                  </li>
                </ol>
                <p className="text-[11px] text-emerald-700 dark:text-emerald-300">
                  Lưu ý: Lệnh in do RawBT trên máy Android gửi thẳng trong mạng Wi-Fi của quán nên hoạt động bình thường ngay cả khi máy chủ POS chạy trên VPS.
                </p>
              </TabsContent>
            </Tabs>
          </div>
        ) : null}

        {/* Contextual Config for LAN_ESCPOS (Server-side TCP Port 9100) */}
        {config.driver === 'LAN_ESCPOS' ? (
          <div
            data-testid="printer-lan-escpos-config-box"
            className="space-y-3 rounded-lg border border-primary/30 bg-primary/5 p-3.5"
          >
            <div
              data-testid="printer-lan-server-vps-warning"
              className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs text-amber-800 dark:text-amber-200"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <p>
                <strong>Lưu ý hạ tầng:</strong> Chế độ này chỉ dùng được khi máy chủ POS (<code>api-server</code>) đặt tại quán. Hiện máy chủ ở VPS nên không kết nối tới IP nội bộ (<code>192.168.x.x</code>) của quán được — hãy dùng <strong>In qua Trình duyệt</strong> (PC/Laptop) hoặc <strong>RawBT trên Android (USB / Wi-Fi / LAN)</strong>.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="space-y-1 sm:col-span-2">
                <label
                  htmlFor="lan-printer-host-input"
                  className="block text-xs font-semibold text-foreground"
                >
                  Địa chỉ IP nội bộ (LAN) của máy in nhiệt
                </label>
                <Input
                  id="lan-printer-host-input"
                  data-testid="input-lan-printer-host"
                  disabled={!canEdit}
                  value={config.lanHost}
                  onChange={(e) => updateConfig({ lanHost: e.target.value })}
                  placeholder="192.168.1.200"
                  className="font-mono text-xs"
                />
                {!isLanHostValid ? (
                  <p
                    data-testid="lan-printer-host-error"
                    className="text-[11px] font-medium text-destructive"
                  >
                    Chỉ cho phép địa chỉ IP mạng nội bộ LAN (192.168.x.x, 10.x.x.x, 172.16-31.x.x hoặc 127.0.0.1).
                  </p>
                ) : null}
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="lan-printer-port-input"
                  className="block text-xs font-semibold text-foreground"
                >
                  Cổng TCP (Mặc định 9100)
                </label>
                <Input
                  id="lan-printer-port-input"
                  data-testid="input-lan-printer-port"
                  disabled={!canEdit}
                  type="number"
                  min={1}
                  max={65535}
                  value={config.lanPort}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    if (Number.isInteger(val) && val >= 1 && val <= 65535) {
                      updateConfig({ lanPort: val });
                    }
                  }}
                  className="font-mono text-xs"
                />
              </div>
            </div>
          </div>
        ) : null}
      </div>
      {/* Test Actions Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            data-testid="btn-test-thermal-print"
            onClick={handleTestThermalPrint}
            className="h-auto max-w-full whitespace-normal break-words gap-1.5 py-2 font-semibold"
          >
            <Printer className="h-3.5 w-3.5" />
            <span>In phiếu kiểm tra kết nối (80mm)</span>
          </Button>

          {canKickCashDrawer ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-testid="btn-test-cash-drawer-kick"
              disabled={isKickingDrawer}
              onClick={() => {
                if (confirmCashDrawerKick) {
                  drawerConfirm.ask({
                    title: 'Xác nhận mở két đựng tiền?',
                    description:
                      'Hệ thống sẽ gửi xung RJ11 mở ngăn kéo tiền mặt ngay lập tức trên máy in quầy này.',
                    confirmLabel: 'Mở két ngay',
                    onConfirm: () => {
                      void handleTestCashDrawerKick();
                    },
                  });
                  return;
                }
                void handleTestCashDrawerKick();
              }}
              className="h-auto max-w-full whitespace-normal break-words gap-1.5 py-2 font-semibold"
            >
              <Vault className="h-3.5 w-3.5" />
              <span>{confirmCashDrawerKick ? 'Mở két tiền (RJ11)' : 'Test bung két tiền (RJ11)'}</span>
            </Button>
          ) : null}
        </div>

        {lastPhysicalPrintResult ? (
          <span
            data-testid="printer-last-dispatch-badge"
            className="inline-flex items-center gap-1 rounded-md border bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-700 dark:text-emerald-300"
          >
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
            <span>
              Gói gần nhất: {lastPhysicalPrintResult.transport} ({lastPhysicalPrintResult.bytesSent} bytes)
            </span>
          </span>
        ) : null}
      </div>

      {statusNote || lastPhysicalPrintError ? (
        <div
          data-testid="printer-hardware-status-message"
          className={cn(
            'flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium',
            lastPhysicalPrintError || statusNote?.tone === 'error'
              ? 'border-destructive/40 bg-destructive/10 text-destructive'
              : statusNote?.tone === 'success'
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
                : 'border-border bg-muted/40 text-foreground',
          )}
        >
          {lastPhysicalPrintError || statusNote?.tone === 'error' ? (
            <AlertTriangle className="h-4 w-4 shrink-0" />
          ) : (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          )}
          <span>{lastPhysicalPrintError ?? statusNote?.text}</span>
        </div>
      ) : null}

      {confirmCashDrawerKick ? (
        <TouchConfirmDialog request={drawerConfirm.request} onClose={drawerConfirm.close} />
      ) : null}

      <Dialog
        open={Boolean(pendingImport)}
        onOpenChange={(open) => {
          if (!open) setPendingImport(null);
        }}
      >
        <DialogContent data-testid="printer-import-preview-dialog" className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Xem trước cấu hình máy in sắp nhập</DialogTitle>
            <DialogDescription>
              Tên thiết bị hiện tại ({deviceLabel.trim() || 'Chưa đặt tên'}) trên máy này sẽ được giữ nguyên.
            </DialogDescription>
          </DialogHeader>

          {pendingImport ? (
            <div className="max-h-64 space-y-2 overflow-y-auto rounded-lg border bg-muted/20 p-3 text-xs">
              {pendingImport.diffs.length === 0 ? (
                <p className="text-muted-foreground">
                  File JSON giống hệt cấu hình hiện tại trên thiết bị này.
                </p>
              ) : (
                <ul className="space-y-1.5">
                  {pendingImport.diffs.map((item) => (
                    <li
                      key={item.key}
                      className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border/50 pb-1 last:border-b-0 last:pb-0"
                    >
                      <span className="font-semibold text-foreground">{item.label}</span>
                      <span className="font-mono text-[11px] text-muted-foreground">
                        {item.from} ➔ <strong className="text-foreground">{item.to}</strong>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : null}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              data-testid="btn-cancel-import-printer-config"
              onClick={() => setPendingImport(null)}
            >
              Huỷ
            </Button>
            <Button
              type="button"
              data-testid="btn-confirm-import-printer-config"
              onClick={handleConfirmImport}
            >
              Xác nhận áp dụng
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
