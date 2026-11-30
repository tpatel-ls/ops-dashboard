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
  };
  const emptyQuery = {
    select: () => emptyQuery,
    gte: () => emptyQuery,
    order: () => emptyQuery,
    range: async () => ({ data: [], error: null }),
    upsert: async () => ({ error: null }),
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
    from: () => emptyQuery,
    channel: () => {
      state.channels += 1;
      const channel = { on: () => channel, subscribe: () => channel };
      return channel;
    },
    removeChannel: async () => {},
  };
  return { session, state, client };
});

vi.mock('@/utils/supabase/client', () => ({ createClient: () => fake.client }));
vi.mock('@ops-dashboard/core', () => {
  const emptyTable = { toArray: async () => [] };
  const syncOps = {
    count: async () => 0,
    orderBy: () => ({ filter: () => ({ limit: () => ({ toArray: async () => [] }) }) }),
  };
  return { getDb: () => ({ syncOps, table: () => emptyTable }) };
});

const { startSync, stopSync } = await import('./engine');

function emit(event: string, session: unknown) {
  for (const listener of [...fake.state.listeners]) listener(event, session);
}

beforeEach(() => {
  fake.state.session = fake.session;
  fake.state.channels = 0;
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

  it('drops the auth listener when the user turns sync off', async () => {
    await startSync();
    expect(fake.state.listeners.size).toBe(1);

    await stopSync();

    expect(fake.state.listeners.size).toBe(0);
    expect(useSyncStatus.getState().state).toBe('off');
  });
});
