import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { PASSWORD } from './handbook/lib/capture-helpers.mjs';
import { createEphemeralStack } from './handbook/lib/ephemeral-stack.mjs';
import { REPO_ROOT } from './handbook/lib/paths.mjs';

const rawArgs = process.argv.slice(2);
const flags = new Set();
const playwrightArgs = [];
for (const arg of rawArgs) {
  if (['--preprod', '--preview', '--mfa', '--fresh-each'].includes(arg)) {
    flags.add(arg);
  } else {
    playwrightArgs.push(arg);
  }
}

const isPreprod = flags.has('--preprod');
const isPreview = flags.has('--preview');
const enableMfa = flags.has('--mfa');
const freshEach = flags.has('--fresh-each');

const TMP_ROOT = '/tmp/fnb-e2e-isolated';
const SCREENSHOT_DIR = path.join(TMP_ROOT, 'screenshots');
const HANDBOOK_SHOT_DIR = path.join(TMP_ROOT, 'handbook-pilot');

const PREVIEW_ONLY_SPECS = ['e2e/deploy-resilience-smoke-real.spec.ts'];
const FRESH_STACK_SPECS = [
  'e2e/handbook-pilot.spec.ts',
  'e2e/table-turnover-smoke-real.spec.ts',
  'e2e/pos-merge-kitchen-real.spec.ts',
  'e2e/dine-in-table-hold-smoke-real.spec.ts',
  'e2e/qr-group-join-window-smoke-real.spec.ts',
];

let activeStack = null;
let cleaned = false;

async function cleanup() {
  if (cleaned) return;
  cleaned = true;
  if (activeStack) {
    const stack = activeStack;
    activeStack = null;
    await stack.stop();
  }
  fs.rmSync(TMP_ROOT, { recursive: true, force: true });
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    void cleanup().finally(() => process.exit(signal === 'SIGINT' ? 130 : 143));
  });
}

function ensureCompatDist() {
  const indexHtml = path.join(REPO_ROOT, 'apps/web-app/dist/index.html');
  const valid =
    fs.existsSync(indexHtml) &&
    /\/assets\/(?:index|main)-[\w-]+\.js/.test(fs.readFileSync(indexHtml, 'utf8'));
  if (!valid) {
    console.log('>>> Building apps/web-app dist (build:compat) for preview mode...');
    execFileSync('pnpm', ['--filter', '@fnb/web-app', 'build:compat'], {
      cwd: REPO_ROOT,
      stdio: 'inherit',
    });
  }
}

function listDefaultRealSpecs() {
  const out = execFileSync(
    'pnpm',
    ['--filter', '@fnb/web-app', 'exec', 'playwright', 'test', '--grep', '@real', '--list'],
    { cwd: REPO_ROOT, encoding: 'utf8' },
  );
  const files = [...new Set([...out.matchAll(/› ([^\s]+?\.spec\.ts):/g)].map((m) => `e2e/${m[1]}`))].sort();
  return files;
}

function makeEnv(stack) {
  return {
    ...process.env,
    CI: process.env.CI ?? '1',
    HANDBOOK_SYNC_DB: stack.dbName,
    HANDBOOK_API_PORT: stack.apiPort,
    HANDBOOK_WEB_PORT: stack.webPort,
    FNB_E2E_ISOLATED_DATABASE_URL: stack.databaseUrl,
    E2E_MODE: 'real',
    E2E_REAL_ISOLATED: '1',
    E2E_BASE_URL: `http://127.0.0.1:${stack.webPort}`,
    E2E_TEST_PASSWORD: process.env.E2E_TEST_PASSWORD || PASSWORD,
    E2E_SCREENSHOT_DIR: process.env.E2E_SCREENSHOT_DIR || SCREENSHOT_DIR,
    HANDBOOK_SCREENSHOT_DIR: process.env.HANDBOOK_SCREENSHOT_DIR || HANDBOOK_SHOT_DIR,
  };
}

function runPlaywright(stack, specs, extraFlags) {
  const cmdArgs = ['--filter', '@fnb/web-app', 'exec', 'playwright', 'test'];
  if (isPreprod) cmdArgs.push('-c', 'playwright.preprod.config.ts');
  else cmdArgs.push('--grep', '@real');
  cmdArgs.push(...extraFlags, ...specs);
  execFileSync('pnpm', cmdArgs, {
    cwd: REPO_ROOT,
    stdio: 'inherit',
    env: makeEnv(stack),
  });
}

async function runWithStack(stackOptions, fn) {
  const stack = createEphemeralStack(stackOptions);
  activeStack = stack;
  try {
    await stack.start();
    await fn(stack);
  } finally {
    activeStack = null;
    await stack.stop();
  }
}

try {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  fs.mkdirSync(HANDBOOK_SHOT_DIR, { recursive: true });

  const specArgs = playwrightArgs.filter((a) => !a.startsWith('-') && a.endsWith('.spec.ts'));
  const optionArgs = playwrightArgs.filter((a) => !specArgs.includes(a));
  const dbName = process.env.HANDBOOK_SYNC_DB || 'fnb_pos_e2e_audit';
  const apiPort = process.env.HANDBOOK_API_PORT || '3016';

  if (specArgs.length > 0 || isPreprod || isPreview) {
    const webPort = process.env.HANDBOOK_WEB_PORT || (isPreview ? '4176' : '5176');
    if (isPreview) ensureCompatDist();
    const stackOpts = { dbName, apiPort, webPort, enableMfa, webMode: isPreview ? 'preview' : 'dev' };
    if (freshEach && specArgs.length > 0) {
      for (const spec of specArgs) {
        console.log(`\n>>> Fresh stack for ${spec}`);
        await runWithStack(stackOpts, (stack) => runPlaywright(stack, [spec], optionArgs));
      }
    } else {
      await runWithStack(stackOpts, (stack) => runPlaywright(stack, specArgs, optionArgs));
    }
  } else {
    // Default full isolated @real run: shared dev stack for standard specs, fresh stacks for stateful specs, preview stack for deploy-resilience.
    const allReal = listDefaultRealSpecs();
    const previewSpecs = allReal.filter((s) => PREVIEW_ONLY_SPECS.includes(s));
    const freshSpecs = allReal.filter((s) => FRESH_STACK_SPECS.includes(s));
    const sharedSpecs = allReal.filter((s) => !PREVIEW_ONLY_SPECS.includes(s) && !FRESH_STACK_SPECS.includes(s));
    const devOpts = { dbName, apiPort, webPort: process.env.HANDBOOK_WEB_PORT || '5176', enableMfa, webMode: 'dev' };
    const failed = [];

    if (sharedSpecs.length > 0) {
      console.log(`\n>>> Shared dev stack for ${sharedSpecs.length} @real spec(s)...`);
      await runWithStack(devOpts, (stack) => {
        for (const spec of sharedSpecs) {
          console.log(`\n=== RUN: ${spec} ===`);
          try {
            runPlaywright(stack, [spec], optionArgs);
          } catch (err) {
            failed.push({ spec, code: err.status ?? 1 });
          }
        }
      });
    }

    for (const spec of freshSpecs) {
      console.log(`\n>>> Fresh dev stack for ${spec}...`);
      await runWithStack(devOpts, (stack) => {
        try {
          runPlaywright(stack, [spec], optionArgs);
        } catch (err) {
          failed.push({ spec, code: err.status ?? 1 });
        }
      });
    }

    if (previewSpecs.length > 0) {
      ensureCompatDist();
      const previewOpts = { dbName, apiPort, webPort: '4176', enableMfa, webMode: 'preview' };
      console.log(`\n>>> Preview stack for ${previewSpecs.join(', ')}...`);
      await runWithStack(previewOpts, (stack) => {
        for (const spec of previewSpecs) {
          try {
            runPlaywright(stack, [spec], optionArgs);
          } catch (err) {
            failed.push({ spec, code: err.status ?? 1 });
          }
        }
      });
    }

    if (failed.length > 0) {
      console.error('\n=== FAILED @real SPECS ===');
      for (const f of failed) console.error(`FAIL(${f.code})\t${f.spec}`);
      process.exitCode = 1;
    }
  }
} finally {
  await cleanup();
}
