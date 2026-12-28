// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { JournalEntry, Note } from '@ops-dashboard/core';
import { ExpandableText } from './expandable-text';
import { JournalCard } from './journal-list';
import { NoteCard } from './notes-view';

afterEach(cleanup);

const long = `${'word '.repeat(100)}the last line`;

describe('ExpandableText', () => {
  it('has no button when the whole text already shows', () => {
    render(createElement(ExpandableText, { text: 'Short.', limit: 20, name: 'Note' }));

    expect(screen.getByText('Short.')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it.each([
    ['note', createElement(NoteCard, { note: { id: 'n', title: 'Plan', body: long } as Note })],
    [
      'journal entry',
      createElement(JournalCard, {
        entry: { id: 'j', title: 'Plan', body: long, date: '2026-12-01' } as JournalEntry,
      }),
    ],
  ])('shows the rest of a long %s and folds it again', (_kind, card) => {
    render(card);
    expect(screen.queryByText(/the last line/)).toBeNull();
    const toggle = screen.getByRole('button', { name: /^Show more of .*Plan$/ });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');

    fireEvent.click(toggle);
    expect(screen.getByText(/the last line/)).toBeTruthy();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: /^Show less/ }));
    expect(screen.queryByText(/the last line/)).toBeNull();
  });
});
