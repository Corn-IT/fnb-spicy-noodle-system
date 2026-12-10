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
import { formatVnd } from '@/utils/currency';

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

export type CopyModifierStrategy = 'upsert' | 'replace';
export type CopyModifierDiffStatus = 'INSERT' | 'UPDATE' | 'UNCHANGED' | 'REMOVE';
export type CopyModifierOptionDiffStatus = 'ADDED' | 'UPDATED' | 'REMOVED' | 'UNCHANGED';

export interface CopyModifierOptionDiffItem {
  key: string;
  name: string;
  status: CopyModifierOptionDiffStatus;
  changes: string[];
}

export interface CopyModifierGroupPreviewItem {
  selectionKey: string;
  groupKey: string;
  status: CopyModifierDiffStatus;
  groupName: string;
  modeLabel: string;
  modifierCount: number;
  sourceGroup: EditableModifierGroup | null;
  targetGroup: EditableModifierGroup | null;
  defaultSelected: boolean;
  changeSummary: string[];
  optionDiffs: CopyModifierOptionDiffItem[];
}

export interface CopyModifierPreviewSummary {
  items: CopyModifierGroupPreviewItem[];
  insertCount: number;
  updateCount: number;
  unchangedCount: number;
  removeCount: number;
}

export interface ApplyCopyModifierGroupsResult {
  nextGroups: EditableModifierGroup[];
  insertedCount: number;
  updatedCount: number;
  removedCount: number;
  affectedClientKeys: string[];
}

const MODIFIER_GROUP_MODE_LABELS: Record<ModifierGroupMode, string> = {
  [ModifierGroupMode.SINGLE]: 'Chọn 1',
  [ModifierGroupMode.MULTI]: 'Chọn nhiều',
  [ModifierGroupMode.INCLUDED_DEFAULT]: 'Có sẵn 0đ',
  [ModifierGroupMode.SUBSTITUTION]: 'Đổi món chính',
};

function toNormalizedMoney(value: number | ''): number {
  const num = Number(value || 0);
  return Number.isFinite(num) && num >= 0 ? num : 0;
}

function formatDiffExtraPrice(extraPrice: number | ''): string {
  const numeric = toNormalizedMoney(extraPrice);
  return numeric > 0 ? `+${formatVnd(numeric)}` : '0 đ';
}

function areAllowedSubstitutesEqual(
  left: readonly string[] | null,
  right: readonly string[] | null,
): boolean {
  const normalizeSet = (items: readonly string[] | null): string[] =>
    Array.isArray(items)
      ? Array.from(new Set(items.map((item) => normalizeModifierKey(item)).filter(Boolean))).sort()
      : [];
  const a = normalizeSet(left);
  const b = normalizeSet(right);
  return a.length === b.length && a.every((val, idx) => val === b[idx]);
}

function cloneSourceGroupClean(source: EditableModifierGroup): EditableModifierGroup {
  return {
    ...source,
    clientKey: createModifierClientKey('grp'),
    id: undefined,
    draftCache: undefined,
    modifiers: source.modifiers.map((m) => ({
      ...m,
      clientKey: createModifierClientKey('mod'),
      id: undefined,
      pendingRenameFrom: undefined,
      allowedSubstituteNames: Array.isArray(m.allowedSubstituteNames)
        ? [...m.allowedSubstituteNames]
        : null,
    })),
  };
}

function mergeUpdatedGroupPreservingIds(
  source: EditableModifierGroup,
  target: EditableModifierGroup,
): EditableModifierGroup {
  const targetModPool = new Map<string, EditableModifier[]>();
  for (const tm of target.modifiers) {
    const k = normalizeModifierKey(tm.name);
    if (!k) continue;
    const list = targetModPool.get(k);
    if (list) list.push(tm);
    else targetModPool.set(k, [tm]);
  }

  return {
    ...source,
    clientKey: target.clientKey,
    id: target.id,
    draftCache: undefined,
    modifiers: source.modifiers.map((sm) => {
      const k = normalizeModifierKey(sm.name);
      const matched = k ? targetModPool.get(k)?.shift() : undefined;
      return {
        ...sm,
        clientKey: matched ? matched.clientKey : createModifierClientKey('mod'),
        id: matched?.id,
        pendingRenameFrom: undefined,
        allowedSubstituteNames: Array.isArray(sm.allowedSubstituteNames)
          ? [...sm.allowedSubstituteNames]
          : null,
      };
    }),
  };
}

function buildGroupDiffDetails(
  source: EditableModifierGroup,
  target: EditableModifierGroup,
): { changeSummary: string[]; optionDiffs: CopyModifierOptionDiffItem[] } {
  const changeSummary: string[] = [];
  const optionDiffs: CopyModifierOptionDiffItem[] = [];

  if (source.name.trim() !== target.name.trim()) {
    changeSummary.push('Đổi tên hiển thị');
  }
  if (source.mode !== target.mode) {
    changeSummary.push(
      `Chế độ: ${MODIFIER_GROUP_MODE_LABELS[target.mode]} → ${MODIFIER_GROUP_MODE_LABELS[source.mode]}`,
    );
  }
  const srcSupportsRequired =
    source.mode === ModifierGroupMode.SINGLE || source.mode === ModifierGroupMode.MULTI;
  if (srcSupportsRequired && source.mode === target.mode && source.isRequired !== target.isRequired) {
    changeSummary.push(source.isRequired ? 'Bắt buộc chọn' : 'Không bắt buộc');
  }
  if (source.allowQuantity !== target.allowQuantity) {
    changeSummary.push(source.allowQuantity ? 'Bật nhập SL' : 'Tắt nhập SL');
  }
  if (source.maxSelect !== target.maxSelect) {
    changeSummary.push(`Tối đa ${target.maxSelect} → ${source.maxSelect}`);
  }

  const targetModByKey = new Map<string, EditableModifier>();
  for (const tm of target.modifiers) {
    const k = normalizeModifierKey(tm.name);
    if (k && !targetModByKey.has(k)) {
      targetModByKey.set(k, tm);
    }
  }

  const seenSourceKeys = new Set<string>();
  let addedCount = 0;
  let removedCount = 0;
  let priceChangedCount = 0;
  let availChangedCount = 0;
  let otherUpdatedCount = 0;

  source.modifiers.forEach((sm, idx) => {
    const modKey = normalizeModifierKey(sm.name);
    if (modKey) seenSourceKeys.add(modKey);
    const matchedTarget = modKey ? targetModByKey.get(modKey) : undefined;
    if (!matchedTarget) {
      addedCount += 1;
      const addedDetails = [
        `Thêm mới (${formatDiffExtraPrice(sm.extraPrice)})`,
        ...(sm.isAvailable ? [] : ['Tạm hết']),
      ];
      optionDiffs.push({
        key: `add:${idx}:${modKey}`,
        name: sm.name.trim(),
        status: 'ADDED',
        changes: addedDetails,
      });
      return;
    }

    const modChanges: string[] = [];
    if (sm.name.trim() !== matchedTarget.name.trim()) {
      modChanges.push(`Tên: "${matchedTarget.name.trim()}" → "${sm.name.trim()}"`);
    }
    const srcPrice = toNormalizedMoney(sm.extraPrice);
    const tgtPrice = toNormalizedMoney(matchedTarget.extraPrice);
    if (srcPrice !== tgtPrice) {
      priceChangedCount += 1;
      modChanges.push(`Giá: ${formatDiffExtraPrice(tgtPrice)} → ${formatDiffExtraPrice(srcPrice)}`);
    }
    if (sm.isDefaultChecked !== matchedTarget.isDefaultChecked) {
      modChanges.push(sm.isDefaultChecked ? 'Bật mặc định' : 'Bỏ mặc định');
    }
    if (sm.isAvailable !== matchedTarget.isAvailable) {
      availChangedCount += 1;
      modChanges.push(sm.isAvailable ? 'Đang bán' : 'Tạm hết');
    }
    if (source.allowSubstitution && target.allowSubstitution) {
      if (sm.defaultSubstituteName.trim() !== matchedTarget.defaultSubstituteName.trim()) {
        modChanges.push(
          `Đổi mặc định: ${matchedTarget.defaultSubstituteName.trim() || 'Không'} → ${sm.defaultSubstituteName.trim() || 'Không'}`,
        );
      }
      if (!areAllowedSubstitutesEqual(sm.allowedSubstituteNames, matchedTarget.allowedSubstituteNames)) {
        modChanges.push('Cập nhật danh sách món đổi');
      }
    }

    if (modChanges.length > 0) {
      if (priceChangedCount === 0 && availChangedCount === 0) {
        otherUpdatedCount += 1;
      } else if (
        modChanges.some(
          (c) =>
            !c.startsWith('Giá:') && c !== 'Đang bán' && c !== 'Tạm hết',
        )
      ) {
        otherUpdatedCount += 1;
      }
      optionDiffs.push({
        key: `upd:${idx}:${modKey}`,
        name: sm.name.trim(),
        status: 'UPDATED',
        changes: modChanges,
      });
    } else {
      optionDiffs.push({
        key: `eq:${idx}:${modKey}`,
        name: sm.name.trim(),
        status: 'UNCHANGED',
        changes: [],
      });
    }
  });

  target.modifiers.forEach((tm, idx) => {
    const modKey = normalizeModifierKey(tm.name);
    if (!modKey || !seenSourceKeys.has(modKey)) {
      removedCount += 1;
      optionDiffs.push({
        key: `rem:${idx}:${modKey}`,
        name: tm.name.trim(),
        status: 'REMOVED',
        changes: ['Xoá khỏi nhóm'],
      });
    }
  });

  if (addedCount > 0) changeSummary.push(`+${addedCount} tuỳ chọn`);
  if (removedCount > 0) changeSummary.push(`-${removedCount} tuỳ chọn`);
  if (priceChangedCount > 0) changeSummary.push(`đổi giá ${priceChangedCount} mục`);
  if (availChangedCount > 0) changeSummary.push(`đổi trạng thái ${availChangedCount} mục`);
  if (otherUpdatedCount > 0) changeSummary.push(`cập nhật ${otherUpdatedCount} mục`);

  const srcOrderKeys = source.modifiers.map((m) => normalizeModifierKey(m.name));
  const tgtOrderKeys = target.modifiers.map((m) => normalizeModifierKey(m.name));
  if (
    changeSummary.length === 0 &&
    srcOrderKeys.length === tgtOrderKeys.length &&
    srcOrderKeys.some((k, idx) => k !== tgtOrderKeys[idx])
  ) {
    changeSummary.push('Đổi thứ tự tuỳ chọn');
  }

  return { changeSummary, optionDiffs };
}

/**
 * Computes a non-destructive per-group diff preview between a source product's modifier groups
 * and the target product's current editable modifier groups.
 */
export function buildCopyModifierGroupsPreview(
  sourceProduct: Product,
  existingGroups: readonly EditableModifierGroup[],
  strategy: CopyModifierStrategy,
): CopyModifierPreviewSummary {
  const hydratedSource = hydrateEditableModifierGroups(sourceProduct.modifierGroups);
  const targetByKey = new Map<string, EditableModifierGroup>();
  for (const tg of existingGroups) {
    const k = normalizeModifierKey(tg.name);
    if (k && !targetByKey.has(k)) {
      targetByKey.set(k, tg);
    }
  }

  const matchedTargetClientKeys = new Set<string>();
  const items: CopyModifierGroupPreviewItem[] = [];
  let insertCount = 0;
  let updateCount = 0;
  let unchangedCount = 0;
  let removeCount = 0;

  hydratedSource.forEach((srcGroup, idx) => {
    const groupKey = normalizeModifierKey(srcGroup.name);
    const matchedTarget = groupKey ? targetByKey.get(groupKey) : undefined;
    const selectionKey = `src:${idx}:${groupKey || 'empty'}`;

    if (!matchedTarget) {
      insertCount += 1;
      items.push({
        selectionKey,
        groupKey,
        status: 'INSERT',
        groupName: srcGroup.name.trim(),
        modeLabel: MODIFIER_GROUP_MODE_LABELS[srcGroup.mode],
        modifierCount: srcGroup.modifiers.length,
        sourceGroup: srcGroup,
        targetGroup: null,
        defaultSelected: true,
        changeSummary: [`Thêm nhóm mới (${srcGroup.modifiers.length} tuỳ chọn)`],
        optionDiffs: srcGroup.modifiers.map((m, mIdx) => ({
          key: `add:${mIdx}:${normalizeModifierKey(m.name)}`,
          name: m.name.trim(),
          status: 'ADDED',
          changes: [
            formatDiffExtraPrice(m.extraPrice),
            ...(m.isDefaultChecked ? ['Mặc định'] : []),
            ...(m.isAvailable ? [] : ['Tạm hết']),
          ],
        })),
      });
      return;
    }

    matchedTargetClientKeys.add(matchedTarget.clientKey);
    const { changeSummary, optionDiffs } = buildGroupDiffDetails(srcGroup, matchedTarget);
    const isChanged = changeSummary.length > 0;
    if (isChanged) {
      updateCount += 1;
    } else {
      unchangedCount += 1;
    }

    items.push({
      selectionKey,
      groupKey,
      status: isChanged ? 'UPDATE' : 'UNCHANGED',
      groupName: srcGroup.name.trim(),
      modeLabel: MODIFIER_GROUP_MODE_LABELS[srcGroup.mode],
      modifierCount: srcGroup.modifiers.length,
      sourceGroup: srcGroup,
      targetGroup: matchedTarget,
      defaultSelected: isChanged,
      changeSummary: isChanged ? changeSummary : ['Trùng khớp hoàn toàn với món hiện tại'],
      optionDiffs,
    });
  });

  if (strategy === 'replace') {
    existingGroups.forEach((tg) => {
      if (matchedTargetClientKeys.has(tg.clientKey)) return;
      removeCount += 1;
      items.push({
        selectionKey: `remove:${tg.clientKey}`,
        groupKey: normalizeModifierKey(tg.name),
        status: 'REMOVE',
        groupName: tg.name.trim() || 'Nhóm chưa đặt tên',
        modeLabel: MODIFIER_GROUP_MODE_LABELS[tg.mode],
        modifierCount: tg.modifiers.length,
        sourceGroup: null,
        targetGroup: tg,
        defaultSelected: false,
        changeSummary: ['Nhóm riêng của món hiện tại sẽ bị xoá'],
        optionDiffs: tg.modifiers.map((m, mIdx) => ({
          key: `rem:${mIdx}:${normalizeModifierKey(m.name)}`,
          name: m.name.trim(),
          status: 'REMOVED',
          changes: ['Sẽ xoá cùng nhóm'],
        })),
      });
    });
  }

  return { items, insertCount, updateCount, unchangedCount, removeCount };
}

/**
 * Applies selected modifier group copy items from preview onto the existing target groups.
 * Upsert updates matched groups in-place while preserving target IDs and appends new groups.
 * Replace keeps source order (or unchanged/unchecked shared groups) and removes target-only groups.
 */
export function applyCopyModifierGroups(
  sourceProduct: Product,
  existingGroups: readonly EditableModifierGroup[],
  options: {
    strategy: CopyModifierStrategy;
    selectedKeys: ReadonlySet<string>;
  },
): ApplyCopyModifierGroupsResult {
  const preview = buildCopyModifierGroupsPreview(
    sourceProduct,
    existingGroups,
    options.strategy,
  );

  const affectedClientKeys: string[] = [];
  let insertedCount = 0;
  let updatedCount = 0;
  let removedCount = 0;

  if (options.strategy === 'upsert') {
    const updateByTargetClientKey = new Map<string, EditableModifierGroup>();
    const toAppend: EditableModifierGroup[] = [];

    for (const item of preview.items) {
      if (!options.selectedKeys.has(item.selectionKey)) continue;
      if (item.status === 'INSERT' && item.sourceGroup) {
        const cloned = cloneSourceGroupClean(item.sourceGroup);
        toAppend.push(cloned);
        affectedClientKeys.push(cloned.clientKey);
        insertedCount += 1;
      } else if (item.status === 'UPDATE' && item.sourceGroup && item.targetGroup) {
        const merged = mergeUpdatedGroupPreservingIds(item.sourceGroup, item.targetGroup);
        updateByTargetClientKey.set(item.targetGroup.clientKey, merged);
        affectedClientKeys.push(merged.clientKey);
        updatedCount += 1;
      }
    }

    const updatedExisting = existingGroups.map(
      (group) => updateByTargetClientKey.get(group.clientKey) ?? group,
    );

    return {
      nextGroups: [...updatedExisting, ...toAppend],
      insertedCount,
      updatedCount,
      removedCount: 0,
      affectedClientKeys,
    };
  }

  // Replace strategy: follow source group ordering; preserve target IDs on shared groups and remove target-only groups
  const nextGroups: EditableModifierGroup[] = [];
  for (const item of preview.items) {
    if (item.status === 'REMOVE') {
      removedCount += 1;
      continue;
    }
    if (item.status === 'INSERT' && item.sourceGroup) {
      if (!options.selectedKeys.has(item.selectionKey)) continue;
      const cloned = cloneSourceGroupClean(item.sourceGroup);
      nextGroups.push(cloned);
      affectedClientKeys.push(cloned.clientKey);
      insertedCount += 1;
    } else if (item.status === 'UPDATE' && item.sourceGroup && item.targetGroup) {
      if (options.selectedKeys.has(item.selectionKey)) {
        const merged = mergeUpdatedGroupPreservingIds(item.sourceGroup, item.targetGroup);
        nextGroups.push(merged);
        affectedClientKeys.push(merged.clientKey);
        updatedCount += 1;
      } else {
        nextGroups.push(item.targetGroup);
      }
    } else if (item.status === 'UNCHANGED' && item.targetGroup) {
      nextGroups.push(item.targetGroup);
    }
  }

  return {
    nextGroups,
    insertedCount,
    updatedCount,
    removedCount,
    affectedClientKeys,
  };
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
