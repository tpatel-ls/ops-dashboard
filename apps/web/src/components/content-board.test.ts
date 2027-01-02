// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Content, Domain, Task } from '@ops-dashboard/core';

let liveContent: Partial<Content>[] = [];
let liveTasks: Partial<Task>[] = [];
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
    content: { toArray: async () => liveContent },
    domains: { toArray: async () => [] },
    tasks: { toArray: async () => liveTasks },
  }),
}));

const { ContentBoard, ContentCard, ContentEditor } = await import('./content-board');
const { useAppStore } = await import('@/lib/app-store');
const contentLib = await import('@/lib/content');

afterEach(() => {
  cleanup();
  liveContent = [];
  liveTasks = [];
});

describe('ContentEditor linked tasks', () => {
  it('lists the tasks that point at the item and opens one', async () => {
    liveTasks = [
      { id: 't1', title: 'Record intro', status: 'done', contentId: 'c-1' },
      { id: 't2', title: 'Edit audio', status: 'todo', contentId: 'c-1' },
      { id: 't3', title: 'Pay rent', status: 'todo' },
      { id: 't4', title: 'Old cut', status: 'todo', contentId: 'c-1', deletedAt: '2026-12-01' },
    ];
    const item = {
      id: 'c-1',
      title: 'Pilot episode',
      type: 'video',
      status: 'idea',
      checklist: [],
    } as unknown as Content;
    render(createElement(ContentEditor, { item, domains: [], onClose: () => {} }));

    const list = await screen.findByRole('list', { name: 'Linked tasks' });
    expect(Array.from(list.children).map((row) => row.textContent)).toEqual([
      'Edit audio',
      'Record introdone',
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Edit audio' }));
    expect(useAppStore.getState().editTaskId).toBe('t2');
    useAppStore.getState().closeEdit();
  });
});

describe('ContentEditor domain picker', () => {
  it('keeps showing an archived domain the item still belongs to', () => {
    const domains = [
      { id: 'work', name: 'Work' },
      { id: 'old', name: 'Old Show', archivedAt: '2026-10-01T00:00:00.000Z' },
      { id: 'gone', name: 'Gone', archivedAt: '2026-10-01T00:00:00.000Z' },
    ] as Domain[];
    const item = {
      id: 'c-1',
      title: 'Pilot episode',
      type: 'video',
      status: 'idea',
      domainId: 'old',
      checklist: [],
    } as unknown as Content;
    render(createElement(ContentEditor, { item, domains, onClose: () => {} }));

    const select = screen.getByRole('combobox', { name: 'Domain' }) as HTMLSelectElement;
    expect(Array.from(select.options).map((option) => option.textContent)).toEqual([
      'None',
      'Work',
      'Old Show (archived)',
    ]);
    expect(select.value).toBe('old');
  });
});

describe('ContentEditor delete', () => {
  it('reports a delete that fails and keeps the editor open', async () => {
    const deleteContent = vi.spyOn(contentLib, 'deleteContent');
    const item = {
      id: 'c-1',
      title: 'Pilot episode',
      type: 'video',
      status: 'idea',
      checklist: [],
    } as unknown as Content;
    const onClose = vi.fn();
    try {
      deleteContent.mockRejectedValueOnce(new Error('Database closed'));
      render(createElement(ContentEditor, { item, domains: [], onClose }));
      fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
      fireEvent.click(screen.getByRole('button', { name: 'Confirm delete' }));

      expect((await screen.findByRole('alert')).textContent).toBe(
        'Could not delete this item. Database closed',
      );
      expect(deleteContent).toHaveBeenCalledWith('c-1');
      expect(onClose).not.toHaveBeenCalled();
      expect(screen.getByRole('button', { name: 'Delete' })).toBeTruthy();
    } finally {
      deleteContent.mockRestore();
    }
  });
});

describe('ContentEditor synced values', () => {
  it('saves an edit to an item whose synced type and status are unknown', async () => {
    const updateContent = vi.spyOn(contentLib, 'updateContent');
    liveContent = [];
    const item = {
      id: 'c-1',
      title: 'Pilot episode',
      type: 'livestream',
      status: 'archived',
      checklist: [],
    } as unknown as Content;
    const onClose = vi.fn();
    try {
      updateContent.mockResolvedValue(undefined as never);
      render(createElement(ContentEditor, { item, domains: [], onClose }));

      expect(
        (screen.getByLabelText('Type') as HTMLSelectElement).selectedOptions[0]?.textContent,
      ).toBe('livestream');
      expect(
        (screen.getByLabelText('Status') as HTMLSelectElement).selectedOptions[0]?.textContent,
      ).toBe('archived');
      fireEvent.change(screen.getByLabelText('Content title'), {
        target: { value: 'Pilot episode, take two' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));

      await vi.waitFor(() => expect(onClose).toHaveBeenCalled());
      const patch = updateContent.mock.calls[0]![1];
      expect(patch.title).toBe('Pilot episode, take two');
      expect(Object.hasOwn(patch, 'type')).toBe(false);
      expect(Object.hasOwn(patch, 'status')).toBe(false);
    } finally {
      updateContent.mockRestore();
    }
  });

  // A synced publishDate can be a full timestamp. The editor sent it back
  // unchanged on every save, and the validator only accepts a calendar day,
  // so no edit to the item could be saved.
  it('shows a timestamp publish date as its local day and does not send it back', async () => {
    const updateContent = vi.spyOn(contentLib, 'updateContent');
    const item = {
      id: 'c-1',
      title: 'Pilot episode',
      type: 'video',
      status: 'idea',
      publishDate: new Date(2026, 10, 20, 10).toISOString(),
      checklist: [],
    } as unknown as Content;
    const onClose = vi.fn();
    try {
      updateContent.mockResolvedValue(undefined as never);
      render(createElement(ContentEditor, { item, domains: [], onClose }));

      expect((screen.getByLabelText('Content publish date') as HTMLInputElement).value).toBe(
        '2026-11-20',
      );
      fireEvent.change(screen.getByLabelText('Content title'), { target: { value: 'Pilot' } });
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));

      await vi.waitFor(() => expect(onClose).toHaveBeenCalled());
      expect(updateContent.mock.calls[0]![1]).toEqual({ title: 'Pilot' });
    } finally {
      updateContent.mockRestore();
    }
  });

  it('saves only the edited field, keeping changes that synced in meanwhile', async () => {
    const updateContent = vi.spyOn(contentLib, 'updateContent');
    const item = {
      id: 'c-1',
      title: 'Pilot episode',
      type: 'video',
      status: 'idea',
      outline: 'Old outline',
      checklist: [],
    } as unknown as Content;
    const onClose = vi.fn();
    try {
      updateContent.mockResolvedValue(undefined as never);
      const view = render(createElement(ContentEditor, { item, domains: [], onClose }));
      const synced = { ...item, status: 'draft', outline: 'New outline' } as Content;
      view.rerender(createElement(ContentEditor, { item: synced, domains: [], onClose }));

      fireEvent.change(screen.getByLabelText('Content channel'), { target: { value: ' Blog ' } });
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));

      await vi.waitFor(() => expect(onClose).toHaveBeenCalled());
      expect(updateContent.mock.calls).toEqual([['c-1', { channel: 'Blog' }]]);
    } finally {
      updateContent.mockRestore();
    }
  });
});

describe('ContentCard', () => {
  it('names the item its external link opens', () => {
    const item = {
      id: 'c-1',
      title: 'Pilot episode',
      type: 'video',
      status: 'idea',
      url: 'https://example.com/pilot',
      checklist: [],
    } as unknown as Content;
    render(createElement(ContentCard, { item, isOpen: false, onToggle: () => {}, domains: [] }));

    expect(screen.getByRole('link', { name: 'Open link: Pilot episode' })).toBeTruthy();
  });

  it('toggles from a title button that leaves the link outside it', () => {
    const item = {
      id: 'c-1',
      title: 'Pilot episode',
      type: 'video',
      status: 'idea',
      channel: 'YouTube',
      url: 'https://example.com/pilot',
      checklist: [],
    } as unknown as Content;
    const onToggle = vi.fn();
    render(createElement(ContentCard, { item, isOpen: false, onToggle, domains: [] }));

    const toggle = screen.getByRole('button', { name: 'Pilot episode' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.contains(screen.getByRole('link'))).toBe(false);
    expect(toggle.closest('[role="button"]')).toBeNull();

    fireEvent.click(toggle);
    expect(onToggle).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText('YouTube'));
    expect(onToggle).toHaveBeenCalledTimes(2);
  });

  it('names a synced type this build does not know instead of crashing', () => {
    const item = {
      id: 'c-1',
      title: 'Pilot episode',
      type: 'livestream',
      status: 'idea',
      checklist: [],
    } as unknown as Content;
    render(createElement(ContentCard, { item, isOpen: false, onToggle: () => {}, domains: [] }));

    expect(screen.getByText('livestream')).toBeTruthy();
  });
});

describe('ContentBoard', () => {
  it('announces that the board is loading instead of showing a silent dot', async () => {
    render(createElement(ContentBoard));

    const status = screen.getByRole('status');
    expect(status.textContent).toBe('Loading content');
    expect(status.getAttribute('aria-busy')).toBe('true');
    expect(await screen.findByText('A clean slate.')).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('titles every status column and phone group with a level-2 heading', async () => {
    liveContent = [{ id: 'c-1', title: 'Pilot episode', type: 'video', status: 'idea' }];
    render(createElement(ContentBoard));
    await screen.findAllByText('Pilot episode');

    const statuses = ['Idea', 'Outline', 'Draft', 'Editing', 'Waiting', 'Published', 'Done'];
    // The desktop columns show every status; the phone list skips empty groups.
    expect(
      screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent),
    ).toEqual([...statuses, 'Idea1']);
    expect(
      screen.getByRole('heading', { level: 2, name: /^Idea\s*1$/ }).querySelector('button'),
    ).toBeTruthy();
  });
});

describe('ContentEditor title', () => {
  const item = {
    id: 'c-1',
    title: 'Pilot episode',
    type: 'video',
    status: 'idea',
    checklist: [],
  } as unknown as Content;

  it('asks for a title instead of closing with the old one kept', async () => {
    const update = vi.spyOn(contentLib, 'updateContent').mockResolvedValue(null);
    const onClose = vi.fn();
    render(createElement(ContentEditor, { item, domains: [], onClose }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Content title' }), {
      target: { value: '  ' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Enter a title to save this item. Your edits are still here.',
    );
    expect(update).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    update.mockRestore();
  });
});
