// @vitest-environment jsdom

import { act, cleanup, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setSyncStatus } from '@/lib/sync/status';
import { LastSynced, SyncStatus } from './sync-status';

afterEach(() => {
  cleanup();
  act(() => setSyncStatus({ state: 'off', pending: 0, lastSyncedAt: null }));
  vi.useRealTimers();
});

describe('SyncStatus', () => {
  it('does not claim queued changes while offline with nothing pending', () => {
    act(() => setSyncStatus({ state: 'offline', pending: 0 }));
    render(createElement(SyncStatus));

    expect(screen.getByRole('status').textContent).toBe('Offline');
  });

  it('says how many changes are queued once', () => {
    act(() => setSyncStatus({ state: 'offline', pending: 3 }));
    render(createElement(SyncStatus));

    const text = screen.getByRole('status').textContent ?? '';
    expect(text).toBe('Offline3 queued');
    expect(text.match(/queued/g)).toHaveLength(1);
  });

  it('hides the pending count when asked', () => {
    act(() => setSyncStatus({ state: 'live', pending: 2 }));
    render(createElement(SyncStatus, { showPending: false }));

    expect(screen.getByRole('status').textContent).toBe('Synced');
  });
});

describe('LastSynced', () => {
  it('says how long ago this device last synced', () => {
    vi.useFakeTimers({ now: new Date('2026-12-03T10:05:00.000Z') });
    act(() => setSyncStatus({ state: 'error', lastSyncedAt: '2026-12-03T10:00:00.000Z' }));
    render(createElement(LastSynced));

    expect(screen.getByText('Last synced 5 minutes ago')).toBeTruthy();
  });

  it('renders nothing before the first successful sync', () => {
    act(() => setSyncStatus({ state: 'connecting', lastSyncedAt: null }));
    const { container } = render(createElement(LastSynced));

    expect(container.textContent).toBe('');
  });
});
