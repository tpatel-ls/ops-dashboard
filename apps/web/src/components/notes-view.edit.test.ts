// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Note } from '@ops-dashboard/core';

const { updateNote } = vi.hoisted(() => ({ updateNote: vi.fn() }));
vi.mock('@/lib/notes', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/notes')>()),
  updateNote,
}));

const { NoteCard } = await import('./notes-view');

afterEach(() => {
  cleanup();
  updateNote.mockReset();
});

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: string) =>
  act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });

const note = {
  id: 'n1',
  title: 'Pricng',
  body: 'Raise tiers',
  source: 'Call',
  tags: ['money'],
} as unknown as Note;

describe('NoteCard editing', () => {
  it('saves only the edited field and returns focus to the Edit button', async () => {
    updateNote.mockResolvedValue(null);
    render(createElement(NoteCard, { note }));
    await press('Edit note: Pricng');
    expect((screen.getByLabelText('Note body') as HTMLTextAreaElement).value).toBe('Raise tiers');
    type('Note title', 'Pricing');
    await press('Save Note');

    expect(updateNote).toHaveBeenCalledWith('n1', { title: 'Pricing' });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Edit note: Pricng' }));
  });

  it('clears an optional field with an explicit undefined', async () => {
    updateNote.mockResolvedValue(null);
    render(createElement(NoteCard, { note }));
    await press('Edit note: Pricng');
    type('Note source', '');
    type('Note tags', '#money, plans');
    await press('Save Note');

    const patch = updateNote.mock.calls[0]![1];
    expect(Object.keys(patch)).toEqual(['source', 'tags']);
    expect(patch).toEqual({ source: undefined, tags: ['money', 'plans'] });
  });

  it('edits a note that has a title and no body', async () => {
    updateNote.mockResolvedValue(null);
    render(createElement(NoteCard, { note: { ...note, body: '' } }));
    await press('Edit note: Pricng');
    type('Note title', 'Pricing');
    await press('Save Note');

    expect(updateNote).toHaveBeenCalledWith('n1', { title: 'Pricing' });
  });

  it('keeps the draft open when the save fails', async () => {
    updateNote.mockRejectedValueOnce(new Error('Database closed'));
    render(createElement(NoteCard, { note }));
    await press('Edit note: Pricng');
    type('Note body', 'Raise all tiers');
    await press('Save Note');

    expect(screen.getByRole('alert').textContent).toContain('Database closed');
    expect((screen.getByLabelText('Note body') as HTMLTextAreaElement).value).toBe(
      'Raise all tiers',
    );
  });
});
