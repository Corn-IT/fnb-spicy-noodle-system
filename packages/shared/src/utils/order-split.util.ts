export interface SplittableOrderItemLike {
  quantity: number;
  kitchenStatus?: string | null;
}

/**
 * Counts active (non-cancelled) serving units across an order's line items.
 * A line item with `quantity = 2` counts as 2 units and can still be split 1/2.
 */
export function countActiveOrderUnits(
  items: readonly SplittableOrderItemLike[] | null | undefined,
): number {
  if (!items || items.length === 0) return 0;
  let total = 0;
  for (const item of items) {
    if (item.kitchenStatus === 'CANCELLED') continue;
    const qty = Number.isFinite(item.quantity) ? Math.max(0, Math.floor(item.quantity)) : 0;
    total += qty;
  }
  return total;
}

/**
 * Returns true only when an order has at least 2 active item units to split between payers.
 */
export function canSplitOrderItems(
  items: readonly SplittableOrderItemLike[] | null | undefined,
): boolean {
  return countActiveOrderUnits(items) >= 2;
}
