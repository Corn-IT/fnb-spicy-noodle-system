import { hkdfSync } from 'node:crypto';

export const STAFF_ACCESS_AUDIENCE = 'fnb-pos:staff-access';
export const STAFF_REFRESH_AUDIENCE = 'fnb-pos:staff-refresh';
export const TAKEAWAY_SESSION_PURPOSE = 'fnb-pos:takeaway-guest';
export const TABLE_SESSION_PURPOSE = 'fnb-pos:table-guest';

export function resolveTokenIssuer(environment: NodeJS.ProcessEnv): string {
  const configuredOrigin = (environment.FNB_CORS_ORIGIN ?? environment.CORS_ORIGIN ?? 'http://localhost:5173')
    .split(',')[0]?.trim();
  return environment.FNB_TOKEN_ISSUER?.trim() || configuredOrigin?.replace(/\/+$/, '') || '';
}

export function deriveTokenKey(root: string, issuer: string, purpose: string): Buffer {
  return Buffer.from(hkdfSync('sha256', root, `fnb-pos:tokens:v1:${issuer}`, purpose, 32));
}
