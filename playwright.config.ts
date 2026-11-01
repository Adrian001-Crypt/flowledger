import { defineConfig } from '@playwright/test'

const port = Number(process.env.E2E_PORT ?? 5180)

export default defineConfig({
  testDir: 'e2e',
  timeout: 90_000,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${port}`,
    // Locally: installed Google Chrome. In CI: Playwright's bundled Chromium (`npx playwright install chromium`).
    channel: process.env.E2E_CHANNEL || (process.env.CI ? undefined : 'chrome'),
    viewport: { width: 1440, height: 900 },
    trace: 'retain-on-failure',
  },
  webServer: {
    command: `node node_modules/vite/bin/vite.js --port ${port} --strictPort`,
    port,
    reuseExistingServer: true,
    env: { FLOWLEDGER_API_URL: process.env.FLOWLEDGER_API_URL ?? 'http://127.0.0.1:8787' },
  },
})
