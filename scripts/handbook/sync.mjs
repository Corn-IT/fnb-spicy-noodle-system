import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { runDesktopCaptures } from './captures/desktop.mjs';
import { runMobileCaptures } from './captures/mobile.mjs';
import { runTouchCaptures } from './captures/touch.mjs';
import { detectImpact } from './check-impact.mjs';
import { runIntegrityCheck } from './check-integrity.mjs';
import { generateGallery } from './generate-gallery.mjs';
import {
  DEFAULT_DIFF_THRESHOLD,
  chromium,
  createRecorder,
  syncRbacAliases,
} from './lib/capture-helpers.mjs';
import { createEphemeralStack, seedExistingStack } from './lib/ephemeral-stack.mjs';
import {
  BEFORE_DIR,
  DIFF_REPORT_PATH,
  MANIFEST_PATH,
  OUT_DIR,
  REPO_ROOT,
  loadManifest,
} from './lib/paths.mjs';
import { seedFixtures } from './lib/seed-fixtures.mjs';

const VALID_SURFACES = ['desktop', 'mobile', 'touch'];

function parseArgs(argv) {
  const opts = {
    modules: null,
    all: false,
    changed: false,
    base: null,
    surfaces: null,
    force: false,
    diffThreshold: DEFAULT_DIFF_THRESHOLD,
    reuseServers: false,
    updateCommit: false,
    dryRun: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') opts.help = true;
    else if (arg === '--all') opts.all = true;
    else if (arg === '--changed') opts.changed = true;
    else if (arg === '--force') opts.force = true;
    else if (arg === '--reuse-servers') opts.reuseServers = true;
    else if (arg === '--update-commit') opts.updateCommit = true;
    else if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--modules' && argv[i + 1]) opts.modules = argv[++i];
    else if (arg === '--base' && argv[i + 1]) opts.base = argv[++i];
    else if (arg === '--surface' && argv[i + 1]) opts.surfaces = argv[++i];
    else if (arg === '--diff-threshold' && argv[i + 1]) opts.diffThreshold = Number(argv[++i]);
    else throw new Error(`Unknown or incomplete flag: ${arg}`);
  }

  return opts;
}

function resolveModules(opts, manifest) {
  const allModuleNames = Object.keys(manifest.modules);
  if (opts.all) return allModuleNames;
  if (opts.modules) {
    const requested = opts.modules
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    for (const m of requested) {
      if (!manifest.modules[m]) {
        throw new Error(`Unknown handbook module "${m}". Valid modules: ${allModuleNames.join(', ')}`);
      }
    }
    return [...new Set(requested)];
  }
  const impact = detectImpact({ base: opts.base, includeWorkingTree: true });
  return impact.impactedModules;
}

function resolveSurfaces(opts, moduleNames, manifest) {
  const supported = new Set();
  for (const mod of moduleNames) {
    for (const sf of manifest.modules[mod]?.surfaces ?? []) {
      supported.add(sf);
    }
  }
  if (!opts.surfaces) {
    return VALID_SURFACES.filter((sf) => supported.has(sf));
  }
  const requested = opts.surfaces
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  for (const sf of requested) {
    if (!VALID_SURFACES.includes(sf)) {
      throw new Error(`Unknown surface "${sf}". Valid surfaces: ${VALID_SURFACES.join(', ')}`);
    }
  }
  return VALID_SURFACES.filter((sf) => requested.includes(sf) && supported.has(sf));
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(
      'Usage: node scripts/handbook/sync.mjs [--modules <csv> | --changed | --all] [--surface desktop,mobile,touch] [--base <ref>] [--force] [--diff-threshold <num>] [--reuse-servers] [--update-commit] [--dry-run]',
    );
    return;
  }

  const manifest = loadManifest();
  const moduleNames = resolveModules(opts, manifest);
  if (moduleNames.length === 0) {
    console.log('No handbook modules impacted.');
    return;
  }

  const surfaces = resolveSurfaces(opts, moduleNames, manifest);
  const selectedModules = new Set(moduleNames);
  const anyMutatesDb = moduleNames.some((m) => Boolean(manifest.modules[m]?.mutatesDb));

  console.log(`Handbook sync plan:`);
  console.log(`  Modules (${moduleNames.length}): ${moduleNames.join(', ')}`);
  console.log(`  Surfaces (${surfaces.length}): ${surfaces.join(', ')}`);
  console.log(`  Mode: ${opts.reuseServers ? 'reuse existing servers' : 'ephemeral isolated DB + servers'}`);
  console.log(`  Diff gate: ${opts.force ? 'DISABLED (--force)' : `<= ${(opts.diffThreshold * 100).toFixed(3)}% unchanged`}`);
  console.log(`  DB reset between surfaces: ${anyMutatesDb && surfaces.length > 1 ? 'yes' : 'no'}`);

  if (opts.dryRun || surfaces.length === 0) {
    return;
  }

  await fs.rm(BEFORE_DIR, { recursive: true, force: true });
  await fs.mkdir(OUT_DIR, { recursive: true });
  await fs.mkdir(BEFORE_DIR, { recursive: true });

  const stack = opts.reuseServers ? null : createEphemeralStack();
  const cleanupSignal = async (signal) => {
    console.error(`\nCaught ${signal}, cleaning up ephemeral resources...`);
    if (stack) await stack.stop();
    process.exit(1);
  };
  process.once('SIGINT', () => cleanupSignal('SIGINT'));
  process.once('SIGTERM', () => cleanupSignal('SIGTERM'));

  let browser = null;
  const allRecords = [];
  const gateOpts = { force: opts.force, threshold: opts.diffThreshold };

  try {
    let fixtures;
    if (stack) {
      console.log(`Starting ephemeral stack (DB=${stack.dbName})...`);
      await stack.start();
      fixtures = await seedFixtures();
    } else {
      fixtures = await seedExistingStack();
    }

    browser = await chromium.launch();

    for (const [idx, surface] of surfaces.entries()) {
      if (idx > 0 && anyMutatesDb) {
        console.log(`Resetting & re-seeding fixtures before surface "${surface}"...`);
        fixtures = stack ? await stack.resetAndSeedFixtures() : await seedExistingStack();
      }
      const rec = createRecorder(surface, gateOpts);
      if (surface === 'desktop') {
        await runDesktopCaptures({ browser, selectedModules, fixtures, rec });
      } else if (surface === 'mobile') {
        await runMobileCaptures({ browser, selectedModules, fixtures, rec });
      } else if (surface === 'touch') {
        await runTouchCaptures({ browser, selectedModules, fixtures, rec });
      }
      allRecords.push(...rec.items);
    }

    const changedPrimaryNames = new Set();
    const summary = { added: 0, updated: 0, resized: 0, unchanged: 0, aliasUpdates: 0 };
    for (const rec of allRecords) {
      let anyChanged = false;
      for (const variant of ['light', 'dark']) {
        const st = rec[variant]?.status;
        if (st && summary[st] !== undefined) summary[st]++;
        if (st && st !== 'unchanged') anyChanged = true;
      }
      if (anyChanged) changedPrimaryNames.add(rec.name);
    }

    const aliasUpdates =
      changedPrimaryNames.size > 0 ? await syncRbacAliases(manifest, changedPrimaryNames) : [];
    summary.aliasUpdates = aliasUpdates.length;

    const report = {
      generatedAt: new Date().toISOString(),
      modules: moduleNames,
      surfaces,
      diffThreshold: opts.diffThreshold,
      force: opts.force,
      summary,
      captures: allRecords,
      aliasUpdates,
    };
    await fs.writeFile(DIFF_REPORT_PATH, JSON.stringify(report, null, 2));

    await generateGallery();
    const integrity = await runIntegrityCheck();
    if (!integrity.ok) {
      throw new Error(
        `Handbook integrity check failed after sync:\n${integrity.errors.join('\n')}`,
      );
    }

    if (opts.updateCommit) {
      const headSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim();
      manifest.lastSyncedCommit = headSha;
      await fs.writeFile(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`);
      console.log(`Updated manifest.lastSyncedCommit -> ${headSha}`);
    }

    console.log(
      `Handbook sync complete: ${summary.updated} updated, ${summary.added} added, ${summary.resized} resized, ${summary.unchanged} unchanged, ${summary.aliasUpdates} alias updates.`,
    );
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (stack) await stack.stop();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
