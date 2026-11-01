import { defineConfig } from '@playwright/test'

const port = Number(process.env.E2E_PORT ?? 5180)

export default defineConfig({
  testDir: 'e2e',
  timeout: 90_000,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${port}`,
    // Uses the locally installed Google Chrome; run `npx playwright install chromium` and drop `channel` otherwise.
    channel: process.env.E2E_CHANNEL ?? 'chrome',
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
