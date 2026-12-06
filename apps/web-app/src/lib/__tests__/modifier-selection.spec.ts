import type { Product } from '@fnb/shared';
import { describe, expect, it } from 'vitest';

import {
  computeOrderModifiersPayload,
  getGroupSelectedQuantityTotal,
  getSubstitutionHintText,
  hydrateModifierSelectionFromExisting,
  inferModifierSelectionsFromLabels,
  isProductModifierSelectionValid,
  resolveSubstituteForUncheckedModifier,
  stepModifierOptionQuantity,
  toggleModifierOptionSelection,
} from '../modifier-selection';

const spicyComboNoodle: Product = {
  id: 1,
  name: 'Mì Cay Hải Sản',
  price: 55000,
  station: 'BEP_NAU',
  isAvailable: true,
  imageUrl: null,
  sortOrder: 1,
  comboItems: [],
  modifierGroups: [
    {
      id: 10,
      name: 'Cấp độ cay',
      isRequired: true,
      maxSelect: 1,
      modifiers: [
        { id: 101, name: 'Cấp 0', extraPrice: 0, isDefaultChecked: true, isAvailable: true },
        { id: 102, name: 'Cấp 3', extraPrice: 0, isDefaultChecked: false, isAvailable: true },
        { id: 103, name: 'Cấp 7 (Tạm hết)', extraPrice: 0, isDefaultChecked: false, isAvailable: false },
      ],
    },
    {
      id: 20,
      name: 'Topping',
      isRequired: false,
      maxSelect: 5,
      modifiers: [
        { id: 201, name: 'Thêm Bò Mỹ', extraPrice: 20000, isAvailable: true },
        { id: 202, name: 'Thêm Phô Mai', extraPrice: 10000, isAvailable: true },
        { id: 203, name: 'Trứng Cút (Tạm hết)', extraPrice: 5000, isAvailable: false },
      ],
    },
    {
      id: 30,
      name: 'Gia vị đi kèm',
      isRequired: false,
      maxSelect: 2,
      isAutoSelect: true,
      modifiers: [
        { id: 301, name: 'Hành lá', extraPrice: 0, isDefaultChecked: true, isAvailable: true },
        { id: 302, name: 'Nấm kim châm', extraPrice: 0, isDefaultChecked: true, isAvailable: true },
      ],
    },
    {
      id: 40,
      name: 'Loại mì',
      isRequired: true,
      maxSelect: 3,
      allowSubstitution: true,
      modifiers: [
        { id: 401, name: 'Mì Hàn Quốc', extraPrice: 0, defaultSubstituteName: 'Bún tươi', isAvailable: true },
        { id: 402, name: 'Bún tươi', extraPrice: 0, isAvailable: true },
        { id: 403, name: 'Miến dong', extraPrice: 0, isAvailable: true },
      ],
    },
  ],
};

describe('modifier-selection hydration & round-trip', () => {
  it('hydrates radio, checkbox, REMOVED_DEFAULT, and SUBSTITUTED selections back into editable state', () => {
    const initialSelections = [
      { groupId: 10, modifierId: 102 },
      { groupId: 20, modifierId: 201 },
      { groupId: 20, modifierId: 202 },
      { groupId: 30, modifierId: 301, action: 'REMOVED_DEFAULT' as const },
      {
        groupId: 40,
        modifierId: 401,
        action: 'SUBSTITUTED' as const,
        substituteModifierId: 403,
        substituteName: 'Miến dong',
      },
    ];

    const hydrated = hydrateModifierSelectionFromExisting(spicyComboNoodle, initialSelections);

    expect(hydrated.selectedByGroup[10]).toEqual([102]);
    expect(hydrated.selectedByGroup[20]).toEqual([201, 202]);
    // Hành lá (301) unchecked; Nấm kim châm (302) kept checked
    expect(hydrated.selectedByGroup[30]).toEqual([302]);
    // Mì Hàn Quốc (401) unchecked; remaining kept with manual substitute 403
    expect(hydrated.selectedByGroup[40]).toEqual([402, 403]);
    expect(hydrated.manualSubstituteByModifierId[401]).toBe(403);
    expect(isProductModifierSelectionValid(spicyComboNoodle, hydrated.selectedByGroup)).toBe(true);

    const recomputed = computeOrderModifiersPayload(
      spicyComboNoodle,
      hydrated.selectedByGroup,
      hydrated.manualSubstituteByModifierId,
    );
    expect(recomputed.extraPrice).toBe(30000);
    expect(recomputed.modifierLabels).toEqual([
      'Cấp 3',
      'Thêm Bò Mỹ',
      'Thêm Phô Mai',
      'Không Hành lá',
      'Không Mì Hàn Quốc (Thay bằng Miến dong)',
    ]);
  });

  it('gracefully drops deleted or out-of-stock modifiers and falls back to default valid radio', () => {
    const hydrated = hydrateModifierSelectionFromExisting(spicyComboNoodle, [
      { groupId: 10, modifierId: 103 }, // unavailable radio modifier
      { groupId: 20, modifierId: 203 }, // unavailable topping
      { groupId: 20, modifierId: 9999 }, // deleted modifier ID
    ]);

    expect(hydrated.selectedByGroup[10]).toEqual([101]);
    expect(hydrated.selectedByGroup[20]).toEqual([]);
    expect(isProductModifierSelectionValid(spicyComboNoodle, hydrated.selectedByGroup)).toBe(true);
  });

  it('reconstructs structured selections from legacy display labels via inferModifierSelectionsFromLabels', () => {
    const inferred = inferModifierSelectionsFromLabels(spicyComboNoodle, [
      'Cấp 3',
      'Thêm Phô Mai',
      'Không Nấm kim châm',
      'Không Mì Hàn Quốc (Thay bằng Bún tươi)',
    ]);

    expect(inferred).toEqual([
      { groupId: 10, modifierId: 102 },
      { groupId: 20, modifierId: 202 },
      { groupId: 30, modifierId: 302, action: 'REMOVED_DEFAULT' },
      {
        groupId: 40,
        modifierId: 401,
        action: 'SUBSTITUTED',
        substituteModifierId: 402,
        substituteName: 'Bún tươi',
      },
    ]);
  });

  it('respects allowedSubstituteNames matrix: REMOVED_DEFAULT for unswappable Ngao and filtered substitutes for Tôm', () => {
    const seafoodMatrixProduct: Product = {
      id: 2,
      name: 'Mì Cay Hải Sản Matrix',
      price: 69000,
      station: 'BEP_NAU',
      isAvailable: true,
      imageUrl: null,
      sortOrder: 1,
      comboItems: [],
      modifierGroups: [
        {
          id: 50,
          name: 'Đồ ăn món chính',
          isRequired: false,
          maxSelect: 3,
          isAutoSelect: true,
          allowSubstitution: true,
          modifiers: [
            {
              id: 501,
              name: 'Ngao',
              extraPrice: 0,
              isDefaultChecked: true,
              isAvailable: true,
              defaultSubstituteName: null,
              allowedSubstituteNames: [],
            },
            {
              id: 502,
              name: 'Tôm',
              extraPrice: 0,
              isDefaultChecked: true,
              isAvailable: true,
              defaultSubstituteName: 'Mực',
              allowedSubstituteNames: ['Mực'],
            },
            {
              id: 503,
              name: 'Mực',
              extraPrice: 0,
              isDefaultChecked: true,
              isAvailable: true,
              defaultSubstituteName: 'Tôm',
              allowedSubstituteNames: ['Tôm', 'Ngao'],
            },
          ],
        },
      ],
    };

    const group = seafoodMatrixProduct.modifierGroups[0]!;
    expect(getSubstitutionHintText(group, group.modifiers[0]!)).toBe(
      '(Bỏ tích → Không Ngao, không đổi món)',
    );
    expect(getSubstitutionHintText(group, group.modifiers[1]!)).toBe(
      '(Bỏ tích → Thay bằng Mực)',
    );

    // Uncheck Ngao -> must NOT substitute with Tôm/Mực; emits REMOVED_DEFAULT
    const ngaoSubInfo = resolveSubstituteForUncheckedModifier(group, group.modifiers[0]!, [502, 503], {});
    expect(ngaoSubInfo).toEqual({
      substituteModifier: null,
      substituteName: '',
      availableSubstitutes: [],
    });

    const tomSubInfo = resolveSubstituteForUncheckedModifier(group, group.modifiers[1]!, [501, 503], {});
    expect(tomSubInfo.availableSubstitutes.map((m) => m.name)).toEqual(['Mực']);

    // Unchecking both Ngao and Tôm (keeping Mực): Ngao -> REMOVED_DEFAULT, Tôm -> SUBSTITUTED(Mực)
    const payload = computeOrderModifiersPayload(seafoodMatrixProduct, { 50: [503] });
    expect(payload.modifiers).toEqual([
      { groupId: 50, modifierId: 501, action: 'REMOVED_DEFAULT' },
      {
        groupId: 50,
        modifierId: 502,
        action: 'SUBSTITUTED',
        substituteModifierId: 503,
        substituteName: 'Mực',
      },
    ]);
    expect(payload.modifierLabels).toEqual([
      'Không Ngao',
      'Không Tôm (Thay bằng Mực)',
    ]);

    // Round-trip hydration & label inference preserve REMOVED_DEFAULT + SUBSTITUTED
    const hydrated = hydrateModifierSelectionFromExisting(seafoodMatrixProduct, payload.modifiers);
    expect(hydrated.selectedByGroup[50]).toEqual([503]);
    expect(hydrated.manualSubstituteByModifierId[502]).toBe(503);

    expect(inferModifierSelectionsFromLabels(seafoodMatrixProduct, payload.modifierLabels)).toEqual(
      payload.modifiers,
    );

    // Empty chosenIds in allowSubstitution violates min-1 guard
    expect(isProductModifierSelectionValid(seafoodMatrixProduct, { 50: [] })).toBe(false);
  });

  it('supports allowQuantity toggle, cumulative maxSelect cap, extraPrice*qty, hydration and validation', () => {
    const qtyProduct: Product = {
      id: 9,
      name: 'Mì Sườn Sụn',
      price: 45000,
      station: 'BEP_NAU',
      isAvailable: true,
      imageUrl: null,
      sortOrder: 1,
      comboItems: [],
      modifierGroups: [
        {
          id: 40,
          name: 'Đồ ăn thêm',
          isRequired: false,
          maxSelect: 4,
          isAutoSelect: false,
          allowSubstitution: false,
          allowQuantity: true,
          modifiers: [
            { id: 401, name: 'Bò Mỹ (10k)', extraPrice: 10000, isAvailable: true },
            { id: 402, name: 'Xúc xích (5k)', extraPrice: 5000, isAvailable: true },
            { id: 403, name: 'Tôm viên (5k)', extraPrice: 5000, isAvailable: true },
          ],
        },
      ],
    };
    const group = qtyProduct.modifierGroups[0]!;

    let selectedByGroup: Record<number, number[]> = { 40: [] };
    let qtyById: Record<number, number> = {};

    // Tap Bò Mỹ -> qty=1, then tap again -> unselected, then select both Bò Mỹ + Xúc xích
    let res = toggleModifierOptionSelection({
      group,
      modifierId: 401,
      selectedByGroup,
      modifierQuantityById: qtyById,
    });
    expect(res).toEqual({
      selectedByGroup: { 40: [401] },
      modifierQuantityById: { 401: 1 },
      blockedByMinSubstitute: false,
    });

    res = toggleModifierOptionSelection({
      group,
      modifierId: 401,
      selectedByGroup: res.selectedByGroup,
      modifierQuantityById: res.modifierQuantityById,
    });
    expect(res).toEqual({
      selectedByGroup: { 40: [] },
      modifierQuantityById: {},
      blockedByMinSubstitute: false,
    });

    res = toggleModifierOptionSelection({
      group,
      modifierId: 401,
      selectedByGroup: res.selectedByGroup,
      modifierQuantityById: res.modifierQuantityById,
    });
    res = toggleModifierOptionSelection({
      group,
      modifierId: 402,
      selectedByGroup: res.selectedByGroup,
      modifierQuantityById: res.modifierQuantityById,
    });
    selectedByGroup = res.selectedByGroup;
    qtyById = res.modifierQuantityById;
    expect(getGroupSelectedQuantityTotal(group, selectedByGroup[40] ?? [], qtyById)).toBe(2);

    // Step Xúc xích up twice: 1 -> 2 -> 3 (total = 4 === maxSelect)
    let stepRes = stepModifierOptionQuantity({
      group,
      modifierId: 402,
      delta: 1,
      selectedByGroup,
      modifierQuantityById: qtyById,
    });
    stepRes = stepModifierOptionQuantity({
      group,
      modifierId: 402,
      delta: 1,
      selectedByGroup: stepRes.selectedByGroup,
      modifierQuantityById: stepRes.modifierQuantityById,
    });
    expect(stepRes.modifierQuantityById[402]).toBe(3);
    expect(
      getGroupSelectedQuantityTotal(group, stepRes.selectedByGroup[40] ?? [], stepRes.modifierQuantityById),
    ).toBe(4);

    // Further increment blocked at cap
    const blockedInc = stepModifierOptionQuantity({
      group,
      modifierId: 402,
      delta: 1,
      selectedByGroup: stepRes.selectedByGroup,
      modifierQuantityById: stepRes.modifierQuantityById,
    });
    expect(blockedInc.modifierQuantityById[402]).toBe(3);

    // Selecting new option blocked at cap
    const blockedNew = toggleModifierOptionSelection({
      group,
      modifierId: 403,
      selectedByGroup: stepRes.selectedByGroup,
      modifierQuantityById: stepRes.modifierQuantityById,
    });
    expect(blockedNew.selectedByGroup[40]).toEqual([401, 402]);

    // Validate payload: Bò Mỹ (qty=1 omitted), Xúc xích (qty=3 kept), extraPrice = 10000 + 15000 = 25000
    const payload = computeOrderModifiersPayload(
      qtyProduct,
      stepRes.selectedByGroup,
      {},
      stepRes.modifierQuantityById,
    );
    expect(payload.extraPrice).toBe(25000);
    expect(payload.modifierLabels).toEqual(['Bò Mỹ (10k)', 'Xúc xích (5k) x3']);
    expect(payload.modifiers).toEqual([
      { groupId: 40, modifierId: 401 },
      { groupId: 40, modifierId: 402, quantity: 3 },
    ]);

    // Round-trip hydration + label inference preserve quantities
    const hydrated = hydrateModifierSelectionFromExisting(qtyProduct, payload.modifiers);
    expect(hydrated.selectedByGroup[40]).toEqual([401, 402]);
    expect(hydrated.modifierQuantityById).toEqual({ 401: 1, 402: 3 });
    expect(inferModifierSelectionsFromLabels(qtyProduct, payload.modifierLabels)).toEqual(payload.modifiers);

    // Over-cap state rejected by validation helper
    expect(
      isProductModifierSelectionValid(qtyProduct, stepRes.selectedByGroup, stepRes.modifierQuantityById),
    ).toBe(true);
    expect(isProductModifierSelectionValid(qtyProduct, { 40: [401, 402] }, { 401: 2, 402: 3 })).toBe(false);

    // Decrementing 1 -> 0 unselects option cleanly
    const afterDec = stepModifierOptionQuantity({
      group,
      modifierId: 401,
      delta: -1,
      selectedByGroup: stepRes.selectedByGroup,
      modifierQuantityById: stepRes.modifierQuantityById,
    });
    expect(afterDec.selectedByGroup[40]).toEqual([402]);
    expect(afterDec.modifierQuantityById[401]).toBeUndefined();
  });

  it('allows unchecking optional SINGLE groups, blocks exhausted mandatory groups, and forces 0đ extraPrice on auto/substitution', () => {
    const product: Product = {
      id: 99,
      name: 'Mì Test Edge Cases',
      price: 55000,
      station: 'BEP_NAU',
      isAvailable: true,
      imageUrl: null,
      sortOrder: 1,
      comboItems: [],
      modifierGroups: [
        {
          id: 1,
          name: 'Mức ớt (Tuỳ chọn)',
          isRequired: false,
          maxSelect: 1,
          isAutoSelect: false,
          allowSubstitution: false,
          allowQuantity: false,
          modifiers: [
            { id: 11, name: 'Ít ớt', extraPrice: 0, isDefaultChecked: false, isAvailable: true },
            { id: 12, name: 'Nhiều ớt', extraPrice: 0, isDefaultChecked: false, isAvailable: true },
          ],
        },
        {
          id: 2,
          name: 'Cấp cay (Bắt buộc hết)',
          isRequired: true,
          maxSelect: 1,
          isAutoSelect: false,
          allowSubstitution: false,
          allowQuantity: false,
          modifiers: [
            { id: 21, name: 'Cấp 1', extraPrice: 0, isDefaultChecked: true, isAvailable: false },
          ],
        },
        {
          id: 3,
          name: 'Mặc định 0đ (Corrupt legacy price)',
          isRequired: false,
          maxSelect: 1,
          isAutoSelect: true,
          allowSubstitution: false,
          allowQuantity: false,
          modifiers: [
            { id: 31, name: 'Kim chi', extraPrice: 5000, isDefaultChecked: true, isAvailable: true },
          ],
        },
      ],
    };

    // Optional SINGLE toggles on and back off to empty array
    const selectOpt = toggleModifierOptionSelection({
      group: product.modifierGroups[0]!,
      modifierId: 11,
      selectedByGroup: {},
      modifierQuantityById: {},
    });
    expect(selectOpt.selectedByGroup[1]).toEqual([11]);
    const deselectOpt = toggleModifierOptionSelection({
      group: product.modifierGroups[0]!,
      modifierId: 11,
      selectedByGroup: selectOpt.selectedByGroup,
      modifierQuantityById: {},
    });
    expect(deselectOpt.selectedByGroup[1]).toEqual([]);

    // Exhausted required group fails validation even though modifier count > 0
    expect(isProductModifierSelectionValid(product, { 2: [21], 3: [31] })).toBe(false);

    // Auto-select group ignores corrupted non-zero extraPrice in computed payload
    const payload = computeOrderModifiersPayload(product, { 3: [] });
    expect(payload.extraPrice).toBe(0);
    expect(payload.modifiers).toEqual([
      { groupId: 3, modifierId: 31, action: 'REMOVED_DEFAULT' },
    ]);
  });

  it('honors defaultSubstituteName: null (-- Không đổi tự động --) without forcing auto-swap while supporting manual swap & revert and falling back when active default is out of stock', () => {
    const product: Product = {
      id: 4,
      name: 'Mì Hải Sản No Auto Sub',
      price: 69000,
      station: 'BEP_NAU',
      isAvailable: true,
      imageUrl: null,
      sortOrder: 4,
      comboItems: [],
      modifierGroups: [
        {
          id: 417,
          name: 'Đồ ăn món chính',
          isRequired: false,
          maxSelect: 3,
          isAutoSelect: true,
          allowSubstitution: true,
          modifiers: [
            {
              id: 1384,
              name: 'Ngao',
              extraPrice: 0,
              isDefaultChecked: true,
              isAvailable: true,
              defaultSubstituteName: null,
              allowedSubstituteNames: [],
            },
            {
              id: 1385,
              name: 'Tôm',
              extraPrice: 0,
              isDefaultChecked: true,
              isAvailable: true,
              defaultSubstituteName: null,
              allowedSubstituteNames: ['Ngao', 'Mực'],
            },
            {
              id: 1386,
              name: 'Mực',
              extraPrice: 0,
              isDefaultChecked: true,
              isAvailable: true,
              defaultSubstituteName: 'Tôm',
              allowedSubstituteNames: ['Ngao', 'Tôm'],
            },
          ],
        },
      ],
    };

    const group = product.modifierGroups[0]!;
    const tom = group.modifiers[1]!;

    // Hint communicates no automatic swap + optional manual swaps
    expect(getSubstitutionHintText(group, tom)).toBe(
      '(Bỏ tích → Không Tôm; có thể đổi sang Ngao, Mực)',
    );

    // Uncheck Tôm while Ngao & Mực checked -> stays REMOVED_DEFAULT (no auto swap!)
    expect(resolveSubstituteForUncheckedModifier(group, tom, [1384, 1386], {})).toEqual({
      substituteModifier: null,
      substituteName: '',
      availableSubstitutes: [group.modifiers[0]!, group.modifiers[2]!],
    });
    // Even if only 1 allowed substitute (Mực) remains checked, do NOT silently auto-swap
    expect(resolveSubstituteForUncheckedModifier(group, tom, [1386], {})).toEqual({
      substituteModifier: null,
      substituteName: '',
      availableSubstitutes: [group.modifiers[2]!],
    });
    expect(computeOrderModifiersPayload(product, { 417: [1384, 1386] }, {})).toEqual({
      extraPrice: 0,
      modifiers: [{ groupId: 417, modifierId: 1385, action: 'REMOVED_DEFAULT' }],
      modifierLabels: ['Không Tôm'],
    });

    // Manual pick -> SUBSTITUTED to Mực
    expect(
      computeOrderModifiersPayload(product, { 417: [1384, 1386] }, { 1385: 1386 }),
    ).toEqual({
      extraPrice: 0,
      modifiers: [
        {
          groupId: 417,
          modifierId: 1385,
          action: 'SUBSTITUTED',
          substituteModifierId: 1386,
          substituteName: 'Mực',
        },
      ],
      modifierLabels: ['Không Tôm (Thay bằng Mực)'],
    });

    // Rehydrating saved REMOVED_DEFAULT stays unswapped; SUBSTITUTED preserves manual sub
    const hydratedRemoved = hydrateModifierSelectionFromExisting(product, [
      { groupId: 417, modifierId: 1385, action: 'REMOVED_DEFAULT' },
    ]);
    expect(hydratedRemoved.manualSubstituteByModifierId).toEqual({});
    expect(
      computeOrderModifiersPayload(
        product,
        hydratedRemoved.selectedByGroup,
        hydratedRemoved.manualSubstituteByModifierId,
      ).modifiers,
    ).toEqual([{ groupId: 417, modifierId: 1385, action: 'REMOVED_DEFAULT' }]);

    const hydratedManualSub = hydrateModifierSelectionFromExisting(product, [
      {
        groupId: 417,
        modifierId: 1385,
        action: 'SUBSTITUTED',
        substituteModifierId: 1386,
      },
    ]);
    expect(hydratedManualSub.manualSubstituteByModifierId).toEqual({ 1385: 1386 });

    // Non-happy: active defaultSubstituteName ('Tôm') on Mực is out of stock -> falls back to Ngao
    const outOfStockGroup = {
      ...group,
      modifiers: group.modifiers.map((m) =>
        m.id === 1385 ? { ...m, isAvailable: false } : m,
      ),
    };
    const muk = outOfStockGroup.modifiers[2]!;
    expect(resolveSubstituteForUncheckedModifier(outOfStockGroup, muk, [1384], {})).toEqual({
      substituteModifier: outOfStockGroup.modifiers[0]!,
      substituteName: 'Ngao',
      availableSubstitutes: [outOfStockGroup.modifiers[0]!],
    });
  });
});
