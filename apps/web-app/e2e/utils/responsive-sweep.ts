import { writeFile } from 'node:fs/promises';
import { expect, type Page, type TestInfo } from '@playwright/test';

import { auditPageLayout, type LayoutViolation } from './layout-assertions';

interface Viewport {
  width: number;
  height: number;
}

const BLOCKING_RULES = new Set<LayoutViolation['rule']>([
  'HORIZONTAL_OVERFLOW',
  'ELEMENT_OUT_OF_BOUNDS',
  'TEXT_CLIPPED',
  'UNREADABLE_MOBILE_TRUNCATION',
  'DIALOG_OUT_OF_VIEWPORT',
  'INTERACTIVE_OCCLUDED',
  'SCROLL_CONTAINER_TRAPPED',
  'CONTRAST_OR_INVISIBLE_TEXT',
  'CHILD_OVERFLOWS_CONTAINER',
  'SIBLING_ELEMENT_OVERLAP',
]);

function integerSelection(value: string, label: string, min: number, max: number, step = 1): number[] {
  const integers = new Set<number>();
  for (const segment of value.split(',')) {
    const match = /^(\d+)(?:-(\d+))?$/.exec(segment.trim());
    if (!match) throw new Error(`${label}: invalid selection "${segment}"`);
    const first = Number(match[1]);
    const last = Number(match[2] ?? match[1]);
    if (first < min || last > max || first > last || (first - min) % step || (last - min) % step) {
      throw new Error(`${label}: "${segment}" is outside ${min}–${max} (step ${step})`);
    }
    for (let value = first; value <= last; value += step) integers.add(value);
  }
  return [...integers].sort((a, b) => a - b);
}

function responsiveViewports(pilot: Viewport[]): Viewport[] {
  const widths = process.env.FNB_SWEEP_WIDTHS;
  const heights = process.env.FNB_SWEEP_HEIGHTS;
  if (widths === undefined && heights === undefined) return pilot;
  if (widths === undefined || heights === undefined) {
    throw new Error('Set both FNB_SWEEP_WIDTHS and FNB_SWEEP_HEIGHTS for a sweep.');
  }
  const selectedHeights = integerSelection(heights, 'FNB_SWEEP_HEIGHTS', 240, 2880);
  return integerSelection(widths, 'FNB_SWEEP_WIDTHS', 280, 5120).flatMap((width) =>
    selectedHeights.map((height) => ({ width, height })),
  );
}

export function responsiveBatches(pilot: Viewport[]) {
  const viewports = responsiveViewports(pilot);
  const batches: Array<{ suffix: string; viewports: Viewport[] }> = [];
  const batchSize = 240;
  for (let offset = 0; offset < viewports.length; offset += batchSize) {
    const batch = viewports.slice(offset, offset + batchSize);
    const first = batch[0];
    const last = batch[batch.length - 1];
    batches.push({
      suffix: viewports === pilot ? '' : ` [${first.width}x${first.height}–${last.width}x${last.height}]`,
      viewports: batch,
    });
  }
  return batches;
}

export function responsiveScales(): number[] {
  return integerSelection(process.env.FNB_SWEEP_SCALES ?? '100', 'FNB_SWEEP_SCALES', 80, 150, 5);
}

export async function sweepLayout(
  page: Page,
  info: TestInfo,
  viewports: Viewport[],
  scale: number,
  verifyState: (viewport: Viewport) => Promise<string[]>,
) {
  expect(viewports.length, 'sweep requires at least one viewport').toBeGreaterThan(0);
  await expect.poll(async () =>
    page.evaluate(() => Number(document.documentElement.style.getPropertyValue('--page-zoom') || '1')),
  ).toBe(scale / 100);
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  const results = [];
  const expectedTheme = process.env.FNB_SWEEP_THEME ?? 'light';
  let captured = false;
  const start = Date.now();
  try {
    for (const viewport of viewports) {
      await page.setViewportSize(viewport);
      const stateErrors = await verifyState(viewport);
      const violations = await auditPageLayout(page, { includeExtendedRules: true, checkScrollReachability: true });
      const measured = await page.evaluate(() => ({
        width: window.innerWidth,
        height: window.innerHeight,
        scale: Number(document.documentElement.style.getPropertyValue('--page-zoom') || '1') * 100,
        theme: document.documentElement.classList.contains('dark') ? 'dark' : 'light',
      }));
      if (measured.width !== viewport.width || measured.height !== viewport.height) {
        stateErrors.push(`Measured ${measured.width}×${measured.height} at requested ${viewport.width}×${viewport.height}`);
      }
      if (Math.abs(measured.scale - scale) > 0.01) {
        stateErrors.push(`Measured scale ${measured.scale}% at requested ${scale}%`);
      }
      if (measured.theme !== expectedTheme) {
        stateErrors.push(`Measured theme ${measured.theme} at requested ${expectedTheme}`);
      }
      const failed = stateErrors.length > 0 || violations.some(({ rule }) => BLOCKING_RULES.has(rule));
      results.push({ viewport, measured, failed, stateErrors, violations });
      if (failed && !captured) {
        await page.screenshot({ path: info.outputPath('first-layout-failure.png'), animations: 'disabled' });
        captured = true;
      }
    }
  } finally {
    const version = page.context().browser()?.version();
    const evidence = JSON.stringify({
      test: info.title,
      project: info.project.name,
      browserVersion: version,
      scale,
      requested: viewports.length,
      measured: results.length,
      elapsedMs: Date.now() - start,
      pageErrors,
      results,
    });
    const evidencePath = info.outputPath('responsive-coverage.json');
    await writeFile(evidencePath, evidence);
    await info.attach('responsive-coverage', {
      contentType: 'application/json',
      body: evidence,
    });
  }
  expect(results.length, 'measured results in this sweep').toBe(viewports.length);
  expect(pageErrors).toEqual([]);
  const failures = results.filter(({ failed }) => failed);
  expect(failures.length, JSON.stringify(failures.slice(0, 3))).toBe(0);
}
