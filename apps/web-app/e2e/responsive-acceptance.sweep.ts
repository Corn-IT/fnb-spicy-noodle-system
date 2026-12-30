import { PosDraftListResponseSchema, UserPermissionsSchema, type HandbookArticle } from '@fnb/shared';
import { expect, test, type Page } from '@playwright/test';

import { MOCK_SUPER_ADMIN } from './fixtures/api-mock';
import {
  PRODUCT_NAMES,
  QR_PATH,
  TAKEAWAY_PATH,
  installResponsiveFixture as installFixture,
} from './utils/responsive-fixture';
import { responsiveBatches, responsiveScales, sweepLayout } from './utils/responsive-sweep';

const CORE_VIEWPORTS = [
  { width: 280, height: 480 },
  { width: 320, height: 568 },
  { width: 339, height: 700 },
  { width: 340, height: 700 },
  { width: 341, height: 700 },
  { width: 419, height: 800 },
  { width: 420, height: 800 },
  { width: 421, height: 800 },
  { width: 767, height: 390 },
  { width: 768, height: 390 },
  { width: 769, height: 390 },
  { width: 819, height: 800 },
  { width: 820, height: 800 },
  { width: 821, height: 800 },
  { width: 1024, height: 639 },
  { width: 1024, height: 640 },
  { width: 1024, height: 641 },
  { width: 1366, height: 768 },
  { width: 1536, height: 864 },
  { width: 5120, height: 2880 },
];

const GUEST_FALLBACK_PATHS = ['/q', '/q/extra/path', '/qr', '/qr/extra/path'];
const APP_FALLBACK_PATH = '/section-for-responsive-qa-missing';
const GUIDE_ARTICLE: HandbookArticle = {
  id: 'nghiem-thu-pos',
  kind: 'workflow',
  title: 'Kiểm tra đơn hàng trước khi bấm thanh toán',
  summary: 'Thao tác trên giao diện thường ở quầy và trên điện thoại.',
  sections: [{
    title: 'Xác nhận số tiền còn phải thu',
    paragraphs: ['Đọc danh sách món, kiểm tra ghi chú có dấu và đối chiếu số tiền với khách.'],
    steps: ['Mở đơn của bàn đang phục vụ.', 'Chọn phương thức thanh toán để đối chiếu số tiền.'],
  }],
};
const GUIDE_DETAIL_PATH = `/handbook/${GUIDE_ARTICLE.id}`;

const ROUTES = [
  '/login', '/dashboard', '/pos', '/pos/printer', '/menu', '/invoices', '/inventory',
  '/cashflow', '/payment-qr', '/discounts', '/employees', '/schedules', '/payroll',
  '/master-data', '/rbac', '/settings', '/profile', '/handbook', GUIDE_DETAIL_PATH,
  APP_FALLBACK_PATH, ...GUEST_FALLBACK_PATHS,
  ...['hub', 'stock-status', 'printer', 'invoices', 'cashflow', 'inventory',
    'dashboard', 'menu', 'discounts', 'payment-qr', 'settings', 'profile']
    .map((path) => `/pos/touch/${path}`),
];

async function visibleTextErrors(page: Page, names: readonly string[]) {
  return page.evaluate((expected) => {
    const errors: string[] = [];
    const cards = [...document.querySelectorAll('[data-testid^="qr-product-card-"]')];
    for (const name of expected) {
      const heading = cards.flatMap((card) => [...card.querySelectorAll('p')])
        .find((element) => element.textContent?.trim() === name && element.getBoundingClientRect().width > 0);
      if (!heading) {
        errors.push(`Product name missing: ${name}`);
        continue;
      }
      if (heading.scrollHeight > heading.clientHeight + 1 || heading.scrollWidth > heading.clientWidth + 1) {
        errors.push(`Product name clipped: ${name}`);
      }
    }
    return errors;
  }, [...names]);
}

async function openForbiddenAsCashier(page: Page, scale: number) {
  await installFixture(page, '/employees', scale, {}, async (fixturePage) => {
    const cashier = {
      ...MOCK_SUPER_ADMIN,
      isSuperAdmin: false,
      username: 'thungan',
      fullName: 'Nhân viên thu ngân',
      permissions: UserPermissionsSchema.parse({ pos: { view: true } }),
    };
    await fixturePage.route(/\/api\/v1\/auth\/(refresh|me)$/, (route) =>
      route.fulfill({ json: { accessToken: 'mock-cashier-token', user: cashier } }),
    );
  });
  const screen = page.getByTestId('rbac-forbidden-screen');
  await expect(screen).toHaveAttribute('data-error-key', '403');
  await expect(screen).toContainText('@thungan');
  return screen.getByTestId('error-home-btn');
}

async function openQrSearchWithNoMatches(page: Page, path: string, scale: number) {
  await installFixture(page, path, scale);
  const search = page.getByTestId('qr-menu-search-input');
  await search.fill('Món không có trong thực đơn QA');
  await search.press('Enter');
  const empty = page.getByTestId('qr-empty-menu-state');
  await expect(empty.getByText('Không tìm thấy món phù hợp')).toBeVisible();
  return empty.getByRole('button', { name: 'Xoá từ khoá tìm kiếm', exact: true });
}

for (const scale of responsiveScales()) {
  for (const { suffix, viewports } of responsiveBatches(CORE_VIEWPORTS)) {
    if (process.env.FNB_SWEEP_ACCESS === '1') {
      test(`Cashier access denied at ${scale}%${suffix}`, async ({ page }, info) => {
        const backToPos = await openForbiddenAsCashier(page, scale);
        await sweepLayout(page, info, viewports, scale, async () => {
          if (!await backToPos.isVisible()) return ['The return action disappeared from the access denied screen.'];
          return new URL(page.url()).pathname === '/employees' ? [] : ['The access denied screen redirected unexpectedly.'];
        });
      });
    }

    if (process.env.FNB_SWEEP_QR_SEARCH === '1') {
      for (const [mode, path] of [['table', QR_PATH], ['takeaway', TAKEAWAY_PATH]]) {
        test(`QR ${mode} empty search at ${scale}%${suffix}`, async ({ page }, info) => {
          const clearSearch = await openQrSearchWithNoMatches(page, path, scale);
          await sweepLayout(page, info, viewports, scale, async () =>
            await clearSearch.isVisible() ? [] : ['The action to clear the search disappeared.'],
          );
        });
      }
    }

    test(`QR menu full product names at ${scale}%${suffix}`, async ({ page }, info) => {
      await installFixture(page, QR_PATH, scale);
      await expect(page.getByTestId('qr-product-grid')).toBeVisible();
      await sweepLayout(page, info, viewports, scale, async () =>
        visibleTextErrors(page, PRODUCT_NAMES),
      );
    });

    test(`QR options sheet at ${scale}%${suffix}`, async ({ page }, info) => {
      await installFixture(page, QR_PATH, scale);
      await page.getByTestId('qr-product-card-1').click();
      const sheet = page.getByTestId('modifier-selector-sheet');
      await expect(sheet).toBeVisible();
      await sheet.evaluate((element) => Promise.all(element.getAnimations().map((animation) => animation.finished)));
      await sweepLayout(page, info, viewports, scale, async () => {
        const keptControls = await sheet.getByTestId('modifier-note-input').isVisible()
          && await page.getByTestId('confirm-modifier-btn').isVisible();
        return keptControls ? [] : ['The product options sheet lost its note field or confirmation button.'];
      });
    });

    test(`POS Touch short-screen actions at ${scale}%${suffix}`, async ({ page }, info) => {
      await installFixture(page, '/pos/touch', scale);
      const board = page.getByTestId('touch-table-card-1');
      const guard = page.getByTestId('touch-too-narrow');
      await sweepLayout(page, info, viewports, scale, async ({ width, height }) => {
        if (width < 768) {
          const handoff = guard.getByRole('button', { name: 'Mở POS thường' });
          await handoff.waitFor({ state: 'visible' });
          return await handoff.isVisible() ? [] : ['The handoff to regular POS is missing.'];
        }
        if (!await page.getByTestId('touch-cart-panel').isVisible()) await board.click();
        const action = height <= 640 ? 'touch-more-actions' : 'touch-open-discount';
        await page.getByTestId(action).waitFor({ state: 'visible' });
        return await page.getByTestId(action).isVisible() ? [] : [`Expected POS action missing: ${action}`];
      });
    });

    test(`POS order checkout actions at ${scale}%${suffix}`, async ({ page }, info) => {
      await installFixture(page, '/pos', scale);
      await page.getByTestId('table-card-1').click();
      const checkout = page.getByTestId('btn-checkout');
      await expect(checkout).toBeVisible();
      await sweepLayout(page, info, viewports, scale, async ({ width }) => {
        if (width < 820 && !await checkout.isVisible()) {
          await page.getByTestId('pos-tab-invoice').click();
        }
        return await checkout.isVisible() ? [] : ['Payment action missing from the selected order.'];
      });
    });

    test(`QR takeaway cart at ${scale}%${suffix}`, async ({ page }, info) => {
      await installFixture(page, TAKEAWAY_PATH, scale);
      await expect(page.getByTestId('qr-product-grid')).toBeVisible();
      await page.getByTestId('qr-product-card-1').click();
      await page.getByTestId('confirm-modifier-btn').click();
      await page.getByRole('button', { name: /Giỏ hàng/i }).click();
      const cart = page.getByTestId('qr-cart-sheet');
      await cart.evaluate((element) => Promise.all(element.getAnimations().map((animation) => animation.finished)));
      await sweepLayout(page, info, viewports, scale, async () =>
        await cart.getByTestId('qr-cart-submit-btn').isVisible() ? [] : ['Submit action missing from takeaway cart.'],
      );
    });

    if (process.env.FNB_SWEEP_ROUTES === '1') {
      for (const path of ROUTES) {
        const guestFallback = GUEST_FALLBACK_PATHS.includes(path);
        const appFallback = path === APP_FALLBACK_PATH;
        const machineGuide = path.startsWith('/handbook');
        // Login and guest fallback screens are outside the shell that applies app scale.
        if ((path === '/login' || guestFallback) && scale !== 100) continue;
        test(`Landing ${path} at ${scale}%${suffix}`, async ({ page }, info) => {
          await installFixture(page, path, scale, {}, async (mockPage) => {
            if (machineGuide) {
              await mockPage.route('**/api/v1/handbook', (route) => route.fulfill({ json: [GUIDE_ARTICLE] }));
            }
          });
          const content = path === '/login' ? page.locator('#login-username') :
            guestFallback || appFallback ? page.getByTestId('not-found-page') :
              machineGuide ? page.getByTestId('handbook-root') : page.locator('main').first();
          await expect(content).toBeVisible();
          const passwordHint = page.locator('#login-password-hint');
          if (path === '/login') {
            await expect(page.getByLabel('Mật khẩu', { exact: true })).toHaveAccessibleDescription('Tối thiểu 6 ký tự.');
            await expect(passwordHint).toBeVisible();
          }
          if (guestFallback || appFallback) await expect(content).toHaveAttribute('data-error-key', '404');
          if (path === GUIDE_DETAIL_PATH) {
            await expect(page.getByRole('heading', { name: GUIDE_ARTICLE.sections[0].title })).toBeVisible();
          }
          await sweepLayout(page, info, viewports, scale, async ({ width }) => {
            const ready = path.startsWith('/pos/touch/') && width < 768
              ? page.getByTestId('touch-too-narrow')
              : content;
            await ready.waitFor({ state: 'visible' });
            if (!await ready.isVisible() || await page.getByTestId('app-fatal-error-boundary').count()) {
              return [`Expected content missing on ${path}`];
            }
            if (new URL(page.url()).pathname !== path) return [`Unexpected navigation from ${path}`];
            if (path === '/login' && await passwordHint.evaluate((hint) =>
              hint.scrollWidth > hint.clientWidth + 1 || hint.scrollHeight > hint.clientHeight + 1,
            )) {
              return ['The login password hint is clipped.'];
            }
            return [];
          });
        });
      }
    }
  }
}

test('cashier can return to POS from the access denied screen at 280 × 240 and 150%', async ({ page }) => {
  await page.setViewportSize({ width: 280, height: 240 });
  const backToPos = await openForbiddenAsCashier(page, 150);
  await expect(backToPos).toHaveAccessibleName('Về Bán hàng POS');
  await backToPos.click();
  await expect(page).toHaveURL(/\/pos$/);
  await expect(page.getByTestId('pos-unified-screen')).toBeVisible();
});

for (const [mode, path] of [['table', QR_PATH], ['takeaway', TAKEAWAY_PATH]]) {
  test(`QR ${mode} can clear a search with no matches at 280 × 240 and 150%`, async ({ page }) => {
    await page.setViewportSize({ width: 280, height: 240 });
    const clearSearch = await openQrSearchWithNoMatches(page, path, 150);
    await clearSearch.click();
    await expect(page.getByTestId('qr-menu-search-input')).toHaveValue('');
    await expect(page.getByTestId('qr-product-card-1')).toBeVisible();
  });

  test(`QR ${mode} search and layout controls stay tappable at 280 × 480 and 150%`, async ({ page }) => {
    await page.setViewportSize({ width: 280, height: 480 });
    const clearSearch = await openQrSearchWithNoMatches(page, path, 150);
    for (const layout of ['horizontal', 'sidebar', 'expanded']) {
      const option = page.getByTestId(`qr-menu-layout-option-${layout}`);
      await option.click();
      await expect(option).toHaveAttribute('aria-pressed', 'true');
    }
    await clearSearch.click();
    await expect(page.getByTestId('qr-product-card-1')).toBeVisible();
  });
}

test('QR keyboard closes and the customer can confirm a long note at minimum height', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await installFixture(page, QR_PATH, 100);
  await page.getByTestId('qr-product-card-1').click();
  const note = page.getByTestId('modifier-note-input');
  await note.click();
  await page.setViewportSize({ width: 320, height: 240 });
  const sheet = page.getByTestId('modifier-selector-sheet');
  await expect(sheet).toHaveAttribute('data-keyboard-open', 'true');
  const text = 'Không hành, ít cay, để riêng rau cho khách và không bỏ thêm nước sốt.';
  await note.fill(text);
  await page.getByTestId('qr-note-keyboard-done-btn').click();
  await page.setViewportSize({ width: 320, height: 720 });
  await expect(note).toHaveValue(text);
  await page.getByTestId('confirm-modifier-btn').click();
  await expect(sheet).toBeHidden();
  await expect(page.getByTestId('qr-product-cart-qty-1')).toHaveText('1');
});

test('POS Touch opens the discount dialog on both sides of the short-screen threshold', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 641 });
  await installFixture(page, '/pos/touch', 100);
  await page.getByTestId('touch-table-card-1').click();
  await page.getByTestId('touch-open-discount').click();
  const dialog = page.getByTestId('pos-discount-dialog');
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await page.setViewportSize({ width: 1024, height: 640 });
  await page.getByTestId('touch-more-actions').click();
  await page.getByTestId('touch-sheet-action-discount').click();
  await expect(dialog).toBeVisible();
  await expect(page.getByTestId('pos-discount-code-input')).toBeEditable();
});

test('POS Touch at 150% can reach checkout after scrolling on a short display', async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 390 });
  await installFixture(page, '/pos/touch', 150);
  await page.getByTestId('touch-table-card-1').click();
  await page.getByTestId('touch-checkout').click();
  await expect(page.getByTestId('checkout-confirm-dialog')).toBeVisible();
});

test('POS phone handoff preserves access to the table, menu and order actions', async ({ page }) => {
  await page.setViewportSize({ width: 767, height: 480 });
  await installFixture(page, '/pos/touch', 100);
  await page.getByRole('button', { name: 'Mở POS thường' }).click();
  await expect(page).toHaveURL(/\/pos$/);
  await expect(page.getByTestId('pos-tab-tables')).toBeVisible();
  await expect(page.getByTestId('pos-tab-menu')).toBeVisible();
  await expect(page.getByTestId('pos-tab-invoice')).toBeVisible();
  await page.getByTestId('table-card-1').click();
  await expect(page.getByTestId('btn-checkout')).toBeVisible();
  await page.getByTestId('btn-checkout').click();
  const splitChoices = page.getByTestId('checkout-option-all');
  if (await splitChoices.isVisible()) await splitChoices.click();
  await expect(page.getByTestId('checkout-confirm-dialog')).toBeVisible();
});

test('POS at 280px and 150% can switch serving mode and return to the menu', async ({ page }) => {
  await page.setViewportSize({ width: 280, height: 568 });
  await installFixture(page, '/pos', 150);
  await page.getByTestId('table-card-1').click();
  const modes = page.getByTestId('invoice-addon-serving-mode-selector');
  const dineIn = modes.getByRole('button', { name: 'Dùng tại bàn', exact: true });
  const takeaway = modes.getByRole('button', { name: 'Mang về', exact: true });
  await takeaway.click();
  await expect(takeaway).toHaveAttribute('aria-pressed', 'true');
  await dineIn.click();
  await expect(dineIn).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await expect(page.getByTestId('pos-addon-serving-mode-selector')).toBeVisible();
});

test('payment account search clears and the table toggle stays usable at 420px', async ({ page }) => {
  await page.setViewportSize({ width: 420, height: 800 });
  await installFixture(page, '/payment-qr', 100);
  const search = page.getByRole('searchbox');
  await search.fill('ngân hàng');
  await search.press('Enter');
  await page.getByTestId('table-search-reset-btn').click();
  await expect(search).toHaveValue('');
  const tableToggle = page.getByTestId('base-table-view-toggle');
  await expect(tableToggle).toHaveAccessibleName('Chuyển sang xem dạng bảng');
  await tableToggle.click();
  await expect(tableToggle).toHaveAccessibleName('Chuyển sang xem dạng thẻ');
});

for (const height of [240, 419, 420, 421, 422, 568]) {
  test(`QR floating cart shows the full subtotal before opening at 280x${height} and 150%`, async ({ page }, info) => {
    await page.setViewportSize({ width: 280, height });
    await installFixture(page, TAKEAWAY_PATH, 150, { firstQrProductPrice: 1_290_000 });
    const header = page.locator('[data-qr-order-root="true"] > header');
    const storeHeading = header.getByRole('heading', { level: 1 });
    await expect(storeHeading).toBeVisible();
    await expect.poll(() => storeHeading.evaluate((element) => {
      const lineHeight = Number.parseFloat(getComputedStyle(element).lineHeight);
      return element instanceof HTMLElement && element.offsetHeight <= lineHeight * 3 + 1 &&
        element.scrollWidth <= element.clientWidth + 1;
    })).toBe(true);
    if (process.env.FNB_SWEEP_SCREENSHOT === '1') {
      await info.attach('qr-guest-header', {
        contentType: 'image/png',
        body: await header.screenshot({ animations: 'disabled' }),
      });
    }
    await page.getByTestId('qr-product-card-1').click();
    await page.getByTestId('confirm-modifier-btn').click();
    const cartButton = page.getByRole('button', { name: 'Xem chi tiết giỏ hàng' });
    const amount = cartButton.getByText('1.290.000 đ', { exact: true });
    await expect(amount).toBeVisible();
    await expect.poll(() => amount.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    await cartButton.click();
    const cart = page.getByTestId('qr-cart-sheet');
    await expect(cart).toBeVisible();
    await cart.getByTestId('qr-cart-submit-btn').click({ trial: true });
  });
}

test('POS QR management shows the full table name and takeaway instructions at 280px and 150%', async ({ page }) => {
  const name = 'Bàn sát cửa sổ khu sân vườn sau';
  await page.setViewportSize({ width: 280, height: 568 });
  await installFixture(page, '/pos', 150, { firstPosTableName: name });
  await page.getByTestId('open-table-manager-btn').click();
  const dialog = page.getByRole('dialog');
  const instructions = dialog.getByText(/Dán tại quầy hoặc mặt tiền/);
  const tableName = dialog.getByText(name, { exact: true });
  for (const text of [instructions, tableName]) {
    await expect(text).toBeVisible();
    await expect.poll(() => text.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  }
  await dialog.getByTestId('print-pos-table-qr-btn-1').click();
  const preview = page.getByTestId('table-print-qr-dialog');
  const slip = preview.getByTestId('thermal-table-qr-slip');
  const qrImage = slip.getByRole('img', { name: `QR ${name}` });
  await expect(slip).toContainText(name);
  await expect(qrImage).toBeVisible();
  await expect.poll(() => slip.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return element.scrollWidth <= element.clientWidth + 1 &&
      rect.left >= 0 && rect.right <= window.innerWidth + 1;
  })).toBe(true);
  await expect.poll(() => qrImage.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return Math.abs(rect.width - rect.height) <= 1;
  })).toBe(true);
  await preview.getByTestId('trigger-print-table-qr-btn').click({ trial: true });
});

test('QR keeps the full category badge visible on a product at 280px and 150%', async ({ page }) => {
  await page.setViewportSize({ width: 280, height: 568 });
  const category = 'Mì Cay Hải Sản Đặc Biệt Có Tôm Sú, Mực Ống Và Nấm';
  await installFixture(page, QR_PATH, 150, { firstQrCategoryName: category });
  const product = page.getByTestId('qr-product-card-1');
  const badge = product.getByTestId('qr-product-category-badge-1');
  await expect(badge).toHaveText(category);
  await expect.poll(() => badge.evaluate((element) =>
    element.scrollWidth <= element.clientWidth + 1 && element.scrollHeight <= element.clientHeight + 1,
  )).toBe(true);
  await product.click();
  await expect(page.getByTestId('modifier-selector-sheet')).toBeVisible();
});

for (const { path, width } of [{ path: '/pos', width: 280 }, { path: '/pos/touch', width: 768 }]) {
  test(`POS keeps the full draft card label readable at ${width}px and 150%`, async ({ page }) => {
    await page.setViewportSize({ width, height: 640 });
    const name = 'Bàn 03 cạnh cửa sổ khu bảo tàng';
    const draft = PosDraftListResponseSchema.parse({
      drafts: [{
        id: 'long-table-name', revision: 1, orderType: 'DINE_IN', tableId: 3, tableName: name,
        items: [{ productId: 1, quantity: 1 }], note: null,
        createdAt: '2026-12-12T06:00:00.000Z', updatedAt: '2026-12-12T06:00:00.000Z',
      }],
    });
    await installFixture(page, path, 150, {}, (mockPage) =>
      mockPage.route('**/api/v1/pos/drafts', (route) => route.fulfill({ json: draft })),
    );
    if (path === '/pos/touch') await page.getByTestId('touch-tab-drafts').click();
    const card = page.getByTestId('pos-resume-draft-long-table-name');
    const label = card.getByText(name, { exact: true });
    await expect(label).toBeVisible();
    await expect.poll(() => label.evaluate((element) =>
      element.scrollWidth <= element.clientWidth + 1 && element.scrollHeight <= element.clientHeight + 1,
    )).toBe(true);
    await card.click();
    if (path === '/pos') await page.getByTestId('pos-tab-invoice').click();
    await expect(page.getByTestId(path === '/pos' ? 'draft-item-0' : 'touch-draft-item-0')).toBeVisible();
  });
}

for (const { path, testId, width, height } of [
  { path: '/pos', testId: 'table-card-1', width: 280, height: 568 },
  { path: '/pos/touch', testId: 'touch-table-card-1', width: 768, height: 640 },
]) {
  test(`POS keeps the full table name readable at ${width}x${height} and 150%`, async ({ page }, info) => {
    const name = 'Bàn sát cửa sổ khu sân vườn sau';
    await page.setViewportSize({ width, height });
    await installFixture(page, path, 150, { firstPosTableName: name });
    const card = page.getByTestId(testId);
    const label = card.getByText(name, { exact: true });
    await expect(label).toBeVisible();
    await expect.poll(() => card.evaluate((element) => {
      const cardBounds = element.getBoundingClientRect();
      const range = document.createRange();
      const texts = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      for (let node = texts.nextNode(); node; node = texts.nextNode()) {
        if (!node.textContent?.trim()) continue;
        range.selectNodeContents(node);
        for (const rect of range.getClientRects()) {
          if (rect.left < cardBounds.left - 1 || rect.right > cardBounds.right + 1 ||
            rect.top < cardBounds.top - 1 || rect.bottom > cardBounds.bottom + 1) return false;
        }
      }
      return true;
    })).toBe(true);
    if (process.env.FNB_SWEEP_SCREENSHOT === '1') {
      await info.attach('table-name-card', {
        contentType: 'image/png',
        body: await card.screenshot({ animations: 'disabled' }),
      });
    }
    await card.click();
    const title = page.getByTestId(path === '/pos' ? 'invoice-header-label' : 'touch-order-title');
    await expect(title).toHaveText(name);
    await expect.poll(() => title.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  });
}

test('guest routes and app fallbacks keep their intended home or error at minimum height', async ({ page }) => {
  await page.setViewportSize({ width: 280, height: 240 });
  await installFixture(page, '/q', 100);
  for (const path of ['/q', '/q/extra/path', '/qr', '/qr/extra/path']) {
    if (path !== '/q') await page.goto(path);
    const missing = page.getByTestId('not-found-page');
    await expect(missing).toHaveAttribute('data-error-key', '404');
    await missing.getByTestId('error-tech-details-toggle').click();
    await expect(page.getByTestId('error-tech-details-panel')).toBeVisible();
  }

  await installFixture(page, '/', 100);
  await expect(page).toHaveURL(/\/pos$/);
  await page.goto('/pos/touch/missing');
  await expect(page.getByTestId('touch-too-narrow')).toBeVisible();
  await page.setViewportSize({ width: 768, height: 640 });
  await expect(page).toHaveURL(/\/pos\/touch$/);
  await expect(page.getByTestId('pos-touch-screen')).toBeVisible();
  await page.setViewportSize({ width: 280, height: 240 });
  await page.goto('/section-for-responsive-qa-missing');
  await expect(page.getByTestId('not-found-page')).toHaveAttribute('data-error-key', '404');
});
