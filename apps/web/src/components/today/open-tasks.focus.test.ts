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
  getDb: () => ({
    tasks: { toArray: async () => tasks },
    projects: { toArray: async () => [] },
    domains: { toArray: async () => [] },
  }),
}));
const { setTaskStatus } = vi.hoisted(() => ({ setTaskStatus: vi.fn() }));
vi.mock('@/lib/tasks', () => ({ setTaskStatus, updateTask: vi.fn() }));

const { OpenTasks } = await import('./open-tasks');

afterEach(() => {
  cleanup();
  tasks = [];
  setTaskStatus.mockReset();
});

const task = (id: string, title: string, createdAt: string) =>
  ({ id, title, status: 'todo', priority: 0, tags: [], createdAt }) as Partial<Task>;

async function complete(title: string) {
  const button = await screen.findByRole('button', { name: `Complete ${title}` });
  button.focus();
  await act(async () => fireEvent.click(button));
  await act(async () => refresh());
}

describe('OpenTasks focus after a task is completed', () => {
  it('moves focus to the next task’s Complete button', async () => {
    tasks = [
      task('t1', 'Pay invoice', '2026-12-01T12:00:00.000Z'),
      task('t2', 'Draft memo', '2026-12-02T12:00:00.000Z'),
    ];
    setTaskStatus.mockImplementation(async (id: string) => {
      tasks = tasks.filter((t) => t.id !== id);
    });
    render(createElement(OpenTasks));

    await complete('Pay invoice');

    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Complete Draft memo' }),
    );
  });

  it('keeps focus in the section once the last open task is completed', async () => {
    tasks = [task('t1', 'Pay invoice', '2026-12-01T12:00:00.000Z')];
    setTaskStatus.mockImplementation(async () => {
      tasks = [];
    });
    render(createElement(OpenTasks));

    await complete('Pay invoice');

    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement?.contains(screen.getByText('A clean slate.'))).toBe(true);
  });

  it('leaves focus on the button when completing fails', async () => {
    tasks = [
      task('t1', 'Pay invoice', '2026-12-01T12:00:00.000Z'),
      task('t2', 'Draft memo', '2026-12-02T12:00:00.000Z'),
    ];
    setTaskStatus.mockRejectedValue(new Error('Database closed'));
    render(createElement(OpenTasks));

    await complete('Pay invoice');

    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Complete Pay invoice' }),
    );
  });
});
