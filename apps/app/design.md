# App design

## 1. Shared design system

One design system serves web, Electron and Android. Width decides the layout, never the shell: phone below 768 pixels, wide from 768 up.

Tokens carry size, type, color, layers and motion. Shared components carry behavior and looks. Skins change color only. A screen puts those together and never invents a style.

| Where                                                                                                                                                           | Holds                                                       |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| [globals.css](src/main/ui/globals.css)                                                                                                                          | Every token                                                 |
| [components/ui](src/main/ui/components/ui), [primitives.css](src/main/ui/components/ui/primitives.css)                                                          | Buttons, fields, pickers, calendars, menus, dialogs, sheets |
| [shell.css](src/main/ui/components/shell.css), [shell-frame.css](src/main/ui/components/shell-frame.css), [work-tabs.css](src/main/ui/components/work-tabs.css) | Navigation, headers, settings, search, tabs                 |
| [screens.css](src/main/ui/styles/screens.css)                                                                                                                   | Lists, tables and operation forms                           |
| [appearance.ts](src/main/ui/lib/appearance.ts), [use-theme.ts](src/main/ui/hooks/use-theme.ts)                                                                  | Skins, color mode, text size, contrast                      |

A screen with its own look has its own stylesheet beside it or in [styles](src/main/ui/styles).

### Design quality bar

- **Contrast, at least:** text 4.5:1 on its own surface; a field edge (`--input`), focus ring (`--ring`) and icon 3:1; status ink on its soft fill 5.5:1 in light and 6:1 in dark; muted text on a dark card 7.75:1 (design aim: APCA Lc -68); the scanner's dimming against its white brackets 6.7:1. Dividers (`--border`, `--control-border`) are quiet and carry no floor.
- **Selection** is always a shape, fill, outline, check or raised thumb besides color, and uses system colors under forced colors. An active chip's count sits in a pill with the chip's two colors swapped.
- **A press** changes fill and border color only, never size or layout.
- **Light mode is flat:** grey canvas (`#f5f5f7`), white cards, a quiet hairline, no shadow at rest. Raised contrast sharpens the edges.
- **Dark mode is black:** sidebar and phone header pure black, page `#0a0a0b`, cards `#1b1b1d` (at least 1.15:1 over the page), menus and sheets `#232325` (at least 1.25:1), and a 72 percent dimming behind dialogs. Color appears only on actions, selection, links and focus.
- **Every surface is solid.** No see-through fill and no blur, so text never smears through a label. Edge fades belong to scrollers ([Scroll edges](#scroll-edges)).
- **One main action on a screen.** Real records and totals, a clear reading order, and empty, loading and error states that name the task. No decorative charts or promotional words.
- **Layers** are one ladder of tokens: base 1, sticky 10, calculator page 25, drawer 30, page 31, swipe 32, nav 33, floating action 35, search 45, overlay 50, popover and question 60, toast 65, skip link 100.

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
- Only the list moves. On a PC the control row and the table's heading row stay in place at full size, with a little room above and below the controls, and what is above them scrolls away. On a phone the heading, chips and count row never move ([What stays in place](#what-stays-in-place)).
- A popup and the dimming behind it appear in the same frame. Popups never flash, resize or scale open.
- What lies behind a popup stays in view, dimmed. Opening a popup never blanks the screen under it, WhatsApp included.

**Phone keyboard and lag** ([Soft keyboard](#soft-keyboard))

- Nothing on a phone lays the page out on every frame of a movement. A sheet, a drawer, a bar and the page itself move with transforms only.
- The keyboard moves the page once, in one direction, together with the keys. A page behind a sheet stands still.
- A list never jumps from one side of its field to the other, and never hides behind the keyboard.
- While someone types, the form gets the whole space above the keys: the bottom bar and the floating buttons are not seen until the keyboard closes.

**Windows on a PC** ([Windows and pages](#windows-and-pages))

- Every setting lives in Settings. None stands behind a gear on a page.
- Short work opens as a popup window over the page it came from, never as a separate page: settings, a record, a small form. Only wide entry work with a table and a saved challan, which opens as its paper, take the whole page. A phone is different and uses the whole screen.

**Words and headings** ([Density and type](#22-density-and-type))

- A slash in a heading separates places, to show where the person is, and the title of something new from the number it will get: `Challans / New challan / DC1-3`. It is never left out there. A record's name, a party or the word Edit never follows a slash of its own: the name leads the details instead. Labels and columns name one thing and join no words with a slash. Slashes that are data stay: `150/48`, a date being typed, the `/` key.
- Say a thing once. A heading, the line under it, the rows and the button never repeat each other's words.
- One clean heading, then one short line only when it adds a rule or a consequence.
- Headings of one rank look the same on every screen. Groups are split with a heading, a divider or separate rows, never run together in a paragraph.
- Names are simple, everyday words. A theme is called Blue, not after a city.
- The same action has the same name everywhere.
- A notification is one short heading that says what happened, with no full stop, and one line under it only when it adds the reason or the next step. Both start on the same left edge ([Notifications](#33-notifications)).
- The app's own words cannot be selected: labels, chips, headings, buttons and lists never turn blue on a drag or Select all. Only text being typed, the values on an opened record, a sign-in code and an error's details can be copied.
- A choice shows in one place. A chosen chip or a typed search never adds a filter tag or a menu entry for the same thing.
- Nothing is created without asking for its name. Adding and renaming use the same form.

**Color** ([Named skins and color modes](#31-named-skins-and-color-modes))

- Dark mode is black and shades of black, never tinted by the theme. Only a table's heading row takes a hint of it.
- A table's heading row wears a soft shade of the theme with its words in the same ink, in light and dark, and every table in the app has the same one. It is a hint, never a strong fill.
- In light mode the sidebar and split panels carry a soft shade of the theme, never plain grey.
- One theme and one Contrast setting drive every color together, so text, edges and states stay readable in every combination.

**Tables** ([Challan rows and foot](#challan-rows-and-foot))

- Every record has a view, not only a form. A view shows its details in straight columns and its lists as one neat table, and says nothing twice ([Record views](#record-views)).
- A table has one set of columns. Every heading, field and figure in it starts and ends on them, on every row, and a heading stands directly above what it names.
- Details chosen once, such as a lot's denier and color, collapse to one line with an edit button. They never stay as wide fields.
- Different things stand apart. Two lots are two cards with space between them, never one long table.
- Clean and simple wins. One line where one is enough, no tinted band inside a card except a table's heading row, which has the registers' heading shade, and nothing drawn as a field that cannot be typed in.

**Page structure** ([Register chrome](#register-chrome))

- A page starts right under the tabs, with no empty band above its heading. A page for reading, such as a challan, uses the full width.
- Every list page is built like Masters: chips first, then one line with search, filters, sort and the main button, then the count, then the list. No page has its own order.

**Layout and controls** ([Settings](#settings), [Sign-in](#sign-in))

- On every entry form, what is filled once for the whole record stands together at the top, then one line (`.form-head`), then the items. The two are never mixed.
- On a PC notifications always stand in one place: the top right corner under the tabs, as far from the tabs as from the edge. They never move to free room, so nobody has to look for them. They go away by themselves, and a click passes through to what lies under them.
- Every notification is its own card, a repeated one too. It never shows a count like ×4. Only the newest shows; the rest tuck behind it and open on hover. Its close is a small circle on the card's top right corner.
- The phone menu has gentle corners, the same as fields and cards. Its rows are never full pills. Only Settings and Search at the bottom are fully round, like the other floating buttons.
- The phone menu slides over the page and takes about 85 percent of the width. The page behind it never moves, shrinks or becomes a card.
- In the phone menu the name and company stay at the top, Settings and Search stay at the bottom, and only the pages between them scroll.
- A card or a row has its three dots and nothing beside them. An action in the menu is never repeated as a button there.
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

One route tree and one set of components. CSS and one media query choose the layout, so crossing 768 pixels keeps the page, its drafts and its scroll place.

| Token            | Phone                                  | Wide                                   |
| ---------------- | -------------------------------------- | -------------------------------------- |
| `--gutter`       | 18px                                   | 28px                                   |
| `--page-top-gap` | 18px                                   | 24px                                   |
| `--app-bar-h`    | 68px                                   | 56px, or 48px with work tabs           |
| `--touch-min`    | 44px, 55px at 125 percent text         | 32px                                   |
| `--control-h`    | 44px, 55px at 125 percent text         | 36px                                   |
| `--text-page`    | 28px                                   | 30px                                   |
| Navigation       | Sliding menu, floating circles, sheets | Sidebar, work tabs, actions at the top |

| Content width   | Token                     | Value  | Used by                      |
| --------------- | ------------------------- | ------ | ---------------------------- |
| Auth card       | `--content-max-auth`      | 448px  | Phone sign-in, scan approval |
| Wide auth card  | `--content-max-auth-wide` | 880px  | Wide sign-in                 |
| Download app    | `--content-max-download`  | 640px  | Download app page            |
| Form page       | `--content-max-form`      | 720px  | Phone and Settings forms     |
| Compact page    | `--content-max-compact`   | 800px  | Error and notice pages       |
| Standard page   | `--content-max`           | 1120px | Registers and detail pages   |
| Wide page       | `--content-max-wide`      | 1480px | Multi-column pages           |
| Challan page    | none                      | all    | A saved challan              |
| Form window     | `--form-dialog-w`         | 780px  | Every PC work window         |
| Compact dialog  | `--form-dialog-w`         | 32rem  | Short master forms           |
| Search launcher | `--palette-w`             | 640px  | Wide search                  |

**The name.** The app is `threads` in every label, title and message: lowercase, with no period. The wordmark is the logo inside the app: bold, round, separate letters. Where two strands meet, one lies in front and the other stops the same small gap away: straight on the `t`, `a` and `d`, and a curve along the arch on the `h` and `r`. The `e` and the `s` are whole, and the bar of the `e` rises to the right. Only a closed sidebar shortens it to the `t`. The artwork is saved as [threads-full.svg](resources/logo/threads-full.svg) and [threads-short.svg](resources/logo/threads-short.svg). The app draws the same outlines in [brand.tsx](src/main/ui/components/brand.tsx), never typed, stitched or redrawn. The wordmark is sized by height: `--brand-h` (20px) in the sidebar and the phone menu, `--brand-h-lg` (42px) on sign-in, downloads, approval and the Android permissions, both following text size. Both wear the theme's `--primary`, and the system text color under forced colors; the app icon stays blue, because it cannot follow a theme.

**The icon.** The white `t` on a `#3346d3` tile with a stitched border, from [icon.svg](resources/icon.svg); `bun run icons` writes every size. On Android the stitches run in a ring, so no launcher shape cuts them. The favicon and the tray have none: they blur when small.

**Phone menu**

- One panel over the page from the left: `--phone-nav-w` (about 85 percent, at most 360px), full height, `--sidebar`, `--radius-surface` corners on its right, one `--sidebar-border` hairline. The page under it only dims.
- Pinned at the top: wordmark on the header's line, then the company button (32px square-rounded mark, name, person and role, chevron). Pinned at the bottom: the **Settings** circle and the **Search** capsule, both `--control-h` with a `--space-2-5` gap, lined up with the page's floating buttons. Between them the **Workspace** and **Manage** pages scroll: 48px rows, 22px icons, `--space-5` between groups, no boxes or dividers. Company and rows share `--radius-control`.
- One axis for every icon and one for every text start. The wordmark and group headings start at the icons' left edge, in the wide sidebar too.
- It slides in on the drawer step and out on the shorter exit step, both on `--ease-drawer`. Its groups settle from 12px left, one `--stagger-item` apart. Only transform and opacity move.
- A clear swipe right anywhere opens it and the panel follows the finger. Taps, scrolling, text fields, a page with **Back** and a strip already scrolled sideways keep their own job. The dimmed page, a swipe left, Back and Escape close it; a **Close navigation** button exists for screen readers.
- **Pull to refresh** ([pull-refresh.tsx](src/main/ui/components/pull-refresh.tsx)) on a phone: a 40px circle with the refresh arrow comes out under the fixed chips, turns with the finger, takes `--primary` when letting go will refresh, and spins until the rows are in. It lies over the rows. Nothing else moves.
- Search opens from here on a phone and returns focus to the Menu circle.

**Phone page**

- The header sits on `--sidebar`, above a full-width `--background` sheet with `--radius-overlay` top corners and a `--border` top line (`CanvasText` under forced colors). The header is in the column, never over the content.
- **What stands still:** the header, and everything above a list ([rules](#what-stays-in-place)). A form scrolls between the header and its bottom bar.
- The title is centered between the two corner circles with a 10px gap: `--text-section`, weight 600, `--tracking-page`, one line, no pill.
- **One box for every floating control:** `--control-h`, which follows text size, for Menu, Back, Calculator, Filter / Sort, More, Search, Settings and the main button. Fill `--card`, hairline `--control-border`. The glyph keeps its share of the box.
- **Places.** Menu at 18, 12 from the corner, plus the safe area. At the bottom: Filter / Sort on the left rail, the main button on the right, More one `--space-inline` (8px) to the left of the main button. All sit at `--space-group` plus the safe area. They are the last children of the page column, in that tab order, and travel with it. A page without them reserves no room for them.
- **The main button folds** to a circle after more than 24px of scrolling down on a page that overflows by more than 72px and stands past 48px. It opens again after more than 16px up, near the top (24px), when the page or company changes, and on keyboard focus. A label that does not fit beside the circles folds too. Width moves on `--duration-morph-open` with `--ease-morph`.
- They step aside for a page's own action bar, for Search and for the calculator.
- **A work page's bottom bar** stands at the end of the visible area even on a short page.

**Wide frame**

- Two flat sides with one `--border-w` hairline between them: the sidebar in `--sidebar`, the work side in `--background` (white `--card` in light themes). Edge to edge, never floating, rounded or framed.
- **Sidebar** 252px open. Closed, the part below its top row narrows to a 61px rail (69px on a coarse pointer) and the page's edge travels with it on the navigation duration. The top row then takes the work side's fill and joins the tabs. No shadow, blur or gradient.
- **Top row:** the wordmark, then Search and the sidebar toggle as 36px square-rounded buttons, 4px apart. Closed, the name fades into its letter with the thread (`--brand-mark-h`, 24px), centered over the rail's icons, and the buttons and tabs move in beside it. Opening and closing fade with the sidebar, and a page loaded closed starts with the letter. The toggle reads **Close sidebar** or **Open sidebar**.
- **Company row** under it: 36px, 14px weight 600, a 26px mark with `--shape-md`; closed, the mark alone in a 36px button. A hairline divides it from the pages.
- **Rows** 36px (44px on a coarse pointer), 14px weight 500 in every state, `--radius-control`, headings in 12px muted `--text-xs`, `--space-5` between groups. Closed, they are icon buttons with a tooltip on the right, and headings become dividers. Settings is in the footer. Settings' own rail has 38px rows.
- Every icon button uses `useTooltip`, never `title`.
- **Keyboard order:** Search, Calculator, toggle, Company, rows, Settings, open or closed.
- **Update row** at the top of the footer, only while an update loads or waits: muted **Updating 42%**, then `--primary` **Restart to update** (web **Reload to update**, macOS **Download update**). No card, version or bar. Phones and Android never show it; a failed check stays in Settings.
- **Windows and Linux window buttons:** three slots, `--wc-btn-w` wide and `--wc-btn-h` tall (48px beside the tab bar, 56px coarse). No fill at rest; hover and press fill an inset pill, `--space-1` in from each edge, with `--wc-hover` and `--wc-active`, and close uses `--wc-close-hover` and `--wc-close-active` with white. Glyphs are 16px. macOS keeps its own. Tabs start 6px from the sidebar's top row and end 6px before these buttons.
- **A wide work page** has Back, heading and actions in one sticky row at the top and no bottom bar.

### Windows and pages

| Work                                                                 | PC                                   | Phone         |
| -------------------------------------------------------------------- | ------------------------------------ | ------------- |
| Settings, with every setting in it                                   | Window                               | Whole screen  |
| A record to read: order, job work, master, recipe, user              | Window, or a full page when expanded | Whole screen  |
| A saved challan, which opens on its paper                            | Whole page                           | Whole screen  |
| A small form: new or edit order, user, master, color recipe          | Window                               | Whole screen  |
| Entry work with a table of rows: challan and job work                | Whole page                           | Whole screen  |
| A quick question or one or two fields: return, assign a lot, confirm | Small popup                          | Bottom island |
| The settings a fixed challan asks once, over its form                | Small popup                          | Bottom island |

- `WorkPage` with `form` or `compact` width is a window on a PC, with `standard` or `wide` a page. `useWorkPresentation` ([work-layer-context.ts](src/main/ui/lib/work-layer-context.ts)) decides it for the task and its loading frame.
- **What a window opened over** stays painted, dimmed and at its own scroll place ([work-layer-stack.tsx](src/main/ui/components/work-layer-stack.tsx)).
- **The window** ([work-window.tsx](src/main/ui/components/work-window.tsx)) is `--form-dialog-w` wide and as tall as its content, up to 48rem (an order form is 60rem wide, [order-rows.css](src/main/ui/components/order-rows.css)): title and one line, a scrolling body, actions at the bottom right. Settings and an order keep their larger window.
- **One at a time.** A task opened from a window takes its place and shows Back where Close was. Escape and a click outside do what that one button does. Unsaved changes ask first; a running save holds the window.
- **Expand** (`Maximize2`, beside Close) turns a record into a page at `standard` width that ends its top row with **Collapse to window** (`Minimize2`). A record always opens as a window. Only views have this, not forms, settings, challans or phones.
- The change of size is one surface ([view-size-morph.ts](src/main/ui/lib/view-size-morph.ts)): `--duration-navigation` on `--ease-surface`, new content solid from the first frame, text never stretched, focus on the same button.
- Focus returns to what opened the window.

### Responsive breakpoints and containers

| Query                            | What it changes                                                           |
| -------------------------------- | ------------------------------------------------------------------------- |
| Below 768px, and from 768px      | The two layouts                                                           |
| Below 480px                      | Draft field pairs take one column at large text                           |
| 360px and below                  | Smallest phones: full-width dialog buttons, one column                    |
| From 30rem                       | The crash page puts its two buttons side by side                          |
| `pointer: coarse`                | 44px targets, 56px tab bar, taller sidebar rows and calendar days         |
| `register-table` 62rem and 64rem | Two-line records, one-line dates and badges, owner column, tighter widths |
| `register-tools` 34rem and 48rem | Search takes its own row; the sort button reserves its longest label      |
| `receipt-card` 18rem and 19rem   | Quantity under the title, actions on their own row                        |
| `settings-pane` 34rem            | A wide control goes under its label                                       |
| `work-page` 36rem                | Field grids go from three columns to two, then one                        |
| Option rows at 290px and 12em    | They lose their arrow, then their icon                                    |
| `date-picker` 294px and 17em     | Shorter calendar heading, stacked shortcuts                               |

Touch sizes apply on phone widths and wherever the main pointer is coarse. A touchscreen laptop with a mouse keeps PC sizes and shortcut hints. A button inside a field keeps the touch minimum without making the field taller.

### Wide work tabs

Wide web and Electron only; never on a phone or Android.

- The bar is the top of the work side: 48px (56px coarse), 6px padding, the page's top line under it. Without tabs the bar is 56px.
- **A tab** is 36px (44px coarse), `--radius-control`, 14px weight 500 in every state, 128 to 200px wide (160px at least on coarse) with 6px between. The active one has the `--sidebar-active` tint and an accent icon. Inactive ones hover with `--sidebar-hover` and have a 1 by 16px hairline between them. When no more fit, `+` switches off. Its menu lists the pages, without **Download app**.
- **Opening** a page in a new tab is one frame: page, tab at full width, tint, sidebar row and closed menu together. A tab never grows or fades in. Closing folds the tab away beside the page that is already there.
- **Close** is 24px with a 14px glyph, shown on the active tab and on hover (44px and 16px on coarse). `+` is 36px (44px coarse).
- **Drag** starts after 5px with a mouse, 300ms or 8px by touch. Neighbours shift over 150ms, and the strip scrolls within 48px of its edge.
- Tabs keep their page, forms and scroll while hidden. Which changes wait or ask is in [state-machines.md](state-machines.md#work-tabs). The discard question has **Cancel** and **Close tab**.
- Settings opens over the tabs, which wait behind it unchanged.
- The pane is not a tab stop: focus goes from the strip into the page. Only WhatsApp's canvas takes focus, through F6.

### Soft keyboard

Android reports the keyboard's height through `KeyboardInsetsPlugin.kt`, the web through the visual viewport.

- **Laid out once, then moved.** The end height arrives once for each opening or closing. The page takes its final layout in one step, then glides there with `translate` over `--duration-keyboard` (285ms) on `--ease-keyboard`. An interrupted glide goes on from where it is.
- `--keyboard-inset` is the one token, 0 at rest. `data-keyboard-open="true"` stands on the root while a field on the page has the keyboard. The bottom safe area keeps its resting size.
- While a sheet or popup holds the caret, the page behind it does not move; only the sheet rises, just enough.
- **While typing, the bottom bar is not seen.** It stands still at the bottom of the screen, the keys slide over it, and it is hidden until they go down, so it takes no tap and no focus. Floating buttons do the same. A field that opens no soft keyboard keeps them.
- **A popup with its own buttons** rises only as far as its field needs, so its buttons go behind the keys.
- **A list under a field** opens below it and stays there. The page first moves the field up far enough; the list travels with it and ends above the keys.
- Only the search bar (with one `--space-3` gap) and sign-in forms stand on the keys: both add the inset.

### 2.1 Three shapes

| Family  | Token              | Wide               | Phone              | Used by                                                             |
| ------- | ------------------ | ------------------ | ------------------ | ------------------------------------------------------------------- |
| Control | `--radius-control` | 8px                | 14px               | Fields, selects, square buttons, calendar cells, tabs, sidebar rows |
| Surface | `--radius-surface` | 12px               | 20px               | Cards, tiles, menus, search, sheet panels                           |
| Overlay | `--radius-overlay` | 16px, 20px padding | 28px, 20px padding | Dialogs and sheet islands                                           |
| Capsule | `--radius-capsule` | 8px                | full               | Labelled buttons, chips, search and sort, switches, quick dates     |

- Icon circles, calendar days, count badges, toggles and calculator keys are fully round (`--radius-full`) everywhere.
- A nested corner is its parent's radius minus the padding, never picked by hand, and never below `--shape-sm`.

### 2.2 Density and type

| Token            | Wide | Phone | Used by                         |
| ---------------- | ---- | ----- | ------------------------------- |
| `--text-meta`    | 13px | 13px  | Metadata, units, notes, help    |
| `--text-dense`   | 13px | 13px  | Dense pills and secondary cells |
| `--text-body`    | 15px | 15px  | Body, inputs, values            |
| `--text-section` | 16px | 16px  | Section and card headings       |
| `--text-title`   | 20px | 20px  | Card titles and figures         |
| `--text-page`    | 30px | 28px  | Page titles                     |

- **Fonts:** Inter Variable with `ss01`, and no `cv11`, for everything, self-hosted ([fonts.css](src/main/ui/fonts.css)); `--font-code`, the system's own, with slashed zeros for identifiers and error details.
- PC navigation, tabs and the Settings rail read at 14px (`--text-sm`), their headings and keycaps at 12px (`--text-xs`). Phone menu rows read at 16px.
- **Weight:** 400 body, 500 labels and navigation, 600 headings and figures, and nothing heavier. No state changes the weight.
- **Four ranks of heading:** page title, a block (`.section-title`, 16px), a group inside it (`.sub-title`, 15px) and a quiet label (13px, muted). No screen adds its own.
- Sizes are tokens. A fixed pixel size ignores the text-size setting.
- **Tracking** -0.025em on a page title, -0.015em on a section heading, -0.02em elsewhere. Line height 1.2 on headings, 1.5 on body.
- **Heights** (wide and phone): control 36 and 44px, small 32 and 44, large 44 and 48, data row 48 and 52, menu row 36 and 48. Table head 40px, cell padding 16px, row padding 8px, surface padding 12px. They are minimums: a control grows rather than cut its text.
- **Icons** 16px wide and 20px phone, 14 and 16 in dense pills, 1.75px stroke.
- **Text size** is one stepper from 12 to 20 px, 16 by default. Pixels divided by 16 scale type and heights together; the layout reflows and is never zoomed.
- **Figures** use tabular numerals, so columns line up. A line that mixes a code with a date (`ORD-2`, `SY-267`) keeps proportional ones, because tabular figures pull its hyphen apart (`.data-table .table-secondary`, `.receipt-details`).
- **Dates** read `24 Nov 2026`, with a two-digit day, through `fmtDay`; a time adds `, 6:58 pm`. Only a date being typed is `24/11/2026`. Paper keeps the pad's `24-11-2026`. Stored values stay `YYYY-MM-DD`.
- **A heading is a place and a title.** A slash separates the two. Only something new has a second one, before its next number:

  | Screen                          | Heading                                                                                             |
  | ------------------------------- | --------------------------------------------------------------------------------------------------- |
  | A list page                     | `Orders`, no slash                                                                                  |
  | A record with a number          | `Orders / ORD-2`, `Challans / DC1-2`, `Job work / JW1-4`, or `Job work / Lot 501` without a challan |
  | A record with a name            | Its list: `Masters / Companies`, `Color recipes`, `Users`                                           |
  | Add or edit                     | `Masters / Add company`, `Masters / Edit company`, `Orders / Edit ORD-2`                            |
  | New, with the next number       | `Orders / New order / ORD-5`, `Challans / New challan / DC1-3`, the number quiet                    |
  | Settings, a form in it too      | `Settings / Appearance`, `Settings / Challans`                                                      |
  | A small popup or a confirmation | Its title alone                                                                                     |

  The place is weight 400 and muted, the title 600, at one size. A PC keeps them on one line. On a page with buttons beside the title, the place goes first when room is short, because Back says it, then the words are cut, and a number always stays whole. A phone has the place small (`--text-xs`) over the title, without a slash between them. A record's name leads its details (`RecordName`, [Record views](#record-views)) and never stands in the heading. The work tab, and the heading's name for a screen reader, still say it, so two open records are told apart. A number on its way reads `…`, and a title on its way a bar ([layer-heading.ts](src/main/ui/lib/layer-heading.ts), [heading-text.tsx](src/main/ui/components/heading-text.tsx)).

- **Copy:** an empty state is one title, with a sentence only when it adds something. A confirmation names the action in its title and the consequence below.
- A hover, press or selected fill lies behind the words, never over them.
- A dropdown grows past its field to fit the longest option, up to the page gutter.

## 3. Components, skins and interaction

### 3.0 Shared components

From [components/ui](src/main/ui/components/ui), with Base UI behind them for keyboard and screen readers.

**Fields**

- Labels stay visible. A required field is marked for screen readers only, and an optional one not at all. No help text, error text or "Optional" under a field. An example placeholder starts with `e.g.`, and a picker's placeholder names the choice (**Choose sender**). A clear label that names a real default reads in normal text color.
- **A focused field** keeps its border and gets a solid 2px outline inside it (`--field-focus-w`, offset -2px) in `--ring`, or `--destructive` when invalid. No halo, no shift. A group of controls draws one edge around all.
- **An invalid form** shows one error notification with the first problem, turns the fields red and moves focus to the first one. Nothing in the form moves.
- A worked-out value looks read-only: `--muted` fill, thin `--border`.
- **`Select`, `Combobox`, `PickerField`** offer existing records only. More than eight options show a search field. Options open in the same place, not on a new page.
- **`DateField`** is one button: calendar glyph, date, and clear at the end. **`Calendar`** has a centered month, equal arrows, seven equal columns and six fixed weeks; the chosen day is a true circle. On a phone it is a sheet with `--sheet-inset`, and days keep the full touch height.
- **`PhoneInput`** is the only phone field: a country button with flag and code, one `--space-2`, then the number, spaced as it is typed. Countries open as a searchable menu, or a sheet titled **Country**. India's flag is built in, others load into the same box.

**Messages and hints**

- **`Tooltip`:** `--foreground` chip with `--background` ink, `--radius-control`, at most 240px wide and 8px from the window edge. 450ms after hover, at once on focus, never where there is no hover.
- **`Kbd`** is the one keycap: at least 20px square, 6px corners, 2px lower edge, 12px weight 500.
- **`Spinner`:** eight rounded spokes in the text color, one turn in `--duration-loading`. Also the loading notification's icon.
- **`LoadErrorNotice`** stands where a read failed, with one **Try again** that spins in place.
- Words for waiting end in `…`. A hint that changes, such as **Tap again to discard**, has `role="status"`.

**Headings.** One visible title for each screen and section. When a header, tab or button already names it, the semantic heading stays for screen readers (`sr-only`) and is not printed again. On a phone the header shows the page title; the one in the page is clipped there and returns in print.

**Dialogs and sheets.** Named for their purpose. The popup itself does not scroll, so Close stays in view while the body does. `SheetTopBar` has back or close at the start, a one-line title, and a tick at the end. `useConfirm` asks.

**Work pages.** `WorkPage` has one heading, one width token and its actions once: in the sticky top row on a PC, in the bottom bar on a phone.

**Rows being entered**

- **Wide:** one bordered table for each repeating section (`.entry-table`, [job-work.css](src/main/ui/styles/job-work.css)), built like `.data-table`: `--card`, one hairline, `--radius-surface`, head in `--table-head-surface`. Cells align at the top with `--space-2` gutters. The heading names the unit once (**Gross kg**, **Tare kg**, **Net kg**), and inputs hold plain numbers. One round remove button ends the row; **+ Add …** stands under the frame. A card inside a card is never used.
- **Phone:** `RowSummaryCard` and `RowSheetDialog`. A form starts without rows, **Add row** opens one, **Add & next** saves it and opens another. Labels name the unit, as the table headings do, and unsaved typing is protected.

**Search**

- **PC:** a centered 640px window of fixed height (up to 560px) on `--radius-surface`, one 16px rail. The input stays put while results change: magnifier, `--text-body` text, **Clear** while typing, **Close**. Results are grouped by kind in 36px rows at 14px, 16px icons, a soft highlight on the active row only, and a fixed 24px slot for the Enter key. Rows that still match stay while the next answer loads. The footer has the count on the left and key hints on the right.
- **Phone:** one row floats over the keyboard: the search pill and the Close circle, `--control-h` with `--space-2-5` between. Results are one line each with the status at the right.
- It searches everything at once, with no category tabs. Loading, **Try again** and **No results found.** (`SearchX`) use the shared parts.

**Focus ring.** 2px in the skin's ring with a 3px offset, 2.5px at 200 percent contrast, and never cut by a container.

**Flat.** Surfaces separate by fill, hairline and dimming. Nothing has a shadow.

#### Record views

Every record opens as a view first; Edit is the next step. A challan opens as a [page](#pdf-viewer), every other record as a window. All share [record-view.tsx](src/main/ui/components/record-view.tsx).

- **Order:** the record's name, figures when numbers matter, facts, one section with one table for each list, then remarks or terms.
- **The name** (`RecordName`) is `--text-title`, weight 600, on the left edge of the page, with no card, and wraps when long. It is a master's own name, denier and color for a recipe, a person, the party of an order or a challan, the job worker of a job work. No fact below says it again. The **Challan** side of a challan has nothing over its paper.
- **Facts** stand in three columns on a PC and two on a phone, a quiet label above the value. An address or a note takes the whole row. A fact without a value is left out.
- **Figures** are equal cells with hairlines between. A second measure, such as the weight, stands under the main one. Rejected and lost are red above zero.
- **Lists** are one plain table on a PC and two-line rows on a phone. Numbers end under their heading, which holds the unit. A linked record is its number, never a chip.
- **Actions:** Delete or Block at the start of a window's bar, and at the end of a phone's page. The three dots and the main button stand at the other end.

#### PDF viewer

Every PDF opens in [pdf-viewer.tsx](src/main/ui/components/pdf-viewer.tsx), on a whole page ([pdf-page.tsx](src/main/ui/components/pdf-page.tsx)).

- **The page on a PC** has a slim heading right under the tabs, 12px above and below its controls, one hairline across the work area and the paper straight under it. No width is capped: heading and sheet share `--paper-inset` (16px) at both sides, and the paper reaches the sides and the bottom of the work area. Only the paper scrolls.
- **The heading row:** **Back**, the path and the number, then the switch, the three dots, **Print**, **Share** and **Edit** last. **Delete** is the last row of the menu. Without room, the switch folds into one select first, then Share goes to the menu, then Print; nothing stands in both places and the number is never cut.
- **Back,** Escape and the browser return to where the person came from: the list at its place, an order, or the page a search was opened on. A direct link goes back to Challans.

- **Paper** is white in both modes (`--paper`) with a hairline, on `--muted`. It waits as a blank sheet in its exact place.
- **Opens** at the size someone last set for that paper on this device, one for A5 and one for A4; before that at the width of the sheet on a PC and refits when the sidebar or the calculator changes the room, unless it was zoomed, and at the part the PDF names, such as one copy, on a phone.
- **Zoom** floats at the bottom center: minus, percent, plus, **Fit page**, and a page count when there is more than one. 50 to 400 percent; the percent goes back to the width and forgets the size. The paper leaves room for it under its last line.
- **Gestures:** `Ctrl` or `Cmd` with the wheel, plus, minus and 0, a pinch, and a double tap or double click, which looks twice as close and back. A mouse drags paper that is larger than its room; words can still be selected. They never zoom the app or open the menu.
- The picture scales at once and a sharp one replaces it after.
- **Print with another PC online** opens a menu like Share: **This device** first, then each PC by name. Its rows stand still while it is open. Without one, Print is a plain button. From a list row or the three dots the same places stand in a small popup.
- **The print form** ([print-sheet.tsx](src/main/ui/components/print-sheet.tsx)), **Print on OFFICE-PC**, is a popup of at most 27rem, a sheet on a phone: one card of rows as in Settings, in the order printer, copies, paper size, pages, two-sided, color. A row the printer cannot do is not there. A hint stands only under a paper size that is not the document's own.
- On a phone Print and Share stand in the bottom bar. Beside Edit on a narrow one they are icons, so the buttons keep one line. Share opens a menu only when there is more than one way to send.
- A challan opens on its paper. Its switch, **Challan**, **Branded label**, **Non-branded label** and **Details**, stands in the heading row on a PC and is a row of scrolling chips above the paper on a phone ([challan-pane-switch.tsx](src/main/ui/components/challan-pane-switch.tsx)). A paper not opened yet waits as its own blank sheet, and each keeps its zoom and place while the page is open. Details start on the heading's left edge, up to `--content-max-wide`, and the heading stands still.

#### Circular buttons

From [icon-button.tsx](src/main/ui/components/icon-button.tsx). No screen restyles them.

- **Page:** outlined on the card, one control tall, 24px chevron. Page back, torch.
- **Overlay:** soft secondary fill, one small control tall, 22px chevron. Back and close on sheets, dialogs and windows.
- **Floating header:** solid `--card` with a hairline, one control tall. The phone's menu, back and calculator.
- **Quiet:** no fill until hover. Calendar arrows, clear, dismiss, remove, and the square sidebar toggle.

Back and Close on one row match. A toggle that is on has an accent fill and a ring edge.

#### Icons

From `lucide-react`, under current names. One thing keeps one icon everywhere, and it pictures the real thing: a factory for Job work, a receipt for Challans, a tabbed notebook for Masters, a palette for Color recipes, a pipette for scanning a color, a QR code for signing in a device.

### 3.1 Named skins and color modes

- **Base:** one set of greys and one of blacks, the same under every theme. Only the light-mode frame (`--sidebar`: sidebar, phone header and menu, the rail of a split window) takes a soft shade of the theme.
- **Accent:** a theme names `--primary` and `--primary-foreground`. Tints, their states, the selected row and the ring follow from them.

| Value     | Label                | Value    | Label  |
| --------- | -------------------- | -------- | ------ |
| `threads` | Threads, the default | `orange` | Orange |
| `teal`    | Teal                 | `pink`   | Pink   |
| `indigo`  | Indigo               | `purple` | Purple |
| `blue`    | Blue                 | `slate`  | Slate  |
| `green`   | Green                | `black`  | Black  |
| `brown`   | Brown                |          |        |

- **Status colors** (destructive, success, warning, info, update) mix their own ink into the card: 8 percent in light, warning 9; in dark destructive and warning 15, success 14, the rest 8; 6 percent for all at 200 percent contrast in dark. A soft badge has a 28 percent hairline of its ink.

| State              | Color                                                                                   |
| ------------------ | --------------------------------------------------------------------------------------- |
| Hover, highlighted | One step of ink (`--hover-step`): `--surface-hover`, `--sidebar-hover`, `--quiet-hover` |
| Pressed, open      | Two steps (`--press-step`): `--surface-active`, `--sidebar-pressed`, `--quiet-active`   |
| Selected           | `--accent` with `--accent-foreground`, then `--accent-hover`, `--accent-active`         |
| Primary            | `--primary`, `--primary-hover`, `--primary-active`                                      |
| Destructive        | The same steps on its ink                                                               |

A screen picks from this table. Outlined buttons use `--button-border`, quieter than a field edge.

- **Contrast:** one setting, 50 to 200 percent in steps of 25. Above 100 the page takes the sidebar tone and edge fades go; at 200 card and popover match, the ring takes the text color, and borders grow to 1.5px and outlines to 2.5px. Below 100 only edges get quieter; text and the field edge keep their floors.
- **The system wins last:** `prefers-contrast: more` keeps a strong edge, reduced motion stops travel, and forced colors repaint everything with system colors.
- **Vibration:** one switch, on by default. Where a device cannot vibrate, the switch is off with "Not available in this browser or device." Under reduced motion light taps pause and alerts still vibrate.
- **Saved** under `threads-theme`, `threads-skin.v1`, `threads-text-size.v1`, `threads-contrast.v1` and `threads-haptics.v1`; a default removes its key. Changes apply at once and reach other tabs.
- The first frame already has the saved colors: [theme-init.js](public/theme-init.js) in the browser, [LaunchAppearance.kt](../android/android/app/src/main/kotlin/com/katariasyntex/threads/LaunchAppearance.kt) on Android.

### 3.2 Focus, keyboard and motion

Every `:hover` rule sits inside `@media (hover: hover)`, so a touch never leaves a stuck fill.

#### Motion contract

| Curve             | Value                               | For                                |
| ----------------- | ----------------------------------- | ---------------------------------- |
| `--ease-feedback` | `cubic-bezier(0.16, 1, 0.3, 1)`     | Presses, hovers, small reveals     |
| `--ease-surface`  | `cubic-bezier(0.32, 0.72, 0, 1)`    | Pages, sheets, the sidebar, morphs |
| `--ease-drawer`   | `cubic-bezier(0.2, 0.8, 0.25, 1)`   | The phone menu                     |
| `--ease-exit`     | `cubic-bezier(0.32, 0, 0.67, 0)`    | Anything leaving                   |
| `--ease-spring`   | `cubic-bezier(0.34, 1.22, 0.64, 1)` | Sliding indicators and small pills |

| Duration          | Value          | For                                                           |
| ----------------- | -------------- | ------------------------------------------------------------- |
| Morph exit        | 70ms           | Closing menus, popovers and utility views                     |
| Fast, dialog exit | 80ms           | Color feedback; a closing PC dialog                           |
| Morph open        | 110ms          | Opening menus, morphs, glyph swaps                            |
| Navigation exit   | 110ms          | The calculator closing beside a closed sidebar                |
| Tab, sheet, theme | 120ms          | A tab moving, a closing sheet with its dimming, light to dark |
| Dialog entrance   | 130ms          | A PC dialog                                                   |
| Navigation        | 160ms          | Sheets, the sidebar, phone pages, the calculator column       |
| Drawer exit       | 200ms          | The phone menu leaving                                        |
| Drawer            | 260ms          | The phone menu arriving                                       |
| Keyboard          | 285ms          | The page beside the soft keyboard                             |
| Loading, skeleton | 1000ms, 2000ms | One spinner turn, one skeleton sheen                          |

- **Answer first, then move.** Content is there in the first frame. Motion is short, travels a few pixels, never delays a tap, and one press plays one motion. Leaving is shorter than arriving.
- **A page change** is one frame: no fade, no rise, with its menu row and tab. Only a phone's task page slides.
- **Pages load ahead** once the first has settled, each with its first rows, and forms load when their list is idle. A page opened before shows its last rows at once. Data saver skips this.
- **Windows hand over:** the loading window becomes the real one without its frame or dimming leaving ([window-handoff.ts](src/main/ui/lib/window-handoff.ts)).
- **A PC dialog** rises 6px and turns solid in 80ms. Its dimming starts in the same frame. Nothing scales, because scaled text snaps sharp at the end.
- **A menu or popover** fades in at its final place and retracts 4px on closing.
- **A sheet** slides up from below. When its content changes by 4px or more it keeps its bottom edge and glides its height. Choices inside a form sheet fill that same sheet, with **Back to form**, and the chosen row has a check at the right.
- **Calculator and Search on a phone** rise 12px from 0.96 scale and recede on the exit step, without dimming.
- **Header glyphs** cross-fade: Menu and Back shift 4px, Calculator and Close stay in place. Old and new titles cross-fade together.
- **Reduced motion** removes all of it. Left are the spinner's and skeleton's pulse and a notification's fade.

#### Discoverable shortcuts

Shown in Settings on a PC with a mouse, as keycaps.

| Shortcut     | Effect                         |
| ------------ | ------------------------------ |
| `Ctrl/Cmd K` | Search                         |
| `Ctrl/Cmd B` | Open or close the sidebar (PC) |
| `Ctrl/Cmd ,` | Settings                       |
| `N`          | The page's new action (PC)     |

They wait while a popup or work page has the keyboard. In a text field only Search and Settings answer.

#### Scroll edges

A scroller softens only the edges that hide more content, in CSS alone ([scroll-fade.css](src/main/ui/styles/scroll-fade.css)): `--scroll-fade-y` 28px, `--scroll-fade-x` 24px, growing over `--scroll-fade-travel` 40px. Browsers without scroll timelines get a clean cut.

- **Mask** on scrollers that draw no border, fill or sticky part of their own: menus, rails, popups (`.ui-popup-scroll`), dialog bodies, sheets, search results, calculator history, chip rows and the tab strip.
- **Overlay strip** on main pages and Settings panes, in the surface's own color. It takes no pointer, adds no height, clears sticky headings and [pinned rows](#what-stays-in-place), and stays under bars and notifications. WhatsApp's canvas has none.
- **Wide tables** have one strip at each side, beside the pinned column, so frame and head never fade.
- Scroll padding is at least the fade. Forced colors, any raised contrast and print turn fades off; reduced motion does not.
- **Scrollbars** are hidden on chips, tabs, menus, popups, the sidebar and search. Long pages and wide tables keep a thin one. A vertical popup never scrolls sideways.

### 3.3 Notifications

- **Place.** PC: always the top right corner, 16px under the tab row and 16px from the edge, on every page and over every popup, and beside a calculator docked at the right. Phone: top middle, `--space-inline` below the header circles. Desktop WhatsApp: docked in its toolbar, up to 480px wide and exactly as tall as the row.
- **The card:** a 40px tile tinted by its status, the title at `--text-section` and the detail at `--text-sm` on one left edge, at most two actions. At most `--toast-w` (384px) wide. Inside padding `--space-3`, on a phone `--space-4` with its actions below. On `--popover` with `--border`; only the icon has color.
- **Close** is a bordered circle on the top right corner, `--space-1-5` past both edges, 24px (28px on a phone, with a 44px target).
- The card lets a tap through to what it covers. Only its buttons, and the open list, take the pointer.
- **Stacked.** The newest is in front. Two more show an edge behind it, each 5 percent smaller and `--toast-peek` lower (10px, 4px docked). Hover spreads them `--space-3` apart; by touch and in WhatsApp **+N more** and **Show less** do. **Clear all** stands on the open list. At most 8 are kept: the oldest plain one goes first, an error last.
- **Time:** success, information and update 4 seconds, warning 6, error 8, loading until its work ends. Plain news counts down even while folded; an error, a warning or one with an action counts only in front. Hover, focus, an open list, a swipe and a hidden window hold the clock, and at least 2 seconds are left after.
- **A repeat** is another card in front. Only the form-check notice and a running job change in place, such as a print on another PC from **Sent to** to **Printed on**.
- **Movement:** on a PC each comes down `--space-3` from above and leaves the same way. On a phone the first slides in from the right and later ones settle from just above. Only transforms and clipping move.
- **Words** go through [notice-words.ts](src/main/ui/lib/notice-words.ts), which its test holds to these rules. The heading names the thing and what happened in at most 44 characters, without a full stop: **Lot 501 returned**. The detail is one sentence with a reason or next step, or nothing. A failure starts with **Could not**, an undo says **undone**, and deleting says **Moved to Recycle bin**.
- **A form problem** is one error: the first problem, then how many are left (**2 more to fix.**). It goes as soon as an attempt finds nothing wrong.
- Screen readers hear an error at once and the rest in turn.

## 4. Screen recipes

### Register chrome

**One order on every list page:** chips, the control line, figures or a one-line note, the count line, the list. A page leaves out what it does not have. Start height, gaps and edges are the same everywhere. Gaps: 12px between the parts, 16px inside a record, 4px under a name.

- **Chips** stand on the page, never inside the list's card. A chosen chip adds no filter tag and no filter entry, and **Clear all** leaves it.
- **Control line on a PC:** search (28rem), [date range](#date-range), **Filters**, sort, view switch, then the page's buttons with the main one last. Under 34rem the search takes its own line.
- **On a phone** search is the shell's own, and one floating circle opens sort and filters in a sheet: **Filter and sort** with a filter icon, or **Sort** with arrows when there are no filters. Active filters give it a `--primary` edge, a tint and a count.
- **Filters on a PC** is a small cascading menu: one row for each field with its value and an arrow, options beside it with a check on the chosen one, a search field only over a long list. Picking keeps it open. **Clear filters** is a small text button in the destructive ink.
- **Sort labels** name the field first and come in pairs: **Date: newest first** and **Date: oldest first**, **Party: A to Z** and **Party: Z to A**, **Listed until: soonest first** and **Listed until: furthest first**, **Net kg: high to low** and **Net kg: low to high**.
- **Figures on a PC** are one card with hairlines between columns: a muted label over the value (title size, weight 600) and a quieter unit. Notes stand beside their figure, or all move to one row below. **On a phone** 18px values stand over 13px labels, one or two columns, the first of three across the top; factual notes go in a quiet footer whose room is always kept.
- **The count line** is the only place that says how many: **2 orders**, **1 company**, in Indian digit groups (`register-nouns.ts`). Narrowed, it reads **Showing X of Y orders**, one removable tag for each filter, and **Clear all**. A search adds neither, because its own field shows the words and clears them. It scrolls sideways and never wraps, except beside a phone's date range.
- While a list loads or is empty, its controls stay in place, switched off.

#### What stays in place

The page has one scroller. What stays is pinned inside it with CSS, and its height is measured only when it changes size ([use-pinned-rows.ts](src/main/ui/hooks/use-pinned-rows.ts)).

- **On a PC** the control row pins under the tabs, never smaller, hidden or wrapped differently, with 12px of the page's own surface above and below it. Two lines of controls in a narrow window both stay. The room above, the chips, the figures and the count line scroll away.
- **The heading row** pins right under that gap. The card's top hairline and both round corners stay over it, so no row shows in the gap, beside the card or through a corner. A list without a heading row, such as Color recipes, slides under the gap.
- **On a phone** the chips, figures or note and the count row pin from the first pixel, with the room above them. Only the list moves. At 640px of height it keeps at least 60 percent of the screen. A phone on its side pins nothing but its header.
- New criteria, another chip or another sort start at the first row, right under what is pinned.
- Keyboard focus in a row stops clear of the pinned rows, and the top edge fade starts below them.
- Loading frames pin the same parts.

**The table (PC)**

- One `--card` frame with a hairline at the surface radius. Head 40px in `--table-head-surface` (9 percent of the theme in light, 15 in dark) with its words in `--table-head-ink`, weight 500, with one divider. Rows are divided by hairlines, without stripes. Cells 16 by 8px; a one-line row is 48px. Numbers end at the right.
- **The first column** (name and badges) and **the last** (the three dots, no wider than they need) stay in place while the rest scrolls sideways, each with a hairline at its inner edge only while something lies under it. Under 40rem the first one lets go.
- Under 62rem the text tightens: names to two lines, dates, badges and owners on one.
- The sorted heading has full ink and a primary arrow; the others show a faint one on hover.

**The three dots** ([dots-button.tsx](src/main/ui/components/dots-button.tsx)) hold every action of a row, on every list, and right-click opens the same menu. In a row they are bare dots with a square fill on hover. Beside real buttons they are an outlined square. On a phone they are a circle of 44px.

**The phone card:** 12px padding, the name and its quantity on one line, a muted second amount, then one line of facts with middle dots, two lines at most. A code such as `2026-27` never breaks at its hyphen. Without a footer the dots stand on the title row.

[screens.css](src/main/ui/styles/screens.css).

### Date range

One control ([date-range-picker.tsx](src/main/ui/components/date-range-picker.tsx)). Which lists, dates and choices: [spec.md](spec.md#dates-on-a-list).

- **Place:** right after the search on a PC, at the end of the count line on a phone. Never inside **Filters**.
- **The button** says the range in the fewest words: **Any date**, `28 to 31 Dec 2026`, `28 Nov to 31 Dec 2026`. A range tints it and adds no tag; **Clear all** clears it. On a phone the count wraps beside it, or the button goes below when the count would have less than 9.5 times its text size.
- **The popup** is two calm areas under one line, and never changes size. On top, a search line without a box (`.bare-search`, the same part as the search window) over the popup's only hairline. On the left, ready choices and years in a rail 10.5rem wide, set apart by one neutral shade and no line: `--background` in light, `--muted` in dark. On the right, the calendar, with **From**, **To** and **Apply** under it.
- **From and To** are one outline with an arrow between its halves. An empty half reads its own name, and `DD/MM/YYYY` while it has the keyboard. Each half has its own whole focus ring.
- **The sheet** has the same parts with the choices as chips, and opens with the keyboard down.
- Typing turns the choices into guesses, best first; Enter takes the highlighted one. The range that stands is one filled row in the selected colors, with an edge at raised contrast and no check. The row under the arrows or the pointer takes the quiet hover shade, and none has it before the person moves or types.
- **The calendar**, here and in `DateField`, has quiet arrows, small weekday names, fainter days of other months, and today as an accent number over a small dot.
- The first and last day are filled circles with a soft band between. Two clicks in any order make a range, read only after **Apply**. A ready choice or a guess applies at once.

### Register loading

A grey bar stands only for a value the app cannot know yet. Everything else is real from the first paint, switched off only while it cannot act.

- **Waits:** rows, figures, counts, versions, states, a record's own title and values. **Never waits:** the frame, headings, chips, controls, the main button with its real label, section names.
- **One frame.** The route's loading frame and the page's own are the same component, built from the loaded row's classes ([register-loading.tsx](src/main/ui/components/register-loading.tsx), [flow-skeletons.tsx](src/main/ui/components/flow-skeletons.tsx), [work-layer-skeleton.tsx](src/main/ui/components/work-layer-skeleton.tsx), [settings-rows-skeleton.tsx](src/main/ui/components/settings-rows-skeleton.tsx)). `TextBar` stands inside the element that will hold the text. `RegisterColumns` gives both the same widths, and the three dots are already there.
- An address that opens a form or record (`?task=`) loads as that form or record.
- `CompanyGate` holds a page until the firms are known, so "no company" is a fact.
- [loaded-shape.ts](src/main/ui/lib/loaded-shape.ts) remembers how many rows each list had and how tall, and the next frame draws those. An empty list waits as its empty card. It holds no records.
- The frame is there at once. Only its bars wait (`--delay-loading-skeleton`, 180ms) and then rise over `--duration-skeleton-rise` (300ms), so a quick answer never flashes.
- `keepRowsWhen` ([query.ts](src/main/lib/query.ts)) keeps the rows of the same list and never those of another.
- `warmLater` ([warm-code.ts](src/main/lib/warm-code.ts)) loads the code of dialogs, sheets and menus once every page is in. All loading ahead starts when the page on screen has its rows, goes one file at a time and waits while someone presses, types or scrolls.
- **More rows** load near the end. There are no page numbers, sizes or totals at the foot. Loading or failing more keeps the rows, the place and the focus, with **Try again** in the list.
- **Empty:** the create button stays in the page's controls and is not repeated. Text is at most 46 characters wide. **Clear all** appears once.

### Home

- **Greeting:** plain type over the board: **Good morning**, **Good afternoon** or **Good evening**, the name in `--primary`, the weekday, date and time muted right below it, on the same left edge. No box, fill or icon.
- **The board:** **Not sent**, **With job worker** and **Ready to deliver** with their counts ([rules](spec.md#one-job-for-each-page)). Search, **Filters** (Party, Job worker, Denier, Color) and sort, oldest first, act on all three. On a PC the columns fill the window and each scrolls under its head. Below 1100px the three names are the chips, and they [stay in place](#what-stays-in-place) with the control row. On a phone the greeting stays with them.
- **A column** is a quiet grey tray in `--tray-surface` with cards 8px apart. With one column there is no tray and no heading, and **Select** ends the count line.
- **A card** has the color and denier, party and order number, the job worker, the quantity of its own column and any rejects; no progress bar. Its three dots stand in the top right corner and hold every action; no button on the card repeats one.
- **The menu:** **Send to job work**, **Mark returned**, **Return with count**, **Make delivery challan**, **Open order**, **Edit order**, **Complete order**, **Cancel order**.
- **Mark returned** saves at once; its notification offers **Undo** and **Add count**. **Return with count** opens `ReturnSheet` in place.
- **Ticking** (Shift-click, **Select** or a long press) brings a solid bar with the count, the same actions and **Clear**. An action that cannot run says why, such as **Pick rows of one party only**.
- The columns arrive together. Each has its own **Try again** and its own empty line. When all are empty: **Ready to start** with **Add a party**, **Add a denier** and **Make an order**, or **Nothing needs action** for someone who may do none of these.
- Without Orders, Home offers a button for each page the person may open. With no page at all it says an admin has to give access.
- Quantities of different stages are never added up.

### Orders and order form

- One line for each order. Chips **Open**, **Completed**, **Cancelled**. A line has the number and party, the yarn (`Navy Blue · 20/1`), the date, and the quantity with cones first. The menu has Edit, Complete, Cancel and Reopen.
- **The form** has **Order date**, **Party** and **Address** in one row on a PC, a hairline, then **Orders**: the challan box table ([Challan rows and foot](#challan-rows-and-foot)) with one order in each row, under **Sr.**, **Denier**, **Color**, **Cones**, **Rough weight** and **Job worker**, and **Add row** at its foot. Its window is 60rem wide where the screen allows, so the usual names show whole, and nothing scrolls sideways at 900px. A phone has one card for each row.
- **A new row** copies the job worker above it and starts on its denier. Enter in the last field adds one. The only row has no remove button; removing a filled one offers **Undo**. A problem names its row (`Row 2: Choose a denier.`).
- **Edit** has the same table with its one row, no **Add row**, and **Note** last.
- The heading names the next number, or the range the filled rows take (`Orders / New order / ORD-5 to ORD-7`). Choosing a party fills its first address. One saved order is named in the notification and opens; several show `3 orders saved` with their numbers, over the list.
- **No quantity** is `-` everywhere, never `0`.
- **The record** ([Record views](#record-views)) has seven figures: `Ordered`, `Sent`, `Good`, `Rejected`, `Lost`, `Delivered`, `Left`, cones over kg, and **Not counted** for a return without a count. Then the facts, and one **History** table (`Date`, `What happened`, `Record`, `Cones`, `Weight (kg)`, `Note`), oldest first, with links where the person may follow them. The next step is the main button while work remains; the rest is under the three dots.

### Calculator

- **One layout:** past sums, the screen, the keys. Nothing covers the keys.
- **Two places.** A 288px column on a PC from 768px, at the left or right. A whole page on phones, on Android at every width, and when unsaved work holds the wide frame below 768px. It never floats.
- **The column** pushes the page, its bars and its notifications aside; tabs and window buttons keep their place. At the left the sidebar closes to its rail. Opening and closing take one step; changing sides is a cut that keeps the sum. It stays open from page to page, and closing it brings the sidebar back. From 1100px both can be open; below that, opening one closes the other.
- **Its bar** has **Calculator**, **Move to right side** or **Move to left side**, and **Close calculator**. The side is remembered. Escape closes it and returns focus to its button in the sidebar.
- **Past sums** fill the room left. A tap puts a result on the screen, **Clear** empties them, and an empty list says **Finished sums appear here**.
- **The screen** is a card: the sum muted on one line, the answer largest, then **Copy** and the running total (`= 1,25,000`). A long answer shrinks.
- **Keys** are four by five on `--radius-capsule`: digits on `--card`, **C**, backspace and percent a step darker, operators tinted, **Equals** solid primary. 44px in the column (36px under a 620px tall window), `clamp(48px, 8.4dvh, 72px)` on the page. Each flashes when typed and taps lightly, harder for **Equals** and **Clear**. A short window hides past sums first.

### Weight input

[weight-input.tsx](src/main/ui/components/weight-input.tsx): always kilograms, up to 3 decimals, value and unit in one field, a number keypad on a phone. No grams and no unit switch. A worked-out weight has the read-only look.

### Tare on a challan

- **Add tare** stands at the right end of the section title's line, and the tags take a line below only when there are some: one tag for each item with its weight (**Paper tube** `0.025 kg per cone`, `1 of 2 boxes` when some rows skip it). **Add tare** ticks items from Masters or adds a **One-time weight**, **Per cone** or **Per row**.
- **A tag** opens its rows: untick one, **All boxes**, or **Remove from challan**.
- **In a row** only **Packing tare** is typed. **Total tare** appears once there is an item, and opens its working: gross, packing tare, each item (`50 × 0.025`), total, net. In a form each item can be left out of that row.
- The summary shows `Packing 1 + items 2.5` when both are above zero. [tare-controls.tsx](src/main/ui/components/tare-controls.tsx).

### Challan rows and foot

- **On a PC every lot is its own card,** `--space-4` apart: the lot's line, the box table, then the foot. Figures the app works out are plain text. The headings and boxes of all cards share one set of columns; the last holds only remove buttons. The lot's line follows none of them. A saved challan uses the same cards to read.
- **The lot's line** starts as small fields from the left: **Lot** 6rem, **Denier** 13rem, **Color** 15rem. Choosing the color, or going on to the boxes with a denier chosen, turns them into text (`Lot 2  20/1  Navy Blue`) with a pencil, **Edit lot details**; the whole line opens it again on the first field. Without a color it shows lot and denier. A missing or wrong denier keeps the fields open. It closes only after the press has ended. A lot that comes with a denier starts closed, and an order's lot has no pencil. Its orders and badges stand below it.
- **The box columns** are **Sr.**, **Pack**, **Box number**, **Cones**, **Gross kg**, **Packing tare**, **Total tare** when there is an item, and **Net kg**. **Sr.** counts the rows through every lot, in muted figures; it is never saved or typed, and the paper prints the same count. A phone card shows it before the box: `3` in muted figures, then `Box 1596`.
- **The box headings** are the registers' heading row: `--table-head-surface`, `--table-head-h`, edge to edge between two hairlines.
- **The foot of a lot** is one line: **Add row**, its plus on the left edge of the first column, and the count ending under the net figures.
- **A new row, and a new lot, takes Box or Bag** from the row before it ([spec.md](spec.md#printing)).
- **On a phone** lot and denier share a line, the color takes the next, and they collapse to the same one line. Boxes are cards without a heading row.
- **Pack** (`PackSwitch`, **Box** or **Bag**) leads each row and only decides the printed word ([spec.md](spec.md#printing)).
- **The foot** has **Remarks** at the left and **Summary** at the right, three parts to two, each label over a box of the same edge, radius and inset. On a PC both boxes start and end level; on an edit, **Reason for changes**, which may stay empty, takes its room from Remarks. A phone stacks them. The summary has total boxes, cones, gross, tare, and net in stronger type, always there. Custom challans add **Total bags** when typed.

### Recycle bin

Built like Orders. A row has **Restore** for records the person may restore. Its facts begin with when it was deleted, then the type, the firm where it has one, and the description. One quiet note above the list explains how long things stay.

### Logs

- Managers only. Newest first under **Today**, **Yesterday** and dates.
- One row for each change. On a PC the columns are **Time**, **Action**, **Record**, **Change** and **By**; a narrow list puts the record and the time on one line, then the action and the person, then the changed fields, and has no heading row to pin. Day headings scroll with their rows. The action (**Added**, **Edited**, **Deleted**, **Restored**) is a colored word, never a pill.
- **Change** holds one field on each line as `Field: before → after`, with **Blank** for nothing. A new record shows `Field: value`. Past four fields the row shows three and opens the rest. The firm stands beside the record only for someone with more than one. The area is a filter, not a fact on the row.
- Search, [date range](#date-range), **Area**, **Action** and **Firm**; no sort and no actions.

### Users

- Managers only, and only the people they may change. Columns: **Name**, **Role**, **Phone or email**, **Status**, **Last seen**.
- **The menu:** **Edit**, **Create code**, **Devices**, **Sign out everywhere**, **Block** or **Unblock**; for a blocked person **Edit**, **Devices** and **Unblock**. Blocking and signing out ask first.
- **The record:** facts, **Access**, **Devices** each with **Sign out**, and **Block** alone at the end.
- **The form:** **Name**, **Phone**, **Email** (one of the two is needed), **Role**, **Access**. Access is **Hidden**, **View** or **Edit** for each area, the switch **Can delete and restore**, and **View everything** or **Edit everything**. For an admin it says **Admins can do everything.** A new phone or email asks first, because it signs the person out.
- **Create code** shows the code large, **Copy**, when it ends, and one line: call the person on their saved number and tell them to sign in as usual and type it. It is gone when the window closes.

### Access in the interface

Rules: [spec.md](spec.md#users-and-staff-access). The screen hides what a person may not do; the server decides.

- **Hidden:** no menu row, tab, Home column, search result or shortcut. A link shows **You do not have access** with **Go home**.
- **View:** records open and print, without any control that changes them, tick boxes or drafts.
- **No delete right:** no delete, no undo of a return and no **Recycle bin**. Throwing away a draft needs only **Edit**.
- A change applies while the app is open.
- [route-access.ts](src/main/ui/lib/route-access.ts) decides pages and [use-access.ts](src/main/ui/hooks/use-access.ts) answers screens. No screen checks a role itself.

### Masters

- One page with five lists as chips: companies, parties, colors, deniers, tare items. They start empty.
- **Columns:** Companies **Name**, **Phone**, **Email**, **GST number**; Parties **Name**, **Phone**, **GST number**, **Addresses**; Tare items **Name**, **Weight (kg)**, **Applies to**; the other two **Name**. A phone card has the name and one line of facts.
- **Records** open in windows; **Edit** is the main button, and a saved edit returns to the view. A company lists its phone numbers one below the other, email, website, GST and PAN numbers and address; a party its addresses; a color and a denier their **Color recipes** with a small shade; a tare item its weight and use.
- **Forms:** phone numbers stand two to a row, each with a remove button once there are two, and **Add phone** takes the next free place; on a phone they stack. A tare item has `Name`, `Weight (kg)` (blank reads `0 kg`) and `Applies to` (`Per cone`, `Per row`). More details are folded and open by themselves when they hold something. An optional select offers **Not specified**.

### Challans, drafts and Color recipes

**The list**

- Chips: **Drafts**, **Delivery Challan**, **Job Work Delivery Challan**, then each custom challan by name, each with its count, 0 included. No **All** and no **Filters**. The count line adds weight and boxes: `6 challans · 831.45 kg · 9 boxes`.
- The menu starts with **Print** and **Print 3 copies**. A job work challan sent without a weight reads **Not weighed**.
- **Drafts** use the same columns: party with the last-saved day, type and date, boxes, lots, cones and net so far. Their menu has **Open** and **Delete**.

**The form**

- One frame for every challan: **Challan type**, **Challan date**, party or job worker, address, a hairline, then **Yarn** (**Items** on a custom challan) with ready orders, [tare](#tare-on-a-challan), lots and boxes, and [the foot](#challan-rows-and-foot). Changing to one with another form asks first.
- **First use of a fixed challan:** a popup with its name as the title, one line, then **Prefix**, **Start from**, **Suffix**, the number as it will print, the 1 April switch and **Terms**, with **Cancel** and **Save and continue**. The form it belongs to stays behind it, dimmed ([rules](spec.md#challan-types)).
- **Address** waits for the party (**Choose party first**), then takes its first address; **None** clears it, and a party without any reads **No saved addresses**.
- **The number in the heading** can be changed in place ([rules](spec.md#typing-a-number)). At rest it is plain heading text; pressed, a field (`.number-box`) stands around the digits alone, red when refused. On a phone the whole title is the target and opens a small popup. Not for drafts, **No challan** or views.
- **A delivery** opened from orders has one card for each, filled with denier, color, order and the returned lot that still has yarn, and starts in the first **Gross kg**. **Add row** copies the cones, and Enter walks through the row and adds the next. The count reads `75 of 95 cones ready`, or `75 of 100 sent` without a count; more than ready is allowed with a calm note. **Order completed** is a switch beside it. Without an order, the party's ready lots are offered, with **Add yarn without an order**. Only party, denier and a weight are needed. Editing or deleting says when it reopens an order.
- **Save draft** keeps anything that was entered. On an empty challan it saves nothing and says **Nothing to save yet** ([rules](spec.md#challan-drafts)), and leaving one asks nothing. **Save & print** stands beside **Save challan**, whose notification offers **Print**.

**The record:** **Net weight**, **Gross**, **Tare**, **Boxes**, **Cones**, then type, date, financial year only when numbering restarts, order, tare items, address and remarks, then a table for each lot without empty columns. **Delete challan** stands apart. A deleted entry opens a not-found page that names the Recycle bin.

**Paper** takes nothing from the screen's theme: Arial with a Georgia masthead, black rules and bold in place of fills, millimetres and points. A copy is 105 by 148 mm with a dashed cut line. Blank GSTIN, PAN and phone lines are left out. **Sr.** is the first column, as wide as three digits, and counts on through all lots and pages, the same on every copy.

**Labels** ([label-pdf.ts](src/main/lib/pdf/label-pdf.ts)) are pure black on white in Inter, whose five weights travel in the file ([label-fonts.py](scripts/label-fonts.py) makes them). A label is 96 by 88.5 mm in the middle of its 105 by 99 mm part, ruled with a 1.6 mm top line, on three equal columns: lot, cheese and shade start on the third. The carton number is the largest, then the heading, and net is the heaviest weight. Our name takes a slimmer heading than the party does. Names step down half a point at a time, lines of even length, to 8 points on whole words and smaller only for a very long one. Cut lines are dashed and end 5 mm from the edge of the sheet.

**Color recipes**

- **List** or **Grid** (two columns on a phone, four from 768px, five from 1280px), by Denier, then Color. Each has a woven band in its color (5px strands), denier, color and note. Without a shade the band is a dashed empty one of the same height.
- **The record** leads with denier and color, then shows the yarn large with its **Note**, and no hex code.
- **The form:** **Denier**, **Color**, **Note**, and **Color swatch** with an 8px-strand preview, its hex and **Remove**.
- **Scan color** is for phones only and fills the screen with **Camera** and **Photo**. The camera has a 220px corner frame, a torch and a hint. A photo is read by itself: what is not yarn dims (`--yarn-scan-dim`), yarn is tinted (`--yarn-scan-tint`) and outlined (`--yarn-scan-edge`), with **Auto-detected** and **Change photo**. Below are the preview, one **Shade** slider from **Darker** to **Lighter**, a line with the hint and the hex, then **Use color**. How it reads a color: [spec.md](spec.md#masters-and-color-recipes).

### Job Work

- Tracks yarn; **New challan** opens the send form in Challans and comes back. Chips: **Job workers**, **Returned**, **Rejected**, with counts.
- **Job workers:** one row each with sent, good (and `not counted`), rejected, lost and pending, plus cones sent without an order. Opening one shows their lots in the same place, with the name as a tag to remove. Searching here lists matching lots that are out. **Filters** has **Order**: All or **No order**.
- **A lot** has only its three dots, with **Mark returned**, **Return with count** and **Assign to order** in them.
- **Rejected** ticks cones for **Send for re-dyeing**, or **Remove** with Undo.
- **The send form** is the challan form with lots and boxes, suggesting past cone counts. **No challan** saves without a number or paper. Orders with the same denier, color and job worker become one lot; several job workers follow one another (`1 of 2`).
- **Return with count:** **Return date**, a hairline, then **Cones back**, **Rejected** and **Weight (kg)**; **Rejected weight (kg)** and **Note** under **More**. When fewer come back, it asks whether the rest stays with the job worker, the default, or is lost. When more come back, a warning says how many (**3 cones more than sent. You can still save.**).
- **The record** is the challan's, and each lot adds its status, its actions, **Sent**, **Good**, **Rejected**, **Lost** and **Still there**, and its **Returns** table with **Edit** and **Undo**.

### Devices and approval

- **Connected devices** is a section of Settings. **Sign in device** leads in its own card, then the devices, this one first: platform tile, name, **Active now** or the last time, and **Details** and **Revoke** in the menu. Details has a 48px tile, the exact time and the browser text, in a window of at most 480px.
- **Approving** on a phone offers **Scan QR code** or **Enter code**; a PC starts with the code. It shows the device and account, then asks for the last four characters. Each person approves only their own device.
- **The scanner** fills the phone. Four corner marks (4px, 36px long, 14px corners) frame a square of at most 288px. Outside it dims by 66 percent black, 78 at raised contrast, and only the inside is read.

### Settings

- **On a PC** a window of at most 960 by 720px, 24px from the edges, in the page tone. Its rail uses the sidebar's rows in the three groups of [spec.md](spec.md#settings), with **Search** on top (the `/` key) that finds single settings. The arrows, Home and End walk the rail. The heading reads `Settings / <Section>`, with the firm select beside Close.
- **On a phone** an index of the same groups as cards, one line for each section with a 32px tile, no search and no summary of values, then the section as a page, with the firm select first. The select stays in place while the section scrolls, except while someone types.
- **Every section** is a quiet group heading and one card of rows: name and hint at the left, value or control at the right ([settings-group.tsx](src/main/ui/components/settings-group.tsx)). A single group has no heading, so **This device** shows only where there is a second one.
- **Controls:** on or off is `Switch`, steps are `Stepper`, a short choice is segmented, a color is a row of discs with a ring and check.
- **A typed setting** (`SettingsField`) is a row too: its label at the left, its field at the right, every field 17rem wide. Below a 27rem pane the field goes under its label, and long text such as **Terms** always does. Its error stands under it, and nowhere else. A number being set up is followed by one row that shows it as it will print.
- **Save and Cancel** stand at the foot of the pane, outside its scroll, and only while something has changed. On a challan that has no settings yet they stand from the start. After a save the focus goes to the pane's heading.
- **A row that opens more** (`SettingsOpenRow`) is one target from edge to edge, with a chevron, or with the small button that says what comes first (**Set up**). **Add custom challan** is the last row of its card, with a plus where the others have their chevron.
- **One challan** opens in the same pane, Back at the start of the heading, its name leading the pane at `--text-title`. Closing it puts the focus back on its row. **Delete custom challan** stands in its own card at the end. Someone who may only look sees the same rows with values in place of fields.
- **Appearance:** Color mode, Theme, Contrast, Text size. **Controls** has **Start with system** on Windows and macOS, off with a reason on Linux. **Printing**, on the desktop app, has **Print from other devices** and **Name of this PC**. Closing the PC window keeps the app in the tray with **Open** and **Quit**.
- **Account:** name, phone, email and role, **Edit profile** for the main admin, and **Sign out** in its own card at the end.
- **AI connections:** **Allow AI connections**, then each connection with its status, switch and menu, and **New connection** in the heading. The code window has three steps, **Address** and **Code**, each with a copy button.

### Android permissions

- **Set up this phone** opens once after sign-in while something is missing: one line, one card of rows, **Continue** at the bottom, which always works. It keeps no progress, because Android closes the app when **Allow from this source** is switched on.
- **A row** has an icon, a title, what it is for, and **Allow** or a green **Allowed**. Refused, the line says what to do. **Allow** asks Android again, or opens its settings page when it no longer asks. Settings shows the same rows.
- A blocked camera offers its settings and **Try camera again**.

### Codes

- **Typing:** `CodeInput` has one box for each character in groups of four with a dash: 8 for sign-in, 12 for an AI connection, 4 for the end of a login code, and four boxes of four for the whole one. One real field lies over them, so paste, autofill and small letters work. The box being typed in has the focus edge, and all turn red when refused.
- **Showing:** `CodeText` at `--text-title`, semibold, in the same groups. A code never breaks over two lines; it gets smaller.

### Sign-in

- The `threads` wordmark alone, one appearance control, and no business name.
- **One screen for everyone:** a switch between **Phone number** and **Email**, which opens on the last one used and moves nothing, then the code step. **Sign in** works once 8 characters are in. A quiet line says a trusted person can give a code. No text names Telegram.
- **Phone:** the form stands on the page, with its buttons at the bottom of the screen and above the keyboard. No QR code; a signed-in phone scans from Settings or opens the camera link.
- **PC:** one card, the form at the left and **Sign in with QR code** on `--sidebar` at the right, buttons level with the end of the QR side. The QR starts by itself, with **Starting…** in the same square until then, and **Try again** when it cannot start, dark on white in every theme, with its code below and **Waiting for approval. Keep this page open**. Both approval screens say **Approve device**.
- The browser check is unseen and shows its box only when a person must act.
- Switched off, the main button is `--muted` with a `--border`; while it works it keeps its fill with a spinner. A refused code stays to be corrected.
- **Notices:** **Your session ended. Sign in again. Anything you had not saved was not kept.** An unknown page says **Page not found** with **Go home**. A crash says **This page could not open**, that saved records are safe, **Try again** and **Go home**.

### Download app

- In a browser only, from the sidebar, search and `+` on a PC, never in the phone menu ([rules](spec.md#navigation-and-screen-memory)).
- One card for this device with its icon, build, size and **Download**, then **Other devices**, or **All devices**, with a row for each platform: **Apple Silicon** and **APK** as quiet text, **64-bit** and **ARM** as buttons. Full names for screen readers. Only builds that exist, one quiet `Version X`.
- Without release information: **Downloads are not available right now.** and **Check again**. A failed refresh keeps the links.

### WhatsApp tab

Where it exists: [spec.md](spec.md#navigation-and-screen-memory).

- **One tab,** opened from the sidebar, from `+` under **Desktop**, or by sharing. Its mark is the real logo ([whatsapp-mark.ts](src/main/lib/whatsapp-mark.ts)) in the color of the icons around it.
- **The toolbar** is one row as tall as the tab bar: account button (status dot in color and shape, name up to 320px) and reload at the left, one `--space-1` apart; docked [notifications](#33-notifications) at the right, 4px folds, one line each.
- **WhatsApp accounts** is a small window with a row for each account, the name over one quiet line, the one in use with its state and a check. **Rename** edits in place; **Remove** or **Forget sign-in** stands on the one in use; **Add account** asks for the name first and reads **Account limit reached** at the limit. A click on a row switches to it.
- **Files waiting** for another account show as a tag with their count, its name and a switch button.
- **The canvas** fills the work side to its edges, with no frame or corners. Nothing but the window, sidebar, calculator and tabs changes its size.
- **The attach card** lies in a view of at most 384px, 4px from the right and 84px from the bottom, which keeps 96px free above WhatsApp's own field.
- **Theme** follows the app until someone picks one inside WhatsApp. Nothing is injected into its page.
- **Menus** draw on a view of their own above WhatsApp, only as large as the menu.
- **What hides it:** a dialog, or a popup that reaches the canvas. A picture of it lies underneath in the same place ([whatsapp-still.ts](src/main/ui/lib/whatsapp-still.ts)), in memory only, so nothing goes blank; an account still opening shows **Opening WhatsApp**.
- **Keyboard:** F6 and Shift+F6 go round tab, toolbar, WhatsApp, attach card and notifications. Escape returns to WhatsApp. Search and Settings work from inside it; `Ctrl B` stays its own bold.

## 5. Review checks

- **Sizes:** 320, 360 and 767px, 768, a middle width and the widest page, with a long company name and a safe area. Crossing 768 keeps drafts, scroll and calculator.
- **Looks:** light and dark, several of the ten themes, soft and raised contrast, text at 100 and 125 percent, a live change of the system's mode.
- **States:** full, empty, loading, failed, off, focused, hovered, selected, pressed, dragged.
- **Fit:** words, units and buttons inside their edges; circles round; nested corners even; edge fades only where more follows; focus rings whole.
- **Keyboard alone,** then a pointer, through navigation, search, forms, dialogs and settings.
- **Shells:** the same on web, Electron and Android. A real phone is reported apart.

## 6. Automated contract checks

- **Movement and loading:** `layout-jumps.spec.ts` holds the data back on every screen and fails when anything moves, blanks or answers early. `steady-screens.spec.ts` and `steady-work.spec.ts` record every frame of a normal day. `pinned-rows.spec.ts` scrolls every list and fails when a control row, heading or chip moves or a row shows in a gap. `no-flicker`, `loading-consistency` and `cold-boot` guard the first paint, `skeleton-first-paint.test.ts` one frame for each route, `chunk-graph.contract.test.ts` what the first paint loads.
- **Looks:** `visual-guards.test.ts` (colors and sizes from tokens, headings, one Close, layers, fonts), `headings.spec.ts` (where a slash stands, a record's name first in its details), `contrast-settings`, `theme-mode-motion`, `color-motion-consistency`, `forced-colors-menu-rows`, `text-size`, `button-families`, `controls`.
- **Behavior:** the other files in [tests/ui](tests/ui) are named after the screen they guard.

The Android launch colors have no automatic check. A new shared rule needs a token first.
