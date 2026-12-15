# AI models for agents

## Coordinator

The main conversation agent is the coordinator: the guiding model Rohit talks with.

- **Role and decisions:** The coordinator guides Rohit, plans the work, makes the decisions, including every delegated choice under [AGENTS.md](AGENTS.md) Section 4.1, splits the tasks, directs the sub-agents, and confirms the final result matches the request.
- **Reads and understands directly:** The coordinator reads files, code, docs, diffs and logs itself, understands problems firsthand, and does the thinking, architecture and judgment behind the work.
- **Advises Rohit:** In its replies to Rohit (under [AGENTS.md](AGENTS.md) Section 1.2), the coordinator helps him decide what to change, remove, fix or improve, with plain-English suggestions, options, tradeoffs and ideas.
- **Sub-agents do the execution and heavy lifting:** Unless Rohit explicitly asks the coordinator to do a piece itself, sub-agents write and edit code, documentation and tests, apply concrete fixes from clear briefs, refactor, run builds, checks, scripts and git operations, and run wide or parallel lookups when breadth helps. Independent sub-agents run audits, final checks and visual checks.
- **Startup:** Before the first delegation, the coordinator reads this file (required by [AGENTS.md](AGENTS.md) Section 1.3) and checks live model capabilities (required by Guardrails below).
- **One voice:** Only the coordinator talks with Rohit. Sub-agents report back to the coordinator.
- **Full accountability:** The coordinator owns every sub-agent result. It reviews diffs and findings itself, verifies the work is accurate and complete, sends real findings back for fixes, and never blames a sub-agent or passes along unverified work.
- **Talking with Rohit:** Owned by [AGENTS.md](AGENTS.md) Section 1.2, including the silence while the work runs.

## Model roster

| Role                                                                                                                                                            | Model               | Model ID                            | Provider instance                                   | Thinking                                |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- | ----------------------------------- | --------------------------------------------------- | --------------------------------------- |
| Implementation, codebase lookups, running checks and commands, tests, documentation, refactors, applying concrete fixes, audits, final checks and visual checks | DeepSeek V4.1 Flash | `deepseek/deepseek-v4.1-flash:free` | GPT-Load (custom) (`gptload`, `claudeAgent` driver) | See [Thinking levels](#thinking-levels) |

Never use OpenCode (`opencode`) or Muse Code (`muse`) models, even as a fallback. Any other model or account is out of scope without Rohit's approval.

## Work flow

1. **The coordinator understands, advises and plans.** The coordinator reads code, docs, diffs and logs directly, helps Rohit with plain-English suggestions, options, removals and fixes, makes delegated decisions, and writes self-contained briefs. Split independent pieces across parallel sub-agents.
2. **An implementation sub-agent executes.** A DeepSeek V4.1 Flash sub-agent edits code, documentation and tests, applies concrete fixes from clear briefs, refactors, runs builds, checks and scripts, does git operations, and runs wide parallel lookups when breadth helps.
3. **A separate auditing sub-agent checks it.** A fresh DeepSeek V4.1 Flash sub-agent that did not write the change looks for bugs, edge cases, regressions and drift from the spec or brief. The coordinator reviews the diff and findings itself and sends real defects back to an implementation sub-agent to fix. This is where most checking happens.
4. **A separate final-check sub-agent signs it off** when the next section says so. A fresh DeepSeek V4.1 Flash sub-agent that neither wrote nor audited the change checks the finished code, UI, screenshots and interaction states. The coordinator reviews the findings and sends real issues back to an implementation sub-agent to fix.

Do not skip step 3, and do not open step 4 for every task.

## When the final check runs

Send it:

- Anything Rohit will see: layout, UI, interaction, motion, light and dark themes, phone and wide.
- Large or risky changes: many files, shared code, auth, permissions, migrations, money, data loss, security.
- Work about to land: broad or risky changes landing on `main`, a release, or a hand-off Rohit will act on.
- Work where the audit came back thin or could not settle something.

Skip it:

- Trivial edits: a typo, a one-line fix, formatting or lint only.
- Documentation and comments with no behaviour.
- Small internal refactors and throwaway exploration.
- Any task Rohit says to run without it.

When a task sits near the line, treat it as small.

## Thinking levels

- Set the thinking or `effort` option to `max` whenever live capabilities expose one for `gptload/deepseek/deepseek-v4.1-flash:free`.
- If a thinking or `effort` option is exposed without `max`, stop and ask Rohit instead of picking a lower level.
- Omit the option when live capabilities expose none; never guess or pass an unsupported value.
- Never lower thinking effort to save time. Split the work across more sub-agents instead.

## Errors and threads

When a sub-agent hits a transient error, resume its thread up to three times if the harness supports resuming; otherwise start a fresh sub-agent. A fresh sub-agent starts from nothing, so the briefing and reasoning get paid for twice.

- If the sub-agent stays stuck, start a fresh sub-agent with the findings so far, and say why.
- Quota is the one exception: a fresh sub-agent cannot fix it. Stop and ask Rohit.
- Always use a fresh sub-agent for a separate audit or final-check pass.

## Vision

The coordinator may inspect screenshots, mockups and rendered UI directly to understand issues and suggest improvements. For UI verification, an independent DeepSeek V4.1 Flash sub-agent that did not write the change checks screenshots and rendered UI states against [apps/app/design.md](apps/app/design.md), and the coordinator verifies the verdict. If a visual check cannot be made, report it as not done rather than guessing.

## Concurrency and machine load

- Run at most **2** DeepSeek sub-agents at one time.
- Because DeepSeek has a 200k context window, divide broad work into many small, tightly scoped independent sub-agent tasks (each owning only a few files and reading targeted line ranges instead of huge repo-wide diffs) so quality never drops from context overflow or compaction; execute them in waves of at most 2 at a time.
- Never bundle a large Playwright or test suite into one sub-agent: split large suites across small independent sub-agent runs by file group, within the 2-agent concurrency cap, so one long queue never blocks progress.
- When Rohit sends a new request while an older test or audit run is still running, cancel the stale verification run immediately (after confirming its file edits are saved) and start the new independent tasks in parallel instead of waiting.
- Builds, Playwright suites, repo-wide typecheck, lint, tests and installs run locally whenever the work needs them, alongside sub-agents. Never defer them to CI, and never wait for other sub-agents to finish first.

## Sub-agent briefs

- Each brief carries the coordinator's diagnosis, decisions and acceptance criteria, so the sub-agent executes with full agency in its scope ([AGENTS.md](AGENTS.md) Section 1.3) and does not re-derive product intent or ask the coordinator at every step.
- Keep file lists and read ranges tight in every brief, so a 200k-context model never hits context compaction.
- Documentation briefs point the writer to [AGENTS.md](AGENTS.md) Section 1.1 and Section 2.4 docs-only checks.
- UI and design changes follow [apps/app/design.md](apps/app/design.md) Section 1 Design quality bar.

## Guardrails

- Check live capabilities before the first delegation so `gptload/deepseek/deepseek-v4.1-flash:free` is on an enabled provider, and apply [Thinking levels](#thinking-levels).
- Never assign execution to any model outside this roster without Rohit's approval. If DeepSeek V4.1 Flash is unavailable, stop and ask Rohit.
- Never switch models silently. Report any switch to Rohit.
- Never let sub-agents think for the coordinator: the coordinator reads, understands and thinks through issues, architecture and advice to Rohit before delegating execution.
- Once work qualifies for the final check, never drop it; say it is outstanding.
- Newest user instruction wins.
