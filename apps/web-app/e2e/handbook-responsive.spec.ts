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
    images: [{ file: 'table.png', alt: 'Bàn đang phục vụ', caption: 'Trạng thái sau khi in' }],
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
  await page.route('**/api/v1/handbook/images/table.png', (route) => {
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
  await expect(steps.nth(0).locator('figcaption')).toHaveText('Kết quả sau bước mở bàn');
  await expect(steps.nth(0).getByRole('img', { name: 'Bàn đã mở' })).toHaveJSProperty('naturalWidth', 1);
  await expect(steps.nth(1).locator('figure')).toHaveCount(0);
  await page.getByRole('link', { name: 'In tạm tính' }).click();
  await expect(page.getByRole('heading', { name: 'Trạng thái của bàn' })).toBeVisible();
  await page.goto('/handbook/in-tam-tinh#muc-trang-thai-cua-ban');
  await expect(page.getByText('Bàn vẫn đang phục vụ.', { exact: true })).toBeVisible();
  await page.locator('article figure').scrollIntoViewIfNeeded();
  await expect(page.getByRole('img', { name: 'Bàn đang phục vụ' })).toHaveJSProperty('naturalWidth', 1);
  await page.getByRole('button', { name: 'Phóng to ảnh. Bàn đang phục vụ' }).click();
  await expect(page.getByRole('dialog', { name: 'Trạng thái sau khi in' })).toBeVisible();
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
