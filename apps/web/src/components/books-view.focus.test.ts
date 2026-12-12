// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Book } from '@ops-dashboard/core';

let books: Partial<Book>[] = [];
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
    books: { toArray: async () => books },
    quotes: { toArray: async () => [] },
  }),
}));
const { deleteBook, updateBook } = vi.hoisted(() => ({
  deleteBook: vi.fn(),
  updateBook: vi.fn(),
}));
vi.mock('@/lib/books', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/books')>()),
  deleteBook,
  updateBook,
}));

const { BooksView } = await import('./books-view');

afterEach(() => {
  cleanup();
  books = [];
  deleteBook.mockReset();
  updateBook.mockReset();
});

const book = (id: string, title: string, status: Book['status']) =>
  ({
    id,
    title,
    status,
    createdAt: '2026-12-01T12:00:00.000Z',
    updatedAt: '2026-12-01T12:00:00.000Z',
  }) as Partial<Book>;

async function confirmDelete(title: string) {
  const remove = await screen.findByRole('button', { name: `Delete book: ${title}` });
  remove.focus();
  fireEvent.click(remove);
  await act(async () => fireEvent.click(remove));
  await act(async () => refresh());
}

describe('BooksView focus after a book is deleted', () => {
  it('moves focus to the next book’s delete button, even in the next status group', async () => {
    books = [book('b-1', 'Dune', 'reading'), book('b-2', 'Emma', 'finished')];
    deleteBook.mockImplementation(async (id: string) => {
      books = books.filter((b) => b.id !== id);
    });
    render(createElement(BooksView));

    await confirmDelete('Dune');

    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Delete book: Emma' }));
  });

  it('keeps focus on the books area once the last book is deleted', async () => {
    books = [book('b-1', 'Dune', 'reading')];
    deleteBook.mockImplementation(async () => {
      books = [];
    });
    render(createElement(BooksView));

    await confirmDelete('Dune');

    expect(document.activeElement).not.toBe(document.body);
    expect(
      document.activeElement?.contains(
        screen.getByRole('button', { name: 'Add a book to your reading list' }),
      ),
    ).toBe(true);
  });
});

describe('BooksView focus after a book changes status', () => {
  it('keeps focus on the book’s status picker under its new heading', async () => {
    books = [book('b-1', 'Dune', 'reading')];
    updateBook.mockImplementation(async (id: string, patch: Partial<Book>) => {
      books = books.map((b) => (b.id === id ? { ...b, ...patch } : b));
    });
    render(createElement(BooksView));
    const picker = await screen.findByRole('combobox', { name: 'Reading status: Dune' });
    picker.focus();

    await act(async () => fireEvent.change(picker, { target: { value: 'finished' } }));
    await act(async () => refresh());

    expect(screen.getByRole('heading', { name: 'Finished' })).toBeTruthy();
    expect(document.activeElement).toBe(
      screen.getByRole('combobox', { name: 'Reading status: Dune' }),
    );
  });
});
