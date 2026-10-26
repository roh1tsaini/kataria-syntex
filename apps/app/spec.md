# apps/app — spec

What this file owns: the business app, in two parts.

- Part 1 — Business: screens, fields and data (the owner's plan), plus the rules — logic, calculations, numbering and edge cases.
- Part 2 — Tech: database, API, auth, platforms, updates, infra, caching. Verified against code, current state only.
- UI values: `design.md`.
- Ops, CI, secrets, backups: `DEPLOY.md`.
- Section numbers (1 to 14) belong to Part 2. Links like "`spec.md` Section 5.1" mean Part 2.
- Planned and undecided items: `backlog.md` — nothing there is built.

## Part 1 — Business

**Overview**

- Internal app for yarn job work: soft, dye, final coning, pack, deliver
- Tracks stock only: where it is, what stage, who owns it
- No prices, billing, payments or accounting (schema stays open to add later)
- One app on Android, Windows, Linux, macOS and web (shells: Section 5)
- English only
- No data import from the old software
- Simple fields, short forms, smart defaults, last picks remembered
- Load: 4 to 10 users on a normal day, 20 to 50 challans on a busy day

**Navigation**

- Sidebar today: General (Home, Connected Devices, Settings, Recycle bin) · Operations (Raw material)
- Planned, added as their screens are built: Operations (Send to job worker, Receive from job worker, In-house dyeing, Final coning, Packing) · Masters (Companies, Parties, Color book, Denier/quality list, Tare items) — build order: `backlog.md`
- Every master can be created inline from a form's picker — name only, rest filled in Masters (the Owner picker is the exception: it lists existing companies and parties without `+ Add`)
- Entry screens share one list layout: `design.md` Section 3 "Register card"

**Auth**

- Methods, all shells: email OTP, phone OTP, password, QR login
- Password is required at registration
- OTP sender: Pingram, free tier only — monthly limits: Section 11
- Telegram bot: the configured owner can pause or resume public registrations
- Telegram bot: every OTP is copied to the configured owner with the full identifier
- SMS cap: no monthly cap exists; the global daily cap lives in Section 8 — the monthly-cap plan is an open conflict (`backlog.md`)
- Mechanics, limits and tables: Section 8
- More channels and their priority: `backlog.md`

**Roles and permissions**

- Every signed-in user can open every screen and add, edit or delete records — no role checks anywhere yet
- Planned (not built): admin and packer roles, the "make challans" grant, admin-only edits and deletes — `apps/app/backlog.md`

**History and recycle bin**

- Every change to a record is kept in full — an edit adds a version, it never overwrites
- Any earlier version can be viewed and restored — the History action on the record opens its version list (who, when, what changed)
- A restore is itself a new change, so the chain stays complete
- Deleting moves the record to the Recycle bin page in the sidebar — nothing is erased on the spot
- One bin across all companies: every deleted record appears there, and restoring returns it to the company it came from
- Deleting a stock entry takes its stock too — the batch leaves; restoring brings it back exactly
- Deleting never blocks anything — sequences keep counting past binned records, duplicate warnings ignore the bin, and a restore keeps the number it had
- The bin page offers restore only — nothing is purged by hand
- A record in the bin can be restored within 30 days; after 30 days it and its versions are purged for good
- Data: business tables get `deleted_at`; `history(id, entity, record_id, version, data, user_id, at, kind)` keeps every version (kind: create, edit, delete, restore)

**Companies**

- Own companies are added from the top-of-app switcher (`+ Add company`, name only) and every signed-in user can switch between them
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
- Supplier delivers, owner owns — they are different things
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
- Nothing else pre-fills — supplier, denier and other picks start empty every time
- The raw batch keeps color blank — color is set when dyeing is planned
- Totals only, no box rows
- List rows show date, supplier, lot no and net kg — the owner appears when the yarn is a party's
- The list shows the active company's entries only; switch at the top for another firm
- Optional photo scan fills the form (see Scan challan)

**Soft and sacks**

- Raw and soft are one stock, tracked in kg only
- Soft yarn is packed in sacks and held with sack count and kg
- Softening is not a separate stage

**Send to job worker**

- Fields: job worker, lot, denier, color, cones, gross, less (auto), nett, bags
- Totals only, one row
- Cones split into dye batches by worker capacity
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
- Each dyed batch gets a new lot no and its color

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
- Copies: original, duplicate, triplicate
- Print on A5, share as PDF
- Local deliveries go with the delivery challan, out of state goes with the party report attached to the e-way bill
- Data: `challan_types(id, heading, series, direction, columns, stock_effect)`, `challans(id, company_id, type_id, number, date, party_id, location_id, vehicle, driver, remarks, eway_no, status)`, `challan_rows(id, challan_id, box_id, lot_no, denier, color_id, cones, gross, less, nett, bags)`

**Orders and kanban**

- Order: party, color, kg, denier/quality, due date, notes
- On create: check stock, show what is missing, reserve matching stock
- Reserved stock cannot be claimed by another order
- Status fills from linked batches, progress bar in kg
- Partial delivery allowed (95 of 100 kg); change or cancel releases reserved stock
- Kanban columns: raw/soft stock, sacks, at job worker, dyed, final coning, packed, delivered
- Cards are batches tagged with their order, filter by order
- Reject loop shows as an arrow from final coning back to soft
- Moving a card (or "move to next" on phone) opens a prefilled confirm
- Columns can be renamed or hidden
- Data: `orders(id, party_id, color_id, kg, denier, due, notes, status)`, `order_batches(order_id, batch_id, kg)`

**Color book (with recipes)**

- One section
- Color: name, code (like maroon-8016), party, sample photo (optional), notes, dark flag
- New color from an order or challan: type the name only, fill the rest later
- Same color name from different parties stays separate
- Recipes live inside each color, a color can have several
- Recipe: dye/chemical name and qty per kg, time, temperature, optional steps
- Recipe versions: old one kept and marked
- Recipe can be tagged with yarn type (polyester, viscose)
- Amounts scale to the batch kg
- A dyeing entry records which recipe was used
- Data: `colors(id, name, code, party_id, photo, notes, is_dark)`, `recipes(id, color_id, version, yarn_type, time, temp, steps)`, `recipe_items(recipe_id, name, qty_per_kg)`

**Reports (every report exports Excel and PDF)**

- Yarn pending at job workers: sent minus received, per worker and lot, days waiting
- Weight gain/loss per job worker and in-house: % over time, normal range, odd batches flagged
- Party report: party and date range, PDF like the old sales challan report, optional cones column, sorted by date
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

- Upload one photo, or two for a multi-page challan
- Step 1: on-device OCR (PaddleOCR in the browser) plus label matching fills header and totals
- Step 2: if totals are not found, Workers AI free tier
- Step 3: if that is used up for the day, type totals by hand
- Raw material keeps totals only, rows are used for the check
- Math check: gross − less = nett, and row sums against printed totals — a mismatch flags the row, never saves silently
- Handwritten challans are typed by hand
- Multi-page: page 2 totals are running totals, do not double count

**Printing**

- Challan on A5, PDF for everything

**Settings**

- Account and app only: theme, password, updates — never business data
- Opens over the current screen; closing returns to it
- A direct `/settings` link opens over Home

**Core**

- Stock changes only through entries
- Stock is never edited directly
- History is never overwritten
- kg is the master unit, cones a softer count — weights default to kg (up to 3 decimals); each form carries one kg ⇄ grams switch; stock stays in kg
- No machine tracking at any stage
- No offline data entry: a failed save keeps the entry on screen to retry

**Calculations**

- less = (cones × tube wt) + (boxes × box wt) + (bags × bag wt)
- nett = gross − less
- Challan totals = sum of rows, never typed
- gain/loss % = (kg back − kg sent) ÷ kg sent × 100
- dye batches = cones sent ÷ worker capacity, last batch may be partial (320 ÷ 80 = 4)
- pending days = today − send date
- Tare weights are copied into each entry — a later weight change never alters old entries

**Stage rules**

- Raw and soft: kg only, cones not matched (one big cone becomes many)
- Send to job worker: kg and cones both required
- Receive back: cones and kg optional, "received in full" is one tap
- Final coning: cone count is flexible — higher, lower or merged, no error
- Packing: lot, color, denier, box no, gross, tare, cones all recorded

**Lot numbers**

- Lots are typed by hand at every stage — nothing is automatic
- The raw lot is typed off the supplier's challan and can stay empty
- Sacking keeps the lot
- A send of 320 cones at capacity 80 returns 4 dyed batches, each with its own lot and color
- Merge asks "keep main lot or make a new lot", default is the bigger lot
- A small top-up (a few cones) keeps the main lot and records the source
- Same color from two lots: separate batches, separate lots

**Box numbers**

- One global running number, unique, automatic when the packer saves
- Gaps are fine (real challans already skip numbers)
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
- Return cones or kg different from sent: show the difference, do not block
- Their lot no is usually blank: match returns by worker and open send-out
- Partial returns allowed, the rest stays pending
- "In-house" is a built-in worker with its own capacity, no challan needed

**Weight changes (normal, not errors)**

- Oil added to yarn raises weight
- Moisture after dyeing raises weight
- Gain/loss report shows a normal range per worker, only odd batches are flagged
- One sample challan showed tubes at 6% of gross, so never mix gross and net

**Merge and split**

- Split: one batch into many (400 kg raw, 100 kg sent, 300 stays)
- Merge: many into one (80 + 20 soft cones to fill 100 for a dye batch)
- Merging different color, shade or denier: warn, allow with confirm
- Merging different supplier lots: warn (suppliers print "do not mix lots")
- Every split and merge links parent to child, share kept (70% lot a, 30% lot b)
- Tracing is per batch, not per cone

**Reject loop**

- Reject weight comes later; the count and reason (color, damage, other) are entered at final coning
- Reject stock is grouped by denier and remembers its old color
- Re-soft: rewind onto PVC, weigh in kg, new lot, same owner, marked "re-dye"
- Then sacks, job worker, dyed, final coning like any batch
- Dark colors are flagged, dark dye batches suggest reject stock of the same denier
- Rejected cones can be kept for a later order (black case)

**Data limits**

- Free-tier numbers: Section 11
- Every query uses an index
- Reports are paginated
- Dashboards never repeat full scans

## Part 2 — Tech

Facts here are verified against code — update this part in the same change as the code. Current state only.

Contents: 1 What it is · 2 Tech stack · 3 Source map · 4 Commands · 5 Platforms (5.1 per-shell, 5.2 Android project, 5.3 update mechanisms) · 6 Database · 7 API · 8 Auth & security · 9 Offline & reachability · 10 App UI · 11 Infra facts · 12 Updates & versioning · 13 Caching · 14 Dev & test.

### 1 · What it is

**Overview**

- Internal business app shell for Kataria Syntex
- One SPA bundle, three shells: web, Electron desktop, Android WebView (contract in Section 5)
- Backend: Hono on Cloudflare Workers + D1 (SQLite)
- Shared core: `packages/app-core` — API client, auth store, network reachability, data cache registry
- Signed-in users land on an empty home screen inside `AppShell` (`/`), with navigation to Connected Devices (`/devices`) and Settings (`/settings`)

### 2 · Tech stack

- Frontend: React 19, Vite 8, Tailwind v4, Zustand
- UI: shadcn/ui-style primitives (`ui/components/ui/*`)
- Icons: lucide-react (UI) + inline brand glyphs
- Desktop: Electron 43, electron-builder
- Android: Capacitor 8 (`apps/android` — the shell project)
- Backend: Hono 4 on Cloudflare Workers (`nodejs_compat`)
- DB: D1 (SQLite) via Drizzle ORM (`drizzle-orm@1.0.0-rc.4`)
- Auth: OTP (Pingram) + password + QR pairing, HttpOnly/Bearer
- Icons/assets: sharp
- Toolchain: Bun 1.4.2 + Turborepo

### 3 · Source map

```
apps/app/
├── src/
│   ├── server/                  # API (workers runtime)
│   │   ├── worker.ts            # Worker entry: /api/*, /releases/* → Hono, else → assets
│   │   ├── index.ts             # Hono app: logger, secureHeaders, CORS, routes
│   │   ├── env.ts               # Env bindings type
│   │   ├── db/schema.ts         # 13 tables — 7 auth + 6 business (Drizzle)
│   │   ├── auth/                # session, otp, qr-login
│   │   ├── routes/              # auth, auth-otp, auth-password, auth-qr, auth-session, auth-shared, health, companies, parties, qualities, raw-material, recycle-bin
│   │   └── lib/                 # version-gate, releases, rate-limit, password, pingram…, db, history, validate, tags
│   └── main/                    # SPA (web + electron + android share it)
│       ├── lib/platform.ts      # host detection + configureWebCore (app-core seam)
│       ├── lib/lazy-route.ts    # route chunk loader with stale-chunk reload
│       ├── lib/business-api.ts  # typed wrappers for the business routes
│       ├── store/updates.ts     # update state (deploys, 426 gate, progress)
│       ├── store/masters.ts     # companies, parties, denier list, active company
│       └── ui/                  # App.tsx routes, pages/, components/, globals.css
├── electron/                    # main.ts (keychain, net bridge, updater), preload, build
├── drizzle/                     # migrations (timestamped folders)
├── design.md                    # design system — read before any UI change
└── wrangler.jsonc               # Worker + assets + D1 + R2 config

packages/app-core/               # shared business core (all shells)
├── src/adapter.ts               # PlatformAdapter seam — configureCore()
└── src/{api,id,network,nav-prefs,toast,data-caches,errors,store/auth,offline/*}

packages/shared/src/             # pure shared data & validation — no platform imports
└── index.ts, business.ts, cn.ts, errors.ts, format.ts, products.ts, releases.ts, semver.ts, shades.ts, validation.ts
```

### 4 · Commands

All commands: `AGENTS.md` Section 3. This app's build notes:

- `electron:package` — local packaging. CI builds one shared renderer and reuses it for Electron, Android and Worker deployment (`DEPLOY.md` Section 4).
- `build:electron` bundles main/preload and bakes `APP_URL` into `KC_API_ORIGIN`; it fails without `APP_URL`. `electron/dev.ts` deliberately skips the bake and points at `localhost:3000`.
- `release/` (400MB+ binaries) is excluded from `turbo.json` outputs — CI artifacts, never cached. Artifact cleanup: `DEPLOY.md` Section 4.
- Done = typecheck + lint + format + build green from repo root AND the feature works when run (`AGENTS.md` Section 2.4).
- Web, Electron and Android compile as one renderer bundle; `apps/android` typechecks and syncs (`bunx cap sync android`) against `packages/app-core`.

### 5 · Platforms

**Shell matrix**

- One bundle, three shells — rules: `AGENTS.md` Sections 2.1 and 2.3
- Shells: `apps/app` (web + Electron) · `apps/android` (Capacitor 8 WebView over the same built bundle at the `≤sm` breakpoint)
- Build targets (owner-fixed): Android universal APK · Windows x64 + arm64 · macOS arm64 dmg (Apple Silicon only) · Linux x64 + arm64 AppImage

**Session storage**

- Web: browser, revalidated HTML — HttpOnly cookie
- Desktop: Electron 43, `app://` custom protocol — OS keychain via IPC + safeStorage
- Android: Capacitor 8 WebView — AES-GCM under an Android Keystore key (`SecureTokenPlugin`)
- An install upgrading from the plaintext token store has its old `auth.token.v1` preference deleted at first boot, then signs in once

#### 5.1 · Per-platform behaviour

**Shell differences**

- At ≤sm, selection fields and dates open the shared attached bottom sheet in the one bundle.
- Phone nav: the drawer sits behind the screen and is revealed by sliding the screen right; X, Escape, the exposed screen strip and any route change close it, and md and up drops it.
- Web: session cookie; a routine release shows one reload toast per version (HTML always revalidated, only content-hashed assets immutable)
- Web: a lazy chunk gone stale after a deploy reloads the page once (`lib/lazy-route.ts`); the ErrorBoundary shows a second failure of the same chunk
- Web: only the live server's 426 response can require an update; it always opens the blocking dialog, never a silent reload
- Desktop: Electron `app://` handler sets explicit cache headers — custom protocols cache against the URL otherwise
- Desktop: Windows/Linux packaged builds carry `resources/app-update.yml` and a baked feed URL; a packaged build without the baked feed reports `update_feed_missing`, not "up to date"
- Desktop: Windows/Linux ship x64 + arm64 installers; each feed lists both files, the app updates from the one matching its own CPU (x64 file first as fallback)
- Desktop: Windows/Linux stage updates in the background, keep a staged release across re-checks, and install on quit; macOS uses a manual DMG download from Settings
- Android: `apps/android` wraps the same bundle at `https://localhost`, so the API origin is baked in at build (`VITE_API_URL`)
- Android: Settings renders the same responsive surface as web — a full-screen page at ≤sm, the floating window from sm (`design.md` Section 4)
- Android: `platform.ts` sets `data-host="android"` before first render; `globals.css` disables utility `backdrop-blur` classes, while circular icon controls follow `design.md` Section 2.6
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

#### 5.2 · Android native project

**Gradle & manifest**

- `apps/android/android/` is a committed Capacitor Gradle project — native config only (manifest permissions, signing, ABI filters), never UI
- `cap sync` copies the built bundle and the plugin list into it
- Phone testing runs through CI, never a local build — `apps/android/scripts/build-web.ts` forces `https://` on the baked API origin and fails without one, so a bundle aimed at a local `wrangler dev` would speak TLS to a plain-HTTP server
- Phone testing: push, let the `android` job build the signed APK against the deployed worker (`vars.APP_URL`), install the artifact
- `app/build.gradle` reads `apps/app/package.json` for `versionName` and derives `versionCode = major*1000000 + minor*1000`
- Two numeric parts; `minor` stays below 1000; the result stays between 1 and 2100000000
- ARM-only: `abiFilters 'armeabi-v7a', 'arm64-v8a'`
- `manifestPlaceholders.APP_HOST` comes from `-PAPP_HOST` (CI passes the bare FQDN from `vars.APP_URL`; local builds default to `localhost`); the same value is a `buildConfigField` the installer plugin pins downloads to
- Release artifact is named `Kataria-Syntex-Biz-App-<version>.apk`, so immutable HTTP caches never serve a previous release's bytes
- `AndroidManifest.xml` sets `allowBackup="false"` and requests three permissions: `INTERNET` (API calls), `CAMERA` (QR login + device-approval scan), `REQUEST_INSTALL_PACKAGES` (in-app APK self-update)
- Play Protect "App scan recommended" appears on first sideload of each new version per device; tap "Scan app" once per device
- Signing reads `keystore.properties` written by CI from `ANDROID_KEY_BASE64` / `ANDROID_KEY_ALIAS` / `ANDROID_KEY_PASSWORD`
- Plugins: official `@capacitor/*` set plus local `InstallerPlugin.kt` — checks free space before staging, verifies the published size and SHA-256, re-verifies the staged file at install, then copies it into a `PackageInstaller` session and commits it; the installer reads its own copy, so no `FileProvider` URI grant sits in the path
- Commands: `AGENTS.md` Section 3

#### 5.3 · Update mechanisms

**Per surface**

- Web: check on window focus, return to the tab, and every 30 minutes · channel: shared `latest.json`, fetched with `no-store` · one toast per version with a Reload action; Settings → Updates offers the same Reload
- Windows/Linux: check at launch/return, internet return, every 4 foreground hours · channel: generated Electron feed · notice once per release; download silently; install on quit; Settings can restart, retry, or check
- macOS: same checks · channel: shared `latest.json` (`mac`) · notice once per release; download the DMG manually from Settings
- Android: same checks · channel: shared `latest.json` (`android`) · auto-download on any connection; install only from Settings; failures have Retry
- Server: when a request is below the live version floor · `426 update_required` · undismissable `update-dialog.tsx` — host-appropriate action

**Principles**

- Web notices use the notification toast and carry one Reload action; `updates.announcedVersion` keeps a version to one notice
- A live 426 always opens the blocking dialog; web never auto-reloads for an update — the dialog's Reload is the only web update action
- Settings → Updates shows the version, a manual Check, Retry after a failure, and the host's update action
- Android and Electron notices are in-app only and appear only while the app is on screen; `updates.announcedVersion` prevents a repeat for the same version, including later launches
- Windows/Linux Electron and Android notices say the update is downloading; macOS says the DMG is available from Settings
- Android installer opens only after a Settings tap; its permission flow has no fixed timeout; Settings offers Retry after a failure
- Electron uses one renderer-owned checker; Windows/Linux downloads stage in the background, install on normal app close, and can restart from Settings
- A Windows/Linux restart with nothing staged reports `stalled` and re-checks instead of quitting into the same build
- macOS stays on a manual DMG download from Settings
- Android and Electron failures appear in Settings with Retry
- The 426 dialog action leads somewhere installable on every host
- Deep links (Android): `kataria://` and `https://<origin>/login/scan/<id>` are routed by `initAndroidDeepLinks()`
- Network + lifecycle events: web/Electron read `window` online/offline and `visibilitychange`; Android reads `@capacitor/network` and `@capacitor/app` `appStateChange`
- Android bundle self-heal: `reloadOnStaleAndroidBundle()` compares native `versionName` with `__APP_VERSION__` and reloads once if mismatched
- Electron window chrome: `desktopWindow()` exposes minimize/maximize/close and the resolved theme background; one instance per installation; zoom locked; camera granted to app origins for QR scan; packaged renderer served at `app://bundle/` with SPA deep-link fallback

### 6 · Database

**Schema & migrations**

- D1 (SQLite); schema: `src/server/db/schema.ts` (13 tables — 7 auth + 6 business)
- Migrations: `drizzle/` (generated by `bun run db:generate`)
- Apply: `wrangler d1 migrations apply ks-biz-app-db` (CI applies before deploy; `bun run db:migrate:local` locally)
- Multi-statement invariants run inside a transaction with the sync `.run()` pattern (`db.batch()` = one atomic transaction)
- Local D1: `.wrangler/state/v3/d1/…sqlite` (plain SQLite)
- Export off the platform: `wrangler d1 export` (`DEPLOY.md`)

**Tables**

- `users` — one row per person (unique email/phone, registration password hash; accounts created before passwords were required keep a sentinel and stay OTP-only)
- `devices` — paired desktop/Android/web devices per user
- `sessions` — auth sessions (token hash, device link, expiry)
- `otp_codes` — login OTPs (single-use, 5-min TTL, attempt counter)
- `qr_logins` — short-lived QR login codes (10-min TTL, single-use claim, claim-secret hash, requesting device label)
- `rate_limits` — per-key request budgets
- `app_settings` — one global public-registration switch
- `companies` — the owner's own companies; the entries and stock a session works on are scoped to one company
- `parties` — suppliers and job workers; `tags` JSON array (preset tags plus tags added by use)
- `qualities` — the shared denier list picked from in entry forms
- `batches` — the stock batch behind each raw entry: lot no, owner (company or party), holder, stage, denier, kg
- `raw_entries` — the raw register: date, supplier, batch link, gross kg, supplier challan no
- `history` — every record version (entity, record id, version, kind, snapshot JSON, user, at); unique on (entity, record_id, version)

### 7 · API

Hono app mounted on `/api/*` (`src/server/index.ts`).

**Rules**

- Responses: 200/201/204/304; errors `{ error: "<snake_code>" }` — shared codes in `packages/shared/src/errors.ts`, copy in `packages/app-core/src/errors.ts` (`friendlyError`)
- Errors: a global error handler logs and returns 500 without leaking internals
- CORS: fixed allowlist — the Android shell origin `https://localhost`; no third-party origins
- Security headers: CSP, nosniff, DENY frame, no referrer, strict permissions policy (camera on for app origins — QR scan needs it)
- Caching: every `/api/*` response carries `Cache-Control: no-store`
- Version gate: `src/server/lib/version-gate.ts`; `/api/auth/*` and `/api/health` stay reachable under a floor so the update UI and sign-in work
- Rate limits: per-route buckets on auth + OTP (JSON 429 with the code)

**Routes (`src/server/routes/`)**

- `auth` (+ `auth-otp` / `auth-password` / `auth-qr` / `auth-session` / `auth-shared`) — lookup, OTP, password, QR login, sessions
- `companies` / `parties` / `qualities` — the reference lists: list + create
- `raw-material` — the raw register: list per company, create, update, delete, duplicate-challan check, history, version restore
- `recycle-bin` — deleted records list + restore; a list or restore purges anything past its 30 days
- `health` — `GET /api/health`

### 8 · Auth & security

**Methods**

- All shells: email OTP, phone OTP, password, QR login

**Rules**

- Session: opaque token in HttpOnly cookie (web) / `Authorization: Bearer` (native); 30-day TTL · storage per shell: Section 5
- QR login: 10-min TTL codes in `qr_logins`; single-use CAS claim; the QR payload URL carries the request id only — never the code
- QR claim secret: the waiting device keeps a 32-byte secret; only its SHA-256 is stored and only the secret can claim — a screenshot or forwarded link is worthless
- QR approve proof: names the requesting device and the account it signs in as; approval needs the code's last 4 characters typed off the waiting screen (or the full code typed in the app) — a forwarded link alone cannot approve
- QR limits: 30 starts per IP per 15 min (D1, holds across isolates) · 120 starts per IP per 15 min in-memory
- QR limits: status 200 per code+IP / 2000 per IP per 15 min in-memory (over → 429, panel polls every 15s instead of 4s) · approve 10 per account / 30 per IP per 15 min (D1) · code space 2^79
- OTP: 6-digit code, valid 5 min, 3 verify attempts per code (CAS update)
- OTP resend: 30 s cooldown per identifier (429 `otp_resend_cooldown`)
- OTP caps: 5/hr and 12/day per identifier · 10 per IP per 15 min · 300 global/day (server default)
- OTP delivery: Pingram API — `https://api.eu.pingram.io` (worker secret `PINGRAM_API_KEY`)
- OTP copy: the Telegram owner receives sign-in, registration, password-change and resend codes; success and failure are logged without the code · delivery failure does not block OTP
- Password login: 10 attempts per device+identifier · 100 per identifier · 30 per IP per 15 min; D1 counters are atomic
- Password: required at registration; Argon2id v19 · 19,456 KiB · 2 passes · parallelism 1 · minimum 10 chars
- Password storage: each stored hash labels its own settings; login verifies with those, then rewrites the hash with the current recipe; the login picker offers password only for a usable hash
- Password change: signed-in only; the current password or an OTP code sent to the account confirms the change, then the stored hash is rewritten · other sessions stay signed in · 10 per account / 30 per IP per 15 min
- Registration: opt-in — the D1 setting must read `on`, so a missing row blocks signup · `/registrations_on` and `/registrations_off` persist it
- Registration gate: unknown accounts are blocked before OTP when disabled; the signup insert re-checks the switch in the same transaction
- Telegram control: owner numeric ID only, private chats only; webhook secret header required
- Native persistence: desktop — OS keychain · Android — AES-GCM under a non-exportable Android Keystore key (`SecureTokenPlugin`); neither ever writes a credential to a plain file
- Framing: the SPA document sends `X-Frame-Options: DENY` and `frame-ancestors 'none'` on web and desktop — the approve screen must not be clickjacked
- Desktop logout: wipes native keychain + cached session snapshot; requests omit credentials so no session cookie is ever stored
- Devices management: `/devices` lists active sessions with the current-session marker and per-device revoke

**Flow**

- `/auth` → enter phone/email (`POST /api/auth/lookup`) or scan QR (`POST /api/auth/qr/start`)
- Existing user → OTP sent (`POST /api/auth/otp/request`), verify code (`POST /api/auth/otp/verify`) or switch to password (`POST /api/auth/password/login`)
- New user → lookup and OTP request check the global registration switch; if enabled, collect name + required password, send OTP, verify OTP, then submit the same code with `POST /api/auth/signup` for server-side recheck and one-time consumption
- Signed-in → Settings → Security changes the password (`POST /api/auth/password/change`) with the current password or a code sent to the account (`POST /api/auth/otp/request`); the proof is single-use and the stored hash is rewritten
- Telegram webhook → owner-only private commands update the D1 switch; deployments register the webhook and fail if Telegram rejects setup; the switch starts off — a fresh database blocks signup until the owner runs `/registrations_on`

### 9 · Offline & reachability

- Session boot: `useAuth.bootstrap()` falls back to the cached user snapshot when `/auth/me` fails with a net error
- Reachability: `Network.getStatus()` (native) / `navigator.onLine` + `online`/`offline` events (web) — one adapter
- 401 handling: any 401 wipes client caches (`invalidateDataCaches`) and the cached session snapshot (`clearSessionCache`), resets to guest
- Banner: `OfflineBanner` shows a persistent warning strip while `useSync.online` is `false`

### 10 · App UI

**UI contract**

- Design system — `design.md` (single source of truth; read before any UI change, extend it before inventing a value)
- Route-level code splitting (`React.lazy` + `lib/lazy-route.ts`) keeps the entry lean; stale chunk handling: Section 5.1
- Loading — Skeleton shimmer blocks shaped like the content; the only spinner is a pending button's own (`design.md` Section 3.1)
- Errors/toasts — copy via `friendlyError`
- Update surfaces (notice, dialog) — visual contract in `design.md` Section 3; behaviour in Section 5.3

### 11 · Infra facts

**Telegram**

- Worker and GitHub configuration: `DEPLOY.md` Section 3
- Webhook: `POST /api/telegram/webhook`; deployment sets the URL to `<APP_URL>/api/telegram/webhook`
- Missing registration setting in D1 blocks public signup

**Infra**

- Worker: one worker — static SPA + Hono API + `/releases/*` object serving (`run_worker_first` on both dynamic prefixes, so no static file can shadow them)
- Database: D1 `ks-biz-app-db`
- Releases: R2 `ks-releases` bucket — installers, APK, update manifests under `app/`, served publicly at `/releases/*`
- Hostname: `app.katariasyntex.workers.dev` — custom domain parked (no purchase)

**Bindings & vars**

- `DB` — D1 binding
- `ASSETS` — worker static assets
- `RELEASES` — R2 release bucket (`/releases/*` serving)
- `PINGRAM_API_KEY` — OTP sender (secret)
- `VITE_API_URL` — native builds → deployed API origin
- `VITE_PROXY_TARGET` — dev proxy target (default `localhost:3000`)

**Free-tier limits** (Cloudflare — re-verify before claiming; limits change)

- Workers: 100k requests/day · 10 ms CPU/invocation
- D1: 500 MB · 5M reads + 100k writes/day · Time Travel 7 days
- R2: 10 GB · Class B 10M/mo · Class A 1M/mo · egress free (~400 MB/release set)
- Pingram: free tier only — 100 SMS or 3,000 emails/month (pingram.io/pricing, checked 6 Oct 2026); no paid plan

### 12 · Updates & versioning

**Version floor & manifest**

- Single source of truth: `apps/app/package.json` — `version` (this release, two numeric parts; bump rule: `AGENTS.md` Section 4.0.1) and `minAppVersion` (breaking-change floor; `0.0` = gate off)
- Current release: `version` `0.62`, `minAppVersion` `0.32`
- Bumping `version` IS the release action on `main` — a push publishes only when the version differs from the published manifest; a manual all-target dispatch publishes unconditionally
- On `main` pushes, `gate` fails when the version is already live but `apps/app/**` or `packages/**` changed
- A repo version below the live release is refused — no downgrade publication
- `gate` fails when `minAppVersion > version`
- Electron builds pass `0.62.0` to electron-builder and electron-updater (both reject two-part semver); `X-App-Version`, manifests and every UI show `0.62`
- The server answers `426 update_required` to any client whose `X-App-Version` is below `minAppVersion` (`src/server/lib/version-gate.ts`)
- A floor applies only to a client below it (`floorAppliesTo` in `packages/shared/src/semver.ts`)
- One generated `app/android/latest.json` carries `version`, `releasedAt`, per-platform paths (Windows/Linux carry x64 + arm64), and the APK's `sha256`/`size`; the download page and app checks read it; Electron's Windows/Linux feeds are generated from it
- Linux feeds are per arch: `latest-linux.yml` (x64) and `latest-linux-arm64.yml` (arm64)
- Only the live server's `426 update_required` response makes an update mandatory; the release-info file never carries an update floor
- Windows/Linux installs shipped without `resources/app-update.yml` (versions up to `0.42`) cannot see updates — reinstall once from the download page

**Pipeline**

- Jobs: `gate` → `deploy-web`, `deploy-app`, `desktop`, `android`; `publish-releases` needs both native legs; `deploy-app` needs `gate` + `publish-releases` (success or skipped)
- `deploy-app` runs on every push; a floor-raising release polls up to 10 minutes for a published manifest at or above `minAppVersion`
- `publish-releases` is the only writer of R2 release state and runs only when both native legs succeed
- Publish order: artifacts → artifact smoke → Electron feeds → feed smoke → `latest.json` → best-effort prune
- Artifact smoke proves the stored length equals the uploaded file and re-downloads the APK to match its SHA-256; the Android job runs `apksigner verify` before upload, so an unsigned APK never reaches R2
- `latest.json` is the release switch: a failed artifact or feed check never moves it; a failed feed check restores the previous feeds; a cancel before the manifest write leaves the previous release live; once `latest.json` is written the release is complete and prune is best effort
- Pushes never cancel each other; only PR runs cancel in progress. A push or dispatch waits behind an active run
- Native packaging runs on release pushes and manual dispatches, never on routine non-release commits or PRs

### 13 · Caching

- HTTP static: `public/_headers` (deployed into `dist/` by Vite) — `index.html` + unhashed files `max-age=0, must-revalidate`; hashed `/assets/*` `max-age=31536000, immutable`
- HTTP API + releases: `src/server/index.ts` middleware · `lib/releases.ts` — every `/api/*` response `Cache-Control: no-store`; release manifests `max-age=60`; versioned artifacts `immutable`
- Client data: `packages/app-core/src/data-caches.ts` — registered client caches (`invalidateDataCaches`) + cached auth user snapshot (`clearSessionCache`) wiped on logout/401/account switch

### 14 · Dev & test

- Local D1 — `.wrangler/state/v3/d1/…sqlite` (plain SQLite, readable); `bun run db:migrate:local` applies migrations
- Local workerd verifies — `/api/health`, SPA serving, JSON 404s, migrations
- OTP testing budget — limits in Section 8; an identifier at the daily cap is locked out until the oldest row ages out (24 h)
- QR login needs a second signed-in device (any camera) to approve; the approver types the last 4 characters of the code shown on the waiting screen
- Dev logs (`api*.log`) are throwaway and gitignored — never commit them
