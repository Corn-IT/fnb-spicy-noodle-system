import type { OrderStatus, PublicMenuActiveOrder } from '@fnb/shared';
import { AlertTriangle, CheckCircle2, Monitor, Moon, RefreshCw, ShoppingBag, Sun, X } from 'lucide-react';
import * as React from 'react';

import { StoreBrandLogo } from '@/components/store-brand-logo';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useAppMessages } from '@/hooks/use-app-messages';
import { cn } from '@/utils/cn';
import type { QrEndedState, QrEphemeralNotice } from '../hooks/use-qr-session-socket';
import type { QrGuestThemeChoice } from '../utils/qr-theme-storage';

interface QrOrderHeaderProps {
  qrLogoUrl: string | null | undefined;
  qrStoreName: string;
  qrSubtitle: string | undefined;
  resolvedTableName: string;
  welcomeMessage: string | undefined;
  isTakeaway: boolean;
  isReconnecting: boolean;
  ephemeralNotices: QrEphemeralNotice[];
  endedState: QrEndedState | null;
  addonAutoCancelNotice: string | null;
  activeOrder: PublicMenuActiveOrder | null;
  activeOrderId: number | null;
  orderStatus: OrderStatus | null;
  effectiveQrPreference?: QrGuestThemeChoice;
  effectiveQrTheme?: 'light' | 'dark';
  systemMode?: 'light' | 'dark';
  onChangeGuestTheme?: (choice: QrGuestThemeChoice) => void;
  onDismissEphemeralNotice: (id: string) => void;
  onStartNewOrderSession: () => void;
  onDismissAddonAutoCancelNotice: () => void;
}

const GUEST_THEME_OPTIONS: ReadonlyArray<{
  value: QrGuestThemeChoice;
  label: string;
  icon: typeof Sun;
}> = [
  { value: 'light', label: 'Sáng dịu mắt', icon: Sun },
  { value: 'dark', label: 'Tối (Dark)', icon: Moon },
  { value: 'system', label: 'Theo thiết bị', icon: Monitor },
];

/** Sticky header displaying store branding, table/takeaway banner, and realtime status notices. */
export function QrOrderHeader({
  qrLogoUrl,
  qrStoreName,
  qrSubtitle,
  resolvedTableName,
  welcomeMessage,
  isTakeaway,
  isReconnecting,
  ephemeralNotices,
  endedState,
  addonAutoCancelNotice,
  activeOrder,
  activeOrderId,
  orderStatus,
  effectiveQrPreference = 'system',
  effectiveQrTheme = 'light',
  systemMode = 'light',
  onChangeGuestTheme,
  onDismissEphemeralNotice,
  onStartNewOrderSession,
  onDismissAddonAutoCancelNotice,
}: QrOrderHeaderProps) {
  const [themeOpen, setThemeOpen] = React.useState(false);
  const { resolveMessage } = useAppMessages();
  const hasStickyLiveNotice =
    isReconnecting ||
    ephemeralNotices.length > 0 ||
    Boolean(endedState) ||
    Boolean(addonAutoCancelNotice);

  return (
    <>
      <header className="sticky top-0 z-30 border-b bg-card/95 px-3 sm:px-4 py-2 sm:py-2.5 shadow-xs backdrop-blur-md">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <StoreBrandLogo
              src={qrLogoUrl}
              storeName={qrStoreName}
              testId="qr-brand-logo"
              className="h-9 w-9 sm:h-10 sm:w-10 shrink-0 rounded-xl shadow-xs"
              fallbackClassName="text-sm"
            />
            <div className="min-w-0">
              <h1 className="text-sm sm:text-base font-bold leading-snug text-foreground break-words">
                {qrStoreName}
              </h1>
              {qrSubtitle ? (
                <p className="text-[11px] sm:text-xs font-medium leading-snug text-muted-foreground break-words">
                  {qrSubtitle}
                </p>
              ) : null}
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {onChangeGuestTheme ? (
              <Popover open={themeOpen} onOpenChange={setThemeOpen}>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    data-testid="qr-theme-switcher-btn"
                    aria-label="Đổi giao diện Sáng hoặc Tối"
                    title="Giao diện Sáng/Tối"
                    className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-border/80 bg-background/80 text-foreground shadow-2xs transition-colors hover:bg-muted touch-manipulation"
                  >
                    {effectiveQrPreference === 'system' ? (
                      <Monitor className="h-4 w-4" />
                    ) : effectiveQrTheme === 'dark' ? (
                      <Moon className="h-4 w-4" />
                    ) : (
                      <Sun className="h-4 w-4" />
                    )}
                  </button>
                </PopoverTrigger>
                <PopoverContent align="end" className="w-52 p-2">
                  <div className="space-y-1" data-testid="qr-theme-switcher-menu">
                    <p className="px-2 py-1 text-[11px] font-semibold text-muted-foreground">
                      Giao diện hiển thị
                    </p>
                    {GUEST_THEME_OPTIONS.map((option) => {
                      const Icon = option.icon;
                      const selected = effectiveQrPreference === option.value;
                      return (
                        <button
                          key={option.value}
                          type="button"
                          data-testid={`qr-guest-theme-${option.value}`}
                          aria-pressed={selected}
                          onClick={() => {
                            onChangeGuestTheme(option.value);
                            setThemeOpen(false);
                          }}
                          className={cn(
                            'flex min-h-10 w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-semibold transition-colors',
                            selected
                              ? 'bg-primary text-primary-foreground'
                              : 'text-foreground hover:bg-muted',
                          )}
                        >
                          <span className="flex items-center gap-2">
                            <Icon className="h-3.5 w-3.5 shrink-0" />
                            <span>{option.label}</span>
                          </span>
                          {option.value === 'system' ? (
                            <span className="text-[10px] opacity-80">
                              {systemMode === 'dark' ? 'Tối' : 'Sáng'}
                            </span>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                </PopoverContent>
              </Popover>
            ) : null}
            <Badge
              data-testid="qr-table-header"
              className="h-8 px-3 sm:px-3.5 py-0 rounded-lg bg-primary text-xs sm:text-sm font-bold text-primary-foreground shadow-xs"
            >
              {resolvedTableName}
            </Badge>
          </div>
        </div>

        {hasStickyLiveNotice ? (
          <div className="mt-2 space-y-1.5">
            {isReconnecting ? (
              <div
                data-testid="qr-reconnecting-indicator"
                role="status"
                aria-live="polite"
                className="flex items-center gap-2 rounded-lg border border-amber-500/50 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-950 dark:border-amber-500/40 dark:bg-amber-950/70 dark:text-amber-100"
              >
                <RefreshCw className="h-3.5 w-3.5 shrink-0 animate-spin text-amber-600 dark:text-amber-400" />
                <span>{resolveMessage('qr.notice.reconnecting').title}</span>
              </div>
            ) : null}

            {ephemeralNotices.length > 0 ? (
              <div
                data-testid="qr-realtime-notice-stack"
                aria-live="polite"
                className="space-y-1.5"
              >
                {ephemeralNotices.map((notice) => (
                  <div
                    key={notice.id}
                    data-testid="qr-realtime-notice"
                    role="status"
                    className={cn(
                      'flex items-center justify-between gap-2 rounded-lg border pl-3 pr-1 py-1 text-xs font-semibold',
                      notice.variant === 'warning'
                        ? 'border-amber-500/50 bg-amber-50 text-amber-950 dark:border-amber-500/40 dark:bg-amber-950/70 dark:text-amber-100'
                        : notice.variant === 'success'
                          ? 'border-emerald-500/50 bg-emerald-50 text-emerald-950 dark:border-emerald-500/40 dark:bg-emerald-950/70 dark:text-emerald-100'
                          : 'border-sky-500/50 bg-sky-50 text-sky-950 dark:border-sky-500/40 dark:bg-sky-950/70 dark:text-sky-100',
                    )}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <RefreshCw className="h-3.5 w-3.5 shrink-0" />
                      <span className="break-words">{notice.title}</span>
                    </div>
                    <button
                      type="button"
                      data-testid="qr-realtime-notice-dismiss"
                      onClick={() => onDismissEphemeralNotice(notice.id)}
                      aria-label="Đóng thông báo"
                      className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg hover:bg-black/5 dark:hover:bg-white/10 touch-manipulation"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>
            ) : null}

            {endedState ? (
              <div
                data-testid="qr-status-banner"
                role={endedState.kind === 'VOIDED' ? 'alert' : 'status'}
                aria-live={endedState.kind === 'VOIDED' ? 'assertive' : 'polite'}
                className={cn(
                  'flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs font-semibold',
                  endedState.kind === 'VOIDED'
                    ? 'border-red-500/60 bg-red-50 text-red-950 dark:border-red-500/40 dark:bg-red-950/70 dark:text-red-100'
                    : 'border-emerald-500/50 bg-emerald-50 text-emerald-950 dark:border-emerald-500/40 dark:bg-emerald-950/70 dark:text-emerald-100',
                )}
              >
                <div className="flex items-start gap-2 min-w-0 flex-1">
                  <CheckCircle2
                    className={cn(
                      'h-4 w-4 shrink-0 mt-0.5',
                      endedState.kind === 'VOIDED'
                        ? 'text-red-600 dark:text-red-400'
                        : 'text-emerald-600 dark:text-emerald-400',
                    )}
                  />
                  <div className="min-w-0 space-y-0.5">
                    <p className="break-words">
                      {endedState.title} ({endedState.kind === 'PAID' ? 'Đã thanh toán' : 'Đã huỷ'})
                    </p>
                    {endedState.reason ? (
                      <p className="text-[11px] font-medium opacity-90 break-words">
                        Lý do: {endedState.reason}
                      </p>
                    ) : null}
                  </div>
                </div>
                <Button
                  type="button"
                  size="sm"
                  data-testid="qr-new-order-btn"
                  onClick={onStartNewOrderSession}
                  className="h-11 px-3 rounded-lg bg-primary text-xs font-bold text-primary-foreground hover:bg-primary/90 shrink-0"
                >
                  Gọi đơn mới
                </Button>
              </div>
            ) : addonAutoCancelNotice ? (
              <div
                data-testid="qr-status-banner"
                role="alert"
                aria-live="assertive"
                className="flex items-center justify-between gap-2 rounded-lg border border-red-500/60 bg-red-50 pl-3 pr-1 py-1 text-xs font-semibold text-red-950 dark:border-red-500/40 dark:bg-red-950/70 dark:text-red-100"
              >
                <span className="break-words">{addonAutoCancelNotice}</span>
                <button
                  type="button"
                  data-testid="qr-status-dismiss-btn"
                  onClick={onDismissAddonAutoCancelNotice}
                  aria-label="Đóng thông báo"
                  className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg hover:bg-black/5 dark:hover:bg-white/10 touch-manipulation"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            ) : null}
          </div>
        ) : null}
      </header>

      <div className="border-b border-border/60 bg-background/85 backdrop-blur-xs px-3 sm:px-4 py-2 space-y-2">
        {welcomeMessage ? (
          <p
            data-testid="qr-welcome-message"
            className="rounded-lg border border-primary/25 bg-primary/5 px-3 py-1.5 text-xs font-medium text-foreground"
          >
            {welcomeMessage}
          </p>
        ) : null}

        {!isTakeaway ? (
          <div
            data-testid="qr-table-transfer-warning"
            className="flex items-center gap-2 rounded-lg border border-amber-500/70 bg-amber-500/15 px-3 py-1.5 text-xs font-bold text-amber-950 dark:border-amber-400/70 dark:bg-amber-950/70 dark:text-amber-100"
          >
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <span>{resolveMessage('qr.banner.tableMoveNotice').title}</span>
          </div>
        ) : (
          <div
            data-testid="qr-takeaway-mode-banner"
            className="flex items-center justify-between gap-2 rounded-lg border border-sky-500/40 bg-sky-500/10 px-3 py-1.5 text-xs font-semibold text-sky-900 dark:border-sky-400/40 dark:bg-sky-950/60 dark:text-sky-100"
          >
            <span className="flex items-center gap-1.5">
              <ShoppingBag className="h-3.5 w-3.5 shrink-0 text-sky-600 dark:text-sky-400" />
              Đặt món Mang về — Quầy sẽ gọi theo số thứ tự khi đơn sẵn sàng
            </span>
          </div>
        )}

        {!endedState &&
        !addonAutoCancelNotice &&
        ((activeOrder && (orderStatus === 'PENDING' || activeOrder.status === 'PENDING')) ||
          (activeOrderId !== null && orderStatus === 'PENDING')) ? (
          <div
            data-testid="qr-status-banner"
            role="status"
            aria-live="polite"
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-sky-500/50 bg-sky-50 px-3 py-2 text-xs font-semibold text-sky-950 dark:border-sky-500/40 dark:bg-sky-950/70 dark:text-sky-100"
          >
            <div className="flex items-center gap-2 min-w-0">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-sky-600 dark:text-sky-400" />
              <span>{resolveMessage('qr.status.orderPending').title} (Mới gọi món)</span>
            </div>
          </div>
        ) : null}
      </div>
    </>
  );
}
