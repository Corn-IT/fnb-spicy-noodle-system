const SENSITIVE_METADATA_KEYS = new Set([
  'password',
  'passwordhash',
  'currentpassword',
  'newpassword',
  'refreshtoken',
  'accesstoken',
  'qrtoken',
  'token',
  'guestsessiontoken',
  'x-qr-guest-session',
  'totpcode',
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

export function sanitizeAuditMetadata(input: unknown, depth = 0): Record<string, unknown> {
  if (depth > 4 || typeof input !== 'object' || input === null || Array.isArray(input)) {
    return {};
  }

  const sanitized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    if (SENSITIVE_METADATA_KEYS.has(key.toLowerCase())) {
      sanitized[key] = '[REDACTED]';
      continue;
    }
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
      sanitized[key] = sanitizeAuditMetadata(value, depth + 1);
    } else {
      sanitized[key] = value;
    }
  }
  return sanitized;
}
