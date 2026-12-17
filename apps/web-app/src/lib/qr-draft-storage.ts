import {
  IdSchema,
  OrderItemModifierSelectionSchema,
  buildCanonicalModifierKey,
  type OrderItemModifierSelection,
} from '@fnb/shared';
import { z } from 'zod';

const DRAFT_PREFIX = 'fnb_qr_draft_cart_';
const PENDING_SUBMISSION_PREFIX = 'fnb_qr_pending_sub_';
const DRAFT_TTL_MS = 4 * 60 * 60_000;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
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
  const modKey = buildCanonicalModifierKey(modifiers);
  if (!modKey && !itemNote) return `${productId}-plain`;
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

function generateUuidV4(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function readPendingSubmissionId(qrToken: string): string | null {
  if (!qrToken) return null;
  try {
    const raw = localStorage.getItem(PENDING_SUBMISSION_PREFIX + qrToken);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { id?: unknown; expiresAt?: unknown } | null;
    if (
      typeof parsed?.id !== 'string' ||
      !UUID_PATTERN.test(parsed.id) ||
      typeof parsed.expiresAt !== 'number' ||
      parsed.expiresAt <= Date.now()
    ) {
      localStorage.removeItem(PENDING_SUBMISSION_PREFIX + qrToken);
      return null;
    }
    return parsed.id;
  } catch {
    return null;
  }
}

export function ensurePendingSubmissionId(qrToken: string): string {
  const existing = readPendingSubmissionId(qrToken);
  if (existing) return existing;
  const nextId = generateUuidV4();
  if (qrToken) {
    try {
      localStorage.setItem(
        PENDING_SUBMISSION_PREFIX + qrToken,
        JSON.stringify({ id: nextId, expiresAt: Date.now() + DRAFT_TTL_MS }),
      );
    } catch {
      // Storage unavailable: keep generated ID for current attempt.
    }
  }
  return nextId;
}

export function clearPendingSubmissionId(qrToken: string): void {
  if (!qrToken) return;
  try {
    localStorage.removeItem(PENDING_SUBMISSION_PREFIX + qrToken);
  } catch {
    // Best effort cleanup.
  }
}
