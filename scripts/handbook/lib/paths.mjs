import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const REPO_ROOT = path.resolve(__dirname, '../../..');
export const SCRIPTS_HANDBOOK_DIR = path.join(REPO_ROOT, 'scripts/handbook');
export const MANIFEST_PATH = path.join(SCRIPTS_HANDBOOK_DIR, 'manifest.json');
export const CONTENT_DIR = path.join(REPO_ROOT, 'apps/api-server/src/modules/handbook/content');
export const IMG_DIR = path.join(CONTENT_DIR, 'images');
export const ROUTER_PATH = path.join(REPO_ROOT, 'apps/web-app/src/router.tsx');
export const WEB_FEATURES_DIR = path.join(REPO_ROOT, 'apps/web-app/src/features');
export const RBAC_SCHEMA_PATH = path.join(REPO_ROOT, 'packages/shared/src/schemas/rbac.schema.ts');

export const OUT_DIR = path.join(REPO_ROOT, 'handbook-sync-out');
export const BEFORE_DIR = path.join(OUT_DIR, 'before');
export const FIXTURES_PATH = path.join(OUT_DIR, 'fixtures.json');
export const DIFF_REPORT_PATH = path.join(OUT_DIR, 'diff-report.json');
export const GALLERY_PATH = path.join(OUT_DIR, 'gallery.html');

export const requireApi = createRequire(path.join(REPO_ROOT, 'apps/api-server/package.json'));
export const requireWeb = createRequire(path.join(REPO_ROOT, 'apps/web-app/package.json'));

export function loadManifest() {
  return JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
}

export function loadCatalogArticles() {
  const pos = JSON.parse(fs.readFileSync(path.join(CONTENT_DIR, 'pos.json'), 'utf8'));
  const office = JSON.parse(fs.readFileSync(path.join(CONTENT_DIR, 'office.json'), 'utf8'));
  return { pos, office, all: [...pos, ...office] };
}

/**
 * Extract registered route patterns from apps/web-app/src/router.tsx, including
 * nested /pos/touch/* child routes and dynamic params like /q/:token.
 */
export function loadRouterPaths(routerFile = ROUTER_PATH) {
  const src = fs.readFileSync(routerFile, 'utf8');
  const routes = new Set();

  // Locate the `path: 'pos/touch'` block's `children: [ ... ]` to prefix child paths.
  const touchIdx = src.indexOf("path: 'pos/touch'");
  let touchChildrenStart = -1;
  let touchChildrenEnd = -1;
  if (touchIdx !== -1) {
    const chIdx = src.indexOf('children:', touchIdx);
    const bracketStart = src.indexOf('[', chIdx);
    if (bracketStart !== -1) {
      let depth = 0;
      for (let i = bracketStart; i < src.length; i++) {
        if (src[i] === '[') depth++;
        else if (src[i] === ']') {
          depth--;
          if (depth === 0) {
            touchChildrenStart = bracketStart;
            touchChildrenEnd = i;
            break;
          }
        }
      }
    }
  }

  for (const m of src.matchAll(/\bpath:\s*(['"`])([^'"`]+)\1/g)) {
    const idx = m.index ?? 0;
    let raw = m[2];
    if (raw === '${HANDBOOK_PATH.slice(1)}/:articleId?') {
      routes.add('/handbook');
      routes.add('/handbook/:articleId');
      continue;
    }
    if (raw === '*' || raw === '/q/*' || raw === '/qr/*') continue;

    if (touchChildrenStart !== -1 && idx > touchChildrenStart && idx < touchChildrenEnd) {
      const normalizedChild = raw.startsWith('/') ? raw.slice(1) : raw;
      routes.add(`/pos/touch/${normalizedChild}`);
    } else {
      routes.add(raw.startsWith('/') ? raw : `/${raw}`);
    }
  }
  return [...routes].sort();
}

export const IN_APP_ROUTE_REGEX =
  /(?<![a-zA-Z0-9._:])\/(?:pos|dashboard|menu|discounts|invoices|inventory|cashflow|payment-qr|employees|schedules|payroll|master-data|rbac|settings|profile|system-errors|handbook|login|q|qr)(?:\/[a-z0-9:_-]+)*/g;

export function extractRoutesFromArticles(articles) {
  const found = new Set();
  for (const article of articles) {
    const text = JSON.stringify(article);
    for (const m of text.matchAll(IN_APP_ROUTE_REGEX)) {
      found.add(m[0]);
    }
  }
  return [...found].sort();
}

export function matchRegisteredRoute(route, registeredPatterns) {
  const cleanRoute = route.replace(/\/+$/, '') || '/';
  const routeParts = cleanRoute.split('/');
  for (const pattern of registeredPatterns) {
    const patParts = pattern.split('/');
    if (patParts.length !== routeParts.length) continue;
    let ok = true;
    for (let i = 0; i < patParts.length; i++) {
      if (patParts[i].startsWith(':')) continue;
      if (patParts[i] !== routeParts[i]) {
        ok = false;
        break;
      }
    }
    if (ok) return true;
  }
  return false;
}

export function globToRegExp(pattern) {
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '__DOUBLE_STAR__')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '.')
    .replace(/__DOUBLE_STAR__/g, '.*');
  return new RegExp(`^${escaped}$`);
}

export function loadWebFeatureNames(featuresDir = WEB_FEATURES_DIR) {
  return fs
    .readdirSync(featuresDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

export function loadRbacPermissionNames() {
  try {
    const shared = requireApi('@fnb/shared');
    if (shared?.defaultUserPermissions) {
      return Object.entries(shared.defaultUserPermissions)
        .flatMap(([mod, actions]) => Object.keys(actions).map((act) => `${mod}.${act}`))
        .sort();
    }
  } catch {
    // Fallback to parsing packages/shared/src/schemas/rbac.schema.ts directly
  }
  const src = fs.readFileSync(RBAC_SCHEMA_PATH, 'utf8');
  const start = src.indexOf('export const defaultUserPermissions');
  if (start === -1) {
    throw new Error(`Could not locate defaultUserPermissions in ${RBAC_SCHEMA_PATH}`);
  }
  const blockStart = src.indexOf('{', start);
  const blockEnd = src.indexOf('};', blockStart);
  const block = src.slice(blockStart + 1, blockEnd);
  const perms = [];
  for (const m of block.matchAll(/([a-zA-Z0-9_]+)\s*:\s*\{([^}]+)\}/g)) {
    const mod = m[1];
    for (const a of m[2].matchAll(/([a-zA-Z0-9_]+)\s*:/g)) {
      perms.push(`${mod}.${a[1]}`);
    }
  }
  return perms.sort();
}
