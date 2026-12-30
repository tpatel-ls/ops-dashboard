// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Routine } from '@ops-dashboard/core';

let routines: Partial<Routine>[] = [];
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
    routines: { toArray: async () => routines },
    routineChecks: { toArray: async () => [] },
    domains: { toArray: async () => [] },
  }),
}));
const { archiveRoutine, deleteRoutine, restoreRoutine } = vi.hoisted(() => ({
  restoreRoutine: vi.fn(),
  archiveRoutine: vi.fn(),
  deleteRoutine: vi.fn(),
}));
vi.mock('@/lib/routines', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/routines')>()),
  archiveRoutine,
  deleteRoutine,
  restoreRoutine,
}));

const { RoutinesView } = await import('./routines-view');

afterEach(() => {
  cleanup();
  routines = [];
  archiveRoutine.mockReset();
  deleteRoutine.mockReset();
  restoreRoutine.mockReset();
});

const routine = (id: string, name: string, timeOfDay: string) =>
  ({ id, name, timeOfDay, kind: 'ongoing', startDate: '2026-01-01' }) as Partial<Routine>;

async function activateTwice(name: string) {
  const button = await screen.findByRole('button', { name });
  button.focus();
  fireEvent.click(button);
  await act(async () => fireEvent.click(button));
  await act(async () => refresh());
}

describe('RoutinesView focus after a routine leaves the active list', () => {
  it('moves focus to the next routine’s archive button after a confirmed archive', async () => {
    routines = [routine('r-1', 'Stretch', 'morning'), routine('r-2', 'Read', 'evening')];
    archiveRoutine.mockImplementation(async (id: string) => {
      routines = routines.map((r) =>
        r.id === id ? { ...r, archivedAt: '2026-12-10T12:00:00.000Z' } : r,
      );
    });
    render(createElement(RoutinesView));

    await activateTwice('Archive routine: Stretch');

    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Archive routine: Read' }),
    );
  });

  it('moves focus to the next routine’s delete button after a confirmed delete', async () => {
    routines = [routine('r-1', 'Stretch', 'morning'), routine('r-2', 'Read', 'morning')];
    deleteRoutine.mockImplementation(async (id: string) => {
      routines = routines.filter((r) => r.id !== id);
    });
    render(createElement(RoutinesView));

    await activateTwice('Delete routine: Stretch');

    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Delete routine: Read' }),
    );
  });

  it('leaves focus on a delete that fails', async () => {
    routines = [routine('r-1', 'Stretch', 'morning')];
    deleteRoutine.mockRejectedValueOnce(new Error('Database closed'));
    render(createElement(RoutinesView));

    await activateTwice('Delete routine: Stretch');

    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Delete routine: Stretch' }),
    );
  });
});

describe('RoutinesView restore', () => {
  it('brings an archived routine back and moves focus to the next one', async () => {
    routines = [
      { ...routine('r-1', 'Stretch', 'morning'), archivedAt: '2026-12-01T12:00:00.000Z' },
      { ...routine('r-2', 'Read', 'evening'), archivedAt: '2026-12-01T12:00:00.000Z' },
    ];
    restoreRoutine.mockImplementation(async (id: string) => {
      routines = routines.map((row) => (row.id === id ? { ...row, archivedAt: undefined } : row));
    });
    render(createElement(RoutinesView));
    fireEvent.click(await screen.findByRole('button', { name: /^Archived/ }));

    const restore = screen.getByRole('button', { name: 'Restore Stretch' });
    restore.focus();
    await act(async () => fireEvent.click(restore));
    await act(async () => refresh());

    expect(screen.getByRole('button', { name: 'Archive routine: Stretch' })).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Restore Read' }));
  });

  it('reports a restore that fails', async () => {
    routines = [
      { ...routine('r-1', 'Stretch', 'morning'), archivedAt: '2026-12-01T12:00:00.000Z' },
    ];
    restoreRoutine.mockRejectedValueOnce(new Error('Database closed'));
    render(createElement(RoutinesView));
    fireEvent.click(await screen.findByRole('button', { name: /^Archived/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Restore Stretch' }));

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Could not restore this routine. Database closed',
    );
  });
});
