// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Book, Quote } from '@ops-dashboard/core';

const { createQuote, deleteQuote, updateQuote } = vi.hoisted(() => ({
  createQuote: vi.fn(),
  deleteQuote: vi.fn(),
  updateQuote: vi.fn(),
}));
vi.mock('@/lib/quotes', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/quotes')>();
  createQuote.mockImplementation(actual.createQuote);
  return { ...actual, createQuote, deleteQuote, updateQuote };
});

const { AddThoughtInput, QuoteCard, QuoteForm } = await import('./quotes-view');

afterEach(() => {
  cleanup();
  updateQuote.mockReset();
  deleteQuote.mockReset();
});

describe('QuoteForm', () => {
  it('reports a rejected save and keeps the draft', async () => {
    const onSaved = vi.fn();
    render(createElement(QuoteForm, { onSaved, onCancel: () => {} }));
    fireEvent.change(screen.getByLabelText('Quote text'), { target: { value: 'Keep going.' } });
    // The source limit is 200 characters, so createQuote rejects this one.
    fireEvent.change(screen.getByLabelText('Quote source'), { target: { value: 'x'.repeat(201) } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Quote' }));

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Could not save this quote. Your draft is still here. Quote source must contain at most 200 characters.',
    );
    expect(onSaved).not.toHaveBeenCalled();
    expect((screen.getByLabelText('Quote text') as HTMLTextAreaElement).value).toBe('Keep going.');
  });
});

describe('QuoteCard source type', () => {
  it('labels a known source type and leaves out one this build does not know', () => {
    const quote = { id: 'q-1', text: 'Keep going.', tags: [], thoughts: [] } as unknown as Quote;
    render(createElement(QuoteCard, { quote: { ...quote, sourceType: 'book' } }));
    expect(screen.getByText('Book')).toBeTruthy();
    cleanup();

    const { container } = render(
      createElement(QuoteCard, {
        quote: { ...quote, sourceType: 'video' as Quote['sourceType'] },
      }),
    );
    expect(container.querySelector('.rounded-full.uppercase')).toBeNull();
  });
});

describe('AddThoughtInput', () => {
  it('reports a rejected thought and keeps the text', async () => {
    const onDone = vi.fn();
    const quote = { id: 'q-1', text: 'Keep going.', tags: [], thoughts: [] } as unknown as Quote;
    render(createElement(AddThoughtInput, { quote, onDone }));
    // The thought limit is 2000 characters, so updateQuote rejects this one.
    const thought = 'x'.repeat(2001);
    fireEvent.change(screen.getByLabelText('Quote thought'), { target: { value: thought } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Could not add this thought. Your text is still here. Thought text must contain at most 2000 characters.',
    );
    expect(onDone).not.toHaveBeenCalled();
    expect((screen.getByLabelText('Quote thought') as HTMLInputElement).value).toBe(thought);
  });
});

describe('QuoteCard thoughts', () => {
  it('names each remove button with a short excerpt of its thought', () => {
    const quote = {
      id: 'q-1',
      text: 'Keep going.',
      tags: [],
      thoughts: [
        { id: 't1', text: 'Short note', at: '2026-11-01T12:00:00.000Z' },
        { id: 't2', text: `Long note ${'x'.repeat(1990)}`, at: '2026-11-02T12:00:00.000Z' },
      ],
    } as unknown as Quote;
    render(createElement(QuoteCard, { quote }));
    fireEvent.click(screen.getByRole('button', { name: /Thoughts \(2\)/ }));

    expect(screen.getByRole('button', { name: 'Remove thought: Short note' })).toBeTruthy();
    const long = screen.getByRole('button', { name: /^Remove thought: Long note x+…$/ });
    expect(Array.from(long.getAttribute('aria-label')!).length).toBeLessThan(80);
  });

  it('removes a thought only on a second activation', () => {
    const quote = {
      id: 'q-1',
      text: 'Keep going.',
      tags: [],
      thoughts: [
        { id: 't1', text: 'First', at: '2026-11-01T12:00:00.000Z' },
        { id: 't2', text: 'Second', at: '2026-11-02T12:00:00.000Z' },
      ],
    } as unknown as Quote;
    render(createElement(QuoteCard, { quote }));
    fireEvent.click(screen.getByRole('button', { name: /Thoughts \(2\)/ }));

    const first = screen.getByRole('button', { name: 'Remove thought: First' });
    fireEvent.click(first);
    fireEvent.blur(first);
    fireEvent.click(first);
    // Arming another thought does not remove the one armed before it.
    fireEvent.click(screen.getByRole('button', { name: 'Remove thought: Second' }));
    expect(updateQuote).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Remove thought: First' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Confirm remove thought: Second' }));
    expect(updateQuote).toHaveBeenCalledWith('q-1', { thoughts: [quote.thoughts[0]] });
  });

  it('names the favourite and delete buttons with a short excerpt of a long quote', () => {
    const quote = {
      id: 'q-1',
      text: `Long quote ${'x'.repeat(7000)}`,
      tags: [],
      thoughts: [],
    } as unknown as Quote;
    render(createElement(QuoteCard, { quote }));

    for (const name of [/^Favourite quote: Long quote x+…$/, /^Delete quote: Long quote x+…$/]) {
      const button = screen.getByRole('button', { name });
      expect(Array.from(button.getAttribute('aria-label')!).length).toBeLessThan(80);
    }
  });
});

describe('QuoteForm focus', () => {
  it('takes focus on open, because the add button it replaces unmounts', () => {
    render(createElement(QuoteForm, { onSaved: () => {}, onCancel: () => {} }));
    expect(document.activeElement).toBe(screen.getByLabelText('Quote text'));
  });
});

describe('QuoteCard thought controls', () => {
  it('name the quote they belong to and report whether the thought form is open', () => {
    const quote = {
      id: 'q-1',
      text: 'Keep going.',
      tags: [],
      thoughts: [{ id: 't-1', text: 'Good advice', at: '2026-12-01T00:00:00.000Z' }],
    } as unknown as Quote;
    render(createElement(QuoteCard, { quote }));

    expect(
      screen
        .getByRole('button', { name: 'Thoughts (1) on Keep going.' })
        .getAttribute('aria-expanded'),
    ).toBe('false');
    const see = screen.getByRole('button', { name: 'See thoughts on Keep going.' });
    expect(see.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(see);
    const add = screen.getByRole('button', { name: 'Add thought on Keep going.' });
    expect(add.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(add);
    expect(add.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByLabelText('Quote thought')).toBeTruthy();
  });
});

describe('QuoteCard failures', () => {
  const quote = {
    id: 'q-1',
    text: 'Keep going.',
    tags: [],
    thoughts: [{ id: 't1', text: 'First', at: '2026-11-01T12:00:00.000Z' }],
  } as unknown as Quote;

  it('reports a delete that fails instead of doing nothing', async () => {
    deleteQuote.mockRejectedValueOnce(new Error('Database closed'));
    render(createElement(QuoteCard, { quote }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete quote: Keep going.' }));
    fireEvent.click(
      screen.getByRole('button', { name: 'Delete quote: Keep going.. Activate again to confirm' }),
    );

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Could not delete this quote. Database closed',
    );
    expect(screen.getByRole('button', { name: 'Delete quote: Keep going.' })).toBeTruthy();
  });

  it('reports a favorite that fails to save', async () => {
    updateQuote.mockRejectedValueOnce(new TypeError('boom'));
    render(createElement(QuoteCard, { quote }));
    fireEvent.click(screen.getByRole('button', { name: 'Favourite quote: Keep going.' }));

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Could not change the favorite on this quote.',
    );
  });

  it('reports a thought removal that fails to save', async () => {
    updateQuote.mockRejectedValueOnce(new TypeError('boom'));
    render(createElement(QuoteCard, { quote }));
    fireEvent.click(screen.getByRole('button', { name: /Thoughts \(1\)/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove thought: First' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm remove thought: First' }));

    expect((await screen.findByRole('alert')).textContent).toBe('Could not remove this thought.');
  });
});

describe('QuoteCard favourite button', () => {
  it('reports that a quote never marked as a favourite is not pressed', () => {
    const quote = { id: 'q-1', text: 'Keep going.', tags: [], thoughts: [] } as unknown as Quote;
    render(createElement(QuoteCard, { quote }));

    expect(
      screen
        .getByRole('button', { name: 'Favourite quote: Keep going.' })
        .getAttribute('aria-pressed'),
    ).toBe('false');
  });
});

describe('QuoteCard text', () => {
  it('keeps the line breaks of a quote written on several lines', () => {
    const text = 'Two roads diverged\nin a yellow wood';
    const quote = { id: 'q-1', text, tags: [], thoughts: [] } as unknown as Quote;
    const { container } = render(createElement(QuoteCard, { quote }));

    const block = container.querySelector('blockquote')!;
    expect(block.textContent).toContain(text);
    expect(block.className).toContain('whitespace-pre-wrap');
  });
});

describe('QuoteCard thoughts button', () => {
  const quote = {
    id: 'q-1',
    text: 'Keep going.',
    tags: [],
    thoughts: [{ id: 't-1', text: 'Worth rereading.', at: '2026-11-01T12:00:00.000Z' }],
  } as unknown as Quote;

  it('shows the thoughts without opening the add form', () => {
    render(createElement(QuoteCard, { quote }));
    fireEvent.click(screen.getByRole('button', { name: /^See thoughts/ }));

    expect(screen.getByText('Worth rereading.')).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('shows folded thoughts and keeps a thought being written', () => {
    render(createElement(QuoteCard, { quote }));
    fireEvent.click(screen.getByRole('button', { name: /^See thoughts/ }));
    fireEvent.click(screen.getByRole('button', { name: /^Add thought/ }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Half a thought' } });
    fireEvent.click(screen.getByRole('button', { name: /^Thoughts \(1\)/ }));
    expect(screen.queryByText('Worth rereading.')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /^See thoughts/ }));

    expect(screen.getByText('Worth rereading.')).toBeTruthy();
    expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('Half a thought');
  });

  it('returns focus to the button when the thought form closes', async () => {
    updateQuote.mockResolvedValue(undefined);
    render(createElement(QuoteCard, { quote }));
    fireEvent.click(screen.getByRole('button', { name: /^See thoughts/ }));
    const add = screen.getByRole('button', { name: /^Add thought/ });

    fireEvent.click(add);
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' });
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(document.activeElement).toBe(add);

    fireEvent.click(add);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Still true.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull());
    expect(document.activeElement).toBe(add);
  });
});

describe('QuoteForm book link', () => {
  const books = [{ id: 'b-1', title: 'Dune', author: 'Frank Herbert' }] as unknown as Book[];

  it('files a book quote under the chosen book and fills in its details', async () => {
    createQuote.mockResolvedValueOnce({});
    const onSaved = vi.fn();
    render(createElement(QuoteForm, { books, onSaved, onCancel: () => {} }));
    fireEvent.change(screen.getByLabelText('Quote text'), { target: { value: 'Fear.' } });
    expect(screen.queryByLabelText('Quote book')).toBeNull();
    fireEvent.change(screen.getByLabelText('Quote source type'), { target: { value: 'book' } });
    fireEvent.change(screen.getByLabelText('Quote author'), { target: { value: 'F. Herbert' } });
    fireEvent.change(screen.getByLabelText('Quote book'), { target: { value: 'b-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Quote' }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    // The typed author is kept; the empty source takes the book's title.
    expect(createQuote).toHaveBeenLastCalledWith({
      text: 'Fear.',
      author: 'F. Herbert',
      source: 'Dune',
      sourceType: 'book',
      bookId: 'b-1',
      tags: [],
    });
  });

  it('drops the book when the quote turns out not to be from one', async () => {
    createQuote.mockResolvedValueOnce({});
    const onSaved = vi.fn();
    render(createElement(QuoteForm, { books, onSaved, onCancel: () => {} }));
    fireEvent.change(screen.getByLabelText('Quote text'), { target: { value: 'Fear.' } });
    const type = screen.getByLabelText('Quote source type');
    fireEvent.change(type, { target: { value: 'book' } });
    fireEvent.change(screen.getByLabelText('Quote book'), { target: { value: 'b-1' } });
    fireEvent.change(type, { target: { value: 'article' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Quote' }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(createQuote.mock.lastCall![0]).not.toHaveProperty('bookId');
  });
});
