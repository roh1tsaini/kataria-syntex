# Document viewer reference (`apps/docs`)

## Scope

- Serves one shared job-work or operation challan to whoever holds a link. It is a separate site from the public website ([apps/web](../web/APP.md)).
- Owner rules for sharing, turning links off and what a link holder sees: [spec.md](../app/spec.md#shared-documents).
- Look and feel match the business app ([apps/app/design.md](../app/design.md)): its fonts, Tokyo colours, shapes and motion. Values: Section 7.
- Agent rules and commands: [AGENTS.md](../../AGENTS.md). Workspace map: [README.md](../../README.md).

## 1. What it serves

- A link looks like `https://docs.katariasyntex.workers.dev/#<code>`. The code is 43 base64url characters (256 random bits) and matches `SHARED_LINK_CODE_PATTERN` in [shared-documents.ts](../../packages/shared/src/shared-documents.ts).
- The code sits after `#`, so a browser never sends it in the page request, the referrer or a server log. The page reads it in the browser and POSTs it to `/api/challan` in a request body.
- The document is live: each open asks the app Worker again, so amendments show on the next open. A turned-off, cancelled or deleted challan answers "not available".
- Nothing else is public: no list of documents, no sitemap, no account.

## 2. Stack and build

- **Framework and styling:** Next.js 16 App Router, React 19, Tailwind v4 with self-hosted fonts.
- **Build:** Next.js static export (`output: "export"` in [next.config.ts](next.config.ts)) into `out/`. Root `turbo.json` build outputs already include `out/**`.
- **Runtime:** Cloudflare Worker `docs`; [src/worker.ts](src/worker.ts) answers `/api/*` first (`run_worker_first` in [wrangler.jsonc](wrangler.jsonc)) and serves every other path from `out/`.
- **No data of its own:** no database, no secrets, no environment variable. Local storage holds only the Light or Dark pick and the paper size (A5 or A4).
- **Dependencies:** the same versions as `apps/web`, plus `zod` for the request body (already used by `packages/shared`).

## 3. Source map

| Path                                   | Owns                                                                                         |
| -------------------------------------- | -------------------------------------------------------------------------------------------- |
| `src/app/layout.tsx`                   | Page metadata, `noindex`, `no-referrer`, light and dark browser colours                      |
| `src/app/page.tsx`                     | The one page: header, viewer region and footer                                               |
| `src/app/not-found.tsx`                | Static 404 page                                                                              |
| `src/app/globals.css`                  | Colour, type, radius, shadow, container and motion tokens, `@font-face` rules                |
| `src/app/fonts/`                       | 4 self-hosted WOFF2 files (Inter and Geist; latin and latin-ext)                             |
| `src/app/icon.svg`                     | Favicon (the business app's K mark)                                                          |
| `src/components/challan-viewer.tsx`    | Reads the URL fragment and drives landing, loading, ready, not available and error           |
| `src/components/challan-details.tsx`   | Phone Details view: the printed challan read as grouped list cards                           |
| `src/components/challan-document.tsx`  | Title rows, wide toolbar, phone view bar, action bar and options sheet contents              |
| `src/components/document/`             | Paper frame, zoom, options sheet, copy button, motion and layout hooks                       |
| `src/components/challan-skeleton.tsx`  | Loading skeleton shaped like the toolbar and sheet, or the phone detail rows                 |
| `src/components/state-panel.tsx`       | Shared centred column for landing, not available, connection error and 404                   |
| `src/components/shell/`                | Sticky brand header, Appearance switch, skip link and footer                                 |
| `src/components/ui/button.tsx`         | Button and button-styled link                                                                |
| `src/components/ui/segmented.tsx`      | Segmented control with the sliding pill                                                      |
| `src/lib/fetch-challan.ts`             | One POST per open and the reply check                                                        |
| `src/lib/challan-html.ts`              | Calls the shared layout without private fields and adds the screen and paper rules           |
| `src/lib/document-view.ts`             | Sheet sizes in pixels, fit width, zoom steps and the remembered paper size                   |
| `src/server/challan.ts`                | `/api/challan`: body cap, code check, service-binding call and the one failure answer        |
| `src/worker.ts`                        | Routes `/api/*` to the handler and everything else to static assets                          |
| `src/content/`                         | Visible copy and browser theme colours                                                       |
| `public/_headers`, `public/robots.txt` | Security headers and the no-index robots file                                                |
| `src/app/layout.tsx` (`THEME_INIT`)    | Inline script, hash-pinned in the CSP, applies a saved Light or Dark pick before first paint |
| `../../scripts/csp-hashes.ts`          | Post-build step: pins every inline script hash in the policy in `out/_headers`               |
| `scripts/static-output.test.ts`        | Checks the exported HTML, headers, robots file and Worker config                             |
| `wrangler.jsonc`                       | Worker name, static assets and the `APP` service binding                                     |

## 4. Routes

| Route          | Method   | Answer                                                                       |
| -------------- | -------- | ---------------------------------------------------------------------------- |
| `/`            | GET      | Static viewer page; the challan appears once the fragment holds a valid code |
| `/404.html`    | GET      | Static not-found page for unknown paths                                      |
| `/api/challan` | POST     | `200 { challan }` or `404 { error: "not_available" }`                        |
| `/api/challan` | anything | `405 { error: "method_not_allowed" }` with `Allow: POST`                     |
| `/api/*`       | anything | `404 { error: "not_found" }`                                                 |

- The request body is JSON `{ code }` and is capped at 1 KB before parsing. A body that is missing, not JSON, has the wrong shape, carries a code that does not match the pattern or exceeds the cap receives the same `not_available` answer, so a code cannot be tested for existence.
- Only a same-origin JSON request is read; a cross-site or non-JSON request gets the same `not_available` answer. Rules and API headers: Section 6.
- `/api/challan` never logs the code.
- A failure from the service binding also answers `not_available`; the viewer treats an unreachable API separately, as a network error with **Try again**.

## 5. Service binding

```jsonc
"services": [{ "binding": "APP", "service": "app", "entrypoint": "SharedDocuments" }]
```

- `env.APP.readChallan(code)` returns `SharedChallan | null`. The type is declared in [src/server/challan.ts](src/server/challan.ts); this Worker imports no app server code.
- The binding is a private Cloudflare service call: not reachable from the internet, and it passes one code, nothing else.
- `SharedChallan` carries exactly the fields the printed challan shows. No prices, notes, stock lineage or job-work progress leave the app Worker.
- A database failure on the app side becomes `SharedDocumentReadError` (`shared_document_read_failed`, no cause) in [shared-documents.ts](../app/src/server/modules/shared-documents.ts), because driver errors quote the SQL and its values, including the code. This Worker turns any binding error into `not_available` and logs nothing.

### Logs and shutdown

- The code is a bearer secret. It sits after `#`, so it is never in a page request or a referrer; it travels only in the POST body to `/api/challan`, and Cloudflare's request logs do not record bodies.
- [wrangler.jsonc](wrangler.jsonc) keeps Workers Logs on for errors and console output, and turns the per-request invocation log off (`observability.logs.invocation_logs: false`) so link holders' addresses and request details are not stored.
- The site lives only on `docs.katariasyntex.workers.dev` (`workers_dev: true`). Version preview URLs are off (`preview_urls: false`), so no second hostname serves the viewer.
- **Emergency shutdown:** see [DEPLOY.md](../../DEPLOY.md#monitoring-and-upgrades) for turning off the `workers.dev` route and `workers_dev: false` across deploys; turning one link off stays in the business app.

### Guessing codes

- A code holds 256 random bits. Even at a million guesses a second against a million active codes, finding one would take far longer than the age of the universe, so guessing is not a practical attack.
- There is no rate limit. Cloudflare documents its Workers rate-limiting binding without saying it is free on the Workers Free plan ([Rate Limiting](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/), [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/)), so it is not used under the $0 rule in [AGENTS.md](../../AGENTS.md) Section 4.2. A flood of requests uses the free request allowance and app database reads; it cannot reveal a document.

## 6. Headers and caching

Static files take their headers from [public/\_headers](public/_headers). Cloudflare does not apply that file to responses the Worker writes, so [src/server/challan.ts](src/server/challan.ts) sets the API headers itself.

### Pages and static files

| Header                         | Value                                                                                                            |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `Content-Security-Policy`      | The policy below                                                                                                 |
| `X-Content-Type-Options`       | `nosniff`                                                                                                        |
| `X-Frame-Options`              | `DENY`                                                                                                           |
| `Referrer-Policy`              | `no-referrer`                                                                                                    |
| `X-Robots-Tag`                 | `noindex, nofollow`                                                                                              |
| `Permissions-Policy`           | Every listed feature off (`=()`) except `clipboard-write=(self)` for **Copy link**                               |
| `Strict-Transport-Security`    | `max-age=31536000; includeSubDomains`                                                                            |
| `Cross-Origin-Opener-Policy`   | `same-origin`                                                                                                    |
| `Cross-Origin-Resource-Policy` | `same-origin`                                                                                                    |
| `Cache-Control`                | `no-store`; `/_next/static/*` removes it and sends `public, max-age=31536000, immutable` (file names are hashed) |

- **Policy:** `default-src 'none'; script-src 'self' <hashes>; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; manifest-src 'self'; frame-src 'self'; worker-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`.
- **Script hashes:** Next.js writes its hydration data as inline scripts. `bun run build` runs [scripts/csp-hashes.ts](../../scripts/csp-hashes.ts) after `next build`: it adds the SHA-256 hash of every inline script in `out/` to `script-src` in `out/_headers`. It stops the build if a page holds an inline event handler or a `javascript:` link, or if the policy line passes Cloudflare's limit of 2,000 characters. `public/_headers` keeps `script-src 'self'` only. Scripts never get `'unsafe-inline'` or `'unsafe-eval'`. A plain `next build` without this step leaves the inline scripts blocked.
- **Inline styles stay allowed:** the challan frame inherits the page policy and its layout is one inline `<style>` block. Style injection needs an HTML injection point, and every challan field is escaped.
- **Not used:** Trusted Types (`require-trusted-types-for 'script'`) blocks React's own HTML writes and the challan frame's `srcdoc`, so the viewer would not render. `Cross-Origin-Embedder-Policy` adds nothing when nothing loads from another origin.
- **Features turned off:** `accelerometer`, `autoplay`, `bluetooth`, `camera`, `clipboard-read`, `display-capture`, `encrypted-media`, `fullscreen`, `gamepad`, `geolocation`, `gyroscope`, `hid`, `idle-detection`, `local-fonts`, `magnetometer`, `microphone`, `midi`, `otp-credentials`, `payment`, `picture-in-picture`, `publickey-credentials-create`, `publickey-credentials-get`, `screen-wake-lock`, `serial`, `storage-access`, `usb`, `window-management` and `xr-spatial-tracking`.

### API replies

| Header                         | Value                                                                             |
| ------------------------------ | --------------------------------------------------------------------------------- |
| `Content-Type`                 | `application/json; charset=utf-8`                                                 |
| `Cache-Control`                | `no-store`                                                                        |
| `Content-Security-Policy`      | `default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'` |
| `Cross-Origin-Resource-Policy` | `same-origin`                                                                     |
| `Referrer-Policy`              | `no-referrer`                                                                     |
| `Strict-Transport-Security`    | `max-age=31536000; includeSubDomains`                                             |
| `X-Content-Type-Options`       | `nosniff`                                                                         |
| `X-Frame-Options`              | `DENY`                                                                            |
| `X-Robots-Tag`                 | `noindex, nofollow`                                                               |

- No reply carries a CORS header, so another site's script cannot read an answer.
- `POST /api/challan` reads only `Content-Type: application/json`. It refuses a request whose `Sec-Fetch-Site` is anything but `same-origin`, or whose `Origin` is not this site, before reading the body, with the usual `not_available` answer.

### Challan frame

- The paper is an `srcdoc` frame with `sandbox="allow-same-origin allow-modals"`. Without `allow-scripts`, nothing runs inside it. `allow-same-origin` lets the page measure the sheet and call its print; `allow-modals` lets the print dialog open. The shared layout adds its own `default-src 'none'; style-src 'unsafe-inline'` policy, and every challan field is HTML-escaped.
- `robots.txt` disallows everything and names no sitemap.

## 7. Presentation

A quiet document viewer: the challan is the page. No cards around the paper, no badges, no uppercase labels, no icon tiles, no marketing copy.

### Tokens

Raw values live only in `src/app/globals.css`; components use semantic tokens. The values mirror the business app's Tokyo skin and geometry in [globals.css](../app/src/main/ui/globals.css), so a shared challan looks like the same product; keep the two in step.

| Token           | Light                  | Dark                | Use                                                      |
| --------------- | ---------------------- | ------------------- | -------------------------------------------------------- |
| `bg`            | `#f5f5f8`              | `#14151c`           | Page ground and header glass                             |
| `surface`       | `#ffffff`              | `#1b1d27`           | Cards, secondary buttons, the sliding pill, bars         |
| `surface-muted` | `#eeeef1`              | `#242631`           | Segmented track, ghost button hover                      |
| `ink`           | `#232536`              | `#eceefb`           | Text                                                     |
| `ink-soft`      | `#636576`              | `#a2a5ba`           | Labels, meta lines, segments not picked                  |
| `ink-faint`     | `#6b6d7e`              | `#858899`           | Captions and footer (at least 4.5 to 1 on `bg`)          |
| `line`          | `#dbdce5`              | `#2f3140`           | Hairlines, dividers, segmented track edge                |
| `line-strong`   | `#ced0db`              | `#3d3f4e`           | Secondary button border                                  |
| `primary`       | `#5a56d2`              | `#aca7ff`           | Primary button, brand mark; `focus` uses the same colour |
| `on-primary`    | `#ffffff`              | `#211c52`           | Text on `primary`                                        |
| `accent`        | `#eae9f6`              | `#2a2942`           | Text selection ground                                    |
| `accent-ink`    | `#4a44b0`              | `#c8c3ff`           | Selected text                                            |
| `on-ink`        | `#ffffff`              | `#14151c`           | Text on an `ink` fill                                    |
| `paper`         | `#ffffff`              | `#ffffff`           | Challan sheet in both schemes                            |
| `danger`        | `#b73545`              | `#ff9a9f`           | Error text only                                          |
| `scrim`         | `rgb(20 21 28 / 0.32)` | `rgb(0 0 0 / 0.56)` | Backdrop behind the phone options sheet                  |
| `paper-hint`    | `#7a7f8c`              | `#7a7f8c`           | Quiet label on the paper preview                         |

- **Mixed states:** `surface-hover` and `surface-active` add 4% and 9% `ink` to `surface`; `muted-hover` adds 7% to `surface-muted`; `line-hover` adds 18% to `line-strong`; `primary-hover` and `primary-active` add 12% and 20% to `primary`; `skeleton` adds 9% `ink` to `surface`.
- **Shadows:** `shadow-surface`, `shadow-control`, `shadow-primary` and `shadow-float` copy the business app's values for each scheme; `shadow-segment` equals `shadow-control`. Paper: light `0 0 0 1px rgb(20 24 44 / 6%), 0 2px 4px rgb(20 24 44 / 4%), 0 16px 40px -12px rgb(20 24 44 / 18%)`; dark `0 0 0 1px rgb(255 255 255 / 6%), 0 2px 6px rgb(0 0 0 / 24%), 0 24px 56px -16px rgb(0 0 0 / 60%)`.
- **Type:** Inter for interface text (character variants `cv11` and `ss01`, as in the app), Geist for `h1` to `h3` and the wordmark, with balanced heading lines and -0.01em heading tracking. Numbers use tabular figures (`tnum`). Weights 400, 500 and 600 only. No uppercase or letter-spaced labels. Sizes as size/line height in px:

  | Token          | Wide  | Phone |
  | -------------- | ----- | ----- |
  | `text-caption` | 12/16 | 12/16 |
  | `text-meta`    | 12/18 | 13/18 |
  | `text-body`    | 14/21 | 16/24 |
  | `text-section` | 16/22 | 16/22 |
  | `text-title`   | 20/26 | 20/26 |
  | `text-heading` | 24/30 | 20/26 |
  | `text-page`    | 30/36 | 28/34 |

- **Spacing:** 4px steps. Page gutters (`px-gutter`) are 28 on wide and 18 on phone, and never smaller than the device safe-area inset.
- **Radius:** capsule for buttons, segmented tracks and segments; 10 brand mark; 14 `rounded-control`; 20 `rounded-panel` (cards); 28 `rounded-overlay` (floating panels).
- **Controls:** control height 36 on wide and 44 on phone; the small size is 32 and 44. Any coarse pointer gets touch targets at least 44 high.
  - **Buttons** (`src/components/ui/button.tsx`): capsules, 0 16 padding (0 12 small), `text-body` 500, 16px icons with an 8 gap; icon-only buttons are circles. Primary: `primary` fill, `on-primary` text, primary shadow; hover and press darken the fill. Secondary: `surface` fill, `line-strong` border and control shadow; hover uses `line-hover` and `surface-hover`, press `surface-active` without shadow. Ghost: `ink-soft` text, `surface-muted` on hover. Disabled is 45% opacity.
  - **Segmented control** (`src/components/ui/segmented.tsx`): a capsule `surface-muted` track with a 1px `line` edge and 4 side padding. Segments fill the control height; the picked one sits on a `surface` pill with a `line` border and control shadow, inset 4 top and bottom. Picked text is `ink`, the rest `ink-soft`. Icon-only segments are 40 wide on phone and 36 (32 small) on wide.
- **Focus:** a 2px `focus` outline with a 3px gap; segments draw it 2px inside so it never overlaps a neighbour.

### Header and footer

- **Header:** sticky, 60 high on wide and 56 on phone, plus the top safe-area inset. Its ground is `bg` at 82% (78% dark) with a 10px blur and 170% saturation behind the header only; it turns solid with no blur under reduced transparency, more contrast or forced colours. A bottom hairline fades in over the first 24px of scrolling where the browser supports scroll-driven animation, and a page too short to scroll shows none; other browsers always show it. Left: a 32px `primary` mark (radius 10, "K" in Geist 19/600 `on-primary`) and the wordmark in Geist 15/20 600. Right: the **Appearance** switch, three icon segments (System, Light, Dark) at the small size. The row uses the page width (880) and gutters.
- **Skip link:** "Skip to content" is the first Tab stop; it slides in at the top left and moves focus to the main region.
- **Footer:** one centred 12/16 `ink-faint` line, "Kataria Syntex · Surat, Gujarat", 32 above and 24 below plus the bottom safe-area inset, no border.
- Header and footer are hidden when the page itself is printed.

### Wide layout (768px and wider)

- **Title row:** content width 880, 32 below the header. Left: "Challan JW1-12" in `text-page` 600, then a `text-meta` `ink-soft` meta line "To {worker} · {date}". Right, 8 apart and centred on the title: **Copy link** (secondary) and **Print or save as PDF** (primary). The actions take a second row instead of shrinking when the width runs out.
- **Document toolbar:** one `surface` bar (90% opacity with a background blur, 1px `line` border, `rounded-panel`, `shadow-control`, 6 inner padding), 20 below the title row and the same width. It sticks 10 below the header for the whole length of the paper. Left: **Summary / Per batch** and **A5 / A4** small segmented controls with a hairline between them. Right: zoom out, the zoom level, zoom in and a **Fit width** toggle (accent fill while on).
- **Compact actions:** once the title row scrolls under the header, icon-only **Copy link** and **Print or save as PDF** buttons fade in at the right end of the toolbar, after a hairline, so printing never needs a scroll back up.
- **Paper:** centred on `bg`, 24 below the toolbar, inside its own sideways scroll area that spans the full window width. Sizes, zoom and the screen copy rule: [Document sizes and zoom](#document-sizes-and-zoom).
- **Caption** under the paper, `text-caption` `ink-faint`, naming what prints for the chosen size. 48 bottom padding.

### Phone layout (narrower than 768px)

- **Title block:** "Challan JW1-12" in `text-title` 600 and the meta line, 20 below the header.
- **View bar:** sticks directly under the header on `bg` at 85% with a background blur, 8 above and below. A full-width **Details / Printed copy** segmented control, then a 44 round **Document options** button. Details is the default. Switching fades the arriving panel up 8px over the enter timing.
- **Details:** the printed challan as grouped list cards, 12 below the view bar. Each group has a `text-section` 600 title outside its card, with 24 between groups: **From** (name, address, GSTIN, PAN, mobile), **To** (party, address, GSTIN), **Send** (number, date, owner, bags, cheese, gross kg, less kg, nett kg, denier, color, source lot), **Cone groups** (one row per group with cheese and color, and the printed note about whole-send weights; shown only when there are rows), **Tares** (tube, bag, "Less entered manually" when set), **Remarks**, **Terms** and **Issued by**.
- **Detail cards and rows:** cards are `surface`, `rounded-panel`, 1px `line` border and `shadow-surface`. Rows are at least 44 high with padding 12 16 and hairlines inset 16 from the left. A one-line value sits right of its `text-meta` `ink-soft` label with tabular figures; an address stacks under its label and keeps its line breaks. Nett kg is 600. Labels, empty dashes and number formatting match the printed challan, and nothing else is shown.
- **Printed copy:** the paper at fit width (original only) with the size caption under it.
- **Document options:** a bottom sheet on the native modal dialog: `surface`, top corners `rounded-overlay`, `shadow-float`, a grab handle, at most 88% of the screen height and 560 wide, over a `scrim` backdrop. It holds **Rows** (Summary / Per batch), **Paper size** (A5 / A4 with the size caption) and **Zoom** (zoom out, level, zoom in, then **Fit width** and **100%**), and ends with a full-width **Done**.
- **Options sheet behaviour:** it slides up over the enter timing plus 60 ms and down over the exit timing plus 40 ms. Escape, the close button, Done and a tap on the dimmed page all close it. Focus stays inside while it is open and returns to the options button. Widening the window to the wide layout closes it.
- **Action bar:** sticky at the bottom, `surface` at 90% with a background blur and a top hairline, padding 12 18 plus the device safe-area inset. **Copy link** and **Print or save PDF** (wider, 1.4 to 1), 44 high. Under 360 wide the print button reads **Print** and keeps the full name for screen readers.

### Document sizes and zoom

- **Paper size:** **A5** (default) prints the original and duplicate on two A5 pages, exactly as staff print. **A4** prints both on one A4 sheet, one above the other. The original fills the top half (140.5 mm, so the cut line falls on the middle of the sheet) and ends in a dashed cut line, with 4 mm on each side of the line and slightly tighter vertical spacing.
- **Long A4 copies:** when a copy has more than 135.5 mm of content, each copy is drawn smaller, down to 80%, so both still share the sheet. A copy that would need less than 80% keeps full size and its duplicate moves to a second sheet. A copy never splits across sheets.
- **How:** the viewer adds its own style block after the shared one inside the frame: the A4 `@page` size and copy layout, and `@media screen` hiding copies after the first. The shared layout in `packages/shared` is untouched.
- **Remembered:** the size is kept in this browser under `kataria-docs-paper`. Blocked storage falls back to A5, and the choice still applies for the visit.
- **Screen sheet:** the chosen page size with 8 mm margins, never shorter than one page, so a short challan still reads as a page. On A4 the empty lower half reads "Duplicate copy prints here" in `paper-hint`.
- **Zoom:** **Fit width** (default) fills the scroll area up to 1.2 times and never past the 880 content column. The steps are 50, 75, 100, 125, 150, 175 and 200%, moving on from whatever shows now. Zoom uses on-screen controls only: browser zoom keys and pinch zoom stay with the browser.
- **Zoom motion:** a zoom, size or row change glides the sheet over the enter timing and keeps the same part of the sheet in the middle. A reloaded frame fades in from 35%. Window resizes follow at once.
- **Scrolling:** a sheet wider than the screen scrolls sideways inside its own area, with momentum and contained overscroll, while the page scrolls up and down. The page itself never scrolls sideways.
- **Printing:** **Print or save as PDF** prints the frame, never the site around it, from either phone panel; in Details the frame stays laid out off screen. A print pressed while a new size or layout is loading waits for it. Ctrl or Cmd + P prints the frame the same way.
- **Print fallbacks:** if the browser blocks printing from the frame, the challan opens in a print window; if that is blocked too, a note asks the reader to open the link in a new tab. Printing the page from the browser menu hides the viewer controls and prints the paper as drawn on screen, which is the original only.

### States

- Landing, not available, connection error and the 404 page share one layout: no card or icon. A centred 440 column with centred text; the space above is 16% of the viewport height, at least 64 and at most 160. Heading `text-heading` 600, body `text-body` `ink-soft`, at most two sentences, an optional centred button 24 below.
  - Landing: "Open a challan link" / "This site shows job-work challans shared by Kataria Syntex. Use the link or QR code you were given."
  - Not available: "This challan is no longer available" / "The link was turned off or the challan was cancelled. Ask the sender for a new link."
  - Connection error: "Could not load the challan" / "Check your connection and try again." with **Try again** (secondary, with a turn-back icon).
  - 404: "Page not found" / "This site only opens challan links shared by Kataria Syntex." with **Back to the start** (primary).
- Loading: a skeleton shaped like the real layout (title, toolbar and sheet on wide; title, view switch and detail rows on phone) in `skeleton`. It appears only after 180 ms, so a quick answer never flashes it.
- **Copy link** feedback: the button reads "Copied" with a check icon for 2 seconds. No toast.

### Motion and preferences

- **Timing** (the business app's motion contract): feedback 100 ms, enter 180 ms, exit 120 ms, theme switch 200 ms, skeleton pulse 2 s after a 180 ms delay. Easing `cubic-bezier(0.16, 1, 0.3, 1)` for feedback, enter and exit; `cubic-bezier(0.4, 0, 0.2, 1)` for the theme switch; `cubic-bezier(0.4, 0, 0.6, 1)` for the pulse. CSS and the Web Animations API only; no animation library.
- **State changes:** where the browser has view transitions, the old state fades out over 120 ms while the new one rises 8px (4 on phone) and fades in over 180 ms; the header and footer stay still. Other browsers run the same rise on the new state alone. Only the newest request may change the state, so a slow earlier answer never replaces a newer one.
- **Controls:** colour, border and shadow change over 100 ms; a pressed button shrinks to 97.5%. The segmented pill slides to a new pick over 180 ms; resizing, font loading and outside changes move it at once.
- **Skeleton:** blocks pulse between 100% and 50% opacity.
- **Scrolling:** smooth only when reduced motion is not requested. Scroll padding keeps anchors and focused controls clear of the sticky header.
- **Reduced motion** turns off every animation, transition, view transition and smooth scroll.
- **Appearance:** System is the default and follows the device. Light or Dark is remembered in this browser under `kataria-theme` (the business app's key and values); blocked storage still works for the open window, and a change in another tab follows at once. The inline `THEME_INIT` script in `src/app/layout.tsx`, pinned by hash in the content security policy at build time, applies a saved pick before first paint. A switch eases the live colour tokens over 200 ms (never a page snapshot) and pauses control colour transitions meanwhile. The browser `theme-color` follows the pick. The challan paper stays white in both schemes because it prints.
- **Contrast and forced colours:** with more contrast, hairlines and soft text use `ink`. In forced colours the picked segment gets a `Highlight` outline in place of the pill, and skeleton blocks get an edge.
- **Viewport:** content runs under notches with safe-area insets (`viewport-fit=cover`), and no width from 320 to 2560 scrolls sideways.
- The fragment stays in the address bar, so a refresh opens the same document.

## 8. Checks

| Command             | Covers                                                  |
| ------------------- | ------------------------------------------------------- |
| `bun run test`      | Handler, routing and static export tests (`bun test`)   |
| `bun run typecheck` | Generated Workers types then `tsc --noEmit`             |
| `bun run lint`      | ESLint with the Next.js, React, hooks and a11y rules    |
| `bun run build`     | Workers types, static export into `out/`, script hashes |
| `bun run preview`   | `wrangler dev`: served page plus `/api/challan`         |
