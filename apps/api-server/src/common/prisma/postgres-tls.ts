export function requirePostgresTls(databaseUrl: string | undefined): string {
  if (!databaseUrl) throw new Error('Production PostgreSQL connection is missing');
  const parameters = new URL(databaseUrl).searchParams;
  if (parameters.getAll('sslmode').join() !== 'require'
      || parameters.getAll('sslaccept').join() !== 'strict') {
    throw new Error('Production PostgreSQL requires sslmode=require and sslaccept=strict');
  }
  return databaseUrl;
}
