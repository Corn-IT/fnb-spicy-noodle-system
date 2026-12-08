import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { runIntegrityCheck } from './check-integrity.mjs';
import {
  BEFORE_DIR,
  DIFF_REPORT_PATH,
  GALLERY_PATH,
  IMG_DIR,
  OUT_DIR,
  loadCatalogArticles,
  requireApi,
} from './lib/paths.mjs';

const sharp = requireApi('sharp');

function escapeHtml(s) {
  return String(s ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function toRelHref(absPath) {
  return path.relative(OUT_DIR, absPath).split(path.sep).join('/');
}

function resolveSection(section, surface, artFixedSurface) {
  const effectiveSurface = section.fixedSurface ?? artFixedSurface ?? surface;
  const variant = section.variants?.[effectiveSurface];
  const baseImages = section.images ?? [];
  const images = variant?.images?.length ? variant.images : baseImages;
  return {
    resolvedSurface: effectiveSurface,
    availabilityNote: variant?.availabilityNote,
    images,
  };
}

function renderDiffSection() {
  if (!fs.existsSync(DIFF_REPORT_PATH)) {
    return '';
  }
  const report = JSON.parse(fs.readFileSync(DIFF_REPORT_PATH, 'utf8'));
  const changed = [];
  for (const rec of report.captures ?? []) {
    for (const variant of ['light', 'dark']) {
      const info = rec[variant];
      if (!info || info.status === 'unchanged') continue;
      changed.push({
        surface: rec.surface,
        filename: info.filename,
        status: info.status,
        diffRatio: info.diffRatio,
        width: info.width,
        height: info.height,
        isAlias: false,
      });
    }
  }
  for (const al of report.aliasUpdates ?? []) {
    changed.push({
      surface: 'alias',
      filename: al.filename,
      status: al.status,
      diffRatio: al.diffRatio ?? 1,
      width: al.width,
      height: al.height,
      isAlias: true,
      source: al.source,
    });
  }

  const summary = report.summary ?? {};
  const modulesLabel = (report.modules ?? []).join(', ') || 'none';

  if (changed.length === 0) {
    return `
      <div class="diff-section">
        <div class="diff-header">
          <div>
            <strong>Last Sync Diff Report</strong>
            <span class="tag src">modules: ${escapeHtml(modulesLabel)}</span>
            <span class="tag ok">0 files modified (${summary.unchanged ?? 0} unchanged)</span>
          </div>
          <span class="dims">${escapeHtml(report.generatedAt ?? '')}</span>
        </div>
      </div>`;
  }

  const cards = changed
    .map((item) => {
      const afterAbs = path.join(IMG_DIR, item.filename);
      const beforeAbs = path.join(BEFORE_DIR, item.filename);
      const afterHref = escapeHtml(toRelHref(afterAbs));
      const hasBefore = fs.existsSync(beforeAbs);
      const beforeHref = hasBefore ? escapeHtml(toRelHref(beforeAbs)) : null;
      const pct = ((item.diffRatio ?? 0) * 100).toFixed(3);
      return `
        <div class="diff-pair">
          <div class="diff-meta">
            <code>${escapeHtml(item.filename)}</code>
            <div>
              <span class="tag">${escapeHtml(item.surface)}</span>
              <span class="tag ${item.status === 'added' ? 'ok' : 'warn'}">${escapeHtml(item.status.toUpperCase())} (${pct}%)</span>
              <span class="dims">${item.width ?? '?'}×${item.height ?? '?'}</span>
              ${item.isAlias ? `<span class="tag src">alias of ${escapeHtml(item.source)}</span>` : ''}
            </div>
          </div>
          <div class="diff-grid">
            <div class="diff-pane">
              <div class="col-head">Before</div>
              ${
                beforeHref
                  ? `<img src="${beforeHref}" loading="lazy" onclick="openZoom(this.src, 'BEFORE: ${escapeHtml(item.filename)}')" />`
                  : `<div class="empty-pane">(new file)</div>`
              }
            </div>
            <div class="diff-pane">
              <div class="col-head">After</div>
              <img src="${afterHref}" loading="lazy" onclick="openZoom(this.src, 'AFTER: ${escapeHtml(item.filename)}')" />
            </div>
          </div>
        </div>`;
    })
    .join('\n');

  return `
    <div class="diff-section">
      <div class="diff-header">
        <div>
          <strong>Last Sync Diff Report (Before vs After)</strong>
          <span class="tag src">modules: ${escapeHtml(modulesLabel)}</span>
          <span class="tag warn">${changed.length} changed files</span>
          <span class="tag">${summary.unchanged ?? 0} unchanged</span>
        </div>
        <span class="dims">${escapeHtml(report.generatedAt ?? '')}</span>
      </div>
      <div class="diff-list">${cards}</div>
    </div>`;
}

export async function generateGallery() {
  const { all: articles } = loadCatalogArticles();
  const integrity = await runIntegrityCheck();
  const anomalies = integrity.errors;

  const metaCache = new Map();
  async function getDim(file) {
    if (!metaCache.has(file)) {
      const m = await sharp(path.join(IMG_DIR, file)).metadata();
      metaCache.set(file, { width: m.width, height: m.height });
    }
    return metaCache.get(file);
  }

  let sectionCount = 0;
  let placementCount = 0;
  const rowsHtml = [];

  for (const [aIdx, art] of articles.entries()) {
    const badgeArt = art.fixedSurface ? `<span class="tag fixed">fixedSurface: ${escapeHtml(art.fixedSurface)}</span>` : '';
    rowsHtml.push(`
      <div class="article-block" id="art-${escapeHtml(art.id)}">
        <div class="article-header">
          <div>
            <span class="idx">#${aIdx + 1}</span>
            <strong>${escapeHtml(art.title)}</strong>
            <code>${escapeHtml(art.id)}</code>
            <span class="tag">${escapeHtml(art.kind)}</span>
            ${badgeArt}
          </div>
          <span class="meta">${art.sections.length} mục</span>
        </div>
    `);

    for (const [sIdx, sec] of art.sections.entries()) {
      sectionCount++;
      rowsHtml.push(
        `<div class="section-row"><div class="sec-title">${sIdx + 1}. ${escapeHtml(sec.title)} ${
          sec.fixedSurface ? `<span class="tag fixed">fixed: ${escapeHtml(sec.fixedSurface)}</span>` : ''
        }</div><div class="grid3">`,
      );

      for (const sf of ['desktop-wide', 'desktop-narrow', 'touch']) {
        const res = resolveSection(sec, sf, art.fixedSurface);
        rowsHtml.push(
          `<div class="col"><div class="col-head">${sf} ${
            res.resolvedSurface !== sf ? `→ <strong>${escapeHtml(res.resolvedSurface)}</strong>` : ''
          }</div>`,
        );
        if (res.availabilityNote) {
          rowsHtml.push(`<div class="note">${escapeHtml(res.availabilityNote)}</div>`);
        }
        for (const im of res.images) {
          placementCount++;
          const d = await getDim(im.file);
          const dd = await getDim(im.darkFile);
          const ldMismatch = d.width !== dd.width || d.height !== dd.height;
          const srcUrl = escapeHtml(toRelHref(path.join(IMG_DIR, im.file)));
          const darkUrl = escapeHtml(toRelHref(path.join(IMG_DIR, im.darkFile)));
          rowsHtml.push(`
            <figure class="card ${ldMismatch ? 'err' : ''}">
              <img src="${srcUrl}" data-light="${srcUrl}" data-dark="${darkUrl}" loading="lazy" onclick="openZoom(this.src, '${escapeHtml(im.file)}')" />
              <figcaption>
                <div><code>${escapeHtml(im.file)}</code></div>
                <div class="dims">${d.width}×${d.height} ${
            im.sourceSurface ? `<span class="tag src">src: ${escapeHtml(im.sourceSurface)}</span>` : ''
          } ${ldMismatch ? '<span class="tag errtag">L/D ERR</span>' : ''}</div>
              </figcaption>
            </figure>
          `);
        }
        rowsHtml.push(`</div>`);
      }
      rowsHtml.push(`</div></div>`);
    }
    rowsHtml.push(`</div>`);
  }

  const allImgs = fs.readdirSync(IMG_DIR).filter((f) => f.endsWith('.webp') && !f.endsWith('-dark.webp'));
  const sizeCounts = new Map();
  for (const f of allImgs) {
    const d = await getDim(f);
    const k = `${d.width}×${d.height}`;
    sizeCounts.set(k, (sizeCounts.get(k) || 0) + 1);
  }
  const sizeSummary = [...sizeCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => `<span class="tag">${k}: ${v} pairs</span>`)
    .join(' ');

  const diffHtml = renderDiffSection();

  const html = `<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8" />
<title>Handbook Visual Sync Gallery (${articles.length} bài / ${sectionCount} mục)</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; margin: 0; padding: 20px; background: #0f172a; color: #e2e8f0; }
  .topbar { position: sticky; top: 0; z-index: 20; background: #1e293b; border: 1px solid #334155; padding: 14px 18px; border-radius: 12px; margin-bottom: 18px; display: flex; flex-wrap: wrap; gap: 12px; align-items: center; justify-content: space-between; }
  .tag { display: inline-block; padding: 2px 8px; border-radius: 99px; font-size: 11px; background: #334155; color: #cbd5e1; margin-right: 4px; }
  .tag.fixed { background: #9a3412; color: #ffedd5; font-weight: 700; }
  .tag.src { background: #1d4ed8; color: #dbeafe; }
  .tag.ok { background: #065f46; color: #d1fae5; font-weight: 700; }
  .tag.warn { background: #b45309; color: #fef3c7; font-weight: 700; }
  .errtag { background: #dc2626; color: #fff; font-weight: 700; }
  button.btn { background: #ea580c; color: #fff; border: 0; border-radius: 8px; padding: 8px 14px; font-weight: 700; cursor: pointer; }
  .diff-section { background: #111827; border: 1px solid #475569; border-radius: 12px; padding: 16px; margin-bottom: 18px; }
  .diff-header { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; }
  .diff-list { display: grid; grid-template-columns: repeat(auto-fit, minmax(480px, 1fr)); gap: 14px; margin-top: 14px; }
  .diff-pair { background: #0b1220; border: 1px solid #334155; border-radius: 10px; padding: 10px; }
  .diff-meta { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 6px; margin-bottom: 8px; }
  .diff-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
  .diff-pane { background: #0f172a; border: 1px solid #1e293b; border-radius: 8px; padding: 8px; }
  .diff-pane img { width: 100%; max-height: 220px; object-fit: contain; display: block; cursor: zoom-in; background: #020617; }
  .empty-pane { height: 140px; display: flex; align-items: center; justify-content: center; color: #64748b; font-size: 12px; }
  .toc { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 18px; }
  .toc a { color: #93c5fd; text-decoration: none; background: #1e293b; padding: 4px 10px; border-radius: 8px; font-size: 12px; border: 1px solid #334155; }
  .article-block { background: #111827; border: 1px solid #334155; border-radius: 12px; padding: 16px; margin-bottom: 20px; }
  .article-header { display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid #1f2937; padding-bottom: 10px; margin-bottom: 14px; }
  .idx { color: #fb923c; font-weight: 800; margin-right: 6px; }
  .section-row { margin-bottom: 18px; padding-bottom: 14px; border-bottom: 1px dashed #334155; }
  .sec-title { font-weight: 700; font-size: 14px; margin-bottom: 8px; color: #f8fafc; }
  .grid3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
  .col { background: #0b1220; border: 1px solid #1e293b; border-radius: 10px; padding: 10px; }
  .col-head { font-size: 11px; font-weight: 700; text-transform: uppercase; color: #94a3b8; margin-bottom: 6px; }
  .note { background: #451a03; border: 1px solid #92400e; color: #fde68a; font-size: 11px; padding: 6px 8px; border-radius: 6px; margin-bottom: 8px; }
  figure.card { margin: 0 0 10px 0; background: #0f172a; border: 1px solid #334155; border-radius: 8px; overflow: hidden; }
  figure.card.err { border-color: #ef4444; }
  figure.card img { width: 100%; max-height: 240px; object-fit: contain; display: block; background: #020617; cursor: zoom-in; }
  figure.card figcaption { padding: 6px 8px; font-size: 11px; color: #cbd5e1; }
  .dims { color: #94a3b8; margin-top: 2px; font-size: 11px; }
  #zoomModal { display: none; position: fixed; inset: 0; background: rgba(0,0,0,.9); z-index: 50; align-items: center; justify-content: center; flex-direction: column; padding: 20px; }
  #zoomModal.open { display: flex; }
  #zoomModal img { max-width: 95vw; max-height: 88vh; border-radius: 8px; border: 1px solid #475569; }
</style>
</head>
<body>
<div class="topbar">
  <div>
    <strong>Handbook Visual Audit Gallery</strong> — ${articles.length} bài / ${sectionCount} mục / ${placementCount} lượt ảnh / ${allImgs.length} cặp Light+Dark
    <div style="margin-top:6px;">${sizeSummary}</div>
    <div style="margin-top:6px;">Integrity anomalies: <strong style="color:${anomalies.length ? '#f87171' : '#34d399'}">${anomalies.length}</strong> ${
    anomalies.length ? escapeHtml(anomalies.slice(0, 5).join(' | ')) : '(0 lỗi manifest / route / L-D mismatch)'
  }</div>
  </div>
  <button class="btn" onclick="toggleThemeMode()">Đổi Light / Dark (<span id="curTheme">LIGHT</span>)</button>
</div>
${diffHtml}
<div class="toc">
  ${articles.map((a, i) => `<a href="#art-${escapeHtml(a.id)}">#${i + 1} ${escapeHtml(a.title)}</a>`).join('')}
</div>
${rowsHtml.join('\n')}
<div id="zoomModal" onclick="this.classList.remove('open')">
  <img id="zoomImg" src="" />
  <div id="zoomCap" style="margin-top:8px;font-size:13px;color:#e2e8f0;"></div>
</div>
<script>
  let dark = false;
  function toggleThemeMode() {
    dark = !dark;
    document.getElementById('curTheme').textContent = dark ? 'DARK' : 'LIGHT';
    document.querySelectorAll('figure.card img').forEach((img) => {
      img.src = dark ? img.dataset.dark : img.dataset.light;
    });
  }
  function openZoom(src, label) {
    document.getElementById('zoomImg').src = src;
    document.getElementById('zoomCap').textContent = label;
    document.getElementById('zoomModal').classList.add('open');
  }
</script>
</body>
</html>`;

  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(GALLERY_PATH, html);
  console.log(
    `Generated ${GALLERY_PATH}: ${articles.length} articles, ${sectionCount} sections, ${allImgs.length} pairs, anomalies=${anomalies.length}`,
  );
  return { galleryPath: GALLERY_PATH, articles: articles.length, sections: sectionCount, pairs: allImgs.length, anomalies };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  generateGallery().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
