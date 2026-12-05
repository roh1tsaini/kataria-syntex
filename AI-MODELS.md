# AI models for agents

## Coordinator and sub-agent roles

The main conversation agent is the coordinator. It talks with Rohit, gives guidance and recommendations, breaks work into clear tasks, assigns and controls sub-agents, runs the three stages below in order, and confirms the result matches what Rohit asked for. The main agent does not write code directly; sub-agents handle coding, research, documentation, reviews and other tasks.

## Model roster

| Role                                                 | Model               | Exact model string                      | Provider + instance           | Thinking options                         |
| ---------------------------------------------------- | ------------------- | --------------------------------------- | ----------------------------- | ---------------------------------------- |
| All work, then the first-pass audit of that work     | DeepSeek V4.1 Flash | `mistral_vibe/deepseek-v4-1-flash-1017` | Mistral Vibe (`mistral_vibe`) | `thinking: max`, always                  |
| Final check before sign-off, including UI and vision | Gemini 4 Hydrogen   | `gemini-4-hydrogen`                     | Antigravity accounts 0 to 4   | `thought_level: high`, `xhigh` when hard |

Both models are good. They differ in cost, not quality: DeepSeek capacity is plentiful and runs on every task, while Gemini 4 Hydrogen is limited, so it is spent on final checks rather than on every task. No other model and no other account is in scope unless Rohit authorizes it in chat.

### Antigravity accounts for Gemini 4 Hydrogen

Use `gemini-4-hydrogen` on any antigravity account from 0 upwards. The accounts below are equivalent; give each concurrent review its own account so one account's rate limit does not stall the others.

| Account              | Provider instance id  |
| -------------------- | --------------------- |
| Antigravity_tax_0    | `tax_antigravity`     |
| Antigravity_pirate_1 | `pirated_antigravity` |
| Antigravity_fr_2     | `fr_antigravity`      |
| Antigravity_real_3   | `antigravity_real`    |
| Antigravity_biz_4    | `antigravity_biz_4`   |

Do not use pro. Never delegate to the `vega_pro` account (provider instance `antigravity`) and never select the `gemini-pro-orchestrator`, `gemini-pro-orchestrator-neon` or `gemini-pro-orchestrator-argon` models.

## How work flows

Three stages, always in this order.

1. **DeepSeek V4.1 Flash does the work.** Coding, editing, documentation, tests, research, exploration: whatever the task needs, at `thinking: max`. Split independent pieces across several DeepSeek sub-agents.
2. **DeepSeek V4.1 Flash audits that work.** Hand the finished work to a second DeepSeek sub-agent that did not write it, briefed to find what is wrong: bugs, edge cases, wrong assumptions, spec mismatches, and anything that drifts from what Rohit asked for. The writer fixes what the audit finds. This pass carries most of the checking, and it costs no Hydrogen capacity.
3. **Gemini 4 Hydrogen gives the final check.** Only for work that earns it (see the next section). It reads the audited result as a finished product, with the request in hand, and covers code and UI together, including screenshots, layout, interaction states and browser checks, because its vision is the stronger one. Findings go back to the DeepSeek sub-agent that owns the work.

Do not skip stage 2 to reach stage 3 sooner. Do not open stage 3 for every task.

## When Gemini 4 Hydrogen gets the final check

Hydrogen is limited, so it is not for every task. Send it:

- Anything Rohit will see: layout, UI, interaction, motion, light and dark themes, phone and wide viewports.
- Large or risky changes: many files, shared or load-bearing code, auth, permissions, migrations, money, data loss, security.
- Work about to land: a PR, a merge, a release, or a hand-off Rohit will act on.
- Work where the DeepSeek audit came back thin, disagreed with itself, or flagged something it could not settle.

Do not spend it on:

- Trivial edits: a typo, a one-line fix, formatting or lint only.
- Documentation and comment changes with no behaviour.
- Small internal refactors, and exploratory work that gets thrown away.
- Any task Rohit says to run without it.

When a task sits near the line, treat it as small and let the DeepSeek audit carry it.

## Errors and continuing threads

When a thread or chat returns an error, continue it in the same thread. Send `continue` to that thread and let it pick up with its context intact, instead of opening a new chat or thread for the same task.

- Keep the same thread through transient trouble: timeouts, dropped connections, provider hiccups, failed tool calls, truncated or interrupted turns.
- A new chat starts from nothing. The briefing, the files read and the reasoning all get paid for twice, and whatever the old thread had learned is lost.
- Retry in the same thread two or three times before calling it stuck. If it stays stuck, start a fresh thread, carry the findings so far into the new brief, and say why the old one was abandoned.
- Quota is the one real exception. If the model's quota is used up, a new thread cannot help, because the same model and account are still out. Report it. For Hydrogen, move to another numbered antigravity account; for DeepSeek, stop and ask Rohit, per Guardrails.
- Never route around an error by quietly switching models.

## Model roles

- **DeepSeek V4.1 Flash** is the only model for coding execution, meaning writing and editing code, documentation and tests, and the default worker for research, codebase exploration and agentic tasks. It runs at `thinking: max` with no exceptions. It can read images for its own work, but its vision is the weaker of the two, so visual sign-off is Hydrogen's.
- **Gemini 4 Hydrogen** is the reviewer and final checker, never a coding model. It has the stronger vision, so every screenshot, image, mockup, chart and rendered UI state that needs a verdict goes to it rather than to a DeepSeek sub-agent. It also handles the slow audits that need the most thought.
- **Never assign coding execution to Gemini 4 Hydrogen or any other model.** A fallback happens only when Rohit explicitly authorizes it, such as when DeepSeek is unavailable; ask before substituting, per Guardrails.
- Every documentation brief must point the writer to [AGENTS.md](AGENTS.md) Section 1.1 and Section 2.4 docs-only checks.
- For UI and design changes, follow [apps/app/design.md](apps/app/design.md) Section 1 Design quality bar (phone and wide viewports, light and dark themes, corner radii, motion, readability).
- Reviewers report findings; the DeepSeek sub-agent that owns the work applies the agreed fixes.

## Concurrency, heavy compute and thinking levels

- **Parallelism**: Run at most 6 sub-agents at once.
- **Coding runs in parallel DeepSeek sub-agents**: DeepSeek V4.1 Flash takes every assignment; run several DeepSeek sub-agents at once for independent coding, documentation, research, audit and test pieces.
- **Hydrogen capacity is scarce**: run at most 2 Hydrogen reviews at once, each on its own antigravity account, and only on tasks that clear the bar above.
- **Heavy compute, builds and browser tests**: Run browser tests, builds or other heavy compute tasks only when 1 to 2 sub-agents are working, never while a larger batch is active.
- **Thinking levels**: DeepSeek V4.1 Flash always runs at `thinking: max`. Gemini 4 Hydrogen runs at `thought_level: high` by default and at `xhigh` for the harder reviews: large diffs, subtle layout or interaction bugs, deep design and spec audits, and anything where a missed flaw would be expensive. Never below `high`.

## Guardrails

- Check live provider and model capabilities before the first delegation in a session to confirm both models are available and that the thinking values used here still exist.
- Never trade thinking down to save time: DeepSeek V4.1 Flash stays at `thinking: max` and Gemini 4 Hydrogen stays at `thought_level: high` or `xhigh`. Split the work across more sub-agents instead.
- Never silently switch away from the listed models. If a required model is unavailable, report it and ask before substituting.
- On an error, continue the existing thread rather than opening a new chat or thread; a new thread is only warranted when the old one is stuck after retries, or when the quota for that model is spent and the work has to go elsewhere.
- If a Hydrogen account is rate limited or unavailable, move to another numbered antigravity account. Never reach for a pro antigravity model or the `vega_pro` account instead. Once a task has cleared the bar, never drop its final check just to keep moving; say the check is outstanding.
- Never ask a DeepSeek sub-agent for a visual verdict on a screenshot, image, mockup or rendered UI. Hydrogen gives that read. If Hydrogen capacity is gone, report the visual check as not done rather than substituting a guess.
- If DeepSeek V4.1 Flash is unavailable for coding execution, stop and ask Rohit; never hand coding execution to Gemini 4 Hydrogen or any other model without his explicit authorization.
- The newest user instruction in chat overrides these defaults.
