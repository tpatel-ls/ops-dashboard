// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

type FakeCapture = { status: string; deletedAt?: string };
const live = vi.hoisted(() => ({ captures: [] as FakeCapture[], pathname: '/dashboard' }));
vi.mock('next/navigation', () => ({ usePathname: () => live.pathname }));
vi.mock('dexie-react-hooks', async () => {
  const { useEffect, useState } = await import('react');
  return {
    useLiveQuery: (query: () => Promise<unknown>, _deps: unknown[], initial: unknown) => {
      const [value, setValue] = useState<unknown>(initial);
      useEffect(() => {
        void query().then(setValue);
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, []);
      return value;
    },
  };
});
vi.mock('@ops-dashboard/core', async (importOriginal) => {
  const rows = (list: FakeCapture[]) => ({
    filter: (keep: (capture: FakeCapture) => boolean) => rows(list.filter(keep)),
    count: async () => list.length,
  });
  return {
    ...(await importOriginal<typeof import('@ops-dashboard/core')>()),
    getDb: () => ({
      captures: {
        where: () => ({
          equals: (status: string) => rows(live.captures.filter((c) => c.status === status)),
        }),
      },
    }),
  };
});

const { Sidebar } = await import('./sidebar');

afterEach(() => {
  cleanup();
  live.captures = [];
  live.pathname = '/dashboard';
});

describe('Sidebar', () => {
  it('names every navigation landmark it renders', () => {
    const { container } = render(createElement(Sidebar));
    const navs = Array.from(container.querySelectorAll('nav'));

    expect(navs.length).toBeGreaterThan(0);
    expect(navs.map((nav) => nav.getAttribute('aria-label'))).toEqual(['Tasks', 'More']);
    expect(screen.getByRole('navigation', { name: 'Tasks' }).textContent).toContain('Today');
  });

  it('keeps the hover-only shortcut hint out of each link name', () => {
    render(createElement(Sidebar));

    const today = screen.getByRole('link', { name: 'Today' });
    expect(today.getAttribute('href')).toBe('/dashboard');
    expect(screen.getByRole('link', { name: 'Settings' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: /g h/ })).toBeNull();
  });

  it('says what the inbox badge counts', async () => {
    live.captures = [{ status: 'pending' }, { status: 'pending' }, { status: 'pending' }];
    // On /inbox the More section is open, so its links are exposed.
    live.pathname = '/inbox';
    render(createElement(Sidebar));

    expect(await screen.findByRole('link', { name: 'Inbox, 3 pending' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Notepad' })).toBeTruthy();
  });

  it('leaves a deleted pending capture out of the inbox badge', async () => {
    live.captures = [
      { status: 'pending' },
      { status: 'pending', deletedAt: '2026-12-05T10:00:00.000Z' },
      { status: 'triaged' },
    ];
    live.pathname = '/inbox';
    render(createElement(Sidebar));

    expect(await screen.findByRole('link', { name: 'Inbox, 1 pending' })).toBeTruthy();
  });
});
