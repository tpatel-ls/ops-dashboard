// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Whiteboard } from '@ops-dashboard/core';

let whiteboards: Partial<Whiteboard>[] = [];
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
  getDb: () => ({ whiteboards: { toArray: async () => whiteboards } }),
}));
const { softDeleteWhiteboard } = vi.hoisted(() => ({ softDeleteWhiteboard: vi.fn() }));
vi.mock('@/lib/whiteboards', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/whiteboards')>()),
  softDeleteWhiteboard,
}));

const { WhiteboardList } = await import('./whiteboard-list');

afterEach(() => {
  cleanup();
  whiteboards = [];
  softDeleteWhiteboard.mockReset();
});

const board = (id: string, name: string, updatedAt: string) =>
  ({ id, name, createdAt: updatedAt, updatedAt }) as Partial<Whiteboard>;

async function confirmDelete(name: string) {
  const button = await screen.findByRole('button', { name: `Delete ${name}` });
  button.focus();
  fireEvent.click(button);
  await act(async () => fireEvent.click(button));
  await act(async () => refresh());
}

describe('WhiteboardList focus after a board is deleted', () => {
  it('moves focus to the next board’s delete button', async () => {
    whiteboards = [
      board('w-1', 'Roadmap', '2026-12-02T12:00:00.000Z'),
      board('w-2', 'Sketches', '2026-12-01T12:00:00.000Z'),
    ];
    softDeleteWhiteboard.mockImplementation(async (id: string) => {
      whiteboards = whiteboards.filter((w) => w.id !== id);
    });
    render(createElement(WhiteboardList));

    await confirmDelete('Roadmap');

    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Delete Sketches' }));
  });

  it('keeps focus in the whiteboards area once the last board is deleted', async () => {
    whiteboards = [board('w-1', 'Roadmap', '2026-12-02T12:00:00.000Z')];
    softDeleteWhiteboard.mockImplementation(async () => {
      whiteboards = [];
    });
    render(createElement(WhiteboardList));

    await confirmDelete('Roadmap');

    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement?.contains(screen.getByLabelText('Whiteboard name'))).toBe(true);
  });

  it('leaves focus on the button when the delete fails', async () => {
    whiteboards = [
      board('w-1', 'Roadmap', '2026-12-02T12:00:00.000Z'),
      board('w-2', 'Sketches', '2026-12-01T12:00:00.000Z'),
    ];
    softDeleteWhiteboard.mockRejectedValue(new Error('Database closed'));
    render(createElement(WhiteboardList));

    await confirmDelete('Roadmap');

    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Delete Roadmap' }));
  });
});
