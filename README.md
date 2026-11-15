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

| File                                                 | Read for                                                                 |
| ---------------------------------------------------- | ------------------------------------------------------------------------ |
| [AGENTS.md](AGENTS.md)                               | Agent rules, owner memory, decisions and verification                    |
| [DEPLOY.md](DEPLOY.md)                               | Setup, CI, releases, signing and backups                                 |
| [Security review](SECURITY-REVIEW.md)                | Security findings, free-tier limits and implementation coverage          |
| [Dependency findings](SECURITY-DEPENDENCIES.md)      | Lockfile advisory inventory and runtime applicability                    |
| [Business spec and Mermaid maps](apps/app/spec.md)   | Topic-by-topic rebuild decisions, limits and separate code inventory     |
| [Offline business-app reference](apps/app/spec.html) | Generated browser view of the same rules and Mermaid maps; opens locally |
| [App design](apps/app/design.md)                     | Exact UI tokens, layouts, screen recipes and verification                |
| [Backlog](apps/app/backlog.md)                       | Planned work, implementation gaps and open decisions                     |
| [Website reference](apps/web/APP.md)                 | Pages, inquiries, content and SEO                                        |
| [Website design](apps/web/design.md)                 | Public-site identity and responsive rules                                |
| [Print comparison index](design-compare/README.md)   | Scratch print galleries                                                  |

- [Website design studies](apps/web/design-compare/README.md) — scratch website and yarn previews.
- Each fact has one owner: [AGENTS.md](AGENTS.md) Section 5.
- Business-app discussion: [topic guide](apps/app/spec.md#reading-guide), [OTP rules and map](apps/app/spec.md#authentication---staff-otps), [flexible processing map](apps/app/spec.md#flexible-stock-and-processing) and [open questions](apps/app/backlog.md#rebuild-requirements-discussion-active).
- Scratch directories are never product references: [AGENTS.md](AGENTS.md) Section 2.

## Business-app documentation

- Edit [apps/app/spec.md](apps/app/spec.md): keep each topic's complete rules, decisions, limits and Mermaid source together. Confirmed, open, deferred and current-code behavior stay clearly labelled.
- Open [apps/app/spec.html](apps/app/spec.html) directly in a browser for the generated topic viewer. It embeds the rules and rendered diagrams and works offline. It is repo documentation, outside the deployed app's public assets.
- Track unanswered questions and implementation gaps in [apps/app/backlog.md](apps/app/backlog.md). T3 previews are optional; the repo files are the delivered documentation.
- After editing the confirmed reference, regenerate the viewer with `bun --no-env-file scripts/build-app-reference.mjs`; verify freshness with the same command plus `--check`. Do not edit the generated HTML.
- Generation uses Bun's Markdown renderer, the existing Playwright/Chromium test tooling and a pinned Mermaid module downloaded during generation. Reading the HTML and running `--check` need no network. No new package or app dependency is added, and generation does not load app configuration or private environment files.
