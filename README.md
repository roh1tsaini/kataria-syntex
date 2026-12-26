# kataria-syntex

## Workspaces

| Path                | Owns                                                       | Stack                                                                          |
| ------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `apps/app`          | Internal stock app, web and Electron renderer              | React 19, Vite, Tailwind v4, Zustand; Hono Worker, TiDB and Drizzle            |
| `apps/android`      | Capacitor shell over the same app bundle                   | Capacitor 8; native Kotlin capability code                                     |
| `apps/web`          | Public website and inquiries                               | Next.js 16 static export, React 19, Tailwind v4, Cloudflare Worker, inquiry D1 |
| `packages/shared`   | Domain types, content, formatting and validation           | TypeScript                                                                     |
| `packages/app-core` | Shared client API, stores, reachability and cache registry | TypeScript and React                                                           |
| `packages/tsconfig` | TypeScript configuration presets                           | TypeScript                                                                     |

- Routing, package-manager rules and commands: [AGENTS.md](AGENTS.md) Sections 0, 1.3 and 3.
- Business shell contract and local blank Dev mode: [spec.md](apps/app/spec.md) Sections 5 and 5.1.
- Business-app tests and coverage: [spec.md](apps/app/spec.md) Section 14; CI gates and reports: [DEPLOY.md](DEPLOY.md) Section 4.

## Docs

Doc ownership is defined once in [AGENTS.md](AGENTS.md) Section 5; this index says what to read each file for.

| File                                                         | Read for                                                                 |
| ------------------------------------------------------------ | ------------------------------------------------------------------------ |
| [AGENTS.md](AGENTS.md)                                       | How agents work here: routing, rules, commands and verification          |
| [Working rules](WORKING-RULES.md)                            | Current rules and sub-agent models; read first                           |
| [DEPLOY.md](DEPLOY.md)                                       | Provisioning, CI lanes, releases, signing and backups                    |
| [Security review](SECURITY-REVIEW.md)                        | Current security controls, exposure and residual risks                   |
| [Dependency findings](SECURITY-DEPENDENCIES.md)              | Locked dependency versions and advisory triage                           |
| [Business spec and Mermaid maps](apps/app/spec.md)           | Business rules, limits and maps (the contract); allowances in Section 11 |
| [App design](apps/app/design.md)                             | UI tokens, layouts and screen recipes                                    |
| [State machines](apps/app/state-machines.md)                 | State machines, invariants and transition tables                         |
| [Backlog](apps/app/backlog.md)                               | Planned work and open decisions                                          |
| [Assumptions](ASSUMPTIONS.md)                                | Unresolved decisions awaiting Rohit's review                             |
| [Website reference](apps/web/APP.md)                         | Website pages, inquiries, content and SEO                                |
| [Website design](apps/web/design.md)                         | Public-site identity and responsive rules                                |
| [Brand and print comparison index](design-compare/README.md) | Scratch identity, visiting-card and print galleries                      |

- [Complete brand studio](design-compare/brand-identity-compare.html): offline logo, font, colour, card and website comparisons.
- [Website design studies](apps/web/design-compare/README.md): scratch website and yarn previews.
- Quick links for business-app discussion: [topic guide](apps/app/spec.md#reading-guide), [OTP rules and map](apps/app/spec.md#authentication---staff-otps), [flexible processing map](apps/app/spec.md#flexible-processing-job-work-and-matching) and [open questions](apps/app/backlog.md#rebuild-requirements).
- One fact, one owner: [AGENTS.md](AGENTS.md) Section 5. Scratch folders are never product references: [AGENTS.md](AGENTS.md) Section 2.

## Business-app documentation

- Doc-writing rules: [AGENTS.md](AGENTS.md) Section 1.1. Business-app rules, decisions, limits and Mermaid maps live in [apps/app/spec.md](apps/app/spec.md).
