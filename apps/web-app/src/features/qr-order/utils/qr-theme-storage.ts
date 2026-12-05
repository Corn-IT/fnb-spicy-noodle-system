export const QR_GUEST_THEME_STORAGE_KEY = 'fnb-qr-guest-theme' as const;

export type QrGuestThemeChoice = 'light' | 'dark' | 'system';

export function readQrGuestThemePreference(): QrGuestThemeChoice | null {
  try {
    const raw = localStorage.getItem(QR_GUEST_THEME_STORAGE_KEY);
    if (raw === 'light' || raw === 'dark' || raw === 'system') {
      return raw;
    }
    return null;
  } catch {
    return null;
  }
}

export function writeQrGuestThemePreference(choice: QrGuestThemeChoice | null): void {
  try {
    if (choice === null) {
      localStorage.removeItem(QR_GUEST_THEME_STORAGE_KEY);
      return;
    }
    localStorage.setItem(QR_GUEST_THEME_STORAGE_KEY, choice);
  } catch {
    // Ignore storage quota or private-browsing restrictions
  }
}
