# kataria-syntex

## Workspaces

| Path                | Owns                                                       | Stack                                                                          |
| ------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `apps/app`          | Internal stock app, web and Electron renderer              | React 19, Vite, Tailwind v4, Zustand; Hono Worker, TiDB and Drizzle            |
| `apps/android`      | Capacitor shell over the same app bundle                   | Capacitor 8; native Kotlin capability code                                     |
| `apps/web`          | Public website and inquiries                               | Next.js 16 static export, React 19, Tailwind v4, Cloudflare Worker, inquiry D1 |
| `apps/docs`         | Shared job-work challan viewer                             | Next.js 16 static export, React 19, Tailwind v4, Cloudflare Worker             |
| `apps/status`       | Public service health, sampled history and fixed probes    | Static TypeScript/Vite page; scheduled Worker and diagnostic D1                |
| `packages/shared`   | Domain types, content, formatting and validation           | TypeScript                                                                     |
| `packages/app-core` | Shared client API, stores, reachability and cache registry | TypeScript and React                                                           |
| `packages/tsconfig` | TypeScript configuration presets                           | TypeScript                                                                     |

- Routing, package-manager rules and commands: [AGENTS.md](AGENTS.md) Sections 0, 1.3 and 3.
- Business shell contract and local UI demo: [spec.md](apps/app/spec.md) Sections 5 and 5.1.
- Business-app tests and coverage: [spec.md](apps/app/spec.md) Section 14; CI gates and reports: [DEPLOY.md](DEPLOY.md) Section 4.

## Docs

| File                                                         | Read for                                                                 |
| ------------------------------------------------------------ | ------------------------------------------------------------------------ |
| [AGENTS.md](AGENTS.md)                                       | Agent rules, owner memory, decisions and verification                    |
| [Model use](model-use.md)                                    | Delegated model choices and per-task thinking levels                     |
| [DEPLOY.md](DEPLOY.md)                                       | Setup, CI, releases, signing and backups                                 |
| [Security review](SECURITY-REVIEW.md)                        | Security findings, free-tier limits and implementation coverage          |
| [Dependency findings](SECURITY-DEPENDENCIES.md)              | Lockfile advisory inventory and runtime applicability                    |
| [Business spec and Mermaid maps](apps/app/spec.md)           | Topic-by-topic rebuild decisions, limits and separate code inventory     |
| [Offline business-app reference](apps/app/spec.html)         | Generated browser view of the same rules and Mermaid maps; opens locally |
| [App design](apps/app/design.md)                             | Exact UI tokens, layouts, screen recipes and verification                |
| [Backlog](apps/app/backlog.md)                               | Planned work, implementation gaps and open decisions                     |
| [Website reference](apps/web/APP.md)                         | Pages, inquiries, content and SEO                                        |
| [Document viewer reference](apps/docs/APP.md)                | Shared challan links, headers and the app Worker binding                 |
| [Website design](apps/web/design.md)                         | Public-site identity and responsive rules                                |
| [Brand and print comparison index](design-compare/README.md) | Scratch identity, visiting-card and print galleries                      |

- [Complete brand studio](design-compare/brand-identity-compare.html) — offline logo, font, colour, card and website comparisons.
- [Website design studies](apps/web/design-compare/README.md) — scratch website and yarn previews.
- Quick links for business-app discussion: [topic guide](apps/app/spec.md#reading-guide), [OTP rules and map](apps/app/spec.md#authentication---staff-otps), [flexible processing map](apps/app/spec.md#flexible-stock-and-processing) and [open questions](apps/app/backlog.md#rebuild-requirements-discussion-active).
- One fact, one owner: [AGENTS.md](AGENTS.md) Section 5. Scratch folders are never product references: [AGENTS.md](AGENTS.md) Section 2.

## Business-app documentation

1. Edit [apps/app/spec.md](apps/app/spec.md). Keep each topic's rules, decisions, limits and Mermaid diagrams together, with confirmed, open, deferred and current-code behavior clearly labelled.
2. Regenerate the offline viewer: `bun --no-env-file scripts/build-app-reference.mjs`. Do not edit [apps/app/spec.html](apps/app/spec.html) directly.
3. Verify freshness without network access: `bun --no-env-file scripts/build-app-reference.mjs --check`.

- Open [apps/app/spec.html](apps/app/spec.html) directly in a browser for offline reading. It is repo documentation, not a deployed app asset.
- Generation uses Bun's Markdown renderer, the Playwright/Chromium tooling and a pinned Mermaid module downloaded during generation. It does not load app configuration or private environment files.
