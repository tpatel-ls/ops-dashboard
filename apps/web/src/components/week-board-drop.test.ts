// @vitest-environment jsdom

import type { DragEndEvent } from '@dnd-kit/core';
import { act, cleanup, render, screen } from '@testing-library/react';
import { format } from 'date-fns';
import { isoDay } from '@ops-dashboard/core';
import { createElement, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  onDragEnd: undefined as ((event: DragEndEvent) => void) | undefined,
  rescheduleTask: vi.fn(),
  tasks: [] as unknown[],
}));
vi.mock('dexie-react-hooks', async () => {
  const { useEffect, useState } = await import('react');
  return {
    useLiveQuery: (query: () => Promise<unknown>) => {
      // Run the real query once, against the stubbed tables below.
      const [pending] = useState(query);
      const [value, setValue] = useState<unknown>();
      useEffect(() => {
        void pending.then(setValue);
      }, [pending]);
      return value;
    },
  };
});
vi.mock('@ops-dashboard/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@ops-dashboard/core')>()),
  getDb: () => ({
    tasks: { toArray: async () => mocks.tasks },
    projects: { toArray: async () => [] },
    organizations: { toArray: async () => [] },
    settings: { get: async () => undefined },
  }),
}));
vi.mock('@dnd-kit/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dnd-kit/core')>();
  return {
    ...actual,
    // Capture the board's drop handler so the test can drop without a pointer.
    DndContext: (props: { onDragEnd?: (event: DragEndEvent) => void; children?: ReactNode }) => {
      mocks.onDragEnd = props.onDragEnd;
      return createElement(actual.DndContext, null, props.children);
    },
  };
});
vi.mock('@/lib/tasks', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/tasks')>()),
  rescheduleTask: mocks.rescheduleTask,
}));

const { WeekBoard } = await import('./week-board');

afterEach(() => {
  cleanup();
  mocks.rescheduleTask.mockReset();
  mocks.tasks = [];
});

function drop(day: string) {
  mocks.onDragEnd?.({ active: { id: 'task-1' }, over: { id: day } } as unknown as DragEndEvent);
}

describe('WeekBoard drops', () => {
  it('says why a drop the validator refuses did not move the task', async () => {
    mocks.rescheduleTask.mockRejectedValue(
      new Error('Task recurrence end date cannot precede its first occurrence.'),
    );
    render(createElement(WeekBoard));

    await act(async () => drop('2026-09-30'));

    expect(mocks.rescheduleTask).toHaveBeenCalledWith('task-1', '2026-09-30');
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Could not move that task. Task recurrence end date cannot precede its first occurrence.',
    );
  });

  it('clears the message once a later drop succeeds', async () => {
    mocks.rescheduleTask.mockRejectedValueOnce(new Error('Nope.')).mockResolvedValue(undefined);
    render(createElement(WeekBoard));

    await act(async () => drop('2026-09-30'));
    await screen.findByRole('alert');
    await act(async () => drop('2026-10-01'));

    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('WeekBoard day columns', () => {
  it('heads each day with its full date and spells out the task count', async () => {
    render(createElement(WeekBoard));
    await screen.findAllByText('No scheduled work');

    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(7);
    // The visible "Mon" over "3" stays out of the name, so it reads once.
    expect(
      screen.getByRole('heading', { level: 2, name: format(new Date(), 'EEEE, MMMM d') }),
    ).toBeTruthy();
    expect(screen.getAllByText('0 tasks')).toHaveLength(7);
  });

  it('does not count or call the days empty before the tasks load', async () => {
    render(createElement(WeekBoard));

    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(7);
    expect(screen.queryByText('0 tasks')).toBeNull();
    expect(screen.queryByText('No scheduled work')).toBeNull();

    expect(await screen.findAllByText('No scheduled work')).toHaveLength(7);
  });
});

describe('WeekBoard day order', () => {
  // A day listed its tasks in database order, so a task created first at
  // 14:00 sat above one at 09:00 even though each card shows its time.
  it('lists a day by start time, with untimed tasks after the timed ones', async () => {
    const now = new Date();
    const at = (hour: number) =>
      new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour).toISOString();
    const base = { status: 'todo', priority: 0, scheduledFor: isoDay(now) };
    mocks.tasks = [
      { ...base, id: 'a', title: 'Untimed errand' },
      { ...base, id: 'b', title: 'Afternoon review', startAt: at(14) },
      { ...base, id: 'c', title: 'Morning standup', startAt: at(9) },
    ];
    render(createElement(WeekBoard));

    await screen.findByRole('button', { name: 'Open Morning standup' });
    const titles = screen
      .getAllByRole('button', { name: /^Open / })
      .map((card) => card.getAttribute('aria-label'));
    expect(titles).toEqual([
      'Open Morning standup',
      'Open Afternoon review',
      'Open Untimed errand',
    ]);
  });
});
