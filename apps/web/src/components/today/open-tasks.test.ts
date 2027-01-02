// @vitest-environment jsdom

import { act, cleanup, render, screen } from '@testing-library/react';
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
  getDb: () => ({
    tasks: { toArray: async () => tasks },
    projects: { toArray: async () => [] },
    domains: { toArray: async () => [] },
  }),
}));
const { setTaskStatus, updateTask } = vi.hoisted(() => ({
  setTaskStatus: vi.fn(),
  updateTask: vi.fn(),
}));
vi.mock('@/lib/tasks', () => ({ setTaskStatus, updateTask }));

const { OpenTasks } = await import('./open-tasks');

afterEach(() => {
  cleanup();
  tasks = [];
  setTaskStatus.mockReset();
  updateTask.mockReset();
});

describe('OpenTasks', () => {
  it('names each priority the way the rest of the app does', async () => {
    tasks = [
      { id: 't1', title: 'Pay invoice', status: 'todo', priority: 3, tags: [] },
      { id: 't2', title: 'Draft memo', status: 'todo', priority: 0, tags: [] },
    ];
    render(createElement(OpenTasks));

    // The chip read "P3" on the most pressing work.
    expect((await screen.findByText(/Critical/)).textContent).toBe('Critical priority');
    expect(screen.queryAllByText(/priority$/)).toHaveLength(1);
  });

  it('puts the collapse toggle inside a section heading', async () => {
    tasks = [{ id: 't1', title: 'Pay invoice', status: 'todo', priority: 0, tags: [] }];
    render(createElement(OpenTasks));
    await screen.findByText('Pay invoice');

    const heading = screen.getByRole('heading', { level: 2, name: /Open Tasks/ });
    expect(heading.querySelector('button[aria-expanded="true"]')).toBeTruthy();
  });

  it('names the year on a chip for a task overdue since an earlier year', async () => {
    vi.useFakeTimers({ now: new Date('2026-11-25T12:00:00'), toFake: ['Date'] });
    try {
      tasks = [
        {
          id: 't1',
          title: 'Renew lease',
          status: 'todo',
          priority: 0,
          tags: [],
          scheduledFor: '2025-03-03',
        },
      ];
      render(createElement(OpenTasks));

      expect(await screen.findByText('Mon 3 Mar 2025')).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('says when completing a task fails', async () => {
    tasks = [{ id: 't1', title: 'Pay invoice', status: 'todo', priority: 0, tags: [] }];
    setTaskStatus.mockRejectedValue(new DOMException('Quota', 'QuotaExceededError'));
    render(createElement(OpenTasks));

    const complete = await screen.findByRole('button', { name: 'Complete Pay invoice' });
    await act(async () => complete.click());

    expect(screen.getByRole('alert').textContent).toBe('Could not complete "Pay invoice".');
  });

  it('says when starring a task fails', async () => {
    tasks = [{ id: 't1', title: 'Pay invoice', status: 'todo', priority: 0, tags: [] }];
    updateTask.mockRejectedValue(new DOMException('Quota', 'QuotaExceededError'));
    render(createElement(OpenTasks));

    const star = await screen.findByRole('button', { name: 'Add Pay invoice to daily mission' });
    await act(async () => star.click());

    expect(screen.getByRole('alert').textContent).toBe(
      'Could not add "Pay invoice" to the daily mission.',
    );
  });
});
