**design.md - apps/web design system (single source of truth)**

**Scope**

- One brand, two surfaces: a light, airy showcase site and a navy print identity
- Every page must look like the same product built by one hand, and the same blue family that goes on the visiting card
- Add a missing value to this document within its ladders, then add the shared token; no approval needed
- Applies to `apps/web` and the separate planned public status surface in Section 8; `apps/app` keeps its own identity
- Tokens live in `src/app/globals.css`; code never hardcodes what a token already provides
- Brand blues are owner-locked (navy + royal + sky + ice)
- Where files live: `APP.md` Section 3
- Startup, scope and decision authority: `../../AGENTS.md` Sections 0 and 4.1
- Choose and build within these rules; never create comparison work without an owner request

**1. Principles**

- Use one clear primary action and a readable content hierarchy per section.
- Shared controls keep the same shape, size, spacing and behavior across pages.
- **Two surfaces, one family.** Light bands (canvas, canvas-deep) and dark bands (navy) alternate with intent; both use the same blue ramp. White is reserved for cards and controls. The page itself is always blue: the site never sits on white.
- **Atmosphere, not flatness.** Light bands carry a brand-blue aurora wash (`ks-aurora-light`), a fine blueprint grid (`ks-grid-blue`, radially masked), and a fiber-grain overlay (`ks-noise`); navy bands and panels carry `ks-aurora-dark` + grain. All static — no looping backgrounds.
- Hierarchy uses weight, size and semantic ink; no text gradients except the footer ghost wordmark fade.
- **Print-twin.** The brand must survive CMYK: navy carries ink-heavy surfaces, sky is the single spot accent. What prints is what ships.
- **Respectful.** Reduced motion, high contrast, 44px touch targets — always on, never opt-in.

**2. Foundations**

**2.1 Brand color (owner-locked)**

- `--navy` `#0A2540` — C85 M42 Y0 K75 — ink on light; dark surfaces (bands, panels, footer, card front)
- `--royal` `#1E3A8A` — C78 M58 Y0 K46 — primary action on light (buttons, links, kickers); duotone art field
- `--sky` `#7DD3FC` — C50 M16 Y0 K1 — accent on dark (numbers, tags, buttons on navy)
- `--ice` `#B8D8F5` — C25 M12 Y0 K4 — accent surface (chips, tags, card back)
- `--cornflower` `#93C5FD` — C42 M22 Y0 K1 — links/secondary accent on dark
- Ramp (gradients, tints, charts) — one family, use in order, never interpolate outside it: `#0A2540 → #1E3A8A → #3C5DA7 → #5980C4 → #76A2E0 → #93C5FD`

**Neutrals (blue-tinted, never warm)**

- `--paper` `#FFFFFF` — cards, panels, controls (never the page bg)
- `--canvas` `#E6F0FB` — page background — every page, always
- `--canvas-deep` `#D4E7F7` — recessed light band background
- `--ink-soft` `#46586E` — body copy on light
- `--line` `rgb(10 37 64 / 0.12)` — hairline borders on light
- `--line-dark` `rgb(125 211 252 / 0.15)` — hairline borders on navy
- `--ice-soft` `rgb(184 216 245 / 0.72)` — body copy on navy

**Rules**

- Semantic tokens only in components; never raw hex outside `globals.css`
- Atmosphere utilities are named with the `ks-` prefix (`ks-aurora-light`, `ks-aurora-dark`, `ks-grid-blue`, `ks-noise`) — never a `bg-` name, so `tailwind-merge` cannot mistake them for background-color classes and drop `bg-navy` from the same className
- On light: headings navy, body ink-soft, actions royal, kicker royal
- On navy: headings white, body ice-soft, actions sky (navy text), links cornflower, kickers/numbers sky
- Sky on light is decoration only (chips, highlights) — never text on white
- Status/semantic colors (error etc.) stay separate from brand blues

**2.2 Spacing grid - 4px base**

- Inline gaps: icon/text 8px; grouped text actions 12px
- Card padding: compact 20px; standard 24px
- Card grid gap: 24px
- Section padding-y: 56px below 768px; 84px from 768px
- Page gutter: 16px below 640px; 24px from 640px; 32px from 1024px
- Content max width: 1180px

**2.3 Radius ladder**

- 8px — shade chips, small chips, code blocks
- 11px — buttons, inputs
- 16px — cards, panels
- 18px — feature panels
- 24px — hero panels, stat tiles, CTA tiles (`rounded-hero`)
- pill — tags/eyebrow badges, nav links, search field
- A control's radius never depends on its page

**2.4 Control heights**

- Nav bar: 64px
- Buttons/inputs: 44px desktop, 48px primary CTA
- Touch targets: min 44×44px
- Small nav button: 36px visual height, at least 44px hit area

**2.5 Type (self-hosted, zero CDN)**

- Display: Space Grotesk Variable — headings, wordmark, ghost wordmark
- Body: Inter Variable — everything else
- Mono: IBM Plex Mono — shade codes, labels, fine print and data
- Display (hero): clamp(44→68px) · Grotesk 700 · −0.03em · 1.01
- Page head: clamp(36→52px) · Grotesk 700 · −0.02em · 1.04
- Section head: clamp(30→42px) · Grotesk 700 · −0.02em · 1.06
- Card title: 17px standard, 24px feature · Grotesk/Inter 700 · −0.01em · 1.3
- Body: fluid from 15px to 17px · Inter 400 · −0.011em · 1.6
- Eyebrow/kicker: 11px uppercase · Inter 700 · +0.07em · 1
- Data/mono: 12px metadata, 13px data · Plex Mono 400/500 · 0 · 1.5
- Hierarchy is weight + size + color; display heads use `text-balance`, ledes use `text-pretty`; no italic display, no text-transform on body copy

**2.6 Shadows, materials & header**

- `--shadow-xs` — `0 1px 2px` @ 6% — inputs, resting chips
- `--shadow-card` — `0 1px 2px` + `0 10px 28px −8px` — resting cards
- `--shadow-float` — `0 2px 6px` + `0 28px 56px −16px` @ 22% — hero panel, stat/CTA tiles, hover
- `--shadow-button` — `0 8px 20px −8px` royal @ 55% — primary / on-dark buttons

**Materials**

- Cards rest on a hairline (`--line`) with `card-sheen` — a 1px sky catch-light along the top edge so white surfaces pick up the ambient light; interactive cards lift −4px + `shadow-float` over 300ms
- Sticky header: canvas at 50% opacity at rest, 85% when scrolled; one blur pass, no saturation filter
- Header and fixed modal backdrop may blur; scrolling content and panels stay solid
- Scrolled header adds the hairline and `shadow-xs`
- Floating panels (shade-card miniature, stat tile, CTA tile) are `rounded-hero` with `shadow-float`; navy ones add `ks-aurora-dark`, a sky hairline across the top edge, and grain
- Forms: focus = royal border + `0 0 0 3px rgb(30 58 138 / 0.12)` ring

**2.7 Wound-yarn swatch texture (product content only)**

- Shade texture: `src/components/shade/woven.ts` and `YarnSwatch.tsx` reproduce edge-to-edge wound yarn.
- Product swatches use yarn texture rather than flat color boxes.

- Strands: each row is a cylinder lit from above — highlight crown, body, press-shadow where the next strand squeezes against it
- Overlays: fine ply-twist hairlines (96deg), a long-period luminance drift so rows never repeat machine-perfectly, and a shared SVG feTurbulence grain blended `overlay` for fiber fuzz
- Melange: multi-color yarns cycle their palette one strand per row (1, 2, 3, … N, 1, …) — matching the wrapped thread on the physical card
- Wrap: rounded corners + inset shadows (top catch of light, side and bottom press-shadow) make the band read as raised yarn on a card
- `rowHeight` scales with swatch size (6px hero chips → 13px detail)
- Texture is for product shade content ONLY — brand blues (navy/royal/sky/ice) never get yarn texture; codes print beneath the swatch in Plex Mono, like the printed card

**2.8 Product art - duotone (art-duotone / art-duotone-img)**

- Product photography is unified into the blue family: the art container is royal (`art-duotone`) and the photo is grayscale, slightly brightened, and `mix-blend-mode: multiply` (`art-duotone-img`)
- White product-shot backgrounds therefore read as royal fields, and every card and product page carries the same editorial treatment
- Hover on card art: `scale(1.04)` over 500ms; art never gets text overlays

**2.9 Buttons**

- primary: royal fill, white text, `shadow-button` — one per section on light
- on-dark: sky fill, navy text, sky glow shadow — one per section on navy
- ghost: 1.5px currentColor border, transparent — secondary
- link: royal (light) / cornflower (dark), 600 — inline actions
- Press: `scale(0.97)` on `:active`; radius 11px, height per Section 2.4; primary hover deepens to navy with a stronger shadow; transitions 200ms

**3. Section grammar (page anatomy)**

- Pages follow the band order below when the sections are present.

- Hero (light, home only): `ks-aurora-light` + masked grid + grain; tinted eyebrow pill, display head (navy, one royal emphasis line max), lede ink-soft, primary + ghost, mono fine-print line; solid floating panel on the right (shade-card miniature) with a small lot-note chip
- Stats tile (navy, home only): `rounded-hero` navy panel pulled up over the hero's lower edge (`-mt`), `ks-aurora-dark` + top sky hairline; 2×2 mobile / 4-across desktop mono-labeled stats; numbers sky 28px on phone, 30px on wide, Grotesk; cells lighten on hover
- Index/cards (light, canvas-deep bg allowed): kicker (hairline + royal text), section head, equal-height card grid via the shared `ProductCard` (duotone art, family chip row, spec ledger, hover lift)
- Process (navy full-bleed): kicker sky, rows lift to `white/[0.04]` on hover with numbers waking from sky/50 to sky; 3 steps max per row
- CTA tile: `CtaPanel` — `rounded-hero` navy tile on canvas with aurora, grain, top sky hairline; left or centered; sky primary + cornflower ghost
- Footer (navy): compact 4-column grid — brand + trade summary + social glyphs, contact, desk hours, page index — ice-soft text, cornflower→sky links, mono © line, gradient ghost wordmark at the very bottom; contact stays reachable from every page (business requirement)
- Interior pages open with `PageHead`: the aurora band (masked grid) carrying kicker, `h1` display, and lede; content continues in a plain `Section` below
- Rules: never two dark bands adjacent; never more than one primary button per band; product data (yarn specs, shades) comes from `src/content/*`, never hardcoded in components

**4. Motion grammar**

- Motion presets: `src/components/motion/*`; motion tokens: `globals.css`.
- Import presets and tokens; never derive per-page curves.

- Eases: `--ease-out = cubic-bezier(0.22,1,0.36,1)`, `--ease-spring = cubic-bezier(0.34,1.45,0.5,1)` for small arrow/checkbox kicks, and the cinematic pair `--ease-cinema` (600ms spring curve, sampled `linear()`) + `--dur-cinema` for morphs and scroll entrances
- Enter = fade + 14px rise on `--ease-cinema` at `--dur-cinema`; siblings stagger 60–80ms, max 5
- Scroll reveals fire once when content enters view; content stays visible without JavaScript
- Load-in: above-the-fold hero content enters once on page load with the same fade + rise (`ks-enter`, 760ms); siblings stagger 50–70ms; pure CSS, runs before hydration, collapses under reduced motion
- Animate transform, translate, opacity, and shadow only; never animate `filter` (e.g. blur crossfades) — it repaints per frame
- Hover language: cards −4px lift + `shadow-float` (300ms); art `scale(1.04)` (500ms); arrows translate 0.5–4px; nav links get a soft pill (`bg-navy/[0.04–0.07]`); active nav link is a royal-tinted pill
- No parallax, no looping backgrounds, no hover scale >1.04, no spinners — skeletons for async content
- `prefers-reduced-motion`: everything collapses to opacity ≤200ms

**4.1 Scrolling rules**

- Scrolling is native; no JavaScript scroll animator.
- CSS `scroll-behavior: smooth` covers anchor jumps and becomes instant under reduced motion.

- Never mount a library that drives scroll per rAF frame (Lenis-style smooth scroll): it moves the page through fractional pixel offsets, which resamples text and images at subpixel positions every frame and reads as glitch/tearing on dpr-1 displays
- Blur placement follows Section 2.6; never add a filter to scrolling content
- Verify scroll performance in the browser; do not claim a frame budget without measurement
- Never gate scrolling content with unverified `content-visibility` size estimates

**4.2 Morph - pill ⇄ card**

- A disclosure morphs the same surface between its row and expanded card.
- Use the shared curve rather than a close-then-open swap.

- FAQ accordion (`ui/accordion.tsx`): a closed item is a quiet row; open, it lifts into a card (radius chip→card, line border, white fill, shadow-xs); surface, height keyframes and the rotating plus all ride `--ease-cinema` at `--dur-cinema`
- Filterable grids (product index, shade explorer) glide via `src/lib/use-flip.ts` — survivors translate from their current slot, entering items fade+rise 14px; no exit ghosts; transform/opacity only; no-JS and reduced motion never animate
- Modal (mobile nav) slides and fades on the same curve
- Small feedback (form success/error, hovers, arrows) keeps `--ease-out` — not everything is cinematic, only size and presence changes

**5. Accessibility floor (non-negotiable)**

- 44×44px touch targets; visible focus ring (2px royal on light, 2px sky on dark, 2px offset)
- Verify contrast: at least 4.5:1 body and 3:1 large text; sky is never body text on light
- Labels on every input; `aria-invalid` + inline error text; semantic heading order per band

**6. Print (visiting card + shade card)**

- Card front: navy field, white name, sky role line + sky logo dot; navy = C85 M42 Y0 K75, sky = C50 M16 Y0 K1 (one solid + one spot)
- Card back: ice field, navy mono text; ice = C25 M12 Y0 K4
- Hex values define the screen palette; validate CMYK with a physical proof before a print run
- The online shade card shows real dyed shades from `packages/shared/src/shades.ts`; brand blues are chrome, never substituted for product shades

**7. Agent checklist (before any UI change ships)**

- [ ] Colors are tokens from Section 2.1 — no raw hex in components.
- [ ] Band order and anatomy match Section 3; one primary action per band.
- [ ] Radii/heights/spacing match Sections 2.2–2.4 — no new magic numbers.
- [ ] Type roles match Section 2.5; Grotesk only for headings, Plex Mono only for data.
- [ ] Motion per Section 4, reduced-motion honored, no spinners.
- [ ] Keep atmosphere names under `ks-*`, outside the `bg-*` color class group.
- [ ] 44px targets + focus rings + contrast verified at mobile width.
- [ ] Would it print on the card without breaking Section 6? If not, rethink.
- [ ] Primary action, heading order, spacing and control geometry match these rules.
- [ ] Verify 360x800, 390x844, 768x1024, 1440x900 and 1920x1080; no horizontal overflow.
- [ ] Phone uses one column; wide uses readable grids; forms retain labels and numeric keyboards.
- [ ] Navigation and inquiry actions work by keyboard and touch; hover is never the only path.

**8. Public status page**

- Behavior, public access and monitored services: [business spec](../app/spec.md) Section 7. The approved implementation lives in `../status`; deployment and provider verification remain pending.
- Use Kataria Syntex branding and the existing brand/type tokens. The owner supplied Claude Status and Better Stack screenshots as layout references: choose the quiet grouped service panels from Better Stack with the clear service labels and 90-day bars shown in both examples. These are visual references, not selected providers or integrations.
- Show a compact brand header, overall operational/degraded/down/unknown summary, actual last-check time with timezone, service rows and sampled-uptime bars, followed by a sanitized incident timeline on the same page. Include the public website and business app; distinguish backend readiness where it differs from page reachability. Use visitor-facing service names, not repository paths.
- This is a status surface: no contact, Get in touch, subscribe, sign-in, marketing, extra navigation tabs or action buttons. The showcase site's primary-action and alternating marketing-band recipes do not apply here. Keep the page focused on branding and operational information.
- Use a quiet canvas, readable panels, light separators and semantic status colors separate from brand blues. Daily bars need readable date/status details by keyboard and touch, with text and state indicators alongside color. Keep phone and wide layouts readable without horizontal overflow.
- The 90-day bar window must show unknown/unmonitored days where observations are absent; do not seed green bars, invented incidents or a 100% claim. Display the measurement period and coverage. History retention and query/storage budgets are owned by the [backlog status plan](../app/backlog.md#security-review-approved-implementation), separately from the visual window.
