import {
  formatModifierLabel,
  formatProductNameWithSize,
  type PublicMenuActiveOrder,
} from '@fnb/shared';
import { CheckCircle2, ClipboardList, ShoppingBag } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { cn } from '@/utils/cn';
import {
  KITCHEN_STATUS_LABELS,
  type TakeawayKitchenProgress,
} from '../utils/qr-cart-storage';

interface QrTakeawayTicketCardProps {
  activeOrder: PublicMenuActiveOrder;
  resolvedTableName: string;
  placedTotalQty: number;
  takeawayKitchenProgress: TakeawayKitchenProgress | null;
  onOpenPlacedOrders: () => void;
  onStartNewOrderSession?: () => void;
}

/** Summary card shown on takeaway QR sessions tracking kitchen batch progress. */
export function QrTakeawayTicketCard({
  activeOrder,
  resolvedTableName,
  placedTotalQty,
  takeawayKitchenProgress,
  onOpenPlacedOrders,
  onStartNewOrderSession,
}: QrTakeawayTicketCardProps) {
  const isWaitingPickup =
    activeOrder.status === 'PAID' && activeOrder.takeawayPickupStatus === 'WAITING_PICKUP';

  return (
    <div
      data-testid="qr-takeaway-active-ticket-card"
      className="rounded-2xl border-2 border-emerald-500/50 bg-emerald-500/5 p-3.5 shadow-sm space-y-2.5"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="space-y-0.5 min-w-0">
          <div className="text-xs font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
            Phiếu nhận đơn Mang về của bạn
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span
              data-testid="qr-takeaway-ticket-number"
              className="text-xl font-extrabold text-foreground"
            >
              {resolvedTableName}
            </span>
            <span className="whitespace-nowrap text-[13px] font-semibold text-muted-foreground">
              • #{activeOrder.orderCode}
            </span>
          </div>
        </div>
        {takeawayKitchenProgress ? (
          <Badge
            variant="outline"
            data-testid="qr-takeaway-progress-badge"
            className={cn('shrink-0 text-xs font-bold', takeawayKitchenProgress.badgeClassName)}
          >
            {takeawayKitchenProgress.label}
          </Badge>
        ) : null}
      </div>

      {isWaitingPickup ? (
        <div
          data-testid="qr-takeaway-waiting-pickup-banner"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3 py-2 text-xs font-semibold text-emerald-800 dark:text-emerald-200"
        >
          <span className="inline-flex items-center gap-1.5">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>Đã thanh toán — Đang chuẩn bị món</span>
          </span>
          {onStartNewOrderSession ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              data-testid="qr-takeaway-new-order-btn"
              onClick={onStartNewOrderSession}
              className="h-8 rounded-lg border-emerald-600/40 bg-background px-2.5 text-xs font-bold text-emerald-700 hover:bg-emerald-500/10 dark:text-emerald-300"
            >
              <ShoppingBag className="h-3.5 w-3.5" />
              <span>Gọi đơn mới</span>
            </Button>
          ) : null}
        </div>
      ) : null}

      {takeawayKitchenProgress ? (
        <p className="text-[13px] font-medium text-muted-foreground">
          {takeawayKitchenProgress.detail}
        </p>
      ) : null}

      {activeOrder.note ? (
        <div
          data-testid="qr-takeaway-ticket-note"
          className="rounded-xl border bg-background/80 px-3 py-2 text-[13px] text-muted-foreground"
        >
          <span className="font-semibold text-foreground">Ghi chú: </span>
          {activeOrder.note}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-emerald-500/20">
        <div className="text-[13px]">
          <span className="text-muted-foreground">Tạm tính ({placedTotalQty} món): </span>
          <span className="font-extrabold text-emerald-700 dark:text-emerald-300 tabular-nums whitespace-nowrap">
            {activeOrder.totalAmount.toLocaleString('vi-VN')} đ
          </span>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          data-testid="qr-takeaway-view-items-btn"
          onClick={onOpenPlacedOrders}
          className="h-10 rounded-xl border-emerald-500/50 bg-background px-3.5 text-[13px] font-bold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10 shrink-0"
        >
          <ClipboardList className="h-3.5 w-3.5" />
          <span>Xem món đã gọi</span>
        </Button>
      </div>
    </div>
  );
}

interface QrPlacedOrdersSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  activeOrder: PublicMenuActiveOrder | null;
  resolvedTableName: string;
  isTakeaway: boolean;
  placedTotalQty: number;
  placedBatches: Array<{ batchNo: number; items: PublicMenuActiveOrder['items'] }>;
  isJoinPreview?: boolean;
  onConfirmJoinPreview?: () => void;
  onDeclineJoinPreview?: () => void;
}

/** Bottom drawer listing all placed batches, kitchen statuses, modifiers, and bill totals. */
export function QrPlacedOrdersSheet({
  open,
  onOpenChange,
  activeOrder,
  resolvedTableName,
  isTakeaway,
  placedTotalQty,
  placedBatches,
  isJoinPreview = false,
  onConfirmJoinPreview,
  onDeclineJoinPreview,
}: QrPlacedOrdersSheetProps) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        data-testid="qr-placed-orders-sheet"
        className="mx-auto w-full max-w-md md:max-w-2xl lg:max-w-3xl h-auto max-h-[90vh] supports-[height:90dvh]:max-h-[90dvh] overflow-y-auto rounded-t-3xl border-t bg-background px-4 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6 sm:pt-3 sm:pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl flex flex-col gap-2"
      >
        <SheetHeader className="shrink-0 pb-2 border-b text-left pr-10">
          <SheetTitle className="text-lg font-bold flex items-center gap-2">
            <ClipboardList className="h-5 w-5 text-emerald-600" />
            Món đã gọi — {resolvedTableName}
          </SheetTitle>
          <SheetDescription className="text-sm text-muted-foreground">
            {activeOrder
              ? `Mã đơn #${activeOrder.orderCode} • ${
                  activeOrder.tableSeatState === 'DETACHED'
                    ? 'Đang thanh toán tại quầy (chỉ xem)'
                    : activeOrder.tableSeatState === 'QUEUED'
                      ? 'Đang chờ quầy duyệt chuyển bàn'
                    : activeOrder.status === 'PAID' && activeOrder.tableHoldStatus === 'HOLDING'
                      ? 'Đã thanh toán · Đang giữ bàn (gọi thêm tính hoá đơn mới)'
                      : activeOrder.status === 'PENDING'
                        ? 'Đang chờ thu ngân xác nhận'
                        : 'Đang phục vụ'
                }`
              : ''}
          </SheetDescription>
          {isJoinPreview ? (
            <p
              data-testid="qr-placed-preview-notice"
              className="mt-1.5 rounded-lg border border-sky-500/40 bg-sky-500/10 px-2.5 py-1.5 text-xs font-medium text-sky-900 dark:text-sky-100 leading-relaxed"
            >
              Đây là các món hiện có tại bàn (chế độ xem trước — chưa gắn vào máy bạn).
            </p>
          ) : null}
          {activeOrder?.note ? (
            <p
              data-testid="qr-placed-order-note"
              className="mt-1.5 rounded-lg border bg-muted/40 px-2.5 py-1.5 text-[13px] text-muted-foreground"
            >
              {activeOrder.note}
            </p>
          ) : null}
        </SheetHeader>

        <div className="min-h-0 flex-1 overflow-y-auto space-y-4 py-2 pr-1">
          {placedBatches.map((batch) => (
            <div key={batch.batchNo} className="space-y-2">
              <div className="flex items-center justify-between text-[13px] font-bold uppercase tracking-wider text-muted-foreground">
                <span>Lượt gọi #{batch.batchNo}</span>
                <span>{batch.items.reduce((s, item) => s + item.quantity, 0)} món</span>
              </div>
              {batch.items.map((item) => {
                const kStatus = KITCHEN_STATUS_LABELS[item.kitchenStatus] ?? {
                  label: item.kitchenStatus,
                  className: 'border-border text-muted-foreground',
                };
                const rawModLabels = item.modifiers.map((m) =>
                  m.action === 'SUBSTITUTE' && m.substituteName
                    ? `Đổi ${m.substitutedFromName ?? m.name} → ${m.substituteName}`
                    : m.action === 'REMOVED'
                      ? `Không ${m.name}`
                      : formatModifierLabel(m.name, m.quantity),
                );
                const { displayName, remainingModifiers } = formatProductNameWithSize(
                  item.productName,
                  rawModLabels,
                );
                return (
                  <div
                    key={item.id}
                    className="rounded-xl border bg-card p-3 shadow-xs space-y-1.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className="text-[15px] font-bold text-foreground">
                            {item.quantity}x {displayName}
                          </p>
                          {!isTakeaway && item.isTakeaway ? (
                            <Badge
                              variant="outline"
                              data-testid={`qr-placed-item-takeaway-badge-${item.id}`}
                              className="border-sky-500/60 bg-sky-500/10 text-sky-700 dark:text-sky-300 text-[11px] font-bold"
                            >
                              Mang về
                            </Badge>
                          ) : null}
                        </div>
                        {remainingModifiers.length > 0 ? (
                          <p className="text-[13px] text-muted-foreground">
                            {remainingModifiers.join(', ')}
                          </p>
                        ) : null}
                        {item.itemNote ? (
                          <p className="text-[13px] italic text-amber-600 dark:text-amber-400">
                            Ghi chú: {item.itemNote}
                          </p>
                        ) : null}
                      </div>
                      <div className="flex flex-col items-end gap-1 shrink-0">
                        <span className="text-[13px] font-extrabold text-price tabular-nums">
                          {item.lineTotal.toLocaleString('vi-VN')} đ
                        </span>
                        <Badge variant="outline" className={`text-[11px] ${kStatus.className}`}>
                          {kStatus.label}
                        </Badge>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          ))}
        </div>

        {activeOrder ? (
          <div className="shrink-0 border-t pt-2.5 space-y-1.5">
            {(activeOrder.discountAmount ?? 0) > 0 ? (
              <>
                <div className="flex items-center justify-between text-[13px] text-muted-foreground">
                  <span>Tạm tính ({placedTotalQty} món)</span>
                  <span className="tabular-nums">
                    {(activeOrder.subtotalAmount ?? activeOrder.totalAmount + (activeOrder.discountAmount ?? 0)).toLocaleString('vi-VN')} đ
                  </span>
                </div>
                <div className="flex items-center justify-between text-[13px] font-semibold text-emerald-700 dark:text-emerald-300">
                  <span>Giảm giá</span>
                  <span className="tabular-nums">-{(activeOrder.discountAmount ?? 0).toLocaleString('vi-VN')} đ</span>
                </div>
              </>
            ) : null}
            <div className="flex items-center justify-between">
              <span className="text-[15px] font-semibold text-muted-foreground">
                {(activeOrder.discountAmount ?? 0) > 0
                  ? 'Tổng thanh toán'
                  : `Tổng tạm tính (${placedTotalQty} món)`}
              </span>
              <span className="text-xl font-extrabold text-emerald-600 dark:text-emerald-400 tabular-nums">
                {activeOrder.totalAmount.toLocaleString('vi-VN')} đ
              </span>
            </div>
            {isJoinPreview ? (
              <div className="flex flex-col sm:flex-row gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  data-testid="qr-preview-decline-join-btn"
                  onClick={onDeclineJoinPreview}
                  className="min-h-11 h-auto whitespace-normal py-2 flex-1 font-semibold"
                >
                  Không phải — Tôi là khách mới
                </Button>
                <Button
                  type="button"
                  data-testid="qr-preview-confirm-join-btn"
                  onClick={onConfirmJoinPreview}
                  className="min-h-11 h-auto whitespace-normal py-2 flex-1 font-bold"
                >
                  Đúng, đây là đơn nhóm tôi
                </Button>
              </div>
            ) : null}
          </div>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
