/** Identity key for MDM. Keep y and i distinct even when fuzzy search folds them. */
export function normalizeMdmName(raw: string): string {
  if (!raw) return '';

  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

export function isUsableMdmKey(key: string): boolean {
  return key.length > 0 && !key.startsWith('__internal_');
}
