import { describe, expect, it } from 'vitest';

import { canSplitOrderItems, countActiveOrderUnits, ErrorCodes } from '../index';

describe('@fnb/shared order-split helpers', () => {
  it('exports POS_SPLIT_REQUIRES_MULTIPLE_ITEMS error code', () => {
    expect(ErrorCodes.POS_SPLIT_REQUIRES_MULTIPLE_ITEMS).toBe(
      'POS_SPLIT_REQUIRES_MULTIPLE_ITEMS',
    );
  });

  it('blocks splitting when total active units <= 1 (ignoring CANCELLED items)', () => {
    expect(countActiveOrderUnits([])).toBe(0);
    expect(canSplitOrderItems([])).toBe(false);

    expect(
      countActiveOrderUnits([{ quantity: 1, kitchenStatus: 'PRINTED' }]),
    ).toBe(1);
    expect(canSplitOrderItems([{ quantity: 1, kitchenStatus: 'PRINTED' }])).toBe(false);

    expect(
      countActiveOrderUnits([
        { quantity: 1, kitchenStatus: 'PRINTED' },
        { quantity: 3, kitchenStatus: 'CANCELLED' },
      ]),
    ).toBe(1);
    expect(
      canSplitOrderItems([
        { quantity: 1, kitchenStatus: 'NEW' },
        { quantity: 2, kitchenStatus: 'CANCELLED' },
      ]),
    ).toBe(false);
  });

  it('allows splitting when total active units >= 2 (single line qty>=2 or multiple lines)', () => {
    expect(canSplitOrderItems([{ quantity: 2, kitchenStatus: 'PRINTED' }])).toBe(true);
    expect(
      canSplitOrderItems([
        { quantity: 1, kitchenStatus: 'NEW' },
        { quantity: 1, kitchenStatus: 'PRINTED' },
      ]),
    ).toBe(true);
  });

  it('handles nullish/non-finite/negative quantities safely', () => {
    expect(countActiveOrderUnits(null)).toBe(0);
    expect(countActiveOrderUnits(undefined)).toBe(0);
    expect(
      countActiveOrderUnits([
        { quantity: Number.NaN, kitchenStatus: 'NEW' },
        { quantity: -2, kitchenStatus: 'PRINTED' },
        { quantity: 2.9, kitchenStatus: 'NEW' },
      ]),
    ).toBe(2);
  });
});
