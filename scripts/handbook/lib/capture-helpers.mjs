import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  BEFORE_DIR,
  FIXTURES_PATH,
  IMG_DIR,
  requireApi,
  requireWeb,
} from './paths.mjs';

export const { chromium } = requireWeb('@playwright/test');
export const sharp = requireApi('sharp');

export const BASE_URL = process.env.HANDBOOK_BASE_URL || 'http://127.0.0.1:5174';
export const PASSWORD = process.env.HANDBOOK_PASSWORD || 'HandbookLab!2026#9';
export const DEFAULT_DIFF_THRESHOLD = Number(process.env.HANDBOOK_DIFF_THRESHOLD ?? '0.001');

/**
 * Freeze the browser clock to 20:30 Asia/Ho_Chi_Minh on today's UTC date so
 * header clocks remain deterministic across captures without skewing JWT dates.
 */
export async function freezeClock(page) {
  const todayUtc = new Date().toISOString().slice(0, 10);
  await page.clock.setFixedTime(new Date(`${todayUtc}T13:30:00.000Z`));
}

export async function loadFixtures() {
  const raw = await fs.readFile(FIXTURES_PATH, 'utf8');
  return JSON.parse(raw);
}

/**
 * Save a Playwright screenshot buffer as lossless WebP only if the rendered
 * pixels changed beyond `threshold` (or size changed, or `force` is set).
 * Stores replaced files in `BEFORE_DIR` for Before/After visual review.
 */
export async function saveWebpWithDiffGate(
  buffer,
  filename,
  { force = process.env.HANDBOOK_FORCE_WRITE === '1', threshold = DEFAULT_DIFF_THRESHOLD } = {},
) {
  const out = path.join(IMG_DIR, filename);
  const nextRaw = await sharp(buffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width, height } = nextRaw.info;

  const existed = fsSync.existsSync(out);
  let status = existed ? 'updated' : 'added';
  let diffRatio = 1;

  if (existed) {
    if (!force) {
      const oldRaw = await sharp(out).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      if (oldRaw.info.width === width && oldRaw.info.height === height) {
        let changedPixels = 0;
        const totalPixels = width * height;
        const a = oldRaw.data;
        const b = nextRaw.data;
        for (let i = 0; i < a.length; i += 4) {
          if (
            Math.abs(a[i] - b[i]) > 8 ||
            Math.abs(a[i + 1] - b[i + 1]) > 8 ||
            Math.abs(a[i + 2] - b[i + 2]) > 8 ||
            Math.abs(a[i + 3] - b[i + 3]) > 8
          ) {
            changedPixels++;
          }
        }
        diffRatio = totalPixels > 0 ? changedPixels / totalPixels : 0;
        if (diffRatio <= threshold) {
          return { filename, width, height, status: 'unchanged', diffRatio };
        }
      } else {
        status = 'resized';
      }
    }
    await fs.mkdir(BEFORE_DIR, { recursive: true });
    await fs.copyFile(out, path.join(BEFORE_DIR, filename));
  }

  await sharp(buffer).webp({ lossless: true, effort: 6 }).toFile(out);
  return { filename, width, height, status, diffRatio };
}

export async function setTheme(page, theme) {
  await page.evaluate((t) => {
    const raw = localStorage.getItem('fnb-ui-preferences');
    let parsed = {};
    try {
      if (raw) parsed = JSON.parse(raw);
    } catch {}
    const state = parsed.state ?? parsed;
    state.theme = t;
    state.hasExplicitTheme = true;
    if (parsed.state) parsed.state = state;
    else parsed = state;
    localStorage.setItem('fnb-ui-preferences', JSON.stringify(parsed));
    document.documentElement.classList.toggle('dark', t === 'dark');
  }, theme);
  await page.waitForTimeout(260);
}

export async function dismissToasts(page) {
  const btns = page.getByRole('button', { name: 'Đóng thông báo', exact: true });
  for (let i = 0; i < 6; i++) {
    if (await btns.first().isVisible({ timeout: 120 }).catch(() => false)) {
      await btns.first().click().catch(() => {});
      await page.waitForTimeout(60);
    } else {
      break;
    }
  }
}

export async function loginUi(page, username = 'superadmin') {
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'domcontentloaded' });
  await page.locator('#login-username').fill(username);
  await page.locator('#login-password').fill(PASSWORD);
  await page.locator('button[type="submit"]').click();
  const forceBtn = page.getByTestId('confirm-force-login-btn');
  const hasConflict = await forceBtn.waitFor({ state: 'visible', timeout: 2500 }).then(() => true).catch(() => false);
  if (hasConflict) {
    await forceBtn.click();
  }
  await page.waitForURL((u) => u.pathname !== '/login', { timeout: 15000 });
  await page.waitForTimeout(300);
}

export async function captureLoginConflict(browser, recorder, name, contextOptions) {
  const activeContext = await browser.newContext({ baseURL: BASE_URL });
  try {
    const active = await activeContext.newPage();
    const connected = active.waitForEvent('websocket', {
      predicate: (socket) => new URL(socket.url()).pathname === '/socket.io/',
      timeout: 15000,
    }).then((socket) => socket.waitForEvent('framereceived', {
      predicate: ({ payload }) => String(payload).startsWith('40/pos,'),
      timeout: 15000,
    }));
    await Promise.all([connected, loginUi(active, 'admin')]);

    const conflictContext = await browser.newContext({ baseURL: BASE_URL, ...contextOptions });
    try {
      const login = await conflictContext.newPage();
      await freezeClock(login);
      await login.goto('/login', { waitUntil: 'networkidle' });
      await login.locator('#login-username').fill('admin');
      await login.locator('#login-password').fill(PASSWORD);
      await login.locator('button[type="submit"]').click();
      await login.getByTestId('login-session-conflict-dialog').waitFor({ state: 'visible' });
      await recorder.shotFullPair(login, name);
    } finally {
      await conflictContext.close();
    }
  } finally {
    await activeContext.close();
  }
}

export async function apiRequest(browser, username = 'superadmin') {
  const ctx = await browser.newContext({
    baseURL: BASE_URL,
    extraHTTPHeaders: { Origin: BASE_URL },
  });
  const loginRes = await ctx.request.post('/api/v1/auth/login', {
    data: { username, password: PASSWORD, force: true },
  });
  const data = await loginRes.json();
  if (!loginRes.ok()) throw new Error(`API login ${username} failed: ${JSON.stringify(data)}`);
  return {
    ctx,
    headers: { Authorization: `Bearer ${data.accessToken}`, Origin: BASE_URL },
  };
}

export function createRecorder(surfaceLabel, gateOpts = {}) {
  const items = [];

  async function shotFullPair(page, name, options = {}) {
    const { mask = [], beforeDark = null, dismiss = true } = options;
    if (dismiss) await dismissToasts(page);
    await setTheme(page, 'light');
    if (dismiss) await dismissToasts(page);
    const lBuf = await page.screenshot({
      fullPage: false,
      animations: 'disabled',
      mask,
      maskColor: '#e2e8f0',
    });
    const l = await saveWebpWithDiffGate(lBuf, `${name}.webp`, gateOpts);

    await setTheme(page, 'dark');
    if (beforeDark) await beforeDark();
    if (dismiss) await dismissToasts(page);
    const dBuf = await page.screenshot({
      fullPage: false,
      animations: 'disabled',
      mask,
      maskColor: '#1e293b',
    });
    const d = await saveWebpWithDiffGate(dBuf, `${name}-dark.webp`, gateOpts);
    await setTheme(page, 'light');

    if (l.width !== d.width || l.height !== d.height) {
      throw new Error(`L/D mismatch on ${name}: ${l.width}x${l.height} vs ${d.width}x${d.height}`);
    }
    const record = {
      surface: surfaceLabel,
      name,
      width: l.width,
      height: l.height,
      light: l,
      dark: d,
    };
    items.push(record);
    console.log(
      `[${surfaceLabel}] ${name}: ${l.width}x${l.height} (L:${l.status} ${(l.diffRatio * 100).toFixed(3)}%, D:${d.status} ${(d.diffRatio * 100).toFixed(3)}%)`,
    );
    return l;
  }

  async function shotLocatorPair(page, name, getLocator, options = {}) {
    const { mask = [], dismiss = true } = options;
    if (dismiss) await dismissToasts(page);
    await setTheme(page, 'light');
    if (dismiss) await dismissToasts(page);
    const locLight = getLocator();
    await locLight.waitFor({ state: 'visible', timeout: 10000 });
    const lBuf = await locLight.screenshot({
      animations: 'disabled',
      mask,
      maskColor: '#e2e8f0',
    });
    const l = await saveWebpWithDiffGate(lBuf, `${name}.webp`, gateOpts);

    await setTheme(page, 'dark');
    if (dismiss) await dismissToasts(page);
    const locDark = getLocator();
    const dBuf = await locDark.screenshot({
      animations: 'disabled',
      mask,
      maskColor: '#1e293b',
    });
    const d = await saveWebpWithDiffGate(dBuf, `${name}-dark.webp`, gateOpts);
    await setTheme(page, 'light');

    if (l.width !== d.width || l.height !== d.height) {
      throw new Error(`L/D locator mismatch on ${name}: ${l.width}x${l.height} vs ${d.width}x${d.height}`);
    }
    const record = {
      surface: surfaceLabel,
      name,
      width: l.width,
      height: l.height,
      light: l,
      dark: d,
    };
    items.push(record);
    console.log(
      `[${surfaceLabel}] ${name} (locator): ${l.width}x${l.height} (L:${l.status} ${(l.diffRatio * 100).toFixed(3)}%, D:${d.status} ${(d.diffRatio * 100).toFixed(3)}%)`,
    );
    return l;
  }

  async function shotPrintSlipPair(page, name) {
    const slip = page.getByTestId('provisional-vietqr-slip');
    await slip.waitFor({ state: 'attached', timeout: 10000 });
    const mask = [
      slip.locator('[data-testid^="provisional-vietqr-"]'),
      slip.locator('svg, canvas, img, [data-print-align="center"][data-print-scale="0.85"]'),
      slip.getByText(/^Thu ngân:/),
      slip.getByText(/^Nội dung CK:/),
    ];

    let lBuf;
    await page.emulateMedia({ media: 'print' });
    try {
      lBuf = await slip.screenshot({
        animations: 'disabled',
        mask,
        maskColor: '#e2e8f0',
      });
    } finally {
      await page.emulateMedia({ media: 'screen' });
    }

    const { data, info } = await sharp(lBuf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const darkData = Buffer.allocUnsafe(data.length);
    for (let i = 0; i < data.length; i += 4) {
      const t = (0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]) / 255;
      darkData[i] = Math.round(245 + (39 - 245) * t);
      darkData[i + 1] = Math.round(240 + (34 - 240) * t);
      darkData[i + 2] = Math.round(234 + (30 - 234) * t);
      darkData[i + 3] = data[i + 3];
    }
    const dBuf = await sharp(darkData, {
      raw: { width: info.width, height: info.height, channels: 4 },
    })
      .png()
      .toBuffer();

    const slipGateOpts = {
      ...gateOpts,
      threshold: Math.max(gateOpts.threshold ?? DEFAULT_DIFF_THRESHOLD, 0.003),
    };
    const l = await saveWebpWithDiffGate(lBuf, `${name}.webp`, slipGateOpts);
    const d = await saveWebpWithDiffGate(dBuf, `${name}-dark.webp`, slipGateOpts);

    if (l.width !== d.width || l.height !== d.height) {
      throw new Error(`L/D slip mismatch on ${name}: ${l.width}x${l.height} vs ${d.width}x${d.height}`);
    }
    const record = {
      surface: surfaceLabel,
      name,
      width: l.width,
      height: l.height,
      light: l,
      dark: d,
    };
    items.push(record);
    console.log(
      `[${surfaceLabel}] ${name} (slip): ${l.width}x${l.height} (L:${l.status} ${(l.diffRatio * 100).toFixed(3)}%, D:${d.status} ${(d.diffRatio * 100).toFixed(3)}%)`,
    );
    return l;
  }

  return { items, shotFullPair, shotLocatorPair, shotPrintSlipPair };
}

export async function scrollDialogBody(page, ratio = 0.6) {
  await page.evaluate((r) => {
    const scrollers = [
      ...document.querySelectorAll('[role="dialog"] .overflow-y-auto, [role="dialog"] [data-radix-scroll-area-viewport], [role="dialog"]'),
    ];
    for (const el of scrollers) {
      if (el.scrollHeight > el.clientHeight + 20) {
        el.scrollTop = Math.round((el.scrollHeight - el.clientHeight) * r);
        break;
      }
    }
  }, ratio);
  await page.waitForTimeout(180);
}

/**
 * Copy updated/added primary images (light + dark) onto their RBAC-isolated alias targets.
 */
export async function syncRbacAliases(manifest, changedPrimaryNames) {
  const updates = [];
  for (const [dst, src] of manifest.rbacAliases) {
    const srcStem = src.replace(/\.webp$/, '');
    if (!changedPrimaryNames.has(srcStem)) continue;
    for (const suffix of ['', '-dark']) {
      const dstFile = dst.replace(/\.webp$/, `${suffix}.webp`);
      const srcFile = src.replace(/\.webp$/, `${suffix}.webp`);
      const dstPath = path.join(IMG_DIR, dstFile);
      const srcPath = path.join(IMG_DIR, srcFile);
      if (!fsSync.existsSync(srcPath)) continue;
      const existed = fsSync.existsSync(dstPath);
      if (existed) {
        await fs.mkdir(BEFORE_DIR, { recursive: true });
        await fs.copyFile(dstPath, path.join(BEFORE_DIR, dstFile));
      }
      await fs.copyFile(srcPath, dstPath);
      const meta = await sharp(dstPath).metadata();
      updates.push({
        filename: dstFile,
        source: srcFile,
        status: existed ? 'updated' : 'added',
        width: meta.width,
        height: meta.height,
        diffRatio: 1,
      });
      console.log(`[alias] ${srcFile} -> ${dstFile}`);
    }
  }
  return updates;
}
