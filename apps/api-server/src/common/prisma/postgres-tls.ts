export const DEFAULT_PROD_CONNECTION_LIMIT = 15;
export const DEFAULT_PROD_POOL_TIMEOUT = 15;

export function requirePostgresTls(databaseUrl: string | undefined): string {
  if (!databaseUrl) throw new Error('Production PostgreSQL connection is missing');
  const parameters = new URL(databaseUrl).searchParams;
  if (parameters.getAll('sslmode').join() !== 'require'
      || parameters.getAll('sslaccept').join() !== 'strict') {
    throw new Error('Production PostgreSQL requires sslmode=require and sslaccept=strict');
  }
  return databaseUrl;
}

/**
 * Ensures bounded Prisma pool settings in production unless explicitly overridden in the DSN.
 */
export function applyProductionPoolDefaults(
  databaseUrl: string,
  options: { connectionLimit?: number; poolTimeout?: number } = {},
): string {
  const parsed = new URL(databaseUrl);
  const additions: string[] = [];
  if (!parsed.searchParams.has('connection_limit')) {
    additions.push(`connection_limit=${options.connectionLimit ?? DEFAULT_PROD_CONNECTION_LIMIT}`);
  }
  if (!parsed.searchParams.has('pool_timeout')) {
    additions.push(`pool_timeout=${options.poolTimeout ?? DEFAULT_PROD_POOL_TIMEOUT}`);
  }
  if (additions.length === 0) return databaseUrl;

  const [base, hash = ''] = databaseUrl.split('#', 2);
  const separator = base.includes('?') ? (base.endsWith('?') || base.endsWith('&') ? '' : '&') : '?';
  return `${base}${separator}${additions.join('&')}${hash ? `#${hash}` : ''}`;
}
