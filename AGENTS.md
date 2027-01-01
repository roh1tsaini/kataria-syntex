# AGENTS.md - kataria-syntex

## 0. Start of every session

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
- Business-app parity: Section 2.3. Only Rohit can narrow shell scope.
- Implement confirmed rebuild requirements while discussion continues. Ask grouped multiple-choice questions only where an unresolved business rule blocks dependent work, and keep independent work moving. Unreviewed code is inventory, not proof of intent. Keep rules and Mermaid maps in `apps/app/spec.md`, and remaining decisions and implementation gaps in `apps/app/backlog.md`.
- `apps/app/old-spec.md` is dead: never follow it, never edit it, never write to it.
- `apps/app/spec.md` is the only current spec. Only rules Rohit has explicitly confirmed go there, never assumptions or recommendations.

## 1. Communication

- Plain English in chat, UI, code and comments. No filler or marketing copy.
- UI explanations: name the action or problem and add context when useful.
- Never use the section-sign character. Write `Section 2.4` instead.
- Never write the em dash (U+2014) anywhere in the repository: code, comments, UI copy, documents, scripts and workflows. A comma, a colon, brackets or a new sentence replaces it.
- Visual choices are delegated: choose and build under the owning design doc.

### 1.1 Documentation

**Do**

- Keep documentation concise and easy to scan: short paragraphs, bullets, tables or diagrams, descriptive headings, and the clearest format for each topic.
- Keep each topic ADHD-friendly and complete: short points, explicit decisions and limits, and a readable Mermaid map beside its rules. Include every agreed detail, and distinguish open or deferred questions from verified current behavior. Several focused maps beat one crowded diagram.
- Write plain English Rohit can read. Avoid developer shorthand in business prose (write "at least", "characters", "operation references", not `>=`, `chars` or `op refs`); exact code identifiers in backticks are fine.
- Use real Markdown headings (`##`, `###`), never bold text, for any section that may be linked. Before renaming or removing a heading, search the repo for links to it and update them.
- Tag shell differences only: `Android:`, `Web:`, `Desktop:`. Phone and wide describe form factors, never shells.
- One fact, one owning file: check Section 5 for the owner and link to it instead of copying. State each number or limit once, in its owning section, and state shared rules once and point to them.
- Verify every named token, file path, command, environment binding, table, migration and value against the code before writing it.
- Check that relative links and `#anchors` resolve before finishing docs.
- Keep text and Mermaid maps in the same owning file as paired views: each map stays inside the topic it illustrates, and both update together when a rule changes. Generated previews are views of that file, never a separate requirements source.
- Deliver business-app docs in the repo: `apps/app/spec.md` owns rules and Mermaid maps, written directly in Markdown. Never add a generated HTML copy; T3 previews or temporary files never replace the repo deliverable.
- Merge small topics into the owning file, and list new docs in `README.md`.
- Describe the present state of the app only; app-development history belongs in git, and plans and open items in `apps/app/backlog.md`. Legitimate dated content stays: business dates, order and document history, audit-trail events, migrations, and provider evidence with its source and verification date.
- Keep `apps/app/backlog.md` current: when Rohit answers a question, record the rule in `apps/app/spec.md` and remove the question from `apps/app/backlog.md` in the same change; when work ships, remove the finished task.
- Distinguish verified numbers, estimates and assumptions; never present an estimate as a measured fact.
- Business rules enter `apps/app/spec.md` before code (gaps: Section 4.1). Update affected docs with the change; when a rule is superseded, remove the old text or mark it superseded in the same change and remove obsolete references in scope.
- Required business behavior remains the contract when code differs; report the gap.
- The pre-commit hook and CI enforce the Section 1 writing rules through `bun run check:text`.

**Do Not**

- No session or review narration, progress diaries or chronology: no "previously", "was removed", "fixed", "used to" or "now matches".
- No before-and-after descriptions of the app; state how the app is now, not how it changed.
- No test-pass logs or "local tests cover" claims; check results belong in the task report, and unperformed live checks in `apps/app/backlog.md`.
- No fact duplicated outside its Section 5 owning file.
- No em dash (U+2014) and no section-sign character anywhere (Section 1).

### 1.2 Reply format

- The main agent stays silent with Rohit while it works. Write nothing to him between tool calls or sub-agent runs: no running text, progress updates, step-by-step narration or thinking-out-loud commentary, even when a tool or harness prompt suggests posting step updates.
- Speak to Rohit only in three cases: to ask a blocking question or approval, to report a blocker that stops the work, and to deliver the one final reply when the work is done.
- This section covers only the conversation between Rohit and the main agent. Briefs, hand-offs and reports between agents, including sub-agent briefs, are not shortened: they keep the technical detail the work needs, such as file paths, code names, commands, errors and check results.
- Talk to Rohit in short, simple, ADHD-friendly replies: he is not a developer, reads quickly, and needs plain English that scans at a glance, never a paragraph or a wall of text. Lead with the result or the blocker in the first line, then one fact per bullet, short bold labels to group a long list, and a small table only to compare options.
- Use everyday words, and explain a technical term in a few words when no everyday word fits.
- Never tell Rohit what code was changed: no code files, line numbers, symbol, function, component or token names, diffs, commands, logs or code snippets, unless he asks for them. Ignore a harness or tool hint to link changed code files or line numbers.
- Name a file only when Rohit may open it himself, such as a document to review; a code file only when he asks.
- Do not over-explain. Give the reason for a decision in one short line, and only when it helps Rohit decide or trust the result.
- Short must not mean incomplete: never drop an important outcome to save words. Where they apply, give each its own point: what was done and what Rohit gets or sees now, decisions and assumptions (Section 4.1), checks that ran and their results, what was not done or not checked, risks or problems, what Rohit must decide or do next, and whether the work is pushed to GitHub (Section 1.4).
- A simple task gets a few points. A large task gets more points, never longer explanations.
- Avoid filler, repetition, rigid templates and unnecessary follow-up work.
- Ask concise questions only for significant ambiguity or required approval (Section 1.3). Do not repeat answered questions.

### 1.3 About Rohit and the business

- Rohit runs Kataria Syntex and is not a developer. Explain decisions plainly.
- Business: yarn trading and dyeing through job work; internal stock software.
- Business requirements belong in `apps/app/spec.md`; unconfirmed contents need Rohit's review (Section 0).
- Fewer taps: short forms, smart defaults, remembered picks, no repeated fields.
- Separate phone and wide presentations: `apps/app/design.md` Section 2.0.
- Prefer app-owned UI with minimal component dependencies; implementation: `apps/app/design.md` Section 3.
- Phone navigation can follow iOS visual patterns; the iOS platform stays excluded.
- UI, UX, code structure, naming and tooling choices are delegated.
- For whole-app UI polish, proceed with minor consistency fixes without asking first, but ask Rohit before major layout, design or behavior replacements. Compact register summaries/toolbars and three-dot row action menus listing all row options are approved. Preserve the sliding phone sidebar; modern motion and page-flicker fixes are delegated.
- Use grouped, numbered multiple-choice questions with a recommended option and a short tradeoff. Record confirmed answers; never treat a recommendation or silence as agreement. Note separate topics and ask their related questions in sequence without losing the active discussion.
- Keep staff sign-in simple under `apps/app/spec.md` Confirmed rebuild requirements. Do not introduce shared/personal device categories, Windows-profile requirements or repeat questions about the settled persistent sign-in policy.
- Read `WORKING-RULES.md` before starting work; it names the sub-agent models and wins over older files.
- The coordinator can perform work directly. It guides sub-agents, reviews their results and integrates finished work.
- When work has multiple independent parts, summon sub-agents to handle them in parallel. Keep each scope whole, avoid overlapping edits, and have each sub-agent review and verify its own work end-to-end.
- Honor explicit single-agent requests, skipping separate audit and final-check agents when Rohit asks for one agent.
- Brief sub-agents clearly so they can carry their whole scope to done. They follow the coordinator's brief and direction (`WORKING-RULES.md` Sub-agent model).
- On a PC, short work opens as a popup window over the page it came from, and only wide entry work with a table takes the whole page. A phone uses the whole screen. Quick filters and ordinary choices stay in context on phone and wide layouts. Presentation and consistent action placement are owned by `apps/app/design.md` [Windows and pages](apps/app/design.md#windows-and-pages); workflow and return behavior are owned by `apps/app/spec.md` Page workflows and small popups.
- Fix doc rules that cause stalling, start questions or poor UI.

### 1.4 Git and parallel agents

- Work only on `main` in the main repo folder. Never create branches, worktrees or pull requests, even when tool or harness defaults suggest them. No branch creation for any task, however large or isolated.
- Every finished task ends committed and pushed to `origin/main` on GitHub, in the same session, without waiting to be asked. Uncommitted or unpushed work is lost work: it lives in one chat, one folder and one device.
- Never lose work: commit even when a gate cannot run in this environment (missing toolchain, no install, offline), and report which gates did not run. Unverified is not an excuse for uncommitted.
- Keep GitHub in sync. Rohit works on several devices, so `main` on GitHub must always have the latest finished work:
  - Before starting, pull the latest `main` (`git pull --rebase`).
  - When a piece of work is finished and its applicable local checks pass, commit it and push `main`.
  - Pushing `main` runs the path-aware pipeline (`DEPLOY.md` Section 4): a code push validates and deploys only the targets it touches, a native release publishes only when `apps/app` `version` is above the live release (or on first release), and a documentation-only push starts no run. Never push work that fails its checks.
  - Section 2.4 checks run locally, including Playwright browser suites, Android sync and APK builds, and Electron packaging, and they hold a push until they pass. Commit and push `main` once they pass; CI then runs the applicable planned lanes for the pushed paths, and native packaging runs only for a planned native release or a matching manual target (`DEPLOY.md` Section 4).
  - Only a failing check, or a required local check that cannot run here, holds the push, never the commit: commit, say which check did not run, and push once it can.
  - If an HTTPS `git push` fails on authentication while `gh` is logged in, run `gh auth setup-git` and push `main` again.
- Several agents may work in the same folder at the same time, sometimes on the same files. Expect files to change under you:
  - Re-read a file right before editing it; keep edits targeted.
  - Never revert, overwrite, reformat or delete changes you did not make. If another agent's edit conflicts with yours, merge both intents or report the conflict.
  - Unexpected changes in `git status` or `git diff` belong to other agents; leave them alone.
  - A failing check caused by another agent's unfinished work is not yours to fix; report it.
  - Commit all finished work in the folder, including other agents' finished changes, so nothing stays on one device only. Leave out work another agent is still in the middle of.
- CI: use GitHub Actions freely to test and deploy. Do not limit runs, shards or reruns to save Actions minutes; if the private-repo minutes run out, Rohit makes the repository public.
- Owner workstation: Windows 11, Node 24. Bun only; no pnpm, yarn or npm installs.
- Agent VM: a small Linux VM with one core and tight free disk. Install only what the task in hand needs, use tools already present, and never add a second toolchain or a package cache to keep around. Clear temporary downloads and build output when a task ends, keep the Playwright browser between browser runs, and ask before any download over 1 GB.
- Provider baseline: Section 4.2. Open operations and capacity questions: `apps/app/backlog.md`.
- Data loss and factory-PC outages matter most; never assume local hosting.
- Never create `rules.md` or a second memory file.

## 2. Repo map

- Workspaces and stack: `README.md`. Doc ownership: Section 5.
- Scratch: `design-compare/`, `apps/web/design-compare/`.
- Scratch is never a source of UI values, layout, code or business facts.
- Scratch filenames never authorize another platform or override design rules.

### 2.1 Platforms

- Skip iOS completely. Never build or scaffold it.
- Android-native source is Kotlin (`.kt`); never add Java (`.java`).
- Domain types: `packages/shared`. Shared client logic: `packages/app-core`.
- API business logic stays in server modules; never copy it into shell code.
- All shells configure `PlatformAdapter` through `apps/app/src/main/lib/platform.ts` plus its adapter-owned satellites `lib/platform-android.ts`, `lib/platform-download.ts`, `lib/platform-pdf.ts` and `lib/platform-whatsapp.ts`.
- Host detection lives in `platform.ts` and those satellites; pages import capabilities and never call `detectHost`.
- Native host implementations expose capabilities; pages never detect platforms.

### 2.2 Design language

- Read `apps/app/design.md` before business-app UI edits; it owns UI values.
- Exact layout and density rules: `apps/app/design.md` Section 2.0.
- Use `apps/app/design.md` Section 4 recipes and Section 5 checks.
- Tokens: `apps/app/src/main/ui/globals.css`; components consume them.
- No component hex, `rgb()`, `oklch()` or Tailwind palette colors.
- Prefer shared design tokens and reusable components; promote repeated values into shared tokens.
- A targeted UI request ("change X into Y") keeps the whole app consistent: reuse the shared design tokens, radii, sizing, motion curves, animations and speeds from `apps/app/design.md` and follow the sibling patterns, never a one-off exception or a diverging style.
- Registers, tables and lists print no bottom total line: the count line above the rows owns the total, and `apps/app/design.md` Section 4 **Register loading** owns the end band and scroll anchor rules.
- Allow screen-specific values when needed for usability, responsiveness or visual quality. Keep the design doc aligned.
- Website identity: `apps/web/design.md`.
- Requested comparisons: `design-compare/<topic>-compare.html`.
- Show all variants together, real focus/hover states and light/dark toggle.
- List them in their README. Pending picks live only in `apps/app/backlog.md`.
- After a pick, apply the style; remove task-created comparison files and entries.
- Unrelated scratch cleanup follows Section 4.1.

### 2.3 One bundle, two layouts

- One React SPA in `apps/app`: web, Electron and the `apps/android` Capacitor WebView.
- Never build a second Android UI or business implementation.
- Every business feature, copy, motion and flow change reaches all shells.
- Share fields, data, sorting, copy, validation, navigation and confirmations.
- Presentation differs by form factor: `apps/app/design.md` Section 2.0.
- Read code and design rules, change the shared bundle, update owning docs.
- Native additions use the adapter and official `@capacitor/*` plugins when available.
- Report platform limits explicitly; never silently diverge.
- Verification: Section 2.4. Shell behavior: `spec.md` Section 5.1.

### 2.4 Verification protocol

- Run checks appropriate to the change's scope and risk; typecheck and lint affected workspaces.
- Every agent that makes a change must verify the real result itself against the user request and the owning specification before reporting done. Do not rely on assumptions, earlier reports or static checks alone.
- For UI, layout, spacing, navigation or visual fixes, render the changed screen in a real browser at both phone and wide widths, in both light and dark themes. Inspect the actual rendered output and screenshots, including spacing above and below, overflow, clipping and interactive states. Confirm the symptom is genuinely gone on every affected screen app-wide.
- If self-verification finds any mismatch, partial fix or regression, fix it immediately and re-verify before reporting done.
- For business changes, verify shared logic and behavior in affected shells.
- Review `git diff` against the owning spec and fix issues found.
- Run full root gates (`bun run typecheck`, `bun run lint`, `bun run build`, `bun run format:check`) for releases or broad changes.
- Run builds, browser tests and other heavy checks locally whenever the change needs them, alongside sub-agents.
- Check changed-file formatting with `bunx prettier --check`; report unrelated failures.
- Android sync and APK builds (`apps/android`), Electron packaging (`electron:package`), and the Playwright browser suites (`bun run test:e2e` and `bun run test:all` at the root) run locally on this machine. Install the Playwright Chromium browser, Android SDK and Electron packaging tools a run needs, and report anything that cannot run here.
- When Electron or Android shells are affected, run local `typecheck`, `lint`, `apps/app` `build:electron` (for Electron main and preload bundles), packaging, Android sync and APK assembly, and the Playwright browser tests for those shells.
- Device motion, camera, install and physical layout: report `user-verified pending`.
- Docs-only: check formatting, scope and edited tooling config, and verify that:
  - Relative links and `#anchors` resolve.
  - Named tokens, paths, commands, bindings, tables and values match the code.
  - No fact is duplicated outside its Section 5 owning file.
  - `apps/app/backlog.md` has no answered questions or finished tasks for the topic.
  - No section-sign character appears in changed docs.
- Never build, sync or run app commands that load secrets for a docs-only change.
- Reports follow Section 1.2: actual checks, viewports and gaps only.

## 3. Commands

| Directory      | Command                                                                 | Purpose                                          |
| -------------- | ----------------------------------------------------------------------- | ------------------------------------------------ |
| Root           | `bun install`                                                           | Install and refresh lockfile                     |
| Root           | `bun run dev`                                                           | All dev servers                                  |
| Root           | `bun run dev:web` / `bun run dev:app`                                   | Targeted dev server                              |
| Root           | `bun run dev:mode`                                                      | Local blank Dev mode without sign-in             |
| Root           | `bun run build`                                                         | Production build gate                            |
| Root           | `bun run build:web` / `bun run build:app`                               | Targeted build                                   |
| Root           | `bun run typecheck` / `bun run lint`                                    | Type and lint gates                              |
| Root           | `bun run test` / `bun run test:coverage`                                | Every workspace suite / app unit, API, coverage  |
| Root           | `bun run test:e2e` / `bun run test:all`                                 | Browser suite / all tests                        |
| Root           | `bun run format:check`                                                  | Formatting gate                                  |
| Root           | `bun run format`                                                        | Format repo; only when scope permits             |
| Root           | `bun run check:text`                                                    | Em-dash guard on tracked files (rule: Section 1) |
| Root           | `bun run check:updates`                                                 | Check for package updates when requested         |
| Root           | `bun run prepare`                                                       | Install Husky hooks                              |
| `apps/app`     | `bun run dev`                                                           | Vite port 1420; API proxy port 3000              |
| `apps/app`     | `bun run dev:mode`                                                      | Blank local Dev mode, port 1421                  |
| `apps/app`     | `bun run dev:server`                                                    | Workerd API port 3000                            |
| `apps/app`     | `bun run electron:dev`                                                  | Electron with Vite                               |
| `apps/app`     | `bun run electron:dev-mode`                                             | Electron with blank local Dev mode, no sign-in   |
| `apps/app`     | `bun run build`                                                         | Renderer bundle                                  |
| `apps/app`     | `bun run build:electron`                                                | Main and preload bundles                         |
| `apps/app`     | `bun run electron:package`                                              | Desktop installers                               |
| `apps/app`     | `bun run typecheck` / `bun run lint`                                    | App, server and Electron checks                  |
| `apps/app`     | `bun run db:generate` / `bun run db:migrate`                            | Generate or apply TiDB migrations                |
| `apps/app`     | `bun run test:db`                                                       | Database and auth driver contract tests          |
| `apps/app`     | `bun run test:e2e`                                                      | Playwright UI and E2E checks                     |
| `apps/app`     | `bun run icons`                                                         | Generate app icons                               |
| `apps/web`     | `bun run dev` / `bun run preview`                                       | Next.js dev port 3000 / Wrangler Worker preview  |
| `apps/web`     | `bun run build` / `bun run typecheck` / `bun run lint` / `bun run test` | Website static export, gates and tests           |
| `apps/android` | `bun run build:web:apk`                                                 | Renderer with APK API origin                     |
| `apps/android` | `bun run build:web`                                                     | Plain renderer build                             |
| `apps/android` | `bun run sync`                                                          | APK renderer build and sync                      |
| `apps/android` | `bun run open`                                                          | Android Studio                                   |
| `apps/android` | `bun run build:apk`                                                     | Sync and release Gradle APK build                |
| `apps/android` | `bun run typecheck` / `bun run lint`                                    | Android shell checks                             |

- Website and API dev servers share a port; run separately when needed.
- Husky pre-commit: the Section 1 text guard (`bun run check:text`), lint-staged; typecheck unless only Markdown or hook scripts changed.
- Validate changed hook scripts with `sh -n`. Pre-push: every workspace suite (`turbo test`, after each workspace build), lint and build; stop on the first failure.
- Never bypass hooks with `--no-verify`.
- Before Turbo config edits, resolve installed `turbo` and read its bundled docs.

## 4. Hard rules

| Rule | Requirement                                                                                                                                           |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | Code is done only when the Section 2.4 gates pass and the feature works when run.                                                                     |
| 2    | No starter code, placeholders or shortcuts. Follow the owning spec.                                                                                   |
| 3    | Business content and domain types live in `packages/shared` or content directories.                                                                   |
| 4    | Prefer maintained stable dependency versions compatible with the project. Upgrade deliberately; avoid unrelated upgrades and verify breaking changes. |
| 5    | Newest user instruction wins; otherwise shipped code defines implementation facts. Fix affected docs and report mismatches.                           |
| 6    | Remove dead code and comments your change creates or replaces; report unrelated stale files. Authority: Section 4.1.                                  |
| 7    | Check official docs online for pricing, limits and versions before claims. Use available tools, never prescribed tool names.                          |
| 8    | Documentation follows the Section 1.1 standard.                                                                                                       |
| 9    | Commit and push finished work per Section 1.4.                                                                                                        |

### 4.0.1 Updates and versioning

- Every finished update to the business app (`apps/app`, the shared app code in `packages`, or `apps/android`) increments `version` in `apps/app/package.json` once for that update: the last number goes up by one and counts as a whole number (`2.5` to `2.6`, `2.9` to `2.10`, `2.10` to `2.11`). Two numeric parts, no leading zero (`2.05`), no skips and no third part. The first number changes only when Rohit asks. Commit and push per Section 1.4.
- Docs-only changes do not bump `version`. Test-only and CI-only changes do not either.
- Never edit `minNativeVersionCode` or `apps/android/native-lock.json` by hand; the pre-commit hook owns them (`DEPLOY.md` Releases).
- This pre-production business-app rebuild has no backward-compatibility requirement. Remove obsolete compatibility code as part of the agreed implementation, after the discussion checkpoint; do not retain it for old clients or test data. Future releases with real deployed clients must plan compatibility deliberately.
- `minAppVersion` rises only for a breaking release, to that release's installable version; this rebuild stays pre-production until live clients exist.
- Breaking code without release authority: report the required floor change.
- Update-floor behavior: `apps/app/spec.md` Section 12.
- Sources and manifests: `apps/app/spec.md` Section 12. Release operations: `DEPLOY.md`.

### 4.1 Decision authority

- Section 0 controls startup and routing. Newest user instruction wins other conflicts.
- Decide delegated choices and report `Chose:`. Recommendations are a pick, not a menu.
- For business gaps, use the simplest reading consistent with `spec.md` Part 1 when safe.
- Record material assumptions in `spec.md` and `backlog.md` Open decisions; explain them in the result.
- Clarify gaps that risk a significant mistake; continue independent work where possible.
- Open business decisions are not delegated choices; keep their existing baseline.
- `Audit` means investigate and report. `Fix` and `build` authorize the work.
- Make targeted edits and preserve unrelated changes.
- Delete dead code your change creates or replaces, within authorized scope.
- Flag unrelated stale files to Rohit in plain words without naming code paths unless he asks (Section 1.2); do not delete them.
- Explicitly requested deletion is authorized; do not ask again.
- Ask for approval for the actions below, or clarify when missing details risk a significant mistake. Otherwise decide and proceed.
- Spending money or adding a paid or third-party service.
- Deleting unrelated files/data or overwriting files outside the requested scope.
- Moving hosting, database or auth provider.
- Amending or rewriting pushed commits needs an explicit request. Commit and push finished work under Section 1.4.
- Ask about conflicting user instructions only when the newest cannot resolve them.

### 4.2 Free-forever and zero-lock-in policy

- Hard budget: $0 upfront and $0 ongoing, including domains. Use free hostnames and services requiring no payment or billing setup.
- Never enable paid tiers, billable usage or overages. Report cost risks and find a $0 option; changing the budget requires Rohit's approval.
- Providers must be established and durable; no startups or niche vendors.
- Prefer portable SQL exports, portable assets and ordinary environment configuration.
- Minimal upkeep; size for `spec.md` Part 1 Overview and years of history.
- Baseline: Cloudflare Workers and free hostnames; TiDB Cloud Starter Free for the business database; D1 for website inquiries. No VM or Docker.
- One business database; no sharding, yearly split or archive-and-delete workaround.
- The website inquiry database is separate from stock; it is not a stock shard.
- Published allowance values: `apps/app/spec.md` Section 11. Exposure analysis: `SECURITY-REVIEW.md`.
- Database provisioning and secrets: `DEPLOY.md`. Baseline additions need Rohit's approval.

## 5. Working agreement and doc ownership

| File                         | Owns                                                                             |
| ---------------------------- | -------------------------------------------------------------------------------- |
| `AGENTS.md`                  | Agent rules and business context                                                 |
| `WORKING-RULES.md`           | Current working rules and sub-agent models                                       |
| `README.md`                  | Workspace map and doc index                                                      |
| `SECURITY-REVIEW.md`         | Security controls, exposure analysis, residual risks and accepted tradeoffs      |
| `SECURITY-DEPENDENCIES.md`   | Lockfile advisory inventory and runtime applicability                            |
| `apps/app/spec.md`           | Business contract and technical behavior                                         |
| `apps/app/design.md`         | Business-app UI values and screen recipes                                        |
| `apps/app/state-machines.md` | App state machines, invariants, transition tables and concurrency/retry findings |
| `apps/app/backlog.md`        | Planned work and open decisions                                                  |
| `ASSUMPTIONS.md`             | Unresolved decisions awaiting Rohit's review                                     |
| `apps/web/APP.md`            | Website routes, content, inquiry flow and SEO                                    |
| `apps/web/design.md`         | Website UI values and identity                                                   |
| `design-compare/README.md`   | Scratch identity, visiting-card and print galleries                              |
| `DEPLOY.md`                  | Operations, CI, secrets setup and backups                                        |

- Finish each task before starting dependent work. Keep docs and behavior aligned.
- Never read, open, echo, copy or commit `.env*` or `.dev.vars` files.
- Never ask permission to inspect them. Rohit sets values privately.
- This prohibition permits reading binding types and setup docs.

## 6. Coding rules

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

### 6.1 Performance rules

- Imports: the business app and the API import `@kataria-syntex/shared` code by subpath (`@kataria-syntex/shared/orders`), never the root barrel; the business app imports `@kataria-syntex/app-core` the same way. Import Zod by name (`object`, `string`, `enum as zEnum`), never the `z` namespace, so unused schema helpers tree-shake. ESLint enforces both.
- `packages/shared`: Keep `"sideEffects": false` accurate. Put client-used pure helpers and constants in Zod-free modules separate from top-level schemas so unused schemas tree-shake from app and website bundles.
- Business app boot, first paint: the base-ui and floating-ui modules the first paint reaches ride inside `shell-shared`; the overlay families (`vendor-overlay-dialog`, `vendor-overlay-drawer`, `vendor-overlay-select`, `vendor-overlay-menu`), their catch-all `vendor-ui-overlays`, `ui-form-fields`, `shell-motion`, `ui-forms`, `vendor-zod` and the `register-queries` group stay off the sign-in first paint (the shell may still statically reach the drawer family and the form-fields chunk); `vendor-data` holds queries and Zustand only, never a virtualizer.
- Business app boot, `shell-shared` scope: `shell-shared` (priority 30, so its eager modules claim their dependencies before the field groups) carries the boot core only, and `keyboard-inset` stays in it. The Android installer and download-target detection live in the adapter-owned lazy modules `lib/platform-android.ts` and `lib/platform-download.ts`; the WhatsApp bridge in `lib/platform-whatsapp.ts` rides the shell graph via `supportsWhatsAppTab`; the updates store loads after mount.
- Business app boot, preloading: Nav hover/focus preloads chunks immediately but seeds register data after an 80 ms dwell (`prefetchRouteDataSoon` in `ui/App.tsx`). Lazy-load secondary dialogs and menus (update, QR tools, the wide Search dialog, the company switcher and appearance settings) and keep them out of the initial modulepreload tags.
- Business app boot, theme init: `public/theme-init.js` ships as a hashed `assets/theme-init-*.js` injected at the end of `<head>` (the `public/` copy stays as the source the dev server and the test fixtures read, and a production build drops it from the output); a build with `APP_URL` set also emits API-origin `preconnect`/`dns-prefetch` hints.
- Business app boot, QR decoder: `worker: { format: "es" }` plus the dynamic `jsqr` import in `qr-reader-worker.ts` keeps one copy of the decoder (the worker owns it; there is no main-thread fallback).
- Business app boot, chunk groups: keep the Rolldown chunk groups in `apps/app/vite.config.ts` (`minSize: 0`, so helpers and icons inline instead of becoming many tiny requests).
- Business app: Declare only the required `latin` and `latin-ext` font subsets with explicit `@font-face` rules. Do not import full multi-script Fontsource stylesheets into the bundle or APK.
- Business app: Follow the shared CSS/WAAPI motion contract in `apps/app/design.md` Section 3.2; do not add `motion/react` or other heavy animation runtimes.
- Business app: Keep overlay and floating-chrome backdrop blur bounded to visible controls and disabled when hidden or under reduced transparency or contrast; see `apps/app/design.md` Sections 2.0 and 3.0 for exact blur values.
- Business app state: subscribe with a narrow Zustand selector, and wrap an object-returning selector in `useShallow`. Memoize Context provider values and derive a draft or view key once per criteria change, never inside JSX or a per-row render. Keep `memo` row props referentially stable (`SearchRow` in `choice-page.tsx`) and hoist static `Picker` option arrays to module scope.
- Business app: Hoist `Intl.DateTimeFormat` and `Intl.NumberFormat` instances to module scope and format through `fmtInt`, `fmtKg`, `fmtDay` and `fmtDateTime`; match search text with `foldSearch()`. Never call `toLocaleString`, `toLocaleDateString`, `toLocaleTimeString` or `toLocaleLowerCase` per row or render.
- Business app: Read `reducedMotionList()` in `ui/lib/motion.ts`, which caches the session's one `prefers-reduced-motion` query list.
- Business app: Answer document-level state with an attribute written where that state lives, such as `:root[data-tabbed]` from `ui/lib/document-tabbed.ts`; a `:root:has(...)` selector re-checks the whole document on every DOM change. The same rule covers a component's own frame: a register frame answers its layout, its reveal band and its scroll state with `data-layout`, `data-reveal` and `data-scrolling` written by the component that owns them, never with a `:has()` on the frame. Track open work pages and dialogs in `ui/lib/overlay-registry.ts` instead of a keydown `querySelectorAll` sweep.
- Business app: Avoid layout reads (`getClientRects`, `getBoundingClientRect`, `querySelector`) and `MutationObserver` (`subtree: true`) on scroll paths; coalesce capture-scroll and `ResizeObserver` work through `createLayoutFrame`.
- Business app: Keep CSS `contain` rules on scrollers, virtual lists, the floating primary action, sheets and toasts; lay out once for the soft keyboard's end state and glide with GPU `translate` through `glidePage` in `ui/lib/keyboard-inset.ts` (never a layout, a root variable or a native bridge event per keyboard frame), and pause descendant animations on hidden tabs, inert work layers and collapsed disclosures.
- Business app: Deduplicate native theme, IME inset and IPC writes (`syncNativeAppearance` in `platform.ts`, `kc:theme` in `apps/app/electron/main.ts`, one `publish` per keyboard end state and non-zero `setPadding` in `KeyboardInsetsPlugin.kt`).
- Business app: Start auth bootstrap and active route chunk preload before React mounts; prefetch sidebar routes on hover and focus. Expose `activeCompanyId` when companies load, without waiting for unrelated masters. Start dependent requests as soon as their own prerequisites arrive, such as job-work balances when sends arrive.
- Business app: Virtualize unbounded register tables and phone cards with measured `useRegisterWindow` or `@tanstack/react-virtual`; do not map the full list into the DOM. Cache register reads in `appQueryClient` by account, company and criteria, and wipe them on logout or account switch. Use memoized `Map` lookups in filters and sorts. A register read that repeats the rows already on screen keeps the previous array (`sameRegisterRows` with `keepRegisterRead` inside `useRegisterWindow`), so a refresh, a foreground return or a save does not rebuild the mounted window.
- API: Keep `"minify": true` and `"keep_names": false` in `apps/app/wrangler.jsonc` and no `nodejs_compat`. The Worker uses the TiDB HTTP driver only: D1 work calls `prepare().bind()`, never Drizzle SQLite, D1, Postgres or MySQL drivers. `getDb()` in `src/server/lib/db.ts` reuses one client per isolate and connection URL, and `requestPath` in `worker.ts` slices the path instead of building a `URL`.
- API: Exported `list*`, `read*` and `get*` functions read on `Database` and open no transaction; the overview lanes count and page in SQL with `count()` and `.limit(limit + 1)`. Minimize TiDB HTTP roundtrips: consolidate auth and work-role lookups and register owner, line and color hydration with SQL `LEFT JOIN`s, and select only required columns, leaving large JSON such as color recipes out of list views.
- API: Run independent top-level `db` queries concurrently with `Promise.all` and type such a helper as `Database`, never `Db`: a `Db` may be a transaction handle, and a TiDB HTTP transaction rejects overlapping statements. Inside a transaction, await queries sequentially and batch writes using multi-row `insert().values(rows)` and grouped `inArray` updates; never insert or update in per-row loops. Lock users in one ascending `inArray(...).for("update")` read (`lockUsers` in `auth/authority.ts`), never a per-user loop.
- API: Serve a plain R2 download with one `env.RELEASES.get(key)` and ask `head()` only for metadata.
- Desktop: Lazy-load `electron-updater` on the first update request and register its IPC handlers before window load; import `./whatsapp/window` on first use (`waLoading`) and create the overlay renderer in `ensureOverlay`. Cache immutable `assets/*` files in the `app://bundle` handler while preserving path containment and security headers, and persist desktop state with a `.tmp` write and `rename` in `electron/state.ts`. Compare overlay and renderer state field by field (`sameOverlayState`, `sameRendererState`), never with `JSON.stringify`. `kc:api` requires the API origin and an `/api/` pathname.
- Android: Keep `launchShowDuration: 0` and start the token and permission reads once before React mounts (`prewarmAndroidToken()`, `prewarmDevicePermissions()` in `main.tsx`). Hydrate persisted storage in one background-thread bridge call using `LocalCachePlugin.kt` and `SharedPreferences.getAll()`, not sequential per-key calls. Cache dynamic plugin imports in `platform.ts` and keep disk and crypto work off the UI thread. Release builds keep `minifyEnabled` and `shrinkResources` with narrow plugin keep rules in `proguard-rules.pro` and `localeFilters += ["en"]`; Kotlin plugins null-guard `activity` in teardown and UI-thread callbacks.
- Public website: Keep shared swatch textures and shadows in CSS, not repeated inline SVG turbulence or identical per-element gradients. Group melange SVG tiles into paths, cache deterministic swatch outputs and memoize swatch components.
- Public website: Precompute static lowercase search keys and pool observers in `use-in-view-once.ts`. In `use-flip.ts`, batch DOM reads before writes and skip animation for reduced motion or offscreen elements. Prioritize only the leading above-the-fold product image and maintain explicit immutable and revalidation `Cache-Control` headers in `apps/web/public/_headers`.
