import {
  MAX_MODIFIER_QUANTITY,
  filterAllowedSubstituteModifiers,
  formatModifierLabel,
  normalizeModifierQuantity,
  parseModifierLabelQuantity,
  type Modifier,
  type ModifierGroup,
  type OrderItemModifierSelection,
  type Product,
  type QrItemNoteIssue,
} from '@fnb/shared';

export function buildInitialSelectedByGroup(product: Product): Record<number, number[]> {
  const initial: Record<number, number[]> = {};
  for (const group of product.modifierGroups) {
    if (group.allowQuantity) continue;
    const isCheckboxAutoGroup = Boolean(group.isAutoSelect || group.allowSubstitution);
    const defaultIds = group.modifiers
      .filter(
        (m) =>
          m.isAvailable !== false &&
          Boolean(m.isDefaultChecked || isCheckboxAutoGroup),
      )
      .map((m) => m.id);
    if (defaultIds.length > 0) {
      if (isCheckboxAutoGroup) {
        initial[group.id] = defaultIds;
      } else if (group.maxSelect === 1) {
        initial[group.id] = [defaultIds[0]!];
      } else {
        initial[group.id] = defaultIds.slice(0, Math.max(1, group.maxSelect));
      }
    }
  }
  return initial;
}

export function resolveSubstituteForUncheckedModifier(
  group: ModifierGroup,
  mod: Modifier,
  chosenIds: number[],
  manualSubstituteByModifierId: Record<number, number>,
): {
  substituteModifier: Modifier | null;
  substituteName: string;
  availableSubstitutes: Modifier[];
} {
  const remainingChecked = group.modifiers.filter(
    (m) => m.isAvailable !== false && chosenIds.includes(m.id),
  );
  const allowedSubstitutes = filterAllowedSubstituteModifiers(mod, remainingChecked);
  if (allowedSubstitutes.length === 0) {
    return {
      substituteModifier: null,
      substituteName: '',
      availableSubstitutes: [],
    };
  }

  const manualSubId = manualSubstituteByModifierId[mod.id];
  if (manualSubId !== undefined) {
    const manualMatch = allowedSubstitutes.find((m) => m.id === manualSubId);
    if (manualMatch) {
      return {
        substituteModifier: manualMatch,
        substituteName: manualMatch.name,
        availableSubstitutes: allowedSubstitutes,
      };
    }
  }

  // Khi admin cấu hình "-- Không đổi tự động (Chỉ trừ bỏ) --", giữ nguyên trừ bỏ (REMOVED_DEFAULT) nếu chưa có lựa chọn tay.
  if (Array.isArray(mod.allowedSubstituteNames) && !mod.defaultSubstituteName?.trim()) {
    return {
      substituteModifier: null,
      substituteName: '',
      availableSubstitutes: allowedSubstitutes,
    };
  }

  // Khi bỏ tích chọn sao cho chỉ còn 1 món thay thế hợp lệ (và đang bật tự động đổi), tự động khoá thay thế bằng món còn lại duy nhất
  if (allowedSubstitutes.length === 1) {
    const sole = allowedSubstitutes[0]!;
    return {
      substituteModifier: sole,
      substituteName: sole.name,
      availableSubstitutes: allowedSubstitutes,
    };
  }

  if (mod.defaultSubstituteName) {
    const normalizedDefault = mod.defaultSubstituteName.trim().toLowerCase();
    const defaultMatch = allowedSubstitutes.find(
      (m) => m.name.trim().toLowerCase() === normalizedDefault,
    );
    if (defaultMatch) {
      return {
        substituteModifier: defaultMatch,
        substituteName: defaultMatch.name,
        availableSubstitutes: allowedSubstitutes,
      };
    }
  }

  const fallback = allowedSubstitutes[0]!;
  return {
    substituteModifier: fallback,
    substituteName: fallback.name,
    availableSubstitutes: allowedSubstitutes,
  };
}

/**
 * Returns the UI hint shown beneath a checked modifier inside an `allowSubstitution` group.
 */
export function getSubstitutionHintText(
  group: ModifierGroup,
  mod: Modifier,
): string | null {
  if (!group.allowSubstitution || mod.isAvailable === false) {
    return null;
  }

  const allowedCandidates = filterAllowedSubstituteModifiers(mod, group.modifiers);

  if (Array.isArray(mod.allowedSubstituteNames)) {
    if (mod.allowedSubstituteNames.length === 0) {
      return `(Bỏ tích → Không ${mod.name}, không đổi món)`;
    }
    if (allowedCandidates.length === 0) {
      return `(Bỏ tích → Không ${mod.name}, món đổi tạm hết)`;
    }
    if (!mod.defaultSubstituteName?.trim()) {
      const candidateNames = allowedCandidates.map((candidate) => candidate.name).join(', ');
      return `(Bỏ tích → Không ${mod.name}; có thể đổi sang ${candidateNames})`;
    }
  }

  if (mod.defaultSubstituteName) {
    const trimmedDefault = mod.defaultSubstituteName.trim();
    const matchedDefault = allowedCandidates.find(
      (candidate) => candidate.name.trim().toLowerCase() === trimmedDefault.toLowerCase(),
    );
    if (matchedDefault) {
      return `(Bỏ tích → Thay bằng ${matchedDefault.name})`;
    }
  }

  if (allowedCandidates.length > 0) {
    return `(Bỏ tích → Thay bằng ${allowedCandidates[0]!.name})`;
  }

  return null;
}

export function getGroupSelectedQuantityTotal(
  group: ModifierGroup,
  chosenIds: readonly number[],
  modifierQuantityById: Record<number, number> = {},
): number {
  if (!group.allowQuantity) {
    return chosenIds.length;
  }
  return chosenIds.reduce(
    (sum, modId) => sum + normalizeModifierQuantity(modifierQuantityById[modId]),
    0,
  );
}

export function toggleModifierOptionSelection(params: {
  group: ModifierGroup;
  modifierId: number;
  selectedByGroup: Record<number, number[]>;
  modifierQuantityById: Record<number, number>;
}): {
  selectedByGroup: Record<number, number[]>;
  modifierQuantityById: Record<number, number>;
  blockedByMinSubstitute: boolean;
} {
  const { group, modifierId, selectedByGroup, modifierQuantityById } = params;
  const targetMod = group.modifiers.find((m) => m.id === modifierId);
  if (targetMod && targetMod.isAvailable === false) {
    return { selectedByGroup, modifierQuantityById, blockedByMinSubstitute: false };
  }

  const current = selectedByGroup[group.id] ?? [];
  if (group.maxSelect === 1 && !group.isAutoSelect && !group.allowSubstitution) {
    if (!group.isRequired && current.includes(modifierId)) {
      return {
        selectedByGroup: { ...selectedByGroup, [group.id]: [] },
        modifierQuantityById,
        blockedByMinSubstitute: false,
      };
    }
    return {
      selectedByGroup: { ...selectedByGroup, [group.id]: [modifierId] },
      modifierQuantityById,
      blockedByMinSubstitute: false,
    };
  }

  if (current.includes(modifierId)) {
    if (group.allowSubstitution && current.length <= 1) {
      return { selectedByGroup, modifierQuantityById, blockedByMinSubstitute: true };
    }
    const nextQtyMap = { ...modifierQuantityById };
    delete nextQtyMap[modifierId];
    return {
      selectedByGroup: {
        ...selectedByGroup,
        [group.id]: current.filter((id) => id !== modifierId),
      },
      modifierQuantityById: nextQtyMap,
      blockedByMinSubstitute: false,
    };
  }

  const currentTotal = getGroupSelectedQuantityTotal(group, current, modifierQuantityById);
  if (currentTotal >= group.maxSelect) {
    return { selectedByGroup, modifierQuantityById, blockedByMinSubstitute: false };
  }

  return {
    selectedByGroup: { ...selectedByGroup, [group.id]: [...current, modifierId] },
    modifierQuantityById: group.allowQuantity
      ? { ...modifierQuantityById, [modifierId]: 1 }
      : modifierQuantityById,
    blockedByMinSubstitute: false,
  };
}

export function stepModifierOptionQuantity(params: {
  group: ModifierGroup;
  modifierId: number;
  delta: number;
  selectedByGroup: Record<number, number[]>;
  modifierQuantityById: Record<number, number>;
}): {
  selectedByGroup: Record<number, number[]>;
  modifierQuantityById: Record<number, number>;
} {
  const { group, modifierId, delta, selectedByGroup, modifierQuantityById } = params;
  if (!group.allowQuantity || delta === 0) {
    return { selectedByGroup, modifierQuantityById };
  }
  const targetMod = group.modifiers.find((m) => m.id === modifierId);
  if (targetMod && targetMod.isAvailable === false) {
    return { selectedByGroup, modifierQuantityById };
  }

  const current = selectedByGroup[group.id] ?? [];
  const isChosen = current.includes(modifierId);
  const currentQty = isChosen ? normalizeModifierQuantity(modifierQuantityById[modifierId]) : 0;
  const nextQty = currentQty + delta;

  if (nextQty <= 0) {
    const nextQtyMap = { ...modifierQuantityById };
    delete nextQtyMap[modifierId];
    return {
      selectedByGroup: {
        ...selectedByGroup,
        [group.id]: current.filter((id) => id !== modifierId),
      },
      modifierQuantityById: nextQtyMap,
    };
  }

  if (delta > 0) {
    const currentTotal = getGroupSelectedQuantityTotal(group, current, modifierQuantityById);
    if (currentTotal + delta > group.maxSelect || nextQty > MAX_MODIFIER_QUANTITY) {
      return { selectedByGroup, modifierQuantityById };
    }
  }

  return {
    selectedByGroup: {
      ...selectedByGroup,
      [group.id]: isChosen ? current : [...current, modifierId],
    },
    modifierQuantityById: {
      ...modifierQuantityById,
      [modifierId]: Math.min(MAX_MODIFIER_QUANTITY, nextQty),
    },
  };
}

export function isProductModifierSelectionValid(
  product: Product,
  selectedByGroup: Record<number, number[]>,
  modifierQuantityById: Record<number, number> = {},
): boolean {
  return product.modifierGroups.every((group) => {
    const chosenIds = selectedByGroup[group.id] ?? [];
    const hasAvailableModifiers = group.modifiers.some((m) => m.isAvailable !== false);
    if (group.allowSubstitution) {
      return hasAvailableModifiers && chosenIds.length >= 1;
    }
    const isCheckboxAutoGroup = Boolean(
      group.isAutoSelect || group.allowSubstitution,
    );
    const totalQty = getGroupSelectedQuantityTotal(group, chosenIds, modifierQuantityById);
    if (group.allowQuantity && totalQty > group.maxSelect) {
      return false;
    }
    if (!isCheckboxAutoGroup && group.isRequired) {
      return hasAvailableModifiers && totalQty > 0;
    }
    return true;
  });
}

export function computeOrderModifiersPayload(
  product: Product,
  selectedByGroup: Record<number, number[]>,
  manualSubstituteByModifierId: Record<number, number> = {},
  modifierQuantityById: Record<number, number> = {},
): {
  extraPrice: number;
  modifiers: OrderItemModifierSelection[];
  modifierLabels: string[];
} {
  let extraPrice = 0;
  const modifiers: OrderItemModifierSelection[] = [];
  const modifierLabels: string[] = [];

  for (const group of product.modifierGroups) {
    const chosenIds = selectedByGroup[group.id] ?? [];
    const isCheckboxAutoGroup = Boolean(
      group.isAutoSelect || group.allowSubstitution,
    );

    if (group.allowSubstitution) {
      for (const mod of group.modifiers) {
        const isChecked = chosenIds.includes(mod.id);
        if (!isChecked) {
          const { substituteModifier, substituteName } =
            resolveSubstituteForUncheckedModifier(
              group,
              mod,
              chosenIds,
              manualSubstituteByModifierId,
            );
          if (substituteModifier || substituteName) {
            modifiers.push({
              groupId: group.id,
              modifierId: mod.id,
              action: 'SUBSTITUTED',
              ...(substituteModifier ? { substituteModifierId: substituteModifier.id } : {}),
              ...(substituteName ? { substituteName } : {}),
            });
            modifierLabels.push(
              substituteName
                ? `Không ${mod.name} (Thay bằng ${substituteName})`
                : `Không ${mod.name}`,
            );
          } else {
            modifiers.push({
              groupId: group.id,
              modifierId: mod.id,
              action: 'REMOVED_DEFAULT',
            });
            modifierLabels.push(`Không ${mod.name}`);
          }
        }
      }
      continue;
    }

    if (isCheckboxAutoGroup) {
      for (const mod of group.modifiers) {
        const isChecked = chosenIds.includes(mod.id);
        const isDefault = Boolean(mod.isDefaultChecked || group.isAutoSelect);
        if (isDefault && !isChecked) {
          modifiers.push({
            groupId: group.id,
            modifierId: mod.id,
            action: 'REMOVED_DEFAULT',
          });
          modifierLabels.push(`Không ${mod.name}`);
        } else if (!isDefault && isChecked) {
          modifiers.push({ groupId: group.id, modifierId: mod.id });
          modifierLabels.push(mod.name);
        }
      }
      continue;
    }

    const isSizeGroup = /^size$/i.test(group.name.trim());
    for (const modId of chosenIds) {
      const mod = group.modifiers.find((m) => m.id === modId);
      if (mod) {
        const qty = group.allowQuantity
          ? normalizeModifierQuantity(modifierQuantityById[mod.id])
          : 1;
        extraPrice += mod.extraPrice * qty;
        modifiers.push({
          groupId: group.id,
          modifierId: mod.id,
          ...(qty > 1 ? { quantity: qty } : {}),
        });
        if (isSizeGroup || group.allowQuantity || qty > 1 || !(mod.isDefaultChecked && mod.extraPrice === 0)) {
          modifierLabels.push(formatModifierLabel(mod.name, qty));
        }
      }
    }
  }

  return { extraPrice, modifiers, modifierLabels };
}

/**
 * Reconstructs `selectedByGroup`, `manualSubstituteByModifierId`, and `modifierQuantityById`
 * from existing order/draft selections so `ProductOptionsDialog` opens pre-populated when editing an item.
 * Gracefully drops any previously chosen modifier IDs that were removed or marked out-of-stock.
 */
export function hydrateModifierSelectionFromExisting(
  product: Product,
  existingModifiers: readonly OrderItemModifierSelection[] = [],
): {
  selectedByGroup: Record<number, number[]>;
  manualSubstituteByModifierId: Record<number, number>;
  modifierQuantityById: Record<number, number>;
} {
  const selectedByGroup = buildInitialSelectedByGroup(product);
  const manualSubstituteByModifierId: Record<number, number> = {};
  const modifierQuantityById: Record<number, number> = {};

  for (const group of product.modifierGroups) {
    const groupSelections = existingModifiers.filter((sel) => sel.groupId === group.id);
    const availableIds = new Set(
      group.modifiers.filter((m) => m.isAvailable !== false).map((m) => m.id),
    );
    const isCheckboxAutoGroup = Boolean(group.isAutoSelect || group.allowSubstitution);

    if (group.allowSubstitution) {
      const nextIds = new Set(selectedByGroup[group.id] ?? []);
      for (const sel of groupSelections) {
        if (sel.action === 'REMOVED_DEFAULT') {
          nextIds.delete(sel.modifierId);
        } else if (sel.action === 'SUBSTITUTED') {
          nextIds.delete(sel.modifierId);
          const sourceMod = group.modifiers.find((m) => m.id === sel.modifierId);
          const allowedIds = sourceMod
            ? new Set(
                filterAllowedSubstituteModifiers(sourceMod, group.modifiers).map(
                  (m) => m.id,
                ),
              )
            : availableIds;
          if (
            sel.substituteModifierId !== undefined &&
            availableIds.has(sel.substituteModifierId) &&
            allowedIds.has(sel.substituteModifierId)
          ) {
            manualSubstituteByModifierId[sel.modifierId] = sel.substituteModifierId;
          }
        }
      }
      selectedByGroup[group.id] = group.modifiers
        .filter((m) => nextIds.has(m.id) && availableIds.has(m.id))
        .map((m) => m.id);
      continue;
    }

    if (isCheckboxAutoGroup) {
      const nextIds = new Set(selectedByGroup[group.id] ?? []);
      for (const sel of groupSelections) {
        if (sel.action === 'REMOVED_DEFAULT') {
          nextIds.delete(sel.modifierId);
        } else if (availableIds.has(sel.modifierId)) {
          nextIds.add(sel.modifierId);
        }
      }
      selectedByGroup[group.id] = group.modifiers
        .filter((m) => nextIds.has(m.id) && availableIds.has(m.id))
        .map((m) => m.id);
      continue;
    }

    if (groupSelections.length > 0) {
      const validSelections = groupSelections.filter(
        (sel) => (!sel.action || sel.action === 'SELECTED') && availableIds.has(sel.modifierId),
      );
      if (group.allowQuantity) {
        const chosen: number[] = [];
        const seen = new Set<number>();
        let runningTotal = 0;
        for (const sel of validSelections) {
          if (seen.has(sel.modifierId)) continue;
          seen.add(sel.modifierId);
          const remainingCapacity = Math.max(0, group.maxSelect - runningTotal);
          if (remainingCapacity <= 0) break;
          const clampedQty = Math.min(
            normalizeModifierQuantity(sel.quantity),
            remainingCapacity,
          );
          chosen.push(sel.modifierId);
          modifierQuantityById[sel.modifierId] = clampedQty;
          runningTotal += clampedQty;
        }
        if (chosen.length > 0) {
          selectedByGroup[group.id] = chosen;
        } else if (!group.isRequired) {
          selectedByGroup[group.id] = [];
        }
      } else {
        const uniqueValid = [...new Set(validSelections.map((sel) => sel.modifierId))];
        if (uniqueValid.length > 0) {
          selectedByGroup[group.id] =
            group.maxSelect === 1
              ? uniqueValid.slice(0, 1)
              : uniqueValid.slice(0, Math.max(1, group.maxSelect));
        } else if (!group.isRequired) {
          selectedByGroup[group.id] = [];
        }
      }
    }
  }

  return { selectedByGroup, manualSubstituteByModifierId, modifierQuantityById };
}

/**
 * Fallback resolver when only display modifier labels (`string[]`) are available without
 * structured `modifierSelections` (e.g., simplified test fixtures).
 */
export function inferModifierSelectionsFromLabels(
  product: Product,
  labels: readonly string[],
): OrderItemModifierSelection[] {
  const inferred: OrderItemModifierSelection[] = [];
  const labelSet = new Set(labels.map((l) => l.trim().toLowerCase()));
  const parsedQtyByLowerName = new Map<string, number>();
  for (const label of labels) {
    const parsed = parseModifierLabelQuantity(label);
    const key = parsed.name.toLowerCase();
    if (!parsedQtyByLowerName.has(key)) {
      parsedQtyByLowerName.set(key, parsed.quantity);
    }
  }

  for (const group of product.modifierGroups) {
    if (group.allowSubstitution) {
      for (const mod of group.modifiers) {
        const prefix = `không ${mod.name.trim().toLowerCase()}`;
        const matched = labels.find((l) => l.trim().toLowerCase().startsWith(prefix));
        if (matched) {
          const subMatch = /\(thay bằng\s+(.+)\)$/i.exec(matched);
          const subName = subMatch?.[1]?.trim();
          if (subName) {
            const subMod = group.modifiers.find(
              (m) => m.name.trim().toLowerCase() === subName.toLowerCase(),
            );
            inferred.push({
              groupId: group.id,
              modifierId: mod.id,
              action: 'SUBSTITUTED',
              ...(subMod ? { substituteModifierId: subMod.id } : {}),
              substituteName: subName,
            });
          } else {
            inferred.push({
              groupId: group.id,
              modifierId: mod.id,
              action: 'REMOVED_DEFAULT',
            });
          }
        }
      }
      continue;
    }

    if (group.isAutoSelect) {
      for (const mod of group.modifiers) {
        const isDefault = Boolean(mod.isDefaultChecked || group.isAutoSelect);
        if (isDefault && labelSet.has(`không ${mod.name.trim().toLowerCase()}`)) {
          inferred.push({
            groupId: group.id,
            modifierId: mod.id,
            action: 'REMOVED_DEFAULT',
          });
        } else if (!isDefault && labelSet.has(mod.name.trim().toLowerCase())) {
          inferred.push({ groupId: group.id, modifierId: mod.id });
        }
      }
      continue;
    }

    for (const mod of group.modifiers) {
      const lowerName = mod.name.trim().toLowerCase();
      const parsedQty = parsedQtyByLowerName.get(lowerName);
      if (parsedQty !== undefined) {
        inferred.push({
          groupId: group.id,
          modifierId: mod.id,
          ...(group.allowQuantity && parsedQty > 1 ? { quantity: parsedQty } : {}),
        });
      }
    }
  }

  return inferred;
}

/**
 * Applies one or more QR note guard issues (`BLOCK_CONVERT` or `SOFT_INCREASE_QTY`)
 * cleanly to modifier selection maps while honoring single-select radio switching,
 * group `maxSelect` bounds, and `allowQuantity` step counts.
 */
export function applyQrNoteIssuesToSelections(params: {
  product: Product;
  issues: readonly Pick<QrItemNoteIssue, 'groupId' | 'modifierId' | 'detectedQuantity' | 'kind'>[];
  selectedByGroup: Record<number, number[]>;
  modifierQuantityById: Record<number, number>;
}): {
  selectedByGroup: Record<number, number[]>;
  modifierQuantityById: Record<number, number>;
  appliedModifierIds: number[];
} {
  let nextSelected = params.selectedByGroup;
  let nextQtyMap = params.modifierQuantityById;
  const appliedModifierIds: number[] = [];
  const groupById = new Map(params.product.modifierGroups.map((g) => [g.id, g]));

  for (const issue of params.issues) {
    if (issue.kind !== 'BLOCK_CONVERT' && issue.kind !== 'SOFT_INCREASE_QTY') {
      continue;
    }
    const group = groupById.get(issue.groupId);
    if (!group) continue;
    const mod = group.modifiers.find((m) => m.id === issue.modifierId);
    if (!mod || mod.isAvailable === false) continue;

    const currentIds = nextSelected[group.id] ?? [];
    const isChosen = currentIds.includes(mod.id);

    if (group.allowQuantity) {
      const currentQty = isChosen ? normalizeModifierQuantity(nextQtyMap[mod.id]) : 0;
      const desiredQty = Math.max(1, Math.min(MAX_MODIFIER_QUANTITY, issue.detectedQuantity));
      const delta = desiredQty - currentQty;
      if (delta > 0) {
        const res = stepModifierOptionQuantity({
          group,
          modifierId: mod.id,
          delta,
          selectedByGroup: nextSelected,
          modifierQuantityById: nextQtyMap,
        });
        if ((res.modifierQuantityById[mod.id] ?? 0) > currentQty) {
          nextSelected = res.selectedByGroup;
          nextQtyMap = res.modifierQuantityById;
          appliedModifierIds.push(mod.id);
        }
      }
      continue;
    }

    if (!isChosen) {
      const res = toggleModifierOptionSelection({
        group,
        modifierId: mod.id,
        selectedByGroup: nextSelected,
        modifierQuantityById: nextQtyMap,
      });
      if ((res.selectedByGroup[group.id] ?? []).includes(mod.id)) {
        nextSelected = res.selectedByGroup;
        nextQtyMap = res.modifierQuantityById;
        appliedModifierIds.push(mod.id);
      }
    }
  }

  return {
    selectedByGroup: nextSelected,
    modifierQuantityById: nextQtyMap,
    appliedModifierIds,
  };
}

/**
 * Toggles a preset cooking-prep chip cleanly in a comma-separated QR note input.
 */
export function toggleQuickNoteChipText(currentNote: string, chipText: string): string {
  const target = chipText.trim();
  if (!target) return currentNote;
  const targetLower = target.toLowerCase();
  const segments = currentNote
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const exists = segments.some((seg) => seg.toLowerCase() === targetLower);
  if (exists) {
    return segments.filter((seg) => seg.toLowerCase() !== targetLower).join(', ');
  }
  return [...segments, target].join(', ');
}
