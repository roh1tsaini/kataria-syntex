**apps/web - product reference**

**Scope**

- Owns public pages, inquiry flow, images/fonts and SEO.
- Design: `design.md`. Operations: `../../DEPLOY.md`.
- Agent rules: `../../AGENTS.md`. Workspace map: `../../README.md`.
- Implementation gaps: `../app/backlog.md` Website implementation gaps.
- The local status workspace includes this website and its protected inquiry readiness. Contract: [business spec](../app/spec.md) Section 7; status presentation: [design.md](design.md) Section 8. Deployment and provider verification remain pending.

**1. Product**

- Public showcase for Kataria Syntex, a yarn dealer and sourcing partner in Surat.
- Buyers send requirements; the team quotes directly.
- No cart, checkout, payment or public pricing.
- Identity and print palette: `design.md` Sections 2.1 and 6.

**2. Stack**

- Separate from the internal app, with its own Worker and inquiry database.
- Framework: Next.js 16 App Router and React 19.
- Styling: Tailwind v4 and self-hosted fonts.
- Build: Vinext through Vite and `@cloudflare/vite-plugin`, exporting 13 static page routes into `dist/client`.
- Runtime: Cloudflare static assets; `src/worker.ts` handles only inquiry/readiness API routes before asset routing.
- Typecheck generates Workers runtime types without inferring secrets from local environment files; binding contracts are declared in the Worker and handlers.
- Data: D1 `ks-web-db`, one `inquiries` table.
- Content: `src/content/*` and `packages/shared`.
- Commands: `../../AGENTS.md` Section 3.

**3. Source map**

| Path                                                                    | Owns                                                             |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `src/app/layout.tsx`                                                    | Root metadata, viewport and skip link                            |
| `src/app/globals.css`                                                   | Font declarations and design tokens                              |
| `src/app/robots.ts`, `src/app/sitemap.ts`, `scripts/static-metadata.ts` | Crawl policy, route index and exported metadata/security headers |
| `src/app/not-found.tsx`                                                 | Not-found screen                                                 |
| `src/app/api/inquiry/route.ts`                                          | Inquiry validation and D1 insert                                 |
| `src/app/api/health/ready/route.ts`, `src/worker.ts`                    | Protected database readiness and production API routing          |
| `src/app/links/`                                                        | Visiting-card route, error and loading surfaces                  |
| `src/app/(main)/`                                                       | Shared-header pages and contact error/loading surfaces           |
| `src/components/home/`                                                  | Home sections                                                    |
| `src/components/shade/`                                                 | Shade explorer and yarn texture                                  |
| `src/components/products/`                                              | Product index and cards                                          |
| `src/components/contact/InquiryForm.tsx`                                | Inquiry entry                                                    |
| `src/components/links/BusinessCard.tsx`                                 | Visiting card                                                    |
| `src/components/layout/`                                                | Site header and footer                                           |
| `src/components/section/`                                               | Section, heading, CTA and error primitives                       |
| `src/components/motion/`, `src/lib/`                                    | Reveal, grid motion, reduced motion and opening hours            |
| `src/components/ui/`                                                    | Owned controls                                                   |
| `src/content/`                                                          | Site, navigation, links, markets and testimonials                |
| `src/app/fonts/`                                                        | 8 WOFF2 files                                                    |
| `public/images/`                                                        | 3 static WebP files                                              |
| `drizzle/0001_inquiry.sql`                                              | Inquiry migration                                                |
| `wrangler.jsonc`                                                        | Worker and bindings                                              |

**4. Routes**

| Route               | Content                                                        |
| ------------------- | -------------------------------------------------------------- |
| `/`                 | Hero, process, markets, yarn index, shades and inquiry action  |
| `/about`            | Company information                                            |
| `/contact`          | Inquiry form and contact details                               |
| `/products`         | Product index                                                  |
| `/products/[slug]`  | Product detail                                                 |
| `/shade-card`       | Shade explorer                                                 |
| `/links`            | Visiting card with opening status                              |
| `/api/inquiry`      | POST inquiry endpoint                                          |
| `/api/health/ready` | Private readiness probe authenticated before a bounded D1 read |

- `/links` opening status starts after browser hydration and refreshes every 30 seconds and on tab focus.

**5. Inquiry flow**

- POST bounds and validates input, verifies Turnstile action/hostname, then uses an atomic, bounded D1 admission insert. Database/provider failures return sanitized errors.
- No email or webhook notification is configured; the team checks the table manually.
- Form copy and states: `design.md`; inquiry failures must be visible and retryable.

**6. Images and fonts**

- `next.config.ts` sets `images.unoptimized: true`; files serve without a runtime image optimizer.
- Files: `cotton-yarn.webp`, `polyester-yarn.webp`, `dyed-yarn.webp`.
- 6 product entries share those images; image-size gaps: `../app/backlog.md`.
- Fonts are WOFF2 files declared in `globals.css`; no CDN requests.
- Font roles and families: `design.md` Section 2.5.

**7. SEO**

- Root metadata: base URL, canonical `/`, title template, description and social cards.
- Root Open Graph: `website`, `en_IN`, site name and 512x512 `/icon.svg`.
- Root Twitter card: `summary`.
- Product metadata: per-product canonical, `article` Open Graph and `summary_large_image`.
- Product pages emit `Product` JSON-LD with `AggregateOffer`; inquiry-only behavior stays under Section 1.
- Sitemap contains 6 static routes and all 6 product slugs.
- Robots allows public pages, disallows `/api/` and lists the sitemap.

**8. Environment and bindings**

- Worker: `web`; compatibility date `2026-08-30`; `nodejs_compat` enabled.
- `ASSETS`: `dist/client`. `INQUIRY_DB`: inquiry D1 binding. Observability enabled.
- Tracked D1 ID is a placeholder; CI injects the provisioned ID before building.
- `NEXT_PUBLIC_SITE_URL` in Worker config and the content fallback is `https://web.katariasyntex.workers.dev`.
- Build origin precedence: repository `NEXT_PUBLIC_SITE_URL`, then `SITE_URL`, then production Worker origin.
- The origin feeds metadata, sitemap, robots and the visiting-card Website link.
- Turnstile's public site key is a build-time input. Its secret and the readiness probe token remain private Worker bindings. Setup and rollout gaps: `../app/backlog.md` Security review.
- Secret-file boundaries: `../../AGENTS.md` Section 5.

**9. Deployment**

- Provisioning, migration order and portable backup commands: `../../DEPLOY.md`.
