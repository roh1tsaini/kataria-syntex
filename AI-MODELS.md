# AI models for agents

The main conversation agent talks with Rohit, does work directly when that is quickest, and delegates small self-contained assignments when parallel work helps.

Do not hardcode provider instances, driver kinds, or similar runtime identifiers. Check live provider and model capabilities before the first delegation in a session and pick the matching available model and its supported thinking option.

## Model selection by task

- **Opus 5.5** (`medium` or `high` only, based on complexity): Use for hard work (bug hunting, performance issues, security, edge cases, complex work), audits, and creative work (designing, UI design, UI changes, complex 3D and SVG work). If Opus 5.5 is not available, switch to **Neon** for the same work.
- **Neon** (`medium`, `high`, or `xhigh` based on complexity): Use for documentation, copywriting, website content, updating documents, cleaning filler or dead content from documents, and any other text written for people to read (not for reading or searching codebase files). Every documentation brief must point the writer to [AGENTS.md](AGENTS.md) Section 1.1 and Section 2.4 docs-only checks.
- **DeepSeek (Mistral Vibe, at `max`) and Hydrogen (Google, at `high`)**: Use for all regular work, including general coding, agentic tasks, searching or finding things, and daily work such as taking screenshots, to avoid burning other models. Guide them properly with clear direction. When reviewing or auditing their work, use whichever model above fits the task.

## Design work and design reviews

- **Opus 5.5** designs and builds every UI change, following [apps/app/design.md](apps/app/design.md) Section 1 Design quality bar.
- Before design work is accepted, send it to **Neon** and **DeepSeek** for independent feedback, review and critique. Each reviewer looks for design flaws: mismatched or inconsistent UI, wrong corner radii, weak or missing motion, poor readability, and phone and wide layout problems.
- Opus 5.5 applies the agreed fixes. Reviewers report; they do not redesign.

## Concurrency and thinking levels

- **Parallelism**: Keep delegated agents to at most four running at once across all models.
- **Thinking levels**: Set each delegated agent's supported thinking option within the allowed levels listed for that model above, matching task complexity.

## Guardrails

- Check live tool and provider capabilities before the first delegation in a session to confirm available models and thinking options, without hardcoding instances or drivers.
- Never silently switch away from the selected models except for the explicit **Opus 5.5** to **Neon** fallback. If any other required model is unavailable, report it and ask before substituting.
- The newest user instruction in chat overrides these defaults.
