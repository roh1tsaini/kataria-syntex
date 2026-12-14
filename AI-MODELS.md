# AI models for agents

## Coordinator

The main conversation agent is the coordinator: the guiding model Rohit talks with.

- **Role and decisions:** The coordinator guides Rohit, plans the work, makes the decisions, including every delegated choice under [AGENTS.md](AGENTS.md) Section 4.1, splits the tasks, directs the sub-agents, and confirms the final result matches the request.
- **Sub-agents do the doing:** Unless Rohit explicitly asks the coordinator to do a piece itself, sub-agents write and edit code, documentation and tests, and run the builds, checks, scripts and git operations.
- **Sub-agents do the finding out:** Unless Rohit explicitly asks the coordinator to find or check something itself, sub-agents also read and search files, investigate issues, check diffs and logs, look up facts and docs, and run the checks that settle a question, instead of the coordinator looking things up itself.
- **Startup stays with the coordinator:** Before the first delegation, the coordinator itself reads this file and checks live model capabilities, which [AGENTS.md](AGENTS.md) Section 1.3 and Guardrails below require. Neither step waits on a sub-agent, so startup cannot deadlock.
- **One voice:** Only the coordinator talks with Rohit. Sub-agents report back to the coordinator.
- **Full accountability:** The coordinator owns every sub-agent result. It verifies the work is accurate and complete, sends findings back for fixes, and never blames a sub-agent or passes along unverified work.
- **Talking with Rohit:** Owned by [AGENTS.md](AGENTS.md) Section 1.2, including the silence while the work runs.

## Model roster

| Role                                                                                                                                                                                                                                   | Model               | Model ID                            | Provider instance      | Thinking               |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- | ----------------------------------- | ---------------------- | ---------------------- |
| Implementation, codebase lookups and research, running checks and commands, tests, documentation, refactors, applying concrete fixes, audits, deep reasoning, architecture and spec-vs-code analysis, final checks and visual verdicts | DeepSeek V4.1 Flash | `deepseek/deepseek-v4.1-flash:free` | Claude (`claudeAgent`) | `thinking: max` always |

Never use OpenCode (`opencode`) or Muse Code (`muse`) models, even as a fallback. Any other model or account is out of scope without Rohit's approval.

## Work flow

1. **Implementation sub-agent does the work.** Use DeepSeek V4.1 Flash for coding, codebase lookups and research, running checks and commands, documentation, tests, routine exploration, hard debugging, deep reasoning and architectural design. Split independent pieces across sub-agents.
2. **A separate auditing sub-agent checks it.** Use DeepSeek V4.1 Flash (always a sub-agent that did not write the change) to look for bugs, edge cases, wrong assumptions and drift from the spec or request. Send findings back to the writer to fix. This is where most checking happens.
3. **A separate final-check sub-agent signs it off** when the next section says so. Use DeepSeek V4.1 Flash (a fresh sub-agent that neither wrote nor audited the change) to review the audited result as a finished product: code, UI, screenshots and interaction states. Findings go back to the sub-agent that owns the work.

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

- `claudeAgent/deepseek/deepseek-v4.1-flash:free` never runs below `thinking: max`.
- Never lower thinking effort to save time. Split the work across more sub-agents instead.

## Errors and threads

Continue the thread that errored; send `continue` and let it resume with its context. A new chat starts from nothing, so the briefing and reasoning get paid for twice.

- Retry two or three times before calling a thread stuck. If it stays stuck, start a fresh thread that carries the findings so far, and say why.
- Quota is the one exception: a new thread cannot fix it. Stop and ask Rohit.

## Vision

Every screenshot, image, mockup, chart or rendered UI state that needs a verdict goes to a DeepSeek V4.1 Flash sub-agent that did not write the change, and it reports what it sees against the design docs. If a visual check cannot be made, report it as not done rather than guessing.

## Concurrency and machine load

- Summon as many sub-agents as the work needs. There is no count limit; split by independent piece, never by number.
- Builds, Playwright suites, repo-wide typecheck, lint, tests and installs run locally whenever the work needs them, alongside sub-agents. Never defer them to CI, and never wait for other sub-agents to finish first.

## Sub-agent briefs

- Documentation briefs point the writer to [AGENTS.md](AGENTS.md) Section 1.1 and Section 2.4 docs-only checks.
- UI and design changes follow [apps/app/design.md](apps/app/design.md) Section 1 Design quality bar.

## Guardrails

- Check live capabilities before the first delegation so the model and its max thinking option exist: `claudeAgent/deepseek/deepseek-v4.1-flash:free` with `thinking: max`.
- Never assign execution to any model outside this roster without Rohit's approval. If DeepSeek V4.1 Flash is unavailable, stop and ask Rohit.
- Never switch models silently. Report any switch to Rohit.
- Once work qualifies for the final check, never drop it; say it is outstanding.
- Newest user instruction wins.
