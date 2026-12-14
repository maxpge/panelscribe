// Playwright configuration for the e2e tests of the browser build.
// The web server builds the user interface and starts "vite preview". The preview server sends the production CSP.
// The container has only Chromium. Set PANELSCRIBE_E2E_WEBKIT=1 to also run the tests in WebKit (for example in CI).

import { defineConfig, devices } from '@playwright/test';

const PORT = 4173;
const withWebKit = process.env.PANELSCRIBE_E2E_WEBKIT === '1';

export default defineConfig({
  testDir: './e2e',
  outputDir: './test-results',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    ...(withWebKit ? [{ name: 'webkit', use: { ...devices['Desktop Safari'] } }] : []),
  ],
  webServer: {
    command: `npx vite build && npx vite preview --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
    timeout: 120_000,
    stdout: 'ignore',
    stderr: 'pipe',
  },
});
