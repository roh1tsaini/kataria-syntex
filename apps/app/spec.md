# Business app reference

## Rebuild status: confirmed areas approved for implementation

- **Implementation authority:** the owner authorized implementing confirmed authentication and clear orders, packing, challans and masters rules while discussion continues. Build confirmed parts now; ask grouped multiple-choice questions only where a missing business rule blocks dependent work, and keep unrelated work moving. Unreviewed sections are not approved. No commit, deployment, live-account setup, or live-data operation is authorized here.
- **Fresh development app:** there is no real business data. No backward compatibility is required for old code, clients, or test records, though this does not authorize deleting test data.
- **Source of intent:** only the confirmed requirements below are the rebuild contract. The rejected specification sits separately under [Unreviewed implementation inventory](#unreviewed-implementation-inventory) and never proves intent.

## Confirmed rebuild requirements

### Reading guide

- **Confirmed:** agreed requirement. **Open:** unresolved decision or detail. **Deferred:** revisit later. **Current code:** verified implementation, which may differ from approved intent.
- Each topic pairs its rules and limits with a Mermaid map; update both together when a rule changes.
- Maps cover decisions agreed so far; screen names, exact stock math, and the full flow are still under discussion. A map does not mean a feature is implemented.
- Jump to: [app structure](#app-structure-and-hosting), [Android permissions](#android-device-permissions), [page workflows](#page-workflows-and-small-popups), [work tabs](#work-tabs-on-wide-layouts), [business scope](#business-scope-and-firms), [weight scanning](#weight-scanning), [haptic feedback](#haptic-feedback), [Kanban and lists](#kanban-lists-and-orders), [Orders](#orders), [masters and change history](#masters-and-change-history), [packing, challans and color recipes](#packing-challans-and-color-recipes), [flexible processing, job work and matching](#flexible-processing-job-work-and-matching), [workspace search](#workspace-search), [staff accounts](#staff-accounts-and-work-permissions), [sign-in and codes](#authentication---staff-otps), [staying signed in](#staying-signed-in-and-staff-access), [owner access](#owner-access-and-recovery), [Telegram](#telegram), [shared documents](#shared-documents), [WhatsApp sharing](#desktop-whatsapp-sharing), [deferred delivery](#deferred-email-and-sms).
- Open questions and gaps: [backlog](backlog.md#rebuild-requirements-discussion-active). UI values: [design](design.md). Operations and secrets: [deployment guide](../../DEPLOY.md).

### App structure and hosting

- **Budget:** $0 upfront and ongoing, including domains. Use free hostnames with no billing setup, paid fallback, or overages. Hosting protects business operations but cannot promise uninterrupted availability.
- **Hosting:** Cloudflare Workers Free in the same account as the public website, in separate projects sharing account allowances. Capacity and provider-limit checks remain **Open** in [backlog.md](backlog.md).
- **Technical layout:** one app Worker serves frontend assets and `/api`, with owner management inside the authenticated app. A separate `docs` Worker at `docs.katariasyntex.workers.dev` serves the shared-link viewer and reads challans from the app Worker only through a private service binding. Links, layout and turn-off rules: [Shared documents](#shared-documents).
- **Business data:** one authoritative TiDB database. Operations require both Cloudflare and TiDB online; no offline stock-write queue. Handle concurrency and uncertain saves explicitly.
- **Other data:** website inquiries live in separate D1 storage per [AGENTS.md](../../AGENTS.md) Section 4.2.
- **Shells:** one shared app for web, Electron (office and remote PCs), and Capacitor Android (phones). Authorized work can run away from the factory. No iOS. Devices are never classified as shared or personal for sign-in.
- **Confirmed: app display name:** the internal business app display name is **Threads**. **Kataria Syntex** remains the business entity and firm name for companies, invoice and challan series, and shared business details.
- **Confirmed: brand font and wordmark:** the brand font is **Comfortaa** (self-hosted Comfortaa Variable) and the wordmark is `threads.` (all lowercase with a period) at bold weight 700 everywhere it paints: the wide open sidebar, the phone drawer header and the signed-out pages. The wide closed rail hides the wordmark entirely and keeps the **Open sidebar** toggle centered at the top of the 60px rail (68px on a coarse pointer or enlarged text). The phone drawer places `threads.` in the header beside the Close circle and the company switcher pill parallel to the Settings circle in the bottom footer. The sidebar open and close carries a lightweight weave animation. Exact tokens, placement and motion: [design.md](design.md).
- **Visual continuity:** keep the current app design, components, tokens, and layouts; no visual redesign is authorized. The confirmed **Threads** name, Comfortaa brand font, `threads.` wordmark and sidebar weave animation are allowed; every other screen, token, and layout stays unchanged.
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

- **Permissions managed:** **Camera** (`camera`, for weighing-scale and device sign-in QR scans) first, then **Install app updates** (`install_packages`, for installing Threads releases directly on the device). Statuses are read on entry and on every return to the foreground (`PermissionsPlugin.kt` via `devicePermissions()` in `platform.ts`).
- **Automatic first-run setup and boot completion:** setup completion is stored per device in `ks-permissions-setup.v1` (with an in-memory fallback if storage is blocked). After sign-in on Android, guided setup opens automatically only when setup has not been completed and at least one required permission is available and not yet granted. First run steps through only missing required permissions, stays open through the summary step once started, and records completion whether staff finish or choose **Skip setup**. If the first status check on boot finds every required permission already granted or unavailable, completion is recorded automatically so a later permission revocation in Android settings never interrupts active work. Initial status-check failures never block work and offer **Try again** and **Continue**.
- **Settings > Permissions and manual guided setup:** Android adds a **Permissions** section (`/settings?section=permissions`, also indexed in universal search) showing live statuses, guidance, direct actions and a **Guided setup** button opening `/permissions/setup`. Launching guided setup manually walks through every permission and records completion only when every required permission is granted or unavailable.
- **Camera behavior and scanners:** `PermissionsPlugin.kt` reports `"unavailable"` when the device lacks camera hardware (`FEATURE_CAMERA_ANY`), skipping camera setup and hiding weight-field **Scan** buttons (`watchCameraAvailability`). While Android's runtime prompt is available (`"prompt"`), the app requests camera access natively; once the prompt is disabled (`"denied"`), it opens the app's Android settings. Tapping **Scan** on a weight field while camera access is `"prompt"` or `"denied"` opens `PermissionPromptSheet` (with **Type instead** returning focus to the weight input) and opens the scanner automatically once granted. Both `WeightScanDialog` and `QrScannerDialog` wait for native camera access before calling `getUserMedia`, show a single camera-access panel until ready, and automatically retry once camera access is granted or staff return from Android settings.
- **Install app updates behavior:** on Android 8 and newer, `install_packages` reports `"prompt"` on a fresh install until Android's Unknown App Sources screen (`ACTION_MANAGE_UNKNOWN_APP_SOURCES`) has been opened at least once (recorded in native `SharedPreferences` `ks_permissions_prefs` under `install_packages_asked`), then `"denied"` while still off and `"granted"` once enabled (devices below Android 8 report `"granted"`). If the per-source settings page cannot open or is restricted, the plugin falls back to the app's Android details settings; returning without granting leaves the settings action available. In **Settings > Updates**, tapping the update action while install access is `"prompt"` or `"denied"` opens `PermissionPromptSheet` before installing (starting the install automatically once granted) alongside an inline **Allow app updates** guidance row whenever an update is ready or after an `install_blocked` result. The blocking `UpdateDialog` also requires install access before applying an update, showing inline settings guidance and clearing stale `install_blocked` copy once allowed.
- **Web and Desktop:** no camera scanning on a PC. Web: scanning appears only at phone widths (below 768 pixels) and uses the browser's camera permission on the secure app address; a wide PC browser window shows no scan action and never requests the camera, even when the computer has one. Desktop: the Electron app denies camera access outright and shows no scan action at any width. Android device permissions appear in a browser only in local `demo` mode when explicitly enabled (`?androidPermissions=1`, remembered for the browser session in `ks-preview-android-permissions`).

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

- **Dedicated work pages:** order entry and details, record details and history, and staff and role edits open as dedicated pages inside the shell when they hold substantial data or controls. Replace the previous page's content without a fullscreen modal, scrim, or focus trap. Keep related sections together without repeating fields or stacking boxes.
- **Masters popup dialogs:** Masters add, edit, view and change history open as popup dialogs (`DialogContent presentation="form"`) over the visible Masters register instead of dedicated work pages. The register stays mounted behind the dialog with its search, filters, sort and scroll preserved; the open dialog is mirrored in the URL, so browser and Android Back close the top dialog first and a reload restores it. Unsaved-changes discard protection, pending-save guards and phone nested row sheets behave exactly as on a dedicated work page. Presentation: [design.md](design.md#masters).
- **Quick controls:** keep register filters, sorting, company switching, page search, calendars, date presets, and ordinary choices in context. Filters apply immediately while the register stays mounted. Long lists scroll and support text search. Dismissing a popup returns focus to its trigger.
- **Phone row sheet:** on phone layouts (below 768 pixels), adding or editing repeating rows inside a work form (order items, party delivery locations, color dye recipes, packing boxes, challan rows, and recipe ingredients) opens a floating bottom sheet island while committed rows show as compact summary cards on the work page. A new phone form starts with no rows: **Add item** opens the sheet on a fresh row, and **Add & next** commits that row and reopens the sheet on another fresh one, so several rows are added without closing the sheet. Every committed row can be removed on a phone, even the last one, back to the empty Add item state. **Cancel**, Close, or Escape discards an unsaved row draft without altering the work page; **Add** or **Save changes** validates that row before committing it to the work page (keeping the sheet open and focusing the first invalid field when validation fails). Wide layouts keep repeating rows inline.
- **Navigation:** every work page shows a clear heading and Back action. Browser and Android Back step back through the current task before leaving its register, preserving search, filters, and scroll while the register remains mounted. Stay in the same shell and wide tab without opening a new tab. A nested page returns to its immediate parent with its draft intact.
- **Save safety:** Back from an entry form with unsaved changes asks **Discard unsaved changes?** before leaving; an unchanged form closes at once. Validation errors and failed requests keep the draft. Pending and uncertain stock saves keep their reconciliation controls and block Back, tab close, company change, and other navigation until resolved. Resizing reflows fields without unmounting the form or controller; a layout change never resubmits a write.
- **Settings exception:** `/settings` opens a large floating window on wide layouts and a full-screen view on phone, sharing saved values and URL navigation. Closing the wide window returns to the retained workspace; direct visits fall back to a permitted page. Detailed staff and role management still opens dedicated work pages outside the window, with Back returning to the retained Settings section and full save-safety protection.
- **Settings wide window layout:** the left rail groups the sections into General (Appearance, Contrast), App & Device (Controls, Updates, and Permissions on Android) and Access & Safety (Connected devices, Security). A Search field at the top of the rail (`/` focuses it) matches individual setting parts across every category, filtered by the signed-in user's capability and owner access, and jumps straight to the matching part. The right column tops the scrolling pane with a `Settings / <Section>` breadcrumb header holding the single section heading and the circular Close button. Phone keeps the full-screen index as separate grouped rounded cards under the same category headings, without the search field. Presentation: [design.md](design.md#settings).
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
  Exception -->|Masters form or history| MasterDialog["Popup dialog over the visible Masters register; URL mirrors the open dialog"]
  Exception -->|Calendar or date presets| Date["Normal field popup or island"]
  Exception -->|Other action| Size{"Does entry, review or browsing need a workspace?"}
  Settings -->|Detailed staff or role task| Page
  Size -->|Yes| Page["Dedicated work page within the same shell or tab"]
  Size -->|No| Popup["Show the quick action or scrollable list in context"]
  Popup --> Dismiss["Dismiss the active layer and return focus"]
  MasterDialog --> Edit["Work with labelled fields and one primary action"]
  Page --> Edit
  Edit -->|"Phone repeating row"| RowSheet["Bottom sheet island: Cancel discards draft; Add or Save validates before committing"]
  RowSheet --> Edit
  Edit --> Save{"Save outcome"}
  Save -->|Confirmed| Return["Return to parent; refresh affected records"]
  Save -->|Rejected| Draft["Keep draft and inline errors"]
  Save -->|Pending or uncertain| Retain["Keep task and controller and original save reference across resizing; prevent destructive navigation"]
  Retain --> Check["Check status or explicitly retry original save"]
  Check --> Save
  Page --> Back["Back returns to immediate parent and retained context"]
  MasterDialog --> Back
```

### Work tabs on wide layouts

- **Confirmed scope:** Chrome-style work tabs on wide PC and web layouts only. Phone layouts and Android (including wide Android screens) keep their single-page navigation with no tab strip. Visual styling, dimensions, and drag-region geometry belong to [design.md](design.md#wide-work-tabs).
- **Title bar and sidebar:** on wide layouts, the work tab strip sits outside the rounded work area panel, directly on the sidebar-tinted outer shell frame and aligned horizontally with the sidebar's top row (never above the sidebar). Directly below the tab strip, the work area sits inside an inset rounded-corner panel whose own crisp top border cleanly separates the tabs from the page below (phone stays full-bleed with no inset frame or work tabs). Closing the sidebar collapses it into a compact icon rail that hides the wordmark and keeps **Open sidebar** centered at the top of the 60px rail (68px on a coarse pointer or enlarged text), plus Search, Workspace and Manage page icons with tooltips, Calculator, Settings, and a compact company switcher icon in the rail footer. Company selection lives in the open sidebar's top row (full name beside **Close sidebar**) and in the collapsed rail footer, never duplicated in the content title bar or a breadcrumb prefix. Page switching stays available via the rail, `+` and search; the full page heading remains below the title bar. Do not copy browser navigation or address controls.
- **Single-page workspace:** split view is removed. Keep one tab row and one visible page with no split actions, grouped tabs, second pane, or resize divider.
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

- **Confirmed scope:** yarn trading and dyeing scope; stock begins from yarn batches, packing, orders, or job work with no separate purchase-stock screen. Covers orders, unified packing, job work (send and receive), delivery/return/custom challans, inward/outward match and analysis, color recipes, and masters. **Current code:** orders, unified packing, job work (send and receive), delivery/return/custom challans, inward/outward match and analysis, color recipes, and masters are implemented locally; migrations are unapplied, and live TiDB and packaged-shell acceptance remain pending. **Deferred:** prices, job-work rates, invoicing, tax calculations, payments, and accounting (revisit only if requested later; optional Tally invoice back-references on challans remain allowed).
- **Own firms:** start with one own firm and offer **Add firm** later; never require multi-firm setup. All firms share the one TiDB database. Auto-select the sole firm without prompting; the company control shows the active firm and switches when multiple exist. **Open:** per-firm boundaries and shared information.
- **Concurrent own firms and real books (Assumption):** two own legal firms (such as `KATARIA SYNTEX` and a sister silk-mills firm) may stay active and bill concurrently from the same premises, each with its own registration details (GSTIN, PAN, address, phone numbers) and separate document series (for example `G-` GST sales and `S-` out-of-state sales, plus delivery, return and custom series). Return and custom books are document types inside a legal firm, never separate companies.
- **Invoice links without pricing (Assumption):** keep rates, job-work rates, tax calculations, and billing out of scope (**Deferred**), while allowing challans to store optional Tally invoice back-references (`G-`, `S-`).

```mermaid
flowchart TB
  Scope["Confirmed scope: orders, unified packing, job work (send and receive), challans (delivery, return, custom), match and analysis, color recipes, masters"] --> NoPurchase["No separate purchase-stock screen"]
  Scope --> Firm["Start with one own firm; select it automatically"]
  Firm --> Add["Add another own firm when needed (or run two active firms from the same premises)"]
  Add --> Books["Return and custom documents stay series inside each legal firm, not separate firms"]
  Scope -.-> Money["Deferred: prices, job-work rates, invoicing, tax and accounting (optional Tally invoice links only)"]
  Add -.-> Boundaries["Open: firm boundaries and shared information"]
```

### Weight scanning

Staff weigh cartons and yarn on digital platform scales with green or red seven-segment displays in kg (for example `18.400`). On a phone, the camera can read that number into a weight field. Reading happens on the device; no picture leaves it. Camera scanning is phone-only: PC web browsers and the Desktop app never offer it.

- **Confirmed: typing stays the default.** Every weight field types exactly as before. A **Scan** action is optional and phone-only: on phone a **Scan weight** button sits inside a bottom strip of any floating sheet that holds weight fields, aimed at the weight field staff focused last (or the sheet's first weight field), and full pages keep a floating **Scan weight** pill just above the keyboard. PC web browsers and the Desktop app show no scan action; staff type the weight there.
- **Confirmed: sheets stay steady while staff type.** A floating sheet stays in place while the field being typed in is already visible above the keyboard; it scrolls its own content first and lifts only the minimum needed to keep the active field clear of the keyboard. Tapping **Scan weight** keeps focus and the keyboard on the weight field, so nothing moves under a finger.
- **Confirmed: a scan only fills the field.** Staff see the value in the field and can change it. Nothing saves by itself; the form's own save and checks apply as usual.
- **Confirmed: wherever staff enter a weight from a scale.** Every such field uses the shared weight input, so a new weight field gets **Scan** by using it:

  | Screen               | Fields with Scan                                     |
  | -------------------- | ---------------------------------------------------- |
  | Packing box          | Gross weight                                         |
  | Challan item         | Gross weight                                         |
  | Tare items (Masters) | Weight per piece and Total measured weight (kg or g) |

- **Not scanned:** a Net worked out from gross minus tare (read-only) and order target kg. These are figures staff decide, not readings from a scale.
- **Live reading:** the screen shows the number as it is read and keeps updating while the scale settles.
- **Lock rule (engineering default):** the same digits in at least 3 reads in a row, spread over at least 300 milliseconds, lock the reading. A different reading starts the count again. Unreadable frames neither count nor restart it, unless more than 1 second passes between matching reads. A lock freezes the picture and shows **Use 18.400 kg** and **Scan again**.
- **Fitting the field:** the value goes in as the display shows it, never rounded. Gram fields get the same weight in grams. A reading the forms would reject (negative, more than 3 decimal places, or above the form's own limit) still fills the field, and the reason shows on the scan screen and under the field so staff correct it there.
- **After Use or Type instead:** the scanner closes and focus returns to the same weight field, so the next field follows as before.
- **Failures:** the scanner says when the reader is still starting; after 4 seconds with no reading it shows **Can't read the display** with tips (move closer, avoid glare, hold steady) and **Type instead**. Blocked, missing, busy or paused cameras and a reader that fails to start each get a plain explanation and a retry where one can help. **Type instead** and Back are always available. The camera stops when the scanner closes, a weight is used, or the app goes to the background.
- **Torch:** offered only when the camera supports it, and off by default because LED displays glare.
- **Shells:** one shared scanner, phone-only. Android: uses the existing `CAMERA` permission, hides **Scan** on devices without camera hardware, and asks for camera access before starting the stream (see [Android: device permissions](#android-device-permissions)). Web: scanning appears only at phone widths (below 768 pixels) on the secure app address, using the browser's camera permission; a wide PC browser window never shows **Scan** or requests the camera, even when the computer has one. Desktop: the Electron app never scans and denies camera access outright. Accuracy on real scales and phones is `user-verified pending`.
- **Haptic feedback:** a locked reading gives a short confirmation pulse, and a reading the form would reject gives a warning pulse instead. This follows the app-wide haptics rule: on by default, and the **Haptic feedback** switch in Settings > Controls turns it off.

```mermaid
flowchart TD
  Field["Weight field: staff type as usual"] --> Gate{"Scan offered? Phone only: Android, or web below 768 pixels"}
  Gate -->|"No: wide PC web or Desktop"| Typed["Typed value; no scan action"]
  Gate -->|Yes| Choice{"Tap Scan weight?"}
  Choice -->|No| Typed
  Choice -->|Yes| Camera["Rear camera + wide guide box"]
  Camera --> Read["Reader runs on the device"]
  Read -->|No reading for 4 seconds| Help["Can't read the display: tips + Type instead"]
  Read --> Live["Live number updates while the scale settles"]
  Live -->|Same digits 3 times over 300 milliseconds| Locked["Locked: Use 18.400 kg or Scan again"]
  Locked --> Pulse["Confirmation pulse on lock; warning pulse if the value does not fit"]
  Pulse -->|Scan again| Live
  Pulse -->|Use| Filled["Field filled, focus back on it; reason shown if the value does not fit"]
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

### Haptic feedback

Short vibration confirms actions on phones. It supplements the visible feedback and never replaces it.

- **Switch:** Settings > Controls holds one **Haptic feedback** switch. The choice is saved on this device (`kataria-haptics.v1`) and defaults to on. Turning it off silences every haptic; turning it on gives one light tap. Hosts without vibration support show a disabled **Unavailable** switch with the hint "Not available in this browser or device."
- **Where it fires:** opening or closing the phone sidebar; Calculator keypad keys (a firmer impact for equals and clear) and copy (confirmation on success, an error buzz on failure); a locked weight scan (confirmation when the reading fits, warning when it does not); a QR scan (confirmation for a sign-in code, warning for an unrecognized code); and notices: success on saves, warning on destructive confirmations, and error on failed saves, validation errors and error alerts.
- **Shells:** Android uses `@capacitor/haptics` under the `VIBRATE` permission. Web and Electron fire `navigator.vibrate` on every host that exposes it, whatever the pointer type; a browser that blocks vibration before the first user interaction stays silent until then, and a host without vibration hardware stays silent. Web vibration pulses exceed typical mobile motor spin-up thresholds (over about 20 ms) so every pulse is perceivable. Haptics are best effort: a device without a vibrator, a blocked permission or a missing plugin never shows an error.
- **Reduced motion:** when supported and reduced motion is active, the Settings hint explains that light taps pause while alerts still vibrate. Routine taps stay silent when the device asks for reduced motion; confirmation and warning pulses still fire because they carry information.

### Kanban, lists and orders

- **Pending-work overview:** Home provides one company-wide pending-work overview with matching Kanban Board and List views across active work stages, sharing authoritative records, permissions, and filters, while full registers keep complete history:
  - **Active orders:** `open` or `in_progress` orders (including overdue orders whose `dueDate` is before today), excluding `completed` and `cancelled` orders.
  - **With job workers:** pending job-work sends, meaning net kg not yet fully received back and not closed by hand.
  - **Available packed stock:** packed boxes still free in the pool, not sent to job work or placed on a challan.
  - **Challans:** challans from the last 30 days.
- **One-tap next-step actions:** Home cards expose direct next-step actions without forcing a fixed order across stages: order cards offer `Pack`, `Send to job worker`, `Make challan` and, with Manage orders, `Change status`; job-work cards offer `Receive back`; packing cards offer `Send to job worker` and `Make challan`. Each opens the relevant prefilled form with no status-only stock mutations.
- **Current code:** `src/main/ui/pages/home.tsx`, `src/main/ui/components/process-overview.tsx` and `src/server/modules/overview.ts` show the four lanes with those card actions on Board and List, each lane paging from the server overview. The Home board has no drag moves yet.
- **Phone view:** below 768px Home shows one list with a section chip row (`All` first, then each active Home column with its count) instead of the Board/List switch; a chip narrows the list to that column and `All` clears it. Wide keeps Board and List.
- **Summary:** the Home summary reports bounded permission-checked batches alongside full-dataset totals, server search, and **See all** links to each owning register: active orders, job-work sends with pending kg and overdue count, available packed boxes and net kg, and recent challans with net kg. Never claim a partially loaded list is complete.
- **Drag, Move, save, and partial moves (`Approved target` for board drag and Move):** each card opens its record's own page or register. Dragging a card (or using **Move** on phone and keyboard across all shells) opens the relevant prefilled form when details are needed; partial or review saves refresh actual state rather than forcing a column move. Orders board drag-and-drop status changes follow [Orders](#orders). Cancelling makes no change; uncertain saves stay unresolved without duplicates or an offline queue.
- **Deferred:** combined card identity across lanes, linked boards, production columns, and stock reservation.

```mermaid
flowchart TB
  Scope["Home: company-wide pending work (Board and List)"] --> Lanes["Active lanes share permissions and search"]
  Lanes --> OrdersCol["Orders: open or in progress, including overdue"]
  Lanes --> JobWorkCol["Job work: pending sends not fully received back and not closed by hand"]
  Lanes --> PackingCol["Packing: available packed boxes not sent to job work or challan"]
  Lanes --> ChallanCol["Challans: last 30 days"]
  OrdersCol --> SeeAll["Each column links via See all to its owning register"]
  JobWorkCol --> SeeAll
  PackingCol --> SeeAll
  ChallanCol --> SeeAll
  Lanes --> NextStep["Card actions (no forced order): Pack, Send to job worker, Make challan, Change status, Receive back"]
  NextStep --> Form["Open prefilled form; cancel makes no change"]
  Form --> Check["Normal server validation, permissions and stock rules"]
  Check -->|Saved| Refresh["Both views refresh from authoritative records"]
  Check -->|Uncertain| Resolve["Keep pending result; reconcile without duplicate writes"]
```

### Orders

- **Scope and status:** Orders (`/orders`, **New order**) record incoming party orders per active company. **Current code:** Order Register and Home overview are implemented locally; migrations are unapplied, and live TiDB and packaged-shell acceptance remain pending.
- **Header:** Party and Order date are required (`YYYY-MM-DD`, defaults today, backdating allowed). Optional Due or Delivery date (`YYYY-MM-DD`) cannot precede Order date.
- **Lines:** a wide form starts with 1 ready inline line, while a new phone form starts with no lines and every item is added through the row sheet (see [Page workflows and small popups](#page-workflows-and-small-popups)); allow 1–100 lines, preserving entered order, and saving requires at least one line. Each requires Denier or quality from Masters. Optional Color (blank = undyed yarn, no fake color record), Target kg (0.001–100,000,000 kg, at most 3 decimals), Target cones (positive safe integer), and Line note (at most 500 characters). Targets are separate approximate customer figures; never convert cones to kg or treat targets as measured stock.
- **Optional context:** Delivery location (from party's Masters locations; defaults to party's default on new orders, clearable or changeable). Notes (at most 1,000 characters) sits directly at the bottom of the Order form.
- **Pickers:** searchable Party, Color, and Denier pickers with inline **+ Add** for users with **Manage masters**. Color order: selected party's colors first, general (no-party) colors next, other parties' colors last (labelled with party name). Inline color creation links to the selected party. Saving adds the `customer` tag to the party if missing.
- **Numbering and duplicate warning:** atomic company sequence assigns `ORD-1`, `ORD-2`, … (never reused on cancel or delete). Warn without blocking when another active non-deleted `open` or `in_progress` order in the same company, party, and order date matches a line's denier and color (including two blank colors), naming that order.
- **Optional downstream links and live progress:** an Order is always optional across Packing, Job Work, and Challans and never blocks direct or stock work. Linking an Order (directly on a form, or via imported boxes or receives) tracks live progress across `Ordered`, `Sent to job worker`, `Received`, `Packed`, and `Dispatched` (see [Order Flow Trace](#flexible-processing-job-work-and-matching)). **Current code:** Packing, Job Work Send and Receive, and Challan forms carry optional order links; order register rows show a progress summary, and the order detail page shows the **Order progress** strip (kg and cones per stage) plus **Linked movements** (packing, job work sent, job work received, challan) that open their records. Stock reservation remains **Open** in [backlog.md](backlog.md).
- **Line lifecycle and overall status:** lines move between `Open`, `In progress`, `Completed`, and `Cancelled` with a status timestamp and optional reason (at most 1,000 characters, for example short or overweight closure like 97 kg versus a 100 kg target). Individual lines and whole orders support manual **Mark in progress**, **Complete**, **Cancel**, and **Reopen**; when some lines are already completed, distinguish cancelling remaining lines from cancelling the whole order. Overall status: `Cancelled` if all lines cancelled; `Completed` if none open or in progress and at least 1 completed; `In progress` if any in-progress or open and closed mixed; `Open` if all open. **Open:** the automatic `Done` (`Completed`) completion trigger remains deferred for later discussion in [backlog.md](backlog.md), while manual status actions stay active.
- **Phone sections:** below 768px the Orders register shows one section chip row instead of the List/Board switch: `All` first, then `Open`, `In progress`, `Completed` and `Cancelled` with their counts. A chip applies the same status filter the Filter sheet applies on wide, so its rows and counts stay true server figures; `All` clears it. The Status field leaves the phone Filter sheet because the chip row owns it.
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
  Save --> Register["Order Register + Home overview; optional downstream links (never blocks direct work)"]
  Register --> Progress["Live trace (direct or via imported boxes/receives): Ordered, Sent to job worker, Received, Packed, Dispatched"]
  Register --> Lifecycle["Manual line and order actions: Mark in progress, Complete, Cancel, Reopen"]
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
  Closed -.-> AutoDone["Open: automatic Done completion trigger (backlog.md)"]
  Access["Owner or granted order permissions; manage includes view"] --> Register
```

### Masters and change history

- **Popup dialogs over the register:** Company, Party, Color, Denier / quality and Tare item add, edit and view forms, and each record's Change history, open as popup dialogs (`DialogContent presentation="form"`) over the visible Masters register rather than full-page replacements. The register stays mounted and visible behind the dialog; the open dialog is mirrored in the URL so browser and Android Back close the top dialog first and a reload restores it. Unsaved-changes discard protection, pending-save guards and phone nested row sheets work the same as on dedicated work pages. Presentation: [design.md](design.md#masters).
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

- **Unified Packing pool:** Packing is one shared screen and one pool of numbered boxes/bori (`Box No.`, never separate job-work versus sales packing screens). Packed boxes can be imported into either **Job Work Send** or **Delivery / Return / Custom Challans** and show clear status (`Available`, `Sent to job worker`, `On challan`, or `Reject`). Packing may optionally link to an **Order** or a **Job Work Receive** (or save standalone). `Lot, shade and denier` stays open at the top of the Packing form by default (rather than collapsed).
- **Packing fields and current behavior:** record the date (with derived financial year `FY YYYY-YY`), optional customer (`customerId`), lot, shade, denier, tare choices and weights, remarks, and boxes with gross weight, cone count and any manual tare or reject note. The server assigns each box a permanent number from a single continuous sequence across firms. Picking a customer tags that party `customer` and sets the default party in the Stickers popup. **Current code:** `src/main/ui/components/packing-form.tsx` creates one traceable packed or reject stock batch per box, offers optional **Order** and **Job work receive** pickers that fill blank customer, lot, denier and shade (or saves standalone), and keeps `Lot, shade and denier` open at the top. The entry details show each box's pool status with the document holding it, and boxes already sent to job work or used on a challan stay locked while unused boxes remain editable. The Packing register filters `Has reject boxes` and counts each entry's rejects.
- **Packing words, tare formula, optional lot and Grade (Assumptions):** use standard weighing labels (**`Cones`**, **`Tare`** / **`Tare Wt.`**, **`Net`** / **`Net Wt.`**) alongside the trade terms **`Carton No.`** / **`Box No.`** and packing units **`Box` / `Carton` / `Bori` / `Bag`** (covering both cartons and 200–504 cone `bori` bales). Default per-box tare uses **`tare = (cones × per-cone weight) + cover weight`** (for example `0.08 kg` per cone plus a variable carton or bag cover around `1.8` to `1.9` kg), keeping manual tare entry (**Enter tare manually**) per box and optional `Net`-only entry when gross and tare are unmeasured. Keep `Lot No.` optional free text (never auto-numbered or used as a stock key; mixed-shade boxes may select `MULTI COLOUR` or a combined shade). Add an optional **`Grade`** (`A`, `B`, `C`, `PDI`, blank by default) on each packed box. Print no standalone "Packing list"; packing outputs the six-up A4 carton stickers and feeds the dispatch report.
- **Packing repeats the batch (owner rule):** a new box starts with the cone count of the box before it, because one lot is packed the same way box after box; staff change the count only when it differs. The device also remembers the last **Tube tare** and **Box tare** picked and starts the next packing entry on them, so the same tube and cover are never re-picked for every batch; both remembered tares clear on account reset. **Save & print stickers** saves the entry and then always opens the **Print stickers** popup for the saved entry, because the owner decided printing waits for the party choice and never runs on its own.
- **Carton stickers (six-up A4, Assumption):** print six plain ruled heavy-frame labels per A4 sheet containing: firm name and financial year, customer/party name (honoring the party's `print name on document` flag), `Carton No.` (with year context), `Lot No.`, `Gross Wt.`, `Tare Wt.`, and `Net Wt.` (in that order), `Denier` (fused denier plus quality name), `Sh.` (shade `code + name` pair), `Cones`, and the exact notice `Please do not mix this lot no. with any other lot no.`.
- **Challans (`Delivery`, `Return`, `Custom`):** record the date (and stored `financialYear`), type, party, delivery location when supplied, and collapsible **References** fields (`Broker` party picker, `Buyer's order number`, `Invoice number`, `HSN code`), remarks and measured item rows. The broker picker filters Parties by `broker` role when any exist (otherwise falling back to all parties), selecting one tags the party accordingly, and choosing a Bill-to party with a `defaultBrokerId` pre-fills Broker when empty. **Pick packed boxes** / stock import and loose/direct weight rows are both allowed on **Delivery** (`DC1`), **Return** (`RT1`) and **Custom** (`CH1`) challans, including ready packed boxes received from a job worker. **Current code:** `src/main/ui/components/challan-form.tsx` reads the same unified pool for all three types and keeps `sourceBatchId` links on picked boxes.
- **Picking packed boxes (owner rule):** a challan offers **Pick packed boxes** beside **Add item**. One checklist lists every available packed box in stock (plus ready packed boxes received from a job worker), leaving out boxes already sent on another challan or to job work and boxes this challan already holds. Confirmed ticks become one whole-box row each, in the same order as the checklist, and the challan's untouched starting row makes way for them. **Add item** stays for loose/direct weight rows.
- **Saving and printing a challan (owner rule):** **Save & print** beside **Save challan** saves the challan and then prints the saved record with its issued number, Original and Duplicate, exactly as **Print** does from the register. The **Challan saved** notice also offers **Print** and **Copy link** for that saved challan, so neither needs a trip back to the register.
- **Real challan layout and dispatch record (Assumptions):** print challans in the **C5 "Reference classic"** layout (two copies side-by-side on A5 landscape for `Original` and `Duplicate`, plus optional `Triplicate`) with exact line columns **`Sr.` | `Box No.` | `Cones` | `Gross Wt.` | `Tare Wt.` | `Net Wt.` | `Denier` | `Color` | `Lot No.`** and totals stack **`Total Box` | `Total Cones` | `Total Gross Wt.` | `Total Tare Wt.` | `Total Net Wt.`**, terms (`1. Please do not mix different lots.`, `2. Subject to Surat jurisdiction.`), firm `GSTIN` and `PAN No.`, repeated document identity on continuation pages, and the **QR code** of the challan's shared link (`shared_document_links`). Respect the per-party **`print name on document`** flag (`NAME JAYGA / NAME NAHI JAYGA`, default enabled) on printed challans and stickers (the Bill-to `party`). Use the **`Date- and party-wise sales challan report`** (grouped register layout showing `Date`, `Ch. No.`, `Party Name`, `Box No.`, `Lot No.`, `Gross Wt.`, `Tare Wt.`, `Net Wt.`, `Denier Name`, `Color Name`, `Remarks`, and `Grand Total`) as the primary internal dispatch record rather than a separate "Dispatch list".
- **Numbering:** delivery, return and custom documents use their own series (`DC1`, `RT1`, `CH1`), and job work sends and receives use `JW1` and `JWR`. Each firm and series uses continuous numbering by default; **Series settings** on `/challans` (`operation_series_settings`) lets `challans.manage` users opt any series, including `JW1`, into an annual **1 April financial-year reset** (`resetOnFinancialYear`), create their own custom numbering series (code, name/heading, type, reset schedule), and set printed **terms per series**. Continuous saves also advance that year's floor in `operation_sequences`, and opening an annual bucket skips already issued numbers in that financial year across active and soft-deleted challans so numbers never collide. The preview (`GET /api/challans/next-number` with `date`) updates for the selected date and series. Save assigns the final number. Each challan keeps its issued number and financial year (`FY YYYY-YY`) through edits, deletion and restoration. Custom series created in Series settings appear as extra choices in the challan form's type picker; picking one fills its type, series code and heading automatically.
- **Printing:** every printed document is generated from a typed view model in the shared bundle and opens the host print dialog on web, desktop and Android, laid out for its paper (challan A5 landscape, stickers A4 portrait, report A4 landscape). Paper uses black ink only, with no background fills, and the trade's shapes: weights with three decimals, challan dates `dd-mm-yy`, report dates `dd-mm-yyyy`, box numbers without the stored `BOX-` prefix (`1596`), and the financial year from the document date (`FY 2026-27`; 1 April starts a new year).
  - **Challans register:** **Print** creates or reuses the challan's shared link QR code and prints Original and Duplicate side by side on one A5 landscape sheet; **Print 3 copies** adds a Triplicate on its own sheet. **Copy link** and **Turn off link** manage the challan's active shared link. The masthead title follows the type (`Delivery Challan`, `Return Challan`, or the custom heading). The firm block, party address, mobile and GSTIN come from Masters. `HSN`, `Broker`, `Buyer's Order No.` and `Invoice No.` print when filled. The series' own terms (set per numbering in **Series settings**) replace the company terms when filled; blank series terms fall back to the company terms, then to the two standard Surat lines. `Total Box` counts each numbered box once and each row sent by weight by its bags. Rows fill each page by measured height and never split; continuation pages repeat the firm, party and number, the totals stack always covers the whole challan, and the page foot shows that page's boxes and net weight.
  - **Long challan text:** Long addresses, terms and remarks carry over to numbered continuation pages for each printed copy.
  - **Sales report:** **Sales report** on the Challans page prints every delivery challan matching the current search and date filter, oldest first, one block per challan with its box rows and a block total, then `Grand Total`. A long block can continue on the next page. The party line names the party when only one appears, otherwise `All parties`. The report is internal, so it always shows party names.
  - **Carton stickers:** **Stickers** on a Packing entry opens a popup whose **Party on stickers** field defaults to the entry's saved customer (falling back to the last picked party for that company in the session); then one sticker prints per packed box, rejects excluded, six to an A4 sheet in box order. Leaving the party empty, or choosing a party whose name must not go on documents, prints a blank party line.
- **Color recipes:** one Color recipes workflow (`src/main/ui/pages/color-recipes.tsx`); `Masters > Color` (`src/main/ui/components/master-fields.tsx`) lists a shade's saved recipes and opens them there (**Open recipe**, **Add recipe**) instead of holding a second editor. Save recipes directly to the shared Color book. Each recipe holds its quality, shade, lab-dip reference, yarn type, bath settings, mixing steps and named ingredients with roles and doses. The batch calculator scales those doses. A new shade creates a Color book entry. If the shared shade changes while a recipe form is open, saving the recipe keeps the newer shade details. If the form also changes the shade, ask the operator to reopen it before saving. Recipes have no stock effect.
- **Recipe header (Assumptions):** a recipe starts with **Denier / quality**, picked from the quality list (with **+ Add**) and saved by its name in `yarnName`, then the **Shade** (Color book pick, shade name and code), then an optional **Lab-dip reference** (free text such as `115/10`) and yarn type. A recipe saved before the quality list keeps its free-text yarn name as a choice. Picking a Color book shade fills an empty quality from the shade's default quality, else from the quality of its last recipe.
- **Doses in percent on weight (Assumptions):** each dye or chemical dose is stored as grams per kg of yarn (`gramsPerKg`). Entry and display default to **% on weight** with three decimals, so `0.500%` is `5 g/kg`. Typing the dye-house card form `0.000.500` reads as `0.500`. A **% on weight / g per kg** switch over the dye list converts every typed dose by moving the decimal point, so nothing is rounded, and the device remembers the last choice. Change history shows doses as % on weight.
- **Changes and recovery:** packing and challans keep before-and-after change history. Editing an issued challan requires a reason. Color book history keeps recipe versions. Deletion goes through the Recycle bin. Packing and delivery changes, deletion and restoration adjust stock in the same transaction as the record. Linked movements can block an action that would duplicate stock, run short or lose its source.
- **Unconfirmed saves:** packing, challan and recipe forms follow [save safety](#page-workflows-and-small-popups). **Check save status** reads the signed-in user's matching save receipt. **Retry original save** resends the original fields with the same reference. A confirmed save refreshes the affected registers. If the server confirms the original save did not go through, the draft becomes editable again.
- **Access:** Manage packing, Manage challans and Send and receive job work grant writes for their workflows. View stock grants reads. Recipe changes require Manage masters.

```mermaid
flowchart TD
  Pack["Unified Packing pool (Box No. status: Available, Sent to job worker, On challan, Reject; Lot, shade and denier open by default)"]
  OrderOpt["Optional Order or Job Work Receive link (or standalone)"] -.-> Pack
  Pack --> Good["Available packed stock + six-up A4 Carton stickers"]
  Pack --> Reject["Reject stock"]
  Good -->|"Import boxes"| JobSend["Job Work Send (Sent tab)"]
  Good -->|"Pick packed boxes"| Challan["Challans: Delivery (DC1), Return (RT1), Custom (CH1)"]
  ReadyJW["Job Work Receive (Already packed cartons)"] -.->|"Direct box import"| Challan
  Loose["Loose or direct weight rows"] --> Challan
  Challan --> Report["Date- and party-wise sales challan report (dispatch record)"]
  Quality["Denier / quality, then shade and lab-dip reference"] --> UnifiedRecipe["One Color recipes page; Masters opens it"]
  Doses["Doses typed in % on weight or g per kg"] -->|"Stored as g per kg"| UnifiedRecipe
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

### Flexible processing, job work and matching

- **Flexible yarn processing and job work:** the typical flow is `Order -> Packing (optional) -> Send to job worker -> Receive from job worker -> Packing -> Sales challan -> Done order`, yet **every link is optional**. Any stage can start standalone: ready stock can go straight to Packing or Sales, a job-work send can start without an order, loose/direct weights can enter Job Work Send or a Challan without Packing first, or job work can be skipped completely.
- **Job Work screen:** one dedicated screen (`/job-work`) with two tabs: **Sent** and **Received**, numbered in their own series (`JW1` for sends, `JWR` for receives).
  - **Sent (outward):** pick a job worker (including `In-house`) and an optional Order, then either import packed boxes from the unified Packing pool or enter loose/direct rows with lot, box, denier, color, bags, cones and gross weight; optional remarks and **Due date**. **Save & print slip** prints the saved send as the shared A5 Job Work Slip, and the send page can print it again. Its page offers **Receive back**, **Print slip**, change history, delete, and **Close send** / **Reopen send**: a closed send stops asking for pending returns and keeps its records.
  - **Optional due date on sends:** a send carries an optional `dueDate` (`YYYY-MM-DD`). Home and Match & Analysis use it for overdue tracking: a pending send whose `dueDate` is before today shows as overdue, and a send with no `dueDate` falls back to the job worker's alert days (default 7 days from the send date). The due date stays editable even when linked receives exist, because it is metadata: editing it never touches the worker or the sent rows that receives credit against.
  - **Received (inward):** pick a job worker and link one or more pending Sends (only sends still pending at that worker are listed), then record good and reject rows with reject reasons and notes. Partial returns, one send split across several shades, and short returns are all expressed by the linked sends and row weights. **Close the linked sends after this receive** closes them in the same save. An **Already packed for sale** switch records finished cartons that get a Box No. and can go straight to a challan; otherwise the receive flows onward to Packing. The receive page offers **Pack** or **Make challan** depending on that switch, plus change history and delete.
- **Match & Analysis screen (`/analysis`; quantities only, no money or rates):** dedicated inward/outward matching view with three tabs, a shared summary strip (pending at job workers with cones, overdue sends, packed stock with ready boxes, unmatched alerts), an **Unmatched and exception alerts** panel (worker balance, overdue send, unmatched receive, unmatched packing, unmatched challan, reject; each opens the record or list it names), search, per-tab sort, and date filters:
  1. **Job Worker Balance:** Sent versus Received good versus Reject per Job Worker, Lot No., Denier and Color, with pending cones/kg, days pending and loss/gain kg and %.
  2. **Order Flow Trace:** `Ordered -> Sent -> Received -> Packed -> Dispatched -> Pending` in kg and cones per order, with the order's party, date and status.
  3. **Packing & Godown Match:** Received versus Final Packed versus Sales Challan Dispatched per lot, denier and shade, with ready packed boxes on the floor, received-not-packed, and a totals ledger (sent to job work, received, packed, on challan).

```mermaid
flowchart TD
  Order["Order (always optional)"] -.->|"Optional link"| Pack["Unified Packing pool (Box No.)"]
  Order -.->|"Optional link"| Send["Job Work: Sent tab (worker or In-house, boxes or loose, optional due date for overdue tracking)"]
  Order -.->|"Optional link"| Challan["Challans: Delivery, Return, Custom"]
  Standalone["Standalone start (ready stock, no order, or skip job work)"] --> Pack
  Standalone --> Send
  Standalone --> Challan
  Pack -->|"Import boxes"| Send
  Pack -->|"Pick packed boxes"| Challan
  Send -->|"Print Job Work Slip; partial or multi-shade return"| Receive["Job Work: Received tab (link pending Sends, good and reject rows, optional close linked sends)"]
  Receive -->|"Normal flow"| Pack
  Receive -->|"Already packed for sale"| Challan
  Pack --> Match["Match & Analysis (quantities only, no money/rates)"]
  Send --> Match
  Receive --> Match
  Challan --> Match
  Order -.-> Match
  Match --> Sub1["1. Job Worker Balance (Sent vs Received, pending kg/cones, days, loss/gain %, rejects)"]
  Match --> Sub2["2. Order Flow Trace (Ordered -> Sent -> Received -> Packed -> Dispatched -> Pending)"]
  Match --> Sub3["3. Packing & Godown Match (Received vs Packed vs Dispatched, floor boxes, alerts)"]
```

### Workspace search

Search is one field over every workspace, with the same words and results on phone and wide layouts. Every result opens the record's own page, and a chip narrows the same words to one workspace.

- **Current code (`SEARCH_CATEGORIES` in `packages/shared/src/search-core.ts`):** chips for `orders`, `packing`, `job_work`, `challans`, `analysis`, `color_recipes`, `masters` and `settings`, with quick actions (`actions`) offered before anything is typed. The server searches `orders`, `packing`, `job_work`, `challans`, `color_recipes` and `masters` (`SERVER_SEARCH_CATEGORIES`); `analysis` offers the **Open Match & Analysis** quick action because the screen has no record list to search, and `settings` is read on the device.
- **Words matched, in any order and any case:** an order's number (with or without `ORD-` and its spacing), party, notes, and line denier or shade; a packing entry's lot, customer, financial year, shade, denier, remarks and box number; a job-work send or receive's number, job worker, order number, worker's challan number, financial year, remarks, and row box number, lot, denier and shade; a challan's number, series (with or without its dashes) and financial year, party, delivery location, broker, buyer's order no., invoice no., custom heading, HSN, remarks, and row box number, lot, denier and shade; a color recipe's shade name, shade code, party, quality, yarn type, lab-dip reference, bath settings, steps and dye or chemical names; a master's name and a color's code; a setting's name and section.
- **Each result line:** the record's name, one muted line of key facts including the date, and a badge where it helps (a status, a box count or an ingredient count). A packing entry or challan opens that entry's page, a job-work send or receive opens its register tab and record, a color recipe opens its shade with the recipe, a master opens its form as a popup dialog over the Masters register, and an order opens its detail.
- **Work permissions decide what can appear:** orders need View orders or Manage orders; packing needs View stock or Manage packing; job work needs View stock or Send and receive job work; challans need View stock or Manage challans; masters and color recipes need View stock or Manage masters; Match & Analysis is offered when any business work permission is held. A workspace without a permitted record is not offered.
- **Range:** results stay inside the active company, newest first, and stop at six per workspace (eight for masters and color recipes). Settings are read on the device without asking the server.

```mermaid
flowchart TD
  Query["Typed words and the chosen chip"] --> Gate{"Work permission"}
  Gate -->|"View or Manage orders"| Orders["Orders"]
  Gate -->|"View stock or Manage packing"| Packing["Packing entries"]
  Gate -->|"View stock or Send and receive job work"| JobWork["Job work sends and receives"]
  Gate -->|"View stock or Manage challans"| Challans["Challans"]
  Gate -->|"Any business work permission"| Match["Match & Analysis page shortcut"]
  Gate -->|"View stock or Manage masters"| Masters["Masters and color recipes"]
  Gate -->|"Always on this device"| Settings["Settings"]
  Orders --> Page["Opens on its own page"]
  Packing --> Page
  JobWork --> Page
  Challans --> Page
  Match --> Page
  Masters --> MasterDialog["Opens as a popup dialog over the Masters register"]
  Settings --> Page
```

### Staff accounts and work permissions

- **Owner-managed:** no public signup or profile-completion flow. Staff registration happens only in Telegram through `/add_staff Name | username | mobile | email or - | role` (email optional, confirmation required); there is no in-app Add staff form. Edit, disable, reactivate, reset, revoke, roles, allowlist and history stay with the owner and explicitly allowed Telegram administrators under [Telegram](#telegram); ordinary work roles cannot. Staff never receive database credentials.
- **Fields:** name, mobile number, and username (email optional). Mobile, username, and supplied email are each unique to one account. Normalize identifiers before checks and lookup; prevent cross-field ambiguity.
- **Role selection:** one reusable work role per staff member; pick an existing role, create and configure one, or select **All work permissions**.
- **Authority boundary:** **All work permissions** grants business work only; account and security administration stays owner-only. The old Admin and Packer model is unreviewed and does not define rebuild roles.
- **Current work-permission catalog:** `View stock`, `View orders`, `Manage orders` (**Add and edit orders**), `Manage masters`, `Manage packing`, `Manage challans`, `Send and receive job work` (`job_work.manage`), `Restore history`. Managing a workflow includes viewing it. Assigned roles can read reference choices needed by their forms; an empty or missing role grants no business access. Restoring a record also requires manage permission for its owning workflow. **All work permissions** selects every current work permission and never account and security administration.
- **Live enforcement:** role assignments and edits apply immediately on the server without signing staff out. Writes recheck current account, session, role version, and required actions inside their transaction. Clients refresh changed access and clear affected caches; stale UI cannot authorize writes. Viewers see details read-only; inline reference creation requires **Manage masters**.
- **Open:** final role names and screen and action permissions with remaining workflows, and changed or reassigned identifiers.

```mermaid
flowchart TB
  Owner["Owner or permitted Telegram admin runs /add_staff in Telegram; no public signup and no in-app Add staff"] --> Fields["Name + unique mobile + unique username; optional unique email; confirmation required"]
  Fields --> Choice{"Choose one work role"}
  Choice --> Existing["Choose existing role"]
  Choice --> New["Add role and configure permissions"]
  Choice --> All["All work permissions"]
  Existing --> Staff["Staff account with assigned work access"]
  New --> Staff
  All --> Staff
  Owner --> Security["Work roles never grant account and security administration; separate Telegram delegation applies"]
  Staff -.-> Detail["Open: exact work permissions, with each screen"]
  Staff --> Work["Stock view; order view and manage; masters; packing; challans; job work; history restore"]
  Work --> Guard["Server rechecks live role and action; missing role grants no business access"]
  Owner --> Edit["Role edits update work access without signing staff out"]
  Work --> UI["View-only details; mutations and reference creation follow assigned actions"]
```

### Authentication - staff OTPs

One sign-in flow serves owner and staff alike on a single login screen.

- **One login screen for everyone:** owner and staff use the same screen with no Owner versus Staff split. One box accepts a username, email or phone number, then one code step. Layout: [design.md](design.md#sign-in-and-downloads).
- **Unified code:** every sign-in uses one 8-digit code, valid 5 minutes, with 5 guesses per request. The app generates the code automatically, with no separate Generate click. Requesting a code grants no access; sign-in consumes the valid code atomically once. Diagnostic logs exclude OTPs and credentials.
- **Identical answers:** staff, owner, unknown and disabled accounts all receive the same generic response, so sign-in never reveals whether an account exists or whether a code was delivered. Ineligible identifiers get an indistinguishable expiring challenge with no code and no delivery.
- **Neutral prompt copy:** user-facing sign-in, code and proof prompts say **Enter code** and **Code**. They never name Telegram or any delivery service; the delivery routing below is a server rule, not screen copy.
- **Delivery routing:** staff codes go to the configured Telegram group and stay visible in the owner's protected in-app code view, which keeps working with the original expiry when group delivery fails. Owner codes and owner step-up proofs go only to the primary owner's private chat with the bot (`TELEGRAM_ADMIN_ID`), never to the group and never to other admins. Email, SMS, and other alternatives are **Deferred**.
- **Owner sign-in factor:** the owner signs in with a personal Telegram code only. No password and no authenticator-app code exists for any account.
- **Staff simplicity:** no staff passwords, passkeys, authenticator apps, biometrics or Windows Hello, permanent device allowlists, or owner per-device approval.
- **Separate requests:** each device request gets its own code labelled with the account and device. Repeating that request reuses its valid code without extending expiry or resetting guesses; a new request on another device does not cancel earlier ones. Signed request proof binds to the requesting installation without introducing device approval.
- **Protected code view:** only the owner can view active staff codes in the app (allowed Telegram admins follow [Telegram](#telegram)). Codes are encrypted at rest with a purpose-separated key derived from the private encryption binding, excluded from diagnostic logs and durable client caches, and removed on use, exhaustion, reset, disable, or expiry. Non-empty code views record a non-secret `staff.codes.reveal` event in management history. The app auto-loads 50-record pages and refreshes every 15 seconds while open.
- **Zero migration:** this rollout reuses the existing tables and columns (`staff_logins`, `qr_logins` and the rest) and changes behavior only. Physical cleanup of the legacy `owner_authenticators` table and `totp_verified_at` columns is deferred until a destructive migration is authorized (open item in [backlog.md](backlog.md#open-decisions)).

| Decision or limit                  | Agreed behavior                                                                                              |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Sign-in screen                     | One screen for owner and staff; one box for username, email or phone                                         |
| Code and guess safeguards          | 8 random digits; 5 minutes validity; 5 guesses per request                                                   |
| Account answers                    | Identical generic response for staff, owner, unknown and disabled accounts                                   |
| Prompt copy                        | **Enter code** / **Code**; never names Telegram or a delivery service on user-facing prompts                 |
| Staff code delivery                | Configured Telegram group + owner protected code view; original expiry survives delivery failure             |
| Owner code delivery                | Primary owner's private chat only (`TELEGRAM_ADMIN_ID`); never the group, never other admins                 |
| Owner sign-in factor               | Personal Telegram code only; no password, no authenticator app                                               |
| OTP validity                       | 5 minutes from generation                                                                                    |
| Repeating the same pending request | Reuse existing valid code; no expiry extension or guess reset                                                |
| Successful use                     | Single-use; consumed atomically                                                                              |
| Expired or invalidated code        | Cannot sign in                                                                                               |
| Generate click or device approval  | None                                                                                                         |
| Delivery now and later             | Telegram group (staff) and owner private chat (owner); email and SMS **Deferred**                            |
| Separate requests and devices      | Independent codes labelled by account and device                                                             |
| Request budgets (implementation)   | 5 new requests per account per 15 minutes; 30 starts and 60 claims per IP per 15 minutes (review pre-launch) |

```mermaid
flowchart TB
  Start["One login screen: username, email or phone in one box"] --> Eligible{"Active account?"}
  Eligible -->|"No: unknown or disabled, same generic answer"| Stop["No code and no delivery; probing costs the same as a real account"]
  Eligible -->|Yes| Pending{"Same pending request has a valid code?"}
  Pending -->|Yes| Reuse["Reuse code; keep its original expiry"]
  Pending -->|No| Generate["Generate 8-digit code automatically; valid 5 minutes; 5 guesses"]
  Reuse --> Route{"Staff or owner account?"}
  Generate --> Route
  Route -->|Staff| Group["Code to the configured Telegram group + owner protected code view"]
  Route -->|Owner| Private["Code only to the primary owner's private chat (TELEGRAM_ADMIN_ID)"]
  Group --> Relay["Owner relays the code to the intended staff member"]
  Private --> Enter["Owner reads the code in the private chat"]
  Relay --> Check{"Correct, unexpired and unused?"}
  Enter --> Check
  Check -->|Yes| Consume["Consume once and create the session atomically"]
  Check -->|No| Retry["Remain signed out; five guesses per request"]
  Consume --> Session["Staff: signed in until revocation. Owner: sliding 30-day session"]
  Copy["Prompts say Enter code and Code; they never name Telegram or a delivery service"] -.-> Start
```

#### Auth implementation inventory - verification in progress

**Current code**: verified source facts, not deployment proof or approval of unfinished behavior. Remaining integration and checks live in [backlog.md](backlog.md).

| Area           | Source state                                                                                                                                                                                                                                   |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Staff identity | Owner-created username, mobile, and optional email, normalized uniqueness and lookup: [staff management](src/server/auth/staff.ts), [identifier parsing](src/server/lib/identifier.ts)                                                         |
| Staff OTP      | Independent automatic request and claim path, encrypted active-code view and reset: [staff login](src/server/auth/staff-login.ts), [routes](src/server/routes/auth-staff-login.ts)                                                             |
| Staff screen   | One login screen for owner and staff: [login form](src/main/ui/components/login-form.tsx), [QR panel](src/main/ui/components/qr-login-panel.tsx); owner code view in Security: [owner code view](src/main/ui/components/staff-login-codes.tsx) |
| Staff sessions | Non-expiring server credentials with live account, role, and revocation checks: [sessions](src/server/auth/session.ts)                                                                                                                         |
| Roles          | Reusable work roles, assignment, and live transactional checks replace Admin and Packer across shared navigation and forms; verification in progress                                                                                           |
| Owner          | Unified sign-in reuses the existing login tables; owner codes go only to the primary owner's private chat. Legacy `owner_authenticators` storage stays untouched until an authorized destructive migration                                     |
| Telegram       | Group commands and buttons call shared staff, role, and access services with transactional confirmations and actor audit; live provider, database, and shell verification pending                                                              |
| Excluded paths | Public staff signup, staff SMS and in-app staff registration are not part of the current auth flow; QR sign-in serves owner and staff alike                                                                                                    |

### Staying signed in and staff access

- **One simple rule:** signed in to an account or signed out. Any supported phone or PC works, with no shared or personal modes, Windows-profile requirements, or device-use selector.
- **Persistent sign-in:** staff sessions do not expire until revoked or disabled; owner sessions slide 30 days and renew on activity. Keep everyone signed in across inactivity, app restarts, and device restarts while stored credentials remain valid and authorized. No idle, daily, weekly, or scheduled sign-out or OTP prompts. Disabling an account or revoking a device or session takes effect immediately on the next request. Credential rotation must be transparent and keep server-side permission and revocation checks.
- **Server-ended session:** a definite 401 on a live session, or on the cached profile read at start, signs the person out and the sign-in page shows the ended-session status notice ([design.md](design.md#sign-in-and-downloads)). A first visit with no stored profile that gets a 401, a sign-out by the person, and a fresh successful sign-in all show no notice.
- **New sign-in:** notify the owner after a successful sign-in on a new device. Code sign-in never requires owner device approval.
- **QR sign-in:** QR login works for owner and staff alike. The waiting device shows a QR code; an already-signed-in device scans it (phone camera) or enters the typed code. Each signed-in user approves only their own new device (`self`), and the configured owner can additionally approve a staff member's named QR request. The approver matches the 4-character suffix the waiting device shows before approving. Presentation: [design.md](design.md#devices-and-approval).
- **Reset access:** signs the staff member out everywhere and invalidates all pending codes while keeping the account active for fresh normal sign-in. Old codes and sessions must not revive.
- **Leaving staff:** disable the account to block access while retaining the person's name on past records and history; never delete or anonymize past work.
- **Separate lifetimes:** the 5-minute code limit applies to completing sign-in, not to the signed-in session.

```mermaid
flowchart TB
  Login["Valid code consumed, or QR claim approved"] --> Signed["Signed in"]
  Signed -->|"Idle, reopen or restart; credentials available"| Signed
  Signed -->|"Staff signs out"| Out["Signed out"]
  Signed -->|"Owner resets access"| Reset["All sessions and pending codes revoked; account active"]
  Reset --> Out
  Out -->|"Normal fresh sign-in"| Signed
  Signed -->|"Owner disables account or revokes a device"| Disabled["Access blocked immediately on the next request"]
  Disabled --> History["Past work keeps the staff name and attribution"]
  Signed --> Notice["New-device success: notify owner"]
  Qr["QR sign-in on a new device"] --> Approve{"Who approves?"}
  Approve -->|"Same account (self)"| Own["Signed-in user approves their own new device"]
  Approve -->|"Configured owner, named staff request"| StaffReq["Owner approves the staff member's request"]
  Own --> Match["Match the 4-character suffix, then approve"]
  StaffReq --> Match
  Match --> Login
```

### Owner access and recovery

- **Owner sign-in:** the owner signs in with a personal Telegram code only. No password and no authenticator-app code exists. Owner codes go only to the primary owner's private chat with the bot (`TELEGRAM_ADMIN_ID`), never to the group and never to other admins.
- **Initial setup:** on an empty database, the primary owner runs `/setup MOBILE` in their private chat with the bot. It creates a pending owner account bound to that mobile and sends a personal Telegram code; no authenticator is enrolled. The command answers only the primary owner's configured Telegram ID and only while the database has no owner account.
- **Sensitive actions:** sensitive owner actions inside the app require a personal Telegram code step-up proof, delivered only to the primary owner's private chat. No authenticator-app code is involved.
- **Sessions:** owner sessions slide 30 days and renew on activity; disabling or revoking takes effect immediately. Shared rule: [Staying signed in and staff access](#staying-signed-in-and-staff-access).
- **No separate recovery flow:** the primary owner's private Telegram chat is the only owner channel. Setup runs only on an empty database; there is no recovery command, no spare method and no offline recovery codes. Owner codes, proofs and setup material never appear in the group or in delegated admin chats.
- **No extra backup chain:** Telegram is the only delivery and control channel; add no other backup service.

```mermaid
flowchart TB
  Empty["Empty database"] --> Setup["Primary owner runs /setup MOBILE in the private bot chat"]
  Setup --> Pending["Pending owner account bound to that mobile"]
  Pending --> Code["Personal Telegram code to the private chat only"]
  Code --> Active["Owner signs in with the code; no authenticator enrolled"]
  SignIn["Owner sign-in later"] --> Code2["Personal Telegram code to the private chat only"]
  Code2 --> Session["Sliding 30-day owner session"]
  Sensitive["Sensitive owner action in the app"] --> Proof["Personal Telegram code step-up proof, private chat only"]
  Proof --> Session
  Guard["Owner codes and proofs never go to the group or other admins"] -.-> Code
  Guard -.-> Code2
  Guard -.-> Proof
```

### Telegram

- **Group scope:** the private group (owner and bot initially; a trusted code reader may be added later) carries staff codes and operational alerts only. Reading messages grants no command authority.
- **Allowed administrators:** explicit numeric Telegram user ID allowlist controlled by the primary owner (never match by changeable username). Allowed admins share staff-account, work-role, code, and log administration through the bot. Only the owner's personal Telegram ID, plus enabled allowlisted admin IDs for their permitted admin actions, can register users or run admin actions in private chat. Ordinary staff roles and group membership grant no bot admin authority.
- **Confirmation and atomic commits:** sensitive Telegram actions require a confirmation button from the same allowed actor in the configured chat. Each confirmation binds to the exact proposed action, lasts 5 minutes, and is single-use. Consumption, domain change, and audit log commit in one transaction, so duplicate confirmations never repeat a change, and cancellation, expiry, or removed admin access grants no authority. Failure to deliver or edit the completion message never rolls back or replays a committed change; check the app or management history before retrying.
- **Owner private boundary:** only the primary owner's configured Telegram ID (`TELEGRAM_ADMIN_ID`) receives owner codes, owner step-up proofs and owner setup, and only in their private chat. Never expose owner codes, proofs or setup material to the group or delegated admins.
- **Staff codes:** staff codes go to the private group with identical expiry and single-use rules as the owner's protected code view.
- **Scope and stock boundary:** full staff, role, access, OTP, and diagnostics administration via slash commands and interactive buttons, calling the same authorized server operations as the app. Stock creation, editing, and cancellation stay in the app; no Telegram stock writes. Telegram is not assumed immune to compromise and cannot restore offline Cloudflare or TiDB services.
- **Management audit:** record action, target, time, and actual app or Telegram actor in the same transaction as every staff, role, reset, device-revocation, bot-allowlist, owner code or setup issue, or non-empty staff code reveal action. Never fabricate an owner session or owner proof for bot actions. Audit and diagnostic logs exclude OTPs, passwords, secrets, and confirmation payloads; alerts never block stock operations.
- **Temporary confirmations:** store transient proposal bodies separately from retained audit records. Cleanup deletes at most 100 expired bodies per run after expiry + 15 minutes; delayed webhooks cannot revive expired confirmations. Creating a proposal or removing an admin locks admin authority, and removing an admin cancels their pending confirmations so re-adding them never revives old approvals.
- **Webhook and resource limits:** check a cryptographically random 32–256-character secret (`[A-Za-z0-9_-]`) before parsing JSON. Require an authorized chat (the configured group or the primary owner's private chat) and safe numeric actor IDs. Messages and callback originals must be at most 5 minutes old (expired buttons ask for `/help`; this never signs staff out). Bounds: command arguments at most 4,096 characters and at most 12 `|` fields; confirmation payload at most 8 KiB; callback data at most 64 UTF-8 bytes; best-effort per-actor shield of 60 requests per minute (not a cross-isolate quota or auth boundary); bot pages show 10 records with **More** (owner app auto-loads 50); provider requests time out after 5 seconds without blind retries.

```mermaid
flowchart TB
  StaffOTP["Staff sign-in code"] --> Group["Private group: owner + bot initially; staff codes and operational alerts only"]
  Alerts["Operational alerts and sanitized diagnostics"] --> Group
  Group --> Reader["Owner relays the same valid code; trusted reader possible later"]
  OwnerOTP["Owner codes and owner step-up proofs"] --> Private["Primary owner's private chat only (TELEGRAM_ADMIN_ID); never the group, never other admins"]
  Owner["Primary owner + explicitly allowed Telegram administrator IDs"] --> Commands["Slash commands + interactive controls"]
  Commands --> Admin["Create and manage staff, roles, reset or revoke access and diagnostics"]
  Admin --> Core["Same authorized server operations as the app"]
  Group -.-> Guard["Group reader is not automatically a commander"]
  Commands --> Confirm["Sensitive changes: same actor and chat; exact action; five-minute, single-use confirmation"]
  Private --> Setup["Owner setup (/setup on an empty database) and step-up proofs stay in the private chat"]
  Confirm --> Core
  Confirm --> Commit["Recheck current administrator access; consume and change atomically"]
  Commit --> Audit["Commit action, target, and time with actual app or Telegram actor; no credentials"]
  Confirm --> Expiry["Remove at most 100 expired proposal bodies per maintenance run, after 15 extra minutes; audit stays"]
  App["App work screens"] --> Stock["Stock create, edit, and cancel stays here"]
```

#### Bot commands and controls

Send any slash command alone for its field guide. `USER` accepts username, mobile, email, or account ID; roles accept name or ID. Separate fields with `|` (escape literal pipe as `\|`). Normalization matches the app; `-` omits or removes optional email.

| Job                                                              | Command format                                                                                                   |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Menu, availability, and identity                                 | `/help`, `/start`, `/status`, `/whoami`                                                                          |
| Find staff                                                       | `/staff` or `/staff USER`                                                                                        |
| Create staff (Telegram-only registration; confirmation required) | `/add_staff Name \| username \| mobile \| email or - \| role`                                                    |
| Edit staff                                                       | `/edit_staff USER \| name=Name \| username=Username \| mobile=Mobile \| email=- \| role=Role` (changes only)     |
| Assign a role                                                    | `/assign_role USER \| Role`                                                                                      |
| Disable, reactivate, or reset                                    | `/disable_staff USER`, `/enable_staff USER`, `/reset_staff USER` (reset keeps account status)                    |
| Devices                                                          | `/devices USER`, `/revoke_device USER \| Device ID` (interactive selection also available)                       |
| Reusable roles                                                   | `/roles`, `/add_role Name \| all`, `/edit_role Role \| name=New name \| permissions=view,orders` (changes only)  |
| Staff codes                                                      | `/codes`, `/code USER` (staff codes; request and device and original expiry)                                     |
| Diagnostics and audit                                            | `/logs` (sanitized failures); `/events` (successful management changes)                                          |
| Bot administrators (primary owner only)                          | `/admins`, `/allow NUMERIC_ID`, `/remove_admin NUMERIC_ID` (replying `/allow` to a group message picks their ID) |
| Owner setup (private primary-owner chat, empty database only)    | `/setup MOBILE` (creates a pending owner and sends a personal Telegram code; no authenticator)                   |

Role permission aliases: `view` (stock viewing), `orders_view` (order viewing), `orders` (order management), `masters` (masters management), `packing` (packing management), `challans` (challan management), `restore` (history restore). `all` selects every work permission; `none` grants none; neither grants account and security administration. Role edits affect every assigned staff member. Inline buttons cover navigation, selection, activation, reset, revocation, permission edits, confirm or cancel, refresh, and paging; text commands handle field entry with no extra bot framework.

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

Owner decisions: challans are shared for now (other documents may follow later), live challan data, links work until revoked, and link holders see exactly what the printed challan shows.

#### What is shared

- **Documents:** saved operation challans (`operation_records` with `kind = "challan"`, covering Delivery, Return and Custom series). Excel and other documents stay **Open** in [backlog.md](backlog.md#open-decisions).
- **Content:** exactly the printed challan, built by the same shared layout (`deliveryChallanHtml` two-up A5 landscape for operation challans). When an operation challan's Bill-to party has `printNameOnDocument` turned off, the app Worker removes that hidden party name (and hidden Bill-to contact lines) before answering. Nothing beyond the paper copy is exposed: no prices, internal edit reasons, internal database IDs or stock lineage.
- **Live data:** the link always shows the challan as it is now. Amendments appear on the next open. A cancelled or deleted challan shows "This challan is no longer available" and nothing else.
- **Layout choice:** for operation challans, the viewer shows the fixed two-up A5 landscape paper alongside the phone Details view and Zoom controls.

#### Links and QR codes

- **One active link per challan.** It is made the first time staff print the challan or press **Copy link**, and is reused after that.
- **Printed QR:** every printed challan carries a QR code of its link. If the link cannot be made (for example, the connection drops), the challan still prints without a QR code and a toast explains why.
- **Lifetime:** a link works until it is turned off. There is no expiry date, so old paper copies keep working.
- **Turn off and replace:** staff with `challans.manage` can turn a link off. The old link and its printed QR stop working at once; the next print or **Copy link** makes a new link.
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
  Live --> View["View, zoom, print or save as PDF"]
```

```mermaid
flowchart LR
  Active["Link active"] -->|"Staff turn it off"| Off["Old link and printed QR stop working"]
  Off -->|"Next print or Copy link"| New["New link and new QR"]
  New --> Active
```

### Desktop: WhatsApp sharing

- **Scope:** Desktop wide layouts only (Electron on Windows, macOS and Linux), by the owner's decision. Web, Android, and desktop windows narrowed to phone layout (where work tabs do not exist) show no **Share on WhatsApp** action and never show a WhatsApp tab. Pages ask the platform adapter for the capability and never detect the shell.
- **Dedicated work tab:** **Share on WhatsApp** beside **Print challan** on a saved challan turns it into an A5 PDF and opens or selects a single dedicated **WhatsApp** tab in the main Electron window's work-tab strip, keeping the originating work tab intact. Later shares reuse that same WhatsApp tab without creating duplicates. An explicit share opens the WhatsApp tab even when the `+` picker is disabled at its width limit; WhatsApp never appears in the `+` picker. The tab supports regular switching, closing, and reordering in the strip; switching to another tab (or opening Settings, Search, or an app menu or dialog) leaves the WhatsApp sessions and queued files waiting until staff return. Its in-tab toolbar below the tab strip holds the saved-account switcher pill (with an active-account status indicator), a waiting-challan indicator when files wait on another account, and **Reload** (presentation in [design.md](design.md#whatsapp-tab)). While WhatsApp has focus, `Ctrl/Cmd K` (search) and `Ctrl/Cmd ,` (Settings) forward to the business app while WhatsApp keeps `Ctrl/Cmd B` for bold text.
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
- **Cleanup:** files sit in a private temporary folder for each share, with readable names such as `Challan DC1-12.pdf`. Switching away to another work tab or another saved WhatsApp account keeps waiting files intact (bound to their original account). Files are deleted 10 minutes after attaching (WhatsApp may still be reading them while it uploads), when staff dismiss the files, when a new share replaces them, when the bound account is forgotten or removed, when the WhatsApp tab closes, when the workspace resets (reload, sign-out, account, firm, permission, or form-factor change), when the app quits, and at the next app start.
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
  Challan["Saved challan: Share on WhatsApp (Desktop wide layout only)"] --> Make["App makes the challan PDF bound to the active WhatsApp account"]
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

- **Deferred:** email, SMS, and other delivery options remain deferred; staff codes go to the configured Telegram group and owner codes to the primary owner's private chat. Do not provision or wire providers yet.
- **Selected candidates:** Brevo and Mailjet (managed API email) and Pingram (optional SMS). All other researched email, SMS, and WhatsApp candidates are rejected; sign-in codes are never delivered through WhatsApp. Sharing documents from the desktop app is a separate feature: [Desktop: WhatsApp sharing](#desktop-whatsapp-sharing).
- **No domain ($0):** Gmail or Outlook mailbox OAuth and SMTP sending is rejected. Verified Gmail From identity is distinct from Gmail delivery, but no-domain sender eligibility and priority and failover remain **Open** (neither Brevo nor Mailjet is verified to offer a permanent provider-owned visible sender address). Keep owner-relayed codes available as fallback.
- **Provider eligibility:** established (more than 2 years old) with recurring free allowances and no card, billing setup, trials, paid fallback, or overages (free terms are never permanent guarantees; evidence lives in [backlog.md](backlog.md)).
- **Future routing:** resolve the active owner-created account from the typed identifier, prefer its stored email, otherwise send SMS to its stored mobile within actual free credit, with no per-send owner approval or client-chosen recipient. **Open:** fallback when email is rejected, delayed, or uncertain.
- **SMS limits:** actual provider free credit governs sending (owner's 10–15 monthly India SMS estimate is a planning input, not a verified quota). Verify India delivery, remaining credit, and free-only enforcement at setup; enforce duplicate suppression, abuse controls, and cooldowns with zero billable fallback.
- **Adapter boundary:** one minimal HTTP adapter per provider plus one wiring point; no provider SDK tree or notification framework. Credentials, timeouts, and response normalization stay in adapters; OTP generation, verification, expiry, single use, permissions, routing, and budgets stay app-owned.

```mermaid
flowchart TB
  Current["Now: Telegram group for staff codes; primary owner private chat for owner codes"]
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

- **Confirmed so far:** topics and maps above, including numerical OTP limits, the bounded current-code inventory, and the confirmed process and UX rules: no separate purchase-stock screen or hardcoded flow, pending-only Home overview with one-tap next steps, optional Order links with live progress trace, unified Packing pool with `Lot, shade and denier` open by default, packed-box import on Delivery/Return/Custom challans, one Color recipes workflow, and the Job Work (`Sent` and `Received`) and quantity-only Match & Analysis (`Job Worker Balance`, `Order Flow Trace`, `Packing & Godown Match`) screens.
- **Open:** Order automatic `Done` completion trigger, stock reservation, statutory challan details and copy counts, remaining reports and printing details, screen and permission inventory, concurrency and uncertain saves, free-tier capacity, operations, and launch acceptance ([backlog](backlog.md#rebuild-requirements-discussion-active)).
- **Deferred:** email and SMS delivery, shared-document details, monetary features (prices, job-work rates, invoicing, tax, and accounting unless later requested), and parked processing exceptions.

## Unreviewed implementation inventory

These sections keep the implementation inventory for review. Confirmed requirements above always win on any conflict.

### Ownership

- Part 1: unreviewed business inventory awaiting owner reconfirmation.
- Part 2: technical behavior and implementation inventory (verify claims against code; gaps live in [backlog.md](backlog.md)). Section numbers 1–14 belong to Part 2.
- UI values: [design.md](design.md). Operations, CI, secrets, and backups: [DEPLOY.md](../../DEPLOY.md). Planned work and open decisions: [backlog.md](backlog.md).

### Part 1 - Business

#### Overview

- Hosting, shells and scope are governed by [App structure and hosting](#app-structure-and-hosting) and [Business scope and firms](#business-scope-and-firms).
- Real-practice business profile: textured filament polyester (`300 LICHI`, `300 CATONIC`, `255 NEPS`), spun polyester (`2/40 SPUN`, `40/1 SPUN`, `3/20 SPUN`), and jari (`75`, `100`, `150`, `.80 FLORA`) traded and dyed; English UI with Hindi/Devanagari colour aliases where needed; retain years of records, transactions, and lineage in one database.

#### Navigation

- General: Home and Settings. The sidebar's Manage group holds Masters, Recycle bin and Settings, in the wide sidebar and the phone drawer alike; Recycle bin appears for users with restore permission. Connected devices lives inside Settings under Access & Safety (`/settings?section=devices`) and lists your own signed-in sessions with per-device revocation; the owner-only per-staff member Devices view stays inside Security under Staff. `/devices` redirects to `/settings?section=devices`. Settings holds only its own sections and never links out to the sidebar's pages.
- Operations: Home (the process overview), Orders, Packing (`/packing`, outputting six-up carton stickers rather than a separate Packing list), Job work (`/job-work`), Challans (`/challans`), Match & Analysis (`/analysis`), Color recipes (`/color-recipes`), and Reports (including the Date- and party-wise sales challan report as the dispatch record).
- Focused registers with a Board start on List and remember the last choice for each register on this device. A view specified in a link takes precedence.
- Masters: Companies, Parties, Color book, Denier/quality list, Tare items.
- Searchable master pickers filter as you type and offer a named **+ Add** (name only, rest filled in Masters); typing alone never creates a record. Exception: Owner accepts existing companies and parties only. Presentation: [design.md](design.md) Section 4. Screen order and gaps: [backlog.md](backlog.md).

```mermaid
flowchart LR
  Sidebar --> Home["Home and process board"]
  Sidebar --> Orders
  Sidebar --> Packing["Packing and stickers"]
  Sidebar --> JobWork["Job work"]
  Sidebar --> Challans
  Sidebar --> Analysis["Match & Analysis"]
  Sidebar --> Recipes["Color recipes"]
  Sidebar --> Masters
  Sidebar --> Reports["Dispatch report"]
  Sidebar --> Settings
  Settings --> Devices["Connected devices (Access & Safety)"]
  Sidebar --> Bin["Recycle bin (with restore permission)"]
```

#### Masters management

- Confirmed no-change save rule: [Masters and change history](#masters-and-change-history).
- `/masters` manages Companies, Parties, Color book, Denier/quality, and Tare items with search, alphabetical sort, auto-loading on scroll, create and edit, trim/case-folded duplicate protection, and retained version history with restore.
- Company details: name, address, multiple phone numbers (`phones`), email, website, GST number (`gstin`), PAN number (`pan`), and active document/invoice series with optional 1 April financial-year reset (`resetOnFinancialYear`). Challan terms are no longer edited here; they live per numbering series in **Series settings** on `/challans`. The `mobile` field serves as the first phone number.
- Party details: `shortCode` (used on reports), tags (`supplier`, `customer`, `job worker`, `broker`), `city`, `state`, `printNameOnDocument` (`NAME JAYGA / NAME NAHI JAYGA`, default true), optional default broker, delivery locations (one default when any exist), and optional job-worker short code, capacity (`cones`), and alert days. Built-in `In-house` keeps its fixed name, identity and job-worker tag.
- Denier/quality: fused display name (`300 LICHI`, `2/40 SPUN`) plus structured `family` (`filament_dty`, `spun`, `jari`, `other`), `denierOrCount`, optional `ply` (`2/40`, `40/1`, `3/20`, omitted for filament deniers), `qualityName`, `hsnCode` (`54023300`, `55092100`, `998821`, etc.), `tubeColor` (nose colour ring/dot), and normalized search aliases (`2/40`, `2-40`, `40/1`, `40s`, `300D LICHI`).
- Color book: three shade systems (`RAJ card`, `block code`, `customer_name` / `lab_dip`), storing `code` and `name` separately while displaying and searching the pair together (`1152 COFFEE`, `OFF WHITE -8012`, `SRE-101`), optional RAJ base and depth/tone (`LL`, `L`, base, `D`, `DD` alongside `isDark`), optional default quality (`defaultQualityId`), and spelling/Devanagari aliases (`लाल`, `MEHNDI`/`MEHANDI`). Names may repeat across parties; party is optional; each color holds multiple recipes headed by `Quality + Shade` with optional `labDipRef`, defaulting recipe entry to `% on weight` (`% o.w.f.`, 3 decimals) with a `g/kg` toggle, minutes, Celsius, and dye short-name aliases. Editing a recipe advances its version; restoring a color advances changed recipe versions instead of reusing old version numbers.
- Tare items: `tube` / `cone` (with `PVC` / `paper` material flag), `box` / `carton`, and `bag` / `cover`, stored in grams and entered in kg by default with a grams switch; average helper divides total weight by piece count; tare formula helper computes `(cones × per-cone weight) + cover weight` (for example `0.08 kg` per cone plus variable ~`1.85 kg` carton/bag cover). Name-only items stay unweighed until completed; inactive or unweighed items never supply automatic tare.
- Renaming a master updates pickers without altering saved denier text or stock quantities. Master writes and snapshots commit together. Deletion remains **Open** in [backlog.md](backlog.md).

#### Auth

- Staff OTPs and sessions: [Authentication - staff OTPs](#authentication---staff-otps) and [Staying signed in and staff access](#staying-signed-in-and-staff-access). Owner auth inventory: Section 8.

#### Roles and permissions

- Staff roles follow [Staff accounts and work permissions](#staff-accounts-and-work-permissions) (reusable work roles replace Admin and Packer).
- Unreviewed inventory retained for reference: Super Admin is bound via verified owner setup (never first anonymous signup) and protected against deletion, disabling, or role removal that leaves no Super Admin. The Packer role had packing-only access across all companies with no per-packer company assignment (further company-model changes deferred in [backlog.md](backlog.md)); Admin and challan roles could assemble packing entries into a challan.

#### History and recycle bin

- Confirmed no-change master-save rule: [Masters and change history](#masters-and-change-history).
- Every change appends a version; snapshots and comparison evidence expire after a rolling 30 days and are permanently deleted. Expired versions are hidden from UI and API immediately even before physical cleanup; no archive retains expired baselines.
- **History** shows who changed what and when with before-and-after comparison ([design.md](design.md) Section 4). Restoring requires current permissions and stock validation and creates a new higher version (version numbers never reset or reuse).
- Expiry applies only to change snapshots, never to current records, stock entries, completed transactions, movement lineage, or current recipes.
- Deleting soft-deletes to one cross-company **Recycle bin** (`deleted_at`). Every row names the company the record belonged to, and shared records such as color recipes show no company. Deleting a stock entry removes its stock; restoring returns it to its original company with its original number. Sequences and duplicate warnings ignore binned records. The bin is restore-only (no manual purge); ordinary binned records purge permanently after 30 days.
- Data: `history(id, entity, record_id, version, data, user_id, at, kind)` (`create`, `edit`, `delete`, `restore`). Rollout and backfill gates live in [backlog.md](backlog.md) and [DEPLOY.md](../../DEPLOY.md).

#### Companies

- Per company (own legal firm): name, address, multiple phone numbers (`phones`), email, website, GST number (`gstin`), PAN number (`pan`), document/invoice series, and stock (`+ Add company` from the switcher opens the full Company details form). Challan terms moved out of the Company form into per-series terms in **Series settings** on `/challans`; the stored company `terms` column remains as the fallback when a series has no terms of its own. The `mobile` field serves as the first phone number. Two active own firms may bill concurrently from the same premises (`KATARIA SYNTEX` on `G-`, sister firm on `S-`). Return and custom documents are series within a firm, never separate companies.
- Shared across companies: parties, color book, tare items, denier/quality list, and dye aliases.
- Data: `companies(id, name, address, phones, email, website, gstin, pan, mobile, terms)`.

#### Parties (one list)

- One list for suppliers, customers, brokers/agents, and job workers with preset (`supplier`, `customer`, `job worker`, `broker`) and custom tags; also auto-tagged on first purchase or delivery.
- Fields: name, `shortCode`, tags, address, city, state, GSTIN, mobile, `printNameOnDocument` (`NAME JAYGA / NAME NAHI JAYGA`, default true), default broker; multiple delivery locations with one default; job-worker short code, dye-batch capacity (cones), and pending alert days; built-in `In-house` worker with its own capacity.
- Data: `parties(id, name, short_code, tags, address, city, state, gstin, mobile, print_name_on_document, default_broker_id)`, `locations(id, party_id, name, address, is_default)`, `job_workers(party_id, short_code, capacity_cones, alert_days)`.

#### Stock model

- Unit of stock is a batch: optional lot no, owner (one of our companies or any party), holder (our factory, job worker, or in transit), stage, denier/quality, color, cones, kg, parent links.
- Supplier delivers; owner owns; holder stores or processes. Party-owned stock is processed and returned, never sold by us. **Change owner** records ownership transfer with history.
- Packing and challans link parent to child stock for batch **History**.
- Data: `batches(id, lot_no, company_id, owner_id, holder_id, stage, denier, color_id, cones, kg)`, `movements(id, type, from_batch, to_batch, kg, cones, by, at)`, `links(parent_id, child_id, share)`.

#### Denier/quality list

- Managed list shared across companies (`300 LICHI`, `300 CATONIC`, `255 NEPS`, `2/40 SPUN`, `40/1 SPUN`, `3/20 SPUN`, `75/100/150` jari), carrying fused `name`, `family`, `denierOrCount`, optional `ply`, `qualityName`, `hsnCode`, `tubeColor` (nose colour), and normalized search aliases. Reject canonical spelling duplicates (trim/case-folded, with `2-40` = `2/40` = `2x40`, `40s` = `40/1`, and `300D` = `300`).
- Data: `qualities(id, name, family, denier_or_count, ply, quality_name, hsn_code, tube_color, aliases)`.

#### Packing (packer screen)

- Header: date (auto), optional lot, color (`code + name` or `MULTI COLOUR`), denier (from batch), tube type, cover/box/bag type (last used remembered), packing unit (`Box` / `Carton` / `Bori` / `Bag`). Rows: `Carton No.` / `Box No.` (auto with FY context), `Gross Wt.`, `Cones`, `Tare Wt.` (calculated via `(cones × tube wt) + cover wt` or manual override via **Enter tare manually**), `Net Wt.` (auto from Gross minus Tare, or direct `Net` entry), optional `Grade` (`A`, `B`, `C`, `PDI`, blank by default), and optional reject note.
- Entries wait as `"packed, waiting for challan"`. Partial boxes and mixing leftovers across lots are valid (no fixed carton size or fixed tare). Two lots in one box share the box no across two lines. Packing rejects keep source links in reject stock. Outputs six-up A4 heavy-frame carton stickers with the exact line `Please do not mix this lot no. with any other lot no.` (no standalone Packing list document).
- Data: `boxes(id, box_no, financial_year, company_id, batch_id, lot_no, grade, unit_kind, gross, tare, cones, net, packed_by, packed_at, challan_id, status)`.
- See [Packing, challans and color recipes](#packing-challans-and-color-recipes) for the register behavior.

#### Tare items

- Tare items: `tube` (with `PVC` / `paper` material flag), `box` / `carton`, `bag` / `cover`; name and weight per piece (`0.08 kg` cone and variable ~`1.85 kg` carton/bag cover, kg default with grams switch and average-of-N helper). Last pick remembered per stage and denier; formula helper `(cones × tube wt) + cover wt` plus manual tare override allowed.
- Data: `tare_items(id, type, material, name, grams, active)`.

#### Challans

- Types: delivery (`DC`), outbound return (`RT`, for goods returned to party, sample, or not-for-sale), and custom, each with heading text, series code, financial-year display (`FY YYYY-YY`), optional 1 April reset (`resetOnFinancialYear`), direction, item type (`yarn` or `other`), columns, stock effect, and copies. Firm name stays constant; heading shows the type; party name obeys `printNameOnDocument`.
- Fields: date, number + FY, my company, Bill-to party, delivery location, `Broker`, `Buyer's Order No.`, optional Tally `Invoice No.` link, optional HSN, non-tare deduction note, remarks, and QR code of the shared link.
- C5 "Reference classic" print layout: two-up side-by-side A5 landscape (`Original` and `Duplicate`, plus optional `Triplicate`); columns left-to-right `Sr.`, `Box No.`, `Cones`, `Gross Wt.`, `Tare Wt.`, `Net Wt.`, `Denier`, `Color` (`code + name`), `Lot No.`; totals stack `Total Box`, `Total Cones`, `Total Gross Wt.`, `Total Tare Wt.`, `Total Net Wt.`; footer `GSTIN`, `PAN No.`, `Remarks`, terms, signatures, repeated identity and separate page totals on continuation pages.
- Local deliveries and out-of-state dispatches attach the **Date- and party-wise sales challan report** as the internal dispatch record.
- Data: `challan_types(id, heading, series, reset_fy, direction, columns, stock_effect)`, `challans(id, company_id, type_id, number, financial_year, date, party_id, location_id, broker_id, buyer_po, invoice_ref, remarks, status)`, `challan_rows(id, challan_id, box_id, lot_no, denier, color_id, cones, gross, tare, net, bags)`.
- See [Packing, challans and color recipes](#packing-challans-and-color-recipes) for the register behavior.

#### Orders and kanban

- Confirmed order entry, status lifecycle, and overview board behavior live in [Orders](#orders) and [Kanban, lists and orders](#kanban-lists-and-orders).
- Unreviewed future and inventory items: on order create, check matching stock and reserve chosen sources (never auto oldest-first); progress bar in kg; partial delivery (for example, 95 of 100 kg); cancel or edit releases reservations; `order_batches(order_id, batch_id, kg)`. Card fields remain **Open** in [backlog.md](backlog.md).

#### Color book (with recipes)

- Fields: `name`, `code`, `shadeSystem` (`raj_card`, `block_code`, `customer_name`, `lab_dip`), `depth` (`LL`, `L`, `medium`, `D`, `DD`, auto-derived with base number from typed RAJ codes), `isDark`, `party` (optional), `defaultQualityId` (optional), `aliases` (Hindi/spelling variants), notes (sample photo deferred in [backlog.md](backlog.md)). Party samples and shade cards define colors; recipes live inside each color headed by **`Quality` (from Denier/quality master)** then **`Shade` (`code + name`)**, with optional `labDipRef`, dye or chemical name (with short-name alias resolution), role, quantity defaulting to `% on weight` (`% o.w.f.`, 3 decimals) with `g/kg` toggle, time, temperature, optional steps, and batch calculator. Dyeing entries record the exact recipe version used.
- Data: `colors(id, name, code, shade_system, depth, party_id, default_quality_id, aliases, notes, is_dark)`, recipes kept as versioned JSON on the color (`colors.recipes`): `id`, `version`, `yarnName` (the quality name), `yarnType`, `labDipRef`, time, temperature, liquor ratio, bath pH, target batch, steps and `items` (`name`, `role`, `gramsPerKg`).
- Confirmed recipe-name entry and catalog rules: [Dye suggestions for recipes](#dye-suggestions-for-recipes).
- See [Packing, challans and color recipes](#packing-challans-and-color-recipes) for the register behavior.

#### Reports (Excel and PDF generated on device)

- **Date- and party-wise sales challan report (`SALES CHALLAN REPORT (DATE-PARTY WISE)`):** primary internal dispatch record (R3 Grouped register layout: `Date`, `Ch. No.`, `Party Name`, `Box No.`, `Lot No.`, `Gross Wt.`, `Tare Wt.`, `Net Wt.`, `Denier Name`, `Color Name`, `Remarks`, with `Grand Total`), plus `Date-Denier`, `Date-Party-Denier`, and `Date-Wise` groupings.

#### Alerts

- Daily check triggers app badge and Telegram admin alert when an order is due in `n` days.

#### Printing

- Challan on A5 landscape (two copies side-by-side Original and Duplicate, optional Triplicate); carton stickers six-up on A4 (S6 plain heavy-frame); sales challan report on A4; PDF for everything.

#### Settings

- Routing and window and full-screen behavior: [Page workflows and small popups](#page-workflows-and-small-popups). Presentation: [design.md](design.md) Sections 3 and 4.
- Sections: Appearance (color mode, theme, text size, preview), Contrast (app contrast, border contrast, contrast color, solid surfaces), Controls (haptic feedback and, on wide PC and web, keyboard shortcuts), Updates, Permissions (Android only), Connected devices (signed-in sessions with per-device revocation, under Access & Safety), and Security (sign-in methods, staff accounts, work roles, Telegram link). Business setup (challan types and series, FY reset flag, alert limits) follows granted business permissions.

#### Core

- Stock changes only through entries (never edited directly); changes append versions per History and recycle bin.
- kg is the master unit (up to 3 decimals, each form has a kg ⇄ grams switch, stock stored in kg); `Cones` are a softer count. No machine tracking. Connectivity rules: Section 9.

#### Calculations

- `tare = (cones × tube wt) + cover wt` (supporting `(boxes × box wt)` and `(bags × bag wt)` when multiple covers apply); `net = gross − tare`; challan totals = sum of rows (never typed).
- Tare weights copy into each saved entry so editing a master never alters past entries.

#### Stage rules

- Packing: optional lot, optional Grade, color (`code + name`), denier, box no, gross, tare, net, cones recorded.

#### Lot numbers

- Optional free text typed by hand (blank by default; alphanumeric such as `G-1`, `AS1510`, or `0` allowed); never auto-numbered and never used as a stock identity key. Multiple shades may share one lot number.

#### Box numbers

- One global unique auto-incrementing number assigned on save (gaps allowed; deleted numbers never reused), stored and printed with the financial year (`FY`) on carton stickers so numbers across years stay unambiguous. Same number goes on carton, sticker, and challan (challan `Sr.` counts 1, 2, 3 per challan). Two lots in one box share the box no on two lines; partial boxes calculate tare weight from cones.

#### Challan numbers

- Continuous per company and series code (`DC1`, `RT1`, `CH1`, `G-`, `S-`, or plain integers), at most 16 characters (`[A-Za-z0-9/-]`), with optional 1 April financial-year reset (`resetOnFinancialYear`) and financial-year label (`FY YYYY-YY`) displayed and printed alongside every number. Cancelled challans stay `cancelled`, reverse stock, and never reuse the number. Issued challans are locked (admin edits with a reason).

#### Selling

- Delivery challan rows take packed boxes or measured kg from company-owned stock (never party-owned yarn). Stock drops when the challan is created; challan carries Bill-to party, `Broker`, optional Tally `Invoice No.` back-reference, and respects `printNameOnDocument`. Internal dispatch is recorded by the Date- and party-wise sales challan report.

#### Data limits

- Free-tier numbers: Section 11. Every query uses an index; reports are paginated; dashboards never repeat full scans.

### Part 2 - Tech

Owner-required behavior takes precedence over this technical inventory; implementation gaps live in [backlog.md](backlog.md).

#### 1. What it is

- Internal stock SPA (`apps/app`) across three shells: web, Electron desktop, and Android WebView (contract: Section 5).
- Backend: Hono on Cloudflare Workers + TiDB Cloud Starter (MySQL-compatible). Shared client core: `packages/app-core`.
- Signed-in Home shows the company-wide process overview ([Kanban, lists and orders](#kanban-lists-and-orders)) from recorded orders, job work, packing and challans; no invented metrics.

#### 2. Tech stack

- Frontend: React 19, Vite 8, Tailwind v4, Zustand, shadcn/ui-style primitives (`ui/components/ui/*`), `lucide-react` + inline brand glyphs.
- Desktop: Electron 43, electron-builder. Android: Capacitor 8 (`apps/android`).
- Backend: Hono 4 on Cloudflare Workers, Drizzle ORM (`drizzle-orm@1.0.0-rc.4`) over MySQL schema and TiDB HTTP driver.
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

##### Shell matrix

- One bundle, three shells ([AGENTS.md](../../AGENTS.md) Sections 2.1 and 2.3): `apps/app` web and Electron and `apps/android` Capacitor WebView.
- Build targets (owner-fixed): Android universal APK · Windows x64 + arm64 · macOS arm64 `.dmg` (Apple Silicon only) · Linux x64 + arm64 AppImage.

##### Session storage

- Web: browser (revalidated HTML); HttpOnly cookie.
- Desktop: Electron 43 (`app://` protocol); the main process keeps the token encrypted with `safeStorage` and attaches the bearer to every API request, so the renderer never reads it.
- Android: Capacitor 8 WebView; AES-GCM under Android Keystore (`SecureTokenPlugin`).
- Native credentials never persist in plaintext; invalid credentials require sign-in.

#### 5.1 Per-platform behaviour

##### Shell differences

- Presentation and breakpoints: [design.md](design.md) Sections 2.0 and 4. Routine updates: Section 5.3.
- Web: a stale lazy chunk reloads the page once (`src/main/lib/lazy-route.ts`); a second failure of the same chunk hits ErrorBoundary. Server `426` always opens the blocking dialog, never a silent reload.
- Desktop: Electron `app://` sets explicit cache headers (custom protocols otherwise cache by URL). Packaged Windows and Linux builds include `resources/app-update.yml` and a baked feed URL (missing feed reports `update_feed_missing`, not "up to date"), and update from the matching CPU architecture in the dual-architecture feed (x64 fallback).
- Android: wraps the shared bundle at `https://localhost` with `VITE_API_URL` baked at build (`apps/android/scripts/build-web.ts` and `platform.ts` fail if missing). `platform.ts` sets `data-host="android"` before first render; Settings follows [design.md](design.md) Section 4.
- Android updates: verify manifest SHA-256 and `Content-Length`; full disk maps to `storage_full`; downloads stay on `APP_HOST` + `/releases/` with every redirect revalidated. `InstallerPlugin` launches `PackageInstaller` (`installing` state; resume checks `getInstalledVersion`; cancel or failure shows Retry) and prunes staged and partial APKs. Boot compares native `versionName` with `__APP_VERSION__` (`reloadOnStaleAndroidBundle`) and reloads once on mismatch so a replaced APK never runs a stale bundle.
- Soft keyboard window behavior: web sets `viewport-fit=cover, interactive-widget=resizes-content` in `index.html`, so the layout viewport shrinks for the keyboard; Android sets `windowSoftInputMode="adjustResize"` in `AndroidManifest.xml` and `SystemBars` `insetsHandling: "disable"` in `capacitor.config.ts`. [platform.ts](src/main/lib/platform.ts) measures the fixed containing block with a zero-size bottom probe, reports a keyboard that already resized the layout as open with a zero inset (so no browser's visual-viewport error adds a phantom gap), and keeps a resized Android WebView from subtracting the IME twice. [keyboard-inset.ts](src/main/ui/lib/keyboard-inset.ts) writes `--keyboard-inset`, `data-keyboard-open` and the safe areas ([design.md](design.md#soft-keyboard)); `KeyboardInsetsPlugin.kt` keeps the window edge-to-edge (`setDecorFitsSystemWindows(false)`) and sends the soft keyboard height over the Capacitor bridge.

##### Logged-out download page (web only)

- `/` redirects to `/downloads`, reading installer paths from the published manifest and listing only platforms that have a published build: macOS (Apple Silicon `.dmg`), Windows (x64 and arm64 `.exe`), Linux (x64 and arm64 AppImage), Android (universal `.apk`). When release information cannot load, the page shows an unavailable notice with **Check again** instead of empty cards.
- Detected OS and CPU move their platform first with a primary button and muted `Recommended` label (all listed rows keep actions). Unknown OS and CPU and iOS browsers show no recommendation and list every published installer.
- **Open web app** goes to `/auth`. Signed-in web users on `/` enter the shell; native shells redirect `/` and `/downloads` to `/auth`.

##### Local UI demo

- Web command (`AGENTS.md` Section 3) opens the sample workspace on `localhost:1421` signed into a sample account.
- Vite `demo` mode runs an in-memory API (`scripts/demo`) with fixtures (`scripts/demo/content`) supporting company switching, Masters editing and restore, orders, packing, job work, challans, match and analysis, history, recycle bin, and devices; restarting resets state. Device approval accepts only the sample request in `scripts/demo/content/records.ts`; security actions stay blocked.
- Loads no environment files, proxies no real server, fails unknown endpoints locally, and is rejected for production builds and previews.
- Sign out ends the sample session in that browser, like a revoked real session. The sign-in screen offers **Open the sample workspace** to start a fresh one, because the demo has no accounts or sign-in codes.

#### 5.2 Android native project

- `apps/android/android/` holds native Gradle and manifest configuration only, never UI. `cap sync` copies the built bundle and plugins; commands in [AGENTS.md](../../AGENTS.md) Sections 2.4 and 3. `build-web.ts` requires an HTTPS API origin.
- `apps/android/android/app/build.gradle` derives `versionName` from `apps/app/package.json` and `versionCode = major*1000000 + minor*1000` (two parts, `minor < 1000`, result 1–2,100,000,000). ARM-only: `abiFilters 'armeabi-v7a', 'arm64-v8a'`.
- `manifestPlaceholders.APP_HOST` (from `-PAPP_HOST`, default `localhost`) also sets the `buildConfigField` pinning installer downloads. Release artifact: `Threads-<version>.apk` at a versioned URL.
- `AndroidManifest.xml` sets `allowBackup="false"` and requests `INTERNET`, `CAMERA` (QR and [weight scanning](#weight-scanning)), `VIBRATE` ([haptic feedback](#haptic-feedback)), and `REQUEST_INSTALL_PACKAGES` (self-update). Sideloading may prompt an Android or Play Protect scan. Release signing: [DEPLOY.md](../../DEPLOY.md) Section 5.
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
- Adapter hooks: Android deep links (`kataria://` and `https://<origin>/login/scan/<id>`), web and Electron online and visibility events, official Android network and app plugins. A scanned sign-in code is accepted only when it comes from the app's own origin (`loginRequestId` in [qr-decoder.ts](src/main/lib/qr-decoder.ts), compared against the normalized baked origin; a development build also accepts the local API origin on a loopback page). Electron enforces single instance, locked zoom, and `app://bundle/` SPA fallback; it registers no camera permission handler and denies camera access outright, because scanning is phone-only.

#### 6. Database

##### Schema & migrations

- TiDB Cloud Starter (MySQL-compatible Free); schema lives in `src/server/db/` (`schema.ts` plus domain modules). Migrations (`drizzle/`), local development database setup, and exports: [DEPLOY.md](../../DEPLOY.md).
- Fresh development database; multi-statement invariants run sequentially inside awaited Drizzle transactions using the transaction handle (never parallel inside a TiDB HTTP transaction).
- ISO UTC timestamps and date-only strings stay strings; weights stay JavaScript numbers; JSON snapshots and party tags stay serialized strings.
- Queries use Drizzle's MySQL builder (portable to MySQL-compatible hosts). Worker uses TiDB's HTTP driver, whose interactive transactions are provider-marked experimental, so live transaction verification is required before production.

##### Tables

- `users` (mobile, username, and optional email, role, status, permission version; passwords removed), `work_roles`, `devices`, `sessions`, `staff_logins` (sign-in codes; [Authentication - staff OTPs](#authentication---staff-otps)), `qr_logins` (QR sign-in claims for owner and staff), `owner_authenticators` (legacy storage, untouched until an authorized destructive migration), `telegram_admins`, `telegram_pending_actions`, `management_events`, `rate_limits`, `app_settings` (public-registration table).
- `companies`, `parties` (`tags` JSON array), `qualities`, `locations`, `job_workers` (built-in `In-house` seeded by migration), `colors` (current recipes as JSON; snapshots keep recipes present at that change), `dye_catalog`, `tare_items` (grams + active flag).
- `batches` (stock: lot, owner, holder, stage, denier, cones, nullable kg, allocated kg, revision, quantity-review state), `stock_operations`.
- `orders`, `order_lines`, `order_sequences` ([Orders](#orders); migration acceptance pending).
- `operation_records`, `operation_batch_allocations`, `operation_sequences`, `operation_series_settings`, `packing_box_links` ([Packing, challans and color recipes](#packing-challans-and-color-recipes)), `shared_document_links` ([Shared documents](#shared-documents)).
- `history` (full after snapshot, nullable `before_data`, unique on entity, record, and version, indexed by expiry) and `history_version_counters` (durable numbering independent of snapshot expiry; checkpointed backfill must finish before physical cleanup).

#### 7. API

- Hono mounts on `/api/*` (`src/server/index.ts`). Business web frontend (Static Assets) and `/api` share one public hostname (same-origin); Electron and Android call the configured API origin. Server enforces authorization on every request.

##### Rules

- Responses: 200, 201, 204, and 304; errors `{ error: "<snake_code>" }` (`packages/shared/src/errors.ts`, copy via `friendlyError` in `packages/app-core/src/errors.ts`). Global error handler logs and returns 500 without internals.
- **Diagnostics:** retain sanitized failure reports up to 30 days in a separate capped Cloudflare D1 database (outside TiDB; Super Admin access only) with grouped Telegram failure and recovery alerts ([backlog.md](backlog.md)). Bound rows, bytes, writes, and cleanup to preserve D1 headroom shared with website inquiries; drop or shorten excess safely so logging failure never blocks stock saves. Verification pending.
- **Public service status:** separate unauthenticated page at `status.<account-subdomain>.workers.dev` backed by D1, showing sanitized incident history, observed availability and check times, with no private diagnostics or business data (visuals: [website design](../web/design.md) Section 8). Probes, schedule, retention, the stale rule, routes, bindings and cache headers: [status page reference](../status/APP.md). Shared Cloudflare outages can stop both checks and status updates; full integration and live checks live in [backlog.md](backlog.md).
- **CORS and headers:** the API allows cross-origin requests from `https://localhost` (Android shell) and sends `nosniff`, `DENY` framing and `no-referrer`. The web and packaged Desktop pages also block framing through CSP. The API and those pages send a permissions policy that limits camera access to their own origin (`camera=(self)`); only phone web viewports use it, for QR and weight scanning, because scanning is phone-only. The packaged Desktop page sends the same policy with camera denied outright (`camera=()`). The policy denies microphone, location, screen capture, payment, motion sensors, MIDI, and USB, serial and HID device access. Android serves the app locally and uses its native camera permission. Caching: Section 13.
- **Version gate:** `src/server/lib/version-gate.ts` keeps only the exact paths `/api/health`, `/api/health/ready`, `/api/auth/config`, `/api/auth/me`, `/api/auth/logout`, `/api/auth/staff-login/start`, `/api/auth/staff-login/claim`, `/api/auth/owner/enrollment/start`, `/api/auth/owner/enrollment/confirm`, `/api/auth/owner/prove`, `/api/auth/qr/start`, and `/api/auth/qr/status` reachable below the `minAppVersion` floor. Every other path, including authenticated security-admin routes, returns `426 update_required` below that floor. `GET /api/health/ready` in `src/server/routes/health.ts` allows at most 30 requests per minute per IP on its fast budget before the token check. Telegram diagnostics (`botDiagnosticList` in `src/server/auth/telegram-bot-views.ts`) verify through `managementRead` that the configured owner account is still an active database owner account, for the primary owner as well as for other administrators. If TiDB cannot be reached during an outage, `/logs` falls back to the D1 diagnostics store for the primary Telegram owner only and shows a warning that owner authority could not be re-verified; a disabled or demoted owner and every other actor still fail closed.
- **Rate limits and staff traffic safeguard:** per-route auth and OTP buckets return JSON 429. Normal authenticated work has no small daily cap. Abnormal bursts temporarily throttle only the affected device or session (engineering default: 600 authenticated requests per device per minute, best-effort per isolate) with one private owner alert per device per 15 minutes, bounded retry delay, preserved forms, and sign-out always open, never auto-sign-out, suspend accounts, hold Workers open, or auto-replay writes. Thresholds need workload verification before rollout.
- **Efficiency and list loading:** combine related screen reads where bounded and role-checked. Enforce bounded server-side cursor batches with auth, search, filters, and stable sort on every request, auto-loading near scroll end; never fetch full datasets to slice client-side or expose batch size to staff. Cursors stay scoped to account, company, and permissions; aggregates cover all matching records.
- **Stock-save safety and operation references:** write only on valid explicit save; never write on typing, search, or navigation; no offline queue or auto-replay. Stock writes accept optional `X-Operation-Id` (lowercase UUID) and `X-Operation-Created-At` (canonical UTC ISO, at most 24 hours old and at most 1 minute in the future; partial or malformed → 400; Android CORS allows both). Valid intent locks current user, device, and session authority and commits the record, stock, and history atomically. Exact replay returns the original response; changed payload, timestamp, or scope returns `409`.
- **Shared transport:** `api(path, { operation })` sends validated `StockOperationReference` headers on POST, PUT, PATCH, and DELETE across web, Android, and Electron IPC (fails locally on bad metadata or reads; caller owns intent lifetime).

##### Routes (`src/server/routes/`)

- Auth and admin: `auth-public`, `auth-owner`, `auth-staff`, `auth-staff-login`, `auth-qr`, `auth-session`, `auth-work-roles`, `auth-telegram-admins`, `auth-shared`, `telegram`, `diagnostics` ([auth inventory](#auth-implementation-inventory---verification-in-progress)).
- Business: `overview` (`GET /api/overview`), `companies`, `parties`, `qualities`, `masters` (`src/server/modules/masters.ts`), `orders`, `operation-registers` (`/api/packing`, `/api/challans`, `/api/color-recipes`), `job-work`, `analysis`, `recycle-bin` (immediate expiry cutoff; physical purge only via scheduled maintenance), `search`, `health` (`GET /api/health`, `GET /api/health/ready`).

#### 8. Auth & security

Staff accounts, codes, and persistent sessions follow [Authentication - staff OTPs](#authentication---staff-otps) and [Staying signed in and staff access](#staying-signed-in-and-staff-access). Public signup, staff SMS, and owner per-device approval are not part of the current auth flow; QR sign-in uses self-approval or configured-owner approval of a named staff request ([deferred email and SMS](#deferred-email-and-sms); [auth inventory](#auth-implementation-inventory---verification-in-progress)).

##### Owner authentication and session implementation

- **Confirmed model:** owner sign-in uses a personal Telegram code only, delivered to the primary owner's private chat; sensitive owner actions use a personal Telegram code step-up proof. Setup runs through `/setup MOBILE` in the private chat on an empty database. The behavioral rollout reuses the existing tables and columns; legacy `owner_authenticators` and `totp_verified_at` storage stays untouched until an authorized destructive migration ([Owner access and recovery](#owner-access-and-recovery)).
- **QR sign-in** (`auth-qr.ts`): the QR carries the request ID; the waiting device holds the claim secret while the database stores its hash; the server verifies the signed 10-minute ticket, single-use claim, active account, and approval (scan and manual code share one path). Each signed-in user approves only their own new device, and the configured owner can approve a staff member's named request; the approver matches the 4-character suffix the waiting device shows.
- Browser sign-in supports Turnstile (`GET /api/auth/config` serves site key); Electron and Android use native transport. Platform metadata never replaces server verification.
- Opaque session tokens use HttpOnly cookies on web and Bearer tokens on native shells (Section 5); sign-out on Desktop clears keychain and cached session snapshot. The Connected devices section of Settings (Access & Safety, `/settings?section=devices`) lists active sessions with per-device revocation.
- Budgets: 30 QR starts per IP per 15 minutes; 60 approvals per account per 15 minutes; 90 QR polls per request per IP per minute (isolate); 10 sensitive owner proof confirmations per account per 15 minutes. Scheduled maintenance prunes expired auth rows and stale buckets in indexed batches. Telegram webhook verifies its secret header before dispatch; diagnostics exclude OTPs and credentials; anti-framing headers apply to sign-in and owner proof.

#### 9. Connectivity

- No offline mode, offline entry, deferred writes, or sync queue.
- Unreachable server shows a persistent blocking banner and disables business actions; failed saves stay in memory for explicit retry and never show as completed stock.
- Cached session profile never bypasses connectivity blocking or server auth.
- Reachability combines platform adapter and API health probe (not browser status alone). HTTP errors prove reachability and keep their own error copy; 401 wipes caches and session snapshot and returns to sign-in.
- Blocking clears once reachability returns, keeping validation state intact.

#### 10. App UI

##### UI contract

- Tokens, fonts, skins, loading, and screen layouts: [design.md](design.md). Lazy route splitting (`React.lazy` + `src/main/lib/lazy-route.ts`): Section 5.1. Errors via `friendlyError`. Updates: Section 5.3. Settings routing: [Page workflows and small popups](#page-workflows-and-small-popups).
- **Search, filters, and sort:** register search is case- and whitespace-insensitive and requires every word to match a displayed field, including the status and date words a row shows (Overview across the four Home lanes; Orders, Packing, Job work, Match & Analysis, Challans, Masters, and Recycle bin on their respective registers). Recycle bin filters by deletion date and restore deadline (expiring within 7 days); Orders by status, party, and denier. Date presets (`Today`, `Last 7 days`, `Last 30 days`, `This month`) include today in local calendar days.
- Table headings and a labelled sort picker toggle ascending and descending (Recycle bin: deletion time descending). Text sorts case-insensitively with natural numbers; blanks sort last. Criteria apply server-side across all authorized matching records, reset cursors on change, and reset on leaving the register. Active filters clear individually or via **Clear all**.
- **Auto-loading lists:** counts and totals cover all matching records; lists load automatically on scroll per Section 7 and [design.md](design.md) Section 4. Next-batch failures keep loaded rows, scroll position, and drafts with inline retry.
- **Register summary:** a register that reports figures shows one summary strip above its list, built only from server aggregates over every matching record (never from the loaded window), so the figures stay put while later batches load. Home overview, Orders, Packing, Job work, Match & Analysis and Challans use it; Masters and Recycle bin keep a plain count. An empty register still shows its zeros, and a search or filter switches the strip to its matching caption and matching figures.

##### UI implementation

- App-owned Tailwind components over Base UI primitives; TanStack Query (server reads and bounded infinite queries), TanStack Virtual (long lists), Zustand (UI state). Remaining register batching and cache gaps live in [backlog.md](backlog.md).
- Local toast, calendar, OTP, and style helpers (`packages/shared` class merge); motion loads with animated sign-in and approval routes; shell and lists use CSS skeletons.
- QR camera decoder loads on scan start, decodes the marked region capped at 640px wide every 120ms, and stops tracks on success, failure, dismiss, background, or unmount (retry and manual entry always available). It runs only where camera scanning is supported, which is phone-only (Android and web viewports below 768 pixels); wide PC web and Desktop never load it, and device approval there opens straight on code entry.

#### 11. Infra facts

- **Telegram setup:** [DEPLOY.md](../../DEPLOY.md) Section 3; authority and commands: [Telegram](#telegram) and Section 8.
- **Infra:** one Worker (`app.katariasyntex.workers.dev`, no purchased domain) serving static SPA, Hono API, and R2 `ks-releases` under `/releases/*` (`run_worker_first` on dynamic prefixes). Database: TiDB Cloud Starter ([DEPLOY.md](../../DEPLOY.md) Database setup). File objects stay outside TiDB.

##### Bindings & vars

- `DATABASE_URL`: TiDB MySQL URL (Worker secret)
- `ASSETS`: Worker static assets
- `RELEASES`: R2 release bucket (`/releases/*`)
- `TOTP_ENCRYPTION_KEY`: canonical base64url 32-byte Worker secret (encrypts active sign-in codes and legacy owner rows; HKDF derives login-ticket and active-code keys)
- `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `TELEGRAM_ADMIN_ID`, `TELEGRAM_GROUP_ID`: Telegram bot credentials and configured owner/group IDs
- `TURNSTILE_SITE_KEY` / `TURNSTILE_SECRET_KEY`: browser-only sign-in challenge configuration
- `DIAGNOSTICS_DB`: optional separate capped Cloudflare D1 binding for diagnostics
- `STATUS_PROBE_TOKEN`: private bearer token authenticating `GET /api/health/ready`
- `HISTORY_PURGE_ENABLED`: cron physical-purge switch (`"false"` by default in `wrangler.jsonc`)
- `VITE_API_URL`: native build API origin; `VITE_PROXY_TARGET`: development proxy target (default `localhost:3000`)
- SMS bindings are not wired while SMS stays [deferred](#deferred-email-and-sms).

##### Provider allowances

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
- **Register reads:** Masters keeps one cached result per list because master lists are shared across companies. Opening Masters prefetches the sibling lists, and confirmed changes update the register and reference picks.
- **Dye suggestions:** in-memory search results are fresh for 15 minutes and follow the account cache wipe rules above.
- **Store lifetimes:** Companies, parties and quality picks stay in memory across pages and clear on account reset. Selection-page history keeps at most 32 opaque transient requests per mounted scope (wiped on commit, reload, or account, permission, company, or form-factor change).
- **TanStack Query contract:** keys include account, permission revision, company, dataset, and query and record identity (`staleTime` 60 seconds, `gcTime` 5 minutes on query defaults). Cancel in-flight and clear private data on logout, 401, account change, or revocation; retire stale permission data on role change. Confirmed saves invalidate affected queries. Overview, Orders, Packing, Challans, Masters, and Recycle bin retain at most 5 bidirectional cursor pages (`nextCursor` and `prevCursor`) alongside TanStack Virtual row rendering (`useRegisterWindow`) while preserving scroll position; opened details and deep links fetch individual records directly by ID; stop paging at end or while hidden or offline; never persist private data, queue offline mutations, or auto-retry stock writes. History cache entries expire at each change's retention deadline (revalidate restore eligibility on server).
- **Device preference (persists across sign-out, no account data):** `ks-sidebar.v1` stores `open` or `closed` in `src/main/store/shell.ts`. Default behavior is in [design.md](design.md#20-two-presentations).

#### 14. Dev & test

- Root commands: `bun run test` runs every workspace suite (the business app's unit, API and database contracts, plus `packages`, website, docs and status); `bun run test:coverage` writes `apps/app/test-results/unit.xml` and `coverage/lcov.info`. Playwright commands run locally and need the Chromium browser installed for that run: `bun run test:e2e`, `bun run test:all` (every workspace suite, then the browser suite), and in the workspaces `apps/app` `test:e2e`, `test:e2e:headed`, `test:report` and `apps/status` `test:ui`. `apps/app` also has `test:db` for the database contracts alone.

| Layer              | Coverage                                                                                                                                                                                                                         | Boundary                                                                                                         |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Unit               | Order lifecycle, register search, filter, and sort, update versions, QR input, session cache, account isolation, API transport, reachability, recipes, camera geometry, packing and challan totals                               | In-memory fixtures and adapter storage across web, Android, and Electron transports                              |
| API                | Hono auth, version floors, malformed JSON, Android CORS, security and cache headers, installer byte ranges                                                                                                                       | No live database, OTP sender, or R2 account                                                                      |
| Database contracts | Drizzle and TiDB HTTP driver, stock and history commit and rollback, auth claims, strict rate budgets                                                                                                                            | Scripted driver responses; does not prove live locking or concurrency                                            |
| Browser            | Auth and OTP journeys, order create and edit, packing, challans, history, delete, and restore, validation, pending and failed saves, connectivity loss and recovery, masters, devices, navigation, overlays, responsive controls | Chromium at 1440×900, 390×844, 320×740; light and dark, skins, keyboard and focus, reduced motion, enlarged text |

- Browser tests run against secret-free local demo mode with isolated sample API instances per journey, rejecting external requests and uncaught errors (synthetic OTPs, no real messages). Playwright serves the suite from the demo bundle that `apps/app/scripts/demo/serve-ui-test.ts` builds into `apps/app/dist-demo/`, and sets enlarged-text size before boot. `KC_UI_TEST=1` allows that build, which leaves the production `dist/` untouched.
- CI forbids focused tests, allows 1 diagnostic retry (flaky passes still fail), and saves screenshots, traces, and HTML and JUnit reports ([DEPLOY.md](../../DEPLOY.md) Section 4). Bun coverage reflects loaded modules only, never a substitute for business assertions.
- Live TiDB and native acceptance live in [backlog.md](backlog.md); physical Android layout, camera, install, motion, and printing remain `user-verified pending`. Local `workerd` checks `/api/health`, SPA serving, JSON 404s, and migrations. Auth tests follow Section 8 limits (no app daily or monthly SMS quota). QR sign-in requires a second signed-in device entering the waiting screen's last 4 code characters. Development logs (`api*.log`) are gitignored.
