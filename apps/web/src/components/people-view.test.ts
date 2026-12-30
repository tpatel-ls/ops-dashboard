// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Person } from '@ops-dashboard/core';

let people: Person[] = [];

// The first query lists the people; the second, keyed on the selection, finds
// the open person, and none is open here.
vi.mock('dexie-react-hooks', () => ({
  useLiveQuery: (_query: unknown, deps?: unknown[]) =>
    deps ? null : { peopleWithDomains: people.map((person) => ({ person })), domains: [] },
}));

const { CreatePersonForm, PeopleView } = await import('./people-view');

afterEach(() => {
  cleanup();
  people = [];
  vi.useRealTimers();
});

describe('CreatePersonForm', () => {
  it('reports a rejected save and keeps the details', async () => {
    const onCreated = vi.fn();
    render(createElement(CreatePersonForm, { onCreated, onCancel: () => {} }));
    fireEvent.change(screen.getByLabelText('Person name'), { target: { value: 'Ada' } });
    // The relationship limit is 200 characters, so createPerson rejects this one.
    fireEvent.change(screen.getByLabelText('Relationship'), { target: { value: 'x'.repeat(201) } });
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Could not create this person. Your details are still here. Person relationship must contain at most 200 characters.',
    );
    expect(onCreated).not.toHaveBeenCalled();
    expect((screen.getByLabelText('Person name') as HTMLInputElement).value).toBe('Ada');
  });
});

describe('PeopleView', () => {
  it('does not report a failed search while the first person is being added', () => {
    render(createElement(PeopleView));
    fireEvent.click(screen.getByRole('button', { name: 'Add your first person' }));

    expect(screen.getByRole('textbox', { name: 'Person name' })).toBeTruthy();
    expect(screen.queryByText(/No people match/)).toBeNull();
  });

  it('names each card once, not again through its avatar', () => {
    people = [
      { id: 'p1', name: 'Ada Lovelace', facts: [], interactions: [] },
      {
        id: 'p2',
        name: 'Grace Hopper',
        avatarUrl: 'https://example.com/grace.png',
        facts: [],
        interactions: [],
      },
    ] as unknown as Person[];
    render(createElement(PeopleView));

    expect(screen.getByRole('button', { name: /^Ada Lovelace\b/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Grace Hopper\b/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Grace Hopper Grace Hopper/ })).toBeNull();
  });

  it('moves a last interaction from today to yesterday at midnight on a page left open', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 28, 23, 59, 30));
    people = [
      {
        id: 'person-1',
        name: 'Ada',
        facts: [],
        interactions: [{ id: 'i1', date: '2026-11-28', note: 'Coffee' }],
      } as unknown as Person,
    ];
    render(createElement(PeopleView));
    expect(screen.getByText('today')).toBeTruthy();

    await act(async () => vi.advanceTimersByTimeAsync(60_000));

    expect(screen.getByText('yesterday')).toBeTruthy();
  });
});

describe('PeopleView create form', () => {
  it('reports whether it is open and returns focus to its button when cancelled', () => {
    render(createElement(PeopleView));
    const add = screen.getByRole('button', { name: 'New person' });
    expect(add.getAttribute('aria-expanded')).toBe('false');

    fireEvent.click(add);
    expect(add.getAttribute('aria-expanded')).toBe('true');
    const cancel = screen.getAllByRole('button', { name: 'Cancel' }).at(-1)!;
    cancel.focus();
    fireEvent.click(cancel);

    expect(add.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(add);
  });
});
