import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pruneStoredQrDrafts, readStoredDraftCart, writeStoredDraftCart, type CartLineItem } from '@/lib/qr-draft-storage';

const storedKey = 'fnb_qr_draft_cart_fixture';
const line: CartLineItem = {
  key: '31-legacy-key-with-note',
  productId: 31,
  name: 'Mì cay',
  quantity: 1,
  unitPrice: 49_000,
  modifiers: [{ groupId: 2, modifierId: 5 }],
  modifierLabels: ['Cay 1'],
  itemNote: 'legacy note text',
};

describe('QR draft storage', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  it('removes legacy order and item notes, including notes embedded in old line keys', () => {
    localStorage.setItem(storedKey, JSON.stringify({
      items: [line, { ...line, key: 'note 2', itemNote: 'note 2' }],
      takeawayNote: 'legacy order note',
    }));
    localStorage.setItem('fnb-ui-preferences', '{}');
    pruneStoredQrDrafts();

    expect(localStorage.getItem(storedKey)).toBeTruthy();
    expect(localStorage.getItem(storedKey)).not.toMatch(/note|legacy-key/i);
    expect(readStoredDraftCart('fixture')).toEqual([
      expect.objectContaining({ productId: 31, quantity: 2, modifierLabels: ['Cay 1'] }),
    ]);
    expect(localStorage.getItem('fnb-ui-preferences')).toBe('{}');
  });

  it('expires drafts four hours after the last structural change, even after revisiting', () => {
    writeStoredDraftCart('fixture', [line]);
    vi.advanceTimersByTime(3 * 60 * 60_000);
    writeStoredDraftCart('fixture', [{ ...line, itemNote: 'different note' }]);
    expect(readStoredDraftCart('fixture')).toHaveLength(1);

    vi.advanceTimersByTime(60 * 60_000);
    expect(readStoredDraftCart('fixture')).toEqual([]);
    pruneStoredQrDrafts();
    expect(localStorage.getItem(storedKey)).toBeNull();
  });

  it('keeps valid choices when another persisted record is malformed', () => {
    localStorage.setItem('fnb_qr_draft_cart_broken', '{not-json');
    writeStoredDraftCart('fixture', [line]);
    pruneStoredQrDrafts();
    expect(localStorage.getItem('fnb_qr_draft_cart_broken')).toBeNull();
    expect(readStoredDraftCart('fixture')[0]?.modifiers).toEqual(line.modifiers);
    expect(readStoredDraftCart('another-qr')).toEqual([]);
  });
});
