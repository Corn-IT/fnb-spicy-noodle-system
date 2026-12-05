import { IdSchema, OrderItemModifierSelectionSchema, type OrderItemModifierSelection } from '@fnb/shared';
import { z } from 'zod';

const DRAFT_PREFIX = 'fnb_qr_draft_cart_';
const DRAFT_TTL_MS = 4 * 60 * 60_000;
const DraftCartItemSchema = z.object({
  productId: IdSchema,
  name: z.string(),
  quantity: z.number().int().positive(),
  unitPrice: z.number().nonnegative(),
  modifiers: z.array(OrderItemModifierSelectionSchema),
  modifierLabels: z.array(z.string()),
});
type DraftCartItem = z.infer<typeof DraftCartItemSchema>;
type DraftRecord = { items: DraftCartItem[]; expiresAt: number };

export interface CartLineItem extends DraftCartItem {
  key: string;
  itemNote?: string;
}

export function qrCartLineKey(productId: number, modifiers: OrderItemModifierSelection[], itemNote = ''): string {
  if (!modifiers.length && !itemNote) return `${productId}-plain`;
  const modKey = modifiers
    .map((modifier) => `${modifier.groupId}:${modifier.modifierId}:${modifier.action ?? 'SELECTED'}:${modifier.substituteModifierId ?? ''}:${modifier.substituteName ?? ''}`)
    .sort()
    .join('|');
  return `${productId}-${modKey}-${itemNote}`;
}

function draftItems(input: unknown[]): DraftCartItem[] {
  const items = new Map<string, DraftCartItem>();
  for (const line of input) {
    const parsed = DraftCartItemSchema.safeParse(line);
    if (!parsed.success) continue;
    const item = parsed.data;
    const key = qrCartLineKey(item.productId, item.modifiers);
    const existing = items.get(key);
    if (existing) existing.quantity += item.quantity;
    else items.set(key, item);
  }
  return [...items.values()];
}

function readDraft(raw: string | null, now: number): DraftRecord | null {
  try {
    const parsed = JSON.parse(raw ?? 'null') as { items?: unknown; expiresAt?: unknown } | null;
    if (!Array.isArray(parsed?.items)) return null;
    const expiresAt = parsed.expiresAt ?? now + DRAFT_TTL_MS;
    if (typeof expiresAt !== 'number' || !Number.isFinite(expiresAt) || expiresAt <= now) return null;
    const items = draftItems(parsed.items);
    return items.length ? { expiresAt, items } : null;
  } catch {
    return null;
  }
}

export function pruneStoredQrDrafts(): void {
  try {
    const now = Date.now();
    const keys = Object.keys(localStorage).filter((key) => key.startsWith(DRAFT_PREFIX));
    for (const key of keys) {
      const raw = localStorage.getItem(key);
      const draft = readDraft(raw, now);
      if (!draft) localStorage.removeItem(key);
      else {
        const sanitized = JSON.stringify(draft);
        if (raw !== sanitized) localStorage.setItem(key, sanitized);
      }
    }
  } catch {
    // QR ordering remains available without storage.
  }
}

export function readStoredDraftCart(qrToken: string): CartLineItem[] {
  if (!qrToken) return [];
  try {
    const draft = readDraft(localStorage.getItem(DRAFT_PREFIX + qrToken), Date.now());
    return draft?.items.map((item) => ({ ...item, key: qrCartLineKey(item.productId, item.modifiers) })) ?? [];
  } catch {
    return [];
  }
}

export function writeStoredDraftCart(qrToken: string, cart: CartLineItem[]): void {
  if (!qrToken) return;
  const key = DRAFT_PREFIX + qrToken;
  try {
    const items = draftItems(cart);
    if (!items.length) {
      localStorage.removeItem(key);
      return;
    }
    const now = Date.now();
    const current = readDraft(localStorage.getItem(key), now);
    const unchanged = current && JSON.stringify(current.items) === JSON.stringify(items);
    localStorage.setItem(key, JSON.stringify({ expiresAt: unchanged ? current.expiresAt : now + DRAFT_TTL_MS, items }));
  } catch {
    // The in-memory cart is still usable.
  }
}

export function migrateStoredDraftCart(
  fromQrToken: string,
  toQrToken: string,
  currentCart: CartLineItem[],
): void {
  if (!toQrToken || fromQrToken === toQrToken) return;
  try {
    const existingTarget = readStoredDraftCart(toQrToken);
    if (currentCart.length > 0) {
      writeStoredDraftCart(toQrToken, [...existingTarget, ...currentCart]);
    }
    if (fromQrToken) {
      localStorage.removeItem(DRAFT_PREFIX + fromQrToken);
    }
  } catch {
    // Ignore storage quota errors
  }
}
