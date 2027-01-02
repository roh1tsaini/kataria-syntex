# AGENTS.md - kataria-syntex

Read [WORKING-RULES.md](WORKING-RULES.md) first: it wins over this file, and Rohit's newest message wins over both.

## 0. Start of every session

| Request mentions                                    | Target                                |
| --------------------------------------------------- | ------------------------------------- |
| Business app, screens, API, auth, Electron, Android | `apps/app` plus `apps/android` parity |
| Public website, SEO, inquiries                      | `apps/web`                            |
| Docs or tooling                                     | Repo root                             |
| Unclear target                                      | `apps/app`, and say so                |

- An explicit path or scope wins. Start when the request is clear; use the repository to settle routine doubt.
- Confirmed rules are built while the discussion goes on. Ask only where an unsettled business rule blocks the work, and keep the rest moving.
- `apps/app/spec.md` is the contract; `apps/app/order-flow.md` wins over it on Orders, Job Work and Delivery. Only rules Rohit confirmed go there. Code nobody reviewed is no proof of what he wants: where code and rule differ, the rule holds and the gap is reported.

## 1. Communication

- Plain English in chat, UI, code and comments. No filler, no marketing copy.
- Never write the section-sign character or the em dash (U+2014) in any file. Write `Section 2.4`, a comma, a colon or a new sentence.

### 1.1 Documentation

- Short, scannable and complete: one topic under one real heading, rules in plain words, limits stated once. A Mermaid map sits beside the rules it draws and changes with them.
- One fact, one owning file (Section 5); everything else links to it.
- State how the app is now. No history, progress diary, before-and-after or test log: those belong in git and in the task report. Evidence with a source and a date may stay.
- Check every named file, token, command, table and value against the code. Before renaming or removing a heading, search for links to it.
- Mark shell differences with `Android:`, `Web:`, `Desktop:`. Phone and wide are layouts, not shells.
- A business rule enters the spec before the code. When Rohit answers a question, write the rule and remove the question from `apps/app/backlog.md`; when work ships, remove its entry.
- Say what is measured, estimated or assumed. Never print an estimate as a fact.
- No generated HTML copies of documents. List a new document in `README.md`. Fix a document rule that causes stalling, needless questions or poor UI.

### 1.2 Reply format

- Work silently. Write to Rohit only to ask something that blocks the work, to report a blocker, or once at the end.
- He is not a developer and reads quickly: lead with the result or blocker, then one fact per bullet in everyday words. A small table only to compare options. No walls of text.
- Never mention code files, lines, names, diffs, commands or logs unless he asks. Name a file only when he may open it himself.
- Short is not incomplete. Say what he gets now, decisions and assumptions, which checks ran and their results, what was not checked, what he must decide, and whether it is pushed.
- Agents writing to agents keep full technical detail.

### 1.3 About Rohit and the business

- Rohit runs Kataria Syntex: yarn trading, and dyeing through job work. This is its internal stock software.
- He wants few taps: short forms, good defaults, remembered picks, nothing asked twice.
- Look, layout, structure, naming and tooling are delegated: choose, build and say `Chose:`. Fix small inconsistencies without asking; ask before a large change of layout, design or behavior.
- Ask in grouped, numbered multiple-choice questions with a recommendation and a short tradeoff. Silence or a recommendation is not agreement. Never repeat an answered question.
- Approved and staying: compact register toolbars, three-dot row menus that list every row option, the sliding phone sidebar, iOS-like patterns in phone navigation.
- Staff sign-in stays simple ([rules](apps/app/spec.md#sign-in-otp-and-anti-abuse-security)): no shared or personal device types, no Windows profiles, and persistent sign-in is settled.
- Use sub-agents for independent parts, each with a whole scope that does not overlap. Skip them when Rohit asks for one agent.

### 1.4 Git and parallel agents

- Work on `main` in the main folder only. Never make a branch, worktree or pull request, whatever a tool suggests.
- Pull with `git pull --rebase` before starting. Every finished task ends committed and pushed to `origin/main` in the same session, without being asked.
- Commit even when a check cannot run here, and say which. Only a failing check, or a required one that cannot run, holds the push.
- Several agents share this folder. Re-read a file right before editing it. Never revert, reformat or delete a change you did not make; merge both intents or report the conflict.
- Commit all finished work in the folder, other agents' too. Leave out what someone is still in the middle of, and report a failure that is theirs.
- Never use `--no-verify` or rewrite pushed commits unless Rohit asks. If an HTTPS push fails to sign in while `gh` is logged in, run `gh auth setup-git`.
- The repository is public: never commit a private value or personal data. Actions minutes are free, so use CI as needed.

### 1.5 Machines

- Bun only, never npm, pnpm or yarn. Rohit's PC runs Windows 11 and Node 24.
- Rohit watches the app through a live preview of this folder on the agent machine. Its settings and data are in `.preview/`, outside git, and it uses port 1421: never point a test at it or write to its data, and turn it back on after pausing it.
- The agent machine is a small Linux VM with little disk: install only what the task needs, clear build output and downloads afterwards, keep the Playwright browser, and ask before a download over 1 GB.

## 2. Repo map

Workspaces: `README.md`. `design-compare/` and `apps/web/design-compare/` are scratch: never a source of values, layout or facts, and never deleted.

### 2.1 Platforms

- Never build for iOS. Android native code is Kotlin, never Java.
- Domain types and rules live in `packages/shared`, shared client logic in `packages/app-core`, API logic in server modules.
- Only `apps/app/src/main/lib/platform*.ts` may detect the host. Pages import a capability from there, never `detectHost`.

### 2.2 Design language

- Read `apps/app/design.md` (website: `apps/web/design.md`) before touching UI. It owns every value, and its [standing rules](apps/app/design.md#rohits-standing-rules) list what Rohit already had to complain about.
- Use the shared tokens, components, sizes and motion; prefer our own components to a new UI package. No hex, `rgb()`, `oklch()` or Tailwind palette colors in a component. A change asked for one place follows its siblings everywhere.
- A register, table or list has no total line at its foot; the count above the rows owns it.
- A requested comparison goes in `design-compare/<topic>-compare.html` with every variant, real hover and focus states and a light and dark switch, listed in its README. Apply the pick, then remove that comparison.

### 2.3 One bundle, two layouts

- One React app in `apps/app` serves web, Electron and the Android WebView. Every feature, text and flow reaches all three; only the phone and wide layouts differ. Only Rohit can narrow this.
- Add native abilities through the platform adapter, with official `@capacitor/*` plugins where they exist. Say plainly when a platform cannot do something.

### 2.4 Verification protocol

- Check the real result against the request and the spec before calling it done, and fix what is off. Read your own `git diff`.
- Typecheck and lint what you touched, and run the tests of the behavior you changed. A release or broad change runs all root gates.
- A UI change is looked at in a real browser: phone and wide, light and dark, its open and hover states, spacing, clipping and overflow, on every screen that shares it.
- A change to Electron or Android also runs `build:electron` and packaging, or Android sync and the APK build, plus their browser tests, on this machine.
- Camera, motion on a phone, installing and printing on paper are reported as `user-verified pending`.
- Documents only: formatting, links and anchors, and names checked against the code. Never run an app command that loads secrets for it.

## 3. Commands

From the root unless a folder is named. The other scripts are in each `package.json`.

| Command                                                      | Purpose                                           |
| ------------------------------------------------------------ | ------------------------------------------------- |
| `bun run dev:mode`                                           | Blank local app without sign-in, port 1421        |
| `bun run dev:app` / `bun run dev:web`                        | App on port 1420 with its API on 3000 / website   |
| `bun run typecheck` / `lint` / `build` / `format:check`      | Gates                                             |
| `bun run check:text`                                         | Section 1 character guard                         |
| `bun run test` / `bun run test:e2e`                          | Every workspace suite / browser suite             |
| `apps/app`: `bun run test:db`                                | Database driver contracts                         |
| `apps/app`: `bun run db:generate` / `db:migrate`             | Write or apply TiDB migrations                    |
| `apps/app`: `bun run electron:dev-mode` / `electron:package` | Desktop app on blank data / installers            |
| `apps/android`: `bun run sync` / `bun run build:apk`         | Put the web bundle in the shell / release APK     |
| `apps/web`: `bun run preview`                                | Website Worker; shares port 3000 with the app API |

- The pre-commit hook runs the text guard, formatting and typecheck; pre-push runs tests, lint and build. Check a changed hook with `sh -n`.
- Before changing Turbo config, read the docs bundled with the installed `turbo`.

## 4. Hard rules

- Done means the Section 2.4 checks pass and the feature works when run. No placeholders, starter code or shortcuts.
- Remove the code, comments and files your change makes dead. Report other stale files in plain words, do not delete them.
- Prefer maintained stable dependencies; upgrade on purpose, not in passing.
- Look up prices, limits and versions in the official docs before stating them.

### 4.0.1 Updates and versioning

- Every finished update to the business app (`apps/app`, its code in `packages`, or `apps/android`) raises `version` in `apps/app/package.json` by one: `2.9` to `2.10`. Two parts, no leading zero, no skips; Rohit decides the first number. Documents, tests and CI alone do not raise it.
- Never edit `minNativeVersionCode` or `apps/android/native-lock.json`: the hook owns them.
- The app is pre-production: keep no compatibility with old data, screens or versions. `minAppVersion` rises only with a breaking release, to a version people can install. Release steps: `DEPLOY.md`.

### 4.1 Decision authority

- `Audit` means look and report. `Fix` and `build` mean do it.
- An open business decision is never a delegated choice. Where safe, take the simplest reading of the spec, note it in `apps/app/backlog.md` and say so; where a mistake would be serious, ask.
- Ask before spending money or adding a third-party service, deleting data or files outside the request, moving hosting, database or sign-in provider, and any live deploy, migration or data change outside the normal push. A deletion Rohit asked for is approved.

### 4.2 Free-forever and zero-lock-in policy

- $0 now and later, domains included. Never turn on a paid tier, billing or overage; report a cost risk with a free way around it.
- Cloudflare Workers, D1, R2 and Durable Objects (SQLite, free plan, for live lines only) on free hostnames, and TiDB Cloud Starter Free for the business data. No VM, no Docker, no local hosting, no startups or niche vendors. Additions need Rohit's approval.
- One business database, no sharding or archiving, sized for 10 to 20 years. Website inquiries stay in their own D1.
- Keep data and assets portable. Losing data or stopping the factory PC is the worst outcome.

## 5. Working agreement and doc ownership

| File                                             | Owns                                                      |
| ------------------------------------------------ | --------------------------------------------------------- |
| `WORKING-RULES.md`                               | Who does what, sub-agent model, current working rules     |
| `README.md`                                      | Workspace map and doc index                               |
| `apps/app/spec.md`                               | Business contract and technical behavior                  |
| `apps/app/order-flow.md`                         | Orders, Job Work and Delivery                             |
| `apps/app/design.md`                             | Business-app UI values and screen recipes                 |
| `apps/app/state-machines.md`                     | States, transitions, locking and retries                  |
| `apps/app/backlog.md`                            | Planned work, open questions, assumptions, live checks    |
| `SECURITY-REVIEW.md`, `SECURITY-DEPENDENCIES.md` | Security controls and accepted risks; dependency findings |
| `DEPLOY.md`                                      | Setup, secrets, CI, releases, signing and backups         |
| `apps/web/APP.md`, `apps/web/design.md`          | Website content and behavior; website design              |
| `design-compare/README.md`                       | Scratch galleries                                         |

- Never create `rules.md` or a second memory file.
- Never read, print, copy or commit `.env*` or `.dev.vars`, and never ask to. Binding types and setup docs are fine.

## 6. Coding rules

- Strict TypeScript: no `any`, no non-null assertion; narrow `unknown` at the edge. Derive types from the shared domain, never copy them.
- Kebab-case files, PascalCase components and types. Comments say why. A lint disable needs a reason.
- Routes are thin: Zod parses the body and query, a module does the work, the route shapes JSON. Errors are `{ error: "snake_case_code" }` with their words in `packages/app-core/src/errors.ts`; no stack trace reaches a client.
- Drizzle query builder only. Inside a transaction use its handle and await queries one at a time: TiDB's HTTP driver refuses parallel ones.
- Rate-limit sends and claims. One-time codes use an atomic compare-and-set and expire. Compare secrets in constant time, and let neither timing nor wording reveal an account. Secrets come from bindings where used, never from a log or a fallback.
- State stays local unless pages share it, then Zustand. Every promise is handled, with an inline error or a toast. Every cache has a lifetime, a version or a wipe event.
- No offline queue and no service worker.

### 6.1 Performance rules

- **Real speed only:** a speed gain comes from less work, never from a shorter or missing animation.
- **Imports:** `@kataria-syntex/shared` and `app-core` by subpath and Zod by name (ESLint checks both). Helpers the client uses stay out of Zod modules.
- **First paint:** the sign-in screen loads only the boot core, and Home brings no form field, combobox or Zod. Routes, dialogs and menus are `React.lazy`. The chunk groups and their reasons are in `apps/app/vite.config.ts`; look at the build output after touching them. Fonts are the `latin` and `latin-ext` subsets only.
- **Rendering:** narrow Zustand selectors, steady props for memoized rows, `useRegisterWindow` or `@tanstack/react-virtual` for any list that can grow. Format through `fmtInt`, `fmtKg`, `fmtDay` and `fmtDateTime` and match text with `foldSearch`; no `Intl` object or `toLocale*` call per row. An `Intl` object is built on first use, through `once` from `shared`, so the first paint never waits for one. A register read that returns the same rows keeps the old array.
- **Movement:** transforms and opacity through the shared CSS and WAAPI motion, no animation library. No layout read, style write on the root, native call or broad `MutationObserver` per frame of a scroll or a keyboard. Blur stays on small visible controls.
- **CSS:** state is an attribute written by its owner, never a `:has()` on the document, a register frame or a bare tag such as `div`. The build writes `:is()` lists out as plain selectors (`apps/app/scripts/plain-selectors.ts`).
- **Data:** start independent requests together and prefetch on hover or focus. Register data is cached by account, company and criteria, and wiped on sign-out or account change.
- **API:** reads use `Database`, outside a transaction, in as few round trips as possible: joins, only the needed columns, limits in SQL, independent reads in `Promise.all`. Writes are batched, never one query per row, and lock rows in one fixed order. Only the TiDB HTTP driver, and no `nodejs_compat`.
- **Desktop and Android:** load the updater and WhatsApp on first use, cross a bridge only when a value changed, and keep disk and keystore work off the UI thread.
- **Website:** swatch textures live in shared CSS, measurements are read together before writes, and only the first product image loads early.
