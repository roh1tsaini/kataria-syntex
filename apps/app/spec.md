# Business app rules

## How this file works

- Only rules explicitly confirmed by Rohit live in this file.
- Never assume unconfirmed rules or copy from [old-spec.md](old-spec.md) without Rohit's approval.
- Every decision not yet confirmed is discussed with Rohit first.

## Working method

- Parallel helper agents handle build and review work. Roles and rules are owned by [AI-MODELS.md](../../AI-MODELS.md) and [AGENTS.md](../../AGENTS.md).

## People, access and Telegram control

- One Telegram bot admin, the configured owner (`TELEGRAM_ADMIN_ID`), controls setup and user management from private Telegram chat only.
- Commands: `/setup`, `/users`, `/add_user`, `/edit_user`, `/disable_user`, `/enable_user`, `/reset_user`, `/devices`, `/revoke_device`, `/codes`, `/code`, `/events`, `/logs`, `/status`, `/whoami`, `/help`, `/start`.
- `/codes` and `/code USER` list active login request metadata (name, device, created time and time left) without showing plaintext OTPs.
- Every write command has a single-use 5-minute confirmation step.
- The configured Telegram group (`TELEGRAM_GROUP_ID`) receives OTPs for other users only and grants no command authority.
- There is no Telegram admin allowlist, no work roles, no granular permissions, no staff, role or owner-proof UI or HTTP endpoint, and no username field.
- User fields are `Name`, `Phone number` (required) and `Email` (optional).
- Every active user added from Telegram has full access to everything across all firms equally.
- Persistent sign-in stays active until the user signs out, revokes a device, or is disabled or reset from Telegram.

```mermaid
flowchart LR
  Admin["Telegram bot admin (TELEGRAM_ADMIN_ID)"] -->|"Private chat only"| Bot["Telegram bot"]
  Bot -->|"Setup and user commands"| Users["Users"]
  Bot -->|"Single-use confirmation, 5 minutes"| Writes["Setup and user writes"]
  Writes --> Users
  Users -->|"Full access across all firms"| App["Business app"]
```

## Sign-in, OTP and anti-abuse security

- Login uses one `Email or phone` input (no username) followed by an 8-digit, single-use, 5-minute OTP.
- Outbound OTPs go only to two places:
  - the configured owner's private Telegram chat (`TELEGRAM_ADMIN_ID`), and
  - the configured Telegram group (`TELEGRAM_GROUP_ID`) for all other users, falling back to `TELEGRAM_ADMIN_ID` only when no group is set.
- OTPs never go anywhere else.
- Public Cloudflare free-tier protection covers sign-in:
  - Cloudflare Turnstile on plain browsers for login and wide QR start.
  - Strong CSPRNG OTP, stored as a hash, with an attempt limit of 5.
  - Rate limits on sign-in actions.
  - Generic responses that never reveal whether an email or phone exists.
- Browser sign-in and wide QR start use paired Cloudflare Turnstile settings for the app hostname, separate from the website; they fail closed while unset.

```mermaid
flowchart TD
  Start["Email or phone"] --> Turnstile["Turnstile on plain browser"]
  Turnstile --> Issue["8-digit CSPRNG OTP, hashed, 5-minute expiry"]
  Issue -->|"Configured owner"| OwnerChat["Owner private Telegram chat (TELEGRAM_ADMIN_ID)"]
  Issue -->|"All other users"| Group["Telegram group (TELEGRAM_GROUP_ID), or TELEGRAM_ADMIN_ID when no group is set"]
  OwnerChat --> Claim["Single-use claim, attempt limit 5"]
  Group --> Claim
  Claim --> Session["Persistent sign-in"]
```

## QR code sign-in

- QR requester appears on wide screens (`768px` and up) only; the phone login screen has no QR requester button.
- A phone scans QR codes from an already signed-in device under Settings -> Connected devices -> `Sign in device`, or through the camera link `/login/scan/<id>`.
- Self-login only: an unbound QR signs the wide screen in as the scanning account.
- Security: 16-character CSPRNG code, 10-minute expiry, signed ticket, Turnstile on plain-browser QR start (starts automatically once the token arrives), mandatory last-4-character confirmation on scan, and full 16-character manual code fallback on PC.

```mermaid
flowchart LR
  Wide["Wide screen, 768px and up"] -->|"Start with Turnstile on plain browser"| Code["16-character CSPRNG code, 10-minute signed ticket"]
  Code --> Phone["Signed-in phone: Settings > Connected devices > Sign in device, or camera link"]
  Phone -->|"Confirm last 4 characters"| Self["Self sign-in as the scanning account"]
  PC["Wide PC"] -->|"Enter full 16-character code"| Self
```

## Settings

- Settings sections are `Account`, `Connected devices`, `Appearance`, `Contrast`, `Controls`, `Updates` and device `Permissions` (camera and install on Android).
- `Account` shows name, phone, optional email and `Sign out`.
- `Connected devices` lists the user's own devices and offers `Sign in device`.
- No Staff, Work roles, Staff sign-in codes, Telegram administrators, Management history or Owner proof panels appear anywhere.

```mermaid
flowchart LR
  Settings["Settings"] --> Account["Account: name, phone, optional email, Sign out"]
  Settings --> Devices["Connected devices: own devices, Sign in device"]
  Settings --> Appearance["Appearance and Contrast"]
  Settings --> Controls["Controls and Updates"]
  Settings --> Permissions["Permissions on Android: camera and install"]
```

## Firms and money

- Two or more active own firms are allowed at the same time.
- Operational data stays strictly separate per firm: Orders, Packing, Job work, Challans, Match & Analysis, per-firm BOX carton numbering, the per-firm Recycle bin for orders and operations, and firm-checked order mutations.
- Only Masters data is shared across firms: Parties, Deniers / qualities, Colors, Tare items and Color recipes.
- Deleted masters and Color recipes in the Recycle bin are shared across firms; deleted Orders, Packing, Job work and Challans stay in their own firm's Recycle bin.
- Deleting the very last active firm is blocked (`409 last_company_delete`).
- Restoring a firm brings back its linked operational records.
- Zero money, price, rate, GST amount or invoicing appears anywhere in the app.

```mermaid
flowchart TB
  Firms["Active own firms, two or more"] --> Shared["Shared Masters: Parties, Deniers / qualities, Colors, Tare items, Color recipes"]
  Firms --> FirmA["Firm A: Orders, Packing, Job work, Challans, Match & Analysis, BOX numbering, Recycle bin"]
  Firms --> FirmB["Firm B: separate operations, BOX numbering and Recycle bin"]
  FirmA --> Shared
  FirmB --> Shared
  Shared -->|"Delete"| SharedBin["Shared Recycle bin: deleted masters and Color recipes"]
  FirmA -->|"Delete"| FirmBin["Firm A Recycle bin: deleted orders and operations"]
  FirmB -->|"Delete"| FirmBinB["Firm B Recycle bin: deleted orders and operations"]
```

## Navigation and screen memory

- **Connected devices** lives inside **Settings**. **Recycle bin** keeps its own page in the sidebar **Manage** group (Item 2).
- Each register page remembers its own **List** or **Board** view locally on the device. A direct link can override it for that visit (Item 3).
- **Search** uses the same workspace names as the sidebar. On PC, scope filter buttons stay visible and match app controls with smooth animations. On phone, the chip button wall is removed in favor of a compact **Filters** button and sheet (Item 4, redesign in progress).
- On PC, collapsing the sidebar keeps the company switcher in the top company row. It never moves down to the footer.
- One visible title per screen and section app-wide. Anti-slop micro-copy and minimal scrollbar rules live in [design.md](design.md).
- The phone sliding drawer uses the seamless sidebar canvas with one floating rounded app card. The phone floating primary button shrinks on scroll.

## Masters and Color recipes

- There are no built-in masters: no built-in `In-house` party or any other seeded master record. Users add every record.
- **Companies** keep optional `GSTIN` and `PAN`; **Parties** keep optional `GSTIN`. Both are identity text for printed challans; blank values are omitted when printing.
- **Companies** keep one `phones` list only; there is no separate `mobile` field or column.
- **Parties** form one list where any party can act as a customer, a job worker, or both. Job worker details keep `Pending alert after (days)` only; there is no `Dye batch capacity (cones)` field.
- Every master list (Companies, Parties, Deniers / qualities, Colors and Tare items) rejects an active duplicate name after trimming, ignoring case and collapsing repeated spaces (`409 master_name_taken`).
- Soft delete moves records from any of the six master lists (Companies, Parties, Deniers / qualities, Colors, Tare items and Color recipes) to the shared 30-day **Recycle bin**, with restore.
- Single **Tare items** master: name and optional grams, with no tube or box category. A blank weight stays optional and reads as `0 g` everywhere.
- **Color recipes** link a required Denier (`quality_id` -> `qualities.id`), a required Color and an optional Note of up to 1000 characters. Renaming a Denier updates its recipes live. The register sorts by Denier, then Color.
- An active duplicate Denier and Color pair (same `qualityId` and `colorId`) is rejected (`409 color_recipe_taken`). Restoring a recipe requires an active Denier and Color and no active duplicate pair.
- Labels: `Add recipe` and `Edit recipe`.
- Color recipes have no manual permanent delete and no version history.
- Quick-add Party on **Orders** includes an optional Delivery address.

```mermaid
flowchart LR
  Masters["Masters: Companies, Parties, Deniers / qualities, Colors, Tare items"] -->|"Delete"| Bin["Shared Recycle bin: 30 days"]
  Recipes["Color recipes"] -->|"Delete"| Bin
  Bin -->|"Restore"| Masters
  Bin -->|"Restore"| Recipes
```

## Orders, Packing, Job work and Challans

- Linking Orders to Packing, Job work or Challans stays optional.
- Reject boxes are for in-app information only: never printed on challans, and excluded from packed totals and Order progress.
- Receiving more yarn than sent from a job worker is allowed with a warning and flagged in Match & Analysis.

```mermaid
flowchart LR
  Order["Order"] -.->|"optional link"| Packing["Packing"]
  Order -.->|"optional link"| JobWork["Job work"]
  Order -.->|"optional link"| Challans["Challans"]
  Packing --> Rejects["Reject boxes: in-app only, not printed, excluded from packed totals and Order progress"]
  JobWork --> Over["Receive more than sent: warning and Match & Analysis flag"]
```

## Weights and Tare

- Field order everywhere: Gross -> Tare -> Net (read-only).
- **Net** stays auto-calculated and locked.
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
- Blank `GSTIN`, `PAN`, contact phone and mobile values are omitted when printing.

## Controls

- Filter chips use `outline` style.
- PC Filters menu stays open after picking an option or clicking **Clear filters**; it closes on Escape, an outside click, or clicking **Filters** again.

## Reference

- [old-spec.md](old-spec.md) is archived reference inventory only, not current rules.
- Pending items and open decisions: [backlog.md](backlog.md).
