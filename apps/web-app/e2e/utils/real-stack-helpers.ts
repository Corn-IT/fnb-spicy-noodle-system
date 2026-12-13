import { createHmac } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { auditPageLayout14, type LayoutViolation } from './layout-assertions';

export const LAB_BASE_URL = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:5174';
export const DEFAULT_DEMO_PASSWORD = process.env.E2E_TEST_PASSWORD ?? 'Password@123';
export const SCREENSHOT_ROOT =
  process.env.E2E_SCREENSHOT_DIR ??
  '/Users/minhtuan2109/.gemini/antigravity/brain/2e93603e-dad9-4b2e-95a8-1d5d568c5a59/scratch/e2e-screenshots';

export function ensureModuleScreenshotDir(moduleId: string): string {
  const dir = path.join(SCREENSHOT_ROOT, moduleId);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export async function captureAndAudit(
  page: Page,
  moduleId: string,
  label: string,
  options: {
    checkTouchTargets?: boolean;
    checkScrollReachability?: boolean;
    allowRawKeyLeak?: boolean;
    fullPage?: boolean;
  } = {},
): Promise<LayoutViolation[]> {
  const dir = ensureModuleScreenshotDir(moduleId);
  const safeName = label.replace(/[^a-zA-Z0-9._-]+/g, '_');
  const vp = page.viewportSize() ?? { width: 1366, height: 768 };
  if ((await page.getByRole('dialog').count()) > 0) {
    // Allow 260ms bottom-sheet slide-up / dialog transition to settle before geometry audit
    await page.waitForTimeout(300);
  }
  const isDark = await page.evaluate(() => document.documentElement.classList.contains('dark'));
  const file = path.join(dir, `${safeName}_${vp.width}x${vp.height}_${isDark ? 'dark' : 'light'}.png`);
  await page.screenshot({ path: file, fullPage: options.fullPage ?? false });
  return auditPageLayout14(page, {
    checkTouchTargets: options.checkTouchTargets ?? vp.width < 1200,
    checkScrollReachability: options.checkScrollReachability ?? true,
    allowRawKeyLeak: options.allowRawKeyLeak ?? false,
  });
}

export async function setUiTheme(page: Page, theme: 'light' | 'dark'): Promise<void> {
  await page.evaluate((targetTheme) => {
    const raw = localStorage.getItem('fnb-ui-preferences');
    let parsed: Record<string, unknown> = {};
    if (raw) {
      try {
        parsed = JSON.parse(raw);
      } catch {}
    }
    const state = (parsed.state as Record<string, unknown> | undefined) ?? parsed;
    state.theme = targetTheme;
    state.hasExplicitTheme = true;
    if (parsed.state) parsed.state = state;
    else parsed = state;
    localStorage.setItem('fnb-ui-preferences', JSON.stringify(parsed));

    if (window.location.pathname.startsWith('/q/') || window.location.pathname.startsWith('/qr/')) {
      try {
        localStorage.setItem('fnb-qr-guest-theme', targetTheme);
      } catch {}
    }

    const root = document.documentElement;
    root.classList.toggle('dark', targetTheme === 'dark');
    // Remove inline CSS color tokens so CSS :root / .dark palette (and WCAG contrast) applies immediately
    for (const prop of ['--primary', '--primary-foreground', '--ring', '--primary-text', '--accent-text', '--price']) {
      root.style.removeProperty(prop);
    }
  }, theme);
  await page.waitForTimeout(250);
}

export async function followSystemUiTheme(page: Page, triggerTestId: string): Promise<void> {
  const trigger = page.getByTestId(triggerTestId);
  await trigger.click();
  const system = page.getByTestId('personal-theme-mode-system');
  await system.click();
  await expect(system).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await expect(system).toBeHidden();
}

export async function emulateSystemUiTheme(page: Page, theme: 'light' | 'dark'): Promise<void> {
  await page.emulateMedia({ colorScheme: theme });
  await expect(page.locator('html')).toHaveClass(new RegExp(`\\b${theme}\\b`));
  await page.evaluate(async () => {
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    await Promise.allSettled(
      document.getAnimations().filter((animation) => animation instanceof CSSTransition)
        .map((animation) => animation.finished),
    );
  });
}

export async function apiLoginContext(
  context: BrowserContext,
  username: string,
  password: string = DEFAULT_DEMO_PASSWORD,
  totpCode?: string,
): Promise<{ accessToken: string; user: Record<string, unknown> }> {
  const res = await context.request.post(`${LAB_BASE_URL}/api/v1/auth/login`, {
    headers: { Origin: new URL(LAB_BASE_URL).origin },
    data: {
      username,
      password,
      force: true,
      ...(totpCode ? { totpCode } : {}),
    },
  });
  expect(res.ok(), `API login failed for ${username}: ${res.status()} ${await res.text()}`).toBeTruthy();
  return (await res.json()) as { accessToken: string; user: Record<string, unknown> };
}

export async function uiLogin(
  page: Page,
  username: string,
  password: string = DEFAULT_DEMO_PASSWORD,
  options: { totpCode?: string; recoveryCode?: string; forceConflict?: boolean } = {},
): Promise<void> {
  await page.goto(`${LAB_BASE_URL}/login`, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#login-username')).toBeVisible();
  await page.locator('#login-username').fill(username);
  await page.locator('#login-password').fill(password);
  await page.locator('button[type="submit"]').click();
  // If MFA factor input appears after 401/MFA challenge
  const factorInput = page.locator('#login-factor');
  if ((options.totpCode || options.recoveryCode) && (await factorInput.isVisible({ timeout: 2500 }).catch(() => false))) {
    if (options.recoveryCode) {
      await page.getByRole('button', { name: 'Dùng mã dự phòng' }).click();
      await factorInput.fill(options.recoveryCode);
    } else if (options.totpCode) {
      await factorInput.fill(options.totpCode);
    }
    await page.locator('button[type="submit"]').click();
  }
  const forceBtn = page.getByTestId('confirm-force-login-btn');
  if (await forceBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
    if (options.forceConflict === false) return;
    await forceBtn.click();
  }
  await page.waitForURL((url) => url.pathname !== '/login', { timeout: 15_000 });
}

export async function createRoleContext(
  browser: Browser,
  username: string,
  viewport: { width: number; height: number } = { width: 1366, height: 768 },
): Promise<{ context: BrowserContext; page: Page; token: string }> {
  const context = await browser.newContext({ baseURL: LAB_BASE_URL, viewport });
  const auth = await apiLoginContext(context, username);
  const page = await context.newPage();
  return { context, page, token: auth.accessToken };
}

export function decodeBase32(base32: string): Buffer {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const clean = base32.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of clean) {
    const idx = alphabet.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function generateTotpFromBase32(secretBase32: string, timestampMs: number = Date.now()): string {
  const key = decodeBase32(secretBase32);
  const step = Math.floor(timestampMs / 30_000);
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = createHmac('sha1', key).update(counter).digest();
  const offset = digest.at(-1)! & 0xf;
  const code = (digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return String(code).padStart(6, '0');
}

export async function waitForNextTotpStep(previousStep: number): Promise<{ step: number; timestampMs: number }> {
  const now = Date.now();
  const currentStep = Math.floor(now / 30_000);
  if (currentStep > previousStep) {
    return { step: currentStep, timestampMs: now };
  }
  const waitMs = (previousStep + 1) * 30_000 - now + 150;
  await new Promise((r) => setTimeout(r, waitMs));
  const nextNow = Date.now();
  return { step: Math.floor(nextNow / 30_000), timestampMs: nextNow };
}

export async function clearMockTcpFrames(): Promise<void> {
  await fetch('http://127.0.0.1:9192/clear', { method: 'POST' });
}

export async function getMockTcpFrames(): Promise<Array<{ ts: string; byteLength: number; hex: string; hasDrawerKick: boolean }>> {
  const res = await fetch('http://127.0.0.1:9192/frames');
  const data = (await res.json()) as { frames: Array<{ ts: string; byteLength: number; hex: string; hasDrawerKick: boolean }> };
  return data.frames;
}
