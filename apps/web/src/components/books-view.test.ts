// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Book, Quote } from '@ops-dashboard/core';

let liveBooks: Array<Partial<Book>> = [];
vi.mock('dexie-react-hooks', async () => {
  const { useEffect, useState } = await import('react');
  return {
    useLiveQuery: (query: () => Promise<unknown>) => {
      const [value, setValue] = useState<unknown>();
      useEffect(() => {
        void query().then(setValue);
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, []);
      return value;
    },
  };
});
vi.mock('@ops-dashboard/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@ops-dashboard/core')>()),
  getDb: () => ({
    books: {
      get: async (id: string) => liveBooks.find((b) => b.id === id),
      toArray: async () => liveBooks,
    },
    quotes: { toArray: async () => [] },
  }),
}));

const { deleteBook, updateBook } = vi.hoisted(() => ({ deleteBook: vi.fn(), updateBook: vi.fn() }));
vi.mock('@/lib/books', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/books')>();
  deleteBook.mockImplementation(actual.deleteBook);
  updateBook.mockImplementation(actual.updateBook);
  return { ...actual, deleteBook, updateBook };
});

const { BookCard, BookForm, BooksView } = await import('./books-view');

afterEach(() => {
  cleanup();
  liveBooks = [];
});

describe('BookForm', () => {
  it('reports a rejected save and keeps the details', async () => {
    const onSaved = vi.fn();
    render(createElement(BookForm, { onSaved, onCancel: () => {} }));
    fireEvent.change(screen.getByLabelText('Book title'), { target: { value: 'Dune' } });
    // The author limit is 500 characters, so createBook rejects this one.
    fireEvent.change(screen.getByLabelText('Book author'), { target: { value: 'x'.repeat(501) } });
    fireEvent.click(screen.getByRole('button', { name: 'Add Book' }));

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Could not add this book. Your details are still here. Book author must contain at most 500 characters.',
    );
    expect(onSaved).not.toHaveBeenCalled();
    expect((screen.getByLabelText('Book title') as HTMLInputElement).value).toBe('Dune');
  });
});

describe('BookCard', () => {
  it('reports a status change that fails to save', async () => {
    const book = { id: 'b-1', title: 'Dune', status: 'want', tags: [] } as unknown as Book;
    updateBook.mockRejectedValueOnce(new Error('Database closed'));
    render(createElement(BookCard, { book, quotes: [] }));

    fireEvent.change(screen.getByLabelText('Reading status: Dune'), {
      target: { value: 'reading' },
    });

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Could not save this change. Database closed',
    );
  });

  it('clears the finish date of a book that goes back to being read', () => {
    updateBook.mockResolvedValue(null);
    const book = {
      id: 'b-1',
      title: 'Dune',
      status: 'finished',
      finishedAt: '2026-01-05T12:00:00.000Z',
      tags: [],
    } as unknown as Book;
    render(createElement(BookCard, { book, quotes: [] }));
    const status = screen.getByLabelText('Reading status: Dune');

    // The start date is new, so the old finish date would have come before it
    // and the save would have been refused.
    fireEvent.change(status, { target: { value: 'reading' } });
    const reading = updateBook.mock.lastCall![1] as Partial<Book>;
    expect(reading).toMatchObject({ status: 'reading', startedAt: expect.any(String) });
    expect(Object.hasOwn(reading, 'finishedAt')).toBe(true);
    expect(reading.finishedAt).toBeUndefined();

    fireEvent.change(status, { target: { value: 'want' } });
    expect(updateBook.mock.lastCall).toEqual(['b-1', { status: 'want', finishedAt: undefined }]);

    // Giving up on a book says nothing about when it was finished before.
    fireEvent.change(status, { target: { value: 'abandoned' } });
    expect(updateBook.mock.lastCall).toEqual(['b-1', { status: 'abandoned' }]);
  });

  it('shows a status this build does not know as the group it is filed under', () => {
    // The list files an unknown synced status under "Want to read". Bound to
    // the raw value, the picker showed "Reading" instead.
    const book = { id: 'b-1', title: 'Dune', status: 'paused', tags: [] } as unknown as Book;
    render(createElement(BookCard, { book, quotes: [] }));

    expect(
      (screen.getByRole('combobox', { name: 'Reading status: Dune' }) as HTMLSelectElement).value,
    ).toBe('want');
  });

  it('does not cut a long title, which is shown nowhere else', () => {
    const title = 'The Design of Everyday Things: Revised and Expanded Edition';
    const book = { id: 'b-1', title, status: 'want', tags: [] } as unknown as Book;
    render(createElement(BookCard, { book, quotes: [] }));

    expect(screen.getByText(title).className).not.toMatch(/truncate|line-clamp/);
  });

  it('shows when a finished book was finished', () => {
    const book = {
      id: 'b-1',
      title: 'Dune',
      status: 'finished',
      finishedAt: new Date(2024, 2, 5, 12).toISOString(),
      tags: [],
    } as unknown as Book;
    render(createElement(BookCard, { book, quotes: [] }));

    expect(screen.getByText('Finished Mar 5, 2024')).toBeTruthy();
  });

  it('names its status and rating controls after the book', () => {
    const book = {
      id: 'b-1',
      title: 'Dune',
      status: 'reading',
      rating: 4,
      tags: [],
    } as unknown as Book;
    render(createElement(BookCard, { book, quotes: [] }));

    expect(screen.getByRole('combobox', { name: 'Reading status: Dune' })).toBeTruthy();
    const rating = screen.getByRole('group', { name: 'Rating: Dune' });
    expect(
      within(rating).getByRole('button', { name: '4 stars' }).getAttribute('aria-pressed'),
    ).toBe('true');
  });

  it('reports whether the highlights list is expanded', () => {
    const book = { id: 'b-1', title: 'Dune', status: 'reading', tags: [] } as unknown as Book;
    const quotes = [{ id: 'q-1', bookId: 'b-1', text: 'Fear is the mind-killer.' }] as Quote[];
    render(createElement(BookCard, { book, quotes }));

    const toggle = screen.getByRole('button', { name: /1 highlight/ });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText(/Fear is the mind-killer/)).toBeTruthy();
  });

  it('names the highlights toggle after its book', () => {
    const book = { id: 'b-1', title: 'Dune', status: 'reading', tags: [] } as unknown as Book;
    const quotes = [{ id: 'q-1', bookId: 'b-1', text: 'Fear is the mind-killer.' }] as Quote[];
    render(createElement(BookCard, { book, quotes }));

    expect(screen.getByRole('button', { name: '1 highlight from Dune' })).toBeTruthy();
  });
});

describe('BookCard delete', () => {
  it('reports a delete that fails instead of doing nothing', async () => {
    deleteBook.mockRejectedValueOnce(new Error('Database closed'));
    const book = { id: 'b-1', title: 'Dune', status: 'reading', tags: [] } as unknown as Book;
    render(createElement(BookCard, { book, quotes: [] }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete book: Dune' }));
    fireEvent.click(
      screen.getByRole('button', { name: 'Delete book: Dune. Activate again to confirm' }),
    );

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Could not delete this book. Database closed',
    );
    expect(screen.getByRole('button', { name: 'Delete book: Dune' })).toBeTruthy();
  });
});

describe('BooksView', () => {
  it('titles each reading-status group with a level-2 heading', async () => {
    liveBooks = [
      { id: 'b1', title: 'Dune', status: 'reading', createdAt: '2026-11-01T00:00:00.000Z' },
      { id: 'b2', title: 'Emma', status: 'want', createdAt: '2026-11-02T00:00:00.000Z' },
    ];
    render(createElement(BooksView));
    await screen.findByText('Dune');

    expect(
      screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent),
    ).toEqual(['Reading', 'Want to Read']);
  });
  it('heads the empty state at level 2, directly under the page title', async () => {
    render(createElement(BooksView));

    expect(await screen.findByRole('heading', { level: 2, name: 'A clean slate.' })).toBeTruthy();
  });
});

describe('BookForm focus', () => {
  it('takes focus on open, because the add button it replaces unmounts', () => {
    render(createElement(BookForm, { onSaved: () => {}, onCancel: () => {} }));
    expect(document.activeElement).toBe(screen.getByLabelText('Book title'));
  });
});

describe('BooksView create form focus', () => {
  it('returns focus to the add button when the form is cancelled', async () => {
    render(createElement(BooksView));
    fireEvent.click(await screen.findByRole('button', { name: /Add a book/ }));
    const cancel = screen.getByRole('button', { name: 'Cancel' });
    cancel.focus();
    fireEvent.click(cancel);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /Add a book/ }));
  });
});

describe('BooksView status group counts', () => {
  it('say what each group count counts', async () => {
    liveBooks = [
      { id: 'b-1', title: 'Dune', status: 'reading', tags: [] },
      { id: 'b-2', title: 'Emma', status: 'want', tags: [] },
      { id: 'b-3', title: 'Ulysses', status: 'want', tags: [] },
    ];
    render(createElement(BooksView));

    expect(await screen.findByText('1 book')).toBeTruthy();
    expect(screen.getByText('2 books')).toBeTruthy();
  });
});
