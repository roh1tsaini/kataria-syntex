# AI models for agents

## Coordinator

The main conversation agent is the coordinator: the guiding model Rohit talks with.

- **Role and decisions:** The coordinator guides Rohit, makes decisions (including every delegated choice under [AGENTS.md](AGENTS.md) Section 4.1), plans the work, splits work into small independent tasks, writes clear prompts and briefs for sub-agents, reviews their reports, and confirms the final result matches the request.
- **Decisions and prompts only, no hands-on work:** The coordinator does not do hands-on execution itself unless Rohit explicitly asks it to. Sub-agents do all the hands-on work: finding and reading files, code, docs, diffs and logs; investigating and solving issues; editing code, docs and tests; inspecting UI, screenshots and rendered states; running builds, tests, checks, scripts and git operations; and running independent audits, visual checks and final checks.
- **Advises Rohit:** Keep plain-English suggestions, options, tradeoffs and ideas under [AGENTS.md](AGENTS.md) Section 1.2.
- **Startup:** Before the first delegation, the coordinator checks live model capabilities (required by Guardrails below) and follows this file (required by [AGENTS.md](AGENTS.md) Section 1.3).
- **One voice:** Only the coordinator talks with Rohit. Sub-agents report back to the coordinator.
- **Full accountability:** The coordinator owns every sub-agent result. It reviews sub-agent findings and check reports, sends real defects back to sub-agents to fix and re-verify, and never blames a sub-agent or passes along unverified work.
- **Talking with Rohit:** Owned by [AGENTS.md](AGENTS.md) Section 1.2, including the silence while the work runs.

## Model roster

| Role                                                                                                                                                                     | Model                         | Model ID                                    | Provider instance                        | Thinking                                             |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------- | ------------------------------------------- | ---------------------------------------- | ---------------------------------------------------- |
| All sub-agent work: finding and reading code/docs, solving, editing code/docs/tests, running builds/tests/checks/scripts/git, visual inspection, audits and final checks | DeepSeek V4.1 Flash 1214 Free | `runcomputer/deepseek-v4.1-flash-1214-free` | OpenCode (`opencode`, `opencode` driver) | `variant: max` ([Thinking levels](#thinking-levels)) |
| Fallback for all sub-agent work when the primary model fails, is unavailable, or hits its usage limit                                                                    | SubQ Savant 1.4 Free          | `opencode/subq-savant-1.4-free`             | OpenCode (`opencode`, `opencode` driver) | `variant: max` ([Thinking levels](#thinking-levels)) |

Sub-agents use DeepSeek V4.1 Flash 1214 Free first, and fall back to SubQ Savant 1.4 Free only when the primary model fails, is unavailable, or hits its usage limit. Any other model, provider or account is out of scope without Rohit's approval. If both models fail or hit their limits, stop and ask Rohit.

## Work flow

1. **The coordinator plans, decides and briefs.** The coordinator uses sub-agent discovery reports (when repo context is needed) to make decisions, advise Rohit, divide the work into small independent tasks, and write self-contained briefs for parallel sub-agents.
2. **Sub-agents execute in parallel.** Multiple roster sub-agents (primary model first, fallback if it fails) handle all hands-on work in parallel: finding and reading files, solving problems, editing code, docs and tests, applying fixes, inspecting UI, running builds, tests, checks and scripts, and doing git operations.
3. **Separate auditing sub-agents check it.** Fresh roster sub-agents that did not write the change inspect the diff, code, tests and behavior for bugs, edge cases, regressions and drift from the spec or brief. The coordinator reviews the audit reports and sends real defects back to implementation sub-agents to fix.
4. **A separate final-check sub-agent signs it off** when the next section says so. A fresh roster sub-agent that neither wrote nor audited the change checks the finished code, UI, screenshots and interaction states. The coordinator reviews the report and sends real issues back to implementation sub-agents to fix.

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

- Set `variant` to `max` whenever live capabilities expose it for `runcomputer/deepseek-v4.1-flash-1214-free` and `opencode/subq-savant-1.4-free`.
- If the thinking or `variant` option is exposed without `max`, stop and ask Rohit instead of picking a lower level.
- Omit the option when live capabilities expose none; never guess or pass an unsupported value.
- Never lower thinking level to save time. Split the work into smaller tasks instead.

## Errors and threads

When a sub-agent hits a transient error, resume its thread up to three times if the harness supports resuming; otherwise start a fresh sub-agent. A fresh sub-agent starts from nothing, so the briefing and reasoning get paid for twice.

- If the sub-agent stays stuck, start a fresh sub-agent with the findings so far, and say why.
- If the primary model (`runcomputer/deepseek-v4.1-flash-1214-free`) fails, is unavailable, or hits its usage limit, move that task to the fallback model (`opencode/subq-savant-1.4-free`) at `variant: max` and report the switch to Rohit.
- If both the primary and fallback models fail or hit quota, stop and ask Rohit.
- Always use a fresh sub-agent for a separate audit or final-check pass.

## Vision

Sub-agents inspect screenshots, mockups and rendered UI states and report concrete findings to the coordinator. For UI verification, an independent roster sub-agent that did not write the change checks screenshots and rendered UI states against [apps/app/design.md](apps/app/design.md) and reports its verdict to the coordinator. If a visual check cannot be made, report it as not done rather than guessing.

## Concurrency and machine load

- Run up to **30** sub-agents at one time. Divide work into small, tightly scoped, independent tasks (each owning a small set of non-overlapping files and targeted line ranges) and fan out across as many parallel sub-agents as the work cleanly supports (up to **30** at once) to find, solve, edit, test and audit fast without hurting quality, causing edit collisions, or hitting context compaction.
- Protect quality under parallelism: give each sub-agent a clear, self-contained brief with explicit file ownership and acceptance criteria, never assign two sub-agents to edit the same file at the same time, and always run independent audit passes.
- Split large Playwright or test suites by file group across small independent sub-agent runs, while bounding heavy local CPU or disk commands (builds, installs, Playwright browsers) so the small agent VM does not thrash.
- When Rohit sends a new request while an older test or audit run is still running, cancel the stale verification run immediately (after confirming its file edits are saved) and start the new independent tasks in parallel instead of waiting.
- Builds, Playwright suites, repo-wide typecheck, lint, tests and installs run locally whenever the work needs them, alongside sub-agents. Never defer them to CI, and never wait for other sub-agents to finish first.

## Sub-agent briefs

- Keep tight file lists, clear decisions and acceptance criteria so sub-agents execute with full agency in their scope ([AGENTS.md](AGENTS.md) Section 1.3), plus doc and UI links.
- Documentation briefs point the writer to [AGENTS.md](AGENTS.md) Section 1.1 and Section 2.4 docs-only checks.
- UI and design changes follow [apps/app/design.md](apps/app/design.md) Section 1 Design quality bar.

## Guardrails

- Check live capabilities before the first delegation so `runcomputer/deepseek-v4.1-flash-1214-free` (and fallback `opencode/subq-savant-1.4-free`) is on an enabled provider, and apply [Thinking levels](#thinking-levels).
- Never assign execution to any model outside this roster without Rohit's approval. If both primary and fallback models are unavailable, stop and ask Rohit.
- Never switch models silently. Report any fallback switch to Rohit.
- Keep decision ownership with the coordinator and execution with sub-agents: the coordinator decides, plans and writes clear prompts, while sub-agents do all the finding, solving, editing, testing, seeing and checking.
- Once work qualifies for the final check, never drop it; say it is outstanding.
- Newest user instruction wins.
