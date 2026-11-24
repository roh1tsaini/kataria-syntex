# Public website reference (`apps/web`)

## Scope

- Owns public pages, buyer inquiry flow, static images/fonts and SEO.
- Design values and status-page presentation: [design.md](design.md).
- Monitored status contract: [spec.md](../app/spec.md) Section 7 (implemented in [apps/status](../status); deployment pending).
- Deployment and D1 setup: [DEPLOY.md](../../DEPLOY.md). Agent rules and commands: [AGENTS.md](../../AGENTS.md). Workspace map: [README.md](../../README.md).
- Open website decisions and rollout items: [backlog.md](../app/backlog.md).

## 1. Product

- Public B2B showcase for Kataria Syntex, a yarn dealer and sourcing partner in Surat.
- Buyers submit yarn requirements; the team quotes directly. No cart, checkout, payment or public pricing.
- Brand palette and print rules: [design.md](design.md) Sections 2.1 and 6.

## 2. Stack

- Independent Cloudflare Worker and D1 database, separate from the internal business app.
- **Framework and styling:** Next.js 16 App Router, React 19, Tailwind v4 and self-hosted fonts.
- **Build:** Next.js static export (`next build` with `output: "export"` in [next.config.ts](next.config.ts)), exporting 12 public pages plus `/404` (13 static HTML routes) into `out/`, then [scripts/normalize-export-segments.ts](scripts/normalize-export-segments.ts) moves the router prefetch payloads into the flat file names a Windows build writes as directories (a no-op on Linux). Root `turbo.json` build outputs include `out/**`.
- **Runtime:** Cloudflare Workers static assets from `out/`; [src/worker.ts](src/worker.ts) handles `/api/inquiry` and `/api/health/ready` (returning 404 for unknown `/api/*`) before asset routing (`run_worker_first`). `/api/*` only runs under the Worker (`bun run preview` via `bunx wrangler dev`), not `next dev`.
- **Tests and types:** `bun run test` runs `bun test src scripts` (script tests in `scripts/` require a completed `out/` build). `typecheck` generates Workers runtime types (`--include-env=false`) without reading local env files; binding contracts live in `src/worker.ts` and `src/server/*`.
- **Data and content:** D1 `ks-web-db` (`inquiries` table); static content in `src/content/*` and `packages/shared`.

## 3. Source map

| Path                                       | Owns                                                                                                                                                                                                                                                             |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/app/layout.tsx`                       | Root metadata, viewport, `data-brand` attribute and skip link                                                                                                                                                                                                    |
| `src/app/globals.css`, `src/app/brand.css` | Semantic design tokens, `@font-face` rules and switchable brand presets                                                                                                                                                                                          |
| `src/app/robots.ts`, `src/app/sitemap.ts`  | Static `robots.txt` and `sitemap.xml` exports                                                                                                                                                                                                                    |
| `public/_headers`, `next.config.ts`        | Security headers, asset `Cache-Control` and static export config                                                                                                                                                                                                 |
| `src/app/icon.svg`                         | Fixed-colour SVG favicon (pending logo decision)                                                                                                                                                                                                                 |
| `src/app/not-found.tsx`                    | Not-found screen (`/404`) with snapped thread and main page links                                                                                                                                                                                                |
| `src/worker.ts`                            | Worker entry routing `/api/*` before static assets                                                                                                                                                                                                               |
| `src/server/inquiry.ts`                    | Inquiry validation, Turnstile check and bounded D1 insert                                                                                                                                                                                                        |
| `src/server/health.ts`                     | Authenticated D1 readiness probe                                                                                                                                                                                                                                 |
| `src/app/links/`                           | Standalone visiting-card swing-tag route and error boundary                                                                                                                                                                                                      |
| `src/app/(main)/`                          | Shared-header pages and route error boundary                                                                                                                                                                                                                     |
| `src/components/shell/`                    | Site header, phone menu, navigation links, cone-label footer and route-error view                                                                                                                                                                                |
| `src/components/ui/`                       | App-owned UI controls, sections, headings, filter chips and scroll reveals                                                                                                                                                                                       |
| `src/components/home/`                     | Home page sections (`home-hero.tsx`, `hank-rail.tsx`, `services.tsx`, `range-preview.tsx`, `how-it-works.tsx`, `shade-teaser.tsx`, `shade-centrepiece.tsx`, `closing-cta.tsx`)                                                                                   |
| `src/components/about/`                    | About page artwork (`year-rail.tsx` hank rail per trade year, `dye-steps.tsx` code-to-bulk dyeing stages)                                                                                                                                                        |
| `src/components/thread/`                   | Story thread (`thread-story.tsx`, `route.ts`, `tones.ts`, `thread-strand.tsx`), anchors, step beads, closing cone, static rule, 404 snap and error knot                                                                                                          |
| `src/components/products/`                 | Fibre-group catalogue helpers (`catalog.ts`), contents-style filter (`product-filter.tsx`), yarn index (`product-index.tsx`), swing-tag spec label (`yarn-label.tsx`), miniature hank strip (`hank-strip.tsx`) and responsive image loader (`product-image.tsx`) |
| `src/components/shade/`                    | Shade explorer (`shade-explorer.tsx`), interactive wall (`swatch-wall.tsx`), full-card warp (`shade-warp.tsx`), wound-yarn swatch texture (`woven.ts`, `thread.ts`, `YarnSwatch.tsx`) and screen-derived shade names (`shade-name.ts`)                           |
| `src/components/contact/`                  | Requirement-slip inquiry form (`inquiry-form.tsx`), tied shade sample (`shade-sample.tsx`) and live desk opening status (`open-status.tsx`)                                                                                                                      |
| `src/components/links/visiting-card.tsx`   | Swing-tag digital visiting card and vCard download                                                                                                                                                                                                               |
| `src/lib/`                                 | Desk opening hours, live status hook, FLIP grid motion, viewport observer and query-param state                                                                                                                                                                  |
| `src/content/`                             | Site info (`site.ts`), visible copy (`copy.ts`), active brand preset (`brand.ts`), card links (`links.ts`), image sizes (`product-images.ts`) and curated shade picks (`home-shades.ts`, `story-shades.ts`)                                                      |
| `src/app/fonts/`                           | 8 self-hosted WOFF2 font files                                                                                                                                                                                                                                   |
| `public/images/`                           | 3 full-colour yarn WebP photos plus 640px copies for cotton and dyed yarn                                                                                                                                                                                        |
| `scripts/`                                 | Exported HTML, catalog and browser tests (`static-output.test.ts`, `static-browser.test.ts`, `catalog-browser.test.ts`) and the post-build prefetch payload fix (`normalize-export-segments.ts`)                                                                 |
| `drizzle/`                                 | D1 inquiry migrations (`0001_inquiry.sql`, `0002_inquiry_admission.sql`)                                                                                                                                                                                         |
| `wrangler.jsonc`                           | Worker config and bindings                                                                                                                                                                                                                                       |

## 4. Routes

| Route               | Content                                                                                                                                       |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `/`                 | Hero with hank rail, services, yarn range, steps, interactive shade centrepiece and closing cone, joined by one scroll-drawn thread           |
| `/about`            | Year-by-year hank rail, three threaded chapters (trade, job-work dyeing stages, direct quoting), company facts and closing cone               |
| `/contact`          | Requirement-slip inquiry form (tied shade sample, Turnstile check, device draft, `?product=` and `?shade=` prefill) beside sticky desk card   |
| `/products`         | Display head with contents-style `?type=` filter, fibre-group index blocks divided by thread rules, dyed hank strip and closing CTA           |
| `/products/[slug]`  | Product sheet with photo, swing-tag spec label (`YarnLabel`), applications, dyed hank strip (for dyed yarns), other yarns and closing CTA     |
| `/shade-card`       | Dark-field shade showpiece with full-card `ShadeWarp`, sticky readout (or phone bar), search, page filters and `SwatchWall` (`?shade=` state) |
| `/links`            | Standalone swing-tag digital visiting card with live desk opening status, shade foot band and vCard download (`kataria-syntex.vcf`)           |
| `/404`              | Not-found page with site header, snapped thread (`ThreadSnap`), main page links and footer                                                    |
| `/api/inquiry`      | `POST` inquiry submission endpoint (Worker only)                                                                                              |
| `/api/health/ready` | Authenticated `GET` readiness probe running a bounded D1 read (Worker only)                                                                   |

- `/contact` and `/links` opening status starts after hydration and refreshes every 30 seconds, when the tab becomes visible and on window focus (`src/lib/use-open-status.ts`).

## 5. Inquiry flow

- [src/server/inquiry.ts](src/server/inquiry.ts) (called from [src/worker.ts](src/worker.ts) on `POST /api/inquiry`) enforces a 16 KiB body limit (5s timeout), drops honeypot submissions (`website`), validates fields with `inquirySchema`, verifies Cloudflare Turnstile (`action: "inquiry"` and matching request hostname) and performs an atomic bounded D1 insert (fewer than 5 inquiries per IP per 15 minutes).
- [src/components/contact/inquiry-form.tsx](src/components/contact/inquiry-form.tsx) shares `inquirySchema`, saves a draft on the device (`ks-inquiry-draft`), prefills from `?product=` and `?shade=`, and keeps entered values visible and retryable when a submission fails. It sends the schema's trimmed values, refuses a payload over the 16 KiB cap with an actionable message, and keeps focus in the form when the server rejects a field.
- The slip submits a `POST` and its send button stays disabled until hydration, so a field value never appears in a URL, history entry or referrer. Without JavaScript it shows the direct phone and WhatsApp options. The challenge widget turns compact below a 300 pixel slot and offers a retry when its script fails to load.
- Database and provider failures return sanitized JSON errors with `Cache-Control: no-store`.
- No email or webhook alert is configured; the team checks the `inquiries` table directly.
- Form states follow [design.md](design.md).

## 6. Images and fonts

- [next.config.ts](next.config.ts) sets `images.unoptimized: true`; pre-optimized WebP files serve directly without a paid image optimizer, and [product-image.tsx](src/components/products/product-image.tsx) renders plain `<img>` elements with `srcSet` where a 640px copy exists plus per-asset framing flags from [product-images.ts](src/content/product-images.ts).
- Static images in `public/images/`: `cotton-yarn.webp` (832x624, plus `cotton-yarn-640.webp`), `polyester-yarn.webp` (597x448, `anchorBottom: true`) and `dyed-yarn.webp` (1024x1024, plus `dyed-yarn-640.webp`, `contain: true`). The photos are cropped to show yarn only and are shared across all 6 products (per-product photography is tracked in [backlog.md](../app/backlog.md)).
- Fonts are 8 self-hosted WOFF2 files in `src/app/fonts/` declared in [brand.css](src/app/brand.css) with zero CDN requests; families and roles live in [design.md](design.md) Section 2.5.

## 7. SEO

- **Discovery policy:** Allow search engines and AI/generative-search crawlers to index public pages while keeping inquiry data, APIs and private operational surfaces protected. Crawler access does not guarantee indexing, ranking or inclusion in AI answers. Internal-app and shared-document privacy is owned by [spec.md](../app/spec.md).
- **Root and page metadata:** Base URL, per-page canonical URLs (`/`, `/about`, `/contact`, `/products`, `/shade-card`, `/links`), title template `%s | Kataria Syntex`, description, Open Graph (`website`, `en_IN`, site name, `512x512` `/icon.svg`) and Twitter `summary` card. `/404` sets `robots: { index: false }`.
- **Product metadata:** Title format `Name | Kataria Syntex`, per-product canonical URL (`/products/[slug]`), `article` Open Graph, `summary_large_image` Twitter card and `Product` JSON-LD without an offer: the site publishes inquiries and direct quotes, so it claims no price and no stock availability (inquiry-only per Section 1).
- **Sitemap and robots:** Sitemap (`src/app/sitemap.ts`) lists all 6 static pages plus all 6 product slugs (12 URLs). `robots.txt` (`src/app/robots.ts`) allows `/`, disallows `/api/` and points to `/sitemap.xml`.

## 8. Environment and bindings

- **Worker (`wrangler.jsonc`):** Name `web`, entry `src/worker.ts`, compatibility date `2026-08-30`, `nodejs_compat` enabled, observability enabled.
- **Bindings:** `ASSETS` (`out`, with `not_found_handling: "404-page"` and `run_worker_first: ["/api", "/api/*"]`), `INQUIRY_DB` (D1 `ks-web-db`). The tracked D1 ID is a placeholder; CI injects the real ID on deploy.
- **Site origin:** `NEXT_PUBLIC_SITE_URL` defaults to `https://web.katariasyntex.workers.dev` in `wrangler.jsonc` and `src/content/site.ts`. CI build precedence: `NEXT_PUBLIC_SITE_URL`, then `SITE_URL`, then the production Worker URL. This origin feeds metadata, sitemap, robots and the visiting-card Website link.
- **Secrets:** Turnstile's public site key (`NEXT_PUBLIC_TURNSTILE_SITE_KEY`) is a build-time input, supplied from repository variable `TURNSTILE_SITE_KEY` ([DEPLOY.md](../../DEPLOY.md) Website inquiry security); `TURNSTILE_SECRET_KEY` and `STATUS_PROBE_TOKEN` remain private Worker bindings. Secret-file boundaries: [AGENTS.md](../../AGENTS.md) Section 5. Rollout gaps: [backlog.md](../app/backlog.md#security-review-approved-implementation).

## 9. Deployment

Provisioning, migration order and backup commands live in [DEPLOY.md](../../DEPLOY.md).
