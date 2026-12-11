// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Person } from '@ops-dashboard/core';

vi.mock('dexie-react-hooks', () => ({ useLiveQuery: () => undefined }));
const { updatePerson } = vi.hoisted(() => ({ updatePerson: vi.fn() }));
vi.mock('@/lib/people', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/people')>()),
  updatePerson,
}));

const { PersonDetail } = await import('./person-detail');

afterEach(() => {
  cleanup();
  updatePerson.mockReset();
});

const base = {
  id: 'person-1',
  name: 'Ada',
  facts: [
    { id: 'f1', label: 'Birthday', value: 'March 15' },
    { id: 'f2', label: 'Kids', value: 'Two' },
  ],
  interactions: [
    { id: 'i1', date: '2026-11-02T12:00:00.000Z', note: 'Coffee' },
    { id: 'i2', date: '2026-11-01T12:00:00.000Z', note: 'Lunch' },
  ],
} as unknown as Person;

const props = (person: Person) => ({ person, domains: [], onClose: () => {}, onDeleted: () => {} });

/**
 * Confirms a remove and then renders the person `updatePerson` was given, as
 * the live query behind the panel would.
 */
async function confirmRemove(name: string, rerender: (person: Person) => void) {
  let saved: Person = base;
  updatePerson.mockImplementation(async (_id: string, patch: Partial<Person>) => {
    saved = { ...saved, ...patch };
  });
  const button = screen.getByRole('button', { name });
  button.focus();
  fireEvent.click(button);
  await act(async () => fireEvent.click(button));
  act(() => rerender(saved));
}

// The panel focuses its Close button on the next frame after it opens.
const openingFrame = () => act(() => new Promise((resolve) => requestAnimationFrame(resolve)));

async function renderPanel() {
  const view = render(createElement(PersonDetail, props(base)));
  await openingFrame();
  return (person: Person) => view.rerender(createElement(PersonDetail, props(person)));
}

describe('PersonDetail focus after a fact or interaction is removed', () => {
  it('moves focus to the next fact’s remove button', async () => {
    const rerender = await renderPanel();

    await confirmRemove('Remove fact: Birthday', rerender);

    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Remove fact: Kids' }));
  });

  it('moves focus to the next interaction’s remove button', async () => {
    const rerender = await renderPanel();

    await confirmRemove('Remove interaction: Coffee', rerender);

    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Remove interaction: Lunch' }),
    );
  });

  it('keeps focus in the facts section once the last fact is removed', async () => {
    const view = render(
      createElement(PersonDetail, props({ ...base, facts: [base.facts![0]!] } as Person)),
    );
    await openingFrame();
    updatePerson.mockResolvedValue(undefined);
    const button = screen.getByRole('button', { name: 'Remove fact: Birthday' });
    button.focus();
    fireEvent.click(button);
    await act(async () => fireEvent.click(button));
    act(() => view.rerender(createElement(PersonDetail, props({ ...base, facts: [] } as Person))));

    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement?.contains(screen.getByText('No facts recorded yet.'))).toBe(true);
  });

  it('leaves focus on the button when the removal fails', async () => {
    await renderPanel();
    updatePerson.mockRejectedValue(new Error('Database closed'));
    const button = screen.getByRole('button', { name: 'Remove fact: Birthday' });
    button.focus();
    fireEvent.click(button);
    await act(async () => fireEvent.click(button));

    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Remove fact: Birthday' }),
    );
  });
});
