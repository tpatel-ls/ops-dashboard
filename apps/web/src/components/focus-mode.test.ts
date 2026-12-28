// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { StrictMode, createElement, useEffect, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type Task } from '@ops-dashboard/core';

type LiveQuery = (query: () => Promise<unknown>, deps?: unknown[]) => unknown;
const liveQuery = vi.hoisted(() => ({ impl: (() => undefined) as LiveQuery }));
vi.mock('dexie-react-hooks', () => ({
  useLiveQuery: (query: () => Promise<unknown>, deps?: unknown[]) => liveQuery.impl(query, deps),
}));
let tasks: Partial<Task>[] = [];
vi.mock('@ops-dashboard/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@ops-dashboard/core')>()),
  getDb: () => ({
    tasks: {
      toArray: async () => tasks,
      get: async (id: string) => tasks.find((task) => task.id === id),
    },
    settings: { get: async () => undefined },
  }),
}));
const { setTaskStatus, updateTask } = vi.hoisted(() => ({
  setTaskStatus: vi.fn(async () => {}),
  updateTask: vi.fn(async () => {}),
}));
vi.mock('@/lib/tasks', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/tasks')>()),
  setTaskStatus,
  updateTask,
}));

const { FocusMode } = await import('./focus-mode');
const { useAppStore } = await import('@/lib/app-store');

const FOCUS_MS = DEFAULT_SETTINGS.pomodoroFocusMinutes * 60_000;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-05T09:00:00Z'));
  useAppStore.setState({ focusOpen: true });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  useAppStore.setState({ focusOpen: false });
  liveQuery.impl = () => undefined;
  tasks = [];
  updateTask.mockReset();
  updateTask.mockImplementation(async () => {});
});

/** Runs the real query, again whenever the deps change, like dexie-react-hooks. */
function useDepsAwareLiveQuery(query: () => Promise<unknown>, deps: unknown[] = []) {
  const [value, setValue] = useState<unknown>();
  useEffect(() => {
    let live = true;
    void query().then((next) => {
      if (live) setValue(next);
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return value;
}

function timerText() {
  return screen.getByRole('timer').textContent;
}

describe('FocusMode countdown', () => {
  it('catches up to the wall clock when the browser throttled the interval', () => {
    render(createElement(FocusMode));
    fireEvent.click(screen.getByRole('button', { name: /Start/ }));

    // A hidden tab can deliver one tick after minutes have passed. The tick
    // itself advances the fake clock by the final second.
    vi.setSystemTime(Date.now() + 10 * 60_000 - 1000);
    act(() => vi.advanceTimersByTime(1000));

    const remaining = DEFAULT_SETTINGS.pomodoroFocusMinutes - 10;
    expect(timerText()).toBe(`${String(remaining).padStart(2, '0')}:00`);
  });

  it('moves to the break exactly once when a focus session ends under Strict Mode', async () => {
    render(createElement(StrictMode, null, createElement(FocusMode)));
    fireEvent.click(screen.getByRole('button', { name: /Start/ }));

    await act(async () => vi.advanceTimersByTime(FOCUS_MS));

    expect(screen.getByText(/Break session/)).toBeTruthy();
    expect(timerText()).toBe(
      `${String(DEFAULT_SETTINGS.pomodoroBreakMinutes).padStart(2, '0')}:00`,
    );
  });

  it('announces the switch to the break when a focus session ends', async () => {
    render(createElement(FocusMode));
    expect(screen.getByRole('status').textContent).toBe('Focus session');
    fireEvent.click(screen.getByRole('button', { name: /Start/ }));

    await act(async () => vi.advanceTimersByTime(FOCUS_MS));

    expect(screen.getByRole('status').textContent).toBe('Break session');
  });

  it('offers the tasks scheduled for the new day after midnight', async () => {
    liveQuery.impl = useDepsAwareLiveQuery;
    vi.setSystemTime(new Date(2026, 10, 5, 23, 59, 30));
    tasks = [
      {
        id: 't1',
        title: 'Yesterday task',
        status: 'todo',
        priority: 1,
        scheduledFor: '2026-11-05',
      },
      { id: 't2', title: 'Tomorrow task', status: 'todo', priority: 1, scheduledFor: '2026-11-06' },
    ];
    render(createElement(FocusMode));
    await act(async () => vi.advanceTimersByTimeAsync(0));
    expect(screen.getByRole('button', { name: /Yesterday task/ })).toBeTruthy();

    await act(async () => vi.advanceTimersByTimeAsync(31_000));

    expect(screen.queryByRole('button', { name: /Yesterday task/ })).toBeNull();
    expect(screen.getByRole('button', { name: /Tomorrow task/ })).toBeTruthy();
  });

  it('offers a task due today that has no planned day', async () => {
    liveQuery.impl = useDepsAwareLiveQuery;
    vi.setSystemTime(new Date(2026, 10, 5, 9, 0));
    tasks = [
      {
        id: 't1',
        title: 'Pay invoice',
        status: 'todo',
        priority: 1,
        dueAt: new Date(2026, 10, 5, 17, 0).toISOString(),
      },
      { id: 't2', title: 'Plan Q1', status: 'todo', priority: 1, dueAt: '2026-11-12' },
    ];
    render(createElement(FocusMode));
    await act(async () => vi.advanceTimersByTimeAsync(0));

    const group = screen.getByRole('group', { name: 'Choose a focus task' });
    expect(within(group).getByRole('button', { name: /Pay invoice/ })).toBeTruthy();
    expect(within(group).queryByRole('button', { name: /Plan Q1/ })).toBeNull();
  });

  it('starts the longest waiting task among those of equal priority', async () => {
    liveQuery.impl = useDepsAwareLiveQuery;
    vi.setSystemTime(new Date(2026, 10, 5, 9, 0));
    tasks = [
      { id: 't1', title: 'Due today', status: 'todo', priority: 2, scheduledFor: '2026-11-05' },
      { id: 't2', title: 'Overdue', status: 'todo', priority: 2, dueAt: '2026-11-02' },
      { id: 't3', title: 'Minor', status: 'todo', priority: 1, dueAt: '2026-11-01' },
    ];
    render(createElement(FocusMode));
    await act(async () => vi.advanceTimersByTimeAsync(0));

    const group = screen.getByRole('group', { name: 'Choose a focus task' });
    expect(
      within(group)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Overdue', 'Due today', 'Minor']);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Start' })));
    expect(setTaskStatus).toHaveBeenCalledWith('t2', 'doing');
  });

  it('groups the task choices under their label', async () => {
    liveQuery.impl = useDepsAwareLiveQuery;
    tasks = [{ id: 't1', title: 'Draft brief', status: 'doing', priority: 1 }];
    render(createElement(FocusMode));
    await act(async () => vi.advanceTimersByTimeAsync(0));

    const group = screen.getByRole('group', { name: 'Choose a focus task' });
    expect(within(group).getByRole('button', { name: /Draft brief/ })).toBeTruthy();
  });
});

describe('FocusMode start', () => {
  afterEach(() => {
    setTaskStatus.mockReset();
    setTaskStatus.mockImplementation(async () => {});
  });

  it('says so when the chosen task cannot be marked as doing', async () => {
    setTaskStatus.mockRejectedValue(new DOMException('Quota', 'QuotaExceededError'));
    liveQuery.impl = useDepsAwareLiveQuery;
    tasks = [
      { id: 't1', title: 'Draft brief', status: 'todo', priority: 1, scheduledFor: '2026-11-05' },
    ];
    render(createElement(FocusMode));
    await act(async () => vi.advanceTimersByTimeAsync(0));

    await act(async () => fireEvent.click(screen.getByRole('button', { name: /Draft brief/ })));

    expect(setTaskStatus).toHaveBeenCalledWith('t1', 'doing');
    expect(screen.getByRole('alert').textContent).toBe(
      'Could not mark "Draft brief" as doing. The focus timer is still running.',
    );
    expect(screen.getByRole('button', { name: /pause/i })).toBeTruthy();
  });
});

describe('FocusMode break', () => {
  it('starts without marking another task as doing', async () => {
    liveQuery.impl = useDepsAwareLiveQuery;
    tasks = [
      { id: 't1', title: 'Draft brief', status: 'todo', priority: 1, scheduledFor: '2026-11-05' },
    ];
    render(createElement(FocusMode));
    // Started before the choices load, so no task is in focus.
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    await act(async () => vi.advanceTimersByTimeAsync(FOCUS_MS));
    expect(screen.getByRole('status').textContent).toBe('Break session');
    setTaskStatus.mockClear();

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Start' })));

    expect(screen.getByRole('button', { name: 'Pause' })).toBeTruthy();
    expect(setTaskStatus).not.toHaveBeenCalled();
  });
});

describe('FocusMode task change', () => {
  it.each([
    ['running', false],
    ['paused', true],
  ])('credits a %s session to the task it was spent on', async (_state, paused) => {
    const refreshers = new Set<() => void>();
    liveQuery.impl = function useRefreshableLiveQuery(query) {
      const [value, setValue] = useState<unknown>();
      useEffect(() => {
        const refresh = () => void query().then(setValue);
        refreshers.add(refresh);
        refresh();
        return () => void refreshers.delete(refresh);
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, []);
      return value;
    };
    const brief = { id: 't1', title: 'Draft brief', status: 'doing', priority: 1 } as const;
    const invoice = { id: 't2', title: 'Send invoice', status: 'doing', priority: 1 } as const;
    tasks = [brief, invoice];
    render(createElement(FocusMode));
    await act(async () => vi.advanceTimersByTimeAsync(0));
    fireEvent.click(screen.getByRole('button', { name: /Draft brief/ }));
    await act(async () => vi.advanceTimersByTimeAsync(5 * 60_000));
    if (paused) fireEvent.click(screen.getByRole('button', { name: /Pause/ }));

    // Finished on another device, so the choices come back.
    tasks = [{ ...brief, status: 'done' }, invoice];
    await act(async () => refreshers.forEach((refresh) => refresh()));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /Send invoice/ })));
    expect(updateTask.mock.calls).toEqual([['t1', { actualMinutes: 5 }]]);

    await act(async () => vi.advanceTimersByTimeAsync(3 * 60_000));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Exit focus mode' })));
    expect(updateTask.mock.calls).toEqual([
      ['t1', { actualMinutes: 5 }],
      ['t2', { actualMinutes: 3 }],
    ]);
  });
});

describe('FocusMode exit', () => {
  async function focusFiveMinutes() {
    liveQuery.impl = useDepsAwareLiveQuery;
    tasks = [{ id: 't1', title: 'Draft brief', status: 'doing', priority: 1 }];
    render(createElement(FocusMode));
    await act(async () => vi.advanceTimersByTimeAsync(0));
    fireEvent.click(screen.getByRole('button', { name: /Draft brief/ }));
    await act(async () => vi.advanceTimersByTimeAsync(5 * 60_000));
  }

  it('can still be left when the focus time cannot be saved', async () => {
    updateTask.mockRejectedValue(new DOMException('Quota', 'QuotaExceededError'));
    await focusFiveMinutes();
    const exit = screen.getByRole('button', { name: 'Exit focus mode' });

    await act(async () => fireEvent.click(exit));

    expect(updateTask).toHaveBeenCalledWith('t1', { actualMinutes: 5 });
    expect(useAppStore.getState().focusOpen).toBe(true);
    expect(screen.getByRole('alert').textContent).toBe(
      'Could not save 5 minutes of focus time to "Draft brief". Exit again to leave without saving it.',
    );

    await act(async () => fireEvent.click(exit));

    expect(useAppStore.getState().focusOpen).toBe(false);
  });

  it('closes on the first exit once the focus time is saved', async () => {
    await focusFiveMinutes();

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Exit focus mode' })));

    expect(updateTask).toHaveBeenCalledWith('t1', { actualMinutes: 5 });
    expect(useAppStore.getState().focusOpen).toBe(false);
  });
});

describe('FocusMode picking a task', () => {
  it('moves focus to the timer control when the list of tasks goes away', async () => {
    liveQuery.impl = useDepsAwareLiveQuery;
    tasks = [{ id: 't1', title: 'Draft brief', status: 'doing', priority: 1 }];
    render(createElement(FocusMode));
    await act(async () => vi.advanceTimersByTimeAsync(20));
    const choice = screen.getByRole('button', { name: /Draft brief/ });
    choice.focus();

    await act(async () => fireEvent.click(choice));

    expect(screen.queryByRole('button', { name: /Draft brief/ })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Pause' }));
  });
});
