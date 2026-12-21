# Business app rules

## How this file works

- Only rules explicitly confirmed by Rohit live in this file.
- Never assume unconfirmed rules or copy from [old-spec.md](old-spec.md) without Rohit's approval.
- Every decision not yet confirmed is discussed with Rohit first.

## Working method

- Parallel helper agents handle build and review work. Roles and rules are owned by [AI-MODELS.md](../../AI-MODELS.md) and [AGENTS.md](../../AGENTS.md).

## Firms and shared data

- Two or more active own legal firms are allowed at the same time (Item 5).
- **Only Masters data** is shared across firms so each firm can pick or import it easily: Parties, Deniers / qualities, Colors, Tare items and Color recipes.
- All operational data stays strictly separate per firm, including Orders, Packing, Job work, Challans and Match & Analysis.

## Navigation and screen memory

- **Connected devices** lives inside **Settings** under **Access & Safety**. **Recycle bin** keeps its own page in the sidebar **Manage** group (Item 2).
- Each register page remembers its own **List** or **Board** view locally on the device. A direct link can override it for that visit (Item 3).
- **Search** uses the same workspace names as the sidebar. On PC, scope filter buttons stay visible and match app controls with smooth animations. On phone, the chip button wall is removed in favor of a compact **Filters** button and sheet (Item 4, redesign in progress).
- On PC, collapsing the sidebar keeps the company switcher in the top company row. It never moves down to the footer.
- One visible title per screen and section app-wide. Anti-slop micro-copy and minimal scrollbar rules live in [design.md](design.md).
- The phone sliding drawer uses the seamless sidebar canvas with one floating rounded app card. The phone floating primary button shrinks on scroll.

## Masters and Color recipes

- Single **Tare items** master: name and grams, with no tube or box category.
- **Color recipes** need Denier and Color, with an optional Note of up to 1000 characters.
- Color recipes are shared across firms.
- An active duplicate with the same Denier and Color is rejected (`409`).
- Labels: `Add recipe`, `Edit recipe` and `View recipe`.
- Soft delete moves a recipe to the 30-day **Recycle bin**, with restore. There is no permanent delete and no version history.
- Quick-add Party on **Orders** includes an optional Delivery address.

## Weights and Tare

- Field order everywhere: Gross -> Tare -> Net (read-only).
- Blank or `0` Tare gives `Net = Gross`.
- **Packing** has no `Grade` field.
- Read-only **Net** weight and locked read-only packed-box fields sit in a distinct muted box with a thin softer border, not plain text on a line.
- **Challan** tare system (currently Challan only; Packing, Job Work Receive and Job Work Send wait on Rohit's go-ahead):
  - One top strip with a `Tare items` multi-select (multiplies per cone) and optional `Base tare` in grams (flat per row or box, blank = `0`).
  - No `Manual` checkbox. Directly typing or clearing a loose row's Tare stays fixed when Cones or header tare change (blank = `0`).
  - Saved Challan detail headers show only the combined Tare total, with no `Tare items` or `Base tare` lines. Hover on PC or tap on phone on a row's Tare shows the breakdown, plus `Use formula` in edit mode when overridden and header formula is above 0.
  - Printed challans show only the combined `Tare Wt.` and `Total Tare Wt.`.

## Printing

- Challan printed terms come only from **Series settings**.
- No company-level terms and no default Surat lines.
- Blank series terms omits the entire Terms & Conditions section.
- Blank Delivery At is omitted.

## Controls and sign-in

- Filter chips use `outline` style.
- PC Filters menu stays open after picking an option or clicking **Clear filters**; it closes on Escape, an outside click, or clicking **Filters** again.
- Browser sign-in uses paired Cloudflare Turnstile settings for the app hostname, separate from the website. It fails closed while unset.

## Reference

- [old-spec.md](old-spec.md) is archived reference inventory only, not current rules.
- Pending items and open decisions: [backlog.md](backlog.md).
