// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Book, Quote } from '@ops-dashboard/core';

const { updateQuote } = vi.hoisted(() => ({ updateQuote: vi.fn() }));
vi.mock('@/lib/quotes', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/quotes')>()),
  updateQuote,
}));

const { QuoteCard } = await import('./quotes-view');

afterEach(() => {
  cleanup();
  updateQuote.mockReset();
});

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: string) =>
  act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });

const books = [{ id: 'b1', title: 'Dune', author: 'Frank Herbert' }] as unknown as Book[];
const quote = {
  id: 'q1',
  text: 'Fear is the mind killer.',
  author: 'Frank Herbet',
  source: 'Dune',
  sourceType: 'book',
  bookId: 'b1',
  tags: [],
  thoughts: [],
} as unknown as Quote;
const edit = 'Edit quote: Fear is the mind killer.';

describe('QuoteCard editing', () => {
  it('saves only the edited field and returns focus to the Edit button', async () => {
    updateQuote.mockResolvedValue(null);
    render(createElement(QuoteCard, { quote, books }));
    await press(edit);
    type('Quote author', 'Frank Herbert');
    await press('Save Quote');

    const patch = updateQuote.mock.calls[0]![1];
    expect(updateQuote.mock.calls[0]![0]).toBe('q1');
    expect(Object.keys(patch)).toEqual(['author']);
    expect(patch.author).toBe('Frank Herbert');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: edit }));
  });

  it('files an existing quote under a book', async () => {
    updateQuote.mockResolvedValue(null);
    const loose = { ...quote, sourceType: undefined, bookId: undefined };
    render(createElement(QuoteCard, { quote: loose, books }));
    await press(edit);
    type('Quote source type', 'book');
    type('Quote book', 'b1');
    await press('Save Quote');

    expect(updateQuote).toHaveBeenCalledWith('q1', { sourceType: 'book', bookId: 'b1' });
  });

  it('takes a quote out of the book once it is no longer from one', async () => {
    updateQuote.mockResolvedValue(null);
    render(createElement(QuoteCard, { quote, books }));
    await press(edit);
    type('Quote source type', 'podcast');
    await press('Save Quote');

    const patch = updateQuote.mock.calls[0]![1];
    expect(Object.keys(patch)).toEqual(['sourceType', 'bookId']);
    expect(patch).toEqual({ sourceType: 'podcast', bookId: undefined });
  });

  it('keeps the draft open when the save fails', async () => {
    updateQuote.mockRejectedValueOnce(new Error('Database closed'));
    render(createElement(QuoteCard, { quote, books }));
    await press(edit);
    type('Quote text', 'Fear is the mind-killer.');
    await press('Save Quote');

    expect(screen.getByRole('alert').textContent).toContain('Database closed');
    expect((screen.getByLabelText('Quote text') as HTMLTextAreaElement).value).toBe(
      'Fear is the mind-killer.',
    );
  });
});

describe('QuoteCard thoughts', () => {
  it('keeps the line breaks of notes captured with a quote', async () => {
    const thoughts = [{ id: 't1', text: 'Said at lunch\nAbout hiring', at: '2026-12-01' }];
    render(createElement(QuoteCard, { quote: { ...quote, thoughts } as unknown as Quote }));
    fireEvent.click(screen.getByRole('button', { name: /^Thoughts \(1\)/ }));

    expect(screen.getByText(/About hiring/).className).toContain('whitespace-pre-wrap');
  });
});
