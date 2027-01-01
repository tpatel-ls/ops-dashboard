// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Domain, Person } from '@ops-dashboard/core';

vi.mock('dexie-react-hooks', () => ({ useLiveQuery: () => undefined }));

const { PersonDetail } = await import('./person-detail');
const peopleLib = await import('@/lib/people');

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const person = { id: 'person-1', name: 'Ada', facts: [], interactions: [] } as unknown as Person;

function renderDetail() {
  render(
    createElement(PersonDetail, { person, domains: [], onClose: () => {}, onDeleted: () => {} }),
  );
}

describe('PersonDetail outline', () => {
  it('heads the facts and interactions sections under the person name', () => {
    renderDetail();

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('heading', { level: 2 }).textContent).toBe('Ada');
    expect(
      within(dialog)
        .getAllByRole('heading', { level: 3 })
        .map((heading) => heading.textContent),
    ).toEqual(['Facts', 'Interactions']);
  });
});

describe('PersonDetail add forms', () => {
  it('reports a rejected fact and keeps the draft', async () => {
    renderDetail();
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    // Fact labels are limited to 200 characters, so the real validator rejects this one.
    const label = 'x'.repeat(201);
    fireEvent.change(screen.getByLabelText('Fact label'), { target: { value: label } });
    fireEvent.change(screen.getByLabelText('Fact value'), { target: { value: 'March 15' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add fact' }));

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Could not save this fact. Your draft is still here. Fact label must contain at most 200 characters.',
    );
    expect((screen.getByLabelText('Fact label') as HTMLInputElement).value).toBe(label);
  });

  it('reports a rejected interaction and keeps the draft', async () => {
    renderDetail();
    fireEvent.click(screen.getByRole('button', { name: 'Log' }));
    // Interaction notes are limited to 4000 characters.
    const note = 'x'.repeat(4001);
    fireEvent.change(screen.getByLabelText('Interaction notes'), { target: { value: note } });
    fireEvent.click(screen.getByRole('button', { name: 'Log interaction' }));

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Could not log this interaction. Your draft is still here. Interaction note must contain at most 4000 characters.',
    );
    expect((screen.getByLabelText('Interaction notes') as HTMLTextAreaElement).value).toBe(note);
  });
});

describe('PersonDetail fields', () => {
  it('reports a relationship the validator rejects instead of looking saved', async () => {
    renderDetail();
    // The relationship limit is 200 characters.
    const field = screen.getByLabelText('Relationship');
    fireEvent.change(field, { target: { value: 'x'.repeat(201) } });
    fireEvent.blur(field);

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Could not save the relationship. It is still in the field. Person relationship must contain at most 200 characters.',
    );
  });
});

describe('PersonDetail domain picker', () => {
  const work = { id: 'work', name: 'Work' } as Domain;
  const old = { id: 'old', name: 'Old Show', archivedAt: '2026-10-01T00:00:00.000Z' } as Domain;
  const gone = { id: 'gone', name: 'Gone', archivedAt: '2026-10-01T00:00:00.000Z' } as Domain;

  it('offers an archived domain only to the person still linked to it', () => {
    const linked = { ...person, domainId: 'old' } as Person;
    render(
      createElement(PersonDetail, {
        person: linked,
        domains: [work, old, gone],
        onClose: () => {},
        onDeleted: () => {},
      }),
    );

    const select = screen.getByRole('combobox', { name: 'Person domain' }) as HTMLSelectElement;
    expect(Array.from(select.options).map((option) => option.textContent)).toEqual([
      '- none -',
      'Work',
      'Old Show (archived)',
    ]);
    expect(select.value).toBe('old');
  });

  it('hides the picker when every domain is archived and none is linked', () => {
    render(
      createElement(PersonDetail, {
        person,
        domains: [old, gone],
        onClose: () => {},
        onDeleted: () => {},
      }),
    );

    expect(screen.queryByRole('combobox', { name: 'Person domain' })).toBeNull();
  });
});

describe('PersonDetail unsaved fields', () => {
  it('saves a name and relationship typed just before Escape closes the panel', () => {
    const updatePerson = vi.spyOn(peopleLib, 'updatePerson').mockResolvedValue(undefined as never);
    let open = true;
    const { rerender } = render(
      createElement(PersonDetail, {
        person,
        domains: [],
        onClose: () => {
          open = false;
        },
        onDeleted: () => {},
      }),
    );
    fireEvent.change(screen.getByLabelText('Person name'), { target: { value: 'Ada Lovelace' } });
    fireEvent.change(screen.getByLabelText('Relationship'), { target: { value: 'mentor' } });
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(open).toBe(false);
    rerender(createElement('div'));

    expect(updatePerson).toHaveBeenCalledTimes(1);
    expect(updatePerson).toHaveBeenCalledWith('person-1', {
      name: 'Ada Lovelace',
      relationship: 'mentor',
    });
    updatePerson.mockRestore();
  });
});

describe('PersonDetail rows', () => {
  it('names the fact or interaction each remove button deletes', () => {
    const withRows = {
      ...person,
      facts: [
        { id: 'f1', label: 'Birthday', value: 'March 15' },
        { id: 'f2', label: 'Kids', value: 'Two' },
      ],
      interactions: [
        { id: 'i1', date: '2026-11-01T12:00:00.000Z', note: 'Coffee at the market' },
        { id: 'i2', date: '2026-11-02T12:00:00.000Z', note: `Long call ${'x'.repeat(100)}` },
      ],
    } as unknown as Person;
    render(
      createElement(PersonDetail, {
        person: withRows,
        domains: [],
        onClose: () => {},
        onDeleted: () => {},
      }),
    );

    expect(screen.getByRole('button', { name: 'Remove fact: Birthday' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Remove fact: Kids' })).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Remove interaction: Coffee at the market' }),
    ).toBeTruthy();
    const long = screen.getByRole('button', { name: /^Remove interaction: Long call x+…$/ });
    expect(Array.from(long.getAttribute('aria-label')!).length).toBeLessThan(85);
  });

  it('removes a fact or an interaction only on a second activation', () => {
    const updatePerson = vi.spyOn(peopleLib, 'updatePerson').mockResolvedValue(undefined as never);
    const withRows = {
      ...person,
      facts: [{ id: 'f1', label: 'Birthday', value: 'March 15' }],
      interactions: [{ id: 'i1', date: '2026-11-01T12:00:00.000Z', note: 'Coffee' }],
    } as unknown as Person;
    render(
      createElement(PersonDetail, {
        person: withRows,
        domains: [],
        onClose: () => {},
        onDeleted: () => {},
      }),
    );

    const fact = screen.getByRole('button', { name: 'Remove fact: Birthday' });
    fireEvent.click(fact);
    fireEvent.blur(fact);
    fireEvent.click(fact);
    const interaction = screen.getByRole('button', { name: 'Remove interaction: Coffee' });
    fireEvent.click(interaction);
    expect(updatePerson).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Confirm remove fact: Birthday' }));
    expect(updatePerson).toHaveBeenLastCalledWith('person-1', { facts: [] });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm remove interaction: Coffee' }));
    expect(updatePerson).toHaveBeenLastCalledWith('person-1', { interactions: [] });
    updatePerson.mockRestore();
  });
});

describe('PersonDetail changes from elsewhere', () => {
  const props = { domains: [], onClose: () => {}, onDeleted: () => {} };
  const friend = { ...person, relationship: 'friend' };
  const synced = { ...friend, name: 'Ada Lovelace', relationship: 'mentor' };

  it('shows a newer name and relationship, and does not save the old ones over them', () => {
    const update = vi.spyOn(peopleLib, 'updatePerson').mockResolvedValue(null);
    try {
      const view = render(createElement(PersonDetail, { ...props, person: friend }));
      view.rerender(createElement(PersonDetail, { ...props, person: synced }));

      const name = screen.getByLabelText<HTMLInputElement>('Person name');
      const relationship = screen.getByLabelText<HTMLInputElement>('Relationship');
      expect([name.value, relationship.value]).toEqual(['Ada Lovelace', 'mentor']);
      fireEvent.blur(name);
      fireEvent.blur(relationship);
      view.unmount();
      expect(update).not.toHaveBeenCalled();
    } finally {
      update.mockRestore();
    }
  });

  it('keeps an edit in progress when the same field changes elsewhere', () => {
    const update = vi.spyOn(peopleLib, 'updatePerson').mockResolvedValue(null);
    try {
      const view = render(createElement(PersonDetail, { ...props, person: friend }));
      const name = screen.getByLabelText<HTMLInputElement>('Person name');
      fireEvent.change(name, { target: { value: 'Countess Ada' } });
      view.rerender(createElement(PersonDetail, { ...props, person: synced }));

      expect(name.value).toBe('Countess Ada');
      view.unmount();
      expect(update).toHaveBeenCalledWith('person-1', { name: 'Countess Ada' });
    } finally {
      update.mockRestore();
    }
  });
});

describe('PersonDetail Escape', () => {
  it('closes only the add form when Escape is pressed inside it', () => {
    const onClose = vi.fn();
    render(createElement(PersonDetail, { person, domains: [], onClose, onDeleted: () => {} }));
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    fireEvent.keyDown(screen.getByLabelText('Fact label'), { key: 'Escape' });

    expect(screen.queryByLabelText('Fact label')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes only the interaction form on Escape and keeps the typed note', () => {
    const onClose = vi.fn();
    render(createElement(PersonDetail, { person, domains: [], onClose, onDeleted: () => {} }));
    fireEvent.click(screen.getByRole('button', { name: 'Log' }));
    fireEvent.change(screen.getByLabelText('Interaction notes'), {
      target: { value: 'Talked about the move' },
    });
    fireEvent.keyDown(screen.getByLabelText('Interaction notes'), { key: 'Escape' });

    expect(screen.queryByLabelText('Interaction notes')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Log' }));
    expect((screen.getByLabelText('Interaction notes') as HTMLTextAreaElement).value).toBe(
      'Talked about the move',
    );
  });
});

describe('PersonDetail interaction dates', () => {
  it('moves an interaction from today to yesterday at midnight on a panel left open', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 28, 23, 59, 30));
    const withInteraction = {
      ...person,
      interactions: [{ id: 'i1', date: '2026-11-28', note: 'Coffee at the market' }],
    } as unknown as Person;
    render(
      createElement(PersonDetail, {
        person: withInteraction,
        domains: [],
        onClose: () => {},
        onDeleted: () => {},
      }),
    );
    expect(screen.getByText('today')).toBeTruthy();

    await act(async () => vi.advanceTimersByTimeAsync(60_000));

    expect(screen.getByText('yesterday')).toBeTruthy();
  });
});

describe('PersonDetail add form focus', () => {
  it('returns focus to Add and Log when their forms close inside the dialog', () => {
    render(
      createElement(PersonDetail, { person, domains: [], onClose: () => {}, onDeleted: () => {} }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    fireEvent.keyDown(screen.getByLabelText('Fact label'), { key: 'Escape' });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add' }));

    fireEvent.click(screen.getByRole('button', { name: 'Log' }));
    fireEvent.keyDown(screen.getByLabelText('Interaction notes'), { key: 'Escape' });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Log' }));
  });
});

describe('PersonDetail add buttons', () => {
  it('report whether the fact and interaction forms are open', () => {
    render(
      createElement(PersonDetail, { person, domains: [], onClose: () => {}, onDeleted: () => {} }),
    );
    const add = screen.getByRole('button', { name: 'Add' });
    const log = screen.getByRole('button', { name: 'Log' });
    expect(add.getAttribute('aria-expanded')).toBe('false');
    expect(log.getAttribute('aria-expanded')).toBe('false');

    fireEvent.click(add);
    expect(add.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(log);
    expect(log.getAttribute('aria-expanded')).toBe('true');
  });
});

describe('PersonDetail failures', () => {
  const withRows = {
    ...person,
    facts: [{ id: 'f1', label: 'Birthday', value: 'March 15' }],
    interactions: [{ id: 'i1', date: '2026-11-01T12:00:00.000Z', note: 'Coffee' }],
  } as unknown as Person;

  it('reports a fact or interaction removal that fails', async () => {
    const updatePerson = vi
      .spyOn(peopleLib, 'updatePerson')
      .mockRejectedValue(new Error('Database closed'));
    try {
      render(
        createElement(PersonDetail, {
          person: withRows,
          domains: [],
          onClose: () => {},
          onDeleted: () => {},
        }),
      );
      fireEvent.click(screen.getByRole('button', { name: 'Remove fact: Birthday' }));
      fireEvent.click(screen.getByRole('button', { name: 'Confirm remove fact: Birthday' }));
      expect((await screen.findByRole('alert')).textContent).toBe(
        'Could not remove this fact. Database closed',
      );

      fireEvent.click(screen.getByRole('button', { name: 'Remove interaction: Coffee' }));
      fireEvent.click(screen.getByRole('button', { name: 'Confirm remove interaction: Coffee' }));
      await vi.waitFor(() =>
        expect(screen.getAllByRole('alert').map((alert) => alert.textContent)).toContain(
          'Could not remove this interaction. Database closed',
        ),
      );
    } finally {
      updatePerson.mockRestore();
    }
  });

  it('reports a person delete that fails and keeps the panel open', async () => {
    const deletePerson = vi
      .spyOn(peopleLib, 'deletePerson')
      .mockRejectedValue(new TypeError('boom'));
    const onDeleted = vi.fn();
    try {
      render(createElement(PersonDetail, { person, domains: [], onClose: () => {}, onDeleted }));
      fireEvent.click(screen.getByRole('button', { name: 'Delete person' }));
      fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

      expect((await screen.findByRole('alert')).textContent).toBe('Could not delete this person.');
      expect(deletePerson).toHaveBeenCalledWith('person-1');
      expect(onDeleted).not.toHaveBeenCalled();
      expect(screen.getByRole('button', { name: 'Delete person' })).toBeTruthy();
    } finally {
      deletePerson.mockRestore();
    }
  });
});

describe('PersonDetail delete confirmation focus', () => {
  it('moves to Cancel when asked to confirm and back to Delete person after', () => {
    renderDetail();
    const trash = screen.getByRole('button', { name: 'Delete person' });
    trash.focus();
    fireEvent.click(trash);

    const cancel = screen.getByRole('button', { name: 'Cancel' });
    expect(document.activeElement).toBe(cancel);

    fireEvent.click(cancel);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Delete person' }));
  });
});

describe('PersonDetail repeated submits', () => {
  it('save one fact and one interaction while the first save is in flight', async () => {
    let settle = () => {};
    const updatePerson = vi
      .spyOn(peopleLib, 'updatePerson')
      .mockImplementation(() => new Promise((resolve) => (settle = () => resolve(null))));
    try {
      renderDetail();
      fireEvent.click(screen.getByRole('button', { name: 'Add' }));
      fireEvent.change(screen.getByLabelText('Fact label'), { target: { value: 'Birthday' } });
      const value = screen.getByLabelText('Fact value');
      fireEvent.change(value, { target: { value: 'March 15' } });
      fireEvent.keyDown(value, { key: 'Enter' });
      fireEvent.keyDown(value, { key: 'Enter' });
      expect(updatePerson).toHaveBeenCalledTimes(1);
      await act(async () => settle());

      fireEvent.click(screen.getByRole('button', { name: 'Log' }));
      fireEvent.change(screen.getByLabelText('Interaction notes'), { target: { value: 'Tea' } });
      const log = screen.getByRole('button', { name: 'Log interaction' });
      fireEvent.click(log);
      fireEvent.click(log);
      expect(updatePerson).toHaveBeenCalledTimes(2);
      await act(async () => settle());
    } finally {
      updatePerson.mockRestore();
    }
  });
});

describe('PersonDetail fact edit', () => {
  const birthday = { id: 'f1', label: 'Birthday', value: 'March 5' };
  const city = { id: 'f2', label: 'City', value: 'Tulsa' };
  const withFacts = { ...person, facts: [birthday, city] } as unknown as Person;
  const open = async () => {
    render(
      createElement(PersonDetail, {
        person: withFacts,
        domains: [],
        onClose: () => {},
        onDeleted: () => {},
      }),
    );
    // The panel takes focus on the next frame; edit after that, as a user would.
    await act(async () => {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    });
    fireEvent.click(screen.getByRole('button', { name: 'Edit fact: Birthday' }));
  };

  it('corrects one fact in place', async () => {
    const updatePerson = vi.spyOn(peopleLib, 'updatePerson').mockResolvedValue(null);
    try {
      await open();
      fireEvent.change(screen.getByLabelText('Fact value'), { target: { value: ' March 15 ' } });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      });

      expect(updatePerson).toHaveBeenCalledWith('person-1', {
        facts: [{ ...birthday, value: 'March 15' }, city],
      });
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: 'Edit fact: Birthday' }),
      );
    } finally {
      updatePerson.mockRestore();
    }
  });

  it('names the field that is too long and keeps the text', async () => {
    await open();
    const label = 'x'.repeat(201);
    fireEvent.change(screen.getByLabelText('Fact label'), { target: { value: label } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    });

    expect(screen.getByRole('alert').textContent).toBe(
      'Could not save this fact. Your changes are still here. Fact label must contain at most 200 characters.',
    );
    expect((screen.getByLabelText('Fact label') as HTMLInputElement).value).toBe(label);
  });
});

describe('PersonDetail interaction edit', () => {
  const call = { id: 'i1', note: 'Caled about rent', date: '2026-12-20T16:30:00.000Z' };
  const lunch = { id: 'i2', note: 'Lunch', date: '2026-12-10' };
  const withInteractions = { ...person, interactions: [call, lunch] } as unknown as Person;
  const edit = { name: 'Edit interaction: Caled about rent' };
  const save = () =>
    act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    });

  it('corrects the note without losing the logged time, and moves the day', async () => {
    const updatePerson = vi.spyOn(peopleLib, 'updatePerson').mockResolvedValue(null);
    try {
      render(
        createElement(PersonDetail, {
          person: withInteractions,
          domains: [],
          onClose: () => {},
          onDeleted: () => {},
        }),
      );
      fireEvent.click(screen.getByRole('button', edit));
      expect((screen.getByLabelText('Interaction date') as HTMLInputElement).value).toBe(
        '2026-12-20',
      );
      fireEvent.change(screen.getByLabelText('Interaction notes'), {
        target: { value: 'Called about rent' },
      });
      await save();
      expect(updatePerson).toHaveBeenLastCalledWith('person-1', {
        interactions: [{ ...call, note: 'Called about rent' }, lunch],
      });

      fireEvent.click(screen.getByRole('button', edit));
      fireEvent.change(screen.getByLabelText('Interaction date'), {
        target: { value: '2026-12-19' },
      });
      await save();
      expect(updatePerson).toHaveBeenLastCalledWith('person-1', {
        interactions: [{ ...call, date: '2026-12-19' }, lunch],
      });
    } finally {
      updatePerson.mockRestore();
    }
  });
});
