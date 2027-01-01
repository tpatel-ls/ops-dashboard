// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Book, Quote } from '@ops-dashboard/core';

const { updateBook } = vi.hoisted(() => ({ updateBook: vi.fn() }));
vi.mock('@/lib/books', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/books')>()),
  updateBook,
}));

const { BookCard } = await import('./books-view');

afterEach(() => {
  cleanup();
  updateBook.mockReset();
});

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: string) =>
  act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });

const book = {
  id: 'b1',
  title: 'Dun',
  author: 'Frank Herbert',
  status: 'reading',
  tags: [],
} as unknown as Book;

describe('BookCard editing', () => {
  it('saves only the edited field and returns focus to the Edit button', async () => {
    updateBook.mockResolvedValue(null);
    render(createElement(BookCard, { book, quotes: [] }));
    await press('Edit book: Dun');
    type('Book title', 'Dune');
    await press('Save Book');

    expect(updateBook).toHaveBeenCalledWith('b1', { title: 'Dune' });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Edit book: Dun' }));
  });

  it('leaves the status to the card, which also sets the reading dates', async () => {
    render(createElement(BookCard, { book, quotes: [] }));
    await press('Edit book: Dun');
    expect(screen.queryByLabelText('Book status')).toBeNull();
    await press('Cancel');

    expect(screen.getByLabelText('Reading status: Dun')).toBeTruthy();
    expect(updateBook).not.toHaveBeenCalled();
  });

  it('keeps the draft open when the save fails', async () => {
    updateBook.mockRejectedValueOnce(new Error('Database closed'));
    render(createElement(BookCard, { book, quotes: [] }));
    await press('Edit book: Dun');
    type('Book title', 'Dune');
    await press('Save Book');

    expect(screen.getByRole('alert').textContent).toBe(
      'Could not save this book. Your details are still here. Database closed',
    );
    expect((screen.getByLabelText('Book title') as HTMLInputElement).value).toBe('Dune');
  });
});

describe('BookCard highlights', () => {
  it('keeps the line breaks of a multi-line quote', async () => {
    const quote = { id: 'q1', bookId: 'b1', text: 'First line\nSecond line', tags: [] };
    render(createElement(BookCard, { book, quotes: [quote] as unknown as Quote[] }));
    await press('1 highlight from Dun');

    expect(screen.getByText(/Second line/).className).toContain('whitespace-pre-wrap');
  });
});
