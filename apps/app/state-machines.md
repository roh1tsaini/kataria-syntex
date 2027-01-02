# State machines and concurrency reference

What can be in which state in `apps/app`, what moves it, and which lock keeps two writers apart. Business rules stay in [spec.md](spec.md), open work in [backlog.md](backlog.md).

## Writes and locks

- A read never opens a transaction. A helper typed `Database` may run independent reads together; one typed `Db` may hold a transaction handle and runs its queries one at a time, because TiDB's HTTP driver refuses overlapping statements.
- Every business write goes through `businessTransaction` in [permissions.ts](src/server/auth/permissions.ts): `READ COMMITTED`, one joined read that locks the person, device and session and checks their rights, then the write.
- **Lock order, always the same:** `users` in ascending id, then `devices`, then `sessions`, then `companies`, then the records. User changes, device removal and QR approval follow it too ([authority.ts](src/server/auth/authority.ts)), so a removal cannot slip between the check and the write it must stop.

| Write                                                   | Lock after the person                                                      |
| ------------------------------------------------------- | -------------------------------------------------------------------------- |
| Orders, Job Work, challans, drafts, numbering and types | The firm's `companies` row ([lockCompany](src/server/modules/job-work.ts)) |
| Masters                                                 | One `app_settings` row for each kind, `lock:master:<kind>`                 |
| Color recipes                                           | `lock:color_recipe:save`                                                   |
| People                                                  | The target; for a block or role change every active admin as well          |

- A record also carries a `revision`. A save with an older one is refused, so nobody overwrites what they have not seen.
- A lot carries no revision. A return, and a lot's color and orders, are saved with the `updatedAt` the form read, and refused when the lot changed since. The same order edit, return edit or color and orders sent again after a lost answer is accepted and changes nothing.

### Save receipts

A new order, a new or edited challan or Job Work Challan, a return, a reject removal and every save of a draft carry a reference made by the client. `executeStockOperation` in [stock-operation.ts](src/server/lib/stock-operation.ts) stores the result in `stock_operations`, in the same transaction as the work, so a reference is absent or committed.

| Sent again with                | Answer                                                               |
| ------------------------------ | -------------------------------------------------------------------- |
| The same details               | The first result; nothing is written                                 |
| Other details                  | `operation_conflict`                                                 |
| A reference too old to look up | `operation_expired`, so a cleared receipt never reads as "not saved" |

## People and sign-in

### Account

```mermaid
stateDiagram-v2
  direction LR
  [*] --> Pending : developer setup on an empty database
  Pending --> Active : first sign-in with the setup code
  [*] --> Active : added by a manager or in Telegram
  Active --> Disabled : blocked
  Disabled --> Active : unblocked
```

- A block, a reset and a changed phone number or email sign out everywhere, void codes and raise `auth_version`. A changed role or access only raises `auth_version`. The last active admin cannot be blocked or made staff.
- The target lock, the authority check, the change and its Logs entry share one transaction ([management.ts](src/server/auth/management.ts)).
- **A session works** while the account is `active`, neither session nor device is revoked, and a non-null `expires_at` is still ahead. It is read again on every request; no authority is cached. Every answer carries `X-Auth-Version`.
- **A device** is live or revoked. A new approval from the same installation makes a new session. Presence is written at most every 5 minutes.

### Codes

`login_codes` holds requested codes (bound to one request, claim secret and installation) and created or setup codes (bound to one person; a new one retires the old).

```mermaid
stateDiagram-v2
  direction LR
  [*] --> Issued
  Issued --> Consumed : right code, or voided
  Issued --> Issued : wrong code, one attempt more
  Issued --> Exhausted : last attempt used
  Issued --> Expired : time is up
```

- Consuming is a compare-and-set on `consumed_at`, so one code signs in once. A wrong guess counts against the request and the person's created code.
- Starting again with the same request and secret sends nothing new. After 5 requests in 15 minutes, requests are accepted and nothing is delivered.
- Limits that matter are rows in `rate_limits` ([rate-limit.ts](src/server/lib/rate-limit.ts)). The in-memory ones ([fast-budget.ts](src/server/lib/fast-budget.ts), and [device-burst.ts](src/server/lib/device-burst.ts) at 600 requests a minute for one device) only spare the database.

### QR sign-in

```mermaid
stateDiagram-v2
  direction LR
  [*] --> Pending : 16-character code, 10 minutes
  Pending --> Approved : signed-in device confirms the last 4 characters
  Approved --> Claimed : new device collects its session
  Pending --> Expired
  Approved --> Expired
```

Approval and claim each compare and set `status` and `claimed_at`, so one of two wins. The claim checks again that the approving session and device live and its `auth_version` has not moved. Waiting is answered from a signed ticket and an in-memory limit, without a write ([qr-login.ts](src/server/auth/qr-login.ts)).

### Telegram flows

- `telegram_drafts` keeps one unfinished flow for each person and chat for 15 minutes. `revision` and `last_update_id` stop a double tap or a repeated delivery from moving it twice.
- `telegram_pending_actions` is `pending`, then `consumed` or `cancelled`, and expires after 5 minutes. Confirming compares the person, chat, action and payload and checks authority again. A refused change rolls the confirmation back to `pending`.

### AI connection

| From               | Event                                               | To                                        |
| ------------------ | --------------------------------------------------- | ----------------------------------------- |
| none               | A manager names it                                  | Waiting for its code                      |
| Waiting            | Right code on the Connect page                      | Granted for 5 minutes                     |
| Granted            | The app proves itself                               | Connected, with access and refresh tokens |
| Connected          | Refresh, current token or the last within 5 minutes | Connected, both tokens new                |
| Granted, Connected | Wrong proof, or an older refresh token              | Needs a new code                          |
| any                | New code                                            | Waiting, every token cleared              |
| any                | Switched off or on, removed                         | Paused with its tokens kept, or gone      |

Every step carries the old hash in its condition, so two requests cannot both succeed. A refresh while paused answers 503, so the app keeps its token ([connections.ts](src/server/ai/connections.ts)).

### Daily clean-up

[auth-maintenance.ts](src/server/lib/auth-maintenance.ts) runs in the daily cron and deletes in small batches: codes, confirmations and flows 15 minutes after they end, QR requests at their end, limits after a day. Every read checks the time itself, so a leftover row is never usable.

## Business records

### Order

```mermaid
stateDiagram-v2
  direction LR
  [*] --> Open : create
  Open --> Completed : complete, or its delivery challan
  Open --> Cancelled : cancel
  Completed --> Cancelled : cancel
  Cancelled --> Completed : complete
  Completed --> Open : reopen, or that challan no longer covers it
  Cancelled --> Open : reopen
```

- Asking for the status it already has answers `invalid_order_transition`. `finished_by` names the challan that completed it; a change by hand clears it. `status_changed_at` moves only with the status. Saving that challan again keeps the reason written on the order.
- The progress columns are results of its lots and deliveries, worked out again in the same transaction by [order-progress.ts](src/server/modules/order-progress.ts), on a restore too.
- Pending weight never stops a status change on the server; the screen asks first.

### Numbers

- `operation_sequences` holds the next number for each firm and series: `ORDER`, each challan, lots and boxes. A run of numbers is taken under the firm lock, so two saves never share one.
- A series that restarts yearly reads the bucket of its financial year, any other the empty bucket. Each number moves both, so turning the restart on or off repeats nothing.
- Changing a format compares it with every number used, Recycle bin included (`order_number_used`, `challan_number_used`). A record keeps its number and type name as printed.

### Challans and drafts

- `operation_records` is live or binned. Restoring needs the same firm, the 30-day limit and, for a send of rejects, rejects that are still free.
- A draft takes no number and changes no order. Saving it as a challan does both and deletes the draft in one transaction; a failed save leaves the draft, and a second one finds none. Drafts never enter the Recycle bin.

### Masters and Color recipes

Live or binned, and restored within 30 days. The save lock stands before the duplicate check, so two saves cannot both pass it (`master_name_taken`, `color_recipe_taken`). A save that changes nothing writes nothing.

### Error alerts

`diagnostics` counts repeats of one code and category in one row. `alert_at` and `alert_token` let one writer send the alert, at most once an hour ([diagnostics.ts](src/server/lib/diagnostics.ts)).

## The app

### Session

`useAuth` in [auth.ts](../../packages/app-core/src/store/auth.ts) is `loading`, `guest` or `authed`.

- Every return to the foreground checks `/auth/me` again. A 401 from any route ends the session; a 401 while signing in only means the attempt failed.
- `bootstrapGeneration` drops a late answer of an older check, `sessionGeneration` one from a session already replaced, and `logoutFlight` keeps a sign-out from being undone.
- A profile this build cannot read means the app is out of date, never signed out. Below `minAppVersion` the server answers 426, and the update dialog opens before anyone is signed out.
- Reachability is its own store ([sync-state.ts](../../packages/app-core/src/offline/sync-state.ts)). An error from the health address still means reachable.

### Saving a record

[use-operation-save.ts](src/main/ui/hooks/use-operation-save.ts) and the controllers in `packages/app-core` share one contract.

```mermaid
stateDiagram-v2
  direction LR
  [*] --> Saving : save
  Saving --> Committed : confirmed
  Saving --> Rejected : refused
  Saving --> Uncertain : answer lost
  Uncertain --> Checking : check
  Checking --> Committed
  Checking --> Rejected : not saved
  Uncertain --> Saving : same save again
  Uncertain --> Invalidated : other person or firm
```

- One save at a time: a second tap while one is open does nothing. After a conflict or an expired receipt the same save cannot be tried again.
- A draft needs no such question. When its answer was lost, **Save draft** sends the first save again as it was, then what was typed since on top of it ([use-draft-save.ts](src/main/ui/hooks/use-draft-save.ts)).
- The save belongs to a person and a firm. Changing either drops it with its message. Leaving the page keeps an unsettled one, and coming back shows it again.
- [use-pending-save-guard.ts](src/main/ui/hooks/use-pending-save-guard.ts) blocks leaving while a save is unsettled, [use-discard-guard.tsx](src/main/ui/hooks/use-discard-guard.tsx) asks before unsaved work is lost.

### Work tabs

- [work-tabs.ts](src/main/store/work-tabs.ts) holds the open tabs and the active one, never business data. When access shrinks, tabs that are no longer allowed go and the address follows the tab that stays.
- Switching waits only for an unsettled save or an open dialog. Unsaved work in another tab never stops the sidebar or Search in this one; in the same tab the sidebar asks once before discarding it. Closing a tab with unsaved work shows that tab first and asks.
- One record has one editor. Opening it again goes to the tab that has it ([work-tab-editor.ts](src/main/lib/work-tab-editor.ts)).
- Changing the firm waits until no tab has unsaved work.

### Updates

[updates.ts](src/main/store/updates.ts) is `idle`, `checking`, `downloading`, `ready`, `installing` or `error`, and a second tap never starts a second download.

- **Desktop:** the staged update installs on a tap, or after 10 quiet minutes ([auto-restart.ts](src/main/lib/auto-restart.ts)). Address, tabs and calculator come back, form contents do not.
- **Android:** a web bundle whose `minNativeVersionCode` the phone meets comes first, otherwise the APK. Native code checks the signature before the download. A ready bundle waits for the background or a tap, and for unsaved work ([update-hold.ts](src/main/ui/lib/update-hold.ts)). `notifyAppReady()` runs before any request, and only then does the newest version that started move up, so a broken bundle rolls back and an older signed one is refused.
- **Web:** a missing file after a deploy reloads the page once for that file, and never over unsaved work ([lazy-route.ts](src/main/lib/lazy-route.ts)).

## Native shells

### WhatsApp on the desktop

```mermaid
stateDiagram-v2
  direction LR
  [*] --> Waiting : files written, no chat open
  Waiting --> Ready : chat open
  Ready --> Attaching : Attach tapped
  Attaching --> Attached : WhatsApp shows its preview
  Attaching --> Failed : chat changed, preview already open or page lost
  Failed --> Ready
```

- A new share replaces the waiting one and deletes its folder. Attached files are deleted after a delay, because WhatsApp still reads them, also when the tab closes.
- Attaching stops when the chat, the window size or the account changes in the middle ([window.ts](electron/whatsapp/window.ts), [attach.ts](electron/whatsapp/attach.ts)).

### Printing on another PC

A job lives in the print desk, one Cloudflare Durable Object ([desk.ts](src/server/print/desk.ts)), and never in TiDB. The PC's half is in [electron/station](electron/station).

```mermaid
stateDiagram-v2
  direction LR
  [*] --> sent : Print, for a PC that answers
  sent --> printing : the PC takes it, and the desk says go
  sent --> cancelled : Cancel
  sent --> expired : 60 seconds
  printing --> done : the printer's queue took it
  printing --> failed : the PC says why
  printing --> unknown : no line for 30 seconds, or 6 minutes
  done --> [*] : deleted after 10 minutes
```

- **At most once.** The sender makes the job's id, so sending it again returns the same job. A PC prints only after `go`, which is sent once and only from `sent`; nothing ever returns to `sent`. The PC also remembers the ids it took.
- **Late is never.** The desk checks the 60 seconds again when the PC asks. The PC drops a job whose `go` came more than 90 seconds after the offer, or whose turn came after 3 minutes, so one that slept prints nothing old.
- **A dropped line** clears offers that were not taken, and the next line gets them again while they are fresh. A running job goes on, and its result is sent on the next line. A PC that comes back without knowing the job makes it `unknown` at once.
- **Order on the PC:** one job at a time for each printer. An update restart takes no new job and waits for the running one.

A PC's line ([line.ts](electron/station/line.ts)):

| What happens                                        | What the PC does                                                               |
| --------------------------------------------------- | ------------------------------------------------------------------------------ |
| No answer to a ping (every 15 seconds)              | Opens a new line after 2 seconds, then 4, 8 and so on, at most 5 minutes       |
| The computer wakes, or someone signs in             | Opens a line at once                                                           |
| The computer goes to sleep, or the app quits        | Closes the line, so the PC leaves the list at once                             |
| Sign-out, a removed device or a change to a person  | The server closes the line; the PC connects again and is checked as new        |
| Refused: signed out, no access or too old a version | Stays closed until a sign-in, a wake or an unlock, because each try reads TiDB |
| No line to be had, after ten tries                  | Tries once an hour                                                             |
| Another PC online has the same id, as in a copy     | Takes a new id and connects again                                              |

The desk counts a PC as online while its last ping is under 35 seconds old.

### Android installer

```mermaid
stateDiagram-v2
  direction LR
  [*] --> Idle
  Idle --> Downloading
  Downloading --> Staged : size, hash and app name match
  Downloading --> Idle : failed
  Staged --> Settings : installing not allowed yet
  Settings --> Installer : allowed
  Settings --> Idle : still blocked
  Staged --> Installer
  Installer --> Idle : Android reports
```

One call at a time. A destroyed bridge ends it as `stalled`, and a failed session is abandoned, because some phones refuse every later install otherwise ([InstallerPlugin.kt](../android/android/app/src/main/kotlin/com/katariasyntex/threads/InstallerPlugin.kt)).

### Other guards

- Desktop state and the sign-in token are written one at a time to a temporary file and then renamed ([state.ts](electron/state.ts), [session-token.ts](electron/session-token.ts)). A read that began before a write never replaces it; Android's token follows the same rule.
- Printing on Android is one job, settled by its end, a failed start, 2 seconds after the app returns, or the app closing ([DocumentPrintPlugin.kt](../android/android/app/src/main/kotlin/com/katariasyntex/threads/DocumentPrintPlugin.kt)).
