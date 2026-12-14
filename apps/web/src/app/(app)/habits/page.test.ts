// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ShareOutcome } from '@/lib/share';

const shareOrCopy = vi.fn<() => Promise<ShareOutcome>>();
vi.mock('@/lib/share', () => ({ shareOrCopy }));
// Off by default so a test can look at the page before its reads resolve. A
// test that turns it on gets a hook that re-runs its query when the deps
// change, against the empty tables below.
const live = vi.hoisted(() => ({ run: false }));
vi.mock('dexie-react-hooks', async () => {
  const { useEffect, useState } = await import('react');
  return {
    useLiveQuery: (query: () => Promise<unknown>, deps: unknown[] = []) => {
      const [value, setValue] = useState<unknown>();
      useEffect(() => {
        if (live.run) void query().then(setValue, () => undefined);
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, deps);
      return value;
    },
  };
});
const emptyTable = {
  get: async () => undefined,
  toArray: async () => [],
  filter: () => ({ toArray: async () => [] }),
};
vi.mock('@ops-dashboard/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@ops-dashboard/core')>()),
  getDb: () =>
    new Proxy({}, { get: (_target, prop) => (prop === 'then' ? undefined : emptyTable) }),
}));
const loadActivity = vi.fn(async () => []);
vi.mock('@/lib/activity', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/activity')>()),
  loadActivity,
}));
vi.mock('@/components/activity-heatmap', () => ({ ActivityHeatmap: () => null }));

const { default: HabitsPage } = await import('./page');

/** Renders the page and waits until its reads resolve and Share is enabled. */
async function renderLoaded() {
  live.run = true;
  render(createElement(HabitsPage));
  const share = await screen.findByRole<HTMLButtonElement>('button', { name: 'Share score' });
  await vi.waitFor(() => expect(share.disabled).toBe(false));
  return share;
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  live.run = false;
  loadActivity.mockClear();
  shareOrCopy.mockReset();
});

describe('HabitsPage activity', () => {
  it('reloads the activity window at midnight on a page left open', async () => {
    live.run = true;
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 5, 23, 59, 30));
    render(createElement(HabitsPage));
    await act(async () => vi.advanceTimersByTimeAsync(0));
    const callsBefore = loadActivity.mock.calls.length;
    expect(callsBefore).toBeGreaterThan(0);

    await act(async () => vi.advanceTimersByTimeAsync(31_000));

    expect(loadActivity.mock.calls.length).toBeGreaterThan(callsBefore);
  });
});

describe('HabitsPage legend', () => {
  it('leaves the color legend to the heatmap and keeps the scoring key', async () => {
    live.run = true;
    loadActivity.mockResolvedValueOnce([{ date: '2026-11-05', count: 2, level: 2 }] as never);
    render(createElement(HabitsPage));
    await act(async () => {});

    expect(document.body.textContent).toContain('task ×1 · routine ×2');
    expect(screen.queryByLabelText(/^Level \d$/)).toBeNull();
    expect(screen.queryByText('Less')).toBeNull();
  });
});

describe('HabitsPage outline', () => {
  it('heads the activity heatmap beside the identity sections', () => {
    render(createElement(HabitsPage));

    expect(
      screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent),
    ).toEqual(['Identity sections', 'Activity · Last 365 days']);
  });
});

describe('HabitsPage share score', () => {
  it('confirms when the score was copied instead of shared', async () => {
    shareOrCopy.mockResolvedValue('copied');
    fireEvent.click(await renderLoaded());

    expect(await screen.findByText('Score copied to the clipboard.')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe('Score copied to the clipboard.');
  });

  it('reports a share that could neither share nor copy', async () => {
    shareOrCopy.mockResolvedValue('failed');
    fireEvent.click(await renderLoaded());

    expect(await screen.findByText('Could not share or copy your score.')).toBeTruthy();
  });

  it('stays quiet when the user cancels the share sheet', async () => {
    shareOrCopy.mockResolvedValue('cancelled');
    fireEvent.click(await renderLoaded());

    await vi.waitFor(() => expect(shareOrCopy).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('status').textContent).toBe('');
  });
});

describe('HabitsPage weekly active days', () => {
  it('labels the rolling count apart from the calendar-week cards', async () => {
    shareOrCopy.mockResolvedValue('shared');
    const share = await renderLoaded();

    expect(screen.getByText('of the last 7 days')).toBeTruthy();
    expect(screen.queryByText('days this week')).toBeNull();

    fireEvent.click(share);
    await act(async () => {});
    expect(shareOrCopy).toHaveBeenCalledWith(
      expect.objectContaining({ text: expect.stringContaining('Active on 0 of the last 7 days') }),
    );
  });

  it('shares the running streak under the name its card uses', async () => {
    shareOrCopy.mockResolvedValue('shared');
    const share = await renderLoaded();
    expect(screen.getByText('Current streak')).toBeTruthy();

    fireEvent.click(share);
    await act(async () => {});

    const [{ text }] = shareOrCopy.mock.calls[0] as unknown as [{ text: string }];
    expect(text).toContain('0-day current streak');
    expect(text).not.toContain('best streak');
  });
});

describe('HabitsPage before the first read', () => {
  it('shows no score or stats and cannot share until the activity is read', () => {
    render(createElement(HabitsPage));

    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Share score' }).disabled).toBe(
      true,
    );
    expect(screen.queryByText('0')).toBeNull();
    expect(screen.queryByText('0%')).toBeNull();
  });

  it('shows the score and stats once the activity is read', async () => {
    await renderLoaded();

    expect(screen.getAllByText('0%').length).toBeGreaterThan(0);
    expect(screen.getAllByText('0').length).toBeGreaterThan(0);
  });
});
