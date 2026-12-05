import { describe, expect, it } from 'vitest';

import {
  MAX_MODIFIER_QUANTITY,
  buildCanonicalModifierKey,
  extractKitchenModifierDetails,
  extractModifierDisplayLabels,
  extractModifierSelections,
  extractPricedModifierLabels,
  formatKitchenModifierQtyLabel,
  formatModifierLabel,
  normalizeModifierQuantity,
  parseModifierLabelQuantity,
  parseModifierSnapshotEntries,
  validateGroupQuantityRules,
} from '../utils/modifier-quantity.util';

describe('modifier-quantity.util', () => {
  it('normalizes quantities safely with legacy fallback to 1 and upper bound clamping', () => {
    expect(normalizeModifierQuantity(undefined)).toBe(1);
    expect(normalizeModifierQuantity(null)).toBe(1);
    expect(normalizeModifierQuantity(0)).toBe(1);
    expect(normalizeModifierQuantity(-3)).toBe(1);
    expect(normalizeModifierQuantity(1.5)).toBe(1);
    expect(normalizeModifierQuantity('2')).toBe(1);
    expect(normalizeModifierQuantity(1)).toBe(1);
    expect(normalizeModifierQuantity(3)).toBe(3);
    expect(normalizeModifierQuantity(250)).toBe(MAX_MODIFIER_QUANTITY);
  });

  it('formats modifier labels with xN suffix only when quantity >= 2', () => {
    expect(formatModifierLabel('Xúc xích (5k)', undefined)).toBe('Xúc xích (5k)');
    expect(formatModifierLabel('  Xúc xích (5k) ', 1)).toBe('Xúc xích (5k)');
    expect(formatModifierLabel('Xúc xích (5k)', 2)).toBe('Xúc xích (5k) x2');
    expect(formatModifierLabel('Bò Mỹ (10k)', 5)).toBe('Bò Mỹ (10k) x5');
  });

  it('parses legacy display modifier labels containing xN suffixes', () => {
    expect(parseModifierLabelQuantity('Xúc xích (5k)')).toEqual({
      name: 'Xúc xích (5k)',
      quantity: 1,
    });
    expect(parseModifierLabelQuantity('Xúc xích (5k) x2')).toEqual({
      name: 'Xúc xích (5k)',
      quantity: 2,
    });
    expect(parseModifierLabelQuantity('Bánh mì x12')).toEqual({
      name: 'Bánh mì',
      quantity: 12,
    });
    expect(parseModifierLabelQuantity(' x2')).toEqual({ name: 'x2', quantity: 1 });
  });

  it('formats kitchen slip SL column labels based on modifier and item quantities', () => {
    expect(formatKitchenModifierQtyLabel(1, 1)).toBeNull();
    expect(formatKitchenModifierQtyLabel(1, 3)).toBeNull();
    expect(formatKitchenModifierQtyLabel(2, 1)).toBe('x2');
    expect(formatKitchenModifierQtyLabel(3, 2)).toBe('x3/món');
  });

  it('validates allowQuantity rules against auto-select, substitution, and maxSelect < 2', () => {
    expect(validateGroupQuantityRules({ allowQuantity: false })).toBeNull();
    expect(
      validateGroupQuantityRules({
        allowQuantity: true,
        isAutoSelect: false,
        allowSubstitution: false,
        maxSelect: 10,
      }),
    ).toBeNull();
    expect(
      validateGroupQuantityRules({
        allowQuantity: true,
        allowSubstitution: true,
        maxSelect: 5,
      }),
    ).toContain('đổi món chính');
    expect(
      validateGroupQuantityRules({
        allowQuantity: true,
        isAutoSelect: true,
        maxSelect: 5,
      }),
    ).toContain('tự động bật sẵn');
    expect(
      validateGroupQuantityRules({
        allowQuantity: true,
        isAutoSelect: false,
        allowSubstitution: false,
        maxSelect: 1,
      }),
    ).toContain('từ 2 trở lên');
    expect(validateGroupQuantityRules({ allowQuantity: true })).toContain('từ 2 trở lên');
  });

  it('parses JSON snapshots and extracts display labels, priced labels, kitchen details, and selections', () => {
    const rawSnapshot = [
      null,
      'invalid',
      { name: '   ' },
      { groupId: 1, modifierId: 11, name: 'Cấp độ 2', extraPrice: '0.00' },
      { groupId: 2, modifierId: 21, name: 'Xúc xích (5k)', extraPrice: '5000.00', quantity: 2 },
      { groupId: 2, modifierId: 22, name: 'Bò Mỹ (10k)', extraPrice: 10000, quantity: 1 },
      { groupId: 2, modifierId: 23, name: 'Hành thêm', extraPrice: 'bad', quantity: 3 },
      {
        groupId: 3,
        modifierId: 31,
        name: 'Không Hành lá',
        extraPrice: 0,
        action: 'REMOVED_DEFAULT',
      },
      {
        groupId: 4,
        modifierId: 41,
        name: 'Không Tôm (Thay bằng Mực)',
        extraPrice: 0,
        action: 'SUBSTITUTED',
        substituteModifierId: 42,
        substituteName: 'Mực',
      },
      { name: 'Legacy topping', extraPrice: 5000 },
    ];

    expect(parseModifierSnapshotEntries('not-an-array')).toEqual([]);
    const parsed = parseModifierSnapshotEntries(rawSnapshot);
    expect(parsed).toHaveLength(7);
    expect(parsed[1]).toMatchObject({
      groupId: 2,
      modifierId: 21,
      name: 'Xúc xích (5k)',
      extraPrice: 5000,
      quantity: 2,
    });
    expect(parsed[3]).toMatchObject({ extraPrice: 0, quantity: 3 });

    expect(extractModifierDisplayLabels(rawSnapshot)).toEqual([
      'Cấp độ 2',
      'Xúc xích (5k) x2',
      'Bò Mỹ (10k)',
      'Hành thêm x3',
      'Không Hành lá',
      'Không Tôm (Thay bằng Mực)',
      'Legacy topping',
    ]);

    expect(extractPricedModifierLabels(rawSnapshot)).toEqual([
      'Xúc xích (5k) x2',
      'Bò Mỹ (10k)',
      'Legacy topping',
    ]);

    expect(extractKitchenModifierDetails(rawSnapshot)).toEqual([
      { name: 'Cấp độ 2', quantity: 1 },
      { name: 'Xúc xích (5k)', quantity: 2 },
      { name: 'Bò Mỹ (10k)', quantity: 1 },
      { name: 'Hành thêm', quantity: 3 },
      { name: 'Không Hành lá', quantity: 1 },
      { name: 'Không Tôm (Thay bằng Mực)', quantity: 1 },
      { name: 'Legacy topping', quantity: 1 },
    ]);

    expect(extractModifierSelections(rawSnapshot)).toEqual([
      { groupId: 1, modifierId: 11 },
      { groupId: 2, modifierId: 21, quantity: 2 },
      { groupId: 2, modifierId: 22 },
      { groupId: 2, modifierId: 23, quantity: 3 },
      { groupId: 3, modifierId: 31, action: 'REMOVED_DEFAULT' },
      {
        groupId: 4,
        modifierId: 41,
        action: 'SUBSTITUTED',
        substituteModifierId: 42,
        substituteName: 'Mực',
      },
    ]);
  });

  it('builds canonical modifier keys regardless of array order or omitted quantity=1', () => {
    expect(buildCanonicalModifierKey([])).toBe('');
    expect(buildCanonicalModifierKey(null)).toBe('');

    const legacy = [
      { groupId: 2, modifierId: 20 },
      { groupId: 1, modifierId: 10 },
    ];
    const explicit = [
      { groupId: 1, modifierId: 10, quantity: 1, action: 'SELECTED' },
      { groupId: 2, modifierId: 20, quantity: 1 },
    ];
    const qtyTwo = [
      { groupId: 1, modifierId: 10, quantity: 1 },
      { groupId: 2, modifierId: 20, quantity: 2 },
    ];
    const malformed = ['bad-entry'];

    expect(buildCanonicalModifierKey(legacy)).toBe(buildCanonicalModifierKey(explicit));
    expect(buildCanonicalModifierKey(legacy)).not.toBe(buildCanonicalModifierKey(qtyTwo));
    expect(buildCanonicalModifierKey(malformed)).toBe('[null,null,"SELECTED",1,null,""]');
  });
});
