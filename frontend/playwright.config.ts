import { defineConfig } from '@playwright/test'

// Real-browser layout checks. Vitest runs in jsdom, which does no layout, so it can't see a
// page that is wider than the screen. The API is mocked, so no backend is needed.
export default defineConfig({
  testDir: './e2e',
  forbidOnly: !!process.env.CI,
  fullyParallel: true,
  timeout: 15_000,
  reporter: 'list',
  use: { baseURL: 'http://localhost:4173' },
  webServer: {
    command: 'npm run dev -- --port 4173 --strictPort',
    url: 'http://localhost:4173',
    // The app falls back to this same-origin path, which is what mock-api.ts intercepts.
    env: { VITE_API_BASE_URL: '/api/v1' },
  },
  projects: [
    // Narrowest phone still in common use, and a typical one.
    ...[320, 390].map((width) => ({
      name: `phone-${width}`,
      testIgnore: /desktop/,
      use: { viewport: { width, height: 844 }, isMobile: true, hasTouch: true },
    })),
    {
      name: 'desktop',
      testMatch: /desktop/,
      use: { viewport: { width: 1280, height: 800 } },
    },
  ],
})
