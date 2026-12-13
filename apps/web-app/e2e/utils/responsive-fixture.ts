import type { Page } from '@playwright/test';

import {
  MOCK_QR_TOKEN,
  MOCK_TAKEAWAY_QR_TOKEN,
  setupMockApi,
  type MockApiOptions,
} from '../fixtures/api-mock';

export const QR_PATH = `/q/${MOCK_QR_TOKEN}`;
export const TAKEAWAY_PATH = `/qr/${MOCK_TAKEAWAY_QR_TOKEN}`;
const productPrefix = 'Mì Cay Hải Sản Thập Cẩm Đặc Biệt Phô Mai Kéo Sợi';
export const PRODUCT_NAMES = [`${productPrefix} Tôm Sú`, `${productPrefix} Mực Ống`] as const;

export async function installResponsiveFixture(
  page: Page,
  path: string,
  scale: number,
  options: MockApiOptions = {},
  registerOverrides?: (page: Page) => Promise<void>,
) {
  const theme = process.env.FNB_SWEEP_THEME ?? 'light';
  if (theme !== 'light' && theme !== 'dark') throw new Error('FNB_SWEEP_THEME must be light or dark');
  await page.emulateMedia({ colorScheme: theme });
  const { storeSettingsOverride, ...apiOptions } = options;
  await setupMockApi(page, {
    authenticated: path !== '/login' && !/^\/qr?(?:\/|$)/.test(path),
    qrProductNames: PRODUCT_NAMES,
    qrTakeaway: path === TAKEAWAY_PATH,
    ...apiOptions,
    storeSettingsOverride: {
      defaultTheme: theme,
      displayScale: { globalPercent: scale, perPath: {}, qrOrderPercent: scale },
      ...storeSettingsOverride,
      qr: {
        storeName: '', subtitle: '', welcomeMessage: '', theme,
        ...(storeSettingsOverride?.qr as Record<string, unknown> | undefined),
      },
    },
  });
  await registerOverrides?.(page);
  await page.goto(path);
  await page.locator('[data-testid^="page-skeleton-"]').first().waitFor({ state: 'hidden' });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
}
