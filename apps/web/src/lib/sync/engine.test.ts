// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSyncStatus } from './status';

type AuthCallback = (event: string, session: unknown) => void;

const fake = vi.hoisted(() => {
  const session = { user: { id: 'user-1' }, access_token: 'token' };
  const state = {
    session: session as typeof session | null,
    listeners: new Set<AuthCallback>(),
    channels: 0,
    // Supabase reports a failed request (offline included) as `error`, not a throw.
    pullError: null as { message: string } | null,
    // The outbox, keyed by op id, plus a hook that runs during a push.
    ops: new Map<string, { id: string; table: string; createdAt: string; payload: unknown }>(),
    pushed: [] as unknown[],
    duringPush: null as (() => void) | null,
    pushError: null as { message: string } | null,
    // Fails only the bulk upserts of the one-time backfill.
    backfillError: null as { message: string } | null,
    // The server tables each backfill upsert went to, and one table that fails.
    backfilledTables: [] as string[],
    backfillFailTable: null as string | null,
    // Rows already in every local table before sync was first turned on.
    localRows: [] as Array<Record<string, unknown>>,
    // Realtime change handlers, the pull requests made, and a local write failure.
    realtimeHandlers: [] as Array<(payload: { new?: unknown; old?: unknown }) => void>,
    pulls: 0,
    localWriteError: null as Error | null,
    // Rows the server returns per table, and the `updated_at` floor of each pull.
    pullRows: {} as Record<string, Array<Record<string, unknown>>>,
    pullSince: [] as Array<{ table: string; since: string }>,
    // Counting the outbox fails, as an IndexedDB read can.
    countError: null as Error | null,
  };
  const emptyQuery = {
    select: () => emptyQuery,
    gte: () => emptyQuery,
    order: () => emptyQuery,
    range: async () => {
      state.pulls += 1;
      return state.pullError ? { data: null, error: state.pullError } : { data: [], error: null };
    },
    upsert: async (row: unknown, table?: string) => {
      state.pushed.push(row);
      if (Array.isArray(row) && table) {
        if (table === state.backfillFailTable) return { error: { message: 'relation missing' } };
        state.backfilledTables.push(table);
      }
      const hook = state.duringPush;
      state.duringPush = null;
      hook?.();
      if (Array.isArray(row) && state.backfillError) return { error: state.backfillError };
      return { error: state.pushError };
    },
  };
  const client = {
    auth: {
      getSession: async () => ({ data: { session: state.session } }),
      onAuthStateChange: (callback: AuthCallback) => {
        state.listeners.add(callback);
        return {
          data: { subscription: { unsubscribe: () => state.listeners.delete(callback) } },
        };
      },
    },
    realtime: { setAuth: () => {} },
    from: (table: string) => {
      const query = {
        ...emptyQuery,
        select: () => query,
        order: () => query,
        gte: (_column: string, since: string) => {
          state.pullSince.push({ table, since });
          return query;
        },
        range: async (from: number) => {
          const result = await emptyQuery.range();
          if (result.error || from > 0) return result;
          return { data: state.pullRows[table] ?? [], error: null };
        },
        upsert: (row: unknown) => emptyQuery.upsert(row, table),
      };
      return query;
    },
    channel: () => {
      state.channels += 1;
      const channel = {
        on: (_type: string, _filter: unknown, handler: (payload: object) => void) => {
          state.realtimeHandlers.push(handler);
          return channel;
        },
        subscribe: (callback?: (status: string) => void) => {
          callback?.('SUBSCRIBED');
          return channel;
        },
      };
      return channel;
    },
    removeChannel: async () => {},
  };
  return { session, state, client };
});

vi.mock('@/utils/supabase/client', () => ({ createClient: () => fake.client }));
vi.mock('@ops-dashboard/core', async (importOriginal) => {
  const { pickWinner } = await importOriginal<typeof import('@ops-dashboard/core')>();
  const localTable = {
    toArray: async () => fake.state.localRows,
    get: async () => undefined,
    put: async () => {},
  };
  const ops = fake.state.ops;
  const syncOps = {
    count: async () => {
      if (fake.state.countError) throw fake.state.countError;
      return ops.size;
    },
    get: async (id: string) => ops.get(id),
    delete: async (id: string) => void ops.delete(id),
    update: async (id: string, patch: object) => {
      const op = ops.get(id);
      if (op) ops.set(id, { ...op, ...patch });
    },
    orderBy: () => ({
      filter: (keep: (op: { table: string }) => boolean) => ({
        limit: (n: number) => ({
          toArray: async () =>
            [...ops.values()]
              .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
              .filter(keep)
              .slice(0, n)
              .map((op) => structuredClone(op)),
        }),
      }),
    }),
  };
  return {
    pickWinner,
    getDb: () => ({
      syncOps,
      table: () => localTable,
      transaction: async (_mode: string, _table: unknown, run: () => Promise<void>) => {
        if (fake.state.localWriteError) throw fake.state.localWriteError;
        return run();
      },
    }),
  };
});

const { startSync, stopSync } = await import('./engine');

function emit(event: string, session: unknown) {
  for (const listener of [...fake.state.listeners]) listener(event, session);
}

beforeEach(() => {
  fake.state.session = fake.session;
  fake.state.channels = 0;
  fake.state.pullError = null;
  fake.state.ops.clear();
  fake.state.pushed = [];
  fake.state.duringPush = null;
  fake.state.pushError = null;
  fake.state.backfillError = null;
  fake.state.backfilledTables = [];
  fake.state.backfillFailTable = null;
  fake.state.localRows = [];
  fake.state.realtimeHandlers = [];
  fake.state.pulls = 0;
  fake.state.localWriteError = null;
  fake.state.pullRows = {};
  fake.state.pullSince = [];
  fake.state.countError = null;
  localStorage.clear();
  useSyncStatus.setState({ state: 'off', pending: 0, lastSyncedAt: null, error: null });
});

afterEach(async () => {
  await stopSync();
});

describe('sync engine auth events', () => {
  it('asks to sign in, not "Device only", when the session ends while sync is on', async () => {
    await startSync();
    expect(fake.state.channels).toBe(1);

    fake.state.session = null;
    emit('SIGNED_OUT', null);

    await vi.waitFor(() => expect(useSyncStatus.getState().state).toBe('signed-out'));
  });

  it('resumes syncing when the user signs back in after the session ended', async () => {
    await startSync();
    fake.state.session = null;
    emit('SIGNED_OUT', null);
    await vi.waitFor(() => expect(useSyncStatus.getState().state).toBe('signed-out'));

    fake.state.session = fake.session;
    emit('SIGNED_IN', fake.session);

    await vi.waitFor(() => expect(fake.state.channels).toBe(2));
    expect(fake.state.listeners.size).toBe(1);
  });

  it('keeps syncing without a restart when the same user is signed in again on tab focus', async () => {
    await startSync();
    const states: string[] = [];
    const unsubscribe = useSyncStatus.subscribe((s) => states.push(s.state));

    // supabase-js re-emits SIGNED_IN for the current session whenever the tab
    // becomes visible again.
    emit('SIGNED_IN', fake.session);
    await new Promise((resolve) => setTimeout(resolve, 0));
    unsubscribe();

    expect(fake.state.channels).toBe(1);
    expect(states).not.toContain('off');
  });

  it('restarts sync when a different user signs in', async () => {
    await startSync();
    const other = { user: { id: 'user-2' }, access_token: 'token-2' };
    fake.state.session = other as typeof fake.session;

    emit('SIGNED_IN', other);

    await vi.waitFor(() => expect(fake.state.channels).toBe(2));
  });

  it('does not show the previous user last sync time after a different user signs in', async () => {
    await startSync();
    expect(useSyncStatus.getState().lastSyncedAt).not.toBeNull();
    fake.state.pullError = { message: 'TypeError: Failed to fetch' };
    const other = { user: { id: 'user-2' }, access_token: 'token-2' };
    fake.state.session = other as typeof fake.session;

    emit('SIGNED_IN', other);

    await vi.waitFor(() => expect(useSyncStatus.getState().state).toBe('error'));
    expect(useSyncStatus.getState().lastSyncedAt).toBeNull();
  });

  it('keeps the last sync time when the same user turns sync off and on', async () => {
    await startSync();
    const synced = useSyncStatus.getState().lastSyncedAt;
    await stopSync();
    fake.state.pullError = { message: 'TypeError: Failed to fetch' };

    await startSync();

    expect(useSyncStatus.getState().lastSyncedAt).toBe(synced);
  });

  it('drops the auth listener when the user turns sync off', async () => {
    await startSync();
    expect(fake.state.listeners.size).toBe(1);

    await stopSync();

    expect(fake.state.listeners.size).toBe(0);
    expect(useSyncStatus.getState().state).toBe('off');
  });
});

describe('sync engine status', () => {
  it('does not report a sync when the pull could not reach the server', async () => {
    fake.state.pullError = { message: 'TypeError: Failed to fetch' };

    await startSync();

    expect(useSyncStatus.getState()).toMatchObject({ state: 'error', lastSyncedAt: null });
  });

  it('reports Synced once a later cycle succeeds after a failed initial pull', async () => {
    vi.useFakeTimers();
    try {
      fake.state.pullError = { message: 'TypeError: Failed to fetch' };
      await startSync();
      expect(useSyncStatus.getState().state).toBe('error');

      fake.state.pullError = null;
      await vi.advanceTimersByTimeAsync(20_000);

      expect(useSyncStatus.getState().state).toBe('live');
      expect(useSyncStatus.getState().lastSyncedAt).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('reports the cycle that follows a failed pull as failed, not synced', async () => {
    vi.useFakeTimers();
    try {
      await startSync();
      expect(useSyncStatus.getState().lastSyncedAt).not.toBeNull();
      useSyncStatus.setState({ state: 'live', lastSyncedAt: null });

      fake.state.pullError = { message: 'TypeError: Failed to fetch' };
      await vi.advanceTimersByTimeAsync(20_000);

      expect(useSyncStatus.getState()).toMatchObject({ state: 'error', lastSyncedAt: null });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('sync engine outbox', () => {
  it('keeps an edit made while the previous version of the record was being pushed', async () => {
    const record = (title: string, version: number) => ({
      id: 'task-1',
      title,
      version,
      createdAt: '2026-11-30T09:00:00.000Z',
      updatedAt: `2026-11-30T09:00:0${version}.000Z`,
      deviceId: 'device-1',
    });
    fake.state.ops.set('op-1', {
      id: 'op-1',
      table: 'tasks',
      createdAt: '2026-11-30T09:00:00.000Z',
      payload: record('Draft', 1),
    });
    // `enqueueOp` folds a new edit of the same record into its queued op.
    fake.state.duringPush = () => {
      fake.state.ops.set('op-1', { ...fake.state.ops.get('op-1')!, payload: record('Final', 2) });
    };

    await startSync();
    await vi.waitFor(() => expect(fake.state.pushed).toHaveLength(1));
    await vi.waitFor(() => expect(useSyncStatus.getState().pending).toBe(1));

    expect(fake.state.ops.get('op-1')?.payload).toMatchObject({ title: 'Final', version: 2 });
  });

  it('does not report Synced when the startup push of queued edits fails', async () => {
    fake.state.ops.set('op-1', {
      id: 'op-1',
      table: 'tasks',
      createdAt: '2026-11-30T09:00:00.000Z',
      payload: {
        id: 'task-1',
        title: 'Draft',
        version: 1,
        createdAt: '2026-11-30T09:00:00.000Z',
        updatedAt: '2026-11-30T09:00:01.000Z',
        deviceId: 'device-1',
      },
    });
    fake.state.pushError = { message: 'TypeError: Failed to fetch' };

    await startSync();

    await vi.waitFor(() => expect(fake.state.pushed).toHaveLength(1));
    await vi.waitFor(() => expect(useSyncStatus.getState().state).toBe('error'));
    expect(fake.state.ops.size).toBe(1);
  });

  it('removes an op once the version it holds has been pushed', async () => {
    fake.state.ops.set('op-1', {
      id: 'op-1',
      table: 'tasks',
      createdAt: '2026-11-30T09:00:00.000Z',
      payload: {
        id: 'task-1',
        title: 'Draft',
        version: 1,
        createdAt: '2026-11-30T09:00:00.000Z',
        updatedAt: '2026-11-30T09:00:01.000Z',
        deviceId: 'device-1',
      },
    });

    await startSync();
    await vi.waitFor(() => expect(fake.state.ops.size).toBe(0));
    expect(fake.state.pushed).toHaveLength(1);
  });
});

describe('sync engine realtime', () => {
  it('pulls again soon when a realtime change could not be written locally', async () => {
    vi.useFakeTimers();
    try {
      await startSync();
      const pullsAfterStart = fake.state.pulls;
      fake.state.localWriteError = new Error('QuotaExceededError');

      fake.state.realtimeHandlers[0]!({
        new: {
          id: 'task-1',
          title: 'From another device',
          version: 2,
          created_at: '2026-11-30T09:00:00.000Z',
          updated_at: '2026-11-30T09:00:02.000Z',
          device_id: 'device-2',
        },
      });
      fake.state.localWriteError = null;
      await vi.advanceTimersByTimeAsync(1_000);

      expect(fake.state.pulls).toBeGreaterThan(pullsAfterStart);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('sync engine startup', () => {
  it('still listens for auth and runs cycles when the outbox count cannot be read', async () => {
    vi.useFakeTimers();
    try {
      fake.state.countError = new Error('UnknownError: database unavailable');
      await startSync();
      expect(fake.state.listeners.size).toBe(1);

      fake.state.countError = null;
      const pullsAfterStart = fake.state.pulls;
      await vi.advanceTimersByTimeAsync(20_000);

      expect(fake.state.pulls).toBeGreaterThan(pullsAfterStart);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('sync engine pull cursors', () => {
  it('pulls every row for a different user instead of resuming the last user cursor', async () => {
    fake.state.pullRows = {
      tasks: [
        {
          id: 'task-1',
          title: 'Owned by user-1',
          version: 1,
          created_at: '2026-11-30T09:00:00.000Z',
          updated_at: '2026-11-30T09:00:00.000Z',
          device_id: 'device-1',
        },
      ],
    };
    // The device-wide key from before cursors were per user.
    localStorage.setItem('ops.sync.cursors', '{"tasks":"2026-11-30T09:00:00.000Z"}');
    await startSync();
    expect(localStorage.getItem('ops.sync.cursors')).toBeNull();
    fake.state.pullRows = {};
    fake.state.pullSince = [];

    const other = { user: { id: 'user-2' }, access_token: 'token-2' };
    fake.state.session = other as typeof fake.session;
    emit('SIGNED_IN', other);

    await vi.waitFor(() => expect(fake.state.channels).toBe(2));
    expect(fake.state.pullSince).toContainEqual({
      table: 'tasks',
      since: '1970-01-01T00:00:00.000Z',
    });
  });
});

describe('sync engine backfill', () => {
  it('backfills the tables after one that fails, and only retries that one', async () => {
    vi.useFakeTimers();
    try {
      fake.state.localRows = [
        {
          id: 'row-1',
          title: 'Written before sync was on',
          version: 1,
          createdAt: '2026-11-30T09:00:00.000Z',
          updatedAt: '2026-11-30T09:00:01.000Z',
          deviceId: 'device-1',
        },
      ];
      fake.state.backfillFailTable = 'projects';
      await startSync();

      expect(fake.state.backfilledTables).toContain('tasks');
      expect(fake.state.backfilledTables).toContain('food_logs');
      expect(localStorage.getItem('ops.sync.backfilled.user-1')).toBeNull();

      fake.state.backfilledTables = [];
      fake.state.backfillFailTable = null;
      await vi.advanceTimersByTimeAsync(20_000);

      expect(fake.state.backfilledTables).toEqual(['projects']);
      expect(localStorage.getItem('ops.sync.backfilled.user-1')).toBe('1');
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps pushing and pulling edits while the backfill keeps failing', async () => {
    vi.useFakeTimers();
    try {
      fake.state.localRows = [
        {
          id: 'task-1',
          title: 'Written before sync was on',
          version: 1,
          createdAt: '2026-11-30T09:00:00.000Z',
          updatedAt: '2026-11-30T09:00:01.000Z',
          deviceId: 'device-1',
        },
      ];
      // For example a table whose server migration has not been applied yet.
      fake.state.backfillError = { message: 'relation does not exist' };
      await startSync();
      const pullsAfterStart = fake.state.pulls;
      fake.state.ops.set('op-1', {
        id: 'op-1',
        table: 'tasks',
        createdAt: '2026-11-30T09:00:00.000Z',
        payload: {
          id: 'task-2',
          title: 'Edited after sync started',
          version: 1,
          createdAt: '2026-11-30T09:00:00.000Z',
          updatedAt: '2026-11-30T09:00:01.000Z',
          deviceId: 'device-1',
        },
      });

      await vi.advanceTimersByTimeAsync(20_000);

      expect(fake.state.ops.size).toBe(0);
      expect(fake.state.pulls).toBeGreaterThan(pullsAfterStart);
      expect(useSyncStatus.getState().state).toBe('error');
    } finally {
      vi.useRealTimers();
    }
  });

  it('retries pushing pre-existing local data on a later cycle after the first try failed', async () => {
    vi.useFakeTimers();
    try {
      fake.state.localRows = [
        {
          id: 'task-1',
          title: 'Written before sync was on',
          version: 1,
          createdAt: '2026-11-30T09:00:00.000Z',
          updatedAt: '2026-11-30T09:00:01.000Z',
          deviceId: 'device-1',
        },
      ];
      fake.state.pushError = { message: 'TypeError: Failed to fetch' };
      await startSync();
      expect(useSyncStatus.getState().state).toBe('error');

      fake.state.pushError = null;
      fake.state.pushed = [];
      await vi.advanceTimersByTimeAsync(20_000);

      expect(fake.state.pushed).toContainEqual([
        expect.objectContaining({ id: 'task-1', title: 'Written before sync was on' }),
      ]);
      expect(localStorage.getItem('ops.sync.backfilled.user-1')).toBe('1');
    } finally {
      vi.useRealTimers();
    }
  });
});
