# App design

## 1. Shared design system

One design system serves the shared web, Electron and Android bundle. Width decides the presentation, never the shell: one page renders as a phone layout below 768 pixels and as a wide layout from 768 pixels up.

Three layers, one owner each. Tokens carry geometry, density, type, color, layering and motion. Shared components carry interaction and appearance. Skins change color only. A screen composes those pieces and never invents a style. A targeted change to one screen or control reuses the existing tokens, radii, heights, motion curves and speeds, so no surface drifts from its siblings.

- [globals.css](src/main/ui/globals.css): Semantic colors, geometry, density, type, focus, layering and motion tokens.
- [src/main/ui/components/ui](src/main/ui/components/ui) and [primitives.css](src/main/ui/components/ui/primitives.css): Buttons, fields, pickers, calendars, menus, dialogs, sheets and their shared geometry.
- [shell.css](src/main/ui/components/shell.css), [shell-frame.css](src/main/ui/components/shell-frame.css) and [choice-page.css](src/main/ui/components/choice-page.css): Navigation, page headers, settings, search launcher and option lists.
- [work-tabs.css](src/main/ui/components/work-tabs.css): Wide work tabs, the tab picker and the WhatsApp tab toolbar.
- [screens.css](src/main/ui/styles/screens.css): Metrics, register chrome, tables and operation forms.
- [signed-out.css](src/main/ui/styles/signed-out.css) and [device-approval.css](src/main/ui/styles/device-approval.css): Sign-in, downloads, scan approval and device approval.
- [register-board.css](src/main/ui/components/register-board.css) and [process-overview.css](src/main/ui/components/process-overview.css): Board columns, record cards and process controls.
- [history-diff.css](src/main/ui/components/history-diff.css): Before-and-after change comparison.
- [appearance-settings.css](src/main/ui/components/appearance-settings.css), [appearance.ts](src/main/ui/lib/appearance.ts) and [use-theme.ts](src/main/ui/hooks/use-theme.ts): Skins, color mode, text scale, contrast settings, preview and persistence.
- [masters.css](src/main/ui/styles/masters.css): Master lists and detail forms.
- [job-work.css](src/main/ui/styles/job-work.css) and [draft-forms.css](src/main/ui/styles/draft-forms.css): Operation forms and the draft forms.
- [analysis.css](src/main/ui/styles/analysis.css): Match & Analysis tabs, exception alerts, flow stages and its register tables.
- [android-permissions.css](src/main/ui/components/android-permissions.css): Android guided permission setup and the permission prompt.
- [camera-scanner.css](src/main/ui/styles/camera-scanner.css): The device sign-in QR scanner.
- [spec.md](spec.md): Business behavior, permissions, save rules and shell capabilities.

### Design quality bar

Every screen, control and change meets these measures, so a review is yes or no answers.

- **Text contrast**: 4.5:1 or more against its own surface, WCAG 2.2 AA.
- **Field edge, focus ring and icon**: 3:1 or more against its neighbours, WCAG 2.2 AA. The field edge is `--input` and the ring is `--ring`.
- **Dividers are not edges**: `--border` and the chrome hairline `--control-border` are quiet visual separators, so neither carries the 3:1 floor.
- **Light status ink on its soft fill**: 5.5:1 or more, and every status ink clears it. The lowest are info at 5.58:1, destructive at 5.72:1 and warning at 5.78:1.
- **Dark status ink on its soft fill**: 6.0:1 or more for all five status inks.
- **Dark muted text**: 7.75:1 or more on the card at Standard contrast, stepping above 9.1:1 at High contrast.
- **APCA readability target**: design intent alongside those measured floors, Lc -68 or darker for muted text on a dark card.
- **Dark card step over the canvas**: 1.15:1 or more.
- **Dark popover step over the canvas**: 1.35:1 or more.
- **Scanner scrim against white brackets**: 6.7:1 or more in both modes.
- **Selection cue**: Always a shape, fill or check plus color, never color alone, and always a system highlight under forced colors.
- **Press feedback**: Fill and border color only. A pressed control never changes its layout or size.

- **Selection is never color-only.** Active chips, filter pills, tabs, segmented controls and the appearance tiles use a filled primary capsule or an explicit outline, check mark or raised thumb beside the color change, and each restates its state with system highlight colors under forced colors. An active chip also counts in a darker pill, `color-mix(in srgb, var(--foreground) 16%, var(--primary))`, at least 6.45:1 in light mode and 7.93:1 in dark mode across all five skins.
- **Light mode stays flat.** An airy canvas such as `#f5f6fa` on Tokyo pairs with a quiet cool hairline such as `#e1e3ea`. A resting surface keeps that border and no shadow at all: surfaces and controls separate by their tonal fill, their hairline border and, over the page, a scrim. High and Maximum contrast step the edges up sharply instead.
- **Dark mode builds depth from surface steps.** A deep obsidian canvas such as `#0e1015` on Tokyo carries lifted slate cards such as `#1d1f26`, 1.15:1 or more over the canvas, and raised popovers such as `#292c35` at 1.35:1 or more. Each keeps a subtle border such as `#2c303c`, and the lighter fill alone makes a raised layer read as lifted. The dialog scrim is the strong 72 percent step.
- **Surfaces are always solid and opaque.** Every surface paints an opaque fill (`--sidebar`, `--background`, `--card` or `--popover`) with a crisp `--border` hairline where its edge needs one. No surface uses translucency, backdrop blur or a gradient vignette, so menus, popovers and sticky bars never let page text smear through a label. The phone header sits on opaque `--sidebar` chrome above a `--background` page sheet with a `--border` top hairline and rounded top corners (placement in Section 2.0). Both fills stay unchanged at every scroll offset.
- **Data stays selectable.** Page, card and table text can be selected and copied. A notice is the exception: its text cannot be selected, because the notice lets a tap through to the control beneath it, and only its own action buttons take the pointer. Only chrome refuses a selection: `button`, `[role="button"]`, `[role="tab"]`, `[role="menuitem"]`, `[role="option"]`, `summary`, `.ui-button` and `kbd`. A field accepts a selection only where it is readable.
- **Feedback is tactile, never structural.** Interactive controls (buttons, sidebar items, calculator keys, slider thumbs) communicate a press through state fill and border colors only: no shrink or scale press animation, and `--press-scale` and `--press-scale-subtle` stay at `1`.
- **One primary action per screen.** Plain English, a clear reading order, real records and real totals. Empty, loading and error states each name the current task. No decorative charts, dummy activity or promotional copy.

Layer order is one token ladder: base 1, sticky 10, calculator page 25, drawer 30, page 31, swipe 32, nav 33, floating action 35, search 45, overlay 50, popover 60, toast 65 and skip link 100.

```mermaid
flowchart TB
  subgraph Phone["Phone"]
    P1["Page content, scrolls"] --> P2["Floating circles and centered title"]
    P2 --> P3["Search surface"]
    P3 --> P4["Sheets and dialogs"]
    P4 --> P5["Popovers and menus"]
    P5 --> P6["Toasts"]
  end
  subgraph Wide["Wide"]
    W1["Sidebar track"] --> W2["Work tab bar and page"]
    W2 --> W3["Sticky work actions"]
    W3 --> W4["Calculator panel"]
    W4 --> W5["Dialogs"]
    W5 --> W6["Popovers"]
    W6 --> W7["Toasts"]
  end
```

## 2. Geometry and layout

### 2.0 Two presentations

One bundle, one route tree and one component set serve both form factors. Only CSS and one media-list hook decide which presentation paints, so a page crossing 768 pixels keeps its mount, its drafts and its scroll position. The shell keys deliberately exclude the form factor.

| Token         | Phone, below 768 pixels                                | Wide, 768 pixels and up                                         |
| ------------- | ------------------------------------------------------ | --------------------------------------------------------------- |
| `--gutter`    | 18px                                                   | 28px                                                            |
| `--app-bar-h` | 68px                                                   | 56px, or 52px once work tabs are present                        |
| `--touch-min` | 44px at 100 percent text, 66px at 150                  | 32px                                                            |
| `--control-h` | 44px at 100 percent text, 66px at 150                  | 36px                                                            |
| `--text-page` | 28px                                                   | 30px                                                            |
| Navigation    | Sliding drawer, floating circles, bottom sheet islands | Persistent sidebar track, work tab bar, sticky top page actions |

| Content width   | Token                    | Value  | Used by                      |
| --------------- | ------------------------ | ------ | ---------------------------- |
| Auth card       | `--content-max-auth`     | 448px  | Sign-in, scan approval       |
| Downloads       | `--content-max-download` | 960px  | Downloads page               |
| Form page       | `--content-max-form`     | 720px  | Entry forms                  |
| Compact page    | `--content-max-compact`  | 800px  | Narrow work pages            |
| Standard page   | `--content-max`          | 1120px | Registers and detail pages   |
| Wide page       | `--content-max-wide`     | 1480px | Board and multi-column pages |
| Form dialog     | `--form-dialog-w`        | 780px  | Dialog-hosted forms          |
| Search launcher | `--palette-w`            | 680px  | Wide command palette         |

**The phone drawer is full-bleed.** `inset-block: 0` on the drawer, no top or bottom gap, and the panel keeps `width: min(320px, 100vw - 56px)`. The header stays pinned at the top above a hairline `--sidebar-border` divider (`12px` bottom padding) with the opaque `--card` Close circle locked to the page trigger (`(18, 12)`) and the `threads.` wordmark (`.shell-drawer-brand`, set in `--font-brand` at `--text-brand`, `24px`) beside it, weaving in letter by letter on the drawer's own open beat and painting instantly under reduced motion. `.shell-drawer-scroll` scrolls the navigation groups (`44px` rows at `--radius-control` (`14px`), `20px` section gap) and the pinned footer together on one shared `18px` (`--gutter`) horizontal rail so every outer edge and every `30px` inner icon and section-label axis aligns cleanly top to bottom down to 360 by 740 without clipping. The drawer footer holds one horizontal row pinned to the bottom by `margin-top: auto` on `.shell-drawer-content`'s `min-height: 100%` column with no `border-top` above it: the `--control-h` circular Settings icon button (`.mobile-drawer-settings`, glyph only with `aria-label="Settings"`, opaque `--card` fill and `--sidebar-border` hairline) on the left rail, and the full-round capsule pill (`--radius-full`, concentric circular brand mark) company switcher beside it matching the circle's fill, hairline and height (`44px`) and ending on the `18px` right rail. The wide sidebar keeps its full-width Settings footer row unchanged.

- The page travels under the swipe on `--drawer-swipe-progress`, dims with a light flat scrim, and rounds its opened corner at 40px. The drawer clips rather than squashes, and its company switcher tightens below 290px and drops its mark below 16em.
- Wide desktop uses the sidebar tone (`--sidebar`) as the outer shell frame for both the sidebar and the top bar (`.shell-topbar`, with no bottom border). Below the top bar, the direct work area container (`.app-shell-col > .shell-workspace` when tabbed, or `.app-shell-col > .shell-scroll` when non-tabbed) sits as an inset rounded-corner panel (20px corners matching `--radius-surface` and a crisp hairline `--border`), with 8px outer insets on right and bottom. Its top starts at the top bar's bottom edge, or at the shared wordmark row's bottom edge when no top bar is present, so it aligns exactly with the rounded sidebar panel at all wide sizes. Its rounded top edge separates the work tabs from the page below. Phone keeps the full-height sliding column and 40px drawer corner caps. Its header wears the outer `--sidebar` chrome, and `.app-shell-col > .shell-scroll` sits directly below as a full-width `--background` sheet with `--radius-overlay` top corners, square bottom corners and a crisp `--border` top hairline. The header stays in the column flow rather than overlapping the sheet, so scrolling never paints a divider behind it.
- **The wide sidebar is a matching rounded panel.** The wordmark and open or close toggle stay on the outer `--sidebar` frame above it. One `.shell-sidebar-content` panel wraps the Company switcher, Search, navigation, Calculator, Settings and the compact rail company mark. Its top edge below the wordmark row and its bottom edge align exactly with the adjacent work area panel in both the 252px open layout and the compact icon rail. It uses a `1px` `--border` edge, 20px corners from `--radius-surface`, an opaque `--background` fill matching the work area, an 8px left inset, an 8px gap to the work area and an 8px bottom inset. No shadow, blur or gradient separates the panels. The row padding preserves the icons' horizontal position during collapse, the rounded fill keeps its radius without shadow or blur, and navigation scrolling and right-side tooltips still work. The toggle keeps its original Company, toggle, Search keyboard order while painting on the outer frame above the panel.
- The first work tab aligns flush with the left edge of the rounded work area panel, with 12px breathing space from the sidebar toggle through the sidebar's own padding, and the tab strip's right edge aligns with the work area's right edge plus the native window controls width.
- The wide sidebar is a real track that transitions its `inline-size` on the navigation duration with the surface curve between 252px open and a compact icon rail closed (60px at 100 percent text on a fine pointer and 68px on a coarse primary pointer or at enlarged text sizes: one `--sidebar-rail-btn` button plus the 12px side padding on each side). Because the sidebar toggle stays in the sidebar's own top row and no control mounts inside the tab bar, the rounded work area and its work tabs glide smoothly in one direction with no jump.
- The sidebar's top block (`.shell-sidebar-top`) keeps the wordmark row (`.shell-brand-row`, `--shell-brand-row-h` tall) with `threads.` set in `--font-brand` at `--text-brand` (`24px`) on its start edge while open; when the sidebar closes the whole wordmark hides, fading out on the morph-exit beat while its letters weave toward `t.`, and the row keeps its height. One 36px square-rounded toggle (12px corners) stays mounted at the wordmark row's right end in both states: **Close sidebar** beside `threads.` while open and **Open sidebar** centered in the closed rail on the same top row, never dropping into the row below. The company switcher row (`.shell-company-row`) fades out and collapses shut on `--duration-navigation` with `--ease-surface` when closing so Search sits cleanly beneath the top row with no empty gap. Search and navigation rows narrow cleanly to left-aligned 36px icon buttons (44px coarse) with zero horizontal icon shift (at enlarged text sizes, collapsed labels stay on one clipped line so each row stays a crisp button), the first section heading hides while subsequent groups separate with a 20px hairline, and the rail footer keeps Calculator, Settings and a compact company switcher mark (26px mark in a 36px button). Every collapsed rail control uses `useTooltip` placed to the right of the rail, and every shell icon control uses `useTooltip` with no native `title` attribute.
- **The wordmark weave.** The wordmark is the whole brand, with no separate logo mark: `threads.` (all lowercase with a period) at rest, set in `--font-brand` at weight 700. When the wide sidebar closes, its middle letters ride one grid column from `1fr` to `0fr` on `--duration-morph-exit` with `--ease-exit` while the whole mark fades out, so the word weaves shut toward `t.` as it leaves the rail; opening weaves them back on `--duration-navigation` with `--ease-surface` while the mark fades in once the rail has widened past the toggle. The phone drawer header and the signed-out lockups always paint the full `threads.`, and the closed wide rail paints no brand mark at all. Every moving part is opacity or transform beside that one small grid track, and reduced motion drops the transitions for an instant swap.
- **Wide sidebar rows.** Rows are 36px tall (44px coarse) with 12px corners (`--radius-control`) and 14px text (`--text-sm`, weight 500 resting and 600 active). Section labels are 12px muted (`--text-xs`). The search trigger is 36px with 14px text and a 12px shortcut keycap (12px corners), the company switcher is 36px with 14px weight 600 text and a 26px mark (8px corners, 12px outer corners), and the quiet sidebar toggle is 36px with 12px corners. The wide Settings dialog rail matches the sidebar at 38px rows, 12px corners and 14px text.

**Phone chrome and the curvy page sheet.** The header circles use the opaque `--navigation-control-surface` fill with a `--navigation-control-border` hairline, per the solid surface rule stated once in Section 1. Between the two corner circles (a `10px` gap on each side), the phone header keeps the active page or **Calculator** title always visible and vertically centered (`align-self: center`) in `--text-section` weight 600 (`--tracking-page` letter spacing) with no pill container, border or fill, and truncates long titles on one line. The header sits in the column flow on outer `--sidebar` chrome directly above `.shell-scroll`, so it never overlaps page content. The sheet takes the remaining height, paints `--background`, scrolls vertically inside `--radius-overlay` top corners and square bottom corners, and keeps a crisp `--border` top hairline (`CanvasText` under forced colors). Its mounted header backdrop stays transparent with no bottom divider, blur, mask or fade at every scroll offset. The settled drawer Close circle sits on the opaque `--sidebar` header with a clean opaque `--card` fill.

**One box for every floating control.** Every floating control on a phone is one `--control-h` box, and on a phone that box follows the text size setting with the 44px floor: `max(44px, calc(44px * var(--text-scale)))`, so it is 44px at 100 percent text, 57.2px at 130 and 66px at 150, and a 44px-class circle keeps its glyph at the same share of the box at every step. The same rule carries `--touch-min` and `--control-h-sm`, and the wide tokens stay 36 and 32px. That covers the navigation toggle, the page Back circle, Calculator, the drawer close, the bottom-left search circle, the register's Filter / Sort circle beside it, the drawer footer's Settings circle, the Search page's pill and its Exit circle, the drawer's company pill and the floating primary action in both its expanded capsule and its folded circle. None of them reads `--control-h-lg`, and none adds a half-step offset to line up with a taller neighbour.

- **Top line.** The page toggle and the drawer close sit at `(18, 12)` on a 390 by 844 phone with the top safe area at zero, from the one `--shell-header-padding-top` and `--shell-header-padding-inline-start` set on `:root`, and they hand the corner over on one settled frame. The drawer header places the `threads.` wordmark beside the Close circle.
- **Bottom line.** The search circle, the register's Filter / Sort circle and the primary action share `bottom: calc(var(--space-group) + var(--safe-area-inset-bottom))` and `max(var(--gutter), var(--safe-area-inset-left or -right))`, so their outer edges and their bottom edges land on the same pixels at 100 and 150 percent text. The Filter / Sort circle sits immediately right of the Search circle on the same left rail, one `--control-h` plus the shared `10px` (`--space-2-5`) gap over, and exists only on screens whose register mounts one; the floating action's `--fab-max-w` reserves room for both left circles plus their gap while that circle is present (`data-filter-action="true"` on the shell root) and for the one Search circle alone on screens like Home that have none. The drawer footer's Settings circle joins them inside the open drawer: its footer's `padding-inline-start: max(var(--gutter), var(--safe-area-inset-left))` lands it on the same `18px` left rail as the Menu and Search circles, and its `padding-block-end: calc(var(--space-group) + var(--safe-area-inset-bottom))` lands its bottom edge on the Search circle's exact bottom baseline, with the company switcher capsule parallel beside it ending on the `18px` right rail at the same `--control-h` height.
- **The drawer never carries them.** All three hosts are siblings of the page column (`.mobile-search-host` follows the page column, then `.mobile-filter-action-host`, then `.mobile-primary-action-host`, so keyboard Tab order matches top-to-bottom visual order: header circles, page, Search circle, Filter / Sort circle, primary action), because the column takes a `transform` while the drawer slides and a transformed ancestor becomes the containing block for `position: fixed`. The instant the drawer opens (`data-drawer-open="true"`), moves (`data-drawer-moving="true"`) or swipes (`data-drawer-swiping`), the controls cancel any active enter animation (`animation: none`) and fade in place from frame zero to `opacity: 0` and `scale: 0.94` on `--duration-morph-exit` and `--ease-exit` (instantly under reduced motion), restoring when it closes.
- **The bottom controls fade in place.** The bottom search circle, the Filter / Sort circle and the floating action fade smoothly from frame zero where they sit as the drawer opens, and the two left circles hide while the page shows its own action row (`.work-page-actions`).
- **Work-page action bars.** On phone the pinned bottom bar keeps the bottom edge of the window even on a page shorter than the window: the work page fills the visible area below the shell's top chrome, its body takes the line left over and holds the bar at the end of that line, so a short detail page or a short form never leaves empty canvas under the bar. Phone work-page scrollers reserve `scroll-padding-bottom` above `.work-page-actions`, plus `--keyboard-inset` and the safe area through `PhoneWorkActionsSync`, so scrolling or tabbing to the bottom field (`Remarks` or `Steps`) keeps it clear of the sticky bar even on a cold page load. On wide layouts Back, the heading and page-level non-destructive actions share one parallel sticky top row, with no bottom action bar. The wide scroller sets `scroll-padding-top` from the measured sticky heading height so focused or scrolled content stays below that row.

### Responsive breakpoints and containers

Two width bands and one pointer policy carry the layout. Everything else is a container query on the piece that actually needs to reflow.

| Query                                                        | Files                                                                                                                      | What it changes                                                                                                                                              |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Width below 768 pixels                                       | `globals.css`, `shell.css`, `screens.css`                                                                                  | Phone tokens, drawer navigation, floating circles, sheet islands, bottom bars, single-column recipes                                                         |
| Width 768 pixels and up                                      | `globals.css`, `shell.css`, `work-tabs.css`, `job-work.css`                                                                | Wide tokens, sidebar track, work tab bar, sticky top page-action row, table layout, `.entry-table` editable row tables                                       |
| Width below 480 pixels                                       | `draft-forms.css`                                                                                                          | The draft pair grid drops to one column at enlarged text                                                                                                     |
| Width 360 pixels and below                                   | `primitives.css`, `job-work.css`, `draft-forms.css`, `signed-out.css`, `android-permissions.css`, `device-info-dialog.css` | Compact phone stack, full-width dialog footers, a download target as a column, one-column receipt and draft grids                                            |
| Width 340 pixels and below                                   | `calculator-surface.css`                                                                                                   | Calculator keys cap at `min(clamp(48px, 6.5dvh, 58px), calc((100cqi - var(--calc-key-gap) * 3) / 4))` with the tighter `--space-2` gap and compact key fonts |
| Width 30rem and up                                           | `error-boundary.css`                                                                                                       | The crash state puts its two actions side by side                                                                                                            |
| `pointer: coarse`                                            | `globals.css`                                                                                                              | 44px touch minimum, control heights take it, wide sidebar rows and the Settings rail take 44px, the work tab bar grows to 56px, calendar days grow           |
| `@container register-table` 62rem and 64rem                  | `job-work.css`, `analysis.css`, `screens.css`                                                                              | Two-line record and secondary clamp, single-line dates and status badges, owner column reveal, tighter widths                                                |
| `@container register-tools` 34rem                            | `screens.css`                                                                                                              | The register search takes a full row above the sort control                                                                                                  |
| `@container register-tools` 48rem                            | `screens.css`                                                                                                              | The sort control reserves its longest label's width; below it the sort takes its natural width so the search keeps its placeholder on one row                |
| `@container receipt-card` 18rem and 19rem                    | `screens.css`                                                                                                              | The receipt summary stacks its quantity under the title and its actions take a full row                                                                      |
| `@container settings-pane` 34rem                             | `shell.css`, `appearance-settings.css`                                                                                     | Theme tiles drop from five columns to three, contrast choices tighten                                                                                        |
| `@container history-diff` 32rem                              | `history-diff.css`                                                                                                         | The two-column comparison stacks to one                                                                                                                      |
| `@container work-page` 36rem                                 | `masters.css`, `job-work.css`, `draft-forms.css`                                                                           | Field grids drop from three columns to two and then one                                                                                                      |
| `@container calculator-panel` 560px block                    | `calculator-panel.css`, `calculator-surface.css`                                                                           | The tape window drops from two rows to one                                                                                                                   |
| `@container calculator-page` 680px                           | `calculator-page.css`                                                                                                      | The page splits into a keypad column and a history column                                                                                                    |
| `@container` anonymous, 290px and 12em                       | `choice-page.css`                                                                                                          | Option rows lose their arrow, then their lead icon                                                                                                           |
| `@container date-picker` 294px and 17em                      | `primitives.css`                                                                                                           | The calendar heading shortens and the shortcut row stacks                                                                                                    |
| `@container phone-drawer` 290px and 16em                     | `shell.css`                                                                                                                | The drawer company switcher tightens and drops its mark                                                                                                      |
| `@container phone-drawer` (inline-size < 270px), under 768px | `shell.css`                                                                                                                | The 32px wordmark cap keeps `threads.` from overflowing at 150% text on compact phones                                                                       |

The touch policy in one line: touch-enlarged 44px sizing applies on phone widths (below 768 pixels) and wherever the primary pointer is coarse (`pointer: coarse`), so touch-only tablets keep 44px targets while mouse-primary PCs and laptops, including touchscreen laptops with a fine primary pointer, stay on the crisp PC desktop sizes and keep keyboard shortcut hints. A control inside a field keeps the touch minimum without changing the field's own height.

### Wide work tabs

Chrome-style work tabs appear on wide web and wide Electron only. Phone layouts and every Android width keep single-page navigation with no strip.

- **Frame and divider.** The tab bar sits outside the rounded work area on the `--sidebar` frame, directly above the rounded work area panel, with 8px top and bottom padding on fine pointers, 6px on a coarse primary pointer, and 0 start padding so tabs align flush with the work area's left edge. The rounded work area panel's own top border cleanly divides the tabs from the page below. Inactive tabs hover with `--sidebar-hover` and separate with `--sidebar-border` hairlines, while the active tab and `+` control sit raised on `--card`.
- **Bar height.** The work tab bar is 52px on fine-pointer wide layouts and 56px on a coarse primary pointer. Without tabs the wide bar stays 56px. While tabs are present the app bar takes that height, so the bar and the page heading share one row.
- **Tab height.** A tab is 36px tall on a fine-pointer wide layout with 12px corners matching wide controls, and 44px on a coarse primary pointer. Tabs stay shorter than the bar and never stretch to fill it.
- **Typography and weight.** Tabs read at 14px (`--text-sm`) matching the wide sidebar, at weight 500 in the resting, hover and active states. The active tab is carried by its `--card` fill and `--control-border` hairline, never by a heavier weight or a shadow.
- **Width and separators.** A slot is at most 200px and at least 128px on a fine pointer, 160px on a coarse primary pointer, with 6px between slots. Quiet 1px by 16px vertical hairlines sit between adjacent inactive tabs and hide beside active, hovered or dragged tabs. The tab cap is measured, not fixed: the bar divides its free space by the minimum slot plus the gap, and the add control disables itself at the limit.
- **Drag reorder.** A 5px mouse move starts a drag; a touch press needs 300ms or 8px. The dragged tab lifts with scale and a stronger border, the neighbours shift over 150ms, and an edge hold auto-scrolls at 48px from the edge.
- **Close.** On a fine pointer, a 24px square-rounded button with a 7px concentric corner, a 14px glyph and equal 5px insets, hidden on inactive tabs until hover or focus; on a coarse primary pointer, a 44px target with a 16px glyph. The active tab always shows it.
- **Add control.** The `+` button is 36px with 12px corners on a fine pointer and 44px on a coarse primary pointer.
- **WhatsApp tab.** Its own toolbar height rule lives in Section 4 WhatsApp tab, so the tab row here names no height of its own.

### Soft keyboard

The app window stays edge to edge under the soft keyboard, and every bottom-pinned surface sits on the keyboard's top edge instead of being covered or lifted twice. The window, viewport and measurement settings behind that are owned by [spec.md](spec.md) Section 5.1.

- **One token**: `--keyboard-inset`, a registered length at 0 by default. The same state sets `data-keyboard-open="true"` on the root while the keyboard is open, even at a zero inset, and on web drops the bottom safe area to 0 there. A platform that reports the inset in one step sets `data-keyboard-animated="false"`, so the lift never animates a stepped value.
- **App shell pages** absorb it through the floating-control clearance, the floating action clearance, a work page's bottom padding and scroll padding, and the bottom bar, which sits exactly on the inset. The phone search bar and its results lift by the same value and keep one `--space-3` gap above an open keyboard.
- **Signed-out pages**: `.auth-page`, `.download-page` and `.approval-page` share one padding rule whose bottom edge adds the inset, so a sign-in or approval form above the keyboard keeps its last row reachable.
- **Sheets** rise just enough to clear the keyboard, publishing a lift, a pad and a covered height, so an island body keeps a scrollable floor.
- No feature reads the safe-area values directly; each reads the registered safe-area and keyboard tokens.

Physical Android verification across API 24 to 36 stays an open item in [backlog.md](backlog.md).

### 2.1 Three shapes

| Family  | Token              | Wide PC            | Phone              | Used by                                                                                                                                               |
| ------- | ------------------ | ------------------ | ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Control | `--radius-control` | 12px               | 14px               | Buttons with control shape, fields, selects, calendar cells, wide work tabs, wide sidebar rows and rail buttons, wide Settings rail, scanner brackets |
| Surface | `--radius-surface` | 20px               | 20px               | Wide rounded work area panel, cards, summary strips, tiles, menus, board columns, sheet panels                                                        |
| Overlay | `--radius-overlay` | 28px, 20px padding | 28px, 20px padding | Dialogs, sheet islands, command palette, floating calculator                                                                                          |

- Capsules are fully rounded: primary and secondary buttons, chips and the sliding switch thumb.
- Concentric corners are computed, never hand-picked: a surface radius minus its padding, an overlay radius minus its padding, a board card radius minus its column padding. A nested radius clamps at 0 rather than going negative.

### 2.2 Density and type

Type is one ladder, and the text-size setting scales every step, so the layout reflows instead of zooming.

| Token            | Base | Phone | Used by                                      |
| ---------------- | ---- | ----- | -------------------------------------------- |
| `--text-meta`    | 13px | 13px  | Metadata, unit labels, tile notes, help text |
| `--text-dense`   | 13px | 13px  | Dense pills and secondary table cells        |
| `--text-body`    | 15px | 15px  | Body copy, inputs, field values              |
| `--text-section` | 16px | 16px  | Section and card headings                    |
| `--text-title`   | 20px | 20px  | Card titles and summary figures              |
| `--text-page`    | 30px | 28px  | Page titles                                  |

- **Typeface**: self-hosted **Inter Variable** ([fonts.css](src/main/ui/fonts.css), `latin` and `latin-ext` optical-size subsets, paired with the metric-matched local fallback `"Inter Fallback"`), enabling `ss01` for open 4, 6 and 9 digits while keeping the double-story `a` (no `cv11`). Codes and identifiers use the system monospace stack `--font-code` with slashed zeros.
- **Brand typeface**: the brand voice is self-hosted **Comfortaa Variable** through the `--font-brand` token (`"Comfortaa Variable"` with the Inter faces behind it, so brand text never waits on a second download), declared as explicit `@font-face` rules in [fonts.css](src/main/ui/fonts.css) with `latin` and `latin-ext` subsets only. It carries the `threads.` wordmark and no other text; the closed wide rail paints no brand mark at all.
- **Desktop chrome step**: wide sidebar navigation, the wide Settings rail and wide work tabs read at 14px (`--text-sm`), while wide sidebar section headings and shortcut keycaps read at 12px (`--text-xs`). Body copy stays 15px (`--text-body`) on both form factors, and phone drawer navigation keeps 15px (`--text-body`) with 13px (`--text-meta`) section headings.
- **Weights**: 400 body, 500 labels and every work tab, 600 headings, summary figures, the active sidebar row and the selected chip. Nothing above 600 except the `threads.` brand wordmark, which sets 700 (the top of Comfortaa's own weight axis) everywhere it paints: the wide sidebar, the phone drawer header and the signed-out lockups.
- **Figures**: numeric metrics, weights, quantities, counts, dates and table columns use tabular numerals, so digits keep one column and a right-aligned total stays aligned.
- **The proportional exception**: a line that mixes a reference code with a date, such as `ORD-2` or `SY-267` inside `06-26`, keeps proportional figures, because tabular figures spread the hyphen in those codes apart. Five rules state the exception: `.register-record-secondary`, `.data-table .table-secondary`, `.receipt-details`, `.register-board-meta` and `.register-board-detail`.
- **Tracking**: -0.025em on a page title, -0.015em on a section heading, -0.02em everywhere else, with 1.2 leading on headings against 1.5 on body.
- **Density**: control heights of 36 and 44px, small control 32 and 44px, large control 44 and 48px, data row 48 and 52px, menu row 36 and 48px, table head 40px, table cell padding 16px, table row padding 8px and surface padding 12px.
- **Text size setting**: 90 to 150 percent in steps of 5, with one-tap presets at 90, 100, 115, 130 and 150. It scales type and control height together and never scales the layout, so long labels wrap as the text grows.
- **Control sizes are minimums.** Units, values, descenders and labels must stay readable, so a control grows to fit rather than masking its text. A compact select sizes to its content; a full-width select fills its column and wraps long values.
- **Icons**: 16px scaled on wide and 20px scaled on a phone, with a 14px and 16px small step for the dense pills whose labels must stay on one line, all drawn at a 1.75px stroke.

## 3. Components, skins and interaction

### 3.0 Shared components

Use the app-owned components in [src/main/ui/components/ui](src/main/ui/components/ui). Base UI handles accessible interaction and shared CSS supplies appearance.

- `Button`: One size scale, capsules for labels, circles for icon actions, a rounded rectangular shape for grouped controls.
- `BackButton`, `CloseButton`: Every circular back and overlay close, in the families below.
- `Input`, `InputGroup`, `Field`: Persistent labels, inline validation, clear focus, aligned prefix and suffix controls.
- `Select`, `Combobox`, `PickerField`: Editable master fields keep typed suggestions; button-only choices use an in-context list.
- `DateField`, `Calendar`: Typed dates and calendar selection share one value, with a centered month header, equal navigation controls, seven equal columns and six stable weeks.
- `Tooltip`: A dependency-free inverted chip (`--foreground` fill, `--background` ink, `--radius-control` corners), 450ms on hover and immediate on keyboard focus, fixed against its trigger and never part of the accessible name. It sizes to its own text with `max-content` up to `min(240px, calc(100vw - 16px))`, clamps inside the viewport at an 8px edge gutter, wraps its label at word ends and breaks a word only when that word alone is wider than the cap, uses system `Canvas` and `CanvasText` under forced colors and hides where `hover: none`.
- `Card`, register components: One surface with deliberate grouping; avoid a card inside a card.
- `Dialog`, and the `useConfirm` dialog: Named purpose, accessible dismissal, clear confirmation. The popup never scrolls, so the close circle in its corner stays in view while the body scrolls.
- `RowSheetDialog`, `RowSummaryCard`: The phone-only island for adding or editing repeating rows, with a pinned top bar, default focus on the title and dirty-draft protection. A new phone form starts with no rows: **Add item** opens the island on a fresh row, each committed row collapses to a summary card with Edit and Remove, and **Add & next** commits the row and reopens the island on another fresh one. Wide layouts (768px and up) never use these: repeating editable sections there read as one `.entry-table` (see below).
- **Wide entry tables** (`.entry-table-wrap` > `.entry-table`, in [job-work.css](src/main/ui/styles/job-work.css)): on widths 768px and up, every repeating editable section (order items, packing boxes, challan items, job-work send/receive rows, party delivery addresses) reads as ONE compact flat bordered table instead of stacked cards. The frame matches the `.data-table` registers: flat and shadow-free, one hairline border, `--card` fill and `--radius-surface` corners. The header band takes `--table-head-surface` (scoped on `.entry-table`), rows divide by single hairlines, cells top-align so an inline error never pushes neighbouring inputs down, an optional sub-row (`.entry-row-sub`) carries a reject note directly beneath its main row, and a circular trailing remove button (`.entry-row-remove`) sits in a shrunk actions column whose header is screen-reader-only. A quiet `+ Add ...` toolbar (`.entry-table-toolbar`) sits directly below the frame. Phone widths below 768px keep `RowSummaryCard` + `RowSheetDialog`, and detail pages keep plain batch cards.
- `SheetTopBar`: Phone top bar: circular back or close at the start, one-line title and circular tick at the end.
- `Spinner`, `LoadingButton`, `Skeleton`, toast: Pending state stays in place; feedback is brief and readable. The shared `Spinner`, which also serves as the loading toast icon, is a smooth 8-spoke radial line SVG spinning at `--duration-loading` (1000ms, linear).
- `LoadErrorNotice`: The one error notice a panel shows when its read fails, with a single **Try again** that spins in place so a retry never moves it.
- `PageHeader`, `PageLayout`, `WorkPage`: Title, optional context, token-based content width, one task heading and aligned sections. `WorkPage` renders its `actions` prop once through `WorkPageActions`: labelled pill and circular page actions sit parallel with Back and the heading in the sticky top row on wide, and in the pinned bottom bar on phone. The wide action group stays inside the sticky heading's height so no region below it overlaps. Inside the phone shell (`.app-shell-col` below 768 pixels), the in-page `.page-title` is visually clipped to a 1px screen-reader label (restored in print) because the floating phone header always owns the visible title, and a phone header with no description and no visible header action collapses so pages start without a blank top band.

**Pending labels.** Every pending label ends in the single ellipsis character (`…`), never three full stops, in visible text and in accessible names.

**Announced, not shouted.** `FieldError` and a sheet's own dynamic hint, such as **Tap again to discard** or **Saving…**, carry `role="status"`, so a reader hears the change without a focus jump.

**Search launcher.** The wide command palette puts its magnifier, Clear and Esc keycap inside one shared field, with the shared edge at rest and one balanced single-tone focus border, without a halo. One scrollable chip row sits underneath, keeping a thin visible rail when a narrow window overflows it. Grouped Quick actions, Navigate and record results use a tonal selection step with a crisp leading accent bar and an Enter keycap, and a partially exposed end row clips as a whole instead of slicing through text. The results pane scrolls on a themed thin rail in the shared scrollbar tokens. The footer states the outcome on the left, from the result count through Searching…, No matches and Search unavailable, beside the navigation, Open and Close hints. A phone wraps compact chips across at most two rows at 390px so no label is clipped or orphaned, and keeps each `.phone-search-results` row on one horizontal line (`flex-wrap: nowrap`) with a wrapping title on the left and a consistently right-aligned status badge beside the trailing arrow. An idle prompt is plain text with no orphan bullet dot beside it.

**Elevation.** The app uses a flat, shadow-free elevation system across every component, mode and skin. Surfaces and controls separate by tonal fills (`--sidebar`, `--background`, `--card`, `--popover`), crisp hairline borders (`--border`, `--control-border`, `--navigation-control-border`) and overlay scrims rather than drop shadows or rim highlights. Every shadow token (`--elev-1` through `--elev-4`, `--surface-edge`, `--shadow-*`) resolves to `none`, so no layer is lifted by a shadow.

**Focus.** Non-field controls use the skin's ring color at 2px wide with a 3px offset, and 2.5px at Maximum contrast. A focused field keeps its resting border at `--border-w` and uses a plain 2px solid focus outline at a -2px offset, so one balanced edge sits over the current border without a halo or layout shift. Chromium renders a 1.5px field outline at the same thin width as 1px at both one- and two-times pixel density, so fields use the stable 2px edge. A focused control always paints its whole edge, and any clipping container stands down for it.

**Fields.**

- A required field carries a quiet asterisk after its label, drawn in CSS with empty alternative text, so it never joins the accessible name while the control keeps its required state.
- Optional fields are never marked optional.
- An example placeholder starts with `e.g.`, so it never reads as a filled value.
- A picker placeholder names the choice, as in **Choose sender**.
- An optional picker whose clear label names a real default, such as **Undyed / Raw**, shows that label in the normal text color, while a genuine prompt keeps the muted placeholder color.
- A derived value such as a calculated net weight carries a read-only flag and takes the borderless muted look.
- An invalid submission focuses the first visible invalid control after its inline error renders.
- A focused field has no shadow or outer halo. Its single solid border and inset outline both use `--ring` on valid fields and `--destructive` on invalid fields. The focused outline uses `--field-focus-w: 2px`, with `calc(-1 * var(--field-focus-w))` as its offset, at every app contrast and border contrast. On `.ui-input-group`, the outer group paints that one edge while the inner input control (`[data-slot="input-group-control"]`) drops its own border, outline and shadow. Focus never moves the field or its text.

#### Record detail actions

- A record detail page leads with one summary card whose head keeps the lead figure and status badge.
- The lead is one figure: the loud value, its quieter unit and any secondary count. The status badge follows the figure, never the actions, where it would read as one more action.
- A missing fact reads in muted ink instead of full foreground, so an empty value is visibly empty.
- Page-level non-destructive actions, including Packing handoffs, use `WorkPageActions`. On wide the labelled primary pill and circular more menu sit parallel with Back and the heading in the sticky top row. On phone the menu and primary action sit in the pinned bottom bar.
- Secondary non-destructive actions sit behind the circular more menu named for the record, and each item carries the same icon its register action uses.
- A destructive record action, such as Delete or Reset access, sits alone at the end of the page behind a hairline, with a transparent fill that hovers to the soft destructive tone, so it never reads as a dark block or wraps beside history.

#### Circular buttons

Four families, all from [icon-button.tsx](src/main/ui/components/icon-button.tsx) or `Button` with a circle shape. A screen never restyles a family with its own CSS.

- **Page**: outline on the card with a hairline input edge and no shadow, one control tall with a 24px back chevron, for page back buttons, torch, more and the text-size stepper.
- **Overlay**: soft secondary fill with no edge and no shadow, one small control tall with a 22px back chevron, for back and close on sheets, dialogs and windows.
- **Floating header**: the opaque `--card` surface with its hairline, one control tall, for the phone navigation toggle, back, calculator, search circle and drawer close.
- **Quiet**: no fill until hover, either step, for the sidebar toggle, calendar arrows, search clear, toast dismiss and inline remove. The wide sidebar toggle uses a 36px square-rounded (`12px` corner, `--radius-control`) quiet desktop button matching wide sidebar rows and work tabs, while the phone navigation toggle, back, calculator, search and drawer close keep the 44px floating header circles.

- Back and close on one header row are a matched pair at the same size and fill.
- A small circle caps its glyph so enlarged text never crowds the edge, while a larger circle follows the full icon step.
- A circular toggle shows its on state with an accent fill and a ring edge, a deeper accent while pressed, and system highlight colors under forced colors.

#### Icons

Glyphs come from `lucide-react` under their current names, never a legacy alias. One concept keeps one glyph across register rows, menus, sheets, empty states, search and the sidebar. A control that already carries an icon sizes it, so a leading glyph, addon or chevron needs no class of its own. Only a deliberately larger or smaller mark passes an explicit size.

### 3.1 Named skins and color modes

Five skins, each with a light and a dark palette, selected by a skin attribute; a dark class selects the dark palette. A nested preview reuses the same tokens, so the appearance sample is the real UI at a smaller size.

| Value        | Label      | Description     |
| ------------ | ---------- | --------------- |
| `tokyo`      | Tokyo      | Quiet indigo    |
| `solar-blue` | Solar Blue | Clear and crisp |
| `matcha`     | Matcha     | Natural green   |
| `nord`       | Nord       | Cool slate      |
| `graphite`   | Graphite   | Pure essentials |

Status inks are deepened so each reads on its own soft fill: destructive, success, warning, info and update. Each soft fill mixes its own ink into the card. In light mode all five mix 8 percent of their ink, and warning mixes 9. In dark mode at Standard and High contrast, destructive and warning mix 15 percent and success 14, while info and update keep the light mix of 8 percent. A badge therefore reads as tinted rather than as a pale smudge, and a soft badge keeps a 28 percent hairline of its own ink. The dark Maximum step uses a 6 percent soft fill for all five statuses and lifts destructive and update toward white, so each ink stays readable on its fill.

Three setting groups and one switch drive contrast and touch feedback, all owned by [globals.css](src/main/ui/globals.css) and [appearance.ts](src/main/ui/lib/appearance.ts), and previewed live in Contrast:

- **App contrast**: standard, high (deeper canvas, stronger secondary and muted text, full-strength dividers, stronger status edges, resting outlines on) and maximum (card and popover aligned, strongest status edges, the focus ring set to the foreground ink and a 2.5px outline on non-field controls, while fields keep their shared plain focus edge).
- **Border contrast**: subtle, standard, strong and bold, which also thickens the border to 1.5px. An explicit choice overrides the app-contrast edge lift.
- **Contrast color**: default, neutral, theme, blue, green, amber and rose. It tints the border and input inks and sets the focus ring.
- **Haptic feedback**: one switch in Controls, on by default. It turns vibration for taps, scans, copies and notices on or off on every device that can vibrate: Android through the native haptics plugin, and web and desktop through the browser's vibration API wherever the host exposes it, whatever the pointer type. Hosts without vibration support show a disabled **Unavailable** switch with the hint "Not available in this browser or device." When supported and reduced motion is active, the hint explains that light taps pause while alerts still vibrate. Behavior is owned by [spec.md](spec.md#haptic-feedback).

OS preferences win last. `prefers-contrast: more` keeps a foreground edge floor across all five skins in both modes and skips the animated mode switch. Reduced motion drops the travel it owns. Forced colors repaints every surface, divider, badge, board drop cue and focus outline with system colors; a focused field's border and outline both use system `Highlight`.

Saved keys, shared by [appearance.ts](src/main/ui/lib/appearance.ts), with a default removing its key rather than storing it: `kataria-theme` for the mode, `kataria-skin.v1`, `kataria-text-size.v1`, `kataria-contrast.v1`, `kataria-border-contrast.v1`, `kataria-contrast-color.v1` and `kataria-haptics.v1`. Changes apply at once and sync across tabs, and blocked storage still works for the current window.

[theme-init.js](public/theme-init.js) applies the saved mode and skin before the first paint, so no window paints a pale flash before its own palette, and [use-theme.ts](src/main/ui/hooks/use-theme.ts) then updates the browser theme color and reports the resolved background and card to the platform.

Android paints the stored skin before the WebView mounts. [LaunchAppearance.kt](../android/android/app/src/main/kotlin/com/katariasyntex/bizapp/LaunchAppearance.kt) keeps the last resolved background and lightness pair in a private preference file, and [MainActivity.kt](../android/android/app/src/main/kotlin/com/katariasyntex/bizapp/MainActivity.kt) applies it before the window is created, so the window, the decor and the WebView all start on the saved canvas and the bar icons match its lightness. The bundled launch color is the first-run fallback.

### 3.2 Focus, keyboard and motion

**Hover only where a pointer can hover.** Every custom CSS `:hover` rule sits inside `@media (hover: hover)`, apart from the forced-colors overrides, which sit inside `@media (forced-colors: active)` where a system Highlight replaces the fill. A touch screen therefore never keeps a stuck fill after a tap.

#### Motion contract

Four curves, one job each, and every duration is a token so no screen invents its own timing.

| Token             | Value                               | Job                                                                 |
| ----------------- | ----------------------------------- | ------------------------------------------------------------------- |
| `--ease-feedback` | `cubic-bezier(0.16, 1, 0.3, 1)`     | Presses, hovers and small reveals that must feel immediate          |
| `--ease-surface`  | `cubic-bezier(0.32, 0.72, 0, 1)`    | Sheets, the drawer, the sidebar track, phone page pushes and morphs |
| `--ease-exit`     | `cubic-bezier(0.32, 0, 0.67, 0)`    | Anything leaving, so a closing layer accelerates away               |
| `--ease-spring`   | `cubic-bezier(0.34, 1.22, 0.64, 1)` | Sliding indicators and small pills, one overshoot that still lands  |

| Duration          | Value          | Used by                                                                   |
| ----------------- | -------------- | ------------------------------------------------------------------------- |
| Fast              | 100ms          | Color and press feedback                                                  |
| Morph exit        | 120ms          | Every closing overlay, menu and popover                                   |
| Dialog exit       | 130ms          | A closing wide dialog                                                     |
| Tab reorder       | 150ms          | A tab sliding into its new slot                                           |
| Sheet exit        | 170ms          | A closing phone island and its scrim                                      |
| Morph open        | 180ms          | Every opening overlay, morph and glyph swap                               |
| Theme             | 200ms          | A light and dark mode switch                                              |
| Dialog entrance   | 200ms          | A wide dialog settling into place                                         |
| Navigation        | 220ms          | Sheet entry, the drawer, the sidebar track                                |
| Loading, skeleton | 1000ms, 2000ms | The spinner's linear rotation, indeterminate progress, the skeleton sheen |

**Enter and exit are not symmetric.** Leaving is always shorter than arriving, so a closing layer never lingers, and every layer that leaves accelerates away on the exit curve. The shared exit is 120ms. Two layers state their own longer step: a wide dialog leaves in 130ms, and a phone island and its scrim in 170ms, because a tall island must clear the screen before the portal unmounts. Each of those longer exits stays local to its own layer.

- **A page push slides on phone only.** On a phone a task layer push and pop animate the outgoing ghost, the dim and the incoming frame over the navigation duration. On wide a task layer or a route change appears at once, by design: a transformed page frame would become the containing block for every fixed layer inside it, and a fade from transparent would show a blank frame.

- **A wide dialog settles on one step.** A plain dialog, a form dialog and an alert dialog are all centered cards on wide, so all three lift 6px from a 0.96 scale over 200ms on the surface curve, and leave in 130ms on the exit curve instead of lingering under the scrim. A phone island keeps its own sheet motion. The search launcher states the same step in `@starting-style`, so a palette that mounts after its lazy chunk loads still travels in, and reduced motion lands it at once.
- **The floating calculator takes the wide dialog's step.** It lifts from that same scale on the overlay entrance, and its opacity and transform leave on the exit curve while the panel is still painted, so `display: none` lands only after they end.
- **Sheet height morphs glide on the navigation step.** When an open phone sheet or action sheet expands or contracts for its content (by at least 4px), its bottom edge stays anchored while its real box height glides smoothly between sizes over `--duration-navigation` (220ms) on `--ease-surface`, keeping the top bar, rounded corners and border intact in both directions. Switching between primary and nested choice views softly fades the incoming view in over `--duration-morph-open` (180ms) on `--ease-surface`, and mid-flight changes reverse smoothly from the live height.
- **Anchored popups retract toward their trigger.** A closing menu, select or popover moves 4px away from its anchor side, scales to 0.96 and leaves on its anchored origin, so the exit reads as returning to the control that opened it.
- **Phone utility views emerge from and recede to their own centre.** Calculator and Search are full-screen opaque phone utility views, and the wide Android Calculator page shares the step: each emerges from `opacity: 0` with a `12px` (`--space-3`) vertical lift and `0.96` scale on `--duration-morph-open` (`180ms`) with `--ease-surface`, and recedes on `--duration-morph-exit` (`120ms`) with `--ease-exit`, with zero horizontal slide and no scrim. The search pill, exit circle, surface and results share that exact emerge and recede step, and the shell header and bottom floating controls fade cleanly in place at `0.96` scale on the same exit and enter tokens. Closing phone search keeps the `50ms` settle slack before unmounting.
- **Phone corner circles cross-fade.** The directional Menu and Back glyphs shift `4px` along the navigation direction as they swap, while the Calculator and Close glyphs cross-fade in place from `0.76` to `1` scale with no horizontal shift; the leaving copy fades to `0.72` scale over `180ms`. Reduced motion draws only the arriving glyph.
- **Phone header title.** Because the centered phone header title is always visible, switching pages, Settings sections or Calculator crossfades only the title text in place (instant under reduced motion). The header and curvy page sheet keep their fills and geometry at every scroll offset, with no scroll-driven fade or divider.

Reduced motion is one global rule: every animation and transition is removed. Three things stay, because they carry information rather than movement: the spinner stops rotating and falls back to the `reduced-spinner-pulse` opacity cycle (the skeleton pulses with it), the skeleton keeps its phase offset, and a notice still crossfades in place on opacity alone (220ms in, 120ms out), because a notice that pops in and out is harder to notice and a fade with no travel is not movement.

```mermaid
flowchart LR
  subgraph Enter["Arriving, on the surface curve"]
    E1["Wide dialog lifts 6px from a 0.96 scale over 200ms"]
    E2["Phone dialog rises 8px from a 0.98 scale over 180ms"]
    E3["Phone island slides from one full height below over 220ms"]
    E4["Phone island glides height smoothly over 220ms"]
    E5["Phone Calculator and Search emerge 12px up from a 0.96 scale over 180ms"]
  end
  subgraph Exit["Leaving, on the exit curve"]
    X1["Wide dialog leaves in 130ms"]
    X2["Menu, popover and scrim leave in 120ms, a popup scaling to 0.96 and retracting 4px"]
    X3["Phone island returns to the place it came from in 170ms"]
    X4["Phone Calculator and Search recede over 120ms, Search unmounting after a 50ms settle"]
  end
  Enter --> Exit
```

#### Discoverable shortcuts

`Ctrl` or `Cmd` plus one key, listed in Settings on wide screens only, with a hint that `Ctrl` is `Cmd` on an Apple keyboard.

| Shortcut     | Effect                                        |
| ------------ | --------------------------------------------- |
| `Ctrl/Cmd K` | Search. Closes the phone drawer first         |
| `Ctrl/Cmd B` | Toggle the sidebar. Wide layouts only         |
| `Ctrl/Cmd ,` | Settings                                      |
| `N`          | The new action of the page. Wide layouts only |

Each shortcut declines while a popup, an overlay or a work page already owns the keyboard. Focus in a field changes nothing for `Ctrl/Cmd K` and `Ctrl/Cmd ,`, which still open search and Settings from the register search field. The sidebar toggle stands down while focus sits in an input, a textarea, a select, a combobox or a contenteditable element, and `N` lets the field take the keystroke instead, so `N` needs the page to have a visible new action and focus outside every field.

#### Scroll edges

Scroll containers clip cleanly at their edges: lists, tables, chip rows and popups paint no gradient vignette or fade mask over cut content, and a pinned table column or header marks a cut edge with a crisp hairline border instead. The phone page sheet clips its scrolled content at its curved top corners and marks the top edge with a crisp `--border` hairline. Its header backdrop (`.mobile-shell-header-backdrop`) stays transparent at every scroll offset, with no fill, bottom divider, blur, mask or fade. Every container keeps its own padding and scroll padding where a focused control needs room.

### 3.3 Notifications

- **Where it starts.** On wide layouts (`768px` and up), notifications sit at the **top right**, starting below the work tab row and the work-area border (`safe-area` or traffic-light inset plus `--app-bar-h`, the border and `8px`), inset from the right edge by `--gutter`, so they clear the rounded work-area frame and the native window buttons. On phones (below `768px`), notifications sit at the **top middle**, centered horizontally and starting cleanly below the floating header circles (`--shell-header-padding-top` plus `--control-h` and `8px`), staying clear of the top header controls, the bottom floating pair, the sticky save bar and the soft keyboard.
- **A notice never blocks the control it covers.** The notice itself takes no pointer events, so only its own buttons and links answer a tap and every other pixel reaches the control beneath it; the expanded list, opened from **+N more** or by hovering the deck, is the one part that takes the pointer, so its own scroll still works.
- **Width and alignment.** A card is at most `384px` wide, fitting inside the phone gutters when narrower. On wide layouts the stack aligns to the top right; only on phones does it center in the top middle. The Desktop WhatsApp tab still docks its notices in the toolbar row: a docked notice grows to `480px` and is exactly one dock tall, so it never moves the row.
- **Stacked, not piled.** Up to three visible notices stay open in the corner stack (one at a time when docked in the WhatsApp toolbar). Extra notices fold into up to two deck layers whose cards peek 8px apart (`--toast-peek`, or 4px when docked) and drop their own content, while each deck step insets another 12px from both sides (`--toast-deck-step`).
- **Live region.** The region announces polite notices politely and a blocking notice assertively, each atomically.
- **Tone.** A card sits on the opaque `--popover` with `--border` (switching to `--toast-accent` at High contrast, Maximum contrast and OS high contrast), one muted badge tile tinted with its status glyph, a title, an optional description and at most two actions. Under forced colors it paints the system canvas with a system border.

## 4. Screen recipes

Each recipe states the shape, the measurements and the one interaction contract a screen must show. Exact classes and CSS live in the owning stylesheet named at the end of the recipe.

### Register chrome

- Totals sit in a rounded summary above the records, controls between the summary and the table or board, and every region shares the page width.
- **Wide strip**: a card strip with a crisp hairline, hairline-separated columns, a muted metadata label above a title-size weight 600 figure, a quieter unit, and one optional single-line note per figure. A note sits opposite its figure on the figure's own row while it fits there. When one does not fit, every note moves to one quiet notes row under the figures, divided by the strip's hairline, which is where a phone strip shows them: a note is never cut with an ellipsis.
- **Phone summary** is one rounded card sharing `--register-divider` with `.ui-register` and `.register-loading`: stacked figures with an 18px weight 600 tabular value above its 13px muted label, 1px hairline dividers between cells, and its own crisp border. Factual notes sit in a quiet tinted footer strip inside the card below a divider (reserving the invisible height those notes will take when empty, one line and two lines below 24rem, so the toolbar never shifts), and explanation-only notes are hidden.
- The phone grid adapts cleanly by count in both skeleton and loaded states: one metric uses one column, three metrics promote the first into a full-width top hero row above the two side-by-side metrics underneath (separated by a top hairline and a middle vertical divider), and even counts stay in two fixed columns.
- **Rhythm**: 12px between title, toolbar, notes and records, 16px record insets, 4px between a name and its secondary line.
- **Toolbar**: wide puts a 28rem search beside filters, sort and the list-or-board switch, and splits the search onto its own line below a 34rem container. A phone keeps search in the shell's search page, shows no list-or-board switch and no inline filter button, and puts sort and the filter fields in one sheet opened from the floating Filter / Sort circle.
- A phone's Filter / Sort control is the floating circle immediately right of the bottom-left Search circle, portalled into the shell's host so a page transition never re-anchors it and a background work layer never hijacks it. A register with filter fields reads **Filter and sort** behind the filter icon, and a phone register that only sorts reads **Sort** behind the arrows; while filters are active the circle keeps a crisp `--primary` edge, a tinted fill and a small count badge stating the number of active filters, so the state never reads by colour alone (`Highlight` under forced colors). Wide reads **Filters** and opens a compact cascading menu. On wide the switch is one group named **List or board**.
- **Wide Filters use compact cascading menus.** Each field is one `--row-h-menu` row pairing its label with the muted current value and a right chevron. There is no heading, field box or Done footer. The open parent row stays highlighted, and a quiet divider precedes **Clear filters**. Option submenus start 4px from the parent menu's outer right edge, align with the opening row, then fall back to left and finally below the whole parent with 12px viewport collision padding, so they never cover it. Long lists put a search field above a scrolling option list; short lists omit it. A selected option keeps a right-aligned primary check rather than a full-row selection fill, and custom date-range behavior follows [spec.md](spec.md#page-workflows-and-small-popups). Below 768 pixels, the existing bottom sheet islands stay unchanged.
- **Sort labels name their field first** with a colon, and each label has exactly one opposite: **Date: newest first** and **Date: oldest first**, **Party: A to Z** and **Party: Z to A**, **Due date: earliest first** and **Due date: latest first**, **Restore until: soonest first** and **Restore until: furthest first**, **Net kg: high to low** and **Net kg: low to high**.
- **The toolbar stays mounted and disabled** while a register loads or is empty with no criteria, so nothing shifts and nothing disappears. Only the wide search field, the Filter control and the sort control go disabled there. On wide, the List or board switch is disabled only while the register's loading frame shows, and it is live once the register's own toolbar is mounted.
- **Wide table**: one framed container on the card surface at the surface radius, closed by a crisp hairline `--border`. The 40px header sits at weight 500 in dense size on an opaque `--table-head-surface` tint (`color-mix(in srgb, var(--muted) 42%, var(--card))` in light mode, and `color-mix(in srgb, var(--foreground) 6%, var(--card))` in dark mode so `--muted-foreground` clears 4.5:1 across all five dark skins), with one full-strength divider beneath.
- Rows are separated by full-width hairlines, with no stripes. Cells take 16px inline and 8px block padding, a single-line row is 48px (52px on a phone), and numeric columns are right-aligned and tabular.
- **The first column is a sticky identity column** holding the record name and its badges. Once the table scrolls sideways, a crisp 1px `--border` hairline on its trailing edge separates it from the travelling data columns, and its measured width is also reserved as start padding so a focused first cell never lands under the edge. Below a 40rem table container the column stops pinning, so its cells travel with the row and its hairline clears, and only the action column stays pinned.
- **The last column is a sticky action column.** Actions pin to the scroller's trailing edge the way the identity column pins to its leading edge, so a row's actions can be seen and clicked at any width without scrolling the table sideways. The column takes exactly the width of the single three-dot button it shows and states no floor, so the table's spare width lands on the data columns and the figures beside it stay whole at rest. Its cell is opaque in every row state (rest, hover, focus within and pressed), and its leading edge carries a crisp 1px `--border` hairline only while the table is wider than its scroller and not yet at its sideways end. Data columns travel under it, so a column that does not fit is reached by scrolling the table, never by scrolling the page.
- A register table paints no gradient band or fade at either cut edge: its pinned identity and action columns mark both with crisp hairlines, while a ledger with no pinned column clips cleanly.
- **Under a 62rem table container** the table tightens instead of wrapping: record names and secondary text clamp to two lines while `.table-owner` and flex badge rows stay unclamped, dates and status badges stay single-line and nowrap, an owner name stays on one line in its own column, the action column keeps the single three-dot button, and the table scrolls sideways on thin scrollbars, clipping cleanly at the cut edge.
- **Row actions** live inside one three-dot menu button on every data register row, phone card, board card and Settings list row, at every container width and text size. No labelled inline action group paints at any width.
- The three-dot trigger is a quiet outline circle: a faint hairline at rest that steps to the hover edge and foreground ink with the row, then fills on its own hover, keyboard focus and open state. A register that pins a leading action with `pinnedCount` renders it as a labelled capsule beside the menu, using the soft secondary style; toolbar, filter and dialog secondary buttons use the outline style.
- **Phone card**: 12px padding, a semibold name with any right-aligned quantity on one baseline, a muted secondary amount beneath it, then 4px to a middle-dot meta line of date, lot, denier, challan and owner. A year range and a reference code keep one line of their own, so the hyphen inside `2026-27` or `SY-267` never splits a fact in two.
- Two lines are allowed by default and wrap as text grows, then 12px before the footer, or 8px when it holds actions only. A line cut at that limit clips cleanly with no fade or vignette. Status badges sit beside the right-aligned three-dot trigger at 44px tall, with any `pinnedCount` capsule beside it. A simple card with no footer badge or status row instead puts the three-dot menu on the title row through `RegisterCardHead`, so the menu stays aligned with the card text block. Below a 19rem card container (such as 360px phones), `.receipt-actions` keeps a pinned capsule sized to its content on the right (`flex: 0 1 auto`) instead of stretching full width, while enlarged text wraps the action row onto its own full width.
- **Sort state is legible**: the active header sits at weight 600 with a full-opacity chevron in the primary ink and the sort state announced, and the others reveal a faint chevron on hover and keyboard focus.

[metric-strip.tsx](src/main/ui/components/metric-strip.tsx) and [screens.css](src/main/ui/styles/screens.css).

### Register loading

A skeleton stands only for a value the client cannot know yet. Everything else is its real element from the first paint, disabled only while it cannot act.

- **Waits**: register rows and cards, summary figures, count pills, release versions, device, session and permission states, QR approval claims, and a fetched record title or field value.
- **Never waits**: sidebar branding, the search launcher, navigation and footer, page headings, primary actions, tab and section chips, the register's own controls, the Settings headings, the public brand, Android permission titles, and a work page's static title.
- A mounted register keeps the real toolbar with its loading state, and only the count pill becomes a pill skeleton at the loaded height.
- **A summary strip holds one height.** A strip whose notes can arrive with the data reserves its notes row in both states, at its own chosen placement, so the toolbar under it never moves as the figures land.
- The row skeleton covers wide columns, phone cards and board columns in the loaded geometry, and virtualized rows start from a fixed estimate before measurement.
- **A loading frame holds the register's real row actions.** Each register's skeleton renders the same three-dot trigger every row shows, disabled, so the action column and card foot start at the width the rows will keep.
- **A skeleton keeps the columns its rows painted.** After a register has shown its rows once, its loading skeleton keeps those column widths at the same table container width, so the columns hold until the rows land again; the first load of a session keeps the skeleton's own layout.
- A delayed skeleton accepts a reserved floor, so a bordered card holds 14rem (12rem on a phone) through the 180ms wait instead of collapsing to a sliver that jumps.
- A route skeleton renders the page's own primary action with its real label, disabled, so the action is in place before the page mounts: on a phone that is the floating capsule in the shell's host, at its final place and size, and it never appears after the rows do.
- The boot skeleton mirrors the real chrome while auth resolves, and the shell keeps the floating action's bottom clearance, so the scroll extent never jumps when the real rows land.
- **No totals and no paging.** A zero-height anchor holds the end so a virtualized list keeps its measurement and its load trigger. There is no bottom count footer, page-size selector, page numbers, previous and next, or routine load-more button.
- The end band spans the full card width on a phone, mounts only while a batch loads or has failed, and keeps clearance for the floating action.
- On an empty register the create action stays in the page header and is never repeated in the empty state. Empty copy says what the list will hold at a 46-character measure, and **Clear all** appears once, in the empty state.
- Appending or failing a batch preserves rows, scroll anchor and keyboard focus, and a failed batch offers inline **Try again** without clearing the list or the draft.

[register-chrome.tsx](src/main/ui/components/register-chrome.tsx) and [public-skeletons.tsx](src/main/ui/components/public-skeletons.tsx).

### Board and list views

- Home provides the company-wide process board and its matching list, starting on board, and the view may live in the URL. One heading, toolbar and criteria set serve both.
- **Phone has no List or board switch.** Below 768px a register with a board shows its sections as one chip row instead: `All` first, then each board column with its count, and the list below. Picking a chip filters the list; `All` clears it. Wide keeps the switch and the board. Every section chip row, on every screen, sits above the register card at page level, never inside `.ui-register`: on phone it carries the page's full-bleed margins, and on wide it aligns with the page content edge.
- **Columns** are a faint surface at the surface radius with 12px inner padding and 8px gaps. Light mode uses a muted wash; dark mode uses a tray between canvas and card with a hairline edge, so cards sit forward. On wide layouts, columns share equal tracks (`flex: 1 1 0; min-width: 14.25rem;`), empty columns stay top-aligned at the same equal width, fitted boards clip horizontal overflow (`overflow-x: clip`) and `.register-board-heading` sticks at `top: 0` while scrolling.
- The header is a title and a muted count pill. A phone hides it where the selected tab already names the column, except for a **See all** link. An empty column shows one centered muted **No records here** line with no box.
- A drop cue is an outline, so a drag never shifts layout: a valid column takes a soft primary tint with a dashed outline, and the hovered one a solid 2px primary ring.
- **Cards** are compact with concentric corners, a card fill, a 1px edge and no shadow, and each line keeps to two lines with a clean clip.
- A card leads with its name at 15px weight 600 in the foreground, above a quiet 13px weight 400 secondary line in the secondary ink, then the recorded quantity at weight 600 in tabular figures and a quiet detail line. Its foot row carries status chips left and the three-dot trigger right on its own hairline band; when a narrow column cannot hold both, the trigger wraps onto a line beneath the chips, and no part of the foot crosses the card's inner edge.
- A summary line rather than a figure, such as **2 items · 150/48 · Maroon**, reads at weight 400 muted, so name, summary and meta keep three levels. Each fact carries its separator dot in a fixed-width box at its inline start, and the row shifts left by that width so the line clips the overhang: the dot hangs invisibly at the start of every line while dots between facts on one line stay visible, so a wrapped line begins with a word and never ends on or begins with a middot. The two-line clamp cuts at the second line with clean clipping, so a cut line never prints an ellipsis after a separator, and a line that already fits is untouched. A phone card lifts its name to section size.
- A fine pointer lifts a card on hover with a subtle rise and a stronger hairline, and reduced motion keeps the hairline change alone.
- **Dragging** starts outside a card's controls. A mouse starts after 5px; touch needs a 300ms hold that cancels past 8px, so a swipe still scrolls.
- The lifted preview keeps the measured width, scales to 1.03 with no tilt, and a stronger hairline. The original stays at lower opacity with a dashed outline, and the preview paints below dialogs and notifications.
- The grip sits at the card's top right: 0.8 opacity on a fine-pointer hover, and a faint 0.38 wherever hover is unavailable, so a touch user can still find it.
- **Phone** column tabs show counts and switch one visible column through the shared scrolling chip row. **Wide** shows adjacent columns in one sideways scroller that keeps its place and clips cleanly at both edges.

[register-board.css](src/main/ui/components/register-board.css).

### Home

- Uses the Board and list views recipe and `MetricStrip` / phone section chip layout for the active company (rules in [spec.md](spec.md#kanban-lists-and-orders)).
- The overview heading carries one count pill of every matching item above the toolbar, so the day's workload reads before any column does.
- Wide pairs search with the list-or-board switch; a phone keeps search in the shell's bottom circle and starts the list with its section chip row.
- A search that matches nothing replaces the board with the shared no-match state, so Home never shows an empty grid beside a second message saying the same thing.
- Four columns and chips: `Active orders`, `With job workers`, `Available packed stock`, and `Challans`, each with its See all link and the card actions its record allows (Pack, Send to job worker, Make challan, Change status, Receive back). The summary strip reports active orders, job-work sends with pending kg and overdue count, available packed boxes and net kg, and recent challans with net kg. A role covering none of the sources reads one quiet empty state naming them with no search box above it. A load failure arrives as one error notice with one **Try again**.
- Phone cards follow the register card hierarchy, and a summary line such as an order's targets reads as the card's second level so the name stays the only full-strength line.
- Never sum quantities across different stages. Each record states its location, progress and pending reason.

### Orders and order form

- Uses the shared register controls, summary strip, filters and, on wide, the list-or-board switch with **New order** as the primary action.
- The party name is the title, and the order number plus dates (**No due date** when unset) form the secondary line with the derived status beside it, on wide rows, phone cards and board cards alike.
- The items read in one line: the item count when there is more than one, then the first line's denier, color and targets. A wide row reads it in full foreground with yarn ownership quiet beneath; a phone places it under the identity in dense muted ink.
- The Status column holds the badges alone so each pill stays centered, and one owner sets the tones: open, in progress at warning, completed at success, cancelled at the quiet secondary tone. An overdue order adds one destructive **Overdue** badge.
- Open and in-progress orders use **Change status**, a compact centered dialog wide and a floating island on a phone. Completed and cancelled orders show **Reopen** when permitted.
- **The summary strip gives Cancelled its own tile.** Open, In progress, Completed and Cancelled each hold a figure, so the four add up to the record count and the cancelled count is never folded into a note.
- **Create and edit** use a dedicated work page: a three-column header (order date, party, due or delivery date, stacking on a phone), then the lines. Wide starts with one ready inline row; a new phone form starts empty, and every item is added through **Add item**, the row sheet and a compact summary card, with **Add & next** adding several in a row. On wide the lines read as one compact flat bordered `.entry-table` (inside `.entry-table-wrap`) with a `--table-head-surface` header band, hairline row dividers, top-aligned cells and a circular trailing remove button per row, plus an **Add item** toolbar below; on a phone they stay summary cards with the row sheet.
- **Delivery address** sits directly under the header whenever the party has saved delivery addresses. Notes sits directly at the bottom of the Order form, after the lines.
- A target reads **about 100 kg**, the same wording the register uses.
- **Detail** is a dedicated page whose heading carries the party name with the order number beneath. Its summary card is labelled **Order target** and leads with that figure, and the status badge follows the figure. Notes and the status reason sit in a full-width block below the fact grid.
- It follows the record detail actions: the next order-level step is the single primary button, **More order actions** holds the rest with **Change history**, per-item **Cancel** buttons use the destructive outline style, and **Delete order** sits alone at the end.
- On the detail page, repeated items keep plain batch cards with the shared fact grid: three columns wide, two for a record holding exactly two or four facts, two below a 36rem form body and two on a phone. (The wide editable form uses `.entry-table` rows instead; see the entry-table rule below.)
- A deleted or missing order opens a not-found state that offers the way back, never a retry.

### Calculator

- One instrument, two hosts. The shared surface draws the expression, result, utility strip, keypad and history card.
- **Full page** on every phone width in every shell and on Android at every width. **Floating panel** on wide web and wide Electron only. Keys, wording and behavior never differ; only sizing does.
- The instrument sits straight on the canvas or panel body with no card, border or rule around the display. The expression takes one fixed 1.4em line, right aligned, scrolling its own start so it always ends on the operator that produced the result.
- The result is the loudest type on the instrument: heading font, weight 500, tabular figures, one line, right aligned, sized by its own glyph widths between one metadata step and a cap of `min(4rem, calc(var(--text-page) * 2.2))` on the page or `clamp(1.875rem, 9.2cqb, 3.75rem)` on the panel. A long figure shrinks instead of pushing the keys down, and an error replaces it in the destructive ink.
- One row one compact control tall under the result holds **Copy**, which takes the primary ink with a tick and **Copied** until the next key, gives a confirmation pulse on success and an error buzz when copying fails, and states its failure plainly, and **History**, which appears once an entry exists with a muted count pill.
- The preview reads `= 1,25,000` in muted tabular section size while an operator waits, and keeps reading the total after percent turns the operand: `200 + 18%` leaves `36` on the display with `= 236` beneath it.
- The keypad is one four-column, five-row grid of full capsules, never squares, each key one row tall and a little wider than it is high, on the display's own edges.
- Four borderless tonal tiers carry four jobs: digits on the elevated card, utilities on the recessed muted fill, operators tinted from the skin's own primary, and **Equals** as the one solid primary key. Every key flashes in its own pressed tone, gives one short haptic tap (a firmer impact for **Equals** and **Clear**), and carries a transparent border that becomes the border ink at high contrast.
- On the page a tape of the last finished lines sits above the display while it has any; history instead covers the keypad and closes with **Back to keypad**. From a 680 pixel page container up, the toggle and the tape step aside for a permanent history column.
- The panel keeps the tape band at two rows, or one inside a panel shorter than 560px of its own block size, and never gives that height back, so finishing a sum never resizes the panel under the pointer.
- **The page** owns the screen edge to edge inside the shell column. The shell keeps the menu circle top-left and centers **Calculator** in the pill-free phone header between the two corner circles, and the top-right glyph cross-fades cleanly in place between the calculator mark and the close mark.
- The panel is a fixed layer inside the safe area, on the overlay radius over the opaque `--popover` surface with a crisp hairline border and no shadow. Its header and canvas read one tone, the title sits centered between two equal cells with no grip icon and no drag bar, and the whole header drags. It paints no outer focus ring when opened, clicked or focused within; only its own controls show the shared keyboard ring. All four corners and all four edges resize it, and it reopens at its remembered size and place, clamped into the current window.
- The page sizes its keys with `min(clamp(58px, 9.2dvh, 80px), calc((100cqi - var(--calc-key-gap) * 3) / 4))`, heavier key numerals (`clamp(26px, calc(var(--text-title) * 1.35), 34px)` digits and `clamp(29px, calc(var(--text-title) * 1.5), 38px)` operators) and compact overrides below 340px width or 700px height (`48px` floor, never scrolling), while the panel scales from its own box with `min(clamp(38px, 8.8cqb, 72px), calc((100cqi - var(--calc-key-gap) * 3) / 4))`, caps every key against the keypad width so four keys always fit one row, and keeps the touch minimum as its floor on a coarse pointer.

[calculator-surface.tsx](src/main/ui/components/calculator-surface.tsx) with [calculator-page.tsx](src/main/ui/components/calculator-page.tsx) and [calculator-panel.tsx](src/main/ui/components/calculator-panel.tsx).

### Weight input

- Every weight field uses `WeightInput`. The visible label names only the measurement (net, gross, tare), and the unit shows inside the field on both layouts.
- A form taking several weights puts one unit switch (accessible name **Weight unit**) at the top of that section instead of one per row, and every weight input under it reads and writes in that unit.
- Switching converts text already typed so the value keeps its magnitude, while calculated nets and the totals bar stay in kilograms. The choice is remembered per company and per form, and saved entries keep storing kilograms.
- **Wide** is one input group with the value and the unit inside the field, at the shared field height and radius.
- **Phone** keeps the same one input group, with the unit beside the value so the field stays one tap target on a narrow screen.
- The field takes the shared plain focus edge, the standard invalid edge with its reason directly beneath it, and the numeric keyboard on a phone. Read-only nets show the same box with muted text and no caret.

[weight-input.tsx](src/main/ui/components/weight-input.tsx).

### Recycle bin

- Same search, filter, sort, automatic loading and dialog language as Orders.
- Every row keeps its **Restore** action from the shared definition.
- The phone facts line leads with the deletion time (**Deleted yesterday**) so the two-line clamp never cuts it, then the record type, the company and the description. Wide deletion and restore-until dates read in full foreground.
- Wide columns share spare width proportionally rather than pinning the record column, and the restore-until text wraps in the card footer under enlarged text.
- One quiet note above the records explains retention once the bin holds a record; the empty bin states the same rule in its empty state alone, and [spec.md](spec.md) owns the retention rule itself.

### Change history

- Masters, orders, packing, job work, and challans all use the **Change history** heading.
- Each shows a record description and the shared version cards with the author, change badges and relative time, with the exact time on hover, long press and keyboard activation.
- The newest version opens by default and older ones open on demand. A record with no saved change shows the shared empty state with one description line and no action.
- Each changed field gets one row: label, the muted struck-through old value, an arrow, and the new value, wrapping when space is tight.
- A creation instead reads one column of new values in the success tint, each pill sized to its own text (`fit-content`) and never wider than its column.
- A blank value reads **Not recorded**, an unweighed weight reads **Weight unknown**, and a checkbox reads **Yes** or **No**.

### Masters

- One route with shared chip tabs: companies, parties, color book, denier and quality, and tare items. The active list lives in the URL, and the tabs wrap wide and scroll in one row on a phone.
- Standard page width and the shared toolbar, with **Filter** on the heading row of a phone and the accessible name **Filter and sort**. The list's scope line sits under its title and count, and shared lists are company-independent.
- A record with no facts shows a stand-in sentence (**Company details not filled in**) in the muted italic note style, on the wide details cell and the phone card alike, so a sentence never reads as recorded data.
- One **Add** action per list. Add, edit and view forms and Change history open as popup dialogs (`DialogContent presentation="form"`) over the visible register: a centered form dialog at form width on wide layouts and a floating bottom sheet island on a phone, with the register staying mounted and visible behind the dialog. A name-only create uses the `/masters` route.
- Related fields pair wide and stack on a phone, long text starts at two rows and resizes only with a pointer, and a failed save shows one error notice above the fields.
- Every trailing more-details row sits in one disclosure group and opens itself when a field inside holds a value or an error. Optional selects offer **Not specified**.

### Packing, Challans and Color recipes

- Persisted workspaces at packing and challans sharing one layout sheet. Business rules, numbering, stock effects and permissions live in [spec.md](spec.md).
- **Rows lead with the action that matters** inside the three-dot menu: challans menus list **Print** and **Print 3 copies** first, and packing menus list **Stickers** first when the entry has a packed box. A register that pins one leading action with `pinnedCount` renders it as a labelled capsule beside the menu.
- The challans header pairs **More challan actions** with **New challan**, holding series settings when saving is allowed and the sales report once a challan is saved.
- **Printed documents** (challan, carton stickers, sales report) follow one print identity and never read app tokens or the screen theme: system text on canvas with a light color scheme, millimetre and point sizes, Arial with a Georgia masthead.
- They use black rules and bold weight instead of fills, because the desktop print window prints no backgrounds, so the challan's column head prints as bold text over a heavy rule. Challan copies are 105 by 148 mm with a dashed cut line; stickers are 96 by 88.5 mm in a 2 by 3 grid.
- A record's name opens a read-first compact detail page following the record detail actions, leading with total net and its box or row count, then one plain card per box or item. Print and change history sit behind more, and deletion is the only trailing action.
- Editing a deleted entry opens the shared not-found state, which names the recycle bin instead of a purge date and offers the way back rather than a retry.
- Each form shows a live totals bar once a row holds a value, as one compact value-first line on a phone rather than a grid of zero cells, stating a below-zero net in words.
- **Packing** groups date, optional customer, optional Order and Job work receive links, lot, shade, denier, tube and box tare above the rows, and remembers the last tube and box tare per company.
- `Lot, shade and denier` stays visible and open at the top by default on new and edited entries. Each box's pool status badge shows on the entry details and links the document holding it, and the details page offers 1-tap handoffs to **Job Work Send** or **Challans** while available boxes remain (status logic and handoff rules in [spec.md](spec.md#packing-challans-and-color-recipes) and [spec.md](spec.md#flexible-processing-job-work-and-matching)).
- Box rows carry no box number, because numbers are assigned on save. The boxes head holds the one unit switch, and a new box starts on the previous box's cones. **Add & next** commits the box and leaves the island open on an empty one.
- **Save & print stickers** sits beside **Save packing**, shown once a non-reject box holds a weight. It saves, closes the form and opens the sticker dialog, so a popup always appears and stickers never print on their own.
- **Challans** put date, type and party in the shared three-column header, and the type's description names the next number, such as **Next: DC1-1 · FY 2026-27**, instead of a read-only field.
- Delivery address sits above the items. An item reads its box number, lot, denier and colour from its stock source, and those rows appear only once a source is picked.
- **Pick packed boxes** appears while unused boxes remain, opening one checklist of a checkbox, the box number and one muted line of lot, denier, cones, gross weight and shade. On wide it is the leading outline pill of the page's top action row, before **Save & print** and **Save challan**; on phone it stays beside add item, so the pinned bottom bar keeps only the save actions. The action counts its ticks and appends one whole-box row per tick alongside direct weight rows (all three challan types and box-sorting rules in [spec.md](spec.md#packing-challans-and-color-recipes) and [spec.md](spec.md#flexible-processing-job-work-and-matching)).
- **Save & print** sits beside **Save challan**, and the saved notice carries print once the server returns the record id.
- **Color recipes** is one simple register of color names, detached from the Color book master. Each record holds only its color name (up to 120 characters), with the shared register toolbar, search and one **Add** action. Changes require Manage masters, and viewing requires View stock or Manage masters (rules in [spec.md](spec.md#packing-challans-and-color-recipes)).

[draft-forms.css](src/main/ui/styles/draft-forms.css) and [screens.css](src/main/ui/styles/screens.css).

### Job Work and Match & Analysis

- **Job Work (`/job-work`):** Reuses the standard register, `WorkPage`, and `RowSheetDialog` pattern with two section chips (`Sent` and `Received`), a box-import checklist or direct weight rows on Send, and Send-versus-Receive matching with an **Already packed for sale** switch and an optional close of linked sends on Receive (rules in [spec.md](spec.md#flexible-processing-job-work-and-matching)).
- Send and receive cards keep the register card hierarchy: the number and job worker lead, the date and financial year sit in the facts line, and the pending or packed badge closes the foot beside the three-dot trigger. Send details show sent against received good and reject with the pending kg, and receive details show good received against reject.
- **Match & Analysis (`/analysis`):** Reuses the standard register, `MetricStrip`, and filterable table/card pattern with three section chips (`Job Worker Balance`, `Order Flow Trace`, `Packing & Godown Match`), an unmatched and exception alert grid, and clickable exception rows (rules in [spec.md](spec.md#flexible-processing-job-work-and-matching)). The Order Flow stages read as one compact six-step strip in kg and cones, stacked two-up on a phone card. Exception alert icon tiles take the status soft fills by tone, and every figure is tabular. [analysis.css](src/main/ui/styles/analysis.css) owns it.

### Devices and approval

- QR and typed-code approval share one outcome, one inline checking line, and the same pending and error states. QR quiet zones stay opaque and high-contrast in every skin.
- **Signed-in sessions** live inside Settings under Access & Safety as the **Connected devices** section (`/settings?section=devices`), whose pane is headed **Signed-in devices** with a short hint. The list keeps the shared section list pattern on the shared colors and dividers with matching loading rows: no search, filters, sort or paging, current session first, and one quiet line when no device is listed.
- Each row pairs the device name (carrying the **This device** badge on the current session) and a meta line reading the platform label and last active time with one three-dot menu button holding **Details** and **Revoke**; Revoke appears only on non-current rows. The **Sign in device** action sits in the section header and opens the QR approval dialog over the Settings window. Each signed-in user approves only their own new device, and the configured owner can also approve a staff member's named QR request (rules in [spec.md](spec.md#staying-signed-in-and-staff-access)).
- **Details** opens the device popup; the list itself carries no inline diagnostics.
- The popup is a responsive dialog capped at 480px, with a 48px platform tile in its header and a body listing the last active time with a tabular exact stamp and the device's own user agent. Its footer puts destructive revoke before an outline **Done**.
- Revoking opens a stacked confirmation under a shared busy guard, so a row Revoke and a popup Revoke never overlap. Closing restores focus to the device's row or the section heading, scoped to the panel so a hidden Settings pane never takes focus.
- **Device approval** opens with **Scan QR code** and **Enter code** in a morphing floating sheet with method, code, review and success steps on a phone. Camera scanning is phone-only, so wide PC web and Desktop skip the method choice and open straight on code entry in a content-sized dialog; **Scan QR code** never appears there.
- Full codes accept paste, uppercase and group into fours, and a scanned request shows the claimed device and account before asking for the last four characters.
- The **QR scanner** is a phone-only full-viewport view with a fixed header and a live stage. Four equal corner marks outline a centered square capped by the 288px frame token, with a 64px feedback band reserved beneath. Only the outside dims, and only the inside decodes.
- The bracket is 4px thick, 36px long, rounded at 14px, over the scanner scrim: an own tone at 66 percent black in both modes, deepening to 78 percent at High and Maximum contrast, so the white brackets keep at least 6.7:1 against it.

### Settings

- **Wide** is a floating window at most 960px wide and 720px tall with at least 24px of viewport clearance, on the overlay radius over a quiet scrim, with the shared circular close. Its left rail stretches the full height of the dialog (`min-block-size: 100%`) beside the scrolling pane.
- Its rail is the main sidebar seen inside Settings, so it uses the sidebar's own row tokens, and selection is kept on hover and press so every skin shows it. The rail groups the sections into three categories: **General** (Appearance and Contrast), **App & Device** (Controls, Updates, and Permissions on Android) and **Access & Safety** (Connected devices and Security).
- A **Search** field sits at the top of the rail. The `/` shortcut focuses it, it matches individual setting parts across every category (filtered by the signed-in user's capability and owner access), and choosing a result jumps straight to that part.
- The right column tops the scrolling pane with a header holding the `Settings / <Section>` breadcrumb, the single section heading and the circular Close button, separated from the pane below by a hairline `--border`.
- Parts and cards across Appearance, Contrast, Controls, Updates, Permissions (Android only), Connected devices and Security stay cleanly divided with the shared hairline divider tokens (`--border`, `--sidebar-border`), never one-off edges.
- Web and desktop keep appearance, contrast, controls, updates, connected devices and security. A shell exposing device permissions adds permissions between updates and connected devices. Settings defaults to appearance and preserves the workspace behind it.
- **Phone** is a full-screen page whose index files the sections as separate rounded cards, one per category under a visible category heading (**General**, **App & Device**, **Access & Safety**, matching the wide rail categories and hiding **Permissions** off Android), each card at the surface radius with hairline row dividers inside it and inset focus rings, with no search field. It scrolls with the page rather than in a pane of its own.
- Every section has one heading, a back-to-settings action and the centered phone header title. Index rows are single-line: the 3-track CSS grid (`var(--icon-size) minmax(0, 1fr) auto`) center-aligns the leading icon, the section heading and the trailing chevron on one row at least `--touch-min` tall, with no description line below the heading. Rows carry no current-value summary on the right side.
- Both layouts share the controls, the saved values and the section query.
- **Appearance tiles** keep the legend flush at `margin: 0` on `.appearance-legend`, and a chosen tile carries a 20px primary check badge inset from its edge with a 2px card halo, so the tick cuts cleanly out of the preview frame.
- The skin and contrast tile grids step from five columns to three at a 34rem pane container, on the pane's own width rather than the viewport.
- **Work roles** take a role name, then all-work-permissions above groups named for the work they unlock. Staff registration happens only in Telegram through `/add_staff`, so there is no in-app Add staff form (rule owned by [spec.md](spec.md#staff-accounts-and-work-permissions)).
- Every checkbox uses plain words, with a muted **N of M selected** count beside the legend, and account and security administration never appears.
- A section list keeps one pattern: a short heading and hint, an optional section action, then one rounded list surface with fine dividers. An empty list keeps the surface with one quiet line.
- On security, **Sign out** sits alone below a fine divider directly under the account row. Connected devices opens as its own section inside Settings under Access & Safety; the recycle bin opens from the sidebar's Manage group, not from Settings.

### Android permissions

- **Guided setup** is a full-height centered column capped at 480px, opened from Settings or on first run.
- Its top bar holds the page back circle and a centered segmented progress bar, whose segments shrink from 40px to 32px at 360 pixels and below, fill with the primary ink and shift to success on completion.
- Each step slides directionally on the morph duration and leads with a 64px medallion on the surface radius, whose glyph scales with the icon step capped at 32px so enlarged text never crowds it.
- Below sit a tabular **Step N of M** eyebrow, a page-size heading focused on each step change, a summary, and a neutral status badge reading **Not allowed yet**, **Allowed**, **Blocked in Android settings** or **Not available on this device**.
- Actions stack full width, primary first, inside a sticky bottom bar on the opaque canvas. Wide layouts center content-sized actions with the primary last.
- A failed check shows the error notice with **Try again** plus a ghost continue, so setup never blocks work. The final summary reads **You're all set** or **Setup complete**.
- **Settings permissions** uses the section list pattern, with an outline **Guided setup** action and rows pairing a 40px concentric icon tile with the title, a live status badge, a summary and one right-aligned three-dot menu button.
- The permission prompt is a responsive dialog capped at 480px: a floating island on a phone and a compact centered popup wide, with the shared system notice header and a stacked footer whose primary action sits on top.
- Its body scrolls independently and falls back to whole-sheet scrolling at a 640px height. A task fallback such as **Type instead** restores focus to its weight field after dismissal.
- Camera access shows one centered panel filling the stage until Android grants access, and a stream still blocked pairs an open-settings action with **Try camera again**.

### Sign-in and downloads

- Signed-out pages share one product identity, one appearance control and restrained panels.
- They lead with the `threads.` wordmark alone (the signed-out `BrandLockup`, set in `--font-brand`, with no icon box and no business name beside it), and the header shares the panel's 448px column.
- **One login screen for everyone.** Owner and staff sign in on the same screen with no Owner versus Staff split: one single-box login that accepts a username, email or phone number, then one code step. Sign-in rules and copy: [spec.md](spec.md#authentication---staff-otps).
- **Phone (below 768 pixels):** the single-box login is primary, with a **Log in via QR** button that reveals the QR code on click.
- **Wide (768 pixels and up, web and Electron):** a split screen shows the QR code already visible beside the single-box login.
- Each step carries one line of context under its heading. Staff read **Use the account your owner set up for you**.
- The code prompt uses neutral copy: **Enter code** and **Code**. User-facing sign-in, code and proof prompts never name Telegram or any delivery service.
- A rejected code stays visible for correction, and the prompt states **It works once and stops working after 5 minutes**.
- The QR wait keeps **Waiting for approval. Keep this page open** visible, and the login code reads at section size in the code font so it can be read aloud.
- An expired session shows one status notice: **Your session ended. Sign in again. Anything you had not saved was not kept.**
- **Downloads** group installer links by platform, two columns wide and one on a phone, with the detected target highlighted and details wrapping as text grows.
- Only published builds are listed, so a platform with no installer is left out. When release information cannot load, one honest notice with **Check again** replaces the cards and never reseeds a second skeleton grid.
- A signed-in unknown route is a centered compact empty state with **Page not found** and **Go home**.
- A page crash uses the same stage with **This page could not open**, one sentence saying saved records are safe, **Try again** and a **Go home** link. This is the one empty state allowed two actions.

### WhatsApp tab

- Which shells and windows carry the tab is a capability rule owned by [spec.md](spec.md) Section 5.1 and Desktop: WhatsApp sharing. WhatsApp opens inside one dedicated work tab in the main Electron window, and the existing strip handles switching, closing and reordering, with no second window.
- **The tab mark is WhatsApp's own current logo**, at the icon step in the same box as other tab icons, keeping its own colors in both modes and never tinted primary when the tab is active.
- **Share on WhatsApp** is an outline loading button beside **Print challan**, wrapping below when tight and hidden on web, Android and any window below 768 pixels. One loading notification is updated in place for pending, success and failure.
- **The in-tab toolbar** is one fixed three-column row on the page canvas with no separate bar fill, exactly as tall as the greatest of the docked-notice height, the control height and the touch minimum.
- The account pill is a full-radius card button with a hairline edge, at most 320px. Its status dot shows the active account's state in color and in shape, and the tooltip and accessible name carry it too.
- **The waiting-challan chip** centers the middle column only when files wait on another account, as an accent capsule with a file icon, a count and the account label, holding a concentric switch button.
- **The canvas frame** is a card-colored frame at the surface radius with a hairline edge. Its size follows only the window, the sidebar and the tab layout, so a notice or menu never resizes or moves WhatsApp.
- **Docked notifications** replace the corner stack while the tab is on screen: the region sits in the toolbar row, right-aligned against reload, at most 480px wide.
- One notice shows at a time at the fixed dock height, with every line cut to one and its full text in the tooltip and the screen-reader announcement. Older notices fold behind the newest, peeking 4px per layer, and only the newest counts down.
- **The attach card** is a card surface inside a transparent view up to 384px wide, sitting 4px from the canvas right edge and 84px above its bottom, which leaves 96px of clearance above WhatsApp's composer while every pixel outside the view stays clickable.
- **Keyboard and motion**: a bidirectional F6 and shift-F6 loop connects the selected tab, the toolbar, WhatsApp, the attach card and the docked notifications.
- Escape in the toolbar or the attach card returns focus to WhatsApp, and the search and settings shortcuts forward from WhatsApp to the business app, while WhatsApp keeps the sidebar shortcut for bold text.

## 5. Review checks

Read this list against the change and report each answer.

- **Bar**: every measure in Section 1 holds for the changed screen, and anything new reuses the surrounding tokens, shapes and families.
- **Widths**: phone at 320, 360 and 767 pixels, the 768 boundary, an intermediate wide width and the widest page, each with a long company name and a safe-area inset.
- **Presentations**: the same page keeps its drafts, its scroll position and its open calculator when the window crosses 768 pixels.
- **Skins**: all five in light and dark, a live System switch, a saved appearance after reload, and High, Maximum and each border contrast step on the changed surface.
- **States**: populated, empty, loading, error, disabled, focused, hovered, selected, dragging and pressed.
- **Text fit**: labels, units, suffixes and action labels inside their bounds at 100 percent and at 150 percent, then recheck a dropdown selection and reopening and the phone-to-wide transition.
- **Shapes**: circular controls equal in both dimensions, with shared radii and accurate concentric insets, no pinched or flared corner, and no off-centre glyph.
- **Edges**: a scroll container clips cleanly with no gradient fade, and a pinned column or header marks a cut edge with a crisp hairline border only.
- **Keyboard**: walk navigation, company switching, search, validation, dialogs, sheets and settings with the keyboard alone, then repeat with a pointer.
- **Parity**: the same behavior and data on web, Electron and Android, with a device check reported separately.
- **Gates**: run the checks that [AGENTS.md](../../AGENTS.md) Section 2.4 requires and report what actually ran.

## 6. Automated contract checks

These suites encode the rules above, so a design change keeps them green.

- **Tokens, type and motion**: `typography.contract.test.ts`, `design-overhaul.contract.test.ts`, `skeleton-contract.test.ts`, `skeleton-styles.contract.test.ts`, `sheet-motion.contract.test.ts` and `sheet-motion-markers.contract.test.ts` guard the type ladder, the tabular and proportional figures, the icon steps, the token-only colors, the forced-colors choices, the skeleton geometry and every curve and duration.
- **Color**: `contrast-settings.spec.ts`, `theme-mode-motion.spec.ts` and `color-motion-consistency.spec.ts` guard the contrast steps, the mode switch and every skin in both modes, and `color-motion-consistency.spec.ts` rejects a hardcoded color outside the token layer.
- **Overlays and structure**: `overlays.spec.ts`, `action-sheet-motion.spec.ts`, `sheet-morph.spec.ts`, `sheet-breakpoint-motion.spec.ts`, `page-heading.spec.ts` and `discard-guard.spec.ts` guard the layering, the sheet travel, the morph threshold, the 768 boundary, the centered phone header title and unsaved-changes protection.
- **Loading**: `no-flicker.spec.ts` and `loading-consistency.spec.ts` guard the first paint and the skeleton parity, and `cold-boot.spec.ts` guards the boot frame against drift.
- **Screens**: `registers.spec.ts`, `orders.spec.ts`, `operation-registers.spec.ts`, `process-overview.spec.ts` and `masters.spec.ts` guard the register chrome, the sort labels and sticky columns, the summary strips, the numeric alignment, the equal-track board behavior and the version cards.
- **Navigation, controls and reach**: `work-tabs.spec.ts`, `work-pages.spec.ts`, `navigation.spec.ts`, `search.spec.ts`, `button-families.spec.ts`, `controls.spec.ts`, `primary-action.spec.ts`, `calculator.spec.ts`, `list-add-row-forced-colors.spec.ts`, `android-permissions.spec.ts`, `toasts.spec.ts` and `text-size.spec.ts` guard the tab geometry, work-page focus order, the drawer and sidebar tooltips, the shortcuts, the control families, the single `--field-focus-w` plain focus edge with no shadow or halo on `[data-slot="input-group"]` and no inner control ring or shadow (plus destructive edge sync and High-contrast, Maximum, Bold and forced-colors coverage), the one primary action, the calculator, forced-colors coverage, the permission steps, the notification stack, the QR scan flow and the text-size ladder.

The Android launch skin sits outside these browser suites: no automated check covers it, and the check on a physical Android phone is listed with the owner-verified device checks in [backlog.md](backlog.md#tidb-launch-work).

A new shared visual rule needs a token and a contract test first.
