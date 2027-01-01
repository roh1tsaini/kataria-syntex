# Security and free-tier review

This document states the current security controls, exposure analysis, residual risks and accepted tradeoffs. Published free-allowance values are not yet recorded in spec.md; open work and unperformed live checks live in [backlog.md](apps/app/backlog.md). Findings describe the repository source; deployed behavior is unverified unless stated, and findings remain open until verified fixed. No live deployment, migration/purge or release is authorized.

## Current controls

- All inspected business routers use server-side `requireAuth` plus role and staff-access checks ([access.ts](apps/app/src/server/auth/access.ts)); changing browser state alone does not bypass them, and business writes recheck authority inside the transaction.
- Sessions use random 32-byte tokens with only SHA-256 hashes stored in SQL, and session/device revocation checks. A sign-in lasts until sign-out, device removal, block, reset or a changed phone number or email. The browser cookie is kept for 400 days, the longest a browser allows, and activity renews it.
- Web credentials use an HttpOnly, SameSite=Lax cookie. Native transports use bearer tokens. Android encrypts tokens with Keystore AES-GCM and disables app backup; packaged Electron refuses a plaintext persistence fallback.
- Sign-in codes are 8 characters from a 31-character alphabet, drawn without modulo bias and single-use by compare-and-set. A requested code is hashed with the device's claim secret, lasts 5 minutes and allows 5 guesses. A created code (10 minutes) and the `/setup` code (5 minutes) are stored as an HMAC under a key derived from the server secret, so a database copy alone cannot be guessed offline; each survives at most 100 wrong guesses. QR claims require a separate timing-safe secret check, typed approval and a single-use update. User changes are recorded in Logs without codes, tokens or hashes.
- All registered API routes require either an authenticated active session or an explicit public auth entry point. What a session may do comes from the live role and, for staff, the per-area access; user management and Logs are for the developer and admins.
- Telegram control checks its webhook secret before database access. Actions run only from the developer's private chat or the configured trusted group (exact chat id, a person posting as themselves). Typed messages must be at most 5 minutes old; tapped buttons are treated as fresh on arrival so old menus keep working, while every change is gated by a single-use `telegram_pending_actions` confirmation expiring after 5 minutes. Unfinished flows live in `telegram_drafts` per person and chat (15 minutes, Zod-validated on read, guarded by revision and `last_update_id` against double taps and duplicate deliveries). The group never reaches the developer's account, and authority is rechecked when a confirmation is used. Every value in a message is HTML-escaped.
- Inputs use Zod and parameterized queries. API responses are `no-store`; errors do not send production stack traces to clients. Stock writes generally share a transaction.
- Electron enables sandboxing and context isolation and disables renderer Node integration. Navigation, external links and IPC have guards. Android update downloads check origin/path, redirects, size and checksum before installation.
- Dev mode cannot produce a production build. Source maps are not enabled in the app's Vite build configuration.

## Current request paths

| Surface                                     | Existing behavior                                                                                                | Resource exposure                                                                                  |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Business HTML, JS, CSS, SPA navigation      | Workers Static Assets; API and release prefixes run the Worker first                                             | Direct asset serving avoids script invocations; bundles are public                                 |
| Business data, masters and recycle bin      | Version gate, joined session/role checks and locked write authorization                                          | Worker invocation; valid-looking credentials reach TiDB; permitted sessions reach business queries |
| Code sign-in start and claim                | Generic challenge; per-IP, per-device and per-person limits; claim secret and installation binding               | Worker, TiDB and Telegram messages                                                                 |
| User management                             | Session, manager role and the who-may-change-whom rule under row locks                                           | Worker and TiDB; a created code also sends a Telegram message                                      |
| QR start, info and status                   | Public; claims need a secret and approval                                                                        | Worker and TiDB; status/info rely on isolate-local limits                                          |
| Session and QR approval actions             | Session required; own-device revoke checks ownership                                                             | Worker and TiDB                                                                                    |
| Telegram webhook                            | Secret header, developer private chat or trusted group, person checks                                            | Invalid secret rejected before DB; still invokes Worker                                            |
| Health and unknown API URLs                 | Public health; unknown API paths return errors                                                                   | Still invoke Worker, including error responses                                                     |
| AI apps (`/mcp`, `/oauth/*`, `/connect-ai`) | Off by default; own token per connection, checked again inside each write                                        | Worker and TiDB; unsigned calls and app registration stop before the database                      |
| Release objects                             | Public Worker reads the R2 bucket                                                                                | HEAD costs a read; ordinary GET performs HEAD plus GET; missing keys still perform HEAD            |
| Public website                              | Next.js 16 static export (13 public pages plus `/404`) as Workers Static Assets; small Worker for `/api/inquiry` | Direct page and asset serving avoids script invocations; `/api/*` invokes Worker                   |
| Website inquiries                           | Bounded input, honeypot, mandatory Turnstile and atomic D1 admission                                             | Worker and separate D1; deployed routing and inquiry verification unverified (backlog.md)          |

Evidence: [app routing](apps/app/src/server/worker.ts), [middleware](apps/app/src/server/index.ts), [app config](apps/app/wrangler.jsonc), [website config](apps/web/wrangler.jsonc), [inquiries](apps/web/src/server/inquiry.ts).

## Exposure analysis

Free-tier numbers for Workers, TiDB Starter Free, R2 Standard, D1 and Pingram are published allowances, not measured usage or perpetual free guarantees.

- **Shared Workers Free quota:** the website and internal app share one account daily request allowance (exhaustion returns error 1027). Direct static-asset serving avoids script invocations, while any request reaching Worker code (including 401/404/429 responses) spends a request. Per-invocation CPU limits can fail individual requests independently. Application authentication cannot reserve that allowance for staff.
- **TiDB Starter Free:** one free MySQL-compatible instance without payment setup or paid scaling; quota exhaustion restricts new connections and throttles work. Confirm the actual account state privately; no dashboard settings have been inspected. [TiDB FAQ](https://docs.pingcap.com/tidbcloud/serverless-faqs/)
- **D1 and R2:** website inquiries and planned diagnostics share account D1 read/write/storage limits (including index writes). R2 Standard has free Internet egress, while storage and operations beyond free allowances are billable; verify existing account usage and billing settings privately.
- **No unlimited allowance:** there is no unlimited authenticated-user allowance on Workers Free. The goal is generous normal use, efficient requests and safeguards against compromised accounts. A new Worker, API subdomain, CORS rule, app-version header or secret embedded in a client bundle cannot create a separate account quota.

## Findings: access and authentication

### S01 - Integration gap: account, role and access lifecycle

- [Session authority](apps/app/src/server/auth/session.ts) reads current user status, role, access, device and session together. Business writes lock the user, device and session and recheck authority before changing stock ([permissions.ts](apps/app/src/server/auth/permissions.ts)).
- One [users service](apps/app/src/server/auth/users.ts) serves the app and Telegram, checks the target under row locks and writes to Logs in the same transaction. In the app the developer manages admins and staff and an admin manages staff. Telegram manages admins and staff. Only the developer's private chat reaches the developer's account, and nobody changes its role or blocks it. The last active admin cannot be blocked or made staff: every active admin is locked in the read that counts them.
- A changed phone number or email, a block and a reset sign the person out everywhere and void their codes. A role or access change raises the authorization version, so it applies at once without signing out.
- [Setup](apps/app/src/server/auth/developer-setup.ts) runs only from the developer's private `/setup` on an empty database and makes a waiting developer account; one lock row serializes competing first setups. Public requests and row order never choose the developer.
- Open: live TiDB migration and runtime acceptance, and packaged-shell cache isolation (open items: [backlog.md](apps/app/backlog.md)).

### S02 - Account creation boundary

- There is no public signup or self-enrollment: accounts are created only by managers in the app or by trusted people in Telegram.

### S03 - Authentication surface

- No password authentication exists; sign-in uses codes delivered to Telegram and QR self-sign-in. Unmatched API paths return 404 before database access.

### S04 - Authentication CPU exposure

- No password-hashing path exists. Residual risk: deployed CPU headroom for authenticated encryption, admission proofs and database calls is unmeasured; local Web Crypto checks do not establish it (open item: [backlog.md](apps/app/backlog.md)).

### S05 - Account existence privacy

- Sign-in start gives known, unknown and blocked identifiers the same response and runs the same statements, also over the per-person limit. A wrong code takes the same steps whether or not the account exists, and messages are sent after the response. Names and account details are available only to the developer and admins.
- Residual risk: timing and deployed abuse behavior remain unverified (open item: [backlog.md](apps/app/backlog.md)).

### S06 - Anonymous delivery and victim lockout

- A stranger who knows a phone number or email can cause code messages for that person: at most 5 in 15 minutes, then one alert and no more messages. Sign-in stays possible with a code a trusted person creates.
- The same stranger can use up a created code's 100 wrong guesses with many sign-in requests, after which another must be created. Guessing an 8-character code within those limits is not practical.
- Codes are passed on only after calling the person on their saved number, which the message shows. The device name in a message is chosen by whoever asked: it is shown as inert monospace text, shortened and on one line.
- Residual risk: factory and shared-IP thresholds require measurement. Application limits cannot reserve the Worker account quota.

### S07 - Telegram delivery and deferred SMS

- [Delivery](apps/app/src/server/lib/delivery/index.ts) is a list of services holding only Telegram. The developer's codes and alerts go only to the private chat, also when that fails. Staff and admin codes and alerts go to the trusted group, or to the private chat while no group is set.
- A delivery failure never rolls back sign-in state or a user change, and a message is never retried or sent elsewhere: the person requests again, or a new code is created.
- Email and SMS senders are deferred; no SMS or email provider is wired in the server. If SMS is enabled later, add it as its own delivery service with no paid fallback, after verifying India eligibility, remaining credit and zero-billing setup.

### S08 - Session continuity and revocation

- Sign-ins do not expire on the server. Blocked users, revoked devices and sessions fail the authoritative join. A browser left unused for 400 days asks for a new sign-in; native tokens have no such limit.
- Removing a device advances the person's authorization version, so an earlier pending approval cannot revive.
- Residual risk: live TiDB locking, returning inactive clients and shell storage behavior remain acceptance gaps (open items: [backlog.md](apps/app/backlog.md)).

### S09 - Installation identity

- Every new HTTP login request requires a bounded installation fingerprint. Device reuse is keyed by user plus installation ID; readable labels do not merge unrelated devices.
- Stored request metadata is bound to approval and session creation. Fingerprints are metadata, never independent authorization proof.
- Residual risk: physical/native installation identity still needs verification (open item: [backlog.md](apps/app/backlog.md)).

### S10 - Cookie mutation origin protection

- [Global request protection](apps/app/src/server/lib/csrf.ts) rejects cookie-authenticated mutations without the exact app Origin or with cross-site Fetch Metadata. Native bearer requests omit cookies.
- Cookie Secure follows the actual HTTPS request URL. The bounded JSON boundary validates content type, bytes and encoding before route/database work.
- Residual risk: actual desktop cookie omission, deployed headers and shell-origin behavior remain rollout checks (open items: [backlog.md](apps/app/backlog.md)).

### S11 - Scoped atomic authentication proofs

- A requested code is bound to its request, claim secret and installation. A created or setup code is bound to the person and their authorization version.
- QR approval is self-approval only: the signed-in person grants their own account to their new device. The claim rechecks the approver's session, device and authorization version, expiry and the waiting device's details under locks, then consumes the grant and creates the session in one transaction.
- Code consumption uses atomic compare-and-set; an accepted code cannot be reused.
- Residual risk: actual TiDB concurrency remains unverified (open item: [backlog.md](apps/app/backlog.md)).

## Findings: abuse, hosting and database consumption

### S12 - High: shared public quota cannot be reserved by application auth

- **Confirmed provider boundary.** Missing-cookie requests, invalid webhooks, health checks, errors and rate-limited responses still invoke the Worker. Even an early `401` spends a request.
- **Recommended within the current $0/free-hostname constraint:** minimize exposed dynamic paths, make public pages assets, reject anonymous work cheaply, protect database/message operations and monitor account usage. This reduces exposure; it cannot guarantee staff availability under a deliberate distributed flood.
- The owner confirms no owned domain is available. Keep free `workers.dev` hostnames as the planning baseline. An owner-controlled Cloudflare zone could support stronger pre-Worker WAF/rate rules, but that option is unavailable under the current no-domain/$0 constraint. Do not assume control of the `workers.dev` zone or propose a domain purchase as an approved solution.
- Cloudflare describes WAF custom rules as zone rules; Free zones have five custom rules and one limited rate rule. Their existence does not give this account zone control over `workers.dev`. Treat this as an architecture limitation, not missing application code. [Custom rules](https://developers.cloudflare.com/waf/custom-rules/), [rate rules](https://developers.cloudflare.com/waf/rate-limiting-rules/), [workers.dev](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/)
- WAF-blocked requests do not enter Worker request metrics. Built-in DDoS mitigation helps but is not a per-business reserved quota. [Metrics](https://developers.cloudflare.com/workers/observability/metrics-and-analytics/), [DDoS protection](https://developers.cloudflare.com/ddos-protection/managed-rulesets/http/)
- Cloudflare Access is excluded from the selected direction at the owner's request. A second account, proxy, VPN, paid plan or hosting move is not silently substituted.

### S13 - Anonymous admission resource consumption

- Body/token shape validation and bounded isolate shields run before expensive work. Signed, expiring login tickets bind polling to a request, installation and private claim proof; malformed or altered tickets are rejected before SQL.
- Web sign-in and QR starts also verify Turnstile hostname and action. Native flows do not load Turnstile; native-looking headers do not authorize accounts or stock operations.
- Strict durable send/guess budgets remain. Scheduled authentication cleanup uses indexed bounded batches.
- Residual risk: public starts and fabricated well-formed session tokens can still consume Worker/database work. Isolate shields are not global limits.
- The Workers Rate Limiting binding remains an optional optimization until its Free-account eligibility and cost are established. Its approximate, per-location operation is not a quota shield. [Binding semantics](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)

### S14 - Inquiry admission

- The [inquiry handler](apps/web/src/server/inquiry.ts) bounds input/provider responses and verifies Turnstile before D1, including expected hostname and action.
- Drizzle emits one atomic admission statement with the prepared combined index.
- Residual risk: simulated duplicate rejection is not proof of live Turnstile replay behavior. Deployed D1 concurrency, row costs and routing remain unverified (open items: [backlog.md](apps/app/backlog.md)).
- Turnstile is an extra submission filter and cannot stop the original POST invoking a Worker. [Validation contract](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/)

### S15 - Static public website

- The website build exports thirteen routes to static assets, with generated metadata and static security headers. Product selection and opening hours update in the browser.
- Production uses a small separate Worker for the inquiry route. The build-time framework Worker is not the production entry.
- Residual risk: full deployed asset routing and metrics remain acceptance checks (open items: [backlog.md](apps/app/backlog.md)); Astro remains deferred.

### S16 - Budget verification gap: bound R2 storage and operations within the free allowance

- **Confirmed.** [Release handler](apps/app/src/server/lib/releases.ts) accepts public arbitrary keys in the release bucket. An ordinary GET performs HEAD then GET; a missing key performs HEAD. There is no application rate limit, key allowlist or conditional-ETag response. Cache-Control alone is not proof of a cache in front of this handler.
- R2 Standard has free Internet egress and storage/operation allowances. Over-allowance storage and operations remain billable; current account usage and billing settings remain unverified (open item: [backlog.md](apps/app/backlog.md)). The owner reports already using R2, so new subscription activation is not an established blocker and no replacement is proposed merely because R2 has metered allowances. [R2 pricing](https://developers.cloudflare.com/r2/pricing/).
- **Conditional calculation, not measured usage:** the source handler issues at most two application-level R2 read calls per incoming request. Assuming all these downloads pass through the Workers Free account-level daily request allowance, two reads for every allowed request over 31 whole UTC days total 6.2 million reads, below the R2 Standard monthly Class B allowance. This is a bound on the modeled path, not an account-wide billing guarantee; other R2 access, internal retries or other metered usage are not established by that calculation. Do not claim this route alone inevitably creates R2 read overages. [Worker limits](https://developers.cloudflare.com/workers/platform/limits/), [R2 allowances](https://developers.cloudflare.com/r2/pricing/).
- **Recommended:** retain existing R2 distribution and plan known-key validation, conditional reads and careful caching. Bound release storage and publication operations, including current/previous files, staging overlap, failed uploads and other account usage. Refuse a new publication before exceeding its allocated free budget while leaving the last working release available. Measure actual artifact sizes and account usage before claiming the budget is verified.
- The owner requires Cloudflare-only distribution and zero spending. No new checkout, paid tier, automatic paid fallback or overage spending is authorized. Verify how the existing account meets that policy before final deployment approval; do not label alerts or application safeguards as a provider-enforced hard spending cap. Cloudflare's budget alerts notify but do not pause or cap usage. [Budget alert limits](https://developers.cloudflare.com/billing/manage/budget-alerts/).
- Static Assets have a 25 MiB per-file limit, so full Electron installers do not fit there; built APK/desktop installer sizes are unverified. An external artifact host or custom file-splitting/assembly system is not selected; retaining R2 avoids adding that machinery. [Static Asset limits](https://developers.cloudflare.com/workers/platform/limits/), [desktop packaging](apps/app/electron-builder.yml).
- Keep the release bucket public-artifacts-only; arbitrary-key serving must never expose future backups or private documents. No private object leak was established.

### S17 - Bounded list loading and save receipts

- Server-side scoped cursor batches and automatic scroll loading are implemented across Overview, Orders, Job Work, Challans, [Masters](apps/app/src/server/modules/master-register.ts) and Recycle bin, with bounded full-match aggregates and no page-size or pager controls.
- Bin reads never purge records; the daily maintenance run does. Restores enforce the rolling 30-day cutoff.
- Stock writes accept optional operation references (`X-Operation-Id`, `X-Operation-Created-At`) and commit the record and stock atomically.
- Open in [backlog.md](apps/app/backlog.md): durable cross-restart pending-save recovery, extending operation-reference protection to remaining stock writes, and measuring live TiDB query plans, CPU and RUs under real load.

### S18 - Authentication and polling cost

- Normal authenticated requests use one joined identity query; presence/session renewal writes are coalesced. The profile and current-device response reuse that join.
- Waiting requests have signed admission tickets, bounded polling and an independent private claim proof. Unknown/expired requests do not perform cleanup on their request path.
- [Device burst protection](apps/app/src/server/lib/device-burst.ts) rejects excessive authenticated traffic before renewal/presence writes, keeps role/version headers and exempts sign-out. The default and its measurement limits belong to `spec.md` Section 7. The shield still performs the identity read and cannot reserve shared free-tier capacity.
- Open: complete related-data batching, measure legitimate bursts and preserve shell parity (open items: [backlog.md](apps/app/backlog.md)). No request/CPU/RU cost improvement is presented as measured production data.

### S19 - Request boundary

- [Bounded JSON](apps/app/src/server/lib/bounded-json.ts) limits actual streamed bytes, including chunked or falsely declared bodies, before parsing or database work.
- Authentication and business requests have separate size ceilings, UTF-8 validation, a depth bound and a deadline. Provider response readers are separately bounded.
- Residual risk: runtime CPU limits and deployed behavior remain unmeasured (open item: [backlog.md](apps/app/backlog.md)).

### S20 - High reliability gap: cost and recovery assumptions are not measured

- **Unverified:** free-capacity use, long-term stock/transaction growth and successful provider recovery remain unmeasured. Existing SQL-driver tests use scripted responses and do not establish restore success. The owner-selected provider-only recovery policy and published snapshot limits are in [DEPLOY.md](DEPLOY.md) Backups.
- **In-scope recommendation:** measure route CPU/RUs and durable data growth, verify no billing enablement and verify the provider-managed restore procedure. No custom backup pipeline or external storage is in scope; do not add one as an implicit prerequisite or repeatedly reopen the owner's choice.
- Residual risk: provider snapshots are not an independent copy, cannot recover mistakes older than their retained history and do not establish zero loss of recent work. Keep this limitation visible without representing the policy as equivalent to a separately retained export.
- Expected workload in `spec.md` is planning input, not a resource measurement. No claim that one free instance will hold 10–20 years is established.

## Findings: native clients, operations and dependencies

### S21 - Electron IPC origin check and renderer token isolation

- **Current code:** [isTrustedSender](apps/app/electron/main.ts) requires a non-null `senderFrame` matching `mainFrame` and the exact packaged `app://bundle` origin (or `http://localhost:1420` in development).
- **Navigation and bridge:** the packaged main window `will-navigate` handler allows only `app://bundle` through `isInternalUrl` in [main.ts](apps/app/electron/main.ts); the hidden print window in [pdf.ts](apps/app/electron/pdf.ts) blocks navigation and redirects except to its own PDF, and its in-memory session answers every `https` request itself, so it never reaches the network. `kc:api` in [main.ts](apps/app/electron/main.ts) drops renderer-supplied `Authorization` (main attaches its own token after filtering), caps the body size, and sets `redirect: "error"`. The picture of WhatsApp that stands behind a dialog (`kc:wa:still`) goes only to the trusted app window for its own open tab, is kept in memory and is never stored or sent. The WhatsApp session permission check handler in [window.ts](apps/app/electron/whatsapp/window.ts) requires the active visible guest and denies passive `media`.
- **PDF files:** the desktop bridge accepts a PDF for print, save and WhatsApp only from the trusted app window, as bytes with a `%PDF-` header up to 20 MB, never as a path ([pdf-file.ts](apps/app/electron/pdf-file.ts)). Printing leaves no file on disk. On the web, `frame-src blob:` in [index.html](apps/app/index.html) allows only PDFs this page made, for printing. On Android, the file provider in [AndroidManifest.xml](apps/android/android/app/src/main/AndroidManifest.xml) is not exported and covers only the `shared-pdf` cache folder; the chosen app gets a read grant for the one shared file.
- **Token surface:** the renderer writes the session token through `setToken` and reads none back; `kc:api` in [main.ts](apps/app/electron/main.ts) attaches the bearer itself, so no IPC returns the stored token to the renderer. `apps/app/electron/preload-surface.test.ts` holds the bridge to that surface. Residual risk: packaged-build verification of these guards remains a rollout check (open item: [backlog.md](apps/app/backlog.md)).

### S22 - Medium/High: update integrity depends heavily on release hosting access

- **Confirmed design limit.** Android validates a hash supplied by the same published manifest and uses Android package signing. Electron uses the remote generic feed; [desktop config](apps/app/electron-builder.yml) does not establish an independent application-owned update signature. macOS distribution is explicitly unsigned; Windows signing was not established.
- A hash hosted next to an installer detects corruption, but an attacker who can replace both can supply a matching hash. Android's platform signature remains a separate protection; do not equate it with the unsigned desktop paths.
- **Owner-selected direction, conditional on $0:** app-owned signed release metadata and artifact verification with a public key pinned in the trusted client. Separate signing access from storage-upload credentials. Protocol, compatibility, first trusted-client rollout, rollback/key lifecycle and native enforcement still need verification under `apps/app/spec.md` Section 12 and `apps/app/backlog.md`; no implementation or key was created.
- Built-in [Node cryptography](https://nodejs.org/docs/latest-v24.x/api/crypto.html#cryptoverifyalgorithm-data-key-signature) supplies signing/verification primitives without a paid certificate or remote service; it does not prove every current updater enforces this protocol. Preserve Android package signing. App-owned signatures do not remove [desktop platform signing requirements or unsigned-app warnings](https://www.electron.build/v26/docs/features/code-signing/); paid certificates/services remain outside budget. Initial installation trust and a fully compromised signing environment are separate limits.

### S23 - Medium: operational credentials have a large shared blast radius

- [Deploy workflow](.github/workflows/pipeline.yml) uses `TIDB_DATABASE_URL` for migrations and the runtime Worker secret; the same Cloudflare deploy token serves website, app and release publication. Actual grants, account MFA and branch protection are unverified (open item: [backlog.md](apps/app/backlog.md)).
- **Recommended:** separate least-privilege runtime SQL credentials from DDL/migration credentials; restrict deploy/publication token scope where supported, and protect owner accounts with strong MFA and recovery. Keep release keys out of pull-request jobs.
- Current positives: workflow defaults to read-only repository content permission, uses `pull_request` rather than `pull_request_target`, freezes the lockfile and gates deployment. Third-party GitHub Actions are pinned to full commit SHAs, with the major version kept as a trailing comment, in [.github/workflows/pipeline.yml](.github/workflows/pipeline.yml), [.github/actions/setup-workspace/action.yml](.github/actions/setup-workspace/action.yml), and [.github/actions/setup-playwright/action.yml](.github/actions/setup-playwright/action.yml).
- Alternative: retain shared credentials for setup simplicity; one credential then retains broader authority than a runtime request needs.

### S24 - Capped private diagnostics

- [Diagnostics](apps/app/src/server/lib/diagnostics.ts) use the separate diagnostics D1 database, strict field allowlists, hourly aggregation, bounded listing/cleanup and a rolling thirty-day visibility limit.
- Admission permits at most 1,000 persistence actions per UTC day and 10,000 rows. Excess reports and D1 failures are discarded; diagnostics do not join stock transactions.
- Reports retain a build, approved area/category/code, correlation reference and known source filenames with line/column numbers. Raw exception text, private paths, credentials, identifiers, form data and client stacks are excluded.
- Report reads need the developer or an admin in the app, or the developer or trusted group in Telegram. Error capture and grouped Telegram notification are connected; full client capture/viewing and outage/recovery notification integration remain open in [backlog.md](apps/app/backlog.md).
- Residual risk: actual account-level D1 costs remain unmeasured (open item: [backlog.md](apps/app/backlog.md)).

### S25 - Dependency findings

- Locked versions, the full advisory inventory and runtime applicability triage live in [SECURITY-DEPENDENCIES.md](SECURITY-DEPENDENCIES.md).
- Applicability highlights: Electron has a maintainer-confirmed TLS certificate mitigation affecting the locked runtime. Hono's reported static-middleware advisory does not match this app's Workers Static Assets path. Next.js server-runtime advisories must be checked against `apps/web` static-export builds rather than assumed directly reachable.
- The owner selected targeted supported security updates, with route/runtime reachability review and native rebuild/release verification, including the root `sharp` override and nested copies; exact compatible versions still need selection from official maintainer evidence. Open items (fresh advisory audit, targeted updates, native/release verification): [backlog.md](apps/app/backlog.md).

### S26 - Requirement clarification: frontend code cannot be kept secret from its recipient

- **Confirmed design property.** [Static SPA routing](apps/app/wrangler.jsonc) serves the bundle without authentication. [ProtectedRoute](apps/app/src/main/ui/components/protected-route.tsx) redirects users in React; it does not authorize asset downloads. Public installers also contain client code that can be inspected.
- **Recommended:** keep private data, authorization and secrets entirely server-side; treat client code as inspectable. Prevent unauthorized business operations with S01. Avoid public source maps and verify build contents before a release.
- Alternative: gate web assets before delivery. This reduces casual access but needs a real access boundary, can add Worker usage, and cannot stop an authorized recipient extracting code. With Access excluded, it is not a free secrecy guarantee. Minification, ASAR and disabled DevTools are not security boundaries.

### S27 - TypeScript and TSX ESLint coverage

- [App ESLint config](apps/app/eslint.config.mjs) and [website ESLint config](apps/web/eslint.config.mjs) configure TypeScript and TSX linting through `@babel/eslint-parser` from root `eslint.config.mjs`, alongside React, hooks and accessibility rules. `bun run typecheck` owns type checking and TypeScript name resolution.
- Keep typechecking, security/behavioral tests and direct source review alongside lint; static linting is not an authorization or abuse test.

### S28 - Optimization requirement: combine related work without creating oversized requests

- The owner requires fewer API calls for related work. This is a valid optimization target, not a reason to combine every operation. Request count and CPU time are separate limits; Free CPU is capped per invocation, and time waiting on network/database requests is not CPU time. [Worker CPU model](https://developers.cloudflare.com/workers/platform/limits/)
- **Confirmed example:** bounded screen reads already return the records and their summary together. [Session middleware](apps/app/src/server/auth/session.ts) runs its database checks for each protected HTTP request. Other routes/client calls should be measured before selecting combinations.
- **Recommended:** bounded screen-specific loading endpoints for data needed together, one auth context per request, deduplicated in-flight reads and selective refetch after saves. Preserve bounded server batches behind automatic scroll loading and account/company cache isolation. Do not make a large endpoint return data the caller cannot read simply because the UI hides it.
- Alternative: retain small independent endpoints where work is large, optional, differently authorized or independently retryable. Parallel independent reads can help latency but are not a reduction in query count or RU use. SQL inside a TiDB HTTP transaction stays sequential.
- Do not introduce unrestricted arbitrary-operation batching. It complicates per-operation limits, partial failure and authorization and can amplify one anonymous request into many database operations. Do not merge unrelated writes or retry them automatically after an uncertain result; an idempotent replay does not establish retry safety for every other route.
- Save clarification: a server can commit stock successfully and then lose the response on the way back to the device. A timeout therefore does not prove failure or success. This is a network failure scenario to design for, not evidence that it happened in production. The owner requires necessary writes only and a clear, duplicate-safe save experience; the contract is in `spec.md` Section 7 and implementation/tests in the backlog.
- Residual risk: no savings have been measured. Acceptance compares actual invocation counts, CPU, SQL/RUs, payload sizes and latency for the same staff journeys, and verifies partial failures, maximum-size pages, permission denials and duplicate-save prevention (open items: [backlog.md](apps/app/backlog.md)).

### S29 - Observability requirement: actionable alerts have a shared failure boundary

- The owner wants failure evidence and notifications for later repair. [API error reporting](apps/app/src/server/index.ts), [diagnostic alerts](apps/app/src/server/lib/diagnostic-alert.ts) and [Worker observability](apps/app/wrangler.jsonc) connect server failure capture and grouped Telegram alerts; client capture/viewing UI remains open in [backlog.md](apps/app/backlog.md).
- The owner selected grouped serious/repeated-failure Telegram alerts and recovery messages, with sufficient sanitized diagnostic context for agents to investigate. Separate capped D1 storage is in `spec.md` Section 7; budgets and verification work are tracked in the backlog. This does not authorize automatic code changes or deployment in response to an alert.
- **Recommended:** structured sanitized error codes, request/incident IDs, route and failure stage in logs; send brief owner Telegram alerts for serious failures or repeated failure clusters and a recovery message. Bound retries, rate-limit notifications, deduplicate repeats, and use a circuit breaker so a broken logger/Telegram does not break a stock save or recursively log its own failure. Ordinary validation errors and individual rejected bot requests should not page the owner.
- Current published Workers Free logs include 200,000 written events/day and three-day retention. Cloudflare announces a pricing-model change beginning 1 December 2026; reverify the free allowance before implementation rather than promise indefinite retention. Provider logs alone do not establish the selected diagnostic history. Verify the capped D1 design against account-level allowances, including website inquiry headroom, rather than treating another database as a separate free quota. [Workers Logs](https://developers.cloudflare.com/workers/observability/logs/workers-logs/), [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/).
- Never send raw OTPs, bearer tokens, connection strings or full customer/stock payloads in diagnostic alerts. OTP delivery is an explicitly separate trusted purpose. Keep diagnostic storage out of the TiDB stock database under the selected contract; logging and alert failures must not fail or replay a business save.
- Alternative: logs only, manually checked; less notification work but does not meet the owner's notification goal. An alert for every event is immediate but can be flooded and become a new resource-abuse path. [Telegram send limits](https://core.telegram.org/bots/faq#how-do-i-avoid-hitting-limits)
- The owner chose Cloudflare-hosted alerts, accepting no automatic alert when that infrastructure cannot execute. Do not add an external monitor or reopen provider selection without a new owner request. Alert delivery also depends on Telegram availability.

## Findings: resilience

### S30 - Accepted tradeoff: single-provider hosting without automatic failover

- The owner selected Cloudflare-only hosting. No second host, mirror, proxy or automatic provider switching is provisioned; do not add one without a new owner request.
- Residual risk: a Cloudflare outage takes the app API and website down until the provider recovers; recovery relies on the provider-managed restore procedure ([DEPLOY.md](DEPLOY.md) Backups). No arrangement establishes zero downtime.
- A future fallback plan would need tested outage detection, switching and recovery behavior, credential and session continuity across origins, deployment consistency, duplicate-write prevention (automatic write retries can duplicate stock when the first host committed and its response was lost) and a defined recovery objective. All business API hosts would still share the one TiDB instance, so its outage or exhausted quota affects every host.

## Findings: account control and API architecture

### S31 - The trusted group is a full control surface

- Confirmed design: everyone in the trusted group has the developer's Telegram control, except over the developer's own account. They can add, block, reset and promote admins and staff, and create a sign-in code for any of them.
- Authority is posting in, or pressing a button in, the configured chat; the bot does not query membership. Who may join that chat is therefore the control: keep it private, let only the developer add members and keep no invite link.
- Anonymous admin and channel posts and other bots are refused. A group converted to a supergroup gets a new chat id, and it has no control and receives no codes until the setting is updated ([DEPLOY.md](DEPLOY.md) Section 3).

### S32 - Accepted risk: sign-in rests on a single Telegram code factor

- The confirmed sign-in model uses no authenticator app and no offline recovery codes. The developer's codes go only to the developer's private chat.
- Anyone who controls the developer's Telegram account can sign in as the developer and control every account; losing it blocks Telegram control until access is regained outside the app. Anyone who controls a trusted group member's account can create a code for an admin or staff member and sign in as them.

### S33 - Architecture clarification: a separate API hostname does not make it private

- **Current source:** [asset routing](apps/app/wrangler.jsonc) sends ordinary frontend assets directly through Static Assets and runs the Worker first for `/api/*` and `/releases/*`. [Worker routing](apps/app/src/server/worker.ts) sends API traffic to Hono. Static frontend delivery does not require a second hostname; deployed invocation metrics remain unverified. Direct static asset requests are free and unlimited. [Asset billing](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/)
- A separate frontend/API deployment is a valid organizational option, but the browser and installed clients still need a reachable API. Its URLs and requests can be inspected in the frontend/client traffic. A blank, fake or 404 root page cannot authorize individual operations or stop scripts from calling real endpoints. Require sessions, target/action permissions and appropriate login proofs on the server. [OWASP REST access control](https://cheatsheetseries.owasp.org/cheatsheets/REST_Security_Cheat_Sheet.html)
- CORS limits browser cross-origin access; it does not authenticate an app or prevent direct HTTP clients from sending requests. Do not trust `Origin`, `Referer`, `X-Platform` or an embedded client secret as proof that a caller is authorized or native. Cookie mutations still need the defined CSRF policy. [Browser CORS behavior](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CORS)
- **Selected direction:** the same-origin business layout: direct static frontend delivery and `/api` on one hostname. Cloudflare documents this SPA/API arrangement. API root and unknown API paths should return a small 404 without SQL work; a fake website provides no authorization. Keep business responses uncacheable and permissions independent of URL layout. [Cloudflare SPA/API routing](https://developers.cloudflare.com/workers/static-assets/routing/single-page-application/)
- A separate API hostname can serve independent deployments, but is outside the selected plan. Such a change would need exact web CORS origins, browser cookie/CSRF checks, assessment of preflight requests, a configured web API origin and release/native URL compatibility. [Current CORS](apps/app/src/server/index.ts) allows the Android shell origin; [platform setup](apps/app/src/main/lib/platform.ts) and [API transport](packages/app-core/src/api.ts) use the current origin arrangement. A host split has not been verified or implemented.
- No owned domain is available. Free Worker URLs follow `<worker>.<account>.workers.dev`; custom `app.domain`/`api.domain` names require an owned domain, outside the current $0 domain policy. Separate Workers on this account still share its Free request allowance. [Free hostname format](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/), [account limits](https://developers.cloudflare.com/workers/platform/limits/)
- The selected web-only Turnstile scope leaves native-capable public entry points available without that challenge. Protect code issuance with manager authority and device-bound proofs; keep anonymous setup cheap and bounded. An attacker imitating a native request still cannot be granted business access, but can consume public Worker requests. Hostname separation does not resolve this residual risk.
- Residual risk: direct static delivery/invocation metrics, API-root and unknown-API responses without SQL or SPA fallback, denial of unauthenticated and wrong-role business calls, and no privilege from forged platform/origin headers remain unverified (open items: [backlog.md](apps/app/backlog.md)). A future host split would additionally need browser login/cookie/preflight/CSRF and Electron/Android API/update compatibility checks.

### S34 - AI connections open a second way to write

- **Boundary:** AI apps use their own addresses ([mcp.ts](apps/app/src/server/routes/mcp.ts)) and their own tokens. A connection's token opens nothing under `/api`, and a person's session token does not open `/mcp`. The switch and the connection are read again inside each write transaction ([permissions.ts](apps/app/src/server/auth/permissions.ts)).
- **Sign-in:** OAuth authorization code with S256 proof, exact redirect addresses (any port on the same computer), an `iss` answer and a check that the request names this server. The one-time code has 12 characters from the 31-character sign-in alphabet, is stored as a keyed hash, and allows 10 tries per address in 10 minutes.
- **Tokens:** random 32 bytes, stored as SHA-256 hashes. Access lasts one hour. The refresh token changes at every use, and a used one presented after 5 minutes ends the connection.
- **App registration stores nothing:** the client id is the app's details signed by the server ([clients.ts](apps/app/src/server/ai/clients.ts)), so anonymous registration cannot fill the database. The app's name is its own claim, which is why the Connect page also shows where it returns to.
- **Residual risk:** whoever holds a code before it is used gets full control of Masters. An AI app can be misled by text it reads elsewhere, and the server cannot see whether a person agreed. Deletes can be restored from the Recycle bin; an overwritten value can be read back from Logs only while the entry is kept.
- **Residual risk:** there is no hourly limit on deletes, by Rohit's decision. Calls are limited to 240 a minute for each connection in one server instance.

## Accepted tradeoffs and selected direction

- One shared business bundle, existing providers and no email requirement for staff; Cloudflare Access is excluded at the owner's request.
- Turnstile scope is selected in `spec.md` Section 8: web login and website inquiry protection only, with no Electron/Android Turnstile or challenge browser handoff. Native-capable API flows rely on delivered or created codes, cheap anonymous handling and bounded abuse controls. Scripts can call those public entry points too; neither platform headers nor CORS prove an installed client. Web-only Turnstile is not complete API admission or quota protection. [Server validation](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/)
- Cloudflare-only hosting with no automatic failover (S30); provider-only backups (S20, [DEPLOY.md](DEPLOY.md) Backups); R2 distribution retained under $0 budget safeguards (S16); sign-in on a single Telegram code factor (S32); Cloudflare-hosted grouped alerts with no external monitor (S29).
- The approved implementation scope and verification work are tracked in [backlog.md](apps/app/backlog.md#security-and-reliability-work). Owner approval covers local implementation, not live operations; no live deployment, migration/purge or release is authorized.

## Checks and remaining evidence

- Evidence basis: source inspection, a read-only lockfile advisory audit and official provider documentation. Secret files, provider dashboards, live routes, deployed headers and runtime measurements are outside this document's evidence; those items are listed below as unverified. **Confirmed** means supported by inspected source or the linked provider documentation. **Conditional** means a missing control has stated prerequisites. **Unverified** means deployment or runtime measurement is required. This is a repository review, not a certification that every vulnerability has been found.
- Contract owners remain [business spec](apps/app/spec.md), [website reference](apps/web/APP.md) and [operations](DEPLOY.md). Recommendations here do not replace their approved behavior.
- **Unverified until authorized live setup and real devices** (tracked in [backlog.md](apps/app/backlog.md)):
  - Live TiDB concurrency, locking, interactive transactions, query plans, request-unit usage and provider-managed backup restoration (migrations are prepared, not applied).
  - Live Cloudflare Worker CPU time, subrequests, static-asset routing metrics, edge rules, D1 index/row costs, Cron Triggers, R2 account usage/headroom, database privileges and live Turnstile/Telegram delivery.
  - Deployed CPU headroom for authenticated encryption, admission proofs and database calls (S04), and account-existence timing and deployed abuse behavior on public sign-in (S05).
  - Fresh lockfile advisory audit and targeted dependency updates (S25), plus app-owned signed-update implementation in Electron and Android (S22).
  - Physical Android camera, QR/scale scanning, keyboard, motion, printing and signed-APK installation.
