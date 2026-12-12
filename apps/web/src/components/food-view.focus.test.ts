// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FoodLog } from '@ops-dashboard/core';

let logs: Partial<FoodLog>[] = [];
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
    foodLogs: {
      toArray: async () => logs,
      // The week trend reads the same rows by date.
      where: () => ({ anyOf: () => ({ toArray: async () => logs }) }),
    },
  }),
}));
const { deleteFoodLog, updateFoodLog } = vi.hoisted(() => ({
  deleteFoodLog: vi.fn(),
  updateFoodLog: vi.fn(),
}));
vi.mock('@/lib/food-logs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/food-logs')>()),
  deleteFoodLog,
  updateFoodLog,
}));
vi.mock('@/lib/use-today', () => ({ useToday: () => '2026-12-10' }));

const { FoodView } = await import('./food-view');

afterEach(() => {
  cleanup();
  logs = [];
  deleteFoodLog.mockReset();
  updateFoodLog.mockReset();
});

const log = (id: string, description: string, mealType: FoodLog['mealType'], at: string) =>
  ({
    id,
    date: '2026-12-10',
    mealType,
    description,
    items: [],
    totalCalories: 100,
    createdAt: at,
    updatedAt: at,
  }) as Partial<FoodLog>;

async function confirmDelete(description: string) {
  const remove = await screen.findByRole('button', { name: `Delete ${description}` });
  remove.focus();
  fireEvent.click(remove);
  await act(async () => fireEvent.click(remove));
  await act(async () => refresh());
}

describe('FoodView focus after an entry is deleted', () => {
  it('moves focus to the next entry’s delete button, even in the next meal', async () => {
    logs = [
      log('f-1', 'Two eggs', 'breakfast', '2026-12-10T14:00:00.000Z'),
      log('f-2', 'Soup', 'lunch', '2026-12-10T18:00:00.000Z'),
    ];
    deleteFoodLog.mockImplementation(async (id: string) => {
      logs = logs.filter((l) => l.id !== id);
    });
    render(createElement(FoodView));

    await confirmDelete('Two eggs');

    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Delete Soup' }));
  });

  it('keeps focus on the day’s entries area once the last entry is deleted', async () => {
    logs = [log('f-1', 'Two eggs', 'breakfast', '2026-12-10T14:00:00.000Z')];
    deleteFoodLog.mockImplementation(async () => {
      logs = [];
    });
    render(createElement(FoodView));

    await confirmDelete('Two eggs');

    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement?.textContent).toContain('AI estimates calories');
  });
});

describe('FoodView focus after an entry changes meal', () => {
  it('keeps focus on the entry’s meal picker under its new heading', async () => {
    logs = [log('f-1', 'Two eggs', 'breakfast', '2026-12-10T14:00:00.000Z')];
    updateFoodLog.mockImplementation(async (id: string, patch: Partial<FoodLog>) => {
      logs = logs.map((l) => (l.id === id ? { ...l, ...patch } : l));
    });
    render(createElement(FoodView));
    const picker = await screen.findByRole('combobox', { name: 'Meal type: Two eggs' });
    picker.focus();

    await act(async () => fireEvent.change(picker, { target: { value: 'dinner' } }));
    await act(async () => refresh());

    expect(screen.getByRole('heading', { name: 'Dinner' })).toBeTruthy();
    expect(document.activeElement).toBe(
      screen.getByRole('combobox', { name: 'Meal type: Two eggs' }),
    );
  });
});
