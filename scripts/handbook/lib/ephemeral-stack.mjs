import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { PASSWORD } from './capture-helpers.mjs';
import { REPO_ROOT } from './paths.mjs';
import { seedFixtures } from './seed-fixtures.mjs';

const DB_NAME = process.env.HANDBOOK_SYNC_DB || 'fnb_handbook_sync_tmp';
const PG_HOST = process.env.HANDBOOK_PG_HOST || '127.0.0.1';
const PG_PORT = process.env.HANDBOOK_PG_PORT || '5432';
const PG_USER = process.env.HANDBOOK_PG_USER || process.env.USER || 'postgres';
const API_PORT = process.env.HANDBOOK_API_PORT || '3014';
const WEB_PORT = process.env.HANDBOOK_WEB_PORT || '5174';
const DATABASE_URL = `postgresql://${PG_USER}@${PG_HOST}:${PG_PORT}/${DB_NAME}?schema=public`;

function pgArgs(extra = []) {
  return ['-h', PG_HOST, '-p', PG_PORT, '-U', PG_USER, ...extra];
}

function killGroup(child) {
  if (!child?.pid) return;
  try {
    process.kill(-child.pid, 'SIGTERM');
  } catch {
    try {
      child.kill('SIGTERM');
    } catch {}
  }
}

async function waitForReady(url, children, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    for (const { name, proc, stderrBuf } of children) {
      if (proc.exitCode !== null) {
        throw new Error(`${name} exited early with code ${proc.exitCode}:\n${stderrBuf.join('')}`);
      }
    }
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Timed out waiting for ${url} after ${timeoutMs}ms`);
}

export function createEphemeralStack() {
  const apiDir = path.join(REPO_ROOT, 'apps/api-server');
  const webDir = path.join(REPO_ROOT, 'apps/web-app');
  let apiProc = null;
  let webProc = null;
  let cleaned = false;

  async function resetSeedOnly() {
    execFileSync('npx', ['tsx', 'prisma/seed.ts', '--demo', '--reset-all'], {
      cwd: apiDir,
      stdio: 'pipe',
      env: {
        ...process.env,
        FNB_DEMO_SEED_ISOLATED: '1',
        FNB_SEED_INITIAL_PASSWORD: PASSWORD,
        DATABASE_URL,
        FNB_DATABASE_URL: DATABASE_URL,
      },
    });
  }

  async function stop() {
    if (cleaned) return;
    cleaned = true;
    killGroup(webProc);
    killGroup(apiProc);
    webProc = null;
    apiProc = null;
    await new Promise((r) => setTimeout(r, 500));
    try {
      execFileSync('dropdb', ['--if-exists', ...pgArgs([DB_NAME])], { stdio: 'pipe' });
    } catch {}
  }

  async function start() {
    cleaned = false;
    execFileSync('dropdb', ['--if-exists', ...pgArgs([DB_NAME])], { stdio: 'pipe' });
    execFileSync('createdb', pgArgs([DB_NAME]), { stdio: 'pipe' });
    execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
      cwd: apiDir,
      stdio: 'pipe',
      env: { ...process.env, DATABASE_URL, FNB_DATABASE_URL: DATABASE_URL },
    });
    await resetSeedOnly();

    const apiErr = [];
    const webErr = [];
    const jwtSecret = 'handbook-sync-ephemeral-secret-key-at-least-64-characters-long-2026';

    apiProc = spawn('npx', ['tsx', 'src/main.ts'], {
      cwd: apiDir,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        NODE_ENV: 'test',
        PORT: API_PORT,
        FNB_PORT: API_PORT,
        DATABASE_URL,
        FNB_DATABASE_URL: DATABASE_URL,
        JWT_SECRET: jwtSecret,
        FNB_JWT_SECRET: jwtSecret,
        CORS_ORIGIN: `http://127.0.0.1:${WEB_PORT}`,
        FNB_CORS_ORIGIN: `http://127.0.0.1:${WEB_PORT}`,
        FNB_VIETQR_BANK_ID: '970422',
        FNB_VIETQR_ACCOUNT_NO: '0123456789',
        FNB_VIETQR_ACCOUNT_NAME: 'MI CAY SON BAO',
      },
    });
    apiProc.stderr.on('data', (chunk) => apiErr.push(chunk.toString()));

    webProc = spawn('npx', ['vite', '--host', '127.0.0.1', '--port', WEB_PORT, '--strictPort'], {
      cwd: webDir,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        VITE_DEV_PROXY_TARGET: `http://127.0.0.1:${API_PORT}`,
      },
    });
    webProc.stderr.on('data', (chunk) => webErr.push(chunk.toString()));

    await waitForReady(
      `http://127.0.0.1:${WEB_PORT}/api/v1/public/store-settings`,
      [
        { name: 'api-server', proc: apiProc, stderrBuf: apiErr },
        { name: 'vite', proc: webProc, stderrBuf: webErr },
      ],
      60_000,
    );
  }

  async function resetAndSeedFixtures() {
    await resetSeedOnly();
    return seedFixtures();
  }

  return { dbName: DB_NAME, start, resetAndSeedFixtures, stop };
}

export async function seedExistingStack() {
  await fs.mkdir(path.dirname(path.join(REPO_ROOT, 'handbook-sync-out/fixtures.json')), { recursive: true });
  return seedFixtures();
}
