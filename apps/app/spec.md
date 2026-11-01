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
- Keep years of stock entries, transactions and movement lineage in one business database; change-version retention is defined under History and recycle bin

**Navigation**

- General: Home, Connected Devices, Settings, Recycle bin
- Operations: Raw material, Orders, Process board, Send to job worker, Receive from job worker, In-house dyeing, Final coning, Packing, Challans, Reports, Stock check
- Masters: Companies, Parties, Color book, Denier/quality list, Tare items
- Screen implementation order and gaps: `backlog.md`
- Every master can be created inline from a form's picker — name only, rest filled in Masters (the Owner picker is the exception: it lists existing companies and parties without `+ Add`)
- Searchable master fields accept typing in the field and show matching options in an attached dropdown. A named Add option creates and selects a new record where creation is allowed; typing alone never creates a record. Owner accepts existing owners only.
- Screen presentation: `design.md` Section 4

**Masters management**

- `/masters` manages Companies, Parties, Color book, Denier/quality and Tare items. Each list supports search, alphabetical sorting, automatic loading on scroll, creation, editing and retained version history with restore.
- Full detail forms supplement the existing name-only inline creation. Company details include address, GSTIN, PAN, mobile and terms; challan series remain part of the challan workflow.
- Party details include tags, delivery locations with exactly one default when any exist, and optional job-worker capacity, alert days and tube-weight basis. The built-in `in-house` worker keeps its identity and job-worker tag.
- Color names may repeat for different parties. Party selection is optional, and a color can hold several recipes. Recipe quantities use grams per kg of yarn (implementation assumption); time uses minutes and temperature uses Celsius. Editing a recipe advances its version; prior recipe snapshots follow the History and recycle bin retention policy. Restoring a color advances changed recipe versions rather than reusing an old version number.
- Tare weights are stored in grams and entered in kg by default, with a grams switch. The average helper divides a measured total by its piece count. A name-only tare item can have no weight until completed; inactive or unweighed items cannot supply automatic tare.
- Changing a master name updates reference pickers; saved denier text and stock quantities remain unchanged. Master writes and full history snapshots commit together. Deletion remains unavailable pending the decision in `backlog.md`.

**Auth**

- Super Admin-controlled staff sign-in, login methods and channel rules: Section 8

**Roles and permissions**

- Super Admin is the original account creator and has full business, account and security access. Bind this identity through verified owner setup; never grant it to the first anonymous signup.
- Admin has the assigned business permissions, including editing/deleting saved entries within that scope. This role does not inherit Super Admin account or security controls. Both Super Admin and permitted Admins can edit/delete saved entries; Packers cannot.
- Packer uses the same app, sees packing only and can add packing entries
- Packer access covers every company within that packing role; there is no per-packer company-access assignment or selection setting. Further company-model and navigation changes are deferred in `backlog.md`.
- Super Admin adds all other accounts from Settings, grants business permissions and controls new staff sign-ins. Admins and Packers use the same approved staff login process; neither can self-register, enroll independent login methods or approve new sessions. Existing approved sessions follow Section 8's inactivity and revocation rules.
- Only Super Admin can grant/remove Admin access or manage account/security settings. Other Admins cannot promote users, manage authentication credentials or inherit Super Admin authority. Protect the sole Super Admin account from deletion, disabling or role removal that would leave no Super Admin. Implementation gap: `backlog.md` Security review.
- Super Admin can disable a staff account and revoke all its sessions; disabling blocks new sign-ins and further authenticated requests. Users can still revoke their own devices. Implementation gap: `backlog.md` Security review.
- Super Admin, a permitted Admin or a user granted challan permission selects packing entries into a challan
- Packer company access is defined above; the future company model and navigation remain deferred in `backlog.md`.

**History and recycle bin**

- Every record change appends a version rather than overwriting an earlier one. Change snapshots and their comparison evidence are retained for a rolling 30 days from the change timestamp, then permanently deleted.
- Only unexpired retained versions can be viewed or restored. Expired versions must be unavailable through the UI and API even if physical cleanup is behind; there is no older-version archive or exception retaining an expired baseline.
- The History action shows who changed the record, when and what changed. Compare the before/after values of a retained change; presentation and comparison modes are owned by `design.md` Section 4.
- A restore requires current permissions and stock validation, and creates a new change with a higher version number. Version identifiers never restart or get reused when old snapshots expire.
- This expiry applies to change/restore snapshots. Keep the current record, stock entries, completed transactions, movement lineage and current recipes; their business dates do not make them eligible for this history cleanup.
- Backend retention/counter/backfill code is implemented; comparison UI and full rollout verification remain in `backlog.md`. Physical cleanup is deployment-gated and no live data has been purged.
- Deleting moves the record to the Recycle bin route; nothing is erased immediately
- One bin across all companies: every deleted record appears there, and restoring returns it to the company it came from
- Deleting a stock entry takes its stock too — the batch leaves; restoring brings it back exactly
- Deleting never blocks anything — sequences keep counting past binned records, duplicate warnings ignore the bin, and a restore keeps the number it had
- The bin page offers restore only — nothing is purged by hand
- A record in the bin can be restored within 30 days; after 30 days it and its versions are purged for good
- Data: business tables get `deleted_at`; `history(id, entity, record_id, version, data, user_id, at, kind)` stores retained change versions (kind: create, edit, delete, restore). Database changes needed for retention and comparison evidence are tracked in `backlog.md`.

**Companies**

- Admin adds own companies from the company switcher (`+ Add company`, name only)
- Company navigation follows the Roles and permissions contract above; the packer stays within packing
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

**Job-work register and stock movements**

- Send and Receive have separate routes over one company-scoped register. Search covers worker, challan, lot, owner, denier and color; filters include worker and pending/completed status. Each send opens its dye batches, receipts and retained version history.
- The send form selects a factory raw/soft batch and preserves its owner and denier. Raw sends use kg; soft sends additionally record cones and split by the selected worker's capacity. Colors start empty; choosing one applies it to all batches unless individual colors are selected.
- Gross, tube/bag tare and manual less produce net kg. Tare selections and their gram weights are copied into the issued send. Partial capacity warns without blocking. The built-in in-house worker remains in its own dyeing flow.
- Issue and move stock in one transaction. Job-work numbers use company series `JW1`, followed by a dash and a running integer; no annual reset. Numbers are unique within the company, at most 16 characters, and are never reused. Retrying the same form submission returns the saved record without moving stock twice.
- Every dye batch has a source link and its own worker-held stock. Batch `kg` is its recorded incoming quantity; `allocated_kg` is the portion moved onward. Available stock is their difference. Raw receipt totals do not shrink when stock is sent. Allocations use integer grams and reconcile exactly across dye batches.
- Receive offers worker and open-send selection. Known cones determine the sent-weight portion covered by a partial return. For raw sends without known cones, a partial receipt asks for the sent kg it covers, separately from any actual returned kg. Received in full covers all remaining portions without declaring an unfinished row complete.
- Returned kg, cones and worker lot are optional on a full return. Without returned kg, stock carries the corresponding sent weight, labelled `Weight not supplied`; it is excluded from measured gain/loss. Reported kg may be higher or lower. Known tube-inclusive worker weights deduct the copied tube tare; unknown basis stays visibly labelled.
- Actual color defaults to plan and may differ with a visible flag. Each received row creates a separate factory-held dyed batch linked to its worker-held source. Outstanding cones/portions remain at the worker; received stock does not remain pending.
- Source rows and send rows are locked before checking availability; concurrent sends/receipts cannot over-allocate. Dates cannot precede their source entry/send. History snapshots and movements commit with the entry.
- Raw-entry edits/restores cannot reduce its kg below the already allocated quantity or change its owner/denier after allocation. Deletion still bins the remaining raw stock without deleting worker-held descendants. Restore reinstates the unallocated balance; source batch tombstones needed by movement history survive raw-entry expiry.
- Send details provide A5 Original and Duplicate challan output, with a summary/per-batch choice, company/worker details, tare, totals, terms and receiver signature. Print and Save as PDF use the host's print dialog; physical printing is owner-verified pending. Statutory fields/copies and the final print direction remain open owner decisions.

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
- Super Admin setup: staff accounts, roles, sign-in approval, security, SMS budget and Telegram link. Business setup such as challan types/series and operational alert limits follows granted business permissions.
- Tube, box and bag weights live in Tare items and are reachable from Settings
- Master entry pages remain their own routes; Settings links to them
- Presentation: `design.md` Sections 3 and 4

**Core**

- Stock changes only through entries
- Stock is never edited directly
- Changes append versions; history expiry follows History and recycle bin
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
- Auth: Super Admin uses TOTP plus Telegram or trusted-device approval; Admins and Packers use Super Admin-approved OTP/QR/manual staff-device codes. Optional isolated Pingram SMS; no passwords; email deferred. Turnstile is web-only. Transport, protection and limits: Section 8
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
- `DocumentPrintPlugin.kt` opens Android's print service for app-generated HTML in an isolated WebView with scripts, network and file access disabled. The shared adapter exposes the same print action through the browser dialog and Electron's isolated print window; documents use the job-work print contract in Part 1.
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

- TiDB Cloud Starter, MySQL-compatible Free instance; schema: `src/server/db/schema.ts` (21 tables — 7 auth + 14 business)
- Migrations: `drizzle/`; generation, application and export: `../../DEPLOY.md`
- Development starts with a fresh database; no D1 data is copied or deleted. The initial MySQL migration is for an empty database.
- Multi-statement invariants use awaited Drizzle transactions; every query uses the transaction handle and runs sequentially. Stock changes and history commit together; signup consumes the OTP and inserts the user together.
- Schema strings retain ISO UTC timestamps and date-only strings; weights remain JavaScript numbers. JSON snapshots and party tags remain serialized strings.
- Queries use Drizzle's MySQL builder. MySQL-compatible providers can reuse the schema and queries; another SQL dialect still needs schema and migration changes.
- Worker connections use the TiDB HTTP driver; its interactive transactions are marked experimental by the provider. Live transaction verification is required before production use.
- Local API development connects to a separate TiDB development database; there is no local D1 emulator. Setup and secret handling: `../../DEPLOY.md`.

**Tables**

- `users` — one row per person, mobile staff identifier, role, account status and permission version. Password authentication is removed. Controlled cutover and live verification remain in `backlog.md`.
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
- `colors` — shared party shades and current recipes serialized as JSON; retained color snapshots include the recipe revisions present at that change, including subsequently removed recipes
- `tare_items` — shared tube, box and bag weights in grams, with active/inactive state
- `batches` — raw, worker-held and dyed stock: lot, owner, holder, stage, denier, cones, incoming kg, allocated kg and supplied-weight flag
- `job_sends` / `job_receipts` — issued company-scoped sends and immutable returns, copied master/tare details, request hashes and complete snapshots; `job_sequences` allocates company `JW1` numbers
- `movements` — parent/child batch links with covered source kg, resulting stock kg, cone counts, entry and author
- `raw_entries` — the raw register: date, supplier, batch link, gross kg, supplier challan no
- `history` — retained change versions with full after snapshot and nullable `before_data` (legacy gap when absent); unique on entity/record/version, indexed by expiry. Durable allocation uses `history_version_counters`, independent of expiring snapshots. A checkpointed history/current-recipe backfill must complete before physical snapshot cleanup.

**7. API**

- Hono app mounts on `/api/*` in `src/server/index.ts`.
- Business web frontend and API use one public hostname: direct Static Assets for frontend files/navigation, and `/api` for backend operations. Keep this same-origin layout; a separate API hostname or proxy is not part of the selected plan. Electron and Android continue to use the configured API origin. API authorization remains server-enforced regardless of the URL layout.

**Rules**

- Responses: 200/201/204/304; errors `{ error: "<snake_code>" }` — shared codes in `packages/shared/src/errors.ts`, copy in `packages/app-core/src/errors.ts` (`friendlyError`)
- Errors: a global error handler logs and returns 500 without leaking internals
- Diagnostic requirement: retain sanitized failure reports for up to 30 days in a separate, capped Cloudflare D1 database, with the agent-investigation fields and grouped Telegram failure/recovery alerts specified in `backlog.md` Security review. Keep reports out of TiDB stock storage; full report access requires Super Admin authority. D1 account allowances remain shared with website inquiries, so bound rows, bytes, writes and cleanup as well as retention. Drop or shorten excess reports safely; logging failure must never block a stock save. The exact free budgets and failure behavior still need verification; provider log retention does not supply this history. Implementation is approved; verification is pending.
- Service status: a separate public Kataria Syntex status page, accessible without sign-in, must show D1-backed sanitized incident/outage history, observed availability and check/update times at a free `status.<account-subdomain>.workers.dev` hostname. Measure about every five minutes using scheduled Cloudflare checks, including both the business app (`apps/app`) and public website (`apps/web`). Page reachability must be distinguished from API/database or inquiry readiness; never treat a reachable homepage as proof that its backend works. Full diagnostics and business data remain private. Visual contract: [website design](../web/design.md) Section 8, including branding and operational information only, without contact or additional action buttons.
- Status accuracy: show missing/stale observations as unknown; no errors or no traffic does not prove uptime, and sampled checks do not prove continuous availability. Check timestamps describe actual observations, not when a visitor fetched the page. Cloudflare-only Telegram alerts and scheduled checks are selected; no external monitoring service is authorized. A shared Cloudflare failure can stop both measurement and live status updates. Budgets, probes and bounded history remain in `backlog.md`; local implementation is approved, with full integration and live verification outstanding.
- CORS: fixed allowlist — the Android shell origin `https://localhost`; no third-party origins
- Security headers: CSP, nosniff, DENY frame, no referrer, strict permissions policy (camera on for app origins — QR scan needs it)
- HTTP caching: Section 13
- Version gate: `src/server/lib/version-gate.ts`; `/api/auth/*` and `/api/health` stay reachable under a floor so the update UI and sign-in work
- Rate limits: per-route buckets on auth + OTP (JSON 429 with the code)
- Staff traffic safeguard: normal authenticated work has no small daily allowance. An abnormal API burst temporarily throttles only the affected device/session and sends a grouped Super Admin alert; volume alone must not automatically sign out the device or suspend the whole account. The local safeguard starts at an engineering default of 600 authenticated requests per device per minute, with one private alert per device per 15 minutes; these are unmeasured thresholds that require legitimate-workload verification before rollout. The bounded in-memory shield is best effort per Worker isolate, not an account-wide quota guarantee. Return a bounded retry delay and preserve forms; never hold a Worker open to slow a client or automatically replay stock writes. Keep sign-out available. Account quotas remain a shared availability limit.
- Efficiency requirement: combine related screen-loading reads where this reduces repeated requests and authentication checks; bound the work and response size and retain role checks for every returned dataset. Do not merge unrelated operations or automatically replay uncertain writes. Review and implementation plan: `backlog.md` Security review.
- List loading: enforce bounded server-side cursor batches with authorization, search, filters and stable sorting on every request. Load the next batch automatically near the scroll area's end; never fetch the full dataset merely to slice it in the client. Cursors must preserve account/company/permission scope, and aggregates must cover all matching records without returning all rows. Batch size is an internal choice, never a staff control.
- Stock-save requirement: write on a valid explicit save, not on ordinary field editing, searching or navigation; suppress unchanged/repeated submissions. One save intent must affect stock/history once even when its acknowledgement is lost. Reuse its operation identifier for an explicit retry and return the original result if already committed; changed payload under that identifier must not silently overwrite it. Reconcile an uncertain result without asking the user to guess whether stock was saved. Preserve the form and report pending confirmation or a retryable failure when the server cannot confirm; never report success prematurely. This does not authorize an offline queue or automatic write replay. Implementation is approved; lost-response verification remains tracked in `backlog.md`.
- Current receipt protocol: raw-material creation accepts optional `X-Operation-Id` (lowercase UUID) and `X-Operation-Created-At` (canonical UTC ISO timestamp). Both absent retains legacy behavior; partial or malformed headers return 400. A valid intent locks current user/device/session authority, then commits the receipt with stock and history in one transaction. Its normalized payload includes company scope. Exact replay returns the original `201 { entry }`; changed payload, timestamp or scope conflicts with 409. Intents older than 24 hours or more than one minute in the future are rejected. Android CORS permits these headers.
- Shared transport: `api(path, { operation })` accepts a validated `StockOperationReference` on POST/PUT/PATCH/DELETE and sends those fixed headers through browser/Android fetch and Electron IPC. Malformed references and metadata on read methods fail before transport, token or storage access. This layer never generates, refreshes, stores or retries an intent; the caller owns its lifetime. Existing calls without metadata keep their behavior. The raw-create form uses this option through its controller; other stock-form integration remains in `backlog.md`.
- Receipt lookup: `GET /api/raw-material/operations/:id` requires current business access and reads only the authenticated user's `raw-material.create` receipt. A committed receipt returns `{ status: "committed", scope, createdAt, result: { entry } }`; missing, pending or other-scope receipts return `{ status: "unknown" }`, which is not proof that a save failed. Receipt cleanup uses a bounded scheduled batch and a 30-day lifetime.
- Required expired-intent resolution, pending implementation: callers may supply the original canonical `createdAt` query parameter to the same lookup. Keep the existing query-free response contract. A matching committed receipt establishes success; wrong scope/time, pending or unreadable evidence cannot establish failure. Return `{ status: "not_saved", scope: "raw-material.create", id, createdAt }` only for an absent original reference strictly older than 24 hours plus one minute and strictly younger than 29 days, after acquiring the same current user/device/session authority locks as creation and making a current locked receipt read. Recheck the time window after acquiring the locks. This serializes against an admitted create before concluding that its expired reference cannot commit later. The one-minute and one-day retention margins are conservative engineering choices, not measured provider guarantees. Outside that window, retain `unknown` unless matching committed evidence exists. The resolver must not modify stock, receipts or history; clients must not infer failure from an ordinary missing receipt or automatically create a new intent. Durable recovery and client integration remain in `backlog.md`.
- Shared create controller: `packages/app-core/src/raw-create-save.ts` owns one raw-material create intent per form instance. A valid explicit `submit()` captures a synchronous `{ userId, companyId, permissionVersion, role }` context, normalizes the payload once and generates one reference. Concurrent or repeated submits share the original result. Transport failure, 5xx or malformed/mismatched success triggers at most one receipt GET; unknown or failed lookup stays `uncertain` with the intent preserved. A later rejection cannot establish that an earlier uncertain write failed. A confirmed result must match the submitted fields as well as its receipt scope and timestamp. `check()` is read-only; `retry()` reuses the original payload and reference and refuses conflict or expiry until reconciled. The uncertain state exposes that retry restriction after a failed reconciliation. A context change or `dispose()` invalidates the intent and suppresses late results. The new-receipt dialog is wired to this controller. Remaining acceptance checks, durable recovery and other stock writes are tracked in `backlog.md`.
- Create-form recovery: while a save is active or uncertain, keep its submitted fields intact and prevent dismissal from silently discarding its reference. Offer a read-only Check save status action and, when allowed, an explicit Retry original save action. Enter, reopening, online/visibility events and ordinary field changes must not send a replacement write. Only a verified committed result may show success, refresh the list and close the form. A definitive rejection of the first attempt may unlock correction; a rejection of a later retry cannot clear earlier uncertainty. Account/company/permission changes must clear old private form state and suppress late callbacks. Recovery across navigation, process restart and expired unresolved intents remains planned work in `backlog.md`; the current controller is memory-only.

**Routes (`src/server/routes/`)**

- `auth-public`, `auth-owner`, `auth-staff`, `auth-qr`, `auth-session`: controlled enrollment, owner TOTP/Telegram/device proofs, staff management, approval and sessions. Shared cookies and device metadata live in `auth-shared`.
- Password and independent OTP/lookup routes are removed. Server-controlled enrollment, TOTP credential storage and approval are implemented locally; coordinated client/native/runtime acceptance and migration remain in `backlog.md`.
- `companies` / `parties` / `qualities` — the reference lists: list + create
- `masters` — list, full-detail create/update, history and version restore for company, party, color, quality and tare item; business writes live in `src/server/modules/masters.ts`
- `raw-material` — the raw register: list per company, create with optional operation receipts and protected receipt lookup, update, delete, duplicate-challan check, history, version restore
- `job-work` — company stock/send list, issue send-out, receive full/partial returns and send history; transactions live in `src/server/modules/job-work.ts`
- `recycle-bin` — deleted records list and restore, excluding expired records immediately; bounded physical expiry runs only through scheduled maintenance, never a list/restore request
- `health` — `GET /api/health`

**8. Auth & security**

**Methods**

- Telegram automatically receives every issued delivery OTP and Super Admin-issued staff login code in the configured Super Admin's private chat, independently of SMS configuration, success or quota. This owner receipt/fallback is automatic, never a selectable staff delivery method. Do not notify authenticator TOTP seeds/codes or waiting-device claim secrets.
- Staff login codes require Super Admin issuance or approval for the selected account and pending device. This applies to Admins as well as Packers. Possession of a phone number or independently requested SMS must not bypass Super Admin control.
- A signed-in Super Admin can approve a staff QR request or issue a separate single-use staff login code. That device receives the selected staff identity and permissions, never the Super Admin's session or role. Manual codes bind the staff account, pending request and requesting device's claim proof.
- Optional SMS OTP through Pingram: keep all provider-specific sending in the existing `src/server/lib/pingram.ts` as one small, removable, SMS-only file with one minimal optional wiring point. No provider SDK, email sender, provider-specific session/business logic or notification framework. Verification, expiry, permissions and generic delivery budgets remain in the auth core. Disabling/removing the sender must leave Telegram, QR, TOTP and account records usable.
- Staff may request SMS only within a Super Admin-approved sign-in for the active account and pending device, using its stored mobile. Recheck authority, expiry and device proof on sends/resends. Use actual provider free credit, without a fixed app daily/monthly SMS quota; retain short-term cooldowns and verification-attempt controls. Exhausted, unconfigured or failed SMS falls back to the automatic Telegram owner receipt. Never offer a Send via Telegram action or a paid fallback; Super Admin sign-in/recovery proofs remain required.
- Email OTP is deferred; do not enable an email provider or assume a future Cloudflare launch will meet the free, domain-free requirement.
- Super Admin emergency recovery uses Telegram OTP only; no offline recovery codes. If Super Admin loses Telegram access, emergency recovery waits until that access is restored. This does not remove ordinary staff login methods. Implementation is approved; verification is pending.
- Web and Desktop: staff QR login requires approval from a signed-in Super Admin device
- Android: Super Admin approves staff QR requests through the shared flow; other users cannot approve new sessions
- No password creation, login, change or recovery. Remove the existing password implementation only after final plan approval; tracked in `backlog.md`.
- TOTP authenticators belong to Super Admin only. Other Admins and Packers have no TOTP enrollment, passwords or independently managed authentication secrets; they use approved staff QR/OTP/manual codes.
- New Super Admin sign-in requires TOTP plus either a Telegram-delivered code or approval from an already signed-in Super Admin device. Sensitive security changes require recent TOTP proof within the authorized session. Ordinary staff approval from a valid Super Admin session does not require TOTP every time. Never share Super Admin TOTP seeds or codes as staff credentials. Verified initial enrollment and the selected Telegram emergency recovery are separate controlled procedures; implementation is tracked in `backlog.md`.
- Verified owner setup starts only through the configured owner's private Telegram command and explicitly names the owner's original mobile account (or creates it for an empty database). A public registration or database row order cannot select Super Admin. A Telegram setup/recovery code permits time-limited authenticator enrollment on one waiting device; confirming its new authenticator activates the replacement. Recovery never requires the lost old authenticator. Keep the existing owner credentials usable until replacement confirmation, then revoke superseded owner sessions and pending grants.
- The security cutover keeps existing account records but requires Super Admin to approve their active status before business use. New accounts default to pending; only verified owner setup or an authenticated Super Admin can activate them. An old password or pre-cutover session must not activate a pending account.
- Web: Turnstile for signed-out business-app login; website inquiries keep their selected bot protection. Desktop: no Turnstile or challenge browser handoff. Android: no Turnstile or challenge browser handoff. Native sign-in still requires Super Admin-authorized proof; a platform header is not proof and must not unlock protected API operations. Web-only Turnstile does not protect every shared API entry point from scripted traffic.

**Rules**

- Session: opaque token in HttpOnly cookie (web) / `Authorization: Bearer` (native); renew during authenticated use and require sign-in after 30 days of inactivity. Super Admin revocation remains effective. Storage per shell: Section 5. Renewal writes are coalesced; live inactivity/revocation checks remain part of rollout acceptance.
- Admin/Packer role changes: keep that staff member's devices signed in through secure session renewal and immediately enforce the new server-side permissions. Old tokens, cached roles or an inactive device returning later must not preserve removed privileges. Refresh the UI and discard cached data no longer allowed for the role. Disabled accounts and revoked sessions must not renew; this continuity rule does not weaken Super Admin revocation. Renewal and concurrent-request handling require verification across all shells before release; implementation is approved; verification remains pending.
- Staff identifier: every later-added Admin and Packer requires a mobile number. Normalize with the existing E.164 phone rules and enforce uniqueness server-side. No username-only or email-only staff enrollment. The number identifies the account; it is not proof of authorization and does not require SMS delivery. Keep the selected Super Admin-approved Telegram/QR/manual-code methods; SMS remains optional.
- QR login: 10-min TTL codes in `qr_logins`; single-use CAS claim; the QR payload URL carries the request id only — never the code
- QR claim secret: the waiting device keeps a 32-byte secret; only its SHA-256 is stored and only the secret can claim — a screenshot or forwarded link is worthless
- QR approve proof: names the requesting device and target staff account; approval needs an authorized Super Admin session plus the code's last 4 characters typed off the waiting screen (or the full code typed in the app). Recheck account status and approval authority when granting/claiming; never copy the Super Admin identity to the staff device. A forwarded link alone cannot approve.
- Initial auth safeguards: 30 QR starts per IP per 15 minutes across isolates; 10 public enrollment requests per IP per 15 minutes; a bounded isolate shield permits 180 auth requests per IP per minute. These are engineering defaults requiring shared-network measurements, not daily limits on signed-in business work.
- Polling requires a signed ten-minute ticket bound to request, installation and private claim secret before SQL. The isolate poll shield permits 90 polls per request/IP per minute; Super Admin approvals permit 60 per fifteen minutes across isolates. The client pauses when hidden/offline and backs off failures. The random request-code space is about 2^79.
- OTP: 6-digit code, valid 5 min, 3 verify attempts per code (CAS update)
- Staff manual/SMS resend: thirty-second cooldown on the approved request; rejected, expired or stale approval cannot send.
- Staff optional SMS requests: five per approved request per hour, plus cooldown and attempt controls. Owner setup/login proof endpoints have durable short guess budgets; recent-session TOTP confirmation permits ten attempts per fifteen minutes. There is no app-owned daily/monthly SMS allowance; actual provider free credit governs delivery.
- Optional SMS delivery: Pingram API — `https://api.eu.pingram.io` (worker secret `PINGRAM_API_KEY`); Telegram delivery must be independent of that key and provider success
- Delivery responses distinguish delivered, uncertain and failed/unavailable results. Never retry uncertain delivery automatically or invalidate an already issued code solely because acknowledgement was lost. Provider errors are sanitized.
- Telegram automatically receives every issued sign-in, authorized-registration and resend OTP, plus sign-in/security events and grouped operational failure/recovery updates. Never log codes or offer a Telegram delivery selector. Delivery failures must be explicit and bounded; a failed owner copy does not undo successful SMS.
- SMS can succeed when the Telegram copy fails; report that copy failure without undoing successful SMS delivery
- Automatic Telegram OTP delivery must work without SMS success, a Pingram key or SMS credit
- SMS follows approved staff/device context and actual provider free allowance, with no fixed app message quota or paid fallback. Keep short-term abuse controls and never blindly retry an uncertain provider send. SMS exhaustion does not disable independent automatic Telegram delivery, QR or TOTP.
- Expired authentication requests and stale budget rows are deleted only in scheduled indexed batches. Private diagnostics have a thirty-day ceiling; expired codes never remain valid.
- Registration controls: retain registration on/off and the Create Account/Sign In flows. Registration Off blocks the public Create Account enrollment path, but Super Admin can still add staff through the authenticated staff-management flow. Existing accounts can still sign in and keep their valid sessions. Registration On does not bypass Super Admin authority or automatically grant business access. Do not remove these controls during auth work.
- SMS and registration: Registration Off must not disable SMS login for an existing, active staff account with Super Admin-approved account/device context. Registration On permits only the controlled account-creation flow above; it does not authorize unsolicited SMS to arbitrary numbers or remove Super Admin approval. Authenticated Super Admin staff creation remains available in either state, followed by that staff member's approved login.
- Public Create Account creates only a named waiting request while registration is On. Super Admin separately creates or activates the mobile staff account and approves that device. A global switch or code alone never creates an authorized account.
- Enrollment and login grants require server-side authorization, an active target account and atomic, expiring, single-use proof consumption. Assign only the role granted by Super Admin; a code must never promote the recipient or create Super Admin authority.
- Telegram control: configured Super Admin numeric ID only, private chats only; webhook secret header required
- Native credential storage: Section 5
- Framing: the SPA document sends `X-Frame-Options: DENY` and `frame-ancestors 'none'` on web and desktop — the approve screen must not be clickjacked
- Desktop logout: wipes native keychain + cached session snapshot; requests omit credentials so no session cookie is ever stored
- Devices management: `/devices` lists active sessions with the current-session marker and per-device revoke. A permission refresh for the same account must not discard its device-list response; logout, account changes and a new session must reject late responses from the previous session.

**Flow**

- `/auth` → mobile staff sign-in or Super Admin sign-in. `/api/auth/config` supplies public registration/challenge configuration; `/qr/start` creates a generic waiting request. There is no public account-existence lookup.
- Existing staff member, including an Admin: Super Admin authorizes the pending sign-in through Telegram OTP, approved QR, an app-issued staff/device code or optional SMS delivery.
- New staff member: Super Admin adds the account with its required mobile number and assigned role before authorizing sign-in. Enforce Super Admin authority on the private staff-creation path even while public registration is off; a client-supplied flag cannot grant this exception. Keep the public Create Account flow gated separately; public `/api/auth/signup` must not create an account without the required authority.
- Staff session creation atomically rechecks the target account, authorizing Super Admin and proof; it issues the target's own permissions and records the approving Super Admin separately.
- Signed-in users can view and revoke their devices. Super Admin controls staff enrollment and approval; other users cannot add independent login methods or approve a new device.
- Device approval offers QR scanning and full-code entry. Scanning opens a full-screen camera with a marked scan area, then shows the requesting device and account and asks for the last four code characters. Full-code entry accepts pasted codes with or without separators. Both paths require an explicit approval action.
- Telegram webhook → owner-only private commands with a secret header. `/setup MOBILE` explicitly selects the original account or creates a pending account only in an empty database; `/recover` stages replacement authority for that same owner. Fresh command metadata suppresses duplicates/reordering; setup/recovery grants last five minutes. Registration commands change public requests only.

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
- Search, filters and sorting apply to all matching authorized records on the server, including records not loaded yet. Changing criteria starts a fresh cursor sequence; raw-material criteria reset when switching company and both registers reset on leaving the page. Phone cards and wide tables share the result set and ordering without changing saved data.
- Counts and raw-material net totals cover all matching records, including those not loaded yet. Business-app lists load automatically as staff scroll. Never show record-count selectors such as 25/50/100, page numbers, Previous/Next page controls or a routine Load more action in any shell. Keep existing rows, scroll position and drafts on a next-batch failure; show an inline retry and loading/end state. Active filters can be removed individually or cleared together; Clear all resets search and filters.
- Raw-entry create/edit is one shared form; new entries require an active company
- Home shows the active company's received net weight, receipt count, supplier count and latest five receipts; its New entry action opens the shared receipt form
- A recent receipt links to `/raw-material?entry=<id>`; fetch that authorized record directly if it is outside the loaded scroll window, open it and consume the query parameter. Never load every preceding batch just to resolve the link.
- Input below 0.001kg is rejected before save; stock precision: Part 1 Core
- Raw-receipt validation is shared by the API and sample-data server: real calendar dates, trimmed identifiers, a minimum of 0.001 kg and rounding to three decimals. Impossible dates and whitespace-only identifiers are rejected.
- Duplicate-challan and history responses only update the request that is still current

**UI implementation**

- Tailwind and app-owned components; Base UI handles accessible interactive primitives
- Selected loading direction: TanStack Query manages server reads and bounded infinite queries; TanStack Virtual keeps long tables/cards efficient. Keep one shared React implementation for all shells, existing app-owned styling and Zustand for UI state. These libraries are not installed yet; implementation and cache acceptance remain in `backlog.md`.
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
- `PINGRAM_API_KEY` — optional SMS sender credential; `PINGRAM_FREE_ONLY=true` confirms a verified free-only account before enabling SMS. Missing/false configuration leaves automatic Telegram delivery available.
- `TOTP_ENCRYPTION_KEY` — canonical base64url thirty-two-byte Worker secret, outside TiDB. It encrypts owner seeds; HKDF derives a separately scoped login-ticket key.
- `TURNSTILE_SITE_KEY` / `TURNSTILE_SECRET_KEY` — browser-only app admission configuration. The public key is served by auth configuration; the secret remains in the Worker.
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
- The owner reports existing R2 use. Review its actual account usage and free-budget safeguards before deployment; no new subscription, paid tier or overage spending is authorized. Release budget evidence and the current retention recommendation: `../../SECURITY-REVIEW.md` S16 and `backlog.md` Security review.
- Owner reports roughly 10–14 free India SMS per month in the current Pingram setup; this is an estimate, not an app limit. Use actual remaining provider free credit so increased allowance needs no local count change. Verify free-only account behavior without paid fallback; no dashboard or credentials have been inspected.
- Published Pingram pricing uses a shared recurring credit budget and destination-specific per-segment SMS rates. Other account use and message segmentation can reduce the remaining SMS count; this app's selected sender is SMS-only, with no email integration. [Pricing](https://www.pingram.io/pricing).
- Pingram is owner-selected as an optional, easily removable sender. Account suitability, delivery and free-budget behavior remain setup checks; never replace it or add another service without the owner.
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
- Selected update-security requirement: app-owned signed release metadata binds each version, platform/architecture, artifact path, size and cryptographic digest. Native update paths must verify the signature against a public key shipped in the trusted app, then verify the downloaded artifact before installing or launching it. Keep private signing access separate from release-storage credentials. No paid certificate, signing service or added host is selected; exact protocol, key lifecycle and per-shell enforcement remain in `backlog.md`.
- This preserves Android package signing and does not establish OS-recognized publisher trust for unsigned desktop installers. A first trusted installation and compatible rollout to existing clients are required; a key downloaded with untrusted metadata cannot establish that trust.

**Release operations**

- Pipeline graph, signing, publication, cleanup and release guard: `../../DEPLOY.md`

**13. Caching**

- HTTP static: `public/_headers` (deployed into `dist/` by Vite) — `index.html` + unhashed files `max-age=0, must-revalidate`; hashed `/assets/*` `max-age=31536000, immutable`
- HTTP API + releases: `src/server/index.ts` middleware · `lib/releases.ts` — every `/api/*` response `Cache-Control: no-store`; release manifests `max-age=60`; versioned artifacts `immutable`
- Client data: `packages/app-core/src/data-caches.ts` — registered client caches (`invalidateDataCaches`) + cached auth user snapshot (`clearSessionCache`) wiped on logout/401/account switch
- Client data is keyed by account; refetch on mount, including stale-while-revalidate views
- Masters lists fetch on each visit and refresh; their page state is discarded on leaving or changing lists. The reference store refreshes on Masters visits and accepts saved records immediately, preserving the active company. Account resets discard in-flight reference responses and clear the store.
- Job-work lists refetch on visits, company changes, refresh and successful saves; late replies cannot cross company/account boundaries. Send tare picks are remembered in memory per denier for the current account session and wiped by the registered account-reset event.
- A cached profile is identity display only; it never enables offline work
- Every added cache declares its TTL, version key or explicit wipe event
- Selected TanStack cache contract: in-memory query keys include account, effective permission revision, company where applicable, dataset and search/filter/sort or record identity. Cancel in-flight work and clear private query data on logout, 401, account change or revocation; retire old permission-scoped data on role changes before rendering renewed permissions. Confirmed saves invalidate affected lists, summaries and detail/history reads.
- Bound infinite-query page retention and rendered rows while preserving the visible scroll anchor and allowing earlier results to be fetched again. Avoid refetching every previously visited batch on focus/reconnect; deduplicate overlapping reads and stop next-batch requests at the end, while hidden or offline. Never persist private query data, queue offline mutations or automatically retry stock writes. Exact memory/freshness/retry settings need measurements in the final plan.
- History query data must also expire at each change's retention deadline: remove expired cached versions and comparison values, clear an expired selection and revalidate restore eligibility on the server. Account-reset events alone cannot enforce the retention window.
- History comparison preference: a versioned device display preference `ks-history-layout.v1` may retain only `side-by-side` or `stacked`, with no record data. It persists across sign-out like theme; initial defaults and presentation belong to `design.md`.
- Device presentation preference: `src/main/store/shell.ts` stores the sidebar choice under `ks-sidebar.v1`; only `expanded` or `rail` is accepted. It contains no account data and persists across sign-out, like the theme choice.

**14. Dev & test**

- `bun run test:all` at the repository root runs all business-app automated tests. First install the browser with `bunx playwright install chromium` from `apps/app`.
- `bun run test` runs Bun unit tests and API/database contract tests. `bun run test:coverage` also writes JUnit results to `test-results/unit.xml` and LCOV to `coverage/lcov.info` inside `apps/app`.
- `bun run test:e2e` runs Playwright browser tests; `bun run test:e2e:headed` and `bun run test:report` from `apps/app` open the browser runner and saved HTML report. `test:ui` remains an alias for the browser suite; `test:db` runs just database contracts.

| Layer              | Coverage                                                                                                                                                                                                                           | Boundary                                                                                                                      |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Unit               | Receipt validation and precision, register search/filter/sort, update versions, QR input, session cache, account isolation, API transport, reachability, recipes, camera geometry and job-work allocation                          | In-memory fixtures and adapter storage; web, Android and Electron transports                                                  |
| API                | Real Hono route authentication, version floors, malformed JSON, Android CORS, security/cache headers and installer byte ranges                                                                                                     | No live database, OTP sender or R2 account                                                                                    |
| Database contracts | Real Drizzle/TiDB HTTP driver, stock/history commit and rollback, auth claims, registration and strict rate budgets                                                                                                                | Scripted driver responses; live locking and concurrency are not established                                                   |
| Browser            | OTP success/error and registration closure; receipt create/edit/history/delete/bin restore; validation, pending/failed saves, connectivity loss/recovery; masters, devices, job work, navigation, overlays and responsive controls | Chromium at 1440×900, 390×844 and 320×740; light/dark, skins, keyboard/focus, reduced motion and enlarged text where relevant |

- Browser tests use the local-only demo mode, never a production database. Every stateful journey gets its own sample API instance. Auth/connectivity and receipt journey fixtures also reject external requests and uncaught page errors. OTP browser responses are synthetic and never send real messages.
- Playwright forbids focused tests in CI. One diagnostic retry is allowed, but a flaky pass still fails CI. Failure screenshots and traces and HTML/JUnit reports are generated automatically. Pipeline gates, evidence retention and native build checks: [DEPLOY.md](../../DEPLOY.md) Section 4.
- Coverage reports describe loaded modules exercised by Bun; they are not an exhaustive app-wide coverage percentage or proof of browser/native behavior. No arbitrary percentage target substitutes for business assertions. New business behavior needs appropriate regression tests.
- Live TiDB correctness and native device acceptance remain separate: [backlog.md](backlog.md) TiDB launch work and Planned implementation. Physical Android layout, camera, install, motion and printer behavior are owner-verified pending.
- Local workerd verifies — `/api/health`, SPA serving, JSON 404s, migrations
- Authentication tests follow the short-term proof/send limits in Section 8; there is no app daily/monthly SMS count.
- QR login needs a second signed-in device (any camera) to approve; the approver types the last 4 characters of the code shown on the waiting screen
- Dev logs (`api*.log`) are throwaway and gitignored — never commit them
