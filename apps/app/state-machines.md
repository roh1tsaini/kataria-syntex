# State machines and concurrency reference

Every explicit and implicit state machine in `apps/app`, with its storage, its transitions, the invariant that stops it going wrong, and the issue list that records the defects found against it, their fix and their regression test.

- Owners: this file owns the machine index, the transition tables and the defect list. Business rules stay in [spec.md](spec.md); planned work stays in [backlog.md](backlog.md); UI values stay in [design.md](design.md).
- Scope: `apps/app` server and client, `packages/app-core`, `packages/shared`, `apps/app/electron` and `apps/android`.
- Shell tags: `Android:`, `Web:`, `Desktop:`. Phone and wide are form factors, never shells.
- Line numbers in the issue list were checked against the current tree. Re-grep the quoted expression when a number drifts; the quoting is deliberate.

## How to read this file

- A machine is **explicit** when the code stores a status column or a discriminated union; it is **implicit** when the state is derived from nullable timestamps, counters or flags.
- Every transition table names the states, the trigger, the guard that must hold, and the storage touched.
- Derived states are written as `derived` and always name the columns they are computed from, so a reader can re-check them in SQL.
- The defect list uses `SM-nn` identifiers. `SM-Dn` identifiers are tracked non-defect gaps.
- A number quoted here is a code constant that decides a transition. A business limit behind the same value stays owned by [spec.md](spec.md) and is linked, not restated.

## Concurrency baseline

Every business write in this app runs through one shape. Reading the state machines below without this shape leads to wrong conclusions about what can interleave.

### Transaction shape

- `db.transaction()` in [db.ts](src/server/lib/db.ts) opens a TiDB transaction over the HTTP driver. There is no connection pool inside a request, so the transaction handle is the only place a statement may run.
- Business writes call `businessTransaction(db, auth, permission, write)` in [permissions.ts](src/server/auth/permissions.ts), which opens the transaction, takes the authority locks, and only then runs the caller's `write`.
- Reads do not open transactions. Exported `list*`, `read*` and `get*` helpers take `Db` and open none, per Section 6 of [AGENTS.md](../../AGENTS.md).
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

| Write path                       | First lock                                                                                                    | Then                                               |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| Worker arrival create and update | `companies` row in [worker-arrival-update.ts](src/server/modules/worker-arrival-update.ts)                    | arrival, `worker_return_*`, stock revisions        |
| Job work send create             | `companies` row in [job-work.ts](src/server/modules/job-work.ts)                                              | `job_sequences`, `job_sends`, allocation           |
| Worker send complete             | `companies` row in [worker-send-balance.ts](src/server/modules/worker-send-balance.ts)                        | `job_sends`, `worker_send_balances`                |
| Operation register write         | `companies` row via `lockOperationCompany` in [operation-records.ts](src/server/modules/operation-records.ts) | `operation_records`, stock, history                |
| Order create                     | `companies` row, then `order_sequences` in [orders-actions.ts](src/server/modules/orders-actions.ts)          | `orders`, `order_lines`                            |
| Order update and status          | `orders` row via `lockedOrder`                                                                                | `order_lines`, history                             |
| Colour program write             | `companies` row via `lockCompany` in [colour-program.ts](src/server/modules/colour-program.ts)                | entry, deliveries, `parties` in ascending id order |
| Worker reconciliation write      | `companies` row via `lockCompany` in [worker-reconciliation.ts](src/server/modules/worker-reconciliation.ts)  | settlements, events                                |
| Raw receipt create and edit      | `raw_entries` and its batch row                                                                               | `history_version_counters`                         |
| Master save                      | the master row, when editing an existing record                                                               | children, history                                  |

Order edits therefore serialize on the order row rather than the firm row, and raw receipts serialize on the entry and its version counter. Both are correct for their own invariant; neither may assume a firm lock.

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
| 1      | Staff login OTP               | explicit | `staff_logins`                                                                                                     | issued, consumed, expired, exhausted                                              |
| 1      | Owner enrollment              | explicit | `owner_authenticators`                                                                                             | absent, pending secret, active                                                    |
| 1      | Owner QR login                | explicit | `qr_logins.status`, `claimed_at`                                                                                   | pending, proof-ready, approved, claimed, expired                                  |
| 1      | Owner TOTP freshness          | implicit | `sessions.totp_verified_at`                                                                                        | fresh, stale                                                                      |
| 1      | Work role                     | explicit | `work_roles.version`                                                                                               | current, superseded                                                               |
| 1      | Telegram admin allowlist      | explicit | `telegram_admins`                                                                                                  | present, absent                                                                   |
| 1      | Telegram pending confirmation | explicit | `telegram_pending_actions.status`                                                                                  | pending, consumed, cancelled, expired                                             |
| 1      | Rate limit bucket             | implicit | `rate_limits`                                                                                                      | open, full, reset                                                                 |
| 2      | Operation reference           | explicit | `stock_operations.state`                                                                                           | absent, pending, committed                                                        |
| 2      | Caller-visible save outcome   | derived  | [stock-operation.ts](src/server/lib/stock-operation.ts)                                                            | `unknown`, `not_saved`, `committed`, `conflict`, `expired`                        |
| 2      | Raw receipt                   | derived  | `batches` and `raw_entries` columns                                                                                | live, held for check, allocated, all moved, binned, restored, purged              |
| 2      | Raw stock evidence            | explicit | `raw_stock_evidence.kind`                                                                                          | `physical_check`, `weight_correction`                                             |
| 2      | History version counter       | explicit | `history_version_counters`                                                                                         | unseeded, seeded, backfilled                                                      |
| 2      | History backfill gate         | explicit | `app_settings.history-counters-v1`                                                                                 | preparing, complete                                                               |
| 2      | Recycle bin item              | implicit | `deleted_at`, `purge_at`                                                                                           | live, binned, protected, purgeable, purged                                        |
| 3      | Job send balance projection   | derived  | `worker_send_balances`                                                                                             | no projection, open, physically complete, closed                                  |
| 3      | Worker arrival header         | explicit | `worker_arrivals.revision`                                                                                         | current, superseded                                                               |
| 3      | Portion matching              | explicit | `worker_return_outputs.matching_status`                                                                            | `needs_matching`, `partially_matched`, `matched`                                  |
| 3      | QC condition                  | explicit | `worker_return_outputs.qc_status`                                                                                  | `unchecked`, `good`, `failed`                                                     |
| 3      | Returned stock batch          | implicit | `batches.stage` set to `returned`                                                                                  | releasable, held, retired                                                         |
| 3      | Missing material case         | explicit | `worker_missing_cases.state`                                                                                       | `open`, `settled`, `recovered`                                                    |
| 3      | Monthly settlement            | explicit | `worker_monthly_settlements.status`                                                                                | `active`, `reversed`                                                              |
| 3      | Colour program entry          | derived  | `colour_program_entries`                                                                                           | `standalone-live`, `send-linked-live`, deleted                                    |
| 3      | Worker quality opening        | explicit | `worker_quality_openings`                                                                                          | absent, set, revised                                                              |
| 4      | Order                         | explicit | `orders.status`                                                                                                    | `open`, `in_progress`, `completed`, `cancelled`                                   |
| 4      | Order line                    | explicit | `order_lines.status`                                                                                               | `open`, `in_progress`, `completed`, `cancelled`                                   |
| 4      | Order number                  | implicit | `order_sequences.next_number`                                                                                      | next, consumed                                                                    |
| 4      | Packing and challan record    | implicit | `operation_records.deleted_at`                                                                                     | live, binned, restored                                                            |
| 4      | Challan series number         | implicit | `operation_sequences`                                                                                              | next, consumed, reset at financial year                                           |
| 4      | Packed box allocation         | implicit | `packing_box_links`, `operation_batch_allocations`                                                                 | free, allocated, released                                                         |
| 4      | Colour recipe version         | implicit | `colors.recipes` JSON plus `history`                                                                               | current, retained revision                                                        |
| 4      | PVC tube item and ledger      | implicit | `pvc_tube_items`, `pvc_tube_ledger`                                                                                | opening, issued, returned                                                         |
| 4      | Master record                 | explicit | `companies`, `parties`, `qualities`, `colors`, `tare_items`                                                        | live, edited, binned                                                              |
| 4      | Shared document link          | explicit | `shared_document_links.revoked_at`                                                                                 | `active`, `revoked`                                                               |
| 4      | Diagnostic alert bucket       | implicit | `diagnostics.alert_at`                                                                                             | fresh, grouped                                                                    |
| 5      | Client auth store             | explicit | [auth.ts](../../packages/app-core/src/store/auth.ts)                                                               | `loading`, `guest`, `authed`                                                      |
| 5      | Bootstrap generation          | implicit | [auth.ts](../../packages/app-core/src/store/auth.ts)                                                               | current, superseded                                                               |
| 5      | Reachability                  | explicit | [sync-state.ts](../../packages/app-core/src/offline/sync-state.ts)                                                 | online, offline, unknown                                                          |
| 5      | Safe save                     | explicit | [use-operation-save.ts](src/main/ui/hooks/use-operation-save.ts)                                                   | `idle`, `saving`, `checking`, `uncertain`, `committed`, `rejected`, `invalidated` |
| 5      | Updates store                 | explicit | [updates.ts](src/main/store/updates.ts)                                                                            | `idle`, `checking`, `downloading`, `installing`, `ready`, `error`                 |
| 5      | Masters store                 | implicit | [masters.ts](src/main/store/masters.ts)                                                                            | empty, loading, loaded, stale                                                     |
| 5      | Work tabs                     | explicit | [work-tabs.ts](src/main/store/work-tabs.ts)                                                                        | open, active, closed, reconciled                                                  |
| 5      | Draft workspace               | implicit | [draft-workspaces.ts](src/main/store/draft-workspaces.ts)                                                          | empty, edited, cleared                                                            |
| 5      | URL task stack                | implicit | [next-path.ts](../../packages/shared/src/next-path.ts)                                                             | safe target, rejected target                                                      |
| 5      | Overlay registry              | implicit | [overlay-registry.ts](src/main/ui/lib/overlay-registry.ts)                                                         | no overlay, dialog open, work page open                                           |
| 5      | Save guard depth              | implicit | [use-pending-save-guard.ts](src/main/ui/hooks/use-pending-save-guard.ts)                                           | unlocked, held                                                                    |
| 5      | Camera stream                 | implicit | [use-camera-stream.ts](src/main/ui/hooks/use-camera-stream.ts)                                                     | idle, opening, live, failed, stopped                                              |
| 5      | QR decoder                    | implicit | [qr-decoder.ts](src/main/lib/qr-decoder.ts), [qr-reader-worker.ts](src/main/lib/qr-reader-worker.ts)               | cold, warm, busy, closed                                                          |
| 5      | Scale reader pool             | explicit | [engine.ts](src/main/lib/scale-reading/engine.ts)                                                                  | unstarted, leased, released, restarted                                            |
| 5      | Weight scan lock              | explicit | [weight-scan.ts](src/main/ui/lib/weight-scan.ts)                                                                   | searching, locked, stale                                                          |
| 5      | Device permissions            | explicit | [device-permissions.ts](src/main/lib/device-permissions.ts)                                                        | `prompt`, `granted`, `denied`, unsupported                                        |
| 5      | Chunk reload guard            | implicit | [lazy-route.ts](src/main/lib/lazy-route.ts)                                                                        | armed, spent                                                                      |
| 5      | Pointer drag                  | implicit | [use-pointer-drag.ts](src/main/ui/hooks/use-pointer-drag.ts)                                                       | idle, pressing, dragging, dropped                                                 |
| 5      | Session hint                  | implicit | [session-hint.ts](src/main/ui/lib/session-hint.ts)                                                                 | unknown, cached, cleared                                                          |
| 6      | Desktop state write queue     | implicit | [state.ts](electron/state.ts)                                                                                      | idle, writing, flushing                                                           |
| 6      | Electron updater              | explicit | [updater.ts](electron/updater.ts)                                                                                  | `idle`, `checking`, `available`, `not-available`, `downloading`, `ready`, `error` |
| 6      | Electron windows and IPC      | implicit | [main.ts](electron/main.ts)                                                                                        | created, loading, ready, closing, destroyed                                       |
| 6      | Desktop WhatsApp tab          | explicit | [window.ts](electron/whatsapp/window.ts)                                                                           | `ready`, `attaching`, `no-chat`, `preview-open`, `failed`                         |
| 6      | Desktop share pipeline        | implicit | [window.ts](electron/whatsapp/window.ts)                                                                           | preparing, writing, waiting, attaching, attached                                  |
| 6      | Android installer             | implicit | [InstallerPlugin.kt](../android/android/app/src/main/kotlin/com/katariasyntex/bizapp/InstallerPlugin.kt)           | idle, downloading, awaiting settings, awaiting installer, staged, installed       |
| 6      | Android permissions           | explicit | [PermissionsPlugin.kt](../android/android/app/src/main/kotlin/com/katariasyntex/bizapp/PermissionsPlugin.kt)       | `prompt`, `granted`, `denied`, settings handoff                                   |
| 6      | Android secure token          | implicit | [SecureTokenPlugin.kt](../android/android/app/src/main/kotlin/com/katariasyntex/bizapp/SecureTokenPlugin.kt)       | absent, encrypted at rest, cached in memory                                       |
| 6      | Android local cache           | implicit | [LocalCachePlugin.kt](../android/android/app/src/main/kotlin/com/katariasyntex/bizapp/LocalCachePlugin.kt)         | cold, hydrated                                                                    |
| 6      | Android keyboard insets       | implicit | [KeyboardInsetsPlugin.kt](../android/android/app/src/main/kotlin/com/katariasyntex/bizapp/KeyboardInsetsPlugin.kt) | hidden, animating, shown                                                          |
| 6      | Android document print        | implicit | [DocumentPrintPlugin.kt](../android/android/app/src/main/kotlin/com/katariasyntex/bizapp/DocumentPrintPlugin.kt)   | idle, rendering, printing, destroyed                                              |
| 6      | Auth and QR polling UI        | implicit | [auth.tsx](src/main/ui/pages/auth.tsx)                                                                             | form, polling, approved, claimed, failed                                          |
| 6      | Update dialog                 | derived  | [updates.ts](src/main/store/updates.ts)                                                                            | hidden, required, optional, failed                                                |
| 6      | Weight scan dialog            | derived  | [weight-scan-dialog.tsx](src/main/ui/components/weight-scan-dialog.tsx)                                            | closed, scanning, locked, applied                                                 |

## Domain 1 - Server authentication, access and Telegram administration

### Staff account lifecycle

States: `pending`, `active`, `disabled`, stored in `users.status` with a `pending` default in [schema.ts](src/server/db/schema.ts).

| From       | To         | Trigger                       | Guard                                                |
| ---------- | ---------- | ----------------------------- | ---------------------------------------------------- |
| none       | `pending`  | owner creates a staff record  | `staff.manage`, phone normalized                     |
| none       | `active`   | create with an approved phone | the owner is the approver                            |
| `pending`  | `active`   | rejected on the update path   | 409, approval is not an edit                         |
| `active`   | `disabled` | owner disables                | devices and sessions revoked in the same transaction |
| `disabled` | `active`   | owner re-enables              | a fresh sign-in and device row are required          |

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

There is no staff device approval step: approval is the owner creating an `active` account. That rule is owned by [spec.md](spec.md#staying-signed-in-and-staff-access), not by this file.

### Session lifecycle

Two lifetimes share one table.

- Owner: `sessions.expires_at` sits `SESSION_TTL_MS` (30 days) ahead and is renewed on presence. The cookie max-age is also 30 days (2 592 000 seconds) in `sessionCookieMaxAgeSeconds` in [session.ts](src/server/auth/session.ts), not the persistent staff cookie max-age.
- Staff: `sessions.expires_at` is null and the cookie is persistent. Validity comes from the account, device and revocation checks, so a staff session survives a restart until it is revoked.

### Staff login OTP challenge

States: issued, consumed, expired, exhausted, stored on `staff_logins` with `expires_at`, `consumed_at` and `attempts`.

| From                         | To        | Trigger                                          | Guard                                                           |
| ---------------------------- | --------- | ------------------------------------------------ | --------------------------------------------------------------- |
| none                         | issued    | `POST /api/auth/staff-login/start`               | configuration present, 5 starts per 15 minutes per budget key   |
| issued                       | issued    | repeat start with the same request id and secret | same claim secret, identifier and installation                  |
| issued                       | consumed  | correct code within 5 minutes                    | compare-and-set on `consumed_at IS NULL` and `attempts` below 5 |
| issued                       | issued    | wrong code                                       | `attempts` incremented under the row lock                       |
| issued                       | exhausted | fifth wrong code                                 | `STAFF_CODE_ATTEMPTS` is 5                                      |
| issued                       | expired   | `expires_at` passes                              | `STAFF_CODE_TTL_MS` is 5 minutes                                |
| consumed, expired, exhausted | terminal  | repeat start                                     | rejected as `invalid_code`                                      |

Ineligible identifiers get an indistinguishable expiring challenge with no code and no delivery, so probing an unknown phone costs the same as probing a real one.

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

### Owner enrollment grant and authenticator

States: absent, pending secret, active, stored on `owner_authenticators` with `pending_secret`, `pending_request_id`, `pending_expires_at`, `encrypted_secret` and `last_counter`.

| From           | To             | Trigger                                    | Guard                                                  |
| -------------- | -------------- | ------------------------------------------ | ------------------------------------------------------ |
| absent         | pending secret | `beginOwnerEnrollment`                     | owner authenticated, encryption key present            |
| pending secret | active         | `confirmOwnerEnrollment` with a valid code | pending row matches the request id and has not expired |
| active         | active         | `consumeOwnerTotp`                         | compare-and-set on `(encrypted_secret, last_counter)`  |

### Owner QR login

States: `pending` and `approved` in `qr_logins.status`; claimed is `claimed_at`; proof-ready is derived. `QR_TTL_SECONDS` is 10 minutes.

| From              | To                    | Trigger                                        | Guard                                                          |
| ----------------- | --------------------- | ---------------------------------------------- | -------------------------------------------------------------- |
| none              | pending               | `startQrLogin`                                 | purpose `owner`, fresh code                                    |
| pending           | pending               | approve screen reads details                   | not claimed, not expired                                       |
| pending           | proof-ready (derived) | `recentTotp(row.totpVerifiedAt)` on the QR row | within 5 minutes                                               |
| pending           | approved              | approve with a fresh TOTP                      | compare-and-set on `status = pending` and `claimed_at IS NULL` |
| approved          | claimed               | claim returns a session                        | claimed under the same lock                                    |
| pending, approved | expired               | `expires_at` passes                            | both read and approve refuse                                   |

```mermaid
stateDiagram-v2
  direction LR
  [*] --> Pending : start issues a 10 minute code
  Pending --> Pending : approve screen reads details
  Pending --> ProofReady : owner TOTP verified within 5 minutes
  ProofReady --> Approved : approve compare-and-set
  Pending --> Approved : approve compare-and-set
  Approved --> Claimed : claim hands over a session
  Pending --> Expired : expiry passes
  Approved --> Expired : expiry passes
  Claimed --> [*]
  Expired --> [*]
```

`proof-ready` is a read-side hint, not a stored status: it is the `ownerProofReady` field in [qr-login.ts](src/server/auth/qr-login.ts).

### Owner management TOTP freshness

- `recentTotp` in [authority.ts](src/server/auth/authority.ts) accepts a verification at most 5 minutes old, `RECENT_TOTP_MS`.
- Freshness gates owner-only management actions; it is not the login check.
- The TOTP counter compare-and-set in [owner-totp.ts](src/server/auth/owner-totp.ts) is what stops a code being reused: the update matches `last_counter` and reports success only when exactly one row changed.

### Work-role optimistic CAS

States: current and superseded, stored on `work_roles.version`.

| From      | To          | Trigger          | Guard                                                    |
| --------- | ----------- | ---------------- | -------------------------------------------------------- |
| none      | version 1   | `createWorkRole` | owner-only middleware (`requireSuperAdmin`)              |
| version n | version n+1 | `updateWorkRole` | `WHERE id = ? AND version = ?`, caller sends the version |
| version n | rejected    | stale version    | mismatch throws, nothing written                         |

The version also travels inside `AuthContext` as `workRoleVersion`, so a demotion invalidates an in-flight write instead of letting it land.

### Telegram admin allowlist and pending confirmations

- Allowlist: `telegram_admins` rows keyed by Telegram user id, read by `telegramAdminTargetId` and `authorizeTelegramAdmin` in [telegram-authority.ts](src/server/auth/telegram-authority.ts).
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

## Domain 2 - Stock operations, raw material, evidence, history and recycle bin

### Operation reference states

`stock_operations` stores one row per user and operation id, with `state` and the mirrored result.

| From      | To        | Trigger                                   | Guard                                             |
| --------- | --------- | ----------------------------------------- | ------------------------------------------------- |
| absent    | pending   | first write with a reference              | insert inside `executeStockOperation`             |
| pending   | committed | the write commits                         | result encoded and stored in the same transaction |
| committed | committed | retry with the same reference and payload | stored result returned, no second write           |
| committed | conflict  | same reference, different payload         | canonical payload hash compared                   |
| pending   | expired   | the resolution window passes              | `isExpiredIntentResolutionWindow`                 |

Caller-visible outcomes come from `getStockOperation` and `resolveRawStockOperationLookup` in [stock-operation.ts](src/server/lib/stock-operation.ts).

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

### Raw receipt derived lifecycle

Raw receipts are not status rows. The lifecycle is derived from `batches` and `raw_entries` columns, so these labels are reading aids, never stored values.

| Label          | Derived from                                                       |
| -------------- | ------------------------------------------------------------------ |
| live-weighed   | `batches.stage = raw`, `weight_supplied = 1`, `deleted_at IS NULL` |
| live-unweighed | `batches.stage = raw`, `weight_supplied = 0`, `kg` null            |
| live-corrected | a `weight_correction` evidence row exists for the batch            |
| held-for-check | `quantity_review_required = 1`, or an unresolved `physical_check`  |
| allocated      | `allocated_kg > 0`                                                 |
| all-moved      | `all_material_moved = 1`                                           |
| binned         | `raw_entries.deleted_at` and `batches.deleted_at` set              |
| restored       | the same rows live again after a bin restore                       |
| purged         | both rows deleted by `purgeExpiredBin`                             |

```mermaid
stateDiagram-v2
  direction LR
  [*] --> Live : receipt saved, stock batch created
  Live --> HeldForCheck : quantity review or physical check opened
  HeldForCheck --> Live : check closed as consistent
  Live --> Allocated : a register holds part of the weight
  Live --> AllMoved : all material moved, unknown weight closed
  Live --> Binned : receipt binned
  Allocated --> Binned : receipt binned
  AllMoved --> Binned : receipt binned
  Binned --> Live : restored from the Recycle bin
  Binned --> Purged : no evidence, no send, 30 days passed
  Purged --> [*]
  AllMoved --> [*]
```

### Raw stock evidence kinds

`raw_stock_evidence.kind` has exactly two values.

- `physical_check`: a counted check with its own revision, carrying the measured kg, the variance and the actor.
- `weight_correction`: a replacement of the recorded weight for a receipt whose first weight was wrong.

Both are append-only. A correction never edits an earlier row; it adds one and moves the stock revision.

### Availability resolver

`resolveBatchRawStockSummary` in [raw-stock.ts](src/server/modules/raw-stock.ts) is the single place that answers how much of a raw batch may be allocated.

- Returns `requiresCheck` when an unresolved physical check exists, and `availableKg` otherwise.
- Callers treat a null `availableKg` as unavailable, never as unlimited.
- `operationStock` in [operation-stock.ts](src/server/modules/operation-stock.ts) applies the same rule, and additionally requires a returned batch to be matched and to pass QC.

### History version counter allocation

States: unseeded, seeded, backfilled, stored on `history_version_counters` with `last_version`.

| From     | To       | Trigger                                                         | Guard                                |
| -------- | -------- | --------------------------------------------------------------- | ------------------------------------ |
| unseeded | seeded   | first version for an entity and record                          | counter row locked, then updated     |
| seeded   | seeded   | each later version                                              | row locked for the whole transaction |
| unseeded | rejected | a color recipe is reintroduced while the backfill is incomplete | `history_preparing` 503              |

- `HISTORY_BACKFILL_KEY` in [history-counters.ts](src/server/lib/history-counters.ts) is `history-counters-v1`.
- `historyBackfillComplete` reads that key from `app_settings`; a read failure logs the key, never the value, and keeps the gate shut.
- Colour recipe versions use `counterKey("color_recipe", recipeCounterId(colorId, recipeId))`, because recipes are JSON inside `colors.recipes` rather than their own table.
- Retention is 30 days (`HISTORY_RETENTION_MS` in [history.ts](src/server/lib/history.ts)); `historyCutoff` is the single source of that boundary.

### Recycle bin per-entity lifecycle

One cross-company bin over `deleted_at`. `RECYCLE_RETENTION_MS` is 30 days and lives in [recycle-bin.ts](src/server/modules/recycle-bin.ts).

| Entity         | Table                                | Protected when                                  |
| -------------- | ------------------------------------ | ----------------------------------------------- |
| `raw_entry`    | `raw_entries` plus its `batches` row | physical evidence exists, or a job send used it |
| `order`        | `orders` and `order_lines`           | never                                           |
| `packing`      | `operation_records`                  | never                                           |
| `challan`      | `operation_records`                  | never                                           |
| `color_recipe` | the entry inside `colors.recipes`    | never                                           |

| From      | To        | Trigger                              | Guard                                        |
| --------- | --------- | ------------------------------------ | -------------------------------------------- |
| live      | binned    | delete                               | row and its stock move in one transaction    |
| binned    | live      | restore                              | `history.restore` plus the entity permission |
| binned    | purgeable | 30 days pass and nothing protects it | `purge_at` non-null                          |
| binned    | protected | evidence or a send arrives           | `purge_at` null                              |
| purgeable | purged    | `purgeExpiredBin`                    | row and evidence re-locked, expiry rechecked |

### Bin purge maintenance

`purgeExpiredBin` in [bin-maintenance.ts](src/server/lib/bin-maintenance.ts) commits per row.

1. Open a transaction for one candidate.
2. Re-lock the `raw_entries` row where `deleted_at` is at or before the cutoff, with `for("update")`.
3. Refuse when `raw_stock_evidence` exists for the batch.
4. Refuse when `job_sends.source_batch_id` points at the batch.
5. Delete the entry and the batch, then commit.

A scheduled run handles at most three rows every five minutes, so committing per row is cheap and one bad row cannot discard another row's purge.

## Domain 3 - Job work, worker arrivals, QC, responsibility, reconciliation and colour program

### Job send balance projection

The projection row in `worker_send_balances` is the only place a send's balance lives. Its state is derived from two timestamps.

| Derived state       | Condition                                      |
| ------------------- | ---------------------------------------------- |
| no-projection       | no `worker_send_balances` row                  |
| open                | row exists, `physical_complete_at` null        |
| physically-complete | `physical_complete_at` set, `closed_at` null   |
| closed              | `physical_complete_at` set and `closed_at` set |

| From                | To                  | Trigger                        | Guard                                                    |
| ------------------- | ------------------- | ------------------------------ | -------------------------------------------------------- |
| no-projection       | open                | first return contribution      | send metadata rechecked under lock                       |
| open                | open                | return, correction, settlement | `revision` compare-and-set                               |
| open                | physically-complete | `physical_complete` action     | at least one missing case exists                         |
| physically-complete | closed              | last open case settles         | `closed = physical_complete_at !== null && !open`        |
| physically-complete | open                | `reopen_send`                  | clears `physical_complete_at`, keeps evidence            |
| closed              | physically-complete | `reopen` of one case           | the reopened case is open again, so closure is withdrawn |

`completeWorkerSend` in [worker-send-balance.ts](src/server/modules/worker-send-balance.ts) requires an existing projection, so it is never a way to create one.

### Job send and missing-case map

```mermaid
stateDiagram-v2
  direction LR
  [*] --> NoProjection
  NoProjection --> Open : first return contribution
  Open --> Open : return, correction, settlement
  Open --> PhysicallyComplete : Nothing remains there, a case is open
  PhysicallyComplete --> Closed : last open case settled
  PhysicallyComplete --> Open : reopen send
  Closed --> PhysicallyComplete : reopen one case withdraws closure
  Open --> AllReturned : every kg returned, no case open
  AllReturned --> [*]
  Closed --> [*]
```

### Raw source consumption and job sequence

- A send takes its weight from one `batches` row whose stage is `raw`; that batch's `allocated_kg` grows by the sent net weight in the same transaction.
- `all_material_moved` closes an unknown-weight source after its final measured send. It is the only way an unweighed source leaves availability.
- `job_sequences` is the per-company send number, locked before it is read, and committed with the send.

### Worker arrival header revision

`worker_arrivals.revision` is the concurrency token for the whole arrival: header, portions and evidence save under one compare-and-set. A stale revision fails the save instead of merging two people's edits.

### Portion matching and QC condition

| Machine          | Values                                           | Storage                                 | Meaning                                                              |
| ---------------- | ------------------------------------------------ | --------------------------------------- | -------------------------------------------------------------------- |
| Portion matching | `needs_matching`, `partially_matched`, `matched` | `worker_return_outputs.matching_status` | `needs_matching` owns no send; `matched` points at one or more sends |
| QC condition     | `unchecked`, `good`, `failed`                    | `worker_return_outputs.qc_status`       | `failed` blocks onward movement                                      |

- The arrival input allows `needs_matching` or `matched` for a portion, per [worker-arrival.ts](../../packages/shared/src/worker-arrival.ts).
- `unchecked` is the default and counts as releasable; `failed` does not.
- Matching gives a returned batch an owner, so unmatching retires it: the portion's `batchId` is set to null and the batch is binned in the same transaction, while a batch carrying any allocation blocks unmatching with `stock_already_moved`.

### Returned stock batch

A returned batch is a `batches` row with `stage = returned`. It is releasable only while its portion is matched and its QC is `good` or `unchecked`. [operation-stock.ts](src/server/modules/operation-stock.ts) enforces that in two places: the availability query at line 78, and the allocation check at line 253, which re-reads every returned batch a saved record still keeps rather than only the batches whose need grows.

### Missing material case

`worker_missing_cases.state` is `open`, `settled` or `recovered`.

| From    | To        | Trigger                              | Guard                                       |
| ------- | --------- | ------------------------------------ | ------------------------------------------- |
| none    | open      | `declare`                            | `job_work.manage`, balance revision matches |
| open    | settled   | `settle`                             | `job_work.settle`, case revision matches    |
| settled | open      | `reopen`                             | `job_work.settle`                           |
| open    | recovered | recovery flags on a returned portion | settled quantities stay untouched           |

The reported total must satisfy `reported = open + settled + recovered` at all times. A settlement moves grams from open to settled; a recovery moves them to recovered. No action may leave a fourth bucket.

### Monthly worker settlement

`worker_monthly_settlements.status` is `active` or `reversed`, with an append-only `worker_monthly_settlement_events` trail.

| From     | To       | Trigger                                                    | Guard                                  |
| -------- | -------- | ---------------------------------------------------------- | -------------------------------------- |
| none     | active   | `changeWorkerMonthlySettlement` with a shortage or surplus | firm locked, revision checked          |
| active   | reversed | reversal action                                            | event appended in the same transaction |
| reversed | active   | not allowed                                                | a new settlement is the only way back  |

Earlier months feed later opening balances, but only `active` settlements do.

### Colour program entry

| Derived state      | Condition                               |
| ------------------ | --------------------------------------- |
| `standalone-live`  | `send_id IS NULL`, `deleted_at IS NULL` |
| `send-linked-live` | `send_id` set, `deleted_at IS NULL`     |
| deleted            | `deleted_at` set                        |

- A send-linked entry is edited and deleted on the send, never in the colour program, because the send owns its planned kg.
- Delivery rows in `colour_program_deliveries` are binned with their entry in the same transaction.

### Worker quality opening and quality ledger

- `worker_quality_openings` holds the opening balance per worker and quality. Saving it appends history rather than editing in place.
- The quality ledger computes `Opening + Out - Returned = Closing` per worker and quality.
- A return with no weighed net kg is not a zero: it raises `unweighedReturnCount` and makes `closingKg` null, and an over-return is reported only while every return is weighed. Reconciliation, the demo server and the details panel read the same fields.

## Domain 4 - Orders, operation registers, PVC tubes, masters, shared documents and diagnostics

### Order and line status

`orders.status` and `order_lines.status` share one vocabulary: `open`, `in_progress`, `completed`, `cancelled`.

- `deriveOrderStatus` in [orders-core.ts](../../packages/shared/src/orders-core.ts) computes the order status from its lines. The server never invents one.
- A line may only leave `completed` or `cancelled` through a status action, which is why an update that drops such a line is a transition rather than an edit.
- `status_changed_at` records the last real status change, not the last save.

| From                  | To            | Trigger              | Guard                                   |
| --------------------- | ------------- | -------------------- | --------------------------------------- |
| none                  | `open`        | create               | number allocated, lines inserted `open` |
| `open`                | `in_progress` | a line starts        | revision matches                        |
| `in_progress`         | `completed`   | every line completed | derived, not chosen                     |
| `open`, `in_progress` | `cancelled`   | cancel with a reason | a completed line needs a cancel scope   |
| `completed`           | `open`        | rejected             | closed lines may not be dropped         |
| `cancelled`           | `open`        | rejected             | closed lines may not be dropped         |

```mermaid
stateDiagram-v2
  direction LR
  [*] --> Open : order created with open lines
  Open --> InProgress : a line starts
  InProgress --> Completed : every line completed
  Open --> Cancelled : cancelled with a reason
  InProgress --> Cancelled : cancelled with a reason
  Completed --> Completed : line edit keeps status
  Cancelled --> Cancelled : line edit keeps status
  Completed --> Open : rejected, closed lines cannot be dropped
  Open --> [*]
  Completed --> [*]
  Cancelled --> [*]
```

### Order numbering

`order_sequences.next_number` is a per-company counter, locked before it is read inside the create transaction. Numbers are never reused on cancel or delete, and binned orders are ignored by the duplicate warning.

### Packing and challan records

Packing and challan records share `operation_records` with a `kind` of `packing` or `challan`.

| From   | To     | Trigger                         | Guard                                          |
| ------ | ------ | ------------------------------- | ---------------------------------------------- |
| live   | binned | `changeOperationDeletion`       | stock released and shared links revoked in it  |
| binned | live   | Recycle bin restore             | `history.restore` plus the register permission |
| live   | edited | save, with a reason when issued | revision matches                               |

A challan's printed shared link is part of the record's blast radius: binning revokes it in the same transaction, so a restore cannot revive a code that already left the office.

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

### Colour recipe versions

- Recipes are JSON in `colors.recipes`, and each recipe carries its own `version`.
- Versions come from `history_version_counters` under the `color_recipe` entity, so a removed recipe cannot replay its number when it returns.
- Every recipe edit appends a `history` row; the current array is the live view.

### PVC tube ledger

- `pvc_tube_items` holds the physical item; `pvc_tube_ledger` holds append-only issue and return entries.
- The balance is derived by summing the ledger, never stored twice.
- A write locks the tube item row through `lockItem`, then its ledger entries, so one item's balance cannot move under two savers.

### Masters

[masters.ts](src/server/modules/masters.ts) covers `company`, `party`, `quality`, `color` and `tare_item`.

| From | To        | Trigger                            | Guard                                                                                                                              |
| ---- | --------- | ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| none | live      | create                             | `masters.manage`, normalized fields                                                                                                |
| live | live      | edit with a real change            | record locked when editing, history appended                                                                                       |
| live | unchanged | save with no normalized difference | write skipped, current record returned                                                                                             |
| live | binned    | delete                             | **Open:** not implemented, because no master delete route exists; deletion behavior is still to decide in [backlog.md](backlog.md) |

Only `quality` has a duplicate-name rule today; see `SM-12` and `SM-D2`.

### Shared document links

`shared_document_links` is a bearer code with a revocation timestamp.

| From    | To      | Trigger            | Guard                                         |
| ------- | ------- | ------------------ | --------------------------------------------- |
| none    | active  | print or copy link | challan locked and live                       |
| active  | active  | print again        | the same code is returned, never a second one |
| active  | revoked | turn off link      | idempotent update                             |
| active  | revoked | challan binned     | revoked in the same transaction as the bin    |
| revoked | active  | not allowed        | a new code is the only way back               |

```mermaid
stateDiagram-v2
  direction LR
  [*] --> Active : print or copy creates the code
  Active --> Active : print again returns the same code
  Active --> Revoked : turn off link
  Active --> Revoked : challan binned, revoked in the same transaction
  Revoked --> [*]
```

### D1 diagnostics alerting

- `recordDiagnostic` in [diagnostics.ts](src/server/lib/diagnostics.ts) upserts one row per code and category and increments `occurrences`.
- `alert_at` and `alert_token` implement the bucket: a repeat inside the bucket updates the row without sending another message, and the token compare-and-set decides which caller owns the send.
- The bucket is one hour, stated once in the owner copy in [diagnostic-alert.ts](src/server/lib/diagnostic-alert.ts).
- `maintainDiagnostics` trims old rows on a schedule.

## Domain 5 - Shared client core, stores, safe saves, navigation and scanners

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

The hook in [use-operation-save.ts](src/main/ui/hooks/use-operation-save.ts) and the eight class safe-save controllers in `packages/app-core` (`job-send-create-save.ts`, `order-create-save.ts`, `raw-create-save.ts`, `raw-stock-save.ts`, `worker-arrival-save.ts`, `worker-responsibility-save.ts`, `worker-send-complete-save.ts`, `worker-settlement-save.ts`) share one contract.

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
- The identity token is the signed-in user, never a permission or role version, because a permission bump does not orphan a receipt.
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

- [draft-workspaces.ts](src/main/store/draft-workspaces.ts) holds in-progress packing, challan and recipe drafts. A draft is cleared on save, discard or sign-out.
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

### Scale reader lease pool and weight-scan lock

- `createScaleReaderPool` in [engine.ts](src/main/lib/scale-reading/engine.ts) keeps one warm worker. A lease increments `leases`, the last release retires the worker, and a broken worker moves the open lease to a fresh one.
- `createReadingLock` in [weight-scan.ts](src/main/ui/lib/weight-scan.ts) accepts a reading only after `LOCK_MIN_SPAN_MS` (300) of steady frames with no gap above `LOCK_MAX_GAP_MS` (1000).
- `SCAN_INTERVAL_MS` is 75 and `NO_READ_HELP_MS` is 4000. Those constants are stated once here; the dialog reads them from this lib.

### Device permissions

[device-permissions.ts](src/main/lib/device-permissions.ts) reads the native bridge once and caches one shared store. States are `prompt`, `granted`, `denied` and unsupported.

| From        | To          | Trigger                     | Guard             |
| ----------- | ----------- | --------------------------- | ----------------- |
| `prompt`    | `granted`   | native prompt accepted      | bridge present    |
| `prompt`    | `denied`    | native prompt refused       | bridge present    |
| `denied`    | `granted`   | granted in Android settings | re-read on resume |
| unsupported | unsupported | no bridge                   | Web, Desktop      |

### Chunk reload guard

[lazy-route.ts](src/main/lib/lazy-route.ts) reloads once per failed asset URL, so a deploy cannot leave a tab asking for a chunk that no longer exists. A reload that never replaces the document releases the flag after `RELOAD_RESET_MS` (5000), and an error with no asset URL falls back to one reload per tab session.

### Pointer drag and session hint

- [use-pointer-drag.ts](src/main/ui/hooks/use-pointer-drag.ts) runs idle, pressing, dragging, dropped. Pointer capture is released on every exit path.
- [session-hint.ts](src/main/ui/lib/session-hint.ts) remembers whether a cached profile existed, so a cold boot can decide whether the shell will mount before `bootstrap()` hydrates. The hint is cleared by the same `registerDataCache` hook that wipes the account caches, so a signed-out boot cannot promise the authed shell.

## Domain 6 - Native shells and stateful UI flows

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

### Auth, QR, update and weight-scan UI flows

- Auth page: form, then QR polling, then approved, then claimed. A 401 from a login flow means the attempt failed, not that the session died.
- QR approve panel: reads the derived `ownerProofReady` and offers approve only while the request is pending and unexpired.
- Update dialog: shown when `requiredMinVersion` is above the running build. Copy comes from `UPDATE_ACTION_COPY`, one line per host.
- Weight scan dialog: scanning, then locked, then applied. It uses the shared reading lock and never writes a weight it did not lock.

## Prioritized issues and grouped fixes

Ordered by impact: P0 High, then P1 Medium. There are no P2 findings. Each issue is closed in the current code and held by a named regression test.

### Status legend

- `Fixed` - the path described under Defect is no longer reachable, the code named under Guard now is the guard in the current tree, and the test named under Regression test fails if that guard is removed.
- `Tracked / Deferred` - a known gap that no rule or fix covers yet. These are listed under Deferred and tracked non-defect gaps at the end of this file.

Line numbers were re-checked against the current tree. Re-grep the quoted expression when a number drifts; the quoting is deliberate.

### Issue 1 (P0 High) - Worker arrival returned-stock release and QC invariants

#### SM-01 - Unmatching a matched portion kept its returned stock releasable

- Status: `Fixed`
- Defect: changing a portion from `matched` to `needs_matching` reversed the send balance but left the `returned` batch live and releasable, so the same yarn counted twice: once as an unmatched arrival and once as free stock.
- Evidence: `worker-arrival-update.ts` `const matched = output.matchingStatus === "matched"` and the stock update that followed it; `operation-stock.ts` availability query.
- Trace:
  1. An arrival is saved with one matched portion; a `returned` batch is created with its owner and weight.
  2. `applyWorkerArrivalBalances` adds the contribution to `worker_send_balances`.
  3. Staff unmatches the portion and saves with the same revision.
  4. The balances subtract the contribution, so the send shows the yarn as not returned.
  5. The batch keeps `stage = returned` and stays in the availability list, so it can be allocated.
- Invariant: a portion that owns no send may not keep releasable stock.
- Fix: an unmatched portion retires its batch in the same transaction and clears the portion's `batchId`, so a rematch creates a fresh batch. A batch with any allocation blocks unmatching with `stock_already_moved`, and availability requires `matching_status = matched`.
- Guard now: [worker-arrival-update.ts](src/server/modules/worker-arrival-update.ts) line 155 `const matched = output.matchingStatus === "matched"`, line 181 `throw new JobWorkError("stock_already_moved")`, line 182 `if (!matched) {` writes `deletedAt` on the batch, line 200 `batchId = null`. [operation-stock.ts](src/server/modules/operation-stock.ts) line 78 requires a matched portion in the chooser and line 275 rejects a saved record that still names an unmatched batch.
- Regression test: [worker-arrival-update.test.ts](src/server/modules/worker-arrival-update.test.ts) line 700 "unmatching a portion whose yarn has not moved retires its returned batch", line 728 "unmatching a portion already moved into packing is rejected", line 743 "rematching after an unmatch creates a fresh batch instead of reusing a retired one"; [operation-stock.test.ts](src/server/modules/operation-stock.test.ts) line 304 "a saved record keeps no returned batch whose portion is not matched yet, even without a change in quantity".

#### SM-02 - Failing QC on an allocated returned batch was accepted

- Status: `Fixed`
- Defect: the arrival update wrote `qcStatus` back with no block, and `operation-stock.ts` checked QC only for batches whose allocation grew, so a batch already held by a challan could be marked `failed` and keep its allocation.
- Evidence: `worker-arrival-update.ts` `qcStatus: output.qcStatus` write; `operation-stock.ts` `const returned = increasing.filter(...)`.
- Trace:
  1. A matched portion passes QC and its batch is allocated into a challan.
  2. Staff change QC to `failed` and save.
  3. The allocation check runs only for batches whose need grows, so the unchanged allocation is never re-checked.
  4. The batch stays allocated while QC says `failed`, and every later save that keeps the quantity also passes.
- Invariant: a `failed` returned batch may never be allocated.
- Fix: the arrival guard refuses a `failed` transition on a batch with `allocated_kg > 0`, and the stock check re-reads every returned batch the saved record still holds, not only the ones that grow. A batch retired by a zeroed portion keeps its `deletedAt` out of the way when the same save releases it, so binning a challan never wedges.
- Guard now: [worker-arrival-update.ts](src/server/modules/worker-arrival-update.ts) line 172 `batch.allocatedKg > 0 &&` with line 178 `output.qcStatus === "failed" && previous.qcStatus !== "failed"`, throwing at line 181. [operation-stock.ts](src/server/modules/operation-stock.ts) line 253 collects every returned batch the record keeps, line 266 requires `matching_status = matched`, line 275 throws `operation_stock_unavailable`; line 144 gates `row.deletedAt` on `consuming`, so releasing a zero-kilogram allocation on a retired batch still frees it.
- Regression test: [worker-arrival-update.test.ts](src/server/modules/worker-arrival-update.test.ts) line 760 "failing the quality check of a returned batch already moved into packing is rejected", line 775 "failing the quality check of an unmoved returned batch is recorded"; [operation-stock.test.ts](src/server/modules/operation-stock.test.ts) line 286 "a saved record keeps no returned batch whose quality check failed, even without a change in quantity", line 359 "binning a zero-kilogram portion frees it on a batch retired after the save".

#### SM-03 - Ordinary returns allowed after physical completion

- Status: `Fixed`
- Defect: the balance guard tested `closed_at` only, so a send marked physically complete while a missing case stayed open still accepted ordinary returns that were not recoveries, even though the UI said nothing remained there.
- Evidence: `worker-arrival-balances.ts` guard on `current?.closedAt`; closure derived in [worker-responsibility.ts](src/server/modules/worker-responsibility.ts) as `physicalCompleteAt !== null && !open`.
- Trace:
  1. A send has declared missing yarn and staff press Nothing remains there. `physical_complete_at` is set and the case stays open, so `closed_at` stays null.
  2. An ordinary arrival for the same send is saved.
  3. The guard sees `closed_at` null and accepts it.
  4. The send now has both a physical completion and a new ordinary return.
- Invariant: physical completion ends ordinary arrivals; only recoveries and corrections may add material afterwards.
- Fix: block a first ordinary return when either marker is set, using `introducesOrdinaryWorkerReturn` so an edit that adds no ordinary portion, a `recovered: true` portion and a correction all still pass.
- Guard now: [worker-arrival-balances.ts](src/server/modules/worker-arrival-balances.ts) line 93 `(current?.closedAt != null || current?.physicalCompleteAt != null)`, line 95 `introducesOrdinaryWorkerReturn(...)`, throwing `worker_send_closed` at line 101. The demo server keeps the same guard at [worker-arrivals.ts](scripts/demo/worker-arrivals.ts) line 258, over `introducesOrdinaryWorkerReturn` from [worker-arrival.ts](../../packages/shared/src/worker-arrival.ts) line 141.
- Regression test: [worker-arrivals.test.ts](src/server/modules/worker-arrivals.test.ts) line 782 "physical completion with missing cases still open rejects a new ordinary portion", line 807 "physical completion with missing cases still open accepts a recovered portion"; [worker-arrival-update.test.ts](src/server/modules/worker-arrival-update.test.ts) line 790 "physical completion without a closed send still blocks a newly matched portion", line 814 "physical completion without a closed send still accepts recovered yarn and corrections".

### Issue 2 (P0 High) - Client auth session lifecycle and revocation teardown

#### SM-04 - Logout could be resurrected by an in-flight bootstrap

- Status: `Fixed`
- Defect: `logout()` reset `lastReconcileAt` before awaiting `/auth/logout` while the store still read `authed`, so a foreground reconcile could start a higher-generation `bootstrap()` whose `/auth/me` answered 200 and restored `authed` after the teardown had set `guest` with no token.
- Evidence: [auth.ts](../../packages/app-core/src/store/auth.ts) `logout` at line 311, with `logoutFlight` at line 136 and the refusal at line 275 so a foreground reconcile cannot start while a sign-out is in flight.
- Trace:
  1. The owner taps sign out. The generation increments and the reconcile interval resets.
  2. Before `await api("/auth/logout")` resolves, the window fires a foreground return.
  3. `reconcileForeground` sees `authed` and a 0 interval, so it starts `bootstrap()` at a new generation.
  4. `/auth/me` still answers 200 because the server has not processed the logout yet.
  5. `applySession` sets `authed`; the teardown then sets `guest` and clears the token, leaving a store that claims a session it cannot send.
- Invariant: a sign-out generation must outlive every reconcile it cancels.
- Fix: one `logoutFlight` makes the teardown authoritative. `signOut` bumps `bootstrapGeneration` and `sessionGeneration` before the request leaves and again in the `finally` that lands `guest`, `reconcileForeground` returns while it runs, and a repeated tap joins the flight instead of starting a second teardown.
- Guard now: [auth.ts](../../packages/app-core/src/store/auth.ts) line 136 `let logoutFlight: Promise<void> | null = null`, line 138 `async function signOut(set)`, bumps at lines 141 and 142 and again at lines 157 and 158, line 275 `if (logoutFlight) return;` inside `reconcileForeground`, line 315 `if (logoutFlight) return logoutFlight;` inside `logout`.
- Regression test: [auth-state.test.ts](tests/unit/auth-state.test.ts) line 387 "a foreground reconcile during logout cannot resurrect the session", line 418 "a bootstrap that starts during logout cannot sign the user back in", line 442 "a second logout joins the sign-out already in flight".

#### SM-05 - Non-`/auth/me` 401s never tore the session down

- Status: `Fixed`
- Defect: `api()` had a 403 hook only, so a 401 from a session-scoped route left a zombie `authed` shell until the next foreground reconcile.
- Evidence: [api.ts](../../packages/app-core/src/api.ts) `setPermissionHandlers` took a forbidden callback and no unauthorized one, and `api()` classified 403 only.
- Trace:
  1. The server revokes the session, for example through owner revocation.
  2. The shell loads a register and gets 401.
  3. `classify` throws and the page shows an error toast.
  4. The store still says `authed`, so the header, caches and retry affordances stay live.
  5. Only a foreground return more than 60 seconds later fixes it.
- Invariant: a session-scoped 401 is session death; a login-flow 401 is only a failed attempt.
- Fix: classify 401s in one place and tear the session down before the caller sees the error. The handler carries the `sessionGeneration` its request started under and ignores an answer from a session that has already been replaced, so a late 401 cannot sign a fresh sign-in out.
- Guard now: [api.ts](../../packages/app-core/src/api.ts) line 62 `setPermissionHandlers` takes a fourth `unauthorized` callback at line 77 and a fifth `sessionContext` callback at line 78; line 101 `unauthorizedMeansSessionDeath` excludes `/auth/me` and `/auth/logout` at line 103 and the `LOGIN_FLOW_PATHS` list at line 88; the hook fires at line 289 on the fetch transport and line 321 on the IPC transport. [auth.ts](../../packages/app-core/src/store/auth.ts) line 453 `if (session !== sessionGeneration) return;` gates the teardown, and line 466 supplies `sessionGeneration` as the context.
- Regression test: [auth-state.test.ts](tests/unit/auth-state.test.ts) line 467 "a 401 from a business route ends the session and drops its caches", line 486 "Electron reports the same dead session through its IPC transport", line 532 "a 401 from the previous session cannot sign the new one out", line 592 "two parallel 401s tear the session down once", line 620 "a 401 while the session is still loading leaves the boot alone".

#### SM-06 - A validation throw stranded the store in `loading`

- Status: `Fixed`
- Defect: `applySession` incremented `bootstrapGeneration` before validating the payload, so an invalid payload cancelled the in-flight bootstrap and then threw, leaving `status: "loading"` with nothing running.
- Evidence: [auth.ts](../../packages/app-core/src/store/auth.ts) `applySession` moved the generation before `parseAuthUser`.
- Trace:
  1. Sign-in returns a payload with a malformed user or token.
  2. `applySession` bumps the generation, so any bootstrap in flight is now stale.
  3. `parseAuthUser` returns null or the token check fails, and the function throws.
  4. No caller sets a status, so the shell sits on the loading screen.
- Invariant: a generation bump commits the caller to setting a terminal status.
- Fix: validate first and move the generation only after validation passes, so a rejected payload leaves the in-flight bootstrap free to finish.
- Guard now: [auth.ts](../../packages/app-core/src/store/auth.ts) line 83 `applySession`, line 90 `parseAuthUser(payload.user)` with the token check on line 92, and the generation move at line 95.
- Regression test: [auth-state.test.ts](tests/unit/auth-state.test.ts) line 667 "an invalid session payload cannot cancel an in-flight bootstrap".

#### SM-07 - The cached-profile hint outlived logout

- Status: `Fixed`
- Defect: `session-hint.ts` latched `cachedProfile` on the first hit and nothing cleared it, so a signed-out browser still promised the authed shell on the next cold boot.
- Evidence: [session-hint.ts](src/main/ui/lib/session-hint.ts) exported `hasCachedSession` with a module-level latch and registered no cache clear.
- Trace:
  1. A signed-in boot reads the cached session and latches the hint.
  2. The person signs out. The session cache is cleared but the hint is not.
  3. The next cold boot reads the hint as true and renders the workspace shell.
  4. `bootstrap()` finds no token and flips to `guest`, so the shell flashes and then leaves.
- Invariant: any cache that promises an authed shell must die with the account caches.
- Fix: clear the hint in the same registry hook that wipes the register caches on logout, 401 and account switch.
- Guard now: [session-hint.ts](src/main/ui/lib/session-hint.ts) line 29 `registerDataCache(() => {` with line 30 `cachedProfile = false;`.
- Regression test: [auth-state.test.ts](tests/unit/auth-state.test.ts) line 684 "the boot-time session hint resets when the account caches are wiped", line 692 "logout clears the boot-time hint so a guest boots the guest shell".

### Issue 3 (P0 High) - Client safe-save intent orphaning

#### SM-08 - An identity token that includes the permission version orphaned the save

- Status: `Fixed`
- Defect: `perform()` compared `intent.account === registerAccountKey(user)`, and that key includes `permissionVersion` and the work-role version. A mid-flight permission bump therefore failed the comparison, and the early return skipped both the recovery panel and the unlock.
- Evidence: [use-operation-save.ts](src/main/ui/hooks/use-operation-save.ts) compared a register account key; [query.ts](src/main/lib/query.ts) `registerAccountKey` at line 5 still hashes id, permission version and work-role version for query keys, which is correct there and wrong here.
- Trace:
  1. Staff press Save and the intent is stored with the current account key.
  2. The write commits, or ends uncertain.
  3. The owner changes that person's role, so `permissionVersion` rises and a later page read applies it.
  4. `perform` reaches its success or recovery path, and `current()` now returns false, so it returns before `setRecovery`.
  5. `pending` stays non-null, `recovery` stays null and `locked` is false. The guard is released, so Save looks available, but `save()` returns immediately: the button is dead and the intent is lost on remount, so a retry writes a duplicate record.
  6. `check()` calls `perform` on the same intent, fails the same comparison, and the Check button is dead too.
- Invariant: the identity that decides whether a save may finish is the user, not the permission that authorises it. The server keys its receipt on user and operation id.
- Fix: compare user ids only. A different user drops the intent through `drop()`, which clears `pending`, `unresolvedWrite` and `recovery` together, so a live intent always has a visible recovery panel and the navigation guard is never released over an unresolved save. `unmount()` clears the busy flag while keeping `pending`, so a remount republishes the unresolved save instead of a stuck form.
- Guard now: [use-operation-save.ts](src/main/ui/hooks/use-operation-save.ts) line 37 `userId: string | null` on `SaveIntent`, line 66 `createOperationSaveController`, line 99 `function sameUser`, line 104 `function drop`, line 113 `if (!sameUser(intent.userId))`, line 211 `if (sameUser(pending.userId) && recovery) return;` with line 212 `drop(pending)`, line 239 `unmount()` clearing `busy` at line 246.
- Regression test: [use-operation-save.test.ts](src/main/ui/hooks/use-operation-save.test.ts) line 120 "a committed write clears the intent, unlocks the guard and reports the save", line 267 "signing out mid-write drops the intent instead of locking the guard", line 333 "a stale intent from another user never blocks this user's first save", line 357 "an unmount during an in-flight write cannot leave busy stuck after a remount", line 402 "a remount republishes the unresolved save instead of losing it".

### Issue 4 (P1 Medium) - Challan shared-link resurrection and order lifecycle guards

#### SM-09 - Binning a challan left its bearer link alive

- Status: `Fixed`
- Defect: binning a challan set `deleted_at` without revoking `shared_document_links`, so the public link 404d while binned, revoke answered 404 because the challan was binned, and a later restore silently brought the code back.
- Evidence: [operation-records.ts](src/server/modules/operation-records.ts) `changeOperationDeletion` deleted the record and left the link row untouched.
- Trace:
  1. A challan is printed, so an active code is created and handed to a party.
  2. Staff bin the challan. The record leaves the register and the public page 404s.
  3. Staff press Turn off link. `lockOperationChallan` excludes deleted rows, so the request answers 404.
  4. Someone restores the challan from the Recycle bin.
  5. The old code is active again, with no prompt and no reprint.
- Invariant: a bearer code may never become live again without a person asking for it.
- Fix: revoke active links in the same transaction as the bin, so a restore starts from `revoked` and a fresh print issues a new code.
- Guard now: [operation-records.ts](src/server/modules/operation-records.ts) line 1030 `if (edit && kind === "challan")` revokes in the same transaction, with the update at line 1035 and `isNull(sharedDocumentLinks.revokedAt)` at line 1040. [shared-documents.ts](src/server/modules/shared-documents.ts) line 131 `lockOperationChallan` still refuses a binned row, which is now harmless because no live link can exist for one.
- Regression test: [shared-documents.test.ts](src/server/modules/shared-documents.test.ts) line 551 "binning a challan turns its link off for good, so a restore issues a fresh code"; [operation-registers.test.ts](tests/api/operation-registers.test.ts) line 699 "deleting a challan retires its share link inside the same request".

#### SM-10 - Order status timestamp overwritten by a line-only change

- Status: `Fixed`
- Defect: `changeOrderStatus` wrote `statusChangedAt: now` unconditionally, so a line-level change that left `orders.status` alone still moved the order's status time.
- Evidence: `changeOrderStatus` set `statusChangedAt: now` beside the derived status.
- Trace:
  1. An order is `in_progress` with two lines.
  2. A status action completes one line, and the derived order status stays `in_progress`.
  3. The update writes `status_changed_at = now` anyway.
  4. Filters, aging and reports read a status change that never happened.
- Invariant: `status_changed_at` records a status transition, not any write.
- Fix: write the timestamp only when the derived status differs from the stored one, on both the status action and the plain edit.
- Guard now: [orders-actions.ts](src/server/modules/orders-actions.ts) line 386 `statusChangedAt: status !== row.status ? now : row.statusChangedAt` inside `changeOrderStatus`, and the same guard at line 289 inside `updateOrder`.
- Regression test: [orders.test.ts](src/server/modules/orders.test.ts) line 874 "a line change keeps the order status timestamp unless the order status moves".

#### SM-11 - Dropping closed lines reverted an order to `open`

- Status: `Fixed`
- Defect: `updateOrder` derived the next status from the submitted lines only, then deleted and re-inserted them, so omitting a `completed` or `cancelled` line let a finished order become `open` with no transition and no reason.
- Evidence: `updateOrder` called `deriveOrderStatus` on `nextLines` with no check against the stored lines.
- Trace:
  1. An order has one completed line and one open line.
  2. A client PUT sends only the open line.
  3. `nextLines` holds no completed line, so `deriveOrderStatus` returns `open`.
  4. The order is updated to `open` and the completed line is deleted with no reason.
  5. The completed work disappears from every report.
- Invariant: `completed` and `cancelled` are terminal for a line; only a status action may change them.
- Fix: reject an update that omits an existing closed line with 409 `invalid_order_transition`, before the next status is derived.
- Guard now: [orders-actions.ts](src/server/modules/orders-actions.ts) line 258 `throw new OrderError("invalid_order_transition", 409)` for a dropped closed line, with `deriveOrderStatus` at line 279 running only after it.
- Regression test: [orders.test.ts](src/server/modules/orders.test.ts) line 970 "an edit may drop an open line but never a completed or cancelled one", line 726 "update retains closed line status and accepts a renamed denier".

### Issue 5 (P1 Medium) - Quality master concurrency, worker ledger unknown weights and colour-program guards

#### SM-12 - Concurrent duplicate quality names

- Status: `Fixed`
- Defect: the duplicate check read all live qualities without a lock or a unique index, and `saveMaster` locks a record only when editing, so two creates on different staff accounts could both pass.
- Evidence: [masters.ts](src/server/modules/masters.ts) `checkMasterLinks` scanned `qualities` with no lock held.
- Trace:
  1. Two staff open New quality with names that normalise to the same key.
  2. Both transactions read the live list and find no match.
  3. Neither insert is serialized, so both commit.
  4. Two qualities now share one normalised name and every picker lists both.
- Invariant: a normalised quality name is unique among live qualities.
- Fix: serialize quality writes on one settings row with the insert-then-`for update` pattern, and take that lock before the duplicate scan and the write.
- Guard now: [masters.ts](src/server/modules/masters.ts) line 296 `const QUALITY_SAVE_LOCK_KEY = "lock:master:quality"`, line 305 `async function lockQualitySave`, called at line 422 before `checkMasterLinks` at line 423, which scans live names at line 354 and throws `master_name_taken` at line 363.
- Regression test: [masters.test.ts](src/server/modules/masters.test.ts) line 861 "a new quality takes the lock before scanning names and inserting", line 884 "a renamed quality takes the same lock before scanning names and updating"; [tidb.test.ts](src/server/db/tidb.test.ts) line 124 "failed history rolls back the master rather than returning a saved record" scripts the same lock statements.

#### SM-13 - Unweighed returns silently dropped from the quality ledger

- Status: `Fixed`
- Defect: the ledger skipped any return whose net kg is null, so its closing balance looked definite and overstated while Reconciliation counted the unknown.
- Evidence: the ledger filtered out `netKg === null` rows before summing.
- Trace:
  1. A worker returns 12 cones with no weighed kg.
  2. Reconciliation records an unknown return and keeps the balance open.
  3. The quality ledger skips the row and adds nothing to either side.
  4. `closingKg` reads as an exact number that is higher than the truth.
- Invariant: an unknown weight makes a balance unknown, never zero.
- Fix: keep the unknown return in the ledger and carry the count through to the closing figure, which reads `null` while any return on that quality is unweighed. Over-return is reported only when every return is weighed. Reconciliation, the demo server and the details panel read the same fields.
- Guard now: [worker-quality-ledger.ts](src/server/modules/worker-quality-ledger.ts) line 156 pushes the return with `netKg: null`; [worker-quality-ledger.ts](../../packages/shared/src/worker-quality-ledger.ts) line 23 `closingKg: number | null`, line 27 `unweighedReturnCount`, line 91 increments it per unweighed return, line 134 `overReturned: entry.unweighedReturnCount === 0 && closingGrams < 0`; the demo at [job-work.ts](scripts/demo/job-work.ts) line 1195 and the panel at [job-work-details.tsx](src/main/ui/components/job-work-details.tsx) line 68 `LedgerClosing`.
- Regression test: [worker-quality-ledger.test.ts](src/server/modules/worker-quality-ledger.test.ts) line 128 "counts an unweighed return portion and leaves closing unknown", line 167 "counts a lone portion by its arrival weight when the portion has none"; [wp3-jobwork.test.ts](../../packages/shared/src/wp3-jobwork.test.ts) line 61 "worker quality ledger supports Opening + Out - Returned = Closing with negative over-returns".

#### SM-14 - Colour program delete guard and party lock order

- Status: `Fixed`
- Defect: `deleteColourProgramEntry` lacked the `sendId !== null` guard that update has, and the write paths took party locks in pick order rather than ascending id, so two writes could deadlock.
- Evidence: `deleteColourProgramEntry` deleted a send-linked entry, and `tagEntryParties` locked parties in the order the picker sent them.
- Trace:
  1. Staff open a send-linked colour entry and delete it. With no guard the delete is accepted and a send loses its planned group.
  2. Separately, write A tags worker X then party Y, and write B tags party Y then worker X.
  3. Each holds one party row and waits for the other, so TiDB reports a deadlock.
- Invariant: writes take shared rows in one documented order, and a send owns its own planned group.
- Fix: apply the same `sendId` guard to delete, take the firm row first on all four write paths, and tag parties in ascending id order with duplicates merged.
- Guard now: [colour-program.ts](src/server/modules/colour-program.ts) line 606 `if (entry.sendId !== null) throw new JobWorkError("invalid_job_work")` in `deleteColourProgramEntry` at line 584, matching the update guard at line 481; `lockCompany` at line 86 is the first lock on every write, called at lines 364, 466, 522 and 591; `tagEntryParties` at line 131 iterates `[...tagsByPartyId.keys()].sort()` at line 146.
- Regression test: [colour-program.test.ts](tests/api/colour-program.test.ts) line 522 "refuses a send-linked entry without changing the database", line 463 "locks the company row before the entry on update", line 474 "locks the company row before the entry on delete", line 485 "locks picked parties in ascending id order whatever their role".

### Issue 6 (P1 Medium) - Staff-login OTP state-machine hardening

#### SM-15a - Repeat start answered 200 for a terminal request

- Status: `Fixed`
- Defect: a repeat start on a consumed, expired or exhausted request returned the stored request as if it were still usable, so a client could sit on a code that could never be claimed.
- Evidence: `startStaffLogin` returned the stored row whenever the claim secret matched, whatever its state.
- Trace:
  1. A code is consumed and a session is issued.
  2. A stale client retries start with the same request id and secret.
  3. The handler returns 200 with the old expiry.
  4. The client shows a code entry screen for a code that cannot succeed.
- Invariant: a terminal request is indistinguishable from a wrong secret.
- Fix: reject a terminal request with the generic `invalid_code` 400 answer, the same one a wrong claim secret gets, so eligibility stays indistinguishable.
- Guard now: [staff-login.ts](src/server/auth/staff-login.ts) line 119 tests `row.consumedAt || row.expiresAt <= nowIso || row.attempts >= STAFF_CODE_ATTEMPTS`, throwing `invalid_code` at line 123 with the 400 default from [errors.ts](src/server/auth/errors.ts) line 13.
- Regression test: [staff-login.test.ts](src/server/auth/staff-login.test.ts) line 189 `test.each` over consumed, expired and guess-exhausted: "repeating the start of a %s request is rejected instead of reported as issued".

#### SM-15b - Client-chosen request id could collide on insert

- Status: `Fixed`
- Defect: the insert used the client's `requestId` as the primary key with no duplicate-key handling, so a concurrent identical id produced a 500 instead of a clean conflict.
- Evidence: the insert ran outside a `try` that understood `isDuplicateKey`.
- Trace:
  1. A client retries start with the same request id from two tabs.
  2. Both transactions read no row.
  3. Both insert, and the second gets a duplicate key error.
  4. The route maps an unknown error to 500.
- Invariant: a client-chosen identifier may not turn a race into a server error.
- Fix: catch the duplicate key and answer in the same generic `invalid_code` 400 shape as a wrong secret.
- Guard now: [staff-login.ts](src/server/auth/staff-login.ts) line 168 `if (isDuplicateKey(error)) throw new AuthFlowError("invalid_code");`.
- Regression test: [staff-login.test.ts](src/server/auth/staff-login.test.ts) line 216 "a lost request-id race reports the generic failure instead of an unhandled error", asserting `{ code: "invalid_code", status: 400 }`.

#### SM-15c - Display-name edits invalidated live OTPs

- Status: `Fixed`
- Defect: `updateStaff` bumped `permissionVersion` on every save, so renaming a staff member invalidated a delivered code and hid it from the active-codes read.
- Evidence: `updateStaff` wrote `permissionVersion: nextVersion(target.permissionVersion)` unconditionally.
- Trace:
  1. Staff ask for a code, and the row is stamped with the current permission version.
  2. The owner fixes a spelling in the person's name and saves.
  3. `permissionVersion` rises.
  4. Claim compares the stamped version with the live one and refuses, and the active-codes read no longer lists it.
- Invariant: a version that authorises work may only move when permissions, role or status change.
- Fix: bump only when `status`, `phone`, `email`, `username` or `workRoleId` changes, and leave a rename alone. An unchanged full form keeps the version too.
- Guard now: [staff.ts](src/server/auth/staff.ts) line 259 `const accessChanged =` over those five fields, written at lines 286 to 288.
- Regression test: [staff.test.ts](src/server/auth/staff.test.ts) line 392 "a name-only edit keeps the permission version so live codes stay valid", line 413 "resaving an unchanged full form keeps the permission version", line 482 "clearing a stored email still advances permissions".

### Issue 7 (P1 Medium) - Native shells and work-tabs state integrity

#### SM-16 - Closing the WhatsApp tab wiped pending share folders

- Status: `Fixed`
- Defect: `closeWhatsAppTab` called `removeAllShareFiles` while keeping the signed-in guest alive, so a reopened tab still showed a queue whose files no longer existed and the attach step failed with ENOENT.
- Evidence: the close-tab path cleared every share folder, attached ones included.
- Trace:
  1. A share is prepared, PDFs are written, and the queue holds the folder.
  2. The person closes the WhatsApp tab and the guest survives.
  3. `removeAllShareFiles` deletes the queue folder and every `pendingDeletes` folder.
  4. The tab is reopened and the overlay still lists the file names from the surviving page.
  5. Attach looks for a missing path and fails.
- Invariant: the queue and the files it names are cleared together, or kept together.
- Fix: `closeWhatsAppTab` clears the queue with `replaceQueue(null)` and leaves attached folders to their `pendingDeletes` TTL timers, since the page stays loaded and a file already handed over may still be uploading. `removeAllShareFiles` runs only in a full `closeWhatsApp` teardown.
- Guard now: [window.ts](electron/whatsapp/window.ts) line 2107 `export function closeWhatsAppTab`, `replaceQueue(null)` at line 2120, `closeWhatsApp` at line 2136 calling `removeAllShareFiles()` at line 2189.
- Regression test: [whatsapp-share.test.ts](tests/unit/whatsapp-share.test.ts) line 1253 "closing the tab keeps a handed-over PDF but deletes the waiting share", line 1281 "closing the tab mid-attach aborts the handoff and keeps the earlier one".

#### SM-17 - Installer callback nullability and print view cleanup

- Status: `Fixed`
- Defect: `onUnknownSourcesReturn` declared `call: PluginCall`, so a settings return after process death crashed with an IllegalArgumentException instead of rejecting cleanly; `DocumentPrintPlugin` could also hold `printingView` after a render that never finished.
- Evidence: the installer callback took a non-null call and the print plugin settled its call only from `onPageFinished`.
- Trace:
  1. The installer opens the unknown-sources settings page with `startActivityForResult`.
  2. Android kills the process while that page is open.
  3. The person returns, and Capacitor dispatches the result with no stored call.
  4. A non-null Kotlin parameter throws, so the bridge logs a crash instead of a rejection.
  5. Separately, a print whose `onPageFinished` never fires keeps `printingView` set, so every later print is refused.
- Invariant: a bridge callback may always arrive without its call, and a view handle must die with its keep-alive.
- Fix: declare the call nullable, track the settings hand-off in its own `unknownSourcesOp` slot and release it on destroy, and settle a stale op with `stalled`. The print plugin settles `pendingCall` once and clears the view on a load error, a renderer crash and destroy.
- Guard now: [InstallerPlugin.kt](../android/android/app/src/main/kotlin/com/katariasyntex/bizapp/InstallerPlugin.kt) line 115 `private var unknownSourcesOp: PluginCall?`, line 497 `private fun onUnknownSourcesReturn(call: PluginCall?, result: ActivityResult)`, line 235 `releaseStaleOp`, line 253 `releaseUnknownSourcesOp`. [DocumentPrintPlugin.kt](../android/android/app/src/main/kotlin/com/katariasyntex/bizapp/DocumentPrintPlugin.kt) line 38 `private var pendingCall: PluginCall?`, line 116 `onReceivedError`, line 130 `onRenderProcessGone`, the single settle at line 146, line 165 `handleOnDestroy`.
- Regression test: [performance-contracts.test.ts](tests/unit/performance-contracts.test.ts) line 854 "SM-17 keeps the Android installer callback nullable and settles a print call once". It asserts these Kotlin source contracts: the nullable `onUnknownSourcesReturn(call: PluginCall?, result: ActivityResult)`, the `unknownSourcesOp` slot released by `releaseUnknownSourcesOp()` only from a null call, the `pendingCall` slot, the one `settle(` that clears the slot before it resolves, and the `onReceivedError`, `onRenderProcessGone` and `handleOnDestroy` overrides, alongside the Android release APK build.

#### SM-18 - Reconciled work tabs left the URL behind

- Status: `Fixed`
- Defect: `reconcile` recomputed `activeId` when a permission shrink removed the active tab but nothing navigated, so the store and the URL disagreed until the person clicked a tab.
- Evidence: `reconcile` returned nothing and the component had no navigation after it.
- Trace:
  1. A staff member has a challan tab active and loses `challans.manage`.
  2. Allowed paths shrink, `reconcile` drops the challan tab and activates another.
  3. The URL still points at the challan route, so a reload or back gesture returns to a page they may not use.
  4. The header shows the new active tab while the content is the removed one.
- Invariant: the active work tab and the URL always describe the same page.
- Fix: `reconcile` returns the surviving active href, or null when the active tab survived, and `useWorkTabs` replaces the route with it.
- Guard now: [work-tabs.ts](src/main/store/work-tabs.ts) line 33 `reconcile: (allowedPaths: string[]) => string | null`, implementation at line 127, `return kept ? null : (tabs[0]?.href ?? null)` at line 137; [work-tabs.tsx](src/main/ui/components/work-tabs.tsx) line 220 `const next = state.reconcile(allowedPaths);` with `navigate(next, { replace: true })` at line 226.
- Regression test: [work-tabs.test.ts](src/main/store/work-tabs.test.ts) line 124 "reconciliation names the page to show when it drops the active tab", line 140 "reconciliation leaves a surviving active tab alone and reports nothing".

### Bug priority summary

| Priority  | Issue   | Items                      | Machines                                                | Status  |
| --------- | ------- | -------------------------- | ------------------------------------------------------- | ------- |
| P0 High   | Issue 1 | SM-01, SM-02, SM-03        | Returned stock batch, QC condition, job send projection | `Fixed` |
| P0 High   | Issue 2 | SM-04, SM-05, SM-06, SM-07 | Client auth store, session validity, session hint       | `Fixed` |
| P0 High   | Issue 3 | SM-08                      | Safe save                                               | `Fixed` |
| P1 Medium | Issue 4 | SM-09, SM-10, SM-11        | Shared document link, order status                      | `Fixed` |
| P1 Medium | Issue 5 | SM-12, SM-13, SM-14        | Quality master, quality ledger, colour program          | `Fixed` |
| P1 Medium | Issue 6 | SM-15a, SM-15b, SM-15c     | Staff login OTP, staff account                          | `Fixed` |
| P1 Medium | Issue 7 | SM-16, SM-17, SM-18        | WhatsApp queue, Android installer, work tabs            | `Fixed` |

## Deferred and tracked non-defect gaps

These are recorded so the refresh pass does not rediscover them as new defects. None is a bug against the current rules; each carries the status `Tracked / Deferred`.

### SM-D1 - A purge date exists on non-raw entities while physical purge is disabled

- Status: `Tracked / Deferred`
- `purge_at` is computed for orders, packing, challans and colour recipes, but physical purge stays disabled until the history and rollout prerequisites pass, per the planned implementation table in [backlog.md](backlog.md) and the Recycle bin rule in [spec.md](spec.md#unreviewed-implementation-inventory).
- Only `purgeExpiredBin` deletes rows, and it handles raw entries with their batches.
- Owner: [backlog.md](backlog.md).

### SM-D2 - No duplicate-name rule for `company`, `party` or `tare_item`

- Status: `Tracked / Deferred`
- `quality` rejects a duplicate normalised name. The other three master kinds have no such check in `checkMasterLinks`, and [spec.md](spec.md#masters-and-change-history) states no rule for them yet.
- Treating a missing rule as a bug would invent intent, so it stays a gap until the rule is written.

### SM-D3 - Redyeing and recovery-case allocation are not implemented

- Status: `Tracked / Deferred`
- Redyeing passes, both full and partial and repeated, and manager allocation of recovered portions to open cases are specified but not built, per [backlog.md](backlog.md) and [spec.md](spec.md#qc-failed-yarn-and-redyeing).
- The recovery flag and case settlement exist; the allocation step between them does not.

## Verified-guarded concurrency summary

These properties were read and confirmed in the code. They are the reason most of the machines above hold under load.

| Property                                                    | Where                                                                                                                                 | Why it holds                                                                                  |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Operation reference writes are serialized per user          | `executeStockOperation` inside `businessTransaction`                                                                                  | the caller holds the `users` row lock for the whole transaction                               |
| Firm stock writes are serialized per firm                   | `companies` row lock in job work, worker arrival, send complete, operation registers, colour program, reconciliation and order create | one row, one order, first lock                                                                |
| Order edits serialize on the order                          | `lockedOrder`                                                                                                                         | revision compare-and-set under `for("update")`                                                |
| Raw receipt writes serialize on the receipt and its counter | `raw_entries` plus `history_version_counters`                                                                                         | the counter row is locked, then updated                                                       |
| Worker send completion never invents a projection           | `completeWorkerSend`                                                                                                                  | a missing projection throws `job_work_conflict`                                               |
| TOTP replay is blocked                                      | `consumeOwnerTotp`                                                                                                                    | compare-and-set on `(encrypted_secret, last_counter)`                                         |
| QR approve and claim are single-winner                      | [qr-login.ts](src/server/auth/qr-login.ts)                                                                                            | compare-and-set on `status` and `claimed_at`                                                  |
| Challan series buckets cannot disagree                      | `operation_sequences` plus `operation_series_settings`                                                                                | both derive from the same `financialYearKey`                                                  |
| Bin purge cannot drop protected rows                        | `purgeExpiredBin`                                                                                                                     | the entry and its evidence are re-locked and expiry is rechecked per row                      |
| History counters cannot replay a version                    | `allocateRecordVersion`                                                                                                               | the counter is locked before the read, then updated in the same transaction                   |
| Quality creates queue behind one row                        | `lockQualitySave`                                                                                                                     | insert-then-`for update` on `lock:master:quality`                                             |
| Desktop state writes cannot interleave                      | `saveDesktopState`                                                                                                                    | one promise chain, `.tmp` then rename                                                         |
| Android plugin work is single-flight per call               | `InstallerPlugin.claimOp`                                                                                                             | a `@Synchronized` slot, released on destroy                                                   |
| Android token reads never block the UI thread               | `SecureTokenPlugin`                                                                                                                   | disk and crypto work stay off the main thread                                                 |
| Client saves never queue two intents                        | `useOperationSave` (implicit: `busy` and `recovery`); eight class safe-save controllers (explicit `intent` slot)                      | a second `save()` returns while a save or recovery is live; other-user or orphan intents drop |
| A stale bootstrap cannot win                                | `bootstrapGeneration`                                                                                                                 | every late answer compares its generation                                                     |
| A sign-out cannot be reconciled back                        | `logoutFlight`                                                                                                                        | both generations move before the request leaves and again before `guest`                      |
| A dead session is torn down by the session that sent it     | 401 handler keyed on `sessionGeneration`                                                                                              | `applySession` and `signOut` move that generation                                             |
| Returned stock is releasable only while matched and QC-good | `applyOperationStock` returned check                                                                                                  | every save re-reads each returned batch the record still keeps                                |
| Work-tab reconciliation moves the URL with the store        | `reconcile` returns the surviving href                                                                                                | the component replaces the route before the next paint                                        |
