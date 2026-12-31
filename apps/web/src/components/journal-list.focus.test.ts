// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { JournalEntry } from '@ops-dashboard/core';

let entries: Partial<JournalEntry>[] = [];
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
  getDb: () => ({ journalEntries: { toArray: async () => entries } }),
}));
const { deleteJournalEntry } = vi.hoisted(() => ({ deleteJournalEntry: vi.fn() }));
vi.mock('@/lib/journal', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/journal')>()),
  deleteJournalEntry,
}));

const { JournalList } = await import('./journal-list');

afterEach(() => {
  cleanup();
  entries = [];
  deleteJournalEntry.mockReset();
});

const entry = (id: string, date: string, body: string) =>
  ({
    id,
    date,
    body,
    tags: [],
    createdAt: `${date}T12:00:00.000Z`,
    updatedAt: `${date}T12:00:00.000Z`,
  }) as Partial<JournalEntry>;

async function confirmDelete(name: RegExp) {
  const remove = await screen.findByRole('button', { name });
  remove.focus();
  fireEvent.click(remove);
  await act(async () => fireEvent.click(remove));
  await act(async () => refresh());
}

describe('JournalList focus after an entry is deleted', () => {
  it('moves focus to the delete button of the entry that takes its place', async () => {
    entries = [entry('j-1', '2026-12-02', 'Long walk'), entry('j-2', '2026-12-01', 'Quiet day')];
    deleteJournalEntry.mockImplementation(async (id: string) => {
      entries = entries.filter((e) => e.id !== id);
    });
    render(createElement(JournalList));

    await confirmDelete(/^Delete entry .*Long walk/);

    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: /^Delete entry .*Quiet day/ }),
    );
  });

  it('keeps focus on the journal area once the last entry is deleted', async () => {
    entries = [entry('j-1', '2026-12-02', 'Long walk')];
    deleteJournalEntry.mockImplementation(async () => {
      entries = [];
    });
    render(createElement(JournalList));

    await confirmDelete(/^Delete entry .*Long walk/);

    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement?.textContent).toContain('A clean slate.');
  });
});
