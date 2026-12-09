import { describe, expect, it } from 'vitest';

import {
  ModifierGroupMode,
  deriveModifierGroupMode,
  getProductOrderability,
  normalizeModifierKey,
  validateModifierGroupRules,
  validateProductModifierGroups,
} from '../utils/modifier-group-rules.util';

describe('modifier-group-rules.util', () => {
  it('normalizes Vietnamese keys consistently across case, spacing, đ/Đ, and diacritics', () => {
    expect(normalizeModifierKey('')).toBe('');
    expect(normalizeModifierKey('  Đồ   ăn   THÊM  ')).toBe('do an them');
    expect(normalizeModifierKey('do an them')).toBe('do an them');
    expect(normalizeModifierKey('Nấm Kim Châm')).toBe('nam kim cham');
  });

  it('derives the 4 explicit ModifierGroupMode values accurately', () => {
    expect(
      deriveModifierGroupMode({
        allowSubstitution: true,
        isAutoSelect: true,
        allowQuantity: false,
        maxSelect: 3,
      }),
    ).toBe(ModifierGroupMode.SUBSTITUTION);

    expect(
      deriveModifierGroupMode({
        allowSubstitution: false,
        isAutoSelect: true,
        allowQuantity: false,
        maxSelect: 6,
      }),
    ).toBe(ModifierGroupMode.INCLUDED_DEFAULT);

    expect(
      deriveModifierGroupMode({
        allowSubstitution: false,
        isAutoSelect: false,
        allowQuantity: true,
        maxSelect: 10,
      }),
    ).toBe(ModifierGroupMode.MULTI);

    expect(
      deriveModifierGroupMode({
        allowSubstitution: false,
        isAutoSelect: false,
        allowQuantity: false,
        maxSelect: 3,
      }),
    ).toBe(ModifierGroupMode.MULTI);

    expect(
      deriveModifierGroupMode({
        allowSubstitution: false,
        isAutoSelect: false,
        allowQuantity: false,
        maxSelect: 1,
      }),
    ).toBe(ModifierGroupMode.SINGLE);
  });

  it('rejects empty group/option names, duplicate option names, and duplicate group names (diacritic-insensitive)', () => {
    expect(validateModifierGroupRules({ name: '  ', modifiers: [{ name: 'A' }] })).toContain('Tên nhóm');
    expect(validateModifierGroupRules({ name: 'Size', modifiers: [] })).toContain('ít nhất một tuỳ chọn');
    expect(validateModifierGroupRules({ name: 'Size', modifiers: [{ name: ' ' }] })).toContain('chưa nhập tên');
    expect(
      validateModifierGroupRules({
        name: 'Đồ ăn thêm',
        modifiers: [
          { name: 'Xúc xích', extraPrice: 5000 },
          { name: 'xuc xich', extraPrice: 5000 },
        ],
      }),
    ).toContain('bị trùng');

    expect(
      validateProductModifierGroups([
        { name: 'Cấp độ cay', isRequired: true, maxSelect: 1, modifiers: [{ name: 'Cấp 0', extraPrice: 0 }] },
        { name: 'Cap do cay', isRequired: false, maxSelect: 1, modifiers: [{ name: 'Cấp 1', extraPrice: 0 }] },
      ]),
    ).toContain('bị trùng trong cùng sản phẩm');
  });

  it('enforces 0đ pricing on Auto/Substitution, min-2 items on Substitution, and default/qty limits', () => {
    expect(
      validateModifierGroupRules({
        name: 'Đồ ăn mặc định',
        isAutoSelect: true,
        modifiers: [{ name: 'Rau', extraPrice: 5000, isDefaultChecked: true }],
      }),
    ).toContain('0đ');

    expect(
      validateModifierGroupRules({
        name: 'Đồ ăn chính',
        isAutoSelect: true,
        allowSubstitution: true,
        modifiers: [{ name: 'Tôm', extraPrice: 10000, isDefaultChecked: true }],
      }),
    ).toContain('ít nhất 2 thành phần');

    expect(
      validateModifierGroupRules({
        name: 'Đồ ăn chính',
        isAutoSelect: true,
        allowSubstitution: true,
        modifiers: [
          { name: 'Tôm', extraPrice: 5000, isDefaultChecked: true, allowedSubstituteNames: ['Mực'], defaultSubstituteName: 'Mực' },
          { name: 'Mực', extraPrice: 0, isDefaultChecked: true, allowedSubstituteNames: ['Tôm'], defaultSubstituteName: 'Tôm' },
        ],
      }),
    ).toContain('0đ');

    expect(
      validateModifierGroupRules({
        name: 'Đồ ăn thêm',
        allowQuantity: true,
        maxSelect: 100,
        modifiers: [{ name: 'Xúc xích', extraPrice: 5000 }],
      }),
    ).toContain('99');

    expect(
      validateModifierGroupRules({
        name: 'Đồ ăn thêm',
        allowQuantity: true,
        maxSelect: 5,
        modifiers: [{ name: 'Xúc xích', extraPrice: 5000, isDefaultChecked: true }],
      }),
    ).toContain('không hỗ trợ bật sẵn mặc định');

    expect(
      validateModifierGroupRules({
        name: 'Size',
        isRequired: true,
        maxSelect: 1,
        modifiers: [
          { name: 'Size M', extraPrice: 0, isDefaultChecked: true },
          { name: 'Size L', extraPrice: 5000, isDefaultChecked: true },
        ],
      }),
    ).toContain('tối đa 1 mục');

    expect(
      validateProductModifierGroups([
        {
          name: 'Cấp độ cay',
          isRequired: true,
          maxSelect: 1,
          modifiers: [
            { name: 'Cấp 0', extraPrice: 0, isDefaultChecked: true },
            { name: 'Cấp 1', extraPrice: 0, isDefaultChecked: false },
          ],
        },
        {
          name: 'Đồ ăn thêm',
          isRequired: false,
          maxSelect: 10,
          allowQuantity: true,
          modifiers: [{ name: 'Xúc xích', extraPrice: 5000 }],
        },
      ]),
    ).toBeNull();
  });

  it('computes product orderability for out-of-stock products vs exhausted mandatory/optional groups', () => {
    expect(
      getProductOrderability({ isAvailable: false, modifierGroups: [] }),
    ).toEqual({ orderable: false, reason: 'PRODUCT_OUT_OF_STOCK' });

    expect(
      getProductOrderability({ isAvailable: true, isHidden: true, modifierGroups: [] }),
    ).toEqual({ orderable: false, reason: 'PRODUCT_HIDDEN' });

    expect(
      getProductOrderability({
        isAvailable: true,
        modifierGroups: [
          {
            name: 'Chọn Cỡ Nồi Lẩu',
            isRequired: true,
            modifiers: [
              { isAvailable: false },
              { isAvailable: false },
            ],
          },
        ],
      }),
    ).toEqual({
      orderable: false,
      reason: 'REQUIRED_GROUP_EXHAUSTED',
      exhaustedGroupNames: ['Chọn Cỡ Nồi Lẩu'],
    });

    expect(
      getProductOrderability({
        isAvailable: true,
        modifierGroups: [
          {
            name: 'Đồ ăn món chính',
            isRequired: false,
            isAutoSelect: true,
            allowSubstitution: true,
            modifiers: [{ isAvailable: false }, { isAvailable: false }],
          },
        ],
      }),
    ).toEqual({
      orderable: false,
      reason: 'REQUIRED_GROUP_EXHAUSTED',
      exhaustedGroupNames: ['Đồ ăn món chính'],
    });

    // Optional group or optional auto-select garnish exhausted should NOT block ordering the main dish
    expect(
      getProductOrderability({
        isAvailable: true,
        modifierGroups: [
          {
            name: 'Đồ ăn mặc định (0đ)',
            isRequired: false,
            isAutoSelect: true,
            modifiers: [{ isAvailable: false }],
          },
          {
            name: 'Đồ ăn thêm',
            isRequired: false,
            modifiers: [{ isAvailable: false }],
          },
        ],
      }),
    ).toEqual({ orderable: true });
  });
});
