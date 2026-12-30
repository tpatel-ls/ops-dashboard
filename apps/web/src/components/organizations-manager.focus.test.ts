// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Organization } from '@ops-dashboard/core';

let organizations: Partial<Organization>[] = [];
// Calling `refresh()` re-runs every live query, as a Dexie write would.
const liveQueries = new Set<() => void>();
const refresh = () => liveQueries.forEach((rerun) => rerun());
vi.mock('dexie-react-hooks', async () => {
  const { useEffect, useState } = await import('react');
  return {
    useLiveQuery: (query: () => Promise<unknown>) => {
      const [value, setValue] = useState<unknown>();
      useEffect(() => {
        const rerun = () => void query().then(setValue);
        liveQueries.add(rerun);
        rerun();
        return () => {
          liveQueries.delete(rerun);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, []);
      return value;
    },
  };
});
vi.mock('@ops-dashboard/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@ops-dashboard/core')>()),
  getDb: () => ({
    organizations: { toArray: async () => organizations },
    projects: { toArray: async () => [] },
  }),
}));
const { archiveOrganization, restoreOrganization } = vi.hoisted(() => ({
  archiveOrganization: vi.fn(),
  restoreOrganization: vi.fn(),
}));
vi.mock('@/lib/organizations', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/organizations')>()),
  archiveOrganization,
  restoreOrganization,
}));

const { OrganizationsManager } = await import('./organizations-manager');

afterEach(() => {
  cleanup();
  organizations = [];
  archiveOrganization.mockReset();
  restoreOrganization.mockReset();
});

const org = (id: string, name: string, sortOrder: number) =>
  ({
    id,
    name,
    color: 'oklch(0.6 0.13 265)',
    sortOrder,
    createdAt: '2026-12-01T12:00:00.000Z',
    updatedAt: '2026-12-01T12:00:00.000Z',
  }) as Partial<Organization>;

async function confirmArchive(name: string) {
  const archive = await screen.findByRole('button', { name: `Archive ${name}` });
  archive.focus();
  fireEvent.click(archive);
  await act(async () => fireEvent.click(archive));
  await act(async () => refresh());
}

describe('OrganizationsManager focus after an organization is archived', () => {
  it('moves focus to the next organization’s archive button', async () => {
    organizations = [org('o-1', 'Acme', 0), org('o-2', 'Globex', 1)];
    archiveOrganization.mockImplementation(async (id: string) => {
      organizations = organizations.filter((o) => o.id !== id);
    });
    render(createElement(OrganizationsManager));

    await confirmArchive('Acme');

    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Archive Globex' }));
  });

  it('keeps focus in the organizations area once the last one is archived', async () => {
    organizations = [org('o-1', 'Acme', 0)];
    archiveOrganization.mockImplementation(async () => {
      organizations = [];
    });
    render(createElement(OrganizationsManager));

    await confirmArchive('Acme');

    expect(document.activeElement).not.toBe(document.body);
    expect(
      document.activeElement?.contains(screen.getByRole('button', { name: 'Add organization' })),
    ).toBe(true);
  });

  it('leaves focus on the button when the archive fails', async () => {
    organizations = [org('o-1', 'Acme', 0), org('o-2', 'Globex', 1)];
    archiveOrganization.mockRejectedValue(new Error('Database closed'));
    render(createElement(OrganizationsManager));

    await confirmArchive('Acme');

    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Archive Acme' }));
  });
});

describe('OrganizationsManager restore', () => {
  it('brings an archived organization back and moves focus to the next one', async () => {
    organizations = [
      { ...org('o-1', 'Acme', 0), archivedAt: '2026-12-01T12:00:00.000Z' },
      { ...org('o-2', 'Globex', 1), archivedAt: '2026-12-01T12:00:00.000Z' },
    ];
    restoreOrganization.mockImplementation(async (id: string) => {
      organizations = organizations.map((row) =>
        row.id === id ? { ...row, archivedAt: undefined } : row,
      );
    });
    render(createElement(OrganizationsManager));
    fireEvent.click(await screen.findByRole('button', { name: /archived$/ }));

    const restore = screen.getByRole('button', { name: 'Restore Acme' });
    restore.focus();
    await act(async () => fireEvent.click(restore));
    await act(async () => refresh());

    expect(screen.getByRole('button', { name: 'Archive Acme' })).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Restore Globex' }));
  });

  it('reports a restore that fails', async () => {
    organizations = [{ ...org('o-1', 'Acme', 0), archivedAt: '2026-12-01T12:00:00.000Z' }];
    restoreOrganization.mockRejectedValueOnce(new Error('Database closed'));
    render(createElement(OrganizationsManager));
    fireEvent.click(await screen.findByRole('button', { name: /archived$/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Restore Acme' }));

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Could not restore this organization. Database closed',
    );
  });
});
