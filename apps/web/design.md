# Website design system (`apps/web`)

## Scope

- Visual identity for `apps/web` ("Thread story"): one yarn thread runs down story pages and ties sections together, with large display type, wound-yarn swatches as the primary artwork and the shade card as a centrepiece. This identity also guides the public status page (Section 8), the wordmark and visiting cards. `apps/app` keeps its own identity.
- Semantic tokens live in [globals.css](src/app/globals.css) and map to raw brand presets in [brand.css](src/app/brand.css) (selected via `ACTIVE_BRAND` in [brand.ts](src/content/brand.ts)). Components use only semantic tokens and never hardcode raw brand values.
- **Brand:** the `ink-blue` preset (Section 2.1) in Manrope, with the Open K wordmark. The preset is the one place brand colours, fonts and display tuning live.
- **Logo:** the **Kataria Syntex** wordmark set in Manrope outlines with the **Open K**, where a narrow opening separates the K's stem from its diagonals. One ink colour, legible from the `15px` header mark to a printed card and usable reversed on ink. A lone K carries the favicon. Outlines live in [wordmark.tsx](src/components/ui/wordmark.tsx), so an SVG or icon change starts there.
- **Real yarn shades:** Dyed yarn colours come from [shades.ts](../../packages/shared/src/shades.ts) (picked in [home-shades.ts](src/content/home-shades.ts) and [story-shades.ts](src/content/story-shades.ts)). They are product content, not brand chrome, and stay true across brand presets.
- File map: [APP.md](APP.md) Section 3. Startup, comparison-file and authority rules: [AGENTS.md](../../AGENTS.md) Sections 0, 2.2 and 4.1.

## 1. Principles

- Lead with yarn trading and job-work dyeing using clear reading hierarchy, large display type and one clear primary action per section.
- Let wound-yarn swatches, the continuous thread and real yarn photos carry the visual story on solid paper and dark ink surfaces.
- Use solid surfaces with crisp ink rules. No decorative aurora washes, blueprint grids, glass headers, glow shadows, gradient text or fading ghost wordmarks. Wound-yarn texture belongs only to product shade content (Section 2.7).
- Shared controls keep consistent shape, size, spacing and behaviour across pages.
- Show materials honestly; publish only verified claims and never imply unverified in-house facilities through imagery.
- The logo must work in single-colour ink, reversed white and at small sizes.
- Accessibility (Section 5) and reduced motion (Section 4) are non-negotiable.

## 2. Foundations

### 2.1 Semantic colour tokens and active preset

Components consume only semantic `@theme inline static` tokens from [globals.css](src/app/globals.css) (emitted on `:root` so plain CSS and inline SVG can read them with `var()`). Raw brand values live in `:root[data-brand="..."]` blocks in [brand.css](src/app/brand.css); only `ink-blue` ships.

| Semantic token           | Preset variable          | `ink-blue` value          | Role                                                               |
| ------------------------ | ------------------------ | ------------------------- | ------------------------------------------------------------------ |
| `--color-bg`             | `--brand-bg`             | `#f4f6fa`                 | Pale blue paper page ground and sticky header                      |
| `--color-surface`        | `--brand-surface`        | `#ffffff`                 | Cards, panels, requirement slip, swing tag, footer                 |
| `--color-surface-sunken` | `--brand-surface-sunken` | `#e6ecf7`                 | Recessed bands, slip legends, paper cone tube                      |
| `--color-ink`            | `--brand-ink`            | `#101d35`                 | Primary text, headings, heavy `2px` borders and hank rails         |
| `--color-ink-soft`       | `--brand-ink-soft`       | `#4b5a72`                 | Secondary and body copy on light surfaces                          |
| `--color-line`           | `--brand-line`           | `rgb(16 29 53 / 0.14)`    | Hairline borders and ruled lines on light surfaces                 |
| `--color-accent`         | `--brand-accent`         | `#1746d1`                 | Primary actions, links and focus rings on light surfaces           |
| `--color-accent-hover`   | `--brand-accent-hover`   | `#101d35`                 | Primary action and link hover state on light surfaces              |
| `--color-on-accent`      | `--brand-on-accent`      | `#ffffff`                 | Text and icons on `--color-accent` fills                           |
| `--color-accent-soft`    | `--brand-accent-soft`    | `#d8e5ff`                 | Soft accent surfaces (text selection highlight)                    |
| `--color-dark`           | `--brand-dark`           | `#101d35`                 | Dark ink fields (shade card, shade centrepiece, dyeing, dark CTAs) |
| `--color-on-dark`        | `--brand-on-dark`        | `#ffffff`                 | Primary text and headings on dark surfaces                         |
| `--color-on-dark-soft`   | `--brand-on-dark-soft`   | `rgb(216 229 255 / 0.78)` | Secondary copy on dark surfaces                                    |
| `--color-dark-line`      | `--brand-dark-line`      | `rgb(216 229 255 / 0.18)` | Hairline borders on dark surfaces                                  |
| `--color-dark-accent`    | `--brand-dark-accent`    | `#d8e5ff`                 | Primary action fill, links and focus rings on dark surfaces        |
| `--color-danger`         | `--brand-danger`         | `#c10328`                 | Error and closed semantic status                                   |
| `--color-success`        | `--brand-success`        | `#286e44`                 | Success and open semantic status                                   |

- On light surfaces: headings use `--color-ink`, body uses `--color-ink-soft` and primary actions use `--color-accent` with `--color-on-accent` text. Never use `--color-dark-accent` as text on light surfaces.
- On dark surfaces (`data-surface="dark"`): headings use `--color-on-dark`, secondary copy uses `--color-on-dark-soft`, primary actions use `--color-dark-accent` with `--color-dark` text, and inline links use `--color-dark-accent`.
- Status colours (`--color-danger`, `--color-success`) stay separate from brand colours.

#### Changing the brand

Raw colours, font stacks, display tuning (`--brand-display-weight`, `--brand-display-tracking`, `--brand-display-leading`), radii and `--brand-shadow-float` live in `:root[data-brand="..."]` blocks in [brand.css](src/app/brand.css). `ACTIVE_BRAND` in [brand.ts](src/content/brand.ts) applies `data-brand` on `<html>` and supplies `<meta name="theme-color">`. To switch brands, follow the four-step comment at the top of [brand.css](src/app/brand.css): add self-hosted `latin` and `latin-ext` WOFF2 font files and `@font-face` rules, define the new preset block, register its `themeColor` and set `ACTIVE_BRAND` in [brand.ts](src/content/brand.ts), then remove unused presets and font files.

### 2.2 Spacing grid and containers

Base unit: `4px`. Implemented by [container.tsx](src/components/ui/container.tsx) and [section.tsx](src/components/ui/section.tsx).

| Role                | Token / utility             | Value                                                                                  |
| ------------------- | --------------------------- | -------------------------------------------------------------------------------------- |
| Wide container      | `--container-wide`          | `1360px` (`Container wide`; used across editorial and main pages)                      |
| Standard container  | `--container-content`       | `1180px` (default `Container`; used for compact bars and heads)                        |
| Page gutter         | `px-4 sm:px-6 lg:px-8`      | `16px` below `640px`; `24px` from `640px`; `32px` from `1024px`                        |
| Phone thread lane   | `--thread-lane` / `pl-lane` | `14px` (`0.875rem`) lane offset; `40px` left padding below `1024px` when `lane` is set |
| Section rhythm `md` | `Section space="md"`        | `56px` vertical below `768px`; `84px` from `768px`                                     |
| Section rhythm `lg` | `Section space="lg"`        | `80px` below `768px`; `112px` from `768px`; `144px` from `1024px`                      |
| Inline gaps         | `gap-2` / `gap-3`           | `8px` icon and text; `12px` grouped actions                                            |

### 2.3 Radius ladder

Values come from `--brand-radius-*` in [brand.css](src/app/brand.css) and map to semantic tokens in [globals.css](src/app/globals.css).

| Radius | Token / utility    | Use                                                 |
| ------ | ------------------ | --------------------------------------------------- |
| `8px`  | `--radius-chip`    | Wound-yarn swatches, small chips, sample frames     |
| `11px` | `--radius-control` | Buttons and standard controls                       |
| `16px` | `--radius-card`    | Label cards, requirement slip, photo frames, footer |
| `18px` | `--radius-panel`   | Feature panels and the product spec swing tag       |
| Pill   | `rounded-full`     | Filter chips, status badges, search field, beads    |

### 2.4 Control heights

- Sticky header: `64px` (`--spacing-header`)
- Buttons (`Button`, `ButtonLink`): `44px` (`md`), `48px` (`lg`, primary CTA)
- Touch targets: `44x44px` minimum on every interactive control (`min-h-11` on links, filter chips, inputs and buttons)
- Button labels and navigation take the body scale (`--text-body`). There is no separate control label size, so a label always matches the copy beside it.

### 2.5 Type scale

Six self-hosted WOFF2 font files live in `src/app/fonts/` (`latin` and `latin-ext` subsets, zero CDN requests, Manrope licence beside them) and are declared with `@font-face` in [brand.css](src/app/brand.css). Display weight (`750`), tracking (`-0.035em`) and line height (`0.98`) come from the active brand preset (`--display-weight`, `--tracking-display`, `--leading-display`); sizes live in [globals.css](src/app/globals.css).

- **Display (`--font-display`):** Manrope Variable for display headings and large values.
- **Body (`--font-body`):** Manrope Variable for body copy, UI controls and short functional labels.
- **Wordmark:** Manrope outlines in [wordmark.tsx](src/components/ui/wordmark.tsx), not a font request, so the Open K stays exact.
- **Mono (`--font-mono`):** IBM Plex Mono (400 and 500) for shade codes, product and catalogue codes, years and map coordinates; never prose.

| Utility           | Size                                                            | Family and weight      | Tracking                         | Line height                      | Use                                                                                  |
| ----------------- | --------------------------------------------------------------- | ---------------------- | -------------------------------- | -------------------------------- | ------------------------------------------------------------------------------------ |
| `type-display-1`  | `clamp(3.25rem, 1.6rem + 7vw, 8rem)`                            | Display preset (`750`) | `--tracking-display`             | `--leading-display`              | Primary hero `h1` (`/`, `/about`, `/products`, `[slug]`, `/shade-card`, `/404`)      |
| `type-display-2`  | `clamp(2.375rem, 1.35rem + 4.4vw, 5.75rem)`                     | Display preset (`750`) | `--tracking-display`             | `calc(--leading-display + 0.04)` | Editorial section heads (`SectionHeading size="display"`), `/contact` and error `h1` |
| `type-display-3`  | `clamp(1.625rem, 1.15rem + 1.6vw, 2.5rem)`                      | Display preset (`750`) | `calc(--tracking-display * 0.6)` | `calc(--leading-display + 0.12)` | Section sub-heads (yarn groups, steps, slip title, index rows, 404 links)            |
| `heading-section` | `clamp(2rem, 1.45rem + 2.2vw, 3.25rem)`                         | Display preset (`750`) | `calc(--tracking-display * 0.8)` | `calc(--leading-display + 0.08)` | Default `SectionHeading`                                                             |
| `heading-card`    | `1.25rem` (`20px`)                                              | Display `700`          | `-0.015em`                       | `1.25`                           | Cards, desk panel and compact list titles                                            |
| `type-lede`       | `clamp(1.0625rem, 0.95rem + 0.5vw, 1.375rem)`                   | Body `400`             | `-0.015em`                       | `1.45`                           | Supporting sentence under a display heading                                          |
| Body (`body`)     | `--text-body` (`clamp(0.9375rem, 0.89rem + 0.22vw, 1.0625rem)`) | Body `400`             | `-0.011em`                       | `1.6`                            | Body copy, button labels and navigation (`15px` to `17px`)                           |
| `type-label`      | `0.75rem` (`12px`)                                              | Body `600`             | `0.08em`                         | `1.3`                            | Short uppercase functional field labels only                                         |

- Display headings use `text-wrap: balance`; ledes use `text-wrap: pretty`. Use `tnum` (`tabular-nums lining-nums`) for phone numbers, years, counts and hours.
- **Uppercase short-label rule:** `type-label` (`text-transform: uppercase`) is reserved for short functional field labels (footer cells, spec-tag labels, slip legends, shade readouts, desk labels). Never use uppercase transforms on body copy or add decorative marketing kickers.
- The identity uses two families: Manrope for display and body, IBM Plex Mono for codes. Retain the licences and self-host the production files.

### 2.6 Shadows, materials, header and forms

- Keep the sticky header (`bg-bg`, `border-b border-line`) and resting cards solid and flat; separate content with spacing, surface tone and `1px` `--color-line` or `2px` `--color-ink` rules.
- Reserve `--shadow-float` for floating overlays and sticky mobile bars (such as the phone shade-selection bar and mobile menu). No resting card shadows, glowing buttons or backdrop blur.
- **Forms and focus:**
  - Global `:focus-visible`: `2px solid var(--color-accent)` (`2px` offset) on light surfaces and `--color-dark-accent` on `[data-surface="dark"]`.
  - Requirement slip (`InquiryForm`): inputs sit inside ruled cells with dashed bottom write-on lines (`border-dashed border-ink/30`). Focusing any control highlights the whole cell with `bg-bg` and an inset `2px` `--color-accent` outline (`has-[:focus-visible]:outline-2 has-[:focus-visible]:-outline-offset-2 has-[:focus-visible]:outline-accent`), and turns its bottom border solid `--color-accent`. Invalid fields set `aria-invalid="true"`, turn the bottom rule solid `--color-danger`, mark the cell's left edge with an inset `4px` `--color-danger` bar, and show inline error text in `--color-danger`.
  - Shade search input (`ShadeExplorer`): pill input on the dark surface with `focus-visible:border-dark-accent` and a `3px` soft `ring-dark-accent/25` ring.

### 2.7 Wound-yarn swatch texture (product content only)

Implemented by [woven.ts](src/components/shade/woven.ts), [thread.ts](src/components/shade/thread.ts), [YarnSwatch.tsx](src/components/shade/YarnSwatch.tsx), [swatch-wall.tsx](src/components/shade/swatch-wall.tsx) and `.yarn-swatch*` in [globals.css](src/app/globals.css).

- **Strands:** Each row renders as a top-lit cylinder (highlight crown, body, press-shadow groove against the next strand) with deterministic 8-row luminance jitter.
- **Overlays:** Fine ply-twist hairlines (`171deg`), long-period luminance drift (`178deg`) and a shared CSS `feTurbulence` grain blended `overlay` for fibre fuzz, plus inset top, side and bottom shadows so swatches read as raised wound yarn.
- **Texture modes:** `.yarn-swatch-solid` for single-colour `YarnSwatch` instances; `.yarn-swatch-melange` for multi-colour yarns walking a continuous seeded thread across rows via `threadRows` (repeating vertically on tall hanks); `.yarn-swatch-tint` for dense walls and fringes where single dyes use only an inline `backgroundColor` with shared CSS cylinder shading.
- **Strand sizes (`rowHeight` / `--yarn-row-height`) by context:**
  - `4px`: `ShadeWarp` on `/shade-card` and the foot shade band on `/links`
  - `5px`: `SwatchWall` tiles (home and `/shade-card`), `DyeSteps` lab-dip swatch and single-dye `YearRail` hanks on `/about`
  - `6px`: `ShadeSample` on `/contact`, `HankStrip` on `/products` and `/products/[slug]`, phone selection bar on `/shade-card`, melange `YearRail` hanks on `/about` (and `.yarn-swatch-tint` default)
  - `7px`: `Services` lab-dip trio on `/`
  - `8px`: `ShadeCentrepiece` readout on `/`, wide `ShadeExplorer` readout hank on `/shade-card` and `DyeSteps` bulk hank on `/about`
  - `9px`: `HankRail` hero hanks on `/`
- Product shade content only; never apply yarn texture to brand chrome. Print shade codes in IBM Plex Mono.

### 2.8 Product imagery

- Keep yarn photos in their original colour; brand colour belongs around the product, never over it.
- Never place text overlays on product photos, and never present illustrative photos as colour-accurate samples or evidence of in-house facilities.
- [product-image.tsx](src/components/products/product-image.tsx) renders plain `<img>` elements with intrinsic dimensions and `srcSet` from [product-images.ts](src/content/product-images.ts) (`contain` for white-backdrop photos like `yarn-cone.webp`; `anchorBottom` where wide crops should favour the yarn).
- Pass `priority` only on the leading above-the-fold photo of a page; all other photos lazy-load. Photos sit cleanly inside `rounded-card` frames with no card-image hover zoom.

### 2.9 Buttons and links

Implemented in [button.tsx](src/components/ui/button.tsx) and [text-link.tsx](src/components/ui/text-link.tsx).

- **`primary`:** solid `--color-accent` fill, `--color-on-accent` text (one per section on light); hover shifts to `--color-accent-hover`.
- **`on-dark`:** solid `--color-dark-accent` fill, `--color-dark` text (one per section on dark); hover shifts to `--color-on-dark`.
- **`ghost`:** `1.5px` `currentColor` border, transparent fill (secondary action).
- **`TextLink`:** `--color-accent` on light, `--color-dark-accent` on dark, weight `600`, with a trailing arrow that nudges `2px` on hover.
- Press feedback: `scale(0.97)` on `:active`. Radius `--radius-control` (`11px`), heights per Section 2.4, `200ms` `--ease-out` transitions with no glow or resting shadow.

### 2.10 Thread and lanes

Implemented in `src/components/thread/*` and [globals.css](src/app/globals.css).

- **Appearance:** One SVG strand rendered by `strandLayers` ([thread-strand.tsx](src/components/thread/thread-strand.tsx)) as three offset strokes (deep `5.5px`, mid `3.4px`, light `1.3px`) with rounded caps and joins, giving a twisted-ply look without blur or glow. Colours come from luminance-sorted tones (`threadTones` in [tones.ts](src/components/thread/tones.ts)) of the three-colour space-dyed shade `102DL` (`threadShade` in [home-shades.ts](src/content/home-shades.ts)).
- **Anchors and routing:** `ThreadStory` ([thread-story.tsx](src/components/thread/thread-story.tsx)) wraps story pages (`/` and `/about`), queries every visible `[data-thread-anchor]` element (`ThreadAnchor` or `ThreadBead`) in document order, and joins them with a centripetal Catmull-Rom curve converted to cubic Bezier segments (`smoothPath` in [route.ts](src/components/thread/route.ts)) so uneven anchor distances never loop or kink. Anchors hidden with `display: none` are skipped, letting phone and wide layouts follow distinct paths. Routes rebuild on `ResizeObserver` changes and when `document.fonts.ready` resolves.
- **Lanes:** `--thread-lane` (`0.875rem`, `14px`), `lane-start` and `lane-end` place anchors near the edges of `--container-wide` (or the viewport edge on narrow screens). Story sections pass `lane` to `Container` and `Section` (`max-lg:pl-lane`) so phone copy clears the left thread lane.
- **Scroll draw, reduced motion and no-JS:** One passive scroll listener throttled to `requestAnimationFrame` updates `stroke-dashoffset` toward `80%` of viewport height (`DRAW_LINE = 0.8`), easing `12%` of the remaining distance per frame (`EASE = 0.12`) via a monotonic depth table (`buildDepthTable` and `lengthAtDepth` sampled every `6px` so rising bends never run backwards). Reaching the bottom completes the strand and sets `data-thread-done="true"`. Under `prefers-reduced-motion: reduce`, the routed strand draws complete immediately with no animation. Without JavaScript, `.ks-thread-fallback` draws a static straight strand down the `14px` phone lane (`x1="14"`).
- **Non-blocking:** `.ks-thread` and all static thread SVGs set `pointer-events: none` and `aria-hidden="true"`, so they never intercept clicks or appear to assistive tech.
- **Thread pieces:**
  - **Bead (`ThreadBead`):** Circular numbered marker (`size-8` phone, `lg:size-12` wide, `border-2 border-ink bg-bg`, `z-20`) that is itself a `data-thread-anchor`, marking ordered steps on `/` and chapters on `/about`.
  - **Cone (`YarnCone`):** Precision-wound SVG yarn cone holding the thread's final anchor at the bottom of `/` and `/about`; its body (`.ks-cone-body`) fills from `scale(1, 0.9)` to `scale(1, 1)` once `data-thread-done` becomes `true`.
  - **Rule (`ThreadRule`):** Static full-width wavy strand (`h-6`) under interior page heads (`/products`, `/products/[slug]`, `/contact`), between yarn family groups in `ProductIndex` and across `ShadeWarp`.
  - **Snap (`ThreadSnap`):** Two sagging lengths ending in frayed fibres, used on `/404`.
  - **Knot (`ThreadKnot`):** Looped tangle across the width, used on route error screens (`RouteError`).
  - **Static strand (`StrandPaths`):** Shared three-ply path helper used by `ThreadRule`, `ThreadSnap`, `ThreadKnot`, the `YarnLabel` swing-tag string, the `ShadeSample` tie, the `VisitingCard` hanging loop and the struck-out words on `/about`.

## 3. Page anatomy

- **Shell (`SiteHeader`, `SiteFooter`):** Sticky `64px` paper header (`wide` container) with the Open K wordmark (Section 2.1), desktop nav links with an animated `2px` ink underline on hover and current page, one primary inquiry button and `PhoneMenu` on mobile. Footer is a cone-end label card (`rounded-card border-2 border-ink bg-surface`) carrying the same wordmark set large, trade summary, ruled fields for trade, base, contact, desk hours, page links (including `/links`) and established year.
- **Home (`/`):** Wrapped in `ThreadStory` (`wide`, `lane`):
  1. `Hero`: Surat location and years-in-trade line, `type-display-1` heading, lede, primary and ghost CTAs, and `HankRail` (8 wound-yarn hanks hanging from an ink rail; the thread starts at `102DL`).
  2. `Services`: two staggered columns separated by the wide thread lane, pairing yarn family links with a 3-swatch dyeing lab-dip trio.
  3. `RangePreview`: alternating photo and yarn-link index rows by yarn family (DTY, Spun polyester, Jari).
  4. `HowItWorks`: three steps strung on `ThreadBead`s on `tone="surface"`, stepping down across wide screens.
  5. `ShadeTeaser` and `ShadeCentrepiece`: dark ink band pairing an interactive 78-shade `SwatchWall` with a live preview/selection readout (`YarnSwatch`, large mono code, page number) and inquiry/shade-card links.
  6. `ClosingCta`: inquiry CTA, large phone and WhatsApp links, and the closing `YarnCone`.
- **About (`/about`):** Wrapped in `ThreadStory`: hero with `YearRail` (one hank per year in trade, ending on `102DL`), three `ThreadBead` chapters (trade range, dark dyeing band with `DyeSteps` showing code, lab dip and bulk hank, and direct-quoting chapter with thread-struck-out words), an ink-ruled company facts card, and a closing CTA with `YarnCone`.
- **Yarn range (`/products`) and product sheet (`/products/[slug]`):**
  - `/products` opens with a `wide` display head and `ProductFilter` (contents-style filter table synced to `?type=`) above a `ThreadRule`, followed by `ProductIndex` yarn family blocks (DTY, Spun polyester, Jari) separated by `ThreadRule`s, a `HankStrip` shade strip under the index and a dark closing CTA.
  - `/products/[slug]` opens with a back link, reference and yarn family line, `type-display-1` title, CTAs, `ProductImage` and `ThreadRule`. Below sit `YarnLabel` (a swing-tag spec card with `border-2 border-ink`, large mono reference, ruled spec cells, punched hole and a `StrandPaths` string rising to the `ThreadRule`), the yarn family and its link into the filtered index, a dark `HankStrip` band on every yarn the shop dyes (all but jari), a six-across other-yarns grid and a closing CTA.
- **Shade card (`/shade-card`):** Full-page dark ink field (`data-surface="dark"`) with a display head, `ShadeWarp` (every shade as a vertical strand crossed by `ThreadRule`), and `ShadeExplorer`: a sticky wide `Readout` (hanging hank, mono code, facts, inquiry button), search field and dark `FilterChip` page filters, `SwatchWall` (`codes="always"`, roving tabindex with arrow/Home/End navigation) and a fixed bottom phone selection bar (`shadow-float`).
- **Contact (`/contact`):** `wide` display head with `ThreadRule`, followed by `InquiryForm` as an ink-bordered requirement slip (`rounded-card border-2 border-ink bg-surface`) with a live `ShadeSample` tied by a short `StrandPaths` string in the header, two-column ruled `Field` cells, ruled-line message textarea, Turnstile check (`compact` size when its slot is narrower than 300 pixels, with a retry when the script fails) and submit bar, beside a sticky ink-bordered desk card with `OpenStatusBadge`, direct contact links, hours and embedded map.
- **Visiting card (`/links`):** Standalone route without site header or footer. `VisitingCard` renders as a corner-cut shipping swing tag (`.ks-tag`) hung from a two-strand thread loop at the top edge, settling once on load. Stacks front over back on phones and opens side by side on wide screens, with live `OpenStatusBadge`, direct actions, desk hours, vCard download (`kataria-syntex.vcf`) and a 16-shade band along the foot.
- **Not found (`/404`) and route errors (`RouteError`):** `/404` pairs `type-display-1` with `ThreadSnap` (snapped frayed thread), home CTA and a ruled list of main pages. `RouteError` pairs `type-display-2` with `ThreadKnot` (tangled thread), retry button and home CTA.

## 4. Motion grammar

Import `Reveal` from [reveal.tsx](src/components/ui/reveal.tsx) and tokens from [globals.css](src/app/globals.css); never invent per-page curves.

- **Tokens:** `--ease-out` (`cubic-bezier(0.22, 1, 0.36, 1)`), `--ease-spring` (`cubic-bezier(0.34, 1.45, 0.5, 1)`), `--ease-cinema` (600ms sampled `linear()` spring) and `--dur-cinema` (`600ms`).
- **Hero load-in (`.ks-enter`):** Pre-hydration CSS fade + `16px` rise (`760ms` `--ease-cinema`, `60ms` stagger). The ladder lives in the stylesheet: the first element takes `.ks-enter` alone and the next three take `.ks-enter-2` (`60ms`), `.ks-enter-3` (`120ms`) and `.ks-enter-4` (`180ms`). Pages never write an inline delay.
- **Hank drop (`.ks-hang`):** Pre-hydration CSS drop from the rail (`900ms` `--ease-cinema`, `opacity: 0` and `scale: 1 0.82` from `transform-origin: 50% 0`), staggered on `HankRail` and `YearRail`.
- **Thread draw and cone fill:** Scroll-driven `stroke-dashoffset` in `ThreadStory` (Section 2.10); `.ks-cone-body` scales from `1 0.9` to `1 1` over `900ms` `--ease-cinema` when the thread reaches the cone.
- **Tag settle (`.ks-swing`):** One-time pendulum settle on `/links` (`1400ms` `--ease-out`, `2.5deg` to `-1deg` to `0deg` from `50% 0`); never loops.
- **Scroll reveals (`Reveal` / `.ks-reveal`):** Fade + `14px` rise on `--ease-cinema` / `--dur-cinema`, firing once on enter (`60` to `80ms` stagger, at most 5 siblings). Hidden state applies only under `html.js`, so content stays visible without JavaScript.
- **Swatch tile hover:** `SwatchWall` tiles scale on hover (`scale(1.08)` on the home wall, `scale(1.06)` on the shade card with `codes="always"`, `200ms` `--ease-out`). No decorative card lift, hover glow, parallax, looping backgrounds or spinners.
- **`prefers-reduced-motion`:** Collapses animations to `0.01ms`, limits transitions to `opacity`, `color`, `background-color` and `border-color` within `200ms`, disables `.ks-swing`, keeps `.ks-hang` and `.ks-cone-body` at `scale(1, 1)`, draws `ThreadStory` complete without animating and sets `scroll-behavior: auto`.

### 4.1 Scrolling rules

- Use native scrolling only (`scroll-behavior: smooth` for anchor jumps, `auto` under reduced motion).
- Never add an animation-frame smooth-scroll library (such as Lenis): fractional pixel offsets resample text and images every frame and cause tearing on `dpr-1` screens.
- Keep scrolling content free of CSS filters/blur (Section 2.6) and unverified `content-visibility` size estimates.
- Verify scroll performance in the browser; never claim a frame budget without measurement.

### 4.2 Layout and overlay motion

- **Filterable grids (`ProductIndex`, `ShadeExplorer` `SwatchWall`):** Glide via [use-flip.ts](src/lib/use-flip.ts): surviving items translate from old slots, entering items fade + rise `14px`, no exit ghosts, `transform`/`opacity` only; skipped without JavaScript or under reduced motion.
- **Mobile navigation modal:** Native `<dialog>` (`.ks-menu`) slides in from the right and fades on `--ease-cinema` / `--dur-cinema`.
- **Micro-feedback:** Form states, link underlines, hovers and arrows stay on `--ease-out`.

## 5. Accessibility floor (non-negotiable)

- `44x44px` minimum touch targets; visible focus ring (`2px` `--color-accent` on light, `2px` `--color-dark-accent` on dark, `2px` offset; inset cell outline on the requirement slip).
- Contrast at least `4.5:1` for body text and `3:1` for large text (`--color-dark-accent` is never body text on light).
- Explicit labels on every input, `aria-invalid` with inline error text, sequential semantic heading order per section, and `aria-hidden="true"` on all decorative thread and swatch artwork.
- `SwatchWall` uses `role="radiogroup"` with roving `tabIndex`, arrow-key/Home/End navigation and `aria-live="polite"` selection announcements.

## 6. Print (visiting card and shade card)

- **Visiting card:** the Open K wordmark on the front, readable contact details on the back. Dimensions, stock, final copy and print layout remain open in [backlog.md](../app/backlog.md).
- Avoid foil-dependent effects, gradient inks, decorative logo dots and tiny tracked text. Keep a one-colour version usable on plain documents and labels.
- Screen hex values are not print specs; validate CMYK on a physical proof before printing.
- The online shade card shows real dyed shades from [shades.ts](../../packages/shared/src/shades.ts); brand colours are chrome only and never replace product shades.

## 7. Review checklist (before any UI change ships)

- [ ] All brand colours use semantic tokens from Section 2.1, with no raw brand hex in components.
- [ ] Hierarchy, single primary action per section and page anatomy match Section 3.
- [ ] Spacing, containers, radii and control heights match Sections 2.2 to 2.4.
- [ ] Typography uses Section 2.5 roles with the `ink-blue` preset, and the wordmark is the Open K outline rather than typed text.
- [ ] Thread routing, lanes and static thread pieces follow Section 2.10, never block clicks and degrade cleanly under reduced motion and without JavaScript.
- [ ] Motion follows Section 4, honours `prefers-reduced-motion` and uses no spinners or loops.
- [ ] No decorative washes, grids, glass headers, glow shadows or gradient text.
- [ ] Touch targets (at least `44px`), focus rings, contrast and phone/wide layouts verified at `360x800`, `390x844`, `768x1024`, `1440x900` and `1920x1080` with zero horizontal overflow.
- [ ] Forms keep visible labels and appropriate input keyboards; navigation, shade picking and inquiry paths work by keyboard and touch without hover.
- [ ] Print-safe under Section 6.

## 8. Public status page

- Behavior, public access and monitored services are owned by [spec.md](../app/spec.md#part-2---tech). The implementation lives in [apps/status](../status); deployment and provider verification remain pending.
- Use Kataria Syntex branding and the shared brand/type tokens: quiet grouped service panels with clear visitor-facing service names (never repo paths) and 90-day uptime bars. Do not add external status SaaS providers or integrations.
- Tokens: [style.css](../status/src/style.css) repeats the `ink-blue` values from [brand.css](src/app/brand.css) and the type scale from [globals.css](src/app/globals.css) under the same names (`--font-body`, `--text-body`, `--color-bg`, `--color-surface`, `--color-ink`, `--color-ink-soft`, `--color-line`, `--color-accent`) plus the `--radius-chip`, `--radius-control` and `--radius-card` ladder, because the status app builds on its own. Manrope ships as the same two self-hosted WOFF2 subsets in `apps/status/public/fonts/`. Change both files together. The one step it adds is `--text-meta` (`0.85rem`) for legends, notes, states and the footer.
- Status colours stay separate from brand colours: `--good` and `--bad` use the brand success and danger values, `--partial` and `--unknown` are their own tones, and every bar carries a text or state cue beside its colour.
- Show a compact brand header, overall state (`operational`, `degraded`, `down` or `unknown`), actual last-check timestamp with timezone, service rows with sampled-uptime bars and a sanitized incident timeline on the same page. Cover both the public website and business app, separating backend readiness from page reachability.
- Operational status only: no contact links, Get in touch, subscribe, sign-in, marketing copy, extra nav tabs or showcase primary-action buttons.
- Use a quiet canvas, readable panels and light separators. Daily bars must expose date and status details by keyboard and touch with text/state indicators alongside colour, with no horizontal overflow on phone or wide layouts.
- Unmonitored/missing days in the 90-day window must show as unknown; never seed green bars, invent incidents or claim 100% uptime. Display the measurement period and coverage. History retention and D1 query/storage budgets are owned by [backlog.md](../app/backlog.md).
