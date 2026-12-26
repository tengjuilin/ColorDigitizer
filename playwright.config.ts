// End-to-end tests (npm run e2e): the production build in the installed Google Chrome, driven by mouse and keyboard.
// No browser download, as for scripts/perf. Set CHROME_PATH to use another Chrome or Chromium, and E2E_PORT when
// 8018 is taken.
import { defineConfig } from '@playwright/test';

const PORT = Number(process.env.E2E_PORT) || 8018;
const CI = !!process.env.CI;
const launch = process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' };

export default defineConfig({
  testDir: 'tests/e2e',
  // Failure screenshots and traces (git-ignored).
  outputDir: 'test-results',
  fullyParallel: true,
  // Each page decodes figures and runs the pixel code: more workers than this only makes them wait for each other.
  workers: CI ? 2 : 4,
  forbidOnly: CI,
  // A retry would hide a race in the app, so there are none.
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: CI ? [['list'], ['github']] : 'list',
  use: {
    baseURL: `http://127.0.0.1:${PORT}/`,
    viewport: { width: 1400, height: 900 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    ...launch,
  },
  webServer: {
    command: `npm run build && npx vite preview --port ${PORT} --strictPort`,
    url: `http://127.0.0.1:${PORT}/extract.html`,
    // Never test another checkout's server.
    reuseExistingServer: false,
    timeout: 180_000,
  },
});
