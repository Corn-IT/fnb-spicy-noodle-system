import type { PublicMenuActiveOrder } from '@fnb/shared';
import { ClipboardList, CreditCard, RotateCcw } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { useAppMessages } from '@/hooks/use-app-messages';

interface QrDetachedCheckoutBannerProps {
  activeOrder: PublicMenuActiveOrder;
  resolvedTableName: string;
  onOpenPlacedOrders: () => void;
  onStartNewOrderSession: () => void;
}

/**
 * Banner shown to Guest A when their dine-in order has been detached from the table
 * for counter checkout (`tableSeatState === 'DETACHED'`). Keeps placed items read-only.
 */
export function QrDetachedCheckoutBanner({
  activeOrder,
  resolvedTableName,
  onOpenPlacedOrders,
  onStartNewOrderSession,
}: QrDetachedCheckoutBannerProps) {
  const { resolveMessage } = useAppMessages();
  const copy = resolveMessage('qr.status.orderDetached');

  return (
    <div
      data-testid="qr-detached-checkout-banner"
      role="status"
      aria-live="polite"
      className="rounded-2xl border-2 border-amber-500/60 bg-amber-50/90 p-3.5 shadow-sm space-y-2.5 dark:border-amber-500/50 dark:bg-amber-950/55"
    >
      <div className="flex items-start gap-2.5">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-600/15 text-amber-700 dark:text-amber-300">
          <CreditCard className="h-5 w-5" />
        </div>
        <div className="min-w-0 flex-1 space-y-0.5">
          <p className="text-[13px] sm:text-sm font-extrabold text-amber-950 dark:text-amber-100 leading-snug break-words">
            {copy.title}
          </p>
          <p className="text-xs text-amber-900/90 dark:text-amber-200/90 leading-relaxed break-words">
            {copy.description} ({resolvedTableName} • #{activeOrder.orderCode} •{' '}
            <span className="font-bold tabular-nums whitespace-nowrap">
              {activeOrder.totalAmount.toLocaleString('vi-VN')} đ
            </span>
            )
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <Button
          type="button"
          size="sm"
          variant="outline"
          data-testid="qr-detached-view-items-btn"
          onClick={onOpenPlacedOrders}
          className="min-h-10 flex-1 min-w-[130px] border-amber-600/50 bg-background/90 text-xs font-bold text-amber-900 hover:bg-background dark:text-amber-100"
        >
          <ClipboardList className="h-3.5 w-3.5 shrink-0" />
          <span>Xem món đã gọi</span>
        </Button>
        <Button
          type="button"
          size="sm"
          data-testid="qr-detached-new-order-btn"
          onClick={onStartNewOrderSession}
          className="min-h-10 flex-1 min-w-[130px] bg-primary text-xs font-bold text-primary-foreground hover:bg-primary/90"
        >
          <RotateCcw className="h-3.5 w-3.5 shrink-0" />
          <span>Gọi đơn mới</span>
        </Button>
      </div>
    </div>
  );
}
