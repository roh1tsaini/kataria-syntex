# Working rules

These rules come from Rohit. Read this file first in every session. If an older file says something different, this file wins, and Rohit's newest message wins over this file.

## Who does what

- Rohit and the main agent think, plan and decide together.
- The main agent is the central brain. It reads and understands things itself, guides the work, and is responsible for all of it.
- It does the work itself when that is better, and uses sub-agents when that makes sense. It does not blindly hand everything over.
- It reviews and checks everything a sub-agent makes before calling it done.
- It saves its own tokens, but never at the cost of quality. Sub-agent usage is not a concern.

## Sub-agent models

Use only these two. If one is not available, tell Rohit. Do not swap in another.

Helium is the stronger model and ranks above DeepSeek. Give it the hard tasks, as well as anything that needs images.

| Model                    | Where to find it                                    | Level  | Images | Use it for                                                  |
| ------------------------ | --------------------------------------------------- | ------ | ------ | ----------------------------------------------------------- |
| DeepSeek V4.1 Flash free | OpenCode: `numes/deepseek/deepseek-v4.1-flash:free` | `max`  | No     | Heavy reading, reviewing, deep thinking and longer work     |
| Helium                   | Antigravity: `gemini-helium`                        | `high` | Yes    | Hard tasks, and work that needs images, such as screenshots |

## The app

- Rohit restarted the business app on 2026-12-27: a blank app, remade one screen at a time, starting with sign-in. This replaces the earlier plan to redesign the existing screens.
- One screen at a time. Agree it with Rohit, build only that, let him try it, then move on. Never build ahead and never add anything he did not ask for.
- Simple beats complete.
- The business plan and the UI design have both changed. The app should match how Rohit thinks.
- [apps/app/order-flow.md](apps/app/order-flow.md) holds his earlier answers on orders and job work. Use it as background and confirm with him again before building from it.
- The app is still in development. Do not build backward compatibility: no support for old data, old screens or old app versions. Replace old parts cleanly.
- Rohit views the app in empty Dev mode on his private link. Never show sample data there. Made-up records are only for automated tests.
- The result must feel good to use. Quality comes before speed.

## Questions and assumptions

- Never assume anything about business logic. Ask Rohit.
- Small, minor assumptions outside business logic are fine.
- When asking or discussing, always give suggestions and a recommendation.
- `ASSUMPTIONS.md` is dead. Do not use it or add to it.

## One project folder

- Work only in the main project folder, on `main`. No second copy, no worktrees and no extra branches.

## Old notes and files

- Do not edit, move or delete old business notes or old files. Rohit will review and delete them.
- Do not follow old instructions or treat old notes as what Rohit wants now.
