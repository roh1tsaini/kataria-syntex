**apps/app - backlog**

**Ownership**

- Owns planned implementation and open owner decisions.
- Approved behavior: `spec.md`. UI values and recipes: `design.md`.
- Entries describe work to do; they never claim implementation is complete.
- Remove completed entries in the same change; do not keep a change log.

**Planned implementation**

- TypeScript lint coverage: `eslint.config.mjs` does not parse `.ts`/`.tsx`; keep typecheck and browser checks until the parser supports the installed compiler ([support](https://typescript-eslint.io/users/dependency-versions/)).
- Add Masters pages after the raw-material register and its History/Recycle bin flows.
- Add the remaining operation and master screens listed in `spec.md` Part 1 Navigation.
- Implement roles, saved-entry permissions and Settings invitations from `spec.md` Part 1.
- Data model candidate: `users.role`, `users.status`, `permissions(user_id, key, on)`.
- Add company access checks to list and by-id routes together.
- Add bottom-sheet drag-to-dismiss with an explicit close action.
- Implement scan extraction only after its provider and cost decision is settled.

**Implementation gaps**

| Area              | Code evidence                                                                                                                                                                                                                                  | Contract/work                                                                                                                    |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Password auth     | `src/server/routes/auth-password.ts`, `src/server/lib/password.ts`, `src/server/routes/auth-otp.ts`, `src/server/routes/auth-shared.ts`, `src/server/db/schema.ts`, `src/main/ui/pages/auth.tsx`, `src/main/ui/components/settings-window.tsx` | Align routes, signup, schema and UI with `spec.md` Section 8                                                                     |
| Permissions       | Business routes and schema have no role checks                                                                                                                                                                                                 | Enforce Part 1 Roles and permissions                                                                                             |
| Telegram delivery | `src/server/auth/otp.ts` sends the owner copy after the provider send                                                                                                                                                                          | Owner channel depends on email/SMS success; align with Section 8                                                                 |
| SMS budget        | `src/server/auth/otp.ts`                                                                                                                                                                                                                       | Daily limits exist; enforce the monthly budget after its open decision                                                           |
| Release guard     | `../../.github/workflows/pipeline.yml` checks all `apps/app/**` and `packages/**` paths                                                                                                                                                        | Guard includes docs and requires a bump for an already-live version; align docs-only pushes with `../../AGENTS.md` Section 4.0.1 |

**Open decisions**

- Assumed: raw-yarn worker sends use kg; cone counts begin when softening output is known (`spec.md` Part 1 Send to job worker).
- Hosting/database: owner is comparing the current Cloudflare baseline, a factory PC with Drive backup, and TiDB; apply `../../AGENTS.md` Section 4.2.
- Storage horizon: 10 to 20 years; image growth and local corruption/outage risk need evaluation before any hosting choice.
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
- Retaining scanned photos and sample images; daily backup delivery to Telegram.
- Admin revoking another user's session; packer's company scope and per-company permissions.
- Order start-weight hint based on expected gain; formula and default source.
- Prices and billing remain outside stock scope; any expansion needs an owner decision.
- Recycle bin: restoring an entry whose batch has moved onward; company label on bin rows.
- Master deletion: picker visibility and references from saved entries.
- Send-to-worker form's initial color selection.
- Process-board card fields; use the business batch model without inventing metrics.
- Dashboard contents: propose only after the other screens are built.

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
