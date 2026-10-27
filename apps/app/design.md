**apps/app - design rulebook**

**Scope**

- Owns business-app presentation, design tokens, component architecture, and screen recipes for `apps/app`.
- Design system: shadcn preset `b3XngymDbO` built on Base UI Nova (`base-nova`), `neutral` base color, `@fontsource-variable/inter` (body), `@fontsource-variable/geist` (headings), and `lucide-react` icons.
- Business behavior and fields: `spec.md`. Implementation tracking: `backlog.md`.
- Read before making UI edits. Shared theme tokens live in `src/main/ui/globals.css`; generated component spacing stays in locally owned primitives.
- Preset configuration: `components.json`. Decode with `bunx --bun shadcn preset decode b3XngymDbO`.
- Website design is separate: `../web/design.md`.

**1. Principles**

- Clean, modern, high-density Base UI Nova styling with accessible defaults.
- Responsive phone and wide screens: phone (<768px) and wide (≥768px) share data models, validation, and business logic while optimizing layout presentation.
- Standardized UI component primitives: locally owned, reusable shadcn/ui components in `src/main/ui/components/ui/` driven by `@base-ui/react` and `class-variance-authority` (`cva`).
- Functional density: no unnecessary nested cards or random decoration; actions live immediately beside the relevant data.
- Crisp accessibility: robust keyboard navigation, visible focus rings, ARIA roles/live regions, and 44px minimum touch targets under coarse pointers.

**2. Foundations**

**2.0 Layouts and density**

| Role                        | Phone (<768px)             | Wide (≥768px)                                 | Required token / class            |
| --------------------------- | -------------------------- | --------------------------------------------- | --------------------------------- |
| Layout switch               | Width below 768px          | Width from 768px                              | `--breakpoint-md` (`md:`)         |
| Navigation                  | Bottom pill and More sheet | Icon rail through 1279px; sidebar from 1280px | `--breakpoint-xl` (`xl:`)         |
| Rail width                  | Not used                   | 64px                                          | `--nav-rail-w`                    |
| Sidebar width               | Not used                   | 248px                                         | `--sidebar-w`                     |
| Form/detail content maximum | Available width            | 1280px                                        | `--content-max`                   |
| Table width                 | Stacked list recipe        | Full available width                          | No width cap                      |
| Page gutter                 | 16px                       | 24px; 32px from 1280px                        | `--gutter`                        |
| Section gap                 | 24px                       | 32px                                          | `--space-section`                 |
| Form body padding           | 16px                       | 20px                                          | `p-4 md:p-5`                      |
| Field gap                   | 16px                       | 12px                                          | `gap-4 md:gap-3`                  |
| Control height              | 32px / 44px coarse pointer | 32px (`h-8` Nova standard)                    | `h-8`, `h-7` (sm), `h-9` (lg)     |
| Touch target                | Minimum 44px square        | Minimum 44px square under coarse pointer      | `touch-44`, `--touch-min`         |
| Body text                   | 14px / 16px                | 14px                                          | `text-sm` (`--text-body`)         |
| Control radius              | 8px                        | 8px                                           | `rounded-lg` (`--radius-control`) |
| Card / Dialog radius        | 12px                       | 12px                                          | `rounded-xl` (`--radius-overlay`) |
| Inner / Item radius         | 6px                        | 6px                                           | `rounded-md` (`--radius-inner`)   |
| Top app bar                 | 56px plus top safe area    | 48px                                          | `--app-bar-h`                     |
| Bottom tabs                 | 64px plus bottom safe area | Not used                                      | `--tab-bar-h`                     |
| Sidebar item                | Not used                   | 36px                                          | `min-h-9` (`--nav-item-h`)        |

- Breakpoints: `--breakpoint-md: 768px`, `--breakpoint-xl: 1280px`.
- Layout responds to container width and media query, never platform adapter or shell host.
- Wide registers cap scrolling at `65dvh` (`--register-body-max`) to keep totals visible; phone lists use native page scrolling.
- Use CSS first; conditional tree rendering uses the shared `useFormFactor()` hook.

**2.1 Token contract**

- Color, typography, and geometry tokens belong in `src/main/ui/globals.css`.
- Radius hierarchy follows shadcn preset `b3XngymDbO`:
  - `rounded-lg` (`0.5rem` / `--radius-control`): Standard controls (buttons, inputs, select triggers, combobox, popovers).
  - `rounded-xl` (`0.75rem` / `--radius-overlay`): Cards, dialogs, action sheets, floating notifications.
  - `rounded-md` (`0.375rem` / `--radius-inner`): Menu items, select options, input add-ons, badges, item chips.
  - `rounded-full`: Avatars, count pills, icon buttons, mobile navigation pill capsule.
- Safe-area tokens: `--safe-area-inset-top`, `--safe-area-inset-right`, `--safe-area-inset-bottom`, `--safe-area-inset-left`.
- Full-height layouts use `100dvh`; bars and overlays respect safe areas without double-insetting.
- Keep the preset's Tailwind radius ladder across form factors; do not replace it with phone-specific radii.
- Preserve Nova's generated `--spacing()` expressions and small-card spacing; these are Tailwind v4 syntax.

**2.2 Color and surfaces**

- Built on the neutral palette with subtle translucency and elevated rings:
  - Surface: `bg-card text-card-foreground border border-border shadow-xs ring-1 ring-foreground/10`
  - Floating overlays: `bg-popover/70 text-popover-foreground shadow-md ring-1 ring-foreground/10 before:backdrop-blur-2xl before:backdrop-saturate-150`
  - Dialog popups: `bg-background text-foreground border border-border shadow-2xl ring-1 ring-foreground/10`
  - Primary actions: `bg-primary text-primary-foreground hover:bg-primary/90 shadow-xs`
  - Accent / Focus: `bg-accent text-accent-foreground`, focus ring `ring-2 ring-ring ring-offset-2 ring-offset-background`
  - Status: semantic tokens `--destructive`, `--warning`, `--success`, `--muted`.
- Light and dark themes are fully supported through CSS custom properties with identical semantic roles.

**2.3 Typography**

- Fonts:
  - Body / UI: `@fontsource-variable/inter` (`--font-sans`, `font-sans`)
  - Headings: `@fontsource-variable/geist` (`--font-heading`, `font-heading`)
- Scale:
  - `text-[10px]` / `text-xs`: Badges, helper text, metadata, mobile tab bar labels.
  - `text-xs` / `text-sm`: Form labels, table cells, buttons, inputs.
  - `text-sm` / `text-base`: Subtitles, card titles, section headers.
  - `text-lg` / `text-2xl`: Page headers, auth titles, dialog headers.
- Tabular numerals (`tabular-nums`) are mandatory for weights (`kg`), box numbers, lots, dates, countdown timers, and serials.

**3. Components**

- All component primitives live in `src/main/ui/components/ui/*`.
- Component utilities import `cn` through `@/ui/lib/utils`; no bare-package alias.
- `shadcn` is a build dependency for its Tailwind variants; component source remains local.

- `Button` (`button.tsx`): Built on `@base-ui/react/button` and `cva`. Variants: `default`, `outline`, `secondary`, `ghost`, `destructive`, `link`. Sizes: `default` (`h-8`), `xs` (`h-6`), `sm` (`h-7`), `lg` (`h-9`), `icon` (`size-8`), `icon-xs` (`size-6`), `icon-sm` (`size-7`), `icon-lg` (`size-9`).
- `Input` (`input.tsx`): Built on `@base-ui/react/input`. Standard `h-8 px-2.5 text-xs rounded-lg border border-input bg-transparent dark:bg-input/30`.
- `InputGroup` (`input-group.tsx`): Composite control supporting leading/trailing addons and action buttons with unified focus rings.
- `ButtonGroup` (`button-group.tsx`): Groups buttons horizontally or vertically with merged borders and outer radii.
- `Select` (`select.tsx`): Desktop popup with `bg-popover/70`, `backdrop-blur-2xl`, `shadow-md`, `ring-1 ring-foreground/10`; mobile adapts to `FieldActionSheet`.
- `Combobox` (`combobox.tsx`): Searchable dropdown pairing input field with filtered list items and action sheet support.
- `Dialog` & `AlertDialog` (`dialog.tsx`, `alert-dialog.tsx`): Accessible modals with smooth open/close transitions, header, title, description, and footer actions.
- `Card` (`card.tsx`): Standard content container with `rounded-xl`, subtle border, shadow, and ring.
- `Badge` (`badge.tsx`): Category, platform, or status tag with `cva` variants (`default`, `secondary`, `destructive`, `outline`).
- `Field` (`field.tsx`): Complete form field with label, description, and validation error messages.
- `Empty` (`empty.tsx`): Empty state placeholder with media icon, title, description, and action button.
- `ThemeSelect` (`theme-select.tsx`): System / Light / Dark selector with compact icon mode for headers and footers.
- `Toast` (`toast.tsx`): Notification toaster rendered at top-center on phone or bottom-right on wide screens.

**3.1 Loading, empty and error**

- Loading uses content-shaped skeletons with the final content's dimensions.
- Pending actions keep their label and show a spinner; block repeated submission.
- Empty states use one factual line and one action without duplicating the header action.
- Errors use `friendlyError` and retain form input for explicit retry.
- Network blocking and failed saves follow `spec.md` Section 9.
- Updates follow `spec.md` Section 5.3; never add routine release notices.

**4. Screen recipes**

- **Shell & Navigation (`app-shell.tsx`)**:
  - Wide (≥1280px): Full sidebar with brand lockup, route links, company switcher, user profile, and theme toggle.
  - Rail (768px - 1279px): Icon rail with accessible tooltips and focus states.
  - Phone (<768px): Floating capsule tab bar at bottom with Home, Raw Material, Devices, and a "More" trigger opening the action sheet.
  - Search: Quick route command dialog (`Ctrl/Cmd + K`).
- **Registers & Tables (`raw-material.tsx`, `recycle-bin.tsx`)**:
  - Wide: Full table with sticky header (`bg-muted/40`), right-aligned numeric data, row hover highlights, and sticky totals footer.
  - Phone: Stacked card rows with supplier, lot, date, and leading tile; trailing net weight and action trigger.
- **Forms & Dialogs (`raw-material-form.tsx`, `history-dialog.tsx`)**:
  - Phone form sheets use a shared `92dvh` maximum; wide forms use a full-height side drawer.
  - Scroll the form body; keep Cancel and Save inside the visible footer, including safe areas.
  - Clear headers, autofocus, keyboard-accessible date pickers and comboboxes remain shared.
- **Settings (`settings-window.tsx`)**:
  - Wide: Master-detail layout with section navigation rail (Appearance, Updates, Security) and card content pane.
  - Phone: Drill-down navigation stack with back button.
- **Auth & Onboarding (`auth.tsx`)**:
  - Multi-step flow: Identifier lookup, OTP verification, password login, and account setup. Includes QR code sign-in fallback.
- **Downloads (`download.tsx`)**:
  - Platform-detected download cards (Windows, macOS, Linux, Android) with version indicators and direct download triggers.

**5. Verification Checklist**

- Run the following viewports in both light and dark themes.

- `360x800` (Small phone): Bottom tab pill, compact form controls, action sheets.
- `390x844` (Modern phone): Stacked register rows, touch targets ≥44px.
- `768x1024` (Tablet / Narrow desktop): Navigation rail, two-column forms.
- `1440x900` (Standard desktop): Sidebar layout, wide tables, dialog overlays.
- `1920x1080` (Wide monitor): Content constraint bounds, high density, empty states.
- Check auth, navigation, registers, forms, pickers, history, settings, dialogs, and empty/error states.
- Check keyboard focus, touch targets, reduced motion, horizontal overflow, and visible footer actions.
