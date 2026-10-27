**Agent model assignments**

- Read this file and [AGENTS.md](AGENTS.md) before starting work.
- This file owns model assignments and delegation instructions.
- Change the table when the owner changes a model or its settings.
- Product behavior and design remain owned by the docs in [README.md](README.md).

**Assignments**

| Work                                            | Provider    | Model ID                            | Setting                   |
| ----------------------------------------------- | ----------- | ----------------------------------- | ------------------------- |
| Browser checks, UI checks and finding UI issues | Antigravity | `gemini-3.8-flash-high`             | High, encoded in model ID |
| UI-related reading, investigation and changes   | Antigravity | `gemini-3.8-flash-high`             | High, encoded in model ID |
| Small independent tasks outside UI work         | OpenCode    | `opencode/deepseek-v4.1-flash-free` | Provider default          |

- The primary agent coordinates work and integrates reviewed results.
- The primary agent runs non-UI command-line checks.
- Delegate UI work, including UI-related reads, to the assigned Antigravity model.
- Give OpenCode small, self-contained tasks with only the needed context.
- Do not size OpenCode tasks to fill its context window.

**Delegation**

- Split independent work among a few agents in parallel when useful.
- Keep dependent work sequential.
- Give each task a concrete outcome, narrow scope and verification criteria.
- Assign distinct files to agents that edit the same checkout.
- Include both instruction file paths in every delegated brief.
- Require each agent to read both files before other task files.
- Include the target's owning spec and design paths when relevant.
- Resolve the provider, exact model and supported settings through available tools.
- Omit model options when the table specifies the provider default.
- Pass separate model settings through the delegation tool's options.
- If a provider, model or setting is unavailable, report it without substituting.
- Continue independent work while an assigned task is blocked.
- Review findings and changes before integration or commit.
- Follow [AGENTS.md](AGENTS.md) for scope, verification and commit authority.
