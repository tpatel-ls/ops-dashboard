// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Note } from '@ops-dashboard/core';

let notes: Partial<Note>[] = [];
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
  getDb: () => ({ notes: { toArray: async () => notes } }),
}));
const { deleteNote, updateNote } = vi.hoisted(() => ({ deleteNote: vi.fn(), updateNote: vi.fn() }));
vi.mock('@/lib/notes', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/notes')>()),
  deleteNote,
  updateNote,
}));

const { NotesView } = await import('./notes-view');

afterEach(() => {
  cleanup();
  notes = [];
  deleteNote.mockReset();
  updateNote.mockReset();
});

const note = (id: string, title: string, updatedAt: string) =>
  ({
    id,
    title,
    body: `${title} body`,
    tags: [],
    createdAt: updatedAt,
    updatedAt,
  }) as Partial<Note>;

async function confirmDelete(name: string) {
  const remove = await screen.findByRole('button', { name: `Delete note: ${name}` });
  remove.focus();
  fireEvent.click(remove);
  await act(async () => fireEvent.click(remove));
  await act(async () => refresh());
}

describe('NotesView focus after a note is deleted', () => {
  it('moves focus to the delete button of the note that takes its place', async () => {
    notes = [
      note('n-1', 'Pricing', '2026-12-02T12:00:00.000Z'),
      note('n-2', 'Hiring', '2026-12-01T12:00:00.000Z'),
    ];
    deleteNote.mockImplementation(async (id: string) => {
      notes = notes.filter((n) => n.id !== id);
    });
    render(createElement(NotesView));

    await confirmDelete('Pricing');

    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Delete note: Hiring' }),
    );
  });

  it('keeps focus on the notes area once the last note is deleted', async () => {
    notes = [note('n-1', 'Pricing', '2026-12-02T12:00:00.000Z')];
    deleteNote.mockImplementation(async () => {
      notes = [];
    });
    render(createElement(NotesView));

    await confirmDelete('Pricing');

    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement?.contains(screen.getByRole('button', { name: 'Add note' }))).toBe(
      true,
    );
  });

  it('leaves focus on a delete that fails', async () => {
    notes = [note('n-1', 'Pricing', '2026-12-02T12:00:00.000Z')];
    deleteNote.mockRejectedValueOnce(new Error('Database closed'));
    render(createElement(NotesView));

    await confirmDelete('Pricing');

    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Delete note: Pricing' }),
    );
  });
});

describe('NotesView review filter', () => {
  const flagged = (id: string, title: string, updatedAt: string) => ({
    ...note(id, title, updatedAt),
    flaggedForReview: true,
  });
  const cards = () =>
    screen
      .getAllByRole('button', { name: /^Delete note: / })
      .map((button) => button.getAttribute('aria-label')!.replace('Delete note: ', ''));

  async function unflag(name: string) {
    const button = screen.getByRole('button', { name: `Unflag note for review: ${name}` });
    button.focus();
    await act(async () => fireEvent.click(button));
    await act(async () => refresh());
  }

  it('lists only the flagged notes, and every note again once none is flagged', async () => {
    notes = [
      flagged('n-1', 'Pricing', '2026-12-03T12:00:00.000Z'),
      note('n-2', 'Hiring', '2026-12-02T12:00:00.000Z'),
      flagged('n-3', 'Roadmap', '2026-12-01T12:00:00.000Z'),
    ];
    updateNote.mockImplementation(async (id: string, patch: Partial<Note>) => {
      notes = notes.map((n) => (n.id === id ? { ...n, ...patch } : n));
    });
    render(createElement(NotesView));

    const filter = await screen.findByRole('button', { name: 'For review (2)' });
    expect(cards()).toEqual(['Pricing', 'Hiring', 'Roadmap']);
    fireEvent.click(filter);
    expect(filter.getAttribute('aria-pressed')).toBe('true');
    expect(cards()).toEqual(['Pricing', 'Roadmap']);

    // Unflagging takes the card out, so focus moves to the next flag button.
    await unflag('Pricing');
    expect(cards()).toEqual(['Roadmap']);
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Unflag note for review: Roadmap' }),
    );

    await unflag('Roadmap');
    expect(screen.queryByRole('button', { name: /^For review/ })).toBeNull();
    expect(cards()).toEqual(['Pricing', 'Hiring', 'Roadmap']);

    // The filter went with its button: flagging one again hides nothing.
    await act(async () =>
      fireEvent.click(screen.getByRole('button', { name: 'Flag note for review: Hiring' })),
    );
    await act(async () => refresh());
    expect(cards()).toEqual(['Pricing', 'Hiring', 'Roadmap']);
  });

  it('offers no filter when nothing is flagged', async () => {
    notes = [note('n-1', 'Pricing', '2026-12-02T12:00:00.000Z')];
    render(createElement(NotesView));
    await screen.findByRole('button', { name: 'Delete note: Pricing' });
    expect(screen.queryByRole('button', { name: /^For review/ })).toBeNull();
  });
});
