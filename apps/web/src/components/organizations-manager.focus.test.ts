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
const { archiveOrganization } = vi.hoisted(() => ({ archiveOrganization: vi.fn() }));
vi.mock('@/lib/organizations', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/organizations')>()),
  archiveOrganization,
}));

const { OrganizationsManager } = await import('./organizations-manager');

afterEach(() => {
  cleanup();
  organizations = [];
  archiveOrganization.mockReset();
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
