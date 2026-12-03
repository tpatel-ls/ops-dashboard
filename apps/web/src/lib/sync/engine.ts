'use client';

import { getDb } from '@ops-dashboard/core';
import type { Syncable } from '@ops-dashboard/core';
import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/utils/supabase/client';
import { setSyncStatus } from './status';
import {
  DEXIE_TABLES,
  SYNC_TABLES,
  fromRow,
  hasValidSyncMetadata,
  isSyncedTable,
  toRow,
  type DexieTableName,
} from './mapping';
import { advanceSyncCursor, createSyncCursorCache, overlappedCursor, SYNC_EPOCH } from './cursors';
import { shouldAcceptRemote } from './conflicts';
import { visitPullPages } from './pagination';
import {
  canDrainOutboxTable,
  nextRecordedAttempt,
  outboundRecordPayload,
  samePayload,
} from './outbox';
import { createSingleFlightQueue } from './single-flight';
import { readLocalStorage, removeLocalStorage, writeLocalStorage } from '../browser-storage';

// JSON map per user: dbTable -> max updated_at pulled. The key used to be one
// device-wide `ops.sync.cursors`, so after signing in as someone else the pull
// resumed from the previous user's cursors and skipped every older row of the
// new account. That legacy key is removed rather than migrated: it cannot say
// whose cursors it holds, and dropping it only costs one full, idempotent pull.
const CURSORS_KEY_PREFIX = 'ops.sync.cursors.';
const LEGACY_CURSORS_KEY = 'ops.sync.cursors';
const MAX_ATTEMPTS = 12;
const DRAIN_BATCH = 100;
const BACKFILL_CHUNK = 200;
const SAFETY_INTERVAL_MS = 20_000;
const KICK_DEBOUNCE_MS = 300;
// Re-query a small window behind each table's cursor so a row written by a
// slightly clock-behind device isn't permanently skipped. mergeInbound is
// idempotent, so the overlap is harmless.
const PULL_OVERLAP_MS = 120_000;
const PULL_PAGE_SIZE = 1_000;

// `generation` is bumped on every start/stop so an in-flight startSync that is
// superseded (user toggled off, signed out, restarted) bails before installing
// its realtime channel / listeners / timers.
let generation = 0;
let channel: RealtimeChannel | null = null;
let safetyTimer: number | null = null;
let kickTimer: number | null = null;
let draining = false;
let authSub: { unsubscribe: () => void } | null = null;
// The user the running sync belongs to; null while sync is not running.
let syncingUserId: string | null = null;
// Whether the latest startup pull or cycle reached the server. Realtime
// connecting on its own says nothing about that.
let lastSyncFailed = false;
// The user whose sync `lastSyncedAt` describes. Unlike `syncingUserId` it
// survives a stop, so turning sync off and on keeps the time.
let lastSyncedUserId: string | null = null;
// In-memory high-water marks per user, so a failed storage write cannot move a
// cursor backwards within the session.
const cursorCaches = new Map<string, ReturnType<typeof createSyncCursorCache>>();

function db() {
  return getDb();
}

/** Apply a remote row locally only when it is strictly newer (skips echoes). */
async function mergeInbound(table: DexieTableName, row: Record<string, unknown>): Promise<void> {
  const rec = fromRow(row);
  if (!hasValidSyncMetadata(rec)) return;
  const database = db();
  const localTable = database.table(table);
  // Realtime callbacks can overlap for the same record. Keep the winner check
  // and direct Dexie write in one transaction so an older callback cannot
  // overwrite a newer callback after both read the same local version.
  await database.transaction('rw', localTable, async () => {
    const local = (await localTable.get(rec.id)) as Syncable | undefined;
    if (!shouldAcceptRemote(local, rec)) return;
    // Direct write, not a mutation helper, so inbound merges never enqueue an
    // outbound operation and loop back to the server.
    await localTable.put(rec);
  });
}

/**
 * Refresh the pending-edit count. A failed IndexedDB read keeps the last count:
 * startup awaited this before installing the auth listener, the online and
 * kick listeners, and the safety timer, so one failed count left sync with no
 * further cycles until the app was reloaded.
 */
async function updatePending(): Promise<void> {
  try {
    const pending = await db().syncOps.count();
    setSyncStatus({ pending });
  } catch {
    // The next drain or cycle counts again.
  }
}

// ---- Push (outbox -> Supabase) --------------------------------------------

/**
 * Push queued operations. Resolves `false` when any push failed: Supabase
 * reports a failed request (offline included) as `error` instead of throwing,
 * so the caller cannot tell otherwise.
 */
async function drainOutbox(supabase: SupabaseClient, userId: string): Promise<boolean> {
  if (draining) return true; // the drain already running reports its own failures
  draining = true;
  const failedTables = new Set<string>();
  try {
    // A table that fails once this drain is skipped for the rest of the drain
    // (preserves per-table op ordering) WITHOUT blocking other tables. This
    // keeps e.g. a table whose prod migration is not applied yet from wedging
    // the whole outbox; its ops just retry next cycle.
    let more = true;
    while (more) {
      const ops = await db()
        .syncOps.orderBy('createdAt')
        .filter((op) => canDrainOutboxTable(op.table, failedTables))
        .limit(DRAIN_BATCH)
        .toArray();
      if (!ops.length) break;
      more = ops.length === DRAIN_BATCH;
      let progressed = false;

      for (const op of ops) {
        if (!isSyncedTable(op.table)) {
          await db().syncOps.delete(op.id);
          progressed = true;
          continue;
        }
        if (failedTables.has(op.table)) continue;
        const dbTable = SYNC_TABLES[op.table];
        const payload = outboundRecordPayload(op.payload);
        if (!payload) {
          await db().syncOps.delete(op.id);
          progressed = true;
          continue;
        }
        const row = toRow(payload, userId);
        // Both 'put' and 'delete' upsert the record; a delete is a tombstone
        // (deletedAt set). The DB version-guard trigger prevents clobbering a
        // newer remote, so a stale push is a harmless no-op.
        const { error } = await supabase.from(dbTable).upsert(row);
        if (error) {
          const attempts = nextRecordedAttempt(op.attempts, MAX_ATTEMPTS);
          // Keep the operation queued until it succeeds. Dropping it after a
          // retry limit would silently strand the local change on this device.
          await db().syncOps.update(op.id, { attempts, lastError: error.message });
          // Back off on this table only; others keep draining this cycle.
          failedTables.add(op.table);
          continue;
        }
        await removePushedOp(op.id, op.payload);
        progressed = true;
      }

      // Head of the queue is entirely failed/skipped ops: stop so we do not
      // hot-loop re-reading the same batch; the next cycle retries them.
      if (!progressed) break;
    }
  } finally {
    draining = false;
    await updatePending();
  }
  return failedTables.size === 0;
}

/**
 * Drop an op after its push succeeded, unless it changed meanwhile.
 * `enqueueOp` folds a new edit of a record into that record's queued op, so an
 * edit made while the push was in flight lands in the same op. Deleting by id
 * then discarded the newer payload, and the server kept the older version
 * until the record was edited again.
 */
async function removePushedOp(id: string, pushedPayload: unknown): Promise<void> {
  const database = db();
  await database.transaction('rw', database.syncOps, async () => {
    const current = await database.syncOps.get(id);
    if (current && samePayload(current.payload, pushedPayload)) {
      await database.syncOps.delete(id);
    }
  });
}

// ---- Pull (Supabase -> local) ---------------------------------------------

function cursorCacheFor(userId: string) {
  let cache = cursorCaches.get(userId);
  if (!cache) {
    cache = createSyncCursorCache();
    cursorCaches.set(userId, cache);
  }
  return cache;
}

function readCursors(userId: string): Record<string, string> {
  removeLocalStorage(LEGACY_CURSORS_KEY);
  return cursorCacheFor(userId).read(readLocalStorage(CURSORS_KEY_PREFIX + userId));
}

function writeCursors(userId: string, cursors: Record<string, string>): void {
  writeLocalStorage(CURSORS_KEY_PREFIX + userId, cursorCacheFor(userId).store(cursors));
}

/**
 * Catch-up pull. Each table keeps its OWN cursor and only advances it on a
 * successful fetch of that table - a transient error on one table never moves
 * another table's cursor past unread rows.
 *
 * Resolves `false` when any table could not be fetched, so the caller does not
 * report a sync that did not happen.
 */
async function pull(supabase: SupabaseClient, userId: string): Promise<boolean> {
  const cursors = readCursors(userId);
  let changed = false;
  let complete = true;

  for (const table of DEXIE_TABLES) {
    const dbTable = SYNC_TABLES[table];
    const cursor = cursors[dbTable] ?? SYNC_EPOCH;
    const since = overlappedCursor(cursor, PULL_OVERLAP_MS);

    let maxSeen = cursor;
    const pulled = await visitPullPages(
      async ({ from, to }) => {
        const { data, error } = await supabase
          .from(dbTable)
          .select('*')
          .gte('updated_at', since)
          .order('updated_at', { ascending: true })
          .order('id', { ascending: true })
          .range(from, to);
        return error || !data ? null : (data as Array<Record<string, unknown>>);
      },
      async (row) => {
        await mergeInbound(table, row);
        maxSeen = advanceSyncCursor(maxSeen, row.updated_at);
      },
      PULL_PAGE_SIZE,
    );
    if (!pulled) {
      complete = false;
      continue; // leave THIS table's cursor untouched so the full pull retries
    }
    if (maxSeen !== cursor) {
      cursors[dbTable] = maxSeen;
      changed = true;
    }
  }

  if (changed) writeCursors(userId, cursors);
  return complete;
}

// ---- Backfill (one-time full push of pre-existing local data) --------------

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

/**
 * Push every local row once. Resolves `false` on failure instead of throwing:
 * a backfill that keeps failing (say a table whose server migration is not
 * applied yet) used to abort the whole cycle before its push and pull, so
 * nothing synced at all until the backfill succeeded.
 *
 * Each table is marked done on its own. Stopping at the first failing table
 * left every table after it un-uploaded, and re-sent every table before it on
 * each retry.
 */
async function backfillIfNeeded(supabase: SupabaseClient, userId: string): Promise<boolean> {
  const key = `ops.sync.backfilled.${userId}`;
  if (readLocalStorage(key) === '1') return true;

  let complete = true;
  for (const table of DEXIE_TABLES) {
    const dbTable = SYNC_TABLES[table];
    const tableKey = `${key}.${dbTable}`;
    if (readLocalStorage(tableKey) === '1') continue;
    if (!(await backfillTable(supabase, userId, table))) {
      complete = false; // leave the flag unset so a later cycle retries
      continue;
    }
    writeLocalStorage(tableKey, '1');
  }
  if (!complete) return false;
  writeLocalStorage(key, '1');
  for (const table of DEXIE_TABLES) removeLocalStorage(`${key}.${SYNC_TABLES[table]}`);
  return true;
}

async function backfillTable(
  supabase: SupabaseClient,
  userId: string,
  table: DexieTableName,
): Promise<boolean> {
  const rows = (await db().table(table).toArray()) as Array<Record<string, unknown>>;
  for (const batch of chunk(rows, BACKFILL_CHUNK)) {
    const mapped = batch.map((r) => toRow(r, userId));
    const { error } = await supabase.from(SYNC_TABLES[table]).upsert(mapped);
    if (error) return false;
  }
  return true;
}

// ---- Realtime --------------------------------------------------------------

function subscribeRealtime(supabase: SupabaseClient): void {
  if (channel) return; // never double-subscribe
  channel = supabase.channel('ops-sync');
  for (const table of DEXIE_TABLES) {
    channel.on(
      'postgres_changes',
      { event: '*', schema: 'public', table: SYNC_TABLES[table] },
      (payload) => {
        const row = (payload.new ?? payload.old) as Record<string, unknown> | undefined;
        // A failed local write (storage full, a blocked upgrade) used to be an
        // unhandled rejection that dropped the change until the next safety
        // cycle. Realtime never moves the pull cursor, so a prompt cycle
        // re-fetches the row and reports a failure that persists.
        if (row && row.id) mergeInbound(table, row).catch(scheduleKick);
      },
    );
  }
  channel.subscribe((status) => {
    // A failed initial pull already said "Sync needs attention". Realtime
    // connecting a moment later used to replace that with "Synced" while the
    // pull had never landed; the next successful cycle reports live instead.
    if (status === 'SUBSCRIBED') {
      if (!lastSyncFailed) setSyncStatus({ state: 'live', error: null });
    } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT')
      setSyncStatus({ state: 'error', error: 'realtime' });
    else if (status === 'CLOSED') setSyncStatus({ state: 'offline' });
  });
}

// ---- Lifecycle -------------------------------------------------------------

function ensureAuthListener(supabase: SupabaseClient): void {
  if (authSub) return;
  const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
    if (event === 'TOKEN_REFRESHED' && s) supabase.realtime.setAuth(s.access_token);
    // supabase-js re-emits SIGNED_IN for the current session every time the
    // tab becomes visible again. Restarting then flashed "Device only", tore
    // down realtime, and re-pulled every table on each tab switch, so only a
    // sign-in that changes who is syncing restarts.
    if (event === 'SIGNED_IN' && s?.user.id !== syncingUserId) void restartSync();
    if (event === 'SIGNED_OUT') void pauseSignedOut();
  });
  authSub = sub.subscription;
}

function scheduleKick(): void {
  if (kickTimer !== null) return;
  kickTimer = window.setTimeout(() => {
    kickTimer = null;
    void cycle();
  }, KICK_DEBOUNCE_MS);
}

/** One push+pull pass using a fresh authenticated client. */
async function runCycle(): Promise<void> {
  const myGen = generation;
  const supabase = createClient();
  if (!supabase) return;
  const { data } = await supabase.auth.getSession();
  const session = data.session;
  if (myGen !== generation) return; // superseded by a stop/restart mid-cycle
  if (!session) {
    setSyncStatus({ state: 'signed-out' });
    return;
  }
  try {
    // A failed backfill at startup used to wait for the next app load, so data
    // written before sync was turned on stayed off the server until a reload.
    // Once it has succeeded this is a single storage read.
    const backfilled = await backfillIfNeeded(supabase, session.user.id);
    const pushed = await drainOutbox(supabase, session.user.id);
    const pulled = await pull(supabase, session.user.id);
    if (myGen !== generation) return;
    // Every failed request comes back as `error` rather than a throw, so
    // without this an offline cycle still read "Synced" with a fresh time.
    if (!backfilled || !pushed || !pulled) throw new Error('sync cycle incomplete');
    lastSyncFailed = false;
    setSyncStatus({ state: 'live', error: null, lastSyncedAt: new Date().toISOString() });
  } catch {
    if (myGen !== generation) return;
    lastSyncFailed = true;
    setSyncStatus({ state: navigator.onLine ? 'error' : 'offline' });
  }
}

const cycleQueue = createSingleFlightQueue(runCycle);

function cycle(): Promise<void> {
  return cycleQueue.run();
}

function onKickEvent(): void {
  scheduleKick();
}
function onOnline(): void {
  void cycle();
}

/** Tear down every installed resource. Idempotent. */
async function teardown({ keepAuthListener = false } = {}): Promise<void> {
  syncingUserId = null;
  cycleQueue.clearPending();
  if (typeof window !== 'undefined') {
    window.removeEventListener('ops:sync-kick', onKickEvent);
    window.removeEventListener('online', onOnline);
  }
  if (safetyTimer !== null) {
    clearInterval(safetyTimer);
    safetyTimer = null;
  }
  if (kickTimer !== null) {
    clearTimeout(kickTimer);
    kickTimer = null;
  }
  if (channel) {
    try {
      await createClient()?.removeChannel(channel);
    } catch {
      /* ignore */
    }
    channel = null;
  }
  if (authSub && !keepAuthListener) {
    authSub.unsubscribe();
    authSub = null;
  }
}

export async function startSync(): Promise<void> {
  if (typeof window === 'undefined') return;
  // Each call gets a fresh generation; a stop/restart bumps it and makes this
  // run bail before installing anything.
  const myGen = ++generation;
  await teardown();
  if (myGen !== generation) return;

  const supabase = createClient();
  if (!supabase) {
    setSyncStatus({ state: 'unconfigured' });
    return;
  }

  const { data } = await supabase.auth.getSession();
  if (myGen !== generation) return;
  const session = data.session;
  if (!session) {
    setSyncStatus({ state: 'signed-out' });
    ensureAuthListener(supabase); // restart when the user signs in later
    return;
  }

  const userId = session.user.id;
  // Settings shows lastSyncedAt. After signing in as someone else it described
  // the previous account until the new one finished its first sync.
  if (userId !== lastSyncedUserId) setSyncStatus({ lastSyncedAt: null });
  lastSyncedUserId = userId;
  setSyncStatus({ state: 'connecting', error: null });
  syncingUserId = userId;
  supabase.realtime.setAuth(session.access_token); // realtime authorization

  try {
    const backfilled = await backfillIfNeeded(supabase, userId);
    if (myGen !== generation) return;
    const pulled = await pull(supabase, userId);
    if (myGen !== generation) return;
    if (!backfilled || !pulled) throw new Error('initial sync incomplete');
    lastSyncFailed = false;
    setSyncStatus({ lastSyncedAt: new Date().toISOString() });
  } catch {
    if (myGen !== generation) return;
    lastSyncFailed = true;
    setSyncStatus({ state: navigator.onLine ? 'error' : 'offline' });
  }

  if (myGen !== generation) return; // a stop landed during startup - do not go live

  // Realtime's SUBSCRIBED callback drives the 'live' state from here.
  subscribeRealtime(supabase);
  // Edits queued while offline or signed out push here. Realtime has usually
  // reported "Synced" by the time this fails, so say the push did not land
  // instead of waiting up to a safety interval for the next cycle.
  void drainOutbox(supabase, userId)
    .catch(() => false)
    .then((pushed) => {
      if (pushed || myGen !== generation) return;
      lastSyncFailed = true;
      setSyncStatus({ state: navigator.onLine ? 'error' : 'offline' });
    });
  await updatePending();
  ensureAuthListener(supabase);

  window.addEventListener('ops:sync-kick', onKickEvent);
  window.addEventListener('online', onOnline);
  safetyTimer = window.setInterval(() => void cycle(), SAFETY_INTERVAL_MS);
}

export async function stopSync(): Promise<void> {
  generation++; // invalidate any in-flight startSync
  await teardown();
  setSyncStatus({ state: 'off' });
}

/**
 * The session ended while sync stayed enabled: the refresh token expired or
 * another tab signed out. Stop syncing but keep listening for auth, so the
 * next sign-in resumes sync, and say sign-in is needed. Calling `stopSync`
 * here showed "Device only" with the toggle still on and dropped the auth
 * listener, so signing back in never restarted sync until a reload.
 */
async function pauseSignedOut(): Promise<void> {
  generation++; // invalidate any in-flight startSync or cycle
  await teardown({ keepAuthListener: true });
  setSyncStatus({ state: 'signed-out' });
}

async function restartSync(): Promise<void> {
  await stopSync();
  await startSync();
}
