import { MAX_MODIFIER_QUANTITY, validateGroupQuantityRules } from './modifier-quantity.util';
import {
  validateGroupSubstitutionRules,
  type EditableSubstitutionModifierLike,
} from './modifier-substitution.util';

export const ModifierGroupMode = {
  SINGLE: 'SINGLE',
  MULTI: 'MULTI',
  INCLUDED_DEFAULT: 'INCLUDED_DEFAULT',
  SUBSTITUTION: 'SUBSTITUTION',
} as const;

export type ModifierGroupMode = (typeof ModifierGroupMode)[keyof typeof ModifierGroupMode];

export interface ModifierRuleItemLike extends EditableSubstitutionModifierLike {
  extraPrice?: number;
  isDefaultChecked?: boolean;
  isAvailable?: boolean;
}

export interface ModifierGroupRuleLike {
  name: string;
  isRequired?: boolean;
  maxSelect?: number;
  isAutoSelect?: boolean;
  allowSubstitution?: boolean;
  allowQuantity?: boolean;
  modifiers: readonly ModifierRuleItemLike[];
}

export interface OrderabilityProductLike {
  isAvailable: boolean;
  isHidden?: boolean;
  modifierGroups: ReadonlyArray<{
    name: string;
    isRequired: boolean;
    isAutoSelect?: boolean;
    allowSubstitution?: boolean;
    modifiers: ReadonlyArray<{
      isAvailable?: boolean;
    }>;
  }>;
}

export type ProductOrderabilityResult =
  | { orderable: true }
  | { orderable: false; reason: 'PRODUCT_HIDDEN' }
  | { orderable: false; reason: 'PRODUCT_OUT_OF_STOCK' }
  | { orderable: false; reason: 'REQUIRED_GROUP_EXHAUSTED'; exhaustedGroupNames: string[] };

/**
 * Normalizes a Vietnamese label for case-insensitive and diacritic-insensitive uniqueness checks.
 */
export function normalizeModifierKey(raw: string): string {
  if (!raw) return '';
  return raw
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

/**
 * Derives the explicit UX mode of a modifier group from its persisted boolean/capacity flags.
 */
export function deriveModifierGroupMode(group: {
  allowSubstitution?: boolean;
  isAutoSelect?: boolean;
  allowQuantity?: boolean;
  maxSelect?: number;
}): ModifierGroupMode {
  if (group.allowSubstitution) return ModifierGroupMode.SUBSTITUTION;
  if (group.isAutoSelect) return ModifierGroupMode.INCLUDED_DEFAULT;
  if (group.allowQuantity || (group.maxSelect ?? 1) > 1) return ModifierGroupMode.MULTI;
  return ModifierGroupMode.SINGLE;
}

/**
 * Validates business invariants within a single modifier group across FE inline validation,
 * Shared Zod schemas, and Backend API persistence.
 */
export function validateModifierGroupRules(group: ModifierGroupRuleLike): string | null {
  const groupName = group.name.trim();
  if (!groupName) {
    return 'Tên nhóm tuỳ chọn không được để trống';
  }
  if (!Array.isArray(group.modifiers) || group.modifiers.length === 0) {
    return `Nhóm "${groupName}" phải có ít nhất một tuỳ chọn`;
  }

  const seenModifierKeys = new Set<string>();
  for (const mod of group.modifiers) {
    const modName = mod.name.trim();
    if (!modName) {
      return `Nhóm "${groupName}" có tuỳ chọn chưa nhập tên`;
    }
    const key = normalizeModifierKey(modName);
    if (seenModifierKeys.has(key)) {
      return `Tuỳ chọn "${modName}" bị trùng trong nhóm "${groupName}" (kể cả không dấu)`;
    }
    seenModifierKeys.add(key);
  }

  const quantityError = validateGroupQuantityRules(group);
  if (quantityError) {
    return quantityError;
  }

  if (group.allowQuantity) {
    if ((group.maxSelect ?? 1) > MAX_MODIFIER_QUANTITY) {
      return `Tổng số phần tối đa của nhóm "${groupName}" không vượt quá ${MAX_MODIFIER_QUANTITY}`;
    }
    if (group.modifiers.some((m) => Boolean(m.isDefaultChecked))) {
      return `Nhóm "${groupName}" cho phép chọn số lượng không hỗ trợ bật sẵn mặc định`;
    }
  }

  if (group.allowSubstitution) {
    if (group.modifiers.length < 2) {
      return `Nhóm đổi món chính "${groupName}" cần ít nhất 2 thành phần để đổi qua lại`;
    }
    const substitutionError = validateGroupSubstitutionRules(group);
    if (substitutionError) {
      return substitutionError;
    }
  }

  if (group.isAutoSelect || group.allowSubstitution) {
    const pricedMod = group.modifiers.find((m) => Number(m.extraPrice ?? 0) > 0);
    if (pricedMod) {
      const modeLabel = group.allowSubstitution ? 'Thành phần chính (Đổi món)' : 'Có sẵn mặc định';
      return `Nhóm "${groupName}" (${modeLabel}) chỉ hỗ trợ đơn giá cộng thêm 0đ ("${pricedMod.name.trim()}")`;
    }
  } else if (!group.allowQuantity) {
    const maxAllowed = Math.max(1, group.maxSelect ?? 1);
    const defaultCount = group.modifiers.filter((m) => Boolean(m.isDefaultChecked)).length;
    if (defaultCount > maxAllowed) {
      return `Nhóm "${groupName}" chỉ cho chọn tối đa ${maxAllowed} mục, không thể bật mặc định ${defaultCount} mục`;
    }
  }

  return null;
}

/**
 * Validates product-level uniqueness across modifier group names plus every group's internal rules.
 */
export function validateProductModifierGroups(
  groups: readonly ModifierGroupRuleLike[],
): string | null {
  const seenGroupKeys = new Set<string>();
  for (const group of groups) {
    const groupName = group.name.trim();
    const key = normalizeModifierKey(groupName);
    if (key) {
      if (seenGroupKeys.has(key)) {
        return `Tên nhóm tuỳ chọn "${groupName}" bị trùng trong cùng sản phẩm (kể cả không dấu)`;
      }
      seenGroupKeys.add(key);
    }

    const groupError = validateModifierGroupRules(group);
    if (groupError) {
      return groupError;
    }
  }
  return null;
}

/**
 * Checks whether a product can currently be ordered on POS or QR without failing
 * due to product-level or mandatory modifier-group unavailability.
 */
export function getProductOrderability(product: OrderabilityProductLike): ProductOrderabilityResult {
  if (product.isHidden) {
    return { orderable: false, reason: 'PRODUCT_HIDDEN' };
  }
  if (!product.isAvailable) {
    return { orderable: false, reason: 'PRODUCT_OUT_OF_STOCK' };
  }

  const exhaustedGroupNames: string[] = [];
  for (const group of product.modifierGroups) {
    const hasAvailable = group.modifiers.some((m) => m.isAvailable !== false);
    const isMandatoryGroup = Boolean(
      group.allowSubstitution || (!group.isAutoSelect && group.isRequired),
    );
    if (isMandatoryGroup && !hasAvailable) {
      exhaustedGroupNames.push(group.name);
    }
  }

  if (exhaustedGroupNames.length > 0) {
    return { orderable: false, reason: 'REQUIRED_GROUP_EXHAUSTED', exhaustedGroupNames };
  }

  return { orderable: true };
}
