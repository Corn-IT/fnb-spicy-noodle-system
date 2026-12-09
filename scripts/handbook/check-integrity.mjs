import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  IMG_DIR,
  extractRoutesFromArticles,
  loadCatalogArticles,
  loadManifest,
  loadRouterPaths,
  matchRegisteredRoute,
  requireApi,
} from './lib/paths.mjs';

const sharp = requireApi('sharp');
const SURFACES = ['desktop-wide', 'desktop-narrow', 'touch'];

function resolveSectionForSurface(section, article, surface) {
  const effectiveSurface = section.fixedSurface ?? article.fixedSurface ?? surface;
  const variant = section.variants?.[effectiveSurface];
  const baseImages = section.images ?? [];
  const images = variant?.images?.length ? variant.images : baseImages;
  return {
    resolvedSurface: effectiveSurface,
    availabilityNote: variant?.availabilityNote,
    images,
  };
}

function hasKeyRecursive(node, targetKey) {
  if (Array.isArray(node)) return node.some((item) => hasKeyRecursive(item, targetKey));
  if (node && typeof node === 'object') {
    if (Object.hasOwn(node, targetKey)) return true;
    return Object.values(node).some((val) => hasKeyRecursive(val, targetKey));
  }
  return false;
}

export async function runIntegrityCheck() {
  const manifest = loadManifest();
  const { pos, office, all: articles } = loadCatalogArticles();
  const registeredRoutes = loadRouterPaths();
  const errors = [];

  // 1. Expected article & section counts
  const sectionCount = articles.reduce((sum, a) => sum + a.sections.length, 0);
  if (articles.length !== manifest.expectedCounts.articles) {
    errors.push(`Article count ${articles.length} != manifest expectedCounts.articles ${manifest.expectedCounts.articles}`);
  }
  if (sectionCount !== manifest.expectedCounts.sections) {
    errors.push(`Section count ${sectionCount} != manifest expectedCounts.sections ${manifest.expectedCounts.sections}`);
  }

  // 2. Module coverage across all catalog articles (bidirectional)
  const articleIds = new Set(articles.map((a) => a.id));
  const coveredArticles = new Set();
  for (const [modName, mod] of Object.entries(manifest.modules)) {
    for (const id of mod.articles) {
      coveredArticles.add(id);
      if (!articleIds.has(id)) {
        errors.push(`manifest.modules.${modName} references unknown article "${id}"`);
      }
    }
  }
  for (const id of articleIds) {
    if (!coveredArticles.has(id)) {
      errors.push(`Catalog article "${id}" is not mapped in manifest.modules`);
    }
  }

  // 3. RBAC aliases existence on disk (light + dark)
  for (const [dst, src] of manifest.rbacAliases) {
    for (const suffix of ['', '-dark']) {
      const dstFile = dst.replace(/\.webp$/, `${suffix}.webp`);
      const srcFile = src.replace(/\.webp$/, `${suffix}.webp`);
      if (!fs.existsSync(path.join(IMG_DIR, dstFile))) {
        errors.push(`RBAC alias target missing on disk: ${dstFile}`);
      }
      if (!fs.existsSync(path.join(IMG_DIR, srcFile))) {
        errors.push(`RBAC alias source missing on disk: ${srcFile}`);
      }
    }
  }

  // 4. Zero legacy supportedSurface fields
  if (hasKeyRecursive(pos, 'supportedSurface') || hasKeyRecursive(office, 'supportedSurface')) {
    errors.push('Legacy supportedSurface key found in pos.json or office.json');
  }

  // 5. Referenced image presence, orphan count, L/D pixel parity, aspect ratio, & surface dimension rules
  const dimCache = new Map();
  async function getDim(file) {
    if (!dimCache.has(file)) {
      const fullPath = path.join(IMG_DIR, file);
      if (!fs.existsSync(fullPath)) {
        dimCache.set(file, null);
      } else {
        const meta = await sharp(fullPath).metadata();
        dimCache.set(file, { width: meta.width, height: meta.height });
      }
    }
    return dimCache.get(file);
  }

  const referenced = new Set();
  for (const article of articles) {
    for (const section of article.sections) {
      for (const im of section.images ?? []) {
        referenced.add(im.file);
        if (im.darkFile) referenced.add(im.darkFile);
      }
      for (const surface of SURFACES) {
        for (const im of section.variants?.[surface]?.images ?? []) {
          referenced.add(im.file);
          if (im.darkFile) referenced.add(im.darkFile);
        }
        const resolved = resolveSectionForSurface(section, article, surface);
        if (!resolved.images.length) {
          errors.push(`${article.id}#${section.title} [${surface}] has 0 images`);
          continue;
        }
        if (resolved.availabilityNote && !resolved.images.some((im) => Boolean(im.sourceSurface))) {
          errors.push(`${article.id}#${section.title} [${surface}] has availabilityNote without sourceSurface tag`);
        }
        for (const im of resolved.images) {
          const lDims = await getDim(im.file);
          const dDims = im.darkFile ? await getDim(im.darkFile) : null;
          if (!lDims) {
            errors.push(`Missing light image on disk: ${im.file} (${article.id}#${section.title})`);
            continue;
          }
          if (!dDims) {
            errors.push(`Missing dark image on disk: ${im.darkFile ?? '(none)'} (${article.id}#${section.title})`);
            continue;
          }
          if (lDims.width !== dDims.width || lDims.height !== dDims.height) {
            errors.push(`L/D pixel mismatch on ${im.file}: ${lDims.width}x${lDims.height} vs ${dDims.width}x${dDims.height}`);
          }
          const ratio = lDims.width / lDims.height;
          if (ratio > 4.2) {
            errors.push(`Strip aspect > 4.2 on ${im.file} (${lDims.width}x${lDims.height})`);
          }
          if (lDims.height < 120) {
            errors.push(`Height < 120 on ${im.file} (${lDims.width}x${lDims.height})`);
          }
          if (resolved.resolvedSurface === 'desktop-narrow' && !resolved.availabilityNote && lDims.width > 460) {
            errors.push(`${article.id}#${section.title} [desktop-narrow] wide image ${im.file} (${lDims.width}x${lDims.height})`);
          }
          if (resolved.resolvedSurface === 'touch' && !resolved.availabilityNote && !im.sourceSurface) {
            if (lDims.width > 1040) {
              errors.push(`${article.id}#${section.title} [touch] oversized image ${im.file} (${lDims.width}x${lDims.height})`);
            } else if (lDims.width >= 820) {
              const isGenuineTouch =
                im.file.startsWith('guide-pos-touch-') ||
                im.file.startsWith('guide-t-') ||
                im.file.startsWith('guide-pos-provisional-touch-') ||
                im.file.startsWith('guide-pos-checkout-touch-');
              if (!isGenuineTouch) {
                errors.push(`${article.id}#${section.title} [touch] unmapped desktop image ${im.file}`);
              }
            }
          }
        }
      }
    }
  }

  const diskFiles = fs.readdirSync(IMG_DIR).filter((name) => !name.startsWith('.'));
  const nonWebp = diskFiles.filter((f) => !f.endsWith('.webp'));
  if (nonWebp.length > 0) {
    errors.push(`Non-WebP files found in content/images: ${nonWebp.join(', ')}`);
  }
  const orphans = diskFiles.filter((f) => !referenced.has(f));
  if (orphans.length > 0) {
    errors.push(`${orphans.length} orphan file(s) in content/images: ${orphans.slice(0, 10).join(', ')}`);
  }
  if (referenced.size !== manifest.expectedCounts.imageFiles) {
    errors.push(`Referenced image count ${referenced.size} != manifest expectedCounts.imageFiles ${manifest.expectedCounts.imageFiles}`);
  }

  // 6. Route Integrity Cross-Check against router.tsx
  const contentRoutes = extractRoutesFromArticles(articles);
  const routeMismatches = contentRoutes.filter((r) => !matchRegisteredRoute(r, registeredRoutes));
  for (const r of routeMismatches) {
    errors.push(`Route referenced in handbook content not registered in router.tsx: ${r}`);
  }

  return {
    ok: errors.length === 0,
    articles: articles.length,
    sections: sectionCount,
    imageFiles: referenced.size,
    routesChecked: contentRoutes.length,
    routeMismatches: routeMismatches.length,
    errors,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await runIntegrityCheck();
  if (!result.ok) {
    console.error(`Handbook integrity check FAILED (${result.errors.length} issue(s)):`);
    for (const err of result.errors) console.error(`  - ${err}`);
    process.exit(1);
  }
  console.log(
    `Handbook integrity OK: ${result.articles} articles, ${result.sections} sections, ${result.imageFiles} images, ${result.routesChecked} routes checked (${result.routeMismatches} mismatches), 0 anomalies.`,
  );
}
