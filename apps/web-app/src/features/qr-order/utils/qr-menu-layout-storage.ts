import type { QrMenuLayoutMode } from '@fnb/shared';

export const QR_GUEST_MENU_LAYOUT_STORAGE_KEY = 'fnb-qr-guest-menu-layout' as const;

export function readQrGuestMenuLayoutPreference(): QrMenuLayoutMode | null {
  try {
    const raw = localStorage.getItem(QR_GUEST_MENU_LAYOUT_STORAGE_KEY);
    if (raw === 'expanded' || raw === 'horizontal' || raw === 'sidebar') {
      return raw;
    }
    return null;
  } catch {
    return null;
  }
}

export function writeQrGuestMenuLayoutPreference(mode: QrMenuLayoutMode | null): void {
  try {
    if (mode === null) {
      localStorage.removeItem(QR_GUEST_MENU_LAYOUT_STORAGE_KEY);
      return;
    }
    localStorage.setItem(QR_GUEST_MENU_LAYOUT_STORAGE_KEY, mode);
  } catch {
    // Ignore storage quota or private-browsing restrictions
  }
}
