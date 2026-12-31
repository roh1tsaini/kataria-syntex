# State machines and concurrency reference

Every explicit and implicit state machine in `apps/app`, with its storage, transitions, invariants and current concurrency guards.

- Owners: this file owns the machine index, transition tables and current guard map. Business rules stay in [spec.md](spec.md); planned work stays in [backlog.md](backlog.md); UI values stay in [design.md](design.md).
- Scope: `apps/app` server and client, `packages/app-core`, `packages/shared`, `apps/app/electron` and `apps/android`.
- Shell tags: `Android:`, `Web:`, `Desktop:`. Phone and wide are form factors, never shells.

## How to read this file

- A machine is **explicit** when the code stores a status column or a discriminated union; it is **implicit** when the state is derived from nullable timestamps, counters or flags.
- Every transition table names the states, the trigger, the guard that must hold, and the storage touched.
- Derived states are written as `derived` and always name the columns they are computed from, so a reader can re-check them in SQL.
- Current guards name durable symbols and owning files, not brittle line numbers.
- A number quoted here is a code constant that decides a transition. A business limit behind the same value stays owned by [spec.md](spec.md) and is linked, not restated.

## Concurrency baseline

Every business write in this app runs through one shape. Reading the state machines below without this shape leads to wrong conclusions about what can interleave.

### Transaction shape

- `db.transaction()` in [db.ts](src/server/lib/db.ts) opens a TiDB transaction over the HTTP driver. There is no connection pool inside a request, so the transaction handle is the only place a statement may run.
- Business writes call `businessTransaction(db, auth, write)` in [permissions.ts](src/server/auth/permissions.ts), which opens the transaction, takes the authority locks, and only then runs the caller's `write`.
- Reads do not open transactions. Exported `list*`, `read*` and `get*` helpers that may run independent top-level reads use `Database`, not `Db`. `Db` may be a transaction handle, while `Database` supports independent reads outside a transaction. Transaction-scoped helpers use `Db` and run their statements sequentially on that handle per Section 6 of [AGENTS.md](../../AGENTS.md).
- `Transaction` in [db.ts](src/server/lib/db.ts) is derived from `Database["transaction"]`, so the handle type is never hand-written.

### Lock order for business writes

`assertBusinessWriteAccess` in [permissions.ts](src/server/auth/permissions.ts) takes row locks with `for("update")` in this order, and every caller inherits it:

1. `users` - the acting account, by id.
2. `devices` - `(id, user_id)`.
3. `sessions` - `(id, device_id)`.

The order is written as a comment on the function and is load-bearing: user changes and device revocation in [users.ts](src/server/auth/users.ts) and QR approval and claim in [qr-login.ts](src/server/auth/qr-login.ts) take the same locks in the same order, so a revocation cannot interleave with the write it is meant to stop.

- `lockUsers` in [authority.ts](src/server/auth/authority.ts) locks at most two users in one ascending `inArray(...).orderBy(asc(users.id)).for("update")` statement. Never a per-user loop.
- `lockDevices` and `lockSessionAuthority` in the same file lock devices and sessions only after every user involved is held.

### Company-row and record-row serialization

Two writes that touch the same firm's operations must not interleave, so firm-scoped writes take a `companies` row lock first. The lock is not universal; the table below records what each path actually locks, verified against the code.

| Write path               | First lock                                                                                                    | Then                    |
| ------------------------ | ------------------------------------------------------------------------------------------------------------- | ----------------------- |
| Operation register write | `companies` row via `lockOperationCompany` in [operation-records.ts](src/server/modules/operation-records.ts) | `operation_records`     |
| Order create             | `companies` row, then `order_sequences` in [orders-actions.ts](src/server/modules/orders-actions.ts)          | `orders`, `order_lines` |
| Order update and status  | `orders` row via `lockedOrder`                                                                                | `order_lines`           |
| Master save              | the master row, when editing an existing record                                                               | children                |

Order edits therefore serialize on the order row rather than the firm row. That is correct for its own invariant, and no path may assume a firm lock it did not take.

### Sequential awaits inside one TiDB HTTP transaction

- A TiDB HTTP transaction rejects overlapping statements. Inside `write(tx)` every `await` is sequential.
- Independent top-level reads may run together with `Promise.all`, and such a helper is typed `Database`, never `Db`. `Db` may be a transaction handle; `Database` never is.
- Batch instead of loop: multi-row `insert().values(rows)` and grouped `inArray` updates. No insert or update in a per-row loop inside a transaction.
- Size the input limit, not the roundtrip: a rejected statement is cheaper than a larger payload only when the check is local.

## Master state-machine index

| Domain | Machine                       | Kind     | Storage or file                                                                                                     | States                                                                            |
| ------ | ----------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| 1      | User account                  | explicit | `users.status`                                                                                                      | `pending`, `active`, `disabled`                                                   |
| 1      | Session validity              | implicit | `sessions`, `devices`, `users`                                                                                      | valid, expired, revoked, disabled                                                 |
| 1      | Device registration           | explicit | `devices.revoked_at`                                                                                                | live, revoked                                                                     |
| 1      | Session lifetime              | implicit | `sessions`, `devices`, `users`                                                                                      | persistent, ended                                                                 |
| 1      | Sign-in code                  | explicit | `login_codes` (requested, created and `/setup` codes)                                                               | issued, consumed, expired, exhausted                                              |
| 1      | QR sign-in                    | explicit | `qr_logins.status`, `claimed_at`                                                                                    | pending, approved, claimed, expired                                               |
| 1      | Telegram pending confirmation | explicit | `telegram_pending_actions.status`, `chat_id`                                                                        | pending, consumed, cancelled, expired                                             |
| 1      | Rate limit bucket             | implicit | `rate_limits`                                                                                                       | open, full, reset                                                                 |
| 2      | Operation reference           | explicit | `stock_operations.state`                                                                                            | absent, pending, committed                                                        |
| 2      | Caller-visible save outcome   | derived  | [stock-operation.ts](src/server/lib/stock-operation.ts)                                                             | `unknown`, `not_saved`, `committed`, `conflict`, `expired`                        |
| 2      | Recycle bin item              | implicit | `deleted_at` (per firm for orders and operations; shared for masters and Color recipes)                             | live, binned                                                                      |
| 3      | Order                         | explicit | `orders.status`                                                                                                     | `open`, `in_progress`, `completed`, `cancelled`                                   |
| 3      | Order line                    | explicit | `order_lines.status`                                                                                                | `open`, `in_progress`, `completed`, `cancelled`                                   |
| 3      | Order number                  | implicit | `order_sequences.next_number`                                                                                       | next, consumed                                                                    |
| 3      | Operation record              | implicit | `operation_records.deleted_at`                                                                                      | live, binned, restored                                                            |
| 3      | Job Work Challan close        | implicit | `job_work_send` record `closedManually`                                                                             | open, closed                                                                      |
| 3      | Challan type number           | implicit | `operation_sequences`                                                                                               | next, consumed, reset at financial year                                           |
| 3      | Challan draft                 | explicit | `challan_drafts` (`company_id`, `challan_type`, `data`, `revision`, `created_at`, `updated_at`)                     | saved, converted, deleted                                                         |
| 3      | Master record                 | explicit | `companies`, `parties`, `qualities`, `colors`, `tare_items` (`deleted_at`)                                          | live, edited, binned, restored                                                    |
| 3      | Color recipe record           | explicit | `color_recipes` (linked Denier `quality_id`, linked color, optional note, nullable `swatch_hex`, `deleted_at`)      | live, edited, binned, restored                                                    |
| 3      | Diagnostic alert bucket       | implicit | `diagnostics.alert_at`                                                                                              | fresh, grouped                                                                    |
| 4      | Client auth store             | explicit | [auth.ts](../../packages/app-core/src/store/auth.ts)                                                                | `loading`, `guest`, `authed`                                                      |
| 4      | Bootstrap generation          | implicit | [auth.ts](../../packages/app-core/src/store/auth.ts)                                                                | current, superseded                                                               |
| 4      | Reachability                  | explicit | [sync-state.ts](../../packages/app-core/src/offline/sync-state.ts)                                                  | online, offline, unknown                                                          |
| 4      | Safe save                     | explicit | [use-operation-save.ts](src/main/ui/hooks/use-operation-save.ts)                                                    | `idle`, `saving`, `checking`, `uncertain`, `committed`, `rejected`, `invalidated` |
| 4      | Updates store                 | explicit | [updates.ts](src/main/store/updates.ts)                                                                             | `idle`, `checking`, `downloading`, `installing`, `ready`, `error`                 |
| 4      | Masters store                 | implicit | [masters.ts](src/main/store/masters.ts)                                                                             | empty, loading, loaded, stale                                                     |
| 4      | Work tabs                     | explicit | [work-tabs.ts](src/main/store/work-tabs.ts)                                                                         | open, active, closed, reconciled                                                  |
| 4      | URL task stack                | implicit | [next-path.ts](../../packages/shared/src/next-path.ts)                                                              | safe target, rejected target                                                      |
| 4      | Overlay registry              | implicit | [overlay-registry.ts](src/main/ui/lib/overlay-registry.ts)                                                          | no overlay, dialog open, work page open                                           |
| 4      | Save guard depth              | implicit | [use-pending-save-guard.ts](src/main/ui/hooks/use-pending-save-guard.ts)                                            | unlocked, held                                                                    |
| 4      | Camera stream                 | implicit | [use-camera-stream.ts](src/main/ui/hooks/use-camera-stream.ts)                                                      | idle, opening, live, failed, stopped                                              |
| 4      | QR decoder                    | implicit | [qr-decoder.ts](src/main/lib/qr-decoder.ts), [qr-reader-worker.ts](src/main/lib/qr-reader-worker.ts)                | cold, warm, busy, closed                                                          |
| 4      | Device permissions            | explicit | [device-permissions.ts](src/main/lib/device-permissions.ts)                                                         | `prompt`, `granted`, `denied`, unsupported                                        |
| 4      | Haptics preference            | explicit | `threads-haptics.v1`                                                                                                | enabled, disabled                                                                 |
| 4      | Chunk reload guard            | implicit | [lazy-route.ts](src/main/lib/lazy-route.ts)                                                                         | armed, spent                                                                      |
| 4      | Pointer drag                  | implicit | [use-pointer-drag.ts](src/main/ui/hooks/use-pointer-drag.ts)                                                        | idle, pressing, dragging, dropped                                                 |
| 4      | Session hint                  | implicit | [session-hint.ts](src/main/ui/lib/session-hint.ts)                                                                  | unknown, cached, cleared                                                          |
| 5      | Desktop state write queue     | implicit | [state.ts](electron/state.ts)                                                                                       | idle, writing, flushing                                                           |
| 5      | Electron updater              | explicit | [updater.ts](electron/updater.ts)                                                                                   | `idle`, `checking`, `available`, `not-available`, `downloading`, `ready`, `error` |
| 5      | Electron windows and IPC      | implicit | [main.ts](electron/main.ts)                                                                                         | created, loading, ready, closing, destroyed                                       |
| 5      | Desktop WhatsApp tab          | explicit | [window.ts](electron/whatsapp/window.ts)                                                                            | `ready`, `attaching`, `no-chat`, `preview-open`, `failed`                         |
| 5      | Desktop share pipeline        | implicit | [window.ts](electron/whatsapp/window.ts)                                                                            | preparing, writing, waiting, attaching, attached                                  |
| 5      | Android installer             | implicit | [InstallerPlugin.kt](../android/android/app/src/main/kotlin/com/katariasyntex/threads/InstallerPlugin.kt)           | idle, downloading, awaiting settings, awaiting installer, staged, installed       |
| 5      | Android permissions           | explicit | [PermissionsPlugin.kt](../android/android/app/src/main/kotlin/com/katariasyntex/threads/PermissionsPlugin.kt)       | `prompt`, `granted`, `denied`, settings handoff                                   |
| 5      | Android secure token          | implicit | [SecureTokenPlugin.kt](../android/android/app/src/main/kotlin/com/katariasyntex/threads/SecureTokenPlugin.kt)       | absent, encrypted at rest, cached in memory                                       |
| 5      | Android local cache           | implicit | [LocalCachePlugin.kt](../android/android/app/src/main/kotlin/com/katariasyntex/threads/LocalCachePlugin.kt)         | cold, hydrated                                                                    |
| 5      | Android keyboard insets       | implicit | [KeyboardInsetsPlugin.kt](../android/android/app/src/main/kotlin/com/katariasyntex/threads/KeyboardInsetsPlugin.kt) | hidden, shown                                                                     |
| 5      | Android document print        | implicit | [DocumentPrintPlugin.kt](../android/android/app/src/main/kotlin/com/katariasyntex/threads/DocumentPrintPlugin.kt)   | idle, rendering, printing, destroyed                                              |
| 5      | Auth and QR polling UI        | implicit | [auth.tsx](src/main/ui/pages/auth.tsx)                                                                              | form, polling, approved, claimed, failed                                          |
| 5      | Update dialog                 | derived  | [updates.ts](src/main/store/updates.ts)                                                                             | hidden, required, optional, failed                                                |

## Domain 1 - Server authentication, access and Telegram control

### User account lifecycle

States: `pending`, `active`, `disabled`, stored in `users.status` with a `pending` default in [schema.ts](src/server/db/schema.ts). A user has a `name`, a `role` (`developer`, `admin` or `staff`), per-area `access`, and a `phone`, an `email` or both. Who may change whom: [spec.md](spec.md#people-access-and-telegram-control).

| From       | To         | Trigger                                  | Guard                                                                                                                                                                       |
| ---------- | ---------- | ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| none       | `pending`  | confirmed first-run setup flow           | developer's private chat, empty database, one `app_settings` lock row; role `developer`, with a 5-minute setup code                                                         |
| `pending`  | `active`   | first sign-in claim with the setup code  | role `developer`, compare-and-set on `status` and `auth_version`; issues the first session in the same transaction                                                          |
| none       | `active`   | a manager or trusted person adds someone | `mayManage` in [management.ts](src/server/auth/management.ts), unique phone and email; from Telegram only once the developer account exists                                 |
| `active`   | `disabled` | block                                    | never the developer; not the last active admin (every active admin locked in one read); signs out everywhere, voids codes, advances `auth_version`                          |
| `disabled` | `active`   | unblock                                  | same right as block; the person signs in again                                                                                                                              |
| any        | unchanged  | reset                                    | signs out everywhere, voids codes, advances `auth_version`                                                                                                                  |
| any        | unchanged  | edit                                     | a changed phone or email signs out and voids codes; a changed role or access only advances `auth_version`; the last active admin cannot become staff; a name is just a name |

- Every change runs in `managedTransaction` in [management.ts](src/server/auth/management.ts): target lock, authority recheck (app session, or Telegram trust and confirmation), write and History entry in one transaction.
- Read-side parsing in `parseUserStatus` and `parseUserRole` in [packages/shared](../../packages/shared/src/auth-core.ts) never treats an unknown stored value as usable.

```mermaid
stateDiagram-v2
  direction LR
  [*] --> Pending : /setup MOBILE confirmed
  Pending --> Active : first sign-in claim with setup code
  [*] --> Active : added
  Active --> Disabled : blocked
  Disabled --> Active : unblocked
  Active --> Active : reset or edited
  Disabled --> Disabled : reset or edited
```

### Effective session validity

Derived by `authenticatedIdentity` in [session.ts](src/server/auth/session.ts). A session is usable only when all of these hold:

1. `users.status` is `active`.
2. `sessions.revoked_at` is null.
3. `devices.revoked_at` is null.
4. `users.auth_version` is a positive safe integer.
5. `sessions.expires_at` is null, or still in the future when a non-null value exists.

Every request re-reads these values with the role and access, and sends `X-Auth-Version`; the server keeps no cached authority. A business write also needs the version the request started with. Sign-in stays active until the user signs out or removes the device, or is blocked, reset or given a new phone number or email.

### Device lifecycle

States: live and revoked, stored on `devices.revoked_at`, with `last_seen_at` presence tracking.

| From    | To      | Trigger                                                                                 | Guard                                                  |
| ------- | ------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| none    | live    | first sign-in on an installation                                                        | `(user_id, installation_id)` unique; sends an alert    |
| live    | live    | presence refresh                                                                        | `PRESENCE_INTERVAL_MS` is 5 minutes                    |
| live    | revoked | own removal, removal by a manager or Telegram, block, reset or a new sign-in identifier | row locked under `devices`                             |
| revoked | live    | a newer sign-in approval from the same installation                                     | new device row or renewed installation and new session |

- Code sign-in needs no device approval step. QR sign-in is self-only: a signed-in device approves its own new device with the last 4 characters of the 16-character code. Rules: [spec.md](spec.md#qr-code-sign-in).

### Session lifecycle

All active users share one persistent lifetime. `sessions.expires_at` is null. The cookie max-age is `PERSISTENT_COOKIE_MAX_AGE_SECONDS` (400 days, the longest a browser keeps) in [session.ts](src/server/auth/session.ts), and activity renews it. Validity comes from the account status, device and session revocation checks and `users.auth_version`.

### Sign-in code

States: issued, consumed, expired, exhausted, stored on `login_codes` with `expires_at`, `consumed_at`, `attempts`, `auth_version`, `otp_hash`, `identifier_hash`, `budget_key`, `claim_secret_hash`, `installation_id`, `device_label` and `created_at`. A code is 8 characters from `LOGIN_CODE_ALPHABET`. Two kinds of row share the table:

- **Request:** made by sign-in start, bound to the request id, claim secret and installation. Its code is delivered and lives 5 minutes (`LOGIN_CODE_TTL_MS`) with 5 guesses (`LOGIN_CODE_ATTEMPTS`).
- **Created or setup code:** made for one person by [sign-in-code.ts](src/server/auth/sign-in-code.ts), budget key `created-code:<userId>`, stored as a keyed hash. A new one retires the old one. It lives `CREATED_CODE_TTL_MS` (10 minutes) or `SETUP_CODE_TTL_MS` (5 minutes) and survives `CREATED_CODE_ATTEMPTS` (100) wrong guesses.

| From                         | To        | Trigger                                           | Guard                                                                                                                             |
| ---------------------------- | --------- | ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| none                         | issued    | sign-in start request                             | configuration present, Turnstile on plain browsers, 30 starts per 15 minutes per IP and per installation                          |
| issued                       | issued    | repeat start with the same request id and secret  | same claim secret, identifier hash and installation; nothing sent                                                                 |
| issued                       | consumed  | claim with the request's code or the created code | compare-and-set on `consumed_at IS NULL`, within attempts and expiry, matching `auth_version`; a created code is consumed with it |
| issued                       | issued    | wrong code                                        | `attempts` incremented on the request and on the person's live created code                                                       |
| issued                       | exhausted | last allowed wrong code                           | the row's attempt limit                                                                                                           |
| issued                       | expired   | `expires_at` passes                               | the row's lifetime                                                                                                                |
| issued                       | consumed  | block, reset, new identifier or a newer code      | voided in the same transaction                                                                                                    |
| consumed, expired, exhausted | terminal  | repeat start                                      | rejected as `invalid_code`                                                                                                        |

- Unknown and blocked identifiers get an indistinguishable expiring request with no delivery and the same database work.
- Per person, 5 requests in 15 minutes (`START_MAX_PER_WINDOW`) deliver a code. Later ones are accepted and send nothing; the first of them sends one alert.
- Delivery is owned by [delivery](src/server/lib/delivery/index.ts): anything about the developer goes only to the private chat, everything else to the trusted group, or to the private chat while no group is set.
- Turnstile on plain browsers is checked by `verifyBrowserChallenge` in [admission.ts](src/server/auth/admission.ts) for login start and wide QR start; the signed admission ticket binds request id, claim secret hash and installation for 10 minutes.

```mermaid
stateDiagram-v2
  direction LR
  [*] --> Issued : start or create
  Issued --> Consumed : correct code, or voided
  Issued --> Issued : wrong code, attempts plus one
  Issued --> Exhausted : attempt limit reached
  Issued --> Expired : expiry passes
  Consumed --> Terminal : repeat start rejected
  Exhausted --> Terminal : repeat start rejected
  Expired --> Terminal : repeat start rejected
  Terminal --> [*]
```

### QR sign-in

States: `pending` and `approved` in `qr_logins.status`; claimed is `claimed_at`. `QR_TTL_SECONDS` is 10 minutes. Self-login only: the signed-in user approves their own new device, and an unbound QR signs the wide screen in as the scanning account. The requester exists on wide screens (`768px` and up) only.

| From              | To       | Trigger                                                                     | Guard                                                                                                                                                                                    |
| ----------------- | -------- | --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| none              | pending  | `startQrLogin` / `POST /api/auth/qr/start`                                  | Turnstile on plain browsers, 30 starts per 15 minutes per IP and per installation, 16-character CSPRNG code, signed ticket                                                               |
| pending           | pending  | approve screen reads details                                                | not claimed, not expired                                                                                                                                                                 |
| pending           | approved | approve by id plus last-4-character suffix, or full 16-character code on PC | approver is the signed-in session itself (`self`), suffix matches, approver session, device and auth version are current; compare-and-set on `status = pending` and `claimed_at IS NULL` |
| approved          | claimed  | `POST /api/auth/qr/status` returns a session                                | signed ticket, claim secret and installation match; approved session and device are still live and `approver_auth_version` still matches; claimed under the same lock                    |
| pending, approved | expired  | `expires_at` passes                                                         | both read and approve refuse                                                                                                                                                             |

```mermaid
stateDiagram-v2
  direction LR
  [*] --> Pending : start issues a 16-character code for 10 minutes
  Pending --> Pending : approve screen reads details
  Pending --> Approved : signed-in user confirms last 4 characters (self)
  Approved --> Claimed : claim hands over a session
  Pending --> Expired : expiry passes
  Approved --> Expired : expiry passes
  Claimed --> [*]
  Expired --> [*]
```

- Phone login has no QR requester button; a signed-in phone scans from Settings -> Connected devices -> `Sign in device` or the camera link `/login/scan/<id>`. Rules: [spec.md](spec.md#qr-code-sign-in).

### Telegram authority, drafts and pending confirmations

- Actions run from the developer's private chat (`TELEGRAM_ADMIN_ID`) or from a person posting in the trusted group (`TELEGRAM_GROUP_ID`); [telegram-authority.ts](src/server/auth/telegram-authority.ts) is the check, and there is no allowlist table. Rules: [spec.md](spec.md#people-access-and-telegram-control).
- Commands: `/start`, `/menu`, `/cancel`, and `/setup` in private only. All tasks run through buttons and one-question-at-a-time flows; there are no typed pipe commands.
- Freshness: typed messages must be at most 5 minutes old; tapped buttons are treated as fresh on arrival so old menus keep working, while pending confirmations enforce their own 5-minute expiry in SQL.
- Drafts: `telegram_drafts` stores one row per `(actor_id, chat_id)` with `kind`, `step`, Zod-validated `payload_json`, `question_message_id`, `revision`, `last_update_id`, `updated_at` and `expires_at` (15 minutes, renewed on each step). Starting a new flow replaces the old row. `revision` and `last_update_id` prevent duplicate webhook deliveries and double taps from advancing a step twice.
- Pending confirmations: `telegram_pending_actions.status` is `pending`, `consumed` or `cancelled`; expiry is a timestamp, not a stored status. Each row stores `actor_id`, `chat_id`, `source_update_id`, `action_kind`, `payload_json`, `created_at`, `expires_at`, `consumed_at` and `cancelled_at`.

| From     | To                | Trigger                            | Guard                                                                                                        |
| -------- | ----------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| none     | pending           | a trusted person asks for a change | nonce unique, source update id unique, the chat it came from stored, `expires_at` set 5 minutes ahead        |
| pending  | consumed          | the same person confirms           | compare-and-set on `status = pending` and matching actor, chat, action kind and payload; authority rechecked |
| pending  | cancelled         | the same person cancels            | compare-and-set on `status = pending`                                                                        |
| pending  | expired (derived) | `expires_at` passes                | confirm refuses                                                                                              |
| consumed | terminal          | second confirm                     | already non-pending                                                                                          |

```mermaid
stateDiagram-v2
  direction LR
  [*] --> Absent
  Absent --> Active : start flow (setup, add, edit, find, access)
  Active --> Active : answer, skip, back or toggle (revision + 1, expires_at + 15m)
  Active --> PendingConfirm : review / save changes creates confirmation
  Active --> Absent : cancel, leave without saving, or expiry
  PendingConfirm --> Absent : confirm, cancel or change something
  PendingConfirm --> Active : change something cancels pending confirmation
```

- A refused change rolls back the consumption with it, so the confirmation stays pending.
- Who changed what is in `change_history` (Recent changes); failure reports live in D1 (App health).

### Durable rate limits and isolate shields

- Durable: `rate_limits` rows written through `reserveBudgetsStrict` and `consumeBudgetsStrict` in [rate-limit.ts](src/server/lib/rate-limit.ts). These are the security control for sends and guesses.
- Isolate shield: `consumeFastBudget` in [fast-budget.ts](src/server/lib/fast-budget.ts) is best effort and never a substitute for a durable limit.
- Device burst: `consumeDeviceBurst` in [device-burst.ts](src/server/lib/device-burst.ts) allows `DEVICE_BURST_LIMIT` (600) per `DEVICE_BURST_WINDOW_MS` (60 seconds) per device, alerts at most once per `DEVICE_BURST_ALERT_WINDOW_MS` (15 minutes), and exempts sign-out only (`isBurstExempt` allows `POST /api/auth/logout`).

### Authentication maintenance retention

`cleanupAuthState` in [auth-maintenance.ts](src/server/lib/auth-maintenance.ts) runs once a day, in bounded indexed batches (`purgeInBatches`), and never from a login request. Every read checks expiry itself, so a leftover row is never usable.

| Table                      | Removed when                                     |
| -------------------------- | ------------------------------------------------ |
| `login_codes`              | `expires_at` is more than 15 minutes in the past |
| `telegram_pending_actions` | `expires_at` is more than 15 minutes in the past |
| `telegram_drafts`          | `expires_at` is more than 15 minutes in the past |
| `qr_logins`                | `expires_at` has passed                          |
| `rate_limits`              | the window is more than one day old              |

## Domain 2 - Stock operations and recycle bin

### Operation reference states

`stock_operations` stores one row per user and operation id, with `state` and the mirrored result.

| From      | To        | Trigger                                   | Guard                                             |
| --------- | --------- | ----------------------------------------- | ------------------------------------------------- |
| absent    | pending   | first write with a reference              | insert inside `executeStockOperation`             |
| pending   | committed | the write commits                         | result encoded and stored in the same transaction |
| committed | committed | retry with the same reference and payload | stored result returned, no second write           |
| committed | conflict  | same reference, different payload         | canonical payload hash compared                   |
| pending   | expired   | the resolution window passes              | `isExpiredIntentResolutionWindow`                 |

Caller-visible outcomes come from `getStockOperation` in [stock-operation.ts](src/server/lib/stock-operation.ts).

| Outcome     | Meaning                                           |
| ----------- | ------------------------------------------------- |
| `not_saved` | no row, so the write never started                |
| `unknown`   | a row exists and is still `pending`               |
| `committed` | a committed row with a matching scope and result  |
| `conflict`  | a committed row whose payload differs             |
| `expired`   | the reference is older than the resolution window |

```mermaid
stateDiagram-v2
  direction LR
  [*] --> Absent
  Absent --> Pending : first write inserts the row
  Pending --> Committed : same transaction stores the result
  Committed --> Committed : retry returns the stored result
  Pending --> Conflict : same reference, different payload
  Committed --> Conflict : same reference, different payload
  Pending --> Expired : resolution window passes
  Pending --> Absent : scheduled cleanup
  Committed --> [*]
```

`not_saved` and `unknown` are deliberately different. The first lets the client offer a safe retry; the second tells it to keep the outcome unresolved.

### Recycle bin per-entity lifecycle

Orders and operation records use the active firm's Recycle bin over `deleted_at`; `recycleBinCriteriaSchema` requires the active firm `company` id in [recycle-bin.ts](../../packages/shared/src/recycle-bin.ts). Deleted masters (`company`, `party`, `quality`, `color`, `tare_item`) and Color recipes stay shared across firms and list with `companyName: null`. `RECYCLE_RETENTION_MS` is 30 days and lives in [recycle-bin.ts](src/server/modules/recycle-bin.ts).

| Entity             | Table                      | Scope               | Protected when |
| ------------------ | -------------------------- | ------------------- | -------------- |
| `order`            | `orders` and `order_lines` | active firm         | never          |
| `challan`          | `operation_records`        | active firm         | never          |
| `job_work_send`    | `operation_records`        | active firm         | never          |
| `job_work_receive` | `operation_records`        | active firm         | never          |
| `company`          | `companies`                | shared across firms | never          |
| `party`            | `parties`                  | shared across firms | never          |
| `quality`          | `qualities`                | shared across firms | never          |
| `color`            | `colors`                   | shared across firms | never          |
| `tare_item`        | `tare_items`               | shared across firms | never          |
| `color_recipe`     | `color_recipes`            | shared across firms | never          |

| From   | To     | Trigger | Guard                                                                                        |
| ------ | ------ | ------- | -------------------------------------------------------------------------------------------- |
| live   | binned | delete  | row update in one transaction; master delete sets `deleted_at`                               |
| binned | live   | restore | signed-in account, row locked and 30-day cutoff checked; active firm for firm-scoped entries |

- Deleting the last active company returns `409 last_company_delete`; restoring a company brings back its linked operational records.
- Restoring a master rechecks active duplicate names (`409 master_name_taken`); restoring a color recipe rechecks an active Denier and Color and the duplicate pair (`409 color_recipe_taken`).

## Domain 3 - Orders, operation registers, masters and diagnostics

### Order and line status

`orders.status` and `order_lines.status` share one vocabulary: `open`, `in_progress`, `completed`, `cancelled`.

- `deriveOrderStatus` in [orders-core.ts](../../packages/shared/src/orders-core.ts) computes the order status from its lines. The server never invents one.
- A line may only leave `completed` or `cancelled` through a status action, which is why an update that drops such a line is a transition rather than an edit.
- `status_changed_at` records the last real status change, not the last save.

| Situation                                                   | Action in `changeOrderStatus`    | Line changes                                                                                                                              | Guard and resulting order status                                                                                                        |
| ----------------------------------------------------------- | -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| none                                                        | create                           | lines start `open`                                                                                                                        | number allocated before lines are inserted                                                                                              |
| any order with at least one `open` line                     | target `in_progress`             | each `open` line starts; closed lines stay unchanged                                                                                      | matching firm and revision; status derives from mixed lines                                                                             |
| any order with at least one `open` or `in_progress` line    | target `completed`               | each `open` and `in_progress` line completes; existing closed lines stay unchanged                                                        | optional reason; status derives from all lines, including mixed completed and cancelled lines                                           |
| any order with at least one non-cancelled line              | target `cancelled`               | cancel selected lines                                                                                                                     | optional reason; `cancelScope: "all"` cancels every non-cancelled line, while `"remaining"` cancels only `open` and `in_progress` lines |
| order with any `completed` line                             | target `cancelled`               | requires explicit `cancelScope`; leaving completed lines under `"remaining"` can derive `completed`, while `"all"` can derive `cancelled` | lack of scope rejects with `invalid_order_transition`                                                                                   |
| any order with at least one `completed` or `cancelled` line | target `open`, the reopen action | every `completed` and `cancelled` line reopens; `in_progress` lines stay unchanged                                                        | status becomes `open` when no `in_progress` line remains, otherwise it stays `in_progress`                                              |
| one identified line                                         | line-level status action         | that line alone changes; it may not already have the target status                                                                        | a completed line cannot be cancelled by a line-level action; use order-level cancellation with a scope                                  |

An order-level action with no eligible line rejects with `invalid_order_transition`. Every status action locks the order, checks its revision and derives `orders.status` through `deriveOrderStatus`; none trusts a client-supplied overall status. Completion and cancellation reasons are optional. Manual actions on Orders stay allowed with pending weight remaining; completing or cancelling with pending weight asks for UI confirmation showing the pending weight, while reopening moves the order back to Open directly without a pending-weight confirmation. Closing or reopening a Job Work Challan with pending weight asks for UI confirmation showing the pending weight. No pending-weight guard blocks an order status transition ([spec.md](spec.md#orders-job-work-and-challans)).

```mermaid
stateDiagram-v2
  direction LR
  [*] --> Open : create with open lines
  Open --> InProgress : start an open line
  Open --> Completed : complete all open lines
  InProgress --> Completed : complete remaining lines or cancel remaining beside a completed line
  Open --> Cancelled : cancel all non-cancelled lines, optional reason
  InProgress --> Cancelled : cancel all non-cancelled lines, optional reason
  Completed --> Cancelled : cancel all with completed-line scope
  Completed --> Open : reopen closed lines
  Cancelled --> Open : reopen closed lines
  InProgress --> InProgress : reopen closed lines while another line stays in progress
  Open --> Open : line edit keeps derived status
  Completed --> Completed : line edit keeps derived status
  Cancelled --> Cancelled : line edit keeps derived status
```

### Order numbering

`order_sequences.next_number` is a per-firm counter, locked before it is read inside the create transaction. Numbers are never reused on cancel or delete, and binned orders are ignored by the duplicate warning. Order update, status and delete mutations check the active firm id against `orders.company_id`.

### Operation records

Challan, Job Work Challan and Job Work Receive records share `operation_records` with kinds `challan`, `job_work_send` and `job_work_receive`. A Job Work Challan is stored as `job_work_send`. A challan record is `delivery` or `custom` (print only); there is no `return` or `packing` kind.

| From   | To     | Trigger                         | Guard                                                                |
| ------ | ------ | ------------------------------- | -------------------------------------------------------------------- |
| live   | binned | `changeOperationDeletion`       | active firm checked                                                  |
| binned | live   | Recycle bin restore             | signed-in account, active firm, row locked and 30-day cutoff checked |
| live   | edited | save, with a reason when issued | revision matches and active firm checked                             |

- Delivery Challans may link an Order, and their direct rows count toward Order dispatched. Custom Challans write no Order links or Job Work links ([spec.md](spec.md#orders-job-work-and-challans)).
- Reject rows stay in-app information only and never enter printed challan rows or good receive totals ([spec.md](spec.md#orders-job-work-and-challans)).

### Challan drafts

`challan_drafts` stores server-side drafts per firm in [challan-drafts.ts](src/server/modules/challan-drafts.ts): one row per draft with `id`, `company_id`, `challan_type`, JSON `data`, `revision`, `created_at` and `updated_at`. A draft stores `delivery`, `custom` or `job_work_send` fields; any field may be empty within schema limits. Saving a draft takes no number and writes no stock, allocation, order or report effect.

| From  | To               | Trigger                                                | Guard                                                                                                                                                                                                                                                                         |
| ----- | ---------------- | ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| none  | saved            | create draft                                           | signed-in active account, active firm, fields within limits; `revision` 1 and a generated id                                                                                                                                                                                  |
| saved | saved            | edit draft                                             | active firm, draft row locked for update, supplied revision matches, `revision` increments by 1                                                                                                                                                                               |
| saved | gone (converted) | normal challan or Job Work Challan save with `draftId` | active firm, draft locked for conversion in the same transaction, kind matches the record kind, normal validation and numbering run, order effects apply, then the draft row is deleted; a failed save rolls back and leaves the draft; converting again finds no draft (404) |
| saved | gone (deleted)   | delete draft                                           | active firm, draft row locked and deleted directly; drafts never enter the Recycle bin                                                                                                                                                                                        |

```mermaid
stateDiagram-v2
  direction LR
  [*] --> Saved : Save draft
  Saved --> Saved : Edit draft
  Saved --> Converted : Save as challan, same transaction
  Saved --> Deleted : Delete draft
  Converted --> [*]
  Deleted --> [*]
```

### Job Work Challan close

A Job Work Challan is the `job_work_send` record owned by the Job Work tab; incoming yarn is recorded as a linked Job Work Receive (`JWR`). Manual close and reopen set `closedManually` and stay allowed with pending weight remaining; the UI confirmation warns with the pending weight, and no pending-weight guard blocks either transition ([spec.md](spec.md#orders-job-work-and-challans)). Closing linked Job Work Challans from a Job Work Receive with `closeLinkedSends` stays allowed when weight remains pending after that receive; the form shows an inline warning and asks for confirmation before saving, while saving without closing stays unaffected ([spec.md](spec.md#orders-job-work-and-challans)). A linked Job Work Receive may credit more than the pending sent weight; the record saves and the over-receipt flag surfaces as `Received more than sent` ([spec.md](spec.md#orders-job-work-and-challans)).

| From   | To     | Trigger                              | Guard                                                                                                        |
| ------ | ------ | ------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| open   | closed | manual close                         | active firm, live row, revision matches; idempotent repeat                                                   |
| closed | open   | manual reopen                        | active firm, live row, revision matches; idempotent repeat                                                   |
| open   | closed | Receive save with `closeLinkedSends` | active firm, live row, revision matches; UI warns and confirms when pending weight remains after the receive |

### Challan type numbering

- `challan_types` holds the types a firm adds. None is built in. `challan_type` says what a type does (`job_work`, `delivery` or `custom`) and is fixed once the type is added.
- `takeChallanNumber` in [challan-types.ts](src/server/modules/challan-types.ts) runs inside the save's transaction, after the firm lock. It locks the type, reads the counter and moves it on.
- `operation_sequences` is keyed by firm, type id and financial year. A type that restarts yearly reads the bucket `financialYearKey` names, and any other type reads the empty bucket. Every number moves both buckets, so turning the restart on or off never repeats a number.
- Changing the prefix, suffix, restart or next number compares the new format with every number that type has printed, Recycle bin included, and rejects with `challan_number_used` when it would repeat one.
- The record keeps `typeName` and `challanNo` as printed. Deleting a type removes its counters and leaves its challans as they are; saving a new challan of it rejects with `challan_type_missing`.

### Direct operation rows

- Challan, Job Work Challan and Job Work Receive rows are direct entries. Box numbers are optional plain text with no sequence, stock reservation, allocation or conflict check.
- There is no Packaging record, stock pool, box-link table or batch-allocation table. Saving, binning, restoring and converting drafts changes only the operation and its explicit Order links.

### Masters

[masters.ts](src/server/modules/masters.ts) covers `company`, `party`, `quality`, `color` and `tare_item`. Masters data is shared across firms, with no built-in master records. One Parties list covers customers and job workers, and a party can be a customer, a job worker, or both.

| From   | To        | Trigger                            | Guard                                                                                    |
| ------ | --------- | ---------------------------------- | ---------------------------------------------------------------------------------------- |
| none   | live      | create                             | signed-in account, normalized fields, no active duplicate name (`409 master_name_taken`) |
| live   | live      | edit with a real change            | record locked when editing, no active duplicate name                                     |
| live   | unchanged | save with no normalized difference | write skipped, current record returned                                                   |
| live   | binned    | delete                             | sets `deleted_at` for the shared 30-day Recycle bin                                      |
| binned | live      | restore                            | signed-in account, within 30-day retention, row locked, no active duplicate name         |

- Active duplicate names are blocked across all five master kinds after trimming, case-folding and collapsing internal spaces; the server rejects with HTTP `409 master_name_taken`. Color recipes use their own duplicate pair rule below.
- Companies keep the `phones` list only; Parties keep `alertDays` only on job-worker details. Tare item `grams` may be blank and reads as `0 g` everywhere.
- Company delete and restore follow the last-active-firm guard and linked-record restore rule in Recycle bin per-entity lifecycle above.

### Color recipes

`color_recipes` links a required Denier (`quality_id` referencing `qualities.id`), a required Color (`color_id` referencing `colors.id`), an optional note and an optional nullable `swatch_hex` (`varchar(7)`, lowercase `#rrggbb`), shared across all firms and outside the masters module. Reads join the live Denier and Color names, so renaming a Denier updates its recipes live; register order is Denier, then Color. An active duplicate `(quality_id, color_id)` pair is rejected with `409 color_recipe_taken`. The `swatch_hex` value is preserved on edit, soft-delete, Recycle bin listing and restore; clearing the swatch saves null.

| From   | To     | Trigger                 | Guard                                                                                                                                 |
| ------ | ------ | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| none   | live   | create                  | signed-in account, active Denier and Color, `lockColorRecipeSave`, no active duplicate Denier + Color pair (`409 color_recipe_taken`) |
| live   | live   | edit with a real change | row locked, `lockColorRecipeSave`, active Denier and Color, no active duplicate pair                                                  |
| live   | binned | delete                  | signed-in account, sets `deleted_at` for the shared Recycle bin                                                                       |
| binned | live   | restore                 | signed-in account, within 30-day retention, active Denier and Color, `lockColorRecipeSave`, no active duplicate pair                  |

- `lockColorRecipeSave` in [color-recipes.ts](src/server/modules/color-recipes.ts) serializes saves behind the `app_settings` row `lock:color_recipe:save` (insert then `for update`), so two concurrent saves cannot both pass the duplicate scan.
- `swatch_hex` stays on the row through soft-delete and restore; Recycle bin color recipe items include `swatchHex` so the saved value survives a round trip.

### D1 diagnostics alerting

- `recordDiagnostic` in [diagnostics.ts](src/server/lib/diagnostics.ts) upserts one row per code and category and increments `occurrences`.
- `alert_at` and `alert_token` implement the bucket: a repeat inside the bucket updates the row without sending another message, and the token compare-and-set decides which caller owns the send.
- The bucket is one hour (`ALERT_INTERVAL_MS`); the alert text in [telegram-messages.ts](src/server/auth/telegram-messages.ts) says so.
- `maintainDiagnostics` trims old rows on a schedule.

## Domain 4 - Shared client core, stores, safe saves, navigation and QR scanning

### Client auth session store

`useAuth` in [auth.ts](../../packages/app-core/src/store/auth.ts) holds `status` as `loading`, `guest` or `authed`, and `endedReason` as `expired` or null.

| From      | To       | Trigger                                       | Guard                                                            |
| --------- | -------- | --------------------------------------------- | ---------------------------------------------------------------- |
| `loading` | `authed` | `/auth/me` succeeds                           | token present                                                    |
| `loading` | `guest`  | `/auth/me` answers 401 with no cached profile | token cleared, `endedReason` stays null                          |
| `loading` | `guest`  | `/auth/me` answers 401 on a cached profile    | token cleared, `endedReason` becomes `expired`                   |
| `authed`  | `guest`  | logout                                        | generation still current, `endedReason` stays null               |
| `authed`  | `guest`  | a session 401 from any route                  | generation still current, `endedReason` becomes `expired`        |
| `guest`   | `authed` | sign-in, QR claim                             | payload validated, `endedReason` cleared                         |
| `authed`  | `authed` | foreground reconcile                          | generation still current, and every return re-checks the session |
| `authed`  | `guest`  | mid-flight revocation                         | generation still current, `endedReason` becomes `expired`        |

Two generations make late answers harmless.

- `bootstrapGeneration` cancels an older bootstrap or reconcile.
- `sessionGeneration` invalidates per-account device reads without touching the bootstrap, and keys the 401 handler, so an answer from a session that has already been replaced cannot sign the current one out.
- A successful `/auth/me` whose profile this build cannot read means the app is out of date, not that the session ended: the cached session and token stay.
- The server answers 426 to `/auth/me` and every sign-in step from an app below `minAppVersion`, so the required-update dialog opens before anyone is signed out or spends a code. Only health, sign-in configuration and sign-out stay open to it.
- `applySession` validates the payload before either generation moves, so a rejected session leaves the in-flight bootstrap free to finish.
- Every authenticated response carries `X-Auth-Version`; a changed version refreshes `/auth/me` and wipes account caches for the same user. The profile carries `status` and `authVersion`, with no role or work-role fields.

### Client auth and safe-save map

```mermaid
stateDiagram-v2
  direction LR
  [*] --> Loading
  Loading --> Authed : me succeeds
  Loading --> Guest : me answers 401
  Guest --> Authed : sign in or QR claim
  Authed --> Guest : logout
  Authed --> Guest : session 401 from any route
  Authed --> Authed : foreground reconcile
  Loading --> Loading : superseded bootstrap discarded
  Guest --> [*]
```

```mermaid
stateDiagram-v2
  direction LR
  [*] --> Idle
  Idle --> Saving : save tapped
  Saving --> Committed : matching proof
  Saving --> Uncertain : transport or 5xx
  Uncertain --> Checking : check save status
  Checking --> Committed : status committed
  Checking --> Rejected : status not_saved
  Uncertain --> Saving : retry original save
  Uncertain --> Invalidated : identity changed
  Saving --> Rejected : deliberate 4xx
  Committed --> [*]
  Rejected --> [*]
  Invalidated --> [*]
```

### Foreground reconcile and reachability probe

- Every foreground return re-checks `/auth/me` through `bootstrap()` (in-flight calls are shared), so a revoked session or changed account surfaces on the first return after it happens.
- A foreground return while a sign-out is in flight returns immediately: `logoutFlight` owns the session from its first line, while the store still reads `authed`.
- `probeServer` in [sync-state.ts](../../packages/app-core/src/offline/sync-state.ts) hits the health endpoint. An HTTP error still counts as reachable, because a 5xx on health is not a dead network.
- Platform online and offline events feed the same store as separate fields, so one signal cannot mask the other.

### `useOperationSave` and the class safe-save family

The hook in [use-operation-save.ts](src/main/ui/hooks/use-operation-save.ts) and the class safe-save controllers in `packages/app-core` (`order-create-save.ts` and `save-outcome-save.ts`) share one contract.

| State         | Meaning                          | What the person may do            |
| ------------- | -------------------------------- | --------------------------------- |
| `idle`        | nothing pending                  | save                              |
| `saving`      | the write is in flight           | nothing                           |
| `checking`    | a status read is in flight       | nothing                           |
| `uncertain`   | the outcome is unknown           | check, or retry the original save |
| `committed`   | verified saved                   | continue                          |
| `rejected`    | the save definitely did not land | fix and save again                |
| `invalidated` | the account or context changed   | nothing; the intent is dropped    |

Invariants:

- One intent per reference. A second `save()` returns while a write, a check, or this user's recovery panel is live, so nothing queues behind the first. Any other intent - a previous user's, or one with no recovery panel - is dropped before a new save starts.
- `retryBlocked` disables retry after a conflict or expiry, and no later failure may clear an earlier uncertainty.
- The identity token is the signed-in user and active firm, never `authVersion`, because an auth-version bump for the same user and firm does not orphan a save.
- A user switch drops the intent, clears the recovery panel and suppresses late callbacks.
- `unmount()` clears the visible busy flag but keeps the intent, so a remount republishes an unresolved save instead of a stuck button.

### Updates store

`useUpdates` in [updates.ts](src/main/store/updates.ts) holds `status` as `idle`, `checking`, `downloading`, `installing`, `ready` or `error`, plus a `failure` code whose copy lives in `UPDATE_FAILURE_COPY`. Android also carries `androidKind`: `web` for a signed web bundle, `apk` for a native package, or null when no compatible artifact is selected.

| From          | To            | Trigger                           | Guard                     |
| ------------- | ------------- | --------------------------------- | ------------------------- |
| `idle`        | `checking`    | check tapped, or a required floor | manifest reachable        |
| `checking`    | `downloading` | newer compatible artifact found   | not already staged        |
| `checking`    | `ready`       | a staged artifact already matches | version and digest match  |
| `downloading` | `ready`       | bytes written and verified        | checksum and size match   |
| `downloading` | `error`       | download or verification failed   | failure code set          |
| `ready`       | `installing`  | APK install tapped                | staged file still present |
| `ready`       | restart       | desktop tap, or 10 quiet minutes  | `mayRestartQuietly()`     |
| `ready`       | reload        | web restart tapped, or background | `next()` bundle is queued |
| any           | `idle`        | dismissal after a failure         | no install in flight      |

A `downloading` or `installing` status short-circuits a second start, so two taps cannot write the same staged file. Android chooses a compatible web bundle before considering an APK. APK bytes stage when the signed web bundle's `minNativeVersionCode` exceeds the installed native build, or when a manifest has no web pointer. A web `ready` state means `next()` has queued the bundle for backgrounding or restart; only an explicit tap may call `reload()` during the active session. [update-hold.ts](src/main/ui/lib/update-hold.ts) delays a queued bundle while a form is dirty or a save is unresolved, and every page start clears an older delay. A queued web update and a staged APK both survive a failed later check.

`UpdateSecurityPlugin` verifies the signed envelope and bundle URL in native code before download. `notifyAppReady()` runs on every Android launch before business API requests, and `markWebBundleReady()` advances the native highest-ready version only after that signal. The current ready version may verify again; only an older signed version is rejected as a rollback.

[auto-restart.ts](src/main/lib/auto-restart.ts) decides the quiet desktop restart, checked every 30 seconds against the main process input clock (`kc:idle`). [restart-memory.ts](src/main/lib/restart-memory.ts) keeps the page address, work tabs and calculator for one restart, one account and 30 minutes, never form contents; `desktop-state.json` keeps the window mode for 5 minutes.

### Masters store

[masters.ts](src/main/store/masters.ts) caches companies, parties, colors, qualities and tare items per account. Its state is derived from the query cache: empty, loading, loaded, stale. It is wiped with the other account caches and never retained across a sign-out.

### Work tabs

`useWorkTabs` in [work-tabs.ts](src/main/store/work-tabs.ts) keeps `tabs` and `activeId`.

| From   | To         | Trigger                    | Guard                                          |
| ------ | ---------- | -------------------------- | ---------------------------------------------- |
| none   | open       | navigate, or the plus menu | path and href validate against the same origin |
| open   | active     | select                     | tab exists                                     |
| active | closed     | close                      | the neighbour becomes active                   |
| any    | reconciled | allowed paths shrink       | removed tabs dropped, surviving href returned  |

The store holds local workspace only: no business data and no drafts. `reconcile` returns the surviving active href, or null when the active tab survived, and `useWorkTabs` replaces the route with it, so the header and the address bar never disagree.

- **Switch and close:** tab selection, opening and reordering are blocked only by a pending or uncertain save or an open work dialog. Closing a clean tab removes it and selects its neighbour. Closing a dirty tab first selects it and shows a discard confirmation; Cancel keeps the tab and draft, and Close tab discards it and selects the neighbour. Dirty state is tracked per tab in [tab-work-state.ts](src/main/ui/lib/tab-work-state.ts), outside `Activity` effects, so hidden tabs stay protected.
- **Editor ownership:** [work-tab-editor.ts](src/main/lib/work-tab-editor.ts) derives editor keys from `edit`, `job-edit`, `draft`, `form` and `type` task layers in every tab's href. When a tab's committed URL would edit a record another tab already owns, the shell activates the owner, restores its href, and shows a notice instead of adding a second editor.
- **Settings and workspace reset:** wide Settings opens over the retained `.settings-retained-workspace`, which is inert while covered, and returns to the exact active tab href and draft. Company switch is refused while any tab is dirty, sign out confirms discarding dirty tabs, and the phone breakpoint is held while a tab is dirty so drafts are not unmounted.

### Form state and shell preferences

- In-progress form edits stay in the mounted form state; [draft-workspaces.ts](src/main/store/draft-workspaces.ts) holds the shared challan form types and numeric parser. Unsaved changes are guarded by [use-discard-guard.tsx](src/main/ui/hooks/use-discard-guard.tsx). Server-stored challan drafts live in `challan_drafts` (Challan drafts above) and are cleared on conversion, deletion or sign-out with the account query cache.
- [shell.ts](src/main/store/shell.ts) holds the sidebar preference. It persists across pages and never gates access.

### URL task stack and work layers

- `safeNextPath` in [next-path.ts](../../packages/shared/src/next-path.ts) accepts an internal path and rejects anything that could leave the app.
- `workTabPath` in [work-route.ts](src/main/lib/work-route.ts) maps a URL onto one work tab, so a tab keeps its identity while its page changes.
- Popups and dialogs are layers above the work page, tracked by the overlay registry rather than by URLs.

### Overlay registry

[overlay-registry.ts](src/main/ui/lib/overlay-registry.ts) answers three questions: is a dialog open, is a work page visible, which element owns focus. Its state is derived from registered elements, so an unmounted element cannot leave a stale open answer behind.

### Save guard depth and discard guards

- `usePendingSaveGuard(active)` holds the history trap and the depth counter for exactly as long as a save is unresolved.
- [use-discard-guard.tsx](src/main/ui/hooks/use-discard-guard.tsx) asks before discarding dirty work, and the two must not both trap the same navigation.
- Depth is a counter, not a boolean, so nested guards release in reverse order.

### Camera stream and QR decoding

- [use-camera-stream.ts](src/main/ui/hooks/use-camera-stream.ts) owns the media stream: idle, opening, live, failed, stopped. Every stop path releases the tracks.
- [qr-decoder.ts](src/main/lib/qr-decoder.ts) parses a scanned payload; [qr-reader-worker.ts](src/main/lib/qr-reader-worker.ts) keeps one decoder in a worker so the main thread never decodes.
- Decoder state is cold, warm, busy, closed. A closed worker is replaced on the next start rather than reused.

### Device permissions

[device-permissions.ts](src/main/lib/device-permissions.ts) reads the native bridge once and caches one shared store. States are `prompt`, `granted`, `denied` and unsupported.

| From        | To          | Trigger                     | Guard             |
| ----------- | ----------- | --------------------------- | ----------------- |
| `prompt`    | `granted`   | native prompt accepted      | bridge present    |
| `prompt`    | `denied`    | native prompt refused       | bridge present    |
| `denied`    | `granted`   | granted in Android settings | re-read on resume |
| unsupported | unsupported | no bridge                   | Web, Desktop      |

### Haptics preference

[appearance.ts](src/main/ui/lib/appearance.ts) keeps one device preference, `threads-haptics.v1`, defaulting to on when the key is absent (only `"false"` turns it off). [platform-haptics.ts](src/main/lib/platform-haptics.ts) reads it before every pulse and fires on Android through `@capacitor/haptics` and on any web or Electron host exposing `navigator.vibrate`, whatever the pointer type. A host without vibration hardware stays silent, and a browser that blocks vibration before the first user interaction stays silent until then. When the host does not expose vibration (`!supportsHaptics()`), Settings shows a disabled **Unavailable** switch with the hint "Not available in this browser or device."

| From     | To       | Trigger                                  | Guard                            |
| -------- | -------- | ---------------------------------------- | -------------------------------- |
| enabled  | disabled | the **Haptic feedback** switch turns off | saved to local storage           |
| disabled | enabled  | the switch turns on                      | one light tap plays after saving |

A cross-tab storage change updates the in-memory value. Missing storage, a device without a vibrator or a missing plugin leaves the preference readable and the pulse silently skipped.

### Chunk reload guard

[lazy-route.ts](src/main/lib/lazy-route.ts) reloads once per failed asset URL, so a deploy cannot leave a tab asking for a chunk that no longer exists. A reload that never replaces the document releases the flag after `RELOAD_RESET_MS` (5000), and an error with no asset URL falls back to one reload per tab session.

### Pointer drag and session hint

- [use-pointer-drag.ts](src/main/ui/hooks/use-pointer-drag.ts) runs idle, pressing, dragging, dropped. Pointer capture is released on every exit path.
- [session-hint.ts](src/main/ui/lib/session-hint.ts) remembers whether a cached profile existed, so a cold boot can decide whether the shell will mount before `bootstrap()` hydrates. The hint is cleared by the same `registerDataCache` hook that wipes the account caches, so a signed-out boot cannot promise the authed shell.

## Domain 5 - Native shells and stateful UI flows

### Desktop persisted state write queue

`saveDesktopState` in [state.ts](electron/state.ts) appends to one promise chain, writes a `.tmp` file, then renames it. Retries cover a transient rename failure, and `flushDesktopState` awaits the chain on quit so the last window bounds are never lost.

| From    | To       | Trigger          | Guard                               |
| ------- | -------- | ---------------- | ----------------------------------- |
| idle    | writing  | a patch is saved | the previous write finished         |
| writing | idle     | rename succeeded | the temp file is removed on failure |
| idle    | flushing | quit             | the chain is drained                |

### Desktop update states

`UpdateStatus` in [updater.ts](electron/updater.ts) is a discriminated union: `idle`, `checking`, `available`, `not-available`, `downloading`, `ready`, `error`.

- `electron-updater` is loaded on the first update request, so a cold start never pays for it.
- Status is broadcast to the renderer from the main process, so the renderer never polls for it.
- `ready` means the file is staged. `error` carries a message, never a stack trace.

### Electron window and IPC lifecycle

States: created, loading, ready, closing, destroyed.

- `kc:api` requires the API origin and an `/api/` pathname; anything else is refused.
- The overlay renderer is created lazily in `ensureOverlay` in [window.ts](electron/whatsapp/window.ts). Overlay and renderer state are compared field by field (`sameOverlayState`, `sameRendererState`), never with `JSON.stringify`.
- Immutable `assets/*` files are cached in the `app://bundle` handler with path containment and security headers intact.

### Desktop WhatsApp tab and share pipeline

`OverlayStatus` in [types.ts](electron/whatsapp/types.ts) is `ready`, `attaching`, `no-chat`, `preview-open`, `failed`. The share pipeline that feeds it is sequential.

| Stage     | What happens                                          | Status                         |
| --------- | ----------------------------------------------------- | ------------------------------ |
| preparing | request parsed, account chosen                        | `ready` with no files          |
| writing   | `writeShare` renders the PDFs into a per-share folder | `ready`, queue set             |
| waiting   | the overlay waits for an open chat                    | `no-chat` until a chat is open |
| attaching | `setInputFiles`, then a drop fallback                 | `attaching`                    |
| attached  | WhatsApp owns the files, delete scheduled             | `ready`                        |
| failed    | no chat, an open preview, or a lost page              | `failed` or `preview-open`     |

- A share replaces the previous queue and deletes the previous folder.
- Attached folders join `pendingDeletes` and are removed after `ATTACHED_FILE_TTL_MS`.
- A reused tab keeps the signed-in guest alive, so closing the tab clears the queue but leaves attached folders to their `ATTACHED_FILE_TTL_MS` timers; only a full teardown removes every share folder.

### Desktop WhatsApp share and Android installer map

```mermaid
stateDiagram-v2
  direction LR
  [*] --> Ready : share request parsed
  Ready --> Writing : writeShare renders PDFs
  Writing --> Waiting : queue set, no chat open
  Writing --> Attaching : chat already open
  Waiting --> Attaching : chat opened
  Attaching --> Attached : input files set
  Attaching --> Failed : preview open or page lost
  Attached --> Ready : delete scheduled
  Failed --> Ready : cancel
  Ready --> [*]
```

```mermaid
stateDiagram-v2
  direction LR
  [*] --> Idle
  Idle --> Downloading : downloadApk claims the slot
  Downloading --> Staged : part file verified and renamed
  Downloading --> Idle : failure rejects the call
  Staged --> AwaitingSettings : install without permission
  AwaitingSettings --> AwaitingInstaller : settings granted
  AwaitingSettings --> Idle : still blocked
  Staged --> AwaitingInstaller : install with permission
  AwaitingInstaller --> Idle : PackageInstaller reports
  Idle --> [*]
```

### Android installer plugin

[InstallerPlugin.kt](../android/android/app/src/main/kotlin/com/katariasyntex/threads/InstallerPlugin.kt) keeps one active call (`activeOp`), one settings hand-off (`unknownSourcesOp`) and one install session id.

| From               | To                 | Trigger                                                                 | Guard                                       |
| ------------------ | ------------------ | ----------------------------------------------------------------------- | ------------------------------------------- |
| idle               | downloading        | `downloadApk`                                                           | `claimOp` refuses a second call             |
| downloading        | staged             | `.part` closed, checksum and size verified, renamed under `stagingLock` | staged marker written                       |
| staged             | awaiting installer | `installApk`                                                            | staged file still matches size and checksum |
| awaiting installer | idle               | broadcast reports success or failure                                    | terminal statuses only                      |
| awaiting installer | idle               | the bridge is destroyed                                                 | `releaseStaleOp` rejects with `stalled`     |
| awaiting settings  | awaiting installer | `onUnknownSourcesReturn` with a nullable call                           | `releaseUnknownSourcesOp` frees the slot    |

Failure codes are stable strings (`CODE_*`), never exception text. A failed or cancelled session is abandoned, so OEM installers do not refuse every later install.

### Android supporting plugins

- [UpdateSecurityPlugin.kt](../android/android/app/src/main/kotlin/com/katariasyntex/threads/UpdateSecurityPlugin.kt): verifies the pinned ECDSA signature, exact payload, HTTPS host and bundle path on a background executor, and stores the highest ready web version. Missing local keys disable web updates without blocking app boot or the APK path.
- [PermissionsPlugin.kt](../android/android/app/src/main/kotlin/com/katariasyntex/threads/PermissionsPlugin.kt): `checkAll`, `check`, `request` and `openSettings`. A settings return is handled with a nullable call.
- [SecureTokenPlugin.kt](../android/android/app/src/main/kotlin/com/katariasyntex/threads/SecureTokenPlugin.kt): an encrypted token at rest plus a memory cache. `readToken` and `writeToken` are the only entry points.
- [LocalCachePlugin.kt](../android/android/app/src/main/kotlin/com/katariasyntex/threads/LocalCachePlugin.kt): one background-thread `readAll` over `SharedPreferences.getAll()`, never a per-key round trip.
- [KeyboardInsetsPlugin.kt](../android/android/app/src/main/kotlin/com/katariasyntex/threads/KeyboardInsetsPlugin.kt): reports the keyboard's end state once per opening or closing and settles it when a dragged keyboard lands, releasing on destroy.
- [DocumentPrintPlugin.kt](../android/android/app/src/main/kotlin/com/katariasyntex/threads/DocumentPrintPlugin.kt): idle, rendering, printing, destroyed. `printingView` is the single-render guard and `pendingCall` is settled once, so a main-frame load error, a renderer crash and destroy each clear both; `handleOnDestroy` destroys the view on the main looper.

### Auth, QR and update UI flows

- Auth page: one email-or-phone identifier and 8-digit code form, with QR sign-in beside it on wide (starting automatically once the Turnstile token arrives). Phone has no QR requester button. A 401 from a login flow means the attempt failed, not that the session died.
- QR approve flow: a signed-in phone scans from Settings -> Connected devices -> `Sign in device` or the camera link `/login/scan/<id>`, confirms the last 4 characters of the 16-character code, then QR polling, approved and claimed.
- QR approve panel: offers approve only while the request is pending and unexpired, and shows the last 4-character suffix to match.
- Update dialog: shown when `requiredMinVersion` is above the running build. Copy comes from `UPDATE_ACTION_COPY`, one line per host.

## Current concurrency guard map

These guards describe current source behavior. Live-load, provider and device acceptance stays in [backlog.md](backlog.md); this map makes no claim about unperformed runtime checks.

| Property                                                | Where                                                                                                      | Why it holds                                                                                          |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Operation reference writes are serialized per user      | `executeStockOperation` inside `businessTransaction`                                                       | the caller holds the `users` row lock for the whole transaction                                       |
| Firm operation writes are serialized per firm           | `companies` row lock in operation registers and order create                                               | one row, one order, first lock                                                                        |
| Order mutations are firm-checked                        | order routes and `lockedOrder` in [orders-actions.ts](src/server/modules/orders-actions.ts)                | active firm id matches `orders.company_id` before the order lock                                      |
| Order edits serialize on the order                      | `lockedOrder`                                                                                              | revision compare-and-set under `for("update")`                                                        |
| Reset, block and a new identifier revoke everything     | `resetUser`, `setUserBlocked` and `updateUser` in [users.ts](src/server/auth/users.ts)                     | users, devices, sessions and pending `login_codes` update in one transaction; `auth_version` advances |
| Sign-in code replay is blocked                          | sign-in code claim path                                                                                    | atomic compare-and-set on consumption, so an accepted code cannot be reused                           |
| QR approve and claim are single-winner                  | [qr-login.ts](src/server/auth/qr-login.ts)                                                                 | compare-and-set on `status` and `claimed_at`                                                          |
| Challan type buckets cannot disagree                    | `operation_sequences` plus `challan_types`                                                                 | both derive from the same `financialYearKey`                                                          |
| Quality creates queue behind one row                    | `lockQualitySave`                                                                                          | insert-then-`for update` on `lock:master:quality`                                                     |
| Color recipe saves queue behind one row                 | `lockColorRecipeSave`                                                                                      | insert-then-`for update` on `lock:color_recipe:save`                                                  |
| Desktop state writes cannot interleave                  | `saveDesktopState`                                                                                         | one promise chain, `.tmp` then rename                                                                 |
| Android plugin work is single-flight per call           | `InstallerPlugin.claimOp`                                                                                  | a `@Synchronized` slot, released on destroy                                                           |
| Android token reads never block the UI thread           | `SecureTokenPlugin`                                                                                        | disk and crypto work stay off the main thread                                                         |
| Client saves never queue two intents                    | `useOperationSave` (implicit: `busy` and `recovery`); class safe-save controllers (explicit `intent` slot) | a second `save()` returns while a save or recovery is live; other-user or orphan intents drop         |
| A stale bootstrap cannot win                            | `bootstrapGeneration`                                                                                      | every late answer compares its generation                                                             |
| A sign-out cannot be reconciled back                    | `logoutFlight`                                                                                             | both generations move before the request leaves and again before `guest`                              |
| A dead session is torn down by the session that sent it | 401 handler keyed on `sessionGeneration`                                                                   | `applySession` and `signOut` move that generation                                                     |
| Work-tab reconciliation moves the URL with the store    | `reconcile` returns the surviving href                                                                     | the component replaces the route before the next paint                                                |
