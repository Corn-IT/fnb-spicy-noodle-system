import { env } from '@/config/env';

export function resolvePublicAssetUrl(
  rawUrl?: string | null,
  apiBaseUrl: string = env.VITE_API_BASE_URL,
): string | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  if (!trimmed.startsWith('/api/v1/')) {
    return trimmed;
  }

  let path = trimmed;
  if (/^\/api\/v1\/public\/(?:avatars\/\d+|store-assets\/(?:logo|favicon|qr-logo))(?:[?#]|$)/.test(trimmed)) {
    const fragmentAt = trimmed.indexOf('#');
    const address = fragmentAt === -1 ? trimmed : trimmed.slice(0, fragmentAt);
    const fragment = fragmentAt === -1 ? '' : trimmed.slice(fragmentAt);
    path = `${address}${address.includes('?') ? '&' : '?'}scan=1${fragment}`;
  }

  let base = apiBaseUrl.trim().replace(/\/+$/, '');
  if (base.endsWith('/api/v1')) {
    base = base.slice(0, -'/api/v1'.length);
  }
  return base ? `${base}${path}` : path;
}
