// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Organization, Project, Task } from '@ops-dashboard/core';

const useLiveQuery = vi.hoisted(() => vi.fn());
vi.mock('dexie-react-hooks', () => ({ useLiveQuery }));
const setTaskStatus = vi.fn();
vi.mock('@/lib/tasks', () => ({ setTaskStatus }));

const { AgendaSection, WorkDashboard, workCountsLabel } = await import('./work-dashboard');

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  useLiveQuery.mockReset();
  setTaskStatus.mockReset();
});

function section(shown: number, total: number) {
  const tasks = Array.from(
    { length: shown },
    (_, index) => ({ id: `t${index}`, title: `Task ${index}`, status: 'todo' }) as Task,
  );
  render(
    createElement(AgendaSection, {
      title: 'Overdue',
      description: 'Needs a new date.',
      tasks,
      total,
      projects: [],
      organizations: [],
      today: '2026-11-01',
      showOrganization: false,
      onOpen: vi.fn(),
    }),
  );
  return screen.getByRole('region', { name: 'Overdue' });
}

describe('AgendaSection', () => {
  it('counts every matching task, not just the ones it lists', () => {
    const region = section(8, 12);

    expect(within(region).getByText('12')).toBeTruthy();
    expect(within(region).getByText('And 4 more.')).toBeTruthy();
  });

  it('announces a task priority that is otherwise shown only as a colored dot', () => {
    const tasks = [
      { id: 't1', title: 'Pay invoice', status: 'todo', priority: 3 },
      { id: 't2', title: 'Draft memo', status: 'todo', priority: 2 },
      { id: 't3', title: 'Tidy desk', status: 'todo', priority: 1 },
    ] as Task[];
    render(
      createElement(AgendaSection, {
        title: 'Overdue',
        description: 'Needs a new date.',
        tasks,
        total: 3,
        projects: [],
        organizations: [],
        today: '2026-11-01',
        showOrganization: false,
        onOpen: vi.fn(),
      }),
    );

    expect(screen.getAllByRole('img').map((dot) => dot.getAttribute('aria-label'))).toEqual([
      'Critical priority',
      'Important priority',
    ]);
  });

  it('adds no overflow note when every task is listed', () => {
    const region = section(3, 3);

    expect(within(region).getByText('3')).toBeTruthy();
    expect(within(region).queryByText(/more\.$/)).toBeNull();
  });
});

describe('WorkDashboard', () => {
  it('re-queries for the new day at midnight on a page left open', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 5, 23, 59, 30));
    render(createElement(WorkDashboard));
    expect(useLiveQuery.mock.lastCall?.[1]).toContain('2026-11-05');

    act(() => vi.advanceTimersByTime(31_000));

    expect(useLiveQuery.mock.lastCall?.[1]).toContain('2026-11-06');
  });
});

describe('workCountsLabel', () => {
  it('names what the header counts mean, with the right plural', () => {
    expect(workCountsLabel({ openTasks: 1, overdue: 0, upcoming: 2 })).toBe(
      '1 open task, 0 overdue, 2 upcoming',
    );
    expect(workCountsLabel({ openTasks: 3, overdue: 1, upcoming: 0 })).toBe(
      '3 open tasks, 1 overdue, 0 upcoming',
    );
  });
});

describe('AgendaSection completion failure', () => {
  it('reports a completion that fails instead of doing nothing', async () => {
    setTaskStatus.mockRejectedValueOnce(new Error('Database closed'));
    const region = section(1, 1);
    fireEvent.click(within(region).getByRole('button', { name: 'Complete Task 0' }));

    expect(setTaskStatus).toHaveBeenCalledWith('t0', 'done');
    expect((await within(region).findByRole('alert')).textContent).toBe(
      'Could not complete this task. Database closed',
    );
  });
});

describe('AgendaSection organization', () => {
  it('names the organization a task takes from its project', () => {
    render(
      createElement(AgendaSection, {
        title: 'Today',
        description: 'Your focus for today.',
        tasks: [{ id: 't1', title: 'Pay invoice', status: 'todo', projectId: 'p1' } as Task],
        total: 1,
        projects: [{ id: 'p1', name: 'Atlas', orgId: 'org-1' } as Project],
        organizations: [{ id: 'org-1', name: 'Acme', color: '#000' } as Organization],
        today: '2026-11-01',
        showOrganization: true,
        onOpen: vi.fn(),
      }),
    );

    expect(screen.getByText('Acme')).toBeTruthy();
    expect(screen.queryByText('Personal')).toBeNull();
  });
});
