import { UserPlus, Users } from 'lucide-react';
import * as React from 'react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { useAppMessages } from '@/hooks/use-app-messages';
import { cn } from '@/utils/cn';

type PendingOccupiedChoice = 'JOIN_CURRENT' | 'NEW_GUEST';

interface QrOccupiedTableChoiceSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tableName: string;
  cartCount: number;
  isSubmitting: boolean;
  isJoining: boolean;
  canJoinCurrent?: boolean;
  isHeldAfterPayment?: boolean;
  activeOrderHint?: { createdAt: string; itemCount: number } | null;
  onSelectNewGuest: () => void;
  onSelectJoinCurrent: () => void;
  onInspectCurrentOrder?: () => void;
}

function formatHintTimeVi(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Ho_Chi_Minh',
  });
}

/**
 * 2-step disambiguation sheet with confirmation dialog shown when a fresh device
 * scans a dine-in table that currently holds an unprinted/unpaid active order (Layer 2 fallback).
 */
export function QrOccupiedTableChoiceSheet({
  open,
  onOpenChange,
  tableName,
  cartCount,
  isSubmitting,
  isJoining,
  canJoinCurrent = true,
  isHeldAfterPayment = false,
  activeOrderHint = null,
  onSelectNewGuest,
  onSelectJoinCurrent,
  onInspectCurrentOrder,
}: QrOccupiedTableChoiceSheetProps) {
  const { resolveMessage } = useAppMessages();
  const [pendingChoice, setPendingChoice] = React.useState<PendingOccupiedChoice | null>(null);
  const wasSubmittingRef = React.useRef(false);

  React.useEffect(() => {
    if (!open) {
      setPendingChoice(null);
      wasSubmittingRef.current = false;
    }
  }, [open]);

  React.useEffect(() => {
    if (wasSubmittingRef.current && !isSubmitting && open) {
      setPendingChoice(null);
    }
    wasSubmittingRef.current = isSubmitting;
  }, [isSubmitting, open]);

  const promptTitle = resolveMessage('qr.occupied.promptTitle', { tableName }).title;
  const newGuestTitle = resolveMessage('qr.occupied.newGuestLabel', { tableName }).title;
  const joinCurrentTitle = isHeldAfterPayment
    ? resolveMessage('qr.occupied.joinHeldTableLabel').title
    : resolveMessage('qr.occupied.joinCurrentLabel').title;
  const activeOrderHintText =
    canJoinCurrent && activeOrderHint
      ? resolveMessage('qr.occupied.activeOrderHint', {
          createdAt: formatHintTimeVi(activeOrderHint.createdAt),
          itemCount: activeOrderHint.itemCount,
        }).title
      : null;

  const confirmCopy =
    pendingChoice === 'JOIN_CURRENT'
      ? resolveMessage(
          isHeldAfterPayment ? 'qr.occupied.confirmJoinHeldTable' : 'qr.occupied.confirmJoin',
          { cartCount, tableName },
        )
      : pendingChoice === 'NEW_GUEST'
        ? resolveMessage('qr.occupied.confirmNewGuest', { tableName })
        : null;

  const reverseHint =
    pendingChoice === 'JOIN_CURRENT'
      ? 'Nếu bạn là khách mới ngồi vào bàn, hãy bấm "Chọn lại".'
      : pendingChoice === 'NEW_GUEST' && canJoinCurrent
        ? 'Nếu bạn đi cùng nhóm đã gọi món trước đó, hãy bấm "Chọn lại".'
        : null;

  const confirmSubmitLabel =
    pendingChoice === 'JOIN_CURRENT'
      ? isSubmitting
        ? 'Đang gửi...'
        : 'Đúng, gửi vào đơn nhóm'
      : isSubmitting
        ? 'Đang gửi...'
        : 'Đúng, tạo đơn mới';

  const handleConfirmSubmit = () => {
    if (pendingChoice === 'JOIN_CURRENT') {
      onSelectJoinCurrent();
    } else if (pendingChoice === 'NEW_GUEST') {
      onSelectNewGuest();
    }
  };

  return (
    <>
      <Sheet
        open={open}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && pendingChoice !== null) return;
          onOpenChange(nextOpen);
        }}
      >
        <SheetContent
          side="bottom"
          flush
          data-testid="qr-occupied-choice-sheet"
          onInteractOutside={(event) => {
            if (pendingChoice !== null) event.preventDefault();
          }}
          onEscapeKeyDown={(event) => {
            if (pendingChoice !== null) event.preventDefault();
          }}
          className="mx-auto w-full max-w-md md:max-w-2xl lg:max-w-3xl h-auto max-h-[90vh] supports-[height:90dvh]:max-h-[90dvh] overflow-y-auto rounded-t-3xl border-t bg-background shadow-2xl"
        >
          <SheetHeader
            flush={false}
            className="shrink-0 border-b px-4 pt-1.5 pb-2.5 pr-12 text-left sm:px-6"
          >
            <SheetTitle className="text-base sm:text-lg font-extrabold text-foreground leading-snug">
              {promptTitle}
            </SheetTitle>
            <SheetDescription className="text-xs sm:text-[13px] text-muted-foreground leading-relaxed">
              Để tránh nhầm hoá đơn giữa khách trước và bạn, vui lòng chọn chế độ gọi món phù hợp ({cartCount} món trong giỏ).
            </SheetDescription>
            {activeOrderHintText ? (
              <p
                id="qr-occupied-active-order-hint"
                data-testid="qr-occupied-active-order-hint"
                className="mt-1 inline-flex w-fit max-w-full items-center rounded-md border border-primary/30 bg-primary/10 px-2.5 py-1 text-xs font-semibold text-foreground break-words"
              >
                {activeOrderHintText}
              </p>
            ) : null}
          </SheetHeader>

          <SheetBody className="flex-none space-y-2.5 overflow-visible px-4 py-2.5 sm:px-6">
            {canJoinCurrent ? (
              <button
                type="button"
                data-testid="qr-choice-join-current-btn"
                aria-describedby={activeOrderHintText ? 'qr-occupied-active-order-hint' : undefined}
                disabled={isSubmitting || isJoining}
                onClick={() => setPendingChoice('JOIN_CURRENT')}
                className="flex w-full items-start gap-3 rounded-2xl border-2 border-primary bg-primary/10 p-3 text-left transition hover:bg-primary/15 active:scale-[0.99] disabled:opacity-50"
              >
                <div className="flex h-10 w-10 sm:h-11 sm:w-11 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-xs">
                  <Users className="h-5 w-5 shrink-0" />
                </div>
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p className="text-sm sm:text-[15px] font-extrabold text-foreground leading-snug">
                    {joinCurrentTitle}
                  </p>
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    Thêm {cartCount} món này vào hoá đơn đang ăn tại bàn để tính tiền chung.
                  </p>
                </div>
              </button>
            ) : null}

            <button
              type="button"
              data-testid="qr-choice-new-guest-btn"
              disabled={isSubmitting || isJoining}
              onClick={() => setPendingChoice('NEW_GUEST')}
              className={cn(
                'flex w-full items-start gap-3 rounded-2xl p-3 text-left transition active:scale-[0.99] disabled:opacity-50',
                canJoinCurrent
                  ? 'border bg-card hover:bg-muted/60'
                  : 'border-2 border-primary bg-primary/10 hover:bg-primary/15',
              )}
            >
              <div
                className={cn(
                  'flex h-10 w-10 sm:h-11 sm:w-11 shrink-0 items-center justify-center rounded-xl',
                  canJoinCurrent
                    ? 'bg-muted text-foreground'
                    : 'bg-primary text-primary-foreground shadow-xs',
                )}
              >
                <UserPlus className="h-5 w-5 shrink-0" />
              </div>
              <div className="min-w-0 flex-1 space-y-0.5">
                <p
                  className={cn(
                    'text-sm sm:text-[15px] text-foreground leading-snug',
                    canJoinCurrent ? 'font-bold' : 'font-extrabold',
                  )}
                >
                  {newGuestTitle}
                </p>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  Tạo hoá đơn mới hoàn toàn cho bạn — không bị tính chung vào hoá đơn của khách trước.
                </p>
              </div>
            </button>
          </SheetBody>

          <SheetFooter
            flush
            className="shrink-0 flex-row flex-wrap items-center justify-between gap-2 px-4 py-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6"
          >
            {canJoinCurrent && onInspectCurrentOrder ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                data-testid="qr-choice-inspect-current-btn"
                disabled={isSubmitting || isJoining}
                onClick={onInspectCurrentOrder}
                className="min-h-10 h-auto whitespace-normal text-left text-xs font-bold text-accent-text"
              >
                Xem món nhóm đã gọi trước khi gửi
              </Button>
            ) : (
              <span />
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onOpenChange(false)}
              className="min-h-10 font-semibold shrink-0"
            >
              Quay lại
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <Dialog
        open={open && pendingChoice !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && !isSubmitting) {
            setPendingChoice(null);
          }
        }}
      >
        <DialogContent
          data-testid="qr-occupied-confirm-dialog"
          hideCloseButton={isSubmitting}
          className="max-w-sm rounded-2xl p-5 sm:p-6"
        >
          <DialogHeader className="text-left">
            <DialogTitle className="text-base sm:text-lg font-extrabold leading-snug">
              {confirmCopy?.title ?? ''}
            </DialogTitle>
            {confirmCopy?.description ? (
              <DialogDescription className="text-xs sm:text-[13px] leading-relaxed">
                {confirmCopy.description}
              </DialogDescription>
            ) : null}
          </DialogHeader>

          {reverseHint ? (
            <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-950 dark:text-amber-100 leading-relaxed">
              {reverseHint}
            </div>
          ) : null}

          <DialogFooter className="mt-2 flex-row flex-wrap justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              data-testid="qr-choice-confirm-cancel-btn"
              disabled={isSubmitting || isJoining}
              onClick={() => setPendingChoice(null)}
              className="h-auto min-h-10 whitespace-normal py-2 font-semibold"
            >
              Chọn lại
            </Button>
            <Button
              type="button"
              data-testid="qr-choice-confirm-submit-btn"
              disabled={isSubmitting || isJoining}
              onClick={handleConfirmSubmit}
              className="h-auto min-h-10 whitespace-normal py-2 font-bold"
            >
              {confirmSubmitLabel}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
