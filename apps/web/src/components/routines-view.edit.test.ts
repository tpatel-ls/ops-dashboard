// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Domain, Routine } from '@ops-dashboard/core';

let routines: Partial<Routine>[] = [];
let domains: Partial<Domain>[] = [];
let refresh: () => void = () => {};

vi.mock('dexie-react-hooks', async () => {
  const { useEffect, useState } = await import('react');
  return {
    useLiveQuery: (query: () => Promise<unknown>, deps: unknown[] = []) => {
      const [value, setValue] = useState<unknown>();
      useEffect(() => {
        const run = () => void query().then(setValue);
        // The view's own query is the one a write refreshes.
        if (query.toString().includes('routineChecks')) refresh = run;
        run();
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, deps);
      return value;
    },
  };
});
vi.mock('@ops-dashboard/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@ops-dashboard/core')>()),
  getDb: () => ({
    routines: { toArray: async () => routines },
    routineChecks: { toArray: async () => [] },
    domains: { toArray: async () => domains },
  }),
}));
const { updateRoutine } = vi.hoisted(() => ({ updateRoutine: vi.fn() }));
vi.mock('@/lib/routines', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/routines')>()),
  updateRoutine,
}));

const { RoutinesView } = await import('./routines-view');

const stretch: Partial<Routine> = {
  id: 'r1',
  name: 'Strech',
  timeOfDay: 'morning',
  kind: 'ongoing',
  startDate: '2026-01-01',
};

afterEach(() => {
  cleanup();
  updateRoutine.mockReset();
  domains = [];
});

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: string) =>
  act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });
async function openEditor(routine: Partial<Routine>) {
  routines = [routine];
  render(createElement(RoutinesView));
  fireEvent.click(await screen.findByRole('button', { name: `Edit routine: ${routine.name}` }));
}

describe('RoutinesView edit', () => {
  it('saves only the edited field', async () => {
    await openEditor(stretch);
    type('Routine name', 'Stretch');
    await press('Save');

    expect(updateRoutine).toHaveBeenCalledWith('r1', { name: 'Stretch' });
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Edit routine: Strech' }),
    );
  });

  it('keeps focus on the routine when a new time of day moves it', async () => {
    updateRoutine.mockImplementation(async (_id: string, patch: Partial<Routine>) => {
      routines = [{ ...stretch, ...patch }];
      refresh();
    });
    await openEditor(stretch);
    type('Routine time of day', 'evening');
    await press('Save');

    expect(updateRoutine).toHaveBeenCalledWith('r1', { timeOfDay: 'evening' });
    expect(await screen.findByRole('heading', { name: 'Evening' })).toBeTruthy();
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Edit routine: Strech' }),
    );
  });

  it('offers a length only for a fixed routine and refuses one that is not whole days', async () => {
    await openEditor(stretch);
    expect(screen.queryByLabelText('Duration (days)')).toBeNull();
    cleanup();

    await openEditor({ ...stretch, kind: 'fixed', durationDays: 30 });
    type('Duration (days)', '2.5');
    fireEvent.submit(screen.getByRole('form', { name: 'Edit routine: Strech' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Could not save this routine. Your changes are still here. Enter a duration of 1 to 365 whole days.',
    );
    expect(updateRoutine).not.toHaveBeenCalled();

    type('Duration (days)', '45');
    await press('Save');
    expect(updateRoutine).toHaveBeenCalledWith('r1', { durationDays: 45 });
  });

  it('clears the domain and keeps an archived one it still belongs to on offer', async () => {
    domains = [
      { id: 'work', name: 'Work' },
      { id: 'old', name: 'Old Show', archivedAt: '2026-10-01T00:00:00.000Z' },
    ];
    await openEditor({ ...stretch, domainId: 'old' });
    const select = screen.getByLabelText('Routine domain') as HTMLSelectElement;
    expect(Array.from(select.options).map((option) => option.textContent)).toEqual([
      'No domain',
      'Work',
      'Old Show (archived)',
    ]);
    type('Routine domain', '');
    await press('Save');
    expect(updateRoutine).toHaveBeenCalledWith('r1', { domainId: undefined });
  });
});
