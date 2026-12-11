# Status page reference (`apps/status`)

## Scope

- Owns the public status page, the five-minute probe Worker, the published summary and the diagnostics tables.
- Business rules for diagnostics and the public status page: [spec.md](../app/spec.md#part-2---tech) (the Diagnostics and Public service status bullets). Provisioning and secrets: [DEPLOY.md](../../DEPLOY.md) Database setup.
- Agent rules: [AGENTS.md](../../AGENTS.md). Workspace map: [README.md](../../README.md).

## 1. What the page shows

- One overall line: **All services operational**, **Some services disrupted**, **Services unavailable** or **Status unknown**.
- A note line with the summary time, when monitoring started, and a stale or failed-refresh warning.
- Four fixed services, labelled **Business app frontend**, **Business API and database**, **Public website frontend** and **Inquiries and database** (`src/main.ts`). Their identifiers are `app_frontend`, `app_api`, `web_frontend` and `web_inquiry` (`src/summary.ts`).
- For each service: 90 daily bars on UTC days, a day picker on touch screens, a coverage line with the availability percentage and the observed count against the scheduled count over 90 days, and the last check time. Focus or a click selects a day; the arrow keys, Home and End move between bars; the selected day is announced in a live region.
- Bar states: available, failed checks, available with missing checks, no checks (legend in `index.html`, styles in `src/style.css`).
- Incident history: first failed check, first recovery check and the previous check. Boundaries are estimated between checks and every time is shown in UTC.
- Availability comes from observed checks only. A missing check shows as unknown, never as available, and the page states that the status service shares infrastructure with the services it reports.
- The page fetches `/api/status` on load and again 60 seconds after each finished attempt, doubling on failures up to 5 minutes. It skips work while the tab is hidden and refetches when it becomes visible. Each request has an 8-second timeout and reads at most 65,536 bytes (`src/read-summary.ts`). A failed refresh keeps the last summary and marks current checks unknown; a summary older than 15 minutes is stale.

## 2. Routes

| Route            | Method    | Answer                                                                                                                                                     |
| ---------------- | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/`              | GET       | Static page from `dist/`                                                                                                                                   |
| `/api/status`    | GET, HEAD | `200` with the published summary, or `503 { error: "status_unavailable" }` when the stored summary is missing, over 65,536 bytes or fails the shape checks |
| `/api/status`    | other     | `405` with `Allow: GET, HEAD`                                                                                                                              |
| `/api`, `/api/*` | any       | `404 { error: "not_found" }` for every other API path                                                                                                      |
| any other path   | GET       | Static file only; the Worker is not invoked                                                                                                                |

- `run_worker_first` in `wrangler.jsonc` sends `/api` and `/api/*` to the Worker; every other path is served from `dist/` by the `ASSETS` binding.
- HEAD runs the same lookup and returns the same headers with no body.
- The published summary is rebuilt by the scheduled run, never by a page request, and it carries only service identifiers, check times, daily counts and incident boundaries.

## 3. Probes and schedule

- `triggers.crons` in `wrangler.jsonc` runs the Worker every 5 minutes (`*/5 * * * *`). One slot is `SLOT`, 300,000 ms, in `src/summary.ts`; a day is `DAY`, 86,400,000 ms.
- Each run probes four targets at once (`collect` in `src/worker.ts`):

| Service id     | Request                                                              |
| -------------- | -------------------------------------------------------------------- |
| `app_frontend` | `GET /` on `APP_ORIGIN`                                              |
| `app_api`      | `GET /api/health/ready` on `APP_ORIGIN` with `Authorization: Bearer` |
| `web_frontend` | `GET /` on `WEBSITE_ORIGIN`                                          |
| `web_inquiry`  | `GET /api/health/ready` on `WEBSITE_ORIGIN` with the same bearer     |

- A probe target must be an HTTPS origin with no path, query, credentials or fragment. A probe follows no redirect, gives up after 8 seconds and fails on a non-2xx answer. A readiness answer must also be JSON under 2 KB with `ready: true` and a `checkedAt` at most 10 minutes old and at most 60 seconds ahead.
- The run then records the four answers, prunes old rows and republishes the summary, in that order. Only the first accepted run in a slot is recorded, and a delayed run never backdates a check.
- Retention: raw observations keep 624 slots (52 hours); daily rows keep 90 UTC days; incidents keep 90 days and at most 500 rows. The published summary carries the four components, at most 90 days each and at most 100 incidents, and is refused above 65,536 bytes. It is stale after three slots (15 minutes).

## 4. Bindings

| Binding              | Type           | Use                                                                                       |
| -------------------- | -------------- | ----------------------------------------------------------------------------------------- |
| `DIAGNOSTICS_DB`     | D1 database    | Observations, daily rows, incidents, the published summary, monitor metadata, diagnostics |
| `ASSETS`             | Fetcher        | Built page, scripts, styles and fonts from `dist/`                                        |
| `APP_ORIGIN`         | Plain variable | Business app origin for the two app checks                                                |
| `WEBSITE_ORIGIN`     | Plain variable | Public website origin for the two website checks                                          |
| `STATUS_PROBE_TOKEN` | Secret         | Bearer token for both `GET /api/health/ready` probes                                      |

- `wrangler.jsonc` holds default values for both origins (`https://app.katariasyntex.workers.dev` and `https://web.katariasyntex.workers.dev`) and the `DIAGNOSTICS_DB` binding for `ks-diagnostics-db` with a placeholder `database_id` that is replaced after provisioning.
- `STATUS_PROBE_TOKEN` is the same private secret on the app, website and status Workers, set with `bunx wrangler secret put STATUS_PROBE_TOKEN`, never as a plain variable.
- Types: `Env` in `src/worker.ts`. Readiness on the app side: `apps/app/src/server/routes/health.ts`; on the website side: `apps/web/src/server/health.ts`.

## 5. Tables and migrations

| File                       | Adds                                                                                                                                                                          |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0001_status.sql`          | `status_observations`, `status_daily`, `status_incidents`, `status_summary` and `status_meta`, with indexes on `status_observations(slot)` and `status_incidents(started_at)` |
| `0002_collector_state.sql` | `last_slot` and `checked_at` on `status_meta`, the current-state table `status_states`, and the incident index rebuilt as `status_incidents(started_at, id)`                  |
| `0003_diagnostics.sql`     | `diagnostic_budget`, `diagnostics`, and the two triggers that cap 1,000 recorded actions a day and 10,000 stored rows                                                         |

- The three files are prepared and unapplied. Provisioning, the database id and the authorization to apply them: [DEPLOY.md](../../DEPLOY.md) Database setup.
- `src/test-d1.ts` reads every `*.sql` file in `migrations/`, sorts them by name and runs them into an in-memory SQLite database, so the tests execute the SQL that `wrangler d1 migrations apply` would run.
- Table definitions for the queries: `src/schema.ts` (Drizzle SQLite).

## 6. Cache and headers

Static files take their headers from `public/_headers`:

| Rule        | Cache-Control                                                   |
| ----------- | --------------------------------------------------------------- |
| `/*`        | `public, max-age=0, must-revalidate`                            |
| `/assets/*` | `public, max-age=31536000, immutable` (Vite hashes these names) |
| `/fonts/*`  | `public, max-age=604800, stale-while-revalidate=2678400`        |

- The page rule also sets the content security policy, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy` and `Strict-Transport-Security`.
- The Worker sets its own headers on API replies: `Cache-Control: public, max-age=60` and `X-Content-Type-Options: nosniff` on a `200`; `Cache-Control: no-store` on `503`, `404` and `405`.
- The last good `200` is stored in the `kataria-status-v1` Cache API namespace, so a database failure still answers the stored snapshot. A cache error falls back to the database read, and a failed cache write never blocks the reply.

## 7. Commands and tests

| Command             | Does                                                                                                           |
| ------------------- | -------------------------------------------------------------------------------------------------------------- |
| `bun run dev`       | Vite dev server for the page                                                                                   |
| `bun run build`     | Static build into `dist/`, the folder `wrangler.jsonc` serves                                                  |
| `bun run typecheck` | Worker project, page project and test project (`tsconfig.json`, `tsconfig.browser.json`, `tsconfig.test.json`) |
| `bun run lint`      | ESLint for the workspace                                                                                       |
| `bun run test`      | `bun test src`: collector, summary parsing, bounded read, Worker probes and the migration harness              |
| `bun run test:ui`   | Playwright page tests                                                                                          |

- `src/collector.test.ts`, `src/summary.test.ts`, `src/read-summary.test.ts`, `src/worker.test.ts` and `src/test-d1.test.ts` cover the slot rules, retention batches, summary validation, reply caps, probe failures and the migration list.
- `tests/status.spec.ts` runs in the three projects of `playwright.config.ts` (wide, phone, narrow-phone) against `http://127.0.0.1:1430`, with `/api/status` stubbed, in Light and Dark.
- Any code change under `apps/status/` runs the `status-ci` job with the status filter ([pipeline.yml](../../.github/workflows/pipeline.yml), `scripts/ci/plan-pipeline.ts`). That job runs `bun run test`, `bun run build` and the Playwright suite (`bun run test:ui`), with Chromium from the shared `setup-playwright` action.
- The workspace has no deploy job, and the rollout stays paused until the owner authorizes it.
