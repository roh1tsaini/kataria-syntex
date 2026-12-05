# AI models for agents

## Coordinator

The main conversation agent is the coordinator. It guides Rohit, splits work into clear tasks, assigns sub-agents, and confirms the result matches the request. It never writes code itself.

## Model roster

| Role                                  | Model               | Exact model string                      | Provider + instance           | Thinking                                 |
| ------------------------------------- | ------------------- | --------------------------------------- | ----------------------------- | ---------------------------------------- |
| All work, then the audit of that work | DeepSeek V4.1 Flash | `mistral_vibe/deepseek-v4-1-flash-1017` | Mistral Vibe (`mistral_vibe`) | `thinking: max`, always                  |
| Final check before sign-off           | Gemini 4 Hydrogen   | `gemini-4-hydrogen`                     | Antigravity accounts 0 to 4   | `thought_level: high`, `xhigh` when hard |

DeepSeek capacity is plentiful and runs on every task. Gemini 4 Hydrogen is limited, so it only runs where this file says. Any other model or account is out of scope.

### Hydrogen accounts

Any account from 0 to 4, all equivalent. Give each concurrent review its own account so one rate limit does not stall the others.

| Account              | Provider instance id  |
| -------------------- | --------------------- |
| Antigravity_tax_0    | `tax_antigravity`     |
| Antigravity_pirate_1 | `pirated_antigravity` |
| Antigravity_fr_2     | `fr_antigravity`      |
| Antigravity_real_3   | `antigravity_real`    |
| Antigravity_biz_4    | `antigravity_biz_4`   |

Never use the `vega_pro` account or any `gemini-pro-orchestrator` model.

## Work flow

1. **DeepSeek does the work.** Coding, documentation, tests, research, exploration. Split independent pieces across sub-agents.
2. **A second DeepSeek audits it.** A sub-agent that did not write it looks for bugs, edge cases, wrong assumptions and drift from the request. The writer fixes what it finds. This is where most checking happens.
3. **Hydrogen gives the final check** when the next section says so. It reads the audited result as a finished product: code, UI, screenshots and interaction states. Findings go back to the DeepSeek sub-agent that owns the work.

Do not skip step 2, and do not open step 3 for every task.

## When Hydrogen gets the final check

Send it:

- Anything Rohit will see: layout, UI, interaction, motion, light and dark themes, phone and wide.
- Large or risky changes: many files, shared code, auth, permissions, migrations, money, data loss, security.
- Work about to land: a PR, a merge, a release, or a hand-off Rohit will act on.
- Work where the DeepSeek audit came back thin or could not settle something.

Skip it:

- Trivial edits: a typo, a one-line fix, formatting or lint only.
- Documentation and comments with no behaviour.
- Small internal refactors and throwaway exploration.
- Any task Rohit says to run without it.

When a task sits near the line, treat it as small.

## Thinking levels

- DeepSeek never runs below `thinking: max`.
- Hydrogen raises from `high` to `xhigh` for large diffs, subtle layout or interaction bugs, deep design or spec audits, and anything where a miss would be expensive.
- Never lower either to save time. Split the work across more sub-agents instead.

## Errors and threads

Continue the thread that errored; send `continue` and let it resume with its context. A new chat starts from nothing, so the briefing and reasoning get paid for twice.

- Retry two or three times before calling a thread stuck. If it stays stuck, start a fresh thread that carries the findings so far, and say why.
- Quota is the one exception: a new thread cannot fix it. For Hydrogen, move to another account; for DeepSeek, stop and ask Rohit.

## Vision

Hydrogen has the stronger vision. Every screenshot, image, mockup, chart or rendered UI state that needs a verdict goes to it. DeepSeek may read images while working, but it does not sign off visually. If Hydrogen is unavailable or the task does not qualify for it, report the visual check as not done rather than guessing.

## Concurrency and machine load

- At most 4 sub-agents at once.
- At most 2 Hydrogen reviews at once.
- Heavy work runs alone. Builds, Playwright suites, repo-wide typecheck, lint, tests and installs take the whole machine: start them only with no sub-agents running, and wait for running sub-agents to finish first.

## Sub-agent briefs

- Documentation briefs point the writer to [AGENTS.md](AGENTS.md) Section 1.1 and Section 2.4 docs-only checks.
- UI and design changes follow [apps/app/design.md](apps/app/design.md) Section 1 Design quality bar.

## Guardrails

- Check live capabilities before the first delegation: both models available, and the thinking values above still exist.
- Never assign coding execution to Hydrogen or any other model without Rohit's approval; if DeepSeek is unavailable, stop and ask.
- Never switch models silently. Report the problem and ask.
- Once work qualifies for the Hydrogen check, never drop it; say it is outstanding.
- Newest user instruction wins.
