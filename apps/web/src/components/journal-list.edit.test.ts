// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { JournalEntry } from '@ops-dashboard/core';

const { updateJournalEntry } = vi.hoisted(() => ({ updateJournalEntry: vi.fn() }));
vi.mock('@/lib/journal', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/journal')>()),
  updateJournalEntry,
}));

const { JournalCard } = await import('./journal-list');

afterEach(() => {
  cleanup();
  updateJournalEntry.mockReset();
});

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: string) =>
  act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });

const entry = {
  id: 'j1',
  date: '2026-10-30',
  body: 'Shiped the plan.',
  mediaUrls: [],
  tags: ['work'],
} as unknown as JournalEntry;
const edit = 'Edit entry from Friday, 30 Oct 2026: Shiped the plan.';

describe('JournalCard editing', () => {
  it('saves only the edited field and returns focus to the Edit button', async () => {
    updateJournalEntry.mockResolvedValue(null);
    render(createElement(JournalCard, { entry }));
    await press(edit);
    expect(document.activeElement).toBe(screen.getByLabelText('Entry text'));
    type('Entry text', 'Shipped the plan.');
    await press('Save Entry');

    expect(updateJournalEntry).toHaveBeenCalledWith('j1', { body: 'Shipped the plan.' });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: edit }));
  });

  it('keeps the draft open when the save fails', async () => {
    updateJournalEntry.mockRejectedValueOnce(new Error('Database closed'));
    render(createElement(JournalCard, { entry }));
    await press(edit);
    type('Entry title', 'Launch');
    await press('Save Entry');

    expect(screen.getByRole('alert').textContent).toContain('Database closed');
    expect((screen.getByLabelText('Entry title') as HTMLInputElement).value).toBe('Launch');
  });
});

describe('JournalCard mood', () => {
  it('corrects or clears the mood of a saved entry', async () => {
    updateJournalEntry.mockResolvedValue(null);
    render(createElement(JournalCard, { entry: { ...entry, mood: 'rough' } }));
    await press(edit);
    type('Entry mood', 'good');
    await press('Save Entry');
    expect(updateJournalEntry).toHaveBeenLastCalledWith('j1', { mood: 'good' });

    await press(edit);
    type('Entry mood', '');
    await press('Save Entry');
    expect(updateJournalEntry).toHaveBeenLastCalledWith('j1', { mood: undefined });
  });

  it('keeps a mood it has no label for instead of showing another', async () => {
    render(createElement(JournalCard, { entry: { ...entry, mood: 'wistful' } }));
    await press(edit);
    expect((screen.getByLabelText('Entry mood') as HTMLSelectElement).value).toBe('wistful');
  });
});
