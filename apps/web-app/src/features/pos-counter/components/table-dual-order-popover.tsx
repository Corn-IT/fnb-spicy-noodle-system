import type { PosOrderSummary, PosTableGridResponse } from '@fnb/shared';
import { BellRing, Clock3, UserCheck, Users } from 'lucide-react';
import * as React from 'react';

import { formatClockTime, formatElapsedSince } from '@/components/touch-shell';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

type PosTable = PosTableGridResponse['tables'][number];

interface TableDualOrderPopoverProps {
  table: PosTable | null;
  nowMs?: number;
  onOpenChange: (open: boolean) => void;
  onSelectOrder: (order: PosOrderSummary) => void;
}

function formatDualOrderTime(order: PosOrderSummary, nowMs: number): string {
  const clockTime = formatClockTime(order.createdAt);
  if (!clockTime) return '';
  const isActive = order.status === 'PENDING' || order.status === 'SERVING';
  const elapsed = isActive ? formatElapsedSince(order.createdAt, nowMs) : '';
  return elapsed ? `Giờ vào ${clockTime} · ${elapsed}` : `Giờ vào ${clockTime}`;
}

/**
 * Disambiguation picker when a table concurrently holds a seated active order
 * AND a newly submitted QR queued order (`queuedOrder`).
 */
export function TableDualOrderPopover({
  table,
  nowMs: nowMsProp,
  onOpenChange,
  onSelectOrder,
}: TableDualOrderPopoverProps) {
  const activeOrder = table?.activeOrder ?? null;
  const queuedOrder = table?.queuedOrder ?? null;
  const isOpen = Boolean(table && activeOrder && queuedOrder);
  const [internalNowMs, setInternalNowMs] = React.useState<number>(() => Date.now());

  React.useEffect(() => {
    if (nowMsProp !== undefined || !isOpen) return;
    setInternalNowMs(Date.now());
    const timer = window.setInterval(() => {
      setInternalNowMs(Date.now());
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [nowMsProp, isOpen]);

  const effectiveNowMs = nowMsProp ?? internalNowMs;
  const activeOrderTimeText = activeOrder ? formatDualOrderTime(activeOrder, effectiveNowMs) : '';
  const queuedOrderTimeText = queuedOrder ? formatDualOrderTime(queuedOrder, effectiveNowMs) : '';

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent data-testid="table-dual-order-dialog" className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Users className="h-5 w-5 text-accent-text" />
            <span>{table?.name} đang có 2 lượt khách</span>
          </DialogTitle>
          <DialogDescription>
            Chọn hoá đơn bạn muốn mở để xử lý thanh toán hoặc duyệt đơn khách mới.
          </DialogDescription>
        </DialogHeader>

        {table && activeOrder && queuedOrder ? (
          <div className="space-y-2.5 py-1">
            <button
              type="button"
              data-testid="dual-order-pick-active"
              onClick={() => {
                onSelectOrder(activeOrder);
                onOpenChange(false);
              }}
              className="flex w-full items-center justify-between gap-3 rounded-xl border-2 border-rose-500/70 bg-rose-50/70 p-3.5 text-left transition hover:bg-rose-100/70 active:scale-[0.98] dark:border-rose-500/50 dark:bg-rose-950/40 dark:hover:bg-rose-950/60"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-2">
                  <UserCheck className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
                  <span className="text-sm font-extrabold text-foreground">
                    Khách đang ngồi tại bàn
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                  <span className="font-mono">#{activeOrder.orderCode}</span>
                  {activeOrderTimeText ? (
                    <span
                      data-testid="dual-order-active-time"
                      className="inline-flex items-center gap-1 tabular-nums"
                    >
                      <Clock3 className="h-3 w-3 shrink-0" aria-hidden="true" />
                      <span>{activeOrderTimeText}</span>
                    </span>
                  ) : null}
                </div>
              </div>
              <div className="text-right shrink-0 space-y-1">
                <Badge className="bg-rose-600 text-white text-[10px] font-bold">
                  {activeOrder.status === 'PENDING' ? 'Chờ duyệt' : 'Đang phục vụ'}
                </Badge>
                <div className="text-sm font-extrabold text-price tabular-nums">
                  {activeOrder.totalAmount.toLocaleString('vi-VN')} đ
                </div>
              </div>
            </button>

            <button
              type="button"
              data-testid="dual-order-pick-queued"
              onClick={() => {
                onSelectOrder(queuedOrder);
                onOpenChange(false);
              }}
              className="flex w-full items-center justify-between gap-3 rounded-xl border-2 border-amber-500 bg-amber-50/90 p-3.5 text-left transition hover:bg-amber-100 active:scale-[0.98] dark:border-amber-400 dark:bg-amber-950/55 dark:hover:bg-amber-950/80"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-2">
                  <BellRing className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-300 animate-bounce" />
                  <span className="text-sm font-extrabold text-foreground">
                    Khách mới vừa quét QR
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                  <span className="font-mono">#{queuedOrder.orderCode}</span>
                  {queuedOrderTimeText ? (
                    <span
                      data-testid="dual-order-queued-time"
                      className="inline-flex items-center gap-1 tabular-nums"
                    >
                      <Clock3 className="h-3 w-3 shrink-0" aria-hidden="true" />
                      <span>{queuedOrderTimeText}</span>
                    </span>
                  ) : null}
                </div>
              </div>
              <div className="text-right shrink-0 space-y-1">
                <Badge className="bg-amber-700 text-white text-[10px] font-bold">
                  Hàng chờ mới
                </Badge>
                <div className="text-sm font-extrabold text-price tabular-nums">
                  {queuedOrder.totalAmount.toLocaleString('vi-VN')} đ
                </div>
              </div>
            </button>
          </div>
        ) : null}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Đóng
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
