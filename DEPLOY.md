# Deployment and maintenance

- Setup, secrets, CI, releases, signing and backups. Hosting policy and budget: [AGENTS.md](AGENTS.md) Section 4.2. Version numbers: Section 4.0.1. Website bindings: [APP.md](apps/web/APP.md) Section 8.
- Provisioning, live migrations and live launch checks wait for Rohit's go-ahead. What is still open: [backlog.md](apps/app/backlog.md#tidb-launch-work).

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

Browser sign-in and the PC's QR code use a second widget of their own; website keys do not work for the app host. Rules: [spec.md](apps/app/spec.md#sign-in-otp-and-anti-abuse-security).

1. In the Cloudflare dashboard, open **Turnstile** and add a widget for the app origin.
2. In GitHub, add its site key as the variable `APP_TURNSTILE_SITE_KEY` and its secret key as the secret `APP_TURNSTILE_SECRET_KEY`.
3. Push to `main`. Deploy hands both to the app Worker as `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY`, and warns while either is missing: browser sign-in stays closed until both are set.

## 2. Origins

- Set repository variable `APP_URL` to the deployed app HTTPS origin or bare hostname.
- The app Worker is `threads`, served at `threads.katariasyntex.workers.dev`; the website Worker is `web`.
- First deployment on a new address: its manifest path must answer HTTP 404, so delete any placeholder Worker of that name. Run the Pipeline manually with `targets: app`, so the Worker can serve `/releases/*`, then with `targets: native`. Release smoke checks read through that Worker, so a native release cannot publish before it.
- CI normalizes `APP_URL` to HTTPS and passes its bare host to Android Gradle as `APP_HOST`. A malformed `APP_HOST` fails the build.
- AI apps connect to the same origin: `/mcp`, `/oauth/*` and `/.well-known/oauth-*` run the Worker first ([wrangler.jsonc](apps/app/wrangler.jsonc)). They need no new secret or paid service: `TOTP_ENCRYPTION_KEY` signs what they use, so replacing it ends unused codes and makes every AI app register again.
- Native builds bake the API origin into the shared renderer as `VITE_API_URL`; Electron main/preload builds also bake `APP_URL` into `KC_API_ORIGIN`.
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
- Never copy a sign-in code into a deployment or diagnostic log.
- Rules: [sign-in](apps/app/spec.md#sign-in-otp-and-anti-abuse-security), [QR sign-in](apps/app/spec.md#qr-code-sign-in) and [people and Telegram](apps/app/spec.md#people-access-and-telegram-control). Checks before launch: [backlog.md](apps/app/backlog.md#tidb-launch-work).

## 4. Pipeline

[pipeline.yml](.github/workflows/pipeline.yml) runs on every push to `main`, every pull request and by hand. [plan-pipeline.ts](scripts/ci/plan-pipeline.ts) reads the changed files and decides which jobs run.

```mermaid
flowchart LR
  plan --> checks & web-ci & app-tests & app-build & browser
  checks & web-ci & app-tests & app-build & browser --> gate
  app-build --> desktop & android
  gate --> deploy-web
  gate & desktop & android --> publish-releases --> deploy-app
```

| Job                 | Runs for                            | Work                                                                                         |
| ------------------- | ----------------------------------- | -------------------------------------------------------------------------------------------- |
| `plan`              | Every run                           | Changed paths, versions, cache keys and the live release                                     |
| `checks`            | Any code or Markdown                | Typecheck, lint, formatting, text guard, hook and CI scripts, native lock                    |
| `web-ci`            | Website and shared packages         | Build the static export and test it                                                          |
| `app-tests`         | App and shared packages             | Unit, API and database contracts with coverage                                               |
| `app-build`         | App code                            | One renderer for web, desktop and Android, plus the Electron bundles                         |
| `browser`           | App screens                         | Ten Playwright shards over all three viewports; a pass on retry fails                        |
| `gate`              | Every run                           | Fails when a planned job did not pass or an unplanned one ran                                |
| `deploy-web`        | Website changes on `main`           | Inquiry database, its migrations, the website Worker                                         |
| `desktop`           | A release                           | Five installers                                                                              |
| `android`           | A release with native changes       | Sign the APK, verify it and read its version                                                 |
| `publish-releases`  | A release                           | The only writer of release files on R2                                                       |
| `deploy-app`        | App changes on `main`               | Check settings and the version floor, secrets, TiDB migrations, app Worker, Telegram webhook |
| `cleanup-artifacts` | Runs that passed files between jobs | Delete a successful run's files; keep the latest 5 runs and the last successful push         |

- **What a push covers:** everything since the last push whose run succeeded, so work from a failed run is picked up by the next push. An unknown base runs everything.
- **No run at all:** a push of only Markdown, scratch folders, `.gitignore`, `.gitattributes` or `LICENSE`. Pull requests always run, because the required `gate` check must answer; keep its name.
- **Order:** pushes to `main` run one at a time and only the newest waits. Each live write also holds its own lock: `deploy-web-*`, `release-publish-*` and `deploy-app-*`. Publication and deploy keep separate locks, so a later deploy cannot push out a waiting publication.
- **Built once:** deploys and packaging use the files the tested build uploaded, and never build again.
- **Migrations go first,** then the Worker that needs them. A migration must therefore leave the running Worker able to work for the minute in between, or ship when nobody is saving.
- **Files between jobs** and test reports stay one day. A failed run keeps its files, so **Re-run failed jobs** repeats only what failed.
- **By hand** (`targets`): `auto` follows the changed files; `web` and `app` build and deploy that one; `desktop` and `android` only package; `native` makes a full release with the APK; `all` does everything; `validate` checks everything and deploys nothing. `web`, `app`, `native` and `all` run only from `main`.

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

- CI signs the exact UTF-8 `payload` text with SHA-256, stores the DER signature as base64 and refuses to publish when `UPDATE_PUBLIC_KEY` cannot verify it. Gradle bakes the public key and its id into the APK. Never trust a key fetched from the release address.

## Database setup

1. Provision a **TiDB Cloud Starter Free** MySQL-compatible instance with zero spending and no payment method.
2. In the TiDB console, create an empty `threads` database with character set `utf8mb4` and collation `utf8mb4_bin`. Create a separate `threads_dev` database for local API development. Each is one complete business database, never a shard.
3. Copy the instance's MySQL connection URL, select the database, keep its explicit port (usually `4000`) and percent-encode special characters in the username or password. Keep the URL private.
4. Add the deployment URL as GitHub Actions secret `TIDB_DATABASE_URL`. CI uses it for migrations and writes it to Worker secret `DATABASE_URL`.
5. For local API work, set `DATABASE_URL` in `apps/app/.dev.vars`. For local migration commands, set the development URL privately in your shell's `DATABASE_URL` environment variable (`migrate-db.ts` does not read `.dev.vars`).

- Connection transport: the Worker uses TiDB's HTTPS SQL gateway; `migrate-db.ts` uses MySQL over TLS with certificate verification. Ensure the owner's machine and CI runner have network access to the instance.
- The first setup runs through the developer's private `/start` or `/setup` buttons on an empty database ([spec.md](apps/app/spec.md#people-access-and-telegram-control)).
- The app Worker runs one daily cron (`30 20 * * *`, 02:00 India time) that clears expired sign-in state, old save receipts, diagnostics, and Logs entries and Recycle bin records older than 30 days. Keep it daily: each run wakes TiDB, which spends the free allowance while awake.
- Diagnostics D1 is prepared but not set up: schema `apps/app/diagnostics-migrations/0001_diagnostics.sql`, optional binding `DIAGNOSTICS_DB`.

## Printing line

The app Worker holds one SQLite Durable Object, `PrintDesk`, bound as `PRINT_DESK` in `apps/app/wrangler.jsonc`. It keeps the live lines to the PCs that print for other devices ([rules](apps/app/spec.md#printing-on-another-pc)). Nothing needs to be set up: `exports` in that file makes the class with the next deploy, and there is no migration to run and no secret.

- **Rollback:** Cloudflare cannot roll the Worker back to a version from before the class existed ([lifecycle](https://developers.cloudflare.com/durable-objects/reference/durable-objects-migrations/)). Deploy a fixed version instead. Removing or renaming the class needs its own `exports` entry.
- **Each deploy may drop the lines.** The PCs come back by themselves within seconds.
- **Without it,** or past the free allowance, the app works as usual and only offers no other PC.

Free plan limits ([pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/), [limits](https://developers.cloudflare.com/durable-objects/platform/limits/), checked 2 January 2027) and the estimated use of 5 PCs online all day with 300 prints and 2,000 looks at the list. The use is an estimate, not a measurement.

| Each day        | Free plan   | Estimate | How                                                                                                                        |
| --------------- | ----------- | -------- | -------------------------------------------------------------------------------------------------------------------------- |
| Requests        | 100,000     | 5,300    | 28,800 pings count as 1,440 (20 to 1), 300 prints at 6, 2,000 looks at the list                                            |
| Duration        | 13,000 GB-s | 400      | 300 prints of 10 seconds at 0.128 GB. 2,300 if every one took a minute. Waiting lines hibernate, and pings are not charged |
| Rows written    | 100,000     | 3,000    | 10 for each print, its alarm and its deletion included                                                                     |
| Worker requests | 100,000     | 3,200    | Shared with the rest of the app. Each reads the session in TiDB once                                                       |

A past limit answers with an error until 00:00 UTC, and nothing is billed.

## Database changes

1. Edit `apps/app/src/server/db/schema.ts` (and its re-exported domain modules) within an authorized code task.
2. In `apps/app`, run `bun run db:generate` and review the generated SQL.
3. Apply to the database in private `DATABASE_URL` with `bun run db:migrate` (runs on the owner's machine or CI, never in a browser or native shell).

- Keep `--> statement-breakpoint` between SQL statements in every migration (`migrate-db.ts` disables multi-statements), avoid `DROP PRIMARY KEY` or unguarded `MODIFY COLUMN` on foreign-key columns for TiDB Serverless compatibility, and keep `bunx drizzle-kit check` and `bun run db:generate` clean.
- MySQL DDL commits statement by statement. After a failed migration, inspect and repair the partial schema before retrying; the script never resets or drops the database.
- Every schema change adds a new migration in `apps/app/drizzle/`. Never edit or regenerate an applied one.

## Backups

- TiDB Starter Free takes a daily snapshot, keeps it one day and restores it to a new instance ([policy](https://docs.pingcap.com/tidbcloud/backup-and-restore-serverless/), checked 29 October 2026). A restore has not been tried.
- There is no copy outside the provider and no longer history, so work since the last snapshot can be lost. An independent daily copy is an open decision ([backlog.md](apps/app/backlog.md#open-decisions)). A [SQL export](https://docs.pingcap.com/tidbcloud/serverless-export/) can be made when Rohit asks. Website inquiries have no backup.

## Releases

- **When:** a push to `main` whose `apps/app` version is above the live one, or any push while nothing is live. The same version only deploys the Worker. A lower version, or a live version that cannot be read, stops the run.
- **What:** every release publishes the signed web bundle and five desktop installers. The APK is built only when `apps/android/` changed, on the first release, and for `native` and `all`; otherwise the last APK stays offered.
- **Order** ([publish-releases.ts](apps/app/scripts/publish-releases.ts)): upload the versioned files, read them back from the public address (size for installers, hash for the APK and web bundle), then replace the desktop feeds, the signed envelope and last `latest.json`, which makes the release live. A failure puts back what was replaced. The app Worker deploys only after that.
- **Clean-up** keeps the live release, the offered APK and the block maps of the latest 60 Windows versions, which partial updates need.
- **Versions:** the web bundle carries the app version. The APK has its own name and code, read from the built file. `minNativeVersionCode` in `apps/app/package.json` is the APK a bundle needs; [native-lock.ts](scripts/ci/native-lock.ts) sets it from the pre-commit hook whenever native Android code changes, and CI refuses a mismatch.

| R2 object                             | Holds                                                                                                                                    |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `app/android/latest.json`             | The release: version, date, installer paths, `web.manifest`, and the APK's path, hash, size and version                                  |
| `app/android/bundles/latest.json`     | Signed envelope: `schema`, `keyId`, `payload`, `signature`. The payload names the bundle, its hash and size, and the APK it needs        |
| `app/android/bundles/Threads-<v>.zip` | The renderer; the same build always gives the same bytes                                                                                 |
| `app/android/Threads-<v>.apk`         | The signed APK                                                                                                                           |
| `app/desktop/{win,linux,mac}/`        | Installers, Windows and macOS block maps, and the feeds `latest.yml`, `latest-linux.yml` and `latest-linux-arm64.yml`. macOS has no feed |

The types are in [releases.ts](packages/shared/src/releases.ts). R2 budget: [S16](SECURITY-REVIEW.md#s16---budget-verification-gap-bound-r2-storage-and-operations-within-the-free-allowance).

## Monitoring

- Worker logs: Cloudflare dashboard > **Workers & Pages** > **threads** > **Observability**. Console logs are on, invocation logs off.
- Alive: `GET /api/health`. Pipeline failures: GitHub Actions.
