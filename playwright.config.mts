import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  testMatch: ['e2e/**/*.spec.{mts,mjs}', 'desktop/**/*.spec.{mts,mjs}'],
  timeout: 180_000,
  expect: { timeout: 10_000 },
  retries: 0,
  forbidOnly: true,
  workers: 1,
  fullyParallel: false,
  reporter: [['list'], ['./tools/testing/playwright-reporter.mjs']],
  outputDir: 'artifacts/playwright-results',
  use: {
    channel: 'msedge',
    headless: true,
    screenshot: 'only-on-failure',
    trace: 'off',
    video: 'off',
  },
});
