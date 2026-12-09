import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { REPO_ROOT, loadManifest } from './lib/paths.mjs';

function globToRegExp(pattern) {
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '__DOUBLE_STAR__')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '.')
    .replace(/__DOUBLE_STAR__/g, '.*');
  return new RegExp(`^${escaped}$`);
}

function git(args) {
  return execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8' }).trim();
}

function commitExists(ref) {
  if (!ref) return false;
  try {
    execFileSync('git', ['cat-file', '-e', `${ref}^{commit}`], { cwd: REPO_ROOT, stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

export function detectImpact({ base = '', includeWorkingTree = true } = {}) {
  const manifest = loadManifest();
  const candidates = [base, manifest.lastSyncedCommit, 'origin/main', 'HEAD~1'].filter(Boolean);
  let resolvedBase = null;
  for (const candidate of candidates) {
    if (commitExists(candidate)) {
      resolvedBase = candidate;
      break;
    }
  }

  const changedFiles = new Set();
  if (resolvedBase) {
    try {
      const committed = git(['diff', '--name-only', `${resolvedBase}...HEAD`]);
      for (const line of committed.split(/\r?\n/)) {
        if (line.trim()) changedFiles.add(line.trim());
      }
    } catch {
      // Fallback to direct diff when merge-base is absent in shallow clones
      const committed = git(['diff', '--name-only', resolvedBase, 'HEAD']);
      for (const line of committed.split(/\r?\n/)) {
        if (line.trim()) changedFiles.add(line.trim());
      }
    }
  }

  if (includeWorkingTree) {
    const status = execFileSync('git', ['status', '--porcelain'], { cwd: REPO_ROOT, encoding: 'utf8' });
    for (const rawLine of status.split(/\r?\n/)) {
      if (!rawLine || rawLine.length < 4) continue;
      const entry = rawLine.slice(3).trim();
      const arrowIdx = entry.indexOf(' -> ');
      const file = arrowIdx !== -1 ? entry.slice(arrowIdx + 4) : entry;
      if (file) changedFiles.add(file);
    }
  }

  const filesList = [...changedFiles].sort();
  const impactedModules = [];
  const impactedArticles = new Set();
  const matchedByModule = {};

  for (const [modName, mod] of Object.entries(manifest.modules)) {
    const matchers = mod.paths.map(globToRegExp);
    const hits = filesList.filter((f) => matchers.some((re) => re.test(f)));
    if (hits.length > 0) {
      impactedModules.push(modName);
      matchedByModule[modName] = hits;
      for (const a of mod.articles) impactedArticles.add(a);
    }
  }

  const handbookUpdated = filesList.some((f) => f.startsWith('apps/api-server/src/modules/handbook/content/'));

  return {
    resolvedBase,
    changedFileCount: filesList.length,
    impactedModules,
    impactedArticles: [...impactedArticles].sort(),
    matchedByModule,
    handbookUpdated,
    syncCommand:
      impactedModules.length > 0
        ? `pnpm handbook:sync --modules ${impactedModules.join(',')}`
        : null,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  let base = '';
  let jsonOut = false;
  let ciSummary = false;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--base' && args[i + 1]) {
      base = args[++i];
    } else if (args[i] === '--json') {
      jsonOut = true;
    } else if (args[i] === '--ci-summary') {
      ciSummary = true;
    }
  }

  const res = detectImpact({ base, includeWorkingTree: !ciSummary });

  if (jsonOut) {
    console.log(JSON.stringify(res, null, 2));
    process.exit(0);
  }

  if (!res.resolvedBase && res.changedFileCount === 0) {
    console.log('Handbook impact check: base commit unavailable in shallow clone and clean working tree.');
    process.exit(0);
  }

  console.log(`Base ref: ${res.resolvedBase ?? '(working tree only)'}`);
  console.log(`Changed files inspected: ${res.changedFileCount}`);
  console.log(`Impacted modules (${res.impactedModules.length}): ${res.impactedModules.join(', ') || 'none'}`);
  console.log(`Impacted articles (${res.impactedArticles.length}): ${res.impactedArticles.join(', ') || 'none'}`);
  console.log(`Handbook content updated in diff: ${res.handbookUpdated ? 'yes' : 'no'}`);
  if (res.syncCommand) {
    console.log(`Suggested command: ${res.syncCommand}`);
  }

  if (ciSummary) {
    if (res.impactedModules.length > 0 && !res.handbookUpdated) {
      console.log(
        `::warning title=Handbook sync recommended::UI/workflow modules changed (${res.impactedModules.join(', ')}) without handbook content updates. Run: ${res.syncCommand}`,
      );
    }
    const summaryPath = process.env.GITHUB_STEP_SUMMARY;
    if (summaryPath) {
      const md = [
        '### Handbook Impact Summary',
        `- **Base:** \`${res.resolvedBase ?? 'working-tree'}\``,
        `- **Impacted modules (${res.impactedModules.length}):** ${res.impactedModules.map((m) => `\`${m}\``).join(', ') || '_none_'}`,
        `- **Impacted articles (${res.impactedArticles.length}):** ${res.impactedArticles.map((a) => `\`${a}\``).join(', ') || '_none_'}`,
        `- **Handbook content updated:** ${res.handbookUpdated ? 'yes' : 'no'}`,
        ...(res.syncCommand ? [`- **Sync command:** \`${res.syncCommand}\``] : []),
        '',
      ].join('\n');
      fs.appendFileSync(summaryPath, md);
    }
  }
}
