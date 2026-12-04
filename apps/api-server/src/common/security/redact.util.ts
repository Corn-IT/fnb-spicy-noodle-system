const SENSITIVE_METADATA_KEYS = new Set([
  'password',
  'passwordhash',
  'citizenid',
  'currentpassword',
  'newpassword',
  'refreshtoken',
  'accesstoken',
  'qrtoken',
  'token',
  'guestsessiontoken',
  'x-qr-guest-session',
  'totpcode',
  'newtotpcode',
  'recoverycode',
  'recoverycodes',
  'mfarecoverycodehashes',
  'challenge',
  'setupkey',
  'otpauthuri',
  'mfasecretencrypted',
  'mfapendingsecretencrypted',
  'mfapendingsessionid',
  'secret',
  'authorization',
  'cookie',
  'sessionid',
  'newsessionid',
  'previoussessionid',
  'revokedsessionid',
  'activesessionid',
  'mfacode',
  'mfasecret',
  'vapidprivatekey',
]);

export function requestLogRoute(route?: { path?: unknown }): string {
  return typeof route?.path === 'string' ? route.path : '(unmatched)';
}

export function redactSensitiveUrl(rawUrl: string | undefined): string {
  if (!rawUrl) return '';
  const safePath = rawUrl.replace(/(\/(?:q|qr)\/)[^?#\s"'<>]+/gi, '$1[REDACTED]');
  return safePath.replace(/([?&])([^=?&#\s]+)=([^&#\s]*)/g, (match, separator, key) => {
    try {
      const [rootKey] = decodeURIComponent(key).toLowerCase().split('[', 1);
      return SENSITIVE_METADATA_KEYS.has(rootKey)
        ? `${separator}${key}=[REDACTED]`
        : match;
    } catch {
      return `${separator}${key}=[REDACTED]`;
    }
  });
}

export function maskSensitiveIdentifier(raw: unknown): string {
  if (raw === null || raw === undefined) return 'Trống';
  const trimmed = String(raw).trim();
  if (!trimmed) return 'Trống';
  if (trimmed.length <= 4) return '*'.repeat(trimmed.length);
  return `${'*'.repeat(Math.min(8, trimmed.length - 4))}${trimmed.slice(-4)}`;
}

function sanitizeAuditValue(value: unknown, depth: number): unknown {
  if (Array.isArray(value)) {
    return depth > 4 ? [] : value.map((entry) => sanitizeAuditValue(entry, depth + 1));
  }
  return typeof value === 'object' && value !== null ? sanitizeAuditMetadata(value, depth) : value;
}

export function sanitizeAuditMetadata(input: unknown, depth = 0): Record<string, unknown> {
  if (depth > 4 || typeof input !== 'object' || input === null || Array.isArray(input)) {
    return {};
  }

  return Object.fromEntries(Object.entries(input).map(([key, value]) => {
    const normalizedKey = key.toLowerCase().replaceAll('_', '');
    const sanitized = SENSITIVE_METADATA_KEYS.has(normalizedKey)
      ? '[REDACTED]'
      : sanitizeAuditValue(value, depth + 1);
    return [key, sanitized];
  }));
}
