import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.e2e.ts',
  timeout: 35_000,
  fullyParallel: true,
  workers: process.env.CI ? 2 : 3,
  use: {
    baseURL: 'http://localhost:4173/katakana-trainer/',
    trace: 'retain-on-failure',
    launchOptions: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE }
      : undefined,
  },
  projects: [
    { name: 'mobile', use: { ...devices['Pixel 7'], defaultBrowserType: 'chromium' } },
    { name: 'desktop', use: { ...devices['Desktop Chrome'], defaultBrowserType: 'chromium' } },
  ],
  webServer: {
    command: 'node scripts/serve-test.mjs',
    url: 'http://localhost:4173/katakana-trainer/',
    reuseExistingServer: !process.env.CI,
  },
});
