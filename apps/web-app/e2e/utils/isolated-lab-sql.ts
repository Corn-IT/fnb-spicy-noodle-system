import { execFileSync } from 'node:child_process';

/**
 * Executes SQL against the isolated loopback E2E database (`fnb_pos_e2e_audit`).
 * Refuses execution unless `E2E_REAL_ISOLATED === '1'` and `FNB_E2E_ISOLATED_DATABASE_URL`
 * strictly targets `127.0.0.1/fnb_pos_e2e_audit`.
 */
export function runIsolatedLabSql(sql: string): string {
  const databaseUrl = process.env.FNB_E2E_ISOLATED_DATABASE_URL;
  if (process.env.E2E_REAL_ISOLATED !== '1' || !databaseUrl) {
    throw new Error('Isolated SQL helper requires E2E_REAL_ISOLATED=1 and FNB_E2E_ISOLATED_DATABASE_URL.');
  }
  const url = new URL(databaseUrl);
  if (
    url.protocol !== 'postgresql:' ||
    url.hostname !== '127.0.0.1' ||
    url.pathname !== '/fnb_pos_e2e_audit'
  ) {
    throw new Error('Refusing to run SQL outside isolated 127.0.0.1/fnb_pos_e2e_audit lab database.');
  }
  url.search = '';
  return execFileSync('psql', [url.toString(), '-t', '-A', '-c', sql], { encoding: 'utf8' });
}
