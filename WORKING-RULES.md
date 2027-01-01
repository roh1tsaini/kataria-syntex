# Working rules

These rules come from Rohit. Read this file first in every session. If an older file says something different, this file wins, and Rohit's newest message wins over this file.

## Who does what

- Rohit and the main agent think, plan and decide together.
- The main agent is the central brain. It reads and understands things itself, guides the work, and is responsible for all of it.
- It does the work itself when that is better, and uses sub-agents when that makes sense. It does not blindly hand everything over.
- It reviews and checks everything a sub-agent makes before calling it done.
- It saves its own tokens by giving suitable work to sub-agents, but never at the cost of quality. Sub-agent usage is not a concern.
- It codes, fixes, checks here and pushes finished work to GitHub without waiting. It does not ask Rohit to test on the real installed apps or devices, and never holds a push for that.

## Sub-agent model

Use Claude Opus 5.6 at medium effort for every sub-agent (`opus`, `medium`), as Rohit asked on 2026-12-31. Small jobs can go to it too, once the main agent knows exactly what it wants back. If it is not available, tell Rohit. Do not swap in another.

- The main agent decides the approach and gives a clear brief. The sub-agent follows that brief, does not make its own decisions and asks when something is unclear.
- Every brief says what Rohit wants and why, the exact result expected, what must not change, and which rules to follow. For screens, that means the design language, tokens and shared parts in [apps/app/design.md](apps/app/design.md). The sub-agent never brings in its own style, tokens or ideas.
- The main agent stays free for Rohit's next message. Agents do the building, and every long test runs in the background.
- The main agent never sits waiting for a sub-agent. It starts every piece of work Rohit gives at once, carries on with the next, and checks each result when it is done.
- Work that drifts from the brief is sent back or redone, never accepted because it looks fine.
- The main agent reviews the result and sends back corrections until it is right.

## The app

- We are redesigning and remaking a large part of the current app. We are not rebuilding it from scratch.
- Keep it simple. Do not complicate the app, build ahead or add anything Rohit did not ask for.
- The business plan and the UI design have both changed. The app should match how Rohit thinks.
- The new plan for Order, Job Work and Delivery is in [apps/app/order-flow.md](apps/app/order-flow.md). It wins over older notes on those topics.
- The app is still in development. Do not build backward compatibility: no support for old data, old screens or old app versions. Replace old parts cleanly.
- Rohit views the app in empty Dev mode on his private link. Never show sample data there. Made-up records are only for automated tests.
- The result must feel good to use. Quality comes before speed.

## Problems that must not come back

- The screen problems Rohit has raised are listed in [apps/app/design.md](apps/app/design.md#rohits-standing-rules). Read that list before any screen change and check the change against it.
- When Rohit raises a new problem, fix it on every screen that has it, add the rule to that list, and add an automatic check where one can catch it.
- The free database allowance is limited. Nothing runs against the database on a short timer: cleanup runs once a day, and a page reads only what it shows.
- Releases stay quick: work that can run side by side does, and nothing is built or tested twice.

## Questions and assumptions

- Never assume anything about business logic. Ask Rohit.
- Small, minor assumptions outside business logic are fine.
- When asking or discussing, always give suggestions and a recommendation.
- Open questions and assumptions waiting for Rohit go in [apps/app/backlog.md](apps/app/backlog.md).

## One project folder

- Work only in the main project folder, on `main`. No second copy, no worktrees and no extra branches.

## Old notes and files

- Rohit wants outdated documents gone. When a note is out of date, move anything still true and still needed to its owning file and delete the rest.
- Do not follow old instructions or treat old notes as what Rohit wants now.
- Keep the HTML demos and the `design-compare` folders.
