import { defineConfig, devices } from '@playwright/test';

const PORT = 4173;

export default defineConfig({
  testDir: 'tests/e2e',
  // Timing budgets (fps, long tasks, load ms) are tuned for a real machine; a shared CI runner has no GPU and a slow
  // CPU, so they fail at random there. On CI they run in their own informational job (E2E_PERF=1), not the gate.
  testIgnore: process.env.CI && !process.env.E2E_PERF ? /(^|\/)([\w]+-)?perf\.spec\.ts$/ : undefined,
  globalSetup: './tests/e2e/global-setup.ts',
  timeout: 180_000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', use: { ...devices['Pixel 7'] }, grep: /@mobile/ },
  ],
  webServer: {
    command: 'npm run build && npm run preview',
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 240_000,
  },
});
