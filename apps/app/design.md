# App design

## 1. Shared design system

The business app uses one design system across its shared web, Electron and Android bundle. Layout follows viewport size. There is no iOS app.

The owner has accepted the current visual design. Preserve it throughout the business rebuild. Add required fields, states and screens using these established tokens, components and layouts; make consistent usability improvements without introducing another visual direction.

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

| Element             | Wide                                                                                  | Phone                                                                     |
| ------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Navigation          | Persistent sidebar or compact rail                                                    | Full-height menu beneath the page; the page slides right to reveal it     |
| Default sidebar     | Rail below 1280px; expanded at 1280px and above                                       | Closed until opened                                                       |
| Header              | Sidebar-top company picker; tabs start directly at its right in the content title bar | Circular menu and search buttons around a full-width scrolling title pill |
| Main content        | Dense register tables and adjacent panels                                             | Single-column sections and receipt cards                                  |
| Primary page action | Text and icon; a capsule can distinguish it                                           | Circular icon control with an accessible action name                      |
| Entry form          | Dedicated shell page with grouped fields and aligned actions                          | Dedicated shell page with stacked fields and reachable actions            |
| Settings            | Large floating window with section navigation                                         | Full-screen Settings with section links and Back navigation               |

The sidebar choice is remembered and overrides its default. The content scrolls inside the shell while navigation and the header remain available. Sidebar navigation keeps the shell and its moving page mounted; a destination that is still loading shows its page skeleton within that shell. Safe-area and native window-control insets keep content reachable.

Settings occupies the bottommost sidebar row beneath Collapse sidebar on wide layouts, and the bottommost drawer row on phone. The sidebar has no Account menu; signing out lives in Settings > Security.

Phone navigation retains the outgoing content while the incoming page fades in and moves gently upward. The two page surfaces overlap inside the existing shell for the shared 180ms enter and 120ms exit timing. The sidebar, phone header and other shell controls stay mounted. Reset the phone content scroll before the next page paints, including when the destination is still loading. Wide work tabs retain each page and its independent scroll position. Repeated selection of the current page does not restart its transition. Reduced-motion preference removes page motion without delaying navigation.

Phone controls near the screen edge use capsules or circles, separated from the edge by visible space. Navigation fills the height behind the page with no enclosing card or outer gap. Opening it slides the page right, rounds its exposed left corners and leaves a narrow page preview. The menu button and a swipe from the left edge open it; swiping left, tapping the page preview, Escape or its close button dismiss it. Navigation traps focus while open and keeps its own scroll area for short screens.

Phone navigation moves the page and its dimming together over a sidebar-colored background. The closed page is a full rectangle with no navigation shadow. While the menu is visible, including its opening and closing slide, the page uses a fixed rounded clip and shadow. Both clear when the page finishes closing; neither corners nor shadows animate during the slide or swipe. Cleanup also handles completed swipes, cancelled transitions and live reduced-motion changes. The dimming follows the page movement. Tapping the moving page dismisses navigation without activating its controls. The page's movement layer is prepared before opening. The closed menu stays mounted and hidden, and its open state belongs to the drawer so toggling it does not rerender the shell.

Phone header controls float above a full-height scrolling page with no header background, border or screen-wide scrim. Company selection lives in the phone navigation menu. The circular header buttons use a lightly translucent, skin-colored fill; the title pill uses an opaque card fill so underlying text cannot interfere with its label. Both share a fine border and inset highlight, without blur or backdrop filters. Content scrolls behind them, and gaps between controls pass pointer input through to the page. Initial flow spacing keeps the page heading and first controls clear of the floating navigation and safe areas. Hover, pressed, expanded and keyboard-focus states remain distinct. Reduced-transparency and higher-contrast preferences use opaque control fills while the surrounding header stays transparent.

On phone and wide layouts, `PageHeader` shows the full page heading at the top of the content. Wide sidebar company selection and title-bar tabs stay available while scrolling, without a duplicate breadcrumb or scrolling title. On phone, the scrolling title stays hidden while the full heading is visible. Once the entire heading scrolls above the usable content area, the title fades and slides into the centered pill between the menu and search buttons, with a 44px minimum height; long titles wrap. Scrolling back reveals the full heading and hides the scrolling title. The transition uses the shared 180/120ms open/exit timing and honors reduced motion; it never changes content spacing or scroll position. Visibility follows the actual heading and header geometry, including wrapped headings, safe areas and layout changes, rather than a fixed scroll distance.

The phone scrolling title uses the current `PageHeader` title, including a selected Settings section. It is a label, not a button, and omits descriptions, counts and actions. Page and section changes clear the previous phone title. Short pages that never scroll past their heading have no scrolling title. Wide sidebar company selection and tab controls remain separate from the full content heading.

Substantial entry forms, multi-section details/history and long independent option lists use dedicated pages inside the existing shell on phone and wide layouts. Do not imitate a work page with an enlarged modal, scrim, floating island or focus trap. Settings is the explicit exception: a large window on wide layouts and full screen on phone. Keep one page heading and a clearly named Back action for work pages. Use shared page widths, section spacing and aligned content edges; related fields can share columns on wide layouts and stack on phone. The register is not repeated beneath its task. Return, draft and pending-save behavior are owned by [spec.md](spec.md#page-workflows-and-small-popups).

Reserve popups for confirmations and up to four short actions/options. A small phone choice sheet uses the established rounded corners and `--sheet-island-gap: 12px` safe-area inset; wide popups stay attached to their trigger or centered for confirmation. Searchable field suggestions, calendars and date-range presets remain normal field popups or islands, including date presets with more than four choices. Other longer standalone selections use a page with a heading, optional search and Back. Never stack work dialogs or show the same action in both a page header and its action footer. A primary save belongs at the end of the form, aligned right on wide layouts. Use the page Back action to leave; do not repeat it as Cancel or Close in the footer. Keep distinct review-step navigation and destructive actions separate. Form actions remain reachable with a short viewport or open keyboard. Use shared button sizes and focus, hover, disabled and pending states.

### Wide work tabs

On wide web and Electron layouts, retain sidebar-top company selection and one thin 40px tab row (44px coarse pointer), aligned with the sidebar's top row. The latest reference removes split view entirely. The selected tab connects to the page: rounded upper corners, a lower edge open onto the same background as the page, and no divider drawn beneath it. Inactive tabs remain on the title-bar surface. Avoid a boxed or floating pill around the selected tab. + sits directly after the last tab, with remaining space usable for window dragging. Do not add browser navigation/address controls, place tabs above the sidebar or add a breadcrumb prefix. Keep existing skin colours, accessible names, close controls and overflow scrolling. Shared height tokens also size the native drag strip; preserve caption insets. Phone, Android and signed-out sizing stays unchanged.

In expanded navigation, the sidebar company control shows its name and a clear dropdown affordance; in the compact rail, use an accessible icon trigger with the full name in its tooltip. Preserve the company menu and permission behaviour. Phone company selection stays in its existing navigation menu. Sidebar links and ordinary page search change the current tab's page without adding a tab or moving the tab. + opens the picker to add a new tab only after a work page is chosen; cancelling it leaves the strip unchanged. Separate tabs may show the same page. Keep full page headings in the content below. Remove split/separate menus, toolbar actions, paired-tab visuals and resizer controls rather than leaving dormant implementations.

The workspace shows one page at a time. Other open tabs retain local state and scroll while hidden. Retain responsive summary-card reflow for narrow page widths without split-specific selectors. Existing modal and uncertain-save protections remain. When visible in the demo, the sample-data notice uses the page background without inserting a contrasting band between the active tab and its page.

Use the same 768px breakpoint as the shell. Phone layouts and Android have no work tabs. Only the current page is interactive; other retained pages stay hidden, and each page keeps its own scroll container. Normal phone page transitions stay unchanged. Wide tab selection uses the existing brief page-enter motion, without animating hidden pages; reduced motion removes travel. Behaviour, lifetime and access rules are owned by [spec.md](spec.md#work-tabs-on-wide-layouts).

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

  | `PageLayout` width   | Token                   | Maximum | Use                                                              |
  | -------------------- | ----------------------- | ------- | ---------------------------------------------------------------- |
  | `compact`            | `--content-max-compact` | 800px   | Short lists and focused tasks, including Devices                 |
  | `standard` (default) | `--content-max`         | 1120px  | Raw material and Recycle bin                                     |
  | `wide`               | `--content-max-wide`    | 1480px  | Home overview and registers with many columns or adjacent panels |

- Choose width for the content, not the monitor. A short list or a few table columns do not justify `wide`; phone pages keep the available width and existing gutters.
- Work forms use the shared compact or standard page width according to their fields. Small choice sheets leave `--sheet-top-gap: 16px` above the usable screen and `--sheet-island-gap: 12px` around the floating panel, with `--radius-overlay` on all corners. Existing approval and field-control geometry remains available for focused short interactions.
- Phone navigation uses `--phone-nav-max-w: 320px`, capped by the viewport minus `--phone-nav-peek: 56px`. The left-edge swipe area is `--phone-nav-swipe-w: 20px` wide. Navigation motion uses `--duration-navigation: 220ms` with the shared drawer easing and follows the finger during a swipe.
- Calendar geometry: `--calendar-w: 320px` on wide layouts and `356px` on phone; day circles use `--calendar-day-size: 40px / 44px`. Wide layouts with coarse pointers use a 360px calendar and 44px day circles. `--calendar-gap: 4px` and `--calendar-padding: 12px` keep the grid and popup insets consistent. The phone sheet constrains the calendar to its available width.
- The wide Settings window is capped at 960px by 720px with at least 24px viewport clearance, shared overlay corners and independently scrollable navigation/content. Phone Settings uses normal full-screen shell scrolling; detailed management tasks use the shared work-page widths.
- Spacing uses a 4px base, with optical adjustments where the layout needs them.
- Body type is self-hosted Inter Variable. Headings use self-hosted Geist Variable.
- Appearance settings use a range slider with minus and plus buttons to adjust text from 90% to 150% in 5% steps; the selected percentage is always visible. The preference stays on the device, applies across web/Electron/Android via the shared renderer, and updates text without zooming layout dimensions. Long labels wrap as fonts grow. Light/dark mode changes smoothly interpolate the live semantic palette over 200ms (surfaces, borders and accents, with contrasting foreground colors changing near the midpoint), not snapshots of the whole page. During the switch, control hover-color easing pauses so buttons, fields, labels, borders and navigation track the live palette without lag, while other movement remains available. Rapid changes reverse smoothly. Initial boot and reduced-motion preferences skip decorative mode animation.
- Weights and counts use tabular numerals; numeric columns align right. Units have lower emphasis than their values.
- Secondary labels can be smaller than the base body size. Forms retain readable phone input text and sufficient touch targets.
- Calendar day circles fit their seven-column grid. Very narrow phone widths reduce their diameter below 44px to avoid overlapping targets; other phone controls keep the shared touch size.
- Control sizes are minimums, not text masks. Keep units, selected values and action labels fully readable, including descenders. Compact selects use `layout="content"` and size from their text, padding and arrow; do not force a narrow width. Full-width selects use `layout="field"` and wrap long values. Text buttons, input groups and form headings grow or wrap when text needs space. Unit/prefix/suffix addons never shrink into the input.

## 3. Components, skins and interaction

### 3.0 Shared components

Use the app-owned components in `components/ui`. Base UI supplies accessible interaction behavior; shared styles supply the app's appearance.

| Component                           | Contract                                                                                                                                           |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Button`                            | Shared size scale; `default`, `capsule` and `circle` shapes; consistent primary, outline, secondary, ghost, destructive and link styles            |
| `Input`, `InputGroup`, `Field`      | Persistent labels, inline validation, clear focus and aligned prefix/suffix controls                                                               |
| `Select`, `Combobox`, `PickerField` | Editable master fields keep attached typed suggestions; more than four button-only choices use a dedicated selection page, except date presets     |
| `DateField`, `Calendar`             | Typed dates and calendar selection share one value; centered month header, equal navigation controls, seven equal columns and six stable week rows |
| `Card`, register components         | One surface with deliberate grouping; avoid unnecessary card-within-card wrappers                                                                  |
| `Dialog`, `ConfirmDialog`           | Named purpose, accessible dismissal and clear confirmation; scrollable body with reachable actions                                                 |
| `LoadingButton`, `Skeleton`, toast  | Pending state stays in place; task feedback is brief and readable                                                                                  |
| `PageHeader`                        | Title, optional context and one main action; shared alignment across routes                                                                        |
| `PageLayout`                        | Token-based `compact`, `standard` or `wide` content width; centers the whole page and shares section spacing                                       |
| `WorkPage`                          | One task heading and Back action, retained parent context, aligned sections and one primary action at the end                                      |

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

**Palette rules**

- Each skin keeps one hue family across its surfaces, actions and selected states. Tokyo is the coordinated indigo default.
- Backgrounds, sidebars, muted fills and accent fills stay low-chroma and calm. Cards and popovers stay the neutral reading surface.
- Foreground, muted foreground and secondary foreground keep readable contrast in light and dark modes.
- `primary` is the action color, `accent` is the selected state, and focus uses the primary ring. Hover, selected and focus states stay distinct.
- Semantic meanings stay stable: accent actions, green success, amber attention, rose destructive, and neutral info. Status colors keep a readable foreground and an opaque soft surface in every skin; the same semantic green, amber and rose tokens are shared by all five skins in both modes.
- The registered `@property` initial values mirror the Tokyo light palette and stay synchronized with it.

Every skin has light and dark colors. Mode is selected separately: **System**, **Light** or **Dark**. System follows the device preference live. Appearance displays three radio-card choices: each has a preview of the selected skin in the named mode, and System splits a light and dark view. On wide layouts the previews show a small app workspace; on phone they show compact phone screens. These previews reuse the live skin palette and remain recognizable when the surrounding app changes mode. The selected card uses a static accent border and background, without a checkmark or traveling selection indicator. Skin previews below show the current mode and use only their border to mark selection.

- `data-skin` selects semantic color tokens; `.dark` selects the dark palette. Nested previews use the same tokens as the app.
- Mode persists under `kataria-theme`; absence means System. Skin persists under `kataria-skin.v1`; an absent or invalid value uses Tokyo.
- Changes apply immediately and synchronize across tabs. Blocked storage still permits selection for the current window.
- [theme-init.js](public/theme-init.js) applies saved settings before paint. The theme hook updates the browser theme-color and reports the resolved background through the platform adapter.

### 3.2 Focus, keyboard and motion

- Keep visible focus on all interactive controls. The shared outline is 2px with space outside the control; clipped groups reserve focus room.
- Use native labels, fieldsets and radio groups. Icon-only controls keep a meaningful accessible name.
- Menus and dialogs support keyboard navigation, Escape and focus return. Opening the phone drawer returns focus to its menu control when closed.
- A skip link moves keyboard users to the main content.
- `Ctrl/Cmd K` opens page search; arrow keys choose a result and Enter opens it. `Ctrl/Cmd ,` opens Settings. `Ctrl/Cmd B` toggles the wide sidebar outside editable controls.
- Shell shortcuts respect open confirmations and protected pending/uncertain saves, keeping the active task in place.
- Motion explains a state change: short color transitions, a brief page enter/exit and directional navigation drawers/small choice sheets. Repeated animation is reserved for active loading indicators. Do not animate every field, card or table row on routine updates.
- Adjacent single-selection choices such as phone sign-in methods, calendar quick dates, history layout and master category links share one token-driven selection surface; it moves with the shared 180ms enter timing and honors reduced motion. Appearance mode cards instead mark the active item immediately, with no moving indicator or selection-color delay. The main app sidebar also changes its active item without a separate color transition. Keep the underlying radio/button/link and focus state unchanged.
- Overlays use one CSS transition driven by Base UI starting, ending and closed states. Exit styles remain applied until removal, and interrupted opening/closing reverses from the current position without flashing.

**Shared motion contract**

- `globals.css` owns every motion value. Components and JS do not keep one-off durations or easing curves.
- Timing categories: `--duration-fast` 100ms feedback; `--duration-morph-open` 180ms enter and resize; `--duration-morph-exit` 120ms exit; `--duration-navigation` 220ms drawer; `--duration-theme` 200ms theme interpolation; `--duration-loading` 1000ms spinner; `--duration-skeleton` 2000ms pulse.
- Easing categories: `--ease-out` for feedback; `--ease-morph` for enter/exit and `--ease-drawer` for navigation both alias `--ease-out`. Keep `--ease-theme` for the mode switch and `--ease-linear` for loading rotation. CSS morphs and the JS enter/exit kind share `--ease-morph`, so changing that one token affects both.
- `ui/lib/motion.ts` provides `getMotionTiming(kind)` for WAAPI (milliseconds plus a CSS easing string) and `getMotionTransition(kind)` for `motion/react` (seconds plus parsed easing). Kinds: `feedback`, `enter`, `exit`, `navigation`, `theme`, `loading`. The helpers read the CSS tokens at call time instead of keeping a JavaScript copy, resolving `var(--other-token)` aliases before parsing; when styles are unavailable they return zero-duration timing, so rendering never waits on a missing value.
- Consumers in the same category share one timing. Distance does not change the speed; only the category does.
- Theme interpolation animates the semantic tokens with the shared theme token and easing, switches foreground contrast near the easing midpoint, cancels and reverses from the live color, follows reduced-motion live, and pauses control color transitions so controls track the live palette.
- Spinners and skeleton pulses use the loading tokens and stay active only while work is pending. The built-in `animate-spin` and `animate-pulse` utilities read `--duration-loading` and `--duration-skeleton`.
- `prefers-reduced-motion` removes decorative motion, transitions and animated scrolling. Higher-contrast and forced-color preferences keep controls usable.

## 4. Screen recipes

### Register loading

Business lists load automatically near the end of the scroll area. Show a quiet loading indicator and clear end state; expose accurate loaded/matching counts when available. Never add page-size selectors, page numbers, Previous/Next page controls or a routine Load more action. Server batching is owned by `spec.md` Section 7.

Keep the create action in the page header when a register is empty; do not repeat it inside the empty state. With no matching records, show Clear all once in the empty state rather than repeating it beside the filter chips.

Keep existing rows and the scroll anchor when another batch arrives or fails. A failed next batch gets inline Retry without clearing the list or draft. Announce loading/error/end states accessibly, keep keyboard focus stable and let staff reach surrounding navigation. Virtualized wide tables and phone cards retain readable row semantics, variable-height content and the same actions; measuring or recycling rows must not jump the viewport.

### Board and list views

Home provides the main company-wide process Board and its matching List, showing stock, job work, returns and pending work together. Start this overview on Board. Keep one heading, toolbar, set of criteria and primary create action. The focused registers remain available for detail. Switching presentation retains criteria and the loaded dataset. The view choice may live in the route query; it does not create another work tab or persist business data.

Boards use quiet column headers with accurate counts and wrapping record cards. Separate identity, recorded quantity and secondary facts with spacing rather than nested boxes. Use the existing semantic status tokens; quality and recovery indicators retain their own labels. Keep unknown weights explicit and distinguish loaded counts from full totals.

Wide layouts show adjacent columns. Phone columns fit inside a labelled, keyboard-scrollable horizontal region with visible neighbouring content and touch scrolling; the screen itself never gains horizontal overflow. Use shared card/control radii, focus, hover, pressed states and motion tokens. Reduced motion removes decorative travel. Large datasets keep bounded mounted rows/cards and existing automatic loading rather than adding pagination or routine Load more controls.

An available Move action opens the same real work page as dragging. Drag handles do not interfere with record links or touch scrolling. Mark supported targets clearly, announce the requested action, and keep the card in its recorded group until the server confirms the result. Cancel, failure and uncertain saves retain the existing task protections. Order and sales/dispatch coverage is clearly marked as not recorded yet while their workflows remain open; those areas have no fake counts, cards or mutation controls. Do not add a fake status editor or decorative progress steps. Grouping and permitted business actions are owned by [spec.md](spec.md#kanban-lists-and-orders).

### Home

Show the active company's process overview using the Board and list views recipe. Preserve useful received-weight, receipt and sender facts without adding quantities from different stages together. Each record explains its location or progress and any recorded pending reason; worker cards name the worker. Company setup, empty, partial loading and failure states remain actionable.

### Raw material and receipt form

The register combines a clear page action, useful totals and one record surface. Its heading pairs a title with the matching count. A separate toolbar aligns a flexible search field, Filters and a labelled sort picker. Active filters appear as removable, wrapping capsules below it, with Clear all. Filters open a normal work page on phone and wide layouts. Choices update the results immediately; Back returns to the register. Longer field choices open a nested selection page and return to the retained filter page. Search and totals cover all matching records, including those not loaded yet.

Wide rows align supplier/challan, lot/denier, owner, date, receipt net weight and actions. Show current available stock below the receipt weight; sorting Net kg uses the receipt measurement. Sortable headings are real buttons with direction arrows, visible focus and `aria-sort` on the column. The active heading has accent emphasis; rows have subtle hover and focus-within feedback. Use the shared data-row minimum height, readable secondary labels, right-aligned tabular weights and wrapping supplier/owner names. At intermediate widths, owner details move beneath the supplier. Reference, date, weight and action columns use text-relative widths; a named, keyboard-focusable scroll area keeps wide tables readable when enlarged text needs extra room. Phone receipt cards preserve the same records and actions without horizontal table scrolling; supplier and weight can wrap on narrow screens. Search spans a full row; Filters and sort share the next row when space permits and wrap independently when needed. Use the shared automatic-scroll loading, failure and end states without a pagination footer. Empty search/filter results retain the toolbar and offer Clear all.

The receipt or master record's name is its single details/edit entry point, with an accessible action name. Do not repeat it as a separate Edit icon or button in that row/card. Keep distinct Stock and History actions beside the record. Phone receipt footers put owner/party facts above a right-aligned, wrapping action row so enlarged controls remain reachable.

The shared create/edit form uses a dedicated work page at every width. Date, supplier and owner share a row; gross, tare and net share a softly grouped surface in that order; lot, denier and supplier challan number share a reference row. Phone fields stack in the same order. Keep headings brief and align header/body/action insets. Weight gets derived inner corners. Validation stays beside the relevant field. Keep one Save action at the end of the form; Back returns to the parent. For a new receipt awaiting confirmation, keep the submitted fields readable and locked, with an inline status and labelled Check save status and Retry original save actions. Explain a disabled retry and prevent navigation from losing the unresolved reference. A confirmed receipt returns normally; a definitively rejected first save keeps the fields editable for correction. Use the existing notice, button, focus and loading patterns. A delete action is visually distinct and requires confirmation. Entry history uses a dedicated page too.

Gross, tare and net share the established weight group, with optional markers and a short explanation for unknown measurements. All weight-entry groups use this order in both the DOM and visual layout, including corrections and worker-arrival measurements; send forms place gross before tare and the derived net. Net-only actions do not gain extra fields. Optional Bags and Cones use ordinary count fields in the existing form grid. Unknown weight reads Unknown in register rows; its unit is omitted. Summary metrics distinguish known kg and the number of receipts with unknown weight. Show entered receipt counts as secondary text, preserving zero. In send review, show Unknown for an unweighed remainder and No material remaining for an explicit final movement. Only unknown-weight sources show All material moved; source changes reset that choice. Business rules and input limits are owned by [spec.md](spec.md#raw-yarn-pvc-cones-and-dyeing).

### Receipt stock checks and corrections

Use the register's labelled Stock action and the receipt form's weight-correction link to open the same stock work page. Keep a clear heading, Back and aligned sections. Show receipt net, moved quantity, paper balance and available stock as distinct facts; include the last physical observation and its difference when present. Do not style an unknown quantity as zero. The register uses compact Stock check needed / Stock difference badges only when relevant.

Check and correction forms replace the content within this same surface. A physical check starts with an empty remaining-net-kg field. A correction starts from freshly loaded measurements, calculates net from entered gross/tare, and asks for a reason. Keep the current facts visible above both forms. Existing stock evidence uses plain actor/date/quantity rows with automatic loading of earlier records; correction rows retain old/new measurements and the reason. Stock viewers can inspect facts/evidence but do not see write actions.

Retain captured fields while a save is uncertain; offer Check save status and an explicit retry of the same save. Prevent repeated edits/dismissal while its outcome is unresolved. A stale physical check clears its old quantity and offers Reload stock and re-enter. A confirmed save reloads current stock rather than painting its earlier saved balance. Behavior and limits are owned by [spec.md](spec.md#physical-stock-checks-and-retained-evidence).

### Job-work send, receive and pending stock

Use the standard register width and shared toolbar. Send to job worker lists issued sends with current worker balances; Receive from job worker lists real arrivals with automatic-scroll loading. Wide tables align references, dates, quantities, matching status and actions. Phone cards expose the same facts and actions without horizontal scrolling. Keep actual received weight, recorded pending weight and explicit responsibility state distinct; show unknown weights as Unknown without a kg suffix. Quantity rules belong to `spec.md` Worker-return balances.

Send and receive use dedicated work pages on wide and phone layouts. Send groups source/worker, weights/tare, then planned cone groups; show available stock by its picker, derived net by gross/less, and review before issuing. Arrival starts with one physical portion; add portions only when separate handling is needed. Keep optional measurements, counts, quality, original-send links and reference details together per portion. Use a disclosure for extra references and source contributions; do not ask for an estimated sent-weight allocation. Match or update the same arrival; retain portion order and independent matching/QC states. Planned cone groups show counts and colours without inferred weights. Keep one action row, inline errors and drafts on failure. Explicit completion uses a short review inside the send-details page; uncertain saves retain the form with status-check/retry actions.

Details show the issued snapshot, pending batch quantities, receipts and retained changes using the shared Change history recipe. Label unmeasured return weights and unknown tube basis explicitly; flag changed colors without an error style. Printing uses a separate plain A5 document surface independent of screen skin, with no app navigation or controls.

Missing yarn and responsibility stays inside send details, using the same section spacing, fact grid and plain batch surfaces. Show reported, open, still-settled and actual-recovered quantities separately, including unknown measurements. Present one inline action form at a time for declaration, partial/whole settlement, partial/whole reopening or physical completion. Keep figures visible beside the action, use persistent labels and explain its effect in one short paragraph. Role-specific actions appear only with their granted permission. Preserve fields and prevent dismissal during uncertain saves; offer Check save status and Retry original save. A stale action reloads the current send before re-entry. Responsibility history uses retained actor/time and before/after quantities, with automatic loading rather than page controls. Business rules are owned by [spec.md](spec.md#worker-return-balances).

Recovered yarn uses the existing arrival form with one per-portion checkbox, off by default. Record recovered yarn from a closed send preselects its worker, original send and recovery checkbox without copying sent weight or counts. Show pending missing-case allocation in arrival details and as a count of recovered portions in the register; do not imply a known case count or use an allocation-pending badge as a QC failure. Keep matching and quality badges separate. Changing recorded recovery status uses the existing correction-reason field and retains the form on rejection. Rules are owned by [spec.md](spec.md#worker-return-balances).

### Recycle bin

Show the record's identity, company and relevant timestamp. Restore is the clear action. Recycle bin uses the same search, filter, sort and automatic-scroll loading as raw material. Use the same register and dialog language.

Where retained stock evidence protects a source, show Retained for stock evidence in place of an expiry date. Keep those records out of deadline filters and after dated records when sorting by expiry.

### Change history

Use a chronological list with version, author, timestamp and change kind. Show the retained-period scope and a clear empty/expired state following `spec.md` Part 1 History and recycle bin. Present record fields and recipe/location groups in business terms; raw snapshot JSON is not the primary view.

Provide a labelled Side by side / Stacked switch for the selected change. Side by side places Before and After in adjacent columns; Stacked puts Before above After. Start with Stacked on phone and Side by side on wide layouts when no device choice exists; retain the choice under `spec.md` Section 13. Both modes keep field alignment, readable wrapping and the same values and actions.

Show added values with green emphasis, removed values with red emphasis and changed values as a before/after pair. Use shared semantic diff tokens through the existing token/skin system. Include labels or plus/minus markers so color is never the only signal, and keep contrast in light, dark and forced-color modes. Keep long values escaped as text; never interpret stored business content as markup. If before-values are unavailable for a legacy change, label the gap rather than inventing a difference.

Restore remains subject to current permissions and stock validation, with confirmation before applying a retained version. Keep the comparison readable on its dedicated work page, without resetting selection or scroll on a layout switch.

### Masters

Use one Masters route with wrapping capsule links for Companies, Parties, Color book, Denier/quality and Tare items. Keep the selected list in the URL so Back and direct visits work. Use standard page width, shared search/sort and automatic-scroll loading, wide tables and phone cards. Show the selected list's scope beneath its navigation; shared lists are independent of the active company.

Each list has one Add action. Record detail/edit forms use dedicated work pages; short name-only creation may remain a small popup. Use compact page width for short forms and standard width for company, party and color forms. Pair related fields on wide layouts and stack them on phone. Persistent labels and inline errors remain readable, and a failed save keeps the draft. Location and recipe groups use the shared surface padding and radius without extra enclosing cards. Tare weight entry shares a unit selector and an expandable averaging helper. History follows the shared Change history recipe and its confirmation before restoring a retained version. Deletion availability is owned by `spec.md`.

### Devices and approval

Device rows prioritize name, platform, sign-in context and current-device status. Separate approval and revocation actions. QR and typed-code approval share the same outcome and clear pending/error states. Keep the QR quiet zone opaque and high-contrast in every skin.

The signed-in sessions surface is a simple list, without register search, filters, sorting controls or pagination. Wide layouts use three columns: Device, Last active and Actions. Group the platform icon, wrapping name, This device marker and platform label in one large identity target, with a quiet trailing chevron. Selecting it opens a device-information page; show the exact last-active time and available diagnostic information there. Do not repeat a Details button or expand technical text inside the list. Phone rows stack identity above a Last active/Revoke footer. Revoke stays a separate labelled outline button on both layouts; the current session has no revoke action. Use shared register colors and row dividers, compact page width and matching loading rows. Long names and device information wrap within their surface. Back returns focus to the selected device.

Device approval starts with two labelled actions: **Scan QR code** and **Enter login code**. Use a content-sized, 480px maximum dialog on wide screens and a floating sheet on phone that morphs between method, code, review and success content. Keep the heading, method choices, fields and actions aligned. Full codes accept paste, uppercase and group into fours; a scanned request shows the claimed device and account before asking for the last four characters. Keep explicit approval, inline errors, retry and a clear success/Done state.

The QR scanner opens as a full-viewport view on every shell. A fixed header provides Back and a title; a live camera fills the available stage. Four equal corner marks outline a centered square, capped by `--scanner-frame-size: 288px`, the stage width and its height. Corners use `--scanner-corner-size: 36px` and `--scanner-corner-width: 4px`; reserve `--scanner-feedback-space: 64px` beneath the guide. The decoder reads this marked area. Dim only the camera outside the frame. An opaque footer explains what to scan and offers **Enter code instead**. Show camera startup, denied/unavailable, retry and unrecognized-QR states. Stop camera tracks when scanning succeeds, the scanner closes or the app becomes hidden. Keep controls inside safe areas and the native window inset; honor reduced motion.

### Settings

Settings is a large floating window on wide layouts, with a quiet scrim, one Close settings action, a three-link section navigation and a scrollable content pane. The default wide section is Appearance. The window uses shared dialog focus and dismissal behavior and preserves the workspace behind it. Phone Settings is full screen inside the shell: the index shows Appearance, Updates and Security, and each section has one heading and Back to Settings. Do not add a search field for three fixed links or repeat the selected section as a breadcrumb and heading. Sections use the `section` query parameter, including direct section links and browser history. Both presentations share controls and saved values. Appearance has mode previews and named skin tiles. Detailed staff/role management opens normal child work pages outside the window; Back returns to the retained Security section. The phone scrolling title follows Section 2.0. Update and security controls explain their current state and next action without exposing implementation details.

Security uses stacked sections with shared spacing, fine dividers and existing form controls. Keep sign-in codes visually separate from staff/roles, Telegram administrators and management history. Numeric Telegram IDs and stable audit targets wrap without forcing horizontal scroll. History uses plain action, target, time and actor rows. Reuse the same authenticator continuation for protected owner changes; keep drafts and inline errors when rejected or uncertain. Administrator removal uses the shared confirmation dialog. Lists load further pages automatically with an inline retry on failure. The fixed primary Telegram ID has no edit/remove action. Authorization and visibility rules are owned by [spec.md](spec.md#telegram).

### Sign-in and downloads

Signed-out pages share the product identity, appearance control and restrained panel system. Staff start with one username/mobile/email field, then enter the owner's code on the same surface; keep a rejected code visible for correction. Owner sign-in and setup/recovery are separate actions using the same form language. There is no public signup or staff QR/approval-method selector. Existing owner proof controls remain separate pending the owner-security discussion in [spec.md](spec.md#owner-access-and-recovery).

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
