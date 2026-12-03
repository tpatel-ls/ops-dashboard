# Sync

Sync is optional and disabled by default. When enabled, the browser keeps the
local Dexie database as the immediate source of truth and uses Supabase to move
changes between signed-in devices.

## Record metadata

Each synchronized record includes:

- `version`: a non-negative logical version incremented on local mutations
- `deviceId`: a stable identifier for the browser profile
- `updatedAt`: an ISO timestamp for ordering equal versions
- `deletedAt`: an optional soft-delete timestamp

## Local mutations and outbox

Mutation helpers write the record to Dexie, then coalesce an operation into the
`syncOps` outbox even while sync is paused. This preserves local edits for the
next time the device enables sync. The sync engine drains operations in creation
order. A failed table is deferred for the rest of that drain so other tables can
continue, and failed operations remain queued for a later retry. A pushed
operation is removed only if it still holds the payload that was pushed: an edit
made while the push was in flight is coalesced into the same operation and goes
out on the next cycle.

Deletes are synchronized as tombstones rather than hard deletes.

## Startup and recurring cycles

On startup, the engine:

1. Verifies Supabase configuration and the current session.
2. Backfills existing local records once per signed-in user. Each table is
   marked done on its own, so a table that fails does not hold back the others.
3. Pulls every synchronized table from its saved cursor.
4. Opens Supabase Realtime subscriptions.
5. Drains the local outbox.

After startup, an online event, a local mutation, or the 20-second safety timer
starts a cycle. Each cycle retries any table the backfill has not finished,
pushes the outbox, and then performs a catch-up pull. A backfill that keeps
failing is reported as a sync error but never stops the push or the pull.
A Realtime row that cannot be written locally starts a prompt cycle, whose pull
fetches it again. Pulls are paginated and keep a separate cursor for every
table and signed-in user, so signing in as a different account pulls that
account from the beginning. A two-minute overlap protects against modest clock skew and makes
replayed rows harmless.

## Conflict resolution

Records use whole-record last-write-wins resolution:

1. A valid higher `version` wins.
2. At equal versions, a valid later `updatedAt` wins.
3. At an exact metadata tie, a tombstone wins over a live record.
4. Remaining ties use `deviceId`, then canonical record content, so every device
   makes the same choice.

The Postgres sync guard rejects older updates. Incoming Realtime and catch-up
rows use the same client-side winner selection before writing to Dexie.

## Status in Settings

While sync is enabled and Supabase is configured, Settings shows the engine's
state as a status pill. (With the Supabase environment variables missing it
shows a setup warning instead.)

| Label                | Meaning                                                        |
| -------------------- | -------------------------------------------------------------- |
| Sign in to sync      | Sync is on but there is no session.                            |
| Connecting           | Startup is running its backfill and first pull.                |
| Synced               | The last startup or cycle pushed and pulled successfully.      |
| Offline              | A push or pull failed with no network, or Realtime closed.     |
| Sync needs attention | A push, pull, backfill, or the Realtime channel failed online. |

A badge counts operations still queued in the outbox. Beside the pill,
"Last synced 5 minutes ago" gives the time of the last successful startup pull
or cycle. It is not stamped by a cycle that failed, and it is cleared when a
different user signs in, so it always describes the signed-in account.

## Storage and failure behavior

- Network or provider failure leaves operations queued and reports an offline or
  error state without blocking local work.
- Missing authentication reports a signed-out state and restarts sync after sign-in.
- Browser storage failures fall back safely, but persistent cursor and backfill
  markers normally use local storage.
- A row the database rejects outright, such as a null in a `not null` column,
  is never dropped from the outbox. Because a failed table is deferred for the
  rest of each drain and its oldest operation is retried first, that one row
  holds back every later write to the same table on the device until the record
  is edited into a valid shape. Writers must therefore store values the
  migrations accept: a blank whiteboard, for example, stores its document as
  `{}` rather than `null`.
- A per-table pull cursor advances only after every page for that table succeeds.
- Stopping or restarting sync invalidates in-flight startup work before new
  listeners, timers, or channels are installed.
