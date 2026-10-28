**apps/app - backlog**

**Ownership**

- Owns planned implementation and open owner decisions.
- Approved behavior: `spec.md`. UI values and recipes: `design.md`.
- Entries describe work to do; they never claim implementation is complete.
- Remove completed entries in the same change; do not keep a change log.

**Planned implementation**

- TypeScript lint coverage: `eslint.config.mjs` does not parse `.ts`/`.tsx`; keep typecheck and browser checks until the parser supports the installed compiler ([support](https://typescript-eslint.io/users/dependency-versions/)).
- Add the remaining operation screens listed in `spec.md` Part 1 Navigation.
- Color-book sample photos: implement storage and uploads after the photo-retention decision below; current color forms manage text details and recipes.
- Implement roles, saved-entry permissions and Settings invitations from `spec.md` Part 1.
- Data model candidate: `users.role`, `users.status`, `permissions(user_id, key, on)`.
- Add company access checks to list and by-id routes together.
- Add bottom-sheet drag-to-dismiss with an explicit close action.
- Physical Android layout, camera, motion and installation: owner-verified pending.
- Implement scan extraction only after its provider and cost decision is settled.

**TiDB launch work**

- Owner setup: provision the selected Free instance and empty development database; privately configure credentials using [DEPLOY.md](../../DEPLOY.md) Database setup.
- Live verification after setup: apply the fresh migration and run the login, concurrent OTP/QR claim, budget and stock/history checks listed in `../../DEPLOY.md` Database setup. Local contract tests do not establish live database correctness.
- Production readiness: resolve any live transaction failures before production use; the HTTP driver's experimental status is recorded in `spec.md` Section 6.
- Deployment preparation: configure the empty deployment database and GitHub secret using `../../DEPLOY.md`. An explicitly requested deployment must verify the shared API through web, Electron and Android; signed APK/device verification remains pending.
- Backups: after the backup policy below is chosen, automate SQL export delivery and verify restoration into a separate empty database; procedures belong in `../../DEPLOY.md` Backups.
- Capacity: measure database and image growth against `spec.md` Section 11 for the storage horizon below; keep the zero-cost policy.

**TanStack follow-up recommendations**

- Recommended, not implemented: adopt Query first for register/master/history/recycle-bin loading and refresh after saves. Record the cache contract in `spec.md` Section 13 before implementation; scope data by account/company, clear it on account reset and retain online-only writes.
- Consider Table if registers need column visibility, grouping or more complex row models; current registers share app-owned search, filter, sort and paging controls.
- Consider Virtual only if measured long-list scrolling needs it. Keep Zustand for UI state and remembered choices.

**Implementation gaps**

| Area              | Code evidence                                                                                                                                                                                                                                  | Contract/work                                                                                                                    |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Password auth     | `src/server/routes/auth-password.ts`, `src/server/lib/password.ts`, `src/server/routes/auth-otp.ts`, `src/server/routes/auth-shared.ts`, `src/server/db/schema.ts`, `src/main/ui/pages/auth.tsx`, `src/main/ui/components/settings-window.tsx` | Align routes, signup, schema and UI with `spec.md` Section 8                                                                     |
| Permissions       | Business routes and schema have no role checks                                                                                                                                                                                                 | Enforce Part 1 Roles and permissions                                                                                             |
| Telegram delivery | `src/server/auth/otp.ts` sends the owner copy after the provider send                                                                                                                                                                          | Owner channel depends on email/SMS success; align with Section 8                                                                 |
| SMS budget        | `src/server/auth/otp.ts`                                                                                                                                                                                                                       | Daily limits exist; enforce the monthly budget after its open decision                                                           |
| Release guard     | `../../.github/workflows/pipeline.yml` checks all `apps/app/**` and `packages/**` paths                                                                                                                                                        | Guard includes docs and requires a bump for an already-live version; align docs-only pushes with `../../AGENTS.md` Section 4.0.1 |

**Open decisions**

- Yarn texture presentation: review the owner-requested [Sol study](../web/design-compare/sol.html) before any app or website integration. Its trade-name grouping and material appearances are proposals; confirm unresolved labels with samples or supplier specifications before changing stock masters.
- Assumed: color-recipe quantities use grams per kg of yarn, with minutes and Celsius for process settings (`spec.md` Part 1 Masters management).
- Assumed: raw-yarn worker sends use kg; cone counts begin when softening output is known (`spec.md` Part 1 Send to job worker).
- Storage horizon: 10 to 20 years; long-term capacity remains unverified under the selected provider baseline and `../../AGENTS.md` Section 4.2's budget.
- Backup policy: choose a free durable destination, schedule and retention period, including whether daily SQL exports should be delivered through Telegram. Implementation and restore verification are tracked under TiDB launch work above.
- Provider suitability: Pingram durability, India SMS allowance and its shared free-budget wording; evidence: `spec.md` Section 11.
- SMS monthly budget, channel priority and exhausted-budget behavior; do not infer a free India SMS count.
- Scan extraction: on-device tool and any permitted provider fallback; verify allowance before implementation.
- Worker return kg: net yarn or yarn plus PVC tubes; retain the per-worker unknown-basis option until decided.
- Raw material: supplier-box count and tare for direct sale in those boxes.
- Raw material: warn or stay silent for a repeated supplier plus lot no.
- Challan rows without a box: permitted fields.
- Custom challan types: heading, series, direction, columns, stock effect and numbering.
- Statutory challan fields and copy count: confirm with the owner's adviser.
- Party report remarks: meaning and relation to delivery location.
- Sticker labels: field set, print timing, operator and sheet arrangement.
- Retaining scanned photos and sample images.
- Admin revoking another user's session; packer's company scope and per-company permissions.
- Order start-weight hint based on expected gain; formula and default source.
- Prices and billing remain outside stock scope; any expansion needs an owner decision.
- Recycle bin: restoring an entry whose batch has moved onward; company label on bin rows.
- Master deletion: picker visibility and references from saved entries.
- Send-to-worker form's initial color selection.
- Process-board card fields; use the business batch model without inventing metrics.
- Dashboard beyond the current raw-receipt summary: propose after the remaining operation screens are built.

**Print design decisions**

- Challan, carton sticker and sales-report comparisons have no selected direction.
- Files and contents: `../../design-compare/README.md`; comparisons are scratch.

**Website implementation gaps**

- `../web/src/components/home/Hero.tsx`: scrolling shade panel and accent chip use blur; apply `../web/design.md` Section 2.6.
- `../web/src/components/layout/SiteHeader.tsx`: logo glyph uses a 9px radius outside the design ladder.
- `/products/[slug]` needs route error and loading surfaces.
- Product image variants are missing; source files serve at every render size.
- Source image sizes: cotton and polyester 1024x1024; dyed yarn 1024x1536.
- Website fixes belong in `../web`; business-app work never absorbs them automatically.
