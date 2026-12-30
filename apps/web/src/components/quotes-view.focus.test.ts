// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Quote } from '@ops-dashboard/core';

let quotes: Partial<Quote>[] = [];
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
    quotes: { toArray: async () => quotes },
    books: { toArray: async () => [] },
  }),
}));
const { deleteQuote, updateQuote } = vi.hoisted(() => ({
  deleteQuote: vi.fn(),
  updateQuote: vi.fn(),
}));
vi.mock('@/lib/quotes', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/quotes')>()),
  deleteQuote,
  updateQuote,
}));

const { QuotesView } = await import('./quotes-view');

afterEach(() => {
  cleanup();
  quotes = [];
  deleteQuote.mockReset();
  updateQuote.mockReset();
});

const quote = (id: string, text: string, updatedAt: string, thoughts: unknown[] = []) =>
  ({ id, text, tags: [], thoughts, createdAt: updatedAt, updatedAt }) as Partial<Quote>;

async function activateTwice(name: string) {
  const button = await screen.findByRole('button', { name });
  button.focus();
  fireEvent.click(button);
  await act(async () => fireEvent.click(button));
  await act(async () => refresh());
}

describe('QuotesView focus after a removal', () => {
  it('moves focus to the next quote’s delete button after a confirmed delete', async () => {
    quotes = [
      quote('q-1', 'Keep going.', '2026-12-02T12:00:00.000Z'),
      quote('q-2', 'Start small.', '2026-12-01T12:00:00.000Z'),
    ];
    deleteQuote.mockImplementation(async (id: string) => {
      quotes = quotes.filter((q) => q.id !== id);
    });
    render(createElement(QuotesView));

    await activateTwice('Delete quote: Keep going.');

    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Delete quote: Start small.' }),
    );
  });

  it('moves focus to the next thought’s remove button after a thought is removed', async () => {
    quotes = [
      quote('q-1', 'Keep going.', '2026-12-02T12:00:00.000Z', [
        { id: 't1', text: 'First', at: '2026-11-01T12:00:00.000Z' },
        { id: 't2', text: 'Second', at: '2026-11-02T12:00:00.000Z' },
      ]),
    ];
    updateQuote.mockImplementation(async (id: string, patch: Partial<Quote>) => {
      quotes = quotes.map((q) => (q.id === id ? { ...q, ...patch } : q));
    });
    render(createElement(QuotesView));
    fireEvent.click(await screen.findByRole('button', { name: /Thoughts \(2\)/ }));

    await activateTwice('Remove thought: First');

    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Remove thought: Second' }),
    );
  });

  it('keeps focus on the quote once its last thought is removed', async () => {
    quotes = [
      quote('q-1', 'Keep going.', '2026-12-02T12:00:00.000Z', [
        { id: 't1', text: 'Only', at: '2026-11-01T12:00:00.000Z' },
      ]),
    ];
    updateQuote.mockImplementation(async (id: string, patch: Partial<Quote>) => {
      quotes = quotes.map((q) => (q.id === id ? { ...q, ...patch } : q));
    });
    render(createElement(QuotesView));
    fireEvent.click(await screen.findByRole('button', { name: /Thoughts \(1\)/ }));

    await activateTwice('Remove thought: Only');

    expect(document.activeElement).not.toBe(document.body);
    expect(
      document.activeElement?.contains(
        screen.getByRole('button', { name: 'Delete quote: Keep going.' }),
      ),
    ).toBe(true);
  });
});
