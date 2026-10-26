**Deployment and maintenance**

**Scope**

- Owns setup, CI, release publication, signing and backups.
- Hosting policy: [AGENTS.md](AGENTS.md) Section 4.2.
- App bindings and provider allowances: [spec.md](apps/app/spec.md) Section 11.
- Website bindings: [APP.md](apps/web/APP.md) Section 8.
- Version authority: [AGENTS.md](AGENTS.md) Section 4.0.1.
- Agents never commit, push, dispatch a release or change providers without an explicit request.
- The owner sets secrets privately; agents never inspect `.env*` or `.dev.vars`.

**1. Cloudflare access**

- Owner: add repository secrets under GitHub Settings, Secrets and variables, Actions.

| Secret                  | Required access                                |
| ----------------------- | ---------------------------------------------- |
| `CLOUDFLARE_API_TOKEN`  | D1 Edit, Workers Edit, Workers R2 Storage Edit |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare account identifier                  |

- Deploy jobs create the business and inquiry D1 databases and inject their IDs on the runner.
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

| GitHub setting            | Kind     | Value                                                    |
| ------------------------- | -------- | -------------------------------------------------------- |
| `TELEGRAM_BOT_TOKEN`      | Secret   | BotFather token                                          |
| `TELEGRAM_WEBHOOK_SECRET` | Secret   | 1 to 256 characters: letters, digits, underscore or dash |
| `TELEGRAM_ADMIN_ID`       | Variable | Owner's numeric Telegram user ID                         |

- Deploy stores bot secrets in the Worker and registers `<APP_URL>/api/telegram/webhook`.
- Setup or registration failure fails the deploy.
- Owner: send `/start` privately to enable bot replies.
- Registration commands and OTP behavior: [spec.md](apps/app/spec.md) Section 8.
- Owner: set the configured OTP sender credential from `apps/app` with `bunx wrangler secret put PINGRAM_API_KEY`.
- Local Worker credentials belong in `apps/app/.dev.vars`, outside version control.
- Provider cost and India SMS gaps: [spec.md](apps/app/spec.md) Section 11.

**4. Pipeline**

- Workflow: `.github/workflows/pipeline.yml`.
- An authorized push to `main` deploys through the pipeline; PR runs execute gates without publishing.

| Job                | Dependency                                 | Work                                                                            |
| ------------------ | ------------------------------------------ | ------------------------------------------------------------------------------- |
| `gate`             | Checkout and install                       | Format, typecheck, lint, build; validate origin/version; upload shared renderer |
| `deploy-web`       | `gate`                                     | Ensure inquiry DB, migrate, build Vinext, deploy website                        |
| `desktop`          | Release gate                               | Package Windows/Linux targets and macOS DMG from the shared renderer            |
| `android`          | Release gate                               | Sync shared renderer, sign APK, verify APK signature                            |
| `publish-releases` | Both native jobs succeed                   | Publish artifacts, feeds and manifest to R2                                     |
| `deploy-app`       | `gate`; publication succeeds or is skipped | Ensure app DB, set bot secrets, migrate, deploy Worker, register webhook        |
| Cleanup jobs       | Required run jobs finish                   | Delete temporary artifacts and retain the latest 5 Pipeline runs                |

- `gate` runs Prettier alongside Turbo checks.
- Shared renderer is built once with the deployed API origin and reused by native and app jobs.
- Website deploy runs alongside native packaging after `gate`; it does not bypass `gate`.
- Native packaging runs on release pushes and manual dispatch, not routine pushes or PRs.
- A floor-raising app deploy waits up to 10 minutes for an installable manifest at that floor.
- Only `publish-releases` writes R2 release state.
- Publication order: artifacts, artifact smoke checks, Electron feeds, feed smoke checks, `latest.json`, pruning.
- Smoke checks verify stored sizes and APK SHA-256; the Android job checks signing before upload.
- Manifest publication activates the release; failed checks leave the active manifest unchanged.
- Feed-check failure restores the active feeds; pruning after activation is best effort.
- Push and manual runs queue behind an active run; only superseded PR runs cancel.
- Temporary artifacts retain for 1 day as cleanup fallback; release distribution lives in R2.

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

**Database changes**

- Update `apps/app/src/server/db/schema.ts` within an authorized code task.
- In `apps/app`, run `bun run db:generate`, then review the migration.
- Local application: `bun run db:migrate:local`.
- An authorized deployment applies migrations before publishing the Worker.
- Website migration must run before the Vinext build; its DB ID is baked into the Worker.

**Backups**

- Export D1 as portable SQL; restore procedures must be checked before relying on a backup.
- Owner: run the matching command from its workspace.

| Directory  | Remote export command                                                    |
| ---------- | ------------------------------------------------------------------------ |
| `apps/app` | `bunx wrangler d1 export ks-biz-app-db --remote --output backup-app.sql` |
| `apps/web` | `bunx wrangler d1 export ks-web-db --remote --output backup-web.sql`     |

- Keep exports in an owner-controlled durable location.
- Automated backup delivery and alternative hosting remain open in [backlog.md](apps/app/backlog.md).

**Releases**

- A package-version change is a release action, not routine task cleanup.
- Bump only inside an explicitly requested commit or release: [AGENTS.md](AGENTS.md) Section 4.0.1.
- A `main` push with a version above the active manifest builds both native legs and publishes the release.
- A missing readable active manifest also triggers native publication.
- An unchanged version skips native publication; a lower version fails as a downgrade.
- Current workflow guard rejects app/package path changes at an already-live version, including app docs.
- That guard does not authorize an agent bump; its alignment task is in [backlog.md](apps/app/backlog.md) Implementation gaps.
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
