# Business app reference

## Rebuild status: confirmed areas approved for implementation

- **Implementation authority:** the owner authorized implementing confirmed authentication and clear stock, job-work, and QC and redye rules while discussion continues. Build confirmed parts now; ask grouped multiple-choice questions only where a missing business rule blocks dependent work, and keep unrelated work moving. Unreviewed sections are not approved. No commit, deployment, live-account setup, or live-data operation is authorized here.
- **Fresh development app:** there is no real business data. No backward compatibility is required for old code, clients, or test records, though this does not authorize deleting test data.
- **Source of intent:** only the confirmed requirements below are the rebuild contract. The rejected specification sits separately under [Unreviewed implementation inventory](#unreviewed-implementation-inventory) and never proves intent.

## Confirmed rebuild requirements

### Reading guide

- **Confirmed:** agreed requirement. **Open:** unresolved decision or detail. **Deferred:** revisit later. **Current code:** verified implementation, which may differ from approved intent.
- Each topic pairs its rules and limits with a Mermaid map; update both together when a rule changes.
- Maps cover decisions agreed so far; screen names, exact stock math, and the full flow are still under discussion. A map does not mean a feature is implemented.
- Jump to: [app structure](#app-structure-and-hosting), [Android permissions](#android-device-permissions), [page workflows](#page-workflows-and-small-popups), [work tabs](#work-tabs-on-wide-layouts), [business scope](#business-scope-and-firms), [stock journeys](#flexible-stock-and-processing), [raw yarn and PVC cones](#raw-yarn-pvc-cones-and-dyeing), [weight scanning](#weight-scanning), [worker balances](#worker-return-balances), [physical stock checks](#physical-stock-checks-and-retained-evidence), [QC and redyeing](#qc-failed-yarn-and-redyeing), [Kanban and lists](#kanban-lists-and-orders), [Orders](#orders), [masters and change history](#masters-and-change-history), [staff accounts](#staff-accounts-and-work-permissions), [OTP sign-in](#authentication---staff-otps), [staying signed in](#staying-signed-in-and-staff-access), [owner access](#owner-access-and-recovery), [Telegram](#telegram), [shared documents](#shared-documents), [WhatsApp sharing](#desktop-whatsapp-sharing), [deferred delivery](#deferred-email-and-sms).
- Open questions and gaps: [backlog](backlog.md#rebuild-requirements-discussion-active). UI values: [design](design.md). Operations and secrets: [deployment guide](../../DEPLOY.md).

### App structure and hosting

- **Budget:** $0 upfront and ongoing, including domains. Use free hostnames with no billing setup, paid fallback, or overages. Hosting protects business operations but cannot promise uninterrupted availability.
- **Hosting:** Cloudflare Workers Free in the same account as the public website, in separate projects sharing account allowances. Capacity and provider-limit checks remain **Open** in [backlog.md](backlog.md).
- **Technical layout:** one app Worker serves frontend assets and `/api`, with owner management inside the authenticated app. A separate `docs` Worker at `docs.katariasyntex.workers.dev` serves the shared-link viewer and reads challans from the app Worker only through a private service binding. Links, layout and turn-off rules: [Shared documents](#shared-documents).
- **Business data:** one authoritative TiDB database. Operations require both Cloudflare and TiDB online; no offline stock-write queue. Handle concurrency and uncertain saves explicitly.
- **Other data:** website inquiries live in separate D1 storage per [AGENTS.md](../../AGENTS.md) Section 4.2.
- **Shells:** one shared app for web, Electron (office and remote PCs), and Capacitor Android (phones). Authorized work can run away from the factory. No iOS. Devices are never classified as shared or personal for sign-in.
- **Visual continuity:** keep the current app design, components, tokens, and layouts; no visual redesign is authorized.
- **Planning load:** about 10 users now and 50+ in a few years (owner planning inputs, not measured traffic).
- **Discovery:** authenticate private business data and mark app pages `noindex`. Noindex is crawler guidance, not access control. Public website SEO belongs to [website reference](../web/APP.md) Section 7.

```mermaid
flowchart TB
  People["Owner and staff"] --> Shells["Web, Electron, and Android: one shared app"]
  Shells --> App["Private business app"]
  App --> Management["Owner-only management"]
  App --> Work["Staff work allowed by role; screens still being defined"]
  Management --> API["Business API: same app Worker"]
  Work --> API
  API --> TiDB["One TiDB business database; online operations only"]
  API <--> Bot["Telegram: codes, administration and diagnostics"]
  Website["Separate public website: searchable"] --> D1["Separate inquiry D1"]
  Docs["docs Worker: shared-link viewer"] -->|"Private service binding"| API
  Docs --> Documents["Only explicitly shared business documents"]
  Account["Same Cloudflare account; separate projects; shared allowances"] -.-> App
  Account -.-> Website
  Account -.-> Docs
```

### Android: device permissions

Visual layout, badges and motion rules live in [design.md](design.md#android-permissions).

- **Permissions managed:** **Camera** (`camera`, for weighing-scale and device sign-in QR scans) first, then **Install app updates** (`install_packages`, for installing Kataria Syntex releases directly on the device). Statuses are read on entry and on every return to the foreground (`PermissionsPlugin.kt` via `devicePermissions()` in `platform.ts`).
- **Automatic first-run setup and boot completion:** setup completion is stored per device in `ks-permissions-setup.v1` (with an in-memory fallback if storage is blocked). After sign-in on Android, guided setup opens automatically only when setup has not been completed and at least one required permission is available and not yet granted. First run steps through only missing required permissions, stays open through the summary step once started, and records completion whether staff finish or choose **Skip setup**. If the first status check on boot finds every required permission already granted or unavailable, completion is recorded automatically so a later permission revocation in Android settings never interrupts active work. Initial status-check failures never block work and offer **Try again** and **Continue**.
- **Settings > Permissions and manual guided setup:** Android adds a **Permissions** section (`/settings?section=permissions`, also indexed in universal search) showing live statuses, guidance, direct actions and a **Guided setup** button opening `/permissions/setup`. Launching guided setup manually walks through every permission and records completion only when every required permission is granted or unavailable.
- **Camera behavior and scanners:** `PermissionsPlugin.kt` reports `"unavailable"` when the device lacks camera hardware (`FEATURE_CAMERA_ANY`), skipping camera setup and hiding weight-field **Scan** buttons (`watchCameraAvailability`). While Android's runtime prompt is available (`"prompt"`), the app requests camera access natively; once the prompt is disabled (`"denied"`), it opens the app's Android settings. Tapping **Scan** on a weight field while camera access is `"prompt"` or `"denied"` opens `PermissionPromptSheet` (with **Type instead** returning focus to the weight input) and opens the scanner automatically once granted. Both `WeightScanDialog` and `QrScannerDialog` wait for native camera access before calling `getUserMedia`, show a single camera-access panel until ready, and automatically retry once camera access is granted or staff return from Android settings.
- **Install app updates behavior:** on Android 8 and newer, `install_packages` reports `"prompt"` on a fresh install until Android's Unknown App Sources screen (`ACTION_MANAGE_UNKNOWN_APP_SOURCES`) has been opened at least once (recorded in native `SharedPreferences` `ks_permissions_prefs` under `install_packages_asked`), then `"denied"` while still off and `"granted"` once enabled (devices below Android 8 report `"granted"`). If the per-source settings page cannot open or is restricted, the plugin falls back to the app's Android details settings; returning without granting leaves the settings action available. In **Settings > Updates**, tapping the update action while install access is `"prompt"` or `"denied"` opens `PermissionPromptSheet` before installing (starting the install automatically once granted) alongside an inline **Allow app updates** guidance row whenever an update is ready or after an `install_blocked` result. The blocking `UpdateDialog` also requires install access before applying an update, showing inline settings guidance and clearing stale `install_blocked` copy once allowed.
- **Web and Desktop:** Web uses the browser's camera permission; Desktop uses the Electron app's camera access. Android device permissions appear in a browser only in local `demo` mode when explicitly enabled (`?androidPermissions=1`, remembered for the browser session in `ks-preview-android-permissions`).

```mermaid
flowchart TB
  Boot["Android: sign in or return to foreground"] --> Check["Read Camera and Install app updates status"]
  Check -->|"First boot check: all required granted or unavailable"| AutoDone["Record setup completed; do not interrupt work"]
  Check -->|"First run: setup incomplete and required access missing"| Guided["Guided setup: missing required steps, then summary"]
  Guided -->|"Finish or Skip setup"| Done["Record setup completed and enter app"]
  Settings["Settings > Permissions (/settings?section=permissions)"] -->|"Guided setup (/permissions/setup)"| Manual["Manual guided setup: all permissions"]
  Manual -->|"All required granted or unavailable"| Done
  Scan["Tap Scan or open QR scanner"] --> CamReady{"Native camera granted?"}
  CamReady -->|No| CamPrompt["Explain and ask (runtime prompt or Android settings) before getUserMedia"]
  CamReady -->|Yes| Stream["Start camera stream; auto-retry after returning from Android settings"]
  CamPrompt -->|Granted| Stream
  Update["Settings > Updates or UpdateDialog"] --> InstReady{"Install app updates allowed?"}
  InstReady -->|No| InstSettings["Open Unknown App Sources (mark asked in SharedPreferences; fallback to App details)"]
  InstReady -->|Yes| Install["Run Android package installer"]
  InstSettings -->|"Return to app"| Check
```

### Page workflows and small popups

- **Dedicated work pages:** receipts, stock checks and corrections, job-work sends and arrivals, record details and history, reference-record edits, and staff and role edits open as dedicated pages inside the shell when they hold substantial data or controls. Replace the previous page's content without a fullscreen modal, scrim, or focus trap. Keep related sections together without repeating fields or stacking boxes.
- **Quick controls:** keep register filters, sorting, company switching, page search, calendars, date presets, and ordinary choices in context. Filters apply immediately while the register stays mounted. Long lists scroll and support text search. Dismissing a popup returns focus to its trigger.
- **Phone row sheet:** on phone layouts (below 768 pixels), adding or editing repeating rows inside a work form (order items, worker-arrival portions, party delivery locations, color dye recipes, packing boxes, challan rows, and recipe ingredients) opens a floating bottom sheet island while committed rows show as compact summary cards on the work page. **Cancel**, Close, or Escape discards an unsaved row draft without altering the work page; **Add** or **Save changes** validates that row before committing it to the work page (keeping the sheet open and focusing the first invalid field when validation fails). Wide layouts keep repeating rows inline.
- **Navigation:** every work page shows a clear heading and Back action. Browser and Android Back step back through the current task before leaving its register, preserving search, filters, and scroll while the register remains mounted. Stay in the same shell and wide tab without opening a new tab. A nested page returns to its immediate parent with its draft intact.
- **Save safety:** Back from an entry form with unsaved changes asks **Discard unsaved changes?** before leaving; an unchanged form closes at once. Validation errors and failed requests keep the draft. Pending and uncertain stock saves keep their reconciliation controls and block Back, tab close, company change, and other navigation until resolved. Resizing reflows fields without unmounting the form or controller; a layout change never resubmits a write.
- **Settings exception:** `/settings` opens a large floating window on wide layouts and a full-screen view on phone, sharing saved values and URL navigation. Closing the wide window returns to the retained workspace; direct visits fall back to a permitted page. Detailed staff and role management still opens dedicated work pages outside the window, with Back returning to the retained Settings section and full save-safety protection.
- **Calculator:** one instrument with two presentations, styled in [design.md](design.md#calculator), which owns its chrome, its placement and its exact sizes. Open it from the Calculator control on wide layouts and on phone.
  - **Wide web and desktop:** the calculator opens as one movable floating panel inside the app, and the workspace beside it stays interactive, so a form can still be read, clicked and typed into while a figure is worked out. Selecting Calculator again focuses the open panel instead of opening a second one. Its close button and Escape close it and focus returns to the control that opened it; a move to another page closes it too and leaves focus where the person went.
  - **Phone and Android:** on phone in every shell, and on Android at every width, it opens as a separate full-screen Calculator page inside the app shell. The page underneath keeps its content, its scroll position and any unsaved draft, and comes back exactly as it was. Opening Menu brings the navigation drawer over the Calculator page, and choosing a destination closes Calculator and opens that page. While that drawer is up it answers Escape and Back; the calculator stays open under it. Closing Calculator by its close button, Escape, or browser or system Back returns to the page underneath and puts focus back on the control that opened it. A window that changes from one layout to the other keeps Calculator open in the new presentation instead of closing it.
  - **Shared session:** both presentations read one session, so the current sum and the recent list are the same wherever Calculator opens. The session does exact decimal arithmetic with Indian grouping, reads a percentage in context (the share of the left operand for **+** and **-**, and a plain fraction for **×**, **÷** or on its own), previews the pending operation live before **=** is pressed, including the total left after **%** transforms the operand, accepts a pasted figure with currency marks, grouping commas, spaces or the trailing `/-` of an Indian amount, copies the result as a plain decimal, and keeps up to 30 recent entries. Closing and reopening keeps the sum and these entries until the account context or app session resets. Tapping a recent entry recalls its result, or fills it in as the second operand while an operator waits.
- **Presentation and status:** exact geometry, action placement, and motion live in [design.md](design.md); remaining device and packaged-shell verification lives in [backlog.md](backlog.md).

```mermaid
flowchart TD
  Start["Open an action"] --> Exception{"Calculator, Settings or date control?"}
  Exception -->|Calculator| CalculatorHost{"Wide layout on web or the desktop app?"}
  CalculatorHost -->|Yes| CalculatorPanel["Show or focus one movable floating panel; keep the workspace interactive"]
  CalculatorHost -->|No| CalculatorPage["Open the full-screen Calculator page; keep the page, its scroll and any draft underneath"]
  CalculatorPanel --> CalculatorState["Keep the current sum and up to 30 recent entries until the account context or session resets"]
  CalculatorPage -->|"Close by the button, Escape or Back"| CalculatorClose["Return focus to the control that opened Calculator"]
  CalculatorPage -->|Menu| CalculatorDrawer["Navigation drawer over the Calculator page"]
  CalculatorDrawer -->|"Choose a destination"| CalculatorNav["Close Calculator and open that page"]
  CalculatorDrawer -->|"Escape or Back"| CalculatorDrawerClose["Drawer closes; Calculator stays open"]
  CalculatorNav --> CalculatorState
  CalculatorClose --> CalculatorState
  CalculatorPage <-->|"Window crosses 768 pixels"| CalculatorPanel
  Exception -->|Settings| Settings["Wide: large window; phone: full-screen Settings"]
  Exception -->|Calendar or date presets| Date["Normal field popup or island"]
  Exception -->|Other action| Size{"Does entry, review or browsing need a workspace?"}
  Settings -->|Detailed staff or role task| Page
  Size -->|Yes| Page["Dedicated work page within the same shell or tab"]
  Size -->|No| Popup["Show the quick action or scrollable list in context"]
  Popup --> Dismiss["Dismiss the active layer and return focus"]
  Page --> Edit["Work with labelled fields and one primary action"]
  Edit -->|"Phone repeating row"| RowSheet["Bottom sheet island: Cancel discards draft; Add or Save validates before committing"]
  RowSheet --> Edit
  Edit --> Save{"Save outcome"}
  Save -->|Confirmed| Return["Return to parent; refresh affected records"]
  Save -->|Rejected| Draft["Keep draft and inline errors"]
  Save -->|Pending or uncertain| Retain["Keep task and controller and original save reference across resizing; prevent destructive navigation"]
  Retain --> Check["Check status or explicitly retry original save"]
  Check --> Save
  Page --> Back["Back returns to immediate parent and retained context"]
```

### Work tabs on wide layouts

- **Confirmed scope:** Chrome-style work tabs on wide PC and web layouts only. Phone layouts and Android (including wide Android screens) keep their single-page navigation with no tab strip. Visual styling, dimensions, and drag-region geometry belong to [design.md](design.md#wide-work-tabs).
- **Title bar and sidebar:** on wide layouts, the work tab strip sits outside the rounded work area panel, directly on the sidebar-tinted outer shell frame and aligned horizontally with the sidebar's top row (never above the sidebar). Directly below the tab strip, the work area sits inside an inset rounded-corner panel whose own crisp top border cleanly separates the tabs from the page below (phone stays full-bleed with no inset frame or work tabs). Closing the sidebar collapses it into a compact icon rail keeping **Open sidebar** at its top aligned with the tabs, plus Search, Workspace and Manage page icons with tooltips, Calculator, Settings, and a compact company switcher icon in the rail footer. Company selection lives in the open sidebar's top row (full name beside **Close sidebar**) and in the collapsed rail footer, never duplicated in the content title bar or a breadcrumb prefix. Page switching stays available via the rail, `+` and search; the full page heading remains below the title bar. Do not copy browser navigation or address controls.
- **Single-page workspace:** split view is removed. Keep one tab row and one visible page with no split actions, grouped tabs, second pane, or resize divider. Stock and processing split operations elsewhere are unaffected.
- **Navigation in a tab:** sidebar links, ordinary page search, and browser Back and Forward replace the current tab's page in place without creating another tab or changing other tabs. Each tab has its own identity; opening a page already open in another tab still loads it in the current tab.
- **New tabs and closing:** `+` opens a menu of permitted work pages, excluding popup-only pages like Settings and Desktop-only WhatsApp. Picking a page opens a new tab (duplicates allowed); cancelling creates nothing. The number of open tabs is limited by window width: once every tab is at its minimum width, `+` is disabled and says to close a tab first. On Desktop, an explicit **Share on WhatsApp** action may still open the single dedicated **WhatsApp** tab even when `+` is disabled at that limit (see [Desktop: WhatsApp sharing](#desktop-whatsapp-sharing)). Widening the window or closing the sidebar or a tab makes room again. Shrinking the window never closes open tabs. Tabs can be selected, closed, and reordered. Closing the active tab activates its right neighbour, then its left; closing the last tab opens the first permitted work page. Reopening a closed page starts fresh local state. Settings stays outside the tab strip per [Page workflows and small popups](#page-workflows-and-small-popups).
- **Pointer reordering:** Drag a tab along the strip to preview its new position. Release to apply the order or press Escape to restore the original order. The current page stays selected during reordering.
- **Retained work:** each open tab keeps its local page state, search and filters, and scroll position while inactive (an open Desktop WhatsApp tab also keeps its WhatsApp session and waiting share files while inactive). Replacing a tab's page resets only that destination's state. Dedicated task pages follow [Page workflows and small popups](#page-workflows-and-small-popups). Because switching, opening, closing, or reordering tabs does not replace the visible page, read-only detail pages (such as send details) allow tab changes; visible dialogs, pending or uncertain saves, or open entry forms block tab changes until finished or closed to protect drafts and unresolved saves. Tab navigation never auto-saves.
- **Lifetime and access:** tabs are in-memory UI state, not browser tabs or windows. Reloading or switching between phone and wide resets the workspace (closing any open Desktop WhatsApp tab and cleaning up its waiting files) and restarts from the current URL (returning to the first permitted work page if the WhatsApp tab was active). Signing out or changing account, firm, or work permissions clears the workspace, including closing an open Desktop WhatsApp tab and cleaning up its waiting files. Tabs never exceed current role permissions. Background tab effects pause and refresh data when resumed.
- **Keyboard:** each tab has a labelled close action. Arrow keys, Home, and End move across the strip; Enter or Space activates; Delete closes the focused tab; Alt+Shift+Left and Right reorder it. Browser Ctrl+T and Ctrl+W stay browser shortcuts. If the window shrinks below the open tabs' minimum widths, the strip scrolls horizontally without widening the page. Company selection and the `+` page picker are keyboard accessible.

```mermaid
flowchart TB
  Layout{"Wide PC or web layout?"} -->|No| Single["Current single-page navigation; no work tabs"]
  Layout -->|Yes| Open{"Navigation action"}
  Open -->|Sidebar, ordinary search or Back and Forward| Current["Replace the current tab's page; retain other tabs"]
  Open -->|+ menu: permitted work pages only| Room{"Room for another tab at minimum width?"}
  Open -->|"Desktop: Share on WhatsApp"| WaTab["Open or select the single WhatsApp tab even if + is full; keep originating tab"]
  Room -->|No| Full["+ disabled: close a tab first"]
  Room -->|Yes| New["Create another tab; cancel creates nothing"]
  Current --> Allowed{"Page permitted by current role?"}
  New --> Allowed
  Allowed -->|Yes| Select["Show the selected tab's page"]
  Allowed -->|No| Denied["Keep permitted workspace"]
  WaTab --> Select
  Select --> Work["One tab row; detached capsules and + beside last tab"]
  Work --> Keep["Retain per-tab page state, scroll and waiting WhatsApp files; no split UI"]
  Work --> Blocked{"Visible dialog, unresolved save or open entry form?"}
  Blocked -->|Yes| Finish["Finish or close it before tab changes"]
  Blocked -->|No| Change["Switch, open, close or reorder tabs; read-only detail pages allow this"]
  Change --> Work
  Change -->|Pointer drag| Preview["Preview the new position"]
  Preview -->|Release| Apply["Apply the order without switching pages"]
  Preview -->|Escape| Work
  Apply --> Work
  Reset["Reload, phone and wide switch, sign out, account, firm or permission change"] --> Clear["Clear retained workspace and WhatsApp tab; recheck access"]
```

### Business scope and firms

- **Confirmed scope:** stock, processing, and challans only. **Deferred:** prices, job-work charges, invoicing, payments, and accounting (revisit only if requested later).
- **Own firms:** start with one own firm and offer **Add firm** later; never require multi-firm setup. All firms share the one TiDB database. Auto-select the sole firm without prompting; the company control shows the active firm and switches when multiple exist. **Open:** per-firm stock boundaries, shared info, and inter-firm transfers.
- **Concurrent own firms and real books (Assumption):** two own legal firms (such as `KATARIA SYNTEX` and a sister silk-mills firm) may stay active and bill concurrently from the same premises, each with its own registration details (GSTIN, PAN, address, mobile) and separate document series (for example `G-` GST sales and `S-` out-of-state sales, plus job-work and return series). Old `(JOB)` and `-RETURN` books are document types and registers inside a legal firm, never separate companies.
- **Invoice links without pricing (Assumption):** keep rates, tax calculations, and billing out of scope (**Deferred**), while allowing challans to store optional Tally invoice back-references (`G-`, `S-`, `J-`) and producing quantity-only monthly summaries for reconciling dyer bills.
- **Yarn ownership:** track both our own yarn and customer-owned yarn for processing. **Open:** exact ownership, custody, receipt, and dispatch rules.

```mermaid
flowchart TB
  Scope["Current app: stock, processing, challans"] --> Firm["Start with one own firm; select it automatically"]
  Firm --> Add["Add another own firm when needed (or run two active firms from the same premises)"]
  Add --> Books["Job-work and return flows stay document series inside each legal firm, not separate firms"]
  Scope --> Ours["Our business's yarn"]
  Scope --> Customer["Customer-owned yarn"]
  Scope -.-> Money["Deferred: money features, only if later requested (optional invoice number links only)"]
  Add -.-> Boundaries["Open: firm boundaries and shared information"]
```

### Flexible stock and processing

- **Flexible routes:** own yarn may be traded unchanged or processed before sale. Do not impose the rejected specification's compulsory stage sequence.
- **Inside or outside:** soft-cone winding, dyeing, final-cone winding, and packing can each happen in-house or at a job worker. A worker may handle the whole process or part of it (for example, through final coning while we pack).
- **Direct physical delivery:** raw yarn may go from a supplier straight to a job worker without visiting our factory. **Open:** how documents and balances are recorded for direct deliveries.
- **No raw-to-soft app entry:** the business convention is "raw equals soft." Winding onto PVC is physical context, not a required app step. After recording 500 kg of raw material, staff must be able to send it straight to a worker; never require a soft-production record, invent one, duplicate stock, or block a send.
- **Lots in a run:** source lots may stay separate or physically mix. Keep links to every original source lot either way, without erasing origin or duplicating stock. For physically mixed same-owner lots, record one measured output linked to its inputs (100 kg from A + 50 kg from B producing 148 kg keeps those inputs and the 148 kg output; never invent a per-source split of the 2 kg difference).
- **Unweighed input contributions:** same-owner portions may mix even when only the combined output is weighed. Save the combined measured kg and all source links; keep unmeasured input contributions and source remainders unknown until measured. Never split proportionally or require separate input weighing first.
- **Owners in a run:** different owners' yarn may share processing, but each owner's yarn and quantities must stay separate. Never mix customers' stock or transfer ownership silently.
- **Worker-to-worker transfer:** record one direct transfer from worker A to worker B, keeping source links and ownership without inventing a factory visit. Track dispatch and receipt: yarn dispatched from A but not yet received by B is in transit (reduces A's pending stock at dispatch; opens B's held balance at receipt; never held by both). Allow saving dispatch and receipt together if B already has the yarn. **Open:** transfer documents, measurements, and in-transit discrepancies.
- **Other exceptions:** redyeing is confirmed; detailed splits and other rework remain **Open**.

This map shows possible routes from the owner's examples, not a compulsory sequence.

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

The business buys its own raw yarn or receives party-owned yarn for job work. The usual physical path below is an example, not a compulsory app workflow.

| Physical step          | Owner-confirmed description                                    | Boundary or clarification                                                               |
| ---------------------- | -------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Incoming raw yarn      | Usually on large cones; about 3 kg or more given as an example | Example only, not a minimum cone weight or required size; document weight basis varies  |
| Preparation for dyeing | Rewind onto smaller plastic tubes called **PVC** locally       | Keep PVC as the shop term; do not infer chemical specs or a fixed tube or tare weight   |
| Small-cone size        | About 1,000–1,500 g per cone in the usual example              | Not a required size or conversion ratio; do not infer yarn-only weight or standard tare |
| Next operation         | Usually continues to dyeing                                    | Not a compulsory app-entry sequence                                                     |
| Repeated dyeing        | Redyeing also happens                                          | Track failed cones and actual shade; good returns become usable, failed stay separate   |

- **PVC terminology:** the business winds yarn onto plastic tubes (it does not make them). Shop staff call this "soft" because yarn can then be dyed in hot water, whereas paper tubes fail. See [Flexible stock and processing](#flexible-stock-and-processing) for why this is not a required app entry.
- **Flexible intake:** receive whatever arrives, including purchased yarn, customer-owned yarn, or old or already-dyed yarn for redyeing. Optional details include sender, supplier lot, challan reference, printed box details, yarn description, and notes. Never force separate forms or toggles per route or reject a receipt for missing lot or challan references; require only identity, ownership, and quantity details needed for safe stock records.
- **Sender meaning:** picking a sender does not change yarn ownership or classify that party as a commercial supplier. A customer, worker, or other party may send yarn; preserve the actual relationship.
- **Receipt entry:** start with date, sender, owner and weights. A new receipt defaults to today and the active company as owner. During the account session, each company remembers the last sender and weight unit from a confirmed new receipt. The sender field starts empty and the remembered sender appears first in the picker. **More details** holds lot, denier, `DO No.`, godown challan no, supplier invoice no, each-bag weight, bags, `Cones`, `Boxes`, `Credit note with stock (sales return)`, and notes. It starts open when the receipt has any of those values, including a zero count or credit-note flag. New receipts and opening stock offer **Save & add another** alongside the primary save action: it saves the entry, refreshes the register, keeps the entered date, sender (on receipts), and weight unit, clears every other field (returning owner to the active company and collapsing **More details**), assigns a fresh save reference, and focuses the next empty field (`Sender` when blank, otherwise `Net weight`).
- **Incoming measurements:** accept the supplier or customer document weight or our own weighing; never force reweighing at receipt or invent a weight basis.
- **Receipt counts:** bags, `Cones` and `Boxes` are optional whole-number observations (zero is recorded; blank means unknown). Never treat original receipt counts as remaining counts after a weighed send. When `bags` and `each-bag weight` are entered for merchant deliveries, net weight is filled as `bags × each-bag weight` unless both gross and tare are entered.
- **Weight entry and field order:** show Net first, then Gross and Tare, in that visual and keyboard order on receipt entry, edit and weight correction. Worker-arrival portions also show Net first, with Gross and Tare in a disclosure. Combined arrival measurements show Gross, Tare and then Net. Send forms show gross before tare inputs and resulting net. Gross and tare are optional. When both are entered, net equals gross minus tare. Net-only entry leaves gross and tare blank without back-calculating. Zero tare is a present value. A known net must be positive. Reject impossible combinations. Net-only actions stay net-only.
- **Technical receipt bounds:** weights accept up to 3 decimals in kg and compute net in integer grams. Entered net and gross: 0.001–100,000,000 kg; tare: 0–100,000,000 kg; `each-bag weight`: 0.001–100,000,000 kg (requires at least 1 bag, with product `bags × each-bag weight` at most 100,000,000 kg). Counts: nonnegative safe integers up to 9,007,199,254,740,991. These are validation bounds, not typical factory quantities.
- **Unweighed arrivals:** allow saving a receipt before weight is known, keeping known bags and cones and references. Show kg as unknown or unweighed, never zero or an estimate. Ask for actual weight when moving a portion without inventing the remainder's weight or demanding the whole receipt be weighed first. Keep the remainder weight unknown until the operator marks **All material moved** on the final movement. Totals must separate known kg from unweighed stock.
- **Sending weight:** gross can include yarn, PVC tubes, and bags or sacks; tare covers applicable tubes and bags or sacks. Subtract entered tare to get net. Support both entered total tare and component calculations without a compulsory mode switch; never assume missing tare components are zero.
- **Weighing points:** weigh on send-out for dyeing, at packing, and when needed, not at every intermediate step.
- **Weight correction after onward use:** allow correcting a wrong receipt weight with a reason while keeping movement history and issued documents unchanged. Surface any mismatch for review instead of hiding it, fabricating balancing stock, or cancelling linked work. Block further movement from a mismatched receipt until a check or correction establishes a usable remainder; unrelated stock stays usable. Example: correcting 100 kg to 80 kg after 90 kg moved shows a 10 kg mismatch and holds that receipt until resolved.
- **No invented conversions:** never calculate small cones per large cone, assume equal cone weights, equate gross with yarn-only weight, or derive a duplicate soft balance from raw stock.
- **Purchase references, merchant bag-weight entry and print column order:** receipt intake accepts optional linked purchase references (`DO No.` delivery order, godown delivery challan no, and supplier invoice number), mill `Cones` and `Boxes` counts, `Credit note with stock (sales return)`, and `bags × each-bag weight` calculation on merchant deliveries without forcing reweighing. Keep screen weight entry `Net` first with `Gross` and `Tare` optional, while printed challans and stickers display `Gross Wt.`, `Tare Wt.`, and `Net Wt.` from left to right.
- **Tare formula and wording (Assumption):** use standard weighing terms (`Cones`, `Tare`, `Net`) while keeping trade packing units (`Bori` and `Bag` for bales/sacks), and calculate optional package tare with `tare = (cones × per-cone weight) + cover weight` (for example `0.08 kg` per cone plus a variable carton or bag cover weight around `1.8` to `1.9` kg), while keeping manual tare entry (**Enter tare manually**) and never assuming missing tare components are zero.
- **PVC tubes as a stocked consumable item:** track **PVC tubes** in a separate stocked consumable ledger (**Tube ledger**) completely outside yarn stock weights: per tube supplier, tube size (such as `57x170`), pieces per bag (for example `350`), per-piece weight (`kg ÷ pieces` over the recorded inward rows), outward, inward and `RETURN PVC` challan rows (date, challan number, bags, pieces, kg), configurable outward loss allowance (such as `2%` or `3%`), and a yearly opening balance (help text: "Tubes already held at the start of this ledger."). Balance = `opening kg + IN kg + returned kg − (OUT kg − allowance)`. An outward row keeps the allowance it was saved with, so changing the percentage later never rewrites saved history.
- **Explicit opening stock:** enter initial raw yarn balances through the explicit **Opening stock** header action (`entryKind = opening_stock`, omitting sender, purchase references and credit-note flag) instead of fake `OPENING STOCK` challans or remarks, clearly marked in registers, search, overview, recycle bin and history. Enter opening PVC-tube balances in the separate PVC-tube ledger.
- **Open:** correction-resolution actions, direct-delivery bookkeeping, shortages and excess, dispatch, and packing ([backlog](backlog.md#stock-workflow-discovery-coverage)).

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
  Docs["Document weights, bags × each-bag weight, and DO/challan/invoice refs accepted"] --> Fields["Receipt or correction: Net, then optional Gross and Tare"]
  Start["New receipt: today, active company owner and choices from the last save"] --> Fields
  SaveAnother["Save & add another: keep date, sender and unit; clear rest with a fresh save reference; focus next empty field"] -.-> Start
  Fields --> Details["More details: references, notes, bags, Cones and boxes; opens for saved values"]
  Fields --> Weight{"Gross and tare both entered?"}
  Weight -->|Yes| Calculate["Net = gross minus tare (or tare = (cones × per-cone) + cover)"]
  Weight -->|No| Net["Enter net if known; unentered gross and tare remain blank"]
  Net -->|Net not known| Unknown["Save unweighed; keep known bags and cones and references"]
  Unknown --> Move["Weigh the portion when moving it; remainder kg stays unknown"]
  Counts["Optional whole bags and cones; zero is recorded, blank unknown; never convert to kg"] -.-> Unknown
  Bounds["Receipt and corrections: 0.001–100,000,000 kg; tare may be zero; at most 3 decimals; safe whole counts"] -.-> Weight
  Move --> Last{"All remaining material moved?"}
  Last -->|No| Unknown
  Last -->|Yes| Close["Operator marks All material moved; close the unweighed remainder"]
  PrintOrder["Printed challans and stickers display Gross Wt., Tare Wt., Net Wt. left to right"] -.-> Calculate
```

```mermaid
flowchart LR
  PvcItem["PVC tube item: supplier, size (e.g. 57x170), pieces per bag, per-piece weight"] --> Ledger["Separate PVC-tube supplier ledger (outside yarn weights)"]
  Opening["Yearly opening balance + Inward bags, pieces and kg"] --> Ledger
  Outward["Outward tubes minus loss allowance (e.g. 2% to 3%)"] --> Ledger
  ReturnPvc["Used tube returns (RETURN PVC)"] --> Ledger
  Ledger --> Balance["Supplier PVC balance = Opening + In + returned − (Out − allowance)"]
```

```mermaid
flowchart LR
  Wrong["Receipt weight entered wrongly; some yarn already moved"] --> Reason["Fix receipt weight with a reason"]
  Reason --> Retain["Retain movement history and issued documents"]
  Retain --> Review["Show any quantity mismatch for review; no invented balancing stock"]
  Review --> Hold["Check or correct this receipt's remaining quantity before its next movement"]
  Hold --> Other["Other stock stays usable; issued history stays unchanged"]
```

### Weight scanning

Staff weigh cartons and yarn on digital platform scales with green or red seven-segment displays in kg (for example `18.400`). The camera can read that number into a weight field. Reading happens on the device; no picture leaves it.

- **Confirmed: typing stays the default.** Every weight field types exactly as before. A **Scan** action is optional: a small icon in the field on wide layouts, and on phone a **Scan weight** button inside a bottom strip of any floating sheet that holds weight fields, aimed at the weight field staff focused last (or the sheet's first weight field); full pages keep a floating **Scan weight** pill just above the keyboard.
- **Confirmed: sheets stay steady while staff type.** A floating sheet stays in place while the field being typed in is already visible above the keyboard; it scrolls its own content first and lifts only the minimum needed to keep the active field clear of the keyboard. Tapping **Scan weight** keeps focus and the keyboard on the weight field, so nothing moves under a finger.
- **Confirmed: a scan only fills the field.** Staff see the value in the field and can change it. Nothing saves by itself; the form's own save and checks apply as usual.
- **Confirmed: wherever staff enter a weight from a scale.** Every such field uses the shared weight input, so a new weight field gets **Scan** by using it:

  | Screen                    | Fields with Scan                                                   |
  | ------------------------- | ------------------------------------------------------------------ |
  | New and edit receipt      | Net, Gross, Tare (kg or g, as the form's unit)                     |
  | Receipt stock check       | Remaining net weight                                               |
  | Receipt weight correction | Net, Gross, Tare                                                   |
  | Stock by quality          | Physical count (kg)                                                |
  | Send to job worker        | Gross and manual Tare (kg or g)                                    |
  | Receive from job worker   | Gross, Tare and Net for each portion and for combined measurements |
  | Color program entry       | Delivered kg (New delivery)                                        |
  | Tare items (Masters)      | Weight per piece and Total measured weight (kg or g)               |
  | PVC tubes                 | Opening balance and movement weight (kg)                           |

- **Not scanned:** a Net worked out from gross minus tare (read-only), returned-share allocations, declared missing kg and order target kg. These are figures staff decide, not readings from a scale.
- **Live reading:** the screen shows the number as it is read and keeps updating while the scale settles.
- **Lock rule (engineering default):** the same digits in at least 3 reads in a row, spread over at least 300 milliseconds, lock the reading. A different reading starts the count again. Unreadable frames neither count nor restart it, unless more than 1 second passes between matching reads. A lock freezes the picture and shows **Use 18.400 kg** and **Scan again**.
- **Fitting the field:** the value goes in as the display shows it, never rounded. Gram fields get the same weight in grams. A reading the forms would reject (negative, more than 3 decimal places, or above the [receipt bounds](#raw-yarn-pvc-cones-and-dyeing)) still fills the field, and the reason shows on the scan screen and under the field so staff correct it there.
- **After Use or Type instead:** the scanner closes and focus returns to the same weight field, so the next field follows as before.
- **Failures:** the scanner says when the reader is still starting; after 4 seconds with no reading it shows **Can't read the display** with tips (move closer, avoid glare, hold steady) and **Type instead**. Blocked, missing, busy or paused cameras and a reader that fails to start each get a plain explanation and a retry where one can help. **Type instead** and Back are always available. The camera stops when the scanner closes, a weight is used, or the app goes to the background.
- **Torch:** offered only when the camera supports it, and off by default because LED displays glare.
- **Shells:** one shared scanner in every shell. Android: uses the existing `CAMERA` permission, hides **Scan** on devices without camera hardware, and asks for camera access before starting the stream (see [Android: device permissions](#android-device-permissions)). Web and Desktop: **Scan** shows only when the computer has a camera, so office PCs without one see plain fields. Web needs the secure app address; Desktop allows the camera only for the app's own pages. Accuracy on real scales and phones is `user-verified pending`.
- **Not included:** no vibration on lock, because the app has no haptics plugin.

```mermaid
flowchart TD
  Field["Weight field: staff type as usual"] --> Choice{"Tap Scan?"}
  Choice -->|No| Typed["Typed value"]
  Choice -->|Yes| Camera["Rear camera + wide guide box"]
  Camera --> Read["Reader runs on the device"]
  Read -->|No reading for 4 seconds| Help["Can't read the display: tips + Type instead"]
  Read --> Live["Live number updates while the scale settles"]
  Live -->|Same digits 3 times over 300 milliseconds| Locked["Locked: Use 18.400 kg or Scan again"]
  Locked -->|Scan again| Live
  Locked -->|Use| Filled["Field filled, focus back on it; reason shown if the value does not fit"]
  Help -->|Type instead| Field
  Filled --> Save["Staff review and save the form as usual"]
  Typed --> Save
```

### How the reader works

- **On the device, no model download:** the reader is a small seven-segment decoder (about 15 kB) that runs in a background worker, so the camera preview stays smooth. It loads the first time **Scan** is used and works offline in the installed apps. Camera frames never leave the device. The worker stays warm between scans, so opening the scanner again starts reading straight away.
- **How it reads:** each frame is cut to the guide box before its pixels are read, so the whole camera picture is never copied or scanned. A browser that cannot make that crop hands over the whole frame, which is still cut to the guide box before reading. It then finds the row of digits, corrects for tilt and slanted digits, and checks which segments of each digit are lit, trying more than one brightness cutoff. A second pass reduces the glow around bright LEDs. The decimal point is detected separately. Unlit "ghost" segments are ignored. A display read a moment ago is checked first on what it read, which keeps a steady scale quick; when the phone moves or the reading changes, the frame is scanned in full again.
- **What it reads:** three to six digits, an optional minus sign and up to three decimal places, on LED or LCD seven-segment displays.
- **Safety rule:** the reader gives a number only when every check agrees on the whole value, including the decimal point. When glare, clipping or blur leaves too little evidence, it gives no reading for that frame and the scanner keeps trying. A wrong number is treated as worse than no number.
- **Measured accuracy (browser evaluation, not yet on real phones):**

  | Test set                                              | Read correctly | Wrong | No reading |
  | ----------------------------------------------------- | -------------- | ----- | ---------- |
  | 6 owner photos cut to the guide box                   | 5              | 0     | 1 (glare)  |
  | 66 simulated camera frames (blur, tilt, light, glare) | 47             | 0     | 19         |
  | 120 held-out synthetic displays (LED colours and LCD) | 84             | 0     | 36         |
  | 6 deliberately clipped displays                       | 0              | 0     | 6          |

  Each read takes about 30 to 90 milliseconds in the browser evaluation. Live scanning tries several frames a second, so one unreadable frame only delays the lock. The app ships only the deterministic decoder; no learned model is downloaded.

- **Re-running the evaluation:** from `apps/app`, `bun --no-env-file scripts/scale-reading/evaluate.ts` (add `--details` for every case).

### Worker-return balances

- **Worker record:** track what was sent, received, and remains with each job worker against the original send, keeping ownership and references. Never require a separate handover for each process done by the same worker.
- **Partial worker return:** subtract actual received net kg from the sent balance (100 kg sent, 40 kg back → 60 kg balance). Keep cone counts separate without asking for an original-weight share per return. Settle final weight differences at closure; never let weight gain make pending kg negative.
- **Complete worker return:** once all sent yarn returns, close pending at zero even when actual net kg differs. Examples: 100 kg sent and 98 kg back → 98 kg received, -2 kg difference, 0 pending; 101 kg back → +1 kg difference, 0 pending, with an optional note for moisture or measurement differences. Never require owner approval for heavier returns, create negative pending, or alter the original sent weight.
- **Later packing measurements:** a later packing weight never becomes the worker's returned weight automatically, since drying or processing may have changed it. Record or update the return's own weight explicitly.
- **Issued worker-challan amendments:** correct issued details with a reason, keeping the original issued copy plus a corrected version under the same reference and linked work. Never overwrite the original or automatically void and reissue under a new number. **Open:** cancellation and stock effects of each amendment type.

**Chosen calculation for confirmed quantities**

- **Totals and pending kg:** store actual send net kg, measured return net kg, and the count of unweighed return records separately. Unknown return weight is never zero or estimated from cones. While responsibility is open, pending = `max(0, sent net − actual received net − settled missing kg)` only when all relevant return and settlement weights are known; otherwise show pending as unknown alongside known totals and unweighed counts. Example: 100 kg sent, 40 kg back, 1 unweighed partial return → unknown pending; weighing that return at 20 kg → 40 kg pending; settling 10 kg missing → 30 kg pending.
- **Closure and final difference:** completion is explicit, so a calculated zero never auto-closes an open send. Once all material returns and missing responsibility is settled, pending becomes zero even if some return weights are unknown (final difference stays unknown until those weights are entered). When all weights are known, final difference = actual total received − sent; missing-material settlements never count as returns or shrink that difference.
- **Return-weight basis:** filling a missing return weight updates that same return once (not a new arrival). Returned-net fields already mean net yarn; never deduct the send's PVC or bag tare again (masters and send snapshots have no worker-wide tube-inclusion setting). When gross and tare are entered, compute net before counting the return.
- **Cone counts (99A):** calculate pending cones only when sent and returned counts refer to the same physical cones and counts are known. Keep other counts separate (for example, rewound final cones); never subtract final cones from PVC cones, infer kg from counts, or split a send's weight across planned cone groups. Comparable missing-cone settlements stay separate from returned cones. A zero kg balance never establishes cone identity or missing counts.
- **Needs matching (100A, 103A):** allow worker arrivals before original sends are identified. Hold unmatched portions from onward movement while letting separately matched portions move once other checks pass. Matching updates the same arrival without guessing sources or duplicating stock, and never clears an independent QC or quantity hold.
- **Missing material (101A):** record yarn lost or discarded at the worker separately from returns and usable stock. A declaration leaves responsibility open. Explicit settlement releases only the recorded missing responsibility: it creates no factory return, changes no returned kg, and adds no financial fields. Example: 100 kg sent, 80 kg back, 20 kg settled missing → 0 pending, -20 kg actual return difference. Keep declaration and settlement as separate evidence. Declaring a known missing kg also needs every return and settlement on that send weighed, with no open missing case still holding an unknown kg; an unweighed return, an unknown missing settlement or an open case with unknown kg blocks a known-kg declaration until those weights are entered, while a declaration that leaves kg unknown stays allowed.
- **Partial settlement (102A):** settling 10 kg of a 20 kg missing case leaves 10 kg open. Keep each settlement and its quantity; retries must never release the same quantity twice.
- **Recovered after settlement (104A):** record recovered yarn as an actual return linked to the original send and settlement (20 kg settled + 5 kg later recovered keeps the 20 kg settlement evidence and adds a 5 kg arrival). Never erase the settlement or silently reopen responsibility. Returned totals count recovered yarn once; usable stock still follows matching, QC, and quantity holds.
- **Settlement authority (105A):** settling missing material and reopening worker responsibility use a separate work permission (`job_work.settle`, included in **All work permissions**). Ordinary `job_work.manage` access does not grant it; account and security administration stays separate.
- **Physical completion with missing material (106A):** allow marking **Nothing remains there** while a missing case is open. Physical completion is set, but responsibility stays open until the last unresolved case is explicitly settled.
- **Partial reopening (107A):** pick the missing quantity to reopen while keeping the rest settled. Example: 20 kg settled, 5 kg recovered, reopen 10 kg → 10 kg open, 5 kg still settled; original records stay intact, and no stock or return is created or undone.
- **Settlement with unknown kg (108A):** allow settling by known comparable cone counts or settling the whole remaining case explicitly when kg is unknown. Keep unknown kg unknown; never estimate per-cone weight or demand an agreed kg. Partial settlement needs a known quantity.
- **Recovery allocation (109A):** reduce open missing responsibility first by default, then still-settled responsibility; allow overriding when the recovered portion is identifiable. Example: 20 kg settled, 5 kg recovered, 10 kg reopened, then 3 kg more recovered → 7 kg open, 5 kg still settled. Recovery never reopens responsibility or creates stock.
- **Corrected recovery measurements (110A):** allow correcting an actual recovered return with a reason while keeping earlier settlements and reopenings intact. Flag the linked case for explicit manager confirmation (`job_work.settle`) of revised responsibility; never replay earlier actions, guess a new split, or block correcting the actual weight.
- **Recovery awaiting case allocation (111A):** allow recording a recovered portion against its original send even when its missing case is unknown. Manager case allocation stays pending (never auto-pick a case) and stays independent of stock holds (matching, ownership, QC, quantity). A recovered return may reference a closed send without reopening it, counting once in actual returns while keeping existing settlements unchanged until allocated.
- **Case versus actual return totals:** label a case's recovered figure **Recovered assigned to this case** so zero assigned never implies nothing returned. Unallocated recoveries still count in the send's actual received total and appear in Received yarn.
- **Current code:** shared kg and cone balances, optional send `allowanceKg` with expected return target (`sent net + allowance`), optional `plannedKg` + delivery party + broker feeding the **Color program** register (`/job-work/color-program`), quality-wise worker running balance (`Opening + Out − Returned = Closing`, including visible negative over-returns and editable opening balances), quantity-only `Gain yarn` kg classification on arrival portions (`gainKg` up to portion net kg, never modifying Confirmed send `pendingKg`), per-portion matching, normalized return storage, optional worker challan and invoice numbers, optional `Quality check (QC)` disclosure defaulting to `Not recorded` (while keeping `Failed` blocking onward movement), the monthly **Reconciliation** page (`/job-work/reconciliation`, search title **Job work reconciliation**, comparison API `PUT /api/job-work/reconciliation/statement`, shared type `WorkerMonthlyStatement`) per worker/month/quality with dyer report/invoice/oil weight comparison (`dyer - ours` differences), the A4 reconciliation report and CSV export (`job-work-reconciliation-…`), audited monthly shortage/surplus settlements and reversals (`worker_monthly_settlements`, append-only `worker_monthly_settlement_events`, `job_work.settle`), arrival register and forms, explicit all-returned controls, missing declarations, partial and whole settlement and reopening, **Nothing remains there**, explicit physical reopening, and recovery-flag capture are implemented locally. Ordinary additions to closed sends are blocked. **Open gaps:** manager assignment of recovered portions to cases and settlements, linked-case correction review (110A), and general onward movement from returned stock. Migrations are unapplied; live TiDB and packaged-shell acceptance remain pending.

**Chosen return-record structure**

- **Arrival and portions:** one arrival record represents one real arrival (optional overall measurements). Default to one physical portion; add portions only for different ownership, matching, QC, colours, or handling; never force one portion per planned dye batch. Keep entered portion order in storage so reloads never reshuffle Portion 1 and Portion 2. Require worker, date, and a unique physical-portion reference; other fields stay optional where allowed. QC is explicitly `Good`, `Failed`, or `Not recorded` (redye release still uses `Good` or `Still failed`).
- **Job work screens:** Receive leads with worker, date, first portion net under a **Weights** heading, and original send (named as the next step until a worker is chosen), with `Quality check (QC)` defaulting to `Not recorded` inside a collapsible disclosure alongside optional gross/tare, yarn details, more sends and recovery, worker challan and invoice numbers, and separate portions. Each received portion picks its denier from the Masters **Denier / quality** list, starting from the original send's denier when it is known, so no free-text denier is recorded. Choosing an original send fills any empty or previously inherited denier, lot number, and single planned color from that send without overwriting values the user entered or picked. When the chosen worker has exactly one open send, Portion 1 pre-selects that send automatically with its lot, denier, and single planned color filled, remaining clearable through **Original send not known**. Newly added extra portions inherit Portion 1's first original send (when within the 200-link limit). After saving a new arrival with **Save arrival**, the screen returns to the Received register and shows a confirmation notice with a **View** action that opens the saved arrival's details (edits still return to the detail page). In create mode, **Save & add another** saves the arrival, refreshes the register, keeps the arrival date and worker, clears all portions and arrival details (collapsing disclosures), allocates a fresh arrival ID and save reference, and focuses Portion 1 net weight for the next entry. Send leads with worker, yarn source and weight sent, keeping tare, optional `allowanceKg`, soft cones, and planned colors (with optional `plannedKg`, delivery party, and broker) in disclosures; switching **Yarn being sent** to soft opens the disclosures that hold required fields (`Soft-cone count`, `Planned color groups`, and `Packaging tare and bags` when no tube is chosen and tare is not manual), and issuing a send from a receipt offers **Print challan** and **Open send** in its confirmation toast. The **Worker** picker lists up to five recently used workers first, most recent first, then the rest, and picks none in advance; both issued sends and saved arrivals remember the worker for that company. **Color program** (`/job-work/color-program`) tracks `planned kg − delivered kg = pending kg` across deliveries, and **Reconciliation** (`/job-work/reconciliation`) handles monthly worker reconciliation (including the **Sent and returned** ledger with **Sent to worker** and **Returned by worker** filters), shortage/surplus settlement, the A4 reconciliation report and CSV export (`job-work-reconciliation-…`). Send details offer **Receive yarn** with recovery preselected for a closed send, display the quality-wise **Quality balance** ledger (`Opening + Out − Returned = Closing`), and group responsibility actions under **Close or report missing**. Keep recorded matching, quality and recovered-yarn facts visible. Hide next-step badges until manager allocation, redye and onward movement are available.
- **Correcting a color program entry:** staff who plan entries edit a standalone entry's program date, planned weight, denier / quality, shade, delivery party, broker, worker and notes (the same fields the planning form collects). An entry created from a send's planned color group is corrected on that send, not here. Recorded deliveries stay as recorded, and pending weight follows the existing rule (`planned kg − delivered kg`), so setting the planned weight below what was delivered shows the same negative over-delivered figure the register already shows. Each save adds a version to **Change history** (the create is version 1, newest first, one row per changed fact). Saves carry the entry's revision that the page loaded and check it under the existing row lock, the same conflict check order edits use: every edit, recorded delivery and delete moves the revision on, so a save opened before any of them is refused with **This color program entry changed. Reload it before saving your changes.** and a **Reload entry** action instead of overwriting the newer change. A reply lost on the way keeps the entered values locked with **Check save status** (reading the entry list) and **Retry save**.
- **Source links and stock batches:** one physically mixed output has one stock batch with multiple source links; different owners need separate portions. Unmatched outputs stay on the arrival without a usable stock batch; matching creates the batch once in a neutral returned state using the original send's server-verified firm, worker, and owner (user-entered IDs never override send ownership). Changing owner or denier on a used batch is blocked; reducing used weight below movements or clearing it holds the stock for quantity review. Matching never clears QC or quantity holds or reopens a fully-moved source.
- **Attribution and display totals:** keep per-send attribution separate from output measurements. A fully matched arrival linked to one send can attribute its known combined net even if Good or Failed portions are unweighed, but never assign a combined total to one send while another portion is unmatched, and never split shared totals proportionally across multiple sends. The arrival register shows actual combined net, or sums portions only if every portion is weighed; unknown totals display `Unknown` with no `kg` suffix.
- **Send records and balances:** a send stores actual total gross, tare, and net once with its source link and worker; planned cone and colour groups hold counts and colour only (never inferred kg, bags, or worker-held batches). Send balances keep aggregates and revisions; arrival edits subtract the arrival's previous contribution before adding its revised one (40 kg credited + 60 kg newly matched = 100 kg, never 140 kg), and filling an unknown weight clears its marker once.
- **Corrections and recovery flag:** first matching or filling a missing weight needs no reason; replacing known weights, confirmed matches, or the per-portion boolean recovery flag (default off) requires a correction reason and retained before-and-after evidence. Pending recovery counts count physical portions, not missing cases. Because this pre-production payload requires the recovery flag without fallback, the eventual breaking release must raise `minAppVersion` under Section 12.
- **Missing-case API and evidence:** `/api/job-work/responsibility` handles declarations and physical completion (`job_work.manage`) and settlements and reopening (`job_work.settle`); stock viewers have read-only access. Ordinary complete returns use **Mark fully returned**; **Nothing remains there** can precede any return once missing yarn is declared; **Reopen worker balance** clears physical completion while keeping evidence and settlements. Responsibility events store normalized action, save reference, payload hash, actor and time, and before-and-after case and balance independently of 30-day history expiry.
- **Concurrency and uncertain saves:** arrival, responsibility and monthly settlement mutations recheck authority and revisions under transaction locks and use immutable save references with actor-bound status lookup (same protocol as Section 7). Exact retries return the original proof; changed payloads conflict; stale revisions require a fresh read. Lost replies or responses below HTTP 400 without saved proof lock the form with **Check save status** and **Retry original save** (expired or conflicting references cannot silently start a new save; rejected ordinary additions to closed sends keep the draft so the recovery flag can be fixed under a new reference). Confirmed saves reload live figures rather than applying old proofs. A standalone **Color program** entry follows the same rule with its entry id as the save reference: an exact retry returns the original entry, changed details under the same id conflict, and a lost reply keeps the form locked with **Check save status** (reading the entry list) and **Retry original save**.
- **Database call bounds and limits:** batch reads and writes and lock rows in stable ID order within one sequential TiDB transaction (never parallelize inside a transaction or split one arrival across saves). Contract tests verify up to 200 planned groups, 200 portions, and 200 source links within 24 database HTTP calls (create) and 30 (update); middleware, CPU, and live latency remain launch checks. Configured limits (implementation bounds, not typical factory quantities): 200 portions and 200 source links per arrival; weights up to 100,000,000 kg with 3 decimals (case kg in nonnegative integer grams within JavaScript safe integers); nonnegative safe-integer counts; 1,000-character notes and reasons; 50 records per cursor page.
- **Optional planned kg and color program (Assumption):** keep planned cone and color groups working with counts and color only (never inferring kg from counts or creating worker-held stock batches), and add optional user-entered `plannedKg` (plus optional delivery party and broker target) per planned shade so the **Color program** tracks `planned kg − delivered kg = pending kg` per delivery party, shade, and assigned dyer.
- **Send allowance, worker running ledger and gain yarn (Assumption):** allow an optional `allowanceKg` on a job-work send (deliberate extra yarn such as a 20 kg allowance sent with a lot) without altering original `sentNetKg` or letting gain make the Confirmed send pending balance (`max(0, sent net − actual received net − settled missing kg)`) negative. Show `expected return = sent net + allowance` alongside a **quality-wise worker running balance** (`Opening + Out − Returned = Closing`, displaying negative closing weights for over-returns just as on the worker's own challan). Positive return differences may optionally be classified as **`Gain yarn`** (kg, quality, shade, party) alongside the moisture/measurement note so monthly reconciliations separate excess yarn that dyers price separately (pricing remains **Deferred**).
- **Worker document refs, monthly shortage settlement and dyer reconciliation (Assumption):** worker arrivals also capture optional worker challan numbers (for example `J/2481`, `AM01307`) and worker invoice numbers alongside our send reference. Routine worker returns default QC to `Not recorded` inside an optional disclosure, allowing non-QC-gated returns to move directly while deriving process shortage from monthly quality counts alongside per-send missing cases. Provide **Monthly worker shortage & surplus settlement** per worker, quality, and optional shade under `job_work.settle` (replacing manual `ADJESTED` spreadsheet plugs while preserving full audit history) and a quantity-only **Job work reconciliation** (**Reconciliation**, `/job-work/reconciliation`) grouped by worker, month, and quality (showing opening stock, our challans out, returned net kg by `code + name` shade, worker challan and invoice references, optional oil/chemical kg, and gain-yarn kg without rates).

```mermaid
flowchart TB
  Arrival["One real worker arrival; worker and date first; optional worker challan/invoice ref"] --> Basics["First portion net, quality and original send (auto-picks sole open send; fills empty or inherited denier, lot and single color); QC optional (defaults Not recorded)"]
  Basics --> Parts["Optional rows: gross and tare; yarn details; more sends and recovery; then This arrival with extra portions (inheriting Portion 1's first send) and combined weight; challan and notes"]
  Parts --> Owners["Keep different owners separate"]
  Parts --> Links["One output stock record linked to every original source"]
  Links --> Single{"All portions matched to one send?"}
  Single -->|Yes| Total["Known whole-return net can belong to that send"]
  Single -->|No| Shares["Only measured contributions are known; no proportional or unmatched-portion guesses"]
  Arrival --> Save["Revision-checked atomic save; actor and retained evidence; remember worker"]
  Save --> Return["New arrival returns to Received register with View notice; Save & add another keeps date and worker and clears the rest"]
  Send["Send: worker, source, weight and optional send allowance"] --> Plan["Add tare, soft cones and planned colors (with optional planned kg for Color program)"]
  Send --> Details["Send details: Receive yarn or Close or report missing"]
  Send --> Balance
  Save --> Balance["Send pending balance (zero-floored) + worker quality running balance + monthly dyer reconciliation"]
  Balance --> Monthly["Monthly worker shortage settlement by worker and quality (job_work.settle) + gain yarn kg"]
  Save --> Retry["Same save reference returns its saved result; no duplicate stock"]
  Save --> Unverified["Lost reply or HTTP below 400 without proof: keep the reference and check status or retry the original"]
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
  Missing["Lost or discarded yarn"] --> Weighed{"Known missing kg: every return and settlement on the send weighed, and no open case with unknown kg?"}
  Weighed -->|Yes| Declare["Record known kg separately; responsibility stays open"]
  Weighed -->|No| Later["Declare with kg unknown; a known-kg claim waits until those weights are entered"]
  Later --> Declare
  Declare --> Settle["Explicit settlement; no returned kg or usable stock created"]
  Authority["Chosen roles: separate settle and reopen permission; included in All work"] --> Settle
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

```mermaid
flowchart LR
  Sent["Example: sent 100 kg"] --> All{"Everything returned?"}
  All -->|Yes, 98 kg measured| Less["Received 98 kg; difference -2 kg; pending 0"]
  All -->|Yes, 101 kg measured| More["Received 101 kg; difference +1 kg; pending 0; optional note"]
  All -->|Only 40 kg returned| Partial["Recorded balance 60 kg; cone counts separate; no extra original-weight calculation"]
  Partial --> Finish["Settle final difference when everything is marked returned"]
```

### Physical stock checks and retained evidence

- **Separate observation:** record actual remaining stock, who checked it, and when. Receipt and movement records stay untouched.
- **Confirmed discrepancy example:** corrected receipt is 80 kg, 90 kg already moved, and a check finds 20 kg remaining. Record the 20 kg check separately, keep the mismatch visible, and make only the 20 kg checked remainder available.
- **No fabricated balancing stock:** never invent a receipt, loss, ownership transfer, or proportional split to make documents agree; fix evidence later with an explicit reason and history.
- **Movement safety:** later movements consume the checked remainder; stale or repeated saves never restore moved stock.

**Chosen implementation contract**

- **Retained evidence and bin protection:** store append-only check and correction evidence (actor, time, source, observation or before-and-after measurements) and a monotonic stock revision, independent of 30-day history cleanup. A deleted source protected by stock evidence or referenced by an issued send stays in the recycle bin with no purge date (keeping both receipt and stock source so returns keep their origin). Restoring preserves checks and movements without refilling stock. Evidence loads 50 records per page, newest first.
- **Availability math:** a check stores remaining kg and cumulative moved kg at that revision; later movements subtract from it (20 kg checked − 5 kg moved = 15 kg available). Paper edits and restores never recalculate physical stock from the document. A positive check can reopen a source marked fully moved; a zero check releases nothing. In the 80/90/20 example: paper balance = -10 kg, available = 20 kg, physical-versus-paper difference = +30 kg; after 5 kg more moves: available = 15 kg, paper balance = -15 kg, difference stays +30 kg. Negative paper balance is a discrepancy, not negative stock.
- **Unknown and cleared weights:** without a valid check, an unweighed source stays unknown, while a used known weight cleared to unknown (or a backwards allocation counter) holds for checking. Valid checks keep their physical basis if paper measurements change.
- **Permissions and stock view:** the same availability resolver backs receipt summaries, source lists, and locked send allocation. `receipts.manage` authorizes checks and corrections; stock viewers see read-only figures and evidence. The register's **Stock** action and receipt form's stock link open the same work page. **On receipt** shows receipt net weight; **Already moved** shows the moved weight; **Left here** shows available stock or that a count is needed. The paper balance appears separately only while it differs from **Left here** or a physical check exists, followed by the last check, the difference and the evidence history.
- **Check and correction forms:** **Count what's left** opens a focused page, loads fresh stock, starts remaining net kg blank, and accepts zero. Stale saves clear the entered weight and require reload and re-entry. **Fix receipt weight** opens a focused page with fresh measurements, follows the [receipt weight-entry rules](#raw-yarn-pvc-cones-and-dyeing), and requires a reason whenever replacing a used or checked known weight (ordinary edits and history restores cannot bypass this; first recording a missing measurement stays allowed).
- **Concurrency and uncertain saves:** requests carry the source revision and an immutable operation reference. Server locks the source and rejects stale revisions without writes; exact retries return the original proof and reload live stock. Uncertain saves lock the form with **Check save status** and **Retry original save** (conflicts and expiry block POST retries; account, firm, or permission changes invalidate the form).
- **Configured limits:** remaining kg 0–100,000,000 kg (3 decimals); corrected net and gross positive, tare at least 0; correction reason 1–1,000 trimmed characters; new operation references valid for 24 hours (at most 60 seconds of clock lead), replay retained 30 days, stock evidence durable.
- **Monthly quality-wise shortage check (Assumption):** alongside per-receipt `Count what's left`, provide a periodic **Monthly stock check & shortage summary** grouped by quality and owner/party (mirroring `GOODS SHORTAGE` monthly write-offs), comparing expected book kg against counted physical kg to derive monthly shortage or excess with an explicit audited adjustment rather than silent spreadsheet plugs.
- **Current code:** shared model, evidence storage, revision-checked mutations, edit and restore guards, send allocation, UI, and local demo are implemented. Migration is unapplied; live TiDB and packaged-device acceptance remain pending.

```mermaid
flowchart TB
  View["On receipt, Already moved and Left here; paper balance and evidence below"] --> Check["Count what's left: fresh source, blank actual net kg"]
  View --> Monthly["Monthly quality-wise stock count: derive shortage or excess"]
  View --> Correct["Fix receipt weight: fresh measurements and reason"]
  Check --> Save["Save one captured intent"]
  Monthly --> Save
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
  Form["Capture source revision + new observation or correction + operation reference"] --> Lock["Recheck work permission and lock current source"]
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

- **Separate condition and shade:** record the actual color and QC pass or fail separately. Never overwrite an earlier actual color with a planned redye shade before work happens.
- **Flexible reason:** redyeing can follow a bad shade, incomplete dyeing, or another issue. Use an optional note, not a closed reason list.
- **Partial failure without separate weighing:** if 100 cones return and 10 fail, separate the 10 failed cones now and leave their kg blank until weighed. Never split kg proportionally by cone count or invent zero weight; keep lot totals distinct from unweighed part weights.
- **Stock protection:** failed cones remain owned, visible stock for redyeing; never auto-loss, scrap, or usable stock. Unknown weights must not appear as available kg or allow double allocation of cones.
- **Good cones move first:** in the 100-cone, 10-failed example, the 90 good cones can move or pack at their actual measured weight while the 10 failed cones stay unweighed. Never force weighing failed cones first or estimate from average cone weight.
- **Preparation:** rewind onto PVC only when the actual yarn needs it; no compulsory raw-to-soft record.
- **Redye receipt:** mark returned quantities **Good** or **Still failed**. Release only **Good** stock as usable; **Still failed** cones stay separate for another pass. Passing part of a lot never clears the rest.
- **Traceability:** retain source, send and receipt, and earlier actual shade on subsequent work. Mixing and multi-owner rules follow [Flexible stock and processing](#flexible-stock-and-processing). **Open:** worker-to-worker movements, losses, and final disposal.
- **Optional routine QC with monthly shortage derivation (Assumption):** keep the three QC states (`Not recorded`, `Good`, `Failed`) and the full redyeing workflow above whenever QC failure is recorded. Because routine daily dyeing returns skip per-return QC checks in practice, default arrival QC to `Not recorded` in an optional disclosure, let non-QC-gated returns move into packing or dispatch without blocking, and derive process shortage at month end from monthly worker and quality counts.

```mermaid
flowchart TB
  Receipt["Receive yarn; retain actual color and quantities"] --> Inspect{"QC recorded?"}
  Inspect -->|"Optional routine path (Not recorded)"| DirectUse["Usable stock; derive process loss from monthly counts"]
  Inspect -->|Good| Good["Good portion: usable stock"]
  Inspect -->|Failed| Failed["Failed cones: separate stock with actual color"]
  Failed --> Unknown["Separate kg unknown? Keep blank until measured; no estimates"]
  Good --> Move["Send or pack good cones using actual weight at movement; failed cones need not be weighed first"]
  DirectUse --> Move
  Failed --> Prepare["Rewind onto PVC only if actual yarn needs it"]
  Prepare --> Redye["Redye inside or outside; retain source and earlier shade"]
  Redye --> Return{"Record returned portions"}
  Return -->|Good| Good
  Return -->|Still failed| Failed
```

### Kanban, lists and orders

- **Whole-app overview:** Home provides one company-wide process overview with matching Kanban Board and List views covering orders, stock, job work, returns, and sales and dispatch. Both views share the same authoritative records, permissions, and filters, surfacing items that need action, reasons, and responsible workers in one place. Focused registers provide detailed work and full history without replacing the overview.
- **Home shows only items needing action:** finished records do not appear on Home. Both Home Board and List views apply the same inclusion rules below, and each Home column (`Orders`, `Factory stock`, `Job work`, `Returns`) has a **See all** link to its owning register:
  - **Orders** (`/orders`): include orders whose `status` is `open` or `in_progress` (which includes overdue orders: `open` or `in_progress` orders whose `dueDate` is before today). Exclude `completed` and `cancelled` orders.
  - **Factory stock** (`/raw-material`): include raw receipts that need a physical stock check (`requiresCheck` is true) or are available to send (`requiresCheck` is false, `allMaterialMoved` is false, and `availableKg` is above zero or unknown (`null` for unweighed receipts)). Exclude receipts that do not need a check and have nothing left (`allMaterialMoved` is true or `availableKg` is `0`). If a receipt's stock summary failed to load, keep it visible until refreshed rather than hiding it as finished.
  - **Job work**: include job-work sends with open worker responsibility (`balance.quantities.closed` is false). Exclude sends with closed worker responsibility (`balance.quantities.closed` is true). If a send's worker balance failed to load, keep it visible until refreshed rather than hiding it as closed. **See all** opens Sent.
  - **Returns**: include worker arrivals that are not fully matched (`matchingStatus` is `needs_matching` or `partially_matched`). Exclude `matched` arrivals (which remain in Received via **See all**, including any with unchecked QC, failed quality, or pending recovery allocation).
- **Current record coverage:** shows confirmed orders, receipts and stock, sends and balances, and arrivals with real source links and no compulsory pipeline. Order stock reservation and sales and dispatch remain unavailable; show them honestly with no fake totals, cards, or actions. Never claim a partially loaded list is complete. Overview loads one bounded permission-checked batch per active source alongside full-dataset totals, server search, and **See all** links to each owning register.
- **Focused-register grouping:**
  - **Raw material:** stock needing a physical check groups first (unknown stays unknown; a protective zero during a required check is never labelled empty); remaining receipts split into available versus no remaining stock.
  - **Send:** open versus closed worker responsibility from the authoritative balance (never label closed responsibility as fully received when missing yarn was settled).
  - **Receive:** **Needs matching**, **Partly matched**, and **Matched** from the matching summary.
  - **Independent holds:** show unchecked-QC, failed-quality, and pending recovery-allocation counts separately; matching never implies QC is done.
- **Supported actions and context:** Raw material opens a stock check or eligible Send form; Send opens a seeded arrival or completion review; unmatched and partly matched arrivals open matching. Drag targets expose only supported actions; partial or review saves refresh actual state rather than forcing a column move. Preselected receipt and send references survive reload and browser Forward via explicit server links (receipt and batch IDs are not interchangeable).
- **Drag, Move, save, and partial moves:** dragging a card (or using the accessible **Move** action on phone and keyboard across all shells) opens the relevant prefilled form when details are needed (never mutate stock via a status label alone). Orders board drag-and-drop status changes follow [Orders](#orders). Saving commits through normal server rules; cancelling makes no change; uncertain saves stay unresolved without duplicates or an offline queue. Forms allow partial moves (100 kg with 40 kg moved leaves 60 kg at source; never move the full quantity by default or invent unweighed kg). The owner's example of moving worker-received yarn toward sales illustrates form-on-move only, not final columns or dispatch fields.
- **Deferred:** combined stock and order card identity, linked boards, production columns, stock reservation, and dispatch rules.

```mermaid
flowchart TB
  Scope["Home: company-wide overview of items needing action"] --> Filter["Include only actionable records; exclude finished records"]
  Filter --> OrdersCol["Orders: open or in progress, including overdue"]
  Filter --> StockCol["Factory stock: needs stock check or available to send"]
  Filter --> JobCol["Job work: open worker responsibility"]
  Filter --> ReturnCol["Returns: needs matching or partly matched"]
  OrdersCol --> SeeAll["Each Home column links via See all to its owning register"]
  StockCol --> SeeAll
  JobCol --> SeeAll
  ReturnCol --> SeeAll
  Filter --> Views["Board and List share the same filtered records, permissions and search"]
  Views --> Holds["Independent holds: matching, unchecked QC, failed quality and recovery allocation"]
  Views --> Drag["Drag a card or use Move to start a supported action"]
  Drag --> Form["Open prefilled form when details are required; keep source link"]
  Form -->|Cancel| Same["No record or stock change"]
  Form -->|Save| Check["Normal server validation, permissions and stock rules"]
  Check -->|Saved| Refresh["Both views refresh from authoritative records"]
  Refresh --> Partial["Partial example: 40 kg moved; 60 kg remains at source"]
  Check -->|Uncertain| Resolve["Keep pending result; reconcile without duplicate movement"]
  Coverage["Reservation and sales remain unavailable; combined cards and production columns deferred"] -.-> Scope
```

### Orders

- **Scope and status:** Orders (`/orders`, **New order**) record incoming party orders per active company. **Current code:** Order Register and Home overview are implemented locally; migrations are unapplied, and live TiDB and packaged-shell acceptance remain pending.
- **Header:** Party and Order date are required (`YYYY-MM-DD`, defaults today, backdating allowed). Optional Due or Delivery date (`YYYY-MM-DD`) cannot precede Order date.
- **Lines:** start with 1 ready line; allow 1–100 lines, preserving entered order. Each requires Denier or quality from Masters. Optional Color (blank = undyed or raw yarn, no fake color record), Target kg (0.001–100,000,000 kg, at most 3 decimals), Target cones (positive safe integer), and Line note (at most 500 characters). Targets are separate approximate customer figures; never convert cones to kg or treat targets as measured stock.
- **Optional context:** Order type (`Our yarn` or `Party's yarn`, starts blank), Delivery location (from party's Masters locations; defaults to party's default on new orders, clearable or changeable), Party reference or PO (at most 60 characters), Notes (at most 1,000 characters).
- **Pickers:** searchable Party, Color, and Denier pickers with inline **+ Add** for users with **Manage masters**. Color order: selected party's colors first, general (no-party) colors next, other parties' colors last (labelled with party name). Inline color creation links to the selected party. Saving adds the `customer` tag to the party if missing.
- **Numbering and duplicate warning:** atomic company sequence assigns `ORD-1`, `ORD-2`, … (never reused on cancel or delete). Warn without blocking when another active non-deleted `open` or `in_progress` order in the same company, party, and order date matches a line's denier and color (including two blank colors), naming that order.
- **Stock boundary:** no stock reservation or deduction yet; stock matching, reservations, job-work linking, and dispatch remain **Open**.
- **Line lifecycle and overall status:** lines move between `Open`, `In progress`, `Completed`, and `Cancelled` with a status timestamp and optional reason (at most 1,000 characters, for example short or overweight closure like 97 kg versus a 100 kg target). Individual lines and whole orders support **Mark in progress**, **Complete**, **Cancel**, and **Reopen**; when some lines are already completed, distinguish cancelling remaining lines from cancelling the whole order. Overall status: `Cancelled` if all lines cancelled; `Completed` if none open or in progress and at least 1 completed; `In progress` if any in-progress or open and closed mixed; `Open` if all open.
- **Orders board drag-and-drop status changes:** on the Orders board (`Open`, `In progress`, `Completed`, `Cancelled`), dropping an order card on another status column changes the order's status using the existing order-level status change (`changeOrderStatus` with `target: "order"` in `src/server/modules/orders-actions.ts`), requiring `orders.manage` and the order's current `revision`:
  - **Confirmation versus direct moves:** moving to `Cancelled` asks for a short confirmation first; cancelling the confirmation leaves the order unchanged. Moving to `Completed` (from Orders row or card actions, the Orders board, **Change status**, or **Complete order** on the order detail page) and other allowed moves apply directly without confirmation or a reason gate; completing shows a toast with **Undo** (reopening to the previous status) and **Add reason** (opening reason editing).
  - **Existing allowed transitions (no new transitions):**
    - To `In progress` (`in_progress`): moves `open` lines to `in_progress`; allowed only when at least one line is `open` (so `Completed` or `Cancelled` orders cannot move directly to `In progress`).
    - To `Completed` (`completed`): moves `open` and `in_progress` lines to `completed`; allowed only when at least one line is `open` or `in_progress` (so `Cancelled` orders cannot move directly to `Completed`).
    - To `Cancelled` (`cancelled`): cancels non-cancelled lines; allowed whenever at least one line is not `cancelled`. When any line is already `completed`, the server requires an explicit `cancelScope`: cancelling remaining open and in-progress lines (`remaining`, leaving the order `Completed`) versus cancelling the entire order (`all`, moving the order to `Cancelled`); for an already `Completed` order, confirmation cancels the entire order (`all`).
    - To `Open` (`open`, reopen): moves `completed` and `cancelled` lines back to `open` without changing `in_progress` lines; allowed only when at least one line is `completed` or `cancelled` (so an `In progress` order with no closed lines cannot move directly back to `Open`). If an `In progress` order still has an `in_progress` line after reopening its closed lines, its derived status stays `In progress` and the board reflects the authoritative status.
  - **Disallowed drops and conflicts:** if a drop targets a status the rules do not allow (for example `invalid_order_transition`) or fails a revision or permission check (for example `order_revision_conflict`), the card returns to its original column and a short message explains why.
  - **Current code:** Orders board drag-and-drop status changes, direct **Complete** row/card actions (for in-progress orders, and on wide also for open orders beside **Change status**), immediate completion with **Undo** and **Add reason** toast actions (shared with `src/main/ui/components/order-details.tsx`), confirmation prompts for `Cancelled` (including `cancelScope`), and disallowed-drop feedback are implemented in `src/main/ui/pages/orders.tsx`.
- **Concurrency and recovery:** optimistic revision checks on edits, status changes, and deletes; immutable `X-Operation-Id` uncertain-save protocol on create (no offline queue). Retain 30-day change history with before-and-after comparison (**Restore** requires `orders.manage` + `history.restore`) and 30-day soft-delete in the shared Recycle bin (restore keeps original company and `ORD` number).
- **Access:** `orders.view` and `orders.manage` (**Add and edit orders**; includes view) are reusable work permissions included in **All work permissions**. Owner always has full access; `stock.view` alone does not grant order access.

```mermaid
flowchart TB
  Company["Active company"] --> Header["Party + order date; optional due date and context"]
  Header --> Lines["1–100 ordered lines: denier, optional color, targets and note"]
  Lines --> Targets["Approximate kg and cones remain separate; never measured stock"]
  Header --> Pickers["Search masters; permitted inline creation; party-first colors"]
  Pickers --> Customer["Save adds customer tag"]
  Lines --> Warning["Warn on matching active order; saving remains allowed"]
  Warning --> Save["Atomic company ORD number; immutable save reference"]
  Save --> Register["Order Register + Home overview; no stock reservation or deduction"]
  Register --> Lifecycle["Line and whole-order actions: progress, complete, cancel, reopen"]
  Lifecycle --> Status["All open: Open; any in progress or mixed open and closed: In progress"]
  Status --> Closed["All cancelled: Cancelled; no open or in-progress and some completed: Completed"]
  Register --> BoardDrop["Orders board: drop card on another status column"]
  BoardDrop --> Allowed{"orders.manage + existing transition allowed?"}
  Allowed -->|No| Reject["Return card to original column and show short explanation"]
  Allowed -->|Yes| Target{"Target Cancelled?"}
  Target -->|Yes| Confirm["Ask short confirmation first; keep cancelScope when completed lines exist"]
  Confirm -->|Cancel| Reject
  Confirm -->|Confirm| Apply["Apply existing order status change with revision check"]
  Target -->|No| Apply
  Apply --> Status
  Lifecycle --> Reason["Optional completion or cancellation reason and line status timestamp"]
  Lifecycle --> Revision["Revision checks; 30-day history and recycle bin"]
  Revision --> Restore["Authorized restore retains company and order number"]
  Register -.-> Future["Future: stock matching and reservation, job-work linking, dispatch"]
  Access["Owner or granted order permissions; manage includes view"] --> Register
```

### Masters and change history

- **Scope:** applies to all master records managed in `/masters`: Companies (`company`), Parties (`party`), Color book (`color`), Denier / quality (`quality`), and Tare items (`tare_item`). Unreviewed master-field details remain under [Unreviewed implementation inventory](#unreviewed-implementation-inventory); color-recipe dye suggestions live in [Dye suggestions for recipes](#dye-suggestions-for-recipes).
- **No-change saves disallowed:** saving an existing master record with no field changes is not allowed.
  - **Form rule:** on the master edit form (`src/main/ui/components/master-form.tsx`), **Save changes** stays enabled like the app's other work forms; it disables only while that save is in flight or when the person may not manage masters. Field problems are explained inline, and submitting an unchanged record simply reaches the server rule below.
  - **Server rule:** on `PUT /api/masters/:kind/:id` (`saveMaster` in `src/server/modules/masters.ts`), after checking `masters.manage`, validating and normalizing the submitted fields (including party job-worker tag normalization and comparing color recipe content), if nothing differs from the locked current record, the server ignores the save: it makes no database write, creates no new history version, advances no recipe version, and returns the current record.
  - **Real changes:** when at least one normalized field changes, the server updates the record, advances versions only for changed color recipes, appends one new `edit` history version with before-and-after snapshots, and returns the updated record.

```mermaid
flowchart TB
  Open["Open existing master record: company, party, color, denier / quality or tare item"] --> Enabled["Save changes stays enabled on every editable record"]
  Enabled --> Server["Check masters.manage, validate, normalize and lock current record"]
  Server --> Diff{"Any field differs from current record?"}
  Diff -->|No| Ignore["Ignore save: no write, no new history version, return current record"]
  Diff -->|Yes| Commit["Update record, version changed recipes, append history version and return updated record"]
```

### Packing, challans and color recipes

- **Packing:** record the date (with derived financial year `FY YYYY-YY`), one measured factory stock source, optional customer (`customerId`), lot, shade, denier, tare choices and weights, remarks, and boxes with gross weight, cone count and any manual tare or reject note. Save moves the combined net weight out of the source and creates one traceable packed or reject stock batch per box. The source owner stays the same. The server assigns each box a permanent number from a single continuous sequence across firms. Picking a customer tags that party `customer` and sets the default party in the Stickers popup.
- **Packing words, tare formula, optional lot and Grade (Assumptions):** use standard weighing labels (**`Cones`**, **`Tare`** / **`Tare Wt.`**, **`Net`** / **`Net Wt.`**) alongside the trade terms **`Carton No.`** / **`Box No.`** and packing units **`Box` / `Carton` / `Bori` / `Bag`** (covering both cartons and 200–504 cone `bori` bales). Default per-box tare uses **`tare = (cones × per-cone weight) + cover weight`** (for example `0.08 kg` per cone plus a variable carton or bag cover around `1.8` to `1.9` kg), keeping manual tare entry (**Enter tare manually**) per box and optional `Net`-only entry when gross and tare are unmeasured. Keep `Lot No.` optional free text (never auto-numbered or used as a stock key; mixed-shade boxes may select `MULTI COLOUR` or a combined shade). Add an optional **`Grade`** (`A`, `B`, `C`, `PDI`, blank by default) on each packed box. Print no standalone "Packing list"; packing outputs the six-up A4 carton stickers and feeds the dispatch report.
- **Packing repeats the batch (owner rule):** a new box starts with the cone count of the box before it, because one lot is packed the same way box after box; staff change the count only when it differs. The device also remembers the last **Tube tare** and **Box tare** picked and starts the next packing entry on them, so the same tube and cover are never re-picked for every batch; both remembered tares clear on account reset. **Save & print stickers** saves the entry and then always opens the **Print stickers** popup for the saved entry, because the owner decided printing waits for the party choice and never runs on its own.
- **Carton stickers (six-up A4, Assumption):** print six plain ruled heavy-frame labels per A4 sheet containing: firm name and financial year, customer/party name (honoring the party's `print name on document` flag), `Carton No.` (with year context), `Lot No.`, `Gross Wt.`, `Tare Wt.`, and `Net Wt.` (in that order), `Denier` (fused denier plus quality name), `Sh.` (shade `code + name` pair), `Cones`, and the exact notice `Please do not mix this lot no. with any other lot no.`.
- **Challans:** record the date (and stored `financialYear`), type, party, delivery location when supplied, and collapsible **Transport and references** fields (`Through` transporter party picker, `P/P / R.R / M.R. No.`, `L.R. No.`, vehicle, driver, e-way bill, `Broker` party picker, `Consignee / deliver at` second party picker and address, `Buyer's order number`, `Invoice number`, `HSN code`), remarks and measured item rows. Transporter and broker pickers filter Parties by `transporter` or `broker` role when any exist (otherwise falling back to all parties), selecting them tags the party accordingly, and choosing a Bill-to party with a `defaultBrokerId` pre-fills Broker when empty. Delivery rows select company-owned factory stock. A packed box goes out whole. Other measured stock may go out by weight. Job-worker, return and custom documents record details. Actual worker movements are recorded in Job work.
- **Picking packed boxes (owner rule):** a delivery challan offers **Pick packed boxes** beside **Add item**. One checklist lists every unused packed box in stock, leaving out boxes other challans already send and boxes this challan already holds. Confirmed ticks become one whole-box row each, in the same order as the checklist, and the challan's untouched starting row makes way for them. **Add item** stays for loose stock sent by weight.
- **Saving and printing a challan (owner rule):** **Save & print** beside **Save challan** saves the challan and then prints the saved record with its issued number, Original and Duplicate, exactly as **Print** does from the register. The **Challan saved** notice also offers **Print** and **Copy link** for that saved challan, so neither needs a trip back to the register.
- **Real challan layout and dispatch record (Assumptions):** print challans in the **C5 "Reference classic"** layout (two copies side-by-side on A5 landscape for `Original` and `Duplicate`, plus optional `Triplicate`) with exact line columns **`Sr.` | `Box No.` | `Cones` | `Gross Wt.` | `Tare Wt.` | `Net Wt.` | `Denier` | `Color` | `Lot No.`** and totals stack **`Total Box` | `Total Cones` | `Total Gross Wt.` | `Total Tare Wt.` | `Total Net Wt.`**, terms (`1. Please do not mix different lots.`, `2. Subject to Surat jurisdiction.`), firm `GSTIN` and `PAN No.`, repeated document identity on continuation pages, and the **QR code** of the challan's shared link (`shared_document_links`). Respect the per-party **`print name on document`** flag (`NAME JAYGA / NAME NAHI JAYGA`, default enabled) on printed challans and stickers (both Bill-to `party` and second `Consignee / Delivery At` parties). Use the **`Date- and party-wise sales challan report`** (grouped register layout showing `Date`, `Ch. No.`, `Party Name`, `Box No.`, `Lot No.`, `Gross Wt.`, `Tare Wt.`, `Net Wt.`, `Denier Name`, `Color Name`, `Remarks`, and `Grand Total`) as the primary internal dispatch record rather than a separate "Dispatch list".
- **Numbering:** delivery, supplemental job-worker and return documents use their own series (`DC1`, `JWS1`, `RT1`). Custom documents use a staff-entered series (default `CH1`). Each firm and series uses continuous numbering by default; **Series settings** on `/challans` (`operation_series_settings`) lets `challans.manage` users opt any series into an annual **1 April financial-year reset** (`resetOnFinancialYear`). Continuous saves also advance that year's floor in `operation_sequences`, and opening an annual bucket skips already issued numbers in that financial year across active and soft-deleted challans so numbers never collide. The preview (`GET /api/challans/next-number` with `date`) updates for the selected date and series. Save assigns the final number. The supplemental job-worker series is separate from the Job work series. Each challan keeps its issued number and financial year (`FY YYYY-YY`) through edits, deletion and restoration.
- **Printing:** every printed document is generated from a typed view model in the shared bundle and opens the host print dialog on web, desktop and Android, laid out for its paper (challan A5 landscape, stickers A4 portrait, report A4 landscape). Paper uses black ink only, with no background fills, and the trade's shapes: weights with three decimals, challan dates `dd-mm-yy`, report dates `dd-mm-yyyy`, box numbers without the stored `BOX-` prefix (`1596`), and the financial year from the document date (`FY 2026-27`; 1 April starts a new year).
  - **Challans register:** **Print** creates or reuses the challan's shared link QR code and prints Original and Duplicate side by side on one A5 landscape sheet; **Print 3 copies** adds a Triplicate on its own sheet. **Copy link** and **Turn off link** manage the challan's active shared link. The masthead title follows the type (`Delivery Challan`, `Jobwork Delivery Challan`, `Return Challan`, or the custom heading). The firm block, party address, mobile and GSTIN come from Masters; a second consignee (`consigneePartyId` / `consigneeName` / `consigneeAddress`) takes precedence over Bill-to's delivery location when filled to print `Consignee / Delivery At`. `Through`, `P/P / R.R / M.R. No.`, `L.R. No.` and `Vehicle` always print (leaving blank lines for pen if unset); `Driver`, `E-way bill`, `HSN`, `Broker`, `Buyer's Order No.` and `Invoice No.` print when filled. The firm's own terms replace the two standard lines when set. `Total Box` counts each numbered box once and each row sent by weight by its bags. Rows fill each page by measured height and never split; continuation pages repeat the firm, party and number, the totals stack always covers the whole challan, and the page foot shows that page's boxes and net weight.
  - **Long challan text:** Long addresses, terms and remarks carry over to numbered continuation pages for each printed copy.
  - **Sales report:** **Sales report** on the Challans page prints every delivery challan matching the current search and date filter, oldest first, one block per challan with its box rows and a block total, then `Grand Total`. A long block can continue on the next page. The party line names the party when only one appears, otherwise `All parties`. The report is internal, so it always shows party names.
  - **Carton stickers:** **Stickers** on a Packing entry opens a popup whose **Party on stickers** field defaults to the entry's saved customer (falling back to the last picked party for that company in the session); then one sticker prints per packed box, rejects excluded, six to an A4 sheet in box order. Leaving the party empty, or choosing a party whose name must not go on documents, prints a blank party line.
- **Color recipes:** save directly to the shared Color book. Each recipe holds its quality, shade, lab-dip reference, yarn type, bath settings, mixing steps and named ingredients with roles and doses. The batch calculator scales those doses. A new shade creates a Color book entry. If the shared shade changes while a recipe form is open, saving the recipe keeps the newer shade details. If the form also changes the shade, ask the operator to reopen it before saving. Recipes have no stock effect.
- **Recipe header (Assumptions):** a recipe starts with **Denier / quality**, picked from the quality list (with **+ Add**) and saved by its name in `yarnName`, then the **Shade** (Color book pick, shade name and code), then an optional **Lab-dip reference** (free text such as `115/10`) and yarn type. A recipe saved before the quality list keeps its free-text yarn name as a choice. Picking a Color book shade fills an empty quality from the shade's default quality, else from the quality of its last recipe.
- **Doses in percent on weight (Assumptions):** each dye or chemical dose is stored as grams per kg of yarn (`gramsPerKg`). Entry and display default to **% on weight** with three decimals, so `0.500%` is `5 g/kg`. Typing the dye-house card form `0.000.500` reads as `0.500`. A **% on weight / g per kg** switch over the dye list converts every typed dose by moving the decimal point, so nothing is rounded, and the device remembers the last choice. The Color book form in Masters always shows % on weight. Change history shows doses as % on weight.
- **Changes and recovery:** packing and challans keep before-and-after change history. Editing an issued challan requires a reason. Color book history keeps recipe versions. Deletion goes through the Recycle bin. Packing and delivery changes, deletion and restoration adjust stock in the same transaction as the record. Linked movements can block an action that would duplicate stock, run short or lose its source.
- **Unconfirmed saves:** packing, challan and recipe forms follow [save safety](#page-workflows-and-small-popups). **Check save status** reads the signed-in user's matching save receipt. **Retry original save** resends the original fields with the same reference. A confirmed save refreshes the affected registers. If the server confirms the original save did not go through, the draft becomes editable again.
- **Access:** Manage packing and Manage challans grant writes for their workflows. View stock grants reads. Recipe changes require Manage masters.

```mermaid
flowchart TD
  Source["Measured factory stock"] --> Pack["Pack boxes (optional Grade and Lot No.; tare = (cones × cone) + cover)"]
  Pack --> Good["Packed stock + six-up A4 Carton stickers (with FY and do-not-mix line)"]
  Pack --> Reject["Reject stock"]
  Good --> Dispatch["C5 two-up A5 Delivery challan (broker, Through, P/P, LR, vehicle, e-way, PO, Consignee, QR, FY)"]
  Source --> DispatchKg["Delivery challan issues measured kilograms"]
  Dispatch --> Report["Date- and party-wise sales challan report (dispatch record)"]
  Other["Outbound return, PVC return or custom document"] --> Record["Record details"]
  Quality["Denier / quality, then shade and lab-dip reference"] --> Recipe["Versioned Color book recipe"]
  Doses["Doses typed in % on weight or g per kg"] -->|"Stored as g per kg"| Recipe
  Edit["Edit, delete or restore"] --> Verify["Check stock and related records"]
  Verify --> History["Commit record, stock and history together"]
  Verify -->|Reply missing| Check["Keep the draft locked. Check status or retry the original save"]
```

```mermaid
flowchart LR
  Masters["Firm and party masters"] --> Challan
  Masters --> Stickers
  Packing["Saved packing entry"] -->|"Stickers, choose party"| Stickers["Six-up A4 carton stickers, rejects excluded"]
  Saved["Saved challan"] -->|"Print"| Challan["A5 landscape sheet: Original | Duplicate"]
  Saved -->|"Print 3 copies"| Triplicate["Extra sheet: Triplicate"]
  Challan -->|Long text| Continuation["Numbered continuation pages for the same copies"]
  Continuation --> Dialog
  Register["Challans search and dates"] -->|"Sales report"| Report["A4 sales challan report, delivery challans only"]
  Challan --> Dialog["Host print dialog: web, desktop, Android"]
  Stickers --> Dialog
  Triplicate --> Dialog
  Report --> Dialog
```

### Workspace search

Search is one field over every workspace, with the same words and results on phone and wide layouts. Every result opens the record's own page, and a chip narrows the same words to one workspace.

- **Searched:** orders, raw receipts, job-work sends, worker arrivals, packing entries, challans, color recipes, masters and this device's settings; quick actions are offered before anything is typed.
- **Words matched, in any order and any case:** an order's number (with or without `ORD-` and its spacing), party, party reference, notes, and line denier or shade; a raw receipt's supplier challan, lot, supplier, owner, denier and notes; a send's number (with or without its dashes), worker, lot, owner and remarks; an arrival's worker, challan, notes, returned lots and deniers and its send numbers; a packing entry's lot, customer, financial year, shade, denier, remarks and box number; a challan's number, series (with or without its dashes) and financial year, party, delivery location, second consignee, through transporter, P/P / R.R / M.R. no., L.R. no., broker, buyer's order no., invoice no., custom heading, vehicle, driver, e-way bill, HSN, remarks, and row box number, lot, denier and shade; a color recipe's shade name, shade code, party, quality, yarn type, lab-dip reference, bath settings, steps and dye or chemical names; a master's name and a color's code; a setting's name and section.
- **Each result line:** the record's name, one muted line of key facts including the date, and a badge where it helps (a status, a box count or an ingredient count). A packing entry or challan opens that entry's page, a color recipe opens its shade with the recipe, a master opens its form, and an order or raw receipt opens its detail.
- **Work permissions decide what can appear:** orders need View orders or Manage orders; raw receipts need View stock or Manage receipts; packing needs View stock or Manage packing; challans need View stock or Manage challans; masters and color recipes need View stock or Manage masters; job-work sends and worker arrivals need View stock, Manage job work or Settle or reopen worker responsibility. A workspace without a permitted record is not offered.
- **Range:** results stay inside the active company, newest first, and stop at six per workspace (eight for masters and color recipes). Settings are read on the device without asking the server.

```mermaid
flowchart TD
  Query["Typed words and the chosen chip"] --> Gate{"Work permission"}
  Gate -->|"View or Manage orders"| Orders["Orders"]
  Gate -->|"View stock or Manage receipts"| Receipts["Raw receipts"]
  Gate -->|"View stock, Manage job work or Settle"| Work["Job-work sends and worker arrivals"]
  Gate -->|"View stock or Manage packing"| Packing["Packing entries"]
  Gate -->|"View stock or Manage challans"| Challans["Challans"]
  Gate -->|"View stock or Manage masters"| Masters["Masters and color recipes"]
  Orders --> Page["Opens on its own page"]
  Receipts --> Page
  Work --> Page
  Packing --> Page
  Challans --> Page
  Masters --> Page
```

### Staff accounts and work permissions

- **Owner-managed:** no public signup or profile-completion flow. The owner creates staff, manages accounts, roles, and security, disables access, and resets sign-in. Explicitly allowed Telegram administrators share staff administration under [Telegram](#telegram); ordinary work roles cannot. Staff never receive database credentials.
- **Fields:** name, mobile number, and username (email optional). Mobile, username, and supplied email are each unique to one account. Normalize identifiers before checks and lookup; prevent cross-field ambiguity.
- **Role selection:** one reusable work role per staff member; pick an existing role, create and configure one, or select **All work permissions**.
- **Authority boundary:** **All work permissions** grants business work only; account and security administration stays owner-only. The old Admin and Packer model is unreviewed and does not define rebuild roles.
- **Current work-permission catalog:** `View stock`, `Manage receipts`, `View orders`, `Manage orders` (**Add and edit orders**), `Manage job work`, `Settle or reopen worker responsibility`, `Manage masters`, `Manage packing`, `Manage challans`, `Restore history`, `Manage PVC tubes`. Managing a workflow includes viewing it. Assigned roles can read reference choices needed by their forms; an empty or missing role grants no business access. Restoring a record also requires manage permission for its owning workflow. **All work permissions** selects every current work permission and never account and security administration.
- **Live enforcement:** role assignments and edits apply immediately on the server without signing staff out. Writes recheck current account, session, role version, and required actions inside their transaction. Clients refresh changed access and clear affected caches; stale UI cannot authorize writes. Viewers see details read-only; inline reference creation requires **Manage masters**.
- **Open:** final role names and screen and action permissions with remaining workflows, changed or reassigned identifiers, and initial owner enrollment.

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
  Owner --> Security["Work roles never grant account and security administration; separate Telegram delegation applies"]
  Staff -.-> Detail["Open: exact work permissions, with each screen"]
  Staff --> Work["Stock view; receipts; order view and manage; job work; settle and reopen responsibility; masters; packing; challans; PVC tubes; history restore"]
  Work --> Guard["Server rechecks live role and action; missing role grants no business access"]
  Owner --> Edit["Role edits update work access without signing staff out"]
  Work --> UI["View-only details; mutations and reference creation follow assigned actions"]
```

### Authentication - staff OTPs

- **Automatic flow:** staff submit username, mobile, or email. For an eligible active owner-created account, the app generates the code automatically, with no separate Generate click or device approval.
- **Delivery and fallback:** the same code appears in owner-only central management and the Telegram group; the owner relays it to staff. If Telegram fails, the central code stays valid until its original expiry and sign-in is unaffected. Staff responses never reveal whether an account exists or whether Telegram delivered. Email, SMS, and other alternatives are **Deferred**.
- **Single-use auth:** requesting a code grants no access; sign-in consumes the valid code atomically once. Diagnostic logs exclude OTPs and credentials.
- **Staff simplicity:** no staff passwords, passkeys, authenticator apps, biometrics or Windows Hello, permanent device allowlists, or per-device approval.
- **Separate requests:** each device request gets its own code labelled with staff and device. Repeating that request reuses its valid code without extending expiry or resetting guesses; a new request on another device does not cancel earlier ones. Signed request proof binds to the requesting installation without introducing device approval.
- **Protected code view:** only the owner can view active codes in the app (allowed Telegram admins follow [Telegram](#telegram)). Codes are encrypted at rest with a purpose-separated key derived from the private encryption binding, excluded from diagnostic logs and durable client caches, and removed on use, exhaustion, reset, disable, or expiry. Non-empty code views record a non-secret `staff.codes.reveal` event in management history. The app auto-loads 50-record pages and refreshes every 15 seconds while open.

| Decision or limit                  | Agreed behavior                                                                                              |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| OTP validity                       | 5 minutes from generation                                                                                    |
| Repeating the same pending request | Reuse existing valid code; no expiry extension or guess reset                                                |
| Successful use                     | Single-use; consumed atomically                                                                              |
| Expired or invalidated code        | Cannot sign in                                                                                               |
| Generate click or device approval  | None                                                                                                         |
| Delivery now and later             | Owner central view + Telegram; email and SMS **Deferred**                                                    |
| Separate requests and devices      | Independent codes labelled by staff and device                                                               |
| Telegram unavailable               | Use identical central code with original expiry                                                              |
| Code and guess safeguards          | 8 random digits; 5 guesses per request                                                                       |
| Request budgets (implementation)   | 5 new requests per account per 15 minutes; 30 starts and 60 claims per IP per 15 minutes (review pre-launch) |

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

**Current code**: verified source facts, not deployment proof or approval of unfinished behavior. Remaining integration and checks live in [backlog.md](backlog.md).

| Area           | Source state                                                                                                                                                                           |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Staff identity | Owner-created username, mobile, and optional email, normalized uniqueness and lookup: [staff management](src/server/auth/staff.ts), [identifier parsing](src/server/lib/identifier.ts) |
| Staff OTP      | Independent automatic request and claim path, encrypted active-code view and reset: [staff login](src/server/auth/staff-login.ts), [routes](src/server/routes/auth-staff-login.ts)     |
| Staff screen   | Identifier then code; owner code view in Security: [sign-in form](src/main/ui/components/staff-sign-in.tsx), [owner code view](src/main/ui/components/staff-login-codes.tsx)           |
| Staff sessions | Non-expiring server credentials with live account, role, and revocation checks: [sessions](src/server/auth/session.ts)                                                                 |
| Roles          | Reusable work roles, assignment, and live transactional checks replace Admin and Packer across shared navigation and forms; verification in progress                                   |
| Owner          | Existing authenticator + Telegram or device proof stays inventory; preferred password + authenticator direction and recovery remain **Open**                                           |
| Telegram       | Group commands and buttons call shared staff, role, and access services with transactional confirmations and actor audit; live provider, database, and shell verification pending      |
| Retired paths  | Public staff signup and staff SMS endpoints and senders removed; owner-only QR proof stays separate from staff OTP sign-in                                                             |

### Staying signed in and staff access

- **One simple rule:** signed in to a staff account or signed out. Any supported phone or PC works, with no shared or personal modes, Windows-profile requirements, or device-use selector.
- **Persistent sign-in:** keep staff signed in across inactivity, app restarts, and device restarts while stored credentials remain valid and authorized. No idle, daily, weekly, or scheduled sign-out or OTP prompts. Credential rotation must be transparent and keep server-side permission and revocation checks.
- **Server-ended session:** a definite 401 on a live session, or on the cached profile read at start, signs the person out and the sign-in page shows the ended-session status notice ([design.md](design.md#sign-in-and-downloads)). A first visit with no stored profile that gets a 401, a sign-out by the person, and a fresh successful sign-in all show no notice.
- **New sign-in:** notify the owner after successful sign-in on a new device; never require device approval.
- **Reset access:** signs the staff member out everywhere and invalidates all pending OTPs while keeping the account active for fresh normal OTP sign-in. Old codes and sessions must not revive. **Open:** exact owner verification for reset.
- **Leaving staff:** disable the account to block access while retaining the person's name on past records and history; never delete or anonymize past work.
- **Separate lifetimes:** the 5-minute OTP limit applies to completing sign-in, not to the signed-in session.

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

- **Preferred primary direction:** owner password plus authenticator-app code, **Open** on verifying that secure password hashing fits the free runtime budget. Never silently weaken hashing or extend passwords or authenticators to staff.
- **Other conveniences:** **Open**.
- **Recovery direction:** spare enrolled method plus securely held offline recovery codes. **Open:** exact enrollment, proofs, revocation, and relationship to Telegram backup. Avoid circular owner login depending on a code visible only after owner login.
- **No extra backup chain:** Telegram is the only backup delivery and control channel; add no other backup service.

```mermaid
flowchart TB
  Owner["Owner"] -.-> Primary["Preferred: password + authenticator code"]
  Primary -.-> Budget["Open: secure hashing within free runtime budget"]
  Owner -.-> Recovery["Recovery direction: spare method + offline codes"]
  Recovery -.-> Proof["Open: enrollment, proofs, revocation and Telegram relationship"]
  Owner --> Authority["Only owner controls accounts, permissions and security"]
```

### Telegram

- **Readers:** private group with the owner and bot initially; a trusted code reader may be added later. Reading messages grants no command authority.
- **Allowed administrators:** explicit numeric Telegram user ID allowlist controlled by the primary owner (never match by changeable username). Allowed admins share staff-account, work-role, code, and log administration through the bot. Ordinary staff roles and group membership grant no bot admin authority.
- **Confirmation and atomic commits:** sensitive Telegram actions require a confirmation button from the same allowed actor in the configured chat (no fresh TOTP required). Each confirmation binds to the exact proposed action, lasts 5 minutes, and is single-use. Consumption, domain change, and audit log commit in one transaction, so duplicate confirmations never repeat a change, and cancellation, expiry, or removed admin access grants no authority. Failure to deliver or edit the completion message never rolls back or replays a committed change; check the app or management history before retrying.
- **Owner recovery boundary:** only the primary owner's configured Telegram ID can start owner enrollment, replace the owner authenticator, or recover owner login, and only in their private chat. Never expose owner credentials, passwords, authenticator secrets or codes, passkey secrets, or offline recovery material to the group or delegated admins.
- **Staff codes:** staff OTPs copy to the private group with identical expiry and single-use rules as central management.
- **Scope and stock boundary:** full staff, role, access, OTP, and diagnostics administration via slash commands and interactive buttons, calling the same authorized server operations as the app. Stock creation, editing, and cancellation stay in the app; no Telegram stock writes. Telegram is not assumed immune to compromise and cannot restore offline Cloudflare or TiDB services.
- **Management audit:** record action, target, time, and actual app or Telegram actor in the same transaction as every staff, role, reset, device-revocation, bot-allowlist, owner OTP or enrollment issue, or non-empty staff code reveal action. Never fabricate an owner session or authenticator proof for bot actions. Audit and diagnostic logs exclude OTPs, passwords, secrets, and confirmation payloads; alerts never block stock operations.
- **Temporary confirmations:** store transient proposal bodies separately from retained audit records. Cleanup deletes at most 100 expired bodies per run after expiry + 15 minutes; delayed webhooks cannot revive expired confirmations. Creating a proposal or removing an admin locks admin authority, and removing an admin cancels their pending confirmations so re-adding them never revives old approvals.
- **Webhook and resource limits:** check a cryptographically random 32–256-character secret (`[A-Za-z0-9_-]`) before parsing JSON. Require the configured group and safe numeric actor IDs. Messages and callback originals must be at most 5 minutes old (expired buttons ask for `/help`; this never signs staff out). Bounds: command arguments at most 4,096 characters and at most 12 `|` fields; confirmation payload at most 8 KiB; callback data at most 64 UTF-8 bytes; best-effort per-actor shield of 60 requests per minute (not a cross-isolate quota or auth boundary); bot pages show 10 records with **More** (owner app auto-loads 50); provider requests time out after 5 seconds without blind retries.

```mermaid
flowchart TB
  OTP["Staff delivery OTP"] --> Group["Private group: owner + bot initially"]
  Alerts["Operational alerts and sanitized diagnostics"] --> Group
  Group --> Reader["Owner relays same valid code; trusted reader possible later"]
  Owner["Primary owner + explicitly allowed Telegram administrator IDs"] --> Commands["Slash commands + interactive controls"]
  Commands --> Admin["Create and manage staff, roles, reset or revoke access and diagnostics"]
  Admin --> Core["Same authorized server operations as the app"]
  Group -.-> Guard["Group reader is not automatically a commander"]
  Commands --> Confirm["Sensitive changes: same actor and chat; exact action; five-minute, single-use confirmation"]
  Primary["Primary owner's Telegram ID only"] --> Recovery["Owner enrollment, authenticator replacement, and owner recovery"]
  Recovery --> Private["Owner credentials stay in primary owner's private chat"]
  Confirm --> Core
  Confirm --> Commit["Recheck current administrator access; consume and change atomically"]
  Commit --> Audit["Commit action, target, and time with actual app or Telegram actor; no credentials"]
  Confirm --> Expiry["Remove at most 100 expired proposal bodies per maintenance run, after 15 extra minutes; audit stays"]
  App["App work screens"] --> Stock["Stock create, edit, and cancel stays here"]
```

#### Bot commands and controls

Send any slash command alone for its field guide. `USER` accepts username, mobile, email, or account ID; roles accept name or ID. Separate fields with `|` (escape literal pipe as `\|`). Normalization matches the app; `-` omits or removes optional email.

| Job                                                   | Command format                                                                                                    |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Menu, availability, and identity                      | `/help`, `/start`, `/status`, `/whoami`                                                                           |
| Find staff                                            | `/staff` or `/staff USER`                                                                                         |
| Create staff                                          | `/add_staff Name \| username \| mobile \| email or - \| role`                                                     |
| Edit staff                                            | `/edit_staff USER \| name=Name \| username=Username \| mobile=Mobile \| email=- \| role=Role` (changes only)      |
| Assign a role                                         | `/assign_role USER \| Role`                                                                                       |
| Disable, reactivate, or reset                         | `/disable_staff USER`, `/enable_staff USER`, `/reset_staff USER` (reset keeps account status)                     |
| Devices                                               | `/devices USER`, `/revoke_device USER \| Device ID` (interactive selection also available)                        |
| Reusable roles                                        | `/roles`, `/add_role Name \| all`, `/edit_role Role \| name=New name \| permissions=view,receipts` (changes only) |
| Staff codes                                           | `/codes`, `/code USER` (request and device and original expiry; never owner credentials)                          |
| Diagnostics and audit                                 | `/logs` (sanitized failures); `/events` (successful management changes)                                           |
| Bot administrators (primary owner only)               | `/admins`, `/allow NUMERIC_ID`, `/remove_admin NUMERIC_ID` (replying `/allow` to a group message picks their ID)  |
| Owner setup and recovery (private primary-owner chat) | `/setup MOBILE`, `/recover`, `/status` (**Current code** inventory; does not settle open owner primary login)     |

Role permission aliases: `view` (stock viewing), `orders_view` (order viewing), `orders` (order management), `receipts` (receipt management), `jobwork` (job-work management), `settle` (settling or reopening worker responsibility), `masters` (masters management), `packing` (packing management), `challans` (challan management), `restore` (history restore), `pvc` (PVC-tube management). `all` selects every work permission; `none` grants none; neither grants account and security administration. Role edits affect every assigned staff member. Inline buttons cover navigation, selection, activation, reset, revocation, permission edits, confirm or cancel, refresh, and paging; text commands handle field entry with no extra bot framework.

```mermaid
flowchart TB
  Incoming["Webhook"] --> Secret["Check random 32–256-character secret before reading JSON"]
  Secret --> Gate["Configured chat + authorized numeric actor + message within 5 minutes"]
  Gate --> Read["Read: staff, roles, codes, devices, diagnostics or history"]
  Gate --> Proposal["Change: validate fields; lock authority and store exact proposal"]
  Proposal --> Button["Same actor confirms within 5 minutes"]
  Button --> Atomic["Recheck authority; consume, change and audit in one transaction"]
  Atomic --> Reply["Report result; delivery failure cannot repeat the saved change"]
  Read --> Paging["Bounded pages + More and Refresh; expired buttons require /help"]
```

### Shared documents

Owner decisions: challans (job-work sends and operation challans) are shared for now (other documents may follow later), live challan data, links work until revoked, and link holders see exactly what the printed challan shows.

#### What is shared

- **Documents:** job-work send challans (`job_sends`) and saved operation challans (`operation_records` with `kind = "challan"`, covering Delivery, Job-work send, Return and Custom series). Excel and other documents stay **Open** in [backlog.md](backlog.md#open-decisions).
- **Content:** exactly the printed challan, built by the same shared layout (`jobChallanHtml` for job-work sends, `deliveryChallanHtml` two-up A5 landscape for operation challans). When an operation challan's Bill-to or Consignee party has `printNameOnDocument` turned off, the app Worker removes that hidden party name (and hidden Bill-to contact lines) before answering. Nothing beyond the paper copy is exposed: no prices, internal edit reasons, internal database IDs, stock lineage or job-work progress.
- **Live data:** the link always shows the challan as it is now. Amendments appear on the next open. A cancelled or deleted challan shows "This challan is no longer available" and nothing else.
- **Layout choice:** for job-work sends, the link holder can switch between the summary and per-batch row layouts (`Summary | Per batch`) and A5 or A4 paper size; for operation challans, the viewer shows the fixed two-up A5 landscape paper alongside the phone Details view and Zoom controls.

#### Links and QR codes

- **One active link per challan.** It is made the first time staff print the challan or press **Copy link**, and is reused after that.
- **Printed QR:** every printed job-work send challan and operation challan carries a QR code of its link. If the link cannot be made (for example, the connection drops), the challan still prints without a QR code and a toast explains why.
- **Lifetime:** a link works until it is turned off. There is no expiry date, so old paper copies keep working.
- **Turn off and replace:** staff with `job_work.manage` (for job-work sends) or `challans.manage` (for operation challans) can turn a link off. The old link and its printed QR stop working at once; the next print or **Copy link** makes a new link.
- **Forwarding:** anyone holding the link can open it. No customer sign-in.
- **Link format:** `https://docs.katariasyntex.workers.dev/#` followed by a random code of at least 128 bits. The code sits after `#`, so browsers never send it to the server address, logs or other sites.

#### Boundary and safety

- **Separate site:** a separate document Worker (`docs.katariasyntex.workers.dev`) serves the viewer page. It holds no database password or business-app secret.
- **One narrow door:** the document Worker asks the app Worker for one challan by link code through a Cloudflare service binding that is not reachable from the internet. The app Worker answers only with the printed challan fields, or "not available".
- **Same answer for every failure:** an unknown, turned-off, cancelled or deleted link gives the same "not available" answer, so link codes cannot be tested for existence.
- **Discovery:** every response is marked `noindex`, sends no referrer and is never cached. The site has no sitemap or list of documents. `noindex` is guidance for search engines, not access control.

```mermaid
flowchart TB
  Staff["Staff print challan or press Copy link"] --> Link["App makes or reuses the one active link"]
  Link --> QR["QR code printed on the challan"]
  Link --> Copy["Link copied to share"]
  QR --> Holder["Link holder opens docs site"]
  Copy --> Holder
  Holder --> Docs["Document Worker: viewer page, no secrets"]
  Docs -->|"Private service binding"| App["App Worker checks link code"]
  App --> Live["Live printed-challan fields"]
  App --> Gone["Not available: unknown, turned off, cancelled or deleted"]
  Live --> View["View, switch layout, print or save as PDF"]
```

```mermaid
flowchart LR
  Active["Link active"] -->|"Staff turn it off"| Off["Old link and printed QR stop working"]
  Off -->|"Next print or Copy link"| New["New link and new QR"]
  New --> Active
```

### Desktop: WhatsApp sharing

- **Scope:** Desktop wide layouts only (Electron on Windows, macOS and Linux), by the owner's decision. Web, Android, and desktop windows narrowed to phone layout (where work tabs do not exist) show no **Share on WhatsApp** action and never show a WhatsApp tab. Pages ask the platform adapter for the capability and never detect the shell.
- **Dedicated work tab:** **Share on WhatsApp** beside **Print challan** on a job-work send turns that challan into an A5 PDF and opens or selects a single dedicated **WhatsApp** tab in the main Electron window's work-tab strip, keeping the originating work tab intact. Later shares reuse that same WhatsApp tab without creating duplicates. An explicit share opens the WhatsApp tab even when the `+` picker is disabled at its width limit; WhatsApp never appears in the `+` picker. The tab supports regular switching, closing, and reordering in the strip; switching to another tab (or opening Settings, Search, or an app menu or dialog) leaves the WhatsApp sessions and queued files waiting until staff return. Its in-tab toolbar below the tab strip holds the saved-account switcher pill (with an active-account status indicator), a waiting-challan indicator when files wait on another account, and **Reload** (presentation in [design.md](design.md#whatsapp-tab)). While WhatsApp has focus, `Ctrl/Cmd K` (search) and `Ctrl/Cmd ,` (Settings) forward to the business app while WhatsApp keeps `Ctrl/Cmd B` for bold text.
- **Waiting, cancelled, and superseded shares:** if a confirmation dialog or a pending or uncertain save is open when PDF preparation finishes, the WhatsApp tab is added in the background without stealing focus or leaving the current page, and the notice tells staff to switch to the WhatsApp tab when ready. If a newer share starts before an earlier one finishes, or if the workspace resets during preparation (sign-out, account, firm, permission, or form-factor change), the earlier share is cancelled cleanly: its temporary files are discarded, tabs in the newer workspace stay untouched, and its loading notice dismisses quietly with no stale error. If preparation fails in the active workspace, staff stay on the originating tab with an error notice.
- **Manual sending:** inside the WhatsApp tab, staff pick a chat as they normally would in WhatsApp Web, then press the floating **Attach PDF** control. WhatsApp opens its own preview; staff add a caption and press Send themselves. The app never presses Send, never picks a chat, and never messages anyone; each attach starts from a staff click.
- **How attaching works:** the app repeats the staff steps inside WhatsApp (**Attach**, then **Document**) and hands the PDF to the file picker WhatsApp opens, so no system file dialog appears. It hands files only to a picker that accepts PDFs, and stops if the open chat changes or the WhatsApp view moves during the handoff. If that path fails, dropping the file onto the chat is the backup. Everything the app knows about WhatsApp's page lives in `electron/whatsapp/whatsapp-dom.ts`, matched by icon names first so it works in any WhatsApp language.
- **Official client only:** the tab shows the official WhatsApp Web site, unmodified, with no preload script injected into it. The desktop shell does run constant read-only page probes in an isolated world while the active WhatsApp guest is visible, and staff-triggered file-attach helpers only after a staff member presses **Attach PDF** (both in `electron/whatsapp/window.ts`). None of this sends a message automatically: staff pick the chat and press Send themselves, as **Manual sending** states above. Unofficial WhatsApp libraries, the paid WhatsApp Business API, and `wa.me` links are rejected.
- **Steady WhatsApp area:** WhatsApp's size and position follow only the window, the sidebar and the tab layout. App notifications appear in the WhatsApp tab's toolbar row (presentation in [design.md](design.md#whatsapp-tab)) and never move or resize WhatsApp. Menus, dialogs, the Calculator panel and an opened list of notifications hide WhatsApp until they close, without resizing it.
- **Saved accounts on this PC:** up to **8** WhatsApp accounts can stay saved on this PC in `whatsapp-accounts.json` inside Electron's `userData` folder, completely separate from the business app's sign-in, cookies, and storage. Nothing about the WhatsApp sessions or account labels reaches the business server.
  - **Partitions and live views:** Account 1 (primary ID `default`) permanently maps to `persist:whatsapp` so an existing sign-in stays untouched. Added accounts use isolated `persist:whatsapp-<uuid>` partitions. Visited account views stay alive while the WhatsApp tab is open, so an unsent preview survives switching accounts back and forth.
  - **Loaded ahead of sharing:** about 3 seconds after the business app finishes loading, the desktop app begins loading the active account's WhatsApp in the background. Electron can slow animations and timers while views are hidden. Closing the WhatsApp tab or resetting the workspace keeps the active account's WhatsApp loaded and hidden for the next share. Other visited accounts close. Quitting the app or closing its window closes the remaining view.
  - **Account actions:** account names are plain PC-local labels of **1 to 40 characters** (**Account 1**, **Account 2**, and so on by default). From the account menu, staff can pick a saved account, choose **Add WhatsApp account** (disabled at the 8-account limit), **Rename** the active account, **Forget sign-in** for Account 1 (asks for confirmation, clears `persist:whatsapp` storage, auth cache, and code caches, and shows a fresh QR code while keeping Account 1 in the list), or **Remove account** for an added account (asks for confirmation, clears its partition storage and caches, removes it from the list, and switches back to Account 1 if it was active). Both forget and remove remind staff that the phone may still list this PC under Linked devices until unlinked there.
  - **Waiting files per account:** prepared challan PDFs stay bound to the account that was active when sharing started. Switching to another saved account hides the attach card and shows a waiting indicator in the toolbar (with a **Switch** button) plus a **Waiting** badge on that account in the menu; returning to the bound account restores the attach card once signed in. Forgetting or removing the account that owns waiting files (or an in-progress share for it) cancels and discards those files.
  - **Busy guard:** switching, adding, reloading, forgetting, or removing an account waits while an attach or sign-out clear is running.
- **Files:** PDF only for now. One share holds at most 10 files of at most 20 MB each. The app makes the files itself from its own challan layout; the business screens never hand over file paths.
- **Cleanup:** files sit in a private temporary folder for each share, with readable names such as `Challan JW1-12.pdf`. Switching away to another work tab or another saved WhatsApp account keeps waiting files intact (bound to their original account). Files are deleted 10 minutes after attaching (WhatsApp may still be reading them while it uploads), when staff dismiss the files, when a new share replaces them, when the bound account is forgotten or removed, when the WhatsApp tab closes, when the workspace resets (reload, sign-out, account, firm, permission, or form-factor change), when the app quits, and at the next app start.
- **When attaching fails:** with no chat open, the control says **Open a chat first**. If WhatsApp already shows a preview, the control asks staff to send or close it first. If WhatsApp does not accept the file, the control says so and offers **Show file** so staff can drag it in by hand.
- **Links and downloads in WhatsApp:** only WhatsApp's own pages open inside the tab; other links open in the default browser. Downloads offer the normal save dialog in the Downloads folder.
- **WhatsApp logo on the tab:** the **WhatsApp** tab shows WhatsApp's own current logo, taken from WhatsApp itself so it stays right when WhatsApp changes it (presentation in [design.md](design.md#whatsapp-tab)).
  - **Source:** the icon WhatsApp Web declares when a page first loads. Later icon changes on the same page are ignored, because WhatsApp redraws its icon with an unread count; icon addresses that name a badge, unread or notification variant are skipped too. Every new WhatsApp page load checks again, so a changed logo replaces the old one.
  - **Fetching:** the desktop app downloads the icon through that account's WhatsApp session, only over `https` from WhatsApp and Meta hosts (`isWhatsAppIconUrl` in `electron/whatsapp/policy.ts`), following at most 3 redirects between those hosts. It tries up to 4 icon addresses and keeps the sharpest: SVG first, then the widest image.
  - **Checks:** at most 256 KB; the declared type must be SVG, PNG, ICO or WebP, and the file's own bytes must match one of those. An SVG containing scripts, event handlers, embedded pages or entity declarations is refused. The business app shows the logo only as an image source, never as page markup, so nothing in the file can run, and WhatsApp's page still has no preload script injected into it.
  - **Saved copy:** the last good logo is saved in `whatsapp-logo.json` inside Electron's `userData` folder, re-checked when read, and shown at once on the next start before WhatsApp loads.
  - **Fallback:** until a logo is available, or if it fails to show, the tab uses the generic chat icon. Web and Android never show a WhatsApp tab.

```mermaid
flowchart LR
  Start["Desktop app starts"] --> Saved{"Saved whatsapp-logo.json valid?"}
  Saved -->|Yes| ShowSaved["Tab shows the saved logo"]
  Saved -->|No| Generic["Tab shows the generic chat icon"]
  Load["WhatsApp page loads (hidden or on screen)"] --> First["First icon list of this page load (later unread-badge changes ignored)"]
  First --> Fetch["Fetch best candidate over https from WhatsApp or Meta hosts, through the account's session"]
  Fetch --> Check{"Within 256 KB, image type matches, SVG has no scripts?"}
  Check -->|No| Keep["Keep the current logo"]
  Check -->|Yes, and different| Update["Tab shows the new logo; save it to whatsapp-logo.json"]
```

```mermaid
flowchart TB
  Challan["Job-work send: Share on WhatsApp (Desktop wide layout only)"] --> Make["App makes the challan PDF bound to the active WhatsApp account"]
  Make --> Outcome{"When PDF preparation finishes"}
  Outcome -->|Superseded, workspace reset or bound account cleared| Cancel["Discard files, dismiss loading notice quietly and leave tabs unchanged"]
  Outcome -->|Dialog or pending save open| Wait["Add WhatsApp tab in background without stealing focus; notify staff to switch when ready"]
  Outcome -->|Workspace ready| Tab["Open or select the single WhatsApp work tab (keeps originating tab; bypasses + width limit)"]
  Wait -->|Staff switch when ready| Tab
  Tab --> Away["Switch to another work tab: WhatsApp sessions and queued files wait"]
  Away --> Tab
  Tab --> Account{"On the account the files were prepared for?"}
  Account -->|No| Banner["Toolbar shows waiting indicator + Switch; menu shows Waiting badge"]
  Banner -->|Switch| Account
  Account -->|Yes| Signed{"Signed in on this account?"}
  Signed -->|No| QR["WhatsApp's own QR code; files wait"]
  QR --> Signed
  Signed -->|Yes| Float["Floating control: file names, Attach PDF, dismiss"]
  Float --> Pick["Staff open a chat in WhatsApp"]
  Pick --> Attach["Staff press Attach PDF"]
  Attach --> Chat{"Chat open?"}
  Chat -->|No| OpenFirst["Open a chat first"]
  OpenFirst --> Pick
  Chat -->|Yes| Preview["WhatsApp's preview: staff add a caption and press Send"]
  Attach -->|WhatsApp refuses the file| Manual["Show file so staff can drag it in"]
  Preview --> Clean["Files deleted after attaching, dismissing, replacing, account clear, tab close, workspace reset or app restart"]
  Float -->|Dismiss| Clean
  Tab -->|Close tab or reset workspace| Clean
  Tab -->|Close tab or reset workspace| Keep["Keep active WhatsApp loaded and hidden with slower background work"]
  Start["Business app loads (Desktop)"] -->|About 3 seconds later| Keep
  Keep -->|Next share| Tab
```

```mermaid
flowchart TB
  Menu["WhatsApp account menu (up to 8 accounts in whatsapp-accounts.json)"] --> Select["Select saved account: switch partition; visited views stay alive"]
  Menu --> Add["Add WhatsApp account: new persist:whatsapp-uuid partition + QR code"]
  Menu --> Rename["Rename active account: 1 to 40 characters locally"]
  Menu --> Clear{"Account 1 or added account?"}
  Clear -->|"Account 1 (persist:whatsapp)"| Forget["Forget sign-in: confirm, discard its waiting files, clear storage and caches, show fresh QR code"]
  Clear -->|"Added account"| Remove["Remove account: confirm, discard its waiting files, clear partition and caches, remove from list"]
  Forget -.-> Phone["Remove this PC from the phone's Linked devices if needed"]
  Remove -.-> Phone
  Busy["Attach or clear running: account switch, add, reload and removal wait"] -.-> Menu
```

### Deferred email and SMS

- **Deferred:** email, SMS, and other delivery options remain deferred; staff OTPs currently use owner central management and Telegram. Do not provision or wire providers yet.
- **Selected candidates:** Brevo and Mailjet (managed API email) and Pingram (optional SMS). All other researched email, SMS, and WhatsApp candidates are rejected; sign-in codes are never delivered through WhatsApp. Sharing documents from the desktop app is a separate feature: [Desktop: WhatsApp sharing](#desktop-whatsapp-sharing).
- **No domain ($0):** Gmail or Outlook mailbox OAuth and SMTP sending is rejected. Verified Gmail From identity is distinct from Gmail delivery, but no-domain sender eligibility and priority and failover remain **Open** (neither Brevo nor Mailjet is verified to offer a permanent provider-owned visible sender address). Keep owner-relayed codes available as fallback.
- **Provider eligibility:** established (more than 2 years old) with recurring free allowances and no card, billing setup, trials, paid fallback, or overages (free terms are never permanent guarantees; evidence lives in [backlog.md](backlog.md)).
- **Future routing:** resolve the active owner-created account from the typed identifier, prefer its stored email, otherwise send SMS to its stored mobile within actual free credit, with no per-send owner approval or client-chosen recipient. **Open:** fallback when email is rejected, delayed, or uncertain.
- **SMS limits:** actual provider free credit governs sending (owner's 10–15 monthly India SMS estimate is a planning input, not a verified quota). Verify India delivery, remaining credit, and free-only enforcement at setup; enforce duplicate suppression, abuse controls, and cooldowns with zero billable fallback.
- **Adapter boundary:** one minimal HTTP adapter per provider plus one wiring point; no provider SDK tree or notification framework. Credentials, timeouts, and response normalization stay in adapters; OTP generation, verification, expiry, single use, permissions, routing, and budgets stay app-owned.

```mermaid
flowchart TB
  Current["Now: central owner area + Telegram"]
  Future["Deferred: managed delivery for active owner-created accounts"] -.-> Email["Stored email first: Brevo or Mailjet; eligibility open"]
  Future -.-> SMS["Otherwise stored mobile: Pingram; actual free credit only"]
  Email -.-> Failure["Open: fallback on email failure, delay, or uncertain response"]
  Future -.-> Boundary["One adapter per service + one wiring point; shared OTP core"]
  Future -.-> Cost["No card, billing, paid fallback or overages"]
  Current -.-> Future
```

### Dye suggestions for recipes

- The app Worker checks the [Colourtex catalog](https://colourtex.co.in/products/) once every 24 hours. It reads the name and published swatch color for products in the listed categories, including their ranges.
- A run reads at most 12 categories and 1,100 product cards. If the source exceeds either limit, the Worker treats the check as incomplete.
- The shared catalog adds new name and shade pairs and records when existing pairs were last seen. It keeps entries that disappear from Colourtex. An incomplete, empty, or failed check leaves the saved list available and records a diagnostic without source content or credentials.
- Recipe item fields show suggestions from the saved catalog and the supplier price list below, at most 40 at a time. Selecting one fills the name. Staff can also type their own names, including salt, soda, and auxiliaries. Typing a name does not add it to the catalog.
- **Supplier price list (Assumption):** the app carries the code and name of the 186 dyes on the Colourtex disperse-dye price list of August 2022, without prices. A catalog name that equals a price-list name gains its code, strength and form. Each suggestion shows the name with the product code, strength (`200%`, `150%`, `H/C`, `H/CONC`, `CONC`) and a liquid or grains form; a dye is powder unless its name says otherwise. A catalog-only suggestion shows its shade value and swatch.
- **Shop short names and spellings (Assumption):** typed words match by a comparable form of the name: case, dots, spaces, hyphens and leading zeros are ignored; `CORALENE`, `COLOCET`, `LUNAR`, `BRILL.`, `BRILLIANT`, strength and form words are dropped; `+` reads as `PLUS`; and the single words `Y`, `N`, `T`, `TURQ`, `VOILET`, `GODEN`, `GOLD`, `GRAY` and `KHAKI` read as `YELLOW`, `NAVY`, `TURQUOISE`, `TURQUOISE`, `VIOLET`, `GOLDEN`, `GOLDEN`, `GREY` and `KHAKHI`. So `YELLOW 7 GD`, `Y.7GE`, `N BLUE 3G`, `VOILET 3R`, `RED F3BS` and `BLACK R+` find their supplier dyes, and the product code (`T032940117`, or its start) finds its dye. The shop name `YELLOW 2RFL` also finds `CORALENE YELLOW BROWN 2RFL`. Exact matches come first, then names or codes that start with the typed words. `RED 2B` offers both `CORALENE RED 2BN 150%` and `CORALENE DARK RED 2B`.
- The saved catalog keeps the comparable form of each name in `dye_catalog.match_key`; each daily check refreshes it, and rows saved before that column existed still match by name until then.
- The source reader lives in one server module. The scheduled Worker calls it independently of other maintenance. The saved catalog, suggestion API, and recipe fields continue to work if the source reader is removed.

```mermaid
flowchart LR
  Daily["Daily Colourtex check"] --> Result{"Complete list?"}
  Result -->|Yes| Catalog["Add new pairs and mark seen pairs"]
  Result -->|No| Diagnostic["Record failure and keep saved list"]
  Catalog --> Aliases["Join the supplier price list: code, strength and form"]
  ShopName["Shop short name, misspelling or code"] --> Aliases
  Aliases --> Suggestions["Show matching shop and supplier names and shades"]
  Suggestions --> Recipe["Fill recipe item name"]
  Typed["Type a dye or chemical name"] --> Recipe
```

### Discussion coverage

- **Confirmed so far:** topics and maps above, including numerical OTP limits and the bounded current-code inventory.
- **Open:** screen inventory, receipts, stock identities and units, job-work exceptions, in-house operations, packing, dispatch, and returns, masters, reports, and printing, concurrency and uncertain saves, free-tier capacity, operations, and launch acceptance ([backlog](backlog.md#rebuild-requirements-discussion-active)).
- **Deferred:** email and SMS delivery, shared-document details, monetary features (unless later requested), and parked processing exceptions. Business progress never finalizes unresolved owner-security decisions.

## Unreviewed implementation inventory

These sections keep the earlier specification and implementation inventory for review. Confirmed requirements above always win on any conflict.

**Ownership**

- Part 1: unreviewed business inventory awaiting owner reconfirmation.
- Part 2: technical behavior and implementation inventory (verify claims against code; gaps live in [backlog.md](backlog.md)). Section numbers 1–14 belong to Part 2.
- UI values: [design.md](design.md). Operations, CI, secrets, and backups: [DEPLOY.md](../../DEPLOY.md). Planned work and open decisions: [backlog.md](backlog.md).

### Part 1 - Business

#### Overview

- Hosting, shells, scope, and flexible processing are governed by [App structure and hosting](#app-structure-and-hosting), [Business scope and firms](#business-scope-and-firms), and [Flexible stock and processing](#flexible-stock-and-processing).
- Real-practice business profile: textured filament polyester (`300 LICHI`, `300 CATONIC`, `255 NEPS`), spun polyester (`2/40 SPUN`, `40/1 SPUN`, `3/20 SPUN`), and jari (`75`, `100`, `150`, `.80 FLORA`) traded and dyed through job work; English UI with Hindi/Devanagari colour aliases where needed; fresh start with explicit Opening stock support rather than fake opening challans; retain years of stock entries, transactions, and lineage in one database.

#### Navigation

- General: Home and Settings. Connected devices and Recycle bin sit in the sidebar's Manage group after Masters, in the wide sidebar and the phone drawer alike; Recycle bin appears for users with restore permission. Settings holds only its own sections and never links to them.
- Operations: Raw material, Orders, Process board, Job work (Sent `/job-work`, Received `/job-work/received`, Color program `/job-work/color-program`, Reconciliation `/job-work/reconciliation`), In-house dyeing, Packing (`/packing`, outputting six-up carton stickers rather than a separate Packing list), Challans (`/challans`), Color recipes (`/color-recipes`), PVC tubes (`/pvc-tubes`), and Reports (including the Date- and party-wise sales challan report as the dispatch record, Monthly worker reconciliation, and Monthly shortage & stock check).
- Focused registers with a Board start on List and remember the last choice for each register on this device. A view specified in a link takes precedence.
- Masters: Companies, Parties, Color book, Denier/quality list, Tare items (plus PVC tube items).
- Searchable master pickers filter as you type and offer a named **+ Add** (name only, rest filled in Masters); typing alone never creates a record. Exception: Owner accepts existing companies and parties only. Presentation: [design.md](design.md) Section 4. Screen order and gaps: [backlog.md](backlog.md).

```mermaid
flowchart LR
  Sidebar --> JobWork["Job work"]
  JobWork --> Sent["Sent (default)"]
  JobWork --> Received
  JobWork --> ColorProgram["Color program"]
  JobWork --> Reconciliation["Reconciliation"]
  Sidebar --> Packing["Packing and stickers"]
  Sidebar --> Challans
  Sidebar --> Reports["Dispatch, Reconciliation and Shortage reports"]
  Sidebar --> Settings
  Sidebar --> Devices["Connected devices"]
  Sidebar --> Bin["Recycle bin (with restore permission)"]
```

#### Masters management

- Confirmed no-change save rule: [Masters and change history](#masters-and-change-history).
- `/masters` manages Companies, Parties, Color book, Denier/quality, and Tare items with search, alphabetical sort, auto-loading on scroll, create and edit, trim/case-folded duplicate protection, and retained version history with restore.
- Company details: name, address, GSTIN, PAN, mobile, terms, and active document/invoice series with optional 1 April financial-year reset (`resetOnFinancialYear`).
- Party details: `shortCode` (used on reports), tags (`supplier`, `customer`, `job worker`, `broker`), `city`, `state`, `printNameOnDocument` (`NAME JAYGA / NAME NAHI JAYGA`, default true), optional default broker, delivery locations (one default when any exist), transporter attributes (`bookingStation`, `godownAddress`, `distanceKm`), and optional job-worker short code, capacity (`cones`), and alert days. Built-in `In-house` keeps its fixed name, identity and job-worker tag.
- Denier/quality: fused display name (`300 LICHI`, `2/40 SPUN`) plus structured `family` (`filament_dty`, `spun`, `jari`, `other`), `denierOrCount`, optional `ply` (`2/40`, `40/1`, `3/20`, omitted for filament deniers), `qualityName`, `hsnCode` (`54023300`, `55092100`, `998821`, etc.), `tubeColor` (nose colour ring/dot), and normalized search aliases (`2/40`, `2-40`, `40/1`, `40s`, `300D LICHI`).
- Color book: three shade systems (`RAJ card`, `block code`, `customer_name` / `lab_dip`), storing `code` and `name` separately while displaying and searching the pair together (`1152 COFFEE`, `OFF WHITE -8012`, `SRE-101`), optional RAJ base and depth/tone (`LL`, `L`, base, `D`, `DD` alongside `isDark`), optional default quality (`defaultQualityId`), and spelling/Devanagari aliases (`लाल`, `MEHNDI`/`MEHANDI`). Names may repeat across parties; party is optional; each color holds multiple recipes headed by `Quality + Shade` with optional `labDipRef`, defaulting recipe entry to `% on weight` (`% o.w.f.`, 3 decimals) with a `g/kg` toggle, minutes, Celsius, and dye short-name aliases. Editing a recipe advances its version; restoring a color advances changed recipe versions instead of reusing old version numbers.
- Tare items: `tube` / `cone` (with `PVC` / `paper` material flag), `box` / `carton`, and `bag` / `cover`, stored in grams and entered in kg by default with a grams switch; average helper divides total weight by piece count; tare formula helper computes `(cones × per-cone weight) + cover weight` (for example `0.08 kg` per cone plus variable ~`1.85 kg` carton/bag cover). Name-only items stay unweighed until completed; inactive or unweighed items never supply automatic tare.
- Renaming a master updates pickers without altering saved denier text or stock quantities. Master writes and snapshots commit together. Deletion remains **Open** in [backlog.md](backlog.md).

**Auth**

- Staff OTPs and sessions: [Authentication - staff OTPs](#authentication---staff-otps) and [Staying signed in and staff access](#staying-signed-in-and-staff-access). Owner auth inventory: Section 8.

**Roles and permissions**

- **Superseded for staff roles** by [Staff accounts and work permissions](#staff-accounts-and-work-permissions) (reusable work roles replace Admin and Packer).
- Unreviewed inventory retained for reference: Super Admin is bound via verified owner setup (never first anonymous signup) and protected against deletion, disabling, or role removal that leaves no Super Admin. Legacy Packer had packing-only access across all companies with no per-packer company assignment (further company-model changes deferred in [backlog.md](backlog.md)); legacy Admin and challan roles could assemble packing entries into a challan.

**History and recycle bin**

- Confirmed no-change master-save rule: [Masters and change history](#masters-and-change-history).
- Every change appends a version; snapshots and comparison evidence expire after a rolling 30 days and are permanently deleted. Expired versions are hidden from UI and API immediately even before physical cleanup; no archive retains expired baselines.
- **History** shows who changed what and when with before-and-after comparison ([design.md](design.md) Section 4). Restoring requires current permissions and stock validation and creates a new higher version (version numbers never reset or reuse).
- Expiry applies only to change snapshots, never to current records, stock entries, completed transactions, movement lineage, current recipes, or retained stock or responsibility evidence ([Physical stock checks and retained evidence](#physical-stock-checks-and-retained-evidence)).
- Deleting soft-deletes to one cross-company **Recycle bin** (`deleted_at`). Every row names the company the record belonged to, and shared records such as color recipes show no company. Deleting a stock entry removes its stock; restoring returns it to its original company with its original number. Sequences and duplicate warnings ignore binned records. The bin is restore-only (no manual purge); ordinary binned records purge permanently after 30 days (evidence- or send-protected sources keep no purge date).
- Data: `history(id, entity, record_id, version, data, user_id, at, kind)` (`create`, `edit`, `delete`, `restore`). Rollout and backfill gates live in [backlog.md](backlog.md) and [DEPLOY.md](../../DEPLOY.md).

**Companies**

- Per company (own legal firm): name, address, GSTIN, PAN, mobile, terms, document/invoice series, and stock (`+ Add company`, name only, from switcher). Two active own firms may bill concurrently from the same premises (`KATARIA SYNTEX` on `G-`, sister firm on `S-`). Job-work `(JOB)` and `-RETURN` flows are document series within a firm, never separate companies.
- Shared across companies: parties, color book, tare items, denier/quality list, PVC-tube items, and dye aliases.
- Data: `companies(id, name, address, gstin, pan, mobile, terms)`.

**Parties (one list)**

- One list for suppliers, customers, brokers/agents, transport contractors, and job workers with preset (`supplier`, `customer`, `job worker`, `broker`, `transporter`) and custom tags; also auto-tagged on first purchase, delivery, or job-work send.
- Fields: name, `shortCode`, tags, address, city, state, GSTIN, mobile, `printNameOnDocument` (`NAME JAYGA / NAME NAHI JAYGA`, default true), default broker; multiple delivery locations with one default; transporter booking station, godown address, and distance km; job-worker short code, dye-batch capacity (cones), and pending alert days; built-in `In-house` worker with its own capacity.
- Data: `parties(id, name, short_code, tags, address, city, state, gstin, mobile, print_name_on_document, default_broker_id, booking_station, godown_address, distance_km)`, `locations(id, party_id, name, address, is_default)`, `job_workers(party_id, short_code, capacity_cones, alert_days)`.

**Stock model**

- Unit of stock is a batch: optional lot no, owner (one of our companies or any party), holder (our factory, job worker, or in transit), stage, denier/quality, color, cones, kg, parent links.
- Supplier delivers; owner owns; holder stores or processes. Party-owned stock is job work only (processed and returned, never sold by us). **Change owner** records ownership transfer with history.
- Filter by owner (one company, all companies, one party). Operations: opening stock, receive, send, return, process, split, merge, reject, adjust, change owner; each links parent to child for batch **History**.
- Data: `batches(id, lot_no, company_id, owner_id, holder_id, stage, denier, color_id, cones, kg)`, `movements(id, type, from_batch, to_batch, kg, cones, by, at)`, `links(parent_id, child_id, share)`.

**Denier/quality list**

- Managed list shared across companies (`300 LICHI`, `300 CATONIC`, `255 NEPS`, `2/40 SPUN`, `40/1 SPUN`, `3/20 SPUN`, `75/100/150` jari, plus `RETURN PVC` when needed), carrying fused `name`, `family`, `denierOrCount`, optional `ply`, `qualityName`, `hsnCode`, `tubeColor` (nose colour), and normalized search aliases. Reject canonical spelling duplicates (trim/case-folded, with `2-40` = `2/40` = `2x40`, `40s` = `40/1`, and `300D` = `300`).
- Data: `qualities(id, name, family, denier_or_count, ply, quality_name, hsn_code, tube_color, aliases)`.

**Raw material**

- Measurement, weight-order, unweighed-arrival, and correction rules are governed by [Raw yarn, PVC cones and dyeing](#raw-yarn-pvc-cones-and-dyeing).
- Color stays blank until dyeing unless pre-dyed/redye stock arrives; totals or stated `bags × each-bag weight` accepted on merchant deliveries without reweighing; optional mill `Cones` and `Boxes` counts and three linked purchase references (`DO No.`, godown challan no, supplier invoice no). Distinguish `Credit note with stock (sales return)` from account-only `without stock`, and use explicit **Opening stock** entries instead of `OPENING STOCK` challan text.
- Duplicate supplier challan no for the same supplier warns `"already entered on <date>"` (trimmed, case-insensitive) without blocking save.
- List and search show the active company's entries (date, sender or `Opening stock`, lot no, DO/challan/invoice references, net kg, `Credit note` badge, and owner when party-owned). **Stock by quality** groups remaining kg by quality and owner for physical check comparison and links into each receipt's **Stock** checks. Optional photo scan fills the form (see Scan challan).

**Soft and sacks**

- Raw and soft entry and PVC rules are governed by [Flexible stock and processing](#flexible-stock-and-processing) and [Raw yarn, PVC cones and dyeing](#raw-yarn-pvc-cones-and-dyeing).
- One raw cone may become 2–4 soft cones (raw counts never reconcile to later counts); process a full raw lot together when possible (split and merge available); soft yarn in sacks (`bori`/`bag`) records sack count and kg.

**Job-work implementation inventory**

- Confirmed worker-return and stock-check rules live in [Worker-return balances](#worker-return-balances) and [Physical stock checks and retained evidence](#physical-stock-checks-and-retained-evidence).
- **Current code:** company-scoped `JW1-<integer>` numbering (at most 16 characters), committing number, source allocation, issued snapshot, optional `allowanceKg`, optional **Color program** entries (`plannedKg`, delivery party, broker), and history atomically (exact retries return the same send); **Quality balance** ledger per worker and quality (`Opening + Out − Returned = Closing`); monthly **Reconciliation** (`/job-work/reconciliation`, comparison API `PUT /api/job-work/reconciliation/statement`) with dyer comparison, the A4 reconciliation report and CSV export (`job-work-reconciliation-…`); worker arrival optional `Quality check (QC)` disclosure defaulting to `Not recorded` plus worker challan and invoice numbers. Print output provides A5 Original and Duplicate copies via the host dialog (whole-send weights, optional allowance and planned groups, firm and worker references, terms, receiver signature; physical printing user-verified pending). **Change history** in a send's More menu lists its saved versions newest first, each with one row for every changed fact. Final numbering, statutory copies, and wider processing gaps live in [backlog.md](backlog.md).

**In-house dyeing**

- Same flow as a job worker using `In-house`, picking a Quality+Shade color-book recipe scaled from `% o.w.f.` (or `g/kg`) to batch kg; no challan needed.

**Final coning**

- Physical context when rewinding dyed yarn onto paper tubes; optional QC disclosure defaults to `Not recorded`, with optional rejected count and reason (`color`, `damage`, `other`) kept separate for redyeing under [QC-failed yarn and redyeing](#qc-failed-yarn-and-redyeing).

**Packing (packer screen)**

- Header: date (auto), optional lot, color (`code + name` or `MULTI COLOUR`), denier (from batch), tube type, cover/box/bag type (last used remembered), packing unit (`Box` / `Carton` / `Bori` / `Bag`). Rows: `Carton No.` / `Box No.` (auto with FY context), `Gross Wt.`, `Cones`, `Tare Wt.` (calculated via `(cones × tube wt) + cover wt` or manual override via **Enter tare manually**), `Net Wt.` (auto from Gross minus Tare, or direct `Net` entry), optional `Grade` (`A`, `B`, `C`, `PDI`, blank by default), and optional reject note.
- Entries wait as `"packed, waiting for challan"`. Partial boxes and mixing leftovers across lots are valid (no fixed carton size or fixed tare). Two lots in one box share the box no across two lines. Packing rejects keep source links in reject stock. Outputs six-up A4 heavy-frame carton stickers with the exact line `Please do not mix this lot no. with any other lot no.` (no standalone Packing list document).
- Data: `boxes(id, box_no, financial_year, company_id, batch_id, lot_no, grade, unit_kind, gross, tare, cones, net, packed_by, packed_at, challan_id, status)`.
- See [Packing, challans and color recipes](#packing-challans-and-color-recipes) for the register behavior.

**Tare items and PVC-tube ledger**

- Tare items: `tube` (with `PVC` / `paper` material flag), `box` / `carton`, `bag` / `cover`; name and weight per piece (`0.08 kg` cone and variable ~`1.85 kg` carton/bag cover, kg default with grams switch and average-of-N helper). Last pick remembered per stage and denier; formula helper `(cones × tube wt) + cover wt` plus manual tare override allowed.
- Separate PVC-tube stocked consumable ledger (`pvc_tube_items`, `pvc_tube_ledger`): supplier, tube size (`57x170`), pieces per bag (`350`), per-piece weight (`kg ÷ pieces`), outward/inward challans, configurable outward loss allowance (`2%` or `3%`), yearly opening balance, and `RETURN PVC` returns, tracked completely outside yarn weights.
- Data: `tare_items(id, type, material, name, grams, active)`.

**Challans**

- Types: delivery (`DC`), supplemental job-worker (`JWS`), outbound return (`RT`, for goods returned to party, `RETURN PVC`, sample, or not-for-sale), and custom, each with heading text, series code, financial-year display (`FY YYYY-YY`), optional 1 April reset (`resetOnFinancialYear`), direction, item type (`yarn` or `other`), columns, stock effect, and copies. Firm name stays constant; heading shows the type; party name obeys `printNameOnDocument`. Worker returns back from a dyer arrive on the worker's own challan in Job work.
- Fields: date, number + FY, my company, Bill-to party, `Consignee / Delivery At`, `Broker`, `Through`, `P/P / R.R / M.R. No.`, `L.R. No.`, vehicle no, driver, `Buyer's Order No.`, optional Tally `Invoice No.` link, optional e-way bill no, optional HSN, non-tare deduction note, remarks, and QR code of the shared link.
- C5 "Reference classic" print layout: two-up side-by-side A5 landscape (`Original` and `Duplicate`, plus optional `Triplicate`); columns left-to-right `Sr.`, `Box No.`, `Cones`, `Gross Wt.`, `Tare Wt.`, `Net Wt.`, `Denier`, `Color` (`code + name`), `Lot No.`; totals stack `Total Box`, `Total Cones`, `Total Gross Wt.`, `Total Tare Wt.`, `Total Net Wt.`; footer `GSTIN`, `PAN No.`, `Remarks`, terms, signatures, repeated identity and separate page totals on continuation pages.
- Local deliveries and out-of-state dispatches attach the **Date- and party-wise sales challan report** as the internal dispatch record.
- Data: `challan_types(id, heading, series, reset_fy, direction, columns, stock_effect)`, `challans(id, company_id, type_id, number, financial_year, date, party_id, location_id, broker_id, through, receipt_no, lr_no, vehicle, driver, buyer_po, invoice_ref, remarks, eway_no, status)`, `challan_rows(id, challan_id, box_id, lot_no, denier, color_id, cones, gross, tare, net, bags)`.
- See [Packing, challans and color recipes](#packing-challans-and-color-recipes) for the register behavior.

**Orders and kanban**

- Confirmed order entry, status lifecycle, and overview board behavior live in [Orders](#orders) and [Kanban, lists and orders](#kanban-lists-and-orders).
- Unreviewed future and inventory items: on order create, check matching stock (soft available, worker processing needed, raw needed, party-owned yarn) and reserve chosen sources (never auto oldest-first); progress bar in kg; partial delivery (for example, 95 of 100 kg); cancel or edit releases reservations; unreviewed 7-column board (`raw/soft stock`, `sacks`, `at job worker`, `dyed`, `final coning`, `packed`, `delivered`) with reject-loop arrow and customizable columns; legacy `order_batches(order_id, batch_id, kg)`. Card fields remain **Open** in [backlog.md](backlog.md).

**Color book (with recipes)**

- Fields: `name`, `code`, `shadeSystem` (`raj_card`, `block_code`, `customer_name`, `lab_dip`), `depth` (`LL`, `L`, `medium`, `D`, `DD`, auto-derived with base number from typed RAJ codes), `isDark`, `party` (optional), `defaultQualityId` (optional), `aliases` (Hindi/spelling variants), notes (sample photo deferred in [backlog.md](backlog.md)). Party samples and shade cards define colors; recipes live inside each color headed by **`Quality` (from Denier/quality master)** then **`Shade` (`code + name`)**, with optional `labDipRef`, dye or chemical name (with short-name alias resolution), role, quantity defaulting to `% on weight` (`% o.w.f.`, 3 decimals) with `g/kg` toggle, time, temperature, optional steps, and batch calculator. Dyeing entries record the exact recipe version used.
- Data: `colors(id, name, code, shade_system, depth, party_id, default_quality_id, aliases, notes, is_dark)`, recipes kept as versioned JSON on the color (`colors.recipes`): `id`, `version`, `yarnName` (the quality name), `yarnType`, `labDipRef`, time, temperature, liquor ratio, bath pH, target batch, steps and `items` (`name`, `role`, `gramsPerKg`).
- Confirmed recipe-name entry and catalog rules: [Dye suggestions for recipes](#dye-suggestions-for-recipes).
- See [Packing, challans and color recipes](#packing-challans-and-color-recipes) for the register behavior.

**Reports (Excel and PDF generated on device)**

- **Date- and party-wise sales challan report (`SALES CHALLAN REPORT (DATE-PARTY WISE)`):** primary internal dispatch record (R3 Grouped register layout: `Date`, `Ch. No.`, `Party Name`, `Box No.`, `Lot No.`, `Gross Wt.`, `Tare Wt.`, `Net Wt.`, `Denier Name`, `Color Name`, `Remarks`, with `Grand Total`), plus `Date-Denier`, `Date-Party-Denier`, and `Date-Wise` groupings.
- **Job work reconciliation:** per worker, month, and quality: opening weight, our challans out, worker challan and invoice refs, returned net kg by `code + name` shade, optional oil kg, `Gain yarn` kg, and closing balance (no rates).
- **Color program:** planned kg per delivery party, shade, broker, and assigned dyer (`planned kg − delivered kg = pending kg`).
- **PVC-tube supplier ledger:** per supplier outward, allowance (`2%`/`3%`), inward (`bags`, `pieces`, `kg`), and closing balance.
- **Inward, Shortage and Stock reports:** date-party-denier wise inward and shortage summaries; yarn pending at job workers (sent + allowance − received, days waiting); weight gain and loss per worker; stock by stage and owner; order status.

**Alerts**

- Daily check triggers app badge and Telegram admin alert when yarn is pending past a worker's alert days or an order is due in `n` days.

#### Monthly stock check

- Confirmed check mechanics and retained evidence live in [Physical stock checks and retained evidence](#physical-stock-checks-and-retained-evidence). **Stock by quality** on Raw material groups expected remaining stock by quality and owner for physical count comparison and opens each receipt's **Stock** check; bulk shortage/surplus settlement vouchers (`GOODS SHORTAGE` / surplus) remain open in [backlog.md](backlog.md).

**Scan challan (optional)**

- Manual totals-only entry always works; photos are never required. Scan 1–2 photos to fill header and totals without hard-coding supplier layouts, fitting [AGENTS.md](../../AGENTS.md) Section 4.2 ($0 policy). Validate gross − tare = net and row sums against printed totals; show mismatches for correction without silently saving inferred totals; count multi-page running totals once. Provider and retention choices live in [backlog.md](backlog.md).

**Printing**

- Challan on A5 landscape (two copies side-by-side Original and Duplicate, optional Triplicate); carton stickers six-up on A4 (S6 plain heavy-frame); sales challan and reconciliation reports on A4; PDF for everything.

**Settings**

- Routing and window and full-screen behavior: [Page workflows and small popups](#page-workflows-and-small-popups). Presentation: [design.md](design.md) Sections 3 and 4.
- Account and app: theme, sign-in methods, connected devices, updates. Owner setup: staff accounts, roles, security, Telegram link. Business setup (challan types and series, FY reset flag, alert limits) follows granted business permissions; Tare items and Master pages link from Settings while keeping their own routes.

**Core**

- Stock changes only through entries (never edited directly); changes append versions per History and recycle bin.
- kg is the master unit (up to 3 decimals, each form has a kg ⇄ grams switch, stock stored in kg); `Cones` are a softer count. No machine tracking. Connectivity rules: Section 9.

**Calculations**

- `tare = (cones × tube wt) + cover wt` (supporting `(boxes × box wt)` and `(bags × bag wt)` when multiple covers apply); `net = gross − tare`; challan totals = sum of rows (never typed).
- `gain/loss % = (kg back − kg sent) ÷ kg sent × 100`; `dye batches = cones sent ÷ worker capacity`; `pending days = today − send date`; `Color program pending = planned kg − delivered kg`; `PVC balance = opening kg + IN kg + returned kg − (OUT kg − allowance%)`.
- Tare weights copy into each saved entry so editing a master never alters past entries.

**Stage rules**

- Raw and soft: kg only; cones not matched.
- Job-work send and receive: governed by [Worker-return balances](#worker-return-balances) and Job-work implementation inventory.
- Final coning: cone count flexible (higher, lower, or merged).
- Packing: optional lot, optional Grade, color (`code + name`), denier, box no, gross, tare, net, cones recorded.

**Lot numbers**

- Optional free text typed by hand (blank by default; alphanumeric such as `G-1`, `AS1510`, or `0` allowed); never auto-numbered and never used as a stock identity key. Multiple shades may share one lot number. Merge asks keep main lot (default: bigger) or make new; top-ups keep main lot and record source without a cone-count threshold.

**Box numbers**

- One global unique auto-incrementing number assigned on save (gaps allowed; deleted numbers never reused), stored and printed with the financial year (`FY`) on carton stickers so numbers across years stay unambiguous. Same number goes on carton, sticker, and challan (challan `Sr.` counts 1, 2, 3 per challan). Two lots in one box share the box no on two lines; partial boxes calculate tare weight from cones.

**Challan numbers**

- Continuous per company and series code (`DC1`, `JW1`, `JWS1`, `RT1`, `G-`, `S-`, or plain integers), at most 16 characters (`[A-Za-z0-9/-]`), with optional 1 April financial-year reset (`resetOnFinancialYear`) and financial-year label (`FY YYYY-YY`) displayed and printed alongside every number. Cancelled challans stay `cancelled`, reverse stock, and never reuse the number. Issued challans are locked (admin edits with a reason).

**Selling**

- Delivery challan rows take packed boxes or measured kg from company-owned stock (never party-owned yarn). Stock drops when the challan is created; challan carries Bill-to party, `Consignee / Delivery At`, `Broker`, transport details (`Through`, `P/P / R.R / M.R. No.`, `L.R. No.`, vehicle, driver, e-way bill), optional Tally `Invoice No.` back-reference, and respects `printNameOnDocument`. Internal dispatch is recorded by the Date- and party-wise sales challan report.

**Job workers**

- Balance, cone, matching, partial and complete return, send allowance, monthly reconciliation, gain yarn, optional QC, and return-weight basis rules are governed by [Worker-return balances](#worker-return-balances) (worker-wide tube-inclusion `kg basis` is superseded).
- Unreviewed inventory items: worker short code (2–4 letters), per-worker capacity (cones per dye batch) and pending alert days; warn on sends not a multiple of capacity and suggest top-ups from soft or reject cones; flag (don't block) return color differing from plan; built-in `In-house` worker needs no challan.

**Weight changes (normal, not errors)**

- Oil and dyeing moisture normally raise yarn weight (`Gain yarn`), while normal processing losses occur within tolerance. Monthly dyer reconciliation and gain/loss reports show normal ranges and surface gain yarn and odd variances cleanly.

**Merge and split**

- Source-link and unweighed-mix rules are governed by [Flexible stock and processing](#flexible-stock-and-processing) (proportional source shares are superseded).
- Unreviewed inventory items: split one batch into many (400 kg → 100 kg sent + 300 kg left); merge many into one (80 + 20 soft cones → 100); warn with confirmation when merging different color, shade, or denier or different supplier lots; source selection may skip earlier leftovers (never force oldest-first); tracing is per batch, not per cone.

**Reject loop**

- Confirmed QC and redye rules live in [QC-failed yarn and redyeing](#qc-failed-yarn-and-redyeing). Unreviewed inventory additions: group reject stock by denier keeping color and source links; flag dark colors so dark dye batches suggest matching-denier reject stock for dark or black orders.

**Data limits**

- Free-tier numbers: Section 11. Every query uses an index; reports are paginated; dashboards never repeat full scans.

### Part 2 - Tech

Owner-required behavior takes precedence over this technical inventory; implementation gaps live in [backlog.md](backlog.md).

#### 1. What it is

- Internal stock SPA (`apps/app`) across three shells: web, Electron desktop, and Android WebView (contract: Section 5).
- Backend: Hono on Cloudflare Workers + TiDB Cloud Starter (MySQL-compatible). Shared client core: `packages/app-core`.
- Signed-in Home shows the company-wide process overview ([Kanban, lists and orders](#kanban-lists-and-orders)) from recorded orders, stock, job work, and returns; no invented metrics.

#### 2. Tech stack

- Frontend: React 19, Vite 8, Tailwind v4, Zustand, shadcn/ui-style primitives (`ui/components/ui/*`), `lucide-react` + inline brand glyphs.
- Desktop: Electron 43, electron-builder. Android: Capacitor 8 (`apps/android`).
- Backend: Hono 4 on Cloudflare Workers (`nodejs_compat`), Drizzle ORM (`drizzle-orm@1.0.0-rc.4`) over MySQL schema and TiDB HTTP driver.
- Auth: [staff OTPs](#authentication---staff-otps) and Section 8. Assets: `sharp`. Toolchain: Bun 1.4.2 + Turborepo.

#### 3. Source map

| Path                           | Owns                                                             |
| ------------------------------ | ---------------------------------------------------------------- |
| `src/server/worker.ts`         | API and releases routing and SPA assets                          |
| `src/server/index.ts`          | Hono middleware and route mounting                               |
| `src/server/db/`               | Database schema (`schema.ts` and domain files); Section 6        |
| `src/server/auth/`             | Session, OTP, and QR mechanics                                   |
| `src/server/routes/`           | Boundary parsing and responses                                   |
| `src/server/lib/`              | Server modules, version gate, releases, and validation           |
| `src/main/lib/platform.ts`     | All shell detection and adapter configuration                    |
| `src/main/lib/lazy-route.ts`   | Chunk loading and stale-chunk recovery                           |
| `src/main/lib/business-api.ts` | Typed business API calls                                         |
| `src/main/store/`              | Updates, masters, and active company                             |
| `src/main/ui/`                 | Shared renderer, pages, primitives, and tokens                   |
| `electron/`                    | Main and preload, native credential, and update capabilities     |
| `../../packages/app-core/src/` | Shared API, stores, reachability, cache registry, and error copy |
| `../../packages/shared/src/`   | Domain types, validation, formatting, and content                |
| `drizzle/`                     | Versioned database migrations                                    |
| `wrangler.jsonc`               | Worker bindings and static-asset setup                           |

#### 4. Commands

- Commands and verification: [AGENTS.md](../../AGENTS.md) Sections 2.4 and 3. Packaging and artifacts: [DEPLOY.md](../../DEPLOY.md) Pipeline.
- `build:electron` bakes `APP_URL` into `KC_API_ORIGIN` (fails without it); `electron/dev.ts` skips the bake and targets `localhost:3000`. `release/` binaries stay outside Turbo outputs.

#### 5. Platforms

**Shell matrix**

- One bundle, three shells ([AGENTS.md](../../AGENTS.md) Sections 2.1 and 2.3): `apps/app` web and Electron and `apps/android` Capacitor WebView.
- Build targets (owner-fixed): Android universal APK · Windows x64 + arm64 · macOS arm64 `.dmg` (Apple Silicon only) · Linux x64 + arm64 AppImage.

**Session storage**

- Web: browser (revalidated HTML); HttpOnly cookie.
- Desktop: Electron 43 (`app://` protocol); the main process keeps the token encrypted with `safeStorage` and attaches the bearer to every API request, so the renderer never reads it.
- Android: Capacitor 8 WebView; AES-GCM under Android Keystore (`SecureTokenPlugin`).
- Native credentials never persist in plaintext; invalid credentials require sign-in.

#### 5.1 Per-platform behaviour

**Shell differences**

- Presentation and breakpoints: [design.md](design.md) Sections 2.0 and 4. Routine updates: Section 5.3.
- Web: a stale lazy chunk reloads the page once (`src/main/lib/lazy-route.ts`); a second failure of the same chunk hits ErrorBoundary. Server `426` always opens the blocking dialog, never a silent reload.
- Desktop: Electron `app://` sets explicit cache headers (custom protocols otherwise cache by URL). Packaged Windows and Linux builds include `resources/app-update.yml` and a baked feed URL (missing feed reports `update_feed_missing`, not "up to date"), and update from the matching CPU architecture in the dual-architecture feed (x64 fallback).
- Android: wraps the shared bundle at `https://localhost` with `VITE_API_URL` baked at build (`apps/android/scripts/build-web.ts` and `platform.ts` fail if missing). `platform.ts` sets `data-host="android"` before first render; Settings follows [design.md](design.md) Section 4.
- Android updates: verify manifest SHA-256 and `Content-Length`; full disk maps to `storage_full`; downloads stay on `APP_HOST` + `/releases/` with every redirect revalidated. `InstallerPlugin` launches `PackageInstaller` (`installing` state; resume checks `getInstalledVersion`; cancel or failure shows Retry) and prunes staged and partial APKs. Boot compares native `versionName` with `__APP_VERSION__` (`reloadOnStaleAndroidBundle`) and reloads once on mismatch so a replaced APK never runs a stale bundle.
- Soft keyboard window behavior: web sets `viewport-fit=cover, interactive-widget=resizes-content` in `index.html`, so the layout viewport shrinks for the keyboard; Android sets `windowSoftInputMode="adjustResize"` in `AndroidManifest.xml` and `SystemBars` `insetsHandling: "disable"` in `capacitor.config.ts`. [platform.ts](src/main/lib/platform.ts) measures the fixed containing block with a zero-size bottom probe, reports a keyboard that already resized the layout as open with a zero inset (so no browser's visual-viewport error adds a phantom gap), and keeps a resized Android WebView from subtracting the IME twice. [keyboard-inset.ts](src/main/ui/lib/keyboard-inset.ts) writes `--keyboard-inset`, `data-keyboard-open` and the safe areas ([design.md](design.md#soft-keyboard)); `KeyboardInsetsPlugin.kt` keeps the window edge-to-edge (`setDecorFitsSystemWindows(false)`) and sends the soft keyboard height over the Capacitor bridge.

**Logged-out download page (web only)**

- `/` redirects to `/downloads`, reading installer paths from the published manifest and listing only platforms that have a published build: macOS (Apple Silicon `.dmg`), Windows (x64 and arm64 `.exe`), Linux (x64 and arm64 AppImage), Android (universal `.apk`). When release information cannot load, the page shows an unavailable notice with **Check again** instead of empty cards.
- Detected OS and CPU move their platform first with a primary button and muted `Recommended` label (all listed rows keep actions). Unknown OS and CPU and iOS browsers show no recommendation and list every published installer.
- **Open web app** goes to `/auth`. Signed-in web users on `/` enter the shell; native shells redirect `/` and `/downloads` to `/auth`.

**Local UI demo**

- Web command (`AGENTS.md` Section 3) opens the sample workspace on `localhost:1421` signed into a sample account.
- Vite `demo` mode runs an in-memory API (`scripts/demo`) with fixtures (`scripts/demo/content`) supporting company switching, Masters editing and restore, receipts, history, recycle bin, and devices; restarting resets state. Device approval accepts only the sample request in `scripts/demo/content/records.ts`; security actions stay blocked.
- Loads no environment files, proxies no real server, fails unknown endpoints locally, and is rejected for production builds and previews.
- Sign out ends the sample session in that browser, like a revoked real session. The sign-in screen offers **Open the sample workspace** to start a fresh one, because the demo has no accounts or sign-in codes.

#### 5.2 Android native project

- `apps/android/android/` holds native Gradle and manifest configuration only, never UI. `cap sync` copies the built bundle and plugins; commands in [AGENTS.md](../../AGENTS.md) Sections 2.4 and 3. `build-web.ts` requires an HTTPS API origin.
- `apps/android/android/app/build.gradle` derives `versionName` from `apps/app/package.json` and `versionCode = major*1000000 + minor*1000` (two parts, `minor < 1000`, result 1–2,100,000,000). ARM-only: `abiFilters 'armeabi-v7a', 'arm64-v8a'`.
- `manifestPlaceholders.APP_HOST` (from `-PAPP_HOST`, default `localhost`) also sets the `buildConfigField` pinning installer downloads. Release artifact: `Kataria-Syntex-Biz-App-<version>.apk` at a versioned URL.
- `AndroidManifest.xml` sets `allowBackup="false"` and requests `INTERNET`, `CAMERA` (QR and [weight scanning](#weight-scanning)), and `REQUEST_INSTALL_PACKAGES` (self-update). Sideloading may prompt an Android or Play Protect scan. Release signing: [DEPLOY.md](../../DEPLOY.md) Section 5.
- Local Kotlin plugins: `InstallerPlugin.kt` (free-space check, size + SHA-256 check on download and install, copies into `PackageInstaller` session with no `FileProvider` URI grant), `DocumentPrintPlugin.kt` (Android print service via isolated WebView with scripts, network, and file access disabled, opening on the paper the document asks for: A5 or A4, portrait or landscape; shared adapter maps browser print dialog and Electron isolated print window to the same action and paper), and `PermissionsPlugin.kt` (camera and install-source checks, runtime request, and Android settings handoff; see [Android: device permissions](#android-device-permissions)).

#### 5.3 Update mechanisms

| Surface           | Routine check                                            | Background behavior                         | Explicit action                                    |
| ----------------- | -------------------------------------------------------- | ------------------------------------------- | -------------------------------------------------- |
| Web               | Focus, tab return, every 30 minutes                      | Revalidated assets; no release notice       | Settings can reload; no forced in-work reload      |
| Windows and Linux | Launch, return, network return, every 4 foreground hours | Download silently, install on normal quit   | Settings check, retry, or restart                  |
| macOS             | Same native check schedule                               | Release state stays in Settings             | Manual DMG download from Settings                  |
| Android           | Same native check schedule                               | Download silently on any connection         | Install from Settings through Android confirmation |
| Server floor      | Every gated request                                      | `426 update_required` opens blocking dialog | Host-appropriate install or reload action          |

- Routine releases show no toast, banner, dialog, or notification; Settings displays installed and available version, check, retry, and host action. Mandatory-floor rules live in Section 12.
- Every blocking action leads to an installable build. Android installs only on explicit action (no permission timeout). Windows and Linux restart without a staged build reports `stalled` and re-checks. Failures show Retry in Settings and never require clearing app data.
- Adapter hooks: Android deep links (`kataria://` and `https://<origin>/login/scan/<id>`), web and Electron online and visibility events, official Android network and app plugins. A scanned sign-in code is accepted only when it comes from the app's own origin (`loginRequestId` in [qr-decoder.ts](src/main/lib/qr-decoder.ts), compared against the normalized baked origin; a development build also accepts the local API origin on a loopback page). Electron enforces single instance, locked zoom, camera on approved origins, and `app://bundle/` SPA fallback.

#### 6. Database

**Schema & migrations**

- TiDB Cloud Starter (MySQL-compatible Free); schema lives in `src/server/db/` (`schema.ts` plus domain modules). Migrations (`drizzle/`), local development database setup, and exports: [DEPLOY.md](../../DEPLOY.md).
- Fresh development database; multi-statement invariants run sequentially inside awaited Drizzle transactions using the transaction handle (never parallel inside a TiDB HTTP transaction).
- ISO UTC timestamps and date-only strings stay strings; weights stay JavaScript numbers; JSON snapshots and party tags stay serialized strings.
- Queries use Drizzle's MySQL builder (portable to MySQL-compatible hosts). Worker uses TiDB's HTTP driver, whose interactive transactions are provider-marked experimental, so live transaction verification is required before production.

**Tables**

- `users` (mobile, username, and optional email, role, status, permission version; passwords removed), `work_roles`, `devices`, `sessions`, `staff_logins` (staff OTPs; [Authentication - staff OTPs](#authentication---staff-otps)), `qr_logins` (owner QR claims; Section 8), `owner_authenticators`, `telegram_admins`, `telegram_pending_actions`, `management_events`, `rate_limits`, `app_settings` (legacy public-registration table; public signup retired).
- `companies`, `parties` (`tags` JSON array), `qualities`, `locations`, `job_workers` (built-in `In-house` seeded by migration), `colors` (current recipes as JSON; snapshots keep recipes present at that change), `dye_catalog`, `tare_items` (grams + active flag).
- `batches` (source and returned stock: lot, owner, holder, stage, denier, cones, nullable kg, allocated kg, revision, quantity-review state; planned send groups do not create batches), `raw_entries`, `raw_stock_evidence`, `stock_operations`.
- `job_sends`, `job_sequences` (`JW1`), `colour_program_entries`, `colour_program_deliveries`, `worker_quality_openings`, `worker_arrivals`, `worker_return_outputs`, `worker_return_sources`, `worker_send_balances`, `worker_return_evidence`, `worker_missing_cases`, `worker_responsibility_events`, `worker_monthly_hisab`, `worker_monthly_settlements`, `worker_monthly_settlement_events` ([Worker-return balances](#worker-return-balances)).
- `orders`, `order_lines`, `order_sequences` ([Orders](#orders); migration acceptance pending).
- `operation_records`, `operation_batch_allocations`, `operation_sequences`, `operation_series_settings`, `packing_box_links` ([Packing, challans and color recipes](#packing-challans-and-color-recipes)), `pvc_tube_items`, `pvc_tube_ledger` ([Raw yarn, PVC cones and dyeing](#raw-yarn-pvc-cones-and-dyeing)), `shared_document_links` ([Shared documents](#shared-documents)).
- `history` (full after snapshot, nullable `before_data`, unique on entity, record, and version, indexed by expiry) and `history_version_counters` (durable numbering independent of snapshot expiry; checkpointed backfill must finish before physical cleanup).

#### 7. API

- Hono mounts on `/api/*` (`src/server/index.ts`). Business web frontend (Static Assets) and `/api` share one public hostname (same-origin); Electron and Android call the configured API origin. Server enforces authorization on every request.

**Rules**

- Responses: 200, 201, 204, and 304; errors `{ error: "<snake_code>" }` (`packages/shared/src/errors.ts`, copy via `friendlyError` in `packages/app-core/src/errors.ts`). Global error handler logs and returns 500 without internals.
- **Diagnostics:** retain sanitized failure reports up to 30 days in a separate capped Cloudflare D1 database (outside TiDB; Super Admin access only) with grouped Telegram failure and recovery alerts ([backlog.md](backlog.md)). Bound rows, bytes, writes, and cleanup to preserve D1 headroom shared with website inquiries; drop or shorten excess safely so logging failure never blocks stock saves. Verification pending.
- **Public service status:** separate unauthenticated page at `status.<account-subdomain>.workers.dev` backed by D1, showing sanitized incident history, observed availability and check times, with no private diagnostics or business data (visuals: [website design](../web/design.md) Section 8). Probes, schedule, retention, the stale rule, routes, bindings and cache headers: [status page reference](../status/APP.md). Shared Cloudflare outages can stop both checks and status updates; full integration and live checks live in [backlog.md](backlog.md).
- **CORS and headers:** the API allows cross-origin requests from `https://localhost` (Android shell) and sends `nosniff`, `DENY` framing and `no-referrer`. The web and packaged Desktop pages also block framing through CSP. The API and those pages send a permissions policy that limits camera access to their own origin for QR and weight scanning. The policy denies microphone, location, screen capture, payment, motion sensors, MIDI, and USB, serial and HID device access. Android serves the app locally and uses its native camera permission. Caching: Section 13.
- **Version gate:** `src/server/lib/version-gate.ts` keeps only the exact paths `/api/health`, `/api/health/ready`, `/api/auth/config`, `/api/auth/me`, `/api/auth/logout`, `/api/auth/staff-login/start`, `/api/auth/staff-login/claim`, `/api/auth/owner/enrollment/start`, `/api/auth/owner/enrollment/confirm`, `/api/auth/owner/prove`, `/api/auth/qr/start`, and `/api/auth/qr/status` reachable below the `minAppVersion` floor. Every other path, including authenticated security-admin routes, returns `426 update_required` below that floor. `GET /api/health/ready` in `src/server/routes/health.ts` allows at most 30 requests per minute per IP on its fast budget before the token check. Telegram diagnostics (`botDiagnosticList` in `src/server/auth/telegram-bot-views.ts`) verify through `managementRead` that the configured owner account is still an active database owner account, for the primary owner as well as for other administrators. If TiDB cannot be reached during an outage, `/logs` falls back to the D1 diagnostics store for the primary Telegram owner only and shows a warning that owner authority could not be re-verified; a disabled or demoted owner and every other actor still fail closed.
- **Rate limits and staff traffic safeguard:** per-route auth and OTP buckets return JSON 429. Normal authenticated work has no small daily cap. Abnormal bursts temporarily throttle only the affected device or session (engineering default: 600 authenticated requests per device per minute, best-effort per isolate) with one private owner alert per device per 15 minutes, bounded retry delay, preserved forms, and sign-out always open, never auto-sign-out, suspend accounts, hold Workers open, or auto-replay writes. Thresholds need workload verification before rollout.
- **Efficiency and list loading:** combine related screen reads where bounded and role-checked. Enforce bounded server-side cursor batches with auth, search, filters, and stable sort on every request, auto-loading near scroll end; never fetch full datasets to slice client-side or expose batch size to staff. Cursors stay scoped to account, company, and permissions; aggregates cover all matching records.
- **Stock-save safety and receipt protocol:** write only on valid explicit save; never write on typing, search, or navigation; no offline queue or auto-replay. Raw-material creation accepts optional `X-Operation-Id` (lowercase UUID) and `X-Operation-Created-At` (canonical UTC ISO, at most 24 hours old and at most 1 minute in the future; partial or malformed → 400; Android CORS allows both). Valid intent locks current user, device, and session authority and commits receipt, stock, and history atomically. Exact replay returns original `201 { entry }`; changed payload, timestamp, or scope returns `409`.
- **Shared transport and receipt lookup:** `api(path, { operation })` sends validated `StockOperationReference` headers on POST, PUT, PATCH, and DELETE across web, Android, and Electron IPC (fails locally on bad metadata or reads; caller owns intent lifetime). `GET /api/raw-material/operations/:id` reads only the caller's `raw-material.create` receipt: committed → `{ status: "committed", scope, createdAt, result: { entry } }`; absent, pending, or other-scope → `{ status: "unknown" }` (never proof of failure). Scheduled cleanup retains receipts 30 days.
- **Expired-intent resolution:** passing original canonical `createdAt` to that lookup keeps the query-free contract and returns `{ status: "not_saved", scope: "raw-material.create", id, createdAt }` only when the caller holds `receipts.manage`, no receipt exists, `createdAt` is strictly more than 24 hours and 1 minute old and less than 29 days old, and the server acquires the same authority locks and rechecks the window before reading (serializing against any in-flight create). Never modifies stock, receipts, or history; outside that window returns `unknown` unless committed evidence exists.
- **Shared create controller and form recovery:** `packages/app-core/src/raw-create-save.ts` (wired to new-receipt page) captures `{ userId, companyId, permissionVersion, role }` on `submit()`, normalizes once, and deduplicates concurrent submits. Transport errors, 5xx, or status below 400 without matching proof trigger at most one lookup GET; unresolved outcomes stay `uncertain` with form fields locked, blocking dismissal and offering read-only **Check save status** and explicit **Retry original save** (never auto-retried on Enter, focus, or reconnect; conflicts and expiry disable retry; later retry failure never clears earlier uncertainty). Only verified matching proof shows success, refreshes, and closes. A user or company change invalidates the in-memory pending save state and suppresses late callbacks, as does `dispose()`; a permission or work-role version bump for the same user and company does not orphan an uncertain save. Durable cross-restart recovery and other stock writes remain in [backlog.md](backlog.md).

**Routes (`src/server/routes/`)**

- Auth and admin: `auth-public`, `auth-owner`, `auth-staff`, `auth-staff-login`, `auth-qr`, `auth-session`, `auth-work-roles`, `auth-telegram-admins`, `auth-shared`, `telegram`, `diagnostics` ([auth inventory](#auth-implementation-inventory---verification-in-progress)).
- Business: `overview` (`GET /api/overview`), `companies`, `parties`, `qualities`, `masters` (`src/server/modules/masters.ts`), `raw-material`, `job-work` (`src/server/modules/job-work.ts` and `GET /api/job-work/stock`), `worker-arrivals`, `worker-reconciliation`, `worker-responsibility`, `orders`, `operation-registers` (`/api/packing`, `/api/challans`, `/api/color-recipes`), `pvc-tubes`, `recycle-bin` (immediate expiry cutoff; physical purge only via scheduled maintenance), `search`, `health` (`GET /api/health`, `GET /api/health/ready`).

#### 8. Auth & security

Staff accounts, OTPs, and persistent sessions follow [Authentication - staff OTPs](#authentication---staff-otps) and [Staying signed in and staff access](#staying-signed-in-and-staff-access). Public signup, staff SMS, and staff device approval are retired ([deferred email and SMS](#deferred-email-and-sms); [auth inventory](#auth-implementation-inventory---verification-in-progress)).

**Owner authentication and session implementation**

- **Current code:** owner login uses an authenticator plus Telegram or approval by an authorized Super Admin device. Enrollment and recovery start in the primary owner's private Telegram chat; activating a replacement authenticator revokes superseded sessions and grants. Future primary owner login remains **Open** ([Owner access and recovery](#owner-access-and-recovery)).
- Owner QR (`auth-qr.ts`, purpose `owner`): QR carries request ID; waiting device holds claim secret while the database stores its hash; server verifies the signed 10-minute ticket, single-use claim, active account, and proof (scan and manual code share one path).
- Browser sign-in supports Turnstile (`GET /api/auth/config` serves site key); Electron and Android use native transport. Platform metadata never replaces server verification.
- Opaque session tokens use HttpOnly cookies on web and Bearer tokens on native shells (Section 5); sign-out on Desktop clears keychain and cached session snapshot. Connected Devices lists active sessions with per-device revocation.
- Budgets: 30 owner QR starts per IP per 15 minutes; 60 owner approvals per account per 15 minutes; 90 owner QR polls per request per IP per minute (isolate); 10 sensitive TOTP confirmations per account per 15 minutes. Scheduled maintenance prunes expired auth rows and stale buckets in indexed batches. Telegram webhook verifies its secret header before dispatch; diagnostics exclude OTPs and credentials; anti-framing headers apply to sign-in and owner proof.

#### 9. Connectivity

- No offline mode, offline entry, deferred writes, or sync queue.
- Unreachable server shows a persistent blocking banner and disables business actions; failed saves stay in memory for explicit retry and never show as completed stock.
- Cached session profile never bypasses connectivity blocking or server auth.
- Reachability combines platform adapter and API health probe (not browser status alone). HTTP errors prove reachability and keep their own error copy; 401 wipes caches and session snapshot and returns to sign-in.
- Blocking clears once reachability returns, keeping validation state intact.

#### 10. App UI

**UI contract**

- Tokens, fonts, skins, loading, and screen layouts: [design.md](design.md). Lazy route splitting (`React.lazy` + `src/main/lib/lazy-route.ts`): Section 5.1. Errors via `friendlyError`. Updates: Section 5.3. Settings routing: [Page workflows and small popups](#page-workflows-and-small-popups).
- **Search, filters, and sort:** register search is case- and whitespace-insensitive and requires every word to match a displayed field, including the status and date words a row shows (Overview across permitted active orders, raw stock, job work, and unmatched returns; Orders, Received, Job sends, Raw material, Masters, and Recycle bin on their respective registers). Raw material filters by supplier, owner, denier, and receipt date; Recycle bin by deletion date and restore deadline (expiring within 7 days); Orders by status, party, and denier; Job sends by worker and open or closed balance. Date presets (`Today`, `Last 7 days`, `Last 30 days`, `This month`) include today in local calendar days.
- Table headings and a labelled sort picker toggle ascending and descending (Raw material default: receipt date descending, created time descending; Recycle bin: deletion time descending). Text sorts case-insensitively with natural numbers; blanks sort last. Criteria apply server-side across all authorized matching records, reset cursors on change, reset raw-material criteria on company switch, and reset on leaving the register. Active filters clear individually or via **Clear all**.
- **Auto-loading lists:** counts and totals cover all matching records; lists load automatically on scroll per Section 7 and [design.md](design.md) Section 4. Next-batch failures keep loaded rows, scroll position, and drafts with inline retry.
- **Register summary:** a register that reports figures shows one summary strip above its list, built only from server aggregates over every matching record (never from the loaded window), so the figures stay put while later batches load. Home overview, Raw material, Orders, Job work Sent and Received, Packing, Challans, Color recipes, Color program and PVC tubes use it; Masters and Recycle bin keep a plain count. An empty register still shows its zeros, and a search or filter switches the strip to its matching caption and matching figures. Job work Received (**Received summary**) reports received net kg (unweighed receipts excluded and named), the number of received entries, and how many still need matching.
- **Raw receipt form and deep link:** create and edit share one form (active company required; validation shared between API and demo per [Raw yarn, PVC cones and dyeing](#raw-yarn-pvc-cones-and-dyeing); at least 0.001 kg). `/raw-material?entry=<id>` fetches that authorized record directly when outside the loaded window, opens it, and consumes the query parameter. Stale duplicate-challan and history responses are ignored.

**UI implementation**

- App-owned Tailwind components over Base UI primitives; TanStack Query (server reads and bounded infinite queries), TanStack Virtual (long lists), Zustand (UI state). Remaining register batching and cache gaps live in [backlog.md](backlog.md).
- Local toast, calendar, OTP, and style helpers (`packages/shared` class merge); motion loads with animated sign-in and approval routes; shell and lists use CSS skeletons.
- QR camera decoder loads on scan start, decodes the marked region capped at 640px wide every 120ms, and stops tracks on success, failure, dismiss, background, or unmount (retry and manual entry always available).

#### 11. Infra facts

- **Telegram setup:** [DEPLOY.md](../../DEPLOY.md) Section 3; authority and commands: [Telegram](#telegram) and Section 8.
- **Infra:** one Worker (`app.katariasyntex.workers.dev`, no purchased domain) serving static SPA, Hono API, and R2 `ks-releases` under `/releases/*` (`run_worker_first` on dynamic prefixes). Database: TiDB Cloud Starter ([DEPLOY.md](../../DEPLOY.md) Database setup). File objects stay outside TiDB.

**Bindings & vars**

- `DATABASE_URL`: TiDB MySQL URL (Worker secret)
- `ASSETS`: Worker static assets
- `RELEASES`: R2 release bucket (`/releases/*`)
- `TOTP_ENCRYPTION_KEY`: canonical base64url 32-byte Worker secret (encrypts owner seeds; HKDF derives login-ticket and active-code keys)
- `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `TELEGRAM_ADMIN_ID`, `TELEGRAM_GROUP_ID`: Telegram bot credentials and configured owner/group IDs
- `TURNSTILE_SITE_KEY` / `TURNSTILE_SECRET_KEY`: browser-only sign-in challenge configuration
- `DIAGNOSTICS_DB`: optional separate capped Cloudflare D1 binding for diagnostics
- `STATUS_PROBE_TOKEN`: private bearer token authenticating `GET /api/health/ready`
- `HISTORY_PURGE_ENABLED`: cron physical-purge switch (`"false"` by default in `wrangler.jsonc`)
- `VITE_API_URL`: native build API origin; `VITE_PROXY_TARGET`: development proxy target (default `localhost:3000`)
- SMS bindings are not wired while SMS stays [deferred](#deferred-email-and-sms).

**Provider allowances**

Rechecked: Workers 23 Nov 2026; TiDB 28 Oct 2026; others 27 Oct 2026. Re-verify before any cost claim.

| Service           | Published free allowance                                                                                                                | Source                                                                                                                                              |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Workers           | 100,000 requests per day; 10 ms CPU per request or cron invocation; 50 external subrequests per invocation; 5 cron triggers per account | [Limits](https://developers.cloudflare.com/workers/platform/limits/)                                                                                |
| TiDB Starter Free | Per eligible MySQL instance: 5 GiB row, 5 GiB columnar, 50 million request units per month; no payment method at $0                     | [Pricing](https://www.pingcap.com/tidb-cloud-starter-pricing-details/), [Setup](https://docs.pingcap.com/tidbcloud/create-tidb-cluster-serverless/) |
| R2 Standard       | 10 GB-month storage per month; 1 million Class A and 10 million Class B requests per month; $0 egress                                   | [Pricing](https://developers.cloudflare.com/r2/pricing/)                                                                                            |
| Pingram           | Advertised 100 US-equivalent SMS and 3,000 emails per month (shared-budget terms also say either channel)                               | [Pricing](https://www.pingram.io/pricing)                                                                                                           |

- Allowances are limits, not permanent free guarantees. TiDB limits apply per instance (exceeding throttles or suspends; never enable paid overages). Website D1 limits live in [../web/APP.md](../web/APP.md).
- The `docs` Worker shares the account allowances above. Viewer files are static assets, which Cloudflare serves without running Worker code ([Static assets](https://developers.cloudflare.com/workers/static-assets/)); each link open that fetches challan data is one `docs` Worker request plus one service binding call to the app Worker, and Cloudflare counts that call toward the calling Worker's subrequest allowance and the 32 Worker invocations allowed in one request chain ([Service bindings](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/)).
- R2 usage above allowance is billable (not a hard cap). Owner reports existing R2 use; verify account usage and release budget before deploy ([SECURITY-REVIEW.md](../../SECURITY-REVIEW.md) S16, [backlog.md](backlog.md)).
- Pingram (deferred optional SMS-only sender): owner estimates roughly 10–14 free India SMS per month (shared credit budget with destination-specific per-segment rates; other account use or multi-segment messages reduce remaining count). Use actual remaining provider free credit and verify free-only behavior without paid fallback at setup; never replace or add providers without owner approval.

#### 12. Updates & versioning

- **Single source of truth:** `apps/app/package.json` holds `version` (two numeric parts; bump rule: [AGENTS.md](../../AGENTS.md) Section 4.0.1) and `minAppVersion` (`0.0` = gate off; `gate` fails if `minAppVersion > version`). Electron packaging pads a third zero (`0.64` → `0.64.0`); API headers, manifests, and UI keep two parts.
- **Version floor:** server returns `426 update_required` when `X-App-Version < minAppVersion` (`src/server/lib/version-gate.ts`, `floorAppliesTo` in `packages/shared/src/semver.ts`). Only a live `426` makes an update mandatory; release metadata never carries a floor.
- **Manifest and feeds:** R2 manifest `app/android/latest.json` holds `version`, `releasedAt`, per-platform paths (x64 + arm64 for Windows and Linux), and APK `sha256` and `size`. Download page, app checks, and generated Electron feeds (`latest-linux.yml` x64, `latest-linux-arm64.yml` arm64) read it. Pipeline, signing, and pruning: [DEPLOY.md](../../DEPLOY.md).
- **Planned update signing ($0):** app-owned signed metadata binds version, platform and architecture, path, size, and digest; native updaters verify signature against a bundled public key and verify the downloaded file before installing or launching. Keep signing access separate from R2 credentials. Preserves Android APK signing (does not add OS publisher trust for unsigned desktop installers); first trusted install, rollout, key lifecycle, and enforcement live in [backlog.md](backlog.md).

#### 13. Caching

- **HTTP static (`public/_headers`):** `index.html` and unhashed files `max-age=0, must-revalidate`; hashed `/assets/*` `max-age=31536000, immutable`.
- **HTTP API and releases (`src/server/index.ts`, `src/server/lib/releases.ts`):** `/api/*` `Cache-Control: no-store`; manifests `max-age=60`; versioned artifacts `immutable`.
- **Client caches (`packages/app-core/src/data-caches.ts`):** keyed by account, refetched on mount, and wiped on logout, 401, or account switch (`invalidateDataCaches` + `clearSessionCache`). Cached profile is display-only (never enables offline work). Every cache declares TTL, version key, or explicit wipe event.
- **Register reads:** Masters keeps one cached result per list because master lists are shared across companies. Opening Masters prefetches the sibling lists, and confirmed changes update the register and reference picks. Raw material keeps receipt rows and their stock summaries together in the company cache and refreshes them together in the background.
- **Dye suggestions:** in-memory search results are fresh for 15 minutes and follow the account cache wipe rules above.
- **Store lifetimes:** Companies, parties and quality picks stay in memory across pages and clear on account reset. Job-work lists refetch on visit, company change, refresh, and save (late replies cannot cross company or account boundaries); send tare picks stay in memory per denier per account session, and recently used workers stay in memory per company for the Worker picker. Selection-page history keeps at most 32 opaque transient requests per mounted scope (wiped on commit, reload, or account, permission, company, or form-factor change).
- **TanStack Query contract:** keys include account, permission revision, company, dataset, and query and record identity (`staleTime` 60 seconds, `gcTime` 5 minutes on query defaults). Cancel in-flight and clear private data on logout, 401, account change, or revocation; retire stale permission data on role change. Confirmed saves invalidate affected queries. Overview, Orders, Raw material, Job sends, Received, Masters, and Recycle bin retain at most 5 bidirectional cursor pages (`nextCursor` and `prevCursor`) alongside TanStack Virtual row rendering (`useRegisterWindow`) while preserving scroll position; opened details and deep links fetch individual records directly by ID and load send/arrival form pickers only when a form opens; stop paging at end or while hidden or offline; never persist private data, queue offline mutations, or auto-retry stock writes. History cache entries expire at each change's retention deadline (revalidate restore eligibility on server).
- **Device preference (persists across sign-out, no account data):** `ks-sidebar.v1` stores `open` or `closed` in `src/main/store/shell.ts`. Default behavior is in [design.md](design.md#20-two-presentations).

#### 14. Dev & test

- Root commands: `bun run test` runs every workspace suite (the business app's unit, API and database contracts, plus `packages`, website, docs and status); `bun run test:coverage` writes `apps/app/test-results/unit.xml` and `coverage/lcov.info`. Playwright commands run locally and need the Chromium browser installed for that run: `bun run test:e2e`, `bun run test:all` (every workspace suite, then the browser suite), and in the workspaces `apps/app` `test:e2e`, `test:e2e:headed`, `test:report` and `apps/status` `test:ui`. `apps/app` also has `test:db` for the database contracts alone.

| Layer              | Coverage                                                                                                                                                                                                               | Boundary                                                                                                         |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Unit               | Receipt validation and precision, register search, filter, and sort, update versions, QR input, session cache, account isolation, API transport, reachability, recipes, camera geometry, job-work allocation           | In-memory fixtures and adapter storage across web, Android, and Electron transports                              |
| API                | Hono auth, version floors, malformed JSON, Android CORS, security and cache headers, installer byte ranges                                                                                                             | No live database, OTP sender, or R2 account                                                                      |
| Database contracts | Drizzle and TiDB HTTP driver, stock and history commit and rollback, auth claims, strict rate budgets                                                                                                                  | Scripted driver responses; does not prove live locking or concurrency                                            |
| Browser            | Auth and OTP journeys, receipt create, edit, history, delete, and restore, validation, pending and failed saves, connectivity loss and recovery, masters, devices, job work, navigation, overlays, responsive controls | Chromium at 1440×900, 390×844, 320×740; light and dark, skins, keyboard and focus, reduced motion, enlarged text |

- Browser tests run against secret-free local demo mode with isolated sample API instances per journey, rejecting external requests and uncaught errors (synthetic OTPs, no real messages). Playwright serves the suite from the demo bundle that `apps/app/scripts/demo/serve-ui-test.ts` builds into `apps/app/dist-demo/`, and sets enlarged-text size before boot. `KC_UI_TEST=1` allows that build, which leaves the production `dist/` untouched.
- CI forbids focused tests, allows 1 diagnostic retry (flaky passes still fail), and saves screenshots, traces, and HTML and JUnit reports ([DEPLOY.md](../../DEPLOY.md) Section 4). Bun coverage reflects loaded modules only, never a substitute for business assertions.
- Live TiDB and native acceptance live in [backlog.md](backlog.md); physical Android layout, camera, install, motion, and printing remain `user-verified pending`. Local `workerd` checks `/api/health`, SPA serving, JSON 404s, and migrations. Auth tests follow Section 8 limits (no app daily or monthly SMS quota). Owner QR login requires a second signed-in device entering the waiting screen's last 4 code characters. Development logs (`api*.log`) are gitignored.
