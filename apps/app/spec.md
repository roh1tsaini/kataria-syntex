**apps/app - spec**

**Ownership**

- Part 1: the owner-approved business contract, including fields, calculations and numbering.
- Part 2: technical contract and implementation facts; code gaps live in `backlog.md`.
- UI values: `design.md`.
- Ops, CI, secrets, backups: `../../DEPLOY.md`.
- Section numbers (1 to 14) belong to Part 2. Links like "`spec.md` Section 5.1" mean Part 2.
- Planned implementation and open decisions: `backlog.md`.

**Part 1 - Business**

**Overview**

- Internal stock app for Kataria Syntex: yarn trading and dyeing through job work
- Typical path: raw material, softening, dyeing, final winding, packing, dispatch
- Any mix of in-house work, job workers and direct sale is valid; infer the path from the entry
- Dyeing can happen in-house or at a job worker
- A worker can soften and dye raw yarn, returning dyed yarn for in-house winding and packing
- Final winding uses paper tubes on the in-house machine
- Tracks stock only: where it is, what stage, who owns it
- No prices, billing, payments or accounting
- One app on Android, Windows, Linux, macOS and web (shells: Section 5)
- English only
- Start with fresh entries; no data import
- Entry defaults and remembered picks follow the field rules below
- Load: 4 to 10 users on a normal day, 20 to 50 challans on a busy day
- Design load: 1,500 packed boxes on a heavy day, based on the owner's estimate
- Keep years of stock history in one business database

**Navigation**

- General: Home, Connected Devices, Settings, Recycle bin
- Operations: Raw material, Orders, Process board, Send to job worker, Receive from job worker, In-house dyeing, Final coning, Packing, Challans, Reports, Stock check
- Masters: Companies, Parties, Color book, Denier/quality list, Tare items
- Screen implementation order and gaps: `backlog.md`
- Every master can be created inline from a form's picker — name only, rest filled in Masters (the Owner picker is the exception: it lists existing companies and parties without `+ Add`)
- Searchable master fields accept typing in the field and show matching options in an attached dropdown. A named Add option creates and selects a new record where creation is allowed; typing alone never creates a record. Owner accepts existing owners only.
- Screen presentation: `design.md` Section 4

**Masters management**

- `/masters` manages Companies, Parties, Color book, Denier/quality and Tare items. Each list supports search, alphabetical sorting, paging, creation, editing and version history with restore.
- Full detail forms supplement the existing name-only inline creation. Company details include address, GSTIN, PAN, mobile and terms; challan series remain part of the challan workflow.
- Party details include tags, delivery locations with exactly one default when any exist, and optional job-worker capacity, alert days and tube-weight basis. The built-in `in-house` worker keeps its identity and job-worker tag.
- Color names may repeat for different parties. Party selection is optional, and a color can hold several recipes. Recipe quantities use grams per kg of yarn (implementation assumption); time uses minutes and temperature uses Celsius. Editing a recipe advances its version; history retains every recipe revision. Restoring a color advances changed recipe versions rather than reusing an old version number.
- Tare weights are stored in grams and entered in kg by default, with a grams switch. The average helper divides a measured total by its piece count. A name-only tare item can have no weight until completed; inactive or unweighed items cannot supply automatic tare.
- Changing a master name updates reference pickers; saved denier text and stock quantities remain unchanged. Master writes and full history snapshots commit together. Deletion remains unavailable pending the decision in `backlog.md`.

**Auth**

- Passwordless login methods and channel rules: Section 8

**Roles and permissions**

- Admin sees all permitted company data and is the only role that edits or deletes saved entries
- Packer uses the same app, sees packing only and can add packing entries
- Admin invites packers from Settings
- Admin or a user granted challan permission selects packing entries into a challan
- Company access and the packer's active company: `backlog.md` Open decisions

**History and recycle bin**

- Every change to a record is kept in full — an edit adds a version, it never overwrites
- Any earlier version can be viewed and restored — the History action on the record opens its version list (who, when, what changed)
- A restore is itself a new change, so the chain stays complete
- Deleting moves the record to the Recycle bin route; nothing is erased immediately
- One bin across all companies: every deleted record appears there, and restoring returns it to the company it came from
- Deleting a stock entry takes its stock too — the batch leaves; restoring brings it back exactly
- Deleting never blocks anything — sequences keep counting past binned records, duplicate warnings ignore the bin, and a restore keeps the number it had
- The bin page offers restore only — nothing is purged by hand
- A record in the bin can be restored within 30 days; after 30 days it and its versions are purged for good
- Data: business tables get `deleted_at`; `history(id, entity, record_id, version, data, user_id, at, kind)` keeps every version (kind: create, edit, delete, restore)

**Companies**

- Admin adds own companies from the company switcher (`+ Add company`, name only)
- Company switching follows granted access; the packer stays within packing
- Per company: name, address, gstin, pan, mobile, terms text, challan series, stock
- Shared across companies: parties, color book, tare items, denier/quality list
- Data: `companies(id, name, address, gstin, pan, mobile, terms)`

**Parties (one list)**

- One list for suppliers, customers and job workers, each with tags
- Preset tags: supplier, customer, job worker; custom tags can be typed too
- The system also tags by use — a first purchase tags supplier, a first delivery tags customer, a first job-work send tags job worker
- Fields: name, tags, address, gstin, mobile
- Many delivery locations per party, one default
- Job worker extra: dye batch capacity (cones), pending alert days, kg basis (includes tubes: yes, no, not sure)
- Built-in job worker "in-house" for own dyeing, with its own capacity
- Data: `parties(id, name, tags, address, gstin, mobile)`, `locations(id, party_id, name, address, is_default)`, `job_workers(party_id, capacity_cones, alert_days, kg_basis)`

**Stock model**

- Unit of stock is a batch
- Batch: lot no, owner, holder, stage, denier/quality, color, cones, kg, parent links
- Owner: one of my companies or any party in the list
- Holder: my factory, a job worker, or in transit
- Supplier delivers; owner owns; holder stores or processes the yarn
- Stock can be bought by us, bought by a party and delivered to our factory, or owned by us and held at another factory
- Stock owned by anyone but my company is job work only: processed and returned, never sold by us
- "Change owner" is an action with history (a party sells leftover yarn to us)
- Stock views filter by owner: one company, all companies, one party
- Operations: receive, send, return, process, split, merge, reject, adjust, change owner
- Every operation links parent to child
- "History" button on any batch shows where it came from
- Data: `batches(id, lot_no, company_id, owner_id, holder_id, stage, denier, color_id, cones, kg)`, `movements(id, type, from_batch, to_batch, kg, cones, by, at)`, `links(parent_id, child_id, share)`

**Denier/quality list**

- Managed list, shared across companies
- Forms pick from it

**Raw material**

- Fields: date (today), supplier, owner, net kg
- Optional: lot no (typed from the supplier's challan), gross, denier, supplier challan no
- Gross below net is blocked with an inline error; gross can stay empty
- A challan no already saved for the same supplier warns "already entered on <date>" (trimmed, capitals ignored) — the save still goes through
- Owner defaults to the active company; the dropdown groups: my companies, parties
- Owner type (own stock or a party's yarn) fills itself from the pick
- Supplier, denier and other raw-entry picks start empty; only date and owner default
- The raw batch keeps color blank — color is set when dyeing is planned
- Totals only, no box rows
- List rows show date, supplier, lot no and net kg — the owner appears when the yarn is a party's
- The list shows the active company's entries only; switch at the top for another firm
- Optional photo scan fills the form (see Scan challan)

**Soft and sacks**

- Raw and soft share one kg stock; neither requires a cone count
- Softening rewinds big raw cones onto plastic/PVC tubes
- One raw cone can become 2 to 4 soft cones; raw cone counts never reconcile to later counts
- Process a full raw lot together when possible; split and merge remain available
- Soft yarn is packed in sacks and held with sack count and kg
- Softening is not a separate stage

**Send to job worker**

- Fields: job worker, lot, denier, color, gross, less (auto), nett, bags
- Soft-yarn sends require cones; raw-yarn sends use kg until the worker reports softened cones
- Totals only, one row
- Known soft-cone counts split into dye batches by worker capacity
- Color per batch: one color for all (default) or a different color per batch
- Challan prints as one summary row or one row per dye batch
- Making the send-out challan moves stock to the job worker

**Receive from job worker**

- Pick job worker, app lists their open send-outs, pick one
- Rows prefill per dye batch: color, cones, bags
- User types only kg per row from their challan (optional)
- "Received in full" button skips everything else
- Partial returns allowed
- Color different from plan is flagged
- Optional: their challan no
- Each dye batch has its own stock identity and color; lot no is typed when supplied
- Blank worker lot numbers are valid; match by worker and open send-out
- A full return reconciles sent cones; a shortfall remains pending

**In-house dyeing**

- Same flow as a job worker, using the "in-house" worker
- Pick recipe from the color book, dye amounts scale to kg
- No challan needed

**Final coning**

- Pick dyed lot, final cones prefilled with the dyed count, one tap to accept
- Count can be changed
- Optional rejected count with reason (color, damage, other)
- Rejected cones go to reject stock (Reject loop below)
- Re-soft is an entry: weight in kg, marked "re-dye"

**Packing (packer screen)**

- Header: date (auto), lot, color, denier (from batch), tube type, box type (last used remembered)
- Rows: box no (auto), gross, box tare, cones
- Less and nett are auto
- Entries wait as "packed, waiting for challan"
- A box can hold 30 cones; partial boxes are valid, with no fixed box capacity
- Leftovers can wait for another packing run and mix with another batch or lot
- Packing rejects remain in reject stock and retain their source links
- A box with two lots uses the same box no on two lines
- Data: `boxes(id, box_no, company_id, batch_id, lot_no, gross, tare, cones, nett, packed_by, packed_at, challan_id, status)`

**Tare items**

- List: type (tube, box, bag), name, weight per piece — kg default, grams switch
- Helper: weigh N pieces, enter the total, average fills in
- Dropdowns on forms, last pick remembered per stage and denier
- Manual less override allowed
- Tubes and cartons are not tracked as stock
- Data: `tare_items(id, type, name, grams, active)`

**Challans**

- Types: job worker send-out, delivery, return, custom
- Each type has: heading text, series code (JW1, DC1), direction, item type (yarn or other), columns, stock effect, copies
- Firm name is the same on every type, the heading carries the type
- Fields: date, number, my company, party, deliver at, vehicle no, driver, remarks, e-way bill no (optional), hsn (optional)
- Send-out rows: totals
- Print copies: original and duplicate; additional statutory copy requirements remain open
- Printed yarn columns: box no, cheese, gross wt, less wt, nett wt, denier, color, lot no
- Footer: remarks, totals, terms and receiver signature
- Color prints as name plus code, for example `maroon-8016`
- Less weight is the applicable box, tube and bag tare
- Print sizes: Printing below; share as PDF
- Local deliveries go with the delivery challan, out of state goes with the party report attached to the e-way bill
- Data: `challan_types(id, heading, series, direction, columns, stock_effect)`, `challans(id, company_id, type_id, number, date, party_id, location_id, vehicle, driver, remarks, eway_no, status)`, `challan_rows(id, challan_id, box_id, lot_no, denier, color_id, cones, gross, less, nett, bags)`

**Orders and kanban**

- Order: party, color, kg, denier/quality, due date, notes
- On create: check matching stock and show soft yarn available, worker processing needed, raw yarn needed and party-owned yarn
- Reserve matching stock; the user can choose a source instead of an automatic oldest-first rule
- Reserved stock cannot be claimed by another order
- Status fills from linked batches, progress bar in kg
- Partial delivery allowed (95 of 100 kg); change or cancel releases reserved stock
- Kanban columns: raw/soft stock, sacks, at job worker, dyed, final coning, packed, delivered
- One board covers all processes; cards reference batches and can filter by order
- Card display fields: `backlog.md` Open decisions
- Reject loop shows as an arrow from final coning back to soft
- Moving a card opens prefilled confirmation; presentation: `design.md` Section 4
- Columns can be renamed or hidden
- Data: `orders(id, party_id, color_id, kg, denier, due, notes, status)`, `order_batches(order_id, batch_id, kg)`

**Color book (with recipes)**

- One section
- Color: name, code, party, sample photo (optional), notes, dark flag
- Party samples define colors; recipes belong to that color record
- New color from an order or challan: type the name only, fill the rest later
- Same color name from different parties stays separate
- Recipes live inside each color, a color can have several
- Recipe: raw material/yarn name, dye/chemical name, quantity per kg, time, temperature, optional steps
- Recipe versions retain their version number and remain readable
- Recipe can be tagged with yarn type (polyester, viscose)
- Amounts scale to the batch kg
- A dyeing entry records the exact recipe version used
- Data: `colors(id, name, code, party_id, photo, notes, is_dark)`, `recipes(id, color_id, version, yarn_type, time, temp, steps)`, `recipe_items(recipe_id, name, qty_per_kg)`

**Reports (every report exports Excel and PDF)**

- Yarn pending at job workers: sent minus received, per worker and lot, days waiting
- Weight gain/loss per job worker and in-house: % over time, normal range, odd batches flagged
- Party report: sales challans by party and date range, optional cones column, sorted by date
- Stock by stage and owner
- Order status
- Excel and PDF are made on the device

**Alerts**

- Triggers: yarn pending longer than the worker's limit; order due in n days
- Shown as a badge in the app and sent to the admin's Telegram bot
- A daily check runs them

**Monthly stock check**

- App lists expected stock by lot
- Tick "matches", type a count only where it differs
- Last counted date shown per lot
- A difference becomes an adjustment with a reason; an adjustment is its own entry, never overwrites history

**Scan challan (optional)**

- Manual totals-only entry always works; a photo is never required per entry
- Scan 1 photo, or 2 for a multi-page supplier challan, to fill header and totals
- Supplier layouts differ; never hard-code a supplier's printed layout
- Extraction must fit the cost and provider policy in `../../AGENTS.md` Section 4.2
- Extraction tools and image retention: `backlog.md` Open decisions
- Raw material stores totals only; extracted rows support validation
- Check gross minus less equals nett, and row sums match printed totals
- A mismatch is shown for correction; never silently save inferred totals
- Handwritten challans can be entered manually
- Multi-page running totals are counted once

**Printing**

- Challan on A5
- Stickers and labels on A4
- PDF for everything

**Settings**

- Account and app: theme, sign-in methods, connected devices, updates
- Admin setup: users and invites, challan types/series, alert limits, SMS budget and Telegram link
- Tube, box and bag weights live in Tare items and are reachable from Settings
- Master entry pages remain their own routes; Settings links to them
- Presentation: `design.md` Sections 3 and 4

**Core**

- Stock changes only through entries
- Stock is never edited directly
- History is never overwritten
- kg is the master unit, cones a softer count — weights default to kg (up to 3 decimals); each form carries one kg ⇄ grams switch; stock stays in kg
- No machine tracking at any stage
- Connectivity blocking and save failure behavior: Section 9

**Calculations**

- less = (cones × tube wt) + (boxes × box wt) + (bags × bag wt)
- nett = gross − less
- Challan totals = sum of rows, never typed
- gain/loss % = (kg back − kg sent) ÷ kg sent × 100
- dye batches = cones sent ÷ worker capacity, last batch may be partial (320 ÷ 80 = 4)
- pending days = today − send date
- Tare weights are copied into each saved entry; changing a master weight never changes a saved entry

**Stage rules**

- Raw and soft: kg only, cones not matched (one big cone becomes many)
- Send to job worker: kg required; cone rules: Send to job worker above
- Receive back: cones and kg optional; "received in full" assumes the sent cone count
- Track kg and cone differences without treating normal weight gain as an error
- Final coning: cone count is flexible — higher, lower or merged, no error
- Packing: lot, color, denier, box no, gross, tare, cones all recorded

**Lot numbers**

- Lot numbers are typed by hand and can be blank when unavailable; stock identity is automatic
- The raw lot is typed off the supplier's challan and can stay empty
- Sacking keeps the lot
- A send of 320 cones at capacity 80 creates 4 dye batches; each has its own color and optional typed lot no
- Merge asks "keep main lot or make a new lot", default is the bigger lot
- Top-ups keep the main lot and record the source; no cone-count threshold is required
- Same color from two lots: separate batches, separate lots

**Box numbers**

- One global running number, unique, automatic when the packer saves
- Gaps are allowed
- A deleted box leaves a void gap, the number is never reused
- Packer writes it on the cardboard, same number on sticker and challan
- Challan "sr no" is separate and counts rows 1, 2, 3 inside each challan
- A box with leftover cones from two lots: same box no on two lines, one per lot
- Partial boxes are normal, less weight follows cones

**Challan numbers**

- Per company, per series code (JW1, DC1, RT1), continuous
- Maximum 16 characters including the code
- Allowed: letters, numbers, dash, slash
- Optional reset each financial year, off by default
- A cancelled challan stays as "cancelled", number never reused, stock effect reversed
- An issued challan is locked, admin edits with a reason

**Selling**

- Delivery challan rows are packed boxes, or kg from a lot at any stage
- Owner must be my company
- Stock drops when the challan is made — no second entry
- A delivery challan carries both bill-to party and deliver-at location

**Job workers**

- Each worker has capacity (cones per dye batch), pending alert days, kg basis
- kg basis: their kg includes tubes yes, no or not sure
- Not sure: gain/loss compares as is and is labeled "basis unknown"
- Send not a multiple of capacity: warn, suggest topping up with other soft cones or reject stock
- Return color different from plan: flag, do not block
- Return kg differences are recorded without blocking normal gain or loss
- Sent and returned cones reconcile at the worker boundary; unresolved cones stay pending
- Partial receipt can save without declaring a short shipment complete
- Their lot no is usually blank: match returns by worker and open send-out
- Partial returns allowed, the rest stays pending
- "In-house" is a built-in worker with its own capacity, no challan needed

**Weight changes (normal, not errors)**

- Oil added to yarn raises weight
- Moisture after dyeing raises weight
- Gain/loss report shows a normal range per worker, only odd batches are flagged
- Gross and net stay distinct; tube tare is deducted before comparing known net weights

**Merge and split**

- Split: one batch into many (400 kg raw, 100 kg sent, 300 stays)
- Merge: many into one (80 + 20 soft cones to fill 100 for a dye batch)
- Merging different color, shade or denier: warn, allow with confirm
- Merging different supplier lots: warn (suppliers print "do not mix lots")
- Every split and merge links parent to child with its source share
- Example: 70% from lot A and 30% from lot B remains traceable to both raw lots
- Source selection can skip earlier leftovers; never force oldest-first allocation
- Tracing is per batch, not per cone

**Reject loop**

- Final coning records rejected count and reason: color, damage or other
- Reject stock is grouped by denier and retains its color and source links
- Re-soft: rewind onto PVC, weigh in kg, new lot, same owner, marked "re-dye"
- Then sacks, job worker, dyed, final coning like any batch
- Dark colors are flagged, dark dye batches suggest reject stock of the same denier
- Rejected cones stay in stock for a matching dark or black order

**Data limits**

- Free-tier numbers: Section 11
- Every query uses an index
- Reports are paginated
- Dashboards never repeat full scans

**Part 2 - Tech**

- This part defines technical behavior and maps its implementation.
- Owner-required behavior takes precedence; implementation gaps live in `backlog.md`.

**1. What it is**

**Overview**

- Internal business app shell for Kataria Syntex
- One SPA bundle, three shells: web, Electron desktop, Android WebView (contract in Section 5)
- Backend: Hono on Cloudflare Workers + TiDB Cloud Starter (MySQL-compatible)
- Shared core: `packages/app-core` — API client, auth store, network reachability, data cache registry
- Signed-in Home lists the available work and account routes; it contains no invented dashboard metrics

**2. Tech stack**

- Frontend: React 19, Vite 8, Tailwind v4, Zustand
- UI: shadcn/ui-style primitives (`ui/components/ui/*`)
- Icons: lucide-react (UI) + inline brand glyphs
- Desktop: Electron 43, electron-builder
- Android: Capacitor 8 (`apps/android` — the shell project)
- Backend: Hono 4 on Cloudflare Workers (`nodejs_compat`)
- DB: TiDB Cloud Starter via Drizzle ORM (`drizzle-orm@1.0.0-rc.4`), MySQL schema and the TiDB HTTP driver
- Auth: passwordless OTP and QR pairing; transport and limits: Section 8
- Icons/assets: sharp
- Toolchain: Bun 1.4.2 + Turborepo

**3. Source map**

| Path                           | Owns                                                            |
| ------------------------------ | --------------------------------------------------------------- |
| `src/server/worker.ts`         | API/releases routing and SPA assets                             |
| `src/server/index.ts`          | Hono middleware and route mounting                              |
| `src/server/db/schema.ts`      | Database schema; Section 6                                      |
| `src/server/auth/`             | Session, OTP and QR mechanics                                   |
| `src/server/routes/`           | Boundary parsing and responses                                  |
| `src/server/lib/`              | Server modules, version gate, releases and validation           |
| `src/main/lib/platform.ts`     | All shell detection and adapter configuration                   |
| `src/main/lib/lazy-route.ts`   | Chunk loading and stale-chunk recovery                          |
| `src/main/lib/business-api.ts` | Typed business API calls                                        |
| `src/main/store/`              | Updates, masters and active company                             |
| `src/main/ui/`                 | Shared renderer, pages, primitives and tokens                   |
| `electron/`                    | Main/preload, native credential and update capabilities         |
| `../../packages/app-core/src/` | Shared API, stores, reachability, cache registry and error copy |
| `../../packages/shared/src/`   | Domain types, validation, formatting and content                |
| `drizzle/`                     | Versioned database migrations                                   |
| `wrangler.jsonc`               | Worker bindings and static-asset setup                          |

**4. Commands**

- Commands: `../../AGENTS.md` Section 3.
- Packaging and renderer reuse: `../../DEPLOY.md` Pipeline.
- `build:electron` bundles main/preload and bakes `APP_URL` into `KC_API_ORIGIN`; it fails without `APP_URL`. `electron/dev.ts` deliberately skips the bake and points at `localhost:3000`.
- `release/` binaries are excluded from Turbo outputs; artifact handling: `../../DEPLOY.md` Pipeline.
- Required verification: `../../AGENTS.md` Section 2.4.

**5. Platforms**

**Shell matrix**

- One bundle, three shells — rules: `../../AGENTS.md` Sections 2.1 and 2.3
- Shells: `apps/app` web/Electron and the `apps/android` Capacitor WebView
- Build targets (owner-fixed): Android universal APK · Windows x64 + arm64 · macOS arm64 dmg (Apple Silicon only) · Linux x64 + arm64 AppImage

**Session storage**

- Web: browser, revalidated HTML — HttpOnly cookie
- Desktop: Electron 43, `app://` custom protocol — OS keychain via IPC + safeStorage
- Android: Capacitor 8 WebView — AES-GCM under an Android Keystore key (`SecureTokenPlugin`)
- Native credentials must never persist in plaintext; invalid credentials require sign-in

**5.1 Per-platform behaviour**

**Shell differences**

- Presentation, navigation and breakpoints: `design.md` Sections 2.0 and 4
- Web: a lazy chunk gone stale after a deploy reloads the page once (`lib/lazy-route.ts`); the ErrorBoundary shows a second failure of the same chunk
- Web: only the live server's 426 response can require an update; it always opens the blocking dialog, never a silent reload
- Desktop: Electron `app://` handler sets explicit cache headers — custom protocols cache against the URL otherwise
- Desktop: Windows/Linux packaged builds carry `resources/app-update.yml` and a baked feed URL; a packaged build without the baked feed reports `update_feed_missing`, not "up to date"
- Desktop: Windows/Linux ship x64 + arm64 installers; each feed lists both files, the app updates from the one matching its own CPU (x64 file first as fallback)
- Routine update behavior for every shell: Section 5.3
- Android: `apps/android` wraps the same bundle at `https://localhost`, so the API origin is baked in at build (`VITE_API_URL`)
- Android: Settings follows the viewport's screen recipe (`design.md` Section 4)
- Android: `platform.ts` sets `data-host="android"` before first render; business surfaces follow the shared no-blur rule
- Android: `apps/android/scripts/build-web.ts` fails the build if the origin is missing; `platform.ts` throws at boot (`bakedApiOrigin`)
- Android: updates require the manifest SHA-256 and a `Content-Length` match; a full disk maps to `storage_full`; downloads stay on `APP_HOST` + `/releases/` with every redirect revalidated
- Android: `InstallerPlugin` launches the `PackageInstaller` confirmation intent; a launch failure shows Retry
- Android: the install handoff sets `installing`; resume checks native `getInstalledVersion`; cancel or failure shows Retry
- Android: staged and partial APK files are pruned
- Android: boot compares the native `versionName` with the executing bundle (`reloadOnStaleAndroidBundle`) — a replaced APK never runs a stale bundle

**Logged-out download page (web only)**

- `/` redirects to `/downloads`, the single download page
- `/downloads` reads installer paths from the published manifest
- Sections: macOS (Apple Silicon `.dmg`), Windows (64-bit and ARM64 `.exe`), Linux (x64 and ARM64, AppImage only), Android (universal `.apk`)
- Sections stack vertically in one column at every breakpoint
- A detected OS and CPU target get the primary button and a muted `Recommended`; its platform section is listed first; every row keeps an action
- Unknown OS, CPU target, and iOS browsers get no recommendation, with all six installers listed
- `Open web app` opens `/auth`
- Signed-in users opening `/` get the app shell; native shells redirect `/` and `/downloads` to `/auth`

**Local UI demo**

- Web: the demo command in `../../AGENTS.md` Section 3 opens the shared app at `/raw-material` on localhost port 1421, already using a sample account. A visible notice identifies sample records.
- Vite's `demo` mode uses an in-memory API in `scripts/demo`, with fixtures in its `content` directory. It supports company switching, Masters detail editing and version restore, receipt creation/editing, history, deletion/restoration and device-list review. Restarting the server resets all sample changes.
- Device approval accepts only the sample login request/code defined in `scripts/demo/content/records.ts`. QR details and success responses stay local and create no real session; other account-security actions remain blocked.
- The demo neither loads environment files nor proxies API requests to a real server. Unknown endpoints fail locally; account security and device approval cannot change real accounts or send messages.
- Demo mode is rejected for builds and production previews. Normal builds retain the existing authentication and API behavior.

**5.2 Android native project**

**Gradle & manifest**

- `apps/android/android/` is a committed Capacitor Gradle project — native config only (manifest permissions, signing, ABI filters), never UI
- `cap sync` copies the built bundle and the plugin list into it
- Local bundle checks and sync do not require a push; commands: `../../AGENTS.md` Section 2.4
- Signed-device checks use a CI APK or an authorized local signed build against the deployed API
- `build-web.ts` requires an HTTPS API origin; do not point it at a plain-HTTP API
- `app/build.gradle` reads `apps/app/package.json` for `versionName` and derives `versionCode = major*1000000 + minor*1000`
- Two numeric parts; `minor` stays below 1000; the result stays between 1 and 2100000000
- ARM-only: `abiFilters 'armeabi-v7a', 'arm64-v8a'`
- `manifestPlaceholders.APP_HOST` comes from `-PAPP_HOST` (CI passes the bare FQDN from `vars.APP_URL`; local builds default to `localhost`); the same value is a `buildConfigField` the installer plugin pins downloads to
- Release artifact name: `Kataria-Syntex-Biz-App-<version>.apk`; its URL is versioned
- `AndroidManifest.xml` sets `allowBackup="false"` and requests three permissions: `INTERNET` (API calls), `CAMERA` (QR login + device-approval scan), `REQUEST_INSTALL_PACKAGES` (in-app APK self-update)
- Android or Play Protect can request a scan during sideload; complete the displayed system prompt
- Signing reads `keystore.properties` written by CI from `ANDROID_KEY_BASE64` / `ANDROID_KEY_ALIAS` / `ANDROID_KEY_PASSWORD`
- Plugins: official `@capacitor/*` set plus local `InstallerPlugin.kt` — checks free space before staging, verifies the published size and SHA-256, re-verifies the staged file at install, then copies it into a `PackageInstaller` session and commits it; the installer reads its own copy, so no `FileProvider` URI grant sits in the path
- Commands: `../../AGENTS.md` Section 3

**5.3 Update mechanisms**

**Per surface**

| Surface       | Routine check                                            | Background behavior                         | Explicit action                                    |
| ------------- | -------------------------------------------------------- | ------------------------------------------- | -------------------------------------------------- |
| Web           | Focus, tab return, every 30 minutes                      | Revalidated assets; no release notice       | Settings can reload; no forced in-work reload      |
| Windows/Linux | Launch, return, network return, every 4 foreground hours | Download silently, install on normal quit   | Settings check, retry or restart                   |
| macOS         | Same native check schedule                               | Release state stays in Settings             | Manual DMG download from Settings                  |
| Android       | Same native check schedule                               | Download silently on any connection         | Install from Settings through Android confirmation |
| Server floor  | Every gated request                                      | `426 update_required` opens blocking dialog | Host-appropriate install or reload action          |

**Update rules**

- Routine releases have no toast, banner, dialog or system notification
- Settings shows installed version, available version, check, retry and the host action
- Only a live server 426 can block for an update; release metadata never sets a floor
- The blocking action leads to an installable build on every host
- Android installer opens only after an explicit install action; permissions have no fixed timeout
- Windows/Linux restart without a staged build reports `stalled` and re-checks
- Update failures appear in Settings with Retry; they never require clearing app data
- Deep links: Android `kataria://` and `https://<origin>/login/scan/<id>` through the adapter
- Web/Electron lifecycle: browser online/offline and visibility events through the adapter
- Android lifecycle: official network/app plugins through the adapter
- Android bundle reconciliation compares native `versionName` with `__APP_VERSION__` and reloads once on mismatch
- Electron: one instance, locked zoom, camera for approved app origins, `app://bundle/` SPA fallback

**6. Database**

**Schema & migrations**

- TiDB Cloud Starter, MySQL-compatible Free instance; schema: `src/server/db/schema.ts` (17 tables — 7 auth + 10 business)
- Migrations: `drizzle/`; generation, application and export: `../../DEPLOY.md`
- Development starts with a fresh database; no D1 data is copied or deleted. The initial MySQL migration is for an empty database.
- Multi-statement invariants use awaited Drizzle transactions; every query uses the transaction handle and runs sequentially. Stock changes and history commit together; signup consumes the OTP and inserts the user together.
- Schema strings retain ISO UTC timestamps and date-only strings; weights remain JavaScript numbers. JSON snapshots and party tags remain serialized strings.
- Queries use Drizzle's MySQL builder. MySQL-compatible providers can reuse the schema and queries; another SQL dialect still needs schema and migration changes.
- Worker connections use the TiDB HTTP driver; its interactive transactions are marked experimental by the provider. Live transaction verification is required before production use.
- Local API development connects to a separate TiDB development database; there is no local D1 emulator. Setup and secret handling: `../../DEPLOY.md`.

**Tables**

- `users` — one row per person, unique email/phone; password-column conflict: `backlog.md` Implementation gaps
- `devices` — paired desktop/Android/web devices per user
- `sessions` — auth sessions (token hash, device link, expiry)
- `otp_codes` — login OTPs; validity, attempts and retention: Section 8
- `qr_logins` — QR claims, secret hash and requesting device label; limits: Section 8
- `rate_limits` — per-key request budgets
- `app_settings` — one global public-registration switch
- `companies` — the owner's own companies; the entries and stock a session works on are scoped to one company
- `parties` — suppliers and job workers; `tags` JSON array (preset tags plus tags added by use)
- `qualities` — the shared denier list picked from in entry forms
- `locations` / `job_workers` — party delivery addresses and job-worker settings; the built-in `in-house` party is seeded by migration
- `colors` — shared party shades and current recipes serialized as JSON; full color history retains immutable recipe revisions, including removed recipes
- `tare_items` — shared tube, box and bag weights in grams, with active/inactive state
- `batches` — the stock batch behind each raw entry: lot no, owner (company or party), holder, stage, denier, kg
- `raw_entries` — the raw register: date, supplier, batch link, gross kg, supplier challan no
- `history` — every record version (entity, record id, version, kind, snapshot JSON, user, at); unique on (entity, record_id, version)

**7. API**

- Hono app mounts on `/api/*` in `src/server/index.ts`.

**Rules**

- Responses: 200/201/204/304; errors `{ error: "<snake_code>" }` — shared codes in `packages/shared/src/errors.ts`, copy in `packages/app-core/src/errors.ts` (`friendlyError`)
- Errors: a global error handler logs and returns 500 without leaking internals
- CORS: fixed allowlist — the Android shell origin `https://localhost`; no third-party origins
- Security headers: CSP, nosniff, DENY frame, no referrer, strict permissions policy (camera on for app origins — QR scan needs it)
- HTTP caching: Section 13
- Version gate: `src/server/lib/version-gate.ts`; `/api/auth/*` and `/api/health` stay reachable under a floor so the update UI and sign-in work
- Rate limits: per-route buckets on auth + OTP (JSON 429 with the code)

**Routes (`src/server/routes/`)**

- `auth`, `auth-otp`, `auth-qr`, `auth-session`, `auth-shared`: lookup, OTP, signup, QR and sessions
- Password-route implementation conflict: `backlog.md` Implementation gaps
- `companies` / `parties` / `qualities` — the reference lists: list + create
- `masters` — list, full-detail create/update, history and version restore for company, party, color, quality and tare item; business writes live in `src/server/modules/masters.ts`
- `raw-material` — the raw register: list per company, create, update, delete, duplicate-challan check, history, version restore
- `recycle-bin` — deleted records list + restore; a list or restore purges anything past its 30 days
- `health` — `GET /api/health`

**8. Auth & security**

**Methods**

- Email OTP and limited SMS OTP are passwordless methods on every shell
- Telegram bot delivers an OTP to the configured owner for handing out sign-in codes
- Web and Desktop: QR login through approval from a signed-in device
- Android: approve QR requests and support the shared pairing flow
- No password creation, login, recovery or change flow

**Rules**

- Session: opaque token in HttpOnly cookie (web) / `Authorization: Bearer` (native); 30-day TTL · storage per shell: Section 5
- QR login: 10-min TTL codes in `qr_logins`; single-use CAS claim; the QR payload URL carries the request id only — never the code
- QR claim secret: the waiting device keeps a 32-byte secret; only its SHA-256 is stored and only the secret can claim — a screenshot or forwarded link is worthless
- QR approve proof: names the requesting device and the account it signs in as; approval needs the code's last 4 characters typed off the waiting screen (or the full code typed in the app) — a forwarded link alone cannot approve
- QR limits: 30 starts per IP per 15 min (database-backed, holds across isolates) · 120 starts per IP per 15 min in-memory
- QR limits: status 200 per code+IP / 2000 per IP per 15 min in-memory (over → 429, panel polls every 15s instead of 4s) · approve 10 per account / 30 per IP per 15 min (database-backed) · code space 2^79
- OTP: 6-digit code, valid 5 min, 3 verify attempts per code (CAS update)
- OTP resend: 30 s cooldown per identifier (429 `otp_resend_cooldown`)
- OTP caps: 5/hr and 12/day per identifier · 10 per IP per 15 min · 300 global/day (server default)
- OTP delivery: Pingram API — `https://api.eu.pingram.io` (worker secret `PINGRAM_API_KEY`)
- OTP send failure: response stays `otp_send_failed` (502); the Worker logs `missing_api_key` or Pingram's status + `error.code`
- Telegram owner receives sign-in, registration and resend OTPs; never expose codes in logs
- Email/SMS can succeed when the Telegram copy fails
- Telegram-requested delivery must work without a successful email/SMS send
- SMS monthly budget and channel priority: `backlog.md` Open decisions
- OTP/auth-log retention ceiling: 30 days; expired codes never remain valid
- Registration: opt-in — the database setting must read `on`, so a missing row blocks signup · `/registrations_on` and `/registrations_off` persist it
- Registration gate: unknown accounts are blocked before OTP when disabled; the signup insert re-checks the switch in the same transaction
- Telegram control: owner numeric ID only, private chats only; webhook secret header required
- Native credential storage: Section 5
- Framing: the SPA document sends `X-Frame-Options: DENY` and `frame-ancestors 'none'` on web and desktop — the approve screen must not be clickjacked
- Desktop logout: wipes native keychain + cached session snapshot; requests omit credentials so no session cookie is ever stored
- Devices management: `/devices` lists active sessions with the current-session marker and per-device revoke

**Flow**

- `/auth` → enter phone/email (`POST /api/auth/lookup`) or scan QR (`POST /api/auth/qr/start`)
- Existing user: request OTP, then verify through `/api/auth/otp/request` and `/api/auth/otp/verify`
- New user: check registration switch, collect name and identifier, send OTP, verify and create through `/api/auth/signup`
- Signup atomically rechecks permission and consumes the OTP once
- Signed-in users manage devices and approved OTP methods in Settings
- Device approval offers QR scanning and full-code entry. Scanning opens a full-screen camera with a marked scan area, then shows the requesting device and account and asks for the last four code characters. Full-code entry accepts pasted codes with or without separators. Both paths require an explicit approval action.
- Telegram webhook → owner-only private commands update the database switch; deployments register the webhook and fail if Telegram rejects setup; the switch starts off — a fresh database blocks signup until the owner runs `/registrations_on`

**9. Connectivity**

- No offline mode, offline entry, deferred writes or synchronization queue
- Server unreachability shows a persistent blocking banner and disables business actions
- A network failure retains the unsaved form in memory; retry requires an explicit action
- Never display a failed or pending save as completed stock
- A cached session profile cannot bypass connectivity blocking or server authentication
- Reachability uses the platform adapter and the API health probe, not browser status alone
- HTTP errors mean the server is reachable; authentication and server errors keep their own copy
- 401 wipes account caches and session snapshot, then returns to sign-in
- Connectivity blocking ends after server reachability returns; validation state remains intact

**10. App UI**

**UI contract**

- Reusable tokens, components, skins and form-factor layouts: `design.md`
- Route-level code splitting (`React.lazy` + `lib/lazy-route.ts`) keeps the entry lean; stale chunk handling: Section 5.1
- Loading and pending controls: `design.md` Section 3
- Errors/toasts — copy via `friendlyError`
- Update actions and blocking dialog: Section 5.3; visual contract: `design.md` Section 3
- Settings uses `/settings`. On phone it is a normal page inside the app shell, with the `section` query parameter set to `appearance`, `updates` or `security`. Section links and Back use browser history; a direct section visit can return to the Settings index. On wide layouts Settings stays a dialog over the previous shell route; direct visits use Home behind it, and closing returns to the previous screen without unmounting it. The controls and saved values are shared. Presentation: `design.md` Section 4.
- Register search ignores case and extra spaces; every search word must match a displayed record field. Raw material searches supplier, owner, lot, denier and challan; Recycle bin searches record title and description.
- Raw material combines search with supplier, owner, denier and receipt-date filters. Recycle bin combines search with deletion-date and restore-deadline filters. Date choices are Today, Last 7 days, Last 30 days and This month; periods include today and use local calendar days. The restore-deadline filter selects records expiring within the next 7 days.
- Raw-material and Recycle bin table headings toggle ascending/descending sorting; a labelled sort picker provides the same fields and directions on every layout. Raw material defaults to receipt date descending, with creation time descending as the tie-breaker; Recycle bin defaults to deletion time descending. Text sorting ignores case and orders embedded numbers naturally; missing optional values remain last in either direction.
- Search, filters, sorting and paging apply to the loaded records without changing saved data. Raw-material criteria reset when switching company; both registers reset on leaving the page. Phone cards and wide tables use the same result set and ordering.
- Counts and raw-material net totals cover all matching records, including other pages. Raw material and Recycle bin show 25 records per page by default, with 50 and 100 choices. Search, filter, sort and page-size changes return to the first page; refreshes clamp the page to the available results. Active filters can be removed individually or cleared together; Clear all resets search and filters.
- Raw-entry create/edit is one shared form; new entries require an active company
- Home shows the active company's received net weight, receipt count, supplier count and latest five receipts; its New entry action opens the shared receipt form
- A recent receipt links to `/raw-material?entry=<id>`; the register opens the matching loaded entry and consumes the query parameter
- Input below 0.001kg is rejected before save; stock precision: Part 1 Core
- Duplicate-challan and history responses only update the request that is still current

**UI implementation**

- Tailwind and app-owned components; Base UI handles accessible interactive primitives
- Local toast, calendar, OTP and typed style helpers; class merging comes from `packages/shared`
- Motion loads with animated sign-in/approval routes; shell loading and lists use CSS skeletons
- Fonts: self-hosted Inter Variable for body text and Geist Variable for headings
- QR camera decoder loads only when scanning starts
- The marked camera region is decoded at a width capped at 640 pixels, every 120ms
- Camera tracks stop on success, failure, dismissal, backgrounding and unmount; startup, permission errors, retry and manual-code entry stay available
- Appearance changes apply immediately; named skins, modes and native background synchronization: `design.md` Section 3.1

**11. Infra facts**

**Telegram**

- Worker and GitHub configuration: `../../DEPLOY.md` Section 3
- Bot permission and registration behavior: Section 8

**Infra**

- Worker: one worker — static SPA + Hono API + `/releases/*` object serving (`run_worker_first` on both dynamic prefixes, so no static file can shadow them)
- Database: TiDB Cloud Starter; provisioning and private connection URL: `../../DEPLOY.md` Database setup
- Releases: R2 `ks-releases` bucket — installers, APK, update manifests under `app/`, served publicly at `/releases/*`
- Hostname: `app.katariasyntex.workers.dev`; no purchased domain

**Bindings & vars**

- `DATABASE_URL` — TiDB MySQL connection URL (Worker secret)
- `ASSETS` — worker static assets
- `RELEASES` — R2 release bucket (`/releases/*` serving)
- `PINGRAM_API_KEY` — OTP sender (secret)
- `VITE_API_URL` — native builds → deployed API origin
- `VITE_PROXY_TARGET` — dev proxy target (default `localhost:3000`)

**Provider allowances**

- TiDB checked against official documentation on 28 Oct 2026; other rows on 27 Oct 2026. Verify again before a cost claim.

| Service           | Published free allowance                                                                                                                          | Source                                                                                                                                              |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Workers           | 100,000 requests/day; 10ms CPU/invocation                                                                                                         | [Limits](https://developers.cloudflare.com/workers/platform/limits/)                                                                                |
| TiDB Starter Free | Per eligible MySQL instance: 5 GiB row storage, 5 GiB columnar storage, 50 million request units/month; no payment method needed at zero spending | [Pricing](https://www.pingcap.com/tidb-cloud-starter-pricing-details/), [Setup](https://docs.pingcap.com/tidbcloud/create-tidb-cluster-serverless/) |
| R2 Standard       | 10GB-month storage/month; 1,000,000 Class A and 10,000,000 Class B requests/month; Internet egress $0                                             | [Pricing](https://developers.cloudflare.com/r2/pricing/)                                                                                            |
| Pingram           | Advertised 100 US-equivalent SMS and 3,000 emails/month; shared-budget terms also say either channel                                              | [Pricing](https://www.pingram.io/pricing)                                                                                                           |

- Provider allowances are limits, not a promise of free service forever
- TiDB Free allowances apply per instance, not as one combined business quota. Exceeding the allowance can throttle or suspend work until reset; never enable paid overages. Website D1 limits belong to `../web/APP.md`.
- R2 usage above the allowance is billable; do not treat R2 as a hard spending cap
- Pingram's US SMS figure does not establish a free India SMS allowance
- Pingram's shared-budget wording needs confirmation before relying on both channel allowances
- Provider durability and SMS suitability remain open; never switch or add a service without the owner
- Business DB stores text and numbers; file objects stay outside the business database

**12. Updates & versioning**

**Version floor & manifest**

- Single source of truth: `apps/app/package.json` — `version` (this release, two numeric parts; bump rule: `../../AGENTS.md` Section 4.0.1) and `minAppVersion` (breaking-change floor; `0.0` = gate off)
- Release triggering and pipeline operations: `../../DEPLOY.md` Releases
- `gate` fails when `minAppVersion > version`
- Electron packaging adds a third zero for semver tools: `0.64` becomes `0.64.0`
- API headers, release manifests and UI retain the two-part package version
- The server answers `426 update_required` to any client whose `X-App-Version` is below `minAppVersion` (`src/server/lib/version-gate.ts`)
- A floor applies only to a client below it (`floorAppliesTo` in `packages/shared/src/semver.ts`)
- One generated `app/android/latest.json` carries `version`, `releasedAt`, per-platform paths (Windows/Linux carry x64 + arm64), and the APK's `sha256`/`size`; the download page and app checks read it; Electron's Windows/Linux feeds are generated from it
- Linux feeds are per arch: `latest-linux.yml` (x64) and `latest-linux-arm64.yml` (arm64)
- Only the live server's `426 update_required` response makes an update mandatory; the release-info file never carries an update floor

**Release operations**

- Pipeline graph, signing, publication, cleanup and release guard: `../../DEPLOY.md`

**13. Caching**

- HTTP static: `public/_headers` (deployed into `dist/` by Vite) — `index.html` + unhashed files `max-age=0, must-revalidate`; hashed `/assets/*` `max-age=31536000, immutable`
- HTTP API + releases: `src/server/index.ts` middleware · `lib/releases.ts` — every `/api/*` response `Cache-Control: no-store`; release manifests `max-age=60`; versioned artifacts `immutable`
- Client data: `packages/app-core/src/data-caches.ts` — registered client caches (`invalidateDataCaches`) + cached auth user snapshot (`clearSessionCache`) wiped on logout/401/account switch
- Client data is keyed by account; refetch on mount, including stale-while-revalidate views
- Masters lists fetch on each visit and refresh; their page state is discarded on leaving or changing lists. The reference store refreshes on Masters visits and accepts saved records immediately, preserving the active company. Account resets discard in-flight reference responses and clear the store.
- A cached profile is identity display only; it never enables offline work
- Every added cache declares its TTL, version key or explicit wipe event
- Device presentation preference: `src/main/store/shell.ts` stores the sidebar choice under `ks-sidebar.v1`; only `expanded` or `rail` is accepted. It contains no account data and persists across sign-out, like the theme choice.

**14. Dev & test**

- Local workerd verifies — `/api/health`, SPA serving, JSON 404s, migrations
- OTP testing budget — limits in Section 8; an identifier at the daily cap is locked out until the oldest row ages out (24 h)
- QR login needs a second signed-in device (any camera) to approve; the approver types the last 4 characters of the code shown on the waiting screen
- Dev logs (`api*.log`) are throwaway and gitignored — never commit them
