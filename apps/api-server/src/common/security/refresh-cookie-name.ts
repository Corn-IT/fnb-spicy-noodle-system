export const LEGACY_REFRESH_COOKIE = 'refreshToken';
export const HOST_REFRESH_COOKIE = '__Host-refreshToken';

export function refreshCookieName(nodeEnv: string | undefined): string {
  return nodeEnv === 'production' ? HOST_REFRESH_COOKIE : LEGACY_REFRESH_COOKIE;
}

export function readRefreshCookie(cookies: Record<string, unknown> | undefined, nodeEnv: string | undefined): string | undefined {
  const value = cookies?.[refreshCookieName(nodeEnv)];
  return typeof value === 'string' && value ? value : undefined;
}
