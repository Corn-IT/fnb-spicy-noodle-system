import {
  HandbookSurface,
  UserPermissionsSchema,
  resolveHandbookSection,
  type HandbookArticle,
  type HandbookSurface as HandbookSurfaceValue,
  type UserPermissions,
} from '@fnb/shared';
import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { apiLoginContext, uiLogin } from './utils/real-stack-helpers';

const manifest = JSON.parse(
  readFileSync(new URL('../../../scripts/handbook/manifest.json', import.meta.url), 'utf8'),
) as { expectedCounts: { articles: number } };
const expectedArticleCount = manifest.expectedCounts.articles;

const sources = ['pos.json', 'office.json'].flatMap((file) =>
  JSON.parse(
    readFileSync(
      new URL('../../api-server/src/modules/handbook/content/' + file, import.meta.url),
      'utf8',
    ),
  ) as HandbookArticle[],
);

const ALL_SURFACES: readonly HandbookSurfaceValue[] = [
  HandbookSurface.DESKTOP_WIDE,
  HandbookSurface.DESKTOP_NARROW,
  HandbookSurface.TOUCH,
];

for (const mode of ['light', 'dark'] as const) {
  test(`opens and decodes all handbook articles and surface variants as Super Admin in ${mode} mode @real`, async ({
    page,
    request,
  }) => {
    test.setTimeout(480_000);
    const demoUrl = process.env.E2E_BASE_URL;
    const password = process.env.E2E_TEST_PASSWORD;
    test.skip(
      process.env.E2E_MODE !== 'real' || !password || !demoUrl,
      'Requires a seeded local POS.',
    );
    expect(new URL(demoUrl!).hostname).toBe('127.0.0.1');
    await page.setViewportSize({ width: 390, height: 844 });

    // Unauthenticated API protection check (401)
    expect((await request.get('/api/v1/handbook')).status()).toBe(401);
    expect((await request.get('/api/v1/handbook/images/pilot-qr-sent.webp')).status()).toBe(401);
    expect((await request.get('/api/v1/handbook/images/pilot-qr-sent-dark.webp')).status()).toBe(401);

    await uiLogin(page, 'superadmin', password);
    await page.getByRole('button', { name: 'Tuỳ chỉnh giao diện Sáng/Tối và màu sắc' }).first().click();
    const savedTheme = page.waitForResponse(
      (response) =>
        response.request().method() === 'PATCH' &&
        new URL(response.url()).pathname === '/api/v1/profile/ui-prefs',
    );
    await page.getByTestId(`personal-theme-mode-${mode}`).click();
    expect((await savedTheme).ok()).toBe(true);
    await page.keyboard.press('Escape');

    const servedFiles = new Set<string>();
    const requestedFiles: string[] = [];
    page.on('response', (response) => {
      const path = new URL(response.url()).pathname;
      const stem = '/api/v1/handbook/images/';
      if (response.ok() && path.startsWith(stem)) {
        const name = path.slice(stem.length);
        servedFiles.add(name);
        requestedFiles.push(name);
      }
    });

    // 1. Decode every article on mobile (desktop-narrow or the article's fixed surface).
    let figures = 0;
    await page.goto('/handbook/' + sources[0]!.id);
    for (const [articleIndex, article] of sources.entries()) {
      const { id, kind, title, sections } = article;
      if (articleIndex > 0) {
        await page.getByRole('link', { name: 'Về mục lục' }).click();
        await page
          .getByRole('button', { name: kind === 'module' ? 'Theo phân hệ' : 'Theo công việc' })
          .click();
        await page.locator(`a[href="/handbook/${id}"]`).click();
      }
      await expect(page.getByRole('heading', { name: title, exact: true, level: 1 })).toBeVisible();
      if (mode === 'dark') await expect(page.locator('html')).toHaveClass(/\bdark\b/);
      else await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);
      const sectionsLocator = page.locator('article > section[id^="muc-"]');
      await expect(sectionsLocator).toHaveCount(sections.length);

      for (const [index, section] of sections.entries()) {
        const resolved = resolveHandbookSection(section, article.fixedSurface ?? HandbookSurface.DESKTOP_NARROW);
        const visibleSection = sectionsLocator.nth(index);
        const cited = resolved.images ?? [];
        expect(cited.length, `${id} / ${section.title}`).toBeGreaterThan(0);
        await expect(
          visibleSection.getByRole('heading', { name: section.title, exact: true }),
        ).toBeVisible();
        const sectionFigures = visibleSection.locator('figure');
        await expect(sectionFigures).toHaveCount(cited.length);
        for (let i = 0; i < cited.length; i++) {
          const figure = sectionFigures.nth(i);
          await figure.scrollIntoViewIfNeeded();
          const image = figure.locator('img');
          await expect
            .poll(() => image.evaluate((el: HTMLImageElement) => el.naturalWidth).catch(() => 0), {
              message: `${id} / ${section.title} / ${i}`,
            })
            .toBeGreaterThan(0);
          const figBox = await figure.boundingBox();
          expect(figBox?.height ?? 0, `${id} / ${section.title} / ${i} rendered height`).toBeGreaterThanOrEqual(48);
          await expect(figure.locator('figcaption')).toHaveCSS('text-align', 'center');
          figures++;
        }
        const narrowOverflow = await page.evaluate(() => {
          const main = document.querySelector('main');
          return Math.max(
            document.documentElement.scrollWidth - window.innerWidth,
            main ? main.scrollWidth - main.clientWidth : 0,
          );
        });
        expect(narrowOverflow, `${id} / ${section.title} mobile overflow`).toBeLessThanOrEqual(1);
        for (const ref of cited) {
          expect(servedFiles.has(mode === 'dark' ? (ref.darkFile ?? ref.file) : ref.file), ref.file).toBe(true);
        }
        for (const [stepIndex] of (resolved.steps ?? []).entries()) {
          const actual = visibleSection.locator('ol > li').nth(stepIndex).locator('figure');
          await expect(actual).toHaveCount(
            cited.filter(({ afterStep }) => afterStep === stepIndex + 1).length,
          );
        }
      }
    }

    // Ensure the browser only requests images for the selected theme.
    if (mode === 'light') {
      expect(requestedFiles.some((f) => f.endsWith('-dark.webp'))).toBe(false);
    } else {
      expect(requestedFiles.every((f) => f.endsWith('-dark.webp'))).toBe(true);
    }

    // 2. Also decode desktop-wide (where narrow overrode base) and touch variant images at their real viewports / entry points
    const initialViewport = page.viewportSize() ?? { width: 390, height: 844 };
    let variantFigures = 0;
    for (const surface of [HandbookSurface.DESKTOP_WIDE, HandbookSurface.TOUCH] as const) {
      await page.evaluate(async () => {
        if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
      });
      if (surface === HandbookSurface.DESKTOP_WIDE) {
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.evaluate(() => localStorage.removeItem('fnb-pos-device-mode'));
      } else {
        await page.setViewportSize({ width: 1024, height: 768 });
        await page.goto('/pos/touch/hub');
        await page.getByRole('link', { name: 'Hướng dẫn sử dụng', exact: true }).click();
        await expect(page.getByTestId('handbook-root')).toHaveAttribute('data-active-surface', HandbookSurface.TOUCH);
      }
      const shouldCheckSection = (section: HandbookArticle['sections'][number]) =>
        surface === HandbookSurface.DESKTOP_WIDE
          ? Boolean(section.variants?.['desktop-narrow']?.images?.length || section.variants?.['desktop-wide']?.images?.length)
          : Boolean(section.variants?.touch?.images?.length);

      let firstTouchArticle = true;
      for (const article of sources) {
        if (!article.sections.some(shouldCheckSection)) continue;
        if (surface === HandbookSurface.TOUCH && firstTouchArticle) {
          firstTouchArticle = false;
        } else {
          await page.getByRole('link', { name: 'Về mục lục' }).click();
        }
        await page
          .getByRole('button', { name: article.kind === 'module' ? 'Theo phân hệ' : 'Theo công việc' })
          .click();
        await page.locator(`a[href="/handbook/${article.id}"]`).click();
        const expectedSurface = article.fixedSurface ?? surface;
        await expect(page.getByTestId('handbook-root')).toHaveAttribute(
          'data-active-surface',
          expectedSurface,
        );
        const sectionsLocator = page.locator('article > section[id^="muc-"]');
        for (const [idx, section] of article.sections.entries()) {
          if (!shouldCheckSection(section)) continue;
          const resolved = resolveHandbookSection(section, expectedSurface);
          const visibleSection = sectionsLocator.nth(idx);
          const cited = resolved.images ?? [];
          const sectionFigures = visibleSection.locator('figure');
          await expect(sectionFigures).toHaveCount(cited.length);
          for (let i = 0; i < cited.length; i++) {
            const figure = sectionFigures.nth(i);
            await figure.scrollIntoViewIfNeeded();
            await expect
              .poll(
                () => figure.locator('img').evaluate((el: HTMLImageElement) => el.naturalWidth).catch(() => 0),
                { message: `${surface} / ${article.id} / ${section.title} / ${i}` },
              )
              .toBeGreaterThan(0);
            const figBox = await figure.boundingBox();
            expect(figBox?.height ?? 0, `${surface} / ${article.id} / ${section.title} / ${i} height`).toBeGreaterThanOrEqual(48);
            variantFigures++;
          }
          const surfaceOverflow = await page.evaluate(() => {
            const main = document.querySelector('main');
            return Math.max(
              document.documentElement.scrollWidth - window.innerWidth,
              main ? main.scrollWidth - main.clientWidth : 0,
            );
          });
          expect(surfaceOverflow, `${surface} / ${article.id} overflow`).toBeLessThanOrEqual(1);
          for (const ref of cited) {
            expect(
              servedFiles.has(mode === 'dark' ? (ref.darkFile ?? ref.file) : ref.file),
              `${surface}:${ref.file}`,
            ).toBe(true);
          }
        }
      }
    }
    await page.evaluate(async () => {
      if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
    });
    await page.setViewportSize(initialViewport);

    console.log(
      `Handbook (${mode}): ${sources.length} articles, ${figures} mobile placements + ${variantFigures} wide/touch variant placements decoded, ${ALL_SURFACES.length} surfaces verified.`,
    );
  });
}

test('enforces 4-role RBAC (unauth/partial/operational/superadmin) and live revocation on sections and all image variants @real', async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(120_000);
  const demoUrl = process.env.E2E_BASE_URL;
  const password = process.env.E2E_TEST_PASSWORD;
  test.skip(
    process.env.E2E_MODE !== 'real' ||
      process.env.E2E_REAL_ISOLATED !== '1' ||
      !demoUrl ||
      !password,
    'Requires a seeded local POS and E2E_REAL_ISOLATED=1.',
  );
  expect(new URL(demoUrl!).hostname).toBe('127.0.0.1');

  const splitArticle = sources.find(({ id }) => id === 'tam-tinh-va-thanh-toan-tach-mon')!;
  const provisionalFile = 'guide-pos-split-provisional-dialog.webp';
  const narrowProvisionalFile = 'guide-pos-narrow-split-provisional-entry.webp';
  const checkoutSection = splitArticle.sections.find(({ images }) =>
    images?.some(({ file }) => file === 'guide-pos-split-checkout-one.webp'),
  )!;
  const protectedCheckoutImage = checkoutSection.images!.find(
    ({ file }) => file === 'guide-pos-split-checkout-one.webp',
  )!;
  const protectedNarrowCheckoutImage = resolveHandbookSection(
    checkoutSection,
    HandbookSurface.DESKTOP_NARROW,
  ).images![0]!;
  const protectedNarrowCheckoutFile = 'guide-pos-narrow-split-checkout-entry.webp';
  const protectedTouchRemainingFile = 'guide-pos-touch-split-remaining.webp';
  const provisionalSection = splitArticle.sections.find(({ images }) =>
    images?.some(({ file }) => file === provisionalFile),
  )!;
  const rbacViewLightFile = 'guide-a-rbac-list-view.webp';
  const rbacSuperAdminLightFile = 'guide-b-rbac-sessions.webp';
  const rbacSuperAdminDarkFile = 'guide-b-rbac-sessions-dark.webp';
  const payrollLightFile = 'guide-a-payroll-table-view.webp';
  const payrollDarkFile = 'guide-a-payroll-table-view-dark.webp';

  const anon = await browser.newContext({ baseURL });
  const superAdminCtx = await browser.newContext({ baseURL });
  const managerCtx = await browser.newContext({ baseURL, viewport: { width: 1366, height: 768 } });
  const cashierCtx = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 } });

  try {
    // 1. Role 1: Unauthenticated & invalid/expired token -> strict 401
    expect((await anon.request.get('/api/v1/handbook')).status()).toBe(401);
    for (const file of [
      provisionalFile,
      'guide-pos-split-provisional-dialog-dark.webp',
      narrowProvisionalFile,
      'guide-pos-narrow-split-provisional-entry-dark.webp',
      protectedTouchRemainingFile,
      'guide-pos-touch-split-remaining-dark.webp',
      rbacSuperAdminLightFile,
      rbacSuperAdminDarkFile,
    ]) {
      expect((await anon.request.get(`/api/v1/handbook/images/${file}`)).status(), `unauth ${file}`).toBe(401);
      expect(
        (
          await anon.request.get(`/api/v1/handbook/images/${file}`, {
            headers: { Authorization: 'Bearer expired.invalid.jwt' },
          })
        ).status(),
        `invalid-token ${file}`,
      ).toBe(401);
    }
    const anonPage = await anon.newPage();
    await anonPage.goto(`/handbook/${splitArticle.id}`);
    await expect(anonPage).toHaveURL(/\/login$/);

    // Log in Super Admin, Operational Manager (admin), and Partial Staff (thungan)
    const superAdminAuth = await apiLoginContext(superAdminCtx, 'superadmin', password);
    const managerAuth = await apiLoginContext(managerCtx, 'admin', password);
    const cashierAuth = await apiLoginContext(cashierCtx, 'thungan', password);

    const superHeaders = { Authorization: `Bearer ${superAdminAuth.accessToken}` };
    const managerHeaders = { Authorization: `Bearer ${managerAuth.accessToken}` };
    const cashierHeaders = { Authorization: `Bearer ${cashierAuth.accessToken}` };

    // 2. Role 4: Super Admin sees all 30 articles including all 6 sections of rbac + superAdmin images return 200
    const superCatalogRes = await superAdminCtx.request.get('/api/v1/handbook', { headers: superHeaders });
    expect(superCatalogRes.status()).toBe(200);
    const superCatalog = (await superCatalogRes.json()) as HandbookArticle[];
    expect(superCatalog).toHaveLength(expectedArticleCount);
    const superRbac = superCatalog.find((a) => a.id === 'rbac');
    expect(superRbac?.sections).toHaveLength(6);
    expect((await superAdminCtx.request.get(`/api/v1/handbook/images/${rbacSuperAdminLightFile}`, { headers: superHeaders })).status()).toBe(200);
    expect((await superAdminCtx.request.get(`/api/v1/handbook/images/${rbacSuperAdminDarkFile}`, { headers: superHeaders })).status()).toBe(200);

    // 3. Role 3: Operational Manager (admin, non-Super Admin) sees operational articles and ONLY rbac.view (1/6 sections), NOT superAdmin sections/images (403)
    const managerCatalogRes = await managerCtx.request.get('/api/v1/handbook', { headers: managerHeaders });
    expect(managerCatalogRes.status()).toBe(200);
    const managerCatalog = (await managerCatalogRes.json()) as HandbookArticle[];
    const expectedOperationalArticleCount = sources.filter((a) =>
      a.sections.some((s) => s.access !== 'superAdmin'),
    ).length;
    expect(managerCatalog.length).toBe(expectedOperationalArticleCount);
    expect(managerCatalog.some((a) => a.id === 'system-errors')).toBe(false);
    const managerRbac = managerCatalog.find((a) => a.id === 'rbac');
    expect(managerRbac?.sections).toHaveLength(1);
    expect(managerCatalog.some((a) => a.id === 'payroll')).toBe(true);
    expect((await managerCtx.request.get(`/api/v1/handbook/images/${rbacViewLightFile}`, { headers: managerHeaders })).status()).toBe(200);
    expect((await managerCtx.request.get(`/api/v1/handbook/images/${rbacSuperAdminLightFile}`, { headers: managerHeaders })).status()).toBe(403);
    expect((await managerCtx.request.get(`/api/v1/handbook/images/${rbacSuperAdminDarkFile}`, { headers: managerHeaders })).status()).toBe(403);
    expect((await managerCtx.request.get(`/api/v1/handbook/images/${payrollLightFile}`, { headers: managerHeaders })).status()).toBe(200);

    const managerPage = await managerCtx.newPage();
    await managerPage.goto('/handbook');
    await managerPage.getByRole('textbox', { name: 'Tìm trong hướng dẫn' }).fill('thu hồi phiên của tài khoản khác');
    await expect(managerPage.getByText('Không tìm thấy bài phù hợp.')).toBeVisible();
    await managerPage.goto('/handbook/rbac');
    await expect(managerPage.getByRole('heading', { name: 'Xem danh sách tài khoản', exact: true })).toBeVisible();
    await expect(managerPage.getByRole('heading', { name: 'Xem và thu hồi phiên của tài khoản khác', exact: true })).toHaveCount(0);

    // 4. Role 2: Partial-permission staff (thungan downgraded to pos.view, upgraded live, then revoked live)
    const original = UserPermissionsSchema.parse(cashierAuth.user.permissions);
    const setPermissions = async (permissions: UserPermissions) => {
      const result = await superAdminCtx.request.put(
        `/api/v1/users/${cashierAuth.user.id}/permissions`,
        { headers: superHeaders, data: { permissions } },
      );
      expect(result.ok(), 'Updates isolated cashier permissions').toBe(true);
    };

    const viewOnly = UserPermissionsSchema.parse({
      ...UserPermissionsSchema.parse({}),
      pos: { view: true },
    });
    const withCheckout: UserPermissions = { ...viewOnly, pos: { ...viewOnly.pos, checkout: true } };
    const imageStatus = async (file: string) =>
      (await cashierCtx.request.get(`/api/v1/handbook/images/${file}`, { headers: cashierHeaders })).status();
    const checkCheckoutVariantImages = async (status: number) => {
      for (const file of [
        protectedCheckoutImage.file,
        protectedCheckoutImage.darkFile!,
        protectedNarrowCheckoutFile,
        'guide-pos-narrow-split-checkout-entry-dark.webp',
        'guide-pos-checkout-touch-option.webp',
        'guide-pos-checkout-touch-option-dark.webp',
        protectedTouchRemainingFile,
        'guide-pos-touch-split-remaining-dark.webp',
      ]) {
        expect(await imageStatus(file), `cashier ${file} -> ${status}`).toBe(status);
      }
    };

    try {
      await setPermissions(viewOnly);
      const cashierCatalogRes = await cashierCtx.request.get('/api/v1/handbook', { headers: cashierHeaders });
      const cashierCatalog = (await cashierCatalogRes.json()) as HandbookArticle[];
      expect(cashierCatalog.length).toBeLessThan(managerCatalog.length);
      expect(cashierCatalog.some((a) => a.id === 'payroll')).toBe(false);
      expect(cashierCatalog.some((a) => a.id === 'rbac')).toBe(false);

      const page = await cashierCtx.newPage();
      let subscribedToPermissions = false;
      page.on('websocket', (socket) => {
        if (!new URL(socket.url()).pathname.startsWith('/socket.io')) return;
        socket.on('framereceived', ({ payload }) => {
          if (typeof payload === 'string' && payload.startsWith('40/pos,')) {
            subscribedToPermissions = true;
          }
        });
      });

      // Open direct anchor to forbidden section -> only permitted section renders
      await page.goto(`/handbook/${splitArticle.id}#muc-thu-tien-cho-phan-da-chon`);
      await expect(page.getByRole('heading', { name: provisionalSection.title, exact: true })).toBeVisible();
      await expect(page.getByRole('heading', { name: checkoutSection.title, exact: true })).toHaveCount(0);

      // Permitted provisional base + narrow + touch images return 200; forbidden checkout/payroll/rbac return 403
      expect(await imageStatus(provisionalFile)).toBe(200);
      expect(await imageStatus('guide-pos-split-provisional-dialog-dark.webp')).toBe(200);
      expect(await imageStatus(narrowProvisionalFile)).toBe(200);
      expect(await imageStatus('guide-pos-narrow-split-provisional-entry-dark.webp')).toBe(200);
      expect(await imageStatus('guide-pos-provisional-touch-option.webp')).toBe(200);
      expect(await imageStatus('guide-pos-provisional-touch-option-dark.webp')).toBe(200);
      expect(await imageStatus(payrollLightFile)).toBe(403);
      expect(await imageStatus(payrollDarkFile)).toBe(403);
      expect(await imageStatus(rbacViewLightFile)).toBe(403);
      expect(await imageStatus(rbacSuperAdminLightFile)).toBe(403);
      await checkCheckoutVariantImages(403);
      await expect.poll(() => subscribedToPermissions).toBe(true);

      // Grant pos.checkout live -> section + checkout images (all surfaces) become available immediately
      await setPermissions(withCheckout);
      await expect(page.getByRole('heading', { name: checkoutSection.title, exact: true })).toBeVisible();
      await checkCheckoutVariantImages(200);

      // Zoom the protected checkout figure (cashier context is 390x844 mobile -> narrow variant)
      const figure = page.locator('figure').filter({
        has: page.getByText(protectedNarrowCheckoutImage.alt, { exact: true }),
      });
      await figure.scrollIntoViewIfNeeded();
      await figure.getByRole('button', { name: `Phóng to ảnh. ${protectedNarrowCheckoutImage.alt}`, exact: true }).click();
      const zoomed = page.getByRole('dialog', { name: protectedNarrowCheckoutImage.alt, exact: true });
      await expect(zoomed).toBeVisible();

      // Revoke pos.checkout live while article & zoomed lightbox are open -> immediately closes & hides!
      await setPermissions(viewOnly);
      await expect(zoomed).toHaveCount(0);
      await expect(page.getByRole('heading', { name: checkoutSection.title, exact: true })).toHaveCount(0);
      await expect(page.getByRole('heading', { name: provisionalSection.title, exact: true })).toBeVisible();
      await checkCheckoutVariantImages(403);

      // Verify search & direct URL hide restricted articles
      await page.getByRole('link', { name: 'Về mục lục' }).click();
      await page.getByRole('textbox', { name: 'Tìm trong hướng dẫn' }).fill('Bảng tính lương');
      await expect(page.getByText('Không tìm thấy bài phù hợp.')).toBeVisible();
      await page.goto('/handbook/payroll');
      await expect(page.getByRole('heading', { name: 'Bài hướng dẫn không khả dụng' })).toBeVisible();
      await expect(page.locator('article')).toHaveCount(0);
    } finally {
      await setPermissions(original);
    }
  } finally {
    await Promise.all([anon.close(), superAdminCtx.close(), managerCtx.close(), cashierCtx.close()]);
  }
});
