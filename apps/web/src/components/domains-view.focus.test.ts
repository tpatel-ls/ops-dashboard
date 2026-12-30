// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Domain } from '@ops-dashboard/core';

let domains: Partial<Domain>[] = [];
let tableReads = 0;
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
    domains: { toArray: async () => domains },
    projects: { toArray: async () => [] },
    tasks: {
      toArray: async () => {
        tableReads += 1;
        return [];
      },
    },
  }),
}));
const { archiveDomain, restoreDomain } = vi.hoisted(() => ({
  archiveDomain: vi.fn(),
  restoreDomain: vi.fn(),
}));
vi.mock('@/lib/domains', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/domains')>()),
  archiveDomain,
  restoreDomain,
}));

const { DomainsView } = await import('./domains-view');

afterEach(() => {
  cleanup();
  domains = [];
  tableReads = 0;
  archiveDomain.mockReset();
  restoreDomain.mockReset();
});

const domain = (id: string, name: string, order: number) =>
  ({
    id,
    name,
    color: 'oklch(0.65 0.18 38)',
    order,
    createdAt: '2026-12-01T12:00:00.000Z',
    updatedAt: '2026-12-01T12:00:00.000Z',
  }) as Partial<Domain>;

const archive = (id: string) => {
  domains = domains.map((d) =>
    d.id === id ? { ...d, archivedAt: '2026-12-11T10:00:00.000Z' } : d,
  );
};

async function confirmArchive(name: string) {
  const button = await screen.findByRole('button', { name: `Archive ${name}` });
  button.focus();
  fireEvent.click(button);
  await act(async () => fireEvent.click(button));
  await act(async () => refresh());
}

describe('DomainsView focus after a domain is archived', () => {
  it('moves focus to the next domain’s archive button', async () => {
    domains = [domain('d-1', 'Health', 0), domain('d-2', 'Work', 1)];
    archiveDomain.mockImplementation(async (id: string) => archive(id));
    render(createElement(DomainsView));

    await confirmArchive('Health');

    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Archive Work' }));
  });

  it('keeps focus in the domains area once the last active domain is archived', async () => {
    domains = [domain('d-1', 'Health', 0)];
    archiveDomain.mockImplementation(async (id: string) => archive(id));
    render(createElement(DomainsView));

    await confirmArchive('Health');

    expect(document.activeElement).not.toBe(document.body);
    expect(
      document.activeElement?.contains(screen.getByRole('button', { name: 'New domain' })),
    ).toBe(true);
  });

  it('leaves focus on the button when the archive fails', async () => {
    domains = [domain('d-1', 'Health', 0), domain('d-2', 'Work', 1)];
    archiveDomain.mockRejectedValue(new Error('Database closed'));
    render(createElement(DomainsView));

    await confirmArchive('Health');

    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Archive Health' }));
  });
});

describe('DomainsView counts', () => {
  it('reads the tasks once for the whole list, not once per domain', async () => {
    domains = [domain('d1', 'Health', 1), domain('d2', 'Work', 2), domain('d3', 'Home', 3)];
    render(createElement(DomainsView));
    await screen.findByText('Home');

    expect(tableReads).toBe(1);
    expect(screen.getAllByText('0 open tasks')).toHaveLength(3);
  });
});

describe('DomainsView restore', () => {
  it('brings an archived domain back and moves focus to the next one', async () => {
    domains = [
      { ...domain('d-1', 'Health', 0), archivedAt: '2026-12-01T12:00:00.000Z' },
      { ...domain('d-2', 'Work', 1), archivedAt: '2026-12-01T12:00:00.000Z' },
    ];
    restoreDomain.mockImplementation(async (id: string) => {
      domains = domains.map((row) => (row.id === id ? { ...row, archivedAt: undefined } : row));
    });
    render(createElement(DomainsView));
    fireEvent.click(await screen.findByRole('button', { name: /archived$/ }));

    const restore = screen.getByRole('button', { name: 'Restore Health' });
    restore.focus();
    await act(async () => fireEvent.click(restore));
    await act(async () => refresh());

    expect(screen.getByRole('button', { name: 'Archive Health' })).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Restore Work' }));
  });

  it('reports a restore that fails', async () => {
    domains = [{ ...domain('d-1', 'Health', 0), archivedAt: '2026-12-01T12:00:00.000Z' }];
    restoreDomain.mockRejectedValueOnce(new Error('Database closed'));
    render(createElement(DomainsView));
    fireEvent.click(await screen.findByRole('button', { name: /archived$/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Restore Health' }));

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Could not restore this domain. Database closed',
    );
  });
});
