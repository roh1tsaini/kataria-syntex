# App design

## 1. Shared design system

One design system serves the shared web, Electron and Android bundle. Width decides the presentation, never the shell: one page renders as a phone layout below 768 pixels and as a wide layout from 768 pixels up.

Three layers, one owner each. Tokens carry geometry, density, type, color, layering and motion. Shared components carry interaction and appearance. Skins change color only. A screen composes those pieces and never invents a style. A targeted change to one screen or control reuses the existing tokens, radii, heights, motion curves and speeds, so no surface drifts from its siblings.

- [globals.css](src/main/ui/globals.css): Semantic colors, geometry, density, type, focus, layering and motion tokens.
- [src/main/ui/components/ui](src/main/ui/components/ui) and [primitives.css](src/main/ui/components/ui/primitives.css): Buttons, fields, pickers, calendars, menus, dialogs, sheets and their shared geometry.
- [shell.css](src/main/ui/components/shell.css), [shell-frame.css](src/main/ui/components/shell-frame.css) and [choice-page.css](src/main/ui/components/choice-page.css): Navigation, page headers, settings, search launcher and option lists.
- [work-tabs.css](src/main/ui/components/work-tabs.css): Wide work tabs, the tab picker and the WhatsApp tab toolbar.
- [screens.css](src/main/ui/styles/screens.css): Metrics, register chrome, tables and operation forms.
- [auth.css](src/main/ui/styles/auth.css), [download.css](src/main/ui/styles/download.css) and [device-approval.css](src/main/ui/styles/device-approval.css): Sign-in, scan approval, Download app and device approval.
- [process-overview.css](src/main/ui/components/process-overview.css): Home lanes.
- [appearance-settings.css](src/main/ui/components/appearance-settings.css), [appearance.ts](src/main/ui/lib/appearance.ts) and [use-theme.ts](src/main/ui/hooks/use-theme.ts): Skins, color mode, text scale, contrast settings and persistence.
- [masters.css](src/main/ui/styles/masters.css): Master lists and detail forms.
- [users.css](src/main/ui/styles/users.css) and [history.css](src/main/ui/styles/history.css): The Users form and created code, and the Logs list.
- [job-work.css](src/main/ui/styles/job-work.css) and [draft-forms.css](src/main/ui/styles/draft-forms.css): Operation forms and the draft forms.
- [record-view.css](src/main/ui/components/record-view.css): The shared record view (figures, facts, sections and tables).
- [pdf-viewer.css](src/main/ui/components/pdf-viewer.css) and [pdf-page.css](src/main/ui/components/pdf-page.css): The PDF viewer and the record view that holds it.
- [android-permissions.css](src/main/ui/components/android-permissions.css): The permission row shared by the Android setup and Settings, and the permission prompt.
- [camera-scanner.css](src/main/ui/styles/camera-scanner.css): Shared live-camera scanner chrome for QR sign-in, device approval and the yarn color scanner.
- [yarn-swatch.css](src/main/ui/components/yarn-swatch.css), [color-recipes.css](src/main/ui/styles/color-recipes.css) and [yarn-scanner.css](src/main/ui/styles/yarn-scanner.css): Color recipe yarn swatch previews, the List and Grid register layouts, the recipe swatch field and the phone-only yarn color scanner.
- [spec.md](spec.md): Business behavior, access rules, save rules and shell capabilities.

### Design quality bar

Every screen, control and change meets these measures, so a review is yes or no answers.

- **Text contrast**: 4.5:1 or more against its own surface, WCAG 2.2 AA.
- **Field edge, focus ring and icon**: 3:1 or more against its neighbours, WCAG 2.2 AA. The field edge is `--input` and the ring is `--ring`.
- **Dividers are not edges**: `--border` and the chrome hairline `--control-border` are quiet visual separators, so neither carries the 3:1 floor.
- **Light status ink on its soft fill**: 5.5:1 or more, and every status ink clears it. The lowest are info at 5.58:1, destructive at 5.72:1 and warning at 5.78:1.
- **Dark status ink on its soft fill**: 6.0:1 or more for all five status inks.
- **Dark muted text**: 7.75:1 or more on the card at 100% contrast, rising with every step.
- **APCA readability target**: design intent alongside those measured floors, Lc -68 or darker for muted text on a dark card.
- **Dark card step over the canvas**: 1.15:1 or more.
- **Dark popover step over the canvas**: 1.25:1 or more.
- **Scanner scrim against white brackets**: 6.7:1 or more in both modes.
- **Selection cue**: Always a shape, fill or check plus color, never color alone, and always a system highlight under forced colors.
- **Press feedback**: Fill and border color only. A pressed control never changes its layout or size.

- **Selection is never color-only.** Active chips, filter pills, tabs, segmented controls and the appearance tiles use a filled primary capsule or an explicit outline, check mark or raised thumb beside the color change, and each restates its state with system highlight colors under forced colors. An active chip's count sits in a pill of the chip's two colors swapped (`--primary-foreground` fill, `--primary` ink), so the figure reads as clearly as the label.
- **Light mode stays flat.** A neutral grey canvas (`#f5f5f7`) pairs with white cards and a quiet hairline. A resting surface keeps that border and no shadow at all: surfaces and controls separate by their tonal fill, their hairline border and, over the page, a scrim. Raised contrast steps the edges up sharply instead.
- **Dark mode is black and shades of black.** The sidebar and phone header are pure black, the page is `#0a0a0b`, cards lift to `#1b1b1d` (1.15:1 or more over the page) and menus and sheets to `#232325` (1.25:1 or more). No surface carries a hue: the accent appears only on actions, selection, links and focus. The lighter fill alone makes a raised layer read as lifted, and the dialog scrim is the strong 72 percent step.
- **Surfaces are always solid and opaque.** Every surface paints an opaque fill (`--sidebar`, `--background`, `--card` or `--popover`) with a crisp `--border` hairline where its edge needs one. No surface uses translucency or backdrop blur, so menus, popovers and sticky bars never let page text smear through a label. Scroll-edge fades belong strictly to scrolling containers ([Scroll edges](#scroll-edges)). The phone header sits on opaque `--sidebar` chrome above a `--background` page sheet with a `--border` top hairline and rounded top corners (placement in Section 2.0). Both fills stay unchanged at every scroll offset.
- **Data stays selectable.** Page, card and table text can be selected and copied. A notice is the exception: its text cannot be selected, because the notice lets a tap through to the control beneath it, and only its own action buttons take the pointer. Only chrome refuses a selection: `button`, `[role="button"]`, `[role="tab"]`, `[role="menuitem"]`, `[role="option"]`, `summary`, `.ui-button` and `kbd`. A field accepts a selection only where it is readable.
- **Feedback is tactile, never structural.** Interactive controls (buttons, sidebar items, calculator keys, slider thumbs) communicate a press through state fill and border colors only: no shrink or scale press animation.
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
    W3 --> W4["Attached calculator column"]
    W4 --> W5["Dialogs"]
    W5 --> W6["Popovers"]
    W6 --> W7["Toasts"]
  end
```

### Rohit's standing rules

Rohit raised each of these as a problem. Check every one before a screen change ships; the linked section owns the details.

**Loading and movement** ([Register loading](#register-loading))

- Nothing already on screen moves when data arrives. Room is kept for every count, total, note and button from the first paint.
- Every loading frame is the real screen: its own headings, labels, buttons, columns and card shape, on phone and on wide. Plain grey blocks are never used in place of a row.
- A page is never blank while it waits, and never says "nothing here" or "choose a company" until it knows.
- A list that was empty last time waits as an empty list.
- The page, its menu row and its tab change in the same frame. The old page never stands under the new heading, not even for one frame.
- A loading frame knows where it is: the open tab, list, view and form, and what this person may do. It never draws the default and then corrects it.
- Another tab or list never shows the old one's rows. A search, a filter or a sort keeps the rows until the new ones are in.
- What the app already knows is on screen at once. A record opened from a list never waits for what the list shows.
- Zero and "nothing here" are answers. A list that failed to load shows neither.
- Nothing plays an entrance because it mounted. A page, a card, a notice and a chip are simply there.
- On a PC the three dots are never in a circle. A row shows plain dots, and a square highlight on hover.
- Columns stand still: the loading table and the real one share one set of widths.
- A popup and the dimming behind it appear in the same frame. Popups never flash, resize or scale open.
- What lies behind a popup stays in view, dimmed. Opening a popup never blanks the screen under it, WhatsApp included.

**Phone keyboard and lag** ([Soft keyboard](#soft-keyboard))

- Nothing on a phone lays the page out on every frame of a movement. A sheet, a drawer, a bar and the page itself move with transforms only.
- The keyboard moves the page once, in one direction, together with the keys. A page behind a sheet stands still.
- A list never jumps from one side of its field to the other, and never hides behind the keyboard.
- While someone types, the form gets the room: the bottom bar keeps its main button only.

**Windows on a PC** ([Windows and pages](#windows-and-pages))

- Short work opens as a popup window over the page it came from, never as a separate page: settings, a record, a small form. Only wide entry work with a table takes the whole page. A phone is different and uses the whole screen.

**Words and headings** ([Density and type](#22-density-and-type))

- Say a thing once. A heading, the line under it, the rows and the button never repeat each other's words.
- One clean heading, then one short line only when it adds a rule or a consequence.
- Headings of one rank look the same on every screen. Groups are split with a heading, a divider or separate rows, never run together in a paragraph.
- Names are simple, everyday words. A theme is called Blue, not after a city.
- The same action has the same name everywhere.
- A notification is one short heading that says what happened, with no full stop, and one line under it only when it adds the reason or the next step. Both start on the same left edge ([Notifications](#33-notifications)).
- The app's own words cannot be selected: labels, chips, headings, buttons and lists never turn blue on a drag or Select all. Only text being typed, the values on an opened record, a sign-in code and an error's details can be copied.
- A choice shows in one place. A chosen chip never adds a filter tag or a menu entry for the same thing.
- Nothing is created without asking for its name. Adding and renaming use the same form.

**Color** ([Named skins and color modes](#31-named-skins-and-color-modes))

- Dark mode is black and shades of black, never tinted by the theme.
- In light mode the sidebar and split panels carry a soft shade of the theme, never plain grey.
- One theme and one Contrast setting drive every color together, so text, edges and states stay readable in every combination.

**Tables** ([Challan rows and foot](#challan-rows-and-foot))

- Every record has a view, not only a form. A view shows its details in straight columns and its lists as one neat table, and says nothing twice ([Record views](#record-views)).
- A table has one set of columns. Every heading, field and figure in it starts and ends on them, on every row, and a heading stands directly above what it names.
- Different things stand apart. Two lots are two cards with space between them, never one long table.
- Clean and simple wins. One line where one is enough, no tinted bands inside a card, and nothing drawn as a field that cannot be typed in.

**Page structure** ([Register chrome](#register-chrome))

- Every list page is built like Masters: chips first, then one line with search, filters, sort and the main button, then the count, then the list. No page has its own order.

**Layout and controls** ([Settings](#settings), [Sign-in](#sign-in))

- A notification never covers a tab, Save or a page's main button on a PC. It is full size, never slimmed to fit a gap.
- Every notification is its own card, a repeated one too. It never shows a count like ×4. Only the newest shows; the rest tuck behind it and open on hover. Its close is a small circle on the card's top right corner.
- The phone menu has gentle corners, the same as fields and cards. Its rows are never full pills. Only Settings and Search at the bottom are fully round, like the other floating buttons.
- The phone menu slides over the page and takes about 85 percent of the width. The page behind it never moves, shrinks or becomes a card.
- In the phone menu the name and company stay at the top, Settings and Search stay at the bottom, and only the pages between them scroll.
- On and off is always the shared switch, and a value in steps is always minus, value, plus.
- Icons come from one family at one size and stroke. Refresh, reload and try again are always the single clockwise arrow a browser uses (`RotateCw`), and undo is the counter-clockwise one.
- A count never sits on a shade of its own background. A number on a colored chip gets a light pill with colored ink, so it is read at a glance.
- The wide Masters lists fill the page width, like every other register. Never shrink or center them to fit their words.
- A focus ring is always whole: no mask, card or page edge cuts part of it off.
- A row that can be chosen highlights as one whole row, never as a box inside the row.
- A line that splits a menu has the same room above and below it as the menu has at its edge. Every menu uses the one shared line (`.ui-menu-divider`), so a right-click menu and a three-dot menu look the same.
- The sign-in buttons sit at the bottom of the phone screen.
- A popup has one Close button, and cards keep their outline.
- A fix covers every screen with the same problem, not only the one in the report.

## 2. Geometry and layout

### 2.0 Two presentations

One bundle, one route tree and one component set serve both form factors. Only CSS and one media-list hook decide which presentation paints, so a page crossing 768 pixels keeps its mount, its drafts and its scroll position. The shell keys deliberately exclude the form factor.

| Token            | Phone, below 768 pixels                                | Wide, 768 pixels and up                                         |
| ---------------- | ------------------------------------------------------ | --------------------------------------------------------------- |
| `--gutter`       | 18px                                                   | 28px                                                            |
| `--page-top-gap` | 18px                                                   | 56px                                                            |
| `--app-bar-h`    | 68px                                                   | 56px, or 48px once work tabs are present                        |
| `--touch-min`    | 44px at 100 percent text, 55px at 125                  | 32px                                                            |
| `--control-h`    | 44px at 100 percent text, 55px at 125                  | 36px                                                            |
| `--text-page`    | 28px                                                   | 30px                                                            |
| Navigation       | Sliding drawer, floating circles, bottom sheet islands | Persistent sidebar track, work tab bar, sticky top page actions |

| Content width   | Token                     | Value  | Used by                      |
| --------------- | ------------------------- | ------ | ---------------------------- |
| Auth card       | `--content-max-auth`      | 448px  | Phone sign-in, scan approval |
| Wide auth card  | `--content-max-auth-wide` | 880px  | Wide sign-in                 |
| Download app    | `--content-max-download`  | 640px  | Download app page            |
| Form page       | `--content-max-form`      | 720px  | Phone and Settings forms     |
| Compact page    | `--content-max-compact`   | 800px  | Error and notice pages       |
| Standard page   | `--content-max`           | 1120px | Registers and detail pages   |
| Wide page       | `--content-max-wide`      | 1480px | Multi-column pages           |
| Form window     | `--form-dialog-w`         | 780px  | Every PC work window         |
| Compact dialog  | `--form-dialog-w`         | 32rem  | Short master forms           |
| Search launcher | `--palette-w`             | 640px  | Wide command palette         |

- **The phone menu is one panel that slides over the page from the left** (`--phone-nav-w`: about 85 percent of the width, never wider than 360px), the full height of the window, on the `--sidebar` tone, with `--radius-surface` corners on its right side and one `--sidebar-border` hairline on that edge. The page under it never moves, shrinks, rounds or turns into a card. Only the shared overlay scrim dims it.
- **Three parts, and only the middle scrolls.** Pinned at the top: the `threads.` wordmark on the page header's own line, then the company button (with a 32px square-rounded mark, the name, the signed-in person and role, and a chevron). The middle holds the **Workspace** and **Manage** pages under small headings with `--space-5` between groups (48px rows with 22px icons, the current page in the app's selected fill), and its cut edges soften through the shared [scroll edges](#scroll-edges). Pinned at the bottom: the **Settings** circle, then the **Search** capsule filling the rest, round like the phone's other floating buttons. The company button and the page rows share `--radius-control`, the corner a field has. There are no boxes around groups and no dividers.
- **Motion.** The panel slides in on the drawer step and out on the shorter exit step, both on `--ease-drawer`. While it arrives, the company pill and each group of pages settle from 12px further left with a short fade, one `--stagger-item` after another, so the menu opens in one soft wave. It leaves as one piece. The scrim fades with the panel. Reduced motion cuts straight to the open or closed state.
- **The slide must stay cheap for a phone.** Only the panel's transform, the scrim's opacity and the arriving groups' transform and opacity move. The page column takes no transform, radius, shadow or layer for the menu.
- **Shared menu alignment.** Shared custom properties on `.shell-nav-drawer` keep two outer rails (`--gutter`, with left safe-area inset on the start rail), one icon center axis (company mark, every row icon and the Search icon) and one text start axis (company name, person line, every row label and **Search**). The wordmark and section headings start at the row icons' leading edge.
- **Swipe right anywhere on the page.** A clear sideways swipe to the right opens the menu wherever it starts, and the panel follows the finger from the edge. Taps, vertical scrolling, text fields, a page that shows **Back**, and a strip that is already scrolled sideways keep their own job.
- **Closing.** Tapping the dimmed page, swiping the panel left, Back and Escape close the menu. A **Close navigation** button exists for screen readers only.
- **Wide Settings footer.** Keep the full-width Settings row unchanged.

- The panel and the scrim follow the finger one to one during a swipe, then finish on the drawer step.
- **Wide two-sided shell.** The wide app is two flat sides with one `--border-w` hairline between them: the full-height sidebar in `--sidebar`, and the work side (work tabs and page) in `--background`, which takes the `--card` white in light themes. The sides fill the window edge to edge. Never float, inset, round or frame either side. The direct work area container (`.app-shell-col > .shell-workspace` when tabbed, or `.app-shell-col > .shell-scroll` when non-tabbed) carries the one `--border` line under the tabs; without a top bar and with the sidebar open, it runs to the window's top edge with no line.
- **Page top gap.** Every wide page opens with `--page-top-gap` (56px, twice the wide gutter) between the work area's top edge and its first content, with or without work tabs. Phone keeps the 18px gutter.
- **Phone page column.** Keep the full-height sliding column. Closed, put the header on the outer `--sidebar` chrome, followed directly by `.app-shell-col > .shell-scroll` as a full-width `--background` sheet with `--radius-overlay` top corners, square bottom corners and a crisp `--border` top hairline. Keep the header in column flow so scrolling never paints a divider behind it.
- **Open and closed sidebar.** Open, the wordmark, Search, toggle, Company, navigation and footer share one flat `--sidebar` side. Closed, only the part below the top row narrows to the icon rail; the top row takes the work side's fill and joins the tabs as one header with one line beneath it.
- **Sidebar geometry.** Rows keep their leading edge on the top row's 12px wordmark axis. The sidebar has no shadow, blur, gradient, outer gap or corner radius. Keep navigation scrolling and row hover and active states working.
- **Sidebar keyboard order.** Search, Calculator, toggle, Company, then the navigation rows and Settings, matching the top-to-bottom visual layout in the sidebar. The closed rail keeps the same order.
- The first work tab starts 6px in from the end of the sidebar's top row in both states. The strip ends 6px before the native window controls.
- **Desktop caption controls (Windows and Linux).** Keep the native caption hit slots at the top-right edge: three `--wc-btn-w` slots wide and `--wc-btn-h` tall (48px beside the wide tabbed bar, 56px on a coarse primary pointer, never below the touch minimum). Paint no fill at rest; muted glyphs sit in a `16px` rounded-stroke family inside an inset pill `--space-1` clear of each slot edge, one control tall and on `--radius-control` corners. Hover and press fill the pill with `--wc-hover` and `--wc-active`; the close pill uses the native red `--wc-close-hover` and `--wc-close-active` with white ink, matching the close button's red corner. Hover exists only under `@media (hover: hover)`. The keyboard ring sits on the pill at `--focus-outline-w` and `--ring`, and forced colors use system `Highlight` and `HighlightText`. macOS keeps its native hidden-inset traffic lights.
- The wide sidebar is 252px open. Closing narrows the part below the top row to a 61px icon rail (69px on a coarse primary pointer), divider included, and the page's left edge travels with it, so the two sides always touch. The top row tightens to `--sidebar-closed-w`: the wordmark stays put while Search, the toggle and the work tabs move in beside it with even gaps. Everything travels together on the navigation duration and the surface curve, and reduced motion swaps both states instantly.
- **Wide wordmark row.** `.shell-sidebar-top` keeps `.shell-brand-row` at `--shell-brand-row-h`. Show `threads.` in `--font-brand` at `--text-brand` (`24px`) on its start edge in both open and closed states; the wordmark never hides or weaves on wide layouts. With work tabs the row is 48px (56px on a coarse primary pointer) with centered 36px (44px coarse) controls.
- **Wide sidebar toggle and Search.** Keep one 36px square-rounded toggle and one matching 36px Search icon button with `--radius-control` corners at the wordmark row's right end (Search left of the toggle with a 4px gap). Closing the sidebar moves both in beside the wordmark; the toggle swaps its glyph and label between **Close sidebar** and **Open sidebar**.
- **Wide company row.** Keep `.shell-company-row` mounted at the top of `.shell-sidebar-content`. Show the full company pill while the sidebar is open and the compact 26px mark in a 36px square button while it is closed, with the same accessible name and a right-placed tooltip. Company selection stays in this top row and never moves to the footer; Settings remains in the footer.
- **Update row.** One plain row at the top of the wide sidebar footer, only while an update downloads or is ready. It takes the navigation rows' size and axis with an icon and one short label: muted **Updating 42%**, then `--primary` **Restart to update** (web: **Reload to update**, macOS: **Download update**). No card, title, version, progress bar or note. The closed rail shows the icon with a right-placed tooltip. Phone menus and the Android app never show it. A failed check shows nothing here and stays in Settings.
- **Wide sidebar rows.** Keep navigation rows left-aligned at 36px (44px coarse) with 14px text, `--radius-control` corners and the section headings visible; separate groups with the 20px `--space-5` gap. Closed, the rows narrow to 36px (44px coarse) icon buttons centered on the rail's axis, their labels clipped and transparent while their accessible names and right-placed tooltips stay live, and the section headings collapse into quiet dividers. Keep Settings in the footer, and use `useTooltip`, never native `title`, on every shell icon control.
- **The wordmark.** Use only `threads.` as the brand wordmark, with no separate logo mark: all lowercase with a period, in `--font-brand` at weight 700. The wide sidebar always paints the full mark. The phone menu shows it in its top row.
- **Wordmark presentation.** Always paint full `threads.` in the wide sidebar, the phone menu and signed-out lockups.
- **App name.** Every UI label, page and window title, launcher label, notification and message names the app `threads.` (all lowercase with a trailing period), never `Threads` or `threads` without the dot. Never follow the name with a second period at sentence end. Filesystem, installer and release artifact filenames omit the trailing dot.
- **Wide sidebar row metrics.** Rows are 36px (44px coarse) with `--radius-control` corners and 14px `--text-sm`, weight 500 in resting, hover and active states. Section labels are 12px muted `--text-xs`.
- **Wide sidebar control metrics.** The quiet Search and sidebar toggle buttons are both 36px (44px coarse) with `--radius-control` corners. Company is 36px with 14px weight 600 text and a 26px mark; its corners are the shared `--radius-control` with an `--shape-md` mark, matching the nav rows. Closed, the company mark sits in a 36px (44px coarse) square button centered on the rail's axis. A hairline divider sits below the company row, above the navigation.
- **Wide Settings rail.** Match the sidebar with 38px rows, `--radius-control` corners and 14px text.

- **Phone header controls.** Use opaque `--navigation-control-surface` with a `--navigation-control-border` hairline, following the solid-surface rule in Section 1. Keep the active page or **Calculator** title visible and centered (`align-self: center`) between the two corner circles with a `10px` gap on each side. Use `--text-section` weight 600 and `--tracking-page`, without a pill, border or fill; truncate long titles to one line.
- **Phone page sheet.** Keep the header in column flow above `.shell-scroll`, never over page content. Give the sheet the remaining height, opaque `--background`, vertical scrolling, `--radius-overlay` top corners, square bottom corners and a crisp `--border` top hairline (`CanvasText` under forced colors). Its mounted header backdrop stays transparent with no bottom divider, blur, mask or fade at every scroll offset; scrolled content inside `.shell-scroll` uses the shared overlay fade ([Scroll edges](#scroll-edges)).

- **One box for every floating control.** Every phone floating control is one `--control-h` box following text size: `max(44px, calc(44px * var(--text-scale)))`. It is 44px at 100 percent text and 55px at the largest 125 percent. A 44px-class circle keeps its glyph at the same share of that box at every step.
- **Shared control heights.** Apply the same rule to `--touch-min` and `--control-h-sm`; wide values stay 36 and 32px. Cover navigation, Back, Calculator, Filter / Sort, the More circle, drawer Search and Settings, the Search pill and Close circle and the floating action in expanded or folded form. None reads `--control-h-lg`, and none adds a half-step offset to match a taller neighbour.

- **Top line.** The page's Menu circle sits at `(18, 12)` on a 390 by 844 phone with the top safe area at zero, from the one `--shell-header-padding-top` and `--shell-header-padding-inline-start` set on `:root`. It is fixed inside the page column, so it leaves and returns with the card.
- **Bottom line.** Place Filter / Sort, the More circle and the primary action at `bottom: calc(var(--space-group) + var(--safe-area-inset-bottom))` with `max(var(--gutter), var(--safe-area-inset-left or -right))`. Their outer and bottom edges share the same pixels at 100 and 125 percent text. Pages with no floating control (such as Settings) keep only their normal bottom padding instead of reserving floating-control clearance.
- **Filter / Sort rail.** Put the circle at the bottom-left rail only when that register mounts one. Reserve `--fab-max-w` for that circle and one `--space-inline` gap when `data-filter-action="true"`.
- **More circle.** On a phone page with a floating primary action, the page's More menu leaves the header and becomes one `--control-h` circle in `.mobile-primary-action-host`, one `--space-inline` (`8px`) left of the capsule's live left edge (`--more-fab-right`, measured by `useMoreFabOffset`). It folds with the capsule: when the capsule folds to its icon circle, More stays one gap left of that circle. Reserve `--fab-max-w` for one circle and one `--space-inline` gap when `data-more-action="true"` (the shell sets it from the host's child list, covering the real menu and the boot frame), and for both circles and two `--space-inline` gaps when both `data-filter-action="true"` and `data-more-action="true"`. A capsule whose full label cannot fit beside the circles folds to its icon circle instead of overlapping them.
- **Drawer bottom bar alignment.** The Settings circle sits on the left rail (`max(var(--gutter), var(--safe-area-inset-left))`) and the Search capsule fills to the right rail (`--gutter`), both `--control-h` tall with one `--space-2-5` gap and the same `--card` fill and `--sidebar-border` hairline. Bottom padding `calc(var(--space-group) + var(--safe-area-inset-bottom))` lines their bottom edges up with the page's floating bottom controls. Phone Search lives only in this bar (plus the keyboard shortcut), uses the utility-view fade-and-drop motion with no morph target, and returns focus to the page's Menu circle on close. Settings keeps its active-page state. Focus walks company, pages, Settings, Search, Close navigation.
- **They travel with the page.** Both bottom hosts are the last children of the page column, in keyboard Tab order: header circles, page, Filter / Sort circle, More circle, primary action. The column fills the window and keeps its own layer, so `position: fixed` places them on the window and the slide carries them.
- **The bottom controls step aside for work.** Filter / Sort hides while the page shows its own action row (`.work-page-actions`). The More circle hides with the primary action on the Search page (`data-search-open="true"`) and on the Calculator page (`data-calculator-page-open="true"`), on the same exit curve and with the same reduced-motion cut.
- **Phone floating action fold.** On a phone page whose content overflows by more than 72px, more than 24px of downward scroll while `scrollTop > 48px` folds the floating primary action into a `--control-h` circle on the same bottom-right anchor, with the More circle staying one gap to its left; a pause keeps the current shape. It returns to its capsule on more than 16px of upward scroll, at `scrollTop <= 24px`, on a non-scrollable page, on a route, workspace or company change, and while keyboard focus is visible on the action. Width, gap and inline padding travel on `--duration-morph-open` with `--ease-morph`; the label clears on `--duration-fast` with `--ease-out` and `--duration-morph-exit` with `--ease-morph`. The folded state stays under reduced motion, where the swap is instant.
- **Phone work-page action bars.** Fill the visible area below the shell top chrome even on a page shorter than the window. Let the body take the remaining line and hold the bottom bar at its end, so no empty canvas sits beneath it. Reserve `scroll-padding-bottom` above `.work-page-actions`, including `--keyboard-inset` and safe area through `PhoneWorkActionsSync`, so scrolling or tabbing to **Remarks** or **Steps** clears the sticky bar even on a cold mount.
- **Wide work-page action bars.** Put Back, the heading and non-destructive page actions in one parallel sticky top row with no bottom action bar. Set `scroll-padding-top` from the measured sticky heading height so focused or scrolled content stays below it.

### Windows and pages

| Work                                                                 | PC                                   | Phone         |
| -------------------------------------------------------------------- | ------------------------------------ | ------------- |
| Settings and setup: Settings, Order settings, Challan settings       | Window                               | Whole screen  |
| A record to read: order, challan, job work, master, recipe, user     | Window, or a full page when expanded | Whole screen  |
| A small form: new or edit order, user, master, color recipe          | Window                               | Whole screen  |
| Entry work with a table of rows: challan and job work                | Whole page                           | Whole screen  |
| A quick question or one or two fields: return, assign a lot, confirm | Small popup                          | Bottom island |

- **The rule is built in.** `WorkPage` with `form` or `compact` width is a window on a PC, and `standard` or `wide` is a page. `useWorkPresentation` in [work-layer-context.ts](src/main/ui/lib/work-layer-context.ts) decides it once for the task and its loading frame, so a new screen only picks its width.
- **The page stays in view.** `WorkLayerStack` ([work-layer-stack.tsx](src/main/ui/components/work-layer-stack.tsx)) keeps what a window opened over painted, dimmed and still at its own scroll place. Only a whole-page task hides it.
- **One frame.** `WorkWindow` ([work-window.tsx](src/main/ui/components/work-window.tsx)) uses the master form window: `--form-dialog-w` wide, only as tall as its content up to 48rem, a header with the title and one line under it, a scrolling body and a footer with the actions at the right. Settings and an order keep their larger Settings-style window.
- **One window at a time.** A task opened from a window takes its place, and its header then shows Back at the left in place of the Close circle. Escape and a click outside do the same as that one control. Unsaved changes ask first, and a running save holds the window open.
- **Expand and collapse.** A record to read has **Expand to full page** (`Maximize2`) beside Close. The page keeps the tabs and the sidebar in reach, takes the `standard` width with its actions on the top row, and ends that row with **Collapse to window** (`Minimize2`). Back still returns to the list. A record always opens as a window. Only a view has this (`view` on `WorkPage`): forms, settings, errors and phones do not.
- **It changes size as one surface.** `morphViewSize` ([view-size-morph.ts](src/main/ui/lib/view-size-morph.ts)) hands the window and the page to the browser's view transition: the surface grows or shrinks over `--duration-navigation` on `--ease-surface` while the scrim fades with it. The new content is solid from the first frame and the old one clears off it in `--duration-morph-exit`. Both keep their own size, so text is never stretched or mixed, and focus stays on the same button. Reduced motion switches at once.
- **Focus returns** to the button or row that opened the window.

### Responsive breakpoints and containers

Two width bands and one pointer policy carry the layout. Everything else is a container query on the piece that actually needs to reflow.

| Query                                       | Files                                                                         | What it changes                                                                                                                                    |
| ------------------------------------------- | ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Width below 768 pixels                      | `globals.css`, `shell.css`, `screens.css`                                     | Phone tokens, drawer navigation, floating circles, sheet islands, bottom bars, single-column recipes                                               |
| Width 768 pixels and up                     | `globals.css`, `shell.css`, `work-tabs.css`, `job-work.css`                   | Wide tokens, sidebar track, work tab bar, sticky top page-action row, table layout, `.entry-table` editable row tables                             |
| Width below 480 pixels                      | `draft-forms.css`                                                             | The draft pair grid drops to one column at enlarged text                                                                                           |
| Width 360 pixels and below                  | `primitives.css`, `job-work.css`, `draft-forms.css`, `device-info-dialog.css` | Compact phone stack, full-width dialog footers, one-column receipt and draft grids                                                                 |
| Width 30rem and up                          | `error-boundary.css`                                                          | The crash state puts its two actions side by side                                                                                                  |
| `pointer: coarse`                           | `globals.css`                                                                 | 44px touch minimum, control heights take it, wide sidebar rows and the Settings rail take 44px, the work tab bar grows to 56px, calendar days grow |
| `@container register-table` 62rem and 64rem | `job-work.css`, `screens.css`                                                 | Two-line record and secondary clamp, single-line dates and status badges, owner column reveal, tighter widths                                      |
| `@container register-tools` 34rem           | `screens.css`                                                                 | The register search takes a full row above the sort control                                                                                        |
| `@container register-tools` 48rem           | `screens.css`                                                                 | The sort control reserves its longest label's width; below it the sort takes its natural width so the search keeps its placeholder on one row      |
| `@container receipt-card` 18rem and 19rem   | `screens.css`                                                                 | The receipt summary stacks its quantity under the title and its actions take a full row                                                            |
| `@container settings-pane` 34rem            | `settings-group.css`, `appearance-settings.css`                               | A wide setting control takes the line below its label                                                                                              |
| `@container work-page` 36rem                | `masters.css`, `job-work.css`, `draft-forms.css`                              | Field grids drop from three columns to two and then one                                                                                            |
| `@container` anonymous, 290px and 12em      | `choice-page.css`                                                             | Option rows lose their arrow, then their lead icon                                                                                                 |
| `@container date-picker` 294px and 17em     | `primitives.css`                                                              | The calendar heading shortens and the shortcut row stacks                                                                                          |

The touch policy in one line: touch-enlarged 44px sizing applies on phone widths (below 768 pixels) and wherever the primary pointer is coarse (`pointer: coarse`), so touch-only tablets keep 44px targets while mouse-primary PCs and laptops, including touchscreen laptops with a fine primary pointer, stay on the crisp PC desktop sizes and keep keyboard shortcut hints. A control inside a field keeps the touch minimum without changing the field's own height.

### Wide work tabs

Chrome-style work tabs appear on wide web and wide Electron only. Phone layouts and every Android width keep single-page navigation with no strip.

- **Placement and divider.** The tab bar is the top of the work side and shares its `--background` fill, with 6px top, bottom and start padding on every pointer. The page's own top line divides the tabs from the page. Inactive tabs hover with `--sidebar-hover` and separate with `--sidebar-border` hairlines, the active tab takes the same `--sidebar-active` tint as the active sidebar row, and the `+` control stays quiet until hover.
- **One frame.** Opening a page in a new tab is one change: the page, the tab at its full width, its tint, the sidebar row and the closed menu all arrive in the same frame. A tab never grows or fades in, and the tint of the current tab and row never eases; only a hover does. A closing tab folds away in the strip while the page beside it is already there.
- **Bar height.** The work tab bar is 48px on fine-pointer wide layouts and 56px on a coarse primary pointer. Without tabs the wide bar stays 56px. While tabs are present the app bar takes that height, so the bar and the page heading share one row.
- **Tab height.** A tab is 36px tall on a fine-pointer wide layout with `--radius-control` corners, and 44px on a coarse primary pointer. Tabs stay shorter than the bar and never stretch to fill it.
- **Typography and weight.** Tabs read at 14px (`--text-sm`) matching the wide sidebar, at weight 500 in the resting, hover and active states. The active tab is carried by its tint, ink and accent icon, never by a heavier weight or a shadow.
- **Width and separators.** A slot is at most 200px and at least 128px on a fine pointer, 160px on a coarse primary pointer, with 6px between slots. Quiet 1px by 16px vertical hairlines sit between adjacent inactive tabs and hide beside active, hovered or dragged tabs. The tab cap is measured, not fixed: the bar divides its free space by the minimum slot plus the gap, and the add control disables itself at the limit.
- **Drag reorder.** A 5px mouse move starts a drag; a touch press needs 300ms or 8px. The dragged tab lifts with scale and a stronger border, the neighbours shift over 150ms, and an edge hold auto-scrolls at 48px from the edge.
- **Close.** On a fine pointer, a 24px square-rounded button with a concentric corner, a 14px glyph and equal 5px insets, hidden on inactive tabs until hover or focus; on a coarse primary pointer, a 44px target with a 16px glyph. The active tab always shows it.
- **Add control.** The `+` button is 36px with `--radius-control` corners on a fine pointer and 44px on a coarse primary pointer.
- **Switch while working.** Selecting, opening, reordering and closing work tabs stay available while a task page or form is open. A hidden tab keeps its route, task layers, scroll and in-progress form edits, and switching never turns the task into a blocking overlay. Phone with no tabs keeps the single-page blocking behaviour.
- **Unsaved close.** Closing a tab with unsaved work first selects that tab and shows a warning that its changes will be discarded. Cancel keeps the tab active with its draft, and Close tab discards it and moves to the neighbour. Pending or uncertain saves and open modal dialogs still block tab changes.
- **One editor per record.** Editing an existing record already open for editing in another tab returns to that tab instead of opening a second editor. Separate new blank forms and different records stay allowed in separate tabs.
- **Settings and retained workspace.** Settings opens over the retained wide tab workspace, keeps the active tab and task layers, and closing returns to the same page and draft. The retained workspace is inert while Settings covers it.
- **Focus.** A work tab pane is not a tab stop: focus moves from the tab strip straight into the page's own controls, so the work area never draws a focus ring around the whole page. Only the WhatsApp canvas pane takes keyboard focus through the F6 loop and keeps its inside ring.
- **WhatsApp tab.** Its own toolbar height rule lives in Section 4 WhatsApp tab, so the tab row here names no height of its own.

### Soft keyboard

The app window stays edge to edge under the soft keyboard, and every bottom-pinned surface sits on the keyboard's top edge instead of being covered or lifted twice. The window, viewport and measurement settings behind that are owned by [spec.md](spec.md) Section 5.1.

- **Laid out once, then moved.** The host tells the keyboard's end height once per opening or closing. The page takes its end layout in that one step, and the page and its bottom bar then glide there with `translate` over `--duration-keyboard` (285ms) on `--ease-keyboard`, Android's own keyboard timing. No layout, padding or root variable changes on a frame of the movement. An interrupted glide continues from where it visibly is, and reduced motion skips it.
- **One token**: `--keyboard-inset`, a registered length at 0 by default. The same state sets `data-keyboard-open="true"` on the root while the keyboard is open, even at a zero inset, and drops the bottom safe area to 0 there.
- **Whose keyboard it is.** While a sheet or popup holds the caret, the page behind it keeps its resting layout and does not move. Only the sheet lifts.
- **The bottom bar while typing** shows its main button alone, so the form keeps the room. The other buttons return with the keyboard closed.
- **A list that hangs from a field** opens below it and stays there. The page first moves the field up far enough for the list and the keyboard, the list travels with its field, and it ends above the keys. It never flips to the other side as the keyboard arrives.
- **App shell pages** absorb it through the floating-control clearance, the floating action clearance, a work page's bottom padding and scroll padding, and the bottom bar, which sits exactly on the inset. The phone search bar and its results lift by the same value and keep one `--space-3` gap above an open keyboard.
- **Signed-out pages**: `.auth-page` and `.approval-page` share one padding rule whose bottom edge adds the inset, so a sign-in or approval form above the keyboard keeps its last row reachable.
- **Sheets** rise just enough to clear the keyboard, publishing a lift, a pad and a covered height, so an island body keeps a scrollable floor.
- No feature reads the safe-area values directly; each reads the registered safe-area and keyboard tokens.

Physical Android verification across API 24 to 36 stays an open item in [backlog.md](backlog.md).

### 2.1 Three shapes

| Family  | Token              | Wide PC            | Phone              | Used by                                                                                                                                                       |
| ------- | ------------------ | ------------------ | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Control | `--radius-control` | 8px                | 14px               | Buttons with control shape, fields, selects, calendar cells, wide work tabs, wide sidebar rows and the company switcher, wide Settings rail, scanner brackets |
| Surface | `--radius-surface` | 12px               | 20px               | Command palette, cards, summary strips, tiles, menus, sheet panels                                                                                            |
| Overlay | `--radius-overlay` | 16px, 20px padding | 28px, 20px padding | Dialogs, sheet islands                                                                                                                                        |
| Capsule | `--radius-capsule` | 8px                | full               | Labelled buttons, chips, register search and sort, segmented switches and their thumb, quick dates                                                            |

- Wide corners stay crisp beside the flat two-sided shell; phones keep the softer touch set and full capsules. Icon-only circles, calendar days, count badges, toggles and calculator keys stay fully round (`--radius-full`) on both.
- Concentric corners are computed, never hand-picked: a surface radius minus its padding and an overlay radius minus its padding. A nested radius never goes negative, and `--radius-inner` and `--radius-overlay-inner` keep at least `--shape-sm`.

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

- **Typeface**: self-hosted **Inter Variable** ([fonts.css](src/main/ui/fonts.css), `latin` and `latin-ext` optical-size subsets, paired with the metric-matched local fallback `"Inter Fallback"`), enabling `ss01` for open 4, 6 and 9 digits while keeping the double-story `a` (no `cv11`). Identifiers and error details use the system monospace stack `--font-code` with slashed zeros. Sign-in, login and connection codes use Inter ([Codes](#codes)).
- **Brand typeface**: the brand voice is self-hosted **Comfortaa Variable** through the `--font-brand` token (`"Comfortaa Variable"` with the Inter faces behind it, so brand text never waits on a second download), declared as explicit `@font-face` rules in [fonts.css](src/main/ui/fonts.css) with `latin` and `latin-ext` subsets only. It carries the `threads.` wordmark and no other text; the wide sidebar always paints the full mark.
- **Desktop chrome step**: wide sidebar navigation, the wide Settings rail and wide work tabs read at 14px (`--text-sm`), while wide sidebar section headings and shortcut keycaps read at 12px (`--text-xs`). Body copy stays 15px (`--text-body`) on both form factors, and phone menu rows read at 16px (`--text-section`) with 13px (`--text-meta`) headings.
- **Weights**: 400 body, 500 labels, navigation rows and every work tab, 600 headings and summary figures. Interactive states (hover, focus, press, highlight, check and selection) never change `font-weight`, so controls keep one steady width and weight when clicked; state shows through fill, border, icon, check mark or color instead. Nothing above 600 except the `threads.` brand wordmark, which sets 700 (the top of Comfortaa's own weight axis) everywhere it paints: the wide sidebar, the phone menu and the signed-out lockups.
- **Four ranks of heading**: the page title, a block of the page (`.section-title`, 16px), a group inside that block (`.sub-title`, 15px) and a quiet label (13px, muted). A screen never adds its own heading size.
- **Text sizes are tokens.** A fixed pixel size ignores the text-size setting, so no stylesheet states one.
- **Copy**: an empty state is one title. It gets a sentence only when that sentence says something the title and its button do not. A confirmation names the action in its title and only the consequence below it.
- **Figures**: numeric metrics, weights, quantities, counts, dates and table columns use tabular numerals, so digits keep one column and a right-aligned total stays aligned.
- **A press never hides what it is on.** Hover, press and selected fills lie behind the words, icons and buttons, on the element itself or on a `::before` under its content, never on an `::after` over it.
- **Headings are a path with slashes.** Anything opened from a page shows where it sits and its real name: `Masters / Companies / Kataria Syntex`, `Orders / ORD-2 / Shah Textiles`, `Challans / Challan settings / Job Work Challan / Edit`, `Orders / New order`, `Settings / Appearance`. A form over a saved record keeps the record's name and adds `/ Edit`. The name is weight 600 in `--foreground`; the levels before it and the words after it are weight 400 in `--muted-foreground` at the same size. A PC keeps the path on one line in windows, pages and loading frames, and the levels before the name shorten first. The phone header puts those levels on a small `--text-xs` line over the name. The work tab shows the name alone, such as `Kataria Syntex` or `ORD-2`. A name still on its way reads `…` or a loading bar. A main page keeps its own name only. The levels come from `headingPath` ([heading-path.ts](src/main/ui/lib/heading-path.ts)) and the title from `slashTitle` ([heading-text.tsx](src/main/ui/components/heading-text.tsx)).
- **Dates**: every date on screen shows the day in numbers, the month in letters and the year in numbers, `24 Nov 2026`, through `fmtDay`; a timestamp adds the lowercase 12-hour time after a comma, `24 Nov 2026, 6:58 pm`. The day keeps two digits (`05 Dec 2026`), so dates in a column line up. Only a date being typed into a filter is in numbers (`24/11/2026`), and Search finds a day written either way. Stored values and API payloads stay ISO `YYYY-MM-DD`, which sorts and compares correctly. A printed challan keeps the pad's `24-11-2026`.
- **The proportional exception**: a line that mixes a reference code with a date, such as `ORD-2` or `SY-267` inside `06-26`, keeps proportional figures, because tabular figures spread the hyphen in those codes apart. Three rules state the exception: `.register-record-secondary`, `.data-table .table-secondary` and `.receipt-details`.
- **Tracking**: -0.025em on a page title, -0.015em on a section heading, -0.02em everywhere else, with 1.2 leading on headings against 1.5 on body.
- **Density**: control heights of 36 and 44px, small control 32 and 44px, large control 44 and 48px, data row 48 and 52px, menu row 36 and 48px, table head 40px, table cell padding 16px, table row padding 8px and surface padding 12px.
- **Text size setting**: one stepper from 12 px to 20 px in 1 px steps, defaulting to 16 px. It scales type and control height together and never scales the layout, so long labels wrap as the text grows. The chosen size maps to the app scale as pixels divided by 16, so 16 px is 100 percent, 12 px is 75 percent and 20 px is 125 percent. The dropdown sits beside its heading in the Appearance pane, opens the shared select menu on wide and the shared choice sheet on phone, and falls back to 16 px when a saved value is outside the range.
- **Control sizes are minimums.** Units, values, descenders and labels must stay readable, so a control grows to fit rather than masking its text. A compact select sizes to its content; a full-width select fills its column and wraps long values. A picker dropdown widens past its field to fit the longest option up to the viewport gutter, so short names stay on one line and only a name longer than that wraps.
- **Icons**: 16px scaled on wide and 20px scaled on a phone, with a 14px and 16px small step for the dense pills whose labels must stay on one line, all drawn at a 1.75px stroke.

## 3. Components, skins and interaction

### 3.0 Shared components

Use the app-owned components in [src/main/ui/components/ui](src/main/ui/components/ui). Base UI handles accessible interaction and shared CSS supplies appearance.

- `Button`: One size scale, capsules for labels, circles for icon actions, a rounded rectangular shape for grouped controls.
- `BackButton`, `CloseButton`: Every circular back and overlay close, in the families below.
- `Input`, `InputGroup`, `Field`: Persistent labels, a red invalid highlight with no inline error text, clear focus, aligned prefix and suffix controls.
- `Select`, `Combobox`, `PickerField`: Editable master fields keep typed suggestions from existing records only, never an option to create a new name; button-only choices use an in-context list. A select with more than eight options shows a search field unless `searchable={false}` turns it off for a short fixed list.
- `DateField`, `Calendar`: The field is one button that opens the calendar, with the CalendarDays glyph at the leading edge at the shared field inset, the date or placeholder text left-aligned one shared gap after the glyph, and the optional clear button at the trailing edge; the whole field acts as the single click target, and the left-aligned text starts at the same place with or without the clear button and never overlaps the glyph or the clear button. The chosen day fills the field, with a centered month header, equal navigation controls, seven equal columns and six stable weeks. On a phone the calendar uses the standard sheet island and `--sheet-inset` on every width, so its arrows, days and quick dates line up with the top bar circle and never touch the island's edge. Each chosen day is a true circle, seven columns always fit without sideways scrolling, and each day's tap area keeps the full touch height.
- `PhoneInput` ([phone-field.tsx](src/main/ui/components/phone-field.tsx)) is the only phone number input. A country button with the flag, the country code and the choice chevron stands before the input, one `--space-2` apart, both one control tall with the same corners. It opens the shared searchable select: a menu under the button on a PC, a sheet titled **Country** on a phone, one row per country with flag, name and code. Choosing a country returns to the number. The number is spaced while it is typed, on a number keypad. India's flag is part of the app ([india-flag-icon.tsx](src/main/ui/components/india-flag-icon.tsx)); the others load when first needed ([country-flags.ts](src/main/ui/lib/country-flags.ts)) into a box of the same size, because Windows draws no flag emoji.
- `Tooltip`: use a dependency-free inverted chip with `--foreground` fill, `--background` ink and `--radius-control` corners. Delay 450ms on hover, show immediately on keyboard focus, fix against the trigger, and never include it in the accessible name.
- **Tooltip fit:** size to text with `max-content` up to `min(240px, calc(100vw - 16px))`, clamp inside an 8px viewport gutter, wrap on word ends and break a word only when that word alone exceeds the cap. Under forced colors use system `Canvas` and `CanvasText`; hide where `hover: none`.
- `Kbd`: one shared keycap for every shortcut hint, with a compact 20px minimum square at default text size, 6px corners, a crisp mixed edge with a 2px front lip, a foreground-tinted card fill, full foreground ink, 12px Inter weight 500, centered content and no wrapping. The box scales with the text size setting, follows skins and contrast settings through its tokens, and forced colors use system `Canvas`, `CanvasText` and `ButtonText`. Every keycap in the app uses it; no one-off keycap styles.
- `Card`, register components: One surface with deliberate grouping; avoid a card inside a card.
- `Dialog`, and the `useConfirm` dialog: Named purpose, accessible dismissal, clear confirmation. The popup never scrolls, so the close circle in its corner stays in view while the body scrolls.
- `RowSheetDialog`, `RowSummaryCard`: use the phone-only repeating-row island with a pinned top bar, default title focus and dirty-draft protection. New phone forms start with no rows; **Add item** opens a fresh row and each committed row becomes a summary with Edit and Remove. **Add & next** commits and opens another fresh row. Wide layouts never use these components.
- **Wide entry tables** (`.entry-table-wrap` > `.entry-table`, in [job-work.css](src/main/ui/styles/job-work.css)): at widths 768px and up, every repeating editable section uses one compact flat bordered table, not stacked cards. Match `.data-table`: no shadow, one hairline, `--card` fill, `--radius-surface` corners and a scoped `--table-head-surface` header band.
- **Entry table rows:** use single-hairline dividers, top-aligned cells and consistent `--space-2` inline gutters, so headers sit over their controls and nothing pushes neighbouring inputs down. The challan table's eleven columns wrap their weight headings at word boundaries so the table fits its frame at 1440px. An optional `.entry-row-sub` holds a reject note beneath its row. Put one circular `.entry-row-remove` in a shrunk actions column whose header is screen-reader-only.
- **Entry table units:** a column header names its unit once, such as **Rough weight (kg)**, **Gross (kg)** or **Net (kg)**, and row inputs stay plain numbers with no repeated `kg`, `bags` or `cones` suffix inside each control. Read-only totals use the same column header unit. Phone row cards and sheets keep their own clear labels and unit suffixes.
- **Entry table additions:** put a quiet `+ Add ...` toolbar in `.entry-table-toolbar` directly below the frame. Below 768px keep `RowSummaryCard` and `RowSheetDialog`; detail pages keep plain batch cards.
- `SheetTopBar`: Phone top bar: circular back or close at the start, one-line title and circular tick at the end.
- `Spinner`, `LoadingButton`, `Skeleton`, toast: Pending state stays in place; feedback is brief and readable. The shared `Spinner`, which also serves as the loading toast icon, is eight evenly spaced single-tone `currentColor` spokes with rounded caps, a hollow center and no track, spinning at `--duration-loading` (1000ms, linear); reduced motion swaps the spin for the calm opacity pulse.
- `LoadErrorNotice`: The one error notice a panel shows when its read fails, with a single **Try again** that spins in place so a retry never moves it.
- `PageHeader`, `PageLayout`, `WorkPage`: provide the title, optional context, token-based content width, one task heading and aligned sections.
- **Work page actions:** render the `actions` prop once through `WorkPageActions`. Put labelled pills and circular actions beside Back and the heading in the wide sticky top row, and in the phone pinned bottom bar. Keep the wide action group inside the sticky heading height so nothing overlaps below.
- **Phone page heading:** inside `.app-shell-col` below 768px, visually clip the in-page `.page-title` to a 1px screen-reader label, restoring it in print, because the floating header owns the visible title. Collapse a phone header with no description and no visible action so the page has no blank top band.

**Pending labels.** Every pending label ends in the single ellipsis character (`…`), never three full stops, in visible text and in accessible names.

**Announced, not shouted.** A sheet's own dynamic hint, such as **Tap again to discard** or **Saving…**, carries `role="status"`, so a reader hears the change without a focus jump. Validation errors reach the reader through the error notification's assertive live region.

**Micro-copy.** Keep labels, helper text and empty states to what a person cannot infer.

- **Do:** keep labels and empty-state titles short; show a hint outside form fields only when it states a real non-obvious rule, consequence, dynamic value or permission warning.
- **Do Not:** add helper or description text under a form field; genuine errors reach the person through the error notification. Never repeat a field label, explain how a plain input, calendar, picker, button or search works, add an **Optional** mark or an **Optional note** placeholder, or add an **appear here once added** filler line.

**One visible title per screen and section (app-wide).**

- **Do:** keep semantic headings and labels as visually clipped `sr-only` targets when a visible header, active tab, sub-tab, Settings section header, popover trigger, or disclosure summary already names the region. Keep register count lines visible and mirror the same title in route skeletons.
- **Do Not:** print the same (or near-synonym) title twice on the same screen, stack a disclosure summary above an identical field label, show a Settings search category equal to its row title, or repeat a popover trigger label as a visible popover heading.

**Search launcher.** Follow these rules:

- **Wide palette:** open a centered 640px palette at a fixed clamped height (up to 560px) on `--radius-surface` corners with one 16px horizontal rail across header, rows and footer, so the search input stays stationary while results change. Put the magnifier, frameless `--text-body` (15px) search input and the trailing controls on `--radius-control` corners in a tight header row directly above the results, with no divider bar or focus stripe between them: a quiet **Close** (`X`) icon button that stays in place, with a quiet **Clear** (`--text-sm`, 14px) button and a small `--border` hairline divider appearing before it while typing; **Esc** still closes the palette. Search covers every category with no category tabs or filters, and the results stay grouped under their category headings.
- **Wide results:** use 36px (`--row-h-menu`) rows on `--radius-control` corners at `--text-sm` (14px) with bare 16px icons and soft muted badges, matching the wide sidebar. Group Quick actions, Navigate and records with a soft tonal highlight (no border soup, thick left bar or weight shift), primary icon and a fixed 24px trailing slot that shows the shared Enter keycap on the active row with no layout shift. Add no CSS `:hover` row fill. Clip a partially exposed end row as a whole instead of slicing text, and hide the results scrollbar.
- **Shared states:** use the shared `Spinner` for loading, an outline **Try again** action for errors, and `SearchX` with **No results found.** for an empty result.
- **Wide footer:** put the outcome on the left of a slim flat `--popover` footer (result count, Searching…, No matches or Search unavailable) beside Navigate and Open hints with the shared compact 20x20 keycaps; hide keyboard hints on coarse pointers. Keyboard `Esc` closes search without repeating an Esc keycap.
- **Phone search:** float one horizontal row above the keyboard on the bottom toolbar line: the flexible search pill at the start with the magnifier and a trailing circled clear icon while typing, and the Close circle at the end. Keep both elements at `--control-h` height with one `--space-2-5` gap and `--radius-full` corners over a rounded `--background` sheet below a slim `--sidebar` top band. Keep the **Search** heading clipped for assistive technology, with no visible title band and no inline chip wall.
- **Phone rows:** Search covers every category with no category tabs or filters, and the results stay grouped under their category headings. Keep each `.phone-search-results` row on one horizontal line (`flex-wrap: nowrap`), with a wrapping title at left and a consistently right-aligned status badge beside the trailing arrow. Use plain idle text with no orphan bullet dot.

**Elevation.** Use a flat, shadow-free elevation system across every component, mode and skin.

- Separate surfaces and controls with tonal fills (`--sidebar`, `--background`, `--card`, `--popover`), crisp hairlines (`--border`, `--control-border`, `--navigation-control-border`) and overlay scrims. Do not use drop shadows or rim highlights.
- No layer gains elevation from a shadow: every surface and control stays flat.

**Focus.** Follow these rules:

- Non-field controls use the skin's ring at 2px with a 3px offset, and 2.5px at 200% contrast.
- A focused field keeps its resting border at `--border-w` and uses a plain 2px solid outline at a -2px offset. This places one balanced edge over the current border without a halo or layout shift. Chromium renders 1.5px as the same thin width as 1px at one- and two-times pixel density, so use the stable 2px edge.
- Paint the whole focused edge; any clipping container must stand down for it.

**Fields.**

- A required field keeps its required state for assistive technology, with no visible mark beside its label.
- Optional fields are never marked optional.
- An example placeholder starts with `e.g.`, so it never reads as a filled value.
- A picker placeholder names the choice, as in **Choose sender**.
- An optional picker whose clear label names a real default shows that label in the normal text color, while a genuine prompt keeps the muted placeholder color.
- A derived value such as a calculated net weight carries a read-only flag and takes the read-only field look: a soft `--muted` fill with a thin `--border` edge ([Weight input](#weight-input)).
- An invalid submission shows the first validation message as an error notification and focuses the first visible invalid control. Fields keep only their red invalid highlight, so the form never shifts.
- A focused field has no shadow or outer halo. Its single solid border and inset outline both use `--ring` on valid fields and `--destructive` on invalid fields. The focused outline uses `--field-focus-w: 2px`, with `calc(-1 * var(--field-focus-w))` as its offset, at every app contrast and border contrast. On `.ui-input-group`, the outer group paints that one edge while the inner input control (`[data-slot="input-group-control"]`) drops its own border, outline and shadow. Focus never moves the field or its text.

#### Record views

Every record opens to a view first: orders, challans, job work, masters, color recipes, challan types and users. Edit is the next step, never the first thing a tap opens. All views share [record-view.tsx](src/main/ui/components/record-view.tsx).

- **One order of parts:** figures when the record has numbers that matter, facts, one section with one table for each list, then remarks or terms.
- **Nothing twice.** The title names the record. No heading, line or chip under it repeats the title, a fact or a column.
- **Facts** (`RecordFacts`) stand in three columns on a PC and two on a phone, the label quiet above its value. An address, a note or terms take the whole row. A fact without a value is left out.
- **Figures** (`RecordFigures`) are equal cells split by hairlines. A second measure, such as the weight, stands under the main one. Rejected and lost are red above zero.
- **Lists** (`RecordTable`) are one plain table on a PC and two-line rows on a phone. Numbers end under their heading and the unit is in the heading. A linked record is its number, never a chip.
- **Bottom bar:** Delete or Block at the start of a window's bar, and at the end of a phone's page. The more menu and the main button stand at the other end. Each menu item carries the icon its list action uses.

#### PDF viewer

Every PDF opens in the app, in the one viewer ([pdf-viewer.tsx](src/main/ui/components/pdf-viewer.tsx)). `PdfPage` ([pdf-page.tsx](src/main/ui/components/pdf-page.tsx)) puts it in the record view.

- **Paper** is white in both modes (`--paper`) with a hairline and no shadow, on the `--muted` surface. It waits as a blank sheet with the shared skeleton in the exact place the real sheet takes.
- **Opening view.** A PC shows the width of the sheet. A phone shows the part the PDF names, such as one copy of a challan, from edge to edge.
- **Zoom controls** float at the bottom centre: minus, percent, plus and **Fit page**. The percent goes back to the opening view. Steps run from 50 to 400 percent, and lower where a whole page needs it. A page count stands beside them for more than one page. The paper keeps their height free under its last line.
- **Gestures.** `Ctrl` or `Cmd` with the wheel, a trackpad pinch and a two-finger pinch zoom around the pointer or the fingers. A double tap goes in and back. `Ctrl` or `Cmd` with plus, minus and 0 work while the viewer has focus. None of them zooms the app or opens the phone menu.
- **No blank frame.** The picture on screen scales at once with a transform, and a sharp one replaces it when the gesture ends. Expanding the window keeps the picture.
- **Window.** 864px wide and up to 53rem tall, so a whole A5 sheet is in view at its real size. Only the paper scrolls.
- **Actions.** Print and Share stand in the action bar beside the more menu and the main button. Share opens a menu only where the device has more than one way to send. Delete stands at the start of a window's bar and after the details on a phone, never under the paper.
- **A challan** opens on its paper, with a two-way **Challan** and **Details** switch over it. Going to the details and back keeps the zoom and the place.

#### Circular buttons

Four families, all from [icon-button.tsx](src/main/ui/components/icon-button.tsx) or `Button` with a circle shape. A screen never restyles a family with its own CSS.

- **Page**: outline on the card with a hairline input edge and no shadow, one control tall with a 24px back chevron, for page back buttons, torch and the phone three-dot button.
- **Overlay**: soft secondary fill with no edge and no shadow, one small control tall with a 22px back chevron, for back and close on sheets, dialogs and windows.
- **Floating header**: the opaque `--card` surface with its hairline, one control tall, for the phone navigation toggle, back, and calculator circles.
- **Quiet**: no fill until hover, either step, for the sidebar toggle, calendar arrows, search clear, toast dismiss and inline remove. The wide sidebar toggle uses a 36px square-rounded (`--radius-control`) quiet desktop button matching wide sidebar rows and work tabs, while the phone navigation toggle, back, calculator and search keep the 44px floating header circles.

- Back and close on one header row are a matched pair at the same size and fill.
- A small circle caps its glyph so enlarged text never crowds the edge, while a larger circle follows the full icon step.
- A circular toggle shows its on state with an accent fill and a ring edge, a deeper accent while pressed, and system highlight colors under forced colors.

#### Icons

Glyphs come from `lucide-react` under their current names, never a legacy alias. One concept keeps one glyph across register rows, menus, sheets, empty states, search and the sidebar, and the glyph pictures the real thing: a factory for Job work, a receipt for Challans, a tabbed notebook for Masters, a palette for Color recipes, a pipette for scanning a color, a QR code for signing in a device. A control that already carries an icon sizes it, so a leading glyph, addon or chevron needs no class of its own. Only a deliberately larger or smaller mark passes an explicit size.

### 3.1 Named skins and color modes

Color has two layers that never mix, both in [globals.css](src/main/ui/globals.css):

- **Neutral base**: one set of greys for light and one set of blacks for dark, the same under every theme. Text, borders, fields and fills are all mixed from the foreground and the card. The one exception is the frame in light mode: `--sidebar`, worn by the sidebar, the phone header and drawer, and the rail of every split window or panel, is a soft shade of the theme. In dark mode it stays black.
- **Accent**: a theme names only `--primary` and `--primary-foreground`. The tinted fill, its states, its ink, the selected sidebar row and the focus ring derive from that pair.

Ten themes, each with a plain color name. **Teal** is the default, for everyone who has not chosen another. They are selected by a skin attribute; a dark class selects the dark values.

| Value    | Label  | Value    | Label  |
| -------- | ------ | -------- | ------ |
| `indigo` | Indigo | `orange` | Orange |
| `blue`   | Blue   | `pink`   | Pink   |
| `teal`   | Teal   | `purple` | Purple |
| `green`  | Green  | `slate`  | Slate  |
| `brown`  | Brown  | `black`  | Black  |

Status inks are deepened so each reads on its own soft fill: destructive, success, warning, info and update. Each soft fill mixes its own ink into the card. In light mode all five mix 8 percent of their ink, and warning mixes 9. In dark mode below 200% contrast, destructive and warning mix 15 percent and success 14, while info and update keep the light mix of 8 percent. A badge therefore reads as tinted rather than as a pale smudge, and a soft badge keeps a 28 percent hairline of its own ink. Dark mode at 200% uses a 6 percent soft fill for all five statuses and lifts destructive and update toward white, so each ink stays readable on its fill.

Contrast and touch feedback are owned by [globals.css](src/main/ui/globals.css) and [appearance.ts](src/main/ui/lib/appearance.ts), and every change shows at once. One **state ladder** serves every control:

| State              | Color                                                                                                                           |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| Hover, highlighted | The same surface plus one step of ink (`--hover-step`): `--surface-hover`, `--sidebar-hover`, or `--quiet-hover` on any surface |
| Pressed, open      | The same surface plus two steps (`--press-step`): `--surface-active`, `--sidebar-pressed`, `--quiet-active`                     |
| Selected           | The accent family: `--accent` with `--accent-foreground`, then `--accent-hover` and `--accent-active`                           |
| Primary action     | `--primary`, `--primary-hover`, `--primary-active`                                                                              |
| Destructive        | The same three steps on the destructive ink                                                                                     |

A screen picks a token from this table and never mixes its own state color. Outlined buttons use `--button-border`, quieter than a field edge because the label already names them.

- **Contrast**: one setting, 50% to 200% in 25% steps, where 100% is the design as drawn. `--contrast-level` moves text, borders, fields and fills together, under any theme. Above 100% the page also takes the sidebar tone and drops the edge fades; 200% aligns card and popover, sets the focus ring to the foreground ink and thickens borders to 1.5px and non-field outlines to 2.5px. Below 100% only the edges go quieter: text keeps its contrast and a field edge keeps 3:1.
- **Haptic feedback**: one switch in Controls, on by default. It turns vibration for taps, scans, copies and notices on or off. Hosts without vibration support show a disabled switch with the hint "Not available in this browser or device." When supported and reduced motion is active, the hint explains that light taps pause while alerts still vibrate.

OS preferences win last. `prefers-contrast: more` keeps a foreground edge floor across all ten themes in both modes and skips the animated mode switch. Reduced motion drops the travel it owns. Forced colors repaints every surface, divider, badge and focus outline with system colors; a focused field's border and outline both use system `Highlight`.

Saved keys, shared by [appearance.ts](src/main/ui/lib/appearance.ts), with a default removing its key rather than storing it: `threads-theme` for the mode, `threads-skin.v1`, `threads-text-size.v1`, `threads-contrast.v1` as a percentage and `threads-haptics.v1`. Changes apply at once and sync across tabs, and blocked storage still works for the current window.

[theme-init.js](public/theme-init.js) applies the saved mode and skin before the first paint, so no window paints a pale flash before its own palette, and [use-theme.ts](src/main/ui/hooks/use-theme.ts) then updates the browser theme color and reports the resolved background and card to the platform.

Android paints the stored skin before the WebView mounts. [LaunchAppearance.kt](../android/android/app/src/main/kotlin/com/katariasyntex/threads/LaunchAppearance.kt) keeps the last resolved background and lightness pair in a private preference file, and [MainActivity.kt](../android/android/app/src/main/kotlin/com/katariasyntex/threads/MainActivity.kt) applies it before the window is created, so the window, the decor and the WebView all start on the saved canvas and the bar icons match its lightness. The bundled launch color is the first-run fallback.

### 3.2 Focus, keyboard and motion

**Hover only where a pointer can hover.** Every custom CSS `:hover` rule sits inside `@media (hover: hover)`, apart from the forced-colors overrides, which sit inside `@media (forced-colors: active)` where a system Highlight replaces the fill. A touch screen therefore never keeps a stuck fill after a tap.

#### Motion contract

Five curves, one job each, and every duration is a token so no screen invents its own timing.

| Token             | Value                               | Job                                                                    |
| ----------------- | ----------------------------------- | ---------------------------------------------------------------------- |
| `--ease-feedback` | `cubic-bezier(0.16, 1, 0.3, 1)`     | Presses, hovers and small reveals that must feel immediate             |
| `--ease-surface`  | `cubic-bezier(0.32, 0.72, 0, 1)`    | Page changes, sheets, the sidebar track, phone page pushes and morphs  |
| `--ease-drawer`   | `cubic-bezier(0.2, 0.8, 0.25, 1)`   | The phone menu: a fast start that follows the thumb and a soft landing |
| `--ease-exit`     | `cubic-bezier(0.32, 0, 0.67, 0)`    | Anything leaving, so a closing layer accelerates away                  |
| `--ease-spring`   | `cubic-bezier(0.34, 1.22, 0.64, 1)` | Sliding indicators and small pills, one overshoot that still lands     |

| Duration          | Value          | Used by                                                                   |
| ----------------- | -------------- | ------------------------------------------------------------------------- |
| Morph exit        | 70ms           | Every closing overlay, menu and popover                                   |
| Fast              | 80ms           | Color and press feedback                                                  |
| Dialog exit       | 80ms           | A closing wide dialog                                                     |
| Morph open        | 110ms          | Every opening overlay, morph and glyph swap                               |
| Navigation exit   | 110ms          | The attached calculator closing beside a sidebar that stays closed        |
| Tab reorder       | 120ms          | A tab sliding into its new slot                                           |
| Sheet exit        | 120ms          | A closing phone island and its scrim                                      |
| Theme             | 120ms          | A light and dark mode switch                                              |
| Dialog entrance   | 130ms          | A wide dialog settling into place                                         |
| Navigation        | 160ms          | Sheet entry, the sidebar track                                            |
| Drawer exit       | 200ms          | The phone menu sliding away                                               |
| Drawer            | 260ms          | The phone menu sliding in over the page                                   |
| Loading, skeleton | 1000ms, 2000ms | The spinner's linear rotation, indeterminate progress, the skeleton sheen |

- **The app answers first, then moves.** Content is on screen in the first frame after a press. Motion only shows where it came from: it is short, travels a few pixels, never delays a tap and never blocks the next one. One press plays one motion.

- **Enter and exit are not symmetric.** Leaving is always shorter than arriving, and every departing layer accelerates away on the exit curve. The shared exit is 70ms. Only two layers use a longer local exit: a wide dialog uses 80ms, and a phone island and its scrim use 120ms so the tall island clears before the portal unmounts.

- **Phone page push.** Opening or closing a task page on a phone slides: the outgoing ghost, dim and incoming frame move over the navigation duration.
- **Page change.** The new page takes the place of the old one in one frame, with no fade and no rise: a whole page that dims reads as a flicker. The menu row, the work tab and the page change together. A phone task page still slides (above), and reduced motion swaps it.
- **Pages load ahead.** Once the first page has settled, the app loads every other page this person may open with its first rows, one at a time. A page opened earlier shows its last rows at once and refreshes them behind the scenes. A person saving mobile data skips the loading ahead.
- **Forms open ready.** Each register loads its own form and detail pages once it is idle, so the first open plays the page change straight into its content.

- **Windows hand over.** A loading window gives way to the real one, and a window to the work opened from it, without its scrim or frame leaving: `Dialog` takes `handoff` ([window-handoff.ts](src/main/ui/lib/window-handoff.ts)). A window that was covered comes back where it was scrolled to.
- **A wide dialog settles on one step.** Plain, form and alert dialogs are centered cards: lift 6px over 130ms on the surface curve while the card turns solid in 80ms, and leave in 80ms on the exit curve. A phone island keeps sheet motion. A scrim and its popup always start from nothing in the same frame: the shared `@starting-style` in [globals.css](src/main/ui/globals.css) covers a popup that mounts already open, so the page never dims before its popup shows. No dialog, menu, select or popover scales, because scaled text snaps sharp on the last frame and reads as a flicker.
- **The attached calculator slides on the navigation step.** Opening on either side runs over 160ms on the surface curve, mirrored on the right, and closing runs over 160ms when the sidebar reopens with it or 110ms when the sidebar stays closed. Swapping sides cuts directly with no slide or page bounce.
- **Sheet height morphs glide on the navigation step.** When an open phone sheet or action sheet changes height by at least 4px, keep its bottom edge anchored and glide its real height over `--duration-navigation` (160ms) with `--ease-surface`. Top bar, rounded corners and border stay intact in both directions, and mid-flight changes reverse from the live height.
- **Nested choice views.** Switching between primary and nested choice views softly fades the incoming view over `--duration-morph-open` (110ms) with `--ease-surface`. A phone picker or choice sheet inside a form island fills that same island through its choice slot, with the shared top bar and a **Back to form** step, instead of opening a second sheet over it. Selected options in a phone sheet keep a clear row with a right-aligned primary check; only the row under the pointer or keyboard takes the accent fill.
- **Anchored popups retract toward their trigger.** A menu, select or popover fades in at its final place and size. Closing, it moves 4px away from its anchor side, so the exit reads as returning to the control that opened it.
- **Phone utility views emerge from and recede to their own centre.** Calculator and Search are full-screen opaque phone views, and wide Android Calculator shares the step. Emerge from `opacity: 0` with a 12px (`--space-3`) vertical lift and 0.96 scale over `--duration-morph-open` (110ms) with `--ease-surface`; recede over `--duration-morph-exit` (70ms) with `--ease-exit`. Use no horizontal slide and no scrim.
- **Utility-view controls.** The Search pill, Close circle, surface and results share that exact step. Shell header and bottom floating controls fade in place at 0.96 scale on the same enter and exit tokens. Closing phone search keeps its 50ms settle before unmounting.
- **Phone corner circles cross-fade.** Directional Menu and Back glyphs shift 4px along the navigation direction as they swap. Calculator and Close glyphs cross-fade in place from 0.76 to 1 scale with no horizontal shift; the leaving glyph fades to 0.72 scale over 110ms. Reduced motion draws only the arriving glyph.
- **Phone header title.** Because the centered phone header title is always visible, switching pages, Settings sections or Calculator crossfades the old and new titles together with complementary opacity over one shared step (instant under reduced motion). The words blend without a blank gap or a delayed second label. The header and curvy page sheet keep their fills and geometry at every scroll offset, with no scroll-driven fade or divider.

Reduced motion removes every animation and transition, with only these information-bearing exceptions:

- The spinner stops rotating and uses the `reduced-spinner-pulse` opacity cycle; the skeleton pulses with it.
- The skeleton keeps its phase offset.
- A notice still crossfades in place on opacity alone, 110ms in and 70ms out. It moves nowhere.

```mermaid
flowchart LR
  subgraph Enter["Arriving, on the surface curve"]
    E1["Wide dialog lifts 6px over 130ms"]
    E2["Phone dialog rises 8px over 110ms"]
    E3["Phone island slides from one full height below over 160ms"]
    E4["Phone island glides height smoothly over 160ms"]
    E5["Phone Calculator and Search emerge 12px up from a 0.96 scale over 110ms"]
  end
  subgraph Exit["Leaving, on the exit curve"]
    X1["Wide dialog leaves in 80ms"]
    X2["Menu, popover and scrim leave in 70ms, a popup retracting 4px"]
    X3["Phone island returns to the place it came from in 120ms"]
    X4["Phone Calculator and Search recede over 70ms, Search unmounting after a 50ms settle"]
  end
  Enter --> Exit
```

#### Discoverable shortcuts

`Ctrl` or `Cmd` plus one key, listed in Settings on wide fine-pointer screens only, with a hint that `Ctrl` is `Cmd` on an Apple keyboard. Each key is its own shared keycap (`Ctrl` and `K`, `Ctrl` and `B`, `Ctrl` and `,`, and `N`), and the card stays hidden on phones and coarse pointers.

| Shortcut     | Effect                                        |
| ------------ | --------------------------------------------- |
| `Ctrl/Cmd K` | Search. Closes the phone drawer first         |
| `Ctrl/Cmd B` | Toggle the sidebar. Wide layouts only         |
| `Ctrl/Cmd ,` | Settings                                      |
| `N`          | The new action of the page. Wide layouts only |

Each shortcut declines while a popup, an overlay or a work page already owns the keyboard. Focus in a field changes nothing for `Ctrl/Cmd K` and `Ctrl/Cmd ,`, which still open search and Settings from the register search field. The sidebar toggle stands down while focus sits in an input, a textarea, a select, a combobox or a contenteditable element, and `N` lets the field take the keystroke instead, so `N` needs the page to have a visible new action and focus outside every field.

#### Scroll edges

Overflowing scroll containers soften only the edges that still hold content beyond them using CSS-only scroll-driven animations in [scroll-fade.css](src/main/ui/styles/scroll-fade.css) inside `@supports (animation-timeline: scroll())`: no JavaScript listeners, observers, blur or per-row elements. Browsers without support keep a clean clip. Sizes live in `globals.css` (`--scroll-fade-y` 28px, `--scroll-fade-x` 24px, `--scroll-fade-travel` 40px) with soft multi-stop easing that grows over the first and last 40px of travel, showing nothing at the top/bottom/start/end or when content fits.

- **Mask** applies to contained scrollers whose own box paints no border, radius, fill or sticky child: sidebar menu, phone menu list (between its wordmark row and fixed bottom bar), Settings rail, popup/select/filter/calendar viewports (`.ui-popup-scroll`), plain dialog bodies (including WhatsApp accounts), sheets and pickers, search results, calculator history/readout/page/dock, expanded notifications, chip rows, status line, overflowing header actions and the work tab strip (skipped while a drag lifts a tab).
- **Sticky overlay** applies to main page scrollers (`.shell-scroll` and visible non-WhatsApp `.shell-tab-pane` tabs, fading into `--background`) and Settings panes (fading into `--popover`). Each strip is pointer-transparent, animates opacity only, adds no height or scroll range, clears sticky headings (`--work-heading-h`), stays under a wide register table so its pinned header is sharp, and sits strictly below sticky bars, floating phone controls and toasts. Phone pages with a sticky save bar hide the bottom fade behind it. The WhatsApp canvas gets no fade. The phone header backdrop (`.mobile-shell-header-backdrop`) stays transparent at every scroll offset with no fill, bottom divider, blur, mask or fade.
- **Wide-table frames** (`.register-table-frame`, `.entry-table-frame`) carry one horizontal overlay per side using `timeline-scope` so borders, radii, headers, scrollbars and pinned hairlines never fade. On registers and entry tables, each fade starts beside the pinned column instead of over it (starting at 0 when unpinned below 40rem or when actions are hidden). Tables whose own box paints a border and radius without a frame wrapper (`.jw-workers-scroll`, `.br-saved-wrap`) clip cleanly.
- **Focus and accessibility.** Faded scrollers keep scroll padding at least as large as the fade without shrinking keyboard, action-bar or floating-control clearance. Fades stay on under reduced motion (they follow scroll position, not decoration) and turn off under forced colors, `prefers-contrast: more`, any raised contrast settings, and print.

**Scrollbars.** Hide scrollbar rails with `scrollbar-width: none` and `::-webkit-scrollbar { display: none }` on horizontal chip strips, tab bars, menus, popovers, the sidebar menu on every width, search results and expanded toasts. Guard vertical-only popups, menus, dialogs and sheets with `overflow-x: hidden` (or `clip`) so a stray horizontal scrollbar never appears. Keep subtle thin rails only on long scrolling pages, wide overflowing data tables and wide entry tables.

### 3.3 Notifications

- **Where it starts.** On wide layouts (`768px` and up), notifications rest at the **top right**, `--space-1` below the tab row, inset by `--gutter` plus `--space-3` so the card ends on the page's own right edge. They cover no work tab or native window button. On a whole-page task the stack starts below the heading row, so Save and the other actions stay in full view (`--work-heading-h`). On phones (below `768px`), they sit at the **top middle**, `--space-inline` below the floating header circles, clear of the bottom floating pair, the sticky save bar and the soft keyboard.
- **A notice never blocks the control it covers.** The notice itself takes no pointer events, so only its own buttons and links answer a tap and every other pixel reaches the control beneath it. The open list is the one part that takes the pointer, so its own scroll works.
- **The card.** One build on every width, the same as the app's own rows and cards: a 40px tile softly tinted by the status, the title at `--text-section` with the detail at `--text-sm` beside it on one left edge, and at most two actions. It is at most `384px` wide (`--toast-w`), inside the phone gutters when narrower. A phone has `--space-4` inside padding and its actions under the words; a PC has `--space-3` and its actions beside the words until they no longer fit. It is never slimmed down to squeeze into a gap.
- **Close.** A bordered circle on the card's top right corner, `--space-1-5` past both edges: `24px` wide, `28px` on a phone, with a 44px target that grows into the card where a finger is possible.
- **Docked.** The Desktop WhatsApp tab docks its notices in the toolbar row: a docked notice grows to `480px`, is exactly one dock tall so it never moves the row, and keeps its close inside.
- **Stacked, not piled.** The newest notice is in front. Older ones are pushed back behind it as real cards, each 5 percent smaller and showing one more `--toast-peek` edge below (10px, 4px docked). Two edges show at most; the rest wait out of sight. On a PC, hovering the card spreads every notice into a list `--space-3` apart, and leaving folds them again. With touch, and in the WhatsApp toolbar, the **+N more** pill spreads them and **Show less** folds them. **Clear all** is there whenever the list is open.
- **Limit.** At most 8 notices are kept. When one more arrives, the oldest plain one leaves first and an error leaves last. A list taller than the screen scrolls inside itself.
- **Time on screen.** Success, information and update stay 4 seconds, a warning 6, an error 8, and a loading notice until its work ends. Plain news counts down even while folded, so a burst clears together. An error, a warning or a notice with an action waits its turn and counts only once it is in front. Hovering, keyboard focus, an open list, a swipe and a hidden window hold every countdown, and afterwards each notice keeps at least 2 seconds.
- **A repeat is a card of its own.** The same message again adds another card in front and pushes the earlier one behind it. A notice never shows a count such as **×4**. Repeats of the one in front count down behind it, so they leave together. Only the form-check notice and a running job change their own card in place.
- **Coming forward.** A folded notice whose work finishes moves to the front.
- **Movement.** The first notice slides in from the right. One that joins others settles in from just above while they move back behind it. Folding, spreading and closing a gap are one `--duration-drawer` movement on transforms and clipping, which never lays the page out. An open list stays open under a still mouse while notices arrive or are closed. Reduced motion keeps only the fade.

```mermaid
flowchart TD
  New["New notice"] --> Front["Shown in front, older ones fold behind it"]
  Front -->|"PC: hover, touch: +N more"| Open["Every notice open, countdowns held"]
  Open -->|"Mouse leaves, or Show less"| Front
  Front -->|"Time ends, X or swipe"| Next{"Another one waiting?"}
  Next -->|"Yes"| Front
  Next -->|"No"| Empty["Nothing on screen"]
  Open -->|"Clear all"| Empty
```

- **Live region.** The region announces polite notices politely and a blocking notice assertively, each atomically.
- **Tone.** A card sits on the opaque `--popover` with `--border` (switching to `--toast-accent` at any raised contrast and OS high contrast), and only the status icon carries color. Under forced colors it paints the system canvas with a system border.
- **Words.** Every message passes through `noticeWords` ([notice-words.ts](src/main/ui/lib/notice-words.ts)), and its test reads every heading written in the app.
  - The heading names the thing and what happened, in everyday words and at most 44 characters: **Lot 501 returned**, **Could not save the draft**. It starts with a capital and has no full stop.
  - The detail is one plain sentence that adds a reason or the next step. It never says the heading again. With nothing to add, there is none.
  - A failure starts with **Could not** and names the thing. An undo says **undone**. Deleting to the bin says **Moved to Recycle bin**.
- **Validation errors.** An invalid submission or failed field check shows one error notification: the first problem as its heading and, when there are others, how many are left (**2 more to fix.**). Fields keep their red invalid highlight and focus moves to the first invalid control; no inline error text appears under fields, so forms never shift. Repeated attempts update the same notification in place.

## 4. Screen recipes

Each recipe states the shape, the measurements and the one interaction contract a screen must show. Exact classes and CSS live in the owning stylesheet named at the end of the recipe.

### Register chrome

- **One order on every list page**, the one Masters has, top to bottom:
  1. **Chips**, on pages that split their list.
  2. **The control line:** search, then the [date range](#date-range), **Filters**, sort and the view switch, and the page's buttons at the far end, with the main button last. A PC has no other line for buttons.
  3. **Figures**, on pages that have them: the totals strip or a one-line note.
  4. **The count line.**
  5. **The list.**
- A page without one of these leaves it out and keeps the order of the rest. Every page has the same start height, the same gaps and the same left and right edge. A phone keeps the same order: its search, filters and buttons float at the bottom, so chips come first, then figures, the count with the date range at its end, and the list.
- **Wide summary strip:** use a card with a crisp hairline and hairline-separated columns. Each figure has a muted metadata label above a title-size weight 600 value and a quieter unit, with at most one single-line note.
- **Summary notes:** place a note opposite its figure on that figure's row while it fits. When one note does not fit, move all notes into one quiet row beneath the figures under the strip hairline, matching phone. Never cut a note with an ellipsis.
- **Phone summary:** use one rounded card sharing `--register-divider` with `.ui-register` and `.register-loading`. Stack each 18px weight 600 tabular value above its 13px muted label, with 1px hairlines between cells and a crisp outer border.
- **Phone summary notes:** put factual notes in a quiet tinted footer below a divider. Reserve their invisible height while empty: one line, or two below 24rem, so the toolbar cannot shift. Hide explanation-only notes.
- The phone grid adapts cleanly by count in both skeleton and loaded states: one metric uses one column, three metrics promote the first into a full-width top hero row above the two side-by-side metrics underneath (separated by a top hairline and a middle vertical divider), and even counts stay in two fixed columns.
- **Rhythm**: 12px between title, toolbar, notes and records, 16px record insets, 4px between a name and its secondary line.
- **Control line on wide:** a 28rem search, then the date range, **Filters**, sort and the view switch, and the page's buttons (the More menu and the main button) at the end; below a 34rem container, the search takes its own line.
- **Toolbar on phone:** keep search in the shell's search page. Show no inline filter button; open sort and filters in one sheet from the floating Filter / Sort circle.
- **Section chip rows:** every chip row, on every screen, sits above the register card at page level, never inside `.ui-register`: on phone it carries the page's full-bleed margins, and on wide it aligns with the page content edge. They stand above the control line, first on the page.
- **Phone Filter / Sort placement:** use a floating circle at the bottom-left rail, portalled into the shell host so page transitions cannot re-anchor it and a background work layer cannot own it.
- **Phone Filter / Sort labels and state:** with filter fields, use **Filter and sort** behind the filter icon; otherwise use **Sort** behind arrows. Active filters add a crisp `--primary` edge, tinted fill and count badge, never color alone, and use `Highlight` under forced colors.
- **Wide Filter control:** label the trigger **Filters** and open a compact cascading menu.
- **Wide Filters use compact cascading menus.** Each field is one `--row-h-menu` row with its label, muted current value and right chevron. Show no heading, field box or Done footer. Keep the open parent highlighted and precede **Clear filters** with a quiet divider. **Clear filters** is a compact text-sized action on both the wide menu and the phone filter sheet, never a full-width row, so only its text area is clickable, and it uses the destructive ink and soft fill like other destructive actions. Choosing an option or **Clear filters** keeps the menu open; Escape, an outside click, or the **Filters** button closes it.
- **Filter submenus:** start 4px outside the parent's right edge and align with the opening row. Fall back left, then below the parent, with 12px viewport collision padding so the parent stays visible.
- **Filter options:** put a search field above a scrolling list only for a long list. Keep selected options to a right-aligned primary check rather than a full-row fill. Below 768px keep the bottom sheet islands.
- **Sort labels name their field first** with a colon, and each label has exactly one opposite: **Date: newest first** and **Date: oldest first**, **Party: A to Z** and **Party: Z to A**, **Listed until: soonest first** and **Listed until: furthest first**, **Net kg: high to low** and **Net kg: low to high**.
- **Count line:** one `.register-status-line` sits directly above every register's rows, below the control line and any figures or note, on wide and phone. It is the only place that states how many records a register holds. It counts in the page's own words from `register-nouns.ts`, such as **2 orders** or **1 company**, and never says results. Numbers use Indian digit grouping.
- **A chosen chip is never repeated as a filter.** The highlighted chip already says what the list shows, so it adds no removable chip, no **Showing X of Y** and no second choice in the Filters menu, and **Clear all** leaves it as it is.
- **Active filters:** when a search or filter narrows the list, the same line reads **Showing X of Y orders** followed by one removable chip per filter, the search text included, and **Clear all**. X of Y compares with every record of that list. On a phone the line is as tall as a button, on every list alike. The line never wraps: it scrolls sideways, and on wide it keeps its height so the rows below stay put. Only a phone's line beside a [date range](#date-range) wraps its count.
- **The toolbar stays mounted and disabled** while a register loads or is empty with no criteria, so nothing shifts and nothing disappears. Only the wide search field, the date range, the Filter control and the sort control go disabled there. On wide, the view switch is disabled only while the register's loading frame shows, and it is live once the register's own toolbar is mounted.
- **Wide table frame:** use one card-surface container at the surface radius, closed by a crisp `--border` hairline. Give it an opaque `--table-head-surface` header at 40px, weight 500 dense size, with one full-strength divider beneath.
- **Table header tint:** every table head and column band uses `--table-head-surface`, half a fill step over the card in both modes, with `--table-head-hover` and `--table-head-active` for its sort buttons.
- Rows are separated by full-width hairlines, with no stripes. Cells take 16px inline and 8px block padding, a single-line row is 48px (52px on a phone), and numeric columns are right-aligned and tabular.
- **The first column is a sticky identity column** holding the record name and badges. When the table scrolls sideways, use a crisp 1px `--border` hairline on its trailing edge. Reserve its measured width as start padding so a focused first cell cannot slide beneath the edge.
- Below a 40rem table container, stop pinning the identity column and clear its hairline; its cells travel with the row and only actions stay pinned.
- **The last column is a sticky action column.** Pin it to the scroller's trailing edge so row actions remain visible and usable without sideways scrolling. Size it exactly to the single three-dot button with no floor; spare width belongs to the data columns.
- Keep the action cell opaque at rest, hover, focus within and pressed. Show a crisp 1px `--border` hairline on its leading edge only while the table overflows its scroller and is not at its sideways end. Data columns travel beneath it; reach an overflowing data column by scrolling the table, never the page.
- A register table carries its sideways scroll fades on `.register-table-frame` beside the pinned identity and action columns ([Scroll edges](#scroll-edges)); the pinned hairlines stay crisp and unfaded.
- **Under a 62rem table container,** tighten rather than wrap: clamp record names and secondary text to two lines, keep `.table-owner` and flex badge rows unclamped, keep dates and status badges single-line and nowrap, and keep owner names on one line in their own column.
- Keep the single three-dot action and horizontal table scrolling on thin scrollbars with soft fades beside the pinned columns.
- **Row actions** live inside one three-dot menu button on every data register row, phone card and Settings list row, at every container width and text size. No labelled inline action group paints at any width.
- **The three-dot button** is one component ([dots-button.tsx](src/main/ui/components/dots-button.tsx)). On a PC it is never a circle. In a row it is only the dots, centered under the column's heading, with a `--radius-control` square fill on hover, keyboard focus and while its menu is open. Beside real buttons, in a page header or a window's footer, it is an outlined square of their height and corners. On a phone it is a circle, large enough to tap.
- Toolbar Filter controls, active filter chips and dialog secondary buttons use the `outline` style.
- **Phone card layout:** use 12px padding. Put the semibold name and any right-aligned quantity on one baseline, a muted secondary amount beneath it, then 4px to a middle-dot meta line of date, lot, denier, challan and owner. Keep a year range and its reference code on their own line so `2026-27` or `SY-267` cannot split at its hyphen.
- **Phone card lines:** allow two lines by default and as text grows, then 12px before the footer, or 8px for an actions-only footer. Clip at that limit with no fade or vignette. Keep status badges beside the right-aligned 44px three-dot trigger.
- **Simple phone cards:** with no footer badge or status row, put the three-dot menu on the title row through `RegisterCardHead`. Below a 19rem card container, including 360px phones, keep a `.receipt-actions` pinned capsule content-sized at right (`flex: 0 1 auto`) rather than stretching; enlarged text may wrap the action row to full width.
- **Sort state is legible**: the active header uses foreground ink with a full-opacity chevron in the primary ink and the sort state announced (no weight shift), and the others reveal a faint chevron on hover and keyboard focus.

Owner: [screens.css](src/main/ui/styles/screens.css).

### Date range

One control, [date-range-picker.tsx](src/main/ui/components/date-range-picker.tsx), on every list that can be read for its dates. [spec.md](spec.md#dates-on-a-list) owns which lists, which date and the choices.

- **Place:** never inside **Filters**. On wide it stands right after the search. On a phone it stands at the end of the count line.
- **The button** reads the range in words behind the CalendarDays glyph, with **Any date** at rest. A range that narrows the list gives it the same tint as active **Filters**. It adds no filter chip, and **Clear all** clears it.
- **Picked days read in the fewest words:** `28 to 31 Dec 2026`, `28 Nov to 31 Dec 2026`, `28 Dec 2025 to 31 Dec 2026`, and one day alone as one date.
- **Phone count line:** the range stays on one line. The count wraps beside it, with **Clear all** as its last words while no filter chip shows. Where the count would have less than 9.5 times its text size, the button takes the line below. They never overlap. The narrowest phone at the largest text drops the arrow.
- **Popup on wide:** the text field on top, the calendar on the left, the ready choices and financial years on the right, **From**, **To** and **Apply** at the foot. Its size never changes while someone types.
- **Sheet on a phone:** the text field, the ready choices as chips, the calendar, **From** and **To**, with **Apply** pinned. It opens with the keyboard down.
- **Typing** replaces the ready choices with guesses, best first, and Enter takes the highlighted one. The highlight is only a background. A check or a filled chip marks the range that stands and nothing else, and none shows once other days are being picked.
- **Calendar:** the first and last day are filled circles with a soft band between them. A first click starts a range and a second ends it, in either order. Nothing is read until **Apply**. A ready choice or a guess applies at once.
- **Loading:** the loading frame draws the same control, disabled, in the same place and with the range that stands.

Owner: [date-range-picker.css](src/main/ui/components/date-range-picker.css).

### Register loading

A skeleton stands only for a value the client cannot know yet. Everything else is its real element from the first paint, disabled only while it cannot act.

- **Waits**: register rows and cards, summary figures, register counts, release versions, device, session and permission states, QR approval claims, and a fetched record title or field value.
- **Never waits**: sidebar branding, the search launcher, navigation and footer, page headings, primary actions, tab and section chips, the register's own controls, the date range included, the Settings headings, the public brand, Android permission titles, and a work page's static title.
- **One frame from first paint to data.** The route skeleton and the page draw the same loading component, built from the loaded row's own classes ([register-loading.tsx](src/main/ui/components/register-loading.tsx), [flow-skeletons.tsx](src/main/ui/components/flow-skeletons.tsx), [order-rows-skeleton.tsx](src/main/ui/components/order-rows/order-rows-skeleton.tsx), [work-layer-skeleton.tsx](src/main/ui/components/work-layer-skeleton.tsx) and [settings-rows-skeleton.tsx](src/main/ui/components/settings-rows-skeleton.tsx)). `TextBar` stands inside the element that will hold the text, so that element's line height sets the height.
- **An address that opens a form or a record** (`?task=`) loads as that form or record, never as the list first.
- **`CompanyGate` waits for the company list.** Every page that belongs to a company stands behind it, so its page code can read "no company" as a fact.
- **The device remembers each list's shape.** [loaded-shape.ts](src/main/ui/lib/loaded-shape.ts) keeps, for each company, how many rows a list held and how tall the first ones were, and the next loading frame draws those, up to a screenful. A list that held nothing waits as its empty card. It holds no records and is wiped with the account caches.
- **A count pill is always drawn.** `ChipCount` holds its place empty until the figure arrives, and shows 0 as 0.
- A mounted register keeps the real toolbar with its loading state, and only the count becomes a skeleton inside its fixed-height line.
- **A summary strip holds one height.** A strip whose notes can arrive with the data reserves its notes row in both states, at its own chosen placement, so the toolbar under it never moves as the figures land.
- The row skeleton covers wide columns and phone cards in the loaded geometry, and virtualized rows start from a fixed estimate before measurement.
- **A loading frame holds the register's real row actions.** Each register's skeleton renders the same three-dot trigger every row shows, disabled, so the action column and card foot start at the width the rows will keep.
- **One set of column widths.** `RegisterColumns` and `registerTableStyle` ([register-loading.tsx](src/main/ui/components/register-loading.tsx)) give the loading table and the loaded one the same fixed columns, so nothing moves sideways on a first load, on a reload or while scrolling.
- **No wait before the frame.** The loading frame is there from the first frame. Only its grey bars hold back (`--delay-loading-skeleton`, 180ms) and then come up over `--duration-skeleton-rise` (300ms), so a quick answer never flashes grey. Bars that take over from other bars do not wait ([skeleton-presence.ts](src/main/ui/lib/skeleton-presence.ts)).
- **One set of rows for one list.** Every register passes `keepRowsWhen` ([query.ts](src/main/lib/query.ts)) as its `placeholderData`: the same list keeps its rows, any other list shows its own frame.
- **Code before the press.** A dialog, sheet or menu registers its code with `warmLater` ([warm-code.ts](src/main/lib/warm-code.ts)), which loads it once every page is in.
- A route skeleton renders the page's own primary action with its real label, disabled, so the action is in place before the page mounts: on a phone that is the floating capsule in the shell's host, at its final place and size, with the More circle beside it when the page has one, and it never appears after the rows do. Job work and Challans both name the action **New challan**.
- The boot skeleton mirrors the real chrome while auth resolves, and the shell keeps the floating action's bottom clearance, so the scroll extent never jumps when the real rows land.
- **No totals and no paging.** A zero-height anchor holds the end so a virtualized list keeps its measurement and its load trigger. There is no bottom count footer, page-size selector, page numbers, previous and next, or routine load-more button.
- The end band spans the full card width on a phone, mounts only while a batch loads or has failed, and keeps clearance for the floating action.
- On an empty register the create action stays in the page header and is never repeated in the empty state. Empty copy leads with a concise title, adds one optional sentence only for a real rule or consequence, and holds text at a 46-character measure. **Clear all** appears once, in the empty state.
- Appending or failing a batch preserves rows, scroll anchor and keyboard focus, and a failed batch offers inline **Try again** without clearing the list or the draft.

[register-chrome.tsx](src/main/ui/components/register-chrome.tsx) and [public-skeletons.tsx](src/main/ui/components/public-skeletons.tsx).

### Home

- **Greeting.** Plain type over the board, styled by [home-greeting.css](src/main/ui/components/home-greeting.css): **Good morning**, **Good afternoon** or **Good evening** in the normal ink, the name in the theme's `--primary`, and the weekday, date and time in muted text. It never gets a box, a fill, a gradient or an icon. Wide puts the date at the far end of the same line, inside the page's top room; phone puts it under the words. The loading frame draws the same greeting, so nothing below it moves. Hours are owned by [spec.md](spec.md).
- Home is the board: three columns of orders for the active company, **Not sent**, **With job worker** and **Ready to deliver**, each with its count. Rules: [spec.md](spec.md#one-job-for-each-page).
- **Control line** as on every list page: search, **Filters** (Party, Job worker, Denier, Color) and sort, oldest order first by default. They act on all three columns together.
- **Wide:** the columns fill the window's height and each scrolls by itself under a head that stays put, with the shared [scroll edges](#scroll-edges). **Phone:** the three names are the chip row, one column shows at a time, and the page scrolls.
- **A column is a quiet tray** in `--table-head-surface`, and its cards stand apart on it, 8px from each other. With one column at a time there is no tray and no heading, because the pressed chip names it, and **Select** sits at the end of the count line.
- **A card** shows the color and denier, the party and order number, the job worker when known beside a small factory icon, the quantity for its own column and any rejects. It has no progress bar and no figures of other steps.
- **One button per card** in the outline style, **Send**, **Mark returned** or **Deliver**, then the plain three-dot menu with every row action. **Send** and **Mark returned** need Edit in Job Work, **Deliver** needs Edit in Challans.
- The three columns load together and appear together. A column owns its error notice with **Try again** and one muted line when empty. When all three are empty, one **Ready to start** state offers **Add a party**, **Add a denier** and **Make an order**, each only with Edit in its area; with none of them it reads **Nothing needs action**.
- **Mark returned** is a one-tap save through the shared `useMarkReturned` hook, with a toast offering **Undo** and **Add count**. **Return with count** in the menu opens the shared `ReturnSheet` in place.
- Right-click on PC and the three-dot menu share every action that applies: **Send to job work**, **Mark returned**, **Return with count**, **Make delivery challan**, **Open order**, **Edit order**, **Complete order** and destructive **Cancel order**.
- Ticking cards (Shift-click for a range on PC, **Select** or a long press on a phone) reveals a solid opaque selection bar showing how many rows are ticked plus **Send to job work**, **Mark returned**, **Make delivery challan** and **Clear**. The first enabled action takes the filled primary style, and a disabled action shows a short plain reason, such as **Pick rows of one party only**. It lifts clear of the phone's floating controls.
- Without Orders, Home offers one button for each page the person may open. With no area at all, it welcomes them by name and says an admin needs to give them access.
- Never sum quantities across different stages.

[process-overview.tsx](src/main/ui/components/process-overview.tsx) and [process-overview.css](src/main/ui/components/process-overview.css).

### Orders and order form

- Orders is one line for each order. The chips are **Open**, **Completed** and **Cancelled** with their counts, opening on **Open**. There is no progress, stage name or view switch in the list.
- For anyone who may edit Orders, the **Order settings** gear sits beside **New order** and opens **Order settings** as a window on a PC (full screen on a phone).
- A line shows the order number and party, its yarn (`Navy Blue · 20/1`, or just the denier when no color is set), the order date and the ordered quantity, cones first and kg quieter. The row opens the order.
- An empty Orders register shows a helpful message with a **New order** button.
- **New order** and **Edit** share one `WorkPage` form at `form` width, for one order. **Party** and **Address** stand first, then a hairline, then **Denier / quality**, **Color**, **Cones**, **Rough weight**, **Job worker** and **Order date**, two fields to a row on a PC and one on a phone. The heading names the number the order will get (`Orders / New order / ORD-5`). There is no table, no **Add order** and no second order in the form. **Edit** adds **Note** at the end. Choosing a party fills in its first saved address, and changing the party changes it. An error marks its field and shows one notification. The success notice names the order (**ORD-5 saved**) and the order opens.
- **Edit order** opens as a popup window on a PC (`WorkPage` with `form` width) and full screen on a phone, holding the same fields for one order plus **Order date** and an optional **Note**.
- **Detail** uses `WorkPage` with `compact` width and the shared [record views](#record-views) layout, titled `ORD-N / Party` (for example `ORD-4 / Shah Textiles`). It opens with the seven aligned figures (`Ordered`, `Sent`, `Good`, `Rejected`, `Lost`, `Delivered`, `Left`; cones main with kg quieter below, kg as the unit when only kg exists, zero muted, rejected and lost above zero in danger, uncounted returns reading **Not counted**), then the facts (one status badge showing stage while open or status when closed, order date, denier, color, job worker, weight difference only when known and not zero, completion or cancellation reason when present, wide address and wide note). Underneath sits one **History** table (`Date`, `What happened`, `Record`, `Cones`, `Weight (kg)`, `Note`), oldest first, linking each challan or lot number directly when the person may open it. The next-step button (**Send to job work**, **Mark returned** or **Make delivery challan**) is the main action while work remains; **Complete order** sits in **More order actions** unless nothing is left to do, **Edit order** stays in **More order actions**, and **Delete order** sits at the start of the window action bar (end of the page on phone).
- A deleted or missing order opens a not-found state that offers the way back, never a retry.

[order-rows.css](src/main/ui/styles/order-rows.css) and [record-view.css](src/main/ui/components/record-view.css).

### Calculator

- **One layout everywhere, top to bottom:** past sums, the screen, the keypad. A finished sum moves up one step into History, and nothing ever covers the keys. Hosts change the frame and the key size only.
- **Two hosts.** An attached 288px column on wide web and desktop windows from 768px (left by default, or right). A full-screen page on phones, on Android at every width, and when unsaved work holds the wide shell below 768px. The calculator never floats.
- **Attached column:** the sidebar closes to its icon rail and a 288px column in its tone opens beside it on the left (starting under the wordmark row, hairline on its right edge) or on the right edge (starting beneath the top bar when one is present, or at the window top with no top bar, hairline on its left edge). The page, sticky bars, actions, scroll area and wide corner notifications move over so nothing is covered, while work tabs, the top bar and window controls keep their full width and position. Opening and closing travel on one shared step, mirrored on the right, and swapping sides is one clean cut with no bounce that keeps the sum, history, focus and sidebar state. DOM and Tab order follow the visual side (left between sidebar and page; right after the page). It stays open through page changes. Closing it brings the sidebar back as it was. From 1100px the sidebar can still be opened beside it, and one opened that way stays open afterwards; from 768px to 1099px opening the sidebar closes the calculator (keeping sums) and narrowing below 1100px with both open keeps the calculator and drops the sidebar to its rail. Lists choose cards or one-line rows by the width that is left ([use-compact-desktop-list.ts](src/main/ui/hooks/use-compact-desktop-list.ts)).
- **The bar** reads **Calculator** at the start and ends with two quiet square buttons: **Move to right side** (when on the left) or **Move to left side** (when on the right), with the matching tooltip, then **Close calculator**. The side is remembered on the device.
- The **Calculator** icon in the sidebar's top row, between Search and the toggle, opens and closes it and keeps the hover fill while it is open. Escape inside it closes it and returns focus to the opener.
- **History** takes the room the screen and the keys leave. Each row holds the sum at the start in muted ink and its result at the end in weight 600; the newest rests beside the screen, and overflowing sums soften through the shared fade ([Scroll edges](#scroll-edges)). Tapping a row puts its result on the screen. **Clear** empties it. An empty History says **Finished sums appear here**.
- **The screen** is one framed card on `--card` and `--radius-surface`: the sum in one muted line, the answer as the loudest type on the instrument, then **Copy** at the start and the running total, for example `= 1,25,000`, at the end. A long answer shrinks to one line instead of moving the keys, and an error replaces it in the destructive ink.
- **Keys** are one four by five grid on `--radius-capsule`: crisp rounded keys on wide layouts, full capsules on a phone. Four tones carry four jobs: digits on `--card`, **C**, backspace and percent one step darker, operators tinted from the skin's primary, and **Equals** solid primary. The waiting operator deepens. Every key flashes when typed and gives a short haptic tap, firmer for **Equals** and **Clear**.
- **Key size:** 44px attached (36px in a window under 620px tall), `clamp(48px, 8.4dvh, 72px)` on the page, and never under the touch minimum on a coarse pointer. A short touch window hides past sums so every key stays reachable.
- **The page** keeps the shell's menu circle, centered **Calculator** title and close circle on phone; when unsaved work holds the wide shell below 768px it shows its own centered **Calculator** title and close circle, and widening back returns to the attached column with sums kept.

[calculator-surface.tsx](src/main/ui/components/calculator-surface.tsx) with [calculator-dock.tsx](src/main/ui/components/calculator-dock.tsx) and [calculator-page.tsx](src/main/ui/components/calculator-page.tsx).

### Weight input

- Every weight field uses `WeightInput` and is always kilograms (kg), up to 3 decimal places. There is no grams view or unit switch.
- **Wide and phone:** use the same input group, with the value and unit inside the field at the shared height and radius.
- Use the shared plain focus edge, the standard invalid edge and a phone numeric keyboard for editable fields.
- **Editable and read-only:** editable fields use a `--card` fill with a `--input` border. A read-only derived figure such as `Net` and other locked read-only fields use a soft `--muted` fill with a thin `--border` edge, matching input height, radius and padding, with the value left and unit right. They show no hover, focus or caret, keeping them distinct from editable inputs.

[weight-input.tsx](src/main/ui/components/weight-input.tsx).

### Tare on a challan

- **Tare bar:** `TareBar` sits directly above the boxes or items of every challan form. Each chosen tare item is one tag with its name and weight, for example **Paper tube** `0.025 kg per cone`, and **Add tare** ends the row. A tag that skips some rows says so: `1 of 2 boxes`.
- **Add tare:** ticks tare items from Masters, or adds a **One-time weight** with a **Per cone** / **Per row** choice. It opens beside the button on a PC and as the bottom island on a phone.
- **A tag opens its rows:** untick a row to leave the item out of it, **All boxes** to switch every row at once, or **Remove from challan**.
- **Row figures:** **Packing tare** is the only tare field a person types in. **Total tare** joins the row once the challan has a tare item; it and **Net** use the read-only muted box. On a phone both share one line under the fields.
- **Total tare opens its working** (`TareWorking`): gross, packing tare, each item (`50 × 0.025`), total tare and net, in that order. Hover on a PC, tap on a phone. On a form each item has a tick box to leave it out of that row; on a saved challan the working is read-only.
- **The summary owns the totals:** see [Challan rows and foot](#challan-rows-and-foot). Under **Total tare weight** it shows `Packing 1 + items 2.5` when both parts are above zero.
- Saved challans show the same gross and tare line under the total and list their **Tare items** among the facts.

[tare-controls.tsx](src/main/ui/components/tare-controls.tsx).

### Challan rows and foot

- **Lot cards on a PC:** every lot is its own card (`LotTable` in `br-lots`) with `--space-5` between cards, so two lots never read as one table. A card holds four things and no more: the lot's number, denier and color, each under its own label, with its order and badges beneath; one hairline; the box headings (`br-head-row`) and the boxes; and **Add box** with the lot's count. No tinted band, no second line and no box around a figure the app works out: **Net kg** and the total tare are plain text, so only fields look like fields.
- **Lot columns:** all cards share one set of column tracks. Lot, denier and color start and end where a box field below them does, and the color takes the columns that are left. The last column holds only remove buttons. Saved challans use the same cards, read-only. On a phone the lot's fields lead its card: lot and denier on one line, color on the next. Print-only items keep these fields in each row, because each item has its own.
- **Box / Bag:** `PackSwitch` leads every row. It only decides the printed word ([spec.md](spec.md#printing)).
- **Foot:** `ChallanFoot` puts **Remarks** on the left and the summary on the right, three parts to two, ending level. On a phone the summary follows Remarks.
- **Summary:** total boxes, cones, gross weight, tare weight and, closing the list in stronger type, net weight. It is always there, at zero on an empty challan. Print-only challans add **Total bags** once a bag count is entered.

[challan-summary.tsx](src/main/ui/components/challan-summary.tsx), [pack-switch.tsx](src/main/ui/components/pack-switch.tsx).

### Recycle bin

- Same search, filter, sort, automatic loading and dialog language as Orders.
- A row keeps its **Restore** action from the shared definition. The page needs the Delete switch, and only records the person may restore offer it.
- The phone facts line leads with the deletion time (**Deleted yesterday**) so the two-line clamp never cuts it, then the record type, the firm when the entry is firm-scoped, and the description. Shared masters and color recipes show no firm label. Wide deletion and restore-until dates read in full foreground.
- Wide columns share spare width proportionally rather than pinning the record column, and the restore-until text wraps in the card footer under enlarged text.
- One quiet note above the records explains retention in every bin state, including loading and empty, so the card keeps its place when data lands; the empty state only names the bin, and [spec.md](spec.md) owns the retention rule itself.

### Logs

- Managers only, in the sidebar **Manage** group beside **Recycle bin**. Newest first, grouped under day headings (**Today**, **Yesterday**, then the date).
- One row for each change: an action badge (**Added**, **Edited**, **Deleted**, **Restored**) and the record's title, then who, the time, the firm and the area on one muted line. Changed fields follow as `Field: before → after`, with a blank value shown as **Blank**. Unchanged fields never appear.
- Wide rows put the changed fields beside the title; phone rows stack them.
- The toolbar has search, the [date range](#date-range) and the **Area**, **Action** and **Firm** filters, and no sort. The next page loads near the end of the list. The count shows once every match is loaded.
- There is no restore or other action anywhere on the page.

[history.tsx](src/main/ui/pages/history.tsx) and [history.css](src/main/ui/styles/history.css).

### Users

- Managers only, in the sidebar **Manage** group. The list holds the people the signed-in manager may change: staff for an admin, admins and staff for the main admin.
- Register columns: **Name**, **Role**, **Phone or email**, **Status** (**Active**, **Blocked**), **Last seen** and the three-dot menu. Phone cards carry the same facts. Search covers name, phone and email.
- Row menu: **Edit**, **Create code**, **Devices**, **Sign out everywhere** and **Block** or **Unblock**. A blocked person offers **Edit**, **Devices** and **Unblock**. **Block**, **Sign out everywhere** and signing out one device each ask first.
- A name opens a detail page following [Record views](#record-views): a facts card, **Access**, **Devices** (each with **Sign out**), and **Block** or **Unblock** alone at the end. **Devices** from the row menu opens the page at that list.
- **Add** and **Edit** follow [Windows and pages](#windows-and-pages): **Name**, **Phone** and **Email** with one line saying at least one of the two is needed, **Role** (a **Staff** or **Admin** choice for the main admin, a locked **Staff** for an admin), then **Access**.
- **Access** is one row for each area with a segmented **Hidden**, **View**, **Edit** choice, one switch **Can delete and restore**, and the presets **View everything** and **Edit everything**. An admin has no access rows, only **Admins can do everything.**
- Saving a changed phone number or email asks first, since it signs the person out everywhere.
- **Create code** opens a dialog with the code large in two groups of four, **Copy**, its expiry time and one line: call the person on their saved number, they enter their phone or email as usual, then type this code. The code is gone when the dialog closes.

[users.tsx](src/main/ui/pages/users.tsx), [components/users](src/main/ui/components/users) and [users.css](src/main/ui/styles/users.css).

### Access in the interface

Rules: [spec.md](spec.md#users-and-staff-access). The interface hides what a person may not do; the server checks every action.

- **Hidden** area: no sidebar row, work tab, Home lane, search result or shortcut. A direct link shows **You do not have access** with **Go home**.
- **View**: records open and print, with no add, edit, status, send or return control, no selection boxes and no draft list. Master and color recipe rows open their read-only view.
- **Delete** switch off: no delete or undo-return control, and no **Recycle bin**. Discarding a challan draft needs only **Edit**.
- Firms are added, edited and deleted by managers only.
- A change of access applies while the app is open: the workspace reloads under the new access and a page that is now closed shows the no-access page.
- [route-access.ts](src/main/ui/lib/route-access.ts) owns which pages and tasks open, and [use-access.ts](src/main/ui/hooks/use-access.ts) answers screens. No screen checks a role itself.

### Masters

- One route with shared chip tabs: companies, parties, colors, denier and quality, and tare items. The active list lives in the URL, and the tabs wrap wide and scroll in one row on a phone. The five lists start empty with no built-in records.
- Standard page width and the shared `RegisterToolbar`. On wide layouts the chip tabs sit above one controls row holding the search field, the full sort select and the **Add** action, aligned with the page content edge. On a phone the shared floating Filter / Sort circle sits beside Search, never on the heading row. These lists currently sort only, so the phone circle's glyph and accessible name are **Sort**; a future filter field uses **Filter and sort** instead. Shared lists are company-independent.
- Wide tables give each fact its own column: **Companies** show **Name**, **Phone**, **Email** and **GST number**; **Parties** show **Name**, **Phone**, **GST number** and right-aligned **Addresses**; **Tare items** show **Name**, right-aligned **Weight (kg)** and **Applies to**; **Colors** and **Denier / quality** show **Name**. The **Actions** column appears only when this person can edit or delete. Phone cards show the name beside the three-dot menu with a quiet facts line below when the record has details.
- One **Add** action per list. Views and forms use `WorkPage` layers over the register (`new`, `view:<id>`, `edit:<id>`): centered windows at `--form-dialog-w` on a PC and full screens on a phone. Tapping a row name opens the record view for anyone who may view Masters, including viewers and non-managers on Companies. **Edit** is the main button in the view and stays in the row menu; **Delete** sits apart at the bottom start of a PC window or at the end of a phone page for people who may delete, moving the record to the shared Recycle bin. Saving an edit opened from a view returns to that view with the updated values, and closing a view returns focus to the row.
- Record views follow [Record views](#record-views): **Company** lists **Phone** (one number per line), **Email**, **Website**, **GST number**, **PAN number** and wide **Address**; **Party** lists **Phone**, **GST number** and an **Addresses** table (when it has any); **Color** and **Denier / quality** show a **Color recipes** table (**Denier** or **Color** linking to the recipe view, small woven **Shade** swatch, and **Note**, empty text **No color recipes yet.**) for people who may view Color recipes; **Tare item** lists **Weight (kg)** and **Applies to**. Blank facts are left out.
- **Companies** keep one phone list and optional GSTIN and PAN identity text. **Parties** form one list for customers and job workers; a party can be a customer, a job worker, or both.
- **Phone numbers** in the Company form stack one below the other, each the shared phone field with its remove button beside it, and **Add phone** below on the left.
- **Tare items** hold `Name`, optional `Weight (kg)` (up to 3 decimals, blank reads `0 kg`) and `Applies to` (`Per cone` / `Per row`, default `Per cone`) as a tick-wise choice where the selected option shows a check mark. `Name` and `Weight (kg)` pair on one row wide and stack on a phone, with `Applies to` below. Lists and pickers show weights in kg with the applies label, for example `0.025 kg · Per cone`.
- Related fields pair wide and stack on a phone, long text starts at two rows and resizes only with a pointer, and a failed save shows an error notification.
- Every trailing more-details row sits in one disclosure group and opens itself when a field inside holds a value or an error. Optional selects offer **Not specified**.

### Challans, drafts and Color recipes

- Persisted workspace at challans sharing one layout sheet. Business rules, numbering, stock effects and draft rules live in [spec.md](spec.md#orders-job-work-and-challans).
- **Rows lead with the action that matters** inside the three-dot menu: challans menus list **Print** and **Print 3 copies** first.
- **Challan settings**, the gear beside **New challan**, opens the challan types. The list holds every type of challan in one row shape, and a job work challan sent without a weight reads **Not weighed**, never zero.
- **New challan:** one form frame for every type. **Challan type** is the first field, then **Challan date**, the party or job worker, and the address, in that order for every type, with the next number in the title: `New challan / JW-1`, or `New challan / No number`. Picking a type that needs the other form asks before dropping typed work. With no fitting type, the **Add challan type** form opens in its place with one line saying it is set up once.
- **The number in the heading** of a challan form can be changed where it stands ([Typing a number](spec.md#typing-a-number)). At rest it is plain heading text, with no box, edge or icon; on a PC the pointer turns to a text cursor and the digits take the full ink on hover. Pressing it puts a field around the digits alone (`.number-box`: `--card` fill, `--shape-sm` corners, the normal field focus edge, or `--destructive` when the number is refused), in the heading's own type, with the prefix and suffix as plain text beside it. Accepting or leaving it takes the box away again. On a phone the whole header title is the 44px target, the other words shorten before the number does, and a tap opens the small bottom popup with the one field and the number keypad. The sequence and edit questions share one popup and never follow each other. A draft, **No challan** and a record view cannot be changed here.
- **Challan settings** is a window of one card with a table of types (**Name**, **Type**, right-aligned **Next number** and **Actions** on a PC; compact cards on a phone). Tapping a type name opens its view (**Type**, **Next number**, **Restarts every 1 April** as **Yes** or **No**, and wide **Terms** when set), with **Edit** as the main button and **Delete** apart for people who may delete. The row menu keeps **Edit** and **Delete**, and **Add type** opens the form directly. The form asks **Type** as three tick rows with a one-line meaning each (a plain line once it is fixed), then **Name**, **Numbering** (**Prefix**, **Start from** or **Next number**, **Suffix**, a muted row showing the number exactly as it will print, and the 1 April switch) and **Terms**. A quiet line names another type that numbers the same way. [challan-types.css](src/main/ui/components/challan-types.css) owns it.
- **Printed documents** (challans) follow one print identity and never read app tokens or the screen theme: system text on canvas with a light color scheme, millimetre and point sizes, Arial with a Georgia masthead. Blank firm or party GSTIN, PAN and contact phone lines are omitted from printed challans.
- They use black rules and bold weight instead of fills, because the desktop print window prints no backgrounds, so the challan's column head prints as bold text over a heavy rule. Challan copies are 105 by 148 mm with a dashed cut line.
- A record's name opens a read-first detail window (a page on a phone) following [Record views](#record-views): the five figures (**Net weight**, **Gross**, **Tare** with packing and items split below when both are above zero, **Boxes**, **Cones**), then facts (**Challan type**, **Date**, **Financial year** only when numbering restarts every year, **Order** with the **Order completed** badge when the whole challan is for one order, wide **Tare items**, wide **Address** and wide **Remarks**), then one neat table per lot with its lot, denier and color in the table heading line (plus **Order** and **Order completed** when lots belong to different orders), empty columns hidden across the challan, units in headings, and **TareWorking** intact. Print sits behind more, and **Delete challan** uses the shared `danger` slot. The challan list shows **Financial year** only when the challan type restarts every year.
- Editing a deleted entry opens the shared not-found state, which names the recycle bin instead of a purge date and offers the way back rather than a retry.
- Every challan form ends in the shared [foot](#challan-rows-and-foot) with Remarks and the summary.
- **Challans** put type, date and party with its delivery address beside it in the shared three-column header. There is no header Order picker on either type ([spec.md](spec.md#orders-job-work-and-challans)).
- **Delivery challan yarn cards and box rows:** The **Yarn** section holds the tare bar and one card per yarn lot. Opened from orders, the form fills party, address and one card per order with denier, color, order number and the returned lot with yarn left (offering a picker when several returned lots exist), placing focus on the first box's **Gross kg** field. Each box uses the shared `BoxRows` editor ([box-rows.tsx](src/main/ui/components/box-rows.tsx), [box-rows.css](src/main/ui/components/box-rows.css)) with normal resting borders, quieter automatic numbers and derived **Net kg**, **Add box** copying cones and focusing gross, and `Enter` advancing through the row and adding a box from the last field. Live progress reads `75 of 95 cones ready` or, when uncounted, `75 of 100 sent`. Over-delivery stays allowed with a calm note such as `5 more than the 95 ready.`. **Order completed** is a plain inline switch beside the count; only the uncounted-short ask state gets the soft warning tint with a short question. Without an order, choosing a party with ready rows shows those rows (plus **Add yarn without an order**) with no empty starter card; once rows are ticked or passed from Orders, the picker folds to one line (`Add more from <Party> (N ready)`). A standalone card titles itself **New yarn** until a denier is chosen. Only party, denier and box weight above zero are required. Editing or deleting a challan states when it reopens orders finished by that challan. [challan-delivery.css](src/main/ui/components/challan-delivery.css) owns these surfaces.
- **Challan chips** use the Orders chip row (`.orders-stage-chips` with `.section-chip`), first on the page: **Drafts**, then one chip for each challan name. There is no **All** chip. Every chip shows its count, **Drafts** also at 0. The chip owns the choice, so no filter tag repeats it. The page has a [date range](#date-range) and no **Filters**. Changing the chip moves nothing above the list.
- **One line of totals:** the count line reads `6 challans · 831.45 kg · 9 boxes`, and `Showing 2 of 6 challans · 220 kg · 3 boxes` while a search or filter narrows it. Under **Drafts** it reads `3 drafts`. The page has no totals box.
- **Drafts** fill the same table and the same phone cards as challans, column for column: the party or job worker with the last-saved day, the type and date, boxes, lots and cones, and the net typed so far. The row opens the draft, and its three dots hold **Open** and **Delete**. A draft shows no challan number and cannot print ([spec.md](spec.md#challan-drafts)).
- **Tare:** every challan form and saved challan follows [Tare on a challan](#tare-on-a-challan). Print-only items also keep **Bags**.

- Address sits beside Party in the header, disabled with **Choose party first** until a party is chosen, reading **No saved addresses** when the party has none, listing the saved addresses directly, selecting the party's first address when picking a party, and offering **None** to clear it.
- **Save draft**, **Save & print** and **Save challan** sit in the form's action row. **Save draft** stores the current fields without required-field validation and the saved notice points to Drafts in Challans. **Save & print** sits beside **Save challan**, and the saved notice offers **Print** once the server returns the record id, returning to the calling page when opened from another screen.
- **Color recipes** uses one register with the shared register toolbar, search and one **Add recipe** action, sorted by Denier, then Color. Views and forms use `WorkPage` layers (`new`, `view:<id>`, `edit:<id>`): centered windows on a PC and full screens on a phone. Tapping a tile opens the recipe view for anyone who may view Color recipes, showing the woven swatch large on the left (stacked above the facts on a phone; omitted with no empty box when no shade is saved) with **Denier**, **Color** and optional **Note** beside it in one calm block and no hex code. **Edit** is the main button and **Delete** sits apart for people who may delete, moving the recipe to the shared Recycle bin. The create form reads **Add recipe** and the edit form reads **Edit recipe / <Denier · Color>**. The form holds a required **Denier** picker (active Qualities), a required **Color** picker (active Colors), an optional **Note** field (at most 1,000 characters) and an optional **Color swatch**. Renaming a Denier updates its recipes live. Each record menu offers **Edit** and **Delete**. Saving an edit opened from a view returns to that view, and closing a view returns focus to the tile. Fields and rules are owned by [spec.md](spec.md#masters-and-color-recipes).
- Color recipes default to thick **List** rows, with a **List / Grid** segmented choice in the wide toolbar and above the phone register. **Grid** paints two columns on phone, four from 768 pixels and five from 1280 pixels. Both presentations virtualize their rows and memoize unchanged records, so large lists mount only the visible window. Each record holds a woven yarn band at 5px strand height in the saved recipe color, with its Denier, Color, optional note and menu. List rows place the swatch beside the text; Grid tiles place it above the text. Tapping the yarn or label opens the recipe view. The band uses the shared grain, drift, twist and strand tokens from `yarn-swatch.css` and `globals.css` with no animation. An unscanned recipe keeps the same record height in the list and grid with a muted dashed empty swatch slot.
- The recipe dialog's **Color swatch** field shows a generous woven yarn hank preview at 8px strand height with the saved hex beside the field label, plus **Remove** to clear it. **Scan color** shows on phone only; wide web and Desktop hide it. On phone, **Scan color** opens the fullscreen **Scan yarn color** dialog with two tabs, **Camera** and **Photo**. Rules for detection and the single slider are owned by [spec.md](spec.md#masters-and-color-recipes). **Camera** shows a generous 220px corner-bracket aim frame with no center dot, a torch toggle when supported, live automatic detection, and a quality hint. **Photo** automatically reads a chosen image with no tap: a synced canvas overlay sits on the photo, dims non-yarn areas with `--yarn-scan-dim`, tints detected yarn cells with `--yarn-scan-tint`, outlines the detected area with `--yarn-scan-edge`, and a small status pill at the bottom of the photo stage reads **Auto-detected**. **Change photo** sits under the photo; there are no tap, Auto, white-card, reset-light or tune controls. Directly under the 6px-strand `YarnSwatch` preview sits the single **Shade** slider: label **Shade**, full-width track with **Darker** and **Lighter** ends and a live dark-to-light gradient built from the base color. The slider uses a 44px touch height, unclipped thumb focus rings, card thumbs with primary borders and token-only styling. The result meta line shows the quality hint and adjusted lowercase hex. **Use color** fills the form swatch and closes the scanner; the footer keeps **Use color** full width on phone and stays compact so the photo stage remains generous on small phones.

[draft-forms.css](src/main/ui/styles/draft-forms.css) and [screens.css](src/main/ui/styles/screens.css).

### Job Work

- **Job Work (`/job-work`):** Yarn tracking only; **New challan** sits on the control line and opens the send form in Challans and returns here. One place with no `Sent` and `Received` tabs. The chips are **Job workers**, **Returned** and **Rejected**, each with its count, opening on **Job workers**. **Job workers** shows one row for each job worker in the same list area: sent, good (plus `not counted` when any return was not counted so the numbers add up), rejected, lost and pending (cones first, kg second), plus cones sent in advance without an order. Opening a job worker shows the lots they have now in the same place, with the name as a removable tag; Back or removing the tag returns to the job workers. Searching under **Job workers** lists the matching lots that are out now. **Filters** offers **Order**: All or **No order**. Order numbers never break mid-token; **Mark returned** (or **Assign to order** when unassigned) sits in the Actions column beside the three-dot menu. Rejected cones list in one place with checkboxes, a primary **Send for re-dyeing** button shown once any item is ticked, and a quiet outline **Remove** button (with Undo). [job-lots.css](src/main/ui/components/job-lots/job-lots.css) owns it.
- **Job Work send, return and detail:** The send form opens in Challans as **New challan** and puts **Challan type** (the job work types plus **No challan**, which saves without a number or printing), **Challan date**, **Job worker** and **Address** (placeholder **Choose job worker first**) above its lots (heading with editable automatic **Lot**, **Denier**, optional **Color** and linked order/re-dye chips) using the shared `BoxRows` component (**Box / Bag**, automatic **Number**, **Cones** with past-count suggestions, **Gross kg**, **Packing tare**, calculated **Net kg**; normal input borders, quieter automatic numbers and net). **Add box** copies cones from the last box and focuses gross; `Enter` advances fields and adds a box from the last field. Live progress reads `75 of 100 cones`. **Remarks** and the summary close the form. Opened with `rows=`, orders group by job worker (`1 of 2`) and merge matching denier, color and worker into one lot using remaining `toSendCones`; opened with `redye=`, lots prefill from selected rejects. **Save draft** stores a `job_work` draft listed in Challans Drafts. Returning is one tap through the shared `useMarkReturned` hook: **Mark returned** saves immediately as not counted with a toast offering **Undo** and **Add count** (which edits that same return instead of adding a second one). **Return with count** in the menus opens `ReturnSheet` with the sent quantity as subtitle (no repeated summary box), **Cones back**, **Rejected** and **Weight (kg)** first, and **Return date**, **Rejected weight (kg)** and **Note** folded under **More**; when counted cones are lower than pending, a plain choice asks whether the rest stays with the job worker (default) or is lost. The detail view uses the same [record views](#record-views) family as orders and challans: figures (**Net weight**, **Gross**, **Tare**, **Boxes**, **Cones** when weighed; **Boxes** and **Cones** when unweighed), facts (**Challan type** when numbered, **Date**, **Financial year** only when numbering restarts every year, **Order** when the whole record is for one order, wide **Tare items**, wide **Address**, wide **Remarks**), then one section per lot with its single status badge, order and re-dye links, lot actions (**Set color / order** or **Edit color / order**, **Return with count**, **Mark returned** or **Reopen**), five lot figures (**Sent**, **Good**, **Rejected**, **Lost**, **Still there**), its box table without a repeated lot heading line, and its **Returns** table (`Date`, `Good`, `Rejected`, `Weight (kg)`, `Note`) with **Edit** and **Undo**. **Print** sits behind more when `makeChallan` is on, and **Delete job work** uses the shared `danger` slot with clear refusal text when in use.

### Devices and approval

- QR and typed-code approval share one outcome, one inline checking line, and the same pending and error states. QR quiet zones stay opaque and high-contrast in every skin.
- **Signed-in sessions** live inside Settings as the **Connected devices** section (`/settings?section=devices`). A **Sign in device** action row leads in its own card and opens the QR approval dialog over the Settings window; each signed-in user approves only their own new device ([spec.md](spec.md#qr-code-sign-in)). The **Signed-in devices** group follows: no search, filters, sort or paging, current session first, and one quiet line when no device is listed.
- Each row pairs a platform tile and the device name (carrying the **This device** badge on the current session) with a meta line reading the platform and **Active now** or the last active time, and one quiet three-dot menu holding **Details** and **Revoke**; Revoke appears only on non-current rows.
- **Details** opens the device popup; the list itself carries no inline diagnostics.
- The popup is a responsive dialog capped at 480px, with a 48px platform tile in its header and a body listing the last active time with a tabular exact stamp and the device's own user agent. Its footer puts destructive revoke before an outline **Done**.
- Revoking opens a stacked confirmation under a shared busy guard, so a row Revoke and a popup Revoke never overlap. Closing restores focus to the device's row or the section heading, scoped to the panel so a hidden Settings pane never takes focus.
- **Sign in device** opens with **Scan QR code** and **Enter code** in a morphing floating sheet with method, code, review and success steps on a phone. Camera scanning is phone-only, so wide PC web and Desktop skip the method choice and open straight on code entry in a content-sized dialog; **Scan QR code** never appears there.
- 16-character full codes accept paste, uppercase and group into fours, and a scanned request shows the claimed device and account before asking for the last four characters.
- The **QR scanner** is a phone-only full-viewport view with a fixed header and a live stage. Four equal corner marks outline a centered square capped by the 288px frame token, with a 64px feedback band reserved beneath. Only the outside dims, and only the inside decodes.
- The bracket is 4px thick, 36px long, rounded at 14px, over the scanner scrim: an own tone at 66 percent black in both modes, deepening to 78 percent at any raised contrast, so the white brackets keep at least 6.7:1 against it.

### Settings

- **Wide** is a floating window at most 960px wide and 720px tall with at least 24px of viewport clearance, painted in the page tone so its cards lift off it, on the overlay radius over a quiet scrim, with the shared circular close. Its left rail stretches the full height of the dialog (`min-block-size: 100%`) beside the scrolling pane.
- Its rail is the main sidebar seen inside Settings, so it uses the sidebar's own row tokens, and selection is kept on hover and press so every skin shows it. The rail groups the sections into two categories: **Account** (Account and Connected devices) and **App** (Appearance, Controls, Updates, and Permissions on Android).
- A **Search** field sits at the top of the rail, with the shared `/` keycap hint at its end. The `/` shortcut focuses it, it matches individual setting parts across every category, and choosing a result jumps straight to that part.
- The right column tops the scrolling pane with a header holding the `Settings / <Section>` breadcrumb, the single visible section heading and the circular Close button, separated from the pane below by a hairline `--border`. Any in-pane heading that repeats the section stays visually clipped.
- **One pattern for every section** ([settings-group.tsx](src/main/ui/components/settings-group.tsx)): a quiet group heading with an optional action, then one rounded card of rows. A row names the setting on the left, with an optional hint, and holds its value or control on the right; hairline dividers start on the row text. A row that is itself the action fills the row and leads with a 32px icon tile.
- **One control per kind of setting:** on/off is the shared `Switch`, a value in steps is the shared `Stepper` (minus, value, plus, with the end button quiet but still focusable), a short choice is the segmented control, and a color is a row of discs with a ring and tick on the chosen one and its name under the row label.
- Web and desktop keep account, appearance, controls, updates and connected devices. A shell exposing device permissions adds permissions between updates and connected devices. Settings defaults to appearance and preserves the workspace behind it.
- **Desktop background and startup:** closing the Electron window hides it and leaves the warm app in the background tray, with **Open** and **Quit** actions. **Controls** offers **Start with system** on Windows and macOS, disabled with an explanation on Linux, so the app is warm and minimized before anyone needs it.
- **Phone** is a full-screen page whose index files the sections as separate rounded cards, one per category under a visible category heading (**Account** and **App**, matching the wide rail categories and hiding **Permissions** off Android), each card at the surface radius with hairline row dividers inside it and inset focus rings, with no search field. It scrolls with the page rather than in a pane of its own.
- Every section is named once by the header (the centered phone header title or the wide section heading), with a back-to-settings action. Index rows are single-line: a 3-track grid center-aligns the leading 32px icon tile, the section label and the trailing chevron on one row 12px taller than `--touch-min`, with no description line below the label. Rows carry no current-value summary on the right side.
- Both layouts share the controls, the saved values and the section query.
- A section with one group needs no group heading, because the section title already names it.
- **Appearance** is one card: Color mode, Theme, Contrast and Text size.
- **Account** shows the signed-in user's name, their phone number and email when set, and their role as one row each.
- **AI connections** is one card with the **Allow AI connections** switch, then the connections as rows like the signed-in devices: name, one status line, its own switch and a three-dot menu. **New connection** sits in the list heading. The code window lists three steps, then **Address** and **Code** with a copy button each. The Connect page wears the approval page's card.
- Settings holds no user or Logs panel: managers have the [Users](#users) and [Logs](#logs) pages in the sidebar.
- **Edit profile** closes the main admin's name and contact card in **Account**. It opens a small window with **Name**, **Phone** and **Email**, and asks before a new phone or email signs them out everywhere.
- **Sign out** is a destructive action row in its own card at the end of **Account**. Connected devices opens as its own section inside Settings; the recycle bin, Logs and Users open from the sidebar's Manage group, not from Settings.

### Android permissions

- **First-run setup** is one screen on the sign-in page's own frame: the wordmark, **Set up this phone**, one line, one card of permission rows, and **Continue** at the bottom edge. It has no steps, no badges and no summary page.
- It opens once after sign-in while a permission is missing. Android closes the app when **Allow from this source** is switched on, so the screen keeps no progress of its own and simply shows what is still missing.
- **Continue** always works. It is outlined while an **Allow** is left and takes the primary fill once everything is allowed.
- **The row** is the same in the setup and in Settings: icon tile, title, one line saying what it is for, then **Allow** or a quiet green **Allowed** in the same room. A refused permission swaps that one line for what to do. A device without a camera leaves the row out of the setup.
- **Allow** asks Android again whenever it still can, and opens the right Android settings page when it cannot.
- **Settings permissions** is one card of those rows, with nothing above or below it.
- The permission prompt is a responsive dialog capped at 480px with the shared system notice header, one line and **Not now** beside **Allow**.
- Camera access shows one centered panel filling the stage until Android grants access, and a stream still blocked pairs an open-settings action with **Try camera again**.

### Codes

- **Typing a code:** one box for each character, in groups of four with a dash between them: `CodeInput` in [code-input.tsx](src/main/ui/components/code-input.tsx), styled by [code.css](src/main/ui/styles/code.css). The sign-in code has 8 boxes, an AI connection code 12, the end of a login code 4. The 16-character login code has four boxes of four characters. A code is always one line and never folds.
- One real field lies over the boxes, so the phone keyboard, code autofill, paste, small letters and screen readers work as in any field. The box being typed in takes the focus edge and a caret, a tap on a box moves the caret there, and every box turns red when the code is refused.
- **Showing a code:** `CodeText` sets the same groups in Inter at `--text-title`, semibold with open spacing and a quiet dash, with no frame. It is always one line: a long code gets smaller before it would fold.

### Sign-in

- Signed-out pages share one product identity, one appearance control and restrained panels.
- They lead with the `threads.` wordmark alone (the signed-out `BrandLockup`, set in `--font-brand`, with no icon box and no business name beside it), and the header shares the panel's own column.
- **One login screen for everyone.** One field with the shared sliding switch above it, **Phone number** and **Email**, then one code step. The switch opens on the choice used last on this device, **Phone number** at first, each side keeps what was typed, and switching moves nothing: both fields are the same height, and **Phone number** shows the country button at India `+91`. Sign-in rules and copy: [spec.md](spec.md#sign-in-otp-and-anti-abuse-security).
- **Code box:** one centered monospace field, placeholder `XXXX-XXXX`, showing capitals and numbers in two groups of four. Small letters, spaces, the dash and pasting are accepted; characters outside the code alphabet are ignored. Phones open the text keyboard with capitals and offer one-time-code autofill. **Sign in** works once all 8 characters are in, and one quiet line above it says a trusted person can give a code if none arrives.
- **Phone (below 768 pixels):** the form sits on the page itself with no card: the heading and field lead, and the buttons close the bottom of the screen, above the keyboard while it is open. The loading frame holds the same places, and the page scrolls when the viewport is too short. The approval page takes the same shape. There is no QR requester button; a signed-in phone scans QR codes from Settings -> Connected devices -> **Sign in device** or the camera link `/login/scan/<id>`.
- **Wide (768 pixels and up, web and Electron):** one unified `--card` surface at `--radius-surface` pairs the single-box sign-in form on the left with a `--sidebar` QR companion panel on the right, separated by one crisp internal `--sidebar-border` hairline. The form pane keeps its heading and field at the top and its buttons on the pane's bottom edge, level with the end of the QR pane, and the QR starts automatically once the Turnstile token arrives, with the spinner and **Starting…** until then. The QR quiet zone stays opaque white with dark ink in every skin and mode.
- **Browser check:** Turnstile runs unseen and takes no room in either panel. Its widget appears only when a visitor has to act, in the current light or dark mode, as one line where the panel is at least 300 pixels wide and in its compact square below that.
- The primary sign-in action rests on a quiet `--muted` fill with `--muted-foreground` ink and a `--border` edge while disabled, and keeps its primary fill with the spinner while a request runs.
- The code prompt uses neutral copy: **Enter code** and **Code**. User-facing sign-in and code prompts never name Telegram or any delivery service.
- A rejected code stays visible for correction and shows the error notification.
- The QR wait keeps **Waiting for approval. Keep this page open** visible, and the 16-character login code sits under the QR code as [Codes](#codes) describes.
- An expired session shows one status notice: **Your session ended. Sign in again. Anything you had not saved was not kept.**
- A signed-in unknown route is a centered compact empty state with **Page not found** and **Go home**.
- A page crash uses the same stage with **This page could not open**, one sentence saying saved records are safe, **Try again** and a **Go home** link. This is the one empty state allowed two actions.

### Download app

- **Download app** is a signed-in shell page in a plain browser only. Its entry appears in the wide sidebar, wide Search and the `+` new work tab menu, and never in the phone drawer or phone Search. Access and navigation rules live in [spec.md](spec.md#navigation-and-screen-memory).
- It uses a narrow `--content-max-download` column (640px) with the standard **Download app** page heading and one quiet `Version X` line.
- When the detected device has a published build, one main `--card` shows its icon tile, platform name, build detail (plus file size where the manifest provides it) and one primary **Download** button.
- Underneath sits one compact `--card` titled **Other devices** (or **All devices** when no detected device has a published build) with one row per remaining platform (Windows, macOS, Linux, Android). Single-build rows carry one quiet **Download** button with the variant in quiet text (**Apple Silicon** for macOS, **APK** for Android); two-build rows carry **64-bit** and **ARM** buttons. Every button carries a full accessible name such as `Download for Windows, 64-bit`.
- Only published builds are listed, with no Web app card, no file-extension badges, no **For your device** badge and no marketing copy. Below 768 pixels, actions expand full width across each card row, and coarse pointers keep 44px touch targets.
- Loading keeps the card layout with disabled buttons and a version placeholder. When release information is missing or empty, one quiet info notice reads **Downloads are not available right now.** with **Check again**; a failed refresh keeps working links on screen.

### WhatsApp tab

- Which shells and windows carry the tab is a capability rule owned by [spec.md](spec.md) Section 5.1 and Desktop: WhatsApp sharing. WhatsApp opens inside one dedicated work tab in the main Electron window, and the existing strip handles switching, closing and reordering, with no second window.
- **Opening it without a share.** On Desktop wide layouts, WhatsApp appears in the wide sidebar menu and in the `+` new work tab menu under a **Desktop** group. Either entry opens the single WhatsApp tab, or selects it when already open. Web, Android and phone layouts never show these entries.
- **The WhatsApp mark is the real WhatsApp logo**, stored in the app ([whatsapp-mark.ts](src/main/lib/whatsapp-mark.ts)) and drawn at sibling icon size in the surrounding icon color so it matches sibling icons in every context, state and theme: the work tab at the icon step in the same box as other tab icons, the wide sidebar link, the `+` new work tab menu and the covered canvas. In the tab strip it rests muted and takes the primary color when the tab is active, like every other tab icon.
- **Share on WhatsApp** is an outline loading button beside **Print challan**, wrapping below when tight and hidden on web, Android and any window below 768 pixels. One loading notification is updated in place for pending, success and failure.
- **The in-tab toolbar** is one compact row on the page background matching `--work-tab-bar-h` (48px on wide fine pointers, 56px on coarse pointers, growing for enlarged text), with `--space-4` side padding and a single `--border` hairline separating it from WhatsApp.
- The left group pairs the quiet ghost account button and the reload icon button (`--radius-control`, small wide size, 44px on coarse pointers) with one `--space-1` gap. The account button shows the status dot (in color and in shape), the account name (up to 320px, with tooltip and accessible name carrying the real state) and a chevron; reload keeps its spinning state, tooltip and disabled rules.
- **The WhatsApp accounts popup** is a compact shared `Dialog` titled **WhatsApp accounts**, replacing the overlay account menu. It lists one row per saved account. The whole row is one surface of one height, so its fill, hover and focus ring never cover only a part of it, and the focus ring shows only once the keyboard is in use. Each row holds the name, one quiet line below (the account in use shows its status dot and real state with a trailing check; other accounts show no invented state; any account with waiting files shows the waiting text), an always-visible **Rename** pencil icon button that edits the name in place with **Save** and **Cancel** (Enter saves, Escape cancels only the edit), which stays in one column at the row end, and before it a **Remove** or **Forget sign-in** icon button on the account in use only. Below a hairline divider sits one full-width **Add account** row action, disabled as **Account limit reached** at the limit. It opens the same name form in its place with **Add** and **Cancel**, and no account exists until it has a name.
- Clicking another row switches to it and closes the popup; clicking the account in use closes it. While the host is busy, account actions are disabled. Icon buttons stay at least 32px (44px on coarse pointers) with tooltips and accessible names. Arrow keys and Tab reach every row and action, focus starts on the account in use, Escape closes the popup and returns focus to the account button, and WhatsApp stays in view behind the popup.
- **The waiting-challan chip** follows the left group only when files wait on another account, as an accent control-radius chip with a file icon, a count, the account label and a switch button.
- **The canvas frame** fills the whole work side below the toolbar hairline edge to edge, with no side, bottom or top margin, no frame border and zero corner radius (`radius` 0). Its size follows only the window, the sidebar, the calculator and the tab layout, so a notice or popup never resizes or moves WhatsApp.
- **Docked notifications** replace the corner stack while the tab is on screen: the region sits at the right end of the toolbar row, vertically centered inside it, at most 480px wide.
- One notice shows at a time at the docked height (using tighter vertical padding and heading line-height so it fits `--work-tab-bar-h` without changing the row's height), with every line cut to one and its full text in the tooltip and the screen-reader announcement. Older notices fold behind the newest, peeking 4px per layer, and only the newest counts down.
- **The attach card** is a card surface inside a transparent view up to 384px wide, sitting 4px from the canvas right edge and 84px above its bottom, which leaves 96px of clearance above WhatsApp's composer while every pixel outside the view stays clickable.
- **Theme**: WhatsApp follows the app's light or dark mode through the system color scheme (`prefers-color-scheme`), and WhatsApp's own Theme setting stays in charge: if the user picks Light or Dark inside WhatsApp, it stays. No script is injected into WhatsApp Web.
- **Menus over WhatsApp.** The `+` new work tab menu draws on a transparent overlay view above WhatsApp, using the app's own menu surface, rows, icons and motion, so WhatsApp stays visible behind it. The view is only as large as the menu, and every pixel outside it stays clickable. Escape, Tab, an outside click or a pick closes the menu, and Escape or Tab returns focus to the trigger. Web and Android keep their in-page menus.
- **What hides WhatsApp.** WhatsApp draws above the whole page, so a dialog has to hide it. A picture of WhatsApp as it looked a moment ago always lies in its exact place underneath ([whatsapp-still.ts](src/main/ui/lib/whatsapp-still.ts)), so the dialog and its scrim open over WhatsApp with no blank pane and no flicker. The picture stays in memory only and goes with its account or tab. An account that is still opening shows **Opening WhatsApp** there instead. A dialog hides WhatsApp while it is open, and any other overlay hides it only when its box overlaps the WhatsApp canvas. The expanded docked notification stack hides WhatsApp only where it reaches the canvas. The attached calculator covers nothing on either side and never hides WhatsApp; native WhatsApp bounds follow the narrower page, including when the calculator swaps sides.
- **Keyboard and motion**: a bidirectional F6 and shift-F6 loop connects the selected tab, the toolbar, WhatsApp, the attach card and the docked notifications.
- Escape in the toolbar or the attach card returns focus to WhatsApp, and the search and settings shortcuts forward from WhatsApp to the business app, while WhatsApp keeps the sidebar shortcut for bold text.

## 5. Review checks

Read this list against the change and report each answer.

- **Bar**: every measure in Section 1 holds for the changed screen, and anything new reuses the surrounding tokens, shapes and families.
- **Widths**: phone at 320, 360 and 767 pixels, the 768 boundary, an intermediate wide width and the widest page, each with a long company name and a safe-area inset.
- **Presentations**: the same page keeps its drafts, its scroll position and its open calculator when the window crosses 768 pixels.
- **Themes**: all ten in light and dark, a live System switch, a saved appearance after reload, and soft and raised contrast on the changed surface.
- **States**: populated, empty, loading, error, disabled, focused, hovered, selected, dragging and pressed.
- **Text fit**: labels, units, suffixes and action labels inside their bounds at 100 percent and at 125 percent, then recheck a dropdown selection and reopening and the phone-to-wide transition.
- **Shapes**: circular controls equal in both dimensions, with shared radii and accurate concentric insets, no pinched or flared corner, and no off-centre glyph.
- **Edges**: overflowing scroll containers fade only the edges with more content beyond them ([Scroll edges](#scroll-edges)), show no fade when content fits or at an edge, never fade borders, radii, pinned headers, hairlines or scrollbars, keep keyboard focus visible, stay on under reduced motion, and turn off under contrast settings, forced colors and print.
- **Keyboard**: walk navigation, company switching, search, validation, dialogs, sheets and settings with the keyboard alone, then repeat with a pointer.
- **Parity**: the same behavior and data on web, Electron and Android, with a device check reported separately.
- **Gates**: run the checks that [AGENTS.md](../../AGENTS.md) Section 2.4 requires and report what actually ran.

## 6. Automated contract checks

These suites encode the rules above, so a design change keeps them green.

- **Tokens, loading and motion**: `visual-guards.test.ts` guards the token-only colors, the token-only text sizes, the shared heading classes, the absence of plain grey blocks in place of rows, one Close button per popup, the stylesheet layer order, the pending indicators under reduced motion, page transitions that never start transparent and the bundled fonts. `skeleton-first-paint.test.ts` guards one skeleton per route, skeleton styling at first paint and the pulse duration. `chunk-graph.contract.test.ts` guards the first-paint chunks and the latin-only font files.
- **Color**: `contrast-settings.spec.ts`, `theme-mode-motion.spec.ts` and `color-motion-consistency.spec.ts` guard the contrast steps, the mode switch and every skin in both modes, and `color-motion-consistency.spec.ts` rejects a hardcoded color outside the token layer.
- **Overlays and structure**: `overlays.spec.ts`, `sheet-morph.spec.ts`, `page-heading.spec.ts` and `discard-guard.spec.ts` guard the layering, focus return, scroll lock, pickers inside sheets, the centered phone header title and unsaved-changes protection. `challan-types.spec.ts` guards adding, renumbering and deleting a challan type, the first-time setup and swapping forms by type. `orders.spec.ts`, `order-job-worker.spec.ts` and `work-pages.spec.ts` guard the wide Order details window tables and footer plus the phone fact cards.
- **Loading**: `layout-jumps.spec.ts` loads every screen on phone and wide with its data held back, and fails when anything moves, the page is blank or it answers too early. `no-flicker.spec.ts` and `loading-consistency.spec.ts` guard the first paint and the skeleton parity, and `cold-boot.spec.ts` guards the boot frame against drift. `steady-screens.spec.ts` and `steady-work.spec.ts` record every frame of a normal day with animations on, on phone and wide: each page loading, every move between pages, opening and closing work, tabs and search. They fail on a blank frame, a blink, content of another screen, a jump or a second kind of loading frame.
- **Screens**: `registers.spec.ts`, `orders.spec.ts`, `operation-registers.spec.ts`, `process-overview.spec.ts` and `masters.spec.ts` guard the register chrome, the sort labels and sticky columns, the summary strips, the numeric alignment and the version cards.
- **Navigation, controls and reach**: `work-tabs.spec.ts`, `work-pages.spec.ts`, `navigation.spec.ts`, `search.spec.ts`, `button-families.spec.ts`, `controls.spec.ts`, `picker-no-create.spec.ts`, `primary-action.spec.ts`, `calculator.spec.ts`, `forced-colors-menu-rows.spec.ts`, `android-permissions.spec.ts`, `toasts.spec.ts` and `text-size.spec.ts` guard the tab geometry, work-page focus order, the drawer and sidebar tooltips, the shortcuts, the control families, the picker's existing-only suggestions, the single `--field-focus-w` plain focus edge with no shadow or halo on `[data-slot="input-group"]` and no inner control ring or shadow (plus destructive edge sync and High-contrast, Maximum, Bold and forced-colors coverage), the one primary action, the calculator, forced-colors coverage, the permission steps, the notification stack, the QR scan flow and the text-size ladder.

The Android launch skin sits outside these browser suites: no automated check covers it, and the check on a physical Android phone is listed with the owner-verified device checks in [backlog.md](backlog.md#tidb-launch-work).

A new shared visual rule needs a token first.
