# design.md - apps/app design system (single source of truth)

**Scope**

- One design language: shadcn/ui Base UI Nova. One radius ladder, one neutral palette, one motion grammar.
- Every screen must look like the same product built by one hand.
- A value not in this document is not invented - extend this document first (owner approves), then use it.
- Applies to `apps/app` only - `apps/web` has its own identity.
- Tokens live in `src/main/ui/globals.css`; code never hardcodes what a token already provides.
- The Android app renders this same bundle at the `≤sm` breakpoint - no separate Android token set or primitives.

Contents: 1 Principles · 2 Foundations (2.1 tokens, 2.2 radius, 2.3 spacing, 2.4 type, 2.5 color and surfaces, 2.6 controls) · 3 Components · 4 Layout (4.1 window chrome, 4.2 phone navigation, 4.3 Android shell) · 5 Motion · 6 Accessibility · 7 Codebase map · 8 Checklist.

## 1. Principles

- **Calm.** Nothing moves without a reason. Whitespace is the design.
- **Nova.** Neutral surfaces, flat fills, hairline rings, one radius ladder. No gradients, no glass, no shadows on chrome.
- **Consistent.** Same control = same shape, size, spacing, behavior, everywhere.
- **Physical.** Feedback on press, springs over keyframes, interruptible motion, exits mirror entries.
- **Legible.** Hierarchy from weight + size + color, never from decoration.
- **Respectful.** Reduced motion, reduced transparency, high contrast, safe areas, 44px targets - always on.
- **Say it once.** One concept, one label per screen. No filler copy.
- **No jumps.** When swapped content changes size, animate the size as well as the opacity.

## 2. Foundations

### 2.1 Tokens

- Color, radius and easing live in `@theme inline` in `globals.css`. Components use Tailwind utilities bound to those tokens.
- Core tokens: `--background`, `--foreground`, `--card`, `--card-foreground`, `--popover`, `--popover-foreground`, `--primary`, `--primary-foreground`, `--secondary`, `--secondary-foreground`, `--muted`, `--muted-foreground`, `--accent`, `--accent-foreground`, `--destructive`, `--border`, `--input`, `--ring`, `--sidebar-*`, `--chart-1..5`.
- App-only tokens: `--success`, `--warning` (state only), `--qr-canvas` and `--qr-ink` (fixed QR contrast on a white canvas).
- Radius base: `--radius: 0.875rem`.
- Never write a raw color in a component: no hex, no `rgb()`, no `oklch()`, no Tailwind palette class (`zinc`, `slate`, `white`, `black`).
- The Windows caption states are the one chrome exception: `--wc-*` exist because they reproduce Windows 11 window controls exactly.

### 2.2 Radius

| Utility        | Value | Used for                                      |
| -------------- | ----- | --------------------------------------------- |
| `rounded-md`   | 6px   | inner chips, lot chips, small tiles, nav rows |
| `rounded-lg`   | 8px   | buttons, inputs, icon tiles, menu rows        |
| `rounded-xl`   | 12px  | cards, dialogs, popovers, panels, sheets      |
| `rounded-full` | 999px | avatars, pills, segmented frames, progress    |

- Never an arbitrary radius (`rounded-[14px]`), never `rounded-2xl` / `rounded-3xl` / `rounded-4xl` (except inside a Nova primitive).
- Radius depends on the role, never on the page.

### 2.3 Spacing - 4px grid

- Inline gaps (icon to text): `gap-1.5` / `gap-2`.
- Control padding: `px-2.5` standard, per-variant overrides live in the primitive.
- Card padding: 16px (`p-4`); `size="sm"` cards drop to 12px.
- Between related fields: `gap-3` / `gap-4`.
- Section spacing: `gap-6`.
- Page gutter: 16px mobile, 20px from `sm`, 24px from `xl`.
- Grid gaps: 12px mobile, 16px desktop.
- Rows: table rows 40px from `sm`; phone rows use `py-3`.
- Related items 4-12px apart, groups 16-24px, sections 24-32px. Never two spacings for one relationship on one screen.

### 2.4 Type - Inter Variable, optical sizing on

| Role                           | Classes                                                   |
| ------------------------------ | --------------------------------------------------------- |
| Page title                     | `text-2xl font-semibold tracking-tight`                   |
| Page description               | `text-sm text-muted-foreground`                           |
| Section head                   | `text-base font-medium`                                   |
| Card title                     | `text-base font-medium` (`text-sm` in a `size="sm"` card) |
| Body                           | `text-sm` / `text-base`                                   |
| Meta, helper, row subtitle     | `text-sm text-muted-foreground`                           |
| Micro label, table cell, count | `text-xs text-muted-foreground`                           |
| Data and numbers               | inherit + `tabular-nums`                                  |

- The scale is `text-xs` 12px, `text-sm` 14px, `text-base` 16px, `text-lg` 18px, `text-xl` 20px, `text-2xl` 24px. Never `text-[13px]`, `text-[15px]`, `text-[10.5px]`.
- The root font size is 16px. Nova's spacing ladder and control heights assume `1rem = 16px`; never make the root fluid.
- Body tracking is `-0.011em`, set once on `body`. Use `tracking-tight` for headings, nothing else.
- No italic, no underlined text except links, no text-transform on body copy.
- Pages have no eyebrow - the title leads.
- Dates and numbers render through `packages/shared/src/format.ts`: `fmtRelative`, `fmtDay` (`DD Mon YYYY`), `fmtKg`. One formatter per job, everywhere.
- Pairing codes keep wide tracking (`tracking-[0.18em]`) with `tabular-nums` - the one legibility exception.

### 2.5 Color & surfaces

- Surfaces are flat. Hierarchy comes from `background` → `card` → `popover`, never from shadows.
- Light: `background` white, `foreground` near-black, `border` light neutral, `ring` mid neutral.
- Dark: `background` `oklch(0.145)`, `card` `oklch(0.205)`, `muted` `oklch(0.269)`, `border` white at 10%, `input` white at 15%.
- `primary` is near-black in light and near-white in dark. It marks the one primary action, the active selection and the focus ring.
- Cards, dialogs, popovers and floating chrome share one material: `bg-card` (popover for dialogs) plus `ring-1 ring-foreground/10`. No `shadow-*`.
- Status uses `--success`, `--warning`, `--destructive` at 10-20% alpha fill with full-strength ink. State only, never decoration.
- Border hairlines are 1px `--border`. Hover shifts the background, not the border.
- Dialog scrim: `bg-black/10` plus `backdrop-blur-xs`; Android drops the blur and keeps the dim.
- The QR canvas stays `#ffffff` in both themes so the code keeps scan contrast.

### 2.6 Controls

| Size      | Height       | Use                             |
| --------- | ------------ | ------------------------------- |
| `xs`      | 24px (`h-6`) | dense inline actions            |
| `sm`      | 28px (`h-7`) | compact rows, segment items     |
| `default` | 32px (`h-8`) | every standard button and input |
| `lg`      | 36px (`h-9`) | page-level primary action       |

- Icon buttons: 32px `icon`, 24px `icon-xs`, 28px `icon-sm`, 36px `icon-lg`.
- `touch-44` on every interactive control: 44px minimum under `pointer: coarse`.
- Inputs and buttons in the same row share one height. Never mix 28px and 36px in one row.
- Adjacent icon actions sit in one `ButtonGroup` (`gap-0.5`, vertical variant for stacks). Never for navigation rows.

## 3. Components

**Button**

- Variants: `default` (primary fill), `secondary`, `outline`, `ghost`, `destructive` (soft destructive fill), `link`.
- `loading` = disabled + `aria-busy`, opacity dim. The label never changes and nothing is injected - no spinner.
- Press: 1px `:active` translation plus a fill. Focus: accent border + 3px `ring-ring/50`.
- Max one `default` per cluster. Destructive is always confirm-gated.

**Input**

- `h-8`, `rounded-lg`, transparent at rest, `bg-input/30` in dark, `text-base md:text-sm`.
- Focus = accent border + 3px `ring-ring/50`. No offset halo.
- Label above (`FieldLabel`), helper and error below (`FieldDescription`, `FieldError`), `aria-invalid` on error.
- Optional fields append a muted `(optional)` to the label. Placeholders carry examples only.
- `inputVariants` is the shared class for any input-shaped surface (search fields, picker triggers).

**Field**

- `Field`, `FieldLabel`, `FieldDescription`, `FieldError`, `FieldGroup`, `FieldSet` from `ui/components/ui/field.tsx`.
- Never hand-roll a label + input + error stack.

**Card**

- `rounded-xl bg-card ring-1 ring-foreground/10`, `p-4`, `text-sm`. `size="sm"` drops padding to 12px.
- Use `CardHeader`, `CardTitle`, `CardDescription`, `CardAction`, `CardContent`, `CardFooter` instead of bare divs.
- `CardFooter` carries the muted separator band; never fake it with a border div.

**Dialog**

- `rounded-xl bg-popover p-4 ring-1 ring-foreground/10`, max width `sm` unless the content needs more.
- Scrim: `DIALOG_SCRIM_CLASS` (`bg-black/10` + `backdrop-blur-xs`).
- At `≤sm` a dialog becomes a bottom sheet: top corners `rounded-xl`, safe-area bottom padding. One component, breakpoint-decided, no platform branch.
- `DialogFooter` is the last child, outside the scrolling form: `-mx-4 -mb-4`, `border-t`, `bg-muted/50`, `p-4`, safe-area bottom padding on mobile, square bottom corners on the sheet.
- Enter and exit mirror each other (Section 5.1).

**Badge**

- `h-5 rounded-4xl px-2 text-xs font-medium`. Variants: `default`, `secondary`, `outline`, `destructive`, `ghost`, `link`.
- Soft tint + ink in tables; solid fills stay outside tables.

**Empty**

- `Empty`, `EmptyHeader`, `EmptyMedia`, `EmptyTitle`, `EmptyDescription`, `EmptyContent` from `ui/components/ui/empty.tsx`.
- Icon media uses `variant="icon"` (32px tinted tile). No illustrations.
- One action, one home: an action renders exactly once in a view - the header owns it; only a view with no header action (404, error boundary) puts its action in the empty state.

**Table**

- Header row `text-xs font-medium text-muted-foreground`, hairline bottom border.
- Rows 40px from `sm`, hairline separators `border-border`, hover `bg-muted`, numbers `tabular-nums` and right-aligned.
- Actions are `Button size="icon-sm" variant="outline"` (History, Edit).
- Below `sm` each row stacks: name and net weight on line one, `date · lot · owner` muted underneath, 44px icon buttons at the right.

**Register card (entry screens)**

- One card holds the whole register: a 48px minimum bar, the table or phone rows, and the footer.
- Bar: `min-h-12`, title `text-sm font-semibold` + `CountPill` (`h-5 min-w-5 rounded-full bg-accent text-xs font-semibold tabular-nums`), note `text-xs text-muted-foreground` right; hairline bottom border.
- Footer: count left with the register's noun (`text-sm font-semibold tabular-nums text-muted-foreground`), `Total net` label `text-xs` + `X kg` value `text-sm font-semibold tabular-nums` right; hairline top border.
- Recycle bin is count-only - deleted records carry no kg total.

**Pickers**

- One searchable list per reference picker (company, party, color, denier, tare) with a `+ Add` row at the end - except the Owner picker.
- Trigger and search use `inputVariants`; rows use `RowButton` (`min-h-8 rounded-md px-2.5 text-sm`); searches use `SearchField`.
- Party rows carry role `Badge`s. The picked row carries a `primary` check.
- `+ Add` opens the thin create dialog (name only); saving selects the record and closes it, and the open form keeps every other field as typed.

**Date field**

- Every date field offers `Today`, `Tomorrow`, `Yesterday` quick picks plus a built-in month calendar - never the OS picker.
- The selected day carries the `primary` fill; today keeps a hairline ring.
- Month header steps with `Button size="icon" variant="ghost"`; grid is Sunday-first.

**Segmented control**

- `inline-flex rounded-full bg-muted p-0.5 gap-0.5`; each segment `rounded-full`, selected segment `bg-card`.
- Selection moves on `SPRING` with a shared `layoutId`.
- Used for nav density, theme, weight unit (kg ⇄ grams) and auth method.
- One kg/gram switch per form - every weight field flips together.

**RowButton**

- The one list row: `flex min-h-8 w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-sm`.
- Hover tints `bg-muted`; selected adds `font-medium` and a `primary` check.

**Theme switch**

- Sun and moon stay mounted in one grid cell and cross-rotate through the change (Section 5.2). `html.dark` drives it, so the motion is pure CSS.

**Notification toast**

- Card stack, `rounded-xl`, `bg-card`, `ring-1 ring-foreground/10`, no shadow.
- Top-centre at `≤sm`, top-right above; 16px inset.
- 380ms in / 300ms out on `EASE_OUT`; dwell 4000ms success, 8000ms error; max 3 visible.
- A tinted status glyph, a `text-sm font-medium` title and a `text-xs text-muted-foreground` description that always renders.

**Skeletons**

- Same shape and size as the loaded content, `animate-pulse` `bg-muted`. Spinners are banned.
- Route-level skeletons live in `page-skeletons.tsx` (`routeSkeleton(pathname)`); `App.tsx` renders them inside the existing page gutter.
- Standalone routes (`/auth`, `/downloads`, `/login/scan/:id`) wrap their own `Suspense`.
- Every skeleton is `aria-hidden`; a new screen ships with its own skeleton entry in the same change.

**Settings window**

- One overlay surface on every shell, never a routed page: a floating window from `sm`, an island sheet below it.
- Opens over the current screen (modal route); closing returns there.
- Rail: search field (`h-8 rounded-lg`) + section rows (`flex min-h-8 items-center gap-2 rounded-md px-2 text-sm`, active `bg-accent text-accent-foreground`).
- Pane rows: `text-sm font-medium` label + `text-xs text-muted-foreground` line left, control right, 40px minimum, hairline separators.
- Dismissed by Done, the scrim, or Escape.

**Update gate**

- The one undismissable dialog: no close button, no outside or Escape dismiss, icon + title + one line + one action.
- Copy and action come from `updateAction()` in `platform.ts`, never a host check in the component.
- While downloading it shows a centered `text-xs tabular-nums` readout and the button dims via `loading`; the label never changes.
- At `≤sm` it renders as an undismissable bottom sheet. Forced update only.

**Download page**

- The single public page for a signed-out browser; neutral background, the shared lockup, 640px content width.
- One recommended `Card` per detected platform, `border-primary` marking it - never a solid accent fill.
- Remaining builds are compact rows in one `Card`; actions are plain anchors to `/releases/*`.
- Downloads render only in a plain browser; Electron and Android redirect to `/auth`.

**QR surfaces**

- Login QR: `size-48` frame, `rounded-lg`, 1px border, white `--qr-canvas` interior, `--qr-ink` modules.
- Scan approve: a detail block (`rounded-lg border border-border bg-muted/40 p-3`, label `text-sm text-muted-foreground` left, value `text-sm font-medium` right) plus a 4-character monospace suffix field the approver types from the waiting device. No session, no approval.

**Security panel**

- Lives in Settings → Security, behind the `Change` row disclosure.
- Two proof modes on one full-width link button, never tabs: current password + new password, or a six-slot OTP to the account identifier.
- New password: minimum 10, `new-password` autocomplete, submit disabled until valid. Errors inline.

### 3.1 Loading, empty, error

- Loading = skeletons shaped like the content (Section 3 "Skeletons"). Never a spinner.
- Empty = `Empty` pattern, copy-only when the header owns the action.
- Errors = one honest line from `friendlyError` (`packages/app-core/src/errors.ts`), inline via `FieldError` or as a toast.

## 4. Layout

- Content max width: 1200px for data pages, 640px for forms and auth. The settings window is its own floating surface (1024px), not a routed page column.
- One home per feature: every surface lives at exactly one route.
- Page structure is always `PageHeader` (title + optional description + one optional right-aligned action) → content. No eyebrow; title and description never repeat a concept.
- Mobile: single column, cards. From `sm`: grids (`minmax(0,1fr)`). From `xl`: data grids up to 4 columns; card grids stretch to equal heights.
- Mobile nav: floating shortcuts (Section 4.2) plus one full-screen nav drawer. Desktop: left sidebar. Drawer and sidebar share the same items, order and icons.
- Nav rows: `flex min-h-8 items-center gap-2 rounded-md px-2 text-sm`, `max-sm:min-h-11`; active `bg-accent text-accent-foreground font-medium`.
- Nav grid density: 2-column tile field, each tile `rounded-lg border border-border bg-card` with icon over a centered `text-sm` label, active `border-primary bg-accent text-accent-foreground`.
- Sidebar search: one `h-8 rounded-lg border border-border bg-background` field between brand and nav; narrows the list in place; `Ctrl/Cmd+K` focuses, Escape clears.
- A collapsed sidebar expands on hover as an overlay - the page underneath never moves.
- Not found (404) and scan approve are chrome-less: `p-4 sm:p-6` gutter and the `BrandLockup` header.

### 4.1 Window chrome - Electron desktop

Frameless window, app-drawn chrome: no title bar - the app surface runs to every window edge.

- Sidebar is full window height (its brand row is the top-left corner); the header is the content column's top row.
- Desktop only - below `md` there is no header bar, just a `panel-left` icon button fixed top-left over content with 16px padding plus the status-bar inset, so content needs `pt-16` clearance.
- On phones with a status-bar inset the header grows by `var(--safe-area-inset-top)` so its content box stays 48px.
- Drag regions: `ChromeDragStrip` is the one invisible fixed strip (`h-14`, `z-20`) across the top, rendered first in `App`; `dragStyle` / `noDragStyle` in `title-bar.tsx` are the only definitions. Inside `[data-shell="desktop"]` every control is `no-drag`.
- Controls (Windows/Linux): a floating cluster pinned flush into the top-right corner (`fixed top-0 right-0 z-[60]`) - three buttons at `--wc-btn-w` (46px fine, 48px coarse) × 32px.
- Glyphs are inline Fluent SVGs at 16px, 1px hairline strokes. Ink `--wc-icon`, hover `--wc-hover`, pressed `--wc-active`; close hover `--wc-close-hover`, pressed `--wc-close-active`, white glyph, full bleed into the corner.
- `--wc-w` (3 × `--wc-btn-w`) is set on `documentElement` before first paint on non-macOS desktop; content reserves it with `pr-[calc(1rem+var(--wc-w))]` / `sm:pr-[calc(1.5rem+var(--wc-w))]`.
- macOS: no drawn controls; `--tl-inset` pushes the brand row clear of the native traffic lights (`titleBarStyle: hiddenInset`).
- Desktop scroll model: `<html data-shell="desktop">` pins the document; shell routes scroll in `.shell-scroll` below the header row; chrome-less routes scroll in `.app-scroll`.
- Web renders none of this (`--wc-w` and `--tl-inset` stay 0px).
- Layering: header `z-30`, sidebar `z-40`, dialogs and sheets `z-50`, window controls `z-[60]`. An overlay never dims the OS window controls.

### 4.2 Floating phone navigation

- Below `md`, a centered pill tray holds the primary shortcuts plus More; More opens the full navigation drawer.
- Tray: `bg-card`, `ring-1 ring-foreground/10`, `rounded-full`, `p-1`, `gap-1`, 12px bottom clearance plus safe area. Flat - no blur, no shadow.
- Items are 44px circular `Button size="icon"` controls with a 20px icon and an accessible name; the active item carries a `bg-primary` pill on a shared `layoutId`.
- Selected icons run the 260ms `tab-pop` pulse on selection, never on mount. Reduced motion drops the pulse and the pill movement.
- Content keeps its `pb-28` reservation below `md`. The bar hides while the drawer is open and while a field has focus.

### 4.3 Android shell

- `apps/android` is a Capacitor 8 WebView over the same bundle - no second UI, no Android token set.
- The phone renders this layout at the `≤sm` breakpoint.
- Every surface is a flat solid `--card` with a 1px ring. Dialog scrims keep the dim and drop the blur (the WebView pays a full backdrop readback per frame).
- Platform behaviour lives in `spec.md` Section 5 - this document keeps only the visual contract.

## 5. Motion grammar

Presets live in `src/main/ui/lib/motion.ts` - import them, never re-derive.

- `EASE_OUT` - `cubic-bezier(0.16,1,0.3,1)` - all enter/exit tweens.
- `EASE_IN_OUT` - `cubic-bezier(0.65,0,0.35,1)` - symmetric repositions.
- `EASE_DRAWER` - `cubic-bezier(0.32,0.72,0,1)` - sheets and drawers.
- `SPRING` - spring, bounce 0, 0.38s - default for anything touchable.
- `MORPH` - alias of `SPRING`; `MORPH_EXIT` - spring, bounce 0, 0.3s.
- `DRAWER_SPRING` - spring, bounce 0.12, 0.36s - only momentum-driven sheets.
- Durations: 140 fast / 200 base / ≤400ms UI / 260ms theme flip.

**Rules**

- MORPH covers every state-driven size or shape change: 380ms zero-bounce spring for Motion `layout`/`layoutId`, 300ms for exits. CSS expansion uses `MorphPanel` + `grid-template-rows` with `--duration-morph-open`, `--duration-morph-exit` and `--ease-morph`.
- Never animate layout with `top`, `left` or margins.
- Enter and exit are the same path reversed; exits run 300ms, entries 380ms.
- Bounce only after momentum: dialogs, sheets and fades use bounce 0; flicked sheets ≤0.12.
- Stagger siblings 40ms (max ~5). Page entrance = fade + 4-6px rise, ≤240ms. No parallax, no looping animations, no hover scale >1, no emoji or confetti.
- Press feedback is the button's own `:active` 1px translation plus a fill. Nothing scales on press; reduced motion keeps the fill and drops the translation.
- `prefers-reduced-motion`: spatial movement is disabled; fades stay within 200ms (`globals.css` + `useReducedMotion()`).
- Third-party surfaces get the same treatment; `globals.css` overrides Sonner's timing so toasts match this grammar.

### 5.1 Overlay surfaces

- Timing: `MORPH` in, `MORPH_EXIT` out.
- Desktop dialog: `opacity 0→1`, `scale 0.96→1`, `y 8→0`, centred with a `-50% -50%` translate; radius stays `rounded-xl`.
- At `≤sm` the same dialog becomes a bottom sheet: `y 100%→0`, top corners `rounded-xl`, safe-area bottom padding. One component, breakpoint-decided.
- Scrim: `bg-black/10` + `backdrop-blur-xs` at 0.2s `EASE_OUT`.
- Reduced motion collapses every surface to a bare opacity fade.
- CSS-only disclosures use `MorphPanel` and `grid-template-rows` - never a raw width/height tween.

### 5.2 Theme switch & screen flip

- Control: sun and moon cross-rotate 260ms `EASE_IN_OUT` with a 200ms fade in and a 160ms fade out. Reduced motion keeps the crossfade, no rotation.
- Screen flip: `use-theme.ts` runs one View Transition; the old screen dissolves in 260ms `ease-out`. A single-flight queue serializes rapid clicks; inner transitions freeze for the snapshot (`html.vt`). Reduced motion, or no View Transition support, swaps instantly.

## 6. Accessibility floor (non-negotiable)

- 44×44px minimum touch targets under `pointer: coarse`; dense sizes stay on fine pointers.
- Visible 3px `ring-ring/50` focus ring plus the accent border.
- `aria-invalid` + inline error text; a real label on every input (no placeholder-only labels).
- Contrast ≥ 4.5:1 body / 3:1 large; safe-area insets honored; `tabular-nums` for numbers that update.
- Reduced motion, reduced transparency and high contrast are honored centrally in `globals.css`.

## 7. Codebase map (where things live)

System and server layout (`src/server`, `electron/`, `packages/*`): `spec.md` Section 3.

- Tokens (color, radius, easing): `src/main/ui/globals.css`
- Motion presets: `src/main/ui/lib/motion.ts`
- Stagger / Skeleton / PageTransition: `src/main/ui/components/motion.tsx`
- Route skeletons (Section 3): `src/main/ui/components/page-skeletons.tsx`
- Primitives (shadcn/ui Base UI Nova): `src/main/ui/components/ui/*`
- Shared controls: `ui/components/ui/segmented-control.tsx`, `search-field.tsx`, `row-button.tsx`, `date-field.tsx`, `picker.tsx`, `disclosure.tsx`
- Icon buttons and groups: `ui/components/ui/button.tsx` (`Button`, `ButtonGroup`)
- Theme toggle: `ui/components/ui/theme-switch.tsx`
- App frame (sidebar / header / nav drawer): `src/main/ui/components/app-shell.tsx`
- Settings window + modal route: `src/main/ui/components/settings-window.tsx`, `src/main/ui/lib/modal-route.tsx`
- Page scaffold: `src/main/ui/components/page-header.tsx`
- Register chrome: `src/main/ui/components/register-card.tsx`
- Raw material register + form: `pages/raw-material.tsx`, `components/raw-material-form.tsx`
- History view: `src/main/ui/components/history-dialog.tsx`
- Recycle bin: `src/main/ui/pages/recycle-bin.tsx`
- Company switcher: `src/main/ui/components/company-switcher.tsx`
- Update gate: `src/main/ui/components/update-dialog.tsx` (mounted once in `ui/App.tsx`)
- Notification toast: `src/main/ui/components/toast.tsx` (configured in `main.tsx`)
- Brand mark + lockup: `src/main/ui/components/brand.tsx`; OS glyphs: `brand-icons.tsx`
- Nav config: `src/main/ui/components/nav-config.tsx`
- Reference data store: `src/main/store/masters.ts`
- Typed business API: `src/main/lib/business-api.ts`
- Error code → human copy: `packages/app-core/src/errors.ts` (`friendlyError`)

## 8. Agent checklist (before any UI change ships)

- [ ] Radius comes from Section 2.2 - no arbitrary values.
- [ ] Spacing and control heights come from Sections 2.3 and 2.6 - no magic numbers.
- [ ] Type uses the Section 2.4 scale - no `text-[13px]` or `text-[15px]`.
- [ ] Color comes from tokens - no hex, no `rgb()`, no `oklch()`, no Tailwind palette classes.
- [ ] Surfaces are flat: `bg-card` / `bg-popover` + `ring-1 ring-foreground/10`, no `shadow-*`.
- [ ] Structure uses the shadcn primitives (Card, Field, Dialog, Empty, Badge, Button) - no hand-rolled copies.
- [ ] One primary action per screen region; destructive gated by confirm.
- [ ] One action, one home - a header action never repeats inside the empty state.
- [ ] Loading = skeletons shaped like the content; empty = `Empty`; no spinners.
- [ ] Motion uses presets, honors reduced-motion, exits mirror entries.
- [ ] Dark mode checked (tokens only).
- [ ] 44px targets, focus rings and labels verified at the mobile breakpoint.
- [ ] This document updated in the same change.

## 9. Keeping this document current

- If a change needs a value this document doesn't define, add it here first (owner approves), then use it.
- If a change made a section untrue, rewrite that section to describe what IS - current state only, no history.
- One bundle, one UI: a change to any section reaches every shell. Platform behaviour belongs in `apps/app/spec.md` Section 5.1, never as a UI fork here.
- Code and this document disagree → fix the mismatch in the same change.
