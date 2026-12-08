import {
  HandbookSurface,
  SocketEvents,
  UserPermissionsSchema,
  type HandbookArticle,
} from '@fnb/shared';
import { expect, test, type Page, type WebSocketRoute } from '@playwright/test';
import { MOCK_SUPER_ADMIN, setupMockApi } from './fixtures/api-mock';

const ONE_PIXEL_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aQYQAAAAASUVORK5CYII=',
  'base64',
);

const splitPilotArticle: HandbookArticle = {
  id: 'tam-tinh-va-thanh-toan-tach-mon',
  kind: 'workflow',
  title: 'Xử lý đơn theo phần món',
  summary: 'Chọn phần món, kiểm tra số lượng và số tiền trong đơn tại quầy.',
  sections: [
    {
      anchor: 'muc-tam-tinh-theo-phan-mon',
      title: 'Tạm tính theo phần món',
      paragraphs: [
        'Đơn phải đang phục vụ. Ví dụ Bàn 04 có hai Coca 30.000 đ, tách tạm tính một phần 15.000 đ.',
      ],
      steps: [
        'Trên màn rộng, bấm In tạm tính (QR) rồi chọn Tách đơn (Chọn từng món).',
        'Chọn số lượng cần tách và kiểm tra tổng 15.000 đ.',
      ],
      images: [
        {
          file: 'wide-provisional.webp',
          darkFile: 'wide-provisional-dark.webp',
          alt: 'Mở tạm tính tách món trên màn rộng',
          caption: 'Chọn Tách đơn (Chọn từng món) trong menu In tạm tính (QR).',
          afterStep: 1,
        },
        {
          file: 'shared-dialog.webp',
          darkFile: 'shared-dialog-dark.webp',
          alt: 'Chọn số lượng tách món',
          caption: 'Đối chiếu chỉ số 1/2 và tổng tiền 15.000 đ.',
          afterStep: 2,
        },
      ],
      variants: {
        'desktop-narrow': {
          steps: [
            'Trên màn hẹp (< 820 px), mở thẻ Đơn rồi bấm Tạm tính QR → Tách đơn (Chọn từng món).',
            'Chọn số lượng cần tách và kiểm tra tổng 15.000 đ.',
          ],
          images: [
            {
              file: 'narrow-provisional.webp',
              darkFile: 'narrow-provisional-dark.webp',
              alt: 'Mở tạm tính tách món trên màn hẹp',
              caption: 'Trong thẻ Đơn, bấm Tạm tính QR rồi chọn Tách đơn.',
              afterStep: 1,
            },
            {
              file: 'shared-dialog.webp',
              darkFile: 'shared-dialog-dark.webp',
              alt: 'Chọn số lượng tách món',
              caption: 'Đối chiếu chỉ số 1/2 và tổng tiền 15.000 đ.',
              afterStep: 2,
            },
          ],
        },
        touch: {
          steps: [
            'Trên POS cảm ứng, bấm Thêm… rồi chọn Tạm tính tách món.',
            'Chọn số lượng cần tách và kiểm tra tổng 15.000 đ.',
          ],
          images: [
            {
              file: 'touch-provisional.webp',
              darkFile: 'touch-provisional-dark.webp',
              alt: 'Mở tạm tính tách món trên POS cảm ứng',
              caption: 'Trong Thêm…, chọn Tạm tính tách món.',
              afterStep: 1,
            },
            {
              file: 'shared-dialog.webp',
              darkFile: 'shared-dialog-dark.webp',
              alt: 'Chọn số lượng tách món',
              caption: 'Đối chiếu chỉ số 1/2 và tổng tiền 15.000 đ.',
              afterStep: 2,
            },
          ],
        },
      },
    },
    {
      anchor: 'muc-thu-tien-cho-phan-da-chon',
      title: 'Thu tiền cho phần đã chọn',
      paragraphs: [
        'Thu riêng một phần giữ đơn gốc Đang phục vụ và bàn có khách.',
        'Đoạn văn bản bổ sung để tạo khoảng cuộn dọc rõ rệt giữa mục đầu và mục cuối trên các màn hình kiểm thử.',
        'Kiểm tra tổng số tiền thực nhận và phương thức thanh toán trước khi bấm xác nhận.',
        'Khi thu hết phần còn lại, hệ thống đóng đơn gốc sang Đã thanh toán và trả bàn về Trống.',
      ],
      steps: [
        'Mở Thanh toán rồi chọn Tách đơn (Chọn từng món).',
        'Xác nhận thanh toán phần đã chọn và kiểm đơn còn lại.',
      ],
      images: [
        {
          file: 'wide-checkout-below.webp',
          darkFile: 'wide-checkout-below-dark.webp',
          alt: 'Xác nhận thanh toán tách món',
          caption: 'Kiểm tra tổng 15.000 đ trước khi xác nhận.',
          afterStep: 2,
        },
      ],
      variants: {
        'desktop-narrow': {
          steps: [
            'Trong thẻ Đơn màn hẹp, bấm Thanh toán rồi chọn Tách đơn (Chọn từng món).',
            'Xác nhận phần chọn và bấm ← Bàn kiểm tra trạng thái bàn.',
          ],
          images: [
            {
              file: 'narrow-checkout-below.webp',
              darkFile: 'narrow-checkout-below-dark.webp',
              alt: 'Xác nhận thanh toán tách món màn hẹp',
              caption: 'Kiểm tra phần còn lại trên thẻ Đơn.',
              afterStep: 2,
            },
          ],
        },
        touch: {
          steps: [
            'Trên POS cảm ứng, bấm Thêm… rồi chọn Thanh toán tách món.',
            'Xác nhận phần chọn; khi hết món màn tự quay về sơ đồ.',
          ],
          images: [
            {
              file: 'touch-checkout-below.webp',
              darkFile: 'touch-checkout-below-dark.webp',
              alt: 'Xác nhận thanh toán tách món POS cảm ứng',
              caption: 'Kiểm tra giỏ còn lại ở cột phải POS cảm ứng.',
              afterStep: 2,
            },
          ],
        },
      },
    },
  ],
  related: ['in-tam-tinh'],
};

const article: HandbookArticle = {
  id: 'in-tam-tinh',
  kind: 'module',
  title: 'In tạm tính',
  summary: 'Kiểm tra tiền khi bàn đang phục vụ.',
  sections: [{
    anchor: 'muc-trang-thai-cua-ban',
    title: 'Trạng thái của bàn',
    paragraphs: ['Bàn vẫn đang phục vụ sau khi in tạm tính.'],
    images: [{
      file: 'table.webp',
      darkFile: 'table-dark.webp',
      alt: 'Bàn đang phục vụ',
      caption: 'Trạng thái sau khi in tạm tính',
    }],
    variants: {
      touch: {
        availabilityNote: 'Thao tác quản lý bàn vật lý chỉ có trên POS thường.',
      },
    },
  }],
  related: ['tam-tinh-va-thanh-toan-tach-mon'],
};

const workflow: HandbookArticle = {
  id: 'thu-tien',
  kind: 'workflow',
  title: 'Thu tiền một bàn',
  summary: 'Mở đơn và xác nhận thanh toán.',
  sections: [{
    title: 'Tìm bàn',
    paragraphs: [],
    steps: ['Mở bàn đang phục vụ.', 'Kiểm tra tổng tiền trước khi xác nhận.'],
    images: [{
      file: 'table.webp',
      darkFile: 'table-dark.webp',
      alt: 'Bàn đã mở',
      caption: 'Kết quả sau bước mở bàn',
      afterStep: 1,
    }],
  }],
  related: [article.id],
};

async function mockCatalog(
  page: Page,
  readArticles: () => HandbookArticle[] | Promise<HandbookArticle[]> = () => [
    article,
    workflow,
    splitPilotArticle,
  ],
  onImageRequest?: (filename: string) => void,
) {
  await page.route('**/api/v1/handbook', async (route) => {
    expect(route.request().headers().authorization).toMatch(/^Bearer /);
    return route.fulfill({ json: await readArticles() });
  });
  await page.route(/\/api\/v1\/handbook\/images\/[a-z0-9-]+\.(?:png|webp)$/, (route) => {
    expect(route.request().headers().authorization).toMatch(/^Bearer /);
    const filename = new URL(route.request().url()).pathname.split('/').pop() ?? '';
    onImageRequest?.(filename);
    return route.fulfill({
      contentType: filename.endsWith('.webp') ? 'image/webp' : 'image/png',
      body: ONE_PIXEL_PNG,
    });
  });
}

async function setTheme(page: Page, theme: 'light' | 'dark') {
  await page.getByRole('button', { name: 'Tuỳ chỉnh giao diện Sáng/Tối và màu sắc' }).first().click();
  await page.getByTestId(`personal-theme-mode-${theme}`).click();
  await page.keyboard.press('Escape');
  if (theme === 'dark') {
    await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  } else {
    await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);
  }
}

async function assertNoHorizontalOverflow(page: Page, contextLabel: string) {
  const metrics = await page.evaluate(() => {
    const main = document.querySelector('main');
    const docOverflow = document.documentElement.scrollWidth - document.documentElement.clientWidth;
    const mainOverflow = main ? main.scrollWidth - main.clientWidth : 0;
    return { docOverflow, mainOverflow, innerWidth: window.innerWidth };
  });
  expect(metrics.docOverflow, `${contextLabel} doc overflow`).toBeLessThanOrEqual(1);
  expect(metrics.mainOverflow, `${contextLabel} main overflow`).toBeLessThanOrEqual(1);
}

const MATRIX_VIEWPORTS = [
  // Điện thoại dọc
  { group: 'phone-portrait', name: '320x568', width: 320, height: 568, isMobile: true, hasTouch: true, expectedAuto: HandbookSurface.DESKTOP_NARROW },
  { group: 'phone-portrait', name: '360x800', width: 360, height: 800, isMobile: true, hasTouch: true, expectedAuto: HandbookSurface.DESKTOP_NARROW },
  { group: 'phone-portrait', name: '390x844', width: 390, height: 844, isMobile: true, hasTouch: true, expectedAuto: HandbookSurface.DESKTOP_NARROW },
  { group: 'phone-portrait', name: '430x932', width: 430, height: 932, isMobile: true, hasTouch: true, expectedAuto: HandbookSurface.DESKTOP_NARROW },
  // Điện thoại ngang
  { group: 'phone-landscape', name: '844x390', width: 844, height: 390, isMobile: true, hasTouch: true, expectedAuto: HandbookSurface.DESKTOP_WIDE },
  // Máy tính bảng dọc
  { group: 'tablet-portrait', name: '768x1024', width: 768, height: 1024, isMobile: false, hasTouch: true, expectedAuto: HandbookSurface.DESKTOP_NARROW },
  { group: 'tablet-portrait', name: '820x1180', width: 820, height: 1180, isMobile: false, hasTouch: true, expectedAuto: HandbookSurface.DESKTOP_WIDE },
  // Máy tính bảng ngang
  { group: 'tablet-landscape', name: '1024x768', width: 1024, height: 768, isMobile: false, hasTouch: true, expectedAuto: HandbookSurface.DESKTOP_WIDE },
  { group: 'tablet-landscape', name: '1180x820', width: 1180, height: 820, isMobile: false, hasTouch: true, expectedAuto: HandbookSurface.DESKTOP_WIDE },
  // Máy tính
  { group: 'desktop', name: '1366x768', width: 1366, height: 768, isMobile: false, hasTouch: false, expectedAuto: HandbookSurface.DESKTOP_WIDE },
  { group: 'desktop', name: '1440x900', width: 1440, height: 900, isMobile: false, hasTouch: false, expectedAuto: HandbookSurface.DESKTOP_WIDE },
  { group: 'desktop', name: '1920x1080', width: 1920, height: 1080, isMobile: false, hasTouch: false, expectedAuto: HandbookSurface.DESKTOP_WIDE },
] as const;

test('responsive matrix across all 12 phone/tablet/desktop viewports in light and dark mode', async ({ browser, baseURL }, testInfo) => {
  // Run full 12-viewport x 2-theme matrix once on Chromium and once on WebKit to avoid 3x redundant WebKit runs
  test.skip(
    testInfo.project.name === 'webkit-mobile' || testInfo.project.name === 'webkit-tablet',
    'Full 12-viewport matrix runs on chromium-desktop and webkit-desktop.',
  );
  test.setTimeout(180_000);

  for (const vp of MATRIX_VIEWPORTS) {
    const context = await browser.newContext({
      baseURL,
      viewport: { width: vp.width, height: vp.height },
      hasTouch: vp.hasTouch,
      isMobile: vp.isMobile,
    });
    const page = await context.newPage();
    try {
      await setupMockApi(page);
      await mockCatalog(page);

      for (const theme of ['light', 'dark'] as const) {
        await page.goto('/handbook');
        await setTheme(page, theme);
        await expect(page.getByRole('heading', { name: 'Hướng dẫn sử dụng' })).toBeVisible();
        await expect(page.getByTestId('handbook-surface-selector')).toHaveCount(0);
        await expect(page.getByTestId('handbook-sticky-surface-bar')).toHaveCount(0);
        await expect(page.getByTestId('handbook-switch-supported-surface')).toHaveCount(0);
        await expect(page.getByTestId('handbook-root')).toHaveAttribute('data-active-surface', vp.expectedAuto);
        await expect(page.getByRole('textbox', { name: 'Tìm trong hướng dẫn' })).toBeVisible();
        await assertNoHorizontalOverflow(page, `${vp.name}/${theme}/index`);

        await page.goto('/handbook/tam-tinh-va-thanh-toan-tach-mon');
        await expect(page.getByRole('heading', { name: 'Xử lý đơn theo phần món', level: 1 })).toBeVisible();
        await expect(page.getByTestId('handbook-root')).toHaveAttribute('data-active-surface', vp.expectedAuto);
        await expect(page.locator('article ol > li > p').first()).toBeVisible();
        const firstFigure = page.locator('article figure').first();
        await firstFigure.scrollIntoViewIfNeeded();
        await expect(firstFigure.locator('figcaption')).toHaveCSS('text-align', 'center');
        await expect(firstFigure.locator('img')).toHaveJSProperty('naturalWidth', 1);
        await assertNoHorizontalOverflow(page, `${vp.name}/${theme}/article`);
      }
    } finally {
      await context.close();
    }
  }
});

test('verifies exact 767/768, 819/820 width boundaries and 640/641 Touch POS height action bar', async ({ page }) => {
  await setupMockApi(page);
  await mockCatalog(page);

  // 1. Desktop POS boundary: 819px (narrow) vs 820px (wide)
  await page.setViewportSize({ width: 819, height: 800 });
  await page.goto('/handbook/tam-tinh-va-thanh-toan-tach-mon');
  await expect(page.getByTestId('handbook-root')).toHaveAttribute('data-active-surface', HandbookSurface.DESKTOP_NARROW);
  await expect(page.locator('article ol > li > p').getByText(/Trên màn hẹp.*Tạm tính QR/)).toBeVisible();

  await page.setViewportSize({ width: 820, height: 800 });
  await expect(page.getByTestId('handbook-root')).toHaveAttribute('data-active-surface', HandbookSurface.DESKTOP_WIDE);
  await expect(page.locator('article ol > li > p').getByText(/Trên màn rộng, bấm In tạm tính/)).toBeVisible();

  // 2. Touch device-mode boundary: 767px (falls back to narrow because Touch Shell blocks < 768px) vs 768px (touch)
  await page.evaluate(() => localStorage.setItem('fnb-pos-device-mode', 'touch'));
  await page.setViewportSize({ width: 767, height: 800 });
  await page.reload();
  await expect(page.getByTestId('handbook-root')).toHaveAttribute('data-active-surface', HandbookSurface.DESKTOP_NARROW);

  await page.setViewportSize({ width: 768, height: 800 });
  await expect(page.getByTestId('handbook-root')).toHaveAttribute('data-active-surface', HandbookSurface.TOUCH);
  await expect(page.locator('article ol > li > p').getByText(/Trên POS cảm ứng, bấm Thêm… rồi chọn Tạm tính tách món/)).toBeVisible();

  // 3. Touch short-screen height boundary: 640px (short) vs 641px (tall) on handbook root attribute
  await page.setViewportSize({ width: 1024, height: 640 });
  await expect(page.getByTestId('handbook-root')).toHaveAttribute('data-touch-short', 'true');

  await page.setViewportSize({ width: 1024, height: 641 });
  await expect(page.getByTestId('handbook-root')).toHaveAttribute('data-touch-short', 'false');

  // 4. Verify REAL Touch POS screen action bar at 640px vs 641px height (via mocked serving order on /pos/touch)
  await page.goto('/pos/touch');
  await expect(page.getByTestId('pos-touch-screen')).toBeVisible();
  const occupiedCard = page.getByTestId('touch-table-card-1');
  await expect(occupiedCard).toBeVisible();
  await occupiedCard.click();
  await expect(page.getByTestId('touch-cart-panel')).toBeVisible();
  // At 641px height: Đổi/Gộp bàn and Giảm giá are directly on the action bar
  await expect(page.getByTestId('touch-table-action')).toBeVisible();
  await expect(page.getByTestId('touch-open-discount')).toBeVisible();
  // At 640px height: Đổi/Gộp bàn and Giảm giá move inside Thêm…
  await page.waitForTimeout(150);
  await page.evaluate(async () => {
    if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
  });
  await page.waitForFunction(() => !document.fullscreenElement).catch(() => {});
  await page.waitForTimeout(100);
  await page.setViewportSize({ width: 1024, height: 640 });
  await expect(page.getByTestId('touch-table-action')).toHaveCount(0);
  await expect(page.getByTestId('touch-open-discount')).toHaveCount(0);
  await page.getByTestId('touch-more-actions').click();
  const sheet = page.getByTestId('touch-more-sheet');
  await expect(sheet.getByTestId('touch-sheet-action-table-action')).toBeVisible();
  await expect(sheet.getByTestId('touch-sheet-action-discount')).toBeVisible();
  await expect(sheet.getByTestId('touch-sheet-action-split-provisional')).toBeVisible();
  await expect(sheet.getByTestId('touch-sheet-action-split-checkout')).toBeVisible();
});

test('handles rotation while reading and mobile soft-keyboard search cleanly', async ({ page }) => {
  await setupMockApi(page);
  await mockCatalog(page);

  // Start portrait phone (390x844) -> auto = desktop-narrow
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/handbook/tam-tinh-va-thanh-toan-tach-mon');
  await expect(page.getByTestId('handbook-root')).toHaveAttribute('data-active-surface', HandbookSurface.DESKTOP_NARROW);

  // Rotate to landscape phone (844x390) while reading -> auto switches to desktop-wide cleanly
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(page.getByTestId('handbook-root')).toHaveAttribute('data-active-surface', HandbookSurface.DESKTOP_WIDE);
  await assertNoHorizontalOverflow(page, 'rotated-844x390');

  // Rotate back to portrait & test mobile keyboard open during search (height shrinks to 440px)
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('link', { name: 'Về mục lục' }).click();
  await page.getByRole('button', { name: 'Theo công việc' }).click();
  const searchInput = page.getByRole('textbox', { name: 'Tìm trong hướng dẫn' });
  await searchInput.click();
  await page.setViewportSize({ width: 390, height: 440 });
  await searchInput.fill('phan mon');
  await expect(searchInput).toBeVisible();
  await expect(page.getByRole('link', { name: /Xử lý đơn theo phần món/ })).toBeVisible();
  await assertNoHorizontalOverflow(page, 'keyboard-open-390x440');
  await page.getByRole('button', { name: 'Xoá từ khoá tìm kiếm' }).click();
  await expect(searchInput).toHaveValue('');
});

test('renders fixedSurface touch articles at touch size on mobile without overflow and zooms/pans images', async ({ page }) => {
  await setupMockApi(page);
  const touchOnlyArticle: HandbookArticle = {
    id: 'pos-touch',
    kind: 'module',
    title: 'POS cảm ứng',
    fixedSurface: HandbookSurface.TOUCH,
    summary: 'Tài liệu riêng cho màn POS cảm ứng luôn giữ kích thước chuẩn cảm ứng.',
    sections: [
      {
        title: 'Sơ đồ 4 thẻ trên POS cảm ứng',
        fixedSurface: HandbookSurface.TOUCH,
        paragraphs: ['Màn POS cảm ứng dùng bố cục chạm tối ưu >= 768 px.'],
        images: [
          {
            file: 'touch-fixed.webp',
            darkFile: 'touch-fixed-dark.webp',
            width: 1024,
            height: 768,
            alt: 'Màn POS cảm ứng 1024x768',
            caption: 'Hiển thị đầy đủ kích thước POS cảm ứng ngay cả khi đọc từ điện thoại.',
          },
        ],
      },
    ],
    related: ['in-tam-tinh'],
  };
  await mockCatalog(page, () => [article, workflow, splitPilotArticle, touchOnlyArticle]);
  await page.setViewportSize({ width: 390, height: 844 });

  // Open direct anchor URL on mobile -> auto desktop-narrow, no manual surface switcher
  await page.goto('/handbook/tam-tinh-va-thanh-toan-tach-mon#muc-thu-tien-cho-phan-da-chon');
  await expect(page.locator('#muc-thu-tien-cho-phan-da-chon')).toBeVisible();
  await expect(page.getByTestId('handbook-root')).toHaveAttribute('data-active-surface', HandbookSurface.DESKTOP_NARROW);
  await expect(page.getByTestId('handbook-surface-selector')).toHaveCount(0);

  // Open fixedSurface=touch article on 390x844 mobile -> stays at Touch without horizontal overflow!
  await page.goto('/handbook/pos-touch');
  await expect(page.getByRole('heading', { name: 'POS cảm ứng', level: 1 })).toBeVisible();
  await expect(page.getByTestId('handbook-root')).toHaveAttribute('data-active-surface', HandbookSurface.TOUCH);
  await expect(page.locator('#handbook-article')).toHaveAttribute('data-active-surface', HandbookSurface.TOUCH);
  await expect(page.locator('[data-image-file="touch-fixed.webp"]')).toBeVisible();
  await assertNoHorizontalOverflow(page, 'mobile-pos-touch-fixed-surface');

  // Navigate back to regular article -> automatically returns to desktop-narrow at 390px
  await page.getByRole('link', { name: 'In tạm tính' }).click();
  await expect(page.getByRole('heading', { name: 'In tạm tính', level: 1 })).toBeVisible();
  await expect(page.getByTestId('handbook-root')).toHaveAttribute('data-active-surface', HandbookSurface.DESKTOP_NARROW);
  await expect(page.getByTestId('handbook-availability-note')).toHaveCount(0);

  // Open image zoom dialog on mobile, zoom in, drag/pan, reset, and close
  const figure = page.locator('article figure').first();
  await figure.scrollIntoViewIfNeeded();
  await expect(figure.locator('img')).toHaveJSProperty('naturalWidth', 1);
  await figure.getByRole('button', { name: /Phóng to ảnh/ }).click();

  const dialog = page.getByTestId('handbook-image-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId('handbook-zoom-level')).toHaveText('100%');
  await dialog.getByTestId('handbook-zoom-in').click();
  await dialog.getByTestId('handbook-zoom-in').click();
  await expect(dialog.getByTestId('handbook-zoom-level')).toHaveText('200%');
  await expect(dialog.getByTestId('handbook-zoom-image')).toHaveAttribute('data-scale', '2');

  // Drag/pan inside zoom viewport
  const zoomViewport = dialog.getByTestId('handbook-zoom-viewport');
  const box = await zoomViewport.boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await page.mouse.down();
  await page.mouse.move(box!.x + box!.width / 2 + 60, box!.y + box!.height / 2 + 40);
  await page.mouse.up();
  await expect(dialog.getByTestId('handbook-zoom-image')).toHaveAttribute('data-offset-x', '60');
  await expect(dialog.getByTestId('handbook-zoom-image')).toHaveAttribute('data-offset-y', '40');

  await dialog.getByTestId('handbook-zoom-reset').click();
  await expect(dialog.getByTestId('handbook-zoom-level')).toHaveText('100%');
  await dialog.getByRole('button', { name: 'Đóng' }).click();
  await expect(dialog).toHaveCount(0);
});

test('never preloads off-screen, opposite-theme, or unselected-surface images', async ({ page }) => {
  await setupMockApi(page);
  const requested: string[] = [];

  // Long article with huge top text so section 2 image is well below the fold
  const lazyArticle: HandbookArticle = {
    ...splitPilotArticle,
    related: undefined,
    sections: [
      {
        ...splitPilotArticle.sections[0]!,
        paragraphs: Array.from({ length: 12 }, (_, idx) => `Đoạn nội dung trên màn hình số ${idx + 1} để kiểm tra vùng cuộn ảnh.`),
      },
      {
        ...splitPilotArticle.sections[1]!,
        paragraphs: Array.from({ length: 14 }, (_, idx) => `Đoạn nội dung kéo dài số ${idx + 1} giúp ảnh mục hai nằm ngoài khung nhìn ban đầu.`),
      },
    ],
  };

  await mockCatalog(page, () => [lazyArticle], (file) => requested.push(file));
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/handbook/tam-tinh-va-thanh-toan-tach-mon');
  await setTheme(page, 'light');
  requested.length = 0;

  // Reload in light mode at desktop-wide (1366x768)
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Xử lý đơn theo phần món', level: 1 })).toBeVisible();
  await page.waitForTimeout(350);

  // Off-screen section 2 image MUST NOT be preloaded
  expect(requested).not.toContain('wide-checkout-below.webp');
  // Opposite-theme dark images MUST NOT be requested
  expect(requested.some((f) => f.includes('-dark.'))).toBe(false);
  // Unselected surface images (narrow / touch) MUST NOT be requested
  expect(requested.some((f) => f.startsWith('narrow-') || f.startsWith('touch-'))).toBe(false);

  // Now scroll section 2 figure into view -> loads ONLY wide light image!
  const bottomFigure = page.locator('#muc-thu-tien-cho-phan-da-chon figure').first();
  await bottomFigure.scrollIntoViewIfNeeded();
  await expect(bottomFigure.locator('img')).toHaveJSProperty('naturalWidth', 1);
  expect(requested).toContain('wide-checkout-below.webp');
  expect(requested).not.toContain('wide-checkout-below-dark.webp');
  expect(requested).not.toContain('touch-checkout-below.webp');

  // Switch device mode automatically to Touch at 1024x768 -> loads touch image without loading narrow
  await page.evaluate(() => localStorage.setItem('fnb-pos-device-mode', 'touch'));
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.reload();
  await expect(page.getByTestId('handbook-root')).toHaveAttribute('data-active-surface', HandbookSurface.TOUCH);
  const touchFigure = page.locator('#muc-thu-tien-cho-phan-da-chon figure').first();
  await touchFigure.scrollIntoViewIfNeeded();
  await expect(touchFigure.locator('img')).toHaveJSProperty('naturalWidth', 1);
  expect(requested).toContain('touch-checkout-below.webp');
  expect(requested.some((f) => f.startsWith('narrow-'))).toBe(false);
});

test('staff can use both indexes and open a permitted section directly', async ({ page }) => {
  await setupMockApi(page);
  await page.route(/\/api\/v1\/auth\/(refresh|me)$/, (route) => route.fulfill({
    json: {
      accessToken: 'handbook-staff',
      user: {
        ...MOCK_SUPER_ADMIN, isSuperAdmin: false,
        permissions: UserPermissionsSchema.parse({ pos: { view: true, checkout: true } }),
      },
    },
  }));
  await mockCatalog(page);
  await page.goto('/handbook');
  await expect(page.getByRole('heading', { name: 'Hướng dẫn sử dụng' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Tìm trong hướng dẫn' }).fill('tam tinh');
  await expect(page.getByRole('link', { name: /In tạm tính/ })).toBeVisible();
  await page.getByRole('textbox', { name: 'Tìm trong hướng dẫn' }).clear();
  await page.getByRole('button', { name: 'Theo công việc' }).click();
  await page.getByRole('link', { name: /Thu tiền một bàn/ }).click();
  await expect(page.getByText('Mở bàn đang phục vụ.', { exact: true })).toBeVisible();
  const steps = page.locator('article ol > li');
  await expect(steps.nth(0).locator('figcaption')).toContainText('Kết quả sau bước mở bàn');
  await expect(steps.nth(0).getByRole('img', { name: 'Bàn đã mở' })).toHaveJSProperty('naturalWidth', 1);
  await expect(steps.nth(1).locator('figure')).toHaveCount(0);
  await page.getByRole('link', { name: 'In tạm tính' }).click();
  await expect(page.getByRole('heading', { name: 'Trạng thái của bàn' })).toBeVisible();
  await page.goto('/handbook/in-tam-tinh#muc-trang-thai-cua-ban');
  await expect(page.getByText('Bàn vẫn đang phục vụ sau khi in tạm tính.', { exact: true })).toBeVisible();
  await page.locator('article figure').scrollIntoViewIfNeeded();
  await expect(page.getByRole('img', { name: 'Bàn đang phục vụ' })).toHaveJSProperty('naturalWidth', 1);
  await page.getByRole('button', { name: 'Phóng to ảnh. Bàn đang phục vụ' }).click();
  await expect(page.getByRole('dialog', { name: 'Bàn đang phục vụ' })).toBeVisible();
});

for (const clientKnowsGrant of [true, false]) {
  test(`hides restricted material after a permission event when the client ${clientKnowsGrant ? 'knows' : 'missed'} the previous grant`, async ({ page }) => {
    await setupMockApi(page);
    const user = {
      ...MOCK_SUPER_ADMIN,
      isSuperAdmin: false,
      permissions: UserPermissionsSchema.parse({ pos: { view: true, checkout: clientKnowsGrant } }),
    };
    await page.route(/\/api\/v1\/auth\/(refresh|me)$/, (route) =>
      route.fulfill({ json: { accessToken: 'handbook-staff', user } }),
    );

    const baseArticle: HandbookArticle = { ...article, related: undefined };
    const checkoutGuide: HandbookArticle = {
      id: 'thanh-toan',
      kind: 'module',
      title: 'Đối soát tiền đã thu',
      summary: 'Duyệt thanh toán cuối ca.',
      sections: [{ title: 'Chốt số tiền', paragraphs: ['Kiểm tra doanh thu.'] }],
    };
    const completeWorkflow: HandbookArticle = {
      ...workflow,
      related: [baseArticle.id, checkoutGuide.id],
      sections: [
        { ...workflow.sections[0]!, anchor: 'muc-mo-ban' },
        {
          anchor: 'muc-xac-nhan',
          title: 'Xác nhận thanh toán',
          paragraphs: ['Thực hiện chốt khoản tiền trên máy.'],
          images: [{
            file: 'checkout.webp',
            darkFile: 'checkout-dark.webp',
            alt: 'Ảnh xác nhận số tiền',
            caption: 'Số tiền hiển thị trước khi xác nhận',
          }],
        },
      ],
    };
    let reduced = false;
    const responseGate = Promise.withResolvers<void>();
    await mockCatalog(page, async () => {
      if (!reduced) return [baseArticle, completeWorkflow, checkoutGuide];
      await responseGate.promise;
      return [baseArticle, { ...workflow, related: [baseArticle.id], sections: [{ ...workflow.sections[0]!, anchor: 'muc-mo-ban' }] }];
    });

    let accountSocket: WebSocketRoute | undefined;
    await page.routeWebSocket('**/socket.io/**', (socket) => {
      socket.onMessage((message) => {
        if (typeof message !== 'string') return;
        if (message.startsWith('40/pos,')) {
          accountSocket = socket;
          socket.send('40/pos,{"sid":"handbook-account"}');
        }
        if (message === '2') socket.send('3');
      });
      socket.send('0{"sid":"handbook","upgrades":[],"pingInterval":25000,"pingTimeout":20000,"maxPayload":1000000}');
    });

    await page.goto('/handbook/thu-tien#muc-mo-ban');
    await expect(page.locator('#muc-mo-ban')).toBeVisible();
    await expect(page.getByRole('link', { name: checkoutGuide.title })).toBeVisible();
    const restrictedFigure = page.locator('#muc-xac-nhan figure');
    await restrictedFigure.scrollIntoViewIfNeeded();
    await expect(restrictedFigure.locator('img')).toHaveJSProperty('naturalWidth', 1);
    await page.getByRole('button', { name: 'Phóng to ảnh. Ảnh xác nhận số tiền' }).click();
    const zoomedImage = page.getByRole('dialog', { name: 'Ảnh xác nhận số tiền' });
    await expect(zoomedImage).toBeVisible();
    await expect.poll(() => Boolean(accountSocket)).toBe(true);

    try {
      const refresh = page.waitForRequest('**/api/v1/handbook');
      reduced = true;
      accountSocket!.send(`42/pos,${JSON.stringify([
        SocketEvents.PERMISSIONS_UPDATED,
        { userId: user.id, permissions: UserPermissionsSchema.parse({ pos: { view: true } }), updatedAt: new Date().toISOString() },
      ])}`);
      await refresh;
      await expect(zoomedImage).toHaveCount(0);
      await expect(page.getByText('Thực hiện chốt khoản tiền trên máy.')).toHaveCount(0);
    } finally {
      responseGate.resolve();
    }

    await expect(page.locator('#muc-mo-ban')).toBeVisible();
    await expect(page.locator('#muc-xac-nhan')).toHaveCount(0);
    await expect(page.getByRole('link', { name: checkoutGuide.title })).toHaveCount(0);
    await page.getByRole('link', { name: 'Về mục lục' }).click();
    await page.getByRole('button', { name: 'Theo phân hệ' }).click();
    await page.getByRole('textbox', { name: 'Tìm trong hướng dẫn' }).fill('Duyệt thanh toán cuối ca');
    await expect(page.getByText('Không tìm thấy bài phù hợp.')).toBeVisible();
    await page.goto('/handbook/thanh-toan');
    await expect(page.getByRole('heading', { name: 'Bài hướng dẫn không khả dụng' })).toBeVisible();
    await expect(page.getByText(checkoutGuide.title)).toHaveCount(0);
  });
}

test('staff see the handbook empty state when no article is available', async ({ page }) => {
  await setupMockApi(page);
  await mockCatalog(page, () => []);
  await page.goto('/handbook');
  await expect(page.getByRole('heading', { name: 'Hướng dẫn sử dụng' })).toBeVisible();
  await expect(page.getByRole('main').getByRole('status')).toHaveText(
    'Chưa có bài hướng dẫn dành cho tài khoản này.',
  );
});

test('direct article navigation requires authentication', async ({ page }) => {
  await setupMockApi(page, { authenticated: false });
  let requests = 0;
  await page.route('**/api/v1/handbook', (route) => {
    requests += 1;
    return route.fulfill({ status: 401 });
  });
  await page.goto('/handbook/in-tam-tinh');
  await expect(page).toHaveURL(/\/login$/);
  expect(requests).toBe(0);
});

test('POS Touch Hub opens the handbook in Touch auto mode and offers a return link', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'webkit-mobile', 'Touch Hub requires a tablet-size viewport');
  await setupMockApi(page);
  await mockCatalog(page);
  await page.goto('/pos/touch/hub');
  await page.getByRole('link', { name: 'Hướng dẫn sử dụng', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Hướng dẫn sử dụng' })).toBeVisible();
  await expect(page.getByTestId('handbook-root')).toHaveAttribute('data-active-surface', HandbookSurface.TOUCH);
  await page.getByRole('link', { name: 'Trung tâm Quản lý', exact: true }).click();
  await expect(page).toHaveURL(/\/pos\/touch\/hub$/);
});

test('centers the caption and uses the active theme for both inline and zoomed images', async ({ page }) => {
  await setupMockApi(page);
  await mockCatalog(page);

  await page.goto('/handbook/in-tam-tinh');
  await expect(page.getByRole('heading', { name: 'In tạm tính' })).toBeVisible();
  const figure = page.locator('article figure');
  await figure.scrollIntoViewIfNeeded();
  const caption = figure.locator('figcaption');
  await expect(caption).toHaveCSS('text-align', 'center');
  await expect(caption).toContainText('Bàn đang phục vụ');
  await expect(caption).toContainText('Trạng thái sau khi in tạm tính');

  await setTheme(page, 'light');
  await expect(figure.getByRole('img')).toHaveJSProperty('naturalWidth', 1);

  const darkResponse = page.waitForResponse('**/handbook/images/table-dark.webp');
  await setTheme(page, 'dark');
  expect((await darkResponse).ok()).toBe(true);
  await expect(figure.getByRole('img')).toHaveJSProperty('naturalWidth', 1);
  const darkSrc = await figure.getByRole('img').getAttribute('src');

  await figure.getByRole('button', { name: /Phóng to ảnh/ }).click();
  const dialog = page.getByTestId('handbook-image-dialog');
  await expect(dialog.getByTestId('handbook-zoom-image')).toHaveAttribute('src', darkSrc!);
  await expect(dialog.getByText('Trạng thái sau khi in tạm tính')).toHaveCSS('text-align', 'center');
  await page.keyboard.press('Escape');

  const lightResponse = page.waitForResponse('**/handbook/images/table.webp');
  await setTheme(page, 'light');
  expect((await lightResponse).ok()).toBe(true);
  await expect(figure.getByRole('img')).not.toHaveAttribute('src', darkSrc!);
  await expect(figure.getByRole('img')).toHaveJSProperty('naturalWidth', 1);
});

test('supports portrait sizing, flush step alignment, source badge, and automatic surface detection', async ({
  page,
}) => {
  const richArticle: HandbookArticle = {
    id: 'portrait-and-notes',
    kind: 'workflow',
    title: 'Bài kiểm thử hiển thị responsive',
    summary: 'Kiểm tra thẻ ảnh hẹp, chú thích chéo và thanh chọn nổi.',
    sections: [
      {
        title: 'Bước có ảnh dọc',
        paragraphs: Array.from({ length: 10 }, (_, idx) => `Đoạn mở rộng ${idx + 1} giúp bài đủ dài để kiểm tra thanh chọn nổi khi cuộn trang.`),
        steps: ['Mở màn hình thao tác.'],
        images: [
          {
            file: 'portrait-step.webp',
            darkFile: 'portrait-step-dark.webp',
            width: 390,
            height: 760,
            alt: 'Màn di động hẹp',
            caption: 'Ảnh dọc thu gọn khung theo bề rộng tự nhiên',
            afterStep: 1,
          },
        ],
      },
      {
        title: 'Mục chỉ có trên POS thường',
        paragraphs: Array.from({ length: 10 }, (_, idx) => `Nội dung mô tả thêm ${idx + 1} để cuộn sâu xuống cuối bài.`),
        images: [
          {
            file: 'desktop-only.webp',
            darkFile: 'desktop-only-dark.webp',
            width: 1120,
            height: 620,
            alt: 'Màn POS thường',
            caption: 'Minh hoạ thao tác trên POS thường',
          },
        ],
        variants: {
          touch: {
            availabilityNote: 'Thao tác này chỉ có trên POS thường – màn hình rộng.',
            images: [
              {
                file: 'desktop-only.webp',
                darkFile: 'desktop-only-dark.webp',
                width: 1120,
                height: 620,
                sourceSurface: HandbookSurface.DESKTOP_WIDE,
                alt: 'Màn POS thường',
                caption: 'Minh hoạ thao tác trên POS thường',
              },
            ],
          },
        },
      },
    ],
    related: [],
  };

  await setupMockApi(page);
  await mockCatalog(page, () => [richArticle]);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/handbook/portrait-and-notes');

  const portraitFigure = page.locator('ol > li figure').first();
  await portraitFigure.scrollIntoViewIfNeeded();
  await expect(portraitFigure).toBeVisible();
  await expect(portraitFigure).toHaveClass(/max-sm:-ml-6/);
  await expect(portraitFigure.getByRole('button', { name: /Phóng to ảnh/ })).toBeVisible();
  await expect(portraitFigure.getByText('Phóng to', { exact: true })).toBeVisible();

  const figureBox = await portraitFigure.boundingBox();
  expect(figureBox?.width ?? 0).toBeLessThanOrEqual(440);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);

  await page.evaluate(() => localStorage.setItem('fnb-pos-device-mode', 'touch'));
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.reload();
  await expect(page.getByTestId('handbook-root')).toHaveAttribute('data-active-surface', HandbookSurface.TOUCH);
  const badge = page.getByTestId('handbook-image-source-badge');
  await badge.scrollIntoViewIfNeeded();
  await expect(badge).toContainText('Bản đầy đủ');
  await expect(page.getByTestId('handbook-surface-selector')).toHaveCount(0);
  await expect(page.getByTestId('handbook-switch-supported-surface')).toHaveCount(0);
  await expect(page.getByTestId('handbook-sticky-surface-bar')).toHaveCount(0);

  await page.evaluate(() => localStorage.removeItem('fnb-pos-device-mode'));
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.reload();
  await expect(page.getByTestId('handbook-root')).toHaveAttribute(
    'data-active-surface',
    HandbookSurface.DESKTOP_WIDE,
  );
  await expect(page.getByTestId('handbook-image-source-badge')).toHaveCount(0);
});
