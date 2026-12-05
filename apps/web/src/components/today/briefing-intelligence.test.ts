// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Capture, Domain } from '@ops-dashboard/core';

let domains: Partial<Domain>[] = [];
let captures: Partial<Capture>[] = [];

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
    domains: { toArray: async () => domains },
    projects: { toArray: async () => [] },
    tasks: { toArray: async () => [] },
    captures: { toArray: async () => captures },
  }),
}));

const { BriefingIntelligence } = await import('./briefing-intelligence');

const LONG_AGO = new Date(2020, 0, 1).toISOString();

function staleDomains(count: number): Partial<Domain>[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `d${i}`,
    name: `Domain ${i}`,
    color: '#888',
    createdAt: LONG_AGO,
    updatedAt: LONG_AGO,
  }));
}

function pendingCaptures(count: number): Partial<Capture>[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `c${i}`,
    raw: `Capture ${i}`,
    source: 'text',
    status: 'pending',
    createdAt: LONG_AGO,
  }));
}

afterEach(() => {
  cleanup();
  domains = [];
  captures = [];
});

describe('BriefingIntelligence', () => {
  it('names a single hidden row in the singular', async () => {
    // Four stale domains and five routing issues are shown; one more of each is hidden.
    domains = staleDomains(5);
    captures = pendingCaptures(6);

    render(createElement(BriefingIntelligence));

    expect(await screen.findByText('And 1 more stale domain.')).toBeTruthy();
    expect(screen.getByText('And 1 more routing issue.')).toBeTruthy();
  });

  it('names several hidden rows in the plural', async () => {
    domains = staleDomains(6);
    captures = pendingCaptures(7);

    render(createElement(BriefingIntelligence));

    expect(await screen.findByText('And 2 more stale domains.')).toBeTruthy();
    expect(screen.getByText('And 2 more routing issues.')).toBeTruthy();
  });
});
