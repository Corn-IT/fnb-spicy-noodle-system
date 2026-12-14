import { z } from 'zod';
import {
  DEFAULT_STAFF_SESSION_ABSOLUTE_TTL,
  DEFAULT_STAFF_SESSION_IDLE_TTL,
  DEFAULT_SUPERADMIN_SESSION_ABSOLUTE_TTL,
  DEFAULT_SUPERADMIN_SESSION_IDLE_TTL,
  MAX_SESSION_TTL_MS,
  MIN_SESSION_TTL_MS,
} from '../common/security/session-validation.util';
import { resolveTokenIssuer } from '../common/security/token-keys';
import { durationToMilliseconds } from '../common/utils/duration.util';

function tryParseSessionTtlMs(value: string): number | null {
  try {
    const ms = durationToMilliseconds(value);
    if (ms < MIN_SESSION_TTL_MS || ms > MAX_SESSION_TTL_MS) return null;
    return ms;
  } catch {
    return null;
  }
}

const SessionTtlSchema = z.string().min(1).refine((value) => tryParseSessionTtlMs(value) !== null, {
  message: 'Session TTL must be a valid duration between 1m and 7d (e.g. 30m, 6h, 16h)',
});

const EnvironmentSchema = z.object({
  databaseUrl: z.string().url().refine((value) => value.startsWith('postgresql://') || value.startsWith('postgres://'), {
    message: 'DATABASE_URL must be a PostgreSQL connection URL',
  }),
  jwtSecret: z.string().min(64, 'JWT_SECRET must contain at least 64 characters'),
  tokenIssuer: z.url({ protocol: /^https?$/ }),
  qrSessionSecret: z.string().min(64, 'FNB_QR_SESSION_SECRET must contain at least 64 characters').optional(),
  jwtExpiresIn: z.string().min(1),
  jwtRefreshExpiresIn: z.string().min(1),
  staffSessionIdleTtl: SessionTtlSchema,
  staffSessionAbsoluteTtl: SessionTtlSchema,
  superAdminSessionIdleTtl: SessionTtlSchema,
  superAdminSessionAbsoluteTtl: SessionTtlSchema,
  port: z.number().int().min(1).max(65_535),
  corsOrigin: z.string().min(1),
  trustedProxyIp: z.union([z.ipv4(), z.ipv6()]).optional(),
  nodeEnv: z.enum(['development', 'production', 'test']),
  mfaEncryptionKey: z.string().regex(/^[0-9a-f]{64}$/i, 'FNB_MFA_ENCRYPTION_KEY must be a 32-byte hexadecimal key').optional(),
}).refine(({ nodeEnv, mfaEncryptionKey }) => nodeEnv !== 'production' || Boolean(mfaEncryptionKey), {
  path: ['mfaEncryptionKey'],
  message: 'FNB_MFA_ENCRYPTION_KEY is required in production',
}).refine(({ jwtSecret, qrSessionSecret }) => qrSessionSecret !== jwtSecret, {
  path: ['qrSessionSecret'],
  message: 'The QR session root must differ from the staff session root',
}).refine(({ staffSessionIdleTtl, staffSessionAbsoluteTtl }) => {
  const idleMs = tryParseSessionTtlMs(staffSessionIdleTtl);
  const absMs = tryParseSessionTtlMs(staffSessionAbsoluteTtl);
  return idleMs === null || absMs === null || idleMs <= absMs;
}, {
  path: ['staffSessionIdleTtl'],
  message: 'FNB_STAFF_SESSION_IDLE_TTL must not exceed FNB_STAFF_SESSION_ABSOLUTE_TTL',
}).refine(({ superAdminSessionIdleTtl, superAdminSessionAbsoluteTtl }) => {
  const idleMs = tryParseSessionTtlMs(superAdminSessionIdleTtl);
  const absMs = tryParseSessionTtlMs(superAdminSessionAbsoluteTtl);
  return idleMs === null || absMs === null || idleMs <= absMs;
}, {
  path: ['superAdminSessionIdleTtl'],
  message: 'FNB_SUPERADMIN_SESSION_IDLE_TTL must not exceed FNB_SUPERADMIN_SESSION_ABSOLUTE_TTL',
});

export type EnvConfig = z.infer<typeof EnvironmentSchema>;

export function requiresAdminMfa(): boolean {
  return process.env.NODE_ENV === 'production' || process.env.nodeEnv === 'production'
    || Boolean(process.env.FNB_MFA_ENCRYPTION_KEY || process.env.mfaEncryptionKey);
}

export function parseEnvConfig(environment: NodeJS.ProcessEnv): EnvConfig {
  return EnvironmentSchema.parse({
    databaseUrl: environment.FNB_DATABASE_URL ?? environment.DATABASE_URL,
    jwtSecret: environment.FNB_JWT_SECRET ?? environment.JWT_SECRET,
    tokenIssuer: resolveTokenIssuer(environment),
    qrSessionSecret: environment.FNB_QR_SESSION_SECRET || undefined,
    jwtExpiresIn: environment.FNB_JWT_EXPIRES_IN ?? environment.JWT_EXPIRES_IN ?? '15m',
    jwtRefreshExpiresIn: environment.FNB_JWT_REFRESH_EXPIRES_IN ?? environment.JWT_REFRESH_EXPIRES_IN ?? '7d',
    staffSessionIdleTtl: environment.FNB_STAFF_SESSION_IDLE_TTL?.trim() || DEFAULT_STAFF_SESSION_IDLE_TTL,
    staffSessionAbsoluteTtl: environment.FNB_STAFF_SESSION_ABSOLUTE_TTL?.trim() || DEFAULT_STAFF_SESSION_ABSOLUTE_TTL,
    superAdminSessionIdleTtl: environment.FNB_SUPERADMIN_SESSION_IDLE_TTL?.trim() || DEFAULT_SUPERADMIN_SESSION_IDLE_TTL,
    superAdminSessionAbsoluteTtl:
      environment.FNB_SUPERADMIN_SESSION_ABSOLUTE_TTL?.trim() || DEFAULT_SUPERADMIN_SESSION_ABSOLUTE_TTL,
    port: Number(environment.FNB_PORT ?? environment.PORT ?? '3000'),
    corsOrigin: environment.FNB_CORS_ORIGIN ?? environment.CORS_ORIGIN ?? 'http://localhost:5173',
    trustedProxyIp: environment.FNB_TRUSTED_PROXY_IP?.trim() || undefined,
    nodeEnv: environment.NODE_ENV ?? 'development',
    mfaEncryptionKey: environment.FNB_MFA_ENCRYPTION_KEY || undefined,
  });
}
