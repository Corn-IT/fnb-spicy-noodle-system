import { UserPermissionsSchema, type UserPermissions } from '@fnb/shared';
import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { apiLoginContext, uiLogin } from './utils/real-stack-helpers';

type Reference = { file: string; darkFile: string; alt: string; afterStep?: number };
type Section = { title: string; steps?: string[]; images?: Reference[] };
type Article = { id: string; kind: 'module' | 'workflow'; title: string; sections: Section[] };

const sources = ['pos.json', 'office.json'].flatMap((file) =>
  JSON.parse(readFileSync(new URL('../../api-server/src/modules/handbook/content/' + file, import.meta.url), 'utf8')) as Article[],
);

for (const mode of ['light', 'dark'] as const) {
  test(`opens and decodes all handbook figures as Super Admin on mobile in ${mode} mode @real`, async ({ page, request }) => {
    test.setTimeout(180_000);
    const demoUrl = process.env.E2E_BASE_URL;
    const password = process.env.E2E_TEST_PASSWORD;
    test.skip(process.env.E2E_MODE !== 'real' || !password || !demoUrl, 'Requires a seeded local POS.');
    expect(new URL(demoUrl!).hostname).toBe('127.0.0.1');
    await page.setViewportSize({ width: 390, height: 844 });
    expect((await request.get('/api/v1/handbook')).status()).toBe(401);
    expect((await request.get('/api/v1/handbook/images/pilot-qr-sent.png')).status()).toBe(401);
    expect((await request.get('/api/v1/handbook/images/pilot-qr-sent-dark.webp')).status()).toBe(401);
    await uiLogin(page, 'superadmin', password);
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

test('revokes and grants handbook sections and both image variants while the cashier keeps the article open @real', async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(90_000);
  const demoUrl = process.env.E2E_BASE_URL;
  const password = process.env.E2E_TEST_PASSWORD;
  test.skip(
    process.env.E2E_MODE !== 'real' || process.env.E2E_REAL_ISOLATED !== '1' || !demoUrl || !password,
    'Requires a seeded local POS and E2E_REAL_ISOLATED=1.',
  );
  expect(new URL(demoUrl!).hostname).toBe('127.0.0.1');
  const article = sources.find(({ id }) => id === 'tam-tinh-va-thanh-toan-tach-mon')!;
  const provisionalFile = 'guide-pos-split-provisional-dialog.png';
  const checkout = article.sections.find(({ images }) => images?.some(({ file }) => file === 'guide-pos-split-checkout-one.png'))!;
  const protectedImage = checkout.images!.find(({ file }) => file === 'guide-pos-split-checkout-one.png')!;
  const provisional = article.sections.find(({ images }) => images?.some(({ file }) => file === provisionalFile))!;
  const admin = await browser.newContext({ baseURL });
  const cashier = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 } });

  try {
    const adminAuth = await apiLoginContext(admin, 'superadmin', password);
    const cashierAuth = await apiLoginContext(cashier, 'thungan', password);
    const authorization = { Authorization: `Bearer ${cashierAuth.accessToken}` };
    const original = UserPermissionsSchema.parse(cashierAuth.user.permissions);
    const setPermissions = async (permissions: UserPermissions) => {
      const result = await admin.request.put(`/api/v1/users/${cashierAuth.user.id}/permissions`, {
        headers: { Authorization: `Bearer ${adminAuth.accessToken}` },
        data: { permissions },
      });
      expect(result.ok(), 'Updates the isolated cashier rights').toBe(true);
    };

    const viewOnly = UserPermissionsSchema.parse({ ...UserPermissionsSchema.parse({}), pos: { view: true } });
    const withCheckout: UserPermissions = { ...viewOnly, pos: { ...viewOnly.pos, checkout: true } };
    const imageStatus = async (file: string) =>
      (await cashier.request.get(`/api/v1/handbook/images/${file}`, { headers: authorization })).status();
    const checkProtectedImages = async (status: number) => {
      expect(await imageStatus(protectedImage.file)).toBe(status);
      expect(await imageStatus(protectedImage.darkFile)).toBe(status);
    };

    try {
      await setPermissions(viewOnly);
      const page = await cashier.newPage();
      let subscribedToPermissions = false;
      page.on('websocket', (socket) => {
        if (!new URL(socket.url()).pathname.startsWith('/socket.io')) return;
        socket.on('framereceived', ({ payload }) => {
          if (typeof payload === 'string' && payload.startsWith('40/pos,')) subscribedToPermissions = true;
        });
      });
      await page.goto(`/handbook/${article.id}`);
      await expect(page.getByRole('heading', { name: provisional.title, exact: true })).toBeVisible();
      await expect(page.getByRole('heading', { name: checkout.title, exact: true })).toHaveCount(0);
      expect(await imageStatus(provisionalFile)).toBe(200);
      expect(await imageStatus('guide-pos-split-provisional-dialog-dark.webp')).toBe(200);
      await checkProtectedImages(403);
      await expect.poll(() => subscribedToPermissions).toBe(true);

      await setPermissions(withCheckout);
      await expect(page.getByRole('heading', { name: checkout.title, exact: true })).toBeVisible();
      await checkProtectedImages(200);
      const figure = page.locator('figure').filter({
        has: page.getByText(protectedImage.alt, { exact: true }),
      });
      await figure.scrollIntoViewIfNeeded();
      await figure.getByRole('button', { name: `Phóng to ảnh. ${protectedImage.alt}`, exact: true }).click();
      const zoomed = page.getByRole('dialog', { name: protectedImage.alt, exact: true });
      await expect(zoomed).toBeVisible();

      await setPermissions(viewOnly);
      await expect(zoomed).toHaveCount(0);
      await expect(page.getByRole('heading', { name: checkout.title, exact: true })).toHaveCount(0);
      await expect(page.getByRole('heading', { name: provisional.title, exact: true })).toBeVisible();
      await checkProtectedImages(403);

      await page.goto('/handbook/payroll');
      await expect(page.getByRole('heading', { name: 'Bài hướng dẫn không khả dụng' })).toBeVisible();
      await expect(page.locator('article')).toHaveCount(0);
    } finally {
      await setPermissions(original);
    }
  } finally {
    await Promise.all([admin.close(), cashier.close()]);
  }
});
