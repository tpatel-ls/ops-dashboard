// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FoodLog } from '@ops-dashboard/core';

const processBrainDump =
  vi.fn<(raw: string, source: string, onFailed?: (text: string) => void) => Promise<unknown[]>>();
let voiceError: string | null = null;
const deleteFoodLog = vi.fn(async () => {});
const updateFoodLog = vi.fn(async () => {});

// The day's log has loaded and is empty, so the only status is the quick log's.
vi.mock('dexie-react-hooks', () => ({ useLiveQuery: () => [] }));
vi.mock('@/lib/route-items', () => ({ FOOD_LOG_PREFIX: '(food log) ', processBrainDump }));
vi.mock('@/lib/food-logs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/food-logs')>()),
  deleteFoodLog,
  updateFoodLog,
}));
vi.mock('@/lib/use-voice-input', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/use-voice-input')>()),
  useVoiceInput: () => ({
    available: false,
    listening: false,
    transcribing: false,
    error: voiceError,
    toggle: vi.fn(),
  }),
}));

const { FoodLogRow, FoodView } = await import('./food-view');

const foodLog = {
  id: 'log-1',
  date: '2026-11-26',
  mealType: 'breakfast',
  description: 'Two eggs',
  items: [],
  totalCalories: 140,
  createdAt: '2026-11-26T08:00:00.000Z',
  updatedAt: '2026-11-26T08:00:00.000Z',
  version: 1,
  deviceId: 'device-1',
} as FoodLog;

afterEach(() => {
  cleanup();
  voiceError = null;
  vi.useRealTimers();
  processBrainDump.mockReset();
  deleteFoodLog.mockClear();
  updateFoodLog.mockClear();
});

describe('FoodView day', () => {
  it('moves on to the new day at midnight on a page left open', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 5, 23, 59, 30));
    render(createElement(FoodView));
    await act(async () => vi.advanceTimersByTimeAsync(0));
    expect(screen.getByText('Thursday, Nov 5')).toBeTruthy();

    await act(async () => vi.advanceTimersByTimeAsync(31_000));

    // Quick log files meals under the current time, so the view has to follow
    // the day or a meal logged after midnight seems to vanish.
    expect(screen.getByText('Friday, Nov 6')).toBeTruthy();
    expect(screen.queryByText('Thursday, Nov 5')).toBeNull();
  });

  it('keeps a day the user picked when midnight passes', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 5, 23, 59, 30));
    render(createElement(FoodView));
    await act(async () => vi.advanceTimersByTimeAsync(0));
    fireEvent.click(screen.getByRole('button', { name: 'Previous day' }));
    expect(screen.getByText('Wednesday, Nov 4')).toBeTruthy();

    await act(async () => vi.advanceTimersByTimeAsync(31_000));

    expect(screen.getByText('Wednesday, Nov 4')).toBeTruthy();
  });

  it('names the year once the user pages back into last year', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 0, 1, 9, 0));
    render(createElement(FoodView));
    await act(async () => vi.advanceTimersByTimeAsync(0));
    expect(screen.getByText('Thursday, Jan 1')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Previous day' }));

    expect(screen.getByText('Wednesday, Dec 31, 2025')).toBeTruthy();
  });
});

describe('FoodView quick log', () => {
  it('returns focus to the field after a meal is logged', async () => {
    render(createElement(FoodView));
    const input = screen.getByRole<HTMLInputElement>('textbox', { name: 'Log food' });
    // Browsers blur a focused input when it becomes disabled while the meal is
    // parsed; jsdom does not, so the log stands in for that focus loss.
    processBrainDump.mockImplementation(async () => {
      input.blur();
      return [{ recordType: 'foodLog' }];
    });

    input.focus();
    fireEvent.change(input, { target: { value: '2 eggs' } });
    await act(async () => {
      fireEvent.submit(input.form!);
    });

    expect(processBrainDump).toHaveBeenCalledWith(
      '(food log) 2 eggs',
      'text',
      expect.any(Function),
    );
    expect(input.value).toBe('');
    expect(document.activeElement).toBe(input);
  });

  it('leaves focus alone when the field was not focused at submit', async () => {
    render(createElement(FoodView));
    const input = screen.getByRole<HTMLInputElement>('textbox', { name: 'Log food' });
    processBrainDump.mockResolvedValue([]);

    fireEvent.change(input, { target: { value: '2 eggs' } });
    await act(async () => {
      fireEvent.submit(input.form!);
    });

    expect(processBrainDump).toHaveBeenCalled();
    expect(document.activeElement).not.toBe(input);
  });

  it('keeps the entry and says so when nothing could be logged', async () => {
    render(createElement(FoodView));
    const input = screen.getByRole<HTMLInputElement>('textbox', { name: 'Log food' });
    processBrainDump.mockResolvedValue([]);

    fireEvent.change(input, { target: { value: '2 eggs' } });
    await act(async () => {
      fireEvent.submit(input.form!);
    });

    expect(input.value).toBe('2 eggs');
    expect(screen.getByRole('status').textContent).toMatch(/Nothing was logged/);
  });

  it('keeps only the items that failed when the rest were logged', async () => {
    render(createElement(FoodView));
    const input = screen.getByRole<HTMLInputElement>('textbox', { name: 'Log food' });
    processBrainDump.mockImplementation(async (_raw, _source, onFailed) => {
      onFailed?.('toast');
      return [{ recordType: 'foodLog' }];
    });

    fireEvent.change(input, { target: { value: '2 eggs and toast' } });
    await act(async () => {
      fireEvent.submit(input.form!);
    });

    expect(input.value).toBe('toast');
    expect(screen.getByRole('status').textContent).toMatch(/Could not log 1 item\./);
  });

  it('says a meal went under today while another day is open', async () => {
    render(createElement(FoodView));
    fireEvent.click(screen.getByRole('button', { name: 'Previous day' }));
    const input = screen.getByRole<HTMLInputElement>('textbox', { name: 'Log food' });
    processBrainDump.mockResolvedValue([{ recordType: 'foodLog' }]);

    fireEvent.change(input, { target: { value: '2 eggs' } });
    await act(async () => {
      fireEvent.submit(input.form!);
    });

    expect(screen.getByRole('status').textContent).toBe('Logged under today.');
  });

  it('says where an entry went when it was not read as food', async () => {
    render(createElement(FoodView));
    const input = screen.getByRole<HTMLInputElement>('textbox', { name: 'Log food' });
    processBrainDump.mockResolvedValue([{ recordType: 'foodLog' }, { recordType: 'task' }]);

    fireEvent.change(input, { target: { value: '2 eggs, buy more eggs' } });
    await act(async () => {
      fireEvent.submit(input.form!);
    });

    expect(screen.getByRole('status').textContent).toContain('Look in Tasks');
  });

  it('keeps the entry when the local database cannot be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(createElement(FoodView));
    const input = screen.getByRole<HTMLInputElement>('textbox', { name: 'Log food' });
    processBrainDump.mockRejectedValue(new Error('database closed'));

    fireEvent.change(input, { target: { value: '2 eggs' } });
    await act(async () => {
      fireEvent.submit(input.form!);
    });

    expect(input.value).toBe('2 eggs');
    expect(screen.getByRole('status').textContent).toMatch(/Nothing was logged/);
  });

  it('says why dictation failed', () => {
    voiceError = 'Microphone access was not available.';
    render(createElement(FoodView));

    expect(screen.getByRole('alert').textContent).toBe('Microphone access was not available.');
  });

  it('announces when the meal was saved as a task because the AI is offline', async () => {
    render(createElement(FoodView));
    const input = screen.getByRole<HTMLInputElement>('textbox', { name: 'Log food' });
    processBrainDump.mockResolvedValue([{ aiOffline: true }]);

    fireEvent.change(input, { target: { value: '2 eggs' } });
    await act(async () => {
      fireEvent.submit(input.form!);
    });

    expect(screen.getByRole('status').textContent).toContain('AI offline');
  });
});

describe('FoodLogRow', () => {
  it('deletes the entry only on a second activation', () => {
    render(createElement('ul', null, createElement(FoodLogRow, { log: foodLog })));

    fireEvent.click(screen.getByRole('button', { name: 'Delete Two eggs' }));
    expect(deleteFoodLog).not.toHaveBeenCalled();

    fireEvent.click(
      screen.getByRole('button', { name: 'Delete Two eggs. Activate again to confirm' }),
    );
    expect(deleteFoodLog).toHaveBeenCalledWith('log-1');
  });

  it('cancels the pending delete when focus leaves the button', () => {
    render(createElement('ul', null, createElement(FoodLogRow, { log: foodLog })));
    const button = screen.getByRole('button', { name: 'Delete Two eggs' });

    fireEvent.click(button);
    fireEvent.blur(button);
    fireEvent.click(button);

    expect(deleteFoodLog).not.toHaveBeenCalled();
  });

  it('reports a delete that fails instead of doing nothing', async () => {
    deleteFoodLog.mockRejectedValueOnce(new Error('Database closed'));
    render(createElement('ul', null, createElement(FoodLogRow, { log: foodLog })));
    fireEvent.click(screen.getByRole('button', { name: 'Delete Two eggs' }));
    fireEvent.click(
      screen.getByRole('button', { name: 'Delete Two eggs. Activate again to confirm' }),
    );

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Could not delete this entry. Database closed',
    );
  });

  it('reports a meal move that fails', async () => {
    updateFoodLog.mockRejectedValueOnce(new TypeError('boom'));
    render(createElement('ul', null, createElement(FoodLogRow, { log: foodLog })));
    fireEvent.change(screen.getByRole('combobox', { name: 'Meal type: Two eggs' }), {
      target: { value: 'lunch' },
    });

    expect(updateFoodLog).toHaveBeenCalledWith('log-1', { mealType: 'lunch' });
    expect((await screen.findByRole('alert')).textContent).toBe('Could not move this entry.');
  });

  it('names its meal type select after the entry it moves', () => {
    render(createElement('ul', null, createElement(FoodLogRow, { log: foodLog })));

    const select = screen.getByRole('combobox', { name: 'Meal type: Two eggs' });
    expect((select as HTMLSelectElement).value).toBe('breakfast');
  });

  it('shows a synced meal type it does not know as the Snack group it is filed under', () => {
    const log = { ...foodLog, mealType: 'brunch' } as unknown as FoodLog;
    render(createElement('ul', null, createElement(FoodLogRow, { log })));

    const select = screen.getByRole('combobox', { name: 'Meal type: Two eggs' });
    expect((select as HTMLSelectElement).value).toBe('snack');
  });
});

describe('FoodLogRow editing', () => {
  const press = (name: string) =>
    act(async () => {
      fireEvent.click(screen.getByRole('button', { name }));
    });

  it('moves an entry to the day it was eaten without sending untouched fields', async () => {
    render(createElement(FoodLogRow, { log: foodLog }));
    await press('Edit Two eggs');
    fireEvent.change(screen.getByLabelText('Day eaten'), { target: { value: '2026-11-25' } });
    await press('Save');

    expect(updateFoodLog).toHaveBeenCalledWith('log-1', { date: '2026-11-25' });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Edit Two eggs' }));
  });

  it('keeps the edit open when the save fails', async () => {
    updateFoodLog.mockRejectedValueOnce(new Error('Database closed'));
    render(createElement(FoodLogRow, { log: foodLog }));
    await press('Edit Two eggs');
    fireEvent.change(screen.getByLabelText('Food description'), {
      target: { value: 'Three eggs' },
    });
    await press('Save');

    expect(screen.getByRole('alert').textContent).toBe(
      'Could not save this entry. Your changes are still here. Database closed',
    );
    expect((screen.getByLabelText('Food description') as HTMLInputElement).value).toBe(
      'Three eggs',
    );
  });
});

describe('FoodLogRow calorie correction', () => {
  const eggs = { name: 'Eggs', quantity: '2', calories: 140, protein: 12 };
  const toast = { name: 'Toast', calories: 900 };
  const log = { ...foodLog, items: [eggs, toast], totalCalories: 1040 } as FoodLog;
  const press = (name: string) =>
    act(async () => {
      fireEvent.click(screen.getByRole('button', { name }));
    });

  it('saves the corrected item and leaves the others as estimated', async () => {
    render(createElement(FoodLogRow, { log }));
    await press('Edit Two eggs');
    fireEvent.change(screen.getByLabelText('Toast (kcal)'), { target: { value: '90' } });
    await press('Save');

    expect(updateFoodLog).toHaveBeenCalledWith('log-1', {
      items: [eggs, { ...toast, calories: 90 }],
    });
  });

  it('asks for a number instead of storing an emptied field as zero', async () => {
    render(createElement(FoodLogRow, { log }));
    await press('Edit Two eggs');
    fireEvent.change(screen.getByLabelText('Toast (kcal)'), { target: { value: '' } });
    await press('Save');

    expect(updateFoodLog).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toBe(
      'Could not save this entry. Your changes are still here. Enter the calories for Toast.',
    );
  });
});
