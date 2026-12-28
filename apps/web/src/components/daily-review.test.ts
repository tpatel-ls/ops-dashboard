// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '@ops-dashboard/core';

let tasks: Partial<Task>[] = [];

vi.mock('dexie-react-hooks', async () => {
  const { useEffect, useState } = await import('react');
  return {
    useLiveQuery: (query: () => Promise<unknown>, deps: unknown[] = []) => {
      const [value, setValue] = useState<unknown>();
      useEffect(() => {
        void query().then(setValue);
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, deps);
      return value;
    },
  };
});
vi.mock('@ops-dashboard/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@ops-dashboard/core')>()),
  getDb: () => ({
    tasks: {
      toArray: async () => tasks,
      get: async (id: string) => tasks.find((task) => task.id === id),
    },
  }),
}));
const updateTask = vi.fn(async () => undefined);
vi.mock('@/lib/tasks', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/tasks')>()),
  updateTask,
}));

const { useAppStore } = await import('@/lib/app-store');
const { DailyReviewDialog } = await import('./daily-review');

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  updateTask.mockClear();
  tasks = [];
  useAppStore.setState({ reviewOpen: false });
});

describe('DailyReviewDialog', () => {
  it('does not report a clean day before the tasks are read', async () => {
    tasks = [{ id: 't1', title: 'Send invoice', status: 'todo', scheduledFor: '2000-01-01' }];
    useAppStore.setState({ reviewOpen: true });

    render(createElement(DailyReviewDialog));

    expect(screen.queryByText('Nothing slipped. Solid day.')).toBeNull();
    expect(screen.getByRole('status').textContent).toBe("Loading today's tasks.");
    expect(screen.queryByText('0')).toBeNull();
    expect(await screen.findByText('Send invoice')).toBeTruthy();
  });

  it('rolls slipped tasks to the day after the reviewed day when confirmed after midnight', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 5, 23, 59, 30));
    tasks = [{ id: 't1', title: 'Send invoice', status: 'todo', scheduledFor: '2026-11-05' }];
    useAppStore.setState({ reviewOpen: true });

    render(createElement(DailyReviewDialog));
    await act(async () => vi.advanceTimersByTimeAsync(0));
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Thursday, November 5');
    expect(screen.getByRole('heading', { level: 3, name: 'Roll to tomorrow?' })).toBeTruthy();
    expect(screen.getByText('Send invoice')).toBeTruthy();

    await act(async () => vi.advanceTimersByTimeAsync(60_000));
    await act(async () => {
      screen.getByRole('button', { name: 'Roll all forward' }).click();
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(updateTask).toHaveBeenCalledTimes(1);
    expect(updateTask).toHaveBeenCalledWith('t1', { scheduledFor: '2026-11-06' });
  });

  it('labels each slipped task with a readable day, not the stored ISO date', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 5, 18, 0));
    tasks = [
      { id: 't1', title: 'Send invoice', status: 'todo', scheduledFor: '2026-11-05' },
      { id: 't2', title: 'Call bank', status: 'todo', scheduledFor: '2026-11-04' },
      { id: 't3', title: 'File receipts', status: 'todo', scheduledFor: '2026-11-02' },
    ];
    useAppStore.setState({ reviewOpen: true });

    render(createElement(DailyReviewDialog));
    await act(async () => vi.advanceTimersByTimeAsync(0));

    const dayOf = (title: string) => screen.getByText(title).nextElementSibling?.textContent;
    expect(dayOf('Send invoice')).toBe('Today');
    expect(dayOf('Call bank')).toBe('Yesterday');
    expect(dayOf('File receipts')).toBe('Overdue · Nov 2');
  });

  it('labels a task that slipped on its deadline by that day, not its later plan', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 5, 18, 0));
    tasks = [
      {
        id: 't1',
        title: 'Pay rent',
        status: 'todo',
        dueAt: new Date(2026, 10, 3, 17, 0).toISOString(),
      },
      {
        id: 't2',
        title: 'Renew passport',
        status: 'todo',
        scheduledFor: '2026-11-09',
        dueAt: '2026-11-05',
      },
    ];
    useAppStore.setState({ reviewOpen: true });

    render(createElement(DailyReviewDialog));
    await act(async () => vi.advanceTimersByTimeAsync(0));

    const dayOf = (title: string) => screen.getByText(title).nextElementSibling?.textContent;
    expect(dayOf('Pay rent')).toBe('Overdue · Nov 3');
    expect(dayOf('Renew passport')).toBe('Today');
  });

  it('previews the longest slipped tasks first', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 20, 18, 0));
    // Ten slipped tasks, created newest-slip first; only eight rows show.
    tasks = Array.from({ length: 10 }, (_, i) => ({
      id: `t${i}`,
      title: `Task from Nov ${19 - i}`,
      status: 'todo' as const,
      scheduledFor: `2026-11-${String(19 - i).padStart(2, '0')}`,
    }));
    useAppStore.setState({ reviewOpen: true });

    render(createElement(DailyReviewDialog));
    await act(async () => vi.advanceTimersByTimeAsync(0));

    const rows = screen.getAllByRole('listitem').map((row) => row.firstElementChild?.nextSibling);
    expect(rows.map((title) => title?.textContent)).toEqual(
      Array.from({ length: 8 }, (_, i) => `Task from Nov ${10 + i}`),
    );
    expect(screen.getByText('And 2 more.')).toBeTruthy();
  });

  it('rolls the other tasks and names the one whose recurrence ends today', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 5, 18, 0));
    tasks = [
      {
        id: 't1',
        title: 'Weekly sync',
        status: 'todo',
        scheduledFor: '2026-11-05',
        recurrence: { freq: 'weekly', interval: 1, endsOn: '2026-11-05' },
      },
      { id: 't2', title: 'Send invoice', status: 'todo', scheduledFor: '2026-11-05' },
    ];
    const actual = await vi.importActual<typeof import('@/lib/tasks')>('@/lib/tasks');
    updateTask.mockImplementationOnce(((id: string, patch: Partial<Task>) =>
      actual.updateTask(id, patch)) as never);
    useAppStore.setState({ reviewOpen: true });

    render(createElement(DailyReviewDialog));
    await act(async () => vi.advanceTimersByTimeAsync(0));
    await act(async () => {
      screen.getByRole('button', { name: 'Roll all forward' }).click();
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(updateTask).toHaveBeenCalledWith('t2', { scheduledFor: '2026-11-06' });
    expect(screen.getByRole('alert').textContent).toBe(
      'Could not roll "Weekly sync" forward. Task recurrence end date cannot precede its first occurrence.',
    );
  });
});

describe('DailyReviewDialog keyboard', () => {
  // A click on plain text, or a focused button that disables itself, leaves
  // focus on the page body.
  it('keeps Tab in the dialog and closes on Escape once focus is on the page body', async () => {
    useAppStore.setState({ reviewOpen: true });
    render(createElement(DailyReviewDialog));
    await screen.findByText('Nothing slipped. Solid day.');
    (document.activeElement as HTMLElement | null)?.blur();

    fireEvent.keyDown(document.body, { key: 'Tab' });
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);

    (document.activeElement as HTMLElement).blur();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(useAppStore.getState().reviewOpen).toBe(false);
  });
});
