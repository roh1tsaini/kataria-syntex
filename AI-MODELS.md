# AI models for agents

## Muse Ember 1.1 expiry (15 December 2026)

Muse Ember 1.1 (`muse-ember-1.1`) may be used **only until Tuesday, 15 December 2026 at 11:59 PM PT (UTC-8)**.

- **Until that cutoff:** split roles across both models below — use Muse Ember 1.1 for implementation and targeted fixes, and DeepSeek V4.1 Flash for audits, deep reasoning, architecture or spec reviews, final checks and visual verdicts.
- **Fallback before the cutoff:** if Muse Ember 1.1 is unavailable, run implementation on DeepSeek V4.1 Flash instead. If DeepSeek V4.1 Flash is unavailable, run audits, final checks and visual verdicts on a second independent Muse Ember 1.1 sub-agent (never the writer's thread). Do not stop and wait unless both models are unavailable.
- **After that cutoff:** do not use `muse-ember-1.1` at all. DeepSeek V4.1 Flash becomes the sole model for every role below (work, audit, final check and visual verdicts). This cutoff is not extended without a fresh instruction from Rohit.

## Coordinator

The main conversation agent is the coordinator. It guides Rohit, splits work into clear tasks, assigns sub-agents, and confirms the result matches the request. It never writes code itself.

## Model roster

| Role                                                                                                                                               | Model               | Model ID                   | Provider instance             | Thinking                      |
| -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- | -------------------------- | ----------------------------- | ----------------------------- |
| Implementation, tests, documentation and targeted fixes (only until the expiry date above)                                                         | Muse Ember 1.1      | `muse-ember-1.1`           | Muse Code (`muse`)            | `reasoningEffort: max` always |
| Audits, deep reasoning, architecture and spec-vs-code analysis, final checks, visual verdicts, fallback before expiry, and sole model after expiry | DeepSeek V4.1 Flash | `deepseek-v4-1-flash-1017` | Mistral Vibe (`mistral_vibe`) | `thinking: max` always        |

From Muse Code (`muse`), use only `muse-ember-1.1` — never use any other Muse model, even as a fallback. Any other model or account is out of scope without Rohit's approval.

## When to pick each model (until expiry)

- **Muse Ember 1.1 (`muse-ember-1.1`):** building well-scoped features, writing clean concurrent or systems code, tests, documentation, straightforward refactors, and applying concrete fixes from an audit.
- **DeepSeek V4.1 Flash (`deepseek-v4-1-flash-1017`):** auditing another sub-agent's work, hard debugging and root-cause analysis, cross-file or spec-vs-code audits, architectural or state-machine design, final checks, and visual sign-off.
- After the expiry date, DeepSeek V4.1 Flash handles both groups; separate sub-agents still isolate writing, auditing and final checking.

## Work flow

1. **Implementation sub-agent does the work.** Until expiry, use Muse Ember 1.1 for coding, documentation, tests and routine exploration, and use DeepSeek V4.1 Flash up front when a task starts with hard debugging, deep reasoning or architectural design. After expiry, use DeepSeek V4.1 Flash. Split independent pieces across sub-agents.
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

- `muse-ember-1.1` never runs below `reasoningEffort: max`, and `deepseek-v4-1-flash-1017` never runs below `thinking: max`.
- Never lower thinking effort to save time. Split the work across more sub-agents instead.

## Errors and threads

Continue the thread that errored; send `continue` and let it resume with its context. A new chat starts from nothing, so the briefing and reasoning get paid for twice.

- Retry two or three times before calling a thread stuck. If it stays stuck, start a fresh thread that carries the findings so far, and say why.
- Quota is the one exception: a new thread cannot fix it. Stop and ask Rohit.

## Vision

Every screenshot, image, mockup, chart or rendered UI state that needs a verdict goes to a DeepSeek V4.1 Flash sub-agent that did not write the change (falling back to an independent Muse Ember 1.1 sub-agent before expiry only if DeepSeek is unavailable), and it reports what it sees against the design docs. If a visual check cannot be made, report it as not done rather than guessing.

## Concurrency and machine load

- Summon as many sub-agents as the work needs. There is no count limit; split by independent piece, never by number.
- Builds, Playwright suites, repo-wide typecheck, lint, tests and installs run locally whenever the work needs them, alongside sub-agents. Never defer them to CI, and never wait for other sub-agents to finish first.

## Sub-agent briefs

- Documentation briefs point the writer to [AGENTS.md](AGENTS.md) Section 1.1 and Section 2.4 docs-only checks.
- UI and design changes follow [apps/app/design.md](apps/app/design.md) Section 1 Design quality bar.

## Guardrails

- Check live capabilities before the first delegation so each needed model and its max thinking option exist. Before the expiry date, check both `muse-ember-1.1` and `deepseek-v4-1-flash-1017`. After expiry, check `deepseek-v4-1-flash-1017` only.
- Never use `muse-ember-1.1` after the expiry date above, and never use any other model from Muse Code (`muse`).
- Keep Muse Code web search off (`tools.web_search.mode: "off"` in Muse settings) because it costs money.
- Never assign execution to any model outside this roster without Rohit's approval. The only authorised fallback switches are between `muse-ember-1.1` and `deepseek-v4-1-flash-1017` when the assigned model is unavailable before expiry, and switching everything to `deepseek-v4-1-flash-1017` after expiry. If both are unavailable (or DeepSeek is unavailable after expiry), stop and ask Rohit.
- Never switch models silently beyond those authorised rules. Report any fallback use or other switch to Rohit.
- Once work qualifies for the final check, never drop it; say it is outstanding.
- Newest user instruction wins.
