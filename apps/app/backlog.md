# Business app backlog

Planned implementation, launch checks and open decisions for `apps/app` and `apps/android`. Confirmed rules live in [spec.md](spec.md), UI values in [design.md](design.md) and operations and database setup in [DEPLOY.md](../../DEPLOY.md).

## Rebuild requirements

Local implementation of confirmed authentication, Orders, Packing, Job work, Match & Analysis and Challans can continue while business rules remain open ([AGENTS.md](../../AGENTS.md) Section 0). Unreviewed inventory is not approval. Do not deploy, release, configure live provider accounts, change live data, or run a physical purge without explicit authorization.

- **Screen scope:** core operations screens are confirmed (`Home`, `Orders`, `Packing`, `Job Work`, `Challans`, `Match & Analysis`, `Color recipes`, `Masters`). Color recipes is a detached color-name-only screen awaiting future fields from Rohit.
- **Rules still to settle:** statutory challans, reports and printing, and automatic Order completion. For each unsettled screen or edge case, cover users, fields and defaults, stock effects, permissions, edits and cancellations, partial, mixed and repeated entries, concurrent saves, and phone and wide differences.

### Open owner questions

Confirmed answers live in [spec.md](spec.md). Open and deferred choices are grouped by topic below.

**Staff identifiers and code views** ([Staff accounts and work permissions](spec.md#staff-accounts-and-work-permissions), [Authentication - staff OTPs](spec.md#authentication---staff-otps))

- **Changed or reassigned staff identifiers:** decide what happens when a staff member's mobile number, username or email changes or is reassigned.
- **Central code view and diagnostics:** decide exact visibility and delivery-outcome rules for owner-only pending-code and diagnostics views.

**Companies, stock and workflows** ([Business scope](spec.md#business-scope-and-firms), [Orders](spec.md#orders), [Flexible processing, job work and matching](spec.md#flexible-processing-job-work-and-matching))

- **Company boundaries:** decide visibility across own firms, shared data and inter-firm movement rules.
- **Party-owned stock boundary:** the unreviewed inventory says party-owned stock is processed and returned, never sold, and an ownership transfer uses **Change owner**. Confirm that rule and its stock and history effects before treating it as approved behavior.
- **Mismatch and correction resolution:** decide linked-stock effects of challan amendments and cancellations.
- **Stock reservation and Process board:** decide whether soft or hard stock reservation is needed alongside optional linking, plus deferred Process board card identity, linked boards and production columns (Question 83).
- **Order completion (auto-Done trigger):** decide whether an Order marks Done automatically at 100% dispatched, suggests Done at 95% or more dispatched, or stays manual (deferred by Rohit for later decision).
- **Order due alerts:** the unreviewed inventory proposes a daily app badge and Telegram admin alert when an order is due in `n` days. Decide whether to build it and how the lead time is set.
- **Online correctness:** settle rules for atomic concurrent allocation, duplicate-safe saves, committed saves with lost responses, reconnect checks and revoked or stale sessions.

**Deferred email and SMS delivery** ([Deferred email and SMS](spec.md#deferred-email-and-sms))

- **Delivery routing:** decide behavior when email is unconfigured, rejected, delayed or uncertain; distinguish deliberate SMS fallback from automatic quota exhaustion.
- **Email no-domain sender eligibility and failover:** neither Brevo nor Mailjet documents a permanent provider-owned visible `From` address without an owned domain. Verify sender acceptance, live account activation, inbox delivery and provider priority and failover before enabling email. Published allowance numbers live in [spec.md](spec.md) Section 11.
  - Brevo (founded 2012, no-card Free plan): `brevosend.com` rewrite is documented as temporary; new-account activation and long-term availability are unverified. [About](https://www.brevo.com/company/about/), [API sender](https://developers.brevo.com/docs/send-a-transactional-email), [sender rewrite](https://help.brevo.com/hc/en-us/articles/16045394674066-Troubleshooting-Domain-authentication).
  - Mailjet (founded 2010, no-card Free plan): documents individual mailbox verification, not a permanent Mailjet-owned sender; free-email `From` addresses carry delivery risks and excess Free-plan sends queue or hold separately from paid extra-email billing. [About](https://www.mailjet.com/about/company/), [Send API](https://dev.mailjet.com/docs/email-api/send-api-v31/send-basic-email/), [sender setup](https://documentation.mailjet.com/hc/en-us/articles/360042759253-How-to-add-a-sender-address), [subscription scope](https://documentation.mailjet.com/hc/en-us/articles/8625025643803-Mailjet-Subscription-Management).
- **Pingram SMS eligibility and abuse guards:** verify actual account allowance, free-only enforcement without paid fallback, India delivery and sender eligibility before enabling SMS; published pricing uses a shared country-dependent budget with inconsistent allowance wording ([Pingram pricing](https://www.pingram.io/pricing)). Evaluate anonymous-send abuse, concurrent sends, resend suppression, shared-network behavior and uncertain provider responses without adding a permanent device allowlist.

**Operations and continuity (deferred)**

- **Provider outage procedure:** decide staff fallback procedure while Cloudflare or TiDB is unavailable or a free allowance is exhausted (online-only operation stays settled).

## Open decisions

**Brand, textures and print layouts**

- Yarn cone style: Canvas winding selected. Tune fullness, thread density and thread thickness in [yarn-cone-compare.html](../../design-compare/yarn-cone-compare.html).
- **Yarn texture presentation:** review [sol.html](../web/design-compare/sol.html) before any app or website integration; confirm unresolved trade labels against physical samples or supplier specifications before changing stock masters.
- **Filter secondary button:** decide whether the shared Filter trigger stays `outline` or adopts `secondary`. Current shared code and the toolbar rule use `outline`; the pinned row action intentionally uses soft secondary. Keep design and code aligned after the decision.

**Business rules and fields still to decide**

- **Challans:** decide permitted fields on challan rows without a box; custom challan types (heading, series, direction, columns, stock effect, numbering); statutory challan fields and copy count (confirm with Rohit's adviser).
- **Challan non-tare deduction note (unreviewed):** confirm its business meaning, document or row scope, effect on weights, and whether and where it prints before adding it. No calculation or display rule is approved.
- **Orders, board and dashboard:** decide the start-weight hint formula and default source based on expected gain; process-board card fields (deferred with card and board identity); dashboard additions beyond the current process overview once remaining operation screens are built.
- **Reports and stickers:** decide party report remarks meaning and relation to delivery address.
- **Masters and Recycle bin:** decide master deletion behavior (picker visibility and references from saved entries); restoring a binned entry whose batch has moved onward; company label on bin rows.
- **Duplicate master names:** `quality` rejects duplicate names after case and whitespace normalization. Decide duplicate-name and normalization rules for `company`, `party`, `color` and `tare_item`; do not invent matching rules for the other masters.
- **Color recipes:** the screen holds only the color name for now; future fields wait until Rohit specifies them ([spec.md](spec.md#packing-challans-and-color-recipes)). Decide delete and recovery behavior, duplicate-name normalization, and whether records are shared across companies or separately scoped. The detached `color_recipes` table has no delete action and no duplicate-name check.
- **Mixed-lot packed boxes (unreviewed):** confirm whether two source lots may share one box number across two rows and how partial boxes affect tare allocations before treating that inventory behavior as approved.
- **Product vocabulary evidence (unreviewed):** existing business material lists textured filament polyester (`300 LICHI`, `300 CATONIC`, `255 NEPS`), spun polyester (`2/40 SPUN`, `40/1 SPUN`, `3/20 SPUN`), and jari (`75`, `100`, `150`, `.80 FLORA`). Confirm which names belong in the quality master; do not treat the inventory examples as required seed records.
- **Scan extraction and images:** decide the on-device extraction tool and any permitted free provider fallback (verify allowance before building); decide retention policy for scanned challan photos.
- **Money features and where rates exist in practice:** prices and billing stay out of scope unless Rohit asks to add them later ([spec.md](spec.md#business-scope-and-firms)). Real business records show rates in these places if pricing is ever added later:
  - **Sales and purchase invoices (Tally):** per-kg yarn rate, `per` unit, item/bill discounts, GST slabs (`5%` or `12%` on yarn), credit/debit notes, and party outstanding/broker pending-payment ledgers.
  - **Consumables and materials:** dye and chemical per-kg rates (`₹` per kg per batch).
  - **Adjacent non-yarn records found in folders:** older Rajlaxmi **Servani fabrics** price list (sold by metre `"Metter"` with design codes `D.No-501..711` / `RC-5001`, shed numbers, `GST 5%`, deduction, and party price) and **staff daily-wage attendance & payroll** (`1` / `0.5` / `2` day grid, daily rate, `CASH`, `BANK`, `ADVANCE`, `NET`); decide whether fabric trading and payroll stay permanently outside this yarn app.
- **Long-term storage capacity:** verify the 10 to 20 year storage horizon under the $0 provider baseline ([AGENTS.md](../../AGENTS.md) Section 4.2, [spec.md](spec.md) Section 11).

**Assumptions awaiting owner confirmation**

- **Packing Grade:** confirm the proposed optional per-box `Grade` vocabulary `A`, `B`, `C`, `PDI` or blank. Current Packing has no Grade field; do not implement it as approved behavior until Rohit confirms it.
- Edit, cancellation and restore behavior for packing boxes, job-work sends and challans when linked stock has already moved onward.

**Deferred database cleanup**

- **Pre-change order-history snapshots:** dev database history rows still holding the removed `colorCode`, `colorPartyId` and `colorPartyName` keys need a reset or cleanup before old order history is read again, because order snapshots are strict-parsed with no legacy parser (pre-change party snapshots stay readable; `masterInputSchema` strips unknown keys).
- **Legacy owner authenticator storage:** the unified sign-in rollout reuses existing tables and columns and leaves the legacy `owner_authenticators` table and `totp_verified_at` columns physically untouched ([spec.md](spec.md#authentication---staff-otps)). Dropping them is a destructive migration that needs Rohit's explicit authorization and a backup check first.
- **Unused party columns:** `parties.booking_station`, `parties.godown_address` and `parties.distance_km` stay in the schema, but no production code reads or writes them; only test fixtures mention them. Dropping them needs a destructive DROP migration authorized by Rohit plus a backup check first.
- **Legacy company terms:** `companies.terms` is written by no production code and read only as a fallback for old challans whose series has no own terms ([challan-view.ts](../../packages/shared/src/challan-view.ts) sets `firm.terms = seriesTerms || companyTerms`). Schedule the DROP only once old challan terms are no longer needed.

**Desktop WhatsApp sharing** ([WhatsApp sharing](spec.md#desktop-whatsapp-sharing))

- **More file types:** only challan PDFs can be shared today; decide whether other documents (reports, spreadsheets, photos) should get the same action.
- **WhatsApp terms risk:** the WhatsApp tab runs the official WhatsApp Web site unmodified, and every attach is started by a staff click with no automatic sending. WhatsApp's terms still restrict automated or unofficial access, so WhatsApp could treat the desktop wrapper or the trusted file drop as such and log out or limit the linked account. Rohit must accept this risk or drop the feature.
- **Attach reliability:** attaching depends on WhatsApp Web's page structure, which WhatsApp changes without notice; when it breaks, staff use **Show file** and drag the file in by hand until the probes in `apps/app/electron/whatsapp/whatsapp-dom.ts` are updated.

## Planned implementation

**Orders, packing and challans**

- **Orders:** add optional server multi-column sorting beyond newest order date if needed, and build stock reservation once its rules are agreed ([spec.md](spec.md#orders)).
- **Direct net-only Packing:** implement the approved target for direct `Net` entry when gross and tare are unmeasured. Make the schema and migration semantics nullable where needed, keep net totals and history valid, and remove the current gross-weight requirement only with that work. See [spec.md](spec.md#packing-challans-and-color-recipes).
- **Operation follow-up:** build further reports (`Date-Denier`, `Date-Party-Denier`, `Date-Wise`), packing across multiple sources, differences between packed and source weights, and additional dispatch and return movements after their rules are confirmed.

**UI and shell follow-ups**

- **Home board drag-and-drop:** implement drag and phone or keyboard **Move** so each action opens the relevant prefilled form. Do not write stock or status directly from a Home board move. Keep Orders board status behavior separate ([spec.md](spec.md#kanban-lists-and-orders)).
- **Staff work permissions:** establish future action grants alongside each confirmed workflow and verify the reusable-role boundary and Settings staff management in packaged shells.
- **Unused design vocabulary and action audit:** clean up genuinely unused `--elev-*`, `--shadow-*`, `--surface-edge`, `--press-scale*` and `--text-lg` / `--text-xl` tokens; audit `RegisterActions.pinnedCount` usage and documentation separately. Keep intentional flat-surface and no-press-scale rules.
- **Route removal confirmation:** confirm callers and intended API shape before removing the `POST /companies` server route and `GET /packing/stock`; complete removal only after that confirmation.

**Data access and recovery**

- **Full-history bounded reads:** make retained-history reads bounded across the full history rather than loading unbounded evidence into one response. Preserve 30-day visibility, restore checks and authorization.
- **History JSON indexing:** evaluate and implement indexable history JSON queries with verified query plans and migration acceptance instead of repeated full scans.
- **`operationStock` pagination:** paginate and search the packed-stock chooser server-side while preserving current-record selections, company scope, permissions and stable ordering.
- **Master-data-plane consolidation:** consolidate related master reads behind bounded, role-checked screen endpoints without combining unrelated access scopes or returning data a role may not read.

**Tests, tooling and release preparation**

- **Client version floor on release:** when a release is explicitly authorized, raise `minAppVersion` to cover breaking auth and profile, work-role, Electron IPC and haptics preference changes ([spec.md](spec.md) Section 12).

### TiDB launch work

- **App-login Turnstile (release blocker):** create and configure the app-login Turnstile widget; provision `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` privately for the Worker; wire the site key and secret through CI and deployment; verify browser widget hostname/action checks and fail-closed behavior. Keep this app setup distinct from the website widget.
- **Owner provisioning:** create the TiDB Cloud Starter Free instance and empty development and deployment databases; configure credentials and GitHub secrets privately using [DEPLOY.md](../../DEPLOY.md) Database setup.
- **Live migration and transaction verification:** apply the prepared unapplied migrations (core schema, Orders, packing and challans) to the live database, then verify login, concurrent OTP and QR claims, rate budgets, retry idempotency, locking and stock and history rollback. Resolve any TiDB HTTP driver transaction issues before production (`spec.md` Section 6).
- **Sign-in rate limit under load:** the reservation in `apps/app/src/server/lib/rate-limit.ts` takes each budget in one conditional statement, which depends on MySQL assigning the `SET` columns left to right. Confirm it on the live database with the database contract tests (`bun run test:db`, `apps/app/src/server/db/tidb.test.ts`) before the sign-in path is trusted under load.
- **Unified sign-in, roles and shared-IP acceptance:** complete shared browser and native sign-in journeys; verify role changes retire in-flight permissions and cached data; verify live locks, revocation and a 50-staff shared-office burst against the current 30 starts per IP per 15 minutes limit.
- **Telegram administration:** verify slash commands, confirmation buttons, real-actor audit, webhook and replay guards, allowlist removal and compromise response against the live bot and database; keep delivery failures independent of code use and stock saves.
- **Shell and device acceptance:** recheck Electron (`APP_URL`) and Android APK (`VITE_API_URL` or `APP_URL`) builds against the configured origin; verify packaged Electron window behavior, app-close and restart persistent staff sign-in and live revocation across web, Electron and Android.
- **Android keyboard insets on real phones (owner-verified pending):** verify the APK keyboard flow (`adjustResize` with edge-to-edge `setDecorFitsSystemWindows(false)`, `SystemBars` `insetsHandling: "disable"` and `KeyboardInsetsPlugin.kt`) across Android API 24 to 29 (stepped keyboard insets), API 30 to 34 (animated insets) and API 35 to 36 (edge-to-edge), plus the physical phone feel of minimal-lift sheets above the keyboard ([Soft keyboard](design.md#soft-keyboard)).
- **Owner-verified pending (physical devices and print):** verify Android physical layout, permissions setup, camera, device sign-in QR scanning on real phones, in-place updates, motion and signed-APK install; desktop and Android challan printing, Save as PDF and physical A5 layout; physical proofs of the two-up A5 delivery challan, six-up A4 carton stickers on the shop's label stock and the A4 sales challan report.
- **Backup and capacity verification:** verify the provider-managed snapshot and restore procedure in [DEPLOY.md](../../DEPLOY.md) Backups, and measure real database and image growth against [spec.md](spec.md) Section 11 for the 10–20 year horizon.

## Security and reliability work

Review evidence lives in [SECURITY-REVIEW.md](../../SECURITY-REVIEW.md) ([checks and remaining evidence](../../SECURITY-REVIEW.md#checks-and-remaining-evidence)); dependency inventory lives in [SECURITY-DEPENDENCIES.md](../../SECURITY-DEPENDENCIES.md). Current business behavior follows [spec.md](spec.md#confirmed-rebuild-requirements). Local implementation is approved; live migrations, purges, deployment and releases require separate authorization.

### Remaining security and reliability gaps

| Area                      | Remaining work                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Safe stock saves          | Add durable pending-save recovery across navigation, reload and restart, and extend operation-reference protection to remaining stock writes.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| History and comparisons   | Finish migration metadata and controlled backfill rollout for retained history. Keep computed purge dates informational while physical purge is disabled; only an authorized `purgeExpiredBin` rollout may delete rows after prerequisites pass.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Diagnostics               | Build client diagnostics capture and owner-only private viewing UI; finish grouped Telegram failure and recovery alerts; finalize the D1 binding and deployment scripts; measure live D1 row and index costs and failure isolation.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Device burst safeguard    | Measure normal workloads before finalizing per-device thresholds; verify form preservation, live grouped Telegram alerts and per-isolate behavior.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Signed updates and R2     | Implement the app-owned free signed-update design below in Electron's main process and Android's native update path; verify real R2 account usage and publication headroom at $0 (S16, S22).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Dependencies and capacity | Apply the smallest compatible supported dependency set, including nested toolchain owners and the sharp override; rerun the advisory audit and document any accepted unreachable findings with evidence. Run affected typecheck and lint, verify real auth and stock behavior, and run release gates and native builds for shipped runtime changes. Verify the website static export and deployed `_headers` rather than assuming upstream Next.js behavior. Keep the main review's auth, rate-limit and recovery checks in scope even when an audit has no advisory matches. Measure full-request Worker CPU and subrequests, TiDB request units and query plans, and shared Cloudflare free-tier budgets. Verify app `noindex` does not affect [apps/web/APP.md](../web/APP.md) Section 7. |

### Initial engineering defaults and acceptance limits

Unmeasured engineering targets, not provider guarantees; adjust after live measurement within the $0 free budget. Application caps do not reserve shared Cloudflare account quotas ([D1 accounting](https://developers.cloudflare.com/d1/platform/pricing/), [Worker limits](https://developers.cloudflare.com/workers/platform/limits/#daily-requests)).

| Area                        | Proposed initial setting                                                                                                                                                 | Guard and verification                                                                                                                      |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| List batches and cache      | 50 rows default, at most 100 internally; retain at most 5 cursor batches per infinite query; 60-second freshness, 5-minute inactive garbage collection                   | Internal controls only, no page-size UI. Verify byte bounds, stable cursor order, row recycling, both scroll directions and no focus jumps. |
| Read and write retries      | At most 1 retry for eligible transient reads; none for auth or permission denials or stock writes                                                                        | Honor backoff, pause hidden or offline loading, deduplicate reconnect and focus reads and never replay an uncertain save.                   |
| Deferred SMS allowance      | Use actual remaining provider free credit; no fixed app daily or monthly quota                                                                                           | One removable adapter when re-enabled; copy issued delivery OTPs to Telegram independently; no paid fallback.                               |
| Request bodies              | 16 KiB auth, 128 KiB business JSON; bound depth, arrays and field lengths                                                                                                | Enforce before buffering, including chunked bodies; verify largest valid forms before tightening.                                           |
| Private diagnostics         | Up to 1,000 persistence actions per UTC day; at most 10,000 reports of 4 KiB each (about 39 MiB payload before indexes); 30-day retention ([spec.md](spec.md) Section 7) | Reserve admission atomically and fail closed on excess; drop or truncate safely without failing or replaying stock saves.                   |
| Diagnostics D1 size         | 100 MiB safety target for the separate D1 database. Published D1 allowances and dated evidence live in [spec.md](spec.md) Section 11.                                    | Measure actual table and index size and row read and write costs; stop nonessential ingestion first to protect inquiries.                   |
| Operational Telegram alerts | Group per incident; at most 1 repeat per 10 minutes; at most 30 per day including retries, reserving 5 for recovery and security                                         | Operational alerts only, not login OTPs; never alert per rejected bot request or block business saves.                                      |
| Staff burst handling        | Generous per-device emergency threshold set only after measuring real journeys                                                                                           | No account-wide daily cap or auto sign-out; cooldowns leave other devices and sign-out usable.                                              |

### Free signed-update design

- **Algorithm:** ECDSA P-256 with SHA-256 using built-in platform cryptography (DER signatures, PKCS#8 private key, pinned SPKI public keys). Verify cross-runtime vectors before rollout ([Node crypto](https://nodejs.org/docs/latest-v24.x/api/crypto.html#cryptosignalgorithm-data-key-callback), [Android Signature](https://developer.android.com/reference/java/security/Signature)).
- **Signed envelope:** sign exact UTF-8 payload bytes (schema and key ID, release version and time, per-target paths, sizes and SHA-256 digests). Reject malformed payloads, arbitrary URLs, wrong targets, unsigned data and tampered bytes.
- **CI separation and rollout:** keep the signing job and key separate from R2 publishing credentials. Publish versioned artifacts and signed metadata before activating the latest envelope; keep legacy feeds compatible for the first trusted-client rollout.
- **Native enforcement:** verify metadata signature and final downloaded artifact digest in Electron's main process and Android's native update path before install or launch, never renderer-only. Verify downloaded macOS DMGs rather than opening unverified external URLs; preserve Android package signing and documented unsigned-desktop limits ([desktop signing](https://www.electron.build/v26/docs/features/code-signing/)).
- **Anti-rollback and rotation:** reject versions older than the installed or highest accepted trusted release. Rotate keys via a release signed by the prior pinned key; never trust a key fetched only from release hosting.
- **Residual limits:** initial installer trust, compromised signing CI, update withholding, public floods against Workers Free quota and Cloudflare-hosted alerts sharing Cloudflare's failure boundary remain explicit limits.

## Website backlog

Open owner decisions and follow-ups for `apps/web`:

- **Markets and export countries:** omit from the public site until verified by Rohit.
- **Testimonials:** omit from the public site until real customer quotes are confirmed.
- **Shade colour names:** shade names in `apps/web/src/components/shade/shade-name.ts` are colour families derived from screen hex values; confirm names and check yarn rendering against a physical shade card.
- **Unconfirmed product facts:** the qualities, deniers and counts in `packages/shared/src/products.ts` come from the shop's own sheets, but packing, MOQ, count ranges and fabric-use lists stay off the site until Rohit confirms them.
- **Per-product photography:** replace the 3 shared yarn photos in `apps/web/public/images/` with real per-product photos.
- **Turnstile setup:** create the widget and store its two keys ([DEPLOY.md](../../DEPLOY.md) Website inquiry security). The website build reads repository variable `TURNSTILE_SITE_KEY`; while it is empty, the `deploy-web` lane warns and still deploys; the Worker rejects every inquiry until secret `TURNSTILE_SECRET_KEY` exists.
- **Copy facts to confirm:** whether to name the "RAJ" shade card publicly, whether the seven qualities and package dyeing through partner dye houses match actual supply, and whether a lab-dip match before bulk is offered on every job-work dyeing order (wording in `apps/web/src/content/copy.ts`).
- **Social links:** omit Instagram and Facebook links until the accounts are confirmed.
- **Owner-verified pending (website on real phones):** verify scroll-drawn thread performance, lane alignment and touch interaction on physical phones.
