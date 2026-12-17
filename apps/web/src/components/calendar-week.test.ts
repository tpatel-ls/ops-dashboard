// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import { isoDay } from '@ops-dashboard/core';
import type { Task } from '@ops-dashboard/core';
import { addDays, format } from 'date-fns';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const now = new Date();
const today = isoDay(now);
const farAway = isoDay(addDays(new Date(), 60));

function task(overrides: Partial<Task>): Task {
  return {
    id: overrides.title ?? 'task',
    title: 'Task',
    status: 'todo',
    priority: 'medium',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  } as Task;
}

const tasks: Task[] = [
  task({ title: 'Plan offsite', scheduledFor: today }),
  task({ title: 'File taxes', dueAt: today }),
  task({ title: 'Next quarter', scheduledFor: farAway }),
  task({
    title: 'Standup',
    startAt: new Date(now.getFullYear(), now.getMonth(), now.getDate(), 9, 30).toISOString(),
  }),
  task({
    title: 'Review',
    startAt: new Date(now.getFullYear(), now.getMonth(), now.getDate(), 9, 45).toISOString(),
    endAt: new Date(now.getFullYear(), now.getMonth(), now.getDate(), 10, 15).toISOString(),
  }),
  task({
    title: 'Far block',
    startAt: addDays(
      new Date(now.getFullYear(), now.getMonth(), now.getDate(), 9, 30),
      60,
    ).toISOString(),
  }),
  task({
    title: 'Lunch',
    startAt: new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12, 0).toISOString(),
  }),
];

vi.mock('dexie-react-hooks', async () => {
  const { useEffect, useState } = await import('react');
  return {
    useLiveQuery: (query: () => Promise<unknown>) => {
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
    tasks: { toArray: async () => tasks },
    projects: { toArray: async () => [] },
    organizations: { toArray: async () => [] },
    settings: { get: async () => undefined },
  }),
}));

const { CalendarWeek } = await import('./calendar-week');

afterEach(cleanup);

describe('CalendarWeek desktop grid', () => {
  // The grid only had hour rows, so a task scheduled or due on a day with no
  // time block showed in the mobile agenda but nowhere on desktop.
  it('lists untimed scheduled and due tasks in an all-day row', async () => {
    render(createElement(CalendarWeek));

    expect(await screen.findByText('All day')).toBeTruthy();
    const day = format(now, 'EEEE, MMMM d');
    expect(screen.getByRole('button', { name: `Plan offsite, scheduled ${day}` })).toBeTruthy();
    expect(screen.getByRole('button', { name: `File taxes, due ${day}` })).toBeTruthy();
    // Outside the shown week: neither the agenda nor the grid lists it.
    expect(screen.queryByText('Next quarter')).toBeNull();
  });

  // A grid cell has no day of its own, so a block named only by its visible
  // text ("Standup 09:30") was the same for every day of the week.
  it('names a time block by its day and start time', async () => {
    render(createElement(CalendarWeek));

    const day = format(now, 'EEEE, MMMM d');
    expect(await screen.findByRole('button', { name: `Standup, ${day}, 09:30` })).toBeTruthy();
  });

  // Every block spanned the full day width, so a block overlapping another was
  // drawn on top of it and the one underneath could not be read or clicked.
  it('sets overlapping blocks side by side and leaves the others full width', async () => {
    render(createElement(CalendarWeek));

    const day = format(now, 'EEEE, MMMM d');
    const standup = await screen.findByRole('button', { name: `Standup, ${day}, 09:30` });
    const review = screen.getByRole('button', { name: `Review, ${day}, 09:45` });
    const lunch = screen.getByRole('button', { name: `Lunch, ${day}, 12:00` });

    // jsdom rewrites calc() text, so compare the blocks with each other.
    expect(standup.style.left).not.toBe(review.style.left);
    expect(standup.style.width).toBe(review.style.width);
    expect(lunch.style.left).toBe(standup.style.left);
    expect(lunch.style.width).not.toBe(standup.style.width);
  });

  it('draws only the time blocks that start in the shown week', async () => {
    render(createElement(CalendarWeek));

    const day = format(now, 'EEEE, MMMM d');
    expect(await screen.findByRole('button', { name: `Standup, ${day}, 09:30` })).toBeTruthy();
    expect(screen.queryByText('Far block')).toBeNull();
  });
});

describe('CalendarWeek mobile agenda', () => {
  it('does not call the days empty before the tasks load', async () => {
    render(createElement(CalendarWeek));

    expect(screen.queryByText('No scheduled work')).toBeNull();
    expect(
      screen
        .getByRole('region', { name: format(now, 'EEEE, MMMM d') })
        .getAttribute('aria-current'),
    ).toBe('date');

    // Once loaded, the days without tasks say so again.
    expect((await screen.findAllByText('No scheduled work')).length).toBeGreaterThan(0);
  });
});
