export { normalizeMdmName as normalizeVietnameseString } from '@fnb/shared';

export function toTitleCase(raw: string): string {
  if (!raw) return '';

  return raw
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}
