// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '@ops-dashboard/core';

let tasks: Partial<Task>[] = [];

vi.mock('dexie-react-hooks', async () => {
  const { useEffect, useState } = await import('react');
  return {
    useLiveQuery: (query: () => Promise<unknown>) => {
      const [value, setValue] = useState<unknown>();
      useEffect(() => {
        void query().then(setValue);
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, []);
      return value;
    },
  };
});
vi.mock('@ops-dashboard/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@ops-dashboard/core')>()),
  getDb: () => ({ tasks: { toArray: async () => tasks } }),
}));
const setTaskStatus = vi.fn();
const updateTask = vi.fn();
vi.mock('@/lib/tasks', () => ({ setTaskStatus, updateTask }));

const { TopThree } = await import('./top-three');

afterEach(() => {
  cleanup();
  tasks = [];
  setTaskStatus.mockReset();
  updateTask.mockReset();
});

describe('TopThree', () => {
  it('names each starred task priority that the bar shows only as color', async () => {
    tasks = [
      { id: 't1', title: 'Pay invoice', status: 'todo', starred: true, priority: 3 },
      { id: 't2', title: 'Draft memo', status: 'todo', starred: true, priority: 1 },
      { id: 't3', title: 'Tidy desk', status: 'todo', starred: true, priority: 0 },
    ];

    render(createElement(TopThree));
    await screen.findByText('Pay invoice');

    expect(screen.getAllByRole('img').map((bar) => bar.getAttribute('aria-label'))).toEqual([
      'Critical priority',
      'Low priority',
    ]);
  });

  it('titles the section with a heading so the Today outline can reach it', async () => {
    render(createElement(TopThree));

    expect(await screen.findByRole('heading', { level: 2, name: 'Daily mission' })).toBeTruthy();
  });
});

describe('TopThree slot count', () => {
  it('reads the slot ratio as filled out of total', async () => {
    tasks = [{ id: 't1', title: 'Pay invoice', status: 'todo', starred: true }];
    render(createElement(TopThree));

    expect(await screen.findByText('1 of 3 slots filled')).toBeTruthy();
  });
});

describe('TopThree write failures', () => {
  it('reports a completion that fails instead of doing nothing', async () => {
    setTaskStatus.mockRejectedValueOnce(new Error('Database closed'));
    tasks = [{ id: 't1', title: 'Pay invoice', status: 'todo', starred: true }];
    render(createElement(TopThree));
    fireEvent.click(await screen.findByRole('button', { name: 'Complete Pay invoice' }));

    expect(setTaskStatus).toHaveBeenCalledWith('t1', 'done');
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Could not complete this task. Database closed',
    );
  });

  it('reports an unstar that fails', async () => {
    updateTask.mockRejectedValueOnce(new Error('Database closed'));
    tasks = [{ id: 't1', title: 'Pay invoice', status: 'todo', starred: true }];
    render(createElement(TopThree));
    fireEvent.click(
      await screen.findByRole('button', { name: 'Remove Pay invoice from daily mission' }),
    );

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Could not remove this task from the daily mission. Database closed',
    );
  });
});
