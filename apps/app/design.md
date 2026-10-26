# design.md — apps/app design system (single source of truth)

**Scope**

- One design language: shadcn/ui Base UI **maia** (preset `bbVJxYY`, style `base-maia`), Base UI components, lucide icons. One radius ladder, one neutral palette, one motion grammar.
- Soft, rounded shapes and generous spacing. Every screen looks like the same product built by one hand.
- A value not in this document is not invented — extend this document first (owner approves), then use it.
- Applies to `apps/app` only — `apps/web` has its own identity.
- Tokens live in `src/main/ui/globals.css`; code never hardcodes what a token already provides. No hex, no `rgb()`, no `oklch()`, no Tailwind palette classes in components.
- The Windows caption states are the one chrome exception: `--wc-*` reproduce Windows 11 window controls exactly.
- The Android app renders this same bundle at the `≤sm` breakpoint — no separate Android token set or primitives.

Contents: 1 Principles · 2 Foundations (2.1 tokens, 2.2 radius, 2.3 spacing, 2.4 type, 2.5 color and surfaces, 2.6 controls) · 3 Components (3.1 loading/empty/error, 3.2 toast) · 4 Layout (4.1 window chrome, 4.2 phone-scale contract, 4.3 download page) · 5 Motion · 6 Accessibility · 7 Codebase map · 8 Checklist.

## 1. Principles

- **Calm.** Nothing moves without a reason. Whitespace is the design.
- **Maia.** Soft pill controls, floating popups, generous padding. One restrained shadow per surface, no gradients by default.
- **Consistent.** Same control = same shape, size, spacing, behavior, everywhere.
- **Unification law (owner)** — every element below obeys it, one component per kind:
  - One shape, one size, one skin, everywhere — every shell, both themes. A component never resizes, restyles, or re-radiuses per screen; context changes which component you use, never what it looks like.
  - A per-screen override of shape/size/skin on a shared component is a bug, not styling. Report it, never carry it forward.
  - Variants change ink only where the owner listed them; everything else stays identical.
  - Exceptions exist only in this document's sanctioned list (OS window chrome, registry-internal micro paddles). Anything else drifts = unify it.
- **Physical.** Feedback on press, springs over keyframes, interruptible motion, exits mirror entries.
- **Legible.** Hierarchy from weight + size + color, never from decoration.
- **Respectful.** Reduced motion, reduced transparency, high contrast, safe areas, 44px targets — always on.
- **Say it once.** One concept, one label per screen. No filler copy.
- **One source.** Registry components in `ui/` stay stock — forked needs live in app-owned files outside it, or in the app-maintained dropdown primitives (`select.tsx`, `combobox.tsx`, `popover.tsx` maintained for the unified "Comfort solid" contract) and the five app-composed ui files that are OURS (not registry): `date-field.tsx`, `picker.tsx`, `search-field.tsx`, `disclosure.tsx`, `theme-select.tsx`.

## 2. Foundations

### 2.1 Tokens

- Color and radius live in `@theme inline` in `globals.css`; the preset is `base-maia`, base color neutral, font Inter.
- Core tokens: `--background`, `--foreground`, `--card`, `--card-foreground`, `--popover`, `--popover-foreground`, `--primary`, `--primary-foreground`, `--secondary`, `--secondary-foreground`, `--muted`, `--muted-foreground`, `--accent`, `--accent-foreground`, `--destructive`, `--border`, `--input`, `--ring`, `--sidebar-*`, `--chart-1..5`.
- App-only tokens: `--success`, `--warning` (state only), `--qr-canvas` and `--qr-ink` (fixed QR contrast on a white canvas), `--wc-*` (window chrome).
- Radius base: `--radius: 0.625rem` (10px). Every radius derives from it.
- Font: Inter Variable through `@fontsource-variable/inter`, wired as `--font-sans`; headings share it (`--font-heading`).

### 2.2 Radius

| Utility        | Value | Used for                                                                                               |
| -------------- | ----- | ------------------------------------------------------------------------------------------------------ |
| `rounded-sm`   | 6px   | `Kbd` hints, inline code chips                                                                         |
| `rounded-lg`   | 10px  | empty-state dashed containers and icon tiles                                                           |
| `rounded-xl`   | 14px  | textarea, small tiles, lot chips, tooltips, skeletons, option-menu rows and footer actions             |
| `rounded-2xl`  | 18px  | Card, Select/Combobox/Popover popup surfaces, nav rows and rail rows                                   |
| `rounded-3xl`  | 22px  | spare — widest floating panels where 4xl is too much                                                   |
| `rounded-4xl`  | 26px  | Button, Input, InputGroup, Select trigger, Dialog, AlertDialog, Badge, progress track, pill components |
| `rounded-full` | 999px | avatars, status dots, count pills, icon-only tap controls (`IconButton`), circular nav items           |

- Controls are pills (`rounded-4xl`); the icon-only tap is the one circle exception (`IconButton`). Panels that hold them step one rung down (Card `rounded-2xl`, popup `rounded-2xl`, textarea `rounded-xl`, option rows `rounded-xl`).
- A surface nested inside another drops one step, never two.
- Never an arbitrary radius (`rounded-[18px]`). Never a hand-written radius to imitate maia.
- Radius depends on the role, never the page.

### 2.3 Spacing — 4px grid

- Inline gaps (icon to text): `gap-1.5` / `gap-2`.
- Control padding lives in the primitive; never re-pad a primitive at the call site.
- Card padding: 24px (`--card-spacing`); `size="sm"` cards 16px.
- Dialog padding: 24px (`p-6`), sections `gap-6`.
- Between related fields: `gap-3` / `gap-4`; field groups `gap-7` (`FieldGroup`).
- Page block: `mt-6`, sections stacked with `gap-4`.
- Page gutter: 16px mobile, 20px from `sm`, 24px from `xl`.
- Grid gaps: 12px mobile, 16px desktop.
- Rows: table rows 40px+ from `sm` (`h-10`), phone rows `p-4`.
- Register bar: `min-h-12 px-4 py-2`; footer `px-4 py-3`.
- Settings rows: `min-h-10 py-3` with hairline separators.
- Related items 4-12px apart, groups 16-24px, sections 24-32px. Never two spacings for one relationship on one screen.

### 2.4 Type — Inter Variable

| Role                       | Classes                                                   |
| -------------------------- | --------------------------------------------------------- |
| Page title                 | `text-2xl font-semibold tracking-tight`                   |
| Page description           | `text-sm text-muted-foreground`                           |
| Section head               | `text-base font-medium`                                   |
| Card title                 | `text-base font-medium` (`text-sm` in a `size="sm"` card) |
| Dialog title               | `text-base leading-none font-medium`                      |
| Body                       | `text-sm` / `text-base`                                   |
| Meta, helper, row subtitle | `text-xs` / `text-sm text-muted-foreground`               |
| Micro label, table cell    | `text-xs text-muted-foreground`                           |
| Data and numbers           | inherit + `tabular-nums`                                  |

- The scale is `text-xs` 12px, `text-sm` 14px, `text-base` 16px, `text-lg` 18px, `text-xl` 20px, `text-2xl` 24px. Never `text-[13px]`, `text-[15px]`.
- Root font size is 16px. Never make the root fluid.
- Body is `1rem` at `line-height: 1.6`. Headings add `tracking-tight`; body copy carries no tracking override.
- No italic, no underlined text except links, no text-transform on body copy.
- Pages have no eyebrow — the title leads.
- Dates and numbers render through `packages/shared/src/format.ts`: `fmtRelative`, `fmtDay` (`DD Mon YYYY`), `fmtKg`. One formatter per job, everywhere.
- Pairing codes keep wide tracking (`tracking-[0.18em]`) with `tabular-nums` — the one legibility exception.

### 2.5 Color & surfaces

- Surfaces are neutral: `background` → `card` → `popover`. Hierarchy from that stack plus one restrained shadow, never decoration.
- Light: `background` white, `foreground` near-black, `border` light neutral.
- Dark: tokens flip centrally (`globals.css` `.dark`).
- `primary` is near-black in light, near-white in dark. It marks the one primary action and the active selection.
- Elevation ladder: flat chrome (sidebar, header) no shadow; Card `ring-1 ring-foreground/10`; Select/Combobox/Popover popups solid neutral `bg-popover` with `border border-border`, `rounded-2xl`, `p-1.5` inset, `shadow-2xl ring-1 ring-foreground/5`; dialogs `ring-1 ring-foreground/5`.
- Dialog scrim: `bg-black/80` + `backdrop-blur-xs` — official `DialogOverlay`; Android drops the blur through the `data-host="android"` rule in `globals.css`.
- Windows close glyph keeps white ink over `--wc-close-*` — the one sanctioned palette class, fixed window chrome either way.
- Status uses `--success`, `--warning`, `--destructive` as soft fill + full-strength ink. State only, never decoration.
- Border hairlines are 1px `--border`. Hover shifts background, not border.
- The QR canvas stays `#ffffff` in both themes so the code keeps scan contrast (`--qr-canvas`).
- Focus: `border-ring` + 3px `ring-ring/50` on controls; plain links get a 2px `--ring` outline.
- Focus-ring clearance: the ring paints 3px outside the control, so every clipping or scrolling ancestor keeps 4px of room. Scroll containers use `ring-room` (4px padding + matching negative margin); animated clip wrappers use `ring-clip` (`overflow: clip` + 4px `overflow-clip-margin`). A bar that holds a 44px control is at least 52px tall. A clipped ring is a bug, never a style choice.

### 2.6 Controls

| Size      | Height        | Use                                  |
| --------- | ------------- | ------------------------------------ |
| `xs`      | 24px (`h-6`)  | dense inline actions                 |
| `sm`      | 32px (`h-8`)  | table actions, compact dropdowns     |
| `default` | 36px (`h-9`)  | every standard Button, Input, Select |
| `lg`      | 40px (`h-10`) | page-level primary action            |

- Icon-only taps: ONE `IconButton` (`components/icon-button.tsx`) — always a 44px circle, native touch floor, one skin; it never resizes. Registry `icon*` sizes and `icon-xs` paddles stay registry-internal (combobox chips, calendar cells).
- Glass: 44px circular controls always use a 4px backdrop blur with a 10% `--background` tint, including on touch devices.
- Icon `ThemeSelect` uses a 44px circular `SelectTrigger` and shares the `IconButton` glass feedback.
- Reduced transparency: circular controls use a solid `--card` fill with no blur.
- `pages/scan-approve.tsx` uses a desktop `Back` pill from `sm` and the shared 44px `IconButton` below `sm`; one is visible at a time.
- Coarse-pointer floor: `globals.css` keeps Button, Input, InputGroup, Select trigger and Textarea, as well as option-list items, at a 44px minimum height under `pointer: coarse` and mobile `≤sm`. `touch-44` adds the 44px width floor for primary tap targets.
- Controls in one row share one height. Never mix 24px and 40px in one row.
- Adjacent actions container: `ButtonGroup` (`ui/components/ui/button-group.tsx`).

## 3. Components

**Button** (`ui/button.tsx` — never edit; app needs go in app files)

- Pill (`rounded-4xl`). Variants: `default` (primary fill), `secondary`, `outline` (soft input-skin fill), `ghost`, `destructive` (soft fill), `link`.
- Pending state: `LoadingButton` (`components/loading-button.tsx`) = disabled + `aria-busy` + `Spinner` (`ui/spinner.tsx`). The label does not change.
- Icon-only: `IconButton` (`components/icon-button.tsx`) — the one 44px circle: locked `outline` skin (border + soft input fill + ink glyph), never resizes, `loading` spinner support; `DialogIconButton` = the dialog corner X in the same circle. Call sites add only ink, position or elevation classes.
- Max one `default` per cluster. Destructive is always confirm-gated.

**Input / Textarea** (`ui/input.tsx`, `ui/textarea.tsx`)

- Input: `h-9 rounded-4xl border-input bg-input/30`, `text-base md:text-sm`, focus `border-ring` + 3px ring, `aria-invalid` states built in.
- Textarea: `rounded-xl bg-input/30`, field-sizing content.
- Label above (`FieldLabel`), helper and error below (`FieldDescription`, `FieldError` from `ui/field.tsx`), `aria-invalid` on error, optional fields append a muted `(optional)` to the label.
- Input-shaped containers use `InputGroup`/`InputGroupInput`/`InputGroupAddon` (`ui/input-group.tsx`).

**Kbd** (`ui/kbd.tsx`) — key hints inside input groups and menus (`rounded-sm bg-muted`).

**Card** (`ui/card.tsx`)

- `rounded-2xl bg-card ring-1 ring-foreground/10`, padding `--card-spacing` (24px), `size="sm"` 16px.
- `CardHeader`, `CardTitle`, `CardDescription`, `CardAction`, `CardContent`, `CardFooter` — never bare divs. `CardFooter` carries no band.

**Dialog / AlertDialog** (`ui/dialog.tsx`, `ui/alert-dialog.tsx`)

- Centered `rounded-4xl bg-popover p-6 ring-1 ring-foreground/5`, max width `sm` unless content needs more; official overlay (dim + blur, built in).
- Tall dialogs clamp identically at every call site: `DialogContent` runs `flex max-h-[calc(100dvh-2rem)] flex-col gap-4`, content scrolls inside — the popup never rolls a per-dialog variant.
- Destructive confirm: `AlertDialog` (scrim-focused, non-dismissable body), `AlertDialogAction`/`AlertDialogCancel`. Never a plain Dialog for confirms.
- `DialogFooter` right-aligned from `sm`, stacked reverse below. No band.

**Badge** (`ui/badge.tsx`) — `h-5 rounded-4xl px-2 text-xs font-medium`; variants `default`, `secondary`, `outline`, `destructive`, `ghost`, `link`. Soft tint + ink in tables.

**Empty** (`ui/empty.tsx`)

- `Empty`, `EmptyHeader`, `EmptyMedia`, `EmptyTitle`, `EmptyDescription`, `EmptyContent`; dashed `rounded-lg` container `p-12`, icon tile `size-10 rounded-lg bg-muted`. No illustrations.
- Inside a framed card the container is inset `m-4`. One action, one home: the header owns it; only a view with no header action (404, error boundary) puts its action in the empty state.

**Register card (entry screens)**

- One symmetric surface holds the whole register (`components/register-card.tsx`): the 48px minimum bar, the table or phone rows, and the footer. Container `rounded-4xl bg-card ring-1 ring-foreground/10` — the register is a full-screen floating panel, one rung above a content Card.
- Bar: `min-h-12`, title `text-sm font-semibold` + count pill, note `text-xs text-muted-foreground` right; hairline bottom border.
- Footer: count left, `Total net` label `text-xs` + value `text-sm font-semibold tabular-nums` right; hairline top border.
- Recycle bin is count-only — deleted records carry no kg total.

**Option lists (Unified "Comfort solid" contract)**

- Every list choice uses `Select`, `Combobox` or `PickerField` — never a segmented control or pill tray.
- Short fixed lists: `Select` (`ui/select.tsx`), trigger `h-9 rounded-4xl border-input bg-input/30 px-3`, `size="sm"` (`h-8`) in dense rows.
- Long, grouped or searchable lists: `Combobox` (`ui/combobox.tsx`); the app composes `PickerField` (`ui/picker.tsx`) — searchable dropdown with the `+ Add` thin create dialog (`ThinCreateDialog`).
- Desktop popups (`SelectContent`, `ComboboxContent`, popover surfaces) follow the unified "Comfort solid" contract:
  - Solid neutral popup surface: `bg-popover`, `border border-border`, `shadow-2xl ring-1 ring-foreground/5` (no frosted glass or backdrop blur).
  - Geometry: 18px popup corner radius (`rounded-2xl`), 6px panel inset (`p-1.5`).
  - Clearance & placement: 6px clearance from the trigger (`sideOffset: 6`), including menus placed above their trigger; `alignItemWithTrigger: false` so popups never overlap or cover their trigger button.
  - Option rows: 40px high on desktop (`h-10`), 14px corner radius (`rounded-xl`), 2px gap (`gap-0.5`), padding `pl-3 pr-9`.
  - Touch floor: 44px option rows and triggers on coarse-pointer/mobile (`globals.css`).
  - States: Hover and keyboard focus use a muted neutral fill (`bg-muted`); selected item uses the primary check (`text-primary` at `right-3`) and medium text (`font-medium`), with no separate selected background fill.
  - Group labels: unified `px-3 py-2 text-xs font-medium text-muted-foreground`.
  - Footer row: 40px action row (`h-10`, 44px touch), 14px radius (`rounded-xl`), hairline separator (`border-t border-border mt-1 pt-1`), neutral muted hover (`hover:bg-muted`).
  - Scroll affordance: thin scrollbar with 4px rounded thumb.
- The trigger always names the current value; an optional list shows its clear label instead. Groups are labels, not separators.
- At `≤sm`, every list choice opens the shared `FieldActionSheet` below. No dropdown popup opens on a small screen.

**Selection sheet** (`ui/action-sheet.tsx`)

- One shared sheet serves `Select`, `Combobox` and `DateField` at `≤sm`.
- The sheet touches the screen sides and bottom, spans full width, and has 26px top corners with square bottom corners.
- The header has a 44px circular back button followed by `Choose <field>`.
- The body holds the field's list or picker, scrolls within `100dvh`, and includes the bottom safe area.
- Choosing a value fills the field and closes the sheet. Back closes it without changing the value.
- Sheet entry and exit use the `EASE_DRAWER` path and reverse it; reduced motion collapses the animation.
- Desktop keeps the existing dropdown and date popover surfaces.

**Date field** (`ui/date-field.tsx`)

- `DateField` has one `InputGroup` with a calendar button; its label targets the text input.
- Display uses `fmtDay` (`DD Mon YYYY`). Desktop typing accepts day-first `D/M/YYYY`, `D Mon YYYY`, and `YYYY-M-D`.
- Invalid typed dates show an inline error and block the form save until corrected.
- The official `Calendar` (`ui/calendar.tsx`) opens from the field on `≤sm` and from the calendar button on desktop; never use the OS picker.
- The phone date field is read-only and opens the calendar sheet; desktop keeps manual typing.
- Calendar quick picks are Today, Tomorrow and Yesterday. The active choice uses primary ink, medium weight and `aria-pressed`.
- Desktop popover surface: solid `bg-popover`, `rounded-2xl`, `p-1.5` (6px inset), `sideOffset: 6` clearance and 4px collision padding.
- The desktop popover's inner scroller owns `calc(100dvh - 2rem)` and keeps 4px of focus-ring room at every width.
- On `≤sm`, the calendar uses the shared `FieldActionSheet`; its body owns scrolling and focus-ring room.
- Quick picks and calendar are 20px apart.
- Desktop quick picks and calendar use an 18px horizontal inset.
- In the phone sheet, quick picks add 12px inset above 360px; at 360px and below both keep 4px sheet-side clearance.
- Calendar content uses `p-3` above 360px and on desktop; the phone sheet uses `p-0` at 360px and below.
- Calendar day cells are pills (`--cell-radius: var(--radius-4xl)`); desktop uses 32px (`--spacing(8)`), and coarse-pointer/mobile uses 44px (`--cell-size: 2.75rem`).
- Calendar hides outside-month days, starts weeks on Sunday and uses the `en-IN` locale.
- Values are local-time `YYYY-MM-DD` strings (`toIsoDate`/`todayIso`/`addDaysIso`); `toISOString` is banned (UTC shift).

**Search** (`ui/search-field.tsx`) — the one search field: `InputGroup` + lucide search icon + `Kbd` shortcut hint; used by the shell and Settings.

**Progress** (`ui/progress.tsx` composed in `components/progress-bar.tsx`) — `ProgressTrack` `h-3 rounded-4xl bg-muted`, `ProgressIndicator bg-primary`; label readout stays `text-xs tabular-nums`.

**Theme** (`ui/theme-select.tsx`) — one `ThemeSelect` with `System`, `Light`, `Dark`; desktop uses the shared dropdown and `≤sm` uses the shared selection sheet. `html.dark` drives the state. `variant="icon"` renders the same 44px circle on the `SelectTrigger` bones (its `--border` skin sits beside the `IconButton` skin, identical in light, one hairline darker in dark).

### 3.1 Loading, empty, error

- Loading = skeletons shaped like the content (`components/motion.tsx` `Skeleton`, `animate-pulse bg-muted`), route-level entries in `page-skeletons.tsx`. Spinners are banned for page/route loading; the only spinner lives inside a pending button.
- Empty = `Empty` pattern.
- Errors = one honest line from `friendlyError` (`packages/app-core/src/errors.ts`), inline via `FieldError` or as a toast.

### 3.2 Notification toast

- The app owns one adapter (`components/toast.tsx`) over sonner — themed through `@/ui/hooks/use-theme`, positioned top-center `≤sm` / top-right above; token-driven via sonner CSS vars (`--normal-bg: var(--popover)`, `--normal-text`, `--normal-border: var(--border)`, `--border-radius: var(--radius-2xl)`).
- Dwell 4000ms success, 8000ms error; max 3 visible; no backdrop. No `richColors` — the toasts stay neutral token surfaces and status tone is carried by the lucide glyphs.
- Inline toast actions (the update Reload button) render as token pills: `actionButton` `rounded-4xl bg-foreground text-background`, `cancelButton` `rounded-4xl border border-border`.
- `globals.css` overrides sonner timing so toasts match the motion grammar.

## 4. Layout

- Content max width: 1200px data pages, 640px forms and auth.

**Settings**

- One responsive surface: full-screen page at ≤sm, floating window from sm — never a routed page column.
- ≤sm: `Settings` title + `Done`; one description line; Appearance, Updates and Security stack as cards in one scroll.
- ≤sm: the page fills the layout viewport (`left-0 right-0`, never `w-screen`), so the stable scrollbar gutter is never overrun, and pads each side by `max(16px, safe-area inset)`.
- ≤sm: the page pads the top and bottom safe areas.
- ≤sm cards: `Card size="sm"`, 16px padding; header is a 36px muted icon tile + `text-base font-medium` title; rows keep hairline separators.
- From sm: the window header carries `Settings`, one description line and the 44px close circle; the searchable rail and one selected pane sit below it.
- Rail: `w-60` (240px), `p-3` with a 12px right inset; the rail scroller keeps 4px of ring room on its left, top and bottom edges; search sits 12px above the first row.
- Rail rows: 44px minimum, `text-sm`, 10px icon gap, 4px stack gap, `rounded-2xl`, 12px horizontal padding.
- Rail states: selected `bg-accent` + `text-accent-foreground` + medium; idle `text-muted-foreground`; hover `bg-muted` + `text-foreground`; selected stays accent on hover.
- The rail scroller reaches the divider; the rail uses the thin scrollbar with a 4px rounded thumb.

- One home per feature: every surface lives at exactly one route.
- Page structure is always `PageHeader` (title + optional description + one optional right-aligned action) → content.
- Mobile: single column, cards. From `sm`: grids (`minmax(0,1fr)`). From `xl`: data grids up to 4 columns.
- Breakpoints: `sm` 640px, `md` 768px, `lg` 1024px, `xl` 1280px.
- Mobile nav: one nav drawer pinned at the left edge behind the screen; opening slides the screen right 84vw to reveal it. Desktop: left sidebar. Drawer and sidebar share items, order and icons.
- Desktop rail items render the shared 44px circle (`IconButton`, render=NavLink); the active item keeps its skin — ink glyph + dot.
- Hero/home tiles and register chrome keep token geometry: `bg-card`, `ring-1`, scale radii.
- Not found (404) and scan approve are chrome-less: `p-4 sm:p-6` gutter and the `BrandLockup` header.

### 4.1 Window chrome — Electron desktop

Frameless window, app-drawn chrome: no title bar — the app surface runs to every window edge.

- Drag regions: `ChromeDragStrip` is the one invisible fixed strip (`h-14`, `z-20`, `App.tsx`); `dragStyle` / `noDragStyle` in `title-bar.tsx` are the only definitions. Inside `[data-shell="desktop"]` every control is `no-drag`.
- Controls (Windows/Linux): a floating cluster pinned flush top-right (`z-[60]`) — three button slots at `--wc-btn-w` (46px fine, 48px coarse) × 32px; glyph ink `--wc-icon`, hover `--wc-hover`, pressed `--wc-active`; close hover `--wc-close-hover` / pressed `--wc-close-active` (red, white glyph). These are sanctioned hardware-look token exceptions, not the design palette.
- `--wc-w` (3 × `--wc-btn-w`) set on `documentElement` before first paint on desktop; content reserves it (`pr-[calc(...)]`).
- macOS: no drawn controls; `--tl-inset` clears the native traffic lights.
- Scroll model: `[data-shell="desktop"]` pins the document; shell routes scroll in `.shell-scroll`.
- Web renders none of this (`--wc-w` and `--tl-inset` stay 0px).
- Layering: header `z-30`, sidebar `z-40`, dialogs `z-50`, window controls `z-[60]`. An overlay never dims the OS window controls.

### 4.2 Phone-scale contract

- `apps/android` is a Capacitor 8 WebView over the same bundle — no second UI, no Android token set.
- Every phone surface keeps the same geometry at `≤sm`: one column, 44px targets, 16px gutter, bottom-safe-area padding.
- Surfaces stay solid `--card` with a 1px ring.
- Dialog scrims keep the dim and drop the blur (the `data-host="android"` rule in `globals.css`).
- Platform behaviour lives in `spec.md` Section 5 — this document keeps only the visual contract.

### 4.3 Public download page

- Header: `BrandLockup` left, `ThemeSelect` icon right; the hero carries the `All Downloads` title, one description line, the `aria-live` version line and the `Open web app` outline button to `/auth`
- Sections stack vertically in one `max-w-xl` column at every breakpoint; each header is the OS glyph + `text-base font-medium` name; the detected device's section leads the stack
- Rows: `size="sm"` cards (`min-h-12 p-3`) with name + file-type `Badge` left, `text-xs tabular-nums` version, `sm` action button
- Linux ships AppImage only: one sub-card per CPU target, title + version header over an AppImage button (full-width at `≤sm`, hugging content from `sm`)
- The detected device's action is the `default` button with a muted `Recommended` line; every other action is `outline`
- Loading: `aria-busy` column, skeleton version lines and action buttons; an absent build keeps its row with a disabled `Unavailable` button

## 5. Motion grammar

Presets live in `src/main/ui/lib/motion.ts` — import them, never re-derive.

- `EASE_OUT` — all enter/exit tweens; `EASE_DRAWER` — sheets and drawers.
- CSS sheets use `--ease-drawer` from `globals.css`, matched to `EASE_DRAWER`.
- `SPRING` (bounce 0, .38s) default for anything touchable; `MORPH` alias; `MORPH_EXIT` .3s.
- `staggerContainer`/`staggerItem` — 40ms sibling stagger.
- Durations: 200ms base / ≤400ms UI / 260ms theme flip.

**Rules**

- MORPH covers every state-driven size or shape change; CSS expansion uses `MorphPanel` + `grid-template-rows` with `--ease-morph`.
- Never animate layout with `top`, `left` or margins.
- Enter and exit are the same path reversed.
- Stagger siblings 40ms (max ~5). Page entrance = fade + 4-6px rise, ≤240ms. No parallax, no looping animations, no hover scale >1.
- Press feedback: button's own `:active` translate + fill. Nothing scales on press.
- `prefers-reduced-motion` honored centrally in `globals.css` and `useReducedMotion()`.
- Third-party surfaces (sonner) get overridden in `globals.css` to match.

### 5.1 Overlays

- Dialog/AlertDialog/Popover/Select use the official `animate-in`/`animate-out` classes (registry), scrim `bg-black/80` + blur-xs.
- `FieldActionSheet` enters in 380ms and exits in 280ms on the reversed `EASE_DRAWER` path.
- Phone nav reveal: the screen slides 84vw right over the pinned drawer in 440ms, and back in 340ms, on the `EASE_DRAWER` path; no scrim, no shadow, reduced motion is instant.
- Desktop Settings keeps the MORPH spring and scrim; the phone page keeps the spring without a scrim.
- Reduced motion collapses every surface to a bare opacity fade.

### 5.2 Theme change

- `ThemeSelect` drives `use-theme.ts`; the screen flip runs one View Transition, 260ms `ease-out`, single-flight queue; `html.vt` freezes inner transitions. Reduced motion or no support = instant swap.

## 6. Accessibility floor (non-negotiable)

- 44×44px minimum under `pointer: coarse` (`touch-44`); dense sizes stay on fine pointers; calendar day cells 44px via `--cell-size`.
- Visible focus everywhere: 3px `ring-ring/50` + `border-ring` on controls; 2px `--ring` outline on plain links. No ancestor may clip the ring (Section 2.5).
- `aria-invalid` + inline error text; a real label on every input (no placeholder-only labels).
- Contrast ≥ 4.5:1 body / 3:1 large; safe-area insets honored; `tabular-nums` for updating numbers.
- Reduced motion, reduced transparency and high contrast are honored centrally in `globals.css`.

## 7. Codebase map (where things live)

System and server layout (`src/server`, `electron/`, `packages/*`): `spec.md` Section 3.

- Tokens (color, radius, easing): `src/main/ui/globals.css`
- Motion presets: `src/main/ui/lib/motion.ts`; Stagger/Skeleton/PageTransition: `components/motion.tsx`
- Shared phone selection sheet: `components/ui/action-sheet.tsx`
- Route skeletons: `components/page-skeletons.tsx`
- Registry primitives (shadcn Base UI maia, stock): `src/main/ui/components/ui/*` — button, button-group, input, textarea, badge, card, dialog, alert-dialog, empty, field, input-group, input-otp, avatar, separator, label, kbd, calendar, progress, spinner.
- Desktop option-popup primitives (unified 'Comfort solid' contract): `components/ui/select.tsx`, `components/ui/combobox.tsx`, `components/ui/popover.tsx`.
- App-composed, maia-registered shapes: `components/ui/date-field.tsx` (Calendar+Popover), `components/ui/picker.tsx` (Combobox+Dialog), `components/ui/search-field.tsx` (InputGroup+Kbd), `components/ui/disclosure.tsx`, `components/ui/theme-select.tsx`.
- Pending-button composite: `components/loading-button.tsx`; icon-only circle: `components/icon-button.tsx` (`IconButton`, `DialogIconButton`)
- Nav tile + lead tile: `components/nav-tile.tsx` (`NavTile`), `components/lead-tile.tsx` (`LeadTile`)
- App frame: `components/app-shell.tsx`; settings window: `components/settings-window.tsx` + `lib/modal-route.tsx`
- Page scaffold: `components/page-header.tsx`; register chrome: `components/register-card.tsx`
- Screens: `pages/auth.tsx`, `pages/devices.tsx`, `pages/download.tsx`, `pages/not-found.tsx`, `pages/raw-material.tsx`, `pages/recycle-bin.tsx`, `pages/scan-approve.tsx`
- History view: `components/history-dialog.tsx`; confirm gate: `components/confirm-dialog.tsx` (AlertDialog)
- Toast adapter: `components/toast.tsx` (configured in `main.tsx`)
- Brand: `components/brand.tsx`, `components/brand-icons.tsx`; nav config: `components/nav-config.tsx`
- Reference data store: `src/main/store/masters.ts`; typed API: `src/main/lib/business-api.ts`; error copy: `packages/app-core/src/errors.ts`

## 8. Agent checklist (before any UI change ships)

- [ ] Radius comes from Section 2.2 — controlled surfaces on the scale, no arbitrary values.
- [ ] Spacing and control heights come from Sections 2.3 and 2.6 — no magic numbers.
- [ ] Type uses the Section 2.4 scale — no `text-[13px]`.
- [ ] Color comes from tokens — no hex, no `rgb()`, no `oklch()`, no Tailwind palette classes.
- [ ] Stock registry files stay stock; desktop option popups follow "Comfort solid" and `≤sm` uses `FieldActionSheet`.
- [ ] Replaced components go through `bunx shadcn add <name> --overwrite`; nothing hand-written.
- [ ] One primary action per screen region; destructive gated by `AlertDialog`.
- [ ] Loading = skeletons shaped like the content; empty = `Empty`; a spinner only inside a pending button.
- [ ] Motion uses presets, honors reduced-motion, exits mirror entries.
- [ ] Dark mode checked (tokens only).
- [ ] Every ancestor that clips or scrolls a control leaves 4px for the focus ring (`ring-room` / `ring-clip`) — Section 2.5.
- [ ] 44px targets, focus rings and labels verified at the `≤sm` breakpoint.
- [ ] This document updated in the same change.
