// @vitest-environment jsdom

import { act, cleanup, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '@ops-dashboard/core';
import type { Task } from '@ops-dashboard/core';

const mocks = vi.hoisted(() => ({ blocks: undefined as Task[] | undefined }));
vi.mock('dexie-react-hooks', () => ({ useLiveQuery: () => mocks.blocks }));
vi.mock('@/lib/use-settings', () => ({ useLiveSettings: () => DEFAULT_SETTINGS }));
vi.mock('@/lib/use-today', () => ({ useToday: () => '2026-09-21' }));

const { TodayRail } = await import('./today-rail');

const at = (hour: number) => new Date(2026, 8, 21, hour, 0, 0).toISOString();
const block = (id: string, hour: number, status: Task['status'] = 'todo') =>
  ({ id, title: id, status, startAt: at(hour), endAt: at(hour + 1) }) as Task;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 8, 21, 12, 0, 0));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  mocks.blocks = undefined;
});

describe('TodayRail', () => {
  it('does not claim there is no upcoming block before the tasks load', () => {
    render(createElement(TodayRail));

    expect(screen.queryByText('No upcoming time block')).toBeNull();
    expect(screen.getByText('Next block').nextElementSibling?.textContent).toBe('Loading');
  });

  it('says there is no upcoming block once the tasks load', () => {
    mocks.blocks = [block('Write report', 9)];
    render(createElement(TodayRail));

    expect(screen.getByText('Next block').nextElementSibling?.textContent).toBe(
      'No upcoming time block',
    );
  });

  it('marks a finished block as done and names the next open one', () => {
    mocks.blocks = [block('Write report', 13, 'done'), block('Call vendor', 15)];
    render(createElement(TodayRail));

    const doneTitle = screen.getByText('Write report');
    expect(doneTitle.className).toContain('line-through');
    expect(doneTitle.nextElementSibling?.textContent).toBe('13:00 to 14:00 · done');
    expect(screen.getByText('Call vendor').nextElementSibling?.textContent).toBe('15:00 to 16:00');
    expect(screen.getByText('Next block').nextElementSibling?.textContent).toBe(
      '15:00 · Call vendor',
    );
  });

  // Every block spanned the rail's full width, so one that overlapped another
  // was drawn on top of it and hid it.
  it('sets overlapping blocks side by side and leaves the others full width', () => {
    mocks.blocks = [block('Standup', 9), block('Review', 9), block('Lunch', 12)];
    render(createElement(TodayRail));

    const card = (title: string) => screen.getByText(title).parentElement!;
    // jsdom rewrites calc() text, so compare the blocks with each other.
    expect(card('Standup').style.left).not.toBe(card('Review').style.left);
    expect(card('Standup').style.width).toBe(card('Review').style.width);
    expect([card('Standup').style.left, card('Review').style.left]).toContain(
      card('Lunch').style.left,
    );
    expect(card('Lunch').style.width).not.toBe(card('Standup').style.width);
  });

  it('keeps its clock and next block current on a page left open', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 8, 21, 12, 59, 0));
    mocks.blocks = [block('Write report', 13), block('Call vendor', 15)];
    render(createElement(TodayRail));
    expect(screen.getByText('12:59')).toBeTruthy();
    expect(screen.getByText('Next block').nextElementSibling?.textContent).toBe(
      '13:00 · Write report',
    );

    act(() => vi.advanceTimersByTime(60_000));
    act(() => vi.advanceTimersByTime(60_000));

    expect(screen.getByText('13:01')).toBeTruthy();
    expect(screen.getByText('Next block').nextElementSibling?.textContent).toBe(
      '15:00 · Call vendor',
    );
  });
});
