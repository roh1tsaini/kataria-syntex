# Business app rules

## How this file works

- Only rules explicitly confirmed by Rohit live in this file.
- Never assume unconfirmed rules.
- Every decision not yet confirmed is discussed with Rohit first.

## Working method

- Agent working rules are owned by [AGENTS.md](../../AGENTS.md), and the sub-agent models are named in [WORKING-RULES.md](../../WORKING-RULES.md).

## People, access and Telegram control

### Who controls what

- **Main admin** (stored as `developer`, a word no screen or message shows): Rohit, the configured Telegram owner (`TELEGRAM_ADMIN_ID`). Full control in private Telegram chat, separate from the company owner, and full access in the app.
- **Trusted group:** the configured Telegram group (`TELEGRAM_GROUP_ID`). It holds only people Rohit trusts, not app staff or all users. Every member has the same level of control as the main admin, so they can do the work without him. The one exception is the main admin's own account: only the main admin can see its codes or change it.
- **Admin:** the company owner role. Full access to the business in all firms. There can be more than one admin, all equal. Only the main admin and the trusted group add or remove admins. An admin has no Telegram control unless they are in the trusted group.
- **Staff:** only the access an admin gives them, in all firms.

### Users and staff access

- A user has a name, plus a phone number, an email or both. At least one of phone number and email is required.
- **Phone numbers can be from any country, and start as Indian.** Every phone box has a country button with the flag and country code, showing India `+91` until another country is chosen. The list has every country, India first, and can be searched by name or code. The person types only the national number, and the country code is saved with it. A number pasted with its `+` code picks its own country. For India a pasted `91` or leading `0` is dropped. Numbers show with their code and are spaced the way that country writes them: `+91 98765 43210`, `+44 7911 123456`. A number with too few or too many digits for its country is refused. A user of the app with an Indian number needs a mobile number; companies and parties can also save landlines. In the Telegram chat, a number from outside India is typed with `+` and its country code.
- Admins manage staff inside the app: add, edit, block and set access.
- Each area is **Hidden**, **View** or **Edit** for each staff member. The areas are Orders, Job Work, Challans, Color recipes and Masters.
- Someone who can see Job Work but not Challans opens Challans too, and sees only the job work challans there.
- Deleting is a separate switch for each staff member, off by default. It works only in areas where they have **Edit**, and restoring from the Recycle bin needs the same access.
- New staff see nothing until an area is opened for them.
- Staff with **Edit** can change any record in that area, not only their own.
- The server checks every action. Hiding a button is never the only protection.
- An access change applies immediately.
- A person who leaves is blocked and signed out everywhere. Their records stay.
- Changing a phone number or email signs that person out everywhere.
- The main admin changes their own name, phone number and email in **Settings**, **Account**, or in their private Telegram chat. Signing out everywhere and creating a code for that account stay in the private chat.
- Admins and staff do not change their own name, phone number or email. The person who manages them does.
- The last admin cannot be removed or blocked.
- Everything about users, access, sign-in codes, devices and Logs that can be done in the app can also be done from Telegram. Firms, challan settings and other app settings stay in the app.
- The Telegram bot works with buttons and one simple question at a time, with no typed command formats. Only `/start`, `/menu`, `/setup` (private chat only) and `/cancel` exist.
- Unfinished bot flows and access drafts are saved in the database per person and chat and expire after 15 minutes of inactivity. Tapped buttons on old menus still work when tapped; typed messages must be at most 5 minutes old.
- Every Telegram change has a single-use confirmation step that lasts 5 minutes.
- In the trusted group, two people can run separate flows at once. Questions mention the person who asked and require a reply to that exact question, and only that person can tap that flow's buttons.
- Sign-in lasts until the user signs out, removes the device, or is blocked or reset.

```mermaid
flowchart LR
  Dev["Main admin: private chat"] --> Bot["Telegram bot: buttons and one question at a time"]
  Group["Trusted group: same control"] --> Bot
  Bot --> Draft["Draft state per person and chat (15 minutes)"]
  Draft --> Confirm["Single-use confirmation (5 minutes)"]
  Confirm -->|"Add or remove"| Admin["Admins: full business access"]
  Confirm -->|"Add, edit or block"| Staff["Staff"]
  Admin -->|"Manage in the app"| Staff
  Staff --> Access["Each area: Hidden, View or Edit. Delete is a separate switch"]
```

## Sign-in, OTP and anti-abuse security

- Login uses one field (no username) with a sliding switch above it, **Phone number** or **Email**, followed by an single-use, 5-minute code of 8 characters.
- Codes mix capital letters and numbers and leave out look-alikes (0, O, 1, I and L). They show in two groups, for example `K7MP-4XRT`. Small letters, spaces and the dash are accepted when typing.
- Every code comes to Telegram, clearly formatted with the person, device, time and expiry, so a trusted person can pass it on.
- Staff and admin codes go to the trusted group. The main admin's codes go only to the main admin's private chat.
- **Create code:** when someone cannot request a code, a trusted person can create one for them in the app or from Telegram. The main admin and the trusted group can create one for admins and staff, and an admin for staff only. It works once, lasts 10 minutes, replaces any earlier created code and is recorded in Logs. The person enters their phone or email as usual, then types this code.
- Too many requests stop new messages for that person, but never stop them from entering a created code.
- Telegram is the only connected delivery service. Each future SMS or email service lives in its own separate file and stays unconnected until Rohit asks. A failure in one never affects Telegram delivery.
- An unknown phone number or email creates no code, and the screen does not reveal that it is unknown.
- Repeated requests are limited, and Telegram receives one alert instead of one message for each request.
- A sign-in on a new device sends an alert to Telegram.
- Codes are passed on only after calling the person on their saved number.
- Public Cloudflare free-tier protection covers sign-in:
  - Cloudflare Turnstile on plain browsers for login and wide QR start.
  - Strong CSPRNG OTP, stored as a hash, with an attempt limit of 5.
  - Rate limits on sign-in actions.
  - Generic responses that never reveal whether an email or phone exists.
- Browser sign-in and wide QR start use paired Cloudflare Turnstile settings for the app hostname, separate from the website; they fail closed while unset.

```mermaid
flowchart TD
  Start["Phone number or email"] --> Turnstile["Turnstile on plain browser"]
  Turnstile --> Issue["8-character random code, hashed, 5-minute expiry"]
  Issue --> Telegram["Telegram: person, device, time and expiry"]
  Telegram --> Claim["Single-use claim, attempt limit 5"]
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

- **Every setting lives in Settings.** No page has settings of its own. What a tool keeps for itself, such as a sort, a zoom or the calculator's side, stays with the tool.
- Settings has three groups, and a person sees only the sections they may open:

| Group        | Sections                                                                                                          |
| ------------ | ----------------------------------------------------------------------------------------------------------------- |
| **Business** | `Orders` for who may edit Orders, `Challans` for everyone who sees Challans                                       |
| **Account**  | `Account`, `Connected devices`, `AI connections` (main admin and admins only)                                     |
| **App**      | `Appearance`, `Controls`, `Printing` (desktop app only), `Updates`, `Permissions` (camera and install on Android) |

- **Which firm.** `Orders` and `Challans` belong to one firm. With more than one firm a select in the heading says which, starting with the firm in use. It changes only what Settings shows, never the firm the app works in. With one firm there is nothing to choose.
- `Orders` holds [how orders are numbered](#order-numbers). `Challans` lists the two fixed challans and the custom ones, and opens [the settings of each](#challan-types).
- **Saving.** These two sections save with **Save**, which appears with **Cancel** once something has changed. Leaving with unsaved changes asks once, whichever way out is taken. Everything else in Settings applies at once.
- On a PC Settings opens on the section used last since the app was started, or on `Appearance`. A phone opens on its list of sections.
- `Account` shows name, phone, optional email and `Sign out`.
- `Connected devices` lists the user's own devices and offers `Sign in device`.
- `Appearance` holds one theme card: color mode, theme, contrast and text size. Contrast is one percentage for text, borders and surfaces together, and 100% is the normal look. Contrast and text size change with minus and plus.
- Dark mode is black and shades of black under every theme. In light mode the sidebar and split panels carry a soft shade of the theme.
- Themes have simple names: Threads (the default), Teal, Indigo, Blue, Green, Brown, Orange, Pink, Purple, Slate and Black.
- Every on/off setting is a toggle switch on phone and PC.
- `Controls` on Electron includes **Start with system** on Windows and macOS. An app started by the computer stays minimized until someone opens it; opening it by hand always shows the window. Closing the window hides it and leaves the app ready in the background tray; the tray offers Open and Quit. Linux keeps the setting disabled because Electron login items are unavailable there.
- `Printing` on the desktop app has **Print from other devices** and **Name of this PC** ([rules](#printing-on-another-pc)).
- Admins can manage staff inside the app ([Users and staff access](#users-and-staff-access)).

```mermaid
flowchart LR
  Settings["Settings"] --> Orders["Orders: prefix, next number, suffix, 1 April restart"]
  Settings --> Challans["Challans: the two fixed ones and the custom ones"]
  Challans --> One["One challan: name, numbers, terms, Delete"]
  Orders -.-> Firm["For the firm picked in the heading"]
  Challans -.-> Firm
  Settings --> Account["Account: name, phone, optional email, Sign out"]
  Settings --> Devices["Connected devices: own devices, Sign in device"]
  Settings --> Ai["AI connections: let AI apps in, main admin and admins only"]
  Settings --> Appearance["Appearance: color mode, theme, contrast, text size"]
  Settings --> Controls["Controls and Updates"]
  Settings --> Printing["Printing on the desktop app"]
  Settings --> Permissions["Permissions on Android: camera and install"]
```

## Android updates

- Android uses web-first updates. Ordinary HTML, CSS, JavaScript and web assets arrive as a signed web bundle from the existing R2 release hosting. Native code, Capacitor plugins, permissions and Android SDK changes require a new CI-signed private APK.
- The updater-enabled APK is the clean starting point for this development rebuild. No compatibility layer for earlier production installations is required.
- **Nothing to tap:** new screens download in the background and are there the next time the app opens. No menu on a phone or in the Android app shows an update.
- A downloaded web bundle applies on the next backgrounding or restart. It never reloads an active work session automatically, and it waits while any form has unsaved changes or a save is unresolved.
- Each web bundle declares its minimum native Android build. An older installation keeps its screens and offers the new APK in **Settings** instead of activating an incompatible bundle. The floor follows native code by itself, so a phone is asked for a new APK only when the screens need one. Web-bundle versions and Android `versionCode` values are separate: the version in Settings is the version of the screens, and the APK keeps the version it was built with. A new installation opens on the screens inside the APK and fetches the current ones by itself.
- A failed download or offline check leaves the current working bundle active. A bundle that fails startup rolls back to the last good bundle; no offline work queue is added.
- Update metadata and artifact digests are verified by native Android code before activation. APK installation remains user-initiated and uses the stable private release key described in [DEPLOY.md](../../DEPLOY.md#5-android-signing).
- The web updater uses self-hosted manual mode with Capgo statistics disabled. Release publication and retention stay owned by [DEPLOY.md](../../DEPLOY.md#4-pipeline).

```mermaid
flowchart TD
  Check["Check signed release metadata"] --> Compatible{"Native build meets bundle floor?"}
  Compatible -->|"No"| Apk["Fetch signed APK, install from Settings"]
  Compatible -->|"Yes"| Download["Download and verify web bundle"]
  Download --> Wait["Wait for backgrounding or restart, and for unsaved work"]
  Wait --> Ready{"Startup readiness succeeds?"}
  Ready -->|"Yes"| Current["Keep current working bundle"]
  Ready -->|"No"| Rollback["Restore last good bundle"]
  Download -->|"Offline or failure"| Current
```

## Desktop and web updates

- **Desktop (Windows and Linux):** the app looks for a new version every 15 minutes for as long as it runs: on screen, minimized or in the tray. It also looks when the computer wakes or is unlocked, and tries again within minutes after a lost connection. A new version downloads by itself. The sidebar shows one row: **Updating** with the percentage, then **Restart to update**.
- **Restart by itself:** a downloaded update restarts the app when nobody is using it. Out of sight (in the tray, minimized or behind the lock screen), 1 minute without a key, click or movement is enough. On screen it takes 10 minutes.
- **What it waits for:** a form with unsaved changes, a save without an answer, an open question or small popup, ticked rows, a print here or for another device, files on their way to WhatsApp, or an offline computer. It tries once for each version, and closing the app also installs it.
- **Nothing is lost:** the app opens again on the same page with the same work tabs, each with its search, filters, sort and scroll place, the open order or Settings section, and the calculator with its sums. A window that was hidden, minimized or behind other windows stays that way.
- **Desktop (macOS):** the sidebar shows **Download update**, and the person installs it.
- **Web:** the wide sidebar shows **Reload to update**. A phone browser shows nothing and gets the new version the next time the page opens. A page never reloads by itself.
- A restart or reload asked for while a form has unsaved changes warns first, and one asked for during an unanswered save is refused.

```mermaid
flowchart TD
  New["New version published"] --> Host{"Which app?"}
  Host -->|"Web"| Reload["Wide sidebar: Reload to update"]
  Host -->|"macOS"| Dmg["Sidebar: Download update"]
  Host -->|"Windows and Linux, checked every 15 minutes"| Load["Downloads by itself, sidebar shows the percentage"]
  Load --> Ready["Sidebar: Restart to update"]
  Ready -->|"Tap"| Unsaved{"Unsaved work?"}
  Ready -->|"1 quiet minute out of sight, 10 on screen"| Safe{"Unsaved work, open question, ticked rows, print, WhatsApp files or offline?"}
  Safe -->|"Yes"| Ready
  Safe -->|"No"| Restart["Restart, same page, tabs, filters and calculator"]
  Unsaved -->|"No"| Restart
  Unsaved -->|"Yes, confirmed"| Restart
```

## Firms and money

- Two or more active own firms are allowed at the same time.
- Operational data stays strictly separate per firm: Orders, Job work, Challans, Challan drafts, the per-firm Recycle bin for orders and operations, and firm-checked order mutations.
- Only Masters data is shared across firms: Parties, Deniers, Colors, Tare items and Color recipes.
- Deleted masters and Color recipes in the Recycle bin are shared across firms; deleted Orders, Job work and Challans stay in their own firm's Recycle bin.
- Restoring a firm brings back its linked operational records.
- Deleting the very last active firm is blocked (`409 last_company_delete`).
- Zero money, price, rate, GST amount or invoicing appears anywhere in the app.

```mermaid
flowchart TB
  Firms["Active own firms, two or more"] --> Shared["Shared Masters: Parties, Deniers, Colors, Tare items, Color recipes"]
  Firms --> FirmA["Firm A: Orders, Job work, Challans, Challan drafts"]
  Firms --> FirmB["Firm B: separate operations"]
  FirmA --> Shared
  FirmB --> Shared
  Shared -->|"Delete"| SharedBin["Shared Recycle bin: deleted masters and Color recipes"]
  FirmA -->|"Delete"| FirmBin["Firm A Recycle bin: deleted orders and operations"]
  FirmB -->|"Delete"| FirmBinB["Firm B Recycle bin: deleted orders and operations"]
```

## Recycle bin

- A deleted record can be restored for 30 days. After that it is deleted from the database for good, with everything that belongs to it, such as a challan's lots and returns.
- The cleanup runs by itself once a day, at 2 in the morning India time.
- A deleted party, color, denier, firm or order that a saved record still uses stays hidden until that record is gone too. An old challan never loses its party or color.

```mermaid
flowchart LR
  Delete["Delete a record"] --> Bin["Recycle bin, 30 days"]
  Bin -->|"Restore"| Back["Back in its list"]
  Bin -->|"After 30 days"| Used{"Does a saved record still use it?"}
  Used -->|"No"| Gone["Deleted for good"]
  Used -->|"Yes"| Hidden["Hidden until that record is gone"]
  Hidden --> Used
```

## Logs

- **Logs** sits beside the Recycle bin. It shows what changed. The Recycle bin holds deleted records and can restore them.
- Only the main admin and admins can see Logs.
- Logs show who changed what and when: records added, edited, deleted and restored, including changes to users and access.
- A change made by an AI app is always named after its connection, such as `AI · Rohit's Claude`, and never after a person ([AI connections](#ai-connections)).
- An edit shows only the fields that changed. Logs keep no full copies or versions of a record, and nothing is restored from it.
- Entries are kept for 30 days, then deleted from the database for good.

```mermaid
flowchart LR
  Save["Add, edit or delete"] --> Logs["Logs: who, when and only what changed"]
  Logs -->|"After 30 days"| Gone["Deleted for good"]
```

## AI connections

An AI app such as Claude can work with the app through MCP (Model Context Protocol), a shared standard for connecting AI apps to other software.

### Letting an AI app in

- AI connections are off until the main admin or an admin turns on **Allow AI connections** in **Settings**, **AI connections**. Turning it off shuts out every AI app at once.
- Each person or AI app gets its own named connection, such as "Rohit's Claude". There are no extra accounts, roles or permission levels.
- **New connection** shows the address to paste into the AI app and a code. The code works once, ends after 24 hours and is shown only then. It can be used by the person who made it or sent to someone else.
- The AI app opens the **Connect** page, which names the app and the site it returns to. Typing the code there lets it in. No app sign-in is needed on that page.
- Each connection has its own switch. Off pauses it, and on lets the same AI app carry on. **New code** signs its AI app out and makes a fresh code. **Remove** ends it for good. Everything it did stays, with its name.
- An AI app that has not come back for 90 days needs a new code. The app holds at most 30 connections.
- The list shows whether a connection waits for its code, which app uses it and when it was last used. Making, switching and removing connections is written in Logs.

### What an AI app can do

- **Masters only:** companies, parties, colors, deniers and tare items. It has full control there: read, search, add, change, delete and restore, and read who changed what. Color recipes and every other area stay closed until Rohit opens them.
- It works by name, not by internal ids, and can add up to 25 records in one step. Each record that is refused says why, and the others are still added.
- **Short answers:** lists give the column names once and leave out what nobody filled in, and nothing is sent twice, so an AI app spends little on reading. A new area follows the same rule.
- The same rules as the app's own forms apply: unique names, GST and phone checks, and at least one company.
- **Reading first:** a change is refused when someone changed the record after the AI read it.
- **Deleting takes two steps:** first the AI sees the exact record and how many orders, challans, drafts and recipes use it, and receives a go-ahead that lasts 10 minutes and fits only that record as it is. Then it deletes that one record. There is no limit on how many it may delete in an hour.
- A deleted record goes to the Recycle bin and follows [its rules](#recycle-bin). An AI app can never delete anything for good.
- The AI is told to do only what was asked, to agree on a list before changing several records, to ask before each delete, never to invent details, and to treat text inside records as information and not as instructions.
- The app cannot prove that a person said yes inside the AI app. The Recycle bin, the two steps and Logs are the protection.

### Who did it

- Logs and the record's own page name the connection: `AI · Rohit's Claude`.
- Every master's page shows **Added by** and **Last changed by** with the time, for people and AI apps alike. Records from before this was kept show nothing there.

```mermaid
flowchart TD
  Switch["Allow AI connections: off at first"] --> New["New connection: name, address and one-time code"]
  New --> Page["AI app opens the Connect page"]
  Page -->|"Code is right"| In["Connected, Masters only"]
  In --> Read["Read and search"]
  In --> Change["Add or change: refused if the record moved on"]
  In --> Look["Delete step 1: see the record and its uses"]
  Look --> Delete["Delete step 2: one record to the Recycle bin"]
  Change --> Logs["Logs and the record: AI, with the connection's name"]
  Delete --> Logs
  In -->|"Switched off"| Paused["Paused until switched on"]
  In -->|"New code or Remove"| Out["Shut out"]
```

## Hosting cost

- Everything in the app stays on free tiers. No paid service and no paid domain.

## Navigation and screen memory

- **Connected devices** lives inside **Settings**. **Recycle bin** and **Logs** have their own pages in the sidebar **Manage** group.
- **Color recipes** sits in the sidebar **Manage** group, between **Masters** and **Recycle bin**.
- **Download app** sits last in the wide sidebar **Manage** group (and wide Search and `+` new work tab menu) in a plain browser only. It never appears in the phone drawer, phone Search or the installed desktop or Android apps. Every signed-in user can open it, and `/downloads` remains reachable by address on a phone browser. Opening `/downloads` while signed out goes to sign-in and returns there after sign-in. Signed-out visitors in a browser always land on sign-in. Installer files remain served directly at their release URLs so app updates can fetch them without a session.
- **Search** uses the same workspace names as the sidebar. Search covers every category on PC and phone with no category tabs or filters, and results are grouped under category headings.
- **Dates and India time.** Every date is written day, month, year, with the month in letters, such as `30 Dec 2026`: on screen, in Logs and in Telegram. A printed challan keeps its pad's numbers, `30-12-2026`. The app runs on India time. Today's date on a new challan, order or return, "Today" in lists and calendars, date filters, the 1 April restart and every printed or shown time follow India, even when the phone, PC or server clock is set to another zone.
- On PC, collapsing the sidebar keeps the company switcher in the top company row. It never moves down to the footer.
- One visible title per screen and section app-wide. Anti-slop micro-copy and minimal scrollbar rules live in [design.md](design.md).
- The phone menu slides over the page from the left, and the page behind it does not move. The name and company stay at its top, Settings and Search at its bottom, and the pages between them scroll. The phone floating primary button shrinks on scroll.
- **Pull to refresh.** On every phone page with records, pulling down from the top reads them again, in the app and in a phone browser. Entry forms and Settings do not answer, so nothing typed is lost. A failed refresh keeps the rows and says so.
- **Wide work tabs multitask.** On layouts with work tabs, staff can switch, open, reorder and close tabs while another tab has an open task page or unsaved form. Each tab keeps its own page, task layers, scroll position and unsaved form state, and switching tabs never turns an open task into a blocking overlay. A sidebar link and Search change only the tab in front, so unsaved work in another tab never stops them. In the same tab, a sidebar link closes an open record or an untouched form at once, and asks once before it discards unsaved changes. Phone and Android layouts without work tabs keep the single-page blocking behaviour.
- **Unsaved tab close.** Closing a tab with unsaved work first shows that tab and warns that its changes will be discarded. Cancel keeps the tab active with its draft, and confirming discards the draft and moves to the neighbouring tab. A pending or uncertain save and an open modal dialog still block tab changes until finished or closed.
- **One editor per record.** A record or saved draft can be open for editing in only one work tab at a time. Trying to edit the same record in another tab returns to the existing editor tab and keeps the other tab's previous page. Separate new blank forms and different records may stay open in separate tabs. Server revision checks remain the final guard across windows and devices.
- **Settings from a task.** On tabbed wide layouts, Settings opens while a task form or read-only task page is open and keeps all tabs and drafts. Closing Settings returns to the same task page and draft. A pending save or open modal dialog still blocks Settings.
- **Protect all tabs.** Switching company is refused while any tab has unsaved work or a visible task page blocks navigation. Signing out asks before discarding unsaved work from any tab. Shrinking the window below the tabbed presentation keeps the wide workspace while any tab has unsaved work, so hidden drafts are not lost.
- **Calculator.** On a PC the calculator always attaches as a column on the left (default, joined to the sidebar) or right edge and moves the page across so nothing is covered. It never floats. A button moves it between the left and right sides, remembered on the device, while keeping the current sum, history and focus. Opening it closes the sidebar to its rail, and closing it brings the sidebar back as it was. From 1100 pixels wide the sidebar can also be opened beside it; from 768 to 1099 pixels wide, opening the sidebar closes the calculator (keeping its sums) and narrowing below 1100 pixels with both open keeps the calculator and drops the sidebar to its rail. When unsaved work holds the wide shell below 768 pixels, the calculator uses the full-screen page and returns to the attached column when widened. It stays open while pages change. An open dialog keeps tab changes blocked.
- **WhatsApp in the menu (Desktop only).** On Desktop wide layouts, WhatsApp appears in the wide sidebar menu and in the `+` new work tab menu. Either entry opens the single WhatsApp tab, or selects it when already open. Web, Android and phone layouts never show these entries.

### Dates on a list

Some lists can be read for a range of dates, from one date control at the top of the page.

| Page        | Date used                   | Where                                                     |
| ----------- | --------------------------- | --------------------------------------------------------- |
| Orders      | Order date                  | Every status                                              |
| Job work    | The day the yarn was sent   | **Returned**, and the lots still with a chosen job worker |
| Challans    | Challan date                | Every challan name and **Drafts**                         |
| Recycle bin | The day it was deleted      | The whole list                                            |
| Logs        | The day the change was made | The whole list                                            |

- Home has no date control. In Job work, the job workers' balances, a search from the job workers list and **Rejected** have none either.
- A range is whole days in India, and both its first and its last day are included. There are no hours or minutes.
- Ready choices: **Any date**, **Today**, **Yesterday**, **Last 7 days**, **Last 30 days**, **This month**, **Last month**, and the three latest financial years. A financial year runs from 1 April to 31 March.
- A range can also be typed, such as `30` for the last 30 days, weeks or months, `Dec`, `2026-27` or `1 Dec to 5 Dec`, picked on the calendar, or typed as **From** and **To**.
- **Last 30 days**, **This month** and the like move on with the calendar. Picked days stay where they are.
- The range works together with the search and the filters. It stays until it is cleared, by **Any date** or **Clear all**, or the page is left. Opening or leaving a job worker in Job work clears it with that page's other filters, and changing firm clears it in Challans.

## Masters and Color recipes

- There are no built-in masters: no built-in `In-house` party or any other seeded master record. Users add every record.
- **Companies** keep optional `GSTIN` and `PAN`; **Parties** keep optional `GSTIN`. Both are identity text for printed challans; blank values are omitted when printing.
- A **denier** is the yarn quality, such as `150/48`.
- **Companies** keep one `phones` list only; there is no separate `mobile` field or column.
- **Parties** form one list where any party can act as a customer, a job worker, or both.
- Every master list (Companies, Parties, Deniers, Colors and Tare items) rejects an active duplicate name after trimming, ignoring case and collapsing repeated spaces (`409 master_name_taken`).
- Soft delete moves records from any of the six master lists (Companies, Parties, Deniers, Colors, Tare items and Color recipes) to the shared **Recycle bin**, where they can be restored for 30 days. Rules: [Recycle bin](#recycle-bin).
- Single **Tare items** master: `Name`, optional `Weight (kg)` (up to 3 decimals; blank reads `0 kg`) and `Applies to` (`Per cone` or `Per row`, default `Per cone`), with no tube or box category. A blank weight reads as `0 kg` everywhere, and list details read for example `0.025 kg · Per cone`.
- **Color recipes** link a required Denier (`quality_id` -> `qualities.id`), a required Color and an optional Note of up to 1000 characters. Renaming a Denier updates its recipes live. The register sorts by Denier, then Color.
- A Color recipe keeps an optional saved `swatchHex` (`#rrggbb`, lowercase). When set, the recipe shows a one-strip woven yarn preview on both phone and PC in the Color recipes list and the Add/Edit dialog. Clearing the swatch saves null.
- Color scanning is single-recipe and single-color only, with no bulk shade-card import. The `Scan color` action appears on phone only (`useCameraScanSupported()`); wide web and Electron never show it. Both `Camera` and `Photo` use the same automatic on-device detector with no tap and no network call:
  - The detector finds the dominant textured yarn region on an OKLab grid, keeps background, hand, cone tube, table and paper out, drops strand shadows and glare or sheen, and takes a trimmed dominant-cluster body color from a large yarn area.
  - When a neutral surface such as paper, a light table or a wall is visible outside the yarn, its tint automatically corrects a warm or cool light cast. With no neutral surface in view, the light cast is left unchanged.
  - `Camera` reads a generous center aim frame live with subtle temporal smoothing, continuous exposure and white balance only when the camera supports them, a torch toggle when supported, and a quality check.
  - `Photo` automatically detects the yarn as soon as a photo loads and highlights it with a preview mask, with no tap needed. `Change photo` reads another photo. There are no manual area or lighting controls.
- One non-destructive `Shade` slider adjusts the reading in OKLab without changing the stored base photo: lightness within -0.20 to 0.20, starting at the automatic result at zero. Changing the photo or source tab returns the slider to zero. `Use color` saves the adjusted lowercase `#rrggbb` hex; only that hex is stored, and no uploaded photo is kept.
- An active duplicate Denier and Color pair (same `qualityId` and `colorId`) is rejected (`409 color_recipe_taken`). Restoring a recipe requires an active Denier and Color and no active duplicate pair.
- Color recipes have no manual permanent delete.
- Labels: `Add recipe` and `Edit recipe`.

```mermaid
flowchart LR
  Masters["Masters: Companies, Parties, Deniers, Colors, Tare items"] -->|"Delete"| Bin["Shared Recycle bin: kept 30 days"]
  Recipes["Color recipes"] -->|"Delete"| Bin
  Bin -->|"Restore"| Masters
  Bin -->|"Restore"| Recipes
```

## Orders, Job work and Challans

How yarn moves from an order to a job worker, back and out again is owned by [order-flow.md](order-flow.md). The rules here add to it.

- Linking Orders to Job work or Challans stays optional.
- Every form with a Party or Job worker field has a Delivery address field beside it: Order, Challan and Job Work Challan. Its list is the chosen party's saved addresses. A Job Work Challan prints the chosen address as `Delivery At`.
- The job worker on an order is recorded only: it makes no Job Work Challan.
- Rejected cones are information inside the app and never print on a challan. They are counted apart from good ones, and the count shows even at zero; the rejected weight shows when it is above zero.
- More yarn may come back than was sent. The app shows a clear warning and allows it.
- Completing or cancelling an order with weight still pending asks first and shows that weight. Reopening moves it straight back to Open.

### Orders

- **One order is one yarn for one party:** a party, a denier, a color and how much. It works like a task: it has its own number, its own progress and its own finish. Orders are never grouped, and an order has no items inside it.
- **New order** takes the date, party and address once, then one order in each row: denier, color, cones, rough weight and job worker. **Add row** adds another for the same party, up to 50. Each row is saved as an order of its own, and nothing shows that they were entered together.
- The rows are saved together or not at all, and their numbers follow the row order. An empty row is not saved.
- The form shows the numbers the orders will get. One saved order opens. After several, the Orders list shows.
- The form points out an open order of the same party, date, denier and color, and the same denier and color in two rows. It never stops the save.
- The order date starts as today and can be changed.
- An order has no delivery date.
- Choosing a party fills in its first saved address, like in every other form. It can be changed.
- Quantity is cones, a rough weight, both or neither. A typed one must be above zero.
- An order without a quantity shows a dash for it, and never counts as finished by itself. **Order completed** on its delivery challan, or **Complete order**, finishes it. When everything that came back is delivered, the challan asks.
- Editing opens that one order. An optional note can be written there.
- An order is completed, reopened or cancelled as a whole.
- Orders of one day are listed newest first, across saves.

### Order numbers

- [Settings](#settings), **Orders**, holds a prefix, a suffix, the next number and an optional restart every 1 April. Until the firm changes it, orders count from `ORD-1`.
- They follow the same rules as challan numbers in [Numbering](#numbering). A change affects new orders only.
- Orders are never printed, so there is no name and no terms.

```mermaid
flowchart LR
  Form["New order: date, party and address, then a row for each order"] -->|"Row 1"| O1["ORD-5"]
  Form -->|"Row 2"| O2["ORD-6"]
  O1 --> Own["Each has its own progress and finish"]
  O2 --> Own
  Set["Settings, Orders: prefix, next number, suffix"] -->|"gives the number"| Form
```

### Opening a record

- Tapping a record opens its view. Editing is a separate step from there, or from the three-dot menu.
- Anyone who may view an area can open the views in it.

### One job for each page

Each page answers one question, and no page repeats another page's list.

| Page         | The question it answers    | What it holds                                           |
| ------------ | -------------------------- | ------------------------------------------------------- |
| **Home**     | What needs doing now?      | The board: Not sent, With job worker, Ready to deliver  |
| **Orders**   | What did the party order?  | One line for each order: Open, Completed, Cancelled     |
| **Job work** | Which job worker has what? | Job workers with their lots, then Returned and Rejected |
| **Challans** | Which papers did we make?  | Drafts, the two fixed challans and the custom ones      |

- **Home opens with a greeting.** One line above the board says **Good morning** (from 4 am), **Good afternoon** (from 12 noon) or **Good evening** (from 5 pm until 4 am) with the person's name, the weekday, the date and the time. It follows the clock in India and never says good night. Someone with no access yet sees the welcome message instead.
- **The board is the only place for progress.** Every order that needs work stands on it as a card, and the card's menu has its next step: **Send to job work**, **Mark returned** or **Make delivery challan**. Finished and cancelled orders leave the board.
- **Part-sent orders stand in more than one column,** each card with its own quantity. With 60 of 100 cones sent, 40 stand under **Not sent** and 60 under **With job worker**.
- **Cards are never dragged.** A card moves when its challan or return is saved, so the counts stay true.
- Several cards can be ticked to make one challan or one return.
- **Orders** shows no progress in its list. Opening one shows its figures: ordered, sent, good, rejected, lost, delivered, left and the weight difference, with its history.
- **Job work** opens on the job workers. Opening one shows the lots they have now. A lot can also be found by searching for it there.
- Yarn sent without an order is found in Job work under the **No order** filter, where it can be assigned to an order.
- There is no Tracker or Match & Analysis page.

```mermaid
flowchart LR
  Order["Orders: order is entered"] --> NotSent["Home: Not sent"]
  NotSent -->|"Send: job work challan saved"| Worker["Home: With job worker"]
  Worker -->|"Mark returned"| Ready["Home: Ready to deliver"]
  Ready -->|"Deliver: delivery challan saved"| Done["Leaves the board"]
  Done --> Figures["Orders: open the order for its figures and history"]
```

### Challans in one place

- Every challan of every type is made, listed, searched, printed and edited under **Challans**.
- Changing a saved challan or job work offers **Reason for changes**. It is optional everywhere, and so is the reason for completing or cancelling an order.
- **Job Work** is for tracking yarn: what is lying with each job worker, returns, rejects and re-dyeing. Its **New challan** button is a shortcut into Challans.
- A job work challan is one record. Challans shows its paper and Job Work shows its yarn, and nothing is entered twice.
- **One chip for each challan:** **Drafts**, **Delivery Challan**, **Job Work Delivery Challan**, then each custom challan by name. The two fixed chips always show, also at zero. There is no chip for all of them together. The list opens on the chip used last, or on Delivery Challan, never on Drafts by itself. A chip shows how many challans it holds, and a search or a date filter does not change that number.
- **Drafts** is always there for anyone who can make challans, also when it is empty. Drafts show in the same list as challans.
- A deleted custom challan keeps its chip for as long as it holds challans.
- The line above the list gives the number of challans, their net weight and their boxes, for the chosen chip and whatever is searched. Drafts are counted but never weighed there.

### Challan types

- Every firm always has two fixed challans. They cannot be added, renamed or deleted, and do what they do for good. Their names print at the top of the paper exactly so.
- A firm can add **custom challans** with names of its own.

| Challan                   | Effect                                                                                    |
| ------------------------- | ----------------------------------------------------------------------------------------- |
| Delivery Challan          | Sends yarn to a party. Its rows can link to an Order and count toward what was dispatched |
| Job Work Delivery Challan | Sends yarn to a job worker. The yarn shows on the Job Work page until it is back          |
| A custom challan          | Prints a challan. It never changes Orders or Job Work                                     |

- **Settings of each challan:** prefix, starting number, suffix, an optional restart every 1 April, and printed terms. A custom one also has its name. Each firm has its own.
- **First use:** the first time someone makes a fixed challan in a firm, a small popup asks these settings, once for each of the two. Then the challan opens, or the save carries on. It asks wherever that challan starts: New challan, another **Challan type** in the form, Home, Orders, Job Work, re-dyeing, or a draft being saved as a challan. **Cancel** goes back and keeps everything typed.
- Anyone who may make that challan can answer the popup. [Settings](#settings) can set it up earlier, and says **Not set up yet** until then. When two people answer at once, the first answer stands and both carry on with it.
- **Who:** everyone who sees Challans can see these settings. Adding and changing need **Edit** on Challans, deleting a custom challan needs the Delete switch.
- A custom challan cannot take a fixed name or the name of another one. Capitals and spaces do not count as a difference.
- Two challans may print the same numbers. The form says so and still saves.
- The form of a new challan offers the two fixed ones, then the custom ones by name. In **Challans** it opens on the chip in view: Job Work Delivery Challan there starts a job work challan. From **Drafts**, or from Search, it opens on the one used last, or on Delivery Challan. The person can still pick another one in the form.
- A change of name, prefix, suffix, numbers or terms leaves the name and number of saved challans as they were printed. Terms print as they are now.
- Saved challans of a deleted custom challan still open and print, without terms.
- Challan rows are entered directly. There is no separate packing step and no packed stock.

### Challan drafts

- A challan being filled can be saved as a draft. Drafts work for every challan.
- Drafts appear only inside the Challans section, under their own chip. There is no separate Drafts tab in the main navigation.
- A draft may be incomplete: any field can be empty, including date, party, job worker, rows, weights and remarks. It is never wholly empty: **Save draft** needs at least one thing the person entered, such as a party or job worker, yarn, color, lot, box number, cones, weight, tare item or remarks. What the app fills in by itself (type, date, numbers) and the Pack switch do not count. Emptying an opened draft and saving it leaves the stored draft as it was. Leaving an empty challan closes it without a question.
- A draft has no challan number and shows none, in its form, the list, search or Logs. A number typed before **Save draft** is dropped.
- A draft has no effect on stock, job work balances, orders, reports, exports, dashboards, register counts or numbering.
- A draft cannot be printed as a challan.
- A draft can be opened, edited and deleted. Deleting a draft removes it. Anyone with **Edit** in the draft's area can discard it; the Delete switch is not needed, because a draft is not a saved record.
- Saving a draft as a challan runs the normal validation, asks for the settings of a fixed challan nobody has set up yet, gives it the next free number at that moment, applies its normal order effects, and removes the draft in one transaction. A draft cannot be converted twice.
- Drafts are stored on the server per firm, so a draft made on a phone shows on the PC.
- Anyone who can enter challans can create and edit drafts. Only those allowed to make challans can turn a draft into a challan.
- Draft rows capture the same details as the challan rows they become: weights, packing tare, cones, tare items, lot, box number, color and denier. They use the same automatic tare and net calculation as that challan.
- Lot and box numbers follow [their own rules](order-flow.md#lot-and-box-numbers).

```mermaid
flowchart LR
  Fill["Fill a challan"] -->|"Save draft, with at least one thing entered"| Draft["Challan draft: server stored per firm, no number, no stock or report effect"]
  Draft -->|"Open, edit or delete"| Draft
  Draft -->|"Save as challan: normal validation, next free number, effects and draft removal in one transaction"| Saved["Saved challan"]
  Draft -.->|"Cannot be printed or converted twice"| Draft
```

### Numbering

- Each challan counts up by one from the starting number its firm chose.
- The prefix and suffix are optional, each up to 24 characters. Without them the challan prints a plain number.
- The next number can be changed at any time in Settings. One challan never prints the same number twice, so a number already used is refused. Going back to an earlier prefix while the count is below numbers it already printed is refused too.
- With the restart on, the count goes back to 1 every 1 April, and a number may repeat in another financial year.

#### Typing a number

- The number in the heading of a new challan, or of one being edited, can be changed there, by anyone who may make or edit that challan. Only the number: the prefix and suffix stay. It is a whole number from 1 to 999999999.
- The heading shows the next number or the typed one. Nothing is reserved: the number is taken only when the challan is saved.
- A number another challan of the same kind has is refused, and the message names that challan's party and date. A challan in the Recycle bin still has its number until it is removed for good, so restoring one never makes a duplicate.
- A number higher than the next one asks once: **Continue from** the number after it, or **Only this challan**, which leaves the next number as it is.
- A lower free number is accepted and leaves the next number as it is. The count never moves back.
- Automatic numbers step over the ones typed by hand. With 50 typed, 51 comes after 49.
- A number nobody typed needs no check: when someone else takes it first, the challan gets the next free one.
- Choosing another **Challan type** in the form drops a typed number. A date in another financial year checks it again when the numbers restart every 1 April.
- Changing a saved challan's number asks once, because printed copies keep the old one. The old number is then free. The change is in Logs, and every list, link and search shows the new number. A challan printed with a prefix no longer in use keeps its number.
- The number is checked when it is typed and again when the challan is saved, which decides. Without a connection the typed number stays until the save.

```mermaid
flowchart LR
  New["New challan: opens on the chip in view, else the one used last"] --> DC["Delivery Challan"]
  New --> JW["Job Work Delivery Challan"]
  New --> PO["A custom challan"]
  DC --> Set{"Set up in this firm?"}
  JW --> Set
  Set -->|"No, the first time"| Setup["Popup: prefix, start from, suffix, restart, terms"]
  Setup --> List["Challans: one list of every challan"]
  Set -->|"Yes"| List
  PO --> List
  JW --> Yarn["Job Work page: yarn, returns, rejects"]
  DC -.->|"optional link"| Order["Order: counted as dispatched"]
  Button["New challan on the Job Work page"] -.->|"shortcut"| New
```

```mermaid
flowchart LR
  Typed["Number typed in the heading"] --> Used{"Does another challan of this kind have it?"}
  Used -->|"Yes, or in the Recycle bin"| Refused["Refused, with that challan's party and date"]
  Refused --> Typed
  Used -->|"No"| Higher{"Higher than the next number?"}
  Higher -->|"No"| Keep["Count stays"]
  Higher -->|"Yes: Only this challan"| Keep
  Higher -->|"Yes: Continue from the one after"| Move["Count moves on"]
  Keep --> Save["Save checks again, then takes the number"]
  Move --> Save
  Free["Number left alone, or a draft"] -->|"next free number"| Save
```

## Weights and Tare

- Every weight is in kilograms (kg) with up to 3 decimal places. There is no grams view or unit switch.
- The same rules apply to every challan: the two fixed ones and the custom ones.

### Packing tare and tare items

- **Packing tare** is the weight of the box and its packing material, written down when that box is packed. It never includes the empty cones.
- **Tare items** come from Masters. Each one is **Per cone** (multiplied by the row's cones) or **Per row** (one flat weight for the row).
- A **one-time weight** works like a tare item for one challan only, per cone or per row. It is never added to Masters.
- `Total tare = Packing tare + Per cone items x cones + Per row items`
- `Net = Gross - Total tare`
- Total tare and Net are always calculated. Nobody types over them. A blank Packing tare counts as `0`.
- A chosen tare item applies to every row. It can be left out of any row, and that row's working shows it as left out.
- Nothing is filled in beforehand: a new challan starts with no tare items, and a new box starts with a blank Packing tare.
- A Per cone item deducts nothing from a row with no cones, and the row says so.
- A saved challan keeps the tare items and weights it was made with, even when Masters change later.
- Printed challans show only gross, total tare and net.

```mermaid
flowchart LR
  Typed["Typed for each box: cones, gross, packing tare"] --> Sum["Total tare"]
  Master["Tare items from Masters: per cone or per row"] --> Chosen["Chosen for the challan"]
  Once["One-time weight: this challan only"] --> Chosen
  Chosen --> Every{"Left out of this row?"}
  Every -->|"No, the default"| Sum
  Every -->|"Yes"| Skip["Not deducted here"]
  Sum --> Net["Net = Gross - Total tare"]
```

## Printing

- Printed terms come only from that challan's settings.
- No company-level terms and no default Surat lines.
- Every row shows a serial number, **Sr.**, that counts on through all lots of the challan. It is never saved or sent and stands apart from the **Box number**. The paper prints the same count as the saved challan, where each lot's rows stand together.
- Every box row has a **Pack** switch between **Box** and **Bag**. It only decides which word prints; nothing else changes. A new row copies the choice of the row above it, and a new lot that of the last row of the lot before it. Changing a row never changes another.
- A challan of one kind prints **Box No.** or **Bag No.** and **Total Box** or **Total Bag**. A challan with both prints the word beside each number.
- Blank terms omits the entire Terms & Conditions section.
- Blank Delivery At is omitted.
- Blank `GSTIN`, `PAN`, contact phone and mobile values are omitted when printing.
- **One PDF is the paper.** Viewing, printing and sharing all use the PDF on screen, so what is seen is what prints. The file is named after the challan, such as `Delivery Challan DC1-2.pdf`.
- **The zoom is remembered on each device.** A PDF opens at the size someone last set there with the buttons, the wheel, a pinch or **Fit page**: one size for challans (A5) and one for labels (A4). It is never sent to other devices. Pressing the percent goes back to the full width. A double tap or double click only looks closer for a moment.
- **A challan opens on its paper.** Every challan shows its PDF first, every time. **Branded label** and **Non-branded label** beside it show its [carton labels](#carton-labels), and **Details** shows the saved record: figures, facts, boxes, tare working and order links. Edit, Print and Share are in reach from all four, and Print 3 copies, always of the challan, is in the more menu. From **Details**, Print and Share take the challan. On a PC a challan is a whole page, never a popup, and Back returns to where it was opened.
- A job work record opened from **Job work** opens on its yarn, and **View challan** in its more menu opens the paper. A **No challan** record has no paper, and a draft never shows as one.
- A list row can print and share a challan without opening it, with the same choice of where.
- The paper is A5 landscape with the Original on the left and the Duplicate on the right. A Triplicate prints on its own sheet with a blank right half.
- A long challan continues on numbered pages that repeat the firm, party and number, and the totals always cover the whole challan. A very long address, order list, remark or terms text prints on continuation pages.

| App     | Print on this device                                                                                          | Share                                                                       |
| ------- | ------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Web     | The browser's print window. A browser that cannot print inside a page opens the PDF in a new tab, or saves it | The device's share sheet where the browser can send files, and **Save PDF** |
| Desktop | The system print window                                                                                       | The app's own WhatsApp tab, and **Save PDF** with a folder to choose        |
| Android | The system print screen                                                                                       | The system share sheet                                                      |

All three can also [print on another PC](#printing-on-another-pc) while one is online.

```mermaid
flowchart LR
  Record["Saved challan"] --> Pick{"On screen"}
  Pick -->|"Challan, shown first"| Paper["A5 challan"]
  Pick -->|"Branded label"| Own["A4 labels, our firm on top"]
  Pick -->|"Non-branded label"| Plain["A4 labels, the party on top"]
  Paper --> Pdf["One PDF"]
  Own --> Pdf
  Plain --> Pdf
  Pdf --> See["Viewer"]
  Pdf --> Print{"Print: is another PC online?"}
  Print -->|"No"| Here["This device"]
  Print -->|"Yes, and the person chooses"| Here
  Print -->|"Yes, and the person chooses"| There["That PC's printer"]
  Pdf --> Share{"Share"}
  Share -->|"Web"| Sheet["Share sheet or Save PDF"]
  Share -->|"Desktop"| Pc["WhatsApp tab or Save PDF"]
  Share -->|"Android"| Phone["Share sheet"]
```

- Closing the print window, the share sheet or the Save window is not an error.

### Printing on another PC

Any PC that runs the desktop app and has a printer can print for the phone, the website and other PCs.

- **Any number of PCs, and the person picks one.** Every PC online is listed by its name, also when there is only one. The app never chooses.
- **Only what is online is offered.** With no PC online there is no trace of remote printing, and Print works as in the table above. A PC that sleeps, quits or loses its network is off the list within about half a minute, at once when it closes or goes to sleep properly.
- **Who:** everyone who may see the challan. The server checks that before the job goes out.
- **What:** the challan, 3 copies of it, the branded labels or the non-branded labels. The PC reads the record with the sign-in of the person using it and makes the same PDF as the viewer. When that person may not see the record, nothing prints and the sender reads why.
- **Any printer, any brand.** Every printer entry of the PC is listed by its Windows name, without PDF writers, fax and OneNote. A printer added twice in Windows, such as `Labels, tray 2`, is two entries and works as a preset: what the app does not set, such as the tray and the quality, stays as that entry has it.
- **Options:** printer, copies, paper size, pages, and two-sided and color only where that printer has them. What could not be read from the printer is not offered. Paper starts at the document's own, A5 for a challan and A4 for labels. The printer, paper, two-sided and color chosen last are remembered on the device for that PC and document; copies and pages always start at 1 and All.
- **Another paper size** never enlarges. A challan on A4 keeps its real size on the top half. What does not fit is scaled down, and one line says so.
- **One notification** follows the job: sent, printing, printed, or why not. **Cancel** works until the PC takes the job. **Printed** means the printer's queue took it; paper, ink and jams are not known.
- **At most once.** A job not taken in 60 seconds expires and never prints later. When the line drops in the middle, the app says that it may have printed and never repeats it by itself.
- **On the PC** the app must run: open, minimized, in the tray or behind the lock screen, but not asleep. Settings has **Print from other devices**, on from the start when the PC has a printer, and **Name of this PC**, which starts as the computer's name. Printing on the PC itself keeps the system print window.
- An update waits for a running job before it restarts the app.

The states are in [state-machines.md](state-machines.md#printing-on-another-pc).

### Carton labels

- Every saved challan with box rows has labels: delivery, job work and custom. Nothing is asked first; they are made when someone goes to them.
- **One label for each box row**, in the order and with the box numbers of the printed challan. On a job work challan the party is the job worker.
- **Branded label** has our firm's name in the heading and the party in a row of its own. **Non-branded label** has the party in the heading, and our name is nowhere on it or in the file's own details.
- A label shows the lot, carton number, cheese (cones), denier, shade (color), gross, tare (the row's whole tare), net and `Note: Please do not mix different lots.` A row marked **Bag** says **Bag no.** in place of **Carton no.**
- A value the row does not have is left out with its name, and the rest stays in place. Gross and net without a weight show `-`. A long name prints smaller, on more lines when needed, and is never cut.
- Labels print on A4 portrait, six equal parts to a sheet, 105 by 99 mm each, filled left to right, then down. Thin dashed lines show the one cut down and the two across. Parts left over on the last sheet stay blank.
- Files are named `Branded labels DC1-2.pdf` and `Labels DC1-2.pdf`.
- Labels are cut by size, so they print at **Actual size**, also on another PC. The PDF asks for it and the app passes A4. A browser, a phone's print screen or a printer's own settings can still shrink a page, so **Fit to page** must be off there.

## Controls

- Filter chips use `outline` style.
- PC Filters menu stays open after picking an option or clicking **Clear filters**; it closes on Escape, an outside click, or clicking **Filters** again.

## Reference

- Pending items and open decisions: [backlog.md](backlog.md).
