import type { OrderDetailResponse } from '@fnb/shared';
import { AlertTriangle, GitMerge, ShieldCheck } from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

export type QueuedOrderPromptAction = 'approve' | 'split-kitchen';

interface QueuedOrderConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  action: QueuedOrderPromptAction | null;
  queuedOrder: OrderDetailResponse | null;
  isSubmitting: boolean;
  isMerging: boolean;
  onConfirmReleaseAndProceed: () => void;
  onMergeInstead?: () => void;
}

/**
 * Confirmation dialog shown when approving or kitchen-splitting a QUEUED QR order
 * on a table that still holds an active seated order. Automatically detaches the
 * older order to "Chờ thanh toán tại quầy" and seats the new guest order.
 */
export function QueuedOrderConfirmDialog({
  open,
  onOpenChange,
  action,
  queuedOrder,
  isSubmitting,
  isMerging,
  onConfirmReleaseAndProceed,
  onMergeInstead,
}: QueuedOrderConfirmDialogProps) {
  const tableCurrent = queuedOrder?.tableCurrentActiveOrder ?? null;
  const heldPaidOrder = queuedOrder?.tableHeldPaidOrder ?? null;
  const isHeldReleasePrompt = !tableCurrent && Boolean(heldPaidOrder);
  const currentIsPending = tableCurrent?.status === 'PENDING';
  const actionLabel = action === 'split-kitchen' ? 'tách bếp' : 'duyệt đơn QR';

  return (
    <Dialog open={open && Boolean(queuedOrder)} onOpenChange={onOpenChange}>
      <DialogContent
        data-testid="queued-order-confirm-dialog"
        className="flex flex-col gap-3 p-4 sm:p-6 w-[calc(100vw-1rem)] max-w-lg max-h-[90dvh] overflow-hidden"
      >
        <DialogHeader className="shrink-0 space-y-1.5">
          <DialogTitle className="flex items-center gap-2 text-base sm:text-lg text-amber-800 dark:text-amber-300 pr-6">
            <AlertTriangle className="h-5 w-5 shrink-0" />
            <span>
              {isHeldReleasePrompt
                ? 'Bàn đang giữ sau thanh toán'
                : 'Bàn đang có đơn chưa thanh toán'}
            </span>
          </DialogTitle>
          <DialogDescription className="text-left text-xs sm:text-sm leading-snug">
            {isHeldReleasePrompt && heldPaidOrder ? (
              <>
                {queuedOrder?.tableLabel ?? 'Bàn này'} hiện đang được giữ sau thanh toán cho đơn{' '}
                <strong className="font-mono text-foreground">#{heldPaidOrder.orderCode}</strong> (
                <strong>{heldPaidOrder.totalAmount.toLocaleString('vi-VN')} đ</strong>). Khi xác
                nhận {actionLabel} cho khách mới{' '}
                <strong className="font-mono text-foreground">#{queuedOrder?.orderCode}</strong>,
                hệ thống sẽ giải phóng trạng thái giữ bàn cũ và đưa đơn khách mới lên bàn.
              </>
            ) : (
              <>
                {queuedOrder?.tableLabel ?? 'Bàn này'} hiện vẫn đang giữ đơn{' '}
                <strong className="font-mono text-foreground">
                  #{tableCurrent?.orderCode ?? 'hiện tại'}
                </strong>
                {tableCurrent ? (
                  <>
                    {' '}
                    (<strong>{tableCurrent.totalAmount.toLocaleString('vi-VN')} đ</strong>)
                  </>
                ) : null}
                . Khi xác nhận {actionLabel} cho khách mới{' '}
                <strong className="font-mono text-foreground">#{queuedOrder?.orderCode}</strong>,
                hệ thống sẽ tự động chuyển đơn cũ sang khu{' '}
                <strong>Chờ thanh toán tại quầy</strong> và giữ nguyên tiền bill chưa thu.
              </>
            )}
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 overflow-y-auto space-y-2">
          {currentIsPending ? (
            <div
              data-testid="queued-confirm-pending-warning"
              className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-2.5 text-xs font-semibold text-rose-900 dark:text-rose-200 leading-relaxed"
            >
              Đơn cũ trên bàn đang ở trạng thái <strong>Chờ duyệt</strong> nên chưa thể chuyển sang Chờ thanh toán tại quầy. Vui lòng duyệt/từ chối đơn cũ trước hoặc bấm <strong>Gộp vào đơn hiện tại</strong> nếu khách ngồi cùng nhóm.
            </div>
          ) : null}
          {isHeldReleasePrompt ? (
            <div
              data-testid="queued-confirm-held-banner"
              className="rounded-xl border border-teal-500/40 bg-teal-500/10 p-2.5 text-xs text-teal-950 dark:text-teal-100 leading-relaxed"
            >
              Bấm nút bên dưới để kết thúc giữ bàn cho khách đã thanh toán trước đó và nhận đơn khách mới vào phục vụ.
            </div>
          ) : (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs text-amber-950 dark:text-amber-100 leading-relaxed">
              • Nếu hai nhóm khách <strong>riêng biệt</strong>: bấm nút chính bên dưới để nhận bàn cho khách mới và thu tiền khách cũ tại quầy.
              <br />• Nếu khách quét QR <strong>ngồi chung bàn</strong> với đơn cũ: chọn <strong>Gộp vào đơn hiện tại</strong> để không bị tách bill.
            </div>
          )}
        </div>

        <DialogFooter className="shrink-0 flex flex-col gap-1.5 sm:gap-2 sm:flex-col sm:space-x-0">
          <Button
            type="button"
            data-testid="confirm-release-and-promote-btn"
            disabled={isSubmitting || isMerging || currentIsPending}
            onClick={onConfirmReleaseAndProceed}
            className="w-full h-auto min-h-9 sm:min-h-10 py-2 px-3 whitespace-normal text-center gap-1.5 bg-amber-700 text-white hover:bg-amber-800 text-xs sm:text-sm font-bold"
          >
            <ShieldCheck className="h-4 w-4 shrink-0" />
            <span>
              {isHeldReleasePrompt
                ? 'Giải phóng bàn giữ & Nhận đơn mới'
                : 'Chuyển đơn cũ sang Chờ thu & Nhận đơn mới'}
            </span>
          </Button>
          {onMergeInstead ? (
            <Button
              type="button"
              variant="secondary"
              data-testid="merge-queued-instead-btn"
              disabled={isSubmitting || isMerging}
              onClick={onMergeInstead}
              className="w-full h-auto min-h-9 sm:min-h-10 py-2 px-3 whitespace-normal text-center gap-1.5 text-xs sm:text-sm font-bold"
            >
              <GitMerge className="h-4 w-4 shrink-0" />
              <span>Gộp vào đơn hiện tại</span>
            </Button>
          ) : null}
          <Button
            type="button"
            variant="outline"
            disabled={isSubmitting || isMerging}
            onClick={() => onOpenChange(false)}
            className="w-full h-auto min-h-9 sm:min-h-10 py-1.5 px-3 text-xs sm:text-sm"
          >
            Huỷ
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
