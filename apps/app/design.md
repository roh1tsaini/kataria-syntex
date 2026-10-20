# design.md — apps/app design system (single source of truth)

**Scope**

- Studio — shadcn/ui Maia: one shape language, one spacing grid, one motion grammar
- Every screen must look like the same product built by one hand
- A value not in this document is not invented — extend this document first (owner approves), then use it
- Applies to `apps/app` ONLY — `apps/web` has its own identity
- Tokens live in `src/main/ui/globals.css`; code never hardcodes what a token already provides
- The Android app (`apps/android`) implements this same design language by loading the same web bundle in a Capacitor WebView at the `≤sm` breakpoint — no separate Android token set or primitives; this document stays the single source of truth for every visual value on every shell

Contents: 1 Principles · 2 Foundations (2.1 spacing, 2.2 radius, 2.3 control heights, 2.4 type, 2.4.1 dates & numbers, 2.5 color, 2.6 surfaces, 2.7 icon buttons, 2.7.1 window chrome, 2.7.2 floating phone navigation, 2.8 app identity) · 3 Components · 3.1 skeletons · 3.2 notification toast · 3.3 update surfaces · 3.4 download page · 4 Layout (4.1 Android shell) · 5 Motion (5.1 overlay surfaces) · 6 Accessibility · 7 Codebase map · 8 Checklist · 9 Currency.

## 1. Principles

- **Calm.** Nothing moves without a reason. Whitespace is the design.
- **Studio.** Airy cool-neutral surfaces, one indigo accent, flat cards, quiet hairlines. No ornament, no gradients in chrome.
- **Consistent.** Same control = same shape, size, spacing, behavior, everywhere. A button in Settings and a button in Devices are identical.
- **Physical.** Feedback on press (not release), springs over keyframes, interruptible motion, symmetric enter/exit paths.
- **Legible.** Hierarchy from weight + size + color, never from decoration. Borders are hairlines.
- **Respectful.** Reduced motion, reduced transparency, high contrast, safe areas, 44px touch targets — always on, never opt-in.
- **Say it once.** One concept, one label per screen. A heading never repeats its field label; a tab never restates its panel title; helper text never echoes the label above it.
- **No filler copy.** No taglines, no "portal / platform / solution" platitudes, no decorative subheads. Every word orients or instructs — otherwise delete it.
- **Short, plain words.** Helper text is one short sentence, everyday English, no jargon. If it needs two sentences, rewrite it until it needs one.
- **No jumps.** When swapped content changes the size, animate the size as well as the opacity — panels grow and shrink smoothly, never snap.

## 2. Foundations

### 2.1 Spacing grid — 4px base, never break it

- Inline gaps (icons↔text): `gap-1.5` (6px) / `gap-2` (8px)
- Control padding-x: 12px (`px-3`) / 16px (`px-4`)
- Card padding: 24px (`--card-spacing`) standard, 16px for compact cards
- Between related fields: 12–16px (`space-y-3`/`4`)
- Section spacing: 24px (`gap-6`/`space-y-6`)
- Page gutter: 16px mobile, 24px ≥sm, 32px ≥xl
- Grid gaps: 12px mobile, 16px desktop
- Rows: list rows `py-3.5` (14px); register rows are 58px tall
- Rules: related items 8–12px apart, groups 16–24px apart, sections 24–32px; never mix two spacings for the same relationship on one screen

### 2.2 Radius ladder (Maia: one base, continuous feel)

- Base `--radius: 0.625rem` (10px); every step derives from it
- `rounded-sm` 6px — tiny chips and inner marks
- `rounded-md` 8px — navigation rows, inline tags
- `rounded-lg` 10px — inner panels, icon tiles, row-action tiles
- `rounded-xl` 14px — inset panels and nested surfaces
- `rounded-2xl` 18px — cards
- `rounded-3xl` 22px — segmented-control segments
- `rounded-4xl` 26px — buttons, inputs, badges, dialogs, sheets, floating islands
- `rounded-full` — avatars/dots, count pills, progress bars, status dots
- Supplier avatars are 30px with a 9px radius (Section 3 "Tables")
- Every control uses the step for its role; radius never depends on its page

### 2.3 Control heights (one ladder, everywhere)

- Standard: 36px (`h-9`) — all text buttons and inputs on fine pointers
- Small: 32px (`h-8`) — compact triggers and inline actions
- Touch: min 44px — every tappable element on coarse pointers and below `sm`
- Large: 40px (`h-10`) — page-level primary actions
- Every button uses one radius and press response; inputs in one row share the same height
- Icon buttons are 36px on fine pointers, 44px on coarse pointers (Section 2.7)
- Header company pill: 32px; sidebar search: 36px

### 2.4 Type scale (Inter Variable, optical sizing on)

Tracking tightens as size grows; leading does the opposite.

- Page title: clamp 28→30px · 650 · −0.025em · 1.05
- Page description: 13px · 400 · 0 · 1.55, muted
- Section head: 15–17px · 600 · −0.01em · 1.3
- Card title: 16px · 600 · tracking-tight
- Body: 1rem (15–17px fluid) · 400 · −0.011em · 1.6
- Small/meta: 13px · 500 · 0 · 1.4
- Register bar title: 13px · 600; sort note 11.5px muted
- Table data: 12.5px; net kg 13.5px · 600 · tabular-nums
- Micro/table label: 10px uppercase · 600 · +0.06em · 1
- Count pill: 10.5px · 600 · tabular-nums
- Fixed tokens: `--text-count` 10.5px · `--text-sort-meta` 11.5px · `--text-table` 12.5px · `--text-meta` 13px · `--text-net-weight` 13.5px
- Data/numbers: inherits · 500+ · tabular-nums
- Form labels (`FieldLabel` in `ui/components/ui/field.tsx`) follow Small/meta: 13px, weight 500 (`text-[13px] font-medium leading-snug`)
- Page totals use the page-title size; section totals use the section-head size; pairing codes keep wide tracking (+0.18em) with tabular-nums — the one legibility exception
- Hierarchy is weight+size+color; no italic, no underlines except links, no text-transform on body copy
- Pages have no eyebrow — the title leads (Section 4)

### 2.4.1 Dates & numbers

- Dates render through `packages/shared/src/format.ts`: `fmtRelative` — "Active now" (the default fresh label; a call site may pass its own, the Recycle bin reads "just now"), "12 min ago", "3 hr ago", "Yesterday", anything older falls back to the fixed date; `fmtDay` — the one fixed `DD Mon YYYY` calendar-day formatter (`03 Sep 2026`), used by the app and the server copy
- `fmtDay` parses timezone-safe: date-only strings build from parts, never UTC; one home, one wording, everywhere
- Weights render through `fmtKg` — up to 3 decimals, trailing zeros trimmed, en-IN grouping — the one formatter for every kg figure a person reads
- Numbers that update render as static text with `tabular-nums`; no animated counter; under `prefers-reduced-motion` nothing animates anyway

### 2.5 Color & surfaces

- Semantic tokens only (`bg-card`, `text-muted-foreground`, …) — never raw oklch in components
- Accent — Studio indigo, one hue app-wide:
  - Light: `--a-strong: oklch(0.55 0.19 275)` · `--a-soft: oklch(0.55 0.19 275 / 9%)` · `--a-ink: oklch(0.46 0.17 275)`
  - Dark: `--a-strong: oklch(0.72 0.13 275)` · `--a-soft: oklch(0.72 0.13 275 / 14%)` · `--a-ink: oklch(0.82 0.09 275)`
  - `primary` = strong · `primary-foreground` = `--a-fg` (near-white light, near-black dark) · `accent` = soft · `accent-foreground` = ink · `ring` = strong
- Surface hierarchy: `background` (window) < `card` (content)
  - Light: cool off-white window `oklch(0.972 0.006 250)`, white cards, ink `oklch(0.2 0.012 260)`, border `oklch(0.915 0.007 260)`
  - Dark: window `oklch(0.165 0.008 260)`, raised card `oklch(0.225 0.01 260)`, muted `oklch(0.27 0.01 260)`, border white @9%, input white @14%
  - Never invert the hierarchy
- Status colors: `success` / `warning` / `destructive` — used for state, never decoration
- Status badges: soft tint (`--a-soft`-style 10–15% alpha) + ink text; no solid pills in tables
- Borders: 1px `--border` hairlines; dark mode borders are white @9%, not gray; hover states shift border/background subtly — never both loudly

### 2.6 Surfaces & materials

- Flat Maia surfaces: no drop shadows, no specular highlights, no glass fills
- Cards and panels: `bg-card`, `rounded-2xl`, hairline ring `ring-1 ring-foreground/10`
- Floating chrome (phone bar, menu button, settings island): solid `bg-card` with a 1px ring; no backdrop blur
- The desktop header is a solid `bg-card` band with a hairline bottom border — the same surface as the sidebar, one continuous plane
- Dialog scrim: `bg-black/80 backdrop-blur-xs`; Android removes the blur and keeps the dim; `prefers-reduced-transparency` removes every backdrop filter
- Header right side: the active company is a bordered card pill — 32px tall, `rounded-4xl`, hairline border, company glyph + name + chevron (Section 3 "Company switcher")

### 2.7 Icon buttons & groups (app-wide)

Maia control grammar: one rounded button primitive, soft corners, actions that sit together share one grouped background.

- Lone icon-only action = `Button size="icon"` — 36px on fine pointers, 44px on coarse; `rounded-4xl`, `ghost` or `outline`, `bg-muted` press fill
- The OS tap highlight is transparent globally (`globals.css`)
- The theme toggle keeps both glyphs mounted: sun and moon share one grid cell inside the button (`theme-switch.tsx`) and cross-rotate through the swap (Section 5.2); `html.dark` drives the state, so the motion is pure CSS
- Two or more adjacent icon buttons = one `ButtonGroup`: `rounded-4xl` container, `bg-muted/60`, `p-1`, `gap-1`; children use `ghost` and carry no individual border; vertical action stacks use the vertical variant; navigation rail items remain separate links
- Text actions are `rounded-4xl` buttons (Section 3 "Button"), never capsules
- Never mix a circle and a squared button in one cluster
- Nav selection rows (sidebar items, drawer items) use the shared `.app-nav-row` sizing and keep `rounded-md`; icon rail items are square at the same height; rounded icon buttons are for actions, not navigation
- Applies across desktop and mobile: shell actions, page actions, form row actions and dialog close controls; icon actions have equal width and height; inputs and cards keep their radius ladder
- Grouped actions share a muted fill and 4px inset/gap; no specular highlights

### 2.7.1 Window chrome — Electron desktop (blended, no bar)

Frameless window, blended app-drawn chrome like Claude/VS Code: there is no title bar — the app surface runs to every window edge. The system bar never appears on any platform.

- Layout: the sidebar is full window height (its brand row is the window's top-left corner); the header is the full-height content column's top row
- Desktop only — below `md` there is no header bar, just a `panel-left` icon button fixed at the top-left over content with 16px padding plus the status-bar inset, so page content needs `pt-16` clearance
- Their `h-14` bottom borders form one continuous line across the window
- On phones with a status-bar inset the header grows by `var(--safe-area-inset-top)` (inline height, paddingTop inset) so the content box stays 56px — padding alone would shrink it under border-box and push touch targets over the hairline
- The Android shell injects the `--safe-area-inset-*` values inline on `<html>` (Capacitor SystemBars, css mode); browsers and Electron resolve the `env()` defaults declared once in `globals.css`
- Drag regions — one rule: the drag strip is the first element in the app root, and every other app-region surface is a descendant of it or a later sibling; a `drag` rect swallows every pointer event inside it (the OS, not the page, takes the click), and rects resolve last-wins in layout-tree order with z-index ignored, so that single position is what makes every control clickable:
  - `ChromeDragStrip`: the one invisible fixed strip (`h-14`, `z-20`) across the top, rendered first in App; its free space moves the window; double-click toggles maximize via HTCAPTION
  - Owned bands: the header row and the sidebar brand row are `drag` as well, so the band reads as one continuous title area on shell routes (the sidebar's brand text drags; its `panel-left` toggle is a nested `no-drag` island); the rest of the sidebar carries no app-region at all
  - Subtractions: the header's right text stack is a `no-drag` island collected after the strip; `dragStyle`/`noDragStyle` (`title-bar.tsx`) are the only definitions — no surface keeps a private copy
  - Belt: inside `[data-shell="desktop"]` every control (`button`, `a[href]`, `input`, `select`, `textarea`, `label`, `summary`, `[role=button]`, `[role=tab]`, `[contenteditable="true"]`) is `no-drag`, so a new control is clickable without anyone remembering the rule
- Controls (Windows/Linux): a floating cluster pinned flush into the top-right corner (`fixed top-0 right-0`, `z-[60]`) — three no-drag buttons in Windows 11 caption geometry: `--wc-btn-w` (46px fine, 48px coarse) × 32px (`h-8`), top-aligned, leaving the rest of the 56px header row draggable
- Glyphs are inline Fluent SVGs — 16px, 1px hairline strokes, never an icon font
- Icon ink `rgb(0 0 0/89%)` light, `rgb(255 255 255/79%)` dark; flat hover fill `rgb(0 0 0/3.73%)` / `rgb(255 255 255/6.05%)`; pressed `rgb(0 0 0/2.41%)` / `rgb(255 255 255/4.19%)` (tokens: `--wc-icon`, `--wc-hover`, `--wc-active`); close hover `#C42B1C` (`--wc-close-hover`), pressed `#B0271A` (`--wc-close-active`), white glyph, full bleed into the corner (no gap — the corner click must land)
- A coarse pointer grows the buttons to 48×44 (`touch-44` floor)
- Reservation: `--wc-w` (3 × `--wc-btn-w`) is set on `documentElement` by the entry before first paint when `window.desktop` exists and platform ≠ darwin; 0px otherwise
- `--wc-btn-w` is `2.875rem`, `3rem` under `pointer: coarse`; the reservation derives from the same token, so the header always reserves exactly the space the controls take
- Applied via `pr-[calc(1rem+var(--wc-w))]` / `sm:pr-[calc(1.5rem+var(--wc-w))]` so content never slides beneath the controls
- macOS: no drawn controls — native traffic lights ride the sidebar's top-left (`titleBarStyle: hiddenInset`); the entry sets `--tl-inset: 2.25rem` on darwin; the sidebar carries `pt-[var(--tl-inset)]` so the brand row clears the lights
- Desktop shell scroll model: `<html data-shell="desktop">` (set by the entry before first paint) pins the document (`overflow: hidden`, `#root` a full-height flex column)
- Shell routes scroll in `.shell-scroll` — a scroller inside the content column that starts below the header row — so the page scrollbar begins under the header line, never beside the window controls; the header, sync banner and sidebar never scroll
- Chrome-less routes (no shell) scroll in `.app-scroll` (the `#root` flex-1 wrapper); the shell resets the viewport `scrollbar-gutter` to `auto` — `stable` would reserve a gutter even with document scrolling disabled
- Chrome-less routes: on the full-height sidebar breakpoint they show no header; the drag strip + the floating controls still cover dragging and window management over the bare page
- Web renders nothing (no strip, no controls, no reservation — `--wc-w`/`--tl-inset` stay 0px); the title bar is an Electron-only surface
- The Android app draws its own native shell in the same grammar at phone scale (Section 4.1); the sidebar toggle is the same `panel-left` icon on every shell
- The only window-control IPC path is `platform.ts` → `desktopWindow()`; UI never calls `window.desktop` directly
- Desktop-native behaviour: the window restores its last size, position and maximized state (validated against the connected displays); the shell paints its background in the user's resolved theme before the bundle boots; editable fields get the standard copy/paste context menu
- Layering order: shell header `z-30`, sidebar `z-40`, every `Dialog`/sheet `z-50`, and the floating window controls `z-[60]`; an overlay that dims the app must never dim the OS window controls — they are chrome above content

### 2.7.2 Floating phone navigation

- Below `md`, a centered capsule holds the primary shortcuts (`Home`, `Connected Devices`) plus More; More opens the full navigation drawer and stays available for account actions
- With no shortcuts, More is a single icon button; shortcuts stay in the same order across routes; the drawer holds every destination
- Every item is a 44px circular icon button with a 20px icon and an accessible name; active fill moves using the shared `SPRING` layout transition
- Selected icons use a 260ms 0.82→1.14→1 pulse on selection, not on initial mount; reduced motion uses a static selection and no icon pulse
- Surface: 4px inset, 12px bottom clearance plus safe area, solid card, 1px ring; flat — no blur, no shadow
- Content keeps its `pb-28` reservation below `md` so the floating bar never covers the last row of content
- The bar is hidden while the navigation drawer is open and while editing a field; native window controls retain their platform edge-click behavior
- Primitive: `Button size="icon"` inside a `ButtonGroup`
- Base content icon tiles use `.content-icon-tile`: 40px, 10px radius, accent-soft surface, accent ink, 20px icon; list rows (devices, recycle bin) render the same tile at 36px with a 10px radius and an 18px icon

### 2.8 App identity (names — never invent variants)

- Short: `KS Biz App` — sidebar header, compact chrome
- Full: `Kataria Syntex Biz App` — document `<title>`, Electron product name, auth header, release names
- Never: `Kataria Challan` etc. — does not exist
- `Kataria Syntex` alone is the company name — sidebar subtitle, placeholders, fallbacks, and the Android app label; never the full app name
- Brand mark: solid indigo tile with the `primary-foreground` letter; 32px/10px radius in the sidebar, 44px/14px in the auth and download lockups

## 3. Component specs (ui/*)

**Button**

- Maia sizes: 36px default (`h-9`), 32px `sm`, 40px `lg`, 36px `icon`; 44px minimum on coarse pointers; `rounded-4xl`
- Press: Maia's 1px `:active` translation plus a fill via `.btn-motion`; filled variants fade, `outline`/`ghost` fill `muted`; reduced motion drops the translation
- Variants change surface treatment, not size or press response: `default` (indigo `primary` fill), `secondary`, `outline` (`bg-input/30` + hairline), `ghost`, `destructive` (soft destructive fill + ink), `link`
- Focus: accent border + 3px `ring-ring/50`
- Max one `default` per cluster; destructive always confirm-gated
- `loading` = disabled + dim + `aria-busy`; the label never changes and nothing is injected — no pulsing pill inside buttons

**Navigation rows (`.app-nav-row`)**

- Sidebar and drawer text rows share one size: 36px desktop and 44px below `sm` or on coarse pointers, with 13px text, 8px radius, and the shared `:active` press tint
- Active row: `bg-accent text-accent-foreground`, medium weight
- Grid density tiles: `rounded-lg`, card fill, hairline border, icon over label; active state `border-primary/30 bg-accent text-accent-foreground`
- Icon rail items are 36px squares, 44px below `sm` or on coarse pointers

**ButtonGroup (icon actions)**

- App-wide icon actions (Section 2.7); lone = `Button size="icon"` (36px fine / 44px coarse), `rounded-4xl`, `ghost` or `outline`, `bg-muted` press fill
- Adjacent icon actions join in a `ButtonGroup` (`bg-muted/60`, `p-1`, `gap-1`, vertical variant for the rail); children are `ghost` with no individual borders
- Never for navigation rows

**Input**

- Height 36px on fine pointers, 44px on coarse pointers or below `sm`, `rounded-4xl`, 1px `input` border, `bg-input/30`
- Focus = accent border + 3px `ring-ring/50`; no offset halo
- Label 13px medium above, helper/error 12px below, `aria-invalid` on error
- Optional fields append a muted `(optional)` to the label; placeholders carry examples only

**Date field**

- Every date field offers `Today`, `Tomorrow`, `Yesterday` quick picks plus a built-in month calendar under the field for any other date (one app-designed calendar, identical on every shell — never the OS picker)
- When a quick pick or a day is chosen it reads selected; the one selected day carries the accent fill, today keeps a hairline ring
- The calendar header steps months (`Button size="icon" variant="ghost"` prev/next around the month name); the grid is Sunday-first and weekday letters sit above it

**Unit switch**

- One kg ⇄ grams switch per form — every weight field on the open form flips together; the default is kg
- Shared `SegmentedControl`: `rounded-4xl` frame, `bg-muted/60`, `p-1`; each segment `rounded-3xl`, selected segment card fill, no shadow

**Pickers**

- Every reference picker (company, party, color, denier, tare) is a searchable list with a `+ Add` row at its end — except the Owner picker, which lists existing companies and parties without `+ Add`
- Trigger and search use the shared `inputVariants` control class; rows use the shared `RowButton`; search fields use `SearchField`
- Party picker rows carry their role chips (Badge, Section 3); no tag filtering — every party stays pickable
- The picked row carries an accent check; an optional picker opens with a clear row at the top (`No denier`) that unsets the field
- `+ Add` opens the thin create dialog — name only; saving selects the new record and closes it, and the open form keeps every other field as typed
- The rest of the record is completed later in its Masters row — an entry is never blocked on missing master data

**Company switcher (`company-switcher.tsx`)**

- Two triggers, one dialog: the desktop header's right island shows the active company as a bordered card pill (32px tall, `rounded-4xl`, company glyph + name + chevron), and the nav drawer's company line under the brand title is a plain muted text button — one dialog behind both
- The dialog lists every company with an accent check on the active one and one `+ Add company` row (thin create, name only); picking a company closes the dialog and switches the register the pages show
- Before the first company exists the trigger reads `No company`; creating one selects it, and the entry screens show their no-company empty state until then

**Card**

- 18px radius (`rounded-2xl`), card fill, hairline ring `ring-1 ring-foreground/10`; no shadow
- Padding 24px (`--card-spacing`), 16px for `size="sm"`

**Register card (entry screens)**

- One card holds the whole register: a 56px bar, the table or phone rows, and the footer
- Bar: `All entries` 13px semibold + count pill (20px tall, accent soft, 10.5px semibold tabular), sort note `Newest first` 11.5px muted right; hairline bottom border
- Footer: count left with the register's noun (`entry`/`entries` for Raw material, `record`/`records` for Recycle bin), `Total net X kg` right, 13px semibold tabular; hairline top border
- Recycle bin: count-only footer — deleted records carry no kg total, so no `Total net` figure

**Dialog**

- Desktop: centered, `rounded-4xl` (26px), `bg-popover`, `ring-1 ring-foreground/5`, scrim `bg-black/80 backdrop-blur-xs`; enter = fade + scale 0.96→1 + slight y
- Mobile (≤sm): bottom sheet, top corners `rounded-t-4xl`
- Exit mirrors entry exactly

**History view**

- Opened by the History action on a record — a dialog with one version per row, newest first: version, who, when, and what changed (old → new)
- Restore sits on every row except the current version — the current one carries the `Current` marker

**Settings window (`settings-window.tsx`)**

- Settings is one overlay surface on every shell, never a routed page: a floating window at ≥sm, a floating island sheet at ≤sm; one component, breakpoint-decided, no platform branch
- Opens over the screen you are on: the sidebar/drawer row pushes `/settings` and keeps that screen behind (modal route, `App.tsx`); closing returns there, a direct load opens over Home
- Desktop window: 40px top/bottom and 44px side insets, 1040px max width, `rounded-4xl`, `bg-card`, 1px ring; one 260px rail (search field + section rows, hairline) beside one scrolling content pane; 32px close icon button top-right, `max-sm:hidden`
- Island sheet: detached 12px plus safe area, `rounded-4xl`, solid `island-surface`, grabber + nav row (`Settings` title + `Done` button), scrolls inside, max height `calc(100dvh - 5rem)`
- Rail search: 36px tall, `rounded-4xl`, hairline border, `bg-background`
- Rail rows filter in place as the search field is typed; rows are `.app-nav-row`-sized `rounded-md` buttons whose active row gets `bg-accent text-accent-foreground`
- Panes: Appearance (theme `SegmentedControl` of icon options, Section 2.7), Updates (version row + check/install; web shows `Reload now`), Security (`Change` row expanding the `security-panel.tsx` form in place via `MorphPanel`)
- Rows: 13px medium label + 12px muted line left, control right, `py-3.5`, hairline separators between rows
- Dismissed by ✕ / `Done` / scrim / Escape; the grabber is visual — no drag gesture (matches Dialog)
- Motion is the Dialog contract (Section 5.1) on the Dialog scrim: the window fades in with a 0.96 scale + 8px rise, the island slides up from below; exits mirror entries

**TabBar (`ui/tab-bar.tsx`)**

- `md:hidden` bottom navigation: a `fixed inset-x-0 bottom-0` bar holding one `.capsule-surface` tray (solid card + 1px ring, `rounded-4xl`, `p-1`, `gap-1`)
- Items are 44px circular `Button size="icon"` controls carrying a single 20px stroke icon — no text label; `label` reaches users via `aria-label`/`title`
- Press uses the same `:active` fill and 1px translation as app buttons
- The active item gets a shared `layoutId="selection"` pill (`bg-primary`, `SPRING`) plus a 260ms `tab-pop` icon pulse; reduced motion drops both
- `aria-current="page"` marks the active route; it navigates routes, so it is not a `role="tablist"`

**Badge**

- 12px medium, `rounded-4xl` pill, soft tint + ink in tables; solid fills stay outside tables; height 20px

**Notification toast**

- Card stack — top-centre at ≤sm, top-right at ≥sm; full contract in Section 3.2

**Empty states**

- Maia empty: centered, `p-12`, gap 16px; icon 40px accent-soft tile, title 18px medium, one-line description, no illustrations
- One action, one home: an action renders exactly once in a view — the header carries it (`PageHeader` on entry screens, the card header on the Devices screen) and the empty state stays copy-only; only a view with no header action (404, the error boundary) puts its action in the empty state

**Skeletons**

- Same shape/size as the loaded content, `animate-pulse` muted; spinners are banned; route-level skeletons are page-specific (Section 3.1)

**Tables**

- Container card radius 18px, 1px ring, overflow hidden
- Header row: 10px uppercase muted labels; hairline bottom border
- Rows: 58px tall, 12.5px data, hairline separators `border-border/65`, hover `muted/40`; numbers tabular + right-aligned
- Supplier cell: 30px deterministic-hue avatar (9px radius, 11px/700 initial) + 13px semibold name; five tones 275 / 185 / 65 / 20 / 320, hash of the name, same supplier same tone on every row
- Lot chip: inline 22px chip, 8px radius, muted fill, 10.5px medium tabular muted ink; `—` when empty
- Net kg: 13.5px semibold + 10px `kg` suffix in muted
- Actions: two 32px `Button size="icon-sm" variant="outline"` controls (History, Edit) with 16px icons, hover accent; below `sm` two 44px icon buttons

**Update notice (`updates.ts`, `toast.tsx`)**

- Notification toast (Section 3.2) — full visual contract in Section 3.3

**Update gate (`update-dialog.tsx`)**

- The one undismissable dialog — full contract in Section 3.3

**Progress bar (`progress-bar.tsx`)**

- Download/install progress — track `bg-muted` h-2 radius-full, fill `bg-primary` width 0–100% with `transition-[width] duration-200 ease-out` (no JS animation loop: the store already throttles samples and a CSS transition absorbs their spacing)
- Readout is `formatUpdateProgress` (percent · total size) in `tabular-nums` 12px muted — no transferred bytes, no ETA
- `role="progressbar"` + `aria-valuenow`; a `totalBytes` of 0 means unknown and the bar shows an indeterminate shimmer instead of a lying 0%; never a spinner (Section 3.1)

**Download page (`download.tsx`)**

- Public pre-auth page on a neutral background — full contract in Section 3.4

**Closed registration (`auth.tsx`)**

- After account lookup, unknown users see a blocking Dialog before any OTP request: title `Registration closed`, one-line copy `New account registration is currently closed.`
- The server enforces the same state at OTP request and signup; existing account sign-in is unchanged

**Registration password (`auth.tsx`)**

- Required password field with `new-password` autocomplete; minimum 10 characters
- Keep the helper line below the field; disable submit until the name and password meet their minimum lengths

**QR login panel (`qr-login-panel.tsx`)**

- Frame is `size-48`, radius 10px, 1px border; the white interior (`--qr-canvas`, `#ffffff`) exists only while the QR drawing shows, so its white canvas and the quiet zone read as one surface
- Loading and error states sit on the card surface, keeping the error's outline button readable in both themes

**QR approve (`scan-approve.tsx`)**

- The one screen that hands a session to a device we cannot see, so it names the requester instead of only the account
- Before the button: a `dl` detail block (radius 10px, 1px border, `bg-muted/40`, 12/10px padding, 8px row gap) with label left in 13px muted and value right in 13px medium foreground, truncating with `truncate`
- Rows: `Claims to be` (the requester's self-reported label, so the row never implies the server verified it — `unknown device` when absent) and `Signs in as` (server-derived)
- Below the block, a `Code ends in` field (monospace, tracking +0.18em, uppercase letters/digits, clamped to 4 characters) that the approver must fill with the code's last 4 characters read off the waiting device — the typed suffix is the approval proof, so a forwarded link alone cannot approve
- Card description is one line: `Check the device, then type the code from its screen.`; success names the device that was signed in
- No approval is possible without a session on this device

**Change password (`security-panel.tsx`)**

- Settings → Security, rendered inside the Security pane of the settings window behind the `Change` row disclosure
- Two proof modes toggled by a full-width link button, never tabs or a dialog: current password + new password, or a six-slot `InputOTP` code sent to the account identifier (same masking and 30s resend cooldown as the login code step)
- New-password field keeps the registration contract (minimum 10, `new-password` autocomplete, submit disabled until valid)
- Errors inline via `FieldError`; success is a toast `Password updated.` and a reset back to current-password mode

### 3.1 Loading skeletons — every screen gets its own shape

A skeleton stands in for real content, so it must mirror that screen's layout — never one generic shape for all pages.

- Route-level (chunk load): `src/main/ui/components/page-skeletons.tsx` holds one skeleton per screen plus `routeSkeleton(pathname)`; the shell's `InnerPageLoader` maps the current pathname to the matching skeleton and renders it inside the existing page gutter (PageTransition padding applies — skeletons never add their own page padding)
- Standalone routes outside the shell (`/auth`, `/downloads`, `/login/scan/:id`) wrap their own `Suspense` with `AuthSkeleton` / `DownloadSkeleton` / `ScanApproveSkeleton`
- Page-level (data load): pages keep their own shaped skeletons in place of their real blocks; never a bare rectangle where structured content will appear
- Building blocks: `PageHeaderSkeleton` (title `h-8 w-56`, description `h-3 w-72`, action `h-11 w-32 rounded-4xl sm:h-9 touch-44`), `DeviceRowSkeleton` (36px tile, two text lines — shared by `DevicesSkeleton` and the devices panel's own loading state), `RawEntryRowSkeleton` (30px avatar, two lines, kg, two 32px action tiles) and `RecycleItemRowSkeleton` (36px tile, three lines — each shared with its page's own loading state), `SettingsWindowSkeleton` (the settings overlay's own fallback in `App.tsx` — window/island frame, outside the shell gutter), `DownloadSkeleton` (lockup line, title + status, recommended card, compact list card), `DevicesSkeleton` / `RawMaterialSkeleton` / `RecycleBinSkeleton` (card + 56px bar)
- Rules: every skeleton is `aria-hidden`; `animate-pulse` only (globals.css collapses it under `prefers-reduced-motion`); tokens only, no raw colors; a new screen ships with its own skeleton entry in `routeSkeleton` in the same change

### 3.2 Notification toast

- Card stack: `rounded-4xl`, card surface, 1px ring, no shadow, auto-dismiss
- Top-centre on phones (≤sm), top-right on wider screens — 16px inset from the top and, at ≥sm, the right edge
- Drops from the top edge on `EASE_OUT` — 380ms in, 300ms out (overrides sonner's 400ms `ease`; see Section 5); exits mirror entries
- A tinted status glyph sits left of a 14px semibold title with an optional 13px muted description, and that second line always renders
- Dwell 4000ms success / 8000ms error
- Max 3 visible; dismiss by the close button or a swipe
- Every shell renders the same toast through the shared bundle (Sonner; `position` flips `top-center` → `top-right` at `sm` in `ui/components/toast.tsx`, `main.tsx` configures the toast sink, and `ui/App.tsx` mounts it); there is no separate Android toast file

### 3.3 Update surfaces

- Routine update notice — uses the notification toast from Section 3.2; a short title and one-line description, with no action on native shells; web adds one `Reload` action; the update schedule and per-shell copy live in `spec.md` Section 5.3
- Update gate (`update-dialog.tsx`, mounted once in `ui/App.tsx`) — the one undismissable dialog: `hideClose`, no outside/Escape dismiss, icon + title + one-line description + single action button
- Gate action AND copy come from the host's update action (`updateAction()` in platform.ts, never a host check in the component): web `Reload now`, Windows/Linux `Restart and update`, macOS `Download update` (manual DMG), Android `Update app`
- While the update downloads it gains a centered 12px tabular readout (`formatUpdateProgress`: percent · size) and the button dims via `loading` — the label never changes
- A failed attempt renders one honest line from the store's `failure` (the release is still publishing; the download failed verification; Android needs install permission or could not open the installer) — a connection message appears only when the update service could not be reached
- Forced update only — never reuse this pattern for anything dismissable
- At `≤sm` (including the Android shell) it renders as an undismissable bottom sheet against the same contract

### 3.4 Download page (`download.tsx`)

- A signed-out browser opening `/` goes to `/downloads`; this is the single public download page
- Download uses the neutral page background, the same lockup, and a 640px content width; one page title and one version/status line sit above the download choices
- A detected Windows x64, Windows arm64, macOS Apple Silicon, Linux x64, Linux arm64, or Android build gets one recommended Card with its brand glyph, package type, and primary Download action; CPU detection uses browser hints where available; the accent border marks the card — no solid accent fill
- The Linux brand glyph is the monochrome Tux penguin on a square `0 0 24 24` viewBox; every glyph is sized by width and height alone — no per-glyph viewBox overrides and no letterboxing
- The web action is `Use web version` and opens `/auth`; it appears below the recommended download, and when the OS or supported CPU target is unknown it is the main action with all installer rows still available
- All remaining builds appear as compact rows in one Card — Windows and Linux appear once per CPU target (x64, arm64); if detection is unavailable, every row appears; no installation-instructions disclosure
- Download actions are plain anchors to their `/releases/*` URL; the browser owns transfer progress — the page does not buffer installers or show a second progress indicator; the release manifest supplies every URL
- Loading uses button-shaped 10px skeletons; an unavailable release has one status line and disabled download actions; spinners are not used
- Downloads render only in a plain browser (`isPlainBrowser()` in `platform.ts`); Electron and Android are the app; `/downloads` redirects to `/auth` in those shells

## 4. Layout

- Content max width: 1200px for data pages, 640px for forms/auth; the settings window is its own floating surface (1040px, Section 3), not a routed page column
- One home per feature: every surface lives at exactly one route — Settings never repeats a screen that has its own nav destination. A shortcut points at the owner (TabBar, a link row); a copy of the surface never ships
- Page structure is always: `PageHeader` (title + optional description + one optional right-aligned action) → content; the page has no eyebrow, and title and description never repeat the same concept
- Not found (404) and scan approve are chrome-less: `p-4 sm:p-6` gutter and the `BrandLockup` header; scan approve adds a visible `Back` action to `/`
- Mobile: single column, cards; ≥sm: grids (`minmax(0,1fr)`); ≥xl: data grids up to 4 columns; card grids keep equal heights (`grid` + stretch)
- Mobile nav: floating shortcuts (Section 2.7.2) plus one full-screen nav drawer, opened from More or the header menu button; desktop: left sidebar; drawer and sidebar share the same items, order and icons
- Full-screen nav drawer: covers the viewport, `bg-card`, slides from the left 280ms `EASE_DRAWER`, exits 20% faster, no scrim (nothing remains visible to tap); closed by X, Escape or navigation — nothing else, and never a swipe gesture
- Drawer layout top→bottom: brand title (`text-2xl`, 700, −0.022em, "KS Biz App") with the active company line (opens the company switcher), a touch close button top-right, the right-aligned List/Grid `SegmentedControl` (Section 2.7), the shared nav list, and a pinned footer: identity (avatar 36px + name + email/phone) left, a theme-toggle + log-out `ButtonGroup` right
- Drawer and sidebar text rows share `.app-nav-row`: 36px desktop, 44px below `sm` or on coarse pointers, 13px labels, 16px icons, 8px radius, and `bg-accent text-accent-foreground` selection; reduced-motion disables spatial movement and keeps fades within 200ms
- Nav density — list or grid: the drawer's nav list has two renderings from one source; list (default) is the `.app-nav-row` column above; grid is a 2-column tile field where each destination is a card (`rounded-lg`, hairline border, `bg-card`, icon over centred 13px label, min 5rem tall, badge pinned to the top-right corner, active border `primary/30` + accent fill); section labels span the full row in grid, never one cell
- The list/grid choice is a real control, not a build-time flag: a segmented List/Grid switch on the page, remembered per account like every other display preference; same `.app-nav-row` sizing, same icons, same order in both renderings — only the arrangement changes
- Sidebar search: the expanded desktop sidebar carries one filter field between the brand row and the nav — 36px tall, `rounded-4xl`, hairline border, `bg-background`, `Search` icon left, a `⌘K` hint right; it narrows the nav list in place (items that don't match drop out, and a section left with no items disappears); `Ctrl/Cmd+K` focuses it (expanding the rail first if collapsed); Escape clears a non-empty field; it is not a command palette and never searches data; absent from the collapsed rail
- A collapsed sidebar expands on hover as an overlay — the page underneath never moves; opening waits ~120ms of hover intent; closing waits ~180ms after the pointer leaves; the overlay carries no shadow — the hairline border is the only edge in the shell
- Every screen answers: Where am I? (header) Where can I go? (nav) How do I get out? (back/close) — wayfinding is never optional

**List pages — entry screens**

- Every entry screen (raw material, send to job worker, receive from job worker, in-house dyeing, final coning, packing) uses one layout: `PageHeader` with a single `Add new` action, then the register card (Section 3)
- No entries yet: the register bar renders with `0`, and the empty state (Section 3) sits below it in the list area; the `Add new` action stays available
- The page lists all entries — it is the register
- Rows read newest first; the bar notes `Newest first`; the footer carries the entry count and the total net kg of the rows shown (`tabular-nums`); a row with no lot shows `—`
- The table is the ≥sm rendering; below `sm` each row stacks — supplier avatar + name and net kg on the first line, `date · lot · owner` muted underneath, two 44px icon buttons at the right
- The `Add new` form opens in the Dialog — centred on desktop, bottom sheet at `≤sm` (Section 5.1)

### 4.1 Android shell — phone scale

- `apps/android` is a Capacitor 8 WebView over the same `apps/app` bundle — no second UI, no Android token set, nothing to port
- The phone renders the web layout at the `≤sm` breakpoint (Section 4)
- Materials: every surface is flat solid `--card` — the fixed bar, menu button and settings island carry a 1px ring, no blur. Dialog scrims keep their 80% dim, drop the blur. The WebView pays a full backdrop readback per moving-sheet frame (host mechanism: `spec.md` Section 5.1)
- Behaviour, adapter branching, and release steps live in `spec.md` Section 5 — this document keeps only the visual contract: the update gate renders as an undismissable bottom sheet (Section 3.3), and routine APK availability stays in Settings as OS chrome, not an in-app surface

## 5. Motion grammar

Presets live in `src/main/ui/lib/motion.ts` — import them, never re-derive.

- `EASE_OUT` — `cubic-bezier(0.16,1,0.3,1)` — all enter/exit tweens
- `EASE_IN_OUT` — `cubic-bezier(0.65,0,0.35,1)` — symmetric repositions
- `EASE_DRAWER` — `cubic-bezier(0.32,0.72,0,1)` — sheets/drawers
- `SPRING` — spring, bounce 0, 0.38s — default for anything touchable
- `MORPH` — alias of `SPRING` — morph entrances (Section 5.1)
- `MORPH_EXIT` — spring, bounce 0, 0.3s — morph exits, ~20% faster (Section 5.1)
- `DRAWER_SPRING` — spring, bounce 0.12, 0.36s — ONLY momentum-driven (flicked sheets)
- Durations: 140 fast / 200 base / ≤400ms UI / 260ms theme flip (Section 5.2)

**Rules**

- MORPH covers every state-driven size or shape change: the shared 380ms zero-bounce spring for Motion `layout`/`layoutId`, 300ms for exits; CSS content expansion uses `MorphPanel`, `grid-template-rows`, and the `--duration-morph-open` / `--duration-morph-exit` tokens with `--ease-morph`; Sonner stack-size changes use `--ease-morph`; sidebar pinning animates the sidebar with Motion `layout` and the content-column padding with `--ease-morph`; data progress fills keep their 200ms transition; never animate layout with `top`, `left`, or margins
- Enter and exit are the same path reversed: slide in from right → dismiss to right; morph exits use 300ms, entries use 380ms
- Bounce only after momentum: dialogs, sheets, fades — bounce 0; flicked sheets ≤0.12; nothing else
- Choreography: stagger siblings 40ms (max ~5 items staggered), page entrance = fade + 4–6px rise ≤240ms; no parallax, no looping animations (one exception: the pre-auth wash drift — 38–47s alternate, transform only, stills under `prefers-reduced-motion`), no hover scale >1, no emoji/confetti
- Press feedback is Maia's 1px `:active` translation plus a fill: filled buttons fade, `outline`/`ghost`/rows tint `muted`, through the shared `.btn-motion` transition (150ms, globals.css); nothing scales on press, and reduced motion keeps the fill, drops the translation
- Interruptibility: anything a user can grab uses springs (motion/react); re-target from current value, carry velocity
- When in doubt, don't animate: motion earns its place by explaining where things came from or where they went
- `prefers-reduced-motion`: spatial movement is disabled; remaining fades and color changes stay within 200ms (handled centrally in globals.css + `useReducedMotion()` in components)

**Third-party surfaces**

- Ship their own animation timing; Sonner's toasts default to 400ms `ease`, and `globals.css` overrides the toast transition to `EASE_OUT` so the notification toast (Section 3.2) matches this grammar; any third-party animated surface gets the same override — never a documented exception

### 5.1 Overlay surfaces

Dialogs enter and exit on one curve pair, never a cut.

- Timing: `MORPH` in, `MORPH_EXIT` out (`src/main/ui/lib/motion.ts`); both use the critically damped SPRING curve; entries are 380ms and exits 300ms
- Desktop dialog: `opacity 0→1`, `scale 0.96→1`, `y 8→0`, centred with a `-50% -50%` translate; radius is static (`rounded-xl`, 16px) — no radius step while open
- At `≤sm` the same dialog becomes a phone bottom sheet: `y 100%→0` slides the full path, top corners `rounded-t-4xl`, safe-area bottom padding; one component, breakpoint-decided, no platform branch (Section 4.1)
- Scrim: `bg-black/80` + `backdrop-blur-xs`, `opacity` on a fixed 0.2s `EASE_OUT`
- Reduced motion collapses every surface to a bare `opacity` fade, with `duration: 0` on exit
- CSS-only disclosures use `MorphPanel` and `grid-template-rows` with `--ease-morph` (the SPRING curve, sampled once in globals.css) — never a raw CSS width/height tween

### 5.2 Theme switch & screen flip

- Control — cross-rotate: sun and moon stay mounted in the icon button (`theme-switch.tsx`) and rotate through the change — 260ms `EASE_IN_OUT` rotation, 200ms fade in, 160ms fade out (exits ~20% faster); reduced motion keeps the crossfade, no rotation
- Screen flip — crossfade: `use-theme.ts` runs one View Transition; the old screen dissolves into the new one in 260ms (`ease-out`, `globals.css`); a single-flight queue serializes rapid clicks so transitions never overlap or black out; inner transitions freeze for the snapshot (`html.vt`) so the crossfade carries the motion; reduced motion, or no View Transition support, swaps instantly

## 6. Accessibility floor (non-negotiable)

- 44×44px touch targets on coarse pointers; dense 30/40px sizes stay on desktop
- Visible focus ring (2px accent, 2px offset) alongside the hairline brighten
- `aria-invalid` + inline error text; labels on every input (no placeholder-only labels)
- Contrast ≥ 4.5:1 body / 3:1 large; safe-area insets honored; `tabular-nums` for anything numeric that updates

## 7. Codebase map (where things live)

System and server layout (`src/server`, `electron/`, `packages/*`): `spec.md` Section 3.

- Tokens (color/radius/ease/motion timing): `src/main/ui/globals.css`
- Motion presets: `src/main/ui/lib/motion.ts`
- Stagger/Skeleton/PageTransition: `src/main/ui/components/motion.tsx`
- Per-screen route skeletons (Section 3.1): `src/main/ui/components/page-skeletons.tsx`
- Primitives (shadcn/ui Maia): `src/main/ui/components/ui/*`
- Shared controls: `src/main/ui/components/ui/segmented-control.tsx`, `search-field.tsx`, `row-button.tsx`
- Date field (Section 3): `src/main/ui/components/ui/date-field.tsx`
- Pickers + thin create dialog (Section 3): `src/main/ui/components/ui/picker.tsx`
- Morphing disclosure panels: `src/main/ui/components/ui/disclosure.tsx`
- Reference data store — companies, parties, deniers, active company: `src/main/store/masters.ts`
- Typed wrappers for the business routes: `src/main/lib/business-api.ts`
- Raw material register + entry form: `src/main/ui/pages/raw-material.tsx`, `src/main/ui/components/raw-material-form.tsx`
- History view (Section 3): `src/main/ui/components/history-dialog.tsx`
- Recycle bin page: `src/main/ui/pages/recycle-bin.tsx`
- Register chrome (Section 3): `src/main/ui/components/register-card.tsx` (`RegisterCard`, `RegisterBar`, `CountPill`, `RegisterFooter`, `RegisterFooterSkeleton`)
- Company switcher (Section 3): `src/main/ui/components/company-switcher.tsx`
- Nav display preferences (density): `packages/app-core/src/nav-prefs.ts`
- Icon buttons & groups (Section 2.7): `button.tsx` (`Button`, `ButtonGroup`)
- Theme toggle (cross-rotate, Section 2.7): `src/main/ui/components/ui/theme-switch.tsx`
- App frame (sidebar/header/nav drawer): `src/main/ui/components/app-shell.tsx`
- Settings window + its modal-route plumbing (Section 3): `src/main/ui/components/settings-window.tsx`, `src/main/ui/lib/modal-route.tsx`
- Nav config (sections/items): `src/main/ui/components/nav-config.tsx`
- Page scaffold: `src/main/ui/components/page-header.tsx`
- Update gate (Section 3.3): `src/main/ui/components/update-dialog.tsx` — mounted once in `ui/App.tsx`
- Notification toast (Section 3.2): `src/main/ui/components/toast.tsx`, configured in `main.tsx`, mounted in `ui/App.tsx`
- Brand mark + lockup (sidebar, auth, download, scan approve, 404): `src/main/ui/components/brand.tsx`
- OS brand glyphs (download/entry): `src/main/ui/components/brand-icons.tsx`
- Error-code → human copy: `packages/app-core/src/errors.ts` (`friendlyError`)

## 8. Agent checklist (before any UI change ships)

- [ ] Radii/heights/spacing match Section 2 — no new magic numbers.
- [ ] Same-height, same-radius controls within each row/cluster.
- [ ] One primary action per screen region; destructive gated by confirm.
- [ ] One action, one home — no button or link renders twice in one view; a header action never repeats inside the empty state.
- [ ] Loading = skeletons shaped like the content; empty = Empty pattern.
- [ ] List screens render the register card: 56px bar + count pill, 58px rows on ≥sm, stacked rows below, footer totals.
- [ ] Color comes from semantic tokens; indigo marks primary actions and selection only.
- [ ] Motion uses presets, honors reduced-motion, exits mirror entries.
- [ ] Dark mode checked (tokens only — no raw colors).
- [ ] 44px targets + focus rings + labels verified on the mobile breakpoint.
- [ ] Looks at home next to Linear and the shadcn/ui Maia reference. If it reads as "admin template", it is not done.
- [ ] This document updated in the same change (Section 9).

## 9. Keeping this document current

This document is a living contract, not a snapshot. After every UI change, in the same change:

- If you used a value or pattern this document doesn't define, add it here first (owner approves), then use it.
- If a change made any section above untrue, rewrite that section to describe what IS now — current state only, no history narration.
- One bundle, one UI — a change to any section is a change to every shell that renders it; platform-specific behaviour belongs only in `apps/app/spec.md` (Section 5.1), never as a UI fork here; run the verification protocol in `AGENTS.md` Sections 2.3–2.4.
- If code and this document disagree, the mismatch ships fixed in the same change, never deferred.
