import { loadEnv } from 'vite'
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig(({ mode }) => {
  // Non-VITE_ variables (the /api proxy target) are read from .env files as well as the environment.
  const apiTarget = loadEnv(mode, process.cwd(), '').FLOWLEDGER_API_URL || 'http://127.0.0.1:8787'
  return {
    plugins: [react(), tailwindcss()],
    server: {
      port: 5173,
      proxy: { '/api': { target: apiTarget, changeOrigin: false } },
    },
    preview: { port: 4173, proxy: { '/api': { target: apiTarget } } },
    build: {
      chunkSizeWarningLimit: 1500,
    },
    test: {
      include: ['src/**/*.test.{ts,tsx}', 'server/**/*.test.ts'],
      environment: 'node',
    },
  }
})
