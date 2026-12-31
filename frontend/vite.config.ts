/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    // Proxied server-side (container-to-container) so the browser always calls the
    // same host/port that served the page itself - works from localhost, a LAN IP,
    // or Tailscale alike, with no hardcoded backend address to keep in sync.
    proxy: {
      '/api': 'http://backend:8000',
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    // Playwright owns e2e/, so keep Vitest out of it.
    include: ['src/**/*.test.{ts,tsx}'],
  },
})
