# Business app backlog

Planned implementation, launch checks and open decisions for `apps/app` and `apps/android`. Confirmed rules live in [spec.md](spec.md), UI values in [design.md](design.md) and operations and database setup in [DEPLOY.md](../../DEPLOY.md).

## Rebuild requirements discussion: active

Local implementation of confirmed authentication, intake, job-work, QC and Orders work continues while remaining rules are discussed ([AGENTS.md](../../AGENTS.md) Section 0). No commit, deployment, release or live-data work is authorized.

- **Current topic:** receipts, the usual large-cone-to-PVC-cone process, dyeing and redyeing ([spec.md](spec.md#raw-yarn-pvc-cones-and-dyeing)).
- **Discussion order:** hosting and security; account setup and sign-in; users, devices and access; companies and stock identity; each real operation in order; packing and dispatch; returns, rejects and corrections; masters, search, reports and printing; settings and operations; acceptance and rollout.
- **Screen discovery:** establish the real screen list with the owner instead of inheriting the old navigation. For each agreed screen, cover who uses it, fields and defaults, stock effects, permissions, edits and cancellations, partial, mixed, and repeated entries, concurrent saves, and phone and wide differences.

### Open owner questions

Confirmed answers live in [spec.md](spec.md). Open and deferred choices are grouped by topic below.

**Account setup and owner security** ([Owner access and recovery](spec.md#owner-access-and-recovery), [Staff OTPs](spec.md#authentication---staff-otps))

- **Initial owner setup:** how to bind and enroll the verified primary owner on a fresh database.
- **Owner primary login and conveniences:** confirm whether password plus authenticator-app hashing fits the Workers Free CPU budget, plus any optional owner sign-in conveniences.
- **Owner session and sensitive-action checks:** owner and security-session lifetime and required verification for sensitive actions such as resetting staff access.
- **Owner recovery:** exact enrollment, proofs, revocation and how spare methods and offline recovery codes fit with Telegram backup without needing a staff code visible only after owner login.
- **Changed or reassigned staff identifiers:** what happens when a staff member's mobile number, username or email changes or is reassigned.
- **Central code view and diagnostics:** exact visibility and delivery-outcome rules for owner-only pending-code and diagnostics views.

**Companies, stock and workflows** ([Business scope](spec.md#business-scope-and-firms), [Flexible processing](spec.md#flexible-stock-and-processing), [Orders](spec.md#orders))

- **Company boundaries:** visibility across own firms, shared data and inter-firm stock movement rules.
- **Stock model and exceptions:** finalize stock and lineage identities after covering splits, partial and mixed returns, repeated work, shared processing and worker-to-worker transfer evidence, measurements and in-transit discrepancies.
- **Mismatch and correction resolution:** actions to resolve receipt weight mismatches, issued-challan cancellations and linked-stock effects of amendments.
- **Orders and Process board:** stock reservation, linking orders to job-work sends and arrivals, and sales and dispatch rules. Combined stock and order card identity, linked boards and production columns are deferred (Question 83).
- **Online correctness:** rules for atomic concurrent allocation, duplicate-safe saves, committed saves with lost responses, reconnect checks and revoked or stale sessions.

**Worker reconciliation statements** ([Worker return balances](spec.md#worker-return-balances))

- **Reading by a stock-only role:** decide whether a staff member whose role allows only viewing stock should read monthly worker reconciliation statements. The server allows the read and refuses the write today: `GET /api/job-work/reconciliation` accepts `stock.view` through the default read permission, while `PUT /api/job-work/reconciliation/statement` accepts only `job_work.manage` or `job_work.settle`. The behavior stays as it is until the owner answers.

**Shared documents** ([Shared documents](spec.md#shared-documents))

- Sharing documents other than job-work sends and operation challans, including Excel exports.
- Implementation gap: job sends cannot be cancelled yet, so for job sends only a deleted send's link shows "not available". Add the cancelled check when job-send cancellation ships.

**Deferred email and SMS delivery** ([Deferred email and SMS](spec.md#deferred-email-and-sms))

- **Delivery routing:** behavior when email is unconfigured, rejected, delayed or uncertain; distinguish deliberate SMS fallback from automatic quota exhaustion.
- **Email no-domain sender eligibility and failover:** neither Brevo nor Mailjet documents a permanent provider-owned visible `From` address without an owned domain. Verify sender acceptance, live account activation, inbox delivery and provider priority and failover before enabling email.
  - Brevo (founded 2012, no-card Free plan, 300 emails per day): `brevosend.com` rewrite is documented as temporary; new-account activation and long-term availability are unverified. [About](https://www.brevo.com/company/about/), [plans](https://help.brevo.com/hc/en-us/articles/208589409-About-Brevo-s-pricing-plans), [API sender](https://developers.brevo.com/docs/send-a-transactional-email), [sender rewrite](https://help.brevo.com/hc/en-us/articles/16045394674066-Troubleshooting-Domain-authentication).
  - Mailjet (founded 2010, no-card Free plan, 6,000 per month and 200 per day): documents individual mailbox verification, not a permanent Mailjet-owned sender; free-email `From` addresses carry delivery risks and excess Free-plan sends queue or hold separately from paid extra-email billing. [About](https://www.mailjet.com/about/company/), [pricing](https://www.mailjet.com/pricing/), [Send API](https://dev.mailjet.com/docs/email-api/send-api-v31/send-basic-email/), [sender setup](https://documentation.mailjet.com/hc/en-us/articles/360042759253-How-to-add-a-sender-address), [Free limits](https://documentation.mailjet.com/hc/en-us/articles/19154256993051-Understanding-Mailjet-Free-Plan-Limits), [subscription scope](https://documentation.mailjet.com/hc/en-us/articles/8625025643803-Mailjet-Subscription-Management).
- **Pingram SMS eligibility and abuse guards:** verify actual account allowance, free-only enforcement without paid fallback, India delivery and sender eligibility before enabling SMS; published pricing uses a shared country-dependent budget with inconsistent allowance wording ([Pingram pricing](https://www.pingram.io/pricing)). Evaluate anonymous-send abuse, concurrent sends, resend suppression, shared-network behavior and uncertain provider responses without adding a permanent device allowlist.

**Operations and continuity (deferred)**

- **Provider outage procedure:** staff fallback procedure while Cloudflare or TiDB is unavailable or a free allowance is exhausted (online-only operation stays settled).

### Stock workflow discovery coverage

Discussion checklist only, not an approved stock model. Revisit each open item against a real example before implementing.

| Area                                 | Established facts                                                                                                                                                                                                                                                                       | Still to discover                                                                                                                                                                                                       |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Intake and identity                  | Own and customer yarn, linked references (`DO`, godown challan, supplier invoice), `bags × each-bag weight`, `Cones`/`Boxes`, `Credit note with stock`, explicit `Opening stock`, quality-grouped stock comparison, unweighed arrival, reasoned correction retaining downstream history | Ownership and custody fields, direct-delivery bookkeeping, partial, excess, short, and wrong receipts, checked versus stated weight, bulk shortage/surplus settlement, mismatch resolution                              |
| PVC winding                          | Physical context only: smaller PVC cones (example 1,000–1,500 g); no raw-to-soft app entry or duplicate stock                                                                                                                                                                           | Tare master and default details, part-used cones, remnants and waste, and interruptions where an actual stock movement needs recording                                                                                  |
| Dyeing                               | Can happen inside or outside; follows PVC preparation in the usual example                                                                                                                                                                                                              | Work requested versus actually performed, shade identity, run and lot boundaries, acceptance and rejection, quantity changes and progress detail                                                                        |
| Redyeing                             | Redyeing happens; keeps earlier actual shade, optional reason note, rewind onto PVC only when needed, Good and Still failed returns                                                                                                                                                     | Full and partial redye sends, repeated-pass workflows, before and after finishing or packing, links between process passes and separating new work from entry corrections                                               |
| Outside work                         | Worker may do all or part; partial balance subtracts actual received kg; full closure records gain and loss and zero pending; direct A-to-B transit tracked                                                                                                                             | Transfer evidence and measurements and in-transit discrepancies, damaged-stock resolution, manager recovery-case allocation, challan cancellation, linked-stock effects of amendments and remaining document references |
| Stock integrity and wider exceptions | Source lots may stay separate or mix with links retained; different owners' yarn and quantities stay separate; no guessed weights                                                                                                                                                       | Exact stock and lineage identities, ownership changes, duplicate entries, concurrent allocation and uncertain saves                                                                                                     |

## Open decisions

**Brand, textures and print layouts**

- Yarn cone style: Canvas winding selected. Tune fullness, thread density and thread thickness in [yarn-cone-compare.html](../../design-compare/yarn-cone-compare.html)
- **Yarn texture presentation:** review [sol.html](../web/design-compare/sol.html) before any app or website integration; confirm unresolved trade labels against physical samples or supplier specifications before changing stock masters.

**Business rules and fields still to decide**

- **Raw material:** whether to warn or stay silent on a repeated supplier plus lot number.
- **Job work and challans:** initial color selection on the Send-to-worker form; permitted fields on challan rows without a box; custom challan types (heading, series, direction, columns, stock effect, numbering); statutory challan fields and copy count (confirm with the owner's adviser).
- **Orders, board and dashboard:** start-weight hint formula and default source based on expected gain; process-board card fields (deferred with card and board identity); dashboard additions beyond the current process overview once remaining operation screens are built.
- **Reports and stickers:** party report remarks meaning and relation to delivery location.
- **Masters and Recycle bin:** master deletion behavior (picker visibility and references from saved entries); restoring a binned entry whose batch has moved onward; company label on bin rows.
- **Scan extraction and images:** on-device extraction tool and any permitted free provider fallback (verify allowance before building); retention policy for scanned challan photos and color-book sample images.
- **Money features and where rates exist in practice:** prices and billing stay out of scope unless the owner asks to add them later ([spec.md](spec.md#business-scope-and-firms)). Real business records show rates in these places if pricing is ever added later:
  - **Dyer monthly job-work bills:** per-kg dyeing rate by denier/quality (`DENIER | NET WEIGHT | RATE | AMOUNT`, for example `37` or `44` per kg), separate `OIL` kg rate, separate `GAIN YARN` kg rate for excess return, round-off, and part payments.
  - **Sales and purchase invoices (Tally):** per-kg yarn rate, `per` unit, item/bill discounts, GST slabs (`5%` or `12%` on yarn; `5%` `CGST 2.5% + SGST 2.5%` or `IGST 5%` on job work), credit/debit notes, and party outstanding/broker pending-payment ledgers.
  - **Consumables and materials:** dye and chemical per-kg rates (`₹` per kg per batch) and PVC-tube per-piece supplier prices.
  - **Adjacent non-yarn records found in folders:** older Rajlaxmi **Servani fabrics** price list (sold by metre `"Metter"` with design codes `D.No-501..711` / `RC-5001`, shed numbers, `GST 5%`, deduction, and party price) and **staff daily-wage attendance & payroll** (`1` / `0.5` / `2` day grid, daily rate, `CASH`, `BANK`, `ADVANCE`, `NET`); decide whether fabric trading and payroll stay permanently outside this yarn app.
- **Long-term storage capacity:** 10 to 20 year storage horizon remains unverified under the $0 provider baseline ([AGENTS.md](../../AGENTS.md) Section 4.2, [spec.md](spec.md) Section 11).

**Weight scanning** ([Weight scanning](spec.md#weight-scanning))

- **Other scale types:** only seven-segment LED displays in kg are in scope; decide whether LCD (dark digits on grey), dot-matrix, gram or pound displays and counting scales need support.
- **Lock feel:** the lock rule is an engineering default; adjust it after staff try it on the factory scales.
- **Vibration on lock:** would need the official `@capacitor/haptics` plugin added to the Android shell; decide whether it is wanted.

**Desktop WhatsApp sharing** ([WhatsApp sharing](spec.md#desktop-whatsapp-sharing))

- **More file types:** only challan PDFs can be shared today; decide whether other documents (reports, spreadsheets, photos) should get the same action.
- **WhatsApp terms risk:** the WhatsApp tab runs the official WhatsApp Web site unmodified, and every attach is started by a staff click with no automatic sending. WhatsApp's terms still restrict automated or unofficial access, so WhatsApp could treat the desktop wrapper or the trusted file drop as such and log out or limit the linked account. Owner to accept this risk or drop the feature.
- **Attach reliability:** attaching depends on WhatsApp Web's page structure, which WhatsApp changes without notice; when it breaks, staff use **Show file** and drag the file in by hand until the probes in `apps/app/electron/whatsapp/whatsapp-dom.ts` are updated.

**Assumptions awaiting owner confirmation**

- Binning or restoring a raw receipt affects only its unallocated balance, leaving linked worker and return stock intact (confirm alongside downstream restore behavior above).

## Planned implementation

**Stock, job work, QC and Orders**

- **Worker-return recovery and review** ([spec.md](spec.md#worker-return-balances)): add explicit manager allocation of captured recovered portions to missing-material cases and settlements (open-first default with identifiable-portion override, 109A and 111A) and explicit linked-case measurement review when a recovered arrival weight is corrected (110A).
- **Job-work send and QC and redye gaps:** replace the remaining mandatory Raw or Soft send choice (`job-send-form.tsx`) with confirmed optional winding and count handling. Build onward movement from returned stock with independent matching, QC and quantity holds, count-only QC splits and repeated redyeing. Extend retained source and owner links to other physical mixes and direct worker-to-worker transfers once transfer evidence rules are agreed.
- **Job-work saved-entry corrections:** issued sends and receipts are currently read-only; implement amendments and cancellations after linked-stock and cancellation rules are agreed ([spec.md](spec.md#worker-return-balances)).
- **Orders:** add optional server multi-column sorting beyond newest order date if needed. Build stock reservation, job-work linking and sales and dispatch after their rules are agreed ([spec.md](spec.md#orders)).
- **Operation follow-up:** in-house processing, further reports (`Date-Denier`, `Date-Party-Denier`, `Date-Wise`, inward and shortage summaries), packing across multiple sources, differences between packed and source weights, and additional dispatch and return movements.
- **PVC tube yearly opening balances:** retain each financial year's opening and calculate that year's balance with its own movements. The ledger currently stores one editable opening per tube item and includes movements from every year. See [Raw yarn, PVC cones and dyeing](spec.md#raw-yarn-pvc-cones-and-dyeing).
- **Color-book sample photos and scan extraction:** implement after the photo-retention and extraction-provider decisions in [Open decisions](#open-decisions) are settled.
- **Dye names:** shop spellings that the matching rules cannot place (`RED2BX`, `RED 02 B SUPRA`, `RED C2B`, `BLUE GNX`, `BLUE LX`, `GREEN M`) still need a staff-editable alias list, and the built-in Colourtex price list (August 2022) needs a way to refresh when a newer list arrives ([spec.md](spec.md#dye-suggestions-for-recipes)). The Color book form in Masters still has its own recipe editor beside the Color recipes page; merge them into one.

**Register loading, UI and shell polish**

- **Shared UI and work pages:** finish shared UI polish and work-page migration and verification under [design.md](design.md) and [spec.md](spec.md#page-workflows-and-small-popups).
- **List menu highlight in forced colors:** in forced colors (Windows High Contrast) a highlighted row in a list menu shows no fill, for option rows and add rows alike. Give the highlighted row a visible mark there without changing the color of a badge or icon inside it.
- **Staff work permissions:** establish future action grants alongside each confirmed workflow and verify the reusable-role boundary and Settings staff management in packaged shells.

**Register and query performance**

- **Job sends register query plan:** the register searches and sorts inside the JSON `data` column: `listJobSendsRegister` in `apps/app/src/server/modules/job-work.ts` runs `json_extract` over worker name, lot number, owner, denier, row color names, delivery parties, brokers and remarks, and sorts by the same expressions. Check the query plan on the live database and decide whether an index is needed.

**Tests, tooling and release preparation**

- **Client version floor on release:** when a release is explicitly authorized, raise `minAppVersion` to cover breaking auth and profile, work-role, Electron IPC and arrival recovery-flag changes ([spec.md](spec.md) Section 12).

### TiDB launch work

- **Owner provisioning:** create the TiDB Cloud Starter Free instance and empty development and deployment databases; configure credentials and GitHub secrets privately using [DEPLOY.md](../../DEPLOY.md) Database setup.
- **Live migration and transaction verification:** apply the prepared unapplied migrations (core schema, job work, stock checks, worker arrivals, responsibility, color program & worker quality ledger, Orders) to the live database, then verify login, concurrent OTP and QR claims, rate budgets, concurrent sends and receipts, retry idempotency, partial returns, locking and stock and history rollback. Resolve any TiDB HTTP driver transaction issues before production (`spec.md` Section 6).
- **Sign-in rate limit under load:** the reservation in `apps/app/src/server/lib/rate-limit.ts` takes each budget in one conditional statement, which depends on MySQL assigning the `SET` columns left to right. Confirm it on the live database with the database contract tests (`bun run test:db`, `apps/app/src/server/db/tidb.test.ts`) before the sign-in path is trusted under load.
- **Shell and device acceptance:** recheck Electron (`APP_URL`) and Android APK (`VITE_API_URL` or `APP_URL`) builds against the configured origin; verify packaged Electron window behavior, app-close and restart persistent staff sign-in and live revocation across web, Electron and Android.
- **Android keyboard insets on real phones (owner-verified pending):** verify the APK keyboard flow (`adjustResize` with edge-to-edge `setDecorFitsSystemWindows(false)`, `SystemBars` `insetsHandling: "disable"` and `KeyboardInsetsPlugin.kt`) across Android API 24 to 29 (stepped keyboard insets), API 30 to 34 (animated insets) and API 35 to 36 (edge-to-edge), plus the physical phone feel of minimal-lift sheets and the in-card **Scan weight** strip ([Soft keyboard](design.md#soft-keyboard)).
- **Weight scan on real scales:** check reading accuracy, lock speed and glare advice with the factory's green and red LED scales on Android phones and any office webcam, in normal and bright light; record misreads before changing the lock rule.
- **Owner-verified pending (physical devices and print):** Android physical layout, camera, motion and signed-APK install; desktop and Android challan printing, Save as PDF and physical A5 layout; physical proofs of the two-up A5 delivery challan, six-up A4 carton stickers on the shop's label stock and the A4 sales challan report.
- **Backup and capacity verification:** verify the provider-managed snapshot and restore procedure in [DEPLOY.md](../../DEPLOY.md) Backups, and measure real database and image growth against [spec.md](spec.md) Section 11 for the 10–20 year horizon.

## Security review: approved implementation

Review evidence: [SECURITY-REVIEW.md](../../SECURITY-REVIEW.md) ([checks and remaining evidence](../../SECURITY-REVIEW.md#checks-and-remaining-evidence)); dependency inventory: [SECURITY-DEPENDENCIES.md](../../SECURITY-DEPENDENCIES.md). Confirmed rebuild rules in [spec.md](spec.md#confirmed-rebuild-requirements) supersede retired pre-rebuild auth, role and SMS inventory (Admin and Packer roles, public registration switch, staff device approval, session idle expiry and active staff SMS). Local implementation is approved; live migrations, purges, deployment and releases are not.

### Remaining security and reliability gaps

| Area                      | Remaining work                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Authentication and roles  | Finish owner setup, recovery, and TOTP verification once owner primary login is settled; complete shared browser and native journeys, old-client cutover, in-flight permission and cache retirement, live lock and revocation checks and a 50-staff shared-office burst test (current 30 starts per 15 minutes per IP limit is untested for 50 simultaneous first sign-ins).         |
| Telegram administration   | Verify implemented slash commands, confirmation buttons, real-actor audit, webhook and replay guards, allowlist removal and compromise response against the live bot and database; keep delivery failures independent of code use and stock saves.                                                                                                                                   |
| Safe stock saves          | Wire the client create controller to locked expired-intent resolution (`not_saved` contract in `spec.md` Section 7), add durable pending-save recovery across navigation, reload and restart (controller is currently memory-only), and extend operation-reference protection to remaining stock writes.                                                                             |
| History and comparisons   | Finish migration metadata and controlled backfill rollout for retained history. Keep physical purge disabled until rollout prerequisites pass.                                                                                                                                                                                                                                       |
| Diagnostics and status    | Build client diagnostics capture and owner-only private viewing UI; wire grouped Telegram outage and recovery alerts into `apps/status`; finalize shared D1 bindings and deployment scripts; verify live Cron, D1 row and index costs, failure isolation and public summary caching.                                                                                                 |
| Device burst safeguard    | Measure normal workloads before finalizing per-device thresholds; verify form preservation, live grouped Telegram alerts and per-isolate behavior.                                                                                                                                                                                                                                   |
| Signed updates and R2     | Implement the app-owned free signed-update design below in Electron's main process and Android's native update path; verify real R2 account usage and publication headroom at $0 (S16, S22).                                                                                                                                                                                         |
| Dependencies and capacity | Apply targeted compatible security dependency updates and triage reachability (S25); measure full-request Worker CPU and subrequests (including middleware and maintenance), TiDB request units and query plans and shared Cloudflare free-tier budgets; reconcile S01–S34 with evidence; verify app and share `noindex` does not affect [apps/web/APP.md](../web/APP.md) Section 7. |

### Initial engineering defaults and acceptance limits

Unmeasured engineering targets (not provider guarantees); adjust after live measurement within the $0 free budget. Application caps do not reserve shared Cloudflare account quotas ([D1 accounting](https://developers.cloudflare.com/d1/platform/pricing/), [Worker limits](https://developers.cloudflare.com/workers/platform/limits/#daily-requests)).

| Area                           | Proposed initial setting                                                                                                                                                              | Guard and verification                                                                                                                                                                        |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| List batches and cache         | 50 rows default, at most 100 internally; retain at most 5 cursor batches per infinite query; 60-second freshness, 5-minute inactive garbage collection                                | Internal controls only (no page-size UI). Verify byte bounds, stable cursor order, row recycling, both scroll directions and no focus jumps.                                                  |
| Read and write retries         | At most 1 retry for eligible transient reads; none for auth or permission denials or stock writes                                                                                     | Honor backoff, pause hidden or offline loading, deduplicate reconnect and focus reads and never replay an uncertain save.                                                                     |
| Deferred SMS allowance         | Use actual remaining provider free credit; no fixed app daily or monthly quota                                                                                                        | One removable adapter when re-enabled; copy issued delivery OTPs to Telegram independently; no paid fallback.                                                                                 |
| Request bodies                 | 16 KiB auth, 128 KiB business JSON; bound depth, arrays and field lengths                                                                                                             | Enforce before buffering, including chunked bodies; verify largest valid forms before tightening.                                                                                             |
| Private diagnostics            | Up to 1,000 persistence actions per UTC day; at most 10,000 reports of 4 KiB each (about 39 MiB payload before indexes); 30-day retention (`spec.md` Section 7)                       | Reserve admission atomically and fail closed on excess; drop or truncate safely without failing or replaying stock saves.                                                                     |
| Status observations            | 1 combined observation per 5-minute slot for 4 components (app frontend, API and TiDB, website frontend, inquiry and D1); retain 624 slots (2,496 rows) with bounded cleanup          | Duplicate-safe UTC slots, fixed authorized read-only probes and timeouts; missing data stays unknown.                                                                                         |
| Public status history          | 90-day daily aggregates (at most 400 rows); incidents up to 90 days (at most 500 rows of 2 KiB)                                                                                       | Separate from private diagnostics and stock history; sanitized fields only.                                                                                                                   |
| Public status summary          | At most 64 KiB, up to 100 recent incidents; 60-second cache; refresh only while visible                                                                                               | Materialized bounded summary (no per-visitor TiDB scans); summary requests still invoke the Worker.                                                                                           |
| Diagnostics and status D1 size | 100 MiB safety target for the separate D1 database (D1 Free: 500 MB per database, 5 million reads per day, 100,000 writes per day shared with website inquiries, checked 29 Oct 2026) | Measure actual table and index size and row read and write costs; stop nonessential ingestion first to protect inquiries. [D1 limits](https://developers.cloudflare.com/d1/platform/limits/). |
| Operational Telegram alerts    | Group per incident; at most 1 repeat per 10 minutes; at most 30 per day including retries, reserving 5 for recovery and security                                                      | Operational alerts only (not login OTPs); never alert per rejected bot request or block stock saves.                                                                                          |
| Staff burst handling           | Generous per-device emergency threshold set only after measuring real journeys                                                                                                        | No account-wide daily cap or auto sign-out; cooldowns leave other devices and sign-out usable.                                                                                                |

### Free signed-update design

- **Algorithm:** ECDSA P-256 with SHA-256 using built-in platform cryptography (DER signatures, PKCS#8 private key, pinned SPKI public keys). Verify cross-runtime vectors before rollout ([Node crypto](https://nodejs.org/docs/latest-v24.x/api/crypto.html#cryptosignalgorithm-data-key-callback), [Android Signature](https://developer.android.com/reference/java/security/Signature)).
- **Signed envelope:** sign exact UTF-8 payload bytes (schema and key ID, release version and time, per-target paths, sizes and SHA-256 digests). Reject malformed payloads, arbitrary URLs, wrong targets, unsigned data and tampered bytes.
- **CI separation and rollout:** keep the signing job and key separate from R2 publishing credentials. Publish versioned artifacts and signed metadata before activating the latest envelope; keep legacy feeds compatible for the first trusted-client rollout.
- **Native enforcement:** verify metadata signature and final downloaded artifact digest in Electron's main process and Android's native update path before install or launch (never renderer-only). Verify downloaded macOS DMGs rather than opening unverified external URLs; preserve Android package signing and documented unsigned-desktop limits ([desktop signing](https://www.electron.build/v26/docs/features/code-signing/)).
- **Anti-rollback and rotation:** reject versions older than the installed or highest accepted trusted release. Rotate keys via a release signed by the prior pinned key; never trust a key fetched only from release hosting.
- **Residual limits:** initial installer trust, compromised signing CI, update withholding, public floods against Workers Free quota and Cloudflare-hosted status and alerts sharing Cloudflare's failure boundary remain explicit limits.

## Website redesign backlog

Open owner decisions and follow-ups for `apps/web`:

- **Markets and export countries:** omitted from the public site until verified by the owner.
- **Testimonials:** omitted from the public site until real customer quotes are confirmed.
- **Shade colour names:** shade names in `apps/web/src/components/shade/shade-name.ts` are colour families derived from screen hex values; confirm names and check yarn rendering against a physical shade card.
- **Unconfirmed product facts:** the qualities, deniers and counts in `packages/shared/src/products.ts` come from the shop's own sheets, but packing, MOQ, count ranges and fabric-use lists stay off the site until the owner confirms them.
- **Per-product photography:** replace the 3 shared yarn photos in `apps/web/public/images/` with real per-product photos.
- **Turnstile setup:** create the widget and store its two keys ([DEPLOY.md](../../DEPLOY.md) Website inquiry security). The website build reads repository variable `TURNSTILE_SITE_KEY`; while it is empty, the `deploy-web` lane warns and still deploys; the Worker rejects every inquiry until secret `TURNSTILE_SECRET_KEY` exists.
- **Copy facts to confirm:** whether to name the "RAJ" shade card publicly, whether the seven qualities and package dyeing through partner dye houses match actual supply, and whether a lab-dip match before bulk is offered on every job-work dyeing order (wording in `apps/web/src/content/copy.ts`).
- **Social links:** Instagram and Facebook links are omitted until the accounts are confirmed.
- **Owner-verified pending (website on real phones):** verify scroll-drawn thread performance, lane alignment and touch interaction on physical phones.
- **Status page branding:** align `apps/status` branding and typography with the active `ink-blue` website identity ([Website design](../web/design.md) Section 8).
