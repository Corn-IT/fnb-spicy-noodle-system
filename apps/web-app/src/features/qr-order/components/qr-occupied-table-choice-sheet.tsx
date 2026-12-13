import { UserPlus, Users } from 'lucide-react';

import { Button } from '@/components/ui/button';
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

interface QrOccupiedTableChoiceSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tableName: string;
  cartCount: number;
  isSubmitting: boolean;
  isJoining: boolean;
  canJoinCurrent?: boolean;
  onSelectNewGuest: () => void;
  onSelectJoinCurrent: () => void;
  onInspectCurrentOrder?: () => void;
}

/**
 * 1-tap disambiguation sheet shown when a fresh device scans a dine-in table
 * that currently holds an unprinted/unpaid active order (Layer 2 fallback).
 */
export function QrOccupiedTableChoiceSheet({
  open,
  onOpenChange,
  tableName,
  cartCount,
  isSubmitting,
  isJoining,
  canJoinCurrent = true,
  onSelectNewGuest,
  onSelectJoinCurrent,
  onInspectCurrentOrder,
}: QrOccupiedTableChoiceSheetProps) {
  const { resolveMessage } = useAppMessages();
  const promptTitle = resolveMessage('qr.occupied.promptTitle', { tableName }).title;
  const newGuestTitle = resolveMessage('qr.occupied.newGuestLabel', { tableName }).title;
  const joinCurrentTitle = resolveMessage('qr.occupied.joinCurrentLabel').title;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        flush
        data-testid="qr-occupied-choice-sheet"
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
        </SheetHeader>

        <SheetBody className="flex-none space-y-2.5 overflow-visible px-4 py-2.5 sm:px-6">
          <button
            type="button"
            data-testid="qr-choice-new-guest-btn"
            disabled={isSubmitting || isJoining}
            onClick={onSelectNewGuest}
            className="flex w-full items-start gap-3 rounded-2xl border-2 border-primary bg-primary/10 p-3 text-left transition hover:bg-primary/15 active:scale-[0.99] disabled:opacity-50"
          >
            <div className="flex h-10 w-10 sm:h-11 sm:w-11 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-xs">
              <UserPlus className="h-5 w-5 shrink-0" />
            </div>
            <div className="min-w-0 flex-1 space-y-0.5">
              <p className="text-sm sm:text-[15px] font-extrabold text-foreground leading-snug">
                {newGuestTitle}
              </p>
              <p className="text-xs text-muted-foreground leading-relaxed">
                Tạo hoá đơn mới hoàn toàn cho bạn — không bị tính chung vào hoá đơn của khách trước.
              </p>
            </div>
          </button>

          {canJoinCurrent ? (
            <button
              type="button"
              data-testid="qr-choice-join-current-btn"
              disabled={isSubmitting || isJoining}
              onClick={onSelectJoinCurrent}
              className="flex w-full items-start gap-3 rounded-2xl border bg-card p-3 text-left transition hover:bg-muted/60 active:scale-[0.99] disabled:opacity-50"
            >
              <div className="flex h-10 w-10 sm:h-11 sm:w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-600/15 text-emerald-700 dark:text-emerald-300">
                <Users className="h-5 w-5 shrink-0" />
              </div>
              <div className="min-w-0 flex-1 space-y-0.5">
                <p className="text-sm sm:text-[15px] font-bold text-foreground leading-snug">
                  {joinCurrentTitle}
                </p>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  Gửi {cartCount} món này vào đơn đang ăn hiện tại của bàn để thanh toán chung 1 hoá đơn.
                </p>
              </div>
            </button>
          ) : null}
        </SheetBody>

        <SheetFooter
          flush
          className="shrink-0 flex-row flex-wrap items-center justify-between gap-2 px-4 py-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom),var(--app-toolbar-padding))] sm:px-6"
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
  );
}
