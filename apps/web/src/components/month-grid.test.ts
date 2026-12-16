// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { format } from 'date-fns';
import { isoDay } from '@ops-dashboard/core';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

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
const mocks = vi.hoisted(() => ({ tasks: [] as unknown[] }));
vi.mock('@ops-dashboard/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@ops-dashboard/core')>()),
  getDb: () => ({
    tasks: { toArray: async () => mocks.tasks },
    projects: { toArray: async () => [] },
    organizations: { toArray: async () => [] },
    settings: { get: async () => undefined },
  }),
}));

const { MonthGrid } = await import('./month-grid');

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  mocks.tasks = [];
});

function dayButton(day: Date) {
  return screen.getByRole('button', { name: `${format(day, 'MMMM d')}, 0 tasks` });
}

describe('MonthGrid', () => {
  // The selected day and today were marked only by a ring and a filled
  // circle, so a screen reader could not tell which day the detail pane showed.
  it('exposes the selected day and today to assistive technology', async () => {
    render(createElement(MonthGrid));
    const today = new Date();
    await screen.findByRole('button', { name: `${format(today, 'MMMM d')}, 0 tasks` });
    const other = new Date(today.getFullYear(), today.getMonth(), today.getDate() === 1 ? 2 : 1);

    expect(dayButton(today).getAttribute('aria-current')).toBe('date');
    expect(dayButton(today).getAttribute('aria-pressed')).toBe('true');
    expect(dayButton(other).getAttribute('aria-current')).toBeNull();
    expect(dayButton(other).getAttribute('aria-pressed')).toBe('false');

    fireEvent.click(dayButton(other));

    expect(dayButton(other).getAttribute('aria-pressed')).toBe('true');
    expect(dayButton(today).getAttribute('aria-pressed')).toBe('false');
    expect(dayButton(today).getAttribute('aria-current')).toBe('date');
  });

  it('marks and selects the new day after midnight on a page left open', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 5, 23, 59, 30));
    render(createElement(MonthGrid));
    await act(async () => vi.advanceTimersByTimeAsync(0));
    const nov5 = new Date(2026, 10, 5);
    const nov6 = new Date(2026, 10, 6);
    expect(dayButton(nov5).getAttribute('aria-current')).toBe('date');

    await act(async () => vi.advanceTimersByTimeAsync(31_000));

    expect(dayButton(nov6).getAttribute('aria-current')).toBe('date');
    expect(dayButton(nov6).getAttribute('aria-pressed')).toBe('true');
    expect(dayButton(nov5).getAttribute('aria-current')).toBeNull();
  });

  it('does not call a day empty before the tasks load', async () => {
    render(createElement(MonthGrid));
    const today = new Date();

    expect(screen.getByRole('button', { name: format(today, 'MMMM d') })).toBeTruthy();
    expect(screen.queryByText('Nothing scheduled.')).toBeNull();
    expect(screen.getByText('Loading tasks.')).toBeTruthy();

    expect(await screen.findByText('Nothing scheduled.')).toBeTruthy();
    expect(dayButton(today)).toBeTruthy();
  });

  // The grid keeps finished tasks but drew them exactly like open work, in
  // both the day cell and the day detail list.
  it('marks a finished task as done in the day cell and the day detail', async () => {
    const today = isoDay(new Date());
    const base = { status: 'todo', priority: 0, scheduledFor: today };
    mocks.tasks = [
      { ...base, id: 'a', title: 'Send invoice', status: 'done' },
      { ...base, id: 'b', title: 'Book flights' },
    ];
    render(createElement(MonthGrid));

    await screen.findAllByText('Book flights');
    // jsdom pads nested spans with spaces when it computes a name, so compare
    // the text a screen reader reads out instead.
    const detail = screen.getAllByRole('button').map((button) => button.textContent);
    expect(detail).toContain('Send invoice, done');
    expect(detail).toContain('Book flights');
    // The day cell preview and the detail list each strike the title through.
    const struck = [...document.querySelectorAll('.line-through')].map((el) => el.textContent);
    expect(struck).toEqual(['Send invoice', 'Send invoice, done']);
  });

  it('orders a day by start time in the day detail, with untimed tasks last', async () => {
    const now = new Date();
    const at = (hour: number) =>
      new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour).toISOString();
    const base = { status: 'todo', priority: 0, scheduledFor: isoDay(now) };
    mocks.tasks = [
      { ...base, id: 'a', title: 'Untimed errand' },
      { ...base, id: 'b', title: 'Afternoon review', startAt: at(14) },
      { ...base, id: 'c', title: 'Morning standup', startAt: at(9) },
    ];
    render(createElement(MonthGrid));

    const list = (await screen.findAllByRole('list')).at(-1)!;
    expect([...list.querySelectorAll('li')].map((item) => item.textContent)).toEqual([
      'Morning standup',
      'Afternoon review',
      'Untimed errand',
    ]);
  });
});
