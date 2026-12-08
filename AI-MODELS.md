# AI models for agents

## Coordinator

The main conversation agent is the coordinator. It guides Rohit, splits work into clear tasks, assigns sub-agents, and confirms the result matches the request. It never writes code itself.

## Model roster

| Role                                                                                                                                                                    | Model                 | Model ID                              | Provider instance             | Thinking               |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- | ------------------------------------- | ----------------------------- | ---------------------- |
| Implementation, tests, documentation, straightforward refactors and applying concrete fixes, for as long as it remains available                                        | Muse Ember 1.1 (free) | `openrouter/meta/muse-ember-1.1:free` | OpenCode (`opencode`)         | `variant: max` always  |
| Audits, deep reasoning, architecture and spec-vs-code analysis, final checks, visual verdicts, and the automatic fallback whenever Muse Ember 1.1 (free) is unavailable | DeepSeek V4.1 Flash   | `deepseek-v4-1-flash-1017`            | Mistral Vibe (`mistral_vibe`) | `thinking: max` always |

From OpenCode (`opencode`), use ONLY `openrouter/meta/muse-ember-1.1:free` — never use any other OpenCode model or Muse Code (`muse`), even as a fallback. Any other model or account is out of scope without Rohit's approval.

## When to pick each model

- **Muse Ember 1.1 (free) (`openrouter/meta/muse-ember-1.1:free`, `variant: max`):** implementation, tests, documentation, straightforward refactors, and applying concrete fixes — for as long as it remains available.
- **DeepSeek V4.1 Flash (`deepseek-v4-1-flash-1017`, `thinking: max`):** audits, deep reasoning, architecture and spec-vs-code analysis, final checks, visual verdicts, and the automatic fallback whenever Muse Ember 1.1 (free) is unavailable.
- If DeepSeek V4.1 Flash is unavailable, run audits, final checks and visual verdicts on a second independent Muse Ember 1.1 (free) sub-agent, never on the writer's thread. Do not stop and wait unless both models are unavailable.

## Work flow

1. **Implementation sub-agent does the work.** Use Muse Ember 1.1 (free) for coding, documentation, tests and routine exploration, and use DeepSeek V4.1 Flash up front when a task starts with hard debugging, deep reasoning or architectural design. If Muse Ember 1.1 (free) is unavailable, move the work to DeepSeek V4.1 Flash and tell Rohit about the switch. Split independent pieces across sub-agents.
2. **A separate auditing sub-agent checks it.** Use DeepSeek V4.1 Flash (always a sub-agent that did not write the change) to look for bugs, edge cases, wrong assumptions and drift from the spec or request. Send findings back to the writer to fix. This is where most checking happens. When DeepSeek V4.1 Flash is unavailable, a second independent Muse Ember 1.1 (free) sub-agent audits instead.
3. **A separate final-check sub-agent signs it off** when the next section says so. Use DeepSeek V4.1 Flash (a fresh sub-agent that neither wrote nor audited the change) to review the audited result as a finished product: code, UI, screenshots and interaction states. Findings go back to the sub-agent that owns the work. When DeepSeek V4.1 Flash is unavailable, a fresh independent Muse Ember 1.1 (free) sub-agent runs this check instead.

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

- `openrouter/meta/muse-ember-1.1:free` never runs below `variant: max`, and `deepseek-v4-1-flash-1017` never runs below `thinking: max`.
- Never lower thinking effort to save time. Split the work across more sub-agents instead.

## Errors and threads

Continue the thread that errored; send `continue` and let it resume with its context. A new chat starts from nothing, so the briefing and reasoning get paid for twice.

- Retry two or three times before calling a thread stuck. If it stays stuck, start a fresh thread that carries the findings so far, and say why.
- Quota is the one exception: a new thread cannot fix it. Stop and ask Rohit.

## Vision

Every screenshot, image, mockup, chart or rendered UI state that needs a verdict goes to a DeepSeek V4.1 Flash sub-agent that did not write the change (a second independent Muse Ember 1.1 (free) sub-agent only when DeepSeek is unavailable), and it reports what it sees against the design docs. If a visual check cannot be made, report it as not done rather than guessing.

## Concurrency and machine load

- Summon as many sub-agents as the work needs. There is no count limit; split by independent piece, never by number.
- Builds, Playwright suites, repo-wide typecheck, lint, tests and installs run locally whenever the work needs them, alongside sub-agents. Never defer them to CI, and never wait for other sub-agents to finish first.

## Sub-agent briefs

- Documentation briefs point the writer to [AGENTS.md](AGENTS.md) Section 1.1 and Section 2.4 docs-only checks.
- UI and design changes follow [apps/app/design.md](apps/app/design.md) Section 1 Design quality bar.

## Guardrails

- Check live capabilities before the first delegation so each needed model and its max thinking option exist: `openrouter/meta/muse-ember-1.1:free` with `variant: max`, and `deepseek-v4-1-flash-1017` with `thinking: max`.
- Never assign execution to any model outside this roster without Rohit's approval. The only authorised switches are DeepSeek V4.1 Flash taking over implementation, an audit, a final check or a visual verdict when Muse Ember 1.1 (free) is unavailable, and a second independent Muse Ember 1.1 (free) sub-agent taking over an audit, final check or visual verdict when DeepSeek V4.1 Flash is unavailable. If both are unavailable, stop and ask Rohit.
- Never switch models silently. Report any fallback use or other switch to Rohit.
- Once work qualifies for the final check, never drop it; say it is outstanding.
- Newest user instruction wins.
