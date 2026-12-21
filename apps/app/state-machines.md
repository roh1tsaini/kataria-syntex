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
- Business writes call `businessTransaction(db, auth, permission, write)` in [permissions.ts](src/server/auth/permissions.ts), which opens the transaction, takes the authority locks, and only then runs the caller's `write`.
- Reads do not open transactions. Exported `list*`, `read*` and `get*` helpers that may run independent top-level reads use `Database`, not `Db`. `Db` may be a transaction handle, while `Database` supports independent reads outside a transaction. Transaction-scoped helpers use `Db` and run their statements sequentially on that handle per Section 6 of [AGENTS.md](../../AGENTS.md).
- `Transaction` in [db.ts](src/server/lib/db.ts) is derived from `Database["transaction"]`, so the handle type is never hand-written.

### Lock order for business writes

`assertBusinessWriteAccess` in [permissions.ts](src/server/auth/permissions.ts) takes row locks with `for("update")` in this order, and every caller inherits it:

1. `users` - the acting account, by id.
2. `devices` - `(id, user_id)`.
3. `sessions` - `(id, device_id)`.
4. `work_roles` - read with `for("update")` through `readWorkRoleAccess(tx, workRoleId, true)`.

The order is written as a comment on the function and is load-bearing: role changes and revocations in [management.ts](src/server/auth/management.ts) take the same locks in the same order, so a demotion cannot interleave with the write it is meant to stop.

- `lockUsers` in [authority.ts](src/server/auth/authority.ts) locks at most two users in one ascending `inArray(...).orderBy(asc(users.id)).for("update")` statement. Never a per-user loop.
- `lockDevices` and `lockSessionAuthority` in the same file lock devices and sessions only after every user involved is held.
- `lockSuperAdmin` composes the three and additionally requires the configured owner id.

### Company-row and record-row serialization

Two writes that touch the same firm's stock must not interleave, so firm-scoped writes take a `companies` row lock first. The lock is not universal; the table below records what each path actually locks, verified against the code.

| Write path               | First lock                                                                                                    | Then                                |
| ------------------------ | ------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| Operation register write | `companies` row via `lockOperationCompany` in [operation-records.ts](src/server/modules/operation-records.ts) | `operation_records`, stock, history |
| Order create             | `companies` row, then `order_sequences` in [orders-actions.ts](src/server/modules/orders-actions.ts)          | `orders`, `order_lines`             |
| Order update and status  | `orders` row via `lockedOrder`                                                                                | `order_lines`, history              |
| Master save              | the master row, when editing an existing record                                                               | children, history                   |

Order edits therefore serialize on the order row rather than the firm row. That is correct for its own invariant, and no path may assume a firm lock it did not take.

### Sequential awaits inside one TiDB HTTP transaction

- A TiDB HTTP transaction rejects overlapping statements. Inside `write(tx)` every `await` is sequential.
- Independent top-level reads may run together with `Promise.all`, and such a helper is typed `Database`, never `Db`. `Db` may be a transaction handle; `Database` never is.
- Batch instead of loop: multi-row `insert().values(rows)` and grouped `inArray` updates. No insert or update in a per-row loop inside a transaction.
- Size the input limit, not the roundtrip: a rejected statement is cheaper than a larger payload only when the check is local.

## Master state-machine index

| Domain | Machine                       | Kind     | Storage or file                                                                                                    | States                                                                            |
| ------ | ----------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------- |
| 1      | Staff account                 | explicit | `users.status`                                                                                                     | `pending`, `active`, `disabled`                                                   |
| 1      | Session validity              | implicit | `sessions`, `devices`, `users`                                                                                     | valid, expired, revoked, disabled                                                 |
| 1      | Device registration           | explicit | `devices.revoked_at`                                                                                               | live, revoked                                                                     |
| 1      | Session lifetime              | implicit | `sessions.expires_at`                                                                                              | rolling owner, persistent staff, expired                                          |
| 1      | Sign-in OTP                   | explicit | `staff_logins` (reused for owner and staff codes)                                                                  | issued, consumed, expired, exhausted                                              |
| 1      | QR sign-in                    | explicit | `qr_logins.status`, `claimed_at`                                                                                   | pending, approved, claimed, expired                                               |
| 1      | Owner step-up proof           | implicit | `sessions.totp_verified_at`                                                                                        | fresh, stale                                                                      |
| 1      | Work role                     | explicit | `work_roles.version`                                                                                               | current, superseded                                                               |
| 1      | Telegram admin allowlist      | explicit | `telegram_admins`                                                                                                  | present, absent                                                                   |
| 1      | Telegram pending confirmation | explicit | `telegram_pending_actions.status`                                                                                  | pending, consumed, cancelled, expired                                             |
| 1      | Rate limit bucket             | implicit | `rate_limits`                                                                                                      | open, full, reset                                                                 |
| 2      | Operation reference           | explicit | `stock_operations.state`                                                                                           | absent, pending, committed                                                        |
| 2      | Caller-visible save outcome   | derived  | [stock-operation.ts](src/server/lib/stock-operation.ts)                                                            | `unknown`, `not_saved`, `committed`, `conflict`, `expired`                        |
| 2      | History version counter       | explicit | `history_version_counters`                                                                                         | unseeded, seeded, backfilled                                                      |
| 2      | History backfill gate         | explicit | `app_settings.history-counters-v1`                                                                                 | preparing, complete                                                               |
| 2      | Recycle bin item              | implicit | `deleted_at`, `purge_at`                                                                                           | live, binned, protected, purgeable, purged                                        |
| 3      | Order                         | explicit | `orders.status`                                                                                                    | `open`, `in_progress`, `completed`, `cancelled`                                   |
| 3      | Order line                    | explicit | `order_lines.status`                                                                                               | `open`, `in_progress`, `completed`, `cancelled`                                   |
| 3      | Order number                  | implicit | `order_sequences.next_number`                                                                                      | next, consumed                                                                    |
| 3      | Packing and challan record    | implicit | `operation_records.deleted_at`                                                                                     | live, binned, restored                                                            |
| 3      | Challan series number         | implicit | `operation_sequences`                                                                                              | next, consumed, reset at financial year                                           |
| 3      | Packed box allocation         | implicit | `packing_box_links`, `operation_batch_allocations`                                                                 | free, allocated, released                                                         |
| 3      | Master record                 | explicit | `companies`, `parties`, `qualities`, `colors`, `tare_items`                                                        | live, edited, binned                                                              |
| 3      | Color recipe record           | explicit | `color_recipes` (denier, linked color, optional note, `deleted_at`)                                                | live, edited, binned, restored                                                    |
| 3      | Diagnostic alert bucket       | implicit | `diagnostics.alert_at`                                                                                             | fresh, grouped                                                                    |
| 4      | Client auth store             | explicit | [auth.ts](../../packages/app-core/src/store/auth.ts)                                                               | `loading`, `guest`, `authed`                                                      |
| 4      | Bootstrap generation          | implicit | [auth.ts](../../packages/app-core/src/store/auth.ts)                                                               | current, superseded                                                               |
| 4      | Reachability                  | explicit | [sync-state.ts](../../packages/app-core/src/offline/sync-state.ts)                                                 | online, offline, unknown                                                          |
| 4      | Safe save                     | explicit | [use-operation-save.ts](src/main/ui/hooks/use-operation-save.ts)                                                   | `idle`, `saving`, `checking`, `uncertain`, `committed`, `rejected`, `invalidated` |
| 4      | Updates store                 | explicit | [updates.ts](src/main/store/updates.ts)                                                                            | `idle`, `checking`, `downloading`, `installing`, `ready`, `error`                 |
| 4      | Masters store                 | implicit | [masters.ts](src/main/store/masters.ts)                                                                            | empty, loading, loaded, stale                                                     |
| 4      | Work tabs                     | explicit | [work-tabs.ts](src/main/store/work-tabs.ts)                                                                        | open, active, closed, reconciled                                                  |
| 4      | Draft workspace               | implicit | [draft-workspaces.ts](src/main/store/draft-workspaces.ts)                                                          | empty, edited, cleared                                                            |
| 4      | URL task stack                | implicit | [next-path.ts](../../packages/shared/src/next-path.ts)                                                             | safe target, rejected target                                                      |
| 4      | Overlay registry              | implicit | [overlay-registry.ts](src/main/ui/lib/overlay-registry.ts)                                                         | no overlay, dialog open, work page open                                           |
| 4      | Save guard depth              | implicit | [use-pending-save-guard.ts](src/main/ui/hooks/use-pending-save-guard.ts)                                           | unlocked, held                                                                    |
| 4      | Camera stream                 | implicit | [use-camera-stream.ts](src/main/ui/hooks/use-camera-stream.ts)                                                     | idle, opening, live, failed, stopped                                              |
| 4      | QR decoder                    | implicit | [qr-decoder.ts](src/main/lib/qr-decoder.ts), [qr-reader-worker.ts](src/main/lib/qr-reader-worker.ts)               | cold, warm, busy, closed                                                          |
| 4      | Device permissions            | explicit | [device-permissions.ts](src/main/lib/device-permissions.ts)                                                        | `prompt`, `granted`, `denied`, unsupported                                        |
| 4      | Haptics preference            | explicit | `kataria-haptics.v1`                                                                                               | enabled, disabled                                                                 |
| 4      | Chunk reload guard            | implicit | [lazy-route.ts](src/main/lib/lazy-route.ts)                                                                        | armed, spent                                                                      |
| 4      | Pointer drag                  | implicit | [use-pointer-drag.ts](src/main/ui/hooks/use-pointer-drag.ts)                                                       | idle, pressing, dragging, dropped                                                 |
| 4      | Session hint                  | implicit | [session-hint.ts](src/main/ui/lib/session-hint.ts)                                                                 | unknown, cached, cleared                                                          |
| 5      | Desktop state write queue     | implicit | [state.ts](electron/state.ts)                                                                                      | idle, writing, flushing                                                           |
| 5      | Electron updater              | explicit | [updater.ts](electron/updater.ts)                                                                                  | `idle`, `checking`, `available`, `not-available`, `downloading`, `ready`, `error` |
| 5      | Electron windows and IPC      | implicit | [main.ts](electron/main.ts)                                                                                        | created, loading, ready, closing, destroyed                                       |
| 5      | Desktop WhatsApp tab          | explicit | [window.ts](electron/whatsapp/window.ts)                                                                           | `ready`, `attaching`, `no-chat`, `preview-open`, `failed`                         |
| 5      | Desktop share pipeline        | implicit | [window.ts](electron/whatsapp/window.ts)                                                                           | preparing, writing, waiting, attaching, attached                                  |
| 5      | Android installer             | implicit | [InstallerPlugin.kt](../android/android/app/src/main/kotlin/com/katariasyntex/bizapp/InstallerPlugin.kt)           | idle, downloading, awaiting settings, awaiting installer, staged, installed       |
| 5      | Android permissions           | explicit | [PermissionsPlugin.kt](../android/android/app/src/main/kotlin/com/katariasyntex/bizapp/PermissionsPlugin.kt)       | `prompt`, `granted`, `denied`, settings handoff                                   |
| 5      | Android secure token          | implicit | [SecureTokenPlugin.kt](../android/android/app/src/main/kotlin/com/katariasyntex/bizapp/SecureTokenPlugin.kt)       | absent, encrypted at rest, cached in memory                                       |
| 5      | Android local cache           | implicit | [LocalCachePlugin.kt](../android/android/app/src/main/kotlin/com/katariasyntex/bizapp/LocalCachePlugin.kt)         | cold, hydrated                                                                    |
| 5      | Android keyboard insets       | implicit | [KeyboardInsetsPlugin.kt](../android/android/app/src/main/kotlin/com/katariasyntex/bizapp/KeyboardInsetsPlugin.kt) | hidden, animating, shown                                                          |
| 5      | Android document print        | implicit | [DocumentPrintPlugin.kt](../android/android/app/src/main/kotlin/com/katariasyntex/bizapp/DocumentPrintPlugin.kt)   | idle, rendering, printing, destroyed                                              |
| 5      | Auth and QR polling UI        | implicit | [auth.tsx](src/main/ui/pages/auth.tsx)                                                                             | form, polling, approved, claimed, failed                                          |
| 5      | Update dialog                 | derived  | [updates.ts](src/main/store/updates.ts)                                                                            | hidden, required, optional, failed                                                |

## Domain 1 - Server authentication, access and Telegram administration

### Staff account lifecycle

States: `pending`, `active`, `disabled`, stored in `users.status` with a `pending` default in [schema.ts](src/server/db/schema.ts).

| From       | To         | Trigger                                         | Guard                                                                                                                                            |
| ---------- | ---------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| none       | `active`   | authorized Telegram admin confirms `/add_staff` | `isTelegramManagementActor` plus `managementMutation` authority, normalized fields and locked work role; `approvedBy` is `authority.ownerUserId` |
| `pending`  | `active`   | rejected on the update path                     | 409, approval is not an edit                                                                                                                     |
| `active`   | `disabled` | owner or authorized Telegram admin disables     | `managementMutation` rechecks authority; devices and sessions are revoked in the same transaction                                                |
| `disabled` | `active`   | owner or authorized Telegram admin re-enables   | `managementMutation` rechecks authority; a fresh sign-in and device row are required                                                             |

- Disabling also revokes live `devices` rows and their `sessions` rows, so reactivation cannot resurrect an old token.
- Read-side normalisation in [staff.ts](src/server/auth/staff.ts) maps an unknown stored value to `disabled`; a bad row never reads as usable.

### Effective session validity

Derived by `authenticatedIdentity` in [session.ts](src/server/auth/session.ts). A session is usable only when all of these hold:

1. `users.status` is `active`.
2. `sessions.revoked_at` is null.
3. `devices.revoked_at` is null.
4. `users.permission_version` is a positive safe integer.
5. `sessions.expires_at` is null for staff, or in the future for the owner.

An owner row may not carry a null expiry. Every request re-reads these values; the server keeps no cached authority.

### Device lifecycle

States: live and revoked, stored on `devices.revoked_at`, with `last_seen_at` presence tracking.

| From    | To      | Trigger                                          | Guard                               |
| ------- | ------- | ------------------------------------------------ | ----------------------------------- |
| none    | live    | first sign-in on an installation                 | `(user_id, installation_id)` unique |
| live    | live    | presence refresh                                 | `PRESENCE_INTERVAL_MS` is 5 minutes |
| live    | revoked | device revoke, account disable, session teardown | row locked under `devices`          |
| revoked | live    | a new sign-in from the same installation         | new device row and new session      |

Code sign-in needs no device approval step. QR sign-in approves a new device through the signed-in user's own approval (`self`) or the configured owner's approval of a named staff request. Those rules are owned by [spec.md](spec.md#staying-signed-in-and-staff-access), not by this file.

### Session lifecycle

Two lifetimes share one table.

- Owner: `sessions.expires_at` sits `SESSION_TTL_MS` (30 days) ahead and is renewed on presence. The cookie max-age is also 30 days (2 592 000 seconds) in `sessionCookieMaxAgeSeconds` in [session.ts](src/server/auth/session.ts), not the persistent staff cookie max-age.
- Staff: `sessions.expires_at` is null and the cookie is persistent. Validity comes from the account, device and revocation checks, so a staff session survives a restart until it is revoked.

### Sign-in OTP challenge

States: issued, consumed, expired, exhausted, stored on `staff_logins` with `expires_at`, `consumed_at` and `attempts`. One machine serves owner and staff codes alike; the unified rollout reuses this existing storage.

| From                         | To        | Trigger                                          | Guard                                                           |
| ---------------------------- | --------- | ------------------------------------------------ | --------------------------------------------------------------- |
| none                         | issued    | sign-in start request                            | configuration present, 5 starts per 15 minutes per budget key   |
| issued                       | issued    | repeat start with the same request id and secret | same claim secret, identifier and installation                  |
| issued                       | consumed  | correct code within 5 minutes                    | compare-and-set on `consumed_at IS NULL` and `attempts` below 5 |
| issued                       | issued    | wrong code                                       | `attempts` incremented under the row lock                       |
| issued                       | exhausted | fifth wrong code                                 | `LOGIN_CODE_ATTEMPTS` is 5                                      |
| issued                       | expired   | `expires_at` passes                              | `LOGIN_CODE_TTL_MS` is 5 minutes                                |
| consumed, expired, exhausted | terminal  | repeat start                                     | rejected as `invalid_code`                                      |

Unknown, disabled and ineligible identifiers get an indistinguishable expiring challenge with no code and no delivery, so probing any identifier costs the same.

`staff_logins.permission_version` is stamped at issue and compared at claim, and [staff.ts](src/server/auth/staff.ts) moves `users.permission_version` only when `status`, `phone`, `email`, `username` or `workRoleId` changes, so a name edit leaves a delivered code claimable.

```mermaid
stateDiagram-v2
  direction LR
  [*] --> Issued : start creates the request row
  Issued --> Consumed : correct code within 5 minutes
  Issued --> Issued : wrong code, attempts plus one
  Issued --> Exhausted : fifth wrong code
  Issued --> Expired : expiry passes
  Consumed --> Terminal : repeat start rejected
  Exhausted --> Terminal : repeat start rejected
  Expired --> Terminal : repeat start rejected
  Terminal --> [*]
```

### QR sign-in

States: `pending` and `approved` in `qr_logins.status`; claimed is `claimed_at`. `QR_TTL_SECONDS` is 10 minutes. One machine serves owner and staff QR sign-in alike.

| From              | To       | Trigger                      | Guard                                                                                                                                                                                                                                                                            |
| ----------------- | -------- | ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| none              | pending  | `startQrLogin`               | fresh code                                                                                                                                                                                                                                                                       |
| pending           | pending  | approve screen reads details | not claimed, not expired                                                                                                                                                                                                                                                         |
| pending           | approved | approve                      | `canApproveQrLogin` in [authority.ts](src/server/auth/authority.ts): the approver is the same account (`self`, any active user) or the configured owner for a named staff target; the 4-character suffix matches; compare-and-set on `status = pending` and `claimed_at IS NULL` |
| approved          | claimed  | claim returns a session      | claimed under the same lock                                                                                                                                                                                                                                                      |
| pending, approved | expired  | `expires_at` passes          | both read and approve refuse                                                                                                                                                                                                                                                     |

```mermaid
stateDiagram-v2
  direction LR
  [*] --> Pending : start issues a 10 minute code
  Pending --> Pending : approve screen reads details
  Pending --> Approved : approve compare-and-set (self, or configured owner for a named staff request; 4-character suffix matched)
  Approved --> Claimed : claim hands over a session
  Pending --> Expired : expiry passes
  Approved --> Expired : expiry passes
  Claimed --> [*]
  Expired --> [*]
```

### Owner step-up proof freshness

- Sensitive owner actions inside the app require a personal Telegram code step-up proof; no authenticator-app code is involved ([spec.md](spec.md#owner-access-and-recovery)). The client runs `POST /api/auth/owner/proof/start`, then `/verify`, then retries the action.
- `recentOwnerProof` in [session.ts](src/server/auth/session.ts) accepts a proof verified at most `OWNER_PROOF_RECENCY_MS` (5 minutes) ago. It reads the `sessions.totp_verified_at` column, which stamps the owner's last proof code verification; `markOwnerProofVerified` stamps the live session row under the session lock.
- `requireRecentOwnerProof` in [authority.ts](src/server/auth/authority.ts) throws `owner_proof_required` (403) when the proof is stale. Freshness gates owner-only management actions; it is not the login check.
- The proof code is delivered only to the primary owner's private chat (`TELEGRAM_ADMIN_ID`); it never goes to the group or other admins.

### Work-role optimistic CAS

States: current and superseded, stored on `work_roles.version`.

| From      | To          | Trigger          | Guard                                                    |
| --------- | ----------- | ---------------- | -------------------------------------------------------- |
| none      | version 1   | `createWorkRole` | owner-only middleware (`requireSuperAdmin`)              |
| version n | version n+1 | `updateWorkRole` | `WHERE id = ? AND version = ?`, caller sends the version |
| version n | rejected    | stale version    | mismatch throws, nothing written                         |

The version also travels inside `AuthContext` as `workRoleVersion`, so a demotion invalidates an in-flight write instead of letting it land.

### Telegram admin allowlist and pending confirmations

- Allowlist: `telegram_admins` rows keyed by Telegram user id, read by `telegramAdminTargetId` and `authorizeTelegramAdmin` in [telegram-authority.ts](src/server/auth/telegram-authority.ts). Only the owner's personal Telegram ID, plus enabled allowlisted admin IDs for their permitted admin actions, can register users or run admin actions in private chat; owner codes and step-up proofs go only to the primary owner's private chat.
- Pending confirmations: `telegram_pending_actions.status` is `pending`, `consumed` or `cancelled`; expiry is a timestamp, not a stored status.

| From     | To                | Trigger                                   | Guard                                               |
| -------- | ----------------- | ----------------------------------------- | --------------------------------------------------- |
| none     | pending           | owner prepares a management action        | nonce unique, `expires_at` set                      |
| pending  | consumed          | owner confirms                            | compare-and-set on `status = pending`               |
| pending  | cancelled         | a newer preparation, or allowlist removal | compare-and-set on `status = pending`               |
| pending  | expired (derived) | `expires_at` passes                       | confirm refuses and asks the owner to prepare again |
| consumed | terminal          | second confirm                            | already non-pending                                 |

### Durable rate limits and isolate shields

- Durable: `rate_limits` rows written through `reserveBudgetsStrict` and `consumeBudgetsStrict` in [rate-limit.ts](src/server/lib/rate-limit.ts). These are the security control for sends and guesses.
- Isolate shield: `consumeFastBudget` in [fast-budget.ts](src/server/lib/fast-budget.ts) is best effort and never a substitute for a durable limit.
- Device burst: `consumeDeviceBurst` in [device-burst.ts](src/server/lib/device-burst.ts) allows `DEVICE_BURST_LIMIT` (600) per `DEVICE_BURST_WINDOW_MS` (60 seconds) per device, alerts at most once per `DEVICE_BURST_ALERT_WINDOW_MS` (15 minutes), and exempts sign-out only (`isBurstExempt` allows `POST /api/auth/logout`).

### Authentication maintenance retention

`cleanupAuthState` in [auth-maintenance.ts](src/server/lib/auth-maintenance.ts) runs on a schedule, in indexed batches of 100, and never from a login request.

| Table                      | Removed when                                     |
| -------------------------- | ------------------------------------------------ |
| `staff_logins`             | `expires_at` is more than 15 minutes in the past |
| `telegram_pending_actions` | `expires_at` is more than 15 minutes in the past |
| `qr_logins`                | `expires_at` has passed                          |
| `rate_limits`              | the window is more than one day old              |

## Domain 2 - Stock operations, history and recycle bin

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

### History version counter allocation

States: unseeded, seeded, backfilled, stored on `history_version_counters` with `last_version`.

| From     | To     | Trigger                                | Guard                                |
| -------- | ------ | -------------------------------------- | ------------------------------------ |
| unseeded | seeded | first version for an entity and record | counter row locked, then updated     |
| seeded   | seeded | each later version                     | row locked for the whole transaction |

- `HISTORY_BACKFILL_KEY` in [history-counters.ts](src/server/lib/history-counters.ts) is `history-counters-v1`.
- `historyBackfillComplete` reads that key from `app_settings`; a read failure logs the key, never the value, and keeps the gate shut.
- Retention is 30 days (`HISTORY_RETENTION_MS` in [history.ts](src/server/lib/history.ts)); `historyCutoff` is the single source of that boundary.

### Recycle bin per-entity lifecycle

One cross-company bin over `deleted_at`. `RECYCLE_RETENTION_MS` is 30 days and lives in [recycle-bin.ts](src/server/modules/recycle-bin.ts).

| Entity         | Table                      | Protected when |
| -------------- | -------------------------- | -------------- |
| `order`        | `orders` and `order_lines` | never          |
| `packing`      | `operation_records`        | never          |
| `challan`      | `operation_records`        | never          |
| `color_recipe` | `color_recipes`            | never          |

| From      | To        | Trigger                              | Guard                                        |
| --------- | --------- | ------------------------------------ | -------------------------------------------- |
| live      | binned    | delete                               | row and its stock move in one transaction    |
| binned    | live      | restore                              | `history.restore` plus the entity permission |
| binned    | purgeable | 30 days pass and nothing protects it | `purge_at` non-null                          |
| purgeable | purged    | `purgeExpiredBin`                    | row re-locked, expiry rechecked              |

### Bin purge maintenance

`purgeExpiredBin` in [bin-maintenance.ts](src/server/lib/bin-maintenance.ts) is the scheduled, finite purge hook. Physical purge stays disabled until its history and rollout prerequisites pass, so it currently deletes nothing. When enabled, it commits per row: lock one candidate, recheck its expiry, delete it, then commit. A scheduled run handles at most three rows every five minutes, so one bad row cannot discard another row's purge.

## Domain 3 - Orders, operation registers, masters and diagnostics

### Order and line status

`orders.status` and `order_lines.status` share one vocabulary: `open`, `in_progress`, `completed`, `cancelled`.

- `deriveOrderStatus` in [orders-core.ts](../../packages/shared/src/orders-core.ts) computes the order status from its lines. The server never invents one.
- A line may only leave `completed` or `cancelled` through a status action, which is why an update that drops such a line is a transition rather than an edit.
- `status_changed_at` records the last real status change, not the last save.

| Situation                                                   | Action in `changeOrderStatus`    | Line changes                                                                                                                              | Guard and resulting order status                                                                                                        |
| ----------------------------------------------------------- | -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| none                                                        | create                           | lines start `open`                                                                                                                        | number allocated before lines are inserted                                                                                              |
| any order with at least one `open` line                     | target `in_progress`             | each `open` line starts; closed lines stay unchanged                                                                                      | `orders.manage` and matching revision; status derives from mixed lines                                                                  |
| any order with at least one `open` or `in_progress` line    | target `completed`               | each `open` and `in_progress` line completes; existing closed lines stay unchanged                                                        | optional reason; status derives from all lines, including mixed completed and cancelled lines                                           |
| any order with at least one non-cancelled line              | target `cancelled`               | cancel selected lines                                                                                                                     | optional reason; `cancelScope: "all"` cancels every non-cancelled line, while `"remaining"` cancels only `open` and `in_progress` lines |
| order with any `completed` line                             | target `cancelled`               | requires explicit `cancelScope`; leaving completed lines under `"remaining"` can derive `completed`, while `"all"` can derive `cancelled` | lack of scope rejects with `invalid_order_transition`                                                                                   |
| any order with at least one `completed` or `cancelled` line | target `open`, the reopen action | every `completed` and `cancelled` line reopens; `in_progress` lines stay unchanged                                                        | status becomes `open` when no `in_progress` line remains, otherwise it stays `in_progress`                                              |
| one identified line                                         | line-level status action         | that line alone changes; it may not already have the target status                                                                        | a completed line cannot be cancelled by a line-level action; use order-level cancellation with a scope                                  |

An order-level action with no eligible line rejects with `invalid_order_transition`. Every status action locks the order, checks its revision and derives `orders.status` through `deriveOrderStatus`; none trusts a client-supplied overall status. Completion and cancellation reasons are optional.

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

`order_sequences.next_number` is a per-company counter, locked before it is read inside the create transaction. Numbers are never reused on cancel or delete, and binned orders are ignored by the duplicate warning.

### Packing and challan records

Packing and challan records share `operation_records` with a `kind` of `packing` or `challan`.

| From   | To     | Trigger                         | Guard                                          |
| ------ | ------ | ------------------------------- | ---------------------------------------------- |
| live   | binned | `changeOperationDeletion`       | stock released in it                           |
| binned | live   | Recycle bin restore             | `history.restore` plus the register permission |
| live   | edited | save, with a reason when issued | revision matches                               |

### Challan series numbering

- `operation_series_settings.reset_on_financial_year` decides whether a series restarts each financial year.
- `operation_sequences` is keyed by scope, series and financial year. `financialYearKey` produces the bucket, and an empty bucket is used when the series does not reset.
- The bucket is mirrored on both sides: the settings row says whether to reset, the sequence row says which bucket it belongs to. Both are written from the same key, so they cannot disagree.

### Packed box stock and allocations

| From      | To        | Trigger                          | Guard                                                 |
| --------- | --------- | -------------------------------- | ----------------------------------------------------- |
| free      | allocated | a challan row references the box | `operation_batch_allocations` written with the record |
| allocated | free      | the record is binned             | allocations removed in the same transaction           |
| free      | packed    | packing save creates the box     | `packing_box_links` unique per batch                  |

### Masters

[masters.ts](src/server/modules/masters.ts) covers `company`, `party`, `quality`, `color` and `tare_item`.

| From | To        | Trigger                            | Guard                                                                                                                              |
| ---- | --------- | ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| none | live      | create                             | `masters.manage`, normalized fields                                                                                                |
| live | live      | edit with a real change            | record locked when editing, history appended                                                                                       |
| live | unchanged | save with no normalized difference | write skipped, current record returned                                                                                             |
| live | binned    | delete                             | **Open:** not implemented, because no master delete route exists; deletion behavior is still to decide in [backlog.md](backlog.md) |

Only `quality` has a duplicate-name rule. The missing rules for the other master kinds stay in [backlog.md](backlog.md#open-decisions).

### Color recipes

`color_recipes` is a standalone table linking a required denier, a required color and an optional note, shared across all companies and outside the masters module. `colorRecipeDenierKey` in [color-recipes.ts](../../packages/shared/src/color-recipes.ts) trims and lowercases the denier for duplicate checks.

| From   | To        | Trigger                 | Guard                                                                                                                                                                |
| ------ | --------- | ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| none   | live      | create                  | `masters.manage`, active Denier and Color, `lock:color_recipe:save`, no active duplicate Denier + Color pair (`409 color_recipe_taken`)                              |
| live   | live      | edit with a real change | row locked, `lock:color_recipe:save`, active Denier and Color, no active duplicate pair                                                                              |
| live   | binned    | delete                  | `masters.manage`, sets `deleted_at` for the cross-company Recycle bin; no history version entry                                                                      |
| binned | live      | restore                 | `masters.manage` + `history.restore`, within 30-day retention, active Denier and Color, `lock:color_recipe:save`, no active duplicate pair; no history version entry |
| binned | purgeable | 30 days pass            | `purgeExpiredBin` maintenance path only; no manual permanent delete                                                                                                  |

- `lockColorRecipeSave` in [color-recipes.ts](src/server/modules/color-recipes.ts) serializes saves behind the `app_settings` row `lock:color_recipe:save` (insert then `for update`), so two concurrent saves cannot both pass the duplicate scan.
- Recipes keep no change history versions: create, edit, delete and restore write no history entry.

### D1 diagnostics alerting

- `recordDiagnostic` in [diagnostics.ts](src/server/lib/diagnostics.ts) upserts one row per code and category and increments `occurrences`.
- `alert_at` and `alert_token` implement the bucket: a repeat inside the bucket updates the row without sending another message, and the token compare-and-set decides which caller owns the send.
- The bucket is one hour, stated once in the owner copy in [diagnostic-alert.ts](src/server/lib/diagnostic-alert.ts).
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
- `applySession` validates the payload before either generation moves, so a rejected session leaves the in-flight bootstrap free to finish.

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

- Every foreground return re-checks `/auth/me` through `bootstrap()` (in-flight calls are shared), so a revoked session or changed work role surfaces on the first return after it happens.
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
- The identity token is the signed-in user, never a permission or role version, because a permission bump does not orphan a save.
- A user switch drops the intent, clears the recovery panel and suppresses late callbacks.
- `unmount()` clears the visible busy flag but keeps the intent, so a remount republishes an unresolved save instead of a stuck button.

### Updates store

`useUpdates` in [updates.ts](src/main/store/updates.ts) holds `status` as `idle`, `checking`, `downloading`, `installing`, `ready` or `error`, plus a `failure` code whose copy lives in `UPDATE_FAILURE_COPY`.

| From          | To            | Trigger                           | Guard                     |
| ------------- | ------------- | --------------------------------- | ------------------------- |
| `idle`        | `checking`    | check tapped, or a required floor | manifest reachable        |
| `checking`    | `downloading` | newer version found               | not already staged        |
| `checking`    | `ready`       | a staged file already matches     | version compared          |
| `downloading` | `ready`       | bytes written and verified        | checksum and size match   |
| `downloading` | `error`       | download or verification failed   | failure code set          |
| `ready`       | `installing`  | install tapped                    | staged file still present |
| any           | `idle`        | dismissal after a failure         | no install in flight      |

A `downloading` or `installing` status short-circuits a second start, so two taps cannot write the same staged file.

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

### Draft workspaces and shell preferences

- [draft-workspaces.ts](src/main/store/draft-workspaces.ts) holds in-progress packing and challan drafts plus the remembered Tube tare and Box tare ids. A draft is cleared on save, discard or sign-out.
- [shell.ts](src/main/store/shell.ts) holds the sidebar preference. It persists across pages and never gates a permission.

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

[appearance.ts](src/main/ui/lib/appearance.ts) keeps one device preference, `kataria-haptics.v1`, defaulting to on when the key is absent (only `"false"` turns it off). [platform-haptics.ts](src/main/lib/platform-haptics.ts) reads it before every pulse and fires on Android through `@capacitor/haptics` and on any web or Electron host exposing `navigator.vibrate`, whatever the pointer type. A host without vibration hardware stays silent, and a browser that blocks vibration before the first user interaction stays silent until then. When the host does not expose vibration (`!supportsHaptics()`), Settings shows a disabled **Unavailable** switch with the hint "Not available in this browser or device."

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

[InstallerPlugin.kt](../android/android/app/src/main/kotlin/com/katariasyntex/bizapp/InstallerPlugin.kt) keeps one active call (`activeOp`), one settings hand-off (`unknownSourcesOp`) and one install session id.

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

- [PermissionsPlugin.kt](../android/android/app/src/main/kotlin/com/katariasyntex/bizapp/PermissionsPlugin.kt): `checkAll`, `check`, `request` and `openSettings`. A settings return is handled with a nullable call.
- [SecureTokenPlugin.kt](../android/android/app/src/main/kotlin/com/katariasyntex/bizapp/SecureTokenPlugin.kt): an encrypted token at rest plus a memory cache. `readToken` and `writeToken` are the only entry points.
- [LocalCachePlugin.kt](../android/android/app/src/main/kotlin/com/katariasyntex/bizapp/LocalCachePlugin.kt): one background-thread `readAll` over `SharedPreferences.getAll()`, never a per-key round trip.
- [KeyboardInsetsPlugin.kt](../android/android/app/src/main/kotlin/com/katariasyntex/bizapp/KeyboardInsetsPlugin.kt): installs one animation callback and reports insets, releasing on destroy.
- [DocumentPrintPlugin.kt](../android/android/app/src/main/kotlin/com/katariasyntex/bizapp/DocumentPrintPlugin.kt): idle, rendering, printing, destroyed. `printingView` is the single-render guard and `pendingCall` is settled once, so a main-frame load error, a renderer crash and destroy each clear both; `handleOnDestroy` destroys the view on the main looper.

### Auth, QR and update UI flows

- Auth page: one identifier and code form for owner and staff, with QR sign-in beside it on wide or behind **Log in via QR** on phone; then QR polling, approved, claimed. A 401 from a login flow means the attempt failed, not that the session died.
- QR approve panel: offers approve only while the request is pending and unexpired, and shows the 4-character suffix to match.
- Update dialog: shown when `requiredMinVersion` is above the running build. Copy comes from `UPDATE_ACTION_COPY`, one line per host.

## Current concurrency guard map

These guards describe current source behavior. Live-load, provider and device acceptance stays in [backlog.md](backlog.md); this map makes no claim about unperformed runtime checks.

| Property                                                | Where                                                                                                      | Why it holds                                                                                  |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Operation reference writes are serialized per user      | `executeStockOperation` inside `businessTransaction`                                                       | the caller holds the `users` row lock for the whole transaction                               |
| Firm stock writes are serialized per firm               | `companies` row lock in operation registers and order create                                               | one row, one order, first lock                                                                |
| Order edits serialize on the order                      | `lockedOrder`                                                                                              | revision compare-and-set under `for("update")`                                                |
| Sign-in code replay is blocked                          | sign-in code claim path                                                                                    | atomic compare-and-set on consumption, so an accepted code cannot be reused                   |
| QR approve and claim are single-winner                  | [qr-login.ts](src/server/auth/qr-login.ts)                                                                 | compare-and-set on `status` and `claimed_at`                                                  |
| Challan series buckets cannot disagree                  | `operation_sequences` plus `operation_series_settings`                                                     | both derive from the same `financialYearKey`                                                  |
| Bin purge cannot drop protected rows                    | `purgeExpiredBin`                                                                                          | the entry and its evidence are re-locked and expiry is rechecked per row                      |
| History counters cannot replay a version                | `allocateRecordVersion`                                                                                    | the counter is locked before the read, then updated in the same transaction                   |
| Quality creates queue behind one row                    | `lockQualitySave`                                                                                          | insert-then-`for update` on `lock:master:quality`                                             |
| Color recipe saves queue behind one row                 | `lockColorRecipeSave`                                                                                      | insert-then-`for update` on `lock:color_recipe:save`                                          |
| Desktop state writes cannot interleave                  | `saveDesktopState`                                                                                         | one promise chain, `.tmp` then rename                                                         |
| Android plugin work is single-flight per call           | `InstallerPlugin.claimOp`                                                                                  | a `@Synchronized` slot, released on destroy                                                   |
| Android token reads never block the UI thread           | `SecureTokenPlugin`                                                                                        | disk and crypto work stay off the main thread                                                 |
| Client saves never queue two intents                    | `useOperationSave` (implicit: `busy` and `recovery`); class safe-save controllers (explicit `intent` slot) | a second `save()` returns while a save or recovery is live; other-user or orphan intents drop |
| A stale bootstrap cannot win                            | `bootstrapGeneration`                                                                                      | every late answer compares its generation                                                     |
| A sign-out cannot be reconciled back                    | `logoutFlight`                                                                                             | both generations move before the request leaves and again before `guest`                      |
| A dead session is torn down by the session that sent it | 401 handler keyed on `sessionGeneration`                                                                   | `applySession` and `signOut` move that generation                                             |
| Work-tab reconciliation moves the URL with the store    | `reconcile` returns the surviving href                                                                     | the component replaces the route before the next paint                                        |
