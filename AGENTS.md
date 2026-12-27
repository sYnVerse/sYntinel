# AGENTS.md

## Overview & Stack

`sYntinel` is a service-status monitoring, alerting, and regional-probe dashboard built with Angular, Vitest, Playwright, and Cloudflare Workers with D1 (`wrangler.jsonc`).

- Default branch: `master` (PRs target `master`).
- `src/` — Angular frontend (`src/app/`), Worker/probe/alerting/MCP/geolocation logic (`*.ts`), and Vitest specs (`*.spec.ts`).
- `migrations/` — Numbered Cloudflare D1 SQL migrations (`0001`..`0004`).
- `e2e/` — Playwright E2E suite.
- `scripts/` — `build-prod.mjs`, `deploy-with-sentry.mjs`.

## Commands & Checks

Before committing, run `npm run fmt`, `npm run lint`, `npm run test:ci`, and `npm run build:prod`.

CI (`.github/workflows/ci.yml`, Node 22) runs:

- `npm ci`
- `npm run lint` — `oxlint` (also `npm run lint:fix`).
- `npm run fmt:check` — `oxfmt --check` (run `npm run fmt` to format).
- `npm run test:ci` — `vitest run --coverage`.
- `npm run build:prod` — `node scripts/build-prod.mjs`.
- `npm run test:e2e` — `playwright test`.

Other useful scripts:

- `npm start` — `ng serve`.
- `npm run build` — `ng build`.
- `npm run preview` — Build production bundle and run local `wrangler dev`.
- `npm run deploy:preview` / `npm run deploy` — Preview or production deploy (do not run without authorization).

## CodeScene

After changing code, run `code_health_review` on the changed files. If Code Health drops, fix the issues, run the review again, and use `code_health_score` to confirm the result. Before finishing, run `pre_commit_code_health_safeguard` and only stop when it passes.

## Database & Hygiene

- Schema changes use new numbered Wrangler D1 migrations in `migrations/`; never create, alter, or drop schema at runtime.
- Keep LF (`\n`) line endings only; verify `git diff --check` is clean.
- Use Conventional Commit prefixes. Never push directly to `master` or merge PRs without authorization.
