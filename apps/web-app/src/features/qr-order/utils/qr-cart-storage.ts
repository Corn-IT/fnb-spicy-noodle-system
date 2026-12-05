import {
  isStandaloneAddonMenuProduct,
  normalizeModifierQuantity,
  type ModifierGroup,
  type Product,
  type PublicMenuActiveOrder,
  type PublicMenuResponse,
} from '@fnb/shared';

import type { CartLineItem } from '@/lib/qr-draft-storage';

export interface ReconciledCartLineItem extends CartLineItem {
  effectiveName: string;
  effectiveUnitPrice: number;
  isUnavailable: boolean;
  priceChanged: boolean;
}

export interface TakeawayKitchenProgress {
  label: string;
  detail: string;
  badgeClassName: string;
}

export const DEFAULT_STATION_LABELS: Record<string, string> = {
  BEP_NAU: 'Bếp nấu',
  BEP_CHIEN: 'Bếp chiên',
  PHA_CHE: 'Pha chế',
  COMBO: 'Combo',
};

export const KITCHEN_STATUS_LABELS: Record<string, { label: string; className: string }> = {
  NEW: {
    label: 'Chờ bếp nhận',
    className: 'border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-300',
  },
  PRINTED: {
    label: 'Bếp đã nhận',
    className: 'border-sky-500/50 bg-sky-500/10 text-sky-700 dark:text-sky-300',
  },
  PREPARING: {
    label: 'Đang chế biến',
    className: 'border-orange-500/50 bg-orange-500/10 text-orange-700 dark:text-orange-300',
  },
  DONE: {
    label: 'Hoàn tất',
    className: 'border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  },
  CANCELLED: {
    label: 'Đã huỷ',
    className: 'border-rose-500/50 bg-rose-500/10 text-rose-700 dark:text-rose-300',
  },
};

/** Reconciles cached cart items against live menu product prices and modifier availability. */
export function reconcileCartItems(
  cart: CartLineItem[],
  menuData: PublicMenuResponse | undefined,
  productById: Map<number, Product>,
): ReconciledCartLineItem[] {
  const hasMenuProducts = menuData !== undefined;
  return cart.map((item) => {
    const product = productById.get(item.productId);
    if (!hasMenuProducts) {
      return {
        ...item,
        effectiveName: item.name,
        effectiveUnitPrice: item.unitPrice,
        isUnavailable: false,
        priceChanged: false,
      };
    }
    if (!product || !product.isAvailable) {
      return {
        ...item,
        effectiveName: item.name,
        effectiveUnitPrice: item.unitPrice,
        isUnavailable: true,
        priceChanged: false,
      };
    }
    const groupById = new Map<number, ModifierGroup>(
      product.modifierGroups.map((grp) => [grp.id, grp]),
    );
    const modById = new Map<number, { extraPrice: number; isAvailable?: boolean }>();
    for (const grp of product.modifierGroups) {
      for (const m of grp.modifiers) {
        modById.set(m.id, { extraPrice: m.extraPrice, isAvailable: m.isAvailable });
      }
    }
    let modExtra = 0;
    let isModifierUnavailable = false;
    const groupQtyTotals = new Map<number, number>();
    for (const sel of item.modifiers) {
      if (sel.action === 'REMOVED_DEFAULT') continue;
      const modQty = normalizeModifierQuantity(sel.quantity);
      const targetModId =
        sel.action === 'SUBSTITUTED' && sel.substituteModifierId
          ? sel.substituteModifierId
          : sel.modifierId;
      const foundMod = modById.get(targetModId);
      const grp = groupById.get(sel.groupId);
      if (sel.action !== 'SUBSTITUTED') {
        if (!grp || (!grp.allowQuantity && modQty > 1)) {
          isModifierUnavailable = true;
        } else {
          groupQtyTotals.set(grp.id, (groupQtyTotals.get(grp.id) ?? 0) + modQty);
        }
      }
      if (!foundMod || foundMod.isAvailable === false) {
        isModifierUnavailable = true;
      } else {
        modExtra += foundMod.extraPrice * modQty;
      }
    }
    for (const [groupId, totalQty] of groupQtyTotals) {
      const grp = groupById.get(groupId);
      if (grp && !grp.isAutoSelect && !grp.allowSubstitution && totalQty > grp.maxSelect) {
        isModifierUnavailable = true;
      }
    }
    const latestUnitPrice = product.price + modExtra;
    return {
      ...item,
      effectiveName: product.name,
      effectiveUnitPrice: latestUnitPrice,
      isUnavailable: isModifierUnavailable,
      priceChanged: !isModifierUnavailable && latestUnitPrice !== item.unitPrice,
    };
  });
}

/** Computes takeaway order status copy and badge styling from kitchen item counts. */
export function buildTakeawayKitchenProgress(
  activeOrder: PublicMenuActiveOrder | null,
  placedTotalQty: number,
  kitchenCounts: { receivedQty: number; waitingQty: number },
): TakeawayKitchenProgress | null {
  if (!activeOrder) return null;
  const { receivedQty, waitingQty } = kitchenCounts;
  if (activeOrder.status === 'PENDING') {
    return {
      label: 'Chờ quầy xác nhận',
      detail: `Đang chờ thu ngân xác nhận đơn (${placedTotalQty} món)`,
      badgeClassName: 'border-amber-500/50 bg-amber-500/15 text-amber-800 dark:text-amber-200',
    };
  }
  if (receivedQty === 0) {
    return {
      label: 'Quầy đã xác nhận • Chờ tách bếp',
      detail: `Thu ngân đã duyệt đơn — Đang chờ chuyển xuống bếp (${placedTotalQty} món)`,
      badgeClassName: 'border-sky-500/50 bg-sky-500/15 text-sky-800 dark:text-sky-200',
    };
  }
  if (waitingQty > 0) {
    return {
      label: `Bếp đã nhận ${receivedQty}/${placedTotalQty} món`,
      detail: `Còn ${waitingQty} món gọi thêm đang chờ quầy chuyển xuống bếp`,
      badgeClassName: 'border-sky-500/50 bg-sky-500/15 text-sky-800 dark:text-sky-200',
    };
  }
  return {
    label: `Bếp đang chế biến (${receivedQty}/${placedTotalQty} món)`,
    detail: 'Tất cả các món đã được chuyển xuống bếp chế biến',
    badgeClassName: 'border-emerald-500/50 bg-emerald-500/15 text-emerald-800 dark:text-emerald-200',
  };
}

export interface TakeawayCartProductContext {
  product: Product;
  selectedByGroup: Record<number, number[]>;
}

const STANDALONE_ADDON_CATEGORY_REGEX = /topping|gọi\s*thêm|đồ\s*thêm|món\s*thêm|ăn\s*kèm/i;

/**
 * Builds the product/selection context and candidate standalone addon menu items
 * required by `analyzeQrTakeawayNote`.
 */
export function buildTakeawayNoteGuardContext(
  reconciledCart: readonly ReconciledCartLineItem[],
  products: readonly Product[],
  productById: ReadonlyMap<number, Product>,
): {
  cartProducts: TakeawayCartProductContext[];
  standaloneAddonProducts: Product[];
} {
  const cartProducts: TakeawayCartProductContext[] = [];
  for (const item of reconciledCart) {
    const product = productById.get(item.productId);
    if (!product) continue;
    const selectedByGroup: Record<number, number[]> = {};
    for (const sel of item.modifiers) {
      if (sel.action && sel.action !== 'SELECTED') continue;
      const list = selectedByGroup[sel.groupId] ?? [];
      list.push(sel.modifierId);
      selectedByGroup[sel.groupId] = list;
    }
    cartProducts.push({ product, selectedByGroup });
  }

  const standaloneAddonProducts = products
    .filter((p) => isStandaloneAddonMenuProduct(p))
    .sort((a, b) => {
      const aMatch = STANDALONE_ADDON_CATEGORY_REGEX.test(a.categoryName ?? '') ? 0 : 1;
      const bMatch = STANDALONE_ADDON_CATEGORY_REGEX.test(b.categoryName ?? '') ? 0 : 1;
      return aMatch - bMatch;
    });

  return { cartProducts, standaloneAddonProducts };
}
