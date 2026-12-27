import { defineConfig, devices } from '@playwright/test';

const COMPAT_PORT = Number.parseInt(process.env.COMPAT_PREVIEW_PORT || '4179', 10);
const BASE_URL = process.env.COMPAT_BASE_URL ?? `http://127.0.0.1:${COMPAT_PORT}`;

export default defineConfig({
  testDir: './e2e',
  testMatch: /qr-browser-compat-and-boot-resilience\.spec\.ts$/,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: 2,
  reporter: [['list']],
  use: {
    baseURL: BASE_URL,
    actionTimeout: 10_000,
    navigationTimeout: 15_000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    locale: 'vi-VN',
    timezoneId: 'Asia/Ho_Chi_Minh',
  },
  webServer: {
    command: `node scripts/serve-dist-with-csp.mjs`,
    url: `${BASE_URL}/manifest.webmanifest`,
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
    env: {
      COMPAT_PREVIEW_PORT: String(COMPAT_PORT),
    },
  },
  projects: [
    {
      name: 'chromium-mobile',
      use: { ...devices['Pixel 7'] },
    },
    {
      name: 'webkit-mobile',
      use: { ...devices['iPhone 13'] },
    },
    {
      name: 'firefox-mobile-viewport',
      use: {
        ...devices['Desktop Firefox'],
        viewport: { width: 390, height: 844 },
      },
    },
  ],
});
