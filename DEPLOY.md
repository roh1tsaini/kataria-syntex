# Deployment and maintenance

## Scope

- Owns setup, CI, release publication, signing and backups.
- Hosting policy and free budget: [AGENTS.md](AGENTS.md) Section 4.2.
- Version bump rules: [AGENTS.md](AGENTS.md) Section 4.0.1.
- Approval and secret-file rules: [AGENTS.md](AGENTS.md) Sections 4.1 and 5.
- App bindings and provider allowances: [old-spec.md](apps/app/old-spec.md#11-infra-facts).
- Website bindings: [APP.md](apps/web/APP.md) Section 8.
- Rebuild gate: confirmed rules in [spec.md](apps/app/spec.md) are the contract. Deployment, provisioning and live migration stay paused until authorized and the open auth and Telegram control launch checks are reviewed.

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

### App sign-in Turnstile

Browser login and wide QR start on the app origin use their own Turnstile widget, separate from the website widget above; website keys do not work for the app host. Sign-in behavior: [spec.md](apps/app/spec.md#sign-in-otp-and-anti-abuse-security); bindings: [old-spec.md](apps/app/old-spec.md#bindings--vars).

- GitHub Actions variable `APP_TURNSTILE_SITE_KEY` reaches the app Worker as the `TURNSTILE_SITE_KEY` var, and GitHub Actions secret `APP_TURNSTILE_SECRET_KEY` reaches it as the `TURNSTILE_SECRET_KEY` secret.
- Deploy injects both bindings only when both values are non-empty, and the deploy run warns while either is unset.
- Website Turnstile settings remain separate: repository variable `TURNSTILE_SITE_KEY` and the website Worker `TURNSTILE_SECRET_KEY` secret (Website inquiry security above).

Quick setup:

1. In the Cloudflare dashboard, open **Turnstile** and add a widget for the app origin. Copy its site key and secret key.
2. In GitHub, open **Settings > Secrets and variables > Actions > Variables** and add the variable `APP_TURNSTILE_SITE_KEY` with the site key.
3. Under **Settings > Secrets and variables > Actions > Secrets**, add the secret `APP_TURNSTILE_SECRET_KEY` with the secret key.
4. Push to `main`; the deploy run picks up both values and warns while either is missing.

## 2. Origins

- Set repository variable `APP_URL` to the deployed app HTTPS origin or bare hostname.
- CI normalizes `APP_URL` to HTTPS and passes its bare host to Android Gradle as `APP_HOST`. A malformed `APP_HOST` fails the build.
- Native builds bake the API origin into the shared renderer as `VITE_API_URL`; Electron main/preload builds also bake `APP_URL` into `KC_API_ORIGIN`.
- Android deep links and installer downloads use that host.
- Website origin resolution: [APP.md](apps/web/APP.md) Section 8.

## 3. Telegram and OTP setup

1. Create the Telegram bot with BotFather.
2. Add these GitHub settings privately under **Settings > Secrets and variables > Actions**:

| GitHub setting            | Kind     | Value                                                                                                                                                                                                                            |
| ------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `TELEGRAM_BOT_TOKEN`      | Secret   | BotFather token                                                                                                                                                                                                                  |
| `TELEGRAM_WEBHOOK_SECRET` | Secret   | Cryptographically random, 32 to 256 characters: letters, digits, underscore or dash                                                                                                                                              |
| `TELEGRAM_ADMIN_ID`       | Variable | Single Telegram bot admin and configured owner's permanent numeric Telegram user ID; setup, user management and owner OTPs go only to this private chat; other users' OTPs fall back here only when `TELEGRAM_GROUP_ID` is unset |
| `TELEGRAM_GROUP_ID`       | Variable | Optional. Private group's negative numeric chat ID; receives OTPs for all other users. Group chat grants no command authority                                                                                                    |
| `TOTP_ENCRYPTION_KEY`     | Secret   | Canonical base64url encoding of 32 random private bytes; signs login admission tickets                                                                                                                                           |

3. Send `/start` privately to the bot from the configured admin chat.

- CI validates `TELEGRAM_ADMIN_ID`, `TELEGRAM_GROUP_ID` when set, `TELEGRAM_WEBHOOK_SECRET` (length and character rules, no whitespace) and `TOTP_ENCRYPTION_KEY` before migration or deployment.
- Deploy writes the secrets to the Worker and registers `<APP_URL>/api/telegram/webhook`. Any setup or registration error fails the deploy.
- Keep `TOTP_ENCRYPTION_KEY` stable across deployments. Replacing it invalidates active sign-in and QR admission tickets; users request a fresh code.
- Store local Worker credentials in `apps/app/.dev.vars`, outside version control.
- OTP behavior and Telegram control: [sign-in, OTP and anti-abuse security](apps/app/spec.md#sign-in-otp-and-anti-abuse-security), [QR code sign-in](apps/app/spec.md#qr-code-sign-in) and [People, access and Telegram control](apps/app/spec.md#people-access-and-telegram-control). The configured owner's OTPs go only to the private chat (`TELEGRAM_ADMIN_ID`); every other user's OTPs go to the configured group (`TELEGRAM_GROUP_ID`), falling back to `TELEGRAM_ADMIN_ID` only when no group is set. OTPs never go anywhere else. Only the configured admin chat runs setup and user commands, with a single-use 5-minute confirmation step on writes.
- Never copy OTP codes into deployment or diagnostic logs.
- Pre-rollout checks: verify private-chat delivery for owner OTPs, group delivery for other users' OTPs and owner private-chat fallback when no group is set, Turnstile on plain-browser login and wide QR start, automatic request/claim, 8-digit single-use OTP with hashed storage and attempt limit 5, 16-character QR code with 10-minute expiry, signed ticket and last-4-character confirmation, atomic claims, revoked/disabled-account rejection, persistent sign-in until sign-out, device revoke or disable/reset, and Telegram setup and user commands with single-use 5-minute confirmations.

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
| `app-tests`         | `plan`                                   | Unit, API and database contracts with coverage                                                       |
| `app-build`         | `plan`                                   | Build the shared renderer and, when releasing, the Electron bundles                                  |
| `browser`           | `plan`                                   | Ten concurrent Playwright shards covering all three viewports                                        |
| `gate`              | All validation lanes                     | Fail unless every planned lane succeeded and every unplanned lane was skipped; write the run summary |
| `deploy-web`        | `gate`                                   | Download the tested export, ensure the inquiry DB, migrate, deploy the Worker                        |
| `desktop`           | `gate`, planned release                  | Five concurrent installer targets from the shared renderer and Electron bundles                      |
| `android`           | `gate`, planned native release           | Sync the shared renderer, sign the APK, verify its signature and record its native version metadata  |
| `publish-releases`  | `gate`, planned desktop and Android jobs | Publish the signed web bundle, installers, feeds and manifest to R2                                  |
| `deploy-app`        | `gate`, publication finished or skipped  | Check the version floor, set Worker secrets, migrate TiDB, deploy the Worker, register the webhook   |
| `cleanup-artifacts` | All artifact consumers                   | Delete this run's handoff artifacts and keep the latest 5 Pipeline runs                              |

- Pushes that change only Markdown, `demos/`, `design-compare/`, `apps/web/design-compare/`, `.gitignore`, `.gitattributes` or `LICENSE` start no run. Pull requests keep every path so the required `gate` check always resolves. `scripts/ci/plan-pipeline.test.ts` fails when that trigger list and the planner's ignored paths disagree, so neither side can drift.
- A push runs only the lanes its paths reach: `apps/web` builds and deploys the website, app and shared-package changes run the app lanes, and dependency or lockfile changes run everything. `turbo_filters` carries the matching Turbo filters for `checks`.
- `checks` also lints `packages` (no Turbo scripts live there), checks the hook scripts with `sh -n`, runs the `scripts/ci` tests, lints them, rejects the em dash (U+2014) with `bun run check:text`, parses every workflow and action definition with `scripts/ci/check-workflow-yaml.ts` (it reads the directories, so a new definition is covered without editing a list), and format-checks the changed files with `scripts/ci/format-changed.ts` unless the plan asks for a full repository format check.
- Validation lanes run concurrently after `plan`. `gate` compares each lane's planned state with its result: a planned lane that did not succeed, or an unplanned lane that ran, fails the run. Keep `gate`'s check name unchanged for branch protection.
- Concurrency has two layers. The workflow keeps one group per run on `main` (`pipeline-<run_id>`), so validation never cancels or waits behind another run's native build, and one group per pull request that cancels superseded runs. Live writes then serialize on fixed per-ref groups with `cancel-in-progress: false`: `deploy-web-*`, `release-publish-*` and `deploy-app-*`. `publish-releases` and `deploy-app` deliberately hold separate groups, so a later run's deploy can never evict a queued publication; inside one run, `needs` still orders publication strictly before the deploy.
- `.github/actions/setup-workspace/action.yml` centralizes pinned Bun setup, frozen installs (`HUSKY=0`) and one content-addressed package cache keyed by platform and lockfile; `node_modules` is never cached.
- `.github/actions/setup-playwright/action.yml` caches `~/.cache/ms-playwright` by the pinned `@playwright/test` version and installs only the shared libraries the runner image lacks.
- Caches follow what each lane actually writes. `checks` restores a `.turbo` cache whose key is a tree hash of every workspace from the plan. `web-ci` caches `apps/web/.next/cache`. `setup-playwright` caches `~/.cache/ms-playwright`. `desktop` caches the Electron toolchains and `android` caches Gradle and the Android SDK components. `app-build` runs the workspace Vite build directly and caches nothing.
- `web-ci` and `app-build` build once and upload `ks-web-out`, `ks-app-renderer` and `ks-app-electron`; the deploy jobs download those artifacts and never rebuild.
- `ks-app-renderer` is built once with the normalized API origin and reused by the desktop matrix, the Android APK and the deployed app Worker. `ks-app-electron` is compiled once and reused across the desktop matrix.
- `deploy-web` runs alongside native packaging after `gate`, applies D1 migrations and deploys the Worker with `bunx wrangler deploy` from the downloaded export.
- Each browser shard uses two workers and the built Dev mode bundle that `apps/app/scripts/demo/serve-ui-test.ts` serves. CI records screenshots on failure and traces on the first retry. A pass on retry still fails validation. Test scope and commands: [old-spec.md](apps/app/old-spec.md#14-dev--test).
- Test artifacts retain for 1 day, including failed PRs. `ks-app-test-results-unit` contains coverage and JUnit results. Each `ks-app-test-results-browser-N` contains JUnit and JSON results with test timings. Failed shards also include an HTML report with available screenshots and retry traces. Artifact cleanup preserves the `ks-app-test-results` prefix until expiry or run-history cleanup, and tolerates artifacts or runs a concurrent job already deleted.
- Desktop packaging runs on a planned release and matching manual dispatch targets, not routine pushes or PRs. Android packaging runs only for a release that changes `apps/android/`, the initial release (live manifest returns 404) or explicit `native` and `all` targets; an ordinary app/UI version release publishes its web bundle and desktop installers without forcing an APK. Publication downloads `ks-biz-app-*` installers when desktop or Android ran and `ks-app-renderer` for the web bundle.
- A planned release deploys the app Worker only after successful `publish-releases`. A routine push deploys it with publication skipped. A failed release or publication never deploys a newer app Worker.
- Before app migration and deployment, `deploy-app` checks that the live manifest satisfies `minAppVersion` (cache bypassed, two transient-error retries, fails on invalid or insufficient version).
- `deploy-app` writes the four Worker secrets in one `wrangler secret bulk` call built by `jq` in the pipeline, so no secret reaches a log line or a file on disk.
- Only `publish-releases` writes R2 release state. Order: upload versioned immutable artifacts (web bundle zip, APK and desktop installers), run artifact smoke checks (stored sizes and GET SHA-256 for the zip and APK), upload Electron feeds and run feed smoke checks, upload the signed web-bundle envelope and verify its signature and payload with `UPDATE_PUBLIC_KEY`, write `latest.json` (activates release), prune old objects (best effort). A failed check leaves the previous manifest live; failures during activation restore the previous feeds, signed envelope and manifest. Retention keeps the active signed envelope, its referenced bundle, and every artifact referenced by the active manifest (including a carried-forward APK or desktop build) and their blockmaps.
- `release-publish-*` serializes web-only and native publication so one release cannot overwrite another's metadata or retention; `deploy-app-*` holds a separate fixed group ordered after publication by `needs`.
- Jobs have explicit timeouts. Temporary handoff artifacts retain for 1 day as a cleanup fallback; R2 remains release distribution.
- Planned release safeguards:
  - R2 budget: verify account-wide free allowance headroom, bound publication storage/operations (including release overlap and failed-upload cleanup) and refuse over-budget publication while preserving the last working release. Evidence and allowances: [S16](SECURITY-REVIEW.md#s16---budget-verification-gap-bound-r2-storage-and-operations-within-the-free-allowance) and [old-spec.md](apps/app/old-spec.md#11-infra-facts).
  - Signed update metadata: keep signing access separate from R2 credentials and reject invalid releases before activation. Setup: Update signing below. Requirements: [old-spec.md](apps/app/old-spec.md#12-updates--versioning) and [backlog.md](apps/app/backlog.md).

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
- Native targets, application ID, permissions and version code: [old-spec.md](apps/app/old-spec.md#52-android-native-project).

### Update signing

- The web bundle envelope is signed with a separate ECDSA P-256 key, never the Android APK keystore or Cloudflare credentials.
- GitHub settings under **Settings > Secrets and variables > Actions**:

| Setting                      | Kind     | Value                                                                                             |
| ---------------------------- | -------- | ------------------------------------------------------------------------------------------------- |
| `UPDATE_SIGNING_PRIVATE_KEY` | Secret   | ECDSA P-256 private key, PKCS#8 PEM or base64 DER; never printed or committed                     |
| `UPDATE_KEY_ID`              | Variable | Short stable key identifier embedded in the signed envelope                                       |
| `UPDATE_PUBLIC_KEY`          | Variable | ECDSA P-256 public key, SPKI PEM or base64 DER; pinned by native clients and used by CI to verify |

- Generate the pair privately, for example with OpenSSL:

```bash
openssl ecparam -name prime256v1 -genkey -noout -out update-signing-key.pem
openssl pkcs8 -topk8 -nocrypt -in update-signing-key.pem -out update-signing-key.pkcs8.pem
openssl ec -in update-signing-key.pkcs8.pem -pubout -out update-public-key.pem
```

- CI signs the exact UTF-8 `payload` JSON string with ECDSA P-256 and SHA-256, encodes the DER signature as base64, and verifies the result with `UPDATE_PUBLIC_KEY` before activation. The Android job passes `UPDATE_PUBLIC_KEY` and `UPDATE_KEY_ID` to Gradle as build properties so the APK pins the same verification key. The private key never reaches a log line, shell argument echo or committed file.
- Cross-runtime verification: before rollout, verify one CI-produced envelope and a fixed test vector in Node (`crypto.verify("sha256", payloadBytes, { key, dsaEncoding: "der" }, signature)`), OpenSSL (`openssl dgst -sha256 -verify update-public-key.pem -signature signature.der payload.json`) and Android (`Signature.getInstance("SHA256withECDSA")` over the exact UTF-8 payload bytes, DER signature). Keep the public key pinned in native builds; never trust a key fetched only from release hosting.

## Database setup

1. Provision a **TiDB Cloud Starter Free** MySQL-compatible instance with zero spending and no payment method (allowances: [old-spec.md](apps/app/old-spec.md#provider-allowances)).
2. In the TiDB console, create an empty `kataria_syntex` database with character set `utf8mb4` and collation `utf8mb4_bin`. Create a separate `kataria_syntex_dev` database for local API development. Each is one complete business database, never a shard.
3. Copy the instance's MySQL connection URL, select the database, keep its explicit port (usually `4000`) and percent-encode special characters in the username or password. Keep the URL private.
4. Add the deployment URL as GitHub Actions secret `TIDB_DATABASE_URL`. CI uses it for migrations and writes it to Worker secret `DATABASE_URL`.
5. For local API work, set `DATABASE_URL` in `apps/app/.dev.vars`. For local migration commands, set the development URL privately in your shell's `DATABASE_URL` environment variable (`migrate-db.ts` does not read `.dev.vars`).

- Connection transport: the Worker uses TiDB's HTTPS SQL gateway; `migrate-db.ts` uses MySQL over TLS with certificate verification. Ensure the owner's machine and CI runner have network access to the instance.
- Start empty: there is no live business data and no backward-compatibility requirement, though existing development records must not be deleted without authorization. Initial setup runs through the configured Telegram admin's private `/setup MOBILE` on an empty database ([spec.md](apps/app/spec.md#people-access-and-telegram-control)); remaining open items live in [backlog.md](apps/app/backlog.md#rebuild-requirements).
- Local migration files are prepared but unapplied. The rebuild's auth/profile and Electron IPC changes require an appropriate `minAppVersion` floor at an authorized release ([AGENTS.md](AGENTS.md) Section 4.0.1).
- History maintenance: the app Worker runs a five-minute cron (`*/5 * * * *`) with `HISTORY_PURGE_ENABLED=false` by default in `apps/app/wrangler.jsonc`. Complete migration snapshot validation and the checkpointed backfill before enabling `HISTORY_PURGE_ENABLED` during an authorized rollout; app requests never run physical purge.
- Diagnostics D1 setup (live operation, paused until the owner authorizes the rollout): the prepared schema is `apps/app/diagnostics-migrations/0003_diagnostics.sql`, and the optional `DIAGNOSTICS_DB` binding stays unprovisioned until then ([old-spec.md](apps/app/old-spec.md#part-2---tech)).
- Pre-production live verification (after authorized setup):
  - TiDB HTTP interactive transactions are marked experimental; local contract tests do not prove live database correctness.
  - Verify owner setup through the private Telegram chat, user management commands and confirmations, OTP delivery routing, QR self-sign-in, automatic code request/claim and concurrent single-use claims, reset/revocation, strict budgets, stock transactions and history rollback ([spec.md](apps/app/spec.md#people-access-and-telegram-control), [spec.md](apps/app/spec.md#sign-in-otp-and-anti-abuse-security), [spec.md](apps/app/spec.md#qr-code-sign-in)).
  - Verify bounded history expiry cleanup, read/restore cutoff, durable version numbering/save deduplication, retained evidence and scoped cursor lists across all shells ([old-spec.md](apps/app/old-spec.md#7-api), [old-spec.md](apps/app/old-spec.md#13-caching)).
  - Verify diagnostics Telegram admin-only access, redaction, expiry, row/byte/write caps, inquiry headroom and failure isolation (stock saves must succeed and never replay if D1 or Telegram fails).

## Database changes

1. Edit `apps/app/src/server/db/schema.ts` (and its re-exported domain modules) within an authorized code task.
2. In `apps/app`, run `bun run db:generate` and review the generated SQL.
3. Apply to the database in private `DATABASE_URL` with `bun run db:migrate` (runs on the owner's machine or CI, never in a browser or native shell).

- Keep `--> statement-breakpoint` between SQL statements in every migration (`migrate-db.ts` disables multi-statements), avoid `DROP PRIMARY KEY` or unguarded `MODIFY COLUMN` on foreign-key columns for TiDB Serverless compatibility, and keep `bunx drizzle-kit check` and `bun run db:generate` clean.
- MySQL DDL commits statement by statement. After a failed migration, inspect and repair the partial schema before retrying; the script never resets or drops the database.
- App deployments apply TiDB migrations before publishing the Worker.
- Website deployments apply D1 migrations before deploying the Worker so `wrangler.jsonc` carries the real DB ID.
- The linear migration history in `apps/app/drizzle/` carries the schema cleanup: applying it drops the `owner_authenticators` table, drops the legacy `parties` columns `booking_station`, `godown_address` and `distance_km`, drops `companies.terms`, replaces the `color_recipes` schema with its linked Denier (`quality_id`), linked color and note fields, and runs `20261221203156_cleanup_auth_management`, `20261221211652_blue_kronos`, `20261221214945_spotty_prowler`, `20261222094850_tare_weight_kg_applies_to`, `20261222110443_nebulous_robbie_robertson` and `20261222234348_remove_packing_add_challan_drafts`. `20261221203156_cleanup_auth_management` creates `login_codes`, adds `users.auth_version`, `qr_logins.approver_auth_version` and `telegram_pending_actions.chat_id`, makes `operation_records.company_id` and `users.phone` required, removes the retired staff-login, work-role, Telegram admin allowlist and owner-proof tables and columns, and drops legacy QR and user columns. `20261221211652_blue_kronos` clears existing `color_recipes` rows, removes the unused built-in In-house party and job-worker seed, links `color_recipes.quality_id` to `qualities.id`, and drops `color_recipes.denier`, `companies.mobile` and `job_workers.capacity_cones`. `20261221214945_spotty_prowler` deletes the `RT1` settings row from `operation_series_settings` and `RT1` rows from `operation_sequences`, deletes `operation_batch_allocations` and `packing_box_links` for legacy `return` and `custom` challans, rewrites those legacy challan records in `operation_records` to standalone custom challans (removes `orderLink`, sets `challanType` to `custom`, clears `orderId` and `orderNo`, nulls non-empty `sourceBatchId` values and updates `updated_at`), rewrites legacy `return` and `custom` challan JSON in `history` (`data` and `before_data`) to standalone custom challans (removes `orderLink`, sets `challanType` to `custom`, clears `orderId` and `orderNo` and nulls non-empty `sourceBatchId` values), recomputes `batches.allocated_kg` from live `job_work_send` and `delivery` challan rows, incrementing `stock_revision` and updating `updated_at` where the allocation changes, and adds nullable `prefix` and `suffix` `varchar(24)` columns to `operation_series_settings`. `20261222094850_tare_weight_kg_applies_to` adds `weight_kg` double and `applies_to` varchar(8) default `'cone'` not null to `tare_items`, backfills `weight_kg` from `grams / 1000` rounded to 3 decimals where `grams` is not null, and drops `grams`. `20261222110443_nebulous_robbie_robertson` adds nullable `swatch_hex` varchar(7) to `color_recipes` for the optional saved lowercase hex yarn swatch color. `20261222234348_remove_packing_add_challan_drafts` creates `challan_drafts`, renames `packing_box_links` to `operation_box_links` and its `packing_id` column to `record_id`, and deletes legacy `packing` records together with their box links, batch allocations, batches and retained history snapshots. `20261223022832_remove_packing_stock` drops `batches`, `operation_batch_allocations` and `operation_box_links`, deletes the `BOX` series settings and sequences, and removes `sourceBatchId`, `batchId` and `alreadyPacked` from surviving operation, draft and history JSON while preserving direct row values. Pre-0.87 test `operation_records` rows and tare master `history` rows must be cleared or reseeded on dev databases; the app is pre-production. Take and verify a backup before running any migration against a live database.

## Backups

- Published TiDB Starter Free MySQL behavior (checked 29 October 2026): automatic daily snapshots, one-day retention and a provider-fixed backup time. Snapshots stay with TiDB and restore to a new instance; they are not an independent portable copy. Account behavior and a restore have not been verified. [TiDB backup policy](https://docs.pingcap.com/tidbcloud/backup-and-restore-serverless/).
- Owner-selected policy: rely on TiDB's built-in snapshots for business data. Custom backup jobs, Drive integration, scheduled SQL exports and external backup storage are out of scope. Website D1 also uses no custom backup pipeline.
- Limitation: no independent copy outside the provider, no history beyond provider retention and no guarantee against losing recent work between snapshots.
- Portable SQL export remains available on explicit owner request ([TiDB SQL export](https://docs.pingcap.com/tidbcloud/serverless-export/)).
- Provider recovery verification is tracked in [backlog.md](apps/app/backlog.md).

## Releases

- Version bumps and pushes follow [AGENTS.md](AGENTS.md) Section 4.0.1.
- Pushing to `main` with a version above the live manifest, or when the live manifest returns HTTP 404 (first release), plans a release and then deploys the app Worker. An ordinary app/UI version release publishes the signed web bundle and desktop installers without forcing Android packaging; a release that changes `apps/android/`, the initial release and explicit `native` or `all` targets also package and publish the APK.
- A transient network error, an exhausted retry, or a manifest error that is not a 404 fails the plan instead of guessing a release, so a broken version check never publishes a downgrade or a duplicate.
- An unchanged version skips desktop, Android and web-bundle publication and records the reason in the plan summary; the rest of the plan still runs, so app changes deploy the app Worker without rebuilding installers. Bump `apps/app` version to publish a release.
- A version below the live release fails the plan as a downgrade. Publication also refuses an app/web downgrade and an Android `versionCode` below the live manifest.
- Web bundle and native Android versions are independent. `apps/app` `version` is the app/web version and the top-level manifest `version`; the APK's own `versionName` and `versionCode`, read from the built APK into `android-meta.json`, are published as `android.version` and `android.versionCode`. A web-only release carries forward the previous `android` metadata and APK so phones keep the latest native build.
- Every web bundle declares `minNativeVersionCode`, read from `minNativeVersionCode` in `apps/app/package.json` (or `MIN_NATIVE_VERSION_CODE` when set). It must be a positive Android versionCode; publication fails when it is missing. Keep it unchanged for ordinary web releases. Raise it only when the web bundle needs a newer native capability, in the same release as the `apps/android/` change that publishes that capability.
- R2 layout and manifest contract:
  - `app/android/latest.json`: `version` (app/web), `releasedAt`, `web.manifest` (`/releases/app/android/bundles/latest.json`), optional `android` with `apk`, `sha256`, `size`, `version` and numeric `versionCode`, and `desktop` installer paths. A platform key appears only when published or carried forward from the active manifest.
  - `app/android/bundles/Threads-<version>.zip`: deterministic zip of the built `apps/app/dist` renderer, including `index.html` and `assets`, served immutable with `application/zip`.
  - `app/android/bundles/latest.json`: signed envelope `{ "schema": 1, "keyId": "...", "payload": "...", "signature": "..." }`. `payload` is the exact UTF-8 JSON string signed with ECDSA P-256 SHA-256; `signature` is base64 DER. Payload JSON is `{ "schema": 1, "version": "...", "releasedAt": "...", "bundle": "/releases/app/android/bundles/Threads-<version>.zip", "sha256": "...", "size": 123, "minNativeVersionCode": 11000000 }`.
  - `app/android/Threads-<nativeVersion>.apk`: CI-signed private APK, published only for native Android releases.
- Manual dispatch `targets`: `auto` applies the same path routing as a push, `web` and `app` build and deploy that target, `desktop` and `android` package that platform only, `native` packages desktop and Android, publishes the web bundle, installers and APK and deploys the app, `all` runs every lane with full checks and deploys every target, and `validate` runs every validation lane without deploying. `web`, `app`, `native` and `all` must run from `main`.
- Manual `targets: desktop` or `targets: android` builds that target only without publishing a combined release; cleanup removes the temporary artifacts at run end.
- Installer names, manifest fields, feeds and version floor: [old-spec.md](apps/app/old-spec.md#12-updates--versioning).
- Windows and Linux packaged installs require `resources/app-update.yml` and a baked feed URL; missing feed config reports `update_feed_missing`.

## Monitoring and upgrades

- Worker observability: Cloudflare dashboard > **Workers & Pages** > **app** > **Observability**. Console logs are enabled; invocation logs are disabled in `apps/app/wrangler.jsonc`.
- Liveness: `GET /api/health`. Pipeline failures: GitHub Actions.
- Dependency policy and update checks: [AGENTS.md](AGENTS.md) Section 4. Use Bun and required verification gates for authorized dependency changes, and check official release notes before claiming a version is current.
