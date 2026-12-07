import { SocketEvents, UserPermissionsSchema, type HandbookArticle } from '@fnb/shared';
import { expect, test, type Page, type WebSocketRoute } from '@playwright/test';
import { MOCK_SUPER_ADMIN, setupMockApi } from './fixtures/api-mock';

const article: HandbookArticle = {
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

const workflow: HandbookArticle = {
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

async function mockCatalog(
  page: Page,
  readArticles: () => HandbookArticle[] | Promise<HandbookArticle[]> = () => [article, workflow],
) {
  await page.route('**/api/v1/handbook', async (route) => {
    expect(route.request().headers().authorization).toMatch(/^Bearer /);
    return route.fulfill({ json: await readArticles() });
  });
  await page.route(/\/api\/v1\/handbook\/images\/(?:table|checkout)(?:-dark)?\.png$/, (route) => {
    expect(route.request().headers().authorization).toMatch(/^Bearer /);
    return route.fulfill({
      contentType: 'image/png',
      body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aQYQAAAAASUVORK5CYII=', 'base64'),
    });
  });
}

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
  await expect(page.getByText('Bàn vẫn đang phục vụ.', { exact: true })).toBeVisible();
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

    const checkoutGuide: HandbookArticle = {
      id: 'thanh-toan',
      kind: 'module',
      title: 'Đối soát tiền đã thu',
      summary: 'Duyệt thanh toán cuối ca.',
      sections: [{ title: 'Chốt số tiền', paragraphs: ['Kiểm tra doanh thu.'] }],
    };
    const completeWorkflow: HandbookArticle = {
      ...workflow,
      related: [article.id, checkoutGuide.id],
      sections: [
        { ...workflow.sections[0], anchor: 'muc-mo-ban' },
        {
          anchor: 'muc-xac-nhan',
          title: 'Xác nhận thanh toán',
          paragraphs: ['Thực hiện chốt khoản tiền trên máy.'],
          images: [{
            file: 'checkout.png',
            darkFile: 'checkout-dark.png',
            alt: 'Ảnh xác nhận số tiền',
            caption: 'Số tiền hiển thị trước khi xác nhận',
          }],
        },
      ],
    };
    let reduced = false;
    const responseGate = Promise.withResolvers<void>();
    await mockCatalog(page, async () => {
      if (!reduced) return [article, completeWorkflow, checkoutGuide];
      await responseGate.promise;
      return [article, { ...workflow, sections: [{ ...workflow.sections[0], anchor: 'muc-mo-ban' }] }];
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
