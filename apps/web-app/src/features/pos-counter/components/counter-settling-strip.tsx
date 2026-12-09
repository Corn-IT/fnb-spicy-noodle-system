import type { PosOrderSummary } from '@fnb/shared';
import { AlertTriangle, Clock3, HandCoins } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { cn } from '@/utils/cn';

const AGING_ALERT_MINUTES = 10;

interface CounterSettlingStripProps {
  orders: PosOrderSummary[];
  selectedOrderId: number | null;
  nowMs?: number;
  variant?: 'desktop' | 'touch';
  onSelectOrder: (order: PosOrderSummary) => void;
}

function resolveWaitingMinutes(order: PosOrderSummary, nowMs: number): number {
  const baseIso = order.tableReleasedAt ?? order.createdAt;
  const parsed = Date.parse(baseIso);
  if (!Number.isFinite(parsed)) return 0;
  return Math.max(0, Math.floor((nowMs - parsed) / 60_000));
}

/**
 * Compact pinned zone showing dine-in bills detached from their physical tables
 * waiting for settlement at the counter. Stays completely hidden when empty.
 */
export function CounterSettlingStrip({
  orders,
  selectedOrderId,
  nowMs = Date.now(),
  variant = 'desktop',
  onSelectOrder,
}: CounterSettlingStripProps) {
  if (orders.length === 0) return null;

  const isTouch = variant === 'touch';

  return (
    <section
      data-testid="counter-settling-strip"
      aria-label="Hoá đơn chờ thanh toán tại quầy"
      className={cn(
        'rounded-xl border border-amber-500/50 bg-amber-50/75 dark:border-amber-500/40 dark:bg-amber-950/35',
        isTouch ? 'p-3 space-y-2' : 'mb-3 p-2.5 space-y-2',
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <HandCoins className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" />
          <h3 className="text-xs sm:text-sm font-extrabold uppercase tracking-wide text-amber-950 dark:text-amber-100">
            Chờ thanh toán tại quầy ({orders.length})
          </h3>
        </div>
        <span className="text-[11px] font-medium text-amber-800/90 dark:text-amber-200/80">
          Bàn đã được giải phóng cho khách mới
        </span>
      </div>

      <div className="flex flex-wrap gap-2">
        {orders.map((order) => {
          const isSelected = order.orderId === selectedOrderId;
          const waitMins = resolveWaitingMinutes(order, nowMs);
          const isOverdue = waitMins >= AGING_ALERT_MINUTES;
          const label = order.tableLabel ?? `Bàn #${order.tableId ?? order.orderId}`;

          return (
            <button
              key={order.orderId}
              type="button"
              data-testid={`counter-settling-card-${order.orderId}`}
              data-aging={isOverdue ? 'overdue' : 'normal'}
              onClick={() => onSelectOrder(order)}
              className={cn(
                'flex min-w-0 items-center justify-between gap-2.5 rounded-xl border-2 text-left transition-all active:scale-[0.98] touch-manipulation',
                isTouch ? 'min-h-14 px-3.5 py-2.5 flex-[1_1_220px]' : 'min-h-11 px-3 py-2 flex-[1_1_190px] sm:flex-initial',
                isOverdue
                  ? 'animate-pulse border-red-600 bg-red-600/15 text-red-950 dark:border-red-500 dark:bg-red-950/70 dark:text-red-100'
                  : 'border-amber-500/70 bg-card text-foreground hover:bg-amber-100/70 dark:hover:bg-amber-950/60',
                isSelected && 'ring-4 ring-primary/50',
              )}
            >
              <div className="min-w-0 space-y-0.5">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="text-xs sm:text-sm font-extrabold truncate">{label}</span>
                  <span className="font-mono text-[11px] font-semibold opacity-75 shrink-0">
                    #{order.orderCode}
                  </span>
                </div>
                <div className="text-xs font-extrabold text-price tabular-nums whitespace-nowrap">
                  {order.totalAmount.toLocaleString('vi-VN')} đ
                </div>
              </div>

              <Badge
                variant="outline"
                className={cn(
                  'shrink-0 gap-1 text-[10px] font-bold px-1.5 py-0.5 whitespace-nowrap',
                  isOverdue
                    ? 'border-red-600 bg-red-600 text-white'
                    : 'border-amber-500/60 bg-amber-500/15 text-amber-900 dark:text-amber-200',
                )}
              >
                {isOverdue ? <AlertTriangle className="h-3 w-3" /> : <Clock3 className="h-3 w-3" />}
                <span>{waitMins}p</span>
              </Badge>
            </button>
          );
        })}
      </div>
    </section>
  );
}
