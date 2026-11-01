**kataria-syntex**

**Workspaces**

| Path                | Owns                                                       | Stack                                                               |
| ------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------- |
| `apps/app`          | Internal stock app, web and Electron renderer              | React 19, Vite, Tailwind v4, Zustand; Hono Worker, TiDB and Drizzle |
| `apps/android`      | Capacitor shell over the same app bundle                   | Capacitor 8; native Kotlin capability code                          |
| `apps/web`          | Public website and inquiries                               | Next.js, React 19, Tailwind v4, Vinext Worker, inquiry D1           |
| `apps/status`       | Public service health, sampled history and fixed probes    | Static TypeScript/Vite page; scheduled Worker and diagnostic D1     |
| `packages/shared`   | Domain types, content, formatting and validation           | TypeScript                                                          |
| `packages/app-core` | Shared client API, stores, reachability and cache registry | TypeScript and React                                                |
| `packages/tsconfig` | TypeScript configuration presets                           | TypeScript                                                          |

- Routing, package-manager rules and commands: [AGENTS.md](AGENTS.md) Sections 0, 1.3 and 3.
- Business shell contract: [spec.md](apps/app/spec.md) Section 5.
- Local UI demo without sign-in: [spec.md](apps/app/spec.md) Section 5.1; launch command: [AGENTS.md](AGENTS.md) Section 3.
- Business-app tests and coverage: [spec.md](apps/app/spec.md) Section 14. Run `bun run test:all`; pipeline gates and reports: [DEPLOY.md](DEPLOY.md) Section 4.

**Docs**

| File                                               | Read for                                                        |
| -------------------------------------------------- | --------------------------------------------------------------- |
| [AGENTS.md](AGENTS.md)                             | Agent rules, owner memory, decisions and verification           |
| [DEPLOY.md](DEPLOY.md)                             | Setup, CI, releases, signing and backups                        |
| [Security review](SECURITY-REVIEW.md)              | Security findings, free-tier limits and implementation coverage |
| [Dependency findings](SECURITY-DEPENDENCIES.md)    | Lockfile advisory inventory and runtime applicability           |
| [Business spec](apps/app/spec.md)                  | Business contract, fields, data and technical behavior          |
| [App design](apps/app/design.md)                   | Exact UI tokens, layouts, screen recipes and verification       |
| [Backlog](apps/app/backlog.md)                     | Planned work, implementation gaps and open decisions            |
| [Website reference](apps/web/APP.md)               | Pages, inquiries, content and SEO                               |
| [Website design](apps/web/design.md)               | Public-site identity and responsive rules                       |
| [Print comparison index](design-compare/README.md) | Scratch print galleries                                         |

- [Website design studies](apps/web/design-compare/README.md) — scratch website and yarn previews.
- Each fact has one owner: [AGENTS.md](AGENTS.md) Section 5.
- Scratch directories are never product references: [AGENTS.md](AGENTS.md) Section 2.
