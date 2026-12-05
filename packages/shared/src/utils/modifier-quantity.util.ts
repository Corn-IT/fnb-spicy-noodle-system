export const MAX_MODIFIER_QUANTITY = 99;

export interface ParsedModifierSnapshotEntry {
  groupId?: number;
  modifierId?: number;
  name: string;
  extraPriceRaw: string | number;
  extraPrice: number;
  quantity: number;
  action?: 'SELECTED' | 'REMOVED_DEFAULT' | 'SUBSTITUTED';
  substituteModifierId?: number;
  substituteName?: string;
}

export interface SnapshotModifierSelection {
  groupId: number;
  modifierId: number;
  quantity?: number;
  action?: 'SELECTED' | 'REMOVED_DEFAULT' | 'SUBSTITUTED';
  substituteModifierId?: number;
  substituteName?: string;
}

export interface KitchenModifierDetail {
  name: string;
  quantity: number;
}

/**
 * Normalizes a modifier quantity to a positive integer bounded by `MAX_MODIFIER_QUANTITY`.
 * Missing, non-integer, or non-positive values fall back to `1` for backward compatibility.
 */
export function normalizeModifierQuantity(raw: unknown): number {
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 1) {
    return Math.min(MAX_MODIFIER_QUANTITY, raw);
  }
  return 1;
}

/**
 * Formats a modifier label with an `xN` suffix only when `quantity >= 2`.
 */
export function formatModifierLabel(name: string, quantity?: number | null): string {
  const trimmed = name.trim();
  const normalizedQty = normalizeModifierQuantity(quantity);
  return normalizedQty > 1 ? `${trimmed} x${normalizedQty}` : trimmed;
}

/**
 * Parses a legacy display modifier label that may end with ` xN` (e.g. `Xúc xích (5k) x2`)
 * back into its base modifier name and integer quantity.
 */
export function parseModifierLabelQuantity(label: string): KitchenModifierDetail {
  const trimmed = label.trim();
  const match = /^(.*?)\s+x([2-9]|[1-9]\d)$/i.exec(trimmed);
  if (match && match[1]?.trim()) {
    return {
      name: match[1].trim(),
      quantity: Math.min(MAX_MODIFIER_QUANTITY, Number(match[2])),
    };
  }
  return { name: trimmed, quantity: 1 };
}

/**
 * Formats the kitchen slip SL column value for a modifier line:
 * - returns `null` when modifier quantity is 1 (leave SL column blank),
 * - returns `xN` when parent item quantity is 1,
 * - returns `xN/món` when parent item quantity is >= 2.
 */
export function formatKitchenModifierQtyLabel(
  modifierQty: number,
  itemQty: number,
): string | null {
  const normalizedModQty = normalizeModifierQuantity(modifierQty);
  if (normalizedModQty <= 1) return null;
  return itemQty > 1 ? `x${normalizedModQty}/món` : `x${normalizedModQty}`;
}

/**
 * Validates `allowQuantity` group constraints:
 * `allowQuantity` cannot be combined with `isAutoSelect`, `allowSubstitution`, or `maxSelect < 2`.
 */
export function validateGroupQuantityRules(group: {
  allowQuantity?: boolean;
  isAutoSelect?: boolean;
  allowSubstitution?: boolean;
  maxSelect?: number;
}): string | null {
  if (!group.allowQuantity) return null;
  if (group.allowSubstitution) {
    return 'Nhóm đổi món chính không hỗ trợ chọn nhiều số lượng cho cùng một tuỳ chọn';
  }
  if (group.isAutoSelect) {
    return 'Nhóm tự động bật sẵn không hỗ trợ chọn nhiều số lượng cho cùng một tuỳ chọn';
  }
  if ((group.maxSelect ?? 1) < 2) {
    return 'Nhóm cho phép chọn số lượng phải có số lượng chọn tối đa từ 2 trở lên';
  }
  return null;
}

/**
 * Parses persisted `order_items.modifiers_snapshot` JSON into normalized entries.
 */
export function parseModifierSnapshotEntries(value: unknown): ParsedModifierSnapshotEntry[] {
  if (!Array.isArray(value)) return [];
  const entries: ParsedModifierSnapshotEntry[] = [];

  for (const raw of value) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const entry = raw as Record<string, unknown>;
    if (typeof entry.name !== 'string' || !entry.name.trim()) continue;

    const rawPrice = entry.extraPrice;
    const extraPriceRaw: string | number =
      typeof rawPrice === 'number' || typeof rawPrice === 'string' ? rawPrice : '0.00';
    const parsedPrice = Number(extraPriceRaw);
    const extraPrice = Number.isFinite(parsedPrice) && parsedPrice > 0 ? parsedPrice : 0;

    const action =
      entry.action === 'SELECTED' ||
      entry.action === 'REMOVED_DEFAULT' ||
      entry.action === 'SUBSTITUTED'
        ? entry.action
        : undefined;

    entries.push({
      ...(typeof entry.groupId === 'number' ? { groupId: entry.groupId } : {}),
      ...(typeof entry.modifierId === 'number' ? { modifierId: entry.modifierId } : {}),
      name: entry.name.trim(),
      extraPriceRaw,
      extraPrice,
      quantity: normalizeModifierQuantity(entry.quantity),
      ...(action ? { action } : {}),
      ...(typeof entry.substituteModifierId === 'number'
        ? { substituteModifierId: entry.substituteModifierId }
        : {}),
      ...(typeof entry.substituteName === 'string' && entry.substituteName.trim()
        ? { substituteName: entry.substituteName.trim() }
        : {}),
    });
  }

  return entries;
}

/** Extracts formatted modifier strings (with `xN` suffix when qty >= 2) from a JSON snapshot. */
export function extractModifierDisplayLabels(value: unknown): string[] {
  return parseModifierSnapshotEntries(value).map((entry) =>
    formatModifierLabel(entry.name, entry.quantity),
  );
}

/** Extracts formatted priced modifier strings (`extraPrice > 0`) from a JSON snapshot. */
export function extractPricedModifierLabels(value: unknown): string[] {
  return parseModifierSnapshotEntries(value)
    .filter((entry) => entry.extraPrice > 0)
    .map((entry) => formatModifierLabel(entry.name, entry.quantity));
}

/** Extracts structured modifier details `{ name, quantity }` for kitchen split printing. */
export function extractKitchenModifierDetails(value: unknown): KitchenModifierDetail[] {
  return parseModifierSnapshotEntries(value).map((entry) => ({
    name: entry.name,
    quantity: entry.quantity,
  }));
}

/** Extracts structured modifier selections for POS item editing, omitting `quantity` when 1. */
export function extractModifierSelections(value: unknown): SnapshotModifierSelection[] {
  return parseModifierSnapshotEntries(value).flatMap((entry) => {
    if (typeof entry.groupId !== 'number' || typeof entry.modifierId !== 'number') return [];
    return [
      {
        groupId: entry.groupId,
        modifierId: entry.modifierId,
        ...(entry.quantity > 1 ? { quantity: entry.quantity } : {}),
        ...(entry.action ? { action: entry.action } : {}),
        ...(entry.substituteModifierId !== undefined
          ? { substituteModifierId: entry.substituteModifierId }
          : {}),
        ...(entry.substituteName !== undefined ? { substituteName: entry.substituteName } : {}),
      },
    ];
  });
}

/**
 * Produces a canonical order-independent comparison key for an item's modifier selections/snapshot
 * so POS order merge, POS draft merge, and QR cart keys stay consistent across legacy and qty >= 2 items.
 */
export function buildCanonicalModifierKey(modifiers: unknown): string {
  if (!Array.isArray(modifiers) || modifiers.length === 0) return '';
  return modifiers
    .map((raw) => {
      const m = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<
        string,
        unknown
      >;
      const groupId = typeof m.groupId === 'number' ? m.groupId : null;
      const modifierId = typeof m.modifierId === 'number' ? m.modifierId : null;
      const action =
        m.action === 'REMOVED_DEFAULT' || m.action === 'SUBSTITUTED' ? m.action : 'SELECTED';
      const quantity = normalizeModifierQuantity(m.quantity);
      const substituteModifierId =
        typeof m.substituteModifierId === 'number' ? m.substituteModifierId : null;
      const substituteName = typeof m.substituteName === 'string' ? m.substituteName.trim() : '';
      return JSON.stringify([
        groupId,
        modifierId,
        action,
        quantity,
        substituteModifierId,
        substituteName,
      ]);
    })
    .sort()
    .join('|');
}
