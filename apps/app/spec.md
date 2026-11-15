# Business app reference

## Rebuild status: confirmed areas approved for implementation

- **Implementation authority:** the owner has requested implementation of agreed authentication and clear stock, job-work and QC/redye requirements while discussion continues. Build confirmed parts now; ask grouped MCQs when a missing business rule blocks a dependent change, and continue independent work. Unreviewed requirements are not approved. No commit, deployment, live-account setup or live-data operation is authorized by this request.
- **Fresh development app:** there is no real business data. The rebuild has no backward-compatibility requirement for old code, clients or test records; this does not authorize immediate deletion of test data.
- **Source of intent:** only the confirmed requirements below are the rebuild contract. The rejected specification is retained separately as unreviewed implementation inventory, never as proof of intended behavior.

## Confirmed rebuild requirements

### Reading guide

- **Confirmed:** an agreed requirement. **Open:** a decision or detail still to resolve. **Deferred:** revisit later. **Current code:** verified implementation, which can disagree with the requirements.
- Read one topic at a time: its rules, decision/limit table where needed, then its Mermaid map. The text and maps are paired views of the same requirements in this file; update both together.
- Browser view: open [spec.html](spec.html) from the repo. It is generated from these topics, with embedded diagrams for offline reading. Regeneration and freshness checks are documented in the [repo README](../../README.md#business-app-documentation).
- The maps cover the decisions established so far. Work-screen names, exact stock calculations and the complete business flow are still under discussion; a map is not proof that a feature is implemented.
- Jump to: [app structure](#app-structure-and-hosting), [business scope](#business-scope-and-firms), [stock journeys](#flexible-stock-and-processing), [raw yarn and PVC cones](#raw-yarn-pvc-cones-and-dyeing), [worker balances](#worker-return-balances), [physical stock checks](#physical-stock-checks-and-retained-evidence), [QC and redyeing](#qc-failed-yarn-and-redyeing), [Kanban and lists](#kanban-lists-and-orders), [staff accounts](#staff-accounts-and-work-permissions), [OTP sign-in](#authentication---staff-otps), [staying signed in](#staying-signed-in-and-staff-access), [owner access](#owner-access-and-recovery), [Telegram](#telegram), [shared documents](#shared-documents), [deferred delivery](#deferred-email-and-sms).
- Open questions, discussion coverage and implementation gaps: [backlog](backlog.md#rebuild-requirements-discussion-active). UI values: [design](design.md). Operations/secrets: [deployment guide](../../DEPLOY.md).

### App structure and hosting

- **Budget:** $0 upfront and ongoing, including domains. Use free hostnames; no payment/billing setup, paid fallback or overages. Hosting must protect business operations; it cannot promise uninterrupted availability.
- **Hosting:** Cloudflare Workers Free, in the same account as the public business website, with separate projects. They still share account allowances. Actual capacity and provider-limit checks remain in the backlog.
- **Selected technical layout:** one app Worker for frontend assets and the business API under /api; owner management inside the authenticated app. A separate restricted document-sharing Worker is the proposed implementation of document links. These connections are a design, not a live deployment.
- **Business data:** one TiDB database is authoritative. Business operations need both Cloudflare and TiDB online. No offline stock-write queue. Concurrency and uncertain saves still need explicit handling.
- **Other data:** website inquiries use separate D1 storage, outside the stock database, under the provider baseline in [AGENTS.md](../../AGENTS.md) Section 4.2.
- **Shells:** one shared app for web, Electron on office/remote PCs and Capacitor Android on phones; authorized work can happen away from the factory. No iOS. A device is not classified as shared or personal for sign-in.
- **Visual continuity:** retain the current app design. Improvements and new fields/screens must use its established components, tokens and layouts consistently; this rebuild does not authorize a visual redesign.
- **Planning load:** the owner reports about 10 users now and anticipates 50 or more in a few years. These are planning inputs, not measured traffic.
- **Discovery:** authenticate private business data and exclude app pages from search indexing. Noindex is crawler guidance, not access control or a guarantee against discovery. Public website SEO/AI-crawler intent is owned by [website reference Section 7](../web/APP.md).

```mermaid
flowchart TB
  People["Owner and staff"] --> Shells["Web / Electron / Android: one shared app"]
  Shells --> App["Private business app"]
  App --> Management["Owner-only management"]
  App --> Work["Staff work allowed by role; screens still being defined"]
  Management --> API["Business API: same app Worker, proposed layout"]
  Work --> API
  API --> TiDB["One TiDB business database; online operations only"]
  API <--> Bot["Telegram: codes, administration and diagnostics"]
  Website["Separate public website: searchable"] --> D1["Separate inquiry D1"]
  Sharing["Separate restricted document Worker: proposed layout"] --> Documents["Only explicitly shared business documents"]
  Account["Same Cloudflare account; separate projects; shared allowances"] -.-> App
  Account -.-> Website
  Account -.-> Sharing
```

### Page workflows and small popups

- **Confirmed scope:** improve the existing shared business app's UI and UX across web, Electron and Android. Keep the accepted visual identity; use consistent controls, action placement, plain copy and shared motion. This authorizes presentation and usability fixes, not new business rules, commits, releases or live-data changes.
- **Dedicated work pages:** receipts, stock checks/corrections, job-work sends and arrivals, record details/history, reference-record editing and staff/role editing use dedicated pages when they contain substantial data or many controls. Replace the previous page's visible content inside the shell; a fullscreen modal with a scrim or focus trap is not a work page. Keep related sections together without repeated information or nested box stacks.
- **Small popups:** confirmations and short choices may use a popup with at most four simple actions/options. Substantial data entry and longer independent option lists use a page. A field's attached searchable record suggestions, calendars and date-range presets remain focused field controls, including date presets with more than four choices; they do not host multi-section work forms.
- **Navigation:** each work page has a clear heading and Back action. Browser/Android Back returns through the current task before leaving its register. Returning preserves the register's search, filters and scroll when it remains mounted. Keep the shell and current wide tab; do not create another tab automatically. A nested page returns to its immediate parent with its draft intact.
- **Save safety:** validation and failed requests retain the draft. Pending and uncertain stock saves retain their existing reconciliation controls and prevent Back, tab close, company changes or other navigation from discarding the unresolved operation. A resize reflows the fields but keeps the current form/controller mounted until the save is resolved; the shell can then change presentation. A presentation change never resubmits a write.
- **Settings exception:** `/settings` opens a large floating window on wide layouts and a full-screen Settings view on phone layouts. Sections share the same saved values and URL navigation. Closing the wide window returns to the retained workspace; direct visits have a safe permitted-page fallback. Detailed staff/role management still opens dedicated work pages outside the window, with Back returning to the retained Settings section. Pending and uncertain saves keep the same navigation protection.
- **Implementation status:** migration and verification are tracked in [backlog.md](backlog.md). Exact geometry, control alignment and animation values belong to [design.md](design.md).

```mermaid
flowchart TD
  Start["Open an action"] --> Exception{"Settings or date control?"}
  Exception -->|Settings| Settings["Wide: large window; phone: full-screen Settings"]
  Exception -->|Calendar or date presets| Date["Normal field popup or island"]
  Exception -->|Neither| Size{"Substantial form or option-heavy task?"}
  Settings -->|Detailed staff or role task| Page
  Size -->|Yes| Page["Dedicated work page within the same shell/tab"]
  Size -->|No| Short{"Confirmation or at most four short choices?"}
  Short -->|Yes| Popup["Small popup with accessible dismissal"]
  Short -->|No| Page
  Page --> Edit["Work with labelled fields and one primary action"]
  Edit --> Save{"Save outcome"}
  Save -->|Confirmed| Return["Return to parent; refresh affected records"]
  Save -->|Rejected| Draft["Keep draft and inline errors"]
  Save -->|Pending or uncertain| Retain["Keep task/controller and original save reference across resizing; prevent destructive navigation"]
  Retain --> Check["Check status or explicitly retry original save"]
  Check --> Save
  Page --> Back["Back returns to immediate parent and retained context"]
```

### Work tabs on wide layouts

- **Confirmed presentation:** Chrome-style work tabs on wide PC and web layouts. Phone layouts have no work-tab strip and keep their current navigation. Android keeps its existing navigation, including on wide screens.
- **Title-bar row:** tabs start immediately at the sidebar's right edge and use the content title bar, aligned with the sidebar's top company control. There is no strip above the sidebar and no company/breadcrumb block before the tabs. Clear separators distinguish neighbouring tabs. Respect native window controls and drag regions; never overlap labels or the full content heading.
- **Single-page workspace:** split view is removed. Keep one tab row and one visible page; no split/separate actions, grouped tabs, second pane, resize divider or split state remain. This does not change stock or processing split operations elsewhere in the business app.
- **Connected active tab:** follow the latest owner image: the selected tab has rounded upper corners and an open lower edge that visually joins the page surface. Its fill matches that surface, and the header divider must not cross under it. Inactive tabs stay distinguishable on the title-bar surface. Keep the current app colours; do not copy browser navigation/address controls.
- **Thin title bar:** retain the 40px wide tab-row height (44px coarse pointer), aligned to the top with no unused space above tabs. + sits directly after the last tab or scrollable tab area. The sidebar company row and native drag region use the same height; caption controls remain clear.
- **Company / page controls:** company selection lives at the top of the sidebar, with its full name when expanded and an accessible compact trigger in rail mode. No duplicate company picker is shown in the content title bar. Page switching remains available through + and sidebar search without reserving a breadcrumb block before the tabs. The full content page heading remains below the title bar.
- **Navigation in a tab:** sidebar links and ordinary page search replace the page in the current tab, keeping its position and leaving other tabs alone. They never create another work tab. A tab has its own identity, independent of its current page; navigating to a page already open elsewhere still uses the current tab. Browser Back/Forward follows URLs within the current tab without creating another work tab.
- **New tabs and closing:** + opens the page picker; choosing a permitted work page creates a new tab, including another copy of an already open page. Cancelling the picker creates nothing. Tabs can be selected, closed and reordered. Closing an active tab selects its right neighbour, then its left; closing the final tab opens the first permitted work page. Closing and reopening a page starts fresh local page state. Settings stays outside the tab list, following its window/full-screen exception above.
- **Retained work:** each open tab keeps its page state, search/filter picks and scroll position while switching tabs. Replacing that tab's page starts the destination's local page state; other tabs retain theirs. Dedicated task pages follow Page workflows and small popups above. A visible confirmation must be finished or dismissed before changing pages, switching or closing tabs, preserving existing uncertain-save protections. No automatic save is caused by tab navigation.
- **Lifetime and access:** tabs are in-memory UI state, not browser tabs or new windows. Reloading or switching between phone/wide presentations starts from the current URL; closing a tab discards its local page state. Signing out or changing account, firm or work permissions clears the workspace. Tabs never grant access beyond the current role. Background tab effects pause; existing page loaders refresh their data when resumed.
- **Keyboard:** each tab has a labelled close action. Arrow keys, Home and End navigate the tab strip; Enter/Space activates a tab. Browser Ctrl+T/Ctrl+W remain browser shortcuts. Long strips scroll horizontally without widening the page.
- **Keyboard additions:** Delete closes the focused tab. Alt+Shift+Left/Right reorders it. Company selection and the page picker are keyboard accessible.

```mermaid
flowchart TB
  Layout{"Wide PC or web layout?"} -->|No| Single["Current single-page navigation; no work tabs"]
  Layout -->|Yes| Open{"Navigation action"}
  Open -->|Sidebar, ordinary search or Back/Forward| Current["Replace the current tab's page; retain other tabs"]
  Open -->|+ picker choice| New["Create another tab; cancel creates nothing"]
  Current --> Allowed{"Page permitted by current role?"}
  New --> Allowed
  Allowed -->|Yes| Select["Show the selected tab's page"]
  Allowed -->|No| Denied["Keep permitted workspace"]
  Select --> Work["One tab row; selected tab joins its page surface; + beside last tab"]
  Work --> Keep["Retain per-tab page state and scroll; no split UI"]
  Work --> Dialog{"Visible dialog still open?"}
  Dialog -->|Yes| Finish["Finish or dismiss dialog before tab changes"]
  Dialog -->|No| Change["Switch, close or reorder tabs"]
  Change --> Work
  Reset["Reload, phone/wide switch, sign out, account, firm or permission change"] --> Clear["Clear retained workspace; recheck access"]
```

### Business scope and firms

- **Current scope:** stock, processing and challans. No prices, job-work charges, invoicing, payments or accounting now. Revisit monetary features only if the owner needs them later.
- **Own firms:** start with one and provide Add firm for later. Do not require multiple-firm setup. All firms remain in the one selected business database.
- **Delegated UX choice:** automatically use the sole firm without a selection prompt. The company control identifies the active firm and allows choosing another when needed. Company-specific stock boundaries, shared information and inter-firm movement rules remain open.
- **Yarn ownership:** track both the business's yarn and customer-owned yarn handled for processing. The actual ownership/custody and receipt/dispatch rules still need discussion.

```mermaid
flowchart TB
  Scope["Current app: stock, processing, challans"] --> Firm["Start with one own firm; select it automatically"]
  Firm --> Add["Add another own firm when needed"]
  Scope --> Ours["Our business's yarn"]
  Scope --> Customer["Customer-owned yarn"]
  Scope -.-> Money["Deferred: money features, only if later requested"]
  Add -.-> Boundaries["Open: firm boundaries and shared information"]
```

### Flexible stock and processing

- **Routes are flexible:** own yarn may be traded unchanged or processed before sale; these examples are not an exhaustive route list. Do not impose the rejected specification's compulsory stage sequence.
- **Any process may happen inside or outside:** this includes soft-cone winding, dyeing, final-cone winding and packing. A worker may do the whole process or only part of it.
- **Direct physical delivery:** raw material may go from the supplier directly to the job worker without visiting the factory. How the app records its documents and balances remains to be discussed.
- **Split responsibility example:** a worker processes yarn through final coning and the business does packing. This confirms a possible division of work, not every intermediate entry or quantity calculation.
- **Soft entry is optional for the stated send flow:** after recording 500 kg raw material, the owner must be able to send it directly to a job worker without first entering soft production. The owner describes the usual convention as "raw equals soft."
- **Physical work versus entry:** the owner does not record raw-to-soft conversion in this app. Winding onto PVC is process context, not a required stock-entry workflow. Raw material can be sent to a worker directly. Do not invent a soft-production record, duplicate the yarn balance or block a send because winding was not separately entered.
- **Lots in a run:** source lots may stay physically separate or be physically mixed. Preserve the links to every original source lot in either case; combining yarn must not erase its origin or duplicate its quantity. When same-owner lots physically mix, record one actual output linked to the input lots. For 100 kg from A plus 50 kg from B producing 148 kg, retain those inputs and the combined 148 kg output; do not invent a per-source split of the 2 kg difference.
- **Unweighed input contributions:** same-owner portions may be mixed even when only the combined yarn has been weighed. Save the combined measured kg and all source links. Each unmeasured input contribution and source remainder stays unknown until measured; do not split the combined kg proportionally or require separate input weighing as a prerequisite.
- **Owners in a run:** different owners' yarn may share processing, but each owner's yarn and quantities must stay separate. A shared run is not permission to physically mix customers' stock or silently transfer ownership.
- **Worker-to-worker transfer:** record one direct transfer from worker A to worker B, preserving source links and ownership. Track dispatch and receipt within that transfer: yarn that has left A but has not reached B is in transit, not simultaneously held by either worker. Reduce A's pending stock at dispatch and open B's held balance on receipt. If B has already received it, allow saving both events together. Do not invent a factory receipt/send. Transfer documents, measurements and in-transit discrepancies remain to discuss.
- **Other exceptions:** detailed partial/split operations and other rework still need cases. Redyeing itself is confirmed. A confirmed ordinary case is not blanket approval of every exception.

This map shows the owner's examples. Its arrows are possible routes, not a compulsory sequence. Quantities after processing and final dispatch destinations are not yet specified.

```mermaid
flowchart TB
  Supplier["Supplier"] --> Factory["Raw material reaches our factory"]
  Supplier --> Direct["Raw material delivered directly to a job worker"]
  Factory --> Example["Example: record 500 kg raw"]
  Example --> Send["Send to worker directly; no required soft entry"]
  Send --> Worker["Worker performs agreed processes"]
  Direct --> Worker
  Worker --> Whole["Worker does whole process, including packing"]
  Worker --> Part["Worker does part; example: through final coning"]
  Part --> Packing["We do packing"]
  Factory --> Inside["Processing at our factory is also possible"]
  Meaning["PVC winding is physical context; no raw-to-soft app record or duplicate stock"] -.-> Send
  Worker --> Lots["Lots may stay separate or mix; retain all original source links"]
  Lots --> Mixed["Same-owner physical mix: one measured output; no invented per-source loss"]
  Mixed --> UnknownInputs["Only combined kg known? Keep each input contribution and source remainder unknown"]
  Worker --> Owners["Shared run across owners: yarn and quantities stay separate"]
  Worker --> Transfer["Direct worker A to B: one transfer; preserve source and owner"]
  Transfer --> Transit["Dispatch reduces A; yarn stays in transit until B receives it"]
  Transit --> Received["Receipt opens B's held balance; save dispatch + receipt together if already received"]
  Exceptions["Open: transfer evidence, detailed splits and other rework"] -.-> Worker
```

### Raw yarn, PVC cones and dyeing

**The owner's physical story:** the business buys its own raw yarn, or a party supplies yarn for job work. Processing may be performed by the business or assigned to another job worker. The work can be divided between locations as already described under flexible processing.

| Part of the usual route | Owner-confirmed description                                                    | Boundary or clarification                                                                        |
| ----------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| Incoming raw yarn       | Generally supplied on large cones; around 3 kg or more was given as an example | An example, not a minimum cone weight or mandatory receipt size; document weight basis varies    |
| Preparation for dyeing  | Rewind yarn into smaller cones on plastic tubes called PVC locally             | Keep PVC as the shop term; do not infer a chemical specification or fixed tube/tare weight       |
| Small-cone size         | Around 1000–1500 grams per cone in the usual example                           | Not a required size or conversion ratio; do not infer yarn-only weight or a standard tube weight |
| Next operation          | The usual described route continues to dyeing                                  | This physical example is not a compulsory app-entry sequence                                     |
| Repeated dyeing         | Redyeing also happens                                                          | Track failed cones and actual shade; good returns become usable, failed returns remain separate  |

- **PVC terminology:** the business winds yarn onto plastic tubes; it does not manufacture the PVC tubes. The owner calls this winding soft because yarn can then be dyed in hot water; paper tubes are unsuitable for the owner's described process. This does not create a compulsory raw-to-soft entry.
- **Flexible intake:** receive whatever yarn actually arrives, including purchased or customer-owned material and old/already-dyed yarn for redyeing. Optional information can include sender, supplier lot, challan reference, printed box details, yarn description and manual notes. Do not force a different form or toggle for each possible route or reject a receipt just because a lot/challan reference is missing. Require only the identity/ownership and quantity information needed for safe stock records.
- **Sender meaning:** choosing a receipt sender does not change yarn ownership or automatically classify that party as a commercial supplier. A customer, worker or another recorded party may be the sender; preserve the actual relationship instead of inferring it from this field.
- **Incoming measurements:** use the supplier/customer document or own weighing when performed; do not demand a fresh weighing at receipt. Preserve entered evidence without inventing a measurement or weight basis.
- **Receipt counts:** bags and cones are optional whole-number observations, including a recorded zero. Blank means unknown. Do not convert counts into kg or treat original receipt counts as the remaining count after a weighed send.
- **Weight entry:** gross and tare are optional. When both are entered, calculate net as gross minus tare. Net-only entry is valid and leaves unentered gross/tare blank; do not calculate them backwards. Zero tare is a present value, not a missing field. A known net must be positive; reject impossible entered combinations.
- **Weight-field order:** wherever gross, tare and net are available for entry, show them in Gross → Tare → Net order, with the same visual and keyboard order on phone and wide layouts. This applies to new/edit receipts, corrections, worker-arrival portions and combined arrival measurements. Send forms put gross before their tare inputs and the resulting net. A net-only action remains net-only; field order does not make optional weights mandatory or change calculations.
- **Technical receipt bounds:** store kg to three decimal places. Entered net/gross must be at least 0.001 kg and at most 100,000,000 kg; tare allows zero through that upper limit. Counts must be nonnegative safe integers, up to 9,007,199,254,740,991. These validation bounds are not assumptions about usual factory quantities.
- **Unweighed arrivals:** a receipt may be saved before any yarn weight is known, with any known bags/cones and available references. Show kg as unknown/unweighed, never zero or an estimate. Ask for the actual weight when moving a portion; that measurement does not invent the weight of its unweighed remainder. If reliable counts are unavailable, keep the remainder as weight unknown until the operator chooses **All material moved** on the final movement. Do not require weighing the whole receipt before moving a measured portion. Totals must distinguish known kg from unweighed stock.
- **Sending weight:** gross can include yarn, PVC tubes and bags/sacks. Tare includes applicable PVC and bag/sack weights. Subtract actual entered tare to obtain net. Support an entered total tare and supported component calculations without a compulsory mode selector; do not assume missing tare components are zero.
- **Weighing points:** send-out for dyeing, packing and other times when needed. Do not require weighing at every intermediate process.
- **Weight correction after onward use:** allow a wrongly entered receipt weight to be corrected with a reason. Retain movement history and issued documents; do not silently rewrite them. Show any resulting quantity mismatch for review, instead of hiding it, fabricating balancing stock or requiring cancellation of all linked work as the default correction path. If a correction creates a mismatch, require checking/correcting that receipt's remaining quantity before another movement from it; unrelated stock remains usable. Example: correcting 100 kg to 80 kg after 90 kg moved shows a 10 kg mismatch and blocks further movement until an explicit check or correction establishes a usable remainder; its paper mismatch can stay visible.
- **No invented conversion:** do not calculate a fixed number of small cones from each large cone, assume all cones have equal weight, equate gross and yarn-only weight, or create a duplicate soft balance from the raw balance.
- **Open detail:** correction resolution actions, direct-delivery bookkeeping, shortages/excess, dispatch and packing still need their own cases. Detailed coverage is in the [backlog](backlog.md#stock-workflow-discovery-coverage).

This map describes the usual physical example and confirms that redyeing can repeat dyeing. It does not prescribe every stock record, imply that every receipt takes this route, or settle whether rewinding is required before a redye.

```mermaid
flowchart TB
  Own["We buy our own raw yarn"] --> Raw["Incoming raw yarn: generally large cones; example about 3 kg or more"]
  Party["Party supplies its yarn for job work"] --> Raw
  Raw --> Wind["Usual preparation: wind smaller cones on plastic tubes called PVC"]
  Size["Usual small cone: around 1000-1500 grams; no fixed conversion"] -.-> Wind
  Wind --> Dye["Dyeing"]
  Dye -->|When redyeing is needed| Redye["Redyeing: another dyeing pass"]
  Redye --> Dye
  Places["Each process may happen with us or an outside worker"] -.-> Wind
  Places -.-> Dye
  Prep["Rewind onto PVC if needed for the actual yarn; no compulsory entry"] -.-> Redye
  Shortcut["Raw can be sent directly; no raw-to-soft app record"] -.-> Raw
```

Receipt measurements and measured movements are separate from that physical example:

```mermaid
flowchart TB
  Docs["Document weights accepted; own weighing when performed"] --> Fields["Entry order: Gross → Tare → Net; optional fields stay optional"]
  Fields --> Weight{"Gross and tare both entered?"}
  Weight -->|Yes| Calculate["Net = gross minus tare"]
  Weight -->|No| Net["Enter net if known; unentered gross/tare remain blank"]
  Net -->|Net not known| Unknown["Save unweighed; keep known bags/cones and references"]
  Unknown --> Move["Weigh the portion when moving it; remainder kg stays unknown"]
  Counts["Optional whole bags/cones; zero is recorded, blank unknown; never convert to kg"] -.-> Unknown
  Bounds["Receipt bounds: 0.001–100,000,000 kg; tare may be zero; 3 decimals; safe whole counts"] -.-> Weight
  Move --> Last{"All remaining material moved?"}
  Last -->|No| Unknown
  Last -->|Yes| Close["Operator marks All material moved; close the unweighed remainder"]
```

```mermaid
flowchart LR
  Wrong["Receipt weight entered wrongly; some yarn already moved"] --> Reason["Correct weight with a reason"]
  Reason --> Retain["Retain movement history and issued documents"]
  Retain --> Review["Show any quantity mismatch for review; no invented balancing stock"]
  Review --> Hold["Check/correct this receipt's remaining quantity before its next movement"]
  Hold --> Other["Other stock stays usable; issued history stays unchanged"]
```

### Worker-return balances

- **Worker record:** replace the Excel sent/received tracking with app balances for what was sent, received and remains with each job worker. Support receipts against an original send and retain ownership and available references. Do not require a separate handover for every physical process performed by the same worker.
- **Partial worker return:** subtract actual received net kg from the recorded sent-kg balance. For 100 kg sent and 40 kg returned, show 60 kg as the recorded balance. Keep cone counts separately; do not ask the operator to calculate an additional original-weight portion for each return. This balance is a record calculation, not a fresh weighing of yarn still at the worker. Settle the final weight difference when everything is marked returned; never let a weight gain make pending kg negative.
- **Complete worker return:** when all sent yarn has returned, close its pending balance even when actual net kg differs. For 100 kg sent and 98 kg back, show 98 kg received, a -2 kg difference and zero pending. Likewise allow 101 kg received against 100 kg sent, show +1 kg and zero pending; an optional note may explain moisture or measurement differences. Never force a correction/owner approval merely because the actual return is heavier, manufacture a negative pending balance, or silently change the original sent weight.
- **Later packing measurements:** if a worker return was unweighed, a later packing weight does not automatically become the worker's returned weight. Keep the packing observation separate, especially when drying or processing may have changed it. Record/update the return's own weight explicitly when known; do not attribute a later weight change to the worker by inference.
- **Issued worker-challan amendments:** correct issued details with a reason, retaining the original issued copy and a corrected version with the existing reference and linked work. Do not overwrite the original or automatically void/reissue with a different number. Actual cancellation and linked-stock consequences of each kind of amendment remain separate cases to establish.

**Chosen calculation for confirmed quantities**

- Keep the actual send-total net kg and the total of measured return-net kg. Keep the number of unweighed return records separately. An unknown return weight is never zero and is never replaced by a cone-based estimate.
- While responsibility remains open, pending kg is sent net minus actual received net minus explicitly settled missing kg, with a minimum of zero. Calculate it only when the relevant return and settlement weights are known; otherwise show unknown pending kg alongside the known amounts and unweighed-record counts. Example: 100 kg sent, 40 kg measured back and one unweighed partial return gives unknown pending kg. When that return is explicitly measured at 20 kg, pending becomes 40 kg. Separately settling 10 kg of missing yarn then leaves 30 kg pending.
- Completion is explicit. A calculated zero does not automatically close an open send. Once all material has returned and any missing responsibility is explicitly settled, pending is zero even if some return weights are unknown; the final return-weight difference stays unknown until those return weights are recorded. Fully weighed closed returns show actual total received minus sent as the difference. A missing-material settlement never counts as a return or reduces that difference.
- Recording a previously missing return weight updates that same return once; it is not another arrival. Later packing or drying measurements stay on their own records. A returned-net field already means net yarn; do not subtract PVC or bag tare from it again. Gross/tare entry, where used, must calculate net before the return is counted.
- **Cone counts (99A):** both unchanged physical cones and rewinding into different final cones occur. Calculate pending cones only when sent and returned counts refer to the same physical cones and the relevant counts are known. Keep other actual counts separately; never subtract final cones from PVC cones, infer kg from counts, or divide a measured send total between planned cone groups. Comparable missing-cone settlements are separate from returned cones, just as with kg. A zero kg balance does not establish cone identity or missing counts.
- **Needs matching (100A, 103A):** allow a worker arrival before its original send challans are identified. Retain the actual arrival details and hold unmatched physical portions from onward movement. A separately matched portion can move when its other checks pass; keep the other portions held. Do not guess sources or manufacture another arrival or output stock record when matching it. Clearing the matching hold does not clear an independent QC or quantity hold.
- **Missing material (101A):** record yarn lost or discarded at the worker separately from returns and usable stock. A declaration alone leaves responsibility open. Explicit settlement releases only the recorded missing responsibility; it does not create a factory return, change actual returned kg or add financial features. Example: 100 kg sent, 80 kg returned and 20 kg explicitly settled as missing can close at zero pending with a -20 kg actual return difference. Preserve the missing declaration and its settlement as separate evidence.
- **Partial settlement (102A):** settling 10 kg of a 20 kg missing-material case leaves 10 kg open. Retain each settlement and its quantity; never treat a partial settlement as full closure or release the same quantity again on retry.
- **Recovered after settlement (104A):** record the recovered yarn as an actual return linked to the original send and settlement. For 20 kg settled and 5 kg later recovered, keep the 20 kg settlement evidence and record the separate 5 kg arrival. Do not silently erase the settlement or reopen worker responsibility; reopening is explicit. Actual returned totals include the recovered yarn once, and its usable stock still follows matching, QC and quantity rules.
- **Settlement authority (105A):** use a separate work permission for settling missing material and explicitly reopening worker responsibility. Assign it to chosen roles; All work permissions includes it. Ordinary job-work access alone does not grant it. Account/security administration remains separate.
- **Physical completion with missing material (106A):** allow recording Nothing remains there while a missing-material case is unsettled. Set physical completion, but keep worker responsibility open. Explicitly settling the last unresolved case then closes responsibility when nothing physically remains. A zero calculated kg balance or a missing declaration alone never closes it.
- **Partial reopening (107A):** choose the missing quantity to reopen, retaining the rest as settled. For 20 kg originally settled and 5 kg recovered, reopening 10 kg makes only those 10 kg the worker's responsibility again; keep the other 5 kg settled and retain the original settlement and recovery records. Reopening does not create stock or undo an actual return.
- **Settlement with unknown kg (108A):** allow settlement using known comparable cone counts, or explicit settlement of the whole remaining case when kg is unknown. Retain unknown kg as unknown. Do not estimate a per-cone weight or demand an agreed kg just to close the case. Partial settlement needs a known quantity to identify the portion; whole-case settlement is explicit.
- **Recovery allocation (109A):** reduce open missing responsibility first by default; release still-settled missing responsibility only for the rest. Allow an override when the recovered portion is identifiable. For 20 kg settled, 5 kg recovered and 10 kg reopened, another 3 kg recovered normally leaves 7 kg open and 5 kg still settled. Retain every original settlement, recovery and reopening record; recovery itself does not reopen responsibility or manufacture stock.
- **Corrected recovery measurements (110A):** correct the actual recovered return with a reason while retaining earlier settlements and reopenings. Flag the linked missing-material case for a manager to confirm its revised open/settled responsibility. Do not automatically replay earlier actions, guess a new responsibility allocation or block recording the corrected actual weight merely because later case actions exist. The case review is explicit and uses the separate settle/reopen permission.
- **Recovery awaiting case allocation (111A):** record an actual recovered portion against its identified original send even when its missing-material case is unknown. Case allocation waits for a manager; never choose a case or reduce a particular settlement automatically. Stock can proceed once original-send matching, ownership, QC and quantity checks pass. Case-allocation status is independent of these stock holds. A recovered return can reference a closed send without reopening it; count its actual returned quantity once and retain the existing settlements until explicitly allocated.
- **Case versus actual return totals:** a case's recovered figure includes only recoveries assigned to that case. Unallocated recovered portions still count in the send's actual received total and remain visible in Worker arrivals. Label the case figure Recovered assigned to this case so zero assigned does not imply that no yarn physically returned.
- **Implemented locally:** shared kg/cone balances, per-portion matching/source attribution, normalized return storage, atomic create/update services, arrival register/forms and explicit all-returned controls. Send details now also support missing declarations, partial/whole settlement, partial/whole reopening, the separate work permission, Nothing remains there, explicit reopening of physical completion, and retained case/action history. These actions preserve actual returns and create no stock. Unit/API checks and related browser journeys pass across wide, phone and narrow phone in light/dark themes; shared shell typechecks and builds pass. The old receipt endpoint, embedded receipt arrays, proportional group allocations and generated worker-held group stock are removed. Migrations are unapplied; live TiDB/edge and physical-shell acceptance remain pending.
- **Recovery capture implemented locally:** each arrival portion explicitly records whether it is recovered missing yarn. A closed send offers Record recovered yarn, preselecting its worker/original send and recovery flag, with blank weights/counts. Recovered portions may add actual returns to a closed send without reopening it or changing settlements. Ordinary new portions remain blocked on closed sends, including when another portion of that arrival was already matched. Details and register rows identify recovered portions awaiting case allocation; matching and QC states stay independent. Correction history retains changes to the recovery flag and actual measurements.
- **Recovery gap:** the shared allocation calculator verifies open-first recovery, identifiable overrides, partial reopening and unknown measurements. Manager assignment of recovered portions to specific cases/settlements and the explicit linked-case review in 110A are not implemented. No case is chosen automatically, even when only one case exists. All currently recorded recovered portions remain awaiting case allocation. General onward movement from returned stock remains a separate implementation gap; the recovery flag does not add a stock hold or complete that workflow.
- **Return-weight basis:** masters and send snapshots do not have a worker-wide tube-inclusion setting. A supplied returned-net measurement is preserved without deducting the send's PVC tare again. The storage migrations are prepared but unapplied; live TiDB and packaged-device acceptance remain separate.

**Chosen return-record structure**

- One arrival record represents one real arrival. Its overall measurements may be known while individual physical portions are unweighed. Record actual output portions separately when they need different ownership, matching status, QC treatment, colours or onward handling; do not force one portion per planned dye batch. Matching state belongs to each physical portion; the arrival summary can show mixed matched/unmatched portions without holding the matched stock unnecessarily.
- Retain the entered portion order in storage. A reload must not reorder the portions by their random identifiers or silently change which material is labelled Portion 1 or Portion 2.
- Preserve links from each output to its original sends and source lots. One physically mixed output has one stock record with several source links, not a duplicate stock record for every source. Different owners require separate output portions. A source contribution can remain unknown even when the combined output is weighed.
- Keep actual per-send attribution separate from the output measurement. A fully matched measured return linked to just one send has an attributable total even when its Good/failed portions are unweighed. A known arrival total must not be assigned wholly to its only currently identified send when another portion is still unmatched. With several sends and no separate measurements, keep each unknown contribution unknown. A shared measured total does not permit proportional attribution or a fabricated source remainder.
- Matching, later recording of the arrival's own weight and missing-material settlement update their existing records under revisions. Retain actor/time and prior evidence. Replaying the same save must not add another arrival, subtract responsibility twice or refill an output already used. Apply confirmation and balance changes atomically after current permission and ownership checks.
- Keep a current locked balance per send alongside normalized arrival/source/output links. This separates issued send details from later return activity and avoids copying an ever-growing receipt history into every challan. This is a storage choice, not a fixed processing route, a new service or an instruction to move live data.
- A send records its actual total gross, tare and net once, linked to its source stock and worker. Planned cone/colour groups contain counts and colour only: they are not separately weighed stock batches. Do not create worker-held batches, per-group kg or bag allocations from those plans. The issued send is the movement evidence; current worker responsibility comes from its revisioned balance and actual arrival links. Challans may show the plan, but measured weights belong to the whole send, never inferred group rows.
- Store missing declarations and settlements separately from arrivals. Retain worker-specific action evidence with an immutable save reference, payload hash and actor; keep current quantities on revisioned rows. This evidence is independent of the short-lived general history. Nullable measurements stay nullable in storage. No financial columns or provider dependency are needed.
- Missing-case actions use `/api/job-work/responsibility`; case and retained-history reads use 50-record cursor batches and automatic loading. Stock viewers, job-work managers and settlement managers may inspect them. `job_work.manage` permits declarations and physical completion; `job_work.settle` permits settlement and explicit reopening. Recheck current authority and expected balance/case revisions under the same transaction as the case, current balance, evidence and operation receipt. A stale action requires a fresh read. A confirmed save reloads current figures rather than presenting an older operation proof as the current balance.
- Case kg inputs use nonnegative integer grams, represented to three decimal places, bounded by JavaScript's safe integer range; cone counts are nonnegative safe integers. Notes are optional and limited to 1,000 characters. A partial settlement/reopening requires a positive known quantity; whole-case actions explicitly allow unknown quantities. Preserve zero when actually entered. Nothing remains there can precede any measured return after missing yarn is declared; it never clears an unresolved case or substitutes for an arrival. Ordinary complete returns use Mark all returned. Explicit Reopen worker balance clears physical completion while preserving earlier evidence and settlements.
- Retained responsibility events include the normalized action, original save reference and payload hash, actor/time, and case/balance before and after. They do not expire with general entry history. An identical retry returns the saved proof; a changed payload conflicts. Lost or unverifiable replies lock the captured form with Check save status and Retry original save. Expired/conflicting references cannot silently start a new action. A definitive rejected quantity may be edited and submitted as a new intent.
- Arrival bodies require an explicit boolean recovery flag per physical portion; the ordinary form defaults it off. Store it on the normalized output row and retain it in arrival evidence and save proofs. A changed recorded recovery flag requires a correction reason. A rejected ordinary addition to a closed send preserves the draft so the operator can correct its recovery classification using a new save reference; a lost or uncertain earlier save must first reconcile and cannot be replaced this way. Pending recovery counts describe physical portions, not an invented count of missing cases. This pre-production payload change has no compatibility fallback; the eventual breaking release must set its supported-version floor under Section 12.
- A not-yet-matched output is retained on the arrival without a usable stock batch. Matching creates its stock batch once, using the original send's server-verified firm, worker and ownership. The same output keeps that batch reference on later matching/weight updates. Returned stock uses a neutral returned state; a worker visit alone does not prove dyeing, finishing or packing occurred. User-entered source IDs never authorize overriding an original send's owner.
- Current send balances keep only aggregates and revisions. An arrival update subtracts that arrival's previous contribution before adding its revised one. Matching a second 60 kg portion after 40 kg was credited produces 100 kg received, never 140 kg. Recording a return's previously unknown weight removes its unknown marker exactly once; neither action creates another stock batch for an already matched portion.
- Database work must stay bounded for the selected free host: load affected colours, stock rows and send balances together, lock mutable rows in stable identifier order, and write bounded sets together within the same transaction. Never parallelize queries inside a TiDB transaction or split one physical arrival into partially committed saves to evade a request limit. Maximum-size contract tests must count database HTTP calls; actual edge CPU and live database latency still require launch verification.
- **Verified database-call bounds:** scripted TiDB-driver tests cover 200 planned send groups, creation with 200 physical portions and 200 source sends, and corrections replacing 200 old source links with 200 new ones. Arrival creation stays within 24 database HTTP calls and updates within 30, including the module's authority transaction. The full request's middleware calls, CPU and real database latency are separate launch checks; these figures are contract-test bounds, not live measurements.
- The arrival register shows actual combined net when recorded; otherwise it may sum the actual portion nets only when every portion is weighed. It does not fill an unweighed portion or backfill the header measurement. Unknown totals are shown as Unknown without a kg suffix. Per-send attribution remains separate from this display total.
- New arrival saves require worker, date and a unique physical-portion reference. Original-send matching, weights, counts, colour, lot, denier, challan reference and notes can remain unknown/blank where their rules allow. Use one portion by default and add separate portions only for different physical handling, owners or holds. Quality can be explicitly Good, Failed or Not recorded; it is not silently inferred from a worker visit. Redye release still follows its separate Good/Still failed rule.
- First matching or filling a previously missing measurement does not require an invented correction reason. Replacing known weights or an existing confirmed source match requires a reason and retained before/after evidence. Updates keep arrival/output identities and existing batch references; changes to a used batch's owner or denier are blocked. A corrected used weight below movements, or a cleared used known weight, keeps that stock on quantity review. Matching never clears an independent QC/quantity hold or reopens a source marked fully moved.
- New return operations use the existing immutable save-reference protocol and actor-bound status lookup. A lost reply retains the captured input and offers Check save status or an explicit identical retry; unverified proof is not success. A stale record requires loading its current revision before another edit. Successful responses are saved proof; the UI reloads live records and balances. No offline write queue is added.
- Configured return limits: 200 physical portions and 200 total source links per arrival; actual entered weights up to 100,000,000 kg with three decimals; nonnegative safe-integer counts; 1,000-character notes/reasons; 50 register headers per cursor page. These are implementation limits, not typical business quantities. Original-send ownership is read on the server. All-work management uses the existing `job_work.manage` permission; stock viewers can read without writing.

```mermaid
flowchart TB
  Arrival["One real worker arrival; optional overall measurements"] --> Parts["Actual output portions; retain entered order; optional separate measurements"]
  Parts --> Owners["Keep different owners separate"]
  Parts --> Links["One output stock record linked to every original source"]
  Links --> Single{"All portions matched to one send?"}
  Single -->|Yes| Total["Known whole-return net can belong to that send"]
  Single -->|No| Shares["Only measured contributions are known; no proportional or unmatched-portion guesses"]
  Arrival --> Save["Revision-checked atomic save; actor and retained evidence"]
  Send["Issued send: actual total weights and source link"] --> Plan["Planned groups: cones and colour only; no inferred kg or bags"]
  Send --> Balance
  Save --> Balance["Current send balance: actual returns separate from missing settlements"]
  Save --> Retry["Same save reference returns its saved result; no duplicate stock"]
  Save --> Delta["An edit replaces only that arrival's previous balance contribution"]
  Save --> Bounded["Batch affected rows and writes; stable locks; one atomic arrival within free-host request budget"]
  Delta --> Example["40 kg already credited + newly matched 60 kg = 100 kg, not 140 kg"]
```

```mermaid
flowchart TB
  Sent["Actual send net kg"] --> Returns["Measured return net + count of unweighed return records"]
  Returns --> Missing["Separate missing declarations; only explicit settlements release responsibility"]
  Missing --> Complete{"Physical work complete and responsibility explicitly closed?"}
  Complete -->|No| Known{"Return and settlement weights known?"}
  Known -->|Yes| Pending["Pending = sent minus actual received minus settled missing kg; minimum zero; remains open"]
  Known -->|No| Unknown["Pending kg unknown; show known amounts separately"]
  Complete -->|Yes| Closed["Zero pending; closed"]
  Closed --> Measured{"Every return weight known?"}
  Measured -->|Yes| Difference["Final difference = actual received minus sent"]
  Measured -->|No| Wait["Difference unknown until the return's own weight is recorded"]
  Wait --> Returns
```

```mermaid
flowchart TB
  Arrival["Worker arrival: retain actual measurements and counts"] --> Parts["Check each physical portion independently"]
  Parts --> Match{"Original sends identified?"}
  Match -->|No| Hold["Needs matching; no onward movement"]
  Hold --> Link["Match original sends on the same arrival; no duplicate stock"]
  Match -->|Yes| Link
  Link --> Other["Matched portion can move only if its other QC and quantity checks pass"]
  Counts["Actual sent and returned cone counts"] --> Same{"Same physical cones?"}
  Same -->|Yes| Pending["Calculate comparable pending cones"]
  Same -->|No or unknown| Separate["Keep counts separate; no cone-to-kg inference"]
  Missing["Lost or discarded yarn"] --> Declare["Record separately; responsibility stays open"]
  Declare --> Settle["Explicit settlement; no returned kg or usable stock created"]
  Authority["Chosen roles: separate settle/reopen permission; included in All work"] --> Settle
  Declare --> Empty["Nothing remains there: physical completion; unsettled responsibility stays open"]
  Empty --> Last["Explicitly settle last unresolved case: close responsibility"]
  Settle --> Partial["Partial settlement leaves the remaining claim open"]
  UnknownKg["Missing kg unknown"] --> CountsOnly["Settle known cones or explicitly settle whole case; kg stays unknown"]
  CountsOnly --> Settle
  Settle --> Recover["Recovered return links original send; link case when identified"]
  Recover --> Keep["Retain settlement evidence; reopening is explicit"]
  Keep --> Reopen["Choose amount to reopen; keep remainder settled; create no stock"]
  Reopen --> More["Further recovery: reduce open responsibility first by default"]
  More --> Override["Identifiable portion: allow changing the allocation; keep evidence"]
  Recover --> Correct["Correct actual recovery weight with a reason; keep later actions"]
  Correct --> Review["Flag linked case; manager explicitly confirms revised responsibility"]
  Authority --> Review
  Authority --> Keep
  Recover --> Unallocated["Original send known; missing case unknown"]
  Unallocated --> Manager["Case allocation waits for a manager; no guessed settlement"]
  Unallocated --> Cleared["Stock may move after matching, ownership, QC and quantity checks"]
```

```mermaid
flowchart TB
  Action["Declare, settle, reopen or confirm physical completion"] --> Permission["Check current work permission"]
  Permission --> Revision["Lock send, balance and case; check revisions"]
  Revision -->|Stale| Reload["Reload current figures before re-entry"]
  Revision -->|Current| Save["Save case + balance + retained event + operation receipt together"]
  Save --> Reply{"Reply verified?"}
  Reply -->|Yes| Fresh["Reload current cases and balance"]
  Reply -->|No| Keep["Keep captured fields and reference; block dismissal"]
  Keep --> Lookup["Read-only status check or identical explicit retry"]
  Lookup --> Fresh
  Save --> Stock["Actual returned kg and usable stock stay separate"]
```

```mermaid
flowchart TB
  Return["Worker return recorded without weight"] --> Later["Later packing measurement, possibly after drying or processing"]
  Later --> Packing["Keep packing measurement on packing"]
  Return --> Known["When the return weight becomes known, record it explicitly"]
  Known --> Net["Returned net is already yarn-only; never deduct the send's PVC tare again"]
  Wrong["Issued worker challan has incorrect details"] --> Reason["Amend with a reason"]
  Reason --> Versions["Keep original issued copy + corrected version; preserve reference and links"]
```

### Physical stock checks and retained evidence

- **A check is a separate observation:** record the actual remaining stock, who checked it and when. Preserve receipt and movement records; a physical check does not silently rewrite either.
- **Confirmed discrepancy example:** the corrected receipt says 80 kg, 90 kg already moved, and a check finds 20 kg still here. Record the 20 kg physical check separately and keep the mismatch visible for investigation. Only the checked remaining stock becomes available for further movement.
- **No fabricated balancing receipt:** do not invent another receipt, loss, ownership transfer or proportional lot allocation to make the documents agree. Later investigation can correct the relevant evidence explicitly with its reason/history.
- **Movement safety:** do not make the same checked quantity available repeatedly. Subsequent movements consume the checked remainder. A stale or repeated save must not restore stock already moved. Technical storage/concurrency design is delegated.

**Chosen implementation contract**

- Keep append-only check/correction evidence and a monotonically increasing stock revision on the source. Evidence includes actor/time, the source, and the observation or before/after receipt measurements. Retain it and its source records independently of short-term change-history cleanup.
- A deleted source protected by stock evidence or referenced by an issued send remains in the recycle bin without a scheduled purge date. Retain its receipt details as well as its stock source, so later worker returns do not lose their origin. Restoring it preserves checks and movements; it does not refill stock. Unreferenced ordinary records keep their existing expiry behavior. Evidence pages load 50 records at a time, newest first, with earlier pages available.
- A check captures actual remaining kg and the server's cumulative moved kg at that revision. Subsequent moved kg consumes that observation: checking 20 kg then moving 5 kg leaves 15 kg available. Paper edits/restores preserve checks; they do not recalculate physical stock from the document. An explicit positive check may reopen a source previously marked fully moved; a zero check releases nothing.
- In the 80/90/20 example, the paper balance is -10 kg, available checked stock is 20 kg, and the physical-versus-paper difference is +30 kg. After a further 5 kg moves, available is 15 kg and the paper balance is -15 kg; the difference remains +30 kg. A negative paper balance is an evidence discrepancy, not negative physical stock.
- Without a valid physical check, an originally unweighed source remains unknown, while a used known weight cleared to unknown is held for checking. Clearing a field must not bypass a mismatch guard. Existing valid checks keep their physical basis when paper measurements change. Unexpected backwards allocation counters also require checking rather than increasing availability.
- Check/correction requests carry the source revision and an immutable operation reference. Compare the revision while locking the source; stale requests fail without writes. Exact retries return the original result. After confirmation/replay, reload current stock rather than applying an old result as a fresh balance. A stale physical-check form must discard its earlier remaining-weight entry before a new check is submitted.
- Use the same availability resolver for receipt summaries, source lists and locked send allocation. Existing `receipts.manage` authorizes checks/corrections; stock viewing alone does not. Preserve existing ownership/quality protections. Replacing known measurements after stock was used/checked requires a reason; recording previously missing measurements is still an explicit observation.
- **Stock view:** the register's Stock action and the receipt form's stock link open the same work page. Show receipt net, moved kg, paper balance, current availability, the last physical check and any difference separately. List retained checks/corrections with actor, date, actual measurements and correction reason. Stock viewers can inspect this information; only receipt managers see write actions.
- **Check form:** load fresh stock, start the remaining-net-kg field blank and accept a measured zero. A stale save clears the earlier quantity and requires reloading/re-entering. A correction starts from fresh receipt measurements and requires its reason. Gross/tare/net follow the receipt measurement rules. Do not rewrite a used known weight through ordinary edit or history restore to bypass that reason; first recording a missing measurement remains allowed.
- **Uncertain saves:** preserve and lock the captured form; offer read-only Check save status and an explicit retry of the identical save. A conflict or expired operation blocks further POST retries. Keep the unresolved reference when a status read fails or remains unknown. A confirmed result triggers a fresh stock read; it is not applied as a new balance. Account, firm or permission changes invalidate the captured form.
- **Configured limits:** actual remaining kg accepts 0–100,000,000 kg to three decimal places. Known corrected net/gross are positive; tare accepts zero. A correction reason is 1–1,000 trimmed characters. New operation references are valid for 24 hours, allow at most 60 seconds of clock lead, and retain their replay result for 30 days; stock evidence remains durable after that result expires. These are current implementation limits, not typical business quantities or a retention rule for unrelated records.
- **Current code:** the shared model, evidence storage, revision-checked mutations, ordinary-edit/restore guards, worker-send allocation, dialog and local demo are implemented. Unit/API tests, related browser journeys and independent UI review pass, as do shared app/shell typechecks and builds. Read-only receipt details provide an enabled View stock action; evidence shows actor and exact date/time. The migration is unapplied; live TiDB and packaged-device acceptance remain separate.

```mermaid
flowchart TB
  View["Stock view: separate paper, physical and available quantities; retained evidence"] --> Check["Check remaining stock: fresh source, blank actual net kg"]
  View --> Correct["Correct receipt weight: fresh measurements and reason"]
  Check --> Save["Save one captured intent"]
  Correct --> Save
  Save --> Outcome{"Result"}
  Outcome -->|Stale| Recheck["Discard earlier check kg; reload and re-enter"]
  Outcome -->|Uncertain| Hold["Keep locked form; check status or explicitly retry same reference"]
  Outcome -->|Confirmed| Reload["Reload current stock; never refill from an earlier saved result"]
  Hold --> Outcome
  Recheck -->|Check| Check
  Recheck -->|Correction| Correct
  Reload --> View
  ReadOnly["Stock viewers: inspect facts and evidence; no write actions"] -.-> View
```

```mermaid
flowchart TB
  Form["Capture source revision + new observation/correction + operation reference"] --> Lock["Recheck work permission and lock current source"]
  Lock --> Replay{"Exact operation already saved?"}
  Replay -->|Yes| Saved["Return original proof; reload current stock"]
  Replay -->|No| Version{"Source revision still matches?"}
  Version -->|No| Reject["No writes; reload and recheck physical quantity"]
  Version -->|Yes| Commit["Commit evidence, revised source and operation result together"]
  Commit --> Resolve["Shared resolver: checked remainder minus later moves; keep paper discrepancy separate"]
  Resolve --> Next["Next movement uses fresh locked availability"]
  Commit --> Retain["Keep evidence and source beyond short-term cleanup; recycle-bin restore never refills stock"]
  Issued["Receipt referenced by an issued send"] --> Retain
```

```mermaid
flowchart TB
  Records["Receipt: 80 kg; already moved: 90 kg"] --> Review["Mismatch remains visible; this source needs checking"]
  Actual["Physical check finds 20 kg remaining"] --> Check["Record separate check with checker and time"]
  Check --> Available["Only checked remaining stock becomes available"]
  Available --> Move["Later movements consume that remainder; repeated saves cannot refill it"]
  Records --> Evidence["Keep original receipt, movements and issued documents"]
  Check --> Evidence
  Evidence --> Investigate["Investigate mismatch; no invented balancing stock"]
```

### QC-failed yarn and redyeing

- **Separate condition and shade:** record the yarn's actual color and whether it failed QC. A failed shade can later be redyed dark or black; do not overwrite its earlier color with a planned color before work occurs.
- **Flexible reason:** redyeing can be needed for a bad shade, incomplete dyeing or another reason. Keep an optional note; do not limit the workflow to a closed reason list.
- **Partial failure without separate weighing:** if 100 cones return and 10 have a bad shade, separate the 10 failed cones now. Their kg may remain unknown until measured. Never allocate kg in proportion to cone count or invent a zero weight. Keep known lot totals distinct from unknown weights of its parts.
- **Stock protection:** failed cones remain owned stock and visible for redyeing. They are not automatically loss, scrap or usable stock. Unknown weights must not be presented as known available kg or permit allocating the same cones twice.
- **Good cones can move first:** for 100 cones with 10 failed and their kg unknown, the 90 good cones may be sent or packed. Weigh the good quantity when moving it; retain the failed cones separately with unknown kg. Do not require weighing the failed portion first or estimate either portion from average cone weight.
- **Preparation:** rewind onto PVC when the actual yarn needs it. No mandatory raw-to-soft record or fixed preparation route.
- **Redye receipt:** record Good / Still failed for returned quantities. Release only the Good portion as usable stock. Still-failed cones remain separately identifiable and may undergo another redye pass; never clear the entire lot merely because part passed.
- **Traceability:** retain the source, worker send/receipt and earlier actual shade when recording subsequent work and colors. Source-lot mixing and shared processing across owners follow the rules above. Worker-to-worker movements, losses and final disposal still need cases.

```mermaid
flowchart TB
  Receipt["Receive yarn; retain actual color and quantities"] --> Inspect{"QC result"}
  Inspect --> Good["Good portion: usable stock"]
  Inspect --> Failed["Failed cones: separate stock with actual color"]
  Failed --> Unknown["Separate kg unknown? Keep blank until measured; no estimates"]
  Good --> Move["Send or pack good cones using actual weight at movement; failed cones need not be weighed first"]
  Failed --> Prepare["Rewind onto PVC only if actual yarn needs it"]
  Prepare --> Redye["Redye inside or outside; retain source and earlier shade"]
  Redye --> Return{"Record returned portions"}
  Return -->|Good| Good
  Return -->|Still failed| Failed
```

```mermaid
flowchart LR
  Sent["Example: sent 100 kg"] --> All{"Everything returned?"}
  All -->|Yes, 98 kg measured| Less["Received 98 kg; difference -2 kg; pending 0"]
  All -->|Yes, 101 kg measured| More["Received 101 kg; difference +1 kg; pending 0; optional note"]
  All -->|Only 40 kg returned| Partial["Recorded balance 60 kg; cone counts separate; no extra original-weight calculation"]
  Partial --> Finish["Settle final difference when everything is marked returned"]
```

### Kanban, lists and orders

- **Confirmed views:** provide Kanban and list views so the owner can see what yarn/work exists, where it is and its recorded progress. Include order creation and tracking after its business details are agreed. Both views show the same authoritative records and respect the same permissions and filters.
- **Whole-app overview:** the main Kanban and its matching List view belong to one company-wide process overview, covering the flow from orders through stock, job work, returns and sales/dispatch. Show where work is pending and the recorded reason or responsible worker in one place. Individual registers provide focused detail; they are not the entire Kanban feature. Both overview presentations share the same authorized records and criteria.
- **Current record coverage:** implement the overview from the existing receipt/stock, send/balance and arrival records. Cards identify their real source record and keep links to the related work. This presentation does not create a new stock/order aggregate or compulsory production sequence. Order creation/tracking and sale/dispatch rules remain undecided: show their unavailable coverage honestly, with no invented records, zero totals, status updates or working-looking actions. Neither view claims that an incompletely loaded list is complete.
- **Recorded grouping:** Raw material groups stock that needs a physical check before other availability states; an unknown available weight stays unknown, and a protective zero during a required check is never labelled empty. Other receipts distinguish available stock from no remaining stock. Send groups open and closed worker responsibility using the authoritative balance, not a guessed returned quantity. Receive groups Needs matching, Partly matched and Matched using the recorded matching summary. Show actual unchecked-QC, failed-quality and pending recovery-allocation counts independently in the overview; matching never implies QC completion, and a non-failed portion is not assumed checked.
- **Supported register actions:** Raw material can open a stock check or an eligible Send form; Send can open a seeded arrival form or its existing completion review; unmatched/partly matched arrivals can open their existing matching form. Drag targets expose only supported actions. A review or partial save can leave a card in its original group; refresh the actual result instead of forcing it into the requested column. Reverse transitions and onward sale/dispatch operations are not invented.
- **Source and return context:** preselected receipt/send references survive task reload and browser Forward. Resolve a receipt to its actual eligible source batch through an explicit server-provided link; receipt and batch identifiers are not interchangeable. Cancel returns without a write. Successful partial sends refresh remaining raw stock and the actual send record; a closed responsibility is not labelled as fully received when missing yarn was settled.
- **Drag to act:** dragging to another column starts the relevant business action. When that action needs details, open its form with the source preselected. Do not make a stock-affecting move by changing only a status label or bypassing the ordinary server rules.
- **Save and cancel:** a required form must save successfully before the changed position/quantities are committed. Cancel leaves the record unchanged. Keep an uncertain save visibly unresolved and reconcile its result; never create a duplicate movement or silently put an offline write in a queue.
- **Accessible equivalent:** provide a Move action for phone, keyboard and anyone who does not use dragging. It opens the same form and follows the same rules across web, Electron and Android.
- **Owner's example:** moving from worker-received yarn toward sales may need customer/dispatch information. This illustrates the form-on-move behavior; it does not finalize board columns, sale/dispatch fields, financial features or a compulsory production sequence.
- **Partial moves:** the action form can move only part of the displayed quantity. For 100 kg with 40 kg moved, a successful save leaves 60 kg at the source and records 40 kg at the new step/location. Do not move the whole quantity by default, duplicate stock or invent the weight of an unweighed portion.
- **Deferred board decision:** the owner will decide the eventual combined stock/order card identity and whether to use linked boards later. The whole-app overview of existing records does not settle that model or authorize a compulsory production pipeline. New column events and exact order/reservation and dispatch rules remain to discuss. Other views can be added when they solve a clear task; do not add view choices without a purpose.

```mermaid
flowchart TB
  Scope["One company-wide overview: orders through sales, with pending work visible"] --> Coverage["Current real records: stock, job work and returns; order/sales coverage remains unavailable"]
  Coverage --> Records["Same authorized receipt/send/arrival records and criteria"]
  Records --> Kanban["Whole-app Board: recorded location, availability, responsibility and matching"]
  Records --> List["List view: same data and filters"]
  Records --> Holds["Independent recorded holds: matching, unchecked QC, failed quality and recovery allocation"]
  Kanban --> Detail["Focused registers and existing record details"]
  List --> Detail
  Kanban --> Drag["Drag a card to request an action"]
  List --> Move["Move action; also available without dragging"]
  Drag --> Form["Open relevant form when details are required; source preselected"]
  Move --> Form
  Form --> Seed["Keep actual source reference through reload/Forward"]
  Seed -->|Cancel| Same["No record or stock change"]
  Seed -->|Save| Check["Normal server validation, permissions and stock rules"]
  Check -->|Saved| Refresh["Both views update from authoritative records"]
  Refresh --> Partial["Partial example: 40 kg moved; 60 kg remains at source"]
  Check -->|Uncertain| Resolve["Show pending result; reconcile without duplicate movement"]
  Cards["Deferred: combined stock/order model, production columns, orders and dispatch"] -.-> Records
```

### Staff accounts and work permissions

- **Owner-managed:** no public staff signup or consumer profile-completion flow. The owner creates staff, manages accounts/permissions/security, disables access and resets sign-in. Explicitly allowed Telegram administrators can perform staff administration through the bot under the separate rules below; ordinary work roles cannot. Staff never receive database credentials.
- **Fields:** name, mobile number and username; email is optional. Each mobile number, username and supplied email uniquely identifies one account. Normalize identifiers before uniqueness checks and lookup; prevent cross-field ambiguity.
- **Role selection:** one reusable role per staff member. When adding staff, choose an existing role, add a role and configure it, or select All work permissions.
- **Authority boundary:** All work permissions means business-work permissions. Account/security administration stays owner-only. The old Admin/Packer model is unreviewed and does not define the rebuild's roles.
- **Current work-permission catalog:** View stock; Manage receipts; Manage job work; Settle or reopen worker responsibility; Manage masters; Restore history. These cover currently implemented workflows, not unreviewed future screens. Managing a workflow includes reading it. Assigned work roles can read reference choices needed by their forms; an empty/missing role grants no business access. Restoring a record also needs management permission for its owning workflow. All work permissions selects every current work permission and never account/security administration.
- **Live enforcement:** account-role assignment and reusable-role edits take effect on the server without signing staff out. Writes recheck current account, session, role version and required actions in their transaction. The shared client refreshes changed work access and clears affected caches; stale UI cannot authorize a write. Viewers can open record details without edit/save controls; adding reference records requires Manage masters, even inside another workflow's picker.
- **Open:** role names and screen/action permissions will be established with the workflows. Changed/reassigned identifiers and initial owner enrollment still need rules.

```mermaid
flowchart TB
  Owner["Owner creates staff; no public signup"] --> Fields["Name + unique mobile + unique username; optional unique email"]
  Fields --> Choice{"Choose one work role"}
  Choice --> Existing["Choose existing role"]
  Choice --> New["Add role and configure permissions"]
  Choice --> All["All work permissions"]
  Existing --> Staff["Staff account with assigned work access"]
  New --> Staff
  All --> Staff
  Owner --> Security["Work roles never grant account/security administration; separate Telegram delegation applies"]
  Staff -.-> Detail["Open: exact work permissions, with each screen"]
  Staff --> Work["Stock view; receipts; job work; settle/reopen responsibility; masters; history restore"]
  Work --> Guard["Server rechecks live role/action; missing role grants no business access"]
  Owner --> Edit["Role edits update work access without signing staff out"]
  Work --> UI["View-only details; mutations and reference creation follow assigned actions"]
```

### Authentication - staff OTPs

- **Initiation:** staff enter username, mobile or email and submit sign-in. For an eligible active account created by the owner, the app automatically generates the code; no separate Generate action or device approval.
- **Current delivery:** the same code is available in owner-only central management and the Telegram group. The owner relays it to the intended staff member. Email, SMS and other verification alternatives are deferred.
- **Authentication:** requesting a code alone grants no access. Sign-in needs the correct valid code, consumed atomically once. Diagnostic logs must exclude OTPs and credentials.
- **Staff simplicity:** no staff passwords, passkeys, authenticator apps, biometric/Windows Hello requirements, permanent device allowlists or per-device owner approval. The owner reports phones are available, but staff do not have to enroll a local authenticator.
- **Separate requests:** each device's sign-in request has its own code, labelled with staff and device. Repeating that request reuses its code; a different request does not cancel the earlier one.
- **Telegram failure:** the identical central code remains usable until its original expiry. Delivery failure neither resets the code nor blocks sign-in. The staff response does not reveal whether an account exists or whether Telegram delivered.
- **Chosen technical safeguards:** eight random digits; five guesses per request; at most five new requests per account per 15 minutes (across its identifiers and devices); 30 start calls and 60 claim calls per IP per 15 minutes, in addition to the existing edge budget. A repeat does not reset guesses. These are implementation limits, not owner-entered settings; review against real abuse/load before production. Signed request proof is bound to the requesting installation; no device approval is introduced.
- **Protected code view:** only the configured owner can retrieve active codes through the app; allowed bot administrators follow Telegram's separate authority rules. Codes are encrypted at rest using a purpose-separated key derived from the existing private encryption binding, excluded from diagnostic logs and durable client caches, and removed from the active view on use, exhaustion, reset, disable or expiry. The app loads bounded pages of 50 automatically and refreshes while open every 15 seconds; a busy sign-in period must not silently hide later requests.

| Decision or limit                  | Agreed behavior                                                  |
| ---------------------------------- | ---------------------------------------------------------------- |
| OTP validity                       | Five minutes from generation                                     |
| Repeating the same pending request | Reuse its existing valid code                                    |
| Effect of a repeat on expiry       | No extension or replacement                                      |
| Successful use                     | Single-use; consumed code cannot sign in again                   |
| Expired or invalidated code        | Cannot sign in                                                   |
| Additional Generate click          | None                                                             |
| Device approval                    | None                                                             |
| Delivery now                       | Owner central management and Telegram                            |
| Email/SMS delivery                 | Deferred                                                         |
| Code and guess safeguards          | Eight digits; five guesses per request; repeat preserves guesses |
| Request budgets                    | 30 starts and 60 claims per IP per 15 minutes                    |
| Separate requests/devices          | Independent codes, labelled by staff and device                  |
| Telegram unavailable               | Use identical central code; keep original expiry                 |

```mermaid
flowchart TB
  Start["Staff submits username, mobile or email"] --> Eligible{"Active owner-created staff account?"}
  Eligible -->|No| Stop["No staff session or OTP for an ineligible account"]
  Eligible -->|Yes| Pending{"Same pending request has a valid code?"}
  Pending -->|Yes| Reuse["Reuse code; keep its original expiry"]
  Pending -->|No| Generate["Generate code automatically; valid for 5 minutes"]
  Reuse --> Available["Same code available to owner: central management + Telegram"]
  Available --> Central["Protected active-code list: 50 per page; automatic loading; 15-second refresh"]
  Generate --> Available
  Available --> Relay["Owner gives code to intended staff"]
  Relay --> Check{"Correct, unexpired and unused?"}
  Check -->|Yes| Consume["Consume once and create staff session atomically"]
  Check -->|No| Retry["Remain signed out; five guesses per request"]
  Consume --> Session["Stay signed in until sign-out or owner revocation"]
  Independent["Separate devices: independent labelled codes"] -.-> Generate
  Failure["Telegram failed? Central copy keeps same code and expiry"] -.-> Available
```

#### Auth implementation inventory - verification in progress

These are verified source facts, not proof of deployment or approval of unfinished behavior. Required behavior is defined above; remaining integration and checks belong in the backlog.

| Area           | Source state                                                                                                                                                                                                                                                                            |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Staff identity | Owner-created username/mobile/optional email, normalized uniqueness and lookup: [staff management](src/server/auth/staff.ts), [identifier parsing](src/server/lib/identifier.ts)                                                                                                        |
| Staff OTP      | Independent automatic request/claim path, encrypted active-code retrieval and reset: [staff login](src/server/auth/staff-login.ts), [routes](src/server/routes/auth-staff-login.ts)                                                                                                     |
| Staff screen   | Identifier followed by code; owner code view in Security: [sign-in form](src/main/ui/components/staff-sign-in.tsx), [owner code view](src/main/ui/components/staff-login-codes.tsx)                                                                                                     |
| Staff sessions | Non-expiring server credentials; current account, role and revocation checks remain enforced: [sessions](src/server/auth/session.ts)                                                                                                                                                    |
| Roles          | Reusable work roles, staff assignment and live transactional action checks replace Admin/Packer. Shared navigation/forms follow the same permission catalog. Verification remains in progress.                                                                                          |
| Owner          | Existing authenticator plus Telegram/device proof remains implementation inventory; the preferred password-plus-authenticator direction and recovery details are unresolved.                                                                                                            |
| Telegram       | Group commands/buttons call common staff/role/access services with transactional confirmations and actual-actor audit. Owner Security includes administrator and history panels. Mocked integration checks pass; live provider/database and packaged-shell verification remain pending. |
| Retired paths  | Public staff signup and staff SMS endpoints/senders have been removed. Owner-only QR proof is separate from staff OTP sign-in.                                                                                                                                                          |

### Staying signed in and staff access

- **One simple rule:** the app is signed in to a staff account or signed out. Any supported phone or PC is permitted; no shared/personal modes, Windows-profile requirement or device-use selector.
- **Persistent sign-in:** keep staff signed in through inactivity, closing/reopening the app and device restart while stored credentials remain available and access is authorized. No idle, daily, weekly or other scheduled sign-out/OTP prompt. Credential rotation must be transparent and preserve server-side permission/revocation checks.
- **New sign-in:** notify the owner after successful sign-in on a new device; do not require approval of that device.
- **Reset access:** owner signs the person out everywhere and invalidates all their pending sign-in OTPs. Account remains active for fresh normal OTP sign-in. Old codes/sessions must not revive.
- **Leaving staff:** disable their account, block access and retain their name on past business records and changes. Do not delete/anonymize historical work as part of disabling.
- **Different lifetimes:** the five-minute OTP expiry applies to completing sign-in, not to the signed-in session. Exact owner verification for reset remains open.

```mermaid
flowchart TB
  Login["Valid staff OTP consumed"] --> Signed["Signed in"]
  Signed -->|Idle, reopen or restart; credentials available| Signed
  Signed -->|Staff signs out| Out["Signed out"]
  Signed -->|Owner resets access| Reset["All sessions and pending OTPs revoked; account active"]
  Reset --> Out
  Out -->|Normal fresh OTP sign-in| Signed
  Signed -->|Owner disables account| Disabled["Access blocked; account disabled"]
  Disabled --> History["Past work keeps staff name and attribution"]
  Signed --> Notice["New-device success: notify owner, no approval"]
```

### Owner access and recovery

- **Preferred primary direction:** owner password plus authenticator-app code, conditional on secure password hashing fitting the free runtime budget. Do not silently weaken hashing or treat this preferred direction as fully finalized.
- **Other owner conveniences:** still to discuss. This does not introduce passwords or authenticators for staff.
- **Recovery direction:** a spare enrolled method and securely held offline recovery codes were selected. Exact enrollment, proofs, revocation and their relationship to the Telegram backup remain open; avoid a circular owner login that needs a staff code visible only after owner login.
- **No extra backup chain:** Telegram is the selected backup delivery/control channel; do not add more backup services.

```mermaid
flowchart TB
  Owner["Owner"] -.-> Primary["Preferred: password + authenticator code"]
  Primary -.-> Budget["Open: secure hashing within free runtime budget"]
  Owner -.-> Recovery["Recovery direction: spare method + offline codes"]
  Recovery -.-> Proof["Open: enrollment, proofs, revocation and Telegram relationship"]
  Owner --> Authority["Only owner controls accounts, permissions and security"]
```

### Telegram

- **Readers:** initially the owner and bot in a private group. The owner may later add a trusted code reader; reading messages does not grant command authority.
- **Allowed administrators:** explicitly allowed Telegram users can have the same staff-account, work-role, code and log administration powers as the owner through the bot. Ordinary staff roles and group membership do not grant this authority. Identify people by permanent numeric Telegram user ID, not a changeable username. The primary owner controls this separate allowlist.
- **Confirmation:** sensitive Telegram changes require a confirmation button from the same allowed actor. A fresh authenticator code is not required for this selected backup path. Bind confirmation to the exact proposed action, actor and configured chat, expire it and consume it once; attribute changes to the actual Telegram actor. Chose a five-minute confirmation lifetime. Consumption and the management change must commit in the same database transaction; cancellation, expiry or removed administrator access grants no authority.
- **Owner recovery boundary:** only the primary owner's configured Telegram ID may replace the owner authenticator, start owner enrollment or recover the owner login. Other allowed administrators cannot gain these powers through staff roles or the bot allowlist.
- **Codes:** staff delivery OTPs are available centrally and copied to the private group so the owner can relay the identical valid code. Expiry/single-use rules remain identical across channels. Owner-login, enrollment and recovery credentials stay on the primary owner's private path; group readers and delegated administrators must not receive them. Passwords, authenticator secrets/local codes, passkey secrets and offline recovery material are never copied to the group.
- **Complete administration:** user/access management, account creation, reset, OTPs, logs/diagnostics, slash commands and interactive controls. This is not a read-only or placeholder bot.
- **Stock boundary:** creation, editing and cancellation of stock records stays in the app. No Telegram stock-write workflows.
- **Shared authorization:** app and bot call the same authorized server operations. Telegram is not assumed immune to compromise and cannot restore unavailable Cloudflare/TiDB services.
- **Management audit:** a successful staff, role, reset, device-revocation or bot-allowlist change records its action, target, time and actual app/Telegram actor in the same transaction. Keep owner authorization distinct from who performed the action; do not fabricate an owner session or authenticator proof for the bot. Audit records contain no OTP, password, authenticator secret or confirmation payload. Code visibility remains separate from diagnostic logs.
- **Temporary confirmations:** proposal bodies are transient, separate from the retained action audit. Chose maintenance batches of at most 100, eligible after expiry plus 15 minutes; a delayed webhook cannot revive an expired confirmation. Proposal creation locks administrator authority through insertion. Removing an administrator uses the same authority lock and cancels pending confirmations, so re-adding them does not restore old approvals.
- **Webhook boundary:** require a cryptographically random 32–256-character secret using letters, digits, underscore or dash, checked before body parsing. Require the configured group and safe numeric actor IDs. Group messages and original callback messages must be no more than five minutes old; expired buttons ask the operator to send `/help` again. This menu lifetime does not sign staff out.
- **Resource limits:** management command arguments are bounded to 4,096 characters and 12 pipe-separated fields; stored confirmation payloads to 8 KiB. Callback data is at most 64 UTF-8 bytes. Chose a best-effort per-actor shield of 60 requests/minute; this is not a durable cross-isolate quota or an authorization boundary. Bot staff/code/device/history pages show 10 records with More controls; the owner app automatically loads pages of 50. Provider requests time out after five seconds and are not blindly retried.
- **Saved change versus delivery:** consume confirmation, domain change and successful metadata audit in one transaction. A duplicate confirmation cannot repeat the change. Failure to deliver/edit the completion message does not undo a committed change or ask Telegram to replay it; check the app or management history before retrying an uncertain action. Logs exclude codes and credentials; alerts do not block stock operations.

```mermaid
flowchart TB
  OTP["Staff delivery OTP"] --> Group["Private group: owner + bot initially"]
  Alerts["Operational alerts and sanitized diagnostics"] --> Group
  Group --> Reader["Owner relays same valid code; trusted reader possible later"]
  Owner["Primary owner + explicitly allowed Telegram administrator IDs"] --> Commands["Slash commands + interactive controls"]
  Commands --> Admin["Create/manage staff, roles, reset/revoke access and diagnostics"]
  Admin --> Core["Same authorized server operations as the app"]
  Group -.-> Guard["Group reader is not automatically a commander"]
  Commands --> Confirm["Sensitive changes: same actor and chat; exact action; five-minute, single-use confirmation"]
  Primary["Primary owner's Telegram ID only"] --> Recovery["Owner enrollment / authenticator replacement / owner recovery"]
  Recovery --> Private["Owner credentials stay in primary owner's private chat"]
  Confirm --> Core
  Confirm --> Commit["Recheck current administrator access; consume and change atomically"]
  Commit --> Audit["Commit action/target/time with actual app or Telegram actor; no credentials"]
  Confirm --> Expiry["Remove at most 100 expired proposal bodies per maintenance run, after 15 extra minutes; audit stays"]
  App["App work screens"] --> Stock["Stock create/edit/cancel stays here"]
```

#### Bot commands and controls

Use the slash command without details to get its field guide. `USER` accepts the staff username, mobile, email or account ID. A role accepts its name or ID. Separate fields with `|`; escape a literal pipe as `\|`. Mobile and username normalization are the same as in the app. `-` removes/omits optional email.

| Job                                                   | Command format                                                                                                                        |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Menu, availability and identity                       | `/help`, `/start`, `/status`, `/whoami`                                                                                               |
| Find staff                                            | `/staff` or `/staff USER`                                                                                                             |
| Create staff                                          | `/add_staff Name \| username \| mobile \| email or - \| role`                                                                         |
| Edit staff                                            | `/edit_staff USER \| name=Name \| username=Username \| mobile=Mobile \| email=- \| role=Role`; include only changes                   |
| Assign a role                                         | `/assign_role USER \| Role`                                                                                                           |
| Disable, reactivate or reset                          | `/disable_staff USER`, `/enable_staff USER`, `/reset_staff USER`; reset leaves account status unchanged                               |
| Devices                                               | `/devices USER`, `/revoke_device USER \| Device ID`; interactive device selection is also available                                   |
| Reusable roles                                        | `/roles`, `/add_role Name \| all`, `/edit_role Role \| name=New name \| permissions=view,receipts`; include only changes when editing |
| Staff codes                                           | `/codes`, `/code USER`; show request/device and original expiry, never owner credentials                                              |
| Diagnostics and audit                                 | `/logs` for sanitized failures; `/events` for successful management changes                                                           |
| Bot administrators: primary owner only                | `/admins`, `/allow NUMERIC_ID`, `/remove_admin NUMERIC_ID`; replying `/allow` to a person's group message selects their ID            |
| Owner setup/recovery: private primary-owner chat only | `/setup MOBILE`, `/recover`, `/status`; current implementation inventory, not a decision on the unresolved owner primary login        |

Role permission aliases: `view` = stock viewing, `receipts` = receipt management, `jobwork` = job-work management, `settle` = settling/reopening worker responsibility, `masters` = masters management and `restore` = history restore. `all` selects every work permission; `none` grants no work access. Neither grants account/security administration. Role edits affect every assigned staff member. Buttons cover navigation, staff/role selection, activation, reset, revocation, permission changes, confirmation, cancellation, refresh and further pages. Text commands cover field entry; no extra bot framework or provider is needed. Assigning a work permission through the bot does not add stock-write commands to Telegram.

```mermaid
flowchart TB
  Incoming["Webhook"] --> Secret["Check random 32–256-character secret before reading JSON"]
  Secret --> Gate["Configured chat + authorized numeric actor + message within 5 minutes"]
  Gate --> Read["Read: staff, roles, codes, devices, diagnostics or history"]
  Gate --> Proposal["Change: validate fields; lock authority and store exact proposal"]
  Proposal --> Button["Same actor confirms within 5 minutes"]
  Button --> Atomic["Recheck authority; consume, change and audit in one transaction"]
  Atomic --> Reply["Report result; delivery failure cannot repeat the saved change"]
  Read --> Paging["Bounded pages + More/Refresh; expired buttons require /help"]
```

### Shared documents

- **Purpose:** business documents generated through the app, not help/manual pages. Include QR links on challans so holders can download an electronic copy; later Excel/document sharing remains to discuss.
- **Access:** unguessable bearer links; anyone holding the link can access the specifically shared document and may forward it. No customer account required for this selected flow.
- **Boundary:** proposed separate document Worker, such as docs.username.workers.dev, exposing only explicitly shared files. No general stock or account-management access, and no second business system.
- **Discovery:** exclude shared responses from indexing; do not expose sensitive links in public navigation or sitemaps. Noindex is not authorization.
- **Open:** expiry versus printed-link lifetime, revoke/reissue, edited-document snapshots, exact downloadable content/private fields, storage and referrer/log leakage handling.

```mermaid
flowchart TB
  Business["App creates business document"] --> Share["Explicitly share this document"]
  Share --> Link["Unguessable link / QR on challan"]
  Link --> Worker["Restricted document Worker; proposed layout"]
  Worker --> Download["Link holder downloads this shared copy; no customer login"]
  Link --> Forward["Link can be forwarded"]
  Worker -.-> Open["Open: lifetime, revocation, versions, storage and exposed fields"]
```

### Deferred email and SMS

- **Status:** delivery through email/phone and other verification alternatives are deferred. The current OTP flow remains central management and Telegram. Do not provision or integrate selected senders yet.
- **Selected candidates:** Brevo and Mailjet for managed API email; Pingram for optional SMS. All other researched email/SMS/WhatsApp candidates are rejected; no WhatsApp integration is selected.
- **No domain:** the owner has none and requires $0 hosting/domains. Gmail/Outlook mailbox OAuth/SMTP sending integrations are rejected. A verified Gmail From identity is different from using Gmail to deliver, but sender-identity acceptance remains open.
- **Eligibility:** use established providers older than two years with recurring free allowances, no card/billing setup, trials, paid fallback or overages. Free-plan terms can change; availability is not a permanent guarantee. Provider evidence and unresolved eligibility live in the backlog.
- **Email:** production no-domain sender eligibility is unverified. Neither selected provider is established as offering a permanent provider-owned visible sender address; priority/failover remains open. Keep owner-relayed codes available when ordinary delivery is unavailable.
- **Future preference:** resolve the owner-created active account from the typed identifier, then prefer its stored email; otherwise SMS to its stored mobile within actual free allowance. No per-send owner SMS approval or arbitrary client-chosen recipient. Email rejection/delay/uncertainty fallback remains open.
- **SMS limits:** actual provider free credit governs sending. The owner's 10 to 15 monthly India SMS estimate is a planning input, not a verified quota. India delivery, remaining balance and free-only enforcement need verification. Use duplicate suppression, abuse controls and cooldowns; never enable billable use.
- **Small integration boundary:** one provider-specific HTTP adapter per service and one minimal wiring/selection point; minimal dependencies, no SDK tree/notification framework. Credentials, transport/timeouts and response normalization stay inside adapters. OTP generation/verification, expiry, single use, permissions, routing and generic budgets stay app-owned.

```mermaid
flowchart TB
  Current["Now: central owner area + Telegram"]
  Future["Deferred: managed delivery for active owner-created accounts"] -.-> Email["Stored email first: Brevo or Mailjet; eligibility open"]
  Future -.-> SMS["Otherwise stored mobile: Pingram; actual free credit only"]
  Email -.-> Failure["Open: email failure/delay/uncertain response fallback"]
  Future -.-> Boundary["One adapter per service + one wiring point; shared OTP core"]
  Future -.-> Cost["No card, billing, paid fallback or overages"]
  Current -.-> Future
```

### Discussion coverage

- **Recorded so far:** the topics and maps above, including the confirmed numerical OTP lifetime and the separate current-code inventory.
- **Still open:** screen inventory; receipts; actual stock identities/units; job-work details and exceptions; in-house operations; packing/dispatch/returns; masters, reports and printing; concurrency/uncertain saves; free-tier capacity, operations and acceptance. The exact coverage and open questions are maintained in [backlog](backlog.md#rebuild-requirements-discussion-active).
- **Deferred:** email/SMS/other verification alternatives, document-sharing details, monetary features unless later requested, and the separately parked processing exceptions. Advancing the business discussion does not finalize unresolved owner-security behavior.

## Unreviewed implementation inventory

The sections below retain the previous design and implementation inventory for review. They may contain unverified implementation claims and conflicts with the agreed rebuild. They do not authorize behavior or implementation; the confirmed topic rules above take precedence.

**Ownership**

- Part 1: business contract, including fields, calculations and numbering, to be re-established with the owner. Only explicitly reconfirmed requirements are approved for the rebuild.
- Part 2: technical requirements and implementation descriptions awaiting review; verify implementation claims against code. Code gaps live in `backlog.md`.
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
- Party details include tags, delivery locations with exactly one default when any exist, and optional job-worker capacity and alert days. The built-in `in-house` worker keeps its identity and job-worker tag.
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
- Super Admin adds all other accounts from Settings, grants business permissions and controls new staff sign-ins. Admins and Packers use the same approved staff login process; neither can self-register, enroll independent login methods or approve new sessions. Staff session continuity is owned by Confirmed rebuild requirements above.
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
- Job worker extra: dye batch capacity (cones), pending alert days
- Built-in job worker "in-house" for own dyeing, with its own capacity
- Data: `parties(id, name, tags, address, gstin, mobile)`, `locations(id, party_id, name, address, is_default)`, `job_workers(party_id, capacity_cones, alert_days)`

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

**Job-work implementation inventory**

- The confirmed contract and current worker-arrival behavior are owned by [Worker-return balances](#worker-return-balances); source availability and correction rules are owned by [Physical stock checks](#physical-stock-checks-and-retained-evidence). Do not use this inventory as a second requirements source.
- Verified current numbering uses the company-scoped `JW1-<integer>` series, at most 16 characters. The number, source allocation, issued snapshot and history commit together; exact retries return the same send without another allocation. Final numbering and statutory document requirements remain open in `backlog.md`.
- Current print output provides A5 Original and Duplicate copies, whole-send measurements, an optional cone/colour plan, firm/worker references, terms and receiver signature. Print/PDF uses the host dialog. Physical printing is owner-verified pending.
- Remaining send-form and wider processing gaps are owned by `backlog.md`.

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
- Signed-in Home shows the company-wide process overview described in Kanban, lists and orders, using recorded stock, job work and returns; it contains no invented dashboard metrics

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
- `batches` — source and actual returned stock: lot, owner, holder, stage, denier, cones, nullable kg, allocated kg, stock revision and quantity-review state. Planned send groups do not create stock batches.
- `job_sends` — issued company-scoped sends, copied master/tare details, request hashes and bounded cone/colour plans; `job_sequences` allocates company `JW1` numbers. Normalized worker-arrival/output/source, current-balance and retained-evidence tables follow the structure owned by [Worker-return balances](#worker-return-balances).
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
- Shared create controller: `packages/app-core/src/raw-create-save.ts` owns one raw-material create intent per form instance. A valid explicit `submit()` captures a synchronous `{ userId, companyId, permissionVersion, role }` context, normalizes the payload once and generates one reference. Concurrent or repeated submits share the original result. Transport failure, 5xx or malformed/mismatched success triggers at most one receipt GET; unknown or failed lookup stays `uncertain` with the intent preserved. A later rejection cannot establish that an earlier uncertain write failed. A confirmed result must match the submitted fields as well as its receipt scope and timestamp. `check()` is read-only; `retry()` reuses the original payload and reference and refuses conflict or expiry until reconciled. The uncertain state exposes that retry restriction after a failed reconciliation. A context change or `dispose()` invalidates the intent and suppresses late results. The new-receipt work page is wired to this controller. Remaining acceptance checks, durable recovery and other stock writes are tracked in `backlog.md`.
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
- Optional SMS OTP through Pingram: keep all provider-specific sending in a future provider-specific adapter as one small, removable, SMS-only file with one minimal optional wiring point. No provider SDK, email sender, provider-specific session/business logic or notification framework. Verification, expiry, permissions and generic delivery budgets remain in the auth core. Disabling/removing the sender must leave Telegram, QR, TOTP and account records usable.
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

- Session: staff continuity follows Confirmed rebuild requirements above, with persistent sign-in and effective owner revocation. Remove the existing 30-day inactivity sign-out during the agreed auth implementation; do not replace it with another idle or scheduled sign-out. Opaque token transport is HttpOnly cookie (web) / `Authorization: Bearer` (native); storage per shell: Section 5. Credential renewal must be transparent and bounded. Owner/security-session behavior remains under review separately.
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
- Settings routing and return behavior follow Confirmed rebuild requirements, Page workflows and small popups. Presentation: `design.md` Section 4.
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
- Selected loading direction: TanStack Query manages server reads and bounded infinite queries; TanStack Virtual keeps long tables/cards efficient. Keep one shared React implementation for all shells, existing app-owned styling and Zustand for UI state. These libraries are installed; remaining server register batching, cache and browser acceptance gaps are in `backlog.md`.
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

- Workers limits rechecked on 8 Nov 2026; TiDB on 28 Oct 2026; other rows on 27 Oct 2026. Verify again before a cost claim.

| Service           | Published free allowance                                                                                                                          | Source                                                                                                                                              |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Workers           | 100,000 requests/day; 10ms CPU/invocation; 50 external subrequests/invocation                                                                     | [Limits](https://developers.cloudflare.com/workers/platform/limits/)                                                                                |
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
- Selection-page history retains at most 32 transient requests per mounted scope. History state contains opaque markers only. Committed selections remove their requests; account, permission, company and form-factor changes wipe the scope. Browser Forward can reopen an uncommitted selection within that scope; reload discards unresolved markers.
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
- Playwright sets `KC_UI_TEST=1`, disabling development file watching and hot reload for its secret-free demo server so unrelated edits/builds cannot replace an open form. Normal development retains hot reload. Enlarged-text tests set their font size before page startup rather than racing a reload.
- Playwright forbids focused tests in CI. One diagnostic retry is allowed, but a flaky pass still fails CI. Failure screenshots and traces and HTML/JUnit reports are generated automatically. Pipeline gates, evidence retention and native build checks: [DEPLOY.md](../../DEPLOY.md) Section 4.
- Coverage reports describe loaded modules exercised by Bun; they are not an exhaustive app-wide coverage percentage or proof of browser/native behavior. No arbitrary percentage target substitutes for business assertions. New business behavior needs appropriate regression tests.
- Live TiDB correctness and native device acceptance remain separate: [backlog.md](backlog.md) TiDB launch work and Planned implementation. Physical Android layout, camera, install, motion and printer behavior are owner-verified pending.
- Local workerd verifies — `/api/health`, SPA serving, JSON 404s, migrations
- Authentication tests follow the short-term proof/send limits in Section 8; there is no app daily/monthly SMS count.
- QR login needs a second signed-in device (any camera) to approve; the approver types the last 4 characters of the code shown on the waiting screen
- Dev logs (`api*.log`) are throwaway and gitignored — never commit them
