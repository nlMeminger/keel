# Keel frontend

React + TypeScript SPA (Vite), TanStack Query for server state, React Router for routing.

See the repo root [CLAUDE.md](../CLAUDE.md), [SPEC.md](../SPEC.md), and [API_SPEC.md](../API_SPEC.md) for design/build context.

## Commands

- `npm run dev` — dev server
- `npm run build` — typecheck + production build
- `npm run lint` — ESLint
- `npm run format` — Prettier write
- `npm test` — Vitest
- `npm run test:layout` — opens every page at phone widths in Chromium and fails if anything overflows (`npx playwright install chromium` once first)
