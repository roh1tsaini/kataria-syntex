# Deployment and maintenance

## Scope

- Owns setup, CI, release publication, signing and backups.
- Hosting policy and free budget: [AGENTS.md](AGENTS.md) Section 4.2.
- Version bump rules: [AGENTS.md](AGENTS.md) Section 4.0.1.
- Approval and secret-file rules: [AGENTS.md](AGENTS.md) Sections 4.1 and 5.
- App bindings and provider allowances: [spec.md](apps/app/spec.md) Section 11.
- Website bindings: [APP.md](apps/web/APP.md) Section 8.
- Shared document links: `docs` Worker deploy and turn-off in Section 4 and Monitoring; behavior in [spec.md](apps/app/spec.md#shared-documents).
- Rebuild gate: confirmed rules in [spec.md](apps/app/spec.md#confirmed-rebuild-requirements) are the contract. Deployment, provisioning and live migration stay paused until authorized and unfinished owner login and Telegram admin items are reviewed.

## 1. Cloudflare access

1. In GitHub, open **Settings > Secrets and variables > Actions**.
2. Add these repository secrets:

| Secret                  | Required access                                |
| ----------------------- | ---------------------------------------------- |
| `CLOUDFLARE_API_TOKEN`  | D1 Edit, Workers Edit, Workers R2 Storage Edit |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare account identifier                  |

- CI creates the website inquiry D1 database and injects its ID on the runner; no dashboard ID needs to be copied into tracked config.
- CI creates the R2 release bucket (`ks-releases`) when required.
- The owner provisions the business TiDB database (see Database setup below); CI applies its Drizzle migrations.

### Website inquiry security

1. In the Cloudflare dashboard, open **Turnstile** and add a widget for the website origin. Copy its site key and secret key.
2. Add the site key as repository variable `TURNSTILE_SITE_KEY` under **Settings > Secrets and variables > Actions > Variables**. Both website builds pass it to Next as `NEXT_PUBLIC_TURNSTILE_SITE_KEY`. It is optional: while it is empty, `deploy-web` still deploys with a warning and the inquiry form shows the security check as unavailable.
3. In `apps/web`, store the secret key as a Worker secret: `bunx wrangler secret put TURNSTILE_SECRET_KEY`. The Worker rejects every inquiry until this secret exists.

- The site key is public and copied into the exported HTML; the secret key stays private and never enters the build.
- Local development runs without either key, so the form shows the security check as unavailable.

## 2. Origins

- Set repository variable `APP_URL` to the deployed app HTTPS origin or bare hostname.
- CI normalizes `APP_URL` to HTTPS and passes its bare host to Android Gradle as `APP_HOST`. A malformed `APP_HOST` fails the build.
- Native builds bake the API origin into the shared renderer as `VITE_API_URL`; Electron main/preload builds also bake `APP_URL` into `KC_API_ORIGIN`.
- Android deep links and installer downloads use that host.
- Website origin resolution: [APP.md](apps/web/APP.md) Section 8.

## 3. Telegram and OTP setup

1. Create the Telegram bot with BotFather.
2. Add these GitHub settings privately under **Settings > Secrets and variables > Actions**:

| GitHub setting            | Kind     | Value                                                                                                                          |
| ------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `TELEGRAM_BOT_TOKEN`      | Secret   | BotFather token                                                                                                                |
| `TELEGRAM_WEBHOOK_SECRET` | Secret   | Cryptographically random, 32 to 256 characters: letters, digits, underscore or dash                                            |
| `TELEGRAM_ADMIN_ID`       | Variable | Primary owner's permanent numeric Telegram user ID; owner codes, step-up proofs and setup go only to this private chat         |
| `TELEGRAM_GROUP_ID`       | Variable | Optional. Private group's negative numeric chat ID; group commands and staff code delivery to the group are skipped without it |
| `TOTP_ENCRYPTION_KEY`     | Secret   | Canonical base64url encoding of 32 random private bytes                                                                        |

3. Send `/start` privately to the bot so it can reply to the owner.

- CI validates `TELEGRAM_ADMIN_ID`, `TELEGRAM_GROUP_ID` when set, `TELEGRAM_WEBHOOK_SECRET` (length and character rules, no whitespace) and `TOTP_ENCRYPTION_KEY` before migration or deployment.
- Deploy writes the secrets to the Worker and registers `<APP_URL>/api/telegram/webhook`. Any setup or registration error fails the deploy.
- Keep `TOTP_ENCRYPTION_KEY` stable across deployments. Replacing it without a rotation procedure makes existing encrypted sign-in codes and any remaining legacy owner authenticator rows unreadable.
- Store local Worker credentials in `apps/app/.dev.vars`, outside version control.
- Staff OTP behavior and Telegram authority: [staff sign-in](apps/app/spec.md#authentication---staff-otps) and [Telegram](apps/app/spec.md#telegram). Staff codes go to the configured private group (with the owner's protected code view as fallback); owner codes and owner step-up proofs go only to the primary owner's private chat. Email/SMS integrations are deferred and no Pingram sender is wired.
- Never copy OTP codes into deployment or diagnostic logs.
- Pre-rollout checks: verify group delivery for staff codes, private-chat delivery for owner codes and step-up proofs, command allowlist, automatic request/claim, independent device-request codes, identical central/group staff codes, original expiry after delivery failure, atomic claims, revoked/disabled-account rejection, persistent staff sessions and sliding owner sessions.

## 4. Pipeline

- Workflow: `.github/workflows/pipeline.yml`.
- `scripts/ci/plan-pipeline.ts` decides every lane from the event and the changed paths. It runs on the pinned Bun with no dependency install, writes the `plan` job outputs and appends the plan summary to the run.
- Authorized pushes to `main` deploy through the pipeline. Pull request runs execute the same validation lanes without publishing.

| Job                 | Dependency                               | Work                                                                                                 |
| ------------------- | ---------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `plan`              | Checkout with full git history           | Resolve changed paths, versions, cache keys and the live release into lane flags                     |
| `prune-artifacts`   | `plan`, runs that hand off artifacts     | Delete temporary artifacts from completed Pipeline runs                                              |
| `checks`            | `plan`                                   | Typecheck and lint affected packages, lint `packages`, check hook scripts, CI scripts and formatting |
| `web-ci`            | `plan`                                   | Build the website static export, run its tests and keep the export for the deploy                    |
| `docs-ci`           | `plan`                                   | Build the docs static export and run its tests                                                       |
| `status-ci`         | `plan`                                   | Test and build the status app and run its Playwright page checks                                     |
| `app-tests`         | `plan`                                   | Unit, API and database contracts with coverage                                                       |
| `app-build`         | `plan`                                   | Build the shared renderer and, when releasing, the Electron bundles                                  |
| `browser`           | `plan`                                   | Ten concurrent Playwright shards covering all three viewports                                        |
| `gate`              | All validation lanes                     | Fail unless every planned lane succeeded and every unplanned lane was skipped; write the run summary |
| `deploy-web`        | `gate`                                   | Download the tested export, ensure the inquiry DB, migrate, deploy the Worker                        |
| `desktop`           | `gate`, planned native release           | Five concurrent installer targets from the shared renderer and Electron bundles                      |
| `android`           | `gate`, planned native release           | Sync the shared renderer, sign the APK and verify its signature                                      |
| `publish-releases`  | `gate`, both native jobs                 | Publish installers, feeds and manifest to R2                                                         |
| `deploy-app`        | `gate`, publication finished or skipped  | Check the version floor, set Worker secrets, migrate TiDB, deploy the Worker, register the webhook   |
| `deploy-docs`       | `gate`, `deploy-app` finished or skipped | Download the tested export and deploy the `docs` Worker                                              |
| `cleanup-artifacts` | All artifact consumers                   | Delete this run's handoff artifacts and keep the latest 5 Pipeline runs                              |

- Pushes that change only Markdown, `demos/`, `design-compare/`, `apps/web/design-compare/`, `.gitignore`, `.gitattributes` or `LICENSE` start no run. Pull requests keep every path so the required `gate` check always resolves. `scripts/ci/plan-pipeline.test.ts` fails when that trigger list and the planner's ignored paths disagree, so neither side can drift.
- A push runs only the lanes its paths reach: `apps/web` builds and deploys the website, `apps/docs` builds and deploys the docs site, `apps/status` builds and tests the status app, app and shared-package changes run the app lanes, and dependency or lockfile changes run everything. `turbo_filters` carries the matching Turbo filters for `checks`.
- `checks` also lints `packages` (no Turbo scripts live there), checks the hook scripts with `sh -n`, runs the `scripts/ci` tests, lints them, rejects the em dash (U+2014) with `bun run check:text`, parses every workflow and action definition with `scripts/ci/check-workflow-yaml.ts` (it reads the directories, so a new definition is covered without editing a list), and format-checks the changed files with `scripts/ci/format-changed.ts` unless the plan asks for a full repository format check.
- Validation lanes run concurrently after `plan`. `gate` compares each lane's planned state with its result: a planned lane that did not succeed, or an unplanned lane that ran, fails the run. Keep `gate`'s check name unchanged for branch protection.
- Concurrency has two layers. The workflow keeps one group per run on `main` (`pipeline-<run_id>`), so validation never cancels or waits behind another run's native build, and one group per pull request that cancels superseded runs. Live writes then serialize on fixed per-ref groups with `cancel-in-progress: false`: `deploy-web-*`, `release-publish-*`, `deploy-app-*` and `deploy-docs-*`. `publish-releases` and `deploy-app` deliberately hold separate groups, so a later run's deploy can never evict a queued publication; inside one run, `needs` still orders publication strictly before the deploy.
- `.github/actions/setup-workspace/action.yml` centralizes pinned Bun setup, frozen installs (`HUSKY=0`) and one content-addressed package cache keyed by platform and lockfile; `node_modules` is never cached.
- `.github/actions/setup-playwright/action.yml` caches `~/.cache/ms-playwright` by the pinned `@playwright/test` version and installs only the shared libraries the runner image lacks.
- Caches follow what each lane actually writes. `checks` restores a `.turbo` cache whose key is a tree hash of every workspace from the plan. `web-ci` and `docs-ci` cache `apps/web/.next/cache` and `apps/docs/.next/cache`. `setup-playwright` caches `~/.cache/ms-playwright`. `desktop` caches the Electron toolchains and `android` caches Gradle and the Android SDK components. `app-build` runs the workspace Vite build directly, which takes under a second, and caches nothing.
- `web-ci`, `docs-ci` and `app-build` build once and upload `ks-web-out`, `ks-docs-out`, `ks-app-renderer` and `ks-app-electron`; the deploy jobs download those artifacts and never rebuild.
- `ks-app-renderer` is built once with the normalized API origin and reused by the desktop matrix, the Android APK and the deployed app Worker. `ks-app-electron` is compiled once and reused across the desktop matrix.
- `deploy-web` runs alongside native packaging after `gate`, applies D1 migrations and deploys the Worker with `bunx wrangler deploy` from the downloaded export.
- `deploy-docs` runs after `deploy-app` and deploys the `docs` Worker with `bunx wrangler deploy` from the downloaded export. The order matters: the Worker reaches the app Worker only through a private service binding to its `SharedDocuments` entrypoint, and a deploy fails while that target has never deployed ([Service bindings](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/)). It reuses `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`, needs no other secret, database or bucket and applies no migration.
- Each browser shard uses two workers and the built demo bundle that `apps/app/scripts/demo/serve-ui-test.ts` serves. CI records screenshots on failure and traces on the first retry. A pass on retry still fails validation. Test scope and commands: [spec.md](apps/app/spec.md#14-dev--test).
- Test artifacts retain for 1 day, including failed PRs. `ks-app-test-results-unit` contains coverage and JUnit results. Each `ks-app-test-results-browser-N` contains JUnit and JSON results with test timings. Failed shards also include an HTML report with available screenshots and retry traces. Artifact cleanup preserves the `ks-app-test-results` prefix until expiry or run-history cleanup, and tolerates artifacts or runs a concurrent job already deleted.
- Native packaging runs on a planned native release and matching manual dispatch targets, not routine pushes or PRs. Publication downloads only `ks-biz-app-*` installer artifacts.
- A planned native release deploys the app Worker only after successful `publish-releases`. A routine push deploys it with publication skipped. A failed native release never deploys a newer app Worker.
- Before app migration and deployment, `deploy-app` checks that the live manifest satisfies `minAppVersion` (cache bypassed, two transient-error retries, fails on invalid or insufficient version).
- `deploy-app` writes the four Worker secrets in one `wrangler secret bulk` call built by `jq` in the pipeline, so no secret reaches a log line or a file on disk.
- Only `publish-releases` writes R2 release state. Order: upload artifacts, run artifact smoke checks (stored sizes and APK SHA-256), upload Electron feeds, run feed smoke checks, write `latest.json` (activates release), prune old objects (best effort). Failed checks leave the active manifest unchanged; feed-check failure restores active feeds.
- Jobs have explicit timeouts. Temporary handoff artifacts retain for 1 day as a cleanup fallback; R2 remains release distribution.
- Planned release safeguards:
  - R2 budget: verify account-wide free allowance headroom, bound publication storage/operations (including release overlap and failed-upload cleanup) and refuse over-budget publication while preserving the last working release. Evidence and allowances: [S16](SECURITY-REVIEW.md#s16---budget-verification-gap-bound-r2-storage-and-operations-within-the-free-allowance) and [spec.md](apps/app/spec.md) Section 11.
  - Signed update metadata: keep signing access separate from R2 credentials and reject invalid releases before activation. Requirements and rollout plan: [spec.md](apps/app/spec.md) Section 12 and [backlog.md](apps/app/backlog.md).

## 5. Android signing

1. Create one release keystore using JDK `keytool` and store it with its password outside GitHub. Every update must use the same signing key and application ID; losing the key prevents in-place APK updates.

```powershell
keytool -genkeypair -v -keystore kataria-release.p12 -storetype PKCS12 -keyalg RSA -keysize 2048 -validity 10000 -alias kataria
```

2. Base64-encode the keystore privately and add these GitHub repository secrets:

| Secret                 | Value                 |
| ---------------------- | --------------------- |
| `ANDROID_KEY_BASE64`   | Base64 keystore bytes |
| `ANDROID_KEY_ALIAS`    | Key alias             |
| `ANDROID_KEY_PASSWORD` | Keystore/key password |

- CI decodes the key into `apps/android/android/keystore.properties` on the runner, builds the release APK with Gradle and verifies its signature with `apksigner`. Missing signing secrets fail the job.
- Native targets, application ID, permissions and version code: [spec.md](apps/app/spec.md) Section 5.2.

## Database setup

1. Provision a **TiDB Cloud Starter Free** MySQL-compatible instance with zero spending and no payment method (allowances: [spec.md](apps/app/spec.md) Section 11).
2. In the TiDB console, create an empty `kataria_syntex` database with character set `utf8mb4` and collation `utf8mb4_bin`. Create a separate `kataria_syntex_dev` database for local API development. Each is one complete business database, never a shard.
3. Copy the instance's MySQL connection URL, select the database, keep its explicit port (usually `4000`) and percent-encode special characters in the username or password. Keep the URL private.
4. Add the deployment URL as GitHub Actions secret `TIDB_DATABASE_URL`. CI uses it for migrations and writes it to Worker secret `DATABASE_URL`.
5. For local API work, set `DATABASE_URL` in `apps/app/.dev.vars`. For local migration commands, set the development URL privately in your shell's `DATABASE_URL` environment variable (`migrate-db.ts` does not read `.dev.vars`).

- Connection transport: the Worker uses TiDB's HTTPS SQL gateway; `migrate-db.ts` uses MySQL over TLS with certificate verification. Ensure the owner's machine and CI runner have network access to the instance.
- Start empty: there is no live business data and no backward-compatibility requirement, though existing development records must not be deleted without authorization. Initial owner setup runs through the primary owner's private Telegram `/setup MOBILE` on an empty database ([spec.md](apps/app/spec.md#owner-access-and-recovery)); remaining open items live in [backlog.md](apps/app/backlog.md#rebuild-requirements-discussion-active).
- Local migration files are prepared but unapplied. The rebuild's auth/profile and Electron IPC changes require an appropriate `minAppVersion` floor at an authorized release ([AGENTS.md](AGENTS.md) Section 4.0.1).
- History maintenance: the app Worker runs a five-minute cron (`*/5 * * * *`) with `HISTORY_PURGE_ENABLED=false` by default in `apps/app/wrangler.jsonc`. Complete migration snapshot validation and the checkpointed backfill before enabling `HISTORY_PURGE_ENABLED` during an authorized rollout; app requests never run physical purge.
- The dye catalog refresh uses the daily trigger in `apps/app/wrangler.jsonc`. Check Worker logs for `dye_catalog_refresh_failed` and the Worker's CPU-limit errors if suggestions stop receiving updates. See [Dye suggestions for recipes](apps/app/spec.md#dye-suggestions-for-recipes).
- Diagnostic and status D1 setup (live operation, paused until the owner authorizes the rollout):
  - Provision one capped D1 database for diagnostics and status (`DIAGNOSTICS_DB`), separate from website inquiries and TiDB ([spec.md](apps/app/spec.md#part-2---tech)), then replace the placeholder `database_id` of `ks-diagnostics-db` in `apps/status/wrangler.jsonc` with the provisioned id.
  - The prepared schema files in `apps/status/migrations/` are unapplied: `0001_status.sql`, `0002_collector_state.sql` and `0003_diagnostics.sql`. Apply them from `apps/status` with `bunx wrangler d1 migrations apply ks-diagnostics-db --remote` once the rollout is authorized.
  - `apps/status/wrangler.jsonc` sets default `APP_ORIGIN` and `WEBSITE_ORIGIN` values (`https://app.katariasyntex.workers.dev` and `https://web.katariasyntex.workers.dev`); replace them when the deployed origins differ. `STATUS_PROBE_TOKEN` is a private secret on the app, website and status Workers (`bunx wrangler secret put STATUS_PROBE_TOKEN`), never a plain variable.
  - Every `/api` path, including the bare prefix and `/api/*`, invokes the status Worker; static files bypass it. A Cloudflare-hosted status page is not independent monitoring. Telegram alerts and root deployment/lockfile integration remain unfinished.
- Pre-production live verification (after authorized setup):
  - TiDB HTTP interactive transactions are marked experimental; local contract tests do not prove live database correctness.
  - Verify owner setup through the private Telegram chat, staff roles and permissions ([spec.md](apps/app/spec.md#staff-accounts-and-work-permissions)), automatic code request/claim and concurrent single-use claims, reset/revocation, strict budgets, stock transactions and history rollback.
  - Verify bounded history expiry cleanup, read/restore cutoff, durable version numbering/save deduplication, retained evidence and scoped cursor lists across all shells ([spec.md](apps/app/spec.md) Part 1 and Sections 7/13).
  - Verify diagnostics Super Admin-only access, redaction, expiry, row/byte/write caps, inquiry headroom and failure isolation (stock saves must succeed and never replay if D1 or Telegram fails).

## Database changes

1. Edit `apps/app/src/server/db/schema.ts` (and its re-exported domain modules) within an authorized code task.
2. In `apps/app`, run `bun run db:generate` and review the generated SQL.
3. Apply to the database in private `DATABASE_URL` with `bun run db:migrate` (runs on the owner's machine or CI, never in a browser or native shell).

- Keep `--> statement-breakpoint` between SQL statements in every migration (`migrate-db.ts` disables multi-statements), avoid `DROP PRIMARY KEY` or unguarded `MODIFY COLUMN` on foreign-key columns for TiDB Serverless compatibility, and keep `bunx drizzle-kit check` and `bun run db:generate` clean.
- MySQL DDL commits statement by statement. After a failed migration, inspect and repair the partial schema before retrying; the script never resets or drops the database.
- App deployments apply TiDB migrations before publishing the Worker.
- Website deployments apply D1 migrations before deploying the Worker so `wrangler.jsonc` carries the real DB ID.

## Backups

- Published TiDB Starter Free MySQL behavior (checked 29 October 2026): automatic daily snapshots, one-day retention and a provider-fixed backup time. Snapshots stay with TiDB and restore to a new instance; they are not an independent portable copy. Account behavior and a restore have not been verified. [TiDB backup policy](https://docs.pingcap.com/tidbcloud/backup-and-restore-serverless/).
- Owner-selected policy: rely on TiDB's built-in snapshots for business data. Custom backup jobs, Drive integration, scheduled SQL exports and external backup storage are out of scope. Website D1 also uses no custom backup pipeline.
- Limitation: no independent copy outside the provider, no history beyond provider retention and no guarantee against losing recent work between snapshots.
- Portable SQL export remains available on explicit owner request ([TiDB SQL export](https://docs.pingcap.com/tidbcloud/serverless-export/)).
- Provider recovery verification is tracked in [backlog.md](apps/app/backlog.md).

## Releases

- Version changes are release actions; bump only in an explicitly requested commit or release ([AGENTS.md](AGENTS.md) Section 4.0.1).
- Pushing to `main` with a version above the live manifest, or when the live manifest returns HTTP 404 (first release), plans both native legs, publishes the release and then deploys the app Worker.
- A transient network error, an exhausted retry, or a manifest error that is not a 404 fails the plan instead of guessing a release, so a broken version check never publishes a downgrade or a duplicate.
- An unchanged version skips native desktop and Android packaging and records the reason in the plan summary; the rest of the plan still runs, so app changes deploy the app Worker without rebuilding installers. Bump `apps/app` version to rebuild them.
- A version below the live release fails the plan as a downgrade.
- Manual dispatch `targets`: `auto` applies the same path routing as a push, `web`, `app` and `docs` build and deploy that target, `desktop` and `android` package that platform only, `native` releases both native legs, publishes them and deploys the app, `all` runs every lane with full checks and deploys every target, and `validate` runs every validation lane without deploying. `web`, `app`, `docs`, `native` and `all` must run from `main`.
- Manual `targets: desktop` or `targets: android` builds that target only without publishing a combined release; cleanup removes the temporary artifacts at run end.
- Installer names, manifest fields, feeds and version floor: [spec.md](apps/app/spec.md) Section 12.
- Windows and Linux packaged installs require `resources/app-update.yml` and a baked feed URL; missing feed config reports `update_feed_missing`.

## Monitoring and upgrades

- Worker observability: Cloudflare dashboard > **Workers & Pages** > **app** > **Observability**. Console logs are enabled; invocation logs are disabled in `apps/app/wrangler.jsonc`.
- Docs Worker observability: Cloudflare dashboard > **Workers & Pages** > **docs** > **Observability** (console logs enabled, invocation logs disabled in `apps/docs/wrangler.jsonc`). Shared-link behaviour: [spec.md](apps/app/spec.md#shared-documents).
- Emergency turn-off for shared links: disable the `docs` Worker's `workers.dev` route in Cloudflare (**Workers & Pages** > **docs** > **Settings** > **Domains & Routes**). Every shared link then stops opening for every holder, while the app, its challans and its link records stay unchanged. Because `apps/docs/wrangler.jsonc` sets `workers_dev` to `true`, the next `docs` deploy enables that route again; setting `workers_dev` to `false` there makes the stop survive deploys, and setting it back to `true` restores the links.
- Liveness: `GET /api/health`. Readiness (authenticated with `STATUS_PROBE_TOKEN`): `GET /api/health/ready`. Pipeline failures: GitHub Actions.
- Dependency policy and update checks: [AGENTS.md](AGENTS.md) Section 4. Use Bun and required verification gates for authorized dependency changes, and check official release notes before claiming a version is current.
