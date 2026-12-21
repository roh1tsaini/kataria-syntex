# Assumptions for Rohit to review

Rohit handed over full control of the app to build, simplify and finish. This file lists the decisions taken without asking him that still await his review. It is the only place these open assumptions are listed. A confirmed rule lives in its owning file (`apps/app/spec.md`, `apps/app/design.md`, `apps/web/design.md` or `AGENTS.md`), and open questions live in `apps/app/backlog.md`.

How to read each entry:

- **Decision:** what was chosen.
- **Why:** the short reason.
- **Undo:** what changes if Rohit disagrees.

Keep one short plain-English entry per decision under the right heading, newest last. Keep only unresolved decisions still awaiting Rohit's review: when a decision is confirmed, move the rule to its owning file and remove the entry here; open questions move to `apps/app/backlog.md`.

## Working method

- **Decision:** work runs across parallel build and review workers rather than one person doing everything sequentially.
  - **Why:** Rohit asked for fast parallel progress with independent checks before changes are kept.
  - **Undo:** none needed.

## Navigation and screens

- **Decision:** Connected devices lives inside Settings under Access & Safety (`/settings?section=devices`), and the Recycle bin keeps its own page in the sidebar's Manage group. See [Settings](apps/app/design.md#settings).
  - **Why:** signed-in sessions sit beside the other account and safety controls, while the bin keeps a full work page with room for its list and restore actions.
  - **Undo:** give Connected devices its own page again and link it from Settings.
- **Decision:** save the List or Board choice separately for each focused register on the current device; a link can override it for that visit.
  - **Why:** each register opens the way staff last used it.
  - **Undo:** always open the default view unless the link specifies one.
- **Decision:** Search filter chips match the workspace names in navigation, giving **Packing**, **Challans**, **Job work**, **Match & Analysis** and **Color recipes** their own chips alongside Orders, Masters and Settings. See [Workspace search](apps/app/spec.md#workspace-search) and [Search launcher](apps/app/design.md#30-shared-components).
  - **Why:** every workspace register can be searched directly, and clear workspace names fit cleanly without cutting off on phones.
  - **Undo:** adjust the workspace chips in `apps/app/src/main/ui/components/choice-page.tsx`.

## Forms and workflows

### Firms, trade words and numbering

- **Decision:** allow two or more active own legal firms to bill concurrently from the same premises with separate registration details and document series (`G-`, `S-`), while keeping return and custom books as document types inside a firm rather than separate companies. See [Business scope and firms](apps/app/spec.md#business-scope-and-firms).
  - **Why:** the business bills under two firms at once, while splitting return books into separate companies fragments records and reports.
  - **Undo:** restrict billing to one firm or treat return books as separate companies.
- **Decision:** keep continuous per-firm per-series numbering as the default, add an optional per-series 1 April financial-year reset (`resetOnFinancialYear`) in a **Series settings** dialog on **Challans** (never reusing an issued number within a year, even if soft-deleted), and store and print the financial year (`FY YYYY-YY`) alongside every document and box number. See [Packing, challans and color recipes](apps/app/spec.md#packing-challans-and-color-recipes).
  - **Why:** real series reset every April and can repeat across years, challan staff do not always hold Masters permission, and continuous numbering avoids duplicates unless opted into.
  - **Undo:** always reset sequences on 1 April, move the setting into Masters, or omit the financial year from printed papers.
- **Decision:** use standard professional wording across screens and printed documents (`Tare` / `Tare Wt.`, `Cones`, `Net` / `Net Wt.`) while keeping the trade terms `Carton No.`, `Box No.`, `Bori` and `Bag`, `Sh.`, `PVC`, and `Denier / quality`. See [Packing, challans and color recipes](apps/app/spec.md#packing-challans-and-color-recipes).
  - **Why:** documents go to customers, transporters and mills and should read professionally, as the owner asked.
  - **Undo:** switch labels back to shop words.

### Packing, challans and printing

- **Decision:** calculate default tare from `(cones × per-cone weight) + cover weight` (for example `0.08 kg` per cone plus a variable carton or bag cover around `1.85 kg`), keeping manual tare entry and per-box variation without fixed carton sizes. See [Packing, challans and color recipes](apps/app/spec.md#packing-challans-and-color-recipes).
  - **Why:** the shop calculates package tare line by line with this formula, and real cover weight varies with carton fill.
  - **Undo:** use only flat tare items without the per-cone plus cover formula.
- **Decision:** packing records measured net weight into numbered boxes in the unified Packing pool (with optional links to orders or job-work receives) and keeps rejects separate, with an optional `Grade` (`A`, `B`, `C`, `PDI`, blank by default) and optional free-text `Lot No.` (blank by default, never auto-numbered, never a stock key). See [Packing, challans and color recipes](apps/app/spec.md#packing-challans-and-color-recipes) and [Flexible processing, job work and matching](apps/app/spec.md#flexible-processing-job-work-and-matching).
  - **Why:** packing can run directly or link to upstream work without blocking entry, while matching real grade labels and optional lot numbers.
  - **Undo:** require a single factory stock source per packing entry, drop Grade, or require lot numbers.
- **Decision:** adopt the C5 "Reference classic" two-up A5 landscape challan (`Original`/`Duplicate`, plus optional `Triplicate`) with the firm block, party block, optional `Delivery At` address and series terms when set, the S6 plain heavy-frame six-up A4 carton sticker with the exact `Please do not mix this lot no. with any other lot no.` line, and the R3 `Date- and party-wise sales challan report` as the primary dispatch record (no separate packing-list or dispatch-list documents). See [Packing, challans and color recipes](apps/app/spec.md#packing-challans-and-color-recipes).
  - **Why:** C5, S6 and R3 match the shop's physical paperwork, transport pads and internal dispatch register without inventing unfamiliar forms.
  - **Undo:** choose a different print layout or add separate packing-list and dispatch-list documents.
- **Decision:** give each challan row two print buttons: **Print** (Original and Duplicate on one A5 sheet) and **Print 3 copies** (adds a Triplicate on a second sheet). See [Packing, challans and color recipes](apps/app/spec.md#packing-challans-and-color-recipes).
  - **Why:** the usual two copies take one tap while the occasional third copy needs no extra settings popup.
  - **Undo:** print three copies by default or ask for a copy count every time.
- **Decision:** store an optional customer (`customerId`) on packing entries so **Stickers** defaults **Party on stickers** to that customer (falling back to the session's last picked party, or leaving the line blank if cleared). Reject boxes never get a sticker.
  - **Why:** buyer-specific runs print labels immediately without re-picking, while general stock runs keep quick session memory.
  - **Undo:** remove customer from packing entries and ask for the party every time.
- **Decision:** keep challan entry limited to its Order, party, delivery, item and remarks fields, with **Remarks** directly in its section and no collapsible **References** group. See [Packing, challans and color recipes](apps/app/spec.md#packing-challans-and-color-recipes).
  - **Why:** quick dispatch entry leaves out Broker, Buyer's order number, Invoice number and HSN code.
  - **Undo:** restore a collapsible references group with those fields.
- **Decision:** paper prints the plain box number (`1596`, not `BOX-1596`), counts rows sent by weight using their bag count in `Total Box`, prints terms only from the series in **Series settings** (blank series terms omit the entire Terms & Conditions section, with no company fallback, default Surat lines or placeholder text), and prints no transport write-in lines for `Through`, `P/P / R.R / M.R. No.`, `L.R. No.` or `Vehicle`; only the linked Job Work Order No. and Delivery At address print when present.
  - **Why:** cartons, pads and transporters use plain running numbers, and the series owns the terms a customer sees.
  - **Undo:** print the `BOX-` prefix, count only boxes, add company-level or default terms, or add empty transport write-in lines.
- **Decision:** the sales challan report covers delivery challans matching the Challans search and dates and always prints party names.
  - **Why:** it is an internal register, and challans and stickers always print party names under the confirmed [Party master](apps/app/spec.md#party-master) rules.
  - **Undo:** add a separate party filter.

### Masters and color recipes

- **Decision:** Masters edit forms keep **Save changes** enabled at all times, like every other form, and show field errors when something is wrong. See [Masters and change history](apps/app/spec.md#masters-and-change-history).
  - **Why:** a disabled save button reads as missing permission, and every other form stays clickable.
  - **Undo:** disable **Save changes** again until a field changes.

## Design and look

- **Decision:** every weight field names the measurement in its label (`Net weight`, `Gross weight`, `Tare weight`) and shows its unit inside the box. See [Weight input](apps/app/design.md#weight-input).
  - **Why:** one label and unit position keeps every weight box consistent across forms.
  - **Undo:** move units back into field labels such as `Gross (kg)`.
- **Decision:** phone popups put their actions in a top bar (X on the left, title in the middle, Tick on the right); the responsive bottom footer appears only for delete and other field-free confirmations. See [Shared components](apps/app/design.md#30-shared-components).
  - **Why:** Rohit confirmed the top-bar pattern; only the confirmation-dialog exception is an assumption.
  - **Undo:** move confirmation dialogs to the top bar too.
- **Decision:** the phone **Filter and sort** sheet closes with the top-bar X (**Close**) and keeps only **Clear filters** at the bottom; X reads **Close** when nothing is discarded and **Cancel** when a draft is discarded. See [Shared components](apps/app/design.md#30-shared-components).
  - **Why:** filters apply live as staff tap them, so a separate Done action would duplicate Close.
  - **Undo:** restore a bottom Done button under phone filter fields.
- **Decision:** signing in another device puts its actions in the same phone top bar (**Close** or Back chevron on the left, **Approve device** Tick on the right). See [Shared components](apps/app/design.md#30-shared-components).
  - **Why:** the top bar keeps the actions visible above the on-screen keyboard while a login code is typed.
  - **Undo:** put **Approve device** back beneath the phone code field.
- **Decision:** the downloads page lists only platforms that have a published installer, and shows a **Check again** notice in place of the cards when release info cannot load. See [Sign-in and downloads](apps/app/design.md#sign-in-and-downloads).
  - **Why:** a platform with no installer shows no empty card, and a failed release read shows one honest notice.
  - **Undo:** show every platform with an Unavailable button when missing.
- **Decision:** printed documents use black ink rules and bold text with no background fills, so the C5 challan's column header prints as bold text over a heavy rule. See [Packing, Challans and Color recipes](apps/app/design.md#packing-challans-and-color-recipes).
  - **Why:** desktop printing omits background fills by default, which would turn white-on-black headers invisible.
  - **Undo:** enable background printing on every shell and restore the solid black header band.
- **Decision:** phone registers show their section heading and record count above the toolbar just like PC, and Masters uses the same phone **Filter and sort** sheet as every other register. See [Register chrome](apps/app/design.md#register-chrome).
  - **Why:** every register opens with the same layout and controls on both phone and PC.
  - **Undo:** hide phone register headings or place a separate sort picker under Masters search.
- **Decision:** in-card and record-row shortcuts (such as phone card pills) use soft tinted `secondary` buttons, while toolbar, filter, dialog and standalone secondary buttons use `outline`. See [Shared components](apps/app/design.md#30-shared-components).
  - **Why:** one consistent rule stops tinted and outlined secondary buttons appearing side by side for the same role.
  - **Undo:** switch in-card shortcuts back to `outline`.
- **Decision:** wide entry forms (`width="form"`) align to the left page gutter instead of centering, Orders shows party name first with order number and dates on the second line across every view, and clicking anywhere on a wide table row opens its details. See [Density and type](apps/app/design.md#22-density-and-type) and [Orders and order form](apps/app/design.md#orders-and-order-form).
  - **Why:** page titles stay aligned between registers and forms, Orders stays consistent across views, and wide rows open as easily as phone cards.
  - **Undo:** re-center `.page-layout[data-width="form"]` in `apps/app/src/main/ui/components/shell.css`, move `ORD-N` back to the Orders title, or remove row click handling in `apps/app/src/main/ui/components/register-card.tsx`.
- **Decision:** haptic feedback is one device preference, on by default, fired only where the app already gives visible feedback: phone sidebar open and close, Calculator keys and copy, a QR scan and notices. Android uses the official `@capacitor/haptics` plugin, and web and desktop fire `navigator.vibrate` on any host that exposes it, whatever the pointer type; hosts without vibration hardware stay silent. See [Haptic feedback](apps/app/spec.md#haptic-feedback).
  - **Why:** short vibration helps staff confirm a scan or save without looking at the screen, while a single switch keeps it quiet wherever it is not wanted.
  - **Undo:** remove the switch and the `triggerHaptic` calls, or narrow the trigger list.

## Data, server and performance

- **Decision:** give Packing and Challans their own separate work permissions, and use **Manage masters** for Color recipes changes.
  - **Why:** Rohit can assign staff only the exact work they handle.
  - **Undo:** move those actions to different permissions.
- **Decision:** log active staff-code reveals as one non-secret `staff.codes.reveal` event per staff member only when active codes are actually shown, and log `owner.enrollment.issue` and `owner.otp.issue` with only the request ID (never OTP values).
  - **Why:** the active-code screen refreshes every 15 seconds while open, so logging empty polls would waste free-tier database writes, and storing only IDs guarantees codes never enter audit logs.
  - **Undo:** log empty polls or add extra audit columns in a migration.
- **Decision:** on Android, keep the app window edge to edge under the soft keyboard: `windowSoftInputMode="adjustResize"` in `apps/android/android/app/src/main/AndroidManifest.xml` (so Android dispatches the keyboard insets on every supported API level), `WindowCompat.setDecorFitsSystemWindows(window, false)` and `KeyboardInsetsPlugin.kt` reporting the keyboard inset and safe areas to the page, and `SystemBars` with `insetsHandling: "disable"` in `apps/android/capacitor.config.ts`; the web app sets `interactive-widget=resizes-content` in its viewport meta tag ([spec.md](apps/app/spec.md) Section 5.1). The unused Capacitor status-bar plugin stays out. See [Soft keyboard](apps/app/design.md#soft-keyboard).
  - **Why:** one shared keyboard measurement in every shell keeps sheets lifting only the minimum, the save bar pinned above the keyboard, and the app controls status-bar colours itself.
  - **Undo:** drop the `SystemBars` `insetsHandling` setting and remove `KeyboardInsetsPlugin.kt`, so Capacitor's SystemBars pads the window and the WebView resizes for the keyboard again (the web `visualViewport` path stays).
- **Decision:** Home loads the process overview in one permission-checked server request with full lane counts, net-kg totals and up to 20 active records per permitted lane, then loads 50-record pages on demand (`maxPages: 5`).
  - **Why:** one request fills Board and List right away without over-fetching full registers or hiding summary totals.
  - **Undo:** fetch each overview lane separately on mount or flatten the overview lanes into one date-sorted feed.
- **Decision:** register search also matches the displayed status and date words (`in progress`, `overdue`, `5 Jan`) in Orders, matching Home.
  - **Why:** searching the same words in Home and in the register it opens should find the same records.
  - **Undo:** remove status and date terms from `apps/app/src/server/modules/orders.ts` and its demo routes.
- **Decision:** in the local sample demo, **Sign out** ends the sample session and the sign-in screen shows a demo-only **Open the sample workspace** button to start a fresh one.
  - **Why:** the demo has no real accounts or OTP codes, so without that button signing out would strand the user until cookies were cleared.
  - **Undo:** remove the button from `apps/app/src/main/ui/pages/auth.tsx` and `/api/auth/demo/session` from `apps/app/scripts/demo/api.ts`.

## Website

- **Decision:** the public yarn range lists only the seven qualities the business actually trades: `300 LICHI`, `300 CATONIC` and `255 NEPS` (DTY), `2/40`, `40/1` and `3/20` (Spun polyester), and Jari covering 75, 100 and 150 denier on one page. Unconfirmed cotton lines, Ne count ranges, "D" suffixes, MOQ, packing, export claims and fabric-use lists are not published; each quality states only its denier or count, yarn, ply where applicable and form. See [Website reference](apps/web/APP.md).
  - **Why:** the site should reflect the exact qualities on the shop's own weighment sheets, recipe cards and jari list without publishing unconfirmed claims.
  - **Undo:** edit `packages/shared/src/products.ts` (and `apps/web/src/content/product-images.ts` if adding a new photo).
- **Decision:** the Jari page omits the dyed-shade band and shade-card prompt, keeping those on the DTY and Spun polyester pages only.
  - **Why:** jari comes in gold and silver rather than custom-dyed shades from the shade card.
  - **Undo:** remove the `dyeable` check in `apps/web/src/app/(main)/products/[slug]/page.tsx`.
- **Decision:** the public website uses the recommended Ink blue brand (deep ink type, one strong blue action colour, pale blue paper), the Open K wordmark, Manrope for headings and body, and the K-on-ink browser tab icon. See [Website design](apps/web/design.md).
  - **Why:** Rohit asked for the recommended brand direction to be applied without waiting, and all brand tokens sit in one preset block.
  - **Undo:** change the preset in `apps/web/src/app/brand.css`, the wordmark outlines and `apps/web/src/app/icon.svg`.

## Pending checks and open setup

Live provider setup, real-device checks and unconfirmed website facts are tracked in [apps/app/backlog.md](apps/app/backlog.md); provisioning and secret steps live in [DEPLOY.md](DEPLOY.md).
