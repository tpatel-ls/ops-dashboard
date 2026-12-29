// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { todayIso } from '@ops-dashboard/core';

const mocks = vi.hoisted(() => ({ tables: {} as Record<string, unknown[]> }));
// Run each view's own query, so the organizations it loads are what is tested.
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
  getDb: () =>
    new Proxy(
      {},
      { get: (_target, table: string) => ({ toArray: async () => mocks.tables[table] ?? [] }) },
    ),
}));
vi.mock('@/lib/use-settings', () => ({ useLiveSettings: () => ({ slippingDays: 14 }) }));

const { WorkDashboard } = await import('./dashboard/work-dashboard');
const { KanbanBoard } = await import('./kanban-board');
const { ProjectsBoard } = await import('./projects-board');

afterEach(() => {
  cleanup();
  mocks.tables = {};
});

const archived = {
  id: 'org-1',
  name: 'Acme',
  color: '#000',
  archivedAt: '2026-11-01T12:00:00.000Z',
};
const task = {
  id: 't1',
  title: 'Close the books',
  status: 'todo',
  priority: 0,
  tags: [],
  orgId: 'org-1',
  scheduledFor: todayIso(),
};

describe('work in an archived organization', () => {
  it('is named after it on the Today agenda', async () => {
    mocks.tables = { tasks: [task], organizations: [archived] };
    render(createElement(WorkDashboard));

    expect(await screen.findByText('Acme')).toBeTruthy();
    expect(screen.queryByText('Personal')).toBeNull();
  });

  it('is named after it on the board', async () => {
    mocks.tables = { tasks: [task], organizations: [archived] };
    render(createElement(KanbanBoard));

    expect(await screen.findByText('Acme')).toBeTruthy();
    expect(screen.queryByText('Personal')).toBeNull();
  });

  it('is named after it on a project card, but not offered to new projects', async () => {
    mocks.tables = {
      projects: [{ id: 'p1', name: 'Atlas', kind: 'project', status: 'active', orgId: 'org-1' }],
      organizations: [archived],
    };
    render(createElement(ProjectsBoard));

    expect(await screen.findByText('Org: Acme')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /New project/ }));
    const picker = screen.getByRole('combobox', { name: 'Organization' });
    expect(within(picker).queryByRole('option', { name: 'Acme' })).toBeNull();
  });
});
