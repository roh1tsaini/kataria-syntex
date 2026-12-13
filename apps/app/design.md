# App design

## 1. Shared design system

One design system serves the shared web, Electron and Android bundle. Width decides the presentation, never the shell: one page renders as a phone layout below 768 pixel and as a wide layout from 768 pixel up.

Three layers, one owner each. Tokens carry geometry, density, type, color, layering and motion. Shared components carry interaction and appearance. Skins change color only. A screen composes those pieces and never invents a style.

- [globals.css](src/main/ui/globals.css): Semantic colors, geometry, density, type, focus, layering and motion tokens.
- [src/main/ui/components/ui](src/main/ui/components/ui) and [primitives.css](src/main/ui/components/ui/primitives.css): Buttons, fields, pickers, calendars, menus, dialogs, sheets and their shared geometry.
- [shell.css](src/main/ui/components/shell.css), [shell-frame.css](src/main/ui/components/shell-frame.css) and [choice-page.css](src/main/ui/components/choice-page.css): Navigation, page headers, settings, search launcher and option lists.
- [work-tabs.css](src/main/ui/components/work-tabs.css): Wide work tabs, the tab picker and the WhatsApp tab toolbar.
- [screens.css](src/main/ui/styles/screens.css): Metrics, register chrome, tables, receipts, job work and operation forms.
- [signed-out.css](src/main/ui/styles/signed-out.css) and [device-approval.css](src/main/ui/styles/device-approval.css): Sign-in, downloads, scan approval and device approval.
- [register-board.css](src/main/ui/components/register-board.css) and [process-overview.css](src/main/ui/components/process-overview.css): Board columns, record cards and process controls.
- [history-diff.css](src/main/ui/components/history-diff.css): Before-and-after change comparison.
- [appearance-settings.css](src/main/ui/components/appearance-settings.css), [appearance.ts](src/main/ui/lib/appearance.ts) and [use-theme.ts](src/main/ui/hooks/use-theme.ts): Skins, color mode, text scale, contrast settings, preview and persistence.
- [masters.css](src/main/ui/styles/masters.css) and [pvc-tubes.css](src/main/ui/styles/pvc-tubes.css): Master lists, detail forms, recipe groups and PVC-tube facts.
- [job-work.css](src/main/ui/styles/job-work.css) and [draft-forms.css](src/main/ui/styles/draft-forms.css): Job-work facts, reconciliation and the operation draft forms.
- [android-permissions.css](src/main/ui/components/android-permissions.css): Android guided permission setup and the permission prompt.
- [camera-scanner.css](src/main/ui/styles/camera-scanner.css): The QR scanner and the weight-scan camera view.
- [spec.md](spec.md): Business behavior, permissions, save rules and shell capabilities.

### Design quality bar

Every screen, control and change meets these measures, so a review is yes or no answers.

- **Text contrast**: 4.5:1 or more against its own surface, WCAG 2.2 AA.
- **Control edge, focus ring, icon, boundary**: 3:1 or more against its neighbours, WCAG 2.2 AA.
- **Dark muted text**: 9.1:1 or more over the dark canvas, APCA Lc -68 or darker.
- **Light status ink on its soft fill**: 5.7:1 or more. The lowest are destructive at 5.72:1 and warning at 5.78:1.
- **Dark status ink on its soft fill**: 5.81:1 or more for all five status inks.
- **Dark popover step over the canvas**: 1.35:1 or more.
- **Scanner scrim against white brackets**: 6.7:1 or more in both modes.
- **Selection cue**: Always a shape, fill or check plus color, never color alone, and always a system highlight under forced colors.
- **Press feedback**: Composited scale only. A pressed control never changes its layout.

- **Selection is never color-only.** Active chips, filter pills, tabs, segmented controls and the appearance tiles use a filled primary capsule or an explicit outline, check mark or raised thumb beside the color change, and each restates its state with system highlight colors under forced colors.
- **Light mode uses elevation, not a hairline alone.** A resting surface keeps its crisp border and adds the first elevation step, raised controls take the second, popovers the third and floating layers the fourth. A card or a table never sits flat on its outline alone.
- **Dark mode builds depth from surface steps.** Each step raises the surface luminance, keeps the crisp border and adds a top specular rim, so a raised layer reads as lit rather than as an invisible blur. The dialog scrim is the strong 72 percent step, because a quiet dark canvas needs a firm dim to move the eye into the card.
- **Frosted glass stays legible.** Navigation chrome mixes a 76 percent tinted card in light mode and a 74 percent popover in dark mode, blurs with `blur(16px) saturate(150%)`, wears a 16 percent hairline and a specular rim, and falls back to an opaque surface with no blur wherever blur is unsupported or reduced.
- **Data stays selectable.** Text in pages, cards, tables and notices can be selected and copied. Only chrome refuses a selection: `button`, `[role="button"]`, `[role="tab"]`, `[role="menuitem"]`, `[role="option"]`, `summary`, `.ui-button`, `.ui-chip` and `kbd`. A field accepts a selection only where it is readable.
- **Feedback is tactile, never structural.** Press depth rides the composited `scale` property through `--press-scale` (0.975) on a lone tap target and `--press-scale-subtle` (0.985) in dense chrome. Reduced motion pins both to 1, so the control still shows its state color and never moves.
- **One primary action per screen.** Plain English, a clear reading order, real records and real totals. Empty, loading and error states each name the current task. No decorative charts, dummy activity or promotional copy.

Layer order is one token ladder: base 1, sticky 10, chrome 25, drawer 30, page 31, swipe 32, nav 33, floating action 35, search 45, overlay 50, popover 60, toast 65 and skip link 100.

```mermaid
flowchart TB
  subgraph Phone["Phone"]
    P1["Page content, scrolls"] --> P2["Top-edge scroll scrim"]
    P2 --> P3["Floating circles and title pill"]
    P3 --> P4["Search surface"]
    P4 --> P5["Sheets and dialogs"]
    P5 --> P6["Popovers and menus"]
    P6 --> P7["Toasts"]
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

One bundle, one route tree and one component set serve both form factors. Only CSS and one media-list hook decide which presentation paints, so a page crossing 768 pixel keeps its mount, its drafts and its scroll position. The shell keys deliberately exclude the form factor.

| Token         | Phone, under 768px                                     | Wide, 768px and up                                          |
| ------------- | ------------------------------------------------------ | ----------------------------------------------------------- |
| `--gutter`    | 18px                                                   | 28px                                                        |
| `--app-bar-h` | 68px                                                   | 60px, or 52px once work tabs are present                    |
| `--touch-min` | 44px                                                   | 32px                                                        |
| `--control-h` | 44px                                                   | 36px                                                        |
| `--text-page` | 28px                                                   | 30px                                                        |
| Navigation    | Sliding drawer, floating circles, bottom sheet islands | Persistent sidebar track, work tab bar, sticky page actions |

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

**The phone drawer is full-bleed.** `inset-block: 0` on the drawer, no top or bottom gap, and the panel keeps `width: min(320px, 100vw - 56px)`. The header and footer carry their own padding inside that bleed and both respect the safe areas, so the drawer reaches the screen edges while its rows stay inset.

- The page travels under the swipe on `--drawer-swipe-progress` and rounds its opened corner at 40px. The drawer clips rather than squashes, and its company switcher tightens at 290px and drops its mark below 16em.
- The wide sidebar is a real track. It transitions its own inline size on the navigation duration with the surface curve, and the panel inside keeps its full 248px so its rows never squash while the track clips it. Collapsed sets the track to 0.

**Floating chrome on phone.** The header circles, the drawer close and the scrolled title pill share one glass surface: a 76 percent tinted fill, the navigation hairline, the glass rim and `blur(16px) saturate(150%)`. Under them sits the top-edge scroll scrim: a gradient from 88 percent of the canvas at the top edge through 55 percent at 62 percent to transparent, one half control taller than the header padding, taking no pointer and hidden under forced colors. It washes a scrolled row back to the canvas instead of painting a solid bar.

### Responsive breakpoints and containers

Two width bands and one pointer policy carry the layout. Everything else is a container query on the piece that actually needs to reflow.

- `width < 768px` (`globals.css`, `shell.css`, `screens.css`): Phone tokens, drawer navigation, floating circles, sheet islands, bottom bars, single-column recipes.
- `width >= 768px` (`globals.css`, `shell.css`, `work-tabs.css`): Wide tokens, sidebar track, work tab bar, sticky page actions, table layout.
- `width <= 360px` (`primitives.css`, `job-work.css`, `draft-forms.css`, `signed-out.css`, `android-permissions.css`): the compact phone stack takes dialog footers at full width, a download target as a column, one-column receipt and draft grids, and hidden tiles.
- `width < 380px` (`signed-out.css`): The brand lockup name caps at 132px and wraps or truncates.
- `width <= 340px` (`calculator-surface.css`): Calculator keys shorten to `clamp(48px, 7.6dvh, 64px)` with a tighter gap.
- `pointer: coarse` (`globals.css`): 44px touch minimum, control heights take it, the work tab bar grows to 56px, calendar days grow.
- `any-pointer: coarse` with `pointer: fine` (`globals.css`): a hybrid machine keeps a 44px touch minimum, a 40px control height and a 148px minimum tab.
- `@container register-table` 62rem and 64rem (`screens.css`): Two-line row clamp, sticky actions column, owner column reveal, tighter widths.
- `@container register-tools` 34rem (`screens.css`): The register search takes a full row above the sort control.
- `@container settings-pane` 34rem (`shell.css`, `appearance-settings.css`): Theme tiles drop from five columns to three, contrast choices tighten.
- `@container history-diff` 32rem (`history-diff.css`): The two-column comparison stacks to one.
- `@container work-page` 36rem (`masters.css`, `job-work.css`, `draft-forms.css`, `pvc-tubes.css`): Field grids drop from three columns to two and then one.
- `@container calculator-panel` 560px block (`calculator-panel.css`, `calculator-surface.css`): The tape window drops from two rows to one.
- `@container calculator-page` 680px (`calculator-page.css`): The page splits into a keypad column and a history column.
- `@container choice-options` 290px and 12em (`choice-page.css`): Option rows lose their arrow, then their lead icon.
- `@container phone-drawer` 290px and 16em (`shell.css`): The drawer company switcher tightens and drops its mark.

The touch policy in one line: a coarse primary pointer raises every control to the 44px touch minimum, while a fine pointer keeps the dense 32px and 36px steps, so a mouse layout never becomes airy and a tablet wider than 768 pixel never becomes cramped. A control inside a field keeps the touch minimum without changing the field's own height.

### Wide work tabs

Chrome-style work tabs appear on wide web and wide Electron only. Phone layouts and every Android width keep single-page navigation with no strip.

- **Bar height.** The work tab bar is 52px, 56px on a coarse pointer. While tabs are present the app bar takes that height, so the bar and the page heading share one row. Without tabs the bar stays 60px.
- **Pill height is separate.** A tab slot is one control tall: 36px on a fine-pointer wide layout, 44px on a coarse pointer. The bar is taller than its pills, and a tab never stretches to fill the bar.
- **One weight for every tab.** Weight 500 in the resting, hover and active states. The active tab is carried by a card fill, a control border and the control shadow, never by a heavier weight.
- **Width.** A slot is at most 220px and at least 136px, 148px on a hybrid machine and 160px on a coarse pointer. The tab cap is measured, not fixed: the bar divides its free space by the minimum slot plus the gap, and the add control disables itself at the limit.
- **Drag reorder.** A 5px mouse move starts a drag; a touch press needs 300ms or 8px. The dragged tab lifts at 1.03 with the drag shadow, the neighbours shift over 150ms, and an edge hold auto-scrolls at 48px from the edge.
- **Close.** A 26px circle with a 12px glyph, hidden until a hover or focus on a fine pointer, and a 44px target on a coarse pointer. The active tab always shows it.
- **WhatsApp tab.** The in-tab toolbar row is as tall as the greater of the docked-notice height, the control height and the touch minimum, so a docked notice and the account pill share one line without moving WhatsApp.

### Soft keyboard

The app window stays edge to edge under the soft keyboard. Android reports the covered height, the page reads it as one registered length, and every consumer lifts by it.

- **Window policy**: `adjustResize` in the manifest, `WindowCompat.setDecorFitsSystemWindows(window, false)` in the activity, `insetsHandling: "disable"` for the system bars, and `interactive-widget=resizes-visual` in the viewport meta tag.
- **One token**: `--keyboard-inset`, a registered length at 0 by default, written by [keyboard-inset.ts](src/main/ui/lib/keyboard-inset.ts). A platform that reports the inset in one step sets `data-keyboard-animated="false"`, so the lift never animates a stepped value.
- **App shell pages** absorb it through the floating-control clearance, the floating action clearance, a work page's bottom padding and scroll padding, and the bottom bar, which sits exactly on the inset. The phone search bar and its results lift by the same value.
- **Signed-out pages**: `.auth-page`, `.download-page` and `.approval-page` share one padding rule whose bottom edge adds the inset, so a sign-in or approval form above the keyboard keeps its last row reachable.
- **Sheets** rise just enough to clear the keyboard, publishing a lift, a pad and a covered height, so an island body keeps a scrollable floor.
- No feature reads the safe-area values directly; each reads the registered safe-area and keyboard tokens.

Physical Android verification across API 24 to 36 stays an open item in [backlog.md](backlog.md).

### 2.1 Three shapes

| Family  | Token              | Value | Used by                                                    |
| ------- | ------------------ | ----- | ---------------------------------------------------------- |
| Control | `--radius-control` | 14px  | Buttons, fields, selects, calendar cells, scanner brackets |
| Surface | `--radius-surface` | 20px  | Cards, summary strips, tiles, sheet panels                 |
| Overlay | `--radius-overlay` | 28px  | Dialogs, sheet islands, the command palette                |

- Capsules are fully rounded: primary and secondary buttons, chips, the sliding switch thumb, tooltips and the sheet grabber.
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

- **Weights**: 400 body, 500 labels, active navigation and every work tab, 600 headings, summary figures and the selected chip. Nothing above 600.
- **Figures**: numeric metrics, weights, quantities, counts, dates and table columns use tabular numerals, so digits keep one column and a right-aligned total stays aligned.
- **The proportional exception**: a line that mixes a reference code with a date, such as `ORD-2` or `SY-267` inside `06-26`, keeps proportional figures, because tabular figures spread the hyphen in those codes apart. The register secondary line and the receipt details line state the exception.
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
- `ThinCreateDialog`: The name-only create popup a list offers when a master does not exist yet; it never becomes a second master form.
- `DateField`, `Calendar`: Typed dates and calendar selection share one value, with a centered month header, equal navigation controls, seven equal columns and six stable weeks.
- `MonthField`: Month entry with the same input group and popover or phone sheet, twelve months behind a year stepper, values read as `November 2026`.
- `Tooltip`: A dependency-free hint, 450ms on hover and immediate on keyboard focus, fixed against its trigger and never part of the accessible name.
- `Card`, register components: One surface with deliberate grouping; avoid a card inside a card.
- `Dialog`, `ConfirmDialog`: Named purpose, accessible dismissal, clear confirmation. The popup never scrolls, so the close circle in its corner stays in view while the body scrolls.
- `RowSheetDialog`, `RowSummaryCard`: The phone island for adding or editing repeating rows, with a pinned top bar, default focus on the title and dirty-draft protection.
- `SheetTopBar`: Phone top bar: circular back or close at the start, one-line title, circular tick at the end, and the drag band that dismisses the island.
- `LoadingButton`, `Skeleton`, toast: Pending state stays in place; feedback is brief and readable.
- `LoadErrorNotice`: The one error notice a panel shows when its read fails, with a single **Try again** that spins in place so a retry never moves it.
- `PageHeader`, `PageLayout`, `WorkPage`: Title, optional context and one main action; token-based content width; one task heading, aligned sections and one action at the end.

**Elevation.** Resting fields, selects and outline buttons are flat on a hairline border with no shadow, and secondary buttons are flat on the muted fill. Shadows mark filled, raised and floating layers only.

- `--shadow-primary`: filled primary buttons.
- `--shadow-control`: filled destructive buttons, raised switch and slider thumbs, active work tabs, the add control, and the solid fallback for frosted chrome.
- `--shadow-surface`: cards, summary strips, board cards and the WhatsApp canvas frame.
- `--shadow-popover`: menus, selects and popovers that lost their glass.
- `--shadow-glass` and `--shadow-glass-popover`: frosted navigation circles, the scrolled title pill, the search and scan pills, the appearance sample, frosted menus and the active toast card.
- `--shadow-float`, `--shadow-drag` and `--shadow-drawer`: the calculator panel at rest, a tab under the finger, a dragged card and the sliding phone page edge.

**Focus.** The ring color is the skin's own, 2px wide at a 3px offset, and 2.5px at Maximum contrast. A field pulls its outline inside the border so the edge never doubles. A focused control always paints the whole ring, and any scroll fade or clipping container stands down for it.

**Fields.** A required field carries a quiet asterisk after its label, drawn in CSS with empty alternative text so it never joins the accessible name, while the control keeps its required state. Optional fields are never marked optional. Example placeholders start with `e.g.` so they never read as filled values, and a picker placeholder names the choice, as in **Choose sender**. An optional picker whose clear label names a real default, such as **Undyed / Raw**, shows that label in the normal text color, while a genuine prompt keeps the muted placeholder color. A derived value such as a calculated net weight carries a read-only flag and takes the borderless muted look. An invalid submission focuses the first visible invalid control after its inline error renders.

#### Record detail actions

- A record detail page leads with one summary card whose head pairs the lead figure with the single next-step action as a labelled primary button.
- The lead is one figure: the loud value, its quieter unit and any secondary count. The status badge follows the figure, never the actions, where it would read as one more action.
- A missing fact reads in muted ink instead of full foreground, so an empty value is visibly empty.
- Secondary non-destructive actions sit behind a circular more menu named for the record, and each item carries the same icon its register action uses. On a phone the menu and the primary button move to the pinned bottom bar.
- A destructive action sits alone at the end of the page behind a hairline, with a transparent fill that hovers to the soft destructive tone, so it never reads as a dark block or wraps beside history.

#### Circular buttons

Four families, all from [icon-button.tsx](src/main/ui/components/icon-button.tsx) or `Button` with a circle shape. A screen never restyles a family with its own CSS.

- **Page**: outline on the card with a hairline input edge and no shadow, one control tall with a 24px back chevron, for page back buttons, torch, more and the text-size stepper.
- **Overlay**: soft secondary fill with no edge and no shadow, one small control tall with a 22px back chevron, for back and close on sheets, dialogs and windows.
- **Floating header**: the frosted navigation surface with its hairline and glass rim, one control tall, for the phone navigation toggle, back, calculator, search circle and drawer close.
- **Quiet**: no fill until hover, either step, for the sidebar toggle, calendar arrows, search clear, toast dismiss and inline remove.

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

Status inks are deepened so each reads on its own soft fill: destructive, success, warning, info and update. Each soft fill mixes 8 to 9 percent of its ink into the card in light mode and 14 to 15 percent in dark mode, so a badge reads as tinted rather than as a pale smudge, and a soft badge keeps a 28 percent hairline of its own ink.

Three setting groups and one switch drive contrast, all owned by [globals.css](src/main/ui/globals.css) and previewed live in Appearance:

- **App contrast**: standard, high (deeper canvas, stronger secondary and muted text, full-strength dividers, stronger status edges, resting outlines on) and maximum (card and popover aligned, strongest status edges, the focus ring set to the foreground ink and a 2.5px outline).
- **Border contrast**: subtle, standard, strong and bold, which also thickens the border to 1.5px. An explicit choice overrides the app-contrast edge lift.
- **Contrast color**: default, neutral, theme, blue, green, amber and rose. It tints the border and input inks and sets the focus ring.
- **Solid surfaces**: turns off translucent glass and backdrop blur across bars, menus, popovers and overlays, switching overlays to the solid scrim. It locks on whenever app contrast is high or maximum.

OS preferences win last. `prefers-contrast: more` keeps a foreground edge floor across all five skins in both modes and skips the animated mode switch. Reduced transparency and reduced motion each drop the glass and the travel they own. Forced colors repaints every surface, divider, badge, board drop cue and focus outline with system colors.

Saved keys, shared by [appearance.ts](src/main/ui/lib/appearance.ts), with a default removing its key rather than storing it: `kataria-theme` for the mode, `kataria-skin.v1`, `kataria-text-size.v1`, `kataria-contrast.v1`, `kataria-border-contrast.v1`, `kataria-contrast-color.v1` and `kataria-solid-surfaces.v1`. Changes apply at once and sync across tabs, and blocked storage still works for the current window.

[theme-init.js](public/theme-init.js) applies the saved mode and skin before the first paint, so no window paints a pale flash before its own palette, and [use-theme.ts](src/main/ui/hooks/use-theme.ts) then updates the browser theme color and reports the resolved background and card to the platform.

Android paints the stored skin before the WebView mounts. [LaunchAppearance.kt](../android/android/app/src/main/kotlin/com/katariasyntex/bizapp/LaunchAppearance.kt) keeps the last resolved background and lightness pair in a private preference file, and [MainActivity.kt](../android/android/app/src/main/kotlin/com/katariasyntex/bizapp/MainActivity.kt) applies it before the window is created, so the window, the decor and the WebView all start on the saved canvas and the bar icons match its lightness. The bundled launch color is the first-run fallback.

### 3.2 Focus, keyboard and motion

#### Motion contract

Four curves, one job each, and every duration is a token so no screen invents its own timing.

| Token             | Value                               | Job                                                                |
| ----------------- | ----------------------------------- | ------------------------------------------------------------------ |
| `--ease-feedback` | `cubic-bezier(0.16, 1, 0.3, 1)`     | Presses, hovers and small reveals that must feel immediate         |
| `--ease-surface`  | `cubic-bezier(0.32, 0.72, 0, 1)`    | Sheets, the drawer, the sidebar track, page pushes and morphs      |
| `--ease-exit`     | `cubic-bezier(0.32, 0, 0.67, 0)`    | Anything leaving, so a closing layer accelerates away              |
| `--ease-spring`   | `cubic-bezier(0.34, 1.22, 0.64, 1)` | Sliding indicators and small pills, one overshoot that still lands |

| Duration          | Value          | Used by                                              |
| ----------------- | -------------- | ---------------------------------------------------- |
| Fast              | 100ms          | Color and press feedback                             |
| Morph exit        | 120ms          | Every closing overlay, menu and popover              |
| Tab reorder       | 150ms          | A tab sliding into its new slot                      |
| Sheet exit        | 170ms          | A closing phone island and its scrim                 |
| Morph open        | 180ms          | Every opening overlay, morph and glyph swap          |
| Theme             | 200ms          | A light and dark mode switch                         |
| Navigation        | 220ms          | Sheet entry, the drawer, the sidebar track           |
| Loading, skeleton | 1000ms, 2000ms | Spinners, indeterminate progress, the skeleton sheen |

**Enter and exit are not symmetric.** Leaving is always shorter than arriving, so a closing layer never lingers. Every overlay exits in 120ms with the exit curve, and a phone island and its scrim are the one exception at 170ms, because a tall island must clear the screen before the portal unmounts. That longer exit stays local to the sheet.

- **Large sheet morphs reveal, they never resize.** Under 72px of height change an island animates its real height so the fields travel with it, and a change under 4px does not animate at all. Above 72px the box lands on its new height at once and only its top edge is revealed with a bottom-anchored clip path whose band equals the height delta and whose corners match the island's own radius.
- **Drag to dismiss belongs to the top bar.** On a phone the top bar grabs the gesture, so the body under it still scrolls, and a 32 by 4 pixel grabber at 45 percent of the muted ink marks the band. A drag past 12px commits when it passes 80px or 0.55 pixel per millisecond, and otherwise springs back on the surface curve. A mouse, a wide layout and reduced motion each refuse the gesture.
- **Anchored popups retract toward their trigger.** A closing menu, select or popover moves 4px away from its anchor side, scales to 0.96 and leaves on its anchored origin, so the exit reads as returning to the control that opened it.
- **The phone search morph is opacity and transform only.** A clip path over a backdrop-filtered pill would rasterize the blur on every frame, so the surface, pill, exit circle and results cross-fade and slide instead. Opening runs on the morph duration; closing runs at 120ms plus a 50ms settle before the overlay unmounts.
- **Phone corner circles cross-fade.** A decorative copy of the leaving glyph fades to 0.72 scale over 180ms while the arriving glyph comes in from 4px away at 0.76 scale. Reduced motion draws only the arriving glyph.
- **The scrolled title docks once.** Heading and description fade together and the title pill arrives at the same moment, so a page never shows two names for the same thing.

Reduced motion is one global rule: both press scales pin to 1, and every animation and transition is removed. Three things stay, because they carry information rather than movement: the spinner and skeleton pulse on a gentle opacity cycle, the scroll-edge fades keep tracking the scroll position, and the skeleton keeps its phase offset.

```mermaid
flowchart LR
  subgraph Enter["Arriving, 180ms on the surface curve"]
    E1["Overlay rises 8px and scales from 0.98"]
    E2["Phone island slides from one full height below"]
    E3["Large island reveals its top edge with a clip path"]
  end
  subgraph Exit["Leaving, 120ms, or 170ms for a phone island"]
    X1["Overlay scales to 0.96 and retracts 4px"]
    X2["Island returns to the place it came from"]
  end
  Enter --> Exit
```

#### Discoverable shortcuts

`Ctrl` or `Cmd` plus one key, listed in Settings on wide screens only, with a hint that `Ctrl` is `Cmd` on an Apple keyboard.

| Shortcut     | Effect                                |
| ------------ | ------------------------------------- |
| `Ctrl/Cmd K` | Search. Closes the phone drawer first |
| `Ctrl/Cmd B` | Toggle the sidebar. Wide layouts only |
| `Ctrl/Cmd ,` | Settings                              |
| `N`          | The new action of the page you are on |

Each shortcut declines while a popup, an overlay or a work page already owns the keyboard, and each declines while focus sits in an input, a textarea, a select, a combobox, a menu or a listbox. `N` additionally needs the page to have a visible new action.

#### Scroll-edge fades

A decorated scroll container fades only an edge that still has content, and never an edge another element already owns.

- The fade is 20px by default and one gutter on a register, with a 32px travel cap, and a trailing variant fades the far edge.
- A container with scrollbars reserves their thickness, so a fade never paints over its own scrollbar.
- The fade stands down on focus within the container, so a keyboard ring always paints whole.
- It stands down under forced colors, under OS high contrast and at high or maximum contrast, and one attribute removes it for a single container.
- A sheet body states its keyboard floor, so the fade never cuts into the room the keyboard needs.

### 3.3 Notifications

- **Where it starts.** The safe-area top plus the app bar height, so the stack never covers the work tab row, the native window buttons or the phone header circles.
- **Width.** A card is 384px. A docked notice grows to 480px and is exactly one dock tall, so it can sit in a toolbar row without moving it.
- **Wide centers, phone spans.** From 768 pixel up the stack centers under the tab row, because a wide dialog is centered over the workspace and owns both corners. On a phone it spans the gutter.
- **Stacked, not piled.** Extra notices fold into a deck whose cards peek 12px apart and drop their own content, so the newest notice is the only readable one.
- **Live region.** The region announces polite notices politely and a blocking notice assertively, each atomically.
- **Tone.** A card sits on the card surface with a status edge mixed from its own ink, one status glyph, a title, an optional description and at most two actions. Under forced colors it paints the system canvas with a system border.

## 4. Screen recipes

Each recipe states the shape, the measurements and the one interaction contract a screen must show. Exact classes and CSS live in the owning stylesheet named at the end of the recipe.

### Register chrome

- Totals sit in a rounded summary above the records, controls between the summary and the table or board, and every region shares the page width.
- **Wide strip**: a card strip on the surface edge, hairline-separated columns, a muted metadata label above a title-size weight 600 figure, a quieter unit and a quiet note beneath. It always reserves one note line, so every register starts its heading at the same height.
- **Phone summary** has no box and no edge: figures at body size weight 600, a quieter unit, and a sentence-case metadata label in muted ink with no text-transform, so an acronym such as PVC never reads as `pvc`.
- The phone grid is fixed two columns, one for a single metric, so a pair never flips between wrapping and fitting. Factual notes take one quiet line under the figures, and explanation-only notes are hidden.
- **Rhythm**: 12px between title, toolbar, notes and records, 16px record insets, 4px between a name and its secondary line.
- **Toolbar**: wide puts a 28rem search beside filters, sort and the list-or-board switch, and splits the search onto its own line below a 34rem container. A phone keeps search in the shell's search page and puts sort and the filter fields in one sheet.
- Filter registers read **Filter** (accessible name **Filter and sort**); sort-only registers read **Sort**. The switch is one group named **List or board**.
- **Sort labels are complete in both directions**: **Newest first** and **Oldest first**, and any other field names itself first with a colon, as in **Party: A to Z** and **Party: Z to A**, **Due date: earliest first** and **latest first**, **Net kg: high to low** and **low to high**.
- **The toolbar stays mounted and disabled** while a register loads or is empty with no criteria, so nothing shifts and nothing disappears.
- **Wide table**: one framed container on the card surface with a surface-radius edge and no shadow. The 40px header sits at weight 500 in dense size on an opaque tint, with one full-strength divider beneath.
- Rows are separated by full-width hairlines, with no stripes. Cells take 16px inline and 8px block padding, a single-line row is 48px (52px on a phone), and numeric columns are right-aligned and tabular.
- **The first column is a sticky identity column** holding the record name and its badges. Its shade strip appears once the table scrolls sideways, sized from the measured identity width, and that width is also reserved as start padding so a focused first cell never lands under the edge.
- The shade drops at High and Maximum contrast, under Solid surfaces, OS high contrast and forced colors. A register table fades only its trailing edge; a ledger with no pinned column fades both.
- **Sort state is legible**: the active header sits at weight 600 with a full-opacity chevron in the primary ink and the sort state announced, and the others reveal a faint chevron on hover and keyboard focus.
- **Actions**: wide actions are quiet labelled ghost buttons that rest muted and turn to foreground with the row. In-card shortcuts use the soft secondary style; toolbar, filter and dialog secondary buttons use the outline style.
- Actions keep one line and keep their touch target. The column is only as wide as its widest group, the heading lines up with the last button's edge, and 24px of clear space always precedes the group.
- **Phone card**: 12px padding, a semibold name with any right-aligned quantity on one baseline, a muted secondary amount beneath it, then 4px to a middle-dot meta line of date, lot, denier, challan and owner.
- Two lines are allowed by default and wrap as text grows, then 12px before the footer, or 8px when it holds actions only. Status badges sit beside the right-aligned labelled pills at 44px tall, with the small icon step and a one-line label.

[metric-strip.tsx](src/main/ui/components/metric-strip.tsx) and [screens.css](src/main/ui/styles/screens.css).

### Register loading

A skeleton stands only for a value the client cannot know yet. Everything else is its real element from the first paint, disabled only while it cannot act.

- **Waits**: register rows and cards, summary figures, count pills, release versions, device, session and permission states, QR approval claims, and a fetched record title or field value.
- **Never waits**: sidebar branding, the search launcher, navigation and footer, page headings, primary actions, tab and section chips, the register's own controls, the Settings headings, the public brand, Android permission titles, and a work page's static title.
- A mounted register keeps the real toolbar with its loading state, and only the count pill becomes a pill skeleton at the loaded height.
- The row skeleton covers wide columns, phone cards and board columns in the loaded geometry, and virtualized rows start from a fixed estimate before measurement.
- A delayed skeleton accepts a reserved floor, so a bordered card holds 14rem (12rem on a phone) through the 180ms wait instead of collapsing to a sliver that jumps.
- The boot skeleton mirrors the real chrome while auth resolves, and the shell keeps the floating action's bottom clearance, so the scroll extent never jumps when the real rows land.
- **No totals and no paging.** A zero-height anchor holds the end so a virtualized list keeps its measurement and its load trigger. There is no bottom count footer, page-size selector, page numbers, previous and next, or routine load-more button.
- The end band spans the full card width on a phone, mounts only while a batch loads or has failed, and keeps clearance for the floating action.
- On an empty register the create action stays in the page header and is never repeated in the empty state. Empty copy says what the list will hold at a 46-character measure, and **Clear all** appears once, in the empty state.
- Appending or failing a batch preserves rows, scroll anchor and keyboard focus, and a failed batch offers inline **Try again** without clearing the list or the draft.

[register-chrome.tsx](src/main/ui/components/register-chrome.tsx) and [public-skeletons.tsx](src/main/ui/components/public-skeletons.tsx).

### Board and list views

- Home provides the company-wide process board and its matching list, starting on board, and the view may live in the URL. One heading, toolbar and criteria set serve both.
- **Columns** are a faint surface at the surface radius with 8px inner padding and 8px gaps. Light mode uses a muted wash; dark mode uses a tray between canvas and card with a hairline edge, so cards sit forward.
- The header is a title and a muted count pill. A phone hides it where the selected tab already names the column, except for a **See all** link. An empty column shows one centered muted **No records here** line with no box.
- A drop cue is an outline, so a drag never shifts layout: a valid column takes a soft primary tint with a dashed outline, and the hovered one a solid 2px primary ring.
- **Cards** are compact with concentric corners, a card fill, a 1px edge and no resting shadow, and each line clamps to two.
- A card carries a one-line name with its full text in a `title`, a muted meta line, the recorded quantity at weight 600 in tabular figures, a quiet detail line, and a foot row with status chips left and actions right on its own hairline band.
- A summary line rather than a figure, such as **2 items · 150/48 · Maroon**, reads at weight 400 muted, so name, summary and meta keep three levels. A phone card lifts its name to section size.
- **Dragging** starts outside a card's controls. A mouse starts after 5px; touch needs a 300ms hold that cancels past 8px, so a swipe still scrolls.
- The lifted preview keeps the measured width, scales to 1.03 with no tilt, and carries the lifted shadow. The original stays at lower opacity with a dashed outline, and the preview paints below dialogs and notifications.
- The grip sits at the card's top right: 0.8 opacity on a fine-pointer hover, and a faint 0.38 wherever hover is unavailable, so a touch user can still find it.
- **Phone** column tabs show counts and switch one visible column through the shared scrolling chip row. **Wide** shows adjacent columns in one sideways scroller that keeps its place and fades its edges.

[register-board.css](src/main/ui/components/register-board.css).

### Home

- Uses the Board and list views recipe for the active company.
- A **Needs action** heading carries one count pill of every matching item above the toolbar, so the day's workload reads before any column does.
- Wide pairs search with the list-or-board switch; a phone keeps search in the shell's bottom circle and starts the row with the switch.
- A search that matches nothing replaces the board with the shared no-match state, so Home never shows an empty grid beside a second message saying the same thing.
- A role covering none of the four sources reads one quiet empty state naming them, with no search box above it. A load failure arrives as one error notice with one **Try again**.
- Phone cards follow the register card hierarchy, and a summary line such as an order's targets reads as the card's second level so the name stays the only full-strength line.
- The summary strip is captioned **Raw material receipts**, because its figures cover receipts only, and the primary action reuses the receipt form's **New receipt** wording.
- Never sum quantities across different stages. Each record states its location, progress and pending reason, and a worker card names the worker.

### Orders and order form

- Uses the shared register controls, summary strip, filters and list-or-board switch with **New order** as the primary action.
- The party name is the title, and the order number plus dates (**No due date** when unset) form the secondary line with the derived status beside it, on wide rows, phone cards and board cards alike.
- The items read in one line: the item count when there is more than one, then the first line's denier, color and targets. A wide row reads it in full foreground with yarn ownership quiet beneath; a phone places it under the identity in dense muted ink.
- The Status column holds the badges alone so each pill stays centered, and one owner sets the tones: open, in progress at warning, completed at success, cancelled at the quiet secondary tone. An overdue order adds one destructive **Overdue** badge.
- Open and in-progress orders use **Change status**, a compact centered dialog wide and a floating island on a phone. Completed and cancelled orders show **Reopen** when permitted.
- **The summary strip gives Cancelled its own tile.** Open, In progress, Completed and Cancelled each hold a figure, so the four add up to the record count and the cancelled count is never folded into a note.
- **Create and edit** use a dedicated work page: a three-column header (order date, party, due or delivery date, stacking on a phone), then the lines starting with one ready line. Lines are inline cards wide and row cards with the row sheet on a phone.
- **Delivery location** sits directly under the header whenever the party has saved locations. Order type, the party reference or PO, and notes sit after the lines in one collapsed row that opens itself when anything inside holds a value or an error.
- A target reads **about 100 kg**, the same wording the register uses.
- **Detail** is a dedicated page whose heading carries the party name with the order number beneath. Its summary card is labelled **Order target** and leads with that figure, and the status badge follows the figure. Notes and the status reason sit in a full-width block below the fact grid.
- It follows the record detail actions: the next order-level step is the single primary button, **More order actions** holds the rest with **Change history**, and **Delete order** sits alone at the end.
- Repeated items use plain batch cards with the shared fact grid: three columns wide, two for a record holding exactly two or four facts, two below a 36rem form body and two on a phone.
- A deleted or missing order opens a not-found state that offers the way back, never a retry.

### Raw material and receipt form

- The header keeps **New receipt** as the primary action, with **Stock by quality** and, for managers, **Opening stock** in **More raw material actions**.
- Filters are removable wrapping chips with **Clear all** below the toolbar, opening anchored wide and in a floating island on a phone, and a nested choice returns to its control. Search and totals cover all matching records.
- **Wide columns**: supplier and challan, lot and denier, owner, date, receipt net weight with the current available stock beneath (the net-weight sort uses the receipt measurement), and actions.
- Below a 62rem table container the owner moves beneath the supplier so the lot counts keep their room, and the two cells swap in the same range, so the owner never shows twice.
- The page caps content at 1120px. With the sidebar open a 1280px window leaves about 60rem of table, about 1313px is the first that reaches 62rem, and the page reaches its cap at about 1440px.
- The receipt name is the sole link into the record, with its accessible action name; there is no separate edit button.
- **Receipt detail** is read-first and follows the record detail actions: remaining or available kg beside the received net weight, **Send to job worker** as the single primary button while stock remains, then **Edit receipt**, **Stock** and **Change history**, with **Delete receipt** alone at the end.
- **Create and edit** group the header wide with a compact 11.5rem date column, the sender taking the remaining room and the owner closing at 13rem. Below a 36rem form body it becomes two equal columns, so the sender is never squeezed between fixed columns.
- On a new receipt and on opening stock an outline **Save & add another** sits beside the primary save: it keeps the date, sender and unit, clears the rest, collapses the disclosure and focuses the next empty field.
- **Weights** are a plain section under its heading: net larger, gross and tare on a compact row beneath, and net keeping the gross column's width on wide layouts. Bags and cones use ordinary count fields, and cones do not add weight.
- Unknown weight reads **Unknown** with no unit, a summary separates known kg from the count of unknown-weight receipts, and entered counts show as secondary text including zero.

### Receipt stock checks and corrections

- The shared three-column summary strip holds the main figures at the top of the stock page.
- The checks and correction actions sit below the figures, then the secondary balances and retained evidence.
- A secondary balance appears only when it adds a figure the summary does not already show.
- The paper balance, the last check and the difference wait until a physical check exists or the paper balance differs from **Left here**.
- Keep the compact **Stock check needed** and **Stock difference** register badges where they apply.
- Each action opens a focused work page carrying the same three figures for context and one save action.
- Stock evidence uses plain actor, date and quantity rows with old and new measurements and the reason for a correction, with automatic scroll loading.
- A stale physical check clears the old quantity and offers **Reload stock and re-enter**, and a confirmed save reloads the current stock rather than a prior balance.

### Job-work send, receive and pending stock

- The register shows **Sent**, **Received**, **Color program** and **Reconciliation** below the page heading as shared chip links, and keeps the active register's primary action in the header.
- Wide tables and phone cards keep the actual received weight, the recorded pending weight and the responsibility state distinct, and show an unknown weight as **Unknown** with no unit suffix.
- The wide send table shares its spare width between worker and challan and lot and owner instead of pinning the lot column. Phone and board cards name the lot as **Lot KS-1044** beside the challan and denier.
- **Color program entry detail** follows the record detail actions: **Record delivery** is the single primary button and opens the **New delivery** row with its first field focused, **Edit entry** and **Change history** sit behind **More entry actions**, and **Delete entry** sits alone at the end.
- Its summary leads with the pending figure, and a fact the entry never recorded (**No worker**, **No delivery party**, **No broker**) reads through the same muted wording the register card uses.
- **Edit entry** opens a form-width page pre-filled with **Save changes**. A save opened before a newer change shows **This entry changed elsewhere. Reload it before saving again.** with **Reload entry**, and an unconfirmed save keeps its values locked with **Check save status** and **Retry save**.
- **Send work page**: the available stock hint sits next to yarn source, and gross weight with the live net summary sit in the **Weight sent** section as plain weights on the page background, whose head row also holds the section's one unit switch.
- The summary reads a muted dash for **Net sent** until a gross weight is typed, never a zero. Packaging tare, cone counts and planned colors take separate disclosure rows, with a review step before issuing.
- **Receive work page** edits the first physical portion inline on both layouts, with a weights heading above its net weight, the same heading and rhythm as the receipt form.
- The original send slot reads one quiet **Pick a worker first to match a send** line until a worker is chosen. Choosing one with a single open send pre-selects it, and choosing a send fills empty or inherited denier, lot and a single planned color without overwriting a typed value.
- A portion keeps three optional rows: gross and tare, yarn details, and more sends and recovery. A small **This arrival** heading separates the portion from the arrival's own extra-portions and challan and notes rows, and each row opens itself when it holds a value or an error.
- A new arrival offers **Save & add another**, which keeps the date and worker, clears the rest, collapses the disclosures and focuses the first net weight. A normal save returns to the received register with a toast carrying a **View** action.
- **Send detail** leads with **Pending at worker** while the send is open, with weight sent and received net side by side, then the send's own sections before the worker-wide **Quality balance** ledger.
- Print renders a plain A5 document independent of the screen skin, with no app chrome, carrying a QR code of the challan's one active link.
- **Copy link**, **Print challan** and **Share on WhatsApp** sit together and wrap as a group. **Turn off link** waits alone on a hairline-separated row at the bottom of the challan card, with one quiet line saying it stops the printed code and the shared link.
- **Reconciliation**: the month field reads **November 2026** and opens a twelve-month grid behind a year stepper, with outline previous and next month circles beside it. A worker list of up to four entries shows quick-pick chips only; a longer list pairs the picker with up to four chips and a muted **+N more in the picker** note.
- One six-tile two-row summary leads with **Closing**, then the quality balance, the worker comparison, the settlements and **Sent and returned** with its all, sent-to-worker and returned-by-worker filters.
- Switching month or worker dims the figures under `aria-busy` over the fast duration, instantly under reduced motion.
- A dash appears only for a worker figure that was never entered, a recorded zero shows as 0, and the bold total row closes with one rule on top.

### Calculator

- One instrument, two hosts. The shared surface draws the expression, result, utility strip, keypad and history card.
- **Full page** on every phone width in every shell and on Android at every width. **Floating panel** on wide web and wide Electron only. Keys, wording and behavior never differ; only sizing does.
- The instrument sits straight on the canvas or panel body with no card, border or rule around the display. The expression takes one fixed 1.4em line, right aligned, scrolling its own start so it always ends on the operator that produced the result.
- The result is the loudest type on the instrument: heading font, weight 500, tabular figures, one line, right aligned, sized by its own glyph widths between one metadata step and a cap of `min(4rem, calc(var(--text-page) * 2.2))` on the page or `clamp(1.875rem, 9cqb, 2.75rem)` on the panel. A long figure shrinks instead of pushing the keys down, and an error replaces it in the destructive ink.
- One row one compact control tall under the result holds **Copy**, which takes the primary ink with a tick and **Copied** until the next key and states its failure plainly, and **History**, which appears once an entry exists with a muted count pill.
- The preview reads `= 1,25,000` in muted tabular section size while an operator waits, and keeps reading the total after percent turns the operand: `200 + 18%` leaves `36` on the display with `= 236` beneath it.
- The keypad is one four-column, five-row grid of full capsules, never squares, each key one row tall and a little wider than it is high, on the display's own edges.
- Four borderless tonal tiers carry four jobs: digits on the elevated card with its control shadow, utilities on the recessed muted fill, operators tinted from the skin's own primary, and **Equals** as the one solid primary key. Every key flashes in its own pressed tone and carries a transparent border that becomes the border ink at high contrast.
- On the page a tape of the last finished lines sits above the display while it has any; history instead covers the keypad and closes with **Back to keypad**. From a 680 pixel page container up, the toggle and the tape step aside for a permanent history column.
- The panel keeps the tape band at two rows, or one inside a panel shorter than 560px of its own block size, and never gives that height back, so finishing a sum never resizes the panel under the pointer.
- **The page** owns the screen edge to edge inside the shell column. The shell keeps the menu circle top-left and pins the frosted **Calculator** title pill on the header's centre line, and the top-right glyph turns from the calculator mark to a close mark with the same directional cross-morph the menu and back circles use.
- The panel is a fixed layer at the bottom right inside the safe area, on the overlay radius with the float shadow over the frosted popover surface, and its header is the drag handle.
- The page sizes its keys with `clamp(52px, 8dvh, 72px)` and trims height, never a target, on a short screen, while the panel uses `clamp(38px, 8.4cqb, 50px)` with the touch minimum as its floor on a coarse pointer.

[calculator-surface.tsx](src/main/ui/components/calculator-surface.tsx) with [calculator-page.tsx](src/main/ui/components/calculator-page.tsx) and [calculator-panel.tsx](src/main/ui/components/calculator-panel.tsx).

### Weight scan

- Every scale weight uses `WeightInput`. The visible label names only the measurement (net, gross, tare), and the unit shows inside the field on both layouts.
- Scan hides when the field is read-only or no camera exists, its accessible description is the field name, and `Alt+S` opens it in any weight field.
- A form taking several weights puts one unit switch (accessible name **Weight unit**) at the top of that section instead of one per row, and every weight input under it reads and writes in that unit.
- Switching converts text already typed so the value keeps its magnitude, while calculated nets and the totals bar stay in kilograms. The choice is remembered per company and per form, and saved entries keep storing kilograms.
- **Wide** is one input group with the value, the unit when the label lacks it, then a small icon-only ghost scan button named **Scan from scale**, at least the touch minimum wide while camera detection settles.
- **Phone** keeps only the value and unit. Inside a floating island sheet one labelled **Scan weight** button docks in the strip along the card's bottom edge, so it never floats outside the card, and it targets the most recently focused weight field.
- While the keyboard covers the card's lower edge the button translates upward inside the card by the covered height, clamped below the top bar, and tapping it keeps focus and the keyboard on the field. On a viewport 640px tall or less the sheet itself scrolls and the strip stays pinned.
- On a full page the floating pill stays 12px above the keyboard or the page's bottom bar, on the frosted navigation surface, falling back to a solid card under Solid surfaces, high contrast, reduced transparency, forced colors and unsupported browsers.
- **Phone** uses the full-viewport scanner with a frosted header, the title **Scan weight**, the field name, the camera stage and an opaque footer. **Wide** uses a centered 560px dialog with a 300px stage.
- The guide is a wide, short box for a scale display, at most 320px at a 3 to 1 ratio with the control radius and the shared corner marks, over a feedback capsule reading **Fit the scale display in the box**, **Hold steady while the weight settles** or **Weight locked**.
- Torch sits at the stage's top right. Because the stage is always dark it uses a light edge, a solid primary fill when on and a light focus ring with a dark halo in every skin and mode.
- The footer shows the reading in page-size heading type with tabular numerals and a quieter unit. Below it come a soft warning reason when the value will not fit, then the actions: one outline **Type instead** while live, and a filled **Use 18.400 kg** with an outline **Scan again** once locked.

[weight-input.tsx](src/main/ui/components/weight-input.tsx) and [camera-scanner.css](src/main/ui/styles/camera-scanner.css).

### Recycle bin

- Same search, filter, sort, automatic loading and dialog language as raw material.
- Every row keeps its **Restore** action from the shared definition.
- The phone facts line leads with the deletion time (**Deleted yesterday**) so the two-line clamp never cuts it, then the record type, the company and the description. Wide deletion and restore-until dates read in full foreground.
- Wide columns share spare width proportionally rather than pinning the record column, and the restore-until text wraps in the card footer under enlarged text.
- One quiet note above the records explains retention once the bin holds a record; the empty bin states the 30-day rule in its empty state alone.
- A source protected by retained stock evidence reads **Retained for stock evidence** instead of an expiry date, stays out of the deadline filters, and sorts after the dated records.

### Change history

- Raw material, masters, orders, packing, challans, color program and job-work sends all use the **Change history** heading.
- Each shows a record description and the shared version cards with the author, change badges and relative time, with the exact time on hover, long press and keyboard activation.
- The newest version opens by default and older ones open on demand. A record with no saved change shows the shared empty state with one description line and no action.
- Each changed field gets one row: label, the muted struck-through old value, an arrow, and the new value, wrapping when space is tight.
- A blank value reads **Not recorded**, an unweighed weight reads **Weight unknown**, and a checkbox reads **Yes** or **No**.

### Masters

- One route with shared chip tabs: companies, parties, color book, denier and quality, and tare items. The active list lives in the URL, and the tabs wrap wide and scroll in one row on a phone.
- Standard page width and the shared toolbar, with **Filter** on the heading row of a phone and the accessible name **Filter and sort**. The list's scope line sits under its title and count, and shared lists are company-independent.
- A record with no facts shows a stand-in sentence (**Company details not filled in**) in the muted italic note style, on the wide details cell and the phone card alike, so a sentence never reads as recorded data.
- One **Add** action per list. Add and edit share one entry-form work page at form width ending in the shared pinned save bar, and a name-only create uses `ThinCreateDialog`.
- Related fields pair wide and stack on a phone, long text starts at two rows and resizes only with a pointer, and a failed save shows one error notice above the fields.
- **Roles** are one row of toggle chips with a pressed state, a check, an accent fill and a primary edge and text. A role chip is the only switch for that role's details, and custom tags live only in other tags.
- Every trailing more-details row sits in one disclosure group and opens itself when a field inside holds a value or an error. Optional selects offer **Not specified**.

### Packing, Challans and Color recipes

- Persisted workspaces at packing, challans and color recipes sharing one layout sheet. Business rules, numbering, stock effects and permissions live in spec.md.
- **Rows lead with the action that matters**: challans rows lead with **Print** and **Print 3 copies**, and packing rows lead with **Stickers** when the entry has a packed box. A phone card names print and keeps the rest under more.
- The challans header pairs **More challan actions** with **New challan**, holding series settings when saving is allowed and the sales report once a challan is saved.
- **Printed documents** (challan, carton stickers, sales report) follow one print identity and never read app tokens or the screen theme: system text on canvas with a light color scheme, millimetre and point sizes, Arial with a Georgia masthead.
- They use black rules and bold weight instead of fills, because the desktop print window prints no backgrounds, so the challan's column head prints as bold text over a heavy rule. Challan copies are 105 by 148 mm with a dashed cut line; stickers are 96 by 88.5 mm in a 2 by 3 grid.
- A record's name opens a read-first compact detail page following the record detail actions, leading with total net and its box or row count, then one plain card per box or item. Print and change history sit behind more, and deletion is the only trailing action.
- Editing a deleted entry opens the shared not-found state, which says deleted entries stay in the recycle bin for 30 days and offers the way back rather than a retry.
- Each form shows a live totals bar once a row holds a value, as one compact value-first line on a phone rather than a grid of zero cells, stating a below-zero net in words.
- **Packing** groups date, source, optional customer, lot, shade, denier, active tube and box tare above the rows, and remembers the last tube and box tare per company.
- Lot, shade and denier sit in one summary row from the start: **Fills from stock source** before a source is picked, and it opens itself when a value is empty, changed or invalid.
- Box cards carry no box number, because numbers are assigned on save. The boxes head holds the one unit switch, and a new box starts on the previous box's cones. **Add & next** commits the box and leaves the island open on an empty one.
- **Save & print stickers** sits beside **Save packing**, shown once a non-reject box holds a weight. It saves, closes the form and opens the sticker dialog, so a popup always appears and stickers never print on their own.
- **Challans** put date, type and party in the shared three-column header, and the type's description names the next number, such as **Next: DC1-1 · FY 2026-27**, instead of a read-only field.
- Delivery location sits above the items, with a collapsed transport and references row after it. An item reads its box number, lot, denier and colour from its stock source, and those rows appear only once a source is picked.
- **Pick packed boxes** sits beside add item while unused boxes remain, opening one checklist of a checkbox, the box number and one muted line of lot, denier, cones, gross weight and shade. The action counts its ticks and appends one whole-box row per tick.
- **Save & print** sits beside **Save challan**, and the saved notice carries print and copy link once the server returns the record id.
- **Color recipes** lists saved shades with direct buttons per recipe, and the search placeholder reads **Search shades**. A dark shade carries one **Dark** badge on the quiet info pair, and a shade with no recipe reads **No recipe yet**.
- The recipe form groups quality and shade first, then bath settings (time in minutes, temperature in degrees, liquor ratio, bath pH, two up on a phone), then dyes and chemicals with one shared unit switch and three-decimal percent doses.

[draft-forms.css](src/main/ui/styles/draft-forms.css) and [screens.css](src/main/ui/styles/screens.css).

### PVC tubes

- A persisted supplier consumable ledger, kept outside yarn stock weights.
- The summary totals inward, outward after the loss allowance and balance, and the balance note names the opening weight (**Includes 120 kg opening**) whenever a year starts on stock already held.
- Search and sort use the shared toolbar, with a virtualized wide table and phone cards. Units appear in the weight and balance headers, balance cells are emphasized, and a muted **Not counted** stands in for a missing count.
- The inline add and correct form uses the weight input and the shared unsaved-changes guard, and because it ends the page its actions close it from a static bar rather than a pinned one.

### Devices and approval

- QR and typed-code approval share one outcome, one inline checking line, and the same pending and error states. QR quiet zones stay opaque and high-contrast in every skin.
- **Signed-in sessions** are a plain list on the shared colors and dividers with matching loading rows: no search, filters, sort or paging, current session first.
- Wide uses three columns (device, last active, actions) with a separate labelled destructive **Revoke** on non-current rows. A phone shows one tappable row whose name, platform and last-active line share one left edge.
- The platform icon, name, **This device** badge and platform label form one identity button that opens the device popup, with no separate details button and no inline diagnostics.
- The popup is a responsive dialog capped at 480px, with a 48px platform tile in its header and a body listing the last active time with a tabular exact stamp and the device's own user agent. Its footer puts destructive revoke before an outline **Done**.
- Revoking opens a stacked confirmation under a shared busy guard. Closing restores focus to the device's row or the section heading, and a hidden work tab never takes focus.
- **Device approval** opens with **Scan QR code** and **Enter login code** in a content-sized dialog wide and a morphing floating sheet with method, code, review and success steps on a phone.
- Full codes accept paste, uppercase and group into fours, and a scanned request shows the claimed device and account before asking for the last four characters.
- The **QR scanner** is a full-viewport view with a fixed header and a live stage. Four equal corner marks outline a centered square capped by the 288px frame token, with a 64px feedback band reserved beneath. Only the outside dims, and only the inside decodes.
- The bracket is 4px thick, 36px long, rounded at 14px, over the scanner scrim: an own tone at 64 percent black in both modes, deepening to 78 percent at High and Maximum contrast, so the white brackets keep at least 6.7:1 against it.

### Settings

- **Wide** is a floating window at most 960px wide and 720px tall with at least 24px of viewport clearance, on the overlay radius over a quiet scrim, with the shared circular close.
- Its rail is the main sidebar seen inside Settings, so it uses the sidebar's own row tokens, and selection is kept on hover and press so every skin shows it.
- Web and desktop keep appearance, updates and security. A shell exposing device permissions adds permissions between updates and security. Settings defaults to appearance and preserves the workspace behind it.
- **Phone** is a full-screen page whose index is one grouped card holding only the sections, at the surface radius with hairline row dividers and inset focus rings.
- Every section has one heading, a back-to-settings action and the shared scrolled title, and rows are content-height with a leading icon, the current value and a chevron aligned to the first text line.
- A phone index row states where it stands from state already in the client, with no new request: appearance reads the skin and text size (**Tokyo · 100%**) and updates reads the installed version or **Update ready**, muted and truncating just before the chevron.
- Both layouts share the controls, the saved values and the section query. There is no search bar for these fixed sections and the section name never appears as both breadcrumb and heading.
- **Add staff** takes name and username, then mobile beside work role, then an optional email. **Work roles** take a role name, then all-work-permissions above groups named for the work they unlock.
- Every checkbox uses plain words, with a muted **N of M selected** count beside the legend, and account and security administration never appears.
- A section list keeps one pattern: a short heading and hint, an optional section action, then one rounded list surface with fine dividers. An empty list keeps the surface with one quiet line.
- On security, **Sign out** sits alone below a fine divider directly under the account row. Connected devices and the recycle bin open from the sidebar's manage group, not from Settings.

### Android permissions

- **Guided setup** is a full-height centered column capped at 480px, opened from Settings or on first run.
- Its top bar holds the page back circle and a centered segmented progress bar, whose segments shrink from 40px to 32px at 360 pixel and below, fill with the primary ink and shift to success on completion.
- Each step slides directionally on the morph duration and leads with a 64px medallion on the surface radius, whose glyph scales with the icon step capped at 32px so enlarged text never crowds it.
- Below sit a tabular **Step N of M** eyebrow, a page-size heading focused on each step change, a summary, and a neutral status badge reading **Not allowed yet**, **Allowed**, **Blocked in Android settings** or **Not available on this device**.
- Actions stack full width, primary first, inside a sticky frosted bottom bar on a phone, falling back to an opaque canvas without blur. Wide layouts center content-sized actions with the primary last.
- A failed check shows the error notice with **Try again** plus a ghost continue, so setup never blocks work. The final summary reads **You're all set** or **Setup complete**.
- **Settings permissions** uses the section list pattern, with an outline **Guided setup** action and rows pairing a 40px concentric icon tile with the title, a live status badge, a summary and one right-aligned action.
- The permission prompt is a responsive dialog capped at 480px: a floating island on a phone and a compact centered popup wide, with the shared system notice header and a stacked footer whose primary action sits on top.
- Its body scrolls independently and falls back to whole-sheet scrolling at a 640px height. A task fallback such as **Type instead** restores focus to its weight field after dismissal.
- Camera access shows one centered panel filling the stage until Android grants access, and a stream still blocked pairs an open-settings action with **Try camera again**.

### Sign-in and downloads

- Signed-out pages share one product identity, one appearance control and restrained panels.
- They lead with the app mark (a primary-filled rounded tile holding the building glyph) beside the business name, and the header shares the panel's 448px column.
- Each step carries one line of context under its heading. Staff read **Use the account your owner set up for you**, and owner steps say only that the owner approves a device and that setup and recovery start in the private chat.
- Staff enter one username, mobile or email field, then the owner's code on the same surface, and a rejected code stays visible for correction.
- The code request asks the owner for the 8-digit code, then states **It works once and stops working after 5 minutes**. A quiet line shows the first eight characters of the request id in the code font, exactly how the owner's Settings list labels it.
- The approval panel keeps the wait visible with **Waiting for approval. Keep this page open**, and the login code reads at section size in the code font so it can be read aloud.
- An expired session shows one status notice: **Your session ended. Sign in again. Anything you had not saved was not kept.**
- **Downloads** group installer links by platform, two columns wide and one on a phone, with the detected target highlighted and details wrapping as text grows.
- Only published builds are listed, so a platform with no installer is left out. When release information cannot load, one honest notice with **Check again** replaces the cards and never reseeds a second skeleton grid.
- A signed-in unknown route is a centered compact empty state with **Page not found** and **Go home**.
- A page crash uses the same stage with **This page could not open**, one sentence saying saved records are safe, **Try again** and a **Go home** link. This is the one empty state allowed two actions.

### WhatsApp tab

- Desktop rules live in spec.md. WhatsApp opens inside one dedicated work tab in the main Electron window, and the existing strip handles switching, closing and reordering, with no second window.
- **The tab mark is WhatsApp's own current logo**, at the icon step in the same box as other tab icons, keeping its own colors in both modes and never tinted primary when the tab is active.
- **Share on WhatsApp** is an outline loading button beside **Print challan**, wrapping below when tight and hidden on web, Android and any window below 768 pixel. One loading notification is updated in place for pending, success and failure.
- **The in-tab toolbar** is one fixed three-column row on the page canvas with no separate bar fill, exactly as tall as the greater of the docked-notice height, the control height and the touch minimum.
- The account pill is a full-radius card button with a hairline edge, the control shadow and at most 320px. Its status dot shows the active account's state in color and in shape, and the tooltip and accessible name carry it too.
- **The waiting-challan chip** centers the middle column only when files wait on another account, as an accent capsule with a file icon, a count and the account label, holding a concentric switch button.
- **The canvas frame** is a card-colored frame at the surface radius with a hairline edge and the surface shadow. Its size follows only the window, the sidebar and the tab layout, so a notice or menu never resizes or moves WhatsApp.
- **Docked notifications** replace the corner stack while the tab is on screen: the region sits in the toolbar row, right-aligned against reload, at most 480px wide.
- One notice shows at a time at the fixed dock height, with every line cut to one and its full text in the tooltip and the screen-reader announcement. Older notices fold behind the newest, peeking 4px per layer, and only the newest counts down.
- **The attach card** is a card surface inside a transparent view up to 384px wide, sitting 4px from the canvas right edge and 84px above its bottom, which leaves 96px of clearance above WhatsApp's composer while every pixel outside the view stays clickable.
- **Keyboard and motion**: a bidirectional F6 and shift-F6 loop connects the selected tab, the toolbar, WhatsApp, the attach card and the docked notifications.
- Escape in the toolbar or the attach card returns focus to WhatsApp, and the search and settings shortcuts forward from WhatsApp to the business app, while WhatsApp keeps the sidebar shortcut for bold text.

## 5. Review checks

Read this list against the change and report each answer.

- **Bar**: every measure in Section 1 holds for the changed screen, and anything new reuses the surrounding tokens, shapes and families.
- **Widths**: phone at 320, 360 and 767 pixel, the 768 boundary, an intermediate wide width and the widest page, each with a long company name and a safe-area inset.
- **Presentations**: the same page keeps its drafts, its scroll position and its open calculator when the window crosses 768 pixel.
- **Skins**: all five in light and dark, a live System switch, a saved appearance after reload, and High, Maximum and each border contrast step on the changed surface.
- **States**: populated, empty, loading, error, disabled, focused, hovered, selected, dragging and pressed.
- **Text fit**: labels, units, suffixes and action labels inside their bounds at 100 percent and at 150 percent, then recheck a dropdown selection and reopening and the phone-to-wide transition.
- **Shapes**: circular controls equal in both dimensions, with shared radii and accurate concentric insets, no pinched or flared corner, and no off-centre glyph.
- **Scroll fades**: a fade appears only on an edge with content, only where nothing else owns the edge, never over a scrollbar, and it stands down for keyboard focus inside.
- **Keyboard**: walk navigation, company switching, search, validation, dialogs, sheets and settings with the keyboard alone, then repeat with a pointer.
- **Parity**: the same behavior and data on web, Electron and Android, with a device check reported separately.
- **Gates**: run the checks that [AGENTS.md](../../AGENTS.md) Section 2.4 requires and report what actually ran.

## 6. Automated contract checks

These suites encode the rules above, so a design change keeps them green.

- **Tokens, type and motion**: `typography.contract.test.ts`, `skeleton-styles.contract.test.ts`, `sheet-motion.contract.test.ts` and `sheet-motion-markers.contract.test.ts` guard the type ladder, the tabular and proportional figures, the icon steps, the skeleton geometry and every curve and duration.
- **Color**: `contrast-settings.spec.ts`, `theme-mode-motion.spec.ts` and `colour-program.spec.ts` guard the contrast steps, the mode switch and every skin in both modes, and `color-motion-consistency.spec.ts` rejects a hardcoded color outside the token layer.
- **Overlays and structure**: `overlays.spec.ts`, `action-sheet-motion.spec.ts`, `sheet-morph.spec.ts`, `sheet-breakpoint-motion.spec.ts`, `scroll-edge-fade.spec.ts`, `popup-edge-fade.spec.ts`, `page-heading.spec.ts` and `discard-guard.spec.ts` guard the layering, the sheet travel, the morph threshold, the 768 boundary, the fade edges, the scrolled title dock and unsaved-changes protection.
- **Loading**: `no-flicker.spec.ts`, `loading-consistency.spec.ts` and `cold-boot.spec.ts` guard the first paint, the skeleton parity and the Android launch skin.
- **Screens**: `registers.spec.ts`, `orders.spec.ts`, `raw-stock.spec.ts`, `job-work.spec.ts`, `masters.spec.ts`, `pvc-tubes.spec.ts` and `history-comparison.spec.ts` guard the register chrome, the sort labels and sticky columns, the summary strips, the board behavior and the version cards.
- **Navigation, controls and reach**: `work-tabs.spec.ts`, `navigation.spec.ts`, `search.spec.ts`, `button-families.spec.ts`, `controls.spec.ts`, `primary-action.spec.ts`, `calculator.spec.ts`, `list-add-row-forced-colors.spec.ts`, `android-permissions.spec.ts`, `toasts.spec.ts`, `weight-scan.spec.ts` and `text-size.spec.ts` guard the tab geometry, the drawer, the shortcuts, the control families, the one primary action, the calculator, forced-colors coverage, the permission steps, the notification stack, the scan flows and the text-size ladder.

A new shared visual rule needs a token and a contract test first.
