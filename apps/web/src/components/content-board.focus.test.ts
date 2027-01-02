// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Content } from '@ops-dashboard/core';

let content: Partial<Content>[] = [];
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
    content: { toArray: async () => content },
    domains: { toArray: async () => [] },
    tasks: { toArray: async () => [] },
  }),
}));
const { updateContent, deleteContent } = vi.hoisted(() => ({
  updateContent: vi.fn(),
  deleteContent: vi.fn(),
}));
vi.mock('@/lib/content', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/content')>()),
  updateContent,
  deleteContent,
}));

const { ContentBoard } = await import('./content-board');

afterEach(() => {
  cleanup();
  content = [];
  updateContent.mockReset();
  deleteContent.mockReset();
});

const item = (id: string, title: string): Partial<Content> => ({
  id,
  title,
  type: 'article',
  status: 'idea',
  createdAt: '2026-12-01T12:00:00.000Z',
  updatedAt: '2026-12-01T12:00:00.000Z',
});

/** The first title button for `title`: the kanban one, as jsdom shows both layouts. */
const titleButton = (title: string) => screen.getAllByRole('button', { name: title })[0]!;

async function openEditor(title: string) {
  render(createElement(ContentBoard));
  fireEvent.click(await screen.findAllByRole('button', { name: title }).then((all) => all[0]!));
}

describe('ContentBoard focus when an editor closes', () => {
  it('returns focus to the item’s title when the editor is closed', async () => {
    content = [item('c-1', 'Launch post')];
    await openEditor('Launch post');
    const close = screen.getAllByRole('button', { name: 'Close editor' })[0]!;
    close.focus();

    act(() => fireEvent.click(close));

    expect(document.activeElement).toBe(titleButton('Launch post'));
  });

  it('follows the item to its new column after a save that changes its status', async () => {
    content = [item('c-1', 'Launch post')];
    updateContent.mockImplementation(async (id: string, patch: Partial<Content>) => {
      content = content.map((c) => (c.id === id ? { ...c, ...patch } : c));
    });
    await openEditor('Launch post');
    fireEvent.change(screen.getAllByLabelText('Status')[0]!, { target: { value: 'draft' } });
    const save = screen.getAllByRole('button', { name: 'Save' })[0]!;
    save.focus();

    await act(async () => fireEvent.click(save));
    await act(async () => refresh());

    const draft = screen
      .getAllByRole('heading', { name: 'Draft' })[0]!
      .closest('div')!.parentElement!;
    expect(draft.contains(titleButton('Launch post'))).toBe(true);
    expect(document.activeElement).toBe(titleButton('Launch post'));
  });

  it('keeps focus on the board after the item is deleted', async () => {
    content = [item('c-1', 'Launch post'), item('c-2', 'Newsletter')];
    deleteContent.mockImplementation(async (id: string) => {
      content = content.filter((c) => c.id !== id);
    });
    await openEditor('Launch post');
    const remove = screen.getAllByRole('button', { name: 'Delete' })[0]!;
    remove.focus();
    fireEvent.click(remove);

    await act(async () =>
      fireEvent.click(screen.getAllByRole('button', { name: 'Confirm delete' })[0]!),
    );
    await act(async () => refresh());

    expect(screen.queryByRole('button', { name: 'Launch post' })).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement?.contains(screen.getAllByLabelText('Content title')[0]!)).toBe(
      true,
    );
  });
});
