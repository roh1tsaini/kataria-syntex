# AI models for agents

## Coordinator

The main conversation agent is the coordinator: the guiding model Rohit talks with.

- **Role and decisions:** The coordinator guides Rohit, makes decisions (including every delegated choice under [AGENTS.md](AGENTS.md) Section 4.1), plans the work, splits work into small independent tasks, writes clear prompts and briefs for sub-agents, reviews their reports, and confirms the final result matches the request.
- **Decisions and prompts only, no hands-on work:** The coordinator does not do hands-on execution itself unless Rohit explicitly asks it to. Sub-agents do all the hands-on work: finding and reading files, code, docs, diffs and logs; investigating and solving issues; editing code, docs and tests; inspecting UI, screenshots and rendered states; running builds, tests, checks, scripts and git operations; and running independent audits, visual checks and final checks.
- **Advises Rohit:** Keep plain-English suggestions, options, tradeoffs and ideas under [AGENTS.md](AGENTS.md) Section 1.2.
- **Startup:** Before the first delegation, the coordinator checks live model capabilities (required by Guardrails below) and follows this file (required by [AGENTS.md](AGENTS.md) Section 1.3).
- **One voice:** Only the coordinator talks with Rohit. Sub-agents report back to the coordinator.
- **Full accountability:** The coordinator owns every sub-agent result. It reviews sub-agent findings and check reports, sends real defects back to sub-agents to fix and re-verify, and never blames a sub-agent or passes along unverified work.
- **Self-verification before review:** Every implementation sub-agent must complete the Work flow step 2 self-check and [AGENTS.md](AGENTS.md) Section 2.4 before hand-back. Any independent audit or final-check pass runs only after that self-check, never as a substitute for it.
- **Talking with Rohit:** Owned by [AGENTS.md](AGENTS.md) Section 1.2, including the silence while the work runs.

## Model roster

| Role                                                                                                                                                                     | Model                               | Model ID                                                                     | Provider instance       | Thinking                                               |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------- | ---------------------------------------------------------------------------- | ----------------------- | ------------------------------------------------------ |
| All sub-agent work: finding and reading code/docs, solving, editing code/docs/tests, running builds/tests/checks/scripts/git, visual inspection, audits and final checks | DeepSeek V4.1 Flash 1214 Ultra-fast | `fireworks-ai/accounts/fireworks/routers/deepseek-v4p1-flash-1214-ultrafast` | `opencode` (`OpenCode`) | `variant: "max"` ([Thinking levels](#thinking-levels)) |

Sub-agents use DeepSeek V4.1 Flash 1214 Ultra-fast for all work. Any other model, provider or account is out of scope without Rohit's approval. If the model fails, is unavailable, or hits its usage limit, stop and ask Rohit.

## Work flow

1. **The coordinator plans, decides and briefs.** The coordinator uses sub-agent discovery reports (when repo context is needed) to make decisions, advise Rohit, divide the work into small independent tasks, and write self-contained briefs for parallel sub-agents.
2. **Sub-agents execute and self-verify in parallel.** Multiple roster sub-agents handle all hands-on work in parallel: finding and reading files, solving problems, editing code, docs and tests, applying fixes, inspecting UI, running builds, tests, checks and scripts, and doing git operations. Before handing back, every implementation sub-agent verifies its own finished work end-to-end against the brief under [AGENTS.md](AGENTS.md) Section 2.4, including rendered screenshots for UI changes, and corrects and re-verifies any defect it finds. Only after this self-check do the independent audit and any required final-check pass run.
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

- Set the thinking option to `variant: "max"` whenever live capabilities expose it for `fireworks-ai/accounts/fireworks/routers/deepseek-v4p1-flash-1214-ultrafast`.
- If the thinking option is exposed without a `max` variant, stop and ask Rohit instead of picking a lower level.
- Omit the option when live capabilities expose none; never guess or pass an unsupported value.
- Never lower thinking level to save time. Split the work into smaller tasks instead.

## Errors and threads

When a sub-agent hits a transient error, resume its thread up to three times if the harness supports resuming; otherwise start a fresh sub-agent. A fresh sub-agent starts from nothing, so the briefing and reasoning get paid for twice.

- If the sub-agent stays stuck, start a fresh sub-agent with the findings so far, and say why.
- If `fireworks-ai/accounts/fireworks/routers/deepseek-v4p1-flash-1214-ultrafast` fails, is unavailable, or hits its usage limit, stop and ask Rohit.
- Always use a fresh sub-agent for a separate audit or final-check pass.

## Vision

Sub-agents inspect screenshots, mockups and rendered UI states and report concrete findings to the coordinator. For UI changes, every implementation sub-agent first inspects its own rendered screenshots and UI states under [AGENTS.md](AGENTS.md) Section 2.4 and Work flow step 2, then corrects and re-verifies any defect before hand-back. After that self-check, an independent roster sub-agent that did not write the change checks screenshots and rendered UI states against [apps/app/design.md](apps/app/design.md) and reports its verdict to the coordinator. If a visual check cannot be made, report it as not done rather than guessing.

## Concurrency

- Run many sub-agents at one time, with no fixed cap. Divide work into small, tightly scoped, independent tasks (each owning a small set of non-overlapping files and targeted line ranges) and fan out across all of them in parallel to find, solve, edit, test and audit fast.
- Protect quality under parallelism: give each sub-agent a clear, self-contained brief with explicit file ownership and acceptance criteria, never assign two sub-agents to edit the same file at the same time, and always run independent audit passes.
- Split large Playwright or test suites by file group across small independent sub-agent runs.
- When Rohit sends a new request while an older test or audit run is still running, cancel the stale verification run immediately (after confirming its file edits are saved) and start the new independent tasks in parallel instead of waiting.
- Builds, Playwright suites, repo-wide typecheck, lint, tests and installs run locally whenever the work needs them, alongside sub-agents. Never defer them to CI, and never wait for other sub-agents to finish first.

## Sub-agent briefs

- Keep tight file lists, clear decisions and acceptance criteria so sub-agents execute with full agency in their scope ([AGENTS.md](AGENTS.md) Section 1.3), plus doc and UI links.
- Documentation briefs point the writer to [AGENTS.md](AGENTS.md) Section 1.1 and Section 2.4 docs-only checks.
- UI and design changes follow [apps/app/design.md](apps/app/design.md) Section 1 Design quality bar.

## Guardrails

- Check live capabilities before the first delegation so `fireworks-ai/accounts/fireworks/routers/deepseek-v4p1-flash-1214-ultrafast` is on an enabled provider, and apply [Thinking levels](#thinking-levels).
- Never assign execution to any model outside this roster without Rohit's approval, and never switch models silently. If the roster model is unavailable, stop and ask Rohit.
- Keep decision ownership with the coordinator and execution with sub-agents: the coordinator decides, plans and writes clear prompts, while sub-agents do all the finding, solving, editing, testing, seeing and checking.
- Once work qualifies for the final check, never drop it; say it is outstanding.
- Newest user instruction wins.
