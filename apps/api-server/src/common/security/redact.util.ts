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

const ERROR_PAYLOAD_SENSITIVE_KEYS = new Set([
  ...SENSITIVE_METADATA_KEYS,
  'bankaccountno',
  'bankaccountname',
  'phone',
  'x-api-key',
  'xapikey',
  'privatekey',
  'apikey',
  'bottoken',
]);

const NOISE_BOT_SCAN_PATTERN =
  /^\/(?:\.env(?:[._-].*)?|\.git(?:\/.*)?|\.svn(?:\/.*)?|wp-admin(?:\/.*)?|wp-login(?:\.php)?|wp-content(?:\/.*)?|wp-includes(?:\/.*)?|phpmyadmin(?:\/.*)?|pma(?:\/.*)?|cgi-bin(?:\/.*)?|actuator(?:\/.*)?|vendor\/phpunit(?:\/.*)?|xmlrpc\.php|.*\.php(?:$|\?))/i;

const SENSITIVE_BODY_ROUTE_PREFIXES = [
  '/api/v1/auth/',
  '/api/v1/profile/password',
  '/api/v1/profile/mfa/',
];

export function isSensitiveBodyRoute(rawPath: string | undefined): boolean {
  if (!rawPath) return false;
  const clean = (rawPath.split('?')[0] ?? '').trim().toLowerCase();
  return SENSITIVE_BODY_ROUTE_PREFIXES.some((prefix) => clean === prefix || clean.startsWith(prefix));
}

export function scrubErrorSecrets(raw: string | undefined | null): string {
  if (!raw) return '';
  return redactSensitiveUrl(raw)
    .replace(/bot\d{5,}:[A-Za-z0-9_-]{10,}/gi, 'bot***')
    .replace(/(postgresql:\/\/[^:\s/]+:)[^@\s]+(@)/gi, '$1***$2')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/data:image\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]+/gi, '[BASE64_REDACTED]');
}

function sanitizeErrorValue(value: unknown, depth: number): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    if (/^data:image\//i.test(value) || (value.length > 512 && /^[A-Za-z0-9+/=_-]+$/.test(value))) {
      return '[BASE64_REDACTED]';
    }
    const scrubbed = scrubErrorSecrets(value);
    return scrubbed.length > 1000 ? `${scrubbed.slice(0, 999)}…` : scrubbed;
  }
  if (typeof value !== 'object') return value;
  if (depth >= 4) return '[MAX_DEPTH]';
  if (Array.isArray(value)) {
    const sliced = value.slice(0, 30).map((entry) => sanitizeErrorValue(entry, depth + 1));
    if (value.length > 30) {
      sliced.push(`[+${value.length - 30} items]`);
    }
    return sliced;
  }

  return Object.fromEntries(
    Object.entries(value).slice(0, 50).map(([key, item]) => {
      const normalizedKey = key.toLowerCase().replace(/[_-]/g, '');
      const sanitized = ERROR_PAYLOAD_SENSITIVE_KEYS.has(normalizedKey)
        ? '[REDACTED]'
        : sanitizeErrorValue(item, depth + 1);
      return [key, sanitized];
    }),
  );
}

export function sanitizeErrorPayload(input: unknown, maxBytes = 8192): unknown {
  if (input === null || input === undefined) return null;
  const sanitized = sanitizeErrorValue(input, 0);
  try {
    const serialized = JSON.stringify(sanitized);
    if (serialized && serialized.length > maxBytes) {
      return {
        _truncated: true,
        originalBytes: serialized.length,
        preview: serialized.slice(0, Math.max(64, maxBytes - 64)),
      };
    }
  } catch {
    return { _truncated: true, preview: '[UNSERIALIZABLE_PAYLOAD]' };
  }
  return sanitized;
}

export function sanitizeStackTrace(stack: string | undefined | null, maxLines = 30, maxChars = 4000): string | null {
  if (!stack || typeof stack !== 'string') return null;
  const scrubbed = scrubErrorSecrets(stack)
    .split('\n')
    .slice(0, maxLines)
    .join('\n')
    .trim();
  if (!scrubbed) return null;
  return scrubbed.length > maxChars ? `${scrubbed.slice(0, maxChars - 1)}…` : scrubbed;
}

export function isNoiseBotScan404(rawPath: string | undefined, hasAuthOrQrMarker: boolean): boolean {
  if (hasAuthOrQrMarker) return false;
  const clean = (rawPath ?? '').split('?')[0]?.trim() ?? '';
  if (!clean) return false;
  if (/^\/{1,2}api(?:\/|$)/i.test(clean)) return false;
  return NOISE_BOT_SCAN_PATTERN.test(clean);
}

export function normalizeForFingerprint(raw: string | undefined | null): string {
  if (!raw) return '';
  return raw
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ':uuid')
    .replace(/(^|[/?&#=:])\d+(?=$|[/?&#:\s])/g, '$1:id')
    .replace(/#\d+/g, '#:id')
    .replace(/[A-Za-z0-9_-]{24,}/g, ':token')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
    .slice(0, 240);
}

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
