**AGENTS.md - kataria-syntex**

**0. Start of every session**

- This section takes precedence over every other section in this file.
- Never open with a question. Read the request, choose the target, start.
- Read [agent-models.md](agent-models.md) before other task files or planning work.

| Request mentions                                    | Target                                |
| --------------------------------------------------- | ------------------------------------- |
| Business app, screens, API, auth, Electron, Android | `apps/app` plus `apps/android` parity |
| Public website, SEO, inquiries                      | `apps/web`                            |
| Docs or tooling                                     | Repo root                             |
| Unclear target                                      | `apps/app`                            |

- An explicit path or scope wins over the routing table.
- Never ask which app or workspace. Work in the chosen target only.
- Unclear target: put `Assumed: apps/app.` after the result line.
- Business-app parity: Section 2.3. Only the owner can narrow shell scope.

**1. Communication**

- Plain English in chat, UI, code and comments. No filler or marketing copy.
- UI explanations: 1 to 2 lines. Name the action or problem directly.
- Never use the section-sign character. Write `Section 2.4` instead.
- Visual choices are delegated: choose and build under the owning design doc.
- Compare pages require an explicit owner request for options: Section 2.2.

**1.1 Doc rules**

- Short bullets and short sentences. One idea per bullet. No paragraphs.
- Topic headings use `**Topic**`, followed by bullets. Tables may replace bullets.
- Tag shell differences only: `Android:`, `Web:`, `Desktop:`.
- Phone and wide describe form factors, never shells.
- One fact, one owning file. Other docs link to it instead of repeating it.
- Merge small topics into the owning file. List new docs in `README.md`.
- Current state only. History belongs in git; plans and open items in `apps/app/backlog.md`.
- Every number is exact. Never present an estimate as a measured limit.
- Business rules enter `apps/app/spec.md` before code. Gaps: Section 4.1.
- Update affected docs with the change. Remove obsolete references in scope.
- Owner-required behavior remains the contract when code differs; report the gap.

**1.2 Reply format**

- Lowercase, terse, direct, informal. No em-dashes. One command at a time.
- Lowercase applies to chat only; other writing keeps normal casing.
- Line 1: result, verdict or concrete action. A failure leads with the failure.
- Then relevant `Chose:` and `Assumed:` lines, one decision per line.
- Then essential evidence: changed `path:line`, checks and unresolved gaps.
- Last line: one next command when an action remains. Never invent busywork.
- Default: 5 lines or fewer. Required evidence or the owner's format may extend it.
- One idea per line. Aim for 80 characters; paths and exact errors may exceed it.
- Use bullets; group lists longer than 7 items under bold topic labels.
- An explicit owner report limit wins. Include only checks actually run.
- Ask only under Section 4.1: one `Ask:` line, 2 to 4 options, pick first.
- Each option states its trade-off in fewer than 12 words.
- No start questions, repeated approvals, hedging or progress theater.

**1.3 Owner memory**

- Rohit runs Kataria Syntex and is not a developer. Explain decisions plainly.
- Business: yarn trading and dyeing through job work; internal stock software.
- Business details, scale, platforms and login: `apps/app/spec.md` Part 1.
- Fewer taps: short forms, smart defaults, remembered picks, no repeated fields.
- Separate phone and wide presentations: `apps/app/design.md` Section 2.0.
- Prefer app-owned UI with minimal component dependencies; implementation: `apps/app/design.md` Section 3.
- Phone navigation can follow iOS visual patterns; the iOS platform stays excluded.
- UI, UX, code structure, naming and tooling choices are delegated.
- Specification discovery is complete. Business gaps follow Section 4.1; never block.
- Fix doc rules that cause stalling, start questions or poor UI.
- Machine: Windows 11, Node 24. Bun only; no pnpm, yarn or npm installs.
- Hosting is under owner review: `apps/app/backlog.md` Open decisions.
- Keep Section 4.2's baseline until the owner chooses another provider.
- Data loss and factory-PC outages concern the owner; never assume local hosting.
- General rules and owner memory live here; model assignments: [agent-models.md](agent-models.md).
- Never create `rules.md` or a second owner-memory file.

**2. Repo map**

- Workspaces and stack: `README.md`. Doc ownership: Section 5.
- Scratch: `demos/`, `design-compare/`, `apps/web/design-compare/`.
- Scratch is never a source of UI values, layout, code or business facts.
- `demos/pc-macos-sidebar.html` and `demos/mobile-ios-circle-sidebar.html` are scratch.
- Scratch filenames never authorize another platform or override design rules.

**2.1 Platforms**

- Skip iOS completely. Never build or scaffold it.
- Android-native source is Kotlin (`.kt`); never add Java (`.java`).
- Domain types: `packages/shared`. Shared client logic: `packages/app-core`.
- API business logic stays in server modules; never copy it into shell code.
- All shells configure `PlatformAdapter` through `apps/app/src/main/lib/platform.ts`.
- Host detection and shell-specific branches live only in that adapter file.
- Native host implementations expose capabilities; pages never detect platforms.

**2.2 Design language**

- Read `apps/app/design.md` before business-app UI edits; it owns UI values.
- Exact layout and density rules: `apps/app/design.md` Section 2.0.
- Use `apps/app/design.md` Section 4 recipes and Section 8 checks.
- Tokens: `apps/app/src/main/ui/globals.css`; components consume them.
- No component hex, `rgb()`, `oklch()` or Tailwind palette colors.
- Add missing values to the design doc within its ladders, then add shared tokens.
- No per-screen geometry overrides or one-off values. No approval needed.
- Website identity: `apps/web/design.md`.
- Owner-requested comparisons: `design-compare/<topic>-compare.html`.
- Show all variants together, real focus/hover states and light/dark toggle.
- List them in their README. Pending picks live only in `apps/app/backlog.md`.
- After a pick, apply the style; remove task-created comparison files and entries.
- Unrelated scratch cleanup follows Section 4.1.

**2.3 One bundle, two layouts**

- One React SPA in `apps/app`: web, Electron and the `apps/android` Capacitor WebView.
- Never build a second Android UI or business implementation.
- Every business feature, copy, motion and flow change reaches all shells.
- Share fields, data, sorting, copy, validation, navigation and confirmations.
- Presentation differs by form factor: `apps/app/design.md` Section 2.0.
- Read code and design rules, change the shared bundle, update owning docs.
- Native additions use the adapter and official `@capacitor/*` plugins when available.
- Report platform limits explicitly; never silently diverge.
- Verification: Section 2.4. Shell behavior: `spec.md` Section 5.1.

**2.4 Verification protocol**

- Code changes: typecheck the touched app after each coherent step; fix failures first.
- UI: run every viewport and theme in the owning design doc's checklist.
- Business changes: verify shared logic reaches every shell.
- Verification agent assignments: [agent-models.md](agent-models.md).
- Non-UI verification agents are optional; use fresh context and read-only review.
- For non-UI work without a verification agent, self-review `git diff` against the owning spec.
- Fix findings and review again; keep the required UI model assignment.
- Root gates: `bun run typecheck`, `bun run lint`, `bun run build`, `bun run format:check`.
- Changed files must pass `bunx prettier --check`; report unrelated formatting failures.
- Business-app code: `bun run build:electron` in `apps/app` verifies Electron compilation.
- Then `bunx tsc --noEmit` and `bunx cap sync android` in `apps/android`.
- Sync consumes the built renderer. CI assembles the signed APK.
- Device motion, camera, install and physical layout: report `owner-verified pending`.
- Docs-only: check links, rules, scope and formatting; validate edited tooling config.
- Never build, sync or run app commands that load secrets for a docs-only change.
- Reports follow Section 1.2: relevant files, actual checks, viewports and gaps only.

**3. Commands**

| Directory      | Command                                                | Purpose                                     |
| -------------- | ------------------------------------------------------ | ------------------------------------------- |
| Root           | `bun install`                                          | Install and refresh lockfile                |
| Root           | `bun run dev`                                          | All dev servers                             |
| Root           | `bun run dev:web` / `bun run dev:app`                  | Targeted dev server                         |
| Root           | `bun run build`                                        | Production build gate                       |
| Root           | `bun run build:web` / `bun run build:app`              | Targeted build                              |
| Root           | `bun run typecheck` / `bun run lint`                   | Type and lint gates                         |
| Root           | `bun run format:check`                                 | Formatting gate                             |
| Root           | `bun run format`                                       | Format repo; only when scope permits        |
| Root           | `bun run check:updates`                                | Registry drift before authorized commit     |
| Root           | `bun run prepare`                                      | Install Husky hooks                         |
| `apps/app`     | `bun run dev`                                          | Vite port 1420; API proxy port 3000         |
| `apps/app`     | `bun run dev:server`                                   | Workerd API port 3000                       |
| `apps/app`     | `bun run electron:dev`                                 | Electron with Vite                          |
| `apps/app`     | `bun run build`                                        | Renderer bundle                             |
| `apps/app`     | `bun run build:electron`                               | Main and preload bundles                    |
| `apps/app`     | `bun run electron:package`                             | Local installers                            |
| `apps/app`     | `bun run typecheck` / `bun run lint`                   | App, server and Electron checks             |
| `apps/app`     | `bun run db:generate` / `bun run db:migrate:local`     | Generate or apply local migrations          |
| `apps/app`     | `bun run icons`                                        | Generate app icons                          |
| `apps/web`     | `bun run dev`                                          | Vinext port 3000                            |
| `apps/web`     | `bun run build` / `bun run typecheck` / `bun run lint` | Website gates                               |
| `apps/android` | `bun run build:web:apk`                                | Renderer with APK API origin                |
| `apps/android` | `bun run build:web`                                    | Plain renderer build                        |
| `apps/android` | `bun run sync`                                         | APK renderer build and sync                 |
| `apps/android` | `bun run open`                                         | Android Studio                              |
| `apps/android` | `bun run build:apk`                                    | Sync and release Gradle build; SDK required |
| `apps/android` | `bun run typecheck` / `bun run lint`                   | Android shell checks                        |

- Website and API dev servers share a port; run separately when needed.
- Husky pre-commit: lint-staged; typecheck unless only Markdown or hook scripts changed.
- Validate changed hook scripts with `sh -n`. Pre-push: lint and build.
- Never bypass hooks with `--no-verify`.
- Before Turbo config edits, resolve installed `turbo` and read its bundled docs.

**4. Hard rules**

| Rule | Requirement                                                                                                                                  |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | Code is done when Section 2.4 gates pass and the feature works when run.                                                                     |
| 2    | No starter code, placeholders or shortcuts. Follow the owning spec.                                                                          |
| 3    | Business content and domain types live in `packages/shared` or content directories.                                                          |
| 4    | Latest stable majors. Only exceptions: exact Electron for builder hoisting, Drizzle v1 RC. Fix upgrade failures; never downgrade to escape.  |
| 5    | Newest owner instruction wins; otherwise shipped code defines implementation facts. Fix affected docs and report mismatches.                 |
| 6    | Remove dead code and comments your change creates or replaces; report unrelated stale files. Authority: Section 4.1.                         |
| 7    | Check official docs online for pricing, limits and versions before claims. Use available tools, never prescribed tool names.                 |
| 8    | Current state only. Delete obsolete in-scope references; keep history in git.                                                                |
| 9    | Before an authorized commit, run `bun run check:updates`; float safe versions with caret or tilde ranges and refresh with Bun. Pins: rule 4. |

**4.0.1 Updates and versioning**

- Agents never bump `version` or `minAppVersion` during ordinary work.
- A bump happens only in a commit or release the owner explicitly requests.
- For that authorized action, increment once: `0.41` to `0.42`; no skips or third part.
- No backward-compatible API paths or payloads for stale clients.
- A breaking release also raises `minAppVersion` to its installable release version.
- Breaking code without release authority: report the required floor change.
- Update-floor behavior: `apps/app/spec.md` Section 12.
- Sources and manifests: `apps/app/spec.md` Section 12. Release operations: `DEPLOY.md`.

**4.1 Decision authority**

- Section 0 controls startup and routing. Newest owner instruction wins other conflicts.
- Decide delegated choices and report `Chose:`. Recommendations are a pick, not a menu.
- Business gap: use the simplest reading consistent with `spec.md` Part 1.
- Write the rule in `spec.md`, build within scope, report `Assumed:`.
- Add the assumption to `backlog.md` Open decisions in the same change. Never block.
- Open owner decisions are not delegated choices; keep their existing baseline.
- `Audit` means investigate and report. `Fix` and `build` authorize the work.
- Requested edits authorize replacing relevant file contents.
- Delete dead code your change creates or replaces, within authorized scope.
- Report unrelated stale files; do not delete them.
- Explicitly requested deletion is authorized; do not ask again.
- Ask only for the unapproved actions listed below; otherwise decide and proceed.
- Spending money or adding a paid or third-party service.
- Deleting unrelated files/data or overwriting files outside the requested scope.
- Moving hosting, database or auth provider.
- Commit, push, amend and PR need an explicit request; never initiate them to finish.
- Ask about conflicting owner instructions only when the newest cannot resolve them.

**4.2 Free-forever and zero-lock-in policy**

- Cost requirement: $0 forever, including domains. Paid tiers need the owner's word.
- Surface paid dependencies or billable-usage exposure immediately; never enable them.
- Providers must be established and durable; no startups or niche vendors.
- Prefer SQLite exports, portable assets and ordinary environment configuration.
- Minimal upkeep; size for `spec.md` Part 1 Overview and years of history.
- Baseline: Cloudflare free allowance, Workers plus D1, free hostnames; no VM or Docker.
- One business database; no sharding, yearly split or archive-and-delete workaround.
- The website inquiry database is separate from stock; it is not a stock shard.
- Limits and overage exposure: `apps/app/spec.md` Section 11.
- D1 provisioning: `DEPLOY.md`. Baseline additions need the owner's word.

**5. Working agreement and doc ownership**

| File                  | Owns                                          |
| --------------------- | --------------------------------------------- |
| `AGENTS.md`           | Agent rules and owner memory                  |
| `agent-models.md`     | Model assignments and delegation instructions |
| `README.md`           | Workspace map and doc index                   |
| `apps/app/spec.md`    | Business contract and technical behavior      |
| `apps/app/design.md`  | Business-app UI values and screen recipes     |
| `apps/app/backlog.md` | Planned work and open decisions               |
| `apps/web/APP.md`     | Website routes, content, inquiry flow and SEO |
| `apps/web/design.md`  | Website UI values and identity                |
| `DEPLOY.md`           | Operations, CI, secrets setup and backups     |

- Finish each task before starting dependent work. Keep docs and behavior aligned.
- Never read, open, echo, copy or commit `.env*` or `.dev.vars` files.
- Never ask permission to inspect them. The owner sets values privately.
- This prohibition permits reading binding types and setup docs.

**6. Coding rules**

- Strict TypeScript: no `any` or non-null assertions; narrow `unknown` at boundaries.
- Derive UI types from shared domain, store and API types; never duplicate them.
- Zod on route bodies and queries; normalize identifiers before DB access.
- Rate-limit sends and claims; single-use OTPs use atomic compare-and-set and TTLs.
- Timing-safe secret checks; avoid revealing accounts through timing or copy.
- Secrets enter through environment bindings at use sites; no logs or fallbacks.
- Thin Hono routes: parse, call a module, shape JSON. Logic is module-owned.
- Drizzle query builder only; no concatenated SQL. Atomic D1 batches use sync `.run()` statements.
- Errors: `{ error: "snake_case_code" }`; copy in `packages/app-core/src/errors.ts`.
- Never send production stack traces to clients.
- Local React state stays local; cross-page state uses Zustand; derive values.
- Split routes with `React.lazy`. Handle every promise with inline error or toast.
- Network behavior: `spec.md` Section 9. Never add an offline queue.
- Caches: `spec.md` Section 13; each needs TTL, version or explicit wipe events.
- No service worker. Update behavior is owned by `spec.md` Section 5.3.
- UI, loading, motion and accessibility: the target's design doc.
- Kebab-case files, PascalCase components/types. Comments explain why.
- Prettier owns formatting. ESLint must pass; targeted disables need a reason.
