import * as React from 'react';
import { Copy, MapPin, RefreshCw, Wifi } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { useAppMessages } from '@/hooks/use-app-messages';
import type { QrSecurityBlockState } from '../hooks/use-qr-order-security';

async function copyTextWithFallback(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback for restricted/in-app WebViews.
    }
  }
  if (typeof document === 'undefined' || !document.body) {
    return false;
  }
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.top = '-9999px';
  textarea.style.left = '-9999px';
  document.body.appendChild(textarea);
  textarea.focus();
  textarea.select();
  textarea.setSelectionRange(0, text.length);
  let copied = false;
  try {
    copied = typeof document.execCommand === 'function' && document.execCommand('copy');
  } catch {
    copied = false;
  } finally {
    document.body.removeChild(textarea);
  }
  return copied;
}

/** Renders the full-screen notice when the scanned QR token has been rotated. */
export function QrRotatedLockScreen() {
  const { resolveMessage } = useAppMessages();
  const rotatedCopy = resolveMessage('qr.lock.qrRotated');

  return (
    <div
      data-testid="qr-rotated-lock-screen"
      className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center bg-background p-4 sm:p-6 text-center text-foreground"
    >
      <div className="w-full rounded-2xl border bg-card p-4 sm:p-6 shadow-md space-y-4">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-600 dark:text-amber-400">
          <RefreshCw className="h-7 w-7" />
        </div>
        <div className="space-y-1.5">
          <h1 className="text-xl font-bold text-foreground break-words">{rotatedCopy.title}</h1>
          <p className="text-sm sm:text-[15px] text-muted-foreground leading-relaxed break-words">
            {rotatedCopy.description}
          </p>
        </div>
      </div>
    </div>
  );
}

interface QrSecurityLockScreenProps {
  securityBlock: QrSecurityBlockState;
  gpsErrorMsg: string | null;
  isLocatingGuestGps: boolean;
  onRequestGuestGps: () => void;
  onRetryMenu: () => void;
}

/** Renders the store Wi-Fi credential prompt and/or GPS geofence verification gate. */
export function QrSecurityLockScreen({
  securityBlock,
  gpsErrorMsg,
  isLocatingGuestGps,
  onRequestGuestGps,
  onRetryMenu,
}: QrSecurityLockScreenProps) {
  const { notify } = useAppMessages();
  const [copyErrorMsg, setCopyErrorMsg] = React.useState<string | null>(null);
  const isWifiBlock = securityBlock.code === 'QR_WIFI_REQUIRED';

  return (
    <div
      data-testid={isWifiBlock ? 'qr-wifi-lock-screen' : 'qr-geo-lock-screen'}
      className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center bg-background p-4 sm:p-6 text-center text-foreground"
    >
      <div className="w-full rounded-2xl border bg-card p-4 sm:p-6 shadow-md space-y-4">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-rose-600/10 text-rose-600 dark:bg-rose-500/20 dark:text-rose-400">
          {isWifiBlock ? <Wifi className="h-7 w-7" /> : <MapPin className="h-7 w-7" />}
        </div>

        <div className="space-y-1.5">
          <h1 className="text-xl font-bold text-foreground break-words">{securityBlock.title}</h1>
          <p className="text-sm sm:text-[15px] text-muted-foreground leading-relaxed break-words">
            {securityBlock.message}
          </p>
        </div>

        {(securityBlock.wifiSsid || securityBlock.wifiPassword) && (
          <div className="rounded-xl border bg-muted/50 p-3.5 text-left space-y-2">
            <div className="text-[13px] font-semibold uppercase tracking-wider text-muted-foreground">
              Thông tin Wi-Fi tại quán
            </div>
            {securityBlock.wifiSsid ? (
              <div className="flex flex-wrap items-center justify-between gap-2 text-[15px]">
                <span className="text-muted-foreground">Tên Wi-Fi:</span>
                <span
                  data-testid="qr-lock-wifi-ssid"
                  className="font-bold text-foreground break-all"
                >
                  {securityBlock.wifiSsid}
                </span>
              </div>
            ) : null}
            {securityBlock.wifiPassword ? (
              <div className="flex flex-wrap items-center justify-between gap-2 text-[15px]">
                <span className="text-muted-foreground">Mật khẩu:</span>
                <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                  <code
                    data-testid="qr-lock-wifi-password"
                    className="rounded bg-background px-2.5 py-0.5 font-mono font-bold text-foreground border break-all"
                  >
                    {securityBlock.wifiPassword}
                  </code>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    data-testid="qr-copy-wifi-password-btn"
                    onClick={async () => {
                      if (!securityBlock.wifiPassword) return;
                      const copied = await copyTextWithFallback(securityBlock.wifiPassword);
                      if (copied) {
                        setCopyErrorMsg(null);
                        notify('qr.lock.wifiPasswordCopiedToast', { variant: 'success' });
                      } else {
                        setCopyErrorMsg('Không thể tự động sao chép — vui lòng chạm giữ vào mật khẩu để sao chép thủ công.');
                      }
                    }}
                    className="h-10 px-3 text-[13px] gap-1 shrink-0"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    Chép
                  </Button>
                </div>
              </div>
            ) : null}
            {copyErrorMsg ? (
              <p className="text-xs font-medium text-amber-800 dark:text-amber-300">
                {copyErrorMsg}
              </p>
            ) : null}
          </div>
        )}

        {gpsErrorMsg ? (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs font-medium text-rose-700 dark:text-rose-300">
            {gpsErrorMsg}
          </div>
        ) : null}

        <div className="flex flex-col gap-2 pt-1">
          {!isWifiBlock ? (
            <Button
              type="button"
              data-testid="qr-verify-gps-btn"
              disabled={isLocatingGuestGps}
              onClick={onRequestGuestGps}
              className="w-full min-h-11 h-auto py-2.5 px-3 font-bold gap-2 bg-sky-700 hover:bg-sky-800 text-white whitespace-normal text-center leading-snug"
            >
              <MapPin className="h-4 w-4 shrink-0" />
              <span>
                {isLocatingGuestGps
                  ? 'Đang kiểm tra vị trí...'
                  : 'Xác nhận vị trí tại quán để mở thực đơn'}
              </span>
            </Button>
          ) : null}

          <Button
            type="button"
            variant={isWifiBlock ? 'default' : 'outline'}
            data-testid="qr-retry-wifi-btn"
            onClick={onRetryMenu}
            className="w-full min-h-11 h-auto py-2.5 px-3 font-bold gap-2 whitespace-normal text-center leading-snug"
          >
            <RefreshCw className="h-4 w-4 shrink-0" />
            <span>{isWifiBlock ? 'Đã kết nối Wi-Fi — Thử lại ngay' : 'Tải lại thực đơn'}</span>
          </Button>
        </div>
      </div>
    </div>
  );
}
