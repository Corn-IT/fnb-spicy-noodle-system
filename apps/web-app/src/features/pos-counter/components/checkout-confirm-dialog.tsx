import {
  PaymentMethod,
  type CheckoutOrderRequest,
  type OrderDetailResponse,
  type PaymentMethod as PaymentMethodValue,
} from '@fnb/shared';
import * as React from 'react';

import { Button } from '@/components/ui/button';
import { CurrencyInput } from '@/components/ui/currency-input';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useAppMessages } from '@/hooks/use-app-messages';
import { cn } from '@/utils/cn';
import { formatVnd } from '@/utils/currency';

export interface CheckoutConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  order: OrderDetailResponse | null;
  isSubmitting: boolean;
  onConfirmCheckout: (payload: CheckoutOrderRequest) => void;
}

export function CheckoutConfirmDialog({
  open,
  onOpenChange,
  order,
  isSubmitting,
  onConfirmCheckout,
}: CheckoutConfirmDialogProps) {
  const { resolveMessage } = useAppMessages();
  const [paymentMethod, setPaymentMethod] = React.useState<PaymentMethodValue>(
    PaymentMethod.CASH,
  );
  const [cashInput, setCashInput] = React.useState('');
  const [transferInput, setTransferInput] = React.useState('');
  const [holdForTakeawayPickup, setHoldForTakeawayPickup] = React.useState(true);
  const [holdTableAfterPayment, setHoldTableAfterPayment] = React.useState(false);
  const [splitKitchenOnCheckout, setSplitKitchenOnCheckout] = React.useState(true);

  const isTakeawayOrder = order?.orderType === 'TAKEAWAY';
  const canHoldTable = order?.orderType === 'DINE_IN' && order?.tableSeatState === 'SEATED';
  const unprintedQuantity = React.useMemo(
    () =>
      (order?.items ?? [])
        .filter((item) => item.kitchenStatus === 'NEW')
        .reduce((sum, item) => sum + item.quantity, 0),
    [order?.items],
  );

  React.useEffect(() => {
    if (open && order) {
      setPaymentMethod(PaymentMethod.CASH);
      setCashInput('');
      setTransferInput('');
      setHoldForTakeawayPickup(order.orderType === 'TAKEAWAY');
      setHoldTableAfterPayment(false);
      setSplitKitchenOnCheckout(
        order.orderType === 'TAKEAWAY' &&
          order.items.some((item) => item.kitchenStatus === 'NEW'),
      );
    }
  }, [open, order]);

  if (!order) return null;

  const totalAmount = order.totalAmount;
  const parsedCash = Number(cashInput) || 0;
  const parsedTransfer = Number(transferInput) || 0;

  const isSplitValid =
    paymentMethod === PaymentMethod.SPLIT &&
    parsedCash > 0 &&
    parsedTransfer > 0 &&
    Math.round(parsedCash * 100) + Math.round(parsedTransfer * 100) ===
      Math.round(totalAmount * 100);

  const isValid =
    paymentMethod === PaymentMethod.CASH ||
    paymentMethod === PaymentMethod.TRANSFER ||
    isSplitValid;

  const handleConfirm = (printReceipt: boolean) => {
    if (!isValid || isSubmitting) return;

    const basePayload: CheckoutOrderRequest =
      paymentMethod === PaymentMethod.CASH
        ? {
            paymentMethod: PaymentMethod.CASH,
            totalAmount,
            cashAmount: totalAmount,
            transferAmount: 0,
            printReceipt,
          }
        : paymentMethod === PaymentMethod.TRANSFER
          ? {
              paymentMethod: PaymentMethod.TRANSFER,
              totalAmount,
              cashAmount: 0,
              transferAmount: totalAmount,
              printReceipt,
            }
          : {
              paymentMethod: PaymentMethod.SPLIT,
              totalAmount,
              cashAmount: parsedCash,
              transferAmount: parsedTransfer,
              printReceipt,
            };

    const payload: CheckoutOrderRequest = isTakeawayOrder
      ? {
          ...basePayload,
          holdForTakeawayPickup,
          ...(unprintedQuantity > 0 ? { splitKitchenOnCheckout } : {}),
        }
      : canHoldTable && holdTableAfterPayment
        ? {
            ...basePayload,
            holdTableAfterPayment: true,
            ...(unprintedQuantity > 0 ? { splitKitchenOnCheckout } : {}),
          }
        : basePayload;

    onConfirmCheckout(payload);
  };

  const confirmCopy = resolveMessage('pos.confirm.checkout', {
    tableLabel: order.tableLabel,
    orderCode: order.orderCode,
    totalAmount: totalAmount.toLocaleString('vi-VN'),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        flush
        data-testid="checkout-confirm-dialog"
        className="w-[calc(100vw-1.5rem)] sm:max-w-lg max-h-[90dvh]"
      >
        <DialogHeader flush>
          <DialogTitle>{confirmCopy.title}</DialogTitle>
          <DialogDescription>
            {confirmCopy.isOverridden && confirmCopy.description ? (
              confirmCopy.description
            ) : (
              <>
                {(order.discountAmount ?? 0) > 0 ? (
                  <span className="block text-xs text-muted-foreground mb-1">
                    Tiền hàng:{' '}
                    {(order.subtotalAmount ?? totalAmount + (order.discountAmount ?? 0)).toLocaleString(
                      'vi-VN',
                    )}{' '}
                    đ • Giảm giá: -{(order.discountAmount ?? 0).toLocaleString('vi-VN')} đ
                  </span>
                ) : null}
                Tổng thanh toán:{' '}
                <strong className="text-base text-price">
                  {totalAmount.toLocaleString('vi-VN')} đ
                </strong>
                .{' '}
                {isTakeawayOrder
                  ? 'Sau khi xác nhận, đơn Mang về được ghi nhận Đã thanh toán.'
                  : canHoldTable && holdTableAfterPayment
                    ? 'Sau khi xác nhận, hoá đơn được ghi nhận Đã thanh toán và bàn tiếp tục được giữ để khách ngồi lại.'
                    : 'Sau khi xác nhận, đơn chuyển sang Đã thanh toán và giải phóng bàn về trống.'}
              </>
            )}
          </DialogDescription>
        </DialogHeader>

        <DialogBody className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {(
              [
                { method: PaymentMethod.CASH, label: 'Tiền mặt' },
                { method: PaymentMethod.TRANSFER, label: 'Chuyển khoản QR' },
                { method: PaymentMethod.SPLIT, label: 'Tiền mặt + Chuyển khoản' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.method}
                type="button"
                data-testid={`payment-method-${opt.method}`}
                onClick={() => setPaymentMethod(opt.method)}
                className={cn(
                  'flex items-center justify-center text-center rounded-lg border px-3 py-2.5 text-xs font-bold transition select-none active:scale-[0.98] touch-ui:min-h-12 touch-ui:text-sm',
                  paymentMethod === opt.method
                    ? 'border-emerald-700 bg-emerald-700 text-white shadow-xs'
                    : 'border-border bg-card hover:bg-muted',
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {paymentMethod === PaymentMethod.SPLIT ? (
            <div className="space-y-3 rounded-lg border bg-muted/30 p-3">
              <div className="space-y-1">
                <label htmlFor="split-cash-amount" className="text-xs font-semibold">
                  Tiền mặt thu vào két (CASH)
                </label>
                <CurrencyInput
                  id="split-cash-amount"
                  data-testid="split-cash-input"
                  placeholder="VD: 100.000"
                  suffix="đ"
                  value={cashInput}
                  onValueChange={(rawDigits) => setCashInput(rawDigits)}
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="split-transfer-amount" className="text-xs font-semibold">
                  Tiền chuyển khoản ngân hàng (TRANSFER)
                </label>
                <CurrencyInput
                  id="split-transfer-amount"
                  data-testid="split-transfer-input"
                  placeholder="VD: 100.000"
                  suffix="đ"
                  value={transferInput}
                  onValueChange={(rawDigits) => setTransferInput(rawDigits)}
                />
              </div>
              <p
                data-testid="split-validation-msg"
                className={cn(
                  'text-xs font-medium',
                  isSplitValid ? 'text-emerald-600' : 'text-rose-600',
                )}
              >
                {isSplitValid
                  ? '✓ Tổng tiền mặt + chuyển khoản khớp hoàn toàn với hoá đơn.'
                  : `Cần khớp đúng ${formatVnd(totalAmount)} (Hiện tại: ${formatVnd(
                      parsedCash + parsedTransfer,
                    )})`}
              </p>
            </div>
          ) : null}

          {isTakeawayOrder ? (
            <div className="space-y-3">
              <div
                data-testid="checkout-takeaway-pickup-mode"
                className="space-y-2 rounded-xl border border-emerald-500/40 bg-emerald-50/60 p-3 dark:bg-emerald-950/25"
              >
                <p className="text-xs font-bold text-foreground">
                  Trạng thái giao món Mang về sau khi thu tiền
                </p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    data-testid="checkout-pickup-waiting-btn"
                    aria-pressed={holdForTakeawayPickup}
                    onClick={() => setHoldForTakeawayPickup(true)}
                    className={cn(
                      'flex flex-col items-start rounded-lg border px-3 py-2 text-left transition select-none touch-ui:min-h-12',
                      holdForTakeawayPickup
                        ? 'border-emerald-700 bg-emerald-700 text-white shadow-xs'
                        : 'border-border bg-card text-foreground hover:bg-muted',
                    )}
                  >
                    <span className="text-xs font-extrabold">Giữ đơn chờ giao khách</span>
                    <span className={cn('text-[11px] leading-snug', holdForTakeawayPickup ? 'text-emerald-100' : 'text-muted-foreground')}>
                      Khách trả trước, chờ bếp ra đồ để đối chiếu
                    </span>
                  </button>
                  <button
                    type="button"
                    data-testid="checkout-pickup-done-btn"
                    aria-pressed={!holdForTakeawayPickup}
                    onClick={() => setHoldForTakeawayPickup(false)}
                    className={cn(
                      'flex flex-col items-start rounded-lg border px-3 py-2 text-left transition select-none touch-ui:min-h-12',
                      !holdForTakeawayPickup
                        ? 'border-primary bg-primary text-primary-foreground shadow-xs'
                        : 'border-border bg-card text-foreground hover:bg-muted',
                    )}
                  >
                    <span className="text-xs font-extrabold">Đã giao khách xong</span>
                    <span className={cn('text-[11px] leading-snug', !holdForTakeawayPickup ? 'text-primary-foreground/85' : 'text-muted-foreground')}>
                      Khách đã nhận đồ, đóng thẻ khỏi màn POS
                    </span>
                  </button>
                </div>
              </div>

              {unprintedQuantity > 0 ? (
                <label
                  data-testid="checkout-auto-split-warning"
                  className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-amber-500/60 bg-amber-50/80 p-3 text-xs text-amber-950 dark:bg-amber-950/35 dark:text-amber-100"
                >
                  <input
                    type="checkbox"
                    data-testid="checkout-auto-split-kitchen"
                    checked={splitKitchenOnCheckout}
                    onChange={(e) => setSplitKitchenOnCheckout(e.target.checked)}
                    className="mt-0.5 h-4 w-4 shrink-0 accent-amber-700"
                  />
                  <span className="space-y-0.5">
                    <span className="block font-extrabold">
                      Đơn còn {unprintedQuantity} phần món chưa tách xuống bếp
                    </span>
                    <span className="block text-[11px] font-medium opacity-90">
                      Tự động tách &amp; in phiếu bếp ngay khi xác nhận thanh toán
                    </span>
                  </span>
                </label>
              ) : null}
            </div>
          ) : canHoldTable ? (
            <div className="space-y-3">
              <div
                data-testid="checkout-dinein-hold-mode"
                className="space-y-2 rounded-xl border border-teal-500/40 bg-teal-50/60 p-3 dark:bg-teal-950/25"
              >
                <p className="text-xs font-bold text-foreground">
                  Trạng thái bàn sau khi thu tiền
                </p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    data-testid="checkout-dinein-leave-btn"
                    aria-pressed={!holdTableAfterPayment}
                    onClick={() => {
                      setHoldTableAfterPayment(false);
                      setSplitKitchenOnCheckout(false);
                    }}
                    className={cn(
                      'flex flex-col items-start rounded-lg border px-3 py-2 text-left transition select-none touch-ui:min-h-12',
                      !holdTableAfterPayment
                        ? 'border-primary bg-primary text-primary-foreground shadow-xs'
                        : 'border-border bg-card text-foreground hover:bg-muted',
                    )}
                  >
                    <span className="text-xs font-extrabold">Khách đã rời bàn</span>
                    <span className={cn('text-[11px] leading-snug', !holdTableAfterPayment ? 'text-primary-foreground/85' : 'text-muted-foreground')}>
                      Thanh toán xong và giải phóng bàn về trống
                    </span>
                  </button>
                  <button
                    type="button"
                    data-testid="checkout-dinein-hold-btn"
                    aria-pressed={holdTableAfterPayment}
                    onClick={() => {
                      setHoldTableAfterPayment(true);
                      if (unprintedQuantity > 0) setSplitKitchenOnCheckout(true);
                    }}
                    className={cn(
                      'flex flex-col items-start rounded-lg border px-3 py-2 text-left transition select-none touch-ui:min-h-12',
                      holdTableAfterPayment
                        ? 'border-teal-700 bg-teal-700 text-white shadow-xs'
                        : 'border-border bg-card text-foreground hover:bg-muted',
                    )}
                  >
                    <span className="text-xs font-extrabold">Còn khách ngồi lại — giữ bàn</span>
                    <span className={cn('text-[11px] leading-snug', holdTableAfterPayment ? 'text-teal-100' : 'text-muted-foreground')}>
                      Thu tiền trước, bàn vẫn giữ để khách ăn tiếp hoặc gọi thêm
                    </span>
                  </button>
                </div>
              </div>

              {holdTableAfterPayment && unprintedQuantity > 0 ? (
                <label
                  data-testid="checkout-dinein-auto-split-warning"
                  className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-amber-500/60 bg-amber-50/80 p-3 text-xs text-amber-950 dark:bg-amber-950/35 dark:text-amber-100"
                >
                  <input
                    type="checkbox"
                    data-testid="checkout-dinein-auto-split-kitchen"
                    checked={splitKitchenOnCheckout}
                    onChange={(e) => setSplitKitchenOnCheckout(e.target.checked)}
                    className="mt-0.5 h-4 w-4 shrink-0 accent-amber-700"
                  />
                  <span className="space-y-0.5">
                    <span className="block font-extrabold">
                      Đơn còn {unprintedQuantity} phần món chưa tách xuống bếp
                    </span>
                    <span className="block text-[11px] font-medium opacity-90">
                      Tự động tách &amp; in phiếu bếp ngay khi xác nhận thanh toán giữ bàn
                    </span>
                  </span>
                </label>
              ) : null}
            </div>
          ) : null}
        </DialogBody>

        <DialogFooter flush className="flex-col gap-2 sm:flex-row sm:flex-wrap sm:justify-end">
          <Button
            type="button"
            variant="outline"
            data-testid="checkout-cancel-btn"
            className="font-semibold active:scale-[0.98] transition-transform select-none"
            onClick={() => onOpenChange(false)}
          >
            Huỷ bỏ
          </Button>
          <Button
            type="button"
            variant="secondary"
            data-testid="checkout-confirm-noprint-btn"
            disabled={!isValid || isSubmitting}
            onClick={() => handleConfirm(false)}
            className="font-semibold active:scale-[0.98] transition-transform select-none"
          >
            Xác nhận & Không in
          </Button>
          <Button
            type="button"
            data-testid="checkout-confirm-print-btn"
            disabled={!isValid || isSubmitting}
            onClick={() => handleConfirm(true)}
            className="bg-emerald-700 font-bold text-white hover:bg-emerald-800 active:scale-[0.98] transition-transform select-none shadow-xs"
          >
            Xác nhận & In hoá đơn
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
