import {
  DEFAULT_DRINK_SIZE_MODIFIER_GROUP,
  MAX_MODIFIER_QUANTITY,
  ModifierGroupMode,
  deriveModifierGroupMode,
  normalizeModifierKey,
  normalizeSubstituteNameList,
  syncSubstitutionRulesOnModifierChange,
  validateGroupSubstitutionRules,
  type Product,
  type ProductStation,
  type UpdateProductInput,
} from '@fnb/shared';

let nextClientKeyCounter = 0;

export function createModifierClientKey(prefix: 'grp' | 'mod'): string {
  nextClientKeyCounter += 1;
  return `${prefix}-${nextClientKeyCounter}`;
}

export type ModifierPresetKey =
  | 'SIZE'
  | 'SPICE'
  | 'INCLUDED_DEFAULT'
  | 'SUBSTITUTION'
  | 'EXTRA_TOPPING';

export interface EditableModifier {
  clientKey: string;
  id?: number;
  name: string;
  extraPrice: number | '';
  isDefaultChecked: boolean;
  isAvailable: boolean;
  defaultSubstituteName: string;
  allowedSubstituteNames: string[] | null;
  pendingRenameFrom?: string;
}

export interface GroupModeDraftCache {
  singleOrMultiMaxSelectText?: string;
  singleOrMultiIsRequired?: boolean;
  allowQuantity?: boolean;
  defaultCheckedKeys?: string[];
  extraPriceByKey?: Record<string, number | ''>;
  substitutionByKey?: Record<
    string,
    {
      defaultSubstituteName: string;
      allowedSubstituteNames: string[] | null;
    }
  >;
}

export interface EditableModifierGroup {
  clientKey: string;
  id?: number;
  name: string;
  mode: ModifierGroupMode;
  isRequired: boolean;
  maxSelect: number;
  maxSelectText: string;
  isAutoSelect: boolean;
  allowSubstitution: boolean;
  allowQuantity: boolean;
  modifiers: EditableModifier[];
  draftCache?: GroupModeDraftCache;
}

export interface EditableComboItem {
  productId: number;
  quantity: number;
}

export interface ModifierRowValidationResult {
  nameError?: string;
  priceError?: string;
}

export interface GroupValidationResult {
  groupNameError?: string;
  maxSelectError?: string;
  substitutionCountError?: string;
  defaultOverLimitError?: string;
  warningMessages: string[];
  modifierErrors: Record<string, ModifierRowValidationResult>;
  hasErrors: boolean;
}

export interface ProductModifierValidationSummary {
  isValid: boolean;
  hasWarnings: boolean;
  firstErrorGroupKey?: string;
  firstErrorInputId?: string;
  groupResults: Record<string, GroupValidationResult>;
}

/** Maps persisted product modifier groups into drawer form state with stable clientKeys, modes, and sanitized substitution rules. */
export function hydrateEditableModifierGroups(
  modifierGroups: Product['modifierGroups'],
): EditableModifierGroup[] {
  return modifierGroups.map((g) => {
    const allowSubstitution = g.allowSubstitution ?? false;
    const isAutoSelect = Boolean(g.isAutoSelect || allowSubstitution);
    const allowQuantity = !isAutoSelect && !allowSubstitution && Boolean(g.allowQuantity);
    const mode = deriveModifierGroupMode({
      allowSubstitution,
      isAutoSelect,
      allowQuantity,
      maxSelect: g.maxSelect,
    });
    const siblingNames = g.modifiers.map((item) => item.name.trim()).filter(Boolean);
    const effectiveMaxSelect =
      mode === ModifierGroupMode.SINGLE
        ? 1
        : mode === ModifierGroupMode.MULTI
          ? Math.max(2, g.maxSelect)
          : Math.max(1, g.modifiers.length);

    return {
      clientKey: createModifierClientKey('grp'),
      id: g.id,
      name: g.name,
      mode,
      isRequired: mode === ModifierGroupMode.INCLUDED_DEFAULT || mode === ModifierGroupMode.SUBSTITUTION ? false : g.isRequired,
      maxSelect: effectiveMaxSelect,
      maxSelectText: String(effectiveMaxSelect),
      isAutoSelect,
      allowSubstitution,
      allowQuantity,
      modifiers: g.modifiers.map((m) => {
        const modName = m.name.trim();
        const fallbackLegacyAllowed = siblingNames.filter((candidate) => candidate !== modName);
        const allowedSubstituteNames = allowSubstitution
          ? Array.isArray(m.allowedSubstituteNames)
            ? (normalizeSubstituteNameList(m.allowedSubstituteNames, modName) ?? [])
            : fallbackLegacyAllowed
          : null;
        const hasExplicitMatrix = Array.isArray(m.allowedSubstituteNames);
        const rawDefault = m.defaultSubstituteName?.trim() ?? '';
        const defaultSubstituteName =
          allowSubstitution && allowedSubstituteNames
            ? rawDefault === ''
              ? hasExplicitMatrix
                ? ''
                : (allowedSubstituteNames[0] ?? '')
              : allowedSubstituteNames.includes(rawDefault)
                ? rawDefault
                : (allowedSubstituteNames[0] ?? '')
            : '';

        return {
          clientKey: createModifierClientKey('mod'),
          id: m.id,
          name: m.name,
          extraPrice: isAutoSelect || allowSubstitution ? 0 : m.extraPrice,
          isDefaultChecked: isAutoSelect || allowSubstitution ? true : (m.isDefaultChecked ?? false),
          isAvailable: m.isAvailable ?? true,
          defaultSubstituteName,
          allowedSubstituteNames,
        };
      }),
    };
  });
}

export function buildSizePresetGroup(): EditableModifierGroup {
  return {
    clientKey: createModifierClientKey('grp'),
    name: DEFAULT_DRINK_SIZE_MODIFIER_GROUP.name,
    mode: ModifierGroupMode.SINGLE,
    isRequired: DEFAULT_DRINK_SIZE_MODIFIER_GROUP.isRequired,
    maxSelect: DEFAULT_DRINK_SIZE_MODIFIER_GROUP.maxSelect,
    maxSelectText: String(DEFAULT_DRINK_SIZE_MODIFIER_GROUP.maxSelect),
    isAutoSelect: DEFAULT_DRINK_SIZE_MODIFIER_GROUP.isAutoSelect,
    allowSubstitution: DEFAULT_DRINK_SIZE_MODIFIER_GROUP.allowSubstitution,
    allowQuantity: DEFAULT_DRINK_SIZE_MODIFIER_GROUP.allowQuantity,
    modifiers: DEFAULT_DRINK_SIZE_MODIFIER_GROUP.modifiers.map((m) => ({
      clientKey: createModifierClientKey('mod'),
      name: m.name,
      extraPrice: m.extraPrice,
      isDefaultChecked: m.isDefaultChecked,
      isAvailable: m.isAvailable,
      defaultSubstituteName: m.defaultSubstituteName ?? '',
      allowedSubstituteNames: null,
    })),
  };
}

export function buildSpicePresetGroup(): EditableModifierGroup {
  return {
    clientKey: createModifierClientKey('grp'),
    name: 'Cấp độ cay',
    mode: ModifierGroupMode.SINGLE,
    isRequired: true,
    maxSelect: 1,
    maxSelectText: '1',
    isAutoSelect: false,
    allowSubstitution: false,
    allowQuantity: false,
    modifiers: Array.from({ length: 8 }, (_, i) => ({
      clientKey: createModifierClientKey('mod'),
      name: `Cấp độ ${i}`,
      extraPrice: 0,
      isDefaultChecked: false,
      isAvailable: true,
      defaultSubstituteName: '',
      allowedSubstituteNames: null,
    })),
  };
}

export function buildDefaultGarnishPresetGroup(): EditableModifierGroup {
  return {
    clientKey: createModifierClientKey('grp'),
    name: 'Đồ ăn mặc định (0đ)',
    mode: ModifierGroupMode.INCLUDED_DEFAULT,
    isRequired: false,
    maxSelect: 6,
    maxSelectText: '6',
    isAutoSelect: true,
    allowSubstitution: false,
    allowQuantity: false,
    modifiers: ['Tôm viên', 'Xúc xích', 'Ngô', 'Rau', 'Nấm kim châm', 'Kim chi'].map((item) => ({
      clientKey: createModifierClientKey('mod'),
      name: item,
      extraPrice: 0,
      isDefaultChecked: true,
      isAvailable: true,
      defaultSubstituteName: '',
      allowedSubstituteNames: null,
    })),
  };
}

export function buildMainIngredientSubstitutionPresetGroup(): EditableModifierGroup {
  return {
    clientKey: createModifierClientKey('grp'),
    name: 'Đồ ăn chính của món',
    mode: ModifierGroupMode.SUBSTITUTION,
    isRequired: false,
    maxSelect: 3,
    maxSelectText: '3',
    isAutoSelect: true,
    allowSubstitution: true,
    allowQuantity: false,
    modifiers: [
      {
        clientKey: createModifierClientKey('mod'),
        name: 'Ngao',
        extraPrice: 0,
        isDefaultChecked: true,
        isAvailable: true,
        defaultSubstituteName: '',
        allowedSubstituteNames: [],
      },
      {
        clientKey: createModifierClientKey('mod'),
        name: 'Tôm',
        extraPrice: 0,
        isDefaultChecked: true,
        isAvailable: true,
        defaultSubstituteName: 'Mực',
        allowedSubstituteNames: ['Mực', 'Ngao'],
      },
      {
        clientKey: createModifierClientKey('mod'),
        name: 'Mực',
        extraPrice: 0,
        isDefaultChecked: true,
        isAvailable: true,
        defaultSubstituteName: 'Tôm',
        allowedSubstituteNames: ['Tôm', 'Ngao'],
      },
    ],
  };
}

export function buildExtraToppingPresetGroup(): EditableModifierGroup {
  return {
    clientKey: createModifierClientKey('grp'),
    name: 'Đồ ăn thêm',
    mode: ModifierGroupMode.MULTI,
    isRequired: false,
    maxSelect: 10,
    maxSelectText: '10',
    isAutoSelect: false,
    allowSubstitution: false,
    allowQuantity: true,
    modifiers: [
      { clientKey: createModifierClientKey('mod'), name: 'Xúc xích', extraPrice: 5000, isDefaultChecked: false, isAvailable: true, defaultSubstituteName: '', allowedSubstituteNames: null },
      { clientKey: createModifierClientKey('mod'), name: 'Tôm viên', extraPrice: 5000, isDefaultChecked: false, isAvailable: true, defaultSubstituteName: '', allowedSubstituteNames: null },
      { clientKey: createModifierClientKey('mod'), name: 'Đậu hũ', extraPrice: 5000, isDefaultChecked: false, isAvailable: true, defaultSubstituteName: '', allowedSubstituteNames: null },
      { clientKey: createModifierClientKey('mod'), name: 'Bò Mỹ', extraPrice: 10000, isDefaultChecked: false, isAvailable: true, defaultSubstituteName: '', allowedSubstituteNames: null },
      { clientKey: createModifierClientKey('mod'), name: 'Sườn sụn', extraPrice: 10000, isDefaultChecked: false, isAvailable: true, defaultSubstituteName: '', allowedSubstituteNames: null },
      { clientKey: createModifierClientKey('mod'), name: 'Ngao', extraPrice: 5000, isDefaultChecked: false, isAvailable: true, defaultSubstituteName: '', allowedSubstituteNames: null },
      { clientKey: createModifierClientKey('mod'), name: 'Tôm', extraPrice: 10000, isDefaultChecked: false, isAvailable: true, defaultSubstituteName: '', allowedSubstituteNames: null },
      { clientKey: createModifierClientKey('mod'), name: 'Mực', extraPrice: 10000, isDefaultChecked: false, isAvailable: true, defaultSubstituteName: '', allowedSubstituteNames: null },
      { clientKey: createModifierClientKey('mod'), name: 'Kim chi', extraPrice: 5000, isDefaultChecked: false, isAvailable: true, defaultSubstituteName: '', allowedSubstituteNames: null },
      { clientKey: createModifierClientKey('mod'), name: 'Nấm kim châm', extraPrice: 5000, isDefaultChecked: false, isAvailable: true, defaultSubstituteName: '', allowedSubstituteNames: null },
    ],
  };
}

export function buildBlankModifierGroup(): EditableModifierGroup {
  return {
    clientKey: createModifierClientKey('grp'),
    name: '',
    mode: ModifierGroupMode.SINGLE,
    isRequired: false,
    maxSelect: 1,
    maxSelectText: '1',
    isAutoSelect: false,
    allowSubstitution: false,
    allowQuantity: false,
    modifiers: [
      {
        clientKey: createModifierClientKey('mod'),
        name: '',
        extraPrice: 0,
        isDefaultChecked: false,
        isAvailable: true,
        defaultSubstituteName: '',
        allowedSubstituteNames: null,
      },
    ],
  };
}

/** Finds an existing group matching a quick preset so users cannot accidentally insert duplicates. */
export function findPresetGroupIndex(
  groups: readonly EditableModifierGroup[],
  presetKey: ModifierPresetKey,
): number {
  return groups.findIndex((g) => {
    const key = normalizeModifierKey(g.name);
    switch (presetKey) {
      case 'SIZE':
        return key === 'size' || key.startsWith('size ');
      case 'SPICE':
        return key === 'cap do cay' || key === 'do cay';
      case 'INCLUDED_DEFAULT':
        return (
          key.startsWith('do an mac dinh') ||
          g.mode === ModifierGroupMode.INCLUDED_DEFAULT
        );
      case 'SUBSTITUTION':
        return (
          key.startsWith('do an chinh') ||
          key.startsWith('do an mon chinh') ||
          g.mode === ModifierGroupMode.SUBSTITUTION
        );
      case 'EXTRA_TOPPING':
        return key === 'do an them';
    }
  });
}

export interface PresetCatalogEntry {
  key: ModifierPresetKey;
  label: string;
  build: () => EditableModifierGroup;
}

const ALL_PRESET_ENTRIES: Record<ModifierPresetKey, PresetCatalogEntry> = {
  SIZE: {
    key: 'SIZE',
    label: 'Size (M +0đ / L +5k)',
    build: buildSizePresetGroup,
  },
  SPICE: {
    key: 'SPICE',
    label: 'Cấp độ cay (0–7)',
    build: buildSpicePresetGroup,
  },
  INCLUDED_DEFAULT: {
    key: 'INCLUDED_DEFAULT',
    label: 'Đồ ăn mặc định (0đ)',
    build: buildDefaultGarnishPresetGroup,
  },
  SUBSTITUTION: {
    key: 'SUBSTITUTION',
    label: 'Đồ ăn chính (Đổi món)',
    build: buildMainIngredientSubstitutionPresetGroup,
  },
  EXTRA_TOPPING: {
    key: 'EXTRA_TOPPING',
    label: 'Đồ ăn thêm (+Giá)',
    build: buildExtraToppingPresetGroup,
  },
};

/** Orders quick-insert presets contextually based on the selected kitchen station. */
export function getOrderedPresetsForStation(station: ProductStation): PresetCatalogEntry[] {
  const order: ModifierPresetKey[] =
    station === 'PHA_CHE'
      ? ['SIZE', 'EXTRA_TOPPING', 'INCLUDED_DEFAULT', 'SPICE', 'SUBSTITUTION']
      : ['SPICE', 'INCLUDED_DEFAULT', 'SUBSTITUTION', 'EXTRA_TOPPING', 'SIZE'];
  return order.map((key) => ALL_PRESET_ENTRIES[key]);
}

/** Reorders an array immutably by moving an item between indices. */
export function moveItemByIndex<T>(items: readonly T[], fromIndex: number, toIndex: number): T[] {
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= items.length ||
    toIndex >= items.length ||
    fromIndex === toIndex
  ) {
    return [...items];
  }
  const copy = [...items];
  const [moved] = copy.splice(fromIndex, 1);
  if (moved !== undefined) {
    copy.splice(toIndex, 0, moved);
  }
  return copy;
}

/** Switches a group cleanly among the 4 UX modes while caching prior mode config non-destructively. */
export function switchGroupMode(
  group: EditableModifierGroup,
  nextMode: ModifierGroupMode,
): EditableModifierGroup {
  if (group.mode === nextMode) return group;

  const cache: GroupModeDraftCache = { ...group.draftCache };

  if (group.mode === ModifierGroupMode.SINGLE || group.mode === ModifierGroupMode.MULTI) {
    cache.singleOrMultiIsRequired = group.isRequired;
    cache.defaultCheckedKeys = group.modifiers
      .filter((m) => m.isDefaultChecked)
      .map((m) => m.clientKey);
    cache.extraPriceByKey = Object.fromEntries(
      group.modifiers.map((m) => [m.clientKey, m.extraPrice]),
    );
    if (group.mode === ModifierGroupMode.MULTI) {
      cache.singleOrMultiMaxSelectText = group.maxSelectText;
      cache.allowQuantity = group.allowQuantity;
    }
  } else if (group.mode === ModifierGroupMode.SUBSTITUTION) {
    cache.substitutionByKey = Object.fromEntries(
      group.modifiers.map((m) => [
        m.clientKey,
        {
          defaultSubstituteName: m.defaultSubstituteName,
          allowedSubstituteNames: Array.isArray(m.allowedSubstituteNames)
            ? [...m.allowedSubstituteNames]
            : null,
        },
      ]),
    );
  }

  const restoreExtraPrice = (m: EditableModifier): number | '' =>
    cache.extraPriceByKey && m.clientKey in cache.extraPriceByKey
      ? cache.extraPriceByKey[m.clientKey]!
      : m.extraPrice;

  if (nextMode === ModifierGroupMode.SINGLE) {
    const defaultKeys = new Set(cache.defaultCheckedKeys ?? []);
    let assignedDefault = false;
    const modifiers = group.modifiers.map((m) => {
      const wantDefault =
        (group.mode === ModifierGroupMode.MULTI ? m.isDefaultChecked : defaultKeys.has(m.clientKey)) &&
        !assignedDefault;
      if (wantDefault) assignedDefault = true;
      return {
        ...m,
        extraPrice: restoreExtraPrice(m),
        isDefaultChecked: wantDefault,
        allowedSubstituteNames: null,
        defaultSubstituteName: '',
      };
    });
    return {
      ...group,
      mode: ModifierGroupMode.SINGLE,
      isAutoSelect: false,
      allowSubstitution: false,
      allowQuantity: false,
      isRequired:
        group.mode === ModifierGroupMode.MULTI
          ? group.isRequired
          : (cache.singleOrMultiIsRequired ?? false),
      maxSelect: 1,
      maxSelectText: '1',
      modifiers,
      draftCache: cache,
    };
  }

  if (nextMode === ModifierGroupMode.MULTI) {
    const allowQuantity = cache.allowQuantity ?? false;
    const cachedMax = Number.parseInt(cache.singleOrMultiMaxSelectText ?? '', 10);
    const nextMax = Number.isFinite(cachedMax) && cachedMax >= 2
      ? cachedMax
      : Math.max(2, group.modifiers.length);
    const defaultKeys = new Set(
      group.mode === ModifierGroupMode.SINGLE
        ? group.modifiers.filter((m) => m.isDefaultChecked).map((m) => m.clientKey)
        : (cache.defaultCheckedKeys ?? []),
    );
    let keptDefaultCount = 0;
    const modifiers = group.modifiers.map((m) => {
      let isDefaultChecked = false;
      if (!allowQuantity && defaultKeys.has(m.clientKey) && keptDefaultCount < nextMax) {
        isDefaultChecked = true;
        keptDefaultCount += 1;
      }
      return {
        ...m,
        extraPrice: restoreExtraPrice(m),
        isDefaultChecked,
        allowedSubstituteNames: null,
        defaultSubstituteName: '',
      };
    });
    return {
      ...group,
      mode: ModifierGroupMode.MULTI,
      isAutoSelect: false,
      allowSubstitution: false,
      allowQuantity,
      isRequired:
        group.mode === ModifierGroupMode.SINGLE
          ? group.isRequired
          : (cache.singleOrMultiIsRequired ?? false),
      maxSelect: nextMax,
      maxSelectText: String(nextMax),
      modifiers,
      draftCache: cache,
    };
  }

  if (nextMode === ModifierGroupMode.INCLUDED_DEFAULT) {
    const nextMax = Math.max(1, group.modifiers.length);
    return {
      ...group,
      mode: ModifierGroupMode.INCLUDED_DEFAULT,
      isAutoSelect: true,
      allowSubstitution: false,
      allowQuantity: false,
      isRequired: false,
      maxSelect: nextMax,
      maxSelectText: String(nextMax),
      modifiers: group.modifiers.map((m) => ({
        ...m,
        extraPrice: 0,
        isDefaultChecked: true,
        allowedSubstituteNames: null,
        defaultSubstituteName: '',
      })),
      draftCache: cache,
    };
  }

  // SUBSTITUTION
  const siblingNames = group.modifiers.map((item) => item.name.trim()).filter(Boolean);
  const nextMax = Math.max(1, group.modifiers.length);
  const modifiers = group.modifiers.map((m) => {
    const modName = m.name.trim();
    const validSiblings = siblingNames.filter((candidate) => candidate !== modName);
    const cachedSub = cache.substitutionByKey?.[m.clientKey];
    const allowedSubstituteNames = cachedSub
      ? Array.isArray(cachedSub.allowedSubstituteNames)
        ? cachedSub.allowedSubstituteNames.filter((target) => validSiblings.includes(target.trim()))
        : validSiblings
      : validSiblings;
    const desiredDefault = (cachedSub?.defaultSubstituteName ?? '').trim();
    const defaultSubstituteName = cachedSub
      ? desiredDefault === ''
        ? ''
        : allowedSubstituteNames.includes(desiredDefault)
          ? desiredDefault
          : (allowedSubstituteNames[0] ?? '')
      : (allowedSubstituteNames[0] ?? '');

    return {
      ...m,
      extraPrice: 0,
      isDefaultChecked: true,
      allowedSubstituteNames,
      defaultSubstituteName,
    };
  });

  return {
    ...group,
    mode: ModifierGroupMode.SUBSTITUTION,
    isAutoSelect: true,
    allowSubstitution: true,
    allowQuantity: false,
    isRequired: false,
    maxSelect: nextMax,
    maxSelectText: String(nextMax),
    modifiers,
    draftCache: cache,
  };
}

export function applyGroupPatch(
  group: EditableModifierGroup,
  patch: Partial<EditableModifierGroup>,
): EditableModifierGroup {
  if (patch.mode && patch.mode !== group.mode) {
    return switchGroupMode(group, patch.mode);
  }

  let updated: EditableModifierGroup = { ...group, ...patch };

  if (patch.maxSelectText !== undefined && patch.maxSelect === undefined) {
    const trimmed = patch.maxSelectText.trim();
    if (/^\d+$/.test(trimmed)) {
      updated.maxSelect = Number.parseInt(trimmed, 10);
    }
  }

  if (patch.allowQuantity === true) {
    if (updated.mode !== ModifierGroupMode.MULTI) {
      updated = switchGroupMode(updated, ModifierGroupMode.MULTI);
    }
    const nextMax = Math.max(updated.maxSelect, 2);
    updated = {
      ...updated,
      allowQuantity: true,
      isAutoSelect: false,
      allowSubstitution: false,
      maxSelect: nextMax,
      maxSelectText: String(nextMax),
      modifiers: updated.modifiers.map((m) => ({
        ...m,
        isDefaultChecked: false,
        allowedSubstituteNames: null,
        defaultSubstituteName: '',
      })),
    };
  } else if (patch.allowQuantity === false) {
    updated = {
      ...updated,
      allowQuantity: false,
    };
  }

  if (patch.isAutoSelect !== undefined && patch.mode === undefined) {
    if (patch.isAutoSelect) {
      updated = switchGroupMode(updated, ModifierGroupMode.INCLUDED_DEFAULT);
    } else if (updated.mode === ModifierGroupMode.INCLUDED_DEFAULT || updated.mode === ModifierGroupMode.SUBSTITUTION) {
      updated = switchGroupMode(updated, updated.modifiers.length > 1 ? ModifierGroupMode.MULTI : ModifierGroupMode.SINGLE);
    }
  }

  if (patch.allowSubstitution === true && patch.mode === undefined) {
    updated = switchGroupMode(updated, ModifierGroupMode.SUBSTITUTION);
  } else if (patch.allowSubstitution === false && patch.mode === undefined && updated.mode === ModifierGroupMode.SUBSTITUTION) {
    updated = switchGroupMode(updated, ModifierGroupMode.INCLUDED_DEFAULT);
  }

  return updated;
}

export function appendBlankModifier(group: EditableModifierGroup): EditableModifierGroup {
  const isAuto =
    group.mode === ModifierGroupMode.INCLUDED_DEFAULT ||
    group.mode === ModifierGroupMode.SUBSTITUTION;
  const nextModifiers: EditableModifier[] = [
    ...group.modifiers,
    {
      clientKey: createModifierClientKey('mod'),
      name: '',
      extraPrice: 0,
      isDefaultChecked: isAuto,
      isAvailable: true,
      defaultSubstituteName: '',
      allowedSubstituteNames: group.mode === ModifierGroupMode.SUBSTITUTION ? [] : null,
    },
  ];
  const nextMax = isAuto ? Math.max(group.maxSelect, nextModifiers.length) : group.maxSelect;
  return {
    ...group,
    maxSelect: nextMax,
    maxSelectText: isAuto ? String(nextMax) : group.maxSelectText,
    modifiers: nextModifiers,
  };
}

export function applyModifierPatch(
  group: EditableModifierGroup,
  modIdx: number,
  patch: Partial<EditableModifier>,
): EditableModifierGroup {
  const prevMod = group.modifiers[modIdx];
  const isAuto =
    group.mode === ModifierGroupMode.INCLUDED_DEFAULT ||
    group.mode === ModifierGroupMode.SUBSTITUTION;

  const nextModifiers = group.modifiers.map((m, mIdx) => {
    // In SINGLE mode, marking a row as default clears default on siblings (radio semantics)
    if (
      group.mode === ModifierGroupMode.SINGLE &&
      patch.isDefaultChecked === true &&
      mIdx !== modIdx
    ) {
      return { ...m, isDefaultChecked: false };
    }
    if (mIdx !== modIdx) return m;

    const prevTrimmed = m.name.trim();
    const nextTrimmed = patch.name !== undefined ? patch.name.trim() : prevTrimmed;
    const nextRow: EditableModifier = { ...m, ...patch };
    if (patch.name !== undefined) {
      if (nextTrimmed === '') {
        // Giữ lại tên cũ tạm thời khi người dùng xoá trắng để gõ tên mới, tránh làm mất liên kết đổi món ở các lựa chọn khác.
        nextRow.pendingRenameFrom = m.pendingRenameFrom || prevTrimmed || undefined;
      } else {
        nextRow.pendingRenameFrom = undefined;
      }
    }
    if (isAuto) {
      nextRow.extraPrice = 0;
      nextRow.isDefaultChecked = true;
    } else if (group.allowQuantity) {
      nextRow.isDefaultChecked = false;
    }

    if (patch.name !== undefined && Array.isArray(nextRow.allowedSubstituteNames)) {
      nextRow.allowedSubstituteNames =
        normalizeSubstituteNameList(nextRow.allowedSubstituteNames, patch.name) ?? [];
      if (
        nextRow.defaultSubstituteName.trim() &&
        !nextRow.allowedSubstituteNames.includes(nextRow.defaultSubstituteName.trim())
      ) {
        nextRow.defaultSubstituteName = nextRow.allowedSubstituteNames[0] ?? '';
      }
    }
    return nextRow;
  });

  const renameSource = prevMod ? (prevMod.pendingRenameFrom || prevMod.name).trim() : '';
  const patchedNameTrimmed = patch.name !== undefined ? patch.name.trim() : '';
  const syncedModifiers =
    group.allowSubstitution && patch.name !== undefined && prevMod && patchedNameTrimmed !== ''
      ? syncSubstitutionRulesOnModifierChange(nextModifiers, {
          type: 'rename',
          oldName: renameSource,
          newName: patch.name,
        }).map((m) => ({
          ...m,
          defaultSubstituteName: m.defaultSubstituteName ?? '',
          allowedSubstituteNames: m.allowedSubstituteNames ?? null,
        }))
      : nextModifiers;

  return {
    ...group,
    modifiers: syncedModifiers,
  };
}

export function applyToggleAllowedSubstitute(
  group: EditableModifierGroup,
  modIdx: number,
  targetName: string,
  checked: boolean,
): EditableModifierGroup {
  return {
    ...group,
    modifiers: group.modifiers.map((m, mIdx) => {
      if (mIdx !== modIdx) return m;
      const modName = m.name.trim();
      const siblingNames = group.modifiers
        .map((other) => other.name.trim())
        .filter((nameVal) => nameVal && nameVal !== modName);
      const currentAllowed = Array.isArray(m.allowedSubstituteNames)
        ? m.allowedSubstituteNames
        : siblingNames;
      const rawNext = checked
        ? [...currentAllowed, targetName]
        : currentAllowed.filter((entry) => entry.trim() !== targetName);
      const nextAllowed = normalizeSubstituteNameList(rawNext, modName) ?? [];
      const currentDefault = m.defaultSubstituteName.trim();
      const nextDefault =
        currentDefault === ''
          ? ''
          : nextAllowed.includes(currentDefault)
            ? currentDefault
            : (nextAllowed[0] ?? '');

      return {
        ...m,
        allowedSubstituteNames: nextAllowed,
        defaultSubstituteName: nextDefault,
      };
    }),
  };
}

export function applySetAllAllowedSubstitutes(
  group: EditableModifierGroup,
  modIdx: number,
  selectAll: boolean,
): EditableModifierGroup {
  return {
    ...group,
    modifiers: group.modifiers.map((m, mIdx) => {
      if (mIdx !== modIdx) return m;
      const modName = m.name.trim();
      const siblingNames = group.modifiers
        .map((other) => other.name.trim())
        .filter((nameVal) => nameVal && nameVal !== modName);
      const nextAllowed = selectAll ? normalizeSubstituteNameList(siblingNames, modName) ?? [] : [];
      const currentDefault = m.defaultSubstituteName.trim();
      const nextDefault =
        currentDefault === ''
          ? ''
          : nextAllowed.includes(currentDefault)
            ? currentDefault
            : (nextAllowed[0] ?? '');
      return {
        ...m,
        allowedSubstituteNames: nextAllowed,
        defaultSubstituteName: nextDefault,
      };
    }),
  };
}

export function applyRemoveModifier(
  group: EditableModifierGroup,
  modIdx: number,
): EditableModifierGroup {
  const removedMod = group.modifiers[modIdx];
  const filtered = group.modifiers.filter((_, mIdx) => mIdx !== modIdx);
  const syncedModifiers =
    group.allowSubstitution && removedMod
      ? syncSubstitutionRulesOnModifierChange(filtered, {
          type: 'remove',
          removedName: removedMod.pendingRenameFrom || removedMod.name,
        }).map((m) => ({
          ...m,
          defaultSubstituteName: m.defaultSubstituteName ?? '',
          allowedSubstituteNames: m.allowedSubstituteNames ?? null,
        }))
      : filtered;

  const isAuto =
    group.mode === ModifierGroupMode.INCLUDED_DEFAULT ||
    group.mode === ModifierGroupMode.SUBSTITUTION;
  const nextMax = isAuto ? Math.max(1, syncedModifiers.length) : group.maxSelect;

  return {
    ...group,
    maxSelect: nextMax,
    maxSelectText: isAuto ? String(nextMax) : group.maxSelectText,
    modifiers: syncedModifiers,
  };
}

function makeUniqueGroupName(
  baseName: string,
  existingKeys: Set<string>,
  suffixLabel = 'Bản sao',
): string {
  const trimmed = baseName.trim() || 'Nhóm tuỳ chọn';
  let candidate = `${trimmed} (${suffixLabel})`;
  if (!existingKeys.has(normalizeModifierKey(candidate))) {
    existingKeys.add(normalizeModifierKey(candidate));
    return candidate;
  }
  let counter = 2;
  while (counter < 100) {
    candidate = `${trimmed} (${suffixLabel} ${counter})`;
    const key = normalizeModifierKey(candidate);
    if (!existingKeys.has(key)) {
      existingKeys.add(key);
      return candidate;
    }
    counter += 1;
  }
  return candidate;
}

/** Creates an ID-free deep clone of a modifier group with a disambiguated group name. */
export function duplicateModifierGroup(
  source: EditableModifierGroup,
  existingGroups: readonly EditableModifierGroup[],
): EditableModifierGroup {
  const existingKeys = new Set(
    existingGroups.map((g) => normalizeModifierKey(g.name)).filter(Boolean),
  );
  return {
    ...source,
    clientKey: createModifierClientKey('grp'),
    id: undefined,
    name: makeUniqueGroupName(source.name, existingKeys, 'Bản sao'),
    draftCache: undefined,
    modifiers: source.modifiers.map((m) => ({
      ...m,
      clientKey: createModifierClientKey('mod'),
      id: undefined,
      allowedSubstituteNames: Array.isArray(m.allowedSubstituteNames)
        ? [...m.allowedSubstituteNames]
        : null,
    })),
  };
}

/** Clones all modifier groups from another product, stripping persisted IDs and resolving duplicate names when appending. */
export function cloneModifierGroupsFromProduct(
  sourceProduct: Product,
  existingGroups: readonly EditableModifierGroup[],
  strategy: 'replace' | 'append',
): EditableModifierGroup[] {
  const hydrated = hydrateEditableModifierGroups(sourceProduct.modifierGroups).map((g) => ({
    ...g,
    id: undefined,
    modifiers: g.modifiers.map((m) => ({ ...m, id: undefined })),
  }));

  if (strategy === 'replace') {
    return hydrated;
  }

  const existingKeys = new Set(
    existingGroups.map((g) => normalizeModifierKey(g.name)).filter(Boolean),
  );
  const appended = hydrated.map((g) => {
    const rawKey = normalizeModifierKey(g.name);
    if (!rawKey || !existingKeys.has(rawKey)) {
      if (rawKey) existingKeys.add(rawKey);
      return g;
    }
    const baseName = g.name.trim();
    let idx = 2;
    while (idx < 100) {
      const candidate = `${baseName} (${idx})`;
      const candidateKey = normalizeModifierKey(candidate);
      if (!existingKeys.has(candidateKey)) {
        existingKeys.add(candidateKey);
        return { ...g, name: candidate };
      }
      idx += 1;
    }
    return g;
  });

  return [...existingGroups, ...appended];
}

/** Validates editable modifier groups in-place, returning per-group and per-row inline errors and warnings. */
export function validateEditableModifierGroups(
  groups: readonly EditableModifierGroup[],
): ProductModifierValidationSummary {
  const groupResults: Record<string, GroupValidationResult> = {};
  const groupNameCounts = new Map<string, number>();

  for (const g of groups) {
    const key = normalizeModifierKey(g.name);
    if (key) {
      groupNameCounts.set(key, (groupNameCounts.get(key) ?? 0) + 1);
    }
  }

  let isValid = true;
  let hasWarnings = false;
  let firstErrorGroupKey: string | undefined;
  let firstErrorInputId: string | undefined;

  const markError = (groupKey: string, inputId?: string) => {
    isValid = false;
    if (!firstErrorGroupKey) {
      firstErrorGroupKey = groupKey;
      firstErrorInputId = inputId;
    }
  };

  for (const group of groups) {
    const modifierErrors: Record<string, ModifierRowValidationResult> = {};
    const warningMessages: string[] = [];
    let groupNameError: string | undefined;
    let maxSelectError: string | undefined;
    let substitutionCountError: string | undefined;
    let defaultOverLimitError: string | undefined;
    let groupHasErrors = false;

    const trimmedGroupName = group.name.trim();
    const groupKeyNorm = normalizeModifierKey(trimmedGroupName);
    if (!trimmedGroupName) {
      groupNameError = 'Vui lòng nhập tên nhóm tuỳ chọn';
      groupHasErrors = true;
      markError(group.clientKey, `group-name-${group.clientKey}`);
    } else if ((groupNameCounts.get(groupKeyNorm) ?? 0) > 1) {
      groupNameError = `Tên nhóm "${trimmedGroupName}" bị trùng (kể cả không dấu)`;
      groupHasErrors = true;
      markError(group.clientKey, `group-name-${group.clientKey}`);
    }

    if (group.mode === ModifierGroupMode.MULTI) {
      const trimmedMax = group.maxSelectText.trim();
      const parsedMax = /^\d+$/.test(trimmedMax) ? Number.parseInt(trimmedMax, 10) : Number.NaN;
      if (!Number.isFinite(parsedMax) || parsedMax < 2) {
        maxSelectError = 'Nhóm chọn nhiều phải tối đa từ 2 trở lên';
        groupHasErrors = true;
        markError(group.clientKey, `group-max-${group.clientKey}`);
      } else if (parsedMax > MAX_MODIFIER_QUANTITY) {
        maxSelectError = `Tổng tối đa không vượt quá ${MAX_MODIFIER_QUANTITY}`;
        groupHasErrors = true;
        markError(group.clientKey, `group-max-${group.clientKey}`);
      }
    }

    const modNameCounts = new Map<string, number>();
    for (const m of group.modifiers) {
      const key = normalizeModifierKey(m.name);
      if (key) {
        modNameCounts.set(key, (modNameCounts.get(key) ?? 0) + 1);
      }
    }

    for (const m of group.modifiers) {
      const rowErr: ModifierRowValidationResult = {};
      const trimmedModName = m.name.trim();
      const modNorm = normalizeModifierKey(trimmedModName);
      if (!trimmedModName) {
        rowErr.nameError = 'Nhập tên tuỳ chọn';
        groupHasErrors = true;
        markError(group.clientKey, `mod-name-${m.clientKey}`);
      } else if ((modNameCounts.get(modNorm) ?? 0) > 1) {
        rowErr.nameError = 'Trùng tên tuỳ chọn (kể cả không dấu)';
        groupHasErrors = true;
        markError(group.clientKey, `mod-name-${m.clientKey}`);
      }

      if (
        (group.mode === ModifierGroupMode.SINGLE || group.mode === ModifierGroupMode.MULTI) &&
        m.extraPrice !== '' &&
        (!Number.isFinite(Number(m.extraPrice)) || Number(m.extraPrice) < 0)
      ) {
        rowErr.priceError = 'Giá thêm không hợp lệ';
        groupHasErrors = true;
        markError(group.clientKey);
      }

      if (rowErr.nameError || rowErr.priceError) {
        modifierErrors[m.clientKey] = rowErr;
      }
    }

    if (group.mode === ModifierGroupMode.SUBSTITUTION) {
      if (group.modifiers.length < 2) {
        substitutionCountError = 'Nhóm đổi món chính cần ít nhất 2 thành phần để đổi qua lại';
        groupHasErrors = true;
        markError(group.clientKey);
      } else {
        const subErr = validateGroupSubstitutionRules({
          allowSubstitution: true,
          modifiers: group.modifiers.map((m) => ({
            name: m.name.trim(),
            defaultSubstituteName: m.defaultSubstituteName.trim() || null,
            allowedSubstituteNames:
              normalizeSubstituteNameList(m.allowedSubstituteNames, m.name) ?? [],
          })),
        });
        if (subErr) {
          substitutionCountError = subErr;
          groupHasErrors = true;
          markError(group.clientKey);
        }
      }
    }

    if (
      (group.mode === ModifierGroupMode.SINGLE ||
        (group.mode === ModifierGroupMode.MULTI && !group.allowQuantity)) &&
      !maxSelectError
    ) {
      const effectiveMax = group.mode === ModifierGroupMode.SINGLE ? 1 : Math.max(2, group.maxSelect);
      const defaultCount = group.modifiers.filter((m) => m.isDefaultChecked).length;
      if (defaultCount > effectiveMax) {
        defaultOverLimitError = `Đã bật mặc định ${defaultCount} mục, vượt quá giới hạn tối đa ${effectiveMax}`;
        groupHasErrors = true;
        markError(group.clientKey);
      }
    }

    // Non-blocking operational warnings
    const anyAvailable = group.modifiers.some((m) => m.isAvailable);
    const isMandatory =
      group.mode === ModifierGroupMode.SUBSTITUTION ||
      ((group.mode === ModifierGroupMode.SINGLE || group.mode === ModifierGroupMode.MULTI) &&
        group.isRequired);
    if (isMandatory && group.modifiers.length > 0 && !anyAvailable) {
      warningMessages.push(
        'Tất cả tuỳ chọn trong nhóm bắt buộc này đang Tạm hết — món sẽ hiển thị Tạm hết trên POS & QR cho tới khi có ít nhất 1 lựa chọn mở bán.',
      );
    }

    if (group.mode === ModifierGroupMode.SUBSTITUTION) {
      const availByName = new Map(
        group.modifiers.map((m) => [m.name.trim(), m.isAvailable]),
      );
      for (const m of group.modifiers) {
        const modLabel = m.name.trim() || 'Thành phần';
        const allowed = Array.isArray(m.allowedSubstituteNames) ? m.allowedSubstituteNames : [];
        const defaultSub = m.defaultSubstituteName.trim();
        if (defaultSub && availByName.get(defaultSub) === false) {
          warningMessages.push(
            `Món thay thế mặc định "${defaultSub}" cho "${modLabel}" đang Tạm hết; hệ thống sẽ tự lấy món khả dụng khác nếu có.`,
          );
        } else if (
          allowed.length > 0 &&
          allowed.every((target) => availByName.get(target.trim()) === false)
        ) {
          warningMessages.push(
            `Mọi món được phép đổi thay cho "${modLabel}" hiện đều Tạm hết.`,
          );
        }
      }
    }

    if (warningMessages.length > 0) {
      hasWarnings = true;
    }

    groupResults[group.clientKey] = {
      groupNameError,
      maxSelectError,
      substitutionCountError,
      defaultOverLimitError,
      warningMessages,
      modifierErrors,
      hasErrors: groupHasErrors,
    };
  }

  return {
    isValid,
    hasWarnings,
    firstErrorGroupKey,
    firstErrorInputId,
    groupResults,
  };
}

/** Converts Drawer modifier group state into the API payload while preserving existing IDs. */
export function buildSaveModifierGroupsPayload(
  groups: readonly EditableModifierGroup[],
): NonNullable<UpdateProductInput['modifierGroups']> {
  return groups.map((group) => {
    const isAuto =
      group.mode === ModifierGroupMode.INCLUDED_DEFAULT ||
      group.mode === ModifierGroupMode.SUBSTITUTION;
    const isSubstitution = group.mode === ModifierGroupMode.SUBSTITUTION;
    const isQuantity = group.mode === ModifierGroupMode.MULTI && group.allowQuantity;
    const parsedMax = Number.parseInt(group.maxSelectText.trim(), 10);
    const effectiveMaxSelect =
      group.mode === ModifierGroupMode.SINGLE
        ? 1
        : group.mode === ModifierGroupMode.MULTI
          ? Math.max(2, Math.min(MAX_MODIFIER_QUANTITY, Number.isFinite(parsedMax) ? parsedMax : group.maxSelect))
          : Math.max(1, group.modifiers.length);

    return {
      ...(group.id !== undefined ? { id: group.id } : {}),
      name: group.name.trim(),
      isRequired: isAuto ? false : group.isRequired,
      maxSelect: effectiveMaxSelect,
      isAutoSelect: isAuto,
      allowSubstitution: isSubstitution,
      allowQuantity: isQuantity,
      modifiers: group.modifiers.map((m) => ({
        ...(m.id !== undefined ? { id: m.id } : {}),
        name: m.name.trim(),
        extraPrice: isAuto ? 0 : Math.max(0, Number(m.extraPrice) || 0),
        isDefaultChecked: isAuto ? true : isQuantity ? false : m.isDefaultChecked,
        isAvailable: m.isAvailable,
        defaultSubstituteName:
          isSubstitution && m.defaultSubstituteName.trim()
            ? m.defaultSubstituteName.trim()
            : null,
        allowedSubstituteNames: isSubstitution
          ? (normalizeSubstituteNameList(m.allowedSubstituteNames, m.name) ?? [])
          : null,
      })),
    };
  });
}

/** Serializes the full editable product form state for dirty-checking without transient UI state noise. */
export function buildProductFormSnapshot(params: {
  name: string;
  subtitle: string;
  station: ProductStation;
  categoryId: number | null;
  price: string;
  sortOrder: string;
  isAvailable: boolean;
  isHidden?: boolean;
  comboItems: readonly EditableComboItem[];
  modifierGroups: readonly EditableModifierGroup[];
}): string {
  return JSON.stringify({
    name: params.name.trim(),
    subtitle: params.subtitle.trim(),
    station: params.station,
    categoryId: params.categoryId,
    price: params.price.trim(),
    sortOrder: params.sortOrder.trim(),
    isAvailable: params.isAvailable,
    isHidden: Boolean(params.isHidden),
    comboItems:
      params.station === 'COMBO'
        ? params.comboItems.map((c) => ({ productId: c.productId, quantity: c.quantity }))
        : [],
    modifierGroups: params.modifierGroups.map((g) => ({
      id: g.id ?? null,
      name: g.name.trim(),
      mode: g.mode,
      isRequired: g.isRequired,
      maxSelectText: g.maxSelectText.trim(),
      allowQuantity: g.allowQuantity,
      modifiers: g.modifiers.map((m) => ({
        id: m.id ?? null,
        name: m.name.trim(),
        extraPrice: m.extraPrice === '' ? '' : Number(m.extraPrice),
        isDefaultChecked: m.isDefaultChecked,
        isAvailable: m.isAvailable,
        defaultSubstituteName: m.defaultSubstituteName.trim(),
        allowedSubstituteNames: Array.isArray(m.allowedSubstituteNames)
          ? m.allowedSubstituteNames.map((s) => s.trim())
          : null,
      })),
    })),
  });
}
