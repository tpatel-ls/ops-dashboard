// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Note } from '@ops-dashboard/core';

const { createNote, deleteNote, updateNote } = vi.hoisted(() => ({
  createNote: vi.fn(),
  deleteNote: vi.fn(),
  updateNote: vi.fn(),
}));
vi.mock('@/lib/notes', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/notes')>();
  createNote.mockImplementation(actual.createNote);
  deleteNote.mockImplementation(actual.deleteNote);
  updateNote.mockImplementation(actual.updateNote);
  return { ...actual, createNote, deleteNote, updateNote };
});

const { NoteCard, NoteForm } = await import('./notes-view');

afterEach(cleanup);

describe('NoteForm', () => {
  it('reports a rejected save and keeps the draft', async () => {
    const onSaved = vi.fn();
    render(createElement(NoteForm, { onSaved, onCancel: () => {} }));
    fireEvent.change(screen.getByLabelText('Note body'), { target: { value: 'Keep this' } });
    // The source limit is 200 characters, so createNote rejects this one.
    fireEvent.change(screen.getByLabelText('Note source'), { target: { value: 'x'.repeat(201) } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Note' }));

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Could not save this note. Your draft is still here. Note source must contain at most 200 characters.',
    );
    expect(onSaved).not.toHaveBeenCalled();
    expect((screen.getByLabelText('Note body') as HTMLTextAreaElement).value).toBe('Keep this');
    expect(screen.getByRole('button', { name: 'Save Note' }).hasAttribute('disabled')).toBe(false);
  });
});

describe('NoteForm tags', () => {
  it('saves a typed #tag without the hash the chip already draws', async () => {
    createNote.mockResolvedValueOnce({});
    const onSaved = vi.fn();
    render(createElement(NoteForm, { onSaved, onCancel: () => {} }));
    fireEvent.change(screen.getByLabelText('Note body'), { target: { value: 'Tagged note' } });
    fireEvent.change(screen.getByLabelText('Note tags'), { target: { value: '#idea, reading' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Note' }));

    await vi.waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(createNote).toHaveBeenLastCalledWith(
      expect.objectContaining({ body: 'Tagged note', tags: ['idea', 'reading'] }),
    );
  });
});

describe('NoteCard', () => {
  it('does not cut a long title, which is shown nowhere else', () => {
    const title = 'Questions to settle before the quarterly planning meeting with the team';
    const note = { id: 'n1', title, body: 'Budget', tags: [] } as unknown as Note;
    render(createElement(NoteCard, { note }));

    expect(screen.getByText(title).className).not.toMatch(/truncate|line-clamp/);
  });

  it('names the note its flag and delete buttons act on', () => {
    render(
      createElement('ul', null, [
        createElement(NoteCard, {
          key: 'n1',
          note: { id: 'n1', title: 'Pricing', body: 'Raise tiers', tags: [] } as unknown as Note,
        }),
        createElement(NoteCard, {
          key: 'n2',
          note: {
            id: 'n2',
            body: 'Call the bank',
            tags: [],
            flaggedForReview: true,
          } as unknown as Note,
        }),
      ]),
    );

    expect(screen.getByRole('button', { name: 'Flag note for review: Pricing' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Delete note: Pricing' })).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Unflag note for review: Call the bank' }),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Delete note: Call the bank' })).toBeTruthy();
  });
});

describe('NoteCard failures', () => {
  const note = { id: 'n1', title: 'Pricing', body: 'Raise tiers', tags: [] } as unknown as Note;

  it('reports a delete that fails instead of doing nothing', async () => {
    deleteNote.mockRejectedValueOnce(new Error('Database closed'));
    render(createElement('ul', null, createElement(NoteCard, { note })));
    fireEvent.click(screen.getByRole('button', { name: 'Delete note: Pricing' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm deleting note: Pricing' }));

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Could not delete this note. Database closed',
    );
    expect(screen.getByRole('button', { name: 'Delete note: Pricing' })).toBeTruthy();
  });

  it('reports a review flag that fails to save', async () => {
    updateNote.mockRejectedValueOnce(new TypeError('boom'));
    render(createElement('ul', null, createElement(NoteCard, { note })));
    fireEvent.click(screen.getByRole('button', { name: 'Flag note for review: Pricing' }));

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Could not change the review flag on this note.',
    );
  });
});

describe('NoteForm focus', () => {
  it('takes focus on open, because the add button it replaces unmounts', () => {
    render(createElement(NoteForm, { onSaved: () => {}, onCancel: () => {} }));
    expect(document.activeElement).toBe(screen.getByLabelText('Note title'));
  });
});
