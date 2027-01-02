// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('dexie-react-hooks', async () => {
  const { useEffect, useState: useValue } = await import('react');
  return {
    useLiveQuery: (query: () => Promise<unknown>) => {
      const [value, setValue] = useValue<unknown>();
      useEffect(() => {
        void query().then(setValue);
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, []);
      return value;
    },
  };
});

const stamps = { createdAt: '2026-12-01T12:00:00.000Z', updatedAt: '2026-12-01T12:00:00.000Z' };
const rows: Record<string, unknown[]> = {
  notes: [
    { id: 'n-1', title: 'Pricing', body: 'Raise the floor', tags: ['strategy'], ...stamps },
    { id: 'n-2', title: 'Hiring', body: 'Two engineers', tags: [], ...stamps },
  ],
  quotes: [
    { id: 'q-1', text: 'Stay hungry', author: 'Brand', thoughts: [], tags: [], ...stamps },
    {
      id: 'q-2',
      text: 'Less but better',
      thoughts: [{ id: 't-1', text: 'Applies to pricing', at: stamps.createdAt }],
      tags: [],
      ...stamps,
    },
  ],
  books: [
    { id: 'b-1', title: 'Dune', author: 'Herbert', status: 'reading', tags: [], ...stamps },
    { id: 'b-2', title: 'Emma', author: 'Austen', status: 'finished', tags: [], ...stamps },
  ],
  journalEntries: [
    { id: 'j-1', date: '2026-12-01', body: 'Long walk', tags: [], mediaUrls: [], ...stamps },
    { id: 'j-2', date: '2026-11-30', body: 'Board call', tags: [], mediaUrls: [], ...stamps },
  ],
};
vi.mock('@ops-dashboard/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@ops-dashboard/core')>()),
  getDb: () =>
    Object.fromEntries(
      Object.entries(rows).map(([table, records]) => [table, { toArray: async () => records }]),
    ),
}));
const { createNote } = vi.hoisted(() => ({ createNote: vi.fn() }));
vi.mock('@/lib/notes', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/notes')>()),
  createNote,
}));

const { BooksView } = await import('./books-view');
const { JournalList } = await import('./journal-list');
const { NotesView } = await import('./notes-view');
const { QuotesView } = await import('./quotes-view');

function Journal() {
  const [query, onQueryChange] = useState('');
  return createElement(JournalList, { query, onQueryChange });
}

afterEach(cleanup);

describe('Library search', () => {
  it.each([
    ['notes', NotesView, 'strategy floor', 'Raise the floor', 'Two engineers'],
    ['quotes', QuotesView, 'pricing', /“Less but better/, /“Stay hungry/],
    ['books', BooksView, 'herbert', 'Dune', 'Emma'],
    ['journal entries', Journal, 'WALK', 'Long walk', 'Board call'],
  ])('narrows the %s and says when none match', async (noun, View, query, kept, hidden) => {
    render(createElement(View));
    const search = await screen.findByRole('searchbox', { name: `Search ${noun}` });
    expect(screen.getByText(kept)).toBeTruthy();
    expect(screen.getByText(hidden)).toBeTruthy();

    fireEvent.change(search, { target: { value: query } });
    expect(screen.getByText(kept)).toBeTruthy();
    expect(screen.queryByText(hidden)).toBeNull();

    fireEvent.change(search, { target: { value: 'zebra' } });
    expect(screen.queryByText(kept)).toBeNull();
    expect(screen.getByText(`No ${noun} match your search.`)).toBeTruthy();
  });

  it('clears the search after adding a note, so the new one is not hidden', async () => {
    createNote.mockResolvedValue(undefined);
    render(createElement(NotesView));
    const search = await screen.findByRole('searchbox', { name: 'Search notes' });
    fireEvent.change(search, { target: { value: 'pricing' } });

    fireEvent.click(screen.getByRole('button', { name: 'Add note' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Note body' }), {
      target: { value: 'Something else' },
    });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save Note' })));

    expect((search as HTMLInputElement).value).toBe('');
    expect(screen.getByText('Two engineers')).toBeTruthy();
  });
});
