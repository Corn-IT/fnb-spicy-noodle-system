import { describe, expect, it } from 'vitest';

import type { PosMenuSelectedItem } from '../../components/pos-menu-types';
import { findMatchingDraftIndex } from '../order-item-merge';

const tea: PosMenuSelectedItem = {
  productId: 102,
  name: 'Trà Đào',
  quantity: 1,
  unitPrice: 30000,
  modifiers: [],
  modifierLabels: [],
};

const noodle = (level: number): PosMenuSelectedItem => ({
  productId: 101,
  name: 'Mì Bò Mỹ',
  quantity: 1,
  unitPrice: 45000,
  modifiers: [{ modifierId: 10 + level } as PosMenuSelectedItem['modifiers'][number]],
  modifierLabels: [`Cấp độ ${level}`],
});

describe('findMatchingDraftIndex', () => {
  it('matches the same product with the same options and note', () => {
    expect(findMatchingDraftIndex([noodle(2), tea], { ...tea, quantity: 2 })).toBe(1);
    expect(findMatchingDraftIndex([noodle(2)], noodle(2))).toBe(0);
  });

  it('keeps different spice levels, prices or notes on separate lines', () => {
    expect(findMatchingDraftIndex([noodle(2)], noodle(5))).toBe(-1);
    expect(findMatchingDraftIndex([tea], { ...tea, itemNote: 'Ít đá' })).toBe(-1);
    expect(findMatchingDraftIndex([tea], { ...tea, unitPrice: 35000 })).toBe(-1);
  });

  it('keeps different topping quantities on separate lines while merging identical canonical modifier quantities', () => {
    const withX1: PosMenuSelectedItem = {
      productId: 88,
      name: 'Mì Sườn Sụn',
      quantity: 1,
      unitPrice: 60000,
      modifiers: [
        { groupId: 40, modifierId: 401 },
        { groupId: 40, modifierId: 402, quantity: 1 },
      ],
      modifierLabels: ['Bò Mỹ (10k)', 'Xúc xích (5k)'],
    };
    const withX1Reordered: PosMenuSelectedItem = {
      ...withX1,
      modifiers: [
        { groupId: 40, modifierId: 402 },
        { groupId: 40, modifierId: 401, quantity: 1 },
      ],
    };
    const withX2: PosMenuSelectedItem = {
      ...withX1,
      unitPrice: 65000,
      modifiers: [
        { groupId: 40, modifierId: 401 },
        { groupId: 40, modifierId: 402, quantity: 2 },
      ],
      modifierLabels: ['Bò Mỹ (10k)', 'Xúc xích (5k) x2'],
    };

    expect(findMatchingDraftIndex([withX1], withX1Reordered)).toBe(0);
    expect(findMatchingDraftIndex([withX1], withX2)).toBe(-1);
  });
});
