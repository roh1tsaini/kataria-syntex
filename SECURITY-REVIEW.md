# Security and free-tier review

Review date: 29 October 2026. Status: approved local implementation in progress; production acceptance remains outstanding.

## Read first

- Business routes now enforce the Admin/Packer boundary and recheck write authority inside transactions. Controlled Super Admin setup, staff management and replacement sign-in routes are implemented locally; coordinated client, migration and runtime acceptance remain unfinished.
- The website and internal app share the account's Worker request allowance. Application authentication cannot reserve that allowance for staff.
- The owner reports that R2 is already in use. Internet egress is free; the relevant budget checks are storage and operation allowances, other account usage and upload/retention safeguards. Retaining the existing service is the recommendation; a free allowance is not a provider-enforced spending cap.
- The owner approved local implementation and verification on 29 October 2026. Current scope and progress are in [backlog.md](apps/app/backlog.md#security-review-approved-implementation). Findings remain open until verified fixed; no live deployment, migration/purge or release is authorized.

## Scope and evidence limits

- Reviewed the current working tree, including pre-existing uncommitted changes: both Worker configurations, server routes, auth modules, database schema, shared client authentication, Electron boundaries, Android credential/update capabilities, website inquiries, deployment workflow and owning docs.
- Used source inspection, a read-only lockfile advisory audit and official provider documentation. Findings describe this working tree, not necessarily a deployed release.
- Did not inspect secret files, access provider dashboards, contact staff, send OTPs, change registrations, deploy, migrate, install packages or run attack traffic.
- Local server/API tests, the static status build and browser fixtures have run. Live route exposure, edge rules, CPU/RU consumption, deployed headers, database privileges and recovery behavior remain unverified.
- **Confirmed** means supported by inspected source or the linked provider documentation. **Conditional** means a missing control has stated prerequisites. **Unverified** means deployment or runtime measurement is required. This is a repository review, not a certification that every vulnerability has been found.
- Contract owners remain [business spec](apps/app/spec.md), [website reference](apps/web/APP.md) and [operations](DEPLOY.md). Recommendations here do not replace their approved behavior.

## Current request paths

| Surface                                               | Existing behavior                                                            | Resource exposure                                                                                  |
| ----------------------------------------------------- | ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Business HTML, JS, CSS, SPA navigation                | Workers Static Assets; API and release prefixes run the Worker first         | Direct asset serving avoids script invocations; bundles are public                                 |
| Business data, masters and recycle bin                | Version gate, joined session/role checks and locked write authorization      | Worker invocation; valid-looking credentials reach TiDB; permitted sessions reach business queries |
| Controlled enrollment, owner proof and staff approval | Generic waiting requests; owner-bound proofs and strict send/guess counters  | Worker, TiDB and authorized optional messaging                                                     |
| QR start, info and status                             | Public; claims need a secret and approval                                    | Worker and TiDB; status/info rely on isolate-local limits                                          |
| Session and QR approval actions                       | Session required; own-device revoke checks ownership                         | Worker and TiDB                                                                                    |
| Telegram webhook                                      | Secret header, owner numeric ID and private-chat checks                      | Invalid secret rejected before DB; still invokes Worker                                            |
| Health and unknown API URLs                           | Public health; unknown API paths return errors                               | Still invoke Worker, including error responses                                                     |
| Release objects                                       | Public Worker reads the R2 bucket                                            | HEAD costs a read; ordinary GET performs HEAD plus GET; missing keys still perform HEAD            |
| Public website                                        | Vinext server handler plus static client assets; `/links` explicitly dynamic | HTML/runtime paths can invoke Worker; deployed prerender coverage not established                  |
| Website inquiries                                     | Bounded input, honeypot, mandatory Turnstile and atomic D1 admission         | Worker and separate D1; complete static routing/inquiry verification remains in progress           |
| Public status                                         | Static page plus materialized, sanitized D1 summary and scheduled probes     | Public API still invokes Worker; cached summary reads reduce D1 work; no live setup verified       |

Evidence: [app routing](apps/app/src/server/worker.ts), [middleware](apps/app/src/server/index.ts), [app config](apps/app/wrangler.jsonc), [website config](apps/web/wrangler.jsonc), [inquiries](apps/web/src/server/inquiry.ts).

## Protection already present

- All inspected business routers use server-side `requireAuth`; changing browser state alone does not bypass that check.
- Sessions use random 32-byte tokens with only SHA-256 hashes stored in SQL, a 30-day lifetime, and session/device revocation checks.
- Web credentials use an HttpOnly, SameSite=Lax cookie. Native transports use bearer tokens. Android encrypts tokens with Keystore AES-GCM and disables app backup; packaged Electron refuses a plaintext persistence fallback.
- Public registration is off when its setting is missing. Signup rechecks registration and consumes the verified OTP in the user-creation transaction.
- OTP sends have strict SQL reservations; wrong attempts use conditional increments; code consumption is single-use. QR claims require a separate secret, typed approval and a single-use update.
- Telegram control checks its webhook secret before database access and restricts commands to the owner's private chat.
- Inputs use Zod and parameterized queries. API responses are `no-store`; errors do not send production stack traces to clients. Stock/history writes generally share a transaction.
- Electron enables sandboxing and context isolation and disables renderer Node integration. Navigation, external links and IPC have guards. Android update downloads check origin/path, redirects, size and checksum before installation.
- Demo mode cannot produce a production build. Source maps are not enabled in the app's Vite build configuration. Deployed output was not inspected.

## Verified provider boundaries

Numbers below are published allowances checked for this review, not measured application usage or promises of perpetual service.

| Resource                            | Boundary                                                                                             | Consequence                                                                                                                                                                                                                                                                                                 |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Workers Free                        | 100,000 script requests/day **per account**, reset at 00:00 UTC; 10 ms CPU/invocation                | Both Workers compete for the daily quota. Exhaustion returns error 1027. CPU can fail individual requests independently. [Limits](https://developers.cloudflare.com/workers/platform/limits/)                                                                                                               |
| Workers Static Assets               | Direct asset requests are free and unlimited                                                         | A request that invokes application code is still a script request. [Asset billing](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/)                                                                                                                                        |
| TiDB Starter Free, MySQL-compatible | One eligible instance: 5 GiB row storage, 5 GiB columnar storage, 50 million RUs/month               | Quota exhaustion restricts new connections and throttles existing work. The advertised organization total is not the allowance of this one database. [Plan details](https://docs.pingcap.com/tidbcloud/select-cluster-tier/)                                                                                |
| Website D1 on Workers Free          | 5 million rows read/day, 100,000 rows written/day, 5 GB total account storage                        | Queries stop at daily limits. Index maintenance also counts writes. [Pricing](https://developers.cloudflare.com/d1/platform/pricing/)                                                                                                                                                                       |
| R2 Standard                         | 10 GB-month storage, 1 million Class A and 10 million Class B operations/month; free Internet egress | Usage beyond allowances is billable; activation uses a subscription checkout. [Pricing](https://developers.cloudflare.com/r2/pricing/), [activation](https://developers.cloudflare.com/r2/get-started/)                                                                                                     |
| Pingram                             | Published shared free credit and country/segment-based SMS rates; optional SMS-only sender selected  | Owner reports free usage; allowance details belong to `apps/app/spec.md` Section 11. Use the provider-governed free allowance in `apps/app/backlog.md` and verify remaining account credit/no-billing setup. No fixed app count reserves provider credit. [Published terms](https://www.pingram.io/pricing) |

- Keep TiDB as a Free instance without payment setup or paid scaling. Confirm the actual account state privately; no dashboard settings were verified. [TiDB FAQ](https://docs.pingcap.com/tidbcloud/serverless-faqs/)
- There is no unlimited authenticated-user allowance on Workers Free. The practical goal is generous normal use, efficient requests and safeguards against compromised accounts, not a promise of unlimited traffic.
- A new Worker, API subdomain or Worker gateway on this account does not create a separate account quota. CORS, hidden URLs, app-version headers and a secret embedded in an APK/desktop bundle cannot create one either.

## Findings: access and authentication

### S01 — Integration gap: account and role lifecycle

- [Session authority](apps/app/src/server/auth/session.ts) reads current user status, role, permission version, device and session together. Non-packing routes reject Packers; business writes lock and recheck authority before changing stock.
- [Staff management](apps/app/src/server/auth/staff.ts) restricts account creation, activation, role changes, disabling and administrative device revocation to the configured original Super Admin. Sensitive changes require recent TOTP; role changes preserve sessions and immediately change server permissions.
- [Owner setup](apps/app/src/server/auth/owner-login.ts) requires the configured private Telegram authority to select the original mobile account explicitly. An empty database may receive a pending owner account; public enrollment and row order never select Super Admin.
- Remaining: complete shared-client acceptance, in-flight cache isolation, native behavior and the coordinated migration. Packing itself remains an unimplemented business feature; denying non-packing access must not be presented as implementing Packing. The wider company model stays deferred.

### S02 — Locally addressed: public registration is not account authority

- Public enrollment (`apps/app/src/server/auth/enrollment.ts`, removed from the current tree) creates a waiting device request only, inside the registration-switch transaction. It creates no user or session.
- The configured Super Admin separately creates or activates the mobile staff account and explicitly approves that account's waiting device. Public Off does not disable private staff creation or existing staff sign-in.
- Prepared cutover SQL preserves accounts, makes them pending and revokes pre-cutover sessions. Pending-account activation also retires old tokens. This migration has not been applied.

### S03 — Locally addressed: password authentication removed

- The composer mounts controlled owner, staff, enrollment, QR and session routes. Independent password login/change, identifier lookup, OTP request/verify and unrestricted signup helpers are removed.
- Direct requests to the retired endpoints return 404 before database access. The shared client uses the replacement contracts; UI acceptance remains part of the current integration work.
- Prepared migration SQL removes password hashes and the obsolete independent OTP table. Existing account records remain. A coordinated breaking-client rollout and release floor are still required; no version was changed by this work.

### S04 — Locally addressed: password-hashing CPU exposure removed

- The Argon2 request path, hashing helper and unused dependency are removed with password authentication.
- TOTP, authenticated encryption, admission proofs and database calls still need actual Workers Free CPU measurements. Local Web Crypto tests do not establish deployed CPU headroom.

### S05 — Locally addressed: public account lookup removed

- Public sign-in starts a generic waiting request without looking up or disclosing the named account. The retired lookup endpoint cannot return existence or password status.
- Account names, requested account details and staff selection are available only through Super Admin-protected APIs. Timing and deployed abuse behavior still require verification.

### S06 — Reduced: anonymous delivery and victim lockout

- Staff SMS issuance requires an already approved account/device request, its private claim proof and current Super Admin authority. A supplied mobile number cannot independently trigger delivery.
- Owner Telegram login codes require valid TOTP first; setup/recovery grants originate only from the configured private Telegram command. All delivery codes are short-lived and single-use.
- Short send/guess limits remain. Owner-wide guess limits necessarily affect new owner sign-in during a sustained attack; existing authorized sessions are separate. Factory/shared-IP thresholds require measurement. Application limits cannot reserve the Worker account quota.

### S07 — Locally implemented: independent Telegram and optional SMS

- Delivery (`apps/app/src/server/auth/otp-delivery.ts`, removed from the current tree) attempts the Telegram owner receipt independently of optional SMS. Manual staff codes are issued through Super Admin approval; optional SMS rechecks approved identity, device proof, expiry and permission versions.
- Pingram (`apps/app/src/server/lib/pingram.ts`, removed from the current tree) remains one removable SMS-only adapter. No email sender, fixed daily/monthly SMS count, paid fallback or Telegram delivery selector is introduced.
- Provider acceptance and uncertain outcomes remain distinct. Never automatically resend an uncertain message or undo a valid issued code solely because acknowledgement failed.
- No real Telegram or SMS delivery, India eligibility, remaining credit or account billing setting was verified. SMS stays disabled unless the private free-only configuration is confirmed.

### S08 — Locally implemented: session continuity, revocation and owner recovery

- Sessions expire after 30 days of inactivity and renew with coalesced activity writes. Disabled users, revoked devices/sessions and expired credentials fail the authoritative join.
- Role changes advance permission versions without signing out staff. Device revocation advances the target version so an earlier pending approval cannot revive after re-approval.
- Owner recovery stages a replacement encrypted authenticator after private Telegram proof. Confirmation consumes the grant, activates the credential, advances permissions, revokes old owner tokens and creates the new session in one transaction. Existing credentials remain usable until confirmation.
- Local tests cover replay and failed-claim/session-insert rollback. Live TiDB locking, returning inactive clients and shell storage behavior remain acceptance gaps. Telegram loss remains the accepted recovery dependency; no offline recovery codes are added.

### S09 — Locally addressed: installation identity

- Every new HTTP login request requires a bounded installation fingerprint. Device reuse is keyed by user plus installation ID; readable labels do not merge unrelated devices.
- Stored request metadata is bound to approval and session creation. Fingerprints are metadata, never independent authorization proof.
- Local tests cover separate allocations, immutable metadata, revoked devices and retirement of old tokens on explicit re-approval. Physical/native installation identity still needs verification.

### S10 — Locally addressed: cookie mutation origin protection

- [Global request protection](apps/app/src/server/lib/csrf.ts) rejects cookie-authenticated mutations without the exact app Origin or with cross-site Fetch Metadata. Native bearer requests omit cookies.
- Cookie Secure follows the actual HTTPS request URL. The bounded JSON boundary validates content type, bytes and encoding before route/database work.
- Local request tests cover rejection and accepted native/browser cases. Actual desktop cookie omission, deployed headers and shell-origin behavior remain rollout checks.

### S11 — Locally implemented: scoped atomic authentication proofs

- QR/manual codes bind the request, target, requesting installation and independent claim secret. Approval records the authorizing owner device/session plus both permission versions.
- Claim rechecks current identities, owner pointer, device/session revocation, versions, expiry and immutable metadata under locks, then consumes the grant and creates the target session in one transaction.
- Owner setup, recovery and login have distinct purposes. TOTP counters use encrypted-credential-aware compare-and-set; an accepted counter cannot be reused.
- Scripted driver tests cover lost claims, rollback, changed permissions, disabled/revoked actors, wrong devices, expired proofs and OTP attempts. Actual TiDB concurrency remains unverified.

## Findings: abuse, hosting and database consumption

### S12 — High: shared public quota cannot be reserved by application auth

- **Confirmed provider boundary.** Missing-cookie requests, invalid webhooks, health checks, errors and rate-limited responses still invoke the Worker. Even an early `401` spends a request.
- **Recommended within the current $0/free-hostname constraint:** minimize exposed dynamic paths, make public pages assets, reject anonymous work cheaply, protect database/message operations and monitor account usage. This reduces exposure; it cannot guarantee staff availability under a deliberate distributed flood.
- The owner confirms no owned domain is available. Keep free `workers.dev` hostnames as the planning baseline. An owner-controlled Cloudflare zone could support stronger pre-Worker WAF/rate rules, but that option is unavailable under the current no-domain/$0 constraint. Do not assume control of the `workers.dev` zone or propose a domain purchase as an approved solution.
- Cloudflare describes WAF custom rules as zone rules; Free zones have five custom rules and one limited rate rule. Their existence does not give this account zone control over `workers.dev`. Treat this as an architecture limitation, not missing application code. [Custom rules](https://developers.cloudflare.com/waf/custom-rules/), [rate rules](https://developers.cloudflare.com/waf/rate-limiting-rules/), [workers.dev](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/)
- WAF-blocked requests do not enter Worker request metrics. Built-in DDoS mitigation helps but is not a per-business reserved quota. [Metrics](https://developers.cloudflare.com/workers/observability/metrics-and-analytics/), [DDoS protection](https://developers.cloudflare.com/ddos-protection/managed-rulesets/http/)
- Cloudflare Access is excluded from the proposed direction at the owner's request. A second account, proxy, VPN, paid plan or hosting move is not silently substituted.

### S13 — Reduced: anonymous admission still consumes resources

- Body/token shape validation and bounded isolate shields run before expensive work. Signed, expiring login tickets bind polling to a request, installation and private claim proof; malformed or altered tickets are rejected before SQL.
- Web starts and owner enrollment also verify Turnstile hostname/action. Native flows do not load Turnstile; native-looking headers do not authorize accounts or stock operations.
- Strict durable send/guess budgets remain. The unused fail-open limiter and request-path cleanup scans are removed; scheduled authentication cleanup uses indexed bounded batches.
- Public starts and fabricated well-formed session tokens can still consume Worker/database work. Isolate shields are not global limits.
- The Workers Rate Limiting binding remains an optional optimization until its Free-account eligibility and cost are established. Its approximate, per-location operation is not a quota shield. [Binding semantics](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)

### S14 — Locally addressed: inquiry admission

- The [inquiry handler](apps/web/src/server/inquiry.ts) bounds input/provider responses and verifies Turnstile before D1, including expected hostname and action.
- Drizzle emits one atomic admission statement with the prepared combined index. SQLite-backed tests execute the production SQL: twelve concurrent submissions admit exactly the configured five, and an expired window admits another.
- Provider failure handling is tested; simulated duplicate rejection is not proof of live Turnstile replay behavior. Deployed D1 concurrency, row costs and routing remain unverified.
- Turnstile is an extra submission filter and cannot stop the original POST invoking a Worker. [Validation contract](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/)

### S15 — Locally implemented: static public website

- The website build exports thirteen routes to static assets, with generated metadata and static security headers. Product selection and opening hours update in the browser.
- Production uses a small separate Worker for inquiry and private readiness API routes. The build-time framework Worker is not the production entry.
- Local exported-page browser checks cover contact selection, keyboard focus, overflow, missing challenge configuration and the opening-hours transition. Full deployed asset routing and metrics remain acceptance checks; Astro remains deferred.

### S16 — Budget verification gap: bound R2 storage and operations within the free allowance

- **Confirmed.** [Release handler](apps/app/src/server/lib/releases.ts) accepts public arbitrary keys in the release bucket. An ordinary GET performs HEAD then GET; a missing key performs HEAD. There is no application rate limit, key allowlist or conditional-ETag response. Cache-Control alone is not proof of a cache in front of this handler.
- R2 Standard has free Internet egress and the storage/operation allowances listed in `spec.md` Section 11. Over-allowance storage and operations remain billable; current account usage and billing settings were not inspected. The owner reports already using R2, so do not treat new subscription activation as an established blocker or propose a replacement merely because R2 has metered allowances. [R2 pricing](https://developers.cloudflare.com/r2/pricing/).
- **Conditional calculation, not measured usage:** the source handler issues at most two application-level R2 read calls per incoming request. Assuming all these downloads pass through Workers Free's account-level 100,000 daily request limit, two reads for every allowed request over 31 whole UTC days total 6.2 million reads, below R2 Standard's 10 million monthly free Class B allowance. This is a bound on the modeled path, not an account-wide billing guarantee; other R2 access, internal retries or other metered usage are not established by that calculation. Do not claim this route alone inevitably creates R2 read overages. [Worker limits](https://developers.cloudflare.com/workers/platform/limits/), [R2 allowances](https://developers.cloudflare.com/r2/pricing/).
- **Recommended:** retain existing R2 distribution and plan known-key validation, conditional reads and careful caching. Bound release storage and publication operations, including current/previous files, staging overlap, failed uploads and other account usage. Refuse a new publication before exceeding its allocated free budget while leaving the last working release available. Measure actual artifact sizes and account usage before claiming the budget is verified.
- The owner requires Cloudflare-only distribution and zero spending. No new checkout, paid tier, automatic paid fallback or overage spending is authorized. Verify how the existing account meets that policy before final deployment approval; do not label alerts or application safeguards as a provider-enforced hard spending cap. Cloudflare's budget alerts notify but do not pause or cap usage. [Budget alert limits](https://developers.cloudflare.com/billing/manage/budget-alerts/).
- Static Assets have a 25 MiB per-file limit, so do not assume full Electron installers fit there. No built APK/desktop installer sizes were available and no build was run. An external artifact host or custom file-splitting/assembly system is not selected; retaining R2 avoids adding that machinery. [Static Asset limits](https://developers.cloudflare.com/workers/platform/limits/), [desktop packaging](apps/app/electron-builder.yml).
- Keep the release bucket public-artifacts-only; arbitrary-key serving must never expose future backups or private documents. No private object leak was established.

### S17 — High availability risk: bounded list loading is not fully integrated

- [Raw register](apps/app/src/server/routes/raw-material.ts), [masters](apps/app/src/server/modules/masters.ts) and [job work](apps/app/src/server/modules/job-work.ts) still need complete scoped cursor APIs and automatic scrolling. UI paging does not bound SQL or response size. History reads and the initial bin list are bounded, but their complete cursor/UI integration remains unfinished.
- Bin reads no longer purge records. History maintenance has bounded backfill and cleanup with physical purge disabled by default. Existing auth/rate-limit cleanup still needs review as part of the login replacement.
- Growth, repeated reads or a compromised account can exhaust CPU/RUs; a large purge can exceed request/subrequest limits even though each transaction is small.
- **Owner-selected direction, not implemented:** follow `apps/app/spec.md` Part 1 History and recycle bin, Sections 7/13 and `apps/app/design.md` Section 4. Use bounded server cursor batches behind automatic scroll loading, scoped search/filter/sort and bounded full-match aggregates. Remove page-size/pager controls throughout the shared app. Selected TanStack Query and Virtual do not themselves bound SQL or private-cache size.
- The selected change-retention window preserves stock, movement lineage and current recipes. Source now enforces expired reads/restores, stores before evidence and allocates durable record/recipe versions independently of retained snapshots. SQL and local driver tests are prepared; migration metadata, backfill rollout, full comparison UI and generalized save deduplication remain unfinished. Physical cleanup must remain disabled until the rollout prerequisites pass.
- Raw-material creation now has opt-in transactional save receipts and a protected current-user lookup. Android CORS accepts the operation headers; exact replay returns the saved response, while changed intent details conflict. Current protocol: `apps/app/spec.md` Section 7. The shared API now carries validated caller-owned references through fetch and IPC; the new-receipt form now uses its save controller, while other stock writes remain uncovered. Expired/conflicting-save messages require checking the original result rather than instructing a fresh save.
- Job-history responses now expose the exact version's stored before evidence through the shared type. Six local driver-contract tests cover saved evidence, legacy gaps, explicit empty state, invalid snapshots and generated query scope/retention. Colored job-history comparison UI remains unfinished; no live TiDB query or concurrency behavior was verified.
- The shared raw-create controller is implemented locally with 45 focused tests. Parent review added field matching and preservation of earlier uncertainty after a rejected retry. Conflict/expiry remains read-only until confirmed, including after a failed lookup. Browser acceptance covers permission-version changes during writes/lookups, SPA unmount, next-save company retargeting and dark recovery controls. Mid-flight company changes are covered by unit tests; the modal blocks them through normal UI. Durable recovery across navigation/restart and safe expired-intent resolution remain unfinished; the controller is memory-only and is not a complete stock-save rollout. The required resolver contract belongs to `apps/app/spec.md` Section 7.
- Preserve recycle-bin policy, transaction consistency and role/stock checks. Measure query plans and total housekeeping per run; no one-request full purge or yearly stock split is selected. Acceptance and first-cleanup rollout: `apps/app/backlog.md`.
- The owner selected bounded loading now. No live retention deletion has occurred.

### S18 — Reduced: authentication and polling cost

- Normal authenticated requests use one joined identity query; presence/session renewal writes are coalesced. The profile and current-device response reuse that join.
- Waiting requests have signed admission tickets, bounded polling and an independent private claim proof. Unknown/expired requests do not perform cleanup on their request path.
- [Device burst protection](apps/app/src/server/lib/device-burst.ts) rejects excessive authenticated traffic before renewal/presence writes, keeps role/version headers and exempts sign-out. The default and its measurement limits belong to `spec.md` Section 7. Ten local tests cover device isolation, expiry, grouped sanitized alerts, failed delivery and rejection without business writes or session mutation. The shield still performs the identity read and cannot reserve shared free-tier capacity.
- Remaining: complete related-data batching, measure legitimate bursts and preserve shell parity. No request/CPU/RU cost improvement is presented as measured production data.

### S19 — Locally addressed: request boundary

- [Bounded JSON](apps/app/src/server/lib/bounded-json.ts) limits actual streamed bytes, including chunked or falsely declared bodies, before parsing or database work.
- Authentication and business requests have separate size ceilings, UTF-8 validation, a depth bound and a deadline. Provider response readers are separately bounded.
- Local tests cover malformed, oversized, chunked, deeply nested and invalid-encoding requests. Runtime CPU limits and deployed behavior remain unmeasured.

### S20 — High reliability gap: cost and recovery assumptions are not measured

- **Unverified:** free-capacity use, long-term stock/transaction growth, bounded change-history volume and successful provider recovery remain unmeasured. Existing SQL-driver tests use scripted responses and do not establish restore success. The owner-selected provider-only recovery policy and published snapshot limits are in [DEPLOY.md](DEPLOY.md) Backups.
- **In-scope recommendation:** measure route CPU/RUs, durable data growth and retained change volume, verify no billing enablement and verify the provider-managed restore procedure. No custom backup pipeline or external storage is in scope; do not add one as an implicit prerequisite or repeatedly reopen the owner's choice.
- Residual risk: provider snapshots are not an independent copy, cannot recover mistakes older than their retained history and do not establish zero loss of recent work. Keep this limitation visible without representing the policy as equivalent to a separately retained export.
- Expected workload in `spec.md` is planning input, not a resource measurement. No claim that one free instance will hold 10–20 years is established.

## Findings: native clients, operations and dependencies

### S21 — High, conditional: Electron IPC trusts the window, not its current URL

- **Confirmed missing check.** [isTrustedSender](apps/app/electron/main.ts) checks webContents/main-frame identity but not the frame's current origin, and accepts a null frame. `isInternalUrl` allows the remote API origin as well as `app://bundle`. `kc:get-token` returns the raw credential through the preload bridge.
- If an allowed remote page is compromised or a redirect/navigation reaches unintended content in that same top frame, it can retain privileged bridge access. No actual malicious navigation or renderer compromise was demonstrated.
- **Recommended:** restrict privileged IPC to the expected packaged document origin and reject missing/untrusted frame URLs; keep remote navigation outside the privileged window; minimize raw-token reads where the main process already owns API transport. Test redirects and child frames without disabling sandboxing.
- Alternative: rely on current window identity. It reduces stray-frame exposure but does not address trust after navigation or script injection.

### S22 — Medium/High: update integrity depends heavily on release hosting access

- **Confirmed design limit.** Android validates a hash supplied by the same published manifest and uses Android package signing. Electron uses the remote generic feed; [desktop config](apps/app/electron-builder.yml) does not establish an independent application-owned update signature. macOS distribution is explicitly unsigned; Windows signing was not established.
- A hash hosted next to an installer detects corruption, but an attacker who can replace both can supply a matching hash. Android's platform signature remains a separate protection; do not equate it with the unsigned desktop paths.
- **Owner-selected direction, conditional on $0:** app-owned signed release metadata and artifact verification with a public key pinned in the trusted client. Separate signing access from storage-upload credentials. Protocol, compatibility, first trusted-client rollout, rollback/key lifecycle and native enforcement still need verification under `apps/app/spec.md` Section 12 and `apps/app/backlog.md`; no implementation or key was created.
- Built-in [Node cryptography](https://nodejs.org/docs/latest-v24.x/api/crypto.html#cryptoverifyalgorithm-data-key-signature) supplies signing/verification primitives without a paid certificate or remote service; it does not prove every current updater enforces this protocol. Preserve Android package signing. App-owned signatures do not remove [desktop platform signing requirements or unsigned-app warnings](https://www.electron.build/v26/docs/features/code-signing/); paid certificates/services remain outside budget. Initial installation trust and a fully compromised signing environment are separate limits.

### S23 — Medium: operational credentials have a large shared blast radius

- [Deploy workflow](.github/workflows/pipeline.yml) uses `TIDB_DATABASE_URL` for migrations and the runtime Worker secret; the same Cloudflare deploy token serves website, app and release publication. Actual grants/account MFA/branch protection were not inspected.
- **Recommended:** separate least-privilege runtime SQL credentials from DDL/migration credentials; restrict deploy/publication token scope where supported, protect owner accounts with strong MFA and recovery, and pin third-party CI actions to reviewed immutable commits. Keep release keys out of pull-request jobs.
- Current positives: workflow defaults to read-only repository content permission, uses `pull_request` rather than `pull_request_target`, freezes the lockfile and gates deployment. Mutable action tags remain a supply-chain hardening opportunity, not proof of compromise.
- Alternative: retain shared credentials for setup simplicity; one credential then retains broader authority than a runtime request needs.

### S24 — Locally implemented: capped private diagnostics

- [Diagnostics](apps/app/src/server/lib/diagnostics.ts) use the separate shared diagnostics/status D1 database, strict field allowlists, hourly aggregation, bounded listing/cleanup and a rolling thirty-day visibility limit.
- Admission permits at most 1,000 persistence actions per UTC day and 10,000 rows. Excess reports and D1 failures are discarded; diagnostics do not join stock transactions.
- Reports retain a build, approved area/category/code, correlation reference and known source filenames with line/column numbers. Raw exception text, private paths, credentials, identifiers, form data and client stacks are excluded.
- Report reads require configured Super Admin authority. Error capture and grouped Telegram notification are connected; full client capture/viewing and outage/recovery notification integration remain outstanding.
- SQLite-backed SQL tests cover aggregation, competing admissions, retention, bounded cleanup, sanitization, failures and role rejection before D1 reads. Actual account-level D1 costs remain unmeasured.

### S25 — High dependency findings; exploitability varies

- A read-only `bun --no-env-file audit --json` returned exit 1 with advisory matches. Full inventory, locked versions, all reported ranges and triage are in [SECURITY-DEPENDENCIES.md](SECURITY-DEPENDENCIES.md).
- Electron has a maintainer-confirmed TLS certificate mitigation affecting the locked runtime. Hono's reported static-middleware advisory does **not** match this app's Workers Static Assets path. Next.js advisory severity cannot be copied directly to Vinext runtime exposure.
- The owner selected targeted supported security updates for the final plan, with route/runtime reachability review and native rebuild/release verification. Include the root `sharp` override and nested copies in that plan; justify any unreachable advisory left unchanged. Exact compatible versions still need selection from official maintainer evidence. The working dependency graph and lockfile have changed, including removal of the unused password hasher and the selected TanStack packages. A fresh advisory audit and native/release verification remain outstanding.

### S26 — Requirement clarification: frontend code cannot be kept secret from its recipient

- **Confirmed design property.** [Static SPA routing](apps/app/wrangler.jsonc) serves the bundle without authentication. [ProtectedRoute](apps/app/src/main/ui/components/protected-route.tsx) redirects users in React; it does not authorize asset downloads. Public installers also contain client code that can be inspected.
- **Recommended:** keep private data, authorization and secrets entirely server-side; treat client code as inspectable. Prevent unauthorized business operations with S01. Avoid public source maps and verify build contents before a release.
- Alternative: gate web assets before delivery. This reduces casual access but needs a real access boundary, can add Worker usage, and cannot stop an authorized recipient extracting code. With Access excluded, it is not a free secrecy guarantee. Minification, ASAR and disabled DevTools are not security boundaries.

### S27 — Medium verification gap: lint does not cover the TypeScript application

- **Confirmed configuration gap.** [App ESLint config](apps/app/eslint.config.mjs) and [website ESLint config](apps/web/eslint.config.mjs) do not configure a TypeScript parser or TS/TSX file coverage. The existing backlog already records this for the app. Passing the current lint script does not establish that the authentication/server TypeScript was linted.
- **Recommended:** after approval, establish compatible TS/TSX lint coverage and verify which files are checked. Keep typechecking, behavioral/security tests and source review; a compiler pass is not an authorization or abuse test.
- Alternative: explicitly retain the gap while toolchain support is resolved and require direct source review/tests. Do not describe a green lint job as broader evidence than it provides. No compiler/parser version change was selected.

### S28 — Optimization requirement: combine related work without creating oversized requests

- The owner requests fewer API calls for related work. This is a valid optimization target, not a reason to combine every operation. Request count and CPU time are separate limits; Free CPU is capped per invocation, and time waiting on network/database requests is not CPU time. [Worker CPU model](https://developers.cloudflare.com/workers/platform/limits/)
- **Confirmed example:** [job-work loading](apps/app/src/server/routes/job-work.ts) already returns stock and sends in one response. [Session middleware](apps/app/src/server/auth/session.ts) runs its database checks for each protected HTTP request. Other routes/client calls should be measured before selecting combinations.
- **Recommended:** bounded screen-specific loading endpoints for data needed together, one auth context per request, explicit role checks per included dataset, deduplicated in-flight reads and selective refetch after saves. Preserve bounded server batches behind automatic scroll loading and account/company/permission cache isolation. Do not make a large endpoint return non-packing data to a packer simply because the UI hides it.
- Alternative: retain small independent endpoints where work is large, optional, differently authorized or independently retryable. Parallel independent reads can help latency but are not a reduction in query count or RU use. SQL inside a TiDB HTTP transaction stays sequential.
- Do not introduce unrestricted arbitrary-operation batching. It complicates per-operation limits, partial failure and authorization and can amplify one anonymous request into many database operations. Do not merge unrelated writes or retry them automatically after an uncertain result; job-work idempotency does not establish retry safety for raw receipts or every other route.
- Save clarification: a server can commit stock successfully and then lose the response on the way back to the device. A timeout therefore does not prove failure or success. This is a network failure scenario to design for, not evidence that it happened in production. The owner requires necessary writes only and a clear, duplicate-safe save experience; the contract is now in `spec.md` Section 7 and implementation/tests in the backlog.
- Acceptance: compare actual invocation counts, CPU, SQL/RUs, payload sizes and latency for the same staff journeys; verify partial failures, maximum-size pages, permission denials and duplicate-save prevention. No savings have been measured yet.

### S29 — Observability requirement: actionable alerts have a shared failure boundary

- The owner wants failure evidence and notifications for later repair. [Current API logging](apps/app/src/server/index.ts) and [Worker observability](apps/app/wrangler.jsonc) already provide some logs, but no incident notification flow is implemented. Logs alone do not notify the owner or guarantee a long-term searchable history.
- The owner selected grouped serious/repeated-failure Telegram alerts and recovery messages for the plan, with sufficient sanitized diagnostic context for agents to investigate. Separate capped D1 storage, public status with scheduled Cloudflare checks and the no-external-monitor boundary are in `spec.md` Section 7; budgets and verification work are tracked in the backlog. This does not authorize automatic code changes or deployment in response to an alert.
- **Recommended:** structured sanitized error codes, request/incident IDs, route and failure stage in logs; send brief owner Telegram alerts for serious failures or repeated failure clusters and a recovery message. Bound retries, rate-limit notifications, deduplicate repeats, and use a circuit breaker so a broken logger/Telegram does not break a stock save or recursively log its own failure. Ordinary validation errors and individual rejected bot requests should not page the owner.
- Current published Workers Free logs include 200,000 written events/day and three-day retention. Cloudflare announces a pricing-model change beginning 1 December 2026; reverify the free allowance before implementation rather than promise indefinite retention. Provider logs alone do not establish the selected diagnostic history. Verify the capped D1 design against account-level allowances, including website inquiry headroom, rather than treating another database as a separate free quota. [Workers Logs](https://developers.cloudflare.com/workers/observability/logs/workers-logs/), [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/).
- Never send raw OTPs, bearer tokens, connection strings or full customer/stock payloads in diagnostic alerts. OTP delivery is an explicitly separate trusted purpose. Keep diagnostic storage out of the TiDB stock database under the selected contract; logging and alert failures must not fail or replay a business save.
- Alternative: logs only, manually checked; less notification work but does not meet the owner's notification goal. An alert for every event is immediate but can be flooded and become a new resource-abuse path. [Telegram send limits](https://core.telegram.org/bots/faq#how-do-i-avoid-hitting-limits)
- The owner chose Cloudflare-hosted alerts and scheduled status checks, accepting no automatic alert when that infrastructure cannot execute. Do not add an external monitor or reopen provider selection without a new owner request. The separate status hostname and selected checker still share provider/account failure risks; neither establishes independent outage detection. Status-page accuracy and stale data are addressed in S34. Alert delivery also depends on Telegram availability.

### S30 — Resilience proposal: three-host automatic failover is not a zero-downtime guarantee

- The owner selected Cloudflare-only hosting for now after considering fallback. Do not add hosts, provision a mirror or implement automatic provider switching. The following evaluation explains the recommendation; it is not active implementation scope.
- **Recommendation:** retain the present Cloudflare baseline, make the website static, reduce unnecessary calls, add bounded diagnostics/alerts and prove recovery first. Defer automatic multi-provider API failover; its complexity is disproportionate before these controls and real workload measurements exist.
- Vercel's free Hobby plan is restricted to personal non-commercial use, so it is not a $0 fallback for this business website/internal app. [Vercel Hobby terms](https://vercel.com/docs/plans/hobby)
- Netlify permits commercial projects on Free, but has its own hard credit allowance; traffic, bandwidth and deploys consume it, and team projects pause when exhausted. It is a possible candidate for later evaluation, not an unlimited standby. [Commercial use](https://www.netlify.com/blog/introducing-netlify-free-plan/), [current credit terms](https://docs.netlify.com/manage/accounts-and-billing/billing/billing-for-credit-based-plans/credit-based-pricing-plans/), [pause behavior](https://docs.netlify.com/manage/accounts-and-billing/billing/resume-paused-projects/)
- **Architecture inference:** free provider hostnames are different origins, not one owner-controlled DNS endpoint. JavaScript can select another API only after it has loaded; a browser opening an unavailable primary site cannot use that site's not-yet-loaded failover code. A redirect/proxy hosted on the failed provider is also unavailable. Installed shells have different possibilities but require adapter changes and testing.
- A second API host needs compatible runtime code, consistent deployment versions, least-privilege secrets, shared auth/revocation semantics, allowed origins and safe native transport. Cookies do not automatically transfer between unrelated provider hostnames. Do not leak session tokens in URLs or relax CORS to make fallback appear to work.
- Automatic write retries can duplicate stock when the first host committed and its response was lost. Every affected write needs database-backed idempotency/reconciliation before failover can retry it. Host switching must not make token/OTP claims replayable or allow stale permission decisions.
- All business API hosts would still use one TiDB instance: its outage or exhausted RU/storage quota affects every host. Keep one business database per the owner's policy; do not propose shards or silent provider substitution.
- Website inquiries remain in D1. The current handler uses Cloudflare bindings; Netlify/Vercel cannot use that binding directly. A remote API or server-only D1 REST path would need separate design and still depend on Cloudflare. Never put D1 management credentials into static pages. [D1 binding API](https://developers.cloudflare.com/d1/worker-api/)
- Alternative for later discussion: one manual static website mirror with contact details. This has a smaller maintenance burden, but does not provide independent inquiry processing, app API availability or automatic recovery for visitors who only know the failed URL. No candidate host has been selected or provisioned.
- A future fallback plan needs tested outage detection, switching/recovery behavior, credential/session continuity, deployment consistency, duplicate-write prevention and a defined recovery objective. No arrangement here establishes that nothing can go down.

## Findings: account control and API architecture

### S31 — Locally implemented: explicit staff identity in approval

- Approval separates the configured Super Admin authorizer from the explicitly selected active Admin/Packer target. Staff cannot approve another session or inherit Super Admin credentials.
- Private request details name the waiting device and requested account. Named requests must match the stored mobile; new public requests still require private account creation/activation.
- Manual codes and QR claims use the same target/device/purpose boundary. Owner device approval additionally requires the waiting owner's recent TOTP proof.
- Local server contracts cover target separation and stale/revoked authority. Shared approval UI and physical camera acceptance are being completed.

### S32 — Locally implemented: scoped Super Admin TOTP

- [Crypto](apps/app/src/server/auth/totp.ts), [credential storage](apps/app/src/server/auth/owner-totp.ts) and [owner flows](apps/app/src/server/auth/owner-login.ts) implement random standard secrets, AES-GCM envelopes bound to the owner, bounded clock drift and atomic replay counters.
- Only verified owner setup/recovery can stage an authenticator; confirmation activates it. Ordinary owner login requires TOTP plus Telegram or an already signed-in owner device. Sensitive changes require recent session proof.
- A key held outside TiDB protects stored seeds. HKDF derives a separate admission-signing key; changing the binding replaces the isolate's cached signing key. Active seeds are never re-displayed.
- Local RFC/Web Crypto and driver integration tests cover encryption, replay, replacement, recovery, lost compare-and-set and transaction rollback. TOTP is not phishing-resistant; live CPU, key handling, delivery and native acceptance remain required. [RFC 6238](https://www.rfc-editor.org/rfc/rfc6238)

### S33 — Architecture clarification: a separate API hostname does not make it private

- **Current source:** [asset routing](apps/app/wrangler.jsonc) sends ordinary frontend assets directly through Static Assets and runs the Worker first for `/api/*` and `/releases/*`. [Worker routing](apps/app/src/server/worker.ts) sends API traffic to Hono. Static frontend delivery does not require a second hostname; deployed invocation metrics remain unverified. Direct static asset requests are free and unlimited. [Asset billing](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/)
- A separate frontend/API deployment is a valid organizational option, but the browser and installed clients still need a reachable API. Its URLs and requests can be inspected in the frontend/client traffic. A blank, fake or 404 root page cannot authorize individual operations or stop scripts from calling real endpoints. Require sessions, target/action permissions and appropriate login proofs on the server. [OWASP REST access control](https://cheatsheetseries.owasp.org/cheatsheets/REST_Security_Cheat_Sheet.html)
- CORS limits browser cross-origin access; it does not authenticate an app or prevent direct HTTP clients from sending requests. Do not trust `Origin`, `Referer`, `X-Platform` or an embedded client secret as proof that a caller is authorized or native. Cookie mutations still need the defined CSRF policy. [Browser CORS behavior](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CORS)
- **Selected direction:** the same-origin business layout in `spec.md` Section 7: direct static frontend delivery and `/api` on one hostname. Cloudflare documents this SPA/API arrangement. API root and unknown API paths should return a small 404 without SQL work; a fake website provides no authorization. Keep business responses uncacheable and permissions independent of URL layout. [Cloudflare SPA/API routing](https://developers.cloudflare.com/workers/static-assets/routing/single-page-application/)
- A separate API hostname can serve independent deployments, but is outside the selected plan. Such a change would need exact web CORS origins, browser cookie/CSRF checks, assessment of preflight requests, a configured web API origin and release/native URL compatibility. [Current CORS](apps/app/src/server/index.ts) allows the Android shell origin; [platform setup](apps/app/src/main/lib/platform.ts) and [API transport](packages/app-core/src/api.ts) use the current origin arrangement. A host split has not been verified or implemented.
- No owned domain is available. Free Worker URLs follow `<worker>.<account>.workers.dev`; custom `app.domain`/`api.domain` names require an owned domain, outside the current $0 domain policy. Separate Workers on this account still share its Free request allowance. [Free hostname format](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/), [account limits](https://developers.cloudflare.com/workers/platform/limits/)
- The selected web-only Turnstile scope leaves native-capable public entry points available without that challenge. Protect staff session/code issuance with Super Admin authority and device-bound proofs; keep anonymous setup cheap and bounded. An attacker imitating a native request still cannot be granted business access, but can consume public Worker requests. Hostname separation does not resolve this residual risk.
- Acceptance: direct static delivery/invocation metrics; API-root/unknown API responses without SQL or SPA fallback; denial of unauthenticated and wrong-role business calls; no privilege from forged platform/origin headers. A future split would additionally need browser login/cookie/preflight/CSRF and Electron/Android API/update compatibility checks.

### S34 — Reliability gap: status history needs measured observations and honest coverage

- The owner selected public unauthenticated status, approximately five-minute Cloudflare checks and coverage of both the business app and `apps/web`. The D1-backed status contract is in `spec.md` Section 7; screenshot-informed branding/layout and the no-extra-buttons requirement are in [website design](apps/web/design.md) Section 8. These are planning selections, not permission to build or deploy.
- **Confirmed source limit.** [Current health route](apps/app/src/server/routes/health.ts) returns `ok`, time and version fields without querying TiDB or exercising stock/auth operations. Neither an HTTP 200 from that route nor an absence of error reports proves the database or the whole business app is healthy. No status workspace or scheduled monitoring is configured in the inspected [app](apps/app/wrangler.jsonc) and [website](apps/web/wrangler.jsonc) Worker configurations.
- **Recommended architecture:** direct static page assets and one bounded public D1-backed summary. Follow the selected display/privacy contract rather than expose raw logs. The free hostname format supports `status.<account-subdomain>.workers.dev`; the actual account subdomain must come from authorized deployment configuration. [Free hostname format](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/).
- The selected five-minute cadence estimates 288 scheduled runs in 24 hours and `288 × probe count` probes before retries, assuming each run occurs; these are arithmetic estimates, not measured usage or provider billing totals. Separate page reachability from API/TiDB and website inquiry/D1 readiness; authenticate database-readiness probes before SQL, fix allowed targets and never send fake stock saves or inquiries. Cloudflare supports scheduled handlers and Free allows up to five Cron Triggers per account; available account headroom remains unverified. [Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/), [limits](https://developers.cloudflare.com/workers/platform/limits/).
- No check, delayed scheduling, failure to write observations or unavailable status data must become unknown, not green. Show coverage and measurement start; define sampled availability, incident boundaries, timezone, duplicate handling and recovery before calculating a percentage. A five-minute check does not establish an exact outage start/end or continuous uptime. Do not invent history before measurement started or count missing intervals as healthy.
- Bound D1 writes, rows/bytes and indexed rollups separately from private raw-error retention. Public reads should return a bounded cached summary without probing TiDB per visitor; pause automatic refresh while hidden and back off on failure. Cache hits can reduce D1 work but a Worker-served summary still incurs a Worker invocation; the public endpoint is another quota-abuse surface. Direct static assets bypass script execution, but cached dynamic data does not acquire that exemption. [Static Asset billing](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/).
- A separate Cloudflare hostname does not reserve request capacity or keep live data available through a shared account/provider outage. If the static shell can load while its data endpoint fails, it must mark current status unknown and label any retained snapshot with its age. Failure of the status system must never block or replay business writes. This is an architectural limitation, not evidence that a deployed outage occurred.

## Approved implementation direction

- Preserve one shared business bundle, existing providers and no email requirement for staff. Do not add Cloudflare Access.
- Prioritize authorization and staff-specific onboarding, then cheap anonymous admission and static public delivery. Keep normal authenticated work generous while guarding stolen/buggy sessions.
- Plan password removal, Super Admin-to-staff approval and TOTP verification; validate free-budget safeguards for the existing R2 distribution and the selected Telegram recovery path before promising production readiness.
- Turnstile scope is now selected in `spec.md` Section 8: web login and website inquiry protection only, with no Electron/Android Turnstile or challenge browser handoff. Native-capable API flows still need scoped Super Admin-approved login proofs, cheap anonymous handling and bounded abuse controls. Scripts can call those public entry points too; neither platform headers nor CORS prove an installed client. Do not describe web-only Turnstile as complete API admission or quota protection. [Server validation](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/)
- The approved implementation scope and verification work are tracked in [backlog.md](apps/app/backlog.md#security-review-approved-implementation). Owner approval covers local implementation, not live operations.

## Checks and remaining evidence

- Completed: source/config/contract inspection; lockfile advisory audit; official provider-limit and relevant maintainer-advisory checks; documentation formatting and local links checked after writing.
- Local app suite: 538 tests passed (429 unit/database contracts and 109 API checks), including device burst protection, raw-create receipts and reconciliation, Android preflight admission, stored job-history evidence and shared operation-reference transport/schema checks. Sixteen account-state checks include device-list preservation during permission reconciliation and rejection after logout or a replacement session. This includes real Hono permission admission and lost-authority transaction checks, request-byte/depth/UTF-8 bounds, cookie mutation origin protection, old-token retirement on explicitly renewed device approval and scripted TiDB driver contracts; it does not establish live TiDB concurrency or complete shell acceptance. Root typecheck and configured lint passed. Migrations are prepared, not applied.
- Focused browser integration: 33 checks passed across 1440px, 390px and 320px layouts after correcting wide Security deep links and the demo's manual-code lookup. These checks exercise actual deep-link selection and the local code lookup, plus controlled staff creation, rejected/uncertain writes and explicit approval targets. They do not establish native camera or provider behavior.
- Super Admin setup: nine additional browser checks passed at those widths for stable device proof after a failed setup request, hiding the authenticator key after uncertain confirmation, setup expiry clearing codes, and an existing Super Admin opening replacement setup. The provider and API responses are isolated fixtures; this does not establish live authenticator enrollment or Telegram delivery.
- Three additional browser checks verify that a stock-save response of 429 preserves the draft and does not replay the write. They exercise the shared renderer with a mocked response, not a real distributed traffic flood. Renderer TypeScript, configured app lint and changed-file formatting passed for this browser integration batch; S27's TypeScript lint coverage gap remains.
- Raw-create form review: 12 targeted browser checks passed after review corrections at 1440px, 390px and 320px, including duplicate-submit suppression, a held uncertain draft, unchanged explicit retry references and dismissal protection. A subsequent combined browser run passed 72 checks, including 18 new context/dark checks alongside recovery, receipt lifecycle and auth/connectivity journeys. These verify permission-version changes during a held POST or receipt GET, SPA unmount, next-save company retargeting, dark status contrast/focus, locked controls and narrow action wrapping. They use local demo writes and isolated responses; they do not establish restart recovery, live locking or native device behavior. Screenshots of pending wide/narrow layouts were inspected. Source design lint reports no failures and two existing shadow warnings in toast/sign-in styles; no unrelated restyling was performed.
- Status workspace: 43 local probe/data/schema tests and 15 browser checks passed. SQLite executes the real Drizzle D1 queries, with duplicate/reordered collectors, rollback, expiry/caps, stale data and public-field sanitization covered. Browser checks cover wide, phone and narrow phone, light/dark, failure refresh, keyboard focus and overflow. Static status build and server/browser/test TypeScript checks passed. Real D1, cron, CPU, binding and account behavior remain unverified; TypeScript ESLint coverage is still open under S27.
- Combined checkpoint: 44 navigation/raw-create browser checks passed at wide and narrow-phone sizes; eight viewport-specific cases were skipped. App renderer, Android renderer, Electron bundles and status builds passed. The website exported 13 page routes with private-file loading blocked and passed four Worker/static-output checks. This verifies individual workspace builds, not a fresh root Turbo build or a native APK; the Android SDK is unavailable locally. Private-file autodiscovery in the normal website build remains a tooling gap in `apps/app/backlog.md`.
- No live account limits/settings, Worker CPU, TiDB RU/query plans, WAF policy, external challenge flow, package update signing or restoration was verified. No production scanning or abuse tests were performed.
- Physical Android camera, install, motion and layout remain owner-verified pending. Full monorepo gates, the complete authentication cutover and deployed verification are outstanding.
