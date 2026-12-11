import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  outputDir: 'data/playwright',
  use: {
    browserName: 'chromium',
    channel: process.env.PLAYWRIGHT_CHROME_CHANNEL || undefined,
    trace: 'retain-on-failure',
  },
});
