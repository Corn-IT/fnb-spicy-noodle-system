import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { uiLogin } from './utils/real-stack-helpers';

type Reference = { file: string; darkFile: string; afterStep?: number };
type Section = { title: string; steps?: string[]; images?: Reference[] };
type Article = { id: string; kind: 'module' | 'workflow'; title: string; sections: Section[] };

const sources = ['pos.json', 'office.json'].flatMap((file) =>
  JSON.parse(readFileSync(new URL('../../api-server/src/modules/handbook/content/' + file, import.meta.url), 'utf8')) as Article[],
);

for (const mode of ['light', 'dark'] as const) {
  test(`opens and decodes all handbook figures in a staff mobile session in ${mode} mode @real`, async ({ page, request }) => {
    test.setTimeout(180_000);
    const demoUrl = process.env.E2E_BASE_URL;
    const password = process.env.E2E_TEST_PASSWORD;
    test.skip(process.env.E2E_MODE !== 'real' || !password || !demoUrl, 'Requires a seeded local POS.');
    expect(new URL(demoUrl!).hostname).toBe('127.0.0.1');
    await page.setViewportSize({ width: 390, height: 844 });
    expect((await request.get('/api/v1/handbook')).status()).toBe(401);
    expect((await request.get('/api/v1/handbook/images/pilot-qr-sent.png')).status()).toBe(401);
    expect((await request.get('/api/v1/handbook/images/pilot-qr-sent-dark.webp')).status()).toBe(401);
    await uiLogin(page, 'adminview', password);
    await page.getByRole('button', { name: 'Tuỳ chỉnh giao diện Sáng/Tối và màu sắc' }).first().click();
    const savedTheme = page.waitForResponse((response) =>
      response.request().method() === 'PATCH' && new URL(response.url()).pathname === '/api/v1/profile/ui-prefs',
    );
    await page.getByTestId(`personal-theme-mode-${mode}`).click();
    expect((await savedTheme).ok()).toBe(true);
    await page.keyboard.press('Escape');

    const servedFiles = new Set<string>();
    page.on('response', (response) => {
      const path = new URL(response.url()).pathname;
      const stem = '/api/v1/handbook/images/';
      if (response.ok() && path.startsWith(stem)) servedFiles.add(path.slice(stem.length));
    });

    let figures = 0;
    await page.goto('/handbook/' + sources[0].id);
    for (const [articleIndex, { id, kind, title, sections }] of sources.entries()) {
      if (articleIndex > 0) {
        await page.getByRole('link', { name: 'Về mục lục' }).click();
        await page.getByRole('button', { name: kind === 'module' ? 'Theo phân hệ' : 'Theo công việc' }).click();
        await page.locator(`a[href="/handbook/${id}"]`).click();
      }
      await expect(page.getByRole('heading', { name: title, exact: true, level: 1 })).toBeVisible();
      if (mode === 'dark') await expect(page.locator('html')).toHaveClass(/\bdark\b/);
      else await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);
      const sectionsLocator = page.locator('article > section');
      await expect(sectionsLocator).toHaveCount(sections.length);
      for (const [index, section] of sections.entries()) {
        const visibleSection = sectionsLocator.nth(index);
        const cited = section.images ?? [];
        expect(cited.length, id + ' / ' + section.title).toBeGreaterThan(0);
        await expect(visibleSection.getByRole('heading', { name: section.title, exact: true })).toBeVisible();
        const sectionFigures = visibleSection.locator('figure');
        await expect(sectionFigures).toHaveCount(cited.length);
        for (let i = 0; i < cited.length; i++) {
          const figure = sectionFigures.nth(i);
          await figure.scrollIntoViewIfNeeded();
          const image = figure.locator('img');
          await expect.poll(() => image.evaluate((el: HTMLImageElement) => el.naturalWidth).catch(() => 0), {
            message: id + ' / ' + section.title + ' / ' + i,
          }).toBeGreaterThan(0);
          figures++;
        }
        for (const ref of cited) {
          expect(servedFiles.has(mode === 'dark' ? ref.darkFile : ref.file), ref.file).toBe(true);
        }
        for (const [stepIndex] of (section.steps ?? []).entries()) {
          const actual = visibleSection.locator('ol > li').nth(stepIndex).locator('figure');
          await expect(actual).toHaveCount(cited.filter(({ afterStep }) => afterStep === stepIndex + 1).length);
        }
      }
    }
    console.log('Handbook mobile smoke:', mode, sources.length, 'articles,', figures, 'decoded placements');
  });
}
