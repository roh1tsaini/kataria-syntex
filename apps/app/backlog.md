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

**Shared documents** ([Shared documents](spec.md#shared-documents))

- Sharing documents other than job-work challans, including Excel exports.
- Implementation gap: job sends cannot be cancelled yet, so only a deleted challan's link shows "not available". Add the cancelled check when challan cancellation ships.

**Deferred email and SMS delivery** ([Deferred email and SMS](spec.md#deferred-email-and-sms))

- **Delivery routing:** behavior when email is unconfigured, rejected, delayed or uncertain; distinguish deliberate SMS fallback from automatic quota exhaustion.
- **Email no-domain sender eligibility and failover:** neither Brevo nor Mailjet documents a permanent provider-owned visible `From` address without an owned domain. Verify sender acceptance, live account activation, inbox delivery and provider priority and failover before enabling email.
  - Brevo (founded 2012, no-card Free plan, 300 emails per day): `brevosend.com` rewrite is documented as temporary; new-account activation and long-term availability are unverified. [About](https://www.brevo.com/company/about/), [plans](https://help.brevo.com/hc/en-us/articles/208589409-About-Brevo-s-pricing-plans), [API sender](https://developers.brevo.com/docs/send-a-transactional-email), [sender rewrite](https://help.brevo.com/hc/en-us/articles/16045394674066-Troubleshooting-Domain-authentication).
  - Mailjet (founded 2010, no-card Free plan, 6,000 per month and 200 per day): documents individual mailbox verification, not a permanent Mailjet-owned sender; free-email `From` addresses carry delivery risks and excess Free-plan sends queue or hold separately from paid extra-email billing. [About](https://www.mailjet.com/about/company/), [pricing](https://www.mailjet.com/pricing/), [Send API](https://dev.mailjet.com/docs/email-api/send-api-v31/send-basic-email/), [sender setup](https://documentation.mailjet.com/hc/en-us/articles/360042759253-How-to-add-a-sender-address), [Free limits](https://documentation.mailjet.com/hc/en-us/articles/19154256993051-Understanding-Mailjet-Free-Plan-Limits), [subscription scope](https://documentation.mailjet.com/hc/en-us/articles/8625025643803-Mailjet-Subscription-Management).
- **Pingram SMS eligibility and abuse guards:** verify actual account allowance, free-only enforcement without paid fallback, India delivery and sender eligibility before enabling SMS; published pricing uses a shared country-dependent budget with inconsistent allowance wording ([Pingram pricing](https://www.pingram.io/pricing)). Evaluate anonymous-send abuse, concurrent sends, resend suppression, shared-network behavior and uncertain provider responses without adding a permanent device allowlist.

**Operations and continuity (deferred)**

- **Provider outage procedure:** staff fallback procedure while Cloudflare or TiDB is unavailable or a free allowance is exhausted (online-only operation stays settled).

### App simplification options (deferred for owner review)

Any change to confirmed rules in [spec.md](spec.md) needs owner confirmation.

- **Receive from job worker:** decide whether to show Worker, Date, Net kg, Quality and Original send first, placing Gross and Tare, cone comparison, mixed sends, extra portions and missing-yarn recovery behind **Add details** toggles; or only simplify labels and advanced controls.
- **Send to job worker and details:** decide whether to lead with Worker, Yarn source and Weight sent, putting packaging tare, soft-cone counts and planned color groups behind expandable controls. Consider one primary **Receive yarn** action in Send details and a grouped **Close or report missing** section for Nothing left, Missing yarn, Settle and Reopen.
- **Raw material intake and stock check:** decide whether to keep Gross → Tare → Net visible first ([spec.md](spec.md#raw-yarn-pvc-cones-and-dyeing)) with optional references and bag and cone counts under **Optional details**, or place Gross and Tare behind a toggle while keeping that order when shown. Consider three stock figures (On receipt, Already moved, Left here) and distinct **Count what's left** and **Fix receipt weight** actions.
- **Sidebar, Home and registers:** decide whether focused registers default to List with a Board toggle and Home focuses on pending work. Consider moving **Connected devices** and **Recycle bin** under Settings or More, or merging **Send to job worker** and **Receive from job worker** into a **Job work** sidebar entry with tabs.
- **Audit follow-ups:** align server search and sort completeness for Overview, Receives and Orders alongside [register loading](#planned-implementation); match demo sign-out and recycle-bin retention with the server; finish or hide status badges for unfinished next steps (manager allocation of recovered returns and redye or onward movement of returned QC portions).

### Stock workflow discovery coverage

Discussion checklist only, not an approved stock model. Revisit each open item against a real example before implementing.

| Area                                 | Established facts                                                                                                                                           | Still to discover                                                                                                                                                                                                       |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Intake and identity                  | Own and customer yarn, flexible references and weight basis, unweighed arrival, reasoned correction retaining downstream history                            | Ownership and custody fields, direct-delivery bookkeeping, partial, excess, short, and wrong receipts, checked versus stated weight, mismatch resolution                                                                |
| PVC winding                          | Physical context only: smaller PVC cones (example 1,000–1,500 g); no raw-to-soft app entry or duplicate stock                                               | Tare master and default details, part-used cones, remnants and waste, and interruptions where an actual stock movement needs recording                                                                                  |
| Dyeing                               | Can happen inside or outside; follows PVC preparation in the usual example                                                                                  | Work requested versus actually performed, shade identity, run and lot boundaries, acceptance and rejection, quantity changes and progress detail                                                                        |
| Redyeing                             | Redyeing happens; keeps earlier actual shade, optional reason note, rewind onto PVC only when needed, Good and Still failed returns                         | Full and partial redye sends, repeated-pass workflows, before and after finishing or packing, links between process passes and separating new work from entry corrections                                               |
| Outside work                         | Worker may do all or part; partial balance subtracts actual received kg; full closure records gain and loss and zero pending; direct A-to-B transit tracked | Transfer evidence and measurements and in-transit discrepancies, damaged-stock resolution, manager recovery-case allocation, challan cancellation, linked-stock effects of amendments and remaining document references |
| Stock integrity and wider exceptions | Source lots may stay separate or mix with links retained; different owners' yarn and quantities stay separate; no guessed weights                           | Exact stock and lineage identities, ownership changes, duplicate entries, concurrent allocation and uncertain saves                                                                                                     |

## Open decisions

**Brand, textures and print layouts**

- **Brand identity:** pick a direction or draft a custom mix in [brand-identity-compare.html](../../design-compare/brand-identity-compare.html) (15 colour directions, 14 logo styles, 16 font pairings, 5 website layouts, cards, print proofs and stationery; `Ink blue` with `Open K` and `Manrope` is recommended, not selected). The public website is ready for a preset switch (`apps/web/src/app/brand.css` and `apps/web/src/content/brand.ts`). Final lettering, print details, physical proofs and rollout remain open.
- Yarn cone style: Canvas winding selected. Tune fullness, thread density and thread thickness in [yarn-cone-compare.html](../../design-compare/yarn-cone-compare.html)
- **Yarn texture presentation:** review [sol.html](../web/design-compare/sol.html) before any app or website integration; confirm unresolved trade labels against physical samples or supplier specifications before changing stock masters.
- **Print layouts:** challan, carton sticker and sales-report comparisons have no selected direction; scratch galleries are listed in [design-compare/README.md](../../design-compare/README.md).

**Business rules and fields still to decide**

- **Raw material:** whether to track supplier-box count and tare for direct sale in those boxes; whether to warn or stay silent on a repeated supplier plus lot number.
- **Job work and challans:** initial color selection on the Send-to-worker form; permitted fields on challan rows without a box; custom challan types (heading, series, direction, columns, stock effect, numbering); statutory challan fields and copy count (confirm with the owner's adviser).
- **Orders, board and dashboard:** start-weight hint formula and default source based on expected gain; process-board card fields (deferred with card and board identity); dashboard additions beyond the current process overview once remaining operation screens are built.
- **Reports and stickers:** party report remarks meaning and relation to delivery location; carton sticker field set, print timing, operator and sheet arrangement.
- **Masters and Recycle bin:** master deletion behavior (picker visibility and references from saved entries); restoring a binned entry whose batch has moved onward; company label on bin rows.
- **Scan extraction and images:** on-device extraction tool and any permitted free provider fallback (verify allowance before building); retention policy for scanned challan photos and color-book sample images.
- **Money features:** prices and billing stay out of scope unless the owner asks to add them later ([spec.md](spec.md#business-scope-and-firms)).
- **Long-term storage capacity:** 10 to 20 year storage horizon remains unverified under the $0 provider baseline ([AGENTS.md](../../AGENTS.md) Section 4.2, [spec.md](spec.md) Section 11).

**Weight scanning** ([Weight scanning](spec.md#weight-scanning))

- **Other scale types:** only seven-segment LED displays in kg are in scope; decide whether LCD (dark digits on grey), dot-matrix, gram or pound displays and counting scales need support.
- **Lock feel:** the lock rule is an engineering default; adjust it after staff try it on the factory scales.
- **Vibration on lock:** would need the official `@capacitor/haptics` plugin added to the Android shell; decide whether it is wanted.

**Desktop WhatsApp sharing** ([WhatsApp sharing](spec.md#desktop-whatsapp-sharing))

- **Several saved accounts:** the window holds one linked WhatsApp account at a time; decide whether staff need to keep more than one signed in and pick between them.
- **More file types:** only challan PDFs can be shared today; decide whether other documents (reports, spreadsheets, photos) should get the same action.
- **WhatsApp terms risk:** the window runs the official WhatsApp Web site unmodified, and every attach is started by a staff click with no automatic sending. WhatsApp's terms still restrict automated or unofficial access, so WhatsApp could treat the desktop wrapper or the trusted file drop as such and log out or limit the linked account. Owner to accept this risk or drop the feature.
- **Attach reliability:** attaching depends on WhatsApp Web's page structure, which WhatsApp changes without notice; when it breaks, staff use **Show file** and drag the file in by hand until the probes in `apps/app/electron/whatsapp/whatsapp-dom.ts` are updated.

**Assumptions awaiting owner confirmation**

- Color-recipe quantities use grams per kg of yarn, with minutes and Celsius for process settings (`spec.md` Part 1 Masters management).
- Binning or restoring a raw receipt affects only its unallocated balance, leaving linked worker and return stock intact (confirm alongside downstream restore behavior above).

## Planned implementation

**Stock, job work, QC and Orders**

- **Worker-return recovery and review** ([spec.md](spec.md#worker-return-balances)): add explicit manager allocation of captured recovered portions to missing-material cases and settlements (open-first default with identifiable-portion override, 109A and 111A) and explicit linked-case measurement review when a recovered arrival weight is corrected (110A).
- **Job-work send and QC and redye gaps:** replace the remaining mandatory Raw or Soft send choice (`job-send-form.tsx`) with confirmed optional winding and count handling. Build onward movement from returned stock with independent matching, QC and quantity holds, count-only QC splits and repeated redyeing. Extend retained source and owner links to other physical mixes and direct worker-to-worker transfers once transfer evidence rules are agreed.
- **Job-work saved-entry corrections:** issued sends and receipts are currently read-only; implement amendments and cancellations after linked-stock and cancellation rules are agreed ([spec.md](spec.md#worker-return-balances)).
- **Orders:** add optional server multi-column sorting beyond newest order date if needed. Build stock reservation, job-work linking and sales and dispatch after their rules are agreed ([spec.md](spec.md#orders)).
- **Remaining operation screens:** establish and build processing, packing, dispatch and report screens with the owner.
- **Color-book sample photos and scan extraction:** implement after the photo-retention and extraction-provider decisions in [Open decisions](#open-decisions) are settled.

**Register loading, UI and shell polish**

- **Server cursor loading** (`spec.md` Sections 7 and 13): replace whole-list reads for Raw material, Job sends, Masters, Recycle bin and the company-wide overview with scoped server cursor batches, full-dataset search, filter, sort, and aggregates, direct by-ID lookup, TanStack Query bounded caches and TanStack Virtual scrolling across all shells (no page-size or pager controls). Keep Zustand for UI state; do not adopt TanStack Router, Start, or Table.
- **Shared UI and work pages:** finish shared UI polish and work-page migration and verification under [design.md](design.md) and [spec.md](spec.md#page-workflows-and-small-popups). Add bottom-sheet drag-to-dismiss with an explicit close action.
- **Staff work permissions:** establish future action grants alongside each confirmed workflow and verify the reusable-role boundary and Settings staff management in packaged shells.
- **OTP issue and reveal audit:** audit owner OTP issue and reveal actions without recording code values ([spec.md](spec.md#authentication---staff-otps)).

**Tests, tooling and release preparation**

- **Browser diagnostics:** investigate the intermittent `ResizeObserver loop completed with undelivered notifications` in `tests/ui/controls.spec.ts` (long company-list viewport-switch test on narrow phone) before suppressing it.
- **Browser CI stability:** fix the `Dark color` checkbox timeout in `tests/ui/masters.spec.ts` (color recipes) while keeping diagnostic retries and rejecting flaky passes.
- **Client version floor on release:** when a release is explicitly authorized, raise `minAppVersion` to cover breaking auth and profile, work-role, Electron IPC and arrival recovery-flag changes ([spec.md](spec.md) Section 12).

### TiDB launch work

- **Owner provisioning:** create the TiDB Cloud Starter Free instance and empty development and deployment databases; configure credentials and GitHub secrets privately using [DEPLOY.md](../../DEPLOY.md) Database setup.
- **Live migration and transaction verification:** apply the prepared unapplied migrations (core schema, job work, stock checks, worker arrivals and responsibility, Orders) to the live database, then verify login, concurrent OTP and QR claims, rate budgets, concurrent sends and receipts, retry idempotency, partial returns, locking and stock and history rollback. Resolve any TiDB HTTP driver transaction issues before production (`spec.md` Section 6).
- **Shell and device acceptance:** recheck Electron (`APP_URL`) and Android APK (`VITE_API_URL` or `APP_URL`) builds against the configured origin; verify packaged Electron window behavior, app-close and restart persistent staff sign-in and live revocation across web, Electron and Android.
- **Weight scan on real scales:** check reading accuracy, lock speed and glare advice with the factory's green and red LED scales on Android phones and any office webcam, in normal and bright light; record misreads before changing the lock rule.
- **Owner-verified pending (physical devices and print):** Android physical layout, camera, motion and signed-APK install; desktop and Android challan printing, Save as PDF and physical A5 layout.
- **Backup and capacity verification:** verify the provider-managed snapshot and restore procedure in [DEPLOY.md](../../DEPLOY.md) Backups, and measure real database and image growth against [spec.md](spec.md) Section 11 for the 10–20 year horizon.

## Security review: approved implementation

Review evidence: [SECURITY-REVIEW.md](../../SECURITY-REVIEW.md) ([checks and remaining evidence](../../SECURITY-REVIEW.md#checks-and-remaining-evidence)); dependency inventory: [SECURITY-DEPENDENCIES.md](../../SECURITY-DEPENDENCIES.md). Confirmed rebuild rules in [spec.md](spec.md#confirmed-rebuild-requirements) supersede retired pre-rebuild auth, role and SMS inventory (Admin and Packer roles, public registration switch, staff device approval, session idle expiry and active staff SMS). Local implementation is approved; live migrations, purges, deployment and releases are not.

### Remaining security and reliability gaps

| Area                      | Remaining work                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Authentication and roles  | Finish owner setup, recovery, and TOTP verification once owner primary login is settled; complete shared browser and native journeys, old-client cutover, in-flight permission and cache retirement, live lock and revocation checks and a 50-staff shared-office burst test (current 30 starts per 15 minutes per IP limit is untested for 50 simultaneous first sign-ins).         |
| Telegram administration   | Verify implemented slash commands, confirmation buttons, real-actor audit, webhook and replay guards, allowlist removal and compromise response against the live bot and database; keep delivery failures independent of code use and stock saves.                                                                                                                                   |
| Safe stock saves          | Implement locked expired-intent resolution (`not_saved` contract in `spec.md` Section 7), add durable pending-save recovery across navigation, reload and restart (controller is currently memory-only), and extend operation-reference protection to remaining stock writes.                                                                                                        |
| History and comparisons   | Wire the job-work history comparison UI (`job-work-details.tsx`) to stored before-and-after evidence; finish migration metadata and controlled backfill rollout. Keep physical purge disabled until rollout prerequisites pass.                                                                                                                                                      |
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
- **Anti-rollback and rotation:** reject versions older than the installed or highest previously accepted trusted release. Rotate keys via a release signed by the prior pinned key; never trust a key fetched only from release hosting.
- **Residual limits:** initial installer trust, compromised signing CI, update withholding, public floods against Workers Free quota and Cloudflare-hosted status and alerts sharing Cloudflare's failure boundary remain explicit limits.

## Website redesign backlog

Open owner decisions and follow-ups for `apps/web`:

- **Brand pick:** select the final brand direction in [Open decisions](#open-decisions); the website is ready for a preset switch via `apps/web/src/app/brand.css` and `apps/web/src/content/brand.ts`.
- **Markets and export countries:** omitted from the public site until verified by the owner.
- **Testimonials:** omitted from the public site until real customer quotes are confirmed.
- **Shade colour names:** shade names in `apps/web/src/components/shade/shade-name.ts` are colour families derived from screen hex values; confirm names and check yarn rendering against a physical shade card.
- **Product features and specifications:** product feature claims are hidden on the site and specifications in `packages/shared/src/products.ts` are marked as defaults; confirm actual supply terms.
- **Per-product photography:** replace the 3 shared yarn photos in `apps/web/public/images/` with real per-product photos.
- **Turnstile setup:** create the widget and store its two keys ([DEPLOY.md](../../DEPLOY.md) Website inquiry security). The website build reads repository variable `TURNSTILE_SITE_KEY` and the `deploy-web` lane fails while it is empty; the Worker rejects every inquiry until secret `TURNSTILE_SECRET_KEY` exists.
- **Copy facts to confirm:** whether to name the "RAJ" shade card publicly, whether all six yarn lines and package dyeing match actual supply, and whether a lab-dip match before bulk is offered on every job-work dyeing order (wording in `apps/web/src/content/copy.ts`).
- **Social links:** Instagram and Facebook links are omitted until the accounts are confirmed.
- **Favicon (`apps/web/src/app/icon.svg`):** fixed-colour gradient tile that does not follow brand presets; replace once the logo and brand direction are chosen.
- **Owner-verified pending (website on real phones):** verify scroll-drawn thread performance, lane alignment and touch interaction on physical phones.
- **Status page branding:** align status page branding and typography after the public-site identity is finalized ([Website design](../web/design.md) Section 8).
