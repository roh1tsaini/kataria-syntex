# Delegated model use

The main conversation agent talks with the owner, splits work into small self-contained assignments, delegates execution, and reviews results. Run at most four delegated agents at once.

## Default models

Use `providerInstanceId: "codex"` and `driverKind: "codex"` for these defaults:

- `gpt-6.2-sol` (Sol 6.2): hard audits, bug hunting, performance diagnosis, security and edge-case reviews, and re-checking complex fixes.
- `gpt-6.1-terra` (Terra 6.1): normal work, implementation, UI polish, bug fixes, tests and refactoring.

## Writing model

Use `providerInstanceId: "antigravity"` and `driverKind: "antigravity"` for documentation writing:

- `gemini-4-neon` (Gemini 4 Neon): writing, rewriting and cleaning up docs. This covers `spec.md`, `design.md`, `backlog.md`, `README.md` and `DEPLOY.md`: removing filler, dead content and duplicates, and making docs easier to read. Set its thinking with `thought_level` (`low`, `medium`, `high` or `xhigh`). Use `high` for large or rule-heavy docs such as `spec.md`.

Code changes that come with a doc update still go to the Codex defaults above.

Every documentation brief must point the writer to [AGENTS.md](AGENTS.md) Section 1.1 and Section 2.4 docs-only checks.

## Thinking level

Choose the thinking level to fit each task. Use `reasoningEffort` for Codex models, `thought_level` for Neon, or the target model's supported thinking option. For `gpt-6.2-sol` and `gpt-6.1-terra`, use any supported level:

| Level                   | Suitable work                                                                                                                 |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `low`                   | Simple doc updates, small mechanical edits, quick targeted lookups.                                                           |
| `medium`                | Ordinary single-area implementation, UI styling updates, routine reviews.                                                     |
| `high`                  | Multi-file implementation, non-trivial bug fixes, performance and security audits, thorough reviews.                          |
| `xhigh`, `max`, `ultra` | Deep root-cause debugging, intricate concurrency or state investigations, or high-risk audits that justify maximum reasoning. |

## Guardrails

- Check live tool and provider capabilities before the first delegation in a session to confirm supported models and thinking options.
- Never silently switch from the owner's selected models or provider. If unavailable, report it and ask before substituting.
- The newest owner instruction in chat overrides these defaults.
