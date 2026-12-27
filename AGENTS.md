# AGENTS.md

## Overview & Stack
`sYntinel` is a service-status monitoring, alerting, and regional-probe dashboard built with Angular, Vitest, Playwright, and Cloudflare Workers with D1 (`wrangler.jsonc`).
- Default branch: `master` (PRs target `master`).
- `src/` — Angular frontend (`src/app/`), Worker/probe/alerting/MCP/geolocation logic (`*.ts`), and Vitest specs (`*.spec.ts`).
- `migrations/` — Numbered Cloudflare D1 SQL migrations (`0001`..`0004`).
- `e2e/` — Playwright E2E suite.
- `scripts/` — `build-prod.mjs`, `deploy-with-sentry.mjs`.

## Commands & Checks
CI (`.github/workflows/ci.yml`, Node 22) runs:
- `npm ci`
- `npm run test:ci` — `vitest run --coverage`.
- `npm run build:prod` — `node scripts/build-prod.mjs`.
- `npm run test:e2e` — `playwright test`.

Other useful scripts:
- `npm start` — `ng serve`.
- `npm run build` — `ng build`.
- `npm run preview` — Build production bundle and run local `wrangler dev`.
- `npm run deploy:preview` / `npm run deploy` — Preview or production deploy (do not run without authorization).

## Database & Hygiene
- Schema changes use new numbered Wrangler D1 migrations in `migrations/`; never create, alter, or drop schema at runtime.
- Keep LF (`\n`) line endings only; verify `git diff --check` is clean.
- Use Conventional Commit prefixes. Never push directly to `master` or merge PRs without authorization.
