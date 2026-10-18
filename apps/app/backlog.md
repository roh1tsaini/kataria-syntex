# apps/app — backlog

Planned and undecided items for the business app. Nothing here is built.

- A decided item moves into `spec.md` (UI rules into `design.md`) as current state, and leaves this file in the same change.

**Planned (not built)**

- Invitations: only admin issues; a valid invite bypasses the registration pause
- Build order: raw material first (entry, edit, History view, Recycle bin), then the Masters pages
- Roles and permissions: admin — everything, the only role that edits or deletes saved records; packer — packing screen only, add only; the admin's "make challans" grant; data plan: `users.role` + `users.status`, `permissions(user_id, key, on)`
- Per-company access for users: when it lands, by-id business routes must also check the acting company — today any signed-in user reaches every company from the switcher
- Bottom sheets: drag-to-dismiss — dragging a sheet down closes it

**Open decisions (not decided)**

- Raw material: record box count and box weight so raw material can be sold in the supplier's boxes
- Raw material: the same supplier + lot no entered twice — warn like a repeated challan, or stay silent
- Challan rows without a box: which fields they hold
- Daily backup file sent to the admin's Telegram
- Keep the scanned photo with the entry
- Admin logs out any user's device
- Which company a packer packs for
- Other OTP channels and their priority
- Pingram SMS to India numbers: free-tier coverage to check
- Workers AI free allowance: verify before scan is built
- Challan fields to check with your CA: date, number, gstin of both parties if registered, HSN, description, quantity, vehicle, triplicate copies
- Meaning of "remarks" on the party report (ship-to?)
- Sticker labels: content, fields, sheet size, when it prints, who prints
- Other challan types: heading, series, direction, columns, stock effect, numbering
- Suggested start kg on an order = order kg ÷ (1 + typical gain %), shown as a hint only
- Prices and billing: calculation
- Where business setup lives: users and invites, challan types and series, alert limits, SMS cap, Telegram bot link — not Settings
- Recycle bin: what happens when the deleted entry's batch already moved on (sent to worker, packed) — decide with those flows
- Send to job worker: the color the form starts with — no built-in default; decide with that flow
- Recycle bin rows: show which company each deleted record came from
- Master records: what deleting a company, party or quality does — pickers stop offering it, and whether an entry may still reference a deleted master (decide with the Masters pages)

**Dashboard draft (not approved)**

- Today: boxes packed, challans made, kg delivered
- Yarn at job workers with days waiting, red when over the limit
- Orders due soon and overdue
- Stock by stage (kg and cones), filter by owner
- Reject stock count
- Alerts list
- Quick buttons: raw material, send, receive, pack, new challan
- Packer sees only the packing screen and his entries today

**Conflicts (plan vs current app, owner decides)**

- OTP cap
  - Plan: monthly SMS cap set in settings (`spec.md` Part 1, Auth)
  - Current app: global cap of 300 sends per day (server default, `spec.md` Section 8)
  - Provider ceiling: Pingram's free monthly limit (`spec.md` Section 11)

**Print document designs (pick pending)**

- Directions, pick status and details: `design-compare/README.md` — the folder is deleted after the pick

**Website**

- `/products/[slug]` has no `error.tsx` or `loading.tsx`; `/links` and `/contact` have both
- Product images ship as-is at source size — 1024×1024 for `cotton-yarn.webp` and `polyester-yarn.webp`, 1024×1536 for `dyed-yarn.webp` — at every render size
