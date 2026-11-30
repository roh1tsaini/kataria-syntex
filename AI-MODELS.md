# AI models for agents

## Coordinator and sub-agent roles

The main conversation agent is the coordinator. It talks with Rohit, gives guidance and recommendations, breaks work into clear tasks, assigns and controls sub-agents, and reviews finished work to confirm it is right and matches what Rohit asked for. The main agent does not write code directly; sub-agents handle coding, research, documentation, reviews and other tasks.

## Model roster

| Role                                    | Model                | Exact model string                             | Provider     | Thinking options                       |
| --------------------------------------- | -------------------- | ---------------------------------------------- | ------------ | -------------------------------------- |
| Non-vision work                         | GLM 5.3              | `mistral_vibe/zai-glm-5-3`                     | Mistral Vibe | `low`, `high`, `max`                   |
| Vision work                             | GLM 5.3 Flash        | `mistral_vibe/zai-glm-5-3-flash`               | Mistral Vibe | `low`, `high`, `max`                   |
| Vision work                             | DeepSeek V4.1 Flash  | `mistral_vibe/deepseek-v4-1-flash-1017`        | Mistral Vibe | `off`, `low`, `high`, `max`            |
| Slow background, UI coding and guidance | Kimi K3.1 Pro (free) | `opencode/numes/moonshotai/kimi-k3.1-pro:free` | OpenCode     | `none`, `low`, `medium`, `high`, `max` |

## Task selection

- **GLM 5.3**: Use for non-vision sub-agent tasks, including general coding, research, codebase exploration, documentation updates, agentic tasks and code reviews. Every documentation brief must point the writer to [AGENTS.md](AGENTS.md) Section 1.1 and Section 2.4 docs-only checks.
- **GLM 5.3 Flash and DeepSeek V4.1 Flash**: Use for visual inspection, screenshots, UI/UX and layout reviews, browser checks, and cross-checking other models' work. Visual criteria: see Cross-checking and review.
- **Kimi K3.1 Pro (free)**: Use for slow background tasks, UI coding and deeper design or technical guidance. Because it is slow, assign it background work rather than quick, time-sensitive tasks.

## Cross-checking and review

- Use models to check each other's work to catch mistakes, bugs, visual flaws, spec mismatches or anything wrong.
- For UI and design changes, follow [apps/app/design.md](apps/app/design.md) Section 1 Design quality bar (phone and wide viewports, light and dark themes, corner radii, motion, readability) and use the vision models (GLM 5.3 Flash and DeepSeek V4.1 Flash) for independent visual review.
- Reviewers report findings; the assigned coding sub-agent applies agreed fixes.

## Concurrency, heavy compute and thinking levels

- **Parallelism**: Run at most 6 sub-agents at once across all models.
- **Heavy compute, builds and browser tests**: Run browser tests, builds or other heavy compute tasks only when 1 to 2 sub-agents (models) are working, never while a larger batch of sub-agents is active.
- **Thinking levels**: Pick a supported thinking option for each model to match task complexity after checking live capabilities.

## Guardrails

- Check live provider and model capabilities before the first delegation in a session to confirm the listed models are available and pick supported thinking options.
- Never silently switch away from the listed models. If a required model is unavailable, report it and ask before substituting.
- The newest user instruction in chat overrides these defaults.
