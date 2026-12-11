// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { todayIso } from '@ops-dashboard/core';
import type { Task } from '@ops-dashboard/core';

let tasks: Partial<Task>[] = [];
// Calling `refresh()` re-runs every live query, as a Dexie write would.
const liveQueries = new Set<() => void>();
const refresh = () => liveQueries.forEach((rerun) => rerun());
vi.mock('dexie-react-hooks', async () => {
  const { useEffect, useState } = await import('react');
  return {
    useLiveQuery: (query: () => Promise<unknown>) => {
      const [value, setValue] = useState<unknown>();
      useEffect(() => {
        const rerun = () => void query().then(setValue);
        liveQueries.add(rerun);
        rerun();
        return () => {
          liveQueries.delete(rerun);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, []);
      return value;
    },
  };
});
vi.mock('@ops-dashboard/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@ops-dashboard/core')>()),
  getDb: () => ({
    tasks: { toArray: async () => tasks },
    projects: { toArray: async () => [] },
    organizations: { toArray: async () => [] },
  }),
}));
const { setTaskStatus } = vi.hoisted(() => ({ setTaskStatus: vi.fn() }));
vi.mock('@/lib/tasks', () => ({ setTaskStatus }));

const { WorkDashboard } = await import('./work-dashboard');

afterEach(() => {
  cleanup();
  tasks = [];
  setTaskStatus.mockReset();
});

const task = (id: string, title: string, scheduledFor: string) =>
  ({ id, title, status: 'todo', priority: 0, tags: [], scheduledFor }) as Partial<Task>;

const finish = async (id: string) => {
  tasks = tasks.filter((t) => t.id !== id);
};

async function complete(title: string) {
  const button = await screen.findByRole('button', { name: `Complete ${title}` });
  button.focus();
  await act(async () => fireEvent.click(button));
  await act(async () => refresh());
}

describe('WorkDashboard focus after a task is completed', () => {
  it('moves focus to the next task’s Complete button', async () => {
    tasks = [task('t1', 'Old invoice', '2000-01-01'), task('t2', 'Older invoice', '1999-01-01')];
    setTaskStatus.mockImplementation(finish);
    render(createElement(WorkDashboard));
    const overdue = await screen.findByRole('region', { name: 'Overdue' });
    const [first, second] = within(overdue)
      .getAllByRole('button', { name: /^Complete / })
      .map((button) => button.getAttribute('aria-label')!);

    await complete(first!.replace('Complete ', ''));

    expect(document.activeElement).toBe(screen.getByRole('button', { name: second }));
  });

  it('moves focus on to Today once the last overdue task is completed', async () => {
    tasks = [task('t1', 'Old invoice', '2000-01-01'), task('t2', 'Pay invoice', todayIso())];
    setTaskStatus.mockImplementation(finish);
    render(createElement(WorkDashboard));

    await complete('Old invoice');

    expect(screen.queryByRole('region', { name: 'Overdue' })).toBeNull();
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Complete Pay invoice' }),
    );
  });

  it('keeps focus on the agenda once the last task is completed', async () => {
    tasks = [task('t1', 'Pay invoice', todayIso())];
    setTaskStatus.mockImplementation(finish);
    render(createElement(WorkDashboard));

    await complete('Pay invoice');

    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement?.contains(screen.getByRole('region', { name: 'Today' }))).toBe(
      true,
    );
  });

  it('leaves focus on the button when completing fails', async () => {
    tasks = [task('t1', 'Pay invoice', todayIso()), task('t2', 'Draft memo', todayIso())];
    setTaskStatus.mockRejectedValue(new Error('Database closed'));
    render(createElement(WorkDashboard));

    await complete('Pay invoice');

    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Complete Pay invoice' }),
    );
  });
});
