# Deployment and maintenance

## Scope

- Owns setup, CI, release publication, signing and backups.
- Hosting policy and free budget: [AGENTS.md](AGENTS.md) Section 4.2.
- Version bump rules: [AGENTS.md](AGENTS.md) Section 4.0.1.
- Approval and secret-file rules: [AGENTS.md](AGENTS.md) Sections 4.1 and 5.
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
- CI creates the R2 release bucket (`threads-releases`) when required.
- The owner provisions the business TiDB database (see Database setup below); CI applies its Drizzle migrations.

### Website inquiry security

1. In the Cloudflare dashboard, open **Turnstile** and add a widget for the website origin. Copy its site key and secret key.
2. Add the site key as repository variable `TURNSTILE_SITE_KEY` under **Settings > Secrets and variables > Actions > Variables**. Both website builds pass it to Next as `NEXT_PUBLIC_TURNSTILE_SITE_KEY`. It is optional: while it is empty, `deploy-web` still deploys with a warning and the inquiry form shows the security check as unavailable.
3. In `apps/web`, store the secret key as a Worker secret: `bunx wrangler secret put TURNSTILE_SECRET_KEY`. The Worker rejects every inquiry until this secret exists.

- The site key is public and copied into the exported HTML; the secret key stays private and never enters the build.
- Local development runs without either key, so the form shows the security check as unavailable.

### App sign-in Turnstile

Browser login and wide QR start on the app origin use their own Turnstile widget, separate from the website widget above; website keys do not work for the app host. Sign-in behavior: [spec.md](apps/app/spec.md#sign-in-otp-and-anti-abuse-security).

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
- The app Worker is `threads`, served at `threads.katariasyntex.workers.dev`; the website Worker is `web`.
- First deployment on a new address: its manifest path must answer HTTP 404, so delete any placeholder Worker of that name. Run the Pipeline manually with `targets: app`, so the Worker can serve `/releases/*`, then with `targets: native`. Release smoke checks read through that Worker, so a native release cannot publish before it.
- CI normalizes `APP_URL` to HTTPS and passes its bare host to Android Gradle as `APP_HOST`. A malformed `APP_HOST` fails the build.
- AI apps connect to the same origin: `/mcp`, `/oauth/*` and `/.well-known/oauth-*` run the Worker first ([wrangler.jsonc](apps/app/wrangler.jsonc)). They need no new secret or paid service: `TOTP_ENCRYPTION_KEY` signs what they use, so replacing it ends unused codes and makes every AI app register again.
- Native builds bake the API origin into the shared renderer as `VITE_API_URL`; Electron main/preload builds also bake `APP_URL` into `KC_API_ORIGIN`.
- Android deep links and installer downloads use that host.
- Website origin resolution: [APP.md](apps/web/APP.md) Section 8.

## 3. Telegram and OTP setup

1. Create the Telegram bot with BotFather. Leave its group privacy mode on: it only needs to receive commands, button presses and replies to its own messages, and it needs no admin rights in the group.
2. Create the trusted group: a private group holding only people with full control, with the bot added. Only the developer should be able to add members (turn **Add members** off for members and keep no invite link).
3. Add these GitHub settings privately under **Settings > Secrets and variables > Actions**:

| GitHub setting            | Kind   | Value                                                                                                                                                                  |
| ------------------------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `TELEGRAM_BOT_TOKEN`      | Secret | BotFather token                                                                                                                                                        |
| `TELEGRAM_WEBHOOK_SECRET` | Secret | Cryptographically random, 32 to 256 characters: letters, digits, underscore or dash                                                                                    |
| `TELEGRAM_ADMIN_ID`       | Secret | The developer's permanent numeric Telegram user ID: private-chat control, `/setup` and the developer's codes                                                           |
| `TELEGRAM_GROUP_ID`       | Secret | The trusted group's negative numeric chat ID: control of admins and staff, and their codes and alerts. While unset, those go to the developer and no group has control |
| `TOTP_ENCRYPTION_KEY`     | Secret | Canonical base64url encoding of 32 random private bytes; signs login admission tickets and, through a derived key, hashes created and setup codes                      |

4. Send `/start` privately to the bot from the developer's account.

- The two Telegram IDs are GitHub secrets because this repository is public: Actions logs print variables in full and mask secrets.
- CI validates `TELEGRAM_ADMIN_ID`, `TELEGRAM_GROUP_ID` when set, `TELEGRAM_WEBHOOK_SECRET` (length and character rules, no whitespace) and `TOTP_ENCRYPTION_KEY` before migration or deployment.
- Deploy writes the secrets to the Worker, registers `<APP_URL>/api/telegram/webhook` with `allowed_updates: ["message","callback_query"]`, and sets the bot command menu (`menu` and `cancel`). Any setup or registration error fails the deploy.
- Keep `TOTP_ENCRYPTION_KEY` stable across deployments. Replacing it invalidates active sign-in and QR admission tickets and waiting created codes; users request or are given a fresh code.
- Telegram turns a group into a supergroup when some settings change (for example making history visible to new members), and the chat ID changes. Update `TELEGRAM_GROUP_ID` and deploy again; until then the group has no control and receives no codes.
- Store local Worker credentials in `apps/app/.dev.vars`, outside version control.
- Behavior: [sign-in, OTP and anti-abuse security](apps/app/spec.md#sign-in-otp-and-anti-abuse-security), [QR code sign-in](apps/app/spec.md#qr-code-sign-in) and [People, access and Telegram control](apps/app/spec.md#people-access-and-telegram-control).
- Never copy sign-in codes into deployment or diagnostic logs.
- Pre-rollout checks: verify developer codes reaching only the private chat; staff and admin codes reaching the group, or the private chat when no group is set; group commands from a member posting as themselves and the refusal of anonymous posts; Turnstile on plain-browser login and wide QR start; request and claim of an 8-character code and of a created code; the 16-character QR code with 10-minute expiry, signed ticket and last-4-character confirmation; blocked and revoked rejection; persistent sign-in; and single-use 5-minute Telegram confirmations.

## 4. Pipeline

- Workflow: `.github/workflows/pipeline.yml`.
- A push to `main` is compared with the last push whose run succeeded, so work from a failed run is tested, deployed and published by the next push.
- `scripts/ci/plan-pipeline.ts` decides every lane from the event and the changed paths. It runs on the pinned Bun with no dependency install, writes the `plan` job outputs and appends the plan summary to the run.
- Authorized pushes to `main` deploy through the pipeline. Pull request runs execute the same validation lanes without publishing.

| Job                 | Dependency                               | Work                                                                                                 |
| ------------------- | ---------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `plan`              | Checkout with full git history           | Resolve changed paths, versions, cache keys and the live release into lane flags                     |
| `checks`            | `plan`                                   | Typecheck and lint affected packages, lint `packages`, check hook scripts, CI scripts and formatting |
| `web-ci`            | `plan`                                   | Build the website static export, run its tests and keep the export for the deploy                    |
| `app-tests`         | `plan`                                   | Unit, API and database contracts with coverage                                                       |
| `app-build`         | `plan`                                   | Build the shared renderer and, when releasing, the Electron bundles                                  |
| `browser`           | `plan`                                   | Ten concurrent Playwright shards covering all three viewports                                        |
| `gate`              | All validation lanes                     | Fail unless every planned lane succeeded and every unplanned lane was skipped; write the run summary |
| `deploy-web`        | `gate`                                   | Download the tested export, ensure the inquiry DB, migrate, deploy the Worker                        |
| `desktop`           | `app-build`, planned release             | Five concurrent installer targets from the shared renderer and Electron bundles                      |
| `android`           | `app-build`, planned native release      | Sync the shared renderer, sign the APK, verify its signature and record its native version metadata  |
| `publish-releases`  | `gate`, planned desktop and Android jobs | Publish the signed web bundle, installers, feeds and manifest to R2                                  |
| `deploy-app`        | `gate`, publication finished or skipped  | Check the version floor, set Worker secrets, migrate TiDB, deploy the Worker, register the webhook   |
| `cleanup-artifacts` | All artifact consumers                   | Delete a successful run's handoff artifacts; keep the latest 5 runs and the last successful push run |

- Pushes that change only Markdown, `design-compare/`, `apps/web/design-compare/`, `.gitignore`, `.gitattributes` or `LICENSE` start no run. Pull requests keep every path so the required `gate` check always resolves. `scripts/ci/plan-pipeline.test.ts` fails when that trigger list and the planner's ignored paths disagree, so neither side can drift.
- A push runs only the lanes its paths reach: `apps/web` builds and deploys the website, app and shared-package changes run the app lanes, and dependency or lockfile changes run everything. `turbo_filters` carries the matching Turbo filters for `checks`.
- `checks` also lints `packages` (no Turbo scripts live there), checks the hook scripts with `sh -n`, runs the `scripts/ci` tests, lints them, rejects the em dash (U+2014) with `bun run check:text`, parses every workflow and action definition with `scripts/ci/check-workflow-yaml.ts` (it reads the directories, so a new definition is covered without editing a list), and format-checks the changed files with `scripts/ci/format-changed.ts` unless the plan asks for a full repository format check.
- Validation lanes run concurrently after `plan`. `gate` compares each lane's planned state with its result: a planned lane that did not succeed, or an unplanned lane that ran, fails the run. Keep `gate`'s check name unchanged for branch protection.
- Concurrency has two layers. Pushes to `main` share one group and run one at a time, in order, so an older run never goes live over a newer one and no two runs package the same version. Only the newest push waits, and its plan covers every push it replaced. Manual runs keep their own group, and each pull request cancels its superseded runs. Live writes then serialize on fixed per-ref groups with `cancel-in-progress: false`: `deploy-web-*`, `release-publish-*` and `deploy-app-*`. `publish-releases` and `deploy-app` deliberately hold separate groups, so a later run's deploy can never evict a queued publication; inside one run, `needs` still orders publication strictly before the deploy.
- `.github/actions/setup-workspace/action.yml` centralizes pinned Bun setup, frozen installs (`HUSKY=0`) and one content-addressed package cache keyed by platform and lockfile (on Windows it sits on the faster checkout drive); `node_modules` is never cached.
- `.github/actions/setup-playwright/action.yml` caches `~/.cache/ms-playwright` by the pinned `@playwright/test` version and installs only the shared libraries the runner image lacks.
- Caches follow what each lane actually writes. `checks` restores a `.turbo` cache whose key is a tree hash of every workspace from the plan. `web-ci` caches `apps/web/.next/cache`. `setup-playwright` caches `~/.cache/ms-playwright`. `desktop` caches the Electron toolchains and `android` caches Gradle and the Android SDK components. `app-build` runs the workspace Vite build directly and caches nothing.
- Desktop and Android packaging starts after `app-build`, beside the tests, and `publish-releases` waits for both packaging and `gate`. A failed run keeps its handoff artifacts for a day, so **Re-run failed jobs** repeats only what failed.
- `web-ci` and `app-build` build once and upload `ks-web-out`, `threads-renderer` and `threads-electron`; the deploy jobs download those artifacts and never rebuild.
- `threads-renderer` is built once with the normalized API origin and reused by the desktop matrix, the Android APK and the deployed app Worker. `threads-electron` is compiled once and reused across the desktop matrix.
- `deploy-web` runs after `gate`, applies D1 migrations and deploys the Worker with `bunx wrangler deploy` from the downloaded export.
- Each browser shard uses three workers and the built Dev mode bundle that `apps/app/tests/ui/serve.ts` serves. CI records screenshots on failure and traces on the first retry. A pass on retry still fails validation.
- Test artifacts retain for 1 day, including failed PRs. `threads-test-results-unit` contains coverage and JUnit results. Each `threads-test-results-browser-N` contains JUnit and JSON results with test timings. Failed shards also include an HTML report with available screenshots and retry traces. Artifact cleanup preserves the `threads-test-results` prefix until expiry or run-history cleanup.
- Desktop packaging runs on a planned release and matching manual dispatch targets, not routine pushes or PRs. Android packaging runs only for a release that changes `apps/android/`, the initial release (live manifest returns 404) or explicit `native` and `all` targets; an ordinary app/UI version release publishes its web bundle and desktop installers without forcing an APK. Publication downloads `threads-installer-*` installers when desktop or Android ran and `threads-renderer` for the web bundle.
- A planned release deploys the app Worker only after successful `publish-releases`. A routine push deploys it with publication skipped. A failed release or publication never deploys a newer app Worker.
- Before app migration and deployment, `deploy-app` checks that the live manifest satisfies `minAppVersion` (cache bypassed, two transient-error retries, passes when no release exists yet, fails on invalid or insufficient version).
- `deploy-app` writes the four Worker secrets in one `wrangler secret bulk` call built by `jq` in the pipeline, so no secret reaches a log line or a file on disk.
- Only `publish-releases` writes R2 release state. Order: upload versioned immutable artifacts (web bundle zip, APK and desktop installers), run artifact smoke checks (stored sizes and GET SHA-256 for the zip and APK), upload Electron feeds and run feed smoke checks, upload the signed web-bundle envelope and verify its signature and payload with `UPDATE_PUBLIC_KEY`, write `latest.json` (activates release), prune old objects (best effort). A failed check leaves the previous manifest live; failures during activation restore the previous feeds, signed envelope and manifest. Windows apps download only changed blocks, so retention keeps the block maps of the latest 60 Windows versions. It also keeps the active signed envelope, its referenced bundle, and every artifact referenced by the active manifest (including a carried-forward APK or desktop build) and their blockmaps.
- `release-publish-*` serializes web-only and native publication so one release cannot overwrite another's metadata or retention; `deploy-app-*` holds a separate fixed group ordered after publication by `needs`.
- Jobs have explicit timeouts. Temporary handoff artifacts retain for 1 day as a cleanup fallback; R2 remains release distribution.
- Planned release safeguards:
  - R2 budget: verify account-wide free allowance headroom, bound publication storage/operations (including release overlap and failed-upload cleanup) and refuse over-budget publication while preserving the last working release. Evidence and allowances: [S16](SECURITY-REVIEW.md#s16---budget-verification-gap-bound-r2-storage-and-operations-within-the-free-allowance).
  - Signed update metadata: keep signing access separate from R2 credentials and reject invalid releases before activation. Setup: Update signing below. Requirements: [backlog.md](apps/app/backlog.md).

## 5. Android signing

1. Create one release keystore with OpenSSL (Git Bash on Windows) and store it with its password outside GitHub. Every update must use the same signing key and application ID (`com.katariasyntex.threads`); losing the key prevents in-place APK updates.

```bash
export MSYS_NO_PATHCONV=1
openssl rand -hex 24 | tr -d '\r\n' > ANDROID_KEY_PASSWORD.txt
openssl req -x509 -newkey rsa:2048 -sha256 -days 10000 -nodes -subj "/CN=Threads" -keyout tmp.key -out tmp.crt
openssl pkcs12 -export -name threads -inkey tmp.key -in tmp.crt -passout file:ANDROID_KEY_PASSWORD.txt -out threads-release.p12
rm tmp.key tmp.crt
base64 -w0 threads-release.p12 > ANDROID_KEY_BASE64.txt
```

2. Base64-encode the keystore privately and add these GitHub repository secrets:

| Secret                 | Value                 |
| ---------------------- | --------------------- |
| `ANDROID_KEY_BASE64`   | Base64 keystore bytes |
| `ANDROID_KEY_ALIAS`    | `threads`             |
| `ANDROID_KEY_PASSWORD` | Keystore/key password |

- CI decodes the key into `apps/android/android/keystore.properties` on the runner, builds the release APK with Gradle and verifies its signature with `apksigner`. Missing signing secrets fail the job.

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

1. Provision a **TiDB Cloud Starter Free** MySQL-compatible instance with zero spending and no payment method.
2. In the TiDB console, create an empty `threads` database with character set `utf8mb4` and collation `utf8mb4_bin`. Create a separate `threads_dev` database for local API development. Each is one complete business database, never a shard.
3. Copy the instance's MySQL connection URL, select the database, keep its explicit port (usually `4000`) and percent-encode special characters in the username or password. Keep the URL private.
4. Add the deployment URL as GitHub Actions secret `TIDB_DATABASE_URL`. CI uses it for migrations and writes it to Worker secret `DATABASE_URL`.
5. For local API work, set `DATABASE_URL` in `apps/app/.dev.vars`. For local migration commands, set the development URL privately in your shell's `DATABASE_URL` environment variable (`migrate-db.ts` does not read `.dev.vars`).

- Connection transport: the Worker uses TiDB's HTTPS SQL gateway; `migrate-db.ts` uses MySQL over TLS with certificate verification. Ensure the owner's machine and CI runner have network access to the instance.
- Start empty: there is no live business data and no backward-compatibility requirement. Initial setup runs through the developer's private `/start` (or `/setup`) button flow on an empty database ([spec.md](apps/app/spec.md#people-access-and-telegram-control)); remaining open items live in [backlog.md](apps/app/backlog.md#rebuild-requirements).
- Scheduled maintenance: the app Worker runs a daily cron (`30 20 * * *`, 02:00 India time) for diagnostics retention, auth state cleanup, stock operation cleanup and Logs entries and Recycle bin records older than 30 days. Keep it daily: each run wakes TiDB, which spends request units while awake.
- Diagnostics D1 setup (live operation, paused until the owner authorizes the rollout): the prepared schema is `apps/app/diagnostics-migrations/0001_diagnostics.sql`, and the optional `DIAGNOSTICS_DB` binding stays unprovisioned until then.
- Pre-production live verification (after authorized setup):
  - TiDB HTTP interactive transactions are marked experimental; local contract tests do not prove live database correctness.
  - Verify developer setup through the private Telegram chat, user management commands and confirmations from both chats, code delivery routing, QR self-sign-in, automatic code request/claim and concurrent single-use claims, reset/revocation, strict budgets, stock transactions and rollback ([spec.md](apps/app/spec.md#people-access-and-telegram-control), [spec.md](apps/app/spec.md#sign-in-otp-and-anti-abuse-security), [spec.md](apps/app/spec.md#qr-code-sign-in)).
  - Verify save deduplication and scoped cursor lists across all shells.
  - Verify diagnostics access limited to the developer, admins and the trusted group, redaction, expiry, row/byte/write caps, inquiry headroom and failure isolation (stock saves must succeed and never replay if D1 or Telegram fails).

## Database changes

1. Edit `apps/app/src/server/db/schema.ts` (and its re-exported domain modules) within an authorized code task.
2. In `apps/app`, run `bun run db:generate` and review the generated SQL.
3. Apply to the database in private `DATABASE_URL` with `bun run db:migrate` (runs on the owner's machine or CI, never in a browser or native shell).

- Keep `--> statement-breakpoint` between SQL statements in every migration (`migrate-db.ts` disables multi-statements), avoid `DROP PRIMARY KEY` or unguarded `MODIFY COLUMN` on foreign-key columns for TiDB Serverless compatibility, and keep `bunx drizzle-kit check` and `bun run db:generate` clean.
- MySQL DDL commits statement by statement. After a failed migration, inspect and repair the partial schema before retrying; the script never resets or drops the database.
- App deployments apply TiDB migrations before publishing the Worker.
- Website deployments apply D1 migrations before deploying the Worker so `wrangler.jsonc` carries the real DB ID.
- `apps/app/drizzle/` keeps its applied initial migration intact. Every schema change adds its own new migration generated with `bun run db:generate`; never edit or regenerate an already applied migration.

## Backups

- Published TiDB Starter Free MySQL behavior (checked 29 October 2026): automatic daily snapshots, one-day retention and a provider-fixed backup time. Snapshots stay with TiDB and restore to a new instance; they are not an independent portable copy. Account behavior and a restore have not been verified. [TiDB backup policy](https://docs.pingcap.com/tidbcloud/backup-and-restore-serverless/).
- Business data relies on TiDB's built-in snapshots until the independent daily backup is designed ([backlog.md](apps/app/backlog.md#open-owner-questions)). Website D1 uses no custom backup pipeline.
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
- Every web bundle declares `minNativeVersionCode`, read from `minNativeVersionCode` in `apps/app/package.json` (or `MIN_NATIVE_VERSION_CODE` when set). It must be a positive Android versionCode; publication fails when it is missing. Never edit it by hand: `scripts/ci/native-lock.ts` keeps it at the last version that changed native Android code. The pre-commit hook updates it with `apps/android/native-lock.json`, and the `checks` job refuses a native change without it.
- R2 layout and manifest contract:
  - `app/android/latest.json`: `version` (app/web), `releasedAt`, `web.manifest` (`/releases/app/android/bundles/latest.json`), optional `android` with `apk`, `sha256`, `size`, `version` and numeric `versionCode`, and `desktop` installer paths. A platform key appears only when published or carried forward from the active manifest.
  - `app/android/bundles/Threads-<version>.zip`: deterministic zip of the built `apps/app/dist` renderer, including `index.html` and `assets`, served immutable with `application/zip`.
  - `app/android/bundles/latest.json`: signed envelope `{ "schema": 1, "keyId": "...", "payload": "...", "signature": "..." }`. `payload` is the exact UTF-8 JSON string signed with ECDSA P-256 SHA-256; `signature` is base64 DER. Payload JSON is `{ "schema": 1, "version": "...", "releasedAt": "...", "bundle": "/releases/app/android/bundles/Threads-<version>.zip", "sha256": "...", "size": 123, "minNativeVersionCode": 11000000 }`.
  - `app/android/Threads-<nativeVersion>.apk`: CI-signed private APK, published only for native Android releases.
- Manual dispatch `targets`: `auto` applies the same path routing as a push, `web` and `app` build and deploy that target, `desktop` and `android` package that platform only, `native` packages desktop and Android, publishes the web bundle, installers and APK and deploys the app, `all` runs every lane with full checks and deploys every target, and `validate` runs every validation lane without deploying. `web`, `app`, `native` and `all` must run from `main`.
- Manual `targets: desktop` or `targets: android` builds that target only without publishing a combined release; cleanup removes the temporary artifacts at run end.
- Windows and Linux packaged installs require `resources/app-update.yml` and a baked feed URL; missing feed config reports `update_feed_missing`.

## Monitoring and upgrades

- Worker observability: Cloudflare dashboard > **Workers & Pages** > **threads** > **Observability**. Console logs are enabled; invocation logs are disabled in `apps/app/wrangler.jsonc`.
- Liveness: `GET /api/health`. Pipeline failures: GitHub Actions.
- Dependency policy and update checks: [AGENTS.md](AGENTS.md) Section 4. Use Bun and required verification gates for authorized dependency changes, and check official release notes before claiming a version is current.
