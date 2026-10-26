**apps/app - design rulebook**

**Scope**

- Owns business-app presentation, exact UI values and screen recipes.
- Business behavior and fields: `spec.md`. Implementation work: `backlog.md`.
- Read before UI edits. Add missing shared tokens before using a value in code.
- Token file: `src/main/ui/globals.css`. No per-screen geometry overrides.
- Website design is separate: `../web/design.md`.

**1. Principles**

- Design phone and wide separately; share behavior and data.
- Put the next useful action beside the information needed to choose it.
- Use short forms, defaults and remembered picks allowed by the business rules.
- Copy names actions and data. Internal screens contain no promotional copy.

**2. Foundations**

**2.0 Layouts and density**

| Role                        | Phone                      | Wide                                          | Required token                         |
| --------------------------- | -------------------------- | --------------------------------------------- | -------------------------------------- |
| Layout switch               | Width below 768px          | Width from 768px                              | `--breakpoint-md`                      |
| Navigation                  | Bottom tabs and More sheet | Icon rail through 1279px; sidebar from 1280px | `--breakpoint-xl`                      |
| Rail width                  | Not used                   | 64px                                          | `--nav-rail-w`                         |
| Sidebar width               | Not used                   | 248px                                         | `--sidebar-w`                          |
| Form/detail content maximum | Available width            | 1280px                                        | `--content-max`                        |
| Table width                 | Use list recipe            | Full available width                          | No width cap                           |
| Page gutter                 | 16px                       | 24px; 32px from 1280px                        | `--gutter`                             |
| Section gap                 | 24px                       | 32px                                          | `--space-section`                      |
| Card padding                | 16px                       | 20px                                          | `--card-pad`                           |
| Field gap                   | 16px                       | 12px                                          | `--space-field`                        |
| Data row                    | Minimum 56px               | 44px; compact 36px                            | `--row-h-data`, `--row-h-compact`      |
| Control height              | 48px                       | 36px                                          | `--control-h`                          |
| Touch target                | Minimum 44px square        | Minimum 44px square under coarse pointer      | `--touch-min`                          |
| Body text                   | 16px                       | 14px                                          | `--text-body`                          |
| Control/surface radius      | 12px                       | 8px                                           | `--radius-control`, `--radius-surface` |
| Top app bar                 | 56px plus top safe area    | 48px                                          | `--app-bar-h`                          |
| Bottom tabs                 | 64px plus bottom safe area | Not used                                      | `--tab-bar-h`                          |
| Sidebar item                | Not used                   | 36px                                          | `--nav-item-h`                         |

- Breakpoint tokens: `--breakpoint-md: 768px`, `--breakpoint-xl: 1280px`.
- A width from 640px through 767px uses the phone layout.
- Width selects presentation; shell and operating system never select layout.
- Coarse pointers retain the wide layout at wide widths, with the touch floor.
- Default tokens hold wide values; a phone media query supplies phone values.
- Wide registers cap scrolling at `--register-body-max` 65dvh to keep totals visible; phone lists use page scrolling.
- Use CSS first; different trees share one `useFormFactor()` media-query hook.
- Never fork fetching, calculations, validation, state or copy with the layout.

**2.1 Token contract**

- All geometry in Section 2.0 and the table below belongs in `globals.css`.
- Values follow the 4px spacing grid; type, strokes and safe areas are separate roles.
- Components consume role tokens; never substitute a raw utility value at a call site.

| Role                       | Phone                          | Wide        | Required token                  |
| -------------------------- | ------------------------------ | ----------- | ------------------------------- |
| Base space                 | 4px                            | 4px         | `--space-unit`                  |
| Icon/text gap              | 8px                            | 8px         | `--space-inline`                |
| Field-group gap            | 24px                           | 24px        | `--space-group`                 |
| Form grid gap              | 16px                           | 16px        | `--space-grid`                  |
| Inline control             | 44px                           | 28px        | `--control-h-sm`                |
| Main control               | Section 2.0                    | Section 2.0 | `--control-h`                   |
| Large control              | 48px                           | 40px        | `--control-h-lg`                |
| Inner radius               | 8px                            | 4px         | `--radius-inner`                |
| Floating-layer radius      | 12px                           | 8px         | `--radius-overlay`              |
| Badge/avatar radius        | 999px                          | 999px       | `--radius-full`                 |
| Option row minimum         | 48px                           | 36px        | `--row-h-menu`                  |
| Icon size                  | 20px                           | 16px        | `--icon-size`                   |
| Icon stroke                | 2px                            | 2px         | `--icon-stroke`                 |
| Side drawer                | Not used                       | 480px       | `--form-drawer-w`               |
| Confirmation maximum       | Available width inside gutters | 560px       | `--confirm-max`                 |
| Auth content maximum       | Available width inside gutters | 400px       | `--auth-max`                    |
| Bottom primary-action area | 72px plus bottom safe area     | Not used    | `--action-bar-h`                |
| Primary-action offset      | Above bottom tabs              | Not used    | `--tab-bar-h` plus bottom inset |
| Hairline                   | 1px                            | 1px         | `--border-w`                    |
| Focus ring                 | 3px                            | 3px         | `--focus-ring-w`                |
| Focus clearance            | 4px                            | 4px         | `--focus-room`                  |
| Link outline               | 2px                            | 2px         | `--focus-outline-w`             |

- Safe-area tokens: `--safe-area-inset-top`, `--safe-area-inset-right`, `--safe-area-inset-bottom`, `--safe-area-inset-left`.
- Resolve safe areas centrally from CSS environment values or the adapter's native inset values.
- Full-height layouts use `100dvh`; bars, sheets and content reserve each other's space.
- Do not double-apply the same safe-area inset to body and child bars.
- `IconButton`: phone circles at main-control size; wide squares with the control radius.
- Navigation dock: `--nav-action-size` 64px; `--nav-gap` 12px; bottom offset `--space-inline` plus safe area.
- All controls in a row share one height. No pills for ordinary buttons or inputs.
- Lucide is the UI icon set, including navigation and actions.

**2.2 Color and surfaces**

| Role        | Tokens                                                                   |
| ----------- | ------------------------------------------------------------------------ |
| Page        | `--background`, `--foreground`                                           |
| Content     | `--card`, `--card-foreground`                                            |
| Floating    | `--popover`, `--popover-foreground`, `--shadow-float`                    |
| Main action | `--primary`, `--primary-foreground`                                      |
| Supporting  | `--secondary`, `--secondary-foreground`, `--muted`, `--muted-foreground` |
| Selection   | `--accent`, `--accent-foreground`                                        |
| Status      | `--success`, `--warning`, `--destructive`                                |
| Boundaries  | `--border`, `--input`, `--ring`                                          |
| Navigation  | `--sidebar` and matching `--sidebar-*` semantic roles                    |
| Charts      | `--chart-1` through `--chart-5`                                          |
| QR          | `--qr-canvas`, `--qr-ink`                                                |
| Scrim       | `--scrim`: dark tint at 50% opacity                                      |

- Light and dark come from the same semantic tokens; never branch colors in pages.
- Text contrast is at least 4.5:1, including muted labels and disabled explanations.
- Never use hex, `rgb()`, `oklch()` or palette classes in components.
- Hover changes surface fill; focus adds the visible ring; selected adds a check or label.
- Cards, tables, headers and navigation have borders without shadows.
- Window-control tokens are the chrome exception: Section 4.1.

**2.3 Typography**

| Role                 | Phone       | Wide        | Token               |
| -------------------- | ----------- | ----------- | ------------------- |
| Small label/badge    | 12px        | 12px        | `--text-xs`         |
| Dense table metadata | Not used    | 13px        | `--text-dense`      |
| Helper/secondary     | 14px        | 12px        | `--text-meta`       |
| Body/input           | Section 2.0 | Section 2.0 | `--text-body`       |
| Section title        | 16px        | 16px        | `--text-section`    |
| Detail/drawer title  | 20px        | 20px        | `--text-title`      |
| Page title           | 24px        | 24px        | `--text-page`       |
| Body line height     | 1.5         | 1.5         | `--leading-body`    |
| Heading line height  | 1.2         | 1.2         | `--leading-heading` |

- One UI family: Inter Variable through `--font-sans`; `--font-heading` aliases it.
- Root font size stays 16px. No fluid root size.
- Phone scale: 12, 14, 16, 20, 24px. Wide scale: 12, 13, 14, 16, 20, 24px.
- At most 3 type sizes inside one card; use weight and semantic ink for hierarchy.
- Body weight 400; labels 500; headings 600. No italic body or uppercase paragraphs.
- kg, cones, box and challan numbers use tabular numerals.
- Table numbers align right; names, dates and descriptions align left.

**2.4 Shared data presentation**

- Phone and wide show the same fields, rows, sorting, copy and validation.
- Phone rows summarize; opening a record exposes every field.
- Shared formatters: `packages/shared/src/format.ts` (`fmtRelative`, `fmtDay`, `fmtKg`).
- Dates display as `DD Mon YYYY`; date-only storage uses local `YYYY-MM-DD`.
- Never convert a business date with `toISOString()`.
- Units, decimal precision and calculations: `spec.md` Part 1.
- A placeholder never replaces a label. Optional labels append `(optional)`.

**3. Components**

| Component              | Phone                                     | Wide                                        |
| ---------------------- | ----------------------------------------- | ------------------------------------------- |
| Page header            | Title and secondary actions under app bar | Title, count and one primary action         |
| Button/input           | Main control geometry                     | Main control geometry                       |
| Picker                 | Searchable bottom sheet                   | Select or searchable Combobox popup         |
| Inline master creation | Full-screen form or bottom sheet          | Form drawer                                 |
| Create/edit            | Full-screen page or bottom sheet          | Side drawer                                 |
| Confirm                | Bottom sheet                              | Centered dialog within confirmation maximum |
| Settings               | Full-screen sections and back navigation  | Page with section rail and selected pane    |
| Tooltip                | Never required to discover an action      | Rail labels and optional key hints          |
| Toast                  | Top-center, clear of app bar              | Bottom-right, clear of window controls      |

- Own components in `src/main/ui/components/ui/*`; use Tailwind and shared tokens.
- Base UI supplies focus, keyboard and overlay behavior for accessible interactive primitives.
- Toasts, calendar, OTP cells and typed style variants are app-owned code.
- Class merging uses the shared `cn` helper; no duplicate app utility package.
- No registry generator or additional animation library.
- Input labels sit above; helper/error text below; set `aria-invalid` on errors.
- Decimal weights use `inputmode="decimal"`; counts use `inputmode="numeric"`.
- Telephone uses `type="tel"`; numeric business inputs never use `type="number"`.
- Set `enterkeyhint="next"`; last field uses `done`.
- `LoadingButton`: disable while pending, set `aria-busy`, retain the label.
- A spinner exists only inside a pending button; icon buttons use the same pending rule.
- Destructive actions use the confirmation surface with an explicit action label.
- Enter submits from single-line fields; multiline Enter adds a line; Esc closes the top layer.
- Focus the first field on open; restore focus to the trigger on close.
- Totals stay in a sticky footer; scrolling content reserves footer space.
- Confirms are the only centered dialogs. No centered create/edit forms.

**3.1 Loading, empty and error**

- Loading: content-shaped skeletons with the final content's dimensions.
- Empty: one factual line and one action; avoid duplicating a header action.
- Error: one useful line through `friendlyError`; retain form input for explicit retry.
- Network blocking and failed saves: `spec.md` Section 9.
- Updates: `spec.md` Section 5.3; never add routine release notices.

**3.2 Notification toast**

- One app-owned `components/toast.tsx` store and renderer; semantic tokens in both themes.
- Dwell: success 4000ms; error 8000ms. Maximum 3 visible.
- Solid popover surface, role radius, Lucide state glyph; no colored toast panels.
- A toast action follows control tokens and has a visible focus state.
- Notices and timers clear on account-cache reset; nothing persists between sessions.

**4. Screen recipes**

- Screen behavior comes from `spec.md` Part 1; this table owns presentation only.
- Every recipe uses Section 2.0 density and Section 3 components.

| Screen                 | Phone                                         | Wide                                         |
| ---------------------- | --------------------------------------------- | -------------------------------------------- |
| List/register          | Two-line rows; trailing value; pinned Add     | Full-width table; filters; sticky totals     |
| Detail/history         | Labelled sections; history page or sheet      | Bounded detail; history alongside            |
| Create/edit            | Full-screen page or bottom sheet; sticky Save | Side drawer; two-column fields               |
| Orders                 | Party/color rows; kg/due; stock-needs detail  | Order table; allocations and progress detail |
| Process kanban         | Stage tabs; move from action sheet            | Horizontal columns; drag and keyboard move   |
| Raw material           | Short totals form; scan; numeric keys         | Register and entry drawer; totals only       |
| Send/receive/dye       | Batch rows; receive-in-full action            | Register; allocation drawer; visible totals  |
| Final coning/rejects   | Batch summary; count; reject reason sheet     | Batch table; count/reject drawer             |
| Packing                | Primary design; big numeric fields; box rows  | Keyboard grid; running totals; box numbers   |
| Challan builder        | View and share; all fields readable           | Primary design; boxes, totals, print/share   |
| Reports                | Purposeful summary cards; filters; export     | Full-width table; filters; totals; export    |
| Settings               | Section list and full-screen pane             | Page with section rail and content pane      |
| Parties                | Searchable rows; locations in detail          | Table; identity/location drawer              |
| Colors/recipes         | Search; sample; recipe detail sections        | List/table; versioned recipe detail          |
| Companies/quality/tare | Short list; form page or sheet                | Compact table and edit drawer                |
| Monthly stock check    | Lot rows; match or numeric correction         | Expected/actual table; reason drawer         |
| Recycle bin            | Deleted rows; restore confirmation sheet      | Deleted/expiry table; restore confirm        |
| Connected devices      | Device rows; revoke confirmation sheet        | Device table; revoke confirm                 |
| Sign-in/QR approval    | OTP entry; camera/code approval               | OTP form and QR pairing panel                |
| Home                   | Existing information and useful navigation    | Existing information and useful navigation   |
| Downloads              | Platform sections; full-width row action      | Same section order; compact row actions      |

- Packer sees only packing; its fields retain the phone main control size.
- Phone report cards carry a named measure and an action or drill-down purpose.
- Screen-content decisions stay in `backlog.md`; never invent dashboard metrics.
- Downloads are external entry, not an internal hero-screen precedent.

**4.1 Wide shell and Electron chrome**

- Sidebar navigation; icon rail labels are available on focus as well as hover.
- Ctrl/Cmd+K opens the command palette and searches available routes.
- Tables have sticky headers; row actions appear on hover and keyboard focus.
- Every row action is also reachable through an explicit menu.
- Tab order follows visual order; Enter and Esc follow Section 3.
- Electron drag regions stay clear of buttons, links, inputs and menus.
- Chrome capabilities reach the UI through the platform adapter.
- Windows/Linux caption slots: `--wc-btn-w` 46px fine pointer, 48px coarse; height 32px.
- Chrome ink/states: `--wc-icon`, `--wc-hover`, `--wc-active`, `--wc-close-hover`, `--wc-close-active`.
- Content reserves `--wc-w`; macOS native traffic lights reserve `--tl-inset`.
- Web has zero chrome reserve. Overlays never cover window controls.
- Layer order: header 30, nav 40, overlays 50, window controls 60.

**4.2 Phone shell**

- Solid floating tab capsule: Home, Raw material and Devices.
- A separate circular More button opens the remaining routes and account actions.
- At most 5 primary destinations; all additional destinations stay in More.
- Selected tabs use a solid neutral fill; no glass, blur or translucent dock.
- Keep the primary action pinned above tabs in the thumb zone.
- Sticky totals clear the dock; the primary action clears totals and reserves scrolling room.
- Forms can hide tabs while editing; their sticky action footer uses the bottom inset once.
- Lists use the register recipe; never horizontal desktop-table scrolling.
- No hover-only controls, tooltips, right-click requirements or gesture-only actions.
- Kanban moves use an action sheet; never cross-column drag on phone.
- Sheets fit `100dvh`, include safe areas, trap focus and close with an explicit control.
- A focused field scrolls clear of keyboard and sticky bars.

**5. Motion**

- Motion handles the sign-in form transition; ordinary feedback uses CSS.
- Presets: `src/main/ui/lib/motion.ts`; CSS easing: `globals.css`.
- Import presets; never derive per-screen springs or timing.
- Lists and route changes render directly; do not animate every row.

| Motion            | Exact value                 | Preset/token                               |
| ----------------- | --------------------------- | ------------------------------------------ |
| Ordinary feedback | 200ms                       | `EASE_OUT`                                 |
| Spring entry      | 380ms, bounce 0             | `MORPH`, `--duration-morph-open`           |
| Spring exit       | 300ms                       | `MORPH_EXIT`, `--duration-morph-exit`      |
| Sheet entry/exit  | 380ms / 280ms               | `--ease-drawer`                            |
| Drawer entry/exit | 280ms / 280ms               | `--ease-drawer`                            |
| Theme change      | Immediate                   | Shared theme store; no full-screen capture |
| Reduced motion    | Opacity only, at most 200ms | `prefers-reduced-motion`                   |

- Entries and exits follow the same path in reverse; motion is interruptible.
- QR scanning loads its decoder on demand; camera performance limits: `spec.md` Section 10.
- Animate transform and opacity; disclosures use the shared CSS `MorphPanel` grammar.
- Never animate top, left or margins. No parallax or looping decoration.
- Press feedback changes fill and position, never scale.
- Reduced transparency uses solid layers. No blur on business content.

**6. Accessibility**

- Label every input; icons without text need an accessible action name.
- Visible focus follows Section 2.1; scrolling/clipping ancestors reserve ring clearance.
- Use `ring-room` or `ring-clip` where an ancestor can clip focus.
- Apply the touch floor under coarse pointer at every viewport width.
- Status and errors have text; color alone never carries meaning.
- Respect reduced motion, reduced transparency and high contrast.
- Keyboard users can navigate, choose, save, cancel and move kanban cards.

**7. Banned**

- Gradient surfaces, blur/glass on content, emoji icons or mixed icon sets.
- Nested cards, or stat-card grids without a decision or drill-down behind them.
- Hero blocks and centered illustrations on internal screens.
- `rounded-2xl` everywhere, oversized padding or page-specific primitive shapes.
- Desktop tables shrunk onto phone or phone lists stretched across a monitor.
- More than 3 type sizes in one card; mixed icon strokes; decorative status colors.
- Centered create/edit modals, phone side drawers, hover-only actions or page spinners.

**8. Verification**

| Viewport  | Layout checked                              |
| --------- | ------------------------------------------- |
| 360x800   | Small phone, keyboard-safe actions          |
| 390x844   | Phone rows, tabs, forms and sheets          |
| 768x1024  | Wide boundary, rail and two-column forms    |
| 1440x900  | Sidebar, full-width tables and drawer       |
| 1920x1080 | Content caps, table density and empty space |

- Check every listed viewport in light and dark.
- Compare the actual screen with its Section 4 recipe and required tokens.
- Exercise keyboard focus, hover, empty/loading/error states and reduced motion.
- Record only viewports actually run; device checks remain owner-verified pending.
- Code gates and review options: `../../AGENTS.md` Section 2.4.
