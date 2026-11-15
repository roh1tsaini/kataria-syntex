**AGENTS.md - kataria-syntex**

**0. Start of every session**

- Start work when the request is clear. Use repository context to resolve routine ambiguity.

| Request mentions                                    | Target                                |
| --------------------------------------------------- | ------------------------------------- |
| Business app, screens, API, auth, Electron, Android | `apps/app` plus `apps/android` parity |
| Public website, SEO, inquiries                      | `apps/web`                            |
| Docs or tooling                                     | Repo root                             |
| Unclear target                                      | `apps/app`                            |

- An explicit path or scope wins over the routing table.
- Use the routing table when no target is named. Clarify only if choosing incorrectly risks a significant mistake.
- When defaulting to `apps/app`, disclose the assumption if it affects the result.
- Business-app parity: Section 2.3. Only the owner can narrow shell scope.
- The owner has authorized implementing confirmed rebuild requirements while discussion continues. Build agreed authentication and clear stock/job-work/QC behavior; ask grouped MCQs only where an unresolved business rule blocks dependent work, and continue independent implementation. The rejected specification and unreviewed code remain inventory, not proof of intent or authority for unrelated features. Keep rules and Mermaid maps in `apps/app/spec.md`, and remaining decisions and implementation gaps in `apps/app/backlog.md`. No commit, deployment or live-data operation is authorized by this implementation request.

**1. Communication**

- Plain English in chat, UI, code and comments. No filler or marketing copy.
- UI explanations: name the action or problem and add context when useful.
- Never use the section-sign character. Write `Section 2.4` instead.
- Visual choices are delegated: choose and build under the owning design doc.
- Compare pages require an explicit owner request for options: Section 2.2.

**1.1 Doc rules**

- Keep documentation concise and easy to scan. Use bullets, paragraphs, tables or diagrams as appropriate.
- Keep each rebuild topic ADHD-friendly and complete: short points/paragraphs, explicit decisions and limits, and a readable Mermaid map beside its rules. Include every agreed detail; clearly distinguish open/deferred questions and verified current-code behavior from approved intent. Several focused maps are preferable to one crowded diagram.
- Use descriptive headings and the clearest format for each topic.
- Tag shell differences only: `Android:`, `Web:`, `Desktop:`.
- Phone and wide describe form factors, never shells.
- One fact, one owning file. Other docs link to it instead of repeating it.
- Text and Mermaid maps in the same owning file are paired views: update both together when a rule changes. Generated previews are views of that file, never a separate requirements source.
- Deliver business-app docs in the repo: `apps/app/spec.md` owns rules and Mermaid source; `apps/app/spec.html` is its generated offline viewer. After changing the confirmed reference, regenerate and check it using `README.md` Business-app documentation. T3 previews or temporary files never replace the repo deliverable.
- During requirements discovery, write the docs and Mermaid in the repo; do not publish T3 UI previews unless the owner explicitly requests one. Keep the existing repo viewer synchronized without turning discussion into app implementation.
- Merge small topics into the owning file. List new docs in `README.md`.
- Current state only. History belongs in git; plans and open items in `apps/app/backlog.md`.
- Distinguish verified numbers, estimates and assumptions. Never present estimates as measured facts.
- Business rules enter `apps/app/spec.md` before code. Gaps: Section 4.1.
- Update affected docs with the change. Remove obsolete references in scope.
- Owner-required behavior remains the contract when code differs; report the gap.

**1.2 Reply format**

- Communicate clearly, naturally and directly. Match response length to task complexity.
- Lead with the result or blocker, then explain important changes, decisions and reasoning.
- Report relevant files, checks actually run, uncertainties and remaining issues.
- Keep simple replies short; give complex work the detail needed to review it.
- Use paragraphs, bullets or tables when they improve readability.
- Avoid filler, needless repetition, rigid templates and unnecessary follow-up work.
- Ask concise questions only for significant ambiguity or required approval. Do not repeat answered questions.

**1.3 Owner memory**

- Rohit runs Kataria Syntex and is not a developer. Explain decisions plainly.
- Business: yarn trading and dyeing through job work; internal stock software.
- Business requirements belong in `apps/app/spec.md`; its existing contents require owner review under the rebuild checkpoint in Section 0.
- Fewer taps: short forms, smart defaults, remembered picks, no repeated fields.
- Separate phone and wide presentations: `apps/app/design.md` Section 2.0.
- Prefer app-owned UI with minimal component dependencies; implementation: `apps/app/design.md` Section 3.
- Phone navigation can follow iOS visual patterns; the iOS platform stays excluded.
- UI, UX, code structure, naming and tooling choices are delegated.
- Use grouped, numbered multiple-choice questions with a recommended option and a short tradeoff. Record confirmed answers; never treat a recommendation or silence as agreement. Note separate topics and ask their related questions in sequence without losing the active discussion.
- Keep staff sign-in simple under `apps/app/spec.md` Confirmed rebuild requirements. Do not introduce shared/personal device categories, Windows-profile requirements or repeat questions about the settled persistent sign-in policy.
- Delegate small, bounded tasks. For the current UI/UX work, use Terra agents at maximum thinking for coding. The general OpenCode choices are DeepSeek V4.1 Flash and Luna at maximum thinking. The owner reports a 200k OpenCode context window; keep briefs small. Antigravity Gemini 3.8 Flash is limited to UI design/review/testing and must never code; use its highest available thinking setting.
- Substantial forms and option-heavy tasks use dedicated pages on phone and wide layouts, with the confirmed Settings and date-control exceptions. Presentation, small-popup limits and consistent action placement are owned by `apps/app/design.md`; workflow and return behavior are owned by `apps/app/spec.md` Page workflows and small popups.
- Fix doc rules that cause stalling, start questions or poor UI.
- Machine: Windows 11, Node 24. Bun only; no pnpm, yarn or npm installs.
- Provider baseline: Section 4.2. Open operations and capacity questions: `apps/app/backlog.md`.
- Data loss and factory-PC outages concern the owner; never assume local hosting.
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
- Use `apps/app/design.md` Section 4 recipes and Section 5 checks.
- Tokens: `apps/app/src/main/ui/globals.css`; components consume them.
- No component hex, `rgb()`, `oklch()` or Tailwind palette colors.
- Prefer shared design tokens and reusable components; promote repeated values into shared tokens.
- Allow screen-specific values when needed for usability, responsiveness or visual quality. Keep the design doc aligned.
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

- Run checks appropriate to the change's scope and risk; typecheck and lint affected workspaces.
- Verify changed UI behavior in relevant viewports, themes and interaction states.
- For business changes, verify shared logic and behavior in affected shells.
- Review `git diff` against the owning spec and fix issues found.
- Run full root gates (`bun run typecheck`, `bun run lint`, `bun run build`, `bun run format:check`) for releases or broad changes.
- Check changed-file formatting with `bunx prettier --check`; report unrelated failures.
- Run Electron and Android build checks when those shells are affected or during release verification.
- Sync Android only after building its renderer. CI assembles the signed APK.
- Device motion, camera, install and physical layout: report `owner-verified pending`.
- Docs-only: check links, rules, scope and formatting; validate edited tooling config.
- Never build, sync or run app commands that load secrets for a docs-only change.
- Reports follow Section 1.2: relevant files, actual checks, viewports and gaps only.

**3. Commands**

| Directory      | Command                                                | Purpose                                       |
| -------------- | ------------------------------------------------------ | --------------------------------------------- |
| Root           | `bun install`                                          | Install and refresh lockfile                  |
| Root           | `bun run dev`                                          | All dev servers                               |
| Root           | `bun run dev:web` / `bun run dev:app`                  | Targeted dev server                           |
| Root           | `bun run dev:demo`                                     | Local app UI demo without sign-in             |
| Root           | `bun run build`                                        | Production build gate                         |
| Root           | `bun run build:web` / `bun run build:app`              | Targeted build                                |
| Root           | `bun run typecheck` / `bun run lint`                   | Type and lint gates                           |
| Root           | `bun run test` / `bun run test:coverage`               | Business-app unit, API and database contracts |
| Root           | `bun run test:e2e` / `bun run test:all`                | Browser suite / all business-app tests        |
| Root           | `bun run format:check`                                 | Formatting gate                               |
| Root           | `bun run format`                                       | Format repo; only when scope permits          |
| Root           | `bun run check:updates`                                | Check for package updates when requested      |
| Root           | `bun run prepare`                                      | Install Husky hooks                           |
| `apps/app`     | `bun run dev`                                          | Vite port 1420; API proxy port 3000           |
| `apps/app`     | `bun run dev:demo`                                     | Sample-data UI demo, port 1421                |
| `apps/app`     | `bun run dev:server`                                   | Workerd API port 3000                         |
| `apps/app`     | `bun run electron:dev`                                 | Electron with Vite                            |
| `apps/app`     | `bun run build`                                        | Renderer bundle                               |
| `apps/app`     | `bun run build:electron`                               | Main and preload bundles                      |
| `apps/app`     | `bun run electron:package`                             | Local installers                              |
| `apps/app`     | `bun run typecheck` / `bun run lint`                   | App, server and Electron checks               |
| `apps/app`     | `bun run db:generate` / `bun run db:migrate`           | Generate or apply TiDB migrations             |
| `apps/app`     | `bun run test:db`                                      | Database and auth driver contract tests       |
| `apps/app`     | `bun run test:ui` / `bun run test:e2e`                 | Browser journeys and UI regression checks     |
| `apps/app`     | `bun run icons`                                        | Generate app icons                            |
| `apps/web`     | `bun run dev`                                          | Vinext port 3000                              |
| `apps/web`     | `bun run build` / `bun run typecheck` / `bun run lint` | Website gates                                 |
| `apps/android` | `bun run build:web:apk`                                | Renderer with APK API origin                  |
| `apps/android` | `bun run build:web`                                    | Plain renderer build                          |
| `apps/android` | `bun run sync`                                         | APK renderer build and sync                   |
| `apps/android` | `bun run open`                                         | Android Studio                                |
| `apps/android` | `bun run build:apk`                                    | Sync and release Gradle build; SDK required   |
| `apps/android` | `bun run typecheck` / `bun run lint`                   | Android shell checks                          |

- Website and API dev servers share a port; run separately when needed.
- Husky pre-commit: lint-staged; typecheck unless only Markdown or hook scripts changed.
- Validate changed hook scripts with `sh -n`. Pre-push: unit/API/database tests, lint and build; stop on the first failure.
- Never bypass hooks with `--no-verify`.
- Before Turbo config edits, resolve installed `turbo` and read its bundled docs.

**4. Hard rules**

| Rule | Requirement                                                                                                                                           |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | Code is done when Section 2.4 gates pass and the feature works when run.                                                                              |
| 2    | No starter code, placeholders or shortcuts. Follow the owning spec.                                                                                   |
| 3    | Business content and domain types live in `packages/shared` or content directories.                                                                   |
| 4    | Prefer maintained stable dependency versions compatible with the project. Upgrade deliberately; avoid unrelated upgrades and verify breaking changes. |
| 5    | Newest owner instruction wins; otherwise shipped code defines implementation facts. Fix affected docs and report mismatches.                          |
| 6    | Remove dead code and comments your change creates or replaces; report unrelated stale files. Authority: Section 4.1.                                  |
| 7    | Check official docs online for pricing, limits and versions before claims. Use available tools, never prescribed tool names.                          |
| 8    | Current state only. Delete obsolete in-scope references; keep history in git.                                                                         |

**4.0.1 Updates and versioning**

- Agents never bump `version` or `minAppVersion` during ordinary work.
- A bump happens only in a commit or release the owner explicitly requests.
- For that authorized action, increment once: `0.41` to `0.42`; no skips or third part.
- This pre-production business-app rebuild has no backward-compatibility requirement. Remove obsolete compatibility code as part of the agreed implementation, after the discussion checkpoint; do not retain it for old clients or test data. Future releases with real deployed clients must plan compatibility deliberately.
- A breaking release also raises `minAppVersion` to its installable release version.
- Breaking code without release authority: report the required floor change.
- Update-floor behavior: `apps/app/spec.md` Section 12.
- Sources and manifests: `apps/app/spec.md` Section 12. Release operations: `DEPLOY.md`.

**4.1 Decision authority**

- Section 0 controls startup and routing. Newest owner instruction wins other conflicts.
- Decide delegated choices and report `Chose:`. Recommendations are a pick, not a menu.
- For business gaps, use the simplest reading consistent with `spec.md` Part 1 when safe.
- Record material assumptions in `spec.md` and `backlog.md` Open decisions; explain them in the result.
- Clarify gaps that risk a significant mistake; continue independent work where possible.
- Open owner decisions are not delegated choices; keep their existing baseline.
- `Audit` means investigate and report. `Fix` and `build` authorize the work.
- Make targeted edits and preserve unrelated changes.
- Delete dead code your change creates or replaces, within authorized scope.
- Report unrelated stale files; do not delete them.
- Explicitly requested deletion is authorized; do not ask again.
- Ask for approval for the actions below, or clarify when missing details risk a significant mistake. Otherwise decide and proceed.
- Spending money or adding a paid or third-party service.
- Deleting unrelated files/data or overwriting files outside the requested scope.
- Moving hosting, database or auth provider.
- Commit, push, amend and PR need an explicit request; never initiate them to finish.
- Ask about conflicting owner instructions only when the newest cannot resolve them.

**4.2 Free-forever and zero-lock-in policy**

- Hard budget: $0 upfront and $0 ongoing, including domains. Use free hostnames and services requiring no payment or billing setup.
- Never enable paid tiers, billable usage or overages. Report cost risks and find a $0 option; changing the budget requires owner approval.
- Providers must be established and durable; no startups or niche vendors.
- Prefer portable SQL exports, portable assets and ordinary environment configuration.
- Minimal upkeep; size for `spec.md` Part 1 Overview and years of history.
- Baseline: Cloudflare Workers and free hostnames; TiDB Cloud Starter Free for the business database; D1 for website inquiries. No VM or Docker.
- One business database; no sharding, yearly split or archive-and-delete workaround.
- The website inquiry database is separate from stock; it is not a stock shard.
- Limits and overage exposure: `apps/app/spec.md` Section 11.
- Database provisioning and secrets: `DEPLOY.md`. Baseline additions need the owner's word.

**5. Working agreement and doc ownership**

| File                  | Owns                                          |
| --------------------- | --------------------------------------------- |
| `AGENTS.md`           | Agent rules and owner memory                  |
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
- Drizzle query builder only; no concatenated SQL. Business transactions use the transaction handle with sequential awaited queries; never execute parallel queries inside a TiDB HTTP transaction.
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
