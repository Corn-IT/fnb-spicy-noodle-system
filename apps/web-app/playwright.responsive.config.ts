import { defineConfig, devices } from '@playwright/test';

import baseConfig from './playwright.config';

export default defineConfig({
  ...baseConfig,
  webServer: process.env.E2E_BASE_URL ? undefined : baseConfig.webServer,
  testMatch: '**/*.sweep.ts',
  timeout: 180_000,
  retries: 0,
  use: {
    ...baseConfig.use,
    screenshot: process.env.FNB_SWEEP_SCREENSHOT === '1' ? 'on' : 'only-on-failure',
    trace: process.env.FNB_SWEEP_TRACE === '1' ? 'retain-on-failure' : 'off',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
});
