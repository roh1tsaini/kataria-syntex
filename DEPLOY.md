**Deployment and maintenance**

**Scope**

- Owns setup, CI, release publication, signing and backups.
- Hosting policy: [AGENTS.md](AGENTS.md) Section 4.2.
- App bindings and provider allowances: [spec.md](apps/app/spec.md) Section 11.
- Website bindings: [APP.md](apps/web/APP.md) Section 8.
- Version authority: [AGENTS.md](AGENTS.md) Section 4.0.1.
- Agents never commit, push, dispatch a release or change providers without an explicit request.
- The owner sets secrets privately; agents never inspect `.env*` or `.dev.vars`.
- Business-app rebuild: the confirmed portion of [spec.md](apps/app/spec.md#confirmed-rebuild-requirements) overrides older rollout assumptions. Local implementation is authorized; deployment, provisioning and live migration remain unauthorized. Review unfinished owner login and Telegram administration before rollout.

**1. Cloudflare access**

- Owner: add repository secrets under GitHub Settings, Secrets and variables, Actions.

| Secret                  | Required access                                |
| ----------------------- | ---------------------------------------------- |
| `CLOUDFLARE_API_TOKEN`  | D1 Edit, Workers Edit, Workers R2 Storage Edit |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare account identifier                  |

- The website deploy job creates its inquiry D1 database and injects its ID on the runner.
- The owner provisions the business TiDB database using Database setup below; CI applies its Drizzle migrations.
- CI creates the release bucket when required.
- No dashboard-created database ID needs to be copied into tracked config.

**2. Origins**

- Repository variable `APP_URL`: the deployed app origin or bare hostname.
- Native builds bake the API origin into the shared renderer as `VITE_API_URL`.
- Electron main/preload build also bakes `APP_URL` into `KC_API_ORIGIN`.
- CI normalizes the origin to HTTPS and passes its bare host to Android Gradle.
- Android deep links and installer downloads use that host; malformed `APP_HOST` fails the build.
- Website origin resolution: [APP.md](apps/web/APP.md) Section 8.

**3. Telegram and OTP setup**

- Owner: create the Telegram bot with BotFather.

| GitHub setting            | Kind     | Value                                                                               |
| ------------------------- | -------- | ----------------------------------------------------------------------------------- |
| `TELEGRAM_BOT_TOKEN`      | Secret   | BotFather token                                                                     |
| `TELEGRAM_WEBHOOK_SECRET` | Secret   | Cryptographically random, 32 to 256 characters: letters, digits, underscore or dash |
| `TELEGRAM_ADMIN_ID`       | Variable | Primary owner's permanent numeric Telegram user ID                                  |
| `TELEGRAM_GROUP_ID`       | Variable | Private group's negative numeric chat ID                                            |
| `TOTP_ENCRYPTION_KEY`     | Secret   | Canonical base64url encoding of 32 random private bytes                             |

- Deploy stores bot secrets in the Worker and registers `<APP_URL>/api/telegram/webhook`.
- Setup or registration failure fails the deploy.
- Owner: send `/start` privately to enable bot replies.
- Staff OTP behavior and Telegram authority: [staff sign-in](apps/app/spec.md#authentication---staff-otps), [Telegram](apps/app/spec.md#telegram). Current staff delivery uses the owner screen and the configured group; email/SMS integrations are deferred. No Pingram sender is currently wired. Do not configure providers for this rebuild yet.
- CI now validates and wires the group ID and private encryption key, and rejects short/whitespace webhook secrets before migration or deployment. The owner must set the listed GitHub values privately before an authorized deployment. No live webhook, group or private value was changed. Verify delivery to the intended private group, central fallback and command allowlist; group membership grants no command authority. Only the primary owner may initiate owner setup/recovery.
- Keep `TOTP_ENCRYPTION_KEY` stable across deployments. Replacing it without a rotation procedure makes existing encrypted authenticator seeds and pending staff codes unreadable; do not generate a new key on each deploy.
- Local Worker credentials belong in `apps/app/.dev.vars`, outside version control.
- Before rollout, verify automatic request/claim, independent device-request codes, identical central/group codes, original expiry after delivery failure, atomic claims, revoked/disabled-account rejection and persistent staff sessions. Public staff signup and staff device approval are removed. Never copy codes into deployment or diagnostic logs.

**4. Pipeline**

- Workflow: `.github/workflows/pipeline.yml`.
- An authorized push to `main` deploys through the pipeline; PR runs execute gates without publishing.

| Job                | Dependency                                                       | Work                                                                                        |
| ------------------ | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `prepare`          | Checkout                                                         | Validate origin, version/floor and release target before heavy work                         |
| `checks`           | `prepare`                                                        | Typecheck and lint through Turbo; check formatting                                          |
| `tests`            | `prepare`                                                        | Unit, API and database contracts with coverage                                              |
| `browser`          | `prepare`                                                        | Two concurrent Playwright shards covering all three viewports                               |
| `build`            | `prepare`                                                        | Website build check; build shared app renderer and Electron bundles                         |
| `gate`             | All five validation jobs                                         | Fail unless every dependency succeeds; write the validation summary                         |
| `deploy-web`       | `gate`                                                           | Ensure inquiry DB, migrate, build Vinext with the real DB ID, deploy                        |
| `desktop`          | Release gate                                                     | Five concurrent installer targets using the shared renderer and Electron bundles            |
| `android`          | Release gate                                                     | Sync shared renderer, sign APK and verify its signature                                     |
| `publish-releases` | `gate`, both native jobs                                         | Publish installers, feeds and manifest to R2                                                |
| `deploy-app`       | `gate`, successful release publication or routine push           | Check installable version floor, set secrets, migrate TiDB, deploy Worker, register webhook |
| Cleanup jobs       | All artifact consumers; history cleanup follows artifact cleanup | Delete temporary artifacts and retain the latest 5 Pipeline runs, including the current run |

- `checks`, `tests`, both browser shards and `build` run concurrently after `prepare`. Every required lane must succeed; failed, cancelled or unexpectedly skipped lanes fail `gate`. Its check name stays unchanged for branch protection.
- Test scope and local commands: [spec.md](apps/app/spec.md) Section 14. Browser retries collect diagnostics; flaky passes still fail validation.
- `ks-app-test-results-unit` holds coverage/JUnit; `ks-app-test-results-browser-1` and `ks-app-test-results-browser-2` hold each shard's HTML/JUnit reports, screenshots and traces. Reports retain for 1 day, including failed PRs; artifact cleanup preserves the `ks-app-test-results` prefix. Run-history cleanup still removes older runs.
- `.github/actions/setup-workspace/action.yml` centralizes pinned Bun setup, frozen installs and package download caching by OS, architecture, lockfile and workspace. Fresh workspace linking runs every time; `node_modules` is never cached. CI installs disable local Git hooks.
- Validation and build lanes restore separate Turbo caches. Turbo task hashes determine reuse; runner/lockfile keys separate cache archives. Desktop toolchain and Gradle caches remain enabled.
- Browser shards install only the Chromium headless shell and its system dependencies. Their reports remain separate; no merge job delays deployment.
- `ks-app-renderer` is built once with the normalized API origin and reused by web, Electron and Android. `ks-app-electron` is compiled once and reused across the desktop matrix.
- Website deployment runs alongside native packaging after `gate`. It rebuilds because the inquiry DB ID is resolved during deployment and baked into Vinext's Worker output.
- Native packaging runs on release pushes and manual dispatch, not routine pushes or PRs. Publication downloads only `ks-biz-app-*` installer artifacts.
- A release app deploy requires successful native publication. A routine push may deploy with publication skipped. A failed native release cannot deploy a newer app Worker.
- Before app migration/deployment, the live manifest must satisfy `minAppVersion`. The check bypasses manifest caching, retries transient fetch errors twice and fails directly on an invalid or insufficient version.
- Only `publish-releases` writes R2 release state. Publication order: artifacts, artifact smoke checks, Electron feeds, feed smoke checks, `latest.json`, pruning.
- Planned R2 budget acceptance: the owner reports an existing active R2 setup. Retain the current distribution recommendation, verify account-wide free allowance headroom and bound publication storage/operations, including old/new release overlap and failed upload cleanup. Refuse over-budget publication while preserving the last working release. Review evidence: [S16](SECURITY-REVIEW.md#s16--budget-verification-gap-bound-r2-storage-and-operations-within-the-free-allowance). No new subscription activation or billable usage is authorized; budget alerts are not spending caps.
- Smoke checks verify stored sizes and APK SHA-256; the Android job checks signing before upload. Manifest publication activates the release; failed checks leave the active manifest unchanged. Feed-check failure restores active feeds; pruning after activation is best effort.
- Planned update-verification acceptance: the owner selected `apps/app/spec.md` Section 12's app-owned signing only at $0. Verify signed metadata and artifact enforcement in actual native paths, separate signing access from R2 credentials, and define compatible first-client rollout, key rotation/recovery and rollback handling. Retain Android signing and the publication pipeline; reject invalid releases before activation/installation. No paid certificate/service, signing key or pipeline change was added. Implementation acceptance: [backlog](apps/app/backlog.md).
- Push and manual runs queue behind an active run; only superseded PR runs cancel. Jobs have explicit timeouts. Temporary handoff artifacts retain for 1 day as cleanup fallback; R2 remains release distribution.

**5. Android signing**

- Owner: create one release keystore and keep it with its password outside GitHub.
- Every update must use the same signing key and application ID.
- Losing the key prevents updating an installed APK in place.
- JDK `keytool` creates the key; the following command is for owner execution.

```powershell
keytool -genkeypair -v -keystore kataria-release.p12 -storetype PKCS12 -keyalg RSA -keysize 2048 -validity 10000 -alias kataria
```

- Owner: base64-encode the keystore privately and set these repository secrets.

| Secret                 | Value                 |
| ---------------------- | --------------------- |
| `ANDROID_KEY_BASE64`   | Base64 keystore bytes |
| `ANDROID_KEY_ALIAS`    | Key alias             |
| `ANDROID_KEY_PASSWORD` | Keystore/key password |

- CI decodes the key and writes `apps/android/android/keystore.properties` on the runner.
- Gradle reads that file for release signing, then builds and verifies the APK.
- Missing signing configuration fails the APK job.
- Native targets, application ID, permissions and version code: [spec.md](apps/app/spec.md) Section 5.2.

**Database setup**

- Owner choice: TiDB Cloud Starter, MySQL-compatible **Free** instance. Keep spending at zero, add no payment method, and do not enable Scalable or paid features. Allowances and provider limits: [spec.md](apps/app/spec.md) Section 11.
- Create an empty `kataria_syntex` database with character set `utf8mb4` and collation `utf8mb4_bin` in the TiDB console. Use a separate `kataria_syntex_dev` database for local API development; each is one complete business database, never a shard.
- Copy the instance's MySQL connection URL, select the correct database, and retain its explicit port (usually 4000). Percent-encode special characters in the username/password. The URL stays private.
- GitHub Actions secret `TIDB_DATABASE_URL`: deployment database URL. CI uses it for migrations and writes it to Worker secret `DATABASE_URL`.
- Local API: owner sets `DATABASE_URL` in `apps/app/.dev.vars`. For migration commands, set the same development URL privately in the shell's `DATABASE_URL` environment variable; the migration script does not read `.dev.vars`.
- The Worker uses TiDB's HTTPS SQL gateway. The migration script uses MySQL/TLS with certificate verification; the owner's machine and the CI runner need network access to the instance. Keep the instance's connection policy suitable for those clients.
- Start empty: no real business data exists and backward compatibility is not required. This is not permission to delete development records or apply migrations now. No public signup or registration switch belongs to the rebuild. Initial owner setup must bind the verified primary owner explicitly; the remaining owner-access decisions are in the [backlog](apps/app/backlog.md#rebuild-requirements-discussion-active).
- Live verification before production, after authorized setup: owner bootstrap/recovery, owner-created staff with reusable work roles, automatic OTP request/claim and concurrent single-use claims, current role enforcement, reset/revocation, strict budgets, stock transactions and history rollback. Bot administrators must remain inside the confirmed Telegram boundary. TiDB marks HTTP interactive transactions experimental; local contract tests do not establish live database correctness.
- Planned history/list acceptance: follow [spec.md](apps/app/spec.md) Part 1 History and recycle bin and Sections 7/13. Verify initial bounded expiry cleanup, immediate read/restore cutoff, durable version numbering/save deduplication, retained comparison evidence and preservation of stock/transaction/movement records. Verify scoped cursor APIs and automatic scrolling in all shells without page-size/pager controls. This review has not run a cleanup or changed production data.
- History maintenance: prepared SQL adds `before_data`, an expiry index and durable counters. Before physical cleanup, finish migration snapshot validation and the checkpointed backfill. The Worker has a five-minute bounded maintenance trigger, with `HISTORY_PURGE_ENABLED=false` by default. Enable it only during an explicitly authorized live-cleanup rollout; app requests never perform physical purge. This review has not applied a live migration or deleted production history.
- Staff acceptance: name, unique normalized username and mobile are required; email is optional and unique when supplied. Staff select none of their own permissions. Verify owner role selection/creation, All work permissions, view-only behavior and role edits without signing staff out. No email/SMS delivery or authenticator enrollment is required for staff.
- Migration files are prepared locally and have not been applied. Do not deploy the unfinished rebuild. The command integration is implemented locally; owner-security decisions, private configuration, live database/provider acceptance and coordinated packaged-client verification remain. The new auth/profile and Electron IPC contracts require an appropriate client version floor at an explicitly authorized release; do not bump versions during ordinary development.
- Diagnostic storage acceptance, after final plan approval: provision the separate capped D1 database selected in [spec.md](apps/app/spec.md) Section 7, without moving business data or putting diagnostics into TiDB. Verify Super Admin-only access, redaction, expiry, row/byte/write caps and inquiry headroom under the shared D1 account allowances. Simulate exhausted D1 limits and failed Telegram delivery; stock saves must remain independent and must not replay because reporting failed. No database or binding has been provisioned by this review.
- Status setup remains a live operation: `apps/status` contains the static page, fixed probes and five-minute schedule. Provision no service or migration until the rollout is explicitly authorized. Its `DIAGNOSTICS_DB` must refer to the selected diagnostics/status D1 database, separate from website inquiries. Prepared schema files are `apps/status/migrations/0001_status.sql` and `0002_collector_state.sql`; neither has been applied to a live database. Configure HTTPS origins without paths as `APP_ORIGIN` and `WEBSITE_ORIGIN`, and set the same private `STATUS_PROBE_TOKEN` on the app, website and status Workers. Keep ordinary status assets outside Worker execution; only `/api/status` reads the cached/materialized public summary. Local fixtures do not establish deployed D1, Cron, CPU or quota behavior. Telegram alerts and root deployment/lockfile integration remain unfinished. A Cloudflare-hosted status page is not independent monitoring.

**Database changes**

- Update `apps/app/src/server/db/schema.ts` within an authorized code task.
- In `apps/app`, run `bun run db:generate`, then review the migration.
- Apply to the database named by the private `DATABASE_URL`: `bun run db:migrate`. This runs on the owner's machine or CI, never in a browser or native shell.
- MySQL DDL can commit statement by statement; after a migration failure, inspect and repair the partial schema before retrying. The script never resets or drops the database.
- An authorized deployment applies migrations before publishing the Worker.
- Website migration must run before the Vinext build; its DB ID is baked into the Worker.

**Backups**

- Published TiDB Starter Free MySQL behavior, checked 29 October 2026: automatic daily snapshots, one-day retention and a provider-fixed backup time. Snapshots stay with TiDB and restore to a new instance; they are not an independent portable copy. Account behavior and a restore have not been verified. [TiDB backup policy](https://docs.pingcap.com/tidbcloud/backup-and-restore-serverless/).
- Owner-selected policy: rely on TiDB's built-in snapshots for business data. No custom backup job, Drive integration, scheduled SQL export or external backup storage is in scope. Website D1 also gets no custom backup pipeline in this task.
- Residual limitation: this policy provides no independent recovery copy outside the provider or history beyond its retention. A snapshot restore is not continuous availability or a guarantee of zero lost recent work.
- Portable SQL export remains available if the owner explicitly requests it later; it is not a planned automation dependency. [TiDB SQL export](https://docs.pingcap.com/tidbcloud/serverless-export/).
- Provider recovery verification is tracked in [backlog.md](apps/app/backlog.md); external backup policy is no longer an open implementation item.

**Releases**

- A package-version change is a release action, not routine task cleanup.
- Bump only inside an explicitly requested commit or release: [AGENTS.md](AGENTS.md) Section 4.0.1.
- A `main` push with a version above the active manifest builds both native legs and publishes the release.
- A missing readable active manifest also triggers native publication.
- An unchanged version skips native publication; a lower version fails as a downgrade.
- The release guard rejects non-Markdown `apps/app/**`, `apps/android/**` or `packages/**` changes at an already-live version. Documentation alone does not require a bump. This check never authorizes an agent to bump a version without an explicit commit or release request.
- Manual dispatch `targets: all` on `main` publishes both native legs and deploys the app Worker.
- Manual `targets: desktop` or `targets: android` builds that target only; it does not publish a combined release.
- Manual build artifacts are temporary and cleanup removes them at run completion.
- Installer names, manifest fields, feeds and version floor: [spec.md](apps/app/spec.md) Section 12.
- Windows/Linux packaged installs require `resources/app-update.yml` and a baked feed URL.
- Missing feed configuration reports `update_feed_missing`.

**Monitoring and upgrades**

- Worker observability: Cloudflare dashboard, Workers and Pages, app, Observability.
- App console logs are enabled; invocation logs are disabled in `apps/app/wrangler.jsonc`.
- Liveness: `GET /api/health`. Pipeline failures: GitHub Actions.
- Dependency policy and update check: [AGENTS.md](AGENTS.md) Section 4.
- Use Bun and the required code gates for authorized dependency changes.
- Verify official version/release notes before claiming an upgrade is current.
