import { createHash, randomUUID } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import { Prisma, type PaymentAccount } from '@prisma/client';
import { ErrorCodes, type SplitCheckoutItemSelection, type SplitCheckoutOrderRequest } from '@fnb/shared';
import type { PaymentQrService } from '../../payment-qr/payment-qr.service';
import { lockPaymentAccountForBill, posConflict, type OrderRow } from './pos-shared.helper';

function digest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function recipientKey(account: Pick<PaymentAccount, 'bankCode' | 'accountNo'>) {
  return digest([account.bankCode, account.accountNo]);
}

function quoteChanged() {
  return posConflict(ErrorCodes.POS_SPLIT_QUOTE_CHANGED, 'Phiếu tạm tính tách đã thay đổi hoặc đã dùng. Hãy đối chiếu khoản thu trước khi in lại.');
}

export function resolveSplitSelection(order: OrderRow, requested: readonly SplitCheckoutItemSelection[]) {
  const activeItems = (order.items ?? []).filter((item) => item.kitchenStatus !== 'CANCELLED');
  if (!activeItems.length) throw new BadRequestException({ message: 'Đơn hàng không còn món hợp lệ để thanh toán' });
  const byId = new Map(activeItems.map((item) => [item.id, item]));
  const quantities = new Map<number, number>();
  for (const { orderItemId, quantity } of requested) {
    quantities.set(orderItemId, (quantities.get(orderItemId) ?? 0) + quantity);
  }

  let total = new Prisma.Decimal(0);
  const selections = [...quantities].map(([itemId, quantity]) => {
    const item = byId.get(itemId);
    if (!item) throw new BadRequestException({ message: `Món #${itemId} không tồn tại trong đơn hoặc đã huỷ` });
    if (quantity > item.quantity) {
      throw new BadRequestException({ message: `Số lượng tách của món "${item.product.name}" không hợp lệ (tối đa ${item.quantity})` });
    }
    const lineTotal = item.unitPrice.mul(quantity);
    total = total.add(lineTotal);
    return { item, quantity, lineTotal };
  });
  const canonical = [...selections].sort((left, right) => left.item.id - right.item.id);
  return {
    selections,
    total: total.toDecimalPlaces(2),
    isFullSelection: activeItems.every((item) => quantities.get(item.id) === item.quantity),
    selectionKey: digest(canonical.map(({ item, quantity }) => [item.id, quantity])),
    snapshotKey: digest(canonical.map(({ item }) => [item.id, item.productId, item.quantity, item.unitPrice.toFixed(2)])),
  };
}

export async function issueSplitPaymentQuote(
  tx: Prisma.TransactionClient,
  qr: PaymentQrService,
  orderId: number,
  split: ReturnType<typeof resolveSplitSelection>,
  transferAmount: Prisma.Decimal,
) {
  const where = { orderId_selectionKey: { orderId, selectionKey: split.selectionKey } };
  const existing = await tx.splitPaymentQuote.findUnique({ where });
  if (existing && !existing.consumedAt && existing.snapshotKey === split.snapshotKey
    && existing.totalAmount.eq(split.total) && existing.transferAmount.eq(transferAmount) && existing.paymentAccountId !== null) {
    const previous = await tx.paymentAccount.findUnique({ where: { id: existing.paymentAccountId } });
    if (previous && recipientKey(previous) === existing.recipientKey) {
      const account = await lockPaymentAccountForBill(tx, previous.id);
      if (!account || recipientKey(account) !== existing.recipientKey) throw quoteChanged();
      return { quote: existing, selection: { account, brief: qr.toBriefDto(account), rotated: existing.qrRotated, overLimit: existing.qrOverLimit }, isNew: false };
    }
  }

  const selection = await qr.selectForAmount(tx, transferAmount);
  const locked = await lockPaymentAccountForBill(tx, selection.account.id);
  if (!locked || !locked.isActive || recipientKey(locked) !== recipientKey(selection.account)) throw quoteChanged();
  const data = {
    id: randomUUID(),
    snapshotKey: split.snapshotKey,
    totalAmount: split.total,
    transferAmount,
    paymentAccountId: locked.id,
    recipientKey: recipientKey(locked),
    qrRotated: selection.rotated,
    qrOverLimit: selection.overLimit,
    consumedAt: null,
  };
  const quote = await tx.splitPaymentQuote.upsert({
    where,
    create: { ...data, orderId, selectionKey: split.selectionKey },
    update: data,
  });
  return { quote, selection, isNew: true };
}

export async function consumeSplitPaymentQuote(
  tx: Prisma.TransactionClient,
  orderId: number,
  split: ReturnType<typeof resolveSplitSelection>,
  input: SplitCheckoutOrderRequest,
  transferAmount: Prisma.Decimal,
  paidAt: Date,
) {
  const quote = await tx.splitPaymentQuote.findUnique({ where: { orderId_selectionKey: { orderId, selectionKey: split.selectionKey } } });
  const valid = quote && !quote.consumedAt && quote.snapshotKey === split.snapshotKey && quote.totalAmount.eq(split.total);
  if (input.splitQuoteId && (!valid || input.splitQuoteId !== quote.id)) throw quoteChanged();

  if (input.paymentMethod === 'CASH') {
    if (!valid) return null;
    await tx.splitPaymentQuote.update({ where: { id: quote.id }, data: { consumedAt: paidAt } });
    return { id: quote.id, paymentAccountId: null };
  }
  if (!quote) {
    if (input.paymentAccountId !== undefined) throw quoteChanged();
    return null;
  }
  if (!valid || !quote.transferAmount.eq(transferAmount) || quote.paymentAccountId === null) throw quoteChanged();
  if (input.paymentAccountId !== undefined && input.paymentAccountId !== quote.paymentAccountId) throw quoteChanged();
  const account = await lockPaymentAccountForBill(tx, quote.paymentAccountId);
  if (!account || recipientKey(account) !== quote.recipientKey) throw quoteChanged();
  await tx.splitPaymentQuote.update({ where: { id: quote.id }, data: { consumedAt: paidAt } });
  return { id: quote.id, paymentAccountId: account.id };
}
