import { expect, test, type Page } from '@playwright/test';
import { MOCK_SUPER_ADMIN, setupMockApi } from './fixtures/api-mock';

const article = {
  id: 'in-tam-tinh',
  kind: 'module',
  title: 'In tạm tính',
  summary: 'Kiểm tra tiền khi bàn đang phục vụ.',
  sections: [{
    title: 'Trạng thái của bàn',
    paragraphs: ['Bàn vẫn đang phục vụ.'],
    images: [{ file: 'table.png', darkFile: 'table-dark.png', alt: 'Bàn đang phục vụ', caption: 'Trạng thái sau khi in' }],
  }],
};

const workflow = {
  id: 'thu-tien',
  kind: 'workflow',
  title: 'Thu tiền một bàn',
  summary: 'Mở đơn và xác nhận thanh toán.',
  sections: [{
    title: 'Tìm bàn',
    paragraphs: [],
    steps: ['Mở bàn đang phục vụ.', 'Kiểm tra tổng tiền trước khi xác nhận.'],
    images: [{ file: 'table.png', alt: 'Bàn đã mở', caption: 'Kết quả sau bước mở bàn', afterStep: 1 }],
  }],
  related: [article.id],
};

async function mockCatalog(page: Page) {
  await page.route('**/api/v1/handbook', (route) => {
    expect(route.request().headers().authorization).toMatch(/^Bearer /);
    return route.fulfill({ json: [article, workflow] });
  });
  await page.route(/\/api\/v1\/handbook\/images\/table(?:-dark)?\.png$/, (route) => {
    expect(route.request().headers().authorization).toMatch(/^Bearer /);
    return route.fulfill({
      contentType: 'image/png',
      body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aQYQAAAAASUVORK5CYII=', 'base64'),
    });
  });
}

test('staff without POS permissions can use both indexes and open a section directly', async ({ page }) => {
  await setupMockApi(page);
  await page.route(/\/api\/v1\/auth\/(refresh|me)$/, (route) => route.fulfill({
    json: {
      accessToken: 'handbook-staff',
      user: {
        ...MOCK_SUPER_ADMIN, isSuperAdmin: false,
        permissions: { schedules: { view: true } },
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
  await expect(page.getByText('Bàn vẫn đang phục vụ.', { exact: true })).toBeVisible();
  await page.locator('article figure').scrollIntoViewIfNeeded();
  await expect(page.getByRole('img', { name: 'Bàn đang phục vụ' })).toHaveJSProperty('naturalWidth', 1);
  await page.getByRole('button', { name: 'Phóng to ảnh. Bàn đang phục vụ' }).click();
  await expect(page.getByRole('dialog', { name: 'Bàn đang phục vụ' })).toBeVisible();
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

test('POS Touch Hub opens the handbook and offers a return link', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'webkit-mobile', 'Touch Hub requires a tablet-size viewport');
  await setupMockApi(page);
  await mockCatalog(page);
  await page.goto('/pos/touch/hub');
  await page.getByRole('link', { name: 'Hướng dẫn sử dụng', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Hướng dẫn sử dụng' })).toBeVisible();
  await page.getByRole('link', { name: 'Trung tâm Quản lý', exact: true }).click();
  await expect(page).toHaveURL(/\/pos\/touch\/hub$/);
});


test('centers the caption and uses the active theme for both inline and zoomed images', async ({ page }) => {
  await setupMockApi(page);
  await mockCatalog(page);

  const selectTheme = async (theme: 'light' | 'dark') => {
    await page.getByRole('button', { name: 'Tuỳ chỉnh giao diện Sáng/Tối và màu sắc' }).first().click();
    await page.getByTestId(`personal-theme-mode-${theme}`).click();
    await page.keyboard.press('Escape');
  };

  await page.goto('/handbook/in-tam-tinh');
  await expect(page.getByRole('heading', { name: 'In tạm tính' })).toBeVisible();
  const figure = page.locator('article figure');
  await figure.scrollIntoViewIfNeeded();
  const caption = figure.locator('figcaption');
  await expect(caption).toHaveCSS('text-align', 'center');
  await expect(caption).toContainText('Bàn đang phục vụ');
  await expect(caption).toContainText('Trạng thái sau khi in');

  await selectTheme('light');
  await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);
  await expect(figure.getByRole('img')).toHaveJSProperty('naturalWidth', 1);

  const darkResponse = page.waitForResponse('**/handbook/images/table-dark.png');
  await selectTheme('dark');
  await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  expect((await darkResponse).ok()).toBe(true);
  await expect(figure.getByRole('img')).toHaveJSProperty('naturalWidth', 1);
  const darkSrc = await figure.getByRole('img').getAttribute('src');

  await figure.getByRole('button', { name: /Phóng to ảnh/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Bàn đang phục vụ' });
  await expect(dialog.getByRole('img')).toHaveAttribute('src', darkSrc!);
  await expect(dialog.getByText('Trạng thái sau khi in')).toHaveCSS('text-align', 'center');
  await page.keyboard.press('Escape');

  const lightResponse = page.waitForResponse('**/handbook/images/table.png');
  await selectTheme('light');
  expect((await lightResponse).ok()).toBe(true);
  await expect(figure.getByRole('img')).not.toHaveAttribute('src', darkSrc!);
  await expect(figure.getByRole('img')).toHaveJSProperty('naturalWidth', 1);
});
