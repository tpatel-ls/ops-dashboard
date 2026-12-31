// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Domain, Project } from '@ops-dashboard/core';

let projects: Partial<Project>[] = [];
let domains: Partial<Domain>[] = [];

vi.mock('dexie-react-hooks', async () => {
  const { useEffect, useState } = await import('react');
  return {
    useLiveQuery: (query: () => Promise<unknown>, deps: unknown[] = []) => {
      const [value, setValue] = useState<unknown>();
      useEffect(() => {
        void query().then(setValue);
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, deps);
      return value;
    },
  };
});
vi.mock('@ops-dashboard/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@ops-dashboard/core')>()),
  getDb: () => ({
    projects: { toArray: async () => projects, get: async () => undefined },
    domains: { toArray: async () => domains },
    organizations: { toArray: async () => [] },
    tasks: { toArray: async () => [] },
    workLogs: { toArray: async () => [] },
  }),
}));
vi.mock('@/lib/use-settings', () => ({ useLiveSettings: () => ({ slippingDays: 14 }) }));

const { ProjectsBoard } = await import('./projects-board');

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  projects = [];
  domains = [];
});

describe('ProjectsBoard', () => {
  it('does not report "0 shown" before the projects load', async () => {
    projects = [{ id: 'p1', name: 'Atlas', kind: 'project', status: 'active' }];
    render(createElement(ProjectsBoard));

    expect(screen.queryByText('0 shown')).toBeNull();
    expect(await screen.findByText('1 shown')).toBeTruthy();
  });

  it('puts each kind group toggle inside a level-2 heading', async () => {
    projects = [
      { id: 'p1', name: 'Atlas', kind: 'project', status: 'active' },
      { id: 'p2', name: 'Health', kind: 'area', status: 'active' },
    ];
    render(createElement(ProjectsBoard));
    await screen.findByText('Atlas');

    const headings = screen.getAllByRole('heading', { level: 2 });
    expect(headings.map((heading) => heading.textContent)).toEqual(['Projects1', 'Areas1']);
    const toggle = headings[0]!.querySelector('button')!;
    expect(toggle.getAttribute('aria-expanded')).toBe('true');

    fireEvent.click(toggle);
    expect(screen.queryByText('Atlas')).toBeNull();
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
  });

  it('names a synced status this build does not know instead of leaving the chip empty', async () => {
    projects = [
      { id: 'p1', name: 'Atlas', kind: 'project', status: 'active' },
      { id: 'p2', name: 'Borealis', kind: 'project', status: 'blocked' as Project['status'] },
    ];
    render(createElement(ProjectsBoard));
    const name = await screen.findByText('Borealis');

    expect(name.nextElementSibling?.textContent).toBe('blocked');
    expect(screen.getByText('Atlas').nextElementSibling?.textContent).toBe('Active');
  });

  it('keeps the last-worked age current on a board left open', async () => {
    const workedAt = Date.now() - 10_000;
    projects = [
      {
        id: 'p1',
        name: 'Atlas',
        kind: 'project',
        status: 'active',
        lastWorkedAt: new Date(workedAt).toISOString(),
      },
    ];
    render(createElement(ProjectsBoard));
    expect(await screen.findByText(/Worked less than a minute ago/)).toBeTruthy();

    // useNow also ticks when the page becomes visible again.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(workedAt + 11 * 60_000);
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    expect(screen.getByText(/Worked 11 minutes ago/)).toBeTruthy();
  });

  it('says in text that a due date has passed, not only in red', async () => {
    projects = [
      { id: 'p1', name: 'Atlas', kind: 'project', status: 'active', dueDate: '2020-01-02' },
      { id: 'p2', name: 'Borealis', kind: 'project', status: 'active', dueDate: '2999-01-02' },
    ];
    render(createElement(ProjectsBoard));

    expect((await screen.findByText(/Due Jan 2, 2020/)).textContent).toContain('overdue');
    expect(screen.getByText(/Due Jan 2, 2999/).textContent).not.toContain('overdue');
  });

  // Synced rows can carry a full timestamp in dueDate. Comparing it to today
  // as a string missed one whose UTC day is today but whose local day has
  // already gone: the card read "Due" yesterday's date and was not overdue.
  it('reads a timestamp due date by its local day', async () => {
    const previousTimezone = process.env.TZ;
    process.env.TZ = 'America/Chicago';
    try {
      const now = new Date();
      const lateYesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 23);
      projects = [
        {
          id: 'p1',
          name: 'Atlas',
          kind: 'project',
          status: 'active',
          dueDate: lateYesterday.toISOString(),
        },
      ];
      render(createElement(ProjectsBoard));

      expect((await screen.findByText(/^Due [A-Z][a-z]{2} \d/)).textContent).toContain('overdue');
    } finally {
      if (previousTimezone === undefined) delete process.env.TZ;
      else process.env.TZ = previousTimezone;
    }
  });

  it('names each card action after its project', async () => {
    projects = [
      { id: 'p1', name: 'Atlas', kind: 'project', status: 'active' },
      { id: 'p2', name: 'Borealis', kind: 'project', status: 'active' },
    ];
    render(createElement(ProjectsBoard));
    await screen.findByText('Atlas');

    expect(screen.getByRole('button', { name: 'Add task for Atlas' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Log progress for Borealis' })).toBeTruthy();
  });

  it('offers no logger actions on a done project, which the logger does not list', async () => {
    projects = [
      { id: 'p1', name: 'Atlas', kind: 'project', status: 'active' },
      { id: 'p2', name: 'Borealis', kind: 'project', status: 'done' },
    ];
    render(createElement(ProjectsBoard));
    await screen.findByText('Borealis');

    expect(screen.getByRole('button', { name: 'Add task for Atlas' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add task for Borealis' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Log progress for Borealis' })).toBeNull();
  });

  it('leaves archived domains out of the new project form', async () => {
    domains = [
      { id: 'work', name: 'Work' },
      { id: 'old', name: 'Old Show', archivedAt: '2026-10-01T00:00:00.000Z' },
    ];
    render(createElement(ProjectsBoard));
    fireEvent.click(await screen.findByRole('button', { name: /^New project/ }));

    const select = screen.getByRole('combobox', { name: 'Domain' }) as HTMLSelectElement;
    await vi.waitFor(() => expect(select.options).toHaveLength(2));
    expect(Array.from(select.options).map((option) => option.textContent)).toEqual([
      'No domain',
      'Work',
    ]);
  });

  it('does not call a finished project overdue', async () => {
    projects = [
      { id: 'p1', name: 'Atlas', kind: 'project', status: 'done', dueDate: '2020-01-02' },
      { id: 'p2', name: 'Borealis', kind: 'project', status: 'paused', dueDate: '2020-01-03' },
    ];
    render(createElement(ProjectsBoard));

    expect((await screen.findByText(/Due Jan 2, 2020/)).textContent).not.toContain('overdue');
    expect(screen.getByText(/Due Jan 3, 2020/).textContent).toContain('overdue');
  });

  it('narrows the board to archived projects', async () => {
    projects = [
      { id: 'p1', name: 'Atlas', kind: 'project', status: 'active' },
      { id: 'p2', name: 'Borealis', kind: 'project', status: 'archived' },
    ];
    render(createElement(ProjectsBoard));
    await screen.findByText('Atlas');
    const filter = screen.getByRole('button', { name: 'Archived' });
    fireEvent.click(filter);

    expect(filter.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText('Borealis')).toBeTruthy();
    expect(screen.queryByText('Atlas')).toBeNull();
  });

  it('returns focus to New project when the form is cancelled', async () => {
    projects = [{ id: 'p1', name: 'Atlas', kind: 'project', status: 'active' }];
    render(createElement(ProjectsBoard));
    await screen.findByText('Atlas');
    const toggle = screen.getByRole('button', { name: /^New project/ });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');

    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    const form = screen.getByRole('form', { name: 'Create project' });
    const cancel = within(form).getByRole('button', { name: 'Cancel' });
    cancel.focus();
    fireEvent.click(cancel);

    expect(document.activeElement).toBe(toggle);
  });

  it('moves focus to the search field when clearing filters removes the button', async () => {
    projects = [{ id: 'p1', name: 'Atlas', kind: 'project', status: 'active' }];
    render(createElement(ProjectsBoard));
    await screen.findByText('Atlas');
    const search = screen.getByRole('searchbox', { name: 'Search projects' });
    fireEvent.change(search, { target: { value: 'nothing like this' } });
    const clear = screen.getByRole('button', { name: 'Clear filters' });
    clear.focus();
    fireEvent.click(clear);

    expect(screen.getByText('Atlas')).toBeTruthy();
    expect(document.activeElement).toBe(search);
  });
});
