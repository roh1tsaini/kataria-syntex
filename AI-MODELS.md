# AI models for agents

## Coordinator

The main conversation agent is the coordinator. It guides Rohit, splits work into clear tasks, assigns sub-agents, and confirms the result matches the request. It never writes code itself.

## Model roster

| Role                                  | Model               | Exact model string                      | Provider + instance           | Thinking                |
| ------------------------------------- | ------------------- | --------------------------------------- | ----------------------------- | ----------------------- |
| All work, then the audit of that work | DeepSeek V4.1 Flash | `mistral_vibe/deepseek-v4-1-flash-1017` | Mistral Vibe (`mistral_vibe`) | `thinking: max`, always |

DeepSeek does every part of every task: the work, the audit of that work, the final check and each visual verdict. Any other model or account is out of scope.

## Work flow

1. **DeepSeek does the work.** Coding, documentation, tests, research, exploration. Split independent pieces across sub-agents.
2. **A second DeepSeek audits it.** A sub-agent that did not write it looks for bugs, edge cases, wrong assumptions and drift from the request. The writer fixes what it finds. This is where most checking happens.
3. **A third DeepSeek gives the final check** when the next section says so. It reads the audited result as a finished product: code, UI, screenshots and interaction states. Findings go back to the sub-agent that owns the work.

Do not skip step 2, and do not open step 3 for every task.

## When the final check runs

Send it:

- Anything Rohit will see: layout, UI, interaction, motion, light and dark themes, phone and wide.
- Large or risky changes: many files, shared code, auth, permissions, migrations, money, data loss, security.
- Work about to land: a PR, a merge, a release, or a hand-off Rohit will act on.
- Work where the audit came back thin or could not settle something.

Skip it:

- Trivial edits: a typo, a one-line fix, formatting or lint only.
- Documentation and comments with no behaviour.
- Small internal refactors and throwaway exploration.
- Any task Rohit says to run without it.

When a task sits near the line, treat it as small.

## Thinking levels

- DeepSeek never runs below `thinking: max`.
- Never lower it to save time. Split the work across more sub-agents instead.

## Errors and threads

Continue the thread that errored; send `continue` and let it resume with its context. A new chat starts from nothing, so the briefing and reasoning get paid for twice.

- Retry two or three times before calling a thread stuck. If it stays stuck, start a fresh thread that carries the findings so far, and say why.
- Quota is the one exception: a new thread cannot fix it. Stop and ask Rohit.

## Vision

DeepSeek signs off vision too. Every screenshot, image, mockup, chart or rendered UI state that needs a verdict goes to a DeepSeek sub-agent that did not write the change, and it reports what it sees against the design docs. If a visual check cannot be made, report it as not done rather than guessing.

## Concurrency and machine load

- Summon as many sub-agents as the work needs. There is no count limit; split by independent piece, never by number.
- Builds, Playwright suites, repo-wide typecheck, lint, tests and installs run locally whenever the work needs them, alongside sub-agents. Never defer them to CI, and never wait for other sub-agents to finish first.

## Sub-agent briefs

- Documentation briefs point the writer to [AGENTS.md](AGENTS.md) Section 1.1 and Section 2.4 docs-only checks.
- UI and design changes follow [apps/app/design.md](apps/app/design.md) Section 1 Design quality bar.

## Guardrails

- Check live capabilities before the first delegation: DeepSeek available, and the thinking value above still exists.
- Never assign coding execution to any other model without Rohit's approval; if DeepSeek is unavailable, stop and ask.
- Never switch models silently. Report the problem and ask.
- Once work qualifies for the final check, never drop it; say it is outstanding.
- Newest user instruction wins.
