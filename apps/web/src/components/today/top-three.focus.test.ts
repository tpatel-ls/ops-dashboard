// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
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
  getDb: () => ({ tasks: { toArray: async () => tasks } }),
}));
const { setTaskStatus, updateTask } = vi.hoisted(() => ({
  setTaskStatus: vi.fn(),
  updateTask: vi.fn(),
}));
vi.mock('@/lib/tasks', () => ({ setTaskStatus, updateTask }));

const { TopThree } = await import('./top-three');

afterEach(() => {
  cleanup();
  tasks = [];
  setTaskStatus.mockReset();
  updateTask.mockReset();
});

const task = (id: string, title: string, createdAt: string) =>
  ({ id, title, status: 'todo', priority: 0, tags: [], starred: true, createdAt }) as Partial<Task>;

const unpin = async (id: string) => {
  tasks = tasks.filter((t) => t.id !== id);
};

async function activate(name: string) {
  const button = await screen.findByRole('button', { name });
  button.focus();
  await act(async () => fireEvent.click(button));
  await act(async () => refresh());
}

describe('TopThree focus after a task leaves the daily mission', () => {
  it('moves focus to the next task’s Complete button after a completion', async () => {
    tasks = [
      task('t1', 'Pay invoice', '2026-12-01T12:00:00.000Z'),
      task('t2', 'Draft memo', '2026-12-02T12:00:00.000Z'),
    ];
    setTaskStatus.mockImplementation(unpin);
    render(createElement(TopThree));

    await activate('Complete Pay invoice');

    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Complete Draft memo' }),
    );
  });

  it('moves focus to the next task’s unstar button after an unstar', async () => {
    tasks = [
      task('t1', 'Pay invoice', '2026-12-01T12:00:00.000Z'),
      task('t2', 'Draft memo', '2026-12-02T12:00:00.000Z'),
    ];
    updateTask.mockImplementation(unpin);
    render(createElement(TopThree));

    await activate('Remove Pay invoice from daily mission');

    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Remove Draft memo from daily mission' }),
    );
  });

  it('keeps focus in the section once the mission is empty', async () => {
    tasks = [task('t1', 'Pay invoice', '2026-12-01T12:00:00.000Z')];
    setTaskStatus.mockImplementation(unpin);
    render(createElement(TopThree));

    await activate('Complete Pay invoice');

    expect(document.activeElement).not.toBe(document.body);
    expect(
      document.activeElement?.contains(screen.getByRole('heading', { name: 'Daily mission' })),
    ).toBe(true);
  });

  it('leaves focus on the button when completing fails', async () => {
    tasks = [
      task('t1', 'Pay invoice', '2026-12-01T12:00:00.000Z'),
      task('t2', 'Draft memo', '2026-12-02T12:00:00.000Z'),
    ];
    setTaskStatus.mockRejectedValue(new Error('Database closed'));
    render(createElement(TopThree));

    await activate('Complete Pay invoice');

    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Complete Pay invoice' }),
    );
  });
});
