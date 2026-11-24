# App design

## 1. Shared design system

One design system serves the shared web, Electron and Android bundle. Layout follows viewport width, not shell.

Keep the sliding phone sidebar and shared visual identity. Apply interaction and visual fixes at the shared component level so all screens stay consistent across phone and wide layouts.

Tokens define geometry, spacing, type and motion; components define interaction; skins supply color. Screens compose shared pieces without inventing control styles.

| Source                                                                                                                                              | Owns                                                                          |
| --------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| [globals.css](src/main/ui/globals.css)                                                                                                              | Semantic colors, geometry, density, type, focus and motion tokens             |
| [UI components](src/main/ui/components/ui) and [primitives.css](src/main/ui/components/ui/primitives.css)                                           | Buttons, fields, pickers, calendars, menus, dialogs and their shared geometry |
| [shell.css](src/main/ui/components/shell.css) and [work-tabs.css](src/main/ui/components/work-tabs.css)                                             | Navigation, page headers, wide work tabs, company controls and settings       |
| [screens.css](src/main/ui/styles/screens.css), [signed-out.css](src/main/ui/styles/signed-out.css), [job-work.css](src/main/ui/styles/job-work.css) | Metrics, registers, receipts, job work, devices and signed-out screens        |
| [process-overview.css](src/main/ui/components/process-overview.css) and [register-board.css](src/main/ui/components/register-board.css)             | Process controls, board columns and record cards                              |
| [history-diff.css](src/main/ui/components/history-diff.css)                                                                                         | Before-and-after change comparison layout and diff styles                     |
| [use-theme.ts](src/main/ui/hooks/use-theme.ts)                                                                                                      | Named skins, color mode, text scale and persistence                           |
| [device-approval.css](src/main/ui/styles/device-approval.css)                                                                                       | Device approval choices and code entry                                        |
| [camera-scanner.css](src/main/ui/styles/camera-scanner.css)                                                                                         | Live camera scanners: the QR scanner and the weight scan                      |
| [masters.css](src/main/ui/styles/masters.css)                                                                                                       | Master-list navigation, detail forms and recipe and location groups           |
| [spec.md](spec.md)                                                                                                                                  | Business behavior, permissions, save rules and shell capabilities             |

Use plain English, a clear reading order and one clear primary action per screen. Show real records and totals. Empty, loading and error states must explain the current task. Never add decorative charts, dummy activity or promotional copy.

## 2. Geometry and layout

### 2.0 Two presentations

The phone layout applies below **768px**. The wide layout starts at **768px**. CSS and `useFormFactor` share this breakpoint regardless of host shell.

| Element             | Wide                                                                                 | Phone                                                                     |
| ------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------- |
| Navigation          | Sidebar that is fully open or fully closed; no partial rail                          | Full-height menu beneath the page; the page slides right to reveal it     |
| Default sidebar     | Closed from 768px to 1023px; open at 1024px and above                                | Closed until opened                                                       |
| Header              | Sidebar-top company picker and Close sidebar; tabs start at its right in the top bar | Circular menu and search buttons around a full-width scrolling title pill |
| Main content        | Dense register tables and adjacent panels                                            | Single-column sections and receipt cards                                  |
| Primary page action | Labelled capsule with an icon in the page header                                     | Short labelled frosted capsule floating at the bottom right               |
| Entry form          | Dedicated shell page with grouped fields and aligned actions                         | Dedicated shell page with stacked fields and reachable actions            |
| Settings            | Large floating window with section navigation                                        | Full-screen Settings with section links and Back navigation               |

**Sidebar and navigation**

- The sidebar choice is remembered and overrides the width default. Content scrolls inside the shell while navigation and header stay mounted; loading routes show their skeleton inside the shell. Safe-area and native window-control insets keep controls reachable.
- **Wide sidebar:** Two states only—open and closed. Its top row holds the company picker (primary company mark, name, full name in accessible trigger and dropdown chevron) and a circular ghost Close sidebar button. Closing slides the column and fixed-width panel together over `--duration-navigation` with `--ease-drawer` so text never reflows mid-slide; reduced motion switches instantly. When closed, the sidebar is inert and hidden from keyboard and assistive technology, and an Open sidebar button leads the content top bar at the same height before any work tabs. Clicking either toggle moves focus to its counterpart; `Ctrl/Cmd B` moves focus only when it would otherwise be lost. Both buttons are no-drag controls inside native drag regions.
- **Phone drawer:** Fills the full height behind the page with no enclosing card or outer gap, staying inside safe-area insets. Its header pairs the brand with an opaque circular close button, followed by a Company card (with caption and dropdown chevron), grouped sections and a Settings footer.
- **Phone drawer motion:** Opening slides the page and its dimming layer right over the sidebar background, clipping exposed left corners to `--radius-navigation` with a fixed shadow. Corners and shadows never animate mid-slide or swipe; both clear on close (including completed swipes, cancelled transitions and live reduced-motion changes). Open via Menu or a left-edge swipe; dismiss via left swipe, tapping the dimmed page preview (without activating its controls), Escape or the close button. Focus is trapped while open and returns to Menu on close; the drawer scrolls independently on short screens. Keep the closed drawer mounted and hidden, owning its open state so toggling does not rerender the shell.
- **Navigation rows:** Sit on `--sidebar` with small sentence-case muted section labels. Rows use 18px icons on wide layouts (36px height, 44px for coarse pointers, `--radius-control`) and 20px icons on phone (48px capsules, wrapping long names), with `--sidebar-hover` and `--sidebar-pressed`. The active page uses `--sidebar-active`, `--sidebar-active-foreground`, primary icon and medium weight. Universal search (`Ctrl/Cmd K`) sits directly beneath the top row; Settings occupies the bottommost row above a fine divider. There is no Account menu; signing out lives in Settings > Security.

**Phone header, search and page transitions**

- **Floating controls:** Phone header buttons, the visible scrolled title pill and the bottom-right floating primary action capsule float above the scrolling page with no header bar, border or screen-wide scrim. They share a translucent frosted surface (`10px` backdrop blur), fine border and inset highlight; hidden titles drop backdrop blur. Gaps between header controls pass pointer input to the page. Initial flow spacing clears the floating controls and safe areas. Reduced-transparency, higher-contrast and forced-colors modes switch controls to opaque fills without blur while keeping the surrounding header transparent.
- **Back chevron:** When a phone page has a Back action, a circular chevron replaces Menu; wide work pages show the same icon beside the heading. Use a 24px chevron box for header and work-page Back controls, and a 22px box shifted left 1px for circular sheet, dialog and scanner Back controls. Nested pages restore the previous Back action on close.
- **Phone search:** Expands from Menu and Search into one search pill paired with a separate circular Exit search button (10px header gap), using composited transform and opacity animations. Exit search closes it and restores focus to Search.
- **Page transitions:** Keep the current page visible while the destination code loads. Phone navigation overlaps the outgoing and incoming surfaces using the shared enter and exit timing and resets scroll when the destination appears. Re-selecting the current page does not restart motion. Wide work tabs switch directly to retained pages and restore their scroll position.

**Page headings and scrolling title**

- `PageHeader` displays the full heading at the top of the content on both layouts, with description below. Wide layouts vertically center header actions with the heading, moving actions to their own row if they do not fit; keep headings on one line when they fit the page width.
- On phone, the scrolling title pill stays hidden until the entire heading scrolls above the usable area (tracked from actual heading and header geometry, not a fixed pixel offset). It then enters centered between Menu and Search (44px minimum height, wrapping long titles) using shared enter and exit timing without shifting content. It is a non-interactive label carrying only the current `PageHeader` title (including a selected Settings section), omitting descriptions, counts and actions. Page and section changes clear it; short pages never show it.

**Dedicated work pages versus quick popups**

- Substantial forms, multi-section details and history, and larger workspaces use dedicated shell pages (`WorkPage`), never enlarged modals, scrims, floating islands or focus traps. Settings is the one exception (see [Settings](#settings)).
- Group Back with the work-page heading using the same spacing in loading skeletons. Related fields share columns on wide layouts and stack on phone; do not repeat the parent register underneath. Put one primary save action at the end of the form (right-aligned on wide), and never repeat it in the header or duplicate Back as Cancel or Close in the footer. Keep review-step and destructive actions separate. Actions must stay reachable on short viewports or with an open keyboard.
- During an uncertain stock or security save, keep submitted fields readable and locked with inline status plus **Check save status** and **Retry original save** actions; explain a disabled retry and prevent navigation from discarding the unresolved reference. A definitively rejected save keeps fields editable. Workflow, return and draft rules are owned by [spec.md](spec.md#page-workflows-and-small-popups).
- Use inline controls, anchored wide popups or phone choice islands (`--radius-overlay`, `--sheet-island-gap: 12px` safe-area inset) for quick choices and filters. Center wide confirmations and keyboard-driven search. Keep choice lists viewport-bounded, scrollable and searchable when long; nested field choices return to the outer surface. Never stack work dialogs.

### Wide work tabs

- Wide web and Electron layouts show one tab row aligned with the sidebar's top row on a seamless workspace canvas (no bottom divider, balanced sidebar-aligned insets). Height is 52px for fine pointers and 56px for coarse pointers; shared height tokens also size the native drag strip and preserve window-caption insets.
- Tabs are detached full-radius capsules: elevated card for active, soft muted fill for inactive, with accessible names, close buttons and overflow scrolling, followed by a matching circular `+` button. Remaining space after `+` stays draggable. Do not add browser address or navigation controls, place tabs above the sidebar, add breadcrumb prefixes or add split-view or paired-tab controls.
- Dragging lifts the actual tab and moves it horizontally within the visible strip. A soft fill marks its original slot while neighbouring tabs slide into the proposed order. The close button and `+` stay separate controls. See [Focus, keyboard and motion](#32-focus-keyboard-and-motion) for drag timing.
- Sidebar links and page search navigate within the current tab without adding or moving tabs. `+` opens an anchored menu of permitted work pages (excluding popup-only pages like Settings); separate tabs may open the same page. Keep full `PageHeader` headings in the content below.
- Only the active page is interactive. Hidden pages retain local state and scroll containers. Selecting a retained tab shows its page directly. Summary cards reflow for narrow widths without split-specific selectors.
- Phone layouts and Android have no work tabs. The wide top bar renders only when work tabs or native window controls need it.
- In demo mode, show the sample-data notice as one quiet centered line on the page background with a small UI demo capsule (never a contrasting banner) on both layouts.
- Tab lifetime, permissions and save-guard rules are owned by [spec.md](spec.md#work-tabs-on-wide-layouts).

### 2.1 Three shapes

- **Fixed radius:** a shape-scale token independent of width.
- **Capsule:** clamps to half the control's height (equal width and height make a circle).
- **Concentric:** child radius derived from parent radius minus actual shared inset: `max(0px, parent radius - padding)`.

Nested images, cards, menu items, segmented controls and buttons in bars must follow the concentric rule using their actual inset, with symmetrical corner padding so corners never pinch or flare. Center icons and labels mathematically, adjusting optically only when a glyph needs it. Components never introduce standalone radius values.

| Token                            | Value                           | Use                                                    |
| -------------------------------- | ------------------------------- | ------------------------------------------------------ |
| `--shape-xs/sm/md/lg/xl/2xl/3xl` | 4 / 6 / 8 / 10 / 14 / 20 / 28px | Fixed shape scale; mapped to Tailwind radius utilities |
| `--radius-control`               | 14px                            | Fields and short rectangular controls                  |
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
| `--row-h-data`    | 48px; 52px for coarse pointers | 52px                 |
| `--row-h-menu`    | 36px                           | 48px                 |
| `--app-bar-h`     | 60px                           | 68px, plus safe area |
| `--text-body`     | 14px                           | 16px                 |
| `--text-page`     | 30px                           | 28px                 |

**Layout and component dimensions**

- **Sidebar:** `--sidebar-w: 248px`, `--sidebar-icon-size: 18px`; closed width is 0.
- **Page widths (`PageLayout`):** Exclude shell gutters, center the page and shrink to fit narrower viewports. Header, metrics, toolbar, records, notices, footer and loading skeletons share the same edges. Pick width for content, not monitor size; phone keeps available width and `--gutter`.

  | `PageLayout` width   | Token                   | Maximum | Use                                                              |
  | -------------------- | ----------------------- | ------- | ---------------------------------------------------------------- |
  | `compact`            | `--content-max-compact` | 800px   | Short lists and focused tasks, including Devices                 |
  | `standard` (default) | `--content-max`         | 1120px  | Raw material and Recycle bin                                     |
  | `wide`               | `--content-max-wide`    | 1480px  | Home overview and registers with many columns or adjacent panels |

- **Work forms and sheets:** Forms use `compact` or `standard` width based on their fields. Small choice sheets leave `--sheet-top-gap: 16px` above the usable screen and `--sheet-island-gap: 12px` around the floating panel with `--radius-overlay` corners.
- **Phone drawer:** `--phone-nav-max-w: 320px`, capped by viewport minus `--phone-nav-peek: 56px`; left-edge swipe zone is `--phone-nav-swipe-w: 20px`.
- **Calendar:** `--calendar-w: 320px` wide (`360px` wide coarse pointer), `356px` phone; `--calendar-day-size: 40px` wide (`44px` phone and wide coarse pointer); `--calendar-gap: 4px`; `--calendar-padding: 12px`. Very narrow phone screens may shrink day circles below 44px to fit the seven-column grid without overlap.
- **Spacing scale:** 4px rhythm `--space-0-5` to `--space-16` (2, 4, 6, 8, 10, 12, 16, 20, 24, 28, 32, 40, 48, 64px). Semantic aliases: `--space-unit` 4px, `--space-stack` 6px (label to control), `--space-inline` 8px, `--surface-padding` / `--control-px` 12px, `--space-grid` 16px, `--overlay-padding` 20px, `--space-group` 24px (20px phone), `--space-section` 28px (24px phone). The 18px phone gutter is an explicit optical adjustment.

**Typography and sizing**

- Self-hosted **Inter Variable** for body and **Geist Variable** for headings.
- Appearance text scale adjusts from **90% to 150%** in **5%** steps via a range slider with minus/plus buttons and a visible percentage readout. It persists per device across shells and scales text without zooming layout geometry; long labels wrap as text grows.
- Weights and counts use tabular numerals; numeric columns align right with quieter units. Secondary labels may sit below `--text-body`, while phone form inputs stay readable with full touch targets.
- Standalone action buttons and toolbar search and sort are capsules; standalone icon buttons are circles. Give dismissal controls (including the phone drawer X) a visible edge and surface. Text fields, grouped fields and selects use `--radius-control`.
- Control sizes are minimums, never text masks: units, values, descenders and labels must stay readable. Size controls to fit short labels on one line and wrap whole controls to a new row; if a label still wraps at narrow widths or enlarged text, center and balance its lines. Compact selects use `layout="content"`; full-width selects use `layout="field"` and wrap long values. Prefix and suffix addons never shrink into the input.
- Field labels, groups, descriptions and errors wrap cleanly inside their column. Invalid work-page form submission focuses the first visible invalid control after its inline error renders, keeping the draft and field in view.

## 3. Components, skins and interaction

### 3.0 Shared components

Use the app-owned components in [src/main/ui/components/ui](src/main/ui/components/ui). Base UI handles accessible interaction; shared CSS supplies appearance.

| Component                           | Contract                                                                                                                                           |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Button`                            | Shared size scale, capsule labels, circular icon actions and a rounded rectangular `control` shape for grouped controls                            |
| `Input`, `InputGroup`, `Field`      | Persistent labels, inline validation, clear focus and aligned prefix and suffix controls                                                           |
| `Select`, `Combobox`, `PickerField` | Editable master fields keep attached typed suggestions; button-only choices use an in-context list                                                 |
| `DateField`, `Calendar`             | Typed dates and calendar selection share one value; centered month header, equal navigation controls, seven equal columns and six stable week rows |
| `Card`, register components         | One surface with deliberate grouping; avoid unnecessary card-within-card wrappers                                                                  |
| `Dialog`, `ConfirmDialog`           | Named purpose, accessible dismissal and clear confirmation; scrollable body with reachable actions                                                 |
| `LoadingButton`, `Skeleton`, toast  | Pending state stays in place; task feedback is brief and readable; notifications follow [Notifications](#33-notifications)                         |
| `PageHeader`                        | Title, optional context and one main action; shared alignment across routes                                                                        |
| `PageLayout`                        | Token-based `compact`, `standard` or `wide` content width; centers the whole page and shares section spacing                                       |
| `WorkPage`                          | One task heading and Back action, retained parent context, aligned sections and one primary action at the end                                      |

**Surfaces, elevation and controls**

- **Backdrop blur:** Floating sheets, focus popups, modal dialogs and the wide Settings window use a gentle 3px backdrop blur with `--overlay-scrim` extended past the viewport edge; panels remain opaque and sharp. Anchored choice lists and popovers apply frosted blur only beneath their tinted surface. Reduced transparency, higher contrast and forced colors fall back to a plain scrim and opaque surfaces. The sliding phone drawer and full-screen scanner manage their own dimming.
- **Buttons:** Capsules for ordinary labelled actions, circles for icon buttons, `control` shape when paired with fields or grouped controls. Hover and press use distinct semantic colors. Reserve filled destructive buttons for final destructive confirmations; use soft destructive styling for shortcuts and row actions.
- **Elevation:** Layered shadow tokens (contact shadow + soft spread): `--shadow-surface` (resting cards), `--shadow-control` (fields, selects, outline and filled destructive buttons), `--shadow-primary` (filled primary buttons), `--shadow-popover` (anchored choices, toasts) and `--shadow-float` (dialogs, sheets). Pressed and disabled controls drop resting shadows. Dark mode uses deeper shadows with a faint top highlight on floating surfaces.
- **Mixed toolbars:** Fields, selects, textareas and outline buttons in one row share `--control-h`, `--input` border, `--card` fill and `--shadow-control`, with `--control-px` inline padding on text controls.
- **Dialogs and confirmations:** Use `--overlay-padding` around and between header, body and footer, with `--space-1-5` between title and description. Phone confirmations center their header and split the action row into equal-width buttons.
- **Badges:** Soft-filled capsules (`default` accent, `secondary` and `info` neutral, `success`, `warning`, and `destructive` semantic soft fills, `outline` hairline).
- **Empty states (`Empty`):** 48px muted icon circle with hairline edge, section-size title, description up to 24rem wide and at most one action.
- **Calendar:** Weekdays and dates share column centers; adjacent-month dates are muted; selected date uses primary fill; unselected today has an outline. Yesterday, Today and Tomorrow share an equal-width row below the grid (wrapping when tight). Narrow calendars display a short month name while announcing the full month. Phone choice sheets align their Back button with the title (date sheet shows the selection in the calendar; other choice sheets place selected-value help below the title). Opening focuses the selected date; arrows, Home, End, Page Up, and Page Down retain date navigation and visible focus.
- **Dropdowns and pickers:**
  - Master comboboxes match their field width, show options only, filter from visible typed input (`filter={null}` disables internal filtering) and reopen with the full option list when no query is active. A named Add option saves the typed name and selects it in place; exact matches select the existing record; pending or failed creation stays visible in the field. Owner keeps its existing-record restriction from [spec.md](spec.md).
  - Anchored button choices (`Select`, for example Company) may grow wider than their trigger to fit common labels on one line while staying inside the viewport. Phone choice sheets use full island width and focus the selected (or first enabled) option.
  - Lists with more than 8 options include a search field; extra actions sit outside the option list. Option names, Add labels and tags wrap instead of clipping, and rows keep content height inside scrolling lists.

### 3.1 Named skins and color modes

| Skin       | Character       |
| ---------- | --------------- |
| Tokyo      | Indigo; default |
| Solar Blue | Clear blue      |
| Matcha     | Natural green   |
| Nord       | Cool slate      |
| Graphite   | Neutral gray    |

**Palette rules**

- Each skin stays within one hue family across surfaces, actions and selected states. Backgrounds, sidebars, muted fills and accent fills remain low-chroma; cards and popovers stay the neutral reading surface.
- Foreground, secondary-foreground and muted-foreground keep readable contrast in both modes. `primary` is for actions, `accent` is for selected states, and focus uses the primary ring; hover, selected and focus remain distinct.
- Status tokens (green success, amber warning, rose destructive, neutral info) keep readable foregrounds and opaque soft surfaces shared identically across all five skins in both modes. Notifications add a blue `--info` and a violet `--update` with the same rules; badges keep their neutral information style.
- Registered `@property` initial values in [globals.css](src/main/ui/globals.css) mirror the Tokyo light palette and must stay synchronized with it.

**Mode selection and persistence**

- Every skin supports **System**, **Light** and **Dark** modes (System tracks device preference live). Appearance shows three radio-card previews in the active skin (System splits light and dark; wide previews show a mini workspace, phone previews show mini phone screens). Selected mode cards use a static accent border and background (no checkmark or traveling indicator); skin tiles below show the active mode and mark selection with their border only.
- `data-skin` selects the skin; `.dark` selects the dark palette. Nested previews reuse the same tokens.
- Storage keys: `kataria-theme` (mode; absent = System), `kataria-skin.v1` (skin; absent or invalid = Tokyo) and `kataria-text-size.v1` (text scale; absent or invalid = 100%). Changes apply immediately and sync across tabs; blocked storage still works for the current window.
- [theme-init.js](public/theme-init.js) applies saved settings before paint. [use-theme.ts](src/main/ui/hooks/use-theme.ts) updates browser `theme-color` and reports resolved backgrounds through the platform adapter.

### 3.2 Focus, keyboard and motion

**Focus and keyboard**

- Keep visible focus on every interactive control: fields, selects and textareas use one 2px inset outline on their border (no outer gap or glow; input groups own the edge and invalid fields keep error color); buttons and actions use the outside keyboard outline. Clipped groups reserve focus room. Headings taking programmatic focus (`tabindex="-1"`) draw no focus box.
- Use native labels, fieldsets and radio groups; icon-only buttons need meaningful accessible names.
- Allow text selection only in editable fields across Web, Desktop and Android.
- Menus and dialogs support keyboard navigation, Escape and focus return. A skip link moves keyboard users to main content.
- Shortcuts: `Ctrl/Cmd K` (permission-filtered universal search with arrow and Enter navigation), `Ctrl/Cmd ,` (Settings), `Ctrl/Cmd B` (toggle wide sidebar outside editable controls). All shortcuts respect open confirmations and protected pending or uncertain saves.

**Shared motion contract**

- [globals.css](src/main/ui/globals.css) owns every duration and easing value; components and JavaScript never hardcode one-off timings.
- Motion explains state changes (color feedback, brief page enter and exit, directional drawers and choice sheets). Repeated animation is reserved for active loading indicators; never animate fields, cards or table rows on routine data updates.
- **Timing tokens:** `--duration-fast` 100ms (feedback), `--duration-tab-reorder` 150ms (tab slides), `--duration-morph-open` 180ms (enter and resize), `--duration-morph-exit` 120ms (exit), `--duration-navigation` 220ms (drawer), `--duration-theme` 200ms (mode switch), `--duration-loading` 1000ms (spinner), `--duration-skeleton` 2000ms (pulse).
- **Easing tokens:** `--ease-out` (feedback), `--ease-morph` (enter and exit, aliases `--ease-out`), `--ease-drawer` (navigation, aliases `--ease-out`), `--ease-theme` (mode switch), `--ease-linear` (spinner rotation). Consumers in the same category share one timing regardless of distance.
- [motion.ts](src/main/ui/lib/motion.ts) exposes `getMotionTiming(kind)` for WAAPI (`feedback`, `enter`, `exit`, `navigation`, `theme`, `loading`), reading CSS tokens at call time, resolving `var(...)` aliases and falling back to zero duration when styles are unavailable.
- **Theme interpolation:** Light and dark switches interpolate live semantic tokens over `--duration-theme` (200ms) with `--ease-theme` (never full-page snapshots), switching contrasting foregrounds near the easing midpoint, reversing cleanly on rapid toggles, skipping on initial boot, and pausing control hover-color transitions during the switch so controls track live surfaces without lag.
- **Sliding selection and overlays:** Adjacent single-selection choices (sign-in methods, calendar quick dates, history layout, master categories) share a token-driven selection surface moving at 180ms. Appearance mode cards and main sidebar items switch immediately without a moving indicator. Overlays use one Base UI state-driven CSS transition so exit styles hold until removal and interrupted transitions reverse cleanly. Nested choice-island changes resize from the current displayed height at 180ms with the bottom edge anchored.
- **Loading and accessibility preferences:** `animate-spin` and `animate-pulse` use `--duration-loading` and `--duration-skeleton` while work is pending. `prefers-reduced-motion` removes decorative motion, transitions and animated scrolling across the app; higher-contrast and forced-color modes keep controls usable.
- **Drag motion:** Move lifted cards and tabs with the pointer on animation frames. Use a 1.03 scale and `--shadow-drag` for elevation.
- **Tab drag motion:** Slide neighbouring tabs and return tabs after cancellation with `--duration-tab-reorder` and `--ease-out`. Reduced motion makes these position changes immediate.
- **Board drag motion:** Tilt the card by 1.5 degrees. On cancellation or an unsupported drop, animate the card back with the shared enter timing. Skip the tilt and return animation with reduced motion.

### 3.3 Notifications

Notifications are short, calm confirmations and problems. The app-owned stack lives in [toast.tsx](src/main/ui/components/toast.tsx) (drawing) and [toast-store.ts](src/main/ui/components/toast-store.ts) (what is shown, timers, announcements). It never reports app releases: [spec.md](spec.md) Section 5.3 owns that rule.

**Placement**

- **Wide:** top right, just beneath the work-tab row, so tabs, native window controls and safe areas stay clear. It sits `--gutter` from the right edge and is `--toast-w` wide (never wider than the window minus the gutters).
- **Phone:** below the floating Menu and Search buttons and the safe area, inset by `--gutter` on both sides and full width between them.
- Notifications sit above sheets, dialogs and the Settings window, persist across route and tab changes, and never take focus when they appear.

**Kinds**

| Kind      | Icon            | Accent          | Stays                                      | Use                                         |
| --------- | --------------- | --------------- | ------------------------------------------ | ------------------------------------------- |
| `success` | `CircleCheck`   | `--success`     | 4 seconds                                  | A save or action worked                     |
| `update`  | `PencilLine`    | `--update`      | 4 seconds                                  | A saved record was changed or restored      |
| `info`    | `Info`          | `--info`        | 4 seconds                                  | Neutral news                                |
| `warning` | `TriangleAlert` | `--warning`     | 6 seconds                                  | Needs attention, nothing failed             |
| `error`   | `CircleAlert`   | `--destructive` | 8 seconds                                  | Something failed                            |
| `loading` | `LoaderCircle`  | `--primary`     | Until the same notice is updated or closed | Work in progress; spins with `animate-spin` |

**Look**

- Neutral `--popover` surface with `--radius-surface` and `--shadow-popover`. The accent appears as a tinted icon tile (`--radius-inner`), a faintly tinted border and a barely visible wash from the icon side; never as a solid colored card.
- Title is semibold up to three lines. An optional description is muted, up to three lines. Long words wrap; nothing overflows.
- An optional action is an outline button and an optional second action is a ghost button. A click closes the notice unless the action is marked to keep it open.
- A repeat shows a small `×N` pill after the title. A thin line along the bottom edge shows the time left.
- Every notice has a Dismiss notification button that meets `--touch-min`; it overlaps the card padding instead of enlarging the card.

**Many notices**

- At most 3 notices are open, newest on top. Older ones fold into a deck: thin edges of the next two sit beneath the stack and a **+N more** button counts the rest. A red dot on it means a hidden notice is an error.
- The store keeps at most 8. When it is full, the oldest success, information and update notices leave first, then warning and loading, and errors last.
- Only the three open notices count down, so nothing expires before it has been seen; folded ones start when they come forward.
- Hovering the stack with a mouse or moving keyboard focus into it opens the whole deck (scrolling if it is tall). On touch, **+N more** opens it and the deck folds back after 10 seconds untouched. **Show less** folds it at once and **Clear all** closes everything.
- An identical notice (same kind, title and description) counts up instead of stacking, restarts its timer and is not announced again. Reusing an `id` updates a notice in place, for example Saving to Saved; `toast.promise` does this for loading, success and error.

**Timers, dismissal and keyboard**

- All countdowns pause while the pointer is over the stack, keyboard focus is inside it, a swipe is in progress, the deck is open or the window is hidden.
- Dismiss with the close button, **Escape** while focus is in the stack (closes the newest and moves focus to the next one, or back to where it came from), a swipe right on touch (a 72px pull or a quick flick; a shorter pull springs back), or `toast.dismiss()`.
- An account reset clears every notice and announcement at once. A notice waiting for a result stays cleared when that result arrives.
- **F6** moves focus into the stack and back. Two live regions announce changes: polite for success, update, information and loading, assertive for errors and warnings. The kind is read before the title.

**Motion**

- A new notice slides in from the right edge with a slight fade and a 0.96 scale, using the `navigation` timing. Others slide to their new place with the `enter` timing (FLIP reflow). A leaving notice slides out to the right with the `exit` timing while the rest close the gap.
- With reduced motion, notices only fade: no slide, scale, reflow or countdown line.
- Higher contrast uses a solid accent border on a flat surface. Forced colors use system colors, with the countdown in the highlight color.

## 4. Screen recipes

### Register chrome

- Place totals in a separate rounded summary above the register, and controls between the summary and the records (outside the table or board surface). All regions share the page width.
- **Summaries:** Wide shows three hairline-separated columns; phone places the leading fact across the full width above two columns. Keep values tabular, units quieter, and explain unknown or partial totals.
- **Spacing rhythm:** 12px between register title, toolbar, notes and records; 16px record insets; 4px between a record name and its secondary line.
- **Title and toolbar:** Section-size heading and count sit above the toolbar. Wide aligns search (taking extra width), Filters, sort and List/Board on one row, wrapping whole controls when tight. Phone gives search a full row, pairs Filters and sort on the next row (sort fills remaining width), and places List/Board to the right of the title. At 320px or enlarged text, controls wrap whole and long sort labels wrap in balance.
- **Notes and switches:** Quiet notes (coverage, partial loading, retention) use one muted line group with an info icon between chrome and records, never a bordered notice; errors use the shared error notice. List/Board and history layout use a capsule track with an inset pill (44px minimum touch target on phone and coarse pointers).
- **Tables:** Wide tables sit in one framed container: `--card` fill, a 1px `--border` edge, `--table-radius` corners (`--shape-lg`) and no shadow. The header is `--table-head-h` (40px) tall with quiet, regular-weight labels in `--text-dense` and the one full-strength divider beneath it. Body rows are separated by full-width `--register-divider` hairlines with no stripes or per-row boxes. Cells use `--table-cell-padding` (16px) inline and `--table-row-padding` (8px) block; below a 64rem container the inline padding tightens to 12px and column widths shrink so labelled actions fit on one or two lines. Single-line rows are `--row-h-data` tall; two-line cells grow only as needed. Text is muted, with foreground identity and main quantities. Numeric columns are right-aligned and tabular. The first column is the sticky identity column: it holds the record name in medium weight and any status badges, is closed off by a vertical divider, and never covers focus (the scroller reserves `scroll-padding-inline-start`). Only the sorted column shows a chevron; the others reveal a faint one on hover and keyboard focus. Rows take `--surface-hover` across the full width on hover and focus. Keep the bounded keyboard-scrollable region and its scroll restoration and reset behavior. Phone cards use page scroll and compact insets.
- **Row actions:** Wide table actions are quiet labelled ghost buttons (`--text-dense`, 8px inline padding, icon plus label) that rest in muted text, turn to foreground with the row, and fill with `--muted` on their own hover and focus. Receipt and board cards use the shared soft-filled action style. Keep actions in order, wrap whole buttons when needed, and retain touch targets.
- **Phone register cards:** Use 12px padding and keep the semibold name on one line with an ellipsis. When there is a quantity, align it to the right with its muted secondary amount underneath. On the next row, join applicable date, lot, denier, challan and owner facts with middle dots. Allow up to two lines at standard text size and let facts wrap freely with enlarged text. Add 8px before the footer. Status badges can sit beside the right-aligned, labelled action pills. The pills are 32px tall with 44px touch targets. Match the loaded layout in phone loading placeholders.

### Register loading

- Reuse `RegisterRowsSkeleton` (wide table columns, phone receipt cards, or board columns for Board URLs) and `RegisterToolbarSkeleton` (mirroring the loaded toolbar, including List/Board beside the phone title; Masters omit Filters and keep their Denier/quality column). Table skeleton rows use the loaded geometry (text-line boxes and `--row-h-data`), and virtualized rows start from `TABLE_ROW_ESTIMATE` before they are measured. Skeletons use `--skeleton-surface`, stay within container bounds and stop pulsing under reduced motion.
- Work-page skeletons reserve Back, heading, labelled fields and end actions rather than one blank panel. Sign-in and download skeletons match their loaded widths, headers and grids.
- First-load register and route placeholders wait for `--delay-loading-skeleton` (180ms). When changing master lists, keep the page heading and toolbar mounted. Keep showing the current list while a requested list loads.
- Automatic reloads after saves keep current rows visible. Returning from an entry form restores the register's scroll position and measured row window. Show inline Retry beside retained rows on failure (initial failures still show the page error state). Loading indicators never imply a save succeeded.
- **Automatic scroll loading:** Business registers load the next batch automatically near scroll end with a quiet loading cue, accurate loaded and matching counts and a centered muted end line under a light divider (`register-reveal-end`). Never add page-size selectors, page numbers, Previous and Next controls or a routine Load more button. Server batching is owned by [spec.md](spec.md) Section 7.
- Keep the primary create action in the page header on empty registers (never repeat it inside the empty state). On zero-match filters, show **Clear all** once in the empty state instead of duplicating it beside filter chips.
- Appending or failing a batch preserves existing rows, scroll anchor and keyboard focus; failed batches show inline Retry without clearing the list or draft. Announce loading, error, and end states accessibly. Virtualized wide tables and phone cards keep readable row semantics, variable heights and stable scroll during row measurement and recycling.

### Board and list views

- Home provides the company-wide process Board and matching List (orders, stock, job work, returns and pending work), starting on Board. Keep one heading, toolbar, criteria set and primary create action; switching between Board and List preserves criteria and loaded data (view choice may live in the URL query without opening another tab or persisting business data).
- Columns are a faint muted surface (`--radius-surface`, 8px inner padding, 8px gap between columns and between cards) with a quiet header: title and a muted count pill. An empty column shows a calm dashed **No records here** placeholder. A drop cue is an outline, so layout never shifts: during a drag, valid columns get a soft primary tint with a dashed outline, and the hovered valid column gets a stronger tint with a solid 2px primary ring. Board colors derive from skin tokens inside `register-board.css`; no skin needs its own values.
- Cards are compact (about 115px on wide layouts and 120px on phone for a typical record), with concentric corners, `--card` fill, a 1px `--border` edge and `--shadow-control`. On fine pointers a hovered card lifts 1px with a soft shadow. Every register supplies the same content: one-line name in medium weight (full text in `title`), one muted meta line, the recorded quantity (semibold, tabular, at most two lines), a quiet detail line that shares the quantity row when short, and a foot row with status chips on the left and actions on the right (no divider). Quantity and name use `--text-body`; phone uses 15px scaled text. Keep semantic status tokens, separate quality and recovery labels, explicit unknown weights and distinct loaded versus total counts. Matching loading geometry uses the same rows.
- Wide layouts show adjacent columns; phone columns sit in a labelled keyboard- and touch-scrollable horizontal region with neighbouring column peek and no page-level horizontal overflow.
- Drag from any part of a movable card outside its controls and links. The mouse starts a drag after 5 pixels of movement. Touch and pen use a 300 ms hold that cancels if the pointer moves more than 8 pixels, so a swipe can still scroll. Show the full card at its measured width, leave the original visible with lower opacity and a dashed outline, and scroll the board or page near its edges. The preview carries the lifted shadow and a primary-tinted edge. The grip sits at the card's top right: on fine pointers it appears on hover and focus, and it stays faintly visible where hover is unavailable.
- **Move** opens the same work page as dragging. Put **Move** first among card actions. Board actions are quiet text buttons that strengthen when the card is hovered or focused and fill with `--accent` on their own hover and focus. They are 24px tall with an invisible hit area that reaches `--touch-min`, and only Move keeps its icon. Keep cards in their recorded column until the server confirms. Mark unbuilt areas (order stock reservation, sales and dispatch) unavailable with no fake counts, cards or mutation controls; never add fake status editors or decorative progress steps. Rules are owned by [spec.md](spec.md#kanban-lists-and-orders).

### Home

- Uses the Board and list views recipe for the active company. Search and List/Board stay on one toolbar row at every width, with coverage and loaded-count explanations in one quiet register note below.
- Preserve received-weight, receipt and sender facts without summing quantities across different stages. Each record states its location and progress and any pending reason; worker cards name the worker. Company setup, empty, partial-loading and error states stay actionable.

### Orders and order form

- Uses shared Register chrome, `MetricStrip`, Filters and List/Board with **New order** as primary action. Display order number, party, dates (`No due date` when unset), line targets (distinct from measured stock) and derived status across wide rows and phone cards. Board cards show **Move** (order actions) then **History**; dragging opens the same actions page.
- Create and edit use a dedicated `WorkPage`: Party and shared header first, then ordered line cards starting with one ready line, with optional context and notes easy to reach. Use searchable master pickers and party-first Color ordering from [spec.md](spec.md#orders) (inline creation only when permitted).
- Detail and history use dedicated pages. Show main record facts on one card below the heading as an auto-filling label-over-value grid (two columns on phone, one on the narrowest screens); repeated items (order lines, cone groups) use plain cards with the same grid, with sections between them on the page background. Distinguish cancelling remaining lines from cancelling the whole order, and show reasons, timestamps and before-and-after changes in business terms.

### Raw material and receipt form

- Uses shared Register chrome with removable wrapping filter chips and **Clear all** below the toolbar. Filters open anchored on wide layouts and in a floating island on phone, applying immediately; nested choices return to filter controls and **Done** dismisses the surface. Search and totals cover all matching records, not just loaded rows.
- **Wide columns:** supplier and challan, lot and denier, owner, date, receipt net weight (with current available stock beneath; Net kg sort uses receipt measurement) and actions. Sortable headers are real buttons with direction arrows, visible focus, `aria-sort` and accent styling when active. Below 1280px, owner moves beneath supplier. Reference, date, weight and action columns use text-relative widths. Phone cards present the same facts without horizontal table scrolling; supplier and weight wrap on narrow screens.
- **Single edit trigger:** The receipt (or master) name is the sole details and edit link (with accessible action name); do not add a separate Edit button. Keep **Stock** and **History** separate.
- **Create and edit work page:** Wide rows group (1) date, supplier and owner; (2) gross, tare and net in a softly grouped surface with derived inner corners; (3) lot, denier and supplier challan number. Phone stacks fields in the same order. Delete is visually distinct and requires confirmation; history uses a dedicated page.
- **Weights and counts:** Every weight-entry group (intake, corrections, worker arrivals) keeps Gross, Tare, Net order in DOM and layout; send forms place Gross before Tare and derived Net; net-only actions add no extra fields. Optional Bags and Cones use ordinary count fields. Unknown weight reads **Unknown** without a unit; summaries separate known kg from the count of unknown-weight receipts and show entered counts as secondary text (preserving zero). Send review shows **Unknown** for unweighed remainders and **No material remaining** for an explicit final move; only unknown-weight sources show **All material moved** (reset when source changes). Business rules live in [spec.md](spec.md#raw-yarn-pvc-cones-and-dyeing).

### Receipt stock checks and corrections

- Register **Stock** and the receipt form's weight-correction link open the same stock `WorkPage`. Show receipt net, moved quantity, paper balance and available stock distinctly, plus last physical observation and difference when present; never style unknown quantities as zero. Show compact **Stock check needed** and **Stock difference** register badges only when relevant.
- Check and correction forms swap inside this surface while keeping current stock facts visible above: physical check starts with an empty remaining-net-kg field; correction loads fresh measurements, derives net from gross and tare and requires a reason. Stock evidence lists plain actor, date, and quantity rows (with old and new measurements and reason for corrections) using automatic scroll loading. Viewers without write permission see facts and evidence only.
- A stale physical check clears the old quantity and offers **Reload stock and re-enter**; a confirmed save reloads current stock rather than painting a prior balance. Rules live in [spec.md](spec.md#physical-stock-checks-and-retained-evidence).

### Job-work send, receive and pending stock

- Standard register width and shared toolbar. **Send to job worker** lists issued sends with worker balances; **Receive from job worker** lists physical arrivals. Wide tables and phone cards keep actual received weight, recorded pending weight and responsibility state distinct, showing unknown weights as **Unknown** with no `kg` suffix.
- **Send work page:** Groups source and worker, weights and tare, then planned cone groups (counts and colors without inferred weights); shows available stock by its picker, derived net by gross and less and a review step before issuing.
- **Receive work page:** Starts with one physical portion (using the Gross, Tare, and Net grid on one rounded surface); add portions only when separate handling is needed. Keep measurements, counts, quality, original-send links and references together per portion, with a disclosure for extra references and source contributions (never ask for guessed sent-weight allocations). Match or update the same arrival while keeping portion order and independent matching and QC states. Standalone actions size to their labels and hold their label during save.
- **Details and print:** Send details show issued snapshot, pending batch quantities, arrivals and retained changes using Change history, with inline review for explicit completion. Label unmeasured return weights and unknown tube basis explicitly; flag changed colors without error styling. Printing renders a plain A5 document independent of screen skin, with no app chrome, carrying a QR code of the challan's one active link. **Copy link** and **Turn off link** sit beside **Print challan** for job-work permission and wrap with it, and **Turn off link** asks in the shared confirmation first.
- **Missing yarn and responsibility:** Lives inside send details using the same spacing, fact grid and plain batch surfaces. Show reported, open, still-settled and actual-recovered quantities separately (including unknown values). Show one inline form at a time (declaration, partial or whole settlement, partial or whole reopening, physical completion) with figures visible beside it, persistent labels and a short one-paragraph effect note; gate role-specific actions by permission. Stale actions reload the send before re-entry. Responsibility history uses one rounded surface with divider-separated expandable rows showing actor, time and before-and-after quantities with automatic loading.
- **Recovered yarn:** Uses the arrival form with one per-portion checkbox (off by default). Starting from a closed send preselects worker, original send and recovery checkbox without copying sent weight or counts. Show pending missing-case allocation in arrival details and as a recovered-portion count in the register without implying a case count or styling allocation-pending as QC failure; keep matching and quality badges separate. Changing recovery status uses the correction-reason field and keeps the form on rejection. Rules live in [spec.md](spec.md#worker-return-balances).

### Weight scan

Rules: [spec.md](spec.md#weight-scanning). Code: [weight-input.tsx](src/main/ui/components/weight-input.tsx) and [weight-scan-dialog.tsx](src/main/ui/components/weight-scan-dialog.tsx).

- **Field:** every scale weight uses `WeightInput`: one input group with the value, the unit when the label lacks it, then a small ghost **Scan** button (scan icon plus label) at the end. Its accessible name is **Scan from scale**, with the field name as its description, so it never repeats the field label. It hides when the field is read-only or no camera exists. A scanned value the forms would reject keeps its reason as a `--warning` line under the field until the value changes.
- **Presentation:** phone uses the full-viewport scanner (header with circular Back, title **Scan weight** and the field name, camera stage, opaque footer). Wide uses a centered dialog `--weight-scan-dialog-w` (560px) wide with the shared close button, a `--weight-scan-stage-h` (300px) camera stage and the same footer.
- **Guide:** a wide, short box for a scale display: `--scale-guide-w` (320px) wide at most, `--scale-guide-ratio` (3 to 1), `--radius-control` corners, the shared corner marks and outside dimming, shrinking to fit the stage. A feedback capsule below it reads **Fit the scale display in the box**, **Getting the weight reader ready…**, **Hold steady while the weight settles** or **Weight locked**.
- **Torch:** circular outline button at the stage's top right, shown only when supported, with a pressed state.
- **Footer:** the reading in `--text-page` heading type with tabular numerals and a quieter `kg`; muted while live, full foreground once locked. Below it, in order: a `--warning-soft` reason when the value will not fit, the **Can't read the display** tips card (`--card`, `--radius-surface`), then actions. Live: one outline **Type instead**. Locked: filled **Use 18.400 kg** (focused on lock) and outline **Scan again**, sharing the row and wrapping whole.
- **Motion:** no animation beyond the shared dialog and spinner; the number changes in place, so reduced motion needs nothing extra.

### Recycle bin

- Uses the same search, filter, sort, automatic loading and dialog language as raw material. Show record identity, company, relevant timestamp and a **Restore** row action (`REGISTER_ACTION`). Explain retention in a quiet register note above the records.
- Sources protected by retained stock evidence show **Retained for stock evidence** instead of an expiry date, stay out of deadline filters and sort after dated records by expiry.

### Change history

- Chronological list with version, author, timestamp and change kind. Creation entries show recorded values in a compact grid with **After** markers and no layout switch. Show the retained-period scope and clear empty and expired states per [spec.md](spec.md). Present fields and recipe and location groups in business terms, never raw JSON as the primary view.
- Provide a labelled **Side by side / Stacked** switch for edits (default **Stacked** on phone, **Side by side** on wide when unset; persists per [spec.md](spec.md) Section 13) without resetting selection or scroll on toggle.
- Emphasize added values in green, removed in red and changed values as before-and-after pairs using semantic diff tokens plus labels or `+/-` markers so color is never the sole cue. Escape all stored text (never render business content as markup). Label missing before-values on legacy records explicitly rather than inventing diffs.
- Restoring a retained version stays subject to current permissions and stock validation and requires confirmation.

### Masters

- One Masters route with wrapping capsule tabs for **Companies**, **Parties**, **Color book**, **Denier/quality** and **Tare items**, storing the active list in the URL. Standard page width, shared search and sort, wide tables and phone cards. Show active list scope beneath the tabs (shared lists are company-independent).
- One **Add** action per list. Detail and edit use dedicated work pages (`compact` width for short forms; `standard` for company, party and color); short name-only creation may use a small popup. Pair related fields on wide and stack on phone (company GSTIN, Mobile and PAN share one row). Location and recipe groups use `--surface-padding` and `--radius-surface` without nested enclosing cards. Tare weight entry shares a unit selector and expandable averaging helper. History follows Change history; deletion rules live in [spec.md](spec.md).
- Recipe dye suggestions open against the name field on phone and wide layouts. Show the shade value beside the option name and a small swatch when the shade is a color code.

### Devices and approval

- Prioritize device name, platform, sign-in context and current-device status; separate approval from revocation. QR and typed-code approval share one outcome and clear pending and error states; keep QR quiet zones opaque and high-contrast in every skin.
- **Signed-in sessions:** Simple compact-width list with shared register colors, dividers and matching loading rows—no search, filters, sort or pagination. Wide uses three columns (**Device**, **Last active**, **Actions**); phone stacks identity above a Last active and Revoke footer. Group platform icon, wrapping name, **This device** marker and platform label into one identity target with a trailing chevron opening a device-info page (one card showing **This device**, exact last-active time and diagnostics; never repeat a Details button or inline diagnostics in the list). **Revoke** is a separate labelled outline button (omitted on the current session). Back restores focus to the selected device.
- **Device approval:** Opens with **Scan QR code** and **Enter login code** in a content-sized dialog (`max-width: 480px`) on wide and a morphing floating sheet on phone (method, code, review, success). Full codes accept paste, uppercase and group into fours; scanned requests display claimed device and account before requesting the last four characters. Keep explicit approval, inline errors, retry and Done states.
- **QR scanner:** Full-viewport view on every shell with a fixed header (Back + title) and live camera stage. Four equal corner marks (`--scanner-corner-size: 36px`, `--scanner-corner-width: 4px`) outline a centered square capped by `--scanner-frame-size: 288px` and stage bounds, with `--scanner-feedback-space: 64px` reserved beneath. Dim only outside the frame; decode inside it. An opaque footer explains scanning and offers **Enter code instead**. Handle startup, denied or unavailable, retry and unrecognized-QR states; stop camera tracks on success, close or app hide. Keep controls within safe areas and native insets.

### Settings

- **Wide:** Floating window (`max-width: 960px`, `max-height: 720px`, at least `24px` viewport clearance, `--radius-overlay`), quiet scrim, shared circular close button, three-link sidebar navigation on `--sidebar` (current section visibly selected in every skin including hover) and independently scrollable content pane. Defaults to **Appearance** and preserves the workspace behind it.
- **Phone:** Full-screen inside the shell; index lists **Appearance**, **Updates** and **Security**, each section with one heading, Back to Settings and the Section 2.0 scrolling title.
- Both layouts share controls, saved values and `?section=` URL navigation (no search bar for three fixed links; never repeat the section name as both breadcrumb and heading). Detailed staff and role management opens child work pages outside Settings, returning to Security on Back.
- **Section list pattern (Security, Updates, etc.):** Short heading and hint, optional section action aligned to heading on wide (wrapping below on phone), then one rounded list surface with fine row dividers. Row titles and metadata sit left with actions right (wrapping left-aligned below on phone); empty lists keep the surface with one quiet line. Separate sections by `--space-section`, placing **Sign out** alone below a fine divider.
- Keep sign-in codes visually separate from staff and roles, Telegram administrators and management history. Wrap numeric Telegram IDs and audit targets without horizontal scroll; history uses plain action, target, time, and actor rows with automatic loading and inline retry. Protected owner changes reuse authenticator continuation; administrator removal uses `ConfirmDialog`; the primary Telegram ID has no edit or remove action. Authorization rules live in [spec.md](spec.md#telegram).

### Sign-in and downloads

- **Sign-in:** Signed-out pages share the product identity, appearance control and restrained panels. Staff enter one username, mobile, or email field, then the owner's code on the same surface (keeping rejected codes visible for correction). Owner sign-in and setup and recovery stay separate in the same form language. No public signup or staff QR or approval-method selector. Existing owner proof controls stay separate pending [spec.md](spec.md#owner-access-and-recovery).
- **Downloads:** Groups installer links by platform in two columns on wide and one on phone, highlighting the detected target and linking directly to the web app. Platform names and details wrap as text grows; target rows keep actions beside the name on phone and stack above a full-width action only below 360px. Show an honest unavailable state with **Check again** when release information cannot load.
- **Unknown route (signed-in):** Vertically centered compact-width empty state: icon, **Page not found**, one sentence and **Go home**—no card, product header or appearance control.

### WhatsApp window

Desktop: rules live in [spec.md](spec.md#desktop-whatsapp-sharing). The app owns only the title bar and the floating attach card; WhatsApp's own page is never restyled. Both surfaces are plain DOM in [surface.ts](src/main/whatsapp/surface.ts) and [surface.css](src/main/whatsapp/surface.css), use the shared tokens, and follow the business app's saved skin, mode and text size (System mode changes live).

- **Share action:** **Share on WhatsApp** is an outline `LoadingButton` beside **Print challan** in the send details Challan section, wrapping below it when tight. It shares the selected **Challan rows** choice. Pending, success and failure use one `toast.promise` notification.
- **Window:** opens at 1200 by 820 pixels (at least 760 by 560) and remembers its size and position separately from the main window.
- **Title bar:** 40 pixels tall on `--sidebar` with a bottom hairline; the whole strip drags the window. **WhatsApp** title on the left (clearing the macOS traffic lights), then a text **Switch account** button and a circular **Reload** icon button, then native-style caption controls on Windows and Linux using the `--wc-*` tokens.
- **Attach card:** a `--card` surface with `--radius-surface`, hairline border and `--shadow-float`, floating 16 pixels from the right edge and kept 96 pixels above the window bottom so WhatsApp's composer and preview Send button stay clear. Its transparent view is 360 pixels wide and sized to the card's height (96 to 360 pixels), so every other pixel stays clickable in WhatsApp.
- **Card content:** **Ready to attach** heading with a circular dismiss button, the file names on muted rows (three visible, then scrolling), one status line (`--warning` when no chat is open or attaching failed), and the actions on the right: a filled **Attach PDF** (**Attach 2 PDFs** for several) and, after a failure, an outline **Show file**. The card shows only while files wait and WhatsApp is signed in.
- **Keyboard:** F6 in WhatsApp moves focus to **Attach PDF**; Escape or F6 in the card returns focus to WhatsApp. Buttons use the shared focus outline; reduced motion removes hover transitions.

## 5. Review checks

- Verify phone, intermediate and wide widths, including narrow phone screens, long company names and safe-area insets.
- Verify all five skins in light and dark modes, live System switches and saved appearance on reload.
- Verify circular controls have equal dimensions, shared radii and accurate concentric parent and child insets (no pinched or flared corners or off-center glyphs).
- Verify populated, empty, loading, error, disabled, focused, hovered and selected states for changed UI.
- Verify text fits visible bounds at 100% and enlarged text sizes (weight units, long dropdown labels, suffixes, action labels); recheck dropdown selection and reopening, company creation, external selection changes, long lists and phone and wide transitions, keeping cases in browser regression checks.
- Walk navigation, company switching, search, validation, dialogs and settings with both keyboard and pointer.
- Verify shared behavior and data across web, Electron and Android; report physical-device checks separately.
- Run the gates required by [AGENTS.md](../../AGENTS.md) Section 2.4 and report actual results.
