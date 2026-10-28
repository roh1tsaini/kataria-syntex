# App design

## 1. Shared design system

The business app uses one design system across its shared web, Electron and Android bundle. Layout follows viewport size. There is no iOS app.

The system separates geometry and behavior from color. Tokens define the scales, components implement interactions, and skins supply color. Screens compose these pieces without creating their own control styles.

| Source                                                                                                    | Owns                                                                          |
| --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| [globals.css](src/main/ui/globals.css)                                                                    | Semantic colors, geometry, density, type, focus and motion tokens             |
| [UI components](src/main/ui/components/ui) and [primitives.css](src/main/ui/components/ui/primitives.css) | Buttons, fields, pickers, calendars, menus, dialogs and their shared geometry |
| [shell.css](src/main/ui/components/shell.css)                                                             | Navigation, page headers, company/account controls and settings               |
| [screens.css](src/main/ui/styles/screens.css) and [signed-out.css](src/main/ui/styles/signed-out.css)     | Metrics, registers, receipts, devices and signed-out screens                  |
| [use-theme.ts](src/main/ui/hooks/use-theme.ts)                                                            | Named skins, color mode and persistence                                       |
| [spec.md](spec.md)                                                                                        | Business behavior and shell capabilities                                      |

Use plain English, a clear reading order and one clear primary action. Show real records and useful totals. Empty, loading and error states explain the current task. Do not add decorative charts, dummy activity or promotional copy.

## 2. Geometry and layout

### 2.0 Two presentations

The phone layout applies below **768px**. The wide layout starts at **768px**. This breakpoint is shared by CSS and `useFormFactor`; it is independent of the host shell.

| Element             | Wide                                            | Phone                                                              |
| ------------------- | ----------------------------------------------- | ------------------------------------------------------------------ |
| Navigation          | Persistent sidebar or compact rail              | Inset left drawer; no bottom navigation                            |
| Default sidebar     | Rail below 1280px; expanded at 1280px and above | Closed until opened                                                |
| Header              | Breadcrumb and company picker                   | Circular menu and search buttons around a centered company capsule |
| Main content        | Dense register tables and adjacent panels       | Single-column sections and receipt cards                           |
| Primary page action | Text and icon; a capsule can distinguish it     | Circular icon control with an accessible action name               |
| Entry form          | Right drawer                                    | Inset bottom sheet                                                 |
| Settings            | Centered window with searchable navigation rail | Full-height settings view with section/back navigation             |

The sidebar choice is remembered and overrides its default. The content scrolls inside the shell while navigation and the header remain available. Safe-area and native window-control insets keep content reachable.

Phone controls near the screen edge use capsules or circles, separated from the edge by visible space. Drawer and sheet surfaces are also inset. Wide controls use compact rounded rectangles; capsules emphasize a main action. Align related controls and content to common edges.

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
| `--radius-navigation`            | 40px                            | Phone navigation drawer                                |
| `--radius-full`                  | 9999px, clamped by the element  | Capsules and circles                                   |
| `--radius-none`                  | 0px                             | Full-viewport surfaces and joined edges                |
| `--surface-padding`              | 12px                            | Default card inset                                     |
| `--overlay-padding`              | 20px                            | Default dialog inset                                   |
| `--radius-inner`                 | 20 - 12 = 8px                   | Default card content corner                            |
| `--radius-overlay-inner`         | 28 - 20 = 8px                   | Default dialog content corner                          |

### 2.2 Density and type

| Token            | Wide                           | Phone                |
| ---------------- | ------------------------------ | -------------------- |
| `--gutter`       | 28px                           | 18px                 |
| `--control-h`    | 36px                           | 44px                 |
| `--control-h-sm` | 32px                           | 44px                 |
| `--control-h-lg` | 44px                           | 48px                 |
| `--touch-min`    | 32px; 44px for coarse pointers | 44px                 |
| `--row-h-data`   | 56px                           | 64px                 |
| `--row-h-menu`   | 36px                           | 48px                 |
| `--app-bar-h`    | 60px                           | 68px, plus safe area |
| `--text-body`    | 14px                           | 16px                 |
| `--text-page`    | 30px                           | 28px                 |

- Sidebar and rail widths: `--sidebar-w: 232px`, `--nav-rail-w: 72px`.
- Main content maximum: `--content-max: 1480px`.
- Form drawer width: `--form-drawer-w: 560px`, constrained by the viewport.
- Settings maximum: `--settings-w: 960px`, `--settings-h: 720px`, constrained by the viewport.
- Spacing uses a 4px base, with optical adjustments where the layout needs them.
- Body type is self-hosted Inter Variable. Headings use self-hosted Geist Variable.
- Weights and counts use tabular numerals; numeric columns align right. Units have lower emphasis than their values.
- Secondary labels can be smaller than the base body size. Forms retain readable phone input text and sufficient touch targets.
- Calendar day circles fit their seven-column grid. Very narrow phone widths reduce their diameter below 44px to avoid overlapping targets; other phone controls keep the shared touch size.

## 3. Components, skins and interaction

### 3.0 Shared components

Use the app-owned components in `components/ui`. Base UI supplies accessible interaction behavior; shared styles supply the app's appearance.

| Component                           | Contract                                                                                                                                |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `Button`                            | Shared size scale; `default`, `capsule` and `circle` shapes; consistent primary, outline, secondary, ghost, destructive and link styles |
| `Input`, `InputGroup`, `Field`      | Persistent labels, inline validation, clear focus and aligned prefix/suffix controls                                                    |
| `Select`, `Combobox`, `PickerField` | Search where useful; highlighted selection and keyboard support; phone option sheets                                                    |
| `DateField`, `Calendar`             | Typed entry and calendar selection share one value and validation                                                                       |
| `Card`, register components         | One surface with deliberate grouping; avoid unnecessary card-within-card wrappers                                                       |
| `Dialog`, `ConfirmDialog`           | Named purpose, accessible dismissal and clear confirmation; scrollable body with reachable actions                                      |
| `LoadingButton`, `Skeleton`, toast  | Pending state stays in place; task feedback is brief and readable                                                                       |
| `PageHeader`                        | Title, optional context and one main action; shared alignment across routes                                                             |

Use semantic color tokens, never component palette literals. Surfaces, menus, notices and toasts are opaque. There is no glass, blur, backdrop filter or translucent UI surface. Modal scrims and shadows may use opacity to separate layers. Transparent interactive backgrounds expose their opaque parent.

### 3.1 Named skins and color modes

| Skin       | Character       |
| ---------- | --------------- |
| Tokyo      | Indigo; default |
| Solar Blue | Clear blue      |
| Matcha     | Natural green   |
| Nord       | Cool slate      |
| Graphite   | Neutral gray    |

Every skin has light and dark colors. Mode is selected separately: **System**, **Light** or **Dark**. System follows the device preference live. Settings shows real radio controls and skin previews in the current mode; selected options have a border/check as well as color.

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
- Motion explains a state change: short color transitions, restrained layer entry and directional drawers/sheets. Repeated animation is reserved for active loading indicators.
- Shared open/exit timing tokens are 220/160ms; individual menus and drawer recipes use short transitions appropriate to their distance.
- `prefers-reduced-motion` removes decorative motion, transitions and animated scrolling. Higher-contrast and forced-color preferences keep controls usable.

## 4. Screen recipes

### Home

Show the active company's received weight, material-entry count and supplier count. Recent receipts lead to real records; workspace links lead to implemented pages. On phone, received weight spans the metric grid and the two counts share the next row. Company setup, loading and failure states remain actionable.

### Raw material and receipt form

The register combines a clear page action, useful totals, search, records and a record-count footer. Wide rows align dates, supplier/lot details, weights and actions. Phone receipt cards preserve the same records and actions without horizontal table scrolling. Search and totals reflect the visible records.

The shared create/edit form groups receipt details, ownership, weight and optional references. Weight gets a meaningful grouped surface with derived inner corners. Validation stays beside the relevant field. Keep save/cancel actions available outside the scrolling form body. A delete action is visually distinct and requires confirmation.

### Recycle bin and history

Show the record's identity, company and relevant timestamp. Restore is the clear action. Version history keeps chronology, change details and restore controls readable. Use the same register and dialog language as raw material.

### Devices and approval

Device rows prioritize name, platform, sign-in context and current-device status. Separate approval and revocation actions. QR and typed-code approval share the same outcome and clear pending/error states. Keep the QR quiet zone opaque and high-contrast in every skin.

### Settings

Appearance, updates and security use one settings window. Wide navigation is searchable; phone starts with section rows and a clear back action. Appearance has a mode group and named skin tiles. Update and security controls explain their current state and next action without exposing implementation details.

### Sign-in and downloads

Signed-out pages share the product identity, appearance control and restrained panel system. Wide sign-in shows identifier and QR methods side by side. Phone uses a capsule method selector and shows one method at a time. Verification and account setup preserve the same form language.

Downloads groups actual installer links by platform, identifies the detected target when available, and gives direct access to the web app. Platform cards use two columns on wide screens and one on phone. Unavailable releases show an honest unavailable state.

## 5. Review checks

- Check phone, intermediate and wide widths, including narrow phone screens, long company names and safe-area insets.
- Check each named skin in light and dark mode, plus live System changes and saved appearance on reload.
- Check equal dimensions for circular controls, shared radii and actual parent/child insets. Look for pinched corners, flared corners and off-center glyphs.
- Check populated, empty, loading, error, disabled, focused, hovered and selected states relevant to the change.
- Walk navigation, company switching, page search, form validation, dialogs and settings with keyboard and pointer.
- Keep shared behavior and data consistent across the web, Electron and Android shells. Report device-only verification separately.
- Run the checks required by [AGENTS.md](../../AGENTS.md) Section 2.4; record actual results in the task report.
