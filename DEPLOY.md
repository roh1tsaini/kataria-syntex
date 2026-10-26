# Deployment & Maintenance Guide

Everything needed to set up, deploy, and maintain this monorepo on GitHub + Cloudflare — free tier only.

## Stack overview

- Website: Cloudflare Workers (Vinext) — `apps/web`, D1 for inquiries
- Business app: Cloudflare Workers (SPA + API) — `apps/app`, D1 for business data
- Databases: Cloudflare D1 (SQLite) — `ks-biz-app-db`, `ks-web-db`
- CI/CD: GitHub Actions — auto-deploys on push to `main`
- Worker bindings, hostnames and the release bucket: `apps/app/spec.md` Section 11 — database and bucket names repeat here on purpose, because the commands in this guide type them

## First-time setup (once)

### 1. Connect Cloudflare to GitHub

Add two secrets (repo → Settings → Secrets and variables → Actions):

- `CLOUDFLARE_API_TOKEN` — token with D1 Edit + Workers Edit + Workers R2 Storage Edit
- `CLOUDFLARE_ACCOUNT_ID` — your account id (Cloudflare dashboard → Workers)

- `deploy-web` and `deploy-app` auto-provision both D1 databases and inject their ids on the runner — no manual dashboard steps, no ids to paste

### 2. Set the origins

Add a repository variable `APP_URL` = the app worker FQDN (`https://app.katariasyntex.workers.dev`; a bare FQDN is also accepted).

- Native builds read it: the Electron build injects it into the packaged bundle; the Android APK bakes it as `VITE_API_URL` (a bare FQDN is normalized to https)
- For Android, the same value becomes the bare host the deep-link filter and the installer plugin's download-origin check accept
- The pipeline strips the scheme before passing it to Gradle, and the build fails if `APP_HOST` is not a bare hostname — a poisoned variable can never produce an un-updatable APK

### 3. Configure the Telegram bot

Create a bot with BotFather, then add these repository secrets and variable under Settings → Secrets and variables → Actions:

- `TELEGRAM_BOT_TOKEN` (Secret) — token from BotFather
- `TELEGRAM_WEBHOOK_SECRET` (Secret) — random 1–256 character value using letters, numbers, `_` or `-`
- `TELEGRAM_ADMIN_ID` (Variable) — your numeric Telegram user ID

- The app deploy stores the two secrets in the Worker, deploys the Worker, then registers `<APP_URL>/api/telegram/webhook`; the deploy fails if configuration or webhook registration fails
- Send `/start` to the bot from the owner account after creating it so it can send OTP copies

### 4. Deploy

Push to `main`. One workflow (`pipeline.yml`) runs everything:

- `gate` — format + typecheck + lint + build via Turbo (Prettier runs alongside Turbo, not before it); validates `APP_URL` and the version floor, resolves whether the run is a release, refuses a downgrade, enforces the version bump on `main` pushes, and uploads the shared `apps/app` renderer for later jobs; `prune-artifacts` deletes artifacts from completed Pipeline runs in parallel (skipped on PRs, which upload no artifacts)
- `deploy-web` — runs immediately in parallel on push: ensure website D1 (`ks-web-db`) → migrate → build Vinext → deploy website worker
- `desktop` + `android` — download the shared renderer, then create the Windows and Linux installers (x64 + arm64, one CI job per CPU target; the Linux arm64 job runs on GitHub's free arm64 runner for public repos), the macOS Apple Silicon dmg, and the signed APK; runs on release pushes and manual dispatches (skipped on routine non-release commits and PRs)
- `publish-releases` — needs both native legs; publish order: artifacts → artifact smoke → Electron feeds → feed smoke → `latest.json` → best-effort prune; the only writer of R2 release state
- `latest.json` is the release switch: a failed artifact or feed check never moves it; a failed feed check restores the previous feeds; a cancel before the manifest write leaves the previous release live; once `latest.json` is written the release is complete and prune is best effort
- `deploy-app` — needs `gate` + `publish-releases` (success or skipped) and runs on every push: downloads the shared renderer, ensures app D1 (`ks-biz-app-db`) → sets Telegram secrets → migrates → deploys the Worker → registers the webhook; a floor-raising release polls up to 10 minutes for a `latest.json` at or above `minAppVersion`
- `cleanup-artifacts` + `cleanup-history` — delete this run's artifacts after all jobs finish and keep the latest five Pipeline runs; artifacts only hand files between jobs, published releases live in R2; one-day artifact retention is a fallback if cleanup cannot run

- Manual dispatch (Actions → Pipeline) can rebuild only `desktop` or only `android` via the `targets` choice; `targets: all` is limited to `main` and also deploys the app Worker after R2 publication
- Pushes never cancel each other; a newer push or manual run waits behind the active run. Only PR runs cancel in progress. Manual build artifacts are deleted when the run finishes
- After the first app deploy, set `APP_URL` (step 2) so native builds can reach the API

### 5. Production secrets (business app only)

The OTP sender needs real credentials in production:

```bash
cd apps/app
bunx wrangler secret put PINGRAM_API_KEY
```

- Local dev reads the same keys from `apps/app/.dev.vars` (gitignored — never commit it)

### 6. Android signing (once — before the first APK build)

- The release APK must be signed, and every future update must carry the same signature — create the keystore once and never lose it; a lost key means the app must be uninstalled and reinstalled on every device
- Existing installs keep updating over the top as long as the signature never changes (`com.katariasyntex.bizapp`)

```bash
# keytool ships with the JDK
keytool -genkeypair -v -keystore kataria-release.p12 -storetype PKCS12 \
  -keyalg RSA -keysize 2048 -validity 10000 -alias kataria
base64 -w0 kataria-release.p12 > kataria-release.b64   # Git Bash on Windows
```

Add three repository secrets (Settings → Secrets and variables → Actions):

- `ANDROID_KEY_BASE64` — contents of `kataria-release.b64` (one line)
- `ANDROID_KEY_ALIAS` — the alias chosen above (e.g. `kataria`)
- `ANDROID_KEY_PASSWORD` — the keystore password

- The APK job decodes the keystore on the runner, writes `apps/android/android/keystore.properties`, and `apps/android/android/app/build.gradle` reads it (`storeFile`, `storePassword`, `keyAlias`, `keyPassword`) when it defines the release `signingConfig` — `assembleRelease` then outputs a signed APK
- Keep the original `.p12` and its password somewhere durable outside GitHub

## Day-to-day maintenance

### Database changes

- Edit `apps/app/src/server/db/schema.ts`
- `bun run db:generate` (inside `apps/app`) → review the generated migration
- Push — CI applies migrations before deploying
- Local: `bun run db:migrate:local`; inspect: `bunx wrangler d1 execute ks-biz-app-db --local --command "..."`

### Backups (zero-lock-in)

D1 is plain SQLite — export any time:

```bash
bunx wrangler d1 export ks-biz-app-db --output backup-app.sql
bunx wrangler d1 export ks-web-db --output backup-web.sql
```

Keep exports somewhere durable (GitHub private repo, Google Drive).

### Releases (desktop/Android)

Bump `version` in `apps/app/package.json` and push to `main` — the release publishes automatically; a manual dispatch is only for a rebuild.

- `targets: all | desktop | android` — desktop-only skips the 90-min APK job
- A `main` push the gate marks as a release (new version, or no readable live manifest) builds both native legs, publishes the `.exe` / `.dmg` / `.AppImage` / `.apk` files, the Electron feeds and `latest.json` to R2, then deploys the app Worker; a dispatch with `targets: all` does the same
- A `main` push with an unchanged version does not republish; a manual dispatch publishes unconditionally; a version below the live release is refused as a downgrade
- Windows/Linux installs shipped without `resources/app-update.yml` (versions up to `0.42`) cannot see updates — reinstall once from the download page
- Android signing uses the secrets from first-time setup step 6 — the APK job fails fast when they are absent
- The APK job downloads the `apps/app` renderer (the shared artifact built by the gate with `VITE_API_URL`), runs `bunx cap sync android` from `apps/android`, then gradle; the signing config is read from `apps/android/android/keystore.properties` written by CI
- Version floor, `versionCode` and manifest fields: `apps/app/spec.md` Section 12

### Monitoring

- App Worker console logs persist; invocation logs stay off in `apps/app/wrangler.jsonc`
- Cloudflare dashboard → Workers & Pages → app → Observability
- GitHub Actions tab for build/deploy failures
- `GET /api/health` on the app for a quick liveness check

### Upgrades

- Keep majors current: `bun install` after bumping any dep; the repo gates (`AGENTS.md` Section 2.4) will catch breakage
- Wrangler: `bunx wrangler --version` vs `package.json`; changelog before major bumps
