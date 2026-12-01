# AI models for agents

## Coordinator and sub-agent roles

The main conversation agent is the coordinator. It talks with Rohit, gives guidance and recommendations, breaks work into clear tasks, assigns and controls sub-agents, and reviews finished work to confirm it is right and matches what Rohit asked for. The main agent does not write code directly; sub-agents handle coding, research, documentation, reviews and other tasks.

## Model roster

| Role                                                       | Model                | Exact model string                             | Provider     | Thinking options                       |
| ---------------------------------------------------------- | -------------------- | ---------------------------------------------- | ------------ | -------------------------------------- |
| All coding execution, plus research and vision support     | DeepSeek V4.1 Flash  | `mistral_vibe/deepseek-v4-1-flash-1017`        | Mistral Vibe | `off`, `low`, `high`, `max`            |
| Issue finding, audits and cross-checks for non-vision work | GLM 5.3              | `mistral_vibe/zai-glm-5-3`                     | Mistral Vibe | `low`, `high`, `max`                   |
| Issue finding, audits and cross-checks for vision and UI   | GLM 5.3 Flash        | `mistral_vibe/zai-glm-5-3-flash`               | Mistral Vibe | `low`, `high`, `max`                   |
| Slow background research and deeper design guidance        | Kimi K3.1 Pro (free) | `opencode/numes/moonshotai/kimi-k3.1-pro:free` | OpenCode     | `none`, `low`, `medium`, `high`, `max` |

## Task selection

- **DeepSeek V4.1 Flash**: the only model for coding execution, meaning writing and editing code, documentation and tests. Also the default worker for research, codebase exploration and agentic tasks. Split work into independent pieces and run several DeepSeek sub-agents at the same time. Every documentation brief must point the writer to [AGENTS.md](AGENTS.md) Section 1.1 and Section 2.4 docs-only checks.
- **Never assign coding execution to GLM 5.3, GLM 5.3 Flash or any other model.** A fallback happens only when Rohit explicitly authorizes it, such as when DeepSeek is unavailable; ask before substituting, per Guardrails.
- **GLM 5.3**: non-vision. Finds issues in and independently cross-checks DeepSeek's code, research and documentation work: bugs, edge cases, wrong assumptions and spec mismatches. Read-only review role, not coding execution.
- **GLM 5.3 Flash**: vision and UI. Finds issues in and independently cross-checks DeepSeek's visual and UI work, including screenshots, layout, interaction states and browser checks. Read-only review role, not coding execution.
- **Kimi K3.1 Pro (free)**: slow background research, issue finding, and deeper design or technical guidance. Read-only guidance and audits, not coding execution. Because it is slow, assign it background work rather than quick, time-sensitive tasks.

## Cross-checking and review

- Give different models the same review or issue-finding task in parallel against DeepSeek's work, so their different perspectives catch bugs, visual flaws, edge cases and spec mismatches.
- The model that did the work never reviews it. Coding execution comes from DeepSeek V4.1 Flash, so issue finding, audits and reviews go to GLM 5.3 for non-vision work, GLM 5.3 Flash for vision and UI work, and Kimi K3.1 Pro for slower, deeper design and technical audits.
- For UI and design changes, follow [apps/app/design.md](apps/app/design.md) Section 1 Design quality bar (phone and wide viewports, light and dark themes, corner radii, motion, readability). GLM 5.3 Flash does the independent visual review of the UI work DeepSeek V4.1 Flash ships.
- Reviewers report findings; the assigned DeepSeek sub-agent applies agreed fixes.

## Concurrency, heavy compute and thinking levels

- **Parallelism**: Run at most 6 sub-agents at once across all models.
- **Coding runs in parallel DeepSeek sub-agents**: DeepSeek V4.1 Flash takes every coding assignment; run several DeepSeek sub-agents at once for independent coding, documentation, research and test pieces.
- **Parallel issue finding and cross-checks**: run GLM 5.3, GLM 5.3 Flash and Kimi K3.1 Pro against the same DeepSeek work at the same time, splitting the review by non-vision work, vision and UI work, and slow deeper audits.
- **Heavy compute, builds and browser tests**: Run browser tests, builds or other heavy compute tasks only when 1 to 2 sub-agents (models) are working, never while a larger batch of sub-agents is active.
- **Thinking levels**: Pick a supported thinking option for each model to match task complexity after checking live capabilities.

## Guardrails

- Check live provider and model capabilities before the first delegation in a session to confirm the listed models are available and pick supported thinking options.
- Never silently switch away from the listed models. If a required model is unavailable, report it and ask before substituting.
- If DeepSeek V4.1 Flash is unavailable for coding execution, stop and ask Rohit; never hand coding execution to GLM 5.3, GLM 5.3 Flash, Kimi K3.1 Pro or another model without his explicit authorization.
- The newest user instruction in chat overrides these defaults.
