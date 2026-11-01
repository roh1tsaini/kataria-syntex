# App design

## 1. Shared design system

The business app uses one design system across its shared web, Electron and Android bundle. Layout follows viewport size. There is no iOS app.

The system separates geometry and behavior from color. Tokens define the scales, components implement interactions, and skins supply color. Screens compose these pieces without creating their own control styles.

| Source                                                                                                    | Owns                                                                          |
| --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| [globals.css](src/main/ui/globals.css)                                                                    | Semantic colors, geometry, density, type, focus and motion tokens             |
| [UI components](src/main/ui/components/ui) and [primitives.css](src/main/ui/components/ui/primitives.css) | Buttons, fields, pickers, calendars, menus, dialogs and their shared geometry |
| [shell.css](src/main/ui/components/shell.css)                                                             | Navigation, page headers, company controls and settings                       |
| [screens.css](src/main/ui/styles/screens.css) and [signed-out.css](src/main/ui/styles/signed-out.css)     | Metrics, registers, receipts, devices and signed-out screens                  |
| [use-theme.ts](src/main/ui/hooks/use-theme.ts)                                                            | Named skins, color mode and persistence                                       |
| [device-approval.css](src/main/ui/styles/device-approval.css)                                             | Device approval choices, code entry and the full-screen scanner               |
| [masters.css](src/main/ui/styles/masters.css)                                                             | Master-list navigation, detail forms and recipe/location groups               |
| [spec.md](spec.md)                                                                                        | Business behavior and shell capabilities                                      |

Use plain English, a clear reading order and one clear primary action. Show real records and useful totals. Empty, loading and error states explain the current task. Do not add decorative charts, dummy activity or promotional copy.

## 2. Geometry and layout

### 2.0 Two presentations

The phone layout applies below **768px**. The wide layout starts at **768px**. This breakpoint is shared by CSS and `useFormFactor`; it is independent of the host shell.

| Element             | Wide                                             | Phone                                                                     |
| ------------------- | ------------------------------------------------ | ------------------------------------------------------------------------- |
| Navigation          | Persistent sidebar or compact rail               | Full-height menu beneath the page; the page slides right to reveal it     |
| Default sidebar     | Rail below 1280px; expanded at 1280px and above  | Closed until opened                                                       |
| Header              | Left-aligned breadcrumb title and company picker | Circular menu and search buttons around a full-width scrolling title pill |
| Main content        | Dense register tables and adjacent panels        | Single-column sections and receipt cards                                  |
| Primary page action | Text and icon; a capsule can distinguish it      | Circular icon control with an accessible action name                      |
| Entry form          | Centered dialog sized to its contents            | Rounded floating sheet, inset from screen and safe-area edges             |
| Settings            | Centered window with searchable navigation rail  | Normal shell page with section links and Back navigation                  |

The sidebar choice is remembered and overrides its default. The content scrolls inside the shell while navigation and the header remain available. Sidebar navigation keeps the shell and its moving page mounted; a destination that is still loading shows its page skeleton within that shell. Safe-area and native window-control insets keep content reachable.

Settings occupies the bottommost sidebar row beneath Collapse sidebar on wide layouts, and the bottommost drawer row on phone. The sidebar has no Account menu; signing out lives in Settings > Security.

Switching between shell pages retains the outgoing content while the incoming page fades in and moves gently upward. The two page surfaces overlap inside the existing shell for the shared 220ms enter and 160ms exit timing. The sidebar, phone header, company picker and other shell controls stay mounted. Reset the content scroll before the next page paints, including when the destination is still loading. Repeated selection of the current page does not restart its transition. Reduced-motion preference removes page motion without delaying navigation.

Phone controls near the screen edge use capsules or circles, separated from the edge by visible space. Navigation fills the height behind the page with no enclosing card or outer gap. Opening it slides the page right, rounds its exposed left corners and leaves a narrow page preview. The menu button and a swipe from the left edge open it; swiping left, tapping the page preview, Escape or its close button dismiss it. Navigation traps focus while open and keeps its own scroll area for short screens.

Phone navigation moves the page and its dimming together over a sidebar-colored background. The closed page is a full rectangle with no navigation shadow. While the menu is visible, including its opening and closing slide, the page uses a fixed rounded clip and shadow. Both clear when the page finishes closing; neither corners nor shadows animate during the slide or swipe. Cleanup also handles completed swipes, cancelled transitions and live reduced-motion changes. The dimming follows the page movement. Tapping the moving page dismisses navigation without activating its controls. The page's movement layer is prepared before opening. The closed menu stays mounted and hidden, and its open state belongs to the drawer so toggling it does not rerender the shell.

Phone header controls float above a full-height scrolling page with no header background, border or screen-wide scrim. Company selection lives in the phone navigation menu. The circular header buttons use a lightly translucent, skin-colored fill; the title pill uses an opaque card fill so underlying text cannot interfere with its label. Both share a fine border and inset highlight, without blur or backdrop filters. Content scrolls behind them, and gaps between controls pass pointer input through to the page. Initial flow spacing keeps the page heading and first controls clear of the floating navigation and safe areas. Hover, pressed, expanded and keyboard-focus states remain distinct. Reduced-transparency and higher-contrast preferences use opaque control fills while the surrounding header stays transparent.

On phone and wide layouts, `PageHeader` shows the full page heading at the top. The scrolling title stays hidden while that heading is visible. Once the entire heading scrolls above the usable content area, the title fades and slides into the title bar. On phone it fills the space between the menu and search buttons as a centered pill, with a 44px minimum height; long titles wrap. On wide layouts it replaces the breadcrumb with plain left-aligned text, without a capsule, fill, border or shadow. Nested routes include the parent and current title separated by a slash. Scrolling back reveals the full heading and hides the scrolling title. The transition uses the shared 220/160ms open/exit timing and honors reduced motion; it never changes content spacing or scroll position. Visibility follows the actual heading and header geometry, including wrapped headings, safe areas and layout changes, rather than a fixed scroll distance.

The scrolling title uses the current `PageHeader` title, including a selected Settings section. It is a label, not a button, and omits descriptions, counts and actions. Wide breadcrumb text truncates with an ellipsis when needed; the full heading stays available to screen readers. Page and section changes clear the previous title. Short pages that never scroll past their heading have no scrolling title.

Every phone sheet, including entry forms, detail panels, history, approval flows, filters, option lists and calendars, floats above the page with fully rounded corners and a `--sheet-island-gap: 12px` inset adjusted for safe areas. The phone form dialog and the field action sheet share this geometry. A sheet keeps its surface mounted and smoothly morphs its height as the contents grow or shrink (including approval steps, validation and asynchronous details), staying within the available height with an internally scrolling body. When selecting a field inside a sheet, that same sheet shows the choice list instead of stacking a second sheet: the heading identifies the field and shows its current selection; Back, Escape or choosing an option returns to the form. Focus follows the active choice and returns to the field, with reduced motion eliminating decorative resizing. Native navigation drawers, full-screen scanning, ordinary centered confirmations and normal Settings pages retain their own presentation. Wide dialogs remain centered. Controls and content align to the shared insets.

### 2.1 Three shapes

- **Fixed radius:** a token from the shape scale, independent of the component's width.
- **Capsule:** the radius clamps to half the control's height. Equal width and height make a circle.
- **Concentric:** derive the child radius from the parent's radius and the actual shared inset: `max(0px, parent radius - padding)`.

Nested images, cards, menu items, segmented controls and buttons in bars follow the concentric rule. Use the actual inset; a generic inner-radius token is only correct when its padding matches. Keep shared corner padding symmetrical to prevent pinched or flared corners. Center icons and labels mathematically; make a small optical adjustment only when the glyph needs it.

Radii come from tokens or calculations based on those tokens. Components do not introduce standalone radius values.

| Token                            | Value                           | Use                                                    |
| -------------------------------- | ------------------------------- | ------------------------------------------------------ |
| `--shape-xs/sm/md/lg/xl/2xl/3xl` | 4 / 6 / 8 / 10 / 14 / 20 / 28px | Fixed shape scale; mapped to Tailwind radius utilities |
| `--radius-control`               | 10px                            | Wide controls                                          |
| `--radius-surface`               | 20px                            | Cards and menus                                        |
| `--radius-overlay`               | 28px                            | Dialogs and sheets                                     |
| `--radius-navigation`            | 40px                            | Exposed left corners of the sliding phone page         |
| `--radius-full`                  | 9999px, clamped by the element  | Capsules and circles                                   |
| `--radius-none`                  | 0px                             | Full-viewport surfaces and joined edges                |
| `--surface-padding`              | 12px                            | Default card inset                                     |
| `--overlay-padding`              | 20px                            | Default dialog inset                                   |
| `--radius-inner`                 | 20 - 12 = 8px                   | Default card content corner                            |
| `--radius-overlay-inner`         | 28 - 20 = 8px                   | Default dialog content corner                          |

### 2.2 Density and type

| Token             | Wide                           | Phone                |
| ----------------- | ------------------------------ | -------------------- |
| `--gutter`        | 28px                           | 18px                 |
| `--space-section` | 28px                           | 24px                 |
| `--control-h`     | 36px                           | 44px                 |
| `--control-h-sm`  | 32px                           | 44px                 |
| `--control-h-lg`  | 44px                           | 48px                 |
| `--touch-min`     | 32px; 44px for coarse pointers | 44px                 |
| `--row-h-data`    | 56px                           | 64px                 |
| `--row-h-menu`    | 36px                           | 48px                 |
| `--app-bar-h`     | 60px                           | 68px, plus safe area |
| `--text-body`     | 14px                           | 16px                 |
| `--text-page`     | 30px                           | 28px                 |

- Sidebar and rail widths: `--sidebar-w: 232px`, `--nav-rail-w: 72px`.
- Page widths exclude shell gutters and use the shared `PageLayout` component. The page header, metrics, toolbar, records, notices and footer share its edges; loading skeletons use the same width. Center the page within the available workspace and shrink it to fit smaller viewports.

  | `PageLayout` width   | Token                   | Maximum | Use                                                                 |
  | -------------------- | ----------------------- | ------- | ------------------------------------------------------------------- |
  | `compact`            | `--content-max-compact` | 800px   | Short lists and focused tasks, including Devices                    |
  | `standard` (default) | `--content-max`         | 1120px  | Raw material, Home and Recycle bin                                  |
  | `wide`               | `--content-max-wide`    | 1480px  | Registers that need many visible columns or adjacent working panels |

- Choose width for the content, not the monitor. A short list or a few table columns do not justify `wide`; phone pages keep the available width and existing gutters.
- Entry dialog maximums: `--form-dialog-w: 780px`, `--form-dialog-max-h: 820px`. Wide dialogs center within the usable viewport with `--space-group` outer clearance, fit their contents and scroll only their body. Phone sheets leave `--sheet-top-gap: 16px` above the usable screen and `--sheet-island-gap: 12px` around the floating panel, with `--radius-overlay` on all corners.
- Phone navigation uses `--phone-nav-max-w: 320px`, capped by the viewport minus `--phone-nav-peek: 56px`. The left-edge swipe area is `--phone-nav-swipe-w: 20px` wide. Navigation motion uses `--duration-navigation: 320ms` with the shared drawer easing and follows the finger during a swipe.
- Calendar geometry: `--calendar-w: 320px` on wide layouts and `356px` on phone; day circles use `--calendar-day-size: 40px / 44px`. Wide layouts with coarse pointers use a 360px calendar and 44px day circles. `--calendar-gap: 4px` and `--calendar-padding: 12px` keep the grid and popup insets consistent. The phone sheet constrains the calendar to its available width.
- Wide Settings window maximum: `--settings-w: 960px`, `--settings-h: 720px`, constrained by the viewport.
- Spacing uses a 4px base, with optical adjustments where the layout needs them.
- Body type is self-hosted Inter Variable. Headings use self-hosted Geist Variable.
- Appearance settings use a range slider with minus and plus buttons to adjust text from 90% to 150% in 5% steps; the selected percentage is always visible. The preference stays on the device, applies across web/Electron/Android via the shared renderer, and updates text without zooming layout dimensions. Long labels wrap as fonts grow. Light/dark mode changes smoothly interpolate the live semantic palette over 300ms (surfaces, borders and accents, with contrasting foreground colors changing near the midpoint), not snapshots of the whole page. During the switch, control hover-color easing pauses so buttons, fields, labels, borders and navigation track the live palette without lag, while other movement remains available. Rapid changes reverse smoothly. Initial boot and reduced-motion preferences skip decorative mode animation.
- Weights and counts use tabular numerals; numeric columns align right. Units have lower emphasis than their values.
- Secondary labels can be smaller than the base body size. Forms retain readable phone input text and sufficient touch targets.
- Calendar day circles fit their seven-column grid. Very narrow phone widths reduce their diameter below 44px to avoid overlapping targets; other phone controls keep the shared touch size.
- Control sizes are minimums, not text masks. Keep units, selected values and action labels fully readable, including descenders. Compact selects use `layout="content"` and size from their text, padding and arrow; do not force a narrow width. Full-width selects use `layout="field"` and wrap long values. Text buttons, input groups and form headings grow or wrap when text needs space. Unit/prefix/suffix addons never shrink into the input.

## 3. Components, skins and interaction

### 3.0 Shared components

Use the app-owned components in `components/ui`. Base UI supplies accessible interaction behavior; shared styles supply the app's appearance.

| Component                           | Contract                                                                                                                                                      |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Button`                            | Shared size scale; `default`, `capsule` and `circle` shapes; consistent primary, outline, secondary, ghost, destructive and link styles                       |
| `Input`, `InputGroup`, `Field`      | Persistent labels, inline validation, clear focus and aligned prefix/suffix controls                                                                          |
| `Select`, `Combobox`, `PickerField` | Editable master fields keep typing in the field, with an attached matching-options dropdown and named Add option; button-only choices use phone option sheets |
| `DateField`, `Calendar`             | Typed dates and calendar selection share one value; centered month header, equal navigation controls, seven equal columns and six stable week rows            |
| `Card`, register components         | One surface with deliberate grouping; avoid unnecessary card-within-card wrappers                                                                             |
| `Dialog`, `ConfirmDialog`           | Named purpose, accessible dismissal and clear confirmation; scrollable body with reachable actions                                                            |
| `LoadingButton`, `Skeleton`, toast  | Pending state stays in place; task feedback is brief and readable                                                                                             |
| `PageHeader`                        | Title, optional context and one main action; shared alignment across routes                                                                                   |
| `PageLayout`                        | Token-based `compact`, `standard` or `wide` content width; centers the whole page and shares section spacing                                                  |

Use semantic color tokens, never component palette literals. Surfaces, menus, notices and toasts are opaque, except for the small phone header controls described in Section 2.0. There is no blur or backdrop filter. Modal scrims and shadows may use opacity to separate layers. Transparent interactive backgrounds expose their opaque parent.

- Calendar weekdays and dates share column centers. Adjacent-month dates are muted; the selected date uses the primary fill and today has an outline when unselected. Yesterday, Today and Tomorrow share an equal-width segmented row below the grid. Opening focuses the selected date; arrow keys, Home/End and Page Up/Down retain date navigation and visible focus.
- A master dropdown matches its field's width and contains options only. Typing filters names; choosing an option commits it. A named Add option saves the typed name and selects the result without another name form. Exact name matches use the existing option. Pending and failed creation stay visible in the field; Owner keeps its existing-record restriction from `spec.md` Part 1.
- Dropdown option names, Add labels and tags wrap instead of cropping. Rows keep their content height inside scrolling lists; tags can move to the next row. Button-only choices such as Company use `Select`, which has no search state; extra actions sit outside its option list. Phone option sheets focus the selected option, or the first enabled option. Searchable master fields disable internal filtering with `filter={null}` and filter only from their visible typed query. Reopening without a search shows the complete option set, including the selected record.

### 3.1 Named skins and color modes

| Skin       | Character       |
| ---------- | --------------- |
| Tokyo      | Indigo; default |
| Solar Blue | Clear blue      |
| Matcha     | Natural green   |
| Nord       | Cool slate      |
| Graphite   | Neutral gray    |

Every skin has light and dark colors. Mode is selected separately: **System**, **Light** or **Dark**. System follows the device preference live. Appearance displays three radio-card choices: each has a preview of the selected skin in the named mode, and System splits a light and dark view. On wide layouts the previews show a small app workspace; on phone they show compact phone screens. These previews reuse the live skin palette and remain recognizable when the surrounding app changes mode. The selected card uses a static accent border and background, without a checkmark or traveling selection indicator. Skin previews below show the current mode and use only their border to mark selection.

- `data-skin` selects semantic color tokens; `.dark` selects the dark palette. Nested previews use the same tokens as the app.
- Mode persists under `kataria-theme`; absence means System. Skin persists under `kataria-skin.v1`; an absent or invalid value uses Tokyo.
- Changes apply immediately and synchronize across tabs. Blocked storage still permits selection for the current window.
- [theme-init.js](public/theme-init.js) applies saved settings before paint. The theme hook updates the browser theme-color and reports the resolved background through the platform adapter.
- Status meaning stays consistent across skins: destructive, success and warning each have a readable foreground and an opaque soft surface.

### 3.2 Focus, keyboard and motion

- Keep visible focus on all interactive controls. The shared outline is 2px with space outside the control; clipped groups reserve focus room.
- Use native labels, fieldsets and radio groups. Icon-only controls keep a meaningful accessible name.
- Menus and dialogs support keyboard navigation, Escape and focus return. Opening the phone drawer returns focus to its menu control when closed.
- A skip link moves keyboard users to the main content.
- `Ctrl/Cmd K` opens page search; arrow keys choose a result and Enter opens it. `Ctrl/Cmd ,` opens Settings. `Ctrl/Cmd B` toggles the wide sidebar outside editable controls.
- Shell shortcuts pause while an entry or approval dialog is open, keeping the active task in place.
- Motion explains a state change: short color transitions, a restrained scale/fade for centered entry dialogs and directional navigation drawers/sheets. Repeated animation is reserved for active loading indicators.
- Adjacent single-selection choices such as phone sign-in methods, calendar quick dates, history layout and master category links share a spring selection surface; it moves with velocity and honors reduced motion. Appearance mode cards and Settings sidebar sections instead mark the active item immediately, with no moving indicator or selection-color delay. The main app sidebar also changes its active item without a separate color transition. Keep the underlying radio/button/link and focus state unchanged.
- Overlays use one CSS transition driven by Base UI starting, ending and closed states. Exit styles remain applied until removal, and interrupted opening/closing reverses from the current position without flashing.
- Shared open/exit timing tokens are 220/160ms; individual menus and drawer recipes use short transitions appropriate to their distance.
- `prefers-reduced-motion` removes decorative motion, transitions and animated scrolling. Higher-contrast and forced-color preferences keep controls usable.

## 4. Screen recipes

### Register loading

Business lists load automatically near the end of the scroll area. Show a quiet loading indicator and clear end state; expose accurate loaded/matching counts when available. Never add page-size selectors, page numbers, Previous/Next page controls or a routine Load more action. Server batching is owned by `spec.md` Section 7.

Keep existing rows and the scroll anchor when another batch arrives or fails. A failed next batch gets inline Retry without clearing the list or draft. Announce loading/error/end states accessibly, keep keyboard focus stable and let staff reach surrounding navigation. Virtualized wide tables and phone cards retain readable row semantics, variable-height content and the same actions; measuring or recycling rows must not jump the viewport.

### Home

Show the active company's received weight, material-entry count and supplier count. Recent receipts lead to real records; workspace links lead to implemented pages. On phone, received weight spans the metric grid and the two counts share the next row. Company setup, loading and failure states remain actionable.

### Raw material and receipt form

The register combines a clear page action, useful totals and one record surface. Its heading pairs a title with the matching count. A separate toolbar aligns a flexible search field, Filters and a labelled sort picker. Active filters appear as removable, wrapping capsules below it, with Clear all. Wide filters open in an attached popover; phone filters use the shared floating sheet. Choices update the results immediately; Done closes the panel. Search and totals cover all matching records, including those not loaded yet.

Wide rows align supplier/challan, lot/denier, owner, date, net weight and actions. Sortable headings are real buttons with direction arrows, visible focus and `aria-sort` on the column. The active heading has accent emphasis; rows have subtle hover and focus-within feedback. Use the shared data-row minimum height, readable secondary labels, right-aligned tabular weights and wrapping supplier/owner names. At intermediate widths, owner details move beneath the supplier. Reference, date, weight and action columns use text-relative widths; a named, keyboard-focusable scroll area keeps wide tables readable when enlarged text needs extra room. Phone receipt cards preserve the same records and actions without horizontal table scrolling; supplier and weight can wrap on narrow screens. Search spans a full row; Filters and sort share the next row when space permits and wrap independently when needed. Use the shared automatic-scroll loading, failure and end states without a pagination footer. Empty search/filter results retain the toolbar and offer Clear all.

The shared create/edit form uses the centered entry dialog on wide layouts. Date, supplier and owner share a row; net and gross weights form an equal pair on a softly grouped surface; lot, denier and supplier challan number share a reference row. Phone fields stack in the same order. Keep headings brief, align header/body/footer insets, and size the dialog to its contents. Weight gets derived inner corners. Validation stays beside the relevant field. Save/cancel actions stay outside the scrolling body. For a new receipt awaiting confirmation, keep the submitted fields readable and locked, with an inline status and labelled Check save status and Retry original save actions. Explain a disabled retry and prevent Cancel, close, Escape or backdrop dismissal from losing the unresolved reference. A confirmed receipt closes normally; a definitively rejected first save keeps the fields editable for correction. Use the existing notice, button, focus and loading patterns. A delete action is visually distinct and requires confirmation. Entry history uses the same centered presentation and sizing limits.

### Job-work send, receive and pending stock

Use the standard register width, shared toolbar and automatic-scroll loading. Send to job worker lists issued send-outs; Receive from job worker initially shows pending ones. Wide tables align worker/challan, lot/owner, sent date, outstanding quantities and actions. Phone cards expose the same quantities and actions without horizontal scrolling. Distinguish remaining sent-weight portions from measured returned kg; do not sum those as interchangeable weights.

Send and receive use the shared centered form dialog on wide layouts and floating sheet on phone. Group source/worker, weights/tare, then dye-batch colors in that order. Show available stock beside its picker, derived net weight near the gross/less fields, and a clear review before issuing the challan. Batch rows stack on phone. Receive pre-fills known fields, offers Received in full, and keeps partial-allocation controls separate from actual returned weight. Keep actions fixed outside the scrolling body, inline errors and drafts on failure.

Details show the issued snapshot, pending batch quantities, receipts and retained changes using the shared Change history recipe. Label unmeasured return weights and unknown tube basis explicitly; flag changed colors without an error style. Printing uses a separate plain A5 document surface independent of screen skin, with no app navigation or controls.

### Recycle bin

Show the record's identity, company and relevant timestamp. Restore is the clear action. Recycle bin uses the same search, filter, sort and automatic-scroll loading as raw material. Use the same register and dialog language.

### Change history

Use a chronological list with version, author, timestamp and change kind. Show the retained-period scope and a clear empty/expired state following `spec.md` Part 1 History and recycle bin. Present record fields and recipe/location groups in business terms; raw snapshot JSON is not the primary view.

Provide a labelled Side by side / Stacked switch for the selected change. Side by side places Before and After in adjacent columns; Stacked puts Before above After. Start with Stacked on phone and Side by side on wide layouts when no device choice exists; retain the choice under `spec.md` Section 13. Both modes keep field alignment, readable wrapping and the same values and actions.

Show added values with green emphasis, removed values with red emphasis and changed values as a before/after pair. Use shared semantic diff tokens through the existing token/skin system. Include labels or plus/minus markers so color is never the only signal, and keep contrast in light, dark and forced-color modes. Keep long values escaped as text; never interpret stored business content as markup. If before-values are unavailable for a legacy change, label the gap rather than inventing a difference.

Restore remains subject to current permissions and stock validation, with confirmation before applying a retained version. Keep the comparison readable inside the centered wide dialog or floating phone sheet, without resetting selection or scroll on a layout switch.

### Masters

Use one Masters route with wrapping capsule links for Companies, Parties, Color book, Denier/quality and Tare items. Keep the selected list in the URL so Back and direct visits work. Use standard page width, shared search/sort and automatic-scroll loading, wide tables and phone cards. Show the selected list's scope beneath its navigation; shared lists are independent of the active company.

Each list has one Add action. Detail forms use centered wide dialogs and floating phone sheets, with a fixed heading/footer and a scrolling body. Use the compact approval-dialog width for denier and tare forms; company, party and color forms use the shared form width. Pair related fields on wide layouts and stack them on phone. Persistent labels and inline errors remain readable, and a failed save keeps the draft. Location and recipe groups use the shared surface padding and radius. Tare weight entry shares a unit selector and an expandable averaging helper. History follows the shared Change history recipe and its confirmation before restoring a retained version. Deletion availability is owned by `spec.md`.

### Devices and approval

Device rows prioritize name, platform, sign-in context and current-device status. Separate approval and revocation actions. QR and typed-code approval share the same outcome and clear pending/error states. Keep the QR quiet zone opaque and high-contrast in every skin.

The signed-in sessions surface is a simple list, without register search, filters, sorting controls or pagination. Wide layouts use three columns: Device, Last active and Actions. Group the platform icon, wrapping name, This device marker and platform label in one large identity target, with a quiet trailing chevron. Selecting it opens device information in a compact centered dialog on wide layouts or a floating phone sheet; show the exact last-active time and available diagnostic information there. Do not repeat a Details button or expand technical text inside the list. Phone rows stack identity above a Last active/Revoke footer. Revoke stays a separate labelled outline button on both layouts; the current session has no revoke action. Use shared register colors and row dividers, compact page width and matching loading rows. Long names and device information wrap within their surface. Dialog dismissal returns focus to the selected device.

Device approval starts with two labelled actions: **Scan QR code** and **Enter login code**. Use a content-sized, 480px maximum dialog on wide screens and a floating sheet on phone that morphs between method, code, review and success content. Keep the heading, method choices, fields and actions aligned. Full codes accept paste, uppercase and group into fours; a scanned request shows the claimed device and account before asking for the last four characters. Keep explicit approval, inline errors, retry and a clear success/Done state.

The QR scanner opens as a full-viewport view on every shell. A fixed header provides Back and a title; a live camera fills the available stage. Four equal corner marks outline a centered square, capped by `--scanner-frame-size: 288px`, the stage width and its height. Corners use `--scanner-corner-size: 36px` and `--scanner-corner-width: 4px`; reserve `--scanner-feedback-space: 64px` beneath the guide. The decoder reads this marked area. Dim only the camera outside the frame. An opaque footer explains what to scan and offers **Enter code instead**. Show camera startup, denied/unavailable, retry and unrecognized-QR states. Stop camera tracks when scanning succeeds, the scanner closes or the app becomes hidden. Keep controls inside safe areas and the native window inset; honor reduced motion.

### Settings

Wide layouts use the centered Settings window with its searchable navigation rail. Its own top bar shows the selected path as **Settings / Appearance**, **Settings / Updates** or **Settings / Security**, updating as the section changes. Appearance starts with its Color scheme controls rather than repeating the section heading. Both layouts honor the `section` query parameter, including direct links to Security. Selecting a wide navigation item replaces that parameter while preserving the window's return location. Phone Settings uses the normal shell header, menu, gutters and `PageLayout` compact width. Open sections show a Settings / Section path above the page heading, with Settings returning to the index. Its visible page heading follows the scrolling-title behavior in Section 2.0. The searchable index links to Appearance, Updates and Security pages through the `section` query parameter. A section's Settings action and browser Back return to the index; direct section visits also have a Settings action. Phone Settings has no modal scrim, close button or focus trap. The page scrolls in the shell; each section starts at the top and keeps a clear title. Both presentations share the same settings controls and saved values. Appearance has mode previews and named skin tiles. Update and security controls explain their current state and next action without exposing implementation details.

### Sign-in and downloads

Signed-out pages share the product identity, appearance control and restrained panel system. Wide sign-in shows identifier and QR methods side by side. Phone uses a capsule method selector and shows one method at a time. Verification and account setup preserve the same form language.

Downloads groups actual installer links by platform, identifies the detected target when available, and gives direct access to the web app. Platform cards use two columns on wide screens and one on phone. Unavailable releases show an honest unavailable state.

## 5. Review checks

- Check phone, intermediate and wide widths, including narrow phone screens, long company names and safe-area insets.
- Check each named skin in light and dark mode, plus live System changes and saved appearance on reload.
- Check equal dimensions for circular controls, shared radii and actual parent/child insets. Look for pinched corners, flared corners and off-center glyphs.
- Check populated, empty, loading, error, disabled, focused, hovered and selected states relevant to the change.
- Measure control text against its visible bounds at normal and doubled text size. Check every weight unit, long dropdown labels, suffixes and action labels. Repeat dropdown selection/reopening, company creation, external selection changes, long scrolling lists and phone/wide transitions; retain these cases in the browser regression checks.
- Walk navigation, company switching, page search, form validation, dialogs and settings with keyboard and pointer.
- Keep shared behavior and data consistent across the web, Electron and Android shells. Report device-only verification separately.
- Run the checks required by [AGENTS.md](../../AGENTS.md) Section 2.4; record actual results in the task report.
