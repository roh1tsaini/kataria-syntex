# Business app backlog

Planned implementation, launch checks and open decisions for `apps/app` and `apps/android`. Confirmed rules live in [spec.md](spec.md), UI values in [design.md](design.md) and operations and database setup in [DEPLOY.md](../../DEPLOY.md).

## Rebuild requirements

Local implementation of confirmed authentication, Orders, Packing, Job work, Match & Analysis and Challans can continue while business rules remain open ([AGENTS.md](../../AGENTS.md) Section 0). Unreviewed inventory is not approval. Do not deploy, release, configure live provider accounts, change live data, or run a physical purge without explicit authorization.

- **Screen scope:** core operations screens are confirmed (`Home`, `Orders`, `Packing`, `Job Work`, `Challans`, `Match & Analysis`, `Color recipes`, `Masters`).
- **Rules still to settle:** statutory challans, reports and printing, and automatic Order completion. For each unsettled screen or edge case, cover users, fields and defaults, stock effects, firm boundaries, edits and cancellations, partial, mixed and repeated entries, concurrent saves, and phone and wide differences.

### Open owner questions

Confirmed answers live in [spec.md](spec.md). Open and deferred choices are grouped by topic below.

**User identifiers and Telegram views** ([People, access and Telegram control](spec.md#people-access-and-telegram-control), [Sign-in, OTP and anti-abuse security](spec.md#sign-in-otp-and-anti-abuse-security))

- **Changed or reassigned user identifiers:** decide what happens when a user's phone number or email changes or is reassigned.
- **Code and log views:** decide exact visibility and delivery-outcome rules for the Telegram `/codes`, `/code` and `/logs` views.

**Companies, stock and workflows** ([Firms and money](spec.md#firms-and-money), [Orders](old-spec.md#orders), [Flexible processing, job work and matching](old-spec.md#flexible-processing-job-work-and-matching))

- **Inter-firm movement rules:** confirm whether stock or records can move between own firms and what history they keep. Visibility across own firms and shared Masters data are settled in [spec.md](spec.md#firms-and-money).
- **Party-owned stock boundary:** the unreviewed inventory says party-owned stock is processed and returned, never sold, and an ownership transfer uses **Change owner**. Confirm that rule and its stock and history effects before treating it as approved behavior.
- **Mismatch and correction resolution:** decide linked-stock effects of challan amendments and cancellations.
- **Stock reservation and Process board:** decide whether soft or hard stock reservation is needed alongside optional linking, plus deferred Process board card identity, linked boards and production columns (Question 83).
- **Order completion (auto-Done trigger):** decide whether an Order marks Done automatically at 100% dispatched, suggests Done at 95% or more dispatched, or stays manual (deferred by Rohit for later decision).
- **Order due alerts:** the unreviewed inventory proposes a daily app badge and Telegram admin alert when an order is due in `n` days. Decide whether to build it and how the lead time is set.
- **Online correctness:** settle rules for atomic concurrent allocation, duplicate-safe saves, committed saves with lost responses, reconnect checks and revoked or stale sessions.

**Operations and continuity (deferred)**

- **Provider outage procedure:** decide the user fallback procedure while Cloudflare or TiDB is unavailable or a free allowance is exhausted (online-only operation stays settled).

## Open decisions

**Brand, textures and print layouts**

- Yarn cone style: Canvas winding selected. Tune fullness, thread density and thread thickness in [yarn-cone-compare.html](../../design-compare/yarn-cone-compare.html).
- **Yarn texture presentation:** review [sol.html](../web/design-compare/sol.html) before any app or website integration; confirm unresolved trade labels against physical samples or supplier specifications before changing stock masters.

**Business rules and fields still to decide**

- **Challans:** decide permitted fields on challan rows without a box; statutory challan fields and copy count (confirm with Rohit's adviser); remaining Custom Challan details such as heading and columns.
- **Challan non-tare deduction note (unreviewed):** confirm its business meaning, document or row scope, effect on weights, and whether and where it prints before adding it. No calculation or display rule is approved.
- **Packing and Challan 3-part tare rework (deferred by Rohit, do not build yet):** Rohit wants to revisit the whole Packing and Challan tare model later before deciding. Current `0.81` Challan tare puts `Base tare` at the top of the Challan as a shared weight, which does **not** match his intended workflow:
  1. **Packing entry:** header holds only Date, Color and Denier; each box row records Cones, that box's own `Base tare` (different per box/carton), and Gross weight.
  2. **Challan header:** **Tare items** multi-select (per cone, multiplied by each row's cones) plus an optional flat **Extra less per row** weight that varies per challan (for example `200 g`, `300 g`, or `1 kg` per row).
  3. **Combined formula per Challan row:** `box Base tare + (cones x picked Tare items) + Extra less per row`; saved detail view shows combined Tare with hover/tap 3-part breakdown, and printed Challan shows only combined `Tare Wt.` and `Total Tare Wt.`.
  - Still open before building: whether Packing updates at the same time as Challan, whether `Tare items` and `Extra less` apply on top of imported packed boxes, whether `Extra less` toggles between `g` and `kg`, whether row final Tare allows direct override without any `Manual` checkbox, and when to migrate Packing, Job Work Receive and Job Work Send (removing legacy `tube*` / `box*` / `manualLess` fields).
- **Orders, board and dashboard:** decide the start-weight hint formula and default source based on expected gain; process-board card fields (deferred with card and board identity); dashboard additions beyond the current process overview once remaining operation screens are built.
- **Reports and stickers:** decide party report remarks meaning and relation to delivery address.
- **Mixed-lot packed boxes (unreviewed):** confirm whether two source lots may share one box number across two rows and how partial boxes affect tare allocations before treating that inventory behavior as approved.
- **Product vocabulary evidence (unreviewed):** existing business material lists textured filament polyester (`300 LICHI`, `300 CATONIC`, `255 NEPS`), spun polyester (`2/40 SPUN`, `40/1 SPUN`, `3/20 SPUN`), and jari (`75`, `100`, `150`, `.80 FLORA`). Confirm which names belong in the quality master; do not treat the inventory examples as required seed records.
- **Scan extraction and images:** decide the on-device extraction tool and any permitted free provider fallback (verify allowance before building); decide retention policy for scanned challan photos.
- **Money features and records outside the app:** zero money, price, rate, GST amount or invoicing appears anywhere in the app ([spec.md](spec.md#firms-and-money)). Real business records outside the app show rates in these places:
  - **Sales and purchase invoices (Tally):** per-kg yarn rate, `per` unit, item/bill discounts, GST slabs (`5%` or `12%` on yarn), credit/debit notes, and party outstanding/broker pending-payment ledgers.
  - **Consumables and materials:** dye and chemical per-kg rates (`₹` per kg per batch).
  - **Adjacent non-yarn records found in folders:** older Rajlaxmi **Servani fabrics** price list (sold by metre `"Metter"` with design codes `D.No-501..711` / `RC-5001`, shed numbers, `GST 5%`, deduction, and party price) and **staff daily-wage attendance & payroll** (`1` / `0.5` / `2` day grid, daily rate, `CASH`, `BANK`, `ADVANCE`, `NET`); decide whether fabric trading and payroll stay permanently outside this yarn app.
- **Long-term storage capacity:** verify the 10 to 20 year storage horizon under the $0 provider baseline ([AGENTS.md](../../AGENTS.md) Section 4.2, [old-spec.md](old-spec.md#11-infra-facts)).

**Block 3 pending discussion**

- **Challan types (Rohit's plan, pending confirmation):** two built-in types (**Job Work Challan** linked with Job work, **Delivery Challan** linked with Orders) plus standalone **Custom Challans** (numbering and printing only, zero effect on other data), with automatic `1, 2, 3...` numbering and customizable prefix and suffix. Open questions: (a) remove the `RT1` Return challan type or keep it; (b) merge Job Work Send into Job Work Challan or keep them separate; (c) allow manual close or cancel with pending weight, or block it.

**Assumptions awaiting owner confirmation**

- Edit, cancellation and restore behavior for packing boxes, job-work sends and challans when linked stock has already moved onward.

**Deferred database cleanup**

- **Pre-change order-history snapshots:** dev database history rows still holding the removed `colorCode`, `colorPartyId` and `colorPartyName` keys need a reset or cleanup before old order history is read again, because order snapshots are strict-parsed with no legacy parser (pre-change party snapshots stay readable; `masterInputSchema` strips unknown keys).

**Desktop WhatsApp sharing** ([WhatsApp sharing](old-spec.md#desktop-whatsapp-sharing))

- **More file types:** only challan PDFs can be shared today; decide whether other documents (reports, spreadsheets, photos) should get the same action.
- **WhatsApp terms risk:** the WhatsApp tab runs the official WhatsApp Web site unmodified, and every attach is started by a user click with no automatic sending. WhatsApp's terms still restrict automated or unofficial access, so WhatsApp could treat the desktop wrapper or the trusted file drop as such and log out or limit the linked account. Rohit must accept this risk or drop the feature.
- **Attach reliability:** attaching depends on WhatsApp Web's page structure, which WhatsApp changes without notice; when it breaks, users use **Show file** and drag the file in by hand until the probes in `apps/app/electron/whatsapp/whatsapp-dom.ts` are updated.

## Planned implementation

**Block 3 implementation pending**

- **Reject boxes:** in-app information only; never printed on challans and excluded from packed totals and Order progress ([spec.md](spec.md#orders-packing-job-work-and-challans)).
- **Job worker over-receipt:** receiving more yarn than sent is allowed with a warning and flagged in Match & Analysis ([spec.md](spec.md#orders-packing-job-work-and-challans)).

**Orders, packing and challans**

- **Orders:** add optional server multi-column sorting beyond newest order date if needed, and build stock reservation once its rules are agreed ([old-spec.md](old-spec.md#orders)).
- **Operation follow-up:** build further reports (`Date-Denier`, `Date-Party-Denier`, `Date-Wise`), packing across multiple sources, differences between packed and source weights, and additional dispatch and return movements after their rules are confirmed.

**UI and shell follow-ups**

- **Home board drag-and-drop (deferred for later discussion):** implement drag and phone or keyboard **Move** so each action opens the relevant prefilled form. Do not write stock or status directly from a Home board move. Keep Orders board status behavior separate ([old-spec.md](old-spec.md#kanban-lists-and-orders)).

**Data access and recovery**

- **Full-history bounded reads:** make retained-history reads bounded across the full history rather than loading unbounded evidence into one response. Preserve 30-day visibility, restore checks and authorization.
- **History JSON indexing:** evaluate and implement indexable history JSON queries with verified query plans and migration acceptance instead of repeated full scans.
- **`operationStock` pagination:** paginate and search the packed-stock chooser server-side while preserving current-record selections, firm scope and stable ordering.
- **Master-data-plane consolidation:** consolidate related master reads behind bounded screen endpoints without combining unrelated scopes or returning data outside the requested screen.

**Tests, tooling and release preparation**

- **Client version floor on release:** when a release is explicitly authorized, raise `minAppVersion` to cover breaking auth and profile, Electron IPC and haptics preference changes ([old-spec.md](old-spec.md#12-updates--versioning)).

### TiDB launch work

- **App sign-in Turnstile (owner action):** create the app-origin Turnstile widget in the Cloudflare dashboard, then set GitHub Actions variable `APP_TURNSTILE_SITE_KEY` and secret `APP_TURNSTILE_SECRET_KEY` ([DEPLOY.md](../../DEPLOY.md) App sign-in Turnstile). Keep this app setup distinct from the website widget.
- **Owner provisioning:** create the TiDB Cloud Starter Free instance and empty development and deployment databases; configure credentials and GitHub secrets privately using [DEPLOY.md](../../DEPLOY.md) Database setup.
- **Live migration and transaction verification:** apply the prepared unapplied migrations (core schema, Orders, packing and challans) to the live database, then verify login, concurrent OTP and QR claims, rate budgets, retry idempotency, locking and stock and history rollback. Resolve any TiDB HTTP driver transaction issues before production ([old-spec.md](old-spec.md#6-database)).
- **Live migration backup check:** take and verify a database backup before running the latest `apps/app/drizzle/` migrations (`20261221133922_drop_legacy_and_update_color_recipes`, `20261221172618_drop_company_terms`, `20261221203156_cleanup_auth_management` and `20261221211652_blue_kronos`) on any live database ([DEPLOY.md](../../DEPLOY.md) Database changes).
- **Sign-in rate limit under load:** the reservation in `apps/app/src/server/lib/rate-limit.ts` takes each budget in one conditional statement, which depends on MySQL assigning the `SET` columns left to right. Confirm it on the live database with the database contract tests (`bun run test:db`, `apps/app/src/server/db/tidb.test.ts`) before the sign-in path is trusted under load.
- **Unified sign-in and shared-IP acceptance:** complete shared browser and native sign-in journeys; verify live locks, revocation, persistent sessions and a 50-user shared-office burst against the current 30 starts per IP per 15 minutes limit.
- **Telegram control:** verify `/setup`, `/users`, `/add_user`, `/edit_user`, `/disable_user`, `/enable_user`, `/reset_user`, `/devices`, `/revoke_device`, `/codes`, `/code`, `/events`, `/logs`, `/status`, `/whoami`, `/help` and `/start`, single-use 5-minute confirmation buttons, event audit, webhook and replay guards, and compromise response against the live bot and database; keep delivery failures independent of code use and stock saves.
- **Shell and device acceptance:** recheck Electron (`APP_URL`) and Android APK (`VITE_API_URL` or `APP_URL`) builds against the configured origin; verify packaged Electron window behavior, app-close and restart persistent sign-in and live revocation across web, Electron and Android.
- **Android keyboard insets on real phones (owner-verified pending):** verify the APK keyboard flow (`adjustResize` with edge-to-edge `setDecorFitsSystemWindows(false)`, `SystemBars` `insetsHandling: "disable"` and `KeyboardInsetsPlugin.kt`) across Android API 24 to 29 (stepped keyboard insets), API 30 to 34 (animated insets) and API 35 to 36 (edge-to-edge), plus the physical phone feel of minimal-lift sheets above the keyboard ([Soft keyboard](design.md#soft-keyboard)).
- **Owner-verified pending (physical devices and print):** verify Android physical layout, permissions setup, camera, device sign-in QR scanning on real phones, in-place updates, motion and signed-APK install; desktop and Android challan printing, Save as PDF and physical A5 layout; physical proofs of the two-up A5 delivery challan, six-up A4 carton stickers on the shop's label stock and the A4 sales challan report.
- **Backup and capacity verification:** verify the provider-managed snapshot and restore procedure in [DEPLOY.md](../../DEPLOY.md) Backups, and measure real database and image growth against [old-spec.md](old-spec.md#11-infra-facts) for the 10–20 year horizon.

## Security and reliability work

Review evidence lives in [SECURITY-REVIEW.md](../../SECURITY-REVIEW.md) ([checks and remaining evidence](../../SECURITY-REVIEW.md#checks-and-remaining-evidence)); dependency inventory lives in [SECURITY-DEPENDENCIES.md](../../SECURITY-DEPENDENCIES.md). Current business behavior follows [spec.md](spec.md). Local implementation is approved; live migrations, purges, deployment and releases require separate authorization.

### Remaining security and reliability gaps

| Area                      | Remaining work                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Safe stock saves          | Add durable pending-save recovery across navigation, reload and restart, and extend operation-reference protection to remaining stock writes.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| History and comparisons   | Finish migration metadata and controlled backfill rollout for retained history. Keep computed purge dates informational while physical purge is disabled; only an authorized `purgeExpiredBin` rollout may delete rows after prerequisites pass.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Diagnostics               | Build client diagnostics capture and Telegram admin private viewing UI; finish grouped Telegram failure and recovery alerts; finalize the D1 binding and deployment scripts; measure live D1 row and index costs and failure isolation.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Device burst safeguard    | Measure normal workloads before finalizing per-device thresholds; verify form preservation, live grouped Telegram alerts and per-isolate behavior.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Signed updates and R2     | Implement the app-owned free signed-update design below in Electron's main process and Android's native update path; verify real R2 account usage and publication headroom at $0 (S16, S22).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Dependencies and capacity | Apply the smallest compatible supported dependency set, including nested toolchain owners and the sharp override; rerun the advisory audit and document any accepted unreachable findings with evidence. Run affected typecheck and lint, verify real auth and stock behavior, and run release gates and native builds for shipped runtime changes. Verify the website static export and deployed `_headers` rather than assuming upstream Next.js behavior. Keep the main review's auth, rate-limit and recovery checks in scope even when an audit has no advisory matches. Measure full-request Worker CPU and subrequests, TiDB request units and query plans, and shared Cloudflare free-tier budgets. Verify app `noindex` does not affect [apps/web/APP.md](../web/APP.md) Section 7. |

### Initial engineering defaults and acceptance limits

Unmeasured engineering targets, not provider guarantees; adjust after live measurement within the $0 free budget. Application caps do not reserve shared Cloudflare account quotas ([D1 accounting](https://developers.cloudflare.com/d1/platform/pricing/), [Worker limits](https://developers.cloudflare.com/workers/platform/limits/#daily-requests)).

| Area                        | Proposed initial setting                                                                                                                                                     | Guard and verification                                                                                                                      |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| List batches and cache      | 50 rows default, at most 100 internally; retain at most 5 cursor batches per infinite query; 60-second freshness, 5-minute inactive garbage collection                       | Internal controls only, no page-size UI. Verify byte bounds, stable cursor order, row recycling, both scroll directions and no focus jumps. |
| Read and write retries      | At most 1 retry for eligible transient reads; none for auth denials, forbidden responses or stock writes                                                                     | Honor backoff, pause hidden or offline loading, deduplicate reconnect and focus reads and never replay an uncertain save.                   |
| Request bodies              | 16 KiB auth, 128 KiB business JSON; bound depth, arrays and field lengths                                                                                                    | Enforce before buffering, including chunked bodies; verify largest valid forms before tightening.                                           |
| Private diagnostics         | Up to 1,000 persistence actions per UTC day; at most 10,000 reports of 4 KiB each (about 39 MiB payload before indexes); 30-day retention ([old-spec.md](old-spec.md#7-api)) | Reserve admission atomically and fail closed on excess; drop or truncate safely without failing or replaying stock saves.                   |
| Diagnostics D1 size         | 100 MiB safety target for the separate D1 database. Published D1 allowances and dated evidence live in [old-spec.md](old-spec.md#11-infra-facts).                            | Measure actual table and index size and row read and write costs; stop nonessential ingestion first to protect inquiries.                   |
| Operational Telegram alerts | Group per incident; at most 1 repeat per 10 minutes; at most 30 per day including retries, reserving 5 for recovery and security                                             | Operational alerts only, separate from login OTP messages; never alert per rejected bot request or block business saves.                    |
| Per-device burst handling   | Generous per-device emergency threshold set only after measuring real journeys                                                                                               | No account-wide daily cap or auto sign-out; cooldowns leave other devices and sign-out usable.                                              |

### Free signed-update design

- **Algorithm:** ECDSA P-256 with SHA-256 using built-in platform cryptography (DER signatures, PKCS#8 private key, pinned SPKI public keys). Verify cross-runtime vectors before rollout ([Node crypto](https://nodejs.org/docs/latest-v24.x/api/crypto.html#cryptosignalgorithm-data-key-callback), [Android Signature](https://developer.android.com/reference/java/security/Signature)).
- **Signed envelope:** sign exact UTF-8 payload bytes (schema and key ID, release version and time, per-target paths, sizes and SHA-256 digests). Reject malformed payloads, arbitrary URLs, wrong targets, unsigned data and tampered bytes.
- **CI separation and rollout:** keep the signing job and key separate from R2 publishing credentials. Publish versioned artifacts and signed metadata before activating the latest envelope; keep legacy feeds compatible for the first trusted-client rollout.
- **Native enforcement:** verify metadata signature and final downloaded artifact digest in Electron's main process and Android's native update path before install or launch, never renderer-only. Verify downloaded macOS DMGs rather than opening unverified external URLs; preserve Android package signing and documented unsigned-desktop limits ([desktop signing](https://www.electron.build/v26/docs/features/code-signing/)).
- **Anti-rollback and rotation:** reject versions older than the installed or highest accepted trusted release. Rotate keys via a release signed by the prior pinned key; never trust a key fetched only from release hosting.
- **Residual limits:** initial installer trust, compromised signing CI, update withholding, public floods against Workers Free quota and Cloudflare-hosted alerts sharing Cloudflare's failure boundary remain explicit limits.

## Website backlog

Open owner decisions and follow-ups for `apps/web`:

- **Stale security heading link:** [APP.md](../web/APP.md) Section 8 links its rollout-gaps note to a `backlog.md` heading anchor that does not resolve; the public website doc stays untouched pending Rohit's OK.
- **Markets and export countries:** omit from the public site until verified by Rohit.
- **Testimonials:** omit from the public site until real customer quotes are confirmed.
- **Shade colour names:** shade names in `apps/web/src/components/shade/shade-name.ts` are colour families derived from screen hex values; confirm names and check yarn rendering against a physical shade card.
- **Unconfirmed product facts:** the qualities, deniers and counts in `packages/shared/src/products.ts` come from the shop's own sheets, but packing, MOQ, count ranges and fabric-use lists stay off the site until Rohit confirms them.
- **Per-product photography:** replace the 3 shared yarn photos in `apps/web/public/images/` with real per-product photos.
- **Turnstile setup:** create the widget and store its two keys ([DEPLOY.md](../../DEPLOY.md) Website inquiry security). The website build reads repository variable `TURNSTILE_SITE_KEY`; while it is empty, the `deploy-web` lane warns and still deploys; the Worker rejects every inquiry until secret `TURNSTILE_SECRET_KEY` exists.
- **Copy facts to confirm:** whether to name the "RAJ" shade card publicly, whether the seven qualities and package dyeing through partner dye houses match actual supply, and whether a lab-dip match before bulk is offered on every job-work dyeing order (wording in `apps/web/src/content/copy.ts`).
- **Social links:** omit Instagram and Facebook links until the accounts are confirmed.
- **Owner-verified pending (website on real phones):** verify scroll-drawn thread performance, lane alignment and touch interaction on physical phones.
